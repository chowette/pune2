import type { ReadonlySimState, SimEvent, Vec3 } from '../sim/types';

export type RenderGlow = 'off' | 'low' | 'high';
export type RenderPerformance = 'low' | 'medium' | 'high';
export type RenderLook = 'neon' | 'oldschool';

export interface Renderer<Point = Vec3> {
  /**
   * Interpolate previous to current using alpha in [0, 1].
   * Consumers handle round changes without mutating either snapshot.
   * Events must be delivered only once, even if frames outnumber ticks.
   */
  render(
    previous: ReadonlySimState<Point>,
    current: ReadonlySimState<Point>,
    alpha: number,
    events: readonly SimEvent[],
  ): void;
  setGlow(glow: RenderGlow): void;
  setPerformance(performance: RenderPerformance): void;
  setLook(look: RenderLook): void;
  /** Discard geometry newer than tick, including after same-frame re-simulation. */
  rollbackTo?(tick: number): void;
  dispose(): void;
}
