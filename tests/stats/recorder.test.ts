import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import { createMatch, stepMatch } from '../../src/sim/match';
import type { SimEvent, TickInput } from '../../src/sim/types';
import { createStatsRecorder } from '../../src/stats/recorder';
import { buildMatchSeries } from '../../src/stats/series';
import type { ReplayLog } from '../support/replay';

const start = (tick: number, round: number, worms = [0, 1, 2]): SimEvent =>
  ({ type: 'round-start', tick, round, worms });
const death = (tick: number, worm: number, cause: Extract<SimEvent, { type: 'death' }>['cause']): SimEvent =>
  ({ type: 'death', tick, worm, cause });

describe('match statistics', () => {
  it.each(['m1-basic', 'm5-bonuses'])('reconstructs final scores from %s replay events', (name) => {
    const replay = JSON.parse(readFileSync(new URL(`../fixtures/${name}.log.json`, import.meta.url), 'utf8')) as ReplayLog;
    const state = createMatch(replay.config, replay.seed);
    const recorder = createStatsRecorder(state.worms.map((worm) => worm.slot));
    const inputs: TickInput[] = state.config.slots.map(() => 0);
    for (let tick = 1; tick <= replay.ticks; tick += 1) {
      for (const change of replay.changes) if (change.tick === tick) inputs[change.slot] = change.input;
      recorder.record(tick, stepMatch(state, inputs));
    }
    const series = buildMatchSeries(recorder.log());
    for (const worm of state.worms) {
      expect(series.scores.find((item) => item.slot === worm.slot)?.steps.at(-1)?.score).toBe(worm.score);
    }
  });

  it('rewinds and refeeds batches by event tick, removing later baselines', () => {
    const straight = createStatsRecorder([0, 1, 2]);
    const replayed = createStatsRecorder([0, 1, 2]);
    const events = [start(1, 1), death(4, 0, { kind: 'wall' }), death(6, 1, { kind: 'trail', owner: 2 })];
    straight.record(8, events);
    replayed.record(8, events);
    const state = createFixture();
    state.tick = 20;
    state.phase = 'running';
    replayed.restore(state);
    state.tick = 3;
    replayed.restore(state);
    expect(replayed.partialFrom).toBeUndefined();
    replayed.record(8, events.slice(1));
    expect(replayed.log()).toEqual(straight.log());
    expect(replayed.totals()).toEqual(straight.totals());
    expect(buildMatchSeries(replayed.log())).toEqual(buildMatchSeries(straight.log()));
  });

  it('syncs scores and trims skipped victims after a forward mid-round restore', () => {
    const recorder = createStatsRecorder();
    recorder.record(10, [start(10, 1)]);
    const state = createFixture();
    state.tick = 20;
    state.round = 1;
    state.phase = 'running';
    state.worms[0].alive = false;
    state.worms[1].score = 4;
    recorder.restore(state);
    recorder.record(25, []);
    const series = buildMatchSeries(recorder.log());
    expect(recorder.partialFrom).toBe(20);
    expect(series.partial).toBe(true);
    expect(series.scores.find((item) => item.slot === 1)?.steps.at(-1)).toEqual({ tick: 10, score: 4 });
    expect(series.alive.find((item) => item.worm === 0)).toMatchObject({ start: 0, end: 10 });
    expect(series.alive.find((item) => item.worm === 1)).toMatchObject({ start: 0, end: 15 });
  });

  it('closes skipped rounds and trims bars on a second restore in the same round', () => {
    const recorder = createStatsRecorder();
    recorder.record(10, [start(10, 1, [0, 1])]);
    const state = createFixture();
    state.phase = 'running';
    state.tick = 20;
    state.round = 2;
    recorder.restore(state);
    state.tick = 25;
    state.worms[0].alive = false;
    recorder.restore(state);
    recorder.record(30, []);
    const series = buildMatchSeries(recorder.log());
    expect(series.rounds).toEqual([
      { round: 1, start: 0, end: 10, winner: null },
      { round: 2, start: 10, end: 20, winner: null },
    ]);
    expect(series.alive.filter((bar) => bar.round === 2)).toEqual(expect.arrayContaining([
      expect.objectContaining({ worm: 0, start: 10, end: 15 }),
      expect.objectContaining({ worm: 1, start: 10, end: 20 }),
    ]));
    state.tick = 22;
    recorder.restore(state);
    expect(recorder.log().baselines.map((baseline) => baseline.tick)).toEqual([20]);
    expect(recorder.partialFrom).toBe(20);
  });

  it('counts collected and received classes and kinds, self deaths and posthumous kills', () => {
    const recorder = createStatsRecorder([0, 1, 2]);
    const position = { x: 0, y: 0, z: 0 };
    recorder.record(8, [
      start(1, 1),
      { type: 'pickup', tick: 2, worm: 0, kind: 'fast', position, targets: [0] },
      { type: 'pickup', tick: 3, worm: 0, kind: 'slow', position, targets: [1, 2] },
      { type: 'pickup', tick: 4, worm: 1, kind: 'clear-board', position, targets: [0, 1, 2] },
      death(5, 0, { kind: 'wall' }),
      death(6, 1, { kind: 'trail', owner: 0 }),
      death(7, 2, { kind: 'trail', owner: 2 }),
      death(8, 1, { kind: 'head', other: 2 }),
    ]);
    const [a, b, c] = recorder.totals();
    expect(a.collected.byClass).toEqual({ good: 1, bad: 1, global: 0 });
    expect(a.collected.byKind.slow).toBe(1);
    expect(a.received.byClass.global).toBe(1);
    expect(a.kills).toBe(1);
    expect(b.received.byKind.slow).toBe(1);
    expect(b.received.byClass.global).toBe(0);
    expect(b.deaths).toMatchObject({ trail: 1, head: 1 });
    expect(c.received.byClass).toEqual({ good: 0, bad: 1, global: 1 });
    expect(c.deaths.self).toBe(1);
    expect(c.kills).toBe(0);
  });

  it('scores simultaneous deaths only for survivors', () => {
    const recorder = createStatsRecorder();
    recorder.record(5, [start(1, 1), death(5, 0, { kind: 'wall' }), death(5, 1, { kind: 'wall' })]);
    const scores = buildMatchSeries(recorder.log()).scores;
    expect(scores.map((item) => item.steps.at(-1)?.score)).toEqual([0, 0, 2]);
  });
});
