import type { GameAudio } from './audio/types';
import type { InputSource } from './input/types';
import type { Renderer } from './render/types';
import { stepMatch } from './sim';
import { TICK_RATE } from './sim/constants';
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
