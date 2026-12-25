import type { MatchInputs } from '../sim/types';

export type { Binding, GamepadControl, MatchInputs, TickInput } from '../sim/types';
export { INPUT_LEFT, INPUT_RIGHT } from '../sim/types';

export interface InputSource {
  /** Snapshot held controls for the next tick, indexed by match slot. */
  read(): MatchInputs;
  dispose(): void;
}
