import { hashState, stepMatch } from '../sim';
import type { SimEvent, SimState, TickInput } from '../sim/types';
import { RESUME_COUNTDOWN_MS, TICK_REPEAT_WINDOW } from './host-session';
import { readMatchEpoch } from './protocol';
import type { HostTick, InputChange, MatchEpoch, PeerId, SlotAssignment, SnapshotCodec } from './protocol';
import type { Transport, Unsubscribe } from './transport';

const SEND_INTERVAL_MS = 1000 / 30;
const CHANGE_HISTORY = 120;
const STATE_HISTORY = 240;

export interface ClientSessionOptions {
  readonly epoch: MatchEpoch;
  readonly transport: Transport;
  readonly codec: SnapshotCodec;
  readonly state: SimState;
  readonly hostId: PeerId;
  readonly slots: readonly SlotAssignment[];
  readonly onTick?: (state: SimState, events: readonly SimEvent[]) => void;
  readonly onSnapshot?: (state: SimState) => void;
  readonly onHostLeave?: () => void;
  readonly onPause?: (names: readonly string[]) => void;
  readonly onResume?: (countdownMs: number) => void;
}

/** Clients never advance speculatively: only ordered host ticks drive the sim. */
export class ClientSession {
  private current: SimState;
  private readonly owned = new Set<number>();
  private readonly inputs = new Map<number, TickInput>();
  private readonly lastChange = new Map<number, number>();
  private changes: InputChange[] = [];
  private readonly pending = new Map<number, HostTick>();
  private readonly hashes = new Map<number, string>();
  private readonly hostHashes = new Map<number, string>();
  private readonly unsubscribes: Unsubscribe[];
  private readonly timer: ReturnType<typeof setInterval>;
  private recovering = false;
  private hostLeft = false;
  private pauseId = 0;
  private paused = false;

  constructor(private readonly options: ClientSessionOptions) {
    this.current = options.state;
    for (const assignment of options.slots) {
      if (assignment.peerId === options.transport.selfId) this.owned.add(assignment.slot);
    }
    this.hashes.set(this.current.tick, hashState(this.current));
    this.unsubscribes = [
      options.transport.onMessage((peer, message) => {
        if (peer !== options.hostId || this.hostLeft || readMatchEpoch(message) !== options.epoch) return;
        if (message.type === 'ticks') this.receiveTicks(message.ticks);
        else if (message.type === 'hash') this.receiveHash(message.tick, message.hash);
        else if (message.type === 'snapshot') this.receiveSnapshot(message.tick, message.snapshot);
        else if (message.type === 'pause' && Number.isSafeInteger(message.pauseId)
          && message.pauseId > this.pauseId && Array.isArray(message.names)
          && message.names.every((name) => typeof name === 'string')) {
          this.pauseId = message.pauseId;
          this.paused = true;
          options.onPause?.(message.names);
        } else if (message.type === 'resume' && this.paused && message.pauseId === this.pauseId
          && Number.isFinite(message.countdownMs) && message.countdownMs > 0
          && message.countdownMs <= RESUME_COUNTDOWN_MS) {
          this.paused = false;
          options.onResume?.(message.countdownMs);
        }
      }),
      options.transport.onPeerLeave((peer) => {
        if (peer === options.hostId && !this.hostLeft) {
          this.hostLeft = true;
          options.onHostLeave?.();
        }
      }),
    ];
    this.timer = setInterval(() => this.flush(), SEND_INTERVAL_MS);
    // A zero-slot client may have joined an already-running match. Start
    // recovery immediately, including when the host is paused at tick zero.
    if (this.owned.size === 0) this.requestSnapshot();
  }

  get state(): SimState { return this.current; }

  requestResume(): void {
    if (!this.paused || this.hostLeft || this.owned.size === 0) return;
    this.options.transport.send(this.options.hostId, {
      type: 'resume-request', epoch: this.options.epoch, pauseId: this.pauseId,
    });
  }

  /** Global slot indices follow the lobby slot map. */
  setInput(slot: number, input: TickInput): void {
    if (!this.owned.has(slot)) throw new Error('Slot is not client-owned.');
    if ((this.inputs.get(slot) ?? 0) === input) return;
    this.inputs.set(slot, input);
    // Multiple changes between host ticks still need distinct sequence numbers.
    const tick = Math.max(this.current.tick + 1, (this.lastChange.get(slot) ?? -1) + 1);
    this.lastChange.set(slot, tick);
    this.changes.push({ tick, slot, input });
    if (this.changes.length > CHANGE_HISTORY) this.changes.shift();
    this.sendInputs();
  }

  private sendInputs(): void {
    if (this.hostLeft || !this.changes.length) return;
    const oldest = this.current.tick - TICK_REPEAT_WINDOW;
    this.changes = this.changes.filter((change) => change.tick >= oldest);
    if (this.changes.length) {
      this.options.transport.send(this.options.hostId, {
        type: 'input', epoch: this.options.epoch, changes: this.changes,
      });
    }
  }

  private flush(): void {
    this.sendInputs();
    if (this.recovering && !this.hostLeft) {
      this.options.transport.send(this.options.hostId, {
        type: 'snapshot-request', epoch: this.options.epoch, tick: this.current.tick,
      });
    }
  }

  private receiveTicks(ticks: readonly HostTick[]): void {
    for (const tick of ticks) {
      if (tick.tick > this.current.tick) this.pending.set(tick.tick, tick);
    }
    this.advance();
  }

  private advance(): void {
    while (!this.recovering) {
      const tick = this.pending.get(this.current.tick + 1);
      if (!tick) break;
      this.pending.delete(tick.tick);
      stepMatch(this.current, tick.inputs);
      this.hashes.set(this.current.tick, hashState(this.current));
      while (this.hashes.size > STATE_HISTORY) this.hashes.delete(this.hashes.keys().next().value!);
      this.options.onTick?.(this.current, tick.events);
      this.compareHash(tick.tick);
    }
  }

  private receiveHash(tick: number, hash: string): void {
    this.hostHashes.set(tick, hash);
    while (this.hostHashes.size > STATE_HISTORY) this.hostHashes.delete(this.hostHashes.keys().next().value!);
    this.compareHash(tick);
    // The next needed tick must still be inside the host's repeat window.
    if (tick - this.current.tick > TICK_REPEAT_WINDOW) this.requestSnapshot();
  }

  private compareHash(tick: number): void {
    const expected = this.hostHashes.get(tick);
    const actual = this.hashes.get(tick);
    if (expected !== undefined && actual !== undefined) {
      this.hostHashes.delete(tick);
      if (actual !== expected) this.requestSnapshot();
    }
  }

  private requestSnapshot(): void {
    if (this.recovering || this.hostLeft) return;
    this.recovering = true;
    this.flush();
  }

  private receiveSnapshot(tick: number, snapshot: string): void {
    if (!this.recovering || tick < this.current.tick) return;
    const restored = this.options.codec.decode(snapshot);
    if (restored.tick !== tick) return;
    this.current = restored;
    this.recovering = false;
    this.hashes.clear();
    this.hashes.set(tick, hashState(restored));
    for (const key of this.pending.keys()) if (key <= tick) this.pending.delete(key);
    for (const key of this.hostHashes.keys()) if (key < tick) this.hostHashes.delete(key);
    this.options.onSnapshot?.(this.current);
    this.compareHash(tick);
    this.advance();
  }

  dispose(): void {
    clearInterval(this.timer);
    this.unsubscribes.forEach((unsubscribe) => unsubscribe());
  }
}
