import type { MatchInputs, SimEvent, SimState, TickInput } from '../sim/types';
import type { MatchEpoch, PeerId, SlotAssignment, SnapshotCodec } from './protocol';
import type { Transport } from './transport';

/** Local inputs take effect this many ticks later (tune). */
export const INPUT_DELAY_TICKS = 2;

/** Delivered once after all slot-owning peers have finalized this tick. */
export interface ConfirmedTick {
  readonly tick: number;
  readonly round: number;
  readonly inputs: MatchInputs;
  readonly events: readonly SimEvent[];
}

export interface RollbackSessionOptions {
  readonly epoch: MatchEpoch;
  readonly transport: Transport;
  readonly codec: SnapshotCodec;
  readonly state: SimState;
  readonly hostId: PeerId;
  readonly slots: readonly SlotAssignment[];
  readonly onPause?: (names: readonly string[]) => void;
  readonly onResume?: (countdownMs: number) => void;
  readonly onContinue?: () => void;
  readonly onHostLeave?: () => void;
  /** The confirmed snapshot, before later inputs are re-simulated. */
  readonly onSnapshot?: (state: SimState) => void;
}

export interface RollbackUpdate {
  readonly confirmed: readonly ConfirmedTick[];
  /** State tick restored before re-simulation, if a rollback occurred. */
  readonly rollbackTick?: number;
}

/** The caller drives simulation and polls even when prediction cannot advance. */
export interface RollbackSession {
  readonly state: SimState;
  setInput(slot: number, input: TickInput): void;
  step(): RollbackUpdate;
  poll(): RollbackUpdate;
  pause(names: readonly string[]): void;
  resume(): void;
  requestResume(): void;
  quit(): void;
  dispose(): void;
}
