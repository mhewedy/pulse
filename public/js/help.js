// The ? button: a small menu, the About box with what is new and the shortcuts, and the
// offer of a tour the first time Pulse is opened.
import { $, el } from './dom.js';
import { get } from './api.js';
import { icon } from './icons.js';
import { shortcuts } from './keys.js';
import { openTour } from './tour.js';
import { NOTES } from './notes.js';

const ISSUES = 'https://github.com/mhewedy/pulse/issues';

const read = (key) => { try { return localStorage.getItem(`dashboard.${key}`); } catch { return null; } };
const keep = (key, value) => { try { localStorage.setItem(`dashboard.${key}`, value); } catch {} };

let version = '';
const latest = NOTES[0].version;
let unread = false;

// The red dot shows after an update until What's new is opened.
function mark(on) {
  unread = on;
  $('help').classList.toggle('unread', on);
}

const FEATURES = [
  ['overview', 'Overview', 'Where the sprint stands'],
  ['board', 'Board', 'Move and assign cards'],
  ['release', 'Release', 'Will it make the date?'],
  ['project', 'Project', 'History of all sprints'],
  ['pending', 'Pending', 'Changes on their way'],
];

function panes(tab) {
  const tour = () => {
    $('about').close();
    openTour();
  };
  if (tab === 'news') {
    return NOTES.map((note) => el('section', { className: 'release-note-block' },
      el('h3', {}, `Version ${note.version}`), el('ul', {}, ...note.changes.map((c) => el('li', {}, c)))));
  }
  if (tab === 'keys') return [el('dl', {}, ...shortcuts.flatMap(([keys, does]) => [el('dt', {}, el('kbd', {}, keys)), el('dd', {}, does)]))];
  return [
    el('p', {}, 'A live view of your Jira sprint and project. It reads from Jira, and only changes it when you confirm.'),
    el('div', { className: 'about-tour' }, icon('play', 28),
      el('div', {}, el('b', {}, 'New here?'), el('span', { className: 'muted' }, 'A guided tour of every view.')),
      el('button', { type: 'button', className: 'plain primary', onclick: tour }, 'Take the tour')),
    el('div', { className: 'about-tiles' }, ...FEATURES.map(([name, title, text]) => el('button', {
      type: 'button', className: name,
      onclick: () => {
        $('about').close();
        document.querySelector(`.views button[data-view="${name}"]`).click();
      },
    }, icon(name, 20), el('b', {}, title), el('span', { className: 'muted' }, text)))),
  ];
}

function show(tab) {
  if (tab === 'news') {
    keep('news', latest);
    mark(false);
  }
  for (const button of document.querySelectorAll('#about-tabs button')) button.ariaSelected = String(button.dataset.tab === tab);
  $('about-pane').replaceChildren(...panes(tab));
}

function about(tab = 'about') {
  $('about-version').textContent = version ? `Version ${version}` : '';
  show(tab);
  if (!$('about').open) $('about').showModal();
}

function menu() {
  const item = (name, label, run, extra = '') => el('button', {
    type: 'button',
    onclick: () => {
      $('help-menu').hidePopover();
      run();
    },
  }, icon(name), el('span', {}, label), extra);
  $('help-menu').replaceChildren(
    item('play', 'Take the tour', openTour),
    item('info', 'About Pulse', () => about()),
    item('news', 'What’s new', () => about('news'), unread ? el('em', {}, 'New') : ''),
    item('keys', 'Keyboard shortcuts', () => about('keys'), el('kbd', {}, '?')),
    el('a', { href: ISSUES, target: '_blank', rel: 'noopener noreferrer' }, icon('bug'), el('span', {}, 'Report a problem')),
    ...(version ? [el('small', { className: 'muted' }, `Version ${version}`)] : []));
}

// Once, on the first visit: a small offer in the corner.
function offer() {
  if (read('offered') || $('content').hidden || document.querySelector('dialog[open]')) return false;
  keep('offered', '1');
  const card = el('div', { id: 'tour-offer', role: 'status' },
    el('div', {}, el('b', {}, 'New to Pulse?'), el('span', { className: 'muted' }, 'Take a short tour of what it does.')),
    el('button', { type: 'button', className: 'plain', onclick: () => card.remove() }, 'Not now'),
    el('button', { type: 'button', className: 'plain primary', onclick: () => { card.remove(); openTour(); } }, 'Take the tour'));
  document.body.append(card);
  return true;
}

export function initHelp() {
  const button = $('help');
  button.append(icon('help', 20));
  $('help-menu').addEventListener('beforetoggle', (event) => {
    if (event.newState !== 'open') return;
    menu();
    const at = button.getBoundingClientRect();
    $('help-menu').style.top = `${at.bottom + 6}px`;
    $('help-menu').style.right = `${Math.max(8, document.documentElement.clientWidth - at.right)}px`;
  });
  for (const tab of document.querySelectorAll('#about-tabs button')) tab.onclick = () => show(tab.dataset.tab);

  // Someone new has nothing to catch up on.
  if (!read('news') && !read('view') && !read('project')) keep('news', latest);
  mark(read('news') !== latest);
  get('/api/version').then((answer) => { version = answer.app ?? ''; }).catch(() => {});

  if (!read('offered')) {
    // Waits for the page to have something to show.
    const watch = new MutationObserver(() => { if (offer()) watch.disconnect(); });
    watch.observe($('content'), { attributeFilter: ['hidden'] });
  }
}
