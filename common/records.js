// This browser's record of the games it saw finish, kept across nights and rooms, for the home
// page's card of past games and its export. Each game's page notes a result when the view of a
// finished game arrives; noting the same game again changes nothing.
import { local, load, save } from './storage.js';

const KEY = 'gn-results';
export const MAX_RESULTS = 500; // the oldest go past this

/**
 * @typedef {object} Result
 * @property {string} game the game's folder, as in GAMES (games.js): 'crosstalk/' or 'outrank/'
 * @property {string} key the same every time this finished game's view arrives (a reload, a rebuild),
 *   and different for the next game in the same room: for example the room code plus a game number
 * @property {string} room
 * @property {'won' | 'lost' | 'draw' | 'watched'} outcome for the person using this browser
 * @property {string} summary one plain line about how it ended, such as "Red 13, Black 9"
 * @property {string[]} players the names of everyone who played, this browser's player included
 * @property {number} [at] when it finished, on this browser's clock (noteResult fills it in)
 */

const OUTCOMES = ['won', 'lost', 'draw', 'watched'];
const valid = (r) => !!r && typeof r.game === 'string' && typeof r.key === 'string' && OUTCOMES.includes(r.outcome);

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

/**
 * Keeps a finished game's result, unless this browser already has it.
 * @param {Result} r @param {number} [now] @returns {boolean} whether it was new
 */
export function noteResult(r, now = Date.now()) {
  if (!valid(r)) return false;
  const list = results();
  if (list.some((x) => x.game === r.game && x.key === r.key)) return false;
  const kept = {
    game: r.game, key: r.key, room: String(r.room || ''), outcome: r.outcome,
    summary: String(r.summary || ''), players: (r.players || []).map(String), at: r.at ?? now,
  };
  save(local, KEY, [kept, ...list].slice(0, MAX_RESULTS));
  return true;
}

/**
 * Counts for each game in `list`, in the order the games first appear (newest first):
 * played counts games this browser's player was in; watched ones are counted apart.
 * @param {Result[]} list @returns {{ game: string, played: number, won: number, lost: number, draw: number, watched: number }[]}
 */
export function resultsSummary(list) {
  const by = new Map();
  for (const r of list) {
    if (!by.has(r.game)) by.set(r.game, { game: r.game, played: 0, won: 0, lost: 0, draw: 0, watched: 0 });
    const s = by.get(r.game);
    s[r.outcome]++;
    if (r.outcome !== 'watched') s.played++;
  }
  return [...by.values()];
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
 * Every result as a CSV file's text, newest first, for the home page's Export button.
 * @param {Result[]} list @param {(game: string) => string} [titleOf] the game's name from its folder
 */
export function resultsCsv(list, titleOf = (g) => g) {
  const rows = [['Date', 'Game', 'Room', 'Outcome', 'Summary', 'Players']];
  for (const r of list) {
    rows.push([new Date(r.at).toISOString(), titleOf(r.game), r.room, r.outcome, r.summary, (r.players || []).join('; ')]);
  }
  return rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
