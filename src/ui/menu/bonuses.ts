import { BONUS_KINDS } from '../../sim/bonuses/types';
import { formatNumber, t } from '../../i18n';
import type { BonusKind } from '../../sim/types';
import { createEffectIcon } from '../bonus-icon';
import { BONUS_OPTIONS, defaultSettings, validBonusValue } from '../settings';
import type { MenuSection } from '../types';
import './bonuses.css';

// Width strength is not part of the preset and keeps the player's value.
const CRAZY_VALUES: Partial<Record<(typeof BONUS_OPTIONS)[number]['key'], number>> = {
  maxStacks: 5, fastFactor: 2, slowFactor: 0.5, spawnIntervalSeconds: 1, maxPickups: 10,
};

export function createBonusesSection(): MenuSection {
  let enabled: HTMLInputElement | undefined;
  let readOnly = false;
  const kinds = new Map<BonusKind, HTMLInputElement>();
  const values = new Map<(typeof BONUS_OPTIONS)[number]['key'], HTMLInputElement>();
  const outputs = new Map<(typeof BONUS_OPTIONS)[number]['key'], HTMLOutputElement>();
  const buttons: HTMLButtonElement[] = [];
  let crazy: HTMLButtonElement;
  const labels: (() => void)[] = [];

  function setValues(next: typeof CRAZY_VALUES): void {
    for (const [key, input] of values) {
      const value = next[key];
      if (value === undefined) continue;
      input.value = String(value);
      const output = outputs.get(key);
      if (output) output.textContent = formatNumber(Number(input.value), Number(input.step) < 1 ? 1 : 0);
    }
  }

  function updateDisabled(): void {
    if (!enabled) return;
    enabled.disabled = readOnly;
    // Usable while bonuses are off, since it turns them on.
    crazy.disabled = readOnly;
    for (const input of kinds.values()) input.disabled = readOnly || !enabled.checked;
    for (const input of values.values()) input.disabled = readOnly || !enabled.checked;
    for (const button of buttons) button.disabled = readOnly || !enabled.checked;
  }

  return {
    panel: 'Bonuses',
    mount(root) {
      const doc = root.ownerDocument;
      function checkbox(text: () => string, icon?: SVGElement) {
        const label = doc.createElement('label');
        const input = doc.createElement('input');
        input.type = 'checkbox';
        const caption = doc.createElement('span');
        labels.push(() => { caption.textContent = text(); });
        label.append(input, ...(icon ? [icon] : []), caption);
        return { label, input };
      }
      const toggle = checkbox(() => t('enableBonuses'));
      enabled = toggle.input;
      enabled.addEventListener('change', updateDisabled);
      const choices = doc.createElement('fieldset');
      const legend = doc.createElement('legend');
      labels.push(() => { legend.textContent = t('pickupTypes'); });
      choices.className = 'menu-bonuses__kinds';
      choices.append(legend);
      kinds.clear();
      for (const kind of BONUS_KINDS) {
        const choice = checkbox(() => t(kind), createEffectIcon(doc, kind));
        choice.input.value = kind;
        choices.append(choice.label);
        kinds.set(kind, choice.input);
      }
      buttons.length = 0;
      function button(text: () => string, action: () => void): HTMLButtonElement {
        const element = doc.createElement('button');
        element.type = 'button';
        labels.push(() => { element.textContent = text(); });
        element.addEventListener('click', () => {
          action();
          // The menu saves on change events, which scripted edits do not emit.
          const EventConstructor = doc.defaultView?.Event ?? Event;
          element.dispatchEvent(new EventConstructor('change', { bubbles: true }));
        });
        return element;
      }
      function bonusButton(text: () => string, action: () => void): HTMLButtonElement {
        const element = button(text, action);
        buttons.push(element);
        return element;
      }
      choices.append(
        bonusButton(() => t('checkAll'), () => { for (const input of kinds.values()) input.checked = true; }),
        bonusButton(() => t('uncheckAll'), () => { for (const input of kinds.values()) input.checked = false; }),
      );
      const group = doc.createElement('div');
      group.className = 'menu-bonuses';
      group.append(toggle.label, choices);
      values.clear();
      outputs.clear();
      for (const option of BONUS_OPTIONS) {
        const label = doc.createElement('label');
        const input = doc.createElement('input');
        input.type = 'range';
        input.min = String(option.min);
        input.max = String(option.max);
        input.step = String(option.step);
        const caption = doc.createElement('span');
        labels.push(() => {
          caption.textContent = t(option.key);
          input.setAttribute('aria-label', t(option.key));
        });
        const output = doc.createElement('output');
        const updateOutput = () => { output.textContent = formatNumber(Number(input.value), option.step < 1 ? 1 : 0); };
        input.addEventListener('input', updateOutput);
        labels.push(updateOutput);
        label.append(caption, input, output);
        group.append(label);
        values.set(option.key, input);
        outputs.set(option.key, output);
      }
      const presets = doc.createElement('div');
      presets.className = 'menu-bonuses__presets';
      crazy = button(() => t('crazy'), () => {
        enabled!.checked = true;
        for (const input of kinds.values()) input.checked = true;
        setValues(CRAZY_VALUES);
        updateDisabled();
      });
      presets.append(
        bonusButton(() => t('resetValues'), () => setValues(defaultSettings().options.bonuses)),
        crazy,
      );
      group.append(presets);
      root.append(group);
      labels.forEach((update) => update());
      updateDisabled();
    },
    read(settings) {
      if (!enabled) return;
      enabled.checked = settings.options.bonuses.enabled;
      for (const [kind, input] of kinds) input.checked = settings.options.bonuses.kinds.includes(kind);
      setValues(settings.options.bonuses);
      updateDisabled();
    },
    relabel() { labels.forEach((update) => update()); },
    write(settings) {
      if (!enabled || readOnly) return settings;
      const bonuses = {
        ...settings.options.bonuses,
        enabled: enabled.checked,
        kinds: BONUS_KINDS.filter((kind) => kinds.get(kind)?.checked),
      };
      for (const { key, min, max, step } of BONUS_OPTIONS) {
        const value = Number(values.get(key)?.value);
        if (validBonusValue(value, min, max, step)) bonuses[key] = value;
      }
      return { ...settings, options: { ...settings.options, bonuses } };
    },
    setReadOnly(value) {
      readOnly = value;
      updateDisabled();
    },
  };
}
