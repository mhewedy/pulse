// The Project tab: the whole project over time, from Jira's history. It names nobody and does
// not depend on the sprint picker.
import { $, el } from './dom.js';
import { get } from './api.js';
import { WEEKEND } from './rules.js';
import { sprints } from './state.js';
import { infoButton } from './info.js';

let shown = null; // { project, stats, fetchedAt, error, refreshing, far, allSprints, back }

const FIRST_SPRINTS = 10;

const DAY = 86_400_000;
const day = (time) => new Date(time).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const number = (n) => n.toLocaleString('en-GB');

export function loadProject(project) {
  if (shown?.project !== project) shown = null; // never leave another project's charts behind
  if (!project || shown) return;
  const mine = (shown = { project, stats: null, error: null });
  renderProject();
  read(mine);
  watch(mine);
}

// While there is nothing to draw yet, asks how far the server has got.
function watch(mine) {
  setTimeout(() => {
    if (shown !== mine || mine.stats || mine.error) return;
    get(`/api/project/${mine.project}/stats/progress`).then(({ data }) => {
      if (shown !== mine || mine.stats) return;
      mine.far = data ?? mine.far;
      renderProject();
    }, () => {}).then(() => watch(mine));
  }, 2000);
}

function progressCard({ read: done = 0, total = 0, waiting = false } = {}) {
  const count = total ? `${Math.round((done / total) * 100)}% · ${number(done)} of ${number(total)} issues` : 'Calculating percent…';
  return el('div', { className: 'card reading' },
    el('div', {}, 'Reading the project’s history from Jira…'),
    el('div', { className: 'far' },
      el('progress', { max: total || 1, value: done, ariaLabel: 'Issues read' }),
      el('span', {}, count)),
    ...(waiting ? [el('div', {}, 'Jira asked us to wait before going on.')] : []),
    el('div', { className: 'muted' }, 'You can switch to another tab or project meanwhile; it carries on.'));
}

export function refreshProject() {
  if (shown) read(shown, '?fresh');
}

// An old copy comes back at once while the server reads Jira again, so ask once more shortly.
function read(mine, query = '') {
  clearTimeout(mine.again);
  get(`/api/project/${mine.project}/stats${query}`).then(({ data, fetchedAt, error, refreshing }) => {
    Object.assign(mine, { stats: data, fetchedAt, error, refreshing });
    if (refreshing) mine.again = setTimeout(() => { if (shown === mine) read(mine); }, 30_000);
  }, (e) => { mine.error = e.message; }).then(() => { if (shown === mine) renderProject(); });
}

// Weeks (starting on the day after the weekend) while the project is young, months afterwards.
function periods(first) {
  const byWeek = Date.now() - first < 365 * DAY;
  const start = new Date(first);
  start.setHours(0, 0, 0, 0);
  if (byWeek) {
    const firstDay = (WEEKEND.at(-1) + 1) % 7;
    start.setDate(start.getDate() - ((start.getDay() - firstDay + 7) % 7));
  } else start.setDate(1);
  const list = [];
  for (const at = new Date(start); at <= Date.now();) {
    const from = at.getTime();
    if (byWeek) at.setDate(at.getDate() + 7);
    else at.setMonth(at.getMonth() + 1);
    list.push({
      from, to: at.getTime(), created: 0, bugs: 0, finished: 0, changes: 0, people: new Set(),
      label: byWeek ? new Date(from).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
        : new Date(from).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }),
    });
  }
  return { list, word: byWeek ? 'week' : 'month' };
}

const svg = (tag, attributes) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
};

const card = (heading, about, keys, ...content) => el('div', { className: 'card graph' },
  el('div', { className: 'head' }, el('h2', {}, heading, infoButton(about)), keys), ...content);

// One card over the periods: lines to compare series, stacked areas or columns to add them up.
// Hovering a period gives its numbers.
function chart(kind, heading, about, { list, word }, series) {
  const stacked = kind !== 'lines';
  // For stacked kinds, the height of each series' lower edge is the sum of those before it.
  const base = (p, n) => (stacked ? series.slice(0, n).reduce((sum, s) => sum + s.at(p), 0) : 0);
  const most = Math.max(1, ...list.flatMap((p) => series.map((s, n) => base(p, n) + s.at(p))));
  const step = Math.max(1, most > 8 ? Math.ceil(most / 40) * 10 : Math.ceil(most / 4));
  const top = step * 4;
  const slot = 100 / list.length;
  const x = (n) => (kind === 'columns' ? (n + 0.5) * slot : list.length > 1 ? (n / (list.length - 1)) * 100 : 50);
  const y = (value) => 100 - (value / top) * 100;
  const wide = x(1) - x(0) || 100;

  const drawing = svg('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  for (let n = 0; n <= 4; n++) drawing.append(svg('line', { x1: 0, x2: 100, y1: y(step * n), y2: y(step * n), class: 'rule' }));
  series.forEach((s, k) => {
    if (kind === 'lines') {
      drawing.append(svg('polyline', { points: list.map((p, n) => `${x(n)},${y(s.at(p))}`).join(' '), style: `stroke:${s.tone}` }));
    } else if (kind === 'area') {
      const upper = list.map((p, n) => `${x(n)},${y(base(p, k) + s.at(p))}`);
      const lower = list.map((p, n) => `${x(n)},${y(base(p, k))}`).reverse();
      drawing.append(svg('polygon', { points: [...upper, ...lower].join(' '), style: `fill:${s.tone}` }));
    } else {
      list.forEach((p, n) => {
        const value = s.at(p);
        if (!value) return;
        // A thin gap under a segment that sits on another one.
        const gap = base(p, k) ? 0.8 : 0;
        drawing.append(svg('rect', {
          x: n * slot + slot * 0.15, width: slot * 0.7, y: y(base(p, k) + value),
          height: Math.max(0.6, (value / top) * 100 - gap), style: `fill:${s.tone}`,
        }));
      });
    }
  });
  const strips = list.map((p, n) => el('i', {
    style: `left:${x(n) - wide / 2}%;width:${wide}%`,
    title: `${word === 'week' ? 'Week of ' : ''}${p.label}: ${series.map((s) => `${number(s.at(p))} ${s.label.toLowerCase()}`).join(', ')}`,
  }));
  const marks = [...new Set([0, 0.25, 0.5, 0.75, 1].map((part) => Math.round(part * (list.length - 1))))];
  const keys = el('div', { className: `keys muted${kind === 'lines' ? '' : ' solid'}` },
    ...series.map((s) => el('span', {}, el('i', { style: `background:${s.tone}` }), s.label)));

  return card(heading, about, keys,
    el('div', { className: 'frame', role: 'img', ariaLabel: `${heading} by ${word}, ${list[0].label} to ${list.at(-1).label}` },
      el('div', { className: 'axis muted' }, ...[0, 1, 2, 3, 4].map((n) => el('span', { style: `top:${y(step * n)}%` }, number(step * n)))),
      el('div', { className: 'area' }, drawing, ...strips),
      el('div', { className: 'dates muted' }, ...marks.map((n) => el('span', { style: `left:${x(n)}%` }, list[n].label)))));
}

const keyOf = (date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, '0')).join('-');

// A square a day, a column a week: when it started, the busy spells and the silent ones.
function calendar(days, first) {
  const start = new Date(first);
  start.setHours(12, 0, 0, 0);
  start.setDate(start.getDate() - ((start.getDay() - (WEEKEND.at(-1) + 1) % 7 + 7) % 7));
  // Shades split the days that had any activity into four equal groups.
  const counts = Object.values(days).map((d) => d.changes).sort((a, b) => a - b);
  const limits = [0.25, 0.5, 0.75].map((part) => counts[Math.floor(part * (counts.length - 1))]);
  const level = (n) => (n ? 1 + limits.filter((limit) => n > limit).length : 0);

  const weeks = [];
  const months = [];
  for (const at = new Date(start); at <= Date.now(); at.setDate(at.getDate() + 1)) {
    if (!weeks.length || weeks.at(-1).length === 7) {
      const name = at.toLocaleDateString('en-GB', { month: 'short' });
      months.push({ name, text: months.at(-1)?.name === name ? '' : at.getMonth() ? name : `${name} ${at.getFullYear()}` });
      weeks.push([]);
    }
    const changes = days[keyOf(at)]?.changes ?? 0;
    weeks.at(-1).push(el('i', { className: `l${level(changes)}`, title: `${day(at)}: ${number(changes)} changes` }));
  }
  // The first month may be only a sliver; drop its name if the next one would run into it.
  if (months[1]?.text || months[2]?.text) months[0].text = '';

  const names = [0, 1, 2, 3, 4, 5, 6].map((n) => {
    const at = new Date(start);
    at.setDate(at.getDate() + n);
    return el('span', {}, at.toLocaleDateString('en-GB', { weekday: 'short' }));
  });
  const keys = el('div', { className: 'shades muted' }, 'Fewer', ...[0, 1, 2, 3, 4].map((n) => el('i', { className: `l${n}` })), 'More');
  return card('Activity by day', 'activity', keys,
    el('div', { className: 'calendar', role: 'img', ariaLabel: `Changes a day since ${day(start)}` },
      el('div', { className: 'weekdays muted' }, el('span', {}), ...names),
      el('div', { className: 'weeks' }, ...weeks.map((cells, n) => el('div', {}, el('span', { className: 'muted' }, months[n].text), ...cells)))));
}

const fact = (label, value, detail, tone = '') => el('div', { className: 'card fact-card' },
  el('span', { className: 'muted' }, label), el('b', { className: tone }, value), el('span', { className: 'muted' }, detail));

// Every sprint on the project's boards, newest first; the older ones wait behind "more".
function sprintList(stats) {
  const date = (value) => (value ? day(Date.parse(value)) : '–');
  const listed = [...sprints].reverse();
  const hidden = listed.length - FIRST_SPRINTS;
  const rows = (shown.allSprints ? listed : listed.slice(0, FIRST_SPRINTS)).map((s) => {
    const counted = stats.sprints[s.id];
    return [
      s.name, s.state === 'future' ? 'not started' : s.state, date(s.startDate), date(s.endDate), number(counted?.issues ?? 0),
      counted ? `${counted.finished} (${Math.round((counted.finished / counted.issues) * 100)}%)` : '–',
    ];
  });
  return el('section', { className: 'card sprints' }, el('h2', {}, `Sprints (${number(sprints.length)})`, infoButton('sprints')),
    el('div', { className: 'scroll' }, el('table', {},
      el('thead', {}, el('tr', {}, ...['Sprint', 'State', 'Start', 'End', 'Issues', 'Finished'].map((h) => el('th', {}, h)))),
      el('tbody', {}, ...rows.map((cells) => el('tr', {}, ...cells.map((c) => el('td', {}, c))))))),
    ...(hidden > 0 ? [el('button', {
      type: 'button', className: 'link', textContent: shown.allSprints ? 'Show less' : `${number(hidden)} more`,
      onclick: () => { shown.allSprints = !shown.allSprints; renderProject(); },
    })] : []));
}

export function renderProject() {
  if (!shown) return;
  const { stats, error } = shown;
  const body = $('project-body');
  if (!stats && !error) {
    body.replaceChildren(progressCard(shown.far));
    return;
  }
  if (!stats?.total) {
    body.replaceChildren(el('div', { className: 'card' }, error ?? 'This project has no issues yet.'));
    return;
  }

  // The project began with its first sprint or its first issue, whichever came first.
  const first = Math.min(Date.parse(stats.first), ...sprints.map((s) => Date.parse(s.startDate)).filter(Boolean));
  const dates = Object.keys(stats.days).sort();
  const buckets = periods(Math.min(first, Date.parse(`${dates[0]}T00:00`)));
  for (const date of dates) {
    const found = stats.days[date];
    const at = Date.parse(`${date}T12:00`);
    const p = buckets.list.find((b) => at >= b.from && at < b.to) ?? buckets.list.at(-1);
    p.created += found.created;
    p.bugs += found.bugs;
    p.finished += found.finished;
    p.changes += found.changes;
    for (const person of found.people) p.people.add(person);
  }
  let all = 0;
  let passed = 0;
  for (const p of buckets.list) {
    all += p.created;
    passed += p.finished;
    p.all = all;
    p.passed = passed;
  }

  // Still active? The last four weeks against the busiest four weeks there have been.
  const changesBetween = (from, to) => dates.reduce((sum, date) => {
    const at = Date.parse(`${date}T12:00`);
    return at >= from && at < to ? sum + stats.days[date].changes : sum;
  }, 0);
  const recent = changesBetween(Date.now() - 28 * DAY, Date.now() + DAY);
  const peak = Math.max(...dates.map((date) => changesBetween(Date.parse(`${date}T00:00`), Date.parse(`${date}T00:00`) + 28 * DAY)));
  const share = Math.round((recent / (peak || 1)) * 100);
  const [state, tone] = !recent ? ['Inactive', 'bad'] : share < 25 ? ['Quiet', 'low'] : ['Active', 'good'];
  const busiest = buckets.list.reduce((best, p) => (p.changes > best.changes ? p : best));
  const weeks = Math.max(1, Math.round((Date.now() - first) / (7 * DAY)));

  const when = new Date(shown.fetchedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const age = `History read from Jira ${day(shown.fetchedAt)}, ${when}${shown.refreshing ? ' · reading it again…' : error ? ` · ${error}` : ''}`;
  body.replaceChildren(
    el('div', { className: 'muted age' }, age),
    el('div', { className: 'facts' },
      fact('Right now', state, `${number(recent)} changes in 4 weeks, ${share}% of its busiest`, tone),
      fact('Started', day(first), `${weeks} weeks ago · last change ${day(Date.parse(`${dates.at(-1)}T12:00`))}`),
      fact(`Busiest ${buckets.word}`, busiest.label, `${number(busiest.changes)} changes`),
      fact('Sprints', number(sprints.length), `${sprints.filter((s) => s.state === 'active').length} active`),
      fact('Issues', number(stats.total), `${number(stats.finished)} finished (${Math.round((stats.finished / stats.total) * 100)}%)`)),
    el('div', { className: 'graphs' },
      calendar(stats.days, Math.min(first, Date.parse(`${dates[0]}T12:00`))),
      chart('area', 'Growth', 'growth', buckets, [
        { label: 'Finished', tone: 'var(--s4)', at: (p) => p.passed },
        { label: 'Still open', tone: 'color-mix(in srgb, var(--ink-2) 45%, var(--surface))', at: (p) => p.all - p.passed },
      ]),
      chart('lines', 'Created and finished', 'flow', buckets, [
        { label: 'Created', tone: 'var(--accent)', at: (p) => p.created },
        { label: 'Finished', tone: 'var(--s4)', at: (p) => p.finished },
      ]),
      chart('columns', 'Bugs and tasks opened', 'kinds', buckets, [
        { label: 'Tasks', tone: 'var(--accent)', at: (p) => p.created - p.bugs },
        { label: 'Bugs', tone: 'var(--s0)', at: (p) => p.bugs },
      ]),
      chart('columns', 'People active', 'people', buckets, [{ label: 'People', tone: 'var(--s1)', at: (p) => p.people.size }])),
    sprintList(stats));
  // A long calendar opens at today; if scrolled back, it stays there through redraws.
  const strip = body.querySelector('.weeks');
  strip.scrollLeft = strip.scrollWidth - strip.clientWidth - (shown.back ?? 0);
  const mine = shown;
  strip.onscroll = () => { mine.back = Math.max(0, strip.scrollWidth - strip.clientWidth - strip.scrollLeft); };
}
