// Pulse against a made-up Jira, to try changes without touching a real one: node scripts/fake-jira.mjs
// Pulse opens at http://localhost:8797 and keeps its data in a temporary folder, apart from yours.
// Set KEEP=1 to keep that data from the last run, and FAKE_PORT or PORT to change the ports.
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FAKE = Number(process.env.FAKE_PORT) || 8798;
const PORT = Number(process.env.PORT) || 8797;
const DATA = join(tmpdir(), `pulse-fake-${PORT}`);

const person = (name, displayName) => ({ name, key: name, displayName, active: true });
const alex = person('arivera', 'Alex Rivera');
const sam = person('slee', 'Sam Lee');
const people = [alex, sam];

const issues = [];
const then = '2026-12-01T08:00:00.000+0000';
function add(summary, type, status, assignee) {
  const issue = {
    key: `ORB-${issues.length + 1}`,
    fields: {
      summary, assignee, reporter: alex, created: then, updated: then,
      status: { name: status, statusCategory: { key: 'new' } },
      issuetype: { name: type, subtask: false },
      priority: { name: 'Low' },
    },
    changelog: { histories: [] },
  };
  issues.push(issue);
  return issue;
}
add('Set up the store page', 'Technical-Task', 'Open', alex);
add('Cart total is wrong', 'Bug', 'Open', alex);
add('Check the payment screen', 'Task', 'Testing', sam);
// FAKE_END_DAYS=3 ends the sprint that many days from now.
// FAKE_FINISHED=20 adds that many finished issues with a status history, for the charts built on it.
for (let n = 0; n < (Number(process.env.FAKE_FINISHED) || 0); n++) {
  const issue = add(`Finished piece of work ${n + 1}`, n % 4 ? 'Task' : 'Bug', 'Done', n % 2 ? alex : sam);
  const day = 86_400_000;
  const began = Date.now() - (11 - (n % 10)) * day;
  const took = 1 + ((n * 7) % 9) * 0.8 + (n % 5 === 0 ? 6 : 0);
  const at = (time) => new Date(time).toISOString().replace('Z', '+0000');
  const status = (time, from, to) => ({ created: at(time), items: [{ field: 'status', fromString: from, toString: to }] });
  issue.changelog.histories = [status(began, 'Open', 'In Progress'), status(began + (took / 2) * day, 'In Progress', 'Testing'), status(began + took * day, 'Testing', 'Done')]; // oldest first, as Jira sends them
}
const inSprint = new Set(issues.map((i) => i.key));

// What goes wrong on purpose: ORB-3 cannot be reassigned and its move asks for a reason,
// and the first reassign is told to wait, as by Jira's rate limit.
const start = { id: '2', name: 'Start', to: { name: 'In Progress' }, fields: {} };
const close = { id: '3', name: 'Close', to: { name: 'Done' }, fields: {} };
const reason = { customfield_1: { required: true, name: 'Reason', schema: { type: 'string' } } };
// A Technical-Task goes only to In Progress; others may also go straight to Done.
const movesFor = (issue) => (issue.fields.issuetype.name === 'Technical-Task' ? [start] : issue.key === 'ORB-3' ? [close] : [start, close]);
let limited = false;

createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  const send = (status, body, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };
  let text = '';
  for await (const chunk of req) text += chunk;
  const body = text ? JSON.parse(text) : null;
  if (req.method !== 'GET') console.log('WRITE', req.method, pathname, text);

  if (req.method === 'POST' && pathname === '/rest/api/2/issue') {
    const f = body.fields;
    // A title with "refuse" in it is turned down.
    if (f.summary.includes('refuse')) return send(400, { errorMessages: [], errors: { summary: 'Jira does not like this title.' } });
    const made = add(f.summary, f.issuetype.name, 'Open', people.find((p) => p.name === f.assignee?.name) ?? null);
    return send(201, { key: made.key });
  }
  if (req.method === 'POST' && pathname === '/rest/agile/1.0/sprint/24/issue') {
    body.issues.forEach((k) => inSprint.add(k));
    return send(204);
  }

  const one = issues.find((i) => pathname === `/rest/api/2/issue/${i.key}` || pathname.startsWith(`/rest/api/2/issue/${i.key}/`));
  if (one) {
    if (req.method === 'GET') {
      const transitions = one.key === 'ORB-3' ? [{ ...close, fields: reason }] : movesFor(one);
      return send(200, { ...one, transitions });
    }
    if (req.method === 'POST') {
      one.fields.status.name = body.transition.id === start.id ? 'In Progress' : 'Done';
      return send(204);
    }
    if (req.method === 'PUT' && !pathname.endsWith('/assignee') && body?.fields?.summary) {
      one.fields.summary = body.fields.summary;
      return send(204);
    }
    if (req.method === 'PUT' && pathname.endsWith('/assignee')) {
      if (one.key === 'ORB-3') return send(403, { errorMessages: ['You cannot assign this one.'] });
      if (!limited) {
        limited = true;
        return send(429, undefined, { 'retry-after': '20' });
      }
      one.fields.assignee = people.find((p) => p.name === body.name);
      return send(204);
    }
  }

  const held = issues.filter((i) => inSprint.has(i.key));
  if (pathname === '/rest/api/2/myself') return send(200, alex);
  if (pathname === '/rest/api/2/project') return send(200, [{ key: 'ORB', name: 'Orbit Store' }]);
  if (pathname.endsWith('/role')) return send(403, {});
  if (pathname === '/rest/agile/1.0/board') return send(200, { values: [{ id: 1 }], isLast: true });
  if (pathname === '/rest/agile/1.0/board/1/sprint') return send(200, { values: [{ id: 24, name: 'Sprint 24', state: 'active', startDate: new Date(Date.now() - 12 * 86_400_000).toISOString(), endDate: new Date(Date.now() + (Number(process.env.FAKE_END_DAYS) || 16) * 86_400_000).toISOString() }], isLast: true });
  if (pathname === '/rest/agile/1.0/sprint/24/issue' || pathname === '/rest/api/2/search') {
    return send(200, { total: held.length, issues: held.map((i) => ({ ...i, transitions: movesFor(i) })) });
  }
  send(404, {});
}).listen(FAKE, '127.0.0.1');

if (!process.env.KEEP) rmSync(DATA, { recursive: true, force: true });
const server = fileURLToPath(new URL('../server.mjs', import.meta.url));
const app = spawn(process.execPath, [server], { env: { ...process.env, LOCALAPPDATA: DATA, PORT: String(PORT) }, stdio: 'inherit' });
process.on('exit', () => app.kill());

// Points that Pulse at the fake, once it is listening.
for (let i = 0; i < 40; i++) {
  await new Promise((r) => setTimeout(r, 250));
  try {
    await fetch(`http://localhost:${PORT}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: `http://127.0.0.1:${FAKE}`, token: 'made-up-token' }),
    });
    break;
  } catch {}
}
