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
let tightened = false;
const DATA = join(tmpdir(), `pulse-fake-${PORT}`);

const person = (name, displayName) => ({ name, key: name, displayName, active: true });
const alex = person('arivera', 'Alex Rivera');
const sam = person('slee', 'Sam Lee');
const kim = person('kpark', 'Kim Park');
const jo = person('jokafor', 'Jo Okafor');
const people = [alex, sam, kim, jo];
const DAY = 86_400_000;
const stamp = (time) => new Date(time).toISOString().replace('Z', '+0000');
const SPRINT_FIELD = 'customfield_10020';
const sprintText = (id) => `com.atlassian.greenhopper.service.sprint.Sprint@${id.toString(16)}[id=${id},rapidViewId=1,state=${id === 24 ? 'ACTIVE' : 'CLOSED'},name=Sprint ${id}]`;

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
  // Nothing finishes in the future: it took no longer than the time since it began.
  const took = Math.min(1 + ((n * 7) % 9) * 0.8 + (n % 5 === 0 ? 6 : 0), (Date.now() - began) / day - 0.1);
  const at = (time) => new Date(time).toISOString().replace('Z', '+0000');
  const status = (time, from, to) => ({ created: at(time), items: [{ field: 'status', fromString: from, toString: to }] });
  issue.changelog.histories = [status(began, 'Open', 'In Progress'), status(began + (took / 2) * day, 'In Progress', 'Testing'), status(began + took * day, 'Testing', 'Done')]; // oldest first, as Jira sends them
}
// FAKE_ACTIVE=40 (the default with FAKE_FINISHED) adds that many issues still moving through the sprint's columns,
// across all four people and a few types, some unassigned, each with the history of the steps it has taken.
const COLUMNS = ['Open', 'In Progress', 'Development', 'Code Review', 'Deployment', 'Testing', 'Awaiting Release'];
const ACTIVE = process.env.FAKE_ACTIVE !== undefined ? Number(process.env.FAKE_ACTIVE) : process.env.FAKE_FINISHED ? 40 : 0;
const titles = ['Total ignores the discount code', 'Variant picker resets on refresh', 'Product images load stretched', 'Tidy the release scripts', 'As a shopper, I want to reorder from an old order', 'Upgrade the image service', 'Search ignores accents', 'Checkout button hidden on small screens', 'Wishlist count is off by one', 'Add tracking links to the email'];
for (let n = 0; n < ACTIVE; n++) {
  const column = [0, 0, 1, 2, 2, 2, 3, 3, 4, 4, 5, 5, 5, 6][n % 14];
  const type = n % 3 === 0 ? 'Bug' : n % 7 === 0 ? 'Story' : n % 11 === 0 ? 'Test Case' : 'Task';
  const who = n % 6 === 5 ? null : people[(n * 5) % people.length];
  const issue = add(`${titles[n % titles.length]}`, type, COLUMNS[column], who);
  issue.fields.status.statusCategory.key = column === 0 ? 'new' : 'indeterminate';
  issue.fields.priority = { name: ['Low', 'Medium', 'High', 'Critical'][(n * 3) % 4] };
  const began = Date.now() - (1 + ((n * 2) % 11)) * DAY;
  issue.fields.created = stamp(began - (n % 3) * DAY);
  const step = (time, from, to, by) => ({ created: stamp(time), author: by, items: [{ field: 'status', fromString: from, toString: to }] });
  issue.changelog.histories = COLUMNS.slice(1, column + 1).map((to, k) => step(Math.min(began + k * 0.7 * DAY, Date.now() - 60_000 * (60 - k)), COLUMNS[k], to, people[(n + k) % people.length]));
}
for (const i of issues) i.fields[SPRINT_FIELD] = [sprintText(24)];
// Fix versions are set late: some issues past Dev have one, a few were missed.
const dayFrom = (days) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const sprintRelease = { id: '32', name: 'Release 3.2', releaseDate: dayFrom(Number(process.env.FAKE_END_DAYS) || 16), released: false };
const patch = { id: '311', name: 'Release 3.1.1', releaseDate: dayFrom(3), released: false };
const old = { id: '30', name: 'Release 3.0', releaseDate: dayFrom(-20), released: true };
const versions = [old, patch, sprintRelease];
issues.filter((i) => ['Testing', 'Awaiting Release', 'Done'].includes(i.fields.status.name)).forEach((issue, n) => {
  if (n % 9 !== 4) issue.fields.fixVersions = [n % 7 === 3 ? patch : n % 11 === 5 ? old : sprintRelease];
});
const inSprint = new Set(issues.map((i) => i.key));

// FAKE_HISTORY=80 (the default with FAKE_FINISHED) adds that many older issues from the four months before, in
// sprints 19 to 23, each with a status history by various people; some were reopened and a few are still open.
const HISTORY = process.env.FAKE_HISTORY !== undefined ? Number(process.env.FAKE_HISTORY) : process.env.FAKE_FINISHED ? 80 : 0;
for (let n = 0; n < HISTORY; n++) {
  const sprint = 19 + (n % 5);
  const created = Date.now() - (130 - (sprint - 19) * 27 - (n % 9)) * DAY;
  const who = people[(n * 3) % people.length];
  const open = n % 13 === 0;
  const issue = add(`Older piece of work ${n + 1}`, n % 5 === 0 ? 'Bug' : n % 7 === 0 ? 'Technical-Task' : 'Task', open ? 'In Progress' : 'Done', who);
  issue.fields.created = issue.fields.updated = stamp(created);
  issue.fields[SPRINT_FIELD] = [sprintText(sprint)];
  const step = (time, from, to, by) => ({ created: stamp(time), author: by, items: [{ field: 'status', fromString: from, toString: to }] });
  const took = 2 + ((n * 5) % 8);
  const histories = [step(created + DAY, 'Open', 'In Progress', who), step(created + (1 + took / 2) * DAY, 'In Progress', 'Testing', who)];
  if (!open) histories.push(step(created + (1 + took) * DAY, 'Testing', 'Done', people[(n + 1) % people.length]));
  if (n % 11 === 0 && !open) histories.push(step(created + (2 + took) * DAY, 'Done', 'In Progress', who), step(created + (3 + took) * DAY, 'In Progress', 'Done', who));
  issue.changelog.histories = histories;
}


// Some of the sprint release was worked on elsewhere: an older sprint, or none.
issues.filter((i) => !inSprint.has(i.key)).slice(-6).forEach((issue, n) => {
  issue.fields.fixVersions = [sprintRelease];
  if (n % 2) delete issue.fields[SPRINT_FIELD];
  if (n < 4) issue.fields.status = { name: n % 2 ? 'Testing' : 'Deployment', statusCategory: { key: 'indeterminate' } };
});

// What goes wrong on purpose: ORB-3 cannot be reassigned and its move asks for a reason,
// and the first reassign is told to wait, as by Jira's rate limit.
const start = { id: '2', name: 'Start', to: { name: 'In Progress' }, fields: {} };
const close = { id: '3', name: 'Close', to: { name: 'Done' }, fields: {} };
const reason = { customfield_1: { required: true, name: 'Reason', schema: { type: 'string' } } };
// A Technical-Task goes only to In Progress; others may also go straight to Done.
// A Change's two ways on from Open.
const deploys = [
  { id: '11', name: 'Deploy automatically', to: { name: 'Deploying' }, fields: { customfield_31: { required: false, name: 'Source branch', schema: { type: 'string' } }, customfield_34: { required: false, name: 'Is it a small change', schema: { type: 'option-with-child' }, allowedValues: [{ id: '41', value: 'Yes', children: [{ id: '43', value: 'Trivial' }] }, { id: '42', value: 'No', children: [{ id: '44', value: 'Usual' }] }] } } },
  { id: '12', name: 'Deploy by hand', to: { name: 'Checking' }, fields: {
    customfield_32: { required: true, name: 'What is shipped', schema: { type: 'option' }, allowedValues: [{ id: '1', value: 'Application' }, { id: '2', value: 'Both' }] },
    customfield_33: { required: false, name: 'Start time', schema: { type: 'datetime' } },
  } },
];
const movesFor = (issue) => (issue.fields.issuetype.name === 'Change' ? (issue.fields.status.name === 'Open' ? deploys : [close]) : issue.fields.issuetype.name === 'Technical-Task' ? [start] : issue.key === 'ORB-3' ? [close] : [start, close]);
let limited = false;
const created = []; // sprints made while running

// What a Change has on its screens.
const changeFields = () => [
    ...['summary', 'description', 'fixVersions', 'reporter'].map((id) => ({ fieldId: id, name: id, required: id !== 'description' })),
    { fieldId: 'customfield_2', name: 'Risk', required: true, schema: { type: 'option' }, allowedValues: [{ id: '7', value: 'Low' }, { id: '8', value: 'High' }] },
    { fieldId: 'customfield_3', name: 'Scope', required: true, schema: { type: 'option' }, allowedValues: [{ id: '31', value: 'Application' }, { id: '32', value: 'Both' }] },
    { fieldId: 'customfield_4', name: 'Service', schema: { type: 'any', custom: 'x:rlabs-customfield-default-object' } },
    { fieldId: 'customfield_5', name: 'Planned start', schema: { type: 'datetime', custom: 'x:datetime' } },
    { fieldId: 'customfield_6', name: 'Justification', schema: { type: 'string', custom: 'x:textarea' } },
    ...(tightened ? [{ fieldId: 'customfield_8', name: 'Approver note', required: true, schema: { type: 'string', custom: 'x:textfield' } }] : []),
    { fieldId: 'customfield_9', name: 'Is there a change in the database?', schema: { type: 'option' }, allowedValues: [{ id: '91', value: 'Yes' }, { id: '92', value: 'No' }] },
    { fieldId: 'customfield_10', name: 'Impacted Tables and Columns', schema: { type: 'string', custom: 'x:textarea' } },
    { fieldId: 'customfield_7', name: 'A table', schema: { type: 'string', custom: 'x:stagil-table-field' } },
  ];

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

  if (pathname === '/rest/api/2/issue/createmeta/ORB/issuetypes') return send(200, { values: [{ id: '1', name: 'Task' }, { id: '50', name: 'Change' }], isLast: true });
  if (pathname === '/rest/api/2/issue/createmeta/ORB/issuetypes/50') return send(200, { isLast: true, values: changeFields() });
  if (pathname === '/rest/api/2/search' && /cf\[31\] is not EMPTY/.test(new URL(req.url, 'http://localhost').searchParams.get('jql') ?? '')) {
    return send(200, { total: 3, issues: ['store:store-api:master', 'store:store-web:master', 'store:store-api:master'].map((v) => ({ fields: { customfield_31: v } })) });
  }
  if (pathname === '/rest/api/2/search' && /issuetype = 50/.test(new URL(req.url, 'http://localhost').searchParams.get('jql') ?? '')) {
    const past = (summary) => ({ fields: { summary, fixVersions: [{ id: '30' }], customfield_2: { id: '7' }, customfield_3: { id: '31' }, customfield_4: ['Store (SRV-9)'], customfield_5: '2026-11-01T10:00:00.000+0300' } });
    return send(200, { issues: [past('Frontend Change - search'), past('API Change - search')] });
  }
  if (req.method === 'POST' && pathname === '/rest/api/2/issue' && body.fields.issuetype.id === '50') {
    // A field made required after the form was read, as an administrator might.
    if (body.fields.summary.includes('tighten')) tightened = true;
    if (tightened && !body.fields.customfield_8) return send(400, { errorMessages: ['Approver note is required.'] });
    if (body.fields.summary.includes('refuse')) return send(400, { errorMessages: ['Jira does not like this Change.'] });
    const made = add(body.fields.summary, 'Change', 'Open', null);
    made.fields.description = body.fields.description;
    Object.assign(made.fields, body.fields, { issuetype: made.fields.issuetype });
    console.log('CHANGE', JSON.stringify(body.fields));
    // Some of what its later moves show is filled in already.
    Object.assign(made.fields, { customfield_31: 'store:store-web:master', customfield_32: { id: '2' }, customfield_33: '2026-12-17T16:19:00.000+0300', customfield_34: { id: '42', child: { id: '44' } } });
    // As after a deployment; a Frontend one has not had it yet.
    if (!body.fields.summary.includes('Frontend')) {
      Object.assign(made.fields, { customfield_90: '33700001', customfield_91: '[82|https://ci.example.com/job/store-api/82]', customfield_92: 'Done' });
    }
    made.fields.fixVersions = body.fields.fixVersions.map(({ id }) => versions.find((v) => v.id === id));
    return send(201, { key: made.key });
  }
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

  if (pathname === '/rest/api/2/project/ORB/versions') return send(200, versions);
  if (req.method === 'POST' && pathname === '/rest/api/2/version') {
    // As for someone who does not administer the project.
    if (body.name.includes('refuse')) return send(403, { errorMessages: ['You do not have permission to create versions.'] });
    const made = { id: String(100 + versions.length), name: body.name, releaseDate: body.releaseDate, released: false };
    versions.push(made);
    return send(201, made);
  }
  const version = versions.find((v) => pathname === `/rest/api/2/version/${v.id}`);
  if (version && req.method === 'PUT') {
    Object.assign(version, body);
    return send(200, version);
  }

  if (pathname === '/rest/scriptrunner/latest/custom/restartBuild') {
    console.log('PRESSED restart', req.url);
    return send(200, { title: 'Restart', body: 'The build was <b>restarted</b>.' });
  }

  const one = issues.find((i) => pathname === `/rest/api/2/issue/${i.key}` || pathname.startsWith(`/rest/api/2/issue/${i.key}/`));
  if (one) {
    if (req.method === 'GET' && /expand=operations/.test(req.url)) {
      const links = [{ id: 'action_id_1', label: 'Deploy', href: '/secure/WorkflowUIDispatcher.jspa?id=1' },
        { id: 'restart', label: 'Restart build', href: `/rest/scriptrunner/latest/custom/restartBuild?key=${one.key}` },
        { id: 'sync', label: 'Fix sync', href: `/rest/cb-automation/latest/project/1/rule/2/execute/${one.key}` }];
      return send(200, { key: one.key, operations: { linkGroups: [{ groups: [{ links }] }] } });
    }
    if (req.method === 'GET') {
      const transitions = one.key === 'ORB-3' ? [{ ...close, fields: reason }] : movesFor(one);
      // Planned start is on the create screen only, so it cannot be edited.
      const editmeta = { fields: Object.fromEntries(changeFields().filter((f) => f.schema && f.fieldId !== 'customfield_5').map((f) => [f.fieldId, f])) };
      // As Jira does: only the fields asked for are listed as editable.
      const asked = new URL(req.url, 'http://localhost').searchParams.get('fields')?.split(',');
      if (asked) editmeta.fields = Object.fromEntries(Object.entries(editmeta.fields).filter(([id]) => asked.includes(id)));
      return send(200, { ...one, transitions, editmeta });
    }
    if (req.method === 'POST') {
      console.log('MOVE', one.key, JSON.stringify(body));
      if (body.transition.id === close.id) one.fields.status.statusCategory = { key: 'done' };
      one.fields.status.name = deploys.find((d) => d.id === body.transition.id)?.to.name ?? (body.transition.id === start.id ? 'In Progress' : 'Done');
      return send(204);
    }
    if (req.method === 'PUT' && !pathname.endsWith('/assignee') && body?.fields) {
      Object.assign(one.fields, body.fields);
      return send(204);
    }
    if (req.method === 'PUT' && body?.update?.fixVersions) {
      for (const { add: joined, remove: left } of body.update.fixVersions) {
        const held = (one.fields.fixVersions ?? []).filter((v) => v.id !== (joined ?? left).id);
        one.fields.fixVersions = joined ? [...held, versions.find((v) => v.id === joined.id)] : held;
      }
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
  if (pathname === '/rest/api/2/field') return send(200, [{ id: SPRINT_FIELD, name: 'Sprint', custom: true, schema: { type: 'array', custom: 'com.pyxis.greenhopper.jira:gh-sprint' } },
    { id: 'customfield_90', name: 'Change number' }, { id: 'customfield_91', name: 'Build ID' }, { id: 'customfield_92', name: 'Build Status' }]);
  if (pathname.endsWith('/role')) return send(403, {});
  if (req.method === 'POST' && pathname === '/rest/agile/1.0/sprint') {
    // As for someone who may not manage sprints.
    if (body.name.includes('refuse')) return send(403, { errorMessages: ['You do not have permission to manage sprints.'] });
    const made = { id: 25 + created.length, state: 'future', ...body };
    created.push(made);
    return send(201, made);
  }
  if (req.method === 'POST' && /^\/rest\/agile\/1\.0\/sprint\/\d+\/issue$/.test(pathname)) return send(204);
  if (pathname === '/rest/agile/1.0/board') return send(200, { values: [{ id: 1 }], isLast: true });
  if (pathname === '/rest/agile/1.0/board/1/sprint') return send(200, { values: [{ id: 24, name: 'Sprint 24', state: 'active', startDate: new Date(Date.now() - 12 * 86_400_000).toISOString(), endDate: new Date(Date.now() + (Number(process.env.FAKE_END_DAYS) || 16) * 86_400_000).toISOString() }, ...created], isLast: true });
  if (pathname === '/rest/api/2/search' && /unreleasedVersions/.test(req.url)) {
    const found = issues.filter((i) => i.fields.fixVersions?.some((v) => !v.released));
    return send(200, { total: found.length, issues: found });
  }
  const tagged = pathname === '/rest/api/2/search' && /fixVersion = (\d+)/.exec(decodeURIComponent(req.url.replace(/\+/g, ' ')));
  if (tagged) {
    const found = issues.filter((i) => i.fields.fixVersions?.some((v) => v.id === tagged[1]));
    return send(200, { total: found.length, issues: found });
  }
  if (pathname === '/rest/agile/1.0/sprint/24/issue' || pathname === '/rest/api/2/search') {
    // A search of the whole project (the Project tab) sees the older issues too; the sprint's own never do.
    const jql = new URL(req.url, 'http://localhost').searchParams.get('jql') ?? '';
    if (pathname === '/rest/api/2/search' && /^project = /.test(jql) && !/sprint/.test(jql)) {
      const start = Number(new URL(req.url, 'http://localhost').searchParams.get('startAt')) || 0;
      return send(200, { total: issues.length, issues: [...issues].sort((a, b) => Date.parse(a.fields.created) - Date.parse(b.fields.created)).slice(start, start + 100) });
    }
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
