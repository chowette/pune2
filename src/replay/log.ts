import { hashState } from '../sim/hash';
import type { ConfirmedTick } from '../net/rollback-types';
import type { ReadonlySimState, SimEvent, TickInput } from '../sim/types';

/** Bump when the file layout changes; the sim version it was recorded with is not tracked yet. */
const REPLAY_FORMAT = 1;

/** Record a locally simulated match as a replayable input log (the `ReplayLog` of the tests, plus its deaths). */
export function createReplayLog(seed: number) {
  const name = `${new Date().toISOString().replace(/[:.]/g, '-')}-${seed}`;
  const changes: { tick: number; slot: number; input: TickInput }[] = [];
  const deaths: (SimEvent & { round: number })[] = [];
  const held = new Map<number, TickInput>();

  function recordInputs(tick: number, round: number, inputs: readonly TickInput[], events: readonly SimEvent[]): void {
    inputs.forEach((input, slot) => {
      if ((held.get(slot) ?? 0) === input) return;
      held.set(slot, input);
      changes.push({ tick, slot, input });
    });
    for (const event of events) {
      if (event.type === 'death') deaths.push({ ...event, round });
    }
  }

  return {
    name,
    /** The log up to the current tick of `state`. */
    serialize(state: ReadonlySimState): string {
      return JSON.stringify({ format: REPLAY_FORMAT, config: state.config, seed, ticks: state.tick, changes, deaths,
        hash: hashState(state) });
    },
    /** Call once after every sim step. */
    record(state: ReadonlySimState, events: readonly SimEvent[]): void {
      // `prevInput` holds the inputs the step just consumed, whether local or remote.
      for (const worm of state.worms) {
        if ((held.get(worm.slot) ?? 0) === worm.prevInput) continue;
        const input = worm.prevInput as TickInput;
        held.set(worm.slot, input);
        changes.push({ tick: state.tick, slot: worm.slot, input });
      }
      for (const event of events) {
        if (event.type === 'death') deaths.push({ ...event, round: state.round });
      }
    },
    /** Record the finalized inputs and events, never the predicted state. */
    recordConfirmed({ tick, round, inputs, events }: ConfirmedTick): void {
      recordInputs(tick, round, inputs, events);
    },
  };
}

/** Debug aid: hand a log to the dev server, which writes it to `debug-replays/`, replacing any earlier save. */
export function saveToDevServer(name: string, content: string): void {
  void fetch(`/__replay/${name}`, { method: 'POST', body: content })
    .catch((error: unknown) => console.warn('Replay log not saved', error));
}
