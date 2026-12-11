// Planning on the board: tick cards, then send them to another sprint or the backlog.
// Nothing changes in Jira until the button in the box that opens is pressed.
import { $, el } from './dom.js';
import { put } from './api.js';
import { issues, sprints, setIssues, render } from './state.js';

// Jira takes this many issues in one request.
const MOST = 50;

export const ticked = new Set(); // keys of the ticked issues
let running = false;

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
  to.replaceChildren(...others.map((s) => el('option', { value: s.id }, s.name)), el('option', { value: 'backlog' }, 'Backlog'));
  to.value = [...to.options].some((o) => o.value === before) ? before
    : String(others.find((s) => /next/i.test(s.name))?.id ?? others[0]?.id ?? 'backlog');
}

function openSend() {
  const to = $('pick-to').value;
  const name = $('pick-to').selectedOptions[0].textContent;
  const list = chosen();
  if (!list.length) return;
  const along = issues.filter((i) => ticked.has(i.parent)).length;
  $('send-title').textContent = `Move ${count(list.length)} to ${name}`;
  $('send-status').textContent = [
    'Changes are made in Jira under your name.',
    along ? `${along} sub-task${along === 1 ? ' goes' : 's go'} along with ${along === 1 ? 'its' : 'their'} parent.` : '',
  ].join(' ').trim();
  $('send-list').replaceChildren(el('tbody', {}, ...list.map((i) => el('tr', {},
    el('td', {}, el('a', { href: i.url, target: '_blank', rel: 'noopener noreferrer' }, i.key)),
    el('td', { dir: 'auto' }, i.summary),
    el('td', { className: 'muted' }, i.status)))));
  $('send-go').hidden = false;
  $('send-go').disabled = false;
  $('send-go').textContent = `Move ${list.length}`;
  $('send-close').textContent = 'Cancel';
  $('send-go').onclick = () => send(to, name, list.map((i) => i.key));
  $('send').showModal();
}

async function send(to, name, keys) {
  running = true;
  const sprint = $('sprint').value;
  $('send-go').disabled = true;
  $('send-close').disabled = true;
  let sent = 0;
  try {
    while (sent < keys.length) {
      $('send-status').textContent = `Moving… ${sent} of ${keys.length} done.`;
      const batch = keys.slice(sent, sent + MOST);
      await put('/api/sprint-move', { to, keys: batch });
      sent += batch.length;
      // Take them off the page at once; the next refresh confirms it from Jira.
      if (sprint === $('sprint').value) {
        const gone = new Set(batch);
        setIssues(issues.filter((i) => !gone.has(i.key) && !gone.has(i.parent)));
        for (const key of batch) ticked.delete(key);
        render();
      }
    }
    $('send-status').textContent = `Moved ${count(sent)} to ${name} ✓`;
    $('send-go').hidden = true;
  } catch (e) {
    $('send-status').textContent = `${sent ? `Moved ${sent}, then stopped. ` : 'Nothing was moved. '}${e.message}`;
  }
  running = false;
  $('send-close').disabled = false;
  $('send-close').textContent = 'Close';
}

$('pick-go').onclick = openSend;
$('pick-clear').onclick = () => { ticked.clear(); render(); };
$('send-close').onclick = () => $('send').close();
$('send').oncancel = (event) => { if (running) event.preventDefault(); };
