import { PICKUP_STYLE } from '../../render/pickup-style';
import { formatNumber, t } from '../../i18n';
import { BONUS_CLASS, BONUS_KINDS } from '../../sim/bonuses/types';
import type { BonusClass, RoundShot, StatsScreenProps } from '../../stats/types';
import { buildChartModel } from './charts';
import { createBonusIcon } from '../bonus-icon';
import './stats.css';

const NS = 'http://www.w3.org/2000/svg';

function roundGallery(doc: Document, props: StatsScreenProps, shots: readonly RoundShot[]): HTMLElement {
  const gallery = doc.createElement('div');
  gallery.className = 'stats-rounds';
  for (const shot of shots) {
    const winner = props.players.find((player) =>
      player.slot === props.series.rounds.find((round) => round.round === shot.round)?.winner);
    const figure = doc.createElement('figure');
    const image = doc.createElement('img');
    image.src = shot.image;
    image.alt = t('roundImage', shot.round);
    const caption = doc.createElement('figcaption');
    caption.textContent = t('galleryRound', shot.round, winner ? t('galleryWinner', winner.name) : t('noWinner'));
    if (winner) caption.style.color = winner.color;
    const preview = doc.createElement('img');
    preview.src = shot.image;
    preview.alt = '';
    preview.className = 'stats-rounds__preview';
    figure.append(image, caption, preview);
    gallery.append(figure);
  }
  return gallery;
}

function downloadJson(doc: Document, filename: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const link = doc.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  // Some browsers start the download after click() returns.
  setTimeout(() => URL.revokeObjectURL(url));
}

/** Mount the standalone screen; lifecycle and input routing belong to its caller. */
export function createStatsScreen(container: HTMLElement, props: StatsScreenProps): { dispose(): void } {
  const doc = container.ownerDocument;
  const model = buildChartModel(props);
  const root = doc.createElement('section');
  root.className = 'stats-screen';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', t('matchStatistics'));
  const heading = doc.createElement('h2');
  if (props.winner) {
    heading.textContent = t('winnerExclaim', props.winner.name);
    heading.style.color = props.winner.color;
    heading.className = 'stats-screen__winner';
  } else heading.textContent = t('matchStatistics');
  root.append(heading);
  if (props.winner) {
    const subtitle = doc.createElement('p');
    subtitle.className = 'stats-screen__subtitle';
    subtitle.textContent = t('matchStatistics');
    root.append(subtitle);
  }
  if (model.partial) {
    const note = doc.createElement('p');
    note.className = 'stats-screen__partial';
    note.textContent = t('partialStats');
    root.append(note);
  }
  function svg(tag: string, attrs: Record<string, string | number>, text?: string): SVGElement {
    const element = doc.createElementNS(NS, tag);
    for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, String(value));
    if (text !== undefined) element.textContent = text;
    return element;
  }
  function plot(label: string, height: number): SVGElement {
    const result = svg('svg', { viewBox: `0 0 ${model.width} ${height}`, role: 'img', 'aria-label': label });
    result.classList.add('stats-chart');
    return result;
  }
  function title(parent: SVGElement, text: string): void { parent.append(svg('title', {}, text)); }
  const scoreChart = plot(t('scoreByTime'), model.scoreHeight);
  for (const band of model.shading) scoreChart.append(svg('rect', {
    x: band.x, y: model.scoreTop, width: band.width, height: model.scoreBottom - model.scoreTop,
    fill: band.color, class: 'stats-chart__lead',
  }));
  for (const divider of model.dividers) {
    scoreChart.append(svg('line', { x1: divider.x, x2: divider.x, y1: model.scoreTop,
      y2: model.scoreBottom, class: 'stats-chart__divider' }));
  }
  scoreChart.append(svg('line', { x1: model.left, x2: model.right, y1: model.targetY,
    y2: model.targetY, class: 'stats-chart__target' }));
  scoreChart.append(svg('text', { x: 4, y: model.targetY, class: 'stats-chart__label' }, t('chartTarget', model.targetScore)));
  for (const line of model.lines) scoreChart.append(svg('path', {
    d: line.path, stroke: line.color, class: 'stats-chart__score',
  }));
  for (const death of model.deaths) {
    const mark = svg('path', { d: `M ${death.x - 4} ${death.y - 4} l 8 8 m -8 0 l 8 -8`,
      stroke: death.color, class: 'stats-chart__death' });
    title(mark, t('chartDeath', props.players.find((p) => p.slot === death.worm)?.name ?? t('defaultPlayer', death.worm + 1), death.label));
    scoreChart.append(mark);
  }
  for (const win of model.wins) {
    const dot = svg('circle', { cx: win.x, cy: win.y, r: 4, fill: win.color });
    title(dot, t('chartRoundWinner', win.round, props.players.find((p) => p.slot === win.winner)?.name ?? t('defaultPlayer', win.winner + 1)));
    scoreChart.append(dot);
  }
  scoreChart.append(svg('text', { x: model.right, y: 232, 'text-anchor': 'end', class: 'stats-chart__label' },
    t('runningTime', formatNumber(model.seconds, 1))));
  root.append(scoreChart);
  const scoreNote = doc.createElement('p');
  scoreNote.className = 'stats-screen__note';
  scoreNote.textContent = t('scoreNote');
  root.append(scoreNote);

  const aliveChart = plot(t('aliveByTime'), model.aliveHeight);
  for (const divider of model.dividers) aliveChart.append(svg('line', {
    x1: divider.x, x2: divider.x, y1: 5, y2: model.aliveHeight - 15, class: 'stats-chart__divider',
  }));
  for (const row of model.rows) aliveChart.append(svg('text', {
    x: model.left - 8, y: row.y + 4, 'text-anchor': 'end', fill: row.color, class: 'stats-chart__label',
  }, row.name));
  for (const bar of model.bars) {
    const line = svg('line', { x1: bar.x1, x2: bar.x2, y1: bar.y, y2: bar.y,
      stroke: bar.color, class: 'stats-chart__alive' });
    title(line, t('chartRound', bar.round, bar.label));
    aliveChart.append(line);
    if (bar.labelVisible) aliveChart.append(svg('text', {
      x: bar.labelAnchor === 'end' ? bar.x2 : bar.x2 + 4, y: bar.y - 8, 'text-anchor': bar.labelAnchor,
      class: 'stats-chart__cause',
    }, bar.label));
  }
  root.append(aliveChart);
  const aliveNote = doc.createElement('p');
  aliveNote.className = 'stats-screen__note';
  aliveNote.textContent = t('aliveNote');
  root.append(aliveNote);

  const table = doc.createElement('table');
  table.className = 'stats-table';
  const caption = doc.createElement('caption');
  caption.textContent = t('matchTotals');
  table.append(caption);
  const head = doc.createElement('thead');
  const headings = doc.createElement('tr');
  for (const key of ['player', 'score', 'good', 'bad', 'global', 'wall', 'obstacle', 'self', 'trail', 'head', 'kills', 'gaps', 'distance'] as const) {
    const cell = doc.createElement('th');
    cell.scope = 'col';
    const label = t(key);
    const kind: BonusClass | undefined = key === 'good' || key === 'bad' || key === 'global' ? key : undefined;
    if (kind) {
      const text = doc.createElement('span');
      text.textContent = label;
      cell.style.color = PICKUP_STYLE[kind].color;
      cell.append(createBonusIcon(doc, kind), text);
    } else cell.textContent = label;
    headings.append(cell);
  }
  head.append(headings);
  table.append(head);
  const body = doc.createElement('tbody');
  for (const player of props.players) {
    const total = props.totals.find((item) => item.slot === player.slot);
    const row = doc.createElement('tr');
    const name = doc.createElement('th');
    name.scope = 'row';
    name.textContent = player.name;
    name.style.color = player.color;
    row.append(name);
    const score = doc.createElement('td');
    score.textContent = String(player.score);
    row.append(score);
    for (const category of ['good', 'bad', 'global'] as BonusClass[]) {
      const cell = doc.createElement('td');
      cell.textContent = `${total?.collected.byClass[category] ?? 0} / ${total?.received.byClass[category] ?? 0}`;
      if (total) cell.title = BONUS_KINDS.filter((kind) => BONUS_CLASS[kind] === category
        && (total.collected.byKind[kind] || total.received.byKind[kind]))
        .map((kind) => t('kindTotals', t(kind), total.collected.byKind[kind], total.received.byKind[kind])).join(', ');
      row.append(cell);
    }
    for (const value of [
      total?.deaths.wall, total?.deaths.obstacle, total?.deaths.self, total?.deaths.trail,
      total?.deaths.head, total?.kills, player.gaps, Math.round(player.distance),
    ]) {
      const cell = doc.createElement('td');
      cell.textContent = String(value ?? 0);
      row.append(cell);
    }
    body.append(row);
  }
  table.append(body);
  const tableWrap = doc.createElement('div');
  tableWrap.className = 'stats-table-wrap';
  tableWrap.append(table);
  root.append(tableWrap);
  const button = doc.createElement('button');
  button.type = 'button';
  button.textContent = t('continue');
  button.addEventListener('click', props.onContinue);
  root.append(button);
  const replay = props.replay;
  if (replay) {
    const download = doc.createElement('button');
    download.type = 'button';
    download.className = 'stats-screen__download';
    download.textContent = t('downloadReplay');
    download.addEventListener('click', () => downloadJson(doc, replay.filename, replay.content));
    root.append(download);
  }
  // The gallery follows Continue so that focusing the button does not scroll past the results.
  if (props.roundShots?.length) root.append(roundGallery(doc, props, props.roundShots));
  container.append(root);
  // The headline must stay in view even when Continue is below the fold.
  button.focus({ preventScroll: true });
  return { dispose() { button.removeEventListener('click', props.onContinue); root.remove(); } };
}
