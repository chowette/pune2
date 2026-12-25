import { add, length, normalize, scale, sub } from '../math/vec';
import type { Rng, Segment, Surface, SurfaceStep, Vec3 } from '../types';

function modulo(value: number, size: number): number {
  const result = value % size;
  return result < 0 ? result + size : result === 0 ? 0 : result;
}

function shortest(from: number, to: number, size: number): number {
  let delta = modulo(to, size) - modulo(from, size);
  if (delta > size / 2) delta -= size;
  else if (delta < -size / 2) delta += size;
  return delta;
}

/** Flat rectangular torus. Points are stored in the half-open arena. */
export class FlatWrap implements Surface<Vec3> {
  constructor(readonly width: number, readonly height: number) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      throw new RangeError('Arena dimensions must be finite and positive');
    }
  }

  private wrap(point: Vec3): Vec3 {
    return { x: modulo(point.x, this.width), y: modulo(point.y, this.height), z: point.z };
  }

  private offset(from: Vec3, to: Vec3): Vec3 {
    return {
      x: shortest(from.x, to.x, this.width),
      y: shortest(from.y, to.y, this.height),
      z: to.z - from.z,
    };
  }

  /** Split an unwrapped displacement into seam-free segments, including multi-lap steps. */
  private split(point: Vec3, displacement: Vec3): readonly Segment[] {
    let from = this.wrap(point);
    let remaining = displacement;
    const pieces: Segment[] = [];
    for (;;) {
      if (from.x === 0 && remaining.x < 0) from = { ...from, x: this.width };
      if (from.y === 0 && remaining.y < 0) from = { ...from, y: this.height };
      const tx = remaining.x > 0 ? (this.width - from.x) / remaining.x
        : remaining.x < 0 ? -from.x / remaining.x : Infinity;
      const ty = remaining.y > 0 ? (this.height - from.y) / remaining.y
        : remaining.y < 0 ? -from.y / remaining.y : Infinity;
      const t = tx < ty ? tx : ty;
      if (t >= 1) {
        pieces.push({ from, to: add(from, remaining) });
        return pieces;
      }
      const to = add(from, scale(remaining, t));
      pieces.push({ from, to });
      from = {
        x: tx === t ? (remaining.x > 0 ? 0 : this.width) : to.x,
        y: ty === t ? (remaining.y > 0 ? 0 : this.height) : to.y,
        z: to.z,
      };
      remaining = sub(remaining, scale(remaining, t));
    }
  }

  step(point: Vec3, heading: Vec3, distance: number): SurfaceStep<Vec3> {
    const displacement = scale(heading, distance);
    return { point: this.wrap(add(point, displacement)), heading, pieces: this.split(point, displacement) };
  }

  gatePieces(from: Vec3, to: Vec3): readonly Segment[] {
    return this.split(from, this.offset(from, to));
  }

  queryPieces(piece: Segment, reach: number): readonly Segment[] {
    const xs = [0];
    const ys = [0];
    if (piece.from.x <= reach || piece.to.x <= reach) xs.push(this.width);
    if (piece.from.x >= this.width - reach || piece.to.x >= this.width - reach) xs.push(-this.width);
    if (piece.from.y <= reach || piece.to.y <= reach) ys.push(this.height);
    if (piece.from.y >= this.height - reach || piece.to.y >= this.height - reach) ys.push(-this.height);
    const copies: Segment[] = [];
    for (const x of xs) {
      for (const y of ys) {
        const offset = { x, y, z: 0 };
        copies.push(x === 0 && y === 0 ? piece : {
          from: add(piece.from, offset), to: add(piece.to, offset),
        });
      }
    }
    return copies;
  }

  up(): Vec3 { return { x: 0, y: 0, z: 1 }; }
  worldPosition(point: Vec3): Vec3 { return this.wrap(point); }
  boundaries(): readonly Segment[] { return []; }
  distance(a: Vec3, b: Vec3): number { return length(this.offset(a, b)); }
  tangentToward(from: Vec3, to: Vec3): Vec3 { return normalize(this.offset(from, to)); }
  samplePoint(rng: Rng): Vec3 { return { x: rng.next() * this.width, y: rng.next() * this.height, z: 0 }; }
  center(): Vec3 { return { x: this.width / 2, y: this.height / 2, z: 0 }; }
}
