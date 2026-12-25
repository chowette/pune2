import type { Vec3 } from '../sim/types';

function modulo(value: number, size: number): number {
  return ((value % size) + size) % size;
}

function shortest(from: number, to: number, size: number): number {
  let delta = modulo(to, size) - modulo(from, size);
  if (delta > size / 2) delta -= size;
  else if (delta < -size / 2) delta += size;
  return delta;
}

/** Interpolate on the torus, returning a point in the half-open arena. */
export function interpolateWrapped(from: Vec3, to: Vec3, alpha: number, width: number, height: number): Vec3 {
  return {
    x: modulo(from.x + shortest(from.x, to.x, width) * alpha, width),
    y: modulo(from.y + shortest(from.y, to.y, height) * alpha, height),
    z: from.z + (to.z - from.z) * alpha,
  };
}

/** Translations for visible copies when a head overlaps an edge or corner. */
export function headCopies(position: Vec3, radius: number, width: number, height: number): Vec3[] {
  const xs = [0];
  const ys = [0];
  if (position.x - radius < 0) xs.push(width);
  if (position.x + radius > width) xs.push(-width);
  if (position.y - radius < 0) ys.push(height);
  if (position.y + radius > height) ys.push(-height);
  const copies: Vec3[] = [];
  for (const x of xs) for (const y of ys) {
    if (x !== 0 || y !== 0) copies.push({ x, y, z: 0 });
  }
  return copies;
}
