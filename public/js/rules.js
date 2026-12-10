// The workflow: status order, stages, phases and who should hold what.
import { tags } from './state.js';

export const ORDER = ['Open', 'In Progress', 'Development', 'Code Review', 'Testing', 'Deployment', 'Awaiting Release', 'Done'];
export const STAGES = [
  { name: 'Open', statuses: ['Open'] },
  { name: 'Development', statuses: ['In Progress', 'Development'] },
  { name: 'Code review', statuses: ['Code Review'] },
  { name: 'Testing & deployment', statuses: ['Testing', 'Deployment'] },
  { name: 'Awaiting release', statuses: ['Awaiting Release'] },
  { name: 'Done', statuses: ['Done'] },
];

// Statuses in which someone with this role should not be holding an issue.
export const FORBIDDEN = {
  DEV: ['Testing', 'Deployment', 'Awaiting Release', 'Done'],
  QA: ['Open', 'In Progress', 'Development', 'Code Review'],
};

// Flagged: nobody has it, or its holder's role should not have it in this status.
export const breaksRule = (issue) => !issue.assigneeId || (FORBIDDEN[tags[issue.assigneeId]?.role]?.includes(issue.status) ?? false);

export const stageOf = (issue) => {
  const known = STAGES.findIndex((s) => s.statuses.includes(issue.status));
  if (known >= 0) return known;
  return issue.category === 'done' ? 5 : issue.category === 'new' ? 0 : 1;
};

// Dev: Open to Code Review. QA: Deployment and Testing. Done: Awaiting Release and Done.
export const phaseOf = (issue) => (stageOf(issue) <= 2 ? 'dev' : stageOf(issue) === 3 ? 'qa' : 'done');

// Still with Dev although every sub-task under it is done.
export const behindSubtasks = (issue) => phaseOf(issue) === 'dev' && issue.subtasks?.length > 0
  && issue.subtasks.every((s) => phaseOf(s) === 'done');

// Everything that gets a ⚠.
export const flagged = (issue) => breaksRule(issue) || behindSubtasks(issue);

export const GROUPS = [
  { name: 'Stories & tasks', has: (i) => i.type !== 'Bug' },
  { name: 'Bugs', has: (i) => i.type === 'Bug' },
];
