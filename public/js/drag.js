// Dragging a number in the table, or a card on the board: pick the issues, then move and reassign them.
// A drop changes nothing by itself; only the button in the box that opens does.
import { $, el, dot, shortName } from './dom.js';
import { put, movesFor } from './api.js';
import { FORBIDDEN, stageOf } from './rules.js';
import { issues, tags, render } from './state.js';

// Jira accepts about 6 requests a minute and a move takes two, so one drop is kept small.
const MOST = 10;

let held = null; // what is being dragged: { who, id, status }, plus keys when it is a card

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

// "to" may depend on what is dragged, so it can be a function of it.
export function droppable(cell, to) {
  const target = () => (typeof to === 'function' ? held && to(held) : to);
  cell.ondragover = (event) => {
    if (!held || !takes(target())) return;
    event.preventDefault();
    cell.classList.add('over');
  };
  cell.ondragleave = (event) => { if (!cell.contains(event.relatedTarget)) cell.classList.remove('over'); };
  cell.ondrop = (event) => {
    cell.classList.remove('over');
    if (!held || !takes(target())) return;
    event.preventDefault();
    openDrop(held, target());
    held = null;
  };
}

let opened = 0;
let running = false;
let stop = false;

export async function openDrop(from, to) {
  if (running) return;
  const request = ++opened;
  const moving = from.status !== to.status;
  const assigning = from.who !== to.who;
  const list = issues.filter((i) => (from.keys ? from.keys.includes(i.key) : i.assignee === from.who && i.status === from.status));
  const role = tags[to.id]?.role;
  const verb = moving && assigning ? 'Move and reassign' : moving ? 'Move' : 'Reassign';

  $('drop-title').textContent = from.keys ? `${verb}: ${from.keys.join(', ')}` : `${verb}: ${list.length} issue${list.length === 1 ? '' : 's'} in the cell`;
  // What changes, as "was → becomes"; what stays is shown once.
  const change = (label, was, becomes) => el('span', { className: 'change' },
    el('span', { className: 'muted' }, label), was, ...(becomes ? [el('span', { className: 'muted' }, '→'), becomes] : []));
  const chip = (...content) => el('span', { className: 'chip' }, ...content);
  const status = (name) => chip(dot(stageOf({ status: name })), name);
  $('drop-change').replaceChildren(
    change('Status', status(from.status), moving && status(to.status)),
    change('Person', chip(shortName(from.who)), assigning && chip(shortName(to.who))));
  $('drop-warn').hidden = true;
  $('drop-list').replaceChildren();
  $('drop-resolution-label').hidden = true;
  $('drop-version-label').hidden = true;
  $('drop-go').hidden = true;
  $('drop-close').textContent = 'Cancel';
  $('drop').showModal();

  // The server only assigns to people you have tagged.
  if (assigning && !role) {
    $('drop-status').textContent = `Tag ${shortName(to.who)} as DEV or QA first: click their name in the Overview table.`;
    return;
  }

  let moves = {};
  if (moving) {
    $('drop-status').textContent = 'Reading the moves Jira allows…';
    try {
      moves = await movesFor(list, from.status);
    } catch (e) {
      if (request === opened) $('drop-status').textContent = `Status moves unavailable. ${e.message}`;
      return;
    }
  }
  if (request !== opened || !$('drop').open) return;

  let free = MOST;
  const rows = list.map((issue) => {
    const leading = moving ? (moves[issue.key] ?? []).filter((m) => m.to === to.status) : [];
    // Moves needing nothing come first; failing that, those that only need a resolution picked.
    const plain = leading.filter((m) => !m.needsFields);
    const usable = plain.length ? plain : leading.filter((m) => m.resolutions);
    const blocked = !moving || usable.length ? ''
      : leading.length ? 'needs more details: move it in Jira' : `Jira doesn't allow this move`;
    const box = el('input', { type: 'checkbox', disabled: Boolean(blocked), checked: !blocked && free > 0, ariaLabel: issue.key });
    if (box.checked) free--;
    // Jira sometimes offers two moves to the same status, which differ by name.
    const how = usable.length > 1
      ? el('select', { ariaLabel: `Which move for ${issue.key}` }, ...usable.map((m) => el('option', { value: m.id }, m.name)))
      : null;
    const note = el('td', { className: 'muted' }, ...(how ? [how] : [blocked]));
    const move = () => usable.find((m) => m.id === how?.value) ?? usable[0];
    return { issue, box, note, blocked, how, move };
  });

  // One resolution is picked for the whole batch, with nothing chosen for you.
  const resolution = $('drop-resolution');
  const offered = new Map(rows.flatMap((r) => r.move()?.resolutions ?? []).map((c) => [c.id, c.name]));
  resolution.replaceChildren(el('option', { value: '' }, 'Choose…'), ...[...offered].map(([id, name]) => el('option', { value: id }, name)));
  resolution.disabled = false;
  const version = $('drop-version');
  const versions = new Map(rows.flatMap((r) => r.move()?.versions ?? []).map((v) => [v.id, v.name]));
  version.replaceChildren(el('option', { value: '' }, 'None'), ...[...versions].map(([id, name]) => el('option', { value: id }, name)));
  // The release being worked towards is the one named "next", so it is chosen to start with.
  version.value = [...versions].find(([, name]) => /next/i.test(name))?.[0] ?? '';
  version.disabled = false;

  const chosen = () => rows.filter((r) => r.box.checked);
  const update = () => {
    const wanted = chosen().some((r) => r.move()?.resolutions);
    $('drop-resolution-label').hidden = !wanted;
    $('drop-version-label').hidden = !chosen().some((r) => r.move()?.versions);
    // A greyed-out button says nothing by itself, so say what it is waiting for.
    $('drop-resolution-hint').textContent = resolution.value ? '' : `Pick one to enable ${verb}.`;
    const count = chosen().length;
    for (const r of rows) r.box.disabled = Boolean(r.blocked) || (!r.box.checked && count >= MOST);
    $('drop-go').textContent = `${verb} ${count}`;
    $('drop-go').disabled = !count || (wanted && !resolution.value);
  };
  for (const r of rows) {
    r.box.onchange = update;
    if (r.how) r.how.onchange = update;
  }
  resolution.onchange = update;

  const movable = rows.filter((r) => !r.blocked).length;
  $('drop-warn').hidden = !FORBIDDEN[role]?.includes(to.status);
  $('drop-warn').textContent = `Note: a ${role} is not expected to hold ${to.status}.`;
  $('drop-status').textContent = movable
    ? `Changes are made in Jira under your name. Up to ${MOST} at a time; a large batch takes a couple of minutes.`
    : 'None of these can be changed from here.';
  $('drop-list').replaceChildren(el('tbody', {}, ...rows.map((r) => el('tr', { className: r.blocked ? 'off' : '' },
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
  $('drop-resolution').disabled = true;
  const resolution = $('drop-resolution').value;
  $('drop-version').disabled = true;
  const fixVersion = $('drop-version').value || undefined;
  const moves = new Map(chosen.map((r) => [r, r.move()]));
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
        const { id, resolutions, versions } = moves.get(r);
        await put(`/api/issue/${r.issue.key}/status`, {
          from: from.status, id, resolution: resolutions ? resolution : undefined, fixVersion: versions ? fixVersion : undefined,
        });
        moved = true;
        Object.assign(current(), { status: to.status });
      }
      if (assigning) {
        await put(`/api/issue/${r.issue.key}/assignee`, { username: to.id });
        Object.assign(current(), { assignee: to.who, assigneeId: to.id });
      }
      r.note.className = 'ok';
      r.note.textContent = 'done ✓';
    } catch (e) {
      r.note.className = 'bad';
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
