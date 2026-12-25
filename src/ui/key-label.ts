import { getLanguage, t } from '../i18n';

export type KeyLayout = Pick<ReadonlyMap<string, string>, 'get'>;

const NAMED_KEYS = {
  ArrowUp: 'keyArrowUp', ArrowDown: 'keyArrowDown',
  ArrowLeft: 'keyArrowLeft', ArrowRight: 'keyArrowRight',
  Space: 'keySpace', Enter: 'keyEnter',
  ShiftLeft: 'keyShiftLeft', ShiftRight: 'keyShiftRight',
  ControlLeft: 'keyControlLeft', ControlRight: 'keyControlRight',
  AltLeft: 'keyAltLeft', AltRight: 'keyAltRight',
  MetaLeft: 'keyMetaLeft', MetaRight: 'keyMetaRight',
  Backspace: 'keyBackspace', Delete: 'keyDelete', Insert: 'keyInsert',
  Home: 'keyHome', End: 'keyEnd', PageUp: 'keyPageUp', PageDown: 'keyPageDown', CapsLock: 'keyCapsLock',
  NumpadAdd: 'keyNumpadAdd',
  NumpadBackspace: 'keyNumpadBackspace',
  NumpadClear: 'keyNumpadClear',
  NumpadClearEntry: 'keyNumpadClearEntry',
  NumpadComma: 'keyNumpadComma',
  NumpadDecimal: 'keyNumpadDecimal',
  NumpadDivide: 'keyNumpadDivide',
  NumpadEnter: 'keyNumpadEnter',
  NumpadEqual: 'keyNumpadEqual',
  NumpadHash: 'keyNumpadHash',
  NumpadMemoryAdd: 'keyNumpadMemoryAdd',
  NumpadMemoryClear: 'keyNumpadMemoryClear',
  NumpadMemoryRecall: 'keyNumpadMemoryRecall',
  NumpadMemoryStore: 'keyNumpadMemoryStore',
  NumpadMemorySubtract: 'keyNumpadMemorySubtract',
  NumpadMultiply: 'keyNumpadMultiply',
  NumpadParenLeft: 'keyNumpadParenLeft',
  NumpadParenRight: 'keyNumpadParenRight',
  NumpadStar: 'keyNumpadStar',
  NumpadSubtract: 'keyNumpadSubtract',
} as const;

/**
 * Label a KeyboardEvent.code with the character the key prints on the user's
 * layout, or with a readable form of the code when that is unknown.
 */
export function describeKey(code: string, layout?: KeyLayout): string {
  if (getLanguage() === 'fr') {
    if (Object.hasOwn(NAMED_KEYS, code)) return t(NAMED_KEYS[code as keyof typeof NAMED_KEYS]);
    const numpad = /^Numpad(\d)$/.exec(code);
    if (numpad) return t('keyNumpadDigit', numpad[1]);
  }
  // AZERTY maps the digit row to & é ", so keep the digit printed on the keycap.
  const digit = /^Digit(\d)$/.exec(code);
  if (digit) return digit[1];

  const printed = layout?.get(code);
  if (printed?.trim()) {
    const upper = printed.toUpperCase();
    // Some characters grow when upper-cased (ß becomes SS).
    return upper.length === printed.length ? upper : printed;
  }
  return code.replace(/^Key(?=[A-Z]$)/, '').replace(/([a-z])([A-Z0-9])/g, '$1 $2');
}

/** Read the active keyboard layout; resolves to undefined where the browser hides it. */
export async function readKeyboardLayout(): Promise<KeyLayout | undefined> {
  const { keyboard } = (globalThis.navigator ?? {}) as {
    keyboard?: { getLayoutMap(): Promise<KeyLayout> };
  };
  try {
    return await keyboard?.getLayoutMap();
  } catch {
    return undefined;
  }
}
