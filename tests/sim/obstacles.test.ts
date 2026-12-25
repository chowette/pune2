import { describe, expect, it, vi } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import { detectCollisions } from '../../src/sim/collide';
import {
  ARENA_HEIGHT, ARENA_WIDTH, HEAD_RADIUS, MAX_WORMS, OBSTACLE_COUNT, OBSTACLE_LENGTH, OBSTACLE_WIDTH,
  SPAWN_MIN_BOUNDARY_DISTANCE, SPAWN_MIN_WORM_DISTANCE, TICK_RATE,
} from '../../src/sim/constants';
import { buildGrid } from '../../src/sim/grid';
import { createMatch, stepMatch } from '../../src/sim/match';
import { placeObstacles } from '../../src/sim/obstacles';
import { createRng } from '../../src/sim/rng';
import { spawnPoints } from '../../src/sim/spawn';
import { createSurface } from '../../src/sim/surfaces';
import { FlatWalls } from '../../src/sim/surfaces/flat-walls';
import { FlatWrap } from '../../src/sim/surfaces/flat-wrap';
import type { MatchConfig, Obstacle, Segment, Surface, Vec3 } from '../../src/sim/types';

const modes = ['walls', 'wrap-around'] as const;

function config(arenaMode: MatchConfig['arenaMode'], count = MAX_WORMS): MatchConfig {
  const base = createFixture().config;
  return {
    ...base,
    arenaMode,
    obstacles: true,
    slots: Array.from({ length: count }, (_, i) => ({
      ...base.slots[i % base.slots.length], active: true, name: `Player ${i}`,
    })),
  };
}

function distance(point: Vec3, wall: Obstacle): number {
  const dx = wall.to.x - wall.from.x;
  const dy = wall.to.y - wall.from.y;
  const t = Math.max(0, Math.min(1,
    ((point.x - wall.from.x) * dx + (point.y - wall.from.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(point.x - wall.from.x - t * dx, point.y - wall.from.y - t * dy);
}

describe('random obstacles', () => {
  it('draws no random samples when disabled in either arena mode', () => {
    const next = vi.fn(() => 0.5);
    for (const arenaMode of modes) {
      const disabled = { ...config(arenaMode), obstacles: false };
      expect(placeObstacles(disabled, createSurface(disabled), { next })).toEqual([]);
    }
    expect(next).not.toHaveBeenCalled();
  });

  it('repeats seeded layouts and keeps every endpoint inside the edge clearance', () => {
    const match = config('walls');
    const surface = createSurface(match);
    const first = placeObstacles(match, surface, createRng(42));
    expect(first).toHaveLength(OBSTACLE_COUNT);
    expect(placeObstacles(match, surface, createRng(42))).toEqual(first);
    expect(placeObstacles(match, surface, createRng(43))).not.toEqual(first);
    const clearance = SPAWN_MIN_BOUNDARY_DISTANCE + OBSTACLE_WIDTH / 2;
    for (const wall of first) {
      expect(wall.width).toBe(OBSTACLE_WIDTH);
      expect(Math.hypot(wall.to.x - wall.from.x, wall.to.y - wall.from.y))
        .toBeCloseTo(OBSTACLE_LENGTH);
      for (const point of [wall.from, wall.to]) {
        expect(point.x).toBeGreaterThanOrEqual(clearance);
        expect(point.x).toBeLessThanOrEqual(ARENA_WIDTH - clearance);
        expect(point.y).toBeGreaterThanOrEqual(clearance);
        expect(point.y).toBeLessThanOrEqual(ARENA_HEIGHT - clearance);
      }
    }
  });

  it('keeps eight spawns spaced and clear, including across wrap seams', () => {
    for (const arenaMode of modes) {
      const match = config(arenaMode);
      const surface = createSurface(match);
      for (let seed = 0; seed < 100; seed += 1) {
        const rng = createRng(seed);
        const walls = placeObstacles(match, surface, rng);
        const points = spawnPoints(surface, rng, MAX_WORMS, walls);
        expect(points).toHaveLength(MAX_WORMS);
        for (let i = 0; i < points.length; i += 1) {
          for (let j = 0; j < i; j += 1) {
            expect(surface.distance(points[i], points[j])).toBeGreaterThanOrEqual(SPAWN_MIN_WORM_DISTANCE);
          }
          for (const wall of walls) {
            for (const dx of [-ARENA_WIDTH, 0, ARENA_WIDTH]) {
              for (const dy of [-ARENA_HEIGHT, 0, ARENA_HEIGHT]) {
                expect(distance({ ...points[i], x: points[i].x + dx, y: points[i].y + dy }, wall))
                  .toBeGreaterThanOrEqual(SPAWN_MIN_BOUNDARY_DISTANCE + wall.width / 2);
              }
            }
          }
        }
      }
    }
  });

  it.each(modes)('kills a worm grazing a generated obstacle in %s', (arenaMode) => {
    const state = createMatch(config(arenaMode, 2), 42);
    const wall = state.obstacles[0];
    const worm = state.worms[0];
    const horizontal = wall.from.y === wall.to.y;
    const offset = worm.headRadius + wall.width / 4;
    worm.position = {
      x: (wall.from.x + wall.to.x) / 2 - (horizontal ? 0 : offset),
      y: (wall.from.y + wall.to.y) / 2 - (horizontal ? offset : 0),
      z: 0,
    };
    worm.heading = horizontal ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    worm.speed = 2 * TICK_RATE;
    worm.ticksUntilGap = 100;
    state.worms[1].speed = 0;
    state.phase = 'running';
    const thin = structuredClone(state);
    thin.obstacles = thin.obstacles.map((segment) => ({ ...segment, width: 0 }));
    expect(stepMatch(thin, [0, 0])).not.toContainEqual(expect.objectContaining({ type: 'death', tick: 1, worm: 0 }));
    expect(stepMatch(state, [0, 0])).toContainEqual({ type: 'death', tick: 1, worm: 0, cause: { kind: 'obstacle' } });
    expect(worm.alive).toBe(false);
  });
});

describe('obstacle kill outline', () => {
  const point = (x: number, y: number): Vec3 => ({ x, y, z: 0 });
  const walls = new FlatWalls(300, 300);
  const wrap = new FlatWrap(300, 300);
  const obstacle: Obstacle = { from: point(100, 150), to: point(200, 150), width: OBSTACLE_WIDTH };
  const seamObstacle: Obstacle = { from: point(295, 100), to: point(295, 200), width: OBSTACLE_WIDTH };
  const radius = HEAD_RADIUS + OBSTACLE_WIDTH / 2;
  const epsilon = 0.001;

  function deaths(surface: Surface<Vec3>, wall: Obstacle, piece: Segment): readonly number[] {
    return detectCollisions(surface, buildGrid([wall], [], []), [], [{
      worm: { slot: 0, position: piece.to, headRadius: HEAD_RADIUS, stroke: 0, gapStart: null },
      previousPosition: piece.from,
      pieces: [piece],
    }], 1).deaths;
  }

  const cases: {
    name: string;
    surface: Surface<Vec3>;
    wall: Obstacle;
    path: (distance: number) => Segment;
  }[] = [
    {
      name: 'side',
      surface: walls,
      wall: obstacle,
      path: (distance) => ({ from: point(120, 150 + distance), to: point(180, 150 + distance) }),
    },
    {
      name: 'end face at from',
      surface: walls,
      wall: obstacle,
      path: (distance) => ({ from: point(80, 150), to: point(100 - distance, 150) }),
    },
    {
      name: 'end face at to',
      surface: walls,
      wall: obstacle,
      path: (distance) => ({ from: point(220, 150), to: point(200 + distance, 150) }),
    },
    {
      name: 'diagonal corner at from',
      surface: walls,
      wall: obstacle,
      path: (distance) => ({
        from: point(100 - 0.6 * (distance + 10), 150 + 0.8 * (distance + 10)),
        to: point(100 - 0.6 * distance, 150 + 0.8 * distance),
      }),
    },
    {
      name: 'diagonal corner at to',
      surface: walls,
      wall: obstacle,
      path: (distance) => ({
        from: point(200 + 0.6 * (distance + 10), 150 + 0.8 * (distance + 10)),
        to: point(200 + 0.6 * distance, 150 + 0.8 * distance),
      }),
    },
    {
      name: 'side across wrap seam',
      surface: wrap,
      wall: seamObstacle,
      path: (distance) => ({ from: point(distance - 5, 120), to: point(distance - 5, 180) }),
    },
  ];

  it.each(cases)('$name survives at and outside the radius, dies inside it', ({ surface, wall, path }) => {
    expect(deaths(surface, wall, path(radius + epsilon))).toEqual([]);
    expect(deaths(surface, wall, path(radius))).toEqual([]);
    expect(deaths(surface, wall, path(radius - epsilon))).toEqual([0]);
  });
});
