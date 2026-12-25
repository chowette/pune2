import { hashState, stepMatch } from '../sim';
import type { SimEvent, SimState, TickInput } from '../sim/types';
import { readMatchEpoch } from './protocol';
import type { HostTick, InputChange, MatchEpoch, PeerId, SlotAssignment, SnapshotCodec } from './protocol';
import type { Transport, Unsubscribe } from './transport';

const SEND_INTERVAL_MS = 1000 / 30;
/** History eligible for repeats, in simulation ticks (half a second at 60 Hz). */
export const TICK_REPEAT_WINDOW = 30;
const TICKS_PER_REPEAT = 4;
const HASH_INTERVAL_TICKS = 60;
export const RESUME_COUNTDOWN_MS = 5000;
export const GUEST_RESUME_GRACE_MS = 30_000;

export interface HostSessionOptions {
  readonly epoch: MatchEpoch;
  readonly transport: Transport;
  readonly codec: SnapshotCodec;
  readonly state: SimState;
  readonly slots: readonly SlotAssignment[];
  readonly onTick?: (state: SimState, events: readonly SimEvent[]) => void;
  readonly onPause?: (names: readonly string[]) => void;
  readonly onResume?: (countdownMs: number) => void;
  readonly onContinue?: () => void;
}

/**
 * The caller drives step() at the simulation tick rate. The network timer
 * repeats recent authoritative ticks even after stepping stops, so a dropped
 * final packet does not strand a client.
 */
export class HostSession {
  private readonly held: TickInput[];
  private readonly owners = new Map<number, PeerId>();
  private readonly lastChange = new Map<number, number>();
  private readonly scheduled = new Map<number, InputChange[]>();
  private readonly ticks = new Map<number, HostTick>();
  private readonly unsubscribes: Unsubscribe[];
  private readonly timer: ReturnType<typeof setInterval>;
  private readonly departed = new Set<PeerId>();
  private pauseId = 0;
  private pausedAt: number | undefined;
  private pauseNames: readonly string[] = [];
  private resumeAt: number | undefined;
  private resumeTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: HostSessionOptions) {
    this.held = options.state.config.slots.map(() => 0);
    for (const assignment of options.slots) this.owners.set(assignment.slot, assignment.peerId);
    this.unsubscribes = [
      options.transport.onMessage((peer, message) => {
        if (readMatchEpoch(message) !== options.epoch) return;
        if (message.type === 'input') this.receiveInput(peer, message.changes);
        if (message.type === 'resume-request' && message.pauseId === this.pauseId
          && peer !== options.transport.selfId && !this.departed.has(peer)
          && [...this.owners.values()].includes(peer) && this.pausedAt !== undefined
          && performance.now() - this.pausedAt >= GUEST_RESUME_GRACE_MS) this.resume();
        if (message.type === 'snapshot-request') {
          // Departure revokes controls for this epoch, not a returning
          // observer's ability to catch up.
          // A late observer missed the pause broadcast (and possibly part of
          // the countdown); replay the current control state before snapshot.
          if (this.pausedAt !== undefined) {
            options.transport.send(peer, {
              type: 'pause', epoch: options.epoch, pauseId: this.pauseId, names: this.pauseNames,
            });
            if (this.resumeAt !== undefined) {
              options.transport.send(peer, {
                type: 'resume', epoch: options.epoch, pauseId: this.pauseId,
                countdownMs: Math.max(1, Math.ceil(this.resumeAt - performance.now())),
              });
            }
          }
          options.transport.send(peer, {
            type: 'snapshot', epoch: options.epoch, tick: this.state.tick, snapshot: options.codec.encode(this.state),
          });
        }
      }),
      options.transport.onPeerLeave((peer) => this.leave(peer)),
    ];
    this.timer = setInterval(() => this.flush(), SEND_INTERVAL_MS);
  }

  get state(): SimState { return this.options.state; }

  /** Only the host initiates a pause; simulation and network tick repeats stop. */
  pause(names: readonly string[]): void {
    if (this.pausedAt !== undefined) return;
    this.pausedAt = performance.now();
    this.pauseId += 1;
    this.pauseNames = [...names];
    this.options.transport.broadcast({ type: 'pause', epoch: this.options.epoch, pauseId: this.pauseId, names });
    this.options.onPause?.(names);
  }

  /** The host may resume immediately; guest requests are gated on the host clock. */
  resume(): void {
    if (this.pausedAt === undefined || this.resumeTimer !== undefined) return;
    this.resumeAt = performance.now() + RESUME_COUNTDOWN_MS;
    this.options.transport.broadcast({
      type: 'resume', epoch: this.options.epoch, pauseId: this.pauseId, countdownMs: RESUME_COUNTDOWN_MS,
    });
    this.options.onResume?.(RESUME_COUNTDOWN_MS);
    this.resumeTimer = setTimeout(() => {
      this.resumeTimer = undefined;
      this.resumeAt = undefined;
      this.pausedAt = undefined;
      this.options.onContinue?.();
    }, RESUME_COUNTDOWN_MS);
  }

  /** Change a host-owned global slot for the next tick. */
  setInput(slot: number, input: TickInput): void {
    if (this.owners.get(slot) !== this.options.transport.selfId) throw new Error('Slot is not host-owned.');
    this.held[slot] = input;
  }

  private receiveInput(peer: PeerId, changes: readonly InputChange[]): void {
    if (this.departed.has(peer) || ![...this.owners.values()].includes(peer) || !Array.isArray(changes)) return;
    for (const change of changes) {
      if (!change || typeof change !== 'object'
        || this.owners.get(change.slot) !== peer || !Number.isSafeInteger(change.tick) || change.tick < 0
        || !Number.isInteger(change.input) || change.input < 0 || change.input > 3
        || change.tick <= (this.lastChange.get(change.slot) ?? -1)) continue;
      this.lastChange.set(change.slot, change.tick);
      const tick = Math.max(this.state.tick + 1, change.tick);
      const pending = this.scheduled.get(tick) ?? [];
      pending.push(change);
      this.scheduled.set(tick, pending);
    }
  }

  private leave(peer: PeerId): void {
    this.departed.add(peer);
    for (const [slot, owner] of this.owners) {
      if (owner === peer) this.held[slot] = 0;
    }
    for (const [tick, changes] of this.scheduled) {
      const remaining = changes.filter((change) => this.owners.get(change.slot) !== peer);
      if (remaining.length) this.scheduled.set(tick, remaining);
      else this.scheduled.delete(tick);
    }
  }

  /** Advance once; tick numbers name the resulting state, not the preceding state. */
  step(): HostTick {
    if (this.pausedAt !== undefined) throw new Error('Cannot step a paused host session.');
    const tick = this.state.tick + 1;
    for (const change of this.scheduled.get(tick) ?? []) this.held[change.slot] = change.input;
    this.scheduled.delete(tick);
    const inputs = [...this.held];
    const events = stepMatch(this.state, inputs);
    const record: HostTick = { tick, inputs, events };
    this.ticks.set(tick, record);
    this.ticks.delete(tick - TICK_REPEAT_WINDOW);
    this.options.transport.broadcast({ type: 'ticks', epoch: this.options.epoch, ticks: [record] });
    if (tick % HASH_INTERVAL_TICKS === 0) this.sendHash();
    this.options.onTick?.(this.state, events);
    return record;
  }

  private sendHash(): void {
    this.options.transport.broadcast({
      type: 'hash', epoch: this.options.epoch, tick: this.state.tick, hash: hashState(this.state),
    });
  }

  private flush(): void {
    if (this.pausedAt !== undefined) return;
    // Rotate through the window instead of rebroadcasting all of it at 30 Hz.
    // Moving repeats to the back also lets older losses heal when stepping stops.
    const batch: HostTick[] = [];
    for (const record of this.ticks.values()) {
      batch.push(record);
      if (batch.length === TICKS_PER_REPEAT) break;
    }
    for (const record of batch) {
      this.ticks.delete(record.tick);
      this.ticks.set(record.tick, record);
    }
    if (batch.length) this.options.transport.broadcast({ type: 'ticks', epoch: this.options.epoch, ticks: batch });
    this.sendHash();
  }

  dispose(): void {
    clearInterval(this.timer);
    clearTimeout(this.resumeTimer);
    this.unsubscribes.forEach((unsubscribe) => unsubscribe());
  }
}
