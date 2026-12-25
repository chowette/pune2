import { describe, expect, it, vi } from 'vitest';
import { TouchInput } from '../../src/input/touch';
import { computeTouchLayout } from '../../src/ui/touch/layout';
import type { Angle, Point, TouchLayout } from '../../src/ui/touch/layout';

function setup(angle: Angle = 0): {
  layer: EventTarget; view: EventTarget; document: EventTarget; capture: ReturnType<typeof vi.fn>;
  input: TouchInput; layout: TouchLayout;
} {
  const view = new EventTarget();
  const document = Object.assign(new EventTarget(), { defaultView: view });
  const capture = vi.fn();
  const layer = Object.assign(new EventTarget(), { ownerDocument: document, setPointerCapture: capture });
  const viewport = angle === 90 || angle === 270 ? { width: 390, height: 844 } : { width: 844, height: 390 };
  const layout = computeTouchLayout({ viewport, mode: 'phone', seats: 2, angle,
    insets: { left: 0, top: 0, right: 0, bottom: 0 } });
  const input = new TouchInput(layer as unknown as HTMLElement, () => layout, [1, 3]);
  return { layer, view, document, capture, input, layout };
}

function pointer(layer: EventTarget, type: string, id: number, point: Point): Event {
  const event = Object.assign(new Event(type, { cancelable: true }), {
    pointerId: id, clientX: point.x, clientY: point.y,
  });
  layer.dispatchEvent(event);
  return event;
}

describe('touch input', () => {
  it('combines multiple pointers, both controls and distinct local slots', () => {
    const { layer, input, layout, capture } = setup();
    pointer(layer, 'pointerdown', 1, layout.seats[0].left.center);
    pointer(layer, 'pointerdown', 2, layout.seats[0].right.center);
    pointer(layer, 'pointerdown', 3, layout.seats[1].left.center);
    expect(input.held(0)).toBe(3);
    expect(input.read()).toEqual([0, 3, 0, 1]);
    expect(capture).toHaveBeenCalledTimes(3);
    pointer(layer, 'pointerup', 1, layout.seats[0].left.center);
    expect(input.read()).toEqual([0, 2, 0, 1]);
    input.dispose();
  });

  it('slides between only the original seat controls and ignores score presses', () => {
    const { layer, input, layout, capture } = setup();
    const score = layout.seats[0].score;
    const ignored = pointer(layer, 'pointerdown', 1, { x: score.x + 1, y: score.y + 1 });
    expect(ignored.defaultPrevented).toBe(false);
    expect(capture).not.toHaveBeenCalled();
    pointer(layer, 'pointerdown', 2, layout.seats[0].left.center);
    pointer(layer, 'pointermove', 2, layout.seats[0].right.center);
    expect(input.held(0)).toBe(2);
    pointer(layer, 'pointermove', 2, layout.seats[1].left.center);
    expect(input.held(0)).toBe(0);
    expect(input.held(1)).toBe(0);
    pointer(layer, 'pointermove', 2, layout.seats[0].left.center);
    expect(input.held(0)).toBe(1);
    input.dispose();
  });

  it.each([90, 180, 270] as const)('maps captured pointers at %i°', (angle) => {
    const { layer, input, layout } = setup(angle);
    const point = layout.seats[0].left.center;
    const client = angle === 90 ? { x: point.y, y: 844 - point.x }
      : angle === 180 ? { x: 844 - point.x, y: 390 - point.y }
        : { x: 390 - point.y, y: point.x };
    pointer(layer, 'pointerdown', 1, client);
    expect(input.held(0)).toBe(1);
    input.dispose();
  });

  it('clears canceled and lost pointers and releases all on lifecycle events', () => {
    const { layer, view, document, input, layout } = setup();
    for (const type of ['pointercancel', 'lostpointercapture', 'pointerup']) {
      pointer(layer, 'pointerdown', 1, layout.seats[0].left.center);
      pointer(layer, type, 1, layout.seats[0].left.center);
      expect(input.held(0)).toBe(0);
    }
    for (const [source, type] of [[view, 'blur'], [view, 'pagehide'], [document, 'visibilitychange']] as const) {
      pointer(layer, 'pointerdown', 1, layout.seats[0].left.center);
      source.dispatchEvent(new Event(type));
      expect(input.held(0)).toBe(0);
    }
    input.dispose();
    pointer(layer, 'pointerdown', 1, layout.seats[0].left.center);
    expect(input.held(0)).toBe(0);
  });
});
