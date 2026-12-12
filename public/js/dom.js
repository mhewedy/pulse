// Small helpers for building the page.
export const $ = (id) => document.getElementById(id);

// Builds elements with text nodes only, so Jira text is never parsed as HTML.
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// Jira names carry the Arabic form after the English one; often one is enough.
export const shortName = (name) => name.split(/\s*[\u0600-\u06FF]/)[0].trim() || name;

export const countBy = (list, field) => list.reduce((m, i) => m.set(i[field], (m.get(i[field]) ?? 0) + 1), new Map());
export const dot = (stage) => el('span', { className: 'dot', style: `background:var(--s${stage})` });

export function notice(message) {
  $('notice').hidden = !message;
  $('notice').textContent = message ?? '';
}

// A circle with initials, from the Latin part of a name that may continue in Arabic.
export function avatar(who, role) {
  const at = who.search(/[\u0600-\u06FF]/);
  const words = (at > 0 ? who.slice(0, at) : who).trim().split(/\s+/);
  return el('span', { className: `avatar ${(role || '').toLowerCase()}`, ariaHidden: 'true' },
    (words[0][0] + (words.length > 1 ? words.at(-1)[0] : '')).toUpperCase());
}
