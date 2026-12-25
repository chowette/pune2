import type { BonusClass } from '../stats/types';

const NS = 'http://www.w3.org/2000/svg';

/** Decorative bonus class shape shared by the HUD chips and statistics table; filled with `currentColor`. */
export function createBonusIcon(doc: Document, kind: BonusClass): SVGElement {
  const svg = doc.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 12 12');
  svg.setAttribute('aria-hidden', 'true');
  const shape = doc.createElementNS(NS, kind === 'global' ? 'circle' : 'polygon');
  if (kind === 'global') {
    shape.setAttribute('cx', '6');
    shape.setAttribute('cy', '6');
    shape.setAttribute('r', '5');
  } else {
    shape.setAttribute('points', kind === 'good' ? '6,1 11,11 1,11' : '6,1 11,6 6,11 1,6');
  }
  svg.append(shape);
  return svg;
}
