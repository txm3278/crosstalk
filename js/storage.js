// Browser storage that never throws (private windows and some embeds block it).
//
// sessionStorage (this tab):  'ct-me'          who this tab is, so a reload rejoins
// localStorage (this browser): 'ct-last'        the last room, for the Rejoin button
//                              'ct-name'        the last name typed
//                              'ct-host-<CODE>' the host's full game state, so a reload resumes it

const open = (get) => {
  try {
    return get();
  } catch {
    return null;
  }
};
export const session = open(() => window.sessionStorage);
export const local = open(() => window.localStorage);

export const KEYS = {
  me: 'ct-me',
  last: 'ct-last',
  name: 'ct-name',
  hostPrefix: 'ct-host-',
  host: (room) => 'ct-host-' + room,
};

export function load(store, key) {
  try {
    return JSON.parse(store.getItem(key));
  } catch {
    return null;
  }
}

export function save(store, key, value) {
  try {
    store.setItem(key, JSON.stringify(value));
  } catch {
    // full or blocked: the game still works, it just can't resume after a reload
  }
}

export function remove(store, key) {
  try {
    store.removeItem(key);
  } catch {
    // ignore
  }
}

export function removeAllStartingWith(store, prefix) {
  try {
    for (let i = store.length - 1; i >= 0; i--) {
      const k = store.key(i);
      if (k && k.startsWith(prefix)) store.removeItem(k);
    }
  } catch {
    // ignore
  }
}
