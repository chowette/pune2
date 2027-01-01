import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFixture } from '../../dev/hud';
import { setLanguage } from '../../src/i18n';
import type { Insets } from '../../src/ui/touch/layout';
import { createTouchScreen } from '../../src/ui/touch/screen';

class ElementStub extends EventTarget {
  readonly children: ElementStub[] = [];
  readonly attributes = new Map<string, string>();
  parentElement: ElementStub | null = null;
  className = '';
  textContent = '';
  hidden = false;
  type = '';
  clientWidth = 844;
  clientHeight = 390;
  style = { cssText: '', left: '', right: '', top: '', width: '', height: '', maxHeight: '', transform: '', color: '' };
  constructor(readonly ownerDocument: DocumentStub) { super(); }
  get nextSibling(): ElementStub | null { return null; }
  getBoundingClientRect() { return { left: 0, top: 0 }; }
  append(...elements: ElementStub[]) {
    for (const element of elements) {
      element.remove();
      element.parentElement = this;
      this.children.push(element);
    }
  }
  insertBefore(element: ElementStub) { this.append(element); }
  replaceChildren(...elements: ElementStub[]) {
    this.children.forEach((element) => { element.parentElement = null; });
    this.children.length = 0;
    this.textContent = '';
    this.append(...elements);
  }
  remove() {
    if (!this.parentElement) return;
    const siblings = this.parentElement.children;
    siblings.splice(siblings.indexOf(this), 1);
    this.parentElement = null;
  }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  findAll(name: string): ElementStub[] {
    return [...(this.className === name ? [this] : []), ...this.children.flatMap((child) => child.findAll(name))];
  }
}
class DocumentStub {
  readonly defaultView = Object.assign(new EventTarget(), {
    screen: { orientation: Object.assign(new EventTarget(), { angle: 0 }) },
  });
  createElement() { return new ElementStub(this); }
}
function mount(slots: number[], onPause = vi.fn(), held = () => 0,
  insets: Insets = { top: 0, bottom: 0, left: 0, right: 0 }) {
  const document = new DocumentStub();
  const host = document.createElement();
  const stage = document.createElement();
  host.append(stage);
  const screen = createTouchScreen(host as unknown as HTMLElement, stage as unknown as HTMLElement, {
    mode: 'tablet', slots, onPause, held, viewport: () => ({ width: 844, height: 390 }),
    insets: () => insets,
  });
  return { host, stage, screen, onPause };
}
function eightPlayers() {
  const state = createFixture();
  for (let slot = state.worms.length; slot < 8; slot++) {
    state.config.slots.push({ ...state.config.slots[0] });
    state.worms.push({ ...state.worms[0], slot, score: slot * 2 });
  }
  return state;
}
function press(element: ElementStub, type: string) {
  element.dispatchEvent(Object.assign(new Event(type), { clientX: 10, clientY: 10, pointerId: 1 }));
}
afterEach(() => { setLanguage('en'); vi.useRealTimers(); });

describe('touch match screen', () => {
  it('animates inverted arrows without a resting mirror', () => {
    const css = readFileSync(new URL('../../src/ui/touch/touch.css', import.meta.url), 'utf8');
    const inverted = css.match(/\.touch-button\[data-inverted="true"\]\s*\{([^}]+)\}/)?.[1];
    expect(inverted).toContain('animation: touch-arrow-flip');
    expect(inverted).not.toMatch(/\btransform\s*:/);
  });

  it('uses global slot color and score, and flips only glyphs for inverted controls', () => {
    const { host, screen } = mount([4, 1], vi.fn(), () => 1);
    const state = createFixture();
    screen.update(state);
    const buttons = host.findAll('touch-button');
    const scores = host.findAll('touch-score');
    expect(scores[0].style.color).toBe(state.config.slots[4].color);
    expect(scores[0].children[0].textContent).toBe('8');
    expect(buttons[0].style.color).toBe(state.config.slots[4].color);
    expect(buttons[0].attributes.get('data-held')).toBe('true');
    const before = buttons.map((button) => button.textContent);
    state.worms[4].effects.push({ kind: 'inverted-controls', ticksLeft: 100 });
    screen.update(state);
    expect(buttons[0].textContent).toBe(before[1]);
    expect(buttons[1].textContent).toBe(before[0]);
    expect(buttons[0].attributes.get('data-held')).toBe('true');
    state.worms[4].alive = false;
    screen.update(state);
    expect(buttons[0].textContent).toBe(before[0]);
    screen.dispose();
  });

  it('shows French end boards per seat and hides them while playing', () => {
    setLanguage('fr');
    const { host, screen } = mount([1, 4]);
    const state = createFixture();
    screen.update(state);
    expect(host.findAll('touch-board').every((board) => board.hidden)).toBe(true);
    state.phase = 'round-end';
    state.worms.forEach((worm) => { worm.alive = worm.slot === 4; });
    screen.update(state);
    const boards = host.findAll('touch-board');
    expect(boards).toHaveLength(2);
    expect(boards[0].children[0].textContent).toBe('Player 5 remporte la manche');
    expect(boards[0].children[1].textContent).toContain('Premier à');
    expect(boards[0].children[6].style.color).toBe(state.config.slots[4].color);
    state.phase = 'match-end';
    screen.update(state);
    expect(boards[0].children[0].textContent).toContain('remporte la partie');
    screen.dispose();
  });

  it('positions the solo rivals inside the insets and shares the score long-press behavior', () => {
    vi.useFakeTimers();
    const { host, screen, onPause } = mount([0], vi.fn(), () => 0, { top: 47, right: 47, bottom: 12, left: 0 });
    screen.update(eightPlayers());
    const [rivals] = host.findAll('touch-rivals');
    expect(rivals.children).toHaveLength(7);
    expect(rivals.type).toBe('button');
    expect(rivals.style.top).toBe('55px');
    expect(rivals.style.right).toBe('59px');
    expect(parseFloat(rivals.style.top) + parseFloat(rivals.style.maxHeight))
      .toBeLessThan(screen.layout().seats[0].right.hit.y);
    press(rivals, 'pointerdown');
    vi.advanceTimersByTime(599);
    expect(onPause).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onPause).toHaveBeenCalledOnce();
    expect(screen.pauseRotation()).toBe(0);
    press(rivals, 'pointerdown');
    screen.dispose();
    vi.advanceTimersByTime(600);
    expect(onPause).toHaveBeenCalledOnce();
  });

  it('puts all seven rivals in each duel score group', () => {
    const { host, screen } = mount([0, 1]);
    screen.update(eightPlayers());
    const [first, second] = host.findAll('touch-score__rivals');
    expect(first.children.map((element) => element.textContent)).toEqual(['2', '4', '6', '8', '10', '12', '14']);
    expect(second.children.map((element) => element.textContent)).toEqual(['0', '4', '6', '8', '10', '12', '14']);
    screen.dispose();
  });

  it('gives observers an upright score list that opens pause on long press', () => {
    vi.useFakeTimers();
    const { host, screen, onPause, stage } = mount([]);
    const state = eightPlayers();
    screen.update(state);
    expect(host.findAll('touch-button')).toHaveLength(0);
    const score = host.findAll('touch-score')[0];
    expect(score.children).toHaveLength(8);
    expect(score.children.every((row) => row.children.length === 2)).toBe(true);
    expect(score.style.height).toBe('');
    expect(screen.layout().observerScore).not.toBeNull();
    press(score, 'pointerdown');
    vi.advanceTimersByTime(599);
    expect(onPause).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onPause).toHaveBeenCalledOnce();
    expect(screen.pauseRotation()).toBe(0);
    state.phase = 'round-end';
    screen.update(state);
    expect(host.findAll('touch-board')).toHaveLength(1);
    screen.dispose();
    expect(stage.parentElement).toBe(host);
  });
});
