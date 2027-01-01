import type { GameAudio } from './audio/types';
import type { InputSource } from './input/types';
import type { ConfirmedTick, RollbackSession, RollbackUpdate } from './net/rollback-types';
import type { Renderer } from './render/types';
import { stepMatch } from './sim';
import { TICK_RATE } from './sim/constants';
import * as snapshot from './sim/snapshot';
import type { MatchInputs, SimEvent, SimState } from './sim/types';
import type { StatsRecorder } from './stats/types';
import type { StartSequence } from './ui/start-sequence';
import type { Hud } from './ui/types';

const TICK_MS = 1000 / TICK_RATE;
const MAX_CATCH_UP_TICKS = 8;
export const MATCH_END_HOLD_MS = 3000;

export interface Loop {
  stop(): void;
  setPaused(paused: boolean): void;
}

interface LoopOptions {
  introMs: number;
  overlay: StartSequence;
  step?(inputs: MatchInputs): readonly SimEvent[];
  onTick?(events: readonly SimEvent[]): void;
  recorder?: StatsRecorder;
}

/** Drive the simulation at a fixed rate, dropping excess elapsed time after stalls. */
export function startLoop(
  state: SimState,
  input: InputSource,
  renderer: Renderer,
  hud: Hud,
  audio: Pick<GameAudio, 'play'>,
  onMatchEnd: (winner: number) => void,
  { introMs, overlay, step = (inputs) => stepMatch(state, inputs), onTick, recorder }: LoopOptions,
): Loop {
  let previous: SimState = { ...state, worms: state.worms.map((worm) => ({ ...worm })) };
  let lastTime: number | undefined;
  let accumulator = 0;
  let frameId = 0;
  let stopped = false;
  let paused = false;
  let introElapsedMs = 0;
  let matchWinner: number | undefined;
  let matchEndElapsedMs = 0;

  function frame(time: number): void {
    if (stopped) return;
    if (!paused && lastTime !== undefined) {
      const elapsed = Math.max(0, time - lastTime);
      if (matchWinner !== undefined) {
        matchEndElapsedMs += elapsed;
      } else {
        const introTime = Math.min(elapsed, Math.max(0, introMs - introElapsedMs));
        introElapsedMs += introTime;
        accumulator = Math.min(accumulator + elapsed - introTime, MAX_CATCH_UP_TICKS * TICK_MS);
      }
    }
    lastTime = paused ? undefined : time;
    const events: SimEvent[] = [];
    while (!paused && introElapsedMs >= introMs && accumulator >= TICK_MS && state.phase !== 'match-end') {
      // The sim mutates worms in place, but replaces their positions on each step.
      previous = { ...state, worms: state.worms.map((worm) => ({ ...worm })) };
      const tickEvents = step(input.read());
      events.push(...tickEvents);
      audio.play(tickEvents, state);
      recorder?.record(state.tick, tickEvents);
      onTick?.(tickEvents);
      for (const event of tickEvents) {
        if (event.type === 'match-end') matchWinner = event.winner;
      }
      accumulator -= TICK_MS;
    }
    const alpha = state.phase === 'match-end' ? 1 : accumulator / TICK_MS;
    hud.update(state);
    overlay.update(state, alpha, introMs === 0 && state.phase === 'start-pause' ? Infinity : introElapsedMs);
    renderer.render(previous, state, alpha, events);
    if (matchWinner !== undefined && matchEndElapsedMs >= MATCH_END_HOLD_MS) onMatchEnd(matchWinner);
    else if (!stopped) frameId = requestAnimationFrame(frame);
  }

  frameId = requestAnimationFrame(frame);
  return {
    stop() {
      stopped = true;
      cancelAnimationFrame(frameId);
    },
    setPaused(value) {
      if (paused === value) return;
      paused = value;
      lastTime = undefined;
    },
  };
}

export interface ClientLoop extends Loop {
  tick(state: SimState, events: readonly SimEvent[]): void;
  restore(state: SimState): void;
}

export interface RollbackLoop extends Loop {
  /** Called synchronously before the session re-simulates a received snapshot. */
  restore(state: SimState): void;
  confirmedState(): SimState;
}

/** Present prediction immediately, but advance side effects from finalized inputs only. */
export function startRollbackLoop(
  session: RollbackSession,
  pollInput: () => void,
  renderer: Renderer,
  hud: Hud,
  audio: Pick<GameAudio, 'play'>,
  onMatchEnd: (winner: number) => void,
  options: {
    overlay: StartSequence;
    recorder?: StatsRecorder;
    onConfirmed?: (tick: ConfirmedTick, state: SimState) => void;
    onRoundEnd?: (state: SimState, events: readonly SimEvent[]) => void;
  },
): RollbackLoop {
  let confirmed = snapshot.decode(snapshot.encode(session.state));
  let previous = session.state;
  let lastTime: number | undefined;
  let accumulator = 0;
  let winner: number | undefined;
  let hold = 0;
  let paused = false;
  let stopped = false;
  let frameId = 0;

  function consume(update: RollbackUpdate, events: SimEvent[]): void {
    if (update.rollbackTick !== undefined) {
      renderer.rollbackTo?.(update.rollbackTick);
      previous = session.state;
    }
    for (const tick of update.confirmed) {
      stepMatch(confirmed, tick.inputs);
      events.push(...tick.events);
      audio.play(tick.events, confirmed);
      options.recorder?.record(tick.tick, tick.events);
      options.onConfirmed?.(tick, confirmed);
      if (tick.events.some((event) => event.type === 'round-end')) options.onRoundEnd?.(confirmed, tick.events);
      for (const event of tick.events) if (event.type === 'match-end') winner = event.winner;
    }
  }

  function frame(time: number): void {
    if (stopped) return;
    const elapsed = !paused && lastTime !== undefined ? Math.max(0, time - lastTime) : 0;
    lastTime = paused ? undefined : time;
    const events: SimEvent[] = [];
    const holding = winner !== undefined;
    consume(session.poll(), events);
    if (!paused && winner === undefined) {
      accumulator = Math.min(accumulator + elapsed, MAX_CATCH_UP_TICKS * TICK_MS);
      while (accumulator >= TICK_MS && winner === undefined) {
        const state = session.state;
        previous = { ...state, worms: state.worms.map((worm) => ({ ...worm })) };
        pollInput();
        consume(session.step(), events);
        accumulator -= TICK_MS;
      }
    } else if (!paused && holding && winner !== undefined) hold += elapsed;
    const current = session.state;
    const alpha = current.phase === 'match-end' ? 1 : accumulator / TICK_MS;
    hud.update(current);
    options.overlay.update(current, alpha, Infinity);
    renderer.render(previous, current, alpha, events);
    if (winner !== undefined && hold >= MATCH_END_HOLD_MS) onMatchEnd(winner);
    else if (!stopped) frameId = requestAnimationFrame(frame);
  }

  frameId = requestAnimationFrame(frame);
  return {
    restore(state) {
      confirmed = snapshot.decode(snapshot.encode(state));
      options.recorder?.restore(confirmed);
      renderer.rollbackTo?.(state.tick);
      previous = session.state;
      winner = state.phase === 'match-end'
        ? state.worms.reduce((best, worm) => worm.score > best.score ? worm : best).slot : undefined;
      hold = 0;
    },
    confirmedState: () => confirmed,
    stop() {
      stopped = true;
      cancelAnimationFrame(frameId);
    },
    setPaused(value) {
      if (paused === value) return;
      paused = value;
      lastTime = undefined;
    },
  };
}

/** Poll local controls and present the latest host tick. RAF never steps the client sim. */
export function startClientLoop(
  initial: SimState,
  pollInput: () => void,
  renderer: Renderer,
  hud: Hud,
  audio: Pick<GameAudio, 'play'>,
  onMatchEnd: (winner: number) => void,
  { overlay, recorder }: { introMs: 0; overlay: StartSequence; recorder?: StatsRecorder },
): ClientLoop {
  let state = initial;
  let events: SimEvent[] = [];
  let winner: number | undefined;
  let matchEndElapsedMs = 0;
  let lastTime: number | undefined;
  let dirty = true;
  let stopped = false;
  let paused = false;
  let frameId = requestAnimationFrame(frame);

  function frame(time: number): void {
    if (stopped) return;
    if (winner === undefined) pollInput();
    if (dirty) {
      hud.update(state);
      overlay.update(state, 1, Infinity);
      renderer.render(state, state, 1, events);
      events = [];
      dirty = false;
    }
    if (!paused && winner !== undefined) {
      if (lastTime !== undefined) matchEndElapsedMs += Math.max(0, time - lastTime);
      lastTime = time;
      if (matchEndElapsedMs >= MATCH_END_HOLD_MS) {
        onMatchEnd(winner);
        return;
      }
    }
    frameId = requestAnimationFrame(frame);
  }

  return {
    tick(next, tickEvents) {
      state = next;
      dirty = true;
      events.push(...tickEvents);
      audio.play(tickEvents, state);
      recorder?.record(state.tick, tickEvents);
      for (const event of tickEvents) if (event.type === 'match-end') winner = event.winner;
    },
    restore(next) {
      state = next;
      recorder?.restore(state);
      dirty = true;
      events = [];
      if (state.phase === 'match-end') {
        winner = state.worms.reduce((best, worm) => worm.score > best.score ? worm : best).slot;
      } else {
        winner = undefined;
        matchEndElapsedMs = 0;
        lastTime = undefined;
      }
    },
    stop() {
      stopped = true;
      cancelAnimationFrame(frameId);
    },
    setPaused(value) {
      if (paused === value) return;
      paused = value;
      lastTime = undefined;
    },
  };
}
