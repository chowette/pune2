import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createMatch, stepMatch } from '../../src/sim';
import { FlatWrap } from '../../src/sim/surfaces/flat-wrap';
import type { Segment, TickInput, Vec3 } from '../../src/sim/types';
import type { ReplayLog } from '../support/replay';

const p = (x: number, y: number): Vec3 => ({ x, y, z: 0 });
const line = (x: number, y: number, x2: number, y2: number): Segment => ({
  from: p(x, y), to: p(x2, y2),
});

describe('flat wrap surface', () => {
  const surface = new FlatWrap(100, 80);

  it('splits edge and corner steps, normalizes exact edges, and supports multiple laps', () => {
    expect(surface.step(p(98, 30), p(1, 0), 5)).toEqual({
      point: p(3, 30), heading: p(1, 0), pieces: [line(98, 30, 100, 30), line(0, 30, 3, 30)],
    });
    expect(surface.step(p(98, 78), p(1, 1), 4).pieces).toEqual([
      line(98, 78, 100, 80), line(0, 0, 2, 2),
    ]);
    expect(surface.step(p(2, 2), p(-1, -1), 4).pieces).toEqual([
      line(2, 2, 0, 0), line(100, 80, 98, 78),
    ]);
    expect(surface.step(p(99, 30), p(1, 0), 1).point).toEqual(p(0, 30));
    expect(surface.step(p(0, 30), p(-1, 0), 1).pieces).toEqual([line(100, 30, 99, 30)]);
    expect(surface.step(p(10, 20), p(1, 0), 205).pieces).toEqual([
      line(10, 20, 100, 20), line(0, 20, 100, 20), line(0, 20, 15, 20),
    ]);
    expect(surface.worldPosition(p(-201, 161))).toEqual(p(99, 1));
  });

  it('splits shortest gate chords at each seam, including a corner', () => {
    expect(surface.gatePieces(p(98, 30), p(2, 30))).toEqual([
      line(98, 30, 100, 30), line(0, 30, 2, 30),
    ]);
    expect(surface.gatePieces(p(98, 78), p(2, 2))).toEqual([
      line(98, 78, 100, 80), line(0, 0, 2, 2),
    ]);
    expect(surface.gatePieces(p(20, 20), p(30, 30))).toEqual([line(20, 20, 30, 30)]);
  });

  it('adds edge and corner query copies only within reach', () => {
    expect(surface.queryPieces(line(20, 20, 30, 30), 2)).toEqual([line(20, 20, 30, 30)]);
    expect(surface.queryPieces(line(1, 20, 2, 30), 2)).toEqual([
      line(1, 20, 2, 30), line(101, 20, 102, 30),
    ]);
    expect(surface.queryPieces(line(99, 79, 98, 78), 2)).toEqual([
      line(99, 79, 98, 78), line(99, -1, 98, -2),
      line(-1, 79, -2, 78), line(-1, -1, -2, -2),
    ]);
  });

  it('uses shortest wrapped offsets and has no boundaries', () => {
    expect(surface.distance(p(99, 79), p(1, 1))).toBeCloseTo(Math.sqrt(8));
    const tangent = surface.tangentToward(p(99, 79), p(1, 1));
    expect(tangent.x).toBeCloseTo(1 / Math.sqrt(2));
    expect(tangent.y).toBeCloseTo(1 / Math.sqrt(2));
    expect(surface.tangentToward(p(0, 0), p(100, 80))).toEqual(p(0, 0));
    expect(surface.boundaries()).toEqual([]);
    expect(surface.center()).toEqual(p(50, 40));
    expect(surface.samplePoint({ next: () => 0.25 })).toEqual(p(25, 20));
    expect(() => new FlatWrap(0, 80)).toThrow();
  });

  it('records an actual seam crossing in the wrap replay', () => {
    const log = JSON.parse(readFileSync(new URL('../fixtures/m3-wrap.log.json', import.meta.url), 'utf8')) as ReplayLog;
    const state = createMatch(log.config, log.seed);
    const inputs: TickInput[] = log.config.slots.map(() => 0);
    let change = 0;
    let seamCrossings = 0;
    for (let tick = 1; tick <= log.ticks; tick += 1) {
      while (change < log.changes.length && log.changes[change].tick === tick) {
        inputs[log.changes[change].slot] = log.changes[change].input;
        change += 1;
      }
      const previous = state.worms.map((worm) => worm.position);
      const round = state.round;
      stepMatch(state, inputs);
      if (state.round !== round) continue;
      state.worms.forEach((worm, index) => {
        const old = previous[index];
        if (Math.abs(worm.position.x - old.x) > log.config.arenaWidth / 2
          || Math.abs(worm.position.y - old.y) > log.config.arenaHeight / 2) seamCrossings += 1;
      });
    }
    expect(seamCrossings).toBeGreaterThan(0);
  });
});
