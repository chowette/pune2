import { describe, expect, it } from 'vitest';
import { describeKey } from '../../src/ui/key-label';

describe('describeKey', () => {
  it('turns codes into readable names without a layout', () => {
    const codes = ['KeyA', 'Digit1', 'Numpad4', 'NumpadAdd', 'ArrowLeft', 'ShiftRight', 'Space', 'F11'];
    expect(codes.map((code) => describeKey(code)))
      .toEqual(['A', '1', 'Numpad 4', 'Numpad Add', 'Arrow Left', 'Shift Right', 'Space', 'F11']);
  });

  it('prefers the layout character, except for the digit row', () => {
    const azerty = new Map([['KeyQ', 'a'], ['Semicolon', 'm'], ['Digit1', '&'], ['Minus', 'ß']]);
    const codes = ['KeyQ', 'Semicolon', 'Digit1', 'Minus', 'ArrowLeft'];
    expect(codes.map((code) => describeKey(code, azerty)))
      .toEqual(['A', 'M', '1', 'ß', 'Arrow Left']);
  });
});
