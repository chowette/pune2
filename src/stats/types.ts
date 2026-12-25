import type { BonusKind, DeathCause, ReadonlySimState, SimEvent } from '../sim/types';

export type MatchEvent = Exclude<SimEvent, { type: 'gap-crossed' }>;
export type BonusClass = 'good' | 'bad' | 'global';
export type DeathCategory = 'wall' | 'obstacle' | 'self' | 'trail' | 'head';

export interface StatsBaseline {
  readonly tick: number;
  readonly round: number;
  readonly phase: ReadonlySimState['phase'];
  /** Indexed by slot. */
  readonly scores: Readonly<Record<number, number>>;
  readonly alive: readonly number[];
}

export interface MatchLog {
  readonly entries: Readonly<Record<number, readonly MatchEvent[]>>;
  readonly baselines: readonly StatsBaseline[];
  readonly lastTick: number;
  readonly partialFrom?: number;
}

export interface BonusCounts {
  readonly byClass: Readonly<Record<BonusClass, number>>;
  readonly byKind: Readonly<Record<BonusKind, number>>;
}

export interface PlayerTotals {
  readonly slot: number;
  readonly collected: BonusCounts;
  readonly received: BonusCounts;
  readonly deaths: Readonly<Record<DeathCategory, number>>;
  readonly kills: number;
}

export interface StatsRecorder {
  record(tick: number, events: readonly SimEvent[]): void;
  restore(state: ReadonlySimState): void;
  log(): MatchLog;
  totals(): readonly PlayerTotals[];
  readonly partialFrom: number | undefined;
}

/** Chart x coordinates are cumulative running ticks, excluding round pauses. */
export interface MatchSeries {
  readonly scores: readonly { readonly slot: number; readonly steps: readonly { readonly tick: number; readonly score: number }[] }[];
  readonly rounds: readonly { readonly round: number; readonly start: number; readonly end: number;
    readonly winner: number | null }[];
  readonly deaths: readonly { readonly tick: number; readonly worm: number; readonly cause: DeathCause }[];
  readonly alive: readonly { readonly round: number; readonly worm: number; readonly start: number;
    readonly end: number; readonly cause?: DeathCause }[];
  readonly duration: number;
  readonly partial: boolean;
}

/** Arena image (data URL) as drawn when a round ended. */
export interface RoundShot {
  readonly round: number;
  readonly image: string;
}

export interface StatsScreenProps {
  readonly series: MatchSeries;
  readonly totals: readonly PlayerTotals[];
  readonly players: readonly { readonly slot: number; readonly name: string; readonly color: string;
    readonly score: number; readonly gaps: number; readonly distance: number }[];
  readonly targetScore: number;
  /** Match winner shown as the headline; omitted when unknown. */
  readonly winner?: { readonly name: string; readonly color: string };
  readonly roundShots?: readonly RoundShot[];
  /** Replay file offered for download; absent for online guests. */
  readonly replay?: { readonly filename: string; readonly content: string };
  readonly onContinue: () => void;
}
