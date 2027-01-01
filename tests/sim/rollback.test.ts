import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createMatch, hashState, stepMatch } from '../../src/sim';
import { createRollbackBuffer } from '../../src/sim/rollback';
import type { BonusKind, MatchInputs, SimState, TickInput } from '../../src/sim/types';
import type { ReplayLog } from '../support/replay';

const fixtures = fileURLToPath(new URL('../fixtures/', import.meta.url));
const logs = readdirSync(fixtures).filter((name) => name.endsWith('.log.json')).sort();
const capacity = 8;

function inputsFor(log: ReplayLog): TickInput[][] {
  const inputs: TickInput[] = log.config.slots.map(() => 0);
  return Array.from({ length: log.ticks }, (_, index) => {
    for (const change of log.changes) if (change.tick === index + 1) inputs[change.slot] = change.input;
    return [...inputs];
  });
}

type Script = (state: SimState, tick: number) => void;
const noScript: Script = () => {};

function runStraight(state: SimState, inputs: readonly MatchInputs[], script: Script = noScript) {
  const hashes = [hashState(state)];
  const rounds: number[] = [];
  for (const input of inputs) {
    const round = state.round;
    script(state, state.tick + 1);
    stepMatch(state, input);
    if (state.round !== round) rounds.push(state.tick);
    hashes.push(hashState(state));
  }
  return { hashes, rounds };
}

function exercise(
  create: () => SimState, inputs: readonly MatchInputs[], hashes: readonly string[],
  checkpoints: readonly number[], script: Script = noScript,
) {
  for (let k = 1; k <= capacity; k += 1) {
    const state = create();
    const buffer = createRollbackBuffer(state, capacity);
    const ends = new Set([k, ...checkpoints.map((target) => target + k)]);
    for (let tick = 1; tick <= inputs.length; tick += 1) {
      script(state, tick);
      stepMatch(state, inputs[tick - 1]);
      buffer.save(state);
      if (!ends.has(tick)) continue;
      const target = tick - k;
      for (let repeat = 0; repeat < 2; repeat += 1) {
        buffer.restore(state, target);
        expect(hashState(state), `k=${k}, target=${target}, restore=${repeat}`).toBe(hashes[target]);
        for (let replay = target + 1; replay <= tick; replay += 1) {
          script(state, replay);
          stepMatch(state, inputs[replay - 1]);
          buffer.save(state);
          expect(hashState(state), `k=${k}, target=${target}, replay=${replay}`).toBe(hashes[replay]);
        }
      }
    }
  }
}

function fixture(name: string): ReplayLog {
  return JSON.parse(readFileSync(`${fixtures}${name}`, 'utf8')) as ReplayLog;
}

describe('rollback buffer', () => {
  it('has replay fixtures', () => {
    expect(logs.length).toBeGreaterThan(0);
  });

  for (const name of logs) {
    it(`re-simulates every rollback distance in ${name}`, () => {
      const log = fixture(name);
      const inputs = inputsFor(log);
      const create = () => createMatch(log.config, log.seed);
      const { hashes, rounds } = runStraight(create(), inputs);
      const reference = JSON.parse(readFileSync(`${fixtures}${name.replace('.log.json', '.hashes.json')}`, 'utf8'));
      expect(hashes.slice(1)).toEqual(reference);
      const periodic = Array.from({ length: Math.floor(log.ticks / 80) }, (_, index) => (index + 1) * 80);
      exercise(create, inputs, hashes, [...periodic, ...rounds.flatMap((tick) => [tick - 1, tick])]);
    }, 120_000);
  }

  it('replays a scripted pickup log between two clears and through an active size ramp', () => {
    const log = fixture('m5-bonuses.log.json');
    const create = () => {
      const state = createMatch({
        ...log.config,
        bonuses: { ...log.config.bonuses, spawnIntervalSeconds: 1 / 60, maxPickups: 4 },
      }, log.seed);
      state.phase = 'running';
      state.pauseTicksRemaining = 0;
      state.worms.forEach((worm, index) => {
        worm.position = { x: 80, y: 60 + index * 80, z: 0 };
        worm.heading = { x: 1, y: 0, z: 0 };
        worm.ticksUntilGap = 1000;
      });
      return state;
    };
    const pickupLog: Readonly<Record<number, BonusKind>> = { 2: 'clear-board', 4: 'thick', 8: 'clear-board' };
    const script: Script = (state, tick) => {
      const kind = pickupLog[tick];
      if (kind) state.pickups.push({ id: -tick, kind, position: { ...state.worms[0].position } });
    };
    const inputs: MatchInputs[] = Array.from({ length: 24 }, () => [0, 0, 0]);
    const state = create();
    for (let tick = 1; tick <= 9; tick += 1) {
      script(state, tick);
      stepMatch(state, inputs[tick - 1]);
      if (tick === 2 || tick === 5) expect(state.clearedBeforeTick).toBe(3);
      if (tick === 5) {
        expect(state.worms.some((worm) => worm.sizeRamp && worm.sizeRamp.elapsed > 0)).toBe(true);
        expect(state.pickups.length).toBeGreaterThan(0);
      }
      if (tick === 8) expect(state.clearedBeforeTick).toBe(9);
    }
    const { hashes } = runStraight(create(), inputs, script);
    exercise(create, inputs, hashes, [2, 3, 5, 6, 8, 9], script);
  });

  it('reattaches the previous round arrays and regenerates new obstacles across a round start', () => {
    const log = fixture('m3-obstacles.log.json');
    const create = () => {
      const state = createMatch(log.config, log.seed);
      state.phase = 'round-end';
      state.pauseTicksRemaining = 5;
      return state;
    };
    const inputs: MatchInputs[] = Array.from({ length: 20 }, () => [0, 0]);
    const state = create();
    const buffer = createRollbackBuffer(state, capacity);
    const oldTrails = state.trails;
    const oldGates = state.gates;
    const oldObstacles = state.obstacles;
    const { hashes, rounds } = runStraight(create(), inputs);
    expect(rounds).toEqual([5]);
    for (let tick = 1; tick <= 8; tick += 1) {
      stepMatch(state, inputs[tick - 1]);
      buffer.save(state);
    }
    expect(state.obstacles).not.toBe(oldObstacles);
    expect(state.obstacles).not.toEqual(oldObstacles);
    buffer.restore(state, 4);
    expect(state.trails).toBe(oldTrails);
    expect(state.gates).toBe(oldGates);
    expect(state.obstacles).toBe(oldObstacles);
    exercise(create, inputs, hashes, [4, 5]);
  });

  it('copies mutable data on save and on every restore, truncating trails and gates', () => {
    const log = fixture('m5-bonuses.log.json');
    const state = createMatch(log.config, log.seed);
    const worm = state.worms[0];
    worm.sizeRamp = { startWidth: 1, startHeadRadius: 2, targetFactor: 3, elapsed: 4 };
    worm.gapStart = { x: 1, y: 2, z: 3 };
    worm.effects.push({ kind: 'thick', ticksLeft: 9, factor: 2 });
    state.pickups.push({ id: 1, kind: 'fast', position: { x: 4, y: 5, z: 6 } });
    const original = hashState(state);
    const buffer = createRollbackBuffer(state, 2);
    const segment = { from: { x: 0, y: 0, z: 0 }, to: { x: 1, y: 0, z: 0 }, tick: 1, owner: 0 };
    state.trails.push({ ...segment, stroke: 0, width: 1 });
    state.gates.push(segment);
    (worm.position as { x: number }).x = 99;
    (worm.heading as { x: number }).x = 99;
    worm.sizeRamp.elapsed = 99;
    (worm.gapStart as { x: number }).x = 99;
    worm.effects[0].ticksLeft = 99;
    (state.pickups[0].position as { x: number }).x = 99;
    for (let repeat = 0; repeat < 2; repeat += 1) {
      buffer.restore(state, 0);
      expect(hashState(state)).toBe(original);
      expect(state.trails).toHaveLength(0);
      expect(state.gates).toHaveLength(0);
      state.worms[0].effects[0].ticksLeft = 1;
      (state.pickups[0].position as { x: number }).x = 1;
    }
  });

  it('evicts beyond capacity, rejects unavailable ticks, and discards the future', () => {
    const log = fixture('m1-basic.log.json');
    const state = createMatch(log.config, log.seed);
    for (const invalid of [0, -1, 1.5, NaN, Infinity]) {
      expect(() => createRollbackBuffer(state, invalid)).toThrow(RangeError);
    }
    const buffer = createRollbackBuffer(state, 2);
    for (let tick = 1; tick <= 3; tick += 1) {
      stepMatch(state, [0, 0]);
      buffer.save(state);
    }
    expect(buffer.capacity).toBe(2);
    expect(buffer.oldestTick).toBe(1);
    expect(() => buffer.restore(state, 0)).toThrow(RangeError);
    buffer.restore(state, 1);
    expect(() => buffer.restore(state, 3)).toThrow(RangeError);
    expect(() => buffer.restore(state, 2)).toThrow(RangeError);
    expect(buffer.oldestTick).toBe(1);
  });
});
