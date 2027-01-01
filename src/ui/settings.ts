import { DEFAULT_BINDINGS } from '../input/default-bindings';
import type { RenderLook } from '../render/types';
import { BONUS_KINDS } from '../sim/bonuses/types';
import {
  DEFAULT_AIM_DURATION_TICKS, DEFAULT_GAMEPLAY_PERCENT, MAX_AIM_DURATION_TICKS,
  MAX_GAP_FREQUENCY_PERCENT, MAX_GAP_SIZE_PERCENT, MAX_SPEED_PERCENT, MIN_AIM_DURATION_TICKS,
  MIN_GAP_FREQUENCY_PERCENT, MIN_GAP_SIZE_PERCENT, MIN_PLAYERS, MIN_SPEED_PERCENT,
} from '../sim/constants';
import type { Binding, GamepadControl, PlayerSlot } from '../sim/types';
import type { BonusKind } from '../sim/types';
import { PLAYER_COLORS } from './palette';
import type { Settings } from './types';

export const SETTINGS_KEY = 'pune2.settings.v1';

export const BONUS_OPTIONS = [
  { key: 'maxStacks', min: 1, max: 5, step: 1, default: 2 },
  { key: 'widthStrength', min: 1, max: 4, step: 0.1, default: 3 },
  { key: 'fastFactor', min: 1, max: 2, step: 0.1, default: 1.5 },
  { key: 'slowFactor', min: 0.5, max: 1, step: 0.1, default: 0.7 },
  { key: 'spawnIntervalSeconds', min: 1, max: 30, step: 1, default: 5 },
  { key: 'maxPickups', min: 1, max: 10, step: 1, default: 3 },
] as const;

export function validBonusValue(value: unknown, min: number, max: number, step: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
    && Math.abs((value - min) / step - Math.round((value - min) / step)) < 1e-8;
}

const BONUS_DEFAULTS = {
  maxStacks: 2, widthStrength: 3, fastFactor: 1.5, slowFactor: 0.7,
  spawnIntervalSeconds: 5, maxPickups: 3,
};

/** Shared by the menu and future Gameplay presets. */
export const GAMEPLAY_SLIDERS = [
  { key: 'speedPercent', min: MIN_SPEED_PERCENT, max: MAX_SPEED_PERCENT },
  { key: 'gapSizePercent', min: MIN_GAP_SIZE_PERCENT, max: MAX_GAP_SIZE_PERCENT },
  { key: 'gapFrequencyPercent', min: MIN_GAP_FREQUENCY_PERCENT, max: MAX_GAP_FREQUENCY_PERCENT },
] as const;

export function validGameplayValue(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

export function defaultSettings(): Settings {
  return {
    slots: DEFAULT_BINDINGS.map((binding, index) => ({
      active: index < MIN_PLAYERS,
      name: `Player ${index + 1}`,
      color: PLAYER_COLORS[index],
      binding: { ...binding },
    })),
    options: {
      startMode: 'toward-center',
      aimDurationTicks: DEFAULT_AIM_DURATION_TICKS,
      speedPercent: DEFAULT_GAMEPLAY_PERCENT,
      gapSizePercent: DEFAULT_GAMEPLAY_PERCENT,
      gapFrequencyPercent: DEFAULT_GAMEPLAY_PERCENT,
      arenaMode: 'walls',
      obstacles: false,
      bonuses: { enabled: false, kinds: [...BONUS_KINDS], ...BONUS_DEFAULTS },
    },
    glow: 'high',
    performance: 'high',
    look: 'neon',
    layout: 'auto',
    sound: true,
    netMode: 'rollback',
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validBonuses(value: unknown): value is { enabled: boolean; kinds: BonusKind[] } {
  return isRecord(value) && typeof value.enabled === 'boolean' && Array.isArray(value.kinds)
    && value.kinds.every((kind: unknown) => typeof kind === 'string' && BONUS_KINDS.some((known) => known === kind))
    && new Set(value.kinds).size === value.kinds.length;
}

function loadBonuses(value: unknown, defaults: Settings['options']['bonuses']): Settings['options']['bonuses'] {
  if (!validBonuses(value)) return defaults;
  const saved = value as unknown as Record<string, unknown>;
  const bonuses = { ...defaults, enabled: value.enabled, kinds: value.kinds };
  for (const { key, min, max, step } of BONUS_OPTIONS) {
    bonuses[key] = validBonusValue(saved[key], min, max, step) ? saved[key] : defaults[key];
  }
  return bonuses;
}

function isGamepadControl(value: unknown): value is GamepadControl {
  if (!isRecord(value) || !Number.isInteger(value.index) || (value.index as number) < 0) return false;
  return value.kind === 'button'
    || (value.kind === 'axis' && (value.direction === -1 || value.direction === 1));
}

function isBinding(value: unknown): value is Binding {
  if (!isRecord(value)) return false;
  if (value.kind === 'phone') return true;
  if (value.kind === 'key') return typeof value.left === 'string' && typeof value.right === 'string';
  return value.kind === 'gamepad' && Number.isInteger(value.gamepadIndex)
    && (value.gamepadIndex as number) >= 0
    && isGamepadControl(value.left) && isGamepadControl(value.right);
}

function isSlot(value: unknown): value is PlayerSlot {
  return isRecord(value) && typeof value.active === 'boolean' && typeof value.name === 'string'
    && typeof value.color === 'string' && isBinding(value.binding);
}

/** Missing or malformed saved values fall back to the corresponding defaults. */
export function loadSettings(storage: Pick<Storage, 'getItem'> = localStorage): Settings {
  const defaults = defaultSettings();
  try {
    const raw = storage.getItem(SETTINGS_KEY);
    if (raw === null) return defaults;
    const saved: unknown = JSON.parse(raw);
    if (!isRecord(saved)) return defaults;
    const options = isRecord(saved.options) ? saved.options : {};
    const startMode = options.startMode;
    const aimDurationTicks = options.aimDurationTicks;
    const gameplay = { ...defaults.options };
    for (const { key, min, max } of GAMEPLAY_SLIDERS) {
      const value = options[key];
      gameplay[key] = validGameplayValue(value, min, max) ? value : defaults.options[key];
    }
    return {
      slots: Array.isArray(saved.slots) && saved.slots.length === defaults.slots.length
        && saved.slots.every(isSlot) ? saved.slots : defaults.slots,
      options: {
        ...gameplay,
        startMode: startMode === 'toward-center' || startMode === 'random'
          || startMode === 'aim' || startMode === 'aim-random'
          ? startMode : defaults.options.startMode,
        aimDurationTicks: validGameplayValue(aimDurationTicks, MIN_AIM_DURATION_TICKS, MAX_AIM_DURATION_TICKS)
          ? aimDurationTicks : defaults.options.aimDurationTicks,
        arenaMode: options.arenaMode === 'walls' || options.arenaMode === 'wrap-around'
          ? options.arenaMode : defaults.options.arenaMode,
        obstacles: typeof options.obstacles === 'boolean' ? options.obstacles : defaults.options.obstacles,
        bonuses: loadBonuses(options.bonuses, defaults.options.bonuses),
      },
      glow: saved.glow === 'off' || saved.glow === 'low' || saved.glow === 'high'
        ? saved.glow : defaults.glow,
      performance: saved.performance === 'low' || saved.performance === 'medium' || saved.performance === 'high'
        ? saved.performance : defaults.performance,
      look: saved.look === 'oldschool' || saved.look === 'neon' ? saved.look : 'neon',
      layout: saved.layout === 'desktop' || saved.layout === 'phone' || saved.layout === 'tablet'
        ? saved.layout : 'auto',
      sound: typeof saved.sound === 'boolean' ? saved.sound : defaults.sound,
      netMode: saved.netMode === 'host' || saved.netMode === 'rollback' ? saved.netMode : defaults.netMode,
      ...(saved.language === 'en' || saved.language === 'fr' ? { language: saved.language } : {}),
    };
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: Settings, storage: Pick<Storage, 'setItem'> = localStorage): void {
  storage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

/** Apply only to the document root; this choice is never simulation data. */
export function applyLook(look: RenderLook, root: HTMLElement): void {
  root.setAttribute('data-look', look);
}
