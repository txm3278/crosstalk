// The daily deal in this browser: how each one played here went, kept by date,
// for the run of days played and won on Outrank's first page; and a friend's
// copied result (dailyText in ui.js), read back so it can go beside your own.
// Pasted text is untrusted: it's read into numbers, a board and a short name,
// and the name is escaped wherever it's drawn. Storage can hold anything too,
// so what's kept is checked as it's read.
import { local, load, save } from '../../common/storage.js';
import { DAILY_KEY } from './keys.js';
import { SEATS, OTHER, SIZE, RULES, dayKey, clean } from './rules.js';

/** @import { View } from './types.d.ts' */

// How a daily deal went for whoever played it
export const OUTCOMES = ['won', 'lost', 'draw', 'resigned'];
// Days kept: a year's worth, the latest first. A longer run shows as a year.
export const DAILY_KEEP = 366;
const CELLS = SIZE * SIZE;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// who held each space at the end, row by row with Black's home row first: R, B, or . for an empty space
const BOARD = new RegExp(`^[RB.]{${CELLS}}$`);

/**
 * How a daily deal went: the outcome, the spaces held by its player (always Red) and by the bot, the
 * player's accuracy (null with no rated moves), the final board (see BOARD) and the rules it was played under.
 * @typedef {{ outcome: string, mine: number, bot: number, acc: number | null, board: string, rules: string }} DailyResult
 */

/** Whether `key` is a real date written as '2026-12-09'. */
export function realDay(key) {
  if (typeof key !== 'string' || !DAY.test(key)) return false;
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(y, m - 1, d, 12);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
}

/** The date `by` days after `key` (before, if negative), on this device's calendar. */
export function shiftDay(key, by) {
  const [y, m, d] = key.split('-').map(Number);
  return dayKey(new Date(y, m - 1, d + by, 12).getTime()); // midday, well clear of the clocks changing
}

/** A result as it's kept, or null if it isn't a whole one. @returns {DailyResult | null} */
export function cleanResult(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x) || !OUTCOMES.includes(x.outcome)) return null;
  const count = (n) => Number.isInteger(n) && n >= 0 && n <= CELLS;
  if (!count(x.mine) || !count(x.bot) || x.mine + x.bot > CELLS) return null;
  if (x.acc != null && !(Number.isInteger(x.acc) && x.acc >= 0 && x.acc <= 100)) return null;
  if (typeof x.board !== 'string' || !BOARD.test(x.board)) return null;
  return { outcome: x.outcome, mine: x.mine, bot: x.bot, acc: x.acc ?? null, board: x.board, rules: RULES.includes(x.rules) ? x.rules : 'standard' };
}

/**
 * This browser's daily deal results, by date. Only whole ones on real dates,
 * and none after tomorrow: a deal's date is the host's, which can be a day
 * ahead across time zones, but no further.
 * @returns {Record<string, DailyResult>}
 */
export function dailyResults(now = Date.now(), store = local) {
  const all = load(store, DAILY_KEY);
  /** @type {Record<string, DailyResult>} */
  const out = {};
  if (!all || typeof all !== 'object' || Array.isArray(all)) return out;
  const last = shiftDay(dayKey(now), 1);
  for (const [key, x] of Object.entries(all)) {
    const r = cleanResult(x);
    if (r && realDay(key) && key <= last) out[key] = r;
  }
  return out;
}

/**
 * Keeps how a daily deal went, if it's this browser's first result for that
 * date: a deal can be played again, but only the first try is anything to
 * compare. Only the latest DAILY_KEEP days are kept. Returns whether it was.
 * Only a date from yesterday to tomorrow on this device is kept. The date
 * comes from the host, whose calendar can be a day either side of this one
 * across time zones (or who started the deal just before midnight), but no
 * more: a host whose page had been changed could otherwise fill this browser
 * with results for days its player never played, and a run to go with them.
 */
export function noteDaily(date, result, now = Date.now(), store = local) {
  const r = cleanResult(result);
  const today = dayKey(now);
  if (!r || !realDay(date) || date < shiftDay(today, -1) || date > shiftDay(today, 1)) return false;
  const all = dailyResults(now, store);
  if (all[date]) return false;
  all[date] = r;
  const keep = Object.keys(all).sort().reverse().slice(0, DAILY_KEEP);
  save(store, DAILY_KEY, Object.fromEntries(keep.map((k) => [k, all[k]])));
  return keep.includes(date);
}

/**
 * Your runs, for the first page: `days` in a row with a daily deal played,
 * and `wins` in a row won, counted back from today, or from yesterday while
 * today's is still to play (so a run isn't over until a day is missed). A day
 * not won ends the run of wins, not the run of days. `today`: whether today's
 * is played.
 * @param {Record<string, DailyResult>} results
 */
export function dailyRuns(results, now = Date.now()) {
  const todays = dayKey(now);
  const today = Object.hasOwn(results, todays);
  let day = today ? todays : shiftDay(todays, -1);
  let days = 0, wins = 0, winning = true;
  while (Object.hasOwn(results, day) && days < DAILY_KEEP) {
    days++;
    if (winning && results[day].outcome === 'won') wins++;
    else winning = false;
    day = shiftDay(day, -1);
  }
  return { days, wins, today };
}

/** The final board as kept (see BOARD): who holds each space, no cards. */
export const boardText = (board) =>
  Array.from({ length: CELLS }, (_, i) => (board?.[i]?.seat === 'R' ? 'R' : board?.[i]?.seat === 'B' ? 'B' : '.')).join('');

/**
 * How the daily deal on screen went for the player looking at it, as it's
 * kept, or null if it isn't a daily deal they played to the end.
 * @param {View | null} V @returns {DailyResult | null}
 */
export function dailyResultOf(V) {
  if (!V || V.phase !== 'over' || !V.daily || !V.final || !Array.isArray(V.board)) return null;
  const s = SEATS.find((x) => V.final[x] === V.me);
  if (!s) return null;
  const o = OTHER[s];
  const outcome = V.winner === s ? 'won' : V.winner === 'draw' ? 'draw' : V.how === 'resign' ? 'resigned' : 'lost';
  const acc = V.tally?.[s]?.acc;
  return cleanResult({ outcome, mine: V.spaces[s], bot: V.spaces[o], acc: Number.isFinite(acc) ? Math.round(acc) : null, board: boardText(V.board), rules: V.settings.rules });
}

// ---------------------------------------------------------------- a friend's copied result

export const MAX_PASTE = 2000; // a result is a few hundred characters (the paste boxes' maxlength too)
const SQUARES = { '🟥': 'R', '⬛': 'B', '⬜': '.' };
const ROW = new RegExp(`^(?:🟥|⬛|⬜){${SIZE}}$`, 'u');
// "Beat the Hard bot, 14 spaces to 11.", "Ana lost to the Hard bot, …" (someone else copied it), "Resigned to the
// Hard bot, at 9 spaces to 14."
const SAID = /^(.*?)\b(beat|drew with|lost to|resigned to) the (?:easy|medium|hard) bot(?: on the tiebreak)?, (?:at )?(\d{1,2}) spaces to (\d{1,2})\b/i;
const OUTCOME_OF = { beat: 'won', 'drew with': 'draw', 'lost to': 'lost', 'resigned to': 'resigned' };

/**
 * A friend's result, read from the text they copied after their daily deal
 * (see dailyText in ui.js). `result` is as a result is kept here, with its
 * `date` and the player's `name` if the text gives one ('' when they copied
 * their own); `error` says plainly what's wrong instead. The name is plain
 * text, to be escaped when it's drawn.
 * @returns {{ result: (DailyResult & { date: string, name: string }) | null, error: string | null }}
 */
export function readDaily(text) {
  const no = (error) => ({ result: null, error });
  // some chat apps and mail turn spaces into non-breaking ones, which the patterns below wouldn't match
  const all = typeof text === 'string' ? text.replace(/\u00a0/g, ' ') : '';
  if (!all.trim()) return no('Paste a friend’s copied result first.');
  if (all.length > MAX_PASTE) return no('That’s too long to be one daily deal result. Paste just the one.');
  // chat apps can add a mark asking for the colored version of a square, and spaces around the lines; a quoted
  // reply puts ">" (or "> >", quoting a quote) in front of each line
  const lines = all.replace(/️/g, '').split(/\r?\n/).map((l) => l.replace(/^[\s>]+/, '').trim()).filter(Boolean);
  const heads = lines.filter((l) => /outrank daily deal/i.test(l));
  if (!heads.length) return no('That isn’t an Outrank daily deal result. One starts with “Outrank daily deal”.');
  if (heads.length > 1) return no('That has more than one result in it. Paste one at a time.');
  const date = /\bdeal (\d{4}-\d{2}-\d{2})\b/i.exec(all)?.[1];
  if (!date) return no('That result doesn’t say which day’s deal it was, so it can’t be compared. Ask for a fresh copy.');
  if (!realDay(date)) return no('The date in that result isn’t a real one.');
  const said = lines.map((l) => SAID.exec(l)).find(Boolean);
  if (!said) return no('That result doesn’t say how the game went. Copy it again, all of it.');
  const mine = +said[3], bot = +said[4];
  if (mine + bot > CELLS) return no('The score in that result can’t be right.');
  const rows = lines.filter((l) => ROW.test(l));
  if (rows.length !== SIZE) return no('The board in that result is missing or broken. Copy it again, all of it.');
  const board = rows.map((r) => [...r].map((c) => SQUARES[c]).join('')).join('');
  const rules = /cut-off spaces don.t score/i.test(heads[0]) ? 'cutoff' : /a 2 beats an ace/i.test(heads[0]) ? 'twoace' : 'standard';
  // every space held counts, except under "Cut-off spaces don't score", where only those linked to home do
  const held = (c) => [...board].filter((x) => x === c).length;
  const fits = rules === 'cutoff' ? held('R') >= mine && held('B') >= bot : held('R') === mine && held('B') === bot;
  if (!fits) return no('The board and the score in that result don’t agree. Copy it again, all of it.');
  const acc = /\baccuracy (\d{1,3})%/i.exec(all);
  if (acc && +acc[1] > 100) return no('The accuracy in that result can’t be right.');
  const result = cleanResult({ outcome: OUTCOME_OF[said[2].toLowerCase()], mine, bot, acc: acc ? +acc[1] : null, board, rules });
  if (!result) return no('That result can’t be read. Copy it again, all of it.');
  return { result: { ...result, date, name: clean(said[1].replace(/[\s:,-]+$/, ''), 20) }, error: null };
}
