import { TICK_RATE } from '../constants';

// Provisional values pending playtest. Collection sets the timer after movement;
// the expiry hook decrements it before the next move (N timer ticks, N−1 boosted moves).
export const BONUS_DURATION_TICKS = 8 * TICK_RATE;
// Spawn cadence is also in simulation ticks.
export const PICKUP_INTERVAL_TICKS = 5 * TICK_RATE;
export const MAX_PICKUPS = 3;
export const PICKUP_RADIUS = 8;
export const PICKUP_PLACEMENT_ATTEMPTS = 32;
export const FAST_FACTOR = 1.5;
export const SLOW_FACTOR = 0.7;
export const THICK_FACTOR = 3;
export const THIN_FACTOR = 1 / THICK_FACTOR;
export const DEFAULT_MAX_STACKS = 2;
export const MIN_WIDTH_FACTOR = 0.2;
export const MAX_WIDTH_FACTOR = 6;
export const BIG_GAPS_FACTOR = 1.5;
export const SMALL_GAPS_FACTOR = 0.6;
export const DRUNK_TURN_RATE = 6;
export const GAP_FLOOR_MARGIN = 1;
