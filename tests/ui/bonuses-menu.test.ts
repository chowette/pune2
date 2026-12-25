import { describe, expect, it } from 'vitest';
import { BONUS_KINDS } from '../../src/sim/bonuses/types';
import { createBonusesSection } from '../../src/ui/menu/bonuses';
import { buildMatchConfig } from '../../src/ui/menu/shell';
import { defaultSettings } from '../../src/ui/settings';

class ElementStub {
  readonly ownerDocument = { createElement: (tag: string) => new ElementStub(tag) };
  readonly children: ElementStub[] = [];
  constructor(readonly tag = 'root') {}
  checked = false;
  disabled = false;
  type = '';
  value = '';
  textContent = '';
  setAttribute(): void {}
  private onChange = () => {};
  private onClick = () => {};

  append(...children: (ElementStub | string)[]): void {
    this.children.push(...children.filter((child): child is ElementStub => typeof child !== 'string'));
  }
  addEventListener(event: string, listener: () => void): void {
    if (event === 'change') this.onChange = listener;
    if (event === 'click') this.onClick = listener;
  }
  click(): void {
    if (this.disabled) return;
    if (this.type === 'checkbox') {
      this.checked = !this.checked;
      this.onChange();
    } else this.onClick();
  }
  inputs(): ElementStub[] {
    return this.type === 'checkbox' || this.type === 'range' ? [this] : this.children.flatMap((child) => child.inputs());
  }
  buttons(): ElementStub[] {
    return this.tag === 'button' ? [this] : this.children.flatMap((child) => child.buttons());
  }
}

function mount(section: ReturnType<typeof createBonusesSection>) {
  const root = new ElementStub();
  section.mount(root as unknown as HTMLElement);
  const [enabled, ...inputs] = root.inputs();
  return { enabled, buttons: root.buttons(), kinds: inputs.filter((input) => input.type === 'checkbox'),
    values: inputs.filter((input) => input.type === 'range') };
}

describe('Bonuses menu', () => {
  it('round-trips enabled and selected kinds and forwards the disabled and enabled configs', () => {
    const settings = defaultSettings();
    const section = createBonusesSection();
    const { enabled, kinds, values } = mount(section);
    expect(section.panel).toBe('Bonuses');
    section.read(settings);
    expect(enabled.checked).toBe(false);
    expect(kinds.map((kind) => kind.value)).toEqual(BONUS_KINDS);
    expect(kinds.every((kind) => kind.checked && kind.disabled)).toBe(true);
    enabled.click();
    values[0].value = '4';
    for (const kind of kinds) if (kind.value !== 'fast' && kind.value !== 'clear-board') kind.click();
    const saved = section.write(settings);
    expect(buildMatchConfig(saved).bonuses).toEqual({ ...settings.options.bonuses, enabled: true,
      kinds: ['fast', 'clear-board'], maxStacks: 4 });
    section.read(saved);
    enabled.click();
    const disabled = section.write(saved);
    expect(disabled.options.bonuses).toEqual({ ...saved.options.bonuses, enabled: false });
    expect(buildMatchConfig(disabled).bonuses).toEqual({ enabled: false, kinds: [] });
    expect(settings.options.bonuses.kinds).toEqual(BONUS_KINDS);
  });

  it('locks both controls and writes while read-only, including before mount', () => {
    const settings = defaultSettings();
    settings.options.bonuses = { ...settings.options.bonuses, enabled: true, kinds: ['slow'] };
    const section = createBonusesSection();
    section.setReadOnly?.(true);
    const { enabled, kinds, values, buttons } = mount(section);
    section.read(settings);
    expect(enabled.disabled).toBe(true);
    expect(kinds.every((kind) => kind.disabled)).toBe(true);
    expect(values.every((input) => input.disabled)).toBe(true);
    expect(buttons.every((button) => button.disabled)).toBe(true);
    for (const button of buttons) button.click();
    expect(section.write(settings)).toBe(settings);
    enabled.checked = false;
    expect(section.write(settings)).toBe(settings);
    section.read(settings);
    section.setReadOnly?.(false);
    expect(enabled.disabled).toBe(false);
    expect(kinds.every((kind) => !kind.disabled)).toBe(true);
    expect(values.every((input) => !input.disabled)).toBe(true);
    expect(buttons.every((button) => !button.disabled)).toBe(true);
  });

  it('resets numeric values and checks or unchecks kinds without changing other settings', () => {
    const settings = defaultSettings();
    settings.options.bonuses = { ...settings.options.bonuses, enabled: true, kinds: ['slow'],
      maxStacks: 5, widthStrength: 4, fastFactor: 2, slowFactor: 0.5,
      spawnIntervalSeconds: 30, maxPickups: 10 };
    const section = createBonusesSection();
    const { enabled, buttons } = mount(section);
    section.read(settings);
    const click = (label: string) => buttons.find((button) => button.textContent === label)?.click();
    click('Reset values');
    const reset = section.write(settings);
    expect(reset).toEqual({ ...settings, options: { ...settings.options, bonuses: {
      ...defaultSettings().options.bonuses, enabled: true, kinds: ['slow'],
    } } });
    click('Check all');
    expect(section.write(settings)).toEqual({ ...reset, options: { ...reset.options, bonuses: {
      ...reset.options.bonuses, kinds: BONUS_KINDS,
    } } });
    click('Uncheck all');
    expect(section.write(settings)).toEqual({ ...reset, options: { ...reset.options, bonuses: {
      ...reset.options.bonuses, kinds: [],
    } } });
    enabled.click();
    expect(buttons.every((button) => button.disabled)).toBe(true);
    for (const button of buttons) button.click();
    expect(section.write(settings).options.bonuses).toEqual({ ...reset.options.bonuses, enabled: false, kinds: [] });
  });
});
