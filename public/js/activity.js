// What is built from change history: the average time in each stage, work that has stopped moving,
// and work that came back from QA.
import { $, el, dot, shortName } from './dom.js';
import { STUCK_AFTER, TIMED, stageOf, phaseOf, workDaysSince, workTime, bounces } from './rules.js';
import { issues, activity, tags, hiddenIds, render } from './state.js';
import { renderTrend } from './trend.js';
import { infoButton } from './info.js';

const SHOWN = 5;
const expanded = new Set(); // cards showing their whole list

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
export function stageTimes() {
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
  return stages;
}

export function renderActivity() {
  $('activity').hidden = !activity;
  $('charts').hidden = !activity;
  if (!activity) return;
  renderTrend();
  const history = new Map(activity.map((a) => [a.key, a]));

  // An issue whose status differs from its history has just moved, so it is not stuck.
  const stuck = issues
    .filter((i) => phaseOf(i) !== 'done' && history.get(i.key)?.status === i.status)
    .map((i) => ({ issue: i, days: workDaysSince(history.get(i.key).since) }))
    .filter((s) => s.days > STUCK_AFTER)
    .sort((a, b) => b.days - a.days);
  $('stuck').replaceChildren(
    el('div', { className: 'head' },
      el('h2', {}, `Needs attention · ${stuck.length}`, infoButton('stuck')),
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
      el('h2', {}, `Back with development · ${back.length}`, infoButton('back')),
      el('span', { className: 'muted' }, 'times returned from QA')),
    ...list('back', back.map(({ issue, status, team }) => row(issue,
      el('div', { className: 'counts' }, count(status, 'status'), count(team, 'team')),
      details(issue))), 'Nothing is back with development.'));
  renderWorkload();
}

// Who holds what: open work in Dev and QA, and what is done, one row for each person. Whoever is
// hidden on the Board is left out, and issues with nobody on them come first.
function renderWorkload() {
  const mine = new Map();
  for (const issue of issues) {
    if (issue.assigneeId && hiddenIds.has(issue.assigneeId)) continue;
    const who = issue.assigneeId ? issue.assignee : null;
    const row = mine.get(who) ?? { who, dev: 0, qa: 0, done: 0 };
    row[phaseOf(issue)]++;
    mine.set(who, row);
  }
  const rows = [...mine.values()].sort((a, b) => (a.who === null ? -1 : b.who === null ? 1 : b.dev + b.qa - (a.dev + a.qa) || b.done - a.done));
  const most = Math.max(1, ...rows.map((r) => r.dev + r.qa + r.done));
  const part = (n, tone) => el('i', { style: `width:${(n / most) * 100}%;background:var(--${tone})` });
  $('workload').replaceChildren(
    el('div', { className: 'head' }, el('h2', {}, 'Workload by person', infoButton('workload'))),
    el('div', { className: 'keys muted' },
      el('span', {}, el('i', { style: 'background:var(--s1);height:10px;border-radius:2px' }), 'Dev'),
      el('span', {}, el('i', { style: 'background:var(--s3);height:10px;border-radius:2px' }), 'QA'),
      el('span', {}, el('i', { style: 'background:var(--s4);height:10px;border-radius:2px' }), 'Done')),
    ...(rows.length ? rows.map(({ who, dev, qa, done }) => el('div', { className: who === null ? 'person none' : 'person' },
      el('div', { className: 'name' }, el('bdi', {}, who === null ? 'Unassigned' : shortName(who)),
        who === null ? el('small', {}, '⚠ nobody owns these') : ''),
      el('div', { className: 'load', title: `Dev ${dev} · QA ${qa} · Done ${done}` }, part(dev, 's1'), part(qa, 's3'), part(done, 's4')),
      el('div', { className: 'figures muted' }, el('b', {}, String(dev + qa)), ` open · ${done} done`)))
      : [el('p', { className: 'muted' }, 'This sprint has no issues.')]));
}
