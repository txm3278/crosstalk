// Outrank game rules. Pure functions with no DOM or network access, so they
// run the same way in the host's browser and in the Node tests.
//
// Two players, Red and Black, each hold half a deck (Red: hearts and diamonds,
// Black: spades and clubs). They take spaces on a 5×5 board by playing cards:
// on an empty space, or on top of a lower card. Every card played has to link
// back to the player's home row through spaces they hold (up, down, left or
// right; not diagonally). When both run out of cards, most spaces wins.
//
// With partners, four people play, two to a color. Each has their own three
// cards, drawn from their color's half deck, and nobody sees their partner's.
//
// The host keeps the full state `S`. act() applies one player's action;
// viewFor() builds what one player may see (never anyone else's hand).

import { claimStatsRow } from '../../common/scoreboard.js';
import { lookOf } from '../../common/looking.js';

export const SEATS = ['R', 'B']; // the two colors
export const OTHER = { R: 'B', B: 'R' };
export const SEAT_NAMES = { R: 'Red', B: 'Black' };
// The places at the table. A two-player game uses 'R' and 'B', so there a place is its color. With partners,
// 'R' and 'B' are each color's first partner, who places its opening card, and 'R2' and 'B2' the second.
// Each place has a hand of its own; the color's half deck is shared.
/** @type {import('./types.d.ts').Spot[]} */
export const SPOTS = ['R', 'B', 'R2', 'B2'];
export const SPOT_NAMES = { R: 'Red 1', B: 'Black 1', R2: 'Red 2', B2: 'Black 2' };
/** The color a place plays: 'R' or 'B'. */
export const colorOf = (spot) => /** @type {'R' | 'B'} */ (spot[0]);
export const SIZE = 5; // the board is SIZE × SIZE
export const HAND = 3; // cards in hand at the start of each turn
export const HOME = { R: SIZE - 1, B: 0 }; // each player's home row (Red's is row 4, Black's row 0)
export const OPENING_COL = 2; // the first opening card goes in the middle of the home row
export const MAX_PLAYERS = 16; // two players, or four as partners; everyone else watches. As many as Crosstalk holds, so a room can move here whole
export const TAKEOVER_AFTER = 30000; // ms a player must be gone before someone watching can take their seat mid-game
export const CHAT_MAX = 60;
export const LOG_MAX = 12; // moves kept in the move log (the whole game is kept too, for the replay after it)
// Rule presets the host picks between games: the standard game, one where only spaces linked to home
// count at the end, and one where a 2 beats an ace (and an ace still beats a 2).
export const RULES = ['standard', 'cutoff', 'twoace'];
export const TIMER_CHOICES = [0, 30, 60, 90]; // seconds per turn; 0 = no turn timer
// The time bank, the other kind of clock: seconds of thinking time each player has for the whole game,
// spent only while it's their move; 0 = none. Once a bank is empty, every move gets BANK_GRACE ms, and a
// player who goes past that discards their lowest card, as with the turn timer.
export const BANK_CHOICES = [0, 180, 300, 600];
export const BANK_GRACE = 10000;
export const DAILY_LEVEL = 'hard'; // everyone plays the daily deal against the same bot
// Winner stays on: this many wins in a row make a run. It shows in the header, whoever is about to face it is told
// there's a run to end, and the night's longest is kept (a single win isn't a run, so it's none of these)
export const RUN_FROM = 2;
// Winner stays on: a run of wins this long or longer is worth a celebration for whoever ends it
export const RUN_TO_END = 3;
export const BOT_ID = 'bot'; // the practice bot's player id
export const BOT2_ID = 'bot2'; // a second practice bot, so the host can watch the bot play itself
// every practice bot's id, one for each place at the table, and its name
export const BOT_IDS = [BOT_ID, BOT2_ID, 'bot3', 'bot4'];
const BOT_NAMES = ['Practice bot', 'Practice bot 2', 'Practice bot 3', 'Practice bot 4'];
export const MATCH_CHOICES = [1, 3, 5]; // games in a match: 1 is single games, 3 best of 3, 5 best of 5
export const BOT_DELAY = 1200; // ms the bot takes over a move, so people can follow it
export const BOT_LEVELS = ['easy', 'medium', 'hard'];
// With no clock (turn timer or time bank), someone waiting can nudge the player keeping the game waiting: once they've had
// NUDGE_AFTER ms to move, and then at most once every NUDGE_EVERY ms.
export const NUDGE_AFTER = 30000;
export const NUDGE_EVERY = 20000;
// How each move is rated after the game, best first. A move's loss is how far its value falls short of
// the best move open to the player then, valued as the Hard bot values moves (3 is about one space).
export const GRADES = ['best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder'];
// The most a move may lose and still earn each grade before the last. Missing a free capture (about 4.8),
// or throwing away a high card for nothing, is a Blunder; the Medium bot's worst moves lose about 2, a Good.
const GRADE_LOSS = [0.1, 0.9, 2, 3.5, 4.5];
// Throwing away a higher card than needed: the value lost per rank above the lowest card in hand. The bot
// itself always discards its lowest card; this says how much a higher one would have cost.
const DISCARD_WEIGHT = 0.3;
export const STATE_VERSION = 1;

const SUITS = { R: ['h', 'd'], B: ['s', 'c'] };
const RANKS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]; // 11 J, 12 Q, 13 K, 14 A
const RANK_NAMES = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
const SUIT_NAMES = { h: 'hearts', d: 'diamonds', s: 'spades', c: 'clubs' };
export const SUIT_SYMBOLS = { h: '♥', d: '♦', s: '♠', c: '♣' };

export const rnd = (n, random = Math.random) => Math.floor(random() * n);
export const clean = (s, max) => (typeof s === 'string' || typeof s === 'number' ? String(s) : '').replace(/\s+/g, ' ').trim().slice(0, max);
const has = (o, k) => !!o && Object.hasOwn(o, k);

export function shuffled(list, random = Math.random) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rnd(i + 1, random);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Random numbers that come out the same from the same words, on every
 * device: the daily deal's shuffle, and the bot's choices in it. A hash of
 * the words seeds a small generator (mulberry32).
 * @param {string} words @returns {() => number}
 */
export function seededRandom(words) {
  let h = 2166136261;
  for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words.charCodeAt(i), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The date on this device's calendar, as '2026-12-09': which daily deal it is. */
export function dayKey(now = Date.now()) {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ---------------------------------------------------------------- cards

/** Cards are strings: rank then suit, e.g. '14h' is the ace of hearts. */
export const rankOf = (card) => parseInt(card, 10);
export const suitOf = (card) => card.slice(-1);
export const rankName = (rank) => RANK_NAMES[rank] || String(rank);
export const cardName = (card) => `${rankName(rankOf(card))} of ${SUIT_NAMES[suitOf(card)]}`;
export const cardLabel = (card) => rankName(rankOf(card)) + SUIT_SYMBOLS[suitOf(card)];

/** One player's 26 cards, in order. */
export const deckFor = (seat) => SUITS[seat].flatMap((s) => RANKS.map((r) => r + s));

// ---------------------------------------------------------------- the board

export const cellAt = (row, col) => row * SIZE + col;
export const rowOf = (cell) => Math.floor(cell / SIZE);
export const colOf = (cell) => cell % SIZE;

function neighbours(cell) {
  const r = rowOf(cell), c = colOf(cell);
  const out = [];
  if (r > 0) out.push(cell - SIZE);
  if (r < SIZE - 1) out.push(cell + SIZE);
  if (c > 0) out.push(cell - 1);
  if (c < SIZE - 1) out.push(cell + 1);
  return out;
}

/** The spaces a player holds that link back to their home row. */
export function linked(board, seat) {
  const home = HOME[seat];
  const seen = new Set();
  const queue = [];
  for (let c = 0; c < SIZE; c++) {
    const cell = cellAt(home, c);
    if (board[cell]?.seat === seat) {
      seen.add(cell);
      queue.push(cell);
    }
  }
  while (queue.length) {
    for (const n of neighbours(queue.shift())) {
      if (!seen.has(n) && board[n]?.seat === seat) {
        seen.add(n);
        queue.push(n);
      }
    }
  }
  return seen;
}

/**
 * Where a card of this rank can go: any space in the home row or next to a
 * linked space, that is empty or topped by a lower card (either player's).
 */
export function legalCells(board, seat, rank, rules = 'standard') {
  const reach = new Set();
  for (let c = 0; c < SIZE; c++) reach.add(cellAt(HOME[seat], c));
  for (const cell of linked(board, seat)) for (const n of neighbours(cell)) reach.add(n);
  return [...reach].filter((cell) => !board[cell] || beats(rank, rankOf(board[cell].card), rules)).sort((a, b) => a - b);
}

/** Whether a card of rank `r` may go on one of rank `t`: a higher card, or under 'twoace' a 2 on an ace. */
export const beats = (r, t, rules = 'standard') => r > t || (rules === 'twoace' && r === 2 && t === 14);

export function spaces(board) {
  const n = { R: 0, B: 0 };
  for (const cell of board) if (cell) n[cell.seat]++;
  return n;
}

/** The spaces that count for each player: all they hold, or under 'cutoff' only those linked to home. */
export const score = (board, rules = 'standard') => (rules === 'cutoff' ? { R: linked(board, 'R').size, B: linked(board, 'B').size } : spaces(board));

/**
 * Home-row columns where a seat's next opening card can go: the middle for
 * the first one, then after a tie any empty space beside one of their own
 * opening cards (so either side of the first).
 */
export function openingCols(board, seat, round) {
  const row = HOME[seat];
  if (round === 0) return board[cellAt(row, OPENING_COL)] ? [] : [OPENING_COL];
  const cols = [];
  for (let c = 0; c < SIZE; c++) {
    if (board[cellAt(row, c)]) continue;
    if ([c - 1, c + 1].some((n) => n >= 0 && n < SIZE && board[cellAt(row, n)]?.seat === seat)) cols.push(c);
  }
  return cols;
}

// ---------------------------------------------------------------- state

const newStats = () => ({ games: 0, draws: 0, players: {} });
// tiebreak: a game level on spaces goes to whoever has more linked to home, then fewer discards. Off to
// start with, so a tie is a draw unless the host turns it on.
// rules: one of RULES. timer: seconds per turn, 0 for none. bestOf: one of MATCH_CHOICES. bank: seconds of
// time bank each, one of BANK_CHOICES (a game has a turn timer or a time bank, not both). stayOn: winner
// stays on, where the loser's seat goes to the next person in line. partners: four players, two to a color.
const defaultSettings = () => ({ tiebreak: false, rules: 'standard', timer: 0, bestOf: 1, bank: 0, stayOn: false, partners: false });
const noNudge = () => ({ n: 0, by: null, at: null });
const noOffers = () => ({ R: -9, B: -9 }); // the move count when each color last offered a draw
const noStreak = () => ({ id: null, n: 0 });
const noLongest = () => ({ games: null, matches: null });
/** Winner stays on: what a run of wins counts, as the settings stand: games, or in matches, matches won. */
const runKind = (S) => (S.settings.bestOf > 1 ? 'matches' : 'games');
const noBank = () => ({ R: 0, B: 0 });
const bankStopped = () => ({ R: null, B: null });

/** The places in play: all four with partners, else the two colors. */
export const spotsOf = (S) => (S.settings.partners ? SPOTS : SEATS);
/** One value for each place in play, keyed by place. */
const bySpot = (S, value) => Object.fromEntries(spotsOf(S).map((s) => [s, value]));
const noRematch = (S) => bySpot(S, false); // after a game: which places' players want to play again
/** The places of the game just finished, from its record of who played where (the next game's may differ). */
const finalSpots = (S) => (S.final && has(S.final, 'R2') ? SPOTS : SEATS);
/** A player's place: their color, with '2' for a second partner; null for someone watching. */
export const spotOf = (p) => (p?.seat ? (p.slot ? `${p.seat}2` : p.seat) : null);
/** Seats a player in a place, or (null) has them watch. */
function sit(p, spot) {
  p.seat = spot ? colorOf(spot) : null;
  if (spot && spot.length > 1) p.slot = 1;
  else delete p.slot;
}
/** A place by name: the color in a two-player game, "Red 2" and so on with partners. */
const placeName = (S, spot) => (S.settings.partners ? SPOT_NAMES[spot] : SEAT_NAMES[spot]);
/** Whether a place has a card to play: in hand, or still to draw from its color's deck. */
const spotHasCards = (S, spot) => (S.hands[spot]?.length || 0) + S.decks[colorOf(spot)].length > 0;

export function newGame(room, hostId) {
  return {
    v: STATE_VERSION,
    room,
    host: hostId,
    phase: 'lobby', // lobby → opening → play → over
    seq: 0,
    // id → { name, seat: 'R' | 'B' | null (watching), slot?: 1 (a second partner), online, seq }
    players: {},
    board: Array(SIZE * SIZE).fill(null), // each space: null or { card, seat, depth } (depth = cards stacked there)
    decks: { R: [], B: [] }, // face down, top card last: one for each color, shared by partners
    hands: { R: [], B: [] }, // one for each place in play (see SPOTS)
    discards: { R: 0, B: 0 }, // by color
    opening: null, // { round, picks: { R, B } } while choosing opening cards; a pick is { card, col }
    turn: null, // whose turn it is during play: a place (see SPOTS), which in a two-player game is its color
    order: null, // with partners, the order of turns this game, first first (see resolveOpening); null with two players
    // the latest move, for highlighting: { n, seat, at?, kind: 'open' | 'play' | 'discard', card, cell?, took? }. n, its
    // number, tells two face-down discards in a row apart (games saved before it was kept have none). seat: the color;
    // at: with partners, the place whose move it was
    last: null,
    log: [], // the game's latest moves, oldest first: like `last`, each numbered n
    history: [], // every move of the game, as in the log, for stepping through it afterwards
    gameId: '', // a new one each deal, so a browser keeping results can tell one game from the next
    moves: 0, // moves made this game, for numbering the log
    lastPlayed: { R: null, B: null }, // each color's latest card put on the board
    winner: null, // 'R' | 'B' | 'draw'
    // who played where in the game that just ended: { R: id, B: id, names: { R, B } }, with R2 and B2 too with partners
    final: null,
    reason: '',
    how: null, // how a game ended early: 'resign' (a player resigned) or 'agreed' (a draw both agreed to); null if played out
    // a draw offered during a game: { seat (the color offering it), by (who), declined }; a declined one shows until
    // the next move. With partners, either partner offers for both, and either of the other two can answer
    drawOffer: null,
    offeredAt: noOffers(), // when each color last offered a draw (S.moves then), so offers can't come every few seconds
    waitFrom: null, // when the current turn (or round of opening cards) began, host clock, ms: nudges wait from then
    nudge: noNudge(), // nudges this turn: { n, by (who sent the latest), at (host clock) }
    underdog: false, // the winner's last card on the board was a 2 or a 3
    chat: [],
    stats: newStats(),
    recorded: false,
    practice: false, // this game started against the practice bot, so it doesn't count on the scoreboard or for a run
    // a best-of-3 or best-of-5 match under way, or just won: { of, ids, mates?, names, wins, draws, games, champ, last }
    // (ids: the two sides, who swap colors each game, each by one player's id; mates: with partners, each side's other
    // player, by the first's id; wins by side; champ: the side that won it; last: which side played which color in
    // its latest game)
    match: null,
    settings: defaultSettings(),
    rematch: { R: false, B: false }, // after a game: which places' players want to play again
    turnEnds: null, // when the turn clock runs out (host clock, ms), or null
    botAt: null, // when the practice bot makes its next move, or null
    deadline: null, // the earlier of those two: the network code calls expire() then
    clockKey: '', // which turn the clock and the bot's wait were set for
    // the time bank: ms each place had left when its bank last started running (or all it has, while it's
    // stopped), and when that was (host clock), null while it's stopped. It runs only while it's their move.
    // With partners each of the four has their own
    bank: noBank(),
    bankFrom: bankStopped(),
    // id → { card, cell, held }: a move planned during the other player's turn, made as theirs starts (held: the card
    // on top of that space when it was planned, or null)
    plans: {},
    planGone: {}, // id → { card, cell }: a planned move that couldn't be made any more, for a note to its player
    // practice: the game as it stood before each of the player's moves, newest last, for taking moves back
    // (see snapshot). It holds both hands and decks, so it never goes in a view
    undo: [],
    daily: null, // the daily deal's date ('2026-12-09') while one is being played or just was, or null
    line: [], // winner stays on: ids of people watching who are waiting to play, first in line first
    // winner stays on: who holds the table (the latest winner) and how many in a row they've won; with partners,
    // `mate` is the winner's partner
    streak: noStreak(),
    // winner stays on: the run of wins the game just finished brought to an end, if it was RUN_TO_END or more:
    // { n, id, name, mate?, mateName? } (names too, so the result can say whose it was if they've left)
    ended: null,
    // winner stays on: the night's longest run of wins, of RUN_FROM or more, one for single games and one for
    // matches, since a run counts one or the other: { n, id, name, mate?, mateName?, live } or null, the first to
    // reach it keeping it. live: the run that set it is still going, so it grows with that run. Kept as long as the
    // room is, apart from clearing the scoreboard
    longest: noLongest(),
    // winner stays on: how long a run is now, when the game just finished took it past the longest run before it
    // (one that was already the longest goes on growing without being told again), or null
    newRecord: null,
  };
}

export function normalizeState(S) {
  S.stats = S.stats || newStats();
  S.lastPlayed = S.lastPlayed || { R: null, B: null };
  if (S.final === undefined) S.final = null;
  // saved settings win over the defaults; a room saved before the tiebreak could be turned off always used it
  const saved = S.settings || {};
  S.settings = { ...defaultSettings(), ...saved };
  if (typeof saved.tiebreak !== 'boolean') S.settings.tiebreak = true;
  if (S.how === undefined) S.how = null;
  if (S.drawOffer === undefined) S.drawOffer = null;
  if (!S.offeredAt) S.offeredAt = noOffers();
  if (S.waitFrom === undefined) S.waitFrom = null;
  if (!S.nudge || typeof S.nudge !== 'object') S.nudge = noNudge();
  if (!S.rematch) S.rematch = noRematch(S);
  for (const k of ['turnEnds', 'botAt', 'deadline']) if (S[k] === undefined) S[k] = null;
  if (typeof S.clockKey !== 'string') S.clockKey = '';
  if (typeof S.practice !== 'boolean') S.practice = false;
  if (!Array.isArray(S.log)) S.log = [];
  // saves from before the whole game was kept have only the latest moves: too few to replay, which the page sees
  if (!Array.isArray(S.history)) S.history = S.log.slice();
  if (typeof S.gameId !== 'string') S.gameId = '';
  if (S.match === undefined) S.match = null;
  if (typeof S.moves !== 'number') S.moves = S.log.length;
  // saves from before time banks, planned moves, taking moves back, the daily deal and winner stays on
  if (!S.bank || typeof S.bank !== 'object') S.bank = noBank();
  if (!S.bankFrom || typeof S.bankFrom !== 'object') S.bankFrom = bankStopped();
  for (const k of ['plans', 'planGone']) if (!S[k] || typeof S[k] !== 'object' || Array.isArray(S[k])) S[k] = {};
  if (!Array.isArray(S.undo)) S.undo = [];
  if (typeof S.daily !== 'string') S.daily = null;
  if (!Array.isArray(S.line)) S.line = [];
  if (!S.streak || typeof S.streak !== 'object') S.streak = noStreak();
  if (!S.ended || typeof S.ended !== 'object') S.ended = null; // saves from before a run's end was noted
  // saves from before the night's longest run was kept. One that isn't a run as S.longest keeps it goes, since
  // a record nobody could see or go past would stand for the rest of the night
  if (!S.longest || typeof S.longest !== 'object' || Array.isArray(S.longest)) S.longest = noLongest();
  for (const k of ['games', 'matches']) S.longest[k] = savedRun(S.longest[k]);
  if (typeof S.newRecord !== 'number') S.newRecord = null;
  // saves from before partners were two-player games, whose places are their colors, with no order of turns
  if (S.order === undefined) S.order = null;
  if (!S.settings.partners) {
    for (const p of Object.values(S.players)) if (p.slot) sit(p, null);
  }
  for (const s of spotsOf(S)) if (!Array.isArray(S.hands[s])) S.hands[s] = [];
  for (const m of S.chat) if (!m.n) m.n = ++S.seq; // saves from before chat was numbered
  if (S.opening) {
    // saves from before players chose where their tie-break card goes held just the card (and from before
    // a pick remembered its slot in the hand, which only moves where the next card drawn goes)
    for (const s of SEATS) {
      const p = S.opening.picks[s];
      if (typeof p === 'string') S.opening.picks[s] = { card: p, col: openingCols(S.board, s, S.opening.round)[0] ?? OPENING_COL };
    }
  }
  return S;
}

/**
 * A night's longest run from a save, as S.longest keeps one ({ n, id, name, mate?, mateName?, live }), or null
 * if it isn't one: a count of RUN_FROM or more, whose, and their names.
 */
function savedRun(r) {
  if (!r || typeof r !== 'object' || !Number.isInteger(r.n) || r.n < RUN_FROM || typeof r.id !== 'string' || !r.id) return null;
  if (typeof r.name !== 'string' || (r.mate != null && (typeof r.mate !== 'string' || !r.mate || typeof r.mateName !== 'string'))) return null;
  return { n: r.n, id: r.id, name: r.name, ...(r.mate ? { mate: r.mate, mateName: r.mateName } : {}), live: r.live === true };
}

/** Moves the game's timestamps onto another browser's clock (after a host hand-off), or past the time the room was closed (a host reopening a saved room). */
export function shiftClock(S, ms) {
  for (const m of S.chat) m.ts += ms;
  for (const k of ['turnEnds', 'botAt', 'deadline', 'waitFrom']) if (S[k]) S[k] += ms;
  if (S.nudge?.at) S.nudge.at += ms;
  // a time bank keeps what it had: only when it started running moves (the amounts left are lengths of time)
  for (const s of SPOTS) if (S.bankFrom?.[s] != null) S.bankFrom[s] += ms;
}

/** Whether an offline player can be dropped to make room: anyone between games, or someone who was watching. */
export const removable = (S, id) => S.phase === 'lobby' || S.phase === 'over' || !S.players[id].seat;

/** Whether a practice bot sits in this place. */
const botIn = (S, spot) => {
  const id = spot && seated(S, spot);
  return !!id && !!S.players[id].bot;
};
const anyBot = (S) => spotsOf(S).some((s) => botIn(S, s));

/**
 * The bot with a move to make now (its opening card, or its turn), or null. With two bots, one at a time.
 * With partners, only each color's first partner places an opening card.
 */
function botDue(S) {
  for (const spot of spotsOf(S)) {
    if (!botIn(S, spot)) continue;
    if (S.phase === 'opening' && SEATS.includes(spot) && !S.opening.picks[spot] && S.hands[spot].length > 0) return seated(S, spot);
    if (S.phase === 'play' && S.turn === spot) return seated(S, spot);
  }
  return null;
}

/**
 * After any change: when the turn clock runs out (a new turn gets the full
 * time, and so does each round of opening cards, which both players choose
 * at once), and when the bot moves. S.deadline is the earlier of the two,
 * which the network code waits for before calling expire().
 */
function schedule(S, now) {
  const key = `${S.phase}:${S.moves}:${S.turn}`;
  const fresh = S.clockKey !== key;
  S.clockKey = key;
  // a new turn: its wait starts now, with no nudges yet
  if (fresh || S.waitFrom == null) S.waitFrom = now;
  if (fresh) S.nudge = noNudge();
  // with a time bank, the move is due when the bank of whoever is on the clock runs dry, and the grace after it
  const running = runBanks(S, now, fresh);
  if (running.length) S.turnEnds = Math.min(...running.map((s) => bankDue(S, s)));
  else if ((S.phase === 'play' || S.phase === 'opening') && S.settings.timer > 0) {
    if (fresh || !S.turnEnds) S.turnEnds = now + S.settings.timer * 1000;
  } else S.turnEnds = null;
  if (botDue(S)) {
    if (fresh || !S.botAt) S.botAt = now + BOT_DELAY;
  } else S.botAt = null;
  const times = [S.turnEnds, S.botAt].filter(Boolean);
  S.deadline = times.length ? Math.min(...times) : null;
}

// ---------------------------------------------------------------- the time bank

/**
 * The places whose time bank is running: the player on turn, or, while opening cards are chosen, whoever
 * hasn't put one down (with partners, each color's first partner).
 */
function bankRunning(S) {
  if (!S.settings.bank) return [];
  if (S.phase === 'play') return S.turn ? [S.turn] : [];
  if (S.phase === 'opening' && S.opening) return SEATS.filter((s) => !S.opening.picks[s] && S.hands[s].length);
  return [];
}

/** Ms left in a seat's bank at `now`. */
const bankLeft = (S, s, now) => Math.max(0, S.bank[s] - (S.bankFrom[s] != null ? now - S.bankFrom[s] : 0));

/** When a running seat must have moved: its bank, then BANK_GRACE more. */
const bankDue = (S, s) => S.bankFrom[s] + S.bank[s] + BANK_GRACE;

/**
 * Brings the banks up to date after any change: a seat that has moved has
 * the time it took taken off, and a seat now on the clock starts running.
 * `restart`: a new turn, so a seat still running (one playing on while the
 * other has no cards, say) starts its next move afresh, with its grace.
 * Returns the seats running.
 */
function runBanks(S, now, restart) {
  const running = bankRunning(S);
  for (const s of SPOTS) {
    if (!has(S.bank, s)) continue; // a place not in this game
    if (S.bankFrom[s] != null && (restart || !running.includes(s))) {
      S.bank[s] = bankLeft(S, s, now);
      S.bankFrom[s] = null;
    }
    if (running.includes(s) && S.bankFrom[s] == null) S.bankFrom[s] = now;
  }
  return running;
}

/**
 * The place whose player is keeping the game waiting and can be nudged, or
 * null: with no turn timer, the player whose turn it is, or the one player
 * still to choose an opening card. Never a bot, or someone offline (they can
 * be taken over instead).
 */
function nudgeTarget(S) {
  if (S.settings.timer || S.settings.bank) return null;
  let seat = null;
  if (S.phase === 'play') seat = S.turn;
  else if (S.phase === 'opening' && S.opening) {
    const waiting = SEATS.filter((s) => !S.opening.picks[s] && S.hands[s].length);
    if (waiting.length === 1) seat = waiting[0];
  }
  const id = seat && seated(S, seat);
  return id && !S.players[id].bot && S.players[id].online ? seat : null;
}

/** Ms until the player keeping the game waiting may be nudged (again), counted from their turn's start and the last nudge. */
const nudgeWait = (S, now) => Math.max(0, (S.waitFrom ?? now) + NUDGE_AFTER - now, S.nudge.at != null ? S.nudge.at + NUDGE_EVERY - now : 0);

/**
 * The host calls this once S.deadline has passed: the bot makes its move, or
 * the player whose clock ran out (their turn timer, or their time bank and
 * the grace after it) discards their lowest card. While opening cards are
 * being chosen, anyone who hasn't chosen in time has their middle card placed
 * for them. A move the next player planned is made then too. Returns true if
 * anything changed.
 */
export function expire(S, now = Date.now()) {
  if (!S.deadline || now < S.deadline) return false;
  const bot = S.botAt && now >= S.botAt ? botDue(S) : null;
  if (bot) {
    S.botAt = null;
    const a = botChoice(viewFor(S, bot, now), luck(S, 'bot'), S.players[bot].level);
    // the bot only ever sends a move its view allows; if the rules still refuse it, it discards
    if (!a || act(S, bot, a, { now })) {
      const spot = spotOf(S.players[bot]);
      if (S.phase === 'play' && S.turn === spot) discardCard(S, spot, lowest(S.hands[spot], S.settings.rules));
    }
  } else if (S.turnEnds && now >= S.turnEnds && S.phase === 'play') {
    S.turnEnds = null;
    // a card the clock discards (a turn timer, or an empty time bank and its grace) is the player's move: against
    // the bot, Undo takes back just that and the bot's reply, as for a move they made themselves
    keepForUndo(S, S.turn);
    discardCard(S, S.turn, lowest(S.hands[S.turn], S.settings.rules), true);
  } else if (S.turnEnds && now >= S.turnEnds && S.phase === 'opening') {
    S.turnEnds = null;
    const { round } = S.opening;
    for (const s of SEATS) {
      if (S.phase !== 'opening' || S.opening.round !== round) break; // both are down: on to the next round, or play
      if (S.opening.picks[s] || !S.hands[s].length) continue;
      // with a time bank, each player is on their own clock: only those whose time is up
      if (S.settings.bank && !(S.bankFrom[s] != null && bankDue(S, s) <= now)) continue;
      const cols = openingCols(S.board, s, round);
      if (cols.length) placeOpening(S, s, middleCard(S.hands[s]), cols[0]); // a seat whose player has gone too
    }
  }
  runPlan(S, now);
  tidy(S);
  schedule(S, now);
  return true;
}

/**
 * The chance in the game: Math.random, except in the daily deal, where
 * everyone gets the same coin toss and the same choices from the bot for the
 * same moves (seeded by the day, what it's for, and the move it comes after).
 * @returns {() => number}
 */
function luck(S, what) {
  return S.daily ? seededRandom(`outrank ${S.daily} ${what} ${S.moves}`) : Math.random;
}

/** The player sitting in a place (see SPOTS; in a two-player game, a color), or null. */
export const seated = (S, spot) => Object.keys(S.players).find((id) => spotOf(S.players[id]) === spot) || null;

/** People watching, in the order they arrived. */
export const watchers = (S) =>
  Object.keys(S.players).filter((id) => !S.players[id].seat).sort((a, b) => S.players[a].seq - S.players[b].seq);

/** In the lobby, newcomers take a free seat (Red first, then Black, then with partners Red 2 and Black 2). Otherwise they watch. */
export function addPlayer(S, id, name) {
  S.players[id] = { name: clean(name, 20) || 'Player', seat: null, online: true, seq: ++S.seq };
  if (S.phase === 'lobby' || S.phase === 'over') sit(S.players[id], spotsOf(S).find((s) => !seated(S, s)) || null);
  claimStatsRow(S.stats.players, S.players, id); // someone back as a new player keeps their row
  claimMatchPlace(S, id); // and their place in a match
  if (S.phase === 'lobby') matchColors(S); // in the colors the match's next game gives them
}

const nameKey = (name) => String(name || '').trim().toLowerCase();
const gameOn = (S) => S.phase === 'opening' || S.phase === 'play';

/**
 * Someone back as a new player (after leaving between games of a match, say)
 * takes over their old place in the match, wins and all, the way the
 * scoreboard keeps their row: a match player with the same name, case aside,
 * who isn't online any more becomes this player. Not while that player still
 * sits in a game under way, though: they may come back and finish it (this
 * might be someone else of the same name, or the same person on another
 * device, who can take over the seat once it's free, and the place with it).
 * The game just finished, and the ratings of its moves, follow them too.
 * With partners, the same goes for either partner of a side.
 */
function claimMatchPlace(S, id) {
  const m = S.match;
  if (!m) return;
  const everyone = m.ids.flatMap((k) => sideIds(m, k));
  if (everyone.includes(id)) return;
  const key = nameKey(S.players[id].name);
  const here = (k) => has(S.players, k) && (S.players[k].online || (!!S.players[k].seat && gameOn(S)));
  const old = everyone.find((k) => !BOT_IDS.includes(k) && nameKey(m.names[k]) === key && !here(k));
  if (!old) return;
  const swap = (x) => (x === old ? id : x);
  m.ids = m.ids.map(swap);
  if (m.mates) m.mates = Object.fromEntries(Object.entries(m.mates).map(([k, v]) => [swap(k), swap(v)]));
  if (has(m.wins, old)) {
    m.wins[id] = m.wins[old] || 0;
    delete m.wins[old];
  }
  m.names[id] = S.players[id].name;
  delete m.names[old];
  if (m.last) m.last = { R: swap(m.last.R), B: swap(m.last.B) };
  if (m.champ === old) m.champ = id;
  // the result screen's places, so they see "You lost" and their own discards, and their own better moves
  if (S.final) for (const s of SPOTS) if (has(S.final, s)) S.final[s] = swap(S.final[s]);
  for (const h of S.history) if (h.rate?.by === old) h.rate.by = id;
}

/**
 * The host turns partners on or off, between games. On: the two new seats,
 * Red 2 and Black 2, go to people watching (first in line for winner stays
 * on, then in the order they arrived), so the first four people play. Off:
 * the second partners watch again, and a bot in either seat goes.
 */
function setPartners(S, on) {
  if (on) {
    S.settings.partners = true;
    const waiting = [...lineOf(S), ...watchers(S)].filter((id, i, all) => all.indexOf(id) === i && S.players[id].online && !S.players[id].bot);
    for (const s of ['R2', 'B2']) if (!seated(S, s) && waiting.length) sit(S.players[waiting.shift()], s);
  } else {
    for (const id of Object.keys(S.players)) {
      if (!S.players[id].slot) continue;
      if (S.players[id].bot) delete S.players[id];
      else sit(S.players[id], null);
    }
    S.settings.partners = false;
  }
  S.rematch = noRematch(S);
  S.streak = noStreak(); // a run of wins was a player's or a pair's: with a new number of players, it starts again
}

/** The people playing a color, first partner first: one, or two with partners (null for an empty place). */
const sideAt = (S, color) => spotsOf(S).filter((s) => colorOf(s) === color).map((s) => seated(S, s));

/** One side of a match, by its key (see S.match): its player, or with partners both. */
const sideIds = (m, k) => (m.mates?.[k] ? [k, m.mates[k]] : [k]);

/** Which side of a match these people are, by its key, or null if they aren't exactly one of its sides. */
const sideKey = (m, ids) => m.ids.find((k) => {
  const side = sideIds(m, k);
  return side.length === ids.length && ids.every((id) => side.includes(id));
}) ?? null;

/**
 * Between games of a match, its two sides sit in the colors its next game
 * gives them, each the other color from its latest game, once both are
 * sitting down (so the waiting room shows the colors Start will use). `won`:
 * a match just won counts too, so the next match carries on the swapping.
 * Partners keep their places within the side (first or second).
 */
function matchColors(S, won = false) {
  const m = S.match, last = m?.last;
  if (!last || (m.champ && !won) || last.R === last.B) return;
  const keys = SEATS.map((c) => sideKey(m, sideAt(S, c)));
  if (!keys[0] || !keys[1] || keys[0] === keys[1]) return;
  for (const id of sideIds(m, last.R)) S.players[id].seat = 'B';
  for (const id of sideIds(m, last.B)) S.players[id].seat = 'R';
}

/** Why a game can't start with the seats as they are, or null. */
/** What a card is worth keeping, by rank, though under 'twoace' a 2 is worth keeping for an ace. */
const worth = (c, rules) => (rules === 'twoace' && rankOf(c) === 2 ? 9 : rankOf(c));

/** The card a player can best spare: the lowest by worth. */
function lowest(hand, rules) {
  return hand.reduce((a, b) => (worth(b, rules) < worth(a, rules) ? b : a));
}

/** The card the clock places for someone who didn't choose an opening card in time: the middle one by rank (the lower of two). */
function middleCard(hand) {
  const byRank = hand.slice().sort((a, b) => rankOf(a) - rankOf(b));
  return byRank[Math.floor((byRank.length - 1) / 2)];
}

/**
 * A discard, face down. `late`: the turn clock ran out, so the game discarded for them. `rate`: how the
 * move rates (see rateMove), or null for one the player didn't choose.
 */
function discardCard(S, spot, card, late = false, rate = null) {
  const color = colorOf(spot);
  const slot = S.hands[spot].indexOf(card);
  S.hands[spot].splice(slot, 1);
  S.discards[color]++;
  const move = { ...moverOf(S, spot), kind: 'discard', card };
  logMove(S, late ? { ...move, late } : move, rate);
  S.lastPlayed[color] = null; // an underdog finish needs the 2 or 3 to be the winner's very last move
  endTurn(S, spot, slot);
}

/** Who a move is by, as the move records it: the color, and with partners the place too. */
const moverOf = (S, spot) => (S.settings.partners ? { seat: colorOf(spot), at: spot } : { seat: spot });

/** The place whose move it was: with partners, `at`; with two players, the color. */
export const moveSpot = (m) => m.at || m.seat;

function seatsProblem(S) {
  for (const s of spotsOf(S)) {
    const id = seated(S, s);
    if (!id || !S.players[id].online) return `${placeName(S, s)} needs a player online.`;
  }
  return null;
}

/**
 * Draws back up to a full hand, from the color's deck. `slot`: where the
 * card just played or discarded sat, so the new card takes its place and the
 * others stay where they were, rather than shifting along under the player's
 * thumb.
 */
function draw(S, spot, slot = null) {
  const hand = S.hands[spot];
  const deck = S.decks[colorOf(spot)];
  while (hand.length < HAND && deck.length) {
    const card = deck.pop();
    if (slot != null && slot >= 0 && slot <= hand.length) {
      hand.splice(slot, 0, card);
      slot = null;
    } else hand.push(card);
  }
}

/**
 * Deals a new game. `daily`: the date of a daily deal (see the daily action), whose shuffle comes from the
 * date, so everyone dealt it that day gets the same cards in the same order. It's a game of its own, outside
 * any match.
 */
function deal(S, daily = null) {
  if (daily) S.match = null;
  else matchBeforeDeal(S);
  const random = daily ? seededRandom(`outrank daily deal ${daily}`) : Math.random;
  S.board = Array(SIZE * SIZE).fill(null);
  for (const s of SEATS) {
    S.decks[s] = shuffled(deckFor(s), random);
    S.discards[s] = 0;
  }
  // a hand for each place, each drawn from its color's deck (with partners, the first partner's first)
  S.hands = bySpot(S, null);
  for (const s of spotsOf(S)) {
    S.hands[s] = [];
    draw(S, s);
  }
  S.phase = 'opening';
  S.opening = { round: 0, picks: { R: null, B: null } };
  Object.assign(S, { turn: null, order: null, last: null, log: [], history: [], moves: 0, lastPlayed: { R: null, B: null }, winner: null, final: null, reason: '', underdog: false, recorded: false, rematch: noRematch(S),
    how: null, drawOffer: null, offeredAt: noOffers(), plans: {}, planGone: {}, undo: [], daily, ended: null, newRecord: null });
  // each player's time bank, full; it starts running when their clock does (see runBanks)
  S.bank = bySpot(S, (S.settings.bank || 0) * 1000);
  S.bankFrom = bySpot(S, null);
  S.gameId = Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  // a game that starts against the bot stays a practice game, even if someone takes the bot's seat part way
  S.practice = anyBot(S);
}

const winsNeeded = (of) => Math.floor(of / 2) + 1; // 2 of a best of 3, 3 of a best of 5

/** A match with at least one game played and nobody yet the winner: changing its length would throw it away. */
const matchUnderWay = (S) => !!S.match && !S.match.champ && S.match.games > 0;

/**
 * Before a deal: a match goes on, starts, or is dropped. It goes on while the
 * two sides who began it are the two sitting down (with partners, the same
 * two pairs), and isn't won yet; each game they swap colors, whatever the
 * seats were. Anyone else at the table, a change of partners, a won match, or
 * a change to its length starts a new one (after a won match, with the colors
 * still swapping). With single games there's none.
 */
function matchBeforeDeal(S) {
  const of = S.settings.bestOf;
  if (!(of > 1)) {
    S.match = null;
    return;
  }
  const m = S.match;
  const keys = m ? SEATS.map((c) => sideKey(m, sideAt(S, c))) : [];
  if (m && !m.champ && m.of === of && keys[0] && keys[1] && keys[0] !== keys[1]) {
    matchColors(S);
    return;
  }
  // straight on from the game that won a match, its two sides start the next one in swapped colors too (from
  // the waiting room they already sit that way, unless the host swapped them back)
  if (m?.champ && S.phase === 'over') matchColors(S, true);
  const red = sideAt(S, 'R'), black = sideAt(S, 'B');
  const ids = [red[0], black[0]];
  S.match = { of, ids, names: {}, wins: {}, draws: 0, games: 0, champ: null, last: null };
  if (red.length > 1) S.match.mates = { [red[0]]: red[1], [black[0]]: black[1] };
  for (const id of [...red, ...black]) S.match.names[id] = S.players[id].name;
  for (const id of ids) S.match.wins[id] = 0;
}

/**
 * After a game, the match counts it. A drawn game doesn't count: the match
 * goes on until a side has won enough games. A game finished by someone else
 * (who took over a seat part way) calls the match off.
 */
function matchAfterGame(S) {
  const m = S.match;
  if (!m || m.champ) return;
  const f = S.final;
  const played = (c) => finalSpots(S).filter((s) => colorOf(s) === c).map((s) => f[s]);
  const kR = f && sideKey(m, played('R')), kB = f && sideKey(m, played('B'));
  if (!kR || !kB || kR === kB) {
    S.match = null;
    return;
  }
  m.games++;
  m.last = { R: kR, B: kB };
  for (const id of m.ids.flatMap((k) => sideIds(m, k))) if (has(S.players, id)) m.names[id] = S.players[id].name;
  if (S.winner === 'draw') m.draws++;
  else {
    const k = S.winner === 'R' ? kR : kB;
    m.wins[k]++;
    if (m.wins[k] >= winsNeeded(m.of)) m.champ = k;
  }
}

/**
 * Puts a seat's opening card face down in its home row: chosen by the player,
 * or by the clock for someone who ran out of time. Once both are down, they're
 * turned up. The pick remembers the card's slot in the hand, for the card
 * drawn after it.
 */
function placeOpening(S, seat, card, col) {
  const slot = S.hands[seat].indexOf(card);
  S.hands[seat].splice(slot, 1);
  S.opening.picks[seat] = { card, col, slot };
  if (SEATS.every((s) => S.opening.picks[s])) resolveOpening(S);
}

/**
 * Records a move as the latest one, in the move log, and in the whole game's
 * history. `rate` (how the move rates, see rateMove) goes on the history's
 * entry only, which players see once the game is over.
 */
function logMove(S, move, rate = null) {
  // the bot's moves say so, even after someone takes its seat (the list otherwise names whoever plays the seat now)
  const spot = move.seat && moveSpot(move);
  if (spot && botIn(S, spot)) move = { ...move, bot: true };
  if (move.seat) drawAfterMove(S, move);
  const mover = spot && seated(S, spot);
  // the note about a plan that couldn't be made goes once they've moved, and so does a plan still waiting (on a
  // draw offer, see runPlan): it was for this turn
  if (mover) {
    delete S.planGone[mover];
    delete S.plans[mover];
  }
  const entry = { n: ++S.moves, ...move };
  S.last = { ...entry };
  S.log.push(entry);
  if (S.log.length > LOG_MAX) S.log.splice(0, S.log.length - LOG_MAX);
  S.history.push(rate ? { ...entry, rate } : entry);
}

/**
 * A move made with a draw on offer: one already turned down goes, and a move
 * chosen by the side it was offered to turns it down. Only a person's own
 * choice answers an offer: a card the clock discarded doesn't, nor does a bot
 * whose partner is a person (the answer is theirs). A color played only by
 * bots answers at once (see the draw action), so its moves don't need to. A
 * planned move waits while an offer is open to its player (see runPlan), and
 * is made the moment they turn it down: the offer still shows as turned down
 * until the next move after that, so the others see the answer.
 */
function drawAfterMove(S, move) {
  const o = S.drawOffer;
  if (!o) return;
  if (o.declined) {
    if (!move.planned) S.drawOffer = null;
  } else if (o.seat !== move.seat && !move.late && (!move.bot || allBots(S, move.seat))) o.declined = true;
}

/** Whether every place of a color is a practice bot's. */
const allBots = (S, color) => spotsOf(S).filter((s) => colorOf(s) === color).every((s) => botIn(S, s));

/** Whether a draw is on offer to a color, waiting for its answer. */
const offeredTo = (S, color) => !!S.drawOffer && !S.drawOffer.declined && S.drawOffer.seat !== color;

/**
 * Both opening cards are in: turn them up, and the lower card starts. A tie
 * goes again, each player choosing a space beside their earlier opening cards.
 * If a player has run out of room or cards for that, a coin toss decides.
 * (With partners, each color's first partner places its opening cards.)
 */
function resolveOpening(S) {
  const { round, picks } = S.opening;
  for (const s of SEATS) S.board[cellAt(HOME[s], picks[s].col)] = { card: picks[s].card, seat: s, depth: 1, under: [] };
  // cells: where each went (Red's, then Black's), so the game can be replayed afterwards
  logMove(S, { seat: null, kind: 'open', cards: { R: picks.R.card, B: picks.B.card }, cells: SEATS.map((s) => cellAt(HOME[s], picks[s].col)) });
  if (S.drawOffer?.declined) S.drawOffer = null; // turned down during the opening: it shows until the cards are turned up
  const r = rankOf(picks.R.card), b = rankOf(picks.B.card);
  if (r === b && SEATS.every((s) => spotHasCards(S, s) && openingCols(S.board, s, round + 1).length)) {
    S.opening = { round: round + 1, picks: { R: null, B: null } };
    for (const s of SEATS) draw(S, s, picks[s].slot);
    return;
  }
  S.opening = null;
  S.phase = 'play';
  for (const s of SEATS) draw(S, s, picks[s].slot); // both hands are full before the first move
  const first = r === b ? SEATS[rnd(2, luck(S, 'toss'))] : r < b ? 'R' : 'B';
  if (!S.settings.partners) {
    startTurn(S, first);
    return;
  }
  // With partners, the lower card's second partner, who hasn't played yet, moves first; then the other color's second
  // partner, then the two who placed opening cards, and round again. So the colors take turns, and over the game each
  // partner makes about as many moves as the other (the first partner's opening card counting as one)
  S.order = [`${first}2`, `${OTHER[first]}2`, first, OTHER[first]];
  startTurn(S, S.order[0]);
}

function startTurn(S, spot) {
  S.turn = spot;
  draw(S, spot); // already full, except in a game saved before players drew at the end of their turn
}

/**
 * The place whose turn comes after `spot`'s: the next in the order of turns
 * with a card left, or `spot` itself if nobody else has one; null when no
 * place has a card. With partners, a player whose cards have run out while
 * their partner still has some is skipped.
 */
function nextSpot(S, spot) {
  const order = S.order || SEATS;
  const i = order.indexOf(spot);
  for (let k = 1; k <= order.length; k++) {
    const s = order[(i + k) % order.length];
    if (spotHasCards(S, s)) return s;
  }
  return null;
}

/**
 * After a move: the player draws back up straight away, so they can plan
 * their next move during the other players' turns. Then the next player with
 * cards left goes; the game ends when nobody has any.
 */
function endTurn(S, spot, slot = null) {
  draw(S, spot, slot);
  const next = nextSpot(S, spot);
  if (next) startTurn(S, next);
  else finish(S);
}

/**
 * The game is over: played out, or ended early by `early` ({ winner, reason,
 * how }: a resignation, or a draw both players agreed to). Either way it
 * counts on the scoreboard and in a match.
 */
function finish(S, early = null) {
  S.phase = 'over';
  S.turn = null;
  S.opening = null;
  S.drawOffer = null;
  // nothing is taken back once a game is over, and no plan is left waiting
  Object.assign(S, { undo: [], plans: {}, planGone: {} });
  const ids = bySpot(S, null);
  for (const s of spotsOf(S)) ids[s] = seated(S, s);
  S.final = { ...ids, names: Object.fromEntries(spotsOf(S).map((s) => [s, ids[s] ? S.players[ids[s]].name : ''])) };
  const n = score(S.board, S.settings.rules);
  const { winner, reason } = early || (n.R !== n.B ? bySpaces(n, S.settings.rules) : S.settings.tiebreak ? tiebreak(S, n.R) : { winner: 'draw', reason: `${levelOn(S, n.R)}.` });
  S.winner = winner;
  S.reason = reason;
  S.how = early ? early.how : null;
  S.underdog = !early && winner !== 'draw' && !!S.lastPlayed[winner] && rankOf(S.lastPlayed[winner]) <= 3;
  recordGame(S);
  matchAfterGame(S);
  stayOnAfterGame(S);
}

/**
 * Winner stays on, after a game: the loser's seat goes to the first person in
 * line who's online, and the loser joins the back of the line. Someone in line
 * who's offline keeps their place, and the next person goes instead; with
 * nobody to go, nothing changes.
 * - In a match, the line waits for the match to be won: then the match's loser steps down.
 * - On a draw, whoever already held the table (won the game before) keeps it, and the other player steps
 *   down. With neither holding it (their first game together, say), both stay and play again.
 * - A practice bot gives its seat to the next in line after any game, won or lost, so it only plays while
 *   nobody is waiting; the person who played it stays.
 * - Not after a daily deal, which is someone's game against the bot.
 * - With partners, it goes by pairs: the losing pair's two seats go to the next two in line (with only one
 *   waiting, they take the first partner's seat, and the second partner stays on). The winning pair holds
 *   the table, and a run of wins is theirs together.
 * - A win by anyone else ends the run of wins of whoever held the table: one of RUN_TO_END or more is noted
 *   in S.ended, so the result can make something of it.
 * - A practice game (one with a bot in it, or that started with one) counts for runs no more than it does on
 *   the scoreboard: a win there adds to nobody's run and starts none, so it can't grow the night's longest
 *   run either. A loss there still ends the loser's run, as any loss does, so whoever is told there's a run
 *   to end (stakeText in ui.js) can end it, bot partner or not.
 * - The night's longest run (S.longest) grows with the run that set it. A run that goes past a longest run
 *   before it takes its place, and is noted in S.newRecord for the result.
 */
function stayOnAfterGame(S) {
  S.ended = null;
  S.newRecord = null;
  if (!S.settings.stayOn || S.daily || !S.final) return;
  if (S.match && !S.match.champ) return;
  const f = S.final;
  const spots = finalSpots(S);
  const bots = spots.filter((s) => botIn(S, s));
  const practice = S.practice || bots.length > 0;
  const person = (id) => !!id && has(S.players, id) && !S.players[id].bot;
  // the people who played a color (bots don't hold the table)
  const people = (c) => spots.filter((s) => colorOf(s) === c).map((s) => f[s]).filter(person);
  const holding = [S.streak.id, S.streak.mate].filter(Boolean);
  const holds = (ids) => ids.length > 0 && ids.length === holding.length && ids.every((id) => holding.includes(id));
  if (S.winner !== 'draw') {
    const [w, mate] = people(S.winner);
    const kept = !!w && holds(people(S.winner));
    if (!kept && holding.length && S.streak.n >= RUN_TO_END) S.ended = { n: S.streak.n, ...whose(S, S.streak) };
    if (practice) {
      // a practice win holds nothing: a run it kept stays as it was, and any other run is over
      if (!kept) S.streak = noStreak();
    } else {
      const won = kept ? S.streak.n + 1 : 1;
      // a win whose players have all left the room holds nothing, and still ends whoever's run of wins it was
      S.streak = !w ? noStreak() : mate ? { id: w, n: won, mate } : { id: w, n: won };
    }
    // the night's longest run: the run that set it grows on; any other is over. A run going past it takes its place
    const n = S.streak.n;
    const kind = runKind(S);
    const was = S.longest[kind];
    if (kept && was?.live) was.n = n;
    settleLongest(S);
    if (!practice && n >= RUN_FROM && !was?.live && (!was || n > was.n)) {
      if (was) S.newRecord = n;
      S.longest[kind] = longestNow(S);
    }
  }
  let out = bots;
  if (!bots.length) {
    if (S.winner !== 'draw') out = spots.filter((s) => colorOf(s) === OTHER[S.winner]);
    else {
      const holder = SEATS.find((c) => holds(people(c)));
      out = holder ? spots.filter((s) => colorOf(s) === OTHER[holder]) : [];
    }
  }
  // the line as it stood after the game: someone stepping down goes to its back, behind everyone already waiting
  const waiting = lineOf(S).filter((id) => S.players[id].online);
  const off = [];
  for (const s of out) {
    const next = waiting.shift();
    if (!next) break;
    const was = seated(S, s);
    if (was && S.players[was].bot) delete S.players[was];
    else if (was) {
      sit(S.players[was], null);
      off.push(was); // the loser goes to the back of the line
    }
    sit(S.players[next], s);
    S.line = S.line.filter((id) => id !== next);
  }
  S.line.push(...off);
  S.rematch = noRematch(S);
}

/** Whose a run of wins is, with their names too, so the screen can still name them once they've left the room. */
function whose(S, run) {
  const name = (id) => S.players[id]?.name || '';
  return { id: run.id, name: name(run.id), ...(run.mate ? { mate: run.mate, mateName: name(run.mate) } : {}) };
}

/** The run going on, as the night's longest (see S.longest): it grows with it while it lasts. */
const longestNow = (S) => ({ n: S.streak.n, ...whose(S, S.streak), live: true });

/**
 * Winner stays on: a longest run whose own run is over (its holder lost, left
 * the table, or the count started again) stops growing. Whoever goes past it
 * next takes its place.
 */
function settleLongest(S) {
  for (const r of Object.values(S.longest)) if (r?.live && (r.id !== S.streak.id || r.n !== S.streak.n)) r.live = false;
}

/** Winner stays on: the line as it stands, first in line first: only people still here and watching. */
export const lineOf = (S) => S.line.filter((id, i) => has(S.players, id) && !S.players[id].seat && !S.players[id].bot && S.line.indexOf(id) === i);

/**
 * After any change: drops what's left over from players who've gone or moved:
 * places in line of people now playing or gone, a run of wins whose holder
 * isn't playing any more (with partners, either of the pair, a pair split up,
 * or a side someone new has joined), and with it the growing of the night's
 * longest run, if that was the one, and plans made by someone no longer
 * sitting in a game.
 */
function tidy(S) {
  if (!S.settings.stayOn) S.line = [];
  else S.line = lineOf(S);
  const run = S.streak;
  const holding = [run.id, run.mate].filter(Boolean);
  const gone = holding.some((id) => !has(S.players, id) || !S.players[id].seat || S.players[id].bot);
  // A run is its side's: the people playing the holder's color now must be the ones who won it. So it also starts
  // again when someone new joins that side (a person taking a bot partner's seat, say): otherwise that side's own
  // next win would read as ending it, and whoever faces them would be told of a run that ends whoever wins
  const side = gone || !holding.length ? [] : sideAt(S, S.players[holding[0]].seat).filter((id) => !!id && !S.players[id].bot);
  if (holding.length && (gone || side.length !== holding.length || side.some((id) => !holding.includes(id)))) S.streak = noStreak();
  settleLongest(S);
  for (const k of ['plans', 'planGone']) {
    for (const id of Object.keys(S[k])) if (!has(S.players, id) || !S.players[id].seat || S.phase !== 'play') delete S[k][id];
  }
}

/** A draw both sides agreed to, as finish() takes it. */
const agreed = (S) => ({ winner: 'draw', reason: `Both ${S.settings.partners ? 'sides' : 'players'} agreed to a draw.`, how: 'agreed' });

function bySpaces(n, rules) {
  const w = n.R > n.B ? 'R' : 'B';
  const which = rules === 'cutoff' ? ' linked to home' : '';
  return { winner: w, reason: `${SEAT_NAMES[w]} holds ${spacesText(n[w])}${which} to ${SEAT_NAMES[OTHER[w]]}’s ${n[OTHER[w]]}.` };
}

const cards = (k) => `${k} card${k === 1 ? '' : 's'}`;
const spacesText = (k) => `${k} space${k === 1 ? '' : 's'}`;

/**
 * A game level on the spaces that count, in words: "Both players hold 3 spaces", or under 'cutoff' "Both
 * players have 3 spaces linked to home". With partners, "Both sides".
 */
function levelOn(S, k) {
  const both = S.settings.partners ? 'Both sides' : 'Both players';
  return S.settings.rules === 'cutoff' ? `${both} have ${spacesText(k)} linked to home` : `${both} hold ${spacesText(k)}`;
}

/**
 * A game level on spaces: more spaces still linked to home wins, then fewer
 * discards; otherwise a draw. Under 'cutoff' the spaces that count are the
 * linked ones already, so it comes down to the discards.
 */
function tiebreak(S, held) {
  const l = { R: linked(S.board, 'R').size, B: linked(S.board, 'B').size };
  const d = S.discards;
  const level = levelOn(S, held);
  if (l.R !== l.B) {
    const w = l.R > l.B ? 'R' : 'B', o = OTHER[w];
    return { winner: w, reason: `${level}. Tiebreak: ${SEAT_NAMES[w]} has ${l[w]} still linked to home, ${SEAT_NAMES[o]} ${l[o]}.` };
  }
  const linkedToo = S.settings.rules === 'cutoff' ? '' : `, ${l.R} of them linked to home`;
  if (d.R !== d.B) {
    const w = d.R < d.B ? 'R' : 'B', o = OTHER[w];
    return { winner: w, reason: `${level}${linkedToo}. Tiebreak: ${SEAT_NAMES[w]} discarded ${cards(d[w])}, ${SEAT_NAMES[o]} ${cards(d[o])}.` };
  }
  return { winner: 'draw', reason: `${level}${linkedToo}, and each discarded ${cards(d.R)}.` };
}

function recordGame(S) {
  if (S.recorded) return;
  S.recorded = true;
  if (S.practice || anyBot(S)) return; // practice games against the bot don't count
  S.stats.games++;
  if (S.winner === 'draw') S.stats.draws++;
  const n = score(S.board, S.settings.rules);
  // with partners, each of the four: both partners get the win, and their color's spaces
  for (const s of spotsOf(S)) {
    const id = seated(S, s);
    if (!id) continue;
    const st = S.stats.players[id] || (S.stats.players[id] = { name: '', played: 0, won: 0, spaces: 0 });
    st.name = S.players[id].name;
    st.played++;
    st.spaces += n[colorOf(s)];
    if (S.winner === colorOf(s)) st.won++;
  }
}

/**
 * Someone watching sits in a seat mid-game, in place of a player who left (or
 * the bot). A draw offer was between the two who were playing, so it goes. If
 * the seat is on the clock, they get a turn of their own: the full time, and
 * the wait before anyone can nudge them, not what was left of the last
 * player's. Someone back as a new player, sitting in for their old self,
 * takes their old place in a match too (see claimMatchPlace).
 */
function takeOver(S, id, spot) {
  sit(S.players[id], spot);
  S.drawOffer = null;
  const onClock = S.phase === 'play' ? S.turn === spot : !!S.opening && SEATS.includes(spot) && !S.opening.picks[spot];
  if (onClock) S.clockKey = ''; // schedule() starts the turn over (a time bank keeps what it has, with its grace afresh)
  claimMatchPlace(S, id);
  // moves can't be taken back past someone new sitting down, and a daily deal is one person's game against the bot
  S.undo = [];
  S.daily = null;
}

// ---------------------------------------------------------------- taking moves back, and planning them

/**
 * Whether the player in `seat` may take moves back: a person playing the practice bot, during the game,
 * outside the daily deal. Two-player games only: with partners, a move taken back would undo other people's.
 */
const mayTakeBack = (S, seat) =>
  S.phase === 'play' && !S.daily && !S.settings.partners && !!seat && !!seated(S, seat) && !botIn(S, seat) && botIn(S, OTHER[seat]) && S.history.length === S.moves;

/**
 * The game as it stands before a player's move, for taking it back: what a
 * move changes that the history can't give back. The board, the move log and
 * the latest move are rebuilt from the history. A time bank goes back to what
 * it had when that turn began, as a turn timer starts the turn afresh.
 */
function snapshot(S) {
  return {
    moves: S.moves,
    turn: S.turn,
    decks: { R: S.decks.R.slice(), B: S.decks.B.slice() },
    hands: { R: S.hands.R.slice(), B: S.hands.B.slice() },
    discards: { ...S.discards },
    lastPlayed: { ...S.lastPlayed },
    offeredAt: { ...S.offeredAt },
    drawOffer: S.drawOffer && { ...S.drawOffer },
    bank: { ...S.bank },
  };
}

/** A person playing the practice bot is about to move: keep the game as it is, so the move can be taken back. */
function keepForUndo(S, seat) {
  if (mayTakeBack(S, seat)) S.undo.push(snapshot(S));
}

/** Puts the game back as it was before the player's latest move: the bot's reply goes too. */
function takeBack(S) {
  const snap = S.undo.pop();
  S.history = S.history.slice(0, snap.moves);
  S.moves = snap.moves;
  S.log = S.history.slice(-LOG_MAX).map(unrated);
  S.last = S.log.length ? { ...S.log[S.log.length - 1] } : null;
  S.board = boardAfterMoves(S.history);
  for (const k of ['turn', 'decks', 'hands', 'discards', 'lastPlayed', 'offeredAt', 'drawOffer', 'bank']) S[k] = snap[k];
  Object.assign(S, { bankFrom: bankStopped(), plans: {}, planGone: {}, botAt: null, clockKey: '' }); // the turn's clock starts afresh
}

/**
 * Plays a card on a space for the player in place `spot`, once it's their
 * turn: the error if it can't go there, or null. `planned`: the move was
 * planned during someone else's turn, and is made as theirs starts.
 */
function playCard(S, id, spot, card, cell, now, planned = false) {
  const seat = colorOf(spot);
  const i = S.hands[spot].indexOf(card);
  if (i < 0) return 'That card isn’t in your hand.';
  if (!Number.isInteger(cell) || cell < 0 || cell >= SIZE * SIZE) return 'Pick a space on the board.';
  const top = S.board[cell];
  const rules = S.settings.rules;
  if (top && rankOf(top.card) === rankOf(card)) return 'A card can’t go on one of the same rank.';
  if (top && !beats(rankOf(card), rankOf(top.card), rules)) return `A ${rankName(rankOf(card))} can’t beat a ${rankName(rankOf(top.card))}.`;
  if (!legalCells(S.board, seat, rankOf(card), rules).includes(cell)) return 'That space doesn’t link back to your home row.';
  keepForUndo(S, spot);
  const rate = rateMove(S, id, card, cell, now);
  S.hands[spot].splice(i, 1);
  // the covered cards stay in the pile, face up, so anyone can see what's underneath (newest first)
  const under = top ? [{ card: top.card, seat: top.seat }, ...(top.under || [])] : [];
  S.board[cell] = { card, seat, depth: (top?.depth || 0) + 1, under };
  const move = { ...moverOf(S, spot), kind: 'play', card, cell, took: top && top.seat !== seat ? top.card : null };
  logMove(S, planned ? { ...move, planned: true } : move, rate);
  S.lastPlayed[seat] = card;
  endTurn(S, spot, i);
  return null;
}

/**
 * The player whose turn has just begun planned their move: it's made now if
 * it still can be, or dropped with a note to them (the moves since may have
 * taken the space, or cut it off from their home row, or with partners their
 * partner may have played there first: a plan never covers a partner's card
 * it didn't mean to). Each player's turn begins with at most one plan, so
 * this goes round at most once per place. While a draw is offered to them,
 * the plan waits: playing it would turn the offer down before they've seen
 * it. Once they answer, it's made (act() comes back here after every action).
 */
function runPlan(S, now) {
  for (let i = 0; i < SPOTS.length && S.phase === 'play'; i++) {
    const id = seated(S, S.turn);
    if (!id || !has(S.plans, id) || offeredTo(S, colorOf(S.turn))) return;
    const plan = S.plans[id];
    delete S.plans[id];
    const top = S.board[plan.cell];
    // their own color holds the space now, and didn't when they planned (saves from before plans kept it: an empty space)
    const covered = !!top && top.seat === colorOf(S.turn) && top.card !== (plan.held ?? null);
    if (covered || playCard(S, id, S.turn, plan.card, plan.cell, now, true)) {
      S.planGone[id] = { card: plan.card, cell: plan.cell };
      return;
    }
  }
}

// ---------------------------------------------------------------- actions

// Each handler gets (S, action, ctx) and returns an error string to refuse,
// or nothing to accept. ctx = { id, p, seat, spot, phase, isHost, now }.
const ACTIONS = {
  // Take a seat ({ seat: 'R' | 'B' }) or watch ({ seat: null }). A seat whose
  // player is offline can be taken: between games at once, and during a game
  // once they've been gone TAKEOVER_AFTER, so a dropped connection can come back.
  // With partners, a seat is one of the four places (see SPOTS).
  seat(S, a, { id, p, phase, now }) {
    const target = a.seat ?? null;
    if (target !== null && !spotsOf(S).includes(target)) return 'Unknown seat.';
    const holder = target && seated(S, target);
    const h = holder ? S.players[holder] : null;
    if (phase === 'lobby' || phase === 'over') {
      if (h && holder !== id && h.online && !h.bot) return `${h.name} is already playing ${placeName(S, target)}.`;
      if (h?.bot && holder !== id) delete S.players[holder]; // a person takes the bot's seat
      else if (h && holder !== id) sit(h, null);
      sit(p, target);
      S.rematch = noRematch(S); // a rematch is between the players sitting down
      claimMatchPlace(S, id); // someone back as a new player, sitting in for their old self in a match
      if (phase === 'lobby') matchColors(S);
      return;
    }
    if (p.seat) return 'You’re in the middle of a game.';
    if (!target) return;
    if (h?.bot) {
      // someone watching takes over from the bot, mid-game, with its hand
      delete S.players[holder];
      return takeOver(S, id, target);
    }
    if (h && h.online) return `${h.name} is still playing ${placeName(S, target)}.`;
    const gone = h ? now - (h.offlineAt ?? 0) : Infinity;
    if (gone < TAKEOVER_AFTER) {
      return `${h.name} only just dropped out. If they’re not back in ${Math.ceil((TAKEOVER_AFTER - gone) / 1000)} seconds, you can take over.`;
    }
    if (h) sit(h, null);
    takeOver(S, id, target);
  },

  // Between games, the host swaps colors: everyone sitting down moves to the other color (partners stay
  // together, and in their places). With partners, { partners: true } changes who partners whom instead:
  // Red 1 stays put and the other three move round, so each press gives Red 1 the next of the three.
  swap(S, a, { isHost, phase }) {
    if (!isHost) return 'Only the host can swap colors.';
    if (phase !== 'lobby' && phase !== 'over') return 'Swap colors between games.';
    const at = bySpot(S, null);
    for (const s of spotsOf(S)) at[s] = seated(S, s);
    if (a.partners === true) {
      if (!S.settings.partners) return 'Partners are for four players.';
      for (const [s, id] of [['B', at.B2], ['R2', at.B], ['B2', at.R2]]) if (id) sit(S.players[id], s);
    } else for (const id of Object.values(at)) if (id) S.players[id].seat = OTHER[S.players[id].seat];
    S.rematch = noRematch(S);
  },

  kick(S, a, { isHost }) {
    if (!isHost) return 'Only the host can remove players.';
    const target = String(a.id);
    if (target === S.host || !has(S.players, target)) return 'Can’t remove that player.';
    const p = S.players[target];
    if ((S.phase === 'opening' || S.phase === 'play') && p.seat && p.online) return `${p.name} is playing: you can remove them if they go offline.`;
    delete S.players[target]; // a seat left empty mid-game can be taken by someone watching
    S.rematch = noRematch(S);
  },

  // Starts a game; { swap: true } swaps colors first (in a match they swap by themselves anyway). Nothing
  // changes unless the game can start.
  start(S, a, { isHost, phase }) {
    if (!isHost) return 'Only the host can start the game.';
    if (phase !== 'lobby' && phase !== 'over') return 'The game has already started.';
    const no = seatsProblem(S);
    if (no) return no;
    if (a.swap) for (const id of spotsOf(S).map((s) => seated(S, s))) S.players[id].seat = OTHER[S.players[id].seat];
    deal(S);
  },

  // Between games, the host ends a match part way, so the next game starts a new one.
  endMatch(S, a, { isHost, phase }) {
    if (!isHost) return 'Only the host can end the match.';
    if (phase !== 'lobby' && phase !== 'over') return 'End the match between games.';
    S.match = null;
  },

  // After a game, a player says they'd play again ({ want: false } takes it back). Once everyone sitting down
  // does (both players, or with partners all four), the next game starts. A bot is always up for another game.
  rematch(S, a, { spot, phase }) {
    if (phase !== 'over' || !spot) return 'The players can ask for a rematch after a game.';
    const want = a.want !== false;
    if (want && spotsOf(S).every((s) => s === spot || S.rematch[s] || botIn(S, s))) {
      // the last yes starts the game, so it waits until everyone is here
      const no = seatsProblem(S);
      if (no) return no;
      deal(S);
      return;
    }
    S.rematch[spot] = want;
  },

  // Between games, the host's settings: any of { tiebreak: true | false, rules: one of RULES, timer: one of
  // TIMER_CHOICES, bank: one of BANK_CHOICES, bestOf: one of MATCH_CHOICES, stayOn: true | false, partners:
  // true | false }. A new match length starts a new match: while one is under way, that takes { endMatch:
  // true } as well, so a score isn't wiped without the host saying so. A turn timer and a time bank don't go
  // together: choosing one turns the other off. Turning winner stays on off empties the line. Partners (four
  // players, two to a color) or not changes who sits down: see setPartners. A run of wins counts games or
  // matches, so going from one to the other starts it again.
  settings(S, a, { isHost, phase }) {
    if (!isHost) return 'Only the host can change the settings.';
    if (phase !== 'lobby' && phase !== 'over') return 'Change the settings between games.';
    if (a.tiebreak !== undefined && typeof a.tiebreak !== 'boolean') return 'Unknown setting.';
    if (a.stayOn !== undefined && typeof a.stayOn !== 'boolean') return 'Unknown setting.';
    if (a.partners !== undefined && typeof a.partners !== 'boolean') return 'Unknown setting.';
    if (a.rules !== undefined && !RULES.includes(a.rules)) return 'Unknown rules.';
    if (a.timer !== undefined && !TIMER_CHOICES.includes(a.timer)) return 'Pick no turn timer, or 30, 60 or 90 seconds.';
    if (a.bank !== undefined && !BANK_CHOICES.includes(a.bank)) return 'Pick no time bank, or 3, 5 or 10 minutes.';
    if (a.timer > 0 && a.bank > 0) return 'Pick a turn timer or a time bank, not both.';
    if (a.bestOf !== undefined && !MATCH_CHOICES.includes(a.bestOf)) return 'Pick single games, best of 3 or best of 5.';
    const newLength = a.bestOf !== undefined && a.bestOf !== S.settings.bestOf;
    const newPlayers = a.partners !== undefined && a.partners !== !!S.settings.partners;
    if ((newLength || newPlayers) && matchUnderWay(S) && a.endMatch !== true) {
      return newLength ? 'A match is under way. End it first, or keep its length.' : 'A match is under way. End it first, then change the number of players.';
    }
    if (newLength || newPlayers) S.match = null;
    // three games won in a row aren't three matches: from single games to matches or back, the run starts again,
    // and a run just ended or a new record goes from the result too, since it was counted in the other. Each
    // kind keeps its own longest run (see S.longest)
    const newCount = newLength && (a.bestOf > 1) !== (S.settings.bestOf > 1);
    for (const k of ['tiebreak', 'rules', 'timer', 'bank', 'bestOf', 'stayOn']) if (a[k] !== undefined) S.settings[k] = a[k];
    if (a.timer > 0) S.settings.bank = 0;
    if (a.bank > 0) S.settings.timer = 0;
    if (newCount) Object.assign(S, { streak: noStreak(), ended: null, newRecord: null });
    if (newPlayers) setPartners(S, a.partners);
    if (!S.settings.stayOn) Object.assign(S, { line: [], streak: noStreak() });
  },

  // Winner stays on: someone watching joins the line to play next ({ join: true }), or leaves it ({ join: false }).
  line(S, a, { id, p }) {
    if (a.join === false) {
      S.line = S.line.filter((x) => x !== id);
      return;
    }
    if (!S.settings.stayOn) return 'The line is for winner stays on, which the host hasn’t turned on.';
    if (p.seat) return 'You’re playing. Watch first, then you can get in line.';
    if (!S.line.includes(id)) S.line.push(id);
  },

  // Between games, the host starts today's daily deal: the shuffle comes from the date on the host's device,
  // so everyone who plays it that day gets the same cards in the same order. The host plays Red against the
  // bot at Hard, with no Hint and no Undo, so friends can compare how they did without being online together.
  // Nobody else may be playing: the bot takes Black, and an offline player sitting there watches instead.
  // It's a two-player game, so not while partners are set.
  daily(S, a, { id, isHost, phase, now }) {
    if (!isHost) return 'Only the host can start the daily deal.';
    if (phase !== 'lobby' && phase !== 'over') return 'Start the daily deal between games.';
    if (S.settings.partners) return 'The daily deal is a two-player game. Set Players to 2 first.';
    if (matchUnderWay(S)) return 'A match is under way. End it first, then play the daily deal.';
    for (const s of SEATS) {
      const h = seated(S, s);
      if (h && h !== id && !S.players[h].bot && S.players[h].online) return `${S.players[h].name} is playing ${SEAT_NAMES[s]}. The daily deal is you against the bot: ask them to watch first.`;
    }
    for (const s of SEATS) {
      const h = seated(S, s);
      if (h && h !== id) {
        if (S.players[h].bot) delete S.players[h];
        else sit(S.players[h], null);
      }
    }
    sit(S.players[id], 'R');
    S.players[BOT_ID] = { name: BOT_NAMES[0], seat: 'B', online: true, seq: ++S.seq, bot: true, level: DAILY_LEVEL };
    S.rematch = noRematch(S);
    deal(S, dayKey(now));
  },

  // Between games, the host puts the practice bot in an empty seat, or one whose player is offline:
  // { seat, level? } (level: one of BOT_LEVELS, medium if left out). A second one can go in the other
  // seat, to watch the bot play itself. With partners, a bot can take any of the four seats: a partner for
  // someone, or an opponent. { level, id? } changes how well a bot plays (id: BOT_ID if left out). Games
  // with a bot don't count on the scoreboard; removing it is a kick, and anyone can take its seat.
  bot(S, a, { isHost, phase }) {
    if (!isHost) return 'Only the host can add the practice bot.';
    if (phase !== 'lobby' && phase !== 'over') return 'Add the bot between games.';
    if (a.level !== undefined && !BOT_LEVELS.includes(a.level)) return 'Pick easy, medium or hard.';
    if (a.seat === undefined) {
      const id = a.id ?? BOT_ID;
      if (typeof id !== 'string' || !has(S.players, id) || !S.players[id].bot) return 'The practice bot isn’t here.';
      if (a.level !== undefined) S.players[id].level = a.level;
      return;
    }
    if (!spotsOf(S).includes(a.seat)) return 'Unknown seat.';
    const holder = seated(S, a.seat);
    if (holder && S.players[holder].bot) {
      if (a.level !== undefined) S.players[holder].level = a.level; // it's already there
      return;
    }
    if (holder && S.players[holder].online) return `${S.players[holder].name} is playing ${placeName(S, a.seat)}.`;
    const k = BOT_IDS.findIndex((b) => !has(S.players, b));
    if (k < 0) return 'Every practice bot is already playing.';
    if (holder) sit(S.players[holder], null);
    S.players[BOT_IDS[k]] = { name: BOT_NAMES[k], seat: null, online: true, seq: ++S.seq, bot: true, level: a.level ?? 'medium' };
    sit(S.players[BOT_IDS[k]], a.seat);
    S.rematch = noRematch(S);
  },

  // The opening card, placed face down in the home row until both are in: { card, col }. With partners, each
  // color's first partner places it.
  open(S, a, { seat, spot, phase }) {
    if (phase !== 'opening' || !seat) return 'It’s not time for opening cards.';
    if (spot !== seat) return 'Your partner places your color’s opening card. You play from your hand once play starts.';
    if (S.opening.picks[seat]) return 'Your opening card is already down.';
    const i = S.hands[seat].indexOf(a.card);
    if (i < 0) return 'That card isn’t in your hand.';
    const cols = openingCols(S.board, seat, S.opening.round);
    const col = a.col ?? (cols.length === 1 ? cols[0] : null); // with only one choice, the space can be left out
    if (!cols.includes(col)) {
      return S.opening.round === 0 ? 'Your opening card goes in the middle of your home row.' : 'Place it in your home row, beside one of your opening cards.';
    }
    placeOpening(S, seat, a.card, col);
  },

  play(S, a, { id, spot, phase, now }) {
    if (phase !== 'play' || !spot) return 'It’s not time to play.';
    if (S.turn !== spot) return 'It’s not your turn.';
    return playCard(S, id, spot, a.card, a.cell, now);
  },

  discard(S, a, { id, spot, phase, now }) {
    if (phase !== 'play' || !spot) return 'It’s not time to play.';
    if (S.turn !== spot) return 'It’s not your turn.';
    if (!S.hands[spot].includes(a.card)) return 'That card isn’t in your hand.';
    keepForUndo(S, spot);
    discardCard(S, spot, a.card, false, rateMove(S, id, a.card, null, now));
  },

  // During someone else's turn, a player plans their next move: { card, cell } puts a card from their hand
  // on a space it could go now. It's played the moment their turn starts, if it still can be (see runPlan).
  // { card: null } drops the plan. Nobody else is told, not even a partner: only the planner's own view shows it.
  plan(S, a, { id, seat, spot, phase }) {
    if (phase !== 'play' || !spot) return 'You can plan a move while you’re playing a game.';
    if (a.card == null) {
      delete S.plans[id];
      return;
    }
    if (S.turn === spot) return 'It’s your turn: play the card now.';
    if (typeof a.card !== 'string' || !S.hands[spot].includes(a.card)) return 'That card isn’t in your hand.';
    if (!Number.isInteger(a.cell) || !legalCells(S.board, seat, rankOf(a.card), S.settings.rules).includes(a.cell)) return 'That card can’t go there.';
    // held: the card on top of the space now (null if it's empty), so a partner playing there first drops the plan
    S.plans[id] = { card: a.card, cell: a.cell, held: S.board[a.cell]?.card ?? null };
    delete S.planGone[id];
  },

  // Against the practice bot, during the game, the player takes back their latest move, and the bot's reply
  // with it: the board, both hands and decks, the move list and its ratings, and the clock all go back.
  // Again and again, back to their first move. Not in the daily deal, whose result is for comparing, nor
  // with partners.
  undo(S, a, { spot }) {
    if (S.daily) return 'The daily deal is played without taking moves back.';
    if (S.settings.partners) return 'Moves can’t be taken back in a game with partners.';
    if (!mayTakeBack(S, spot)) return 'Only a game against the practice bot lets you take a move back.';
    if (!S.undo.length) return 'There’s no move of yours to take back.';
    takeBack(S);
  },

  // A player gives the game up, during it: the other color wins, on the scoreboard and in a match. With
  // partners, either partner resigns for both.
  resign(S, a, { p, seat, phase }) {
    if ((phase !== 'opening' && phase !== 'play') || !seat) return 'Only a player can resign, during a game.';
    const reason = S.settings.partners ? `${p.name} resigned for ${SEAT_NAMES[seat]}.` : `${SEAT_NAMES[seat]} resigned.`;
    finish(S, { winner: OTHER[seat], reason, how: 'resign' });
  },

  // Draws by agreement, during a game: {} offers one, and the other player answers { accept: true | false }.
  // Making a move turns an offer down too, but only a move the player chose (see drawAfterMove). Against the
  // practice bot, it answers at once: it takes a draw only when it holds fewer spaces than you. With partners,
  // either partner offers for both, and either of the other two answers for theirs (a bot answers only when
  // both of them are bots).
  draw(S, a, { id, seat, phase }) {
    if ((phase !== 'opening' && phase !== 'play') || !seat) return 'Only a player can offer a draw, during a game.';
    const o = S.drawOffer;
    if (a.accept !== undefined) {
      if (!o || o.declined || o.seat === seat) return 'There’s no draw offer to answer.';
      if (a.accept === true) return finish(S, agreed(S));
      o.declined = true;
      return;
    }
    if (o && !o.declined) {
      if (o.seat !== seat) return 'They’ve offered you a draw: accept it or play on.';
      return o.by && o.by !== id ? 'Your partner has offered a draw: waiting for an answer.' : 'You’ve offered a draw: waiting for an answer.';
    }
    if (S.moves - S.offeredAt[seat] < 2) return 'You can offer a draw again once you’ve both moved.';
    S.offeredAt[seat] = S.moves;
    S.drawOffer = { seat, by: id, declined: false };
    const other = OTHER[seat];
    if (allBots(S, other)) {
      const n = score(S.board, S.settings.rules);
      if (n[other] < n[seat]) finish(S, agreed(S));
      else S.drawOffer.declined = true;
    }
  },

  // With no clock (turn timer or time bank), anyone can remind the player keeping the game waiting that it's their move, once
  // that player has had NUDGE_AFTER to move, and then once every NUDGE_EVERY.
  nudge(S, a, { id, now }) {
    const to = nudgeTarget(S);
    if (!to) {
      if (!gameOn(S)) return 'Nobody is keeping the game waiting.';
      return S.settings.timer ? 'The turn timer keeps the game moving.' : S.settings.bank ? 'The time bank keeps the game moving.' : 'Nobody is keeping the game waiting.';
    }
    const target = seated(S, to);
    if (target === id) return 'It’s your move: there’s nobody to nudge.';
    const left = nudgeWait(S, now);
    if (left > 0) return S.nudge.n ? `${S.players[target].name} got a nudge a moment ago.` : `Give ${S.players[target].name} a little longer.`;
    S.nudge = { n: S.nudge.n + 1, by: id, at: now };
  },

  chat(S, a, { id, now }) {
    const text = clean(a.text, 240);
    if (!text) return;
    S.chat.push({ from: id, text, ts: now, n: ++S.seq }); // n: new messages are told apart by this, as a hand-off moves ts
    if (S.chat.length > CHAT_MAX) S.chat.splice(0, S.chat.length - CHAT_MAX);
  },

  reset(S, a, { isHost }) {
    if (!isHost) return 'Only the host can do that.';
    // a match carries on: a game ended here part way is played again, in the same colors. Its players sit in
    // the colors the next game gives them, so the waiting room shows them (after a won match too: the next
    // match carries on the swapping)
    Object.assign(S, { phase: 'lobby', board: Array(SIZE * SIZE).fill(null), opening: null, turn: null, order: null, last: null, log: [], history: [], moves: 0, winner: null, final: null, reason: '', underdog: false, rematch: noRematch(S),
      how: null, drawOffer: null, undo: [], plans: {}, planGone: {}, daily: null, ended: null, newRecord: null });
    for (const s of SEATS) {
      S.decks[s] = [];
      S.discards[s] = 0;
    }
    S.hands = bySpot(S, null);
    for (const s of spotsOf(S)) S.hands[s] = [];
    matchColors(S, true);
  },

  // The night's longest runs go with the scoreboard, as tonight's other tallies do. A run going on stays, and is
  // the longest so far.
  clearStats(S, a, { isHost, phase }) {
    if (!isHost) return 'Only the host can clear the scoreboard.';
    if (phase !== 'lobby' && phase !== 'over') return 'Clear the scoreboard between games.';
    S.stats = newStats();
    S.longest = noLongest();
    S.newRecord = null;
    if (S.streak.n >= RUN_FROM) S.longest[runKind(S)] = longestNow(S);
  },

  // Makes another player the host. The network code then moves the game to their browser.
  handoff(S, a, { id, isHost }) {
    if (!isHost) return 'Only the host can hand off the game.';
    const target = String(a.id);
    if (target === id || !has(S.players, target)) return 'Pick another player to host.';
    if (S.players[target].bot) return 'The practice bot can’t host.';
    if (!S.players[target].online) return `${S.players[target].name} is offline.`;
    S.host = target;
  },
};

/** Applies one player's action. Returns null on success, or why it was refused. */
export function act(S, id, a, opts = {}) {
  const p = has(S.players, id) ? S.players[id] : null;
  if (!p || !a || typeof a !== 'object') return 'You’re not in this room.';
  const handler = Object.hasOwn(ACTIONS, a.type) ? ACTIONS[a.type] : null;
  if (!handler) return 'Unknown action.';
  // seat: the color they play; spot: their place (the same as the color in a two-player game)
  const ctx = { id, p, seat: p.seat, spot: spotOf(p), phase: S.phase, isHost: id === S.host, now: opts.now ?? Date.now() };
  const err = handler(S, a, ctx) ?? null;
  if (!err) {
    runPlan(S, ctx.now); // a move that starts someone's turn makes the move they planned
    tidy(S);
    schedule(S, ctx.now);
  }
  return err;
}

// ---------------------------------------------------------------- views

/** What one player may see: everything on the board, but only their own hand (not a partner's). */
export function viewFor(S, id, now = Date.now()) {
  const p = has(S.players, id) ? S.players[id] : null;
  const mine = p ? p.seat : null; // the color they play
  const spot = spotOf(p); // and their place: with partners, which of the color's two
  const midGame = S.phase === 'opening' || S.phase === 'play';
  const players = {};
  for (const pid of Object.keys(S.players)) {
    const q = S.players[pid];
    players[pid] = {
      name: q.name,
      mark: typeof q.mark === 'string' ? q.mark : null, // the symbol they picked (checked by the host), shown by their name
      seat: q.seat,
      online: q.online,
      bot: !!q.bot,
      level: q.bot ? q.level || 'medium' : null, // the bot's difficulty
      left: !q.online && q.offlineAt === 0, // left on purpose: their seat can be taken at once
      // a seated player who dropped out mid-game: ms until someone watching can take over (0 = now)
      wait: !q.online && q.seat && midGame ? Math.max(0, TAKEOVER_AFTER - (now - (q.offlineAt ?? 0))) : null,
      ...lookOf(q), // their page is out of sight just now
    };
  }
  // cards in each color's hands (with partners, both hands together), its deck and its discards
  const counts = {};
  for (const s of SEATS) {
    const held = Object.keys(S.hands).filter((k) => colorOf(k) === s).reduce((n, k) => n + S.hands[k].length, 0);
    counts[s] = { held, deck: S.decks[s].length, discards: S.discards[s] };
  }
  const over = S.phase === 'over';
  // a discard stays face down: only the player who threw it away sees which card it was (not their partner).
  // After a game that's whoever played that place, even once they've moved to another seat for the next game.
  const knows = over && S.final ? finalSpots(S).find((s) => S.final[s] === id) ?? null : spot;
  const seen = (m) => (m && m.kind === 'discard' && moveSpot(m) !== knows ? { ...m, card: null } : m);
  const nudgeTo = midGame ? nudgeTarget(S) : null;
  // the opening card is the first partner's to place: only they see theirs, and where else it may go
  const opener = !!spot && SEATS.includes(spot);
  const longest = S.longest[runKind(S)];
  return {
    room: S.room,
    host: S.host,
    me: id,
    mySeat: mine,
    mySpot: spot,
    phase: S.phase,
    players,
    seats: Object.fromEntries(SPOTS.map((s) => [s, seated(S, s)])), // who sits where (with two players, R2 and B2 are null)
    watchers: watchers(S),
    board: S.board,
    // a game that ended early leaves cards in hand: they stay with the game, out of sight of whoever sits down next
    hand: spot ? (midGame ? S.hands[spot] || [] : []) : null,
    counts,
    // during a game, how many cards each place holds (with partners, each partner's hand: a count, not the cards)
    holds: midGame ? Object.fromEntries(spotsOf(S).map((s) => [s, S.hands[s]?.length || 0])) : null,
    opening: S.opening && {
      round: S.opening.round,
      cols: opener ? openingCols(S.board, spot, S.opening.round) : [], // where your next opening card may go
      down: { R: S.opening.picks.R?.col ?? null, B: S.opening.picks.B?.col ?? null }, // where each face-down card sits, not what it is
      mine: opener ? S.opening.picks[spot]?.card ?? null : null,
    },
    turn: S.turn ? colorOf(S.turn) : null, // the color whose turn it is
    turnAt: S.turn, // and the place: with partners, which of its two players
    // during play, whose turn comes next (with partners, the order of turns: someone out of cards is skipped)
    upNext: S.phase === 'play' && S.turn ? nextSpot(S, S.turn) : null,
    order: S.phase === 'play' ? S.order : null,
    last: seen(S.last),
    log: S.log.map(seen),
    // the whole game so far, for stepping back through it, with discards still face down as in the log. Each
    // move's grade only once the game is over, since it hints at what else was in a hand (see ratedFor)
    history: over ? S.history.map((m) => seen(ratedFor(S, m, id, knows))) : midGame ? S.history.map((m) => seen(unrated(m))) : null,
    // after a game, how each color's moves rated, all of them, worked out here (see tallyOf)
    tally: over ? tallyOf(S) : null,
    gameId: S.gameId,
    practice: S.practice,
    match: matchView(S),
    spaces: score(S.board, S.settings.rules), // the spaces that count under the rules in play
    // ms left on the turn clock (while choosing opening cards, the clock both players are on)
    turnIn: (S.phase === 'play' || S.phase === 'opening') && S.turnEnds ? Math.max(0, S.turnEnds - now) : null,
    winner: S.winner,
    final: S.phase === 'over' ? S.final : null,
    reason: S.reason,
    how: over ? S.how : null,
    underdog: S.underdog,
    // with partners, who offered it for their side too
    drawOffer: midGame && S.drawOffer
      ? { seat: S.drawOffer.seat, declined: !!S.drawOffer.declined, ...(S.settings.partners && S.drawOffer.by ? { by: S.drawOffer.by } : {}) }
      : null,
    // whether this player may offer a draw now: not with one already waiting, nor again until both have moved
    mayOffer: !!mine && midGame && !(S.drawOffer && !S.drawOffer.declined) && S.moves - S.offeredAt[mine] >= 2,
    // nudges this turn, who sent the latest, the seat that can be nudged (null: nobody, as with a turn timer),
    // and ms until it can be (0: now)
    nudges: midGame ? S.nudge.n : 0,
    nudgeBy: midGame ? S.nudge.by : null,
    nudgeTo,
    nudgeIn: nudgeTo ? nudgeWait(S, now) : null,
    chat: S.chat,
    stats: S.stats,
    settings: S.settings,
    rematch: S.phase === 'over' ? S.rematch : null,
    // the time banks during a game: ms each place has left, and for a place on the clock, ms until it must
    // have moved (its bank and the grace after it), null for the others
    banks: midGame && S.settings.bank
      ? Object.fromEntries(spotsOf(S).filter((s) => has(S.bank, s)).map((s) => [s, { ms: bankLeft(S, s, now), due: S.bankFrom[s] != null ? Math.max(0, bankDue(S, s) - now) : null }]))
      : null,
    // your own planned move, and a plan of yours that couldn't be made: never anyone else's (see the plan action)
    plan: midGame && p && has(S.plans, id) ? { card: S.plans[id].card, cell: S.plans[id].cell } : null,
    planGone: S.phase === 'play' && p && has(S.planGone, id) ? { card: S.planGone[id].card, cell: S.planGone[id].cell } : null,
    mayUndo: !!spot && mayTakeBack(S, spot) && S.undo.length > 0, // you may take a move back, against the bot
    daily: S.daily, // the daily deal's date, in a game that is one (or just was)
    line: S.settings.stayOn ? lineOf(S) : [], // winner stays on: who's waiting to play, first in line first
    streak: S.settings.stayOn && S.streak.id && has(S.players, S.streak.id)
      ? { id: S.streak.id, n: S.streak.n, ...(S.streak.mate && has(S.players, S.streak.mate) ? { mate: S.streak.mate } : {}) }
      : null,
    // after a game, the run of wins it ended (see stayOnAfterGame): whose, with their names in case they've gone
    ended: over && S.ended
      ? { n: S.ended.n, id: S.ended.id, name: S.ended.name, ...(S.ended.mate ? { mate: S.ended.mate, mateName: S.ended.mateName } : {}) }
      : null,
    // the night's longest run of the kind being played (games or matches), whose it is, and their names in case
    // they've gone; and after a game that took a run past the longest before it, how long it is now
    longest: S.settings.stayOn && longest
      ? { n: longest.n, id: longest.id, name: longest.name, ...(longest.mate ? { mate: longest.mate, mateName: longest.mateName } : {}) }
      : null,
    newRecord: over && S.settings.stayOn ? S.newRecord : null,
  };
}

/** A history entry without its rating. */
function unrated(m) {
  if (!m.rate) return m;
  const rest = { ...m };
  delete rest.rate;
  return rest;
}

/**
 * A history entry after the game, as one player sees it (`knows`: the place
 * they played, whose discards they may see): its grade, but not for a discard
 * that stays face down to them, since how well it rated says which card it
 * was (a Best one was the lowest in hand). Only the player who made the move,
 * and still played that place at the end, sees what would have been better
 * (it can name cards they discarded later, so not even a partner sees it).
 * Nobody sees the bot's. How far each move fell short isn't sent at all: the
 * host works out the tally from it (see tallyOf).
 */
function ratedFor(S, m, id, knows) {
  if (!m.rate) return m;
  const out = unrated(m);
  if (m.kind === 'discard' && moveSpot(m) !== knows) return out;
  out.grade = m.rate.g;
  if (m.rate.better && m.rate.by === id && S.final?.[moveSpot(m)] === id) out.better = m.rate.better;
  return out;
}

/**
 * After a game, how each place's moves rated, counted here so it's whole even
 * where a grade can't be shown (other players' discards). For each place (each
 * color, or with partners each of the four): the accuracy (see accuracyOf),
 * how many moves earned each grade (in GRADES order), counting only the moves
 * of whoever played there at the end; and how many moves there someone else
 * made (the bot, say, before someone took over its seat), and whether those
 * were all the bot's. Null with no rated moves.
 */
function tallyOf(S) {
  const out = {};
  let any = false;
  for (const s of finalSpots(S)) {
    const who = S.final?.[s] ?? null; // with nobody in the seat at the end, every move made in it counts
    const moves = S.history.filter((m) => moveSpot(m) === s && m.rate);
    const own = moves.filter((m) => !who || !m.rate.by || m.rate.by === who);
    const others = moves.filter((m) => !own.includes(m));
    out[s] = {
      acc: accuracyOf(own.map((m) => m.rate.loss)),
      grades: GRADES.map((g) => own.filter((m) => m.rate.g === g).length),
      others: others.length,
      bot: others.length > 0 && others.every((m) => m.bot),
    };
    if (moves.length) any = true;
  }
  return any ? out : null;
}

/**
 * The match for the screen: its length, the wins each side needs and has, and
 * who won it. A side is its player's id and name, and with partners the other
 * partner's too (`mate`, `mateName`).
 */
function matchView(S) {
  const m = S.match;
  if (!m) return null;
  const name = (id) => (has(S.players, id) && S.players[id].name) || m.names[id] || '';
  return {
    of: m.of,
    need: winsNeeded(m.of),
    games: m.games,
    draws: m.draws,
    champ: m.champ,
    who: m.ids.map((id) => {
      const mate = m.mates?.[id];
      return { id, name: name(id), won: m.wins[id] || 0, ...(mate ? { mate, mateName: name(mate) } : {}) };
    }),
  };
}

/**
 * The board after the first `k` moves of a game's history, starting from an
 * empty board: for replaying a finished game. Opening cards go where `cells`
 * says; discards change nothing. Moves it can't place are skipped.
 */
export function boardAfterMoves(history, k = history.length) {
  const board = Array(SIZE * SIZE).fill(null);
  const onBoard = (c) => Number.isInteger(c) && c >= 0 && c < SIZE * SIZE;
  for (const m of history.slice(0, k)) {
    if (m.kind === 'open' && Array.isArray(m.cells)) {
      SEATS.forEach((s, i) => {
        if (onBoard(m.cells[i]) && m.cards?.[s]) board[m.cells[i]] = { card: m.cards[s], seat: s, depth: 1, under: [] };
      });
    } else if (m.kind === 'play' && onBoard(m.cell) && m.card) {
      const top = board[m.cell];
      board[m.cell] = { card: m.card, seat: m.seat, depth: (top?.depth || 0) + 1, under: top ? [{ card: top.card, seat: top.seat }, ...top.under] : [] };
    }
  }
  return board;
}

// ---------------------------------------------------------------- the practice bot

// How each level plays. noise: chance in its choices. risk: how much it minds a card being taken back.
// save: how much it holds on to high cards. counting: it works out which of the other player's cards are
// still to come (from the cards it has seen on the board), instead of assuming any card could be.
// reply: it looks one move ahead, at the other player's best answer with the cards they may hold.
const BOT_STYLE = {
  easy: { noise: 4, risk: 0, save: 0, counting: false, reply: 0 },
  medium: { noise: 0.8, risk: 3, save: 0.12, counting: false, reply: 0 },
  hard: { noise: 0.05, risk: 0, save: 0.1, counting: true, reply: 1 },
};

/**
 * The bot's move, decided from its own view alone (so it never sees the other
 * hand): { type: 'open' | 'play' | 'discard', ... }, or null when it has
 * nothing to do. It weighs each card on each space it can reach (spaces gained
 * and taken, links made and cut, how easily the card could be taken back, and
 * saving high cards for later), with some chance, more at easier levels.
 */
export function botChoice(V, random = Math.random, level = 'medium') {
  const style = BOT_STYLE[level] || BOT_STYLE.medium;
  const seat = V.mySeat, hand = V.hand || [];
  if (!seat || !hand.length) return null;
  const rules = V.settings.rules;
  if (V.phase === 'opening') {
    // with partners, only a color's first partner has opening spaces to choose from
    if (!V.opening || V.opening.mine || !V.opening.cols.length) return null;
    // a middling card: low enough to have a chance of starting, high enough to hold its space
    const sorted = hand.slice().sort((a, b) => rankOf(a) - rankOf(b));
    return { type: 'open', card: sorted[Math.floor(sorted.length / 2)], col: V.opening.cols[Math.floor(random() * V.opening.cols.length)] };
  }
  if (V.phase !== 'play' || !myTurn(V)) return null;
  const threats = threatRanks(V, OTHER[seat], style.counting);
  const holds = Math.max(1, replyHolds(V)); // cards in the hand of whoever answers
  let best = null;
  for (const card of hand) {
    for (const cell of legalCells(V.board, seat, rankOf(card), rules)) {
      let value = moveValue(V.board, seat, card, cell, rules, style, threats) + random() * style.noise;
      if (style.reply) value -= style.reply * expectedReply(V.board, seat, card, cell, rules, threats, holds);
      if (!best || value > best.value) best = { value, card, cell };
    }
  }
  if (best && best.value > 0) return { type: 'play', card: best.card, cell: best.cell };
  return { type: 'discard', card: lowest(hand, rules) };
}

/** Whether it's this view's player's turn: their place, which with two players is their color. */
const myTurn = (V) => !!V.mySeat && (V.turnAt ?? V.turn) === (V.mySpot ?? V.mySeat);

/**
 * How many cards the other color's next player holds: whoever answers the move being weighed. With two
 * players, the other player's hand; with partners, the hand of the opponent whose turn comes next.
 */
function replyHolds(V) {
  const other = OTHER[V.mySeat], next = V.upNext;
  if (next && colorOf(next) === other && V.holds && Number.isFinite(V.holds[next])) return V.holds[next];
  return V.counts[other].held;
}

/**
 * The ranks the other player may still play, as far as the bot can tell. Counting, that's their deck minus
 * the cards of theirs it has seen on the board (their discards stay hidden, so those may still count);
 * otherwise any rank. Empty once they have no cards left.
 */
function threatRanks(V, other, counting) {
  if (!V.counts[other].held && !V.counts[other].deck) return [];
  if (!counting) return RANKS;
  const seen = new Set();
  for (const x of V.board) for (const c of x ? [x, ...(x.under || [])] : []) if (c.seat === other) seen.add(c.card);
  return deckFor(other).filter((c) => !seen.has(c)).map(rankOf);
}

/** The board after `seat` plays `card` on `cell`. */
function boardAfter(board, seat, card, cell) {
  const after = board.slice();
  after[cell] = { card, seat, depth: (board[cell]?.depth || 0) + 1, under: [] };
  return after;
}

/**
 * How much the other player's best answer to a move would swing the count
 * their way, on average over the hands they might hold: `holds` cards drawn
 * from `threats`, the ranks they may still have. Each rank's best answer is
 * worked out once; the chance that rank is the best card in their hand comes
 * from how many ranks do less damage.
 */
function expectedReply(board, seat, card, cell, rules, threats, holds) {
  if (!threats.length) return 0;
  const other = OTHER[seat];
  const after = boardAfter(board, seat, card, cell);
  const base = score(after, rules);
  // what taking each space would swing their way, whatever card does it (rank 15 reaches every space they can)
  const swing = legalCells(after, other, 15, rules).map((c) => {
    const n = score(boardAfter(after, other, '2s', c), rules);
    return { c, top: after[c] && rankOf(after[c].card), d: n[other] - base[other] + base[seat] - n[seat] };
  });
  const damage = new Map();
  for (const x of new Set(threats)) {
    let worst = 0;
    for (const s of swing) if (s.d > worst && (!s.top || beats(x, s.top, rules))) worst = s.d;
    damage.set(x, worst);
  }
  // their best card among `holds` drawn from n: the i-th most damaging (0-based) is the best with chance C(n-1-i, holds-1) / C(n, holds)
  const d = threats.map((x) => damage.get(x)).sort((a, b) => b - a);
  const n = d.length, k = Math.min(holds, n);
  const choose = (a, b) => {
    if (b < 0 || b > a) return 0;
    let r = 1;
    for (let i = 0; i < b; i++) r = (r * (a - i)) / (i + 1);
    return r;
  };
  const all = choose(n, k);
  return d.reduce((sum, x, i) => sum + (x * choose(n - 1 - i, k - 1)) / all, 0);
}

/** How good a move looks to the bot: higher is better, 0 is no better than a discard. */
function moveValue(board, seat, card, cell, rules, style = BOT_STYLE.medium, threats = RANKS) {
  const other = OTHER[seat], r = rankOf(card), top = board[cell];
  const after = boardAfter(board, seat, card, cell);
  const before = score(board, rules), now = score(after, rules);
  let v = (now[seat] - before[seat]) * 3 + (before[other] - now[other]) * 3; // spaces won, and taken from them
  v += (linked(after, seat).size - linked(board, seat).size) * 0.5; // more of the board in reach
  v += (linked(board, other).size - linked(after, other).size) * 1; // their spaces cut off from home
  if (top && top.seat === seat) v -= 2; // covering its own card gains nothing
  // could they take it straight back? They'd need a card that beats it, on a space they can reach
  if (threats.length && legalCells(after, other, 15, rules).includes(cell)) {
    const beaten = threats.filter((x) => beats(x, r, rules)).length / threats.length;
    v -= beaten * style.risk;
  }
  return v - (r - 2) * style.save; // and keep high cards for later
}


// ---------------------------------------------------------------- rating moves, and saying why

/**
 * Every move open to the player whose view this is, on their turn, valued as
 * the Hard bot values moves, from what it would know in their seat (the
 * board, their hand, and which of the other player's cards have been seen):
 * each card on each space it can go, and each discard. [{ card, cell, value }]
 * with cell null for a discard; empty when it isn't their turn.
 * @param {any} V a view, from viewFor
 */
export function moveOptions(V) {
  const seat = V?.mySeat, hand = V?.hand || [];
  if (!seat || V.phase !== 'play' || !myTurn(V) || !hand.length) return [];
  const rules = V.settings.rules, style = BOT_STYLE.hard, other = OTHER[seat];
  const threats = threatRanks(V, other, style.counting);
  const holds = Math.max(1, replyHolds(V));
  const low = worth(lowest(hand, rules), rules);
  const out = [];
  for (const card of hand) {
    for (const cell of legalCells(V.board, seat, rankOf(card), rules)) {
      const value = moveValue(V.board, seat, card, cell, rules, style, threats) - style.reply * expectedReply(V.board, seat, card, cell, rules, threats, holds);
      out.push({ card, cell, value });
    }
    // the bot always discards its lowest card: a higher one throws more away
    out.push({ card, cell: null, value: -(worth(card, rules) - low) * DISCARD_WEIGHT });
  }
  return out;
}

/** The grade (one of GRADES) for a move that fell `loss` short of the best one open then. */
export function gradeOf(loss) {
  const i = GRADE_LOSS.findIndex((most) => loss <= most);
  return GRADES[i < 0 ? GRADES.length - 1 : i];
}

/**
 * How close a player's moves came to the best ones, as a percentage: each
 * move scores 100 if it was one of the best, less the further it fell short
 * (a Good move at least 72, an Inaccuracy at least 56, a Mistake at least 47,
 * and a Blunder less), and this is their average. Null with no rated moves.
 * @param {number[]} losses
 */
export function accuracyOf(losses) {
  const ok = losses.filter((x) => Number.isFinite(x) && x >= 0);
  if (!ok.length) return null;
  return Math.round(ok.reduce((sum, x) => sum + 100 * Math.exp(-x / 6), 0) / ok.length);
}

/**
 * How a move rates, worked out on the host as it's made, from what the player
 * could know then (their own view): { g: one of GRADES, loss, by: who made it,
 * better? }. `better` is the best move open then, { card, cell (null for a
 * discard), why }, when theirs wasn't one of the best. Null for a move with
 * no choice to it: one card, with nowhere to go.
 */
function rateMove(S, id, card, cell, now) {
  const V = viewFor(S, id, now);
  const options = moveOptions(V);
  const chosen = options.find((o) => o.card === card && o.cell === cell);
  if (options.length < 2 || !chosen) return null;
  const best = options.reduce((a, b) => (b.value > a.value ? b : a));
  const loss = Math.max(0, best.value - chosen.value);
  const rate = { g: gradeOf(loss), loss: Math.round(loss * 10) / 10, by: id };
  if (rate.g !== 'best') rate.better = { card: best.card, cell: best.cell, why: whyMove(V, best.card, best.cell) };
  return rate;
}

const COUNT_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const countWord = (n) => COUNT_WORDS[n] ?? String(n);
const andList = (parts) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);

/**
 * Why a move is worth making, in a few plain words, from the view of the
 * player making it, for a hint or the replay's "better" line. A card on a
 * space: what it does, as in "takes a space and cuts two of theirs off from
 * home" (to follow "It"). A discard (cell null): why nothing is worth playing,
 * as in "none of your cards has anywhere to go".
 * @param {any} V @param {string} card @param {number | null} cell
 */
export function whyMove(V, card, cell) {
  const seat = V.mySeat, other = OTHER[seat], rules = V.settings.rules, board = V.board;
  if (cell == null) return whyDiscard(V, card);
  const top = board[cell];
  const after = boardAfter(board, seat, card, cell);
  const parts = [!top ? 'takes a space' : top.seat === seat ? `covers your own ${cardLabel(top.card)}` : `takes their ${cardLabel(top.card)}`];
  const theirs = linked(after, other);
  const cut = [...linked(board, other)].filter((c) => c !== cell && !theirs.has(c)).length;
  if (cut) parts.push(`cuts ${countWord(cut)} of theirs off from home`);
  const before = linked(board, seat);
  const back = [...linked(after, seat)].filter((c) => c !== cell && !before.has(c)).length;
  if (back) parts.push(`links ${countWord(back)} of yours back to home`);
  // safe: no card they may still hold beats it, or they can't reach the space on their next turn (they may later)
  const threats = threatRanks(V, other, true);
  const unbeaten = !threats.some((x) => beats(x, rankOf(card), rules));
  const safe = unbeaten ? ', and they can’t take it back' : !legalCells(after, other, 15, rules).includes(cell) ? ', and they can’t reach it yet' : '';
  return andList(parts) + safe;
}

/** Why a discard is the move: nothing is worth playing, and why not. */
function whyDiscard(V, card) {
  const seat = V.mySeat, other = OTHER[seat], rules = V.settings.rules, hand = V.hand || [];
  const plays = hand.flatMap((c) => legalCells(V.board, seat, rankOf(c), rules).map((cell) => ({ c, cell })));
  const spare = hand.length > 1 && card === lowest(hand, rules) ? ', and it’s the one you can best spare' : '';
  if (!plays.length) return `none of your cards has anywhere to go${spare}`;
  const useful = plays.filter(({ cell }) => V.board[cell]?.seat !== seat);
  if (!useful.length) return `your cards could only cover your own${spare}`;
  const threats = threatRanks(V, other, true);
  const exposed = ({ c, cell }) => threats.some((x) => beats(x, rankOf(c), rules)) && legalCells(boardAfter(V.board, seat, c, cell), other, 15, rules).includes(cell);
  if (useful.every(exposed)) return `anything you could play would likely be taken straight back${spare}`;
  return `nothing you could play is worth giving up a card for${spare}`;
}
