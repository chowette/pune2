import { describe, expect, it } from 'vitest';
import { COLOR_VOICE_TOLERANCE, nearestNamedColor } from '../../src/audio/color-voice';
import { hueColor, hueDistance } from '../../src/ui/hue';
import { ONLINE_PLAYER_COLORS, ONLINE_PLAYER_HUES, PLAYER_COLORS, PLAYER_HUES } from '../../src/ui/palette';

describe('online palette', () => {
  it('extends the unchanged local palette with eight colors at least 30 degrees apart', () => {
    expect(PLAYER_HUES).toEqual([0, 180, 60, 120, 240, 300]);
    expect(ONLINE_PLAYER_HUES).toEqual([...PLAYER_HUES, 30, 210]);
    expect(ONLINE_PLAYER_COLORS.slice(0, 6)).toEqual(PLAYER_COLORS);
    expect(ONLINE_PLAYER_COLORS).toEqual(ONLINE_PLAYER_HUES.map(hueColor));
    ONLINE_PLAYER_HUES.forEach((hue, index) => {
      ONLINE_PLAYER_HUES.slice(index + 1).forEach((other) => {
        expect(hueDistance(hue, other)).toBeGreaterThanOrEqual(30);
      });
    });
    for (const hue of ONLINE_PLAYER_HUES.slice(6)) {
      expect(nearestNamedColor(hue)).toBeUndefined();
      PLAYER_HUES.forEach((other) => expect(hueDistance(hue, other)).toBeGreaterThan(COLOR_VOICE_TOLERANCE));
    }
  });
});
