import { describe, expect, it } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import { FlatWalls } from '../../src/sim/surfaces/flat-walls';
import { appendTrail, beginGap, endGap, truncateAfterTick } from '../../src/sim/trails';
import type { Gate, TrailSegment, Vec3 } from '../../src/sim/types';

const p = (x: number, y = 0): Vec3 => ({ x, y, z: 0 });

describe('trail and gate bookkeeping', () => {
  it('uses identity gate and query pieces on walls', () => {
    const surface = new FlatWalls(100, 100);
    const piece = { from: p(1), to: p(3) };
    expect(surface.gatePieces(piece.from, piece.to)).toEqual([piece]);
    expect(surface.queryPieces(piece)).toEqual([piece]);
  });

  it('appends step pieces with stroke metadata and closes a gap into the next stroke', () => {
    const worm = createFixture().worms[0];
    const trails: TrailSegment[] = [];
    const gates: Gate[] = [];
    appendTrail(trails, worm, [{ from: p(0), to: p(1) }, { from: p(1), to: p(2) }], 10);
    beginGap(worm, p(2));
    expect(worm.gapStart).toEqual(p(2));
    endGap(gates, worm, [{ from: p(2), to: p(4) }], 11);
    appendTrail(trails, worm, [{ from: p(4), to: p(5) }], 12);
    expect(trails.map(({ owner, stroke, width, tick }) => ({ owner, stroke, width, tick }))).toEqual([
      { owner: 0, stroke: 1, width: worm.width, tick: 10 },
      { owner: 0, stroke: 1, width: worm.width, tick: 10 },
      { owner: 0, stroke: 2, width: worm.width, tick: 12 },
    ]);
    expect(gates).toEqual([{ from: p(2), to: p(4), owner: 0, tick: 11 }]);
    expect(worm.gapStart).toBeNull();
    expect(worm.stroke).toBe(2);
  });

  it('truncates newer ticks from both arrays while retaining the target tick', () => {
    const worm = createFixture().worms[0];
    const trails: TrailSegment[] = [];
    const gates: Gate[] = [];
    appendTrail(trails, worm, [{ from: p(0), to: p(1) }], 1);
    beginGap(worm, p(1));
    endGap(gates, worm, [{ from: p(1), to: p(2) }], 2);
    appendTrail(trails, worm, [{ from: p(2), to: p(3) }], 2);
    beginGap(worm, p(3));
    endGap(gates, worm, [{ from: p(3), to: p(4) }], 3);
    appendTrail(trails, worm, [{ from: p(4), to: p(5) }], 3);
    truncateAfterTick(trails, gates, 2);
    expect(trails.map((segment) => segment.tick)).toEqual([1, 2]);
    expect(gates.map((gate) => gate.tick)).toEqual([2]);
    truncateAfterTick(trails, gates, -1);
    expect(trails).toEqual([]);
    expect(gates).toEqual([]);
  });

  it('rejects invalid gap transitions and out-of-order appends', () => {
    const worm = createFixture().worms[0];
    const trails: TrailSegment[] = [];
    const gates: Gate[] = [];
    expect(() => endGap(gates, worm, [{ from: p(0), to: p(1) }], 1)).toThrow();
    beginGap(worm, p(0));
    expect(() => beginGap(worm, p(0))).toThrow();
    endGap(gates, worm, [{ from: p(0), to: p(1) }], 2);
    beginGap(worm, p(2));
    expect(() => endGap(gates, worm, [{ from: p(2), to: p(3) }], 1)).toThrow();
    expect(worm.gapStart).toEqual(p(2));
    appendTrail(trails, worm, [{ from: p(0), to: p(1) }], 2);
    expect(() => appendTrail(trails, worm, [], 1)).toThrow();
  });

  it('creates a gate per seam-free piece with shared owner and tick', () => {
    const worm = createFixture().worms[0];
    const gates: Gate[] = [];
    beginGap(worm, p(9));
    endGap(gates, worm, [{ from: p(9), to: p(10) }, { from: p(0), to: p(1) }], 5);
    expect(gates).toEqual([
      { from: p(9), to: p(10), owner: worm.slot, tick: 5 },
      { from: p(0), to: p(1), owner: worm.slot, tick: 5 },
    ]);
    expect(worm.gapStart).toBeNull();
    expect(worm.stroke).toBe(2);
  });
});
