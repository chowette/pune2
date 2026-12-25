import { describe, expect, it, vi } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import { SPAWN_MIN_BOUNDARY_DISTANCE, SPAWN_MIN_WORM_DISTANCE } from '../../src/sim/constants';
import { placeObstacles } from '../../src/sim/obstacles';
import { createRng } from '../../src/sim/rng';
import { spawnPoints } from '../../src/sim/spawn';
import { FlatWalls } from '../../src/sim/surfaces/flat-walls';

describe('spawn spacing', () => {
  it('leaves obstacle placement empty without consuming random samples when disabled', () => {
    const surface = new FlatWalls(960, 640);
    const next = vi.fn(() => 0.5);
    expect(placeObstacles({ ...createFixture().config, obstacles: false }, surface, { next })).toEqual([]);
    expect(next).not.toHaveBeenCalled();
  });

  it('uses the surface sampler and rejects points near walls, the center or another worm', () => {
    const surface = new FlatWalls(960, 640);
    const samples = [0, 0, 0.5, 0.5, 0.2, 0.2, 0.21, 0.2, 0.8, 0.8];
    let index = 0;
    const points = spawnPoints(surface, { next: () => samples[index++] }, 2);
    expect(index).toBe(10);
    expect(points).toEqual([{ x: 192, y: 128, z: 0 }, { x: 768, y: 512, z: 0 }]);
  });

  it('respects both distances for eight deterministic samples', () => {
    const surface = new FlatWalls(960, 640);
    const points = spawnPoints(surface, createRng(42), 8);
    for (let i = 0; i < points.length; i += 1) {
      expect(points[i].x).toBeGreaterThanOrEqual(SPAWN_MIN_BOUNDARY_DISTANCE);
      expect(points[i].x).toBeLessThanOrEqual(960 - SPAWN_MIN_BOUNDARY_DISTANCE);
      expect(points[i].y).toBeGreaterThanOrEqual(SPAWN_MIN_BOUNDARY_DISTANCE);
      expect(points[i].y).toBeLessThanOrEqual(640 - SPAWN_MIN_BOUNDARY_DISTANCE);
      for (let j = 0; j < i; j += 1) {
        expect(surface.distance(points[i], points[j])).toBeGreaterThanOrEqual(SPAWN_MIN_WORM_DISTANCE);
      }
    }
    expect(spawnPoints(surface, createRng(42), 8)).toEqual(points);
  });

  it('fails boundedly rather than looping forever on an impossible arena', () => {
    expect(() => spawnPoints(new FlatWalls(100, 100), createRng(1), 2)).toThrow(RangeError);
  });

  it('rejects points inside obstacle clearance including half its width', () => {
    const surface = new FlatWalls(1000, 1000);
    const samples = [0.2, 0.26, 0.2, 0.27];
    let index = 0;
    const obstacles = [{ from: { x: 100, y: 200, z: 0 }, to: { x: 300, y: 200, z: 0 }, width: 20 }];
    expect(spawnPoints(surface, { next: () => samples[index++] }, 1, obstacles))
      .toEqual([{ x: 200, y: 270, z: 0 }]);
    expect(index).toBe(4);
  });
});
