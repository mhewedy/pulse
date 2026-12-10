// Requests that change something: an assignee or status in Jira, or the local database.
import { jira, write, forgetIssues } from './jira.mjs';
import { movesFrom } from './loaders.mjs';
import { ROLES, allPeople, savePerson, hiddenIn, setHidden } from './db.mjs';
import { json, readJson, mayWrite } from './http.mjs';

async function refused(res, reply) {
  const detail = await reply.json().catch(() => ({}));
  const reason = [...(detail.errorMessages ?? []), ...Object.values(detail.errors ?? {})].join(' ');
  const fallback = reply.status === 429 ? 'Rate limit reached; try again in a minute.' : `Jira returned ${reply.status}.`;
  json(res, 502, { error: reason || fallback });
}

export async function moveIssue(req, res, key) {
  if (!mayWrite(req)) return json(res, 403, { error: 'Forbidden' });
  const { from, id } = (await readJson(req).catch(() => null)) ?? {};
  if (typeof from !== 'string' || typeof id !== 'string') return json(res, 400, { error: 'Invalid request' });

  // Read the issue as it is now, so a move is never made from out-of-date information.
  const issue = await jira(`/rest/api/2/issue/${key}?fields=status&expand=transitions.fields`);
  if (issue.fields.status.name !== from) {
    forgetIssues();
    return json(res, 409, { error: `It is now in ${issue.fields.status.name}, not ${from}. Nothing was changed.` });
  }
  const move = movesFrom(issue.transitions ?? []).find((m) => m.id === id);
  if (!move) return json(res, 409, { error: `Jira no longer allows that move from ${from}. Nothing was changed.` });
  if (move.needsFields) return json(res, 409, { error: 'This move needs more details. Make it in Jira.' });

  const reply = await write('POST', `/rest/api/2/issue/${key}/transitions`, { transition: { id: move.id } });
  if (!reply.ok) return refused(res, reply);
  console.log(`Moved ${key} from ${from} to ${move.to}`);
  forgetIssues();
  json(res, 200, { ok: true });
}

export async function assignIssue(req, res, key) {
  if (!mayWrite(req)) return json(res, 403, { error: 'Forbidden' });
  const username = (await readJson(req).catch(() => null))?.username;
  // Limited to people you have tagged, so a stray request cannot hand an issue to anyone else.
  if (typeof username !== 'string' || !allPeople()[username]?.role) {
    return json(res, 400, { error: 'Tag this person before assigning to them.' });
  }
  const reply = await write('PUT', `/rest/api/2/issue/${key}/assignee`, { name: username });
  if (!reply.ok) return refused(res, reply);
  console.log(`Assigned ${key} to ${username}`);
  forgetIssues();
  json(res, 200, { ok: true });
}

export async function putHidden(req, res, project, username) {
  if (!mayWrite(req)) return json(res, 403, { error: 'Forbidden' });
  const body = await readJson(req).catch(() => null);
  if (typeof body?.hidden !== 'boolean') return json(res, 400, { error: 'Invalid request' });
  setHidden(project, username, body.hidden);
  json(res, 200, { data: hiddenIn(project) });
}

export async function putPerson(req, res, username) {
  if (!mayWrite(req)) return json(res, 403, { error: 'Forbidden' });
  const body = await readJson(req).catch(() => null);
  const role = body?.role ?? '';
  const note = typeof body?.note === 'string' ? body.note.trim() : '';
  if (!body || !ROLES.has(role) || note.length > 500) return json(res, 400, { error: 'Invalid role or note' });
  const text = (value) => (typeof value === 'string' ? value.slice(0, 200) : '');
  savePerson(username, { role, note, name: text(body.name), jiraKey: text(body.jiraKey) });
  json(res, 200, { data: allPeople() });
}
