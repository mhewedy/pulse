// The "i" beside each title: how that card or table is calculated.
import { $, el } from './dom.js';
import { STUCK_AFTER } from './rules.js';

const DEV = 'Open to Code Review';
const QA = 'Deployment and Testing';
const DONE = 'Awaiting Release and Done';

// One line a point. Keep these in step with the code that does the counting.
const ABOUT = {
  summary: [
    `Dev ring: issues that have left development (now in ${QA}, or ${DONE}), out of all issues in the sprint.`,
    `QA ring: issues in ${DONE}, out of all issues.`,
    `Beside them: done (${DONE}), with QA (${QA}) and with Dev (${DEV}).`,
    'Only the chosen project’s issues are counted, by their status now.',
  ],
  progress: [
    'Tasks are every type except Bug.',
    `Each bar splits its issues into Dev (${DEV}), Waiting on QA (${QA}) and Done (${DONE}).`,
    '“% done” is the Done part out of the whole bar.',
  ],
  types: [
    'Issues in the sprint counted by their Jira type.',
    'The longest bar is the most common type; the others are drawn to its scale.',
  ],
  features: [
    'Bugs only. A bug goes to the feature whose words appear first in its title, as whole words. Longer words win a tie. No match means Other.',
    `Open is any bug not yet in ${DONE}. High is an open bug with priority Blocker, Critical, Highest or High.`,
    'Press Edit to change the features and their words.',
  ],
  stages: [
    'Every issue counted once, by its status now.',
    'Development is In Progress and Development together. Deployment & testing is both of those.',
    'Percentages are out of all issues, rounded.',
    'Days: for every issue that has been in a stage, all its visits are added up, then averaged, in working days. A visit still going on counts up to now. Deployment & testing shows Deployment, then Testing.',
    'Hover a figure for how many are there now and their middle wait. Fridays and Saturdays are not counted. A day is 24 hours, not office hours.',
  ],
  trend: [
    'One point for the end of each working day (Sunday to Thursday), from Jira’s change history. Today is as of now. At most the last 60 working days.',
    'All issues: the sprint’s issues that existed that day, counted from when they were created, not when they joined the sprint.',
    `Dev handed over: those that had left development by then. QA passed: those in ${DONE} by then.`,
    '“With QA” is handed over minus passed, compared with 5 working days earlier.',
  ],
  burndown: [
    `Issues not yet in ${DONE}, at the end of each working day of the sprint (Sunday to Thursday). Today is as of now.`,
    `The straight line runs from what was left when the sprint started to nothing on its last day.`,
    `Above the line you are behind; below it you are ahead. Issues added after the start raise Left but not the straight line.`,
  ],
  cycle: [
    `One dot for each issue of this sprint that has finished, meaning it is in ${DONE}.`,
    `Height is the working days from first leaving Open until it reached a done status and stayed there. Fridays and Saturdays are not counted.`,
    `The solid line is the middle one; the dashed line is the time 85% of the issues stayed within. Slower ones are red.`,
    `Issues that never left Open in Jira\u2019s history are left out. Click a dot to open the issue.`,
  ],
  release: [
    'Each fix version has a card with its issues from every sprint; released ones are hidden until asked for, and show only this sprint. The sprint release also counts every issue with no version yet.',
    'The likely date is what is left, divided by the issues the sprint finished per working day over the last 5, in working days from today.',
    'Done means Awaiting Release or Done. Every issue counts the same, whatever its size. Test cases and other sprints are not counted.',
  ],
  forecast: [
    `The solid line is what is left (issues not yet in ${DONE}), as in the burndown.`,
    `The dashed line carries on from today at the pace of the last 5 working days: how many issues reached ${DONE} per working day.`,
    `Where it reaches nothing is the forecast finish. The grey bar is the last day of the sprint.`,
    `New issues added later push the finish back; a quiet few days slow the pace. Fridays and Saturdays are not counted.`,
  ],
  workload: [
    `Every issue of this sprint by who holds it now: Dev (Open to Code Review), QA (Deployment and Testing) and Done (${DONE}).`,
    `Open is Dev and QA together. Bars share one scale, so a longer bar is more issues.`,
    `Issues nobody holds come first. People you hid on the Board are left out.`,
  ],
  stuck: [
    `Issues not yet in ${DONE} that have kept the same status for more than ${STUCK_AFTER} working days.`,
    `Longest first. The number is red from ${STUCK_AFTER * 2} days. Fridays and Saturdays are not counted.`,
  ],
  back: [
    `Unfinished issues that are with Dev now (a status from ${DEV}, or a DEV person assigned) and have come back at least once.`,
    `status: times it moved from ${QA} or later back to ${DEV}.`,
    'team: times it went from a QA person back to a DEV person, after a developer had already had it.',
    'DEV and QA are the roles you tagged.',
  ],
  assigned: [
    'The tasks (every type except Bug) and bugs in this sprint that a DEV person has ever been the assignee of, from Jira’s history. It need not be theirs now.',
    'An issue two developers had counts for both, so the columns can add up to more than the bottom row, which counts it once.',
    'Assignments made before the sprint count too. QA and untagged people are not counted.',
    'How long they held it, and whether they worked on it, is not looked at.',
  ],
  activity: [
    'All of the project’s issues are counted, whether or not they were ever in a sprint.',
    'Changes: everything done to the project’s issues in Jira (created, edited, moved, assigned, commented history).',
    'The shades split the days that had any activity into four equal groups; hover a day for its number.',
  ],
  flow: [
    'Created: issues opened in the period.',
    'Finished: issues now in Awaiting Release or Done, counted when they first got there.',
  ],
  growth: [
    'The whole height is every issue that existed by then.',
    'Finished: those of them that had passed testing. Still open: the rest.',
  ],
  people: [
    'How many different people changed at least one issue in the period. Nobody is named.',
  ],
  kinds: [
    'Issues opened in the period, split into bugs and everything else.',
  ],
  sprints: [
    'Every sprint on the project’s boards, with this project’s issues that have been in it.',
    'An issue carried over counts in each sprint it was in; Finished is its status now.',
  ],
  matrix: [
    'A status number is the issues in that status assigned to that person now. Total is all of theirs.',
    'The bar under a name splits their current issues into Dev, QA and Done.',
    '⚠ means nobody has it, a DEV or QA person holds a status that is not theirs, or it is still in development although all its sub-tasks are done.',
    'Hidden people have no row, but their issues stay in the totals.',
  ],
};

export function infoButton(about) {
  const button = el('button', { type: 'button', className: 'info', title: 'How this is calculated', ariaLabel: 'How this is calculated', ariaExpanded: 'false' }, 'i');
  button.dataset.about = about;
  return button;
}

let opener = null; // the button whose explanation is open

function close() {
  opener?.setAttribute('aria-expanded', 'false');
  opener = null;
  $('info').hidden = true;
}

function open(button) {
  const box = $('info');
  box.replaceChildren(el('ul', {}, ...ABOUT[button.dataset.about].map((line) => el('li', {}, line))));
  box.hidden = false;
  // Under the button, or above it where there is no room below; never off the side.
  const at = button.getBoundingClientRect();
  const below = at.bottom + 6;
  const fits = below + box.offsetHeight <= window.innerHeight;
  box.style.top = `${fits ? below : Math.max(8, at.top - 6 - box.offsetHeight)}px`;
  box.style.left = `${Math.max(8, Math.min(at.left, document.documentElement.clientWidth - box.offsetWidth - 8))}px`;
  button.setAttribute('aria-expanded', 'true');
  opener = button;
}

// Titles written in the page ask for their button with data-info.
export function initInfo() {
  for (const spot of document.querySelectorAll('[data-info]')) spot.append(infoButton(spot.dataset.info));
  document.addEventListener('click', (event) => {
    if ($('info').contains(event.target)) return;
    const button = event.target.closest('.info');
    const same = button && button === opener;
    close();
    if (button && !same) open(button);
  });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') close(); });
  window.addEventListener('scroll', close, { passive: true });
  window.addEventListener('resize', close);
}
