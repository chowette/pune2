import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClientSession } from '../../src/net/client-session';
import { GUEST_RESUME_GRACE_MS, HostSession, RESUME_COUNTDOWN_MS, TICK_REPEAT_WINDOW } from '../../src/net/host-session';
import { createLoopbackNetwork } from '../../src/net/loopback';
import type { HostTick, ProtocolMessage, SlotAssignment } from '../../src/net/protocol';
import type { Transport } from '../../src/net/transport';
import { createMatch, hashState, stepMatch } from '../../src/sim';
import type { MatchConfig, SimEvent } from '../../src/sim/types';
import fixture from '../fixtures/m1-basic.log.json';
import { jsonSnapshot } from '../support/json-snapshot';

const slots: SlotAssignment[] = [
  { peerId: 'host', localSlot: 0, slot: 0 },
  { peerId: 'one', localSlot: 0, slot: 1 },
  { peerId: 'two', localSlot: 0, slot: 2 },
];
const config = fixture.config as MatchConfig;
const tickMs = 1000 / 60;

function randomSource(): () => number {
  let value = 123456;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

describe('host-authoritative sessions', () => {
  afterEach(() => vi.useRealTimers());

  it('snapshots a returned peer without restoring its departed player controls', async () => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork();
    const hostTransport = network.connect('host');
    const first = network.connect('one');
    const host = new HostSession({
      epoch: 2, transport: hostTransport, codec: jsonSnapshot, state: createMatch(config, fixture.seed), slots,
    });
    host.step();
    first.close();
    const returning = network.connect('one');
    const onSnapshot = vi.fn();
    const observer = new ClientSession({
      epoch: 2, transport: returning, codec: jsonSnapshot, state: createMatch(config, fixture.seed),
      hostId: 'host', slots: slots.filter(({ peerId }) => peerId !== 'one'), onSnapshot,
    });
    await vi.advanceTimersByTimeAsync(10);
    expect(onSnapshot).toHaveBeenCalledOnce();
    expect(hashState(observer.state)).toBe(hashState(host.state));
    expect(() => observer.setInput(1, 1)).toThrow('Slot is not client-owned.');
    returning.send('host', { type: 'input', epoch: 2, changes: [{ tick: 2, slot: 1, input: 1 }] });
    await vi.advanceTimersByTimeAsync(10);
    expect(host.step().inputs[1]).toBe(0);
    await vi.advanceTimersByTimeAsync(10);
    expect(observer.state.tick).toBe(2);
    expect(hashState(observer.state)).toBe(hashState(host.state));
    host.pause(['Host']);
    await vi.advanceTimersByTimeAsync(GUEST_RESUME_GRACE_MS);
    returning.send('host', { type: 'resume-request', epoch: 2, pauseId: 1 });
    await vi.advanceTimersByTimeAsync(RESUME_COUNTDOWN_MS + 10);
    expect(() => host.step()).toThrow('paused');
    observer.dispose();
    host.dispose();
    returning.close();
    hostTransport.close();
  });

  it('immediately snapshots a late zero-slot observer and follows host ticks with equal hashes', async () => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork({ latencyMs: 20 });
    const hostTransport = network.connect('host');
    const playerTransport = network.connect('one');
    const host = new HostSession({
      epoch: 2, transport: hostTransport, codec: jsonSnapshot, state: createMatch(config, fixture.seed), slots,
    });
    const player = new ClientSession({
      epoch: 2, transport: playerTransport, codec: jsonSnapshot, state: createMatch(config, fixture.seed),
      hostId: 'host', slots,
    });
    for (let i = 0; i < 10; i += 1) host.step();
    await vi.advanceTimersByTimeAsync(100);
    const observerTransport = network.connect('observer');
    const observerSend = vi.spyOn(observerTransport, 'send');
    const hostSend = vi.spyOn(hostTransport, 'send');
    const onSnapshot = vi.fn();
    const onHostLeave = vi.fn();
    const observer = new ClientSession({
      epoch: 2, transport: observerTransport, codec: jsonSnapshot, state: createMatch(config, fixture.seed),
      hostId: 'host', slots, onSnapshot, onHostLeave,
    });
    expect(observerSend).toHaveBeenCalledWith('host', { type: 'snapshot-request', epoch: 2, tick: 0 });
    expect(() => observer.setInput(1, 1)).toThrow('not client-owned');
    // Wrong-epoch snapshots cannot satisfy an outstanding recovery.
    hostTransport.send('observer', {
      type: 'snapshot', epoch: 1, tick: 10, snapshot: jsonSnapshot.encode(host.state),
    });
    observerTransport.send('host', { type: 'snapshot-request', epoch: 1, tick: 0 });
    await vi.advanceTimersByTimeAsync(21);
    expect(onSnapshot).not.toHaveBeenCalled();
    expect(hostSend.mock.calls.filter(([, message]) => message.type === 'snapshot' && message.epoch === 1))
      .toHaveLength(1); // only the deliberately forged stale snapshot
    await vi.advanceTimersByTimeAsync(100);
    expect(onSnapshot).toHaveBeenCalledOnce();
    expect(observer.state.tick).toBe(10);
    expect(hashState(observer.state)).toBe(hashState(host.state));
    player.setInput(1, 2);
    await vi.advanceTimersByTimeAsync(25);
    for (let i = 0; i < 12; i += 1) {
      host.step();
      await vi.advanceTimersByTimeAsync(tickMs);
    }
    await vi.advanceTimersByTimeAsync(200);
    expect(player.state.tick).toBe(host.state.tick);
    expect(observer.state.tick).toBe(host.state.tick);
    expect(hashState(player.state)).toBe(hashState(host.state));
    expect(hashState(observer.state)).toBe(hashState(host.state));
    expect(observerSend.mock.calls.some(([, message]) => message.type === 'input')).toBe(false);
    hostTransport.close();
    expect(onHostLeave).toHaveBeenCalledOnce();
    observer.dispose();
    player.dispose();
    host.dispose();
    observerTransport.close();
    playerTransport.close();
  });

  it('ignores forged observer controls while allowing a player to resume after the grace period', async () => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork();
    const hostTransport = network.connect('host');
    const playerTransport = network.connect('one');
    const observerTransport = network.connect('observer');
    const resumes = vi.fn();
    const pauses = vi.fn();
    const observerSend = vi.spyOn(observerTransport, 'send');
    const host = new HostSession({
      epoch: 2, transport: hostTransport, codec: jsonSnapshot, state: createMatch(config, fixture.seed),
      slots, onResume: resumes,
    });
    const player = new ClientSession({
      epoch: 2, transport: playerTransport, codec: jsonSnapshot, state: createMatch(config, fixture.seed),
      hostId: 'host', slots,
    });
    const observer = new ClientSession({
      epoch: 2, transport: observerTransport, codec: jsonSnapshot, state: createMatch(config, fixture.seed),
      hostId: 'host', slots, onPause: pauses,
    });
    await vi.advanceTimersByTimeAsync(10);
    observerTransport.send('host', { type: 'input', epoch: 2, changes: [{ tick: 1, slot: 1, input: 1 }] });
    observerTransport.send('host', { type: 'pause', epoch: 2, pauseId: 99, names: ['fake'] });
    observerTransport.send('host', { type: 'resume', epoch: 2, pauseId: 99, countdownMs: 5000 });
    observerTransport.send('host', { type: 'ticks', epoch: 2, ticks: [{ tick: 1, inputs: [1, 1, 1], events: [] }] });
    observerTransport.send('host', { type: 'hash', epoch: 2, tick: 1, hash: 'fake' });
    await vi.advanceTimersByTimeAsync(1);
    expect(host.step().inputs).toEqual([0, 0, 0]);
    host.pause(['Host']);
    await vi.advanceTimersByTimeAsync(30_001);
    expect(pauses).toHaveBeenCalledExactlyOnceWith(['Host']);
    observer.requestResume();
    expect(observerSend.mock.calls.some(([, message]) => message.type === 'resume-request')).toBe(false);
    observerTransport.send('host', { type: 'resume-request', epoch: 2, pauseId: 1 });
    playerTransport.send('host', { type: 'resume-request', epoch: 1, pauseId: 1 });
    await vi.advanceTimersByTimeAsync(1);
    expect(resumes).not.toHaveBeenCalled();
    expect(() => host.step()).toThrow('paused');
    player.requestResume();
    await vi.advanceTimersByTimeAsync(1);
    expect(resumes).toHaveBeenCalledExactlyOnceWith(5000);
    await vi.advanceTimersByTimeAsync(5001);
    host.step();
    await vi.advanceTimersByTimeAsync(10);
    expect(hashState(observer.state)).toBe(hashState(host.state));
    expect(hashState(player.state)).toBe(hashState(host.state));
    observer.dispose();
    player.dispose();
    host.dispose();
    observerTransport.close();
    playerTransport.close();
    hostTransport.close();
  });

  it('restores a late observer into an ongoing pause and remaining resume countdown', async () => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork();
    const hostTransport = network.connect('host');
    const host = new HostSession({
      epoch: 3, transport: hostTransport, codec: jsonSnapshot, state: createMatch(config, fixture.seed), slots,
    });
    host.step();
    host.pause(['Host']);
    host.resume();
    await vi.advanceTimersByTimeAsync(2000);
    const observerTransport = network.connect('observer');
    const onPause = vi.fn();
    const onResume = vi.fn();
    const observer = new ClientSession({
      epoch: 3, transport: observerTransport, codec: jsonSnapshot, state: createMatch(config, fixture.seed),
      hostId: 'host', slots, onPause, onResume,
    });
    await vi.advanceTimersByTimeAsync(10);
    expect(onPause).toHaveBeenCalledExactlyOnceWith(['Host']);
    expect(onResume).toHaveBeenCalledExactlyOnceWith(3000);
    expect(hashState(observer.state)).toBe(hashState(host.state));
    await vi.advanceTimersByTimeAsync(3000);
    host.step();
    await vi.advanceTimersByTimeAsync(10);
    expect(hashState(observer.state)).toBe(hashState(host.state));
    observer.dispose();
    host.dispose();
    observerTransport.close();
    hostTransport.close();
  });

  it('pauses host ticks, names its players, gates guest resume and preserves hashes', async () => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork();
    const hostTransport = network.connect('host');
    const clientTransport = network.connect('one');
    const stranger = network.connect('stranger');
    const messages = vi.fn();
    clientTransport.onMessage(messages);
    const onPause = vi.fn();
    const onResume = vi.fn();
    const onContinue = vi.fn();
    const host = new HostSession({
      epoch: 2, transport: hostTransport, codec: jsonSnapshot, state: createMatch(config, fixture.seed), slots,
      onContinue,
    });
    const client = new ClientSession({
      epoch: 2, transport: clientTransport, codec: jsonSnapshot, state: createMatch(config, fixture.seed),
      hostId: 'host', slots, onPause, onResume,
    });
    host.step();
    await vi.advanceTimersByTimeAsync(1);
    host.pause(['Alice', 'Bob']);
    await vi.advanceTimersByTimeAsync(1);
    expect(onPause).toHaveBeenCalledExactlyOnceWith(['Alice', 'Bob']);
    expect(messages).toHaveBeenCalledWith('host', { type: 'pause', epoch: 2, pauseId: 1, names: ['Alice', 'Bob'] });
    const count = messages.mock.calls.filter(([, message]) => message.type === 'ticks').length;
    expect(() => host.step()).toThrow('paused');
    client.requestResume();
    await vi.advanceTimersByTimeAsync(29_998);
    expect(onResume).not.toHaveBeenCalled();
    expect(client.state.tick).toBe(1);
    expect(messages.mock.calls.filter(([, message]) => message.type === 'ticks')).toHaveLength(count);
    // At 29,999 ms the host still rejects the request.
    client.requestResume();
    await vi.advanceTimersByTimeAsync(0);
    expect(onResume).not.toHaveBeenCalled();
    clientTransport.send('host', { type: 'resume-request', epoch: 1, pauseId: 1 });
    stranger.send('host', { type: 'resume-request', epoch: 2, pauseId: 1 });
    await vi.advanceTimersByTimeAsync(1);
    expect(onResume).not.toHaveBeenCalled();
    client.requestResume();
    await vi.advanceTimersByTimeAsync(1);
    expect(onResume).toHaveBeenCalledExactlyOnceWith(5000);
    expect(() => host.step()).toThrow('paused');
    await vi.advanceTimersByTimeAsync(4998);
    expect(onContinue).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(onContinue).toHaveBeenCalledOnce();
    host.step();
    await vi.advanceTimersByTimeAsync(1);
    expect(client.state.tick).toBe(2);
    expect(hashState(client.state)).toBe(hashState(host.state));
    const uninterrupted = createMatch(config, fixture.seed);
    stepMatch(uninterrupted, [0, 0, 0]);
    stepMatch(uninterrupted, [0, 0, 0]);
    expect(hashState(host.state)).toBe(hashState(uninterrupted));
    client.dispose();
    host.dispose();
    stranger.close();
    clientTransport.close();
    hostTransport.close();
  });

  it('ignores stale-epoch and non-host pause messages', async () => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork();
    const host = network.connect('host');
    const clientTransport = network.connect('one');
    const stranger = network.connect('two');
    const onPause = vi.fn();
    const client = new ClientSession({
      epoch: 2, transport: clientTransport, codec: jsonSnapshot, state: createMatch(config, fixture.seed),
      hostId: 'host', slots, onPause,
    });
    host.broadcast({ type: 'pause', epoch: 1, pauseId: 9, names: ['old'] });
    stranger.broadcast({ type: 'pause', epoch: 2, pauseId: 9, names: ['fake'] });
    await vi.advanceTimersByTimeAsync(1);
    expect(onPause).not.toHaveBeenCalled();
    host.broadcast({ type: 'pause', epoch: 2, pauseId: 1, names: ['host'] });
    await vi.advanceTimersByTimeAsync(1);
    expect(onPause).toHaveBeenCalledExactlyOnceWith(['host']);
    client.dispose();
    stranger.close();
    clientTransport.close();
    host.close();
  });

  it('immediately sends changes, repeats them, and applies late input at the next host tick', async () => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork({ latencyMs: 100, random: () => 0.5 });
    const hostTransport = network.connect('host');
    const clientTransport = network.connect('one');
    const messages = vi.fn();
    hostTransport.onMessage(messages);
    const state = createMatch(config, fixture.seed);
    const host = new HostSession({ epoch: 1, transport: hostTransport, codec: jsonSnapshot, state, slots });
    const client = new ClientSession({
      transport: clientTransport, codec: jsonSnapshot, state: jsonSnapshot.decode(jsonSnapshot.encode(state)),
      epoch: 1, hostId: 'host', slots,
    });
    client.setInput(1, 1);
    for (let i = 0; i < 10; i += 1) host.step();
    await vi.advanceTimersByTimeAsync(100);
    expect(messages.mock.calls[0][1]).toEqual({ type: 'input', epoch: 1, changes: [{ tick: 1, slot: 1, input: 1 }] });
    expect(host.step().inputs[1]).toBe(1);
    await vi.advanceTimersByTimeAsync(70);
    expect(messages.mock.calls.filter(([, message]) => message.type === 'input').length).toBeGreaterThan(1);
    expect(client.state.tick).toBeLessThanOrEqual(host.state.tick);
    client.dispose();
    host.dispose();
    clientTransport.close();
    hostTransport.close();
  });

  it.each([false, true])('applies rematch input at tick 1 (prior-match input in flight: %s)', async (stale) => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork({ latencyMs: 100, random: () => 0.5 });
    const hostTransport = network.connect('host');
    const clientTransport = network.connect('one');
    const messages = vi.fn();
    hostTransport.onMessage(messages);
    const previousState = createMatch(config, fixture.seed);
    previousState.tick = 300;
    const previousClient = new ClientSession({
      epoch: 1, transport: clientTransport, codec: jsonSnapshot, state: previousState, hostId: 'host', slots,
    });
    if (stale) previousClient.setInput(1, 1);

    const host = new HostSession({
      epoch: 2, transport: hostTransport, codec: jsonSnapshot, state: createMatch(config, fixture.seed), slots,
    });
    // The lagging guest repeats its previous input before it replaces its session.
    await vi.advanceTimersByTimeAsync(40);
    previousClient.dispose();
    const client = new ClientSession({
      epoch: 2, transport: clientTransport, codec: jsonSnapshot, state: createMatch(config, fixture.seed),
      hostId: 'host', slots,
    });
    client.setInput(1, 2);
    await vi.advanceTimersByTimeAsync(100);
    const inputs = messages.mock.calls.filter(([, message]) => message.type === 'input').map(([, message]) => message);
    const fresh = { type: 'input', epoch: 2, changes: [{ tick: 1, slot: 1, input: 2 }] };
    const old = { type: 'input', epoch: 1, changes: [{ tick: 301, slot: 1, input: 1 }] };
    expect(inputs).toEqual(stale ? [old, old, fresh] : [fresh]);
    expect(host.step()).toMatchObject({ tick: 1, inputs: [0, 2, 0] });
    client.dispose();
    host.dispose();
    clientTransport.close();
    hostTransport.close();
  });

  it('ignores in-flight ticks, hashes and snapshot traffic from the previous match', async () => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork({ latencyMs: 100, random: () => 0.5 });
    const hostTransport = network.connect('host');
    const clientTransport = network.connect('one');
    hostTransport.broadcast({ type: 'ticks', epoch: 1, ticks: [{ tick: 1, inputs: [0, 1, 0], events: [] }] });
    hostTransport.broadcast({ type: 'hash', epoch: 1, tick: 301, hash: 'old' });
    clientTransport.send('host', { type: 'snapshot-request', epoch: 1, tick: 301 });
    const hostSend = vi.spyOn(hostTransport, 'send');
    const clientSend = vi.spyOn(clientTransport, 'send');
    const onSnapshot = vi.fn();
    const state = createMatch(config, fixture.seed);
    const host = new HostSession({ epoch: 2, transport: hostTransport, codec: jsonSnapshot, state, slots });
    const client = new ClientSession({
      epoch: 2, transport: clientTransport, codec: jsonSnapshot, state: createMatch(config, fixture.seed),
      hostId: 'host', slots, onSnapshot,
    });

    await vi.advanceTimersByTimeAsync(100);
    expect(client.state.tick).toBe(0);
    expect(clientSend).not.toHaveBeenCalled();
    expect(hostSend).not.toHaveBeenCalled();
    host.step();
    await vi.advanceTimersByTimeAsync(100);
    expect(client.state.tick).toBe(1);
    expect(hashState(client.state)).toBe(hashState(state));

    // A stale snapshot is ignored even while the client awaits a current one.
    hostTransport.broadcast({ type: 'hash', epoch: 2, tick: 1, hash: 'mismatch' });
    const previousState = createMatch(config, fixture.seed + 1);
    previousState.tick = 1;
    hostTransport.send('one', { type: 'snapshot', epoch: 1, tick: 1, snapshot: jsonSnapshot.encode(previousState) });
    await vi.advanceTimersByTimeAsync(100);
    expect(clientSend).toHaveBeenCalledWith('host', { type: 'snapshot-request', epoch: 2, tick: 1 });
    expect(onSnapshot).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(onSnapshot).toHaveBeenCalledOnce();
    expect(hashState(client.state)).toBe(hashState(state));
    client.dispose();
    host.dispose();
    clientTransport.close();
    hostTransport.close();
  });

  it('keeps three peers in sync through latency and loss and recovers forced divergence', async () => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork({ latencyMs: 100, loss: 0.1, random: randomSource() });
    const hostTransport = network.connect('host');
    const oneTransport = network.connect('one');
    const twoTransport = network.connect('two');
    const state = createMatch(config, fixture.seed);
    const hostEvents: SimEvent[] = [];
    const twoEvents: SimEvent[] = [];
    const records: HostTick[] = [];
    const snapshots = vi.fn();
    const host = new HostSession({
      epoch: 1, transport: hostTransport, codec: jsonSnapshot, state, slots,
      onTick: (_state, events) => hostEvents.push(...events),
    });
    const one = new ClientSession({
      transport: oneTransport, codec: jsonSnapshot, state: jsonSnapshot.decode(jsonSnapshot.encode(state)),
      epoch: 1, hostId: 'host', slots, onSnapshot: snapshots,
    });
    const two = new ClientSession({
      transport: twoTransport, codec: jsonSnapshot, state: jsonSnapshot.decode(jsonSnapshot.encode(state)),
      epoch: 1, hostId: 'host', slots, onTick: (_state, events) => twoEvents.push(...events),
    });
    for (let i = 0; i < 260; i += 1) {
      if (i === 20) one.setInput(1, 1);
      if (i === 45) one.setInput(1, 0);
      if (i === 65) two.setInput(2, 2);
      if (i === 90) two.setInput(2, 0);
      if (i === 115) one.state.rngState = (one.state.rngState ^ 1) >>> 0;
      records.push(host.step());
      await vi.advanceTimersByTimeAsync(tickMs);
    }
    await vi.advanceTimersByTimeAsync(2000);
    expect(snapshots).toHaveBeenCalled();
    expect(one.state.tick).toBe(host.state.tick);
    expect(two.state.tick).toBe(host.state.tick);
    expect(hashState(one.state)).toBe(hashState(host.state));
    expect(hashState(two.state)).toBe(hashState(host.state));
    expect(records.some((tick) => tick.inputs[1] === 1)).toBe(true);
    expect(records.some((tick) => tick.inputs[2] === 2)).toBe(true);
    expect(records.at(-1)?.inputs).toEqual([0, 0, 0]);
    expect(twoEvents).toEqual(hostEvents);
    one.dispose();
    two.dispose();
    host.dispose();
    oneTransport.close();
    twoTransport.close();
    hostTransport.close();
  });

  it('bounds JSON traffic and expires client repeats without releasing held inputs', async () => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork({ latencyMs: 100, loss: 0.1, random: randomSource() });
    const peerIds = ['one', 'two'];
    const eightSlots = Array.from({ length: 8 }, (_, slot) =>
      slots[slot] ?? { peerId: 'host', localSlot: slot - 2, slot });
    const state = createMatch({
      ...config, slots: Array.from({ length: 8 }, (_, slot) => config.slots[slot % config.slots.length]),
    }, fixture.seed);
    const bytesByPeer = new Map<string, number>();
    const inputSenders = new Set<string>();
    const encoder = new TextEncoder();
    function meter(sender: string): Transport {
      const transport = network.connect(sender);
      // Count each link in both directions, before loopback drops any packets.
      function record(target: string, message: ProtocolMessage): void {
        const peer = sender === 'host' ? target : sender;
        const bytes = encoder.encode(JSON.stringify(message)).byteLength;
        bytesByPeer.set(peer, (bytesByPeer.get(peer) ?? 0) + bytes);
        if (message.type === 'ticks') {
          expect(message.ticks.length).toBeLessThanOrEqual(TICK_REPEAT_WINDOW + 1);
          for (const tick of message.ticks) expect(tick.tick).toBeGreaterThan(state.tick - TICK_REPEAT_WINDOW);
        } else if (message.type === 'input') {
          expect(message.changes.length).toBeLessThanOrEqual(4);
          inputSenders.add(sender);
        }
      }
      return {
        ...transport,
        broadcast(message) {
          for (const peer of peerIds) record(peer, message);
          transport.broadcast(message);
        },
        send(peer, message) {
          record(peer, message);
          transport.send(peer, message);
        },
      };
    }
    const hostTransport = meter('host');
    const host = new HostSession({
      epoch: 1, transport: hostTransport, codec: jsonSnapshot, state, slots: eightSlots,
    });
    const clientTransports = peerIds.map(meter);
    const clients = clientTransports.map((transport) => new ClientSession({
      transport, codec: jsonSnapshot, state: jsonSnapshot.decode(jsonSnapshot.encode(state)),
      epoch: 1, hostId: 'host', slots: eightSlots,
    }));
    let lastTick: HostTick | undefined;
    for (let second = 0; second < 4; second += 1) {
      bytesByPeer.clear();
      inputSenders.clear();
      for (let i = 0; i < 60; i += 1) {
        const tick = second * 60 + i;
        if (tick < 100 && tick % 20 === 0) {
          const input = tick % 40 === 0 ? 1 : 0;
          clients.forEach((client, index) => client.setInput(index + 1, input));
        }
        lastTick = host.step();
        // Keep each measurement bucket exactly one simulated second.
        await vi.advanceTimersByTimeAsync(Math.floor((i + 1) * tickMs) - Math.floor(i * tickMs));
      }
      for (const peer of peerIds) {
        expect(bytesByPeer.get(peer)).toBeGreaterThan(0);
        expect(bytesByPeer.get(peer)).toBeLessThan(20_000);
      }
      if (second === 0) expect([...inputSenders]).toEqual(peerIds);
      if (second === 3) expect(inputSenders.size).toBe(0);
    }
    await vi.advanceTimersByTimeAsync(1000);
    expect(lastTick?.inputs.slice(1, 3)).toEqual([1, 1]);
    for (const client of clients) {
      expect(hashState(client.state)).toBe(hashState(state));
      client.dispose();
    }
    host.dispose();
    clientTransports.forEach((transport) => transport.close());
    hostTransport.close();
  });

  it.each([
    { gap: TICK_REPEAT_WINDOW, needsSnapshot: false },
    { gap: TICK_REPEAT_WINDOW + 1, needsSnapshot: true },
  ])('recovers a $gap-tick outage (snapshot: $needsSnapshot)', async ({ gap, needsSnapshot }) => {
    vi.useFakeTimers();
    let dropping = true;
    const network = createLoopbackNetwork({ latencyMs: 100, loss: 0.1, random: () => dropping ? 0 : 0.5 });
    const hostTransport = network.connect('host');
    const clientTransport = network.connect('one');
    const state = createMatch(config, fixture.seed);
    const host = new HostSession({ epoch: 1, transport: hostTransport, codec: jsonSnapshot, state, slots });
    const onSnapshot = vi.fn();
    const client = new ClientSession({
      transport: clientTransport, codec: jsonSnapshot, state: jsonSnapshot.decode(jsonSnapshot.encode(state)),
      epoch: 1, hostId: 'host', slots, onSnapshot,
    });
    for (let i = 0; i < gap; i += 1) {
      host.step();
      await vi.advanceTimersByTimeAsync(tickMs);
    }
    expect(client.state.tick).toBe(0);
    dropping = false;
    await vi.advanceTimersByTimeAsync(1000);
    expect(onSnapshot).toHaveBeenCalledTimes(needsSnapshot ? 1 : 0);
    expect(client.state.tick).toBe(host.state.tick);
    expect(hashState(client.state)).toBe(hashState(host.state));
    client.dispose();
    host.dispose();
    clientTransport.close();
    hostTransport.close();
  });

  it('zeroes a disconnected turning peer and its worm goes straight until death', async () => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork({ latencyMs: 100, loss: 0.1, random: randomSource() });
    const hostTransport = network.connect('host');
    const oneTransport = network.connect('one');
    const twoTransport = network.connect('two');
    const state = createMatch(config, fixture.seed);
    state.phase = 'running';
    const positions = [{ x: 100, y: 100, z: 0 }, { x: 100, y: 500, z: 0 }, { x: 830, y: 320, z: 0 }];
    state.worms.forEach((worm, index) => {
      worm.position = positions[index];
      worm.heading = { x: 1, y: 0, z: 0 };
    });
    const host = new HostSession({ epoch: 1, transport: hostTransport, codec: jsonSnapshot, state, slots });
    const receivedEvents: SimEvent[] = [];
    const client = new ClientSession({
      transport: oneTransport, codec: jsonSnapshot, state: jsonSnapshot.decode(jsonSnapshot.encode(state)),
      epoch: 1, hostId: 'host', slots, onTick: (_state, events) => receivedEvents.push(...events),
    });
    const leaving = new ClientSession({
      transport: twoTransport, codec: jsonSnapshot, state: jsonSnapshot.decode(jsonSnapshot.encode(state)),
      epoch: 1, hostId: 'host', slots,
    });
    leaving.setInput(2, 1);
    let turning = false;
    for (let i = 0; i < 25; i += 1) {
      if (host.step().inputs[2] === 1) turning = true;
      await vi.advanceTimersByTimeAsync(tickMs);
    }
    expect(turning).toBe(true);
    expect(state.worms[2].alive).toBe(true);
    const heading = { ...state.worms[2].heading };
    twoTransport.close();
    leaving.dispose();
    let died = false;
    for (let i = 0; i < 200 && !died; i += 1) {
      const record = host.step();
      expect(record.inputs[2]).toBe(0);
      expect(state.worms[2].heading).toEqual(heading);
      died = record.events.some((event) => event.type === 'death' && event.worm === 2);
      await vi.advanceTimersByTimeAsync(tickMs);
    }
    expect(died).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(hashState(client.state)).toBe(hashState(host.state));
    expect(receivedEvents).toContainEqual(expect.objectContaining({ type: 'death', worm: 2 }));
    client.dispose();
    host.dispose();
    oneTransport.close();
    hostTransport.close();
  });

  it('notifies the client when the host leaves', () => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork();
    const hostTransport = network.connect('host');
    const clientTransport = network.connect('one');
    const onHostLeave = vi.fn();
    const client = new ClientSession({
      transport: clientTransport, codec: jsonSnapshot, state: createMatch(config, fixture.seed),
      epoch: 1, hostId: 'host', slots, onHostLeave,
    });
    hostTransport.close();
    expect(onHostLeave).toHaveBeenCalledOnce();
    client.dispose();
    clientTransport.close();
  });
});
