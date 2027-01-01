import { readFileSync } from 'node:fs';
import qrcode from 'qrcode-generator';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GamepadInput } from '../../src/input/gamepad';
import { WEB_VERSION_URL } from '../../src/desktop';
import { setLanguage } from '../../src/i18n';
import { KeyboardInput } from '../../src/input/keyboard';
import { buildControllerUrl } from '../../src/net/protocol';
import { createBindingsSection } from '../../src/ui/menu/bindings';
import { defaultSettings, loadSettings, saveSettings } from '../../src/ui/settings';

const desktop = vi.hoisted(() => ({ isTauri: vi.fn(() => false) }));
vi.mock('../../src/desktop', () => ({
  ...desktop, openExternal: vi.fn(), WEB_VERSION_URL: 'https://chowette.github.io/pune2/',
}));

class ElementStub extends EventTarget {
  readonly children: ElementStub[] = [];
  readonly attributes = new Map<string, string>();
  parent?: ElementStub;
  textContent = '';
  className = '';
  type = '';
  disabled = false;
  hidden = false;

  constructor(readonly tag: string, readonly ownerDocument: DocumentStub) {
    super();
  }

  append(...children: ElementStub[]): void {
    for (const child of children) {
      child.parent = this;
      this.children.push(child);
    }
  }

  replaceChildren(): void {
    this.children.length = 0;
  }

  remove(): void {
    if (!this.parent) return;
    const index = this.parent.children.indexOf(this);
    if (index >= 0) this.parent.children.splice(index, 1);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  override dispatchEvent(event: Event): boolean {
    const result = super.dispatchEvent(event);
    if (event.bubbles) this.parent?.dispatchEvent(new Event(event.type, { bubbles: true }));
    return result;
  }

  click(): void {
    if (!this.disabled) this.dispatchEvent(new Event('click'));
  }

  focus(): void { this.ownerDocument.activeElement = this; }
}

afterEach(() => { vi.unstubAllGlobals(); desktop.isTauri.mockReset().mockReturnValue(false); setLanguage('en'); });

function animationFrames() {
  let next = 0;
  const callbacks = new Map<number, FrameRequestCallback>();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = ++next;
    callbacks.set(id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => callbacks.delete(id));
  return {
    tick() {
      const current = [...callbacks.values()];
      callbacks.clear();
      current.forEach((callback) => callback(0));
    },
    get size() { return callbacks.size; },
  };
}

class DocumentStub {
  activeElement?: ElementStub;
  createElement(tag: string): ElementStub {
    return new ElementStub(tag, this);
  }
}

function elements(root: ElementStub, tag: string): ElementStub[] {
  return [
    ...(root.tag === tag ? [root] : []),
    ...root.children.flatMap((child) => elements(child, tag)),
  ];
}

function button(root: ElementStub, slot: number, direction: 'left' | 'right'): ElementStub {
  const found = elements(root, 'button').find((item) =>
    item.attributes.get('aria-label') === `Player ${slot + 1} ${direction}`);
  if (!found) throw new Error('Binding button not found');
  return found;
}

function key(source: EventTarget, code: string, keyValue = code, repeat = false): Event {
  const event = Object.assign(new Event('keydown', { cancelable: true }), {
    code, key: keyValue, repeat,
  });
  source.dispatchEvent(event);
  return event;
}

function setup() {
  const source = new EventTarget();
  const root = new DocumentStub().createElement('div');
  const section = createBindingsSection(source);
  section.mount(root as unknown as HTMLElement);
  const settings = defaultSettings();
  section.read(settings);
  return { source, root, section, settings };
}

function cardSetup(gamepad?: GamepadInput) {
  const source = new EventTarget();
  const doc = new DocumentStub();
  const root = doc.createElement('div');
  const slots = Array.from({ length: 6 }, () => doc.createElement('div'));
  const note = doc.createElement('p');
  root.append(...slots, note);
  const section = createBindingsSection(source, gamepad);
  section.mountCards!(slots as unknown as HTMLElement[], note as unknown as HTMLElement);
  let saved = defaultSettings();
  let saves = 0;
  root.addEventListener('change', () => { saved = section.write(saved); saves++; });
  section.read(saved);
  const define = (slot: number) => elements(slots[slot], 'button')
    .find((item) => item.attributes.get('aria-label') === `Define player ${slot + 1} keys`)!;
  return { source, doc, root, slots, note, section, define, get saved() { return saved; }, get saves() { return saves; } };
}

describe('key bindings section', () => {
  it('keeps saved bindings while touch layouts hide card controls and the hint', () => {
    const { section, saved, note, slots } = cardSetup();
    const before = saved.slots.map((slot) => slot.binding);
    section.read(saved);
    expect(section.write(saved).slots.map((slot) => slot.binding)).toEqual(before);
    expect(note.textContent).toBeTruthy();
    expect(elements(slots[0], 'button').length).toBeGreaterThan(0);
    const css = readFileSync('src/ui/menu/menu.css', 'utf8');
    expect(css).toContain('.menu[data-layout="phone"] .menu-player__keys');
    expect(css).toContain('.menu[data-layout="tablet"] .menu-players__note');
  });

  it('selects a phone per card and shows its assigned controller URL in local or online rooms', () => {
    const source = new EventTarget();
    const doc = new DocumentStub();
    const root = doc.createElement('div');
    const cards = Array.from({ length: 6 }, () => doc.createElement('div'));
    const note = doc.createElement('p');
    root.append(...cards, note);
    const page = 'https://example.test/game/index.html';
    const section = createBindingsSection(source, undefined, page, true);
    section.mountCards!(cards as unknown as HTMLElement[], note as unknown as HTMLElement);
    let settings = defaultSettings();
    root.addEventListener('change', () => { settings = section.write(settings); });
    section.read(settings);
    const phone = elements(cards[1], 'button')
      .find((item) => item.attributes.get('aria-label') === 'Use phone for player 2')!;
    phone.click();
    expect(settings.slots[1].binding).toEqual({ kind: 'phone' });
    expect(phone.attributes.get('aria-pressed')).toBe('true');
    expect(elements(cards[1], 'div').some((item) => item.textContent.includes('Waiting for a controller room'))).toBe(true);
    section.setController(1, { room: 'local room', slot: 1, color: '#fff', connected: false });
    expect(elements(cards[1], 'a')[0].attributes.get('href'))
      .toBe('https://example.test/game/controller/index.html?room=local+room&slot=1');
    expect(elements(cards[1], 'img')[0].attributes.get('src')).toMatch(/^data:image\/gif/);
    expect(elements(cards[0], 'a')).toHaveLength(0);
    section.setController(1, { room: 'online', slot: 7, color: '#fff', connected: true });
    expect(elements(cards[1], 'a')[0].attributes.get('href'))
      .toBe('https://example.test/game/controller/index.html?room=online&slot=7');
    expect(elements(cards[1], 'p')[0].textContent).toBe('Phone connected');
    section.setReadOnly(true);
    expect(phone.disabled).toBe(true);
    section.setReadOnly(false);
    button(cards[1], 1, 'left').click();
    key(source, 'KeyQ');
    expect(settings.slots[1].binding).toEqual({ kind: 'key', left: 'KeyQ', right: '' });
    expect(elements(cards[1], 'a')).toHaveLength(0);
  });

  it('explains why phone controllers are unavailable outside a secure context', () => {
    const doc = new DocumentStub();
    const cards = Array.from({ length: 6 }, () => doc.createElement('div'));
    const section = createBindingsSection(new EventTarget(), undefined, 'http://192.168.1.1/', false);
    section.mountCards!(cards as unknown as HTMLElement[], doc.createElement('p') as unknown as HTMLElement);
    section.read(defaultSettings());
    elements(cards[1], 'button')
      .find((item) => item.attributes.get('aria-label') === 'Use phone for player 2')!.click();

    const message = 'Phone controllers need HTTPS (or localhost)';
    expect(elements(cards[1], 'div').filter((item) => item.textContent === message)).toHaveLength(1);
    expect(elements(cards[1], 'div').some((item) => item.textContent.includes('Waiting for a controller room'))).toBe(false);
    expect(elements(cards[0], 'div').some((item) => item.textContent === message)).toBe(false);
    expect(elements(cards[1], 'a')).toHaveLength(0);
    expect(elements(cards[1], 'img')).toHaveLength(0);
  });

  it('shows a localized WebRTC notice instead of phone pairing, even in a secure context', () => {
    const doc = new DocumentStub();
    const cards = Array.from({ length: 6 }, () => doc.createElement('div'));
    const section = createBindingsSection(new EventTarget(), undefined, 'https://example.test/', true, false);
    section.mountCards!(cards as unknown as HTMLElement[], doc.createElement('p') as unknown as HTMLElement);
    section.read(defaultSettings());
    elements(cards[1], 'button')
      .find((item) => item.attributes.get('aria-label') === 'Use phone for player 2')!.click();
    section.setController(1, { room: 'room', slot: 1, color: '#fff', connected: false });
    expect(elements(cards[1], 'div').some((item) => item.textContent
      === 'Phone controllers are unavailable because WebRTC is not supported.')).toBe(true);
    expect(elements(cards[1], 'a')).toHaveLength(0);
    setLanguage('fr');
    section.relabel!();
    expect(elements(cards[1], 'div').some((item) => item.textContent
      === 'Les manettes téléphone sont indisponibles car WebRTC n’est pas pris en charge.')).toBe(true);
  });

  it('uses the public web base for the desktop phone link and QR', () => {
    desktop.isTauri.mockReturnValue(true);
    const doc = new DocumentStub();
    const cards = Array.from({ length: 6 }, () => doc.createElement('div'));
    const section = createBindingsSection(new EventTarget(), undefined, 'tauri://localhost/', true);
    section.mountCards!(cards as unknown as HTMLElement[], doc.createElement('p') as unknown as HTMLElement);
    section.read(defaultSettings());
    elements(cards[1], 'button')
      .find((item) => item.attributes.get('aria-label') === 'Use phone for player 2')!.click();
    section.setController(1, { room: 'desktop room', slot: 1, color: '#fff', connected: false });
    const url = buildControllerUrl(WEB_VERSION_URL, 'desktop room', 1);
    expect(elements(cards[1], 'a')[0].attributes.get('href')).toBe(url);
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    expect(elements(cards[1], 'img')[0].attributes.get('src')).toBe(qr.createDataURL(3, 12));
  });

  it('labels keys from the keyboard layout while still storing physical codes', async () => {
    const getLayoutMap = vi.fn(async () => new Map([['KeyA', 'q'], ['KeyW', 'z']]));
    vi.stubGlobal('navigator', { keyboard: { getLayoutMap } });
    const { source, root, section, settings } = setup();
    await vi.waitFor(() => expect(button(root, 0, 'left').textContent).toBe('Q'));

    button(root, 0, 'left').click();
    key(source, 'KeyW');
    expect(button(root, 0, 'left').textContent).toBe('Z');
    expect(section.write(settings).slots[0].binding).toMatchObject({ left: 'KeyW' });

    getLayoutMap.mockRejectedValue(new Error('blocked'));
    const fallback = setup();
    await Promise.resolve();
    expect(button(fallback.root, 0, 'left').textContent).toBe('A');
  });

  it('shows bindings on every card and chains keyboard Define without replacing focused buttons', () => {
    const app = cardSetup();
    const settings = defaultSettings();
    const mixed = {
      ...settings,
      slots: settings.slots.map((slot, index) => index === 4
        ? { ...slot, binding: { kind: 'key' as const, left: '', right: 'KeyP' } }
        : index === 5 ? {
          ...slot, binding: {
            kind: 'gamepad' as const, gamepadIndex: 2,
            left: { kind: 'button' as const, index: 3 },
            right: { kind: 'axis' as const, index: 1, direction: -1 as const },
          },
        } : slot),
    };
    app.section.read(mixed);
    expect(app.note.textContent).toMatch(/appears after a button press/i);
    expect(button(app.slots[0], 0, 'left').textContent).toBe('A');
    expect(button(app.slots[0], 0, 'right').textContent).toBe('D');
    expect(button(app.slots[1], 1, 'left').textContent).toBe('Arrow Left');
    expect(button(app.slots[1], 1, 'right').textContent).toBe('Arrow Right');
    const pair = button(app.slots[0], 0, 'left').parent?.parent;
    expect(pair?.className).toBe('menu-binding-pair');
    expect(button(app.slots[0], 0, 'right').parent?.parent).toBe(pair);
    expect(elements(app.slots[0], 'button').filter((item) => item.className === 'menu-secondary')
      .map((item) => item.textContent)).toEqual(['Define', 'Use phone']);
    expect(button(app.slots[4], 4, 'left').textContent).toContain('Unbound');
    expect(button(app.slots[5], 5, 'left').textContent).toContain('Pad 2: Button 3');
    expect(button(app.slots[5], 5, 'right').textContent).toContain('Pad 2: Axis 1 -');
    const define = app.define(0);
    const left = button(app.slots[0], 0, 'left');
    const right = button(app.slots[0], 0, 'right');
    define.focus();
    define.click();
    expect(app.section.capturing).toBe(true);
    key(app.source, 'KeyQ');
    expect(app.saves).toBe(1);
    expect(app.section.capturing).toBe(true);
    expect(right.textContent).toContain('Press a key');
    key(app.source, 'KeyE');
    expect(app.saves).toBe(2);
    expect(app.saved.slots[0].binding).toEqual({ kind: 'key', left: 'KeyQ', right: 'KeyE' });
    expect(app.section.capturing).toBe(false);
    expect(app.define(0)).toBe(define);
    expect(button(app.slots[0], 0, 'left')).toBe(left);
    expect(button(app.slots[0], 0, 'right')).toBe(right);
    expect(app.doc.activeElement).toBe(define);

    define.click();
    key(app.source, 'KeyA');
    expect(elements(app.slots[0], 'span').some((item) => item.textContent === 'Duplicate key')).toBe(false);
    key(app.source, 'KeyA');
    expect(elements(app.slots[0], 'span').filter((item) => item.textContent === 'Duplicate key')).toHaveLength(2);
    app.section.setReadOnly(true);
    expect(elements(app.slots[0], 'button').every((item) => item.disabled)).toBe(true);
    app.section.setReadOnly(false);
    define.click();
    key(app.source, 'KeyW');
    expect(app.section.capturing).toBe(true);
    app.section.read(settings);
    expect(app.section.capturing).toBe(false);
    expect(key(app.source, 'KeyQ').defaultPrevented).toBe(false);
  });

  it('chains Define for a new pad and a same-pad rebind with one and two saves', () => {
    const frames = animationFrames();
    const pad = {
      index: 0, connected: true,
      buttons: [{ pressed: false } as GamepadButton, { pressed: false } as GamepadButton],
      axes: [0],
    };
    const app = cardSetup(new GamepadInput([], () => [pad]));
    const define = app.define(0);
    define.focus();
    define.click();
    pad.buttons[0] = { pressed: true } as GamepadButton;
    frames.tick();
    expect(app.saves).toBe(0);
    expect(app.section.capturing).toBe(true);
    expect(button(app.slots[0], 0, 'left').textContent).toContain('Pad 0: Button 0 (pending)');
    pad.buttons[1] = { pressed: true } as GamepadButton;
    frames.tick();
    expect(app.saves).toBe(1);
    expect(app.saved.slots[0].binding).toEqual({
      kind: 'gamepad', gamepadIndex: 0,
      left: { kind: 'button', index: 0 }, right: { kind: 'button', index: 1 },
    });
    expect(app.doc.activeElement).toBe(define);
    define.click();
    pad.axes[0] = -1;
    frames.tick();
    expect(app.saves).toBe(2);
    expect(app.section.capturing).toBe(true);
    pad.axes[0] = 1;
    frames.tick();
    expect(app.saves).toBe(3);
    expect(app.saved.slots[0].binding).toEqual({
      kind: 'gamepad', gamepadIndex: 0,
      left: { kind: 'axis', index: 0, direction: -1 },
      right: { kind: 'axis', index: 0, direction: 1 },
    });
    expect(app.doc.activeElement).toBe(define);
    expect(app.section.capturing).toBe(false);
    define.click();
    app.section.setReadOnly(true);
    expect(app.section.capturing).toBe(false);
    expect(frames.size).toBe(0);
    expect(elements(app.slots[0], 'button').every((item) => item.disabled)).toBe(true);
  });

  it('captures physical codes for both directions of all six slots and works with KeyboardInput', () => {
    const { source, root, section, settings } = setup();
    for (let slot = 0; slot < 6; slot++) {
      for (const direction of ['left', 'right'] as const) {
        const code = `F${slot * 2 + (direction === 'left' ? 1 : 2)}`;
        button(root, slot, direction).click();
        expect(button(root, slot, direction).textContent).toContain('Press a key');
        expect(key(source, code, 'different-layout-key').defaultPrevented).toBe(true);
        expect(button(root, slot, direction).textContent).toContain(code);
      }
    }

    const written = section.write(settings);
    expect(settings).toEqual(defaultSettings());
    expect(written.slots[5].binding).toEqual({ kind: 'key', left: 'F11', right: 'F12' });
    const inputSource = new EventTarget();
    const input = new KeyboardInput(inputSource, written.slots.map((slot) => slot.binding));
    key(inputSource, 'F11', 'another-key');
    key(inputSource, 'F12');
    expect(input.read()).toEqual([0, 0, 0, 0, 0, 3]);
    input.dispose();
  });

  describe('gamepad bindings section', () => {
    it('keeps new pad controls pending by pad until both sides are captured and saves complete bindings', () => {
      const frames = animationFrames();
      const pads = [
        { index: 0, connected: true, buttons: [{ pressed: false } as GamepadButton], axes: [0] },
        { index: 1, connected: true, buttons: [{ pressed: false } as GamepadButton], axes: [0] },
      ];
      const gamepad = new GamepadInput([], () => pads);
      const root = new DocumentStub().createElement('div');
      const section = createBindingsSection(new EventTarget(), gamepad);
      const settings = defaultSettings();
      let saved = settings;
      let changes = 0;
      root.addEventListener('change', () => {
        changes++;
        saved = section.write(saved);
      });
      section.mount(root as unknown as HTMLElement);
      section.read(settings);
      expect(elements(root, 'p')[0].textContent).toMatch(/appears after a button press/i);

      button(root, 0, 'left').click();
      pads[0].buttons[0] = { pressed: true } as GamepadButton;
      frames.tick();
      expect(button(root, 0, 'left').textContent).toContain('Pad 0: Button 0 (pending)');
      expect(section.write(settings)).toEqual(settings);
      expect(changes).toBe(0);

      button(root, 0, 'right').click();
      pads[1].axes[0] = -1;
      frames.tick();
      expect(button(root, 0, 'left').textContent).toContain('Pad 0: Button 0 (pending)');
      expect(button(root, 0, 'right').textContent).toContain('Pad 1: Axis 0 - (pending)');
      expect(changes).toBe(0);

      button(root, 0, 'right').click();
      pads[0].axes[0] = 1;
      frames.tick();
      expect(saved.slots[0].binding).toEqual({
        kind: 'gamepad', gamepadIndex: 0,
        left: { kind: 'button', index: 0 }, right: { kind: 'axis', index: 0, direction: 1 },
      });
      expect(changes).toBe(1);
      expect(button(root, 0, 'left').textContent).not.toContain('pending');
      let stored = '';
      saveSettings(saved, { setItem: (_key, value) => { stored = value; } });
      expect(loadSettings({ getItem: () => stored })).toEqual(saved);

      button(root, 0, 'left').click();
      pads[0].axes[0] = -1;
      frames.tick();
      expect(saved.slots[0].binding).toMatchObject({ left: { kind: 'axis', index: 0, direction: -1 } });
      expect(changes).toBe(2);
    });

    it('cancels polling on keyboard capture, read and read-only without saving a partial binding', () => {
      const frames = animationFrames();
      const source = new EventTarget();
      const gamepad = new GamepadInput([], () => []);
      const root = new DocumentStub().createElement('div');
      const section = createBindingsSection(source, gamepad);
      const settings = defaultSettings();
      const change = vi.fn();
      root.addEventListener('change', change);
      section.mount(root as unknown as HTMLElement);
      section.read(settings);
      button(root, 0, 'left').click();
      expect(frames.size).toBe(1);
      key(source, 'KeyQ');
      expect(frames.size).toBe(0);
      expect(change).toHaveBeenCalledOnce();
      button(root, 0, 'right').click();
      section.setReadOnly(true);
      expect(frames.size).toBe(0);
      section.setReadOnly(false);
      button(root, 0, 'right').click();
      section.read(settings);
      expect(frames.size).toBe(0);
      expect(change).toHaveBeenCalledOnce();
    });
  });

  it('flags every duplicate, including within a slot and inactive slots, and clears resolved conflicts', () => {
    const { source, root } = setup();
    button(root, 2, 'left').click();
    key(source, 'KeyA');
    button(root, 0, 'right').click();
    key(source, 'KeyA');
    expect(button(root, 0, 'left').attributes.get('data-conflict')).toBe('true');
    expect(button(root, 0, 'right').attributes.get('data-conflict')).toBe('true');
    expect(button(root, 2, 'left').attributes.get('data-conflict')).toBe('true');
    expect(elements(root, 'span').filter((item) => item.textContent === 'Duplicate key')).toHaveLength(3);

    button(root, 2, 'left').click();
    key(source, 'KeyQ');
    button(root, 0, 'right').click();
    key(source, 'KeyE');
    expect(elements(root, 'span').filter((item) => item.textContent === 'Duplicate key')).toHaveLength(0);
    expect(button(root, 0, 'left').attributes.get('data-conflict')).toBe('false');
  });

  it('persists section changes through Settings without changing other settings or non-key bindings', () => {
    const { source, root, section, settings } = setup();
    const mixed = {
      ...settings,
      glow: 'off' as const,
      performance: 'low' as const,
      slots: settings.slots.map((slot, index) => index === 1
        ? { ...slot, binding: { kind: 'phone' as const } }
        : slot),
    };
    section.read(mixed);
    button(root, 0, 'left').click();
    key(source, 'KeyQ');
    button(root, 0, 'right').click();
    key(source, 'KeyE');
    const written = section.write(mixed);
    let saved = '';
    saveSettings(written, { setItem: (_key, value) => { saved = value; } });
    const loaded = loadSettings({ getItem: () => saved });
    expect(loaded).toEqual(written);
    expect(loaded.slots[0].binding).toEqual({ kind: 'key', left: 'KeyQ', right: 'KeyE' });
    expect(loaded.slots[1].binding).toEqual({ kind: 'phone' });
    expect(loaded.glow).toBe('off');
    expect(loaded.performance).toBe('low');

    const another = createBindingsSection(source);
    another.read(loaded);
    const anotherRoot = new DocumentStub().createElement('div');
    another.mount(anotherRoot as unknown as HTMLElement);
    expect(button(anotherRoot, 0, 'left').textContent).toBe('Q');
    expect(button(anotherRoot, 0, 'right').textContent).toBe('E');
  });

  it('locks controls and cancels capture, then allows binding again after unlocking', () => {
    const { source, root, section, settings } = setup();
    button(root, 0, 'left').click();
    section.setReadOnly(true);
    expect(elements(root, 'button').every((item) => item.disabled)).toBe(true);
    expect(key(source, 'KeyQ').defaultPrevented).toBe(false);
    button(root, 0, 'left').click();
    expect(section.write(settings)).toEqual(settings);

    section.setReadOnly(false);
    button(root, 0, 'left').click();
    key(source, 'KeyQ', 'q', true);
    key(source, '');
    expect(button(root, 0, 'left').textContent).toContain('Press a key');
    key(source, 'KeyQ');
    expect(section.write(settings).slots[0].binding).toEqual({
      kind: 'key', left: 'KeyQ', right: 'KeyD',
    });
  });
});
