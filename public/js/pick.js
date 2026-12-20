// A list that can be typed into. The select stays, hidden, as what holds the value, so the code that
// reads it and listens for its changes is as it was. Call again after filling it with other options.
import { el } from './dom.js';

const made = new WeakMap();

export function searchable(select, name) {
  if (!made.has(select)) made.set(select, build(select, name));
  made.get(select)();
}

function build(select, name) {
  const box = el('input', { type: 'text', autocomplete: 'off', spellcheck: false, ariaLabel: name, ariaExpanded: 'false' });
  box.setAttribute('role', 'combobox');
  // In the flow rather than over it, so the box it is in grows instead of cutting it off.
  const list = el('div', { className: 'options', hidden: true });
  list.setAttribute('role', 'listbox');
  const wrap = el('div', { className: 'searchable' }, box, list);
  select.hidden = true;
  select.after(wrap);

  let shown = [];
  let at = 0;
  const close = () => {
    list.hidden = true;
    box.ariaExpanded = 'false';
    box.value = select.selectedOptions[0]?.textContent ?? '';
  };
  const mark = () => {
    [...list.children].forEach((row, n) => { row.ariaSelected = String(n === at); });
    list.children[at]?.scrollIntoView({ block: 'nearest' });
  };
  const choose = (option) => {
    const changed = select.value !== option.value;
    select.value = option.value;
    close();
    if (changed) select.dispatchEvent(new Event('change'));
  };
  // Every word typed has to be somewhere in the name, in any order.
  const open = (typed) => {
    const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
    shown = [...select.options].filter((o) => words.every((w) => o.textContent.toLowerCase().includes(w)));
    at = Math.max(shown.findIndex((o) => o.selected), 0);
    list.replaceChildren(...shown.map((option) => {
      const row = el('div', { dir: 'auto' }, option.textContent);
      row.setAttribute('role', 'option');
      row.onclick = () => choose(option);
      return row;
    }));
    if (!shown.length) list.append(el('p', { className: 'muted' }, 'No one by that name'));
    list.hidden = false;
    box.ariaExpanded = 'true';
    mark();
  };

  // A click on the list must not take the typing place away, which would close it first.
  list.onpointerdown = (event) => event.preventDefault();
  box.onfocus = () => { box.select(); open(''); };
  box.onclick = () => { if (list.hidden) { box.select(); open(''); } };
  box.oninput = () => open(box.value);
  box.onblur = close;
  box.onkeydown = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (list.hidden) return open('');
      at = Math.min(Math.max(at + (event.key === 'ArrowDown' ? 1 : -1), 0), shown.length - 1);
      mark();
    } else if (event.key === 'Enter' && !list.hidden) {
      event.preventDefault();
      if (shown[at]) choose(shown[at]);
    } else if (event.key === 'Escape' && !list.hidden) {
      // Only the list closes; the next Escape closes what it is in.
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };
  return close;
}
