import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../src/i18n';
import { describeKey } from '../../src/ui/key-label';

afterEach(() => setLanguage('en'));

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

  it.each([
    ['ArrowUp', 'Arrow Up', 'Flèche haut'],
    ['ArrowDown', 'Arrow Down', 'Flèche bas'],
    ['ArrowLeft', 'Arrow Left', 'Flèche gauche'],
    ['ArrowRight', 'Arrow Right', 'Flèche droite'],
    ['Space', 'Space', 'Espace'],
    ['Enter', 'Enter', 'Entrée'],
    ['ShiftLeft', 'Shift Left', 'Maj gauche'],
    ['ShiftRight', 'Shift Right', 'Maj droite'],
    ['ControlLeft', 'Control Left', 'Ctrl gauche'],
    ['ControlRight', 'Control Right', 'Ctrl droite'],
    ['AltLeft', 'Alt Left', 'Alt gauche'],
    ['AltRight', 'Alt Right', 'Alt droite'],
    ['MetaLeft', 'Meta Left', 'Méta gauche'],
    ['MetaRight', 'Meta Right', 'Méta droite'],
    ['Backspace', 'Backspace', 'Retour arrière'],
    ['Delete', 'Delete', 'Suppr'],
    ['Insert', 'Insert', 'Inser'],
    ['Home', 'Home', 'Début'],
    ['End', 'End', 'Fin'],
    ['PageUp', 'Page Up', 'Page précédente'],
    ['PageDown', 'Page Down', 'Page suivante'],
    ['CapsLock', 'Caps Lock', 'Verr. maj.'],
    ...Array.from({ length: 10 }, (_, n) => [`Numpad${n}`, `Numpad ${n}`, `Pavé ${n}`]),
    ['NumpadAdd', 'Numpad Add', 'Pavé +'],
    ['NumpadBackspace', 'Numpad Backspace', 'Pavé Retour arrière'],
    ['NumpadClear', 'Numpad Clear', 'Pavé Effacer'],
    ['NumpadClearEntry', 'Numpad Clear Entry', 'Pavé Effacer la saisie'],
    ['NumpadComma', 'Numpad Comma', 'Pavé ,'],
    ['NumpadDecimal', 'Numpad Decimal', 'Pavé décimal'],
    ['NumpadDivide', 'Numpad Divide', 'Pavé ÷'],
    ['NumpadEnter', 'Numpad Enter', 'Pavé Entrée'],
    ['NumpadEqual', 'Numpad Equal', 'Pavé ='],
    ['NumpadHash', 'Numpad Hash', 'Pavé #'],
    ['NumpadMemoryAdd', 'Numpad Memory Add', 'Pavé Mémoire +'],
    ['NumpadMemoryClear', 'Numpad Memory Clear', 'Pavé Effacer la mémoire'],
    ['NumpadMemoryRecall', 'Numpad Memory Recall', 'Pavé Rappeler la mémoire'],
    ['NumpadMemoryStore', 'Numpad Memory Store', 'Pavé Mettre en mémoire'],
    ['NumpadMemorySubtract', 'Numpad Memory Subtract', 'Pavé Mémoire −'],
    ['NumpadMultiply', 'Numpad Multiply', 'Pavé ×'],
    ['NumpadParenLeft', 'Numpad Paren Left', 'Pavé ('],
    ['NumpadParenRight', 'Numpad Paren Right', 'Pavé )'],
    ['NumpadStar', 'Numpad Star', 'Pavé *'],
    ['NumpadSubtract', 'Numpad Subtract', 'Pavé −'],
  ])('localizes %s in French without changing English', (code, english, french) => {
    expect(describeKey(code)).toBe(english);
    setLanguage('fr');
    expect(describeKey(code)).toBe(french);
  });

  it('keeps letter, digit-row and layout fallbacks in French', () => {
    setLanguage('fr');
    const azerty = new Map([['KeyQ', 'a'], ['Digit1', '&'], ['Numpad1', '1']]);
    const codes = ['KeyQ', 'KeyZ', 'Digit1', 'Numpad1', 'F11'];
    expect(codes.map((code) => describeKey(code, azerty)))
      .toEqual(['A', 'Z', '1', 'Pavé 1', 'F11']);
  });
});
