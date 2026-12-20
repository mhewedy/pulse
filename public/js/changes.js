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
  `Summarize release ${release.name} for a change request, in a few plain sentences. Say what changes for the people using it. Use only what is listed, and add nothing.`,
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

// One line of the form. With two Changes it holds one value for both, or one each once split.
function line(field, values, split) {
  const inputs = [control(field), control(field)];
  inputs.forEach((input, n) => { input.value = values[n] ?? values[0] ?? ''; });
  const row = { field, inputs, split, node: el('div', { className: 'change-row' }) };
  const toggle = el('button', {
    type: 'button', className: 'link',
    onclick: () => {
      row.split = !row.split;
      if (row.split) inputs[1].value = inputs[0].value;
      row.draw(2);
    },
  });
  row.draw = (count) => {
    const two = count === 2;
    toggle.textContent = row.split ? 'Merge' : 'Split';
    row.node.classList.toggle('shared', !two || !row.split);
    row.node.replaceChildren(el('span', {}, field.required ? `${field.name} *` : field.name),
      ...(two && row.split ? inputs : [inputs[0]]), ...(two ? [toggle] : []));
  };
  row.value = (n) => inputs[row.split ? n : 0].value;
  return row;
}

let opened = 0;

// change is null for a new one. refused is a queued one Jira would not take, to be put right.
async function openChange(release, changes, change, saved, refused) {
  const request = ++opened;
  const project = $('project').value;
  const tasks = tasksOf(release);
  const untagged = release.issues.length - tasks.length;
  // "147-next" reads better as "Release 147-next"; "Release 3.2" already says it.
  const called = /^release\b/i.test(release.name) ? release.name : `Release ${release.name}`;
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
  $('change-form').classList.remove('two');
  $('change-form').showModal();

  let count = 1;
  let rows = [];
  const draw = () => {
    for (const row of rows) row.draw(count);
    $('change-form').classList.toggle('two', count === 2);
    body.querySelector('.change-heads')?.remove();
    if (count === 2) body.prepend(el('div', { className: 'change-heads' }, el('span', {}), el('b', {}, 'Change A'), el('b', {}, 'Change B'), el('span', {})));
    for (const button of counts.querySelectorAll('button')) button.ariaPressed = String(Number(button.dataset.count) === count);
    if (!change) save.textContent = count === 2 ? 'Create 2 changes' : 'Create change';
  };
  const rewriteWith = (list) => () => {
    for (const input of rows[1].inputs) input.value = withList(input.value, tasks, list);
  };
  const summarize = $('change-summarize');
  const show = () => {
    summarize.hidden = false;
    summarize.onclick = () => askFeatures(project, tasks, (list) => rewriteWith((t) => `${MARK}\n${list(t)}`)());
    rewrite.hidden = copy.hidden = false;
    rewrite.onclick = rewriteWith(listOf);
    save.disabled = false;
    draw();
  };

  if (change) {
    rows = [line({ id: 'summary', name: 'Summary', kind: 'text' }, [change.summary], false), line(text, [change.description ?? ''], false)];
    body.append(...rows.map((r) => r.node));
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
  try {
    ({ data: form } = await get(`/api/project/${project}/change-form`));
  } catch (e) {
    if (request === opened) status.textContent = `Jira's fields for a Change could not be read. ${e.message}`;
    return;
  }
  if (request !== opened) return;
  if (form.problem) return void (status.textContent = form.problem);

  const was = refused?.create;
  const summaries = was ? [was.title] : form.kinds ? form.kinds.map((kind) => `${kind} - ${release.name}`) : [called, `${called} — 2`];
  const content = was?.description ?? withList(`${called}${date}`, tasks);
  const fields = form.fields.map((f) => line(f, [was ? was.values[f.id] ?? '' : f.value], false));
  rows = [line({ id: 'summary', name: 'Summary', kind: 'text', required: true }, summaries, !was), line(text, [content], false), ...fields];
  const usual = (row) => row.field.usual || (was && was.values[row.field.id]);
  body.append(rows[0].node, ...fields.filter(usual).map((r) => r.node), rows[1].node);
  $('change-more-rows').append(...fields.filter((r) => !usual(r)).map((r) => r.node));
  more.hidden = fields.every(usual);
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
      values: Object.fromEntries(fields.map((r) => [r.field.id, r.value(n).trim()]).filter(([, v]) => v)),
    }));
    const missing = rows.find((r) => r.field.required && wanted.some((_, n) => !r.value(n).trim()));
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
