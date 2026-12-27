// The keyboard: Enter presses a box's main button, and single keys drive the board.
import { $, el } from './dom.js';

const typing = (node) => node.isContentEditable || node.matches('textarea, select, input:not([type="checkbox"], [type="radio"])');

// Enter in a box. What has a use of its own for the key keeps it: a button, a link, the list of
// names while it is open, the form of a box that is one, and the feature names to summarize by.
function enter(event, dialog) {
  const at = event.target;
  if (event.defaultPrevented || event.isComposing || event.shiftKey || event.altKey) return;
  if (at.closest('button, a, summary, #change-features') || (at.matches('input') && at.form)) return;
  // In text of several lines Enter starts a line, so it takes Ctrl (⌘) with it.
  if (at.matches('textarea') && !(event.ctrlKey || event.metaKey)) return;
  event.preventDefault();
  const main = dialog.querySelector('button.primary');
  if (main && !main.disabled && main.checkVisibility()) main.click();
}

// A key held down must not go on to confirm the box that opens next.
document.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && event.repeat && event.target.closest('dialog')) {
    event.preventDefault();
    event.stopPropagation();
  }
}, true);

const cards = () => [...document.querySelectorAll('#board .task')];
const current = () => document.activeElement?.closest('#board .task');
const onBoard = () => $('board').checkVisibility();
const view = (name) => document.querySelector(`.views button[data-view="${name}"]`);

// The card last stood on, so the keys carry on from it after the board is redrawn or a box closes.
let last = null;
document.addEventListener('focusin', (event) => {
  const card = event.target.closest?.('#board .task');
  if (card) last = card.dataset.key;
});
const lastCard = () => cards().find((c) => c.dataset.key === last);

// The nearest card in a direction, going by where the cards are on screen.
function neighbour(from, dx, dy) {
  const at = from.getBoundingClientRect();
  let best = null;
  let score = Infinity;
  for (const card of cards()) {
    const to = card.getBoundingClientRect();
    const right = to.left - at.left;
    const down = to.top - at.top;
    // Up and down stay in the column; left and right prefer the same height.
    const fits = dy ? Math.abs(right) < at.width / 2 && down * dy > 0 : right * dx > at.width / 2;
    if (!fits) continue;
    const far = dy ? Math.abs(down) : Math.abs(right) + Math.abs(down) * 3;
    if (far < score) [best, score] = [card, far];
  }
  return best;
}

const STEPS = { KeyH: [-1, 0], KeyL: [1, 0], KeyK: [0, -1], KeyJ: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function showCards() {
  view('board').click();
  document.querySelector('.as button[data-as="cards"]').click();
}

// What a key does. The key's position is read, so it works on an Arabic layout too.
function press(event) {
  const { code, shiftKey, key } = event;
  // The two signs are also taken as typed, for layouts that have them elsewhere.
  if (key === '?' || (code === 'Slash' && shiftKey)) return () => $('keys').showModal();
  if (shiftKey && key !== '/') return null;
  const tab = /^(?:Digit|Numpad)([1-5])$/.exec(code);
  if (tab) return () => [...document.querySelectorAll('.views button')][tab[1] - 1].click();
  if (code === 'KeyR') return () => $('refresh').checkVisibility() && $('refresh').click();
  if ($('content').hidden) return null;
  if (code === 'Slash' || key === '/') {
    return () => {
      showCards();
      $('board-search').focus();
      $('board-search').select();
    };
  }
  if (code === 'KeyN') {
    return () => {
      if (!onBoard()) showCards();
      // In the cell of the card stood on, where that status takes new issues.
      (current()?.parentElement.querySelector('.add') ?? document.querySelector('#board .add'))?.click();
    };
  }
  if (code === 'KeyW') return () => !$('team-warn').hidden && $('team-warn').click();
  if (!onBoard()) return null;
  const card = current();
  if (STEPS[code]) {
    // Arrows scroll the page until a card is stood on.
    if (!card && code.startsWith('Arrow')) return null;
    return () => {
      const next = card ? neighbour(card, ...STEPS[code]) : lastCard() ?? cards()[0];
      next?.focus();
      next?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };
  }
  if (!card) return null;
  if (code === 'KeyC') return () => card.querySelector('.copy').click();
  if (code === 'KeyO') return () => card.querySelector('a').click();
  if (code === 'KeyA' || code === 'KeyS') {
    return () => {
      card.click();
      (code === 'KeyS' ? $('card-status') : $('card').querySelector('.searchable input'))?.focus();
    };
  }
  return null;
}

document.addEventListener('keydown', (event) => {
  const dialog = document.querySelector('dialog[open]');
  if (dialog) {
    if (event.key === 'Enter' && dialog.contains(event.target)) enter(event, dialog);
    return;
  }
  // Ctrl+Tab goes on to the next tab, with Shift to the one before. A web browser keeps these keys
  // for its own tabs, so they arrive in the desktop app.
  if (event.key === 'Tab' && event.ctrlKey && !event.metaKey && !event.altKey) {
    const tabs = [...document.querySelectorAll('.views button')].filter((b) => b.checkVisibility());
    if (!tabs.length) return;
    event.preventDefault();
    const at = tabs.findIndex((b) => b.ariaPressed === 'true');
    tabs[(at + (event.shiftKey ? -1 : 1) + tabs.length) % tabs.length].click();
    return;
  }
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || typing(event.target)) return;
  const run = press(event);
  if (!run) return;
  // Or the letter would be typed into the box it opens.
  event.preventDefault();
  run();
});

// Out of the search and on to what it found.
$('board-search').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== 'ArrowDown') return;
  event.preventDefault();
  cards()[0]?.focus();
});

export const shortcuts = [
  ['j k h l, arrows', 'Move between cards'], ['Enter', 'Open the card'], ['a / s', 'Open it on Assignee / Status'],
  ['c / o', 'Copy the number / open in Jira'], ['/', 'Search'], ['1 – 5', 'Switch tabs'], ['n / r', 'New issue / refresh'],
  ['w', 'Cards that need action'], ['Ctrl+Tab / Ctrl+Shift+Tab', 'Next / previous tab (desktop app)'],
  ['Enter in a box', 'Its main button (Ctrl+Enter in long text)'], ['Esc', 'Close'], ['?', 'This list'],
];

export function initKeys() {
  for (const dialog of document.querySelectorAll('dialog')) {
    // The card may have been drawn again while the box was open.
    dialog.addEventListener('close', () => setTimeout(() => {
      if (!document.querySelector('dialog[open]') && document.activeElement === document.body && onBoard()) lastCard()?.focus({ preventScroll: true });
    }));
  }
  $('keys-list').replaceChildren(...shortcuts.flatMap(([keys, does]) => [el('dt', {}, el('kbd', {}, keys)), el('dd', {}, does)]));
}
