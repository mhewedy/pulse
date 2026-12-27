// The guided tour: a dimmed page with one part lit at a time. It is a modal box, so nothing
// behind it can be pressed or dragged, and nothing can reach Jira while it runs.
import { el } from './dom.js';
import { icon } from './icons.js';

const view = (name) => () => document.querySelector(`.views button[data-view="${name}"]`)?.click();
const board = (as = 'cards') => () => {
  view('board')();
  document.querySelector(`.as button[data-as="${as}"]`)?.click();
};

export const CHAPTERS = [
  { name: 'Getting around', icon: 'around', steps: [
    { at: '.filters', title: 'Project and sprint', text: 'Pick what to look at. The page remembers your choice in its address, so a bookmark brings you back to it.' },
    { at: '.topbar .views', title: 'The views', text: 'Four ways to look at the work, and Pending for changes on their way to Jira. Keys 1 to 5 switch between them.' },
    { at: '.topbar .status', title: 'Freshness and settings', text: 'When the data was last read, Refresh (the r key), your Jira connection, and this help. The page also refreshes every minute.' },
  ] },
  { name: 'Overview', icon: 'overview', steps: [
    { go: view('overview'), at: '#view-overview .hero', title: 'Dev and QA rings', text: 'How much of the sprint has left development, and how much has passed QA.' },
    { go: view('overview'), at: '#view-overview .top', title: 'Progress and types', text: 'Tasks and bugs by where they are, and the sprint by issue type. The i beside a title explains how it is counted.' },
    { go: view('overview'), at: '#view-overview section.card', title: 'Where the work is', text: 'Every issue counted once by its status, with the average working days spent in each stage. Press a part to list its issues.' },
    { go: view('overview'), at: '#charts', title: 'Trend and forecast', text: 'Trend, burndown, cycle time and the likely finish date, from Jira’s change history.' },
  ] },
  { name: 'Board', icon: 'board', steps: [
    { go: board(), at: '#team-button', title: 'Your team', text: 'Put each person in a group, so Pulse knows who should hold a task. Make your own groups beside DEV and QA.' },
    { go: board(), at: '.board-bar', title: 'Search and filter', text: 'Ctrl+F searches. Filter by person or type, and group the cards by person.' },
    { go: board(), at: '#board .task', title: 'Drag to move or reassign', text: 'Drag a card to another column, or to another person’s row. A box shows the change before anything is saved.' },
    { go: board(), at: '#board .task input[type="checkbox"], #board .task', title: 'Several at once', text: 'Tick cards, then press Review move to change them together.' },
    { go: board(), at: '#board .warn', title: 'Wrong holder', text: '⚠ means nobody holds the issue, or the wrong role does. Press it for a one-click fix.' },
    { go: board(), at: '.board-top', title: 'Planning', text: 'Send ticked cards to another sprint or the backlog, and create the next sprint with + New sprint.' },
    { go: board(), at: '#board .column', title: 'New issue', text: 'Double-click an empty spot in a column, or press n.' },
    { go: board('counts'), at: '#as-counts', title: 'Counts', text: 'Who holds what. Click a number to list its issues, drag it to move them, or click a name to set that person’s group.' },
    { go: board(), at: '#board', title: 'Keyboard', text: 'j k h l move between cards, Enter opens one, a and s go to its assignee or status, c copies its number and o opens it in Jira.' },
  ] },
  { name: 'Release and Project', icon: 'release', steps: [
    { go: view('release'), at: '#release-body .release, #release-body', title: 'Will it make the date?', text: 'Each fix version has a card with its progress and whether it is likely to be ready in time.' },
    { go: view('release'), at: '#release-body .release-head, #release-body', title: 'Releases and Changes', text: 'Create releases, move issues between them, and manage their Changes: status moves, Summarize and Copy for AI.' },
    { go: view('project'), at: '#project-body .facts, #view-project', title: 'The whole project', text: 'History across all sprints: activity, work created and finished, growth and past sprints.' },
    { go: view('overview'), at: '#activity', title: 'Needs attention', text: 'Stuck work, work that came back from QA, and everyone’s workload.' },
  ] },
  { name: 'Safe with Jira', icon: 'safe', steps: [
    { go: view('pending'), at: '#view-pending', title: 'Nothing changes by itself', text: 'Jira is only changed after you confirm. Changes wait here while being saved, failed ones can be tried again, and the last 30 days are kept.' },
  ] },
];

const STEPS = CHAPTERS.flatMap((chapter, c) => chapter.steps.map((step) => ({ ...step, c })));
const firstOf = (c) => STEPS.findIndex((s) => s.c === c);

const read = () => { try { return Number(localStorage.getItem('dashboard.tourStep')) || 0; } catch { return 0; } };
const keep = (n) => { try { localStorage.setItem('dashboard.tourStep', n); } catch {} };

let box = null;
let hole;
let coach;
let at = -1; // the step on show, or -1 for the start screen
let back = null; // what to return to when the tour ends

const shown = (selector) => selector.split(', ').map((s) => [...document.querySelectorAll(s)].find((n) => n.checkVisibility() && n.offsetHeight)).find(Boolean);

function build() {
  if (box) return;
  hole = el('div', { className: 'tour-hole' });
  coach = el('div', { className: 'tour-card' });
  box = el('dialog', { id: 'tour', ariaLabel: 'Tour of Pulse' }, hole, coach);
  document.body.append(box);
  box.addEventListener('keydown', (event) => {
    if (at < 0 || (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft')) return;
    event.preventDefault();
    step(event.key === 'ArrowRight' ? 1 : -1);
  });
  box.addEventListener('close', () => {
    removeEventListener('resize', place);
    if (!back) return;
    view(back.view)();
    document.querySelector(`.as button[data-as="${back.as}"]`)?.click();
    if (back.view === 'board') view('board')();
    scrollTo(0, back.scroll);
    back = null;
  });
}

// Opens on a list of chapters, each of which can be started on its own.
export function openTour() {
  build();
  if (box.open) return;
  document.getElementById('tour-offer')?.remove();
  back = {
    view: document.querySelector('.views button[aria-pressed="true"]')?.dataset.view ?? 'overview',
    as: document.querySelector('.as button[aria-pressed="true"]')?.dataset.as ?? 'cards',
    scroll: scrollY,
  };
  intro();
  box.showModal();
  addEventListener('resize', place);
  coach.querySelector('.primary')?.focus();
}

function intro() {
  at = -1;
  const left = Math.min(read(), STEPS.length - 1);
  hole.hidden = true;
  box.classList.add('dim');
  coach.className = 'tour-card intro';
  coach.style.cssText = '';
  coach.replaceChildren(
    el('h2', {}, 'Tour of Pulse'),
    el('p', { className: 'muted' }, `${STEPS.length} short steps. Start anywhere; Esc ends it.`),
    el('div', { className: 'tour-chapters' }, ...CHAPTERS.map((chapter, c) => el('button', {
      type: 'button', onclick: () => go(firstOf(c), 1),
    }, icon(chapter.icon), el('span', {}, chapter.name), el('small', {}, `${chapter.steps.length} ${chapter.steps.length === 1 ? 'step' : 'steps'}`)))),
    el('div', { className: 'tour-nav' },
      el('button', { type: 'button', className: 'plain', onclick: () => box.close() }, 'Not now'),
      ...(left ? [el('button', { type: 'button', className: 'plain', onclick: () => go(0, 1) }, 'Start over')] : []),
      el('button', { type: 'button', className: 'plain primary', onclick: () => go(left, 1) }, left ? `Continue at step ${left + 1}` : 'Start')));
}

function step(by) {
  if (at + by >= STEPS.length) {
    keep(0);
    box.close();
  } else if (at + by >= 0) go(at + by, by);
}

// A step whose part is not on the page (no release, no wrong holder) is passed over.
function go(n, direction) {
  for (; n >= 0 && n < STEPS.length; n += direction) {
    STEPS[n].go?.();
    if (shown(STEPS[n].at)) return draw(n);
  }
  if (n >= STEPS.length) {
    keep(0);
    box.close();
  }
}

function draw(n) {
  at = n;
  keep(n);
  const now = STEPS[n];
  const chapter = CHAPTERS[now.c];
  box.classList.remove('dim');
  hole.hidden = false;
  coach.className = 'tour-card';
  coach.replaceChildren(
    el('div', { className: 'tour-bar' }, el('i', { style: `width:${((n + 1) / STEPS.length) * 100}%` })),
    el('div', { className: 'tour-where' }, icon(chapter.icon, 15), el('span', {}, chapter.name), el('span', {}, `${n + 1} of ${STEPS.length}`)),
    el('h2', {}, now.title),
    el('p', {}, now.text),
    el('div', { className: 'tour-nav' },
      el('button', { type: 'button', className: 'link', onclick: () => box.close() }, 'End tour'),
      el('button', { type: 'button', className: 'plain', disabled: n === 0, onclick: () => step(-1) }, 'Back'),
      el('button', { type: 'button', className: 'plain primary', onclick: () => step(1) }, n === STEPS.length - 1 ? 'Finish' : 'Next')));
  const target = shown(now.at);
  // Tall parts are shown from their top.
  target.scrollIntoView({ block: target.offsetHeight > innerHeight * 0.6 ? 'start' : 'center', inline: 'nearest' });
  place();
  coach.querySelector('.primary').focus();
}

// Lights the part, and puts the card below it, above it, or else over its lower corner.
function place() {
  if (at < 0) return;
  const target = shown(STEPS[at].at);
  if (!target) return;
  const r = target.getBoundingClientRect();
  const pad = 6;
  const top = Math.max(4, r.top - pad);
  const bottom = Math.min(innerHeight - 4, r.bottom + pad);
  const left = Math.max(4, r.left - pad);
  const right = Math.min(document.documentElement.clientWidth - 4, r.right + pad);
  Object.assign(hole.style, { top: `${top}px`, left: `${left}px`, width: `${right - left}px`, height: `${bottom - top}px` });
  const h = coach.offsetHeight;
  const w = coach.offsetWidth;
  const y = bottom + 12 + h <= innerHeight ? bottom + 12 : top - 12 - h >= 0 ? top - 12 - h : innerHeight - h - 16;
  const x = Math.max(12, Math.min(left, document.documentElement.clientWidth - w - 12));
  Object.assign(coach.style, { top: `${y}px`, left: `${x}px` });
}
