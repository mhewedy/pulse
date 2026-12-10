// Where Jira is and the token for it, kept in the database with the token encrypted.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readSetting, writeSetting } from './db.mjs';

// The key stays outside this folder, so a copied or synced database cannot be read without it.
const KEY_DIR = join(process.env.LOCALAPPDATA || join(homedir(), '.config'), 'sprint-dashboard');
const KEY_FILE = join(KEY_DIR, 'key');

function newOrExistingKey() {
  try {
    return readFileSync(KEY_FILE);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  mkdirSync(KEY_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(KEY_FILE, randomBytes(32), { flag: 'wx', mode: 0o600 });
  return readFileSync(KEY_FILE);
}

// The address is bound into the encryption: changing it in the database cannot send the token elsewhere.
function encrypt(token, url) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', newOrExistingKey(), iv).setAAD(Buffer.from(url));
  const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((part) => part.toString('base64')).join('.');
}

function decrypt(stored, url) {
  const [iv, tag, data] = stored.split('.').map((part) => Buffer.from(part, 'base64'));
  const decipher = createDecipheriv('aes-256-gcm', readFileSync(KEY_FILE), iv, { authTagLength: 16 })
    .setAAD(Buffer.from(url))
    .setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

let current; // undefined until first read, null when there is no usable connection

export function connection() {
  if (current !== undefined) return current;
  const url = readSetting('jira_url');
  const secret = readSetting('jira_token');
  current = null;
  if (url && secret) {
    try {
      current = { url, token: decrypt(secret, url), user: readSetting('jira_user') };
    } catch {
      console.error('The saved Jira token cannot be read on this computer. Enter it again on the dashboard.');
    }
  }
  return current;
}

export function saveConnection(url, token, user) {
  writeSetting('jira_token', encrypt(token, url));
  writeSetting('jira_url', url);
  writeSetting('jira_user', user);
  current = { url, token, user };
}

// What the page may know. The token never leaves the server.
export const connectionStatus = () => ({
  configured: Boolean(connection()),
  unreadable: !connection() && Boolean(readSetting('jira_token')),
  url: readSetting('jira_url'),
  user: readSetting('jira_user'),
});
