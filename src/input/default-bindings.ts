import type { Binding } from './types';

/**
 * Provisional local controls, in slot order (left/right):
 * A/D, left/right arrows, F/H, J/L, Z/X, N/M.
 * Physical key codes are layout-independent; user approval is pending (MT-3).
 */
export const DEFAULT_BINDINGS: readonly Binding[] = [
  { kind: 'key', left: 'KeyA', right: 'KeyD' },
  { kind: 'key', left: 'ArrowLeft', right: 'ArrowRight' },
  { kind: 'key', left: 'KeyF', right: 'KeyH' },
  { kind: 'key', left: 'KeyJ', right: 'KeyL' },
  { kind: 'key', left: 'KeyZ', right: 'KeyX' },
  { kind: 'key', left: 'KeyN', right: 'KeyM' },
];
