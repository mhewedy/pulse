// Planning on the board: tick cards, then send them to another sprint or the backlog.
// Nothing changes in Jira until the button in the box that opens is pressed.
import { $, el } from './dom.js';
import { issues, sprints, render } from './state.js';
import { queue } from './pending.js';
import { openSprintForm, NEW_SPRINT } from './sprint.js';

// The server takes this many changes at a time.
const MOST = 50;

export const ticked = new Set(); // keys of the ticked issues

const chosen = () => issues.filter((i) => ticked.has(i.key));
const count = (n) => `${n} issue${n === 1 ? '' : 's'}`;

// A sub-task goes wherever its parent goes, so it cannot be ticked by itself.
export function tick(issue) {
  if (issue.subtask) return [];
  const box = el('input', { type: 'checkbox', checked: ticked.has(issue.key), ariaLabel: `Select ${issue.key}` });
  box.onchange = () => {
    if (box.checked) ticked.add(issue.key);
    else ticked.delete(issue.key);
    render();
  };
  return [box];
}

export function renderPlanning(shown) {
  // Ticks belong to the sprint on screen.
  const here = new Set(issues.map((i) => i.key));
  if (issues.length) for (const key of ticked) if (!here.has(key)) ticked.delete(key);

  const visible = shown.filter((i) => !i.subtask);
  $('pick-all').hidden = !visible.some((i) => !ticked.has(i.key));
  $('pick-all').textContent = `Select all ${visible.length}`;
  $('pick-all').onclick = () => { for (const i of visible) ticked.add(i.key); render(); };

  $('pick').hidden = !ticked.size;
  if (!ticked.size) return;
  const unseen = ticked.size - shown.filter((i) => ticked.has(i.key)).length;
  $('pick-count').textContent = `${count(ticked.size)} selected${unseen ? ` (${unseen} hidden by filters)` : ''}`;

  const to = $('pick-to');
  const before = to.value;
  const others = sprints.filter((s) => s.state !== 'closed' && String(s.id) !== $('sprint').value);
  to.replaceChildren(...others.map((s) => el('option', { value: s.id }, s.name)), el('option', { value: 'backlog' }, 'Backlog'),
    el('option', { value: NEW_SPRINT }, '+ New sprint…'));
  to.value = [...to.options].some((o) => o.value === before) ? before
    : String(others.find((s) => /next/i.test(s.name))?.id ?? others[0]?.id ?? 'backlog');
  let chosenBefore = to.value;
  to.onchange = () => {
    if (to.value !== NEW_SPRINT) return void (chosenBefore = to.value);
    to.value = chosenBefore;
    // The ticked issues are what is being moved, so the others are not offered.
    openSprintForm({ carry: false, then: (made) => { render(); to.value = String(made.id); } });
  };
}

function openSend() {
  const to = $('pick-to').value;
  const name = $('pick-to').selectedOptions[0].textContent;
  const list = chosen();
  if (!list.length) return;
  const along = issues.filter((i) => ticked.has(i.parent)).length;
  $('send-title').textContent = `Move to ${name}`;
  $('send-status').textContent = along ? `${along} sub-task${along === 1 ? ' goes' : 's go'} along with ${along === 1 ? 'its' : 'their'} parent.` : '';
  $('send-list').replaceChildren(...list.map((i) => el('div', { className: 'item' },
    el('div', {},
      el('div', {}, el('a', { href: i.url, target: '_blank', rel: 'noopener noreferrer' }, i.key),
        el('span', { className: 'muted' }, ` · ${i.status}`)),
      el('div', { dir: 'auto' }, i.summary)))));
  $('send-go').disabled = false;
  $('send-go').textContent = 'Move';
  $('send-go').onclick = () => send(to, name, list);
  $('send').showModal();
}

// Hands the move to the queue and closes; the Pending tab follows it from there.
async function send(to, name, list) {
  $('send-go').disabled = true;
  const changes = list.map((i) => ({ key: i.key, summary: i.summary, url: i.url, sprint: { to, name } }));
  try {
    for (let n = 0; n < changes.length; n += MOST) await queue(changes.slice(n, n + MOST));
    for (const i of list) ticked.delete(i.key);
    $('send').close();
    render();
  } catch (e) {
    $('send-go').disabled = false;
    $('send-status').textContent = `Not saved. ${e.message}`;
  }
}

$('pick-go').onclick = openSend;
$('pick-clear').onclick = () => { ticked.clear(); render(); };
$('send-close').onclick = () => $('send').close();
