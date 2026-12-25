/** Maximum circular hue distance from a named voice color, in degrees. */
export const COLOR_VOICE_TOLERANCE = 20;

const namedColors = [
  ['red', 0],
  ['yellow', 60],
  ['green', 120],
  ['cyan', 180],
  ['blue', 240],
  ['purple', 300],
] as const;

export type NamedColor = typeof namedColors[number][0];

/** Find the voice color in range, or no voice for hues between windows. */
export function nearestNamedColor(hue: number): NamedColor | undefined {
  if (!Number.isFinite(hue)) return undefined;
  const normalized = ((hue % 360) + 360) % 360;
  return namedColors.find(([, reference]) => {
    const distance = Math.abs(normalized - reference);
    return Math.min(distance, 360 - distance) <= COLOR_VOICE_TOLERANCE;
  })?.[0];
}
