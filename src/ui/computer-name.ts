import { normalizeComputerName } from '../net/protocol';
import { getLanguage } from '../i18n';

export const COMPUTER_NAME_KEY = 'pune2.computer-name.v1';

const ADJECTIVES = ['Dizzy', 'Sneaky', 'Sleepy', 'Wiggly', 'Nervous', 'Neon', 'Grumpy', 'Turbo'];
const NOUNS = ['Worm', 'Noodle', 'Squiggle', 'Turnip', 'Slink', 'Pretzel', 'Slug', 'Spaghetti'];
export const FRENCH_NOUNS = [
  { noun: 'Ver', gender: 'm' }, { noun: 'Nouille', gender: 'f' },
  { noun: 'Navet', gender: 'm' }, { noun: 'Limace', gender: 'f' },
  { noun: 'Bretzel', gender: 'm' }, { noun: 'Chenille', gender: 'f' },
  { noun: 'Serpent', gender: 'm' }, { noun: 'Pâte', gender: 'f' },
] as const;
export const FRENCH_ADJECTIVES = [
  { m: 'étourdi', f: 'étourdie' }, { m: 'malin', f: 'maligne' },
  { m: 'endormi', f: 'endormie' }, { m: 'agité', f: 'agitée' },
  { m: 'nerveux', f: 'nerveuse' }, { m: 'grognon', f: 'grognonne' },
  { m: 'rapide', f: 'rapide' }, { m: 'lumineux', f: 'lumineuse' },
] as const;

/** Pick a default independently of player settings and the match seed. */
export function generateComputerName(random: () => number = Math.random): string {
  if (getLanguage() === 'fr') {
    const noun = FRENCH_NOUNS[Math.floor(random() * FRENCH_NOUNS.length)];
    const adjective = FRENCH_ADJECTIVES[Math.floor(random() * FRENCH_ADJECTIVES.length)];
    return `${noun.noun} ${adjective[noun.gender]}`;
  }
  const adjective = ADJECTIVES[Math.floor(random() * ADJECTIVES.length)];
  const noun = NOUNS[Math.floor(random() * NOUNS.length)];
  return `${adjective} ${noun}`;
}

/** Save a valid name without replacing it when an edit is blank. */
export function saveComputerName(value: string, storage: Pick<Storage, 'setItem'> = localStorage): void {
  const name = normalizeComputerName(value);
  if (!name) return;
  try {
    storage.setItem(COMPUTER_NAME_KEY, name);
  } catch {
    // The name remains usable for this session if storage is unavailable.
  }
}

/** Reuse a name from this browser, or persist a fresh default for its next visit. */
export function loadComputerName(
  storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage, random: () => number = Math.random,
): string {
  let saved: string | null = null;
  try {
    saved = storage.getItem(COMPUTER_NAME_KEY);
  } catch {
    // A blocked storage read is equivalent to a first visit for this session.
  }
  const name = normalizeComputerName(saved) || generateComputerName(random);
  if (name !== saved) saveComputerName(name, storage);
  return name;
}
