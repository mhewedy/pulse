// A new sprint. It is created in Jira straight away, but not started.
import { $, el } from './dom.js';
import { WEEKEND, phaseOf } from './rules.js';
import { issues, sprints, setSprints, render } from './state.js';
import { post } from './api.js';
import { queue } from './pending.js';

// The server takes this many changes at a time.
const MOST = 50;
const DAY = 86_400_000;
const USUAL_DAYS = 14;

// The last entry of the sprint picker, and of the list a board move offers.
export const NEW_SPRINT = 'new';

export function sprintOptions(list, chosen) {
  return [
    ...list.map((s) => el('option', { value: s.id, selected: s === chosen }, s.state === 'future' ? s.name : `${s.name} (${s.state})`)),
    el('option', { value: NEW_SPRINT }, '+ New sprint…'),
  ];
}

// The date as the date boxes want it, in this machine's time.
const boxDate = (at) => new Date(at).toLocaleDateString('en-CA');
const untagged = (name) => name.replace(/\s*-\s*(current|next)\s*$/i, '');

// The next number after the last sprint's, and the same length, starting when that one ends.
function suggested() {
  const dated = sprints.filter((s) => s.startDate && s.endDate).sort((a, b) => Date.parse(a.endDate) - Date.parse(b.endDate));
  const last = dated.at(-1);
  const named = (last ?? sprints.at(-1))?.name;
  const parts = named && untagged(named).match(/^(.*?)(\d+)(\D*)$/);
  let name = '';
  if (parts) {
    const [, before, , after] = parts;
    const numbers = sprints.map((s) => untagged(s.name).match(/^(.*?)(\d+)(\D*)$/))
      .filter((m) => m && m[1] === before && m[3] === after).map((m) => Number(m[2]));
    name = `${before}${Math.max(...numbers) + 1}${after}`;
  }
  const start = new Date(Math.max(last ? Date.parse(last.endDate) + DAY : 0, Date.now()));
  while (WEEKEND.includes(start.getDay())) start.setDate(start.getDate() + 1);
  const length = last ? Math.round((Date.parse(last.endDate) - Date.parse(last.startDate)) / DAY) : USUAL_DAYS;
  const end = new Date(start);
  end.setDate(end.getDate() + Math.max(length, 1));
  return { name, start: boxDate(start), end: boxDate(end) };
}

// With carry, offers to bring the unfinished issues of the sprint on screen. then(sprint) follows.
export function openSprintForm({ carry = true, then } = {}) {
  const project = $('project').value;
  const current = sprints.find((s) => String(s.id) === $('sprint').value);
  // A sub-task goes wherever its parent goes.
  const left = carry && current ? issues.filter((i) => !i.subtask && phaseOf(i) !== 'done') : [];
  const { name, start, end } = suggested();
  $('sprint-name').value = name.length > 30 ? '' : name;
  $('sprint-start').value = start;
  $('sprint-end').value = end;
  $('sprint-goal').value = '';
  $('sprint-carry').checked = false;
  $('sprint-carry-label').hidden = !left.length;
  $('sprint-carry-text').textContent = `Move the ${left.length} unfinished issue${left.length === 1 ? '' : 's'} of ${current?.name} into it`;
  $('sprint-status').textContent = `Created in Jira straight away, not started, in project ${project}.`;
  const save = $('sprint-save');
  save.disabled = false;
  save.onclick = async () => {
    save.disabled = true;
    const value = { name: $('sprint-name').value, start: $('sprint-start').value, end: $('sprint-end').value, goal: $('sprint-goal').value };
    const moving = $('sprint-carry').checked ? left : [];
    let made;
    try {
      made = (await post(`/api/project/${project}/sprints`, value)).sprint;
    } catch (e) {
      save.disabled = false;
      $('sprint-status').textContent = `Not saved. ${e.message}`;
      return;
    }
    if (project !== $('project').value) return $('sprint-form').close();
    setSprints([...sprints, made]);
    $('sprint').querySelector(`option[value="${NEW_SPRINT}"]`).before(el('option', { value: made.id }, made.name));
    try {
      const to = { to: String(made.id), name: made.name };
      const changes = moving.map((i) => ({ key: i.key, summary: i.summary, url: i.url, sprint: to }));
      for (let n = 0; n < changes.length; n += MOST) await queue(changes.slice(n, n + MOST));
      $('sprint-form').close();
    } catch (e) {
      // The sprint exists, so the button stays off rather than make a second one.
      $('sprint-status').textContent = `The sprint was created, but its issues were not all queued. ${e.message}`;
    }
    then?.(made);
    render();
  };
  $('sprint-form').showModal();
}

$('sprint-cancel').onclick = () => $('sprint-form').close();
