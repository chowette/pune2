import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../src/i18n';
import { WEB_VERSION_URL } from '../../src/desktop';
import { buildControllerUrl, buildRoomUrl } from '../../src/net/protocol';
import type { LobbyView } from '../../src/net/protocol';
import { createOnlineSection } from '../../src/ui/menu/online';
import { createPhoneSlot } from '../../src/ui/menu/phone-slot';
import { buildMatchConfig } from '../../src/ui/menu/shell';
import { defaultSettings } from '../../src/ui/settings';

const qrPayloads = vi.hoisted(() => [] as string[]);
const desktop = vi.hoisted(() => ({
  isTauri: vi.fn(() => false), openExternal: vi.fn(async (url: string) => { void url; }),
}));
vi.mock('../../src/desktop', () => ({
  ...desktop, WEB_VERSION_URL: 'https://chowette.github.io/pune2/',
}));
vi.mock('qrcode-generator', () => ({
  default: () => ({
    addData: (value: string) => { qrPayloads.push(value); },
    make: () => {},
    createDataURL: () => 'data:image/gif;base64,qr',
  }),
}));

class ElementStub {
  readonly children: ElementStub[] = [];
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, (event: Event) => void>();
  readonly style = { color: '' };
  parentElement?: ElementStub;
  textContent = '';
  className = '';
  type = '';
  value = '';
  disabled = false;
  hidden = false;
  constructor(readonly tag: string, readonly ownerDocument: DocumentStub) {}
  append(...children: ElementStub[]): void {
    children.forEach((child) => { child.parentElement = this; });
    this.children.push(...children);
  }
  replaceChildren(...children: ElementStub[]): void {
    this.children.splice(0).forEach((child) => { child.parentElement = undefined; });
    this.append(...children);
  }
  remove(): void {
    const siblings = this.parentElement?.children;
    if (siblings) siblings.splice(siblings.indexOf(this), 1);
    this.parentElement = undefined;
  }
  focus(): void {
    if (this.disabled || this.hidden || this.parentElement?.hidden) return;
    this.ownerDocument.activeElement = this;
  }
  setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
  addEventListener(type: string, listener: (event: Event) => void): void { this.listeners.set(type, listener); }
  dispatch(event: Event): void { this.listeners.get(event.type)?.(event); }
  click(): void { if (!this.disabled) this.dispatch(new Event('click')); }
  blur(): void { this.dispatch(new Event('change')); }
}

class DocumentStub {
  activeElement?: ElementStub;
  createElement(tag: string): ElementStub { return new ElementStub(tag, this); }
}

function elements(root: ElementStub): ElementStub[] {
  return [root, ...root.children.flatMap(elements)];
}

function find(root: ElementStub, predicate: (element: ElementStub) => boolean): ElementStub {
  const found = elements(root).find(predicate);
  if (!found) throw new Error('Element not found');
  return found;
}

const page = 'https://example.test/pune/index.html?room=ABC%201#fragment';

function setup(url = page, webRtcAvailable = true) {
  const actions = {
    create: vi.fn(async () => {}), join: vi.fn(async (room: string) => { void room; }),
    watch: vi.fn(async (room: string) => { void room; }), leave: vi.fn(), setComputerName: vi.fn(),
  };
  const section = createOnlineSection(actions, url, 'Dizzy Worm', webRtcAvailable);
  const root = new DocumentStub().createElement('div');
  section.mountInvite!(root as unknown as HTMLElement);
  section.mount(root as unknown as HTMLElement);
  const button = (text: string) => find(root, (element) => element.tag === 'button'
    && (element.attributes.get('aria-label') ?? element.textContent) === text);
  const input = find(root, (element) => element.attributes.get('aria-label') === 'Room code');
  const name = find(root, (element) => element.tag === 'label' && element.children[0]?.textContent === 'This device:')
    .children[1];
  return { actions, section, root, button, input, name };
}

function lobby(): LobbyView {
  const settings = buildMatchConfig(defaultSettings());
  return {
    room: 'ABC 1', hostId: 'host', settings, observers: [], matchRunning: false,
    players: [
      { peerId: 'host', localSlot: 0, slot: 0, player: settings.slots[0] },
      { peerId: 'remote', localSlot: 2, slot: 6, player: { ...settings.slots[1], name: 'Remote' } },
    ],
  };
}

beforeEach(() => { qrPayloads.length = 0; desktop.isTauri.mockReset().mockReturnValue(false); desktop.openExternal.mockClear(); });
afterEach(() => setLanguage('en'));

describe('online room section', () => {
  it('disables every entry action and translates the external web link without WebRTC', async () => {
    const app = setup(page, false);
    for (const label of ['Create room', 'Join room', 'Join room ABC 1', 'Watch instead']) {
      const button = app.button(label);
      expect(button.disabled).toBe(true);
      button.click();
      button.dispatch(new Event('click'));
    }
    expect(app.actions.create).not.toHaveBeenCalled();
    expect(app.actions.join).not.toHaveBeenCalled();
    expect(app.actions.watch).not.toHaveBeenCalled();
    const link = find(app.root, (item) => item.tag === 'a');
    expect(link.attributes.get('href')).toBe(WEB_VERSION_URL);
    expect(link.textContent).toBe('web version');
    const click = new Event('click', { cancelable: true });
    link.dispatch(click);
    expect(click.defaultPrevented).toBe(true);
    expect(desktop.openExternal).toHaveBeenCalledExactlyOnceWith(WEB_VERSION_URL);
    setLanguage('fr');
    app.section.relabel!();
    expect(link.textContent).toBe('version web');
    expect(elements(app.root).some((item) => item.textContent.includes('WebRTC n’est pas pris en charge'))).toBe(true);
  });

  it('translates a host refusal and unnamed roster on a live language switch', async () => {
    const app = setup();
    app.actions.join.mockRejectedValueOnce(new Error('Match already started.'));
    app.button('Join room').click();
    await vi.waitFor(() => expect(app.button('Watch instead').hidden).toBe(false));
    setLanguage('fr');
    app.section.relabel!();
    expect(find(app.root, (item) => item.attributes.get('role') === 'status').textContent)
      .toBe('La partie a déjà commencé.');
    app.section.setView(lobby(), 'host');
    const roster = find(app.root, (item) => item.attributes.get('aria-label') === 'Liste du salon');
    expect(roster.children[0].children[0].textContent).toBe('Appareil sans nom (hôte, vous)');
    expect(find(app.root, (item) => item.tag === 'h3').textContent).toBe('Salon ABC 1');
  });
  it.each(['Join room', 'Join room ABC 1'])('offers an enabled focused watch action after %s refusal', async (join) => {
    const app = setup();
    app.actions.join.mockRejectedValueOnce(new Error('Match already started.'));
    app.button(join).click();
    await vi.waitFor(() => expect(app.button('Watch instead').hidden).toBe(false));
    const watch = app.button('Watch instead');
    expect(watch.disabled).toBe(false);
    expect(app.root.ownerDocument.activeElement).toBe(watch);
    watch.click();
    await vi.waitFor(() => expect(app.actions.watch).toHaveBeenCalledExactlyOnceWith('ABC 1'));
    expect(watch.hidden).toBe(true);
  });

  it('only offers watch for a join refusal and clears it on other errors, success and leave', async () => {
    const app = setup();
    const watch = app.button('Watch instead');
    app.section.setView(lobby());
    app.section.setError('Match already started.');
    expect(watch.hidden).toBe(true);
    app.section.setView(null);
    app.actions.join.mockRejectedValueOnce(new Error('Match already started.'));
    app.button('Join room').click();
    await vi.waitFor(() => expect(watch.hidden).toBe(false));
    app.section.setError('Offline');
    expect(watch.hidden).toBe(true);
    app.actions.join.mockRejectedValueOnce(new Error('Match already started.'));
    app.button('Join room').click();
    await vi.waitFor(() => expect(watch.hidden).toBe(false));
    app.section.setView(lobby());
    expect(watch.hidden).toBe(true);
    app.section.setView(null);
    expect(watch.hidden).toBe(true);
  });
  it('focuses the invite Join button without joining until clicked', async () => {
    const app = setup();
    app.section.read(defaultSettings());
    expect(app.input.value).toBe('ABC 1');
    const join = app.button('Join room ABC 1');
    expect(join.textContent).toBe('Join');
    app.section.reveal();
    expect(app.root.ownerDocument.activeElement).toBe(join);
    expect(app.actions.create).not.toHaveBeenCalled();
    expect(app.actions.join).not.toHaveBeenCalled();
    app.input.value = '  OTHER  ';
    join.click();
    expect(app.actions.join).toHaveBeenCalledExactlyOnceWith('ABC 1');
    await Promise.resolve();
  });

  it('does not show an invite hint without a valid room code', () => {
    for (const url of ['https://example.test/', 'https://example.test/?room=%20']) {
      const app = setup(url);
      expect(app.input.value).toBe('');
      app.section.reveal();
      expect(app.root.ownerDocument.activeElement).toBeUndefined();
      expect(elements(app.root).some((element) => element.className.includes('menu-online__invite'))).toBe(false);
      expect(app.actions.join).not.toHaveBeenCalled();
    }
  });

  it('creates rooms and displays errors rather than joining implicitly', async () => {
    const app = setup();
    app.actions.create.mockRejectedValueOnce(new Error('Offline'));
    app.button('Create room').click();
    await Promise.resolve();
    expect(app.actions.create).toHaveBeenCalledOnce();
    const status = find(app.root, (element) => element.attributes.get('role') === 'status');
    expect(status.textContent).toBe('Offline');
    const section = find(app.root, (element) => element.attributes.get('aria-label') === 'Online room');
    expect(section.children[2].children).toEqual([
      find(section, (element) => element.textContent === 'Friends elsewhere?'),
      app.button('Create room'), app.input, app.button('Join room'),
    ]);
    expect(app.actions.join).not.toHaveBeenCalled();
  });

  it.each(['rollback', 'host'] as const)('shows %s from the host without overwriting the guest preference', (mode) => {
    const app = setup();
    const local = { ...defaultSettings(), netMode: mode === 'host' ? 'rollback' as const : 'host' as const };
    app.section.read(local);
    const select = find(app.root, (element) => element.attributes.get('aria-label') === 'Online networking');
    app.section.setView({ ...lobby(), netMode: mode }, 'remote');
    expect(select.value).toBe(mode);
    expect(select.disabled).toBe(true);
    expect(app.section.write(local).netMode).toBe(local.netMode);
    app.section.setView(null);
    expect(select.disabled).toBe(false);
    expect(select.value).toBe(local.netMode);
    select.value = mode;
    select.dispatch(new Event('change'));
    expect(app.section.write(local).netMode).toBe(mode);
    app.section.setView({ ...lobby(), netMode: mode }, 'host');
    expect(select.disabled).toBe(false);
  });

  it('displays an older host as host-authoritative', () => {
    const app = setup();
    app.section.read(defaultSettings());
    app.section.setView(lobby(), 'remote');
    expect(find(app.root, (element) => element.attributes.get('aria-label') === 'Online networking').value).toBe('host');
  });

  it.each([
    ['  testRoom  ', 'testRoom'],
    ['  A & B  ', 'A & B'],
    ['   ', undefined],
    ['', undefined],
  ])('passes the trimmed create field %j as %j', async (value, expected) => {
    const app = setup();
    app.input.value = value;
    app.button('Create room').click();
    expect(app.actions.create).toHaveBeenCalledExactlyOnceWith(expected);
    await Promise.resolve();
  });

  it('renders the exact protocol URL in both link and QR', () => {
    const app = setup();
    app.section.setView(lobby());
    const url = buildRoomUrl(page, 'ABC 1');
    expect(qrPayloads.at(-1)).toBe(url);
    expect(find(app.root, (element) => element.tag === 'a').attributes.get('href')).toBe(url);
    expect(find(app.root, (element) => element.tag === 'img').attributes.get('src')).toMatch(/^data:image/);
  });

  it('uses the public web base for desktop room links and QR payloads', () => {
    desktop.isTauri.mockReturnValue(true);
    const app = setup('tauri://localhost/?room=ABC%201');
    app.section.setView(lobby());
    const url = buildRoomUrl(WEB_VERSION_URL, 'ABC 1');
    expect(qrPayloads.at(-1)).toBe(url);
    expect(find(app.root, (element) => element.tag === 'a').attributes.get('href')).toBe(url);
  });

  it('groups players by computer in join order, sorts slots, and renders names as text', () => {
    const app = setup();
    const view = lobby();
    const [host, remote] = view.players;
    const secondHost = { ...host, slot: 2, localSlot: 2, player: { ...host.player, name: '<i>Player 3</i>' } };
    app.section.setView({
      ...view,
      players: [secondHost, remote, host],
      computers: [
        { peerId: 'host', name: '  Sneaky\u0000   Worm  ' },
        { peerId: 'watcher', name: '<img src=x>' },
        { peerId: 'remote', name: 'Sleepy Slug' },
      ],
      observers: [{ peerId: 'watcher' }],
    }, 'watcher');
    const [hosting, watching, guest] = find(app.root, (item) => item.attributes.get('aria-label') === 'Room roster').children;
    expect(hosting.children[0].textContent).toBe('Sneaky Worm (host)');
    expect(hosting.children[1].children.map((item) => item.textContent)).toEqual([
      'Player 1 (slot 1)', '<i>Player 3</i> (slot 3)',
    ]);
    expect(watching.children[0].textContent).toBe('<img src=x> (you, watching)');
    expect(watching.children[0].children).toHaveLength(0);
    expect(watching.children).toHaveLength(1);
    expect(guest.children[0].textContent).toBe('Sleepy Slug');
    expect(guest.children[1].children[0]).toMatchObject({ textContent: 'Remote (slot 7)', style: { color: remote.player.color } });
  });

  it('falls back to an unnamed computer per peer with an older host', () => {
    const app = setup();
    app.section.setView({ ...lobby(), observers: [{ peerId: 'watcher' }] }, 'host');
    const roster = find(app.root, (item) => item.attributes.get('aria-label') === 'Room roster');
    expect(roster.children.map((item) => item.children[0].textContent)).toEqual([
      'Unnamed device (host, you)', 'Unnamed device', 'Unnamed device (watching)',
    ]);
  });

  it('commits the computer name on Enter or change even in a read-only room, and reverts a blank edit', () => {
    const app = setup();
    app.section.setView(lobby(), 'remote');
    app.section.setReadOnly(true);
    expect(app.name.disabled).toBe(false);
    expect(app.name.value).toBe('Dizzy Worm');
    app.name.value = '  Sleepy   Slug  ';
    app.name.dispatch(new Event('input'));
    expect(app.actions.setComputerName).not.toHaveBeenCalled();
    app.name.dispatch(Object.assign(new Event('keydown'), { code: 'Enter' }));
    expect(app.name.value).toBe('Sleepy Slug');
    expect(app.actions.setComputerName).toHaveBeenCalledExactlyOnceWith('Sleepy Slug');
    app.name.value = '  ';
    app.name.dispatch(new Event('change'));
    expect(app.name.value).toBe('Sleepy Slug');
    expect(app.actions.setComputerName).toHaveBeenCalledOnce();
  });

  it('notes a running match to a guest back home, but not while watching, after it or to the host', () => {
    const app = setup();
    app.section.setView({ ...lobby(), matchRunning: true }, 'remote');
    const note = find(app.root, (element) => element.className === 'menu-online__note');
    expect(note.textContent).toBe('Match in progress. Players ticked here join the next one.');
    expect(note.hidden).toBe(false);
    app.section.setReadOnly(true);
    expect(note.hidden).toBe(true);
    app.section.setReadOnly(false);
    expect(note.hidden).toBe(false);
    // Unlike errors, roster updates keep it.
    app.section.setView({ ...lobby(), matchRunning: true, observers: [{ peerId: 'watcher' }] }, 'watcher');
    expect(note.hidden).toBe(false);
    app.section.setView(lobby(), 'remote');
    expect(note.hidden).toBe(true);
    app.section.setView({ ...lobby(), matchRunning: true }, 'host');
    expect(note.hidden).toBe(true);
  });

  it('keeps leave active while read-only and restores controls after leaving', () => {
    const app = setup();
    app.section.setView(lobby());
    app.section.setReadOnly(true);
    expect(app.button('Join room').disabled).toBe(true);
    expect(app.button('Create room').disabled).toBe(true);
    expect(app.button('Leave room').disabled).toBe(false);
    app.button('Leave room').click();
    expect(app.actions.leave).toHaveBeenCalledOnce();
    app.section.setView(null);
    app.section.setReadOnly(false);
    expect(app.button('Join room').disabled).toBe(false);
    expect(elements(app.root).some((element) => element.textContent === 'Leave room')).toBe(false);
  });

  it.each(['A & B', '239AYZ'])('uses the controller builder for the phone link and QR payload (%s)', (room) => {
    const doc = new DocumentStub();
    const view = { room, slot: 7, color: '#ffffff', connected: false };
    const root = createPhoneSlot(doc as unknown as Document, page, view) as unknown as ElementStub;
    const url = buildControllerUrl(page, view.room, view.slot);
    expect(qrPayloads.at(-1)).toBe(url);
    expect(find(root, (element) => element.tag === 'a').attributes.get('href')).toBe(url);
    expect(find(root, (element) => element.tag === 'a').textContent).toBe(url);
    expect(find(root, (element) => element.tag === 'p').textContent).toBe('Scan to connect phone');
  });
});
