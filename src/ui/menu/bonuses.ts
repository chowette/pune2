import { BONUS_KINDS } from '../../sim/bonuses/types';
import type { BonusKind } from '../../sim/types';
import { BONUS_OPTIONS, defaultSettings, validBonusValue } from '../settings';
import type { MenuSection } from '../types';
import './bonuses.css';

const LABELS: Record<BonusKind, string> = {
  fast: 'Fast', slow: 'Slow', thin: 'Thin', thick: 'Thick',
  'big-gaps': 'Big gaps', 'small-gaps': 'Small gaps',
  'inverted-controls': 'Inverted controls', '90-degree-steering': '90° steering',
  drunk: 'Drunk', 'clear-board': 'Clear board',
};

export function createBonusesSection(): MenuSection {
  let enabled: HTMLInputElement | undefined;
  let readOnly = false;
  const kinds = new Map<BonusKind, HTMLInputElement>();
  const values = new Map<(typeof BONUS_OPTIONS)[number]['key'], HTMLInputElement>();
  const outputs = new Map<(typeof BONUS_OPTIONS)[number]['key'], HTMLOutputElement>();
  const buttons: HTMLButtonElement[] = [];

  function updateDisabled(): void {
    if (!enabled) return;
    enabled.disabled = readOnly;
    for (const input of kinds.values()) input.disabled = readOnly || !enabled.checked;
    for (const input of values.values()) input.disabled = readOnly || !enabled.checked;
    for (const button of buttons) button.disabled = readOnly || !enabled.checked;
  }

  return {
    panel: 'Bonuses',
    mount(root) {
      const doc = root.ownerDocument;
      function checkbox(text: string) {
        const label = doc.createElement('label');
        const input = doc.createElement('input');
        input.type = 'checkbox';
        label.append(input, text);
        return { label, input };
      }
      const toggle = checkbox('Enable bonuses');
      enabled = toggle.input;
      enabled.addEventListener('change', updateDisabled);
      const choices = doc.createElement('fieldset');
      const legend = doc.createElement('legend');
      legend.textContent = 'Pickup types';
      choices.className = 'menu-bonuses__kinds';
      choices.append(legend);
      kinds.clear();
      for (const kind of BONUS_KINDS) {
        const choice = checkbox(LABELS[kind]);
        choice.input.value = kind;
        choices.append(choice.label);
        kinds.set(kind, choice.input);
      }
      buttons.length = 0;
      function button(text: string, action: () => void): HTMLButtonElement {
        const element = doc.createElement('button');
        element.type = 'button';
        element.textContent = text;
        element.addEventListener('click', action);
        buttons.push(element);
        return element;
      }
      choices.append(
        button('Check all', () => { for (const input of kinds.values()) input.checked = true; }),
        button('Uncheck all', () => { for (const input of kinds.values()) input.checked = false; }),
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
        input.setAttribute('aria-label', option.label);
        const output = doc.createElement('output');
        input.addEventListener('input', () => { output.textContent = input.value; });
        label.append(option.label, input, output);
        group.append(label);
        values.set(option.key, input);
        outputs.set(option.key, output);
      }
      group.append(button('Reset values', () => {
        const defaults = defaultSettings().options.bonuses;
        for (const [key, input] of values) {
          input.value = String(defaults[key]);
          const output = outputs.get(key);
          if (output) output.textContent = input.value;
        }
      }));
      root.append(group);
      updateDisabled();
    },
    read(settings) {
      if (!enabled) return;
      enabled.checked = settings.options.bonuses.enabled;
      for (const [kind, input] of kinds) input.checked = settings.options.bonuses.kinds.includes(kind);
      for (const [key, input] of values) {
        input.value = String(settings.options.bonuses[key]);
        const output = outputs.get(key);
        if (output) output.textContent = input.value;
      }
      updateDisabled();
    },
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
