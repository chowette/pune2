import { GRID_CELL_SIZE } from './constants';
import type { Gate, Segment, TrailSegment } from './types';

type WallSegment = Segment & { readonly width?: number };

export type GridEntry =
  | { readonly kind: 'wall'; readonly index: number; readonly segment: WallSegment }
  | { readonly kind: 'trail'; readonly index: number; readonly segment: TrailSegment }
  | { readonly kind: 'gate'; readonly index: number; readonly segment: Gate };

// Math.floor is not part of the simulation's deterministic Math subset.
// The signed 32-bit conversion truncates toward zero, so adjust negative values.
function cell(value: number, size: number): number {
  const scaled = value / size;
  if (!Number.isFinite(scaled) || scaled < -2147483648 || scaled >= 2147483647) {
    throw new RangeError('Grid coordinate outside supported range');
  }
  const truncated = scaled | 0;
  return scaled < truncated ? truncated - 1 : truncated;
}

/** Derived cache: rebuild after rollback or a clear; never put it in SimState. */
export class HashGrid {
  private readonly cells = new Map<string, number[]>();
  private readonly entries: GridEntry[] = [];
  /** Largest entry padding, used to find wide entries across surface seams. */
  maxPadding = 0;

  constructor(readonly cellSize: number = GRID_CELL_SIZE) {
    if (!Number.isFinite(cellSize) || cellSize <= 0) throw new RangeError('Invalid cell size');
  }

  insert(entry: GridEntry): void {
    const padding = entry.kind === 'gate' ? 0 : (entry.segment.width ?? 0) / 2;
    if (!Number.isFinite(padding) || padding < 0) throw new RangeError('Invalid segment width');
    const id = this.entries.length;
    this.forCells(entry.segment, padding, (key) => {
      const ids = this.cells.get(key);
      if (ids) ids.push(id);
      else this.cells.set(key, [id]);
    });
    this.entries.push(entry);
    if (padding > this.maxPadding) this.maxPadding = padding;
  }

  /** Conservative swept bounding-box query; returned in insertion order, without duplicates. */
  query(step: Segment, radius = 0): readonly GridEntry[] {
    if (!Number.isFinite(radius) || radius < 0) throw new RangeError('Invalid query radius');
    const found = new Set<number>();
    this.forCells(step, radius, (key) => {
      for (const id of this.cells.get(key) ?? []) found.add(id);
    });
    return [...found].sort((a, b) => a - b).map((id) => this.entries[id]);
  }

  private forCells(segment: Segment, padding: number, visit: (key: string) => void): void {
    const { from, to } = segment;
    const minX = cell((from.x < to.x ? from.x : to.x) - padding, this.cellSize);
    const maxX = cell((from.x > to.x ? from.x : to.x) + padding, this.cellSize);
    const minY = cell((from.y < to.y ? from.y : to.y) - padding, this.cellSize);
    const maxY = cell((from.y > to.y ? from.y : to.y) + padding, this.cellSize);
    for (let x = minX; x <= maxX; x += 1) {
      for (let y = minY; y <= maxY; y += 1) visit(`${x},${y}`);
    }
  }
}

/** Build from plain state and surface boundaries, preserving each list's order. */
export function buildGrid(
  walls: readonly WallSegment[], trails: readonly TrailSegment[], gates: readonly Gate[],
  cellSize: number = GRID_CELL_SIZE,
): HashGrid {
  const grid = new HashGrid(cellSize);
  walls.forEach((segment, index) => grid.insert({ kind: 'wall', index, segment }));
  trails.forEach((segment, index) => grid.insert({ kind: 'trail', index, segment }));
  gates.forEach((segment, index) => grid.insert({ kind: 'gate', index, segment }));
  return grid;
}
