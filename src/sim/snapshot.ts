import type { SimState } from './types';

type Encoded = null | boolean | number | string
  | ['array', Encoded[]]
  | ['object', [string, Encoded][]]
  | ['number', '-0' | 'NaN' | 'Infinity' | '-Infinity'];

function encodeValue(value: unknown): Encoded {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') {
    if (Object.is(value, -0)) return ['number', '-0'];
    if (Number.isNaN(value)) return ['number', 'NaN'];
    if (value === Infinity) return ['number', 'Infinity'];
    if (value === -Infinity) return ['number', '-Infinity'];
    return value;
  }
  if (Array.isArray(value)) return ['array', value.map(encodeValue)];
  if (typeof value === 'object') {
    return ['object', Object.entries(value).map(([key, item]) => [key, encodeValue(item)])];
  }
  throw new TypeError('Simulation state must contain only plain data');
}

function decodeValue(value: Encoded): unknown {
  if (!Array.isArray(value)) return value;
  switch (value[0]) {
    case 'array': return value[1].map(decodeValue);
    case 'object': return Object.fromEntries(value[1].map(([key, item]) => [key, decodeValue(item)]));
    case 'number':
      switch (value[1]) {
        case '-0': return -0;
        case 'NaN': return NaN;
        case 'Infinity': return Infinity;
        case '-Infinity': return -Infinity;
      }
  }
}

/** Serialize the entire plain-data tree, including signed zero and non-finite numbers. */
export function encode(state: SimState): string {
  return JSON.stringify(encodeValue(state));
}

/** Restore an independent state tree; derived simulation caches are rebuilt on stepping. */
export function decode(snapshot: string): SimState {
  return decodeValue(JSON.parse(snapshot) as Encoded) as SimState;
}
