// Talks to the local server.
export async function get(path) {
  const res = await fetch(path).catch(() => {
    throw new Error('Cannot reach the local server. Is "node server.mjs" still running?');
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}

async function send(method, path, value) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  });
  const body = await res.json();
  // "ask" lists the fields Jira wants filled in before it will do this.
  if (!res.ok) throw Object.assign(new Error(body.error), { ask: body.ask });
  return body;
}

export const put = (path, value) => send('PUT', path, value);
export const post = (path, value) => send('POST', path, value);
export const remove = (path) => send('DELETE', path, {});

// What was last offered to issues of their type in this status, or null if any type is new.
async function remembered(list, status) {
  const projects = new Set(list.map((i) => i.key.split('-')[0]));
  if (projects.size !== 1) return null;
  const query = new URLSearchParams([['status', status], ...[...new Set(list.map((i) => i.type))].map((type) => ['type', type])]);
  const { data } = await get(`/api/project/${[...projects][0]}/remembered-moves?${query}`);
  if (!list.every((i) => data[i.type])) return null;
  // An issue that has a release keeps it, so none is asked for.
  return Object.fromEntries(list.map((i) => [i.key, i.versions?.length ? data[i.type].map(({ versions, ...move }) => move) : data[i.type]]));
}

// As movesFor, but answering from memory where it can; then(moves) follows if Jira says otherwise.
export async function movesAtOnce(list, status, then) {
  const known = await remembered(list, status).catch(() => null);
  if (!known) return movesFor(list, status);
  // Should Jira not answer, what is remembered stands: it is checked again when the move is saved.
  movesFor(list, status).then((now) => {
    if (list.some((i) => JSON.stringify(now[i.key]) !== JSON.stringify(known[i.key]))) then(now);
  }, () => {});
  return known;
}

// What Jira lets each of these issues do from the status they are in: { key: moves }.
export async function movesFor(list, status) {
  const all = {};
  for (let n = 0; n < list.length; n += 100) {
    const keys = list.slice(n, n + 100).map((i) => i.key).join(',');
    Object.assign(all, (await get(`/api/moves/${keys}?status=${encodeURIComponent(status)}`)).data);
  }
  return all;
}
