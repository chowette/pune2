import { MIN_WIN_LEAD, TICK_RATE } from '../sim/constants';
import { t } from '../i18n';
import { targetScore } from '../sim/match';
import type { ReadonlySimState, Vec3 } from '../sim/types';
import { createNameTags } from './name-tags';
import './hud.css';
import './start-sequence.css';

export const RULES_MS = 1500;
export const READY_MS = 1000;
export const INTRO_MS = RULES_MS + READY_MS;

export interface StartSequenceFrame {
  readonly text: string;
  readonly kind: 'message' | 'digits';
  readonly scale: number;
  readonly opacity: number;
}

export interface StartSequence<Point = Vec3> {
  update(state: ReadonlySimState<Point>, alpha: number, introElapsedMs: number): void;
  dispose(): void;
}

export function formatTarget(players: number): string {
  return t('targetRules', targetScore(players), MIN_WIN_LEAD);
}

/** Only the first round has a loop-held intro before simulation tick 1. */
export function introDurationMs<Point>(state: ReadonlySimState<Point>): number {
  return state.round === 1 ? INTRO_MS : 0;
}

/** Describe the overlay without changing the simulation or reading a clock. */
export function startSequenceFrame<Point>(
  state: ReadonlySimState<Point>,
  alpha: number,
  introElapsedMs: number,
): StartSequenceFrame | undefined {
  if (state.phase === 'round-end' || state.phase === 'match-end') {
    const winner = state.phase === 'round-end'
      ? state.worms.find((worm) => worm.alive)
      : state.worms.reduce((best, worm) => worm.score > best.score ? worm : best);
    const text = winner
      ? t(state.phase === 'round-end' ? 'roundWinner' : 'sequenceWinner', state.config.slots[winner.slot].name)
      : t('draw');
    return { text, kind: 'message', scale: 1, opacity: 1 };
  }
  if (state.phase !== 'start-pause') return undefined;
  if (state.round === 1 && introElapsedMs < INTRO_MS) {
    return {
      text: introElapsedMs < RULES_MS ? formatTarget(state.worms.length) : t('ready'),
      kind: 'message',
      scale: 1,
      opacity: 1,
    };
  }

  const remaining = state.pauseTicksRemaining - alpha;
  if (remaining <= 0) return undefined;
  const digit = Math.ceil(remaining / TICK_RATE);
  const progress = 1 - (remaining / TICK_RATE - (digit - 1));
  return {
    text: String(digit),
    kind: 'digits',
    scale: 0.7 + 0.7 * progress,
    opacity: progress <= 0.15 ? progress / 0.15 : (1 - progress) / 0.85,
  };
}

/** Mount on the positioned canvas stage, not on the HUD sidebar. */
export function createStartSequence<Point = Vec3>(
  container: HTMLElement, options: { skipEndMessages?: boolean; rotation?: () => number } = {},
): StartSequence<Point> {
  const overlay = container.ownerDocument.createElement('div');
  overlay.className = 'start-sequence';
  overlay.setAttribute('aria-hidden', 'true');
  const content = container.ownerDocument.createElement('span');
  content.className = 'start-sequence__content';
  content.hidden = true;
  overlay.append(content);
  container.append(overlay);
  const names = createNameTags(overlay, options.rotation);
  let disposed = false;

  return {
    update(state, alpha, introElapsedMs) {
      if (disposed) return;
      names.update(state as ReadonlySimState);
      const frame = options.skipEndMessages && (state.phase === 'round-end' || state.phase === 'match-end')
        ? undefined : startSequenceFrame(state, alpha, introElapsedMs);
      content.hidden = !frame;
      if (!frame) return;
      content.textContent = frame.text;
      content.className = frame.kind === 'digits'
        ? 'start-sequence__content start-sequence__content--digits'
        : 'start-sequence__content';
      const rotation = options.rotation?.() ?? 0;
      content.style.transform = `${rotation ? `rotate(${-rotation}deg) ` : ''}scale(${frame.scale})`;
      content.style.opacity = String(frame.opacity);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      overlay.remove();
    },
  };
}
