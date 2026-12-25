import { detectCollisions } from './collide';
import { collectPickups, expireEffects, gapLength, spawnPickup, speedFactor, steer } from './bonuses';
import type { CollisionStep } from './collide';
import {
  HEAD_RADIUS, MAX_WORMS, MIN_PLAYERS, MIN_WIN_LEAD, POINTS_PER_OPPONENT_FOR_TARGET,
  ROUND_END_PAUSE_TICKS, TICK_RATE, TRAIL_WIDTH,
} from './constants';
import { resolveGameplay } from './gameplay';
import { buildGrid } from './grid';
import { trig } from './math/trig';
import { add, cross, dot, normalize, scale } from './math/vec';
import { placeObstacles } from './obstacles';
import { createRng } from './rng';
import { spawnPoints } from './spawn';
import { initialHeading, pauseBehavior, startPauseTicks } from './start-modes';
import { createSurface } from './surfaces';
import { appendTrail, beginGap, endGap } from './trails';
import { INPUT_LEFT, INPUT_RIGHT } from './types';
import type {
  MatchConfig, MatchInputs, Rng, Segment, SimEvent, SimState, Surface, TickInput, Vec3, WormState,
} from './types';

type Gameplay = ReturnType<typeof resolveGameplay>;

function gapInterval(rng: Rng, gameplay: Gameplay): number {
  const min = gameplay.gapIntervalMinTicks;
  return min + (rng.next() * (gameplay.gapIntervalMaxTicks - min + 1) | 0);
}

function startRound(state: SimState, surface: Surface<Vec3>, rng: Rng): void {
  const gameplay = resolveGameplay(state.config);
  const slots = state.config.slots.flatMap((slot, index) => slot.active ? [index] : []);
  state.obstacles = placeObstacles(state.config, surface, rng);
  const points = spawnPoints(surface, rng, slots.length, state.obstacles);
  const previous = state.worms;
  state.worms = slots.map((slot, index) => {
    const old = previous.find((worm) => worm.slot === slot);
    return {
      slot, position: points[index], heading: initialHeading(state.config, surface, points[index], rng),
      speed: gameplay.speed, turnRate: gameplay.turnRate, width: TRAIL_WIDTH, headRadius: HEAD_RADIUS,
      alive: true, stroke: 0, ticksUntilGap: gapInterval(rng, gameplay), gapLengthRemaining: 0, gapStart: null,
      score: old?.score ?? 0, gapsCrossed: old?.gapsCrossed ?? 0, distance: old?.distance ?? 0,
      effects: [], prevInput: old?.prevInput ?? 0,
    };
  });
  state.trails = [];
  state.gates = [];
  state.pickups = [];
  state.clearedBeforeTick = -1;
  state.phase = 'start-pause';
  state.pauseTicksRemaining = startPauseTicks(state.config);
}

export function createMatch(config: MatchConfig, seed: number): SimState {
  const count = config.slots.filter((slot) => slot.active).length;
  if (count < MIN_PLAYERS || count > MAX_WORMS || config.slots.length > MAX_WORMS) {
    throw new RangeError('A match requires 2 to 8 active slots and at most 8 slots');
  }
  const surface = createSurface(config);
  const rng = createRng(seed);
  const state: SimState = {
    config, tick: 0, rngState: seed, round: 1, phase: 'start-pause', pauseTicksRemaining: 0,
    worms: [], trails: [], gates: [], obstacles: [], pickups: [], clearedBeforeTick: -1,
  };
  startRound(state, surface, rng);
  state.rngState = rng.state;
  return state;
}

function rotateHeading(worm: WormState, surface: Surface<Vec3>, input: TickInput): void {
  const direction = input === INPUT_LEFT ? 1 : input === INPUT_RIGHT ? -1 : 0;
  if (direction === 0) return;
  const angle = direction * worm.turnRate / TICK_RATE;
  const up = surface.up(worm.position);
  const cosine = trig.cos(angle);
  const sine = trig.sin(angle);
  worm.heading = normalize(add(
    add(scale(worm.heading, cosine), scale(cross(up, worm.heading), sine)),
    scale(up, dot(up, worm.heading) * (1 - cosine)),
  ));
}

function advance(
  state: SimState, surface: Surface<Vec3>, worm: WormState, input: TickInput, rng: Rng, gameplay: Gameplay,
): CollisionStep<Vec3> {
  steer(worm, surface, input, rng, rotateHeading);
  const previousPosition = worm.position;
  const pieces: Segment[] = [];
  let distance = worm.speed * speedFactor(worm) / TICK_RATE;
  worm.distance += distance;
  if (worm.gapStart === null) {
    worm.ticksUntilGap -= 1;
    if (worm.ticksUntilGap <= 0) {
      beginGap(worm, worm.position);
      worm.gapLengthRemaining = gapLength(worm, state.worms, gameplay.gapLength);
    }
  }
  while (distance > 0) {
    const inGap = worm.gapStart !== null;
    const amount = inGap && worm.gapLengthRemaining < distance ? worm.gapLengthRemaining : distance;
    const result = surface.step(worm.position, worm.heading, amount);
    worm.position = result.point;
    worm.heading = result.heading;
    pieces.push(...result.pieces);
    if (inGap && worm.gapStart !== null) {
      worm.gapLengthRemaining -= amount;
      if (worm.gapLengthRemaining <= 0) {
        endGap(state.gates, worm, surface.gatePieces(worm.gapStart, worm.position), state.tick);
        worm.ticksUntilGap = gapInterval(rng, gameplay);
      }
    } else {
      appendTrail(state.trails, worm, result.pieces, state.tick);
    }
    distance -= amount;
  }
  return { worm, previousPosition, pieces };
}

export function targetScore(players: number): number {
  return POINTS_PER_OPPONENT_FOR_TARGET * (players - 1);
}

export function stepMatch(state: SimState, inputs: MatchInputs): readonly SimEvent[] {
  const events: SimEvent[] = [];
  const surface = createSurface(state.config);
  const rng = createRng(state.rngState);
  state.tick += 1;
  if (state.phase === 'round-end') {
    state.pauseTicksRemaining -= 1;
    if (state.pauseTicksRemaining <= 0) {
      state.round += 1;
      startRound(state, surface, rng);
    }
  } else if (state.phase === 'start-pause') {
    for (const worm of state.worms) pauseBehavior(state.config, surface, worm, inputs[worm.slot] ?? 0);
    state.pauseTicksRemaining -= 1;
    if (state.pauseTicksRemaining <= 0) {
      state.phase = 'running';
      events.push({ type: 'round-start', tick: state.tick, round: state.round,
        worms: state.worms.filter((worm) => worm.alive).map((worm) => worm.slot) });
    }
  } else if (state.phase === 'running') {
    const gameplay = resolveGameplay(state.config);
    expireEffects(state);
    const steps = state.worms.filter((worm) => worm.alive)
      .map((worm) => advance(state, surface, worm, inputs[worm.slot] ?? 0, rng, gameplay));
    const visibleTrails = state.trails.filter((trail) => trail.tick >= state.clearedBeforeTick);
    const visibleGates = state.gates.filter((gate) => gate.tick >= state.clearedBeforeTick);
    const grid = buildGrid([...surface.boundaries(), ...state.obstacles], visibleTrails, visibleGates);
    const collisions = detectCollisions(surface, grid, visibleTrails, steps, state.tick);
    for (const crossing of collisions.crossings) {
      const worm = state.worms.find((candidate) => candidate.slot === crossing.worm);
      if (worm) worm.gapsCrossed += 1;
      events.push({ type: 'gap-crossed', tick: state.tick, worm: crossing.worm, gateOwner: crossing.gateOwner });
    }
    for (const [index, slot] of collisions.deaths.entries()) {
      const worm = state.worms.find((candidate) => candidate.slot === slot);
      if (worm) worm.alive = false;
      events.push({ type: 'death', tick: state.tick, worm: slot, cause: collisions.causes[index] });
    }
    collectPickups(state, surface, events);
    spawnPickup(state, surface, rng);
    const survivors = state.worms.filter((worm) => worm.alive);
    for (const worm of survivors) worm.score += collisions.deaths.length;
    if (survivors.length <= 1) {
      events.push({ type: 'round-end', tick: state.tick, survivor: survivors[0]?.slot ?? null });
      const ranked = [...state.worms].sort((a, b) => b.score - a.score);
      const target = targetScore(state.worms.length);
      if (ranked[0].score >= target && ranked[0].score - ranked[1].score >= MIN_WIN_LEAD) {
        state.phase = 'match-end';
        events.push({ type: 'match-end', tick: state.tick, winner: ranked[0].slot });
      } else {
        state.phase = 'round-end';
        state.pauseTicksRemaining = ROUND_END_PAUSE_TICKS;
      }
    }
  }
  for (const worm of state.worms) worm.prevInput = inputs[worm.slot] ?? 0;
  state.rngState = rng.state;
  return events;
}
