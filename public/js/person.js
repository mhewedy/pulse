// The popup behind a name: Jira details, role and note.
import { $, el, countBy } from './dom.js';
import { get, put } from './api.js';
import { issues, tags, allGroups, setTags, render } from './state.js';

let editing = null; // username shown in the dialog

const info = (label, value) => [el('dt', {}, label), el('dd', {}, value)];

export async function openPerson(id, name) {
  editing = id;
  $('person-name').textContent = name;
  $('person-role').replaceChildren(el('option', { value: '' }, '—'), ...allGroups().map((g) => el('option', { value: g.name }, g.name)));
  $('person-role').value = tags[id]?.group ?? '';
  $('person-note').value = tags[id]?.note ?? '';
  $('person-error').textContent = '';

  const mine = issues.filter((i) => i.assigneeId === id);
  const inSprint = [...countBy(mine, 'status')].map(([status, n]) => `${status} ${n}`).join(', ');
  const base = [...info('In this sprint', mine.length ? `${mine.length} (${inSprint})` : 'Nothing')];
  $('person-info').replaceChildren(...base, ...info('Jira', 'Loading…'));
  $('person').showModal();

  try {
    const { data } = await get(`/api/user/${encodeURIComponent(id)}`);
    if (editing !== id) return;
    $('person-info').replaceChildren(
      ...info('Username', el('a', { href: data.url, target: '_blank', rel: 'noopener noreferrer' }, data.username)),
      ...info('Email', data.email || '—'),
      ...info('Account', data.active ? 'Active' : 'Inactive'),
      ...info('Time zone', data.timeZone || '—'),
      ...info('Open in all Jira', `${data.openIssues} issues`),
      ...base);
  } catch (e) {
    if (editing === id) $('person-info').replaceChildren(...base, ...info('Jira', e.message));
  }
}

$('person-cancel').onclick = () => $('person').close();
$('person-form').onsubmit = async (event) => {
  event.preventDefault();
  try {
    const body = await put(`/api/people/${encodeURIComponent(editing)}`, {
      role: $('person-role').value,
      note: $('person-note').value,
      name: $('person-name').textContent,
      jiraKey: issues.find((i) => i.assigneeId === editing)?.assigneeKey ?? tags[editing]?.jiraKey,
    });
    setTags(body.data);
    $('person').close();
    render();
  } catch (e) {
    $('person-error').textContent = `Not saved. ${e.message}`;
  }
};
