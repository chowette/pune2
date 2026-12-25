import { BONUS_CLASS, BONUS_KINDS } from '../sim/bonuses/types';
import type { BonusKind, ReadonlySimState, SimEvent } from '../sim/types';
import type { BonusClass, DeathCategory, MatchEvent, MatchLog, PlayerTotals, StatsBaseline, StatsRecorder } from './types';

function isMatchEvent(event: SimEvent): event is MatchEvent {
  return event.type !== 'gap-crossed';
}

function counts(): { byClass: Record<BonusClass, number>; byKind: Record<BonusKind, number> } {
  return {
    byClass: { good: 0, bad: 0, global: 0 },
    byKind: Object.fromEntries(BONUS_KINDS.map((kind) => [kind, 0])) as Record<BonusKind, number>,
  };
}

function player(slot: number) {
  return {
    slot, collected: counts(), received: counts(),
    deaths: { wall: 0, obstacle: 0, self: 0, trail: 0, head: 0 } as Record<DeathCategory, number>,
    kills: 0,
  };
}

/** Separate from simulation state; restored snapshots never mutate this recorder's data. */
export function createStatsRecorder(slots: readonly number[] = []): StatsRecorder {
  let entries: Record<number, MatchEvent[]> = {};
  let baselines: StatsBaseline[] = [];
  let lastTick = 0;
  const knownSlots = [...slots];

  function remember(slot: number): void {
    if (!knownSlots.includes(slot)) knownSlots.push(slot);
  }

  return {
    record(tick, events): void {
      for (const event of events) {
        if (!isMatchEvent(event)) continue;
        (entries[event.tick] ??= []).push(structuredClone(event));
      }
      lastTick = Math.max(lastTick, tick);
    },
    restore(state: ReadonlySimState): void {
      if (state.tick <= lastTick) {
        entries = Object.fromEntries(Object.entries(entries).filter(([tick]) => Number(tick) <= state.tick));
        baselines = baselines.filter((baseline) => baseline.tick <= state.tick);
      } else {
        for (const worm of state.worms) remember(worm.slot);
        baselines.push({
          tick: state.tick, round: state.round, phase: state.phase,
          scores: Object.fromEntries(state.worms.map((worm) => [worm.slot, worm.score])),
          alive: state.worms.filter((worm) => worm.alive).map((worm) => worm.slot),
        });
      }
      lastTick = state.tick;
    },
    get partialFrom() { return baselines[0]?.tick; },
    log(): MatchLog {
      return structuredClone({
        entries, baselines, lastTick, ...(baselines.length ? { partialFrom: baselines[0].tick } : {}),
      });
    },
    totals(): readonly PlayerTotals[] {
      const players = new Map(knownSlots.map((slot) => [slot, player(slot)]));
      function get(slot: number) {
        let value = players.get(slot);
        if (!value) {
          value = player(slot);
          players.set(slot, value);
        }
        return value;
      }
      for (const events of Object.values(entries)) for (const event of events) {
        if (event.type === 'round-start') {
          for (const slot of event.worms) get(slot);
        } else if (event.type === 'pickup') {
          const collected = get(event.worm).collected;
          collected.byClass[BONUS_CLASS[event.kind]] += 1;
          collected.byKind[event.kind] += 1;
          for (const target of event.targets) if (target !== event.worm) {
            const received = get(target).received;
            received.byClass[BONUS_CLASS[event.kind]] += 1;
            received.byKind[event.kind] += 1;
          }
        } else if (event.type === 'death') {
          const cause = event.cause;
          const category = cause.kind === 'trail' && cause.owner === event.worm ? 'self' : cause.kind;
          get(event.worm).deaths[category] += 1;
          if (cause.kind === 'trail' && cause.owner !== event.worm) get(cause.owner).kills += 1;
        }
      }
      return [...players.values()].sort((a, b) => a.slot - b.slot);
    },
  };
}
