import { describe, expect, it } from 'vitest';
import { createFixture } from '../../../dev/fixtures';
import { clearBoard } from '../../../src/sim/bonuses/world-effects';

describe('clear board', () => {
  it('hides the pickup tick and supports two clears in one round', () => {
    const state = createFixture();
    state.tick = 144;
    clearBoard(state);
    expect(state.clearedBeforeTick).toBe(145);
    expect(state.trails.filter((trail) => trail.tick >= state.clearedBeforeTick)).toEqual([]);
    state.tick = 200;
    clearBoard(state);
    expect(state.clearedBeforeTick).toBe(201);
    expect(state.gates.filter((gate) => gate.tick >= state.clearedBeforeTick)).toEqual([]);
  });

  it('removes the remains of dead worms only', () => {
    const state = createFixture();
    state.worms[0].alive = false;
    clearBoard(state);
    expect(state.worms.map((worm) => worm.cleared ?? false)).toEqual(state.worms.map((_, index) => index === 0));
  });
});
