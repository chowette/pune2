import { normalizeComputerName } from '../net/protocol';

export const COMPUTER_NAME_KEY = 'pune2.computer-name.v1';

const ADJECTIVES = ['Dizzy', 'Sneaky', 'Sleepy', 'Wiggly', 'Nervous', 'Neon', 'Grumpy', 'Turbo'];
const NOUNS = ['Worm', 'Noodle', 'Squiggle', 'Turnip', 'Slink', 'Pretzel', 'Slug', 'Spaghetti'];

/** Pick a default independently of player settings and the match seed. */
export function generateComputerName(random: () => number = Math.random): string {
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
