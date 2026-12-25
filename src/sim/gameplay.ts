import {
  DEFAULT_GAMEPLAY_PERCENT, GAP_INTERVAL_MAX_TICKS, GAP_INTERVAL_MIN_TICKS, GAP_LENGTH,
  MAX_GAP_FREQUENCY_PERCENT, MAX_GAP_SIZE_PERCENT, MAX_SPEED_PERCENT,
  MIN_GAP_FREQUENCY_PERCENT, MIN_GAP_SIZE_PERCENT, MIN_SOLID_TICKS, MIN_SPEED_PERCENT, TURN_RATE, WORM_SPEED,
} from './constants';
import type { MatchConfig } from './types';

function factor(value: number | undefined, min: number, max: number): number {
  const percent = value === undefined || Number.isNaN(value) ? DEFAULT_GAMEPLAY_PERCENT : value;
  return (percent < min ? min : percent > max ? max : percent) / 100;
}

function solidTicks(base: number, frequency: number): number {
  const ticks = (base / frequency + 0.5) | 0;
  return ticks < MIN_SOLID_TICKS ? MIN_SOLID_TICKS : ticks;
}

/** Resolve options without modifying the config that is recorded in replay hashes. */
export function resolveGameplay(config: MatchConfig): {
  speed: number;
  turnRate: number;
  gapLength: number;
  gapIntervalMinTicks: number;
  gapIntervalMaxTicks: number;
} {
  const speed = factor(config.speedPercent, MIN_SPEED_PERCENT, MAX_SPEED_PERCENT);
  const gap = factor(config.gapSizePercent, MIN_GAP_SIZE_PERCENT, MAX_GAP_SIZE_PERCENT);
  const frequency = factor(config.gapFrequencyPercent, MIN_GAP_FREQUENCY_PERCENT, MAX_GAP_FREQUENCY_PERCENT);
  return {
    speed: WORM_SPEED * speed,
    turnRate: TURN_RATE * speed,
    gapLength: GAP_LENGTH * gap,
    gapIntervalMinTicks: solidTicks(GAP_INTERVAL_MIN_TICKS, frequency),
    gapIntervalMaxTicks: solidTicks(GAP_INTERVAL_MAX_TICKS, frequency),
  };
}
