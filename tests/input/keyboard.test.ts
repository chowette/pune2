import { describe, expect, it } from 'vitest';
import { DEFAULT_BINDINGS } from '../../src/input/default-bindings';
import { KeyboardInput } from '../../src/input/keyboard';
import type { Binding } from '../../src/input/types';

function key(source: EventTarget, type: 'keydown' | 'keyup', code: string, value = code): void {
  source.dispatchEvent(Object.assign(new Event(type), { code, key: value }));
}

describe('keyboard input', () => {
  it('tracks both keys independently by code, including repeated keydown and release', () => {
    const source = new EventTarget();
    const input = new KeyboardInput(source, [
      { kind: 'key', left: 'KeyA', right: 'KeyD' },
      { kind: 'key', left: 'KeyD', right: 'ArrowRight' },
      { kind: 'phone' },
    ]);

    expect(input.read()).toEqual([0, 0, 0]);
    key(source, 'keydown', 'KeyA', 'q');
    key(source, 'keydown', 'KeyA', 'q');
    expect(input.read()).toEqual([1, 0, 0]);
    key(source, 'keydown', 'KeyD');
    expect(input.read()).toEqual([3, 1, 0]);
    key(source, 'keyup', 'KeyA', 'q');
    expect(input.read()).toEqual([2, 1, 0]);
    key(source, 'keyup', 'KeyD');
    expect(input.read()).toEqual([0, 0, 0]);
    input.dispose();
  });

  it('releases all held keys on blur and removes listeners on disposal', () => {
    const source = new EventTarget();
    const input = new KeyboardInput(source, DEFAULT_BINDINGS);
    key(source, 'keydown', 'KeyA');
    key(source, 'keydown', 'ArrowRight');
    source.dispatchEvent(new Event('blur'));
    expect(input.read()).toEqual([0, 0, 0, 0, 0, 0]);
    key(source, 'keydown', 'KeyD');
    expect(input.read()[0]).toBe(2);
    input.dispose();
    key(source, 'keydown', 'KeyA');
    expect(input.read()).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('provides six distinct default pairs in slot order', () => {
    expect(DEFAULT_BINDINGS).toHaveLength(6);
    const keys = DEFAULT_BINDINGS.flatMap((binding: Binding) => {
      expect(binding.kind).toBe('key');
      return binding.kind === 'key' ? [binding.left, binding.right] : [];
    });
    expect(new Set(keys).size).toBe(12);

    const source = new EventTarget();
    const input = new KeyboardInput(source, DEFAULT_BINDINGS);
    for (const code of keys) key(source, 'keydown', code);
    expect(input.read()).toEqual([3, 3, 3, 3, 3, 3]);
    input.dispose();
  });
});
