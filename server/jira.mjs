// Calls to Jira, and the cache that keeps them within its rate limit.
import { setTimeout as sleep } from 'node:timers/promises';
import { JIRA, TOKEN } from './config.mjs';

export async function jira(path, attempt = 1) {
  const res = await fetch(JIRA + path, {
    headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(30_000),
    redirect: 'error',
  });
  if (res.ok) return res.json();
  if (res.status === 429 && attempt <= 3) {
    await sleep(Math.max(Number(res.headers.get('retry-after')) || 0, 10) * 1000);
    return jira(path, attempt + 1);
  }
  if (res.status === 401) throw new Error('Jira rejected the token (401). Check JIRA_TOKEN in .env.');
  if (res.status === 429) throw new Error('Jira rate limit reached. Retrying shortly.');
  throw new Error(`Jira returned ${res.status}.`);
}

// Jira allows about 6 requests a minute, so every answer is cached and shared.
const cache = new Map();

export async function cached(key, ttl, load) {
  const entry = cache.get(key) ?? {};
  cache.set(key, entry);
  if (Date.now() >= (entry.expires ?? 0)) {
    entry.pending ??= load()
      .then((data) => {
        Object.assign(entry, { data, error: null, fetchedAt: Date.now(), expires: Date.now() + ttl });
      })
      .catch((e) => {
        console.error(`${key}: ${e.message}`);
        Object.assign(entry, { error: e.message, expires: Date.now() + 30_000 });
      })
      .finally(() => (entry.pending = null));
    await entry.pending;
  }
  if (!entry.data) throw new Error(entry.error);
  return { data: entry.data, fetchedAt: entry.fetchedAt, error: entry.error };
}

// Drops cached answers that a change in Jira has made old.
export function forgetIssues() {
  for (const name of cache.keys()) {
    if (name.includes(' sprint ') || name.startsWith('history ') || name.startsWith('user ')) cache.delete(name);
  }
}

// Every change to Jira goes through here. Returns Jira's reply.
export const write = (method, path, body) => fetch(JIRA + path, {
  method,
  headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
  signal: AbortSignal.timeout(30_000),
  redirect: 'error',
});
