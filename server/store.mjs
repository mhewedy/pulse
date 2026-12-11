// Jira's answers on disk, so a restart does not start from nothing. Kept beside the key, outside
// this folder: they hold issue titles and names, and are rewritten far too often to sync.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { LOCAL_DIR } from './config.mjs';

const KEPT_FOR = 7 * 86_400_000;

function open() {
  mkdirSync(LOCAL_DIR, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(process.env.CACHE_FILE || join(LOCAL_DIR, 'cache.db'));
  db.exec('CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, data TEXT NOT NULL, fetched_at INTEGER NOT NULL, expires INTEGER NOT NULL, shape TEXT NOT NULL)');
  return db;
}

// Raise this only when a loader starts returning something the page cannot read from an old copy.
// Anything saved under another number is dropped; other code changes keep what is saved.
const shape = '1';
const db = open();
db.prepare('DELETE FROM cache WHERE shape != ? OR fetched_at < ?').run(shape, Date.now() - KEPT_FOR);

export function readSaved(key) {
  const row = db.prepare('SELECT data, fetched_at, expires FROM cache WHERE key = ?').get(key);
  return row ? { data: JSON.parse(row.data), fetchedAt: row.fetched_at, expires: row.expires } : {};
}

export const save = (key, { data, fetchedAt, expires }) => db.prepare(
  'INSERT OR REPLACE INTO cache (key, data, fetched_at, expires, shape) VALUES (?, ?, ?, ?, ?)',
).run(key, JSON.stringify(data), fetchedAt, expires, shape);

export const savedKeys = () => db.prepare('SELECT key FROM cache').all().map((row) => row.key);
export const forget = (key) => db.prepare('DELETE FROM cache WHERE key = ?').run(key);
export const forgetSaved = () => db.exec('DELETE FROM cache');
