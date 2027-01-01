import { truncateAfterTick } from './trails';
import type { Pickup, RollbackBuffer, SimState, WormState } from './types';

// Surface points are opaque plain data and may contain nested objects or arrays.
function copyPoint<Point>(point: Point): Point {
  if (Array.isArray(point)) return point.map(copyPoint) as Point;
  if (point !== null && typeof point === 'object') {
    return Object.fromEntries(Object.entries(point).map(([key, value]) => [key, copyPoint(value)])) as Point;
  }
  return point;
}

function copyWorm<Point>(worm: WormState<Point>): WormState<Point> {
  return {
    ...worm,
    position: copyPoint(worm.position),
    heading: { ...worm.heading },
    ...(worm.sizeRamp === undefined ? {} : { sizeRamp: { ...worm.sizeRamp } }),
    gapStart: worm.gapStart === null ? null : copyPoint(worm.gapStart),
    effects: worm.effects.map((effect) => ({ ...effect })),
  };
}

function copyPickup<Point>(pickup: Pickup<Point>): Pickup<Point> {
  return { ...pickup, position: copyPoint(pickup.position) };
}

type Entry<Point> = Pick<SimState<Point>,
  'tick' | 'rngState' | 'round' | 'phase' | 'pauseTicksRemaining' | 'clearedBeforeTick'
  | 'worms' | 'pickups' | 'trails' | 'gates' | 'obstacles'>;

function capture<Point>(state: SimState<Point>): Entry<Point> {
  return {
    tick: state.tick, rngState: state.rngState, round: state.round, phase: state.phase,
    pauseTicksRemaining: state.pauseTicksRemaining, clearedBeforeTick: state.clearedBeforeTick,
    worms: state.worms.map(copyWorm), pickups: state.pickups.map(copyPickup),
    trails: state.trails, gates: state.gates, obstacles: state.obstacles,
  };
}

/** Retain the current state and up to capacity preceding ticks. */
export function createRollbackBuffer<Point>(state: SimState<Point>, capacity: number): RollbackBuffer<Point> {
  if (!Number.isInteger(capacity) || capacity < 1) {
    throw new RangeError('Rollback capacity must be a positive integer');
  }
  const entries: (Entry<Point> | undefined)[] = new Array(capacity + 1);
  let start = 0;
  let length = 1;
  entries[0] = capture(state);

  function at(index: number): Entry<Point> {
    return entries[(start + index) % entries.length]!;
  }

  return {
    capacity,
    get oldestTick() { return at(0).tick; },
    save(next) {
      const last = at(length - 1);
      if (next.tick < last.tick) throw new RangeError('Cannot save a tick older than the latest entry');
      if (next.tick === last.tick) {
        entries[(start + length - 1) % entries.length] = capture(next);
      } else {
        if (length === entries.length) {
          entries[start] = undefined;
          start = (start + 1) % entries.length;
          length -= 1;
        }
        entries[(start + length) % entries.length] = capture(next);
        length += 1;
      }
    },
    restore(target, tick) {
      let index = length - 1;
      while (index >= 0 && at(index).tick !== tick) index -= 1;
      if (index < 0) throw new RangeError(`Rollback tick ${tick} is unavailable`);
      const entry = at(index);
      target.tick = entry.tick;
      target.rngState = entry.rngState;
      target.round = entry.round;
      target.phase = entry.phase;
      target.pauseTicksRemaining = entry.pauseTicksRemaining;
      target.clearedBeforeTick = entry.clearedBeforeTick;
      target.worms = entry.worms.map(copyWorm);
      target.pickups = entry.pickups.map(copyPickup);
      target.trails = entry.trails;
      target.gates = entry.gates;
      target.obstacles = entry.obstacles;
      truncateAfterTick(target.trails, target.gates, tick);
      while (length > index + 1) {
        entries[(start + length - 1) % entries.length] = undefined;
        length -= 1;
      }
    },
  };
}
