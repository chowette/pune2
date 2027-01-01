import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GUEST_RESUME_GRACE_MS, RESUME_COUNTDOWN_MS, TICK_REPEAT_WINDOW } from '../../src/net/host-session';
import { createLoopbackNetwork } from '../../src/net/loopback';
import type { ProtocolMessage, SlotAssignment } from '../../src/net/protocol';
import { ROLLBACK_CAPACITY, RollbackSession } from '../../src/net/rollback-session';
import { INPUT_DELAY_TICKS } from '../../src/net/rollback-types';
import type { ConfirmedTick, RollbackSessionOptions, RollbackUpdate } from '../../src/net/rollback-types';
import type { Transport } from '../../src/net/transport';
import { createMatch, hashState, stepMatch } from '../../src/sim';
import * as codec from '../../src/sim/snapshot';
import type { MatchConfig } from '../../src/sim/types';
import fixture from '../fixtures/m1-basic.log.json';

const epoch = 2;
const config = fixture.config as MatchConfig;
const slots: SlotAssignment[] = [
  { peerId: 'host', localSlot: 0, slot: 0 },
  { peerId: 'one', localSlot: 0, slot: 1 },
  { peerId: 'two', localSlot: 0, slot: 2 },
];
const twoPlayers = slots.slice(0, 2);
const tickMs = 17;
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const initial = () => createMatch(config, fixture.seed);

type Filter = (peer: string, message: ProtocolMessage) => boolean;

function game(latencyMs: number, assignments = slots, state = initial()) {
  const network = createLoopbackNetwork({ latencyMs });
  const make = (raw: Transport, callbacks: Partial<RollbackSessionOptions> = {}, ignore?: Filter) => {
    const transport: Transport = {
      ...raw,
      onMessage(callback) {
        return raw.onMessage((peer, message) => {
          if (!ignore?.(peer, message)) callback(peer, message);
        });
      },
    };
    const snapshots: { tick: number; hash: string }[] = [];
    const session = new RollbackSession({
      epoch, transport, hostId: 'host', slots: assignments, codec, state: codec.decode(codec.encode(state)),
      ...callbacks,
      onSnapshot(next) {
        snapshots.push({ tick: next.tick, hash: hashState(next) });
        callbacks.onSnapshot?.(next);
      },
    });
    const confirmed: ConfirmedTick[] = [];
    const rollbacks: number[] = [];
    const rollbackDepths: number[] = [];
    function capture(run: () => RollbackUpdate) {
      const before = session.state.tick;
      const update = run();
      if (update.rollbackTick !== undefined) {
        rollbacks.push(update.rollbackTick);
        rollbackDepths.push(before - update.rollbackTick);
      }
      confirmed.push(...update.confirmed);
      return update;
    }
    return {
      session, raw, snapshots, confirmed, rollbacks, rollbackDepths,
      get confirmedTick() { return Math.max(confirmed.at(-1)?.tick ?? 0, snapshots.at(-1)?.tick ?? 0); },
      step: () => capture(() => session.step()),
      poll: () => capture(() => session.poll()),
    };
  };
  return { connect: network.connect, make };
}

type Node = ReturnType<ReturnType<typeof game>['make']>;

async function run(count: number, ...nodes: Node[]): Promise<void> {
  for (let i = 0; i < count; i++) {
    for (const node of nodes) node.step();
    await wait(tickMs);
    for (const node of nodes) node.poll();
  }
}

async function drain(...nodes: Node[]): Promise<void> {
  await wait(250);
  for (const node of nodes) node.poll();
}

function expectEqualConfirmed(...nodes: Node[]): void {
  for (const node of nodes) {
    expect(node.confirmedTick).toBe(node.session.state.tick);
    expect(hashState(node.session.state)).toBe(hashState(nodes[0].session.state));
    const ticks = node.confirmed.map((record) => record.tick);
    expect(ticks).toEqual([...new Set(ticks)].sort((a, b) => a - b));
  }
}

function input(raw: Transport, throughTick: number, changes: readonly { tick: number; slot: number; input: 0 | 1 | 2 | 3 }[] = []) {
  raw.broadcast({ type: 'input', epoch, throughTick, changes });
}

describe('rollback session', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance'] }));
  afterEach(() => vi.useRealTimers());

  it.each([[30, 2], [100, 6]])('converges after %ims latency (rollback depth %i), with confirmed-only events', async (latency, depth) => {
    const state = initial();
    state.pauseTicksRemaining = 15;
    const room = game(latency, twoPlayers, state);
    const host = room.make(room.connect('host'));
    const guest = room.make(room.connect('one'));
    await run(11, host, guest);
    guest.session.setInput(1, 2);
    await run(69, host, guest);
    await drain(host, guest);
    expect(host.rollbackDepths).toContain(depth);
    expect(host.rollbacks).toContain(11 + INPUT_DELAY_TICKS - 1);
    expect(guest.snapshots).toEqual([]);
    expectEqualConfirmed(host, guest);
    const reference = codec.decode(codec.encode(state));
    expect(host.confirmed).toHaveLength(80);
    for (const record of host.confirmed) {
      expect(record.inputs[1]).toBe(record.tick >= 11 + INPUT_DELAY_TICKS ? 2 : 0);
      expect(record.events).toEqual(stepMatch(reference, record.inputs));
    }
    expect(host.confirmed.flatMap(({ events }) => events).filter(({ type }) => type === 'round-start')).toHaveLength(1);
    expect(guest.confirmed).toEqual(host.confirmed);
    expect(hashState(host.session.state)).toBe(hashState(reference));
  });

  it('continues confirming held keys after a dropped input packet with a zero-player host and observer', async () => {
    const room = game(50, [{ ...slots[0], peerId: 'one' }, { ...slots[1], peerId: 'one' }]);
    let lost = false;
    const host = room.make(room.connect('host'), {}, (_peer, message) => {
      if (!lost && message.type === 'input' && message.changes.some(({ input }) => input === 1)) return (lost = true);
      return false;
    });
    const guest = room.make(room.connect('one'));
    const observerWire = room.connect('watch');
    const observerBroadcast = vi.spyOn(observerWire, 'broadcast');
    const observer = room.make(observerWire);
    await drain(host, guest, observer);
    guest.session.setInput(0, 1);
    await run(85, host, guest, observer);
    await drain(host, guest, observer);
    expect(lost).toBe(true);
    expect(host.confirmed).toHaveLength(85);
    expect(observer.confirmed).toEqual(host.confirmed);
    expect(host.confirmed.at(-1)?.inputs[0]).toBe(1);
    expect(observerBroadcast).not.toHaveBeenCalled();
    expectEqualConfirmed(host, guest, observer);
  });

  it('includes all changes since the last send, and rejects non-owner, wrong-epoch and non-monotonic changes', async () => {
    const room = game(0, twoPlayers);
    const hostWire = room.connect('host');
    const hostBroadcast = vi.spyOn(hostWire, 'broadcast');
    const host = room.make(hostWire);
    const guest = room.connect('one');
    const observer = room.connect('watch');
    expect(() => host.session.setInput(1, 1)).toThrow('not locally owned');
    host.session.setInput(0, 1);
    host.step();
    await wait(34);
    host.session.setInput(0, 0); // tick 3, well outside the next repeat window
    for (let tick = 2; tick <= TICK_REPEAT_WINDOW + 10; tick++) host.step();
    await wait(33);
    const periodic = hostBroadcast.mock.calls.map(([message]) => message).filter(({ type }) => type === 'input');
    expect(periodic.at(-1)).toMatchObject({ throughTick: TICK_REPEAT_WINDOW + 11, changes: [{ tick: 3, slot: 0, input: 0 }] });
    observer.send('host', { type: 'input', epoch, throughTick: 30, changes: [{ tick: 2, slot: 1, input: 2 }] });
    guest.send('host', { type: 'input', epoch: epoch - 1, throughTick: 30, changes: [] });
    guest.send('host', { type: 'input', epoch, changes: [] }); // M4
    await wait(2);
    expect(host.poll().confirmed).toEqual([]);
    input(guest, 4, [
      { tick: 2, slot: 0, input: 2 }, // not owned
      { tick: 3, slot: 1, input: 1 },
      { tick: 2, slot: 1, input: 2 }, // out of sequence even inside this packet
      { tick: 5, slot: 1, input: 3 }, // beyond the finalized range
    ]);
    input(guest, 3, [{ tick: 3, slot: 1, input: 2 }]);
    input(guest, 5, [{ tick: 4, slot: 1, input: 2 }]); // already finalized
    await wait(2);
    expect(host.poll().confirmed.map(({ inputs }) => inputs.slice(0, 2))).toEqual([
      [0, 0], [1, 0], [0, 1], [0, 1], [0, 1],
    ]);
  });

  it('holds the effective watermark at a whole-window gap, retries a lost request, and resends without dropping', async () => {
    const room = game(30, twoPlayers);
    const hostWire = room.connect('host');
    const originalSend = hostWire.send;
    let lostRequest = false;
    const send = vi.spyOn(hostWire, 'send').mockImplementation((peer, message) => {
      if (!lostRequest && message.type === 'resend-request') { lostRequest = true; return; }
      originalSend(peer, message);
    });
    const broadcast = vi.spyOn(hostWire, 'broadcast');
    let blackout = false;
    let lastThrough = 0;
    const host = room.make(hostWire, {}, (peer, message) => {
      if (peer !== 'one' || message.type !== 'input') return false;
      if (blackout) return true;
      lastThrough = message.throughTick ?? lastThrough;
      return false;
    });
    const guestWire = room.connect('one');
    const answer = vi.spyOn(guestWire, 'send');
    const guest = room.make(guestWire);
    await run(8, host, guest);
    blackout = true;
    const gap = lastThrough;
    guest.session.setInput(1, 2);
    await run(ROLLBACK_CAPACITY + 10, host, guest);
    expect(host.confirmedTick).toBe(gap);
    expect(host.session.state.tick).toBe(gap + ROLLBACK_CAPACITY);
    const frontier = host.session.state.tick;
    const watcher = room.connect('watch');
    const snapshots: ProtocolMessage[] = [];
    watcher.onMessage((_peer, message) => { if (message.type === 'snapshot') snapshots.push(message); });
    watcher.send('host', { type: 'snapshot-request', epoch, tick: gap + 1 });
    await wait(65);
    expect(snapshots).toEqual([]);
    watcher.send('host', { type: 'snapshot-request', epoch, tick: gap });
    await wait(65);
    const snapshot = snapshots[0];
    expect(snapshot).toMatchObject({ type: 'snapshot', tick: gap, dropped: [] });
    if (snapshot.type !== 'snapshot') throw new Error('Expected confirmed snapshot');
    expect(codec.decode(snapshot.snapshot).worms[1].prevInput).toBe(0);
    expect(host.session.state.tick).toBe(frontier);
    blackout = false;
    await wait(70);
    expect(lostRequest).toBe(true);
    expect(host.poll().confirmed).toEqual([]);
    expect(host.confirmedTick).toBe(gap);
    expect(host.step().confirmed).toEqual([]);
    expect(host.session.state.tick).toBe(frontier);
    await drain(host, guest);
    expect(send.mock.calls.filter(([, message]) => message.type === 'resend-request').slice(0, 2)).toEqual([
      ['one', { type: 'resend-request', epoch, tick: gap + 1 }],
      ['one', { type: 'resend-request', epoch, tick: gap + 1 }],
    ]);
    expect(answer.mock.calls.some(([peer, message]) => peer === 'host' && message.type === 'input'
      && message.changes.some((change) => change.tick === 8 + INPUT_DELAY_TICKS && change.input === 2))).toBe(true);
    expect(host.rollbacks).toContain(8 + INPUT_DELAY_TICKS - 1);
    expect(broadcast.mock.calls.some(([message]) => message.type === 'peer-drop')).toBe(false);
    const target = Math.max(host.session.state.tick, guest.session.state.tick) + 12;
    for (let i = 0; i < 40 && (host.session.state.tick < target || guest.session.state.tick < target); i++) {
      if (host.session.state.tick < target) host.step();
      if (guest.session.state.tick < target) guest.step();
      await wait(tickMs);
    }
    await drain(host, guest);
    expect(host.confirmedTick).toBe(target);
    expect(host.confirmed.at(-1)?.inputs[1]).toBe(2);
    expectEqualConfirmed(host, guest);
  });

  it('recovers a guest input gap by snapshot and preserves its later local inputs', async () => {
    const room = game(30, slots);
    const host = room.make(room.connect('host'));
    const one = room.make(room.connect('one'));
    let blackout = true;
    const two = room.make(room.connect('two'), {}, (peer, message) =>
      blackout && peer === 'one' && message.type === 'input');
    one.session.setInput(1, 1);
    await run(TICK_REPEAT_WINDOW + 5, host, one, two);
    two.session.setInput(2, 2);
    blackout = false;
    await run(25, host, one, two);
    const target = host.session.state.tick;
    for (let i = 0; i < 30 && two.session.state.tick < target; i++) await run(1, two);
    await drain(host, one, two);
    expect(two.snapshots.length).toBeGreaterThanOrEqual(1);
    expect(two.confirmed.at(-1)?.inputs).toEqual([0, 1, 2]);
    expectEqualConfirmed(host, one, two);
  });

  it('confirms after a lossless late join with a 40-tick guest hitch', async () => {
    const room = game(30);
    const host = room.make(room.connect('host'));
    const one = room.make(room.connect('one'));
    const two = room.make(room.connect('two'));
    await run(8, host, one, two);
    await run(40, host, one);
    expect(host.session.state.tick - two.session.state.tick).toBe(40);

    const lateWire = room.connect('late');
    const send = vi.spyOn(lateWire, 'send');
    const late = room.make(lateWire);
    await drain(host, one, two, late);
    expect(late.snapshots).toHaveLength(1);
    expect(late.snapshots[0].tick).toBe(host.confirmedTick);
    const requests = send.mock.calls.filter(([, message]) => message.type === 'snapshot-request').length;
    await run(600, host, one, two, late);
    expect(send.mock.calls.filter(([, message]) => message.type === 'snapshot-request')).toHaveLength(requests);
    expect(late.snapshots).toHaveLength(1);
    expect(late.confirmedTick).toBeGreaterThan(late.snapshots[0].tick + 60);
    expect(late.confirmed).toEqual(host.confirmed.filter(({ tick }) =>
      tick > late.snapshots[0].tick && tick <= late.confirmedTick));
  });

  it.each([
    { direction: 'guest–guest', gap: 130, heldByHost: false, before: 8 },
    { direction: 'host-held', gap: 35, heldByHost: true, before: 8 },
    { direction: 'guest–guest', gap: 130, heldByHost: false, before: 0 },
    { direction: 'host-held', gap: 35, heldByHost: true, before: 0 },
  ])('delivers every tick and event after a $gap-tick $direction input gap from step $before', async ({
    gap, heldByHost, before,
  }) => {
    const state = initial();
    state.pauseTicksRemaining = 24;
    const room = game(30, slots, state);
    let blackout = false;
    const loseOneInput: Filter = (peer, message) => blackout && peer === 'one' && message.type === 'input';
    const hostWire = room.connect('host');
    const confirmedAtSnapshot: { tick: number; hostTick: number }[] = [];
    const hostSend = hostWire.send;
    vi.spyOn(hostWire, 'send').mockImplementation((peer, message) => {
      if (peer === 'two' && message.type === 'snapshot') {
        confirmedAtSnapshot.push({ tick: message.tick, hostTick: host.confirmedTick });
      }
      hostSend(peer, message);
    });
    const host = room.make(hostWire, {}, (peer, message) => heldByHost && loseOneInput(peer, message));
    const one = room.make(room.connect('one'));
    const twoWire = room.connect('two');
    const request = vi.spyOn(twoWire, 'send');
    const two = room.make(twoWire, {}, loseOneInput);
    await run(before, host, one, two);
    blackout = true;
    one.session.setInput(1, 2);
    await run(gap, host, one, two);
    expect(two.confirmedTick > 0).toBe(before > 0);
    expect(two.confirmedTick).toBeLessThan(24);
    if (heldByHost) expect(host.confirmedTick).toBeLessThan(24);
    else expect(host.confirmedTick).toBeGreaterThan(24);
    const lastDelivered = two.confirmedTick;

    blackout = false;
    const nodes = [host, one, two];
    const target = Math.max(...nodes.map(({ session }) => session.state.tick)) + 75;
    for (let i = 0; i < target && nodes.some(({ session }) => session.state.tick < target); i++) {
      await run(1, ...nodes.filter(({ session }) => session.state.tick < target));
    }
    await drain(...nodes);
    expect(request.mock.calls.find(([, message]) => message.type === 'snapshot-request')).toEqual([
      'host', { type: 'snapshot-request', epoch, tick: lastDelivered },
    ]);
    expect(two.snapshots[0]?.tick).toBe(lastDelivered);
    expect(confirmedAtSnapshot.some(({ tick, hostTick }) => tick < hostTick)).toBe(true);
    expect(host.confirmedTick).toBe(target);
    expect(host.confirmed.map(({ tick }) => tick)).toEqual(Array.from({ length: target }, (_, i) => i + 1));
    expect(host.confirmed[23].events).toContainEqual(expect.objectContaining({ type: 'round-start', tick: 24 }));
    expect(one.confirmed).toEqual(host.confirmed);
    expect(two.confirmed).toEqual(host.confirmed);
    expectEqualConfirmed(...nodes);
  });

  it.each(['leave', 'quit'])('uses the host leave tick after guest %s and catches up a late observer', async (how) => {
    const room = game(30);
    const hostWire = room.connect('host');
    const broadcast = vi.spyOn(hostWire, 'broadcast');
    let ignoreOne = false;
    const host = room.make(hostWire, {}, (peer, message) => ignoreOne && peer === 'one' && message.type === 'input');
    const oneWire = room.connect('one');
    const oneClose = vi.spyOn(oneWire, 'close');
    const one = room.make(oneWire);
    const two = room.make(room.connect('two'));
    one.session.setInput(1, 1);
    await run(16, host, one, two);
    ignoreOne = true;
    await run(14, host, one, two);
    const alreadyDelivered = two.confirmedTick;
    expect(alreadyDelivered).toBeGreaterThan(host.confirmedTick);
    if (how === 'leave') oneWire.close();
    else {
      one.session.quit();
      one.session.quit();
      expect(oneClose).not.toHaveBeenCalled();
      expect(one.step().confirmed).toEqual([]);
    }
    await run(10, host, two);
    const drop = broadcast.mock.calls.map(([message]) => message).find((message) => message.type === 'peer-drop');
    expect(drop).toMatchObject({ type: 'peer-drop', peerId: 'one', changes: [{ tick: 2, slot: 1, input: 1 }] });
    if (!drop) throw new Error('Expected host drop');
    expect(drop.leaveTick).toBeLessThan(alreadyDelivered);
    input(oneWire, 30, [{ tick: 27, slot: 1, input: 2 }]); // ignored even if transport stayed open
    const late = room.make(room.connect('late'));
    await drain(host, two, late);
    const target = host.session.state.tick + 15;
    for (let i = 0; i < 35; i++) {
      await run(1, ...[host, two, late].filter((node) => node.session.state.tick < target));
    }
    await drain(host, two, late);
    expect(two.snapshots[0]?.tick).toBeGreaterThanOrEqual(alreadyDelivered);
    expect(host.confirmed.find(({ tick }) => tick === drop.leaveTick)?.inputs[1]).toBe(1);
    expect(host.confirmed.find(({ tick }) => tick === drop.leaveTick + 1)?.inputs[1]).toBe(0);
    expect(late.snapshots.length).toBeGreaterThanOrEqual(1);
    expectEqualConfirmed(host, two, late);
  });

  it('rolls back unconfirmed post-drop predictions at each peer’s own frontier', async () => {
    const room = game(30);
    const host = room.make(room.connect('host'));
    const one = room.make(room.connect('one'));
    const two = room.make(room.connect('two'));
    one.session.setInput(1, 1);
    await run(8, host, one, two);
    await run(12, host, two);
    await run(5, two);
    const depths = [host.session.state.tick, two.session.state.tick];
    one.raw.close();
    host.poll();
    await drain(host, two);
    expect(host.rollbacks.at(-1)).toBe(9);
    expect(two.rollbacks.at(-1)).toBe(9);
    expect([host.rollbackDepths.at(-1), two.rollbackDepths.at(-1)]).toEqual(depths.map((tick) => tick - 9));
    await run(5, host);
    await drain(host, two);
    expectEqualConfirmed(host, two);
  });

  it('repeats a peer-drop when one guest loses the first copy', async () => {
    const room = game(30);
    const hostWire = room.connect('host');
    const broadcast = vi.spyOn(hostWire, 'broadcast');
    const host = room.make(hostWire);
    const one = room.make(room.connect('one'));
    const dropsAtTwo: ProtocolMessage[] = [];
    const two = room.make(room.connect('two'), {}, (peer, message) => {
      if (peer !== 'host' || message.type !== 'peer-drop') return false;
      dropsAtTwo.push(message);
      return dropsAtTwo.length === 1;
    });
    one.session.setInput(1, 1);
    await run(20, host, one, two);
    one.raw.close();
    await run(10, host, two);
    expect(dropsAtTwo).toHaveLength(1);
    expect(two.confirmedTick).toBeLessThan(host.confirmedTick);
    await run(45, host, two);
    await drain(host, two);
    expect(dropsAtTwo.length).toBeGreaterThanOrEqual(2);
    expect(dropsAtTwo[1]).toEqual(dropsAtTwo[0]);
    expect(host.confirmedTick).toBe(75);
    expect(two.confirmed).toEqual(host.confirmed);
    expectEqualConfirmed(host, two);
    host.session.dispose();
    const count = broadcast.mock.calls.length;
    await wait(600);
    expect(broadcast).toHaveBeenCalledTimes(count);
  });

  it('retries a guest match-quit after disposal when the first copy is lost', async () => {
    const room = game(30);
    let receivedQuits = 0;
    const host = room.make(room.connect('host'), {}, (peer, message) =>
      peer === 'one' && message.type === 'match-quit' && ++receivedQuits === 1);
    const oneWire = room.connect('one');
    const send = vi.spyOn(oneWire, 'send');
    const close = vi.spyOn(oneWire, 'close');
    const one = room.make(oneWire);
    const two = room.make(room.connect('two'));
    await run(20, host, one, two);
    one.session.quit();
    one.session.quit();
    expect(one.step().confirmed).toEqual([]);
    expect(send).toHaveBeenCalledExactlyOnceWith('host', { type: 'match-quit', epoch });
    await run(35, host, two);
    await drain(host, two);
    expect(send.mock.calls).toEqual(Array.from({ length: 3 }, () => ['host', { type: 'match-quit', epoch }]));
    expect(close).not.toHaveBeenCalled();
    expect(receivedQuits).toBe(3);
    expect(host.confirmedTick).toBe(55);
    expect(two.confirmed).toEqual(host.confirmed);
    expectEqualConfirmed(host, two);
  });

  it('honors shared pause, the guest grace period and countdown, including a late observer and host leave', async () => {
    const room = game(30, twoPlayers);
    const pause = vi.fn();
    const resume = vi.fn();
    const continued = vi.fn();
    const onHostLeave = vi.fn();
    const host = room.make(room.connect('host'));
    const oneWire = room.connect('one');
    const outgoing = vi.spyOn(oneWire, 'broadcast');
    const one = room.make(oneWire, { onPause: pause, onResume: resume, onContinue: continued, onHostLeave });
    await run(8, host, one);
    one.session.pause(['Guest']);
    host.session.pause(['Host']);
    await wait(40);
    expect(pause).toHaveBeenCalledExactlyOnceWith(['Host']);
    one.session.requestResume();
    await run(10, host, one);
    expect(resume).not.toHaveBeenCalled();
    expect(host.session.state.tick).toBe(8);
    expect(one.session.state.tick).toBe(8);
    expect(outgoing.mock.calls.filter(([message]) => message.type === 'input').length).toBeGreaterThan(6);
    await wait(GUEST_RESUME_GRACE_MS);
    one.session.requestResume();
    await wait(100);
    expect(resume).toHaveBeenCalledExactlyOnceWith(RESUME_COUNTDOWN_MS);
    const latePause = vi.fn();
    const lateResume = vi.fn();
    const late = room.make(room.connect('watch'), { onPause: latePause, onResume: lateResume });
    await drain(host, one, late);
    expect(latePause).toHaveBeenCalledExactlyOnceWith(['Host']);
    expect(lateResume.mock.calls[0][0]).toBeLessThan(RESUME_COUNTDOWN_MS);
    expect(late.session.state.tick).toBe(8);
    expect(continued).not.toHaveBeenCalled();
    await wait(RESUME_COUNTDOWN_MS);
    expect(continued).toHaveBeenCalledOnce();
    await run(10, host, one, late);
    await drain(host, one, late);
    expectEqualConfirmed(host, one, late);
    host.raw.close();
    host.session.dispose();
    expect(onHostLeave).toHaveBeenCalledOnce();
    expect(one.step().confirmed).toEqual([]);
    expect(one.session.state.tick).toBe(18);
  });

  it.each(['pause', 'resume', 'resume through countdown'])('recovers when the guest loses %s', async (loss) => {
    const room = game(30, twoPlayers);
    const hostContinued = vi.fn();
    const host = room.make(room.connect('host'), { onContinue: hostContinued });
    const pause = vi.fn();
    const resume = vi.fn();
    const continued = vi.fn();
    let lost = 0;
    const guest = room.make(room.connect('one'), { onPause: pause, onResume: resume, onContinue: continued },
      (peer, message) => {
        if (peer !== 'host') return false;
        if ((message.type === loss && lost === 0)
          || (loss === 'resume through countdown' && message.type === 'resume'
            && (message.countdownMs !== 1 || hostContinued.mock.calls.length === 0))) {
          lost++;
          return true;
        }
        return false;
      });
    await run(22, host, guest);
    host.session.pause(['Host']);
    await wait(150);
    expect(pause).toHaveBeenCalledExactlyOnceWith(['Host']);
    await run(5, host, guest);
    expect(host.session.state.tick).toBe(22);
    expect(guest.session.state.tick).toBe(22);

    host.session.resume();
    await wait(150);
    if (loss === 'resume through countdown') expect(resume).not.toHaveBeenCalled();
    else {
      expect(resume).toHaveBeenCalledOnce();
      expect(resume.mock.calls[0][0]).toBeGreaterThan(1);
      if (loss === 'resume') expect(resume.mock.calls[0][0]).toBeLessThan(RESUME_COUNTDOWN_MS);
    }
    expect(continued).not.toHaveBeenCalled();
    await wait(RESUME_COUNTDOWN_MS + 100);
    expect(pause).toHaveBeenCalledOnce();
    expect(resume).toHaveBeenCalledOnce();
    if (loss === 'resume through countdown') {
      expect(lost).toBeGreaterThan(1);
      expect(resume).toHaveBeenCalledWith(1);
    } else expect(lost).toBe(1);
    expect(continued).toHaveBeenCalledOnce();
    await run(20, host, guest);
    await drain(host, guest);
    expect(host.confirmedTick).toBe(42);
    expect(guest.confirmed).toEqual(host.confirmed);
    expectEqualConfirmed(host, guest);
  });

  it('recovers a confirmed hash mismatch without redelivering ticks', async () => {
    const room = game(30, twoPlayers);
    const host = room.make(room.connect('host'));
    let suppressHost = false;
    const guest = room.make(room.connect('one'), {}, (_peer, message) => suppressHost && message.type === 'input');
    await run(57, host, guest);
    guest.session.state.rngState++;
    suppressHost = true;
    await run(9, host, guest);
    expect(guest.confirmedTick).toBeLessThan(60);
    suppressHost = false;
    for (let i = 0; i < 15; i++) await run(1, ...[host, guest].filter((node) => node.session.state.tick < 74));
    await drain(host, guest);
    expect(guest.snapshots[0]?.tick).toBeGreaterThanOrEqual(60);
    expect(guest.confirmed.some(({ tick }) => tick === 60)).toBe(false);
    expectEqualConfirmed(host, guest);
  });

  it('aborts the match on host quit without leaving the room or reporting a host disconnect', async () => {
    const room = game(30, twoPlayers);
    const hostWire = room.connect('host');
    const broadcast = vi.spyOn(hostWire, 'broadcast');
    const close = vi.spyOn(hostWire, 'close');
    const host = room.make(hostWire);
    const onHostLeave = vi.fn();
    const guest = room.make(room.connect('one'), { onHostLeave });
    await run(8, host, guest);
    host.session.quit();
    host.session.quit();
    await drain(guest);
    expect(broadcast.mock.calls.filter(([message]) => message.type === 'abort')).toEqual([[{ type: 'abort', epoch }]]);
    expect(close).not.toHaveBeenCalled();
    expect(onHostLeave).not.toHaveBeenCalled();
    expect(host.step().confirmed).toEqual([]);
    expect(guest.step().confirmed).toEqual([]);
    expect(guest.session.state.tick).toBe(8);
  });

  it.each([true, false])('stops at a predicted match-end, then confirms or rolls back (real: %s)', async (real) => {
    const state = createMatch({ ...config, slots: config.slots.slice(0, 2) }, fixture.seed);
    const [winner, steerer] = state.worms;
    state.phase = 'running';
    state.pauseTicksRemaining = 0;
    winner.score = 9;
    winner.position = { x: 400, y: 400, z: 0 };
    winner.heading = { x: 1, y: 0, z: 0 };
    steerer.position = { x: 100, y: steerer.headRadius + 0.5, z: 0 };
    steerer.heading = { x: Math.sqrt(1 - 0.18 ** 2), y: -0.18, z: 0 };
    steerer.turnRate = 15;
    const room = game(30, twoPlayers, state);
    const host = room.make(room.connect('host'));
    const remote = room.connect('one');
    await run(6, host);
    expect(host.session.state).toMatchObject({ tick: 2, phase: 'match-end' });
    expect(host.confirmed).toEqual([]);
    input(remote, 4, real ? [] : [{ tick: 2, slot: 1, input: 1 }]);
    await run(6, host);
    const events = host.confirmed.flatMap((record) => record.events);
    if (real) {
      expect(events).toContainEqual({ type: 'match-end', tick: 2, winner: 0 });
      expect(events.filter(({ type }) => type === 'match-end')).toHaveLength(1);
      expect(host.session.state.tick).toBe(2);
    } else {
      expect(events).toEqual([]);
      expect(host.rollbacks).toEqual([1]);
      expect(host.session.state.phase).toBe('running');
      expect(host.session.state.tick).toBeGreaterThan(2);
    }
  });
});
