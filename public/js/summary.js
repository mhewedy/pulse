// A release's tasks, shortened to a line for each feature. The features are asked for first, filled
// in with what the project has named and what the titles suggest. No AI: it only counts words.
import { $, el } from './dom.js';
import { put } from './api.js';
import { features, setFeatures, render } from './state.js';
import { parse, featureOf } from './features.js';

export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const many = (type) => (/y$/i.test(type) ? `${type.slice(0, -1)}ies` : `${type}s`);

// Words too common in titles to name a feature.
const COMMON = new Set(('the and for with from into when after before not are was can cannot should must does doesn don '
  + 'add added new fix fixed update updated change changed create created remove removed show shows make need want able '
  + 'wrong error issue bug task story page screen button list view user users admin system support using use its our '
  + 'من في على إلى الى عن مع لا ما تم عند بعد قبل او أو أن ان هذا هذه عدم غير').split(' '));

// A title without what only makes it longer here: a [tag] in front, or the start of a user story.
const short = (title) => {
  const plain = title.replace(/^(\s*\[[^\]]*\])+\s*/, '').replace(/^as an? [^,]+,\s*i (want|need|can|would like)( to)?\s+/i, '').replace(/[\s.;]+$/, '');
  return plain ? plain[0].toUpperCase() + plain.slice(1) : title;
};

const grouped = (tasks, by) => {
  const groups = new Map();
  for (const task of tasks) groups.set(by(task), [...(groups.get(by(task)) ?? []), task]);
  return [...groups];
};

const asText = (rows) => rows.map((r) => `${r.name}: ${r.words}`).join('\n');

// The count, then a line for each feature, or for each type where none is named.
function summaryOf(tasks, text) {
  const types = grouped(tasks, (t) => t.type).sort(([, a], [, b]) => b.length - a.length);
  const rules = parse(text);
  const named = grouped(tasks, (t) => featureOf(t.summary, rules));
  const groups = named.some(([name]) => name !== 'Other')
    ? named.sort(([a, x], [b, y]) => (a === 'Other') - (b === 'Other') || y.length - x.length)
    : types.map(([type, list]) => [many(type), list]);
  const count = `${plural(tasks.length, 'task')}: ${types.map(([type, list]) => `${list.length} ${list.length === 1 ? type : many(type)}`).join(', ')}`;
  return [count, '', ...groups.map(([name, list]) => `${name} (${list.length}): ${[...new Set(list.map((t) => short(t.summary)))].join('; ')}`)].join('\n');
}

// Up to five words that several of these titles share, each title counted for one of them only.
function repeated(tasks) {
  let left = tasks.map((task) => {
    const words = new Map(); // without a plural "s", so "image" and "images" are one
    for (const word of task.summary.toLowerCase().match(/[\p{L}\p{M}]{3,}/gu) ?? []) {
      const stem = word.length > 3 ? word.replace(/s$/, '') : word;
      if (!COMMON.has(word) && !COMMON.has(stem)) words.set(stem, word);
    }
    return words;
  });
  const found = [];
  while (found.length < 5) {
    const counts = new Map();
    for (const words of left) for (const stem of words.keys()) counts.set(stem, (counts.get(stem) ?? 0) + 1);
    const [stem, n] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [];
    if (!(n > 1)) break;
    const forms = [...new Set(left.flatMap((words) => (words.has(stem) ? [words.get(stem)] : [])).concat(stem))];
    found.push({ name: stem[0].toUpperCase() + stem.slice(1), words: forms.join(', ') });
    left = left.filter((words) => !words.has(stem));
  }
  return found;
}

// The project's own features, then the [tags] in the titles, then repeated words for what is left.
function suggested(tasks) {
  const saved = (features ?? '').split('\n').filter((line) => line.trim()).map((line) => {
    const [name, ...words] = line.split(':');
    return { name: name.trim(), words: (words.length ? words.join(':') : name).trim(), saved: true };
  });
  const taken = new Set(saved.map((r) => r.name.toLowerCase()));
  const tags = new Map();
  for (const { summary } of tasks) {
    const tag = summary.match(/^\s*\[([^\]:]+)\]/)?.[1].trim();
    if (tag && !taken.has(tag.toLowerCase())) tags.set(tag.toLowerCase(), { name: tag, words: tag });
  }
  const known = [...saved, ...tags.values()];
  const rules = parse(asText(known));
  return [...known, ...repeated(tasks.filter((t) => featureOf(t.summary, rules) === 'Other'))];
}

export const hideFeatures = () => { $('change-features').hidden = true; };

// Shows the features to correct, and hands "done" what writes the summary with them.
export function askFeatures(project, tasks, done) {
  const box = $('change-features');
  const rows = el('div', {});
  const rest = el('p', { className: 'muted' }, '');
  const said = el('p', { role: 'status' }, '');
  const all = [];
  const chosen = () => all.filter((r) => r.box.checked && r.name.value.trim() && r.words.value.trim());
  const line = (r) => ({ name: r.name.value.replace(/:/g, ' ').trim(), words: r.words.value.trim() });
  const count = () => {
    const rules = parse(asText(chosen().map(line)));
    const names = tasks.map((t) => featureOf(t.summary, rules));
    for (const r of all) r.count.textContent = chosen().includes(r) ? plural(names.filter((n) => n === line(r).name).length, 'task') : '';
    const none = names.filter((n) => n === 'Other').length;
    rest.textContent = none ? `${plural(none, 'task')} match none, so they go under “Other”.` : 'Every task is under a feature.';
  };
  const add = ({ name = '', words = '', saved = false } = {}) => {
    const r = {
      saved,
      box: el('input', { type: 'checkbox', checked: true, ariaLabel: 'Use this feature' }),
      name: el('input', { type: 'text', value: name, placeholder: 'Feature', ariaLabel: 'Feature', dir: 'auto' }),
      words: el('input', { type: 'text', value: words, placeholder: 'words, separated by commas', ariaLabel: 'Words', dir: 'auto' }),
      count: el('span', { className: 'muted' }, ''),
    };
    for (const input of [r.box, r.name, r.words]) input.oninput = count;
    all.push(r);
    rows.append(el('div', { className: 'feature-row' }, r.box, r.name, r.words, r.count));
    return r;
  };
  for (const found of suggested(tasks)) add(found);

  const go = async () => {
    done((list) => summaryOf(list, asText(chosen().map(line))));
    // A named feature stays in the project's list when unticked: it is only left out of this summary.
    const keep = asText(all.filter((r) => r.saved || chosen().includes(r)).map(line).filter((r) => r.name && r.words));
    // Not before the project's list has been read, which would write over it.
    if (features === null || keep === features || project !== $('project').value) return void (box.hidden = true);
    try {
      const { data } = await put(`/api/project/${project}/features`, { text: keep });
      setFeatures(data);
      box.hidden = true;
      render();
    } catch (e) {
      said.textContent = `Summarized, but the features were not saved. ${e.message}`;
    }
  };

  box.replaceChildren(
    el('b', {}, 'Summarize around these features'),
    rows,
    el('button', { type: 'button', className: 'link', onclick: () => { add().name.focus(); count(); } }, '+ Add feature'),
    rest,
    el('p', { className: 'muted' }, 'Saved for this project, and also used by “Bugs by feature” on the Overview.'),
    said,
    el('div', { className: 'change-tools' },
      el('button', { type: 'button', className: 'plain', onclick: hideFeatures }, 'Cancel'),
      el('button', { type: 'button', className: 'plain primary', onclick: go }, 'Summarize')));
  count();
  box.hidden = false;
  box.scrollIntoView({ block: 'nearest' });
}
