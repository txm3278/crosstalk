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
// words, at the end of each game) adds those up too. The table also says which two people won most often on
// the same side (the best pair), and the host can join two names into one person for the night (someone who
// changed their name partway through). Nothing here touches the page or the network, so the tests can use it
// as it is.
/** @import { Night, NightGame, Standings, NightRow, NightJoin, NightJoinAt, NightPair } from './types.d.ts' */
/** @import { Result } from './records.js' */
import { NIGHT_GAP, isPractice, sameAs } from './records.js';

export const ROWS_MAX = 40; // people in the table at most
export const COUNTED_MAX = 300; // the night's latest games kept at most: far more than an evening holds
const PLAYERS_MAX = 24; // names kept for each game: more than any game seats
const KINDS_MAX = 12; // kinds of game in a table from elsewhere
const COUNT_MAX = 9999;
const NAMED_MAX = 99; // words one player's team named in one game, at most: a Crosstalk team has four to name
const GAME = /^[a-z]{1,30}\/$/; // a game's folder, as in GAMES (games.js)
const JOINS_MAX = 40; // names joined into another at once, at most; and as many joins taken back, kept for merging
// A join (or one taken back) dated more than this ahead of the clock of the page that keeps the table is left
// out: no clock is that far out, so a changed host's page made it up. Kept, it would come after every join made
// later (each is dated just after the table's latest, and far enough ahead, a millisecond more changes nothing).
const JOIN_AHEAD = 24 * 3600 * 1000;
// The best pair: the two people who won most often together, on a Crosstalk team or as Outrank partners. One
// win together could be anyone's luck, so it takes PAIR_MIN. Pairs with as many wins together as each other
// are all named, up to PAIRS_SHOWN of them, and then how many more there are.
export const PAIR_MIN = 2;
export const PAIRS_SHOWN = 3;
// The games played on two sides, where everyone who won won together. Whereabouts' winners are whoever tied
// for the most points, each playing for themselves, so they aren't a pair.
export const SIDE_GAMES = ['crosstalk/', 'outrank/'];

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
 * said who won counts as played. A row goes by the name its person had in their latest game, or by the name
 * the host joined it to (see joinNames). Each game's own rows (`by`) count the same way, with the words each
 * person's team named, for a game that says. Two people who won a game on the same side count a win
 * together, for the best pair (see bestPair).
 * @param {NightGame[]} games @param {number} at @param {unknown} joinedList the joins the host made and took
 *   back, cleaned here against the games (see cleanJoined) @param {number} now this page's clock
 * @returns {Night}
 */
function tableOf(games, at, joinedList, now) {
  const joined = cleanJoined(joinedList, games, now);
  const joins = inForce(joined);
  const same = sameAs(joins);
  /** The people in a list of names, each once, by the name they count as. */
  const people = (names) => namesIn(names.map(same));
  /** @type {Record<string, number>} */
  const kinds = {};
  /** @type {NightRow[]} */
  const rows = [];
  /** @type {Record<string, NightRow[]>} */
  const by = {};
  /** @type {Map<string, { a: string, b: string, n: number }>} each two people's wins together, by their names' keys */
  const pairs = new Map();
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
    const players = people(g.players);
    const winners = g.winners ? new Set(people(g.winners).map(nameKey)) : null;
    const named = new Map((g.named || []).map((x) => [nameKey(same(x.name)), x.n]));
    for (const name of players) {
      const won = !!winners?.has(nameKey(name));
      const drawn = !!winners && !winners.size;
      const row = rowIn(rows, name);
      if (row) tally(row, name, won, drawn);
      const own = rowIn((by[g.game] ??= []), name);
      if (!own) continue;
      tally(own, name, won, drawn);
      if (named.has(nameKey(name))) own.named = Math.min((own.named || 0) + named.get(nameKey(name)), COUNT_MAX);
    }
    if (!winners || winners.size < 2 || !SIDE_GAMES.includes(g.game)) continue;
    const won = players.filter((p) => winners.has(nameKey(p))).sort((p, q) => (nameKey(p) < nameKey(q) ? -1 : 1));
    for (let i = 0; i < won.length; i++) {
      for (let j = i + 1; j < won.length; j++) {
        const k = `${nameKey(won[i])}\n${nameKey(won[j])}`;
        pairs.set(k, { a: won[i], b: won[j], n: Math.min((pairs.get(k)?.n || 0) + 1, COUNT_MAX) });
      }
    }
  }
  /** @type {Night} */
  const night = { at, games: kinds, rows, by, counted: games };
  if (joined.length) night.joined = joined;
  if (joins.length) night.joins = joins;
  const pair = bestPair([...pairs.values()], rows);
  if (pair) night.pair = pair;
  return night;
}

/**
 * The best pair, from each two people's wins together: the pairs with the most, if that's PAIR_MIN or more,
 * in order of their names, each pair's names in order too, as their rows spell them. Only people with a row
 * (see ROWS_MAX). Null when no two people won together often enough.
 * @param {{ a: string, b: string, n: number }[]} all @param {NightRow[]} rows @returns {NightPair | null}
 */
function bestPair(all, rows) {
  const row = new Map(rows.map((r) => [nameKey(r.name), r.name]));
  const known = all.filter((p) => row.has(nameKey(p.a)) && row.has(nameKey(p.b)));
  const wins = known.reduce((most, p) => Math.max(most, p.n), 0);
  if (wins < PAIR_MIN) return null;
  /** @type {[string, string][]} */
  const top = known.filter((p) => p.n === wins).map((p) => {
    const [a, b] = [row.get(nameKey(p.a)), row.get(nameKey(p.b))].sort((x, y) => x.localeCompare(y));
    return [a, b];
  });
  top.sort((p, q) => p[0].localeCompare(q[0]) || p[1].localeCompare(q[1]));
  return { names: top.slice(0, PAIRS_SHOWN), wins, more: Math.max(0, top.length - PAIRS_SHOWN) };
}

// ---------------------------------------------------------------- the same person under two names

// Someone who changed their name during the evening has a row under each. The host can join the two, so one
// name counts as the other for the rest of the night, for everyone (as the home page's joins do for head to
// head on one device: records.js). The table keeps each join with when it was made, and each one taken back
// (with `as` empty) with when, the latest for each name, so two tables of the night can be merged without
// losing a join or bringing back one that was taken back. Two names that played in the same game are two
// people: joining them is refused, and a join goes if a game with both names comes in later.

/** The joins in force (not taken back), as everyone is sent them. @param {NightJoinAt[]} joined @returns {NightJoin[]} */
const inForce = (joined) => joined.filter((j) => j.as).map((j) => ({ name: j.name, as: j.as }));

/**
 * Whether two names (as `same` counts them: see sameAs in records.js) both played in one of `games`.
 * @param {NightGame[]} games @param {(name: string) => string} same
 */
function together(games, same, a, b) {
  const x = nameKey(same(a)), y = nameKey(same(b));
  return games.some((g) => {
    const keys = new Set(g.players.map((n) => nameKey(same(n))));
    return keys.has(x) && keys.has(y);
  });
}

/**
 * The joins a table keeps, cleaned (they may come from a saved room, or another host): the latest for each
 * name, each with a time no more than JOIN_AHEAD past `now`, in the order they were made; at most JOINS_MAX
 * in force and as many taken back. A join is left out if it would lead back round to its own name, or if its
 * two names, as the joins before it count them, played in one of `games`.
 * @param {unknown} list @param {NightGame[]} games @param {number} now @returns {NightJoinAt[]}
 */
function cleanJoined(list, games, now) {
  /** @type {Map<string, NightJoinAt>} */
  const latest = new Map();
  for (const j of Array.isArray(list) ? list : []) {
    const name = cleanName(j?.name);
    if (!name || !Number.isFinite(j.at) || j.at > now + JOIN_AHEAD) continue;
    const as = nameKey(j.as) === nameKey(name) ? '' : cleanName(j.as);
    const had = latest.get(nameKey(name));
    // the later wins; at the same time, a join taken back (then the name first in the alphabet), so the order two tables come in doesn't matter
    if (!had || j.at > had.at || (j.at === had.at && as < had.as)) latest.set(nameKey(name), { name, as, at: j.at });
  }
  const order = [...latest.values()].sort((p, q) => p.at - q.at || (nameKey(p.name) < nameKey(q.name) ? -1 : 1));
  const kept = [...order.filter((j) => j.as).slice(-JOINS_MAX), ...order.filter((j) => !j.as).slice(-JOINS_MAX)];
  /** @type {NightJoinAt[]} */
  const out = [];
  for (const j of order.filter((x) => kept.includes(x))) {
    if (j.as) {
      const same = sameAs(inForce(out));
      if (nameKey(same(j.as)) === nameKey(j.name) || together(games, same, j.name, j.as)) continue;
    }
    out.push(j);
  }
  return out;
}

/** A time for the next join or join taken back: now, or just after the table's latest, if that's later (another host's clock). */
const nextAt = (night, now) => Math.max(now, ...(night.joined || []).map((j) => j.at + 1));

/** The name `name` counts as in the table, through the host's joins: its own, if it isn't joined to anyone. @param {Night} night */
export const countsAs = (night, name) => sameAs(night.joins || [])(cleanName(name));

/**
 * The table with `name` counting as `as` from now on (and with it any name that counted as `name`), for the
 * whole room: their rows become one, under `as`. Or, to tell the host, why not: they're one person already,
 * either isn't in the table, or they played in the same game, which makes them two people.
 * @param {Night} night @param {string} name @param {string} as @param {number} [now] @returns {Night | string}
 */
export function joinNames(night, name, as, now = Date.now()) {
  const a = cleanName(name), b = cleanName(as);
  if (!a || !b || nameKey(a) === nameKey(b)) return 'Pick two different names.';
  const same = sameAs(night.joins || []);
  const from = same(a), to = same(b);
  if (nameKey(from) === nameKey(to)) return `${a} and ${b} count as one person already.`;
  const known = new Set(night.rows.map((r) => nameKey(r.name)));
  if (!known.has(nameKey(from)) || !known.has(nameKey(to))) return 'Pick two names from tonight’s standings.';
  if (together(night.counted, same, from, to)) return `${from} and ${to} played in the same game, so they must be two different people.`;
  if ((night.joins || []).length >= JOINS_MAX) return 'That’s as many names as can be joined in one night.';
  return tableOf(night.counted, night.at, [...(night.joined || []), { name: from, as: to, at: nextAt(night, now) }], now);
}

/**
 * The table with `name` a person of their own again (any name that counted as it still does), or null if
 * it doesn't count as anyone else.
 * @param {Night} night @param {string} name @param {number} [now] @returns {Night | null}
 */
export function unjoinName(night, name, now = Date.now()) {
  const j = (night.joins || []).find((x) => nameKey(x.name) === nameKey(name));
  if (!j) return null;
  return tableOf(night.counted, night.at, [...(night.joined || []), { name: j.name, as: '', at: nextAt(night, now) }], now);
}

/**
 * The table with one more finished game in it, or null if it isn't one to count: a game against the
 * practice bot, a result that isn't whole, or one that finished more than NIGHT_GAP ago (a game from an
 * earlier night, noted again: Crosstalk notes a result again when its best-clue vote changes). A game
 * counted already stays counted once: noted again, only the words its teams named can change (each
 * Crosstalk team has its go at the other team's words after the game ends, so after it was counted), and
 * with no change there it's null too. A table from another night (see isTonight) gives way to a new one,
 * its joins with it. The names the host joined count as one person in the new game too.
 * @param {Night | null | undefined} night @param {Result} r @param {number} [now]
 * @returns {Night | null}
 */
export function addToNight(night, r, now = Date.now()) {
  if (!r || typeof r !== 'object' || typeof r.key !== 'string' || !GAME.test(r.game) || !Array.isArray(r.players) || isPractice(r)) return null;
  if (Number.isFinite(r.at) && now - r.at > NIGHT_GAP) return null;
  const tonight = isTonight(night, now);
  const before = tonight ? night.counted : [];
  const game = counted({ id: r.game + r.key, game: r.game, players: r.players, winners: r.winners, named: r.named, at: now });
  if (!game) return null;
  const i = before.findIndex((g) => g.id === game.id);
  if (i < 0) return tableOf([...before, game].slice(-COUNTED_MAX), now, tonight ? night.joined : [], now);
  const was = before[i];
  const named = cleanNamed(r.named, was.players);
  if (!named || JSON.stringify(named) === JSON.stringify(was.named || null)) return null;
  const next = [...before];
  next[i] = { ...was, named };
  return tableOf(next, night.at, night.joined, now);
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
 * Joins in standings from elsewhere, cleaned: each name joined once, at most JOINS_MAX. As the host's are,
 * each must count as someone in the table (`rows`), through the joins, and have no row of its own; a loop
 * (Ana as Bo, Bo as Ana) has neither, so it's left out too.
 * @param {NightRow[]} rows @returns {NightJoin[]}
 */
function cleanJoins(list, rows) {
  if (!Array.isArray(list)) return [];
  const row = new Set(rows.map((r) => nameKey(r.name)));
  /** @type {NightJoin[]} */
  const out = [];
  const seen = new Set();
  for (const j of list.slice(0, JOINS_MAX)) {
    const name = cleanName(j?.name), as = cleanName(j?.as);
    if (!name || !as || nameKey(name) === nameKey(as) || seen.has(nameKey(name)) || row.has(nameKey(name))) continue;
    seen.add(nameKey(name));
    out.push({ name, as });
  }
  const same = sameAs(out);
  return out.filter((j) => row.has(nameKey(same(j.name))));
}

/**
 * The best pair in standings from elsewhere, cleaned, or null: at most PAIRS_SHOWN pairs, each of two
 * people in the table (`rows`, whose spelling they take), each pair once, with PAIR_MIN wins together or
 * more, and no more wins together than either has wins.
 * @param {NightRow[]} rows @returns {NightPair | null}
 */
function cleanPair(p, rows) {
  if (!p || typeof p !== 'object' || !Array.isArray(p.names)) return null;
  const wins = count(p.wins);
  if (wins < PAIR_MIN) return null;
  const row = new Map(rows.map((r) => [nameKey(r.name), r]));
  /** @type {[string, string][]} */
  const names = [];
  const seen = new Set();
  for (const two of p.names.slice(0, PAIRS_SHOWN)) {
    if (!Array.isArray(two) || two.length !== 2) continue;
    const a = row.get(nameKey(two[0])), b = row.get(nameKey(two[1]));
    if (!a || !b || a === b || a.won < wins || b.won < wins) continue;
    const k = [nameKey(a.name), nameKey(b.name)].sort().join('\n');
    if (seen.has(k)) continue;
    seen.add(k);
    names.push([a.name, b.name]);
  }
  if (!names.length) return null;
  return { names, wins, more: Number.isInteger(p.more) && p.more > 0 ? Math.min(p.more, COUNT_MAX) : 0 };
}

/**
 * The standings as everyone sees them, from whatever sent them (the host, who could be running changed
 * code): known shapes only, names cut to size, counts that add up, rows by game only for games in the
 * table, and joins and the best pair only for people in it. Null for anything that isn't a table.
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
  const rows = cleanRows(x.rows);
  /** @type {Standings} */
  const out = { games, rows, by };
  const joins = cleanJoins(x.joins, rows);
  if (joins.length) out.joins = joins;
  const pair = cleanPair(x.pair, rows);
  if (pair) out.pair = pair;
  return out;
}

/**
 * A whole table as the host keeps it (saved with the room, handed over with it, or carried to the next
 * room): its games cleaned (each once), its joins cleaned against them, and its rows worked out from them
 * again, so they can't disagree. Null if it isn't one, or if it's another night's.
 * @returns {Night | null}
 */
export function cleanNight(x, now = Date.now()) {
  if (!x || typeof x !== 'object' || !Number.isFinite(x.at) || !isTonight(x, now)) return null;
  const byId = new Map();
  for (const g of Array.isArray(x.counted) ? x.counted.slice(-COUNTED_MAX).map(counted) : []) if (g && !byId.has(g.id)) byId.set(g.id, g);
  return tableOf([...byId.values()], x.at, Array.isArray(x.joined) ? x.joined.slice(-4 * JOINS_MAX) : [], now);
}

/**
 * Two tables of the same night as one (a room reopened has its own table when the night's comes back to
 * it): every game in either, once, in the order they were counted. A game in both keeps the copy that says
 * what more of its players' teams named (the room may have moved on before a team had its go). For each name,
 * the latest of its joins in either (or the join taken back) counts. Either may be null, or another night's
 * (it's left out then). Null if neither is tonight's.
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
  return tableOf(games.slice(-COUNTED_MAX), Math.max(x.at, y.at), [...(x.joined || []), ...(y.joined || [])], now);
}

/**
 * What the host sends everyone: the standings without its own bookkeeping (the games counted, and the joins
 * taken back). Null while there's no game in them.
 * @param {Night | null | undefined} night @returns {Standings | null}
 */
export function standingsOf(night) {
  if (!night || !Object.keys(night.games).length) return null;
  const by = Object.fromEntries(Object.entries(night.by || {}).map(([g, rows]) => [g, rows.map((r) => ({ ...r }))]));
  /** @type {Standings} */
  const s = { games: { ...night.games }, rows: night.rows.map((r) => ({ ...r })), by };
  if (night.joins?.length) s.joins = night.joins.map((j) => ({ name: j.name, as: j.as }));
  if (night.pair) s.pair = { names: night.pair.names.map(([a, b]) => [a, b]), wins: night.pair.wins, more: night.pair.more };
  return s;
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
 * The best pair in a line, or '' for none: "Best pair tonight: Ana and Bo, with 3 wins together". Pairs
 * with as many wins together are all named, and how many more there are past PAIRS_SHOWN.
 * @param {NightPair | null | undefined} p
 */
export function pairLine(p) {
  if (!p?.names?.length) return '';
  const pairs = p.names.map(([a, b]) => `${a} and ${b}`);
  if (pairs.length === 1 && !p.more) return `Best pair tonight: ${pairs[0]}, with ${p.wins} wins together`;
  if (p.more) pairs.push(`and ${plural(p.more, 'more pair')}`);
  return `Best pairs tonight, with ${p.wins} wins together each: ${pairs.join('; ')}`;
}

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
