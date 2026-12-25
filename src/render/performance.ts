import type { RenderPerformance } from './types';

/** Presentation budgets, independent of the simulation and display density. */
export const PERFORMANCE = {
  low: { resolution: 0.5, deathParticles: 6, gapParticles: 3 },
  medium: { resolution: 0.75, deathParticles: 14, gapParticles: 7 },
  high: { resolution: 1, deathParticles: 24, gapParticles: 12 },
} satisfies Record<RenderPerformance, { resolution: number; deathParticles: number; gapParticles: number }>;

export function pixelRatio(performance: RenderPerformance, devicePixelRatio: number): number {
  return Math.min(Math.max(devicePixelRatio || 1, 1), 2) * PERFORMANCE[performance].resolution;
}
