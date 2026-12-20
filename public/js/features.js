// The "Bugs by feature" card, and the editor for the words that name each feature.
import { $, el } from './dom.js';
import { put } from './api.js';
import { phaseOf } from './rules.js';
import { issues, features, setFeatures, select, render } from './state.js';
import { infoButton } from './info.js';

const HIGH = new Set(['Blocker', 'Critical', 'Highest', 'High']);
const OTHER = 'Other';

// "Name: word, word" a line. A line without a colon names the feature by its own words.
export function parse(text) {
  return text.split('\n').map((line) => {
    const colon = line.indexOf(':');
    const name = (colon < 0 ? line : line.slice(0, colon)).trim();
    const words = (colon < 0 ? line : line.slice(colon + 1)).split(',').map((w) => w.trim()).filter(Boolean);
    // Whole words only, in any alphabet, so "sale" is not found inside "wholesale".
    const patterns = words.map((w) => new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu'));
    return { name, patterns };
  }).filter((rule) => rule.name && rule.patterns.length);
}

// The feature the title names first; where two start at the same place, the longer words win.
export function featureOf(title, rules) {
  let best = { name: OTHER, at: Infinity, length: 0 };
  for (const { name, patterns } of rules) {
    for (const pattern of patterns) {
      const found = pattern.exec(title);
      if (found && (found.index < best.at || (found.index === best.at && found[0].length > best.length))) {
        best = { name, at: found.index, length: found[0].length };
      }
    }
  }
  return best.name;
}

// A starting list for a project that has none: the [tags] its titles already carry.
function suggestion() {
  const found = new Map();
  for (const { summary } of issues) {
    const tag = summary.match(/^\s*\[([^\]]+)\]/)?.[1].trim();
    if (tag) found.set(tag.toLowerCase(), tag);
  }
  return [...found.values()].map((tag) => `${tag}: ${tag}`).join('\n');
}

export function renderFeatures() {
  const bugs = issues.filter((i) => i.type === 'Bug');
  $('features').hidden = features === null || !bugs.length;
  if ($('features').hidden) return;

  const rules = parse(features);
  const groups = new Map();
  for (const bug of bugs) {
    const name = featureOf(bug.summary, rules);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(bug);
  }
  // Largest first, with what matched nothing at the end.
  const rows = [...groups].sort(([a, x], [b, y]) => (a === OTHER) - (b === OTHER) || y.length - x.length);
  const largest = Math.max(...rows.map(([, list]) => list.length));

  const row = ([name, list]) => {
    const open = list.filter((i) => phaseOf(i) !== 'done');
    const high = open.filter((i) => HIGH.has(i.priority)).length;
    const keys = new Set(list.map((i) => i.key));
    return el('button', {
      type: 'button',
      className: 'feature',
      title: `${name}: ${list.length} bugs, ${open.length} open, ${list.length - open.length} done`,
      onclick: () => select(null, null, `${name} · bugs`, (i) => keys.has(i.key)),
    },
    el('span', { className: 'line' },
      el('span', {}, name),
      el('span', { className: 'muted' }, `${open.length} open`, ...(high ? [' · ', el('strong', {}, `${high} high`)] : []))),
    el('span', { className: 'bars', style: `width:${(list.length / largest) * 100}%` },
      ...[['open', open.length], ['done', list.length - open.length]]
        .filter(([, n]) => n)
        .map(([kind, n]) => el('i', { className: kind, style: `flex:${n}` }))));
  };

  $('features').replaceChildren(
    el('div', { className: 'head' },
      el('h2', {}, `Bugs by feature · ${bugs.length}`, infoButton('features')),
      el('button', { type: 'button', className: 'link', onclick: edit }, 'Edit')),
    ...(rules.length
      ? [el('div', { className: 'keys muted' },
        el('span', {}, el('i', { className: 'open' }), 'Open'), el('span', {}, el('i', { className: 'done' }), 'Done')),
      ...rows.map(row)]
      : [el('p', { className: 'muted' }, 'Press Edit to name the features in this project.')]));
}

function edit() {
  $('features-text').value = features || suggestion();
  $('features-error').textContent = '';
  $('features-edit').showModal();
}

$('features-cancel').onclick = () => $('features-edit').close();
$('features-form').onsubmit = async (event) => {
  event.preventDefault();
  const project = $('project').value;
  try {
    const { data } = await put(`/api/project/${project}/features`, { text: $('features-text').value });
    if (project === $('project').value) setFeatures(data);
    $('features-edit').close();
    render();
  } catch (e) {
    $('features-error').textContent = e.message;
  }
};
