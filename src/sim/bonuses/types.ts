import type { BonusKind, WormState } from '../types';

export const BONUS_KINDS = [
  'fast', 'slow', 'thin', 'thick', 'big-gaps', 'small-gaps',
  'inverted-controls', '90-degree-steering', 'drunk', 'clear-board',
] as const satisfies readonly BonusKind[];

export const BONUS_CLASS: Record<BonusKind, 'good' | 'bad' | 'global'> = {
  fast: 'good', slow: 'bad', thin: 'good', thick: 'bad',
  'big-gaps': 'good', 'small-gaps': 'bad', 'inverted-controls': 'bad',
  '90-degree-steering': 'bad', drunk: 'bad', 'clear-board': 'global',
};

/** Global bonuses target everyone for pulses; their board action is separate. */
export function bonusTargets(kind: BonusKind, picker: number, worms: readonly WormState[]): WormState[] {
  return worms.filter((worm) => worm.alive && (
    BONUS_CLASS[kind] === 'global'
    || (BONUS_CLASS[kind] === 'good' ? worm.slot === picker : worm.slot !== picker)
  ));
}

export interface EffectModifiers {
  speed: number;
  width: number;
  gap: number;
  inverted: boolean;
  quarterTurns: boolean;
  drunk: boolean;
}

export const STACK_MODE: 'stack' | 'refresh' = 'stack';
