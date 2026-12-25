import type { PeerId } from '../net/protocol';
import type { Transport } from '../net/transport';
import type { PlayerSlot, SimEvent } from '../sim/types';
import type { InputSource, MatchInputs, TickInput } from './types';

/** Host-side phone slots. The caller owns the transport and forwards sim events. */
export class PhoneInput implements InputSource {
  private readonly held: TickInput[];
  private readonly peers = new Map<PeerId, number>();
  private readonly owners = new Map<number, PeerId>();
  private readonly unsubscribe: (() => void)[];

  constructor(
    private readonly transport: Transport,
    private slots: readonly PlayerSlot[],
    onConnectionChange?: (slot: number) => void,
  ) {
    this.held = slots.map(() => 0);
    this.unsubscribe = [
      transport.onMessage((peerId, message) => {
        if (message.type === 'controller-join') {
          const slot = message.slot;
          if (!Number.isInteger(slot) || this.slots[slot]?.binding.kind !== 'phone'
            || !this.slots[slot].active
            || (this.owners.has(slot) && this.owners.get(slot) !== peerId)
            || (this.peers.has(peerId) && this.peers.get(peerId) !== slot)) return;
          this.peers.set(peerId, slot);
          this.owners.set(slot, peerId);
          this.sendFeedback(peerId, slot, false);
          onConnectionChange?.(slot);
        } else if (message.type === 'controller-input'
          && this.peers.get(peerId) === message.slot
          && Number.isInteger(message.input) && message.input >= 0 && message.input <= 3) {
          this.held[message.slot] = message.input;
        }
      }),
      transport.onPeerLeave((peerId) => {
        const slot = this.peers.get(peerId);
        if (slot === undefined) return;
        this.held[slot] = 0;
        this.peers.delete(peerId);
        this.owners.delete(slot);
        onConnectionChange?.(slot);
      }),
    ];
  }

  read(): MatchInputs {
    return [...this.held];
  }

  isConnected(slot: number): boolean {
    return this.owners.has(slot);
  }

  /** Keep paired phones through edits and match start if their slots remain active. */
  setSlots(slots: readonly PlayerSlot[]): void {
    const previous = this.slots;
    this.slots = slots;
    for (const [slot, peerId] of this.owners) {
      if (!slots[slot]?.active || slots[slot].binding.kind !== 'phone') {
        this.held[slot] = 0;
        this.owners.delete(slot);
        this.peers.delete(peerId);
      } else if (slots[slot].color !== previous[slot].color) {
        this.sendFeedback(peerId, slot, false);
      }
    }
    this.held.length = slots.length;
    for (let slot = previous.length; slot < slots.length; slot++) this.held[slot] = 0;
  }

  feedback(events: readonly SimEvent[]): void {
    for (const event of events) {
      if (event.type !== 'death') continue;
      const peerId = this.owners.get(event.worm);
      if (peerId !== undefined) this.sendFeedback(peerId, event.worm, true);
    }
  }

  private sendFeedback(peerId: PeerId, slot: number, death: boolean): void {
    this.transport.send(peerId, {
      type: 'controller-feedback', slot, color: this.slots[slot].color, death,
    });
  }

  dispose(): void {
    this.unsubscribe.forEach((unsubscribe) => unsubscribe());
    this.peers.clear();
    this.owners.clear();
    this.held.fill(0);
  }
}
