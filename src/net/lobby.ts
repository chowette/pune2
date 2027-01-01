import { MAX_LOCAL_PLAYERS, MAX_WORMS, MIN_PLAYERS } from '../sim/constants';
import type { MatchConfig, PlayerSlot } from '../sim/types';
import { colorHue, hueColor, hueDistance, MIN_HUE_DISTANCE, snapHue } from '../ui/hue';
import { MATCH_ALREADY_STARTED, normalizeComputerName, readMatchEpoch, UNNAMED_COMPUTER } from './protocol';
import type { LobbyLocalPlayer, LobbyView, MatchEpoch, MatchMessage, NetMode, PeerId, RosterPlayer, RoomCode } from './protocol';
import type { Transport, Unsubscribe } from './transport';

type LocalPlayer = LobbyLocalPlayer;
export type LobbyStart = Omit<Extract<MatchMessage, { type: 'start' }>, 'type'>;

export interface LobbyCallbacks {
  onView?(view: LobbyView): void;
  onStart?(start: LobbyStart): void;
  /** Guests only: the host ended the running match without a result. */
  onAbort?(): void;
  onHostLeave?(): void;
  onError?(error: Error): void;
}

/** Lobby data is plain JSON, just like transport messages. */
function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function localPlayers(slots: readonly PlayerSlot[]): LocalPlayer[] {
  return slots.flatMap((player, localSlot) => player.active ? [{ localSlot, player }] : []);
}

function validPlayers(players: readonly LocalPlayer[], allowEmpty = false): boolean {
  return Array.isArray(players) && (allowEmpty || players.length > 0) && players.length <= MAX_LOCAL_PLAYERS
    && players.every((entry) => entry && typeof entry === 'object'
      && !('peerId' in entry) && entry.player && typeof entry.player === 'object')
    && new Set(players.map(({ localSlot }) => localSlot)).size === players.length
    && players.every(({ localSlot, player }) => Number.isInteger(localSlot)
      && localSlot >= 0 && localSlot < MAX_LOCAL_PLAYERS && player.active
      && typeof player.name === 'string' && player.name.trim().length > 0
      && /^#[0-9a-f]{6}$/i.test(player.color));
}

/**
 * Host owns the roster and gameplay settings. Global slots remain stable until
 * their owner leaves; vacant indices are reused without moving other peers.
 */
export function createHostLobby(
  transport: Transport, room: RoomCode, config: MatchConfig, callbacks: LobbyCallbacks = {}, computer?: string,
  initialNetMode: NetMode = 'host',
) {
  const hostId = transport.selfId;
  const initial = localPlayers(config.slots);
  if (!room.trim() || !hostId || !validPlayers(initial)) throw new Error('Invalid host players or room.');
  let settings = copy(config);
  let netMode = initialNetMode;
  let players: RosterPlayer[] = [];
  let epoch: MatchEpoch = 0;
  let started = false;
  let currentStart: LobbyStart | undefined;
  let closed = false;
  // Membership is independent of roster entries: a joined guest can have none.
  const members = new Map<PeerId, string>([[hostId, normalizeComputerName(computer) || UNNAMED_COMPUTER]]);
  const choices = new Map<PeerId, Map<number, string>>();

  function availableColor(color: string, except?: number): { color: string; colorConflictName?: string } {
    const others = players.filter((entry) => entry.slot !== except);
    const taken = others.map((entry) => colorHue(entry.player.color));
    const hue = colorHue(color);
    const conflict = others.find((entry) => hueDistance(hue, colorHue(entry.player.color)) < MIN_HUE_DISTANCE);
    return conflict
      ? { color: hueColor(snapHue(hue, taken)), colorConflictName: conflict.player.name }
      : { color };
  }

  function add(peerId: PeerId, incoming: readonly LocalPlayer[]): void {
    for (const { localSlot, player } of incoming) {
      const { color, colorConflictName } = availableColor(player.color);
      const slot = Array.from({ length: MAX_WORMS }, (_, index) => index)
        .find((index) => !players.some((existing) => existing.slot === index));
      if (slot === undefined) throw new Error('Lobby is full.');
      players.push({
        peerId, localSlot, slot, player: { ...copy(player), color },
        ...(colorConflictName !== undefined && { colorConflictName }),
      });
    }
    players.sort((a, b) => a.slot - b.slot);
  }

  function updatePlayers(
    peerId: PeerId, incoming: readonly LocalPlayer[], previousChoices: ReadonlyMap<number, string> | undefined,
  ): void {
    const prior = players;
    const retained = new Map(incoming.map(({ localSlot, player }) => [localSlot, player]));
    const changed: number[] = [];
    players = prior.filter((entry) => entry.peerId !== peerId || retained.has(entry.localSlot));
    for (const entry of prior) {
      if (entry.peerId !== peerId) continue;
      const player = retained.get(entry.localSlot);
      if (!player) continue;
      retained.delete(entry.localSlot);
      const unchanged = player.color === previousChoices?.get(entry.localSlot);
      players[players.indexOf(entry)] = {
        peerId, localSlot: entry.localSlot, slot: entry.slot,
        player: { ...copy(player), color: unchanged ? entry.player.color : player.color },
        ...(unchanged && entry.colorConflictName !== undefined && { colorConflictName: entry.colorConflictName }),
      };
      if (!unchanged) changed.push(entry.slot);
    }
    for (const [localSlot, player] of retained) {
      const slot = Array.from({ length: MAX_WORMS }, (_, index) => index)
        .find((index) => !players.some((existing) => existing.slot === index));
      if (slot === undefined) throw new Error('Lobby is full.');
      players.push({ peerId, localSlot, slot, player: copy(player) });
      changed.push(slot);
    }
    players.sort((a, b) => a.slot - b.slot);
    // Reserve all final requests before snapping: no changed slot may see
    // another local slot's superseded assignment.
    for (const slot of changed) {
      const index = players.findIndex((entry) => entry.slot === slot);
      const entry = players[index];
      const assignment = availableColor(entry.player.color, slot);
      players[index] = {
        ...entry, player: { ...entry.player, color: assignment.color },
        ...(assignment.colorConflictName !== undefined && { colorConflictName: assignment.colorConflictName }),
      };
    }
  }

  add(hostId, initial);

  function view(): LobbyView {
    const empty = { ...copy(initial[0].player), active: false };
    const slots = Array.from({ length: MAX_WORMS }, () => copy(empty));
    for (const entry of players) slots[entry.slot] = copy(entry.player);
    const observers = [...members.keys()]
      .filter((peerId) => peerId !== hostId && !players.some((entry) => entry.peerId === peerId))
      .map((peerId) => ({ peerId }));
    const computers = Array.from(members, ([peerId, name]) => ({ peerId, name }));
    return copy({ room, hostId, players, observers, computers, matchRunning: started, netMode, settings: { ...settings, slots } });
  }

  function publish(): void {
    const current = view();
    transport.broadcast({ type: 'roster', view: current });
    callbacks.onView?.(copy(current));
  }

  /** Apply a name to an existing member without changing membership or slots. */
  function rename(peerId: PeerId, value: unknown): boolean {
    const previous = members.get(peerId);
    const name = normalizeComputerName(value);
    if (previous === undefined || !name || name === previous) return false;
    members.set(peerId, name);
    publish();
    return true;
  }

  function replayObserverStart(peerId: PeerId): void {
    if (!currentStart) return;
    // Keep the original sim config (including departed worms), but do not
    // grant a returning observer the slots it controlled at match start.
    transport.send(peerId, {
      type: 'start', ...currentStart,
      slots: currentStart.slots.filter((entry) => entry.peerId !== peerId),
    });
  }

  /** Reopen the same room after a match, excluding peers that left during it. */
  function endMatch(): void {
    if (!started || closed) return;
    started = false;
    currentStart = undefined;
    publish();
  }

  const unsubscribers: Unsubscribe[] = [
    transport.onMessage((peerId, message) => {
      if (closed) return;
      if (message.type === 'join') {
        if (!validPlayers(message.players, true)) {
          transport.send(peerId, { type: 'join-refused', reason: 'Invalid local players.' });
        } else if (members.has(peerId)) {
          if (!rename(peerId, message.computer)) transport.send(peerId, { type: 'roster', view: view() });
          if (!players.some((entry) => entry.peerId === peerId)) replayObserverStart(peerId);
        } else if (started && message.players.length > 0) {
          transport.send(peerId, { type: 'join-refused', reason: MATCH_ALREADY_STARTED });
        } else if (players.length + message.players.length > MAX_WORMS) {
          transport.send(peerId, { type: 'join-refused', reason: 'Lobby is full.' });
        } else {
          add(peerId, message.players);
          members.set(peerId, normalizeComputerName(message.computer) || UNNAMED_COMPUTER);
          choices.set(peerId, new Map(message.players.map(({ localSlot, player }) => [localSlot, player.color])));
          publish();
          if (message.players.length === 0) replayObserverStart(peerId);
        }
      } else if (message.type === 'computer-name') {
        if (peerId !== hostId) rename(peerId, message.name);
      } else if (message.type === 'lobby-update') {
        let reason: string | undefined;
        if (!members.has(peerId) || peerId === hostId) reason = 'Not a joined guest.';
        else if (started) reason = MATCH_ALREADY_STARTED;
        else if (!validPlayers(message.players, true)) reason = 'Invalid local players.';
        else if (players.filter((entry) => entry.peerId !== peerId).length + message.players.length > MAX_WORMS) {
          reason = 'Lobby is full. Your previous players were retained.';
        }
        if (reason) {
          transport.send(peerId, { type: 'lobby-update-refused', reason });
          return;
        }
        updatePlayers(peerId, message.players, choices.get(peerId));
        choices.set(peerId, new Map(message.players.map(({ localSlot, player }) => [localSlot, player.color])));
        publish();
      }
    }),
    transport.onPeerLeave((peerId) => {
      const observer = peerId !== hostId && !players.some((entry) => entry.peerId === peerId);
      if (closed || !members.delete(peerId)) return;
      choices.delete(peerId);
      players = players.filter((entry) => entry.peerId !== peerId);
      if (!started || observer) publish();
    }),
  ];

  return {
    getView: view,
    /** Publish a host rename even if the match is running. */
    setComputerName(name: string): void {
      if (!closed) rename(hostId, name);
    },
    setNetMode(mode: NetMode): void {
      if (started || closed) throw new Error('Lobby is no longer editable.');
      if (netMode === mode) return;
      netMode = mode;
      publish();
    },
    /** Refresh host slots in place, preserving all retained slot assignments. */
    setSettings(config: MatchConfig): void {
      if (started || closed) throw new Error('Lobby is no longer editable.');
      const local = localPlayers(config.slots);
      if (!validPlayers(local, true)) throw new Error('Invalid host players.');
      const remoteCount = players.filter((entry) => entry.peerId !== hostId).length;
      if (remoteCount + local.length > MAX_WORMS) throw new Error('Lobby is full.');
      if (JSON.stringify(config) === JSON.stringify(settings)) return;
      // Retain slots when a local player edits their details; the host does
      // not move guests or reclaim colors that guests already use.
      updatePlayers(hostId, local, new Map(settings.slots.map((player, index) => [index, player.color])));
      settings = copy(config);
      publish();
    },
    start(seed: number): LobbyStart {
      if (started || closed) throw new Error('Lobby already started or closed.');
      if (players.length < MIN_PLAYERS) throw new Error('A match requires at least two players.');
      if (!Number.isSafeInteger(seed)) throw new Error('Invalid seed.');
      started = true;
      const current = view();
      const start: LobbyStart = {
        epoch: ++epoch,
        seed,
        netMode,
        config: current.settings,
        slots: current.players.map(({ peerId, localSlot, slot }) => ({ peerId, localSlot, slot })),
      };
      currentStart = copy(start);
      transport.broadcast({ type: 'start', ...start });
      publish();
      callbacks.onStart?.(copy(start));
      return copy(start);
    },
    endMatch,
    /** End the running match for every computer, keeping the room. */
    abortMatch(): void {
      if (!started || closed) return;
      transport.broadcast({ type: 'abort', epoch });
      endMatch();
    },
    leave(): void {
      if (closed) return;
      closed = true;
      unsubscribers.forEach((unsubscribe) => unsubscribe());
      transport.close();
    },
  };
}

/**
 * The host ID is learned from its first roster, so joining needs only the room
 * code. Repeated peer-join notifications are safe: host joins are idempotent.
 */
export function createClientLobby(
  transport: Transport, room: RoomCode, slots: readonly PlayerSlot[], callbacks: LobbyCallbacks = {}, computer?: string,
) {
  const selfId = transport.selfId;
  const players = copy(localPlayers(slots));
  if (!room.trim() || !selfId || !validPlayers(players, true)) throw new Error('Invalid local players or room.');
  let hostId: PeerId | undefined;
  let current: LobbyView | undefined;
  let name = normalizeComputerName(computer);
  let lastEpoch: MatchEpoch = 0;
  let started = false;
  // Only the first roster establishes this lock for a late join.
  let joinedDuringMatch = false;
  let closed = false;
  let joining = false;
  let resolveJoin: (() => void) | undefined;
  let rejectJoin: ((error: Error) => void) | undefined;

  function requestJoin(): void {
    if (joining && !closed) transport.broadcast({ type: 'join', players, ...(name && { computer: name }) });
  }

  const unsubscribers: Unsubscribe[] = [
    transport.onPeerJoin(requestJoin),
    transport.onMessage((peerId, message) => {
      if (closed || (hostId !== undefined && peerId !== hostId)) return;
      if (message.type === 'join-refused' && joining && hostId === undefined) {
        joining = false;
        rejectJoin?.(new Error(message.reason));
        resolveJoin = undefined;
        rejectJoin = undefined;
      } else if (message.type === 'roster' && message.view.room === room && message.view.hostId === peerId) {
        // Empty joins need explicit membership too; every([]) alone is vacuously true.
        if (hostId === undefined && (!joining || (players.length === 0
          ? !message.view.observers.some((entry) => entry.peerId === selfId)
          : !players.every(({ localSlot }) =>
            message.view.players.some((entry) => entry.peerId === selfId && entry.localSlot === localSlot))))) return;
        const firstRoster = hostId === undefined;
        if (firstRoster) joinedDuringMatch = message.view.matchRunning;
        hostId = peerId;
        current = copy(message.view);
        if (!current.matchRunning) joinedDuringMatch = false;
        if (joining) {
          joining = false;
          resolveJoin?.();
          resolveJoin = undefined;
          rejectJoin = undefined;
        }
        // A rename during join may have missed the join request that the host accepted.
        const acceptedName = firstRoster && current.computers?.find((entry) => entry.peerId === selfId)?.name;
        if (acceptedName && name && acceptedName !== name) transport.send(hostId, { type: 'computer-name', name });
        callbacks.onView?.(copy(current));
      } else if (message.type === 'start' && hostId === peerId && current) {
        const epoch = readMatchEpoch(message);
        if (epoch === undefined || epoch <= lastEpoch) return;
        lastEpoch = epoch;
        started = true;
        callbacks.onStart?.(copy({ epoch, seed: message.seed, config: message.config, slots: message.slots,
          ...(message.netMode !== undefined && { netMode: message.netMode }) }));
      } else if (message.type === 'abort' && hostId === peerId && readMatchEpoch(message) === lastEpoch) {
        started = false;
        joinedDuringMatch = false;
        callbacks.onAbort?.();
      } else if (message.type === 'lobby-update-refused' && hostId === peerId) {
        callbacks.onError?.(new Error(message.reason));
      }
    }),
    transport.onPeerLeave((peerId) => {
      if (!closed && peerId === hostId) {
        hostId = undefined;
        current = undefined;
        lastEpoch = 0;
        started = false;
        joinedDuringMatch = false;
        callbacks.onHostLeave?.();
      }
    }),
  ];

  return {
    getView(): LobbyView | undefined { return current && copy(current); },
    /** Remember the latest name before joining, or send it immediately when joined. */
    setComputerName(value: string): void {
      const next = normalizeComputerName(value);
      if (closed || !next || next === name) return;
      name = next;
      if (hostId) transport.send(hostId, { type: 'computer-name', name });
    },
    /** Send a complete local draft; an empty roster does not leave the room. */
    setPlayers(slots: readonly PlayerSlot[]): void {
      if (closed || !hostId || !current || started || joinedDuringMatch) {
        throw new Error('Lobby is no longer editable.');
      }
      const local = localPlayers(slots);
      if (!validPlayers(local, true)) throw new Error('Invalid local players.');
      transport.send(hostId, { type: 'lobby-update', players: local });
    },
    /** Called locally when the match has finished, before sending lobby edits. */
    endMatch(): void {
      if (!closed) {
        started = false;
        joinedDuringMatch = false;
      }
    },
    join(): Promise<void> {
      if (closed || joining || hostId !== undefined) return Promise.reject(new Error('Cannot join this lobby.'));
      joining = true;
      const result = new Promise<void>((resolve, reject) => {
        resolveJoin = resolve;
        rejectJoin = reject;
      });
      requestJoin();
      return result;
    },
    leave(): void {
      if (closed) return;
      closed = true;
      rejectJoin?.(new Error('Left the lobby.'));
      joining = false;
      unsubscribers.forEach((unsubscribe) => unsubscribe());
      transport.close();
    },
  };
}
