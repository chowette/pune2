import type { ReadonlySimState } from '../sim/types';

export const DEATH_FADE_MS = 1500;
export const DEAD_GREY = '#808080';
export const DEATH_GREY_MIX = 0.65;

/** Tracks only rendered deaths, so a rollback to alive cancels the fade. */
export class DeathFade {
  private readonly deaths = new Map<number, number>();
  private round = -1;

  constructor(private readonly clock: () => number = () => performance.now()) {}

  update(state: ReadonlySimState): Map<number, number> {
    if (state.round !== this.round) {
      this.deaths.clear();
      this.round = state.round;
    }
    const now = this.clock();
    const slots = new Set(state.worms.map((worm) => worm.slot));
    for (const slot of this.deaths.keys()) {
      if (!slots.has(slot)) this.deaths.delete(slot);
    }
    const amounts = new Map<number, number>();
    for (const worm of state.worms) {
      if (worm.alive) {
        this.deaths.delete(worm.slot);
        amounts.set(worm.slot, 0);
      } else {
        if (!this.deaths.has(worm.slot)) this.deaths.set(worm.slot, now);
        const elapsed = now - this.deaths.get(worm.slot)!;
        amounts.set(worm.slot, DEATH_GREY_MIX * Math.max(0, Math.min(1, elapsed / DEATH_FADE_MS)));
      }
    }
    return amounts;
  }

  reset(): void {
    this.deaths.clear();
    this.round = -1;
  }
}

/** Dim neon by the same grey mix used for the head and trail colors. */
export function deathGlow(amount: number): number {
  return 1 - 0.75 * amount;
}
