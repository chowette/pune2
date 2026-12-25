import type { ReadonlySimState } from './types';

/**
 * Hash the complete plain state as a tagged tree. Object keys are sorted by
 * UTF-16 code units, arrays retain order, and numbers use big-endian IEEE-754
 * bits (including signed zero). NaNs have one canonical representation.
 * The two 32-bit lanes are a non-cryptographic checksum, not a unique ID.
 */
export function hashState<Point>(state: ReadonlySimState<Point>): string {
  const lanes = new Uint32Array([2166136261, 2246822519]);
  const bytes = new DataView(new ArrayBuffer(8));

  function byte(value: number): void {
    lanes[0] = lanes[0] * 65599 + value;
    lanes[1] = lanes[1] * 65521 + value;
  }

  function number(value: number): void {
    bytes.setFloat64(0, value, false);
    for (let i = 0; i < 8; i = i + 1) byte(bytes.getUint8(i));
  }

  function string(value: string): void {
    number(value.length);
    for (let i = 0; i < value.length; i = i + 1) {
      bytes.setUint16(0, value.charCodeAt(i), false);
      byte(bytes.getUint8(0));
      byte(bytes.getUint8(1));
    }
  }

  function visit(value: unknown): void {
    if (value === null) {
      byte(0);
    } else if (typeof value === 'boolean') {
      byte(value ? 2 : 1);
    } else if (typeof value === 'number') {
      if (Number.isNaN(value)) {
        byte(3);
      } else {
        byte(4);
        number(value);
      }
    } else if (typeof value === 'string') {
      byte(5);
      string(value);
    } else if (Array.isArray(value)) {
      byte(6);
      number(value.length);
      for (const item of value) visit(item);
    } else if (typeof value === 'object') {
      byte(7);
      const object = value as Record<string, unknown>;
      const keys = Object.keys(object).sort();
      number(keys.length);
      for (const key of keys) {
        string(key);
        visit(object[key]);
      }
    } else {
      throw new TypeError('Simulation state must contain only plain data');
    }
  }

  visit(state);
  return lanes[0].toString(16).padStart(8, '0') + lanes[1].toString(16).padStart(8, '0');
}
