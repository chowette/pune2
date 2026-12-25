import { parseControllerUrl } from '../src/net/protocol';
import { t } from '../src/i18n';
import type { ControllerActions, PeerId } from '../src/net/protocol';
import type { Transport } from '../src/net/transport';

type Input = Parameters<ControllerActions['setInput']>[0];

export interface PhoneController {
  readonly room: string;
  readonly slot: number;
  dispose(): void;
}

/**
 * Mount the page with an already-created room transport. The caller creates
 * the transport for the room in the URL and owns its lifetime.
 */
export function mountController(root: HTMLElement, url: string | URL, transport: Transport): PhoneController | null {
  const status = root.querySelector<HTMLElement>('.controller-status');
  if (!status) throw new Error('Controller status element is missing.');
  const address = parseControllerUrl(url);
  if (!address) {
    status.textContent = t('invalidControllerLink');
    return null;
  }
  const { room, slot } = address;
  const pointers = new Map<number, Input>();
  const view = root.ownerDocument.defaultView;
  let input: Input = 0;
  let host: PeerId | null = null;
  let flashTimer: ReturnType<typeof setTimeout> | undefined;

  function flash(): void {
    root.classList.add('flash');
    if (flashTimer !== undefined) clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      root.classList.remove('flash');
      flashTimer = undefined;
    }, 140);
  }

  function updateInput(): void {
    let bits = 0;
    pointers.forEach((side) => { bits |= side; });
    const next = bits as Input;
    if (next === input) return;
    input = next;
    root.classList.toggle('left-active', (input & 1) !== 0);
    root.classList.toggle('right-active', (input & 2) !== 0);
    transport.broadcast({ type: 'controller-input', slot, input });
  }

  function sideAt(x: number): Input {
    const rect = root.getBoundingClientRect();
    if (x < rect.left + rect.width * 0.4) return 1;
    if (x > rect.left + rect.width * 0.6) return 2;
    return 0;
  }

  function down(event: PointerEvent): void {
    event.preventDefault();
    pointers.set(event.pointerId, sideAt(event.clientX));
    root.setPointerCapture(event.pointerId);
    updateInput();
  }

  function move(event: PointerEvent): void {
    if (!pointers.has(event.pointerId)) return;
    event.preventDefault();
    pointers.set(event.pointerId, sideAt(event.clientX));
    updateInput();
  }

  function up(event: PointerEvent): void {
    if (pointers.delete(event.pointerId)) updateInput();
  }

  function release(): void {
    pointers.clear();
    updateInput();
  }

  const unlistenMessage = transport.onMessage((peerId, message) => {
    if (message.type !== 'controller-feedback' || message.slot !== slot) return;
    host = peerId;
    status.textContent = t('connected');
    root.style.setProperty('--player-color', message.color);
    flash();
    if (message.death) view?.navigator.vibrate?.(200);
  });
  const unlistenJoin = transport.onPeerJoin((peerId) => {
    transport.send(peerId, { type: 'controller-join', slot });
    if (input !== 0) transport.send(peerId, { type: 'controller-input', slot, input });
  });
  const unlistenLeave = transport.onPeerLeave((peerId) => {
    if (peerId === host) {
      host = null;
      status.textContent = t('waitingConnection');
    }
  });
  root.addEventListener('pointerdown', down);
  root.addEventListener('pointermove', move);
  root.addEventListener('pointerup', up);
  root.addEventListener('pointercancel', up);
  root.addEventListener('lostpointercapture', up);
  view?.addEventListener('blur', release);
  transport.broadcast({ type: 'controller-join', slot });

  return {
    room,
    slot,
    dispose() {
      release();
      root.removeEventListener('pointerdown', down);
      root.removeEventListener('pointermove', move);
      root.removeEventListener('pointerup', up);
      root.removeEventListener('pointercancel', up);
      root.removeEventListener('lostpointercapture', up);
      view?.removeEventListener('blur', release);
      unlistenMessage();
      unlistenJoin();
      unlistenLeave();
      if (flashTimer !== undefined) clearTimeout(flashTimer);
      root.classList.remove('flash');
    },
  };
}
