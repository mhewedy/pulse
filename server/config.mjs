// Where this is installed and what it listens on. The Jira connection is in settings.mjs.
import { existsSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const ROOT = new URL('../', import.meta.url);
// For what must not travel with this folder: the token's key and the cache.
const BASE = process.env.LOCALAPPDATA || join(homedir(), '.config');
const HOME = join(BASE, 'pulse');
const EARLIER = join(BASE, 'sprint-dashboard');
// Moved once from its earlier name. While something holds it open, it is used where it is.
const waiting = () => !existsSync(HOME) && existsSync(EARLIER);
if (waiting()) {
  try { renameSync(EARLIER, HOME); } catch {}
}
export const LOCAL_DIR = waiting() ? EARLIER : HOME;

export const PORT = Number(process.env.PORT) || 8787;
export const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
