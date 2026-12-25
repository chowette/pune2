import { SPAWN_MIN_BOUNDARY_DISTANCE, SPAWN_MIN_WORM_DISTANCE } from './constants';
import { add, dot, scale, sub } from './math/vec';
import type { Obstacle, Rng, Segment, Surface, Vec3 } from './types';

function distanceToSegment(point: Vec3, segment: Segment): number {
  const direction = sub(segment.to, segment.from);
  const size = dot(direction, direction);
  const projection = size === 0 ? 0 : dot(sub(point, segment.from), direction) / size;
  const t = projection < 0 ? 0 : projection > 1 ? 1 : projection;
  const delta = sub(point, add(segment.from, scale(direction, t)));
  return Math.sqrt(dot(delta, delta));
}

/** Rejection sample in slot order, with a bound for impossible arena configurations. */
export function spawnPoints<Point>(
  surface: Surface<Point>, rng: Rng, count: number, obstacles: readonly Obstacle[] = [],
): Point[] {
  const points: Point[] = [];
  const boundaries = surface.boundaries();
  for (let i = 0; i < count; i += 1) {
    let found = false;
    for (let attempt = 0; attempt < 10000; attempt += 1) {
      const point = surface.samplePoint(rng);
      const world = surface.worldPosition(point);
      if (boundaries.some((wall) => distanceToSegment(world, wall) < SPAWN_MIN_BOUNDARY_DISTANCE)) continue;
      if (obstacles.some((wall) => distanceToSegment(world, wall)
        < SPAWN_MIN_BOUNDARY_DISTANCE + wall.width / 2)) continue;
      if (points.some((other) => surface.distance(point, other) < SPAWN_MIN_WORM_DISTANCE)) continue;
      // A point exactly at the center has no toward-center tangent.
      const center = surface.center();
      if (center !== null && surface.distance(point, center) === 0) continue;
      points.push(point);
      found = true;
      break;
    }
    if (!found) throw new RangeError('Unable to place worms with the required spawn spacing');
  }
  return points;
}
