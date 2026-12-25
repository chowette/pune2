import type { ReadonlySimState, Vec3 } from '../sim/types';
import { t } from '../i18n';
import { PICKUP_STYLE } from '../render/pickup-style';
import type { BonusClass, PlayerTotals } from '../stats/types';
import type { Hud } from './types';
import { createBonusIcon } from './bonus-icon';
import './hud.css';

export interface HudPlayer {
  readonly slot: number;
  readonly name: string;
  readonly color: string;
  readonly score: string;
  readonly gaps: string;
  readonly distance: string;
}

/** Present match totals without locale-dependent separators or fractional distance. */
export function formatHudPlayers<Point>(state: ReadonlySimState<Point>): HudPlayer[] {
  return state.worms.map((worm) => {
    const player = state.config.slots[worm.slot];
    return {
      slot: worm.slot,
      name: player?.name ?? t('defaultPlayer', worm.slot + 1),
      color: player?.color ?? '#ffffff',
      score: String(worm.score),
      gaps: String(worm.gapsCrossed),
      distance: String(Math.round(worm.distance)),
    };
  });
}

interface PlayerElements {
  readonly block: HTMLElement;
  readonly name: HTMLElement;
  readonly score: HTMLElement;
  readonly gaps: HTMLElement;
  readonly distance: HTMLElement;
  readonly chips?: HTMLElement;
  readonly counts?: Readonly<Record<BonusClass, HTMLElement>>;
}

/** Mount an independently disposable HUD inside the supplied overlay container. */
export function createHud<Point = Vec3>(
  container: HTMLElement, observing = false, totals?: () => readonly PlayerTotals[],
): Hud<Point> {
  const document = container.ownerDocument;
  const panel = document.createElement('aside');
  panel.className = 'hud';
  panel.setAttribute('aria-label', t('playerScores'));
  if (observing) {
    const label = document.createElement('p');
    label.className = 'hud-observing';
    label.textContent = t('observing');
    panel.append(label);
    panel.setAttribute('data-observing', 'true');
  }
  container.append(panel);
  const players = new Map<number, PlayerElements>();
  let disposed = false;

  function createPlayer(): PlayerElements {
    const block = document.createElement('section');
    block.className = 'hud-player';
    const name = document.createElement('div');
    name.className = 'hud-player__name';
    const stats = document.createElement('div');
    stats.className = 'hud-player__stats';

    function stat(label: string, kind: string): { row: HTMLElement; value: HTMLElement } {
      const row = document.createElement('div');
      row.className = `hud-player__stat hud-player__${kind}`;
      const caption = document.createElement('span');
      caption.className = 'hud-player__label';
      caption.textContent = t('statCaption', label);
      const value = document.createElement('span');
      value.className = 'hud-player__value';
      row.append(caption, value);
      return { row, value };
    }

    const score = stat(t('score'), 'score');
    const gaps = stat(t('gapsCrossed'), 'gaps');
    const distance = stat(t('distance'), 'distance');
    stats.append(gaps.row, distance.row);
    block.append(name);
    let chips: HTMLElement | undefined;
    let counts: Record<BonusClass, HTMLElement> | undefined;
    if (totals) {
      chips = document.createElement('span');
      chips.className = 'hud-player__chips';
      counts = {} as Record<BonusClass, HTMLElement>;
      for (const kind of ['good', 'bad', 'global'] as const) {
        const chip = document.createElement('span');
        chip.className = 'hud-player__chip';
        chip.style.setProperty('--chip-color', PICKUP_STYLE[kind].color);
        const value = document.createElement('span');
        chip.append(createBonusIcon(document, kind), value);
        chips.append(chip);
        counts[kind] = chip;
      }
      block.append(chips);
    }
    block.append(score.row, stats);
    return { block, name, score: score.value, gaps: gaps.value, distance: distance.value, chips, counts };
  }

  function setValue(element: HTMLElement, value: string): void {
    element.textContent = value;
    element.setAttribute('data-ghost', value.replace(/\d/g, '8').replace(/[^\d]/g, ' '));
  }

  return {
    update(state) {
      if (disposed) return;
      const current = formatHudPlayers(state);
      const showChips = !!totals && state.config.bonuses.enabled && state.config.bonuses.kinds.length > 0;
      const totalsBySlot = new Map((showChips ? totals?.() ?? [] : []).map((total) => [total.slot, total]));
      panel.setAttribute('data-compact', String(current.length >= 7));
      panel.setAttribute('data-chips', String(showChips));
      const slots = new Set(current.map((player) => player.slot));
      for (const [slot, elements] of players) {
        if (!slots.has(slot)) {
          elements.block.remove();
          players.delete(slot);
        }
      }
      for (const player of current) {
        let elements = players.get(player.slot);
        if (!elements) {
          elements = createPlayer();
          players.set(player.slot, elements);
        }
        elements.block.style.setProperty('--player-color', player.color);
        elements.name.textContent = player.name;
        if (elements.chips && elements.counts) {
          elements.chips.hidden = !showChips;
          const total = totalsBySlot.get(player.slot);
          for (const kind of ['good', 'bad', 'global'] as const) {
            const collected = total?.collected.byClass[kind] ?? 0;
            const received = total?.received.byClass[kind] ?? 0;
            const chip = elements.counts[kind];
            const label = kind === 'bad'
              ? t('badBonuses', collected, received)
              : t(kind === 'good' ? 'goodBonuses' : 'globalBonuses', collected);
            chip.setAttribute('title', label);
            chip.setAttribute('aria-label', label);
            const value = chip.lastElementChild;
            if (value) value.textContent = kind === 'bad' ? `${collected}/${received}` : String(collected);
          }
        }
        setValue(elements.score, player.score);
        setValue(elements.gaps, player.gaps);
        setValue(elements.distance, player.distance);
        panel.append(elements.block);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      players.clear();
      panel.remove();
    },
  };
}
