// Dragging a number in the table to another cell: pick the issues, then move and reassign them.
// A drop changes nothing by itself; only the button in the box that opens does.
import { $, el, shortName } from './dom.js';
import { get, put } from './api.js';
import { FORBIDDEN } from './rules.js';
import { issues, tags, render } from './state.js';

// Jira accepts about 6 requests a minute and a move takes two, so one drop is kept small.
const MOST = 10;

let held = null; // the cell being dragged: { who, id, status }

export function draggable(button, from) {
  button.draggable = true;
  button.ondragstart = (event) => {
    held = from;
    event.dataTransfer.setData('text/plain', ''); // Firefox starts no drag without data
    event.dataTransfer.effectAllowed = 'move';
  };
  button.ondragend = () => { held = null; };
}

// Another status, or another person who can be assigned to.
const takes = (to) => held && (held.who !== to.who ? Boolean(to.id) : held.status !== to.status);

export function droppable(cell, to) {
  cell.ondragover = (event) => {
    if (!takes(to)) return;
    event.preventDefault();
    cell.classList.add('over');
  };
  cell.ondragleave = (event) => { if (!cell.contains(event.relatedTarget)) cell.classList.remove('over'); };
  cell.ondrop = (event) => {
    cell.classList.remove('over');
    if (!takes(to)) return;
    event.preventDefault();
    openDrop(held, to);
    held = null;
  };
}

let opened = 0;
let running = false;
let stop = false;

async function openDrop(from, to) {
  if (running) return;
  const request = ++opened;
  const moving = from.status !== to.status;
  const assigning = from.who !== to.who;
  const list = issues.filter((i) => i.assignee === from.who && i.status === from.status);
  const role = tags[to.id]?.role;
  const verb = moving && assigning ? 'Move and reassign' : moving ? 'Move' : 'Reassign';

  $('drop-title').textContent = `${verb}: ${list.length} issue${list.length === 1 ? '' : 's'} in the cell`;
  $('drop-change').textContent = [
    moving ? `Status: ${from.status} → ${to.status}` : `Status: ${from.status}`,
    assigning ? `Person: ${shortName(from.who)} → ${shortName(to.who)}` : `Person: ${shortName(from.who)}`,
  ].join(' · ');
  $('drop-list').replaceChildren();
  $('drop-go').hidden = true;
  $('drop-close').textContent = 'Cancel';
  $('drop').showModal();

  // The server only assigns to people you have tagged.
  if (assigning && !role) {
    $('drop-status').textContent = `Tag ${shortName(to.who)} as DEV or QA first: click their name in the table.`;
    return;
  }

  const movesByType = new Map();
  if (moving) {
    $('drop-status').textContent = 'Reading the moves Jira allows…';
    try {
      for (const { type, key } of list) {
        if (movesByType.has(type)) continue;
        const query = new URLSearchParams({ type, status: from.status });
        movesByType.set(type, (await get(`/api/issue/${key}/moves?${query}`)).data);
      }
    } catch (e) {
      if (request === opened) $('drop-status').textContent = `Status moves unavailable. ${e.message}`;
      return;
    }
  }
  if (request !== opened || !$('drop').open) return;

  let free = MOST;
  const rows = list.map((issue) => {
    const leading = moving ? movesByType.get(issue.type).filter((m) => m.to === to.status) : [];
    const direct = leading.filter((m) => !m.needsFields);
    const blocked = !moving || direct.length ? ''
      : leading.length ? 'needs more details: move it in Jira' : `Jira doesn't allow this move`;
    const box = el('input', { type: 'checkbox', disabled: Boolean(blocked), checked: !blocked && free > 0, ariaLabel: issue.key });
    if (box.checked) free--;
    // Jira sometimes offers two moves to the same status, which differ by name.
    const how = direct.length > 1
      ? el('select', { ariaLabel: `Which move for ${issue.key}` }, ...direct.map((m) => el('option', { value: m.id }, m.name)))
      : null;
    const note = el('td', { className: 'muted' }, ...(how ? [how] : [blocked]));
    return { issue, box, note, blocked, moveId: () => how?.value ?? direct[0]?.id };
  });

  const chosen = () => rows.filter((r) => r.box.checked);
  const update = () => {
    const count = chosen().length;
    for (const r of rows) r.box.disabled = Boolean(r.blocked) || (!r.box.checked && count >= MOST);
    $('drop-go').textContent = `${verb} ${count}`;
    $('drop-go').disabled = !count;
  };
  for (const r of rows) r.box.onchange = update;

  const movable = rows.filter((r) => !r.blocked).length;
  $('drop-status').textContent = [
    FORBIDDEN[role]?.includes(to.status) ? `Note: a ${role} is not expected to hold ${to.status}.` : '',
    movable ? `Changes are made in Jira under your name. Up to ${MOST} at a time; a large batch takes a couple of minutes.`
      : 'None of these can be changed from here.',
  ].filter(Boolean).join(' ');
  $('drop-list').replaceChildren(el('tbody', {}, ...rows.map((r) => el('tr', {},
    el('td', {}, r.box),
    el('td', {}, el('a', { href: r.issue.url, target: '_blank', rel: 'noopener noreferrer' }, r.issue.key)),
    el('td', { dir: 'auto' }, r.issue.summary),
    r.note))));
  $('drop-go').hidden = !movable;
  update();
  $('drop-go').onclick = () => run(chosen(), rows, { from, to, moving, assigning });
}

async function run(chosen, rows, { from, to, moving, assigning }) {
  running = true;
  stop = false;
  $('drop-go').disabled = true;
  $('drop-close').textContent = 'Stop';
  for (const r of rows) r.box.disabled = true;
  const moveIds = new Map(chosen.map((r) => [r, r.moveId()]));
  for (const r of chosen) r.note.replaceChildren('waiting');

  for (const r of chosen) {
    if (stop) {
      r.note.textContent = 'not changed';
      continue;
    }
    r.note.textContent = 'working…';
    const current = () => issues.find((i) => i.key === r.issue.key) ?? {};
    let moved = false;
    try {
      // The status goes first, so an issue is not handed over if it cannot be moved.
      if (moving) {
        await put(`/api/issue/${r.issue.key}/status`, { from: from.status, id: moveIds.get(r) });
        moved = true;
        Object.assign(current(), { status: to.status });
      }
      if (assigning) {
        await put(`/api/issue/${r.issue.key}/assignee`, { username: to.id });
        Object.assign(current(), { assignee: to.who, assigneeId: to.id });
      }
      r.note.textContent = 'done ✓';
    } catch (e) {
      r.note.textContent = moved ? `Moved, but not reassigned: ${e.message}` : e.message;
    }
    render();
  }
  running = false;
  $('drop-go').hidden = true;
  $('drop-close').textContent = 'Close';
}

$('drop-close').onclick = () => {
  if (!running) return $('drop').close();
  stop = true;
  $('drop-close').textContent = 'Stopping…';
};
// Escape must not hide a batch that is still running; if the box closes anyway, the batch stops.
$('drop').oncancel = (event) => { if (running) event.preventDefault(); };
$('drop').onclose = () => { stop = true; };
