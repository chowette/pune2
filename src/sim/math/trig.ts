import type { Trig } from '../types';

const PI = 3.141592653589793;
const HALF_PI = PI / 2;
const TWO_PI = PI * 2;

// Binary subtraction avoids host-specific integer rounding and remainder.
function reduce(radians: number): number {
  const negative = radians < 0;
  let value = negative ? -radians : radians;
  let period = TWO_PI;
  while (period <= value / 2) {
    period = period * 2;
  }
  while (period >= TWO_PI) {
    if (value >= period) value = value - period;
    period = period / 2;
  }
  if (value > PI) value = value - TWO_PI;
  return negative ? -value : value;
}

function sineReduced(angle: number): number {
  let x = angle;
  if (x > HALF_PI) x = PI - x;
  if (x < -HALF_PI) x = -PI - x;
  const x2 = x * x;
  // Taylor polynomial through x^17 on [-pi/2, pi/2].
  return x * (1 + x2 * (-1 / 6 + x2 * (1 / 120 + x2 * (-1 / 5040
    + x2 * (1 / 362880 + x2 * (-1 / 39916800 + x2 * (1 / 6227020800
    + x2 * (-1 / 1307674368000 + x2 / 355687428096000))))))));
}

/**
 * Absolute error is below 1e-9 for finite radians in [-1,000,000, 1,000,000].
 * Larger finite inputs are reduced deterministically but lose range-reduction
 * precision. Non-finite inputs return NaN.
 */
export const trig: Trig = {
  sin(radians) {
    return Number.isFinite(radians) ? sineReduced(reduce(radians)) : NaN;
  },
  cos(radians) {
    return Number.isFinite(radians) ? sineReduced(reduce(reduce(radians) + HALF_PI)) : NaN;
  },
};
