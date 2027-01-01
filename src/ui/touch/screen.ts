import { modifiers } from '../../sim/bonuses/core';
import type { ReadonlySimState, Vec3, WormState } from '../../sim/types';
import { t } from '../../i18n';
import { formatHudPlayers } from '../hud';
import { formatTarget, startSequenceFrame } from '../start-sequence';
import type { Hud } from '../types';
import { computeTouchLayout, landscapeAnchor, normalizeAngle } from './layout';
import type { Insets, Rect, Size, TouchLayout } from './layout';
import './touch.css';

export interface TouchScreen extends Hud {
  readonly controls: HTMLElement;
  readonly pauseHost: HTMLElement;
  layout(): TouchLayout;
  arenaRotation(): number;
  pauseRotation(): number;
}

export interface TouchScreenOptions {
  mode: 'phone' | 'tablet';
  slots: readonly number[];
  onPause(): void;
  onRelayout?(): void;
  held?(seat: number): number;
  viewport?(): Size;
  insets?(): Insets;
  angle?(): number;
}

function box(element: HTMLElement, rect: Rect): void {
  element.style.left = `${rect.x}px`;
  element.style.top = `${rect.y}px`;
  element.style.width = `${rect.width}px`;
  element.style.height = `${rect.height}px`;
}

function bindScorePress(score: HTMLElement, onPause: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let startX = 0;
  let startY = 0;
  const clear = (): void => { clearTimeout(timer); timer = undefined; };
  score.addEventListener('pointerdown', (event) => {
    clear();
    startX = event.clientX;
    startY = event.clientY;
    timer = setTimeout(() => { timer = undefined; onPause(); }, 600);
  });
  score.addEventListener('pointermove', (event) => {
    if (Math.hypot(event.clientX - startX, event.clientY - startY) > 20) clear();
  });
  score.addEventListener('pointerup', clear);
  score.addEventListener('pointercancel', clear);
  score.addEventListener('lostpointercapture', clear);
  return clear;
}

/** Mount a seat-locked HUD around the existing arena stage. */
export function createTouchScreen(host: HTMLElement, stage: HTMLElement, options: TouchScreenOptions): TouchScreen {
  const doc = host.ownerDocument;
  const view = doc.defaultView;
  const originalParent = stage.parentElement;
  const originalNext = stage.nextSibling;
  const originalStyle = stage.style.cssText;
  const root = doc.createElement('div');
  root.className = 'touch-screen';
  const frame = doc.createElement('div');
  frame.className = 'touch-frame';
  const arena = doc.createElement('div');
  arena.className = 'touch-arena';
  const controls = doc.createElement('div');
  controls.className = 'touch-controls';
  const scores = doc.createElement('div');
  scores.className = 'touch-scores';
  const boards = doc.createElement('div');
  boards.className = 'touch-boards';
  const pauseHost = doc.createElement('div');
  pauseHost.className = 'touch-pause-host';
  const safe = doc.createElement('div');
  safe.className = 'touch-safe-probe';
  arena.append(stage);
  frame.append(arena, controls, scores, boards);
  root.append(frame, pauseHost, safe);
  host.append(root);
  const viewport = (): Size => options.viewport?.() ?? {
    width: host.clientWidth || view?.innerWidth || 0,
    height: host.clientHeight || view?.innerHeight || 0,
  };
  const rawAngle = (): number => options.angle?.() ?? view?.screen?.orientation?.angle ?? view?.orientation ?? 0;
  const anchor = landscapeAnchor(rawAngle(), viewport());
  function readInsets(): Insets {
    if (options.insets) return options.insets();
    const style = view?.getComputedStyle(safe);
    return { top: parseFloat(style?.paddingTop ?? '') || 0, right: parseFloat(style?.paddingRight ?? '') || 0,
      bottom: parseFloat(style?.paddingBottom ?? '') || 0, left: parseFloat(style?.paddingLeft ?? '') || 0 };
  }
  function calculate(): TouchLayout {
    const geometry = computeTouchLayout({ viewport: viewport(), insets: readInsets(), mode: options.mode,
      seats: options.slots.length, angle: normalizeAngle(rawAngle() - anchor) });
    const bounds = host.getBoundingClientRect();
    return { ...geometry, clientToFrame: (point) =>
      geometry.clientToFrame({ x: point.x - bounds.left, y: point.y - bounds.top }) };
  }
  let geometry = calculate();
  let openerFacing = 0;
  let disposed = false;
  const buttonElements = options.slots.map(() => {
    const left = doc.createElement('div');
    const right = doc.createElement('div');
    left.className = 'touch-button';
    right.className = 'touch-button';
    controls.append(left, right);
    return { left, right };
  });
  const scoreElements = Array.from({ length: Math.max(1, options.slots.length) }, (_, index) => {
    const score = doc.createElement('button');
    score.type = 'button';
    score.className = 'touch-score';
    score.setAttribute('aria-label', t('playerScores'));
    if (options.slots.length === 0) score.setAttribute('data-observing', '');
    const clear = bindScorePress(score, () => {
      openerFacing = geometry.seats[index]?.facing ?? 0;
      options.onPause();
    });
    scores.append(score);
    return { element: score, clear };
  });
  const boardElements = Array.from({ length: Math.max(1, options.slots.length) }, () => {
    const board = doc.createElement('section');
    board.className = 'touch-board';
    boards.append(board);
    return board;
  });
  const rivals = doc.createElement('button');
  rivals.type = 'button';
  rivals.className = 'touch-rivals';
  rivals.hidden = true;
  rivals.setAttribute('aria-label', t('playerScores'));
  const clearRivals = bindScorePress(rivals, () => {
    openerFacing = geometry.seats[0]?.facing ?? 0;
    options.onPause();
  });
  scores.append(rivals);
  function relayout(): void {
    geometry = calculate();
    frame.style.width = `${geometry.frame.width}px`;
    frame.style.height = `${geometry.frame.height}px`;
    frame.style.transform = `translate(-50%, -50%) rotate(${geometry.rotation}deg)`;
    box(arena, geometry.arena);
    const rotated = geometry.arenaRotation === 90;
    stage.style.cssText = `position:absolute;left:50%;top:50%;width:${rotated ? geometry.canvas.height : geometry.canvas.width}px;`
      + `height:${rotated ? geometry.canvas.width : geometry.canvas.height}px;`
      + `transform:translate(-50%,-50%) rotate(${geometry.arenaRotation}deg);`;
    geometry.seats.forEach((seat, index) => {
      for (const side of ['left', 'right'] as const) {
        const element = buttonElements[index][side];
        const control = seat[side];
        box(element, { x: control.center.x - 26, y: control.center.y - 26, width: 52, height: 52 });
      }
      box(scoreElements[index].element, seat.score);
      scoreElements[index].element.style.transform = `rotate(${seat.facing}deg)`;
      boardElements[index].style.left = `${seat.board.x}px`;
      boardElements[index].style.top = `${seat.board.y}px`;
      boardElements[index].style.transform = `translate(-50%, -50%) rotate(${seat.facing}deg)`;
    });
    if (geometry.seats.length === 1) {
      const top = geometry.insets.top + 8;
      const { left, right } = geometry.seats[0];
      rivals.style.top = `${top}px`;
      rivals.style.right = `${geometry.insets.right + 12}px`;
      rivals.style.maxHeight = `${Math.max(0, Math.min(left.hit.y, right.hit.y) - top - 8)}px`;
    }
    if (geometry.observerScore && geometry.observerBoard) {
      const { x, y, width, height } = geometry.observerScore;
      const { style } = scoreElements[0].element;
      style.left = `${x}px`;
      style.top = `${y}px`;
      style.width = `${width}px`;
      style.maxHeight = `${height}px`;
      boardElements[0].style.left = `${geometry.observerBoard.x}px`;
      boardElements[0].style.top = `${geometry.observerBoard.y}px`;
      boardElements[0].style.transform = 'translate(-50%, -50%)';
    }
  }
  relayout();
  const onViewportChange = (): void => {
    relayout();
    options.onRelayout?.();
  };
  const orientation = view?.screen?.orientation;
  view?.addEventListener('resize', onViewportChange);
  view?.addEventListener('orientationchange', onViewportChange);
  orientation?.addEventListener('change', onViewportChange);
  const preventContext = (event: Event): void => event.preventDefault();
  root.addEventListener('contextmenu', preventContext);

  return {
    controls, pauseHost,
    layout: () => geometry,
    arenaRotation: () => geometry.arenaRotation,
    pauseRotation: () => openerFacing + geometry.rotation,
    update(state: ReadonlySimState<Vec3>) {
      if (disposed) return;
      const players = formatHudPlayers(state);
      const ended = state.phase === 'round-end' || state.phase === 'match-end';
      const message = ended ? startSequenceFrame(state, 0, 0)?.text ?? '' : '';
      scoreElements.forEach(({ element }, index) => {
        const slot = options.slots[index];
        const own = players.find((player) => player.slot === slot);
        const others = options.slots.length === 0 ? players : players.filter((player) => player.slot !== slot);
        element.replaceChildren();
        if (own) {
          element.style.color = own.color;
          const value = doc.createElement('strong');
          value.textContent = own.score;
          element.append(value);
        }
        if (options.slots.length === 0) {
          for (const player of others) {
            const row = doc.createElement('span');
            row.className = 'touch-score__row';
            row.style.color = player.color;
            const name = doc.createElement('span');
            name.className = 'touch-score__name';
            name.textContent = `${player.name}: `;
            const value = doc.createElement('span');
            value.textContent = player.score;
            row.append(name, value);
            element.append(row);
          }
        } else if (options.slots.length === 2) {
          const group = doc.createElement('span');
          group.className = 'touch-score__rivals';
          for (const player of others) {
            const value = doc.createElement('span');
            value.style.color = player.color;
            value.textContent = player.score;
            group.append(value);
          }
          element.append(group);
        }
      });
      rivals.replaceChildren();
      const soloRivals = options.slots.length === 1 ? players.filter((item) => item.slot !== options.slots[0]) : [];
      rivals.hidden = soloRivals.length === 0;
      for (const player of soloRivals) {
        const row = doc.createElement('span');
        row.style.color = player.color;
        row.textContent = `● ${player.score}`;
        rivals.append(row);
      }
      buttonElements.forEach((elements, index) => {
        const seat = geometry.seats[index];
        const worm = state.worms.find((item) => item.slot === options.slots[index]);
        const inverted = worm?.alive ? modifiers(worm as WormState).inverted : false;
        const bits = options.held?.(index) ?? 0;
        for (const [side, mask, other] of [['left', 1, 'right'], ['right', 2, 'left']] as const) {
          const element = elements[side];
          element.textContent = seat[inverted ? other : side].arrow;
          element.style.color = state.config.slots[options.slots[index]]?.color ?? '#fff';
          element.setAttribute('data-held', String((bits & mask) !== 0));
          element.setAttribute('data-inverted', String(inverted));
        }
      });
      boardElements.forEach((board) => {
        board.hidden = !ended;
        if (!ended) return;
        board.replaceChildren();
        const heading = doc.createElement('strong');
        heading.textContent = message;
        const target = doc.createElement('div');
        target.textContent = formatTarget(players.length);
        board.append(heading, target);
        for (const player of players) {
          const row = doc.createElement('div');
          row.style.color = player.color;
          row.textContent = `${player.name}: ${player.score}`;
          board.append(row);
        }
      });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      scoreElements.forEach(({ clear }) => clear());
      clearRivals();
      view?.removeEventListener('resize', onViewportChange);
      view?.removeEventListener('orientationchange', onViewportChange);
      orientation?.removeEventListener('change', onViewportChange);
      root.removeEventListener('contextmenu', preventContext);
      stage.style.cssText = originalStyle;
      if (originalParent) originalParent.insertBefore(stage, originalNext);
      root.remove();
    },
  };
}
