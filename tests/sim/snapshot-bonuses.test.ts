import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createMatch, hashState, stepMatch } from '../../src/sim';
import * as snapshot from '../../src/sim/snapshot';
import type { SimState, TickInput } from '../../src/sim/types';
import type { ReplayLog } from '../support/replay';

const fixture = fileURLToPath(new URL('../fixtures/m5-bonuses.log.json', import.meta.url));

/** Replays the bonus fixture; restores a copy from a snapshot at the first tick `trigger` holds, then compares hashes to the end. */
function roundTripAt(trigger: (state: SimState) => boolean): number {
  const log = JSON.parse(readFileSync(fixture, 'utf8')) as ReplayLog;
  const state = createMatch(log.config, log.seed);
  const inputs: TickInput[] = log.config.slots.map(() => 0);
  let nextChange = 0;
  let restored: SimState | undefined;
  let compared = 0;
  for (let tick = 1; tick <= log.ticks; tick += 1) {
    while (nextChange < log.changes.length && log.changes[nextChange].tick === tick) {
      const change = log.changes[nextChange];
      inputs[change.slot] = change.input;
      nextChange += 1;
    }
    stepMatch(state, inputs);
    if (restored) {
      stepMatch(restored, inputs);
      expect(hashState(restored)).toBe(hashState(state));
      compared += 1;
    } else if (trigger(state)) {
      restored = snapshot.decode(snapshot.encode(state));
      expect(restored).not.toBe(state);
      expect(hashState(restored)).toBe(hashState(state));
    }
  }
  return compared;
}

describe('snapshots with bonuses', () => {
  it('restores a state holding pickups and resumes with equal hashes', () => {
    expect(roundTripAt((state) => state.pickups.length > 0)).toBeGreaterThan(100);
  });

  it('restores a state with active worm effects and resumes with equal hashes', () => {
    expect(roundTripAt((state) => state.worms.some((worm) => worm.effects.length > 0))).toBeGreaterThan(100);
  });
});
