// The site's games: for the home page (Rejoin, joining by code, past games) and for taking a
// room from one game to another.
import { keysFor, local, load, recentRoom, placeIn, placesIn } from './storage.js';
import { armed } from './page.js';

/** path: the game's folder; idPrefix: what its PeerJS ids start with (as its main.js passes to startPage). */
export const GAMES = [
  { path: 'crosstalk/', title: 'Crosstalk', idPrefix: 'crosstalk-v1-', keys: keysFor('ct-') },
  { path: 'outrank/', title: 'Outrank', idPrefix: 'outrank-v1-', keys: keysFor('or-') },
  { path: 'whereabouts/', title: 'Whereabouts', idPrefix: 'whereabouts-v1-', keys: keysFor('wa-') },
];

/**
 * For the host, between games: a button for each other game, which takes everyone in the room to
 * a new room in that game (setup.js does the moving, on a second click). Show it to the host only.
 * @param {string} here this game's folder, e.g. 'outrank/'
 * @param {{ key: string, at: number } | null | undefined} arm the page's state.local.arm (two-click confirms)
 */
export function moveRoomBox(here, arm) {
  const buttons = GAMES.filter((g) => g.path !== here).map((g) => {
    const sure = armed(arm, 'move:' + g.path);
    return `<button class="btn ghost sm" type="button" data-act="move-game" data-game="${g.path}">${sure ? `Sure? Take everyone to ${g.title}` : g.title}</button>`;
  });
  return `<div class="moveroom"><span class="mute">Play something else, all together:</span> ${buttons.join(' ')}</div>`;
}

const TOKEN = /^[A-Za-z0-9]{8,40}$/; // a player's secret token, as net.js checks it
const isToken = (t) => typeof t === 'string' && TOKEN.test(t);

/**
 * Whether this browser still has the game of a room saved, with `cid` as one of its players, so the room
 * can be opened again as it was, by that player as its host.
 * @param {ReturnType<typeof keysFor>} keys that game's storage keys @param {string} room @param {string} cid
 */
export function reopenable(keys, room, cid) {
  if (!isToken(cid) || typeof room !== 'string' || !/^[A-Z]{5}$/.test(room)) return false;
  const saved = load(local, keys.host(room));
  return !!saved && typeof saved === 'object' && saved.room === room && !!saved.secrets && Object.hasOwn(saved.secrets, cid);
}

/**
 * A room hosted in a game tonight (in the last 12 hours) whose game this browser still has saved:
 * { room, cid }, or null. Taking the room back to that game reopens it, under the same code and as
 * the same host, so the night's scoreboard and the game's memory (Crosstalk's words dealt) carry on,
 * and players whose browsers were in it come back as themselves.
 * A room this tab hosted comes first (see notePlace in storage.js). Otherwise, the browser's last room
 * in that game, but only one it left by moving on with everyone (setup.js marks it moved): another tab
 * may be hosting the browser's last room right now.
 * @param {ReturnType<typeof keysFor>} keys that game's storage keys
 */
export function roomToReopen(keys, now = Date.now()) {
  for (const p of placesIn(keys, now)) if (p.host && reopenable(keys, p.room, p.cid)) return { room: p.room, cid: p.cid };
  const last = recentRoom(keys, now);
  if (!last || !last.host || !last.moved || !reopenable(keys, last.room, last.cid)) return null;
  return { room: last.room, cid: last.cid };
}

/**
 * Who this tab was in a room of a game, to come back to it as the same player (same seat or team, same
 * scoreboard row): their secret token, or null if it wasn't in that room. A tab that wasn't can still be
 * the browser's last player in that room, if the name is the same: a tab opened afresh, say. Another tab of
 * the same browser may be in that room as someone else, which the name tells apart.
 * @param {ReturnType<typeof keysFor>} keys that game's storage keys @param {string} room
 * @param {string} [name] the name this tab is going in under
 */
export function tokenFor(keys, room, name = '') {
  // Never the host's own token: the host turns away anyone who says it (a second tab in the host's
  // browser, say). A host who handed the game on and stayed is remembered as a player by then.
  const mine = placeIn(keys, room);
  if (mine) return !mine.host && isToken(mine.cid) ? mine.cid : null;
  const last = load(local, keys.last);
  if (!last || typeof last !== 'object' || last.room !== room || last.host || !isToken(last.cid)) return null;
  return name && last.name === name ? last.cid : null;
}
