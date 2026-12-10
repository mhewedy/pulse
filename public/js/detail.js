// The list of issues behind a number.
import { $, el, dot } from './dom.js';
import { stageOf } from './rules.js';
import { issues, selection } from './state.js';

export function renderDetail() {
  $('detail').hidden = !selection;
  if (!selection) return;
  const { who, statuses, label, only } = selection;
  const list = issues
    .filter((i) => (!who || i.assignee === who) && (!statuses || statuses.includes(i.status)) && (!only || only(i)))
    .sort((a, b) => new Date(b.updated) - new Date(a.updated));
  $('detail-title').textContent = `${label} (${list.length})`;
  $('issues').replaceChildren(
    el('thead', {}, el('tr', {}, ...['Key', 'Summary', 'Type', 'Priority', 'Status', 'Assignee', 'Updated'].map((h) => el('th', {}, h)))),
    el('tbody', {}, ...list.map((i) => el('tr', {},
      el('td', {}, el('a', { href: i.url, target: '_blank', rel: 'noopener noreferrer' }, i.key)),
      el('td', { dir: 'auto' }, i.summary),
      el('td', {}, i.type),
      el('td', {}, i.priority),
      el('td', { className: 'status-name' }, dot(stageOf(i)), i.status),
      el('td', { dir: 'auto' }, i.assignee),
      el('td', {}, new Date(i.updated).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }))))),
  );
}
