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

// What Jira lets each of these issues do from the status they are in: { key: moves }.
export async function movesFor(list, status) {
  const all = {};
  for (let n = 0; n < list.length; n += 100) {
    const keys = list.slice(n, n + 100).map((i) => i.key).join(',');
    Object.assign(all, (await get(`/api/moves/${keys}?status=${encodeURIComponent(status)}`)).data);
  }
  return all;
}
