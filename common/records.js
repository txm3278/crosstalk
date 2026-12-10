// This browser's record of the games it saw finish, kept across nights and rooms, for the home
// page's card of past games, its export, the summary of tonight's games, and your record against
// each friend (head to head). Each game's page notes a result when the view of a finished game
// arrives; noting the same game again only updates who won and its highlight (see noteResult). The
// host's page also adds each result to the night's standings, which the whole room sees (onNoted).
import { local, load, save } from './storage.js';

const KEY = 'gn-results';
export const MAX_RESULTS = 500; // the oldest go past this

/**
 * @typedef {object} Result
 * @property {string} game the game's folder, as in GAMES (games.js): 'crosstalk/', 'outrank/' or 'whereabouts/'
 * @property {string} key the same every time this finished game's view arrives (a reload, a rebuild),
 *   and different for the next game in the same room: for example the room code plus a game number
 * @property {string} room
 * @property {'won' | 'lost' | 'draw' | 'watched'} outcome for the person using this browser
 * @property {string} summary one plain line about how it ended, such as "Red 13, Black 9"
 * @property {string[]} players the names of everyone who played, this browser's player included
 * @property {number} [at] when it finished, on this browser's clock (noteResult fills it in)
 * @property {boolean} [practice] a game against the practice bot: tallied apart from games against people
 * @property {string[]} [winners] the names of whoever won ([] for a draw), for the night's summary
 * @property {Highlight} [highlight] the game's moment worth retelling, for the night's summary
 * @property {string} [me] the name this browser's player went by in it (noteResult fills it in from
 *   playingAs), so head to head can tell them from the others; results noted before it have none
 * @property {{ name: string, n: number }[]} [named] in Crosstalk, how many of the other team's words each
 *   player's team named at the end of the game, once it has had its go, for tonight's standings (night.js)
 */

/**
 * @typedef {object} Highlight
 * @property {'clue' | 'comeback' | 'outsider'} kind a clue to remember (Crosstalk), a game won from behind (Outrank), or an
 *   outsider who named the place (Whereabouts)
 * @property {string} text one plain line, such as "“orbit” by Cy, for railway" or "Ana came back from 5 spaces down"
 * @property {number} size how big a moment it is, to pick the night's best: a clue's votes, the spaces made up, the seconds to spare
 */

const OUTCOMES = ['won', 'lost', 'draw', 'watched'];
const valid = (r) => !!r && typeof r.game === 'string' && typeof r.key === 'string' && OUTCOMES.includes(r.outcome);

let self = ''; // the name this tab's player goes by in the room on screen (setup.js says, with every view)
/** Notes the name this tab's player goes by in the game on screen, to keep with the results noted (head to head). */
export function playingAs(name) {
  self = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, 20) : '';
}

/** @type {Set<(r: Result) => void>} */
const listeners = new Set();
/**
 * Runs `fn` with every result noted from now on, new or noted again, as it's kept (setup.js: the host
 * adds it to the night's standings). Returns a function that stops it.
 * @param {(r: Result) => void} fn
 */
export function onNoted(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const tell = (r) => {
  for (const fn of listeners) {
    try {
      fn(r);
    } catch (e) {
      console.warn('a result’s listener failed', e);
    }
  }
};

/** Every result kept, newest first. @returns {Result[]} */
export function results() {
  const list = load(local, KEY);
  return Array.isArray(list) ? list.filter(valid) : [];
}

/**
 * Whether this tab saw a game end, going from the game under way to its result. Someone who joins a
 * room on its result screen didn't play or watch that game, so it isn't one of their games.
 * @param {{ room: string, phase: string } | null | undefined} before the view before
 * @param {{ room: string, phase: string } | null | undefined} after the view now
 */
export const sawItEnd = (before, after) =>
  !!before && !!after && before.room === after.room && before.phase !== 'lobby' && before.phase !== 'over' && after.phase === 'over';

const HIGHLIGHT_KINDS = ['clue', 'comeback', 'outsider'];

/** A highlight as it's kept, or null if it isn't a whole one. @returns {Highlight | null} */
function cleanHighlight(h) {
  if (!h || typeof h !== 'object' || !HIGHLIGHT_KINDS.includes(h.kind) || typeof h.text !== 'string' || !h.text.trim()) return null;
  return { kind: h.kind, text: h.text.trim().slice(0, 200), size: Number.isFinite(h.size) ? h.size : 0 };
}

/** What each team named, as it's kept: a name and a whole number for each player, or null. */
function cleanNamed(list) {
  if (!Array.isArray(list)) return null;
  const out = list.filter((x) => x && typeof x.name === 'string' && Number.isInteger(x.n) && x.n >= 0).slice(0, 40)
    .map((x) => ({ name: x.name.slice(0, 20), n: Math.min(x.n, 99) }));
  return out.length ? out : null;
}

/**
 * `kept` with what `r` says about who won, the game's highlight and what each team named. A result without
 * winners, a highlight or named words leaves the ones kept alone; `highlight: null` takes the kept one away.
 */
function withDetails(kept, r) {
  const next = { ...kept };
  if (Array.isArray(r.winners)) next.winners = r.winners.map(String);
  const named = cleanNamed(r.named);
  if (named) next.named = named;
  if (r.highlight !== undefined) {
    const h = cleanHighlight(r.highlight);
    if (h) next.highlight = h;
    else delete next.highlight;
  }
  return next;
}

/**
 * Keeps a finished game's result. If this browser already has it, only who won, its highlight and what
 * each team named can change (Crosstalk's best clue moves as the votes come in, and each team has its go
 * at the other team's words after the game); when it ended and how it went for this browser's player stay
 * as they were first noted.
 * @param {Result} r @param {number} [now] @returns {boolean} whether it was new
 */
export function noteResult(r, now = Date.now()) {
  if (!valid(r)) return false;
  const list = results();
  const i = list.findIndex((x) => x.game === r.game && x.key === r.key);
  if (i >= 0) {
    const next = withDetails(list[i], r);
    if (JSON.stringify(next) !== JSON.stringify(list[i])) {
      list[i] = next;
      save(local, KEY, list);
    }
    tell(next);
    return false;
  }
  const me = typeof r.me === 'string' && r.me.trim() ? r.me.trim().slice(0, 20) : self;
  const kept = withDetails({
    game: r.game, key: r.key, room: String(r.room || ''), outcome: r.outcome,
    summary: String(r.summary || ''), players: (r.players || []).map(String), at: r.at ?? now,
    ...(r.practice === true ? { practice: true } : {}),
    ...(me ? { me } : {}),
  }, r);
  save(local, KEY, [kept, ...list].slice(0, MAX_RESULTS));
  tell(kept);
  return true;
}

/**
 * Whether a result is a game against the practice bot. Results noted before games said so in
 * `practice` have " (practice)" at the end of their summary instead.
 * @param {Result} r
 */
export const isPractice = (r) => r.practice === true || / \(practice\)$/.test(r.summary || '');

/**
 * Counts for each game in `list`, in the order the games first appear (newest first): played counts
 * games this browser's player was in; watched ones are counted apart. Games against the practice bot
 * get a count of their own (practice: true), after the same game's games against people.
 * @param {Result[]} list
 * @returns {{ game: string, practice: boolean, played: number, won: number, lost: number, draw: number, watched: number }[]}
 */
export function resultsSummary(list) {
  const by = new Map(); // game → [against people, against the bot]
  for (const r of list) {
    if (!by.has(r.game)) by.set(r.game, [null, null]);
    const practice = isPractice(r);
    const pair = by.get(r.game);
    const s = (pair[+practice] ??= { game: r.game, practice, played: 0, won: 0, lost: 0, draw: 0, watched: 0 });
    s[r.outcome]++;
    if (r.outcome !== 'watched') s.played++;
  }
  return [...by.values()].flat().filter(Boolean);
}

// A spreadsheet treats a cell that starts with one of these as a formula. Player names come from other
// people, so such a cell gets a leading apostrophe and opens as plain text.
const FORMULA = /^[=+\-@\t\r]/;
const cell = (v) => {
  let s = String(v ?? '');
  if (FORMULA.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * The day as this device's calendar has it, as "2026-12-09", for a saved file's name. Not toISOString(),
 * whose day is the one in UTC: a file saved on an evening in America would be named after tomorrow.
 * @param {Date} [d]
 */
export const localDay = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Every result as a CSV file's text, newest first, for the home page's Export button.
 * @param {Result[]} list @param {(game: string) => string} [titleOf] the game's name from its folder
 */
export function resultsCsv(list, titleOf = (g) => g) {
  const rows = [['Date', 'Game', 'Room', 'Outcome', 'Practice', 'Summary', 'Players', 'Winners']];
  for (const r of list) {
    rows.push([
      new Date(r.at).toISOString(), titleOf(r.game), r.room, r.outcome, isPractice(r) ? 'yes' : '', r.summary,
      (r.players || []).join('; '), (r.winners || []).join('; '),
    ]);
  }
  return rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- tonight

// A night is a run of games with no long break: a break of more than NIGHT_GAP between two games
// starts a new one. Tonight is the latest night, while its last game ended less than NIGHT_OVER ago.
// Games against the practice bot aren't part of it: the summary is for the group.
export const NIGHT_GAP = 4 * 3600 * 1000;
export const NIGHT_OVER = 12 * 3600 * 1000;

/**
 * Tonight's games against people, newest first, from `list` (newest first, as results() gives it).
 * Empty when there were none lately.
 * @param {Result[]} list @param {number} [now] @returns {Result[]}
 */
export function tonight(list, now = Date.now()) {
  const games = list.filter((r) => !isPractice(r) && Number.isFinite(r.at));
  if (!games.length || now - games[0].at > NIGHT_OVER) return [];
  const night = [games[0]];
  for (let i = 1; i < games.length && night[night.length - 1].at - games[i].at <= NIGHT_GAP; i++) night.push(games[i]);
  return night;
}

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** Whether a game ended in a draw: nobody won it, or, for results from before they said who won, it was a draw for this browser's player. */
const drawn = (r) => (Array.isArray(r.winners) ? !r.winners.length : r.outcome === 'draw');

/**
 * The night in a few plain lines, to copy into a group chat: a heading with the date, then for each
 * game (in the order they were first played) how many were played and who won how many, then the
 * best clue, the biggest comeback and the slyest outsider (the highlights with the greatest size). Null for no games.
 * @param {Result[]} night tonight()'s games @param {(game: string) => string} [titleOf] the game's name from its folder
 * @returns {{ heading: string, lines: string[], text: string } | null}
 */
export function nightSummary(night, titleOf = (g) => g) {
  if (!night.length) return null;
  const oldestFirst = [...night].reverse();
  const date = new Date(oldestFirst[0].at).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  const heading = `Game night, ${date}`;
  const lines = [];
  for (const game of new Set(oldestFirst.map((r) => r.game))) {
    const games = oldestFirst.filter((r) => r.game === game);
    const wins = new Map();
    for (const r of games) for (const name of new Set(r.winners || [])) wins.set(name, (wins.get(name) || 0) + 1);
    const draws = games.filter(drawn).length;
    const tally = [...wins].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, n]) => `${name} ${n}`);
    lines.push(`${titleOf(game)}: ${plural(games.length, 'game')}${draws ? `, ${draws} drawn` : ''}${tally.length ? `. Wins: ${tally.join(', ')}` : ''}`);
  }
  // the biggest of each kind; between two the same size, the later one
  const best = (kind) =>
    night.filter((r) => r.highlight?.kind === kind).reduce((a, r) => (!a || r.highlight.size > a.highlight.size ? r : a), null)?.highlight;
  const clue = best('clue'), comeback = best('comeback'), outsider = best('outsider');
  if (clue) lines.push(`Best clue: ${clue.text}`);
  if (comeback) lines.push(`Biggest comeback: ${comeback.text}`);
  if (outsider) lines.push(`Slyest outsider: ${outsider.text}`);
  return { heading, lines, text: [heading, ...lines].join('\n') };
}

// ---------------------------------------------------------------- head to head

const nameKey = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
/** The names in `names` that aren't `me`'s, once each (the first spelling of each). */
const others = (names, me) => [...new Map(names.map(String).filter((n) => n.trim() && nameKey(n) !== me).map((n) => [nameKey(n), n])).values()];

/**
 * Who this browser's player played against in a game, by name, or null if the result can't say. Who
 * won tells the sides apart: having won, it's everyone who didn't; having lost, it's whoever won. A
 * draw, or a game noted before results said who won, only tells in a game for two, where it's the
 * other name: `me`, the name this browser's player went by, says which one that is.
 * @param {Result} r @param {string} me
 * @returns {string[] | null}
 */
export function opponents(r, me) {
  const mine = nameKey(me);
  const players = Array.isArray(r.players) ? r.players : [];
  const winners = Array.isArray(r.winners) ? r.winners : [];
  let against = null;
  if (winners.length && r.outcome === 'won') {
    const won = new Set(winners.map(nameKey));
    against = others(players.filter((p) => !won.has(nameKey(p))), mine);
  } else if (winners.length && r.outcome === 'lost') against = others(winners, mine);
  else if (mine && players.length === 2 && players.filter((p) => nameKey(p) === mine).length === 1) against = others(players, mine);
  return against?.length ? against : null;
}

/**
 * @typedef {object} Rivalry this browser's player's record against one person
 * @property {string} name as they were called in the latest game together
 * @property {number} won games this browser's player won against them
 * @property {number} lost games they won (on their side, in a team game)
 * @property {number} drawn
 * @property {Record<string, { won: number, lost: number, drawn: number }>} games the same, for each game
 */

/**
 * This browser's player's record against each person they've played, from the games this browser
 * remembers (newest first, as results() gives them): most games together first. Games watched, and
 * games against the practice bot, aren't anyone's record. `uncounted` is how many of their games can't
 * say who was on the other side (see opponents), so the page can say so.
 * @param {Result[]} list
 * @param {string} [myName] the name this browser's player goes by, for results noted before they kept it (see Result's me)
 * @returns {{ rows: Rivalry[], uncounted: number }}
 */
export function headToHead(list, myName = '') {
  /** @type {Map<string, Rivalry>} */
  const by = new Map();
  let uncounted = 0;
  for (const r of list) {
    if (r.outcome === 'watched' || isPractice(r)) continue;
    const against = opponents(r, r.me || myName);
    if (!against) {
      uncounted++;
      continue;
    }
    const how = r.outcome === 'won' ? 'won' : r.outcome === 'lost' ? 'lost' : 'drawn';
    for (const name of against) {
      const k = nameKey(name);
      if (!by.has(k)) by.set(k, { name, won: 0, lost: 0, drawn: 0, games: {} });
      const row = by.get(k);
      row[how]++;
      (row.games[r.game] ??= { won: 0, lost: 0, drawn: 0 })[how]++;
    }
  }
  const together = (x) => x.won + x.lost + x.drawn;
  const rows = [...by.values()].sort((a, b) => together(b) - together(a) || a.name.localeCompare(b.name));
  return { rows, uncounted };
}

// ---------------------------------------------------------------- the same person under two names

// Someone who played under two names (a nickname one night, their full name the next) shows up as two
// people in head to head and in past games. This browser can join the two: each join says one name counts
// as another. They're kept in localStorage (JOINS_KEY) and nowhere else, they change only what the home
// page shows (the results stay as they were noted), and each can be undone on its own.
const JOINS_KEY = 'gn-same';
const JOINS_MAX = 100;
const cleanName = (s) => (typeof s === 'string' ? s : '').replace(/\s+/g, ' ').trim().slice(0, 20);

/** @typedef {{ name: string, as: string }} Join one name (`name`) that counts as another (`as`) */

/**
 * The joins this browser keeps, cleaned: each name joined to one other at most, and none that would lead
 * back round to itself (A counts as B, B as A), which would make neither name the person.
 * @returns {Join[]}
 */
export function nameJoins() {
  const list = load(local, JOINS_KEY);
  if (!Array.isArray(list)) return [];
  /** @type {Join[]} */
  const out = [];
  const to = new Map(); // name → the name it counts as, for the joins kept so far
  for (const j of list.slice(-JOINS_MAX)) {
    const name = cleanName(j?.name), as = cleanName(j?.as);
    if (!name || !as || to.has(nameKey(name))) continue;
    // where `as` leads, through the joins kept so far: back to `name` makes a loop
    let k = nameKey(as);
    for (let steps = 0; to.has(k) && k !== nameKey(name) && steps <= out.length; steps++) k = nameKey(to.get(k));
    if (k === nameKey(name)) continue;
    to.set(nameKey(name), as);
    out.push({ name, as });
  }
  return out;
}

/**
 * Whether two names (or the people they count as, through `joins`) were both in one of the games in
 * `list`: then they're two people, and can't be joined into one.
 * @param {Result[]} list @param {Join[]} joins @param {string} a @param {string} b
 */
export function playedTogether(list, joins, a, b) {
  const same = sameAs(joins);
  const x = nameKey(same(a)), y = nameKey(same(b));
  return list.some((r) => {
    const names = [...(Array.isArray(r.players) ? r.players : []), ...(typeof r.me === 'string' ? [r.me] : [])];
    const keys = new Set(names.map((n) => nameKey(same(String(n)))));
    return keys.has(x) && keys.has(y);
  });
}

/**
 * The name each name counts as, following the joins all the way (a name joined to one that's joined on in
 * turn ends up at the last); a name in no join is itself.
 * @param {Join[]} joins @returns {(name: string) => string}
 */
export function sameAs(joins) {
  const to = new Map(joins.map((j) => [nameKey(j.name), j.as]));
  return (name) => {
    let n = String(name ?? '');
    const been = new Set([nameKey(n)]);
    while (to.has(nameKey(n)) && !been.has(nameKey(to.get(nameKey(n))))) {
      n = to.get(nameKey(n));
      been.add(nameKey(n));
    }
    return n;
  };
}

/**
 * Joins two names into one person on this browser: from now on `name` counts as `as` (and so does any name
 * that counted as `name`). False if they're one person already, if either is empty, or if they were both
 * in one of the games in `list` (see playedTogether).
 * @param {string} name @param {string} as @param {Result[]} [list]
 */
export function joinNames(name, as, list = results()) {
  const joins = nameJoins();
  const same = sameAs(joins);
  const from = same(cleanName(name)), to = same(cleanName(as));
  if (!from || !to || nameKey(from) === nameKey(to) || playedTogether(list, joins, from, to)) return false;
  save(local, JOINS_KEY, [...joins, { name: from, as: to }].slice(-JOINS_MAX));
  return true;
}

/** Undoes the join that makes `name` count as another name, so it's a person of its own again. False if there's none. */
export function unjoinName(name) {
  const joins = nameJoins();
  const next = joins.filter((j) => nameKey(j.name) !== nameKey(name));
  if (next.length === joins.length) return false;
  save(local, JOINS_KEY, next);
  return true;
}

/**
 * Results with each name as the person it counts as (see sameAs): the players, the winners and the name
 * this browser's player went by, each person once. For the home page's cards; the results themselves stay
 * as they were noted.
 * @param {Result[]} list @param {Join[]} joins @returns {Result[]}
 */
export function withJoins(list, joins) {
  if (!joins.length) return list;
  const same = sameAs(joins);
  const once = (names) => [...new Map(names.map((n) => same(String(n))).map((n) => [nameKey(n), n])).values()];
  return list.map((r) => ({
    ...r,
    players: once(Array.isArray(r.players) ? r.players : []),
    ...(Array.isArray(r.winners) ? { winners: once(r.winners) } : {}),
    ...(typeof r.me === 'string' && r.me ? { me: same(r.me) } : {}),
  }));
}
