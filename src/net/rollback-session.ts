import { hashState, stepMatch } from '../sim';
import { createRollbackBuffer } from '../sim/rollback';
import type { RollbackBuffer, SimEvent, SimState, TickInput } from '../sim/types';
import { GUEST_RESUME_GRACE_MS, RESUME_COUNTDOWN_MS, TICK_REPEAT_WINDOW } from './host-session';
import { readMatchEpoch } from './protocol';
import type { InputChange, MatchMessage, PeerId, ProtocolMessage } from './protocol';
import { INPUT_DELAY_TICKS } from './rollback-types';
import type {
  ConfirmedTick, RollbackSession as Session, RollbackSessionOptions, RollbackUpdate,
} from './rollback-types';
import type { Unsubscribe } from './transport';

const SEND_INTERVAL_MS = 1000 / 30;
const DROP_REPEAT_MS = 500;
const HASH_INTERVAL_TICKS = 60;
const HASH_HISTORY = 4;
export const ROLLBACK_CAPACITY = 60;

type Message<T extends MatchMessage['type']> = Extract<MatchMessage, { type: T }>;
type PeerDrop = Message<'peer-drop'>;

interface Sender {
  readonly slots: number[];
  through: number;
  /** Highest advertised watermark not necessarily covered by received changes. */
  observed: number;
  leaveTick?: number;
}

interface Frame {
  readonly record: ConfirmedTick;
  readonly hash?: string;
}

function tickNumber(tick: number): boolean {
  return Number.isSafeInteger(tick) && tick >= 0;
}

/** First index with a change at or after tick. */
function lowerBound(changes: readonly InputChange[], tick: number): number {
  let left = 0;
  let right = changes.length;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    if (changes[middle].tick < tick) left = middle + 1;
    else right = middle;
  }
  return left;
}

export class RollbackSession implements Session {
  private current: SimState;
  private buffer: RollbackBuffer;
  private readonly senders = new Map<PeerId, Sender>();
  private readonly owners = new Map<number, PeerId>();
  /** Ordered per slot. The local sender retains its whole history for resends. */
  private readonly histories: InputChange[][];
  private baseTick: number;
  private baseInputs: TickInput[];
  private readonly frames = new Map<number, Frame>();
  private readonly hashes = new Map<number, string>();
  private readonly hostHashes = new Map<number, string>();
  private lastHash?: Message<'hash'>;
  private comparedHashTick = 0;
  private delivered: number;
  private lastSend: number;
  private dirtyTick?: number;
  private snapshotMin?: number;
  private pendingSnapshot?: Message<'snapshot'>;
  private snapshotCache?: { tick: number; snapshot: string };
  private readonly drops: PeerDrop[] = [];
  private dropTimer?: ReturnType<typeof setInterval>;
  private pauseId = 0;
  private pausedAt?: number;
  private pauseNames: readonly string[] = [];
  private resumeAt?: number;
  private resumeTimer?: ReturnType<typeof setTimeout>;
  private readonly timer: ReturnType<typeof setInterval>;
  private readonly unsubscribes: Unsubscribe[];
  private stopped = false;

  constructor(private readonly options: RollbackSessionOptions) {
    this.current = options.state;
    // Keep confirmed history for guest recovery in addition to the predicted tail.
    const capacity = this.isHost ? 2 * ROLLBACK_CAPACITY + INPUT_DELAY_TICKS : ROLLBACK_CAPACITY;
    this.buffer = createRollbackBuffer(this.current, capacity);
    this.baseTick = this.delivered = this.lastSend = this.current.tick;
    this.baseInputs = this.snapshotInputs(this.current);
    this.histories = this.baseInputs.map(() => []);
    for (const { peerId, slot } of options.slots) {
      this.owners.set(slot, peerId);
      let sender = this.senders.get(peerId);
      if (!sender) {
        sender = { slots: [], through: this.baseTick, observed: this.baseTick };
        this.senders.set(peerId, sender);
      }
      sender.slots.push(slot);
    }
    this.unsubscribes = [
      options.transport.onMessage((peer, message) => this.receive(peer, message)),
      options.transport.onPeerLeave((peer) => {
        if (peer === options.hostId) {
          this.dispose();
          options.onHostLeave?.();
        } else if (this.isHost) this.drop(peer);
      }),
    ];
    this.timer = setInterval(() => this.flush(), SEND_INTERVAL_MS);
    if (!this.isHost && !this.local) this.requestSnapshot(this.current.tick);
  }

  get state(): SimState { return this.current; }
  private get self(): PeerId { return this.options.transport.selfId; }
  private get isHost(): boolean { return this.self === this.options.hostId; }
  private get local(): Sender | undefined { return this.senders.get(this.self); }
  private get epoch(): number { return this.options.epoch; }

  setInput(slot: number, input: TickInput): void {
    if (this.owners.get(slot) !== this.self || this.local?.leaveTick !== undefined) {
      throw new Error('Slot is not locally owned.');
    }
    if (this.stopped || !this.local) return;
    // A rollback or snapshot cannot make an advertised input mutable again.
    const tick = Math.max(this.current.tick + INPUT_DELAY_TICKS, this.local.through + 1);
    const history = this.histories[slot];
    const last = history.at(-1);
    if (last && last.tick >= tick) {
      if (last.input === input) return;
      history.pop(); // coalesce changes before this slot's pending input is finalized
      if (this.inputAt(slot, last.tick) !== input) history.push({ tick: last.tick, slot, input });
    } else if (this.inputAt(slot, tick) !== input) history.push({ tick, slot, input });
  }

  private snapshotInputs(state: SimState): TickInput[] {
    const inputs: TickInput[] = state.config.slots.map(() => 0);
    for (const worm of state.worms) inputs[worm.slot] = worm.prevInput as TickInput;
    return inputs;
  }

  private inputAt(slot: number, tick: number): TickInput {
    const sender = this.senders.get(this.owners.get(slot) ?? '');
    if (sender?.leaveTick !== undefined && tick > sender.leaveTick) return 0;
    const history = this.histories[slot];
    const last = history[lowerBound(history, tick + 1) - 1];
    return last && last.tick > this.baseTick ? last.input : this.baseInputs[slot];
  }

  private changesFor(slots: readonly number[], first: number, through: number): InputChange[] {
    return slots.flatMap((slot) => {
      const history = this.histories[slot];
      return history.slice(lowerBound(history, first), lowerBound(history, through + 1));
    }).sort((a, b) => a.tick - b.tick || a.slot - b.slot);
  }

  private flush(): void {
    if (this.stopped) return;
    const local = this.local;
    if (local && local.leaveTick === undefined) {
      const throughTick = local.through;
      // Include the repeat window AND every newly finalized change, even if
      // several simulation frames ran without a network timer callback.
      const first = Math.min(this.lastSend + 1, throughTick - TICK_REPEAT_WINDOW + 1);
      this.options.transport.broadcast({
        type: 'input', epoch: this.epoch, throughTick, changes: this.changesFor(local.slots, first, throughTick),
      });
      this.lastSend = throughTick;
    }
    if (this.isHost) {
      for (const [peer, sender] of this.senders) {
        if (sender.leaveTick === undefined && sender.observed > sender.through) {
          this.options.transport.send(peer, { type: 'resend-request', epoch: this.epoch, tick: sender.through + 1 });
        }
      }
      if (this.lastHash) this.options.transport.broadcast(this.lastHash);
      this.sendPauseState((message) => this.options.transport.broadcast(message));
    } else if (this.snapshotMin !== undefined) this.sendSnapshotRequest();
  }

  private resend(first: number): void {
    const sender = this.local;
    if (!sender || sender.leaveTick !== undefined || !tickNumber(first) || first === 0) return;
    // Normal input packets cover at least one repeat window. Reply in
    // contiguous windows so the host can validate coverage the same way
    // as regular input, even if a reply goes missing.
    for (let start = first; start <= sender.through; start += TICK_REPEAT_WINDOW) {
      const throughTick = Math.min(sender.through, start + TICK_REPEAT_WINDOW - 1);
      this.options.transport.send(this.options.hostId, {
        type: 'input', epoch: this.epoch, throughTick,
        changes: this.changesFor(sender.slots, throughTick - TICK_REPEAT_WINDOW + 1, throughTick),
      });
    }
  }

  private validChange(change: InputChange, peer?: PeerId): boolean {
    return !!change && typeof change === 'object' && this.owners.has(change.slot)
      && (peer === undefined || this.owners.get(change.slot) === peer)
      && tickNumber(change.tick) && change.tick > 0
      && Number.isInteger(change.input) && change.input >= 0 && change.input <= 3;
  }

  private receiveInput(peer: PeerId, { throughTick, changes }: Message<'input'>): void {
    const sender = this.senders.get(peer);
    if (!sender || peer === this.self || sender.leaveTick !== undefined || throughTick === undefined
      || !tickNumber(throughTick) || throughTick <= sender.through || !Array.isArray(changes)) return;
    sender.observed = Math.max(sender.observed, throughTick);
    if (throughTick - sender.through > TICK_REPEAT_WINDOW) {
      // Do not consume the unproven suffix: the missing prefix can contain
      // a press or release older than the repeat window.
      if (!this.isHost && this.snapshotMin === undefined) this.requestSnapshot(this.delivered);
      return;
    }
    const latest = new Map<number, number>();
    for (const change of changes) {
      if (!this.validChange(change, peer) || change.tick > throughTick
        || change.tick <= (latest.get(change.slot) ?? sender.through)) continue;
      latest.set(change.slot, change.tick);
      this.recordChange(change);
    }
    sender.through = throughTick;
  }

  private recordChange(change: InputChange): void {
    const history = this.histories[change.slot];
    const index = lowerBound(history, change.tick);
    if (history[index]?.tick === change.tick) history[index] = change;
    else history.splice(index, 0, change);
    if (change.tick <= this.current.tick
      && this.frames.get(change.tick)?.record.inputs[change.slot] !== change.input) {
      this.dirtyTick = Math.min(this.dirtyTick ?? change.tick, change.tick);
    }
  }

  private drop(peer: PeerId): void {
    const sender = this.senders.get(peer);
    if (!sender || sender.leaveTick !== undefined || peer === this.self) return;
    const leaveTick = sender.through;
    const message: PeerDrop = {
      type: 'peer-drop', epoch: this.epoch, peerId: peer, leaveTick,
      changes: this.changesFor(sender.slots, 1, leaveTick),
    };
    this.applyDrop(message);
    this.drops.push(message);
    this.dropTimer ??= setInterval(() => {
      for (const drop of this.drops) this.options.transport.broadcast(drop);
    }, DROP_REPEAT_MS);
    this.options.transport.broadcast(message);
  }

  private applyDrop({ peerId, leaveTick, changes }: PeerDrop): void {
    const sender = this.senders.get(peerId);
    if (!sender || peerId === this.options.hostId || sender.leaveTick !== undefined
      || !tickNumber(leaveTick) || !Array.isArray(changes)) return;
    sender.leaveTick = leaveTick;
    for (const slot of sender.slots) this.histories[slot] = [];
    for (const change of changes) {
      if (this.validChange(change, peerId) && change.tick <= leaveTick) {
        const history = this.histories[change.slot];
        if ((history.at(-1)?.tick ?? 0) < change.tick) history.push(change);
      }
    }
    if (leaveTick < this.delivered) {
      this.requestSnapshot(this.delivered);
      return;
    }
    for (let tick = this.delivered + 1; tick <= this.current.tick; tick++) {
      const inputs = this.frames.get(tick)?.record.inputs;
      if (sender.slots.some((slot) => inputs?.[slot] !== this.inputAt(slot, tick))) {
        this.dirtyTick = Math.min(this.dirtyTick ?? tick, tick);
        break;
      }
    }
  }

  private requestSnapshot(minimum: number): void {
    if (this.isHost) return;
    const tick = Math.max(this.delivered, minimum);
    if (this.snapshotMin !== undefined && tick <= this.snapshotMin) return;
    this.snapshotMin = tick;
    this.sendSnapshotRequest();
  }

  private sendSnapshotRequest(): void {
    this.options.transport.send(this.options.hostId, {
      type: 'snapshot-request', epoch: this.epoch, tick: this.snapshotMin!,
    });
  }

  private sendSnapshot(peer: PeerId, minimum: number): void {
    if (!tickNumber(minimum) || minimum > this.delivered) return;
    // A slot owner's tick is what it has delivered, 0 included, so answer there
    // while retained. Observers asking 0 have nothing and take the latest.
    const fromMinimum = minimum >= this.buffer.oldestTick && (minimum > 0 || this.senders.has(peer));
    const tick = fromMinimum ? minimum : this.delivered;
    if (this.snapshotCache?.tick !== tick) {
      const frontier = this.current.tick;
      if (frontier > tick) this.buffer.restore(this.current, tick);
      this.snapshotCache = { tick, snapshot: this.options.codec.encode(this.current) };
      // Reconstruct exactly the visible frontier, even if corrections were
      // queued since the last poll. poll() owns rollback notifications.
      while (this.current.tick < frontier) {
        const next = this.current.tick + 1;
        const inputs = next <= this.delivered
          ? this.histories.map((_, slot) => this.inputAt(slot, next))
          : this.frames.get(next)!.record.inputs;
        this.replay(inputs);
      }
    }
    if (this.pausedAt !== undefined) {
      this.sendPauseState((message) => this.options.transport.send(peer, message));
    }
    const dropped = [...this.senders].flatMap(([peerId, { leaveTick }]) =>
      leaveTick === undefined ? [] : [{ peerId, leaveTick }]);
    const changes = [...this.senders.values()].flatMap((sender) =>
      this.changesFor(sender.slots, tick + 1, sender.leaveTick ?? sender.through));
    const throughTicks = [...this.senders].map(([peerId, { through }]) => ({ peerId, throughTick: through }));
    this.options.transport.send(peer, {
      type: 'snapshot', epoch: this.epoch, tick, snapshot: this.snapshotCache.snapshot, dropped, changes, throughTicks,
    });
  }

  private restoreSnapshot(): number | undefined {
    const message = this.pendingSnapshot;
    this.pendingSnapshot = undefined;
    if (!message || this.snapshotMin === undefined || message.tick < this.snapshotMin) return undefined;
    let state: SimState;
    try {
      state = this.options.codec.decode(message.snapshot);
      if (state.tick !== message.tick) return undefined;
    } catch {
      return undefined;
    }
    const frontier = this.current.tick;
    this.current = state;
    this.buffer = createRollbackBuffer(state, this.buffer.capacity);
    this.baseTick = this.delivered = state.tick;
    this.baseInputs = this.snapshotInputs(state);
    this.frames.clear();
    this.dirtyTick = undefined;
    this.snapshotMin = undefined;
    this.hashes.clear();
    this.comparedHashTick = state.tick;
    for (const tick of this.hostHashes.keys()) if (tick <= state.tick) this.hostHashes.delete(tick);
    if (Array.isArray(message.dropped)) {
      for (const drop of message.dropped) {
        const sender = drop && this.senders.get(drop.peerId);
        if (sender && drop.peerId !== this.options.hostId && tickNumber(drop.leaveTick)) sender.leaveTick = drop.leaveTick;
      }
    }
    for (const [peer, sender] of this.senders) {
      sender.through = Math.max(sender.through, state.tick);
      for (const slot of sender.slots) {
        if (sender.leaveTick !== undefined) this.histories[slot] = [];
        else if (peer !== this.self) {
          const history = this.histories[slot];
          this.histories[slot] = history.slice(lowerBound(history, state.tick + 1));
        }
      }
      if (Array.isArray(message.throughTicks)) {
        for (const mark of message.throughTicks) {
          const sender = mark && this.senders.get(mark.peerId);
          if (sender && mark.peerId !== this.self && tickNumber(mark.throughTick)) {
            sender.through = Math.max(sender.through, mark.throughTick);
          }
        }
      }
    }
    if (Array.isArray(message.changes)) {
      for (const change of message.changes) {
        if (this.validChange(change) && change.tick > state.tick && this.owners.get(change.slot) !== this.self) {
          this.recordChange(change);
        }
      }
    }
    this.options.onSnapshot?.(state);
    while (state.tick < frontier && this.canStep()) this.simulate();
    return message.tick;
  }

  private receiveHash({ tick, hash }: Message<'hash'>): void {
    if (!tickNumber(tick) || tick <= this.comparedHashTick || tick % HASH_INTERVAL_TICKS !== 0
      || typeof hash !== 'string' || (tick <= this.delivered && !this.hashes.has(tick))) return;
    this.hostHashes.set(tick, hash);
    if (tick <= this.delivered) this.compareHash(tick, this.hashes.get(tick)!);
  }

  private compareHash(tick: number, actual: string): void {
    const expected = this.hostHashes.get(tick);
    if (expected === undefined) return;
    this.hostHashes.delete(tick);
    this.comparedHashTick = Math.max(this.comparedHashTick, tick);
    if (expected !== actual) this.requestSnapshot(tick);
  }

  /** poll/step reconcile already simulated ticks even while paused. */
  poll(): RollbackUpdate { return this.advance(false); }
  step(): RollbackUpdate { return this.advance(true); }

  private advance(step: boolean): RollbackUpdate {
    if (this.stopped) return { confirmed: [] };
    let rollbackTick = this.restoreSnapshot();
    const confirmed: ConfirmedTick[] = [];
    if (this.snapshotMin === undefined && this.dirtyTick !== undefined) {
      const frontier = this.current.tick;
      rollbackTick = this.dirtyTick - 1;
      this.dirtyTick = undefined;
      this.buffer.restore(this.current, rollbackTick);
      for (let tick = rollbackTick + 1; tick <= frontier; tick++) this.frames.delete(tick);
      while (this.current.tick < frontier && this.canStep()) this.simulate();
    }
    this.confirm(confirmed);
    if (step && this.pausedAt === undefined && this.canStep()) {
      this.simulate();
      this.confirm(confirmed);
    }
    return rollbackTick === undefined ? { confirmed } : { confirmed, rollbackTick };
  }

  private canStep(): boolean {
    return this.snapshotMin === undefined && this.current.phase !== 'match-end'
      && this.current.tick - this.delivered < ROLLBACK_CAPACITY;
  }

  private replay(inputs: ConfirmedTick['inputs']): readonly SimEvent[] {
    const events = stepMatch(this.current, inputs);
    this.buffer.save(this.current);
    return events;
  }

  private simulate(): void {
    const tick = this.current.tick + 1;
    const inputs = this.histories.map((_, slot) => this.inputAt(slot, tick));
    const events = this.replay(inputs);
    this.frames.set(tick, {
      record: { tick, round: this.current.round, inputs, events },
      hash: tick % HASH_INTERVAL_TICKS === 0 ? hashState(this.current) : undefined,
    });
    const local = this.local;
    if (local && local.leaveTick === undefined) {
      local.through = Math.max(local.through, tick + INPUT_DELAY_TICKS - 1);
    }
  }

  private confirm(confirmed: ConfirmedTick[]): void {
    let through = this.current.tick;
    for (const sender of this.senders.values()) {
      if (sender.leaveTick === undefined) through = Math.min(through, sender.through);
    }
    while (this.snapshotMin === undefined && this.delivered < through) {
      const tick = this.delivered + 1;
      const frame = this.frames.get(tick)!;
      if (frame.hash !== undefined) {
        if (this.isHost) {
          this.lastHash = { type: 'hash', epoch: this.epoch, tick, hash: frame.hash };
          this.options.transport.broadcast(this.lastHash);
        } else {
          this.compareHash(tick, frame.hash);
          if (this.snapshotMin !== undefined) return;
          this.hashes.set(tick, frame.hash);
          if (this.hashes.size > HASH_HISTORY) this.hashes.delete(this.hashes.keys().next().value!);
        }
      }
      this.delivered = tick;
      this.frames.delete(tick);
      confirmed.push(frame.record);
    }
  }

  private receive(peer: PeerId, message: ProtocolMessage): void {
    if (this.stopped || readMatchEpoch(message) !== this.epoch) return;
    if (message.type === 'input') this.receiveInput(peer, message);
    else if (this.isHost) {
      if (message.type === 'match-quit') this.drop(peer);
      else if (message.type === 'snapshot-request') this.sendSnapshot(peer, message.tick);
      else if (message.type === 'resume-request' && message.pauseId === this.pauseId
        && this.senders.has(peer) && this.senders.get(peer)?.leaveTick === undefined && this.pausedAt !== undefined
        && performance.now() - this.pausedAt >= GUEST_RESUME_GRACE_MS) this.resume();
    } else if (peer === this.options.hostId) {
      if (message.type === 'resend-request') this.resend(message.tick);
      else if (message.type === 'peer-drop') this.applyDrop(message);
      else if (message.type === 'hash') this.receiveHash(message);
      else if (message.type === 'abort') this.dispose(); // the lobby handles returning to the room
      else if (message.type === 'snapshot' && this.snapshotMin !== undefined && tickNumber(message.tick)
        && message.tick >= Math.max(this.snapshotMin, this.pendingSnapshot?.tick ?? 0)) this.pendingSnapshot = message;
      else if (message.type === 'pause' && Number.isSafeInteger(message.pauseId) && message.pauseId > this.pauseId
        && Array.isArray(message.names) && message.names.every((name) => typeof name === 'string')) {
        this.beginPause(message.pauseId, message.names);
      } else if (message.type === 'resume' && message.pauseId === this.pauseId && this.pausedAt !== undefined
        && Number.isFinite(message.countdownMs) && message.countdownMs > 0 && message.countdownMs <= RESUME_COUNTDOWN_MS) {
        this.beginResume(message.countdownMs);
      }
    }
  }

  pause(names: readonly string[]): void {
    if (!this.isHost || this.stopped || this.pausedAt !== undefined) return;
    this.beginPause(this.pauseId + 1, names);
    this.options.transport.broadcast({ type: 'pause', epoch: this.epoch, pauseId: this.pauseId, names });
  }

  private sendPauseState(send: (message: Message<'pause'> | Message<'resume'>) => void): void {
    if (this.pauseId === 0) return;
    if (this.pausedAt !== undefined) {
      send({ type: 'pause', epoch: this.epoch, pauseId: this.pauseId, names: this.pauseNames });
    }
    if (this.resumeAt !== undefined || this.pausedAt === undefined) {
      // A guest still paused after the countdown can continue immediately.
      const countdownMs = this.resumeAt === undefined ? 1 : Math.max(1, Math.ceil(this.resumeAt - performance.now()));
      send({ type: 'resume', epoch: this.epoch, pauseId: this.pauseId, countdownMs });
    }
  }

  private beginPause(id: number, names: readonly string[]): void {
    clearTimeout(this.resumeTimer);
    this.resumeTimer = undefined;
    this.resumeAt = undefined;
    this.pauseId = id;
    this.pausedAt = performance.now();
    this.pauseNames = [...names];
    this.options.onPause?.(names);
  }

  resume(): void {
    if (!this.isHost || this.stopped || this.pausedAt === undefined || this.resumeTimer !== undefined) return;
    this.options.transport.broadcast({
      type: 'resume', epoch: this.epoch, pauseId: this.pauseId, countdownMs: RESUME_COUNTDOWN_MS,
    });
    this.beginResume(RESUME_COUNTDOWN_MS);
  }

  private beginResume(countdownMs: number): void {
    if (this.resumeTimer !== undefined) return;
    this.resumeAt = performance.now() + countdownMs;
    this.resumeTimer = setTimeout(() => {
      this.resumeTimer = undefined;
      this.resumeAt = undefined;
      this.pausedAt = undefined;
      this.options.onContinue?.();
    }, countdownMs);
    this.options.onResume?.(countdownMs);
  }

  requestResume(): void {
    if (this.stopped || this.pausedAt === undefined) return;
    if (this.isHost) this.resume();
    else if (this.local && this.local.leaveTick === undefined) {
      this.options.transport.send(this.options.hostId, {
        type: 'resume-request', epoch: this.epoch, pauseId: this.pauseId,
      });
    }
  }

  quit(): void {
    if (this.stopped) return;
    if (this.isHost) this.options.transport.broadcast({ type: 'abort', epoch: this.epoch });
    else {
      const message: Message<'match-quit'> = { type: 'match-quit', epoch: this.epoch };
      const sendQuit = () => this.options.transport.send(this.options.hostId, message);
      sendQuit();
      // The lobby transport stays open. These bounded retries outlive the session.
      setTimeout(sendQuit, 100);
      setTimeout(sendQuit, 200);
    }
    this.dispose();
  }

  dispose(): void {
    if (this.stopped) return;
    this.stopped = true;
    clearInterval(this.timer);
    clearInterval(this.dropTimer);
    clearTimeout(this.resumeTimer);
    this.unsubscribes.forEach((unsubscribe) => unsubscribe());
  }
}
