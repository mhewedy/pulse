// Settings from the environment and .env.
export const ROOT = new URL('../', import.meta.url);

try {
  process.loadEnvFile(new URL('.env', ROOT));
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
}

export const TOKEN = process.env.JIRA_TOKEN?.trim();
// The address of your Jira, without a trailing slash.
export const JIRA = process.env.JIRA_URL?.trim().replace(/\/+$/, '');
if (!TOKEN || !JIRA) {
  console.error('JIRA_URL and JIRA_TOKEN must be set. Copy .env.example to .env and fill them in.');
  process.exit(1);
}

export const PORT = Number(process.env.PORT) || 8787;
export const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
