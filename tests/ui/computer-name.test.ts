import { describe, expect, it, vi } from 'vitest';
import { COMPUTER_NAME_KEY, generateComputerName, loadComputerName, saveComputerName } from '../../src/ui/computer-name';

function storage() {
  const entries = new Map<string, string>();
  return {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); },
  };
}

describe('browser computer name', () => {
  it('draws an adjective and a noun independently', () => {
    expect(generateComputerName(() => 0)).toBe('Dizzy Worm');
    const random = vi.fn().mockReturnValueOnce(0.999).mockReturnValueOnce(0);
    expect(generateComputerName(random)).toBe('Turbo Worm');
  });

  it('persists a generated default before returning it and reuses it without drawing again', () => {
    const store = storage();
    expect(COMPUTER_NAME_KEY).toBe('pune2.computer-name.v1');
    expect(loadComputerName(store, () => 0)).toBe('Dizzy Worm');
    expect(store.getItem(COMPUTER_NAME_KEY)).toBe('Dizzy Worm');
    const random = vi.fn();
    expect(loadComputerName(store, random)).toBe('Dizzy Worm');
    expect(random).not.toHaveBeenCalled();
    expect(store.getItem('pune2.settings.v1')).toBeNull();
  });

  it('normalizes stored and edited names and retains the saved name on a blank edit', () => {
    const store = storage();
    store.setItem(COMPUTER_NAME_KEY, '   Dusty\u0000   Pretzel  ');
    expect(loadComputerName(store)).toBe('Dusty Pretzel');
    expect(store.getItem(COMPUTER_NAME_KEY)).toBe('Dusty Pretzel');
    saveComputerName(`  ${'x'.repeat(30)} `, store);
    saveComputerName('  \u0001  ', store);
    expect(store.getItem(COMPUTER_NAME_KEY)).toBe('x'.repeat(24));
    store.setItem(COMPUTER_NAME_KEY, ' ');
    expect(loadComputerName(store, () => 0)).toBe('Dizzy Worm');
  });

  it('returns a usable name even if storage throws', () => {
    function unavailable(): never { throw new Error('Storage unavailable'); }
    expect(loadComputerName({ getItem: unavailable, setItem: unavailable }, () => 0)).toBe('Dizzy Worm');
  });
});
