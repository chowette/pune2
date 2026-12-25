import { START_PAUSE_TICKS, TICK_RATE } from './constants';
import { trig } from './math/trig';
import { add, cross, dot, normalize, scale } from './math/vec';
import { INPUT_LEFT, INPUT_RIGHT } from './types';
import type { MatchConfig, Rng, Surface, TickInput, Vec3, WormState } from './types';

const TWO_PI = 6.283185307179586;

export function isAimMode(mode: MatchConfig['startMode']): boolean {
  return mode === 'aim' || mode === 'aim-random';
}

export function startPauseTicks(config: MatchConfig): number {
  return isAimMode(config.startMode) ? config.aimDurationTicks : START_PAUSE_TICKS;
}

/** Rotate a tangent around the surface normal, as in normal movement. */
function rotate(heading: Vec3, up: Vec3, angle: number): Vec3 {
  const cosine = trig.cos(angle);
  const sine = trig.sin(angle);
  return normalize(add(
    add(scale(heading, cosine), scale(cross(up, heading), sine)),
    scale(up, dot(up, heading) * (1 - cosine)),
  ));
}

/** Pick a stable tangent even on surfaces without a center. */
function referenceHeading(up: Vec3): Vec3 {
  const x = up.x * up.x;
  const y = up.y * up.y;
  const z = up.z * up.z;
  const axis = x <= y && x <= z ? { x: 1, y: 0, z: 0 }
    : y <= z ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 1 };
  return normalize(add(axis, scale(up, -dot(axis, up))));
}

export function initialHeading<Point>(
  config: MatchConfig, surface: Surface<Point>, point: Point, rng: Rng,
): Vec3 {
  if (config.startMode === 'toward-center' || config.startMode === 'aim') {
    const center = surface.center();
    if (center !== null) return surface.tangentToward(point, center);
    if (config.startMode === 'toward-center') throw new Error('Toward-center start requires a surface center');
  }
  const up = surface.up(point);
  const heading = referenceHeading(up);
  return config.startMode === 'random' || config.startMode === 'aim-random'
    ? rotate(heading, up, rng.next() * TWO_PI) : heading;
}

/** Only aim modes allow steering while stationary. */
export function pauseBehavior<Point>(
  config: MatchConfig, surface: Surface<Point>, worm: WormState<Point>, input: TickInput,
): void {
  if (!isAimMode(config.startMode)) return;
  const direction = input === INPUT_LEFT ? 1 : input === INPUT_RIGHT ? -1 : 0;
  if (direction !== 0) {
    worm.heading = rotate(worm.heading, surface.up(worm.position), direction * worm.turnRate / TICK_RATE);
  }
}
