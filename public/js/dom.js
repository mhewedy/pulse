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
