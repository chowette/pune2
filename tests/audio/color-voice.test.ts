import { describe, expect, it } from 'vitest';
import { COLOR_VOICE_TOLERANCE, nearestNamedColor } from '../../src/audio/color-voice';

describe('named color voice windows', () => {
  it.each([
    ['red', 0], ['yellow', 60], ['green', 120],
    ['cyan', 180], ['blue', 240], ['purple', 300],
  ] as const)('maps %s inclusively within 20 degrees', (color, hue) => {
    expect(COLOR_VOICE_TOLERANCE).toBe(20);
    expect(nearestNamedColor(hue)).toBe(color);
    expect(nearestNamedColor(hue - 20)).toBe(color);
    expect(nearestNamedColor(hue + 20)).toBe(color);
    expect(nearestNamedColor(hue - 20.01)).toBeUndefined();
    expect(nearestNamedColor(hue + 20.01)).toBeUndefined();
  });

  it('wraps hues and rejects nonfinite values', () => {
    expect(nearestNamedColor(360)).toBe('red');
    expect(nearestNamedColor(-60)).toBe('purple');
    expect(nearestNamedColor(720 + 180)).toBe('cyan');
    expect(nearestNamedColor(NaN)).toBeUndefined();
    expect(nearestNamedColor(Infinity)).toBeUndefined();
  });
});
