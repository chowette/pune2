/** Minimum circular separation for local player colors, in degrees. */
export const MIN_HUE_DISTANCE = 30;

function normalize(hue: number): number {
  return ((Math.round(hue) % 360) + 360) % 360;
}

export function hueDistance(a: number, b: number): number {
  const difference = Math.abs(normalize(a) - normalize(b));
  return Math.min(difference, 360 - difference);
}

/** Evenly spread active slots, staying as close as possible to their defaults. */
export function spreadHues(defaults: readonly number[], active: readonly boolean[]): number[] {
  const slots = defaults.map((_, index) => index).filter((index) => active[index]);
  const result = [...defaults];
  if (slots.length === 0) return result;

  const step = 360 / slots.length;
  let bestCost = Infinity;
  const assignment: number[] = [];
  function assign(base: number, used: number, cost: number): void {
    if (assignment.length === slots.length) {
      if (cost < bestCost) {
        bestCost = cost;
        slots.forEach((slot, index) => { result[slot] = assignment[index]; });
      }
      return;
    }
    const slot = slots[assignment.length];
    for (let index = 0; index < slots.length; index++) {
      if ((used & (1 << index)) !== 0) continue;
      const hue = base + index * step;
      assignment.push(hue);
      assign(base, used | (1 << index), cost + hueDistance(hue, defaults[slot]));
      assignment.pop();
    }
  }
  for (let base = 0; base < step; base++) assign(base, 0, 0);
  return result;
}

/** Convert an integer hue to HSL(100%, 65%) encoded as an RGB hex string. */
export function hueColor(hue: number): string {
  const h = normalize(hue) / 60;
  const chroma = 0.7;
  const x = chroma * (1 - Math.abs(h % 2 - 1));
  const [r, g, b] = h < 1 ? [chroma, x, 0] : h < 2 ? [x, chroma, 0]
    : h < 3 ? [0, chroma, x] : h < 4 ? [0, x, chroma]
      : h < 5 ? [x, 0, chroma] : [chroma, 0, x];
  return `#${[r, g, b].map((channel) => Math.round((channel + 0.3) * 255)
    .toString(16).padStart(2, '0')).join('')}`;
}

/** Extract the nearest integer hue from a CSS RGB hex color. */
export function colorHue(hex: string): number {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return 0;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  if (delta === 0) return 0;
  const sector = max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return normalize(sector * 60);
}

/** Directional or nearest legal hue; if none exists, maximize separation. */
export function snapHue(hue: number, others: readonly number[], direction?: 1 | -1): number {
  const requested = normalize(hue);
  if (direction !== undefined) {
    for (let offset = 0; offset < 360; offset++) {
      const candidate = (requested + direction * offset + 360) % 360;
      if (others.every((other) => hueDistance(candidate, other) >= MIN_HUE_DISTANCE)) return candidate;
    }
  }
  let best = requested;
  let bestDistance = -1;
  let nearest = Infinity;
  for (let offset = 0; offset < 360; offset++) {
    const candidate = (requested + offset) % 360;
    const separation = others.reduce((distance, other) => Math.min(distance, hueDistance(candidate, other)), Infinity);
    const distance = hueDistance(requested, candidate);
    if (separation >= MIN_HUE_DISTANCE) {
      if (distance < nearest) {
        nearest = distance;
        best = candidate;
      }
    } else if (nearest === Infinity && (separation > bestDistance
      || (separation === bestDistance && distance < hueDistance(requested, best)))) {
      bestDistance = separation;
      best = candidate;
    }
  }
  return best;
}
