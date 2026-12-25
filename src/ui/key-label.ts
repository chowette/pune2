export type KeyLayout = Pick<ReadonlyMap<string, string>, 'get'>;

/**
 * Label a KeyboardEvent.code with the character the key prints on the user's
 * layout, or with a readable form of the code when that is unknown.
 */
export function describeKey(code: string, layout?: KeyLayout): string {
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
