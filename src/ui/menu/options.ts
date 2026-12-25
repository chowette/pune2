import { MAX_AIM_DURATION_TICKS, MIN_AIM_DURATION_TICKS, TICK_RATE } from '../../sim/constants';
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
  let readOnly = false;

  function updateDuration(): void {
    const seconds = Number((durationTicks / TICK_RATE).toFixed(2));
    const text = `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`;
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
      gameplay = doc.createElement('details');
      gameplay.className = 'menu-panel';
      const gameplaySummary = doc.createElement('summary');
      gameplaySummary.textContent = 'Gameplay';
      const match = doc.createElement('fieldset');
      match.className = 'menu-group';
      const matchLegend = doc.createElement('legend');
      matchLegend.className = 'menu-visually-hidden';
      matchLegend.textContent = 'Gameplay';
      match.append(matchLegend);
      const modeLabel = doc.createElement('label');
      modeLabel.textContent = 'Starting direction';
      startMode = doc.createElement('select');
      startMode.setAttribute('aria-label', 'Starting direction');
      for (const [value, text] of [
        ['toward-center', 'Toward center'], ['random', 'Random'],
        ['aim', 'Aim from center'], ['aim-random', 'Aim from random'],
      ]) {
        const option = doc.createElement('option');
        option.value = value;
        option.textContent = text;
        startMode.append(option);
      }
      modeLabel.append(startMode);
      const durationLabel = doc.createElement('div');
      durationLabel.className = 'menu-field';
      const durationText = doc.createElement('span');
      durationText.textContent = 'Aim duration';
      const stepper = doc.createElement('div');
      stepper.className = 'menu-stepper';
      durationDown = doc.createElement('button');
      durationDown.type = 'button';
      durationDown.className = 'menu-stepper__down';
      durationDown.textContent = '<';
      durationDown.setAttribute('aria-label', 'Decrease aim duration');
      durationDown.setAttribute('tabindex', '-1');
      durationDown.addEventListener('click', () => stepDuration(-1));
      duration = doc.createElement('span');
      duration.className = 'menu-stepper__value';
      duration.setAttribute('role', 'spinbutton');
      duration.setAttribute('aria-label', 'Aim duration (seconds)');
      duration.setAttribute('aria-valuemin', String(MIN_AIM_DURATION_TICKS / TICK_RATE));
      duration.setAttribute('aria-valuemax', String(MAX_AIM_DURATION_TICKS / TICK_RATE));
      durationUp = doc.createElement('button');
      durationUp.type = 'button';
      durationUp.className = 'menu-stepper__up';
      durationUp.textContent = '>';
      durationUp.setAttribute('aria-label', 'Increase aim duration');
      durationUp.setAttribute('tabindex', '-1');
      durationUp.addEventListener('click', () => stepDuration(1));
      stepper.append(durationDown, duration, durationUp);
      durationLabel.append(durationText, stepper);
      const arenaLabel = doc.createElement('label');
      arenaLabel.textContent = 'Arena mode';
      arenaMode = doc.createElement('select');
      arenaMode.setAttribute('aria-label', 'Arena mode');
      for (const [value, text] of [['walls', 'Walls'], ['wrap-around', 'Wrap-around']]) {
        const option = doc.createElement('option');
        option.value = value;
        option.textContent = text;
        arenaMode.append(option);
      }
      arenaLabel.append(arenaMode);
      const obstaclesLabel = doc.createElement('label');
      obstaclesLabel.textContent = 'Obstacles';
      obstacles = doc.createElement('input');
      obstacles.type = 'checkbox';
      obstacles.setAttribute('aria-label', 'Obstacles');
      obstaclesLabel.append(obstacles);
      match.append(modeLabel, durationLabel, arenaLabel, obstaclesLabel);
      for (const { key, label, min, max } of GAMEPLAY_SLIDERS) {
        const sliderLabel = doc.createElement('label');
        sliderLabel.textContent = label;
        const slider = doc.createElement('input');
        slider.type = 'range';
        slider.min = String(min);
        slider.max = String(max);
        slider.step = '1';
        slider.setAttribute('aria-label', label);
        const readout = doc.createElement('output');
        readout.setAttribute('aria-label', `${label} value`);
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
      displaySummary.textContent = 'Display';
      const display = doc.createElement('fieldset');
      display.className = 'menu-group';
      const displayLegend = doc.createElement('legend');
      displayLegend.className = 'menu-visually-hidden';
      displayLegend.textContent = 'Display';
      display.append(displayLegend);
      const lookLabel = doc.createElement('label');
      lookLabel.textContent = 'Look';
      look = doc.createElement('select');
      look.setAttribute('aria-label', 'Look');
      for (const [value, text] of [['neon', 'Neon'], ['oldschool', 'Oldschool']]) {
        const option = doc.createElement('option');
        option.value = value;
        option.textContent = text;
        look.append(option);
      }
      lookLabel.append(look);
      const glowLabel = doc.createElement('label');
      glowLabel.textContent = 'Glow intensity';
      glow = doc.createElement('select');
      glow.setAttribute('aria-label', 'Glow intensity');
      for (const [value, text] of [['off', 'Off'], ['low', 'Low'], ['high', 'High']]) {
        const option = doc.createElement('option');
        option.value = value;
        option.textContent = text;
        glow.append(option);
      }
      look.addEventListener('change', () => { glow.disabled = look.value === 'oldschool'; });
      glowLabel.append(glow);
      const performanceLabel = doc.createElement('label');
      performanceLabel.textContent = 'Performance';
      performance = doc.createElement('select');
      performance.setAttribute('aria-label', 'Performance');
      for (const [value, text] of [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']]) {
        const option = doc.createElement('option');
        option.value = value;
        option.textContent = text;
        performance.append(option);
      }
      performanceLabel.append(performance);
      display.append(lookLabel, glowLabel, performanceLabel);
      gameplay.append(gameplaySummary, match);
      displayPanel.append(displaySummary, display);
      root.append(gameplay, displayPanel);
      this.setReadOnly(readOnly);
    },
    read(settings) {
      readGameplay(settings.options);
      look.value = settings.look;
      glow.value = settings.glow;
      glow.disabled = settings.look === 'oldschool';
      performance.value = settings.performance;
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
