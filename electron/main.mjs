// Pulse as a desktop app: the same server and page, in a window of its own, with a tray icon.
import { app, BrowserWindow, Menu, Notification, Tray, dialog, nativeImage, nativeTheme, net, shell } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { download, downloaded, reject } from './updates.mjs';

// A port of its own, so it can run beside `npm start` or the Windows task. It stays the same
// between runs, as the page remembers your project and sprint by its address.
process.env.PORT ||= '8788';

const ICON = fileURLToPath(new URL('./icon.png', import.meta.url));
const mac = process.platform === 'darwin';
// Closing the window leaves Pulse in the tray. Some Linux desktops show no tray, so there it quits.
const staysInTray = process.platform !== 'linux';
// Only an installed copy updates itself, so that running from the source never swaps the code under you.
// PULSE_UPDATES names another place to ask, to try an update before publishing it.
const updating = app.isPackaged || Boolean(process.env.PULSE_UPDATES);
const CHECK_EVERY = 4 * 3_600_000;

let window;
let tray;
let quitting = false;
let toldInTray = false;
// What the server runs: its request handler and version. An update replaces both while Pulse stays open.
let handle;
let running = app.getVersion();
let checking;

const updates = () => join(app.getPath('userData'), 'updates');

// The request handler from a folder holding server/ and public/. Each folder gives its own set of modules.
const load = async (root) => (await import(new URL('server/routes.mjs', root).href)).handle;
const loadVersion = (version) => load(pathToFileURL(join(updates(), version, '/')));

// At startup: the newest downloaded version, or the app's own if there is none or it does not load.
async function loadNewest() {
  const version = updating && downloaded(updates(), running);
  if (version) {
    try {
      handle = await loadVersion(version);
      running = version;
      return;
    } catch (e) {
      console.warn(`Version ${version} did not start: ${e.message}`);
      reject(updates(), version);
    }
  }
  handle = await load(new URL('../', import.meta.url));
}

async function update() {
  const version = await download(updates(), running, { fetch: net.fetch, feed: process.env.PULSE_UPDATES });
  if (!version) return;
  try {
    handle = await loadVersion(version);
  } catch (e) {
    reject(updates(), version);
    throw new Error(`Version ${version} did not start: ${e.message}`);
  }
  running = version;
  setTrayMenu();
  // The address keeps your project, sprint and view, so the page comes back where it was.
  window.webContents.reload();
  return version;
}

// Downloads and switches to a newer version if there is one, and returns it. One check at a time.
function checkForUpdates() {
  checking ??= update().finally(() => { checking = undefined; });
  return checking;
}

async function checkAndTell() {
  let message;
  try {
    const version = await checkForUpdates();
    message = version ? `Updated to version ${version}.` : `Pulse ${running} is the latest version.`;
  } catch (e) {
    message = `Could not update. ${e.message}`;
  }
  dialog.showMessageBox({ title: 'Pulse', message });
}

function updateByItself() {
  const quietly = () => checkForUpdates().catch((e) => console.warn(`Could not update: ${e.message}`));
  quietly();
  setInterval(quietly, CHECK_EVERY);
}

function show() {
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

// Links to Jira open in your browser; the window only ever shows Pulse.
const outside = (url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); };

// Ctrl (Cmd on a Mac) with +, - or 0, and Ctrl with the mouse wheel. The level is kept for next time.
function addZoom(contents) {
  const file = join(app.getPath('userData'), 'zoom.json');
  let level = 0;
  try { level = Number(JSON.parse(readFileSync(file, 'utf8'))) || 0; } catch {}
  const zoom = (to) => {
    level = Math.min(4, Math.max(-3, to));
    contents.setZoomLevel(level);
    try { writeFileSync(file, JSON.stringify(level)); } catch {}
  };
  contents.on('did-finish-load', () => contents.setZoomLevel(level));
  contents.on('zoom-changed', (event, direction) => zoom(level + (direction === 'in' ? 0.5 : -0.5)));
  contents.on('before-input-event', (event, input) => {
    // Not with Alt: AltGr arrives as Ctrl+Alt, and types characters.
    if (input.type !== 'keyDown' || input.alt || !(mac ? input.meta : input.control)) return;
    const to = { '+': level + 0.5, '=': level + 0.5, '-': level - 0.5, 0: 0 }[input.key];
    if (to === undefined) return;
    event.preventDefault();
    zoom(to);
  });
}

// The page's header is the title bar: only the system's window buttons are drawn over it, in its colours.
// 64px with the header's bottom line.
const BAR = 63;
const buttons = () => ({
  color: nativeTheme.shouldUseDarkColors ? '#171b23' : '#ffffff',
  symbolColor: nativeTheme.shouldUseDarkColors ? '#e9edf3' : '#1c2330',
  height: BAR,
});

function openWindow(address) {
  window = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600, title: 'Pulse', icon: ICON, show: false,
    titleBarStyle: 'hidden', titleBarOverlay: mac ? { height: BAR } : buttons(),
    ...(mac ? { trafficLightPosition: { x: 16, y: 24 } } : {}),
  });
  if (!mac) nativeTheme.on('updated', () => window.setTitleBarOverlay(buttons()));
  window.once('ready-to-show', show);
  addZoom(window.webContents);
  window.webContents.setWindowOpenHandler(({ url }) => {
    outside(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith(`${address}/`)) return;
    event.preventDefault();
    outside(url);
  });
  window.on('close', (event) => {
    if (quitting || !staysInTray) return;
    event.preventDefault();
    window.hide();
    tellInTray();
  });
  window.loadURL(`${address}/`);
}

// The first time the window is closed in each run, a note says Pulse is still running and where to find it.
// Windows shows it from the tray icon, as its own notifications need an app ID that Pulse does not set.
function tellInTray() {
  if (toldInTray || !tray) return;
  toldInTray = true;
  const title = 'Pulse is still running';
  const content = mac
    ? 'Pulse keeps running in the menu bar. Choose Quit from its icon to close it.'
    : 'Pulse keeps running in the background. Right-click its tray icon and choose Quit to close it.';
  if (process.platform === 'win32') {
    tray.displayBalloon({ title, content, icon: nativeImage.createFromPath(ICON), noSound: true });
  } else if (Notification.isSupported()) {
    const note = new Notification({ title, body: content, silent: true });
    note.on('click', show);
    note.show();
  }
}

function addTray() {
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: mac ? 18 : 16, height: mac ? 18 : 16 }));
  tray.setToolTip('Pulse');
  setTrayMenu();
  tray.on('click', show);
  tray.on('balloon-click', show);
}

function setTrayMenu() {
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Pulse', click: show },
    ...(updating ? [
      { label: 'Check for updates', click: checkAndTell },
      { label: `Version ${running}`, enabled: false },
    ] : []),
    // Only an installed copy can be started at login.
    ...(staysInTray && app.isPackaged ? [{
      label: 'Start at login',
      type: 'checkbox',
      checked: app.getLoginItemSettings().openAtLogin,
      click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked }),
    }] : []),
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
}

async function start() {
  // Imported here, after the port is set and only in the one running copy, as it opens the database.
  const { PORT } = await import('../server/config.mjs');
  await loadNewest();
  const server = createServer((req, res) => handle(req, res));
  server.on('error', (e) => {
    dialog.showErrorBox('Pulse could not start', e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use.` : e.message);
    app.quit();
  });
  server.listen(PORT, '127.0.0.1', () => {
    // The Mac needs its menu for copy, paste and quit; elsewhere the window goes without one.
    Menu.setApplicationMenu(mac ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
    openWindow(`http://localhost:${PORT}`);
    addTray();
    if (updating) updateByItself();
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', show);
  app.on('activate', show);
  app.on('before-quit', () => { quitting = true; });
  // Not awaited: the app is only ready once this module has finished loading.
  app.whenReady().then(start).catch((e) => {
    dialog.showErrorBox('Pulse could not start', e.message);
    app.quit();
  });
}
