// What's new, newest first. Add an entry with each release.
export const NOTES = [
  { version: '0.1.47', changes: ['Release: saving a Change\'s fields works; a failed save shows in red.'] },
  { version: '0.1.46', changes: ['Release: edit all of a Change\'s fields; Service is read-only.', 'Release: a closed sprint shows its own releases, the other open ones behind a link.'] },
  { version: '0.1.45', changes: ['Release: an unreleased version shows its steps (tasks, Change closed, released), so a green bar no longer looks shipped.'] },
  { version: '0.1.44', changes: ['Release: no wiki address to fill in; the MRF link works by itself.'] },
  { version: '0.1.43', changes: ['Release: the MRF link is there with no setup, for a wiki beside Jira.'] },
  { version: '0.1.42', changes: ['Release: + Add tasks, to pick what goes into a release.'] },
  { version: '0.1.41', changes: ['Release: an MRF wiki link for each release, its description shown and editable, and a tidier header.'] },
  { version: '0.1.40', changes: ['A ? button with a guided tour, an About box, what’s new and the keyboard shortcuts.'] },
  { version: '0.1.39', changes: ['Closing the window says that Pulse is still running in the tray. This one needs the app downloaded again.'] },
  { version: '0.1.38', changes: ['Release: each list has its Jira search, to open or copy.'] },
  { version: '0.1.37', changes: ['Enter presses a box’s main button, and single keys drive the board.'] },
  { version: '0.1.36', changes: ['Test cases are no longer flagged for the role of whoever holds them.'] },
  { version: '0.1.35', changes: ['Change moves start filled with what the Change already holds.'] },
];
