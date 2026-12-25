import type { StatefulRng } from './types';

const UINT32_RANGE = 4294967296;

/**
 * Numerical Recipes LCG. The unsigned 32-bit state is the seed for resuming
 * a sequence; every seed from 0 through 2^32-1 is valid. Not for security.
 */
export function createRng(seed: number): StatefulRng {
  if (!Number.isInteger(seed) || seed < 0 || seed >= UINT32_RANGE) {
    throw new RangeError('RNG seed must be an unsigned 32-bit integer');
  }
  const state = new Uint32Array([seed]);
  return {
    get state() {
      return state[0];
    },
    next() {
      // The product stays below 2^53, so conversion to uint32 is exact.
      state[0] = state[0] * 1664525 + 1013904223;
      return state[0] / UINT32_RANGE;
    },
  };
}
