// The night's standings: one table for the whole evening, every game the room plays included, so
// everyone sees the same standings on their own screen rather than each phone keeping its own tally.
// The host's page keeps it with the game it runs (net.js, as S.night), adds each finished game as the
// page notes its result (records.js), sends it to everyone, and takes it along when the room moves to
// another game (setup.js). Games against the practice bot stay out, as they do in the home page's
// Tonight. Nothing here touches the page or the network, so the tests can use it as it is.
/** @import { Night, Standings, NightRow } from './types.d.ts' */
/** @import { Result } from './records.js' */
import { NIGHT_GAP, isPractice } from './records.js';

export const ROWS_MAX = 40; // people in the table at most
const KEYS_MAX = 300; // the latest results counted, so none is counted twice
const GAMES_MAX = 12;
const COUNT_MAX = 9999;
const GAME = /^[a-z]{1,30}\/$/; // a game's folder, as in GAMES (games.js)

/** A name as the table keeps it: as the rooms clean them, 20 characters at most. */
const cleanName = (s) => (typeof s === 'string' ? s : '').replace(/\s+/g, ' ').trim().slice(0, 20);
/** One row per person, told apart by name with case aside, as each game's scoreboard does (scoreboard.js). */
export const nameKey = (s) => cleanName(s).toLowerCase();
const count = (n) => (Number.isInteger(n) && n > 0 ? Math.min(n, COUNT_MAX) : 0);

/** @returns {Night} */
const emptyNight = (now) => ({ at: now, games: {}, rows: [], keys: [] });

/** Whether a table is tonight's: its last game ended less than NIGHT_GAP ago. A longer break starts another night. */
const isTonight = (night, now) => !!night && now - night.at <= NIGHT_GAP;

/**
 * The table with one more finished game in it, or null if it isn't one to count: a game against the
 * practice bot, one counted already, or a result that isn't whole. A table from another night (see
 * isTonight) gives way to a new one. Everyone who played gets a game; whoever won it gets a win, and
 * when nobody won, everyone gets a draw. A result from before games said who won counts as played.
 * @param {Night | null | undefined} night @param {Result} r @param {number} [now]
 * @returns {Night | null}
 */
export function addToNight(night, r, now = Date.now()) {
  if (!r || typeof r !== 'object' || typeof r.key !== 'string' || !GAME.test(r.game) || !Array.isArray(r.players) || isPractice(r)) return null;
  const base = isTonight(night, now) ? night : emptyNight(now);
  const id = (r.game + r.key).slice(0, 200);
  if (base.keys.includes(id)) return null;
  const names = [...new Map(r.players.map(cleanName).filter(Boolean).map((n) => [nameKey(n), n])).values()];
  if (!names.length) return null;
  const winners = Array.isArray(r.winners) ? new Set(r.winners.map(nameKey).filter(Boolean)) : null;
  const rows = base.rows.map((x) => ({ ...x }));
  for (const name of names) {
    let row = rows.find((x) => nameKey(x.name) === nameKey(name));
    if (!row) {
      if (rows.length >= ROWS_MAX) continue;
      row = { name, played: 0, won: 0, drawn: 0 };
      rows.push(row);
    }
    row.name = name; // as they're called now
    row.played = Math.min(row.played + 1, COUNT_MAX);
    if (winners?.has(nameKey(name))) row.won = Math.min(row.won + 1, row.played);
    else if (winners && !winners.size) row.drawn = Math.min(row.drawn + 1, row.played - row.won);
  }
  const games = { ...base.games, [r.game]: Math.min((base.games[r.game] || 0) + 1, COUNT_MAX) };
  return { at: now, games, rows, keys: [...base.keys, id].slice(-KEYS_MAX) };
}

/**
 * The standings as everyone sees them, from whatever sent them (the host, who could be running changed
 * code): known shapes only, names cut to size, counts that add up. Null for anything that isn't a table.
 * @returns {Standings | null}
 */
export function cleanStandings(x) {
  if (!x || typeof x !== 'object') return null;
  /** @type {Record<string, number>} */
  const games = {};
  if (x.games && typeof x.games === 'object') {
    for (const [g, n] of Object.entries(x.games).slice(0, GAMES_MAX)) if (GAME.test(g) && count(n)) games[g] = count(n);
  }
  /** @type {NightRow[]} */
  const rows = [];
  const seen = new Set();
  for (const r of Array.isArray(x.rows) ? x.rows.slice(0, ROWS_MAX) : []) {
    const name = cleanName(r?.name);
    const played = count(r?.played);
    if (!name || !played || seen.has(nameKey(name))) continue;
    seen.add(nameKey(name));
    const won = Math.min(count(r.won), played);
    rows.push({ name, played, won, drawn: Math.min(count(r.drawn), played - won) });
  }
  return { games, rows };
}

/**
 * A whole table as the host keeps it (saved with the room, handed over with it, or carried to the next
 * room), cleaned as cleanStandings does. Null if it isn't one, or if it's another night's.
 * @returns {Night | null}
 */
export function cleanNight(x, now = Date.now()) {
  if (!x || typeof x !== 'object' || !Number.isFinite(x.at) || !isTonight(x, now)) return null;
  const keys = Array.isArray(x.keys) ? x.keys.filter((k) => typeof k === 'string').map((k) => k.slice(0, 200)).slice(-KEYS_MAX) : [];
  return { at: x.at, ...cleanStandings(x), keys };
}

/**
 * What the host sends everyone: the standings without its own bookkeeping. Null while there's no game in them.
 * @param {Night | null | undefined} night @returns {Standings | null}
 */
export function standingsOf(night) {
  if (!night || !Object.keys(night.games).length) return null;
  return { games: { ...night.games }, rows: night.rows.map((r) => ({ ...r })) };
}

/**
 * The rows in order: most wins first, then most draws, then (as good a night in fewer games) fewest
 * played, then by name.
 * @param {NightRow[]} rows @returns {NightRow[]}
 */
export const ranked = (rows) =>
  [...rows].sort((a, b) => b.won - a.won || b.drawn - a.drawn || a.played - b.played || a.name.localeCompare(b.name));

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/**
 * The night's games in a few words, most played first: "5 games: Crosstalk 3, Outrank 2".
 * @param {Record<string, number>} games @param {(game: string) => string} [titleOf] the game's name from its folder
 */
export function gamesLine(games, titleOf = (g) => g) {
  const list = Object.entries(games).sort((a, b) => b[1] - a[1]);
  const total = list.reduce((n, [, k]) => n + k, 0);
  return `${plural(total, 'game')}: ${list.map(([g, k]) => `${titleOf(g)} ${k}`).join(', ')}`;
}

