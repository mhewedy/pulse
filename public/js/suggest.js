// The ⚠ popup: fix an issue by reassigning it or moving its status.
import { $, el } from './dom.js';
import { get, put, movesFor } from './api.js';
import { ORDER, FORBIDDEN, breaksRule, behindSubtasks, flagged } from './rules.js';
import { issues, members, tags, render } from './state.js';
import { openDrop } from './drag.js';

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
  const list = issues.filter((i) => i.assignee === who && i.status === status && flagged(i));
  if (!list.length) return;
  const unassigned = !list[0].assigneeId;
  const role = tags[list[0].assigneeId]?.role;
  const needed = unassigned || role === 'QA' ? 'DEV' : role === 'DEV' ? 'QA' : null;
  $('suggest-title').textContent = unassigned
    ? `${list.length} unassigned in ${status}`
    : `${list.length} in ${status} with ${who}${role ? ` (${role})` : ''}`;
  $('suggest-list').replaceChildren();
  $('suggest-status').textContent = 'Reading issue history and allowed moves…';
  $('suggest').showModal();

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
  $('suggest-status').textContent = [...problems, 'Nothing changes until you press the button. Each press changes that one issue in Jira.'].join(' ');
  $('suggest-list').replaceChildren(
    el('thead', {}, el('tr', {}, ...['Issue', 'Summary', 'Do', 'To', 'Why', ''].map((h) => el('th', {}, h)))),
    el('tbody', {}, ...list.map((issue) => row(issue, suggested.get(issue.key), people, moves[issue.key] ?? [], history[issue.key]))));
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
  const why = el('td', { className: 'muted' });
  const act = el('td', {});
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
    why.textContent = action === start && choice.value === suggestedValue ? reason : 'your choice';
    const inJira = action === 'move' && moves.find((m) => m.id === choice.value)?.needsFields;
    act.replaceChildren(inJira
      ? el('a', { href: issue.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open in Jira')
      : applyButton(issue, action, choice, people, moves, controls));
  };
  const controls = [choice];
  const actions = allowed.map(([value, label]) => {
    const radio = el('input', { type: 'radio', name: `do-${issue.key}`, checked: value === action });
    radio.onchange = () => { action = value; show(); };
    controls.push(radio);
    return el('label', {}, radio, label);
  });
  choice.onchange = update;
  if (action) show();
  else why.textContent = 'nothing can be done from here';

  return el('tr', {},
    el('td', {}, el('a', { href: issue.url, target: '_blank', rel: 'noopener noreferrer', style: 'white-space:nowrap' }, issue.key)),
    el('td', { dir: 'auto' }, issue.summary),
    el('td', {}, ...actions),
    el('td', {}, ...(action ? [choice] : [])),
    why,
    act);
}

function applyButton(issue, action, choice, people, moves, controls) {
  const verb = action === 'assign' ? 'Assign' : 'Move';
  const button = el('button', { type: 'button', className: 'plain primary' }, verb);
  const failed = el('div', { role: 'alert', style: 'color:var(--s0)' });
  const lock = (locked) => { for (const control of [button, ...controls]) control.disabled = locked; };
  button.onclick = async () => {
    const value = choice.value;
    lock(true);
    button.textContent = action === 'assign' ? 'Assigning…' : 'Moving…';
    failed.textContent = '';
    try {
      // Show the change right away; the next refresh confirms it from Jira.
      const current = () => issues.find((i) => i.key === issue.key);
      if (action === 'assign') {
        const person = people.find((p) => p.id === value);
        await put(`/api/issue/${issue.key}/assignee`, { username: person.id });
        Object.assign(current() ?? {}, { assignee: person.name, assigneeId: person.id, assigneeKey: person.key });
      } else {
        await put(`/api/issue/${issue.key}/status`, { from: issue.status, id: value });
        Object.assign(current() ?? {}, { status: moves.find((m) => m.id === value).to });
      }
      button.className = 'plain done';
      button.textContent = action === 'assign' ? 'Assigned ✓' : 'Moved ✓';
      render();
    } catch (e) {
      lock(false);
      button.textContent = verb;
      failed.textContent = e.message;
      // Jira wants something filled in: the move box asks for it.
      if (action === 'move' && e.ask?.length) {
        $('suggest').close();
        const from = { who: issue.assignee, id: issue.assigneeId ?? null, status: issue.status };
        openDrop({ ...from, keys: [issue.key] }, { ...from, status: moves.find((m) => m.id === value).to }, e);
      }
    }
  };
  return el('span', {}, button, failed);
}

$('suggest-close').onclick = () => $('suggest').close();
