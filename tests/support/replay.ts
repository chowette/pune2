import { createMatch, hashState, stepMatch } from '../../src/sim';
import type { MatchConfig, TickInput } from '../../src/sim/types';

/**
 * Changes take effect before the numbered step (ticks start at 1) and persist
 * until the next change for that slot. Unmentioned slots start at zero.
 */
export interface ReplayLog {
  readonly config: MatchConfig;
  readonly seed: number;
  readonly ticks: number;
  readonly changes: readonly {
    readonly tick: number;
    readonly slot: number;
    readonly input: TickInput;
  }[];
}

/** Hash the complete state after each tick, including reserved state fields. */
export function replay(log: ReplayLog): string[] {
  if (!Number.isInteger(log.ticks) || log.ticks < 1) {
    throw new RangeError('Replay must have a positive integer tick count');
  }
  let previousTick = 0;
  for (const change of log.changes) {
    if (!Number.isInteger(change.tick) || change.tick < 1 || change.tick > log.ticks
      || change.tick < previousTick || !Number.isInteger(change.slot)
      || change.slot < 0 || change.slot >= log.config.slots.length
      || !Number.isInteger(change.input) || change.input < 0 || change.input > 3) {
      throw new RangeError('Invalid or out-of-order replay input change');
    }
    previousTick = change.tick;
  }

  const state = createMatch(log.config, log.seed);
  const inputs: TickInput[] = log.config.slots.map(() => 0);
  const hashes: string[] = [];
  let nextChange = 0;
  for (let tick = 1; tick <= log.ticks; tick += 1) {
    while (nextChange < log.changes.length && log.changes[nextChange].tick === tick) {
      const change = log.changes[nextChange];
      inputs[change.slot] = change.input;
      nextChange += 1;
    }
    stepMatch(state, inputs);
    hashes.push(hashState(state));
  }
  return hashes;
}
