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

export const setIssues = (value) => { issues = value; };
export const setSprints = (value) => { sprints = value; };
export const setMembers = (value) => { members = value; };
export const setTags = (value) => { tags = value; };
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
