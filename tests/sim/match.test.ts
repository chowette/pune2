import { describe, expect, it } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import { GAP_LENGTH, ROUND_END_PAUSE_TICKS, START_PAUSE_TICKS, TICK_RATE } from '../../src/sim/constants';
import { createMatch, hashState, stepMatch } from '../../src/sim';
import { FlatWalls } from '../../src/sim/surfaces/flat-walls';
import type { MatchConfig, SimState, Vec3 } from '../../src/sim/types';

const p = (x: number, y: number): Vec3 => ({ x, y, z: 0 });

function config(count = 2): MatchConfig {
  const base = createFixture().config;
  return {
    ...base,
    slots: Array.from({ length: count }, (_, i) => ({
      ...base.slots[i % 2], name: `Player ${i}`, active: true,
    })),
  };
}

function running(count = 2): SimState {
  const state = createMatch(config(count), 42);
  state.phase = 'running';
  state.pauseTicksRemaining = 0;
  state.worms.forEach((worm, i) => {
    worm.position = p(100 + i * 150, 200);
    worm.heading = p(1, 0);
    worm.speed = TICK_RATE;
    worm.ticksUntilGap = 1000;
  });
  return state;
}

function crash(worm: SimState['worms'][number], y: number): void {
  worm.position = p(2, y);
  worm.heading = p(-1, 0);
}

describe('round and match flow', () => {
  it('starts toward center, pauses without moving, then turns smoothly; stores every input', () => {
    const state = createMatch(config(), 5);
    const surface = new FlatWalls(960, 640);
    for (const worm of state.worms) {
      expect(worm.heading).toEqual(surface.tangentToward(worm.position, surface.center()));
      expect(worm.prevInput).toBe(0);
    }
    expect(state.clearedBeforeTick).toBe(-1);
    const first = state.worms[0];
    const position = first.position;
    const heading = first.heading;
    const secondHeading = state.worms[1].heading;
    for (let i = 0; i < START_PAUSE_TICKS - 1; i += 1) expect(stepMatch(state, [1, 3])).toEqual([]);
    expect(stepMatch(state, [1, 3])).toEqual([
      { type: 'round-start', tick: START_PAUSE_TICKS, round: 1, worms: [0, 1] },
    ]);
    expect(state.phase).toBe('running');
    expect(first.position).toEqual(position);
    expect(first.heading).toEqual(heading);
    expect(first.prevInput).toBe(1);
    stepMatch(state, [1, 3]);
    expect(first.heading).not.toEqual(heading);
    expect(state.worms[1].heading).toEqual(secondHeading);
    expect(first.distance).toBeCloseTo(first.speed / TICK_RATE);
  });

  it('lays exact-length gaps, closes their gate and begins a new stroke', () => {
    const state = running();
    const worm = state.worms[0];
    worm.ticksUntilGap = 1;
    for (let i = 0; i < GAP_LENGTH; i += 1) stepMatch(state, [0, 0]);
    expect(worm.gapStart).toBeNull();
    expect(worm.gapLengthRemaining).toBe(0);
    expect(worm.stroke).toBe(1);
    expect(state.gates[0]).toMatchObject({ from: p(100, 200), to: p(120, 200), owner: 0 });
    expect(state.trails.filter((trail) => trail.owner === 0)).toHaveLength(0);
    stepMatch(state, [0, 0]);
    expect(state.trails.find((trail) => trail.owner === 0)?.stroke).toBe(1);
  });

  it('splits a tick at the end of a gap without losing movement', () => {
    const state = running();
    const worm = state.worms[0];
    worm.ticksUntilGap = 1;
    worm.speed = TICK_RATE * 3;
    for (let i = 0; i < 7; i += 1) stepMatch(state, [0, 0]);
    expect(worm.position).toEqual(p(121, 200));
    expect(state.gates[0]).toMatchObject({ from: p(100, 200), to: p(120, 200) });
    expect(state.trails.find((trail) => trail.owner === 0))
      .toMatchObject({ from: p(120, 200), to: p(121, 200), stroke: 1 });
  });

  it('counts own and foreign gate crossings and emits events', () => {
    const state = running();
    state.gates = [
      { from: p(100.25, 190), to: p(100.25, 210), tick: 0, owner: 0 },
      { from: p(100.75, 190), to: p(100.75, 210), tick: 0, owner: 1 },
    ];
    const events = stepMatch(state, [0, 0]);
    expect(events).toEqual([
      { type: 'gap-crossed', tick: 1, worm: 0, gateOwner: 0 },
      { type: 'gap-crossed', tick: 1, worm: 0, gateOwner: 1 },
    ]);
    expect(state.worms[0].gapsCrossed).toBe(2);
  });

  it('does not score a newly closed own gap or its continuation, straight or turning', () => {
    for (const heading of [p(1, 0), p(0, 1), p(0.6, 0.8), p(-0.8, 0.6)]) {
      for (const input of [0, 1] as const) {
        const state = running();
        const worm = state.worms[0];
        worm.position = p(480, 320);
        worm.heading = heading;
        worm.turnRate = 0.1;
        worm.ticksUntilGap = 1;
        for (let tick = 0; tick < GAP_LENGTH + 60; tick += 1) {
          expect(stepMatch(state, [input, 0]).filter((event) => event.type === 'gap-crossed')).toEqual([]);
        }
        expect(state.gates.filter((gate) => gate.owner === 0)).toHaveLength(1);
        expect(worm.gapsCrossed).toBe(0);
      }
    }
  });

  it('counts a return through an older own gate exactly once', () => {
    const state = running();
    const worm = state.worms[0];
    worm.position = p(480, 320);
    worm.ticksUntilGap = 1;
    for (let tick = 0; tick < GAP_LENGTH + 1; tick += 1) stepMatch(state, [0, 0]);
    worm.position = p(490, 315);
    worm.heading = p(0, 1);
    state.trails = [];
    const crossings = [];
    for (let tick = 0; tick < 10; tick += 1) {
      crossings.push(...stepMatch(state, [0, 0]).filter((event) => event.type === 'gap-crossed'));
    }
    expect(crossings).toEqual([{ type: 'gap-crossed', tick: GAP_LENGTH + 6, worm: 0, gateOwner: 0 }]);
    expect(worm.gapsCrossed).toBe(1);
  });

  it('awards each survivor once per death and not to simultaneous casualties', () => {
    const state = running(4);
    crash(state.worms[0], 100);
    crash(state.worms[1], 300);
    const events = stepMatch(state, [0, 0, 0, 0]);
    expect(events).toEqual([
      { type: 'death', tick: 1, worm: 0, cause: { kind: 'wall' } },
      { type: 'death', tick: 1, worm: 1, cause: { kind: 'wall' } },
    ]);
    expect(state.worms.map((worm) => worm.score)).toEqual([0, 0, 2, 2]);
    crash(state.worms[2], 400);
    expect(stepMatch(state, [0, 0, 0, 0])).toEqual([
      { type: 'death', tick: 2, worm: 2, cause: { kind: 'wall' } },
      { type: 'round-end', tick: 2, survivor: 3 },
    ]);
    expect(state.worms.map((worm) => worm.score)).toEqual([0, 0, 2, 3]);
  });

  it('awards no points when all remaining worms die together', () => {
    const state = running();
    crash(state.worms[0], 100);
    crash(state.worms[1], 300);
    expect(stepMatch(state, [0, 0])).toEqual([
      { type: 'death', tick: 1, worm: 0, cause: { kind: 'wall' } },
      { type: 'death', tick: 1, worm: 1, cause: { kind: 'wall' } },
      { type: 'round-end', tick: 1, survivor: null },
    ]);
    expect(state.worms.map((worm) => worm.score)).toEqual([0, 0]);
  });

  it('checks both target and two-point lead only at round end', () => {
    const below = running();
    below.worms[1].score = 8;
    crash(below.worms[0], 100);
    stepMatch(below, [0, 0]);
    expect(below.phase).toBe('round-end');

    const close = running();
    close.worms[0].score = 9;
    close.worms[1].score = 9;
    crash(close.worms[0], 100);
    stepMatch(close, [0, 0]);
    expect(close.phase).toBe('round-end');

    const won = running();
    won.worms[0].score = 8;
    won.worms[1].score = 9;
    crash(won.worms[0], 100);
    expect(stepMatch(won, [0, 0])).toContainEqual({ type: 'match-end', tick: 1, winner: 1 });
    expect(won.phase).toBe('match-end');
    expect(won.pauseTicksRemaining).toBe(0);
    expect(stepMatch(won, [0, 0])).toEqual([]);
    expect(won.phase).toBe('match-end');

    const ongoing = running(3);
    ongoing.worms[2].score = 30;
    crash(ongoing.worms[0], 100);
    expect(stepMatch(ongoing, [0, 0, 0]).map((event) => event.type)).toEqual(['death']);
    expect(ongoing.phase).toBe('running');

    const three = running(3);
    three.worms[0].alive = false;
    three.worms[2].score = 18;
    crash(three.worms[1], 100);
    stepMatch(three, [0, 0, 0]);
    expect(three.worms[2].score).toBe(19);
    expect(three.phase).toBe('round-end');

    const threeWon = running(3);
    threeWon.worms[0].alive = false;
    threeWon.worms[2].score = 19;
    crash(threeWon.worms[1], 100);
    expect(stepMatch(threeWon, [0, 0, 0])).toContainEqual({ type: 'match-end', tick: 1, winner: 2 });
  });

  it('keeps match stats across rounds and resets reserved clear marker and inputs', () => {
    const state = running();
    state.worms[1].gapsCrossed = 7;
    state.worms[1].distance = 12;
    state.clearedBeforeTick = 0;
    crash(state.worms[0], 100);
    stepMatch(state, [0, 0]);
    const score = state.worms[1].score;
    const distance = state.worms[1].distance;
    const positions = state.worms.map((worm) => worm.position);
    const endTick = state.tick;
    expect(state.pauseTicksRemaining).toBe(ROUND_END_PAUSE_TICKS);
    for (let tick = 1; tick < ROUND_END_PAUSE_TICKS; tick += 1) {
      expect(stepMatch(state, [1, 2])).toEqual([]);
      expect(state.phase).toBe('round-end');
      expect(state.pauseTicksRemaining).toBe(ROUND_END_PAUSE_TICKS - tick);
      expect(state.worms.map((worm) => worm.position)).toEqual(positions);
    }
    stepMatch(state, [1, 2]);
    expect(state.tick).toBe(endTick + ROUND_END_PAUSE_TICKS);
    expect(state.round).toBe(2);
    expect(state.phase).toBe('start-pause');
    expect(state.worms[1]).toMatchObject({ score, distance, gapsCrossed: 7, prevInput: 2, alive: true });
    expect(state.worms[0].prevInput).toBe(1);
    expect(state.clearedBeforeTick).toBe(-1);
    expect(state.trails).toEqual([]);
    expect(state.gates).toEqual([]);
  });

  it('produces identical hashes for the same seed and per-slot inputs', () => {
    const a = createMatch(config(3), 123);
    const b = createMatch(config(3), 123);
    for (let tick = 0; tick < 500; tick += 1) {
      const inputs = [tick % 2 === 0 ? 1 : 0, 2, 3] as const;
      expect(stepMatch(a, inputs)).toEqual(stepMatch(b, inputs));
      expect(hashState(a)).toBe(hashState(b));
    }
  });
});
