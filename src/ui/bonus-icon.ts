import { PICTOGRAM_STROKE_WIDTH, PICTOGRAMS } from '../render/bonus-pictograms';
import { PICKUP_STYLE } from '../render/pickup-style';
import { BONUS_CLASS } from '../sim/bonuses/types';
import type { BonusKind } from '../sim/types';
import type { BonusClass } from '../stats/types';

const NS = 'http://www.w3.org/2000/svg';

/** Decorative copy of the icon shown over a worm's head, in its class colour. */
export function createEffectIcon(doc: Document, kind: BonusKind): SVGElement {
  const svg = doc.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '-8 -8 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('color', PICKUP_STYLE[BONUS_CLASS[kind]].color);
  for (const [ax, ay, bx, by, width = PICTOGRAM_STROKE_WIDTH] of PICTOGRAMS[kind]) {
    const line = doc.createElementNS(NS, 'line');
    line.setAttribute('x1', String(ax));
    // SVG's y axis points down, the arena's points up.
    line.setAttribute('y1', String(-ay));
    line.setAttribute('x2', String(bx));
    line.setAttribute('y2', String(-by));
    line.setAttribute('stroke', 'currentColor');
    line.setAttribute('stroke-width', String(width));
    svg.append(line);
  }
  return svg;
}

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
