import { describe, expect, it } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import { hashState } from '../../src/sim/hash';
import { trig } from '../../src/sim/math/trig';
import { createRng } from '../../src/sim/rng';
import type { SimState } from '../../src/sim/types';

describe('deterministic trig', () => {
  it('stays within 1e-9 of Math.sin and Math.cos across the documented range', () => {
    for (let i = -20000; i <= 20000; i++) {
      const angle = i * 50 + 0.123456789;
      expect(Math.abs(trig.sin(angle) - Math.sin(angle))).toBeLessThan(1e-9);
      expect(Math.abs(trig.cos(angle) - Math.cos(angle))).toBeLessThan(1e-9);
    }
    for (let i = -16; i <= 16; i++) {
      for (const offset of [-1e-10, 0, 1e-10]) {
        const angle = i * Math.PI / 2 + offset;
        expect(Math.abs(trig.sin(angle) - Math.sin(angle))).toBeLessThan(1e-9);
        expect(Math.abs(trig.cos(angle) - Math.cos(angle))).toBeLessThan(1e-9);
      }
    }
  });

  it('handles non-finite angles without looping', () => {
    for (const angle of [Infinity, -Infinity, NaN]) {
      expect(trig.sin(angle)).toBeNaN();
      expect(trig.cos(angle)).toBeNaN();
    }
  });
});

describe('seeded RNG', () => {
  it('produces the golden sequence for seed 42', () => {
    const rng = createRng(42);
    const states = [
      1083814273, 378494188, 2479403867, 955863294,
      1613448261, 110225632, 1921058495, 508781842,
    ];
    for (const state of states) {
      expect(rng.next()).toBe(state / 4294967296);
      expect(rng.state).toBe(state);
    }
  });

  it('resumes from its state and accepts zero while rejecting invalid seeds', () => {
    const rng = createRng(0);
    rng.next();
    const resumed = createRng(rng.state);
    for (let i = 0; i < 100; i++) expect(resumed.next()).toBe(rng.next());
    for (const invalid of [-1, 4294967296, 1.5, NaN, Infinity]) {
      expect(() => createRng(invalid)).toThrow(RangeError);
    }
  });
});

function reverseKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reverseKeys);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).reverse().map(([key, item]) => [key, reverseKeys(item)]),
    );
  }
  return value;
}

describe('state hash', () => {
  it('is independent of key insertion order throughout the state', () => {
    const state = createFixture();
    const reordered = reverseKeys(state) as SimState;
    expect(hashState(state)).toBe(hashState(reordered));
  });

  it('includes numeric bits, array order and reserved state', () => {
    const state = createFixture();
    const baseline = hashState(state);
    const changed = structuredClone(state);
    changed.clearedBeforeTick = 0;
    expect(hashState(changed)).not.toBe(baseline);
    changed.clearedBeforeTick = -1;
    changed.worms[0].prevInput = 1;
    expect(hashState(changed)).not.toBe(baseline);
    changed.worms[0].prevInput = 0;
    changed.worms.reverse();
    expect(hashState(changed)).not.toBe(baseline);

    const positiveZero = createFixture();
    const negativeZero = createFixture();
    positiveZero.worms[0].distance = 0;
    negativeZero.worms[0].distance = -0;
    expect(hashState(positiveZero)).not.toBe(hashState(negativeZero));
    negativeZero.worms[0].distance = Number.MIN_VALUE;
    expect(hashState(positiveZero)).not.toBe(hashState(negativeZero));
  });
});
