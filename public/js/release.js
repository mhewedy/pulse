// The Release tab: for each fix version in the sprint, whether it will make its date.
import { $, el, shortName } from './dom.js';
import { WEEKEND, STUCK_AFTER, ORDER, phaseOf, stageOf, workDaysSince } from './rules.js';
import { activity, issues, sprints, render } from './state.js';
import { sprintPace, PACE_DAYS } from './trend.js';
import { copyLink, WARM_AFTER } from './board.js';
import { infoButton } from './info.js';

const DAY = 86_400_000;
// A version dated no earlier than this before the sprint's end can be the sprint's own release.
const NEAR_END = 7 * DAY;
// Unfinished issues listed before the rest are asked for.
const FIRST = 8;
// Test cases do not ship in a release, so this tab leaves them out altogether.
const shipped = () => issues.filter((i) => i.type !== 'Test Case');
const PHASES = [['dev', 'Dev', 'var(--s1)'], ['qa', 'QA', 'var(--s3)'], ['done', 'Done', 'var(--s4)']];

// What was opened or closed by hand stays so through the refresh every minute.
const toggled = new Map();
let showLoose = false;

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
function releases(among) {
  const found = new Map();
  for (const issue of among) {
    for (const version of issue.versions ?? []) {
      if (!found.has(version.id)) found.set(version.id, { ...version, tagged: [] });
      found.get(version.id).tagged.push(issue);
    }
  }
  const sprint = sprints.find((s) => String(s.id) === $('sprint').value);
  const end = sprint?.endDate ? startOfDay(sprint.endDate) : null;
  const all = [...found.values()].map((v) => ({ ...v, due: dayOf(v.releaseDate) }));
  const dated = all.filter((v) => v.due !== null && (end === null || v.due >= end - NEAR_END));
  let main = end === null
    ? dated.sort((a, b) => b.due - a.due)[0]
    : dated.sort((a, b) => Math.abs(a.due - end) - Math.abs(b.due - end))[0];
  main ??= all.filter((v) => v.due === null).sort((a, b) => b.tagged.length - a.tagged.length)[0];
  if (!main) {
    main = { id: 'sprint', name: "This sprint's release", due: end, tagged: [], unnamed: true };
    all.push(main);
  }
  const loose = among.filter((i) => !i.versions?.length);
  main.main = true;
  main.untagged = loose.length;
  return {
    loose: loose.filter((i) => phaseOf(i) !== 'dev'),
    list: all.map((v) => ({ ...v, issues: v.main ? [...v.tagged, ...loose] : v.tagged }))
      .filter((v) => v.issues.length)
      .sort((a, b) => Boolean(b.main) - Boolean(a.main) || (a.due ?? Infinity) - (b.due ?? Infinity)),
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

function rows(list, since) {
  return el('table', {}, el('tbody', {}, ...list.map((issue) => {
    const from = since.get(issue.key);
    const days = from === undefined || phaseOf(issue) === 'done' ? null : workDaysSince(from);
    const age = days === null || days <= WARM_AFTER ? 'muted' : days > STUCK_AFTER ? 'late' : 'warm';
    return el('tr', {},
      el('td', { className: 'key' }, el('a', { href: issue.url, target: '_blank', rel: 'noopener noreferrer' }, issue.key), copyLink(issue)),
      el('td', { dir: 'auto' }, issue.summary),
      el('td', { className: 'who' }, shortName(issue.assignee)),
      el('td', { className: 'at' }, dot(issue), issue.status),
      el('td', { className: `age ${age}` }, days === null ? '' : `${days}d in status`));
  })));
}

function card(release, pace, since) {
  const counts = { dev: 0, qa: 0, done: 0 };
  for (const issue of release.issues) counts[phaseOf(issue)]++;
  const total = release.issues.length;
  const left = total - counts.done;
  const verdict = judge(release, left, pace);
  const open = toggled.get(release.id) ?? Boolean(release.main);
  const flip = (id, was) => () => { toggled.set(id, !was); render(); };

  const today = startOfDay(Date.now());
  const when = release.due === null ? 'No release date in Jira'
    : `Due ${label(release.due)}${release.due >= today ? ` · ${plural(between(today, release.due), 'working day')} left` : ''}`;
  const notStarted = release.issues.filter((i) => i.status === ORDER[0]).length;
  const words = [`${counts.done} of ${total} done`,
    ...(counts.qa ? [`${counts.qa} with QA`] : []),
    ...(counts.dev ? [`${counts.dev} with Dev${notStarted ? ` (${notStarted} not started)` : ''}`] : [])].join(' · ');
  const tagged = release.tagged.length;
  const from = !release.main ? `Only issues tagged ${release.name}`
    : release.unnamed ? 'No issue has a fix version yet, so all are counted'
      : release.untagged ? `${tagged} tagged ${release.name} · ${release.untagged} not tagged yet, counted here` : '';

  const unfinished = release.issues.filter((i) => phaseOf(i) !== 'done')
    .sort((a, b) => (since.get(a.key) ?? Infinity) - (since.get(b.key) ?? Infinity));
  const finished = release.issues.filter((i) => phaseOf(i) === 'done');
  const doneId = `${release.id}:done`;
  const doneOpen = toggled.get(doneId) ?? false;
  const allId = `${release.id}:all`;
  const all = toggled.get(allId) ?? false;

  return el('section', { className: 'card release' },
    el('div', { className: 'release-top' },
      el('div', {},
        el('h3', {}, el('button', { type: 'button', ariaExpanded: String(open), onclick: flip(release.id, open) },
          el('span', { className: 'muted' }, open ? '▾' : '▸'), ` ${release.name}`)),
        ...(release.main && !release.unnamed ? [el('div', { className: 'muted' }, 'The sprint release')] : []),
        el('div', { className: 'muted' }, when)),
      el('div', {},
        el('div', { className: 'progress', role: 'img', ariaLabel: words }, ...PHASES.filter(([key]) => counts[key]).map(([key, name, tone]) =>
          el('i', { style: `flex:${counts[key]};background:${tone}`, title: `${name}: ${counts[key]}` }))),
        el('div', { className: 'muted' }, words),
        ...(from ? [el('div', { className: 'muted' }, from)] : [])),
      el('div', { className: 'release-verdict' },
        el('span', { className: `verdict ${verdict.tone}` }, verdict.text),
        el('div', { className: 'muted' }, verdict.under))),
    ...(open ? [
      ...(verdict.why ? [el('p', { className: 'muted why' }, verdict.why)] : []),
      ...(unfinished.length ? [rows(all ? unfinished : unfinished.slice(0, FIRST), since)] : []),
      ...(unfinished.length > FIRST ? [
        el('button', { type: 'button', className: 'link more', ariaExpanded: String(all), onclick: flip(allId, all) },
          all ? 'Show fewer' : `Show ${unfinished.length - FIRST} more not done`),
      ] : []),
      ...(finished.length ? [
        el('button', { type: 'button', className: 'link more', ariaExpanded: String(doneOpen), onclick: flip(doneId, doneOpen) },
          `${doneOpen ? 'Hide' : 'Show'} ${finished.length} done`),
        ...(doneOpen ? [rows(finished, since)] : []),
      ] : []),
    ] : []));
}

// Jira's own search for the issues the warning counts, to open or to send on.
function searchUrl(issue) {
  const jql = [`project = "${$('project').value}"`, `sprint = ${Number($('sprint').value)}`, 'issuetype != "Test Case"', 'fixVersion is EMPTY',
    '(status in (Deployment, Testing, "Awaiting Release") OR statusCategory = Done)'].join(' AND ');
  return `${issue.url.split('/browse/')[0]}/issues/?jql=${encodeURIComponent(`${jql} ORDER BY status, assignee`)}`;
}

export function renderRelease() {
  const body = $('release-body');
  const among = shipped();
  if (!among.length) {
    body.replaceChildren(el('p', { className: 'muted' }, 'This sprint has no issues for a release.'));
    return;
  }
  // Until the history arrives the pace is unknown, which is not the same as there being none.
  const pace = activity ? sprintPace(new Set(among.map((i) => i.key))) : undefined;
  const since = new Map((activity ?? []).map((a) => [a.key, a.since]));
  const { list, loose } = releases(among);
  body.replaceChildren(
    el('div', { className: 'release-keys muted' },
      ...PHASES.map(([, name, tone]) => el('span', {}, el('i', { style: `background:${tone}` }), name)),
      infoButton('release')),
    ...list.map((release) => card(release, pace, since)),
    ...(loose.length ? [el('section', { className: 'card release' },
      el('div', { className: 'loose' },
        el('span', { className: 'verdict risk' }, `⚠ ${loose.length === 1 ? '1 issue is' : `${loose.length} issues are`} in Deployment or later with no fix version`),
        el('span', { className: 'loose-actions' },
          el('button', { type: 'button', className: 'link', ariaExpanded: String(showLoose), onclick: () => { showLoose = !showLoose; render(); } },
            showLoose ? 'Hide them' : 'Show them'),
          el('a', { className: 'link', href: searchUrl(loose[0]), target: '_blank', rel: 'noopener noreferrer' }, 'Open in Jira ↗'),
          copyLink({ key: 'this search', url: searchUrl(loose[0]) }))),
      ...(showLoose ? [rows(loose, since)] : []))] : []),
    el('p', { className: 'muted release-note' }, "Counts and forecasts cover only this sprint's issues, without test cases."));
}
