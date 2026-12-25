import type { Gate, Segment, TrailSegment, Vec3, WormState } from './types';

function assertAppendTick(entries: readonly { readonly tick: number }[], tick: number): void {
  if (!Number.isInteger(tick) || tick < 0 || (entries.length > 0 && tick < entries[entries.length - 1].tick)) {
    throw new RangeError('Ticks must be nonnegative and appended in order');
  }
}

/** Append all pieces of a step to the worm's current uninterrupted stroke. */
export function appendTrail(
  trails: TrailSegment[], worm: Pick<WormState, 'slot' | 'stroke' | 'width'>,
  pieces: readonly Segment[], tick: number,
): void {
  assertAppendTick(trails, tick);
  for (const piece of pieces) {
    trails.push({ ...piece, owner: worm.slot, stroke: worm.stroke, width: worm.width, tick });
  }
}

/** Remember the cut end in plain worm state; no trail is laid during a gap. */
export function beginGap(worm: WormState, start: Vec3): void {
  if (worm.gapStart !== null) throw new Error('Gap already open');
  worm.gapStart = { ...start };
}

/** Close the gate and start the next stroke, even if it belongs to the same tick. */
export function endGap(gates: Gate[], worm: WormState, pieces: readonly Segment[], tick: number): void {
  if (worm.gapStart === null) throw new Error('No gap is open');
  assertAppendTick(gates, tick);
  for (const piece of pieces) {
    gates.push({ from: { ...piece.from }, to: { ...piece.to }, owner: worm.slot, tick });
  }
  worm.gapStart = null;
  worm.stroke += 1;
}

/** Keep tick itself; worm snapshots and derived grids are restored separately. */
export function truncateAfterTick(trails: TrailSegment[], gates: Gate[], tick: number): void {
  while (trails.length > 0 && trails[trails.length - 1].tick > tick) trails.pop();
  while (gates.length > 0 && gates[gates.length - 1].tick > tick) gates.pop();
}
