import type { MenuCue } from '../ui/types';

/** A cue is one oscillator through one gain envelope; later notes retune the same oscillator. */
interface CueSpec {
  type: OscillatorType;
  /** Frequencies in Hz, played in equal slices of `duration`. */
  notes: readonly number[];
  /** Seconds. */
  duration: number;
}

/** Peak gain is low: cues accompany a game, not lead it. */
const CUE_GAIN = 0.08;
const ATTACK = 0.005;
const SILENT = 0.0001;

export const CUE_SPECS: Readonly<Record<MenuCue, CueSpec>> = {
  move: { type: 'triangle', notes: [660], duration: 0.06 },
  up: { type: 'sine', notes: [880], duration: 0.08 },
  down: { type: 'sine', notes: [440], duration: 0.08 },
  confirm: { type: 'triangle', notes: [660, 990], duration: 0.12 },
  back: { type: 'triangle', notes: [660, 440], duration: 0.12 },
};

/** Schedule one cue now; callers guard for a running context. */
export function playCue(context: AudioContext, cue: MenuCue): void {
  const { type, notes, duration } = CUE_SPECS[cue];
  const start = context.currentTime;
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = type;
  notes.forEach((frequency, index) => {
    oscillator.frequency.setValueAtTime(frequency, start + (duration * index) / notes.length);
  });
  gain.gain.setValueAtTime(SILENT, start);
  gain.gain.linearRampToValueAtTime(CUE_GAIN, start + ATTACK);
  gain.gain.exponentialRampToValueAtTime(SILENT, start + duration);
  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start(start);
  oscillator.stop(start + duration);
}
