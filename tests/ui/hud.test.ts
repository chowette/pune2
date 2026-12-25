import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../src/i18n';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createFixture } from '../../dev/fixtures';
import { createFixture as createHudFixture } from '../../dev/hud';
import { createHud, formatHudPlayers } from '../../src/ui/hud';
import { ONLINE_PLAYER_COLORS, PLAYER_COLORS } from '../../src/ui/palette';
import { createStatsRecorder } from '../../src/stats/recorder';
import { PICKUP_STYLE } from '../../src/render/pickup-style';

describe('HUD formatting', () => {
  afterEach(() => setLanguage('en'));
  it('shows each fixture player and their match totals in slot colors', () => {
    expect(formatHudPlayers(createFixture())).toEqual([
      { slot: 0, name: 'Player 1', color: PLAYER_COLORS[0], score: '4', gaps: '1', distance: '320' },
      { slot: 1, name: 'Player 2', color: PLAYER_COLORS[1], score: '2', gaps: '0', distance: '260' },
    ]);
  });

  class ElementStub {
    className = '';
    textContent = '';
    readonly children: ElementStub[] = [];
    readonly attributes = new Map<string, string>();
    readonly properties = new Map<string, string>();
    readonly style = { setProperty: (name: string, value: string) => this.properties.set(name, value) };
    parent: ElementStub | undefined;
    hidden = false;
    get lastElementChild() { return this.children.at(-1); }
    readonly ownerDocument = { createElement: () => new ElementStub(), createElementNS: () => new ElementStub() };

    append(...elements: ElementStub[]) {
      for (const element of elements) {
        element.remove();
        element.parent = this;
        this.children.push(element);
      }
    }

    remove() {
      if (!this.parent) return;
      const siblings = this.parent.children;
      siblings.splice(siblings.indexOf(this), 1);
      this.parent = undefined;
    }

    setAttribute(name: string, value: string) {
      this.attributes.set(name, value);
    }
  }

  function mountFixture() {
    const container = new ElementStub();
    const hud = createHud(container as unknown as HTMLElement);
    return { container, hud };
  }

  describe('digital HUD', () => {
    it('renders French score captions', () => {
      setLanguage('fr');
      const { container, hud } = mountFixture();
      hud.update(createFixture());
      const panel = container.children[0];
      expect(panel.attributes.get('aria-label')).toBe('Scores des joueurs');
      expect(panel.children[0].children[2].children[0].children[0].textContent).toBe('Trous traversés\u00a0: ');
      hud.dispose();
    });
    const css = readFileSync(new URL('../../src/ui/hud.css', import.meta.url), 'utf8');
    const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .map(([, selector, declarations]) => ({ selector: selector.trim(), declarations }));

    it('labels observation separately from player scores', () => {
      const container = new ElementStub();
      const hud = createHud(container as unknown as HTMLElement, true);
      hud.update(createFixture());
      const panel = container.children[0];
      expect(panel.attributes.get('data-observing')).toBe('true');
      expect(panel.children[0].textContent).toBe('Observing');
      expect(panel.children.slice(1).map((child) => child.className)).toEqual(['hud-player', 'hud-player']);
      hud.dispose();
    });

    it('updates separate labels, values and unlit digit ghosts across ticks', () => {
      const { container, hud } = mountFixture();
      const state = createFixture();
      state.worms[0].score = 9;
      hud.update(state);
      const [name, score, stats] = container.children[0].children[0].children;
      expect(name.textContent).toBe('Player 1');
      expect(score.children.map((child) => child.textContent)).toEqual(['Score: ', '9']);
      expect(score.children.map((child) => child.className)).toEqual(['hud-player__label', 'hud-player__value']);
      expect(score.children[1].attributes.get('data-ghost')).toBe('8');
      expect(stats.children.map((row) => row.children.map((child) => child.textContent)))
        .toEqual([['Gaps crossed: ', '1'], ['Distance: ', '320']]);

      state.worms[0].score = 10;
      state.worms[0].gapsCrossed = 12;
      state.worms[0].distance = 45;
      hud.update(state);
      expect(score.children[1].textContent).toBe('10');
      expect(score.children[1].attributes.get('data-ghost')).toBe('88');
      expect(stats.children.map((row) => [row.children[1].textContent, row.children[1].attributes.get('data-ghost')]))
        .toEqual([['12', '88'], ['45', '88']]);
    });

    it('renders the six-slot fixture with every color and decimal digit', () => {
      const { container, hud } = mountFixture();
      const state = createHudFixture();
      hud.update(state);
      const blocks = container.children[0].children;
      expect(blocks).toHaveLength(6);
      expect(blocks.map((block) => block.className)).toEqual(Array(6).fill('hud-player'));
      expect(blocks.map((block) => block.properties.get('--player-color'))).toEqual([...PLAYER_COLORS]);
      const digits = blocks.flatMap((block) => [
        block.children[1].children[1].textContent,
        ...block.children[2].children.map((row) => row.children[1].textContent),
      ]).join('');
      for (const digit of '0123456789') expect(digits).toContain(digit);
    });

    it('renders eight online slots and switches to compact mode', () => {
      const { container, hud } = mountFixture();
      const six = createHudFixture();
      const slots = ONLINE_PLAYER_COLORS.map((color, index) => ({
        ...six.config.slots[index % 6], name: `Player ${index + 1}`, color,
      }));
      const state = {
        ...six,
        config: { ...six.config, slots },
        worms: slots.map((_, slot) => ({ ...six.worms[slot % 6], slot })),
      };
      hud.update(state);
      const panel = container.children[0];
      expect(panel.attributes.get('data-compact')).toBe('true');
      expect(panel.children).toHaveLength(8);
      expect(panel.children.map((block) => block.properties.get('--player-color'))).toEqual([...ONLINE_PLAYER_COLORS]);
      expect(panel.children[7].children[0].textContent).toBe('Player 8');
      hud.update(six);
      expect(panel.attributes.get('data-compact')).toBe('false');
      expect(panel.children).toHaveLength(6);
    });

    it('shows accessible class totals for two and eight players and hides disabled bonuses', () => {
      const recorder = createStatsRecorder([0, 1]);
      const position = { x: 0, y: 0, z: 0 };
      recorder.record(4, [
        { type: 'pickup', tick: 1, worm: 0, kind: 'fast', position, targets: [0] },
        { type: 'pickup', tick: 2, worm: 0, kind: 'slow', position, targets: [1] },
        { type: 'pickup', tick: 3, worm: 1, kind: 'slow', position, targets: [0] },
        { type: 'pickup', tick: 4, worm: 0, kind: 'clear-board', position, targets: [0, 1] },
      ]);
      const container = new ElementStub();
      const hud = createHud(container as unknown as HTMLElement, false, () => recorder.totals());
      const fixture = createFixture();
      const state = { ...fixture, config: { ...fixture.config,
        bonuses: { ...fixture.config.bonuses, enabled: true, kinds: ['fast' as const] } } };
      hud.update(state);
      const panel = container.children[0];
      const [name, chips] = panel.children[0].children;
      expect(name.textContent).toBe('Player 1');
      expect(chips.hidden).toBe(false);
      expect(chips.children.map((chip) => chip.children[1].textContent)).toEqual(['1', '1/1', '1']);
      expect(chips.children.map((chip) => chip.properties.get('--chip-color')))
        .toEqual([PICKUP_STYLE.good.color, PICKUP_STYLE.bad.color, PICKUP_STYLE.global.color]);
      expect(chips.children[1].attributes.get('title')).toBe('Bad bonuses: 1 collected, 1 received');
      expect(chips.children[1].attributes.get('aria-label')).toBe('Bad bonuses: 1 collected, 1 received');
      expect(chips.children[0].children[0].children[0].attributes.get('points')).toBe('6,1 11,11 1,11');
      expect(chips.children[1].children[0].children[0].attributes.get('points')).toBe('6,1 11,6 6,11 1,6');
      expect(chips.children[2].children[0].children[0].attributes.get('r')).toBe('5');
      const slots = ONLINE_PLAYER_COLORS.map((color, slot) => ({ ...state.config.slots[slot % 2], color }));
      hud.update({ ...state, config: { ...state.config, slots },
        worms: slots.map((_, slot) => ({ ...state.worms[slot % 2], slot })) });
      expect(panel.attributes.get('data-compact')).toBe('true');
      expect(panel.attributes.get('data-chips')).toBe('true');
      expect(panel.children[7].children[1].children.map((chip) => chip.children[1].textContent))
        .toEqual(['0', '0/0', '0']);
      hud.update({ ...state, config: { ...state.config, bonuses: { ...state.config.bonuses, enabled: false } } });
      expect(panel.attributes.get('data-chips')).toBe('false');
      expect(panel.children[0].children[1].hidden).toBe(true);
      hud.update({ ...state, config: { ...state.config, bonuses: { ...state.config.bonuses, kinds: [] } } });
      expect(panel.children[0].children[1].hidden).toBe(true);
    });

    it('budgets the score line and wrapped stats at the review viewport heights', () => {
      function styles(selector: string): Record<string, string> {
        const declarations = rules.find((rule) => rule.selector === selector)?.declarations ?? '';
        return Object.fromEntries([...declarations.matchAll(/([\w-]+):\s*([^;]+);/g)]
          .map(([, property, value]) => [property, value.trim()]));
      }

      const compact = '.hud[data-compact="true"]';
      const panel = styles(compact);
      const root = styles(':root');
      const player = styles(`${compact} .hud-player`);
      const stats = styles(`${compact} .hud-player__stats`);
      const px = (shorthand: string) => {
        const [vertical] = shorthand.split(/\s+/);
        expect(vertical).toMatch(/^(?:\d+\.?\d*|\.\d+)(?:px|rem)$/);
        return parseFloat(vertical) * (vertical.endsWith('rem') ? 16 : 1);
      };
      const fontSize = (selector: string) => {
        const size = styles(`${compact} ${selector}`)['font-size'] ?? styles(selector)['font-size'];
        const variable = size.match(/^var\((--[\w-]+)\)$/)?.[1];
        return px(variable ? (panel[variable] ?? root[variable]) : size);
      };
      const score = '.hud-player__score';
      const lineHeight = Number(panel['line-height']);
      const scoreHeightRule = styles(`${compact} ${score}`)['line-height'] ?? styles(score)['line-height'];
      const scoreLineHeight = scoreHeightRule === 'inherit' ? lineHeight : Number(scoreHeightRule);
      const scoreStrut = fontSize(score) * scoreLineHeight;
      const blockBudget = (viewportHeight: number, count: number) =>
        (viewportHeight - 2 * px(panel.padding) - (count - 1) * px(panel.gap)) / count;

      // The old 48px score row already exceeded this budget before adding the stats.
      expect(scoreStrut, 'score row line box').toBeLessThanOrEqual(blockBudget(426, 8));

      const label = fontSize('.hud-player__label');
      const statLine = Math.max(label, fontSize('.hud-player__value')) * lineHeight;
      const topLine = Math.max(scoreStrut, fontSize(`${score} .hud-player__value`) * scoreLineHeight,
        label * Math.max(lineHeight, scoreLineHeight));
      // Name and score share one line; gaps and distance may take two.
      expect(player.display).toBe('grid');
      expect(player['grid-template-columns']).toBe('minmax(0, 1fr) auto');
      const chipsPlayer = styles(`${compact}[data-chips="true"] .hud-player`);
      expect(chipsPlayer['grid-template-columns']).toBe('minmax(0, 1fr) auto auto');
      const chips = styles('.hud-player__chips:not([hidden])');
      expect(px(panel['--hud-label-size']) * lineHeight).toBeLessThanOrEqual(topLine);
      expect(chips['line-height']).toBe('inherit');
      expect(stats['grid-column']).toBe('1 / -1');
      expect(panel['grid-auto-rows']).toBe('minmax(min-content, 1fr)');
      const block = topLine + 2 * statLine + px(player.gap) + px(stats.gap) + 2 * px(player.padding);
      for (const height of [426, 546, 993]) {
        for (const count of [7, 8]) {
          expect(block, `${count} players at ${height}px inner height`).toBeLessThanOrEqual(blockBudget(height, count));
        }
      }
    });

    it('uses the bundled font, root-only glow and a tunable width', () => {
      const root = rules.find((rule) => rule.selector === ':root');
      const oldschool = rules.find((rule) => rule.selector === ':root[data-look="oldschool"]');
      expect(root?.declarations).toMatch(/--hud-width\s*:/);
      expect(root?.declarations).toMatch(/--hud-glow\s*:[^;]*currentColor/);
      expect(oldschool?.declarations).toMatch(/--hud-glow\s*:\s*none\s*;/);
      expect(rules.filter((rule) => /--hud-glow\s*:/.test(rule.declarations))
        .map((rule) => rule.selector)).toEqual([':root', ':root[data-look="oldschool"]']);
      const shadows = [...css.matchAll(/(?:text|box)-shadow\s*:\s*([^;]+);/g)].map((match) => match[1].trim());
      expect(shadows.length).toBeGreaterThan(0);
      expect(shadows.every((shadow) => shadow === 'var(--hud-glow)' || shadow === 'none')).toBe(true);
      const fontUrl = css.match(/url\(['"]?(\/fonts\/[^'")]+)['"]?\)/)?.[1];
      expect(fontUrl).toBe('/fonts/DSEG7Classic-Bold.woff2');
      expect(existsSync(fileURLToPath(new URL(`../../assets${fontUrl}`, import.meta.url)))).toBe(true);
      expect(existsSync(fileURLToPath(new URL('../../assets/fonts/DSEG-LICENSE.txt', import.meta.url)))).toBe(true);
    });
  });

  it('rounds fractional distance and resolves players by slot, not worm order', () => {
    const state = createFixture();
    state.worms[0].distance = 1234.5;
    state.worms[0].score = 12;
    state.worms[0].gapsCrossed = 7;
    state.worms.reverse();
    expect(formatHudPlayers(state)).toEqual([
      { slot: 1, name: 'Player 2', color: PLAYER_COLORS[1], score: '2', gaps: '0', distance: '260' },
      { slot: 0, name: 'Player 1', color: PLAYER_COLORS[0], score: '12', gaps: '7', distance: '1235' },
    ]);
  });
});
