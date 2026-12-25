import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountController } from '../../controller/controller';
import { setLanguage } from '../../src/i18n';
import { createLoopbackNetwork } from '../../src/net/loopback';
import type { ProtocolMessage } from '../../src/net/protocol';

class ControllerRoot extends EventTarget {
  readonly status = { textContent: '' };
  readonly properties = new Map<string, string>();
  readonly classes = new Set<string>();
  readonly view = Object.assign(new EventTarget(), { navigator: { vibrate: vi.fn() } });
  readonly ownerDocument = { defaultView: this.view };
  readonly style = { setProperty: (name: string, value: string) => this.properties.set(name, value) };
  readonly classList = {
    add: (name: string) => this.classes.add(name),
    remove: (name: string) => this.classes.delete(name),
    toggle: (name: string, force: boolean) => force ? this.classes.add(name) : this.classes.delete(name),
  };
  querySelector(): typeof this.status { return this.status; }
  getBoundingClientRect(): { left: number; width: number } { return { left: 10, width: 200 }; }
  setPointerCapture(): void { /* Browser captures subsequent pointer events. */ }
  element(): HTMLElement { return this as unknown as HTMLElement; }
  pointer(type: string, pointerId: number, clientX: number): void {
    this.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { pointerId, clientX }));
  }
}

describe('phone controller', () => {
  afterEach(() => { vi.useRealTimers(); setLanguage('en'); });

  it('shows French connection statuses', async () => {
    setLanguage('fr');
    vi.useFakeTimers();
    const network = createLoopbackNetwork();
    const phone = network.connect('phone');
    const root = new ControllerRoot();
    expect(mountController(root.element(), 'https://example.test/?room=abc&slot=8', phone)).toBeNull();
    expect(root.status.textContent).toBe('Lien de manette invalide.');
    const controller = mountController(root.element(), 'https://example.test/?room=abc&slot=0', phone);
    const host = network.connect('host');
    await vi.advanceTimersByTimeAsync(0);
    host.send('phone', { type: 'controller-feedback', slot: 0, color: '#fff', death: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(root.status.textContent).toBe('Connecté');
    host.close();
    expect(root.status.textContent).toBe('En attente de connexion…');
    controller?.dispose();
    phone.close();
  });

  it('maps simultaneous touches, moves, cancellation and blur to immediate input messages', async () => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork();
    const host = network.connect('host');
    const received = vi.fn();
    host.onMessage(received);
    const phone = network.connect('phone');
    const root = new ControllerRoot();
    const controller = mountController(root.element(), 'https://example.test/controller/?room=abc&slot=2', phone);
    expect(controller).toMatchObject({ room: 'abc', slot: 2 });
    await vi.runAllTicks();
    await vi.advanceTimersByTimeAsync(0);
    received.mockClear();

    root.pointer('pointerdown', 1, 30);
    root.pointer('pointerdown', 2, 190);
    root.pointer('pointerup', 1, 30);
    root.pointer('pointermove', 2, 30);
    root.pointer('pointercancel', 2, 30);
    root.pointer('pointerdown', 3, 190);
    root.view.dispatchEvent(new Event('blur'));
    await vi.advanceTimersByTimeAsync(0);
    expect(received.mock.calls.map((call) => call[1])).toEqual(
      [1, 3, 2, 1, 0, 2, 0].map((input) => ({ type: 'controller-input', slot: 2, input })),
    );
    expect(root.classes.has('flash')).toBe(false);
    expect(root.classes.has('left-active')).toBe(false);
    expect(root.classes.has('right-active')).toBe(false);
    controller?.dispose();
    root.pointer('pointerdown', 4, 30);
    await vi.advanceTimersByTimeAsync(0);
    expect(received).toHaveBeenCalledTimes(7);
    phone.close();
    host.close();
  });

  it('keeps the central 20% neutral and switches only the pressed highlight on slides and release', async () => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork();
    const host = network.connect('host');
    const received = vi.fn();
    host.onMessage(received);
    const phone = network.connect('phone');
    const root = new ControllerRoot();
    const controller = mountController(root.element(), 'https://example.test/?room=abc&slot=0', phone);
    await vi.advanceTimersByTimeAsync(0);
    received.mockClear();

    // The root spans x=10..210, so both x=90 and x=130 are neutral.
    root.pointer('pointerdown', 1, 90);
    root.pointer('pointermove', 1, 130);
    expect(root.classes.has('left-active')).toBe(false);
    expect(root.classes.has('right-active')).toBe(false);
    root.pointer('pointermove', 1, 89.9);
    expect(root.classes.has('left-active')).toBe(true);
    expect(root.classes.has('right-active')).toBe(false);
    root.pointer('pointermove', 1, 90);
    expect(root.classes.has('left-active')).toBe(false);
    expect(root.classes.has('right-active')).toBe(false);
    root.pointer('pointermove', 1, 130.1);
    expect(root.classes.has('left-active')).toBe(false);
    expect(root.classes.has('right-active')).toBe(true);
    root.pointer('pointermove', 1, 30);
    expect(root.classes.has('left-active')).toBe(true);
    expect(root.classes.has('right-active')).toBe(false);
    root.pointer('pointerup', 1, 30);
    expect(root.classes.has('left-active')).toBe(false);
    expect(root.classes.has('right-active')).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(received.mock.calls.map((call) => call[1])).toEqual(
      [1, 0, 2, 1, 0].map((input) => ({ type: 'controller-input', slot: 0, input })),
    );
    controller?.dispose();
    phone.close();
    host.close();
  });

  it('preserves other pointers when one rests, slides or releases', async () => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork();
    const host = network.connect('host');
    const received = vi.fn();
    host.onMessage(received);
    const phone = network.connect('phone');
    const root = new ControllerRoot();
    const controller = mountController(root.element(), 'https://example.test/?room=abc&slot=1', phone);
    await vi.advanceTimersByTimeAsync(0);
    received.mockClear();

    root.pointer('pointerdown', 1, 30);
    root.pointer('pointerdown', 2, 30);
    root.pointer('pointerdown', 3, 110);
    root.pointer('pointermove', 1, 110);
    expect(root.classes.has('left-active')).toBe(true);
    expect(root.classes.has('right-active')).toBe(false);
    root.pointer('pointermove', 3, 190);
    expect(root.classes.has('left-active')).toBe(true);
    expect(root.classes.has('right-active')).toBe(true);
    root.pointer('pointerup', 2, 30);
    expect(root.classes.has('left-active')).toBe(false);
    expect(root.classes.has('right-active')).toBe(true);
    root.pointer('lostpointercapture', 3, 190);
    expect(root.classes.has('right-active')).toBe(false);
    root.pointer('pointerup', 1, 110);
    await vi.advanceTimersByTimeAsync(0);
    expect(received.mock.calls.map((call) => call[1])).toEqual(
      [1, 3, 2, 0].map((input) => ({ type: 'controller-input', slot: 1, input })),
    );
    controller?.dispose();
    phone.close();
    host.close();
  });

  it('joins a later host, sends held input, and displays color and optional death vibration', async () => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork();
    const phone = network.connect('phone');
    const root = new ControllerRoot();
    const controller = mountController(root.element(), 'https://example.test/?room=abc&slot=0', phone);
    root.pointer('pointerdown', 1, 30);
    const host = network.connect('host');
    const received: ProtocolMessage[] = [];
    host.onMessage((_peer, message) => received.push(message));
    await vi.advanceTimersByTimeAsync(0);
    expect(received).toEqual([
      { type: 'controller-join', slot: 0 },
      { type: 'controller-input', slot: 0, input: 1 },
    ]);
    host.send('phone', { type: 'controller-feedback', slot: 1, color: 'wrong', death: true });
    host.send('phone', { type: 'controller-feedback', slot: 0, color: '#f00', death: false });
    host.send('phone', { type: 'controller-feedback', slot: 0, color: '#f00', death: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(root.status.textContent).toBe('Connected');
    expect(root.properties.get('--player-color')).toBe('#f00');
    expect(root.classes.has('flash')).toBe(true);
    await vi.advanceTimersByTimeAsync(140);
    expect(root.classes.has('flash')).toBe(false);
    expect(root.view.navigator.vibrate).toHaveBeenCalledExactlyOnceWith(200);
    host.close();
    expect(root.status.textContent).toBe('Waiting for connection…');
    controller?.dispose();
    phone.close();
  });

  it('rejects invalid URLs without joining and tolerates unavailable vibration', async () => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork();
    const host = network.connect('host');
    const received = vi.fn();
    host.onMessage(received);
    const phone = network.connect('phone');
    const root = new ControllerRoot();
    expect(mountController(root.element(), 'https://example.test/?room=abc&slot=8', phone)).toBeNull();
    expect(root.status.textContent).toBe('Invalid controller link.');
    await vi.advanceTimersByTimeAsync(0);
    expect(received).not.toHaveBeenCalled();
    const controller = mountController(root.element(), 'https://example.test/?room=abc&slot=0', phone);
    Object.assign(root.view.navigator, { vibrate: undefined });
    host.send('phone', { type: 'controller-feedback', slot: 0, color: 'blue', death: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(root.status.textContent).toBe('Connected');
    controller?.dispose();
    phone.close();
    host.close();
  });
});
