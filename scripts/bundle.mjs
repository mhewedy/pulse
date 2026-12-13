// The small download with which an installed app updates itself: server/ and public/ in one file.
// node scripts/bundle.mjs [file], by default dist/pulse-app.json.gz
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { BUNDLE, FILE, SHELL } from '../electron/updates.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const files = {};
for (const top of ['server', 'public']) {
  for (const found of readdirSync(join(root, top), { recursive: true })) {
    const name = `${top}/${found.replaceAll('\\', '/')}`;
    if (statSync(join(root, name)).isDirectory()) continue;
    // Better to fail here than to publish an update that apps refuse.
    if (!FILE.test(name)) throw new Error(`An update cannot hold ${name}: see FILE in electron/updates.mjs`);
    files[name] = readFileSync(join(root, name), 'utf8');
  }
}

const out = resolve(process.argv[2] || join(root, 'dist', BUNDLE));
const version = process.env.APP_VERSION || JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, gzipSync(JSON.stringify({ version, shell: SHELL, files })));
console.log(`${out}: ${Object.keys(files).length} files`);
