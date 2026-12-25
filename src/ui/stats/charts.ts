import { TICK_RATE } from '../../sim/constants';
import { t } from '../../i18n';
import type { DeathCause } from '../../sim/types';
import type { StatsScreenProps } from '../../stats/types';

const WIDTH = 800;
const LEFT = 110;
const RIGHT = 20;
const SCORE_TOP = 20;
const SCORE_BOTTOM = 210;
const ROW_HEIGHT = 32;
// Round caps add 4px per side; a larger start offset leaves a visible gap between rounds.
const BAR_GAP = 7;
const LABEL_CHAR_WIDTH = 5.5;
const LABEL_MARGIN = 4;

/** Pure chart geometry; both plots use the same running-time x coordinate. */
export function buildChartModel(props: StatsScreenProps) {
  const { series, targetScore, players } = props;
  const duration = Math.max(1, series.duration);
  const x = (tick: number) => LEFT + tick / duration * (WIDTH - LEFT - RIGHT);
  const maxScore = Math.max(1, targetScore, ...series.scores.flatMap((line) => line.steps.map((step) => step.score)));
  const y = (score: number) => SCORE_BOTTOM - score / maxScore * (SCORE_BOTTOM - SCORE_TOP);
  const player = (slot: number) => players.find((item) => item.slot === slot);
  const valueAt = (steps: readonly { tick: number; score: number }[], tick: number) =>
    steps.reduce((value, step) => step.tick <= tick ? step.score : value, 0);
  const stops = [...new Set([0, series.duration, ...series.scores.flatMap((line) => line.steps.map((step) => step.tick))])]
    .sort((a, b) => a - b);
  // One band per uninterrupted lead; ties stay unshaded.
  const shading: { x: number; width: number; slot: number; color: string }[] = [];
  for (const [index, tick] of stops.slice(0, -1).entries()) {
    const [first, second] = series.scores
      .map((line) => ({ slot: line.slot, score: valueAt(line.steps, tick) }))
      .sort((a, b) => b.score - a.score);
    if (!first || first.score === (second?.score ?? 0)) continue;
    const end = x(stops[index + 1]);
    const previous = shading.at(-1);
    if (previous?.slot === first.slot && previous.x + previous.width === x(tick)) {
      previous.width = end - previous.x;
    } else shading.push({ x: x(tick), width: end - x(tick), slot: first.slot, color: player(first.slot)?.color ?? '#fff' });
  }
  const lines = series.scores.map((line) => {
    let path = '';
    for (const [index, point] of line.steps.entries()) {
      path += index === 0 ? `M ${x(point.tick)} ${y(point.score)}` : ` H ${x(point.tick)} V ${y(point.score)}`;
    }
    if (path) path += ` H ${x(series.duration)}`;
    return { slot: line.slot, color: player(line.slot)?.color ?? '#fff', path };
  });
  const causeLabel = (cause: DeathCause): string => {
    if (cause.kind === 'trail') return t('trailCause', player(cause.owner)?.name ?? t('defaultPlayer', cause.owner + 1));
    if (cause.kind === 'head') return t('headCause', player(cause.other)?.name ?? t('defaultPlayer', cause.other + 1));
    return t(cause.kind === 'wall' ? 'wallCause' : 'obstacleCause');
  };
  return {
    width: WIDTH, scoreHeight: 240, aliveHeight: Math.max(60, players.length * ROW_HEIGHT + 35),
    left: LEFT, right: WIDTH - RIGHT, scoreTop: SCORE_TOP, scoreBottom: SCORE_BOTTOM,
    duration: series.duration, seconds: series.duration / TICK_RATE, partial: series.partial,
    targetY: y(targetScore), targetScore, shading, lines,
    dividers: series.rounds.map((round) => ({ x: x(round.start), round: round.round })),
    deaths: series.deaths.map((death) => ({
      ...death, x: x(death.tick), y: y(valueAt(series.scores.find((line) => line.slot === death.worm)?.steps ?? [], death.tick)),
      color: player(death.worm)?.color ?? '#fff', label: causeLabel(death.cause),
    })),
    wins: series.rounds.flatMap((round) => round.winner === null ? [] : [{
      x: x(round.end), y: y(valueAt(series.scores.find((line) => line.slot === round.winner)?.steps ?? [], round.end)),
      color: player(round.winner)?.color ?? '#fff', round: round.round, winner: round.winner,
    }]),
    rows: players.map((item, index) => ({ ...item, y: 22 + index * ROW_HEIGHT })),
    bars: placeBarLabels(series.alive.flatMap((bar) => {
      const index = players.findIndex((item) => item.slot === bar.worm);
      if (index < 0) return [];
      const x2 = x(bar.end);
      return [{
        ...bar, x1: bar.start === 0 ? x(bar.start) : Math.min(x(bar.start) + BAR_GAP, x2), x2,
        y: 22 + index * ROW_HEIGHT, color: players[index].color, label: bar.cause ? causeLabel(bar.cause) : '',
      }];
    }), WIDTH),
  };
}

/** Labels that would overlap an earlier one in the same row are hidden (the bar tooltip keeps them). */
function placeBarLabels<T extends { worm: number; x2: number; label: string }>(bars: readonly T[], width: number) {
  const lastEnd = new Map<number, number>();
  const placed = new Map<T, { labelVisible: boolean; labelAnchor: 'start' | 'end' }>();
  for (const bar of [...bars].sort((a, b) => a.x2 - b.x2)) {
    const labelWidth = bar.label.length * LABEL_CHAR_WIDTH;
    // A label that would run past the chart edge is right-aligned to the bar end.
    const anchorEnd = bar.x2 + LABEL_MARGIN + labelWidth > width;
    const start = anchorEnd ? bar.x2 - labelWidth : bar.x2 + LABEL_MARGIN;
    const labelVisible = bar.label !== '' && start >= (lastEnd.get(bar.worm) ?? -Infinity);
    if (labelVisible) lastEnd.set(bar.worm, start + labelWidth + LABEL_MARGIN);
    placed.set(bar, { labelVisible, labelAnchor: anchorEnd ? 'end' : 'start' });
  }
  return bars.map((bar) => ({ ...bar, ...placed.get(bar)! }));
}
