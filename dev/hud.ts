import { createFixture as createBaseFixture } from './fixtures';
import { defaultSettings } from '../src/ui/settings';

/** Six independent slots, with match totals covering every decimal digit. */
export function createFixture() {
  const state = createBaseFixture();
  const slots = defaultSettings().slots.map((slot) => ({ ...slot, active: true }));
  return {
    ...state,
    config: { ...state.config, slots },
    worms: slots.map((_, slot) => ({
      ...state.worms[slot % state.worms.length],
      slot,
      score: slot * 2,
      gapsCrossed: slot * 2 + 1,
      distance: 123 + slot * 111,
    })),
  };
}
