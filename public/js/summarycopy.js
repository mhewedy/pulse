// "Copy summary": what is sent about a release, to its testers for one. It goes to the clipboard only.
import { el } from './dom.js';

const URLS = /(https?:\/\/\S+)/;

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

// planned is the date as the card words it, tasks the address of the search for them.
function textFor({ release, planned, mrf, tasks, changes }) {
  const name = release.name.replace(/[-_ ]next$/i, '');
  // The MRF has a line of its own below, so its line in the description is left out.
  const about = unmarked(release.description ?? '').split(/\r?\n/).filter((line) => !/^\s*MRF\b/i.test(line)).join('\n').trim();
  return [
    `${/^release\b/i.test(name) ? name : `Release ${name}`} – ready for your testing`,
    ...(planned ? [`Planned: ${planned}`] : []),
    ...(about ? [about] : []),
    '',
    ...(release.url ? [`Release in Jira: ${release.url}`] : []),
    ...mrf.map((url) => `MRF: ${url}`),
    ...(tasks ? [`All its tasks (JQL): ${tasks}`] : []),
    ...(changes.length ? ['', 'Changes', ...changes.flatMap(lines)] : []),
  ].join('\n');
}

// The same text, with its addresses clickable where the paste takes formatting.
function formatted(text) {
  const line = (written) => el('div', {}, ...(written ? written.split(URLS)
    .map((part, at) => (at % 2 ? el('a', { href: part }, part) : part.replace(/ {2}/g, '\u00a0\u00a0'))) : [el('br')]));
  return el('div', {}, ...text.split('\n').map(line)).innerHTML;
}

async function copy(text) {
  const as = (type, value) => new Blob([value], { type });
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': as('text/plain', text), 'text/html': as('text/html', formatted(text)) })]);
  } catch {
    await navigator.clipboard.writeText(text);
  }
}

export function summaryButton(what) {
  const button = el('button', { type: 'button', className: 'plain', title: 'Copy the release summary: links, MRF, Changes and builds' }, '⧉ Copy summary');
  button.onclick = async () => {
    const ok = await copy(textFor(what)).then(() => true, () => false);
    button.textContent = ok ? '✓ Copied' : 'Not copied';
    setTimeout(() => { button.textContent = '⧉ Copy summary'; }, 2000);
  };
  return button;
}
