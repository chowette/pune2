import { describe, expect, it } from 'vitest';
import {
  computeTouchLayout, detectLayout, landscapeAnchor, normalizeAngle, resolveLayout,
} from '../../src/ui/touch/layout';
import type { Angle, Insets, Point, Rect, Size } from '../../src/ui/touch/layout';

const noInsets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
const phone = { width: 844, height: 390 };
const tablet = { width: 1180, height: 820 };
const env = { coarse: true, hoverNone: true, screen: { width: 390, height: 844 } };

function frameToClient(point: Point, viewport: Size, angle: Angle): Point {
  switch (angle) {
    case 90: return { x: point.y, y: viewport.height - point.x };
    case 180: return { x: viewport.width - point.x, y: viewport.height - point.y };
    case 270: return { x: viewport.width - point.y, y: point.x };
    default: return point;
  }
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width
    && a.y < b.y + b.height && b.y < a.y + a.height;
}

function contains(rect: Rect, point: Point): boolean {
  return point.x >= rect.x && point.x <= rect.x + rect.width
    && point.y >= rect.y && point.y <= rect.y + rect.height;
}

describe('layout selection', () => {
  it('uses a query override, then the saved setting, then touch detection', () => {
    expect(resolveLayout('desktop', 'tablet', env)).toBe('desktop');
    expect(resolveLayout('phone', 'desktop', env)).toBe('phone');
    expect(resolveLayout('invalid', 'tablet', env)).toBe('tablet');
    expect(resolveLayout(null, 'auto', env)).toBe('phone');
    expect(detectLayout({ ...env, screen: { width: 600, height: 900 } })).toBe('tablet');
    expect(detectLayout({ ...env, screen: { width: 599, height: 900 } })).toBe('phone');
    expect(detectLayout({ ...env, coarse: false })).toBe('desktop');
    expect(detectLayout({ ...env, hoverNone: false })).toBe('desktop');
  });

  it('locks a landscape anchor independent of the natural orientation', () => {
    expect(normalizeAngle(-90)).toBe(270);
    for (const raw of [90, 270, 0, 180]) {
      expect(normalizeAngle(raw - landscapeAnchor(raw, phone))).toBe(0);
    }
    for (const raw of [0, 180]) {
      expect(normalizeAngle(raw - landscapeAnchor(raw, { width: 390, height: 844 }))).toBe(270);
    }
  });
});

describe('touch geometry', () => {
  it.each([0, 90, 180, 270] as const)('maps client coordinates into a seat-locked frame at %i°', (angle) => {
    const viewport = angle === 90 || angle === 270 ? { width: 390, height: 844 } : phone;
    const layout = computeTouchLayout({ viewport, insets: noInsets, mode: 'phone', seats: 2, angle });
    expect(layout.frame).toEqual(phone);
    expect(layout.rotation).toBe(-angle || 0);
    expect(layout.seats[0].left.center.x).toBeLessThan(layout.frame.width / 2);
    for (const seat of layout.seats) {
      for (const side of [seat.left, seat.right]) {
        const client = frameToClient(side.center, viewport, angle);
        expect(contains(side.hit, layout.clientToFrame(client))).toBe(true);
      }
    }
  });

  it('keeps the same left seat after a portrait start turns to landscape', () => {
    const portrait = computeTouchLayout({ viewport: { width: 390, height: 844 }, insets: noInsets,
      mode: 'phone', seats: 2, angle: 270 });
    const landscape = computeTouchLayout({ viewport: phone, insets: noInsets, mode: 'phone', seats: 2, angle: 0 });
    expect(portrait.seats).toEqual(landscape.seats);
    expect(frameToClient(portrait.seats[0].left.center, { width: 390, height: 844 }, 270).y).toBeLessThan(422);
  });

  it('uses the specified corner arrows and equally spaced buttons', () => {
    const layout = computeTouchLayout({ viewport: tablet, insets: noInsets, mode: 'tablet', seats: 4, angle: 0 });
    expect(layout.seats.map(({ left, right }) => [left.arrow, right.arrow]))
      .toEqual([['↖', '↘'], ['↗', '↙'], ['↘', '↖'], ['↙', '↗']]);
    const corners = [{ x: 0, y: 820 }, { x: 0, y: 0 }, { x: 1180, y: 0 }, { x: 1180, y: 820 }];
    layout.seats.forEach((seat, index) => {
      const distance = ({ x, y }: Point) => Math.hypot(x - corners[index].x, y - corners[index].y);
      expect(distance(seat.left.center)).toBeCloseTo(distance(seat.right.center));
    });
    expect(computeTouchLayout({ viewport: tablet, insets: noInsets, mode: 'tablet', seats: 3, angle: 0 })
      .seats).toHaveLength(3);
  });

  it('keeps every hit area inside safe bounds and away from every score and other hit', () => {
    const insets = { left: 20, right: 30, top: 10, bottom: 15 };
    for (const [mode, viewport, counts] of [
      ['phone', phone, [1, 2]], ['tablet', tablet, [1, 2, 3, 4]],
    ] as const) {
      for (const count of counts) {
        for (const angle of [0, 90, 180, 270] as const) {
          const current = angle === 90 || angle === 270
            ? { width: viewport.height, height: viewport.width } : viewport;
          const layout = computeTouchLayout({ viewport: current, insets, mode, seats: count, angle });
          const hits = layout.seats.flatMap((seat) => [seat.left.hit, seat.right.hit]);
          hits.forEach((hit, index) => {
            expect(hit.x).toBeGreaterThanOrEqual(layout.insets.left);
            expect(hit.y).toBeGreaterThanOrEqual(layout.insets.top);
            expect(hit.x + hit.width).toBeLessThanOrEqual(layout.frame.width - layout.insets.right);
            expect(hit.y + hit.height).toBeLessThanOrEqual(layout.frame.height - layout.insets.bottom);
            for (const other of hits.slice(index + 1)) expect(overlaps(hit, other)).toBe(false);
            for (const seat of layout.seats) expect(overlaps(hit, seat.score)).toBe(false);
          });
        }
      }
    }
  });

  it('rotates insets into frame coordinates', () => {
    const insets = { top: 1, right: 2, bottom: 3, left: 4 };
    const expected = [
      insets,
      { top: 4, right: 1, bottom: 2, left: 3 },
      { top: 3, right: 4, bottom: 1, left: 2 },
      { top: 2, right: 3, bottom: 4, left: 1 },
    ];
    ([0, 90, 180, 270] as const).forEach((angle, index) => {
      expect(computeTouchLayout({ viewport: phone, insets, mode: 'phone', seats: 2, angle }).insets)
        .toEqual(expected[index]);
    });
  });

  it('uses full phone height, tablet gutters, and a shared 1.08 canvas box', () => {
    const duel = computeTouchLayout({ viewport: phone, insets: noInsets, mode: 'phone', seats: 2, angle: 0 });
    expect(duel.arena.height).toBe(390);
    expect(duel.arena.x).toBeCloseTo(129.5);
    expect(duel.canvas.width).toBeCloseTo(duel.arena.width * 1.08);
    const corners = computeTouchLayout({ viewport: tablet, insets: noInsets, mode: 'tablet', seats: 4, angle: 0 });
    expect(corners.arena.width / tablet.width).toBeCloseTo(0.84, 1);
    expect(corners.arena.x).toBeGreaterThanOrEqual(80);
    expect(corners.arena.y).toBeGreaterThanOrEqual(80);
  });

  it('keeps solo and observers upright, rotating only a portrait arena', () => {
    for (const viewport of [phone, { width: 390, height: 844 }]) {
      for (const count of [0, 1]) {
        const layout = computeTouchLayout({ viewport, insets: noInsets, mode: 'phone', seats: count, angle: 90 });
        expect(layout.rotation).toBe(0);
        expect(layout.arenaRotation).toBe(viewport.height > viewport.width ? 90 : 0);
        expect(layout.seats).toHaveLength(count);
        expect(layout.observerScore === null).toBe(count !== 0);
        expect(layout.observerBoard === null).toBe(count !== 0);
      }
    }
  });
});
