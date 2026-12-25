import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCursor, CURSOR_IDLE_MS, nextCursorAngle } from '../../src/ui/cursor';

describe('cursor angle', () => {
  it('keeps the previous angle below the movement threshold', () => {
    expect(nextCursorAngle(1.2, 0.3, 0.4, 1)).toBe(1.2);
  });

  it('turns across either side of ±π by the shortest arc', () => {
    const positive = nextCursorAngle(Math.PI - 0.1, -1, -0.01, 0.1);
    const negative = nextCursorAngle(-Math.PI + 0.1, -1, 0.01, 0.1);
    expect(positive).toBeGreaterThan(Math.PI - 0.1);
    expect(negative).toBeLessThan(-Math.PI + 0.1);
    expect(positive).toBeLessThan(Math.PI + 0.01);
    expect(negative).toBeGreaterThan(-Math.PI - 0.01);
  });

  it('converges over frames and turns immediately with reduced motion', () => {
    let angle = 0;
    for (let frame = 0; frame < 60; frame++) angle = nextCursorAngle(angle, 0, 10, 1 / 60);
    expect(angle).toBeCloseTo(Math.PI / 2, 4);
    expect(nextCursorAngle(0, 0, 10, 0, true)).toBe(Math.PI / 2);
    expect(nextCursorAngle(0.7, 0, 0, 1, true)).toBe(0.7);
  });
});

class ElementStub {
  readonly attributes = new Map<string, string>();
  readonly children: ElementStub[] = [];
  readonly style = { visibility: '', transform: '' };
  parent: ElementStub | undefined;

  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  append(...elements: ElementStub[]) {
    for (const element of elements) {
      element.parent = this;
      this.children.push(element);
    }
  }
  remove() {
    if (!this.parent) return;
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = undefined;
  }
}

class DocumentStub {
  readonly documentElement = new ElementStub();
  readonly body = new ElementStub();
  readonly listeners = new Map<string, (event: PointerEvent) => void>();
  readonly frames = new Map<number, FrameRequestCallback>();
  readonly motion = { matches: false };
  nextFrame = 0;
  readonly defaultView = {
    matchMedia: () => this.motion,
    setTimeout: (callback: () => void, delay: number) => globalThis.setTimeout(callback, delay),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(id),
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      const id = ++this.nextFrame;
      this.frames.set(id, callback);
      return id;
    },
    cancelAnimationFrame: (id: number) => { this.frames.delete(id); },
  };
  createElementNS() { return new ElementStub(); }
  addEventListener(type: string, listener: (event: PointerEvent) => void) {
    this.listeners.set(type, listener);
  }
  removeEventListener(type: string, listener: (event: PointerEvent) => void) {
    if (this.listeners.get(type) === listener) this.listeners.delete(type);
  }
  pointer(type: string, pointerType: string, clientX = 0, clientY = 0, movementX = 0, movementY = 0) {
    this.listeners.get(type)?.({ pointerType, clientX, clientY, movementX, movementY } as PointerEvent);
  }
  frame(time: number) {
    const pending = [...this.frames.values()];
    this.frames.clear();
    for (const callback of pending) callback(time);
  }
}

function fixture() {
  const document = new DocumentStub();
  const cursor = createCursor(document as unknown as Document);
  return { document, cursor, svg: document.body.children[0] };
}

afterEach(() => vi.useRealTimers());

describe('cursor DOM', () => {
  it('mounts, moves and rotates in animation frames, then disposes completely', () => {
    const { document, cursor, svg } = fixture();
    expect(document.documentElement.attributes.get('data-cursor')).toBe('custom');
    expect(svg.attributes.get('aria-hidden')).toBe('true');
    expect(svg.style.visibility).toBe('hidden');
    document.pointer('pointermove', 'mouse', 100, 50, 0, 10);
    expect(svg.style.visibility).toBe('visible');
    expect(svg.style.transform).toBe('');
    document.frame(16);
    expect(svg.style.transform).toMatch(/^translate\(100px, 50px\) rotate\([0-9.]+rad\) translate\(-34px, -12px\)$/);
    const first = svg.style.transform;
    document.frame(32);
    expect(svg.style.transform).not.toBe(first);
    expect(document.frames.size).toBe(1);
    cursor.dispose();
    cursor.dispose();
    expect(document.frames.size).toBe(0);
    expect(document.documentElement.attributes.has('data-cursor')).toBe(false);
    expect(document.body.children).toHaveLength(0);
    expect(document.listeners.size).toBe(0);
  });

  it('releases the native cursor on touch or pen and reactivates on mouse movement', () => {
    const { document, cursor, svg } = fixture();
    document.pointer('pointermove', 'mouse', 10, 20);
    for (const type of ['touch', 'pen']) {
      document.pointer('pointerdown', type);
      expect(document.documentElement.attributes.has('data-cursor')).toBe(false);
      expect(svg.style.visibility).toBe('hidden');
      expect(document.frames.size).toBe(0);
      document.pointer('pointermove', 'mouse', 30, 40);
      expect(document.documentElement.attributes.get('data-cursor')).toBe('custom');
      expect(svg.style.visibility).toBe('visible');
      document.pointer('pointermove', type);
      expect(document.documentElement.attributes.has('data-cursor')).toBe(false);
    }
    cursor.dispose();
  });

  it('hides after match idle, reappears on move or menu, and cancels timers', () => {
    vi.useFakeTimers();
    const { document, cursor, svg } = fixture();
    document.pointer('pointermove', 'mouse', 10, 20);
    vi.advanceTimersByTime(CURSOR_IDLE_MS * 2);
    expect(svg.style.visibility).toBe('visible');
    cursor.setMatchMode(true);
    vi.advanceTimersByTime(CURSOR_IDLE_MS - 1);
    expect(svg.style.visibility).toBe('visible');
    document.pointer('pointermove', 'mouse', 20, 20);
    vi.advanceTimersByTime(CURSOR_IDLE_MS - 1);
    expect(svg.style.visibility).toBe('visible');
    vi.advanceTimersByTime(1);
    expect(svg.style.visibility).toBe('hidden');
    expect(document.documentElement.attributes.get('data-cursor')).toBe('custom');
    document.pointer('pointermove', 'mouse', 30, 20);
    expect(svg.style.visibility).toBe('visible');
    vi.advanceTimersByTime(CURSOR_IDLE_MS);
    cursor.setMatchMode(false);
    expect(svg.style.visibility).toBe('visible');
    cursor.setMatchMode(true);
    cursor.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('turns immediately when reduced motion is enabled', () => {
    const { document, cursor, svg } = fixture();
    document.motion.matches = true;
    document.pointer('pointermove', 'mouse', 10, 20, 0, 4);
    document.frame(16);
    expect(svg.style.transform).toContain(`rotate(${Math.PI / 2}rad)`);
    expect(document.frames.size).toBe(0);
    cursor.dispose();
  });
});

it('styles native cursor suppression, look-specific glow and reduced-motion trail', () => {
  const css = readFileSync(new URL('../../src/ui/cursor.css', import.meta.url), 'utf8');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map(([, selector, declarations]) => ({ selector: selector.trim(), declarations }));
  expect(rules.find((rule) => rule.selector === '[data-cursor="custom"], [data-cursor="custom"] *')
    ?.declarations).toMatch(/cursor\s*:\s*none\s*;/);
  expect(rules.filter((rule) => /--cursor-glow\s*:/.test(rule.declarations))
    .map((rule) => rule.selector)).toEqual([':root', ':root[data-look="oldschool"]']);
  expect(rules.find((rule) => rule.selector === ':root[data-look="oldschool"]')
    ?.declarations).toMatch(/--cursor-glow\s*:\s*none\s*;/);
  expect(css).toMatch(/pointer-events\s*:\s*none\s*;/);
  expect(css).toMatch(/filter\s*:\s*var\(--cursor-glow\)\s*;/);
  expect(css).toMatch(/:root\[data-look="oldschool"\]\s+\.mouse-cursor__trail\s*\{\s*display:\s*none/);
  expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{\s*\.mouse-cursor__trail\s*\{\s*display:\s*none/);
});
