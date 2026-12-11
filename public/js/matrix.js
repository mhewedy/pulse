// The assignee by status table, and the members hidden from it.
import { $, el, countBy, notice } from './dom.js';
import { put } from './api.js';
import { stageOf, phaseOf, breaksRule, flagged } from './rules.js';
import { issues, members, tags, hiddenIds, activity, selection, setHiddenIds, select, render } from './state.js';
import { openPerson } from './person.js';
import { openSuggestion } from './suggest.js';
import { draggable, droppable } from './drag.js';
import { infoButton } from './info.js';

let showHidden = false;

// Counted after the total: what each developer has had in this sprint, even if someone else has it now.
const KINDS = [
  { name: 'Tasks', what: 'Tasks (anything but bugs)', has: (i) => i.type !== 'Bug' },
  { name: 'Bugs', what: 'Bugs', has: (i) => i.type === 'Bug' },
];

function byDeveloper(has) {
  const history = new Map(activity.map((a) => [a.key, a]));
  const mine = new Map();
  for (const issue of issues.filter(has)) {
    for (const id of [...(history.get(issue.key)?.handoffs.flat() ?? []), issue.assigneeId]) {
      if (tags[id]?.role !== 'DEV') continue;
      if (!mine.has(id)) mine.set(id, new Set());
      mine.get(id).add(issue.key);
    }
  }
  return mine;
}

function groupedHead(statuses, toneOf) {
  const groups = [];
  for (const status of statuses) {
    const phase = phaseOf(issues.find((i) => i.status === status) ?? { status });
    if (groups.at(-1)?.phase === phase) groups.at(-1).size++;
    else groups.push({ phase, size: 1 });
  }
  const names = { dev: 'Dev', qa: 'QA', done: 'Done' };
  return el('thead', {},
    el('tr', {}, el('th', { rowSpan: 2 }, 'Assignee'),
      ...groups.map((g) => el('th', { colSpan: g.size, className: `phase ${g.phase}` }, names[g.phase])),
      el('th', { rowSpan: 2 }, 'Total'),
      el('th', { colSpan: KINDS.length, className: 'phase assigned' }, 'Assigned', infoButton('assigned'))),
    el('tr', {}, ...statuses.map((s) => el('th', {}, el('span', { className: 'dot', style: `background:${toneOf.get(s)}` }), s)),
      ...KINDS.map((k) => el('th', { className: 'assigned', title: `${k.what} in this sprint that a developer has had, even if someone else has them now` }, k.name))));
}

export function renderMatrix(statuses) {
  const holding = new Set(issues.map((i) => i.assigneeId));
  const idle = members.filter((m) => !holding.has(m.id));
  const people = [...countBy(issues, 'assignee')].sort((a, b) => b[1] - a[1])
    .concat(idle.map((m) => [m.name, 0]));
  const counts = new Map();
  for (const i of issues) {
    const key = `${i.assignee}|${i.status}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const max = Math.max(1, ...counts.values());
  const toneOf = new Map([...statuses.map((status) => ({ status })), ...issues].map((i) => [i.status, `var(--s${stageOf(i)})`]));
  const idOf = new Map([...idle.map((m) => [m.name, m.id]), ...issues.map((i) => [i.assignee, i.assigneeId])]);

  const isHidden = (who) => hiddenIds.has(idOf.get(who));
  renderHidden(people.filter(([who]) => isHidden(who)).map(([who, total]) => ({ id: idOf.get(who), name: who, total })));

  // The tab says how many issues carry a ⚠ in the table, so it shows from the other views too.
  const warnings = issues.filter((i) => !isHidden(i.assignee) && flagged(i)).length;
  $('team-warn').hidden = !warnings;
  $('team-warn').textContent = `⚠${warnings}`;
  $('team-warn').title = `${warnings} issue${warnings === 1 ? '' : 's'} flagged in the table`;

  const miniBar = (who) => {
    const mine = issues.filter((i) => i.assignee === who);
    const parts = [['dev', 'Dev', 'var(--s1)'], ['qa', 'QA', 'var(--s3)'], ['done', 'Done', 'var(--s4)']]
      .map(([phase, label, tone]) => ({ label, tone, n: mine.filter((i) => phaseOf(i) === phase).length }));
    const summary = parts.map((p) => `${p.label} ${p.n}`).join(' · ');
    return el('span', { className: 'mini', title: summary, role: 'img', ariaLabel: summary },
      ...parts.filter((p) => p.n).map((p) => el('i', { style: `flex:${p.n} 1 0;--tone:${p.tone}` })));
  };
  const withBar = (who, ...content) => el('td', { className: 'name' },
    el('div', { className: 'member' }, el('span', { className: 'id' }, ...content, ...hideButton(who)), miniBar(who)));
  const hideButton = (who) => (idOf.get(who)
    ? [el('button', { className: 'hide', ariaLabel: `Hide ${who}`, onclick: () => setHidden(idOf.get(who), true) }, 'Hide')]
    : []);

  const parts = (who) => {
    const at = who.search(/[\u0600-\u06FF]/);
    return at > 0 ? [who.slice(0, at).trim(), who.slice(at)] : [who, ''];
  };
  const avatar = (who, role) => {
    const words = parts(who)[0].split(/\s+/);
    return el('span', { className: `avatar ${(role || '').toLowerCase()}`, ariaHidden: 'true' },
      (words[0][0] + (words.length > 1 ? words.at(-1)[0] : '')).toUpperCase());
  };
  const twoLines = (who) => {
    const [first, second] = parts(who);
    return el('span', { className: 'who' }, el('bdi', {}, first), el('small', {}, el('bdi', {}, second)));
  };

  const nameCell = (who) => {
    const id = idOf.get(who);
    if (!id) return withBar(who, avatar('?'), twoLines(who));
    const tag = tags[id];
    return withBar(who,
      avatar(who, tag?.role),
      el('button', { title: tag?.note || 'Tag this person', onclick: () => openPerson(id, who) }, twoLines(who)),
      ...(tag?.role ? [el('span', { className: `role ${tag.role.toLowerCase()}` }, tag.role)] : []),);
  };

  const why = (who, bad) => {
    if (!idOf.get(who)) return 'nobody has these';
    return bad.some(breaksRule) ? 'not expected for this role' : 'all sub-tasks are done';
  };

  // A person's status cell: its number can be dragged away, and others can be dropped on it.
  const spot = (who, status) => {
    const here = { who, id: idOf.get(who) ?? null, status };
    const n = counts.get(`${who}|${status}`);
    const td = cell(n, who, [status], `${who} · ${status}`, true);
    droppable(td, here);
    if (n) draggable(td.querySelector('button'), here);
    return td;
  };

  const cell = (n, who, list, label, heat) => {
    if (!n) return el('td', { className: 'muted' }, '–');
    const on = selection && selection.label === label ? 'on' : '';
    const bad = heat && issues.filter((i) => i.assignee === who && i.status === list[0] && flagged(i));
    const number = el('button', {
      className: on,
      style: heat ? `background:color-mix(in srgb, ${toneOf.get(list[0])} ${Math.round(8 + 14 * (n / max))}%, transparent)` : '',
      title: bad?.length ? `${label}: ${n} — ${why(who, bad)}` : `${label}: ${n}`,
      onclick: () => select(who, list, label),
    }, String(n));
    if (!bad?.length) return el('td', {}, number);
    return el('td', {}, el('div', { className: 'flagged' }, number, el('button', {
      className: 'warn',
      title: `Fix: ${why(who, bad)}`,
      ariaLabel: `Suggest a fix for ${label}`,
      onclick: () => openSuggestion(who, list[0]),
    }, '⚠')));
  };

  const had = activity && KINDS.map((k) => byDeveloper(k.has));
  const countCell = (keys, label) => {
    // The history arrives after the issues.
    if (!had) return el('td', { className: 'assigned muted' }, '…');
    if (!keys?.size) return el('td', { className: 'assigned muted' }, '–');
    return el('td', { className: 'assigned' }, el('button', {
      className: selection?.label === label ? 'on' : '',
      title: `${label}: ${keys.size}`,
      onclick: () => select(null, null, label, (i) => keys.has(i.key)),
    }, String(keys.size)));
  };

  $('matrix').replaceChildren(
    el('colgroup', {}, el('col', { className: 'names' }), ...statuses.map(() => el('col')), el('col', { className: 'totals' }), ...KINDS.map(() => el('col', { className: 'totals' }))),
    groupedHead(statuses, toneOf),
    el('tbody', {}, ...people.filter(([who]) => !isHidden(who)).map(([who, total]) => el('tr', {},
      nameCell(who),
      ...statuses.map((s) => spot(who, s)),
      cell(total, who, null, `${who} · all statuses`),
      ...KINDS.map((k, n) => countCell(had?.[n].get(idOf.get(who)), `${who} · ${k.name.toLowerCase()}`))))),
    el('tfoot', {}, el('tr', {},
      el('td', { className: 'name' }, 'Total'),
      ...statuses.map((s) => cell(issues.filter((i) => i.status === s).length, null, [s], s)),
      cell(issues.length, null, null, 'All issues'),
      // Something two developers had counts once here.
      ...KINDS.map((k, n) => countCell(had && new Set([...had[n].values()].flatMap((keys) => [...keys])), `All developers · ${k.name.toLowerCase()}`)))),
  );
}

// Lists hidden members behind one button. The totals row still counts their issues.
function renderHidden(list) {
  $('hidden-people').hidden = !list.length;
  const issuesHeld = list.reduce((sum, p) => sum + p.total, 0);
  const toggle = el('button', { className: 'plain', ariaExpanded: String(showHidden), onclick: () => { showHidden = !showHidden; render(); } },
    `Hidden (${list.length})${issuesHeld ? ` · ${issuesHeld} issues` : ''}`);
  $('hidden-people').replaceChildren(toggle, ...(showHidden ? [
    ...list.map((p) => el('button', { className: 'plain', title: 'Show again', onclick: () => setHidden(p.id, false) },
      el('bdi', {}, p.name), ' ↩')),
    el('button', { className: 'plain', onclick: async () => { for (const p of list) await setHidden(p.id, false); } }, 'Show all'),
  ] : []));
}

async function setHidden(id, hidden) {
  const project = $('project').value;
  try {
    const body = await put(`/api/project/${project}/hidden/${encodeURIComponent(id)}`, { hidden });
    if (project !== $('project').value) return;
    setHiddenIds(new Set(body.data));
    render();
  } catch (e) {
    notice(`Not saved. ${e.message}`);
  }
}
