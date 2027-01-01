import { afterEach, expect, it, vi } from 'vitest';
import { createFixture } from '../dev/fixtures';
import { MATCH_END_HOLD_MS, startClientLoop, startLoop, startRollbackLoop } from '../src/loop';
import type { RollbackSession, RollbackUpdate } from '../src/net/rollback-types';
import type { Renderer } from '../src/render/types';
import { createMatch, hashState, stepMatch } from '../src/sim';
import * as snapshot from '../src/sim/snapshot';
import { TICK_RATE } from '../src/sim/constants';
import { createStatsRecorder } from '../src/stats/recorder';

afterEach(() => vi.unstubAllGlobals());

it('presents prediction but delivers only confirmed effects, and recovers a false match end', () => {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => { frames.push(frame); return frames.length; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  let frame = 0;
  const run = (time: number) => frames[frame++](time);
  const initial = createMatch(createFixture().config, 42);
  let predicted = snapshot.decode(snapshot.encode(initial));
  const reference = snapshot.decode(snapshot.encode(initial));
  const actual = stepMatch(reference, [0, 0]);
  const death = { type: 'death' as const, tick: 1, worm: 0, cause: { kind: 'wall' as const } };
  const falseEnd = { type: 'match-end' as const, tick: 1, winner: 0 };
  let correction = false;
  let terminal = false;
  const session: RollbackSession = {
    get state() { return predicted; },
    setInput: vi.fn(),
    step: vi.fn((): RollbackUpdate => {
      if (predicted.tick === 0) {
        predicted.tick = 1;
        predicted.phase = 'match-end';
      }
      return { confirmed: [] };
    }),
    poll: vi.fn((): RollbackUpdate => {
      if (correction) {
        correction = false;
        predicted = snapshot.decode(snapshot.encode(reference));
        return { rollbackTick: 0, confirmed: [{ tick: 1, round: reference.round, inputs: [0, 0], events: actual }] };
      }
      if (terminal) {
        terminal = false;
        return { confirmed: [{ tick: 2, round: reference.round, inputs: [0, 0],
          events: [{ type: 'round-end', tick: 2, survivor: 1 }, { type: 'match-end', tick: 2, winner: 1 }] }] };
      }
      return { confirmed: [] };
    }),
    pause: vi.fn(), resume: vi.fn(), requestResume: vi.fn(), quit: vi.fn(), dispose: vi.fn(),
  };
  const renderer = { render: vi.fn(), rollbackTo: vi.fn(), setLook: vi.fn(), setGlow: vi.fn(),
    setPerformance: vi.fn(), dispose: vi.fn() };
  const hud = { update: vi.fn(), dispose: vi.fn() };
  const audio = { play: vi.fn() };
  const recorder = createStatsRecorder([0, 1]);
  const record = vi.spyOn(recorder, 'record');
  const restore = vi.spyOn(recorder, 'restore');
  const onConfirmed = vi.fn();
  const onRoundEnd = vi.fn();
  const onEnd = vi.fn();
  const input = vi.fn();
  const loop = startRollbackLoop(session, input, renderer, hud, audio, onEnd,
    { overlay: { update: vi.fn(), dispose: vi.fn() }, recorder, onConfirmed, onRoundEnd });
  run(0);
  run(20);
  expect(predicted.phase).toBe('match-end');
  expect(hud.update).toHaveBeenLastCalledWith(predicted);
  expect(audio.play).not.toHaveBeenCalled();
  expect(record).not.toHaveBeenCalled();
  expect(onConfirmed).not.toHaveBeenCalled();
  expect(onRoundEnd).not.toHaveBeenCalled();
  expect(renderer.render.mock.calls.flatMap((call) => call[3])).not.toContainEqual(death);
  expect(renderer.render.mock.calls.flatMap((call) => call[3])).not.toContainEqual(falseEnd);
  run(3020);
  expect(onEnd).not.toHaveBeenCalled();
  expect(session.poll).toHaveBeenCalledTimes(3);
  correction = true;
  run(3040);
  expect(renderer.rollbackTo).toHaveBeenCalledWith(0);
  expect(audio.play).toHaveBeenCalledOnce();
  expect(record).toHaveBeenCalledOnce();
  expect(onConfirmed).toHaveBeenCalledOnce();
  expect(onRoundEnd).not.toHaveBeenCalled();
  expect(session.step).toHaveBeenCalled();
  expect(loop.confirmedState().tick).toBe(1);
  loop.restore(reference);
  expect(restore).toHaveBeenCalledWith(expect.objectContaining({ tick: 1 }));
  terminal = true;
  run(3060);
  expect(onRoundEnd).toHaveBeenCalledOnce();
  run(3060 + MATCH_END_HOLD_MS);
  expect(onEnd).toHaveBeenCalledExactlyOnceWith(1);
  loop.stop();
});

function startTestClientLoop() {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  let frame = 0;
  const runFrame = (time: number) => frames[frame++](time);
  const hasScheduledFrame = () => frame < frames.length;
  const state = createMatch(createFixture().config, 42);
  const poll = vi.fn();
  const renderer = { render: vi.fn(), setLook: vi.fn(), setGlow: vi.fn(), setPerformance: vi.fn(), dispose: vi.fn() };
  const hud = { update: vi.fn(), dispose: vi.fn() };
  const audio = { play: vi.fn() };
  const overlay = { update: vi.fn(), dispose: vi.fn() };
  const onEnd = vi.fn();
  const loop = startClientLoop(state, poll, renderer, hud, audio, onEnd, { introMs: 0, overlay });
  return { loop, state, poll, renderer, hud, audio, overlay, onEnd, runFrame, hasScheduledFrame };
}

it('only presents authoritative client ticks and can replace state from a snapshot', () => {
  const { loop, state, poll, renderer, hud, audio, overlay, onEnd, runFrame } = startTestClientLoop();
  runFrame(0);
  runFrame(10_000);
  expect(poll).toHaveBeenCalledTimes(2);
  expect(state.tick).toBe(0);
  expect(renderer.render).toHaveBeenCalledOnce();
  expect(overlay.update).toHaveBeenCalledWith(state, 1, Infinity);
  const restored = { ...state, tick: 10 };
  loop.restore(restored);
  runFrame(10_020);
  expect(hud.update).toHaveBeenLastCalledWith(restored);
  const final = { ...restored, tick: 11, phase: 'match-end' } as const;
  loop.tick(final, [{ tick: 11, type: 'match-end', winner: 1 }]);
  expect(audio.play).toHaveBeenCalledOnce();
  runFrame(10_040);
  expect(renderer.render).toHaveBeenLastCalledWith(final, final, 1, [{ tick: 11, type: 'match-end', winner: 1 }]);
  runFrame(10_040 + MATCH_END_HOLD_MS);
  expect(onEnd).toHaveBeenCalledWith(1);
  loop.stop();
});

it('records every local tick and client tick and restores snapshot baselines', () => {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => { frames.push(frame); return frames.length; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const state = createMatch(createFixture().config, 42);
  const recorder = createStatsRecorder([0, 1]);
  const record = vi.spyOn(recorder, 'record');
  const restore = vi.spyOn(recorder, 'restore');
  const input = { read: () => [0, 0] as const, dispose: vi.fn() };
  const renderer = { render: vi.fn(), setLook: vi.fn(), setGlow: vi.fn(), setPerformance: vi.fn(), dispose: vi.fn() };
  const hud = { update: vi.fn(), dispose: vi.fn() };
  const audio = { play: vi.fn() };
  const overlay = { update: vi.fn(), dispose: vi.fn() };
  const loop = startLoop(state, input, renderer, hud, audio, vi.fn(), { introMs: 0, overlay, recorder });
  frames[0](0);
  frames[1](20);
  expect(record).toHaveBeenCalledWith(state.tick, expect.any(Array));
  expect(audio.play.mock.invocationCallOrder[0]).toBeLessThan(record.mock.invocationCallOrder[0]);
  loop.stop();
  const client = startClientLoop(state, vi.fn(), renderer, hud, audio, vi.fn(), { introMs: 0, overlay, recorder });
  const next = { ...state, tick: state.tick + 1 };
  const events = [{ type: 'death' as const, tick: next.tick, worm: 0, cause: { kind: 'wall' as const } }];
  client.tick(next, events);
  expect(record).toHaveBeenLastCalledWith(next.tick, events);
  const snapshot = { ...next, tick: next.tick + 5 };
  client.restore(snapshot);
  expect(restore).toHaveBeenCalledWith(snapshot);
  expect(recorder.partialFrom).toBe(snapshot.tick);
  client.stop();
});

it('freezes the client match-end hold and finishes it once after resuming', () => {
  const { loop, state, onEnd, runFrame, hasScheduledFrame } = startTestClientLoop();
  const final = { ...state, tick: 1, phase: 'match-end' } as const;
  loop.tick(final, [{ tick: 1, type: 'match-end', winner: 1 }]);
  runFrame(0);
  runFrame(1000);
  loop.setPaused(true);
  runFrame(1016);
  runFrame(11_000);
  expect(onEnd).not.toHaveBeenCalled();

  loop.setPaused(false);
  runFrame(12_000);
  runFrame(13_999);
  expect(onEnd).not.toHaveBeenCalled();
  runFrame(14_000);
  expect(onEnd).toHaveBeenCalledExactlyOnceWith(1);
  expect(hasScheduledFrame()).toBe(false);
  loop.stop();
});

it('honors a client pause before a winner and keeps snapshot recovery working', () => {
  const { loop, state, hud, onEnd, runFrame } = startTestClientLoop();
  const final = { ...state, tick: 1, phase: 'match-end' } as const;
  state.worms[1].score = state.worms[0].score + 1;
  runFrame(0);
  loop.setPaused(true);
  loop.restore(final);
  runFrame(1000);
  runFrame(11_000);
  expect(hud.update).toHaveBeenLastCalledWith(final);
  expect(onEnd).not.toHaveBeenCalled();

  loop.setPaused(false);
  runFrame(12_000);
  runFrame(13_000);
  loop.setPaused(true);
  loop.restore(state);
  runFrame(14_000);
  expect(hud.update).toHaveBeenLastCalledWith(state);
  loop.restore(final);
  loop.setPaused(false);
  // A non-terminal snapshot clears the previous hold without unpausing.
  runFrame(24_000);
  runFrame(26_999);
  expect(onEnd).not.toHaveBeenCalled();
  runFrame(27_000);
  expect(onEnd).toHaveBeenCalledExactlyOnceWith(1);
  loop.stop();
});

it('renders without input, ticks, events or audio while paused and preserves the accumulator', () => {
  const frames = new Map<number, FrameRequestCallback>();
  let nextId = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = ++nextId;
    frames.set(id, callback);
    return id;
  });
  const cancel = vi.fn((id: number) => { frames.delete(id); });
  vi.stubGlobal('cancelAnimationFrame', cancel);
  const runFrame = (time: number) => {
    const next = frames.entries().next().value;
    if (!next) throw new Error('No scheduled frame');
    frames.delete(next[0]);
    next[1](time);
  };
  const state = createFixture();
  const input = { read: vi.fn(() => [0, 0] as const), dispose: vi.fn() };
  const renderer = { render: vi.fn(), setLook: vi.fn(), setGlow: vi.fn(), setPerformance: vi.fn(), dispose: vi.fn() } satisfies Renderer;
  const hud = { update: vi.fn(), dispose: vi.fn() };
  const audio = { unlock: vi.fn(async () => {}), play: vi.fn(), dispose: vi.fn() };
  const loop = startLoop(state, input, renderer, hud, audio, vi.fn(), {
    introMs: 0, overlay: { update: vi.fn(), dispose: vi.fn() },
  });

  runFrame(0);
  runFrame(10);
  const initialTick = state.tick;
  const alpha = renderer.render.mock.calls.at(-1)?.[2];
  loop.setPaused(true);
  runFrame(20);
  runFrame(60_000);
  expect(state.tick).toBe(initialTick);
  expect(input.read).not.toHaveBeenCalled();
  expect(audio.play).not.toHaveBeenCalled();
  expect(hud.update).toHaveBeenCalledTimes(4);
  expect(renderer.render).toHaveBeenCalledTimes(4);
  expect(renderer.render.mock.calls.at(-1)?.slice(2)).toEqual([alpha, []]);

  loop.setPaused(false);
  runFrame(120_000);
  expect(state.tick).toBe(initialTick);
  runFrame(120_007);
  expect(state.tick).toBe(initialTick + 1);
  expect(input.read).toHaveBeenCalledTimes(1);
  expect(audio.play).toHaveBeenCalledTimes(1);
  expect(audio.play).toHaveBeenCalledWith(expect.any(Array), state);
  const scheduled = nextId;
  loop.stop();
  expect(cancel).toHaveBeenCalledWith(scheduled);
  expect(frames.size).toBe(0);
});

it('renders the terminal tick and holds it for unpaused time before reporting the winner', () => {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  let frame = 0;
  const runFrame = (time: number) => frames[frame++](time);
  const state = createMatch(createFixture().config, 42);
  state.phase = 'running';
  state.worms.forEach((worm, index) => {
    worm.position = { x: 100 + index * 150, y: 200, z: 0 };
    worm.heading = { x: 1, y: 0, z: 0 };
    worm.speed = TICK_RATE;
    worm.ticksUntilGap = 1000;
  });
  state.worms[0].position = { x: 2, y: 100, z: 0 };
  state.worms[0].heading = { x: -1, y: 0, z: 0 };
  state.worms[0].score = 8;
  state.worms[1].score = 9;
  const input = { read: vi.fn(() => [0, 0] as const), dispose: vi.fn() };
  const renderer = { render: vi.fn(), setLook: vi.fn(), setGlow: vi.fn(), setPerformance: vi.fn(), dispose: vi.fn() } satisfies Renderer;
  const hud = { update: vi.fn(), dispose: vi.fn() };
  const overlay = { update: vi.fn(), dispose: vi.fn() };
  const audio = { unlock: vi.fn(async () => {}), play: vi.fn(), dispose: vi.fn() };
  const onEnd = vi.fn();
  const loop = startLoop(state, input, renderer, hud, audio, onEnd, { introMs: 0, overlay });

  runFrame(0);
  runFrame(20);
  expect(state.phase).toBe('match-end');
  expect(audio.play).toHaveBeenCalledWith(expect.arrayContaining([
    expect.objectContaining({ type: 'round-end' }),
    expect.objectContaining({ type: 'match-end', winner: 1 }),
  ]), state);
  const tick = state.tick;
  runFrame(1020);
  loop.setPaused(true);
  runFrame(5020);
  loop.setPaused(false);
  runFrame(10_000);
  runFrame(10_000 + MATCH_END_HOLD_MS - 1001);
  expect(onEnd).not.toHaveBeenCalled();
  runFrame(10_000 + MATCH_END_HOLD_MS - 1000);
  expect(onEnd).toHaveBeenCalledOnce();
  expect(onEnd).toHaveBeenCalledWith(1);
  expect(state.tick).toBe(tick);
  expect(input.read).toHaveBeenCalledTimes(1);
  expect(audio.play).toHaveBeenCalledTimes(1);
  expect(renderer.render).toHaveBeenCalledTimes(frame);
  expect(overlay.update).toHaveBeenCalledTimes(frame);
  expect(renderer.render.mock.calls.at(-1)?.slice(2)).toEqual([1, []]);
  expect(renderer.render.mock.invocationCallOrder.at(-1)).toBeLessThan(onEnd.mock.invocationCallOrder[0]);
  expect(frames).toHaveLength(frame);
  loop.stop();
});

it('discards paused time even if no animation frame runs during the pause', () => {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const state = createFixture();
  const input = { read: vi.fn(() => [0, 0] as const), dispose: vi.fn() };
  const renderer = { render: vi.fn(), setLook: vi.fn(), setGlow: vi.fn(), setPerformance: vi.fn(), dispose: vi.fn() } satisfies Renderer;
  const hud = { update: vi.fn(), dispose: vi.fn() };
  const audio = { unlock: vi.fn(async () => {}), play: vi.fn(), dispose: vi.fn() };
  const loop = startLoop(state, input, renderer, hud, audio, vi.fn(), {
    introMs: 0, overlay: { update: vi.fn(), dispose: vi.fn() },
  });
  frames[0](0);
  loop.setPaused(true);
  loop.setPaused(false);
  frames[1](60_000);
  expect(state.tick).toBe(144);
  expect(input.read).not.toHaveBeenCalled();
  loop.stop();
});

it('holds the intro without ticks, freezes its clock when paused and updates through the countdown', () => {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  let frame = 0;
  const runFrame = (time: number) => frames[frame++](time);
  const config = { ...createFixture().config, startMode: 'aim' as const, aimDurationTicks: 60 };
  const state = createMatch(config, 42);
  const reference = createMatch(config, 42);
  const input = { read: vi.fn(() => [1, 0] as const), dispose: vi.fn() };
  const renderer = { render: vi.fn(), setLook: vi.fn(), setGlow: vi.fn(), setPerformance: vi.fn(), dispose: vi.fn() } satisfies Renderer;
  const hud = { update: vi.fn(), dispose: vi.fn() };
  const overlayFrames: { phase: string; alpha: number; elapsed: number }[] = [];
  const overlay = {
    update: vi.fn((current: typeof state, alpha: number, elapsed: number) => {
      overlayFrames.push({ phase: current.phase, alpha, elapsed });
    }),
    dispose: vi.fn(),
  };
  const audio = { unlock: vi.fn(async () => {}), play: vi.fn(), dispose: vi.fn() };
  const loop = startLoop(state, input, renderer, hud, audio, vi.fn(), { introMs: 2500, overlay });

  runFrame(0);
  runFrame(1000);
  loop.setPaused(true);
  runFrame(2000);
  runFrame(60_000);
  expect(overlayFrames.at(-1)).toEqual({ phase: 'start-pause', alpha: 0, elapsed: 1000 });
  loop.setPaused(false);
  runFrame(120_000);
  runFrame(121_499);
  expect(state.tick).toBe(0);
  expect(input.read).not.toHaveBeenCalled();
  expect(renderer.render.mock.calls.at(-1)?.[2]).toBe(0);
  expect(overlayFrames.at(-1)?.elapsed).toBe(2499);
  runFrame(121_500);
  expect(state.tick).toBe(0);
  expect(overlayFrames.at(-1)?.elapsed).toBe(2500);
  runFrame(121_510);
  expect(state.tick).toBe(0);
  runFrame(121_520);
  expect(state.tick).toBe(1);
  for (let time = 121_540; state.phase === 'start-pause'; time += 20) runFrame(time);
  expect(overlayFrames.some((entry) => entry.elapsed === 2500 && entry.phase === 'start-pause' && entry.alpha > 0)).toBe(true);
  expect(overlayFrames.at(-1)?.phase).toBe('running');
  expect(overlay.update).toHaveBeenCalledTimes(hud.update.mock.calls.length);
  expect(overlay.update).toHaveBeenCalledTimes(renderer.render.mock.calls.length);
  for (let tick = 0; tick < state.tick; tick++) stepMatch(reference, [1, 0]);
  expect(input.read).toHaveBeenCalledTimes(state.tick);
  expect(hashState(state)).toBe(hashState(reference));
  loop.stop();
});
