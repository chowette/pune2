import { describe, expect, it } from 'vitest';
import { nearestNamedColor } from '../../src/audio/color-voice';
import { colorHue, hueColor, hueDistance, MIN_HUE_DISTANCE, snapHue, spreadHues } from '../../src/ui/hue';
import { PLAYER_COLORS, PLAYER_HUES } from '../../src/ui/palette';

describe('player hues', () => {
  it('round trips every integer hue through fixed-saturation, fixed-lightness hex', () => {
    for (let hue = 0; hue < 360; hue++) {
      expect(hueColor(hue)).toMatch(/^#[0-9a-f]{6}$/);
      expect(colorHue(hueColor(hue))).toBe(hue);
    }
    expect(hueColor(0)).toBe('#ff4d4d');
    expect(hueColor(120)).toBe('#4dff4d');
    expect(hueColor(240)).toBe('#4d4dff');
  });

  it('measures circular distance and snaps to the nearest available hue in either direction', () => {
    expect(hueDistance(359, 1)).toBe(2);
    expect(hueDistance(0, 360)).toBe(0);
    expect(snapHue(5, [0])).toBe(30);
    expect(snapHue(355, [0])).toBe(330);
    expect(snapHue(200, [0])).toBe(200);
  });

  it('maximizes the minimum separation when no legal hue exists', () => {
    const others = [0, 51, 102, 153, 204, 255, 306];
    const snapped = snapHue(333, others);
    expect(snapped).toBe(333);
    expect(snapHue(333, others, 1)).toBe(snapped);
    expect(snapHue(333, others, -1)).toBe(snapped);
    expect(Math.min(...others.map((other) => hueDistance(snapped, other)))).toBe(27);
  });

  it('finds the first legal hue in the requested direction, wrapping if needed', () => {
    expect(snapHue(5, [0], 1)).toBe(30);
    expect(snapHue(5, [0], -1)).toBe(330);
    expect(snapHue(355, [0], 1)).toBe(30);
    expect(snapHue(151, [180], 1)).toBe(210);
    expect(snapHue(209, [180], -1)).toBe(150);
    expect(snapHue(200, [0], -1)).toBe(200);
  });

  it('derives distinct default colors from the specified hues', () => {
    expect(PLAYER_HUES).toEqual([0, 180, 60, 120, 240, 300]);
    expect(PLAYER_COLORS).toEqual(PLAYER_HUES.map(hueColor));
    expect(PLAYER_HUES.map(nearestNamedColor)).toEqual(['red', 'cyan', 'yellow', 'green', 'blue', 'purple']);
    PLAYER_HUES.forEach((hue, index) => {
      PLAYER_HUES.slice(index + 1).forEach((other) => {
        expect(hueDistance(hue, other)).toBeGreaterThanOrEqual(MIN_HUE_DISTANCE);
      });
    });
  });

  it('spreads every active subset evenly, deterministically and with minimum displacement', () => {
    for (let mask = 0; mask < 64; mask++) {
      const active = PLAYER_HUES.map((_, index) => (mask & (1 << index)) !== 0);
      const slots = PLAYER_HUES.map((_, index) => index).filter((index) => active[index]);
      const spread = spreadHues(PLAYER_HUES, active);
      expect(spreadHues(PLAYER_HUES, active)).toEqual(spread);
      for (let index = 0; index < active.length; index++) {
        if (!active[index]) expect(spread[index]).toBe(PLAYER_HUES[index]);
      }
      if (slots.length === 0) {
        expect(spread).toEqual(PLAYER_HUES);
        continue;
      }
      const step = 360 / slots.length;
      const sorted = slots.map((slot) => spread[slot]).sort((a, b) => a - b);
      sorted.forEach((hue, index) => {
        expect((sorted[(index + 1) % sorted.length] - hue + 360) % 360 || 360).toBe(step);
      });
      const cost = slots.reduce((sum, slot) => sum + hueDistance(spread[slot], PLAYER_HUES[slot]), 0);
      // Dynamic programming independently finds the minimum assignment for each base.
      for (let base = 0; base < step; base++) {
        const costs = new Array<number>(1 << slots.length).fill(Infinity);
        costs[0] = 0;
        for (let used = 0; used < costs.length; used++) {
          const position = used.toString(2).replaceAll('0', '').length;
          if (position === slots.length) continue;
          for (let candidate = 0; candidate < slots.length; candidate++) {
            if ((used & (1 << candidate)) !== 0) continue;
            const next = used | (1 << candidate);
            costs[next] = Math.min(costs[next], costs[used]
              + hueDistance(base + candidate * step, PLAYER_HUES[slots[position]]));
          }
        }
        expect(cost).toBeLessThanOrEqual(costs[costs.length - 1]);
      }
      if (slots.length === 1 || slots.length === 6) expect(spread).toEqual(PLAYER_HUES);
    }
  });

  it('breaks equal-cost ties by base then slot order', () => {
    expect(spreadHues([0, 0], [true, true])).toEqual([0, 180]);
    expect(spreadHues([0, 90], [true, true])).toEqual([0, 180]);
    expect(spreadHues([12, 34], [false, false])).toEqual([12, 34]);
  });
});
