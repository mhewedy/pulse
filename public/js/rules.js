// The workflow: status order, stages, phases and who should hold what.
import { tags } from './state.js';

export const ORDER = ['Open', 'In Progress', 'Development', 'Code Review', 'Deployment', 'Testing', 'Awaiting Release', 'Done'];
// The columns a new issue can be asked for in, and the type the form offers first.
export const CREATE_IN = ['Open', 'In Progress', 'Done'];
export const NEW_TYPE = 'Technical-Task';
export const STAGES = [
  { name: 'Open', statuses: ['Open'] },
  { name: 'Development', statuses: ['In Progress', 'Development'] },
  { name: 'Code review', statuses: ['Code Review'] },
  { name: 'Deployment & testing', statuses: ['Deployment', 'Testing'] },
  { name: 'Awaiting release', statuses: ['Awaiting Release'] },
  { name: 'Done', statuses: ['Done'] },
];

// Statuses in which someone with this role should not be holding an issue.
export const FORBIDDEN = {
  DEV: ['Deployment', 'Testing', 'Awaiting Release', 'Done'],
  QA: ['Open', 'In Progress', 'Development', 'Code Review'],
};

// A test case is QA's own work in any status, so who holds it follows no rule.
export const misplaced = (issue, role, status) => issue.type !== 'Test Case' && Boolean(FORBIDDEN[role]?.includes(status));

// Flagged: nobody has it, or its holder's role should not have it in this status.
export const breaksRule = (issue) => !issue.assigneeId || misplaced(issue, tags[issue.assigneeId]?.role, issue.status);

export const stageOf = (issue) => {
  const known = STAGES.findIndex((s) => s.statuses.includes(issue.status));
  if (known >= 0) return known;
  return issue.category === 'done' ? 5 : issue.category === 'new' ? 0 : 1;
};

// Dev: Open to Code Review. QA: Deployment and Testing. Done: Awaiting Release and Done.
export const phaseOf = (issue) => (stageOf(issue) <= 2 ? 'dev' : stageOf(issue) === 3 ? 'qa' : 'done');

// How often an issue came back from QA to Dev: by status, and by the team of whoever had it.
export function bounces({ moves, handoffs }) {
  const status = moves.filter(([from, to]) => phaseOf({ status: from }) !== 'dev' && phaseOf({ status: to }) === 'dev').length;
  let team = 0;
  let last = '';
  let hadDev = false;
  for (const id of handoffs.flat()) {
    const role = tags[id]?.role;
    if (role !== 'DEV' && role !== 'QA') continue;
    // QA passing a new issue to a developer is not "back": a developer must have had it before.
    if (role === 'DEV') {
      if (last === 'QA' && hadDev) team++;
      hadDev = true;
    }
    last = role;
  }
  return { status, team };
}

// The working week is Sunday to Thursday (0 is Sunday).
export const WEEKEND = [5, 6];
// Unfinished work that has kept its status for more working days than this needs attention.
export const STUCK_AFTER = 5;

// Whole working days that have passed since a moment.
export function workDaysSince(time) {
  let days = 0;
  for (const day = new Date(time); ;) {
    day.setDate(day.getDate() + 1);
    if (day > Date.now()) return days;
    if (!WEEKEND.includes(day.getDay())) days++;
  }
}

// The stages whose duration is measured.
export const TIMED = [
  { name: 'Open', statuses: ['Open'], tone: 'var(--s0)' },
  { name: 'Development', statuses: ['In Progress', 'Development'], tone: 'var(--s1)' },
  { name: 'Code review', statuses: ['Code Review'], tone: 'var(--s2)' },
  { name: 'Deployment', statuses: ['Deployment'], tone: 'var(--s3)' },
  { name: 'Testing', statuses: ['Testing'], tone: 'var(--s3)' },
];

// Working time between two moments, in days and parts of days.
export function workTime(from, to) {
  let days = 0;
  for (let at = from; at < to;) {
    const midnight = new Date(at).setHours(24, 0, 0, 0);
    const end = Math.min(midnight, to);
    if (!WEEKEND.includes(new Date(at).getDay())) days += (end - at) / 86_400_000;
    at = end;
  }
  return days;
}

// Still with Dev although every sub-task under it is done.
export const behindSubtasks = (issue) => phaseOf(issue) === 'dev' && issue.subtasks?.length > 0
  && issue.subtasks.every((s) => phaseOf(s) === 'done');

// Everything that gets a ⚠.
export const flagged = (issue) => breaksRule(issue) || behindSubtasks(issue);

export const GROUPS = [
  { name: 'Tasks', has: (i) => i.type !== 'Bug' },
  { name: 'Bugs', has: (i) => i.type === 'Bug' },
];
