import { buildRoomUrl, MATCH_ALREADY_STARTED, normalizeComputerName, parseRoomUrl, UNNAMED_COMPUTER } from '../../net/protocol';
import { isTauri, openExternal, WEB_VERSION_URL } from '../../desktop';
import { errorText, t } from '../../i18n';
import type { LobbyActions, LobbyView, PeerId } from '../../net/protocol';
import type { NetMode } from '../../net/protocol';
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
      ...(peerId === view.hostId ? [t('host')] : []),
      ...(peerId === selfId ? [t('you')] : []),
      ...(localPlayers.length === 0 ? [t('watching')] : []),
    ];
    const computer = doc.createElement('li');
    const label = doc.createElement('span');
    const rawName = normalizeComputerName(name) || UNNAMED_COMPUTER;
    const computerName = rawName === UNNAMED_COMPUTER ? t('unnamedComputer') : rawName;
    label.textContent = markers.length ? `${computerName} (${markers.join(', ')})` : computerName;
    computer.append(label);
    if (localPlayers.length) {
      const slots = doc.createElement('ul');
      for (const { player, slot } of localPlayers) {
        const entry = doc.createElement('li');
        entry.textContent = t('rosterSlot', player.name, slot + 1);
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
  webRtcAvailable = true,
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
  let nameEditor: HTMLInputElement | undefined;
  let displayedName = '';
  let savedMode: NetMode = 'rollback';
  let modeSelect: HTMLSelectElement;
  let lastError: string | null = null;
  const labels: (() => void)[] = [];

  function displayName(): string {
    return computerName === UNNAMED_COMPUTER ? t('unnamedComputer') : computerName;
  }

  function render(): void {
    if (!root) return;
    const unavailable = !webRtcAvailable || readOnly || busy || view !== null;
    create.disabled = unavailable;
    join.disabled = unavailable;
    input.disabled = unavailable;
    modeSelect.disabled = readOnly || (view !== null && selfId !== view.hostId);
    modeSelect.value = view && selfId !== view.hostId ? view.netMode ?? 'host' : savedMode;
    if (invite) invite.hidden = view !== null;
    if (inviteJoin) inviteJoin.disabled = unavailable;
    watch.hidden = !watchRoom || view !== null;
    watch.disabled = !webRtcAvailable || busy || readOnly;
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
      title.textContent = t('roomTitle', view.room);
      roomLink.replaceChildren(createQrLink(
        root.ownerDocument, buildRoomUrl(isTauri() ? WEB_VERSION_URL : page, view.room), t('room'),
      ));
    }
    renderRoster(roster, view, selfId);
  }

  function createNameField(doc: Document): HTMLElement {
    const label = doc.createElement('label');
    label.className = 'menu-online__line';
    const caption = doc.createElement('span');
    labels.push(() => { caption.textContent = t('thisComputer'); });
    const editor = doc.createElement('input');
    editor.type = 'text';
    nameEditor = editor;
    displayedName = displayName();
    editor.value = displayedName;
    // The name belongs to the browser, not to player settings or match locks.
    editor.addEventListener('input', (event) => event.stopPropagation());
    editor.addEventListener('change', (event) => {
      event.stopPropagation();
      const name = editor.value === displayedName ? computerName : normalizeComputerName(editor.value);
      editor.value = name || displayName();
      if (name && name !== computerName) {
        computerName = name;
        actions.setComputerName(name);
      }
      displayedName = displayName();
      editor.value = displayedName;
    });
    editor.addEventListener('keydown', (event) => {
      if (event.code === 'Enter' && !event.isComposing) editor.blur();
    });
    label.append(caption, editor);
    return label;
  }

  function setError(error: string | null): void {
    watchRoom = undefined;
    lastError = error;
    status.textContent = error ? errorText(error) : '';
    status.hidden = !error;
    if (watch) watch.hidden = true;
  }

  async function run(action: () => Promise<void>, joiningRoom?: string): Promise<void> {
    if (!webRtcAvailable || busy || readOnly || view) return;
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
      labels.push(() => { label.textContent = t('inviteRoom', inviteCode); });
      inviteJoin = doc.createElement('button');
      inviteJoin.type = 'button';
      inviteJoin.textContent = 'Join';
      inviteJoin.setAttribute('aria-label', label.textContent);
      const inviteButton = inviteJoin;
      labels.push(() => {
        inviteButton.textContent = t('join');
        inviteButton.setAttribute('aria-label', t('inviteRoom', inviteCode));
      });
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
      labels.push(() => { root?.setAttribute('aria-label', t('onlineRoom')); });
      const modeLabel = doc.createElement('label');
      modeLabel.className = 'menu-online__line';
      const modeCaption = doc.createElement('span');
      labels.push(() => { modeCaption.textContent = t('netMode'); });
      modeSelect = doc.createElement('select');
      labels.push(() => { modeSelect.setAttribute('aria-label', t('netMode')); });
      const rollbackOption = doc.createElement('option');
      rollbackOption.value = 'rollback';
      labels.push(() => { rollbackOption.textContent = t('netModeRollback'); });
      const hostOption = doc.createElement('option');
      hostOption.value = 'host';
      labels.push(() => { hostOption.textContent = t('netModeHost'); });
      modeSelect.append(rollbackOption, hostOption);
      modeSelect.addEventListener('change', () => {
        if (!modeSelect.disabled) savedMode = modeSelect.value === 'host' ? 'host' : 'rollback';
      });
      modeLabel.append(modeCaption, modeSelect);
      entry = doc.createElement('div');
      entry.className = 'menu-online__line';
      const prompt = doc.createElement('span');
      prompt.textContent = 'Friends elsewhere?';
      labels.push(() => { prompt.textContent = t('friendsElsewhere'); });
      input = doc.createElement('input');
      input.type = 'text';
      input.setAttribute('aria-label', 'Room code');
      labels.push(() => { input.setAttribute('aria-label', t('roomCode')); });
      input.value = parseRoomUrl(page) ?? '';
      create = doc.createElement('button');
      create.type = 'button';
      create.textContent = 'Create room';
      labels.push(() => { create.textContent = t('createRoom'); });
      create.addEventListener('click', () => { void run(() => actions.create(input.value.trim() || undefined)); });
      join = doc.createElement('button');
      join.type = 'button';
      join.textContent = 'Join';
      join.setAttribute('aria-label', 'Join room');
      labels.push(() => { join.textContent = t('join'); join.setAttribute('aria-label', t('joinRoom')); });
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
      labels.push(() => { leave.textContent = t('leaveRoom'); });
      leave.addEventListener('click', () => { if (view) actions.leave(); });
      const statusLine = doc.createElement('div');
      statusLine.className = 'menu-online__status';
      status = doc.createElement('p');
      status.setAttribute('role', 'status');
      watch = doc.createElement('button');
      watch.type = 'button';
      watch.textContent = 'Watch instead';
      labels.push(() => { watch.textContent = t('watchInstead'); });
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
      labels.push(() => { matchNote.textContent = t('matchInProgress'); });
      roomLink = doc.createElement('div');
      roster = doc.createElement('ul');
      roster.setAttribute('aria-label', 'Room roster');
      labels.push(() => { roster.setAttribute('aria-label', t('roomRoster')); });
      roster.className = 'menu-online__computers';
      room.append(title, matchNote, roomLink, roster);
      root.append(createNameField(doc), modeLabel, entry, room, statusLine);
      if (!webRtcAvailable) {
        const notice = doc.createElement('p');
        const message = doc.createElement('span');
        const link = doc.createElement('a');
        link.setAttribute('href', WEB_VERSION_URL);
        link.addEventListener('click', (event) => {
          event.preventDefault();
          void openExternal(WEB_VERSION_URL);
        });
        labels.push(() => {
          message.textContent = t('onlineUnavailable');
          link.textContent = t('webVersion');
        });
        notice.append(message, link);
        root.append(notice);
      }
      parent.append(root);
      setError(null);
      labels.forEach((update) => update());
      render();
    },
    relabel() {
      labels.forEach((update) => update());
      if (nameEditor && nameEditor.value === displayedName) nameEditor.value = displayName();
      displayedName = displayName();
      if (status) status.textContent = lastError ? errorText(lastError) : '';
      renderedRoom = undefined;
      render();
    },
    read(settings) { savedMode = settings.netMode; render(); },
    write(settings) { return view && selfId !== view.hostId ? settings : { ...settings, netMode: savedMode }; },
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
