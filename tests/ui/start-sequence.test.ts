import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../src/i18n';
import { createFixture } from '../../dev/fixtures';
import { TICK_RATE } from '../../src/sim/constants';
import {
  createStartSequence,
  formatTarget,
  INTRO_MS,
  introDurationMs,
  READY_MS,
  RULES_MS,
  startSequenceFrame,
} from '../../src/ui/start-sequence';

function paused(round = 1, ticks = 180) {
  const state = createFixture();
  state.round = round;
  state.phase = 'start-pause';
  state.pauseTicksRemaining = ticks;
  return state;
}

describe('start sequence frames', () => {
  afterEach(() => setLanguage('en'));
  it('shows French rules and ready prompt', () => {
    setLanguage('fr');
    expect(formatTarget(2)).toBe('Premier à 10 points - 2 points d’avance');
    expect(startSequenceFrame(paused(), 0, RULES_MS)?.text).toBe('Prêts\u00a0?');
  });
  it('formats the target and lead for 2–6 players', () => {
    for (let players = 2; players <= 6; players++) {
      expect(formatTarget(players)).toBe(`First to ${(players - 1) * 10} points - 2 point lead`);
    }
  });

  it('shows the rules then Ready before the first countdown', () => {
    const state = paused();
    expect(RULES_MS).toBe(1500);
    expect(READY_MS).toBe(1000);
    expect(introDurationMs(state)).toBe(INTRO_MS);
    const rules = { text: 'First to 10 points - 2 point lead', kind: 'message', scale: 1, opacity: 1 };
    const ready = { text: 'Ready?', kind: 'message', scale: 1, opacity: 1 };
    expect(startSequenceFrame(state, 0, 0)).toEqual(rules);
    expect(startSequenceFrame(state, 0, RULES_MS - 1)).toEqual(rules);
    expect(startSequenceFrame(state, 0, RULES_MS)).toEqual(ready);
    expect(startSequenceFrame(state, 0, INTRO_MS - 1)).toEqual(ready);
    expect(startSequenceFrame(state, 0, INTRO_MS)?.text).toBe('3');
  });

  it.each([
    [180, [3, 2, 1]],
    [120, [2, 1]],
    [90, [2, 1]],
  ])('counts down from %i ticks, including a half-second first digit', (ticks, digits) => {
    const state = paused(2, ticks);
    const seen: string[] = [];
    for (let remaining = ticks; remaining > 0; remaining--) {
      state.pauseTicksRemaining = remaining;
      const text = startSequenceFrame(state, 0, 0)?.text;
      if (text && text !== seen[seen.length - 1]) seen.push(text);
    }
    expect(seen).toEqual(digits.map(String));
    if (ticks === 90) {
      state.pauseTicksRemaining = 61;
      expect(startSequenceFrame(state, 0, 0)?.text).toBe('2');
      state.pauseTicksRemaining = 60;
      expect(startSequenceFrame(state, 0, 0)?.text).toBe('1');
    }
  });

  it('skips the intro in later rounds and hides outside a positive start pause', () => {
    const state = paused(2, 120);
    expect(introDurationMs(state)).toBe(0);
    expect(startSequenceFrame(state, 0, 0)?.text).toBe('2');
    state.pauseTicksRemaining = 0;
    expect(startSequenceFrame(state, 0, 0)).toBeUndefined();
    state.pauseTicksRemaining = 1;
    expect(startSequenceFrame(state, 1, 0)).toBeUndefined();
    state.phase = 'running';
    expect(startSequenceFrame(state, 0, 0)).toBeUndefined();
  });

  it('grows and fades within each second using alpha', () => {
    const state = paused(2, 2 * TICK_RATE);
    const early = startSequenceFrame(state, 0, 0)!;
    const interpolated = startSequenceFrame(state, 0.5, 0)!;
    state.pauseTicksRemaining -= TICK_RATE * 0.15;
    const peak = startSequenceFrame(state, 0, 0)!;
    state.pauseTicksRemaining -= TICK_RATE / 2;
    const later = startSequenceFrame(state, 0, 0)!;
    expect(early.text).toBe('2');
    expect(early.scale).toBeCloseTo(0.7);
    expect(early.opacity).toBe(0);
    expect(interpolated.opacity).toBeGreaterThan(early.opacity);
    expect(interpolated.scale).toBeGreaterThan(early.scale);
    expect(peak.opacity).toBeCloseTo(1);
    expect(later.opacity).toBeLessThan(peak.opacity);
    expect(later.scale).toBeGreaterThan(interpolated.scale);
    state.pauseTicksRemaining = TICK_RATE + 1;
    const end = startSequenceFrame(state, 1 - 1e-6, 0)!;
    expect(end.text).toBe('2');
    expect(end.scale).toBeCloseTo(1.4);
    expect(end.opacity).toBeCloseTo(0);
    state.pauseTicksRemaining = TICK_RATE;
    const next = startSequenceFrame(state, 0, 0)!;
    expect(next.text).toBe('1');
    expect(next.opacity).toBe(early.opacity);
    expect(next.scale).toBe(early.scale);
  });

  it('shows the surviving player or a draw at round end', () => {
    const state = createFixture();
    state.phase = 'round-end';
    state.worms[0].alive = false;
    const message = { text: 'Player 2 wins the round', kind: 'message', scale: 1, opacity: 1 };
    expect(startSequenceFrame(state, 0, 0)).toEqual(message);
    state.worms[1].alive = false;
    expect(startSequenceFrame(state, 0, 0)).toEqual({ ...message, text: 'Draw' });
  });

  it('uses the top scorer and slot name at match end, even on a draw', () => {
    const state = createFixture();
    state.phase = 'match-end';
    state.worms[0].alive = false;
    state.worms[1].alive = false;
    state.worms[1].score = state.worms[0].score + 2;
    state.worms.reverse();
    expect(startSequenceFrame(state, 0, 0)).toEqual({
      text: 'Player 2 wins the match!', kind: 'message', scale: 1, opacity: 1,
    });
  });
});

class ElementStub {
  className = '';
  textContent = '';
  hidden = false;
  readonly style = { transform: '', opacity: '', color: '', left: '', top: '' };
  readonly attributes = new Map<string, string>();
  readonly children: ElementStub[] = [];
  readonly ownerDocument = { createElement: () => new ElementStub() };
  parent: ElementStub | undefined;

  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  append(...elements: ElementStub[]) {
    for (const element of elements) {
      element.parent = this;
      this.children.push(element);
    }
  }
  remove() {
    if (!this.parent) return;
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = undefined;
  }
}

describe('start sequence overlay', () => {
  it('skips end messages and counter-rotates countdown and name offset in portrait solo', () => {
    const container = new ElementStub();
    const overlay = createStartSequence(container as unknown as HTMLElement, {
      skipEndMessages: true, rotation: () => 90,
    });
    const root = container.children[0];
    const state = paused(2);
    Object.assign(root, { clientWidth: state.config.arenaWidth * 1.08, clientHeight: state.config.arenaHeight * 1.08 });
    state.worms[0].position = { x: 580, y: 370, z: 0 };
    overlay.update(state, 0.5, 0);
    expect(root.children[0].style.transform).toMatch(/^rotate\(-90deg\) scale\(/);
    const tag = root.children[1].children[0];
    expect(tag.style.transform).toContain('rotate(-90deg)');
    expect(parseFloat(tag.style.left)).toBeCloseTo(state.config.arenaWidth * .54 + 70);
    expect(parseFloat(tag.style.top)).toBeCloseTo(state.config.arenaHeight * .54 - 50);
    state.phase = 'round-end';
    overlay.update(state, 0, 0);
    expect(root.children[0].hidden).toBe(true);
    state.phase = 'match-end';
    overlay.update(state, 0, 0);
    expect(root.children[0].hidden).toBe(true);
    overlay.dispose();
  });

  it('names each worm during the countdown and lets the names fade once play starts', () => {
    const container = new ElementStub();
    const overlay = createStartSequence(container as unknown as HTMLElement);
    const root = container.children[0];
    // A view exactly 1.08 times the arena maps one arena unit to one pixel.
    const state = paused();
    const { arenaWidth, arenaHeight } = state.config;
    Object.assign(root, { clientWidth: arenaWidth * 1.08, clientHeight: arenaHeight * 1.08 });
    state.worms[0].position = { x: arenaWidth / 2 + 100, y: arenaHeight / 2 + 50, z: 0 };
    overlay.update(state, 0, 0);
    const layer = root.children[1];
    const tag = layer.children[0];
    expect(layer.hidden).toBe(false);
    expect(layer.children.map((child) => child.textContent)).toEqual(['Player 1', 'Player 2']);
    expect(parseFloat(tag.style.left)).toBeCloseTo(arenaWidth * 0.54 + 100);
    expect(parseFloat(tag.style.top)).toBeCloseTo(arenaHeight * 0.54 - 80);
    state.phase = 'running';
    state.tick += TICK_RATE / 2;
    overlay.update(state, 0, 0);
    expect(layer.hidden).toBe(false);
    expect(layer.style.opacity).toBe('0.5');
    state.tick += TICK_RATE / 2;
    overlay.update(state, 0, 0);
    expect(layer.hidden).toBe(true);
  });

  it('mounts, switches message and digit classes, clears and disposes', () => {
    const container = new ElementStub();
    const overlay = createStartSequence(container as unknown as HTMLElement);
    const root = container.children[0];
    const content = root.children[0];
    const state = paused();
    expect(root.attributes.get('aria-hidden')).toBe('true');
    expect(content.hidden).toBe(true);
    overlay.update(state, 0, 0);
    expect(content.hidden).toBe(false);
    expect(content.textContent).toBe('First to 10 points - 2 point lead');
    expect(content.className).toBe('start-sequence__content');
    overlay.update(state, 0, RULES_MS);
    expect(content.textContent).toBe('Ready?');
    expect(content.className).not.toContain('--digits');
    overlay.update(state, 0.5, INTRO_MS);
    expect(content.textContent).toBe('3');
    expect(content.className).toBe('start-sequence__content start-sequence__content--digits');
    expect(Number(content.style.opacity)).toBeGreaterThan(0);
    expect(content.style.transform).toMatch(/^scale\(/);
    state.phase = 'round-end';
    state.worms[1].alive = false;
    overlay.update(state, 0, INTRO_MS);
    expect(content.textContent).toBe('Player 1 wins the round');
    expect(content.className).toBe('start-sequence__content');
    state.phase = 'running';
    overlay.update(state, 0, INTRO_MS);
    expect(content.hidden).toBe(true);
    overlay.dispose();
    overlay.dispose();
    overlay.update(state, 0, 0);
    expect(container.children).toHaveLength(0);
  });

  it('centers the overlay, uses system text and DSEG only for digits, and shares HUD glow', () => {
    const css = readFileSync(new URL('../../src/ui/start-sequence.css', import.meta.url), 'utf8');
    const source = readFileSync(new URL('../../src/ui/start-sequence.ts', import.meta.url), 'utf8');
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .map(([, selector, declarations]) => ({ selector: selector.trim(), declarations }));
    expect(source).toContain("import './hud.css'");
    expect(rules.find((rule) => rule.selector === '.start-sequence')?.declarations)
      .toMatch(/place-items\s*:\s*center\s*;/);
    const message = rules.find((rule) => rule.selector === '.start-sequence__content')?.declarations;
    const digits = rules.find((rule) => rule.selector === '.start-sequence__content--digits')?.declarations;
    expect(message).toMatch(/system-ui,\s*sans-serif/);
    expect(message).not.toContain('DSEG7');
    expect(digits).toMatch(/font-family\s*:\s*DSEG7Classic/);
    const shadows = [...css.matchAll(/(?:text|box)-shadow\s*:\s*([^;]+);/g)].map((match) => match[1].trim());
    expect(shadows.length).toBeGreaterThan(0);
    expect(shadows.every((shadow) => shadow === 'var(--hud-glow)' || shadow === 'none')).toBe(true);
    expect(css).not.toMatch(/--hud-glow\s*:/);
  });
});
