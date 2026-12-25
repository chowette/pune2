import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BONUS_DURATION_TICKS, FAST_FACTOR, MAX_PICKUPS, PICKUP_INTERVAL_TICKS, THICK_FACTOR } from '../../../src/sim/bonuses/constants';
import { BONUS_KINDS } from '../../../src/sim/bonuses/types';
import { HEAD_RADIUS, TICK_RATE, TRAIL_WIDTH } from '../../../src/sim/constants';
import { createMatch, stepMatch } from '../../../src/sim/match';
import { INPUT_LEFT } from '../../../src/sim/types';
import type { BonusKind, MatchConfig, SimEvent, SimState, TickInput } from '../../../src/sim/types';
import type { ReplayLog } from '../../support/replay';

const point = (x: number, y: number) => ({ x, y, z: 0 });
const config: MatchConfig = {
  arenaMode: 'walls', arenaWidth: 960, arenaHeight: 640, obstacles: false, startMode: 'toward-center',
  aimDurationTicks: 3 * TICK_RATE, bonuses: { enabled: true, kinds: [...BONUS_KINDS] },
  slots: [
    { active: true, name: 'One', color: '#ff0000', binding: { kind: 'key', left: 'KeyA', right: 'KeyD' } },
    { active: true, name: 'Two', color: '#00ff00', binding: { kind: 'key', left: 'ArrowLeft', right: 'ArrowRight' } },
  ],
};

function pickupAtHead(state: SimState, kind: BonusKind) {
  state.pickups.push({ id: state.tick - state.pickups.length, kind, position: state.worms[0].position });
}

function ready(arenaMode: MatchConfig['arenaMode'] = 'walls', seed = 123): SimState {
  const state = createMatch({ ...config, arenaMode }, seed);
  while (state.phase === 'start-pause') stepMatch(state, [0, 0]);
  return state;
}

describe('bonuses through stepMatch', () => {
  it('applies pickups after movement and compounds independent speed timers', () => {
    const state = ready();
    const [picker, opponent] = state.worms;
    const speed = picker.speed;
    pickupAtHead(state, 'fast');
    pickupAtHead(state, 'thick');
    const events = stepMatch(state, [0, 0]);
    expect(events.map((event) => event.type)).toEqual(['pickup', 'pickup']);
    expect(picker.distance).toBeCloseTo(speed / TICK_RATE);
    expect(picker.effects).toEqual([{ kind: 'fast', ticksLeft: BONUS_DURATION_TICKS, factor: FAST_FACTOR }]);
    expect(opponent.headRadius).toBe(HEAD_RADIUS);
    expect(state.trails.find((trail) => trail.owner === opponent.slot)?.width).toBe(TRAIL_WIDTH);

    pickupAtHead(state, 'fast');
    stepMatch(state, [0, 0]);
    expect(picker.distance).toBeCloseTo((1 + FAST_FACTOR) * speed / TICK_RATE);
    expect(picker.speed).toBe(speed);
    expect(picker.effects.map((effect) => effect.ticksLeft)).toEqual([BONUS_DURATION_TICKS - 1, BONUS_DURATION_TICKS]);
    expect(state.trails.filter((trail) => trail.owner === opponent.slot).at(-1)?.width)
      .toBeCloseTo(TRAIL_WIDTH * (1 + (THICK_FACTOR - 1) / 30));

    // An effect with one timer tick left expires at the next tick's pre-move hook.
    picker.effects[0].ticksLeft = 1;
    opponent.effects[0].ticksLeft = 1;
    stepMatch(state, [0, 0]);
    expect(picker.distance).toBeCloseTo((1 + 2 * FAST_FACTOR) * speed / TICK_RATE);
    expect(picker.effects).toEqual([{ kind: 'fast', ticksLeft: BONUS_DURATION_TICKS - 1, factor: FAST_FACTOR }]);
    expect(opponent.headRadius).toBeCloseTo(HEAD_RADIUS * (1 + (THICK_FACTOR - 1) / 30 * 29 / 30));
    expect(state.trails.filter((trail) => trail.owner === opponent.slot).at(-1)?.width)
      .toBeCloseTo(TRAIL_WIDTH * (1 + (THICK_FACTOR - 1) / 30 * 29 / 30));
  });

  it('collects before checking spawn capacity and clears the current tick through the global hook', () => {
    const state = ready();
    state.tick = PICKUP_INTERVAL_TICKS - 1;
    pickupAtHead(state, 'clear-board');
    for (let i = 1; i < MAX_PICKUPS; i += 1) {
      state.pickups.push({ kind: 'fast', id: i, position: point(24 * i, 24) });
    }
    const events = stepMatch(state, [0, 0]);
    expect(events).toContainEqual(expect.objectContaining({ type: 'pickup', tick: state.tick, worm: 0, kind: 'clear-board' }));
    expect(state.clearedBeforeTick).toBe(state.tick + 1);
    expect(state.trails).not.toHaveLength(0);
    expect(state.trails.every((trail) => trail.tick < state.clearedBeforeTick)).toBe(true);
    expect(state.pickups).toHaveLength(MAX_PICKUPS);
    expect(state.pickups.at(-1)?.id).toBe(state.tick);

    stepMatch(state, [0, 0]);
    expect(state.trails.some((trail) => trail.tick === state.clearedBeforeTick)).toBe(true);
  });

  it.each(['walls', 'wrap-around'] as const)('finishes a %s match after collecting every bonus', (arenaMode) => {
    const state = ready(arenaMode);
    const picked = new Set<BonusKind>();
    // Stage a reproducible first-round pickup course; movement, collisions and scoring are real.
    state.worms[0].position = point(160, 150);
    state.worms[1].position = point(160, 490);
    for (const worm of state.worms) worm.heading = point(1, 0);
    let final: SimEvent | undefined;
    for (let i = 0; i < 12_000 && !final; i += 1) {
      if (i < BONUS_KINDS.length) pickupAtHead(state, BONUS_KINDS[i]);
      const events = stepMatch(state, [0, i < BONUS_KINDS.length ? 0 : INPUT_LEFT]);
      for (const event of events) {
        if (event.type === 'pickup') picked.add(event.kind);
        if (event.type === 'match-end') final = event;
      }
    }
    expect(picked).toEqual(new Set(BONUS_KINDS));
    expect(final).toMatchObject({ type: 'match-end' });
    expect(state.phase).toBe('match-end');
  });

  it('collects naturally spawned Drunk in the replay fixture', () => {
    const log = JSON.parse(readFileSync(new URL('../../fixtures/m5-bonuses.log.json', import.meta.url), 'utf8')) as ReplayLog;
    const state = createMatch(log.config, log.seed);
    const inputs: TickInput[] = state.config.slots.map(() => 0);
    const kinds = new Set<BonusKind>();
    for (let tick = 1; tick <= log.ticks; tick += 1) {
      for (const change of log.changes) if (change.tick === tick) inputs[change.slot] = change.input;
      for (const event of stepMatch(state, inputs)) if (event.type === 'pickup') kinds.add(event.kind);
    }
    expect(kinds).toContain('drunk');
  });
});
