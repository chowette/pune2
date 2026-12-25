import { TICK_RATE } from '../constants';
import { trig } from '../math/trig';
import { add, cross, dot, normalize, scale } from '../math/vec';
import { INPUT_LEFT, INPUT_RIGHT } from '../types';
import type { Rng, Surface, TickInput, Vec3, WormState } from '../types';
import { DRUNK_TURN_RATE } from './constants';
import { modifiers } from './core';

function active(worm: WormState, kind: string): boolean {
  return worm.effects.some((effect) => effect.kind === kind && effect.ticksLeft > 0);
}

function swap(input: number): TickInput {
  return (((input & INPUT_LEFT) ? INPUT_RIGHT : 0) | ((input & INPUT_RIGHT) ? INPUT_LEFT : 0)) as TickInput;
}

function rotate(worm: WormState, surface: Surface<Vec3>, cosine: number, sine: number): void {
  const up = surface.up(worm.position);
  worm.heading = normalize(add(
    add(scale(worm.heading, cosine), scale(cross(up, worm.heading), sine)),
    scale(up, dot(up, worm.heading) * (1 - cosine)),
  ));
}

/** Raw previous input is owned by stepMatch and must not be modified here. */
export function steer(
  worm: WormState, surface: Surface<Vec3>, raw: TickInput, rng: Rng,
  smooth: (worm: WormState, surface: Surface<Vec3>, input: TickInput) => void,
): void {
  const inverted = active(worm, 'inverted-controls');
  const held = inverted ? swap(raw) : raw;
  const rawEdges = raw & ~worm.prevInput;
  const edges = inverted ? swap(rawEdges) : rawEdges;
  if (active(worm, '90-degree-steering')) {
    if (edges & INPUT_LEFT) rotate(worm, surface, 0, 1);
    if (edges & INPUT_RIGHT) rotate(worm, surface, 0, -1);
  } else {
    smooth(worm, surface, held);
  }
  if (active(worm, 'drunk')) {
    const angle = (rng.next() * 2 - 1) * DRUNK_TURN_RATE / TICK_RATE;
    rotate(worm, surface, trig.cos(angle), trig.sin(angle));
  }
}

export function speedFactor(worm: WormState): number {
  return modifiers(worm).speed;
}
