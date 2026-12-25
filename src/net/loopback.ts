import type { PeerId, ProtocolMessage } from './protocol';
import type { Transport, Unsubscribe } from './transport';

export interface LoopbackOptions {
  /** One-way message latency in milliseconds. */
  readonly latencyMs?: number;
  /** Independent probability of dropping each message, between 0 and 1. */
  readonly loss?: number;
  /** Inject for reproducible loss in tests. */
  readonly random?: () => number;
}

interface Peer {
  readonly messages: Set<(peerId: PeerId, message: ProtocolMessage) => void>;
  readonly joins: Set<(peerId: PeerId) => void>;
  readonly leaves: Set<(peerId: PeerId) => void>;
}

function subscribe<T>(listeners: Set<T>, listener: T): Unsubscribe {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** In-memory room; existing peers learn of joins immediately, newcomers on a microtask. */
export function createLoopbackNetwork(options: LoopbackOptions = {}): { connect(peerId: PeerId): Transport } {
  const { latencyMs = 0, loss = 0, random = Math.random } = options;
  if (!Number.isFinite(latencyMs) || latencyMs < 0 || !Number.isFinite(loss) || loss < 0 || loss > 1) {
    throw new Error('Invalid loopback latency or loss.');
  }
  const peers = new Map<PeerId, Peer>();
  return {
    connect(peerId) {
      if (!peerId || peers.has(peerId)) throw new Error('Peer ID must be unique and nonempty.');
      const peer: Peer = { messages: new Set(), joins: new Set(), leaves: new Set() };
      const existing = [...peers.entries()];
      peers.set(peerId, peer);
      for (const [otherId, other] of peers) {
        if (otherId !== peerId) other.joins.forEach((listener) => listener(peerId));
      }
      queueMicrotask(() => {
        if (peers.get(peerId) !== peer) return;
        for (const [otherId, other] of existing) {
          if (peers.get(otherId) === other) peer.joins.forEach((listener) => listener(otherId));
        }
      });
      function deliver(targetId: PeerId, message: ProtocolMessage): void {
        const target = peers.get(targetId);
        if (!target || targetId === peerId || peers.get(peerId) !== peer || random() < loss) return;
        // Simulate wire serialization and prevent callers mutating queued payloads.
        const copy = JSON.parse(JSON.stringify(message)) as ProtocolMessage;
        setTimeout(() => {
          if (peers.get(targetId) === target && peers.get(peerId) === peer) {
            target.messages.forEach((listener) => listener(peerId, copy));
          }
        }, latencyMs);
      }
      return {
        selfId: peerId,
        broadcast(message) {
          for (const id of peers.keys()) deliver(id, message);
        },
        send: deliver,
        onMessage: (listener) => subscribe(peer.messages, listener),
        onPeerJoin: (listener) => subscribe(peer.joins, listener),
        onPeerLeave: (listener) => subscribe(peer.leaves, listener),
        close() {
          if (peers.get(peerId) !== peer) return;
          peers.delete(peerId);
          peers.forEach((other) => other.leaves.forEach((listener) => listener(peerId)));
          peer.messages.clear();
          peer.joins.clear();
          peer.leaves.clear();
        },
      };
    },
  };
}
