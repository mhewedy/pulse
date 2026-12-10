// The local SQLite database: tags, hidden members and the Jira connection.
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { ROOT } from './config.mjs';

// Roles and notes you give people, keyed by Jira username.
const db = new DatabaseSync(process.env.DB_FILE || fileURLToPath(new URL('people.db', ROOT)));
db.exec(`CREATE TABLE IF NOT EXISTS people (
  username TEXT PRIMARY KEY,
  role TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
)`);
export const ROLES = new Set(['', 'DEV', 'QA']);

// Name and Jira key let someone be suggested in sprints where they hold nothing.
const columns = db.prepare('PRAGMA table_info(people)').all().map((c) => c.name);
for (const column of ['name', 'jira_key']) {
  if (!columns.includes(column)) db.exec(`ALTER TABLE people ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`);
}

// Members you have hidden, separately in each project.
db.exec('CREATE TABLE IF NOT EXISTS hidden (project TEXT NOT NULL, username TEXT NOT NULL, PRIMARY KEY (project, username))');

// Named values: the Jira connection (token encrypted, see settings.mjs) and each project's feature words.
db.exec('CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL)');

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
