import { describe, expect, it } from 'vitest';
import { createFixture } from '../../../dev/fixtures';
import { GAP_FLOOR_MARGIN } from '../../../src/sim/bonuses/constants';
import { applyEffect, expireEffects } from '../../../src/sim/bonuses/core';
import { gapLength } from '../../../src/sim/bonuses/trail-effects';
import { detectCollisions } from '../../../src/sim/collide';
import { HEAD_RADIUS, TRAIL_WIDTH } from '../../../src/sim/constants';
import { buildGrid } from '../../../src/sim/grid';
import { FlatWalls } from '../../../src/sim/surfaces/flat-walls';
import type { TrailSegment, Vec3 } from '../../../src/sim/types';

const p = (x: number, y: number): Vec3 => ({ x, y, z: 0 });

describe('bonus gap length', () => {
  it('keeps 60% gaps unmodified by default and floors small plus big modifiers', () => {
    const worms = createFixture().worms;
    const worm = worms[0];
    expect(gapLength(worm, worms, 12)).toBe(12);
    worm.effects = [{ kind: 'small-gaps', ticksLeft: 1 }];
    expect(gapLength(worm, worms, 12)).toBe(2 * (HEAD_RADIUS + TRAIL_WIDTH / 2) + GAP_FLOOR_MARGIN);
    worm.effects.push({ kind: 'big-gaps', ticksLeft: 1 });
    expect(gapLength(worm, worms, 12)).toBe(2 * (HEAD_RADIUS + TRAIL_WIDTH / 2) + GAP_FLOOR_MARGIN);
    worm.effects = [];
    worms[1].alive = false;
    worms[1].headRadius = 100;
    expect(gapLength(worm, worms, 12)).toBe(12);
  });

  it('lets a thick head cross a minimum gap in a normal-width trail', () => {
    const worms = createFixture().worms;
    worms[0].effects = [{ kind: 'small-gaps', ticksLeft: 1 }];
    worms[1].headRadius = HEAD_RADIUS * 2;
    const gap = gapLength(worms[0], worms, 12);
    const trails: TrailSegment[] = [
      { from: p(10, 100), to: p(100 - gap / 2, 100), owner: 0, stroke: 0, tick: 1, width: TRAIL_WIDTH },
      { from: p(100 + gap / 2, 100), to: p(190, 100), owner: 0, stroke: 1, tick: 1, width: TRAIL_WIDTH },
    ];
    const step = {
      worm: { slot: 1, position: p(100, 110), headRadius: worms[1].headRadius, stroke: 0, gapStart: null },
      previousPosition: p(100, 90), pieces: [{ from: p(100, 90), to: p(100, 110) }],
    };
    expect(detectCollisions(new FlatWalls(200, 200), buildGrid([], trails, []), trails, [step], 2).deaths)
      .toEqual([]);
  });

  it('uses the current dimensions of a worm during a size ramp', () => {
    const worms = createFixture().worms;
    applyEffect(worms[0], 'thick');
    applyEffect(worms[0], 'small-gaps');
    for (let i = 0; i < 15; i += 1) expireEffects(worms);
    expect(gapLength(worms[0], worms, 12))
      .toBeCloseTo(2 * (worms[0].headRadius + worms[0].width / 2) + GAP_FLOOR_MARGIN);
  });
});
