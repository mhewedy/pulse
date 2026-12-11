// What Jira may want filled in for a move: how the page asks for it, and what is sent back.

// These hold text someone wrote or who has the issue, so the dashboard never offers to replace them.
const LEFT_ALONE = new Set(['summary', 'description', 'assignee']);

// The field as the page can ask for it, or null when it has to be filled in Jira.
export function askFor(id, field) {
  if (LEFT_ALONE.has(id)) return null;
  if (id === 'timetracking') return { id, name: 'Estimate', kind: 'estimate' };
  const choices = field.allowedValues?.filter((v) => !v.archived && v.id && (v.name ?? v.value))
    .map((v) => ({ id: v.id, name: v.name ?? v.value }));
  if (choices?.length) return { id, name: field.name, kind: field.schema?.type === 'array' ? 'many' : 'one', choices };
  const kind = { string: 'text', number: 'number', date: 'date' }[field.schema?.type];
  return kind ? { id, name: field.name, kind } : null;
}

// What Jira takes for what was typed or picked, or undefined when it makes no sense.
export function jiraValue(ask, typed) {
  if (typeof typed !== 'string' || !typed.trim() || typed.length > 2000) return undefined;
  const text = typed.trim();
  if (ask.kind === 'estimate') return /^(\d+(\.\d+)?\s*[wdhm]\s*)+$/i.test(text) ? { originalEstimate: text } : undefined;
  if (ask.kind === 'one' || ask.kind === 'many') {
    if (!ask.choices.some((c) => c.id === text)) return undefined;
    return ask.kind === 'many' ? [{ id: text }] : { id: text };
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
