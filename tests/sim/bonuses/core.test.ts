import { describe, expect, it, vi } from 'vitest';
import { createFixture } from '../../../dev/fixtures';
import {
  BONUS_DURATION_TICKS, MAX_PICKUPS, PICKUP_INTERVAL_TICKS, PICKUP_PLACEMENT_ATTEMPTS,
  PICKUP_RADIUS, THICK_FACTOR,
} from '../../../src/sim/bonuses/constants';
import { applyEffect, expireEffects, modifiers } from '../../../src/sim/bonuses/core';
import { collectPickups, spawnPickup } from '../../../src/sim/bonuses/pickups';
import { BONUS_KINDS, bonusTargets } from '../../../src/sim/bonuses/types';
import { HEAD_RADIUS, TICK_RATE, TRAIL_WIDTH } from '../../../src/sim/constants';
import { createRng } from '../../../src/sim/rng';
import { FlatWalls } from '../../../src/sim/surfaces/flat-walls';
import { FlatWrap } from '../../../src/sim/surfaces/flat-wrap';
import type { BonusKind, Rng, SimEvent, SimState, Vec3 } from '../../../src/sim/types';

const p = (x: number, y: number): Vec3 => ({ x, y, z: 0 });

function state(): SimState {
  const fixture = createFixture();
  return {
    ...fixture,
    config: { ...fixture.config, bonuses: { enabled: true, kinds: [...BONUS_KINDS] } },
    tick: PICKUP_INTERVAL_TICKS, trails: [], gates: [], pickups: [],
    worms: [
      { ...fixture.worms[0], position: p(200, 200), effects: [] },
      { ...fixture.worms[1], position: p(700, 400), effects: [] },
      { ...fixture.worms[1], slot: 2, position: p(500, 500), alive: false, effects: [] },
    ],
  };
}

describe('bonus effects and pickup core', () => {
  it('targets picker, other alive worms, and all alive worms for the three classes', () => {
    const s = state();
    expect(bonusTargets('fast', 0, s.worms).map((worm) => worm.slot)).toEqual([0]);
    expect(bonusTargets('slow', 0, s.worms).map((worm) => worm.slot)).toEqual([1]);
    expect(bonusTargets('clear-board', 0, s.worms).map((worm) => worm.slot)).toEqual([0, 1]);
    const surface = new FlatWalls(960, 640);
    const onGlobal = vi.fn();
    const events: SimEvent[] = [];
    for (const kind of ['fast', 'slow', 'clear-board'] as const) {
      s.pickups.push({ id: s.tick, position: s.worms[0].position, kind });
      collectPickups(s, surface, events, onGlobal);
    }
    expect(events).toEqual(['fast', 'slow', 'clear-board'].map((kind, index) => ({
      type: 'pickup', tick: s.tick, worm: 0, kind, position: s.worms[0].position, targets: [[0], [1], [0, 1]][index],
    })));
    expect(s.pickups).toEqual([]);
    expect(s.worms.map((worm) => worm.effects.map((effect) => effect.kind))).toEqual([['fast'], ['slow'], []]);
    expect(onGlobal).toHaveBeenCalledOnce();
    expect(onGlobal).toHaveBeenCalledWith(s, 'clear-board');
  });

  it('keeps the size of a worm that died with a width bonus', () => {
    const worm = state().worms[0];
    applyEffect(worm, 'thick', 'stack', TICK_RATE);
    for (let i = 0; i < TICK_RATE / 2; i += 1) expireEffects([worm]);
    const { headRadius } = worm;
    expect(headRadius).toBeGreaterThan(HEAD_RADIUS);
    worm.alive = false;
    for (let i = 0; i < TICK_RATE * 2; i += 1) expireEffects([worm]);
    expect(worm.headRadius).toBe(headRadius);
  });

  it('compounds numeric instances, caps them, expires independently and refreshes the oldest', () => {
    const worm = state().worms[0];
    applyEffect(worm, 'thick', 'stack', 1);
    applyEffect(worm, 'thick', 'stack', 10);
    expect(modifiers(worm).width).toBe(6);
    expect(worm.width).toBe(TRAIL_WIDTH);
    applyEffect(worm, 'thick', 'stack', 20);
    expect(worm.effects).toHaveLength(2);
    expireEffects([worm]);
    expect(modifiers(worm).width).toBe(3);
    applyEffect(worm, 'thick', 'stack', 2);
    applyEffect(worm, 'thick', 'refresh', 7);
    expect(worm.effects.map((effect) => effect.ticksLeft)).toEqual([9, 7]);
    worm.effects = [];
    applyEffect(worm, 'thin');
    expect(modifiers(worm).width).toBeCloseTo(1 / 3);
    applyEffect(worm, 'thin');
    expect(modifiers(worm).width).toBe(0.2);
  });

  it('uses configured factors and adds or refreshes boolean duration', () => {
    const worm = state().worms[0];
    applyEffect(worm, 'fast', 'stack', 10, { fastFactor: 2, maxStacks: 3 });
    applyEffect(worm, 'fast', 'stack', 10, { fastFactor: 2, maxStacks: 3 });
    expect(modifiers(worm).speed).toBe(4);
    applyEffect(worm, 'inverted-controls', 'stack', 10);
    applyEffect(worm, 'inverted-controls', 'stack', 10);
    expect(worm.effects.at(-1)).toEqual({ kind: 'inverted-controls', ticksLeft: 20 });
    expect(modifiers(worm).inverted).toBe(true);
    applyEffect(worm, 'inverted-controls', 'refresh', 7);
    expect(worm.effects.at(-1)).toEqual({ kind: 'inverted-controls', ticksLeft: 7 });
  });

  it('ramps both dimensions linearly on pickup and expiry, including mid-ramp retargets', () => {
    const worm = state().worms[0];
    applyEffect(worm, 'thick', 'stack', 100);
    for (let i = 0; i < TICK_RATE / 4; i += 1) expireEffects([worm]);
    expect(worm.width).toBeCloseTo(TRAIL_WIDTH * 2);
    expect(worm.headRadius).toBeCloseTo(HEAD_RADIUS * 2);
    const restored = structuredClone(worm);
    applyEffect(worm, 'thick', 'stack', 100);
    applyEffect(restored, 'thick', 'stack', 100);
    for (let i = 0; i < TICK_RATE / 4; i += 1) {
      expireEffects([worm]);
      expireEffects([restored]);
    }
    expect(worm).toEqual(restored);
    expect(worm.width).toBeCloseTo(TRAIL_WIDTH * 4);
    expect(worm.headRadius).toBeCloseTo(HEAD_RADIUS * 4);
    for (let i = 0; i < TICK_RATE / 4; i += 1) expireEffects([worm]);
    expect(worm.width).toBe(TRAIL_WIDTH * 6);
    expect(worm.headRadius).toBe(HEAD_RADIUS * 6);
    worm.effects[0].ticksLeft = 1;
    for (let i = 0; i < TICK_RATE / 4; i += 1) expireEffects([worm]);
    expect(worm.width).toBeCloseTo(TRAIL_WIDTH * 4.5);
    expect(worm.headRadius).toBeCloseTo(HEAD_RADIUS * 4.5);
    for (let i = 0; i < TICK_RATE / 4; i += 1) expireEffects([worm]);
    expect(worm.width).toBe(TRAIL_WIDTH * THICK_FACTOR);
    worm.effects[0].ticksLeft = 1;
    for (let i = 0; i < TICK_RATE / 2; i += 1) expireEffects([worm]);
    expect(worm.width).toBe(TRAIL_WIDTH);
    expect(worm.headRadius).toBe(HEAD_RADIUS);
    expect(worm.sizeRamp).toBeUndefined();
    applyEffect(worm, 'slow');
    expect(worm.effects[0].ticksLeft).toBe(BONUS_DURATION_TICKS);
  });

  it('ramps thin down and back up over 30 ticks', () => {
    const worm = state().worms[0];
    applyEffect(worm, 'thin', 'stack', 100);
    for (let i = 0; i < 15; i += 1) expireEffects([worm]);
    expect(worm.width).toBeCloseTo(TRAIL_WIDTH * 2 / 3);
    for (let i = 0; i < 15; i += 1) expireEffects([worm]);
    expect(worm.width).toBeCloseTo(TRAIL_WIDTH / 3);
    worm.effects[0].ticksLeft = 1;
    for (let i = 0; i < 15; i += 1) expireEffects([worm]);
    expect(worm.width).toBeCloseTo(TRAIL_WIDTH * 2 / 3);
    for (let i = 0; i < 15; i += 1) expireEffects([worm]);
    expect(worm.width).toBe(TRAIL_WIDTH);
  });

  it('does not spawn or draw RNG when disabled, empty, off cadence, or full', () => {
    const surface = new FlatWalls(960, 640);
    const s = state();
    const next = vi.fn(() => 0.5);
    const disabled = { ...s, config: { ...s.config, bonuses: { enabled: false, kinds: ['fast' as BonusKind] } } };
    const empty = { ...s, config: { ...s.config, bonuses: { enabled: true, kinds: [] } } };
    spawnPickup(disabled, surface, { next });
    spawnPickup(empty, surface, { next });
    spawnPickup({ ...s, tick: s.tick + 1 }, surface, { next });
    spawnPickup({ ...s, pickups: Array.from({ length: MAX_PICKUPS }, (_, id) => ({
      id, position: p(100, 100), kind: 'fast' as const,
    })) }, surface, { next });
    expect(next).not.toHaveBeenCalled();
  });

  it('uses configured cadence, capacity and pickup factors', () => {
    const base = state();
    const s = { ...base, config: { ...base.config, bonuses: {
      ...base.config.bonuses, spawnIntervalSeconds: 1, maxPickups: 1, widthStrength: 4, maxStacks: 1,
    } }, tick: 60 };
    const surface = new FlatWalls(960, 640);
    s.pickups.push({ id: 1, kind: 'thick', position: s.worms[0].position });
    collectPickups(s, surface, [], () => {});
    for (let i = 0; i < 30; i += 1) expireEffects(s.worms);
    expect(s.worms[1].width).toBe(TRAIL_WIDTH * 4);
    s.pickups.push({ id: 2, kind: 'thick', position: s.worms[0].position });
    collectPickups(s, surface, [], () => {});
    expect(s.worms[1].effects).toHaveLength(1);
    const rng = { next: vi.fn(() => 0.5) };
    spawnPickup(s, surface, rng);
    expect(s.pickups).toHaveLength(1);
    rng.next.mockClear();
    spawnPickup(s, surface, rng);
    expect(rng.next).not.toHaveBeenCalled();
  });

  it('rejects walls, obstacles, live heads, pickups and visible trails with bounded attempts', () => {
    const surface = new FlatWalls(960, 640);
    const cases = ['wall', 'obstacle', 'head', 'pickup', 'trail'] as const;
    for (const item of cases) {
      const s = state();
      const x = item === 'wall' ? 1 : 480;
      const point = p(x, 320);
      if (item === 'obstacle') s.obstacles = [{ from: p(470, 320), to: p(490, 320), width: 10 }];
      if (item === 'head') s.worms[0].position = point;
      if (item === 'pickup') s.pickups = [{ id: 1, position: point, kind: 'fast' }];
      if (item === 'trail') s.trails = [{ from: p(470, 320), to: p(490, 320), width: 5, owner: 0, stroke: 0, tick: 1 }];
      let calls = 0;
      const rng: Rng = { next: () => { calls += 1; return calls === 1 ? 0 : calls % 2 === 0 ? x / 960 : 0.5; } };
      spawnPickup(s, surface, rng);
      expect(s.pickups.length).toBe(item === 'pickup' ? 1 : 0);
      expect(calls).toBe(1 + 2 * PICKUP_PLACEMENT_ATTEMPTS);
    }
  });

  it('checks seam copies for obstacles and trails and ignores cleared trails', () => {
    const surface = new FlatWrap(960, 640);
    for (const obstacle of [true, false]) {
      const s = state();
      const segment = { from: p(959, 310), to: p(959, 330), width: 4 };
      if (obstacle) s.obstacles = [segment];
      else s.trails = [{ ...segment, owner: 0, stroke: 0, tick: 1 }];
      let calls = 0;
      const rng = { next: () => { calls += 1; return calls === 1 ? 0 : calls % 2 === 0 ? 1 / 960 : 0.5; } };
      spawnPickup(s, surface, rng);
      expect(s.pickups).toEqual([]);
      if (!obstacle) {
        s.clearedBeforeTick = 2;
        calls = 0;
        spawnPickup(s, surface, rng);
        expect(s.pickups).toEqual([{ id: s.tick, kind: 'fast', position: p(1, 320) }]);
      }
    }
    expect(PICKUP_RADIUS).toBeGreaterThan(1);
  });

  it('uses the shared RNG deterministically in both arena modes with obstacles', () => {
    for (const surface of [new FlatWalls(960, 640), new FlatWrap(960, 640)]) {
      const a = state();
      a.obstacles = [{ from: p(400, 200), to: p(400, 400), width: 10 }];
      const b = structuredClone(a);
      const ra = createRng(42);
      const rb = createRng(42);
      spawnPickup(a, surface, ra);
      spawnPickup(b, surface, rb);
      expect(a.pickups).toEqual(b.pickups);
      expect(a.pickups).toHaveLength(1);
      expect(a.pickups[0].id).toBe(a.tick);
      expect(ra.state).toBe(rb.state);
    }
  });
});
