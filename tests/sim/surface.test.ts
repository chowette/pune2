import { describe, expect, it } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import { FlatWalls } from '../../src/sim/surfaces/flat-walls';
import { createSurface } from '../../src/sim/surfaces';
import type { Rng, Vec3 } from '../../src/sim/types';

const p = (x: number, y: number): Vec3 => ({ x, y, z: 0 });

describe('flat walled surface', () => {
  const surface = new FlatWalls(100, 80);

  it('returns a swept piece and preserves the heading even across a wall', () => {
    const from = p(98, 10);
    const heading = p(1, 0);
    expect(surface.step(from, heading, 5)).toEqual({
      point: p(103, 10), heading, pieces: [{ from, to: p(103, 10) }],
    });
    expect(surface.step(from, heading, 0).pieces).toEqual([{ from, to: from }]);
  });

  it('provides world position, up, four connected boundaries and center', () => {
    expect(surface.up()).toEqual({ x: 0, y: 0, z: 1 });
    expect(surface.worldPosition(p(5, 6))).toEqual(p(5, 6));
    expect(surface.boundaries()).toEqual([
      { from: p(0, 0), to: p(100, 0) },
      { from: p(100, 0), to: p(100, 80) },
      { from: p(100, 80), to: p(0, 80) },
      { from: p(0, 80), to: p(0, 0) },
    ]);
    expect(surface.center()).toEqual(p(50, 40));
  });

  it('computes distance and unit tangent, including coincident points', () => {
    expect(surface.distance(p(1, 2), p(4, 6))).toBe(5);
    const tangent = surface.tangentToward(p(1, 2), p(4, 6));
    expect(tangent.x).toBeCloseTo(0.6);
    expect(tangent.y).toBeCloseTo(0.8);
    expect(tangent.z).toBe(0);
    expect(surface.tangentToward(p(1, 2), p(1, 2))).toEqual(p(0, 0));
  });

  it('samples with the injected RNG within the rectangle', () => {
    const values = [0.25, 0.75, 0, 0.999];
    const rng: Rng = { next: () => values.shift() as number };
    expect(surface.samplePoint(rng)).toEqual(p(25, 60));
    expect(surface.samplePoint(rng)).toEqual(p(0, 79.92));
  });

  it('constructs walls or wrap-around from config and rejects invalid wall dimensions', () => {
    const config = createFixture().config;
    expect(createSurface(config).center()).toEqual(p(config.arenaWidth / 2, config.arenaHeight / 2));
    expect(createSurface({ ...config, arenaMode: 'wrap-around' }).boundaries()).toEqual([]);
    expect(() => new FlatWalls(0, 1)).toThrow();
    expect(() => new FlatWalls(1, Infinity)).toThrow();
  });
});
