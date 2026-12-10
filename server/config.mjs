// Where this is installed and what it listens on. The Jira connection is in settings.mjs.
export const ROOT = new URL('../', import.meta.url);

export const PORT = Number(process.env.PORT) || 8787;
export const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
