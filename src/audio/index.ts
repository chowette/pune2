import type { ReadonlySimState, SimEvent } from '../sim/types';
import { colorHue } from '../ui/hue';
import type { MenuCue } from '../ui/types';
import { nearestNamedColor } from './color-voice';
import { playCue } from './cues';
import { playPickup } from './pickups';
import { sounds } from './sounds';
import type { GameAudio } from './types';

/** Seconds of `AudioContext.currentTime` before the same cue may sound again (key auto-repeat). */
const CUE_MIN_INTERVAL = 0.05;

type Sound = keyof typeof sounds;
type SoundLoader = (url: string, context: AudioContext) => Promise<AudioBuffer>;

export interface AudioOptions {
  /** Injection points also allow audio to be tested without browser hardware. */
  createContext?: () => AudioContext;
  loadSound?: SoundLoader;
  gestureTarget?: EventTarget | null;
  random?: () => number;
}

async function loadSound(url: string, context: AudioContext): Promise<AudioBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return context.decodeAudioData(await response.arrayBuffer());
}

/** Audio is initialized during the first gesture, or explicitly via unlock(). */
export function createGameAudio(options: AudioOptions = {}): GameAudio {
  const target = options.gestureTarget === undefined
    ? (typeof window === 'undefined' ? null : window)
    : options.gestureTarget;
  const loader = options.loadSound ?? loadSound;
  const random = options.random ?? Math.random;
  const soundNames = Object.keys(sounds) as Sound[];
  const buffers: Record<Sound, AudioBuffer[]> = {
    death: [], gap: [], red: [], yellow: [], green: [], cyan: [], blue: [], purple: [],
  };
  // A touch counts as a user activation only when it ends, so both ends of a press are needed.
  const gestures = ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'keydown'] as const;
  let context: AudioContext | undefined;
  let initialization: Promise<void> | undefined;
  let disposed = false;
  let muted = false;
  const lastCue = new Map<MenuCue, number>();

  function removeGestureListeners(): void {
    for (const gesture of gestures) target?.removeEventListener(gesture, onGesture);
  }

  async function unlock(): Promise<void> {
    if (disposed) return;
    if (initialization) return initialization;
    try {
      context = (options.createContext ?? (() => new AudioContext()))();
      const current = context;
      // Call resume synchronously within the gesture, before awaiting anything.
      const resumed = current.resume().catch(() => undefined);
      initialization = Promise.all(soundNames.map(async (sound) => {
        const loaded = await Promise.all(sounds[sound].map(async (path) => {
          try {
            return await loader(`${import.meta.env.BASE_URL}sounds/${path}`, current);
          } catch {
            if (!disposed) console.warn(`Unable to load sound: ${path}`);
            return undefined;
          }
        }));
        if (!disposed) buffers[sound] = loaded.filter((buffer) => buffer !== undefined);
      })).then(async () => { await resumed; });
      return initialization;
    } catch {
      // Web Audio may be unavailable; the game can continue silently.
    }
  }

  function onGesture(): void {
    // Escape, modifier keys and the start of a touch are not user activations: a context
    // created or resumed then stays blocked and logs an autoplay warning.
    if (globalThis.navigator?.userActivation?.hasBeenActive === false) return;
    // The browser may refuse the first resume, or interrupt the context later: retry each time.
    if (context && context.state !== 'running') void context.resume().catch(() => undefined);
    void unlock();
  }

  for (const gesture of gestures) target?.addEventListener(gesture, onGesture);

  return {
    unlock,
    setMuted(value: boolean): void {
      if (muted && !value) lastCue.clear();
      muted = value;
    },
    play(events: readonly SimEvent[], state?: ReadonlySimState): void {
      if (muted || disposed || !context || context.state !== 'running') return;
      const finalBatch = events.some((event) => event.type === 'match-end');
      for (const event of events) {
        if (event.type === 'pickup') {
          try {
            playPickup(context, event.kind);
          } catch {
            // A stopped or unavailable audio device must not interrupt the game.
          }
          continue;
        }
        let sound: Sound | undefined = event.type === 'death' ? 'death'
          : event.type === 'gap-crossed' ? 'gap' : undefined;
        const winner = event.type === 'match-end' ? event.winner
          : event.type === 'round-end' && !finalBatch ? event.survivor : null;
        if (winner !== null) {
          const color = state?.config.slots[winner]?.color;
          if (color !== undefined) sound = nearestNamedColor(colorHue(color));
        }
        if (!sound || buffers[sound].length === 0) continue;
        const pool = buffers[sound];
        const buffer = pool[Math.floor(random() * pool.length)];
        try {
          const source = context.createBufferSource();
          source.buffer = buffer;
          source.connect(context.destination);
          source.start();
        } catch {
          // A stopped or unavailable audio device must not interrupt the game.
        }
      }
    },
    cue(cue: MenuCue): void {
      if (muted || disposed || !context || context.state !== 'running') return;
      const now = context.currentTime;
      const previous = lastCue.get(cue);
      if (previous !== undefined && now - previous < CUE_MIN_INTERVAL) return;
      try {
        playCue(context, cue);
        lastCue.set(cue, now);
      } catch {
        // A stopped or unavailable audio device must not interrupt the menu.
      }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      removeGestureListeners();
      if (context) void context.close().catch(() => undefined);
    },
  };
}
