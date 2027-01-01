import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClientLobby, createHostLobby } from '../../src/net/lobby';
import { createLoopbackNetwork } from '../../src/net/loopback';
import type { LobbyView, ProtocolMessage } from '../../src/net/protocol';
import { ARENA_HEIGHT, ARENA_WIDTH } from '../../src/sim/constants';
import { createMatch } from '../../src/sim/match';
import type { MatchConfig, PlayerSlot } from '../../src/sim/types';
import { colorHue, hueColor, hueDistance, snapHue } from '../../src/ui/hue';
import { defaultSettings } from '../../src/ui/settings';

function slots(indices: number[], hues?: number[]): PlayerSlot[] {
  return defaultSettings().slots.map((player, index) => ({
    ...player,
    active: indices.includes(index),
    color: hues?.[index] === undefined ? player.color : hueColor(hues[index]),
  }));
}

function config(players: PlayerSlot[]): MatchConfig {
  return {
    arenaMode: 'walls', arenaWidth: ARENA_WIDTH, arenaHeight: ARENA_HEIGHT, obstacles: false,
    startMode: 'random', aimDurationTicks: 120, speedPercent: 100,
    gapSizePercent: 100, gapFrequencyPercent: 100,
    bonuses: { enabled: false, kinds: [] }, slots: players,
  };
}

async function deliver(): Promise<void> {
  await vi.runAllTimersAsync();
}

describe('host-authoritative lobby over loopback', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it.each(['rollback', 'host'] as const)('publishes %s to guests and late observers, including rematches', async (mode) => {
    const network = createLoopbackNetwork();
    const host = createHostLobby(network.connect('host'), 'r', config(slots([0])), {}, undefined, mode);
    const onStart = vi.fn();
    const guest = createClientLobby(network.connect('guest'), 'r', slots([0]), { onStart });
    const joined = guest.join();
    await deliver();
    await joined;
    expect(guest.getView()?.netMode).toBe(mode);
    const start = host.start(42);
    await deliver();
    expect(start.netMode).toBe(mode);
    expect(onStart).toHaveBeenLastCalledWith(expect.objectContaining({ netMode: mode }));
    const lateStart = vi.fn();
    const observer = createClientLobby(network.connect('observer'), 'r', slots([]), { onStart: lateStart });
    const watching = observer.join();
    await deliver();
    await watching;
    expect(lateStart).toHaveBeenCalledWith(expect.objectContaining({ netMode: mode }));
    host.endMatch();
    host.setNetMode(mode === 'host' ? 'rollback' : 'host');
    await deliver();
    expect(guest.getView()?.netMode).toBe(mode === 'host' ? 'rollback' : 'host');
    guest.leave();
    observer.leave();
    host.leave();
  });

  it('publishes host, guest and mid-match observer renames in join order without changing slots', async () => {
    const network = createLoopbackNetwork();
    const onView = vi.fn();
    const host = createHostLobby(network.connect('host'), 'r', config(slots([0])), { onView }, '  Host   Nest  ');
    const guest = createClientLobby(network.connect('guest'), 'r', slots([2]), {}, 'Guest Nest');
    const joinGuest = guest.join();
    await deliver();
    await joinGuest;

    host.setComputerName('Host Burrow');
    guest.setComputerName('Guest Burrow');
    await deliver();
    const lobbyNames = [
      { peerId: 'host', name: 'Host Burrow' },
      { peerId: 'guest', name: 'Guest Burrow' },
    ];
    expect(guest.getView()?.computers).toEqual(lobbyNames);
    host.setSettings({ ...config(slots([0])), speedPercent: 125 });
    await deliver();
    expect(guest.getView()?.computers).toEqual(lobbyNames);
    host.start(42);
    await deliver();
    expect(guest.getView()?.computers).toEqual(lobbyNames);
    const players = host.getView().players;

    const observer = createClientLobby(network.connect('watcher'), 'r', slots([]), {}, 'Watching Nest');
    const joinObserver = observer.join();
    await deliver();
    await joinObserver;
    observer.setComputerName('  Quiet\u0000   Watcher  ');
    // The already-playing guest and host can also rename while locked.
    guest.setComputerName('x'.repeat(30));
    host.setComputerName('Host Tower');
    await deliver();
    const matchNames = [
      { peerId: 'host', name: 'Host Tower' },
      { peerId: 'guest', name: 'x'.repeat(24) },
      { peerId: 'watcher', name: 'Quiet Watcher' },
    ];
    for (const view of [host.getView(), guest.getView(), observer.getView()]) {
      expect(view).toMatchObject({ computers: matchNames, matchRunning: true, players });
    }
    expect(onView).toHaveBeenLastCalledWith(host.getView());
    host.endMatch();
    await deliver();
    expect(observer.getView()).toMatchObject({ computers: matchNames, matchRunning: false, players });
    observer.leave();
    await deliver();
    expect(guest.getView()?.computers).toEqual(matchNames.slice(0, 2));
    guest.leave();
    host.leave();
  });

  it('resends one rename when the first roster acknowledges an older in-flight join name', async () => {
    const network = createLoopbackNetwork({ latencyMs: 50 });
    const host = createHostLobby(network.connect('host'), 'r', config(slots([0])));
    const transport = network.connect('guest');
    const send = vi.spyOn(transport, 'send');
    const guest = createClientLobby(transport, 'r', slots([]), {}, 'Old Nest');
    const joined = guest.join();
    await vi.advanceTimersByTimeAsync(50);
    expect(host.getView().computers?.at(-1)?.name).toBe('Old Nest');
    guest.setComputerName('New Nest');
    expect(send).not.toHaveBeenCalled();
    await deliver();
    await joined;
    expect(send).toHaveBeenCalledExactlyOnceWith('host', { type: 'computer-name', name: 'New Nest' });
    expect(guest.getView()?.computers?.at(-1)?.name).toBe('New Nest');
    guest.leave();
    host.leave();
  });

  it('uses the latest name on a join retry and publishes a changed repeated join to other peers', async () => {
    const network = createLoopbackNetwork({ latencyMs: 50 });
    const onView = vi.fn();
    const host = createHostLobby(network.connect('host'), 'r', config(slots([0])), { onView });
    const earlier = createClientLobby(network.connect('earlier'), 'r', slots([]));
    const earlierJoin = earlier.join();
    await deliver();
    await earlierJoin;
    const transport = network.connect('guest');
    const send = vi.spyOn(transport, 'broadcast');
    const guest = createClientLobby(transport, 'r', slots([]), {}, 'First Nest');
    const joined = guest.join();
    await vi.advanceTimersByTimeAsync(50);
    onView.mockClear();
    guest.setComputerName('Latest Nest');
    const newcomer = network.connect('newcomer');
    expect(send).toHaveBeenLastCalledWith({ type: 'join', players: [], computer: 'Latest Nest' });
    await deliver();
    await joined;
    expect(earlier.getView()?.computers).toEqual([
      { peerId: 'host', name: 'Unnamed computer' },
      { peerId: 'earlier', name: 'Unnamed computer' },
      { peerId: 'guest', name: 'Latest Nest' },
    ]);
    expect(onView).toHaveBeenCalledExactlyOnceWith(host.getView());
    newcomer.close();
    guest.leave();
    earlier.leave();
    host.leave();
  });

  it('defaults blank or missing join names and ignores invalid or non-member renames', async () => {
    const network = createLoopbackNetwork();
    const onView = vi.fn();
    const host = createHostLobby(network.connect('host'), 'r', config(slots([0])), { onView });
    const member = network.connect('member');
    const legacy = network.connect('legacy');
    const stranger = network.connect('stranger');
    member.send('host', { type: 'join', players: [], computer: '  ' });
    legacy.send('host', { type: 'join', players: [] });
    await deliver();
    expect(host.getView().computers).toEqual(['host', 'member', 'legacy'].map((peerId) => ({
      peerId, name: 'Unnamed computer',
    })));
    onView.mockClear();
    member.send('host', { type: 'computer-name', name: '  \u0000 ' });
    member.send('host', { type: 'computer-name', name: 123 } as unknown as ProtocolMessage);
    stranger.send('host', { type: 'computer-name', name: 'Not a member' });
    host.setComputerName('');
    await deliver();
    expect(onView).not.toHaveBeenCalled();
    expect(host.getView().computers?.map(({ name }) => name)).toEqual(Array(3).fill('Unnamed computer'));
    member.close();
    legacy.close();
    stranger.close();
    host.leave();
  });

  it('readmits the same peer as a player in the lobby after leaving', async () => {
    const network = createLoopbackNetwork();
    const host = createHostLobby(network.connect('host'), 'room', config(slots([0])));
    const first = createClientLobby(network.connect('guest'), 'room', slots([0]));
    const joined = first.join();
    await deliver();
    await joined;
    first.leave();
    expect(host.getView().players.map(({ peerId }) => peerId)).toEqual(['host']);
    const returning = createClientLobby(network.connect('guest'), 'room', slots([1]));
    const rejoined = returning.join();
    await deliver();
    await rejoined;
    expect(host.getView().players.map(({ peerId, localSlot }) => [peerId, localSlot]))
      .toEqual([['host', 0], ['guest', 1]]);
    returning.leave();
    host.leave();
  });

  it('replays the current match to a returning observer without its former slot ownership', async () => {
    const network = createLoopbackNetwork();
    const host = createHostLobby(network.connect('host'), 'room', config(slots([0])));
    const guest = createClientLobby(network.connect('guest'), 'room', slots([0]));
    const joined = guest.join();
    await deliver();
    await joined;
    const start = host.start(42);
    expect(start.slots.map(({ peerId }) => peerId)).toEqual(['host', 'guest']);
    guest.leave();

    const onStart = vi.fn();
    const observer = createClientLobby(network.connect('guest'), 'room', slots([]), { onStart });
    const rejoined = observer.join();
    await deliver();
    await rejoined;
    expect(observer.getView()?.observers).toEqual([{ peerId: 'guest' }]);
    expect(onStart).toHaveBeenCalledExactlyOnceWith({
      ...start, slots: start.slots.filter(({ peerId }) => peerId !== 'guest'),
    });
    observer.leave();
    host.leave();
  });

  it('creates a room, joins multiple local players and publishes host settings', async () => {
    const network = createLoopbackNetwork();
    const hostView = vi.fn();
    const host = createHostLobby(network.connect('host'), 'room', config(slots([0])), { onView: hostView });
    expect(host.getView().players.map(({ peerId, localSlot, slot }) => [peerId, localSlot, slot]))
      .toEqual([['host', 0, 0]]);
    const onView = vi.fn();
    const client = createClientLobby(network.connect('guest'), 'room', slots([0, 2, 5]), { onView });
    const joined = client.join();
    await deliver();
    await joined;
    expect(client.getView()).toEqual(host.getView());
    expect(host.getView().players.map(({ peerId, localSlot, slot }) => [peerId, localSlot, slot])).toEqual([
      ['host', 0, 0], ['guest', 0, 1], ['guest', 2, 2], ['guest', 5, 3],
    ]);
    expect(onView).toHaveBeenCalled();
    expect(hostView).toHaveBeenCalled();

    host.setSettings({ ...config(slots([0])), arenaMode: 'wrap-around', speedPercent: 125 });
    await deliver();
    expect(client.getView()?.settings).toMatchObject({ arenaMode: 'wrap-around', speedPercent: 125 });
    expect(client.getView()?.settings.slots.filter((player) => player.active)).toHaveLength(4);
    const edited = slots([0, 4]).map((player, index) => index === 0 ? { ...player, name: 'New name' } : player);
    host.setSettings(config(edited));
    await deliver();
    expect(client.getView()?.players.map(({ peerId, localSlot, slot }) => [peerId, localSlot, slot])).toEqual([
      ['host', 0, 0], ['guest', 0, 1], ['guest', 2, 2], ['guest', 5, 3], ['host', 4, 4],
    ]);
    expect(client.getView()?.settings.slots[0].name).toBe('New name');
    client.leave();
    host.leave();
  });

  it('refuses overflow atomically, frees slots on leave and reuses holes without moving peers', async () => {
    const network = createLoopbackNetwork();
    const host = createHostLobby(network.connect('host'), 'r', config(slots([0, 1])));
    const a = createClientLobby(network.connect('a'), 'r', slots([0, 1, 2]));
    const b = createClientLobby(network.connect('b'), 'r', slots([0, 1]));
    const first = a.join();
    const second = b.join();
    await deliver();
    await Promise.all([first, second]);
    const before = host.getView();
    const c = createClientLobby(network.connect('c'), 'r', slots([0, 1]));
    const rejected = expect(c.join()).rejects.toThrow('Lobby is full.');
    await deliver();
    await rejected;
    expect(host.getView()).toEqual(before);
    a.leave();
    await deliver();
    expect(host.getView().players.map(({ slot }) => slot)).toEqual([0, 1, 5, 6]);
    const retry = c.join();
    await deliver();
    await retry;
    expect(host.getView().players.map(({ peerId, slot }) => [peerId, slot])).toEqual([
      ['host', 0], ['host', 1], ['c', 2], ['c', 3], ['b', 5], ['b', 6],
    ]);
    b.leave();
    c.leave();
    host.leave();
  });

  it('snaps colliding defaults, preserves legal colors and never rejects for color spacing', async () => {
    const network = createLoopbackNetwork();
    const host = createHostLobby(network.connect('host'), 'r', config(slots([0, 1])));
    const guest = createClientLobby(network.connect('guest'), 'r', slots([0, 1, 2, 3]));
    const joined = guest.join();
    await deliver();
    await joined;
    const roster = host.getView().players;
    const hues = roster.map(({ player }) => colorHue(player.color));
    expect(roster[0].player.color).toBe(defaultSettings().slots[0].color);
    expect(hues[2]).toBe(snapHue(0, [0, 180]));
    expect(hues[3]).toBe(snapHue(180, hues.slice(0, 3)));
    for (let i = 0; i < hues.length; i++) {
      for (let j = i + 1; j < hues.length; j++) expect(hueDistance(hues[i], hues[j])).toBeGreaterThanOrEqual(30);
    }
    guest.leave();
    host.leave();
  });

  it('records the actual collision owner even when a vacant global slot precedes them', async () => {
    const network = createLoopbackNetwork();
    const hostPlayers = slots([0], [240]);
    hostPlayers[0] = { ...hostPlayers[0], name: 'Blue host' };
    const host = createHostLobby(network.connect('host'), 'r', config(hostPlayers));
    const first = createClientLobby(network.connect('first'), 'r', slots([0], [0]));
    const firstJoin = first.join();
    await deliver();
    await firstJoin;
    const edited = slots([0, 1], [240, 180]);
    edited[0] = hostPlayers[0];
    edited[1] = { ...edited[1], name: 'Cyan owner' };
    host.setSettings(config(edited));
    await deliver();
    first.leave();
    await deliver();
    const guest = createClientLobby(network.connect('guest'), 'r', slots([3], [0, 0, 0, 180]));
    const join = guest.join();
    await deliver();
    await join;
    const entry = guest.getView()!.players.find(({ peerId }) => peerId === 'guest')!;
    expect(entry.slot).toBe(1);
    expect(entry.colorConflictName).toBe('Cyan owner');
    expect(colorHue(entry.player.color)).toBe(snapHue(180, [240, 180]));
    host.setSettings(config(hostPlayers));
    await deliver();
    expect(guest.getView()!.players.find(({ peerId }) => peerId === 'guest')!.colorConflictName)
      .toBe('Cyan owner');
    guest.leave();
    host.leave();
  });

  it('identifies an earlier guest as the owner of a colliding choice', async () => {
    const network = createLoopbackNetwork();
    const host = createHostLobby(network.connect('host'), 'r', config(slots([0], [240])));
    const earlierSlots = slots([0], [0]);
    earlierSlots[0] = { ...earlierSlots[0], name: 'Earlier guest' };
    const earlier = createClientLobby(network.connect('earlier'), 'r', earlierSlots);
    const first = earlier.join();
    await deliver();
    await first;
    const later = createClientLobby(network.connect('later'), 'r', slots([0], [0]));
    const second = later.join();
    await deliver();
    await second;
    expect(later.getView()!.players.find(({ peerId }) => peerId === 'later')).toMatchObject({
      colorConflictName: 'Earlier guest', player: { color: hueColor(snapHue(0, [240, 0])) },
    });
    earlier.leave();
    await deliver();
    expect(later.getView()!.players.find(({ peerId }) => peerId === 'later')!.colorConflictName)
      .toBe('Earlier guest');
    later.leave();
    host.leave();
  });

  it('accepts eight players and uses the max-min fallback when no 30-degree hue exists', async () => {
    const network = createLoopbackNetwork();
    const host = createHostLobby(network.connect('host'), 'r',
      config(slots([0, 1, 2, 3, 4, 5], [0, 51, 102, 153, 204, 255])));
    const seventh = createClientLobby(network.connect('seven'), 'r', slots([0], [306]));
    const joinSeven = seventh.join();
    await deliver();
    await joinSeven;
    const taken = host.getView().players.map(({ player }) => colorHue(player.color));
    expect(taken).toEqual([0, 51, 102, 153, 204, 255, 306]);
    expect(Math.max(...Array.from({ length: 360 }, (_, hue) =>
      Math.min(...taken.map((other) => hueDistance(hue, other)))))).toBeLessThan(30);
    const eighth = createClientLobby(network.connect('eight'), 'r', slots([0]));
    const joinEight = eighth.join();
    await deliver();
    await joinEight;
    const roster = host.getView().players;
    expect(roster).toHaveLength(8);
    expect(colorHue(roster[7].player.color)).toBe(snapHue(0, taken));
    expect(eighth.getView()).toEqual(host.getView());
    seventh.leave();
    eighth.leave();
    host.leave();
  });

  it('starts with the shared seed, current config and exact slot map, including holes', async () => {
    const network = createLoopbackNetwork();
    const started = vi.fn();
    const hostStarted = vi.fn();
    const host = createHostLobby(network.connect('host'), 'r', config(slots([3])), { onStart: hostStarted });
    expect(() => host.start(42)).toThrow('at least two');
    const a = createClientLobby(network.connect('a'), 'r', slots([1, 4]));
    const b = createClientLobby(network.connect('b'), 'r', slots([2]), { onStart: started });
    const joins = [a.join(), b.join()];
    await deliver();
    await Promise.all(joins);
    a.leave();
    await deliver();
    host.setSettings({ ...config(slots([3])), gapFrequencyPercent: 140 });
    await deliver();
    const start = host.start(123456);
    await deliver();
    expect(started).toHaveBeenCalledExactlyOnceWith(start);
    expect(hostStarted).toHaveBeenCalledExactlyOnceWith(start);
    expect(start).toMatchObject({
      seed: 123456,
      config: { gapFrequencyPercent: 140 },
      slots: [{ peerId: 'host', localSlot: 3, slot: 0 }, { peerId: 'b', localSlot: 2, slot: 3 }],
    });
    expect(start.config.slots.map((player) => player.active)).toEqual([true, false, false, true, false, false, false, false]);
    expect(createMatch(start.config, start.seed).worms.map((worm) => worm.slot)).toEqual([0, 3]);
    expect(() => host.start(1)).toThrow();
    expect(() => host.setSettings(config(slots([0])))).toThrow();
    b.leave();
    host.leave();
  });

  it('reopens after a match, removes departed peers and retains the other slots for a rematch', async () => {
    const network = createLoopbackNetwork();
    const hostTransport = network.connect('host');
    const host = createHostLobby(hostTransport, 'r', config(slots([0])));
    const a = createClientLobby(network.connect('a'), 'r', slots([0]));
    const onStart = vi.fn();
    const b = createClientLobby(network.connect('b'), 'r', slots([0]), { onStart });
    const joins = [a.join(), b.join()];
    await deliver();
    await Promise.all(joins);
    const start = host.start(1);
    await deliver();
    a.leave();
    expect(() => host.setSettings(config(slots([0])))).toThrow();
    host.endMatch();
    await deliver();
    expect(b.getView()?.players.map(({ peerId, slot }) => [peerId, slot])).toEqual([['host', 0], ['b', 2]]);
    host.setSettings({ ...config(slots([0])), speedPercent: 125 });
    const rematch = host.start(1);
    expect(rematch.slots).toEqual(start.slots.filter(({ peerId }) => peerId !== 'a'));
    expect(rematch.config.speedPercent).toBe(125);
    expect(rematch.epoch).toBeGreaterThan(start.epoch);
    hostTransport.send('b', { type: 'start', ...start });
    hostTransport.send('b', { type: 'start', ...rematch });
    await deliver();
    expect(onStart.mock.calls).toEqual([[start], [rematch]]);
    b.leave();
    host.leave();
  });

  it('waits for its own allocation and reports host departure', async () => {
    const network = createLoopbackNetwork();
    const host = createHostLobby(network.connect('host'), 'r', config(slots([0])));
    const left = vi.fn();
    const a = createClientLobby(network.connect('a'), 'r', slots([0]), { onHostLeave: left });
    const b = createClientLobby(network.connect('b'), 'r', slots([0]));
    const joins = [a.join(), b.join()];
    await deliver();
    await Promise.all(joins);
    expect(a.getView()?.players.some(({ peerId }) => peerId === 'a')).toBe(true);
    expect(b.getView()?.players.some(({ peerId }) => peerId === 'b')).toBe(true);
    const view = a.getView() as LobbyView;
    expect(view.players).toHaveLength(3);
    host.leave();
    expect(left).toHaveBeenCalledOnce();
    expect(a.getView()).toBeUndefined();
    a.leave();
    b.leave();
  });

  it('keeps a zero-player guest joined, updates Start eligibility and lets them add players later', async () => {
    const network = createLoopbackNetwork();
    const hostView = vi.fn();
    const host = createHostLobby(network.connect('host'), 'r', config(slots([0])), { onView: hostView });
    const guestView = vi.fn();
    const error = vi.fn();
    const guest = createClientLobby(network.connect('guest'), 'r', slots([0]), { onView: guestView, onError: error });
    expect(() => guest.setPlayers(slots([]))).toThrow('no longer editable');
    const joined = guest.join();
    await deliver();
    await joined;

    guest.setPlayers(slots([]));
    await deliver();
    expect(host.getView().players).toHaveLength(1);
    expect(host.getView().observers).toEqual([{ peerId: 'guest' }]);
    expect(guest.getView()).toEqual(host.getView());
    expect(host.getView().settings.slots.filter(({ active }) => active)).toHaveLength(1);
    expect(() => host.start(1)).toThrow('at least two');
    expect(error).not.toHaveBeenCalled();
    expect(hostView).toHaveBeenLastCalledWith(host.getView());
    expect(guestView).toHaveBeenLastCalledWith(host.getView());

    guest.setPlayers(slots([2]));
    await deliver();
    expect(host.getView().players.map(({ peerId, localSlot }) => [peerId, localSlot]))
      .toEqual([['host', 0], ['guest', 2]]);
    expect(host.getView().observers).toEqual([]);
    expect(host.getView().settings.slots.filter(({ active }) => active)).toHaveLength(2);
    expect(host.start(1).slots).toHaveLength(2);
    guest.leave();
    host.leave();
  });

  it('starts and rematches with a zero-player member but refuses new mid-match players', async () => {
    const network = createLoopbackNetwork();
    const host = createHostLobby(network.connect('host'), 'r', config(slots([0, 1])));
    const starts = vi.fn();
    const guest = createClientLobby(network.connect('guest'), 'r', slots([0]), { onStart: starts });
    const joined = guest.join();
    await deliver();
    await joined;
    guest.setPlayers(slots([]));
    await deliver();
    const first = host.start(1);
    await deliver();
    expect(starts).toHaveBeenLastCalledWith(first);
    expect(first.slots.every(({ peerId }) => peerId !== 'guest')).toBe(true);
    expect(createMatch(first.config, first.seed).worms).toHaveLength(2);
    const late = createClientLobby(network.connect('late'), 'r', slots([0]));
    const rejected = expect(late.join()).rejects.toThrow('Match already started.');
    await deliver();
    await rejected;
    host.endMatch();
    guest.endMatch();
    await deliver();
    const second = host.start(2);
    await deliver();
    expect(second.epoch).toBeGreaterThan(first.epoch);
    expect(second.slots).toEqual(first.slots);
    expect(starts).toHaveBeenLastCalledWith(second);
    late.leave();
    guest.leave();
    host.leave();
  });

  it('joins observers in the lobby without enabling Start and converts them to players', async () => {
    const network = createLoopbackNetwork();
    const hostTransport = network.connect('host');
    const host = createHostLobby(hostTransport, 'r', config(slots([0])));
    const views = vi.fn<(view: LobbyView) => void>();
    const observer = createClientLobby(network.connect('observer'), 'r', slots([]), { onView: views });
    // A broadcast to a not-yet-admitted empty join must not resolve the join.
    hostTransport.send('observer', { type: 'roster', view: host.getView() });
    const joined = observer.join();
    await deliver();
    await joined;
    expect(views.mock.calls.every(([view]) =>
      view.observers.some(({ peerId }) => peerId === 'observer'))).toBe(true);
    expect(observer.getView()).toEqual(host.getView());
    expect(host.getView().observers).toEqual([{ peerId: 'observer' }]);
    expect(host.getView().players.map(({ peerId, slot }) => [peerId, slot])).toEqual([['host', 0]]);
    expect(host.getView().matchRunning).toBe(false);
    expect(() => host.start(1)).toThrow('at least two');
    host.setSettings(config(slots([])));
    await deliver();
    expect(() => host.start(1)).toThrow('at least two');
    host.setSettings(config(slots([0])));
    observer.setPlayers(slots([3]));
    await deliver();
    expect(host.getView().observers).toEqual([]);
    expect(host.getView().players.map(({ peerId, localSlot, slot }) => [peerId, localSlot, slot]))
      .toEqual([['host', 0, 0], ['observer', 3, 1]]);
    expect(host.start(1).slots).toEqual([
      { peerId: 'host', localSlot: 0, slot: 0 }, { peerId: 'observer', localSlot: 3, slot: 1 },
    ]);
    observer.leave();
    host.leave();
  });

  it('admits observers even at the player cap and broadcasts a separate roster', async () => {
    const network = createLoopbackNetwork();
    const host = createHostLobby(network.connect('host'), 'r', config(slots([0, 1, 2, 3, 4, 5])));
    const player = createClientLobby(network.connect('player'), 'r', slots([0, 1]));
    const first = player.join();
    await deliver();
    await first;
    const before = host.getView().players;
    const error = vi.fn();
    const a = createClientLobby(network.connect('a'), 'r', slots([]), { onError: error });
    const b = createClientLobby(network.connect('b'), 'r', slots([]));
    const joins = [a.join(), b.join()];
    await deliver();
    await Promise.all(joins);
    expect(host.getView().players).toEqual(before);
    expect(host.getView().observers).toEqual([{ peerId: 'a' }, { peerId: 'b' }]);
    expect(player.getView()).toEqual(host.getView());
    expect(a.getView()).toEqual(host.getView());
    expect(b.getView()).toEqual(host.getView());
    a.setPlayers(slots([0]));
    await deliver();
    expect(error.mock.calls[0][0].message).toContain('Lobby is full');
    expect(host.getView().players).toEqual(before);
    expect(host.getView().observers).toEqual([{ peerId: 'a' }, { peerId: 'b' }]);
    const start = host.start(9);
    await deliver();
    expect(start.slots).toEqual(before.map(({ peerId, localSlot, slot }) => ({ peerId, localSlot, slot })));
    expect(start.config.slots.filter(({ active }) => active)).toHaveLength(8);
    expect(b.getView()?.matchRunning).toBe(true);
    a.leave();
    await deliver();
    expect(b.getView()?.observers).toEqual([{ peerId: 'b' }]);
    player.leave();
    b.leave();
    host.leave();
  });

  it('admits a late observer but rejects late players and match-time lobby edits', async () => {
    const network = createLoopbackNetwork();
    const host = createHostLobby(network.connect('host'), 'r', config(slots([0, 1])));
    const start = host.start(5);
    const transport = network.connect('observer');
    const starts = vi.fn();
    const errors = vi.fn();
    const observer = createClientLobby(transport, 'r', slots([]), { onStart: starts, onError: errors });
    const joined = observer.join();
    await deliver();
    await joined;
    expect(observer.getView()).toEqual(host.getView());
    expect(observer.getView()?.matchRunning).toBe(true);
    expect(observer.getView()?.observers).toEqual([{ peerId: 'observer' }]);
    expect(start.slots.map(({ peerId }) => peerId)).toEqual(['host', 'host']);
    expect(starts).toHaveBeenCalledExactlyOnceWith(start);
    // Repeated joins replay the start only to an observer, without restarting it.
    transport.send('host', { type: 'join', players: [] });
    await deliver();
    expect(starts).toHaveBeenCalledOnce();
    expect(() => observer.setPlayers(slots([0]))).toThrow('no longer editable');
    transport.send('host', { type: 'lobby-update', players: [{ localSlot: 0, player: slots([0])[0] }] });
    await deliver();
    expect(errors.mock.calls[0][0].message).toBe('Match already started.');
    const before = host.getView();
    const lateStarts = vi.fn();
    const late = createClientLobby(network.connect('late'), 'r', slots([0]), { onStart: lateStarts });
    const rejected = expect(late.join()).rejects.toThrow('Match already started.');
    await deliver();
    await rejected;
    expect(host.getView()).toEqual(before);
    expect(lateStarts).not.toHaveBeenCalled();
    host.endMatch();
    observer.endMatch();
    await deliver();
    observer.setPlayers(slots([2]));
    await deliver();
    expect(host.getView().observers).toEqual([]);
    expect(host.getView().players.some(({ peerId, localSlot }) => peerId === 'observer' && localSlot === 2)).toBe(true);
    late.leave();
    observer.leave();
    host.leave();
  });

  it('does not re-lock an ended guest on observer join and leave rosters', async () => {
    const network = createLoopbackNetwork();
    const host = createHostLobby(network.connect('host'), 'r', config(slots([0])));
    const starts = vi.fn();
    const errors = vi.fn();
    const guest = createClientLobby(network.connect('guest'), 'r', slots([0]), { onStart: starts, onError: errors });
    const joined = guest.join();
    await deliver();
    await joined;
    const first = host.start(1);
    await deliver();
    expect(starts).toHaveBeenLastCalledWith(first);
    expect(() => guest.setPlayers(slots([1]))).toThrow('no longer editable');

    guest.endMatch();
    const observer = createClientLobby(network.connect('observer'), 'r', slots([]));
    const observerJoined = observer.join();
    await deliver();
    await observerJoined;
    expect(guest.getView()?.matchRunning).toBe(true);
    expect(guest.getView()?.observers).toEqual([{ peerId: 'observer' }]);
    // The local lock stays open, while the host still rejects edits mid-match.
    guest.setPlayers(slots([1]));
    await deliver();
    expect(errors.mock.calls[0][0].message).toBe('Match already started.');
    observer.leave();
    await deliver();
    expect(guest.getView()?.matchRunning).toBe(true);
    expect(guest.getView()?.observers).toEqual([]);
    guest.setPlayers(slots([1]));
    await deliver();
    expect(errors.mock.calls[1][0].message).toBe('Match already started.');
    host.endMatch();
    await deliver();
    expect(guest.getView()?.matchRunning).toBe(false);
    guest.setPlayers(slots([1]));
    await deliver();
    expect(guest.getView()).toEqual(host.getView());
    expect(host.getView().players.some(({ peerId, localSlot }) => peerId === 'guest' && localSlot === 1)).toBe(true);

    const second = host.start(2);
    await deliver();
    expect(second.epoch).toBeGreaterThan(first.epoch);
    expect(starts.mock.calls).toEqual([[first], [second]]);
    expect(() => guest.setPlayers(slots([]))).toThrow('no longer editable');
    guest.leave();
    host.leave();
  });

  it('requires the local end hook after a late observer receives start', async () => {
    const network = createLoopbackNetwork();
    const host = createHostLobby(network.connect('host'), 'r', config(slots([0, 1])));
    const start = host.start(1);
    const starts = vi.fn();
    const observer = createClientLobby(network.connect('observer'), 'r', slots([]), { onStart: starts });
    const joined = observer.join();
    await deliver();
    await joined;
    expect(observer.getView()?.matchRunning).toBe(true);
    expect(starts).toHaveBeenCalledExactlyOnceWith(start);
    expect(() => observer.setPlayers(slots([2]))).toThrow('no longer editable');

    host.endMatch();
    await deliver();
    expect(observer.getView()?.matchRunning).toBe(false);
    expect(() => observer.setPlayers(slots([2]))).toThrow('no longer editable');
    observer.endMatch();
    observer.setPlayers(slots([2]));
    await deliver();
    expect(host.getView().observers).toEqual([]);
    expect(host.getView().players.some(({ peerId, localSlot }) => peerId === 'observer' && localSlot === 2)).toBe(true);
    expect(observer.getView()).toEqual(host.getView());
    observer.leave();
    host.leave();
  });

  it('aborts only the current match on the host\'s word, unlocking guests and late observers', async () => {
    const network = createLoopbackNetwork();
    const hostTransport = network.connect('host');
    const host = createHostLobby(hostTransport, 'r', config(slots([0])));
    const aborted = vi.fn();
    const errors = vi.fn();
    const guest = createClientLobby(network.connect('guest'), 'r', slots([0]), { onAbort: aborted, onError: errors });
    const joined = guest.join();
    await deliver();
    await joined;
    const stranger = network.connect('stranger');
    const first = host.start(1);
    await deliver();
    host.endMatch();
    guest.endMatch();
    const second = host.start(2);
    await deliver();
    const lateAborted = vi.fn();
    const late = createClientLobby(network.connect('late'), 'r', slots([]), { onAbort: lateAborted });
    const lateJoined = late.join();
    await deliver();
    await lateJoined;

    hostTransport.send('guest', { type: 'abort', epoch: first.epoch });
    stranger.send('guest', { type: 'abort', epoch: second.epoch });
    await deliver();
    expect(aborted).not.toHaveBeenCalled();
    expect(() => guest.setPlayers(slots([1]))).toThrow('no longer editable');

    const broadcast = vi.spyOn(hostTransport, 'broadcast');
    host.abortMatch();
    expect(broadcast.mock.calls.map(([message]) => message.type)).toEqual(['abort', 'roster']);
    await deliver();
    expect(aborted).toHaveBeenCalledOnce();
    expect(lateAborted).toHaveBeenCalledOnce();
    expect(host.getView().matchRunning).toBe(false);
    expect(guest.getView()).toEqual(host.getView());
    expect(late.getView()).toEqual(host.getView());
    // Both locks are clear without any local end hook.
    guest.setPlayers(slots([1]));
    late.setPlayers(slots([2]));
    await deliver();
    expect(errors).not.toHaveBeenCalled();
    expect(host.getView().players.map(({ peerId, localSlot }) => [peerId, localSlot]))
      .toEqual([['host', 0], ['guest', 1], ['late', 2]]);
    broadcast.mockClear();
    host.abortMatch();
    expect(broadcast).not.toHaveBeenCalled();
    expect(host.start(3).epoch).toBeGreaterThan(second.epoch);
    stranger.close();
    late.leave();
    guest.leave();
    host.leave();
  });

  it('rejects nonmembers and spoofed or duplicate slot ownership without changing the roster', async () => {
    const network = createLoopbackNetwork();
    const host = createHostLobby(network.connect('host'), 'r', config(slots([0])));
    const guestTransport = network.connect('guest');
    const guest = createClientLobby(guestTransport, 'r', slots([0]));
    const joined = guest.join();
    await deliver();
    await joined;
    const outsider = network.connect('outsider');
    const errors = vi.fn();
    outsider.onMessage((_peer, message) => { if (message.type === 'lobby-update-refused') errors(message.reason); });
    const guestErrors = vi.fn();
    guestTransport.onMessage((_peer, message) => {
      if (message.type === 'lobby-update-refused') guestErrors(message.reason);
    });
    const before = host.getView();
    outsider.send('host', { type: 'lobby-update', players: [{ localSlot: 0, player: slots([0])[0] }] });
    guestTransport.send('host', {
      type: 'lobby-update',
      players: [{ localSlot: 0, player: slots([0])[0], peerId: 'host' }],
    } as unknown as Parameters<typeof guestTransport.send>[1]);
    guestTransport.send('host', {
      type: 'lobby-update',
      players: [{ localSlot: 0, player: slots([0])[0] }, { localSlot: 0, player: slots([0])[0] }],
    });
    await deliver();
    expect(host.getView()).toEqual(before);
    expect(errors).toHaveBeenCalledWith('Not a joined guest.');
    expect(guestErrors).toHaveBeenCalledTimes(2);
    expect(guestErrors).toHaveBeenCalledWith('Invalid local players.');
    outsider.close();
    guest.leave();
    host.leave();
  });

  it('refuses an over-cap update atomically and reports a clear error only to its sender', async () => {
    const network = createLoopbackNetwork();
    const hostView = vi.fn();
    const host = createHostLobby(network.connect('host'), 'r', config(slots([0, 1, 2, 3, 4, 5])), { onView: hostView });
    const error = vi.fn();
    const guest = createClientLobby(network.connect('guest'), 'r', slots([0]), { onError: error });
    const observerError = vi.fn();
    const observer = createClientLobby(network.connect('observer'), 'r', slots([0]), { onError: observerError });
    const joins = [guest.join(), observer.join()];
    await deliver();
    await Promise.all(joins);
    const before = host.getView();
    hostView.mockClear();
    const edited = slots([0, 1]);
    edited[0] = { ...edited[0], name: 'Must not change' };
    guest.setPlayers(edited);
    await deliver();
    expect(host.getView()).toEqual(before);
    expect(guest.getView()).toEqual(before);
    expect(observer.getView()).toEqual(before);
    expect(hostView).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledOnce();
    expect(error.mock.calls[0][0].message).toContain('Lobby is full');
    expect(error.mock.calls[0][0].message).toContain('previous players were retained');
    expect(observerError).not.toHaveBeenCalled();
    guest.leave();
    observer.leave();
    host.leave();
  });

  it('snaps edited and added colors, preserves notices on other edits and broadcasts assignments', async () => {
    const network = createLoopbackNetwork();
    const hostSlots = slots([0], [0]);
    hostSlots[0] = { ...hostSlots[0], name: 'Host red' };
    const host = createHostLobby(network.connect('host'), 'r', config(hostSlots));
    const guest = createClientLobby(network.connect('guest'), 'r', slots([0], [180]));
    const observer = createClientLobby(network.connect('observer'), 'r', slots([0], [240]));
    const joins = [guest.join(), observer.join()];
    await deliver();
    await Promise.all(joins);
    const edited = slots([0, 1], [0, 240]);
    guest.setPlayers(edited);
    await deliver();
    const entries = host.getView().players.filter(({ peerId }) => peerId === 'guest');
    expect(entries[0]).toMatchObject({
      localSlot: 0, colorConflictName: 'Host red',
      player: { color: hueColor(snapHue(0, [0, 240])) },
    });
    expect(entries[1].colorConflictName).toBe(observer.getView()!.players.find(({ peerId }) => peerId === 'observer')!.player.name);
    expect(guest.getView()).toEqual(host.getView());
    expect(observer.getView()).toEqual(host.getView());

    edited[0] = { ...edited[0], name: 'Renamed' };
    guest.setPlayers(edited);
    await deliver();
    expect(host.getView().players.find(({ peerId, localSlot }) => peerId === 'guest' && localSlot === 0))
      .toMatchObject({ slot: entries[0].slot, colorConflictName: 'Host red', player: { name: 'Renamed', color: entries[0].player.color } });
    edited[0] = { ...edited[0], color: hueColor(180) };
    guest.setPlayers(edited);
    await deliver();
    const restored = host.getView().players.find(({ peerId, localSlot }) => peerId === 'guest' && localSlot === 0)!;
    expect(restored.player.color).toBe(hueColor(180));
    expect(restored.colorConflictName).toBeUndefined();
    guest.leave();
    observer.leave();
    host.leave();
  });

  it('recolors multiple guest slots without conflicting with their superseded colors', async () => {
    const network = createLoopbackNetwork();
    const host = createHostLobby(network.connect('host'), 'r', config(slots([0], [60])));
    const guest = createClientLobby(network.connect('guest'), 'r', slots([0, 2, 4], [100, 0, 220, 0, 340]));
    const joined = guest.join();
    await deliver();
    await joined;
    const before = host.getView().players.filter(({ peerId }) => peerId === 'guest');

    guest.setPlayers(slots([0, 2, 4], [0, 0, 120, 0, 240]));
    await deliver();
    const after = host.getView().players.filter(({ peerId }) => peerId === 'guest');
    expect(after.map(({ localSlot, slot }) => [localSlot, slot]))
      .toEqual(before.map(({ localSlot, slot }) => [localSlot, slot]));
    expect(after.map(({ player }) => player.color)).toEqual([0, 120, 240].map(hueColor));
    expect(after.map(({ colorConflictName }) => colorConflictName)).toEqual([undefined, undefined, undefined]);
    expect(guest.getView()).toEqual(host.getView());
    guest.leave();
    host.leave();
  });

  it('reports genuine cross-peer conflicts during a simultaneous guest recolor', async () => {
    const network = createLoopbackNetwork();
    const hostSlots = slots([0], [10]);
    hostSlots[0] = { ...hostSlots[0], name: 'Host owner' };
    const host = createHostLobby(network.connect('host'), 'r', config(hostSlots));
    const guest = createClientLobby(network.connect('guest'), 'r', slots([0, 1, 2], [100, 220, 340]));
    const joined = guest.join();
    await deliver();
    await joined;

    guest.setPlayers(slots([0, 1, 2], [0, 120, 240]));
    await deliver();
    const entries = host.getView().players.filter(({ peerId }) => peerId === 'guest');
    expect(entries[0]).toMatchObject({
      localSlot: 0, colorConflictName: 'Host owner', player: { color: hueColor(snapHue(0, [10, 120, 240])) },
    });
    expect(entries.slice(1).map(({ player }) => player.color)).toEqual([120, 240].map(hueColor));
    expect(entries.slice(1).map(({ colorConflictName }) => colorConflictName)).toEqual([undefined, undefined]);
    expect(guest.getView()).toEqual(host.getView());
    guest.leave();
    host.leave();
  });

  it('reserves newly requested colors when snapping another changed guest slot', async () => {
    const network = createLoopbackNetwork();
    const hostSlots = slots([0], [0]);
    hostSlots[0] = { ...hostSlots[0], name: 'Host owner' };
    const host = createHostLobby(network.connect('host'), 'r', config(hostSlots));
    const guest = createClientLobby(network.connect('guest'), 'r', slots([0], [180]));
    const joined = guest.join();
    await deliver();
    await joined;

    guest.setPlayers(slots([0, 1], [0, 30]));
    await deliver();
    const entries = host.getView().players.filter(({ peerId }) => peerId === 'guest');
    expect(entries[0]).toMatchObject({ localSlot: 0, slot: 1, colorConflictName: 'Host owner', player: { color: hueColor(330) } });
    expect(entries[1]).toMatchObject({ localSlot: 1, slot: 2, player: { color: hueColor(30) } });
    expect(entries[1].colorConflictName).toBeUndefined();
    guest.leave();
    host.leave();
  });

  it('uses the same final-color reservation for simultaneous host recolors', async () => {
    const network = createLoopbackNetwork();
    const host = createHostLobby(network.connect('host'), 'r', config(slots([0, 1, 2], [100, 220, 340])));
    const guest = createClientLobby(network.connect('guest'), 'r', slots([0], [60]));
    const joined = guest.join();
    await deliver();
    await joined;

    host.setSettings(config(slots([0, 1, 2], [0, 120, 240])));
    await deliver();
    const entries = host.getView().players.filter(({ peerId }) => peerId === 'host');
    expect(entries.map(({ slot, localSlot }) => [slot, localSlot])).toEqual([[0, 0], [1, 1], [2, 2]]);
    expect(entries.map(({ player }) => player.color)).toEqual([0, 120, 240].map(hueColor));
    expect(entries.map(({ colorConflictName }) => colorConflictName)).toEqual([undefined, undefined, undefined]);
    expect(guest.getView()).toEqual(host.getView());
    guest.leave();
    host.leave();
  });

  it('blocks client sends and rejects forged updates during a match, then permits rematch edits', async () => {
    const network = createLoopbackNetwork();
    const host = createHostLobby(network.connect('host'), 'r', config(slots([0])));
    const transport = network.connect('guest');
    const error = vi.fn();
    const guest = createClientLobby(transport, 'r', slots([0]), { onError: error });
    const joined = guest.join();
    await deliver();
    await joined;
    const first = host.start(1);
    await deliver();
    const before = host.getView();
    const send = vi.spyOn(transport, 'send');
    expect(() => guest.setPlayers(slots([]))).toThrow('no longer editable');
    expect(send).not.toHaveBeenCalled();
    transport.send('host', { type: 'lobby-update', players: [] });
    await deliver();
    expect(host.getView()).toEqual(before);
    expect(error.mock.calls[0][0].message).toBe('Match already started.');
    host.endMatch();
    await deliver();
    expect(() => guest.setPlayers(slots([]))).toThrow('no longer editable');
    guest.endMatch();
    guest.setPlayers(slots([]));
    await deliver();
    expect(host.getView().players).toHaveLength(1);
    guest.setPlayers(slots([1]));
    await deliver();
    expect(host.start(2).epoch).toBeGreaterThan(first.epoch);
    guest.leave();
    host.leave();
  });
});
