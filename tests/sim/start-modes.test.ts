import { describe, expect, it, vi } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import {
  DEFAULT_AIM_DURATION_TICKS, MAX_AIM_DURATION_TICKS, MIN_AIM_DURATION_TICKS, START_PAUSE_TICKS, TICK_RATE,
} from '../../src/sim/constants';
import { createMatch, hashState, stepMatch } from '../../src/sim';
import { dot, length } from '../../src/sim/math/vec';
import { initialHeading, isAimMode, pauseBehavior, startPauseTicks } from '../../src/sim/start-modes';
import { FlatWalls } from '../../src/sim/surfaces/flat-walls';
import type { MatchConfig, Surface, TickInput, Vec3 } from '../../src/sim/types';

const config = createFixture().config;
const surface = new FlatWalls(config.arenaWidth, config.arenaHeight);
const point = { x: 200, y: 180, z: 0 };
const mode = (startMode: MatchConfig['startMode']): MatchConfig => ({ ...config, startMode });

describe('start modes', () => {
  it('uses the surface center without consuming RNG and ignores pause input', () => {
    const next = vi.fn(() => 0.25);
    const heading = initialHeading(config, surface, point, { next });
    expect(heading).toEqual(surface.tangentToward(point, surface.center()));
    expect(next).not.toHaveBeenCalled();
    const worm = createFixture().worms[0];
    pauseBehavior(config, surface, worm, 1);
    expect(worm.heading).toEqual({ x: 1, y: 0, z: 0 });
    const centerless: Surface<Vec3> = { ...surfaceMethods(), center: () => null };
    expect(() => initialHeading(config, centerless, point, { next })).toThrow(/requires a surface center/);
  });

  it('starts aim toward center without an RNG draw', () => {
    const next = vi.fn(() => 0.25);
    expect(initialHeading(mode('aim'), surface, point, { next }))
      .toEqual(initialHeading(mode('toward-center'), surface, point, { next }));
    expect(next).not.toHaveBeenCalled();
  });

  it('uses one RNG sample per random heading over the full circle and ignores pause input', () => {
    const next = vi.fn()
      .mockReturnValueOnce(0).mockReturnValueOnce(0.25)
      .mockReturnValueOnce(0.5).mockReturnValueOnce(0.75);
    const expected = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    for (const [x, y] of expected) {
      const heading = initialHeading(mode('random'), surface, point, { next });
      expect(heading.x).toBeCloseTo(x);
      expect(heading.y).toBeCloseTo(y);
      expect(heading.z).toBeCloseTo(0);
      expect(length(heading)).toBeCloseTo(1);
    }
    expect(next).toHaveBeenCalledTimes(4);
    const worm = createFixture().worms[0];
    pauseBehavior(mode('random'), surface, worm, 2);
    expect(worm.heading).toEqual({ x: 1, y: 0, z: 0 });
  });

  it('uses exactly one seeded sample per aim-random heading, just like random', () => {
    const next = vi.fn(() => 0.25);
    const expected = initialHeading(mode('random'), surface, point, { next });
    for (let i = 0; i < 6; i += 1) {
      expect(initialHeading(mode('aim-random'), surface, point, { next })).toEqual(expected);
    }
    expect(next).toHaveBeenCalledTimes(7);
    const random = createMatch(mode('random'), 81);
    const aimRandom = createMatch(mode('aim-random'), 81);
    expect(aimRandom.worms.map((worm) => worm.heading)).toEqual(random.worms.map((worm) => worm.heading));
    expect(aimRandom.rngState).toBe(random.rngState);
  });

  it('keeps random and aim headings tangent on a centerless surface', () => {
    const up = { x: 1, y: 0, z: 0 };
    const centerless: Surface<Vec3> = { ...surfaceMethods(), center: () => null, up: () => up };
    const next = vi.fn(() => 0.25);
    const aim = initialHeading(mode('aim'), centerless, point, { next });
    expect(next).not.toHaveBeenCalled();
    expect(aim).toEqual({ x: 0, y: 1, z: 0 });
    const random = initialHeading(mode('random'), centerless, point, { next });
    const aimRandom = initialHeading(mode('aim-random'), centerless, point, { next });
    for (const heading of [aim, random, aimRandom]) {
      expect(dot(heading, up)).toBeCloseTo(0);
      expect(length(heading)).toBeCloseTo(1);
    }
    const worm = createFixture().worms[0];
    worm.heading = aim;
    pauseBehavior(mode('aim'), centerless, worm, 1);
    expect(dot(worm.heading, up)).toBeCloseTo(0);
    expect(length(worm.heading)).toBeCloseTo(1);
    expect(worm.heading).not.toEqual(aim);
  });

  it('returns the configured aim duration and the standard pause for other modes', () => {
    expect([MIN_AIM_DURATION_TICKS, DEFAULT_AIM_DURATION_TICKS, MAX_AIM_DURATION_TICKS])
      .toEqual([60, 180, 300]);
    expect([isAimMode('toward-center'), isAimMode('random'), isAimMode('aim'), isAimMode('aim-random')])
      .toEqual([false, false, true, true]);
    for (const ticks of [TICK_RATE, 2 * TICK_RATE, 3 * TICK_RATE, 5 * TICK_RATE]) {
      for (const startMode of ['aim', 'aim-random'] as const) {
        expect(startPauseTicks({ ...mode(startMode), aimDurationTicks: ticks })).toBe(ticks);
      }
      expect(startPauseTicks({ ...mode('random'), aimDurationTicks: ticks })).toBe(START_PAUSE_TICKS);
      expect(startPauseTicks({ ...config, aimDurationTicks: ticks })).toBe(START_PAUSE_TICKS);
    }
  });

  it('steers aim with the same left/right convention and turn rate as movement', () => {
    for (const startMode of ['aim', 'aim-random'] as const) {
      for (const input of [0, 1, 2, 3] as TickInput[]) {
        const paused = createMatch(mode(startMode), 9);
        const moving = createMatch(mode(startMode), 9);
        moving.phase = 'running';
        const original = paused.worms[0].heading;
        stepMatch(paused, [input, 0]);
        stepMatch(moving, [input, 0]);
        expect(paused.worms[0].heading).toEqual(moving.worms[0].heading);
        if (input === 0 || input === 3) expect(paused.worms[0].heading).toEqual(original);
        else expect(paused.worms[0].heading).not.toEqual(original);
      }
    }
  });

  it('holds position for the whole aim pause, locks heading at the transition and then moves', () => {
    for (const startMode of ['aim', 'aim-random'] as const) {
      for (const ticks of [TICK_RATE, 2 * TICK_RATE, 3 * TICK_RATE, 5 * TICK_RATE]) {
        const state = createMatch({ ...mode(startMode), aimDurationTicks: ticks }, 12);
        const worm = state.worms[0];
        const position = worm.position;
        const heading = worm.heading;
        expect(state.pauseTicksRemaining).toBe(ticks);
        for (let i = 0; i < ticks - 1; i += 1) stepMatch(state, [0, 0]);
        expect(state.phase).toBe('start-pause');
        expect(state.pauseTicksRemaining).toBe(1);
        stepMatch(state, [1, 0]);
        expect(state.phase).toBe('running');
        expect(worm.position).toEqual(position);
        expect(state.trails).toEqual([]);
        expect(worm.heading).not.toEqual(heading);
        const locked = worm.heading;
        stepMatch(state, [0, 0]);
        expect(worm.heading).toEqual(locked);
        expect(worm.position).not.toEqual(position);
      }
    }
  });

  it('replays random and aim matches deterministically from the same seed and inputs', () => {
    for (const startMode of ['random', 'aim', 'aim-random'] as const) {
      const a = createMatch(mode(startMode), 123);
      const b = createMatch(mode(startMode), 123);
      expect(hashState(a)).toBe(hashState(b));
      for (let tick = 0; tick < 200; tick += 1) {
        const inputs = [tick % 2 === 0 ? 1 : 0, 2] as const;
        expect(stepMatch(a, inputs)).toEqual(stepMatch(b, inputs));
        expect(hashState(a)).toBe(hashState(b));
      }
    }
  });

  it('gives aim-random different headings for different seeds', () => {
    const a = createMatch(mode('aim-random'), 123);
    const b = createMatch(mode('aim-random'), 456);
    expect(a.worms.map((worm) => worm.heading)).not.toEqual(b.worms.map((worm) => worm.heading));
    expect(hashState(a)).not.toBe(hashState(b));
  });
});

function surfaceMethods(): Surface<Vec3> {
  return {
    step: (p, heading, distance) => surface.step(p, heading, distance),
    gatePieces: (from, to) => surface.gatePieces(from, to),
    queryPieces: (piece) => surface.queryPieces(piece),
    up: () => surface.up(),
    worldPosition: (p) => surface.worldPosition(p),
    boundaries: () => surface.boundaries(),
    distance: (a, b) => surface.distance(a, b),
    samplePoint: (rng) => surface.samplePoint(rng),
    tangentToward: (a, b) => surface.tangentToward(a, b),
    center: () => surface.center(),
  };
}
