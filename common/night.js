// The night's standings: one table for the whole evening, every game the room plays included, so
// everyone sees the same standings on their own screen rather than each phone keeping its own tally.
// The host's page keeps it with the game it runs (net.js, as S.night), adds each finished game as the
// page notes its result (records.js), sends it to everyone, and takes it along when the room moves to
// another game (setup.js). Games against the practice bot stay out, as they do in the home page's
// Tonight. The table keeps each game it counted (who played, who won), and works its rows out from
// them, so two tables of the same night can be merged without a game counted twice or lost: a room
// reopened later in the evening has one of its own when the night's table comes back to it. Nothing
// here touches the page or the network, so the tests can use it as it is.
/** @import { Night, NightGame, Standings, NightRow } from './types.d.ts' */
/** @import { Result } from './records.js' */
import { NIGHT_GAP, isPractice } from './records.js';

export const ROWS_MAX = 40; // people in the table at most
export const COUNTED_MAX = 300; // the night's latest games kept at most: far more than an evening holds
const PLAYERS_MAX = 24; // names kept for each game: more than any game seats
const KINDS_MAX = 12; // kinds of game in a table from elsewhere
const COUNT_MAX = 9999;
const GAME = /^[a-z]{1,30}\/$/; // a game's folder, as in GAMES (games.js)

/** A name as the table keeps it: as the rooms clean them, 20 characters at most. */
const cleanName = (s) => (typeof s === 'string' ? s : '').replace(/\s+/g, ' ').trim().slice(0, 20);
/** One row per person, told apart by name with case aside, as each game's scoreboard does (scoreboard.js). */
export const nameKey = (s) => cleanName(s).toLowerCase();
const count = (n) => (Number.isInteger(n) && n > 0 ? Math.min(n, COUNT_MAX) : 0);
/** Names, cleaned, each person once (by nameKey), the empty ones left out. */
const namesIn = (list) => [...new Map(list.map(cleanName).filter(Boolean).map((n) => [nameKey(n), n])).values()];

/** Whether a table is tonight's: its last game ended less than NIGHT_GAP ago. A longer break starts another night. */
const isTonight = (night, now) => !!night && now - night.at <= NIGHT_GAP;

/**
 * One counted game as the table keeps it, cleaned (it may come from a saved room, or from another host), or
 * null if it isn't one: it needs its id, its game, someone who played it and the time it was counted.
 * `winners` is null for a result from before games said who won.
 * @returns {NightGame | null}
 */
function counted(x) {
  if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !x.id || !GAME.test(x.game) || !Array.isArray(x.players) || !Number.isFinite(x.at)) return null;
  const players = namesIn(x.players).slice(0, PLAYERS_MAX);
  if (!players.length) return null;
  const winners = Array.isArray(x.winners) ? namesIn(x.winners).slice(0, PLAYERS_MAX) : null;
  return { id: x.id.slice(0, 200), game: x.game, players, winners, at: x.at };
}

/**
 * The table from the games it counted, in the order they were counted. Everyone who played a game gets
 * a game; whoever won it gets a win, and when nobody won, everyone gets a draw. A result from before games
 * said who won counts as played. A row goes by the name its person had in their latest game.
 * @param {NightGame[]} games @param {number} at @returns {Night}
 */
function tableOf(games, at) {
  /** @type {Record<string, number>} */
  const kinds = {};
  /** @type {NightRow[]} */
  const rows = [];
  for (const g of games) {
    kinds[g.game] = Math.min((kinds[g.game] || 0) + 1, COUNT_MAX);
    const winners = g.winners ? new Set(g.winners.map(nameKey)) : null;
    for (const name of g.players) {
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
  }
  return { at, games: kinds, rows, counted: games };
}

/**
 * The table with one more finished game in it, or null if it isn't one to count: a game against the
 * practice bot, one counted already, a result that isn't whole, or one that finished more than NIGHT_GAP
 * ago (a game from an earlier night, noted again: Crosstalk notes a result again when its best-clue vote
 * changes). A table from another night (see isTonight) gives way to a new one.
 * @param {Night | null | undefined} night @param {Result} r @param {number} [now]
 * @returns {Night | null}
 */
export function addToNight(night, r, now = Date.now()) {
  if (!r || typeof r !== 'object' || typeof r.key !== 'string' || !GAME.test(r.game) || !Array.isArray(r.players) || isPractice(r)) return null;
  if (Number.isFinite(r.at) && now - r.at > NIGHT_GAP) return null;
  const before = isTonight(night, now) ? night.counted : [];
  const game = counted({ id: r.game + r.key, game: r.game, players: r.players, winners: r.winners, at: now });
  if (!game || before.some((g) => g.id === game.id)) return null;
  return tableOf([...before, game].slice(-COUNTED_MAX), now);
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
    for (const [g, n] of Object.entries(x.games).slice(0, KINDS_MAX)) if (GAME.test(g) && count(n)) games[g] = count(n);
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
 * room): its games cleaned (each once), and its rows worked out from them again, so they can't disagree.
 * Null if it isn't one, or if it's another night's.
 * @returns {Night | null}
 */
export function cleanNight(x, now = Date.now()) {
  if (!x || typeof x !== 'object' || !Number.isFinite(x.at) || !isTonight(x, now)) return null;
  const byId = new Map();
  for (const g of Array.isArray(x.counted) ? x.counted.slice(-COUNTED_MAX).map(counted) : []) if (g && !byId.has(g.id)) byId.set(g.id, g);
  return tableOf([...byId.values()], x.at);
}

/**
 * Two tables of the same night as one (a room reopened has its own table when the night's comes back to
 * it): every game in either, once, in the order they were counted. Either may be null, or another night's
 * (it's left out then). Null if neither is tonight's.
 * @returns {Night | null}
 */
export function mergeNights(a, b, now = Date.now()) {
  const x = cleanNight(a, now);
  const y = cleanNight(b, now);
  if (!x || !y) return x || y;
  const byId = new Map();
  for (const g of [...x.counted, ...y.counted]) if (!byId.has(g.id)) byId.set(g.id, g);
  const games = [...byId.values()].sort((p, q) => p.at - q.at); // the same time: as they came
  return tableOf(games.slice(-COUNTED_MAX), Math.max(x.at, y.at));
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
