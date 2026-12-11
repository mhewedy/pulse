// The trend chart: day by day, how many issues existed, had left Dev, and had passed QA.
import { $, el } from './dom.js';
import { WEEKEND, phaseOf } from './rules.js';
import { activity } from './state.js';
import { infoButton } from './info.js';

const WEEK = 5; // working days
const MOST_DAYS = 60; // working days shown, so an old sprint stays readable
const SERIES = [
  { key: 'total', label: 'All issues', short: 'All', tone: 'var(--ink-2)', dash: '5 4' },
  { key: 'handed', label: 'Dev handed over', short: 'Dev', tone: 'var(--s1)' },
  { key: 'passed', label: 'QA passed', short: 'QA', tone: 'var(--s4)' },
];

const dateLabel = (time) => new Date(time).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

// The end of each working day since the first issue; the last one is read as of now.
function days() {
  const found = [];
  const now = Date.now();
  const day = new Date(Math.min(...activity.map((a) => a.created)));
  for (day.setHours(0, 0, 0, 0); day.getTime() <= now; day.setDate(day.getDate() + 1)) {
    if (!WEEKEND.includes(day.getDay())) found.push(new Date(day).setHours(23, 59, 59, 999));
  }
  const last = found.slice(-MOST_DAYS).map((end) => ({ date: end, at: end }));
  if (last.length) last.at(-1).at = now;
  return last;
}

function countAt({ date, at }) {
  const counts = { date, total: 0, handed: 0, passed: 0 };
  for (const { created, status, moves } of activity) {
    if (created > at) continue;
    const then = moves.filter((m) => m[2] <= at).at(-1)?.[1] ?? moves[0]?.[0] ?? status;
    const phase = phaseOf({ status: then });
    counts.total++;
    if (phase !== 'dev') counts.handed++;
    if (phase === 'done') counts.passed++;
  }
  return counts;
}

const svg = (tag, attributes) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
};

// The answer in words, so it can be read without following the lines.
function summary(points) {
  const waiting = (p) => p.handed - p.passed;
  const now = points.at(-1);
  const before = points.at(-(WEEK + 1)) ?? points[0];
  const span = points.length > WEEK ? 'in a week' : `since ${dateLabel(before.date)}`;
  const change = waiting(now) - waiting(before);
  return el('span', { className: 'answer' },
    el('strong', {}, `${waiting(now)} with QA`), ', ',
    el('strong', { className: change > 0 ? 'up' : change < 0 ? 'down' : '' },
      change ? `${change > 0 ? 'up' : 'down'} ${Math.abs(change)} ${span}` : `no change ${span}`));
}

export function renderTrend() {
  const points = activity.length ? days().map(countAt) : [];
  $('trend').hidden = points.length < 2; // one day is not a trend
  if (points.length < 2) return;

  const most = Math.max(...points.map((p) => p.total));
  const step = most > 20 ? Math.ceil(most / 40) * 10 : Math.ceil(most / 4) || 1;
  const top = step * 4;
  // Positions are percentages, so the lines stretch to any width and the text stays its size.
  const x = (n) => (n / (points.length - 1)) * 100;
  const y = (value) => 100 - (value / top) * 100;

  const chart = svg('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  for (let value = 0; value <= top; value += step) chart.append(svg('line', { x1: 0, x2: 100, y1: y(value), y2: y(value), class: 'grid' }));
  for (const series of SERIES) {
    chart.append(svg('polyline', {
      points: points.map((p, n) => `${x(n)},${y(p[series.key])}`).join(' '),
      style: `stroke:${series.tone}`,
      'stroke-dasharray': series.dash ?? 'none',
    }));
  }

  // One strip per day to hover for its numbers.
  const strips = points.map((p, n) => el('i', {
    style: `left:${x(n - 0.5)}%;width:${x(1)}%`,
    title: `${dateLabel(p.date)}: ${p.total} issues, Dev handed over ${p.handed}, QA passed ${p.passed}, ${p.handed - p.passed} with QA`,
  }));

  const axis = Array.from({ length: 5 }, (_, n) => el('span', { style: `top:${y(step * n)}%` }, String(step * n)));
  const marks = [...new Set([0, 0.25, 0.5, 0.75, 1].map((part) => Math.round(part * (points.length - 1))))];
  const dates = marks.map((n) => el('span', { style: `left:${x(n)}%` }, dateLabel(points[n].date)));

  // The latest value beside each line, kept apart when the lines end close together.
  const now = points.at(-1);
  let below = -Infinity;
  const ends = SERIES.map((series) => {
    below = Math.max(y(now[series.key]), below + 9);
    return el('span', { style: `top:${below}%` }, `${series.short} ${now[series.key]}`);
  });

  $('trend').replaceChildren(
    el('div', { className: 'head' }, el('h2', {}, 'Trend', infoButton('trend')), summary(points)),
    el('div', { className: 'keys muted' }, ...SERIES.map((s) => el('span', {},
      el('i', { style: `border-top:${s.dash ? '2px dashed' : '3px solid'} ${s.tone}` }), s.label))),
    el('div', {
      className: 'plot',
      role: 'img',
      ariaLabel: `Since ${dateLabel(points[0].date)}: now ${now.total} issues, Dev handed over ${now.handed}, QA passed ${now.passed}`,
    },
    el('div', { className: 'axis muted' }, ...axis),
    el('div', { className: 'area' }, chart, ...strips),
    el('div', { className: 'ends' }, ...ends),
    el('div', { className: 'dates muted' }, ...dates)));
}
