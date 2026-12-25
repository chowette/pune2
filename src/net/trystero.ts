import { joinRoom } from 'trystero';
import type { PeerId, ProtocolMessage, RoomCode } from './protocol';
import type { Transport, Unsubscribe } from './transport';

const APP_ID = 'chowette/pune2';
/**
 * Public Nostr relays seen to forward signaling events without storing them. Others,
 * two of Trystero's defaults for this app among them, replay them to later subscribers:
 * a rejoining page keeps its peer ID, answers an offer sent to its previous visit, and
 * ignores the host's live one for 23 s. Earlier builds share ditto and minibolt.
 */
const RELAY_URLS = [
  'wss://relay.ditto.pub',
  'wss://relay.minibolt.info',
  'wss://nostr.overmind.lol',
  'wss://relay.snort.social',
];
const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

/**
 * Each relay carries its own copy of the connection offer. A copy that arrives after we
 * left is answered and blocks our next join for 23 s, so a connection younger than this
 * is closed only once slow copies have landed (R4-1).
 */
const MIN_CONNECTION_MS = 3000;
/** Delayed departures by room code; Trystero refuses to rejoin a room before it is left. */
const departures = new Map<RoomCode, Promise<void>>();

function subscribe<T>(listeners: Set<T>, listener: T): Unsubscribe {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * Direct WebRTC mesh with Trystero's public Nostr relays for discovery.
 * The action uses Trystero's reliable, ordered data channel.
 */
export class TrysteroTransport implements Transport {
  private readonly action;
  private readonly messages = new Set<(peerId: PeerId, message: ProtocolMessage) => void>();
  private readonly joins = new Set<(peerId: PeerId) => void>();
  private readonly leaves = new Set<(peerId: PeerId) => void>();
  private closed = false;
  private lastPeerJoin?: number;

  static async connect(roomCode: RoomCode): Promise<TrysteroTransport> {
    const code = roomCode.trim();
    if (!code) throw new Error('Room code is required.');
    if (!globalThis.isSecureContext || !globalThis.crypto?.subtle) {
      throw new Error('Online play requires HTTPS or localhost (a secure context).');
    }

    await departures.get(code);
    const room = joinRoom({
      appId: APP_ID,
      identity: 'none',
      relayConfig: { urls: RELAY_URLS },
      rtcConfig: { iceServers: ICE_SERVERS },
    }, code);
    try {
      // Identity is async in Trystero. Use the same ID remote peers see in
      // message and peer events, not the account ID or a second local ID.
      const { peerId } = await room.getSelf();
      return new TrysteroTransport(room, code, peerId);
    } catch (error) {
      void room.leave().catch(() => {});
      throw error;
    }
  }

  private constructor(
    private readonly room: ReturnType<typeof joinRoom>, private readonly code: RoomCode, readonly selfId: PeerId,
  ) {
    this.action = room.makeAction<string>('protocol');
    this.action.onMessage((data, { peerId }) => {
      if (this.closed || typeof data !== 'string') return;
      let message: unknown;
      try {
        message = JSON.parse(data);
      } catch {
        return;
      }
      if (!message || typeof message !== 'object' || !('type' in message) || typeof message.type !== 'string') return;
      this.messages.forEach((listener) => listener(peerId, message as ProtocolMessage));
    });
    this.room.onPeerJoin(({ peerId }) => {
      this.lastPeerJoin = performance.now();
      if (!this.closed) this.joins.forEach((listener) => listener(peerId));
    });
    this.room.onPeerLeave(({ peerId }) => {
      if (!this.closed) this.leaves.forEach((listener) => listener(peerId));
    });
    this.room.onError((error) => { if (!this.closed) console.warn('Trystero:', error.message); });
    void this.room.ready.catch((error: unknown) => { if (!this.closed) console.warn('Trystero:', error); });
  }

  broadcast(message: ProtocolMessage): void {
    if (!this.closed) this.sendAction(message);
  }

  send(peerId: PeerId, message: ProtocolMessage): void {
    if (!this.closed && peerId) this.sendAction(message, peerId);
  }

  onMessage(listener: (peerId: PeerId, message: ProtocolMessage) => void): Unsubscribe {
    return subscribe(this.messages, listener);
  }

  onPeerJoin(listener: (peerId: PeerId) => void): Unsubscribe {
    return subscribe(this.joins, listener);
  }

  onPeerLeave(listener: (peerId: PeerId) => void): Unsubscribe {
    return subscribe(this.leaves, listener);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.messages.clear();
    this.joins.clear();
    this.leaves.clear();
    const leave = () => this.room.leave().catch((error: unknown) => console.warn('Trystero:', error));
    const hold = this.lastPeerJoin === undefined ? 0 : this.lastPeerJoin + MIN_CONNECTION_MS - performance.now();
    if (hold <= 0) {
      void leave();
      return;
    }
    departures.set(this.code, new Promise((resolve) => setTimeout(resolve, hold))
      .then(leave).finally(() => departures.delete(this.code)));
  }

  private sendAction(message: ProtocolMessage, target?: PeerId): void {
    void this.action.send(JSON.stringify(message), target ? { target } : undefined)
      .catch((error: unknown) => { if (!this.closed) console.warn('Trystero send:', error); });
  }
}
