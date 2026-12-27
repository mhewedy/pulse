// All the dashboard stores, in one SQLite database: the roles and notes you give people, hidden
// members, settings and Jira's answers. Nothing else touches SQLite. The file sits beside the
// token's key, outside this folder, as it is rewritten far too often to sync.
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { LOCAL_DIR, ROOT } from './config.mjs';

const FILE = process.env.DB_FILE || join(LOCAL_DIR, 'dashboard.db');

const TABLES = {
  // Keyed by Jira username. Name and Jira key let someone be suggested where they hold nothing.
  people: `username TEXT PRIMARY KEY, role TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, name TEXT NOT NULL DEFAULT '', jira_key TEXT NOT NULL DEFAULT ''`,
  // Members you have hidden, separately in each project.
  hidden: 'project TEXT NOT NULL, username TEXT NOT NULL, PRIMARY KEY (project, username)',
  // Named values: the Jira connection (token encrypted, see settings.mjs) and each project's feature words.
  settings: 'name TEXT PRIMARY KEY, value TEXT NOT NULL',
  // Jira's answers, so a restart does not start from nothing.
  // Reassigns and status moves on their way to Jira, so that closing Pulse loses none. "change" is JSON.
  pending: `id INTEGER PRIMARY KEY, url TEXT NOT NULL, key TEXT NOT NULL, change TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'waiting',
    error TEXT NOT NULL DEFAULT '', ask TEXT NOT NULL DEFAULT '', moved INTEGER NOT NULL DEFAULT 0, owner INTEGER,
    queued_at INTEGER NOT NULL, saved_at INTEGER`,
  cache: 'key TEXT PRIMARY KEY, data TEXT NOT NULL, fetched_at INTEGER NOT NULL, expires INTEGER NOT NULL, shape TEXT NOT NULL',
};

function open(file) {
  const db = new DatabaseSync(file);
  for (const [table, columns] of Object.entries(TABLES)) db.exec(`CREATE TABLE IF NOT EXISTS ${table} (${columns})`);
  return db;
}

// Once: brings over what earlier versions kept in two files, which are left as they are.
// Built aside and renamed, so a stop halfway is simply done again.
function adopt() {
  const earlier = [fileURLToPath(new URL('people.db', ROOT)), join(LOCAL_DIR, 'cache.db')].filter((f) => existsSync(f));
  if (process.env.DB_FILE || existsSync(FILE) || !earlier.length) return;
  const aside = `${FILE}.new`;
  rmSync(aside, { force: true });
  const db = open(aside);
  const columns = (schema, table) => db.prepare(`PRAGMA ${schema}.table_info(${table})`).all().map((c) => c.name);
  for (const file of earlier) {
    db.prepare('ATTACH ? AS earlier').run(file);
    for (const table of Object.keys(TABLES)) {
      const shared = columns('earlier', table).filter((c) => columns('main', table).includes(c)).join(', ');
      if (shared) db.exec(`INSERT INTO main.${table} (${shared}) SELECT ${shared} FROM earlier.${table}`);
    }
    db.exec('DETACH earlier');
  }
  db.close();
  renameSync(aside, FILE);
}

mkdirSync(LOCAL_DIR, { recursive: true, mode: 0o700 });
adopt();
const db = open(FILE);

// The made-up groups, beside DEV and QA: each with the stages its people work on, or '' for any.
export const madeGroups = () => JSON.parse(readSetting('groups') || '[]');
export const isGroup = (name) => ['', 'DEV', 'QA'].includes(name) || madeGroups().some((g) => g.name === name);

export function saveGroups(groups) {
  writeSetting('groups', JSON.stringify(groups));
  // Whoever was in a group that is gone is in none.
  for (const [username, person] of Object.entries(allPeople())) {
    if (!isGroup(person.role)) savePerson(username, { ...person, role: '' });
  }
}

export const readSetting = (name) => db.prepare('SELECT value FROM settings WHERE name = ?').get(name)?.value ?? '';

export const writeSetting = (name, value) => db.prepare(
  'INSERT INTO settings (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value',
).run(name, value);

export const hiddenIn = (project) => db.prepare('SELECT username FROM hidden WHERE project = ?').all(project).map((r) => r.username);

export function setHidden(project, username, hidden) {
  db.prepare(hidden
    ? 'INSERT OR IGNORE INTO hidden (project, username) VALUES (?, ?)'
    : 'DELETE FROM hidden WHERE project = ? AND username = ?').run(project, username);
}

export const allPeople = () => Object.fromEntries(
  db.prepare('SELECT username, role, note, name, jira_key FROM people').all()
    .map(({ username, role, note, name, jira_key }) => [username, { role, note, name, jiraKey: jira_key }]),
);

export function savePerson(username, { role, note, name, jiraKey }) {
  if (!role && !note) return db.prepare('DELETE FROM people WHERE username = ?').run(username);
  db.prepare(`INSERT INTO people (username, role, note, name, jira_key) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (username) DO UPDATE SET role = excluded.role, note = excluded.note,
      name = excluded.name, jira_key = excluded.jira_key, updated_at = CURRENT_TIMESTAMP`)
    .run(username, role, note, name, jiraKey);
}

// The cache. Raise the shape only when a loader starts returning something the page cannot read
// from an old copy: answers saved under another number are dropped.
const SHAPE = '1';
const KEPT_FOR = 7 * 86_400_000;
db.prepare('DELETE FROM cache WHERE shape != ? OR fetched_at < ?').run(SHAPE, Date.now() - KEPT_FOR);

export function readSaved(key) {
  const row = db.prepare('SELECT data, fetched_at, expires FROM cache WHERE key = ?').get(key);
  return row ? { data: JSON.parse(row.data), fetchedAt: row.fetched_at, expires: row.expires } : {};
}

export const save = (key, { data, fetchedAt, expires }) => db.prepare(
  'INSERT OR REPLACE INTO cache (key, data, fetched_at, expires, shape) VALUES (?, ?, ?, ?, ?)',
).run(key, JSON.stringify(data), fetchedAt, expires, SHAPE);

export const savedKeys = () => db.prepare('SELECT key FROM cache').all().map((row) => row.key);
export const forget = (key) => db.prepare('DELETE FROM cache WHERE key = ?').run(key);
export const forgetSaved = () => db.exec('DELETE FROM cache');

// The queue of changes. States: waiting, saving, failed, saved (kept as history), and cleared.
// How long a saved change still counts towards what the page shows, and how long it stays in the history.
export const RECENT = 300_000;
const HISTORY = 30 * 86_400_000;
export const clearHistory = (url) => db.prepare("UPDATE pending SET state = 'cleared' WHERE url = ? AND state = 'saved'").run(url);
export const pendingFor = (url) => db.prepare('SELECT * FROM pending WHERE url = ? ORDER BY id').all(url);

// One that failed stays until it is removed, or retried.
export function addPending(url, key, change) {
  db.prepare('INSERT INTO pending (url, key, change, queued_at) VALUES (?, ?, ?, ?)').run(url, key, JSON.stringify(change), Date.now());
}

export function updatePending(id, fields) {
  const names = Object.keys(fields);
  db.prepare(`UPDATE pending SET ${names.map((n) => `${n} = ?`).join(', ')} WHERE id = ?`).run(...names.map((n) => fields[n]), id);
}

export const retryPending = (url, id) => db.prepare(
  "UPDATE pending SET state = 'waiting', error = '', ask = '', queued_at = ? WHERE url = ? AND id = ? AND state = 'failed'",
).run(Date.now(), url, id);

// One that is being sent cannot be taken back.
export const removePending = (url, id) => db.prepare("DELETE FROM pending WHERE url = ? AND id = ? AND state != 'saving'").run(url, id);

const alive = (pid) => {
  try { return process.kill(pid, 0); } catch (e) { return e.code === 'EPERM'; }
};

// The oldest waiting change, marked as this process's. Only one is sent at a time, even with two
// copies of Pulse open on the same database. One left by a copy that stopped goes back to waiting.
export function claimPending(url) {
  // A cleared one is kept while the page may still need it.
  db.prepare("DELETE FROM pending WHERE (state = 'saved' AND saved_at < ?) OR (state = 'cleared' AND saved_at < ?)")
    .run(Date.now() - HISTORY, Date.now() - RECENT);
  for (const { id, owner, change, moved } of db.prepare("SELECT id, owner, change, moved FROM pending WHERE state = 'saving'").all()) {
    if (alive(owner)) return null;
    const left = JSON.parse(change);
    // An issue being created may already be in Jira, so it is not sent again by itself.
    if (left.create && !moved) {
      updatePending(id, { state: 'failed', error: 'Pulse stopped while creating this. Check Jira before creating it again.', change: JSON.stringify({ ...left, unsure: true }) });
    } else updatePending(id, { state: 'waiting' });
  }
  const row = db.prepare("SELECT * FROM pending WHERE url = ? AND state = 'waiting' ORDER BY id LIMIT 1").get(url);
  if (!row) return null;
  const claimed = db.prepare("UPDATE pending SET state = 'saving', owner = ? WHERE id = ? AND state = 'waiting'").run(process.pid, row.id);
  return claimed.changes ? row : null;
}
