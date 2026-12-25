import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../src/i18n';
import type { StatsScreenProps } from '../../src/stats/types';
import type { Renderer } from '../../src/render/types';
import type { ReadonlySimState } from '../../src/sim/types';
import { buildChartModel } from '../../src/ui/stats/charts';
import { recordRoundShots } from '../../src/ui/stats/round-shots';
import { createStatsScreen } from '../../src/ui/stats/screen';

afterEach(() => setLanguage('en'));

function fixture(): StatsScreenProps {
  return {
    series: {
      scores: [
        { slot: 0, steps: [{ tick: 0, score: 0 }, { tick: 30, score: 2 }, { tick: 90, score: 3 }] },
        { slot: 1, steps: [{ tick: 0, score: 0 }, { tick: 60, score: 1 }] },
      ],
      rounds: [
        { round: 1, start: 0, end: 60, winner: 0 },
        { round: 2, start: 60, end: 120, winner: null },
      ],
      deaths: [{ tick: 30, worm: 1, cause: { kind: 'trail', owner: 0 } }],
      alive: [
        { round: 1, worm: 0, start: 0, end: 60 },
        { round: 1, worm: 1, start: 0, end: 30, cause: { kind: 'trail', owner: 0 } },
      ],
      duration: 120, partial: false,
    },
    totals: [],
    players: [
      { slot: 0, name: 'Red', color: '#f00', score: 3, gaps: 1, distance: 23 },
      { slot: 1, name: 'Blue', color: '#00f', score: 1, gaps: 2, distance: 45 },
    ],
    targetScore: 4, onContinue: () => {},
  };
}

describe('statistics chart model', () => {
  it('renders French chart labels and decimal running time', () => {
    setLanguage('fr');
    class Element {
      children: Element[] = [];
      textContent = '';
      className = '';
      style: Record<string, string> = {};
      attributes = new Map<string, string>();
      classList = { add: () => {} };
      ownerDocument = doc;
      append(...children: Element[]) { this.children.push(...children); }
      setAttribute(key: string, value: string) { this.attributes.set(key, value); }
      addEventListener() {}
      removeEventListener() {}
      focus() {}
      remove() {}
    }
    const doc = { createElement: () => new Element(), createElementNS: () => new Element() };
    const root = new Element();
    createStatsScreen(root as unknown as HTMLElement, fixture());
    const screen = root.children[0];
    expect(screen.attributes.get('aria-label')).toBe('Statistiques de la partie');
    expect(buildChartModel(fixture()).deaths[0].label).toBe('traînée\u00a0: Red');
    expect(screen.children[1].children.some((item) => item.textContent === '2,0 s de jeu')).toBe(true);
    expect(screen.children.some((item) => item.textContent === 'Continuer')).toBe(true);
  });
  it('uses one running-time axis for score, dividers, deaths and alive bars', () => {
    const model = buildChartModel(fixture());
    const quarter = model.left + (model.right - model.left) / 4;
    const half = model.left + (model.right - model.left) / 2;
    expect(model.seconds).toBe(2);
    expect(model.deaths[0]).toMatchObject({ x: quarter, label: 'trail: Red', color: '#00f' });
    expect(model.bars[1]).toMatchObject({ x1: model.left, x2: quarter, label: 'trail: Red' });
    expect(model.dividers).toEqual([{ x: model.left, round: 1 }, { x: half, round: 2 }]);
    expect(model.wins[0]).toMatchObject({ x: half, winner: 0, color: '#f00' });
    expect(model.targetY).toBe(model.scoreTop);
    expect(model.lines[0].path).toContain(`H ${quarter} V`);
    expect(model.lines[0].path).toMatch(new RegExp(`H ${model.right}$`));
  });

  it('hides alive-bar cause labels that would overlap and leaves a gap between rounds', () => {
    const props = fixture();
    const cause = { kind: 'trail', owner: 0 } as const;
    const model = buildChartModel({ ...props, series: { ...props.series, alive: [
      { round: 1, worm: 1, start: 0, end: 10, cause },
      { round: 2, worm: 1, start: 10, end: 20, cause },
      { round: 3, worm: 1, start: 20, end: 120, cause },
    ] } });
    expect(model.bars.map((bar) => bar.labelVisible)).toEqual([true, false, true]);
    expect(model.bars[2].labelAnchor).toBe('end');
    expect(model.bars[1].x1).toBeGreaterThan(model.bars[0].x2);
  });

  it('shades each lead in the color of the leader and leaves ties unshaded', () => {
    const props = fixture();
    const model = buildChartModel({ ...props, series: { ...props.series, scores: [
      { slot: 0, steps: [{ tick: 0, score: 0 }, { tick: 30, score: 2 }, { tick: 60, score: 3 }] },
      { slot: 1, steps: [{ tick: 0, score: 0 }, { tick: 90, score: 5 }] },
    ] } });
    const width = model.right - model.left;
    expect(model.shading).toEqual([
      { x: model.left + width / 4, width: width / 2, slot: 0, color: '#f00' },
      { x: model.left + width * 3 / 4, width: width / 4, slot: 1, color: '#00f' },
    ]);
  });

  it('propagates partial status and handles empty or zero-duration series', () => {
    const props = fixture();
    const model = buildChartModel({ ...props, series: {
      scores: [], rounds: [], deaths: [], alive: [], duration: 0, partial: true,
    } });
    expect(model.partial).toBe(true);
    expect(model.seconds).toBe(0);
    expect(model.shading).toEqual([]);
    expect(Number.isFinite(model.targetY)).toBe(true);
  });
});

describe('round thumbnails', () => {
  it('copies the arena, without its margins, only on a frame that shows the round end', () => {
    const drawImage = vi.fn();
    const shot = { width: 0, height: 0, getContext: () => ({ drawImage }), toDataURL: () => 'data:shot' };
    const canvas = { width: 2000, height: 1080, ownerDocument: { createElement: () => shot } } as unknown as HTMLCanvasElement;
    const inner = { render: vi.fn() } as unknown as Renderer;
    const { renderer, shots } = recordRoundShots(inner, canvas);
    const state = (phase: string) => ({ phase, round: 3, config: { arenaWidth: 1600, arenaHeight: 1000 } }) as
      unknown as ReadonlySimState;
    const ended = [{ type: 'round-end', tick: 1, survivor: null }] as const;
    renderer.render(state('running'), state('running'), 1, ended);
    renderer.render(state('round-end'), state('round-end'), 1, []);
    renderer.render(state('round-end'), state('round-end'), 1, ended);

    expect(inner.render).toHaveBeenCalledTimes(3);
    expect(shots).toEqual([{ round: 3, image: 'data:shot' }]);
    const [, x, y, width, height] = drawImage.mock.calls[0];
    expect([x, y, width, height].map(Math.round)).toEqual([184, 30, 1632, 1020]);
    expect(shot).toMatchObject({ width: 1280, height: 800 });
  });
});
