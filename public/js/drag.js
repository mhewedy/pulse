// Dragging a number in the table, or a card on the board: pick the issues, then move and reassign them.
// A drop changes nothing by itself; only the button in the box that opens does.
import { $, el, dot, shortName, avatar, focusWhenReady } from './dom.js';
import { movesAtOnce } from './api.js';
import { misplaced, stageOf } from './rules.js';
import { issues, tags, saving } from './state.js';
import { queue } from './pending.js';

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

// "refusal" is Jira's answer to an earlier try, whose fields are then asked for straight away.
export async function openDrop(from, to, refusal) {
  const request = ++opened;
  const moving = from.status !== to.status;
  const assigning = from.who !== to.who;
  const list = issues.filter((i) => (from.keys ? from.keys.includes(i.key) : i.assignee === from.who && i.status === from.status));
  // Tried again from the Pending tab, the issue may not be in the sprint on screen.
  if (!list.length && refusal?.issue) list.push(refusal.issue);
  const role = tags[to.id]?.role;
  const verb = moving && assigning ? 'Move and reassign' : moving ? 'Move' : 'Reassign';

  $('drop-title').textContent = verb;
  // What changes, as "was → becomes"; what stays is shown once.
  const change = (was, becomes) => el('div', { className: 'change' },
    was, ...(becomes ? [el('span', { className: 'muted', ariaLabel: 'to' }, '→'), becomes] : []));
  const person = (who, id, isNew) => el('span', { className: isNew ? 'person to' : 'person' },
    avatar(id ? who : '?', tags[id]?.role), el('bdi', {}, shortName(who)));
  const status = (name) => el('span', { className: 'chip' }, dot(stageOf({ status: name })), name);
  $('drop-change').replaceChildren(
    change(person(from.who, from.id), assigning && person(to.who, to.id, true)),
    ...(moving ? [change(status(from.status), status(to.status))] : []));
  $('drop-warn').hidden = true;
  $('drop-list').replaceChildren();
  $('drop-resolution-label').hidden = true;
  $('drop-version-label').hidden = true;
  $('drop-extra').replaceChildren();
  extra.clear();
  $('drop-go').hidden = true;
  $('drop-close').textContent = 'Cancel';
  $('drop').showModal();
  // Not on Cancel, or Enter would close the box while it is still reading.
  $('drop').tabIndex = -1;
  $('drop').focus();

  // The server only assigns to people you have tagged.
  if (assigning && !role) {
    $('drop-status').textContent = `Tag ${shortName(to.who)} as DEV or QA first: click their name under Board, Counts.`;
    return;
  }

  // Set once the list is drawn, to draw it again if Jira differs from what was remembered.
  let redraw = null;
  let later = null;
  let moves = {};
  if (moving) {
    $('drop-status').textContent = 'Reading the moves Jira allows…';
    try {
      moves = await movesAtOnce(list, from.status, (now) => {
        later = now;
        if (request === opened && $('drop').open) redraw?.(now);
      });
    } catch (e) {
      if (request === opened) $('drop-status').textContent = `Status moves unavailable. ${e.message}`;
      return;
    }
  }
  if (request !== opened || !$('drop').open) return;

  // "kept" is what had been ticked and picked, when the list is drawn a second time.
  const draw = (moves, kept) => {
    let free = MOST;
    const rows = list.map((issue) => {
      const leading = moving ? (moves[issue.key] ?? []).filter((m) => m.to === to.status) : [];
      // Moves needing nothing come first. What the others need is asked for when Jira is tried.
      const plain = leading.filter((m) => !m.needsFields);
      const usable = plain.length ? plain : leading;
      const blocked = saving(issue) ? 'Still being saved' : !moving || usable.length ? '' : `Jira doesn't allow this move`;
      const wantedBefore = kept ? kept.ticked.has(issue.key) : true;
      const box = el('input', { type: 'checkbox', disabled: Boolean(blocked), checked: !blocked && wantedBefore && free > 0, ariaLabel: issue.key });
      if (box.checked) free--;
      // Jira sometimes offers two moves to the same status, which differ by name.
      const how = usable.length > 1
        ? el('select', { ariaLabel: `Which move for ${issue.key}` }, ...usable.map((m) => el('option', { value: m.id }, m.name)))
        : null;
      const note = el('div', { className: 'note muted' }, ...(how ? [how] : [blocked]));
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
    if (kept) {
      if (offered.has(kept.resolution)) resolution.value = kept.resolution;
      if (versions.has(kept.version) || kept.version === '') version.value = kept.version;
      for (const r of rows) if (r.how && [...r.how.options].some((o) => o.value === kept.how.get(r.issue.key))) r.how.value = kept.how.get(r.issue.key);
    }
    redraw = (now) => draw(now, {
      ticked: new Set(rows.filter((r) => r.box.checked).map((r) => r.issue.key)),
      how: new Map(rows.filter((r) => r.how).map((r) => [r.issue.key, r.how.value])),
      resolution: resolution.value,
      version: version.value,
    });

    const chosen = () => rows.filter((r) => r.box.checked);
    const update = () => {
      const wanted = chosen().some((r) => r.move()?.resolutions);
      $('drop-resolution-label').hidden = !wanted;
      $('drop-version-label').hidden = !chosen().some((r) => r.move()?.versions);
      // A greyed-out button says nothing by itself, so say what it is waiting for.
      $('drop-resolution-hint').textContent = resolution.value ? '' : `Pick one to enable ${verb}.`;
      const count = chosen().length;
      for (const r of rows) r.box.disabled = Boolean(r.blocked) || (!r.box.checked && count >= MOST);
      $('drop-go').textContent = verb;
      $('drop-go').disabled = !count || (wanted && !resolution.value) || [...extra.values()].some((input) => !input.value.trim());
    };
    for (const r of rows) {
      r.box.onchange = update;
      if (r.how) r.how.onchange = update;
    }
    resolution.onchange = update;
    $('drop-extra').oninput = update;

    const movable = rows.filter((r) => !r.blocked).length;
    $('drop-warn').hidden = !list.some((i) => misplaced(i, role, to.status));
    $('drop-warn').textContent = `Note: a ${role} is not expected to hold ${to.status}.`;
    $('drop-status').textContent = movable ? '' : 'None of these can be changed from here.';
    $('drop-list').replaceChildren(...rows.map((r) => el('div', { className: r.blocked ? 'item off' : 'item' },
      r.box,
      el('div', {},
        el('div', {}, el('a', { href: r.issue.url, target: '_blank', rel: 'noopener noreferrer' }, r.issue.key),
          el('span', { className: 'muted' }, ` · ${from.status}`)),
        el('div', { dir: 'auto' }, r.issue.summary),
        r.note))));
    $('drop-go').hidden = !movable;
    update();
    focusWhenReady($('drop'), $('drop-go').disabled && !$('drop-resolution-label').hidden ? resolution : $('drop-go'));
    $('drop-go').onclick = () => send(chosen(), { from, to, moving, replaces: refusal?.id });
    // Tried again after a refusal: what Jira wants is asked for.
    if (refusal) {
      for (const r of rows) r.note.textContent = refusal.message;
      showAsks(refusal.ask);
      update();
      $('drop-extra').querySelector('input, select')?.focus();
    }
  };
  draw(moves);
  if (later) redraw(later);
}

const extra = new Map(); // field id: the input for a value Jira asked for

// Adds an input for each field not asked for yet; what was typed stays.
function showAsks(asks) {
  for (const ask of asks) {
    // These two already have their own pickers when the move is known to take them.
    if ((ask.id === 'resolution' && !$('drop-resolution-label').hidden) || extra.has(ask.id)) continue;
    const input = ask.choices
      ? el('select', {}, el('option', { value: '' }, 'Choose…'), ...ask.choices.map((c) => el('option', { value: c.id }, c.name)))
      : el('input', {
        type: ask.kind === 'number' || ask.kind === 'date' ? ask.kind : ask.kind === 'datetime' ? 'datetime-local' : 'text',
        placeholder: ask.kind === 'estimate' ? 'e.g. 2d or 4h' : '',
      });
    extra.set(ask.id, input);
    $('drop-extra').append(el('label', {}, ask.name, input));
  }
}

// Hands the changes to the server, which sends them to Jira in its own time.
async function send(chosen, { from, to, moving, replaces }) {
  const resolution = $('drop-resolution').value;
  const fixVersion = $('drop-version').value || undefined;
  const values = Object.fromEntries([...extra].map(([id, input]) => [id, input.value]));
  const changes = chosen.map((r) => {
    const { id, resolutions, versions } = moving ? r.move() : {};
    return {
      key: r.issue.key,
      summary: r.issue.summary,
      url: r.issue.url,
      from: { who: from.who, id: from.id, status: from.status },
      to: { who: to.who, id: to.id, status: to.status, key: tags[to.id]?.jiraKey },
      move: moving ? { id, resolution: resolutions ? resolution : undefined, fixVersion: versions ? fixVersion : undefined, extra: values } : null,
    };
  });
  $('drop-go').disabled = true;
  try {
    await queue(changes, replaces);
    $('drop').close();
  } catch (e) {
    $('drop-go').disabled = false;
    $('drop-status').textContent = `Nothing was saved. ${e.message}`;
  }
}

$('drop-close').onclick = () => $('drop').close();
