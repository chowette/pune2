import { afterEach, describe, expect, it, vi } from 'vitest';
import { PhoneInput } from '../../src/input/phone';
import { createLoopbackNetwork } from '../../src/net/loopback';
import type { PlayerSlot } from '../../src/sim/types';

const slots: readonly PlayerSlot[] = [
  { active: true, name: 'Red', color: '#f00', binding: { kind: 'phone' } },
  { active: true, name: 'Keys', color: '#fff', binding: { kind: 'key', left: 'KeyA', right: 'KeyD' } },
  { active: true, name: 'Blue', color: '#00f', binding: { kind: 'phone' } },
  { active: false, name: 'Inactive', color: '#000', binding: { kind: 'phone' } },
];

describe('phone input', () => {
  afterEach(() => vi.useRealTimers());

  it('keeps paired input across color edits and drops it when the slot is disabled', async () => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork();
    const host = network.connect('host');
    const phone = network.connect('phone');
    const onChange = vi.fn();
    const input = new PhoneInput(host, slots, onChange);
    const feedback = vi.fn();
    phone.onMessage(feedback);
    phone.send(host.selfId, { type: 'controller-join', slot: 0 });
    phone.send(host.selfId, { type: 'controller-input', slot: 0, input: 2 });
    await vi.advanceTimersByTimeAsync(1);
    expect(input.isConnected(0)).toBe(true);
    expect(onChange).toHaveBeenCalledWith(0);
    input.setSlots([{ ...slots[0], color: '#abc' }, ...slots.slice(1)]);
    await vi.advanceTimersByTimeAsync(1);
    expect(input.read()[0]).toBe(2);
    expect(feedback).toHaveBeenLastCalledWith(host.selfId, {
      type: 'controller-feedback', slot: 0, color: '#abc', death: false,
    });
    input.setSlots([{ ...slots[0], active: false }, ...slots.slice(1)]);
    expect(input.isConnected(0)).toBe(false);
    expect(input.read()[0]).toBe(0);
    input.dispose();
    host.close();
    phone.close();
  });

  it('maps joins and input by slot, reports deaths, and zeroes a departed phone', async () => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork({ latencyMs: 10 });
    const host = network.connect('host');
    const input = new PhoneInput(host, slots);
    const red = network.connect('red');
    const blue = network.connect('blue');
    const redFeedback = vi.fn();
    const blueFeedback = vi.fn();
    red.onMessage((peer, message) => { if (peer === 'host') redFeedback(peer, message); });
    blue.onMessage((peer, message) => { if (peer === 'host') blueFeedback(peer, message); });
    red.broadcast({ type: 'controller-join', slot: 0 });
    blue.broadcast({ type: 'controller-join', slot: 2 });
    await vi.advanceTimersByTimeAsync(20);
    expect(redFeedback).toHaveBeenCalledWith('host', {
      type: 'controller-feedback', slot: 0, color: '#f00', death: false,
    });
    expect(blueFeedback).toHaveBeenCalledWith('host', {
      type: 'controller-feedback', slot: 2, color: '#00f', death: false,
    });
    red.broadcast({ type: 'controller-input', slot: 0, input: 1 });
    blue.broadcast({ type: 'controller-input', slot: 2, input: 3 });
    await vi.advanceTimersByTimeAsync(10);
    expect(input.read()).toEqual([1, 0, 3, 0]);
    input.feedback([
      { type: 'gap-crossed', worm: 0, gateOwner: 2, tick: 1 },
      { type: 'death', worm: 2, tick: 1, cause: { kind: 'wall' } },
    ]);
    await vi.advanceTimersByTimeAsync(10);
    expect(blueFeedback).toHaveBeenLastCalledWith('host', {
      type: 'controller-feedback', slot: 2, color: '#00f', death: true,
    });
    expect(redFeedback).toHaveBeenCalledTimes(1);
    red.close();
    expect(input.read()).toEqual([0, 0, 3, 0]);
    blue.close();
    expect(input.read()).toEqual([0, 0, 0, 0]);
    input.dispose();
    host.close();
  });

  it('rejects unowned, inactive, occupied and invalid slots and releases ownership on leave', async () => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork();
    const host = network.connect('host');
    const input = new PhoneInput(host, slots);
    const first = network.connect('first');
    const second = network.connect('second');
    const secondFeedback = vi.fn();
    second.onMessage((peer, message) => { if (peer === 'host') secondFeedback(peer, message); });
    first.broadcast({ type: 'controller-join', slot: 0 });
    await vi.advanceTimersByTimeAsync(0);
    for (const slot of [0, 1, 3, -1, 8, 0.5]) {
      second.broadcast({ type: 'controller-join', slot });
      second.broadcast({ type: 'controller-input', slot, input: 2 });
    }
    first.broadcast({ type: 'controller-join', slot: 2 });
    first.broadcast({ type: 'controller-input', slot: 2, input: 2 });
    await vi.advanceTimersByTimeAsync(0);
    expect(secondFeedback).not.toHaveBeenCalled();
    expect(input.read()).toEqual([0, 0, 0, 0]);
    first.broadcast({ type: 'controller-input', slot: 0, input: 1 });
    await vi.advanceTimersByTimeAsync(0);
    first.close();
    expect(input.read()[0]).toBe(0);
    second.broadcast({ type: 'controller-join', slot: 0 });
    second.broadcast({ type: 'controller-input', slot: 0, input: 2 });
    await vi.advanceTimersByTimeAsync(1);
    expect(input.read()).toEqual([2, 0, 0, 0]);
    expect(secondFeedback).toHaveBeenCalledWith('host', {
      type: 'controller-feedback', slot: 0, color: '#f00', death: false,
    });
    input.dispose();
    expect(input.read()).toEqual([0, 0, 0, 0]);
    second.close();
    host.close();
  });
});
