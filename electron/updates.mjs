// Newer versions of Pulse's own code (server/ and public/), downloaded from the GitHub releases.
// Nothing here needs Electron. A change to electron/ itself still needs the whole app again.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';

// Raise when new code needs something new from main.mjs; older apps then ask for a full download.
export const SHELL = 1;
export const BUNDLE = 'pulse-app.json.gz';
// The only files an update may hold, so nothing is ever written outside its folder.
export const FILE = /^(server|public)(\/[a-z0-9-]+)+\.(mjs|js|css|html)$/;
const RELEASES = 'https://api.github.com/repos/mhewedy/pulse/releases/latest';
const VERSION = /^\d+\.\d+\.\d+$/;

export function isNewer(version, than) {
  const [a, b] = [version, than].map((v) => v.split('.').map(Number));
  const at = a.findIndex((n, i) => n !== b[i]);
  return at >= 0 && a[at] > b[at];
}

// A download is only used once this file, written last, is in it. Folders are never renamed, as
// Windows refuses that while a virus scanner is still reading the new files.
const COMPLETE = 'complete';
const bad = (dir, version) => join(dir, `${version}.bad`);

// Not being able to remove an old copy must not stop Pulse from starting.
const remove = (path) => {
  try { rmSync(path, { recursive: true, force: true, maxRetries: 3 }); } catch {}
};

// The newest downloaded version above the app's own, if there is one. The other copies are removed.
export function downloaded(dir, own) {
  let names = [];
  try { names = readdirSync(dir).filter((n) => VERSION.test(n)); } catch {}
  const best = names
    .filter((n) => isNewer(n, own) && existsSync(join(dir, n, COMPLETE)) && !existsSync(bad(dir, n)))
    .sort((a, b) => (isNewer(a, b) ? -1 : 1))[0];
  for (const name of names) if (name !== best) remove(join(dir, name));
  return best;
}

// Marks a version that does not load, so it is not fetched again.
export function reject(dir, version) {
  writeFileSync(bad(dir, version), '');
  remove(join(dir, version));
}

// Downloads the latest release's code into dir/<version> if it is newer than `current`.
// Returns that version, or nothing when there is none.
export async function download(dir, current, { fetch = globalThis.fetch, feed = RELEASES } = {}) {
  const get = async (url) => {
    const res = await fetch(url, { headers: { 'User-Agent': 'Pulse' } });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);
    return res;
  };
  const release = await (await get(feed)).json();
  const version = String(release.tag_name).replace(/^v/, '');
  if (!VERSION.test(version) || !isNewer(version, current)) return;
  if (existsSync(bad(dir, version))) throw new Error(`Version ${version} did not start here, so it was left out.`);

  const byHand = `Version ${version} has to be downloaded from the Releases page.`;
  const asset = release.assets?.find((a) => a.name === BUNDLE);
  if (!asset) throw new Error(byHand);
  const packed = Buffer.from(await (await get(asset.browser_download_url)).arrayBuffer());
  if (asset.digest !== `sha256:${createHash('sha256').update(packed).digest('hex')}`) {
    throw new Error('The download did not match its checksum.');
  }
  const bundle = JSON.parse(gunzipSync(packed));
  if (bundle.shell > SHELL) throw new Error(byHand);

  const into = join(dir, version);
  remove(into);
  for (const [name, text] of Object.entries(bundle.files)) {
    if (!FILE.test(name)) throw new Error(`The update holds an unexpected file: ${name}`);
    mkdirSync(dirname(join(into, name)), { recursive: true });
    writeFileSync(join(into, name), text);
  }
  writeFileSync(join(into, COMPLETE), '');
  return version;
}
