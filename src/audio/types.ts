import type { ReadonlySimState, SimEvent } from '../sim/types';
import type { MenuCue } from '../ui/types';

export interface GameAudio {
  /** Called following a user gesture; safe to call more than once. */
  unlock(): Promise<void>;
  /** Mute or unmute all future match sounds and menu cues. */
  setMuted(muted: boolean): void;
  play(events: readonly SimEvent[], state?: ReadonlySimState): void;
  /** Short synthesized menu sound; silent until unlocked, and repeats of one cue within 50 ms are dropped. */
  cue(cue: MenuCue): void;
  dispose(): void;
}
