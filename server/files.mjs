// Serves the page's files from public/, and says when they last changed.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT } from './config.mjs';
import { send, json } from './http.mjs';

const PUBLIC = new URL('public/', ROOT);
// Only these shapes are served, so a request cannot name anything outside public/.
const ASSET = /^\/(?:(css)\/([a-z-]+)\.css|(js)\/([a-z-]+)\.js)$/;
const TYPES = { html: 'text/html', css: 'text/css', js: 'text/javascript' };

export async function serveFile(res, pathname) {
  if (pathname !== '/' && !ASSET.test(pathname)) return json(res, 404, { error: 'Not found' });
  const name = pathname === '/' ? 'index.html' : pathname.slice(1);
  try {
    send(res, 200, TYPES[name.split('.').pop()], await readFile(new URL(name, PUBLIC)));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    json(res, 404, { error: 'Not found' });
  }
}

// The release this code is from. A downloaded update sits in a folder named after it; the app's
// own copy says it in package.json; run from the source, it is the latest tag.
export const RELEASE = (() => {
  const root = fileURLToPath(ROOT);
  const folder = basename(root);
  if (/^\d+\.\d+\.\d+$/.test(folder)) return folder;
  try {
    if (existsSync(new URL('.git', ROOT))) {
      return execFileSync('git', ['describe', '--tags', '--abbrev=0'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).toString().trim().replace(/^v/, '');
    }
    return JSON.parse(readFileSync(new URL('package.json', ROOT), 'utf8')).version;
  } catch {
    return '';
  }
})();

// Changes when the page is edited or the server restarts; the open page reloads on a new value.
const STARTED = Date.now();

export async function version() {
  const names = await readdir(PUBLIC, { recursive: true });
  const times = await Promise.all(names.map(async (n) => (await stat(new URL(n.replaceAll('\\', '/'), PUBLIC))).mtimeMs));
  return `${STARTED}-${Math.max(...times)}`;
}
