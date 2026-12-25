import type { MenuAction, MenuReading } from '../../input/gamepad';

export type Direction = 'up' | 'down' | 'left' | 'right';

const actions: readonly MenuAction[] = ['up', 'down', 'left', 'right', 'a', 'b', 'start'];

/** Convert pad state into edges and timed directional repeats. */
export function createPadNavigator(now: () => number = () => performance.now()): {
  read(reading: MenuReading): MenuAction[];
  reset(): void;
} {
  const states = new Map<MenuAction, { armed: boolean; held: boolean; next: number }>();
  function reset(): void {
    for (const action of actions) states.set(action, { armed: false, held: false, next: 0 });
  }
  reset();
  return {
    reset,
    read(reading) {
      const result: MenuAction[] = [];
      const time = now();
      for (const action of actions) {
        const state = states.get(action)!;
        if (!reading[action]) {
          state.armed = true;
          state.held = false;
        } else if (state.armed && !state.held) {
          state.held = true;
          state.next = time + 400;
          result.push(action);
        } else if (state.armed && action !== 'a' && action !== 'b' && action !== 'start' && time >= state.next) {
          state.next = time + 150;
          result.push(action);
        }
      }
      return result;
    },
  };
}

export interface Rectangle {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface SpatialCandidate<T> {
  element: T;
  rect: Rectangle;
}

/** Prefer a control in the same row or column, then the nearest one ahead. */
export function pickNext<T>(
  from: Rectangle, candidates: readonly SpatialCandidate<T>[], direction: Direction,
): T | undefined {
  const vertical = direction === 'up' || direction === 'down';
  const forward = direction === 'down' || direction === 'right';
  const mainStart = vertical ? 'top' : 'left';
  const mainEnd = vertical ? 'bottom' : 'right';
  const crossStart = vertical ? 'left' : 'top';
  const crossEnd = vertical ? 'right' : 'bottom';
  const center = (rect: Rectangle, start: keyof Rectangle, end: keyof Rectangle): number =>
    (rect[start] + rect[end]) / 2;
  const origin = center(from, mainStart, mainEnd);
  let best: { element: T; score: number[] } | undefined;
  for (const { element, rect } of candidates) {
    const separation = forward ? rect[mainStart] - from[mainEnd] : from[mainStart] - rect[mainEnd];
    // Allow subpixel rounding at adjoining edges, not a control within the same row or column.
    if (separation < -1) continue;
    const distance = (center(rect, mainStart, mainEnd) - origin) * (forward ? 1 : -1);
    const overlap = Math.min(from[crossEnd], rect[crossEnd]) > Math.max(from[crossStart], rect[crossStart]);
    const gap = Math.max(0, separation);
    const crossDistance = Math.abs(center(rect, crossStart, crossEnd) - center(from, crossStart, crossEnd));
    const score = [overlap ? 0 : 1, gap, distance, crossDistance];
    if (!best || score.some((value, index) =>
      value < best!.score[index] && score.slice(0, index).every((part, i) => part === best!.score[i]))) {
      best = { element, score };
    }
  }
  return best?.element;
}
