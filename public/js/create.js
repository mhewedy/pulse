// A new issue from a cell of the board: double-click its empty space, or use the "+". Nothing is
// sent to Jira until "Create" is pressed, and then by way of Pending.
import { $, el, shortName } from './dom.js';
import { queue, creating } from './pending.js';
import { CREATE_IN, NEW_TYPE } from './rules.js';
import { issues, render } from './state.js';

// The one open form: { at, where, node, busy }. The board is redrawn every minute, so the same
// node is put back each time, keeping what was typed.
let draft = null;

// Browser storage can be blocked; the form then starts on the usual type every time.
const lastType = () => { try { return localStorage.getItem('dashboard.type') || NEW_TYPE; } catch { return NEW_TYPE; } };
const keepType = (type) => { try { localStorage.setItem('dashboard.type', type); } catch {} };

const where = () => `${$('project').value}/${$('sprint').value}`;

function close() {
  draft = null;
  render();
}

function form(cell, made) {
  const title = el('input', { type: 'text', placeholder: 'Title', ariaLabel: 'Title', maxLength: 255, dir: 'auto', autocomplete: 'off' });
  // The usual type, the last one picked, and those the sprint already holds. Sub-tasks need a parent.
  const types = [...new Set([NEW_TYPE, lastType(), ...issues.filter((i) => !i.subtask).map((i) => i.type)])];
  const type = el('select', { ariaLabel: 'Type' }, ...types.map((t) => el('option', { value: t, selected: t === lastType() }, t)));
  const whom = cell.id ? shortName(cell.who) : 'Unassigned';
  const said = el('p', { role: 'status' }, '');
  const go = el('button', { type: 'submit' }, 'Create');
  const cancel = el('button', { type: 'button', onclick: close }, 'Cancel');
  const node = el('form', { className: 'new', noValidate: true },
    title, type, el('p', {}, `${whom} · ${cell.status}`), said, el('div', {}, go, cancel));
  const say = (text, bad) => {
    said.textContent = text;
    said.className = bad ? 'bad' : '';
  };
  const mine = { at: cell.at, where: where(), node, title, busy: false };

  node.onkeydown = (event) => { if (event.key === 'Escape' && !mine.busy) close(); };
  node.onsubmit = async (event) => {
    event.preventDefault();
    if (mine.busy) return;
    const summary = title.value.trim();
    if (!summary) return say('Enter a title.', true);
    mine.busy = true;
    for (const control of [title, type, go, cancel]) control.disabled = true;
    keepType(type.value);
    const [project, sprint] = mine.where.split('/');
    try {
      made();
      await queue([{ create: { kind: 'task', project, sprint, type: type.value, title: summary, assignee: cell.id, status: cell.status } }]);
      if (draft === mine) draft = null;
      render();
    } catch (e) {
      mine.busy = false;
      for (const control of [title, type, go, cancel]) control.disabled = false;
      say(e.message, true);
    }
  };
  return mine;
}

// Puts the "+" or the open form in one cell of the board.
export function addNew(box, stack, cell, made) {
  if (!CREATE_IN.includes(cell.status)) return;
  if (draft && draft.where !== where()) draft = null;
  // Those on their way to Jira, in the cell they were asked in.
  for (const item of creating('task')) {
    const { project, sprint, status, assignee } = item.create;
    if (`${project}/${sprint}` !== where() || status !== cell.status || (cell.who && assignee !== cell.id)) continue;
    stack.append(el('div', { className: `new ghost${item.state === 'failed' ? ' bad' : ''}` },
      el('p', { dir: 'auto' }, item.summary), el('p', {}, item.state === 'failed' ? 'Not created. See Pending.' : 'Creating…')));
  }

  if (draft?.at === cell.at) {
    const focused = draft.node.contains(document.activeElement) ? document.activeElement : null;
    stack.append(draft.node);
    // Moving the form takes the focus off it; it is given back once the board is in place.
    if (focused) queueMicrotask(() => focused.focus({ preventScroll: true }));
    return;
  }
  const open = () => {
    if (draft?.busy) return;
    draft = form(cell, made);
    const { title } = draft;
    getSelection().removeAllRanges(); // the double-click selects whatever is near
    render();
    title.focus({ preventScroll: true });
  };
  box.ondblclick = (event) => { if (event.target === box || event.target === stack) open(); };
  stack.append(el('button', {
    type: 'button', className: 'add', title: 'New issue (or double-click here)',
    ariaLabel: `New issue in ${cell.status}${cell.who ? ` for ${shortName(cell.who)}` : ''}`, onclick: open,
  }, '+'));
}
