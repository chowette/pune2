export const TICK_RATE = 60;
export const MAX_WORMS = 8;
export const MAX_LOCAL_PLAYERS = 6;
export const MIN_PLAYERS = 2;

// M1 playtest placeholders. Distances are in arena units, durations in ticks
// unless indicated, and angular speeds are in radians per second.
export const ARENA_WIDTH = 960;
export const ARENA_HEIGHT = 640;
export const WORM_SPEED = 90;
export const TURN_RATE = 4.0;
export const TRAIL_WIDTH = 5;
export const HEAD_RADIUS = TRAIL_WIDTH / 2;
export const GRID_CELL_SIZE = 2 * TRAIL_WIDTH;
export const OWN_TRAIL_IGNORE_LENGTH = 2 * TRAIL_WIDTH;
export const GAP_INTERVAL_MIN_TICKS = 2 * TICK_RATE;
export const GAP_INTERVAL_MAX_TICKS = 5 * TICK_RATE;
export const GAP_LENGTH = 20;
export const MIN_SOLID_TICKS = 12;
export const SPAWN_MIN_WORM_DISTANCE = 140;
export const SPAWN_MIN_BOUNDARY_DISTANCE = 60;
// M3 playtest placeholders, in arena units except the count.
export const OBSTACLE_COUNT = 5;
export const OBSTACLE_LENGTH = 100;
export const OBSTACLE_WIDTH = 10;
export const START_PAUSE_TICKS = 2 * TICK_RATE;
export const ROUND_END_PAUSE_TICKS = 2.5 * TICK_RATE;
export const DEFAULT_AIM_DURATION_TICKS = 3 * TICK_RATE;
export const MIN_AIM_DURATION_TICKS = TICK_RATE;
export const MAX_AIM_DURATION_TICKS = 5 * TICK_RATE;

export const DEFAULT_GAMEPLAY_PERCENT = 100;
export const MIN_SPEED_PERCENT = 75;
export const MAX_SPEED_PERCENT = 200;
export const MIN_GAP_SIZE_PERCENT = 60;
export const MAX_GAP_SIZE_PERCENT = 300;
export const MIN_GAP_FREQUENCY_PERCENT = 50;
export const MAX_GAP_FREQUENCY_PERCENT = 800;

export const POINTS_PER_OPPONENT_FOR_TARGET = 10;
export const MIN_WIN_LEAD = 2;
