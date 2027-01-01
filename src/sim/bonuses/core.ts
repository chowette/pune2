import { HEAD_RADIUS, TICK_RATE, TRAIL_WIDTH } from '../constants';
import type { BonusKind, BonusOptions, WormState } from '../types';
import {
  BIG_GAPS_FACTOR, BONUS_DURATION_TICKS, FAST_FACTOR, SLOW_FACTOR, SMALL_GAPS_FACTOR,
  DEFAULT_MAX_STACKS, MAX_WIDTH_FACTOR, MIN_WIDTH_FACTOR, THICK_FACTOR,
} from './constants';
import { STACK_MODE } from './types';
import type { EffectModifiers } from './types';

const numeric = new Set<BonusKind>(['fast', 'slow', 'thick', 'thin', 'big-gaps', 'small-gaps']);

function factorFor(kind: BonusKind, options: BonusOptions): number {
  switch (kind) {
    case 'fast': return options.fastFactor ?? FAST_FACTOR;
    case 'slow': return options.slowFactor ?? SLOW_FACTOR;
    case 'thick': return options.widthStrength ?? THICK_FACTOR;
    case 'thin': return 1 / (options.widthStrength ?? THICK_FACTOR);
    case 'big-gaps': return BIG_GAPS_FACTOR;
    case 'small-gaps': return SMALL_GAPS_FACTOR;
    default: return 1;
  }
}

/** Every numeric pickup contributes its own factor while its timer is active. */
export function modifiers(worm: WormState): EffectModifiers {
  const result = { speed: 1, width: 1, gap: 1, inverted: false, quarterTurns: false, drunk: false };
  for (const effect of worm.effects) {
    if (effect.ticksLeft <= 0) continue;
    const factor = effect.factor ?? factorFor(effect.kind, {});
    if (effect.kind === 'fast' || effect.kind === 'slow') result.speed *= factor;
    if (effect.kind === 'thick' || effect.kind === 'thin') result.width *= factor;
    if (effect.kind === 'big-gaps' || effect.kind === 'small-gaps') result.gap *= factor;
    if (effect.kind === 'inverted-controls') result.inverted = true;
    if (effect.kind === '90-degree-steering') result.quarterTurns = true;
    if (effect.kind === 'drunk') result.drunk = true;
  }
  if (result.width < MIN_WIDTH_FACTOR) result.width = MIN_WIDTH_FACTOR;
  if (result.width > MAX_WIDTH_FACTOR) result.width = MAX_WIDTH_FACTOR;
  return result;
}

function retargetSize(worm: WormState): void {
  const factor = modifiers(worm).width;
  if (worm.sizeRamp?.targetFactor === factor) return;
  if (worm.width === TRAIL_WIDTH * factor && worm.headRadius === HEAD_RADIUS * factor) {
    delete worm.sizeRamp;
    return;
  }
  worm.sizeRamp = {
    startWidth: worm.width, startHeadRadius: worm.headRadius, targetFactor: factor, elapsed: 0,
  };
}

function advanceSize(worm: WormState): void {
  const ramp = worm.sizeRamp;
  if (!ramp) return;
  ramp.elapsed += 1;
  const fraction = ramp.elapsed / (TICK_RATE / 2);
  worm.width = ramp.startWidth + (TRAIL_WIDTH * ramp.targetFactor - ramp.startWidth) * fraction;
  worm.headRadius = ramp.startHeadRadius + (HEAD_RADIUS * ramp.targetFactor - ramp.startHeadRadius) * fraction;
  if (ramp.elapsed >= TICK_RATE / 2) delete worm.sizeRamp;
}

export function applyEffect(
  worm: WormState, kind: BonusKind, mode: 'stack' | 'refresh' = STACK_MODE,
  duration = BONUS_DURATION_TICKS, options: BonusOptions = {},
): void {
  const existing = worm.effects.filter((effect) => effect.kind === kind && effect.ticksLeft > 0);
  if (numeric.has(kind)) {
    if (existing.length >= (options.maxStacks ?? DEFAULT_MAX_STACKS)) {
      if (mode === 'stack') return;
      const oldest = existing.reduce((a, b) => a.ticksLeft <= b.ticksLeft ? a : b);
      worm.effects.splice(worm.effects.indexOf(oldest), 1);
    }
    worm.effects.push({ kind, ticksLeft: duration, factor: factorFor(kind, options) });
  } else if (existing.length) {
    existing[0].ticksLeft = mode === 'stack' ? existing[0].ticksLeft + duration : duration;
  } else worm.effects.push({ kind, ticksLeft: duration });
  retargetSize(worm);
}

export function expireEffects(worms: readonly WormState[]): void {
  for (const worm of worms) {
    // A dead worm stays on the board at the size it died with.
    if (!worm.alive) continue;
    for (const effect of worm.effects) effect.ticksLeft -= 1;
    worm.effects = worm.effects.filter((effect) => effect.ticksLeft > 0);
    retargetSize(worm);
    advanceSize(worm);
  }
}
