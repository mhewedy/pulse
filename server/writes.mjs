// Requests that change something: a new issue, an assignee, status or sprint in Jira, or the local database.
import { jira, write, whoIs, forgetIssues, forgetAll } from './jira.mjs';
import { connection, saveConnection } from './settings.mjs';
import { movesFrom } from './loaders.mjs';
import { askFor, jiraValue, wanted } from './fields.mjs';
import { ROLES, allPeople, savePerson, hiddenIn, setHidden, writeSetting } from './db.mjs';
import { json, readJson, mayWrite } from './http.mjs';

// Jira reports a problem with a field under the field's id, so name the field in the message.
async function refused(res, reply, fields = {}, more = () => ({})) {
  const detail = await reply.json().catch(() => ({}));
  const byField = Object.entries(detail.errors ?? {}).map(([id, text]) => `${fields[id]?.name ?? id}: ${text}`);
  const reason = [...(detail.errorMessages ?? []), ...byField].join(' ');
  const fallback = reply.status === 429 ? 'Rate limit reached; try again in a minute.' : `Jira returned ${reply.status}.`;
  json(res, 502, { error: reason || fallback, ...(reply.status === 400 ? more(detail) : {}) });
}

// The address as it will be stored, or null. Plain http is accepted only for this machine.
function jiraAddress(typed) {
  if (typeof typed !== 'string' || !typed.trim()) return null;
  const text = typed.trim();
  let url;
  try {
    url = new URL(text.includes('://') ? text : `https://${text}`);
  } catch {
    return null;
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;
  if (url.username || url.password) return null;
  return (url.origin + url.pathname).replace(/\/+$/, '');
}

// Saved only after Jira has accepted it. The token is asked for every time, even to change the address.
export async function putSettings(req, res) {
  if (!mayWrite(req)) return json(res, 403, { error: 'Forbidden' });
  const body = await readJson(req).catch(() => null);
  const url = jiraAddress(body?.url);
  const token = typeof body?.token === 'string' ? body.token.trim() : '';
  if (!url) return json(res, 400, { error: 'Enter the address of your Jira, starting with https://' });
  if (!token || /\s/.test(token)) return json(res, 400, { error: 'Paste your personal access token.' });

  let user;
  try {
    user = await whoIs(url, token);
  } catch (e) {
    return json(res, 400, { error: e.message });
  }
  saveConnection(url, token, user);
  forgetAll();
  console.log('Jira connection saved');
  json(res, 200, { user });
}

export async function moveIssue(req, res, key) {
  if (!mayWrite(req)) return json(res, 403, { error: 'Forbidden' });
  const { from, id, resolution, fixVersion, extra } = (await readJson(req).catch(() => null)) ?? {};
  if (typeof from !== 'string' || typeof id !== 'string') return json(res, 400, { error: 'Invalid request' });

  // Read the issue as it is now, so a move is never made from out-of-date information.
  const issue = await jira(`/rest/api/2/issue/${key}?fields=status,fixVersions&expand=transitions.fields`);
  if (issue.fields.status.name !== from) {
    forgetIssues();
    return json(res, 409, { error: `It is now in ${issue.fields.status.name}, not ${from}. Nothing was changed.` });
  }
  const move = movesFrom(issue.transitions ?? []).find((m) => m.id === id);
  if (!move) return json(res, 409, { error: `Jira no longer allows that move from ${from}. Nothing was changed.` });
  const screen = issue.transitions.find((t) => t.id === move.id).fields ?? {};

  // Values asked for after an earlier refusal. Only fields on this move's screen are taken.
  const given = {};
  for (const [field, typed] of Object.entries(extra ?? {})) {
    const ask = Object.hasOwn(screen, field) ? askFor(field, screen[field]) : null;
    const value = ask ? jiraValue(ask, typed) : undefined;
    if (value === undefined) {
      return json(res, 409, { error: `That is not a valid ${ask?.name ?? field}. Nothing was changed.`, ask: ask ? [ask] : [] });
    }
    given[field] = value;
  }
  // A fix version the issue already has is kept.
  if (issue.fields.fixVersions?.length) delete given.fixVersions;

  const missing = Object.entries(screen).filter(([field, f]) => f.required && !f.hasDefaultValue
    && !Object.hasOwn(given, field) && !(field === 'resolution' && move.resolutions));
  if (missing.length) {
    const asks = missing.map(([field, f]) => askFor(field, f));
    if (asks.some((a) => !a)) return json(res, 409, { error: 'This move needs details that can only be filled in Jira.' });
    return json(res, 409, { error: `Fill in ${asks.map((a) => a.name).join(', ')}. Nothing was changed.`, ask: asks });
  }
  if (move.resolutions && !given.resolution && !move.resolutions.some((r) => r.id === resolution)) {
    return json(res, 409, { error: 'Pick a resolution Jira offers for this move. Nothing was changed.' });
  }

  const version = fixVersion && !issue.fields.fixVersions?.length ? fixVersion : null;
  if (version && !move.versions?.some((v) => v.id === version)) {
    return json(res, 409, { error: 'Pick a fix version Jira offers for this move. Nothing was changed.' });
  }
  // The estimate is saved on the issue first, as Jira does not reliably take it with a move.
  const { timetracking, ...rest } = given;
  const fields = {
    ...(move.resolutions && !given.resolution ? { resolution: { id: resolution } } : {}),
    ...(version ? { fixVersions: [{ id: version }] } : {}),
    ...rest,
  };
  if (timetracking) {
    const saved = await write('PUT', `/rest/api/2/issue/${key}`, { fields: { timetracking } });
    if (!saved.ok) return refused(res, saved, screen, () => ({ ask: [askFor('timetracking', screen.timetracking)] }));
    console.log(`Set the estimate of ${key} to ${timetracking.originalEstimate}`);
    forgetIssues();
  }
  const reply = await write('POST', `/rest/api/2/issue/${key}/transitions`,
    { transition: { id: move.id }, fields: Object.keys(fields).length ? fields : undefined });
  const settled = new Set([...(move.resolutions ? ['resolution'] : []), ...(version ? ['fixVersions'] : [])]);
  if (!reply.ok) return refused(res, reply, screen, (detail) => ({ ask: wanted(screen, detail, settled) }));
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

// A new issue on the sprint, for one person, moved to the status of the column it was asked in.
// Once it exists, a later step that fails is reported beside its key, so it is not created twice.
export async function createIssue(req, res, project, sprint) {
  if (!mayWrite(req)) return json(res, 403, { error: 'Forbidden' });
  const { type, summary, assignee, status } = (await readJson(req).catch(() => null)) ?? {};
  const title = typeof summary === 'string' ? summary.trim() : '';
  if (!title || title.length > 255) return json(res, 400, { error: 'Enter a title of up to 255 characters.' });
  if (typeof type !== 'string' || !type || typeof status !== 'string' || !(assignee === null || typeof assignee === 'string')) {
    return json(res, 400, { error: 'Invalid request' });
  }
  const made = await write('POST', '/rest/api/2/issue', {
    fields: { project: { key: project }, issuetype: { name: type }, summary: title, ...(assignee ? { assignee: { name: assignee } } : {}) },
  });
  if (!made.ok) return refused(res, made);
  const { key } = await made.json();
  console.log(`Created ${key}`);

  let inSprint = false;
  let now = null;
  let problem = null;
  try {
    const added = await write('POST', `/rest/agile/1.0/sprint/${sprint}/issue`, { issues: [key] });
    inSprint = added.ok;
    const issue = await jira(`/rest/api/2/issue/${key}?fields=status&expand=transitions.fields`);
    now = issue.fields.status.name;
    if (now !== status) {
      // Only a move that asks for nothing more: there is nothing here to fill it in with.
      const move = movesFrom(issue.transitions ?? []).find((m) => m.to === status && !m.needsFields);
      const moved = move && await write('POST', `/rest/api/2/issue/${key}/transitions`, { transition: { id: move.id } });
      if (moved?.ok) now = status;
      else problem = `Jira won't move it to ${status} from here, so it is in ${now}.`;
    }
  } catch (e) {
    problem = e.message;
  }
  if (!inSprint) problem = [`It could not be put in the sprint.`, problem].filter(Boolean).join(' ');
  forgetIssues();
  json(res, 200, { key, url: `${connection().url}/browse/${key}`, inSprint, status: now, problem });
}

// Into another sprint, or out of every sprint into the backlog. Jira takes 50 at a time.
export async function moveToSprint(req, res) {
  if (!mayWrite(req)) return json(res, 403, { error: 'Forbidden' });
  const { to, keys } = (await readJson(req).catch(() => null)) ?? {};
  const wanted = Array.isArray(keys) && keys.length > 0 && keys.length <= 50
    && keys.every((k) => typeof k === 'string' && /^[A-Z][A-Z0-9_]*-\d+$/.test(k));
  if (!wanted || typeof to !== 'string' || !/^(backlog|\d{1,10})$/.test(to)) return json(res, 400, { error: 'Invalid request' });
  const path = to === 'backlog' ? '/rest/agile/1.0/backlog/issue' : `/rest/agile/1.0/sprint/${to}/issue`;
  const reply = await write('POST', path, { issues: keys });
  if (!reply.ok) return refused(res, reply);
  console.log(`Moved ${keys.join(', ')} to ${to === 'backlog' ? 'the backlog' : `sprint ${to}`}`);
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

// The words that tell which feature an issue belongs to, one feature a line.
export async function putFeatures(req, res, project) {
  if (!mayWrite(req)) return json(res, 403, { error: 'Forbidden' });
  const text = (await readJson(req).catch(() => null))?.text;
  if (typeof text !== 'string' || text.length > 2000) return json(res, 400, { error: 'Keep the list under 2000 characters.' });
  writeSetting(`features ${project}`, text.trim());
  json(res, 200, { data: text.trim() });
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
