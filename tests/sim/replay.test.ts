import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { replay } from '../support/replay';
import type { ReplayLog } from '../support/replay';

const fixtures = fileURLToPath(new URL('../fixtures/', import.meta.url));
const logs = readdirSync(fixtures).filter((name) => name.endsWith('.log.json')).sort();

describe('determinism replays', () => {
  it('has at least one replay fixture', () => {
    expect(logs.length).toBeGreaterThan(0);
  });

  for (const name of logs) {
    it(`replays ${name} against its own reference and repeats in process`, async () => {
      const log = JSON.parse(readFileSync(`${fixtures}${name}`, 'utf8')) as ReplayLog;
      const hashes = replay(log);
      expect(replay(log)).toEqual(hashes);
      await expect(`${JSON.stringify(hashes, null, 2)}\n`)
        .toMatchFileSnapshot(`../fixtures/${name.replace(/\.log\.json$/, '.hashes.json')}`);
    });
  }

  it('changes the hash when one input bit changes', () => {
    const log = JSON.parse(readFileSync(`${fixtures}m1-basic.log.json`, 'utf8')) as ReplayLog;
    const original = replay(log);
    const changed: ReplayLog = {
      ...log,
      changes: log.changes.map((change, index) => index === 0
        ? { ...change, input: (change.input ^ 1) as ReplayLog['changes'][number]['input'] }
        : change),
    };
    const altered = replay(changed);
    const changedTick = log.changes[0].tick;
    expect(altered.slice(0, changedTick - 1)).toEqual(original.slice(0, changedTick - 1));
    expect(altered[changedTick - 1]).not.toBe(original[changedTick - 1]);
    expect(altered[altered.length - 1]).not.toBe(original[original.length - 1]);
  });
});
