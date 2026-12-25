import type { PeerId, ProtocolMessage } from './protocol';

export type Unsubscribe = () => void;

/** Messages exclude the sender; peer events are reliable even on lossy links. */
export interface Transport {
  /** Local room peer ID, stable for this transport's lifetime and used on the wire. */
  readonly selfId: PeerId;
  broadcast(message: ProtocolMessage): void;
  send(peerId: PeerId, message: ProtocolMessage): void;
  onMessage(listener: (peerId: PeerId, message: ProtocolMessage) => void): Unsubscribe;
  onPeerJoin(listener: (peerId: PeerId) => void): Unsubscribe;
  onPeerLeave(listener: (peerId: PeerId) => void): Unsubscribe;
  close(): void;
}
