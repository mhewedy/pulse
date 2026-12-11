// What is being looked at, kept after the # in the address so that reloading or a bookmark
// returns to it. The browser never sends that part to the server.
const read = () => new URLSearchParams(location.hash.slice(1));

export const param = (name) => read().get(name);

// Sets the named values and leaves the rest; an empty value is taken out.
export function setParams(values) {
  const params = read();
  for (const [name, value] of Object.entries(values)) {
    if (value) params.set(name, value);
    else params.delete(name);
  }
  const hash = params.toString();
  history.replaceState(null, '', hash ? `#${hash}` : location.pathname);
}

// An address typed or followed in the same tab is applied by starting again.
window.addEventListener('hashchange', () => location.reload());
