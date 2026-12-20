// Reassigns, status moves, new titles, changes of release and moves to another sprint are saved here and sent to Jira one at a time, by the server. The page
// only adds to the queue and watches it, so closing it loses nothing.
import { heldUntil } from './jira.mjs';
import { connection } from './settings.mjs';
import { pendingFor, addPending, updatePending, retryPending, removePending, claimPending, clearHistory, RECENT } from './db.mjs';
import { moveStatus, assign, assignable, toSprint, rename, setRelease, createIssue, placeTask } from './writes.mjs';
import { forgetIssues } from './jira.mjs';
import { json, readJson, mayWrite } from './http.mjs';

// Left unsent this long, a change is not sent without being looked at again.
const STALE = 3_600_000;

const reply = (res) => {
  const url = connection()?.url;
  const rows = url ? pendingFor(url) : [];
  const done = (row) => row.state === 'saved' || row.state === 'cleared';
  json(res, 200, {
    // The unsaved, and those saved so lately that the page's copy of Jira may not have them.
    items: rows.filter((r) => !done(r) || r.saved_at > Date.now() - RECENT).map(({ id, key, change, state, error, ask, moved, saved_at }) => ({
      ...JSON.parse(change), id, key, state: state === 'cleared' ? 'saved' : state, error, ask: ask ? JSON.parse(ask) : undefined, moved: Boolean(moved), savedAt: saved_at,
    })),
    history: rows.filter((r) => r.state === 'saved').sort((a, b) => b.saved_at - a.saved_at)
      .map(({ id, key, change, saved_at }) => ({ ...JSON.parse(change), id, key, savedAt: saved_at })),
    waiting: Math.max(0, Math.ceil((heldUntil - Date.now()) / 1000)),
  });
};

// A new task or Change, not in Jira yet: its key is "new" until it is.
function newIssue(c) {
  const text = (value, most = 300) => typeof value === 'string' && value.length <= most;
  const title = String(c?.title ?? '').replace(/\s+/g, ' ').trim();
  if (!title || title.length > 255 || !/^[A-Za-z][A-Za-z0-9_]{0,30}$/.test(c.project)) return null;
  const made = (create) => ({ key: 'new', change: { summary: title, url: '', create: { kind: c.kind, project: c.project, title, ...create } } });
  if (c.kind === 'task') {
    const fine = text(c.type) && c.type && text(c.status) && /^\d{1,10}$/.test(c.sprint) && (c.assignee === null || text(c.assignee));
    return fine ? made({ type: c.type, status: c.status, sprint: c.sprint, assignee: c.assignee }) : null;
  }
  const values = Object.entries(c.values ?? {});
  const fine = c.kind === 'change' && /^\d{1,15}$/.test(c.versionId) && text(c.versionName) && text(c.description, 30_000)
    && values.length <= 80 && values.every(([id, value]) => text(id) && text(value, 2000));
  return fine ? made({ versionId: c.versionId, versionName: c.versionName, description: c.description, values: c.values ?? {} }) : null;
}

// Only what is needed, in the shapes expected. Returns null for anything else.
function checked({ key, summary, url, from, to, move, sprint, rename: title, release, create } = {}) {
  if (create) return newIssue(create);
  const issue = { summary: String(summary ?? '').slice(0, 255), url: /^https?:\/\//.test(url) ? url : '' };
  const text = (value) => typeof value === 'string' && value.length <= 300;
  const person = (p) => p && text(p.who) && text(p.status) && (p.id === null || text(p.id));
  if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(key)) return null;
  if (title) {
    const now = String(title.to ?? '').replace(/\s+/g, ' ').trim();
    if (!now || now.length > 255 || now === issue.summary) return null;
    return { key, change: { ...issue, rename: { to: now } } };
  }
  if (release) {
    const version = (v) => v === null || (v && /^\d{1,15}$/.test(v.id) && text(v.name));
    const only = (v) => v && { id: v.id, name: v.name };
    if (!version(release.from) || !version(release.to) || release.from?.id === release.to?.id) return null;
    return { key, change: { ...issue, release: { from: only(release.from), to: only(release.to) } } };
  }
  if (sprint) {
    if (!/^(backlog|\d{1,10})$/.test(sprint.to) || !text(sprint.name)) return null;
    return { key, change: { ...issue, sprint: { to: sprint.to, name: sprint.name } } };
  }
  if (!person(from) || !person(to)) return null;
  const moving = from.status !== to.status;
  const assigning = to.id !== from.id;
  if ((!moving && !assigning) || (moving && !text(move?.id)) || (assigning && !assignable(to.id))) return null;
  return {
    key,
    change: {
      ...issue,
      from: { who: from.who, id: from.id, status: from.status },
      to: { who: to.who, id: to.id, status: to.status, key: text(to.key) ? to.key : null },
      move: moving ? { id: move.id, resolution: move.resolution, fixVersion: move.fixVersion, extra: move.extra } : null,
    },
  };
}

export async function handlePending(req, res, id) {
  if (req.method === 'GET' && !id) return reply(res);
  if (!mayWrite(req)) return json(res, 403, { error: 'Forbidden' });
  const url = connection()?.url;
  if (!url) return json(res, 400, { error: 'Jira is not set up yet.' });
  if (req.method === 'POST' && !id) {
    const body = await readJson(req, 100_000).catch(() => null);
    const changes = Array.isArray(body?.changes) ? body.changes.slice(0, 50).map((c) => checked(c ?? undefined)) : [];
    if (!changes.length || changes.includes(null)) return json(res, 400, { error: 'That change cannot be made. Is the person tagged?' });
    // Sent again with what Jira asked for, so the refused one goes.
    if (Number.isInteger(body.replaces)) removePending(url, body.replaces);
    for (const { key, change } of changes) addPending(url, key, change);
  } else if (req.method === 'DELETE' && id === 'history') clearHistory(url);
  else if (req.method === 'PUT' && id) retryPending(url, Number(id));
  else if (req.method === 'DELETE' && id) removePending(url, Number(id));
  else return json(res, 405, { error: 'Method not allowed' });
  work();
  reply(res);
}

const fail = (row, error, ask) => updatePending(row.id, { state: 'failed', error, ask: ask?.length ? JSON.stringify(ask) : '' });
const stale = (row) => Date.now() - row.queued_at > STALE;

// Those going to the same sprint go together, as Jira takes 50 in one request.
async function sendToSprint(row, to) {
  const along = pendingFor(row.url).filter((r) => r.id !== row.id && r.state === 'waiting' && !stale(r)
    && JSON.parse(r.change).sprint?.to === to).slice(0, 49);
  const rows = [row, ...along];
  for (const r of along) updatePending(r.id, { state: 'saving', owner: process.pid });
  try {
    await toSprint(to, rows.map((r) => r.key));
    for (const r of rows) updatePending(r.id, { state: 'saved', saved_at: Date.now() });
  } catch (e) {
    if (!e.busy) console.error(`${rows.map((r) => r.key).join(', ')}: ${e.message}`);
    for (const r of rows) {
      if (e.busy) updatePending(r.id, { state: 'waiting' });
      else fail(r, e.message);
    }
    return !e.busy;
  }
  return true;
}

// "moved" here means the issue exists, so trying again only does what is left.
async function sendNew(row, change) {
  let key = row.key;
  try {
    if (!row.moved) {
      key = await createIssue(change.create);
      change.url = `${connection().url}/browse/${key}`;
      delete change.unsure;
      updatePending(row.id, { key, moved: 1, change: JSON.stringify(change) });
    }
    if (change.create.kind === 'task') await placeTask(key, change.create);
    updatePending(row.id, { state: 'saved', saved_at: Date.now() });
    forgetIssues();
  } catch (e) {
    if (e.busy) {
      updatePending(row.id, { state: 'waiting' });
      return false;
    }
    console.error(`${key}: ${e.message}`);
    if (e.unsure) updatePending(row.id, { change: JSON.stringify({ ...change, unsure: true }) });
    if (key !== 'new') {
      forgetIssues();
      fail(row, `${key} was created. ${e.message}`);
    } else fail(row, e.unsure ? `${e.message} It may have been created: check Jira before creating it again.` : e.message);
  }
  return true;
}

// False when Jira is too busy, so the rest are left for later.
async function send(row) {
  const { from, to, move, sprint, rename: title, release } = JSON.parse(row.change);
  if (stale(row)) {
    fail(row, 'Not sent for over an hour. Check it, then press Try again.');
    return true;
  }
  if (row.change.startsWith('{') && JSON.parse(row.change).create) return sendNew(row, JSON.parse(row.change));
  if (sprint) return sendToSprint(row, sprint.to);
  if (title || release) {
    try {
      await (title ? rename(row.key, title.to) : setRelease(row.key, release.from, release.to));
      updatePending(row.id, { state: 'saved', saved_at: Date.now() });
    } catch (e) {
      if (e.busy) {
        updatePending(row.id, { state: 'waiting' });
        return false;
      }
      console.error(`${row.key}: ${e.message}`);
      fail(row, e.message);
    }
    return true;
  }
  let moved = Boolean(row.moved);
  try {
    // The status goes first, so an issue is not handed over if it cannot be moved.
    if (move && !moved) {
      await moveStatus(row.key, { ...move, from: from.status, to: to.status });
      moved = true;
      updatePending(row.id, { moved: 1 });
    }
    if (to.id !== from.id) await assign(row.key, to.id);
    updatePending(row.id, { state: 'saved', saved_at: Date.now() });
  } catch (e) {
    if (e.busy) {
      updatePending(row.id, { state: 'waiting' });
      return false;
    }
    console.error(`${row.key}: ${e.message}`);
    fail(row, moved && move ? `Moved, but not reassigned: ${e.message}` : e.message, moved ? undefined : e.ask);
  }
  return true;
}

let working = false;
async function work() {
  const url = connection()?.url;
  if (working || !url) return;
  working = true;
  try {
    let row;
    while ((row = claimPending(url)) && await send(row));
  } catch (e) {
    console.error(`Pending changes: ${e.message}`);
  }
  working = false;
}

// Picks up what an earlier run left, and what Jira was too busy for.
setInterval(work, 5000).unref();
work();
