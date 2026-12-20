// Calls to Jira, and the cache that keeps them within its rate limit.
import { setTimeout as sleep } from 'node:timers/promises';
import { connection } from './settings.mjs';
import { readSaved, save, savedKeys, forget, forgetSaved } from './db.mjs';

// The page shows these as they are, where Node only says "fetch failed".
const unreached = (e) => {
  throw new Error(e.name === 'TimeoutError' ? 'Jira took too long to answer.' : "Can't reach Jira.");
};

function connected() {
  const found = connection();
  if (!found) throw new Error('Jira is not set up yet.');
  return found;
}

// Whose token this is. Throws a message fit for the setup screen when it does not work.
export async function whoIs(url, token) {
  const res = await fetch(`${url}/rest/api/2/myself`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(30_000),
    redirect: 'error',
  }).catch(() => {
    throw new Error(`Could not reach ${url}.`);
  });
  if (res.status === 401 || res.status === 403) throw new Error('Jira rejected the token.');
  if (res.status === 429) throw new Error('Jira rate limit reached. Try again in a minute.');
  if (!res.ok) throw new Error(`Jira returned ${res.status}. Check the address.`);
  const me = await res.json().catch(() => null);
  if (!me?.name) throw new Error('That address did not answer like Jira.');
  return me.displayName || me.name;
}

// Until when a call is being held back by Jira's rate limit, to tell the page.
export let heldUntil = 0;
async function holdOff(res) {
  const ms = Math.max(Number(res.headers.get('retry-after')) || 0, 10) * 1000;
  heldUntil = Date.now() + ms;
  await sleep(ms);
}

// onWait is told when a call is held back by the rate limit, and when it goes on.
export async function jira(path, attempt = 1, timeout = 30_000, onWait = () => {}) {
  const { url, token } = connected();
  const res = await fetch(url + path, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(timeout),
    redirect: 'error',
  }).catch(unreached);
  if (res.ok) return res.json();
  if (res.status === 429 && attempt <= 3) {
    onWait(true);
    await holdOff(res);
    onWait(false);
    return jira(path, attempt + 1, timeout, onWait);
  }
  // Jira also answers 401 to someone it has signed in who lacks a permission, so tell the two apart.
  const user = res.headers.get('x-ausername');
  if ((res.status === 401 || res.status === 403) && user && user !== 'anonymous') {
    const detail = await res.json().catch(() => ({}));
    throw Object.assign(new Error(detail.errorMessages?.join(' ') || 'You do not have permission for this in Jira.'), { denied: true });
  }
  if (res.status === 401) throw new Error('Jira rejected the token (401). Enter a new one in Jira settings.');
  if (res.status === 429) throw Object.assign(new Error('Jira rate limit reached. Retrying shortly.'), { busy: true });
  throw new Error(`Jira returned ${res.status}.`);
}

// Jira allows about 6 requests a minute, so every answer is cached and shared, on disk too.
const cache = new Map();

// Which moves an issue allows are only good for a minute, so they are not worth saving.
const passing = (key) => key.startsWith('moves ');

// With behind, an old answer is returned at once (marked as refreshing) while a new one is read.
// With fresh, the answer is read again even if the cached one is still good.
export async function cached(key, ttl, load, { behind = false, fresh = false } = {}) {
  const entry = cache.get(key) ?? (passing(key) ? {} : readSaved(key));
  cache.set(key, entry);
  if (fresh || Date.now() >= (entry.expires ?? 0)) {
    entry.pending ??= load()
      .then((data) => {
        Object.assign(entry, { data, error: null, fetchedAt: Date.now(), expires: Date.now() + ttl });
        // Not if it was dropped while being read: that answer is already out of date.
        if (cache.get(key) === entry && !passing(key)) save(key, entry);
      })
      .catch((e) => {
        console.error(`${key}: ${e.message}`);
        Object.assign(entry, { error: e.message, expires: Date.now() + 30_000 });
      })
      .finally(() => (entry.pending = null));
    if (!(behind && entry.data)) await entry.pending;
  }
  if (!entry.data) throw new Error(entry.error);
  return { data: entry.data, fetchedAt: entry.fetchedAt, error: entry.error, refreshing: Boolean(entry.pending) };
}

// Drops cached answers that a change in Jira has made old.
export function forgetIssues() {
  for (const name of new Set([...cache.keys(), ...savedKeys()])) {
    if (name.includes(' sprint ') || name.startsWith('history ') || name.startsWith('user ')) {
      cache.delete(name);
      forget(name);
    }
  }
}

export function forgetOne(name) {
  cache.delete(name);
  forget(name);
}

// Drops everything, for when the connection changes.
export function forgetAll() {
  cache.clear();
  forgetSaved();
}

// Every change to Jira goes through here. Returns Jira's reply.
// A rate-limited request was not carried out, so it is safe to wait and send it again.
export async function write(method, path, body, attempt = 1) {
  const { url, token } = connected();
  const res = await fetch(url + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
    redirect: 'error',
  }).catch(unreached);
  if (res.status !== 429 || attempt > 6) return res;
  await holdOff(res);
  return write(method, path, body, attempt + 1);
}
