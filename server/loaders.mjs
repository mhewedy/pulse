// What the dashboard reads from Jira.
import { jira, cached } from './jira.mjs';
import { connection } from './settings.mjs';
import { askNew, askFor } from './fields.mjs';
import { readSetting, writeSetting } from './db.mjs';

export async function loadProjects() {
  const projects = await jira('/rest/api/2/project');
  return projects.map(({ key, name }) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name));
}

// People in the project's Contributor and Developers roles. Groups and "[X]" (left) accounts are skipped.
export async function loadMembers(project) {
  // Only a project's administrators may list it. For anyone else the list is just left out.
  const roles = await jira(`/rest/api/2/project/${project}/role`).catch((e) => {
    if (!e.denied) throw e;
    return {};
  });
  const members = new Map();
  for (const role of ['Contributor', 'Developers']) {
    if (!roles[role]) continue;
    const { actors = [] } = await jira(new URL(roles[role]).pathname);
    for (const { type, name, displayName } of actors) {
      if (type === 'atlassian-user-role-actor' && !displayName.includes('[X]')) members.set(name, { id: name, name: displayName });
    }
  }
  return [...members.values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function pages(path) {
  const all = [];
  let page;
  do {
    page = await jira(`${path}${path.includes('?') ? '&' : '?'}startAt=${all.length}&maxResults=50`);
    all.push(...page.values);
  } while (!page.isLast && page.values.length);
  return all;
}

// A project can have several scrum boards that share sprints, so merge them by id.
export async function loadSprints(project) {
  const boards = await pages(`/rest/agile/1.0/board?type=scrum&projectKeyOrId=${project}`);
  const sprints = new Map();
  for (const board of boards) {
    for (const { id, name, state, startDate, endDate } of await pages(`/rest/agile/1.0/board/${board.id}/sprint`)) {
      sprints.set(id, { id, name, state, startDate, endDate });
    }
  }
  return [...sprints.values()].sort((a, b) => a.id - b.id);
}

// Where a new sprint goes: the board of the latest one, or the project's first scrum board.
export async function sprintBoard(project) {
  const boards = await pages(`/rest/agile/1.0/board?type=scrum&projectKeyOrId=${project}`);
  if (boards.length < 2) return boards[0]?.id;
  const ours = new Set(boards.map((b) => b.id));
  let latest;
  for (const board of boards) {
    for (const { id, originBoardId } of await pages(`/rest/agile/1.0/board/${board.id}/sprint`)) {
      if (ours.has(originBoardId) && !(latest?.id > id)) latest = { id, originBoardId };
    }
  }
  return latest?.originBoardId ?? boards[0].id;
}

export async function loadIssues(project, sprintId) {
  // A sprint can hold issues from other projects; keep only the chosen one.
  const jql = encodeURIComponent(`project = "${project}"`);
  const all = [];
  let page;
  do {
    page = await jira(
      `/rest/agile/1.0/sprint/${sprintId}/issue?startAt=${all.length}&maxResults=100` +
        `&jql=${jql}&fields=summary,assignee,status,issuetype,priority,updated,subtasks,parent,fixVersions`,
    );
    all.push(...page.issues);
  } while (all.length < page.total && page.issues.length);
  return all.map(asIssue);
}

const asIssue = ({ key, fields: f }) => ({
  key,
  url: `${connection().url}/browse/${key}`,
  summary: f.summary,
  assignee: f.assignee?.displayName ?? 'Unassigned',
  assigneeId: f.assignee?.name ?? null,
  assigneeKey: f.assignee?.key ?? null,
  status: f.status.name,
  category: f.status.statusCategory?.key,
  type: f.issuetype.name,
  subtask: Boolean(f.issuetype.subtask),
  parent: f.parent?.key ?? null,
  priority: f.priority?.name ?? '',
  updated: f.updated,
  versions: (f.fixVersions ?? []).map(({ id, name, releaseDate, released }) => ({ id, name, releaseDate: releaseDate ?? null, released: Boolean(released) })),
  subtasks: (f.subtasks ?? []).map(({ fields }) => ({ status: fields.status.name, category: fields.status.statusCategory?.key })),
});

// The sprint field is text such as "...Sprint@1a[id=12,state=CLOSED,name=Sprint 12,...]". An issue
// carried over names several; the one still to be done counts, else the latest.
function sprintOf(entries) {
  const all = (entries ?? []).map((e) => (typeof e === 'string'
    ? { state: e.match(/[\[,]state=(\w+)/)?.[1], name: e.match(/[\[,]name=(.*?)(?=,\w+=|\]$)/)?.[1] }
    : { state: e.state, name: e.name }));
  return (all.filter((s) => s.state?.toUpperCase() !== 'CLOSED').at(-1) ?? all.at(-1))?.name ?? null;
}

// What Jira or the pipeline writes onto a Change, found by field name. A field an installation
// does not have is simply not shown.
const ON_CHANGE = { rfc: /^rfc (no\.?|number)$/i, number: /^change number$/i, build: /^build id$/i, buildStatus: /^build status$/i };

const textOf = (value) => [value].flat().map((v) => v?.value ?? v?.name ?? v ?? '').join(', ').trim();

function changeFacts(issue, ids) {
  const has = (name) => textOf(issue.fields[ids[name]]);
  // The builds arrive as wiki links, "[82|https://...]"; anything else is shown as it is.
  const links = [...has('build').matchAll(/\[([^|\]]*)\|(https?:\/\/[^\]\s]+)\]/g)].map(([, id, url]) => ({ id, url }));
  return {
    description: issue.fields.description ?? '',
    rfc: has('rfc') || has('number'),
    builds: links.length || !has('build') ? links : [{ id: has('build'), url: null }],
    buildStatus: has('buildStatus'),
  };
}

const isChangeType = (name) => /^change( request)?$/i.test(name);

// Everything in the versions not yet released, whichever sprint it is in, if any.
export const loadReleaseIssues = (project) => releaseSearch(`project = "${project}" AND fixVersion in unreleasedVersions("${project}")`);

// The Changes a released version went out with. Asked for one version at a time, when its card is open.
export const loadReleaseChanges = async (project, version) =>
  (await releaseSearch(`project = "${project}" AND fixVersion = ${version}`)).filter((i) => isChangeType(i.type));

async function releaseSearch(query) {
  const fields = await jira('/rest/api/2/field');
  const sprintField = fields.find((f) => f.schema?.custom === 'com.pyxis.greenhopper.jira:gh-sprint')?.id;
  const ids = Object.fromEntries(Object.entries(ON_CHANGE).map(([name, like]) => [name, fields.find((f) => like.test(f.name))?.id]));
  const extra = [sprintField, ...Object.values(ids)].filter(Boolean).map((id) => `,${id}`).join('');
  const jql = encodeURIComponent(query);
  const all = [];
  let page;
  do {
    page = await jira(`/rest/api/2/search?jql=${jql}&startAt=${all.length}&maxResults=100` +
      `&fields=summary,description,assignee,status,issuetype,priority,updated,subtasks,parent,fixVersions${extra}`);
    all.push(...page.issues);
  } while (all.length < page.total && page.issues.length);
  return all.map((issue) => ({
    ...asIssue(issue),
    sprintName: sprintOf(issue.fields[sprintField]),
    // Only a Change's text and facts are used, and the others' would only make the answer bigger.
    ...(isChangeType(issue.fields.issuetype.name) ? changeFacts(issue, ids) : {}),
  }));
}

// The page fills these itself; Jira fills the reporter.
const OURS = new Set(['project', 'issuetype', 'summary', 'description', 'fixVersions', 'reporter']);

// The id of what a field holds, as its list names it: both levels of a two-level one.
const pickedIn = (had) => {
  const [one] = [had].flat();
  return one?.child ? `${one.id}:${one.child.id}` : one?.id;
};

// What an issue holds in a field, as the form's own box takes it; empty when the box cannot show it.
function heldIn(ask, had) {
  if (had === null || had === undefined) return '';
  if (ask.choices) {
    const id = pickedIn(had);
    return ask.choices.some((c) => c.id === id) ? id : '';
  }
  if (ask.kind === 'objects') return [had].flat().filter((v) => typeof v === 'string').join(', ');
  if (ask.kind === 'datetime') {
    // Jira's time with its zone, as the local time the box shows.
    const at = new Date(had);
    return Number.isNaN(at.getTime()) ? '' : new Date(at - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  }
  return ['text', 'textarea', 'date', 'number'].includes(ask.kind) && typeof had !== 'object' ? String(had) : '';
}

// Any value of a field as words, for one that is shown but not changed here.
const inWords = (had) => [had].flat().map((v) => (v && typeof v === 'object'
  ? [v.name ?? v.value ?? v.displayName ?? v.key, v.child?.value].filter(Boolean).join(' – ') : v))
  .filter((v) => v !== null && v !== undefined && v !== '').join(', ');

// One Change as it is now: its text, and what it holds in each field of the form. A field Jira will not
// let be edited now, or one whose value the box cannot show, is locked and only shown.
export async function loadChange(key, form) {
  const asked = ['summary', 'description', 'issuetype', ...form.map((f) => f.id)];
  const issue = await jira(`/rest/api/2/issue/${key}?fields=${asked.join(',')}&expand=editmeta`, -6, 120_000);
  if (!/^change( request)?$/i.test(issue.fields.issuetype.name)) throw new Error(`${key} is not a Change.`);
  const editable = issue.editmeta?.fields ?? {};
  return {
    summary: issue.fields.summary,
    description: issue.fields.description ?? '',
    fields: form.map((f) => {
      const had = issue.fields[f.id];
      const ask = editable[f.id] && askNew(f.id, editable[f.id]);
      const offered = ask || f;
      const value = heldIn(offered, had);
      const words = inWords(had);
      // Only one of several could be shown, and picking another would drop the rest.
      const hidden = words !== '' && (value === '' || (offered.kind === 'many' && had.length > 1));
      return { ...offered, usual: f.usual, required: Boolean(editable[f.id]?.required), value, locked: !ask || hidden, ...(hidden ? { shown: words } : {}) };
    }),
  };
}

// What a field starts with: what the last Change had, where that is a choice rather than something written.
function startWith(ask, had) {
  if (ask.kind === 'objects') return [had].flat().filter((v) => typeof v === 'string').join(', ');
  if (ask.kind !== 'one' && ask.kind !== 'many') return '';
  const id = pickedIn(had);
  return ask.choices.some((c) => c.id === id) ? id : '';
}

// The kinds of Change a project makes, from the recent ones: "API Change - x" is "API Change". The pair
// the last release with two of them had comes first, as that is what a release usually gets.
function kindsIn(changes) {
  const kind = (summary) => summary.split(' - ')[0].trim();
  const releases = {};
  for (const { fields } of changes) {
    for (const version of fields.fixVersions ?? []) (releases[version.id] ??= []).push(kind(fields.summary));
  }
  const found = Object.entries(releases).sort((a, b) => b[0] - a[0]).map(([, names]) => [...new Set(names)]).find((n) => n.length > 1);
  if (!found) return null;
  const others = changes.filter((c) => c.fields.summary.includes(' - ')).map((c) => kind(c.fields.summary));
  return [...new Set([...found.slice(0, 2).sort(), ...others])].slice(0, 4);
}

// What creating a Change takes here: its issue type, the fields its screen has, and how the last one was filled.
export async function loadChangeForm(project) {
  // Four reads in a row often meet Jira's rate limit, so each may be told to wait more often than usual
  // (starting below 1 allows that many more tries).
  const read = (path) => jira(path, -6, 120_000);
  const base = `/rest/api/2/issue/createmeta/${project}/issuetypes`;
  const types = (await read(`${base}?maxResults=100`)).values;
  const type = types.find((t) => /^change$/i.test(t.name)) ?? types.find((t) => /^change request$/i.test(t.name));
  if (!type) return { problem: 'This project has no issue type named Change.' };
  const all = [];
  let page;
  do {
    page = await read(`${base}/${type.id}?startAt=${all.length}&maxResults=100`);
    all.push(...page.values);
  } while (!page.isLast && page.values.length);
  if (!all.some((f) => f.fieldId === 'fixVersions')) {
    return { problem: `Jira's screen for creating a ${type.name} has no Fix Version field, so it cannot be tied to a release.` };
  }
  const offered = all.filter((f) => !OURS.has(f.fieldId)).map((f) => ({ f, ask: askNew(f.fieldId, f) }));
  const needed = ({ f }) => f.required && !f.hasDefaultValue;
  const unfillable = offered.filter((o) => needed(o) && !o.ask).map((o) => o.f.name);
  if (unfillable.length) {
    return { problem: `Jira also requires ${unfillable.join(', ')}, which cannot be filled in here. Create the ${type.name} in Jira.` };
  }
  const usable = offered.filter((o) => o.ask);
  const jql = `project = ${project} AND issuetype = ${type.id} ORDER BY created DESC`;
  const found = (await read(`/rest/api/2/search?jql=${encodeURIComponent(jql)}&maxResults=10&fields=${['summary', 'fixVersions', ...usable.map((o) => o.ask.id)].join(',')}`)).issues;
  const last = found[0]?.fields ?? {};
  return {
    type: type.id,
    kinds: kindsIn(found),
    fields: usable.map((o) => ({
      ...o.ask,
      required: needed(o),
      usual: needed(o) || [last[o.ask.id]].flat().some((v) => v != null && v !== ''),
      // The Service is the project's own, so it is looked for further back when the last Change has none.
      value: startWith(o.ask, o.ask.kind === 'objects'
        ? found.map((c) => c.fields[o.ask.id]).find((v) => [v].flat().some(Boolean)) : last[o.ask.id]),
    })),
  };
}

// The project's versions, the archived ones left out.
export async function loadVersions(project) {
  const all = await jira(`/rest/api/2/project/${project}/versions`);
  return all.filter((v) => !v.archived).map(({ id, name, description, releaseDate, released }) => ({ id, name, description: description ?? '', releaseDate: releaseDate ?? null, released: Boolean(released),
    url: `${connection().url}/projects/${project}/versions/${id}` }));
}

export async function loadUser(username) {
  const user = await jira(`/rest/api/2/user?username=${encodeURIComponent(username)}`);
  const jql = encodeURIComponent(`assignee = ${JSON.stringify(username)} AND statusCategory != Done`);
  const open = await jira(`/rest/api/2/search?maxResults=0&jql=${jql}`);
  return {
    username: user.name,
    email: user.emailAddress ?? '',
    active: user.active,
    timeZone: user.timeZone ?? '',
    openIssues: open.total,
    url: `${connection().url}/secure/ViewProfile.jspa?name=${encodeURIComponent(user.name)}`,
  };
}

// For each issue, most recent first: who it was assigned to (then whoever opened it), the statuses
// it has left, and when its status and its assignee last changed.
export async function loadHistory(keys) {
  const jql = encodeURIComponent(`key in (${keys.join(',')})`);
  const { issues } = await jira(`/rest/api/2/search?jql=${jql}&expand=changelog&fields=reporter&maxResults=100`);
  return Object.fromEntries(issues.map(({ key, changelog, fields }) => {
    const changes = (changelog?.histories ?? [])
      .flatMap((h) => h.items.map((item) => ({ ...item, at: Date.parse(h.created) })))
      .reverse();
    const assignments = changes.filter((c) => c.field === 'assignee');
    const moves = changes.filter((c) => c.field === 'status');
    return [key, {
      people: assignments
        .flatMap((c) => [{ key: c.to, name: c.toString }, { key: c.from, name: c.fromString }])
        .concat({ key: fields.reporter?.key, name: fields.reporter?.displayName, opened: true })
        .filter((p) => p.key),
      statuses: moves.map((c) => c.fromString),
      statusAt: moves[0]?.at ?? null,
      assignedAt: assignments[0]?.at ?? null,
    }];
  }));
}

// The branch is a plain text field to Jira's API; the list in Jira's own screen is not offered to it.
// So the ones the project's recent Changes used are offered, newest first.
async function usedBefore(project, id) {
  const jql = encodeURIComponent(`project = "${project}" AND cf[${id.replace('customfield_', '')}] is not EMPTY ORDER BY created DESC`);
  const { data } = await cached(`used ${project} ${id}`, 3_600_000, async () => {
    const { issues } = await jira(`/rest/api/2/search?jql=${jql}&fields=${id}&maxResults=50`, -6, 120_000);
    return [...new Set(issues.map((i) => i.fields[id]).filter((v) => typeof v === 'string' && v.trim()))];
  });
  return data;
}

// The moves open to one Change, each with the fields its step shows. Required ones must be filled
// here or in Jira; the others are offered, and left as they are when nothing is typed.
// As last offered to a Change of this project in this status, to be shown while Jira is asked.
const changeShape = (key, status) => `change-moves ${connection().url} ${key.split('-')[0]}|${status}`;

export const rememberedChangeMoves = (key, status) => JSON.parse(readSetting(changeShape(key, status)) || 'null');

export async function loadChangeMoves(key, status) {
  const { transitions } = await jira(`/rest/api/2/issue/${key}/transitions?expand=transitions.fields`, -6, 120_000);
  const moves = transitions.map(({ id, name, to, fields = {} }) => {
    const all = Object.entries(fields).map(([field, f]) => ({ ask: askNew(field, f) ?? askFor(field, f), required: Boolean(f.required && !f.hasDefaultValue) }));
    return { id, name, to: to.name, inJira: all.some((a) => a.required && !a.ask), fields: all.filter((a) => a.ask).map((a) => ({ ...a.ask, required: a.required })) };
  });
  // What the Change holds already is filled in.
  const ids = new Set(moves.flatMap((m) => m.fields.map((f) => f.id)));
  if (ids.size) {
    const { fields } = await jira(`/rest/api/2/issue/${key}?fields=${[...ids].join(',')}`, -6, 120_000);
    for (const ask of moves.flatMap((m) => m.fields)) ask.value = heldIn(ask, fields[ask.id]);
  }
  for (const ask of moves.flatMap((m) => m.fields)) {
    // Without the list the field can still be typed, so a failure here is not one for the move.
    if (ask.kind === 'text' && /branch/i.test(ask.name)) ask.suggest = await usedBefore(key.split('-')[0], ask.id).catch(() => []);
  }
  // What this Change holds already is its own, so it is not remembered for the others.
  if (status) writeSetting(changeShape(key, status), JSON.stringify(moves, (name, v) => (name === 'value' ? undefined : v)));
  return moves;
}

// The buttons Jira's plugins put on an issue's page, which are not status moves. A ScriptRunner one
// calls an address of its own, so it can be pressed from here; an Automation rule is pressed in Jira.
export async function loadButtons(key) {
  const { url } = connection();
  const base = new URL(url).pathname.replace(/\/$/, '');
  const { operations } = await jira(`/rest/api/2/issue/${key}?fields=status&expand=operations`, -6, 120_000);
  const found = new Map();
  const walk = ({ links = [], groups = [] } = {}) => {
    for (const { id, label, href } of links) {
      if (!id || !label || !href) continue;
      // Only an address on this Jira is ever called.
      const to = new URL(href, url);
      if (to.origin !== new URL(url).origin || !to.pathname.startsWith(`${base}/rest/`)) continue;
      const path = to.pathname.slice(base.length);
      const run = path.startsWith('/rest/scriptrunner/latest/custom/');
      if (run || path.startsWith('/rest/cb-automation/')) found.set(id, { id, label, run, path: path + to.search });
    }
    for (const group of groups) walk(group);
  };
  for (const group of operations?.linkGroups ?? []) walk(group);
  return [...found.values()];
}

// Kept for a minute, and not saved, as are the moves.
export const changeButtons = async (key) => (await cached(`moves buttons ${key}`, 60_000, () => loadButtons(key))).data;

// The status moves Jira offers. A move with a required field has to be made in Jira itself, except
// when the only one is Resolution: then its choices come along, to be picked here.
export const movesFrom = (transitions) => transitions.map(({ id, name, to, fields = {} }) => {
  const required = Object.entries(fields).filter(([, f]) => f.required && !f.hasDefaultValue);
  const choices = required.length === 1 && required[0][0] === 'resolution' ? required[0][1].allowedValues : null;
  // Jira can insist on a fix version without marking it as required, so offer it with such a move.
  const versions = choices && fields.fixVersions?.allowedValues?.filter((v) => !v.archived);
  const named = (list) => list.map((c) => ({ id: c.id, name: c.name }));
  return {
    id,
    name,
    to: to.name,
    needsFields: required.length > 0,
    ...(choices?.length ? { resolutions: named(choices) } : {}),
    ...(versions?.length ? { versions: named(versions).reverse() } : {}),
  };
});

const shape = (project, type, status) => `moves ${connection().url} ${project} ${type}|${status}`;

// What was last offered to each of these types in this status: { type: moves }.
export function rememberedMoves(project, status, types) {
  const found = types.map((type) => [type, readSetting(shape(project, type, status))]);
  return Object.fromEntries(found.filter(([, saved]) => saved).map(([type, saved]) => [type, JSON.parse(saved)]));
}

// The moves for each of up to 100 issues. Two issues of the same type and status can be offered
// different moves, so each is asked about, all in one search. The search leaves out what a move
// requires; that belongs to the move, so one issue offering it is read to find out.
export async function loadMoves(keys) {
  const jql = encodeURIComponent(`key in (${keys.join(',')})`);
  const { issues } = await jira(`/rest/api/2/search?jql=${jql}&fields=issuetype,status,fixVersions&expand=transitions&maxResults=100`);

  const known = new Map(); // "type|move id": the move with its fields
  const result = {};
  for (const { key, fields, transitions = [] } of issues) {
    const named = (t) => `${fields.issuetype.name}|${t.id}`;
    if (transitions.some((t) => !known.has(named(t)))) {
      const full = await jira(`/rest/api/2/issue/${key}/transitions?expand=transitions.fields`);
      for (const t of full.transitions) known.set(named(t), t);
    }
    result[key] = movesFrom(transitions.map((t) => known.get(named(t)) ?? t));
    // Remembered for the next issue of this type in this status, to be shown while Jira is asked.
    if (fields.status) writeSetting(shape(key.split('-')[0], fields.issuetype.name, fields.status.name), JSON.stringify(result[key]));
    // An issue that has a fix version keeps it, so none is asked for.
    if (fields.fixVersions?.length) for (const move of result[key]) delete move.versions;
  }
  return result;
}

// For each issue in the sprint: since when it has had its status, the status moves it made,
// and who it passed between (oldest first).
export async function loadActivity(project, sprintId) {
  const jql = encodeURIComponent(`sprint = ${sprintId} AND project = "${project}"`);
  const all = [];
  let page;
  do {
    // Jira is slow to send change history, and nothing on the page waits for it, so it gets longer than usual.
    page = await jira(`/rest/api/2/search?jql=${jql}&startAt=${all.length}&maxResults=100&expand=changelog&fields=status,created,assignee,reporter`, 1, 120_000);
    all.push(...page.issues);
  } while (all.length < page.total && page.issues.length);

  // A change names people by key or display name; tags go by username, so translate where we can.
  const usernames = new Map();
  for (const { fields, changelog } of all) {
    for (const user of [fields.assignee, fields.reporter, ...(changelog?.histories ?? []).map((h) => h.author)]) {
      if (user) usernames.set(user.key, user.name).set(user.displayName, user.name);
    }
  }
  const username = (key, name) => usernames.get(key) ?? usernames.get(name) ?? key ?? '';

  return all.map(({ key, fields, changelog }) => {
    const changes = (changelog?.histories ?? []).flatMap((h) => h.items.map((item) => ({ ...item, at: h.created })));
    const moves = changes.filter((c) => c.field === 'status');
    return {
      key,
      status: fields.status.name,
      created: Date.parse(fields.created),
      since: Date.parse(moves.at(-1)?.at ?? fields.created),
      moves: moves.map((c) => [c.fromString, c.toString, Date.parse(c.at)]),
      handoffs: changes.filter((c) => c.field === 'assignee')
        .map((c) => [username(c.from, c.fromString), username(c.to, c.toString)]),
    };
  });
}

// Statuses that count as finished: the work has passed testing.
const FINISHED = new Set(['Awaiting Release', 'Done']);

// The whole project over time, from every issue's history, as counts per day. Nobody is named:
// the people active on a day are numbers, enough to tell how many there were in a week or month.
// How far each project being read has got: { read, total, waiting }.
export const reading = new Map();

export async function loadStats(project) {
  const far = { read: 0, total: 0, waiting: false };
  reading.set(project, far);
  try {
    return await readStats(project, far);
  } finally {
    reading.delete(project);
  }
}

async function readStats(project, far) {
  const onWait = (waiting) => { far.waiting = waiting; };
  const fields = await jira('/rest/api/2/field', 1, 30_000, onWait);
  const sprintField = fields.find((f) => f.schema?.custom === 'com.pyxis.greenhopper.jira:gh-sprint')?.id;
  const jql = encodeURIComponent(`project = "${project}" ORDER BY created ASC`);
  const all = [];
  let page;
  do {
    // History makes these answers large and slow, so they are given longer than usual.
    page = await jira(`/rest/api/2/search?jql=${jql}&startAt=${all.length}&maxResults=100&expand=changelog&fields=created,status,issuetype${sprintField ? `,${sprintField}` : ''}`, 1, 120_000, onWait);
    all.push(...page.issues);
    Object.assign(far, { read: all.length, total: page.total });
  } while (all.length < page.total && page.issues.length);

  const days = {};
  const on = (date) => (days[date.slice(0, 10)] ??= { created: 0, bugs: 0, finished: 0, changes: 0, people: new Set() });
  const numbers = new Map();
  const sprints = {};
  let finished = 0;

  for (const { fields: f, changelog } of all) {
    const made = on(f.created);
    made.created++;
    made.changes++;
    if (f.issuetype.name === 'Bug') made.bugs++;
    let finishedAt = null;
    for (const history of changelog.histories) {
      const day = on(history.created);
      day.changes++;
      const who = history.author?.name;
      if (who) {
        if (!numbers.has(who)) numbers.set(who, numbers.size);
        day.people.add(numbers.get(who));
      }
      // The first time it passed; one that later went back is not finished.
      if (history.items.some((i) => i.field === 'status' && FINISHED.has(i.toString))) finishedAt ??= history.created;
    }
    const done = FINISHED.has(f.status.name);
    if (done) {
      finished++;
      on(finishedAt ?? f.created).finished++;
    }
    // The sprint field is text such as "...Sprint@1a[id=12,rapidViewId=3,...]".
    for (const entry of f[sprintField] ?? []) {
      const id = typeof entry === 'string' ? entry.match(/[\[,]id=(\d+)/)?.[1] : entry?.id;
      if (!id) continue;
      sprints[id] ??= { issues: 0, finished: 0 };
      sprints[id].issues++;
      if (done) sprints[id].finished++;
    }
  }
  return {
    total: all.length,
    finished,
    first: all[0]?.fields.created ?? null,
    sprints,
    days: Object.fromEntries(Object.entries(days).map(([date, d]) => [date, { ...d, people: [...d.people] }])),
  };
}
