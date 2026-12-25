import { describe, expect, it, vi } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import { applyEffect, expireEffects } from '../../src/sim/bonuses/core';
import { detectCollisions, GATE_EPSILON } from '../../src/sim/collide';
import type { CollisionStep } from '../../src/sim/collide';
import { OWN_TRAIL_IGNORE_LENGTH } from '../../src/sim/constants';
import { buildGrid } from '../../src/sim/grid';
import { FlatWalls } from '../../src/sim/surfaces/flat-walls';
import { FlatWrap } from '../../src/sim/surfaces/flat-wrap';
import type { Gate, Segment, TrailSegment, Vec3 } from '../../src/sim/types';

const p = (x: number, y: number): Vec3 => ({ x, y, z: 0 });
const line = (x: number, y: number, x2: number, y2: number): Segment => ({
  from: p(x, y), to: p(x2, y2),
});
const trail = (segment: Segment, owner = 1, tick = 1, stroke = 0, width = 4): TrailSegment => ({
  ...segment, owner, tick, stroke, width,
});
const step = (slot: number, segment: Segment, headRadius = 1): CollisionStep<Vec3> => ({
  worm: { slot, position: segment.to, headRadius, stroke: 0, gapStart: null },
  previousPosition: segment.from,
  pieces: [segment],
});
const surface = new FlatWalls(200, 200);

describe('tick collisions', () => {
  it('sweeps fast heads against trail width and walls without tunnelling', () => {
    const trails = [trail(line(100, 50, 100, 150))];
    const grid = buildGrid(surface.boundaries(), trails, []);
    const steps = [
      step(0, line(20, 100, 180, 100)),
      step(2, line(160, 20, 210, 20)),
      step(3, line(20, 40, 90, 40)),
      step(4, line(20, 152.9, 180, 152.9)),
      step(5, line(20, 153.1, 170, 153.1)),
    ];
    expect(detectCollisions(surface, grid, trails, steps, 2).deaths).toEqual([0, 2, 4]);
  });

  it('ignores only the recent own stroke distance, including partial long segments', () => {
    const trails = [
      trail(line(10, 50, 50, 50), 0),
      trail(line(50, 50, 50 + OWN_TRAIL_IGNORE_LENGTH, 50), 0),
      trail(line(70, 50, 90, 50), 2),
    ];
    const grid = buildGrid([], trails, []);
    const recent = step(0, line(59, 50, 59, 55));
    const older = step(0, line(30, 45, 30, 55));
    const foreign = step(0, line(80, 45, 80, 55));
    expect(detectCollisions(surface, grid, trails, [recent], 2).deaths).toEqual([]);
    expect(detectCollisions(surface, grid, trails, [older], 2).deaths).toEqual([0]);
    expect(detectCollisions(surface, grid, trails, [foreign], 2).deaths).toEqual([0]);

    const longTrail = [trail(line(10, 80, 60, 80), 0)];
    const longGrid = buildGrid([], longTrail, []);
    expect(detectCollisions(surface, longGrid, longTrail, [step(0, line(59, 80, 59, 85))], 2).deaths).toEqual([]);
    expect(detectCollisions(surface, longGrid, longTrail, [step(0, line(30, 75, 30, 85))], 2).deaths).toEqual([0]);
  });

  it('does not collide with its newly laid fast step, but does with an older stroke', () => {
    const trails = [
      trail(line(50, 50, 50, 70), 0, 1, 0),
      trail(line(20, 60, 100, 60), 0, 2, 1),
    ];
    const grid = buildGrid([], trails, []);
    const moving = step(0, line(20, 60, 100, 60));
    const current = { ...moving, worm: { ...moving.worm, stroke: 1 } };
    expect(detectCollisions(surface, buildGrid([], [trails[1]], []), [trails[1]], [current], 2).deaths).toEqual([]);
    expect(detectCollisions(surface, grid, trails, [current], 2).deaths).toEqual([0]);
  });

  it('consumes the own-trail allowance while moving in a gap', () => {
    const trails = [trail(line(10, 50, 50, 50), 0)];
    const moving = step(0, line(50, 60, 50, 50));
    const inGap = { ...moving, worm: { ...moving.worm, gapStart: p(50, 50) } };
    expect(detectCollisions(surface, buildGrid([], trails, []), trails, [inGap], 2).deaths).toEqual([0]);
  });

  it('ignores a wide recent stroke after expiry and on a thick quarter turn, not older pieces', () => {
    const trails = [trail(line(20, 50, 100, 50), 0, 1, 0, 10)];
    const grid = buildGrid([], trails, []);
    for (const radius of [2.5, 5]) {
      const turn = step(0, line(100, 50, 100, 55), radius);
      expect(detectCollisions(surface, grid, trails, [turn], 2).deaths).toEqual([]);
      const returnToOlder = step(0, line(50, 45, 50, 55), radius);
      expect(detectCollisions(surface, grid, trails, [returnToOlder], 2).deaths).toEqual([0]);
    }
  });

  it('does not self-kill turning after one stacked Thick expires', () => {
    const worm = createFixture().worms[0];
    applyEffect(worm, 'thick', 'stack', 100);
    applyEffect(worm, 'thick', 'stack', 100);
    for (let i = 0; i < 30; i += 1) expireEffects([worm]);
    const trails = [trail(line(20, 50, 100, 50), worm.slot, 1, 0, worm.width)];
    worm.effects[0].ticksLeft = 1;
    for (let i = 0; i < 30; i += 1) {
      expireEffects([worm]);
      const turn = step(worm.slot, line(100, 50, 100, 55), worm.headRadius);
      expect(detectCollisions(surface, buildGrid([], trails, []), trails, [turn], 2).deaths).toEqual([]);
    }
  });

  it('uses surface distance and reports both heads and all other hits in one tick', () => {
    const distance = vi.spyOn(surface, 'distance');
    const trails = [trail(line(130, 20, 130, 40))];
    const grid = buildGrid([], trails, []);
    const steps = [
      step(0, line(20, 100, 49.5, 100)),
      step(1, line(80, 100, 50.5, 100)),
      step(2, line(100, 30, 150, 30)),
    ];
    expect(detectCollisions(surface, grid, trails, steps, 2).deaths).toEqual([0, 1, 2]);
    expect(distance).toHaveBeenCalledWith(p(49.5, 100), p(50.5, 100));
    distance.mockRestore();
  });

  it('counts own and foreign gate crossings once per gate, including at the end of a piece', () => {
    const gates: Gate[] = [
      { ...line(40, 40, 40, 60), owner: 0, tick: 1 },
      { ...line(60, 40, 60, 60), owner: 1, tick: 1 },
    ];
    const grid = buildGrid([], [], gates);
    const moving = step(0, line(20, 50, 80, 50));
    const pieces = [line(20, 50, 40, 50), line(40, 50, 80, 50)];
    expect(detectCollisions(surface, grid, [], [{ ...moving, pieces }], 2)).toEqual({
      deaths: [],
      causes: [],
      crossings: [
        { worm: 0, gateOwner: 0, gateIndex: 0 },
        { worm: 0, gateOwner: 1, gateIndex: 1 },
      ],
    });
    expect(detectCollisions(surface, grid, [], [step(0, line(40, 50, 50, 50))], 3).crossings).toEqual([]);
    expect(detectCollisions(surface, grid, [], [step(0, line(40, 42, 40, 58))], 3).crossings).toEqual([]);
  });

  it('counts the boundary tick, not the next tick, for foreign gates', () => {
    const gate: Gate = { ...line(100, 40, 100, 60), owner: 1, tick: 1 };
    const grid = buildGrid([], [], [gate]);
    for (const end of [100, 100 - 0.5 * GATE_EPSILON]) {
      const first = detectCollisions(surface, grid, [], [step(0, line(90, 50, end, 50))], 2);
      const second = detectCollisions(surface, grid, [], [step(0, line(end, 50, 110, 50))], 3);
      expect(first.crossings).toEqual([{ worm: 0, gateOwner: 1, gateIndex: 0 }]);
      expect(second.crossings).toEqual([]);
    }
    expect(detectCollisions(surface, grid, [], [step(0, line(90, 70, 110, 70))], 2).crossings).toEqual([]);
  });

  it('skips a new own gate but permits another worm and later own crossings', () => {
    const gate: Gate = { ...line(100, 40, 100, 60), owner: 0, tick: 2 };
    const grid = buildGrid([], [], [gate]);
    expect(detectCollisions(surface, grid, [], [step(0, line(90, 50, 110, 50))], 2).crossings).toEqual([]);
    expect(detectCollisions(surface, grid, [], [step(1, line(90, 50, 110, 50))], 2).crossings).toHaveLength(1);
    expect(detectCollisions(surface, grid, [], [step(0, line(90, 50, 110, 50))], 3).crossings).toHaveLength(1);
  });

  it('hits a trail and opposing heads across an edge, and detects heads across a corner', () => {
    const wrap = new FlatWrap(100, 100);
    const trails = [trail(line(98, 40, 98, 60), 3)];
    expect(detectCollisions(wrap, buildGrid([], trails, []), trails, [
      step(0, line(0.9, 45, 0.9, 55)),
    ], 2).deaths).toEqual([0]);
    expect(detectCollisions(wrap, buildGrid([], [], []), [], [
      step(0, line(2.5, 50, 0.5, 50)),
      step(1, line(97.5, 50, 99.5, 50)),
    ], 2).deaths).toEqual([0, 1]);
    expect(detectCollisions(wrap, buildGrid([], [], []), [], [
      step(0, line(0.5, 0.5, 0.5, 0.5)),
      step(1, line(99.5, 99.5, 99.5, 99.5)),
    ], 2).deaths).toEqual([0, 1]);
  });

  it('counts split gate pieces once per owner and tick, even at the seam', () => {
    const wrap = new FlatWrap(100, 100);
    const gates: Gate[] = [
      ...wrap.gatePieces(p(98, 40), p(2, 60)).map((piece) => ({ ...piece, owner: 1, tick: 5 })),
      { ...line(99, 40, 99, 60), owner: 1, tick: 6 },
    ];
    const crossing = step(0, line(0, 48, 0, 52));
    expect(detectCollisions(wrap, buildGrid([], [], gates), [], [crossing], 7).crossings).toEqual([
      { worm: 0, gateOwner: 1, gateIndex: 1 },
    ]);
    expect(detectCollisions(wrap, buildGrid([], [], gates), [], [step(0, line(98, 50, 100, 50))], 7)
      .crossings).toEqual([
      { worm: 0, gateOwner: 1, gateIndex: 0 },
      { worm: 0, gateOwner: 1, gateIndex: 2 },
    ]);
  });

  it('includes obstacle half width locally and across a seam beyond head radius', () => {
    const wrap = new FlatWrap(100, 100);
    const obstacle = { ...line(95, 30, 95, 70), width: 20 };
    const grid = buildGrid([obstacle], [], [], 10);
    expect(detectCollisions(wrap, grid, [], [step(0, line(4, 45, 4, 55))], 2).deaths).toEqual([0]);
    expect(detectCollisions(wrap, grid, [], [step(0, line(7, 45, 7, 55))], 2).deaths).toEqual([]);
    expect(detectCollisions(surface, grid, [], [step(0, line(85, 45, 85, 55))], 2).deaths).toEqual([0]);
  });

  it('classifies first hits in detection order and simultaneous head collisions', () => {
    const obstacle = { ...line(100, 30, 100, 70), width: 4 };
    const moving = step(0, line(90, 50, 110, 50));
    expect(detectCollisions(surface, buildGrid([obstacle], [], []), [], [moving], 2).causes)
      .toEqual([{ kind: 'obstacle' }]);
    expect(detectCollisions(surface, buildGrid([line(100, 30, 100, 70)], [], []), [], [moving], 2).causes)
      .toEqual([{ kind: 'wall' }]);
    for (const owner of [0, 3]) {
      const trails = [trail(line(100, 30, 100, 70), owner, 1, 1)];
      expect(detectCollisions(surface, buildGrid([], trails, []), trails, [moving], 2).causes)
        .toEqual([{ kind: 'trail', owner }]);
    }
    const heads = [step(0, line(90, 50, 100, 50)), step(1, line(110, 50, 101, 50))];
    expect(detectCollisions(surface, buildGrid([], [], []), [], heads, 2)).toEqual({
      deaths: [0, 1], causes: [{ kind: 'head', other: 1 }, { kind: 'head', other: 0 }], crossings: [],
    });
    expect(detectCollisions(surface, buildGrid([obstacle], [], []), [], heads, 2).causes)
      .toEqual([{ kind: 'obstacle' }, { kind: 'obstacle' }]);
    const wrap = new FlatWrap(100, 100);
    const trails = [trail(line(98, 40, 98, 60), 3)];
    expect(detectCollisions(wrap, buildGrid([], trails, []), trails, [step(0, line(0.9, 45, 0.9, 55))], 2).causes)
      .toEqual([{ kind: 'trail', owner: 3 }]);
    expect(detectCollisions(wrap, buildGrid([], [], []), [], [
      step(0, line(0.5, 50, 0.5, 50)), step(1, line(99.5, 50, 99.5, 50)),
    ], 2).causes).toEqual([{ kind: 'head', other: 1 }, { kind: 'head', other: 0 }]);
  });
});
