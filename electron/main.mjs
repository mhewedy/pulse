// Pulse as a desktop app: the same server and page, in a window of its own, with a tray icon.
import { app, BrowserWindow, Menu, Tray, dialog, nativeImage, shell } from 'electron';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

// A port of its own, so it can run beside `npm start` or the Windows task. It stays the same
// between runs, as the page remembers your project and sprint by its address.
process.env.PORT ||= '8788';

const ICON = fileURLToPath(new URL('./icon.png', import.meta.url));
const mac = process.platform === 'darwin';
// Closing the window leaves Pulse in the tray. Some Linux desktops show no tray, so there it quits.
const staysInTray = process.platform !== 'linux';

let window;
let tray;
let quitting = false;

function show() {
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

// Links to Jira open in your browser; the window only ever shows Pulse.
const outside = (url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); };

function openWindow(address) {
  window = new BrowserWindow({ width: 1440, height: 900, minWidth: 900, minHeight: 600, title: 'Pulse', icon: ICON, show: false });
  window.once('ready-to-show', show);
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
  });
  window.loadURL(`${address}/`);
}

function addTray() {
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: mac ? 18 : 16, height: mac ? 18 : 16 }));
  tray.setToolTip('Pulse');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Pulse', click: show },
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
  tray.on('click', show);
}

async function start() {
  // Imported here, after the port is set and only in the one running copy, as it opens the database.
  const { PORT } = await import('../server/config.mjs');
  const { handle } = await import('../server/routes.mjs');
  const server = createServer(handle);
  server.on('error', (e) => {
    dialog.showErrorBox('Pulse could not start', e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use.` : e.message);
    app.quit();
  });
  server.listen(PORT, '127.0.0.1', () => {
    // The Mac needs its menu for copy, paste and quit; elsewhere the window goes without one.
    Menu.setApplicationMenu(mac ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
    openWindow(`http://localhost:${PORT}`);
    addTray();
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
