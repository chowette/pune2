import {
  OBSTACLE_COUNT, OBSTACLE_LENGTH, OBSTACLE_WIDTH,
  SPAWN_MIN_BOUNDARY_DISTANCE, SPAWN_MIN_WORM_DISTANCE,
} from './constants';
import type { MatchConfig, Obstacle, Rng, Surface, Vec3 } from './types';

// Keep a disk around each reserved point so rejection sampling has room to
// find a spawn, rather than only a set of isolated valid points.
const SPAWN_ROOM = 20;
const MAX_PLACEMENT_ATTEMPTS = 1000;

function distanceToWall(point: Vec3, wall: Obstacle): number {
  const dx = wall.to.x - wall.from.x;
  const dy = wall.to.y - wall.from.y;
  const size = dx * dx + dy * dy;
  const projection = ((point.x - wall.from.x) * dx + (point.y - wall.from.y) * dy) / size;
  const t = projection < 0 ? 0 : projection > 1 ? 1 : projection;
  const x = point.x - wall.from.x - t * dx;
  const y = point.y - wall.from.y - t * dy;
  return Math.sqrt(x * x + y * y);
}

/**
 * Place short axis-aligned walls in the flat arena. Reserved spawn disks are
 * separated even across wrap seams and remain clear of every obstacle.
 */
export function placeObstacles<Point>(
  config: MatchConfig, _surface: Surface<Point>, rng: Rng,
): Obstacle[] {
  if (!config.obstacles) return [];

  const { arenaWidth: width, arenaHeight: height } = config;
  const count = config.slots.filter((slot) => slot.active).length;
  const spacing = SPAWN_MIN_WORM_DISTANCE + 2 * SPAWN_ROOM;
  const columns = width / spacing | 0;
  const rows = height / spacing | 0;
  const capacity = columns * rows;
  if (capacity < count) {
    throw new RangeError('Arena is too small to reserve obstacle-free spawn spacing');
  }

  const reserved: Vec3[] = [];
  for (let i = 0; i < count; i += 1) {
    const index = (i + 0.5) * capacity / count | 0;
    const row = index / columns | 0;
    reserved.push({
      x: (index - row * columns + 0.5) * width / columns,
      y: (row + 0.5) * height / rows,
      z: 0,
    });
  }

  const clearance = SPAWN_MIN_BOUNDARY_DISTANCE + OBSTACLE_WIDTH / 2;
  const halfLength = OBSTACLE_LENGTH / 2;
  const obstacles: Obstacle[] = [];
  for (let i = 0; i < OBSTACLE_COUNT; i += 1) {
    let placed = false;
    for (let attempt = 0; attempt < MAX_PLACEMENT_ATTEMPTS; attempt += 1) {
      const horizontal = rng.next() < 0.5;
      const halfX = horizontal ? halfLength : 0;
      const halfY = horizontal ? 0 : halfLength;
      const availableX = width - 2 * (clearance + halfX);
      const availableY = height - 2 * (clearance + halfY);
      if (availableX < 0 || availableY < 0) continue;
      const x = clearance + halfX + rng.next() * availableX;
      const y = clearance + halfY + rng.next() * availableY;
      const wall = {
        from: { x: x - halfX, y: y - halfY, z: 0 },
        to: { x: x + halfX, y: y + halfY, z: 0 },
        width: OBSTACLE_WIDTH,
      };
      if (reserved.some((point) => distanceToWall(point, wall) < clearance + SPAWN_ROOM)) continue;
      if (obstacles.some((other) => {
        const dx = x - (other.from.x + other.to.x) / 2;
        const dy = y - (other.from.y + other.to.y) / 2;
        return dx * dx + dy * dy < OBSTACLE_LENGTH * OBSTACLE_LENGTH;
      })) continue;
      obstacles.push(wall);
      placed = true;
      break;
    }
    if (!placed) throw new RangeError('Unable to place obstacles with the required clearance');
  }
  return obstacles;
}
