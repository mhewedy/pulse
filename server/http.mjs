// Request and response helpers.
import { HOSTS } from './config.mjs';

export async function readJson(req, limit = 4000) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > limit) throw new Error('Request too large');
  }
  return JSON.parse(body);
}

// Only this dashboard may write: other sites cannot send JSON here without a CORS permission we never give.
export function mayWrite(req) {
  const { origin, 'content-type': type } = req.headers;
  return (!origin || HOSTS.has(origin.replace(/^http:\/\//, ''))) && Boolean(type?.startsWith('application/json'));
}

export function send(res, status, type, body) {
  res.writeHead(status, {
    'Content-Type': `${type}; charset=utf-8`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

export const json = (res, status, value) => send(res, status, 'application/json', JSON.stringify(value));
