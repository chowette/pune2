import type { ReadonlySimState, Vec3 } from '../sim/types';
import type { BonusOptions, MatchConfig, PlayerSlot } from '../sim/types';
import type { RenderGlow, RenderLook, RenderPerformance } from '../render/types';
import type { Language } from '../i18n';
import type { NetMode } from '../net/protocol';
import type { LayoutSetting } from './touch/layout';

type MatchOptions = Pick<MatchConfig,
  'startMode' | 'aimDurationTicks' | 'speedPercent' | 'gapSizePercent' | 'gapFrequencyPercent'
  | 'arenaMode' | 'obstacles' | 'bonuses'>;

/** Bindings live on each slot, alongside its name, color and activation. */
export interface Settings {
  slots: PlayerSlot[];
  options: { -readonly [K in keyof MatchOptions]-?: MatchOptions[K] } & {
    bonuses: MatchConfig['bonuses'] & Required<BonusOptions>;
  };
  glow: RenderGlow;
  performance: RenderPerformance;
  look: RenderLook;
  layout: LayoutSetting;
  sound: boolean;
  netMode: NetMode;
  language?: Language;
}

/** Menu sound cues: a focus move, a value increase or decrease, an activation and a step back. */
export type MenuCue = 'move' | 'up' | 'down' | 'confirm' | 'back';

/** Sections read settings into their controls and write back only their own part. */
export interface MenuSection {
  /** Mount this section in its own options panel rather than Controls. */
  readonly panel?: string;
  mount(root: HTMLElement): void;
  /** Optional room invitation above the player cards. */
  mountInvite?(parent: HTMLElement): void;
  mountCards?(slots: readonly HTMLElement[], note: HTMLElement): void;
  read(settings: Settings): void;
  relabel?(): void;
  write(settings: Settings): Settings;
  setReadOnly(readOnly: boolean): void;
}

export interface Hud<Point = Vec3> {
  update(state: ReadonlySimState<Point>): void;
  dispose(): void;
}
