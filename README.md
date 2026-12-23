<p align="center"><img src="electron/icon.png" width="96" alt="Pulse icon"></p>

<h1 align="center">Pulse</h1>

<p align="center"><img src="docs/banner.png" alt="Pulse: your Jira sprint, live in one window"></p>

https://github.com/user-attachments/assets/a4fe7295-97cb-404a-8e17-946cd8bb81dc

Live view of a Jira sprint: tasks per assignee and status. It reads from Jira, and changes something there only when you press a button: creating an issue, reassigning, or moving a status or sprint.

## What it does

![What Pulse does](docs/features.png)

## Screenshots

All names and issues shown are made up.

### Overview

![Overview](docs/overview.png)

### Board: grouped by person

![Board: grouped by person](docs/board-grouped.png)

### Board: counts

![Board: counts](docs/board-counts.png)

### Project

![Project](docs/project.png)

## Desktop app

Pulse also runs as a desktop app: the same pages in a window of their own, with a tray icon. The header is the title bar too, so drag the window by any empty part of it. Closing the window leaves it in the tray, and the first time it does a note says so (right-click the icon for **Start at login** and **Quit**). The **?** button has a guided tour, what's new and the keyboard shortcuts. Zoom with **Ctrl +**, **Ctrl -** or **Ctrl** and the mouse wheel; **Ctrl 0** resets it (**Cmd** on a Mac). It uses port 8788, so it can run beside the steps below, and it keeps its data in the same place.

Download the build for your system from the [Releases](../../releases) page, or build it yourself:

```
npm install
npm run pack
```

The app is written to `dist/`. `npm run app` runs it without packaging. The builds are not signed, so Windows and macOS warn about an unknown developer the first time: choose **More info > Run anyway**, or on a Mac right-click the app and choose **Open**.

### Updates

The installed app looks for a new release when it starts and every four hours, or when you choose **Check for updates** from the tray icon. It downloads only Pulse's own code (`server/` and `public/`), checks it against the release's checksum and switches to it without restarting. The copy is kept in the app's data folder (`%APPDATA%\Pulse\updates` on Windows), and the program folder is left alone. If a new version does not load, the one you have keeps running. A change to `electron/` or to Electron itself still needs the whole app downloaded again.

An update is code that runs on your computer, so whoever can publish a release on this repository can run code on it. Running from the source (`npm run app`) never updates itself.

### Releases

Pushing a tag that starts with `v` builds the app for Windows, macOS (Intel and Apple silicon) and Linux on GitHub, and publishes them as a release. Windows, Linux and the in-app update are published first; the Mac builds are added to the release when they are ready:

```
git tag v0.1.0
git push origin v0.1.0
```

**Run workflow** on the Actions page builds them without publishing, to try a build first.

## Run in the browser

Needs Node 22.13 or newer, and no packages.


1. From this folder, start the server:

```powershell
npm start
```

2. Open http://localhost:8787.
3. On first run, enter your Jira address and a personal access token. They are checked with Jira before being saved. The gear button at the top changes them later.

Everything the dashboard stores is in one SQLite database outside this folder, `%LOCALAPPDATA%\pulse\dashboard.db` (`~/.config/pulse/` elsewhere). The token in it is encrypted (AES-256-GCM) with a key file beside it, so a copied database alone is useless. Anything running as you can still read both. To listen on another port, set the `PORT` environment variable.

To try changes without touching a real Jira, run `node scripts/fake-jira.mjs` and open http://localhost:8797. It starts a made-up Jira and a Pulse connected to it, with its data in a temporary folder.

## Always on (Windows, no admin needed)

A scheduled task named **Sprint Dashboard** runs `keep-running.mjs` when you log in. It starts the server again if it stops or when `server.mjs` or anything in `server/` changes, and writes to `server.log`. You don't need `npm start` while it is on.

Run these from this folder:

| Command | What it does |
|---|---|
| `npm run service:install` | Sets up the task and starts it, for example on a new machine or after moving the folder |
| `npm run service:stop` | Stops it until the next 5-minute check or login |
| `npm run service:start` | Starts it again |
| `npm run service:remove` | Stops it and removes the task for good |

## Layout

| Where | What |
|---|---|
| `server.mjs` | Starts the server |
| `server/` | `routes` picks the handler; `jira` and `loaders` read Jira; `writes` changes things; `db` is SQLite; `settings` holds the Jira connection; `files` serves the page |
| `electron/` | The desktop app: its window, tray icon and icons |
| `scripts/pack.mjs` | Packages the desktop app |
| `scripts/bundle.mjs` | Makes the small update download for a release |
| `public/js/` | `main` loads data; `overview`, `activity`, `matrix`, `detail` draw; `suggest`, `person` are the popups; `setup` is the connection screen; `rules` holds the workflow |
| `public/css/` | Styles per area; `look.css` loads last and refines the others |

## Notes

- The server listens on your machine only.
- The top bar switches between **Overview** (how the sprint is doing), **Board** (each issue) and **Project**. Board has two ways of showing the sprint, switched at its top: **Cards**, and **Counts** (who has what: the assignee table). The Board tab shows how many issues are flagged in that table.
- **Project** shows the whole project over time in charts: a calendar of daily activity, issues created and finished, growth, bugs and tasks, and how many people were active, a table of sprints, and when it started, its busiest period and whether it is still active. By week, or by month once the project is over a year old. Nobody is named. Jira’s history is read at most every 6 hours; an older copy shows at once while it is read again.
- The table lists everyone in the project's Contributor or Developers role, including those with nothing in the sprint.
- The **Tasks** and **Bugs** columns count what each DEV person has had in the sprint, even if someone else has it now; tasks are anything but bugs. Click a number to list them.
- The **i** beside each title says how that card or table is calculated. The wording is in `public/js/info.js`.
- Press **Hide** beside a name to remove a member from the table; **Hidden (n)** above the table brings them back. Hiding applies to the current project only. Totals and suggestions still include them.
- Click a name to give the person a role (DEV or QA) and a note. These are saved in the database; nothing is written to Jira.
- Role rules flag issues with the wrong person: DEV should not hold Deployment, Testing, Awaiting Release or Done; QA should not hold Open, In Progress, Development or Code Review. Change them in `FORBIDDEN` in `public/js/rules.js`. People without a role are not checked. Unassigned issues are always flagged, and the DEV people are offered for them. An issue still with Dev although all its sub-tasks are done is flagged too.
- Click a ⚠ to fix an issue by **Reassign** or **Move status**. Reassign suggests the last person with the right role to hold it, else whoever opened it, else who has the least. Move status is preselected when the holder got the issue after its status last changed, or when its sub-tasks are done, and lists only the moves Jira allows. A move that needs more details opens in Jira instead. Nothing changes until you press **Save**, which saves the ticked issues to Jira under your name and closes the popup.
- Reassigns, status moves and moves to another sprint do not make you wait. They are saved in the database and sent to Jira one at a time in the background, so closing or reloading Pulse loses none. The **Pending** tab lists those still unsaved, with their count beside it: cancel one still waiting, and **Try again** or **Remove** one that failed; it stays until you do. Below them, folded, is the **History** of what was saved through Pulse in the last 30 days, which **Clear history** empties. One left unsent for over an hour is not sent until you try it again.
- Drag a number in the table to another status to move those issues, to another person to reassign them, or both. A box lists the issues; nothing changes until you press its button, and one drop handles up to 10. Only moves Jira allows are offered, and only people tagged DEV or QA can be assigned to. When a move requires a Resolution, the box asks you to pick one for the batch, and offers a fix version for issues that have none, starting with the one named "next". When Jira refuses a move for something missing, such as an estimate, **Try again** on the Pending tab opens the box with an input for it; an estimate is saved on the issue before the move. Description, summary and assignee are never filled in this way.
- **Board**, beside **Overview** in the top bar, shows every issue as a card under its status, longest waiting first, with its working days there. Search, or press **Filter** to narrow by person or type; it turns blue with a count while one is on. The board is grouped by person unless you untick that there, and each cell shows two cards until you press **more**; click a person's name to fold their row away. Drag a card to another status (or, when grouped, to another person), or click it to choose both; the same box then asks you to confirm. All statuses have the same width, up to a limit. The project, sprint, view and board filters are kept in the address, so a reload or bookmark returns to them; **Reset filters** clears the board's, folded rows included.
- To add an issue from the board, double-click the empty space in a cell, or press the **+** that shows when you point at it. Give it a title and press **Create**: it is made in Jira under your name, assigned to the row’s person, put in the sprint and moved to the column’s status. This works under **Open**, **In Progress** and **Done**; when Jira does not allow the move, the form says where the issue is instead. The type starts on **Technical-Task** and then on the last one you picked; change `NEW_TYPE` and `CREATE_IN` in `public/js/rules.js`.
- On the board, tick cards (or **Select all**) to send them to another sprint or the backlog; a box lists them and nothing changes until you press its button. Sub-tasks follow their parent, so they cannot be ticked.
- The open page reloads itself when you edit it. With `--watch`, edits to the server restart it too.
- One bar each for tasks (anything but bugs) and for bugs shows Dev (Open to Code Review), waiting on QA (Deployment, Testing) and Done (Awaiting Release, Done). Click a part to list its issues.
- **Bugs by feature** groups bugs by the feature each title names first, split into open and done, with open high-priority ones counted. Press **Edit** to set each project's features, one a line as `Name: word, word`; they are saved in the database. Click a feature to list its bugs.
- **Trend** plots, for each working day, how many issues existed, how many Dev had handed to QA and how many QA had passed. Its header says how many are with QA and how that changed over the last 5 working days. Hover a day for its numbers. It counts the sprint's current issues from the day each was created.
- **Where the work is** shows under each count the average working days issues have spent in that stage, return visits included; hover it for how many are there now and their middle wait so far. Change the stages in `TIMED` in `public/js/rules.js`.
- **Needs attention** lists unfinished issues that have kept their status for more than 5 working days. The week is Sunday to Thursday; change `WEEKEND` and `STUCK_AFTER` in `public/js/rules.js`. Change history is cached for 5 minutes.
- **Back with development** lists unfinished issues that came back from QA and are now in a Dev status or assigned to a developer. **status** counts moves from a QA status back to a Dev status; **team** counts hand-backs from a QA person to a developer who, or whose team mate, had passed it on before. Team counts need your DEV and QA tags.
- Sprint data is cached for 60 seconds because Jira limits requests to about 6 a minute.
- Jira's answers are saved in the database too, so a restart does not start from nothing; those not read for 7 days are dropped.
- No project is selected on first visit. The browser remembers your last project, and the last sprint you picked in each project.
- Until you pick a sprint, it defaults to the one with "Current" in its name, otherwise the active one.
- The database is not synced with this folder, so back it up yourself if your roles and notes matter. Earlier versions kept `people.db` here: it is copied into the database on first start and can then be deleted.

## For AI agents: try changes on the fake Jira

Never try a change against a real Jira: reassigning, moving and creating write to it. Use the made-up one instead.

```sh
node scripts/fake-jira.mjs
```

- It runs until stopped, so start it in the background, and stop only the process you started.
- Pulse is at http://localhost:8797, already connected to the fake Jira at http://127.0.0.1:8798. No token or setup is needed, and your own data is not touched.
- If those ports are taken, set `PORT` and `FAKE_PORT`. Set `KEEP=1` to keep the data from the last run, such as to check what survives a restart.
- It holds project `ORB`, one sprint, Alex Rivera (`arivera`) and Sam Lee (`slee`), and issues `ORB-1` to `ORB-3`. To reassign to someone, first give them a role: click their name under Board, Counts.
- Some things fail on purpose: the first reassign hits the rate limit and waits 20 seconds, `ORB-3` cannot be reassigned, its move to Done asks for a reason, and a new issue with "refuse" in its title is turned down.
- Each write it receives is printed as a `WRITE` line.
- It answers only the calls these need. If Pulse starts calling another, add it to `scripts/fake-jira.mjs`.

## Licence

[MIT](LICENSE)
