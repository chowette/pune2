import {
  ARENA_HEIGHT, ARENA_WIDTH, DEFAULT_GAMEPLAY_PERCENT, MAX_AIM_DURATION_TICKS, MAX_LOCAL_PLAYERS, MAX_WORMS,
  MIN_AIM_DURATION_TICKS, MIN_PLAYERS,
} from '../../sim/constants';
import type { MenuAction } from '../../input/gamepad';
import { errorText, getLanguage, onLanguageChange, setLanguage, t, TextError } from '../../i18n';
import type { Language } from '../../i18n';
import { en } from '../../i18n/en';
import type { MatchConfig } from '../../sim/types';
import { colorHue, hueDistance, MIN_HUE_DISTANCE } from '../hue';
import { BONUS_OPTIONS, defaultSettings, GAMEPLAY_SLIDERS, loadSettings, saveSettings, validBonusValue, validGameplayValue } from '../settings';
import type { MenuCue, MenuSection, Settings } from '../types';
import type { Layout } from '../touch/layout';
import { pickNext } from './navigation';
import type { Direction, SpatialCandidate } from './navigation';
import { createOptionsSection } from './options';
import { createPlayersSection } from './players';
import type { AssignedColor } from './players';
import './menu.css';

/** Keep all six slot indices and exclude local display preferences from simulation data. */
export function buildMatchConfig(settings: Settings, mode: 'local' | 'online' | 'online-lobby' = 'local'): MatchConfig {
  return makeMatchConfig(settings, mode === 'online-lobby' ? 0 : mode === 'online' ? 1 : MIN_PLAYERS);
}

function makeMatchConfig(settings: Settings, minimumLocal: number): MatchConfig {
  if (settings.slots.length !== MAX_LOCAL_PLAYERS
    || settings.slots.filter((slot) => slot.active).length < minimumLocal) {
    throw new TextError(minimumLocal === 1 ? 'activateOne' : 'activateTwo');
  }
  if (settings.slots.some((slot) => slot.active && (
    !slot.name.trim() || !/^#[0-9a-f]{6}$/i.test(slot.color)
  ))) {
    throw new TextError('playerNameColor');
  }
  const hues = settings.slots.filter((slot) => slot.active).map((slot) => colorHue(slot.color));
  if (hues.some((hue, index) => hues.slice(index + 1)
    .some((other) => hueDistance(hue, other) < MIN_HUE_DISTANCE))) {
    throw new TextError('playerColorsApart');
  }
  const { startMode, aimDurationTicks, arenaMode, obstacles, speedPercent, gapSizePercent, gapFrequencyPercent } = settings.options;
  if (!['toward-center', 'random', 'aim', 'aim-random'].includes(startMode)
    || !validGameplayValue(aimDurationTicks, MIN_AIM_DURATION_TICKS, MAX_AIM_DURATION_TICKS)) {
    throw new TextError('startingDirectionError');
  }
  for (const { key, min, max } of GAMEPLAY_SLIDERS) {
    if (!validGameplayValue(settings.options[key], min, max)) {
      throw new TextError('gameplayBounds', en[key], min, max);
    }
    for (const { key, min, max, step } of BONUS_OPTIONS) {
      if (!validBonusValue(settings.options.bonuses[key], min, max, step)) {
        throw new TextError('bonusBounds', en[key], min, max);
      }
    }
  }
  return {
    arenaMode,
    arenaWidth: ARENA_WIDTH,
    arenaHeight: ARENA_HEIGHT,
    obstacles,
    startMode,
    aimDurationTicks,
    speedPercent,
    gapSizePercent,
    gapFrequencyPercent,
    bonuses: settings.options.bonuses.enabled
      ? { ...settings.options.bonuses, kinds: [...settings.options.bonuses.kinds] }
      : { enabled: false, kinds: [] },
    slots: settings.slots.map((slot) => ({ ...slot })),
  };
}

export interface MenuShellOptions {
  onStart(config: MatchConfig): void;
  onLastMatchStatistics?(): void;
  onSettingsChange?(settings: Settings): void;
  /** Additional independent sections, for example key bindings. */
  sections?: MenuSection[];
  /** Room controls live in the players step, not the options Controls panel. */
  onlineSection?: MenuSection;
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  /** Sound cue for a keyboard or pad move, a value change, an activation or a step back. */
  onCue?(cue: MenuCue): void;
}

export interface MenuShell {
  show(step: MenuStep, result?: string): void;
  back(): boolean;
  handleKey(event: KeyboardEvent): boolean;
  navigate(action: MenuAction): void;
  clearPadInput(): void;
  setLastMatchStatisticsAvailable(available: boolean): void;
  /** Lock players and controls for a running match; Display stays editable. */
  setReadOnly(readOnly: boolean): void;
  /** Guests cannot edit host-owned match options or start, even in the lobby. */
  setGuestMode(guest: boolean): void;
  /** null selects local play; a number selects online play with that many remote players. */
  setOnlineMode(remotePlayerCount: number | null): void;
  /** Show guest roster colors without changing the saved local choices. */
  setAssignedColors(assignments: readonly (AssignedColor | undefined)[] | null): void;
  /** Show the host's Gameplay controls without changing the saved local choices. */
  setGuestGameplay(config: MatchConfig | null): void;
  setLayout(layout: Layout): Settings;
  getSettings(): Settings;
  dispose(): void;
}

type MenuStep = 'players' | 'options';
let nextMessageId = 0;

/** Mount the menu; changes are saved locally and reported to the integration layer. */
export function createMenuShell(root: HTMLElement, options: MenuShellOptions): MenuShell {
  const doc = root.ownerDocument;
  const panel = doc.createElement('section');
  panel.className = 'menu';
  panel.setAttribute('aria-label', 'Match setup');
  const title = doc.createElement('h1');
  title.textContent = 'Pune 2';
  const tagline = doc.createElement('p');
  tagline.textContent = 'Two keys. Still somehow your fault.';
  const banner = doc.createElement('p');
  banner.className = 'menu-result';
  banner.setAttribute('role', 'status');
  const sound = doc.createElement('button');
  sound.type = 'button';
  sound.className = 'menu-sound';
  sound.setAttribute('aria-label', 'Sound');
  const languageWrap = doc.createElement('div');
  languageWrap.className = 'menu-language';
  const languageButton = doc.createElement('button');
  languageButton.type = 'button';
  languageButton.className = 'menu-language__button';
  languageButton.setAttribute('aria-haspopup', 'menu');
  languageButton.setAttribute('aria-expanded', 'false');
  const languageList = doc.createElement('div');
  languageList.className = 'menu-language__list';
  languageList.id = `menu-language-${++nextMessageId}`;
  languageList.setAttribute('role', 'menu');
  languageButton.setAttribute('aria-controls', languageList.id);
  languageList.hidden = true;
  const languageItems = (['en', 'fr'] as const).map((lang) => {
    const item = doc.createElement('button');
    item.type = 'button';
    item.className = `menu-language__item flag-${lang}`;
    item.setAttribute('role', 'menuitemradio');
    item.setAttribute('lang', lang);
    item.textContent = lang === 'en' ? 'English' : 'Français';
    languageList.append(item);
    return item;
  });
  languageWrap.append(languageButton, languageList);
  const header = doc.createElement('header');
  header.append(title, tagline, sound, languageWrap);
  const resultLine = doc.createElement('div');
  resultLine.className = 'menu-result-line';
  resultLine.append(banner);

  function makeStep(label: string): { container: HTMLElement; heading: HTMLElement } {
    const container = doc.createElement('section');
    container.setAttribute('aria-label', label);
    const heading = doc.createElement('h2');
    heading.textContent = label;
    heading.setAttribute('tabindex', '-1');
    container.append(heading);
    return { container, heading };
  }
  const steps = {
    players: makeStep('Players'),
    options: makeStep('Options'),
  };
  steps.players.heading.className = 'menu-visually-hidden';
  let step: MenuStep = 'players';
  const trail: { from: HTMLElement; to: HTMLElement; direction: Direction }[] = [];
  let movingFocus = false;
  const extraSections = options.sections ?? [];
  const playersSection = createPlayersSection();
  const optionsSection = createOptionsSection();
  const sections = [playersSection, ...extraSections, ...(options.onlineSection ? [options.onlineSection] : []), optionsSection];
  let settings = loadSettings(options.storage);
  function localizeDefaults(): void {
    settings = { ...settings, slots: settings.slots.map((slot, index) => {
      const n = index + 1;
      return slot.name === `Player ${n}` || slot.name === `Joueur ${n}`
        ? { ...slot, name: t('defaultPlayer', n) } : slot;
    }) };
  }
  localizeDefaults();
  function updateSound(): void {
    sound.textContent = t('soundState', settings.sound);
    sound.setAttribute('aria-pressed', String(settings.sound));
  }
  updateSound();
  options.onlineSection?.mountInvite?.(steps.players.container);
  playersSection.mount(steps.players.container);
  options.onlineSection?.mount(steps.players.container);
  const cardSections = extraSections.filter((section) => section.mountCards && !section.panel);
  const controlSections = extraSections.filter((section) => !section.mountCards && !section.panel);
  const panelSections = extraSections.filter((section) => section.panel);
  const extraPanels: HTMLDetailsElement[] = [];
  let controlsSummary: HTMLElement | undefined;
  const panelSummaries: { summary: HTMLElement; section: MenuSection }[] = [];
  for (const section of cardSections) section.mountCards!(playersSection.keySlots, playersSection.keyNote);
  let controls: HTMLDetailsElement | undefined;
  if (controlSections.length) {
    controls = doc.createElement('details');
    controls.className = 'menu-panel';
    const summary = doc.createElement('summary');
    controlsSummary = summary;
    summary.textContent = 'Controls';
    controls.append(summary);
    for (const section of controlSections) section.mount(controls);
    steps.options.container.append(controls);
  }
  for (const section of panelSections) {
    const details = doc.createElement('details');
    details.className = 'menu-panel';
    const summary = doc.createElement('summary');
    summary.textContent = section.panel!;
    panelSummaries.push({ summary, section });
    details.append(summary);
    section.mount(details);
    details.open = false;
    extraPanels.push(details);
    steps.options.container.append(details);
  }
  optionsSection.mount(steps.options.container);
  sections.forEach((section) => section.read(settings));

  let winner: string | undefined;
  function show(next: MenuStep, result?: string): void {
    closeLanguage(false);
    trail.length = 0;
    if (result !== undefined) {
      winner = result || undefined;
      banner.textContent = winner ? t('matchWinner', winner) : '';
      updateResultLine();
    }
    if (next !== step) {
      extraSections.forEach((section) => section.read(settings));
      options.onlineSection?.read(settings);
    }
    step = next;
    for (const name of ['players', 'options'] as const) {
      steps[name].container.hidden = name !== step;
    }
    optionsButton.hidden = step === 'options';
    if (controlsButton) controlsButton.hidden = step === 'options';
    steps[step].heading.focus();
  }
  function cue(name: MenuCue): void {
    options.onCue?.(name);
  }
  function back(): boolean {
    if (!languageList.hidden) {
      closeLanguage(true);
      cue('back');
      return true;
    }
    if (step === 'players') return false;
    show('players');
    cue('back');
    return true;
  }
  function measuredBox(element: HTMLElement): HTMLElement {
    for (let parent = element.parentElement; parent && parent !== panel; parent = parent.parentElement) {
      if (parent.tagName === 'LABEL' || parent.className.split(/\s+/).includes('menu-field')) return parent;
    }
    return element;
  }
  function candidates(): SpatialCandidate<HTMLElement>[] {
    const result: SpatialCandidate<HTMLElement>[] = [];
    function walk(element: HTMLElement): void {
      if (element.hidden) return;
      if (element.className === 'menu-player__fields') {
        const toggle = element.parentElement?.children[0]?.children[0] as HTMLInputElement | undefined;
        if (!toggle?.checked) return;
      }
      const tag = element.tagName;
      if ((['BUTTON', 'INPUT', 'SELECT', 'SUMMARY'].includes(tag) || element.getAttribute('role') === 'spinbutton')
        && !(element as HTMLInputElement).disabled && element.getAttribute('aria-disabled') !== 'true'
        && element.getAttribute('tabindex') !== '-1') {
        const rect = measuredBox(element).getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) result.push({ element, rect });
      }
      for (const child of Array.from(element.children) as HTMLElement[]) {
        if (tag === 'DETAILS' && !(element as HTMLDetailsElement).open && child.tagName !== 'SUMMARY') continue;
        walk(child);
      }
    }
    if (!languageList.hidden) {
      walk(languageList);
      return result;
    }
    walk(header);
    walk(resultLine);
    walk(steps[step].container);
    walk(footer);
    return result;
  }
  function clearPadInput(): void {
    panel.removeAttribute('data-input');
  }
  function insideLanguage(target: EventTarget | null): boolean {
    for (let node = target as HTMLElement | null; node; node = node.parentElement) {
      if (node === languageWrap) return true;
    }
    return false;
  }
  function pointerDown(event: Event): void {
    if (!insideLanguage(event.target)) closeLanguage(false);
    trail.length = 0;
    clearPadInput();
  }
  function focusOut(event: FocusEvent): void {
    // WebKit may blur an item on press without focusing the pressed button.
    if (event.relatedTarget !== null && !insideLanguage(event.relatedTarget)) closeLanguage(false);
    if (!movingFocus) trail.length = 0;
  }
  function focusMove(element: HTMLElement): void {
    movingFocus = true;
    try {
      const height = footer.getBoundingClientRect().height;
      if (height > 0) panel.style.setProperty('--menu-footer-height', `${height}px`);
      element.focus();
      if (element !== start) measuredBox(element).scrollIntoView({ block: 'nearest' });
    } finally {
      movingFocus = false;
    }
  }
  function move(direction: Direction, pad: boolean): boolean {
    const active = doc.activeElement as HTMLElement | null;
    if (trail.length && trail[trail.length - 1].to !== active) trail.length = 0;
    const controls = candidates();
    const focused = controls.find(({ element }) => element === active);
    if (active === start && direction === 'down') return true;
    if (focused && (direction === 'left' || direction === 'right')) {
      if (active?.getAttribute('role') === 'spinbutton') {
        const className = direction === 'left' ? 'menu-stepper__down' : 'menu-stepper__up';
        const button = Array.from(active.parentElement?.children ?? [])
          .find((child) => (child as HTMLElement).className.split(/\s+/).includes(className)) as HTMLButtonElement | undefined;
        if (button && !button.disabled) button.click();
        return true;
      }
      if (!pad && active?.tagName === 'INPUT' && ['text', 'number'].includes((active as HTMLInputElement).type)) {
        return false;
      }
      if (active?.tagName === 'INPUT' && (active as HTMLInputElement).type === 'range') {
        const range = active as HTMLInputElement;
        const min = range.min === '' ? 0 : Number(range.min);
        const max = range.max === '' ? 100 : Number(range.max);
        const stepSize = Number(range.step) > 0 ? Number(range.step) : 1;
        const increment = pad ? Math.max(stepSize, Math.round((max - min) * 0.05 / stepSize) * stepSize) : stepSize;
        const value = Number(range.value) + (direction === 'right' ? increment : -increment);
        const rounded = min + Math.round((value - min) / stepSize) * stepSize;
        const span = max - min + stepSize;
        const next = range.className.split(/\s+/).includes('menu-wrap')
          ? min + (((rounded - min) % span) + span) % span
          : Math.max(min, Math.min(max, rounded));
        if (next !== Number(range.value)) {
          range.value = String(Number(next.toFixed(10)));
          dispatchEdit(range, true);
          cue(direction === 'right' ? 'up' : 'down');
        }
        return true;
      }
      if (active?.tagName === 'SELECT') {
        const select = active as HTMLSelectElement;
        const choices = Array.from(select.children) as HTMLOptionElement[];
        const index = choices.findIndex((choice) => choice.value === select.value);
        const delta = direction === 'right' ? 1 : -1;
        let next = index + delta;
        while (next >= 0 && next < choices.length && choices[next].disabled) next += delta;
        if (next >= 0 && next < choices.length && next !== index) {
          select.value = choices[next].value;
          dispatchEdit(select, pad);
          cue(direction === 'right' ? 'up' : 'down');
        }
        return true;
      }
    }
    const last = trail[trail.length - 1];
    const opposite: Record<Direction, Direction> = { up: 'down', down: 'up', left: 'right', right: 'left' };
    if (last && last.to === active && opposite[last.direction] === direction
      && controls.some(({ element }) => element === last.from)) {
      trail.pop();
      focusMove(last.from);
      cue('move');
      return true;
    }
    const heading = steps[step].heading.getBoundingClientRect();
    const from = focused?.rect ?? {
      left: heading.left, right: heading.left, top: heading.top, bottom: heading.bottom,
    };
    // The invite and result shortcuts can appear above the cards without taking over their focus origin.
    const firstCard = active === steps.players.heading
      ? controls.find(({ element }) => element.parentElement?.className === 'menu-player__toggle')
      : undefined;
    const content = controls.filter(({ element }) => element !== start && element !== active);
    let next: HTMLElement | undefined;
    if (focused && active === start && direction === 'up' && content.length) {
      const center = (focused.rect.left + focused.rect.right) / 2;
      const halfWidth = Math.max(...content.flatMap(({ rect }) =>
        [Math.abs(rect.left - center), Math.abs(rect.right - center)])) + 1;
      const bottom = Math.max(...content.map(({ rect }) => rect.bottom));
      next = pickNext({ left: center - halfWidth, right: center + halfWidth, top: bottom, bottom }, content, 'up');
    } else if (focused && active !== start && direction === 'down') {
      next = pickNext(from, content, direction) ?? controls.find(({ element }) => element === start)?.element;
    } else {
      next = pickNext(from, controls.filter(({ element }) => element !== active), focused ? direction : 'down');
    }
    next = firstCard?.element ?? next;
    if (next && next !== active) {
      if (active) {
        trail.push({ from: active, to: next, direction });
        if (trail.length > 16) trail.shift();
      }
      focusMove(next);
      cue('move');
    }
    return true;
  }
  function dispatchEdit(element: HTMLElement, input: boolean): void {
    const EventConstructor = doc.defaultView?.Event ?? Event;
    if (input) element.dispatchEvent(new EventConstructor('input', { bubbles: true }));
    element.dispatchEvent(new EventConstructor('change', { bubbles: true }));
  }
  function handleKey(event: KeyboardEvent): boolean {
    clearPadInput();
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return false;
    if (event.code === 'Escape' && !languageList.hidden) return back();
    const active = doc.activeElement as HTMLElement | null;
    if (event.code === 'Enter') {
      if (active?.tagName !== 'INPUT' || (active as HTMLInputElement).type !== 'checkbox'
        || active.parentElement?.className !== 'menu-player__toggle'
        || !candidates().some(({ element }) => element === active)) return false;
      if (!event.repeat) active.click();
      return true;
    }
    const directions: Record<string, Direction> = {
      ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    };
    const direction = directions[event.code];
    return direction ? move(direction, false) : false;
  }
  function clickCue(event: Event): void {
    const target = event.target as HTMLElement | null;
    if (!target || target === start || target === backButton
      || (target as HTMLInputElement).disabled || target.getAttribute('aria-disabled') === 'true') return;
    const classes = (target.className ?? '').split(/\s+/);
    if (target.tagName === 'BUTTON') {
      cue(classes.includes('menu-stepper__up') ? 'up' : classes.includes('menu-stepper__down') ? 'down' : 'confirm');
    } else if (target.tagName === 'SUMMARY'
      || (target.tagName === 'INPUT' && (target as HTMLInputElement).type === 'checkbox')) {
      cue('confirm');
    }
  }
  function navigationButton(parent: HTMLElement, text: string, action: () => void): HTMLButtonElement {
    const button = doc.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.addEventListener('click', action);
    parent.append(button);
    return button;
  }
  const lastStats = navigationButton(resultLine, 'Last match statistics', () => options.onLastMatchStatistics?.());
  lastStats.hidden = true;
  function updateResultLine(): void {
    banner.hidden = !banner.textContent;
    resultLine.hidden = banner.hidden && lastStats.hidden;
  }
  updateResultLine();
  function openOptions(target: 'controls' | 'gameplay'): void {
    if (controls) controls.open = target === 'controls';
    optionsSection.gameplay.open = target === 'gameplay';
    optionsSection.display.open = false;
    for (const details of extraPanels) details.open = false;
    show('options');
  }
  const controlsButton = controls ? navigationButton(header, 'Controls', () => openOptions('controls')) : undefined;
  const optionsButton = navigationButton(header, 'Options', () => openOptions('gameplay'));
  const backButton = navigationButton(steps.options.container, 'Back', back);

  const message = doc.createElement('p');
  message.className = 'menu-error';
  message.setAttribute('role', 'status');
  message.setAttribute('tabindex', '-1');
  message.id = `menu-status-${++nextMessageId}`;
  const start = doc.createElement('button');
  start.type = 'button';
  start.textContent = 'Start match';
  start.setAttribute('aria-describedby', message.id);
  const footer = doc.createElement('footer');
  footer.className = 'menu-footer';
  footer.append(message, start);
  panel.append(header, resultLine, steps.players.container, steps.options.container, footer);
  root.append(panel);
  let locked = false;
  let guest = false;
  let remotePlayerCount: number | null = null;

  function closeLanguage(focus: boolean): void {
    if (languageList.hidden) return;
    languageList.hidden = true;
    languageButton.setAttribute('aria-expanded', 'false');
    trail.length = 0;
    if (focus) languageButton.focus();
  }
  function outsidePointerDown(event: Event): void {
    if (!insideLanguage(event.target)) closeLanguage(false);
  }
  function toggleLanguage(): void {
    if (!languageList.hidden) {
      closeLanguage(false);
      return;
    }
    languageList.hidden = false;
    languageButton.setAttribute('aria-expanded', 'true');
    languageItems[getLanguage() === 'en' ? 0 : 1].focus();
  }
  function pickLanguage(lang: Language): void {
    settings = { ...settings, language: lang };
    setLanguage(lang);
    if (!locked) {
      localizeDefaults();
      playersSection.read(settings);
    }
    saveSettings(settings, options.storage);
    options.onSettingsChange?.(settings);
    closeLanguage(true);
    validate();
  }
  function relabel(): void {
    panel.setAttribute('aria-label', t('matchSetup'));
    tagline.textContent = t('tagline');
    sound.setAttribute('aria-label', t('sound'));
    updateSound();
    languageButton.setAttribute('aria-label', t('language'));
    languageButton.className = `menu-language__button flag-${getLanguage()}`;
    languageItems.forEach((item, index) => {
      item.setAttribute('aria-checked', String((index === 0 ? 'en' : 'fr') === getLanguage()));
    });
    for (const name of ['players', 'options'] as const) {
      const label = t(name);
      steps[name].container.setAttribute('aria-label', label);
      steps[name].heading.textContent = label;
    }
    if (controlsSummary) controlsSummary.textContent = t('controls');
    panelSummaries.forEach(({ summary, section }) => {
      summary.textContent = section.panel === 'Bonuses' ? t('bonuses') : section.panel ?? '';
    });
    if (controlsButton) controlsButton.textContent = t('controls');
    optionsButton.textContent = t('options');
    backButton.textContent = t('back');
    start.textContent = t('startMatch');
    lastStats.textContent = t('lastStatistics');
    banner.textContent = winner ? t('matchWinner', winner) : '';
    sections.forEach((section) => section.relabel?.());
    validate();
  }

  function validate(): MatchConfig | undefined {
    if (guest) {
      message.textContent = t('hostStarts');
      start.disabled = true;
      return undefined;
    }
    try {
      const localCount = settings.slots.filter((slot) => slot.active).length;
      const config = buildMatchConfig(settings, remotePlayerCount === null ? 'local' : 'online-lobby');
      if (!locked && remotePlayerCount !== null && localCount + remotePlayerCount < MIN_PLAYERS) {
        throw new TextError('onlineNeedsPlayers');
      }
      if (!locked && remotePlayerCount !== null && localCount + remotePlayerCount > MAX_WORMS) {
        throw new TextError('roomMaximum', MAX_WORMS);
      }
      message.textContent = '';
      start.disabled = locked;
      return config;
    } catch (error) {
      message.textContent = error instanceof Error ? errorText(error) : t('invalidMatch');
      start.disabled = true;
      return undefined;
    }
  }

  function change(): void {
    settings = sections.reduce((current, section) => section.write(current), settings);
    saveSettings(settings, options.storage);
    options.onSettingsChange?.(settings);
    validate();
  }
  function toggleSound(): void {
    settings = { ...settings, sound: !settings.sound };
    updateSound();
    saveSettings(settings, options.storage);
    options.onSettingsChange?.(settings);
  }
  function begin(): void {
    if (start.disabled || start.getAttribute('aria-disabled') === 'true') return;
    const config = validate();
    if (!locked && !guest && config) {
      banner.textContent = '';
      winner = undefined;
      updateResultLine();
      cue('confirm');
      options.onStart(config);
    }
  }
  function navigate(action: MenuAction): void {
    if (action === 'b' && step === 'players' && languageList.hidden) return;
    panel.setAttribute('data-input', 'pad');
    if (action === 'b') {
      back();
    } else if (action === 'start') {
      if (start.disabled) {
        message.focus();
        message.scrollIntoView({ block: 'nearest' });
      } else start.click();
    } else if (action === 'a') {
      const active = doc.activeElement as HTMLElement | null;
      if (active && candidates().some(({ element }) => element === active)
        && (active.tagName === 'BUTTON' || active.tagName === 'SUMMARY'
          || (active.tagName === 'INPUT' && (active as HTMLInputElement).type === 'checkbox'))) active.click();
    } else {
      move(action, true);
    }
  }
  panel.addEventListener('input', change);
  panel.addEventListener('change', change);
  panel.addEventListener('pointerdown', pointerDown);
  panel.addEventListener('click', clickCue);
  panel.addEventListener('focusout', focusOut);
  panel.addEventListener('keydown', clearPadInput);
  doc.addEventListener?.('pointerdown', outsidePointerDown);
  start.addEventListener('click', begin);
  sound.addEventListener('click', toggleSound);
  languageButton.addEventListener('click', toggleLanguage);
  languageItems.forEach((item, index) => item.addEventListener('click', () => pickLanguage(index === 0 ? 'en' : 'fr')));
  const unsubscribeLanguage = onLanguageChange(relabel);
  relabel();
  validate();
  show('players');

  function updateReadOnly(): void {
    playersSection.setReadOnly(locked);
    // Panel sections (Bonuses) are host-owned match options, like Gameplay.
    extraSections.forEach((section) => section.setReadOnly(section.panel ? locked || guest : locked));
    options.onlineSection?.setReadOnly(locked);
    optionsSection.setReadOnly(locked || guest);
    validate();
  }

  return {
    show,
    back,
    handleKey,
    navigate,
    clearPadInput,
    setLastMatchStatisticsAvailable(available) {
      lastStats.hidden = !available;
      updateResultLine();
    },
    setReadOnly(readOnly) {
      locked = readOnly;
      updateReadOnly();
    },
    setGuestMode(value) {
      guest = value;
      if (!guest) {
        optionsSection.readGameplay(settings.options);
        panelSections.forEach((section) => section.read(settings));
      }
      updateReadOnly();
    },
    setOnlineMode(count) {
      if (count !== null && (!Number.isSafeInteger(count) || count < 0)) {
        throw new Error('Remote player count must be a nonnegative integer.');
      }
      remotePlayerCount = count;
      validate();
    },
    setAssignedColors(assignments) {
      if (!assignments) playersSection.read(settings);
      playersSection.setAssignedColors(assignments);
    },
    setGuestGameplay(config) {
      const options: Settings['options'] = config ? {
        startMode: config.startMode,
        aimDurationTicks: config.aimDurationTicks,
        arenaMode: config.arenaMode,
        obstacles: config.obstacles,
        speedPercent: config.speedPercent ?? DEFAULT_GAMEPLAY_PERCENT,
        gapSizePercent: config.gapSizePercent ?? DEFAULT_GAMEPLAY_PERCENT,
        gapFrequencyPercent: config.gapFrequencyPercent ?? DEFAULT_GAMEPLAY_PERCENT,
        // Values absent from the host config run with the bonus defaults.
        bonuses: { ...defaultSettings().options.bonuses, ...config.bonuses },
      } : settings.options;
      optionsSection.readGameplay(options);
      panelSections.forEach((section) => section.read({ ...settings, options }));
    },
    setLayout(layout) {
      panel.setAttribute('data-layout', layout);
      const limit = layout === 'phone' ? 2 : layout === 'tablet' ? 4 : MAX_LOCAL_PLAYERS;
      if (settings.slots.some((slot, index) => index >= limit && slot.active)) {
        settings = { ...settings, slots: settings.slots.map((slot, index) =>
          index >= limit && slot.active ? { ...slot, active: false } : slot) };
        saveSettings(settings, options.storage);
        sections.forEach((section) => section.read(settings));
      }
      playersSection.setLayout(layout);
      validate();
      return settings;
    },
    getSettings: () => settings,
    dispose() {
      panel.removeEventListener('input', change);
      panel.removeEventListener('change', change);
      panel.removeEventListener('pointerdown', pointerDown);
      panel.removeEventListener('click', clickCue);
      panel.removeEventListener('focusout', focusOut);
      panel.removeEventListener('keydown', clearPadInput);
      start.removeEventListener('click', begin);
      sound.removeEventListener('click', toggleSound);
      languageButton.removeEventListener('click', toggleLanguage);
      doc.removeEventListener?.('pointerdown', outsidePointerDown);
      unsubscribeLanguage();
      panel.remove();
    },
  };
}
