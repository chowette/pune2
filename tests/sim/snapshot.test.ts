import { describe, expect, it } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import type { SnapshotCodec } from '../../src/net/protocol';
import { START_PAUSE_TICKS } from '../../src/sim/constants';
import { hashState } from '../../src/sim/hash';
import { createMatch, stepMatch } from '../../src/sim/match';
import * as snapshot from '../../src/sim/snapshot';
import type { MatchConfig, SimState, TickInput } from '../../src/sim/types';

const codec: SnapshotCodec = snapshot;

function match(count: number): SimState {
  const base = createFixture().config;
  const config: MatchConfig = {
    ...base,
    slots: Array.from({ length: count }, (_, index) => ({
      ...base.slots[index % 2], name: `Player ${index}`, active: true,
    })),
  };
  return createMatch(config, 42);
}

function advance(state: SimState, ticks: number): void {
  for (let tick = 0; tick < ticks; tick += 1) {
    const inputs: TickInput[] = state.worms.map((_, index) => (tick + index) % 7 === 0 ? 1 : 0);
    stepMatch(state, inputs);
  }
}

describe('simulation snapshots', () => {
  it('round-trips an independent mid-match state and resumes deterministically', () => {
    const state = match(2);
    advance(state, START_PAUSE_TICKS + 10);
    expect(state.phase).toBe('running');
    expect(state.trails.length).toBeGreaterThan(0);

    const payload = JSON.parse(JSON.stringify({ snapshot: codec.encode(state) })) as { snapshot: string };
    const restored = codec.decode(payload.snapshot);
    expect(hashState(restored)).toBe(hashState(state));
    expect(restored).toEqual(state);
    expect(restored).not.toBe(state);
    expect(restored.worms[0]).not.toBe(state.worms[0]);
    advance(state, 20);
    advance(restored, 20);
    expect(hashState(restored)).toBe(hashState(state));
  });

  it('round-trips and resumes an eight-worm match', () => {
    const state = match(8);
    advance(state, START_PAUSE_TICKS + 5);
    expect(state.worms).toHaveLength(8);
    expect(state.phase).toBe('running');
    expect(state.trails.length).toBeGreaterThan(0);
    const restored = codec.decode(codec.encode(state));
    expect(hashState(restored)).toBe(hashState(state));
    advance(state, 20);
    advance(restored, 20);
    expect(hashState(restored)).toBe(hashState(state));
  });

  it('preserves arbitrary nested plain data and numbers distinguished by the hash', () => {
    const state = Object.assign(match(2), {
      future: {
        values: [-0, 0, NaN, Infinity, -Infinity, ['number', '-0'], null, true],
        nested: JSON.parse('{"__proto__":{"value":-0},"array":["object",[]]}') as unknown,
      },
    });
    const restored = codec.decode(codec.encode(state));
    expect(restored).toEqual(state);
    expect(hashState(restored)).toBe(hashState(state));
  });
});
