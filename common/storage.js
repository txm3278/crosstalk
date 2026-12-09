// Browser storage that never throws (private windows and some embeds block it).
// Every game on the site shares this browser's storage, so each one names its
// keys with its own prefix (see keysFor). The player's name is shared.
//
// sessionStorage (this tab):  '<prefix>me'          who this tab is, so a reload rejoins
//                              'gn-updated-at'      when this tab last reloaded to update (net.js)
// localStorage (this browser): '<prefix>last'        the last room and when it was last open, for Rejoin buttons
//                                                    (moved: true once the room went on to another game)
//                              '<prefix>host-<CODE>' the host's full game state, so a reload resumes it
//                              'gn-name'             the last name typed, in any game

const open = (get) => {
  try {
    return get();
  } catch {
    return null;
  }
};
export const session = open(() => window.sessionStorage);
export const local = open(() => window.localStorage);

/** The storage keys for one game, e.g. keysFor('ct-'). */
export function keysFor(prefix) {
  return {
    me: prefix + 'me',
    last: prefix + 'last',
    name: 'gn-name',
    hostPrefix: prefix + 'host-',
    host: (room) => prefix + 'host-' + room,
  };
}

const RECENT = 12 * 3600 * 1000; // a room left longer ago than this isn't offered for rejoining

/**
 * The room this browser was last in, for a Rejoin button, if it was in the
 * last 12 hours: { cid, name, room, host, at }. net.js keeps `at` up to date
 * while the game is open.
 */
export function recentRoom(keys, now = Date.now()) {
  const last = load(local, keys.last);
  if (!last || typeof last !== 'object' || !last.room || !last.cid || typeof last.at !== 'number') return null;
  return now - last.at < RECENT ? last : null;
}

/**
 * The recent room to offer with a Rejoin button: not one this browser left for another game with
 * the others (setup.js marks it moved), which is empty now. If the room comes back to this game,
 * this browser is in it again, and it's offered again.
 */
export function roomToOffer(keys, now = Date.now()) {
  const last = recentRoom(keys, now);
  return last && !last.moved ? last : null;
}

/** Notes that this browser left its room in a game for another game, with everyone else (see roomToOffer). */
export function noteMovedOn(keys) {
  const last = load(local, keys.last);
  if (last && typeof last === 'object') save(local, keys.last, { ...last, moved: true });
}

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

/** The name this browser last played under, in any game. */
export const savedName = () => load(local, 'gn-name') ?? load(local, 'ct-name');
