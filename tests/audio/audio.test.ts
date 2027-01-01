import { readdirSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import { createGameAudio } from '../../src/audio';
import { sounds } from '../../src/audio/sounds';
import { BONUS_KINDS } from '../../src/sim/bonuses/types';
import { hueColor } from '../../src/ui/hue';
import type { SimEvent } from '../../src/sim/types';

const death: SimEvent = { type: 'death', tick: 1, worm: 0, cause: { kind: 'wall' } };
const gap: SimEvent = { type: 'gap-crossed', tick: 1, worm: 1, gateOwner: 0 };
const events: SimEvent[] = [
  death,
  gap,
  { type: 'round-end', tick: 1, survivor: 1 },
];
const paths = Object.values(sounds).flat();
const urlFor = (path: string) => `${import.meta.env.BASE_URL}sounds/${path}`;

interface FakeOscillator {
  type: string;
  frequency: Record<'setValueAtTime' | 'exponentialRampToValueAtTime', ReturnType<typeof vi.fn>>;
  connect: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
}
interface FakeGain {
  gain: Record<'setValueAtTime' | 'linearRampToValueAtTime' | 'exponentialRampToValueAtTime', ReturnType<typeof vi.fn>>;
  connect: ReturnType<typeof vi.fn>;
}

function fakeContext() {
  const sources: { buffer: AudioBuffer | null; connect: ReturnType<typeof vi.fn>;
    start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[] = [];
  const oscillators: FakeOscillator[] = [];
  const gains: FakeGain[] = [];
  const filters: { type: string; frequency: FakeOscillator['frequency']; connect: ReturnType<typeof vi.fn> }[] = [];
  const context = {
    state: 'running',
    currentTime: 0,
    sampleRate: 44100,
    destination: {},
    createOscillator: vi.fn(() => {
      const oscillator: FakeOscillator = {
        type: 'sine', frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
        connect: vi.fn(), start: vi.fn(), stop: vi.fn(),
      };
      oscillators.push(oscillator);
      return oscillator;
    }),
    createBuffer: vi.fn((_channels: number, length: number) => ({
      getChannelData: () => new Float32Array(length),
    })),
    createBiquadFilter: vi.fn(() => {
      const filter = { type: '', frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
        connect: vi.fn() };
      filters.push(filter);
      return filter;
    }),
    createGain: vi.fn(() => {
      const gain: FakeGain = {
        gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
        connect: vi.fn(),
      };
      gains.push(gain);
      return gain;
    }),
    resume: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    createBufferSource: vi.fn(() => {
      const source = { buffer: null, connect: vi.fn(), start: vi.fn(), stop: vi.fn() };
      sources.push(source);
      return source;
    }),
  };
  return { context: context as unknown as AudioContext & { currentTime: number; state: string },
    sources, oscillators, gains, filters, createOscillator: context.createOscillator };
}

function fakeBuffers() {
  return new Map(paths.map((path) => [urlFor(path), {} as AudioBuffer]));
}

describe('game audio', () => {
  it('mutes match events and cues, then restores both including an immediate confirm', async () => {
    const { context, sources, oscillators } = fakeContext();
    const buffers = fakeBuffers();
    const audio = createGameAudio({
      createContext: () => context, loadSound: async (url) => buffers.get(url)!,
      gestureTarget: null, random: () => 0,
    });
    await audio.unlock();
    audio.cue('confirm');
    expect(oscillators).toHaveLength(1);
    audio.setMuted(true);
    audio.play([death, gap]);
    audio.cue('confirm');
    expect(sources).toHaveLength(0);
    expect(oscillators).toHaveLength(1);
    audio.setMuted(false);
    audio.play([death, gap]);
    audio.cue('confirm');
    expect(sources).toHaveLength(2);
    expect(oscillators).toHaveLength(2);
    audio.dispose();
  });

  it('unlocks on the first gesture and plays the selected death and gap buffers', async () => {
    const { context, sources } = fakeContext();
    const target = new EventTarget();
    const createContext = vi.fn(() => context);
    const buffers = fakeBuffers();
    const loader = vi.fn(async (url: string) => buffers.get(url)!);
    const random = vi.fn().mockReturnValueOnce(0).mockReturnValueOnce(0.75);
    const audio = createGameAudio({ createContext, loadSound: loader, gestureTarget: target, random });

    audio.play(events);
    expect(createContext).not.toHaveBeenCalled();
    target.dispatchEvent(new Event('keydown'));
    await audio.unlock();
    target.dispatchEvent(new Event('pointerdown'));
    expect(createContext).toHaveBeenCalledOnce();
    expect(context.resume).toHaveBeenCalledOnce();
    expect(loader.mock.calls.map(([url]) => url)).toEqual(paths.map(urlFor));
    audio.play(events);
    expect(sources.map((source) => source.buffer)).toEqual([
      buffers.get(urlFor(sounds.death[0])),
      buffers.get(urlFor(sounds.gap[6])),
    ]);
    expect(random).toHaveBeenCalledTimes(2);
    expect(sources.every((source) => source.start.mock.calls.length === 1)).toBe(true);
    audio.dispose();
    audio.play(events);
    expect(sources).toHaveLength(2);
    expect(context.close).toHaveBeenCalledOnce();
  });

  it('reaches every variant in each action pool, starting one source per event', async () => {
    const { context, sources } = fakeContext();
    const buffers = fakeBuffers();
    let value = 0;
    const audio = createGameAudio({
      createContext: () => context,
      loadSound: async (url) => buffers.get(url)!,
      gestureTarget: null,
      random: () => value,
    });
    await audio.unlock();

    for (const [event, pool] of [[death, sounds.death], [gap, sounds.gap]] as const) {
      for (const [index, path] of pool.entries()) {
        value = (index + 0.5) / pool.length;
        const before = sources.length;
        audio.play([event]);
        expect(sources).toHaveLength(before + 1);
        expect(sources[before].buffer).toBe(buffers.get(urlFor(path)));
        expect(sources[before].start).toHaveBeenCalledOnce();
      }
    }
    audio.dispose();
  });

  it('plays each named winner pool and selects one random variant per event', async () => {
    const { context, sources } = fakeContext();
    const buffers = fakeBuffers();
    let value = 0;
    const audio = createGameAudio({
      createContext: () => context, loadSound: async (url) => buffers.get(url)!,
      gestureTarget: null, random: () => value,
    });
    await audio.unlock();
    const state = createFixture();
    for (const [name, hue] of [
      ['red', 0], ['yellow', 60], ['green', 120],
      ['cyan', 180], ['blue', 240], ['purple', 300],
    ] as const) {
      const slots = [...state.config.slots];
      slots[1] = { ...slots[1], color: hueColor(hue) };
      const colored = { ...state, config: { ...state.config, slots } };
      for (const [index, path] of sounds[name].entries()) {
        value = (index + 0.5) / sounds[name].length;
        const before = sources.length;
        audio.play([{ type: 'round-end', tick: 1, survivor: 1 }], colored);
        expect(sources).toHaveLength(before + 1);
        expect(sources[before].buffer).toBe(buffers.get(urlFor(path)));
        expect(sources[before].start).toHaveBeenCalledOnce();
      }
    }
    audio.dispose();
  });

  it('prefers the match winner over the round survivor in a final batch', async () => {
    const { context, sources } = fakeContext();
    const buffers = fakeBuffers();
    const audio = createGameAudio({
      createContext: () => context, loadSound: async (url) => buffers.get(url)!,
      gestureTarget: null, random: () => 0,
    });
    const state = createFixture();
    const slots = [...state.config.slots];
    slots[0] = { ...slots[0], color: hueColor(0) };
    slots[1] = { ...slots[1], color: hueColor(240) };
    await audio.unlock();
    audio.play([
      death,
      { type: 'round-end', tick: 1, survivor: 0 },
      { type: 'match-end', tick: 1, winner: 1 },
    ], { ...state, config: { ...state.config, slots } });
    expect(sources.map((source) => source.buffer)).toEqual([
      buffers.get(urlFor(sounds.death[0])), buffers.get(urlFor(sounds.blue[0])),
    ]);
    audio.dispose();
  });

  it('keeps draws, unnamed colors and events without state silent', async () => {
    const { context, sources } = fakeContext();
    const buffers = fakeBuffers();
    const audio = createGameAudio({
      createContext: () => context, loadSound: async (url) => buffers.get(url)!,
      gestureTarget: null, random: () => 0,
    });
    const state = createFixture();
    const slots = [...state.config.slots];
    slots[0] = { ...slots[0], color: hueColor(30) };
    const unnamed = { ...state, config: { ...state.config, slots } };
    await audio.unlock();
    audio.play([{ type: 'round-end', tick: 1, survivor: null }], state);
    audio.play([{ type: 'round-end', tick: 1, survivor: 0 }], unnamed);
    audio.play([
      { type: 'round-end', tick: 1, survivor: 1 },
      { type: 'match-end', tick: 1, winner: 0 },
    ], unnamed);
    audio.play([{ type: 'match-end', tick: 1, winner: 0 }]);
    audio.play([{ type: 'round-end', tick: 1, survivor: 99 }], state);
    expect(sources).toHaveLength(0);
    audio.dispose();
  });

  it('uses Math.random by default', async () => {
    const { context, sources } = fakeContext();
    const buffers = fakeBuffers();
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.99);
    try {
      const audio = createGameAudio({
        createContext: () => context,
        loadSound: async (url) => buffers.get(url)!,
        gestureTarget: null,
      });
      await audio.unlock();
      audio.play([death]);
      expect(sources).toHaveLength(1);
      expect(sources[0].buffer).toBe(buffers.get(urlFor(sounds.death[8])));
      expect(random).toHaveBeenCalledOnce();
      audio.dispose();
    } finally {
      random.mockRestore();
    }
  });

  it('warns once per failed file and plays the remaining variants without throwing', async () => {
    const { context, sources } = fakeContext();
    const buffers = fakeBuffers();
    const missing = [sounds.death[0], sounds.gap[0]];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const loader = vi.fn(async (url: string) => {
        if (missing.map(urlFor).includes(url)) throw new Error('missing');
        return buffers.get(url)!;
      });
      const audio = createGameAudio({
        createContext: () => context, loadSound: loader, gestureTarget: null, random: () => 0,
      });
      await expect(audio.unlock()).resolves.toBeUndefined();
      await expect(audio.unlock()).resolves.toBeUndefined();
      expect(() => audio.play(events)).not.toThrow();
      expect(loader).toHaveBeenCalledTimes(paths.length);
      expect(warn).toHaveBeenCalledTimes(missing.length);
      for (const path of missing) expect(warn).toHaveBeenCalledWith(`Unable to load sound: ${path}`);
      expect(sources.map((source) => source.buffer)).toEqual([
        buffers.get(urlFor(sounds.death[1])),
        buffers.get(urlFor(sounds.gap[1])),
      ]);
      audio.dispose();
    } finally {
      warn.mockRestore();
    }
  });

  it('stays silent when a pool is empty', async () => {
    const { context, sources } = fakeContext();
    const buffers = fakeBuffers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const audio = createGameAudio({
        createContext: () => context,
        loadSound: async (url) => {
          if (url.includes('/death/')) throw new Error('missing');
          return buffers.get(url)!;
        },
        gestureTarget: null,
        random: () => 0,
      });
      await expect(audio.unlock()).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledTimes(sounds.death.length);
      expect(() => audio.play([death])).not.toThrow();
      expect(sources).toHaveLength(0);
      audio.play([gap]);
      expect(sources).toHaveLength(1);
      expect(sources[0].buffer).toBe(buffers.get(urlFor(sounds.gap[0])));
      audio.dispose();
    } finally {
      warn.mockRestore();
    }
  });

  it('keeps resuming on later gestures until the browser lets the context run', async () => {
    const { context } = fakeContext();
    context.state = 'suspended';
    const target = new EventTarget();
    const audio = createGameAudio({
      createContext: () => context, loadSound: async () => ({}) as AudioBuffer, gestureTarget: target,
    });
    target.dispatchEvent(new Event('pointerdown'));
    target.dispatchEvent(new Event('pointerup'));
    expect(context.resume).toHaveBeenCalledTimes(2);
    context.state = 'running';
    target.dispatchEvent(new Event('touchend'));
    expect(context.resume).toHaveBeenCalledTimes(2);
    audio.dispose();
  });

  it('creates no context for events that the browser does not count as a user activation', () => {
    const userActivation = { hasBeenActive: false };
    vi.stubGlobal('navigator', { userActivation });
    const createContext = vi.fn(() => fakeContext().context);
    const target = new EventTarget();
    const audio = createGameAudio({ createContext, loadSound: async () => ({}) as AudioBuffer, gestureTarget: target });
    target.dispatchEvent(new Event('keydown'));
    expect(createContext).not.toHaveBeenCalled();
    userActivation.hasBeenActive = true;
    target.dispatchEvent(new Event('pointerup'));
    expect(createContext).toHaveBeenCalledOnce();
    audio.dispose();
    vi.unstubAllGlobals();
  });

  it('removes gesture listeners on dispose', () => {
    const target = new EventTarget();
    const createContext = vi.fn();
    const audio = createGameAudio({ createContext, gestureTarget: target });
    audio.dispose();
    target.dispatchEvent(new Event('touchstart'));
    expect(createContext).not.toHaveBeenCalled();
  });
});

describe('pickup sounds', () => {
  const pickup = (kind: typeof BONUS_KINDS[number]): SimEvent => ({
    type: 'pickup', kind, tick: 1, worm: 0, targets: [], position: { x: 0, y: 0, z: 0 },
  });
  const quiet = { gestureTarget: null, loadSound: async () => ({}) as AudioBuffer };

  it('starts a distinct short sound for every kind, with a filtered-noise clear', async () => {
    const fake = fakeContext();
    const audio = createGameAudio({ ...quiet, createContext: () => fake.context });
    await audio.unlock();
    const signatures = new Set<string>();
    for (const kind of BONUS_KINDS) {
      const beforeOscillators = fake.oscillators.length;
      const beforeSources = fake.sources.length;
      audio.play([pickup(kind)]);
      const gain = fake.gains.at(-1)!;
      expect(gain.connect).toHaveBeenCalledWith(fake.context.destination);
      expect(gain.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0.045, 0.005);
      const [silence, end] = gain.gain.exponentialRampToValueAtTime.mock.calls[0] as [number, number];
      expect(silence).toBeGreaterThan(0);
      expect(end).toBeGreaterThanOrEqual(0.1);
      expect(end).toBeLessThanOrEqual(0.24);
      if (kind === 'clear-board') {
        expect(fake.oscillators).toHaveLength(beforeOscillators);
        expect(fake.sources).toHaveLength(beforeSources + 1);
        const source = fake.sources.at(-1)!;
        const filter = fake.filters.at(-1)!;
        expect(filter.type).toBe('bandpass');
        expect(source.connect).toHaveBeenCalledWith(filter);
        expect(filter.connect).toHaveBeenCalledWith(gain);
        expect(filter.frequency.setValueAtTime).toHaveBeenCalledWith(1800, 0);
        expect(filter.frequency.exponentialRampToValueAtTime).toHaveBeenCalledWith(300, end);
        expect(source.start).toHaveBeenCalledOnce();
        expect(source.stop).toHaveBeenCalledWith(end);
        signatures.add('noise');
      } else {
        expect(fake.oscillators).toHaveLength(beforeOscillators + 1);
        expect(fake.sources).toHaveLength(beforeSources);
        const oscillator = fake.oscillators.at(-1)!;
        expect(oscillator.connect).toHaveBeenCalledWith(gain);
        expect(oscillator.start).toHaveBeenCalledOnce();
        expect(oscillator.stop).toHaveBeenCalledWith(end);
        const frequencies = [
          oscillator.frequency.setValueAtTime.mock.calls[0][0] as number,
          ...oscillator.frequency.exponentialRampToValueAtTime.mock.calls.map(([value]) => value as number),
        ];
        expect(frequencies).toHaveLength(3);
        if (['fast', 'thin', 'big-gaps'].includes(kind)) {
          expect(frequencies[0]).toBeLessThan(frequencies[1]);
          expect(frequencies[1]).toBeLessThan(frequencies[2]);
        }
        signatures.add(JSON.stringify([oscillator.type, frequencies, end]));
      }
    }
    expect(signatures.size).toBe(BONUS_KINDS.length);
    audio.dispose();
  });

  it('obeys unlock, suspended, mute and disposal rules for all kinds', async () => {
    const fake = fakeContext();
    const audio = createGameAudio({ ...quiet, createContext: () => fake.context });
    const events = BONUS_KINDS.map(pickup);
    audio.play(events);
    expect(fake.gains).toHaveLength(0);
    await audio.unlock();
    (fake.context as { state: string }).state = 'suspended';
    audio.play(events);
    (fake.context as { state: string }).state = 'running';
    audio.setMuted(true);
    audio.play(events);
    expect(fake.gains).toHaveLength(0);
    audio.setMuted(false);
    audio.play(events);
    expect(fake.gains).toHaveLength(BONUS_KINDS.length);
    audio.dispose();
    audio.play(events);
    expect(fake.gains).toHaveLength(BONUS_KINDS.length);
  });

  it('keeps other event playback unchanged and contains a pickup device failure', async () => {
    const fake = fakeContext();
    const buffers = fakeBuffers();
    const audio = createGameAudio({ createContext: () => fake.context, gestureTarget: null,
      loadSound: async (url) => buffers.get(url)!, random: () => 0 });
    await audio.unlock();
    fake.createOscillator.mockImplementationOnce(() => { throw new Error('device stopped'); });
    expect(() => audio.play([pickup('fast'), death, pickup('slow'), gap])).not.toThrow();
    expect(fake.sources.map((source) => source.buffer)).toEqual([
      buffers.get(urlFor(sounds.death[0])), buffers.get(urlFor(sounds.gap[0])),
    ]);
    expect(fake.oscillators).toHaveLength(1);
    expect(fake.oscillators[0].start).toHaveBeenCalledOnce();
    audio.dispose();
  });
});

describe('menu cues', () => {
  const cues = ['move', 'up', 'down', 'confirm', 'back'] as const;
  const quiet = { gestureTarget: null, loadSound: async () => ({}) as AudioBuffer };

  it('starts one oscillator per cue through a gain to the destination, 60 to 120 ms long', async () => {
    const fake = fakeContext();
    const audio = createGameAudio({ ...quiet, createContext: () => fake.context });
    await audio.unlock();
    const frequencies: number[][] = [];
    for (const cue of cues) {
      fake.context.currentTime += 1;
      audio.cue(cue);
      const oscillator = fake.oscillators.at(-1)!;
      const gain = fake.gains.at(-1)!;
      expect(fake.oscillators).toHaveLength(frequencies.length + 1);
      expect(oscillator.connect).toHaveBeenCalledWith(gain);
      expect(gain.connect).toHaveBeenCalledWith(fake.context.destination);
      expect(oscillator.start).toHaveBeenCalledOnce();
      const [stop] = oscillator.stop.mock.calls[0] as [number];
      expect(stop - fake.context.currentTime).toBeGreaterThanOrEqual(0.06);
      expect(stop - fake.context.currentTime).toBeLessThanOrEqual(0.1201);
      const peak = Math.max(...gain.gain.linearRampToValueAtTime.mock.calls.map(([value]) => value as number));
      expect(peak).toBeGreaterThan(0);
      expect(peak).toBeLessThanOrEqual(0.15);
      frequencies.push(oscillator.frequency.setValueAtTime.mock.calls.map(([hz]) => hz as number));
    }
    const [move, up, down, confirm, back] = frequencies;
    expect(up[0]).toBeGreaterThan(move[0]);
    expect(down[0]).toBeLessThan(move[0]);
    expect(confirm).toHaveLength(2);
    expect(confirm[1]).toBeGreaterThan(confirm[0]);
    expect(back).toHaveLength(2);
    expect(back[1]).toBeLessThan(back[0]);
    audio.dispose();
  });

  it('is silent before unlock, while suspended and after dispose', async () => {
    const fake = fakeContext();
    const audio = createGameAudio({ ...quiet, createContext: () => fake.context });
    audio.cue('confirm');
    expect(fake.oscillators).toHaveLength(0);
    await audio.unlock();
    (fake.context as { state: string }).state = 'suspended';
    audio.cue('confirm');
    expect(fake.oscillators).toHaveLength(0);
    (fake.context as { state: string }).state = 'running';
    audio.cue('confirm');
    expect(fake.oscillators).toHaveLength(1);
    audio.dispose();
    fake.context.currentTime += 1;
    audio.cue('confirm');
    expect(fake.oscillators).toHaveLength(1);
  });

  it('drops the same cue within 50 ms of context time, but not other cues or later repeats', async () => {
    const fake = fakeContext();
    const audio = createGameAudio({ ...quiet, createContext: () => fake.context });
    await audio.unlock();
    audio.cue('move');
    fake.context.currentTime = 0.049;
    audio.cue('move');
    audio.cue('up');
    expect(fake.oscillators).toHaveLength(2);
    fake.context.currentTime = 0.05;
    audio.cue('move');
    expect(fake.oscillators).toHaveLength(3);
    fake.context.currentTime = 0.1;
    audio.cue('up');
    expect(fake.oscillators).toHaveLength(4);
    fake.context.currentTime = 0.1001;
    audio.cue('up');
    expect(fake.oscillators).toHaveLength(4);
    fake.context.currentTime = 0.16;
    audio.cue('up');
    expect(fake.oscillators).toHaveLength(5);
    audio.dispose();
  });

  it('survives a failing audio device', async () => {
    const fake = fakeContext();
    const audio = createGameAudio({ ...quiet, createContext: () => fake.context });
    await audio.unlock();
    fake.createOscillator.mockImplementationOnce(() => { throw new Error('closed'); });
    expect(() => audio.cue('back')).not.toThrow();
    audio.cue('back');
    expect(fake.oscillators).toHaveLength(1);
    audio.dispose();
  });
});

describe('sound assets', () => {
  const root = new URL('../../assets/sounds/', import.meta.url);

  it('contains exactly eight folders and 36 OGG files, with no WAV files', () => {
    const entries = readdirSync(root, { withFileTypes: true });
    expect(entries.every((entry) => entry.isDirectory())).toBe(true);
    expect(entries.map((entry) => entry.name).sort()).toEqual([
      'blue', 'cyan', 'death', 'gap', 'green', 'purple', 'red', 'yellow',
    ]);
    const files = entries.flatMap((entry) =>
      readdirSync(new URL(`${entry.name}/`, root), { withFileTypes: true }));
    expect(files).toHaveLength(36);
    expect(files.every((file) => file.isFile() && file.name.endsWith('.ogg'))).toBe(true);
    expect(files.filter((file) => file.name.toLowerCase().endsWith('.wav'))).toHaveLength(0);
  });

  it('lists every folder and asset exactly once in the manifest', () => {
    expect(Object.keys(sounds).sort()).toEqual(readdirSync(root).sort());
    for (const [folder, pool] of Object.entries(sounds)) {
      const files = readdirSync(new URL(`${folder}/`, root)).map((file) => `${folder}/${file}`);
      expect([...pool].sort()).toEqual(files.sort());
    }
  });
});
