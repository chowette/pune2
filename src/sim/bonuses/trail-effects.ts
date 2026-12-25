import type { WormState } from '../types';
import { GAP_FLOOR_MARGIN } from './constants';
import { modifiers } from './core';

/** Leave enough space for the largest living head and both trail end caps. */
export function gapLength(worm: WormState, worms: readonly WormState[], base: number): number {
  const factor = modifiers(worm).gap;
  const largest = worms.reduce((radius, candidate) =>
    candidate.alive && candidate.headRadius > radius ? candidate.headRadius : radius, 0);
  const floor = 2 * (largest + worm.width / 2) + GAP_FLOOR_MARGIN;
  const length = base * factor;
  return length > floor ? length : floor;
}
