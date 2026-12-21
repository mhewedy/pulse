// Small helpers for building the page.
// Once a box is ready, Enter should go to what comes next, unless the focus was moved meanwhile.
export function focusWhenReady(dialog, control) {
  const at = document.activeElement;
  if (at === document.body || at === dialog || /-(close|cancel)$/.test(at?.id ?? '')) control?.focus();
}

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

// The first sentence says what happened and stands out. With retry, a button offers to read again.
export function notice(message, retry) {
  const box = $('notice');
  box.hidden = !message;
  if (!message) return box.replaceChildren();
  const [, lead, rest] = message.match(/^(.*?[.!?])(?:\s+(.*))?$/s) ?? [null, message];
  const again = retry && el('button', {
    type: 'button', className: 'again',
    onclick: () => { again.disabled = true; again.textContent = 'Trying…'; retry(); },
  }, 'Try again');
  const close = el('button', { type: 'button', className: 'close', ariaLabel: 'Close', title: 'Close', onclick: () => { box.hidden = true; } }, '×');
  box.replaceChildren(
    el('span', { className: 'mark', ariaHidden: 'true' }, '!'),
    el('span', { className: 'what' }, el('b', {}, lead), rest ? ` ${rest}` : '',
      ...(message.startsWith("Can't reach Jira") ? [el('small', {}, ' Check your network or VPN.')] : [])),
    ...(again ? [again] : []),
    close);
}

// A circle with initials, from the Latin part of a name that may continue in Arabic.
export function avatar(who, role) {
  const at = who.search(/[\u0600-\u06FF]/);
  const words = (at > 0 ? who.slice(0, at) : who).trim().split(/\s+/);
  return el('span', { className: `avatar ${(role || '').toLowerCase()}`, ariaHidden: 'true' },
    (words[0][0] + (words.length > 1 ? words.at(-1)[0] : '')).toUpperCase());
}
