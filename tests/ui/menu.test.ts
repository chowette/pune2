import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLanguage, t } from '../../src/i18n';
import { en } from '../../src/i18n/en';
import { fr } from '../../src/i18n/fr';
import {
  ARENA_HEIGHT, ARENA_WIDTH, MAX_AIM_DURATION_TICKS, MAX_WORMS, MIN_AIM_DURATION_TICKS, TICK_RATE,
} from '../../src/sim/constants';
import type { CapturedGamepadControl } from '../../src/input/gamepad';
import { colorHue, hueColor, hueDistance } from '../../src/ui/hue';
import { createBindingsSection } from '../../src/ui/menu/bindings';
import { createBonusesSection } from '../../src/ui/menu/bonuses';
import { createOptionsSection } from '../../src/ui/menu/options';
import { createOnlineSection } from '../../src/ui/menu/online';
import { createPlayersSection } from '../../src/ui/menu/players';
import { buildMatchConfig, createMenuShell } from '../../src/ui/menu/shell';
import { createWormArt } from '../../src/ui/menu/worm';
import { PLAYER_COLORS, PLAYER_HUES } from '../../src/ui/palette';
import { BONUS_OPTIONS, defaultSettings, GAMEPLAY_SLIDERS, loadSettings, saveSettings } from '../../src/ui/settings';
import type { MenuSection, Settings } from '../../src/ui/types';

interface StubEvent { type?: string; target?: ElementStub; relatedTarget?: ElementStub | null }

class ElementStub {
  ownerDocument: DocumentStub;
  children: ElementStub[] = [];
  parent?: ElementStub;
  attributes = new Map<string, string>();
  listeners = new Map<string, ((event: StubEvent) => void)[]>();
  className = '';
  id = '';
  textContent = '';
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
  rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  scrolled = false;
  style = { backgroundColor: '', color: '', display: '', width: '', height: '', flexShrink: '',
    setProperty: vi.fn() };

  constructor(readonly tag: string, doc: DocumentStub) { this.ownerDocument = doc; }
  get tagName(): string { return this.tag.toUpperCase(); }
  get parentElement(): ElementStub | undefined { return this.parent; }
  set alt(value: string) { this.setAttribute('alt', value); }
  set title(value: string) { this.setAttribute('title', value); }
  getBoundingClientRect(): typeof this.rect { return this.rect; }
  scrollIntoView(): void { this.scrolled = true; }
  append(...children: (ElementStub | string)[]): void {
    for (const child of children) {
      if (typeof child === 'string') continue;
      child.parent = this;
      this.children.push(child);
    }
  }
  replaceChildren(...children: ElementStub[]): void {
    this.children.forEach((child) => { child.parent = undefined; });
    this.children = [];
    this.append(...children);
  }
  setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
  getAttribute(name: string): string | null { return this.attributes.get(name) ?? null; }
  removeAttribute(name: string): void { this.attributes.delete(name); }
  addEventListener(type: string, listener: (event: StubEvent) => void): void {
    this.listeners.set(type, [...this.listeners.get(type) ?? [], listener]);
  }
  removeEventListener(type: string, listener: (event: StubEvent) => void): void {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((item) => item !== listener));
  }
  /** Listeners receive the originating element as `target`, as in a browser. */
  dispatch(type: string, event: StubEvent = {}): void {
    const delivered = { ...event, type, target: event.target ?? this };
    this.listeners.get(type)?.forEach((listener) => listener(delivered));
    this.parent?.dispatch(type, delivered);
  }
  dispatchEvent(event: Event): boolean {
    this.dispatch(event.type);
    return true;
  }
  click(): void {
    if (this.disabled) return;
    if (this.tag === 'input' && this.type === 'checkbox') this.checked = !this.checked;
    if (this.tag === 'summary' && this.parent?.tag === 'details') this.parent.open = !this.parent.open;
    this.dispatch('click');
    if (this.tag === 'input' && this.type === 'checkbox') this.dispatch('change');
  }
  focus(): void {
    if (this.disabled || this.ownerDocument.activeElement === this) return;
    this.ownerDocument.activeElement?.dispatch('focusout', { relatedTarget: this });
    this.ownerDocument.activeElement = this;
  }
  remove(): void {
    if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = undefined;
  }
  find(predicate: (element: ElementStub) => boolean): ElementStub | undefined {
    if (predicate(this)) return this;
    for (const child of this.children) {
      const found = child.find(predicate);
      if (found) return found;
    }
    return undefined;
  }
}

class DocumentStub {
  activeElement?: ElementStub;
  createElement(tag: string): ElementStub { return new ElementStub(tag, this); }
  createElementNS(_namespace: string, tag: string): ElementStub { return this.createElement(tag); }
}

function setupRoot(): ElementStub {
  return new DocumentStub().createElement('div');
}

function asRoot(element: ElementStub): HTMLElement {
  return element as unknown as HTMLElement;
}

function labeled(root: ElementStub, label: string): ElementStub {
  const element = root.find((item) => item.attributes.get('aria-label') === label);
  if (!element) throw new Error(`Missing ${label}`);
  return element;
}

function button(root: ElementStub, text: string): ElementStub {
  const element = root.find((item) => item.tag === 'button' && item.textContent === text);
  if (!element) throw new Error(`Missing ${text}`);
  return element;
}

function playerCard(root: ElementStub, index: number): ElementStub {
  const card = labeled(root, `Activate player ${index}`).parent?.parent;
  if (!card || card.className !== 'menu-player') throw new Error(`Missing player ${index} card`);
  return card;
}

function storage(): Pick<Storage, 'getItem' | 'setItem'> {
  const entries = new Map<string, string>();
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => { entries.set(key, value); },
  };
}

function position(element: ElementStub, left: number, top: number, width = 80, height = 30): void {
  element.rect = { left, top, width, height, right: left + width, bottom: top + height };
}

function key(shell: ReturnType<typeof createMenuShell>, code: string, extra: Partial<KeyboardEvent> = {}): boolean {
  return shell.handleKey({ code, repeat: false, ...extra } as KeyboardEvent);
}

afterEach(() => setLanguage('en'));

describe('touch menu layout', () => {
  it('clamps by index and persists even when an earlier card is inactive', () => {
    const root = setupRoot();
    const store = storage();
    const settings = defaultSettings();
    settings.slots[1] = { ...settings.slots[1], active: false };
    settings.slots[2] = { ...settings.slots[2], active: true };
    saveSettings(settings, store);
    const shell = createMenuShell(asRoot(root), { storage: store, onStart: vi.fn() });
    shell.setLayout('phone');
    expect(shell.getSettings().slots.map((slot) => slot.active)).toEqual([true, false, false, false, false, false]);
    expect(loadSettings(store).slots[2].active).toBe(false);
    expect(playerCard(root, 3).hidden).toBe(true);
    expect(playerCard(root, 2).hidden).toBe(false);
    shell.setLayout('desktop');
    expect(playerCard(root, 3).hidden).toBe(false);
    shell.dispose();
  });

  it('relabels active seats and the Display option in French', () => {
    const root = setupRoot();
    const shell = createMenuShell(asRoot(root), { storage: storage(), onStart: vi.fn() });
    shell.setLayout('tablet');
    expect(playerCard(root, 1).find((element) => element.className === 'menu-player__seat')?.textContent)
      .toBe('Left end');
    labeled(root, 'Activate player 3').click();
    expect(playerCard(root, 1).find((element) => element.className === 'menu-player__seat')?.textContent)
      .toBe('Bottom left');
    setLanguage('fr');
    expect(labeled(root, 'Disposition').children.map((element) => element.textContent))
      .toEqual(['Automatique', 'Ordinateur', 'Téléphone', 'Tablette']);
    expect(labeled(root, 'Activer le joueur 1').parent?.parent?.find((element) => element.className === 'menu-player__seat')
      ?.textContent).toBe('En bas à gauche');
    shell.dispose();
  });
});

describe('language picker', () => {
  it('toggles with flag focus and confines navigation, closing with Escape, B and back', () => {
    const root = setupRoot();
    const shell = createMenuShell(asRoot(root), { storage: storage(), onStart: vi.fn() });
    const flag = labeled(root, 'Language');
    const english = button(root, 'English');
    const french = button(root, 'Français');
    position(english, 0, 0);
    position(french, 0, 40);
    flag.click();
    expect(english.parent?.hidden).toBe(false);
    expect(root.ownerDocument.activeElement).toBe(english);
    shell.navigate('down');
    expect(root.ownerDocument.activeElement).toBe(french);
    shell.navigate('a');
    expect(root.ownerDocument.activeElement).toBe(flag);
    expect(english.parent?.hidden).toBe(true);
    flag.click();
    flag.focus();
    flag.click();
    expect(english.parent?.hidden).toBe(true);
    flag.click();
    expect(key(shell, 'Escape')).toBe(true);
    expect(root.ownerDocument.activeElement).toBe(flag);
    flag.click();
    shell.navigate('b');
    expect(root.ownerDocument.activeElement).toBe(flag);
    flag.click();
    expect(shell.back()).toBe(true);
    expect(root.ownerDocument.activeElement).toBe(flag);
    shell.dispose();
  });

  it('keeps the picker open when WebKit blurs an item before a click', () => {
    setLanguage('fr');
    const root = setupRoot();
    const store = storage();
    const shell = createMenuShell(asRoot(root), { storage: store, onStart: vi.fn() });
    const flag = labeled(root, 'Langue');
    const french = button(root, 'Français');
    const english = button(root, 'English');

    flag.click();
    french.dispatch('focusout', { relatedTarget: null });
    expect(english.parent?.hidden).toBe(false);
    english.click();
    expect(labeled(root, 'Language')).toBe(flag);
    expect(english.parent?.hidden).toBe(true);
    expect(loadSettings(store).language).toBe('en');

    flag.click();
    english.dispatch('focusout', { relatedTarget: null });
    flag.click();
    expect(english.parent?.hidden).toBe(true);
    shell.dispose();
  });

  it('keeps focus on Options and relabels, persists picks and keeps assigned colors', () => {
    const root = setupRoot();
    const store = storage();
    const changed = vi.fn();
    const shell = createMenuShell(asRoot(root), { storage: store, onStart: vi.fn(), onSettingsChange: changed });
    const flag = labeled(root, 'Language');
    flag.click();
    const options = button(root, 'Options');
    options.focus();
    expect(button(root, 'English').parent?.hidden).toBe(true);
    options.click();
    const heading = labeled(root, 'Options').children[0];
    expect(root.ownerDocument.activeElement).toBe(heading);
    expect(button(root, 'English').parent?.hidden).toBe(true);
    shell.show('players');
    shell.setAssignedColors([{ color: hueColor(90), conflictName: 'Host' }]);
    flag.click();
    button(root, 'Français').click();
    expect(labeled(root, 'Langue')).toBe(flag);
    expect(button(root, 'Lancer la partie')).toBeDefined();
    expect(changed.mock.lastCall?.[0].slots[0].name).toBe('Joueur 1');
    expect(loadSettings(store).language).toBe('fr');
    expect(labeled(root, 'Aperçu de la couleur du joueur 1').style.backgroundColor).toBe(hueColor(90));
    expect(root.find((item) => item.textContent.includes('éviter Host'))).toBeDefined();
    shell.dispose();
    const next = setupRoot();
    const reloaded = createMenuShell(asRoot(next), { storage: store, onStart: vi.fn() });
    expect(reloaded.getSettings().slots[0].name).toBe('Joueur 1');
    expect(labeled(next, 'Langue')).toBeDefined();
    reloaded.dispose();
  });

  it('does not save a language when Sound is toggled', () => {
    const root = setupRoot();
    const store = storage();
    const shell = createMenuShell(asRoot(root), { storage: store, onStart: vi.fn() });
    labeled(root, 'Sound').click();
    expect(loadSettings(store).language).toBeUndefined();
    shell.dispose();
  });

  it('mounts all menu sections without untranslated dictionary entries in French', () => {
    setLanguage('fr');
    const root = setupRoot();
    const store = storage();
    const room = 'ABC';
    const page = `http://localhost/?room=${room}`;
    const player = 'Camille';
    const otherPlayer = 'Dominique';
    const settings = defaultSettings();
    settings.slots[0] = { ...settings.slots[0], name: player, binding: { kind: 'phone' } };
    settings.slots[1] = {
      ...settings.slots[1], name: otherPlayer,
      binding: { kind: 'gamepad', gamepadIndex: 0, left: { kind: 'button', index: 1 },
        right: { kind: 'axis', index: 0, direction: -1 } },
    };
    saveSettings(settings, store);
    const bindings = createBindingsSection(new EventTarget(), undefined, page);
    const online = createOnlineSection({
      create: async () => {}, join: async () => {}, watch: async () => {},
      leave: () => {}, setComputerName: () => {},
    }, page);
    const shell = createMenuShell(asRoot(root), {
      storage: store, onStart: vi.fn(),
      sections: [bindings, createBonusesSection()],
      onlineSection: online,
    });
    shell.show('players', player);
    shell.setAssignedColors([{ color: settings.slots[0].color, conflictName: otherPlayer }]);
    online.setView({
      room, hostId: 'host', observers: [], matchRunning: false, settings: buildMatchConfig(settings),
      players: settings.slots.slice(0, 2).map((slot, index) =>
        ({ peerId: 'host', localSlot: index, slot: index, player: slot })),
    }, 'host');
    bindings.setController(0, { room, slot: 0, color: settings.slots[0].color, connected: false });

    const english = new Set<string>(Object.entries(en).flatMap(([key, value]) =>
      typeof value === 'string' && value !== fr[key as keyof typeof fr] ? [value] : []));
    function compare<Args extends unknown[]>(
      enEntry: (...args: Args) => string, frEntry: (...args: Args) => string, ...args: Args
    ): void {
      const text = enEntry(...args);
      if (text !== frEntry(...args)) english.add(text);
    }
    for (let n = 1; n <= settings.slots.length; n++) {
      for (const key of ['defaultPlayer', 'playerActivate', 'playerName', 'playerColor', 'playerSwatch',
        'definePlayerKeys', 'usePhonePlayer'] as const) compare(en[key], fr[key], n);
      for (const direction of [en.left, en.right, fr.left, fr.right]) {
        compare(en.playerDirection, fr.playerDirection, n, direction);
      }
    }
    for (const on of [true, false]) compare(en.soundState, fr.soundState, on);
    compare(en.matchWinner, fr.matchWinner, player);
    compare(en.colorConflict, fr.colorConflict, otherPlayer);
    compare(en.roomMaximum, fr.roomMaximum, MAX_WORMS);
    const seconds = settings.options.aimDurationTicks / TICK_RATE;
    compare(en.seconds, fr.seconds, String(seconds), seconds);
    for (const { key, min, max } of GAMEPLAY_SLIDERS) {
      for (const label of [en[key], fr[key]]) {
        compare(en.valueOf, fr.valueOf, label);
        compare(en.gameplayBounds, fr.gameplayBounds, label, min, max);
      }
    }
    for (const { key, min, max } of BONUS_OPTIONS) {
      for (const label of [en[key], fr[key]]) compare(en.bonusBounds, fr.bonusBounds, label, min, max);
    }
    compare(en.padButton, fr.padButton, 1);
    compare(en.padAxis, fr.padAxis, 0, '-');
    for (const control of [en.padButton(1), fr.padButton(1), en.padAxis(0, '-'), fr.padAxis(0, '-')]) {
      compare(en.padControl, fr.padControl, 0, control);
      for (const pad of [en.padControl(0, control), fr.padControl(0, control)]) {
        compare(en.pendingControl, fr.pendingControl, pad);
      }
    }
    compare(en.rosterSlot, fr.rosterSlot, player, 1);
    compare(en.rosterSlot, fr.rosterSlot, otherPlayer, 2);
    compare(en.roomTitle, fr.roomTitle, room);
    compare(en.inviteRoom, fr.inviteRoom, room);
    // Include translated arguments too, to catch a French label in an English template.
    for (const label of [en.room, en.phoneController, fr.room, fr.phoneController]) {
      compare(en.qrAlt, fr.qrAlt, label);
    }

    const imageAlts: (string | null)[] = [];
    function walk(node: ElementStub): void {
      if (node.getAttribute('lang')) return;
      expect(english.has(node.textContent), `${node.tag} text: ${node.textContent}`).toBe(false);
      for (const name of ['aria-label', 'alt', 'title', 'aria-valuetext', 'data-rejected-text']) {
        const value = node.getAttribute(name);
        if (value !== null) expect(english.has(value), `${node.tag}[${name}]: ${value}`).toBe(false);
      }
      if (node.tag === 'img') imageAlts.push(node.getAttribute('alt'));
      node.children.forEach(walk);
    }
    walk(root);
    expect(imageAlts.sort()).toEqual(['QR code – Manette téléphone', 'QR code – Salon']);
    shell.dispose();
  });
});

describe('M4 online shell hook', () => {
  it('offers last match statistics only when available', () => {
    const root = setupRoot();
    const open = vi.fn();
    const shell = createMenuShell(asRoot(root), {
      storage: storage(), onStart: vi.fn(), onLastMatchStatistics: open,
    });
    const last = button(root, 'Last match statistics');
    expect(last.hidden).toBe(true);
    expect(last.parent?.hidden).toBe(true);
    shell.setLastMatchStatisticsAvailable(true);
    expect(last.hidden).toBe(false);
    expect(last.parent?.hidden).toBe(false);
    last.click();
    expect(open).toHaveBeenCalledOnce();
    shell.setLastMatchStatisticsAvailable(false);
    expect(last.hidden).toBe(true);
    expect(last.parent?.hidden).toBe(true);
    shell.dispose();
  });

  it('mounts the invitation above cards and the room section below them on home', () => {
    const root = setupRoot();
    const online: MenuSection = {
      mountInvite(parent) {
        const invite = parent.ownerDocument.createElement('div');
        invite.setAttribute('aria-label', 'Invite');
        parent.append(invite);
      },
      mount: vi.fn((parent) => {
        const element = parent.ownerDocument.createElement('div');
        element.setAttribute('aria-label', 'Room');
        parent.append(element);
      }),
      read: vi.fn(), write: vi.fn((settings) => settings), setReadOnly: vi.fn(),
    };
    const shell = createMenuShell(asRoot(root), {
      storage: storage(), onStart: vi.fn(), onlineSection: online,
    });
    const players = labeled(root, 'Players');
    expect(labeled(root, 'Room').parent).toBe(players);
    expect(players.children.slice(1).map((child) => child.tag === 'fieldset' ? 'cards' : child.getAttribute('aria-label')))
      .toEqual(['Invite', 'cards', 'Room']);
    expect(root.find((item) => item.tag === 'summary' && item.textContent === 'Controls')).toBeUndefined();
    expect(players.hidden).toBe(false);
    expect(root.ownerDocument.activeElement).toBe(players.children[0]);
    shell.setReadOnly(true);
    expect(online.setReadOnly).toHaveBeenCalledWith(true);
    shell.dispose();
  });

  it('requires two locals in local mode, but one local and one remote may start online', () => {
    const root = setupRoot();
    const onStart = vi.fn();
    const shell = createMenuShell(asRoot(root), { storage: storage(), onStart });
    labeled(root, 'Activate player 2').click();
    const start = button(root, 'Start match');
    const message = root.find((item) => item.className === 'menu-error')!;
    expect(start.disabled).toBe(true);
    expect(message.textContent).toMatch(/two players/i);
    expect(() => buildMatchConfig(shell.getSettings())).toThrow(/two players/i);
    expect(() => buildMatchConfig(shell.getSettings(), 'online')).not.toThrow();
    shell.setOnlineMode(0);
    expect(start.disabled).toBe(true);
    expect(message.textContent).toMatch(/two local and remote/i);
    shell.setOnlineMode(1);
    expect(start.disabled).toBe(false);
    expect(message.textContent).toBe('');
    start.click();
    expect(onStart).toHaveBeenCalledOnce();
    expect(onStart.mock.calls[0][0].slots.filter((slot: { active: boolean }) => slot.active)).toHaveLength(1);
    shell.setOnlineMode(null);
    expect(start.disabled).toBe(true);
    expect(message.textContent).toMatch(/two players/i);
    labeled(root, 'Activate player 2').click();
    expect(start.disabled).toBe(false);
  });

  it('does not show a local-count error for a read-only online client with no local slots', () => {
    const root = setupRoot();
    const shell = createMenuShell(asRoot(root), { storage: storage(), onStart: vi.fn() });
    shell.setOnlineMode(2);
    labeled(root, 'Activate player 1').click();
    labeled(root, 'Activate player 2').click();
    expect(root.find((item) => item.className === 'menu-error')!.textContent).toBe('');
    shell.setReadOnly(true);
    expect(root.find((item) => item.className === 'menu-error')!.textContent).toBe('');
    expect(button(root, 'Start match').disabled).toBe(true);
    shell.setReadOnly(false);
    expect(root.find((item) => item.className === 'menu-error')!.textContent).toBe('');
    expect(button(root, 'Start match').disabled).toBe(false);
    expect(() => shell.setOnlineMode(-1)).toThrow();
  });

  it('allows guest lobby player and control edits, but keeps match options and Start locked', () => {
    let callback: FrameRequestCallback | undefined;
    let captured: CapturedGamepadControl | undefined;
    vi.stubGlobal('requestAnimationFrame', (next: FrameRequestCallback) => { callback = next; return 1; });
    vi.stubGlobal('cancelAnimationFrame', () => { callback = undefined; });
    try {
      const source = new EventTarget();
      const bindings = createBindingsSection(source, { captureNextControl: () => () => captured });
      const root = setupRoot();
      const store = storage();
      const onStart = vi.fn();
      const shell = createMenuShell(asRoot(root), { storage: store, onStart, sections: [bindings] });
      shell.setOnlineMode(1);
      shell.setGuestMode(true);

      labeled(root, 'Activate player 3').click();
      labeled(root, 'Player 1 name').value = 'Guest';
      labeled(root, 'Player 1 name').dispatch('change');
      labeled(root, 'Player 1 color').value = '320';
      labeled(root, 'Player 1 color').dispatch('input');
      expect(loadSettings(store).slots[0].name).toBe('Guest');
      expect(loadSettings(store).slots[2].active).toBe(true);
      expect(loadSettings(store).slots[0].color).toBe(hueColor(320));
      expect(button(root, 'Reset colors').disabled).toBe(false);
      button(root, 'Reset colors').click();
      expect(loadSettings(store).slots[0].color).not.toBe(hueColor(320));

      labeled(root, 'Player 1 left').click();
      source.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { code: 'KeyQ', repeat: false }));
      expect(loadSettings(store).slots[0].binding).toMatchObject({ kind: 'key', left: 'KeyQ' });
      labeled(root, 'Player 1 left').click();
      captured = { gamepadIndex: 2, control: { kind: 'button', index: 4 } };
      callback?.(0);
      labeled(root, 'Player 1 right').click();
      captured = { gamepadIndex: 2, control: { kind: 'button', index: 5 } };
      callback?.(0);
      expect(loadSettings(store).slots[0].binding).toMatchObject({ kind: 'gamepad', gamepadIndex: 2 });
      labeled(root, 'Use phone for player 1').click();
      expect(loadSettings(store).slots[0].binding).toEqual({ kind: 'phone' });

      for (const label of ['Starting direction', 'Arena mode', 'Obstacles',
        ...GAMEPLAY_SLIDERS.map(({ key }) => t(key))]) expect(labeled(root, label).disabled).toBe(true);
      expect(labeled(root, 'Aim duration (seconds)').getAttribute('aria-disabled')).toBe('true');
      expect(button(root, 'Start match').disabled).toBe(true);
      button(root, 'Start match').dispatch('click');
      expect(onStart).not.toHaveBeenCalled();
      labeled(root, 'Look').value = 'oldschool';
      labeled(root, 'Look').dispatch('change');
      expect(loadSettings(store).look).toBe('oldschool');

      shell.setReadOnly(true);
      for (const label of ['Activate player 1', 'Player 1 name', 'Player 1 color',
        'Player 1 left', 'Define player 1 keys', 'Use phone for player 1']) {
        expect(labeled(root, label).disabled).toBe(true);
      }
      expect(button(root, 'Reset colors').disabled).toBe(true);
      expect(labeled(root, 'Look').disabled).toBe(false);
      shell.setReadOnly(false);
      expect(labeled(root, 'Player 1 name').disabled).toBe(false);
      expect(labeled(root, 'Player 1 left').disabled).toBe(false);
      expect(labeled(root, 'Starting direction').disabled).toBe(true);
      expect(button(root, 'Start match').disabled).toBe(true);
      shell.setGuestMode(false);
      expect(labeled(root, 'Starting direction').disabled).toBe(false);
      expect(button(root, 'Start match').disabled).toBe(false);
      shell.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('mirrors guest Gameplay without saving it and restores local choices on leaving', () => {
    const root = setupRoot();
    const store = storage();
    const saved = defaultSettings();
    saved.options = {
      ...saved.options,
      startMode: 'random', aimDurationTicks: 120, arenaMode: 'walls', obstacles: false,
      speedPercent: 90, gapSizePercent: 80, gapFrequencyPercent: 70,
    };
    saveSettings(saved, store);
    const onSettingsChange = vi.fn();
    const shell = createMenuShell(asRoot(root), { storage: store, onStart: vi.fn(), onSettingsChange });
    const host = defaultSettings();
    host.options = {
      ...host.options,
      startMode: 'aim-random', aimDurationTicks: 270, arenaMode: 'wrap-around', obstacles: true,
      speedPercent: 155, gapSizePercent: 210, gapFrequencyPercent: 310,
    };
    shell.setOnlineMode(2);
    shell.setGuestMode(true);
    shell.setGuestGameplay(buildMatchConfig(host));
    expect(labeled(root, 'Starting direction').value).toBe('aim-random');
    expect(labeled(root, 'Aim duration (seconds)').textContent).toBe('4.5 seconds');
    expect(labeled(root, 'Aim duration (seconds)').getAttribute('aria-valuenow')).toBe('4.5');
    expect(labeled(root, 'Arena mode').value).toBe('wrap-around');
    expect(labeled(root, 'Obstacles').checked).toBe(true);
    for (const [label, value] of [['Worm speed', 155], ['Gap size', 210], ['Gap frequency', 310]] as const) {
      expect(labeled(root, label).value).toBe(String(value));
      expect(labeled(root, `${label} value`).textContent).toBe(`${value} %`);
      expect(labeled(root, label).disabled).toBe(true);
    }
    expect(onSettingsChange).not.toHaveBeenCalled();
    expect(shell.getSettings().options).toEqual(saved.options);
    expect(loadSettings(store).options).toEqual(saved.options);

    labeled(root, 'Performance').value = 'low';
    labeled(root, 'Performance').dispatch('change');
    labeled(root, 'Player 1 name').value = 'Guest';
    labeled(root, 'Player 1 name').dispatch('change');
    expect(loadSettings(store).options).toEqual(saved.options);
    expect(shell.getSettings().options).toEqual(saved.options);
    expect(labeled(root, 'Worm speed').value).toBe('155');
    expect(labeled(root, 'Performance').value).toBe('low');

    const next = buildMatchConfig(host);
    shell.setGuestGameplay({
      ...next, startMode: 'aim', aimDurationTicks: 60, arenaMode: 'walls', obstacles: false,
      speedPercent: undefined, gapSizePercent: 140, gapFrequencyPercent: 400,
    });
    expect(labeled(root, 'Starting direction').value).toBe('aim');
    expect(labeled(root, 'Aim duration (seconds)').textContent).toBe('1 second');
    expect(labeled(root, 'Arena mode').value).toBe('walls');
    expect(labeled(root, 'Obstacles').checked).toBe(false);
    expect(labeled(root, 'Worm speed').value).toBe('100');
    expect(labeled(root, 'Worm speed value').textContent).toBe('100 %');
    expect(labeled(root, 'Gap size').value).toBe('140');
    expect(labeled(root, 'Gap frequency').value).toBe('400');
    expect(labeled(root, 'Performance').value).toBe('low');
    shell.setReadOnly(true);
    shell.setReadOnly(false);
    expect(labeled(root, 'Starting direction').disabled).toBe(true);
    expect(labeled(root, 'Aim duration (seconds)').getAttribute('aria-disabled')).toBe('true');
    expect(button(root, 'Start match').disabled).toBe(true);
    shell.setGuestGameplay(null);
    shell.setGuestMode(false);
    expect(labeled(root, 'Starting direction').value).toBe('random');
    expect(labeled(root, 'Aim duration (seconds)').textContent).toBe('2 seconds');
    expect(labeled(root, 'Arena mode').value).toBe('walls');
    expect(labeled(root, 'Obstacles').checked).toBe(false);
    expect(labeled(root, 'Worm speed').value).toBe('90');
    expect(labeled(root, 'Worm speed value').textContent).toBe('90 %');
    expect(labeled(root, 'Gap size').value).toBe('80');
    expect(labeled(root, 'Gap frequency').value).toBe('70');
    expect(labeled(root, 'Starting direction').disabled).toBe(false);
    expect(loadSettings(store).options).toEqual(saved.options);
    shell.dispose();
  });

  it('keeps guest assigned colors and notices separate from saved choices during other edits', () => {
    const root = setupRoot();
    const store = storage();
    const bindings = createBindingsSection(new EventTarget());
    const shell = createMenuShell(asRoot(root), { storage: store, onStart: vi.fn(), sections: [bindings] });
    const original = shell.getSettings().slots[0].color;
    shell.setOnlineMode(1);
    shell.setGuestMode(true);
    shell.setAssignedColors([{ color: hueColor(90), conflictName: 'Host' }]);
    expect(labeled(root, 'Player 1 color swatch').style.backgroundColor).toBe(hueColor(90));
    expect(playerCard(root, 1).find((item) => item.textContent === 'Your color was changed to avoid Host')).toBeDefined();
    labeled(root, 'Player 1 name').value = 'Guest';
    labeled(root, 'Player 1 name').dispatch('change');
    labeled(root, 'Use phone for player 1').click();
    labeled(root, 'Performance').value = 'low';
    labeled(root, 'Performance').dispatch('change');
    expect(loadSettings(store).slots[0].color).toBe(original);
    expect(labeled(root, 'Player 1 color swatch').style.backgroundColor).toBe(hueColor(90));
    shell.setAssignedColors(null);
    expect(labeled(root, 'Player 1 color swatch').style.backgroundColor).toBe(original);
    expect(playerCard(root, 1).find((item) => item.textContent === 'Your color was changed to avoid Host')).toBeUndefined();
    shell.dispose();
  });

  it('preserves assigned and saved colors when a guest toggles a slot, then restores on Leave', () => {
    const root = setupRoot();
    const store = storage();
    const shell = createMenuShell(asRoot(root), { storage: store, onStart: vi.fn() });
    shell.setOnlineMode(1);
    shell.setGuestMode(true);
    const original = shell.getSettings().slots[0].color;
    shell.setAssignedColors([{ color: hueColor(90), conflictName: 'Host' }]);

    labeled(root, 'Activate player 1').click();
    labeled(root, 'Activate player 1').click();
    expect(loadSettings(store).slots[0].color).toBe(original);
    expect(labeled(root, 'Player 1 color').value).toBe('90');
    expect(labeled(root, 'Player 1 color swatch').style.backgroundColor).toBe(hueColor(90));
    expect(playerCard(root, 1).find((item) => item.textContent === 'Your color was changed to avoid Host'))
      .toBeDefined();

    shell.setAssignedColors(null);
    expect(labeled(root, 'Player 1 color').value).toBe(String(colorHue(original)));
    expect(labeled(root, 'Player 1 color swatch').style.backgroundColor).toBe(original);
    expect(playerCard(root, 1).find((item) => item.textContent === 'Your color was changed to avoid Host'))
      .toBeUndefined();
    shell.dispose();
  });

  it('snaps a guest color edit away from both assigned and saved active hues', () => {
    const root = setupRoot();
    const store = storage();
    const shell = createMenuShell(asRoot(root), { storage: store, onStart: vi.fn() });
    shell.setOnlineMode(1);
    shell.setGuestMode(true);
    shell.setAssignedColors([{ color: hueColor(90), conflictName: 'Host' }]);
    labeled(root, 'Activate player 3').click();
    const color = labeled(root, 'Player 3 color');
    color.value = '0';
    color.dispatch('input');
    color.dispatch('change');

    const settings = loadSettings(store);
    const picked = colorHue(settings.slots[2].color);
    expect(hueDistance(picked, colorHue(settings.slots[0].color))).toBeGreaterThanOrEqual(30);
    expect(hueDistance(picked, 90)).toBeGreaterThanOrEqual(30);
    expect(() => buildMatchConfig(settings, 'online')).not.toThrow();
    shell.setAssignedColors(null);
    expect(labeled(root, 'Player 1 color swatch').style.backgroundColor).toBe(settings.slots[0].color);
    expect(labeled(root, 'Player 3 color swatch').style.backgroundColor).toBe(settings.slots[2].color);
    shell.dispose();
  });

  it('keeps saved hues valid when assigned and saved hues leave no common legal color', () => {
    const root = setupRoot();
    const store = storage();
    const defaults = defaultSettings();
    const savedHues = [0, 72, 144, 216, 288];
    saveSettings({
      ...defaults,
      slots: defaults.slots.map((slot, index) => index < 5
        ? { ...slot, active: true, color: hueColor(savedHues[index]) } : slot),
    }, store);
    const shell = createMenuShell(asRoot(root), { storage: store, onStart: vi.fn() });
    shell.setOnlineMode(1);
    shell.setGuestMode(true);
    shell.setAssignedColors([36, 108, 180, 252, 324].map((hue) => ({ color: hueColor(hue) })));
    labeled(root, 'Activate player 6').click();
    const color = labeled(root, 'Player 6 color');
    color.value = '0';
    color.dispatch('input');
    const settings = loadSettings(store);
    for (const hue of savedHues) {
      expect(hueDistance(colorHue(settings.slots[5].color), hue)).toBeGreaterThanOrEqual(30);
    }
    shell.setAssignedColors(null);
    expect(() => buildMatchConfig(shell.getSettings(), 'online')).not.toThrow();
    shell.dispose();
  });

  it('restores reset choices when assignments are cleared', () => {
    const root = setupRoot();
    const store = storage();
    const shell = createMenuShell(asRoot(root), { storage: store, onStart: vi.fn() });
    shell.setOnlineMode(1);
    shell.setGuestMode(true);
    labeled(root, 'Player 1 color').value = '20';
    labeled(root, 'Player 1 color').dispatch('input');
    shell.setAssignedColors([{ color: hueColor(90), conflictName: 'Host' }]);
    button(root, 'Reset colors').click();
    const resetColor = loadSettings(store).slots[0].color;
    expect(resetColor).toBe(hueColor(0));
    shell.setAssignedColors(null);
    expect(labeled(root, 'Player 1 color swatch').style.backgroundColor).toBe(resetColor);
    expect(labeled(root, 'Player 1 color').value).toBe('0');
    expect(playerCard(root, 1).find((item) => item.textContent === 'Your color was changed to avoid Host'))
      .toBeUndefined();
    shell.dispose();
  });
});

describe('LM-F3 keyboard navigation', () => {
  it('starts below the heading, moves between cards and to fields, and skips unavailable controls', () => {
    const root = setupRoot();
    const shell = createMenuShell(asRoot(root), {
      storage: storage(), onStart: vi.fn(), sections: [createBindingsSection(new EventTarget())],
    });
    const players = labeled(root, 'Players');
    expect(players.children[0].className).toBe('menu-visually-hidden');
    expect(players.children[1].children[0]).toMatchObject({ className: 'menu-visually-hidden', textContent: 'Players' });
    position(players.children[0], 0, 0, 1, 1);
    for (let index = 1; index <= 6; index++) {
      position(labeled(root, `Activate player ${index}`).parent!, (index - 1) * 100, 50, 80, 80);
      position(labeled(root, `Player ${index} name`), (index - 1) * 100, 140);
    }
    const first = labeled(root, 'Activate player 1');
    const second = labeled(root, 'Activate player 2');
    expect(key(shell, 'ArrowLeft')).toBe(true);
    expect(root.ownerDocument.activeElement).toBe(first);
    expect(key(shell, 'ArrowRight')).toBe(true);
    expect(root.ownerDocument.activeElement).toBe(second);
    expect(key(shell, 'ArrowLeft')).toBe(true);
    expect(root.ownerDocument.activeElement).toBe(first);
    expect(key(shell, 'ArrowDown')).toBe(true);
    expect(root.ownerDocument.activeElement).toBe(labeled(root, 'Player 1 name'));
    const third = labeled(root, 'Activate player 3');
    third.focus();
    expect(key(shell, 'ArrowDown')).toBe(true);
    expect(root.ownerDocument.activeElement).toBe(labeled(root, 'Player 2 name'));
    second.disabled = true;
    first.focus();
    key(shell, 'ArrowRight');
    expect(root.ownerDocument.activeElement).toBe(third);
    playerCard(root, 3).hidden = true;
    first.focus();
    key(shell, 'ArrowRight');
    expect(root.ownerDocument.activeElement).toBe(labeled(root, 'Activate player 4'));
    position(labeled(root, 'Activate player 4').parent!, 0, 0, 0, 0);
    first.focus();
    key(shell, 'ArrowRight');
    expect(root.ownerDocument.activeElement).toBe(labeled(root, 'Activate player 5'));
  });

  it('toggles a card exactly once on Enter, saves, and ignores repeats and modifiers', () => {
    const root = setupRoot();
    const store = storage();
    const shell = createMenuShell(asRoot(root), { storage: store, onStart: vi.fn() });
    shell.show('players');
    const third = labeled(root, 'Activate player 3');
    position(third.parent!, 0, 50);
    const save = vi.spyOn(store, 'setItem');
    third.focus();
    expect(key(shell, 'Enter', { repeat: true })).toBe(true);
    expect(third.checked).toBe(false);
    expect(save).not.toHaveBeenCalled();
    expect(key(shell, 'Enter', { ctrlKey: true })).toBe(false);
    expect(key(shell, 'Enter')).toBe(true);
    expect(third.checked).toBe(true);
    expect(loadSettings(store).slots[2].active).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('measures option labels, skips closed panels and edits ranges horizontally', () => {
    const root = setupRoot();
    const store = storage();
    const shell = createMenuShell(asRoot(root), { storage: store, onStart: vi.fn() });
    button(root, 'Options').click();
    const options = labeled(root, 'Options');
    const panels = options.children.filter((child) => child.tag === 'details');
    const [gameplay, display] = panels;
    position(gameplay.children[0], 0, 0, 500);
    position(display.children[0], 0, 300, 500);
    const names = ['Starting direction', 'Aim duration (seconds)', 'Arena mode', 'Obstacles', 'Worm speed'];
    const controls = names.map((name) => labeled(root, name));
    controls.forEach((control, index) => {
      position(control.getAttribute('role') === 'spinbutton' ? control.parent!.parent! : control.parent!, 0, 40 + index * 40, 500);
      position(control, 420, 40 + index * 40, 50);
    });
    const [select, number, arena, obstacles, range] = controls;
    obstacles.focus();
    expect(key(shell, 'ArrowDown')).toBe(true);
    expect(root.ownerDocument.activeElement).toBe(range);
    key(shell, 'ArrowUp');
    expect(root.ownerDocument.activeElement).toBe(obstacles);
    for (const [control, next] of [[select, number], [number, arena], [arena, obstacles], [range, display.children[0]]] as const) {
      control.focus();
      expect(key(shell, 'ArrowDown')).toBe(true);
      expect(root.ownerDocument.activeElement).toBe(next);
      key(shell, 'ArrowUp');
      expect(root.ownerDocument.activeElement).toBe(control);
    }
    number.focus();
    expect(key(shell, 'ArrowLeft')).toBe(true);
    expect(loadSettings(store).options.aimDurationTicks).toBe(150);
    range.focus();
    expect(key(shell, 'ArrowRight')).toBe(true);
    expect(range.value).toBe('101');
    expect(loadSettings(store).options.speedPercent).toBe(101);
    select.focus();
    expect(key(shell, 'ArrowLeft')).toBe(true);
    expect(select.value).toBe('aim');
    expect(loadSettings(store).options.startMode).toBe('aim');
    key(shell, 'ArrowRight');
    expect(loadSettings(store).options.startMode).toBe('aim-random');
    gameplay.open = false;
    gameplay.children[0].focus();
    key(shell, 'ArrowDown');
    expect(root.ownerDocument.activeElement).toBe(display.children[0]);
    display.open = true;
    const look = labeled(root, 'Look');
    position(look.parent!, 0, 340, 500);
    look.disabled = true;
    display.children[0].focus();
    key(shell, 'ArrowDown');
    expect(root.ownerDocument.activeElement).toBe(display.children[0]);
  });

  it('lets text inputs retain horizontal arrows and leave vertically', () => {
    const root = setupRoot();
    const shell = createMenuShell(asRoot(root), { storage: storage(), onStart: vi.fn() });
    shell.show('players');
    const active = labeled(root, 'Activate player 1');
    const name = labeled(root, 'Player 1 name');
    const color = labeled(root, 'Player 1 color');
    position(active.parent!, 0, 0);
    position(name, 0, 40);
    position(color.parent!, 0, 80);
    name.focus();
    expect(key(shell, 'ArrowLeft')).toBe(false);
    expect(key(shell, 'ArrowRight')).toBe(false);
    key(shell, 'ArrowUp');
    expect(root.ownerDocument.activeElement).toBe(active);
    name.focus();
    key(shell, 'ArrowDown');
    expect(root.ownerDocument.activeElement).toBe(color);
  });
});

describe('R2 footer navigation', () => {
  function fixture() {
    const root = setupRoot();
    const onCue = vi.fn();
    const online: MenuSection = {
      mount(parent) {
        const leave = parent.ownerDocument.createElement('button');
        leave.textContent = 'Leave room';
        parent.append(leave);
      },
      read() {}, write: (settings) => settings, setReadOnly() {},
    };
    const shell = createMenuShell(asRoot(root), {
      storage: storage(), onStart: vi.fn(), onCue, onlineSection: online,
    });
    const start = button(root, 'Start match');
    const leave = button(root, 'Leave room');
    const card = labeled(root, 'Activate player 1');
    position(card.parent!, 500, 300, 160, 60);
    position(leave, 20, 660, 130, 30);
    position(start, 500, 644, 180, 40);
    position(start.parent!, 0, 630, 1200, 70);
    onCue.mockClear();
    return { root, shell, start, leave, card, onCue };
  }

  it.each(['key', 'pad'])('reaches Start from overlapping Leave with %s and retraces', (input) => {
    const { root, shell, start, leave } = fixture();
    leave.focus();
    if (input === 'key') key(shell, 'ArrowDown'); else shell.navigate('down');
    expect(root.ownerDocument.activeElement).toBe(start);
    if (input === 'key') key(shell, 'ArrowUp'); else shell.navigate('up');
    expect(root.ownerDocument.activeElement).toBe(leave);
    expect(leave.scrolled).toBe(true);
    expect(root.children[0].style.setProperty).toHaveBeenCalledWith('--menu-footer-height', '70px');
  });

  it('uses the lowest content row on Up without a trail and keeps Down on Start', () => {
    const { root, shell, start, leave, card } = fixture();
    start.focus();
    key(shell, 'ArrowDown');
    expect(root.ownerDocument.activeElement).toBe(start);
    key(shell, 'ArrowUp');
    expect(root.ownerDocument.activeElement).toBe(leave);
    expect(card.parent!.scrolled).toBe(false);
  });

  it('stays at the last control without a cue when Start is disabled', () => {
    const { root, shell, leave, onCue } = fixture();
    shell.setGuestMode(true);
    leave.focus();
    key(shell, 'ArrowDown');
    expect(root.ownerDocument.activeElement).toBe(leave);
    expect(onCue).not.toHaveBeenCalled();
  });

  it('visits below-the-fold content before Start and scrolls the measured label', () => {
    const { root, shell, start, leave } = fixture();
    const label = root.ownerDocument.createElement('label');
    const control = root.ownerDocument.createElement('input');
    label.append(control);
    labeled(root, 'Players').append(label);
    position(label, 20, 900, 200, 30);
    leave.focus();
    key(shell, 'ArrowDown');
    expect(root.ownerDocument.activeElement).toBe(control);
    expect(label.scrolled).toBe(true);
    expect(control.scrolled).toBe(false);
    shell.navigate('down');
    expect(root.ownerDocument.activeElement).toBe(start);
    key(shell, 'ArrowDown');
    expect(root.ownerDocument.activeElement).toBe(start);
  });

  it('keeps the CSS fallback when footer height is zero', () => {
    const { root, shell, start, leave } = fixture();
    position(start.parent!, 0, 0, 0, 0);
    start.focus();
    key(shell, 'ArrowUp');
    expect(root.ownerDocument.activeElement).toBe(leave);
    expect(root.children[0].style.setProperty).not.toHaveBeenCalled();
  });
});

describe('LM-G2 reversible navigation', () => {
  function grid() {
    const root = setupRoot();
    const shell = createMenuShell(asRoot(root), { storage: storage(), onStart: vi.fn() });
    shell.show('players');
    labeled(root, 'Activate player 4').click();
    for (let index = 1; index <= 6; index++) {
      position(labeled(root, `Activate player ${index}`).parent!, (index - 1) * 100, 0, 80, 80);
      position(labeled(root, `Player ${index} color`).parent!, (index - 1) * 100, 100);
    }
    const color = labeled(root, 'Player 4 color');
    const firstColor = labeled(root, 'Player 1 color');
    const reset = button(root, 'Reset colors');
    const start = button(root, 'Start match');
    position(reset, 0, 200);
    position(start, 0, 300);
    color.focus();
    return { root, shell, color, firstColor, reset, start };
  }

  it('retraces a multi-step route across reset and the footer, including an edge press', () => {
    const { root, shell, color, reset, start } = grid();
    key(shell, 'ArrowDown');
    expect(root.ownerDocument.activeElement).toBe(reset);
    shell.navigate('down');
    expect(root.ownerDocument.activeElement).toBe(start);
    key(shell, 'ArrowDown');
    expect(root.ownerDocument.activeElement).toBe(start);
    shell.navigate('up');
    expect(root.ownerDocument.activeElement).toBe(reset);
    key(shell, 'ArrowUp');
    expect(root.ownerDocument.activeElement).toBe(color);
  });

  it('clears on pointerdown, Tab-like focus changes, and show', () => {
    for (const clear of ['pointer', 'focus', 'show'] as const) {
      const { root, shell, firstColor, reset } = grid();
      key(shell, 'ArrowDown');
      if (clear === 'pointer') reset.dispatch('pointerdown');
      if (clear === 'focus') {
        firstColor.focus();
        reset.focus();
      }
      if (clear === 'show') {
        shell.show('players');
        reset.focus();
      }
      key(shell, 'ArrowUp');
      expect(root.ownerDocument.activeElement).toBe(firstColor);
    }
  });

  it('falls back to spatial selection when the saved origin is no longer a candidate', () => {
    const { root, shell, firstColor, reset } = grid();
    key(shell, 'ArrowDown');
    expect(root.ownerDocument.activeElement).toBe(reset);
    const fourth = labeled(root, 'Activate player 4');
    fourth.checked = false;
    fourth.dispatch('change');
    key(shell, 'ArrowUp');
    expect(root.ownerDocument.activeElement).toBe(firstColor);
  });

  it('keeps the trail when an unavailable origin and an edge leave no target', () => {
    const { root, shell, color, reset } = grid();
    key(shell, 'ArrowDown');
    const fourth = labeled(root, 'Activate player 4');
    fourth.checked = false;
    for (let index = 1; index <= 6; index++) {
      position(labeled(root, `Activate player ${index}`).parent!, 0, 0, 0, 0);
      if (index !== 4) position(labeled(root, `Player ${index} color`).parent!, 0, 0, 0, 0);
    }
    key(shell, 'ArrowUp');
    expect(root.ownerDocument.activeElement).toBe(reset);
    fourth.checked = true;
    key(shell, 'ArrowUp');
    expect(root.ownerDocument.activeElement).toBe(color);
  });

  it('preserves the trail across value edits and handles a new non-opposite direction', () => {
    const { root, shell, color, firstColor, reset } = grid();
    reset.focus();
    key(shell, 'ArrowUp');
    expect(root.ownerDocument.activeElement).toBe(firstColor);
    const intermediate = root.ownerDocument.createElement('button');
    labeled(root, 'Players').append(intermediate);
    position(intermediate, 0, 150);
    key(shell, 'ArrowRight');
    expect(root.ownerDocument.activeElement).toBe(firstColor);
    key(shell, 'ArrowDown');
    expect(root.ownerDocument.activeElement).toBe(reset);
    position(intermediate, 0, 0, 0, 0);

    color.focus();
    key(shell, 'ArrowDown');
    const side = root.ownerDocument.createElement('button');
    labeled(root, 'Players').append(side);
    position(side, 100, 200);
    key(shell, 'ArrowRight');
    expect(root.ownerDocument.activeElement).toBe(side);
    key(shell, 'ArrowLeft');
    expect(root.ownerDocument.activeElement).toBe(reset);
    key(shell, 'ArrowUp');
    expect(root.ownerDocument.activeElement).toBe(color);
  });

  it('includes header candidates and limits the trail to 16 moves', () => {
    const root = setupRoot();
    const shell = createMenuShell(asRoot(root), { storage: storage(), onStart: vi.fn() });
    shell.show('players');
    const panel = root.children[0];
    const headerButton = root.ownerDocument.createElement('button');
    panel.children[0].append(headerButton);
    position(headerButton, 0, 0);
    const controls = Array.from({ length: 19 }, (_, index) => {
      const control = root.ownerDocument.createElement('button');
      labeled(root, 'Players').append(control);
      position(control, index * 100, 100);
      return control;
    });
    headerButton.focus();
    key(shell, 'ArrowDown');
    expect(root.ownerDocument.activeElement).toBe(controls[0]);
    key(shell, 'ArrowUp');
    expect(root.ownerDocument.activeElement).toBe(headerButton);

    controls[0].focus();
    for (let index = 0; index < 18; index++) key(shell, 'ArrowRight');
    expect(root.ownerDocument.activeElement).toBe(controls[18]);
    position(controls[1], 3000, 100);
    for (let index = 0; index < 16; index++) key(shell, 'ArrowLeft');
    expect(root.ownerDocument.activeElement).toBe(controls[2]);
    key(shell, 'ArrowLeft');
    expect(root.ownerDocument.activeElement).toBe(controls[0]);
  });
});

describe('LM-G4 menu cues', () => {
  function cueShell(extra: Partial<Parameters<typeof createMenuShell>[1]> = {}) {
    const root = setupRoot();
    const onCue = vi.fn();
    const shell = createMenuShell(asRoot(root), { storage: storage(), onStart: vi.fn(), onCue, ...extra });
    return { root, shell, onCue };
  }
  function optionRows(root: ElementStub) {
    button(root, 'Options').click();
    const [gameplay] = labeled(root, 'Options').children.filter((child) => child.tag === 'details');
    position(gameplay.children[0], 0, 0, 500);
    const names = ['Starting direction', 'Aim duration (seconds)', 'Arena mode', 'Obstacles', 'Worm speed'];
    const [select, value, arena, obstacles, range] = names.map((name, index) => {
      const control = labeled(root, name);
      position(control.getAttribute('role') === 'spinbutton' ? control.parent!.parent! : control.parent!, 0, 40 + index * 40, 500);
      position(control, 420, 40 + index * 40, 50);
      return control;
    });
    return { select, value, arena, obstacles, range };
  }

  it('cues move for key and pad focus changes, retraces included, and nothing at an edge', () => {
    const { root, shell, onCue } = cueShell();
    const first = labeled(root, 'Activate player 1');
    const second = labeled(root, 'Activate player 2');
    position(first.parent!, 0, 50);
    position(second.parent!, 100, 50);
    key(shell, 'ArrowDown');
    expect(root.ownerDocument.activeElement).toBe(first);
    expect(onCue.mock.calls).toEqual([['move']]);
    key(shell, 'ArrowRight');
    shell.navigate('left');
    expect(onCue.mock.calls).toEqual([['move'], ['move'], ['move']]);
    onCue.mockClear();
    key(shell, 'ArrowLeft');
    shell.navigate('up');
    expect(onCue).not.toHaveBeenCalled();
    expect(key(shell, 'ArrowRight')).toBe(true);
    key(shell, 'ArrowRight');
    expect(onCue.mock.calls).toEqual([['move']]);
  });

  it('cues up and down for range, select and stepper edits, and nothing at a bound', () => {
    const { root, shell, onCue } = cueShell();
    const { select, value, range } = optionRows(root);
    onCue.mockClear();
    select.focus();
    key(shell, 'ArrowLeft');
    key(shell, 'ArrowRight');
    key(shell, 'ArrowRight');
    expect(onCue.mock.calls).toEqual([['down'], ['up']]);
    onCue.mockClear();
    range.focus();
    key(shell, 'ArrowRight');
    shell.navigate('left');
    expect(onCue.mock.calls).toEqual([['up'], ['down']]);
    onCue.mockClear();
    range.value = range.max;
    key(shell, 'ArrowRight');
    expect(onCue).not.toHaveBeenCalled();
    value.focus();
    key(shell, 'ArrowRight');
    key(shell, 'ArrowLeft');
    expect(onCue.mock.calls).toEqual([['up'], ['down']]);
    onCue.mockClear();
    labeled(root, 'Increase aim duration').click();
    labeled(root, 'Decrease aim duration').click();
    expect(onCue.mock.calls).toEqual([['up'], ['down']]);
    onCue.mockClear();
    for (let i = 0; i < 4; i++) labeled(root, 'Decrease aim duration').click();
    onCue.mockClear();
    expect(labeled(root, 'Decrease aim duration').disabled).toBe(true);
    key(shell, 'ArrowLeft');
    labeled(root, 'Decrease aim duration').click();
    expect(onCue).not.toHaveBeenCalled();
  });

  it('cues confirm for cards, checkboxes, navigation, Define and Reset colors', () => {
    const { root, shell, onCue } = cueShell({ sections: [createBindingsSection(new EventTarget())] });
    button(root, 'Options').click();
    expect(onCue.mock.calls).toEqual([['confirm']]);
    shell.back();
    onCue.mockClear();
    const third = labeled(root, 'Activate player 3');
    position(third.parent!, 0, 50);
    third.focus();
    key(shell, 'Enter');
    expect(third.checked).toBe(true);
    expect(onCue.mock.calls).toEqual([['confirm']]);
    onCue.mockClear();
    shell.navigate('a');
    expect(third.checked).toBe(false);
    labeled(root, 'Define player 1 keys').click();
    button(root, 'Reset colors').click();
    expect(onCue.mock.calls).toEqual([['confirm'], ['confirm'], ['confirm']]);
    onCue.mockClear();
    const { obstacles } = optionRows(root);
    onCue.mockClear();
    obstacles.click();
    expect(onCue.mock.calls).toEqual([['confirm']]);
    onCue.mockClear();
    const [gameplay] = labeled(root, 'Options').children.filter((child) => child.tag === 'details');
    gameplay.children[0].click();
    expect(onCue.mock.calls).toEqual([['confirm']]);
  });

  it('cues only back for Escape, B and Back in Options, and nothing on home', () => {
    const { root, shell, onCue } = cueShell();
    expect(shell.back()).toBe(false);
    shell.navigate('b');
    expect(onCue).not.toHaveBeenCalled();
    shell.show('options');
    expect(shell.back()).toBe(true);
    shell.show('options');
    shell.navigate('b');
    shell.show('options');
    button(labeled(root, 'Options'), 'Back').dispatch('click');
    expect(onCue.mock.calls).toEqual([['back'], ['back'], ['back']]);
    expect(shell.back()).toBe(false);
  });

  it('stays silent for clicks on disabled or aria-disabled controls and for edits and drags', () => {
    const { root, shell, onCue } = cueShell();
    shell.show('players');
    const first = labeled(root, 'Activate player 1');
    first.disabled = true;
    first.dispatch('click');
    first.disabled = false;
    first.setAttribute('aria-disabled', 'true');
    first.dispatch('click');
    const reset = button(root, 'Reset colors');
    reset.disabled = true;
    reset.dispatch('click');
    const start = button(root, 'Start match');
    expect(start.disabled).toBe(false);
    start.setAttribute('aria-disabled', 'true');
    start.dispatch('click');
    const hue = labeled(root, 'Player 1 color');
    hue.dispatch('pointerdown');
    hue.value = '20';
    hue.dispatch('input');
    hue.dispatch('change');
    hue.dispatch('pointerup');
    labeled(root, 'Player 1 name').dispatch('input');
    labeled(root, 'Player 1 name').dispatch('click');
    hue.dispatch('click');
    shell.navigate('start');
    expect(onCue).not.toHaveBeenCalled();
    start.setAttribute('aria-disabled', 'false');
    shell.dispose();
    first.setAttribute('aria-disabled', 'false');
    first.dispatch('click');
    expect(onCue).not.toHaveBeenCalled();
  });
});

describe('LM-G5 sound toggle', () => {
  it('persists and reloads sound, stays editable when locked, and cues after each change', () => {
    const root = setupRoot();
    const store = storage();
    const calls: string[] = [];
    const onSettingsChange = vi.fn((settings: Settings) => calls.push(`settings:${settings.sound}`));
    const shell = createMenuShell(asRoot(root), {
      storage: store, onStart: vi.fn(), onSettingsChange,
      onCue: (cue) => calls.push(`cue:${cue}`),
    });
    const sound = labeled(root, 'Sound');
    expect(sound.textContent).toBe('Sound: on');
    expect(sound.getAttribute('aria-pressed')).toBe('true');
    sound.click();
    expect(sound.textContent).toBe('Sound: off');
    expect(sound.getAttribute('aria-pressed')).toBe('false');
    expect(loadSettings(store).sound).toBe(false);
    expect(onSettingsChange).toHaveBeenLastCalledWith(shell.getSettings());
    expect(calls).toEqual(['settings:false', 'cue:confirm']);

    const reloaded = setupRoot();
    const other = createMenuShell(asRoot(reloaded), { storage: store, onStart: vi.fn() });
    expect(labeled(reloaded, 'Sound').textContent).toBe('Sound: off');
    expect(labeled(reloaded, 'Sound').getAttribute('aria-pressed')).toBe('false');
    other.setReadOnly(true);
    expect(labeled(reloaded, 'Sound').disabled).toBe(false);
    labeled(reloaded, 'Sound').click();
    expect(loadSettings(store).sound).toBe(true);
    shell.setReadOnly(true);
    sound.click();
    expect(calls).toEqual(['settings:false', 'cue:confirm', 'settings:true', 'cue:confirm']);
  });

  it('reaches the header toggle with arrows on every step and returns along the trail', () => {
    const root = setupRoot();
    const shell = createMenuShell(asRoot(root), { storage: storage(), onStart: vi.fn() });
    const sound = labeled(root, 'Sound');
    position(sound, 0, 0);
    for (const step of ['players', 'options'] as const) {
      shell.show(step);
      const control = step === 'players' ? labeled(root, 'Activate player 1') : button(root, 'Back');
      position(step === 'players' ? control.parent! : control, 0, 100);
      control.focus();
      key(shell, 'ArrowUp');
      expect(root.ownerDocument.activeElement).toBe(sound);
      key(shell, 'ArrowDown');
      expect(root.ownerDocument.activeElement).toBe(control);
    }
  });
});

describe('M2-WU4 menu', () => {
  it('mirrors host bonuses in a locked guest panel and restores the guest values on leaving', () => {
    const root = setupRoot();
    const store = storage();
    const read = vi.fn();
    const setReadOnly = vi.fn();
    const panel: MenuSection = {
      panel: 'Bonuses', mount: vi.fn(), read, write: (settings) => settings, setReadOnly,
    };
    const shell = createMenuShell(asRoot(root), { storage: store, onStart: vi.fn(), sections: [panel] });
    const host = defaultSettings();
    host.options = { ...host.options, bonuses: { ...host.options.bonuses, enabled: true, kinds: ['fast'], maxStacks: 4 } };
    read.mockClear();

    shell.setGuestMode(true);
    expect(setReadOnly).toHaveBeenLastCalledWith(true);
    shell.setGuestGameplay(buildMatchConfig(host));
    const mirrored = read.mock.calls.at(-1)![0] as Settings;
    expect(mirrored.options.bonuses).toEqual(expect.objectContaining({ enabled: true, kinds: ['fast'], maxStacks: 4 }));
    expect(shell.getSettings().options.bonuses.enabled).toBe(false);

    shell.setGuestGameplay(null);
    shell.setGuestMode(false);
    expect(setReadOnly).toHaveBeenLastCalledWith(false);
    expect((read.mock.calls.at(-1)![0] as Settings).options.bonuses).toEqual(shell.getSettings().options.bonuses);
    shell.dispose();
  });

  it('mounts a dedicated closed panel and closes it on both options shortcuts', () => {
    const root = setupRoot();
    const section: MenuSection = {
      panel: 'Bonuses',
      mount(parent) {
        const marker = parent.ownerDocument.createElement('p');
        marker.textContent = 'Bonus controls';
        parent.append(marker);
      },
      read: vi.fn(), write: (settings) => settings, setReadOnly: vi.fn(),
    };
    createMenuShell(asRoot(root), {
      storage: storage(), onStart: vi.fn(),
      sections: [section, { mount: vi.fn(), read: vi.fn(), write: (s) => s, setReadOnly: vi.fn() }],
    });
    const options = labeled(root, 'Options');
    const panels = options.children.filter((child) => child.tag === 'details');
    const bonus = panels.find((panel) => panel.children[0].textContent === 'Bonuses')!;
    const controls = panels.find((panel) => panel.children[0].textContent === 'Controls')!;
    expect(bonus.open).toBe(false);
    expect(bonus.find((item) => item.textContent === 'Bonus controls')).toBeDefined();
    expect(controls.find((item) => item.textContent === 'Bonus controls')).toBeUndefined();
    for (const shortcut of ['Options', 'Controls']) {
      bonus.open = true;
      button(root, shortcut).click();
      expect(bonus.open).toBe(false);
      button(options, 'Back').click();
    }
  });

  it('mounts closed, titled panels in order and opens the selected one from home', () => {
    const root = setupRoot();
    const bindings = createBindingsSection(new EventTarget());
    const extra: MenuSection = {
      mount(parent) {
        const marker = parent.ownerDocument.createElement('p');
        marker.textContent = 'Extra section';
        parent.append(marker);
      },
      read: vi.fn(), write: (settings) => settings, setReadOnly: vi.fn(),
    };
    const shell = createMenuShell(asRoot(root), {
      storage: storage(), onStart: vi.fn(), sections: [bindings, extra],
    });
    const players = labeled(root, 'Players');
    const options = labeled(root, 'Options');
    const panels = options.children.filter((child) => child.tag === 'details');
    expect(panels.map((panel) => [panel.children[0].tag, panel.children[0].textContent])).toEqual([
      ['summary', 'Controls'], ['summary', 'Gameplay'], ['summary', 'Display'],
    ]);
    expect(panels.map((panel) => panel.open)).toEqual([false, false, false]);
    expect(labeled(playerCard(root, 1), 'Player 1 left')).toBeDefined();
    expect(panels[0].find((item) => item.attributes.get('aria-label') === 'Player 1 left')).toBeUndefined();
    expect(panels[0].find((item) => item.textContent === 'Extra section')).toBeDefined();
    for (const [panel, title] of [[panels[1], 'Gameplay'], [panels[2], 'Display']] as const) {
      const fieldset = panel.children[1];
      expect(fieldset.tag).toBe('fieldset');
      expect(fieldset.children[0]).toMatchObject({
        tag: 'legend', textContent: title, className: 'menu-visually-hidden',
      });
    }

    for (const [entry, expected] of [
      ['Controls', [true, false, false]], ['Options', [false, true, false]],
    ] as const) {
      panels.forEach((panel) => { panel.open = true; });
      button(root, entry).dispatch('click');
      expect(options.hidden).toBe(false);
      expect(button(root, 'Controls').hidden).toBe(true);
      expect(button(root, 'Options').hidden).toBe(true);
      expect(panels.map((panel) => panel.open)).toEqual(expected);
      panels[2].open = true;
      const beforeBack = panels.map((panel) => panel.open);
      button(options, 'Back').dispatch('click');
      expect(players.hidden).toBe(false);
      expect(button(root, 'Controls').hidden).toBe(false);
      expect(button(root, 'Options').hidden).toBe(false);
      expect(panels.map((panel) => panel.open)).toEqual(beforeBack);
    }
    shell.dispose();
  });

  it('omits Controls without sections and opens only Gameplay with Options', () => {
    for (const sections of [undefined, []]) {
      const root = setupRoot();
      createMenuShell(asRoot(root), { storage: storage(), onStart: vi.fn(), sections });
      const players = labeled(root, 'Players');
      const options = labeled(root, 'Options');
      const panels = options.children.filter((child) => child.tag === 'details');
      expect(panels.map((panel) => panel.children[0].textContent)).toEqual(['Gameplay', 'Display']);
      expect(panels.map((panel) => panel.open)).toEqual([false, false]);
      expect(root.find((item) => item.tag === 'button' && item.textContent === 'Controls')).toBeUndefined();
      panels[1].open = true;
      button(root, 'Options').dispatch('click');
      expect(panels.map((panel) => panel.open)).toEqual([true, false]);
      panels[1].open = true;
      button(options, 'Back').dispatch('click');
      expect(players.hidden).toBe(false);
      expect(panels.map((panel) => panel.open)).toEqual([true, true]);
    }
  });

  it('navigates mounted steps, focuses headings, and retains the result until start', () => {
    const root = setupRoot();
    const onStart = vi.fn();
    const shell = createMenuShell(asRoot(root), { storage: storage(), onStart });
    const players = labeled(root, 'Players');
    const options = labeled(root, 'Options');
    const start = button(root, 'Start match');
    const footer = start.parent!;
    const banner = root.find((item) => item.className === 'menu-result')!;
    const status = root.find((item) => item.className === 'menu-error')!;
    expect(root.find((item) => item.textContent === 'Two keys. Still somehow your fault.')).toBeDefined();
    expect(banner.attributes.get('role')).toBe('status');
    expect(start.attributes.get('aria-describedby')).toBe(status.id);
    expect([players.hidden, options.hidden, footer.hidden]).toEqual([false, true, false]);
    expect(banner.parent?.hidden).toBe(true);
    expect(root.ownerDocument.activeElement).toBe(players.children[0]);
    expect(root.find((item) => item.tag === 'button' && item.textContent === 'Controls')).toBeUndefined();
    expect(root.find((item) => item.tag === 'button' && ['Play', 'Online'].includes(item.textContent))).toBeUndefined();
    expect(shell.back()).toBe(false);
    for (const section of [players, options]) {
      expect(section.children[0].attributes.get('tabindex')).toBe('-1');
    }

    button(root, 'Options').dispatch('click');
    expect([players.hidden, options.hidden, footer.hidden]).toEqual([true, false, false]);
    expect(root.ownerDocument.activeElement).toBe(options.children[0]);
    button(options, 'Back').dispatch('click');
    expect(root.ownerDocument.activeElement).toBe(players.children[0]);
    expect([players.hidden, options.hidden, footer.hidden]).toEqual([false, true, false]);
    shell.show('players', 'Rider');
    expect(banner.textContent).toBe('Rider wins the match!');
    expect(root.ownerDocument.activeElement).toBe(players.children[0]);
    expect(banner.parent?.hidden).toBe(false);
    expect(button(root, 'Last match statistics').parent).toBe(banner.parent);
    button(root, 'Options').dispatch('click');
    expect(banner.textContent).toBe('Rider wins the match!');
    start.dispatch('click');
    expect(onStart).toHaveBeenCalledOnce();
    expect(banner.textContent).toBe('');
    expect(banner.parent?.hidden).toBe(true);
  });

  it('mounts bindings on cards and cancels capture on back or step changes', () => {
    const root = setupRoot();
    const source = new EventTarget();
    const section = createBindingsSection(source);
    const shell = createMenuShell(asRoot(root), {
      storage: storage(), onStart: vi.fn(), sections: [section],
    });
    const players = labeled(root, 'Players');
    expect(root.find((item) => item.tag === 'button' && item.textContent === 'Controls')).toBeUndefined();
    expect(labeled(root, 'Options').children.filter((child) => child.tag === 'details')
      .map((panel) => panel.children[0].textContent)).toEqual(['Gameplay', 'Display']);
    labeled(players, 'Define player 1 keys').dispatch('click');
    expect(section.capturing).toBe(true);
    button(root, 'Options').dispatch('click');
    expect(section.capturing).toBe(false);
    const key = Object.assign(new Event('keydown', { cancelable: true }), { code: 'KeyQ', repeat: false });
    expect(source.dispatchEvent(key)).toBe(true);
    expect(shell.getSettings().slots[0].binding).toEqual(defaultSettings().slots[0].binding);
    expect(shell.back()).toBe(true);
    labeled(players, 'Define player 1 keys').dispatch('click');
    expect(source.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), {
      code: 'KeyW', repeat: false,
    }))).toBe(false);
    expect(section.capturing).toBe(true);
    button(root, 'Options').dispatch('click');
    expect(section.capturing).toBe(false);
    expect(source.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), {
      code: 'KeyE', repeat: false,
    }))).toBe(true);
    expect(shell.getSettings().slots[0].binding).toEqual({ kind: 'key', left: 'KeyW', right: 'KeyD' });
  });

  it('creates decorative awake and asleep art from layered spans', () => {
    const doc = new DocumentStub();
    const art = createWormArt(doc as unknown as Document) as unknown as ElementStub;
    expect(art.tag).toBe('span');
    expect(art.className).toBe('worm-art');
    expect(art.attributes.get('aria-hidden')).toBe('true');
    expect(art.children.map((scene) => [scene.tag, scene.className])).toEqual([
      ['span', 'worm-art__awake'], ['span', 'worm-art__asleep'],
    ]);
    const [awake, asleep] = art.children;
    expect(awake.children.map((layer) => [layer.tag, layer.className])).toEqual([
      ['span', 'worm-art__ground'], ['span', 'worm-art__figure'],
    ]);
    expect(asleep.children.map((layer) => [layer.tag, layer.className])).toEqual([
      ['span', 'worm-art__ground'],
      ...[1, 2, 3].map((number) => ['span', `worm-art__figure worm-art__z worm-art__z--${number}`]),
    ]);
    for (const figure of [awake.children[1], ...asleep.children.slice(1)]) {
      expect(figure.children.map((layer) => [layer.tag, layer.className])).toEqual([
        ['span', 'worm-art__fill'], ['span', 'worm-art__ink'],
      ]);
    }
  });

  it('mounts player cards and reads exact colors into each card and swatch', () => {
    const root = setupRoot();
    const section = createPlayersSection();
    section.mount(asRoot(root));
    const defaults = defaultSettings();
    const settings = {
      ...defaults,
      slots: defaults.slots.map((slot, index) => index === 0 ? { ...slot, color: '#123456' } : slot),
    };
    section.read(settings);
    const grid = root.find((item) => item.className === 'menu-players')!;
    expect(grid.children).toHaveLength(6);
    for (let index = 1; index <= 6; index++) {
      const active = labeled(root, `Activate player ${index}`);
      const card = playerCard(root, index);
      expect(active.type).toBe('checkbox');
      expect(active.parent?.tag).toBe('label');
      expect(active.parent?.children.map((child) => child.className)).toEqual([
        '', 'worm-art', 'menu-player__caption',
      ]);
      expect(active.parent?.children[2].textContent).toBe(`Player ${index}`);
      expect(labeled(root, `Player ${index} name`).parent?.className).toBe('menu-player__fields');
      expect(labeled(root, `Player ${index} color`).type).toBe('range');
      expect(labeled(root, `Player ${index} color`).className).toBe('menu-wrap');
      expect(card.style.color).toBe(settings.slots[index - 1].color);
      expect(labeled(root, `Player ${index} color swatch`).style.backgroundColor)
        .toBe(settings.slots[index - 1].color);
    }
    expect(section.write(settings).slots.map(({ color }) => color)).toEqual(settings.slots.map(({ color }) => color));
  });

  it('builds a match from all six slots and gameplay defaults, without display settings', () => {
    const settings = defaultSettings();
    expect(settings.slots).toHaveLength(6);
    expect(settings.slots.map((slot) => slot.color)).toEqual([...PLAYER_COLORS]);
    expect(settings.slots.map((slot) => slot.active)).toEqual([true, true, false, false, false, false]);
    const changed: Settings = {
      ...settings,
      slots: settings.slots.map((slot, index) => index === 5
        ? { ...slot, active: true, name: 'Six' }
        : slot),
      options: {
        startMode: 'aim-random', aimDurationTicks: 5 * TICK_RATE,
        speedPercent: 75, gapSizePercent: 300, gapFrequencyPercent: 800,
        arenaMode: 'wrap-around', obstacles: true,
        bonuses: { ...settings.options.bonuses, enabled: false, kinds: ['fast'] },
      },
      look: 'oldschool',
      glow: 'off',
      performance: 'low',
      sound: false,
    };
    const config = buildMatchConfig(changed);
    expect(config).toEqual({
      arenaMode: 'wrap-around', arenaWidth: ARENA_WIDTH, arenaHeight: ARENA_HEIGHT,
      obstacles: true, bonuses: { enabled: false, kinds: [] },
      startMode: 'aim-random', aimDurationTicks: 300, speedPercent: 75, gapSizePercent: 300,
      gapFrequencyPercent: 800, slots: changed.slots,
    });
    expect(config.slots[5].binding).toEqual(settings.slots[5].binding);
    expect(config).not.toHaveProperty('look');
    expect(config).not.toHaveProperty('glow');
    expect(config).not.toHaveProperty('performance');
    expect(config).not.toHaveProperty('sound');
    expect(buildMatchConfig({
      ...changed, options: { ...changed.options,
        bonuses: { ...changed.options.bonuses, enabled: true, kinds: ['fast', 'slow'] } },
    }).bonuses).toEqual({ ...changed.options.bonuses, enabled: true, kinds: ['fast', 'slow'] });
    expect(JSON.stringify(config)).not.toContain('oldschool');
    expect(buildMatchConfig({ ...changed, options: { ...changed.options, startMode: 'random' } }).startMode)
      .toBe('random');
  });

  it('rejects fewer than two active slots, blank names and invalid aim duration', () => {
    const settings = defaultSettings();
    expect(() => buildMatchConfig({
      ...settings, slots: settings.slots.map((slot, index) => ({ ...slot, active: index === 0 })),
    })).toThrow(/at least two/i);
    expect(() => buildMatchConfig({
      ...settings, slots: settings.slots.map((slot, index) => index === 0 ? { ...slot, name: '  ' } : slot),
    })).toThrow(/name/i);
    expect(() => buildMatchConfig({
      ...settings, options: { ...settings.options, startMode: 'aim', aimDurationTicks: MAX_AIM_DURATION_TICKS + 1 },
    })).toThrow(/duration/i);
  });

  it('accepts all start modes and bounds, and rejects invalid gameplay values', () => {
    const settings = defaultSettings();
    for (const startMode of ['toward-center', 'random', 'aim', 'aim-random'] as const) {
      for (const aimDurationTicks of [MIN_AIM_DURATION_TICKS, MAX_AIM_DURATION_TICKS]) {
        expect(buildMatchConfig({ ...settings, options: { ...settings.options, startMode, aimDurationTicks } }))
          .toMatchObject({ startMode, aimDurationTicks, speedPercent: 100, gapSizePercent: 200, gapFrequencyPercent: 250 });
      }
    }
    for (const aimDurationTicks of [MIN_AIM_DURATION_TICKS - 1, MAX_AIM_DURATION_TICKS + 1, 60.5, NaN]) {
      expect(() => buildMatchConfig({ ...settings, options: { ...settings.options, aimDurationTicks } })).toThrow();
    }
    for (const { key, min, max } of GAMEPLAY_SLIDERS) {
      for (const value of [min, max]) {
        expect(buildMatchConfig({ ...settings, options: { ...settings.options, [key]: value } })[key]).toBe(value);
      }
      for (const value of [min - 1, max + 1, min + 0.5, NaN]) {
        expect(() => buildMatchConfig({ ...settings, options: { ...settings.options, [key]: value } })).toThrow();
      }
    }
    expect(() => buildMatchConfig({
      ...settings, options: { ...settings.options, startMode: 'bad' as Settings['options']['startMode'] },
    })).toThrow();
  });

  it('shows the Gameplay group, bounds, defaults and live slider readouts', () => {
    const root = setupRoot();
    const section = createOptionsSection();
    section.mount(asRoot(root));
    section.read(defaultSettings());
    const gameplay = root.find((item) => item.tag === 'fieldset'
      && item.children.some((child) => child.tag === 'legend' && child.textContent === 'Gameplay'));
    expect(gameplay).toBeDefined();
    expect(labeled(gameplay!, 'Starting direction').children.map(({ value, textContent }) => [value, textContent]))
      .toEqual([
        ['toward-center', 'Toward center'], ['random', 'Random'],
        ['aim', 'Aim from center'], ['aim-random', 'Aim from random'],
      ]);
    const duration = labeled(gameplay!, 'Aim duration (seconds)');
    expect(duration.textContent).toBe('3 seconds');
    expect(Object.fromEntries(duration.attributes)).toMatchObject({
      role: 'spinbutton', tabindex: '0', 'aria-valuemin': '1', 'aria-valuemax': '5',
      'aria-valuenow': '3', 'aria-valuetext': '3 seconds',
    });
    for (const { key, min, max } of GAMEPLAY_SLIDERS) {
      const label = t(key);
      const slider = labeled(gameplay!, label);
      const output = labeled(gameplay!, `${label} value`);
      const value = { speedPercent: 100, gapSizePercent: 200, gapFrequencyPercent: 250 }[key];
      expect(slider).toMatchObject({ type: 'range', min: String(min), max: String(max), step: '1', value: String(value) });
      expect(output.textContent).toBe(`${value} %`);
      slider.value = String(max);
      slider.dispatch('input');
      expect(output.textContent).toBe(`${max} %`);
    }
  });

  it('steps off-grid durations in either direction and clamps without saving at bounds', () => {
    const root = setupRoot();
    const store = storage();
    const settings = defaultSettings();
    settings.options.aimDurationTicks = 100;
    saveSettings(settings, store);
    const shell = createMenuShell(asRoot(root), { storage: store, onStart: vi.fn() });
    button(root, 'Options').click();
    const value = labeled(root, 'Aim duration (seconds)');
    const down = labeled(root, 'Decrease aim duration');
    const up = labeled(root, 'Increase aim duration');
    position(value.parent!.parent!, 0, 40, 500);
    expect(value.textContent).toBe('1.67 seconds');
    value.focus();
    expect(key(shell, 'ArrowLeft')).toBe(true);
    expect(loadSettings(store).options.aimDurationTicks).toBe(90);
    expect(value.getAttribute('aria-valuenow')).toBe('1.5');
    expect(value.getAttribute('aria-valuetext')).toBe('1.5 seconds');
    up.click();
    expect(loadSettings(store).options.aimDurationTicks).toBe(120);

    const otherRoot = setupRoot();
    saveSettings(settings, store);
    createMenuShell(asRoot(otherRoot), { storage: store, onStart: vi.fn() });
    labeled(otherRoot, 'Increase aim duration').click();
    expect(loadSettings(store).options.aimDurationTicks).toBe(120);

    down.click();
    down.click();
    expect(value.textContent).toBe('1 second');
    expect(down.disabled).toBe(true);
    const save = vi.spyOn(store, 'setItem');
    key(shell, 'ArrowLeft');
    down.click();
    expect(save).not.toHaveBeenCalled();
    for (let i = 0; i < 8; i++) up.click();
    expect(value.textContent).toBe('5 seconds');
    expect(value.getAttribute('aria-valuenow')).toBe('5');
    expect(up.disabled).toBe(true);
    save.mockClear();
    key(shell, 'ArrowRight');
    up.click();
    expect(save).not.toHaveBeenCalled();
    shell.setReadOnly(true);
    expect(down.disabled).toBe(true);
    shell.setReadOnly(false);
    expect(down.disabled).toBe(false);
    expect(up.disabled).toBe(true);
    expect(value.getAttribute('tabindex')).toBe('0');
    expect(value.getAttribute('aria-disabled')).toBe('false');
  });

  it('mounts editable six slots and options, validates start, and preserves look through storage', () => {
    const root = setupRoot();
    const store = storage();
    saveSettings(defaultSettings(), store);
    const onStart = vi.fn();
    const onSettingsChange = vi.fn();
    const shell = createMenuShell(asRoot(root), { storage: store, onStart, onSettingsChange });
    for (let index = 1; index <= 6; index++) {
      expect(labeled(root, `Player ${index} name`).value).toBe(`Player ${index}`);
      expect(labeled(root, `Player ${index} color`)).toMatchObject({
        type: 'range', min: '0', max: '359', step: '1', value: String(PLAYER_HUES[index - 1]),
      });
      expect(labeled(root, `Player ${index} color swatch`).style.backgroundColor).toBe(PLAYER_COLORS[index - 1]);
    }
    const active = labeled(root, 'Activate player 2');
    active.checked = false;
    active.dispatch('change');
    const button = root.find((element) => element.tag === 'button' && element.textContent === 'Start match')!;
    expect(button.disabled).toBe(true);
    const status = root.find((element) => element.id === button.attributes.get('aria-describedby'))!;
    expect(status.textContent).toMatch(/at least two/i);
    button.dispatch('click');
    expect(onStart).not.toHaveBeenCalled();
    active.checked = true;
    active.dispatch('change');
    const name = labeled(root, 'Player 6 name');
    name.value = 'Rider';
    name.dispatch('input');
    const player6 = labeled(root, 'Activate player 6');
    player6.checked = true;
    player6.dispatch('change');
    const color = labeled(root, 'Player 6 color');
    color.value = '58';
    color.dispatch('input');
    const pickedColor = hueColor(Number(color.value));
    expect(labeled(root, 'Player 6 color swatch').style.backgroundColor).toBe(pickedColor);
    expect(playerCard(root, 6).style.color).toBe(pickedColor);
    const mode = labeled(root, 'Starting direction');
    mode.value = 'aim';
    mode.dispatch('change');
    labeled(root, 'Increase aim duration').click();
    labeled(root, 'Decrease aim duration').click();
    const arena = labeled(root, 'Arena mode');
    expect(arena.value).toBe('wrap-around');
    arena.value = 'walls';
    arena.dispatch('change');
    const obstacles = labeled(root, 'Obstacles');
    expect(obstacles.checked).toBe(false);
    obstacles.checked = true;
    obstacles.dispatch('change');
    for (const { key, min } of GAMEPLAY_SLIDERS) {
      const label = t(key);
      const slider = labeled(root, label);
      slider.value = String(min);
      slider.dispatch('input');
    }
    const look = labeled(root, 'Look');
    const glow = labeled(root, 'Glow intensity');
    const performance = labeled(root, 'Performance');
    expect(glow.children.map((option) => option.value)).toEqual(['off', 'low', 'high']);
    expect(performance.children.map((option) => option.value)).toEqual(['low', 'medium', 'high']);
    expect(glow.disabled).toBe(false);
    glow.value = 'off';
    glow.dispatch('change');
    look.value = 'oldschool';
    look.dispatch('change');
    expect(glow.disabled).toBe(true);
    performance.value = 'low';
    performance.dispatch('change');
    button.dispatch('click');
    expect(onStart).toHaveBeenCalledOnce();
    expect(onStart.mock.calls[0][0]).toMatchObject({
      startMode: 'aim', aimDurationTicks: 180,
      arenaMode: 'walls', obstacles: true,
      speedPercent: 75, gapSizePercent: 60, gapFrequencyPercent: 50,
      slots: expect.arrayContaining([expect.objectContaining({ active: true, name: 'Rider', color: pickedColor })]),
    });
    expect(onStart.mock.calls[0][0]).not.toHaveProperty('look');
    expect(onStart.mock.calls[0][0]).not.toHaveProperty('glow');
    expect(onStart.mock.calls[0][0]).not.toHaveProperty('performance');
    expect(loadSettings(store)).toEqual(shell.getSettings());
    expect(loadSettings(store)).toMatchObject({
      look: 'oldschool', glow: 'off', performance: 'low', options: { arenaMode: 'walls', obstacles: true },
    });
    expect(onSettingsChange).toHaveBeenLastCalledWith(shell.getSettings());
    const reloadedRoot = setupRoot();
    createMenuShell(asRoot(reloadedRoot), { storage: store, onStart });
    expect(labeled(reloadedRoot, 'Look').value).toBe('oldschool');
    expect(labeled(reloadedRoot, 'Glow intensity').value).toBe('off');
    expect(labeled(reloadedRoot, 'Glow intensity').disabled).toBe(true);
    expect(labeled(reloadedRoot, 'Performance').value).toBe('low');
    for (const { key, min } of GAMEPLAY_SLIDERS) {
      const label = t(key);
      expect(labeled(reloadedRoot, label).value).toBe(String(min));
      expect(labeled(reloadedRoot, `${label} value`).textContent).toBe(`${min} %`);
    }
    expect(labeled(reloadedRoot, 'Arena mode').value).toBe('walls');
    expect(labeled(reloadedRoot, 'Obstacles').checked).toBe(true);
    shell.dispose();
    expect(root.children).toHaveLength(0);
  });

  it('snaps picks and activation away from active hues and rejects too-close active colors', () => {
    const root = setupRoot();
    const shell = createMenuShell(asRoot(root), { storage: storage(), onStart: vi.fn() });
    const player1 = labeled(root, 'Player 1 color');
    const player2 = labeled(root, 'Player 2 color');
    player2.value = '355';
    player2.dispatch('input');
    expect(hueDistance(Number(player1.value), Number(player2.value))).toBeGreaterThanOrEqual(30);
    expect(labeled(root, 'Player 2 color swatch').style.backgroundColor).toBe(hueColor(Number(player2.value)));
    expect(() => buildMatchConfig(shell.getSettings())).not.toThrow();

    const player3 = labeled(root, 'Player 3 color');
    player3.value = '200';
    player3.dispatch('input');
    player1.value = player3.value;
    player1.dispatch('input');
    labeled(root, 'Activate player 3').checked = true;
    labeled(root, 'Activate player 3').dispatch('change');
    const settings = shell.getSettings();
    expect(hueDistance(colorHue(settings.slots[0].color), colorHue(settings.slots[2].color))).toBeGreaterThanOrEqual(30);
    expect(() => buildMatchConfig(settings)).not.toThrow();
    const tooClose = {
      ...settings,
      slots: settings.slots.map((slot, index) => index === 0 ? { ...slot, color: hueColor(359) }
        : index === 1 ? { ...slot, color: hueColor(0) } : slot),
    };
    expect(() => buildMatchConfig(tooClose)).toThrow(/30 degrees/i);
    expect(() => buildMatchConfig({
      ...tooClose, slots: tooClose.slots.map((slot, index) => index === 1 ? { ...slot, active: false } : slot),
    })).not.toThrow();
  });

  it('jumps over taken hues for keys and follows raw drag direction until release', () => {
    const root = setupRoot();
    const store = storage();
    const settings = defaultSettings();
    saveSettings({
      ...settings,
      slots: settings.slots.map((slot, index) => index === 0 ? { ...slot, color: hueColor(150) } : slot),
    }, store);
    const shell = createMenuShell(asRoot(root), { storage: store, onStart: vi.fn() });
    shell.show('players');
    const color = labeled(root, 'Player 1 color');
    position(color.parent!, 0, 0);
    color.focus();
    expect(key(shell, 'ArrowRight')).toBe(true);
    expect(color.value).toBe('210');
    expect(loadSettings(store).slots[0].color).toBe(hueColor(210));
    expect(key(shell, 'ArrowLeft')).toBe(true);
    expect(color.value).toBe('150');
    expect(loadSettings(store).slots[0].color).toBe(hueColor(150));

    color.dispatch('pointerdown');
    for (const [raw, shown] of [[151, 210], [151, 210], [152, 210], [171, 210], [170, 150]]) {
      color.value = String(raw);
      color.dispatch('input');
      expect(color.value).toBe(String(shown));
    }
    color.dispatch('pointerup');
    for (const raw of [160, 158]) {
      color.value = String(raw);
      color.dispatch('input');
    }
    expect(color.value).toBe('150');
    color.dispatch('pointerup');
    key(shell, 'ArrowRight');
    expect(color.value).toBe('210');
    expect(loadSettings(store).slots[0].color).toBe(hueColor(210));

    button(root, 'Reset colors').click();
    expect(color.value).toBe('0');
    key(shell, 'ArrowRight');
    expect(color.value).toBe('1');
    expect(loadSettings(store).slots[0].color).toBe(hueColor(1));
  });

  it('wraps hue key and pad edits but clamps gameplay ranges', () => {
    const root = setupRoot();
    const store = storage();
    const shell = createMenuShell(asRoot(root), { storage: store, onStart: vi.fn() });
    shell.show('players');
    const color = labeled(root, 'Player 1 color');
    position(color.parent!, 0, 0);
    color.focus();
    expect(key(shell, 'ArrowLeft')).toBe(true);
    expect(color.value).toBe('359');
    expect(loadSettings(store).slots[0].color).toBe(hueColor(359));
    expect(key(shell, 'ArrowRight')).toBe(true);
    expect(color.value).toBe('0');
    key(shell, 'ArrowLeft');
    shell.navigate('right');
    expect(color.value).toBe('17');
    expect(loadSettings(store).slots[0].color).toBe(hueColor(17));

    button(root, 'Options').click();
    const speed = labeled(root, 'Worm speed');
    position(speed.parent!, 0, 0);
    speed.value = speed.max;
    speed.dispatch('change');
    speed.focus();
    expect(key(shell, 'ArrowRight')).toBe(true);
    expect(speed.value).toBe(speed.max);
    shell.navigate('right');
    expect(speed.value).toBe(speed.max);
    expect(loadSettings(store).options.speedPercent).toBe(Number(speed.max));
  });

  it('resets active colors, persists them, and disables reset when locked or empty', () => {
    const root = setupRoot();
    const store = storage();
    const onSettingsChange = vi.fn();
    const shell = createMenuShell(asRoot(root), { storage: store, onStart: vi.fn(), onSettingsChange });
    const reset = root.find((element) => element.tag === 'button' && element.textContent === 'Reset colors')!;
    expect(reset).toMatchObject({ type: 'button', disabled: false });
    const player1 = labeled(root, 'Player 1 color');
    const player3 = labeled(root, 'Player 3 color');
    player1.value = '10';
    player1.dispatch('input');
    player3.value = '77';
    player3.dispatch('input');
    reset.dispatch('click');
    expect(player1.value).toBe('0');
    expect(labeled(root, 'Player 2 color').value).toBe('180');
    expect(player3.value).toBe('77');
    expect(labeled(root, 'Player 1 color swatch').style.backgroundColor).toBe(hueColor(0));
    expect(playerCard(root, 1).style.color).toBe(hueColor(0));
    expect(playerCard(root, 3).style.color).toBe(hueColor(77));
    expect(loadSettings(store)).toEqual(shell.getSettings());
    expect(onSettingsChange).toHaveBeenLastCalledWith(shell.getSettings());

    for (let index = 1; index <= 6; index++) {
      const active = labeled(root, `Activate player ${index}`);
      active.checked = true;
      active.dispatch('change');
    }
    reset.dispatch('click');
    for (let index = 1; index <= 6; index++) {
      expect(labeled(root, `Player ${index} color`).value).toBe(String(PLAYER_HUES[index - 1]));
      expect(labeled(root, `Player ${index} color swatch`).style.backgroundColor).toBe(PLAYER_COLORS[index - 1]);
      expect(playerCard(root, index).style.color).toBe(PLAYER_COLORS[index - 1]);
    }
    expect(loadSettings(store).slots.map(({ color }) => color)).toEqual(PLAYER_COLORS);
    shell.setReadOnly(true);
    for (let index = 1; index <= 6; index++) {
      expect(labeled(root, `Activate player ${index}`).disabled).toBe(true);
    }
    expect(reset.disabled).toBe(true);
    const calls = onSettingsChange.mock.calls.length;
    reset.dispatch('click');
    expect(onSettingsChange).toHaveBeenCalledTimes(calls);
    shell.setReadOnly(false);
    for (let index = 1; index <= 6; index++) {
      expect(labeled(root, `Activate player ${index}`).disabled).toBe(false);
    }
    expect(reset.disabled).toBe(false);
    for (let index = 1; index <= 6; index++) {
      const active = labeled(root, `Activate player ${index}`);
      active.checked = false;
      active.dispatch('change');
    }
    expect(reset.disabled).toBe(true);
    reset.dispatch('click');
    expect(reset.disabled).toBe(true);
    const active = labeled(root, 'Activate player 3');
    active.checked = true;
    active.dispatch('change');
    expect(reset.disabled).toBe(false);
  });

  it('locks player and match controls, but allows Display to change and persist', () => {
    const root = setupRoot();
    const store = storage();
    const onStart = vi.fn();
    const shell = createMenuShell(asRoot(root), { storage: store, onStart });
    shell.setReadOnly(true);
    for (const label of ['Activate player 1', 'Player 1 name', 'Player 1 color',
      'Starting direction', 'Arena mode', 'Obstacles', ...GAMEPLAY_SLIDERS.map(({ key }) => t(key))]) {
      expect(labeled(root, label).disabled).toBe(true);
    }
    expect(labeled(root, 'Decrease aim duration').disabled).toBe(true);
    expect(labeled(root, 'Increase aim duration').disabled).toBe(true);
    expect(labeled(root, 'Aim duration (seconds)').getAttribute('aria-disabled')).toBe('true');
    expect(labeled(root, 'Aim duration (seconds)').getAttribute('tabindex')).toBe('-1');
    const look = labeled(root, 'Look');
    const glow = labeled(root, 'Glow intensity');
    const performance = labeled(root, 'Performance');
    expect(look.disabled).toBe(false);
    expect(glow.disabled).toBe(false);
    expect(performance.disabled).toBe(false);
    glow.value = 'low';
    glow.dispatch('change');
    look.value = 'oldschool';
    look.dispatch('change');
    expect(glow.disabled).toBe(true);
    performance.value = 'medium';
    performance.dispatch('change');
    expect(loadSettings(store)).toMatchObject({
      look: 'oldschool', glow: 'low', performance: 'medium', options: defaultSettings().options,
    });
    look.value = 'neon';
    look.dispatch('change');
    expect(glow.disabled).toBe(false);
    glow.value = 'high';
    glow.dispatch('change');
    expect(loadSettings(store).glow).toBe('high');
    const button = root.find((element) => element.tag === 'button' && element.textContent === 'Start match')!;
    expect(button.disabled).toBe(true);
    button.dispatch('click');
    expect(onStart).not.toHaveBeenCalled();
    shell.setReadOnly(false);
    expect(button.disabled).toBe(false);
    expect(labeled(root, 'Player 1 name').disabled).toBe(false);
    for (const { key } of GAMEPLAY_SLIDERS) expect(labeled(root, t(key)).disabled).toBe(false);
  });

  it('lets separate sections lock without losing settings owned by other sections', () => {
    const root = setupRoot();
    const players = createPlayersSection();
    const options = createOptionsSection();
    players.mount(asRoot(root));
    options.mount(asRoot(root));
    const settings = defaultSettings();
    players.read(settings);
    options.read(settings);
    players.setReadOnly(true);
    options.setReadOnly(true);
    labeled(root, 'Player 1 name').value = 'ignored';
    labeled(root, 'Starting direction').value = 'random';
    labeled(root, 'Arena mode').value = 'wrap-around';
    labeled(root, 'Obstacles').checked = true;
    for (const { key, max } of GAMEPLAY_SLIDERS) labeled(root, t(key)).value = String(max);
    labeled(root, 'Look').value = 'oldschool';
    const updated = options.write(players.write(settings));
    expect(updated.slots).toEqual(settings.slots);
    expect(updated.options).toEqual(settings.options);
    expect(updated.look).toBe('oldschool');
  });

  it('saves completed keyboard and gamepad captures through the shell change listener', () => {
    let callback: FrameRequestCallback | undefined;
    let captured: CapturedGamepadControl | undefined;
    vi.stubGlobal('requestAnimationFrame', (next: FrameRequestCallback) => { callback = next; return 1; });
    vi.stubGlobal('cancelAnimationFrame', () => { callback = undefined; });
    try {
      const source = new EventTarget();
      const section = createBindingsSection(source, { captureNextControl: () => () => captured });
      const root = setupRoot();
      const store = storage();
      const onSettingsChange = vi.fn();
      const shell = createMenuShell(asRoot(root), {
        storage: store, onStart: vi.fn(), onSettingsChange, sections: [section],
      });
      labeled(root, 'Player 1 left').dispatch('click');
      source.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), {
        code: 'KeyQ', repeat: false,
      }));
      expect(loadSettings(store).slots[0].binding).toEqual({ kind: 'key', left: 'KeyQ', right: 'KeyD' });
      expect(onSettingsChange).toHaveBeenCalledOnce();

      labeled(root, 'Player 1 left').dispatch('click');
      captured = { gamepadIndex: 2, control: { kind: 'button', index: 4 } };
      callback?.(0);
      expect(onSettingsChange).toHaveBeenCalledOnce();
      expect(loadSettings(store).slots[0].binding).toEqual({ kind: 'key', left: 'KeyQ', right: 'KeyD' });
      captured = undefined;
      labeled(root, 'Player 1 right').dispatch('click');
      captured = { gamepadIndex: 2, control: { kind: 'axis', index: 1, direction: -1 } };
      callback?.(0);
      expect(onSettingsChange).toHaveBeenCalledTimes(2);
      expect(loadSettings(store).slots[0].binding).toEqual({
        kind: 'gamepad', gamepadIndex: 2,
        left: { kind: 'button', index: 4 }, right: { kind: 'axis', index: 1, direction: -1 },
      });
      expect(shell.getSettings()).toEqual(loadSettings(store));
      shell.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('supports registered sections and forwards read-only state', () => {
    const root = setupRoot();
    const section: MenuSection = {
      mount: vi.fn(), read: vi.fn(), write: vi.fn((settings) => settings), setReadOnly: vi.fn(),
    };
    const shell = createMenuShell(asRoot(root), { storage: storage(), onStart: vi.fn(), sections: [section] });
    expect(section.mount).toHaveBeenCalledOnce();
    expect(section.read).toHaveBeenCalledWith(defaultSettings());
    shell.setReadOnly(true);
    expect(section.setReadOnly).toHaveBeenCalledWith(true);
    labeled(root, 'Look').dispatch('change');
    expect(section.write).toHaveBeenCalled();
  });

  it('declares only root glow overrides and routes every menu shadow through them', () => {
    const css = readFileSync(new URL('../../src/ui/menu/menu.css', import.meta.url), 'utf8');
    const wormCss = readFileSync(new URL('../../src/ui/menu/worm.css', import.meta.url), 'utf8');
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    const declarations = rules.filter(([, , body]) => /--menu-glow\s*:/.test(body));
    expect(declarations.map(([, selector]) => selector.trim())).toEqual([
      ':root', ':root[data-look="oldschool"]',
    ]);
    expect(declarations[0][2]).toMatch(/--menu-glow:\s*[^;]*currentColor/);
    expect(declarations[1][2]).toMatch(/--menu-glow:\s*none\s*;/);
    expect(wormCss).not.toMatch(/--menu-glow\s*:/);
    const shadows = [...`${css}\n${wormCss}`.matchAll(/(?:text|box)-shadow:\s*([^;]+);/g)];
    expect(shadows.length).toBeGreaterThan(0);
    expect(shadows.every(([, value]) => value.trim() === 'var(--menu-glow)')).toBe(true);
    expect(wormCss).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?animation:\s*none\s*;/);
    expect(wormCss).toMatch(/input:checked\s*~\s*\.worm-art\s+\.worm-art__awake/);
    expect(wormCss).toMatch(/input:checked\s*~\s*\.worm-art\s+\.worm-art__asleep/);
  });

  it('stagger-animates the sleeping Zs and stops them under reduced motion', () => {
    const css = readFileSync(new URL('../../src/ui/menu/worm.css', import.meta.url), 'utf8');
    const [motionCss, reducedMotionCss] = css.split(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{/);
    const delays = [1, 2, 3].map((number) => {
      const rule = motionCss.match(new RegExp(`\\.worm-art__z--${number}\\s*\\{([^}]*)\\}`));
      return rule?.[1].match(/--worm-z-delay:\s*([^;]+);/)?.[1].trim();
    });
    expect(delays).toEqual(['0s', '-1.1s', '-2.2s']);
    expect(motionCss).toMatch(/\.worm-art__asleep\s+\.worm-art__z\s*\{\s*animation:\s*worm-wave\s+3\.3s\s+ease-in-out\s+var\(--worm-z-delay,\s*0s\)\s+infinite\s*;/);
    expect(reducedMotionCss).toMatch(/^\s*\.worm-art__awake\s+\.worm-art__figure,\s*\.worm-art__asleep\s+\.worm-art__z\s*\{\s*animation:\s*none\s*;/);
  });
});
