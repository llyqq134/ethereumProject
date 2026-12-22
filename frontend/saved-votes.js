function readSaved(key) {
  try {
    const values = JSON.parse(localStorage.getItem(key) ?? '[]');
    return new Set(Array.isArray(values) ? values.filter(Number.isSafeInteger) : []);
  } catch {
    return new Set();
  }
}

export function createSavedVotes(onChange) {
  let key;
  let ids = new Set();

  window.addEventListener('storage', (event) => {
    if (key && (event.key === key || event.key === null)) {
      ids = readSaved(key);
      onChange();
    }
  });

  return {
    useContract(address) {
      const next = `dao:saved-votes:${address.toLowerCase()}`;
      if (next === key) return;
      key = next;
      ids = readSaved(key);
    },
    has: (id) => ids.has(id),
    toggle(id) {
      if (ids.has(id)) ids.delete(id);
      else ids.add(id);
      try {
        localStorage.setItem(key, JSON.stringify([...ids]));
      } catch {
        // Keep favorites in this tab when browser storage is unavailable.
      }
    },
  };
}

export function readLinkedVote() {
  const value = new URL(location.href).searchParams.get('vote');
  if (value === null || !/^(0|[1-9][0-9]*)$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

export function voteLink(id) {
  const url = new URL(location.href);
  url.searchParams.set('vote', String(id));
  url.hash = '';
  return url.href;
}
