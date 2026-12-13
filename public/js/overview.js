// The cards above the table.
import { $, el, countBy, dot } from './dom.js';
import { STAGES, GROUPS, stageOf, phaseOf } from './rules.js';
import { issues, activity, select } from './state.js';
import { stageTimes } from './activity.js';

const percent = (n) => (issues.length ? Math.round((n / issues.length) * 100) : 0) + '%';

// The line under a tile's count: the average working days issues spend in its stage. A tile holding
// two statuses shows both, in the order they happen. Hovering adds who is there now.
function average(times, n) {
  const mine = times.filter((t) => stageOf({ status: t.statuses[0] }) === n);
  if (!activity || !mine.length) return el('span', { className: 'muted average' }, activity ? '–' : '…');
  const told = mine.map((t) => {
    const waiting = t.now.length ? `, ${t.now.length} there now, waiting ${t.now[t.now.length >> 1].toFixed(1)}` : '';
    // The middle wait, so one very old issue does not set the figure.
    return `${t.name}: ${t.average.toFixed(1)} work days on average${waiting}`;
  });
  return el('span', { className: 'average', title: told.join('\n') }, `${mine.map((t) => t.average.toFixed(1)).join(' · ')} days`);
}

export function renderOverview() {
  const stages = STAGES.map((s, n) => {
    const list = issues.filter((i) => stageOf(i) === n);
    return { ...s, n, count: list.length, found: [...new Set(list.map((i) => i.status))] };
  });

  const openStage = (s) => select(null, s.found, s.name);
  renderProgress();
  renderSummary();

  const times = activity ? stageTimes() : [];
  $('tiles').replaceChildren(
    el('div', { className: 'card tile' }, el('span', { className: 'muted' }, 'Total issues'), el('b', {}, String(issues.length)),
      el('span', { className: 'muted average' }, 'Avg. days in stage')),
    ...stages.map((s) => el('div', { className: 'card tile', style: `--tone:var(--s${s.n})` },
      el('span', { className: 'muted' }, dot(s.n), s.name),
      el('b', {}, String(s.count)),
      el('span', { className: 'muted' }, percent(s.count)),
      average(times, s.n))),
  );

  $('stack').replaceChildren(...stages.filter((s) => s.count).map((s) => el('button', {
    style: `flex:${s.count};background:var(--s${s.n})`,
    title: `${s.name}: ${s.count} (${percent(s.count)})`,
    ariaLabel: `${s.name}: ${s.count} issues`,
    onclick: () => openStage(s),
  })));
  $('legend').replaceChildren(...stages.map((s) => el('span', {}, dot(s.n), `${s.name} `, el('b', {}, String(s.count)))));

  const types = [...countBy(issues, 'type')].sort((a, b) => b[1] - a[1]);
  $('types').replaceChildren(...types.map(([type, n]) => el('div', { className: 'bar', title: `${type}: ${n} (${percent(n)})` },
    el('span', {}, type),
    el('span', {}, el('i', { style: `width:${(n / types[0][1]) * 100}%` })),
    el('span', {}, String(n)))));
}

function renderProgress() {
  // One bar per group that adds up to everything: Dev, then waiting on QA, then done.
  $('progress').replaceChildren(...GROUPS.map((group) => {
    const mine = issues.filter(group.has);
    const count = (phase) => mine.filter((i) => phaseOf(i) === phase).length;
    const parts = [['dev', 'Dev'], ['qa', 'Waiting on QA'], ['done', 'Done']]
      .map(([phase, label]) => ({ phase, label, n: count(phase) }))
      .filter((p) => p.n);
    return el('div', { className: 'row' },
      el('div', {},
        el('span', { className: 'muted' }, `${group.name} · ${mine.length}`),
        el('b', {}, `${mine.length ? Math.round((count('done') / mine.length) * 100) : 0}% done`)),
      el('div', { className: 'split' }, ...parts.map(({ phase, label, n }) => el('button', {
        className: phase,
        style: `flex:${n} 1 0`,
        title: `${group.name}: ${n} ${label.toLowerCase()}`,
        onclick: () => select(null, null, `${group.name} · ${label}`, (i) => group.has(i) && phaseOf(i) === phase),
      }, `${label} ${n}`))));
  }));
}

// A ring showing how much of the sprint a team has completed.
function ringFor(team, n, tone, meaning) {
  const share = issues.length ? Math.round((n / issues.length) * 100) : 0;
  const label = `${team}: ${n} of ${issues.length} ${meaning}`;
  const ring = el('div', { className: 'ring' });
  ring.innerHTML = `<svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15.9"/><circle class="arc" cx="18" cy="18" r="15.9" stroke-dasharray="${share} 100"/></svg>`;
  ring.append(el('div', {}, el('b', {}, `${share}%`)));
  return el('div', { className: 'team', title: label, role: 'img', ariaLabel: `${label} (${share}%)`, style: `--tone:${tone}` },
    ring, el('span', {}, team));
}

// The sprint at a glance: what Dev and QA have each completed, with what is left beside them.
function renderSummary() {
  const count = (phase) => issues.filter((i) => phaseOf(i) === phase).length;
  const done = count('done');
  const fact = (n, label, tone) => el('div', { className: 'fact', style: `--tone:${tone}` }, el('b', {}, String(n)), el('span', {}, label));
  $('summary').hidden = !issues.length;
  $('summary').replaceChildren(
    ringFor('Dev', count('qa') + done, 'var(--s1)', 'handed to QA'),
    ringFor('QA', done, 'var(--s4)', 'passed'),
    el('div', {},
      fact(done, `of ${issues.length} done`, 'var(--s4)'),
      fact(count('qa'), 'with QA', 'var(--s3)'),
      fact(count('dev'), 'with Dev', 'var(--s1)')));
}
