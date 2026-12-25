import type { SimState } from '../types';

/** A pickup is processed after this tick's trails were appended. */
export function clearBoard(state: SimState): void {
  state.clearedBeforeTick = state.tick + 1;
}
