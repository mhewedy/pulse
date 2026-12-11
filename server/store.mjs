// Jira's answers on disk, so a restart does not start from nothing. Kept beside the key, outside
// this folder: they hold issue titles and names, and are rewritten far too often to sync.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { LOCAL_DIR, ROOT } from './config.mjs';

const KEPT_FOR = 7 * 86_400_000;

function open() {
  mkdirSync(LOCAL_DIR, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(process.env.CACHE_FILE || join(LOCAL_DIR, 'cache.db'));
  db.exec('CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, data TEXT NOT NULL, fetched_at INTEGER NOT NULL, expires INTEGER NOT NULL, shape TEXT NOT NULL)');
  return db;
}

// Answers saved by other loading code may not look as the page now expects.
const shape = createHash('sha1').update(readFileSync(new URL('server/loaders.mjs', ROOT))).digest('hex');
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
