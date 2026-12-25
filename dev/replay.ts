import { replay } from '../tests/support/replay';
import type { ReplayLog } from '../tests/support/replay';

const logs = import.meta.glob<ReplayLog>('../tests/fixtures/*.log.json', {
  eager: true,
  import: 'default',
});
const references = import.meta.glob<string[]>('../tests/fixtures/*.hashes.json', {
  eager: true,
  import: 'default',
});
const status = document.querySelector<HTMLElement>('#status')!;
const results = document.querySelector<HTMLElement>('#results')!;
const names = Object.keys(logs).sort();
let failures = 0;

for (const path of names) {
  const section = document.createElement('section');
  const title = document.createElement('h2');
  title.textContent = path.split('/').pop()!;
  section.append(title);
  results.append(section);

  try {
    const reference = references[path.replace(/\.log\.json$/, '.hashes.json')];
    if (!reference) throw new Error('Stored hashes file is missing');
    const generated = replay(logs[path]);
    const mismatchCount = Array.from({ length: Math.max(generated.length, reference.length) },
      (_, index) => generated[index] !== reference[index]).filter(Boolean).length;
    if (mismatchCount) failures += 1;

    const summary = document.createElement('p');
    summary.className = mismatchCount ? 'mismatch' : 'match';
    summary.textContent = mismatchCount
      ? `${mismatchCount} mismatched tick(s) (${generated.length} generated, ${reference.length} stored)`
      : `Match: ${generated.length} ticks`;
    section.append(summary);

    const table = document.createElement('table');
    const header = table.createTHead().insertRow();
    for (const label of ['Tick', 'Generated', 'Stored']) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = label;
      header.append(th);
    }
    const body = table.createTBody();
    for (let index = 0; index < Math.max(generated.length, reference.length); index += 1) {
      const row = body.insertRow();
      if (generated[index] !== reference[index]) row.className = 'mismatch';
      for (const value of [String(index + 1), generated[index] ?? '—', reference[index] ?? '—']) {
        row.insertCell().textContent = value;
      }
    }
    section.append(table);
  } catch (error) {
    failures += 1;
    const message = document.createElement('p');
    message.className = 'error';
    message.textContent = `Replay failed: ${String(error)}`;
    section.append(message);
  }
}

status.className = failures || names.length === 0 ? 'error' : 'match';
status.textContent = names.length === 0
  ? 'No replay fixtures found'
  : `${names.length} replay(s), ${failures} failed`;
