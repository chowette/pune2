import { dot, sub } from '../math/vec';
import { TICK_RATE } from '../constants';
import type { BonusKind, Rng, Segment, SimEvent, SimState, Surface, Vec3 } from '../types';
import { MAX_PICKUPS, PICKUP_INTERVAL_TICKS, PICKUP_PLACEMENT_ATTEMPTS, PICKUP_RADIUS } from './constants';
import { applyEffect } from './core';
import { BONUS_CLASS, bonusTargets } from './types';

export type GlobalBonus = (state: SimState, kind: BonusKind) => void;

/** Pickups are consumed at most once, in pickup then worm order. */
export function collectPickups(
  state: SimState, surface: Surface<Vec3>, events: SimEvent[], onGlobalBonus: GlobalBonus,
): void {
  if (!state.config.bonuses.enabled || state.config.bonuses.kinds.length === 0) return;
  state.pickups = state.pickups.filter((pickup) => {
    const picker = state.worms.find((worm) => worm.alive
      && surface.distance(worm.position, pickup.position) < worm.headRadius + PICKUP_RADIUS);
    if (!picker) return true;
    const targets = bonusTargets(pickup.kind, picker.slot, state.worms);
    events.push({ type: 'pickup', tick: state.tick, worm: picker.slot, kind: pickup.kind,
      position: { ...pickup.position }, targets: targets.map((worm) => worm.slot) });
    if (BONUS_CLASS[pickup.kind] === 'global') onGlobalBonus(state, pickup.kind);
    else for (const worm of targets) {
      applyEffect(worm, pickup.kind, undefined, undefined, state.config.bonuses);
    }
    return false;
  });
}

function pointSegmentDistanceSquared(point: Vec3, segment: Segment): number {
  const direction = sub(segment.to, segment.from);
  const size = dot(direction, direction);
  const projection = size === 0 ? 0 : dot(sub(point, segment.from), direction) / size;
  const t = projection < 0 ? 0 : projection > 1 ? 1 : projection;
  const delta = {
    x: point.x - segment.from.x - direction.x * t,
    y: point.y - segment.from.y - direction.y * t,
    z: point.z - segment.from.z - direction.z * t,
  };
  return dot(delta, delta);
}

function clearPosition(state: SimState, surface: Surface<Vec3>, position: Vec3): boolean {
  if (state.worms.some((worm) => worm.alive
    && surface.distance(position, worm.position) < PICKUP_RADIUS + worm.headRadius)) return false;
  if (state.pickups.some((pickup) => surface.distance(position, pickup.position) < 2 * PICKUP_RADIUS)) return false;
  const segments = [
    ...surface.boundaries().map((segment) => ({ segment, padding: 0 })),
    ...state.obstacles.map((segment) => ({ segment, padding: segment.width / 2 })),
    ...state.trails.filter((trail) => trail.tick >= state.clearedBeforeTick)
      .map((segment) => ({ segment, padding: segment.width / 2 })),
  ];
  const maxPadding = segments.reduce((max, entry) => entry.padding > max ? entry.padding : max, 0);
  const point = { from: position, to: position };
  for (const query of surface.queryPieces(point, PICKUP_RADIUS + maxPadding)) {
    for (const { segment, padding } of segments) {
      const clearance = PICKUP_RADIUS + padding;
      if (pointSegmentDistanceSquared(query.from, segment) < clearance * clearance) return false;
    }
  }
  return true;
}

export function spawnPickup(state: SimState, surface: Surface<Vec3>, rng: Rng): void {
  const { enabled, kinds, spawnIntervalSeconds, maxPickups } = state.config.bonuses;
  const interval = spawnIntervalSeconds === undefined ? PICKUP_INTERVAL_TICKS : spawnIntervalSeconds * TICK_RATE;
  if (!enabled || kinds.length === 0 || state.tick % interval !== 0
    || state.pickups.length >= (maxPickups ?? MAX_PICKUPS)) return;
  const kind = kinds[rng.next() * kinds.length | 0];
  for (let attempt = 0; attempt < PICKUP_PLACEMENT_ATTEMPTS; attempt += 1) {
    const position = surface.samplePoint(rng);
    if (!clearPosition(state, surface, position)) continue;
    state.pickups.push({ id: state.tick, kind, position });
    return;
  }
}
