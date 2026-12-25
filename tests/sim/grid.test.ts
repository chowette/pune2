import { describe, expect, it } from 'vitest';
import { GRID_CELL_SIZE } from '../../src/sim/constants';
import { buildGrid, HashGrid } from '../../src/sim/grid';
import { FlatWalls } from '../../src/sim/surfaces/flat-walls';
import type { Gate, Segment, TrailSegment, Vec3 } from '../../src/sim/types';

const p = (x: number, y: number): Vec3 => ({ x, y, z: 0 });
const line = (x1: number, y1: number, x2: number, y2: number): Segment => ({
  from: p(x1, y1), to: p(x2, y2),
});

describe('hash grid', () => {
  it('finds walls, trails and gates along a swept step without duplicates in insertion order', () => {
    const walls = new FlatWalls(100, 100).boundaries();
    const trails: TrailSegment[] = [
      { ...line(30, 20, 30, 40), owner: 1, stroke: 0, width: 4, tick: 1 },
      { ...line(70, 20, 70, 40), owner: 0, stroke: 0, width: 2, tick: 2 },
    ];
    const gates: Gate[] = [{ ...line(50, 20, 50, 40), owner: 0, tick: 2 }];
    const grid = buildGrid(walls, trails, gates);
    expect(grid.cellSize).toBe(GRID_CELL_SIZE);
    expect(grid.query(line(-1, 30, 80, 30)).map(({ kind, index }) => [kind, index])).toEqual([
      ['wall', 3], ['trail', 0], ['trail', 1], ['gate', 0],
    ]);
    expect(grid.query(line(40, 80, 60, 80))).toEqual([]);
  });

  it('includes thick trails and query radius across cell boundaries and negative coordinates', () => {
    const trail: TrailSegment = { ...line(-14, -9, -14, -1), owner: 0, stroke: 0, width: 6, tick: 1 };
    const grid = buildGrid([], [trail], [], 10);
    expect(grid.query(line(-9, -8, -9, -2))).toEqual([]);
    expect(grid.query(line(-9, -8, -9, -2), 1.1).map((entry) => entry.kind)).toEqual(['trail']);
    expect(grid.query(line(-20, -8, -20, -2)).map((entry) => entry.kind)).toEqual(['trail']);
  });

  it('pads wall obstacles by half their width even across grid cells', () => {
    const obstacle = { ...line(15, 20, 15, 30), width: 12 };
    const grid = buildGrid([obstacle], [], [], 10);
    expect(grid.maxPadding).toBe(6);
    expect(grid.query(line(9, 21, 9, 29))).toMatchObject([{ kind: 'wall', index: 0 }]);
    expect(() => buildGrid([{ ...obstacle, width: -1 }], [], [])).toThrow();
  });

  it('can be rebuilt after truncation and rejects invalid geometry parameters', () => {
    const trail: TrailSegment = { ...line(1, 1, 2, 2), owner: 0, stroke: 0, width: 2, tick: 5 };
    expect(buildGrid([], [trail], []).query(line(0, 0, 3, 3))).toHaveLength(1);
    expect(buildGrid([], [], []).query(line(0, 0, 3, 3))).toEqual([]);
    expect(() => new HashGrid(0)).toThrow();
    expect(() => new HashGrid().query(line(0, 0, 1, 1), -1)).toThrow();
    expect(() => new HashGrid().query(line(Infinity, 0, 1, 1))).toThrow();
  });
});
