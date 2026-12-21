// The ⚠ popup: fix an issue by reassigning it or moving its status.
import { $, el, shortName, avatar, focusWhenReady } from './dom.js';
import { get, movesFor } from './api.js';
import { ORDER, FORBIDDEN, breaksRule, behindSubtasks, flagged } from './rules.js';
import { issues, members, tags, saving } from './state.js';
import { queue } from './pending.js';

// Tagged people with a role, with how many unfinished issues each holds in this sprint.
function candidates(role) {
  return Object.entries(tags).filter(([, tag]) => tag.role === role).map(([id, tag]) => {
    const mine = issues.filter((i) => i.assigneeId === id);
    return {
      id,
      key: mine[0]?.assigneeKey ?? tag.jiraKey,
      name: mine[0]?.assignee ?? members.find((m) => m.id === id)?.name ?? (tag.name || id),
      load: mine.filter((i) => i.category !== 'done').length,
    };
  });
}

// Whoever with the right role held the issue most recently, else who opened it, else who has the least.
function suggestPeople(list, people, history) {
  const found = new Map();
  for (const issue of list) {
    for (const past of history[issue.key]?.people ?? []) {
      const person = people.find((p) => p.key === past.key || p.id === past.key || p.name === past.name);
      if (!person) continue;
      person.load++;
      found.set(issue.key, { person, reason: past.opened ? 'opened it' : 'had it before' });
      break;
    }
  }
  for (const issue of list.filter((i) => !found.has(i.key))) {
    const person = people.reduce((best, p) => (p.load < best.load ? p : best));
    found.set(issue.key, { person, reason: `least loaded (${person.load})` });
    person.load++;
  }
  return found;
}

// Where an issue should most likely move to, out of what Jira allows.
function suggestStatus(issue, moves, past) {
  const role = tags[issue.assigneeId]?.role;
  let wanted;
  if (behindSubtasks(issue)) {
    // Forward from where it is.
    wanted = ['Code Review', 'Deployment', 'Testing', 'Awaiting Release']
      .filter((s) => ORDER.indexOf(s) > ORDER.indexOf(issue.status));
  } else {
    // Back to a status it came from that suits the holder, else the usual one for their role.
    const usual = { DEV: ['Development', 'Code Review', 'In Progress', 'Open'], QA: ['Testing', 'Deployment'] }[role] ?? [];
    wanted = [...(past?.statuses ?? []), ...usual].filter((s) => !FORBIDDEN[role]?.includes(s));
  }
  const direct = moves.filter((m) => !m.needsFields);
  return wanted.map((s) => direct.find((m) => m.to === s)).find(Boolean) ?? direct[0] ?? moves[0];
}

// The target status, with Jira's name for the move when two lead to the same place.
function moveLabel(move, moves) {
  const twin = moves.some((m) => m !== move && m.to === move.to);
  return `${move.to}${twin ? ` · ${move.name}` : ''}${move.needsFields ? ' (in Jira)' : ''}`;
}

// A holder who was given the issue after its status last changed was probably meant to have it,
// which makes the status the thing that is out of date.
function suggestAction(issue, past) {
  if (behindSubtasks(issue)) return { action: 'move', reason: 'all sub-tasks are done' };
  if (issue.assigneeId && past?.statusAt && past.assignedAt > past.statusAt) {
    return { action: 'move', reason: 'given to them after the last status change' };
  }
  return { action: 'assign' };
}

let suggestion = 0;

export async function openSuggestion(who, status) {
  const request = ++suggestion;
  const list = issues.filter((i) => i.assignee === who && i.status === status && flagged(i) && !saving(i));
  if (!list.length) return;
  const unassigned = !list[0].assigneeId;
  const role = tags[list[0].assigneeId]?.role;
  const needed = unassigned || role === 'QA' ? 'DEV' : role === 'DEV' ? 'QA' : null;
  $('suggest-who').replaceChildren(avatar(unassigned ? '?' : who, role));
  $('suggest-title').textContent = unassigned
    ? `${list.length} unassigned in ${status}`
    : `${shortName(who)} has ${list.length} in ${status}`;
  const holders = { DEV: 'Developers', QA: 'Testers' }[role];
  $('suggest-why').textContent = unassigned ? 'Nobody has these'
    : list.some(breaksRule) ? `${holders} don’t usually hold these` : 'All their sub-tasks are done';
  $('suggest-list').replaceChildren();
  $('suggest-go').hidden = true;
  $('suggest-status').textContent = 'Reading issue history and allowed moves…';
  $('suggest').showModal();
  $('suggest').tabIndex = -1;
  $('suggest').focus();

  const history = {};
  const problems = [];
  try {
    for (let n = 0; n < list.length; n += 100) {
      const keys = list.slice(n, n + 100).map((i) => i.key).join(',');
      Object.assign(history, (await get(`/api/history/${keys}`)).data);
    }
  } catch (e) {
    problems.push(`History unavailable. ${e.message}`);
  }
  let moves = {};
  try {
    moves = await movesFor(list, status);
  } catch (e) {
    problems.push(`Status moves unavailable. ${e.message}`);
  }
  if (request !== suggestion) return;

  const people = needed ? candidates(needed) : [];
  if (needed && !people.length) problems.push(`No one is tagged ${needed} yet, so reassigning is not offered.`);
  const suggested = people.length ? suggestPeople(list.filter(breaksRule), people, history) : new Map();
  $('suggest-status').textContent = problems.join(' ');
  const rows = list.map((issue) => row(issue, suggested.get(issue.key), people, moves[issue.key] ?? [], history[issue.key]));
  $('suggest-list').replaceChildren(...rows.map((r) => r.line));

  const ticked = () => rows.filter((r) => r.box.checked && !r.box.disabled);
  const ready = () => { $('suggest-go').disabled = !ticked().length; };
  $('suggest-list').onchange = ready;
  $('suggest-go').hidden = !rows.some((r) => !r.box.disabled);
  $('suggest-go').onclick = () => save(ticked().map((r) => r.change()));
  ready();
  focusWhenReady($('suggest'), $('suggest-go'));
}

// Hands the ticked changes to the queue and closes; the Pending tab follows them from there.
async function save(changes) {
  $('suggest-go').disabled = true;
  try {
    // The server takes 50 at a time.
    for (let n = 0; n < changes.length; n += 50) await queue(changes.slice(n, n + 50));
    $('suggest').close();
  } catch (e) {
    $('suggest-go').disabled = false;
    $('suggest-status').textContent = `Not saved. ${e.message}`;
  }
}

function row(issue, assignee, people, moves, past) {
  const allowed = [
    ...(assignee ? [['assign', 'Reassign']] : []),
    ...(moves.length ? [['move', 'Move status']] : []),
  ];
  const preferred = suggestAction(issue, past);
  const start = allowed.some(([a]) => a === preferred.action) ? preferred.action : allowed[0]?.[0];
  const target = moves.length ? suggestStatus(issue, moves, past) : null;

  const choice = el('select', { ariaLabel: `New value for ${issue.key}` });
  const why = el('span', { className: 'muted' });
  // Ticked to start with, wherever something can be done from here.
  const box = el('input', { type: 'checkbox', checked: Boolean(start), ariaLabel: `Save ${issue.key}` });
  let action = start;
  let suggestedValue = '';
  let reason = '';

  const show = () => {
    const assigning = action === 'assign';
    suggestedValue = assigning ? assignee.person.id : target.id;
    reason = assigning ? assignee.reason : (preferred.action === 'move' ? preferred.reason : 'likeliest status');
    if (!assigning && behindSubtasks(issue) && ORDER.indexOf(target.to) < ORDER.indexOf(issue.status)) {
      reason = 'all sub-tasks are done, but Jira offers no step forward';
    }
    choice.replaceChildren(...(assigning
      ? people.map((p) => el('option', { value: p.id, selected: p.id === suggestedValue }, p.name))
      : moves.map((m) => el('option', { value: m.id, selected: m.id === suggestedValue }, moveLabel(m, moves)))));
    update();
  };
  const update = () => {
    const inJira = action === 'move' && moves.find((m) => m.id === choice.value)?.needsFields;
    box.disabled = Boolean(inJira);
    why.replaceChildren(inJira
      ? el('a', { href: issue.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open in Jira')
      : action === start && choice.value === suggestedValue ? reason : 'your choice');
  };
  const actions = allowed.map(([value, label]) => {
    const radio = el('input', { type: 'radio', name: `do-${issue.key}`, checked: value === action });
    radio.onchange = () => { action = value; show(); };
    return el('label', {}, radio, label);
  });
  choice.onchange = update;
  if (action) show();
  else {
    why.textContent = 'nothing can be done from here';
    box.disabled = true;
  }

  // What the queue is told when this row is ticked and saved.
  const change = () => {
    const from = { who: issue.assignee, id: issue.assigneeId ?? null, status: issue.status };
    const person = action === 'assign' && people.find((p) => p.id === choice.value);
    const to = person
      ? { who: person.name, id: person.id, status: issue.status, key: person.key }
      : { ...from, status: moves.find((m) => m.id === choice.value).to };
    return { key: issue.key, summary: issue.summary, url: issue.url, from, to, move: person ? null : { id: choice.value } };
  };

  const line = el('div', { className: 'item' },
    box,
    el('div', {},
      el('div', {}, el('a', { href: issue.url, target: '_blank', rel: 'noopener noreferrer' }, issue.key), ' ',
        el('span', { dir: 'auto' }, issue.summary)),
      el('div', { className: 'how' },
        ...(action ? [el('span', { className: 'seg' }, ...actions), choice] : []),
        why)));
  return { line, box, change };
}

$('suggest-close').onclick = () => $('suggest').close();
