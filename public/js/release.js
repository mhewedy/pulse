// The Release tab: for each fix version, whether it will make its date; versions are made and edited here,
// and issues moved between them.
import { $, el, shortName, notice } from './dom.js';
import { WEEKEND, STUCK_AFTER, ORDER, phaseOf, stageOf, workDaysSince } from './rules.js';
import { activity, issues, sprints, render, withChanges } from './state.js';
import { sprintPace, PACE_DAYS } from './trend.js';
import { copyKey, WARM_AFTER } from './board.js';
import { get, post, put } from './api.js';
import { queue } from './pending.js';
import { changeSection, isChange } from './changes.js';
import { summaryButton } from './summarycopy.js';
import { infoButton } from './info.js';

const DAY = 86_400_000;
// A version dated no earlier than this before the sprint's end can be the sprint's own release.
const NEAR_END = 7 * DAY;
// Unfinished issues listed before the rest are asked for.
const FIRST = 8;
// Test cases do not ship in a release, and a Change is about one rather than in it.
const counted = (i) => i.type !== 'Test Case' && !isChange(i);
const shipped = () => issues.filter(counted);
const PHASES = [['dev', 'Dev', 'var(--s1)'], ['qa', 'QA', 'var(--s3)'], ['done', 'Done', 'var(--s4)']];

// What was opened or closed by hand stays so through the refresh every minute.
const toggled = new Map();
let showLoose = false;
let showReleased = false;
let showOthers = false;
let showHidden = false;
let hidden = { project: '', ids: [], prefixes: [], pinned: [], read: false }; // releases not wanted on this tab, and those kept at its top
let listed = []; // the releases as last drawn

async function readHidden() {
  const project = $('project').value;
  if ($('view-release').hidden || !project || hidden.project === project) return;
  hidden = { project, ids: [], prefixes: [], pinned: [], read: false };
  const asked = hidden;
  try {
    Object.assign(asked, (await get(`/api/project/${project}/hidden-releases`)).data, { read: true });
  } catch {
    // Asked again at the next render, rather than saved over with an empty list.
    hidden = { project: '', ids: [], prefixes: [], pinned: [], read: false };
    return;
  }
  render();
}

// "iOS-" of "iOS-3.15.0": what a release's name has before its version number, where it has anything.
const prefixOf = (name) => name.match(/^(\D*?[-_ .]+)v?\d/)?.[1] ?? '';
const ruleFor = (release) => hidden.prefixes.find((p) => release.name.startsWith(p));
const isHidden = (release) => !release.unnamed && (hidden.ids.includes(release.id) || Boolean(ruleFor(release)));

const isPinned = (release) => !release.unnamed && hidden.project === $('project').value && hidden.pinned.includes(release.id);

async function keepHidden(ids, prefixes, pinned = hidden.pinned) {
  const { project } = hidden;
  const before = { ids: hidden.ids, prefixes: hidden.prefixes, pinned: hidden.pinned };
  Object.assign(hidden, { ids, prefixes, pinned });
  render();
  try {
    await put(`/api/project/${project}/hidden-releases`, { ids, prefixes, pinned });
  } catch (e) {
    Object.assign(hidden, before);
    render();
    notice(`Not saved. ${e.message}`);
  }
}

// Hide, or bring back. A release that shares the start of its name with others opens a menu to say which.
const hideKey = (release) => `${release.id}:hide`;
function openHide(release, on) {
  toggled.set(hideKey(release), on);
  render();
  document.querySelector(on ? '.hide-menu button' : `[data-hide="${release.id}"]`)?.focus();
}
// A click anywhere else closes the menu.
document.addEventListener('click', (event) => {
  if (!document.querySelector('.hide-menu') || event.target.closest('.hide-how')) return;
  for (const key of toggled.keys()) if (String(key).endsWith(':hide')) toggled.delete(key);
  render();
});

// Keeps a release at the top of the tab. The focus follows its card there.
function pinButtons(release) {
  if (release.unnamed || !hidden.read || isHidden(release)) return [];
  const on = isPinned(release);
  const button = el('button', { type: 'button', className: 'link', onclick: () => {
    keepHidden(hidden.ids, hidden.prefixes, on ? hidden.pinned.filter((id) => id !== release.id) : [...hidden.pinned, release.id]);
    document.querySelector(`[data-pin="${release.id}"]`)?.focus();
  } }, on ? 'Unpin' : 'Pin');
  button.dataset.pin = release.id;
  return [button];
}

function hideButtons(release) {
  if (release.unnamed || !hidden.read) return [];
  const button = (text, onclick, more = {}) => el('button', { type: 'button', className: 'link', onclick, ...more }, text);
  const family = (prefix) => prefix.replace(/[-_ .]+$/, '');
  const rule = ruleFor(release);
  if (isHidden(release)) {
    return [button(rule ? `Show all ${family(rule)} releases` : 'Unhide', () => keepHidden(
      hidden.ids.filter((id) => id !== release.id), hidden.prefixes.filter((p) => !release.name.startsWith(p))))];
  }
  const prefix = prefixOf(release.name);
  // What is hidden is no longer pinned.
  const only = () => keepHidden([...hidden.ids, release.id], hidden.prefixes, hidden.pinned.filter((id) => id !== release.id));
  const open = Boolean(prefix && toggled.get(hideKey(release)));
  const trigger = button(prefix ? 'Hide ▾' : 'Hide', prefix ? () => openHide(release, !open) : only,
    prefix ? { ariaExpanded: String(open) } : {});
  trigger.dataset.hide = release.id;
  const item = (title, note, act) => el('button', { type: 'button', onclick: () => { toggled.delete(hideKey(release)); act(); } },
    el('b', {}, title), el('span', { className: 'muted' }, note));
  // Arrows move between the two choices and Escape closes, as in any menu.
  const keys = (event) => {
    if (event.key === 'Escape') { event.stopPropagation(); return openHide(release, false); }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    event.stopPropagation();
    const items = [...event.currentTarget.querySelectorAll('.hide-menu button')];
    const at = items.indexOf(document.activeElement);
    items[(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
  };
  return [el('span', { className: 'hide-how', ...(open ? { onkeydown: keys } : {}) }, trigger,
    ...(open ? [el('div', { className: 'hide-menu' },
      item('Hide this release', `Only ${release.name}`, only),
      item(`Hide all ${family(prefix)} releases`, `Every name starting “${prefix}”, new ones too`,
        () => keepHidden(hidden.ids, [...hidden.prefixes, prefix],
          hidden.pinned.filter((id) => !listed.some((v) => v.id === id && v.name.startsWith(prefix))))),
      el('small', { className: 'muted' }, 'Only in Pulse, not in Jira · Esc to close'))] : []))];
}
// The ticked issues, each with the version of the card it was ticked on, or null.
const picked = new Map();
let target = ''; // the version chosen in the bar at the bottom: an id, or 'none'
let known = { project: '', list: [], at: 0, error: '' }; // the project's versions, as Jira has them
let reading = false;

// "150-next" is page "150": the suffix only marks the current release. A space is a "+" in such an address.
const pageFor = (address, name) => address.replaceAll('{release}', encodeURIComponent(name.trim().replace(/-next$/i, '')).replaceAll('%20', '+'));

// A Jira at jira.company has its wiki at wiki.company, the space named as the project.
function usualWiki(release, project) {
  const host = release.url && new URL(release.url).host;
  return host?.startsWith('jira.') ? `https://wiki.${host.slice(5)}/display/${project}/{release}` : '';
}

let apart = { project: '', list: [], read: 0, at: 0, error: '' }; // every issue of the unreleased versions
let readingApart = false;

const past = new Map(); // the Changes of released versions, read as their cards are opened
export const forgetVersions = () => {
  known.at = 0;
  apart.at = 0;
  for (const kept of past.values()) kept.at = 0;
};

// What is known of a released version's Changes, asking again once it has aged.
function changesOf(id) {
  const project = $('project').value;
  const key = `${project}/${id}`;
  const kept = past.get(key) ?? { list: [], read: 0, error: '' };
  past.set(key, kept);
  if (!kept.reading && !(Date.now() - kept.at < 60_000)) {
    const fresh = kept.at === 0 ? '?fresh' : '';
    kept.reading = true;
    get(`/api/project/${project}/versions/${id}/changes${fresh}`)
      .then(({ data, fetchedAt }) => Object.assign(kept, { list: data, read: fetchedAt, error: '' }),
        (e) => Object.assign(kept, { error: e.message }))
      .then(() => { Object.assign(kept, { at: Date.now(), reading: false }); render(); });
  }
  return { error: kept.error, list: withChanges(kept.list, kept.read).filter((i) => i.versions.some((v) => v.id === id)) };
}

// Asked again after a minute; the server answers from its cache until a change or five minutes.
async function readApart() {
  const project = $('project').value;
  if (readingApart || $('view-release').hidden || !project) return;
  const same = apart.project === project;
  if (same && Date.now() - apart.at < 60_000) return;
  readingApart = true;
  try {
    const { data, fetchedAt } = await get(`/api/project/${project}/release-issues${same && !apart.at ? '?fresh' : ''}`);
    apart = { project, list: data, read: fetchedAt, at: Date.now(), error: '' };
  } catch (e) {
    apart = { project, list: same ? apart.list : [], read: same ? apart.read : 0, at: Date.now(), error: e.message };
  }
  readingApart = false;
  render();
}

// Those of them that are not in the sprint on screen.
function outside() {
  if (apart.project !== $('project').value) return [];
  const here = new Set(issues.map((i) => i.key));
  return withChanges(apart.list.filter((i) => !here.has(i.key) && counted(i)), apart.read);
}

const sprintOnScreen = () => sprints.find((s) => String(s.id) === $('sprint').value);

// Read only while the tab is open, and again when it has aged.
async function readVersions(fresh = false) {
  const project = $('project').value;
  if (reading || $('view-release').hidden || !project) return;
  const same = known.project === project;
  if (!fresh && same && Date.now() - known.at < 300_000) return;
  reading = true;
  try {
    const { data } = await get(`/api/project/${project}/versions${fresh || (same && !known.at) ? '?fresh' : ''}`);
    known = { project, list: data, at: Date.now(), error: '' };
  } catch (e) {
    known = { project, list: same ? known.list : [], at: Date.now(), error: e.message };
  }
  reading = false;
  render();
}

const startOfDay = (time) => new Date(time).setHours(0, 0, 0, 0);
// Jira gives a release date as a day with no time, which is that day here, not in UTC.
const dayOf = (date) => (date ? new Date(`${date}T00:00:00`).getTime() : null);
const label = (time) => new Date(time).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Working days after one day, up to and including another.
function between(from, to) {
  let days = 0;
  const day = new Date(startOfDay(from));
  const end = startOfDay(to);
  for (day.setDate(day.getDate() + 1); day.getTime() <= end && days < 999; day.setDate(day.getDate() + 1)) {
    if (!WEEKEND.includes(day.getDay())) days++;
  }
  return days;
}

function after(workingDays) {
  const day = new Date(startOfDay(Date.now()));
  for (let left = workingDays; left > 0;) {
    day.setDate(day.getDate() + 1);
    if (!WEEKEND.includes(day.getDay())) left--;
  }
  return day.getTime();
}

// The sprint's own release takes every issue with no version yet, as the version is set late.
function releases(among, others) {
  const found = new Map((known.project === $('project').value ? known.list : []).map((v) => [v.id, { ...v, tagged: [] }]));
  for (const issue of among) {
    for (const version of issue.versions ?? []) {
      if (!found.has(version.id)) found.set(version.id, { ...version, tagged: [] });
      found.get(version.id).tagged.push(issue);
    }
  }
  const sprint = sprints.find((s) => String(s.id) === $('sprint').value);
  const end = sprint?.endDate ? startOfDay(sprint.endDate) : null;
  const all = [...found.values()].map((v) => ({ ...v, due: dayOf(v.releaseDate) }));
  // One already released takes no more issues.
  const open = all.filter((v) => !v.released);
  const dated = open.filter((v) => v.tagged.length && v.due !== null && (end === null || v.due >= end - NEAR_END));
  let main = end === null
    ? dated.sort((a, b) => b.due - a.due)[0]
    : dated.sort((a, b) => Math.abs(a.due - end) - Math.abs(b.due - end))[0];
  main ??= open.filter((v) => v.due === null && v.tagged.length).sort((a, b) => b.tagged.length - a.tagged.length)[0];
  // With nothing tagged yet, a version still empty that is due about when the sprint ends.
  if (end !== null) main ??= open.filter((v) => v.due !== null && Math.abs(v.due - end) <= NEAR_END).sort((a, b) => Math.abs(a.due - end) - Math.abs(b.due - end))[0];
  if (!main) {
    main = { id: 'sprint', name: "This sprint's release", due: end, tagged: [], unnamed: true };
    all.push(main);
  }
  const loose = among.filter((i) => !i.versions?.length);
  // Which release is the sprint's was settled by the sprint's own issues; only now do the others count.
  for (const v of all) v.outside = v.released ? [] : others.filter((i) => i.versions?.some((x) => x.id === v.id));
  main.main = true;
  main.untagged = loose.length;
  return {
    loose: loose.filter((i) => phaseOf(i) !== 'dev'),
    list: all.map((v) => ({ ...v, here: v.main ? [...v.tagged, ...loose] : v.tagged }))
      // Old versions nothing here belongs to are left out.
      .filter((v) => isPinned(v) || v.here.length || (!v.released && (v.due === null || v.due >= startOfDay(Date.now()))))
      // To a closed sprint, a release without any of its issues is another one, shown when asked for.
      .map((v) => ({ ...v, pinned: isPinned(v) }))
      .map((v) => ({ ...v, other: sprint?.state === 'closed' && !v.released && !v.here.length && !v.pinned }))
      .map((v) => ({ ...v, issues: [...v.here, ...v.outside] }))
      .sort((a, b) => b.pinned - a.pinned || Boolean(b.main && !b.pinned) - Boolean(a.main && !a.pinned) || (a.due ?? Infinity) - (b.due ?? Infinity)),
  };
}

// The verdict, what goes under it and the sentence that explains it.
function judge(release, left, pace) {
  const today = startOfDay(Date.now());
  const { due, released } = release;
  if (released) return { text: 'Released', tone: 'ok', under: left ? `${left} not done` : '' };
  if (!left) return { text: '✓ Done', tone: 'ok', under: 'Nothing left' };
  if (due !== null && due < today) return { text: '⚠ Overdue', tone: 'late', under: `${left} left` };
  if (pace === undefined) return { text: 'Reading history…', tone: 'none', under: `${left} left` };
  if (pace === null || pace <= 0) {
    return { text: "Can't tell", tone: 'none', under: `${left} left`, why: pace === null
      ? 'A forecast needs a sprint with dates in Jira and at least two working days behind it.'
      : `Nothing has finished in the last ${PACE_DAYS} working days, so there is no pace to go by.` };
  }
  const likely = after(Math.ceil(left / pace));
  const under = `Likely ${label(likely)}`;
  const speed = `${left} left, and the sprint is finishing ${Math.round(pace * 10) / 10} a day over the last ${PACE_DAYS} working days.`;
  if (due === null) return { text: 'No date to check', tone: 'none', under, why: speed };
  if (likely <= due) return { text: '✓ On track', tone: 'ok', under, why: speed };
  const room = between(today, due);
  return { text: `⚠ Late by about ${plural(between(due, likely), 'day')}`, tone: 'late', under,
    why: `${speed} ${room ? `It needs ${Math.round((left / room) * 10) / 10} a day to make the date.` : 'No working days remain before the date.'}` };
}

const dot = (issue) => el('i', { className: 'dot', style: `background:var(--s${stageOf(issue)})` });

function rows(list, since, cardId, elsewhere = false) {
  return el('table', {}, el('tbody', {}, ...list.map((issue) => {
    const from = since.get(issue.key);
    const days = from === undefined || phaseOf(issue) === 'done' ? null : workDaysSince(from);
    const age = days === null || days <= WARM_AFTER ? 'muted' : days > STUCK_AFTER ? 'late' : 'warm';
    const source = (issue.versions ?? []).find((v) => v.id === cardId) ?? null;
    const tick = el('input', { type: 'checkbox', checked: picked.has(issue.key), ariaLabel: `Select ${issue.key}`, onchange: () => {
      if (tick.checked) picked.set(issue.key, source);
      else picked.delete(issue.key);
      render();
    } });
    return el('tr', { className: picked.has(issue.key) ? 'on' : '', draggable: true, ondragstart: (event) => {
      if (!picked.has(issue.key)) picked.set(issue.key, source);
      event.dataTransfer.setData('text/pulse-release', issue.key);
      event.dataTransfer.effectAllowed = 'move';
    } },
      el('td', { className: 'c-pick' }, tick),
      el('td', { className: 'c-key' }, el('a', { href: issue.url, target: '_blank', rel: 'noopener noreferrer' }, issue.key), copyKey(issue)),
      el('td', { dir: 'auto' }, issue.summary),
      el('td', { className: 'c-tag' }, ...(elsewhere ? [el('span', { className: 'where' }, issue.sprintName ?? 'No sprint')] : []),
        ...(issue.versions?.length ? [] : [el('span', {}, 'not tagged')]),
        ...(issue.unsaved ? [el('span', {}, issue.unsaved === 'failed' ? 'not saved' : 'saving…')] : [])),
      el('td', { className: 'c-who' }, shortName(issue.assignee)),
      el('td', { className: 'c-at' }, dot(issue), issue.status),
      el('td', { className: `c-age ${age}` }, days === null ? '' : `${days}d in status`));
  })));
}

// The pages written as "MRF: [link]", in the release's own description or in one of its Changes.
const MRF = /\bMRF\b(?: page)?\s*[:|-]?\s*(?:\[(?:[^|\]\n]*\|)?)?(https?:\/\/[^\]\s|]+)/gi;
const mrfPages = (release, changes) => [...new Set([release, ...(changes ?? [])]
  .flatMap((from) => [...(from.description ?? '').matchAll(MRF)].map((found) => found[1])))];

// Jira's "[text|link]", "[link]" and bare links, clickable. Everything else is the text as written.
const LINKS = /\[(?:([^|\]\n]*)\|)?(https?:\/\/[^\]\s|]+)(?:\|[^\]\n]*)?\]|(https?:\/\/[^\s\]|]+)/g;

function linkify(text) {
  const parts = [];
  let done = 0;
  for (const found of text.matchAll(LINKS)) {
    const url = found[2] ?? found[3];
    parts.push(text.slice(done, found.index),
      el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, found[1] && !found[1].startsWith('http') ? found[1] : url));
    done = found.index + found[0].length;
  }
  return [...parts, text.slice(done)];
}

// The release's description on one line, before Edit: its first line, shortened by the width.
function about(release) {
  const whole = release.description?.trim() ?? '';
  if (!whole) return [];
  const [first, ...rest] = whole.split(/\r?\n/);
  return [el('span', { className: 'about', dir: 'auto', title: whole }, ...linkify(rest.length ? `${first} …` : first))];
}

// What stands between a version and its release: its tasks, its Changes where the project has them, and the release.
function steps(release, { bar, said, total, left, changes, unclosed, unmade }) {
  const step = (done, name, note, fill = el('i', { style: done ? 'flex:1;background:var(--s4)' : '' })) =>
    el('li', {}, el('div', { className: 'progress', ariaHidden: 'true' }, ...[fill].flat()),
      el('div', {}, el('span', { className: done ? 'mark done' : 'mark' }, done ? '✓' : '○'), ` ${name} `,
        el('span', { className: 'muted' }, note)));
  const today = startOfDay(Date.now());
  const due = release.due === null ? 'no date' : release.due < today ? 'overdue'
    : release.due === today ? 'due today' : `due ${label(release.due)}`;
  const change = changes?.length
    ? [step(!unclosed, changes.length > 1 ? 'Changes closed' : 'Change closed',
      changes.length > 1 ? `${changes.length - unclosed} of ${changes.length}` : changes[0].status)]
    : unmade ? [step(false, 'Change closed', 'No Change yet')] : [];
  return el('ol', { className: 'release-steps', ariaLabel: `Steps to release ${release.name}` },
    step(!left, left ? 'Tasks' : 'Tasks done', left ? said : `${total} of ${total}`, bar),
    ...change,
    step(false, 'Released', due));
}

function card(release, pace, since) {
  const counts = { dev: 0, qa: 0, done: 0 };
  for (const issue of release.issues) counts[phaseOf(issue)]++;
  const total = release.issues.length;
  const left = total - counts.done;
  // A release goes out through its Changes, so it is not done until they are closed.
  const changes = release.unnamed || release.released || apart.project !== $('project').value ? null
    : withChanges(apart.list, apart.read).filter((i) => isChange(i) && i.versions.some((v) => v.id === release.id));
  const unclosed = changes?.filter((c) => c.category !== 'done').length;
  const unmade = changes && !changes.length && apart.list.some(isChange);
  let verdict = total ? judge(release, left, pace) : { text: 'Empty', tone: 'none', under: '' };
  if (total && !left && (unclosed || unmade)) {
    const late = release.due !== null && release.due < startOfDay(Date.now());
    verdict = { text: late ? '⚠ Overdue' : 'Tasks done', tone: late ? 'late' : 'none',
      under: unmade ? 'No Change yet' : `${unclosed} ${unclosed === 1 ? 'Change' : 'Changes'} not closed` };
  }
  const open = toggled.get(release.id) ?? Boolean(release.main);
  const flip = (id, was) => () => { toggled.set(id, !was); render(); };
  // A released version keeps its Changes on show; they no longer count towards anything.
  const gone = release.released && !release.unnamed && open ? changesOf(release.id) : null;
  const saved = () => { forgetVersions(); render(); };

  const today = startOfDay(Date.now());
  const when = release.due === null ? 'No release date in Jira'
    : `Due ${label(release.due)}${release.due >= today ? ` · ${plural(between(today, release.due), 'working day')} left` : ''}`;
  const notStarted = release.issues.filter((i) => i.status === ORDER[0]).length;
  const words = [`${counts.done} of ${total} done`,
    ...(counts.qa ? [`${counts.qa} with QA`] : []),
    ...(counts.dev ? [`${counts.dev} with Dev${notStarted ? ` (${notStarted} not started)` : ''}`] : [])].join(' · ');
  const said = total ? words : 'No issues yet';
  const tagged = release.tagged.length + release.outside.length;
  const from = release.released ? "Only this sprint's issues"
    : release.unnamed ? 'No issue has a fix version yet, so all are counted'
      : release.main && release.untagged ? `${tagged} tagged ${release.name} · ${release.untagged} not tagged yet, counted here` : '';
  const sprint = sprintOnScreen();
  const beyond = release.outside.length;
  // A sub-task goes wherever its parent goes.
  const bring = sprint && sprint.state !== 'closed' ? release.outside.filter((i) => !i.subtask && phaseOf(i) !== 'done') : [];

  const unfinished = release.here.filter((i) => phaseOf(i) !== 'done')
    .sort((a, b) => (since.get(a.key) ?? Infinity) - (since.get(b.key) ?? Infinity));
  const finished = release.here.filter((i) => phaseOf(i) === 'done');
  const others = [...release.outside].sort((a, b) => (phaseOf(a) === 'done') - (phaseOf(b) === 'done'));
  const jql = searches(release);
  const link = (text, name, query) => linked(text, name, release.issues[0], query);
  const open_ = others.filter((i) => phaseOf(i) !== 'done').length;
  const moreId = `${release.id}:outside`;
  const more = toggled.get(moreId) ?? false;
  const doneId = `${release.id}:done`;
  const doneOpen = toggled.get(doneId) ?? false;
  const allId = `${release.id}:all`;
  const all = toggled.get(allId) ?? false;

  // A page written out by hand wins over the one worked out from the name.
  const written = release.unnamed ? [] : mrfPages(release, changes);
  const usual = !release.unnamed && !written.length && usualWiki(release, $('project').value);
  const pages = usual ? [pageFor(usual, release.name)] : written;
  const mrf = pages.flatMap((url, at) => {
    const name = pages.length > 1 ? `MRF ${at + 1}` : 'MRF';
    return [el('span', { className: 'search-link' },
      el('a', { className: 'link', href: url, target: '_blank', rel: 'noopener noreferrer', title: url }, `${name} ↗`),
      copyKey(null, url, `Copy the ${name} link`))];
  });

  const untagged = release.main && !release.unnamed ? release.untagged : 0;
  // Where the counted issues come from.
  const made = [...(from && total ? [from] : []), ...(beyond ? [`${release.here.length} in ${sprint?.name}`] : [])].join(' · ');
  const tag = () => review(shipped().filter((i) => !i.versions?.length).map((issue) => ({ issue, from: null })), release);

  const bar = PHASES.filter(([key]) => counts[key]).map(([key, name, tone]) =>
    el('i', { style: `flex:${counts[key]};background:${tone}`, title: `${name}: ${counts[key]}` }));
  // A full green bar reads as shipped, so until it is, the release is shown step by step.
  const stepped = !release.unnamed && !release.released && total > 0;
  // The steps say the tasks are done; only being overdue is left to warn about.
  const told = stepped && !left;
  const pill = !told || verdict.tone === 'late';

  const box = el('section', { className: `card release${release.pinned ? ' pinned' : ''}` },
    el('div', { className: 'release-top' },
      el('div', { className: 'release-title' },
        el('h3', {}, el('button', { type: 'button', ariaExpanded: String(open), onclick: flip(release.id, open) },
          el('span', { className: 'muted' }, open ? '▾' : '▸'), ` ${release.name}`)),
        // The version's own status in Jira.
        ...(release.unnamed ? [] : [el('span', { className: `version-state${release.released ? ' ok' : ''}`, title: 'Status of this version in Jira' },
          release.released ? 'Released' : 'Unreleased')]),
        ...(release.main && !release.unnamed ? [el('span', { className: 'version-state plain-state' }, 'Sprint release')] : []),
        ...(release.pinned ? [el('span', { className: 'version-state' }, 'Pinned')] : []),
        // The date, the description and, after them, the button that changes all three.
        el('span', { className: 'release-line' },
          el('span', { className: 'muted when' }, when),
          ...about(release).flatMap((text) => [el('span', { className: 'muted', ariaHidden: 'true' }, '·'), text]),
          ...(release.unnamed || release.released ? [] : [el('span', { className: 'muted', ariaHidden: 'true' }, '·'),
            el('button', { type: 'button', className: 'link', onclick: () => openForm(release) }, 'Edit')]),
          ...[...pinButtons(release), ...hideButtons(release)].flatMap((part) => [el('span', { className: 'muted', ariaHidden: 'true' }, '·'), part]))),
      el('div', { className: 'release-verdict' },
        ...(release.unnamed || release.released ? [] : [el('button', { type: 'button', className: 'plain', onclick: () => addTasks(release) }, '+ Add tasks')]),
        // Once its Changes are read, so none is missing from what is copied.
        ...(changes ? [summaryButton({ release, changes, mrf: pages, planned: release.due === null ? '' : label(release.due),
          tasks: release.issues[0] ? searchFor(release.issues[0], jql.tagged()) : '' })] : []),
        // Its page in Jira, which lists everything in it.
        ...(release.url ? [el('a', { className: 'link', href: release.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open in Jira ↗')] : []),
        ...mrf,
        ...(pill ? [el('span', { className: `verdict ${verdict.tone}` }, verdict.text)] : []),
        ...(verdict.under && !told ? [el('span', { className: 'muted' }, verdict.under)] : []))),
    stepped ? steps(release, { bar, said, total, left, changes, unclosed, unmade })
      : el('div', { className: 'progress', role: 'img', ariaLabel: said }, ...bar),
    el('div', { className: 'release-counts' },
      el('div', { className: 'muted' }, ...(stepped ? [] : [el('div', {}, said)]), ...(made ? [el('div', {}, made)] : [])),
      el('span', {},
        ...(beyond ? [el('span', { className: 'where' }, `${beyond} not in ${sprint?.name}`)] : []),
        ...(untagged ? [
          link('Not tagged', 'those not tagged', jql.untagged()),
          el('button', { type: 'button', className: 'link', title: `Give ${untagged === 1 ? 'it' : 'them'} the fix version ${release.name}. Counted here already.`, onclick: tag },
            untagged === 1 ? 'Tag it' : `Tag all ${untagged}`),
        ] : []))),
    ...(open ? [
      ...(verdict.why ? [el('p', { className: 'muted why' }, verdict.why)] : []),
      ...(changes ? changeSection(release, changes, saved) : []),
      ...(gone?.list.length ? changeSection(release, gone.list, saved) : []),
      ...(gone?.error ? [el('p', { className: 'muted why' }, `Its Changes could not be read. ${gone.error}`)] : []),
      ...(release.here.length ? [el('h4', {}, `In ${sprint?.name} · ${release.here.length}`,
        link('All', 'all of these', jql.here()),
        ...(unfinished.length ? [link(`Not done (${unfinished.length})`, 'those not done', jql.here(NOT_DONE))] : []),
        ...(finished.length ? [link(`Done (${finished.length})`, 'those done', jql.here(DONE))] : []))] : []),
      ...(unfinished.length ? [rows(all ? unfinished : unfinished.slice(0, FIRST), since, release.id)] : []),
      ...(unfinished.length > FIRST ? [
        el('button', { type: 'button', className: 'link more', ariaExpanded: String(all), onclick: flip(allId, all) },
          all ? 'Show fewer' : `Show ${unfinished.length - FIRST} more not done`),
      ] : []),
      ...(finished.length ? [
        el('button', { type: 'button', className: 'link more', ariaExpanded: String(doneOpen), onclick: flip(doneId, doneOpen) },
          `${doneOpen ? 'Hide' : 'Show'} ${finished.length} done`),
        ...(doneOpen ? [rows(finished, since, release.id)] : []),
      ] : []),
      ...(beyond ? [
        el('h4', {}, `Not in ${sprint?.name} · ${beyond}`,
          link('All', 'all of these', jql.elsewhere()),
          ...(open_ ? [link(`Unfinished (${open_})`, 'those unfinished', jql.elsewhere(NOT_DONE))] : []),
          ...(bring.length ? [
          el('button', { type: 'button', className: 'link', onclick: () => reviewSprint(bring, sprint) },
            `Move the ${bring.length} unfinished into ${sprint.name}`)] : [])),
        rows(more ? others : others.slice(0, FIRST), since, release.id, true),
        ...(beyond > FIRST ? [el('button', { type: 'button', className: 'link more', ariaExpanded: String(more), onclick: flip(moreId, more) },
          more ? 'Show fewer' : `Show ${beyond - FIRST} more`)] : []),
      ] : []),
    ] : []));
  if (!release.unnamed && !release.released) dropOn(box, release);
  return box;
}

// A card takes the dragged issues, after the same review as the bar at the bottom.
function dropOn(box, version) {
  const ours = (event) => event.dataTransfer.types.includes('text/pulse-release');
  box.ondragover = (event) => {
    if (!ours(event)) return;
    event.preventDefault();
    box.classList.add('over');
  };
  box.ondragleave = (event) => { if (!box.contains(event.relatedTarget)) box.classList.remove('over'); };
  box.ondrop = (event) => {
    if (!ours(event)) return;
    event.preventDefault();
    box.classList.remove('over');
    review(chosen(), version);
  };
}

// The same box as for a release, for bringing issues into the sprint.
function reviewSprint(list, sprint) {
  $('send-title').textContent = `Move ${list.length} issue${list.length === 1 ? '' : 's'} into ${sprint.name}`;
  $('send-status').textContent = 'They go to Pending and are saved to Jira one at a time. Their release stays as it is.';
  $('send-list').replaceChildren(...list.map((issue) => el('div', { className: 'item' }, el('div', {},
    el('div', {}, el('a', { href: issue.url, target: '_blank', rel: 'noopener noreferrer' }, issue.key), ' ', el('span', { dir: 'auto' }, issue.summary)),
    el('div', { className: 'muted' }, `${issue.sprintName ?? 'No sprint'} → ${sprint.name}`)))));
  $('send-go').disabled = false;
  $('send-go').textContent = `Move ${list.length}`;
  $('send-go').onclick = async () => {
    $('send-go').disabled = true;
    const to = { to: String(sprint.id), name: sprint.name };
    const changes = list.map((i) => ({ key: i.key, summary: i.summary, url: i.url, sprint: to }));
    try {
      for (let n = 0; n < changes.length; n += 50) await queue(changes.slice(n, n + 50));
      $('send').close();
      render();
    } catch (e) {
      $('send-go').disabled = false;
      $('send-status').textContent = `Not saved. ${e.message}`;
    }
  };
  $('send').showModal();
}

const chosen = () => {
  const by = new Map([...shipped(), ...outside()].map((i) => [i.key, i]));
  return [...picked].filter(([key]) => by.has(key)).map(([key, from]) => ({ issue: by.get(key), from }));
};

// What will change, shown before it goes to the queue. to is null for no release.
function review(list, to, sent) {
  // Those that would not change are left out.
  const moves = list.filter(({ issue, from }) => (to ? from?.id !== to.id && !(issue.versions ?? []).some((v) => v.id === to.id) : from));
  const count = `${moves.length} issue${moves.length === 1 ? '' : 's'}`;
  $('send-title').textContent = to ? `Move ${count} to ${to.name}` : `Take ${count} out of the release`;
  $('send-status').textContent = moves.length ? 'They go to Pending and are saved to Jira one at a time.' : 'Nothing to change.';
  $('send-list').replaceChildren(...moves.map(({ issue, from }) => el('div', { className: 'item' }, el('div', {},
    el('div', {}, el('a', { href: issue.url, target: '_blank', rel: 'noopener noreferrer' }, issue.key), ' ', el('span', { dir: 'auto' }, issue.summary)),
    el('div', { className: 'muted' }, `${from?.name ?? 'No fix version'} → ${to?.name ?? 'No fix version'}`)))));
  $('send-go').disabled = !moves.length;
  $('send-go').textContent = `Move ${moves.length}`;
  $('send-go').onclick = async () => {
    $('send-go').disabled = true;
    const only = (v) => v && { id: v.id, name: v.name };
    const changes = moves.map(({ issue, from }) => ({ key: issue.key, summary: issue.summary, url: issue.url, release: { from: only(from), to: only(to) } }));
    try {
      for (let n = 0; n < changes.length; n += 50) await queue(changes.slice(n, n + 50));
      picked.clear();
      $('send').close();
      sent?.();
      render();
    } catch (e) {
      $('send-go').disabled = false;
      $('send-status').textContent = `Not saved. ${e.message}`;
    }
  };
  $('send').showModal();
}

// Picking what goes into a release: the sprint's issues with no fix version, and those in another
// release not yet out. Ticks survive a cancelled review.
function addTasks(release) {
  const open = new Set((known.project === $('project').value ? known.list : []).filter((v) => !v.released).map((v) => v.id));
  const free = shipped().filter((i) => !i.versions?.length).map((issue) => ({ issue, from: null }));
  const taken = [...shipped(), ...outside()].filter((i) => !(i.versions ?? []).some((v) => v.id === release.id))
    .flatMap((issue) => {
      const from = (issue.versions ?? []).find((v) => open.has(v.id));
      return from ? [{ issue, from }] : [];
    });
  const ticked = new Set();
  const go = $('add-go');
  const count = () => {
    go.disabled = !ticked.size;
    $('add-count').textContent = `${ticked.size} ticked`;
  };
  const row = (move) => {
    const { issue, from } = move;
    const tick = el('input', { type: 'checkbox', onchange: () => {
      if (tick.checked) ticked.add(move);
      else ticked.delete(move);
      count();
    } });
    const node = el('label', { className: 'pick' }, tick, el('b', {}, issue.key), el('span', { dir: 'auto' }, issue.summary),
      el('span', { className: 'muted' }, from ? from.name : issue.status));
    node.dataset.text = [issue.key, issue.summary, shortName(issue.assignee), issue.status, from?.name ?? ''].join(' ').toLowerCase();
    return node;
  };
  const groups = [[`No fix version · ${sprintOnScreen()?.name}`, free], ['In another release', taken]]
    .filter(([, list]) => list.length).map(([name, list]) => el('section', {}, el('h4', {}, name), ...list.map(row)));
  $('add-title').textContent = `Add tasks to ${release.name}`;
  $('add-list').replaceChildren(...groups, el('p', { className: 'muted', id: 'add-none', hidden: groups.length > 0 }, 'Nothing to add.'));
  const filter = $('add-filter');
  filter.value = '';
  filter.oninput = () => {
    const words = filter.value.toLowerCase().split(/\s+/).filter(Boolean);
    for (const group of groups) {
      const rows = [...group.querySelectorAll('.pick')];
      for (const node of rows) node.hidden = !words.every((w) => node.dataset.text.includes(w));
      group.hidden = rows.every((node) => node.hidden);
    }
    $('add-none').textContent = 'Nothing matches.';
    $('add-none').hidden = groups.some((g) => !g.hidden);
  };
  go.onclick = () => review([...ticked], release, () => $('add-tasks').close());
  count();
  $('add-tasks').showModal();
  filter.focus();
}

// Up and down walk the list; typing on a row goes back to the filter.
$('add-tasks').onkeydown = (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const filter = $('add-filter');
  const ticks = [...$('add-list').querySelectorAll('.pick input')].filter((i) => i.checkVisibility());
  const at = ticks.indexOf(event.target);
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    if (at < 0 && event.target !== filter) return;
    event.preventDefault();
    const next = at + (event.key === 'ArrowDown' ? 1 : -1);
    (next < 0 ? filter : ticks[Math.min(next, ticks.length - 1)])?.focus();
  } else if (at >= 0 && (event.key === 'Backspace' || (event.key.length === 1 && event.key !== ' '))) {
    filter.focus();
  }
};

$('add-cancel').onclick = () => $('add-tasks').close();

// The box for a new version, or for the name, date and description of one.
function openForm(version) {
  $('release-title').textContent = version ? 'Edit release' : 'New release';
  $('release-name').value = version?.name ?? '';
  $('release-date').value = version?.releaseDate ?? '';
  $('release-about').value = version?.description ?? '';
  const before = $('release-about').value;
  const project = $('project').value;
  $('release-status').textContent = `Saved to Jira straight away, in project ${project}.`;
  $('release-save').textContent = version ? 'Save' : 'Create release';
  $('release-save').disabled = false;
  $('release-save').onclick = async () => {
    $('release-save').disabled = true;
    const about = $('release-about').value;
    // Sent only when altered, so saving a new date never rewrites it.
    const value = { name: $('release-name').value, releaseDate: $('release-date').value, ...(about === before ? {} : { description: about }) };
    const path = `/api/project/${project}/versions`;
    try {
      const { id } = version ? await put(`${path}/${version.id}`, value) : await post(path, value);
      if (!version && picked.size) target = id;
      $('release-form').close();
      await readVersions(true);
    } catch (e) {
      $('release-save').disabled = false;
      $('release-status').textContent = `Not saved. ${e.message}`;
    }
  };
  $('release-form').showModal();
}

$('release-cancel').onclick = () => $('release-form').close();

// The bar that moves what is ticked.
function bar(versions) {
  const choices = versions.filter((v) => !v.released && !v.unnamed);
  if (target !== 'none' && !choices.some((v) => v.id === target)) target = choices[0]?.id ?? 'none';
  const select = el('select', { ariaLabel: 'Move to', onchange: () => {
    if (select.value !== 'new') return void (target = select.value);
    select.value = target;
    openForm();
  } },
    ...choices.map((v) => el('option', { value: v.id }, v.name)),
    el('option', { value: 'none' }, 'No release'),
    el('option', { value: 'new' }, '+ New release…'));
  select.value = target;
  return el('div', { className: 'move-bar' },
    el('strong', {}, `${picked.size} selected`), 'Move to', select,
    el('button', { type: 'button', className: 'plain primary', onclick: () => review(chosen(), choices.find((v) => v.id === target) ?? null) }, 'Review move'),
    el('button', { type: 'button', className: 'plain', onclick: () => { picked.clear(); render(); } }, 'Clear'));
}

// Jira's own search for the issues the warning counts, to open or to send on.
function searchUrl(issue) {
  const jql = [`project = "${$('project').value}"`, `sprint = ${Number($('sprint').value)}`, 'issuetype != "Test Case"', 'fixVersion is EMPTY',
    '(status in (Deployment, Testing, "Awaiting Release") OR statusCategory = Done)'].join(' AND ');
  return `${issue.url.split('/browse/')[0]}/issues/?jql=${encodeURIComponent(`${jql} ORDER BY status, assignee`)}`;
}

// The same lists as Jira searches, by the rules they are counted with here, to open or to send on.
const DONE = '(status = "Awaiting Release" OR statusCategory = Done)';
const NOT_DONE = 'status != "Awaiting Release" AND statusCategory != Done';

function searches(release) {
  const sprint = Number($('sprint').value);
  const change = issues.find(isChange)?.type;
  const base = [`project = "${$('project').value}"`, 'issuetype != "Test Case"', ...(change ? [`issuetype != ${JSON.stringify(change)}`] : [])];
  const tagged = release.unnamed ? 'fixVersion is EMPTY' : `fixVersion = ${JSON.stringify(release.name)}`;
  // The sprint's own release counts the sprint's untagged issues too.
  const here = [`sprint = ${sprint}`, release.main && release.untagged && !release.unnamed ? `(${tagged} OR fixVersion is EMPTY)` : tagged];
  const elsewhere = [`(sprint is EMPTY OR sprint != ${sprint})`, tagged];
  const of = (...parts) => `${[...base, ...parts].join(' AND ')} ORDER BY status, assignee`;
  return { tagged: () => of(tagged), here: (...more) => of(...here, ...more), elsewhere: (...more) => of(...elsewhere, ...more), untagged: () => of(`sprint = ${sprint}`, 'fixVersion is EMPTY') };
}

// The address of a search. "issue" is any in Jira, for its own.
const searchFor = (issue, jql) => `${issue.url.split('/browse/')[0]}/issues/?jql=${encodeURIComponent(jql)}`;

// A link to the search and a button that copies it.
function linked(text, name, issue, jql) {
  const url = searchFor(issue, jql);
  return el('span', { className: 'search-link' },
    el('a', { className: 'link', href: url, target: '_blank', rel: 'noopener noreferrer', title: `Open ${name} in Jira` }, `${text} ↗`),
    copyKey(null, url, `Copy the link to ${name}`));
}

export function renderRelease() {
  const body = $('release-body');
  const among = shipped();
  readVersions();
  readApart();
  readHidden();
  const others = outside();
  // What is no longer on the page is no longer ticked.
  const here = new Set([...among, ...others].map((i) => i.key));
  for (const key of picked.keys()) if (!here.has(key)) picked.delete(key);
  // Until the history arrives the pace is unknown, which is not the same as there being none.
  const pace = activity ? sprintPace(new Set(among.map((i) => i.key))) : undefined;
  const since = new Map((activity ?? []).map((a) => [a.key, a.since]));
  const { list, loose } = releases(among, others);
  listed = list;
  const unwanted = hidden.project === $('project').value ? list.filter(isHidden) : [];
  const shown = list.filter((v) => !unwanted.includes(v));
  const released = shown.filter((v) => v.released && !v.pinned);
  const elsewhere = shown.filter((v) => v.other);
  body.replaceChildren(
    el('div', { className: 'release-head' },
      el('button', { type: 'button', className: 'plain primary', onclick: () => openForm() }, '+ New release'),
      el('div', { className: 'release-keys muted' },
      ...PHASES.map(([, name, tone]) => el('span', {}, el('i', { style: `background:${tone}` }), name)),
      infoButton('release'))),
    ...(apart.error ? [el('p', { className: 'muted' }, `Issues outside the sprint could not be read, so releases may be short. ${apart.error}`)] : []),
    ...(known.error ? [el('p', { className: 'muted' }, `The list of versions could not be read. ${known.error}`)] : []),
    ...shown.filter((v) => v.pinned || (!v.released && !v.other)).map((release) => card(release, pace, since)),
    ...(elsewhere.length ? [el('button', { type: 'button', className: 'link show-released', ariaExpanded: String(showOthers), onclick: () => { showOthers = !showOthers; render(); } },
      `${showOthers ? '▾ Hide' : '▸ Show'} ${elsewhere.length} other open ${elsewhere.length === 1 ? 'release' : 'releases'}`)] : []),
    ...(showOthers ? elsewhere.map((release) => card(release, pace, since)) : []),
    ...(released.length ? [el('button', { type: 'button', className: 'link show-released', ariaExpanded: String(showReleased), onclick: () => { showReleased = !showReleased; render(); } },
      `${showReleased ? '▾ Hide' : '▸ Show'} ${released.length} released`)] : []),
    ...(showReleased ? released.map((release) => card(release, pace, since)) : []),
    ...(unwanted.length ? [el('button', { type: 'button', className: 'link show-released', ariaExpanded: String(showHidden), onclick: () => { showHidden = !showHidden; render(); } },
      `${showHidden ? '▾ Hide' : '▸ Show'} ${unwanted.length} hidden`)] : []),
    ...(showHidden ? unwanted.map((release) => {
      const box = card(release, pace, since);
      box.classList.add('unwanted');
      return box;
    }) : []),
    ...(loose.length ? [el('section', { className: 'card release' },
      el('div', { className: 'loose' },
        el('span', { className: 'verdict risk' }, `⚠ ${loose.length === 1 ? '1 issue is' : `${loose.length} issues are`} in Deployment or later with no fix version`),
        el('span', { className: 'loose-actions' },
          el('button', { type: 'button', className: 'link', ariaExpanded: String(showLoose), onclick: () => { showLoose = !showLoose; render(); } },
            showLoose ? 'Hide them' : 'Show them'),
          el('a', { className: 'link', href: searchUrl(loose[0]), target: '_blank', rel: 'noopener noreferrer' }, 'Open in Jira ↗'),
          copyKey(null, searchUrl(loose[0]), 'Copy the link to this search'))),
      ...(showLoose ? [rows(loose, since, null)] : []))] : []),
    el('p', { className: 'muted release-note' }, "Releases count issues from every sprint; forecasts go by this sprint's pace. Test cases are left out."),
    ...(picked.size ? [bar(list)] : []));
}
