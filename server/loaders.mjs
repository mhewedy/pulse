// What the dashboard reads from Jira.
import { JIRA } from './config.mjs';
import { jira } from './jira.mjs';

export async function loadProjects() {
  const projects = await jira('/rest/api/2/project');
  return projects.map(({ key, name }) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name));
}

// People in the project's Contributor and Developers roles. Groups and "[X]" (left) accounts are skipped.
export async function loadMembers(project) {
  const roles = await jira(`/rest/api/2/project/${project}/role`);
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
    for (const { id, name, state } of await pages(`/rest/agile/1.0/board/${board.id}/sprint`)) {
      sprints.set(id, { id, name, state });
    }
  }
  return [...sprints.values()].sort((a, b) => a.id - b.id);
}

export async function loadIssues(project, sprintId) {
  // A sprint can hold issues from other projects; keep only the chosen one.
  const jql = encodeURIComponent(`project = "${project}"`);
  const all = [];
  let page;
  do {
    page = await jira(
      `/rest/agile/1.0/sprint/${sprintId}/issue?startAt=${all.length}&maxResults=100` +
        `&jql=${jql}&fields=summary,assignee,status,issuetype,priority,updated,subtasks`,
    );
    all.push(...page.issues);
  } while (all.length < page.total && page.issues.length);
  return all.map(({ key, fields: f }) => ({
    key,
    url: `${JIRA}/browse/${key}`,
    summary: f.summary,
    assignee: f.assignee?.displayName ?? 'Unassigned',
    assigneeId: f.assignee?.name ?? null,
    assigneeKey: f.assignee?.key ?? null,
    status: f.status.name,
    category: f.status.statusCategory?.key,
    type: f.issuetype.name,
    priority: f.priority?.name ?? '',
    updated: f.updated,
    subtasks: (f.subtasks ?? []).map(({ fields }) => ({ status: fields.status.name, category: fields.status.statusCategory?.key })),
  }));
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
    url: `${JIRA}/secure/ViewProfile.jspa?name=${encodeURIComponent(user.name)}`,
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

// The status moves Jira offers. A move with a required field has to be made in Jira itself.
export const movesFrom = (transitions) => transitions.map(({ id, name, to, fields = {} }) => ({
  id,
  name,
  to: to.name,
  needsFields: Object.values(fields).some((f) => f.required && !f.hasDefaultValue),
}));

export async function loadMoves(key) {
  const { transitions } = await jira(`/rest/api/2/issue/${key}/transitions?expand=transitions.fields`);
  return movesFrom(transitions);
}
