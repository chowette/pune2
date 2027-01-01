import type { Vec3 } from './math/vec';

export type { Vec3 } from './math/vec';

export interface Rng {
  /** Next deterministic sample in [0, 1). */
  next(): number;
}

export interface StatefulRng extends Rng {
  /** State sufficient to resume the sequence at the next sample. */
  readonly state: number;
}

export interface Trig {
  sin(radians: number): number;
  cos(radians: number): number;
}

/** World-space endpoints; a piece never spans a seam in the surface. */
export interface Segment {
  readonly from: Vec3;
  readonly to: Vec3;
}

export interface SurfaceStep<Point> {
  readonly point: Point;
  readonly heading: Vec3;
  readonly pieces: readonly Segment[];
}

/** Point is opaque to callers. Stored points must be plain serializable data. */
export interface Surface<Point> {
  /** Heading is a unit tangent, rotated around up(point) when steering. */
  step(point: Point, heading: Vec3, distance: number): SurfaceStep<Point>;
  /** Seam-free pieces of the chord across a gap. */
  gatePieces(from: Point, to: Point): readonly Segment[];
  /** The piece and copies needed to query within reach across seams. */
  queryPieces(piece: Segment, reach: number): readonly Segment[];
  up(point: Point): Vec3;
  worldPosition(point: Point): Vec3;
  boundaries(): readonly Segment[];
  distance(a: Point, b: Point): number;
  samplePoint(rng: Rng): Point;
  /** Unit tangent following the shortest path; coincident points have no direction. */
  tangentToward(from: Point, to: Point): Vec3;
  center(): Point | null;
}

export type GamepadControl =
  | { readonly kind: 'button'; readonly index: number }
  | { readonly kind: 'axis'; readonly index: number; readonly direction: -1 | 1 };

export type Binding =
  | { readonly kind: 'key'; readonly left: string; readonly right: string }
  | {
      readonly kind: 'gamepad';
      readonly gamepadIndex: number;
      readonly left: GamepadControl;
      readonly right: GamepadControl;
    }
  | { readonly kind: 'phone' };

export interface PlayerSlot {
  readonly active: boolean;
  readonly name: string;
  readonly color: string;
  readonly binding: Binding;
}

export type BonusKind =
  | 'fast' | 'slow' | 'thin' | 'thick'
  | 'big-gaps' | 'small-gaps'
  | 'inverted-controls' | '90-degree-steering' | 'drunk' | 'clear-board';

/** Optional for legacy replays; missing values use the bonus defaults. */
export interface BonusOptions {
  readonly maxStacks?: number;
  readonly widthStrength?: number;
  readonly fastFactor?: number;
  readonly slowFactor?: number;
  readonly spawnIntervalSeconds?: number;
  readonly maxPickups?: number;
}

export interface MatchConfig {
  readonly arenaMode: 'walls' | 'wrap-around';
  readonly arenaWidth: number;
  readonly arenaHeight: number;
  readonly obstacles: boolean;
  readonly startMode: 'toward-center' | 'random' | 'aim' | 'aim-random';
  readonly aimDurationTicks: number;
  readonly speedPercent?: number;
  readonly gapSizePercent?: number;
  readonly gapFrequencyPercent?: number;
  readonly bonuses: BonusOptions & {
    readonly enabled: boolean;
    readonly kinds: readonly BonusKind[];
  };
  /** Up to MAX_WORMS slots; WormState.slot indexes the original array. */
  readonly slots: readonly PlayerSlot[];
}

export const INPUT_LEFT = 1;
export const INPUT_RIGHT = 2;
/** Input for one player: neither (0), left (1), right (2), both (3). */
export type TickInput = 0 | 1 | 2 | 3;
/** Indexed by player slot (including inactive slots), not by worm order. */
export type MatchInputs = readonly TickInput[];

export interface TrailSegment extends Segment {
  readonly owner: number;
  readonly stroke: number;
  readonly width: number;
  readonly tick: number;
}

export interface Gate extends Segment {
  readonly owner: number;
  readonly tick: number;
}

export interface Obstacle extends Segment {
  readonly width: number;
}

export interface Pickup<Point = Vec3> {
  readonly id: number;
  readonly position: Point;
  readonly kind: BonusKind;
}

export interface ActiveEffect {
  readonly kind: BonusKind;
  /** Per-pickup numeric strength; absent in legacy state and for boolean effects. */
  readonly factor?: number;
  ticksLeft: number;
}

export interface WormState<Point = Vec3> {
  readonly slot: number;
  position: Point;
  heading: Vec3;
  speed: number;
  turnRate: number;
  width: number;
  headRadius: number;
  /** Present only during a size transition; plain state for rollback/replay. */
  sizeRamp?: {
    startWidth: number;
    startHeadRadius: number;
    targetFactor: number;
    elapsed: number;
  };
  alive: boolean;
  /** Set when Clear board removes a dead worm's remains, so its head is no longer drawn. */
  cleared?: boolean;
  stroke: number;
  ticksUntilGap: number;
  gapLengthRemaining: number;
  gapStart: Point | null;
  score: number;
  gapsCrossed: number;
  distance: number;
  effects: ActiveEffect[];
  /** Starts at 0; reserved for edge-triggered steering and rollback. */
  prevInput: number;
}

/** Plain data only: no surface or RNG instances, or derived grid caches. */
export interface SimState<Point = Vec3> {
  readonly config: MatchConfig;
  tick: number;
  rngState: number;
  round: number;
  phase: 'start-pause' | 'running' | 'round-end' | 'match-end';
  pauseTicksRemaining: number;
  worms: WormState<Point>[];
  trails: TrailSegment[];
  gates: Gate[];
  obstacles: Obstacle[];
  pickups: Pickup<Point>[];
  /** Trail and gate ticks below this are hidden; -1 means no clear. */
  clearedBeforeTick: number;
}

export type DeathCause =
  | { readonly kind: 'wall' }
  | { readonly kind: 'obstacle' }
  | { readonly kind: 'trail'; readonly owner: number }
  | { readonly kind: 'head'; readonly other: number };

/** Event worm identifiers are player slot indices, just like trail owners. */
export type SimEvent = { readonly tick: number } & (
  | { readonly type: 'death'; readonly worm: number; readonly cause: DeathCause }
  | { readonly type: 'round-start'; readonly round: number; readonly worms: readonly number[] }
  | { readonly type: 'gap-crossed'; readonly worm: number; readonly gateOwner: number }
  | { readonly type: 'round-end'; readonly survivor: number | null }
  | { readonly type: 'match-end'; readonly winner: number }
  | { readonly type: 'pickup'; readonly worm: number; readonly kind: BonusKind; readonly position: Vec3;
      readonly targets: readonly number[] }
);

export type CreateMatch<Point = Vec3> = (config: MatchConfig, seed: number) => SimState<Point>;
/** Advance the owned state in place; events describe only this tick. */
export type StepMatch<Point = Vec3> = (state: SimState<Point>, inputs: MatchInputs) => readonly SimEvent[];
export type HashState<Point = Vec3> = (state: ReadonlySimState<Point>) => string;

/** Bounded history of post-step states, including the initial tick. */
export interface RollbackBuffer<Point = Vec3> {
  readonly capacity: number;
  readonly oldestTick: number;
  /** Save the resulting state after each simulation step. */
  save(state: SimState<Point>): void;
  /** Restore in place, discarding newer entries; throws if the tick is unavailable. */
  restore(state: SimState<Point>, tick: number): void;
}

type ReadOnlyTree<T> = { readonly [K in keyof T]: ReadOnlyTree<T[K]> };
export type ReadonlySimState<Point = Vec3> = ReadOnlyTree<SimState<Point>>;
