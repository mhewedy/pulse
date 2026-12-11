// Where this is installed and what it listens on. The Jira connection is in settings.mjs.
import { homedir } from 'node:os';
import { join } from 'node:path';

export const ROOT = new URL('../', import.meta.url);
// For what must not travel with this folder: the token's key and the cache.
export const LOCAL_DIR = join(process.env.LOCALAPPDATA || join(homedir(), '.config'), 'sprint-dashboard');

export const PORT = Number(process.env.PORT) || 8787;
export const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
