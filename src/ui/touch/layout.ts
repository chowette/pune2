import { ARENA_HEIGHT, ARENA_WIDTH } from '../../sim/constants';

export type Layout = 'desktop' | 'phone' | 'tablet';
export type LayoutSetting = Layout | 'auto';
export type Angle = 0 | 90 | 180 | 270;
export interface Size { width: number; height: number }
export interface Point { x: number; y: number }
export interface Rect extends Point, Size {}
export interface Insets { top: number; right: number; bottom: number; left: number }
export interface LayoutEnvironment { coarse: boolean; hoverNone: boolean; screen: Size }
export interface TouchButton { center: Point; hit: Rect; arrow: string }
export interface TouchSeat {
  facing: number;
  left: TouchButton;
  right: TouchButton;
  score: Rect;
  board: Point;
}
export interface TouchLayout {
  frame: Size;
  rotation: number;
  insets: Insets;
  arena: Rect;
  canvas: Rect;
  arenaRotation: number;
  seats: TouchSeat[];
  observerScore: Rect | null;
  observerBoard: Point | null;
  clientToFrame(point: Point): Point;
}

export function detectLayout(env: LayoutEnvironment): Layout {
  if (!env.coarse || !env.hoverNone) return 'desktop';
  return Math.min(env.screen.width, env.screen.height) < 600 ? 'phone' : 'tablet';
}

export function resolveLayout(query: string | null, setting: LayoutSetting, env: LayoutEnvironment): Layout {
  if (query === 'desktop' || query === 'phone' || query === 'tablet') return query;
  return setting === 'auto' ? detectLayout(env) : setting;
}

export function normalizeAngle(angle: number): Angle {
  return (((Math.round(angle / 90) * 90) % 360 + 360) % 360) as Angle;
}

export function landscapeAnchor(raw: number, viewport: Size): Angle {
  return normalizeAngle(raw + (viewport.width >= viewport.height ? 0 : 90));
}

function rotatedInsets(insets: Insets, angle: Angle): Insets {
  switch (angle) {
    case 90: return { top: insets.left, right: insets.top, bottom: insets.right, left: insets.bottom };
    case 180: return { top: insets.bottom, right: insets.left, bottom: insets.top, left: insets.right };
    case 270: return { top: insets.right, right: insets.bottom, bottom: insets.left, left: insets.top };
    default: return { ...insets };
  }
}

function rectCentered(center: Point, width: number, height = width): Rect {
  return { x: center.x - width / 2, y: center.y - height / 2, width, height };
}

function button(center: Point, arrow: string, hitSize: number): TouchButton {
  return { center, arrow, hit: rectCentered(center, hitSize) };
}

/** Pure geometry in frame coordinates; the frame is centred in the viewport. */
export function computeTouchLayout(options: {
  viewport: Size; insets: Insets; mode: 'phone' | 'tablet'; seats: number; angle: Angle;
}): TouchLayout {
  const { viewport, mode } = options;
  const count = Math.max(0, Math.min(options.seats, mode === 'phone' ? 2 : 4));
  const angle = count >= 2 ? options.angle : 0;
  const rotated = angle === 90 || angle === 270;
  const frame = rotated
    ? { width: viewport.height, height: viewport.width }
    : { ...viewport };
  const insets = rotatedInsets(options.insets, angle);
  const clientToFrame = ({ x, y }: Point): Point => {
    switch (angle) {
      case 90: return { x: viewport.height - y, y: x };
      case 180: return { x: viewport.width - x, y: viewport.height - y };
      case 270: return { x: y, y: viewport.width - x };
      default: return { x, y };
    }
  };
  const left = insets.left;
  const top = insets.top;
  const width = Math.max(0, frame.width - left - insets.right);
  const height = Math.max(0, frame.height - top - insets.bottom);
  const center = { x: left + width / 2, y: top + height / 2 };
  const portrait = count < 2 && height > width;
  const margin = mode === 'tablet' && count >= 2 ? 80 : 0;
  const maxWidth = Math.max(0, width - margin * 2);
  const maxHeight = Math.max(0, height - margin * 2);
  const ratio = portrait ? ARENA_HEIGHT / ARENA_WIDTH : ARENA_WIDTH / ARENA_HEIGHT;
  const arenaWidth = Math.min(maxWidth, maxHeight * ratio);
  const arenaHeight = arenaWidth / ratio;
  const arena = rectCentered(center, arenaWidth, arenaHeight);
  // Both stage and canvas use this same centred 1.08-times box.
  const canvas = rectCentered(center, arenaWidth * 1.08, arenaHeight * 1.08);
  const size = Math.min(96, width / 4, height / 4);
  const half = size / 2;
  const scoreSize = Math.min(64, size * 0.75);
  const seats: TouchSeat[] = [];

  if (count === 1) {
    seats.push({
      facing: 0,
      left: button({ x: left + half, y: top + height - half }, '↖', size),
      right: button({ x: left + width - half, y: top + height - half }, '↗', size),
      score: { x: left, y: top, width: scoreSize, height: scoreSize },
      board: center,
    });
  } else if (count === 2) {
    const gap = Math.min(size, height / 2 - half);
    seats.push({
      facing: 90,
      left: button({ x: left + half, y: center.y - gap }, '↑', size),
      right: button({ x: left + half, y: center.y + gap }, '↓', size),
      score: rectCentered({ x: left + half, y: center.y }, scoreSize),
      board: { x: center.x - arena.width * 0.25, y: center.y },
    }, {
      facing: -90,
      left: button({ x: left + width - half, y: center.y + gap }, '↓', size),
      right: button({ x: left + width - half, y: center.y - gap }, '↑', size),
      score: rectCentered({ x: left + width - half, y: center.y }, scoreSize),
      board: { x: center.x + arena.width * 0.25, y: center.y },
    });
  } else if (count >= 3) {
    const corners = [
      { x: left, y: top + height, dx: 1, dy: -1, facing: 45, arrows: ['↖', '↘'] },
      { x: left, y: top, dx: 1, dy: 1, facing: 135, arrows: ['↗', '↙'] },
      { x: left + width, y: top, dx: -1, dy: 1, facing: 225, arrows: ['↘', '↖'] },
      { x: left + width, y: top + height, dx: -1, dy: -1, facing: 315, arrows: ['↙', '↗'] },
    ];
    for (const [index, corner] of corners.slice(0, count).entries()) {
      const vertical = { x: corner.x + corner.dx * half, y: corner.y + corner.dy * size * 1.5 };
      const horizontal = { x: corner.x + corner.dx * size * 1.5, y: corner.y + corner.dy * half };
      const horizontalFirst = index === 1 || index === 3;
      seats.push({
        facing: corner.facing,
        left: button(horizontalFirst ? horizontal : vertical, corner.arrows[0], size),
        right: button(horizontalFirst ? vertical : horizontal, corner.arrows[1], size),
        score: rectCentered({ x: corner.x + corner.dx * scoreSize / 2,
          y: corner.y + corner.dy * scoreSize / 2 }, scoreSize),
        board: { x: center.x - corner.dx * arena.width * 0.19,
          y: center.y - corner.dy * arena.height * 0.19 },
      });
    }
  }

  return {
    frame, rotation: angle === 0 ? 0 : -angle, insets, arena, canvas, arenaRotation: portrait ? 90 : 0, seats,
    // The list grows from this origin up to the usable frame height.
    observerScore: count === 0 ? { x: left, y: top, width: Math.min(width, 160), height } : null,
    observerBoard: count === 0 ? center : null,
    clientToFrame,
  };
}
