// Requests that change something: a new issue, an assignee, status or sprint in Jira, or the local database.
import { jira, write, whoIs, cached, forgetIssues, forgetAll, forgetOne } from './jira.mjs';
import { connection, saveConnection } from './settings.mjs';
import { movesFrom, sprintBoard, loadChangeForm, changeButtons } from './loaders.mjs';
import { askFor, askNew, jiraValue, wanted } from './fields.mjs';
import { isGroup, madeGroups, saveGroups, allPeople, savePerson, hiddenIn, setHidden, writeSetting } from './db.mjs';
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
    const ask = Object.hasOwn(screen, field) ? askNew(field, screen[field]) ?? askFor(field, screen[field]) : null;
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

// A new version, or a new name, date or description for one. Jira lets only project administrators do this, and says so.
export async function saveVersion(req, res, project, id) {
  if (!mayWrite(req)) return json(res, 403, { error: 'Forbidden' });
  const body = await readJson(req).catch(() => null);
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const date = body?.releaseDate || '';
  // Left out means leave it as it is; empty clears it.
  const about = typeof body?.description === 'string' ? body.description.trim() : null;
  if (!name || name.length > 255) return json(res, 400, { error: 'Enter a name of up to 255 characters.' });
  if (about?.length > 16_000) return json(res, 400, { error: 'The description is too long.' });
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return json(res, 400, { error: 'That is not a date.' });
  const fields = { name, ...(date ? { releaseDate: date } : {}), ...(about || (id && about === '') ? { description: about } : {}) };
  const reply = id
    ? await write('PUT', `/rest/api/2/version/${id}`, fields)
    : await write('POST', '/rest/api/2/version', { project, ...fields });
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

// Presses a plugin's button on a Change. Only the id comes from the page: what is called is the
// address Jira itself gives for that button.
export async function pressButton(req, res, key) {
  if (!mayWrite(req)) return json(res, 403, { error: 'Forbidden' });
  const body = await readJson(req).catch(() => null);
  const button = (await changeButtons(key)).find((b) => b.run && b.id === body?.id);
  if (!button) return json(res, 400, { error: 'Jira no longer offers that button.' });
  const reply = await write('GET', button.path);
  if (!reply.ok) return refused(res, reply);
  // Some answer with a few words to show; whatever else comes back is left out.
  const said = await reply.json().catch(() => null);
  const message = [said?.title, said?.body ?? said?.message].filter((t) => typeof t === 'string')
    .join(': ').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 300);
  console.log(`Pressed "${button.label}" on ${key}`);
  forgetIssues();
  json(res, 200, { message });
}

// What was altered in a release's Change; anything not sent is left as Jira has it.
export async function saveChange(req, res, project, key) {
  if (!mayWrite(req)) return json(res, 403, { error: 'Forbidden' });
  const body = await readJson(req, 200_000).catch(() => null);
  const fields = {};
  if (body?.summary !== undefined) {
    const summary = typeof body.summary === 'string' ? body.summary.replace(/\s+/g, ' ').trim() : '';
    if (!summary || summary.length > 255) return json(res, 400, { error: 'Enter a summary of up to 255 characters.' });
    fields.summary = summary;
  }
  if (body?.description !== undefined) {
    if (typeof body.description !== 'string' || body.description.length > 30_000) return json(res, 400, { error: 'The content is longer than Jira takes.' });
    fields.description = body.description;
  }
  const values = Object.entries(body?.values ?? {});
  if (!values.length && !Object.keys(fields).length) return json(res, 400, { error: 'Nothing was altered.' });
  // Only a Change is rewritten from here.
  if (!key.toUpperCase().startsWith(`${project.toUpperCase()}-`)) return json(res, 400, { error: 'Invalid request' });
  if (values.some(([id]) => !/^\w+$/.test(id))) return json(res, 400, { error: 'Invalid request' });
  // Jira lists as editable only the fields asked for, so each one being altered is named.
  const asked = ['issuetype', ...values.map(([id]) => id)].join(',');
  const issue = await jira(`/rest/api/2/issue/${key}?fields=${asked}${values.length ? '&expand=editmeta' : ''}`);
  if (!/^change( request)?$/i.test(issue.fields.issuetype.name)) return json(res, 400, { error: `${key} is not a Change.` });
  const editable = issue.editmeta?.fields ?? {};
  for (const [id, typed] of values) {
    const ask = !['summary', 'description'].includes(id) && Object.hasOwn(editable, id) && askNew(id, editable[id]);
    if (!ask) return json(res, 400, { error: 'Jira no longer lets one of these fields be edited. Open the box again.' });
    if (typed === '') {
      if (editable[id].required) return json(res, 400, { error: `Fill in ${ask.name}.` });
      fields[id] = ask.kind === 'many' || ask.kind === 'objects' ? [] : null;
      continue;
    }
    const value = jiraValue(ask, typed);
    if (value === undefined) return json(res, 400, { error: `${ask.name} is not filled in as Jira takes it.` });
    fields[id] = value;
  }
  const reply = await write('PUT', `/rest/api/2/issue/${key}`, { fields });
  if (!reply.ok) return refused(res, reply);
  console.log(`Edited ${key}`);
  forgetIssues();
  json(res, 200, { key });
}

export const changeForm = (project) => cached(`${project} change form`, 3_600_000, () => loadChangeForm(project), { behind: true });

async function changeFields({ project, versionId, title, description, values }) {
  const { data: form } = await changeForm(project);
  if (form.problem) stop(form.problem);
  const fields = { project: { key: project }, issuetype: { id: form.type }, summary: title, description, fixVersions: [{ id: versionId }] };
  for (const ask of form.fields) {
    const typed = values[ask.id];
    if (!typed) {
      if (ask.required) stop(`Fill in ${ask.name}.`);
      continue;
    }
    const value = jiraValue(ask, typed);
    if (value === undefined) stop(`${ask.name} is not filled in as Jira takes it.`);
    fields[ask.id] = value;
  }
  return fields;
}

// Creates the issue a queued item asks for and returns its key. Creating is not safe to repeat, so a
// failure that may have come after Jira made it is marked "unsure".
export async function createIssue(item) {
  try {
    return await sendIssue(item);
  } catch (e) {
    // Jira may want something the form did not have, so its fields are read again for the next try.
    if (item.kind === 'change' && !e.busy) forgetOne(`${item.project} change form`);
    throw e;
  }
}

async function sendIssue(item) {
  const fields = item.kind === 'change' ? await changeFields(item) : {
    project: { key: item.project }, issuetype: { name: item.type }, summary: item.title,
    ...(item.assignee ? { assignee: { name: item.assignee } } : {}),
  };
  let key;
  try {
    const reply = await write('POST', '/rest/api/2/issue', { fields });
    if (!reply.ok) {
      const { message } = await reasonIn(reply);
      stop(message, { busy: reply.status === 429, sure: reply.status < 500 });
    }
    ({ key } = await reply.json());
  } catch (e) {
    throw Object.assign(e, { unsure: !e.sure && !e.busy });
  }
  console.log(`Created ${key}`);
  return key;
}

// What a new task still needs: its sprint, and the status of the column it was asked in. Safe to repeat.
export async function placeTask(key, { sprint, status }) {
  const added = await write('POST', `/rest/agile/1.0/sprint/${sprint}/issue`, { issues: [key] });
  if (!added.ok) await stopOn(added);
  const issue = await jira(`/rest/api/2/issue/${key}?fields=status&expand=transitions.fields`);
  const now = issue.fields.status.name;
  if (now === status) return;
  // Only a move that asks for nothing more: there is nothing here to fill it in with.
  const move = movesFrom(issue.transitions ?? []).find((m) => m.to === status && !m.needsFields);
  if (!move) stop(`Jira won't move it to ${status} from here, so it is in ${now}.`);
  const moved = await write('POST', `/rest/api/2/issue/${key}/transitions`, { transition: { id: move.id } });
  if (!moved.ok) await stopOn(moved);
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

// The releases this person does not want to see (some by their id, and every one whose name starts a certain way),
// and those kept at the top.
export async function putHiddenReleases(req, res, project) {
  if (!mayWrite(req)) return json(res, 403, { error: 'Forbidden' });
  const body = await readJson(req).catch(() => null);
  const list = (value, fits) => Array.isArray(value) && value.length <= 500 && value.every((v) => typeof v === 'string' && fits(v));
  if (!list(body?.ids, (v) => /^\d{1,15}$/.test(v)) || !list(body?.prefixes, (v) => v.length > 1 && v.length <= 100)
    || !list(body?.pinned ?? [], (v) => /^\d{1,15}$/.test(v))) {
    return json(res, 400, { error: 'Invalid list of releases' });
  }
  const kept = { ids: body.ids, prefixes: body.prefixes, pinned: body.pinned ?? [] };
  writeSetting(`hidden releases ${project}`, JSON.stringify(kept));
  json(res, 200, { data: kept });
}

export async function putGroups(req, res) {
  if (!mayWrite(req)) return json(res, 403, { error: 'Forbidden' });
  const list = (await readJson(req).catch(() => null))?.groups;
  const names = new Set(['dev', 'qa']);
  const fits = (g) => typeof g?.name === 'string' && g.name.trim() === g.name && g.name.length > 0 && g.name.length <= 20
    && ['', 'DEV', 'QA'].includes(g.on) && !names.has(g.name.toLowerCase()) && Boolean(names.add(g.name.toLowerCase()));
  if (!Array.isArray(list) || list.length > 20 || !list.every(fits)) return json(res, 400, { error: 'Invalid list of groups' });
  saveGroups(list.map(({ name, on }) => ({ name, on })));
  json(res, 200, { data: { groups: madeGroups(), people: allPeople() } });
}

export async function putPerson(req, res, username) {
  if (!mayWrite(req)) return json(res, 403, { error: 'Forbidden' });
  const body = await readJson(req).catch(() => null);
  const role = body?.role ?? '';
  const note = typeof body?.note === 'string' ? body.note.trim() : '';
  if (!body || !isGroup(role) || note.length > 500) return json(res, 400, { error: 'Invalid role or note' });
  const text = (value) => (typeof value === 'string' ? value.slice(0, 200) : '');
  savePerson(username, { role, note, name: text(body.name), jiraKey: text(body.jiraKey) });
  json(res, 200, { data: allPeople() });
}
