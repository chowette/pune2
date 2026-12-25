import { describe, expect, it, vi } from 'vitest';
import { createFixture } from '../../../dev/fixtures';
import { DRUNK_TURN_RATE, FAST_FACTOR, SLOW_FACTOR } from '../../../src/sim/bonuses/constants';
import { speedFactor, steer } from '../../../src/sim/bonuses/movement';
import { TICK_RATE } from '../../../src/sim/constants';
import { createRng } from '../../../src/sim/rng';
import { FlatWalls } from '../../../src/sim/surfaces/flat-walls';
import type { TickInput, WormState } from '../../../src/sim/types';

const surface = new FlatWalls(960, 640);

function worm(): WormState {
  const result = createFixture().worms[0];
  result.heading = { x: 1, y: 0, z: 0 };
  result.effects = [{ kind: '90-degree-steering', ticksLeft: 5 }];
  return result;
}

function press(subject: WormState, input: TickInput): void {
  steer(subject, surface, input, createRng(1), () => {});
  subject.prevInput = input;
}

describe('bonus movement', () => {
  it('turns an exact quarter per press, not while held, and permits another press on release', () => {
    const subject = worm();
    press(subject, 1);
    expect(subject.heading).toEqual({ x: 0, y: 1, z: 0 });
    press(subject, 1);
    expect(subject.heading).toEqual({ x: 0, y: 1, z: 0 });
    press(subject, 0);
    press(subject, 1);
    expect(subject.heading.x).toBe(-1);
    expect(subject.heading.y).toBe(0);
    press(subject, 0);
    press(subject, 2);
    expect(subject.heading.x).toBe(0);
    expect(subject.heading.y).toBe(1);
  });

  it('swaps edges for quarter steering and held bits for smooth steering', () => {
    const subject = worm();
    subject.effects.push({ kind: 'inverted-controls', ticksLeft: 5 });
    const smooth = vi.fn();
    const rng = createRng(1);
    steer(subject, surface, 1, rng, smooth);
    expect(subject.heading.x).toBe(0);
    expect(subject.heading.y).toBe(-1);
    expect(subject.prevInput).toBe(0);
    expect(smooth).not.toHaveBeenCalled();
    subject.effects = [{ kind: 'inverted-controls', ticksLeft: 5 }];
    steer(subject, surface, 1, rng, smooth);
    expect(smooth).toHaveBeenCalledWith(subject, surface, 2);
  });

  it('scales a test-set speed without writing it, compounding strengths', () => {
    const subject = worm();
    subject.speed = 123;
    subject.effects.push({ kind: 'fast', ticksLeft: 5 }, { kind: 'fast', ticksLeft: 6 });
    expect(subject.speed * speedFactor(subject) / TICK_RATE).toBe(123 * (FAST_FACTOR * FAST_FACTOR) / TICK_RATE);
    expect(subject.speed).toBe(123);
    subject.effects.push({ kind: 'slow', ticksLeft: 5 });
    expect(speedFactor(subject)).toBe(FAST_FACTOR * FAST_FACTOR * SLOW_FACTOR);
  });

  it('draws drunk noise only while active and follows shared RNG order', () => {
    const a = worm();
    const b = worm();
    const rng = createRng(123);
    const untouched = rng.state;
    steer(a, surface, 0, rng, () => {});
    expect(rng.state).toBe(untouched);
    a.effects.push({ kind: 'drunk', ticksLeft: 5 });
    b.effects.push({ kind: 'drunk', ticksLeft: 5 });
    const control = createRng(123);
    steer(a, surface, 0, rng, () => {});
    steer(b, surface, 0, control, () => {});
    expect(a.heading).toEqual(b.heading);
    expect(rng.state).toBe(control.state);
    steer(b, surface, 0, rng, () => {});
    expect(b.heading).not.toEqual(a.heading);
  });

  it('uses the 6 rad/s noise limit with one RNG draw', () => {
    const subject = worm();
    subject.effects.push({ kind: 'drunk', ticksLeft: 5 });
    const next = vi.fn(() => 0);
    steer(subject, surface, 0, { next }, () => {});
    expect(DRUNK_TURN_RATE).toBe(6);
    expect(Math.atan2(subject.heading.y, subject.heading.x)).toBeCloseTo(-6 / TICK_RATE);
    expect(next).toHaveBeenCalledTimes(1);
  });
});
