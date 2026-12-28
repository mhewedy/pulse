// Which request does what.
import { HOSTS } from './config.mjs';
import { cached } from './jira.mjs';
import { loadProjects, loadMembers, loadSprints, loadIssues, loadUser, loadHistory, loadMoves, loadChangeMoves, rememberedChangeMoves, changeButtons, loadActivity, loadStats, loadVersions, loadReleaseIssues, loadReleaseChanges, loadChange, rememberedMoves, reading } from './loaders.mjs';
import { allPeople, hiddenIn, madeGroups, readSetting } from './db.mjs';
import { json } from './http.mjs';
import { changeForm, createSprint, pressButton, saveChange, putFeatures, putGroups, putHidden, putHiddenReleases, putPerson, putSettings, saveVersion } from './writes.mjs';
import { handlePending } from './queue.mjs';
import { connectionStatus } from './settings.mjs';
import { serveFile, version, RELEASE } from './files.mjs';

export async function handle(req, res) {
  // Rejecting other Host names stops a web page from reaching this server through DNS rebinding.
  if (!HOSTS.has(req.headers.host)) return json(res, 403, { error: 'Forbidden' });

  const { pathname, searchParams } = new URL(req.url, 'http://localhost');
  // Set by the Refresh button, to read from Jira rather than from the cache.
  const fresh = searchParams.has('fresh');
  // With saved, an old copy is answered at once while a new one is read.
  const saved = searchParams.has('saved');
  try {
    if (pathname === '/api/settings') {
      if (req.method === 'PUT') return await putSettings(req, res);
      if (req.method === 'GET') return json(res, 200, connectionStatus());
    }
    if (pathname === '/api/groups' && req.method === 'PUT') return await putGroups(req, res);
    const queued = pathname.match(/^\/api\/pending(?:\/(\d{1,15}|history))?$/);
    if (queued) return await handlePending(req, res, queued[1]);
    const person = pathname.match(/^\/api\/(people|user)\/([^/]{1,200})$/);
    const username = person && decodeURIComponent(person[2]);
    if (req.method === 'PUT' && person?.[1] === 'people') return await putPerson(req, res, username);
    const hide = pathname.match(/^\/api\/project\/([A-Za-z][A-Za-z0-9_]{0,30})\/hidden(?:\/([^/]{1,200}))?$/);
    if (req.method === 'PUT' && hide?.[2]) return await putHidden(req, res, hide[1], decodeURIComponent(hide[2]));
    const features = pathname.match(/^\/api\/project\/([A-Za-z][A-Za-z0-9_]{0,30})\/features$/);
    if (features && req.method === 'PUT') return await putFeatures(req, res, features[1]);
    const unwanted = pathname.match(/^\/api\/project\/([A-Za-z][A-Za-z0-9_]{0,30})\/hidden-releases$/);
    if (unwanted && req.method === 'PUT') return await putHiddenReleases(req, res, unwanted[1]);
    const planned = pathname.match(/^\/api\/project\/([A-Za-z][A-Za-z0-9_]{0,30})\/sprints$/);
    if (req.method === 'POST' && planned) return await createSprint(req, res, planned[1]);
    const change = pathname.match(/^\/api\/project\/([A-Za-z][A-Za-z0-9_]{0,30})\/changes(?:\/([A-Z][A-Z0-9_]*-\d+))?$/);
    if (change?.[2] && req.method === 'PUT') return await saveChange(req, res, change[1], change[2]);
    if (change?.[2] && req.method === 'GET') {
      if (!change[2].startsWith(`${change[1].toUpperCase()}-`)) return json(res, 400, { error: 'Invalid request' });
      const { data: form } = await changeForm(change[1]);
      return json(res, 200, { data: await loadChange(change[2], form.fields ?? []) });
    }
    const versions = pathname.match(/^\/api\/project\/([A-Za-z][A-Za-z0-9_]{0,30})\/versions(?:\/(\d{1,15}))?$/);
    if (versions && req.method === (versions[2] ? 'PUT' : 'POST')) return await saveVersion(req, res, versions[1], versions[2]);
    const buttons = pathname.match(/^\/api\/change-buttons\/([A-Z][A-Z0-9_]*-\d+)$/);
    if (buttons && req.method === 'POST') return await pressButton(req, res, buttons[1]);
    if (buttons && req.method === 'GET') return json(res, 200, { data: (await changeButtons(buttons[1])).map(({ id, label, run }) => ({ id, label, run })) });
    if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed' });
    if (versions && !versions[2]) {
      return json(res, 200, await cached(`${versions[1]} versions`, 300_000, () => loadVersions(versions[1]), { fresh }));
    }
    const shipping = pathname.match(/^\/api\/project\/([A-Za-z][A-Za-z0-9_]{0,30})\/release-issues$/);
    if (shipping) {
      // Named like a sprint's answers, so a change made in Jira drops it too.
      return json(res, 200, await cached(`${shipping[1]} sprint releases`, 300_000, () => loadReleaseIssues(shipping[1]), { fresh }));
    }
    const went = pathname.match(/^\/api\/project\/([A-Za-z][A-Za-z0-9_]{0,30})\/versions\/(\d{1,15})\/changes$/);
    if (went) {
      return json(res, 200, await cached(`${went[1]} sprint releases ${went[2]}`, 300_000, () => loadReleaseChanges(went[1], went[2]), { fresh }));
    }
    if (unwanted) return json(res, 200, { data: JSON.parse(readSetting(`hidden releases ${unwanted[1]}`) || '{"ids":[],"prefixes":[]}') });
    if (features) return json(res, 200, { data: readSetting(`features ${features[1]}`) });
    const far = pathname.match(/^\/api\/project\/([A-Za-z][A-Za-z0-9_]{0,30})\/stats\/progress$/);
    if (far) return json(res, 200, { data: reading.get(far[1]) ?? null });

    const stats = pathname.match(/^\/api\/project\/([A-Za-z][A-Za-z0-9_]{0,30})\/stats$/);
    if (stats) {
      return json(res, 200, await cached(`${stats[1]} overview`, 6 * 3_600_000, () => loadStats(stats[1]), { behind: true, fresh }));
    }

    const form = pathname.match(/^\/api\/project\/([A-Za-z][A-Za-z0-9_]{0,30})\/change-form$/);
    if (form) return json(res, 200, await changeForm(form[1]));
    const remembered = pathname.match(/^\/api\/project\/([A-Za-z][A-Za-z0-9_]{0,30})\/remembered-moves$/);
    if (remembered) {
      return json(res, 200, { data: rememberedMoves(remembered[1], searchParams.get('status'), searchParams.getAll('type').slice(0, 20)) });
    }
    const changeMoves = pathname.match(/^\/api\/change-moves\/([A-Z][A-Z0-9_]*-\d+)$/);
    if (changeMoves) {
      const status = searchParams.get('status');
      return json(res, 200, { data: searchParams.has('remembered') ? rememberedChangeMoves(changeMoves[1], status) : await loadChangeMoves(changeMoves[1], status) });
    }
    const moves = pathname.match(/^\/api\/moves\/([A-Z][A-Z0-9_]*-\d+(?:,[A-Z][A-Z0-9_]*-\d+){0,99})$/);
    if (moves) {
      // The status the page believes they are in is part of the key, so a moved issue is read again.
      return json(res, 200, await cached(`moves ${searchParams.get('status')} ${moves[1]}`, 60_000, () => loadMoves(moves[1].split(','))));
    }

    const history = pathname.match(/^\/api\/history\/([A-Z][A-Z0-9_]*-\d+(?:,[A-Z][A-Z0-9_]*-\d+){0,99})$/);
    if (history) {
      return json(res, 200, await cached(`history ${history[1]}`, 300_000, () => loadHistory(history[1].split(','))));
    }
    if (pathname === '/api/groups') return json(res, 200, { data: madeGroups() });
    if (pathname === '/api/people') return json(res, 200, { data: allPeople() });
    if (hide && !hide[2]) return json(res, 200, { data: hiddenIn(hide[1]) });
    if (person?.[1] === 'user') {
      return json(res, 200, await cached(`user ${username}`, 3_600_000, () => loadUser(username)));
    }
    if (pathname === '/api/version') {
      return json(res, 200, { version: await version(), app: RELEASE });
    }
    if (pathname === '/api/projects') {
      return json(res, 200, await cached('projects', 3_600_000, loadProjects));
    }
    const team = pathname.match(/^\/api\/project\/([A-Za-z][A-Za-z0-9_]{0,30})\/members$/);
    if (team) {
      return json(res, 200, await cached(`${team[1]} members`, 3_600_000, () => loadMembers(team[1])));
    }
    const activity = pathname.match(/^\/api\/project\/([A-Za-z][A-Za-z0-9_]{0,30})\/sprint\/(\d{1,10})\/activity$/);
    if (activity) {
      const [, project, sprint] = activity;
      return json(res, 200, await cached(`${project} sprint ${sprint} activity`, 300_000, () => loadActivity(project, sprint), { fresh, behind: saved }));
    }
    const match = pathname.match(/^\/api\/project\/([A-Za-z][A-Za-z0-9_]{0,30})\/(?:sprints|sprint\/(\d{1,10}))$/);
    if (match) {
      const [, project, sprint] = match;
      return json(res, 200, sprint
        ? await cached(`${project} sprint ${sprint}`, 60_000, () => loadIssues(project, sprint), { fresh, behind: saved })
        : await cached(`${project} sprints`, 600_000, () => loadSprints(project), { behind: saved }));
    }
    await serveFile(res, pathname);
  } catch (e) {
    json(res, 502, { error: e.message });
  }
}
