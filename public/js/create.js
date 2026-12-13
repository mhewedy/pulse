// A new issue from a cell of the board: double-click its empty space, or use the "+". Nothing is
// sent to Jira until "Create" is pressed.
import { $, el, shortName } from './dom.js';
import { post } from './api.js';
import { CREATE_IN, NEW_TYPE } from './rules.js';
import { issues, setIssues, render } from './state.js';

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
    say('Creating…');
    keepType(type.value);
    const [project, sprint] = mine.where.split('/');
    try {
      const issue = await post(`/api/project/${project}/sprint/${sprint}/issue`,
        { type: type.value, summary, assignee: cell.id, status: cell.status });
      // Shown at once; the next refresh replaces it with Jira's own copy.
      if (issue.inSprint && issue.status && where() === mine.where && !issues.some((i) => i.key === issue.key)) {
        setIssues([...issues, {
          key: issue.key, url: issue.url, summary, type: type.value, subtask: false, parent: null, priority: '',
          status: issue.status, assignee: cell.id ? cell.who : 'Unassigned', assigneeId: cell.id, assigneeKey: null,
          updated: new Date().toISOString(), subtasks: [],
        }]);
        made();
      }
      mine.busy = false;
      if (!issue.problem) {
        if (draft === mine) draft = null;
      } else {
        say(`${issue.key} was created. ${issue.problem}`, true);
        go.hidden = true;
        cancel.textContent = 'Close';
        cancel.disabled = false;
      }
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
