import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  DEFAULT_AIM_DURATION_TICKS,
  HEAD_RADIUS,
  TRAIL_WIDTH,
  TURN_RATE,
  WORM_SPEED,
} from '../src/sim/constants';
import type { SimState, Vec3, WormState } from '../src/sim/types';
import { PLAYER_COLORS } from '../src/ui/palette';

function point(x: number, y: number): Vec3 {
  return { x, y, z: 0 };
}

function worm(slot: number, position: Vec3, heading: Vec3): WormState {
  return {
    slot,
    position,
    heading,
    speed: WORM_SPEED,
    turnRate: TURN_RATE,
    width: TRAIL_WIDTH,
    headRadius: HEAD_RADIUS,
    alive: true,
    stroke: slot === 0 ? 1 : 0,
    ticksUntilGap: 96,
    gapLengthRemaining: 0,
    gapStart: null,
    score: slot === 0 ? 4 : 2,
    gapsCrossed: slot === 0 ? 1 : 0,
    distance: slot === 0 ? 320 : 260,
    effects: [],
    prevInput: 0,
  };
}

/** Independently owned sample state for the renderer and HUD sandboxes. */
export function createFixture(): SimState {
  return {
    config: {
      arenaMode: 'walls',
      arenaWidth: ARENA_WIDTH,
      arenaHeight: ARENA_HEIGHT,
      obstacles: false,
      startMode: 'toward-center',
      aimDurationTicks: DEFAULT_AIM_DURATION_TICKS,
      bonuses: { enabled: false, kinds: [] },
      slots: [
        { active: true, name: 'Player 1', color: PLAYER_COLORS[0], binding: { kind: 'key', left: 'KeyA', right: 'KeyD' } },
        { active: true, name: 'Player 2', color: PLAYER_COLORS[1], binding: { kind: 'key', left: 'ArrowLeft', right: 'ArrowRight' } },
      ],
    },
    tick: 144,
    rngState: 42,
    round: 2,
    phase: 'running',
    pauseTicksRemaining: 0,
    worms: [
      worm(0, point(372, 250), point(1, 0)),
      worm(1, point(518, 380), point(-1, 0)),
    ],
    trails: [
      { from: point(290, 250), to: point(325, 250), owner: 0, stroke: 0, width: TRAIL_WIDTH, tick: 98 },
      { from: point(600, 380), to: point(554, 380), owner: 1, stroke: 0, width: TRAIL_WIDTH, tick: 114 },
      { from: point(341, 250), to: point(372, 250), owner: 0, stroke: 1, width: TRAIL_WIDTH, tick: 144 },
      { from: point(554, 380), to: point(518, 380), owner: 1, stroke: 0, width: TRAIL_WIDTH, tick: 144 },
    ],
    gates: [{ from: point(325, 250), to: point(341, 250), owner: 0, tick: 111 }],
    obstacles: [],
    pickups: [],
    clearedBeforeTick: -1,
  };
}
