// Cards built from change history: time in each stage, work that has stopped moving,
// and work that came back from QA.
import { $, el, dot } from './dom.js';
import { STUCK_AFTER, TIMED, stageOf, phaseOf, workDaysSince, workTime, bounces } from './rules.js';
import { issues, activity, tags, render } from './state.js';
import { renderTrend } from './trend.js';

const SHOWN = 5;
const expanded = new Set(); // cards showing their whole list

// Jira names carry the Arabic form after the English one; one is enough here.
const shortName = (name) => name.split(/\s*[\u0600-\u06FF]/)[0].trim() || name;

function row(issue, lead, detail) {
  return el('li', {},
    lead,
    el('div', {},
      el('div', { className: 'line', title: issue.summary },
        el('a', { href: issue.url, target: '_blank', rel: 'noopener noreferrer' }, issue.key),
        ' ',
        // Leading [tags] take the room the title needs; the full text is in the tooltip.
        el('bdi', {}, issue.summary.replace(/^(\s*\[[^\]]*\])+\s*/, '') || issue.summary)),
      el('div', { className: 'line sub' }, ...detail)));
}

function list(card, items, empty) {
  if (!items.length) return [el('p', { className: 'muted' }, empty)];
  const all = expanded.has(card);
  const rows = el('ul', {}, ...(all ? items : items.slice(0, SHOWN)));
  if (items.length <= SHOWN) return [rows];
  return [rows, el('button', {
    className: 'more',
    ariaExpanded: String(all),
    onclick: () => { if (!expanded.delete(card)) expanded.add(card); render(); },
  }, all ? 'Show less' : `Show ${items.length - SHOWN} more`)];
}

const details = (issue) => [dot(stageOf(issue)), `${issue.status} · ${shortName(issue.assignee)} · ${issue.priority}`];

// For each stage: the average working days an issue has spent in it (all its visits together),
// and how long the issues in it now have been there.
function renderStages() {
  const stages = TIMED.map((stage) => ({ ...stage, spent: [], now: [] }));
  const stageFor = (status) => stages.find((s) => s.statuses.includes(status));
  const now = Date.now();
  for (const { created, status, moves } of activity) {
    const mine = new Map();
    let current = moves[0]?.[0] ?? status;
    let at = created;
    for (const [, to, time] of [...moves, [null, null, now]]) {
      const stage = stageFor(current);
      if (stage) {
        const days = workTime(at, time);
        mine.set(stage, (mine.get(stage) ?? 0) + days);
        if (to === null) stage.now.push(days);
      }
      current = to;
      at = time;
    }
    for (const [stage, days] of mine) stage.spent.push(days);
  }

  for (const stage of stages) {
    stage.average = stage.spent.length ? stage.spent.reduce((a, b) => a + b, 0) / stage.spent.length : 0;
    stage.now.sort((a, b) => a - b);
  }
  const longest = Math.max(...stages.map((s) => s.average)) || 1;
  $('stages').replaceChildren(
    el('h2', {}, 'Time in each stage'),
    el('div', { className: 'stage muted' }, el('span', {}), el('span', {}, 'Avg. days'), el('span', {}), el('span', {}, 'Now · wait')),
    ...stages.map((s) => el('div', { className: 'stage' },
      el('span', {}, s.name),
      el('span', {}, el('i', { style: `width:${(s.average / longest) * 100}%;background:${s.tone}` })),
      el('b', {}, s.average.toFixed(1)),
      // The middle value, so one very old issue does not set the figure.
      s.now.length
        ? el('span', { className: 'muted', title: `${s.now.length} there now, waiting ${s.now[s.now.length >> 1].toFixed(1)} work days` },
          `${s.now.length} · ${s.now[s.now.length >> 1].toFixed(1)}d`)
        : el('span', { className: 'muted' }, 'none'))));
}

export function renderActivity() {
  $('activity').hidden = !activity;
  if (!activity) return;
  renderTrend();
  renderStages();
  const history = new Map(activity.map((a) => [a.key, a]));

  // An issue whose status differs from its history has just moved, so it is not stuck.
  const stuck = issues
    .filter((i) => phaseOf(i) !== 'done' && history.get(i.key)?.status === i.status)
    .map((i) => ({ issue: i, days: workDaysSince(history.get(i.key).since) }))
    .filter((s) => s.days > STUCK_AFTER)
    .sort((a, b) => b.days - a.days);
  $('stuck').replaceChildren(
    el('div', { className: 'head' },
      el('h2', {}, `Needs attention · ${stuck.length}`),
      el('span', { className: 'muted' }, `over ${STUCK_AFTER} work days`)),
    ...list('stuck', stuck.map(({ issue, days }) => row(issue,
      el('div', { className: days >= STUCK_AFTER * 2 ? 'age old' : 'age' }, el('b', {}, String(days)), el('small', {}, 'days')),
      details(issue))), 'Nothing is stuck.'));

  // Unfinished, now with Dev (by status or by assignee), and it has come back at least once.
  const back = issues
    .filter((i) => phaseOf(i) !== 'done' && (phaseOf(i) === 'dev' || tags[i.assigneeId]?.role === 'DEV') && history.has(i.key))
    .map((i) => ({ issue: i, ...bounces(history.get(i.key)) }))
    .filter((b) => b.status + b.team > 0)
    .sort((a, b) => b.status + b.team - (a.status + a.team));
  const count = (n, label) => el('div', { className: 'age' }, el('b', { className: n ? '' : 'none' }, String(n)), el('small', {}, label));
  $('back').replaceChildren(
    el('div', { className: 'head' },
      el('h2', {}, `Back with development · ${back.length}`),
      el('span', { className: 'muted' }, 'times returned from QA')),
    ...list('back', back.map(({ issue, status, team }) => row(issue,
      el('div', { className: 'counts' }, count(status, 'status'), count(team, 'team')),
      details(issue))), 'Nothing is back with development.'));
}
