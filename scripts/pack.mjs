// Builds the desktop app for this computer's system: node scripts/pack.mjs [x64,arm64]
// The result goes to dist/, or to the folder named in PACK_OUT.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';

const root = fileURLToPath(new URL('../', import.meta.url));
// Only what the app runs on goes in, so nothing else lying in this folder can end up in a release.
const NEEDED = /^\/(package\.json|LICENSE|(electron|server|public)(\/.*)?)?$/;

// A build made here takes the latest tag's number, so it does not "update" to an older release.
function tagged() {
  try {
    const tag = execFileSync('git', ['describe', '--tags', '--abbrev=0'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] });
    return tag.toString().trim().replace(/^v/, '');
  } catch {
    return '';
  }
}
const version = process.env.APP_VERSION || tagged() || JSON.parse(readFileSync(`${root}package.json`, 'utf8')).version;

const paths = await packager({
  dir: root,
  name: 'Pulse',
  out: process.env.PACK_OUT || `${root}dist`,
  arch: process.argv[2]?.split(',') ?? process.arch,
  icon: `${root}electron/icon`, // .ico on Windows, .icns on the Mac
  appVersion: version,
  // The app reads its own version from this file, to know whether a release is newer.
  sanitizePackageJson: [(json) => ({ ...json, version })],
  ignore: (path) => path !== '' && !NEEDED.test(path),
  asar: true,
  overwrite: true,
});
console.log(paths.join('\n'));
