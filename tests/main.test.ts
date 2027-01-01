import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { INPUT_LEFT, INPUT_RIGHT } from '../src/input/types';
import { createClientLobby, createHostLobby } from '../src/net/lobby';
import { HostSession } from '../src/net/host-session';
import { createLoopbackNetwork } from '../src/net/loopback';
import { parseControllerUrl, parseRoomUrl } from '../src/net/protocol';
import type { ProtocolMessage } from '../src/net/protocol';
import { TICK_RATE } from '../src/sim/constants';
import { createMatch, hashState } from '../src/sim';
import * as snapshot from '../src/sim/snapshot';
import type { SimState } from '../src/sim/types';
import { COMPUTER_NAME_KEY } from '../src/ui/computer-name';
import { buildMatchConfig } from '../src/ui/menu/shell';
import { colorHue, hueColor } from '../src/ui/hue';
import { defaultSettings, loadSettings, saveSettings } from '../src/ui/settings';

const mocks = vi.hoisted(() => ({
  renderer: { setLook: vi.fn(), setGlow: vi.fn(), setPerformance: vi.fn(), render: vi.fn(), dispose: vi.fn() },
  audio: { unlock: vi.fn(async () => {}), play: vi.fn(), cue: vi.fn(), setMuted: vi.fn(), dispose: vi.fn() },
  hud: { update: vi.fn(), dispose: vi.fn() },
  sequence: { update: vi.fn(), dispose: vi.fn() },
  cursor: { setMatchMode: vi.fn(), dispose: vi.fn() },
  createSequence: vi.fn(),
  createCursor: vi.fn(),
  createHud: vi.fn(),
  introDurationMs: vi.fn(() => 2500),
  startLoop: vi.fn(),
  startClientLoop: vi.fn(),
  startRollbackLoop: vi.fn(),
  connect: vi.fn(),
  stopLoop: vi.fn(),
  setPaused: vi.fn(),
}));
vi.mock('../src/render', () => ({ createRenderer: async () => mocks.renderer }));
vi.mock('../src/audio', () => ({ createGameAudio: () => mocks.audio }));
vi.mock('../src/ui/hud', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/ui/hud')>(), createHud: mocks.createHud,
}));
vi.mock('../src/ui/cursor', () => ({ createCursor: mocks.createCursor }));
vi.mock('../src/ui/start-sequence', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/ui/start-sequence')>(),
  createStartSequence: mocks.createSequence,
  introDurationMs: mocks.introDurationMs,
}));
vi.mock('../src/loop', () => ({
  startLoop: mocks.startLoop, startClientLoop: mocks.startClientLoop, startRollbackLoop: mocks.startRollbackLoop,
}));
vi.mock('../src/net/trystero', () => ({ TrysteroTransport: { connect: mocks.connect } }));

class ElementStub extends EventTarget {
  children: ElementStub[] = [];
  parent?: ElementStub;
  attributes = new Map<string, string>();
  style = { cssText: '', left: '', top: '', width: '', height: '', transform: '', color: '', display: '',
    setProperty: vi.fn() };
  textContent = '';
  className = '';
  type = '';
  value = '';
  checked = false;
  disabled = false;
  hidden = false;
  open = false;
  maxLength = 0;
  min = '';
  max = '';
  step = '';
  clientWidth = 844;
  clientHeight = 390;
  rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  scrolled = false;
  classList = { add: (...names: string[]) => { this.className += ` ${names.join(' ')}`; } };

  constructor(readonly tag: string, readonly ownerDocument: DocumentStub) { super(); }
  get tagName(): string { return this.tag.toUpperCase(); }
  get parentElement(): ElementStub | undefined { return this.parent; }
  get nextSibling(): ElementStub | null {
    if (!this.parent) return null;
    return this.parent.children[this.parent.children.indexOf(this) + 1] ?? null;
  }
  setPointerCapture(): void {}
  getBoundingClientRect(): typeof this.rect { return this.rect; }
  scrollIntoView(): void { this.scrolled = true; }
  append(...children: (ElementStub | string)[]): void {
    for (const child of children) {
      if (typeof child === 'string') continue;
      child.remove();
      child.parent = this;
      this.children.push(child);
    }
  }
  insertBefore(child: ElementStub, before: ElementStub | null): void {
    child.remove();
    child.parent = this;
    const index = before ? this.children.indexOf(before) : -1;
    if (index < 0) this.children.push(child);
    else this.children.splice(index, 0, child);
  }
  replaceChildren(...children: ElementStub[]): void {
    this.children = [];
    this.textContent = '';
    this.append(...children);
  }
  remove(): void {
    if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = undefined;
  }
  setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
  getAttribute(name: string): string | null { return this.attributes.get(name) ?? null; }
  removeAttribute(name: string): void { this.attributes.delete(name); }
  override dispatchEvent(event: Event): boolean {
    // Bubbling re-dispatches on each ancestor, which would retarget the event: keep the origin, as a browser does.
    if (!event.target) Object.defineProperty(event, 'target', { value: this, configurable: true });
    const result = super.dispatchEvent(event);
    if (event.bubbles && !event.cancelBubble && this.parent) this.parent.dispatchEvent(event);
    return result;
  }
  click(): void {
    if (this.disabled) return;
    if (this.tag === 'input' && this.type === 'checkbox') this.checked = !this.checked;
    if (this.tag === 'summary' && this.parent?.tag === 'details') this.parent.open = !this.parent.open;
    this.dispatchEvent(new Event('click', { bubbles: true }));
    if (this.tag === 'input' && this.type === 'checkbox') {
      this.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
  getContext(): { drawImage(): void } { return { drawImage() {} }; }
  toDataURL(): string { return 'data:,'; }
  focus(): void { if (!this.disabled) this.ownerDocument.activeElement = this; }
  find(predicate: (element: ElementStub) => boolean): ElementStub | undefined {
    if (predicate(this)) return this;
    for (const child of this.children) {
      const found = child.find(predicate);
      if (found) return found;
    }
    return undefined;
  }
  querySelector(selector: string): ElementStub | null {
    const label = /^\[aria-label="([^"]+)"\]$/.exec(selector)?.[1];
    const player = /^\[data-player-activation="([^"]+)"\]$/.exec(selector)?.[1];
    if (player) return this.find((element) => element.attributes.get('data-player-activation') === player) ?? null;
    return this.find((element) => element.attributes.get('aria-label') === label) ?? null;
  }
}

class DocumentStub extends EventTarget {
  readonly body = this.createElement('body');
  readonly documentElement = this.createElement('html');
  readonly app = this.createElement('div');
  activeElement?: ElementStub;
  hidden = false;
  defaultView?: EventTarget;
  createElement(tag: string): ElementStub { return new ElementStub(tag, this); }
  createElementNS(_namespace: string, tag: string): ElementStub { return this.createElement(tag); }
  querySelector(): ElementStub { return this.app; }
}

class KeyboardEventStub extends Event {
  readonly code: string;
  readonly key: string;
  readonly repeat: boolean;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  constructor(type: string, init: KeyboardEventInit = {}) {
    super(type, init);
    this.code = init.code ?? '';
    this.key = init.key ?? '';
    this.repeat = init.repeat ?? false;
    this.altKey = init.altKey ?? false;
    this.ctrlKey = init.ctrlKey ?? false;
    this.metaKey = init.metaKey ?? false;
    this.shiftKey = init.shiftKey ?? false;
  }
}

function storage(): Pick<Storage, 'getItem' | 'setItem'> {
  const entries = new Map<string, string>();
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => { entries.set(key, value); },
  };
}

function computerNameInput(root: ElementStub): ElementStub {
  const label = root.find((item) => item.tag === 'label' && item.children[0]?.textContent === 'This device:');
  if (!label) throw new Error('Missing computer name field');
  return label.children[1];
}

function renameComputer(root: ElementStub, name: string): void {
  const field = computerNameInput(root);
  field.value = name;
  field.dispatchEvent(new Event('change', { bubbles: true }));
}

function rosterSlots(roster: ElementStub): ElementStub[] {
  return roster.children.flatMap((computer) => computer.children[1]?.children ?? []);
}

async function boot(store = storage(), href = 'http://localhost/', languages?: string[]) {
  const document = new DocumentStub();
  const window = Object.assign(new EventTarget(), {
    location: { href, search: new URL(href).search },
    screen: { width: 844, height: 390, orientation: Object.assign(new EventTarget(), { angle: 0 }) },
    innerWidth: 844, innerHeight: 390,
    getComputedStyle: () => ({ paddingTop: '0', paddingRight: '0', paddingBottom: '0', paddingLeft: '0' }),
  });
  document.defaultView = window;
  const pads: ({ index: number; connected: boolean; buttons: { pressed: boolean }[]; axes: number[] } | null)[] = [];
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', window);
  vi.stubGlobal('navigator', { getGamepads: () => pads, languages });
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => {
    const id = ++nextFrame;
    frames.set(id, frame);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id); });
  vi.stubGlobal('localStorage', store);
  vi.stubGlobal('KeyboardEvent', KeyboardEventStub);
  await import('../src/main');
  await vi.waitFor(() => expect(mocks.renderer.setLook).toHaveBeenCalled());
  const element = (label: string): ElementStub => {
    const found = document.app.find((item) => item.attributes.get('aria-label') === label);
    if (!found) throw new Error(`Missing ${label}`);
    return found;
  };
  const start = () => {
    const startButton = document.app.find((item) => item.tag === 'button' && item.textContent === 'Start match');
    if (!startButton) throw new Error('Missing start button');
    startButton.click();
  };
  const key = (code: string, repeat = false) => window.dispatchEvent(new KeyboardEventStub('keydown', {
    code, key: code, repeat, cancelable: true,
  }));
  const frame = () => {
    const callbacks = [...frames.values()];
    frames.clear();
    callbacks.forEach((callback) => callback(0));
  };
  const button = (text: string): ElementStub => {
    const found = document.app.find((item) => item.tag === 'button'
      && (item.textContent === text || item.getAttribute('aria-label') === text));
    if (!found) throw new Error(`Missing ${text}`);
    return found;
  };
  return { document, window, store, pads, element, start, key, frame, frames, button };
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubGlobal('RTCPeerConnection', class {});
  mocks.startLoop.mockReturnValue({ stop: mocks.stopLoop, setPaused: mocks.setPaused });
  mocks.startRollbackLoop.mockImplementation((session: { state: SimState }) => ({
    stop: mocks.stopLoop, setPaused: mocks.setPaused, restore: vi.fn(), confirmedState: () => session.state,
  }));
  mocks.connect.mockReset();
  mocks.createSequence.mockReturnValue(mocks.sequence);
  mocks.createCursor.mockReturnValue(mocks.cursor);
  mocks.createHud.mockReturnValue(mocks.hud);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function touchPointer(element: ElementStub, type: string, id: number, x: number, y: number): void {
  element.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { pointerId: id, clientX: x, clientY: y }));
}

function chooseHostMode(app: Awaited<ReturnType<typeof boot>>): void {
  const select = app.element('Online networking');
  select.value = 'host';
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

it('starts rollback by default on the host and publishes the selected mode', async () => {
  const network = createLoopbackNetwork();
  const transport = network.connect('host');
  mocks.connect.mockResolvedValue(transport);
  const app = await boot();
  app.element('Room code').value = 'rollback-room';
  app.button('Create room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  const guest = createClientLobby(network.connect('guest'), 'rollback-room', defaultSettings().slots);
  await guest.join();
  expect(guest.getView()?.netMode).toBe('rollback');
  app.start();
  expect(mocks.startRollbackLoop).toHaveBeenCalledOnce();
  expect(mocks.startLoop).not.toHaveBeenCalled();
  expect(mocks.startRollbackLoop.mock.calls[0][0]).toBeInstanceOf(
    (await import('../src/net/rollback-session')).RollbackSession,
  );
  guest.leave();
  app.window.dispatchEvent(new Event('pagehide'));
}, 20_000); // First test of the file: also pays for loading the whole app.

it('keeps a rollback guest running after its own drop notice and sends quit', async () => {
  const network = createLoopbackNetwork();
  const hostTransport = network.connect('host');
  const host = createHostLobby(hostTransport, 'invite', buildMatchConfig(defaultSettings()), {}, undefined, 'rollback');
  const guestTransport = network.connect('guest');
  const received = vi.fn();
  hostTransport.onMessage(received);
  mocks.connect.mockResolvedValue(guestTransport);
  const app = await boot(storage(), 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  const start = host.start(42);
  await vi.waitFor(() => expect(mocks.startRollbackLoop).toHaveBeenCalledOnce());
  const pollInput = mocks.startRollbackLoop.mock.calls[0][1] as () => void;
  expect(() => pollInput()).not.toThrow();
  hostTransport.send('guest', { type: 'peer-drop', epoch: start.epoch, peerId: 'guest', leaveTick: 0, changes: [] });
  await vi.waitFor(() => {
    const session = mocks.startRollbackLoop.mock.calls[0][0] as import('../src/net/rollback-session').RollbackSession;
    expect(() => session.setInput(start.slots.find(({ peerId }) => peerId === 'guest')!.slot, 0)).toThrow();
  });
  expect(() => pollInput()).not.toThrow();
  hostTransport.send('guest', { type: 'pause', epoch: start.epoch, pauseId: 1, names: ['Host'] });
  await vi.waitFor(() => expect(app.element('Paused').hidden).toBe(false));
  app.button('Quit to menu').click();
  await vi.waitFor(() => expect(received).toHaveBeenCalledWith('guest', { type: 'match-quit', epoch: start.epoch }));
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('rotates touch seats and a visible pause on orientation events without a resize', async () => {
  const app = await boot(storage(), 'http://localhost/?layout=phone');
  vi.useFakeTimers();
  const orientation = app.window.screen.orientation;
  orientation.angle = 90;
  app.start();
  const frame = app.document.app.find((element) => element.className === 'touch-frame')!;
  const scores = app.document.app.find((element) => element.className === 'touch-scores')!;
  const backdrop = app.document.app.find((element) => element.className === 'pause')!;
  const [dialog] = backdrop.children;
  expect(frame.style.transform).toBe('translate(-50%, -50%) rotate(0deg)');

  orientation.angle = 270;
  orientation.dispatchEvent(new Event('change'));
  expect(frame.style.transform).toBe('translate(-50%, -50%) rotate(-180deg)');
  expect([frame.style.width, frame.style.height]).toEqual(['844px', '390px']);
  expect(backdrop.hidden).toBe(true);
  expect(dialog.style.transform).toBe('');

  touchPointer(scores.children[1], 'pointerdown', 1, 48, 195);
  vi.advanceTimersByTime(600);
  expect(backdrop.hidden).toBe(false);
  expect(dialog.style.transform).toBe('rotate(-270deg)');
  orientation.angle = 90;
  app.window.dispatchEvent(new Event('orientationchange'));
  expect(frame.style.transform).toBe('translate(-50%, -50%) rotate(0deg)');
  expect(dialog.style.transform).toBe('rotate(-90deg)');
  orientation.angle = 270;
  orientation.dispatchEvent(new Event('change'));
  expect(dialog.style.transform).toBe('rotate(-270deg)');
  expect(backdrop.style.transform).toBe('');

  app.button('Quit to menu').click();
  orientation.angle = 90;
  orientation.dispatchEvent(new Event('change'));
  app.window.dispatchEvent(new Event('orientationchange'));
  app.window.dispatchEvent(new Event('resize'));
  expect(frame.style.transform).toBe('translate(-50%, -50%) rotate(-180deg)');
});

it('routes local touch bits, suppresses the sidebar and phone room, and pauses above the stage', async () => {
  vi.stubGlobal('isSecureContext', true);
  const store = storage();
  const settings = defaultSettings();
  settings.slots[0] = { ...settings.slots[0], binding: { kind: 'phone' } };
  saveSettings(settings, store);
  const app = await boot(store, 'http://localhost/?layout=phone');
  app.start();
  const controls = app.document.app.find((item) => item.className === 'touch-controls')!;
  const input = mocks.startLoop.mock.calls[0][1] as { read(): readonly number[] };
  touchPointer(controls, 'pointerdown', 1, 48, 99);
  touchPointer(controls, 'pointerdown', 2, 48, 291);
  expect(input.read()[0]).toBe(3);
  expect(mocks.connect).not.toHaveBeenCalled();
  expect(mocks.createHud).not.toHaveBeenCalled();
  const host = app.document.app.find((item) => item.className === 'touch-pause-host')!;
  const stage = app.document.app.find((item) => item.tag === 'canvas')!.parent!;
  expect(host.parent).not.toBe(stage);
  expect(host.children[0].className).toBe('pause');
  vi.useFakeTimers();
  const score = app.document.app.find((item) => item.className === 'touch-score')!;
  touchPointer(score, 'pointerdown', 3, 48, 195);
  vi.advanceTimersByTime(600);
  expect(host.children[0].hidden).toBe(false);
  expect(mocks.setPaused).toHaveBeenCalledWith(true);
  app.window.dispatchEvent(new Event('pagehide'));
});

it('passes touch bits through host setInput into authoritative online ticks', async () => {
  const network = createLoopbackNetwork();
  const transport = network.connect('host');
  const watcher = network.connect('watcher');
  const messages = vi.fn();
  watcher.onMessage(messages);
  mocks.connect.mockResolvedValue(transport);
  const app = await boot(storage(), 'http://localhost/?layout=phone');
  chooseHostMode(app);
  app.button('Create room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  app.start();
  const controls = app.document.app.find((item) => item.className === 'touch-controls')!;
  touchPointer(controls, 'pointerdown', 1, 48, 99);
  touchPointer(controls, 'pointerdown', 2, 796, 291);
  const input = mocks.startLoop.mock.calls[0][1] as { read(): readonly number[] };
  mocks.startLoop.mock.calls[0][6].step(input.read());
  await vi.waitFor(() => {
    const ticks = messages.mock.calls.find(([, message]) => message.type === 'ticks');
    expect(ticks?.[1].ticks[0].inputs.slice(0, 2)).toEqual([1, 1]);
  });
  watcher.close();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('maps guest seats to nonzero global slots and uses host-adjusted colors', async () => {
  const network = createLoopbackNetwork();
  const hostTransport = network.connect('host');
  const host = createHostLobby(hostTransport, 'invite', buildMatchConfig(defaultSettings()));
  mocks.connect.mockResolvedValue(network.connect('guest'));
  mocks.startClientLoop.mockReturnValue({ tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() });
  const app = await boot(storage(), 'http://localhost/?room=invite&layout=phone');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  const start = host.start(42);
  const owned = start.slots.filter(({ peerId }) => peerId === 'guest').sort((a, b) => a.localSlot - b.localSlot);
  expect(owned.map(({ slot }) => slot)).toEqual([2, 3]);
  expect(start.config.slots[owned[0].slot].color).not.toBe(defaultSettings().slots[0].color);
  const session = new HostSession({ epoch: start.epoch, transport: hostTransport, codec: snapshot,
    state: createMatch(start.config, start.seed), slots: start.slots });
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledOnce());
  const controls = app.document.app.find((item) => item.className === 'touch-controls')!;
  touchPointer(controls, 'pointerdown', 1, 48, 99);
  touchPointer(controls, 'pointerdown', 2, 796, 291);
  (mocks.startClientLoop.mock.calls[0][1] as () => void)();
  await new Promise((resolve) => setTimeout(resolve, 5));
  const tick = session.step();
  expect(tick.inputs[owned[0].slot]).toBe(1);
  expect(tick.inputs[owned[1].slot]).toBe(1);
  mocks.startClientLoop.mock.calls[0][3].update(session.state);
  const score = app.document.app.find((item) => item.className === 'touch-score')!;
  expect(score.style.color).toBe(start.config.slots[owned[0].slot].color);
  session.dispose();
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('lets a touch observer open its menu, dismiss it with Back, and long-press to reopen', async () => {
  const network = createLoopbackNetwork();
  const host = createHostLobby(network.connect('host'), 'invite', buildMatchConfig(defaultSettings()));
  host.start(42);
  mocks.connect.mockImplementation(async () => network.connect('watcher'));
  mocks.startClientLoop.mockReturnValue({ tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() });
  const app = await boot(storage(), 'http://localhost/?room=invite&layout=tablet');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Watch instead').hidden).toBe(false));
  app.button('Watch instead').click();
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledOnce());
  expect(app.document.app.find((item) => item.className === 'touch-button')).toBeUndefined();
  const score = app.document.app.find((item) => item.className === 'touch-score')!;
  vi.useFakeTimers();
  touchPointer(score, 'pointerdown', 1, 10, 10);
  vi.advanceTimersByTime(600);
  expect(app.element('Observing').hidden).toBe(false);
  expect(app.button('Quit to menu')).toBeDefined();
  touchPointer(score, 'pointerup', 1, 10, 10);
  const dialog = app.element('Observing').children[0];
  const back = dialog.children.find((element) => element.textContent === 'Back')!;
  back.click();
  expect(app.element('Observing').hidden).toBe(true);
  touchPointer(score, 'pointerdown', 2, 10, 10);
  vi.advanceTimersByTime(600);
  expect(app.element('Observing').hidden).toBe(false);
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('pauses local touch play when hidden and reacquires and releases its wake lock', async () => {
  const app = await boot(storage(), 'http://localhost/?layout=phone');
  const lock = Object.assign(new EventTarget(), { released: false, release: vi.fn(async () => {}) });
  const request = vi.fn(async () => lock);
  Object.assign(navigator, { wakeLock: { request } });
  app.start();
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  app.document.hidden = true;
  app.document.dispatchEvent(new Event('visibilitychange'));
  expect(mocks.setPaused).toHaveBeenCalledWith(true);
  lock.released = true;
  lock.dispatchEvent(new Event('release'));
  app.document.hidden = false;
  app.document.dispatchEvent(new Event('visibilitychange'));
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  app.window.dispatchEvent(new Event('pagehide'));
  expect(lock.release).toHaveBeenCalledOnce();
});

it('cancels the local touch resume countdown when the page becomes hidden', async () => {
  const app = await boot(storage(), 'http://localhost/?layout=phone');
  vi.useFakeTimers();
  app.start();
  app.key('Escape');
  const overlay = app.element('Paused');
  const resume = app.button('Resume');
  resume.click();
  expect(resume.disabled).toBe(true);
  vi.advanceTimersByTime(1000);
  app.document.hidden = true;
  app.document.dispatchEvent(new Event('visibilitychange'));
  expect(resume.disabled).toBe(false);
  vi.advanceTimersByTime(6000);
  expect(overlay.hidden).toBe(false);
  expect(overlay.children[0].children[0].textContent).toContain('game paused by');
  expect(mocks.setPaused).not.toHaveBeenCalledWith(false);
  app.document.hidden = false;
  app.document.dispatchEvent(new Event('visibilitychange'));
  expect(overlay.hidden).toBe(false);
  resume.click();
  vi.advanceTimersByTime(5000);
  expect(overlay.hidden).toBe(true);
  expect(mocks.setPaused).toHaveBeenLastCalledWith(false);
  app.window.dispatchEvent(new Event('pagehide'));
});

it('detects a French browser without saving the guessed language', async () => {
  const store = storage();
  const { document } = await boot(store, 'http://localhost/', ['fr-FR']);
  expect(document.documentElement.getAttribute('lang')).toBe('fr');
  expect(loadSettings(store).language).toBeUndefined();
});

it.each([
  ['  testRoom  ', 'testRoom'],
  ['  A & B  ', 'A & B'],
  ['  ', 'generated-uuid'],
  ['', 'generated-uuid'],
])('creates a host using room field %j as %j in transport and invite', async (value, expected) => {
  const randomUUID = vi.fn(() => 'generated-uuid');
  vi.stubGlobal('crypto', { randomUUID });
  const network = createLoopbackNetwork();
  mocks.connect.mockImplementation(async () => network.connect('host'));
  const app = await boot();
  app.element('Room code').value = value;
  app.button('Create room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  expect(mocks.connect).toHaveBeenCalledExactlyOnceWith(expected);
  expect(randomUUID).toHaveBeenCalledTimes(expected === 'generated-uuid' ? 1 : 0);
  const link = app.document.app.find((element) => element.tag === 'a' &&
    (element.getAttribute('href')?.includes('?room=') ?? false));
  expect(parseRoomUrl(link!.getAttribute('href')!)).toBe(expected);
  expect(app.document.app.find((element) => element.textContent === `Room ${expected}`)).toBeDefined();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('cleans up a timed-out wrong-code join and allows an exact UUID retry', async () => {
  const wrongNetwork = createLoopbackNetwork();
  const hostNetwork = createLoopbackNetwork();
  const code = '4c261b4f-64ed-41d6-bfc3-b6ab3265a438';
  const host = createHostLobby(hostNetwork.connect('host'), code, buildMatchConfig(defaultSettings()));
  const wrong = wrongNetwork.connect('guest');
  const closeWrong = vi.spyOn(wrong, 'close');
  mocks.connect.mockImplementation(async (room: string) => room === 'testRoom' ? wrong : hostNetwork.connect('guest'));
  const app = await boot();
  vi.useFakeTimers();
  app.element('Room code').value = 'testRoom';
  app.button('Join room').click();
  await vi.advanceTimersByTimeAsync(0);
  expect(app.element('Player 1 name').disabled).toBe(false);
  await vi.advanceTimersByTimeAsync(14_999);
  expect(closeWrong).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  const online = app.element('Online room');
  expect(online.find((element) => element.attributes.get('role') === 'status')!.textContent)
    .toBe('No host answered. Check the room code and try again.');
  expect(closeWrong).toHaveBeenCalledOnce();
  expect(app.element('Player 1 name').disabled).toBe(false);
  expect(app.button('Join room').disabled).toBe(false);
  expect(() => app.button('Leave room')).toThrow('Missing Leave room');
  app.element('Room code').value = code;
  app.button('Join room').click();
  await vi.advanceTimersByTimeAsync(10);
  expect(mocks.connect).toHaveBeenLastCalledWith(code);
  expect(app.button('Leave room').disabled).toBe(false);
  expect(app.element('Player 1 name').disabled).toBe(false);
  app.button('Leave room').click();
  expect(app.element('Player 1 name').disabled).toBe(false);
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('publishes the saved computer name when creating a room and forwards a host rename', async () => {
  const network = createLoopbackNetwork();
  mocks.connect.mockResolvedValue(network.connect('host'));
  const store = storage();
  store.setItem(COMPUTER_NAME_KEY, 'Host Nest');
  const app = await boot(store);
  expect(computerNameInput(app.document.app).value).toBe('Host Nest');
  app.element('Room code').value = 'room';
  app.button('Create room').click();
  await vi.waitFor(() =>
    expect(app.element('Room roster').children[0]?.children[0].textContent).toBe('Host Nest (host, you)'));

  const guest = createClientLobby(network.connect('guest'), 'room', defaultSettings().slots, {}, 'Guest Nest');
  await guest.join();
  expect(guest.getView()?.computers).toEqual([
    { peerId: 'host', name: 'Host Nest' }, { peerId: 'guest', name: 'Guest Nest' },
  ]);
  const settingsBefore = loadSettings(store);
  renameComputer(app.document.app, '  Tower   Nest ');
  expect(store.getItem(COMPUTER_NAME_KEY)).toBe('Tower Nest');
  expect(loadSettings(store)).toEqual(settingsBefore);
  expect(app.element('Room roster').children[0].children[0].textContent).toBe('Tower Nest (host, you)');
  await vi.waitFor(() => expect(guest.getView()?.computers?.[0].name).toBe('Tower Nest'));
  guest.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('focuses the invite Join button, locks guest gameplay on joining, and unlocks on Leave or host departure', async () => {
  const network = createLoopbackNetwork();
  const host = createHostLobby(network.connect('host'), 'invite', buildMatchConfig(defaultSettings()));
  mocks.connect.mockImplementation(async () => network.connect('guest'));
  const store = storage();
  store.setItem(COMPUTER_NAME_KEY, 'Guest Nest');
  const app = await boot(store, 'http://localhost/?room=invite');
  expect(app.element('Players').hidden).toBe(false);
  const invite = app.button('Join room invite');
  expect(app.document.activeElement).toBe(invite);
  expect(app.element('Players').children[1]).toBe(invite.parent);
  expect(app.element('Room code').value).toBe('invite');
  const player = app.element('Player 1 name');
  const gameplay = app.element('Worm speed');
  expect(player.disabled).toBe(false);
  expect(mocks.connect).not.toHaveBeenCalled();
  invite.click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  expect(player.disabled).toBe(false);
  expect(gameplay.disabled).toBe(true);
  expect(app.button('Start match').disabled).toBe(true);
  expect(host.getView().computers?.[1]).toEqual({ peerId: 'guest', name: 'Guest Nest' });
  renameComputer(app.document.app, '  Guest   Tower  ');
  await vi.waitFor(() => expect(host.getView().computers?.[1].name).toBe('Guest Tower'));
  await vi.waitFor(() =>
    expect(app.element('Room roster').children[1].children[0].textContent).toBe('Guest Tower (you)'));
  expect(store.getItem(COMPUTER_NAME_KEY)).toBe('Guest Tower');
  expect(app.document.app.find((item) => item.className === 'menu-error')?.textContent)
    .toBe('The host starts the match.');
  expect(invite.parent?.hidden).toBe(true);
  app.button('Leave room').click();
  expect(() => app.button('Leave room')).toThrow('Missing Leave room');
  expect(player.disabled).toBe(false);
  expect(gameplay.disabled).toBe(false);
  await vi.waitFor(() => expect(app.button('Join room').disabled).toBe(false));
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  host.leave();
  expect(player.disabled).toBe(false);
  expect(gameplay.disabled).toBe(false);
  expect(app.button('Start match').disabled).toBe(false);
  app.window.dispatchEvent(new Event('pagehide'));
});

it('mirrors every host Gameplay change without saving it and restores the guest values on Leave', async () => {
  const network = createLoopbackNetwork();
  const hostSettings = defaultSettings();
  hostSettings.options = {
    ...hostSettings.options,
    startMode: 'aim', aimDurationTicks: 240, arenaMode: 'wrap-around', obstacles: true,
    speedPercent: 150, gapSizePercent: 220, gapFrequencyPercent: 330,
  };
  const host = createHostLobby(network.connect('host'), 'invite', buildMatchConfig(hostSettings));
  const saved = defaultSettings();
  saved.options = {
    ...saved.options,
    startMode: 'random', aimDurationTicks: 120, arenaMode: 'walls', obstacles: false,
    speedPercent: 85, gapSizePercent: 90, gapFrequencyPercent: 75,
  };
  const store = storage();
  saveSettings(saved, store);
  mocks.connect.mockImplementation(async () => network.connect('guest'));
  const app = await boot(store, 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  const expectGameplay = (options: typeof saved.options) => {
    expect(app.element('Starting direction').value).toBe(options.startMode);
    expect(app.element('Aim duration (seconds)').getAttribute('aria-valuenow'))
      .toBe(String(options.aimDurationTicks / TICK_RATE));
    expect(app.element('Arena mode').value).toBe(options.arenaMode);
    expect(app.element('Obstacles').checked).toBe(options.obstacles);
    for (const [label, value] of [
      ['Worm speed', options.speedPercent], ['Gap size', options.gapSizePercent],
      ['Gap frequency', options.gapFrequencyPercent],
    ] as const) {
      expect(app.element(label).value).toBe(String(value));
      expect(app.element(`${label} value`).textContent).toBe(`${value} %`);
    }
  };
  expectGameplay(hostSettings.options);
  expect(app.element('Starting direction').disabled).toBe(true);
  expect(app.element('Aim duration (seconds)').getAttribute('aria-disabled')).toBe('true');
  expect(app.element('Worm speed').disabled).toBe(true);
  expect(app.button('Start match').disabled).toBe(true);

  app.element('Player 1 name').value = 'Guest';
  app.element('Player 1 name').dispatchEvent(new Event('input', { bubbles: true }));
  app.element('Performance').value = 'low';
  app.element('Performance').dispatchEvent(new Event('change', { bubbles: true }));
  expect(loadSettings(store).options).toEqual(saved.options);
  expect(loadSettings(store).slots[0].name).toBe('Guest');
  expect(loadSettings(store).performance).toBe('low');

  hostSettings.options = {
    ...hostSettings.options,
    startMode: 'aim-random', aimDurationTicks: 90, arenaMode: 'walls', obstacles: false,
    speedPercent: 175, gapSizePercent: 130, gapFrequencyPercent: 550,
  };
  host.setSettings(buildMatchConfig(hostSettings));
  await vi.waitFor(() => expectGameplay(hostSettings.options));
  expect(app.element('Performance').value).toBe('low');
  expect(loadSettings(store).options).toEqual(saved.options);
  hostSettings.options.speedPercent = 125;
  host.setSettings(buildMatchConfig(hostSettings));
  await vi.waitFor(() => expect(app.element('Worm speed').value).toBe('125'));
  expect(loadSettings(store).options).toEqual(saved.options);

  app.button('Leave room').click();
  expectGameplay(saved.options);
  expect(app.element('Starting direction').disabled).toBe(false);
  expect(loadSettings(store).options).toEqual(saved.options);
  await vi.waitFor(() => expect(app.button('Join room').disabled).toBe(false));
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  expectGameplay(hostSettings.options);
  host.leave();
  expectGameplay(saved.options);
  expect(app.element('Starting direction').disabled).toBe(false);
  expect(loadSettings(store).options).toEqual(saved.options);
  app.window.dispatchEvent(new Event('pagehide'));
});

it('shows assigned colors and actual collision names in each guest card without saving them', async () => {
  const network = createLoopbackNetwork();
  const hostSettings = defaultSettings();
  hostSettings.slots[0] = { ...hostSettings.slots[0], name: 'Red owner' };
  hostSettings.slots[1] = { ...hostSettings.slots[1], name: 'Cyan owner' };
  const host = createHostLobby(network.connect('host'), 'invite', buildMatchConfig(hostSettings));
  const store = storage();
  const chosen = defaultSettings();
  chosen.slots.forEach((slot, index) => {
    chosen.slots[index] = {
      ...slot, active: [0, 2, 4].includes(index),
      ...(index === 4 && { color: hueColor(180) }),
    };
  });
  saveSettings(chosen, store);
  mocks.connect.mockImplementation(async () => network.connect('guest'));
  const app = await boot(store, 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  const card = (index: number) => app.element(`Activate player ${index}`).parent!.parent!;
  const notice = (index: number) => card(index).find((element) => element.attributes.get('role') === 'status')!;
  const guest = host.getView().players.filter(({ peerId }) => peerId === 'guest');
  for (const entry of guest) {
    const index = entry.localSlot + 1;
    expect(app.element(`Player ${index} color`).value).toBe(String(colorHue(entry.player.color)));
    expect(card(index).style).toHaveProperty('color', entry.player.color);
    expect(app.element(`Player ${index} color swatch`).style).toHaveProperty('backgroundColor', entry.player.color);
  }
  expect(notice(1).textContent).toBe('Your color was changed to avoid Red owner');
  expect(notice(3).textContent).toBe('');
  expect(notice(5).textContent).toBe('Your color was changed to avoid Cyan owner');
  expect(notice(2).textContent).toBe('');
  expect(loadSettings(store).slots.map(({ color }) => color)).toEqual(chosen.slots.map(({ color }) => color));
  hostSettings.slots[0] = { ...hostSettings.slots[0], name: 'Renamed host' };
  host.setSettings({ ...buildMatchConfig(hostSettings), speedPercent: 125 });
  await vi.waitFor(() => expect(app.element('Online room').find((element) =>
    element.textContent.includes('Renamed host'))).toBeDefined());
  expect(notice(1).textContent).toBe('Your color was changed to avoid Red owner');
  expect(notice(5).textContent).toBe('Your color was changed to avoid Cyan owner');
  app.button('Leave room').click();
  for (const index of [1, 3, 5]) {
    expect(card(index).style).toHaveProperty('color', chosen.slots[index - 1].color);
    expect(notice(index).textContent).toBe('');
    expect(app.element(`Player ${index} color`).disabled).toBe(false);
  }
  await vi.waitFor(() => expect(app.button('Join room').disabled).toBe(false));
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  expect(notice(1).textContent).toBe('Your color was changed to avoid Renamed host');
  host.leave();
  expect(card(1).style).toHaveProperty('color', chosen.slots[0].color);
  expect(notice(1).textContent).toBe('');
  expect(app.element('Player 1 color').disabled).toBe(false);
  app.window.dispatchEvent(new Event('pagehide'));
});

it('opens an encoded room invite and retains the chosen player until explicit Join', async () => {
  const network = createLoopbackNetwork();
  const host = createHostLobby(network.connect('host'), 'A & B', buildMatchConfig(defaultSettings()));
  mocks.connect.mockImplementation(async () => network.connect('guest'));
  const app = await boot(storage(), 'http://localhost/pune/?other=1&room=A%20%26%20B#fragment');
  expect(app.element('Players').hidden).toBe(false);
  expect(app.element('Room code').value).toBe('A & B');
  expect(app.document.activeElement).toBe(app.button('Join room A & B'));
  const player = app.element('Player 1 name');
  player.value = 'Guest';
  player.dispatchEvent(new Event('input', { bubbles: true }));
  expect(player.disabled).toBe(false);
  expect(mocks.connect).not.toHaveBeenCalled();
  app.button('Join room A & B').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  expect(mocks.connect).toHaveBeenCalledExactlyOnceWith('A & B');
  expect(host.getView().players.some(({ player: entry }) => entry.name === 'Guest')).toBe(true);
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it.each(['http://localhost/', 'http://localhost/?room=', 'http://localhost/?room=%20%20'])(
  'shows home without an invitation for %s',
  async (href) => {
    const app = await boot(storage(), href);
    const players = app.element('Players');
    expect(players.hidden).toBe(false);
    expect(app.document.activeElement).toBe(players.children[0]);
    expect(players.find((item) => item.className.includes('menu-online__invite'))).toBeUndefined();
    expect(mocks.connect).not.toHaveBeenCalled();
    app.window.dispatchEvent(new Event('pagehide'));
  },
);

it('pauses the host loop for everyone and counts down before resuming', async () => {
  const network = createLoopbackNetwork();
  const transport = network.connect('host');
  mocks.connect.mockResolvedValue(transport);
  const app = await boot();
  chooseHostMode(app);
  app.element('Activate player 2').click();
  app.button('Create room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  expect(app.element('Player 1 name').disabled).toBe(false);
  expect(app.button('Start match').disabled).toBe(true);
  const guest = network.connect('guest');
  const messages = vi.fn();
  guest.onMessage(messages);
  guest.send(transport.selfId, {
    type: 'join', players: [{ localSlot: 4, player: defaultSettings().slots[0] }],
  });
  await vi.waitFor(() => expect(app.button('Start match').disabled).toBe(false));
  app.start();
  const [state, , , , , , options] = mocks.startLoop.mock.calls[0];
  expect(options.introMs).toBe(0);
  expect(mocks.introDurationMs).not.toHaveBeenCalled();
  vi.useFakeTimers();
  app.key('Escape');
  expect(app.element('Paused').hidden).toBe(false);
  expect(mocks.setPaused).toHaveBeenLastCalledWith(true);
  expect(() => options.step([INPUT_LEFT, 0, 0, 0, 0, 0])).toThrow('paused');
  await vi.advanceTimersByTimeAsync(1);
  expect(messages).toHaveBeenCalledWith(transport.selfId, expect.objectContaining({
    type: 'pause', names: [state.config.slots[0].name],
  }));
  app.button('Resume').click();
  expect(app.element('Paused').children[0].textContent).toBe('Resuming in 5');
  await vi.advanceTimersByTimeAsync(4999);
  expect(mocks.setPaused).toHaveBeenLastCalledWith(true);
  await vi.advanceTimersByTimeAsync(1);
  expect(mocks.setPaused).toHaveBeenLastCalledWith(false);
  options.step([INPUT_LEFT, 0, 0, 0, 0, 0]);
  expect(state.tick).toBe(1);
  app.key('Escape');
  app.button('Quit to menu').click();
  expect(mocks.stopLoop).toHaveBeenCalled();
  guest.close();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('shows a guest the host pause, grace period, and online countdown', async () => {
  const network = createLoopbackNetwork({ latencyMs: 1 });
  const hostTransport = network.connect('host');
  const host = createHostLobby(hostTransport, 'invite', buildMatchConfig(defaultSettings()));
  mocks.connect.mockImplementation(async () => network.connect('guest'));
  mocks.startClientLoop.mockReturnValue({ tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: mocks.setPaused });
  const app = await boot(storage(), 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  const { epoch } = host.start(123);
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledOnce());
  vi.useFakeTimers();
  app.key('Escape');
  const overlay = app.element('Paused');
  expect(overlay.hidden).toBe(true);
  expect(mocks.setPaused).not.toHaveBeenCalled();
  hostTransport.broadcast({ type: 'pause', epoch, pauseId: 1, names: ['Alice', 'Bob'] });
  await vi.advanceTimersByTimeAsync(1);
  expect(overlay.hidden).toBe(false);
  expect(overlay.children[0].textContent).toBe('game paused by Alice, Bob');
  expect(mocks.setPaused).toHaveBeenCalledExactlyOnceWith(true);
  expect(app.button('Resume').disabled).toBe(true);
  await vi.advanceTimersByTimeAsync(29_998);
  expect(app.button('Resume').disabled).toBe(true);
  await vi.advanceTimersByTimeAsync(2);
  expect(app.button('Resume').disabled).toBe(false);
  const received = vi.fn();
  hostTransport.onMessage(received);
  app.button('Resume').click();
  await vi.advanceTimersByTimeAsync(1);
  expect(received).toHaveBeenCalledWith('guest', { type: 'resume-request', epoch, pauseId: 1 });
  hostTransport.broadcast({ type: 'resume', epoch, pauseId: 1, countdownMs: 5000 });
  await vi.advanceTimersByTimeAsync(1);
  expect(overlay.children[0].textContent).toBe('Resuming in 5');
  await vi.advanceTimersByTimeAsync(4999);
  expect(overlay.hidden).toBe(false);
  expect(mocks.setPaused).toHaveBeenCalledExactlyOnceWith(true);
  await vi.advanceTimersByTimeAsync(1);
  expect(overlay.hidden).toBe(true);
  expect(mocks.setPaused.mock.calls).toEqual([[true], [false]]);
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('keeps the host room and roster after a match, starts a rematch, and keeps them on Quit', async () => {
  const network = createLoopbackNetwork();
  const transport = network.connect('host');
  const close = vi.spyOn(transport, 'close');
  mocks.connect.mockResolvedValue(transport);
  const app = await boot();
  chooseHostMode(app);
  app.element('Activate player 2').click();
  app.button('Create room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  const code = parseRoomUrl(app.document.app.find((element) => element.tag === 'a'
    && (element.getAttribute('href')?.includes('?room=') ?? false))!.getAttribute('href')!)!;
  const joinedGuest = createClientLobby(network.connect('guest'), code, defaultSettings().slots);
  const starts = vi.fn();
  const observer = network.connect('observer');
  observer.onMessage(starts);
  await joinedGuest.join();
  await vi.waitFor(() => expect(app.button('Start match').disabled).toBe(false));
  app.start();
  const onEnd = mocks.startLoop.mock.calls[0][5] as (winner: number) => void;
  onEnd(0);
  expect(mocks.stopLoop).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
  expect(app.element('Match statistics')).toBeDefined();
  expect(app.document.app.find((item) => item.tag === 'h2' && /wins!$/.test(item.textContent))).toBeDefined();
  await vi.waitFor(() => expect(joinedGuest.getView()?.matchRunning).toBe(false));
  app.key('Enter');
  expect(app.element('Players').hidden).toBe(false);
  expect(app.button('Leave room').disabled).toBe(false);
  expect(app.button('Start match').disabled).toBe(false);
  expect(joinedGuest.getView()?.players.some(({ peerId }) => peerId === 'guest')).toBe(true);
  app.start();
  expect(mocks.startLoop).toHaveBeenCalledTimes(2);
  mocks.startLoop.mock.calls[1][6].step([0, 0, 0, 0, 0, 0]);
  await vi.waitFor(() => {
    const rematches = starts.mock.calls.filter(([, message]) => message.type === 'start');
    expect(rematches).toHaveLength(2);
    expect(starts).toHaveBeenCalledWith(transport.selfId, expect.objectContaining({
      type: 'ticks', epoch: rematches[1][1].epoch,
    }));
  });
  // A normal match end sends no abort.
  expect(starts.mock.calls.some(([, message]) => message.type === 'abort')).toBe(false);
  app.key('Escape');
  app.button('Quit to menu').click();
  expect(mocks.stopLoop).toHaveBeenCalledTimes(2);
  expect(close).not.toHaveBeenCalled();
  expect(app.element('Players').hidden).toBe(false);
  expect(app.document.app.find((item) => item.className === 'menu-result')?.textContent).toBe('');
  expect(app.button('Leave room').disabled).toBe(false);
  await vi.waitFor(() => expect(joinedGuest.getView()?.matchRunning).toBe(false));
  const rematch = starts.mock.calls.filter(([, message]) => message.type === 'start')[1][1];
  expect(starts).toHaveBeenCalledWith(transport.selfId, { type: 'abort', epoch: rematch.epoch });
  expect(joinedGuest.getView()?.players.some(({ peerId }) => peerId === 'guest')).toBe(true);
  app.start();
  expect(mocks.startLoop).toHaveBeenCalledTimes(3);
  joinedGuest.leave();
  observer.close();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('returns a playing guest to the room when the host quits, but leaves statistics open', async () => {
  const network = createLoopbackNetwork();
  const host = createHostLobby(network.connect('host'), 'invite', buildMatchConfig(defaultSettings()));
  const transport = network.connect('guest');
  const close = vi.spyOn(transport, 'close');
  mocks.connect.mockResolvedValue(transport);
  const loop = { tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() };
  mocks.startClientLoop.mockReturnValue(loop);
  const app = await boot(storage(), 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  host.start(1);
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledOnce());
  host.abortMatch();
  await vi.waitFor(() => expect(loop.stop).toHaveBeenCalledOnce());
  expect(app.element('Players').hidden).toBe(false);
  expect(app.document.app.find((item) => item.className === 'menu-result')?.textContent).toBe('');
  expect(app.element('Activate player 1').disabled).toBe(false);
  expect(app.button('Leave room').disabled).toBe(false);
  expect(close).not.toHaveBeenCalled();
  expect(host.getView().players.filter(({ peerId }) => peerId === 'guest')).toHaveLength(2);

  host.start(2);
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledTimes(2));
  (mocks.startClientLoop.mock.calls[1][5] as (winner: number) => void)(0);
  host.abortMatch();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(app.element('Match statistics')).toBeDefined();
  app.key('Enter');
  expect(app.element('Players').hidden).toBe(false);
  expect(app.button('Leave room').disabled).toBe(false);
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('joins a Watch instead watcher\'s cards after the host quits the watched match', async () => {
  const network = createLoopbackNetwork();
  const host = createHostLobby(network.connect('host'), 'invite', buildMatchConfig(defaultSettings()));
  host.start(23);
  mocks.connect.mockImplementation(async () => network.connect('watcher'));
  const loop = { tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() };
  mocks.startClientLoop.mockReturnValue(loop);
  const app = await boot(storage(), 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Watch instead').hidden).toBe(false));
  app.button('Watch instead').click();
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledOnce());
  host.abortMatch();
  await vi.waitFor(() =>
    expect(host.getView().players.filter(({ peerId }) => peerId === 'watcher')).toHaveLength(2));
  expect(loop.stop).toHaveBeenCalledOnce();
  expect(app.element('Players').hidden).toBe(false);
  expect(app.button('Leave room').disabled).toBe(false);
  host.start(24);
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledTimes(2));
  expect(app.element('Activate player 1').disabled).toBe(true);
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('keeps the guest joined after finishing and accepts an immediate rematch or host departure', async () => {
  const network = createLoopbackNetwork();
  const hostTransport = network.connect('host');
  const host = createHostLobby(hostTransport, 'invite', buildMatchConfig(defaultSettings()));
  const transport = network.connect('guest');
  const close = vi.spyOn(transport, 'close');
  mocks.connect.mockResolvedValue(transport);
  const loop = { tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() };
  mocks.startClientLoop.mockReturnValue(loop);
  const app = await boot(storage(), 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  host.start(123);
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledOnce());
  const onEnd = mocks.startClientLoop.mock.calls[0][5] as (winner: number) => void;
  onEnd(0);
  expect(loop.stop).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
  expect(app.element('Match statistics')).toBeDefined();
  host.endMatch();
  host.start(456);
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledTimes(2));
  expect(app.document.app.find((item) => item.getAttribute('aria-label') === 'Match statistics')).toBeUndefined();
  // A new start can reach this guest before its previous end hold completes.
  host.endMatch();
  const { epoch, config } = host.start(789);
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledTimes(3));
  expect(loop.stop).toHaveBeenCalledTimes(2);
  expect(close).not.toHaveBeenCalled();
  hostTransport.broadcast({
    type: 'ticks', epoch, ticks: [{ tick: 1, inputs: config.slots.map(() => 0), events: [] }],
  });
  await vi.waitFor(() => expect(loop.tick).toHaveBeenCalledWith(expect.objectContaining({ tick: 1 }), []));
  host.leave();
  expect(loop.stop).toHaveBeenCalledTimes(3);
  expect(close).toHaveBeenCalledOnce();
  expect(() => app.button('Leave room')).toThrow('Missing Leave room');
  expect(app.element('Player 1 name').disabled).toBe(false);
  app.window.dispatchEvent(new Event('pagehide'));
});

it('allows a guest to leave the retained room after a match', async () => {
  const network = createLoopbackNetwork();
  const host = createHostLobby(network.connect('host'), 'invite', buildMatchConfig(defaultSettings()));
  const transport = network.connect('guest');
  const close = vi.spyOn(transport, 'close');
  mocks.connect.mockResolvedValue(transport);
  mocks.startClientLoop.mockReturnValue({ tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() });
  const app = await boot(storage(), 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  host.start(1);
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledOnce());
  (mocks.startClientLoop.mock.calls[0][5] as (winner: number) => void)(0);
  expect(close).not.toHaveBeenCalled();
  app.key('Enter');
  app.button('Leave room').click();
  expect(close).toHaveBeenCalledOnce();
  expect(app.element('Player 1 name').disabled).toBe(false);
  host.endMatch();
  expect(host.getView().players.every(({ peerId }) => peerId !== 'guest')).toBe(true);
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('closes last match statistics and restarts the menu poll when the host leaves', async () => {
  const network = createLoopbackNetwork();
  const host = createHostLobby(network.connect('host'), 'invite', buildMatchConfig(defaultSettings()));
  mocks.connect.mockResolvedValue(network.connect('guest'));
  mocks.startClientLoop.mockReturnValue({ tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() });
  const app = await boot(storage(), 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  host.start(42);
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledOnce());
  (mocks.startClientLoop.mock.calls[0][5] as (winner: number) => void)(0);
  app.key('Enter');
  app.button('Last match statistics').click();
  expect(app.element('Match statistics')).toBeDefined();
  host.leave();
  await vi.waitFor(() => expect(app.document.app.find((item) =>
    item.getAttribute('aria-label') === 'Match statistics')).toBeUndefined());
  expect(app.element('Players').hidden).toBe(false);
  expect(app.frames.size).toBe(1);
  app.frame();
  expect(app.frames.size).toBe(1);
  app.key('Escape');
  expect(app.element('Players').hidden).toBe(false);
  app.window.dispatchEvent(new Event('pagehide'));
});

it.each(
  ['player in the lobby', 'observer during the same match'] as const,
)('lets a guest leave the room during a match and rejoin it as a %s', async (role) => {
  const network = createLoopbackNetwork();
  const hostTransport = network.connect('host');
  const host = createHostLobby(hostTransport, 'invite', buildMatchConfig(defaultSettings()));
  mocks.connect.mockImplementation(async () => network.connect('guest'));
  const loop = { tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() };
  mocks.startClientLoop.mockReturnValue(loop);
  const app = await boot(storage(), 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(host.getView().players.some(({ peerId }) => peerId === 'guest')).toBe(true));
  const start = host.start(42);
  const session = new HostSession({
    epoch: start.epoch, transport: hostTransport, codec: snapshot,
    state: createMatch(start.config, start.seed), slots: start.slots,
  });
  session.step();
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledOnce());
  session.pause(['Host']);
  await vi.waitFor(() => expect(app.element('Paused').hidden).toBe(false));
  app.button('Quit to menu').click();
  expect(loop.stop).toHaveBeenCalledOnce();
  app.button('Leave room').click();
  expect(host.getView().players.every(({ peerId }) => peerId !== 'guest')).toBe(true);
  expect(host.getView().matchRunning).toBe(true);
  if (role === 'player in the lobby') {
    session.dispose();
    host.endMatch();
  } else {
    app.element('Activate player 1').click();
    app.element('Activate player 2').click();
  }
  app.button('Join room').click();
  if (role === 'player in the lobby') {
    await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
    expect(host.getView().players.filter(({ peerId }) => peerId === 'guest')).toHaveLength(2);
    expect(host.getView().observers).toEqual([]);
    host.start(43);
    await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledTimes(2));
    expect(app.document.app.find((item) => item.attributes.get('aria-label') === 'Observing')).toBeUndefined();
  } else {
    await vi.waitFor(() => expect(host.getView().observers).toEqual([{ peerId: 'guest' }]));
    await vi.waitFor(() => expect(loop.restore).toHaveBeenCalledOnce());
    expect(hashState(loop.restore.mock.calls[0][0])).toBe(hashState(session.state));
    expect(app.element('Observing').hidden).toBe(false);
    expect(app.element('Observing').children[1].textContent).toBe('game paused by Host');
    app.button('Quit to menu').click();
    expect(host.getView().observers).toEqual([{ peerId: 'guest' }]);
    app.button('Leave room').click();
    expect(host.getView().observers).toEqual([]);
    expect(host.getView().matchRunning).toBe(true);
    app.button('Join room').click();
    await vi.waitFor(() => expect(loop.restore).toHaveBeenCalledTimes(2));
    expect(hashState(loop.restore.mock.calls[1][0])).toBe(hashState(session.state));
  }
  expect(mocks.connect.mock.calls.every(([code]) => code === 'invite')).toBe(true);
  session.dispose();
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('keeps a quitting guest in the room with straight worms and sends its card edits after the match', async () => {
  const network = createLoopbackNetwork();
  const hostTransport = network.connect('host');
  const host = createHostLobby(hostTransport, 'invite', buildMatchConfig(defaultSettings()));
  const transport = network.connect('guest');
  const close = vi.spyOn(transport, 'close');
  const send = vi.spyOn(transport, 'send');
  const updates = () => send.mock.calls.filter(([, message]) => message.type === 'lobby-update');
  mocks.connect.mockResolvedValue(transport);
  const loop = { tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() };
  mocks.startClientLoop.mockReturnValue(loop);
  const app = await boot(storage(), 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  const start = host.start(42);
  const session = new HostSession({
    epoch: start.epoch, transport: hostTransport, codec: snapshot,
    state: createMatch(start.config, start.seed), slots: start.slots,
  });
  const guestSlot = start.slots.find(({ peerId, localSlot }) => peerId === 'guest' && localSlot === 0)!.slot;
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledOnce());
  const binding = defaultSettings().slots[0].binding;
  if (binding.kind !== 'key') throw new Error('Expected a keyboard binding.');
  app.key(binding.left);
  (mocks.startClientLoop.mock.calls[0][1] as () => void)();
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(session.step().inputs[guestSlot]).toBe(INPUT_LEFT);
  session.pause(['Host']);
  await vi.waitFor(() => expect(app.element('Paused').hidden).toBe(false));
  app.button('Quit to menu').click();
  expect(loop.stop).toHaveBeenCalledOnce();
  expect(app.element('Players').hidden).toBe(false);
  expect(app.button('Leave room').disabled).toBe(false);
  expect(close).not.toHaveBeenCalled();
  expect(host.getView().players.filter(({ peerId }) => peerId === 'guest')).toHaveLength(2);
  const note = app.document.app.find((item) => item.className === 'menu-online__note')!;
  expect(note.hidden).toBe(false);
  expect(note.textContent).toBe('Match in progress. Players ticked here join the next one.');

  app.element('Activate player 2').click();
  const status = app.element('Online room').find((item) => item.attributes.get('role') === 'status')!;
  expect(status.textContent).toBe('');
  expect(updates()).toHaveLength(0);
  await new Promise((resolve) => setTimeout(resolve, 5));
  vi.useFakeTimers();
  session.resume();
  await vi.advanceTimersByTimeAsync(5000);
  expect(session.step().inputs[guestSlot]).toBe(0);
  vi.useRealTimers();

  session.dispose();
  host.endMatch();
  await vi.waitFor(() => expect(host.getView().players.filter(({ peerId }) => peerId === 'guest')).toHaveLength(1));
  expect(updates()).toHaveLength(1);
  expect(note.hidden).toBe(true);
  host.start(43);
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledTimes(2));

  // Quit again and untick everything: the empty draft is sent once, when the match ends.
  host.abortMatch();
  await vi.waitFor(() => expect(loop.stop).toHaveBeenCalledTimes(2));
  const next = host.start(44);
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledTimes(3));
  const third = new HostSession({
    epoch: next.epoch, transport: hostTransport, codec: snapshot,
    state: createMatch(next.config, next.seed), slots: next.slots,
  });
  third.pause(['Host']);
  await vi.waitFor(() => expect(app.element('Paused').hidden).toBe(false));
  app.button('Quit to menu').click();
  app.element('Activate player 1').click();
  expect(updates()).toHaveLength(1);
  third.dispose();
  host.endMatch();
  await vi.waitFor(() => expect(host.getView().observers).toEqual([{ peerId: 'guest' }]));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(updates()).toHaveLength(2);
  expect(status.textContent).toBe('');
  expect(close).not.toHaveBeenCalled();
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('keeps a quitting watcher in the room and sends its ticked cards after the match', async () => {
  const network = createLoopbackNetwork();
  const host = createHostLobby(network.connect('host'), 'invite', buildMatchConfig(defaultSettings()));
  host.start(23);
  const sent: ProtocolMessage[] = [];
  const closes: unknown[] = [];
  mocks.connect.mockImplementation(async () => {
    const transport = network.connect('watcher');
    const send = transport.send.bind(transport);
    const close = transport.close.bind(transport);
    vi.spyOn(transport, 'send').mockImplementation((peer, message) => { sent.push(message); send(peer, message); });
    vi.spyOn(transport, 'close').mockImplementation(() => { closes.push(transport); close(); });
    return transport;
  });
  const loop = { tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() };
  mocks.startClientLoop.mockReturnValue(loop);
  const app = await boot(storage(), 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Watch instead').hidden).toBe(false));
  app.button('Watch instead').click();
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledOnce());
  // Only the refused join's transport has closed.
  expect(closes).toHaveLength(1);
  app.key('Escape');
  app.button('Quit to menu').click();
  expect(loop.stop).toHaveBeenCalledOnce();
  expect(host.getView().observers).toEqual([{ peerId: 'watcher' }]);
  expect(closes).toHaveLength(1);
  expect(app.button('Leave room').disabled).toBe(false);
  const note = app.document.app.find((item) => item.className === 'menu-online__note')!;
  expect(note.hidden).toBe(false);
  expect(sent.some((message) => message.type === 'lobby-update')).toBe(false);
  host.endMatch();
  await vi.waitFor(() =>
    expect(host.getView().players.filter(({ peerId }) => peerId === 'watcher')).toHaveLength(2));
  expect(note.hidden).toBe(true);
  host.start(24);
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledTimes(2));
  expect(closes).toHaveLength(1);
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('keeps a zero-player guest joined through starts, match locks, edits, rematch and leave', async () => {
  const network = createLoopbackNetwork();
  const hostTransport = network.connect('host');
  const host = createHostLobby(hostTransport, 'invite', buildMatchConfig(defaultSettings()));
  const guestTransport = network.connect('guest');
  const sent = vi.spyOn(guestTransport, 'send');
  mocks.connect.mockResolvedValue(guestTransport);
  const loop = { tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() };
  mocks.startClientLoop.mockReturnValue(loop);
  const app = await boot(storage(), 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  expect(app.element('Worm speed').disabled).toBe(true);
  expect(app.element('Look').disabled).toBe(false);
  app.element('Activate player 1').click();
  app.element('Activate player 2').click();
  await vi.waitFor(() => expect(host.getView().players.filter((entry) => entry.peerId === 'guest')).toHaveLength(0));
  expect(app.button('Leave room').disabled).toBe(false);
  expect(app.document.app.find((element) => element.className === 'menu-error')!.textContent)
    .toBe('The host starts the match.');
  expect(app.element('Online room').find((element) => element.attributes.get('role') === 'status')!.textContent).toBe('');
  expect(app.element('Define player 1 keys').disabled).toBe(false);
  app.element('Player 1 left').click();
  app.key('KeyQ');
  expect(loadSettings(app.store).slots[0].binding).toMatchObject({ left: 'KeyQ' });
  const first = host.start(42);
  expect(first.slots.every((entry) => entry.peerId !== 'guest')).toBe(true);
  expect(first.config.slots.filter((slot) => slot.active)).toHaveLength(2);
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledTimes(1));
  expect(app.element('Activate player 1').disabled).toBe(true);
  expect(app.element('Define player 1 keys').disabled).toBe(true);
  expect(app.element('Worm speed').disabled).toBe(true);
  expect(app.element('Look').disabled).toBe(false);
  sent.mockClear();
  (mocks.startClientLoop.mock.calls[0][1] as () => void)();
  expect(sent.mock.calls.filter(([, message]) => message.type === 'input')).toHaveLength(0);
  (mocks.startClientLoop.mock.calls[0][5] as (winner: number) => void)(0);
  app.key('Enter');
  expect(app.element('Activate player 1').disabled).toBe(false);
  expect(app.element('Define player 1 keys').disabled).toBe(false);
  expect(app.element('Worm speed').disabled).toBe(true);
  host.endMatch();
  app.element('Activate player 1').click();
  await vi.waitFor(() => expect(host.getView().players.filter((entry) => entry.peerId === 'guest')).toHaveLength(1));
  expect(host.getView().players.find((entry) => entry.peerId === 'guest')?.player.binding)
    .toMatchObject({ left: 'KeyQ' });
  const second = host.start(43);
  expect(second.epoch).toBeGreaterThan(first.epoch);
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledTimes(2));
  expect(app.element('Activate player 1').disabled).toBe(true);
  (mocks.startClientLoop.mock.calls[1][5] as (winner: number) => void)(0);
  app.key('Enter');
  app.button('Leave room').click();
  expect(app.element('Worm speed').disabled).toBe(false);
  expect(app.element('Activate player 1').disabled).toBe(false);
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('joins initially without players, watches, quits to the room and never sends input or pause', async () => {
  const network = createLoopbackNetwork();
  const hostTransport = network.connect('host');
  const host = createHostLobby(hostTransport, 'invite', buildMatchConfig(defaultSettings()));
  const transport = network.connect('watcher');
  const send = vi.spyOn(transport, 'send');
  mocks.connect.mockResolvedValue(transport);
  const loop = { tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() };
  mocks.startClientLoop.mockReturnValue(loop);
  const store = storage();
  const settings = defaultSettings();
  settings.slots = settings.slots.map((slot) => ({ ...slot, active: false, binding: { kind: 'phone' } }));
  saveSettings(settings, store);
  const app = await boot(store, 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(host.getView().observers).toEqual([{ peerId: 'watcher' }]));
  expect(host.getView().players).toHaveLength(2);
  expect(app.element('Room roster').children[1].children[0].textContent)
    .toBe(`${store.getItem(COMPUTER_NAME_KEY)} (you, watching)`);
  host.start(42);
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledOnce());
  expect(app.element('Activate player 1').disabled).toBe(true);
  expect(app.element('Define player 1 keys').disabled).toBe(true);
  expect(app.element('Look').disabled).toBe(false);
  expect(mocks.connect).toHaveBeenCalledTimes(1);
  expect(app.document.app.find((item) => item.textContent === 'Waiting for a controller room.')).toBeUndefined();
  send.mockClear();
  (mocks.startClientLoop.mock.calls[0][1] as () => void)();
  app.key('ArrowLeft');
  app.key('Escape');
  const overlay = app.element('Observing');
  expect(overlay.hidden).toBe(false);
  expect(overlay.find((item) => item.textContent === 'Resume')).toBeUndefined();
  expect(loop.setPaused).not.toHaveBeenCalled();
  app.button('Quit to menu').click();
  expect(loop.stop).toHaveBeenCalledOnce();
  expect(send.mock.calls.some(([, message]) => ['input', 'pause', 'resume-request'].includes(message.type))).toBe(false);
  expect(host.getView().observers).toEqual([{ peerId: 'watcher' }]);
  expect(host.getView().matchRunning).toBe(true);
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('watches after a refusal and submits saved cards while still on statistics for a rematch', async () => {
  const network = createLoopbackNetwork({ latencyMs: 1 });
  const hostTransport = network.connect('host');
  const host = createHostLobby(hostTransport, 'invite', buildMatchConfig(defaultSettings()));
  const start = host.start(23);
  const session = new HostSession({
    epoch: start.epoch, transport: hostTransport, codec: snapshot,
    state: createMatch(start.config, start.seed), slots: start.slots,
  });
  mocks.connect.mockImplementation(async () => network.connect('watcher'));
  const loop = { tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() };
  mocks.startClientLoop.mockReturnValue(loop);
  const store = storage();
  const app = await boot(store, 'http://localhost/?room=invite');
  const saved = loadSettings(store).slots;
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Watch instead').hidden).toBe(false));
  expect(app.document.activeElement).toBe(app.button('Watch instead'));
  app.button('Watch instead').click();
  await vi.waitFor(() => expect(loop.restore).toHaveBeenCalledOnce());
  expect(host.getView().observers).toEqual([{ peerId: 'watcher' }]);
  expect(app.element('Room roster').children[1].children[0].textContent).toContain('(you, watching)');
  (mocks.startClientLoop.mock.calls[0][5] as (winner: number) => void)(0);
  expect(app.element('Match statistics')).toBeDefined();
  host.endMatch();
  await vi.waitFor(() => expect(host.getView().players.filter(({ peerId }) => peerId === 'watcher')).toHaveLength(2));
  expect(loadSettings(store).slots).toEqual(saved);
  const rematch = host.start(24);
  expect(rematch.slots.filter(({ peerId }) => peerId === 'watcher')).toHaveLength(2);
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledTimes(2));
  session.dispose();
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('silently retries an automatic join refused by a quick restart', async () => {
  const network = createLoopbackNetwork({ latencyMs: 1 });
  const hostTransport = network.connect('host');
  const host = createHostLobby(hostTransport, 'invite', buildMatchConfig(defaultSettings()));
  const start = host.start(23);
  const session = new HostSession({
    epoch: start.epoch, transport: hostTransport, codec: snapshot,
    state: createMatch(start.config, start.seed), slots: start.slots,
  });
  let updates = 0;
  mocks.connect.mockImplementation(async () => {
    const transport = network.connect('watcher');
    const send = transport.send.bind(transport);
    vi.spyOn(transport, 'send').mockImplementation((peer, message) => {
      if (message.type === 'lobby-update') {
        updates += 1;
        if (updates === 1) host.start(24);
      }
      send(peer, message);
    });
    return transport;
  });
  mocks.startClientLoop.mockReturnValue({ tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() });
  const app = await boot(storage(), 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Watch instead').hidden).toBe(false));
  app.button('Watch instead').click();
  await vi.waitFor(() => expect(host.getView().observers).toHaveLength(1));
  host.endMatch();
  await vi.waitFor(() => expect(updates).toBe(1));
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledTimes(2));
  await new Promise((resolve) => setTimeout(resolve, 20));
  const status = app.element('Online room').find((item) => item.attributes.get('role') === 'status')!;
  expect(status.textContent).toBe('');
  expect(app.element('Activate player 1').attributes.has('aria-invalid')).toBe(false);
  expect(app.button('Watch instead').hidden).toBe(true);
  host.endMatch();
  await vi.waitFor(() => expect(host.getView().players.filter(({ peerId }) => peerId === 'watcher')).toHaveLength(2));
  expect(updates).toBe(2);
  session.dispose();
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('reports a full room after automatic join without retrying', async () => {
  const network = createLoopbackNetwork();
  const hostSettings = defaultSettings();
  hostSettings.slots = hostSettings.slots.map((slot) => ({ ...slot, active: true }));
  const hostTransport = network.connect('host');
  const host = createHostLobby(hostTransport, 'invite', buildMatchConfig(hostSettings));
  const start = host.start(23);
  const session = new HostSession({
    epoch: start.epoch, transport: hostTransport, codec: snapshot,
    state: createMatch(start.config, start.seed), slots: start.slots,
  });
  const other = createClientLobby(network.connect('other'), 'invite', defaultSettings().slots.map(
    (slot) => ({ ...slot, active: false }),
  ));
  await other.join();
  let updates = 0;
  mocks.connect.mockImplementation(async () => {
    const transport = network.connect('watcher');
    const send = transport.send.bind(transport);
    vi.spyOn(transport, 'send').mockImplementation((peer, message) => {
      if (message.type === 'lobby-update') updates += 1;
      send(peer, message);
    });
    return transport;
  });
  mocks.startClientLoop.mockReturnValue({ tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() });
  const app = await boot(storage(), 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Watch instead').hidden).toBe(false));
  app.button('Watch instead').click();
  await vi.waitFor(() => expect(host.getView().observers).toHaveLength(2));
  host.endMatch();
  other.endMatch();
  other.setPlayers(defaultSettings().slots);
  const status = app.element('Online room').find((item) => item.attributes.get('role') === 'status')!;
  await vi.waitFor(() => expect(status.textContent).toBe('Lobby is full. Your previous players were retained.'));
  expect(app.element('Activate player 1').attributes.get('aria-invalid')).toBe('true');
  expect(app.element('Activate player 2').attributes.get('aria-invalid')).toBe('true');
  expect(host.getView().observers).toContainEqual({ peerId: 'watcher' });
  expect(updates).toBe(1);
  session.dispose();
  other.leave();
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('keeps the normal error and rejected marks for a non-automatic quick-start refusal', async () => {
  const network = createLoopbackNetwork();
  const hostTransport = network.connect('host');
  const host = createHostLobby(hostTransport, 'invite', buildMatchConfig(defaultSettings()));
  mocks.connect.mockImplementation(async () => {
    const transport = network.connect('guest');
    const send = transport.send.bind(transport);
    vi.spyOn(transport, 'send').mockImplementation((peer, message) => {
      if (message.type === 'lobby-update') host.start(24);
      send(peer, message);
    });
    return transport;
  });
  mocks.startClientLoop.mockReturnValue({ tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() });
  const app = await boot(storage(), 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(host.getView().players.filter(({ peerId }) => peerId === 'guest')).toHaveLength(2));
  app.element('Activate player 3').click();
  const status = app.element('Online room').find((item) => item.attributes.get('role') === 'status')!;
  await vi.waitFor(() => expect(status.textContent).toBe('Match already started.'));
  expect(app.element('Activate player 3').attributes.get('aria-invalid')).toBe('true');
  expect(app.button('Watch instead').hidden).toBe(true);
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('reports an invalid automatic draft without retrying', async () => {
  const network = createLoopbackNetwork();
  const hostTransport = network.connect('host');
  const host = createHostLobby(hostTransport, 'invite', buildMatchConfig(defaultSettings()));
  const start = host.start(23);
  const session = new HostSession({
    epoch: start.epoch, transport: hostTransport, codec: snapshot,
    state: createMatch(start.config, start.seed), slots: start.slots,
  });
  let updates = 0;
  mocks.connect.mockImplementation(async () => {
    const transport = network.connect('watcher');
    const send = transport.send.bind(transport);
    vi.spyOn(transport, 'send').mockImplementation((peer, message) => {
      if (message.type === 'lobby-update') {
        updates += 1;
        hostTransport.send('watcher', { type: 'lobby-update-refused', reason: 'Invalid local players.' });
      } else send(peer, message);
    });
    return transport;
  });
  mocks.startClientLoop.mockReturnValue({ tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() });
  const app = await boot(storage(), 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Watch instead').hidden).toBe(false));
  app.button('Watch instead').click();
  await vi.waitFor(() => expect(host.getView().observers).toHaveLength(1));
  host.endMatch();
  const status = app.element('Online room').find((item) => item.attributes.get('role') === 'status')!;
  await vi.waitFor(() => expect(status.textContent).toBe('Invalid local players.'));
  expect(app.element('Activate player 1').attributes.get('aria-invalid')).toBe('true');
  expect(app.button('Watch instead').hidden).toBe(true);
  expect(updates).toBe(1);
  session.dispose();
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it.each(['leave room', 'host departure'])('does not send deferred players after %s while watching', async (exit) => {
  const network = createLoopbackNetwork();
  const hostTransport = network.connect('host');
  const host = createHostLobby(hostTransport, 'invite', buildMatchConfig(defaultSettings()));
  const start = host.start(23);
  const session = new HostSession({
    epoch: start.epoch, transport: hostTransport, codec: snapshot,
    state: createMatch(start.config, start.seed), slots: start.slots,
  });
  const messages: ProtocolMessage[] = [];
  mocks.connect.mockImplementation(async () => {
    const transport = network.connect('watcher');
    const send = transport.send.bind(transport);
    vi.spyOn(transport, 'send').mockImplementation((peer, message) => { messages.push(message); send(peer, message); });
    return transport;
  });
  mocks.startClientLoop.mockReturnValue({ tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() });
  const app = await boot(storage(), 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Watch instead').hidden).toBe(false));
  app.button('Watch instead').click();
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledOnce());
  if (exit === 'leave room') {
    (mocks.startClientLoop.mock.calls[0][5] as (winner: number) => void)(0);
    app.key('Enter');
    app.button('Leave room').click();
    host.endMatch();
  } else host.leave();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(messages.some((message) => message.type === 'lobby-update')).toBe(false);
  session.dispose();
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('submits the current cards when the match ends before watch joins', async () => {
  const network = createLoopbackNetwork();
  const host = createHostLobby(network.connect('host'), 'invite', buildMatchConfig(defaultSettings()));
  host.start(23);
  mocks.connect.mockImplementation(async () => network.connect('watcher'));
  const app = await boot(storage(), 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Watch instead').hidden).toBe(false));
  host.endMatch();
  app.element('Activate player 2').click();
  app.button('Watch instead').click();
  await vi.waitFor(() => expect(host.getView().players.filter(({ peerId }) => peerId === 'watcher')).toHaveLength(1));
  expect(host.getView().players.find(({ peerId }) => peerId === 'watcher')?.localSlot).toBe(0);
  expect(loadSettings(app.store).slots[1].active).toBe(false);
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('joins a running match for the first time as an observer and catches up to live ticks', async () => {
  const network = createLoopbackNetwork({ latencyMs: 1 });
  const hostTransport = network.connect('host');
  const host = createHostLobby(hostTransport, 'invite', buildMatchConfig(defaultSettings()));
  const player = createClientLobby(network.connect('player'), 'invite', defaultSettings().slots);
  await player.join();
  const start = host.start(23);
  const session = new HostSession({
    epoch: start.epoch, transport: hostTransport, codec: snapshot,
    state: createMatch(start.config, start.seed), slots: start.slots,
  });
  for (let i = 0; i < 45; i += 1) session.step();
  const received = vi.fn();
  const hostMessages = vi.fn();
  hostTransport.onMessage(hostMessages);
  const sentMessages: ProtocolMessage[] = [];
  mocks.connect.mockImplementation(async () => {
    const transport = network.connect('watcher');
    transport.onMessage(received);
    const send = transport.send.bind(transport);
    vi.spyOn(transport, 'send').mockImplementation((peerId, message) => {
      sentMessages.push(message);
      send(peerId, message);
    });
    return transport;
  });
  const loop = { tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() };
  mocks.startClientLoop.mockReturnValue(loop);
  const app = await boot(storage(), 'http://localhost/?room=invite');
  app.element('Activate player 1').click();
  app.element('Activate player 2').click();
  app.button('Join room').click();
  await vi.waitFor(() => expect(loop.restore).toHaveBeenCalledOnce());
  expect(host.getView().observers).toEqual([{ peerId: 'watcher' }]);
  expect(received).toHaveBeenCalledWith('host', expect.objectContaining({
    type: 'start', epoch: start.epoch, seed: start.seed, config: start.config, slots: start.slots,
  }));
  expect(hostMessages).toHaveBeenCalledWith('watcher', expect.objectContaining({
    type: 'snapshot-request', epoch: start.epoch,
  }));
  expect(received).toHaveBeenCalledWith('host', expect.objectContaining({
    type: 'snapshot', epoch: start.epoch, tick: 45,
  }));
  expect(hashState(loop.restore.mock.calls[0][0])).toBe(hashState(session.state));
  expect(mocks.startClientLoop).toHaveBeenCalledOnce();
  expect(mocks.connect).toHaveBeenCalledTimes(1);
  expect(app.element('Activate player 1').disabled).toBe(true);
  (mocks.startClientLoop.mock.calls[0][1] as () => void)();
  app.key('ArrowLeft');
  app.key('Escape');
  const overlay = app.element('Observing');
  expect(overlay.hidden).toBe(false);
  expect(overlay.find((item) => item.textContent === 'Resume')).toBeUndefined();
  expect(loop.setPaused).not.toHaveBeenCalled();
  expect(sentMessages.some((message) => ['input', 'pause', 'resume-request'].includes(message.type))).toBe(false);
  for (let i = 0; i < 5; i += 1) session.step();
  await vi.waitFor(() => expect(loop.tick).toHaveBeenCalledTimes(5));
  expect(hashState(loop.tick.mock.calls[4][0])).toBe(hashState(session.state));
  app.button('Quit to menu').click();
  expect(loop.stop).toHaveBeenCalledOnce();
  expect(host.getView().observers).toEqual([{ peerId: 'watcher' }]);
  expect(host.getView().matchRunning).toBe(true);
  session.dispose();
  player.leave();
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('catches up a late observer, shows replayed pause/countdown, and unlocks after finish', async () => {
  const network = createLoopbackNetwork();
  const hostTransport = network.connect('host');
  const host = createHostLobby(hostTransport, 'invite', buildMatchConfig(defaultSettings()));
  const start = host.start(23);
  const session = new HostSession({
    epoch: start.epoch, transport: hostTransport, codec: snapshot,
    state: createMatch(start.config, start.seed), slots: start.slots,
  });
  for (let i = 0; i < 10; i += 1) session.step();
  session.pause(['Host']);
  const transport = network.connect('watcher');
  const send = vi.spyOn(transport, 'send');
  mocks.connect.mockResolvedValue(transport);
  const loop = { tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() };
  mocks.startClientLoop.mockReturnValue(loop);
  const store = storage();
  const settings = defaultSettings();
  settings.slots = settings.slots.map((slot) => ({ ...slot, active: false }));
  saveSettings(settings, store);
  const app = await boot(store, 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(loop.restore).toHaveBeenCalled());
  expect(hashState(loop.restore.mock.calls[0][0])).toBe(hashState(session.state));
  const overlay = app.element('Observing');
  expect(overlay.hidden).toBe(false);
  expect(overlay.children[1].textContent).toBe('game paused by Host');
  expect(loop.setPaused).toHaveBeenCalledWith(true);
  app.key('Escape');
  expect(overlay.find((item) => item.textContent === 'Resume')).toBeUndefined();
  session.resume();
  await vi.waitFor(() => expect(overlay.children[1].textContent).toMatch(/^Resuming in /));
  expect(send.mock.calls.some(([, message]) => ['input', 'pause', 'resume-request'].includes(message.type))).toBe(false);
  (mocks.startClientLoop.mock.calls[0][5] as (winner: number) => void)(0);
  app.key('Enter');
  host.endMatch();
  renameComputer(app.document.app, 'Late Watcher');
  await vi.waitFor(() => expect(host.getView().computers?.[1].name).toBe('Late Watcher'));
  await vi.waitFor(() =>
    expect(app.element('Room roster').children[1].children[0].textContent).toBe('Late Watcher (you, watching)'));
  app.element('Activate player 1').click();
  await vi.waitFor(() => expect(host.getView().players.some(({ peerId }) => peerId === 'watcher')).toBe(true));
  session.dispose();
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('ends an observer watch when the host departs', async () => {
  const network = createLoopbackNetwork();
  const host = createHostLobby(network.connect('host'), 'invite', buildMatchConfig(defaultSettings()));
  const transport = network.connect('watcher');
  mocks.connect.mockResolvedValue(transport);
  const loop = { tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() };
  mocks.startClientLoop.mockReturnValue(loop);
  const store = storage();
  const settings = defaultSettings();
  settings.slots = settings.slots.map((slot) => ({ ...slot, active: false }));
  saveSettings(settings, store);
  const app = await boot(store, 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(host.getView().observers).toHaveLength(1));
  host.start(9);
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledOnce());
  host.leave();
  expect(loop.stop).toHaveBeenCalledOnce();
  expect(app.element('Players').hidden).toBe(false);
  expect(() => app.button('Leave room')).toThrow('Missing Leave room');
  app.window.dispatchEvent(new Event('pagehide'));
});

it('replays the remaining countdown to an observer joining during it', async () => {
  const network = createLoopbackNetwork();
  const hostTransport = network.connect('host');
  const host = createHostLobby(hostTransport, 'invite', buildMatchConfig(defaultSettings()));
  const start = host.start(11);
  const session = new HostSession({
    epoch: start.epoch, transport: hostTransport, codec: snapshot,
    state: createMatch(start.config, start.seed), slots: start.slots,
  });
  session.pause(['Host']);
  session.resume();
  const transport = network.connect('watcher');
  const send = vi.spyOn(transport, 'send');
  mocks.connect.mockResolvedValue(transport);
  const loop = { tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() };
  mocks.startClientLoop.mockReturnValue(loop);
  const store = storage();
  const settings = defaultSettings();
  settings.slots = settings.slots.map((slot) => ({ ...slot, active: false }));
  saveSettings(settings, store);
  const app = await boot(store, 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(loop.restore).toHaveBeenCalledOnce());
  const overlay = app.element('Observing');
  expect(overlay.hidden).toBe(false);
  expect(overlay.children[1].textContent).toMatch(/^Resuming in [1-5]$/);
  expect(overlay.find((item) => item.textContent === 'Resume')).toBeUndefined();
  expect(loop.setPaused).toHaveBeenCalledWith(true);
  app.key('Escape');
  expect(send.mock.calls.some(([, message]) => ['input', 'pause', 'resume-request'].includes(message.type))).toBe(false);
  session.dispose();
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('counts roster players, not joined machines, for host Start and supports a host with zero local players', async () => {
  const network = createLoopbackNetwork();
  mocks.connect.mockImplementation(async () => network.connect('host'));
  const app = await boot();
  chooseHostMode(app);
  app.element('Activate player 2').click();
  app.element('Room code').value = 'room';
  app.button('Create room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  const guestSlots = defaultSettings().slots.map((slot, index) => ({ ...slot, active: index === 0 }));
  const guest = createClientLobby(network.connect('guest'), 'room', guestSlots);
  await guest.join();
  await vi.waitFor(() => expect(app.button('Start match').disabled).toBe(false));
  guest.setPlayers(guestSlots.map((slot) => ({ ...slot, active: false })));
  await vi.waitFor(() => expect(app.button('Start match').disabled).toBe(true));
  expect(rosterSlots(app.element('Room roster'))).toHaveLength(1);
  guest.setPlayers(guestSlots.map((slot, index) => ({ ...slot, active: index < 2 })));
  await vi.waitFor(() => expect(rosterSlots(app.element('Room roster'))).toHaveLength(3));
  app.element('Activate player 1').click();
  expect(rosterSlots(app.element('Room roster'))).toHaveLength(2);
  expect(app.button('Start match').disabled).toBe(false);
  app.start();
  const state = mocks.startLoop.mock.calls[0][0] as SimState;
  expect(state.worms).toHaveLength(2);
  expect(state.config.slots.filter((slot) => slot.active)).toHaveLength(2);
  expect(() => mocks.startLoop.mock.calls[0][6].step([0, 0, 0, 0, 0, 0])).not.toThrow();
  guest.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('shows rejected guest updates while retaining the host roster and accepts a corrected draft', async () => {
  const network = createLoopbackNetwork();
  const hostSettings = defaultSettings();
  hostSettings.slots.forEach((slot, index) => { hostSettings.slots[index] = { ...slot, active: true }; });
  const host = createHostLobby(network.connect('host'), 'invite', buildMatchConfig(hostSettings));
  const guestSettings = defaultSettings();
  const store = storage();
  saveSettings(guestSettings, store);
  mocks.connect.mockImplementation(async () => network.connect('guest'));
  const app = await boot(store, 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  const before = host.getView().players;
  app.element('Activate player 3').click();
  const status = app.element('Online room').find((element) => element.attributes.get('role') === 'status')!;
  await vi.waitFor(() => expect(status.textContent).toMatch(/Lobby is full/));
  expect(status.hidden).toBe(false);
  expect(app.element('Activate player 3').attributes.get('aria-invalid')).toBe('true');
  expect(app.element('Activate player 3').attributes.get('aria-description')).toBe('Change not accepted by the room.');
  expect(app.element('Activate player 1').attributes.has('aria-invalid')).toBe(false);
  expect(host.getView().players).toEqual(before);
  expect(loadSettings(store).slots[2].active).toBe(true);
  app.element('Activate player 3').click();
  await vi.waitFor(() => expect(status.textContent).toBe(''));
  expect(app.element('Activate player 3').attributes.has('aria-invalid')).toBe(false);
  expect(app.element('Activate player 3').attributes.has('aria-description')).toBe(false);
  expect(host.getView().players).toHaveLength(8);
  expect(rosterSlots(app.element('Room roster'))).toHaveLength(8);
  app.button('Leave room').click();
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('marks active guest cards when a full room refuses the initial join and clears them on retry', async () => {
  const network = createLoopbackNetwork();
  const hostSettings = defaultSettings();
  hostSettings.slots.forEach((slot, index) => { hostSettings.slots[index] = { ...slot, active: true }; });
  const host = createHostLobby(network.connect('host'), 'invite', buildMatchConfig(hostSettings));
  const otherSlots = defaultSettings().slots;
  const other = createClientLobby(network.connect('other'), 'invite', otherSlots);
  await other.join();
  mocks.connect.mockImplementation(async () => network.connect('guest'));
  const app = await boot(storage(), 'http://localhost/?room=invite');
  app.button('Join room').click();
  const status = app.element('Online room').find((element) => element.attributes.get('role') === 'status')!;
  await vi.waitFor(() => expect(status.textContent).toBe('Lobby is full.'));
  expect(app.element('Activate player 1').attributes.get('aria-invalid')).toBe('true');
  expect(app.element('Activate player 2').attributes.get('aria-invalid')).toBe('true');
  expect(app.element('Activate player 3').attributes.has('aria-invalid')).toBe(false);
  other.leave();
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  expect(status.textContent).toBe('');
  expect(app.element('Activate player 1').attributes.has('aria-invalid')).toBe(false);
  expect(app.element('Activate player 2').attributes.has('aria-invalid')).toBe(false);
  app.button('Leave room').click();
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('refreshes guest assignments and conflict notices after edits and Reset without saving host colors', async () => {
  const network = createLoopbackNetwork();
  const hostSettings = defaultSettings();
  hostSettings.slots[0] = { ...hostSettings.slots[0], name: 'Red owner' };
  const host = createHostLobby(network.connect('host'), 'invite', buildMatchConfig(hostSettings));
  const store = storage();
  mocks.connect.mockImplementation(async () => network.connect('guest'));
  const app = await boot(store, 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  const card = app.element('Activate player 1').parent!.parent!;
  const notice = card.find((element) => element.attributes.get('role') === 'status')!;
  expect(notice.textContent).toBe('Your color was changed to avoid Red owner');
  const color = app.element('Player 1 color');
  color.value = '120';
  color.dispatchEvent(new Event('input', { bubbles: true }));
  await vi.waitFor(() => expect(host.getView().players.find((entry) =>
    entry.peerId === 'guest' && entry.localSlot === 0)?.player.color).toBe(hueColor(120)));
  await vi.waitFor(() => expect(notice.textContent).toBe(''));
  app.button('Reset colors').click();
  await vi.waitFor(() => expect(notice.textContent).toBe('Your color was changed to avoid Red owner'));
  const chosen = loadSettings(store).slots[0].color;
  const assigned = host.getView().players.find((entry) => entry.peerId === 'guest' && entry.localSlot === 0)!.player.color;
  expect(chosen).not.toBe(assigned);
  expect(color.value).toBe(String(colorHue(assigned)));
  app.button('Leave room').click();
  expect(color.value).toBe(String(colorHue(chosen)));
  expect(notice.textContent).toBe('');
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('closes the phone room at zero slots and pairs a newly activated phone after zero', async () => {
  vi.stubGlobal('isSecureContext', true);
  let nextByte = 0;
  vi.stubGlobal('crypto', { getRandomValues: (bytes: Uint8Array) => bytes.fill(nextByte++) });
  const gameNetwork = createLoopbackNetwork();
  const phoneNetwork = createLoopbackNetwork();
  const host = createHostLobby(gameNetwork.connect('host'), 'invite', buildMatchConfig(defaultSettings()));
  mocks.connect.mockImplementation(async (code: string) =>
    code === 'invite' ? gameNetwork.connect('guest') : phoneNetwork.connect('machine'));
  const app = await boot(storage(), 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  app.element('Use phone for player 1').click();
  const phoneLink = () => app.document.app.find((element) => element.tag === 'a'
    && (element.getAttribute('href')?.includes('/controller/index.html') ?? false));
  await vi.waitFor(() => expect(phoneLink()).toBeDefined());
  const firstRoom = parseControllerUrl(phoneLink()!.getAttribute('href')!)!.room;
  expect(firstRoom).toBe('222222');
  expect(mocks.connect).toHaveBeenCalledWith(firstRoom);
  app.element('Activate player 1').click();
  app.element('Activate player 2').click();
  await vi.waitFor(() => expect(host.getView().players.filter((entry) => entry.peerId === 'guest')).toHaveLength(0));
  expect(phoneLink()).toBeUndefined();
  expect(app.element('Use phone for player 1').disabled).toBe(false);
  expect(app.document.app.find((element) => element.textContent === 'Waiting for a controller room.')).toBeUndefined();
  app.element('Use phone for player 3').click();
  expect(phoneLink()).toBeUndefined();
  app.element('Activate player 3').click();
  await vi.waitFor(() => expect(phoneLink()).toBeDefined());
  const address = parseControllerUrl(phoneLink()!.getAttribute('href')!)!;
  expect(address.slot).toBe(2);
  expect(address.room).toBe('333333');
  expect(mocks.connect).toHaveBeenCalledWith(address.room);
  const phone = phoneNetwork.connect('phone');
  phone.send('machine', { type: 'controller-join', slot: 2 });
  await vi.waitFor(() => expect(app.document.app.find((element) => element.textContent === 'Phone connected')).toBeDefined());
  expect(host.getView().players.some((entry) => entry.peerId === 'guest' && entry.localSlot === 2)).toBe(true);
  phone.close();
  app.button('Leave room').click();
  host.leave();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('presents a client match on host ticks and stops it when the host leaves', async () => {
  const network = createLoopbackNetwork();
  const transport = network.connect('host');
  const host = createHostLobby(transport, 'invite', buildMatchConfig(defaultSettings()));
  mocks.connect.mockImplementation(async () => network.connect('guest'));
  const loop = { tick: vi.fn(), restore: vi.fn(), stop: vi.fn(), setPaused: vi.fn() };
  mocks.startClientLoop.mockReturnValue(loop);
  const app = await boot(storage(), 'http://localhost/?room=invite');
  app.button('Join room').click();
  await vi.waitFor(() => expect(app.button('Leave room').disabled).toBe(false));
  const { epoch, config } = host.start(123);
  await vi.waitFor(() => expect(mocks.startClientLoop).toHaveBeenCalledOnce());
  expect(mocks.startClientLoop.mock.calls[0][6].introMs).toBe(0);
  expect(mocks.startLoop).not.toHaveBeenCalled();
  expect(loop.tick).not.toHaveBeenCalled();
  transport.broadcast({
    type: 'ticks', epoch, ticks: [{ tick: 1, inputs: config.slots.map(() => 0), events: [] }],
  });
  await vi.waitFor(() => expect(loop.tick).toHaveBeenCalledWith(expect.objectContaining({ tick: 1 }), []));
  host.leave();
  expect(loop.stop).toHaveBeenCalledOnce();
  expect(app.element('Player 1 name').disabled).toBe(false);
  app.window.dispatchEvent(new Event('pagehide'));
});

it('explains the missing phone room on an insecure origin', async () => {
  vi.stubGlobal('isSecureContext', false);
  const app = await boot(storage(), 'http://192.168.1.1/');
  app.element('Use phone for player 1').click();
  expect(app.document.app.find((element) => element.textContent === 'Phone controllers need HTTPS (or localhost)'))
    .toBeDefined();
  expect(app.document.app.find((element) => element.textContent === 'Waiting for a controller room.')).toBeUndefined();
  expect(mocks.connect).not.toHaveBeenCalled();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('does not open online or phone rooms when WebRTC is absent', async () => {
  vi.stubGlobal('RTCPeerConnection', undefined);
  vi.stubGlobal('isSecureContext', true);
  const store = storage();
  const settings = defaultSettings();
  settings.slots[0] = { ...settings.slots[0], binding: { kind: 'phone' } };
  saveSettings(settings, store);
  const app = await boot(store, 'https://example.test/?room=invite');
  expect(app.button('Create room').disabled).toBe(true);
  expect(app.button('Join room').disabled).toBe(true);
  expect(app.button('Join room invite').disabled).toBe(true);
  expect(app.button('Watch instead').disabled).toBe(true);
  expect(app.document.app.find((element) => element.textContent
    === 'Phone controllers are unavailable because WebRTC is not supported.')).toBeDefined();
  app.element('Use phone for player 2').click();
  app.element('Activate player 1').click();
  app.element('Activate player 1').click();
  expect(mocks.connect).not.toHaveBeenCalled();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('pairs to a local phone room before Start, merges held input, and forwards death feedback', async () => {
  vi.stubGlobal('isSecureContext', true);
  const network = createLoopbackNetwork();
  mocks.connect.mockImplementation(async () => network.connect('machine'));
  const app = await boot();
  app.element('Use phone for player 1').click();
  const controller = () => app.document.app.find((element) => element.tag === 'a' &&
    (element.getAttribute('href')?.includes('/controller/index.html') ?? false));
  await vi.waitFor(() => expect(controller()).toBeDefined());
  const address = parseControllerUrl(controller()!.getAttribute('href')!)!;
  expect(mocks.connect).toHaveBeenCalledWith(address.room);
  const phone = network.connect('phone');
  const messages: ProtocolMessage[] = [];
  phone.onMessage((_, message) => messages.push(message));
  phone.send('machine', { type: 'controller-join', slot: address.slot });
  phone.send('machine', { type: 'controller-input', slot: address.slot, input: INPUT_RIGHT });
  await vi.waitFor(() => expect(app.document.app.find((e) => e.textContent === 'Phone connected')).toBeDefined());
  app.start();
  const [, input, , , , , options] = mocks.startLoop.mock.calls[0];
  expect(input.read()[0]).toBe(INPUT_RIGHT);
  options.onTick([{ type: 'death', tick: 1, worm: 0, cause: { kind: 'wall' } }]);
  await vi.waitFor(() => expect(messages).toContainEqual(expect.objectContaining({ type: 'controller-feedback', death: true })));
  phone.close();
  expect(input.read()[0]).toBe(0);
  app.window.dispatchEvent(new Event('pagehide'));
});

function menuPad() {
  return { index: 0, connected: true, buttons: Array.from({ length: 16 }, () => ({ pressed: false })), axes: [0, 0] };
}

function position(element: ElementStub, left: number, top: number, width = 80, height = 30): void {
  element.rect = { left, top, right: left + width, bottom: top + height, width, height };
}

it('navigates from home with pad edges, activates cards and switches focus styling', async () => {
  const app = await boot();
  const pad = menuPad();
  app.pads.push(pad);
  app.frame();
  expect(app.element('Players').hidden).toBe(false);
  const first = app.element('Activate player 1');
  const second = app.element('Activate player 2');
  position(first.parent!, 0, 50, 80, 80);
  position(second.parent!, 100, 50, 80, 80);
  pad.buttons[15].pressed = true;
  app.frame();
  expect(app.document.activeElement).toBe(first);
  pad.buttons[15].pressed = false;
  app.frame();
  pad.buttons[15].pressed = true;
  app.frame();
  expect(app.document.activeElement).toBe(second);
  const panel = app.element('Match setup');
  expect(panel.attributes.get('data-input')).toBe('pad');
  pad.buttons[15].pressed = false;
  pad.buttons[0].pressed = true;
  app.frame();
  expect(second.checked).toBe(false);
  app.frame();
  expect(second.checked).toBe(false);
  app.key('KeyZ');
  expect(panel.attributes.has('data-input')).toBe(false);
  pad.buttons[0].pressed = false;
  pad.buttons[1].pressed = true;
  app.frame();
  expect(app.element('Players').hidden).toBe(false);
  expect(app.document.activeElement).toBe(second);
  expect(panel.attributes.has('data-input')).toBe(false);
  app.button('Options').click();
  pad.buttons[1].pressed = false;
  app.frame();
  pad.buttons[1].pressed = true;
  app.frame();
  expect(app.document.activeElement).toBe(app.element('Players').children[0]);
  expect(panel.attributes.get('data-input')).toBe('pad');
  panel.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  expect(panel.attributes.has('data-input')).toBe(false);
  app.window.dispatchEvent(new Event('pagehide'));
  expect(app.frames.size).toBe(0);
});

it('edits ranges and selects with pad actions and leaves text inputs spatially', async () => {
  const app = await boot();
  const pad = menuPad();
  app.pads.push(pad);
  app.button('Options').click();
  const range = app.element('Worm speed');
  const select = app.element('Starting direction');
  position(range.parent!, 0, 200);
  position(select.parent!, 0, 20);
  app.frame();
  let inputs = 0;
  let changes = 0;
  range.addEventListener('input', () => { inputs++; });
  range.addEventListener('change', () => { changes++; });
  range.focus();
  const original = Number(range.value);
  pad.buttons[15].pressed = true;
  app.frame();
  expect(Number(range.value)).toBe(original + Math.max(1, Math.round((Number(range.max) - Number(range.min)) * 0.05)));
  expect([inputs, changes]).toEqual([1, 1]);
  expect(loadSettings(app.store).options.speedPercent).toBe(Number(range.value));
  pad.buttons[15].pressed = false;
  app.frame();
  range.value = range.max;
  pad.buttons[15].pressed = true;
  app.frame();
  expect(range.value).toBe(range.max);
  expect(Number.isInteger(Number(range.value))).toBe(true);
  pad.buttons[15].pressed = false;
  app.frame();
  range.value = range.min;
  pad.buttons[14].pressed = true;
  app.frame();
  expect(range.value).toBe(range.min);
  pad.buttons[14].pressed = false;
  app.frame();
  select.focus();
  let selectInput = 0;
  let selectChange = 0;
  select.addEventListener('input', () => { selectInput++; });
  select.addEventListener('change', () => { selectChange++; });
  pad.buttons[14].pressed = true;
  app.frame();
  expect(select.value).toBe('aim');
  expect([selectInput, selectChange]).toEqual([1, 1]);
  expect(loadSettings(app.store).options.startMode).toBe('aim');
  pad.buttons[14].pressed = false;
  app.frame();
  const number = app.element('Aim duration (seconds)');
  position(number.parent!.parent!, 0, 60);
  select.focus();
  pad.buttons[15].pressed = true;
  app.frame();
  pad.buttons[15].pressed = false;
  app.frame();
  number.focus();
  pad.buttons[14].pressed = true;
  app.frame();
  expect(app.document.activeElement).toBe(number);
  expect(loadSettings(app.store).options.aimDurationTicks).toBe(150);
  pad.buttons[14].pressed = false;
  app.frame();
  pad.buttons[12].pressed = true;
  app.frame();
  expect(app.document.activeElement).toBe(select);
  app.window.dispatchEvent(new Event('pagehide'));
});

it('focuses and scrolls the disabled start reason, starts matches, and resets held controls on return', async () => {
  const app = await boot();
  const pad = menuPad();
  app.pads.push(pad);
  const second = app.element('Activate player 2');
  second.click();
  app.frame();
  pad.buttons[9].pressed = true;
  app.frame();
  const status = app.document.app.find((item) => item.className === 'menu-error')!;
  expect(status.attributes.get('tabindex')).toBe('-1');
  expect(app.document.activeElement).toBe(status);
  expect(status.scrolled).toBe(true);
  expect(mocks.startLoop).not.toHaveBeenCalled();
  pad.buttons[9].pressed = false;
  app.frame();
  second.click();
  pad.buttons[9].pressed = true;
  app.frame();
  expect(mocks.startLoop).toHaveBeenCalledTimes(1);
  expect(app.frames.size).toBe(0);
  app.frame();
  expect(mocks.startLoop).toHaveBeenCalledTimes(1);
  const onEnd = mocks.startLoop.mock.calls[0][5] as (winner: number) => void;
  onEnd(0);
  app.key('Enter');
  expect(app.frames.size).toBe(1);
  app.frame();
  expect(mocks.startLoop).toHaveBeenCalledTimes(1);
  pad.buttons[9].pressed = false;
  app.frame();
  pad.buttons[9].pressed = true;
  app.frame();
  expect(mocks.startLoop).toHaveBeenCalledTimes(2);
  app.window.dispatchEvent(new Event('pagehide'));
});

it('drops same-frame B after A starts capture and ignores the captured control until release', async () => {
  const app = await boot();
  const pad = menuPad();
  app.pads.push(pad);
  const binding = app.element('Player 1 left');
  position(binding, 0, 100);
  binding.focus();
  app.frame();
  pad.buttons[0].pressed = true;
  pad.buttons[1].pressed = true;
  app.frame();
  expect(app.element('Players').hidden).toBe(false);
  expect(binding.textContent).toContain('Press a key');
  pad.buttons[0].pressed = false;
  pad.buttons[1].pressed = false;
  app.frame();
  pad.buttons[1].pressed = true;
  app.frame();
  expect(binding.textContent).not.toContain('Press a key');
  app.frame();
  app.frame();
  expect(app.element('Players').hidden).toBe(false);
  expect(binding.textContent).toContain('Button 1');
  pad.buttons[1].pressed = false;
  app.frame();
  pad.buttons[1].pressed = true;
  app.frame();
  expect(app.element('Players').hidden).toBe(false);
  expect(app.document.activeElement).toBe(binding);
  app.window.dispatchEvent(new Event('pagehide'));
});

it('starts through the menu with three slots and an unsigned wall-clock seed', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(0x1a0_8000_0001);
  const app = await boot();
  const third = app.element('Activate player 3');
  third.checked = true;
  third.dispatchEvent(new Event('change', { bubbles: true }));
  app.start();
  expect(mocks.startLoop).toHaveBeenCalledWith(
    expect.objectContaining({ worms: expect.arrayContaining([expect.objectContaining({ slot: 2 })]) }),
    expect.anything(), expect.objectContaining({ setLook: mocks.renderer.setLook }), mocks.hud,
    expect.objectContaining({ play: expect.any(Function) }), expect.any(Function),
    expect.objectContaining({ introMs: 2500, overlay: mocks.sequence, recorder: expect.anything() }),
  );
  const state = mocks.startLoop.mock.calls[0][0];
  expect(mocks.introDurationMs).toHaveBeenCalledWith(state);
  expect(mocks.createCursor).toHaveBeenCalledWith(app.document);
  expect(mocks.createSequence).toHaveBeenCalledTimes(1);
  expect(mocks.createSequence.mock.calls[0][0].children.some((child: ElementStub) => child.tag === 'canvas')).toBe(true);
  expect(mocks.cursor.setMatchMode).toHaveBeenLastCalledWith(true);
  expect(mocks.renderer.setLook.mock.invocationCallOrder[0]).toBeLessThan(mocks.startLoop.mock.invocationCallOrder[0]);
  expect(mocks.renderer.setGlow.mock.invocationCallOrder[0]).toBeLessThan(mocks.startLoop.mock.invocationCallOrder[0]);
  expect(mocks.renderer.setPerformance.mock.invocationCallOrder[0]).toBeLessThan(mocks.startLoop.mock.invocationCallOrder[0]);
  app.window.dispatchEvent(new Event('pagehide'));
  expect(mocks.sequence.dispose).toHaveBeenCalledTimes(1);
  expect(mocks.cursor.dispose).toHaveBeenCalledTimes(1);
});

it('applies saved look, glow and performance at boot and on settings changes', async () => {
  const store = storage();
  saveSettings({ ...defaultSettings(), look: 'oldschool', glow: 'off', performance: 'low' }, store);
  const app = await boot(store);
  expect(app.document.documentElement.attributes.get('data-look')).toBe('oldschool');
  expect(mocks.renderer.setLook).toHaveBeenLastCalledWith('oldschool');
  expect(mocks.renderer.setGlow).toHaveBeenLastCalledWith('off');
  expect(mocks.renderer.setPerformance).toHaveBeenLastCalledWith('low');
  const look = app.element('Look');
  look.value = 'neon';
  look.dispatchEvent(new Event('change', { bubbles: true }));
  const glow = app.element('Glow intensity');
  glow.value = 'low';
  glow.dispatchEvent(new Event('change', { bubbles: true }));
  const performance = app.element('Performance');
  performance.value = 'medium';
  performance.dispatchEvent(new Event('change', { bubbles: true }));
  expect(app.document.documentElement.attributes.get('data-look')).toBe('neon');
  expect(mocks.renderer.setLook).toHaveBeenLastCalledWith('neon');
  expect(mocks.renderer.setGlow).toHaveBeenLastCalledWith('low');
  expect(mocks.renderer.setPerformance).toHaveBeenLastCalledWith('medium');
  app.window.dispatchEvent(new Event('pagehide'));
});

it('applies saved mute at boot and updates it before the toggle confirmation cue', async () => {
  const store = storage();
  saveSettings({ ...defaultSettings(), sound: false }, store);
  const app = await boot(store);
  expect(mocks.audio.setMuted).toHaveBeenLastCalledWith(true);
  const sound = app.element('Sound');
  sound.click();
  expect(mocks.audio.setMuted).toHaveBeenLastCalledWith(false);
  expect(loadSettings(store).sound).toBe(true);
  expect(mocks.audio.setMuted.mock.invocationCallOrder.at(-1)).toBeLessThan(mocks.audio.cue.mock.invocationCallOrder.at(-1)!);
  expect(mocks.audio.cue).toHaveBeenLastCalledWith('confirm');
  sound.click();
  expect(mocks.audio.setMuted).toHaveBeenLastCalledWith(true);
  expect(loadSettings(store).sound).toBe(false);
  expect(mocks.audio.setMuted.mock.invocationCallOrder.at(-1)).toBeLessThan(mocks.audio.cue.mock.invocationCallOrder.at(-1)!);
  app.window.dispatchEvent(new Event('pagehide'));
});

it('persists a captured binding immediately and uses it after reload', async () => {
  const store = storage();
  const first = await boot(store);
  expect(first.document.app.find((item) => item.textContent === 'Controls')).toBeUndefined();
  const save = vi.spyOn(store, 'setItem');
  first.element('Player 1 left').click();
  first.key('KeyQ');
  expect(save).toHaveBeenCalledTimes(1);
  expect(loadSettings(store).slots[0].binding).toMatchObject({ left: 'KeyQ' });
  first.window.dispatchEvent(new Event('pagehide'));
  vi.resetModules();
  vi.clearAllMocks();
  const second = await boot(store);
  second.start();
  const input = mocks.startLoop.mock.calls[0][1] as { read(): readonly number[] };
  second.key('KeyQ');
  expect(input.read()[0]).toBe(INPUT_LEFT);
  second.window.dispatchEvent(new Event('pagehide'));
});

it('routes keyboard and gamepad bindings to their match slots', async () => {
  const store = storage();
  const settings = defaultSettings();
  settings.slots[1] = {
    ...settings.slots[1],
    binding: {
      kind: 'gamepad', gamepadIndex: 1,
      left: { kind: 'button', index: 0 },
      right: { kind: 'axis', index: 0, direction: 1 },
    },
  };
  saveSettings(settings, store);
  const app = await boot(store);
  const pad = { index: 1, connected: true, buttons: [{ pressed: true }], axes: [0] };
  app.pads.push(null, pad);
  app.start();
  const input = mocks.startLoop.mock.calls[0][1] as { read(): readonly number[] };
  const binding = settings.slots[0].binding;
  if (binding.kind !== 'key') throw new Error('Expected keyboard binding');
  app.key(binding.right);
  expect(input.read().slice(0, 2)).toEqual([INPUT_RIGHT, INPUT_LEFT]);
  pad.buttons[0].pressed = false;
  pad.axes[0] = 1;
  expect(input.read().slice(0, 2)).toEqual([INPUT_RIGHT, INPUT_RIGHT]);
  pad.connected = false;
  expect(input.read().slice(0, 2)).toEqual([INPUT_RIGHT, 0]);
  app.window.dispatchEvent(new Event('pagehide'));
  expect(input.read().slice(0, 2)).toEqual([0, 0]);
});

it('captures and saves a complete gamepad binding through the menu', async () => {
  const store = storage();
  const app = await boot(store);
  const save = vi.spyOn(store, 'setItem');
  const pad = { index: 0, connected: true, buttons: [{ pressed: false }], axes: [0] };
  app.pads.push(pad);
  app.element('Player 1 left').click();
  pad.buttons[0].pressed = true;
  app.frame();
  expect(loadSettings(store).slots[0].binding.kind).toBe('key');
  expect(save).not.toHaveBeenCalled();
  app.element('Player 1 right').click();
  pad.axes[0] = -1;
  app.frame();
  expect(loadSettings(store).slots[0].binding).toEqual({
    kind: 'gamepad', gamepadIndex: 0,
    left: { kind: 'button', index: 0 },
    right: { kind: 'axis', index: 0, direction: -1 },
  });
  expect(save).toHaveBeenCalledTimes(1);
  app.start();
  const input = mocks.startLoop.mock.calls[0][1] as { read(): readonly number[] };
  expect(input.read()[0]).toBe(INPUT_LEFT | INPUT_RIGHT);
  app.window.dispatchEvent(new Event('pagehide'));
});

it('starts saved wrap-around settings with obstacles', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(42);
  const store = storage();
  const settings = defaultSettings();
  saveSettings({ ...settings, options: { ...settings.options, arenaMode: 'wrap-around', obstacles: true } }, store);
  const app = await boot(store);
  app.start();
  const state = mocks.startLoop.mock.calls[0][0] as SimState;
  expect(state.config).toMatchObject({ arenaMode: 'wrap-around', obstacles: true });
  expect(state.obstacles.length).toBeGreaterThan(0);
  app.window.dispatchEvent(new Event('pagehide'));
});

it('shows saved bonuses in Options and uses them in the started match', async () => {
  const store = storage();
  const settings = defaultSettings();
  settings.options.bonuses = { ...settings.options.bonuses, enabled: true, kinds: ['fast', 'clear-board'] };
  saveSettings(settings, store);
  const app = await boot(store);
  const panel = app.element('Options').find((item) => item.tag === 'summary' && item.textContent === 'Bonuses')!.parent!;
  expect(panel.tag).toBe('details');
  expect(panel.find((item) => item.type === 'checkbox' && item.value === 'fast')?.checked).toBe(true);
  expect(panel.find((item) => item.type === 'checkbox' && item.value === 'slow')?.checked).toBe(false);
  app.start();
  const state = mocks.startLoop.mock.calls[0][0] as SimState;
  expect(state.config.bonuses).toEqual(settings.options.bonuses);
  app.window.dispatchEvent(new Event('pagehide'));
});

it('keeps Escape available to the menu binding capture', async () => {
  const app = await boot();
  app.element('Player 1 left').click();
  app.key('Escape');
  expect(loadSettings(app.store).slots[0].binding).toMatchObject({ left: 'Escape' });
  expect(app.element('Players').hidden).toBe(false);
  expect(mocks.startLoop).not.toHaveBeenCalled();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('keeps repeated capture keys out of menu navigation and arrows available to bind and steer', async () => {
  const app = await boot();
  const first = app.element('Activate player 1');
  const second = app.element('Activate player 2');
  first.parent!.rect = { left: 0, top: 0, right: 80, bottom: 80, width: 80, height: 80 };
  second.parent!.rect = { left: 100, top: 0, right: 180, bottom: 80, width: 80, height: 80 };
  first.focus();
  expect(app.key('ArrowRight')).toBe(false);
  expect(app.document.activeElement).toBe(second);
  app.element('Player 1 left').click();
  first.focus();
  expect(app.key('ArrowRight', true)).toBe(true);
  expect(app.key('Escape', true)).toBe(true);
  expect(app.document.activeElement).toBe(first);
  expect(app.element('Players').hidden).toBe(false);
  expect(app.key('ArrowRight')).toBe(false);
  expect(loadSettings(app.store).slots[0].binding).toMatchObject({ left: 'ArrowRight' });
  expect(app.document.activeElement).toBe(first);
  app.start();
  const input = mocks.startLoop.mock.calls[0][1] as { read(): readonly number[] };
  const focused = app.document.activeElement;
  expect(app.key('ArrowRight')).toBe(false);
  expect(input.read()[0]).toBe(INPUT_LEFT);
  expect(input.read()[1] & INPUT_RIGHT).toBe(INPUT_RIGHT);
  expect(app.document.activeElement).toBe(focused);
  app.window.dispatchEvent(new Event('pagehide'));
});

it('consumes non-repeat Escape in Options but not on home', async () => {
  const app = await boot();
  const players = app.element('Players');
  const options = app.element('Options');
  expect([players.hidden, options.hidden]).toEqual([false, true]);
  expect(app.document.activeElement).toBe(players.children[0]);
  expect(app.key('Escape')).toBe(true);
  app.button('Options').click();
  expect(app.document.activeElement).toBe(options.children[0]);
  expect(app.key('Escape', true)).toBe(true);
  expect(options.hidden).toBe(false);
  expect(app.key('Escape')).toBe(false);
  expect(players.hidden).toBe(false);
  expect(app.document.activeElement).toBe(players.children[0]);
  expect(app.key('Escape')).toBe(true);
  expect(app.document.activeElement).toBe(players.children[0]);
  app.window.dispatchEvent(new Event('pagehide'));
});

it('pauses without disposing, ignores repeat, resumes and quits to the menu', async () => {
  const app = await boot();
  app.start();
  vi.useFakeTimers();
  const input = mocks.startLoop.mock.calls[0][1] as { read(): readonly number[] };
  const pause = app.element('Paused');
  expect(pause.hidden).toBe(true);
  app.key('Escape');
  expect(pause.hidden).toBe(false);
  expect(app.document.activeElement).toBe(app.button('Resume'));
  expect(mocks.setPaused).toHaveBeenLastCalledWith(true);
  expect(mocks.cursor.setMatchMode).toHaveBeenLastCalledWith(false);
  expect(mocks.stopLoop).not.toHaveBeenCalled();
  expect(mocks.hud.dispose).not.toHaveBeenCalled();
  expect(mocks.sequence.dispose).not.toHaveBeenCalled();
  app.key('Escape', true);
  expect(mocks.setPaused).toHaveBeenCalledTimes(1);
  expect(pause.hidden).toBe(false);
  app.key('Escape');
  expect(pause.hidden).toBe(false);
  expect(pause.children[0].textContent).toBe('Resuming in 5');
  await vi.advanceTimersByTimeAsync(4999);
  expect(mocks.setPaused).toHaveBeenLastCalledWith(true);
  await vi.advanceTimersByTimeAsync(1);
  expect(pause.hidden).toBe(true);
  expect(mocks.setPaused).toHaveBeenLastCalledWith(false);
  expect(mocks.cursor.setMatchMode).toHaveBeenLastCalledWith(true);
  app.key('Escape');
  app.button('Resume').click();
  await vi.advanceTimersByTimeAsync(5000);
  expect(pause.hidden).toBe(true);
  expect(mocks.setPaused).toHaveBeenLastCalledWith(false);
  app.key('Escape');
  app.button('Quit to menu').click();
  expect(mocks.stopLoop).toHaveBeenCalledTimes(1);
  expect(mocks.hud.dispose).toHaveBeenCalledTimes(1);
  expect(mocks.sequence.dispose).toHaveBeenCalledTimes(1);
  expect(mocks.cursor.setMatchMode).toHaveBeenLastCalledWith(false);
  expect(app.element('Players').hidden).toBe(false);
  expect(app.document.activeElement).toBe(app.element('Players').children[0]);
  expect(app.document.app.find((item) => item.attributes.get('aria-label') === 'Paused')).toBeUndefined();
  app.key('KeyA');
  expect(input.read()[0]).toBe(0);
  app.window.dispatchEvent(new Event('pagehide'));
});

it('shows statistics on match end and returns by key, retaining last match', async () => {
  const app = await boot();
  app.start();
  const onEnd = mocks.startLoop.mock.calls[0][5] as (winner: number) => void;
  onEnd(1);
  expect(mocks.stopLoop).toHaveBeenCalledTimes(1);
  expect(mocks.hud.dispose).toHaveBeenCalledTimes(1);
  expect(mocks.sequence.dispose).toHaveBeenCalledTimes(1);
  expect(mocks.cursor.setMatchMode).toHaveBeenLastCalledWith(false);
  expect(app.element('Match statistics')).toBeDefined();
  app.key('Enter', true);
  app.key('KeyA');
  expect(app.element('Match statistics')).toBeDefined();
  app.key('Enter');
  expect(app.document.app.find((item) => item.textContent === 'Player 2 wins the match!')).toBeDefined();
  expect(app.element('Players').hidden).toBe(false);
  expect(app.document.activeElement).toBe(app.element('Players').children[0]);
  app.button('Last match statistics').click();
  expect(app.element('Match statistics')).toBeDefined();
  app.key('Escape');
  expect(app.document.app.find((item) => item.getAttribute('aria-label') === 'Match statistics')).toBeUndefined();
  expect(app.document.app.find((item) => item.textContent === 'Player 2 wins the match!')).toBeUndefined();
  app.key('Escape');
  expect(app.element('Players').hidden).toBe(false);
  app.start();
  expect(app.document.app.find((item) => item.textContent === 'Player 2 wins the match!')).toBeUndefined();
  app.window.dispatchEvent(new Event('pagehide'));
  expect(mocks.stopLoop).toHaveBeenCalledTimes(2);
  expect(mocks.hud.dispose).toHaveBeenCalledTimes(2);
  expect(mocks.sequence.dispose).toHaveBeenCalledTimes(2);
  expect(mocks.cursor.dispose).toHaveBeenCalledTimes(1);
});

it.each([0, 1, 9])('continues statistics using pad button %i without restarting the match', async (index) => {
  const app = await boot();
  const pad = menuPad();
  app.pads.push(pad);
  app.start();
  const recorder = mocks.startLoop.mock.calls[0][6].recorder;
  expect(mocks.createHud.mock.calls[0][2]()).toEqual(recorder.totals());
  recorder.record(1, [{ type: 'pickup', tick: 1, worm: 0, kind: 'slow',
    position: { x: 0, y: 0, z: 0 }, targets: [1] }]);
  expect(mocks.createHud.mock.calls[0][2]()[0].collected.byClass.bad).toBe(1);
  (mocks.startLoop.mock.calls[0][5] as (winner: number) => void)(0);
  expect(app.element('Match statistics')).toBeDefined();
  app.frame();
  pad.buttons[index].pressed = true;
  app.frame();
  expect(app.document.app.find((item) => item.getAttribute('aria-label') === 'Match statistics')).toBeUndefined();
  expect(app.frames.size).toBe(1);
  app.frame();
  expect(mocks.startLoop).toHaveBeenCalledTimes(1);
  app.window.dispatchEvent(new Event('pagehide'));
});

it('holds the match result on screen before returning to the menu', async () => {
  const { startLoop, MATCH_END_HOLD_MS } = await vi.importActual<typeof import('../src/loop')>('../src/loop');
  mocks.introDurationMs.mockReturnValue(0);
  mocks.startLoop.mockImplementation((state: SimState, ...args: Parameters<typeof startLoop> extends [SimState, ...infer R] ? R : never) => {
    state.phase = 'running';
    state.worms.forEach((worm, index) => {
      worm.position = { x: 100 + index * 150, y: 200, z: 0 };
      worm.heading = { x: 1, y: 0, z: 0 };
      worm.speed = TICK_RATE;
      worm.ticksUntilGap = 1000;
    });
    state.worms[0].position = { x: 2, y: 100, z: 0 };
    state.worms[0].heading = { x: -1, y: 0, z: 0 };
    state.worms[0].score = 8;
    state.worms[1].score = 9;
    return startLoop(state, ...args);
  });
  // Walls: the first worm has to die at the left edge.
  const store = storage();
  const settings = defaultSettings();
  settings.options.arenaMode = 'walls';
  saveSettings(settings, store);
  const app = await boot(store);
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => { frames.push(frame); return frames.length; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  app.start();
  frames[0](0);
  frames[1](20);
  expect(mocks.sequence.update).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'match-end' }), 1, 0);
  expect(app.document.app.find((item) => item.textContent === 'Player 2 wins the match!')).toBeUndefined();
  expect(mocks.hud.dispose).not.toHaveBeenCalled();
  frames[2](20 + MATCH_END_HOLD_MS - 1);
  expect(mocks.hud.dispose).not.toHaveBeenCalled();
  frames[3](20 + MATCH_END_HOLD_MS);
  expect(app.element('Match statistics')).toBeDefined();
  expect(app.document.app.find((item) => item.tag === 'img')).toBeDefined();
  expect(app.button('Download replay')).toBeDefined();
  app.key('Enter');
  expect(app.document.app.find((item) => item.textContent === 'Player 2 wins the match!')).toBeDefined();
  expect(mocks.hud.dispose).toHaveBeenCalledTimes(1);
  expect(mocks.sequence.dispose).toHaveBeenCalledTimes(1);
  expect(frames).toHaveLength(6);
  app.window.dispatchEvent(new Event('pagehide'));
});

it('cues confirm for clicks and move for pad focus changes through the menu', async () => {
  const app = await boot();
  const pad = menuPad();
  app.pads.push(pad);
  const seen: unknown[] = [];
  app.element('Match setup').addEventListener('click', (event) => { seen.push(event.target); });
  app.button('Options').click();
  expect(seen).toEqual([app.button('Options')]);
  expect(mocks.audio.cue.mock.calls).toEqual([['confirm']]);
  app.button('Back').click();
  const first = app.element('Activate player 1');
  const second = app.element('Activate player 2');
  position(first.parent!, 0, 50, 80, 80);
  position(second.parent!, 100, 50, 80, 80);
  first.focus();
  mocks.audio.cue.mockClear();
  app.frame();
  pad.buttons[15].pressed = true;
  app.frame();
  expect(app.document.activeElement).toBe(second);
  expect(mocks.audio.cue.mock.calls).toEqual([['move']]);
  pad.buttons[15].pressed = false;
  app.frame();
  mocks.audio.cue.mockClear();
  second.click();
  expect(mocks.audio.cue.mock.calls).toEqual([['confirm']]);
  mocks.audio.cue.mockClear();
  pad.buttons[1].pressed = true;
  app.frame();
  expect(mocks.audio.cue).not.toHaveBeenCalled();
  app.window.dispatchEvent(new Event('pagehide'));
});

it('cues nothing from keys or the pad during a match, only the start click confirms', async () => {
  const app = await boot();
  const pad = menuPad();
  app.pads.push(pad);
  app.start();
  expect(mocks.audio.cue.mock.calls).toEqual([['confirm']]);
  expect(mocks.startLoop).toHaveBeenCalledTimes(1);
  mocks.audio.cue.mockClear();
  for (const code of ['ArrowLeft', 'ArrowRight', 'ArrowDown', 'Enter', 'KeyA']) app.key(code);
  for (const index of [0, 1, 9, 12, 15]) {
    pad.buttons[index].pressed = true;
    app.frame();
    pad.buttons[index].pressed = false;
    app.frame();
  }
  app.key('Escape');
  expect(mocks.audio.cue).not.toHaveBeenCalled();
  app.window.dispatchEvent(new Event('pagehide'));
});
