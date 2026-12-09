// Browser storage that never throws (private windows and some embeds block it).
// Every game on the site shares this browser's storage, so each one names its
// keys with its own prefix (see keysFor). The player's name is shared.
//
// sessionStorage (this tab):  '<prefix>me'          who this tab is, so a reload rejoins
//                              'gn-places'          who this tab was in each room it has been in lately, in any
//                                                    game (see notePlace), so it comes back to a room as itself
//                              'gn-updated-at'      when this tab last reloaded to update (net.js)
// localStorage (this browser): '<prefix>last'        the last room and when it was last open, for Rejoin buttons
//                                                    (moved: true once the room went on to another game). Every
//                                                    tab of the browser writes it, so it's only ever a guess
//                                                    at who this tab was
//                              '<prefix>host-<CODE>' the host's full game state, so a reload resumes it
//                              '<prefix>host-<CODE>-open'  when the host's page last had that room open (net.js),
//                                                    so a game clock stands still while the room is closed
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
    prefix,
    me: prefix + 'me',
    last: prefix + 'last',
    name: 'gn-name',
    hostPrefix: prefix + 'host-',
    host: (room) => prefix + 'host-' + room,
    hostOpen: (room) => prefix + 'host-' + room + '-open',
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

/**
 * Notes that this browser left its room in a game for another game, with everyone else (see roomToOffer).
 * Given `from` (who this tab was: { room, cid }), only if the browser's last room is that one: another
 * tab may have been in a room of the game since, which is still open.
 */
export function noteMovedOn(keys, from = null) {
  const last = load(local, keys.last);
  if (!last || typeof last !== 'object') return;
  if (from && (last.room !== from.room || last.cid !== from.cid)) return;
  save(local, keys.last, { ...last, moved: true });
}

// ---------------------------------------------------------------- this tab's places

const PLACES = 'gn-places';
const PLACES_MAX = 20; // the latest this many rooms are remembered

/** @returns {Record<string, { cid: string, host: boolean, name: string, at: number }>} */
function places() {
  const all = load(session, PLACES);
  return all && typeof all === 'object' && !Array.isArray(all) ? all : {};
}
const placeKey = (keys, room) => keys.prefix + room;

/**
 * Notes who this tab is in a room (net.js does, whenever it goes into one, and while it's there): its secret
 * token, and whether it hosts. Unlike '<prefix>last', which every tab of the browser writes, this is this
 * tab's alone, and it lasts as the tab moves from game to game, so the tab can come back to a room as itself
 * however many other tabs the browser has open.
 * @param {{ prefix: string }} keys @param {{ cid: string, name: string, room: string | null, host: boolean }} p
 */
export function notePlace(keys, p, now = Date.now()) {
  if (!p || !p.room || !p.cid) return;
  const all = places();
  all[placeKey(keys, p.room)] = { cid: p.cid, host: !!p.host, name: p.name, at: now };
  const kept = Object.entries(all)
    .filter(([, v]) => v && typeof v.at === 'number' && now - v.at < RECENT)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, PLACES_MAX);
  save(session, PLACES, Object.fromEntries(kept));
}

/** Who this tab was in a room of a game, if it was in it in the last 12 hours: { cid, host, name, at }, or null. */
export function placeIn(keys, room, now = Date.now()) {
  const p = places()[placeKey(keys, room)];
  return p && typeof p === 'object' && typeof p.cid === 'string' && typeof p.at === 'number' && now - p.at < RECENT ? p : null;
}

/** The rooms of a game this tab was in during the last 12 hours, newest first: [{ room, cid, host, name, at }]. */
export function placesIn(keys, now = Date.now()) {
  return Object.entries(places())
    .filter(([k]) => k.startsWith(keys.prefix) && /^[A-Z]{5}$/.test(k.slice(keys.prefix.length)))
    .map(([k, p]) => ({ ...p, room: k.slice(keys.prefix.length) }))
    .filter((p) => typeof p.cid === 'string' && typeof p.at === 'number' && now - p.at < RECENT)
    .sort((a, b) => b.at - a.at);
}

/** Forgets this tab's place in a room it left on purpose: coming back, it's someone new. */
export function forgetPlace(keys, room) {
  const all = places();
  if (!Object.hasOwn(all, placeKey(keys, room))) return;
  delete all[placeKey(keys, room)];
  save(session, PLACES, all);
}

// ---------------------------------------------------------------- reading and writing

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
