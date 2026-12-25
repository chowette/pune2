import { INPUT_LEFT, INPUT_RIGHT } from './types';
import type { InputSource, MatchInputs, TickInput } from './types';
import type { Point, Rect, TouchLayout } from '../ui/touch/layout';

interface Pointer { seat: number; bits: TickInput }

function contains(rect: Rect, point: Point): boolean {
  return point.x >= rect.x && point.x < rect.x + rect.width
    && point.y >= rect.y && point.y < rect.y + rect.height;
}

/** Touch controls remain separate from the bindings serialized in match configuration. */
export class TouchInput implements InputSource {
  private readonly pointers = new Map<number, Pointer>();
  private readonly view: Window | null;
  private readonly document: Document;

  private readonly down = (event: PointerEvent): void => {
    const layout = this.layout();
    const point = layout.clientToFrame({ x: event.clientX, y: event.clientY });
    const seat = layout.seats.findIndex(({ left, right }) => contains(left.hit, point) || contains(right.hit, point));
    if (seat < 0 || this.localSlots[seat] === undefined) return;
    event.preventDefault();
    this.pointers.set(event.pointerId, { seat, bits: this.bitsAt(layout, seat, point) });
    this.layer.setPointerCapture(event.pointerId);
  };

  private readonly move = (event: PointerEvent): void => {
    const pointer = this.pointers.get(event.pointerId);
    if (!pointer) return;
    event.preventDefault();
    const layout = this.layout();
    pointer.bits = this.bitsAt(layout, pointer.seat,
      layout.clientToFrame({ x: event.clientX, y: event.clientY }));
  };

  private readonly up = (event: PointerEvent): void => {
    this.pointers.delete(event.pointerId);
  };

  private readonly clear = (): void => {
    this.pointers.clear();
  };

  constructor(
    private readonly layer: HTMLElement,
    private readonly layout: () => TouchLayout,
    private readonly localSlots: readonly number[],
  ) {
    this.document = layer.ownerDocument;
    this.view = this.document.defaultView;
    layer.addEventListener('pointerdown', this.down);
    layer.addEventListener('pointermove', this.move);
    layer.addEventListener('pointerup', this.up);
    layer.addEventListener('pointercancel', this.up);
    layer.addEventListener('lostpointercapture', this.up);
    this.view?.addEventListener('blur', this.clear);
    this.view?.addEventListener('pagehide', this.clear);
    this.document.addEventListener('visibilitychange', this.clear);
  }

  private bitsAt(layout: TouchLayout, seat: number, point: Point): TickInput {
    const controls = layout.seats[seat];
    if (!controls) return 0;
    return ((contains(controls.left.hit, point) ? INPUT_LEFT : 0)
      | (contains(controls.right.hit, point) ? INPUT_RIGHT : 0)) as TickInput;
  }

  held(seat: number): TickInput {
    let bits = 0;
    for (const pointer of this.pointers.values()) if (pointer.seat === seat) bits |= pointer.bits;
    return bits as TickInput;
  }

  read(): MatchInputs {
    const size = this.localSlots.length ? Math.max(...this.localSlots) + 1 : 0;
    const result: TickInput[] = Array.from({ length: size }, () => 0);
    this.localSlots.forEach((slot, seat) => { result[slot] = (result[slot] | this.held(seat)) as TickInput; });
    return result;
  }

  dispose(): void {
    this.clear();
    this.layer.removeEventListener('pointerdown', this.down);
    this.layer.removeEventListener('pointermove', this.move);
    this.layer.removeEventListener('pointerup', this.up);
    this.layer.removeEventListener('pointercancel', this.up);
    this.layer.removeEventListener('lostpointercapture', this.up);
    this.view?.removeEventListener('blur', this.clear);
    this.view?.removeEventListener('pagehide', this.clear);
    this.document.removeEventListener('visibilitychange', this.clear);
  }
}
