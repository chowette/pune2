import type { DeathCause } from '../sim/types';
import type { MatchLog, MatchSeries } from './types';

/** Reconstruct scores and alive bars using only events and snapshot baselines. */
export function buildMatchSeries(log: MatchLog): MatchSeries {
  const scores = new Map<number, number>();
  const steps = new Map<number, { tick: number; score: number }[]>();
  const rounds: { round: number; start: number; end: number; winner: number | null }[] = [];
  const deaths: { tick: number; worm: number; cause: DeathCause }[] = [];
  const alive: { round: number; worm: number; start: number; end: number; cause?: DeathCause }[] = [];
  let open: { round: number; start: number; bars: Map<number, number> } | undefined;
  let x = 0;
  let previousTick = 0;

  function score(slot: number, value: number): void {
    if (!steps.has(slot)) steps.set(slot, []);
    const points = steps.get(slot)!;
    if (!points.length || points[points.length - 1].score !== value) points.push({ tick: x, score: value });
    scores.set(slot, value);
  }
  function endBar(slot: number, cause?: DeathCause): void {
    const start = open?.bars.get(slot);
    if (open && start !== undefined) {
      alive.push({ round: open.round, worm: slot, start, end: x, ...(cause ? { cause } : {}) });
      open.bars.delete(slot);
    }
  }
  function close(winner: number | null = null): void {
    if (!open) return;
    for (const slot of [...open.bars.keys()]) endBar(slot);
    rounds.push({ round: open.round, start: open.start, end: x, winner });
    open = undefined;
  }
  function start(round: number, worms: readonly number[]): void {
    close();
    open = { round, start: x, bars: new Map(worms.map((slot) => [slot, x])) };
    for (const slot of worms) if (!scores.has(slot)) score(slot, 0);
  }

  const ticks = new Set([...Object.keys(log.entries).map(Number), ...log.baselines.map((baseline) => baseline.tick), log.lastTick]);
  for (const tick of [...ticks].sort((a, b) => a - b)) {
    if (open) x += tick - previousTick;
    previousTick = tick;
    const events = log.entries[tick] ?? [];
    for (const event of events) if (event.type === 'round-start') start(event.round, event.worms);
    const casualties = events.filter((event) => event.type === 'death');
    for (const event of casualties) {
      deaths.push({ tick: x, worm: event.worm, cause: event.cause });
      endBar(event.worm, event.cause);
    }
    if (open && casualties.length) {
      for (const slot of open.bars.keys()) score(slot, (scores.get(slot) ?? 0) + casualties.length);
    }
    for (const event of events) if (event.type === 'round-end') close(event.survivor);
    for (const baseline of log.baselines.filter((item) => item.tick === tick)) {
      for (const [slot, value] of Object.entries(baseline.scores)) score(Number(slot), value);
      if (baseline.phase === 'running') {
        if (!open || open.round !== baseline.round) start(baseline.round, baseline.alive);
        else for (const slot of [...open.bars.keys()]) if (!baseline.alive.includes(slot)) endBar(slot);
      } else close();
    }
  }
  close();
  return {
    scores: [...steps].sort(([a], [b]) => a - b).map(([slot, points]) => ({ slot, steps: points })),
    rounds, deaths, alive, duration: x, partial: log.partialFrom !== undefined,
  };
}
