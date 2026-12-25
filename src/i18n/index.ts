import { en } from './en';
import { fr } from './fr';

export type Language = 'en' | 'fr';
export type TextKey = keyof typeof en;
type Arguments<K extends TextKey> = (typeof en)[K] extends (...args: infer A) => string ? A : [];

let language: Language = 'en';
const listeners = new Set<() => void>();

export function getLanguage(): Language { return language; }

export function setLanguage(next: Language): void {
  language = next;
  globalThis.document?.documentElement?.setAttribute('lang', next);
  listeners.forEach((listener) => listener());
}

export function onLanguageChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function t<K extends TextKey>(key: K, ...args: Arguments<K>): string {
  const value: string | ((...args: never[]) => string) = (language === 'fr' ? fr : en)[key];
  return typeof value === 'function' ? value(...args as never[]) : value;
}

export function formatNumber(value: number, digits = 0): string {
  return new Intl.NumberFormat(language, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
}

export function detectLanguage(languages: readonly string[] | undefined): Language {
  for (const tag of languages ?? []) {
    const primary = tag.toLowerCase().split('-')[0];
    if (primary === 'en' || primary === 'fr') return primary;
  }
  return 'en';
}

/** Preserve English messages for identity checks and network-independent code. */
export class TextError<K extends TextKey = TextKey> extends Error {
  readonly args: Arguments<K>;
  constructor(readonly key: K, ...args: Arguments<K>) {
    const value = en[key] as string | ((...args: never[]) => string);
    super(typeof value === 'function' ? value(...args as never[]) : value);
    this.name = 'TextError';
    this.args = args;
  }
}

const knownErrors = new Map<string, TextKey>();
for (const [key, value] of Object.entries(en)) {
  if (typeof value === 'string') knownErrors.set(value, key as TextKey);
}

export function errorText(error: unknown): string {
  if (error instanceof TextError) {
    const value = (language === 'fr' ? fr : en)[error.key as TextKey] as string | ((...args: never[]) => string);
    const args = [...error.args];
    if ((error.key === 'gameplayBounds' || error.key === 'bonusBounds') && typeof args[0] === 'string') {
      const key = knownErrors.get(args[0]);
      if (key) args[0] = (language === 'fr' ? fr : en)[key] as string;
    }
    return typeof value === 'function' ? value(...args as never[]) : value;
  }
  const text = error instanceof Error ? error.message : String(error);
  const key = knownErrors.get(text);
  if (!key) return text;
  return (language === 'fr' ? fr : en)[key] as string;
}
