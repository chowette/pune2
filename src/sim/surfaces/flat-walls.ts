import { add, length, normalize, scale, sub } from '../math/vec';
import type { Vec3 } from '../math/vec';
import type { Rng, Segment, Surface, SurfaceStep } from '../types';

/** A rectangle from (0, 0) to (width, height) in the XY plane. */
export class FlatWalls implements Surface<Vec3> {
  constructor(readonly width: number, readonly height: number) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      throw new RangeError('Arena dimensions must be finite and positive');
    }
  }

  step(point: Vec3, heading: Vec3, distance: number): SurfaceStep<Vec3> {
    // Do not clamp: the swept piece must cross a wall for collision detection.
    const next = add(point, scale(heading, distance));
    return { point: next, heading, pieces: [{ from: point, to: next }] };
  }

  gatePieces(from: Vec3, to: Vec3): readonly Segment[] {
    return [{ from, to }];
  }

  queryPieces(piece: Segment): readonly Segment[] {
    return [piece];
  }

  up(): Vec3 {
    return { x: 0, y: 0, z: 1 };
  }

  worldPosition(point: Vec3): Vec3 {
    return { ...point };
  }

  boundaries(): readonly Segment[] {
    const a = { x: 0, y: 0, z: 0 };
    const b = { x: this.width, y: 0, z: 0 };
    const c = { x: this.width, y: this.height, z: 0 };
    const d = { x: 0, y: this.height, z: 0 };
    return [{ from: a, to: b }, { from: b, to: c }, { from: c, to: d }, { from: d, to: a }];
  }

  distance(a: Vec3, b: Vec3): number {
    return length(sub(b, a));
  }

  samplePoint(rng: Rng): Vec3 {
    return { x: rng.next() * this.width, y: rng.next() * this.height, z: 0 };
  }

  tangentToward(from: Vec3, to: Vec3): Vec3 {
    return normalize(sub(to, from));
  }

  center(): Vec3 {
    return { x: this.width / 2, y: this.height / 2, z: 0 };
  }
}
