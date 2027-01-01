import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_AIM_DURATION_TICKS, MAX_AIM_DURATION_TICKS, MIN_AIM_DURATION_TICKS,
} from '../../src/sim/constants';
import { BONUS_KINDS } from '../../src/sim/bonuses/types';
import {
  applyLook, BONUS_OPTIONS, defaultSettings, GAMEPLAY_SLIDERS, loadSettings, saveSettings, SETTINGS_KEY,
} from '../../src/ui/settings';
import type { Settings } from '../../src/ui/types';

function memoryStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() { return entries.size; },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => [...entries.keys()][index] ?? null,
    removeItem: (key) => { entries.delete(key); },
    setItem: (key, value) => { entries.set(key, value); },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('settings', () => {
  it('defaults missing or invalid net mode to rollback and preserves both choices', () => {
    const storage = memoryStorage();
    expect(defaultSettings().netMode).toBe('rollback');
    expect(loadSettings(storage).netMode).toBe('rollback');
    for (const netMode of [undefined, null, '', 'invalid', 1, false]) {
      storage.setItem(SETTINGS_KEY, JSON.stringify({ netMode, sound: false }));
      expect(loadSettings(storage)).toMatchObject({ netMode: 'rollback', sound: false });
    }
    for (const netMode of ['rollback', 'host'] as const) {
      saveSettings({ ...defaultSettings(), netMode }, storage);
      expect(loadSettings(storage).netMode).toBe(netMode);
    }
  });

  it('defaults invalid layouts to auto and preserves valid choices', () => {
    const storage = memoryStorage();
    for (const layout of [undefined, null, 'invalid', 1]) {
      storage.setItem(SETTINGS_KEY, JSON.stringify({ layout }));
      expect(loadSettings(storage).layout).toBe('auto');
    }
    for (const layout of ['auto', 'desktop', 'phone', 'tablet'] as const) {
      saveSettings({ ...defaultSettings(), layout }, storage);
      expect(loadSettings(storage).layout).toBe(layout);
    }
  });

  it('only persists a valid explicit language', () => {
    const storage = memoryStorage();
    for (const language of [null, 'de', '', 1, false]) {
      storage.setItem(SETTINGS_KEY, JSON.stringify({ language }));
      expect(loadSettings(storage).language).toBeUndefined();
    }
    saveSettings(defaultSettings(), storage);
    expect(JSON.parse(storage.getItem(SETTINGS_KEY)!)).not.toHaveProperty('language');
    for (const language of ['en', 'fr'] as const) {
      saveSettings({ ...defaultSettings(), language }, storage);
      expect(loadSettings(storage).language).toBe(language);
    }
  });

  it('round-trips slots, bindings, match options, glow, performance and look under one versioned key', () => {
    const storage = memoryStorage();
    vi.stubGlobal('localStorage', storage);
    const defaults = defaultSettings();
    const settings: Settings = {
      ...defaults,
      slots: defaults.slots.map((slot, index) => index === 0
        ? { ...slot, active: false, name: 'Rider', color: '#123456',
          binding: { kind: 'key', left: 'KeyQ', right: 'KeyE' } }
        : slot),
      options: {
        startMode: 'aim-random', aimDurationTicks: 300, speedPercent: 75, gapSizePercent: 300,
        gapFrequencyPercent: 800, arenaMode: 'wrap-around', obstacles: true,
        bonuses: { ...defaults.options.bonuses, enabled: true, kinds: ['fast', 'clear-board'], widthStrength: 4 },
      },
      glow: 'off',
      performance: 'low',
      look: 'oldschool',
      sound: false,
    };

    saveSettings(settings);
    expect(storage.length).toBe(1);
    expect(storage.key(0)).toBe(SETTINGS_KEY);
    expect(loadSettings()).toEqual(settings);
  });

  it('defaults missing or non-boolean sound to on and round-trips both booleans', () => {
    const storage = memoryStorage();
    expect(defaultSettings().sound).toBe(true);
    expect(loadSettings(storage).sound).toBe(true);
    for (const invalid of [undefined, null, 'false', 0, {}, []]) {
      storage.setItem(SETTINGS_KEY, JSON.stringify({ sound: invalid }));
      expect(loadSettings(storage).sound).toBe(true);
    }
    for (const sound of [false, true]) {
      saveSettings({ ...defaultSettings(), sound }, storage);
      expect(loadSettings(storage).sound).toBe(sound);
    }
  });

  it('defaults and validates saved bonuses independently', () => {
    const storage = memoryStorage();
    const defaults = defaultSettings().options.bonuses;
    expect(defaults).toEqual({ enabled: false, kinds: [...BONUS_KINDS], maxStacks: 2, widthStrength: 3,
      fastFactor: 1.5, slowFactor: 0.7, spawnIntervalSeconds: 5, maxPickups: 3 });
    for (const invalid of [undefined, null, {}, { enabled: 'yes', kinds: ['fast'] },
      { enabled: true, kinds: ['unknown'] }, { enabled: true, kinds: ['fast', 'fast'] },
      { enabled: true, kinds: 'fast' }]) {
      storage.setItem(SETTINGS_KEY, JSON.stringify({ options: { bonuses: invalid, speedPercent: 75 } }));
      expect(loadSettings(storage).options.bonuses).toEqual(defaults);
      expect(loadSettings(storage).options.speedPercent).toBe(75);
    }
    for (const bonuses of [{ enabled: true, kinds: [] }, { enabled: false, kinds: ['slow'] }]) {
      storage.setItem(SETTINGS_KEY, JSON.stringify({ options: { bonuses } }));
      expect(loadSettings(storage).options.bonuses).toEqual({ ...defaults, ...bonuses });
    }
    for (const { key, min, max } of BONUS_OPTIONS) {
      for (const value of [min, max]) {
        storage.setItem(SETTINGS_KEY, JSON.stringify({ options: { bonuses: { ...defaults, [key]: value } } }));
        expect(loadSettings(storage).options.bonuses[key]).toBe(value);
      }
      for (const value of [min - 1, max + 1, null, '2']) {
        storage.setItem(SETTINGS_KEY, JSON.stringify({ options: { bonuses: { ...defaults, [key]: value } } }));
        expect(loadSettings(storage).options.bonuses[key]).toBe(defaults[key]);
      }
    }
  });

  it('defaults missing or invalid arena options without losing other match options', () => {
    const storage = memoryStorage();
    const defaults = defaultSettings();
    const options = { startMode: 'random', aimDurationTicks: 60 };
    storage.setItem(SETTINGS_KEY, JSON.stringify({ ...defaults, options }));
    expect(loadSettings(storage).options).toEqual({ ...defaults.options, ...options, arenaMode: 'walls', obstacles: false });
    storage.setItem(SETTINGS_KEY, JSON.stringify({
      ...defaults, options: { ...options, arenaMode: 'invalid', obstacles: 'true' },
    }));
    expect(loadSettings(storage).options).toEqual({ ...defaults.options, ...options, arenaMode: 'walls', obstacles: false });
    storage.setItem(SETTINGS_KEY, JSON.stringify({
      ...defaults, options: { ...options, arenaMode: 'wrap-around', obstacles: false },
    }));
    expect(loadSettings(storage).options).toEqual({ ...defaults.options, ...options, arenaMode: 'wrap-around', obstacles: false });
  });

  it('validates each gameplay setting independently, using simulation defaults and bounds', () => {
    const storage = memoryStorage();
    const defaults = defaultSettings();
    expect(defaults.options).toEqual({
      startMode: 'toward-center', aimDurationTicks: DEFAULT_AIM_DURATION_TICKS,
      speedPercent: 100, gapSizePercent: 100, gapFrequencyPercent: 100,
      arenaMode: 'walls', obstacles: false,
      bonuses: defaults.options.bonuses,
    });
    expect(GAMEPLAY_SLIDERS).toEqual([
      { key: 'speedPercent', min: 75, max: 200 },
      { key: 'gapSizePercent', min: 60, max: 300 },
      { key: 'gapFrequencyPercent', min: 50, max: 800 },
    ]);
    storage.setItem(SETTINGS_KEY, JSON.stringify({ options: { gapIntervalPercent: 200 } }));
    expect(loadSettings(storage).options.gapFrequencyPercent).toBe(100);
    for (const mode of ['toward-center', 'random', 'aim', 'aim-random']) {
      storage.setItem(SETTINGS_KEY, JSON.stringify({ options: { ...defaults.options, startMode: mode } }));
      expect(loadSettings(storage).options.startMode).toBe(mode);
    }
    for (const invalid of [undefined, null, '', 'aiming', 1]) {
      storage.setItem(SETTINGS_KEY, JSON.stringify({ options: { ...defaults.options, startMode: invalid } }));
      expect(loadSettings(storage).options).toEqual(defaults.options);
    }
    for (const [key, min, max] of [
      ['aimDurationTicks', MIN_AIM_DURATION_TICKS, MAX_AIM_DURATION_TICKS] as const,
      ...GAMEPLAY_SLIDERS.map(({ key, min, max }) => [key, min, max] as const),
    ]) {
      for (const value of [min, max]) {
        storage.setItem(SETTINGS_KEY, JSON.stringify({ options: { ...defaults.options, [key]: value } }));
        expect(loadSettings(storage).options[key]).toBe(value);
      }
      for (const value of [undefined, null, min - 1, max + 1, min + 0.5, '100', {}, -1]) {
        storage.setItem(SETTINGS_KEY, JSON.stringify({
          options: { ...defaults.options, startMode: 'aim-random', [key]: value },
        }));
        expect(loadSettings(storage).options).toEqual({ ...defaults.options, startMode: 'aim-random' });
      }
    }
    storage.setItem(SETTINGS_KEY, JSON.stringify({ options: {} }));
    expect(loadSettings(storage).options).toEqual(defaults.options);
  });

  it('defaults the look to neon when absent or invalid without losing other settings', () => {
    const storage = memoryStorage();
    const { look: _look, ...saved } = defaultSettings();
    void _look;
    expect(loadSettings(storage).look).toBe('neon');
    storage.setItem(SETTINGS_KEY, JSON.stringify({ ...saved, glow: 'off', performance: 'low' }));
    expect(loadSettings(storage)).toEqual({ ...saved, glow: 'off', performance: 'low', look: 'neon' });
    storage.setItem(SETTINGS_KEY, JSON.stringify({ ...saved, glow: 'off', performance: 'low', look: 'unknown' }));
    expect(loadSettings(storage)).toEqual({ ...saved, glow: 'off', performance: 'low', look: 'neon' });
  });

  it('defaults missing or invalid glow and performance independently', () => {
    const storage = memoryStorage();
    const defaults = defaultSettings();
    expect(defaults).toMatchObject({ glow: 'high', performance: 'high' });
    for (const glow of ['off', 'low', 'high'] as const) {
      storage.setItem(SETTINGS_KEY, JSON.stringify({ ...defaults, glow }));
      expect(loadSettings(storage).glow).toBe(glow);
    }
    // Saved by earlier versions, where 'medium' was a glow level.
    storage.setItem(SETTINGS_KEY, JSON.stringify({ ...defaults, glow: 'medium' }));
    expect(loadSettings(storage).glow).toBe('high');
    for (const performance of ['low', 'medium', 'high'] as const) {
      storage.setItem(SETTINGS_KEY, JSON.stringify({ ...defaults, performance }));
      expect(loadSettings(storage).performance).toBe(performance);
    }
    for (const invalid of [undefined, null, '', 'ultra', 0, false, {}]) {
      storage.setItem(SETTINGS_KEY, JSON.stringify({ ...defaults, glow: invalid, performance: 'low' }));
      expect(loadSettings(storage)).toMatchObject({ glow: 'high', performance: 'low' });
      storage.setItem(SETTINGS_KEY, JSON.stringify({ ...defaults, glow: 'off', performance: invalid }));
      expect(loadSettings(storage)).toMatchObject({ glow: 'off', performance: 'high' });
    }
  });

  it('applies each look to the document root', () => {
    const root = { setAttribute: vi.fn() } as unknown as HTMLElement;
    applyLook('oldschool', root);
    applyLook('neon', root);
    expect(root.setAttribute).toHaveBeenNthCalledWith(1, 'data-look', 'oldschool');
    expect(root.setAttribute).toHaveBeenNthCalledWith(2, 'data-look', 'neon');
  });

  it('uses defaults for malformed storage', () => {
    const storage = memoryStorage();
    storage.setItem(SETTINGS_KEY, '{');
    expect(loadSettings(storage)).toEqual(defaultSettings());
  });
});
