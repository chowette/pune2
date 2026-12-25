import type { BonusKind } from '../sim/types';

/** `[ax, ay, bx, by, width?]` in world units around the icon centre, with +y up. */
export type Stroke = readonly [number, number, number, number, number?];

export const PICTOGRAM_STROKE_WIDTH = 1.5;

/** Effect-specific line drawings shared by the overhead badges and the DOM, without importing Three.js. */
export const PICTOGRAMS: Record<BonusKind, readonly Stroke[]> = {
  fast: [[-6, -4, -2, 0], [-2, 0, -6, 4], [0, -4, 4, 0], [4, 0, 0, 4]],
  slow: [[-3, -4, 1, 0], [1, 0, -3, 4], [-6, -4, -6, 4]],
  thick: [[-5, 0, 5, 0, 4]],
  thin: [[-5, 0, 5, 0, 1.3]],
  'big-gaps': [[-6, -4, -6, 4], [-6, 4, -3, 4], [-6, -4, -3, -4],
    [6, -4, 6, 4], [6, 4, 3, 4], [6, -4, 3, -4]],
  'small-gaps': [[-6, 0, -1.5, 0], [1.5, 0, 6, 0], [-1.5, -3, -1.5, 3], [1.5, -3, 1.5, 3]],
  'inverted-controls': [[-6, 2, 5, 2], [5, 2, 2, 5], [5, 2, 2, -1],
    [6, -2, -5, -2], [-5, -2, -2, 1], [-5, -2, -2, -5]],
  '90-degree-steering': [[-5, -5, -5, 4], [-5, 4, 5, 4], [5, 4, 2, 1], [5, 4, 2, 7]],
  drunk: [[-6, 0, -4, 3], [-4, 3, -1, 3], [-1, 3, 1, -3],
    [1, -3, 4, -3], [4, -3, 6, 0]],
  'clear-board': [[-5, -5, 5, -5], [5, -5, 5, 5], [5, 5, -5, 5], [-5, 5, -5, -5],
    [-3, -3, 3, 3], [-3, 3, 3, -3]],
};
