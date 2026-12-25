import type { BonusKind } from '../sim/types';

type Tone = {
  type: OscillatorType;
  frequencies: readonly [number, number, number];
  duration: number;
};

/** Good pickups rise; bad pickups fall or buzz. Clear board uses filtered noise. */
const TONES: Record<Exclude<BonusKind, 'clear-board'>, Tone> = {
  fast: { type: 'triangle', frequencies: [520, 780, 1170], duration: 0.15 },
  thin: { type: 'sine', frequencies: [700, 880, 1400], duration: 0.13 },
  'big-gaps': { type: 'triangle', frequencies: [400, 600, 800], duration: 0.21 },
  slow: { type: 'sine', frequencies: [660, 440, 290], duration: 0.2 },
  thick: { type: 'sawtooth', frequencies: [320, 240, 160], duration: 0.19 },
  'small-gaps': { type: 'square', frequencies: [600, 450, 300], duration: 0.13 },
  'inverted-controls': { type: 'triangle', frequencies: [700, 350, 520], duration: 0.2 },
  '90-degree-steering': { type: 'square', frequencies: [480, 320, 240], duration: 0.16 },
  drunk: { type: 'sawtooth', frequencies: [420, 270, 360], duration: 0.23 },
};

const PEAK = 0.045;
const SILENT = 0.0001;
const ATTACK = 0.005;

/** Caller guards unlock, mute and context state. One finite envelope per event. */
export function playPickup(context: AudioContext, kind: BonusKind): void {
  const start = context.currentTime;
  const duration = kind === 'clear-board' ? 0.24 : TONES[kind].duration;
  const gain = context.createGain();
  gain.gain.setValueAtTime(SILENT, start);
  gain.gain.linearRampToValueAtTime(PEAK, start + ATTACK);
  gain.gain.exponentialRampToValueAtTime(SILENT, start + duration);
  gain.connect(context.destination);

  if (kind === 'clear-board') {
    const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * duration), context.sampleRate);
    const samples = buffer.getChannelData(0);
    let seed = 0x12345678;
    for (let i = 0; i < samples.length; i++) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      samples[i] = (seed >>> 0) / 0x80000000 - 1;
    }
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    source.buffer = buffer;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1800, start);
    filter.frequency.exponentialRampToValueAtTime(300, start + duration);
    source.connect(filter);
    filter.connect(gain);
    source.start(start);
    source.stop(start + duration);
    return;
  }

  const tone = TONES[kind];
  const oscillator = context.createOscillator();
  oscillator.type = tone.type;
  oscillator.frequency.setValueAtTime(tone.frequencies[0], start);
  oscillator.frequency.exponentialRampToValueAtTime(tone.frequencies[1], start + duration / 2);
  oscillator.frequency.exponentialRampToValueAtTime(tone.frequencies[2], start + duration);
  oscillator.connect(gain);
  oscillator.start(start);
  oscillator.stop(start + duration);
}
