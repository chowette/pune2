import { OWN_TRAIL_IGNORE_LENGTH } from './constants';
import type { HashGrid } from './grid';
import { dot, length, scale, sub, add } from './math/vec';
import type { DeathCause, Segment, Surface, TrailSegment, Vec3, WormState } from './types';

/** Positions and pieces are the results of advancing all living worms this tick.
 * The grid and trails must include the newly appended trail pieces, in the same order. */
export interface CollisionStep<Point> {
  readonly worm: Pick<WormState<Point>, 'slot' | 'position' | 'headRadius' | 'stroke' | 'gapStart'>;
  readonly previousPosition: Point;
  readonly pieces: readonly Segment[];
}

export interface TickCollisions {
  /** Player slots in step order, at most once each. */
  readonly deaths: readonly number[];
  /** First collision for each corresponding death. */
  readonly causes: readonly DeathCause[];
  /** One entry per worm and gate, in step and grid insertion order. */
  readonly crossings: readonly { readonly worm: number; readonly gateOwner: number; readonly gateIndex: number }[];
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function pointSegmentDistanceSquared(point: Vec3, segment: Segment): number {
  const direction = sub(segment.to, segment.from);
  const size = dot(direction, direction);
  const t = size === 0 ? 0 : clamp01(dot(sub(point, segment.from), direction) / size);
  const difference = sub(point, add(segment.from, scale(direction, t)));
  return dot(difference, difference);
}

function cross2(a: Vec3, b: Vec3): number {
  return a.x * b.y - a.y * b.x;
}

export const GATE_EPSILON = 1e-6;

/** Cross the same epsilon boundary on entry, excluding collinear and endpoint misses. */
function crossesGate(piece: Segment, gate: Segment): boolean {
  const gateDirection = sub(gate.to, gate.from);
  const gateLength = length(gateDirection);
  if (gateLength === 0) return false;
  const start = cross2(gateDirection, sub(piece.from, gate.from)) / gateLength;
  const end = cross2(gateDirection, sub(piece.to, gate.from)) / gateLength;
  if (!((start > GATE_EPSILON && end <= GATE_EPSILON)
    || (start < -GATE_EPSILON && end >= -GATE_EPSILON))) return false;
  const direction = sub(piece.to, piece.from);
  const sideA = cross2(direction, sub(gate.from, piece.from));
  const sideB = cross2(direction, sub(gate.to, piece.from));
  return (sideA <= 0 && sideB >= 0) || (sideA >= 0 && sideB <= 0);
}

/** Intersection parameters in the flat arena; parallel/collinear lines do not cross a gate. */
function intersection(a: Segment, b: Segment): { t: number; u: number } | null {
  const da = sub(a.to, a.from);
  const db = sub(b.to, b.from);
  const denominator = cross2(da, db);
  if (denominator === 0) return null;
  const offset = sub(b.from, a.from);
  return { t: cross2(offset, db) / denominator, u: cross2(offset, da) / denominator };
}

function segmentDistanceSquared(a: Segment, b: Segment): number {
  const hit = intersection(a, b);
  if (hit && hit.t >= 0 && hit.t <= 1 && hit.u >= 0 && hit.u <= 1) return 0;
  const distances = [
    pointSegmentDistanceSquared(a.from, b), pointSegmentDistanceSquared(a.to, b),
    pointSegmentDistanceSquared(b.from, a), pointSegmentDistanceSquared(b.to, a),
  ];
  return distances.reduce((smallest, value) => value < smallest ? value : smallest);
}

/** Clip the recent part of the current stroke, measuring backward along its pieces.
 * While in a gap, distance from the cut to the head also consumes the allowance. */
function collidableOwnTrails<Point>(
  surface: Surface<Point>, step: CollisionStep<Point>, trails: readonly TrailSegment[], tick: number, maxPadding: number,
): Map<number, Segment | null> {
  const { worm } = step;
  const result = new Map<number, Segment | null>();
  let distance = worm.gapStart === null ? 0 : surface.distance(worm.gapStart, step.previousPosition);
  const maxAllowance = 2 * (worm.headRadius + maxPadding);
  const bound = maxAllowance > OWN_TRAIL_IGNORE_LENGTH ? maxAllowance : OWN_TRAIL_IGNORE_LENGTH;
  for (let index = trails.length - 1; index >= 0; index -= 1) {
    const trail = trails[index];
    if (trail.owner !== worm.slot) continue;
    // The swept head cannot collide with the line it is laying on this tick.
    if (trail.tick === tick) {
      result.set(index, null);
      continue;
    }
    if (distance >= bound) break;
    if (trail.stroke !== worm.stroke) continue;
    const direction = sub(trail.to, trail.from);
    const size = length(direction);
    const widthAllowance = 2 * (worm.headRadius + trail.width / 2);
    const allowance = widthAllowance > OWN_TRAIL_IGNORE_LENGTH ? widthAllowance : OWN_TRAIL_IGNORE_LENGTH;
    const remaining = allowance - distance;
    if (remaining <= 0) {
      distance += size;
      continue;
    }
    if (size <= remaining) {
      result.set(index, null);
    } else {
      result.set(index, { from: trail.from, to: add(trail.from, scale(direction, (size - remaining) / size)) });
    }
    distance += size;
  }
  return result;
}

/** Collect all deaths and gate crossings before callers update scoring or alive flags. */
export function detectCollisions<Point>(
  surface: Surface<Point>, grid: HashGrid, trails: readonly TrailSegment[],
  steps: readonly CollisionStep<Point>[], tick: number,
): TickCollisions {
  const dead = new Map<number, DeathCause>();
  const crossings: { worm: number; gateOwner: number; gateIndex: number }[] = [];
  for (const step of steps) {
    const { worm, pieces } = step;
    const own = collidableOwnTrails(surface, step, trails, tick, grid.maxPadding);
    const crossed = new Set<string>();
    for (const piece of pieces) {
      for (const query of surface.queryPieces(piece, worm.headRadius + grid.maxPadding)) {
        for (const entry of grid.query(query, worm.headRadius)) {
          if (entry.kind === 'gate') {
            if (entry.segment.owner === worm.slot && entry.segment.tick === tick) continue;
            // A gate split at a wrap seam has several entries; count one crossing per gate.
            const key = `${entry.segment.owner}:${entry.segment.tick}`;
            if (!crossed.has(key) && crossesGate(query, entry.segment)) {
              crossed.add(key);
              crossings.push({ worm: worm.slot, gateOwner: entry.segment.owner, gateIndex: entry.index });
            }
            continue;
          }
          let segment: Segment | null = entry.segment;
          let radius = worm.headRadius;
          if (entry.kind === 'trail') {
            radius += entry.segment.width / 2;
            if (entry.segment.owner === worm.slot && own.has(entry.index)) segment = own.get(entry.index) ?? null;
          } else {
            radius += (entry.segment.width ?? 0) / 2;
          }
          if (segment && segmentDistanceSquared(query, segment) < radius * radius && !dead.has(worm.slot)) {
            dead.set(worm.slot, entry.kind === 'trail'
              ? { kind: 'trail', owner: entry.segment.owner }
              : { kind: entry.segment.width === undefined ? 'wall' : 'obstacle' });
          }
        }
      }
    }
  }
  for (let i = 0; i < steps.length; i += 1) {
    for (let j = i + 1; j < steps.length; j += 1) {
      const a = steps[i].worm;
      const b = steps[j].worm;
      if (surface.distance(a.position, b.position) < a.headRadius + b.headRadius) {
        if (!dead.has(a.slot)) dead.set(a.slot, { kind: 'head', other: b.slot });
        if (!dead.has(b.slot)) dead.set(b.slot, { kind: 'head', other: a.slot });
      }
    }
  }
  const deaths = steps.filter(({ worm }) => dead.has(worm.slot)).map(({ worm }) => worm.slot);
  return { deaths, causes: deaths.map((slot) => dead.get(slot)!), crossings };
}
