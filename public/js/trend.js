// The trend chart: day by day, how many issues existed, had left Dev, and had passed QA.
// Beside it a burndown: how many are left against a straight line to the end of the sprint,
// the cycle time: how long each finished issue took; and a forecast of when the sprint's work ends.
import { $, el } from './dom.js';
import { WEEKEND, phaseOf, stageOf, workTime } from './rules.js';
import { activity, issues, sprints } from './state.js';
import { infoButton } from './info.js';

const WEEK = 5; // working days
const MOST_DAYS = 60; // working days shown, so an old sprint stays readable
const SERIES = [
  { key: 'total', label: 'All issues', short: 'All', tone: 'var(--ink-2)', dash: '5 4' },
  { key: 'handed', label: 'Dev handed over', short: 'Dev', tone: 'var(--s1)' },
  { key: 'passed', label: 'QA passed', short: 'QA', tone: 'var(--s4)' },
];

const BURNDOWN = [
  { key: 'left', label: 'Left', short: 'Left', tone: 'var(--s1)' },
  { key: 'plan', label: 'Straight line to the end', short: 'Plan', tone: 'var(--ink-2)', dash: '5 4' },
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

function countAt({ date, at }, among = activity) {
  const counts = { date, total: 0, handed: 0, passed: 0 };
  for (const { created, status, moves } of among) {
    if (created > at) continue;
    const then = moves.filter((m) => m[2] <= at).at(-1)?.[1] ?? moves[0]?.[0] ?? status;
    const phase = phaseOf({ status: then });
    counts.total++;
    if (phase !== 'dev') counts.handed++;
    if (phase === 'done') counts.passed++;
  }
  return counts;
}

// The sprint's working days from its start to its end, the days still to come included.
function sprintDays(among = activity) {
  const sprint = sprints.find((x) => String(x.id) === $('sprint').value);
  if (!sprint?.startDate || !sprint?.endDate) return [];
  const now = Date.now();
  const found = [];
  const day = new Date(sprint.startDate);
  const end = new Date(sprint.endDate).getTime();
  for (day.setHours(0, 0, 0, 0); day.getTime() <= end; day.setDate(day.getDate() + 1)) {
    if (!WEEKEND.includes(day.getDay())) found.push(new Date(day).setHours(23, 59, 59, 999));
  }
  const start = new Date(sprint.startDate).getTime();
  const base = countAt({ date: start, at: Math.min(start, now) }, among);
  const first = base.total - base.passed;
  const points = found.map((date, n) => {
    const point = { date, plan: found.length > 1 ? first * (1 - n / (found.length - 1)) : first, left: null };
    if (date - 86_400_000 < now) { // today counts, as of now; days to come stay empty
      const counted = countAt({ date, at: Math.min(date, now) }, among);
      point.left = counted.total - counted.passed;
      Object.assign(point, { total: counted.total, handed: counted.handed, passed: counted.passed });
    }
    return point;
  });
  return points;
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

function burnSummary(points) {
  const now = points.filter((p) => p.left !== null).at(-1);
  if (!now) return el('span', { className: 'answer' }, 'Not started');
  const gap = Math.round(now.left - now.plan);
  return el('span', { className: 'answer' },
    el('strong', {}, `${now.left} left`), ', ',
    el('strong', { className: gap > 0 ? 'up' : gap < 0 ? 'down' : '' },
      gap ? `${Math.abs(gap)} ${gap > 0 ? 'behind' : 'ahead of'} the line` : 'on the line'));
}

const heading = (name, about) => el('h2', {}, name, infoButton(about));

// Working days from first leaving Open to reaching Awaiting Release or Done, for the issues that have finished.
function cycleTimes() {
  const byKey = new Map(issues.map((i) => [i.key, i]));
  const found = [];
  let left = 0;
  for (const { key, status, moves } of activity) {
    const final = moves.at(-1)?.[1] ?? status;
    if (phaseOf({ status: final }) !== 'done') continue; // not finished
    // The finish is when it last reached a done status and stayed there.
    let finish = moves.length - 1;
    while (finish > 0 && phaseOf({ status: moves[finish - 1][1] }) === 'done') finish--;
    const began = moves.find(([from, to]) => stageOf({ status: from }) === 0 && stageOf({ status: to }) > 0);
    if (!began || moves[finish][2] < began[2]) { left++; continue; }
    found.push({ key, issue: byKey.get(key), days: workTime(began[2], moves[finish][2]), finished: moves[finish][2] });
  }
  return { found, left };
}

const nice = (n) => String(Math.round(n * 10) / 10);

function renderCycle() {
  const { found, left } = cycleTimes();
  $('cycle').hidden = !activity.length;
  const head = el('div', { className: 'head' }, heading('Cycle time', 'cycle'));
  if (found.length < 3) {
    $('cycle').replaceChildren(head,
      el('p', { className: 'muted' }, found.length
        ? 'Only a few issues have finished so far, too few for a pattern.'
        : 'No issue has finished in this sprint yet.'));
    return;
  }
  const sorted = found.map((f) => f.days).sort((a, b) => a - b);
  const median = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  const slow = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.85) - 1)];
  const step = Math.ceil(sorted.at(-1) / 4) || 1;
  const top = step * 4;
  const y = (value) => 100 - (value / top) * 100;

  // The sprint's own dates when it has them, stretched to hold every dot.
  const sprint = sprints.find((x) => String(x.id) === $('sprint').value);
  const times = found.map((f) => f.finished);
  const from = Math.min(...times, sprint?.startDate ? Date.parse(sprint.startDate) : Infinity);
  const to = Math.max(...times, sprint?.endDate ? Date.parse(sprint.endDate) : -Infinity);
  const x = (time) => ((time - from) / (to - from || 1)) * 100;

  const chart = svg('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  for (let value = 0; value <= top; value += step) chart.append(svg('line', { x1: 0, x2: 100, y1: y(value), y2: y(value), class: 'grid' }));
  chart.append(
    svg('line', { x1: 0, x2: 100, y1: y(median), y2: y(median), style: 'stroke:var(--ink)', 'stroke-width': 2 }),
    svg('line', { x1: 0, x2: 100, y1: y(slow), y2: y(slow), style: 'stroke:var(--ink-2)', 'stroke-width': 2, 'stroke-dasharray': '6 5' }));

  const dots = found.map(({ key, issue, days, finished }) => el('a', {
    className: days > slow ? 'finish slow' : 'finish',
    href: issue?.url ?? '#', target: '_blank', rel: 'noopener noreferrer',
    style: `left:${x(finished)}%;top:${y(days)}%`,
    title: `${key}${issue ? ` ${issue.summary}` : ''}: ${nice(days)} days, finished ${dateLabel(finished)}`,
  }));

  const axis = Array.from({ length: 5 }, (_, n) => el('span', { style: `top:${y(step * n)}%` }, String(step * n)));
  const dates = [0, 0.25, 0.5, 0.75, 1].map((part) => el('span', { style: `left:${part * 100}%` }, dateLabel(from + part * (to - from))));
  const key = (tone, label) => el('span', {}, el('i', { className: 'dotkey', style: `background:${tone}` }), label);

  $('cycle').replaceChildren(
    el('div', { className: 'head' }, heading('Cycle time', 'cycle'), el('span', { className: 'answer' },
      el('strong', {}, `Median ${nice(median)} days`), ', ', el('strong', {}, `85% within ${nice(slow)}`))),
    el('div', { className: 'keys muted' },
      key('var(--s1)', 'Finished issue'), key('var(--alert)', 'Slower than 85%'),
      el('span', {}, el('i', { style: 'border-top:3px solid var(--ink)' }), 'Median'),
      el('span', {}, el('i', { style: 'border-top:2px dashed var(--ink-2)' }), '85% line'),
      el('span', {}, `${found.length} issues${left ? `, ${left} left out (no start)` : ''}`)),
    el('div', { className: 'plot', role: 'img', ariaLabel: `Cycle time: median ${nice(median)} days, 85% within ${nice(slow)}, ${found.length} finished issues` },
      el('div', { className: 'axis muted' }, ...axis),
      el('div', { className: 'area' }, chart, ...dots),
      el('div', { className: 'ends' }),
      el('div', { className: 'dates muted' }, ...dates)));
}

// The pace is what finished per working day over the last few days; the forecast carries it forward.
export const PACE_DAYS = 5;

function forecast(among) {
  const points = sprintDays(among);
  const past = points.filter((p) => p.left !== null);
  if (points.length < 2 || past.length < 2) return null;
  const window = past.slice(-(PACE_DAYS + 1));
  const pace = (window.at(-1).passed - window[0].passed) / (window.length - 1);
  const now = past.at(-1);
  const dates = points.map((p) => p.date);
  const endIndex = dates.length - 1;
  if (now.left <= 0 || pace <= 0) return { points, now, pace, finish: now.left <= 0 ? past.length - 1 : null, endIndex, dates, along: [] };
  // The remaining count, a working day at a time, until nothing is left.
  const along = [];
  const nowIndex = past.length - 1;
  let left = now.left;
  let index = nowIndex;
  for (let guard = 0; left > 0 && guard < 60; guard++) {
    left = Math.max(0, left - pace);
    index++;
    if (index >= dates.length) {
      const next = new Date(dates.at(-1));
      do { next.setDate(next.getDate() + 1); } while (WEEKEND.includes(next.getDay()));
      dates.push(next.setHours(23, 59, 59, 999));
    }
    along.push([index, left]);
  }
  return { points, now, pace, finish: left > 0 ? null : index, endIndex, dates, along, nowIndex };
}

// Issues finished per working day lately, among those with these keys, or null where a forecast cannot be made.
export const sprintPace = (keys) => forecast(activity.filter((a) => keys.has(a.key)))?.pace ?? null;

function renderForecast() {
  $('forecast').hidden = !activity.length;
  const head = (extra) => el('div', { className: 'head' }, heading('Forecast', 'forecast'), extra ?? el('span', {}));
  const model = forecast();
  if (!model) {
    $('forecast').replaceChildren(head(), el('p', { className: 'muted' },
      'A forecast needs a sprint with dates in Jira and at least two working days behind it.'));
    return;
  }
  const { points, now, pace, finish, endIndex, dates, along } = model;
  const verdict = () => {
    if (now.left <= 0) return el('span', { className: 'answer' }, el('strong', {}, 'Everything is finished'));
    if (finish === null) return el('span', { className: 'answer' }, el('strong', { className: 'up' }, 'No forecast'), ': nothing finished lately');
    const gap = finish - endIndex;
    return el('span', { className: 'answer' },
      el('strong', {}, `Finishes ${dateLabel(dates[finish])}`), ', ',
      el('strong', { className: gap > 0 ? 'up' : 'down' },
        gap > 0 ? `${gap} working day${gap === 1 ? '' : 's'} after the end` : gap < 0 ? `${-gap} working day${gap === -1 ? '' : 's'} early` : 'on the last day'));
  };
  if (finish === null && now.left > 0) {
    $('forecast').replaceChildren(head(verdict()), el('p', { className: 'muted' },
      `${now.left} left, and no issue has finished in the last ${PACE_DAYS} working days, so there is no pace to carry forward.`));
    return;
  }

  const most = Math.max(...points.map((p) => p.left ?? 0), now.left);
  const step = most > 20 ? Math.ceil(most / 40) * 10 : Math.ceil(most / 4) || 1;
  const top = step * 4;
  const x = (n) => (n / (dates.length - 1)) * 100;
  const y = (value) => 100 - (value / top) * 100;

  const chart = svg('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  for (let value = 0; value <= top; value += step) chart.append(svg('line', { x1: 0, x2: 100, y1: y(value), y2: y(value), class: 'grid' }));
  chart.append(svg('line', { x1: x(endIndex), x2: x(endIndex), y1: 0, y2: 100, style: 'stroke:var(--ink-2)', 'stroke-width': 1.5 }));
  const known = points.map((p, n) => [n, p.left]).filter(([, value]) => value !== null);
  chart.append(svg('polyline', { points: known.map(([n, value]) => `${x(n)},${y(value)}`).join(' '), style: 'stroke:var(--s1)' }));
  if (along.length) {
    const from = known.at(-1);
    chart.append(svg('polyline', {
      points: [from, ...along].map(([n, value]) => `${x(n)},${y(value)}`).join(' '),
      style: 'stroke:var(--s3)', 'stroke-dasharray': '5 4',
    }));
  }

  const strips = dates.map((date, n) => el('i', {
    style: `left:${x(n - 0.5)}%;width:${x(1)}%`,
    title: `${dateLabel(date)}: ${points[n]?.left != null ? `${points[n].left} left` : `about ${nice(along.find(([i]) => i === n)?.[1] ?? 0)} left at this pace`}${n === endIndex ? ' (last day of the sprint)' : ''}`,
  }));
  const axis = Array.from({ length: 5 }, (_, n) => el('span', { style: `top:${y(step * n)}%` }, String(step * n)));
  const marks = [...new Set([0, 0.25, 0.5, 0.75, 1].map((part) => Math.round(part * (dates.length - 1))))];
  const labels = marks.map((n) => el('span', { style: `left:${x(n)}%` }, dateLabel(dates[n])));

  $('forecast').replaceChildren(
    head(verdict()),
    el('div', { className: 'keys muted' },
      el('span', {}, el('i', { style: 'border-top:3px solid var(--s1)' }), 'Left'),
      el('span', {}, el('i', { style: 'border-top:2px dashed var(--s3)' }), `At ${nice(pace)} finished a day`),
      el('span', {}, el('i', { style: 'height:10px;border-left:2px solid var(--ink-2);vertical-align:middle;width:0;margin-right:8px' }), 'Sprint end')),
    el('div', { className: 'plot', role: 'img', ariaLabel: `Forecast: ${now.left} left at ${nice(pace)} finished a day${finish === null ? '' : `, finishing ${dateLabel(dates[finish])}`}` },
      el('div', { className: 'axis muted' }, ...axis),
      el('div', { className: 'area' }, chart, ...strips),
      el('div', { className: 'ends' }),
      el('div', { className: 'dates muted' }, ...labels)));
}

function drawLines(kind, id) {
  const card = $(id);
  const burn = kind === 'burndown';
  const points = !activity.length ? [] : burn ? sprintDays() : days().map((day) => countAt(day));
  // One day is not a trend, and a sprint without dates has no line to burn down.
  const missing = burn ? points.length < 2 : points.length < 2;
  card.hidden = missing && !(burn && activity.length);
  if (missing && !burn) return;
  if (missing && burn) {
    card.replaceChildren(
      el('div', { className: 'head' }, heading(burn ? 'Burndown' : 'Trend', burn ? 'burndown' : 'trend'), el('span', {})),
      el('p', { className: 'muted' }, 'This sprint has no dates in Jira, so there is no line to burn down.'));
    return;
  }

  const series = burn ? BURNDOWN : SERIES;
  const most = Math.max(...points.flatMap((p) => series.map((s) => p[s.key] ?? 0)));
  const step = most > 20 ? Math.ceil(most / 40) * 10 : Math.ceil(most / 4) || 1;
  const top = step * 4;
  // Positions are percentages, so the lines stretch to any width and the text stays its size.
  const x = (n) => (n / (points.length - 1)) * 100;
  const y = (value) => 100 - (value / top) * 100;

  const chart = svg('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  for (let value = 0; value <= top; value += step) chart.append(svg('line', { x1: 0, x2: 100, y1: y(value), y2: y(value), class: 'grid' }));
  for (const line of series) {
    const known = points.map((p, n) => [n, p[line.key]]).filter(([, value]) => value !== null && value !== undefined);
    chart.append(svg('polyline', {
      points: known.map(([n, value]) => `${x(n)},${y(value)}`).join(' '),
      style: `stroke:${line.tone}`,
      'stroke-dasharray': line.dash ?? 'none',
    }));
  }

  // One strip per day to hover for its numbers.
  const strips = points.map((p, n) => el('i', {
    style: `left:${x(n - 0.5)}%;width:${x(1)}%`,
    title: burn
      ? `${dateLabel(p.date)}: ${p.left === null ? 'still to come' : `${p.left} left`}, the line says ${Math.round(p.plan)}`
      : `${dateLabel(p.date)}: ${p.total} issues, Dev handed over ${p.handed}, QA passed ${p.passed}, ${p.handed - p.passed} with QA`,
  }));

  const axis = Array.from({ length: 5 }, (_, n) => el('span', { style: `top:${y(step * n)}%` }, String(step * n)));
  const marks = [...new Set([0, 0.25, 0.5, 0.75, 1].map((part) => Math.round(part * (points.length - 1))))];
  const dates = marks.map((n) => el('span', { style: `left:${x(n)}%` }, dateLabel(points[n].date)));

  // The latest value beside each line, kept apart when the lines end close together.
  // A burndown's lines end at different places, so it has none.
  const now = points.filter((p) => p.left !== null || !burn).at(-1);
  let below = -Infinity;
  const ends = burn ? [] : SERIES.map((line) => {
    below = Math.max(y(now[line.key]), below + 9);
    return el('span', { style: `top:${below}%` }, `${line.short} ${now[line.key]}`);
  });

  card.replaceChildren(
    el('div', { className: 'head' }, heading(burn ? 'Burndown' : 'Trend', burn ? 'burndown' : 'trend'), burn ? burnSummary(points) : summary(points)),
    el('div', { className: 'keys muted' }, ...series.map((s) => el('span', {},
      el('i', { style: `border-top:${s.dash ? '2px dashed' : '3px solid'} ${s.tone}` }), s.label))),
    el('div', {
      className: 'plot',
      role: 'img',
      ariaLabel: burn
        ? `Burndown: ${now?.left ?? 'all'} left, against a line from ${Math.round(points[0].plan)} to 0 at ${dateLabel(points.at(-1).date)}`
        : `Since ${dateLabel(points[0].date)}: now ${now.total} issues, Dev handed over ${now.handed}, QA passed ${now.passed}`,
    },
    el('div', { className: 'axis muted' }, ...axis),
    el('div', { className: 'area' }, chart, ...strips),
    el('div', { className: 'ends' }, ...ends),
    el('div', { className: 'dates muted' }, ...dates)));
}

export function renderTrend() {
  drawLines('trend', 'trend');
  drawLines('burndown', 'burndown');
  renderCycle();
  renderForecast();
}
