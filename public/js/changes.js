// The Changes of a release: issues of the type "Change" in its fix version. The version is the whole
// link: the tasks in a Change are those that have the same one.
import { $, el, shortName, focusWhenReady } from './dom.js';
import { plural, many, askFeatures, hideFeatures } from './summary.js';
import { get, put, post } from './api.js';
import { queue, creating, onReopen, refusal } from './pending.js';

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
  const done = (name) => /done|closed|approved|implemented/i.test(name);
  const built = (name) => (/done|success|passed/i.test(name) ? ' ok' : /fail|error|abort/i.test(name) ? ' bad' : '');
  const pipeline = ({ builds = [], buildStatus }) => [
    ...builds.map((b) => (b.url ? el('a', { href: b.url, target: '_blank', rel: 'noopener noreferrer', title: b.url }, `Build #${b.id} ↗`) : el('span', {}, `Build ${b.id}`))),
    ...(buildStatus ? [el('span', { className: `state${built(buildStatus)}` }, buildStatus)] : []),
  ];
  // The status is the way to move it on. A move on its way shows where it is going.
  const statusOf = (change) => {
    const bad = change.unsaved === 'failed';
    return el('button', {
      type: 'button', className: `state${bad ? ' bad' : done(change.status) ? ' ok' : ''}`,
      disabled: change.unsaved === 'waiting' || change.unsaved === 'saving',
      title: bad ? 'Not moved. See Pending.' : change.unsaved ? 'Being saved' : 'Change status',
      onclick: () => openMove(change, saved),
    }, change.unsaved && !bad ? `${change.status}…` : `${change.status} ▾`);
  };
  // A colour apiece, only to tell the Changes apart.
  const dot = (at) => el('td', { className: 'c-dot' }, el('span', { className: `c${at % 4 + 1}` }));
  return [el('div', { className: 'changes' },
    el('div', { className: 'changes-head' },
      el('b', {}, 'Changes'),
      el('span', { className: 'count' }, changes.length ? String(changes.length) : coming.length ? '…' : 'none yet'),
      // Nothing is added to what has already gone out.
      ...(release.released ? [] : [el('button', { type: 'button', className: 'add', onclick: () => openChange(release, changes, null, saved) }, '+ Add change')])),
    ...(changes.length || coming.length ? [el('div', { className: 'changes-list' }, el('table', {}, el('tbody', {}, ...changes.map((change, at) => el('tr', {},
      dot(at),
      el('td', { className: 'c-name', dir: 'auto' }, change.summary),
      el('td', { className: 'c-key' }, link(change)),
      el('td', { className: 'c-rfc muted' }, change.rfc ? `RFC ${change.rfc}` : ''),
      el('td', { className: 'c-build' }, ...pipeline(change)),
      el('td', { className: 'c-who', title: change.assignee }, shortName(change.assignee)),
      el('td', { className: 'c-at' }, statusOf(change)),
      el('td', { className: 'c-tag' }, el('button', { type: 'button', className: 'edit', onclick: () => openChange(release, changes, change, saved) }, 'Edit')))),
    ...coming.map((item, at) => el('tr', { className: 'ghost' },
      dot(changes.length + at),
      el('td', { className: 'c-name', dir: 'auto' }, item.summary),
      el('td', { colSpan: 6 }, item.state === 'failed' ? 'Not created. See Pending.' : 'Creating…'))))))] : []))];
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
  // One that follows a split answer is split with it.
  row.apart = () => row.split || Boolean(row.after?.split);
  row.value = (n) => inputs[row.apart() ? n : 0].value;
  return row;
}

// Filled once and rarely altered, so editing keeps them under "More fields".
const SELDOM = /priority|revenue|categor|business service|test required|schedule type|after working hours|target deployment|component/i;

// The project's own, taken from its Changes and never picked here.
const FIXED = /^services?$/i;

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
    if (first) Object.assign(row, { after: first, more: first.more, wanted: (n) => answer.test(first.field.choices.find((c) => c.id === first.value(n))?.name ?? '') });
  }
}

let moving = 0;

// Why the last move was refused, two lines of it until asked for.
function showRefusal(change) {
  const why = refusal(change.key);
  const box = $('move-refused');
  box.hidden = !why;
  if (!why) return;
  const text = el('span', { className: 'why' }, el('b', {}, 'Last move was refused. '), why);
  const all = el('button', {
    type: 'button', className: 'link',
    onclick: () => { all.textContent = text.classList.toggle('all') ? 'Show less' : 'Show all'; },
  }, 'Show all');
  box.replaceChildren(text, all);
}

// Asks before pressing a button: what it does is the plugin's business, not known here.
function confirmRun(change, button, done) {
  $('run-title').textContent = `Run "${button.label}"?`;
  $('run-about').textContent = `On ${change.key}. This button belongs to a Jira plugin, so Pulse does not know what it does.`;
  $('run-status').textContent = '';
  const go = $('run-go');
  go.disabled = false;
  go.onclick = async () => {
    go.disabled = true;
    $('run-status').textContent = 'Sending…';
    try {
      const { message } = await post(`/api/change-buttons/${change.key}`, { id: button.id });
      $('change-run').close();
      done(message);
    } catch (e) {
      go.disabled = false;
      $('run-status').textContent = `Not run. ${e.message}`;
    }
  };
  $('change-run').showModal();
  go.focus();
}
$('run-cancel').onclick = () => $('change-run').close();

// The buttons plugins add to the Change in Jira, under the moves.
async function showButtons(change, request, saved) {
  const box = $('move-buttons');
  box.replaceChildren();
  let buttons;
  try {
    ({ data: buttons } = await get(`/api/change-buttons/${change.key}`));
  } catch (e) {
    if (request === moving) box.replaceChildren(el('p', { className: 'muted' }, `The buttons from Jira could not be read. ${e.message}`));
    return;
  }
  if (request !== moving || !buttons.length) return;
  const said = el('p', { className: 'muted', role: 'status' });
  const done = (message) => {
    said.textContent = message || 'Sent to Jira. Reading the Change again…';
    saved();
  };
  box.replaceChildren(el('p', { className: 'muted' }, 'Buttons from your Jira'),
    el('div', { className: 'row' }, ...buttons.map((button) => (button.run
      ? el('button', { type: 'button', className: 'plain', onclick: () => confirmRun(change, button, done) }, button.label)
      : el('a', { className: 'plain', href: change.url, target: '_blank', rel: 'noopener noreferrer', title: 'Pressed in Jira' }, `${button.label} ↗`)))),
    said);
}

// Moves a Change to its next status, asking for what that step shows.
async function openMove(change, saved) {
  const request = ++moving;
  const pick = $('move-pick');
  const save = $('move-save');
  const status = $('move-status');
  $('move-title').textContent = `${change.key} · ${change.status}`;
  $('move-about').textContent = change.summary;
  $('move-rows').replaceChildren();
  $('move-pick-row').hidden = $('move-warn').hidden = true;
  save.textContent = 'Move';
  save.disabled = true;
  status.textContent = 'Reading the moves Jira allows…';
  $('change-move').showModal();
  $('change-move').tabIndex = -1;
  $('change-move').focus();
  showRefusal(change);
  showButtons(change, request, saved);

  let moves = [];
  let inputs = [];
  let note = ''; // shown where the move itself has nothing to say
  const chosen = () => moves.find((m) => m.id === pick.value);
  const say = () => { status.textContent = chosen()?.inJira ? 'This move needs details that can only be filled in Jira.' : note; };
  const ready = () => {
    const move = chosen();
    save.disabled = !move || move.inJira || inputs.some((i) => i.field.required && !i.input.value.trim());
  };
  const other = '\n';
  // "typed" is what had been filled in, when the fields are drawn a second time.
  const entryFor = (field, typed) => {
    // A list of what was used before, which gives way to a box for anything else.
    const had = typed || (field.value ?? '');
    const listed = field.suggest?.length && (!had || field.suggest.includes(had));
    const input = control(listed ? { ...field, choices: [...field.suggest.map((v) => ({ id: v, name: v })), { id: other, name: 'Other…' }] } : field);
    input.value = had;
    const entry = { field, input };
    if (listed) {
      input.onchange = () => {
        if (input.value !== other) return;
        entry.input = control(field);
        input.replaceWith(entry.input);
        entry.input.focus();
        ready();
      };
    }
    return entry;
  };
  const draw = (kept) => {
    const move = chosen();
    inputs = (move?.fields ?? []).map((field) => entryFor(field, kept?.get(field.id)));
    const row = ({ field, input }) => el('div', { className: 'change-row' }, el('span', {}, field.required ? `${field.name} *` : field.name), input);
    const rest = inputs.filter((i) => !i.field.required);
    $('move-rows').replaceChildren(...inputs.filter((i) => i.field.required).map(row),
      ...(rest.length ? [el('p', { className: 'muted' }, 'Optional. Filled with what the Change has; only what you alter is sent.'), ...rest.map(row)] : []));
    $('move-warn').hidden = !/deploy/i.test(move?.name ?? '');
    save.textContent = move ? `Move to ${move.to}` : 'Move';
    say();
    ready();
  };
  // Nothing is picked to start with: a move may start a deployment.
  const show = (list) => {
    const picked = pick.value;
    const kept = new Map(inputs.filter((i) => i.input.value !== other).map((i) => [i.field.id, i.input.value]));
    moves = list;
    pick.replaceChildren(el('option', { value: '' }, 'Choose…'), ...moves.map((m) => el('option', { value: m.id }, `${m.name} → ${m.to}`)));
    pick.value = moves.some((m) => m.id === picked) ? picked : '';
    $('move-pick-row').hidden = !moves.length;
    draw(kept);
    focusWhenReady($('change-move'), pick);
  };
  pick.value = '';
  pick.onchange = () => draw();
  $('move-rows').oninput = ready;

  // The moves last offered from this status show at once; Jira is then asked, and they are redrawn
  // only if it differs. It checks the move again when it is sent.
  const url = `/api/change-moves/${change.key}?status=${encodeURIComponent(change.status)}`;
  const bare = (list) => JSON.stringify(list, (name, v) => (name === 'value' ? undefined : v));
  let shown = null;
  const { data: before } = await get(`${url}&remembered`).catch(() => ({ data: null }));
  if (request !== moving) return;
  if (before?.length) {
    shown = before;
    note = 'Checking with Jira…';
    show(before);
  }
  save.onclick = async () => {
    const move = moves.find((m) => m.id === pick.value);
    save.disabled = true;
    const at = { who: change.assignee, id: change.assigneeId, status: change.status };
    // What the Change already has is not written back to it, unless the move insists on the field.
    const extra = Object.fromEntries(inputs.filter((i) => i.input.value.trim() && (i.field.required || i.input.value !== i.field.value))
      .map((i) => [i.field.id, i.input.value]));
    try {
      await queue([{ key: change.key, summary: change.summary, url: change.url, from: at, to: { ...at, status: move.to }, move: { id: move.id, extra } }]);
      $('change-move').close();
    } catch (e) {
      save.disabled = false;
      status.textContent = `Nothing was saved. ${e.message}`;
    }
  };
  let now;
  try {
    ({ data: now } = await get(url));
  } catch (e) {
    if (request !== moving) return;
    note = shown ? 'Could not check with Jira. It will be checked when you move.' : `The moves could not be read. ${e.message}`;
    return say();
  }
  if (request !== moving) return;
  note = now.length ? '' : 'Jira allows no move from here.';
  if (!shown || bare(shown) !== bare(now)) return show(now);
  // The same moves: only what this Change already holds is new, and goes into what is still blank.
  moves = now;
  for (const entry of inputs) {
    entry.field = chosen()?.fields.find((f) => f.id === entry.field.id) ?? entry.field;
    if (!entry.input.value && entry.field.value) entry.input.value = entry.field.value;
  }
  say();
  ready();
}
$('move-cancel').onclick = () => $('change-move').close();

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
  status.classList.remove('failed');
  save.disabled = true;
  status.textContent = change ? 'Saved to Jira straight away.' : 'Reading what Jira asks for in a Change…';
  $('change-form').classList.remove('multi');
  $('change-form').showModal();
  // Not on Cancel, or Enter would close the box while it is still reading.
  $('change-form').tabIndex = -1;
  $('change-form').focus();
  const first = () => focusWhenReady($('change-form'), body.querySelector('input, textarea, select'));

  let count = 1;
  let rows = []; // the summary, the content, then Jira's fields

  // A field to a row, in its place. Split, it has a box for each Change side by side.
  const draw = () => {
    const [summary, content, ...fields] = rows;
    // One that follows another sits right after it, and is there only once some Change gives that answer.
    const columns = [...Array(count).keys()];
    const following = (row) => fields.filter((r) => r.after === row && columns.some((n) => r.wanted(n)));
    const inOrder = [summary, ...fields.filter((r) => !r.after).flatMap((r) => [r, ...following(r)]), content];
    const toggle = (row) => el('button', {
      type: 'button', className: 'link',
      onclick: () => {
        // Those that follow it take their one value into each box with it.
        const moved = [row, ...fields.filter((r) => r.after === row && !r.split)];
        row.split = !row.split;
        if (row.split) for (const r of moved) for (const input of r.inputs.slice(1)) input.value = r.inputs[0].value;
        draw();
      },
    }, row.split ? 'Merge' : 'Split');
    const line = (row) => {
      const boxes = count > 1 && row.apart()
        ? columns.map((n) => (!row.after || row.wanted(n) ? row.inputs[n] : el('span', {})))
        : [row.inputs[0]];
      return el('div', { className: `change-row${boxes.length === 1 ? ' shared' : ''}` },
        el('span', {}, row.field.required ? `${row.field.name} *` : row.field.name), ...boxes,
        ...(count > 1 ? [row.after?.split || row.fixed ? el('span', {}) : toggle(row)] : []));
    };
    const heads = count > 1
      ? [el('div', { className: 'change-heads' }, el('span', {}), ...columns.map((n) => el('b', {}, `Change ${'ABCD'[n]}`)), el('span', {}))] : [];
    body.replaceChildren(...heads, ...inOrder.filter((r) => !r.more).map(line));
    $('change-more-rows').replaceChildren(...inOrder.filter((r) => r.more).map(line));
    more.hidden = !inOrder.some((r) => r.more);
    $('change-form').style.setProperty('--n', count);
    $('change-form').classList.toggle('multi', count > 1);
    $('change-form').classList.toggle('many', count > 2);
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
    first();
  };

  if (change) {
    const summary = line({ id: 'summary', name: 'Summary', kind: 'text' }, [change.summary], false);
    const content = line(text, [change.description ?? ''], false);
    rows = [summary, content];
    show();
    // What each box started with, as the box holds it: only what differs from this is sent.
    const before = new Map(rows.map((r) => [r, r.value(0)]));
    let others = [];
    const altered = (row) => row.value(0) !== before.get(row);
    save.onclick = async () => {
      const values = Object.fromEntries(others.filter((r) => !r.field.locked && (!r.wanted || r.wanted(0)) && altered(r))
        .map((r) => [r.field.id, r.value(0).trim()]));
      const sent = { ...(altered(summary) ? { summary: summary.value(0) } : {}), ...(altered(content) ? { description: content.value(0) } : {}),
        ...(Object.keys(values).length ? { values } : {}) };
      if (!Object.keys(sent).length) return void $('change-form').close();
      save.disabled = true;
      status.classList.remove('failed');
      try {
        await put(`/api/project/${project}/changes/${change.key}`, sent);
        $('change-form').close();
        saved();
      } catch (e) {
        save.disabled = false;
        status.textContent = `Not saved. ${e.message}`;
        status.classList.add('failed');
        status.scrollIntoView({ block: 'nearest' });
      }
    };

    status.textContent = 'Reading the other fields from Jira…';
    let now;
    try {
      ({ data: now } = await get(`/api/project/${project}/changes/${change.key}`));
    } catch (e) {
      if (request === opened) status.textContent = `The other fields could not be read; the summary and content can still be saved. ${e.message}`;
      return;
    }
    if (request !== opened) return;
    // What Jira has now replaces what the card had, unless it has been typed over.
    for (const [row, held] of [[summary, now.summary], [content, now.description]]) {
      if (altered(row)) continue;
      row.inputs[0].value = held;
      before.set(row, row.value(0));
    }
    others = now.fields.map((f) => {
      const row = line(f.shown === undefined ? f : { ...f, kind: 'text', choices: undefined }, [f.shown ?? f.value], false);
      row.more = !f.usual || SELDOM.test(f.name);
      if (FIXED.test(f.name)) f.locked = true;
      row.inputs[0].disabled = f.locked;
      before.set(row, row.value(0));
      return row;
    });
    rows = [summary, content, ...others];
    tie(rows);
    const at = document.activeElement;
    follow();
    draw();
    if (at && $('change-form').contains(at)) at.focus();
    status.replaceChildren('Only what you alter is sent, straight to Jira.',
      ...(others.some((r) => r.field.locked) ? [' Greyed fields are edited in Jira: ', link(change)] : []));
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
  for (const row of fields) {
    row.more = !(row.field.usual || was?.values[row.field.id]);
    row.fixed = FIXED.test(row.field.name) && Boolean(row.inputs[0].value);
    for (const input of row.inputs) input.disabled = row.fixed;
  }
  rows = [line({ id: 'summary', name: 'Summary', kind: 'text', required: true }, summaries, !was), line(text, [content], false), ...fields];
  tie(rows);
  counts.hidden = Boolean(was);
  count = !was && !changes.length && form.kinds ? 2 : 1;
  for (const button of counts.querySelectorAll('button')) {
    button.onclick = () => { count = Number(button.dataset.count); draw(); };
  }
  status.textContent = `Goes to project ${project} through Pending, with fix version ${release.name}.`;
  first();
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
