import type { SimEvent } from '../src/sim/types';
import { createStatsRecorder } from '../src/stats/recorder';
import { buildMatchSeries } from '../src/stats/series';
import { createStatsScreen } from '../src/ui/stats/screen';

// This page owns its log rather than changing the shared dev fixture.
const position = { x: 0, y: 0, z: 0 };
const log: SimEvent[] = [
  { type: 'round-start', tick: 10, round: 1, worms: [0, 1, 2] },
  { type: 'pickup', tick: 35, worm: 0, kind: 'fast', position, targets: [0] },
  { type: 'pickup', tick: 55, worm: 1, kind: 'slow', position, targets: [0, 2] },
  { type: 'death', tick: 90, worm: 2, cause: { kind: 'trail', owner: 0 } },
  { type: 'death', tick: 130, worm: 1, cause: { kind: 'wall' } },
  { type: 'round-end', tick: 130, survivor: 0 },
  { type: 'round-start', tick: 200, round: 2, worms: [0, 1, 2] },
  { type: 'pickup', tick: 215, worm: 2, kind: 'clear-board', position, targets: [0, 1, 2] },
  { type: 'death', tick: 280, worm: 0, cause: { kind: 'obstacle' } },
  { type: 'death', tick: 330, worm: 2, cause: { kind: 'trail', owner: 2 } },
  { type: 'round-end', tick: 330, survivor: 1 },
  { type: 'match-end', tick: 330, winner: 1 },
];
const recorder = createStatsRecorder([0, 1, 2]);
recorder.record(330, log);
const container = document.querySelector<HTMLElement>('#fixture')!;
function show(): void {
  const screen = createStatsScreen(container, {
    series: buildMatchSeries(recorder.log()), totals: recorder.totals(), targetScore: 4,
    players: [
      { slot: 0, name: 'Cyan', color: '#58eaff', score: 2, gaps: 3, distance: 940 },
      { slot: 1, name: 'Pink', color: '#ff6988', score: 3, gaps: 2, distance: 880 },
      { slot: 2, name: 'Lime', color: '#a5ff69', score: 1, gaps: 1, distance: 720 },
    ],
    onContinue: () => { screen.dispose(); show(); },
  });
  const switchLook = document.createElement('button');
  switchLook.textContent = 'Switch look';
  switchLook.addEventListener('click', () => {
    document.documentElement.dataset.look = document.documentElement.dataset.look === 'neon' ? 'oldschool' : 'neon';
  });
  container.querySelector('.stats-screen')?.append(switchLook);
}
show();
