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

let tally = {}; // the room's votes for the next game, by game's folder (setup.js keeps it up to date)

/** Notes the room's votes for the next game (net.js's 'votes'), for moveRoomBox to show the host. */
export function noteVotes(votes) {
  tally = votes && typeof votes === 'object' ? votes : {};
}

/** How many votes a game has in `votes`: a whole number, 0 for none. */
export const votesFor = (votes, path) => (Number.isInteger(votes?.[path]) && votes[path] > 0 ? votes[path] : 0);

/**
 * The room's votes for the next game as one line, most first, this game's as "same again":
 * "Votes for what’s next: Outrank 3, same again 1". '' while nobody has voted.
 * @param {string} here this game's folder @param {Record<string, number>} [votes]
 */
export function votesLine(here, votes = tally) {
  const parts = GAMES.filter((g) => votesFor(votes, g.path))
    .sort((a, b) => votesFor(votes, b.path) - votesFor(votes, a.path))
    .map((g) => `${g.path === here ? 'same again' : g.title} ${votesFor(votes, g.path)}`);
  return parts.length ? `Votes for what’s next: ${parts.join(', ')}` : '';
}

/** The games with the most votes in `votes` (their folders, in the site's order), or none while nobody has voted. */
export function mostVoted(votes = tally) {
  const top = Math.max(0, ...GAMES.map((g) => votesFor(votes, g.path)));
  return top ? GAMES.filter((g) => votesFor(votes, g.path) === top).map((g) => g.path) : [];
}

/**
 * The game "Pick for us" takes the room to: the one with the most votes, a tie settled at random. A pick
 * made a moment ago (`before`) stands while it's still one of the most voted, so asking again doesn't toss
 * again. '' while nobody has voted.
 * @param {Record<string, number>} votes @param {string} [before] @param {() => number} [rnd]
 */
export function votedPick(votes, before = '', rnd = Math.random) {
  const top = mostVoted(votes);
  if (!top.length) return '';
  return top.includes(before) ? before : top[Math.min(top.length - 1, Math.floor(rnd() * top.length))];
}

/**
 * For the host, between games: a button for each other game, which takes everyone in the room to
 * a new room in that game (setup.js does the moving, on a second click), and under them the room's
 * votes for what's next (see Votes in net.js), so the host picks what the group wants; with a vote in,
 * "Pick for us" beside them, which goes to the game with the most (setup.js: votedPick, a tie settled at
 * random), the same way and on a second click too. Show it to the host only.
 * @param {string} here this game's folder, e.g. 'outrank/'
 * @param {{ key: string, at: number } | null | undefined} arm the page's state.local.arm (two-click confirms)
 * @param {Record<string, number>} [votes] the room's votes, by game; the latest setup.js noted, if not given
 */
export function moveRoomBox(here, arm, votes = tally) {
  const buttons = GAMES.filter((g) => g.path !== here).map((g) => {
    const sure = armed(arm, 'move:' + g.path);
    return `<button class="btn ghost sm" type="button" data-act="move-game" data-game="${g.path}">${sure ? `Sure? Take everyone to ${g.title}` : g.title}</button>`;
  });
  const line = votesLine(here, votes);
  // armed: its first click picked a game (the key says which)
  const picked = arm && typeof arm.key === 'string' && arm.key.startsWith('pick:') && armed(arm, arm.key) ? GAMES.find((g) => 'pick:' + g.path === arm.key) : null;
  const pick = `<button class="btn sm" type="button" data-act="pick-voted" title="Takes everyone to the game with the most votes. A tie is settled at random.">${picked ? `Sure? Take everyone to ${picked.title}` : 'Pick for us'}</button>`;
  return `<div class="moveroom"><span class="mute">Play something else, all together:</span> ${buttons.join(' ')}${line ? `<p class="nextvotes">${line} ${pick}</p>` : ''}</div>`;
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
