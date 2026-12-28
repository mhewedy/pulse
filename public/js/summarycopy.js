// "Copy summary": what is sent about a release, to its testers for one. It goes to the clipboard only.
import { el } from './dom.js';

// Jira writes a link as "[text|address]" or "[address]".
const unmarked = (text) => text.replace(/\[(?:([^|\]\n]*)\|)?(https?:\/\/[^\]\s|]+)(?:\|[^\]\n]*)?\]/g,
  (all, name, url) => (name && !name.startsWith('http') ? `${name}: ${url}` : url));

function lines(change) {
  const { builds = [], buildStatus } = change;
  const one = builds.length === 1;
  return [
    `- ${change.key}  ${[change.summary, ...(change.rfc ? [`RFC ${change.rfc}`] : []), change.status].join(' · ')}`,
    `  Change: ${change.url}`,
    ...builds.map((b) => `  Build ${b.url ? `#${b.id}` : b.id}${one && buildStatus ? ` (${buildStatus})` : ''}${b.url ? `: ${b.url}` : ''}`),
    ...(!one && buildStatus ? [`  Pipeline: ${buildStatus}`] : []),
  ];
}

// "-next" only marks the release in hand, so it is not written out.
function title(release) {
  const name = release.name.replace(/[-_ ]next$/i, '');
  return /^release\b/i.test(name) ? name : `Release ${name}`;
}

// The MRF has a line of its own, so its line in the description is left out.
const described = (release) => (release.description ?? '').split(/\r?\n/).filter((line) => !/^\s*MRF\b/i.test(line)).join('\n').trim();

// planned is the date as the card words it, tasks the address of the search for them.
function textFor({ release, planned, mrf, tasks, changes }) {
  const about = unmarked(described(release));
  return [
    title(release),
    ...(planned ? [`Planned: ${planned}`] : []),
    ...(about ? [about] : []),
    '',
    ...(release.url ? [`Release in Jira: ${release.url}`] : []),
    ...mrf.map((url) => `MRF: ${url}`),
    ...(tasks ? [`All its tasks (JQL): ${tasks}`] : []),
    ...(changes.length ? ['', 'Changes', ...changes.flatMap(lines)] : []),
  ].join('\n');
}

// For where the paste takes formatting: the names are the links, and no address is shown.
const link = (url, name) => el('a', { href: url }, name);
const dotted = (parts) => parts.flatMap((part, at) => (at ? [' · ', part] : [part]));

function item(change) {
  const { builds = [], buildStatus } = change;
  const one = builds.length === 1;
  const built = builds.map((b) => {
    const name = b.url ? `Build #${b.id}` : `Build ${b.id}`;
    return el('span', {}, b.url ? link(b.url, name) : name, one && buildStatus ? ` (${buildStatus})` : '');
  });
  return el('li', {}, link(change.url, change.key), ' ', ...dotted([change.summary, ...(change.rfc ? [`RFC ${change.rfc}`] : []), change.status,
    ...built, ...(!one && buildStatus ? [`Pipeline: ${buildStatus}`] : [])]));
}

// The description as written, with Jira's "[text|address]" as a link.
function written(line) {
  const parts = line.split(/(\[(?:[^|\]\n]*\|)?https?:\/\/[^\]\s|]+(?:\|[^\]\n]*)?\]|https?:\/\/[^\s\]|]*[^\s\]|.,;:!?])/);
  return parts.map((part, at) => {
    if (!(at % 2)) return part;
    const [first, second] = part.replace(/^\[|\]$/g, '').split('|');
    const url = second?.startsWith('http') ? second : first;
    return link(url, url === first ? url : first);
  });
}

function formatted({ release, planned, mrf, tasks, changes }) {
  const line = (...parts) => el('div', {}, ...parts);
  const gap = () => line(el('br'));
  const about = described(release);
  const links = [...(release.url ? [link(release.url, 'Release in Jira')] : []),
    ...mrf.map((url, at) => link(url, mrf.length > 1 ? `MRF ${at + 1}` : 'MRF')),
    ...(tasks ? [link(tasks, 'All tasks')] : [])];
  return el('div', {},
    line(el('b', {}, title(release))),
    ...(planned ? [line(`Planned: ${planned}`)] : []),
    ...(about ? about.split(/\r?\n/).map((text) => (text ? line(...written(text)) : gap())) : []),
    ...(links.length ? [gap(), line(...dotted(links))] : []),
    ...(changes.length ? [gap(), line(el('b', {}, 'Changes')), el('ul', {}, ...changes.map(item))] : [])).innerHTML;
}

async function copy(what) {
  const text = textFor(what);
  const as = (type, value) => new Blob([value], { type });
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': as('text/plain', text), 'text/html': as('text/html', formatted(what)) })]);
  } catch {
    await navigator.clipboard.writeText(text);
  }
}

export function summaryButton(what) {
  const button = el('button', { type: 'button', className: 'plain', title: 'Copy the release summary: links, MRF, Changes and builds' }, '⧉ Copy summary');
  button.onclick = async () => {
    const ok = await copy(what).then(() => true, () => false);
    button.textContent = ok ? '✓ Copied' : 'Not copied';
    setTimeout(() => { button.textContent = '⧉ Copy summary'; }, 2000);
  };
  return button;
}
