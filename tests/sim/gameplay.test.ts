import { describe, expect, it } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import {
  DEFAULT_GAMEPLAY_PERCENT, GAP_INTERVAL_MAX_TICKS, GAP_INTERVAL_MIN_TICKS, GAP_LENGTH,
  HEAD_RADIUS, MAX_GAP_FREQUENCY_PERCENT, MAX_GAP_SIZE_PERCENT, MAX_SPEED_PERCENT,
  MIN_GAP_FREQUENCY_PERCENT, MIN_GAP_SIZE_PERCENT, MIN_SOLID_TICKS, MIN_SPEED_PERCENT, TICK_RATE, TRAIL_WIDTH,
  TURN_RATE, WORM_SPEED,
} from '../../src/sim/constants';
import { resolveGameplay } from '../../src/sim/gameplay';
import { createMatch, stepMatch, targetScore } from '../../src/sim/match';
import { length, sub } from '../../src/sim/math/vec';
import type { MatchConfig, SimState, Vec3 } from '../../src/sim/types';

const config = createFixture().config;
const p = (x: number, y: number): Vec3 => ({ x, y, z: 0 });

function running(options: Partial<MatchConfig> = {}): SimState {
  const state = createMatch({ ...config, ...options }, 42);
  state.phase = 'running';
  state.pauseTicksRemaining = 0;
  state.worms[0].position = p(200, 200);
  state.worms[0].heading = p(1, 0);
  state.worms[1].position = p(600, 400);
  state.worms[1].heading = p(1, 0);
  state.worms.forEach((worm) => { worm.ticksUntilGap = 1000; });
  return state;
}

function layGap(percent: number): SimState {
  const state = running({ gapSizePercent: percent });
  state.worms[0].ticksUntilGap = 11;
  for (let tick = 0; tick < 100 && (state.gates.length === 0 || tick < 50); tick += 1) {
    stepMatch(state, [0, 0]);
  }
  return state;
}

describe('gameplay options', () => {
  it('resolves absent options to exact defaults without adding config keys', () => {
    const frozen = Object.freeze({ ...config });
    expect(resolveGameplay(frozen)).toEqual({
      speed: WORM_SPEED, turnRate: TURN_RATE, gapLength: GAP_LENGTH,
      gapIntervalMinTicks: GAP_INTERVAL_MIN_TICKS, gapIntervalMaxTicks: GAP_INTERVAL_MAX_TICKS,
    });
    expect(DEFAULT_GAMEPLAY_PERCENT).toBe(100);
    expect([WORM_SPEED, TURN_RATE, GAP_LENGTH, MIN_SOLID_TICKS]).toEqual([90, 4, 20, 12]);
    expect(frozen).not.toHaveProperty('speedPercent');
    expect(frozen).not.toHaveProperty('gapSizePercent');
    expect(frozen).not.toHaveProperty('gapFrequencyPercent');
    expect(resolveGameplay({ ...config, speedPercent: 100, gapSizePercent: 100, gapFrequencyPercent: 100 }))
      .toEqual(resolveGameplay(config));
  });

  it('clamps each option independently and rounds interval bounds', () => {
    expect([MIN_SPEED_PERCENT, MAX_SPEED_PERCENT, MIN_GAP_SIZE_PERCENT, MAX_GAP_SIZE_PERCENT,
      MIN_GAP_FREQUENCY_PERCENT, MAX_GAP_FREQUENCY_PERCENT]).toEqual([75, 200, 60, 300, 50, 800]);
    const low = Object.freeze({ ...config, speedPercent: -1, gapSizePercent: 0, gapFrequencyPercent: 1 });
    const high = Object.freeze({ ...config, speedPercent: 999, gapSizePercent: 999, gapFrequencyPercent: 999 });
    expect(resolveGameplay(low)).toEqual({
      speed: WORM_SPEED * 0.75, turnRate: TURN_RATE * 0.75, gapLength: GAP_LENGTH * 0.6,
      gapIntervalMinTicks: 240, gapIntervalMaxTicks: 600,
    });
    expect(resolveGameplay(high)).toEqual({
      speed: WORM_SPEED * 2, turnRate: TURN_RATE * 2, gapLength: GAP_LENGTH * 3,
      gapIntervalMinTicks: 15, gapIntervalMaxTicks: 38,
    });
    expect(resolveGameplay({ ...config, gapFrequencyPercent: 100.4 })).toMatchObject({
      gapIntervalMinTicks: Math.round(GAP_INTERVAL_MIN_TICKS / 1.004),
      gapIntervalMaxTicks: Math.round(GAP_INTERVAL_MAX_TICKS / 1.004),
    });
    expect(resolveGameplay({ ...config, speedPercent: NaN }).speed).toBe(WORM_SPEED);
  });

  it('doubles distance and turning rate at 200% while preserving the turning radius', () => {
    const normal = running();
    const fast = running({ speedPercent: 200 });
    for (const state of [normal, fast]) stepMatch(state, [1, 0]);
    expect(fast.worms[0].distance).toBe(normal.worms[0].distance * 2);
    expect(fast.worms[0].turnRate).toBe(normal.worms[0].turnRate * 2);
    expect(Math.atan2(fast.worms[0].heading.y, fast.worms[0].heading.x))
      .toBeCloseTo(2 * Math.atan2(normal.worms[0].heading.y, normal.worms[0].heading.x));
    expect(fast.worms[0].speed / fast.worms[0].turnRate).toBe(normal.worms[0].speed / normal.worms[0].turnRate);
    expect(normal.worms[0].speed / normal.worms[0].turnRate).toBe(22.5);
    for (const speedPercent of [75, 100, 200]) {
      const { speed, turnRate } = resolveGameplay({ ...config, speedPercent });
      expect(speed / turnRate).toBe(22.5);
    }
  });

  it('doubles the straight gate chord at 200% gap size', () => {
    const normal = layGap(100);
    const large = layGap(200);
    expect(normal.gates).toHaveLength(1);
    expect(large.gates).toHaveLength(1);
    const chord = (state: SimState): number => length(sub(state.gates[0].to, state.gates[0].from));
    expect(chord(normal)).toBeCloseTo(GAP_LENGTH);
    expect(chord(large)).toBeCloseTo(2 * chord(normal));
  });

  it('steers a worm through the middle of a 60% gap alive', () => {
    const state = layGap(60);
    expect(state.gates).toHaveLength(1);
    const gate = state.gates[0];
    expect(length(sub(gate.to, gate.from))).toBeCloseTo(12);
    expect(12 - 2 * (HEAD_RADIUS + TRAIL_WIDTH / 2)).toBe(2);
    const crossing = state.worms[1];
    crossing.position = p((gate.from.x + gate.to.x) / 2, 185);
    const angle = crossing.turnRate / TICK_RATE;
    crossing.heading = p(Math.sin(angle), Math.cos(angle));
    crossing.ticksUntilGap = 1000;
    state.worms[0].speed = 0;
    const events = [];
    for (let tick = 0; tick < 26; tick += 1) {
      events.push(...stepMatch(state, [0, tick === 0 ? 1 : 0]));
    }
    expect(crossing.alive).toBe(true);
    expect(crossing.position.y).toBeGreaterThan(200);
    expect(events).toContainEqual(expect.objectContaining({ type: 'gap-crossed', worm: 1, gateOwner: 0 }));
  });

  it('uses frequency bounds both at spawn and after closing a gap', () => {
    const options = resolveGameplay({ ...config, gapFrequencyPercent: 800 });
    expect(options.gapIntervalMinTicks).toBe(15);
    expect(options.gapIntervalMaxTicks).toBe(38);
    for (const seed of [1, 2, 3, 99]) {
      const state = createMatch({ ...config, gapFrequencyPercent: 800 }, seed);
      for (const worm of state.worms) {
        expect(worm.ticksUntilGap).toBeGreaterThanOrEqual(options.gapIntervalMinTicks);
        expect(worm.ticksUntilGap).toBeLessThanOrEqual(options.gapIntervalMaxTicks);
      }
    }
    const state = running({ gapFrequencyPercent: 800 });
    const worm = state.worms[0];
    worm.ticksUntilGap = 1;
    while (state.gates.length === 0) stepMatch(state, [0, 0]);
    expect(worm.ticksUntilGap).toBeGreaterThanOrEqual(options.gapIntervalMinTicks);
    expect(worm.ticksUntilGap).toBeLessThanOrEqual(options.gapIntervalMaxTicks);
    state.phase = 'round-end';
    stepMatch(state, [0, 0]);
    expect(state.worms[0].ticksUntilGap).toBeGreaterThanOrEqual(options.gapIntervalMinTicks);
    expect(state.worms[0].ticksUntilGap).toBeLessThanOrEqual(options.gapIntervalMaxTicks);
  });

  it('returns the target score for two through six players', () => {
    expect([2, 3, 4, 5, 6].map(targetScore)).toEqual([10, 20, 30, 40, 50]);
  });
});
