// Changes on their way to Jira. The server keeps and sends them; this watches, and lists them.
import { $, el, dot, shortName } from './dom.js';
import { stageOf } from './rules.js';
import { get, post, put, remove } from './api.js';
import { setChanges, render } from './state.js';
import { openDrop } from './drag.js';

let items = [];
let history = []; // the saved ones, newest first
let waiting = 0; // seconds Jira has asked to be left alone
let seen = '';

const unsaved = () => items.filter((i) => i.state !== 'saved');
// Issues asked for that are not in Jira yet, for where they will appear.
export const creating = (kind) => items.filter((i) => i.create?.kind === kind && i.key === 'new');

// main.js reads Jira again once something new is in it; changes.js reopens a refused Change.
let created = () => {};
let reopen = () => {};
export const onCreated = (fn) => { created = fn; };
export const onReopen = (fn) => { reopen = fn; };
const made = new Set();

// Why Jira refused the last move of this issue that is still waiting to be tried again or removed.
export const refusal = (key) => items.filter((i) => i.key === key && i.state === 'failed' && i.move).at(-1)?.error;

export const busy = () => items.some((i) => i.state === 'waiting' || i.state === 'saving');

function take(answer) {
  items = answer.items;
  history = answer.history;
  waiting = answer.waiting;
  const fresh = items.filter((i) => i.create && i.key !== 'new' && i.state !== 'saving' && !made.has(i.id));
  for (const item of fresh) made.add(item.id);
  // The rest of the page is redrawn only when a change has moved on, not for every second counted.
  const now = JSON.stringify(items.map((i) => [i.id, i.state]));
  if (now !== seen) {
    seen = now;
    setChanges(items);
    render();
  }
  renderPending();
  watch();
  if (fresh.length) created();
}

let timer;
function watch() {
  clearTimeout(timer);
  // Often while something is on its way; otherwise now and then, for changes made in another window.
  timer = setTimeout(() => get('/api/pending').then(take, watch), busy() ? 1000 : 10_000);
}

export const queue = async (changes, replaces) => take(await post('/api/pending', { changes, replaces }));
export const startPending = () => get('/api/pending').then(take, watch);

const what = (item) => (item.create ? `New ${item.create.kind === 'change' ? 'Change' : item.create.type}: ${item.summary}` : item.release ? `Release: ${item.release.from?.name ?? 'none'} → ${item.release.to?.name ?? 'none'}` : item.rename ? `Title: ${item.rename.to}` : item.sprint ? `To ${item.sprint.name}` : [
  ...(item.to.status === item.from.status ? [] : [`${item.from.status} → ${item.to.status}`]),
  ...(item.to.id === item.from.id ? [] : [`${shortName(item.from.who)} → ${shortName(item.to.who)}`]),
].join(', '));

const stateOf = (item) => {
  if (item.state === 'failed') return item.error;
  if (item.state === 'waiting') return 'Waiting its turn';
  return waiting ? `Waiting for Jira’s limit, ${waiting}s` : item.create ? 'Creating…' : 'Saving…';
};

const act = (label, run) => el('button', {
  type: 'button', className: 'link',
  onclick: async (event) => {
    event.target.disabled = true;
    try {
      await run();
    } catch (e) {
      event.target.disabled = false;
      $('pending-error').textContent = e.message;
    }
  },
}, label);

// When Jira wants something filled in first, trying again opens the box that asks for it.
const retry = async (item) => {
  if (!item.ask?.length) return take(await put(`/api/pending/${item.id}`, {}));
  const issue = { key: item.key, summary: item.summary, url: item.url, status: item.from.status };
  openDrop({ ...item.from, keys: [item.key] }, item.to, { id: item.id, message: item.error, ask: item.ask, issue });
};
const forget = async (item) => take(await remove(`/api/pending/${item.id}`));

const clock = (at) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
function dayOf(at) {
  const day = new Date(at).toDateString();
  if (day === new Date().toDateString()) return 'Today';
  if (day === new Date(Date.now() - 86_400_000).toDateString()) return 'Yesterday';
  return new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

// The same words as above, with each status wearing its colour.
const past = (item) => {
  if (item.create || item.release || item.rename || item.sprint || item.to.status === item.from.status) return [what(item)];
  const status = (name) => [dot(stageOf({ status: name })), name];
  const given = item.to.id === item.from.id ? '' : `, ${shortName(item.from.who)} → ${shortName(item.to.who)}`;
  return [...status(item.from.status), ' → ', ...status(item.to.status), given];
};

function renderHistory() {
  $('pending-history').hidden = !history.length;
  $('history-title').textContent = `History · ${history.length}`;
  // The day is in the key, as "Today" turns into "Yesterday".
  const rows = JSON.stringify([new Date().toDateString(), history.map((i) => i.id)]);
  if ($('history-list').dataset.rows === rows) return;
  $('history-list').dataset.rows = rows;
  let day;
  $('history-list').replaceChildren(el('tbody', {}, ...history.flatMap((item) => {
    const of = dayOf(item.savedAt);
    const heading = of === day ? [] : [el('tr', { className: 'day' }, el('th', { colSpan: 3 }, of))];
    day = of;
    return [...heading, el('tr', {},
      el('td', {}, el('a', { href: item.url, target: '_blank', rel: 'noopener noreferrer', title: item.summary }, item.key)),
      el('td', {}, ...past(item)),
      el('td', { className: 'muted' }, clock(item.savedAt)))];
  })));
}

$('history-clear').onclick = async () => {
  try {
    take(await remove('/api/pending/history'));
  } catch (e) {
    $('pending-error').textContent = e.message;
  }
};

export function renderPending() {
  renderHistory();
  const list = unsaved();
  const failed = list.filter((i) => i.state === 'failed');
  $('pending-count').hidden = !list.length;
  $('pending-count').textContent = String(list.length);
  $('pending-count').classList.toggle('bad', failed.length > 0);

  const count = (state) => list.filter((i) => i.state === state).length;
  $('pending-summary').textContent = list.length
    ? [['saving', 'saving'], ['waiting', 'waiting'], ['failed', 'failed']]
      .filter(([state]) => count(state)).map(([state, word]) => `${count(state)} ${word}`).join(', ')
    : 'Nothing is waiting to be saved.';
  const again = failed.filter((i) => !i.ask?.length && !i.unsure);
  $('pending-again').hidden = again.length < 2;
  $('pending-again').onclick = async () => { for (const item of again) await retry(item); };
  if (!failed.length) $('pending-error').textContent = '';

  $('pending-list').hidden = !list.length;
  // Left alone while unchanged, so a button is not replaced under the pointer every second.
  const rows = JSON.stringify(list.map((i) => [i.id, i.state, stateOf(i)]));
  if ($('pending-list').dataset.rows === rows) return;
  $('pending-list').dataset.rows = rows;
  $('pending-list').replaceChildren(
    el('thead', {}, el('tr', {}, ...['Issue', 'Change', 'State', ''].map((h) => el('th', {}, h)))),
    el('tbody', {}, ...list.map((item) => el('tr', {},
      el('td', {}, item.key === 'new' ? el('span', { className: 'muted' }, 'new')
        : el('a', { href: item.url, target: '_blank', rel: 'noopener noreferrer', title: item.summary }, item.key)),
      el('td', { dir: 'auto' }, what(item)),
      el('td', { className: item.state === 'failed' ? 'bad' : 'muted' }, stateOf(item)),
      el('td', {},
        ...(item.state === 'failed' ? [
          act(item.unsure ? 'Create again' : 'Try again', () => retry(item)),
          ...(item.create?.kind === 'change' && item.key === 'new' && !item.unsure ? [act('Edit', async () => reopen(item))] : []),
          act('Remove', () => forget(item)),
        ] : []),
        ...(item.state === 'waiting' ? [act('Cancel', () => forget(item))] : []))))));
}
