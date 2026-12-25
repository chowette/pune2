import { buildRoomUrl, MATCH_ALREADY_STARTED, normalizeComputerName, parseRoomUrl, UNNAMED_COMPUTER } from '../../net/protocol';
import type { LobbyActions, LobbyView, PeerId } from '../../net/protocol';
import type { MenuSection } from '../types';
import { createQrLink } from './phone-slot';
import './online.css';

export interface OnlineSection extends MenuSection {
  /** null means that no room is currently joined. */
  setView(view: LobbyView | null, selfId?: PeerId): void;
  /** Show a host validation error, or clear it after an accepted roster. */
  setError(error: string | null): void;
  /** Focus the invite action when the page contains a room invitation. */
  reveal(): void;
}

/** Group players by computer while retaining the host's member order. */
function renderRoster(roster: HTMLElement, view: LobbyView, selfId?: PeerId): void {
  const doc = roster.ownerDocument;
  // Older hosts report only players and observers, so recover their peer IDs from both lists.
  const computers = view.computers ?? Array.from(
    new Set([view.hostId, ...view.players.map(({ peerId }) => peerId), ...view.observers.map(({ peerId }) => peerId)]),
    (peerId) => ({ peerId, name: UNNAMED_COMPUTER }),
  );
  const players = [...view.players].sort((a, b) => a.slot - b.slot);
  roster.replaceChildren(...computers.map(({ peerId, name }) => {
    const localPlayers = players.filter((player) => player.peerId === peerId);
    const markers = [
      ...(peerId === view.hostId ? ['host'] : []),
      ...(peerId === selfId ? ['you'] : []),
      ...(localPlayers.length === 0 ? ['watching'] : []),
    ];
    const computer = doc.createElement('li');
    const label = doc.createElement('span');
    const computerName = normalizeComputerName(name) || UNNAMED_COMPUTER;
    label.textContent = markers.length ? `${computerName} (${markers.join(', ')})` : computerName;
    computer.append(label);
    if (localPlayers.length) {
      const slots = doc.createElement('ul');
      for (const { player, slot } of localPlayers) {
        const entry = doc.createElement('li');
        entry.textContent = `${player.name} (slot ${slot + 1})`;
        entry.style.color = player.color;
        slots.append(entry);
      }
      computer.append(slots);
    }
    return computer;
  }));
}

/** URL room codes are only suggestions; joining always requires an explicit action. */
export function createOnlineSection(
  actions: LobbyActions, page: string | URL = window.location.href, initialName = UNNAMED_COMPUTER,
): OnlineSection {
  const inviteCode = parseRoomUrl(page);
  let computerName = normalizeComputerName(initialName) || UNNAMED_COMPUTER;
  let view: LobbyView | null = null;
  let selfId: PeerId | undefined;
  let readOnly = false;
  let busy = false;
  let root: HTMLElement | undefined;
  let input: HTMLInputElement;
  let create: HTMLButtonElement;
  let join: HTMLButtonElement;
  let leave: HTMLButtonElement;
  let status: HTMLElement;
  let watch: HTMLButtonElement;
  let watchRoom: string | undefined;
  let entry: HTMLElement;
  let room: HTMLElement;
  let title: HTMLElement;
  let matchNote: HTMLElement;
  let roomLink: HTMLElement;
  let roster: HTMLElement;
  let renderedRoom: string | undefined;
  let invite: HTMLElement | undefined;
  let inviteJoin: HTMLButtonElement | undefined;

  function render(): void {
    if (!root) return;
    const unavailable = readOnly || busy || view !== null;
    create.disabled = unavailable;
    join.disabled = unavailable;
    input.disabled = unavailable;
    if (invite) invite.hidden = view !== null;
    if (inviteJoin) inviteJoin.disabled = unavailable;
    watch.hidden = !watchRoom || view !== null;
    watch.disabled = busy || readOnly;
    entry.hidden = view !== null;
    room.hidden = view === null;
    if (!view) {
      leave.remove();
      return;
    }
    if (leave.parentElement !== room) room.append(leave);
    // A guest back home during a match plays the next one (D45).
    matchNote.hidden = readOnly || !view.matchRunning || selfId === view.hostId;
    if (renderedRoom !== view.room) {
      renderedRoom = view.room;
      title.textContent = `Room ${view.room}`;
      roomLink.replaceChildren(createQrLink(root.ownerDocument, buildRoomUrl(page, view.room), 'Room'));
    }
    renderRoster(roster, view, selfId);
  }

  function createNameField(doc: Document): HTMLElement {
    const label = doc.createElement('label');
    label.className = 'menu-online__line';
    const caption = doc.createElement('span');
    caption.textContent = 'This computer:';
    const editor = doc.createElement('input');
    editor.type = 'text';
    editor.value = computerName;
    // The name belongs to the browser, not to player settings or match locks.
    editor.addEventListener('input', (event) => event.stopPropagation());
    editor.addEventListener('change', (event) => {
      event.stopPropagation();
      const name = normalizeComputerName(editor.value);
      editor.value = name || computerName;
      if (name && name !== computerName) {
        computerName = name;
        actions.setComputerName(name);
      }
    });
    editor.addEventListener('keydown', (event) => {
      if (event.code === 'Enter' && !event.isComposing) editor.blur();
    });
    label.append(caption, editor);
    return label;
  }

  function setError(error: string | null): void {
    watchRoom = undefined;
    status.textContent = error ?? '';
    status.hidden = !error;
    if (watch) watch.hidden = true;
  }

  async function run(action: () => Promise<void>, joiningRoom?: string): Promise<void> {
    if (busy || readOnly || view) return;
    busy = true;
    setError(null);
    render();
    try {
      await action();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to enter room.');
      if (joiningRoom && !view && error instanceof Error && error.message === MATCH_ALREADY_STARTED) {
        watchRoom = joiningRoom;
      }
    } finally {
      busy = false;
      render();
      if (watchRoom && !watch.hidden && !watch.disabled) watch.focus();
    }
  }

  return {
    mountInvite(parent) {
      if (!inviteCode) return;
      const doc = parent.ownerDocument;
      invite = doc.createElement('div');
      invite.className = 'menu-online__line menu-online__invite';
      const label = doc.createElement('span');
      label.textContent = `Join room ${inviteCode}`;
      inviteJoin = doc.createElement('button');
      inviteJoin.type = 'button';
      inviteJoin.textContent = 'Join';
      inviteJoin.setAttribute('aria-label', label.textContent);
      inviteJoin.addEventListener('click', () => { void run(() => actions.join(inviteCode), inviteCode); });
      invite.append(label, inviteJoin);
      parent.append(invite);
      render();
    },
    mount(parent) {
      const doc = parent.ownerDocument;
      root = doc.createElement('section');
      root.className = 'menu-online';
      root.setAttribute('aria-label', 'Online room');
      entry = doc.createElement('div');
      entry.className = 'menu-online__line';
      const prompt = doc.createElement('span');
      prompt.textContent = 'Friends elsewhere?';
      input = doc.createElement('input');
      input.type = 'text';
      input.setAttribute('aria-label', 'Room code');
      input.value = parseRoomUrl(page) ?? '';
      create = doc.createElement('button');
      create.type = 'button';
      create.textContent = 'Create room';
      create.addEventListener('click', () => { void run(() => actions.create(input.value.trim() || undefined)); });
      join = doc.createElement('button');
      join.type = 'button';
      join.textContent = 'Join';
      join.setAttribute('aria-label', 'Join room');
      join.addEventListener('click', () => {
        const code = input.value.trim();
        if (!code) {
          setError('Enter a room code.');
          return;
        }
        void run(() => actions.join(code), code);
      });
      entry.append(prompt, create, input, join);
      leave = doc.createElement('button');
      leave.type = 'button';
      leave.textContent = 'Leave room';
      leave.addEventListener('click', () => { if (view) actions.leave(); });
      const statusLine = doc.createElement('div');
      statusLine.className = 'menu-online__status';
      status = doc.createElement('p');
      status.setAttribute('role', 'status');
      watch = doc.createElement('button');
      watch.type = 'button';
      watch.textContent = 'Watch instead';
      watch.className = 'menu-online__watch';
      watch.addEventListener('click', () => {
        const code = watchRoom;
        if (code) void run(() => actions.watch(code));
      });
      statusLine.append(status, watch);
      room = doc.createElement('div');
      room.className = 'menu-online__room';
      title = doc.createElement('h3');
      matchNote = doc.createElement('p');
      matchNote.className = 'menu-online__note';
      matchNote.textContent = 'Match in progress. Players ticked here join the next one.';
      roomLink = doc.createElement('div');
      roster = doc.createElement('ul');
      roster.setAttribute('aria-label', 'Room roster');
      roster.className = 'menu-online__computers';
      room.append(title, matchNote, roomLink, roster);
      root.append(createNameField(doc), entry, room, statusLine);
      parent.append(root);
      setError(null);
      render();
    },
    read() {},
    write(settings) { return settings; },
    setReadOnly(value) { readOnly = value; render(); },
    setView(value, peerId) {
      view = value;
      selfId = peerId;
      if (value) setError(null);
      render();
    },
    setError,
    reveal() {
      if (invite && !invite.hidden) inviteJoin?.focus();
    },
  };
}
