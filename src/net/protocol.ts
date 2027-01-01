import { MAX_WORMS } from '../sim/constants';
import type { MatchConfig, MatchInputs, PlayerSlot, SimEvent, SimState, TickInput } from '../sim/types';

export type PeerId = string;
export type RoomCode = string;
export type NetMode = 'rollback' | 'host';
/** Positive, host-assigned sequence number within a lobby. */
export type MatchEpoch = number;

/** Global and local slot indices are zero-based, including inactive local slots. */
export interface SlotAssignment {
  readonly peerId: PeerId;
  readonly localSlot: number;
  readonly slot: number;
}

export interface RosterPlayer extends SlotAssignment {
  readonly player: PlayerSlot;
  /** Name of a player whose hue blocked this player's original choice. */
  readonly colorConflictName?: string;
}

/** A joined guest with no local players; observers have no global slot. */
export interface LobbyObserver {
  readonly peerId: PeerId;
}

export interface LobbyComputer {
  readonly peerId: PeerId;
  readonly name: string;
}

export interface LobbyView {
  readonly room: RoomCode;
  readonly hostId: PeerId;
  readonly players: readonly RosterPlayer[];
  readonly observers: readonly LobbyObserver[];
  /** In join order, host first. Older hosts do not send this field. */
  readonly computers?: readonly LobbyComputer[];
  readonly matchRunning: boolean;
  readonly settings: MatchConfig;
  /** Absent on older hosts, which use host-authoritative networking. */
  readonly netMode?: NetMode;
}

/** UI actions are asynchronous because joining can fail or be refused by the host. */
export interface LobbyActions {
  create(code?: RoomCode): Promise<void>;
  join(room: RoomCode): Promise<void>;
  watch(room: RoomCode): Promise<void>;
  leave(): void;
  setComputerName(name: string): void;
}

export interface ControllerView {
  readonly room: RoomCode;
  readonly slot: number;
  readonly color: string;
  readonly connected: boolean;
}

export interface ControllerActions {
  setInput(input: TickInput): void;
}

/** Each change is repeated in subsequent input messages by the sender. */
export interface InputChange {
  readonly tick: number;
  readonly slot: number;
  readonly input: TickInput;
}

export interface HostTick {
  readonly tick: number;
  readonly inputs: MatchInputs;
  readonly events: readonly SimEvent[];
}

/** A peer can only submit its own local slot indices. */
export interface LobbyLocalPlayer {
  readonly localSlot: number;
  readonly player: PlayerSlot;
}

/** Snapshot payloads are codec-owned strings, allowing JSON or another encoding. */
export interface SnapshotCodec {
  encode(state: SimState): string;
  decode(snapshot: string): SimState;
}

export type MatchMessage = { readonly epoch: MatchEpoch } & (
  | { readonly type: 'start'; readonly seed: number; readonly config: MatchConfig; readonly slots: readonly SlotAssignment[];
      /** Absent means host-authoritative networking. */
      readonly netMode?: NetMode }
  | { readonly type: 'input'; readonly changes: readonly InputChange[]; readonly throughTick?: number }
  /** Rollback host to one input owner: resend finalized input starting at this tick. */
  | { readonly type: 'resend-request'; readonly tick: number }
  | { readonly type: 'ticks'; readonly ticks: readonly HostTick[] }
  | { readonly type: 'hash'; readonly tick: number; readonly hash: string }
  | { readonly type: 'snapshot-request'; readonly tick: number }
  | { readonly type: 'snapshot'; readonly tick: number; readonly snapshot: string;
      /** Changes after the snapshot tick. */
      readonly changes?: readonly InputChange[];
      /** Each input owner's watermark covered by the snapshot and changes. */
      readonly throughTicks?: readonly { readonly peerId: PeerId; readonly throughTick: number }[];
      readonly dropped?: readonly { readonly peerId: PeerId; readonly leaveTick: number }[] }
  /** Host-agreed departure and the departing peer's changes through leaveTick. */
  | { readonly type: 'peer-drop'; readonly peerId: PeerId; readonly leaveTick: number;
      readonly changes: readonly InputChange[] }
  /** A guest left the match without closing its transport. */
  | { readonly type: 'match-quit' }
  | { readonly type: 'pause'; readonly pauseId: number; readonly names: readonly string[] }
  | { readonly type: 'resume'; readonly pauseId: number; readonly countdownMs: number }
  | { readonly type: 'resume-request'; readonly pauseId: number }
  /** The host ended the running match without a result. */
  | { readonly type: 'abort' }
);

export type ProtocolMessage =
  | { readonly type: 'join'; readonly players: readonly LobbyLocalPlayer[]; readonly computer?: string }
  | { readonly type: 'join-refused'; readonly reason: string }
  | { readonly type: 'computer-name'; readonly name: string }
  | { readonly type: 'lobby-update'; readonly players: readonly LobbyLocalPlayer[] }
  | { readonly type: 'lobby-update-refused'; readonly reason: string }
  | { readonly type: 'roster'; readonly view: LobbyView }
  | { readonly type: 'settings'; readonly config: MatchConfig }
  | MatchMessage
  | { readonly type: 'controller-join'; readonly slot: number }
  | { readonly type: 'controller-input'; readonly slot: number; readonly input: TickInput }
  | { readonly type: 'controller-feedback'; readonly slot: number; readonly color: string; readonly death: boolean };

export const MAX_COMPUTER_NAME_LENGTH = 24;
export const UNNAMED_COMPUTER = 'Unnamed computer';
export const MATCH_ALREADY_STARTED = 'Match already started.';

/** Normalize persisted, edited and wire names without coercing non-string values. */
export function normalizeComputerName(value: unknown): string {
  if (typeof value !== 'string') return '';
  const name = value.replace(/\p{Cc}/gu, '').replace(/\s+/g, ' ').trim();
  // Count Unicode code points so truncation never splits a surrogate pair.
  return Array.from(name).slice(0, MAX_COMPUTER_NAME_LENGTH).join('').trimEnd();
}

/** Validate the epoch at the point a lobby or session consumes a wire message. */
export function readMatchEpoch(message: object): MatchEpoch | undefined {
  const epoch = 'epoch' in message ? message.epoch : undefined;
  return typeof epoch === 'number' && Number.isSafeInteger(epoch) && epoch > 0 ? epoch : undefined;
}

function roomCode(value: string | null): RoomCode | null {
  const code = value?.trim();
  return code ? code : null;
}

/** Six uniformly random base32 characters, avoiding easily confused glyphs. */
export function generatePhoneRoomCode(): RoomCode {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (byte) => alphabet[byte & 31]).join('');
}

/** Build from the game page URL, retaining its path for sub-path hosting. */
export function buildRoomUrl(page: string | URL, room: RoomCode): string {
  const code = roomCode(room);
  if (!code) throw new Error('Room code is required.');
  const url = new URL(page);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', code);
  return url.href;
}

export function parseRoomUrl(url: string | URL): RoomCode | null {
  try {
    return roomCode(new URL(url).searchParams.get('room'));
  } catch {
    return null;
  }
}

/** Build relative to the game page, not the domain root. */
export function buildControllerUrl(page: string | URL, room: RoomCode, slot: number): string {
  if (!Number.isInteger(slot) || slot < 0 || slot >= MAX_WORMS) throw new Error('Invalid controller slot.');
  const code = roomCode(room);
  if (!code) throw new Error('Room code is required.');
  const url = new URL('controller/index.html', page);
  url.searchParams.set('room', code);
  url.searchParams.set('slot', String(slot));
  return url.href;
}

export function parseControllerUrl(url: string | URL): { room: RoomCode; slot: number } | null {
  try {
    const parsed = new URL(url);
    const room = roomCode(parsed.searchParams.get('room'));
    const raw = parsed.searchParams.get('slot');
    if (!room || raw === null || !/^(0|[1-9]\d*)$/.test(raw)) return null;
    const slot = Number(raw);
    return Number.isSafeInteger(slot) && slot < MAX_WORMS ? { room, slot } : null;
  } catch {
    return null;
  }
}
