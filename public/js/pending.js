// Changes on their way to Jira. The server keeps and sends them; this watches, and lists them.
import { $, el, shortName } from './dom.js';
import { get, post, put, remove } from './api.js';
import { setChanges, render } from './state.js';
import { openDrop } from './drag.js';

let items = [];
let waiting = 0; // seconds Jira has asked to be left alone
let seen = '';

const unsaved = () => items.filter((i) => i.state !== 'saved');
export const busy = () => items.some((i) => i.state === 'waiting' || i.state === 'saving');

function take(answer) {
  items = answer.items;
  waiting = answer.waiting;
  // The rest of the page is redrawn only when a change has moved on, not for every second counted.
  const now = JSON.stringify(items.map((i) => [i.id, i.state]));
  if (now !== seen) {
    seen = now;
    setChanges(items);
    render();
  }
  renderPending();
  watch();
}

let timer;
function watch() {
  clearTimeout(timer);
  // Often while something is on its way; otherwise now and then, for changes made in another window.
  timer = setTimeout(() => get('/api/pending').then(take, watch), busy() ? 1000 : 10_000);
}

export const queue = async (changes) => take(await post('/api/pending', { changes }));
export const startPending = () => get('/api/pending').then(take, watch);

const what = (item) => (item.sprint ? `To ${item.sprint.name}` : [
  ...(item.to.status === item.from.status ? [] : [`${item.from.status} → ${item.to.status}`]),
  ...(item.to.id === item.from.id ? [] : [`${shortName(item.from.who)} → ${shortName(item.to.who)}`]),
].join(', '));

const stateOf = (item) => {
  if (item.state === 'failed') return item.error;
  if (item.state === 'waiting') return 'Waiting its turn';
  return waiting ? `Waiting for Jira’s limit, ${waiting}s` : 'Saving…';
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
  openDrop({ ...item.from, keys: [item.key] }, item.to, { message: item.error, ask: item.ask, issue });
};
const forget = async (item) => take(await remove(`/api/pending/${item.id}`));

export function renderPending() {
  const list = unsaved();
  const failed = list.filter((i) => i.state === 'failed');
  const tab = document.querySelector('.views [data-view="pending"]');
  // The tab is there only while something is, or while it is being looked at.
  tab.hidden = !list.length && $('view-pending').hidden;
  $('pending-count').hidden = !list.length;
  $('pending-count').textContent = String(list.length);
  $('pending-count').classList.toggle('bad', failed.length > 0);

  const count = (state) => list.filter((i) => i.state === state).length;
  $('pending-summary').textContent = list.length
    ? [['saving', 'saving'], ['waiting', 'waiting'], ['failed', 'failed']]
      .filter(([state]) => count(state)).map(([state, word]) => `${count(state)} ${word}`).join(', ')
    : 'Nothing is waiting to be saved.';
  const again = failed.filter((i) => !i.ask?.length);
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
      el('td', {}, el('a', { href: item.url, target: '_blank', rel: 'noopener noreferrer', title: item.summary }, item.key)),
      el('td', {}, what(item)),
      el('td', { className: item.state === 'failed' ? 'bad' : 'muted' }, stateOf(item)),
      el('td', {},
        ...(item.state === 'failed' ? [act('Try again', () => retry(item)), act('Remove', () => forget(item))] : []),
        ...(item.state === 'waiting' ? [act('Cancel', () => forget(item))] : []))))));
}
