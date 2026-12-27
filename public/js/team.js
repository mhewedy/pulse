// The team: which group each person in the sprint belongs to. A group says which stages its people
// work on, and that decides who gets a ⚠. DEV and QA are always there; others are made up here.
import { $, el, avatar, shortName } from './dom.js';
import { put } from './api.js';
import { issues, tags, tagsRead, hiddenIds, groups, setTags, setGroups, render } from './state.js';
import { ORDER, FORBIDDEN } from './rules.js';

const WORKS = [['DEV', 'Dev stages'], ['QA', 'QA stages'], ['', 'Any stage']];
let made = []; // the made-up groups as the box has them, not yet saved
let picked = new Map(); // username to group, for those changed in the box
let first = ''; // the project whose Board is waiting for its team
let drawn = ''; // the people listed there

// Those holding something in this sprint, without the people hidden in this project.
const inSprint = () => [...new Map(issues.filter((i) => i.assigneeId && !hiddenIds.has(i.assigneeId))
  .map((i) => [i.assigneeId, i])).values()];
const loose = () => inSprint().filter((i) => !tags[i.assigneeId]?.group);
const kind = (on) => (on || 'any').toLowerCase();
const groupOf = (id) => (picked.has(id) ? picked.get(id) : tags[id]?.group ?? '');
const listed = () => [{ name: 'DEV', on: 'DEV' }, { name: 'QA', on: 'QA' }, ...made];

// The statuses a group's people may hold without a ⚠.
const statusesOf = (on) => (on ? ORDER.filter((s) => !FORBIDDEN[on].includes(s)).join(', ') : 'Any status, never flagged');

const choose = (name, value, onchange) => el('select', { ariaLabel: name, onchange },
  ...WORKS.map(([on, label]) => el('option', { value: on, selected: on === value }, label)));

function drawGroups() {
  $('team-groups').replaceChildren(...listed().map((group, at) => el('div', { className: 'team-group' },
    el('div', { className: 'team-line' },
      el('span', { className: `role ${kind(group.on)}` }, group.name),
      ...(at < 2 ? [el('span', { className: 'team-end muted' }, WORKS.find(([on]) => on === group.on)[1])] : [
        choose(`What ${group.name} works on`, group.on, (event) => { group.on = event.target.value; drawGroups(); drawPeople(); }),
        el('button', {
          type: 'button', className: 'link', ariaLabel: `Remove the group ${group.name}`,
          onclick: () => {
            made = made.filter((g) => g !== group);
            for (const i of inSprint()) if (groupOf(i.assigneeId) === group.name) picked.set(i.assigneeId, '');
            drawGroups();
            drawPeople();
          },
        }, 'Remove')])),
    el('small', { className: 'muted' }, statusesOf(group.on)))));
}

function drawPeople() {
  // Those still to be placed come first, and stay where they are while being placed.
  const people = inSprint().sort((a, b) => Boolean(tags[a.assigneeId]?.group) - Boolean(tags[b.assigneeId]?.group)
    || a.assignee.localeCompare(b.assignee));
  const waiting = people.filter((i) => !groupOf(i.assigneeId)).length;
  $('team-count').textContent = `People in this sprint${waiting ? ` · ${waiting} without a group` : ''}`;
  $('team-people').replaceChildren(...people.map((i) => {
    const id = i.assigneeId;
    const group = groupOf(id);
    const select = el('select', { ariaLabel: `Group of ${i.assignee}`, onchange: () => { picked.set(id, select.value); drawPeople(); $('team-people').querySelector(`[data-id="${CSS.escape(id)}"]`)?.focus(); } },
      el('option', { value: '' }, 'Choose…'),
      ...listed().map((g) => el('option', { value: g.name, selected: g.name === group }, g.name)));
    select.dataset.id = id;
    if (!group) select.className = 'need';
    return el('div', { className: 'team-line' }, avatar(i.assignee, listed().find((g) => g.name === group)?.on),
      el('bdi', {}, shortName(i.assignee)), select);
  }));
}

// The groups and people as saved, with nothing picked yet.
function fill(about) {
  made = groups.map((g) => ({ ...g }));
  picked = new Map();
  $('team-about').textContent = about;
  $('team-new').hidden = true;
  $('team-error').textContent = '';
  drawGroups();
  drawPeople();
}

const gated = () => $('team-first').contains($('team-body'));
const people = () => inSprint().map((i) => i.assigneeId).sort().join();
const seenAt = (project) => `dashboard.team-seen.${project}`;
const markSeen = (project) => { try { localStorage.setItem(seenAt(project), '1'); } catch {} };

export function openTeam() {
  $('team-title').textContent = 'Your team';
  $('team-later').textContent = 'Cancel';
  $('team-save').textContent = 'Save';
  fill(`${$('project').selectedOptions[0]?.textContent ?? ''} · groups tell Pulse who should hold a task`);
  $('team').showModal();
  $('team-people').querySelector('select')?.focus();
}

// The first visit to a project's Board asks about the team in the Board's place.
function gate(project) {
  first = project;
  drawn = people();
  $('team-first').append($('team-body'));
  $('view-board').classList.add('first-team');
  $('team-title').textContent = 'One thing before your board';
  $('team-later').textContent = 'Skip for now';
  $('team-save').textContent = 'Save and show the board';
  fill('Who does what? Pulse uses this to spot tasks held by the wrong person.');
  $('team-people').querySelector('select')?.focus();
}

function ungate() {
  $('team').append($('team-body'));
  $('view-board').classList.remove('first-team');
}

// Saved or skipped: the box closes, or the Board takes its place.
function done() {
  if (!gated()) return $('team').close();
  markSeen(first);
  ungate();
}

function addGroup() {
  const name = $('team-name').value.trim();
  if (!name) return $('team-name').focus();
  if (listed().some((g) => g.name.toLowerCase() === name.toLowerCase())) {
    $('team-error').textContent = `There is already a group called ${name}.`;
    return;
  }
  made.push({ name, on: $('team-on').value });
  $('team-error').textContent = '';
  $('team-new').hidden = true;
  drawGroups();
  drawPeople();
  $('team-add').focus();
}

$('team-button').onclick = () => openTeam();
$('team-add').onclick = () => {
  $('team-new').hidden = false;
  $('team-name').value = '';
  $('team-on').replaceChildren(...WORKS.map(([on, label]) => el('option', { value: on }, label)));
  $('team-name').focus();
};
$('team-add-go').onclick = addGroup;
// Enter in the name adds the group; it must not also save and close the box.
$('team-name').onkeydown = (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  event.stopPropagation();
  addGroup();
};
$('team-later').onclick = () => {
  done();
  render();
};
// In a box, Enter presses Save by itself; in the Board's place it is asked to here.
$('team-form').onkeydown = (event) => {
  if (event.key !== 'Enter' || event.repeat || !gated() || !event.target.matches('select')) return;
  event.preventDefault();
  $('team-form').requestSubmit();
};
$('team-form').onsubmit = async (event) => {
  event.preventDefault();
  try {
    if (JSON.stringify(made) !== JSON.stringify(groups)) {
      const { data } = await put('/api/groups', { groups: made });
      setGroups(data.groups);
      setTags(data.people);
    }
    for (const issue of inSprint()) {
      const id = issue.assigneeId;
      if (!picked.has(id) || picked.get(id) === (tags[id]?.group ?? '')) continue;
      const { data } = await put(`/api/people/${encodeURIComponent(id)}`, {
        role: picked.get(id), note: tags[id]?.note ?? '', name: issue.assignee, jiraKey: issue.assigneeKey,
      });
      setTags(data);
    }
    done();
  } catch (e) {
    $('team-error').textContent = `Not saved. ${e.message}`;
  }
  render();
};

// The button says how many are still to be placed, and stands out while there are any.
export function renderTeam() {
  const project = $('project').value;
  const waiting = tagsRead ? loose().length : 0;
  $('team-button').textContent = waiting ? `👥 Set up team · ${waiting} left` : '👥 Team';
  $('team-button').classList.toggle('due', waiting > 0);
  const ready = tagsRead && project && issues.length > 0 && issues[0].key.startsWith(`${project}-`);
  // The tour shows the Board itself.
  const touring = Boolean(document.querySelector('#tour[open]'));
  if (gated()) {
    if (!ready || project !== first || touring) return ungate();
    if (drawn !== people()) { drawn = people(); drawPeople(); }
    return;
  }
  if (!ready || touring || $('view-board').hidden) return;
  try {
    if (localStorage.getItem(seenAt(project))) return;
  } catch {
    return; // With nothing remembered it would ask at every visit.
  }
  if (!waiting) return markSeen(project);
  gate(project);
}
