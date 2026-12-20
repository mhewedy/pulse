// The Changes of a release: issues of the type "Change" in its fix version. The version is the whole
// link: the tasks in a Change are those that have the same one.
import { $, el } from './dom.js';
import { plural, many, askFeatures, hideFeatures } from './summary.js';
import { get, put } from './api.js';
import { queue, creating, onReopen } from './pending.js';

export const isChange = (issue) => /^change( request)?$/i.test(issue.type);

// The task list starts at this line and runs to the end, so it can be written again on its own.
const MARK = 'Changes in this release:';

const link = (issue) => el('a', { href: issue.url, target: '_blank', rel: 'noopener noreferrer' }, `${issue.key} ↗`);
// The sprint's own release also counts tasks with no version yet; those are in no Change.
const tasksOf = (release) => release.issues.filter((i) => i.versions?.some((v) => v.id === release.id));

function listOf(tasks) {
  const types = [...new Set(tasks.map((t) => t.type))].sort();
  return [MARK, ...types.flatMap((type) => ['', many(type), ...tasks.filter((t) => t.type === type).map((t) => `- ${t.key} ${t.summary}`)])].join('\n');
}

// What to paste into an assistant for a summary in sentences. Pulse itself sends it nowhere.
const prompt = (release, tasks) => [
  `Summarize release ${release.name.replace(/[-_ ]next$/i, '')} for a change request, in a few plain sentences. Say what changes for the people using it. Use only what is listed, and add nothing.`,
  '',
  ...tasks.map((t) => `- ${t.type}: ${t.summary}`),
].join('\n');

const withList = (text, tasks, list = listOf) => {
  const at = text.indexOf(MARK);
  const before = at < 0 ? (text.trim() ? `${text.trimEnd()}\n\n` : '') : text.slice(0, at);
  return before + list(tasks);
};

// Each release drawn, for reopening a Change Jira refused.
const drawn = new Map();
onReopen((item) => {
  const found = drawn.get(item.create.versionId);
  if (found) openChange(found[0], found[1], null, found[2], item);
  else window.alert('Open the Release tab of that project first.');
});

// What a release card shows about them. saved() reads them again after one is created or edited.
export function changeSection(release, changes, saved) {
  drawn.set(release.id, [release, changes, saved]);
  const coming = creating('change').filter((i) => i.create.project === $('project').value && i.create.versionId === release.id);
  const state = (name) => (/done|closed|approved|implemented/i.test(name) ? 'ok' : /open|new|to do/i.test(name) ? 'fresh' : '');
  return [el('div', { className: 'changes' },
    el('div', { className: 'changes-head' },
      el('span', { className: 'badge' }, changes.length ? `CHANGES · ${changes.length}` : coming.length ? 'CHANGES' : 'CHANGES · NONE YET'),
      el('button', { type: 'button', className: 'plain primary', onclick: () => openChange(release, changes, null, saved) }, '+ Add change')),
    ...(changes.length || coming.length ? [el('table', {}, el('tbody', {}, ...changes.map((change) => el('tr', {},
      el('td', { className: 'c-key' }, link(change)),
      el('td', { className: 'c-name', dir: 'auto' }, change.summary),
      el('td', { className: 'c-at' }, el('span', { className: `state ${state(change.status)}` }, change.status)),
      el('td', { className: 'c-tag' }, el('button', { type: 'button', className: 'plain', onclick: () => openChange(release, changes, change, saved) }, 'Edit')))),
    ...coming.map((item) => el('tr', { className: 'ghost' },
      el('td', { className: 'c-key' }, 'new'),
      el('td', { className: 'c-name', dir: 'auto' }, item.summary),
      el('td', { colSpan: 2 }, item.state === 'failed' ? 'Not created. See Pending.' : 'Creating…')))))] : []))];
}

function control(field) {
  const kinds = { number: 'number', date: 'date', datetime: 'datetime-local' };
  const input = field.choices
    ? el('select', {}, el('option', { value: '' }, field.required ? 'Choose…' : '—'), ...field.choices.map((c) => el('option', { value: c.id }, c.name)))
    : field.kind === 'textarea' ? el('textarea', { rows: field.rows ?? 2, dir: 'auto' })
      : el('input', { type: kinds[field.kind] ?? 'text', autocomplete: 'off', placeholder: field.kind === 'estimate' ? 'e.g. 2d or 4h' : field.kind === 'objects' ? 'Name (KEY-1)' : '' });
  input.className = 'change-input';
  input.ariaLabel = field.name;
  return input;
}

// How many Changes can be made from one form. Each has its own colour.
const MOST = 4;

// One line of the form. It holds one value for all the Changes, or one each once split.
function line(field, values, split) {
  const inputs = Array.from({ length: MOST }, () => control(field));
  inputs.forEach((input, n) => { input.value = values[n] ?? values[0] ?? ''; });
  const row = { field, inputs, split, more: false };
  row.value = (n) => inputs[row.split ? n : 0].value;
  return row;
}

// Fields that only matter after a certain answer to another one, so they are not asked for before it.
const WHEN = [
  [/impacted.*tables/i, /change in the database/i, /^yes$/i],
  [/urgent.*justification/i, /schedule type/i, /^urgent$/i],
  [/budget code/i, /after working hours/i, /^yes$/i],
];

// Ties each of those fields to the one it follows.
function tie(rows) {
  for (const row of rows) {
    const [, of, answer] = WHEN.find(([name]) => name.test(row.field.name)) ?? [];
    const first = of && rows.find((r) => r !== row && of.test(r.field.name) && r.field.choices);
    if (first) Object.assign(row, { after: first, more: false, wanted: (n) => answer.test(first.field.choices.find((c) => c.id === first.value(n))?.name ?? '') });
  }
}

let opened = 0;

// change is null for a new one. refused is a queued one Jira would not take, to be put right.
async function openChange(release, changes, change, saved, refused) {
  const request = ++opened;
  const project = $('project').value;
  const tasks = tasksOf(release);
  const untagged = release.issues.length - tasks.length;
  // "-next" only marks the release in hand, so it is not written into a Change.
  const name = release.name.replace(/[-_ ]next$/i, '');
  const called = /^release\b/i.test(name) ? name : `Release ${name}`;
  const date = release.releaseDate
    ? `, planned ${new Date(`${release.releaseDate}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}` : '';
  const status = $('change-status');
  const save = $('change-save');
  const rewrite = $('change-rewrite');
  const counts = $('change-count');
  const body = $('change-rows');
  const more = $('change-more');
  const copy = $('change-copy');
  copy.textContent = '⧉ Copy for AI';
  copy.onclick = async () => {
    const ok = await navigator.clipboard.writeText(prompt(release, tasks)).then(() => true, () => false);
    copy.textContent = ok ? 'Copied. Paste it into your assistant.' : 'Not copied';
  };
  const text = { id: 'description', name: 'Content', kind: 'textarea', rows: 8 };

  $('change-title').textContent = change ? `Edit ${change.key}` : `Add to ${release.name}`;
  $('change-about').textContent = [`${plural(tasks.length, 'task')} with fix version ${release.name}.`,
    untagged ? `${plural(untagged, 'task')} counted here ${untagged === 1 ? 'has' : 'have'} no fix version yet, so ${untagged === 1 ? 'it is' : 'they are'} not listed. Tag them first.` : ''].join(' ');
  body.replaceChildren();
  $('change-more-rows').replaceChildren();
  counts.hidden = more.hidden = rewrite.hidden = copy.hidden = true;
  $('change-summarize').hidden = true;
  hideFeatures();
  more.open = false;
  save.textContent = change ? 'Save' : 'Create';
  save.disabled = true;
  status.textContent = change ? 'Saved to Jira straight away.' : 'Reading what Jira asks for in a Change…';
  $('change-form').classList.remove('multi');
  $('change-form').showModal();

  let count = 1;
  let rows = []; // the summary, the content, then Jira's fields

  // What differs sits on top, a coloured column for each Change; what they share sits below.
  const draw = () => {
    const [summary, content, ...fields] = rows;
    // One that follows another sits right after it, and is there only once some Change gives that answer.
    const columns = [...Array(count).keys()];
    const following = (row) => fields.filter((r) => r.after === row && columns.some((n) => r.wanted(n)));
    const inOrder = [summary, ...fields.filter((r) => !r.after).flatMap((r) => [r, ...following(r)]), content];
    const differ = count > 1 ? inOrder.filter((r) => r.split) : [];
    const toggle = (row) => el('button', {
      type: 'button', className: 'link',
      onclick: () => {
        row.split = !row.split;
        if (row.split) for (const input of row.inputs.slice(1)) input.value = row.inputs[0].value;
        draw();
      },
    }, row.split ? 'Merge' : 'Split');
    const label = (row) => el('span', { className: 'change-label' }, row.field.required ? `${row.field.name} *` : row.field.name);
    const shared = (row) => el('div', { className: `change-row${row === content || row === summary || row.field.kind === 'textarea' ? ' wide' : ''}` },
      label(row), row.inputs[0], ...(count > 1 ? [toggle(row)] : []));
    const remove = (n) => () => {
      for (const row of rows.filter((r) => r.split)) {
        const values = row.inputs.map((input) => input.value);
        values.push(...values.splice(n, 1));
        row.inputs.forEach((input, at) => { input.value = values[at]; });
      }
      count -= 1;
      draw();
    };
    const top = differ.length ? [el('div', { className: 'change-differ', style: `--n:${count}` },
      el('span', {}),
      ...columns.map((n) => el('div', { className: `change-head c${n + 1}` }, el('b', {}, `Change ${'ABCD'[n]}`),
        el('button', { type: 'button', ariaLabel: `Remove Change ${'ABCD'[n]}`, title: 'Remove', onclick: remove(n) }, '×'))),
      el('span', {}),
      ...differ.flatMap((row, at) => [label(row),
        ...columns.map((n) => el('div', { className: `change-cell c${n + 1}${at === differ.length - 1 ? ' end' : ''}` }, row.inputs[n])),
        toggle(row)])),
    el('h4', {}, `Same for all ${count}`)] : [];
    const rest = inOrder.filter((r) => !differ.includes(r));
    body.replaceChildren(...top, el('div', { className: 'change-same' }, ...rest.filter((r) => !r.more).map(shared)));
    $('change-more-rows').replaceChildren(el('div', { className: 'change-same' }, ...rest.filter((r) => r.more).map(shared)));
    more.hidden = !rest.some((r) => r.more);
    $('change-form').classList.toggle('multi', count > 1);
    for (const button of counts.querySelectorAll('button')) button.ariaPressed = String(Number(button.dataset.count) === count);
    if (!change) save.textContent = count > 1 ? `Create ${count} changes` : 'Create change';
  };
  const rewriteWith = (list) => () => {
    for (const input of rows[1].inputs) input.value = withList(input.value, tasks, list);
  };
  const summarize = $('change-summarize');
  // An answer can bring a field in or take one away.
  const follow = () => {
    for (const first of new Set(rows.map((r) => r.after).filter(Boolean))) {
      for (const input of first.inputs) {
        input.onchange = () => { draw(); input.focus(); };
      }
    }
  };
  const show = () => {
    follow();
    summarize.hidden = false;
    summarize.onclick = () => askFeatures(project, tasks, (list) => rewriteWith((t) => `${MARK}\n${list(t)}`)());
    rewrite.hidden = copy.hidden = false;
    rewrite.onclick = rewriteWith(listOf);
    save.disabled = false;
    draw();
  };

  if (change) {
    rows = [line({ id: 'summary', name: 'Summary', kind: 'text' }, [change.summary], false), line(text, [change.description ?? ''], false)];
    show();
    save.onclick = async () => {
      save.disabled = true;
      try {
        await put(`/api/project/${project}/changes/${change.key}`, { summary: rows[0].value(0), description: rows[1].value(0) });
        $('change-form').close();
        saved();
      } catch (e) {
        save.disabled = false;
        status.textContent = `Not saved. ${e.message}`;
      }
    };
    return;
  }

  let form;
  const slow = setTimeout(() => { if (request === opened) status.textContent = 'Jira allows only a few reads a minute, so the first time can take a few minutes. It is kept after that.'; }, 10_000);
  try {
    ({ data: form } = await get(`/api/project/${project}/change-form`));
  } catch (e) {
    if (request === opened) {
      status.replaceChildren(`Jira's fields for a Change could not be read. ${e.message} `,
        el('button', { type: 'button', className: 'link', onclick: () => { $('change-form').close(); openChange(release, changes, null, saved, refused); } }, 'Try again'));
    }
    return;
  } finally {
    clearTimeout(slow);
  }
  if (request !== opened) return;
  if (form.problem) return void (status.textContent = form.problem);

  const was = refused?.create;
  const summaries = was ? [was.title] : Array.from({ length: MOST }, (_, n) => form.kinds?.[n] ?? (n ? `Change ${n + 1}` : 'Change'));
  const content = was?.description ?? withList(`${called}${date}`, tasks);
  const fields = form.fields.map((f) => line(f, [was ? was.values[f.id] ?? '' : f.value], false));
  for (const row of fields) row.more = !(row.field.usual || was?.values[row.field.id]);
  rows = [line({ id: 'summary', name: 'Summary', kind: 'text', required: true }, summaries, !was), line(text, [content], false), ...fields];
  tie(rows);
  counts.hidden = Boolean(was);
  count = !was && !changes.length && form.kinds ? 2 : 1;
  for (const button of counts.querySelectorAll('button')) {
    button.onclick = () => { count = Number(button.dataset.count); draw(); };
  }
  status.textContent = `Goes to project ${project} through Pending, with fix version ${release.name}.`;
  show();

  save.onclick = async () => {
    const wanted = [...Array(count).keys()].map((n) => ({
      kind: 'change', project, versionId: release.id, versionName: release.name,
      title: rows[0].value(n).trim(), description: rows[1].value(n),
      values: Object.fromEntries(fields.filter((r) => !r.wanted || r.wanted(n)).map((r) => [r.field.id, r.value(n).trim()]).filter(([, v]) => v)),
    }));
    const missing = rows.find((r) => r.field.required && wanted.some((_, n) => (!r.wanted || r.wanted(n)) && !r.value(n).trim()));
    if (missing) return void (status.textContent = `Fill in ${missing.field.name}.`);
    save.disabled = true;
    try {
      await queue(wanted.map((create) => ({ create })), refused?.id);
      $('change-form').close();
    } catch (e) {
      save.disabled = false;
      status.textContent = `Not created. ${e.message}`;
    }
  };
}

$('change-cancel').onclick = () => $('change-form').close();
