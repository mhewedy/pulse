// Starts the page: draws it, loads data and keeps it fresh.
import { $, el, countBy, notice } from './dom.js';
import { get } from './api.js';
import { ORDER } from './rules.js';
import { renderActivity } from './activity.js';
import { activity, issues, sprints, setIssues, setSprints, setMembers, setTags, setGroups, setHiddenIds, setSelection, setActivity, setFeatures, onRender, render } from './state.js';
import { renderFeatures } from './features.js';
import { renderOverview } from './overview.js';
import { renderMatrix } from './matrix.js';
import { renderDetail } from './detail.js';
import { renderBoard } from './board.js';
import { renderRelease, forgetVersions } from './release.js';
import { loadProject, refreshProject, renderProject } from './project.js';
import { initSetup } from './setup.js';
import { initInfo } from './info.js';
import { initKeys } from './keys.js';
import { initHelp } from './help.js';
import { busy, startPending, renderPending, onCreated } from './pending.js';
import { param, setParams } from './url.js';
import { renderTeam } from './team.js';
import { openSprintForm, sprintOptions, NEW_SPRINT } from './sprint.js';

initInfo();
initKeys();
initHelp();

// Added last, so it is not what a popup puts the focus on.
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.append(el('button', { type: 'button', className: 'x', ariaLabel: 'Close', onclick: () => dialog.close() }, '×'));
}

onRender(() => {
  // Every status of the workflow has a column, empty or not, plus any other the sprint holds.
  const statuses = [...new Set([...ORDER, ...countBy(issues, 'status').keys()])]
    .sort((a, b) => (ORDER.indexOf(a) + 1 || 7.5) - (ORDER.indexOf(b) + 1 || 7.5));
  renderOverview();
  renderFeatures();
  renderActivity();
  renderMatrix(statuses);
  renderDetail();
  renderBoard(statuses);
  renderRelease();
  renderProject();
  renderPending();
  renderTeam();
});

let latest = 0;

async function loadTags() {
  try {
    const [made, people] = await Promise.all([get('/api/groups'), get('/api/people')]);
    setGroups(made.data);
    setTags(people.data);
    if (issues.length) render();
  } catch (e) {
    notice(e.message);
  }
}

// Browser storage can be blocked; the dashboard still works without remembering.
const remember = (key, value) => { try { localStorage.setItem(`dashboard.${key}`, value); } catch {} };
const recall = (key) => { try { return localStorage.getItem(`dashboard.${key}`); } catch { return null; } };

// The ways of looking at a sprint share the pickers and the data.
function showView(name) {
  for (const button of document.querySelectorAll('.views button')) {
    const on = button.dataset.view === name;
    button.ariaPressed = String(on);
    $(`view-${button.dataset.view}`).hidden = !on;
  }
  // The Project tab is about all sprints, so there is none to pick.
  $('sprint-pick').hidden = name === 'project';
  $('sprint-dates').hidden = name === 'project';
  renderTeam();
}

// The Board shows the sprint's issues as cards, or as a table counting them per person.
function showAs(as) {
  for (const button of document.querySelectorAll('.as button')) {
    const on = button.dataset.as === as;
    button.ariaPressed = String(on);
    $(`as-${button.dataset.as}`).hidden = !on;
  }
  // Searching and filtering apply to the cards only.
  document.querySelector('.board-bar').hidden = as === 'counts';
}
for (const button of document.querySelectorAll('.as button')) {
  button.onclick = () => {
    const as = button.dataset.as;
    remember('as', as);
    setParams({ as: as === 'counts' ? as : '' });
    showAs(as);
    setSelection(null);
    if (issues.length) render();
  };
}
for (const button of document.querySelectorAll('.views button')) {
  button.onclick = () => {
    remember('view', button.dataset.view);
    setParams({ view: button.dataset.view });
    showView(button.dataset.view);
    // A list opened on one view does not follow to the next.
    setSelection(null);
    if (issues.length) render();
    if (button.dataset.view === 'project') loadProject($('project').value);
  };
}
// An address names what it shows; without one, go back to what was open last. "team" is what
// the table of counts used to be called.
const linked = param('view');
let first = linked ?? recall('view');
let firstAs = (linked ? param('as') : recall('as')) === 'counts' ? 'counts' : 'cards';
if (first === 'team') [first, firstAs] = ['board', 'counts'];
if (linked === 'team') setParams({ view: first, as: firstAs });
showView(['board', 'release', 'project', 'pending'].includes(first) ? first : 'overview');
showAs(firstAs);

// The bar at the top of the page. Change history is by far the slowest part, so it gets most of the
// bar: everything before it fills the first FIRST_SHARE percent, and history the rest, at a pace set
// by how long it has been taking. loading('page') and loading('history') start those parts,
// loading('full') finishes, and loading() puts the bar away. The refresh every minute leaves it
// alone, since the old figures stay on screen meanwhile.
const FIRST_SHARE = 35;
let creeping;
let putAway;
let part = null; // what is being waited for
let began;
let filled = 0;
function loading(next) {
  const bar = $('loading');
  if (next === 'full' ? bar.hidden : next && next === part) return;
  const was = part;
  part = next === 'full' ? null : next ?? null;
  clearInterval(creeping);
  clearTimeout(putAway);
  if (!next) {
    bar.hidden = true;
    return;
  }
  const fill = () => {
    bar.style.setProperty('--done', `${filled}%`);
    bar.ariaValueNow = String(Math.round(filled));
  };
  const usual = Math.min(Math.max(Number(recall('historyMs')) || 8000, 4000), 60_000);
  if (next === 'full') {
    const took = Date.now() - began;
    // An answer from the cache is instant and says nothing about how long reading takes.
    if (was === 'history' && took > 1000) remember('historyMs', String(Math.round((usual + took) / 2)));
    filled = 100;
    fill();
    putAway = setTimeout(() => { bar.hidden = true; }, 600); // long enough to be seen full
    return;
  }
  if (next === 'page') filled = 0;
  else filled = bar.hidden ? FIRST_SHARE : Math.max(filled, FIRST_SHARE);
  fill();
  bar.hidden = false;
  began = Date.now();
  creeping = setInterval(() => {
    if (next === 'page') filled += (FIRST_SHARE - 2 - filled) * 0.08;
    else filled += filled < 90 ? ((90 - FIRST_SHARE) * 100) / usual : (97 - filled) * 0.02;
    fill();
  }, 100);
}

// Without a message, the view is being cleared to load something else.
function clearView(message = '') {
  latest++; // drops any answer still on its way for the previous choice
  setIssues([]);
  setActivity(null);
  setSelection(null);
  notice(null);
  $('content').hidden = true;
  $('summary').hidden = true;
  $('updated').textContent = message;
  $('refresh').hidden = true;
  loading(message ? undefined : 'page');
}

// Jira gives a sprint dates when it is started, so one that was never started has none.
function showDates() {
  const sprint = sprints.find((s) => String(s.id) === $('sprint').value);
  const day = (date, year) => (date ? new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year }) : '?');
  const { startDate, endDate } = sprint ?? {};
  const dated = sprint && (startDate || endDate);
  $('sprint-dates').textContent = !sprint ? '' : dated ? `${day(startDate)} – ${day(endDate)}` : 'No dates in Jira';
  // The years take room the row does not have, so they are shown on hover.
  $('sprint-dates').title = dated ? `${day(startDate, 'numeric')} – ${day(endDate, 'numeric')}` : '';
}

// Shows what the server has, and then what it goes on to read if that was an old copy. "use" says
// whether the answer is still wanted.
async function twice(url, asked, use) {
  const answer = await get(url + asked);
  if (use(answer) && answer.refreshing) use(await get(url));
}

// With fresh, the server reads from Jira again instead of answering from its cache. With nothing on
// the page yet, the copy saved from last time is shown first.
async function load(fresh = false) {
  const project = $('project').value;
  const id = $('sprint').value;
  if (!project) return;
  if (!id) return loadSprints();
  const request = ++latest;
  const query = fresh ? '?fresh' : !issues.length ? '?saved' : '';
  const url = `/api/project/${project}/sprint/${id}`;
  // Change history comes separately, so it never holds up the rest of the page. The bar keeps
  // going until the first answer, since the cards built from it are not there yet.
  let history;
  const readHistory = () => twice(`${url}/activity`, query, (answer) => {
    if (request !== latest) return false;
    setActivity(answer.data);
    loading('full');
    render();
    return true;
  }).catch((e) => {
    if (request !== latest) return;
    loading();
    notice(`Change history unavailable. ${e.message}`, retry);
  });
  try {
    await twice(url, query, ({ data, fetchedAt, error, refreshing }) => {
      if (request !== latest) return false; // the user switched while this was loading
      setIssues(data, fetchedAt);
      $('content').hidden = false;
      $('updated').textContent = refreshing ? `Saved ${readWhen(fetchedAt)} · updating…` : `Updated ${clock(fetchedAt)}`;
      $('updated').title = 'Refreshes every minute';
      $('refresh').hidden = false;
      notice(error && olderData(error, fetchedAt), retry);
      render();
      loading(activity ? 'full' : 'history');
      history ??= readHistory();
      return true;
    });
    await history;
  } catch (e) {
    if (request !== latest) return;
    loading();
    notice(e.message, retry);
  }
}

// The same as pressing Refresh, which by then may be hidden.
const retry = () => $('refresh').onclick();

const clock = (at) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

// The day is named only when the data is not from today.
function readWhen(at) {
  const read = new Date(at);
  const day = read.toDateString() === new Date().toDateString() ? '' : `${read.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, `;
  return day + clock(at);
}

function olderData(error, fetchedAt) {
  if (!error.startsWith("Can't reach Jira")) return `Showing older data. ${error}`;
  return `${error} Showing data from ${readWhen(fetchedAt)}.`;
}

async function loadSprints() {
  const project = $('project').value;
  clearView();
  setMembers([]);
  setHiddenIds(new Set());
  setFeatures(null);
  get(`/api/project/${project}/features`).then(({ data }) => {
    if (project !== $('project').value) return;
    setFeatures(data);
    if (issues.length) render();
  }).catch((e) => notice(`Feature list unavailable. ${e.message}`));
  get(`/api/project/${project}/hidden`).then(({ data }) => {
    if (project !== $('project').value) return;
    setHiddenIds(new Set(data));
    if (issues.length) render();
  }).catch((e) => notice(`Hidden list unavailable. ${e.message}`));
  get(`/api/project/${project}/members`).then(({ data }) => {
    if (project !== $('project').value) return;
    setMembers(data);
    if (issues.length) render();
  }).catch((e) => notice(`Team list unavailable. ${e.message}`));
  $('sprint').replaceChildren();
  $('sprint').disabled = true;
  setSprints([]);
  showDates();
  $('project-body').replaceChildren();
  if (!$('view-project').hidden) loadProject(project);
  renderProject();
  const request = latest;
  try {
    const url = `/api/project/${project}/sprints`;
    let { data, refreshing } = await get(`${url}?saved`);
    if (!data.length && refreshing) ({ data, refreshing } = await get(url));
    if (request !== latest) return;
    if (!data.length) {
      $('updated').textContent = 'This project has no sprints.';
      loading();
      return;
    }
    const saved = (param('project') === project && param('sprint')) || recall(`sprint.${project}`);
    const chosen = data.find((s) => String(s.id) === saved)
      ?? data.find((s) => /current/i.test(s.name) && s.state !== 'closed')
      ?? data.find((s) => s.state === 'active')
      ?? data.at(-1);
    $('sprint').replaceChildren(...sprintOptions(data, chosen));
    $('sprint').disabled = false;
    setSprints(data);
    renderProject();
    setParams({ project, sprint: $('sprint').value });
    showDates();
    // The saved list may be missing a sprint made since. The one on show stays chosen.
    if (refreshing) get(url).then(({ data: newer }) => {
      const now = newer.find((s) => String(s.id) === $('sprint').value);
      if (project !== $('project').value || !now) return;
      $('sprint').replaceChildren(...sprintOptions(newer, now));
      setSprints(newer);
      showDates();
      renderProject();
    }).catch(() => {});
    await load();
  } catch (e) {
    if (request !== latest) return;
    loading();
    notice(e.message);
  }
}

async function start() {
  try {
    const { data } = await get('/api/projects');
    const saved = param('project') ?? recall('project');
    $('project').replaceChildren(
      el('option', { value: '' }, 'Select a project…'),
      ...data.map((p) => el('option', { value: p.key, selected: p.key === saved }, `${p.name} (${p.key})`)));
    $('project').disabled = false;
    notice(null);
    if ($('project').value) await loadSprints();
    else {
      $('updated').textContent = 'Select a project to begin.';
      loading();
    }
  } catch (e) {
    loading();
    notice(e.message);
    setTimeout(start, 30_000);
  }
}

$('project').onchange = () => {
  remember('project', $('project').value);
  setParams({ project: $('project').value, sprint: '' });
  if ($('project').value) return loadSprints();
  clearView('Select a project to begin.');
  $('sprint').replaceChildren();
  $('sprint').disabled = true;
  showDates();
};
$('sprint').onchange = () => {
  // "New sprint" is not a sprint to show: the picker stays where it was.
  if ($('sprint').value === NEW_SPRINT) {
    $('sprint').value = param('sprint');
    return openSprintForm();
  }
  remember(`sprint.${$('project').value}`, $('sprint').value);
  setParams({ sprint: $('sprint').value });
  showDates();
  clearView();
  load();
};
$('new-sprint').onclick = () => openSprintForm();
$('close').onclick = () => { setSelection(null); render(); };
// Held off while Refresh is reading, so an older cached answer cannot take its place.
let refreshing = false;
// Held off while changes are being saved too, which need Jira's allowance more.
const reload = () => { if (!document.hidden && !refreshing && !busy()) load(); };
setInterval(reload, 60_000);
document.addEventListener('visibilitychange', reload);
$('refresh').onclick = async () => {
  const button = $('refresh');
  refreshing = true;
  button.disabled = true;
  if (!$('view-project').hidden) refreshProject();
  forgetVersions();
  try {
    await load(true);
  } finally {
    refreshing = false;
    button.disabled = false;
  }
};
// In the desktop app the header is the title bar too, and leaves room for the window's buttons.
if (navigator.windowControlsOverlay?.visible) document.documentElement.classList.add('titled');
// What stays pinned under the header needs its height, which changes with the window.
const banner = document.querySelector('main > header');
new ResizeObserver(() => document.documentElement.style.setProperty('--header', `${banner.offsetHeight}px`)).observe(banner);
loadTags();
onCreated(() => {
  forgetVersions();
  if (!busy()) load();
});
startPending();

// Without a Jira connection there is nothing to load: ask for one first.
async function boot() {
  try {
    const settings = await get('/api/settings');
    initSetup(settings);
    if (settings.configured) await start();
    else loading();
  } catch (e) {
    loading();
    notice(e.message);
    setTimeout(boot, 5000);
  }
}
loading('page');
boot();

// Reload when the dashboard's own files change. This only asks the local server, not Jira.
let version = null;
setInterval(async () => {
  if (document.hidden) return;
  try {
    const next = (await get('/api/version')).version;
    if (version && next !== version) location.reload();
    version = next;
  } catch {} // the server is restarting; try again on the next tick
}, 2000);
