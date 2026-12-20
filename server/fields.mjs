// What Jira may want filled in for a move: how the page asks for it, and what is sent back.

// These hold text someone wrote or who has the issue, so the dashboard never offers to replace them.
const LEFT_ALONE = new Set(['summary', 'description', 'assignee']);

// The field as the page can ask for it, or null when it has to be filled in Jira.
export function askFor(id, field) {
  if (LEFT_ALONE.has(id)) return null;
  if (id === 'timetracking') return { id, name: 'Estimate', kind: 'estimate' };
  // A two-level field ("Yes", then which kind of yes) is one list of the pairs, with an id of "1:2".
  const choices = field.allowedValues?.filter((v) => !v.archived && !v.disabled && v.id && (v.name ?? v.value))
    .flatMap((v) => (v.children?.length
      ? v.children.filter((c) => !c.disabled).map((c) => ({ id: `${v.id}:${c.id}`, name: `${v.value} – ${c.value}` }))
      : [{ id: v.id, name: v.name ?? v.value }]));
  if (choices?.length) return { id, name: field.name, kind: field.schema?.type === 'array' ? 'many' : 'one', choices };
  const kind = { string: 'text', number: 'number', date: 'date' }[field.schema?.type];
  return kind ? { id, name: field.name, kind } : null;
}

// The same for a new issue's own form, which also has dates with times, long text and Asset objects.
// Jira's other special text fields are left out: typed by hand they would only be refused.
export function askNew(id, field) {
  const custom = field.schema?.custom?.split(':').pop() ?? '';
  if (/default-object/.test(custom)) return { id, name: field.name, kind: 'objects' };
  if (field.schema?.type === 'datetime') return { id, name: field.name, kind: 'datetime' };
  if (field.schema?.type === 'string' && custom && !['textarea', 'textfield', 'url'].includes(custom)) return null;
  const ask = askFor(id, field);
  return ask && custom === 'textarea' ? { ...ask, kind: 'textarea' } : ask;
}

// What Jira takes for what was typed or picked, or undefined when it makes no sense.
export function jiraValue(ask, typed) {
  if (typeof typed !== 'string' || !typed.trim() || typed.length > 2000) return undefined;
  const text = typed.trim();
  if (ask.kind === 'estimate') return /^(\d+(\.\d+)?\s*[wdhm]\s*)+$/i.test(text) ? { originalEstimate: text } : undefined;
  if (ask.kind === 'one' || ask.kind === 'many') {
    if (!ask.choices.some((c) => c.id === text)) return undefined;
    const [id, child] = text.split(':');
    const value = child ? { id, child: { id: child } } : { id };
    return ask.kind === 'many' ? [value] : value;
  }
  if (ask.kind === 'datetime') {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text)) return undefined;
    const off = -new Date(text).getTimezoneOffset();
    const two = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
    return `${text}:00.000${off < 0 ? '-' : '+'}${two(off / 60)}${two(off % 60)}`;
  }
  // "Name (KEY-12)", as Jira shows them, or just the key.
  if (ask.kind === 'objects') {
    const keys = text.match(/\b[A-Z][A-Z0-9_]*-\d+\b/g);
    return keys ? keys.map((key) => ({ key })) : undefined;
  }
  if (ask.kind === 'number') return Number.isFinite(Number(text)) ? Number(text) : undefined;
  if (ask.kind === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : undefined;
  return text;
}

// After Jira refused a move: which of its fields to ask for. It names a field by id, or only
// mentions it in a sentence, or says nothing usable, and then all of them are offered.
export function wanted(fields, detail, settled) {
  const all = Object.entries(fields).filter(([id]) => !settled.has(id))
    .map(([id, field]) => askFor(id, field)).filter(Boolean);
  const named = all.filter((a) => a.id in (detail.errors ?? {}));
  if (named.length) return named;
  const message = (detail.errorMessages ?? []).join(' ').toLowerCase();
  const mentioned = all.filter((a) => [a.name, fields[a.id].name].some((n) => message.includes(n.toLowerCase())));
  return mentioned.length ? mentioned : all;
}
