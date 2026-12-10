// Talks to the local server.
export async function get(path) {
  const res = await fetch(path).catch(() => {
    throw new Error('Cannot reach the local server. Is "node server.mjs" still running?');
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}

export async function put(path, value) {
  const res = await fetch(path, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}
