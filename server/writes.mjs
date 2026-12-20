// Requests that change something: a new issue, an assignee, status or sprint in Jira, or the local database.
import { jira, write, whoIs, forgetIssues, forgetAll, forgetOne } from './jira.mjs';
import { connection, saveConnection } from './settings.mjs';
import { movesFrom, sprintBoard } from './loaders.mjs';
import { askFor, jiraValue, wanted } from './fields.mjs';
import { ROLES, allPeople, savePerson, hiddenIn, setHidden, writeSetting } from './db.mjs';
import { json, readJson, mayWrite } from './http.mjs';

// Jira reports a problem with a field under the field's id, so name the field in the message.
async function reasonIn(reply, fields = {}) {
  const detail = await reply.json().catch(() => ({}));
  const byField = Object.entries(detail.errors ?? {}).map(([id, text]) => `${fields[id]?.name ?? id}: ${text}`);
  const reason = [...(detail.errorMessages ?? []), ...byField].join(' ');
  const fallback = reply.status === 429 ? 'Rate limit reached; try again in a minute.' : `Jira returned ${reply.status}.`;
  return { message: reason || fallback, detail };
}

const refused = async (res, reply) => json(res, 502, { error: (await reasonIn(reply)).message });

// Why a change was not made: "ask" lists what Jira wants filled in, "busy" means try later.
const stop = (message, more) => { throw Object.assign(new Error(message), more); };

async function stopOn(reply, fields, asks = () => undefined) {
  const { message, detail } = await reasonIn(reply, fields);
  stop(message, { busy: reply.status === 429, ask: reply.status === 400 ? asks(detail) : undefined });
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

export async function moveStatus(key, { from, to, id, resolution, fixVersion, extra }) {
  // Read the issue as it is now, so a move is never made from out-of-date information.
  const issue = await jira(`/rest/api/2/issue/${key}?fields=status,fixVersions&expand=transitions.fields`);
  const now = issue.fields.status.name;
  // Already there, as when Pulse stopped between Jira making the move and hearing of it.
  if (now === to) return;
  if (now !== from) {
    forgetIssues();
    stop(`It is now in ${now}, not ${from}. Nothing was changed.`);
  }
  const move = movesFrom(issue.transitions ?? []).find((m) => m.id === id);
  if (!move) stop(`Jira no longer allows that move from ${from}. Nothing was changed.`);
  const screen = issue.transitions.find((t) => t.id === move.id).fields ?? {};

  // Values asked for after an earlier refusal. Only fields on this move's screen are taken.
  const given = {};
  for (const [field, typed] of Object.entries(extra ?? {})) {
    const ask = Object.hasOwn(screen, field) ? askFor(field, screen[field]) : null;
    const value = ask ? jiraValue(ask, typed) : undefined;
    if (value === undefined) stop(`That is not a valid ${ask?.name ?? field}. Nothing was changed.`, { ask: ask ? [ask] : [] });
    given[field] = value;
  }
  // A fix version the issue already has is kept.
  if (issue.fields.fixVersions?.length) delete given.fixVersions;

  const missing = Object.entries(screen).filter(([field, f]) => f.required && !f.hasDefaultValue
    && !Object.hasOwn(given, field) && !(field === 'resolution' && move.resolutions));
  if (missing.length) {
    const asks = missing.map(([field, f]) => askFor(field, f));
    if (asks.some((a) => !a)) stop('This move needs details that can only be filled in Jira.');
    stop(`Fill in ${asks.map((a) => a.name).join(', ')}. Nothing was changed.`, { ask: asks });
  }
  if (move.resolutions && !given.resolution && !move.resolutions.some((r) => r.id === resolution)) {
    stop('Pick a resolution Jira offers for this move. Nothing was changed.');
  }

  const version = fixVersion && !issue.fields.fixVersions?.length ? fixVersion : null;
  if (version && !move.versions?.some((v) => v.id === version)) {
    stop('Pick a fix version Jira offers for this move. Nothing was changed.');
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
    if (!saved.ok) await stopOn(saved, screen, () => [askFor('timetracking', screen.timetracking)]);
    console.log(`Set the estimate of ${key} to ${timetracking.originalEstimate}`);
    forgetIssues();
  }
  const reply = await write('POST', `/rest/api/2/issue/${key}/transitions`,
    { transition: { id: move.id }, fields: Object.keys(fields).length ? fields : undefined });
  const settled = new Set([...(move.resolutions ? ['resolution'] : []), ...(version ? ['fixVersions'] : [])]);
  if (!reply.ok) await stopOn(reply, screen, (detail) => wanted(screen, detail, settled));
  console.log(`Moved ${key} from ${from} to ${move.to}`);
  forgetIssues();
}

// Limited to people you have tagged, so a stray request cannot hand an issue to anyone else.
export const assignable = (username) => Boolean(allPeople()[username]?.role);

export async function assign(key, username) {
  if (!assignable(username)) stop('Tag this person before assigning to them.');
  const reply = await write('PUT', `/rest/api/2/issue/${key}/assignee`, { name: username });
  if (!reply.ok) await stopOn(reply);
  console.log(`Assigned ${key} to ${username}`);
  forgetIssues();
}

// A new title. Jira allows up to 255 characters, on one line.
export async function rename(key, summary) {
  const title = String(summary ?? '').replace(/\s+/g, ' ').trim();
  if (!title || title.length > 255) stop('A title is 1 to 255 characters.');
  const reply = await write('PUT', `/rest/api/2/issue/${key}`, { fields: { summary: title } });
  if (!reply.ok) await stopOn(reply);
  console.log(`Renamed ${key}`);
  forgetIssues();
}

// Takes an issue out of one fix version and into another; either side may be none. Its other versions are kept.
export async function setRelease(key, from, to) {
  const ops = [...(from ? [{ remove: { id: from.id } }] : []), ...(to ? [{ add: { id: to.id } }] : [])];
  const reply = await write('PUT', `/rest/api/2/issue/${key}`, { update: { fixVersions: ops } });
  if (!reply.ok) await stopOn(reply);
  console.log(`Changed the release of ${key}`);
  forgetIssues();
}

// A new version, or a new name or date for one. Jira lets only project administrators do this, and says so.
export async function saveVersion(req, res, project, id) {
  if (!mayWrite(req)) return json(res, 403, { error: 'Forbidden' });
  const body = await readJson(req).catch(() => null);
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const date = body?.releaseDate || '';
  const about = typeof body?.description === 'string' ? body.description.trim().slice(0, 1000) : '';
  if (!name || name.length > 255) return json(res, 400, { error: 'Enter a name of up to 255 characters.' });
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return json(res, 400, { error: 'That is not a date.' });
  const fields = { name, ...(date ? { releaseDate: date } : {}) };
  const reply = id
    ? await write('PUT', `/rest/api/2/version/${id}`, fields)
    : await write('POST', '/rest/api/2/version', { project, ...fields, ...(about ? { description: about } : {}) });
  if (!reply.ok) return refused(res, reply);
  const saved = await reply.json();
  console.log(`${id ? 'Changed' : 'Created'} version ${name}`);
  forgetIssues();
  json(res, 200, { id: saved.id });
}

// The day as Jira wants a moment: nine in the morning here, with this machine's offset.
function moment(day) {
  const minutes = -new Date(`${day}T09:00:00`).getTimezoneOffset();
  const two = (n) => String(Math.floor(n)).padStart(2, '0');
  return `${day}T09:00:00.000${minutes < 0 ? '-' : '+'}${two(Math.abs(minutes) / 60)}:${two(Math.abs(minutes) % 60)}`;
}

// A new sprint, not started. Jira asks for the right to manage sprints, and says so.
export async function createSprint(req, res, project) {
  if (!mayWrite(req)) return json(res, 403, { error: 'Forbidden' });
  const body = await readJson(req).catch(() => null);
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const goal = typeof body?.goal === 'string' ? body.goal.trim().slice(0, 1000) : '';
  const day = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
  if (!name || name.length > 30) return json(res, 400, { error: 'Enter a name of up to 30 characters.' });
  if (!day(body.start) || !day(body.end) || body.end <= body.start) {
    return json(res, 400, { error: 'Enter a start date and a later end date.' });
  }
  const board = await sprintBoard(project);
  if (!board) return json(res, 400, { error: 'This project has no scrum board.' });
  const reply = await write('POST', '/rest/agile/1.0/sprint', {
    name, originBoardId: board, startDate: moment(body.start), endDate: moment(body.end), ...(goal ? { goal } : {}),
  });
  if (!reply.ok) return refused(res, reply);
  const { id, state = 'future', startDate, endDate } = await reply.json();
  console.log(`Created sprint ${name}`);
  forgetOne(`${project} sprints`);
  json(res, 200, { sprint: { id, name, state, startDate, endDate } });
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
export async function toSprint(to, keys) {
  const path = to === 'backlog' ? '/rest/agile/1.0/backlog/issue' : `/rest/agile/1.0/sprint/${to}/issue`;
  const reply = await write('POST', path, { issues: keys });
  if (!reply.ok) await stopOn(reply);
  console.log(`Moved ${keys.join(', ')} to ${to === 'backlog' ? 'the backlog' : `sprint ${to}`}`);
  forgetIssues();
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
