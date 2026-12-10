// Keeps the dashboard up: starts server.mjs, starts it again if it stops,
// and restarts it when server.mjs or anything in server/ changes. Output goes to server.log.
import { spawn } from 'node:child_process';
import { openSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const server = fileURLToPath(new URL('./server.mjs', import.meta.url));
const log = openSync(fileURLToPath(new URL('./server.log', import.meta.url)), 'w');

let child;
let timer;
let delay = 2000;

function start() {
  const startedAt = Date.now();
  child = spawn(process.execPath, [server], { stdio: ['ignore', log, log], windowsHide: true });
  child.on('exit', () => {
    // Wait longer each time it fails straight away, for example while the port is taken.
    delay = Date.now() - startedAt > 60_000 ? 2000 : Math.min(delay * 2, 60_000);
    timer = setTimeout(start, delay);
  });
}

// The latest change among the server's own files.
const modules = fileURLToPath(new URL('./server/', import.meta.url));
function newest() {
  try {
    return Math.max(statSync(server).mtimeMs, ...readdirSync(modules).map((n) => statSync(modules + n).mtimeMs));
  } catch {
    return seen; // a file is being replaced; look again next time
  }
}
let seen = 0;
seen = newest();

setInterval(() => {
  const now = newest();
  if (now === seen) return;
  seen = now;
  delay = 1000;
  if (child.exitCode === null && child.signalCode === null) return child.kill();
  clearTimeout(timer);
  start();
}, 2000);

start();
