import { MAX_AIM_DURATION_TICKS, MIN_AIM_DURATION_TICKS, TICK_RATE } from '../../sim/constants';
import { formatNumber, t } from '../../i18n';
import { GAMEPLAY_SLIDERS } from '../settings';
import type { MenuSection, Settings } from '../types';

interface OptionsSection extends MenuSection {
  readonly gameplay: HTMLDetailsElement;
  readonly display: HTMLDetailsElement;
  readGameplay(options: Settings['options']): void;
}

/** Match options can be locked independently of the local display preferences. */
export function createOptionsSection(): OptionsSection {
  let gameplay: HTMLDetailsElement;
  let displayPanel: HTMLDetailsElement;
  let startMode: HTMLSelectElement;
  let duration: HTMLSpanElement;
  let durationDown: HTMLButtonElement;
  let durationUp: HTMLButtonElement;
  let durationTicks = 3 * TICK_RATE;
  let arenaMode: HTMLSelectElement;
  let obstacles: HTMLInputElement;
  const sliders = new Map<(typeof GAMEPLAY_SLIDERS)[number]['key'], HTMLInputElement>();
  const readouts = new Map<(typeof GAMEPLAY_SLIDERS)[number]['key'], HTMLOutputElement>();
  let look: HTMLSelectElement;
  let glow: HTMLSelectElement;
  let performance: HTMLSelectElement;
  let layout: HTMLSelectElement;
  let readOnly = false;
  const labels: (() => void)[] = [];

  function updateDuration(): void {
    const seconds = Number((durationTicks / TICK_RATE).toFixed(2));
    const digits = Number.isInteger(seconds) ? 0 : Number.isInteger(seconds * 10) ? 1 : 2;
    const text = t('seconds', formatNumber(seconds, digits), seconds);
    duration.textContent = text;
    duration.setAttribute('aria-valuenow', String(seconds));
    duration.setAttribute('aria-valuetext', text);
    duration.setAttribute('aria-disabled', String(readOnly));
    duration.setAttribute('tabindex', readOnly ? '-1' : '0');
    durationDown.disabled = readOnly || durationTicks <= MIN_AIM_DURATION_TICKS;
    durationUp.disabled = readOnly || durationTicks >= MAX_AIM_DURATION_TICKS;
  }

  function stepDuration(direction: -1 | 1): void {
    if (readOnly) return;
    const step = TICK_RATE / 2;
    const next = direction === -1
      ? Math.floor((durationTicks - 1) / step) * step
      : Math.ceil((durationTicks + 1) / step) * step;
    const clamped = Math.max(MIN_AIM_DURATION_TICKS, Math.min(MAX_AIM_DURATION_TICKS, next));
    if (clamped === durationTicks) return;
    durationTicks = clamped;
    updateDuration();
    const EventConstructor = duration.ownerDocument.defaultView?.Event ?? Event;
    duration.dispatchEvent(new EventConstructor('change', { bubbles: true }));
  }

  function readGameplay(options: Settings['options']): void {
    startMode.value = options.startMode;
    durationTicks = options.aimDurationTicks;
    updateDuration();
    arenaMode.value = options.arenaMode;
    obstacles.checked = options.obstacles;
    for (const { key } of GAMEPLAY_SLIDERS) {
      sliders.get(key)!.value = String(options[key]);
      readouts.get(key)!.textContent = `${options[key]} %`;
    }
  }

  return {
    get gameplay() { return gameplay; },
    get display() { return displayPanel; },
    readGameplay,
    mount(root) {
      const doc = root.ownerDocument;
      function text(element: HTMLElement, value: () => string): void {
        labels.push(() => { element.textContent = value(); });
      }
      function aria(element: HTMLElement, value: () => string): void {
        labels.push(() => { element.setAttribute('aria-label', value()); });
      }
      function caption(label: HTMLElement, value: () => string): void {
        const span = doc.createElement('span');
        text(span, value);
        label.append(span);
      }
      gameplay = doc.createElement('details');
      gameplay.className = 'menu-panel';
      const gameplaySummary = doc.createElement('summary');
      text(gameplaySummary, () => t('gameplay'));
      const match = doc.createElement('fieldset');
      match.className = 'menu-group';
      const matchLegend = doc.createElement('legend');
      matchLegend.className = 'menu-visually-hidden';
      text(matchLegend, () => t('gameplay'));
      match.append(matchLegend);
      const modeLabel = doc.createElement('label');
      caption(modeLabel, () => t('startingDirection'));
      startMode = doc.createElement('select');
      aria(startMode, () => t('startingDirection'));
      for (const [value, key] of [
        ['toward-center', 'towardCenter'], ['random', 'random'],
        ['aim', 'aimCenter'], ['aim-random', 'aimRandom'],
      ] as const) {
        const option = doc.createElement('option');
        option.value = value;
        text(option, () => t(key));
        startMode.append(option);
      }
      modeLabel.append(startMode);
      const durationLabel = doc.createElement('div');
      durationLabel.className = 'menu-field';
      const durationText = doc.createElement('span');
      text(durationText, () => t('aimDuration'));
      const stepper = doc.createElement('div');
      stepper.className = 'menu-stepper';
      durationDown = doc.createElement('button');
      durationDown.type = 'button';
      durationDown.className = 'menu-stepper__down';
      durationDown.textContent = '<';
      aria(durationDown, () => t('decreaseAim'));
      durationDown.setAttribute('tabindex', '-1');
      durationDown.addEventListener('click', () => stepDuration(-1));
      duration = doc.createElement('span');
      duration.className = 'menu-stepper__value';
      duration.setAttribute('role', 'spinbutton');
      aria(duration, () => t('aimSeconds'));
      duration.setAttribute('aria-valuemin', String(MIN_AIM_DURATION_TICKS / TICK_RATE));
      duration.setAttribute('aria-valuemax', String(MAX_AIM_DURATION_TICKS / TICK_RATE));
      durationUp = doc.createElement('button');
      durationUp.type = 'button';
      durationUp.className = 'menu-stepper__up';
      durationUp.textContent = '>';
      aria(durationUp, () => t('increaseAim'));
      durationUp.setAttribute('tabindex', '-1');
      durationUp.addEventListener('click', () => stepDuration(1));
      stepper.append(durationDown, duration, durationUp);
      durationLabel.append(durationText, stepper);
      const arenaLabel = doc.createElement('label');
      caption(arenaLabel, () => t('arenaMode'));
      arenaMode = doc.createElement('select');
      aria(arenaMode, () => t('arenaMode'));
      for (const [value, key] of [['walls', 'walls'], ['wrap-around', 'wrapAround']] as const) {
        const option = doc.createElement('option');
        option.value = value;
        text(option, () => t(key));
        arenaMode.append(option);
      }
      arenaLabel.append(arenaMode);
      const obstaclesLabel = doc.createElement('label');
      caption(obstaclesLabel, () => t('obstacles'));
      obstacles = doc.createElement('input');
      obstacles.type = 'checkbox';
      aria(obstacles, () => t('obstacles'));
      obstaclesLabel.append(obstacles);
      match.append(modeLabel, durationLabel, arenaLabel, obstaclesLabel);
      for (const { key, min, max } of GAMEPLAY_SLIDERS) {
        const sliderLabel = doc.createElement('label');
        caption(sliderLabel, () => t(key));
        const slider = doc.createElement('input');
        slider.type = 'range';
        slider.min = String(min);
        slider.max = String(max);
        slider.step = '1';
        aria(slider, () => t(key));
        const readout = doc.createElement('output');
        aria(readout, () => t('valueOf', t(key)));
        const updateReadout = () => { readout.textContent = `${slider.value} %`; };
        slider.addEventListener('input', updateReadout);
        slider.addEventListener('change', updateReadout);
        sliders.set(key, slider);
        readouts.set(key, readout);
        sliderLabel.append(slider, readout);
        match.append(sliderLabel);
      }

      displayPanel = doc.createElement('details');
      displayPanel.className = 'menu-panel';
      const displaySummary = doc.createElement('summary');
      text(displaySummary, () => t('display'));
      const display = doc.createElement('fieldset');
      display.className = 'menu-group';
      const displayLegend = doc.createElement('legend');
      displayLegend.className = 'menu-visually-hidden';
      text(displayLegend, () => t('display'));
      display.append(displayLegend);
      const lookLabel = doc.createElement('label');
      caption(lookLabel, () => t('look'));
      look = doc.createElement('select');
      aria(look, () => t('look'));
      for (const [value, key] of [['neon', 'neon'], ['oldschool', 'oldschool']] as const) {
        const option = doc.createElement('option');
        option.value = value;
        text(option, () => t(key));
        look.append(option);
      }
      lookLabel.append(look);
      const glowLabel = doc.createElement('label');
      caption(glowLabel, () => t('glowIntensity'));
      glow = doc.createElement('select');
      aria(glow, () => t('glowIntensity'));
      for (const [value, key] of [['off', 'off'], ['low', 'low'], ['high', 'high']] as const) {
        const option = doc.createElement('option');
        option.value = value;
        text(option, () => t(key));
        glow.append(option);
      }
      look.addEventListener('change', () => { glow.disabled = look.value === 'oldschool'; });
      glowLabel.append(glow);
      const performanceLabel = doc.createElement('label');
      caption(performanceLabel, () => t('performance'));
      performance = doc.createElement('select');
      aria(performance, () => t('performance'));
      for (const [value, key] of [['low', 'low'], ['medium', 'medium'], ['high', 'high']] as const) {
        const option = doc.createElement('option');
        option.value = value;
        text(option, () => t(key));
        performance.append(option);
      }
      performanceLabel.append(performance);
      const layoutLabel = doc.createElement('label');
      caption(layoutLabel, () => t('layout'));
      layout = doc.createElement('select');
      aria(layout, () => t('layout'));
      for (const [value, key] of [
        ['auto', 'layoutAuto'], ['desktop', 'layoutComputer'], ['phone', 'phone'], ['tablet', 'layoutTablet'],
      ] as const) {
        const option = doc.createElement('option');
        option.value = value;
        text(option, () => t(key));
        layout.append(option);
      }
      layoutLabel.append(layout);
      display.append(lookLabel, glowLabel, performanceLabel, layoutLabel);
      gameplay.append(gameplaySummary, match);
      displayPanel.append(displaySummary, display);
      root.append(gameplay, displayPanel);
      labels.forEach((update) => update());
      this.setReadOnly(readOnly);
    },
    relabel() {
      labels.forEach((update) => update());
      updateDuration();
    },
    read(settings) {
      readGameplay(settings.options);
      look.value = settings.look;
      glow.value = settings.glow;
      glow.disabled = settings.look === 'oldschool';
      performance.value = settings.performance;
      layout.value = settings.layout;
    },
    write(settings) {
      const gameplay = { ...settings.options };
      for (const { key } of GAMEPLAY_SLIDERS) gameplay[key] = Number(sliders.get(key)!.value);
      return {
        ...settings,
        options: readOnly ? settings.options : {
          ...gameplay,
          arenaMode: arenaMode.value as typeof settings.options.arenaMode,
          obstacles: obstacles.checked,
          startMode: startMode.value as typeof settings.options.startMode,
          aimDurationTicks: durationTicks,
        },
        look: look.value as typeof settings.look,
        glow: glow.value as typeof settings.glow,
        performance: performance.value as typeof settings.performance,
        layout: layout.value as typeof settings.layout,
      };
    },
    setReadOnly(value) {
      readOnly = value;
      if (startMode) startMode.disabled = value;
      if (duration) updateDuration();
      if (arenaMode) arenaMode.disabled = value;
      if (obstacles) obstacles.disabled = value;
      for (const slider of sliders.values()) slider.disabled = value;
    },
  };
}
