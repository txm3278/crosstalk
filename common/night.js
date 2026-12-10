// The night's standings: one table for the whole evening, every game the room plays included, so
// everyone sees the same standings on their own screen rather than each phone keeping its own tally.
// The host's page keeps it with the game it runs (net.js, as S.night), adds each finished game as the
// page notes its result (records.js), sends it to everyone, and takes it along when the room moves to
// another game (setup.js). Games against the practice bot stay out, as they do in the home page's
// Tonight. The table keeps each game it counted (who played, who won), and works its rows out from
// them, so two tables of the same night can be merged without a game counted twice or lost: a room
// reopened later in the evening has one of its own when the night's table comes back to it. Each person's
// row is also kept game by game (`by`), so a win at a game for two can be told from one at a game for ten,
// and a game whose results say how many words each player's team named (Crosstalk's go at the other team's
// words, at the end of each game) adds those up too. Nothing here touches the page or the network, so the
// tests can use it as it is.
/** @import { Night, NightGame, Standings, NightRow } from './types.d.ts' */
/** @import { Result } from './records.js' */
import { NIGHT_GAP, isPractice } from './records.js';

export const ROWS_MAX = 40; // people in the table at most
export const COUNTED_MAX = 300; // the night's latest games kept at most: far more than an evening holds
const PLAYERS_MAX = 24; // names kept for each game: more than any game seats
const KINDS_MAX = 12; // kinds of game in a table from elsewhere
const COUNT_MAX = 9999;
const NAMED_MAX = 99; // words one player's team named in one game, at most: a Crosstalk team has four to name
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
 * How many words each player's team named in a game (records.js's Result's `named`), cleaned: only people who
 * played it, each once, with a whole number. Null when there's none of it.
 * @param {string[]} players the game's players, cleaned @returns {{ name: string, n: number }[] | null}
 */
function cleanNamed(list, players) {
  if (!Array.isArray(list)) return null;
  const played = new Set(players.map(nameKey));
  const out = new Map();
  for (const x of list.slice(0, PLAYERS_MAX)) {
    const name = cleanName(x?.name);
    if (!name || !played.has(nameKey(name)) || out.has(nameKey(name)) || !Number.isInteger(x.n) || x.n < 0) continue;
    out.set(nameKey(name), { name, n: Math.min(x.n, NAMED_MAX) });
  }
  return out.size ? [...out.values()] : null;
}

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
  const named = cleanNamed(x.named, players);
  return { id: x.id.slice(0, 200), game: x.game, players, winners, at: x.at, ...(named ? { named } : {}) };
}

/**
 * The table from the games it counted, in the order they were counted. Everyone who played a game gets
 * a game; whoever won it gets a win, and when nobody won, everyone gets a draw. A result from before games
 * said who won counts as played. A row goes by the name its person had in their latest game. Each game's
 * own rows (`by`) count the same way, with the words each person's team named, for a game that says.
 * @param {NightGame[]} games @param {number} at @returns {Night}
 */
function tableOf(games, at) {
  /** @type {Record<string, number>} */
  const kinds = {};
  /** @type {NightRow[]} */
  const rows = [];
  /** @type {Record<string, NightRow[]>} */
  const by = {};
  /** The person's row in `list`, made if it's new and there's room for it, or null. */
  const rowIn = (list, name) => {
    let row = list.find((x) => nameKey(x.name) === nameKey(name));
    if (!row && list.length < ROWS_MAX) list.push((row = { name, played: 0, won: 0, drawn: 0 }));
    return row || null;
  };
  const tally = (row, name, won, drawn) => {
    row.name = name; // as they're called now
    row.played = Math.min(row.played + 1, COUNT_MAX);
    if (won) row.won = Math.min(row.won + 1, row.played);
    else if (drawn) row.drawn = Math.min(row.drawn + 1, row.played - row.won);
  };
  for (const g of games) {
    kinds[g.game] = Math.min((kinds[g.game] || 0) + 1, COUNT_MAX);
    const winners = g.winners ? new Set(g.winners.map(nameKey)) : null;
    const named = new Map((g.named || []).map((x) => [nameKey(x.name), x.n]));
    for (const name of g.players) {
      const won = !!winners?.has(nameKey(name));
      const drawn = !!winners && !winners.size;
      const row = rowIn(rows, name);
      if (row) tally(row, name, won, drawn);
      const own = rowIn((by[g.game] ??= []), name);
      if (!own) continue;
      tally(own, name, won, drawn);
      if (named.has(nameKey(name))) own.named = Math.min((own.named || 0) + named.get(nameKey(name)), COUNT_MAX);
    }
  }
  return { at, games: kinds, rows, by, counted: games };
}

/**
 * The table with one more finished game in it, or null if it isn't one to count: a game against the
 * practice bot, a result that isn't whole, or one that finished more than NIGHT_GAP ago (a game from an
 * earlier night, noted again: Crosstalk notes a result again when its best-clue vote changes). A game
 * counted already stays counted once: noted again, only the words its teams named can change (each
 * Crosstalk team has its go at the other team's words after the game ends, so after it was counted), and
 * with no change there it's null too. A table from another night (see isTonight) gives way to a new one.
 * @param {Night | null | undefined} night @param {Result} r @param {number} [now]
 * @returns {Night | null}
 */
export function addToNight(night, r, now = Date.now()) {
  if (!r || typeof r !== 'object' || typeof r.key !== 'string' || !GAME.test(r.game) || !Array.isArray(r.players) || isPractice(r)) return null;
  if (Number.isFinite(r.at) && now - r.at > NIGHT_GAP) return null;
  const before = isTonight(night, now) ? night.counted : [];
  const game = counted({ id: r.game + r.key, game: r.game, players: r.players, winners: r.winners, named: r.named, at: now });
  if (!game) return null;
  const i = before.findIndex((g) => g.id === game.id);
  if (i < 0) return tableOf([...before, game].slice(-COUNTED_MAX), now);
  const was = before[i];
  const named = cleanNamed(r.named, was.players);
  if (!named || JSON.stringify(named) === JSON.stringify(was.named || null)) return null;
  const next = [...before];
  next[i] = { ...was, named };
  return tableOf(next, night.at);
}

/**
 * Rows from elsewhere, cleaned: known shapes only, names cut to size, each person once, counts that add up.
 * `named` stays only where it's asked for (a game's own rows), as a whole number.
 * @returns {NightRow[]}
 */
function cleanRows(list, withNamed = false) {
  /** @type {NightRow[]} */
  const rows = [];
  const seen = new Set();
  for (const r of Array.isArray(list) ? list.slice(0, ROWS_MAX) : []) {
    const name = cleanName(r?.name);
    const played = count(r?.played);
    if (!name || !played || seen.has(nameKey(name))) continue;
    seen.add(nameKey(name));
    const won = Math.min(count(r.won), played);
    /** @type {NightRow} */
    const row = { name, played, won, drawn: Math.min(count(r.drawn), played - won) };
    if (withNamed && Number.isInteger(r.named) && r.named >= 0) row.named = Math.min(r.named, COUNT_MAX);
    rows.push(row);
  }
  return rows;
}

/**
 * The standings as everyone sees them, from whatever sent them (the host, who could be running changed
 * code): known shapes only, names cut to size, counts that add up, and rows by game only for games in the
 * table. Null for anything that isn't a table.
 * @returns {Standings | null}
 */
export function cleanStandings(x) {
  if (!x || typeof x !== 'object') return null;
  /** @type {Record<string, number>} */
  const games = {};
  if (x.games && typeof x.games === 'object') {
    for (const [g, n] of Object.entries(x.games).slice(0, KINDS_MAX)) if (GAME.test(g) && count(n)) games[g] = count(n);
  }
  /** @type {Record<string, NightRow[]>} */
  const by = {};
  if (x.by && typeof x.by === 'object') {
    for (const [g, list] of Object.entries(x.by).slice(0, KINDS_MAX)) {
      const rows = Object.hasOwn(games, g) ? cleanRows(list, true) : [];
      if (rows.length) by[g] = rows;
    }
  }
  return { games, rows: cleanRows(x.rows), by };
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
 * it): every game in either, once, in the order they were counted. A game in both keeps the copy that says
 * what more of its players' teams named (the room may have moved on before a team had its go). Either may
 * be null, or another night's (it's left out then). Null if neither is tonight's.
 * @returns {Night | null}
 */
export function mergeNights(a, b, now = Date.now()) {
  const x = cleanNight(a, now);
  const y = cleanNight(b, now);
  if (!x || !y) return x || y;
  const byId = new Map();
  for (const g of [...x.counted, ...y.counted]) {
    const had = byId.get(g.id);
    if (!had || (g.named?.length || 0) > (had.named?.length || 0)) byId.set(g.id, g);
  }
  const games = [...byId.values()].sort((p, q) => p.at - q.at); // the same time: as they came
  return tableOf(games.slice(-COUNTED_MAX), Math.max(x.at, y.at));
}

/**
 * What the host sends everyone: the standings without its own bookkeeping. Null while there's no game in them.
 * @param {Night | null | undefined} night @returns {Standings | null}
 */
export function standingsOf(night) {
  if (!night || !Object.keys(night.games).length) return null;
  const by = Object.fromEntries(Object.entries(night.by || {}).map(([g, rows]) => [g, rows.map((r) => ({ ...r }))]));
  return { games: { ...night.games }, rows: night.rows.map((r) => ({ ...r })), by };
}

/**
 * The rows in order: most wins first, then most draws, then (as good a night in fewer games) fewest
 * played, then by name.
 * @param {NightRow[]} rows @returns {NightRow[]}
 */
export const ranked = (rows) =>
  [...rows].sort((a, b) => b.won - a.won || b.drawn - a.drawn || a.played - b.played || a.name.localeCompare(b.name));

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** What the Named column means, under a table that has one. */
export const NAMED_NOTE = 'Named: how many of the other team’s words their team named at the end of each game.';

/**
 * @typedef {object} StandingsTable one table of the standings, as the standings window and its picture show it
 * @property {string} title '' for the first: the night as a whole (or its only kind of game); otherwise the game's name
 * @property {string} line how many games it's from ('3 games'), or ''
 * @property {string[]} head what each number in a row is, in order: Won, Played, Drawn if anyone drew, and Named
 *   for a game whose results said
 * @property {{ name: string, place: number, cells: number[] }[]} rows in order (see ranked): people with the same
 *   wins, draws and games share a place
 * @property {string} note what a column means, or ''
 */

/**
 * The standings as tables to show. With one kind of game played, that game's table. With more, the night as
 * a whole, then each game's own, most played first, so wins at a game for two and at a game for ten can be
 * told apart. A game whose results said how many words each team named has a Named column.
 * @param {Standings} s @param {(game: string) => string} [titleOf] the game's name from its folder
 * @returns {StandingsTable[]}
 */
export function standingsTables(s, titleOf = (g) => g) {
  const kinds = Object.entries(s.games).sort((a, b) => b[1] - a[1]).map(([g]) => g);
  /** @param {NightRow[]} list @returns {StandingsTable} */
  const table = (title, line, list) => {
    const draws = list.some((r) => r.drawn);
    const named = list.some((r) => r.named !== undefined);
    const head = ['Won', 'Played', ...(draws ? ['Drawn'] : []), ...(named ? ['Named'] : [])];
    const placed = [];
    for (const r of ranked(list)) {
      const prev = placed.at(-1);
      const same = !!prev && prev.r.won === r.won && prev.r.drawn === r.drawn && prev.r.played === r.played;
      placed.push({ r, place: same ? prev.place : placed.length + 1 });
    }
    return {
      title, line, head, note: named ? NAMED_NOTE : '',
      rows: placed.map(({ r, place }) => ({ name: r.name, place, cells: [r.won, r.played, ...(draws ? [r.drawn] : []), ...(named ? [r.named || 0] : [])] })),
    };
  };
  const by = s.by || {};
  if (kinds.length === 1) return [table('', '', by[kinds[0]]?.length ? by[kinds[0]] : s.rows)];
  return [table('', '', s.rows), ...kinds.filter((g) => by[g]?.length).map((g) => table(titleOf(g), plural(s.games[g], 'game'), by[g]))];
}

/**
 * The night's games in a few words, most played first: "5 games: Crosstalk 3, Outrank 2".
 * @param {Record<string, number>} games @param {(game: string) => string} [titleOf] the game's name from its folder
 */
export function gamesLine(games, titleOf = (g) => g) {
  const list = Object.entries(games).sort((a, b) => b[1] - a[1]);
  const total = list.reduce((n, [, k]) => n + k, 0);
  return `${plural(total, 'game')}: ${list.map(([g, k]) => `${titleOf(g)} ${k}`).join(', ')}`;
}
