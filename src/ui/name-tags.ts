import { arenaViewHeight } from '../render/arena-framing';
import { TICK_RATE } from '../sim/constants';
import type { ReadonlySimState } from '../sim/types';

// Arena units above the head, clear of the aim arrow.
const NAME_OFFSET = 30;
const FADE_TICKS = TICK_RATE;

/** Player names above their worms while a round starts, on a layer covering the canvas. */
export function createNameTags(overlay: HTMLElement, rotation: () => number = () => 0) {
  const layer = overlay.ownerDocument.createElement('div');
  layer.className = 'name-tags';
  layer.hidden = true;
  overlay.append(layer);
  const tags = new Map<number, HTMLElement>();
  let pausedAt: number | undefined;

  return {
    update(state: ReadonlySimState): void {
      if (state.phase === 'start-pause') pausedAt = state.tick;
      // Ticks since the countdown ended: the names fade out over the first moments of play.
      const elapsed = pausedAt === undefined ? Infinity : state.tick - pausedAt;
      layer.hidden = !(state.phase === 'start-pause' || (state.phase === 'running' && elapsed < FADE_TICKS));
      if (layer.hidden) return;
      layer.style.opacity = String(1 - elapsed / FADE_TICKS);
      const { arenaWidth, arenaHeight } = state.config;
      const { clientWidth: width, clientHeight: height } = overlay;
      const scale = height / arenaViewHeight(arenaWidth, arenaHeight, width / height);
      const rotated = rotation() === 90;
      for (const worm of state.worms) {
        let tag = tags.get(worm.slot);
        if (!tag) {
          tag = overlay.ownerDocument.createElement('span');
          tag.className = 'name-tags__name';
          tag.textContent = state.config.slots[worm.slot].name;
          tag.style.color = state.config.slots[worm.slot].color;
          tags.set(worm.slot, tag);
          layer.append(tag);
        }
        // Screen y grows downwards, arena y upwards.
        tag.style.left = `${width / 2 + (worm.position.x - arenaWidth / 2 - (rotated ? NAME_OFFSET : 0)) * scale}px`;
        tag.style.top = `${height / 2 - (worm.position.y + (rotated ? 0 : NAME_OFFSET) - arenaHeight / 2) * scale}px`;
        tag.style.transform = rotated ? 'translate(-50%, -50%) rotate(-90deg)' : '';
      }
    },
  };
}
