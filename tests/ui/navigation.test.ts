import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createPadNavigator, pickNext } from '../../src/ui/menu/navigation';
import type { MenuReading } from '../../src/input/gamepad';

function box(left: number, top: number, width = 80, height = 60) {
  return { left, top, right: left + width, bottom: top + height };
}

describe('pad menu navigation', () => {
  it('fires edges, repeats directions at 400/150 ms, and rearms only on release after reset', () => {
    let time = 0;
    const navigator = createPadNavigator(() => time);
    const reading: MenuReading = {
      up: false, down: false, left: false, right: false, a: false, b: false, start: false,
    };
    reading.right = true;
    reading.a = true;
    expect(navigator.read(reading)).toEqual([]);
    reading.right = false;
    reading.a = false;
    navigator.read(reading);
    reading.right = true;
    reading.a = true;
    reading.b = true;
    expect(navigator.read(reading)).toEqual(['right', 'a', 'b']);
    time = 399;
    expect(navigator.read(reading)).toEqual([]);
    time = 400;
    expect(navigator.read(reading)).toEqual(['right']);
    time = 549;
    expect(navigator.read(reading)).toEqual([]);
    time = 550;
    expect(navigator.read(reading)).toEqual(['right']);
    navigator.reset();
    time = 2000;
    expect(navigator.read(reading)).toEqual([]);
    reading.right = false;
    reading.a = false;
    reading.b = false;
    navigator.read(reading);
    reading.right = true;
    reading.a = true;
    expect(navigator.read(reading)).toEqual(['right', 'a']);
  });

  it('outlines both pad-focused controls and the worm art on focused cards', () => {
    const css = readFileSync(new URL('../../src/ui/menu/menu.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.menu\[data-input="pad"\] :focus,\s*\.menu\[data-input="pad"\] \.menu-player__toggle input:focus ~ \.worm-art\s*\{[^}]*outline:\s*2px solid currentColor/s);
  });
});

describe('spatial menu navigation', () => {
  it('moves across six cards and a three by two grid without wrapping', () => {
    for (const columns of [6, 3]) {
      const cards = Array.from({ length: 6 }, (_, index) => ({
        element: index, rect: box((index % columns) * 100, Math.floor(index / columns) * 100),
      }));
      const next = (index: number, direction: 'left' | 'right' | 'up' | 'down') =>
        pickNext(cards[index].rect, cards.filter((card) => card.element !== index), direction);
      expect(next(0, 'right')).toBe(1);
      expect(next(1, 'left')).toBe(0);
      expect(next(0, 'left')).toBeUndefined();
      expect(next(0, 'up')).toBeUndefined();
      expect(next(0, 'down')).toBe(columns === 3 ? 3 : undefined);
      expect(next(5, 'down')).toBeUndefined();
    }
  });

  it('does not move vertically between cards whose bottoms differ by a subpixel', () => {
    const first = { element: 'first', rect: box(0, 0) };
    const second = { element: 'second', rect: box(100, 0, 80, 60.02) };
    expect(pickNext(second.rect, [first], 'up')).toBeUndefined();
    expect(pickNext(first.rect, [second], 'down')).toBeUndefined();
  });

  it('does not move right from the last card to a button below it', () => {
    const origin = box(500, 0);
    const choices = [
      { element: 'previous card', rect: box(400, 0) },
      { element: 'button below', rect: box(545, 80, 30, 20) },
    ];
    expect(pickNext(origin, choices, 'right')).toBeUndefined();
  });

  it.each([
    { direction: 'up', dx: 0, dy: -1 },
    { direction: 'down', dx: 0, dy: 1 },
    { direction: 'left', dx: -1, dy: 0 },
    { direction: 'right', dx: 1, dy: 0 },
  ] as const)('allows up to one pixel of main-axis overlap going $direction', ({ direction, dx, dy }) => {
    const origin = box(0, 0, 40, 40);
    const candidate = (offset: number) => ({ element: 'next', rect: box(dx * offset, dy * offset, 40, 40) });
    expect(pickNext(origin, [candidate(39)], direction)).toBe('next');
    expect(pickNext(origin, [candidate(38.98)], direction)).toBeUndefined();
  });

  it('prefers cross-axis overlap before distance and the nearest row or button', () => {
    const origin = box(100, 100, 40, 20);
    const choices = [
      { element: 'diagonal', rect: box(150, 125, 30, 20) },
      { element: 'far', rect: box(100, 240, 40, 20) },
      { element: 'near', rect: box(100, 160, 40, 20) },
    ];
    expect(pickNext(origin, choices, 'down')).toBe('near');
    expect(pickNext(origin, choices, 'right')).toBe('diagonal');
    const buttons = [0, 1, 2].map((index) => ({ element: index, rect: box(index * 70, 0, 60, 30) }));
    expect(pickNext(buttons[1].rect, [buttons[0], buttons[2]], 'left')).toBe(0);
    expect(pickNext(buttons[1].rect, [buttons[0], buttons[2]], 'right')).toBe(2);
    expect(pickNext(buttons[2].rect, buttons.slice(0, 2), 'right')).toBeUndefined();
  });
});
