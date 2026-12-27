// What the page currently knows. Other modules read these directly and change them through the setters.
import { $ } from './dom.js';

export let issues = [];
export let sprints = []; // the project's sprints
export let members = []; // everyone in the project, whether or not they hold an issue
export let tags = {}; // role and note by Jira username, from the local database
export let hiddenIds = new Set(); // usernames hidden in this project
export let activity = null; // status changes per issue, which arrive after the issues
export let features = null; // this project's feature words, null until loaded
export let selection = null; // { who, statuses, label, only }: the issue list that is open

// What is shown is Jira's answer with the changes on their way there already applied.
let loaded = []; // as Jira last answered
let readAt = 0; // and when
let changes = []; // reassigns and moves, waiting, failed or just saved

// Whether Jira was read before the change was saved, so its answer may not have it yet.
const ahead = ({ state, savedAt }, at = readAt) => state !== 'saved' || savedAt > at;

// A change being sent, or waiting to be.
export const saving = (issue) => issue.unsaved === 'waiting' || issue.unsaved === 'saving';

function apply(issue, change, at = readAt) {
  const { key, from, to, state, moved, sprint, rename, release } = change;
  // A new issue is no change to one: it is Jira's own once it is there.
  if (change.create || key !== issue.key || !ahead(change, at)) return issue;
  // A new title shows at once; one Jira refused keeps its old title and is marked.
  if (rename) return state === 'failed' ? { ...issue, unsaved: state } : { ...issue, summary: rename.to, unsaved: state === 'saved' ? undefined : state };
  if (release) {
    if (state === 'failed') return { ...issue, unsaved: state };
    const { from: left, to: joined } = release;
    const versions = [...(issue.versions ?? []).filter((v) => v.id !== left?.id && v.id !== joined?.id), ...(joined ? [joined] : [])];
    return { ...issue, versions, unsaved: state === 'saved' ? undefined : state };
  }
  // One on its way out of the sprint is left out altogether; only a refused one is marked.
  if (sprint) return state === 'failed' ? { ...issue, unsaved: state } : issue;
  if (state === 'failed') return { ...issue, unsaved: state, ...(moved && issue.status === from.status ? { status: to.status } : {}) };
  return {
    ...issue,
    unsaved: state === 'saved' ? undefined : state,
    status: to.status === from.status ? issue.status : to.status,
    ...(to.id === from.id ? {} : { assignee: to.who, assigneeId: to.id, assigneeKey: to.key }),
  };
}

function show() {
  const gone = new Set(changes.filter((c) => c.sprint && c.state !== 'failed' && ahead(c) && c.sprint.to !== $('sprint').value)
    .map((c) => c.key));
  issues = loaded.filter((i) => !gone.has(i.key) && !gone.has(i.parent)).map((issue) => changes.reduce((i, c) => apply(i, c), issue));
}

// Issues read apart from the sprint's, with the changes made since then applied to them too.
export const withChanges = (list, at) => list.map((issue) => changes.reduce((i, c) => {
  if (c.key !== i.key || !c.sprint || c.state === 'failed' || !ahead(c, at)) return apply(i, c, at);
  return { ...i, sprintName: c.sprint.to === 'backlog' ? null : c.sprint.name, unsaved: c.state === 'saved' ? undefined : c.state };
}, issue));

export const setIssues = (value, at = Date.now()) => { loaded = value; readAt = at; show(); };
export const setChanges = (value) => { changes = value; show(); };
export const setSprints = (value) => { sprints = value; };
export const setMembers = (value) => { members = value; };
// As saved, a person's role is the name of their group. What the rules go by is the stages that
// group works on, so that is what "role" means on the page, and "group" keeps the name.
let people = {};
export let groups = []; // the made-up ones
export let tagsRead = false;
export const allGroups = () => [{ name: 'DEV', on: 'DEV' }, { name: 'QA', on: 'QA' }, ...groups];
function sortOut() {
  const on = new Map(allGroups().map((g) => [g.name, g.on]));
  tags = Object.fromEntries(Object.entries(people).map(([id, tag]) => [id, { ...tag, group: tag.role, role: on.get(tag.role) ?? '' }]));
}
export const setTags = (value) => { people = value; tagsRead = true; sortOut(); };
export const setGroups = (value) => { groups = value; sortOut(); };
export const setHiddenIds = (value) => { hiddenIds = value; };
export const setActivity = (value) => { activity = value; };
export const setFeatures = (value) => { features = value; };
export const setSelection = (value) => { selection = value; };

// main.js supplies the drawing, so views can ask for it without importing each other.
let draw = () => {};
export const onRender = (fn) => { draw = fn; };
export const render = () => draw();

export function select(who, statuses, label, only) {
  // Clicking the same number again closes its list.
  selection = selection?.label === label ? null : { who, statuses, label, only };
  render();
  if (selection) $('detail').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
