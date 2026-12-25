import type { SimEvent, SimState, Surface, Vec3 } from '../types';
import { expireEffects as expireWormEffects } from './core';
import { collectPickups as collect } from './pickups';
import { clearBoard } from './world-effects';

export { speedFactor, steer } from './movement';
export { spawnPickup } from './pickups';
export { gapLength } from './trail-effects';

/** stepMatch calls this before movement; collection registers the effect after movement. */
export function expireEffects(state: SimState): void {
  const { enabled, kinds } = state.config.bonuses;
  if (enabled && kinds.length > 0) expireWormEffects(state.worms);
}

export function collectPickups(state: SimState, surface: Surface<Vec3>, events: SimEvent[]): void {
  collect(state, surface, events, (board, kind) => {
    if (kind === 'clear-board') clearBoard(board);
  });
}
