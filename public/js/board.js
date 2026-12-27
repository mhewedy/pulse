// The board: every issue as a card under its status. Dragging a card, or the button in its
// popup, opens the move box, so nothing changes in Jira by itself.
import { $, el, dot, shortName, avatar } from './dom.js';
import { searchable } from './pick.js';
import { stageOf, phaseOf, flagged, workDaysSince, STUCK_AFTER } from './rules.js';
import { issues, members, tags, activity, hiddenIds, render } from './state.js';
import { draggable, droppable, openDrop } from './drag.js';
import { queue } from './pending.js';
import { openSuggestion } from './suggest.js';
import { param, setParams } from './url.js';
import { ticked, tick, renderPlanning } from './planning.js';
import { addNew } from './create.js';

const URGENT = /blocker|critical|high/i;
// A card's age turns amber after this many working days in a status, and red after STUCK_AFTER.
export const WARM_AFTER = 2;
// Circle colours that tell people's rows apart. They are handed out over everyone in the sprint,
// so filtering never repaints anyone and none repeats until there are more people than colours.
const FACES = ['#3b6fd4', '#0f7c6c', '#7a4fb8', '#a85a12', '#b23a6f', '#4a7a1e', '#a93e38', '#2a7497', '#77671a', '#636a78'];
// Grouped by person, a cell shows this many cards until "more" is pressed.
const FEW = 2;
const opened = new Set(); // "person|status" cells showing everything
// People whose rows are folded away, kept in the address like the filters.
const folded = new Set((param('closed') ?? '').split(',').filter(Boolean));
function fold(person) {
  if (!folded.delete(person)) folded.add(person);
  setParams({ closed: [...folded].join(',') });
  render();
}

const link = (issue) => el('a', { href: issue.url, target: '_blank', rel: 'noopener noreferrer', draggable: false }, issue.key);
const held = (issue) => ({ who: issue.assignee, id: issue.assigneeId ?? null, status: issue.status });

// The filters live in the address as well as in their controls. An empty value is the usual one,
// and the board is usually grouped by person, so only turning that off is written down ("0").
// The colour of a card's type label; types not named here share one.
const KINDS = { Bug: 'bug', 'Test Case': 'test', Enhancement: 'idea' };
const filters = { q: param('q') ?? '', person: param('person') ?? '', type: param('type') ?? '', group: param('group') === '0' ? '0' : '', flag: param('flag') === '1' ? '1' : '' };
const personOf = (issue) => issue.assigneeId || 'none';

function filterBy(values) {
  Object.assign(filters, values);
  setParams(filters);
  render();
}

// What the ⚠ count on the Board tab counts: flagged, and not held by someone hidden in this project.
const needsAction = (issue) => !hiddenIds.has(issue.assigneeId) && flagged(issue);

// The count on the tab shows those cards and nothing else, with no filter or folded row in the way.
export function showFlagged() {
  folded.clear();
  setParams({ closed: '' });
  document.querySelector('.views button[data-view="board"]').click();
  document.querySelector('.as button[data-as="cards"]').click();
  filterBy({ q: '', person: '', type: '', flag: '1' });
}
// The tab's own click, which follows, opens the Board.
$('team-warn').onclick = (event) => {
  event.stopPropagation();
  showFlagged();
};
$('board-flag').onclick = () => filterBy({ flag: filters.flag ? '' : '1' });

// Options come from the sprint, so they are refilled each time. A choice the sprint no longer has is dropped.
function fill(name, all, options) {
  const select = $(`board-${name}`);
  select.replaceChildren(el('option', { value: '' }, all),
    ...[...options].sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => el('option', { value }, label)));
  if (issues.length && filters[name] && !options.has(filters[name])) {
    filters[name] = '';
    setParams(filters);
  }
  select.value = filters[name];
}

function face(who, person) {
  const circle = avatar(who);
  const at = [...new Set(issues.map(personOf))].filter((id) => id !== 'none').sort().indexOf(person);
  if (at >= 0) circle.style.cssText = `background:color-mix(in srgb, ${FACES[at % FACES.length]} 25%, var(--surface));color:color-mix(in srgb, ${FACES[at % FACES.length]} 70%, var(--ink))`;
  return circle;
}

// One click puts the issue's number on the clipboard, or the text given instead, and says so for a moment.
export function copyKey(issue, text = issue.key, name = `Copy ${issue.key}`) {
  const button = el('button', { type: 'button', className: 'copy', title: name, ariaLabel: name }, '⧉');
  button.onclick = async () => {
    const ok = await navigator.clipboard.writeText(text).then(() => true, () => false);
    button.textContent = ok ? 'Copied' : 'Not copied';
    button.classList.add('said');
    setTimeout(() => {
      button.textContent = '⧉';
      button.classList.remove('said');
    }, 1500);
  };
  return button;
}

function card(issue, since, showWho) {
  const days = since === undefined ? null : workDaysSince(since);
  const moving = days !== null && phaseOf(issue) !== 'done';
  const age = !moving || days <= WARM_AFTER ? '' : days > STUCK_AFTER ? ' late' : ' warm';
  const box = el('article', { className: ticked.has(issue.key) ? 'task ticked' : 'task', tabIndex: 0, title: `${issue.key}: ${issue.summary}` },
    el('div', { className: 'line' }, ...tick(issue), link(issue), copyKey(issue),
      el('span', { className: `type ${KINDS[issue.type] ?? ''}` }, issue.type),
      ...(URGENT.test(issue.priority) ? [el('span', { className: 'urgent' }, issue.priority)] : [])),
    el('p', { dir: 'auto' }, issue.summary),
    el('div', { className: 'line foot' },
      el('bdi', {}, showWho ? shortName(issue.assignee) : ''),
      ...(flagged(issue) ? [el('button', {
        type: 'button', className: 'warn', title: 'Suggest a fix', ariaLabel: `Suggest a fix for ${issue.key}`,
        onclick: () => openSuggestion(issue.assignee, issue.status),
      }, '⚠')] : []),
      ...(issue.unsaved ? [el('span', { className: `unsaved ${issue.unsaved}` }, issue.unsaved === 'failed' ? 'not saved' : 'saving…')] : []),
      el('span', { className: `days${age}`, title: 'Working days in this status' }, days === null ? '' : `${days}d`)));
  box.dataset.key = issue.key;
  const open = (event) => { if (!event.target.closest('a, button, input')) openCard(issue); };
  box.onclick = open;
  box.onkeydown = (event) => {
    if (event.key !== 'Enter') return;
    // Or the same press would go on to the box it opens.
    if (event.target === box) event.preventDefault();
    open(event);
  };
  draggable(box, { ...held(issue), keys: [issue.key] });
  return box;
}

// A column's count wears its status's colour.
const tone = (status) => `--tone:var(--s${stageOf({ status })})`;

export function renderBoard(statuses) {
  fill('person', 'Everyone', new Map(issues.map((i) => [personOf(i), shortName(i.assignee)])));
  fill('type', 'All types', new Map(issues.map((i) => [i.type, i.type])));
  if ($('board-search').value !== filters.q) $('board-search').value = filters.q;
  const words = filters.q.trim().toLowerCase();
  const grouped = filters.group !== '0';
  $('board-group').checked = grouped;
  // The closed button still says that something is being left out.
  const narrowed = [filters.person, filters.type].filter(Boolean).length;
  $('board-filter').firstElementChild.textContent = narrowed ? `Filter · ${narrowed}` : 'Filter';
  $('board-filter').classList.toggle('on', narrowed > 0);
  $('board-reset').hidden = !Object.values(filters).some(Boolean) && !folded.size;
  const shown = issues.filter((i) => (!filters.person || personOf(i) === filters.person)
    && (!filters.type || i.type === filters.type)
    && (!words || `${i.key} ${i.summary}`.toLowerCase().includes(words))
    && (!filters.flag || needsAction(i)));
  const waiting = issues.filter(needsAction).length;
  $('board-flag').hidden = !waiting && !filters.flag;
  $('board-flag').textContent = `⚠ Needs action · ${waiting}`;
  $('board-flag').ariaPressed = String(Boolean(filters.flag));
  $('board-count').textContent = shown.length === issues.length ? `${issues.length} issues` : `${shown.length} of ${issues.length} issues`;

  renderPlanning(shown);

  const since = new Map((activity ?? []).map((a) => [a.key, a.since]));
  const inStatus = new Map(statuses.map((s) => [s, shown.filter((i) => i.status === s)
    .sort((a, b) => (since.get(a.key) ?? Infinity) - (since.get(b.key) ?? Infinity))]));
  // Every status gets the same width, whatever it holds, and no column grows past a card's comfort.
  const columns = `repeat(${statuses.length}, minmax(160px, 320px))`;

  const board = $('board');
  // The page redraws every minute; each column must stay where it was scrolled to.
  const scrolled = new Map([...board.querySelectorAll('.stack-of')].map((n) => [n.dataset.at, n.scrollTop]));
  const sideways = board.scrollLeft;

  const column = (status, list, lane) => {
    const at = `${lane?.who ?? ''}|${status}`;
    // Hiding a single card would save no room, so "more" starts at two hidden.
    const long = Boolean(lane) && !filters.flag && list.length > FEW + 1;
    const all = opened.has(at);
    const stack = el('div', { className: 'stack-of' },
      ...(long && !all ? list.slice(0, FEW) : list).map((i) => card(i, since.get(i.key), !lane)),
      ...(long ? [el('button', {
        type: 'button', className: 'link more', ariaExpanded: String(all),
        onclick: () => { if (all) opened.delete(at); else opened.add(at); render(); },
      }, all ? 'Show less' : `${list.length - FEW} more`)] : []));
    stack.dataset.at = at;
    const box = el('div', { className: 'column', ariaLabel: status }, stack);
    // A new card could land among the hidden ones, so its cell is opened.
    addNew(box, stack, { at, status, who: lane?.who ?? null, id: lane?.id ?? null }, () => opened.add(at));
    // Within a person's row the drop also hands the card to them; otherwise the holder stays.
    droppable(box, (from) => ({ status, who: lane ? lane.who : from.who, id: lane ? lane.id : from.id }));
    return box;
  };
  const row = (className, ...cells) => el('div', { className, style: `grid-template-columns:${columns}` }, ...cells);

  const head = row('board-head', ...statuses.map((s) => el('div', {
    title: `${s}: ${inStatus.get(s).length}`, style: tone(s),
  }, dot(stageOf({ status: s })), el('span', {}, s), el('b', {}, String(inStatus.get(s).length)))));

  const lanes = grouped
    ? [...new Set(shown.map((i) => i.assignee))]
      .map((who) => ({ who, list: shown.filter((i) => i.assignee === who) }))
      .sort((a, b) => b.list.length - a.list.length)
      .flatMap(({ who, list }) => {
        const lane = { who, id: list[0].assigneeId ?? null };
        const role = tags[lane.id]?.group;
        const person = personOf(list[0]);
        const shut = folded.has(person);
        const name = el('button', { type: 'button', ariaExpanded: String(!shut), onclick: () => fold(person) },
          el('span', { className: 'arrow', ariaHidden: 'true' }, shut ? '▸' : '▾'),
          face(shortName(who), person),
          el('bdi', {}, shortName(who)),
          el('span', { className: 'muted' }, `${role ? ` · ${role}` : ''} · ${list.length}`));
        return [
          el('h3', {}, name),
          ...(shut ? [] : [row('lane', ...statuses.map((s) => column(s, list.filter((i) => i.status === s), lane)))]),
        ];
      })
    : [row('lane', ...statuses.map((s) => column(s, inStatus.get(s))))];

  board.classList.toggle('grouped', grouped);
  $('board-heads').replaceChildren(head);
  board.replaceChildren(...lanes);
  for (const stack of board.querySelectorAll('.stack-of')) stack.scrollTop = scrolled.get(stack.dataset.at) ?? 0;
  board.scrollLeft = sideways;
  $('board-heads').scrollLeft = board.scrollLeft;
}

// The names stay at the top of the window, outside the board, so they follow its sideways scroll.
$('board').onscroll = () => { $('board-heads').scrollLeft = $('board').scrollLeft; };

// One card up close: where to move it and whom to give it to.
function openCard(issue) {
  const people = Object.entries(tags).filter(([, tag]) => tag.group).map(([id, tag]) => ({
    id,
    role: tag.role,
    group: tag.group,
    who: issues.find((i) => i.assigneeId === id)?.assignee ?? members.find((m) => m.id === id)?.name ?? (tag.name || id),
  })).sort((a, b) => a.who.localeCompare(b.who));
  const from = held(issue);
  const key = link(issue);
  key.title = 'Open in Jira';
  key.append(' ↗');
  $('card-title').replaceChildren(key, copyKey(issue), ' ',
    el('span', { className: `type ${KINDS[issue.type] ?? ''}` }, issue.type), ' ',
    ...(issue.priority ? [el('span', { className: URGENT.test(issue.priority) ? 'priority urgent' : 'priority' }, issue.priority)] : []));
  // The title can be edited here; a new one is reviewed and queued like the other changes.
  let title = issue.summary;
  const shown = $('card-summary');
  const box = $('card-name-box');
  const paint = () => {
    shown.textContent = title;
    shown.classList.toggle('edited', title !== issue.summary);
  };
  shown.hidden = false;
  box.hidden = true;
  paint();
  const edit = () => {
    box.value = title;
    shown.hidden = true;
    box.hidden = false;
    box.focus();
    box.select();
  };
  const finish = (keep) => {
    if (box.hidden) return;
    const typed = box.value.replace(/\s+/g, ' ').trim();
    if (keep && typed) title = typed;
    box.hidden = true;
    shown.hidden = false;
    paint();
    update();
  };
  shown.ondblclick = edit;
  $('card-edit').onclick = edit;
  box.onblur = () => finish(true);
  box.onkeydown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      finish(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finish(false);
    }
  };

  const status = $('card-status');
  const statuses = [...$('board-heads').querySelectorAll('.board-head span:not(.dot)')].map((n) => n.textContent);
  status.replaceChildren(...statuses.map((s) => el('option', { value: s, selected: s === issue.status }, s)));
  const person = $('card-person');
  person.replaceChildren(
    el('option', { value: '' }, shortName(issue.assignee)),
    ...people.filter((p) => p.id !== issue.assigneeId).map((p) => el('option', { value: p.id }, `${shortName(p.who)} (${p.group})`)));
  searchable(person, 'Assignee');

  // The dot and the initials follow what is picked.
  const update = () => {
    $('card-go').disabled = status.value === issue.status && !person.value && title === issue.summary;
    $('card-dot').style.background = `var(--s${stageOf({ status: status.value })})`;
    const next = people.find((p) => p.id === person.value);
    const id = next?.id ?? issue.assigneeId;
    $('card-face').replaceChildren(id
      ? avatar(next?.who ?? issue.assignee, next?.role ?? tags[id]?.role)
      : el('span', { className: 'avatar', ariaHidden: 'true' }, '?'));
  };
  status.onchange = update;
  person.onchange = update;
  update();
  $('card-go').onclick = () => {
    const next = people.find((p) => p.id === person.value);
    $('card').close();
    const move = () => openDrop({ ...from, keys: [issue.key] }, { status: status.value, who: next?.who ?? from.who, id: next?.id ?? from.id });
    const moving = status.value !== issue.status || Boolean(next);
    if (title === issue.summary) move();
    else openRename(issue, title, moving ? move : null);
  };
  $('card').showModal();
}

// A new title, shown as it was and as it will be, before it goes to the queue. Any status or
// assignee change that came with it opens its own box afterwards.
function openRename(issue, title, then) {
  $('send-title').textContent = 'Rename';
  $('send-status').textContent = then ? 'The change of status or assignee follows next.' : '';
  $('send-list').replaceChildren(el('div', { className: 'item' }, el('div', {},
    el('div', {}, link(issue)),
    el('div', { dir: 'auto' }, issue.summary),
    el('div', { className: 'muted' }, 'becomes'),
    el('div', { dir: 'auto' }, title))));
  $('send-go').disabled = false;
  $('send-go').textContent = 'Rename';
  $('send-go').onclick = async () => {
    $('send-go').disabled = true;
    try {
      await queue([{ key: issue.key, summary: issue.summary, url: issue.url, rename: { to: title } }]);
      $('send').close();
      render();
      then?.();
    } catch (e) {
      $('send-go').disabled = false;
      $('send-status').textContent = `Not saved. ${e.message}`;
    }
  };
  $('send').showModal();
}

$('card-close').onclick = () => $('card').close();
// The filter box closes like a menu: on a click elsewhere, or Escape.
const filterBox = $('board-filter');
document.addEventListener('pointerdown', (event) => {
  if (!filterBox.contains(event.target)) filterBox.open = false;
});
filterBox.onkeydown = (event) => {
  if (event.key !== 'Escape' || !filterBox.open) return;
  filterBox.open = false;
  filterBox.firstElementChild.focus();
};
$('board-person').onchange = (event) => filterBy({ person: event.target.value });
$('board-type').onchange = (event) => filterBy({ type: event.target.value });
$('board-group').onchange = (event) => filterBy({ group: event.target.checked ? '' : '0' });
$('board-search').oninput = (event) => filterBy({ q: event.target.value });
// Reset takes out everything the board put in the address, folded rows included.
$('board-reset').onclick = () => {
  folded.clear();
  opened.clear();
  setParams({ closed: '' });
  filterBy({ q: '', person: '', type: '', group: '', flag: '' });
};

if (/Mac/.test(navigator.platform)) document.querySelector('.search kbd').textContent = '⌘F';

// Ctrl+F (⌘F) goes to the card search while the cards are showing. Pressed again from there, it
// is the browser's own find. The key's position is checked, so it works on an Arabic layout too.
document.addEventListener('keydown', (event) => {
  if (event.code !== 'KeyF' || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
  const search = $('board-search');
  // Not on screen (another view, or nothing loaded), behind a dialog, or already there.
  if (!search.checkVisibility() || document.querySelector('dialog[open]') || document.activeElement === search) return;
  event.preventDefault();
  search.focus();
  search.select();
});
