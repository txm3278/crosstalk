// The site's games: for the home page (Rejoin, joining by code, past games) and for taking a
// room from one game to another.
import { keysFor, local, load, recentRoom } from './storage.js';
import { armed } from './page.js';

/** path: the game's folder; idPrefix: what its PeerJS ids start with (as its main.js passes to startPage). */
export const GAMES = [
  { path: 'crosstalk/', title: 'Crosstalk', idPrefix: 'crosstalk-v1-', keys: keysFor('ct-') },
  { path: 'outrank/', title: 'Outrank', idPrefix: 'outrank-v1-', keys: keysFor('or-') },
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
 * A room this browser hosted in a game tonight (in the last 12 hours) whose game it still has saved:
 * { room, cid }, or null. Taking the room back to that game reopens it, under the same code and as
 * the same host, so the night's scoreboard and the game's memory (Crosstalk's words dealt) carry on,
 * and players whose browsers were in it come back as themselves.
 * @param {ReturnType<typeof keysFor>} keys that game's storage keys
 */
export function roomToReopen(keys, now = Date.now()) {
  const last = recentRoom(keys, now);
  if (!last || !last.host || !isToken(last.cid) || !/^[A-Z]{5}$/.test(last.room)) return null;
  const saved = load(local, keys.host(last.room));
  if (!saved || typeof saved !== 'object' || saved.room !== last.room || !saved.secrets || !Object.hasOwn(saved.secrets, last.cid)) return null;
  return { room: last.room, cid: last.cid };
}

/**
 * Who this browser was in a room of a game, to come back to it as the same player (same seat or
 * team, same scoreboard row): their secret token, or null if this browser wasn't in that room.
 * @param {ReturnType<typeof keysFor>} keys that game's storage keys @param {string} room
 */
export function tokenFor(keys, room) {
  const last = load(local, keys.last);
  // Never the host's own token: the host turns away anyone who says it (a second tab in the host's
  // browser, say). A host who handed the game on and stayed is remembered as a player by then.
  return last && typeof last === 'object' && last.room === room && !last.host && isToken(last.cid) ? last.cid : null;
}
