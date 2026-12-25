import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import { hashState } from '../../src/sim';
import { createLoopbackNetwork } from '../../src/net/loopback';
import {
  buildControllerUrl, buildRoomUrl, generatePhoneRoomCode, MAX_COMPUTER_NAME_LENGTH, normalizeComputerName,
  parseControllerUrl, parseRoomUrl, readMatchEpoch,
} from '../../src/net/protocol';
import type { MatchMessage } from '../../src/net/protocol';
import { jsonSnapshot } from '../support/json-snapshot';

describe('computer names', () => {
  it('strips controls, collapses whitespace and rejects empty or non-string names', () => {
    expect(normalizeComputerName('  Lazy\u0000  \u00a0 Worm\u0085  ')).toBe('Lazy Worm');
    for (const invalid of ['  \u0001  ', undefined, null, 42, {}]) {
      expect(normalizeComputerName(invalid)).toBe('');
    }
  });

  it('caps names at 24 characters without splitting Unicode or leaving trailing space', () => {
    expect(MAX_COMPUTER_NAME_LENGTH).toBe(24);
    expect(normalizeComputerName('🐛'.repeat(25))).toBe('🐛'.repeat(24));
    const word = 'x'.repeat(23);
    expect(normalizeComputerName(`${word} extra`)).toBe(word);
  });
});

describe('online URLs', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('generates a short unambiguous phone room code from uniformly mapped random bytes', () => {
    const getRandomValues = vi.fn((bytes: Uint8Array) => {
      bytes.set([0, 1, 7, 8, 30, 31]);
      return bytes;
    });
    vi.stubGlobal('crypto', { getRandomValues });
    const room = generatePhoneRoomCode();
    expect(room).toBe('239AYZ');
    expect(room).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
    expect(getRandomValues).toHaveBeenCalledOnce();
    expect(getRandomValues.mock.calls[0][0]).toHaveLength(6);
    const url = buildControllerUrl('https://example.test/pune/index.html', room, 3);
    expect(url).toBe('https://example.test/pune/controller/index.html?room=239AYZ&slot=3');
    expect(parseControllerUrl(url)).toEqual({ room, slot: 3 });
    getRandomValues.mockImplementation((bytes) => {
      bytes.set([32, 33, 39, 40, 254, 255]);
      return bytes;
    });
    expect(generatePhoneRoomCode()).toBe(room);
  });

  it.each([
    'https://example.test/pune2/',
    'https://example.test/pune2/index.html?old=yes#fragment',
    'http://localhost:5173/',
    'tauri://localhost/index.html',
  ])('round trips room and controller links from %s', (page) => {
    const roomUrl = buildRoomUrl(page, 'a b/&');
    expect(parseRoomUrl(roomUrl)).toBe('a b/&');
    for (const slot of [0, 7]) {
      const url = buildControllerUrl(page, 'a b/&', slot);
      expect(parseControllerUrl(url)).toEqual({ room: 'a b/&', slot });
      expect(new URL(url).pathname).toBe(new URL('controller/index.html', page).pathname);
    }
    expect(new URL(roomUrl).pathname).toBe(new URL(page).pathname);
  });

  it('rejects missing rooms, invalid URLs and invalid zero-based slots', () => {
    expect(parseRoomUrl('not a url')).toBeNull();
    expect(parseRoomUrl('https://example.test/?room=%20')).toBeNull();
    expect(() => buildRoomUrl('https://example.test/', '  ')).toThrow();
    for (const raw of ['', '-1', '8', '1.0', '01', 'NaN']) {
      expect(parseControllerUrl(`https://example.test/controller/?room=x&slot=${raw}`)).toBeNull();
    }
    expect(parseControllerUrl('https://example.test/controller/?slot=0')).toBeNull();
    for (const slot of [-1, 8, 0.5, NaN]) {
      expect(() => buildControllerUrl('https://example.test/', 'x', slot)).toThrow();
    }
  });
});

describe('match protocol', () => {
  const state = createFixture();
  const messages: MatchMessage[] = [
    { type: 'start', epoch: 1, seed: 1, config: state.config, slots: [] },
    { type: 'input', epoch: 1, changes: [] },
    { type: 'ticks', epoch: 1, ticks: [] },
    { type: 'hash', epoch: 1, tick: 0, hash: hashState(state) },
    { type: 'snapshot-request', epoch: 1, tick: 0 },
    { type: 'snapshot', epoch: 1, tick: 0, snapshot: jsonSnapshot.encode(state) },
    { type: 'abort', epoch: 1 },
  ];

  it.each(messages)('validates the epoch on $type', ({ epoch, ...payload }) => {
    expect(readMatchEpoch({ ...payload, epoch })).toBe(1);
    expect(readMatchEpoch(payload)).toBeUndefined();
    for (const invalid of ['1', null, 0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(readMatchEpoch({ ...payload, epoch: invalid })).toBeUndefined();
    }
  });
});

describe('loopback transport', () => {
  afterEach(() => vi.useRealTimers());

  it('delivers targeted and broadcast copies after latency, and reports joins and leaves', async () => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork({ latencyMs: 100, random: () => 0.5 });
    const a = network.connect('a');
    const joinedA = vi.fn();
    const leftA = vi.fn();
    a.onPeerJoin(joinedA);
    a.onPeerLeave(leftA);
    const b = network.connect('b');
    const joinedB = vi.fn();
    const receivedB = vi.fn();
    b.onPeerJoin(joinedB);
    b.onMessage(receivedB);
    const c = network.connect('c');
    expect([a.selfId, b.selfId, c.selfId]).toEqual(['a', 'b', 'c']);
    const receivedC = vi.fn();
    c.onMessage(receivedC);
    await vi.runAllTicks();
    expect(joinedA.mock.calls).toEqual([['b'], ['c']]);
    expect(joinedB.mock.calls).toEqual([['c'], ['a']]);
    const changes: { tick: number; slot: number; input: 1 }[] = [{ tick: 3, slot: 0, input: 1 }];
    a.broadcast({ type: 'input', epoch: 1, changes });
    a.send(b.selfId, { type: 'controller-join', slot: 0 });
    changes[0].tick = 4;
    await vi.advanceTimersByTimeAsync(99);
    expect(receivedB).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(receivedB.mock.calls).toEqual([
      ['a', { type: 'input', epoch: 1, changes: [{ tick: 3, slot: 0, input: 1 }] }],
      ['a', { type: 'controller-join', slot: 0 }],
    ]);
    expect(receivedC).toHaveBeenCalledOnce();
    b.close();
    b.close();
    expect(b.selfId).toBe('b');
    expect(leftA).toHaveBeenCalledOnce();
    expect(leftA).toHaveBeenCalledWith('b');
    a.close();
    c.close();
  });

  it('applies independent loss and cancels in-flight messages from departed peers', async () => {
    vi.useFakeTimers();
    const random = vi.fn().mockReturnValueOnce(0.1).mockReturnValue(0.9);
    const network = createLoopbackNetwork({ latencyMs: 20, loss: 0.5, random });
    const a = network.connect('a');
    const b = network.connect('b');
    const receive = vi.fn();
    const unsubscribe = b.onMessage(receive);
    a.send('b', { type: 'controller-join', slot: 1 });
    a.send('b', { type: 'controller-join', slot: 2 });
    await vi.advanceTimersByTimeAsync(20);
    expect(receive).toHaveBeenCalledOnce();
    expect(receive).toHaveBeenCalledWith('a', { type: 'controller-join', slot: 2 });
    a.send('b', { type: 'controller-join', slot: 3 });
    a.close();
    await vi.advanceTimersByTimeAsync(20);
    expect(receive).toHaveBeenCalledOnce();
    unsubscribe();
    b.close();
  });
});

describe('JSON snapshot stub', () => {
  it('copies complete plain state without changing the state hash', () => {
    const state = createFixture();
    const restored = jsonSnapshot.decode(jsonSnapshot.encode(state));
    expect(restored).toEqual(state);
    expect(restored).not.toBe(state);
    expect(restored.worms[0]).not.toBe(state.worms[0]);
    expect(hashState(restored)).toBe(hashState(state));
  });
});
