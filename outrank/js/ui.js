// Rendering for Outrank. render() rebuilds the game screen from state.view
// (what this player may see, from viewFor in rules.js) and keeps typing,
// focus and the chat scroll position intact across rebuilds.
// Anything another player typed (names, chat) goes through esc() first.
import {
  SEATS, SPOTS, SPOT_NAMES, OTHER, SEAT_NAMES as SN, SIZE, HAND, HOME, RULES, TIMER_CHOICES, BANK_CHOICES, BANK_GRACE, MATCH_CHOICES, BOT_IDS, BOT_LEVELS, GRADES, legalCells, linked, cellAt, rankOf, suitOf,
  rankName, cardName, cardLabel, score, boardAfterMoves, botChoice, whyMove, beats, colorOf, moveSpot, dayKey, SUIT_SYMBOLS, RUN_FROM,
} from './rules.js';
import { soundOn } from '../../common/sound.js';
import { rememberFocus, restoreFocus, announce, holdWhileBusy, coerceView, esc, fresh } from '../../common/dom.js';
import { armed as armedFor, inviteBox, signal, confetti } from '../../common/page.js';
import { local, load, save } from '../../common/storage.js';
import { reactionsBar } from '../../common/chat.js';
import { MARKS, markHtml, myMarkButton } from '../../common/profile.js';
import { lookHtml } from '../../common/looking.js';
import { moveRoomBox } from '../../common/games.js';
import { CONFIRM_KEY } from './keys.js';
import { dailyResults, dailyResultOf, dailyRuns, MAX_PASTE } from './daily.js';

/** @import { View, PageState } from './types.d.ts' */
/** @type {PageState} */
export const state = {
  view: null, // the latest view; null shows the landing page
  status: '', // connection banner text, '' when all is well
  viewAt: 0, // when the latest view arrived, on this device's clock (for waits counted from it)
  turnAt: null, // when the turn clock runs out, on this device's clock, or null
  local: {}, // this tab only: the selected card, a move waiting for its second tap, unsent chat, button confirmations, animation memory
};

// Confirm moves: a preference for this browser. When it's on, the first tap on a space shows the card
// there, and only a second tap plays it, so a slip of the finger doesn't cost a card.
let confirming = !!load(local, CONFIRM_KEY);
export const confirmOn = () => confirming;
export function setConfirm(on) {
  confirming = !!on;
  save(local, CONFIRM_KEY, confirming);
}

const $ = (s) => document.querySelector(s);

const nameOf = (/** @type {View} */ V, id) => V.players[id]?.name || 'Someone';
const isHost = (/** @type {View} */ V) => V.host === V.me;
const armed = (key) => armedFor(state.local.arm, key);

// What the fields of a view may hold, so a doctored view can't put markup on the page or break it (see coerceView).
export const VIEW_SHAPE = {
  numbers: ['depth', 'held', 'deck', 'discards', 'cell', 'cells', 'round', 'cols', 'games', 'draws', 'won', 'played', 'spaces', 'ts', 'n', 'wait', 'turnIn', 'timer', 'bestOf', 'of', 'need',
    'nudges', 'nudgeIn', 'acc', 'grades', 'others', 'bank', 'ms', 'due', 'newRecord'],
  // seat, turn: a color; mySpot, turnAt, upNext, order, nudgeTo, at: a place (with partners, one of four)
  oneOf: {
    seat: SEATS, mySeat: SEATS, turn: SEATS, winner: [...SEATS, 'draw'], phase: ['lobby', 'opening', 'play', 'over'], kind: ['open', 'play', 'discard'], rules: RULES, level: BOT_LEVELS,
    mark: MARKS, grade: GRADES, how: ['resign', 'agreed'], nudgeTo: SPOTS, mySpot: SPOTS, turnAt: SPOTS, upNext: SPOTS, order: SPOTS, at: SPOTS,
  },
  text: ['room', 'host', 'me', 'name', 'watchers', 'hand', 'mine', 'reason', 'card', 'took', 'from', 'text', 'R', 'B', 'R2', 'B2', 'gameId', 'champ', 'id', 'why', 'nudgeBy', 'daily', 'line',
    'mate', 'mateName', 'by'],
  flags: ['online', 'bot', 'left', 'late', 'underdog', 'tiebreak', 'practice', 'declined', 'mayOffer', 'stayOn', 'mayUndo', 'planned', 'partners', 'elsewhere'],
  maps: ['players', 'seats', 'counts', 'down', 'spaces', 'cards', 'names', 'rematch', 'tally', 'banks', 'holds'],
  groups: ['board', 'opening', 'last', 'log', 'history', 'final', 'stats', 'chat', 'under', 'settings', 'match', 'who', 'better', 'drawOffer', 'plan', 'planGone', 'streak', 'ended', 'longest'],
};
const CARD = /^(?:[2-9]|1[0-4])[hdsc]$/; // rank 2 to 14 (ace), then the suit
const realCard = (c) => (typeof c === 'string' && CARD.test(c) ? c : null);
const onBoard = (cell) => Number.isInteger(cell) && cell >= 0 && cell < SIZE * SIZE;
const DAY = /^\d{4}-\d{2}-\d{2}$/; // a daily deal's date

/** Cleans a view from the host before anything is drawn from it: numbers, set values, and real cards only. */
export function cleanView(view) {
  const v = coerceView(view, VIEW_SHAPE);
  if (!v || typeof v !== 'object') return null;
  if (v.hand) v.hand = Array.isArray(v.hand) ? v.hand.map(realCard).filter(Boolean) : [];
  if (Array.isArray(v.board)) {
    v.board = v.board.map((x) => {
      if (!x || !realCard(x.card)) return null;
      x.under = Array.isArray(x.under) ? x.under.filter((u) => u && realCard(u.card)) : [];
      return x;
    });
  }
  const object = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  const move = (m) => {
    for (const k of ['card', 'took']) if (k in m) m[k] = realCard(m[k]);
    if (m.cards) for (const s of SEATS) m.cards[s] = realCard(m.cards[s]);
    // a better move, after the game: a real card, on a space or discarded
    if ('better' in m && (!object(m.better) || !realCard(m.better.card))) delete m.better;
    else if (m.better) m.better = { card: m.better.card, cell: Number.isInteger(m.better.cell) && m.better.cell >= 0 && m.better.cell < SIZE * SIZE ? m.better.cell : null, why: m.better.why || '' };
    return m;
  };
  const moves = (list) => list.filter((m) => m && typeof m === 'object').map(move);
  if (v.last) move(v.last);
  v.log = Array.isArray(v.log) ? moves(v.log) : [];
  v.history = Array.isArray(v.history) ? moves(v.history) : null;
  if (v.opening) v.opening.mine = realCard(v.opening.mine);
  if (v.drawOffer && (!object(v.drawOffer) || !v.drawOffer.seat)) v.drawOffer = null;
  if (v.match) {
    if (typeof v.match !== 'object' || Array.isArray(v.match)) v.match = null;
    else v.match.who = Array.isArray(v.match.who) ? v.match.who.filter((w) => w && typeof w === 'object') : [];
  }
  if (v.tally) {
    // each color's row, or with partners each place's: only places a view can name
    if (!object(v.tally)) v.tally = null;
    else v.tally = Object.fromEntries(SPOTS.filter((s) => s in v.tally).map((s) => [s, object(v.tally[s]) && Array.isArray(v.tally[s].grades) ? v.tally[s] : null]));
  }
  // a planned move, and one that couldn't be made: a real card on a real space
  for (const k of ['plan', 'planGone']) if (v[k] && (!object(v[k]) || !realCard(v[k].card) || !onBoard(v[k].cell))) v[k] = null;
  // the time banks: ms left and ms until due, never less than nothing, for the places in the game
  const ms = (x) => (Number.isFinite(x) ? Math.max(0, x) : 0);
  if (v.banks) {
    v.banks = object(v.banks)
      ? Object.fromEntries(SPOTS.filter((s) => s in v.banks).map((s) => [s, { ms: ms(v.banks[s]?.ms), due: v.banks[s]?.due == null ? null : ms(v.banks[s].due) }]))
      : null;
  }
  // how many cards each place holds: a small count
  if (v.holds) v.holds = object(v.holds) ? Object.fromEntries(SPOTS.filter((s) => s in v.holds).map((s) => [s, Math.min(HAND, Math.floor(ms(+v.holds[s])))])) : null;
  // the order of turns: each place once
  if (v.order != null) v.order = Array.isArray(v.order) && v.order.length === SPOTS.length && SPOTS.every((s) => v.order.includes(s)) ? v.order : null;
  if (v.daily != null && !DAY.test(v.daily)) v.daily = null;
  const ids = object(v.players) ? v.players : {};
  v.line = Array.isArray(v.line) ? v.line.filter((id) => Object.hasOwn(ids, id)) : [];
  if (v.streak && (!object(v.streak) || !Object.hasOwn(ids, v.streak.id))) v.streak = null;
  // a run of wins a game ended: someone's, though they may have left the room since
  if (v.ended && (!object(v.ended) || !v.ended.id || !(v.ended.n >= 1))) v.ended = null;
  // the night's longest run, the same, and how long a run that's just gone past it is: each a run, of two or more
  const run = (n) => typeof n === 'number' && n >= RUN_FROM;
  if (v.longest && (!object(v.longest) || !v.longest.id || !run(v.longest.n))) v.longest = null;
  if (v.newRecord != null && !run(v.newRecord)) v.newRecord = null;
  if (v.drawOffer?.by != null && !Object.hasOwn(ids, v.drawOffer.by)) delete v.drawOffer.by;
  if (v.settings) v.settings.partners = !!v.settings.partners;
  // a place and its color agree (with two players they're the same), so the screen can go by either
  if (v.turnAt == null && v.turn) v.turnAt = v.turn;
  if (v.turnAt) v.turn = colorOf(v.turnAt);
  if (v.mySpot == null && v.mySeat) v.mySpot = v.mySeat;
  if (v.mySpot) v.mySeat = colorOf(v.mySpot);
  return v;
}

// ---------------------------------------------------------------- places at the table

// The places listed side by side: each color's players together, Red's first
const BY_SIDE = /** @type {import('./types.d.ts').Spot[]} */ (['R', 'R2', 'B', 'B2']);

/** Whether the game set up now has partners: four players, two to a color. */
const pairs = (/** @type {View} */ V) => !!V.settings.partners;

/** The places in play now: all four with partners, else the two colors. */
const spotsNow = (/** @type {View} */ V) => (pairs(V) ? SPOTS : SEATS);

/** Whether the game just finished was played by partners (its record lists Red 2 and Black 2). */
const pairsPlayed = (/** @type {View} */ V) => !!V.final && Object.hasOwn(V.final, 'R2');

/** The places of the game on screen: after a game, the ones it was played in; otherwise those in play now. */
const spotsShown = (/** @type {View} */ V) => (V.phase === 'over' && V.final ? (pairsPlayed(V) ? SPOTS : SEATS) : spotsNow(V));

/** A place by name: the color with two players, "Red 2" and so on with partners. */
const placeLabel = (/** @type {View} */ V, spot) => nameAmong(spotsShown(V), spot);

/** A seat by name for the next game, which after a game may have more or fewer places than the one just played. */
const seatLabel = (/** @type {View} */ V, spot) => nameAmong(spotsNow(V), spot);

const nameAmong = (spots, spot) => (!spot ? '' : (spots.length > 2 ? SPOT_NAMES[spot] : SN[spot]) || SN[colorOf(spot)]);

/** Whether it's your turn: your place, during play. */
export const myTurn = (/** @type {View | null} */ V) => !!V && V.phase === 'play' && !!V.mySpot && V.turnAt === V.mySpot;

/** The place you played in the game just finished (or play now), or null. */
const myPlace = (/** @type {View} */ V) => (V.final ? spotsShown(V).find((s) => V.final[s] === V.me) ?? null : V.mySpot);

/** The color you played in the game just finished (or play now), or null. */
const myColor = (/** @type {View} */ V) => {
  const s = myPlace(V);
  return s ? colorOf(s) : null;
};

/** Whether you place your color's opening card: with partners, only each color's first partner does. */
const opener = (/** @type {View} */ V) => !!V.mySpot && SEATS.includes(V.mySpot);

/**
 * The people playing a color, by name, as plain text: "Ana", or with partners
 * "You and Ana". `joiner` goes between two names.
 */
function sideNames(/** @type {View} */ V, color, joiner = ' and ') {
  const spots = spotsShown(V).filter((s) => colorOf(s) === color);
  if (spots.length < 2) return whoPlays(V, color);
  return spots.map((s) => whoPlays(V, s)).join(joiner);
}

/** Ms left of a wait the host sent in the latest view, counted on this device's clock. */
const waitLeft = (ms) => Math.max(0, (ms || 0) - (Date.now() - state.viewAt));

/**
 * Whether someone else may take a seat now: null if its player is online,
 * else { open, what, secs }. A seat can be taken at once when it's empty, its
 * player left on purpose, or between games; mid-game, once they've been gone
 * TAKEOVER_AFTER (`secs` is roughly how long is left). `what` is HTML-safe.
 */
function seatState(/** @type {View} */ V, s) {
  const id = V.seats[s];
  if (!id) return { open: true, what: `${seatLabel(V, s)}’s seat is empty`, secs: 0 };
  const p = V.players[id];
  if (p?.bot) return { open: true, what: `The practice bot is playing ${seatLabel(V, s)}`, secs: 0, bot: true };
  if (!p || p.online) return null;
  const name = esc(nameOf(V, id));
  if (p.left) return { open: true, what: `${name} left the game`, secs: 0 };
  const left = waitLeft(p.wait);
  return { open: !left, what: left ? `${name} dropped out` : `${name} is offline`, secs: Math.ceil(left / 1000) };
}
const seatText = (st) => `${st.what}.${st.open ? '' : ` If they’re not back in about ${st.secs} seconds, someone watching can take over.`}`;

/** A playing card face (a face-down card if it isn't a real card). */
function face(card, extra = '') {
  if (!card) return `<span class="pc back ${extra}"></span>`;
  const red = suitOf(card) === 'h' || suitOf(card) === 'd';
  return `<span class="pc ${red ? 'r' : 'k'} ${extra}">${rankName(rankOf(card))}<i>${SUIT_SYMBOLS[suitOf(card)]}</i></span>`;
}
const back = () => '<span class="pc back"></span>';
const short = (card) => (card ? cardLabel(card) : 'card');

/** Seconds as m:ss. */
export const clockText = (secs) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
const RULE_NAMES = { standard: 'Standard rules', cutoff: 'Cut-off spaces don’t score', twoace: 'A 2 beats an ace' };
const RULE_HELP = {
  standard: 'every space you hold at the end counts',
  cutoff: 'at the end, only spaces still linked to your home row count',
  twoace: 'a 2 can be played on an ace (and an ace still beats a 2)',
};
const hasBot = (/** @type {View} */ V) => spotsNow(V).some((s) => V.players[V.seats[s]]?.bot);
const MATCH_NAMES = { 1: 'Single games', 3: 'Best of 3', 5: 'Best of 5' };
const LEVEL_NAMES = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };

/** Who sat in a place: during play the current player; after a game, whoever played it. */
const seatId = (/** @type {View} */ V, seat) => (V.phase === 'over' && V.final ? V.final[seat] : V.seats[seat]);

/** "You", a name, or the place (the color, or with partners "Red 2" and so on), as plain text. */
function whoPlays(/** @type {View} */ V, seat) {
  const id = seatId(V, seat);
  if (id && id === V.me) return 'You';
  return V.players[id]?.name || (V.phase === 'over' && V.final?.names?.[seat]) || placeLabel(V, seat);
}

/** Where a space is, by row and column as it appears on this screen (turned for Black). */
function placeOf(/** @type {View} */ V, cell) {
  const n = V.mySeat === 'B' ? SIZE * SIZE - 1 - cell : cell;
  return `row ${Math.floor(n / SIZE) + 1}, column ${(n % SIZE) + 1}`;
}

/**
 * A move in words, as plain text: "Ana played the 7♥, taking your 5♠."
 * Spoken (for screen readers): cards by name, and where the card went.
 * @param {View} V @param {NonNullable<View['last']>} m
 */
export function moveText(V, m, spoken = false) {
  const card = (c) => (spoken ? cardName(c) : short(c));
  if (m.kind === 'open') {
    const tie = m.cards.R && m.cards.B && rankOf(m.cards.R) === rankOf(m.cards.B);
    return `Opening cards: Red ${m.cards.R ? card(m.cards.R) : 'card'}, Black ${m.cards.B ? card(m.cards.B) : 'card'}${tie ? ', a tie' : ''}.`;
  }
  // with partners, the place says whose move it was (`at`); with two players, the color does
  const spot = moveSpot(m);
  const who = m.bot && V.players[seatId(V, spot)]?.bot !== true ? 'The practice bot' : whoPlays(V, spot);
  if (m.kind === 'discard') return `${who}${m.late ? ' ran out of time and' : ''} discarded ${m.card ? 'the ' + card(m.card) : 'a card'}.`;
  const where = spoken && Number.isInteger(m.cell) ? ` on ${placeOf(V, m.cell)}` : '';
  // the card taken was yours if you play (or played) the other color, a partner's card included
  const took = m.took ? `, taking ${myColor(V) === OTHER[m.seat] ? 'your' : SN[OTHER[m.seat]] + '’s'} ${card(m.took)}` : '';
  // a move planned during someone else's turn, made the moment this one began
  return `${who} played the ${card(m.card)}${where}${took}${m.planned ? ', planned ahead' : ''}.`;
}

// ---------------------------------------------------------------- header

/**
 * A number that changed since the last few rebuilds: ' up' or ' down' plus the
 * style that keeps its pop going across rebuilds, or '' (see fresh() in dom.js).
 * Only within one game: `game` (L.game) counts games, so a new deal's zeros don't pop.
 */
function bump(L, name, n) {
  const f = fresh(L, name, `${L.game}:${n}`, { ms: 900 });
  if (!f || !f.before) return { cls: '', style: '' };
  const [game, was] = f.before.split(':');
  if (+game !== L.game || +was === n) return { cls: '', style: '' };
  return { cls: n > +was ? ' up' : ' down', style: f.style };
}

function header(/** @type {View} */ V) {
  const L = state.local;
  const m = matchFor(V);
  const scoreBox = (s) => {
    const c = V.counts[s];
    const left = c.held + c.deck;
    // after a game, whoever played that color, even if they've gone. With partners, both, the one whose turn it
    // is marked (see .on in styles.css)
    const spots = spotsShown(V).filter((x) => colorOf(x) === s);
    const ids = spots.map((x) => seatId(V, x));
    const two = spots.length > 1;
    const named = spots.map((x, i) => {
      const name = V.players[ids[i]]?.name || (V.phase === 'over' && V.final?.names?.[x]);
      const text = `${name ? esc(name) : 'empty seat'}${ids[i] && ids[i] === V.me ? ' (you)' : ''}`;
      if (!two) return text;
      // with partners each name is a span of its own, so on a phone each can go on its own line (see styles.css)
      return V.phase === 'play' && V.turnAt === x ? `<span class="on" title="${placeLabel(V, x)}, to play">${text}</span>` : `<span>${text}</span>`;
    });
    const who = named.join(two ? '<span class="sep"> · </span>' : '');
    const sname = `<span class="sname${two ? ' two' : ''}"><b>${SN[s]}</b> <small>${who}</small></span>`;
    const id = ids.find((x) => x && m && inMatch(m, x));
    const wins = (id ? matchPips(m, id) : '') + runTag(V, ids);
    if (V.phase === 'lobby') {
      return `<div class="score s${s}"><span class="sw"></span>${sname}${wins}</div>`;
    }
    const held = bump(L, 'spaces' + s, V.spaces[s]);
    const gone = bump(L, 'left' + s, left);
    // on a phone the word "cards" goes, so both scores fit side by side; on a wider screen with little room
    // beside the buttons, the cards left go too, so the header keeps to one row (see styles.css)
    return `<div class="score s${s}${V.turn === s ? ' turn' : ''}"><span class="sw"></span>
      ${sname}${wins}
      <b class="n${held.cls}" title="Spaces held" data-n="${esc(V.spaces[s])}"${held.style}>${esc(V.spaces[s])}</b><small class="sub">spaces<span class="togo"> · <span class="left${gone.cls}"${gone.style}>${esc(left)}</span><span class="wide"> card${left === 1 ? '' : 's'}</span> left</span></small></div>`;
  };
  // the room code is for inviting people: it shows only between games, which keeps the header short during play
  const between = V.phase === 'lobby' || V.phase === 'over';
  return `<header class="bar"><span class="brand">Outrank</span>
    <div class="scores">${scoreBox('R')}${scoreBox('B')}</div>
    <div class="meta">${m ? `<span class="matchtag">${MATCH_NAMES[m.of] || 'Match'}</span>` : ''}${between ? `<button class="chip" id="roomchip" data-act="copy" title="Copy the invite">Room <b>${esc(V.room)}</b></button>` : ''}
      <button class="btn ghost sm" data-act="leave">${armed('leave') ? 'Sure? Leave' : 'Leave'}</button></div></header>
    ${state.status ? `<div class="net" role="status">${esc(state.status)}</div>` : ''}`;
}

/**
 * Winner stays on: the run of wins of whoever holds the table, in their
 * color's box in the header (`ids`: who plays that color, or played it in the
 * game just finished), from two wins up. It pops in as it reaches two and as
 * it grows, but not on a first view. Not during the daily deal, which isn't
 * part of the run.
 */
function runTag(/** @type {View} */ V, ids) {
  const r = V.settings.stayOn && !V.daily ? V.streak : null;
  const n = r ? Math.min(999, Math.floor(r.n) || 0) : 0;
  // noted at every count, none and one too, and the same in both colors' boxes, so the first run to reach two
  // pops in just as later ones do (fresh in dom.js)
  const pop = fresh(state.local, 'run', r && n >= RUN_FROM ? `${r.id}:${n}` : '', { ms: 900 });
  if (!r || n < RUN_FROM || !ids.includes(r.id)) return '';
  const what = `${n} ${V.settings.bestOf > 1 ? 'matches' : 'games'} in a row`;
  // with partners the pair's run, you first if it's yours
  const people = [r.id, r.mate && V.players[r.mate] ? r.mate : null].filter(Boolean).sort((a, b) => +(b === V.me) - +(a === V.me));
  const who = `${people.map((id) => (id === V.me ? 'You' : esc(nameOf(V, id)))).join(' and ')} ${people.length > 1 || people[0] === V.me ? 'have' : 'has'}`;
  return `<span class="run${pop ? ' new' : ''}"${pop ? pop.style : ''} role="img" aria-label="Won ${what}" title="${who} won ${what}">♛ ${n}<span class="wide"> in a row</span></span>`;
}

/**
 * Winner stays on, after a game that ended a run of wins (RUN_TO_END or more):
 * who ended whose, as plain text ('' if it didn't), to be escaped where it's
 * drawn. Screen readers hear it with the result's heading (see render). A run
 * counts matches when matches are being played, as in the header (runTag): the
 * host going from one to the other starts the count again (rules.js).
 */
export function runEndedText(/** @type {View} */ V) {
  const e = V.ended;
  if (!e || !V.final || (V.winner !== 'R' && V.winner !== 'B')) return '';
  const n = Math.max(1, Math.min(999, Math.floor(e.n) || 1));
  const name = (id, fallback) => V.players[id]?.name || fallback || 'Someone';
  const mine = e.id === V.me || e.mate === V.me;
  const whose = mine ? (e.mate ? 'your pair’s' : 'your') : `${name(e.id, e.name)}${e.mate ? ` and ${name(e.mate, e.mateName)}` : ''}’s`;
  const won = myColor(V) === V.winner;
  // who ended it: with partners both, you first if it was you
  const by = spotsShown(V).filter((s) => colorOf(s) === V.winner).sort((a, b) => +(seatId(V, b) === V.me) - +(seatId(V, a) === V.me));
  return `${by.map((s) => whoPlays(V, s)).join(' and ')} ended ${whose} run of ${n} ${V.settings.bestOf > 1 ? 'matches' : 'games'} in a row${won ? '!' : '.'}`;
}

/**
 * What screen readers hear after a redraw (render() passes it to announce() in
 * dom.js, which speaks only when it changes): the panel's heading, and with a
 * result, the run of wins the game ended, if it did (runEndedText), or the new
 * record it set (newRecordText).
 */
export const spokenText = (/** @type {View} */ V, heading = '') => [heading, V.phase === 'over' ? runEndedText(V) : '', newRecordText(V)].filter(Boolean).join(' ');

/** The line for runEndedText. Whoever ended the run gets confetti as it happens, though not on a first view (see render). */
function runEnded(/** @type {View} */ V) {
  const text = runEndedText(V);
  if (!text) return '';
  const f = state.local.runFresh;
  return `<span class="runover${f ? ' new' : ''}"${f ? f.style : ''}>${myColor(V) === V.winner && f ? confetti() : ''}${esc(text)}</span>`;
}

/** Games or matches, as a run of wins counts them while matches are (or aren't) being played. */
const runUnit = (/** @type {View} */ V) => (V.settings.bestOf > 1 ? 'matches' : 'games');

/**
 * Winner stays on, after a game that took a run past the night's longest run
 * before it: a line for the result, as plain text ('' if it didn't). A run
 * that's already the longest goes on growing without saying so again.
 */
export function newRecordText(/** @type {View} */ V) {
  const n = V.newRecord;
  if (!n || V.phase !== 'over' || (V.winner !== 'R' && V.winner !== 'B')) return '';
  return `A new record: ${Math.min(999, Math.floor(n))} ${runUnit(V)} in a row!`;
}

/** The line for newRecordText. It pops in as it happens, though not on a first view (see render). */
function newRecord(/** @type {View} */ V) {
  const text = newRecordText(V);
  if (!text) return '';
  const f = state.local.recordFresh;
  return `<span class="newrecord${f ? ' new' : ''}"${f ? f.style : ''}>${esc(text)}</span>`;
}

/** Whether the run of wins going on is the night's longest, or as long as it and by the same people. */
function runIsLongest(/** @type {View} */ V) {
  const r = V.streak, l = V.longest;
  return !!r && !!l && r.id === l.id && (r.mate || null) === (l.mate || null) && Math.floor(r.n) === Math.floor(l.n);
}

/**
 * Winner stays on: the night's longest run, for the waiting room and the
 * result, as HTML: "Longest run tonight: Ana, 4 games." With partners, both
 * names. Names come with it, so someone who's left is still named. '' when
 * there's none yet, or when it's the run going on, which says so itself (see
 * lineView).
 */
function longestLine(/** @type {View} */ V) {
  const l = V.longest;
  if (!l || runIsLongest(V)) return '';
  const name = (id, fallback) => (id === V.me ? 'You' : esc(V.players[id]?.name || fallback || 'Someone'));
  const ids = [[l.id, l.name], ...(l.mate ? [[l.mate, l.mateName]] : [])].sort((a, b) => +(b[0] === V.me) - +(a[0] === V.me));
  return `Longest run tonight: ${ids.map(([id, fallback]) => name(id, fallback)).join(' and ')}, ${esc(Math.min(999, Math.floor(l.n)))} ${runUnit(V)}.`;
}

/**
 * Winner stays on: a heads-up for whoever is about to face the holder of a run
 * of RUN_FROM wins or more, so they know there's a run to end: in the waiting
 * room and after a game, for the next one, and in the opening of the game
 * itself. Only on the challenger's own screen (with partners, on both of the
 * pair's), naming their partner, or the practice bot if that's who it is. Not
 * in the daily deal, which isn't part of the run. Plain text, '' for anyone else.
 */
export function stakeText(/** @type {View} */ V) {
  const r = V.settings.stayOn && !V.daily ? V.streak : null;
  const n = r ? Math.min(999, Math.floor(r.n) || 0) : 0;
  if (!r || n < RUN_FROM || !V.mySeat || !['lobby', 'over', 'opening'].includes(V.phase)) return '';
  if (V.players[r.id]?.seat !== OTHER[V.mySeat]) return '';
  const holders = [r.id, r.mate && V.players[r.mate] ? r.mate : null].filter(Boolean).map((id) => nameOf(V, id));
  // with partners, the other of your color, if anyone sits there yet
  const by = spotsNow(V).find((s) => colorOf(s) === V.mySeat && s !== V.mySpot);
  const mate = by ? V.seats[by] : null;
  const together = mate && V.players[mate] ? ` with ${V.players[mate].bot ? 'the practice bot' : nameOf(V, mate)}` : '';
  const now = V.phase === 'opening';
  const which = V.settings.bestOf > 1 ? (now ? 'this match' : 'the match') : now ? 'this game' : 'the next game';
  return `Win ${which}${together} to end ${holders.join(' and ')}’s run of ${n} ${runUnit(V)} in a row.`;
}

/** The line for stakeText, with the header's crown. */
function stakeLine(/** @type {View} */ V) {
  const text = stakeText(V);
  return text ? `<p class="stake"><span aria-hidden="true">♛ </span>${esc(text)}</p>` : '';
}

// ---------------------------------------------------------------- match

/**
 * The match to show, or null: one under way, even while one of its players is
 * away or someone else sits in for now (the waiting room says what that
 * means), or one just won, on the screen that ends it.
 */
function matchFor(/** @type {View} */ V) {
  const m = V.match;
  if (!m || !m.of || !m.who.length || (m.champ && V.phase !== 'over')) return null;
  return m;
}

/** Whether someone plays in a match: one of its two players, or with partners its four. */
const inMatch = (m, id) => !!id && m.who.some((w) => w.id === id || w.mate === id);

/** Which side of a match someone is on (its index in `who`), or -1. */
const sideIn = (m, id) => (id ? m.who.findIndex((w) => w.id === id || w.mate === id) : -1);

/**
 * In the waiting room, whether starting goes on with the match: nobody else is sitting down (a seat may still
 * be empty), and with partners nobody has changed partners: each color's players are one side of the match.
 */
function matchGoesOn(/** @type {View} */ V, m) {
  if (!m || m.champ) return false;
  const sides = SEATS.map((c) => spotsNow(V).filter((s) => colorOf(s) === c && V.seats[s]).map((s) => sideIn(m, V.seats[s])));
  if (sides.some((list) => list.includes(-1) || new Set(list).size > 1)) return false;
  return !(sides[0].length && sides[1].length && sides[0][0] === sides[1][0]);
}

const matchWins = (m, id) => m.who[sideIn(m, id)]?.won || 0;

/** A side of a match by name, as HTML: "Ana", or with partners "You and Ana". */
const sideName = (/** @type {View} */ V, w) => {
  const name = (id, fallback) => esc(id === V.me ? 'You' : V.players[id]?.name || fallback || 'Someone');
  return w.mate ? `${name(w.id, w.name)} and ${name(w.mate, w.mateName)}` : name(w.id, w.name);
};

/** A player's wins in the match, as dots out of the wins needed. A new win pops in (not on a first view). */
function matchPips(m, id) {
  const need = Math.max(1, Math.min(5, Math.floor(m.need) || 1)); // a doctored view can't ask for a thousand dots
  const won = Math.max(0, Math.min(need, matchWins(m, id)));
  const pop = fresh(state.local, 'win:' + id, String(won), { ms: 900 });
  const popped = !!pop && pop.before != null && +pop.before < won;
  const dots = Array.from({ length: need }, (_, i) => {
    const isNew = popped && i === won - 1;
    return `<i class="pip${i < won ? ' on' : ''}${isNew ? ' new' : ''}"${isNew ? pop.style : ''}></i>`;
  }).join('');
  return `<span class="pips" role="img" aria-label="${won} of ${need} wins in the match" title="Games won in this match: ${won} of ${need}">${dots}</span>`;
}

/** The match so far, as HTML: "Ana 1 · Bo 0" (with partners, "Ana and Cy 1 · Bo and Di 0"). */
function matchScore(/** @type {View} */ V, m) {
  return `${m.who.map((w) => `<span class="pn">${sideName(V, w)}</span> <b>${esc(w.won)}</b>`).join(' · ')}${m.draws ? ` · ${esc(m.draws)} drawn` : ''}`;
}

/** A match under way: the score, and what it takes to win. A match just won: who won it. */
function matchLine(/** @type {View} */ V) {
  const m = matchFor(V);
  if (!m) return '';
  if (!m.champ) {
    // in the waiting room, someone else sitting down (or with partners, new partners) means starting begins a new match
    const goesOn = V.phase !== 'lobby' || matchGoesOn(V, m);
    const other = goesOn ? null : spotsNow(V).map((s) => V.seats[s]).find((id) => id && !inMatch(m, id));
    const anew = goesOn ? ''
      : other ? ` ${other === V.me ? 'You’re' : `${esc(nameOf(V, other))} is`} sitting down, so the next game starts a new match.`
        : ' The partners have changed, so the next game starts a new match.';
    return `<p class="matchline"><b>${MATCH_NAMES[m.of] || 'Match'}:</b> ${matchScore(V, m)}. First to ${esc(m.need)} wins; colors swap each game, and a drawn game doesn’t count.${anew}</p>`;
  }
  const side = m.who.find((x) => x.id === m.champ);
  const mine = !!side && (side.id === V.me || side.mate === V.me);
  const champ = mine ? 'You win the match' : `${side ? sideName(V, side) : 'Someone'} ${side?.mate ? 'win' : 'wins'} the match`;
  const [a, b] = m.who.map((w) => w.won).sort((x, y) => y - x);
  const f = state.local.champFresh; // it pops in as the match is won (see render)
  return `<div class="matchover${f ? ' new' : ''}"${f ? f.style : ''}><b>${champ}!</b> <span>${esc(a)} games to ${esc(b)}${m.draws ? `, with ${esc(m.draws)} drawn` : ''}.</span></div>`;
}

// ---------------------------------------------------------------- the board

/**
 * The 5×5 board, turned so your home row is at the bottom (Red's for people
 * watching). `targets` are spaces the selected card can go; `openSpots` are
 * the home-row spaces your next opening card can go; `plans` are spaces it
 * could go once it's your turn, during the other player's (a tap plans the
 * move there); `planned` is the move you've planned, its card shown faintly
 * on its space; `better` is a space the replay marks as where a better move
 * went. Each space is labelled by row and column as they appear on screen,
 * for screen readers.
 */
function boardView(/** @type {View} */ V, { targets = [], openSpots = [], plans = [], planned = null, moved = state.local.moveFresh, better = null } = {}) {
  const flip = V.mySeat === 'B';
  const bottom = flip ? 'B' : 'R';
  const live = { R: linked(V.board, 'R'), B: linked(V.board, 'B') };
  const sel = state.local.selected;
  const pending = state.local.pending; // confirm moves: the space tapped once, waiting for a second tap
  const order = [...Array(SIZE * SIZE).keys()];
  if (flip) order.reverse();
  // `moved`: the latest move animates once, carried on across rebuilds (see render); a replay passes its own step
  const hint = state.local.hint && state.local.hint.card === sel ? state.local.hint.cell : null; // the space a hint points to
  // the two opening cards just turned up, found in each home row
  const revealed = new Set();
  if (moved && V.last?.kind === 'open') {
    for (const s of SEATS) {
      for (let c = 0; c < SIZE; c++) if (V.board[cellAt(HOME[s], c)]?.card === V.last.cards[s]) revealed.add(cellAt(HOME[s], c));
    }
  }
  const cells = order.map((i, n) => {
    const row = Math.floor(i / SIZE);
    const home = row === HOME.R ? ' homeR' : row === HOME.B ? ' homeB' : '';
    const top = V.board[i];
    const isLast = V.last && V.last.kind === 'play' && V.last.cell === i;
    const cut = top && !live[top.seat]?.has(i);
    const cutText = V.settings.rules === 'cutoff' ? 'cut off from home, so it doesn’t count' : 'cut off from home';
    const under = top?.under || [];
    let content = '';
    let what = 'empty';
    if (top) {
      // a pile shows the card just under the top one, and how many more are below that
      const peek = under.length ? `<span class="under" aria-hidden="true">${miniCard(under[0].card)}${under.length > 1 ? ` +${under.length - 1}` : ''}</span>` : '';
      content = face(top.card) + peek;
      what = `${cardName(top.card)}, ${SN[top.seat] || ''}${under.length ? `, on top of ${under.map((u) => cardName(u.card)).join(', ')}` : ''}${cut ? ', ' + cutText : ''}`;
    }
    for (const s of SEATS) {
      const down = V.opening?.down[s];
      if (down != null && i === cellAt(HOME[s], down) && !top) {
        content = back(); // face down until both are in
        what = `${SN[s]}’s face-down card`;
      }
    }
    // the hint's star is an element of its own: a cut-off space's hatching is drawn with ::before
    if (hint === i) content += '<span class="star" aria-hidden="true">★</span>';
    const place = `Row ${Math.floor(n / SIZE) + 1}, column ${(n % SIZE) + 1}`;
    const lands = isLast && moved;
    const flips = revealed.has(i);
    const cls = `cell${home}${top ? ' own-' + top.seat : ''}${isLast ? ' last' : ''}${lands ? ' fresh' : ''}${lands && V.last.kind === 'play' && V.last.took ? ' took' : ''}${flips ? ' reveal s' + top.seat : ''}${cut ? ' cut' : ''}${hint === i ? ' hinted' : ''}${better === i ? ' better' : ''}`;
    const style = (lands || flips) ? moved.style : '';
    const waiting = pending && sel && pending.cell === i && pending.card === sel;
    const isPlanned = !!planned && planned.cell === i;
    const ghost = waiting ? face(sel, 'ghost') : isPlanned ? face(planned.card, 'ghost planned') : '';
    const plannedText = isPlanned ? `. Your planned move: the ${cardName(planned.card)} goes here as your turn starts` : '';
    if (sel && targets.includes(i)) {
      const label = `${waiting ? `Tap again to play ${cardName(sel)} here` : `Play ${cardName(sel)} here`}${hint === i ? ' (the hint)' : ''}`;
      return `<button class="${cls} can${waiting ? ' pending' : ''}" data-cell="${i}"${style} aria-label="${label}. ${place}: ${what}">${content}${ghost}</button>`;
    }
    if (sel && openSpots.includes(i)) {
      const label = `${waiting ? `Tap again to place ${cardName(sel)} face down here` : `Place ${cardName(sel)} face down here`}${hint === i ? ' (the hint)' : ''}`;
      return `<button class="${cls} can${waiting ? ' pending' : ''}" data-act="open" data-col="${i % SIZE}" data-spot="${i}"${style} aria-label="${label}. ${place}">${content}${ghost}</button>`;
    }
    const plan = sel && plans.includes(i) ? ' plan' : '';
    if (plan) {
      // during the other player's turn: a tap plans the selected card here, for the moment your turn starts
      const label = isPlanned && planned.card === sel ? `The ${cardName(sel)} is planned for here: tap to drop the plan` : `Plan to play ${cardName(sel)} here as your turn starts`;
      return `<button class="${cls} plan${isPlanned ? ' planned' : ''}" data-act="plan" data-spot="${i}"${style} aria-label="${label}. ${place}: ${what}">${content}${ghost}</button>`;
    }
    if (under.length) {
      // a pile: click it to see every card in it
      const open = state.local.pile === i;
      return `<button class="${cls} stack${isPlanned ? ' planned' : ''}" data-act="pile" data-pile="${i}"${style} aria-pressed="${open}" aria-label="${place}: ${what}${plannedText}. Show the pile" title="${cardName(top.card)} on top of ${under.length === 1 ? 'one card' : under.length + ' cards'}. Click to see them">${content}${ghost}</button>`;
    }
    const betterText = better === i ? '. A better move went here' : '';
    return `<div class="${cls}${isPlanned ? ' planned' : ''}"${style} role="img" aria-label="${place}: ${what}${plannedText}${betterText}"${top ? ` title="${cardName(top.card)}${cut ? ': ' + cutText : ''}"` : ''}>${content}${ghost}</div>`;
  });
  const label = (s, where) => `<div class="rowlabel s${s}"><span class="sw"></span>${SN[s]}’s home row${V.mySeat === s ? ' (yours)' : ''} ${where}</div>`;
  return `<div class="boardwrap">${label(OTHER[bottom], '')}<div class="grid" role="group" aria-label="Board, ${SN[OTHER[bottom]]}’s home row at the top">${cells.join('')}</div>${label(bottom, '')}${pileView(V, order)}</div>`;
}

/** A card's rank and suit in small type, in its suit's color. */
const miniCard = (card) => `<b class="${suitOf(card) === 'h' || suitOf(card) === 'd' ? 'r' : 'k'}">${short(card)}</b>`;

/** The pile the player clicked, top to bottom: which cards, and whose. */
function pileView(/** @type {View} */ V, order) {
  const i = state.local.pile;
  const top = i == null ? null : V.board[i];
  if (!top || !top.under?.length) return '';
  const n = order.indexOf(i);
  const cards = [top, ...top.under].map((c, k) => `<span class="pilecard">${face(c.card)}<small>${k ? '' : 'top · '}${SN[c.seat] || ''}</small></span>`);
  return `<div class="pile" role="group" aria-label="The pile in row ${Math.floor(n / SIZE) + 1}, column ${(n % SIZE) + 1}">
    <p><b>Row ${Math.floor(n / SIZE) + 1}, column ${(n % SIZE) + 1}:</b> ${top.under.length + 1} cards, top to bottom.</p>
    <div class="pilecards">${cards.join('<span class="arrow" aria-hidden="true">›</span>')}</div>
    <button class="btn ghost sm" data-act="pile" data-pile="${i}">Close</button></div>`;
}

/**
 * Your hand. In play, the selected card is raised; pick one to see where it
 * can go. With `dim`, a card with nowhere to go right now is dimmed: it can
 * still be picked, to discard it.
 */
function handView(/** @type {View} */ V, selectable, dim = false) {
  const L = state.local;
  const sel = L.selected;
  // cards that weren't in your hand a moment ago are dealt in (not on the first view: nothing was drawn then)
  const drawn = noteHand(V);
  const before = drawn && drawn.before != null ? drawn.before.split(',') : null;
  let k = 0; // dealt cards one after another
  const cards = V.hand.map((c) => {
    const stuck = dim && !!V.mySeat && !legalCells(V.board, V.mySeat, rankOf(c), V.settings.rules).length;
    const dealt = !!before && !before.includes(c);
    const isPlanned = V.plan?.card === c; // the card you've planned to play next
    const cls = `hcard${stuck ? ' stuck' : ''}${dealt ? ' dealt' : ''}${L.hint?.card === c ? ' hinted' : ''}${isPlanned ? ' planned' : ''}`;
    const style = dealt ? ` style="--age:-${drawn.age}ms;--i:${k++}"` : '';
    const key = selectable ? ` (key ${V.hand.indexOf(c) + 1})` : ''; // keyboard play: 1, 2 and 3 pick a card
    return `<button class="${cls}"${style} data-card="${esc(c)}" aria-pressed="${c === sel}" aria-label="${cardName(c)}${stuck ? ', nowhere to go' : ''}${isPlanned ? ', planned for your next move' : ''}"${selectable ? '' : ' disabled'} title="${cardName(c)}${key}">${face(c)}</button>`;
  });
  for (let i = V.hand.length; i < HAND; i++) cards.push('<span class="hcard none" aria-hidden="true"><span class="pc"></span></span>');
  const pulse = L.turnFresh && myTurn(V);
  return `<div class="hand${pulse ? ' pulse' : ''}" role="group" aria-label="Your hand"${pulse ? L.turnFresh.style : ''}>${cards.join('')}</div>`;
}

/** Notes the cards in hand, for dealing new ones in (see fresh() in dom.js), even where the hand isn't drawn. */
const noteHand = (/** @type {View} */ V) => (V.hand ? fresh(state.local, 'hand', V.hand.join(','), { ms: 1000 }) : null);

function lastMove(/** @type {View} */ V) {
  const L = V.last;
  if (!L) return '';
  if (L.kind === 'open') {
    const tie = rankOf(L.cards.R) === rankOf(L.cards.B);
    const after = !tie ? '' : V.phase === 'opening' ? ' A tie, so both go again.' : ` Another tie with no room left, so a coin toss picked ${SN[V.turn] || 'who starts'}.`;
    return `<p class="lastmove mute">Opening cards: Red ${short(L.cards.R)}, Black ${short(L.cards.B)}.${after}</p>`;
  }
  const f = state.local.moveFresh;
  const flash = f && L.kind === 'discard';
  return `<p class="lastmove mute${flash ? ' flash' : ''}"${flash ? f.style : ''}>${esc(moveText(V, L))}</p>`;
}

/** The game's latest moves, newest first, so people watching or coming back can catch up. */
function moveLog(/** @type {View} */ V) {
  if (V.phase === 'lobby' || !V.log.length) return '';
  const items = V.log.slice().reverse().map((m) => `<li><span class="mn">${esc(m.n)}</span>${esc(moveText(V, m))}</li>`).join('');
  // during a game, anyone can step back through every move so far (see catchupView)
  const look = V.phase === 'play' && replayable(V) && state.local.catchup == null
    ? '<button class="btn ghost sm" id="catchup" data-act="catchup">Step back through the game</button>' : '';
  return `<section class="card movelog"><h3 class="ct">Latest moves</h3><ul>${items}</ul>${look}</section>`;
}

/** Games each of the players sitting down (two, or with partners four) has won tonight, from the scoreboard. */
function headToHead(/** @type {View} */ V) {
  const ids = BY_SIDE.filter((s) => spotsNow(V).includes(s)).map((s) => V.seats[s]);
  if (!V.stats.games || ids.some((id) => !id) || hasBot(V)) return '';
  const won = (id) => V.stats.players[id]?.won || 0;
  const draws = V.stats.draws ? ` · ${esc(V.stats.draws)} drawn` : '';
  return `<p class="h2h" title="Games won tonight">Tonight: ${ids.map((id) => `<span class="pn">${esc(nameOf(V, id))}</span> <b>${esc(won(id))}</b>`).join(' · ')}${draws}</p>`;
}

/** A time bank's length in words: "5 minutes". */
const bankWords = (secs) => `${Math.round(secs / 60)} minutes`;
const GRACE_SECS = Math.round(BANK_GRACE / 1000);

/** The clock in play, in words, for everyone but the host (who has the dropdown). */
function clockLine(/** @type {View['settings']} */ S) {
  if (S.bank) {
    return `<p><b>Time bank:</b> ${bankWords(S.bank)} each for the whole game, used only while it’s your move. Once yours is empty, you have ${GRACE_SECS} seconds a move, then your lowest card is discarded.</p>`;
  }
  return `<p><b>Turn timer:</b> ${S.timer ? `${esc(S.timer)} seconds a turn, then the lowest card in hand is discarded; the same to choose an opening card, then the middle card is placed` : 'off'}.</p>`;
}

/** Between games, the host chooses whether a game level on spaces is broken by a tiebreak. */
function settingsLine(/** @type {View} */ V) {
  const S = V.settings;
  const on = S.tiebreak;
  if (!isHost(V)) {
    return `<div class="setline mute"><p><b>Players:</b> ${S.partners ? `four, as partners: ${PARTNERS_HELP}` : 'two'}.</p>
      <p><b>Rules:</b> ${RULE_NAMES[S.rules] || RULE_NAMES.standard}: ${RULE_HELP[S.rules] || RULE_HELP.standard}.</p>
      <p><b>A tie on spaces:</b> ${on ? 'more spaces linked to home wins, then fewer discards' : 'stays a draw'}.</p>
      ${clockLine(S)}
      <p><b>Match:</b> ${S.bestOf > 1 ? `best of ${esc(S.bestOf)}: the first to win ${esc(Math.floor(S.bestOf / 2) + 1)} games takes the match, colors swap each game, and a drawn game doesn’t count` : 'single games'}.</p>
      <p><b>Winner stays on:</b> ${S.stayOn ? `on: after each ${S.bestOf > 1 ? 'match' : 'game'}, ${S.partners ? 'the losing pair’s seats go' : 'the loser’s seat goes'} to the next person in line` : 'off'}.</p></div>`;
  }
  const select = (id, label, options, chosen) => `<label class="sel setline">${label} <select id="${id}">${options
    .map(([v, text]) => `<option value="${v}"${v === chosen ? ' selected' : ''}>${text}</option>`).join('')}</select></label>`;
  // one dropdown for both kinds of clock, since a game has one or the other: a bank's value starts with "b"
  const clocks = [...TIMER_CHOICES.map((t) => [String(t), t ? `${t} seconds a turn` : 'Off']), ...BANK_CHOICES.filter(Boolean).map((b) => [`b${b}`, `Time bank: ${bankWords(b)} each`])];
  return `<div class="setrows">
    ${select('players', 'Players', [['2', '2'], ['4', '4, as partners']], S.partners ? '4' : '2')}
    ${select('rules', 'Rules', RULES.map((r) => [r, RULE_NAMES[r]]), S.rules)}
    ${select('tiebreak', 'A tie on spaces', [['0', 'Leave it as a draw'], ['1', 'Break it: more spaces linked to home, then fewer discards']], on ? '1' : '0')}
    ${select('turnTimer', 'Clock', clocks, S.bank ? `b${S.bank}` : String(S.timer))}
    ${select('bestOf', 'Match', MATCH_CHOICES.map((n) => [String(n), MATCH_NAMES[n]]), String(S.bestOf || 1))}
    ${select('stayOn', 'Winner stays on', [['0', 'Off'], ['1', `On: the ${S.partners ? 'losing pair’s seats go' : 'loser’s seat goes'} to the next in line`]], S.stayOn ? '1' : '0')}
    ${matchAsk(V)}
    <p class="mute hint">${S.partners ? `Partners: ${PARTNERS_HELP}. ` : ''}${RULE_NAMES[S.rules]}: ${RULE_HELP[S.rules]}. With a turn timer, a player who runs out of time discards their lowest card, and one who doesn’t choose an opening card in time has their middle card placed. With a time bank, each player has that much thinking time for the whole game; once it’s empty, ${GRACE_SECS} seconds a move. In a match, colors swap each game and a drawn game doesn’t count. With winner stays on, people watching get in line, and after each game (or match) the ${S.partners ? 'losing pair’s seats go to the first two' : 'loser’s seat goes to whoever is first'}.</p></div>`;
}

// partners in a few words, for the settings, and the order of turns for the help card
const PARTNERS_HELP = 'two to a color, each with their own three cards from the color’s half deck, which their partner doesn’t see; turns go round the table, the colors taking turns';
const PARTNERS_TURNS = 'With partners, the lower opening card’s Red 2 or Black 2 moves first, then the other color’s, then the two who placed the opening cards, and round again. Someone out of cards is skipped while their partner plays on. A draw offer or a resignation from either partner is for both, and a bot with a person as its partner leaves the answer to a draw to them. A plan is dropped if your partner plays on that space first.';

const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;

/**
 * Winner stays on: who holds the table and how many they've won in a row, the
 * night's longest run, who's in line to play next, and for someone watching, a
 * button to get in line or leave it. After a game, who comes on in the loser's
 * place. For whoever is about to face a run, a heads-up first (stakeLine).
 */
function lineView(/** @type {View} */ V) {
  if (!V.settings.stayOn) return '';
  const who = (id) => (id === V.me ? 'You' : esc(nameOf(V, id)));
  const parts = [];
  if (V.streak && V.streak.n > 0) {
    const n = Math.max(1, Math.floor(V.streak.n) || 1);
    const what = V.settings.bestOf > 1 ? (n === 1 ? 'the last match' : `${n} matches in a row`) : n === 1 ? 'the last game' : `${n} games in a row`;
    // with partners, the pair holds the table together
    const mate = V.streak.mate && V.players[V.streak.mate] ? V.streak.mate : null;
    const plural = !!mate || V.streak.id === V.me;
    const best = runIsLongest(V) ? ', the longest run tonight' : '';
    parts.push(`${who(V.streak.id)}${mate ? ` and ${mate === V.me ? 'you' : who(mate)}` : ''} ${plural ? 'have' : 'has'} won ${what}${best}.`);
  }
  const longest = longestLine(V);
  if (longest) parts.push(longest);
  // after a game: whoever came on in the loser's place
  if (V.phase === 'over' && V.final) {
    for (const s of spotsNow(V)) {
      const now = V.seats[s];
      if (now && V.final[s] && now !== V.final[s] && !V.players[now]?.bot) parts.push(`${who(now)} ${now === V.me ? 'take' : 'takes'} ${seatLabel(V, s)}’s seat for the next game.`);
    }
  }
  const line = V.line.filter((id) => V.players[id]);
  const mine = line.indexOf(V.me);
  if (line.length) {
    const names = line.map((id, i) => `<span class="pn">${who(id)}</span>${V.players[id].online ? '' : ' (offline)'}${i ? '' : ' first'}`);
    parts.push(`In line: ${names.join(', ')}.${mine > 0 ? ` You’re ${ordinal(mine + 1)}.` : ''}`);
  } else parts.push('Nobody is waiting in line.');
  const watching = !V.mySeat && V.players[V.me] && !V.players[V.me].bot;
  // one id for both, so the keyboard stays on the button as it changes from one to the other
  const button = !watching ? ''
    : mine >= 0 ? '<button class="btn ghost sm" id="linebtn" data-act="line" data-v="leave">Leave the line</button>'
      : '<button class="btn team sm" id="linebtn" data-act="line" data-v="join">Get in line to play</button>';
  return `<div class="stayon">${stakeLine(V)}<p><b>Winner stays on.</b> ${parts.join(' ')}</p>${button}</div>`;
}

/** A match with a game played and no winner yet: a new length would throw its score away. */
export const matchUnderWay = (/** @type {View} */ V) => !!V.match && !V.match.champ && V.match.games > 0;

/**
 * The host picked another match length, or another number of players, part
 * way through a match: it asks first, rather than quietly wiping the score
 * (state.local.matchAsk holds the length picked, or state.local.playersAsk
 * whether partners was picked, until they answer).
 */
function matchAsk(/** @type {View} */ V) {
  const of = state.local.matchAsk, four = state.local.playersAsk;
  if (!matchUnderWay(V) || (four == null && (of == null || !MATCH_NAMES[of]))) return '';
  const after = four != null ? `Changing to ${four ? 'four players, as partners' : 'two players'} ends it.`
    : of > 1 ? `Changing to best of ${esc(of)} starts a new match.` : 'Changing to single games ends it.';
  return `<div class="ask" role="alert"><p><b>End the current match?</b> It stands at ${matchScore(V, V.match)}. ${after}</p>
    <div class="actions"><button class="btn sm" data-act="matchlen" data-v="end">End it and change</button><button class="btn ghost sm" data-act="matchlen" data-v="keep">Keep playing it</button></div></div>`;
}

/**
 * After a game: each player can ask to play again, and the next game starts
 * once everyone sitting down has (both, or with partners all four). The host
 * can start it at once.
 */
function rematchLine(/** @type {View} */ V) {
  const R = V.rematch;
  if (!R) return '';
  const mine = V.mySpot;
  const others = spotsNow(V).filter((s) => s !== mine);
  const who = (s) => (V.seats[s] ? esc(nameOf(V, V.seats[s])) : seatLabel(V, s));
  const bot = (s) => !!V.players[V.seats[s]]?.bot;
  if (mine && !isHost(V) && others.every(bot)) {
    const bots = others.length > 1 ? 'The practice bots are' : 'The practice bot is';
    return `<button class="btn" data-act="rematch" data-want="1">Play again</button><span class="mute">${bots} always up for another game.</span>`;
  }
  const list = (spots) => {
    const names = spots.map(who);
    return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  };
  if (mine && !isHost(V)) {
    const waiting = others.filter((s) => !R[s] && !bot(s));
    const asking = others.filter((s) => R[s]);
    const all = others.length > 1 ? 'you all' : 'you both';
    return R[mine]
      ? `<button class="btn ghost" data-act="rematch" data-want="0">Not now</button><span class="mute">${signal()}Waiting for ${list(waiting)} to say yes.</span>`
      : `<button class="btn" data-act="rematch" data-want="1">Play again</button><span class="mute">${asking.length ? `${list(asking)} ${asking.length > 1 ? 'want' : 'wants'} a rematch.` : `The next game starts once ${all} say yes.`}</span>`;
  }
  const asking = spotsNow(V).filter((s) => R[s] && V.seats[s] && V.seats[s] !== V.me);
  return asking.length ? `<span>${asking.map((s) => `${who(s)} wants a rematch.`).join(' ')}</span>` : '';
}

// ---------------------------------------------------------------- phases

function lobby(/** @type {View} */ V) {
  // bots: with one in each seat, the host can watch the bot play itself; with partners, a bot can be anyone's partner
  const spots = spotsNow(V);
  const four = spots.length > 2;
  const bots = spots.filter((s) => V.players[V.seats[s]]?.bot).length;
  const spareBot = BOT_IDS.some((b) => !V.players[b]);
  const seat = (s) => {
    const id = V.seats[s];
    const mine = id === V.me;
    const name = seatLabel(V, s);
    let action = '';
    const more = bots === 0 ? 'Add the practice bot' : bots === 1 ? 'Add a second bot' : 'Add another bot';
    const addBot = isHost(V) && spareBot ? `<button class="btn ghost sm" data-act="bot" data-seat="${s}">${more}</button>` : '';
    if (!id) action = `<button class="btn team" data-act="seat" data-seat="${s}">${V.mySeat ? 'Switch to' : 'Play'} ${name}</button>${addBot}`;
    else if (V.players[id].bot) {
      const level = V.players[id].level || 'medium';
      const choose = isHost(V)
        ? `<label class="sel">Level <select id="botLevel${s}" data-id="${esc(id)}">${BOT_LEVELS.map((l) => `<option value="${l}"${l === level ? ' selected' : ''}>${LEVEL_NAMES[l]}</option>`).join('')}</select></label>`
        : `<p class="mute">Level: ${LEVEL_NAMES[level]}.</p>`;
      const all = bots === spots.length ? `${four ? 'Four' : 'Two'} bots: everyone watches them play. ` : '';
      action = `${choose}${V.mySeat ? '' : `<button class="btn team sm" data-act="seat" data-seat="${s}">Play ${name} instead</button>`}
        ${isHost(V) ? `<button class="btn ghost sm" data-act="unbot" data-id="${esc(id)}">Remove the bot</button>` : ''}
        <p class="mute">${all}Practice games don’t count on the scoreboard.</p>`;
    } else if (mine) action = '<button class="btn ghost sm" data-act="watch">Watch instead</button>';
    else if (!V.players[id].online) action = `<button class="btn team sm" data-act="seat" data-seat="${s}">${V.players[id].left ? 'They left: play' : 'They’re offline: play'} ${name}</button>`;
    // with partners: which of the color's two moves first, and who places the opening card
    const role = four ? `<p class="mute role">${SEATS.includes(s) ? 'Places the opening card' : 'Moves first if the color starts'}</p>` : '';
    return `<div class="seat s${colorOf(s)}"><h3><span class="sw"></span>${name}</h3>${role}
      <div class="who">${id ? `<i class="dot${V.players[id].online ? ' on' : ''}"></i> ${markHtml(V.players[id].mark)}<span class="pn">${esc(nameOf(V, id))}</span>${mine ? ' <em>you</em>' : ''}` : '<span class="mute">Empty seat</span>'}</div>
      ${action}</div>`;
  };
  const watching = V.watchers.map((id) => `${markHtml(V.players[id]?.mark)}<span class="pn">${esc(nameOf(V, id))}${id === V.me ? ' (you)' : ''}</span>`).join(', ');
  const ready = spots.every((s) => V.seats[s] && V.players[V.seats[s]].online);
  // in a match the colors swap by themselves, so there's nothing to swap; the host can end it while it's under
  // way, even with one of its players away. With partners, the host can also change who partners whom
  const m = matchFor(V);
  const goesOn = matchGoesOn(V, m);
  const hostControls = `<button class="btn" data-act="start" ${ready ? '' : 'disabled'}>${goesOn ? 'Start the next game' : 'Start game'}</button>
    ${goesOn ? '' : '<button class="btn ghost" data-act="swap">Swap colors</button>'}${four ? '<button class="btn ghost" data-act="partners" title="Red 1 keeps their seat; each press gives them the next partner">Change partners</button>' : ''}${m ? endMatchButton() : ''}
    ${ready ? '' : `<span class="mute">${four ? 'All four seats need' : 'Both seats need'} a player online.</span>`}`;
  const first = four ? 'The first four people play, two to a color' : 'The first two people play';
  return `<div class="lobby-top">
      <div style="flex:1 1 280px"><h2>Waiting room</h2>
        ${isHost(V)
    ? `<p class="mute">${four ? 'The others open this page and enter their names' : 'Your opponent opens this page, enters their name'} and the room code. ${first}; anyone else can watch.</p>
        <p class="mute">Keep this tab open: your browser is running the game. If you need to go, click Leave and the game moves to another player’s browser.</p>`
    : `<p class="mute">You’re in. ${first}; anyone else watches. Waiting for ${esc(nameOf(V, V.host))} to start.</p>`}</div>
      ${inviteBox(V.room, state.local.qr)}
    </div>
    <div class="seats${four ? ' four' : ''}">${spots.map(seat).join('')}</div>
    <div class="watchers"><b>Watching:</b> ${watching || '<span class="mute">nobody</span>'}</div>
    ${lineView(V)}${headToHead(V)}${matchLine(V)}${settingsLine(V)}
    ${isHost(V) ? `<div class="actions">${hostControls}</div>${dailyBox(V)}${moveRoomBox('outrank/', state.local.arm)}` : ''}`;
}

/** For the host, between games: today's daily deal, the same cards for everyone today, against the bot. A two-player game. */
function dailyBox(/** @type {View} */ V) {
  if (matchUnderWay(V) || pairs(V)) return '';
  return `<div class="daily"><button class="btn ghost" data-act="daily">Play today’s daily deal</button>
    <span class="mute">Everyone who plays it today gets the same cards. You play Red against the Hard bot, with no Hint or Undo, then copy your result to compare with friends.</span></div>`;
}

const endMatchButton = () => `<button class="btn ghost" data-act="endmatch">${armed('endmatch') ? 'Sure? End the match' : 'End the match'}</button>`;

function opening(/** @type {View} */ V) {
  const mine = V.mySeat;
  const first = V.opening.round === 0;
  const cols = V.opening.cols;
  const spots = mine ? cols.map((c) => cellAt(HOME[mine], c)) : [];
  if (!mine) {
    const each = pairs(V) ? 'Red 1 and Black 1 each place' : 'Each player places';
    return `${takeOverBar(V)}<h2>Opening cards</h2><p class="mute">${each} a card face down in their home row. The lower card goes first.</p>
      ${turnClock(V)}${nudgeLine(V)}${drawLine(V)}${lastMove(V)}${boardView(V)}${gameOptions(V)}`;
  }
  if (!opener(V)) {
    // with partners, the second partner waits while the first places the color's opening card
    const partner = V.seats[mine];
    const down = V.opening.down[mine] != null;
    const text = `${down ? '' : signal()}${partner ? esc(nameOf(V, partner)) : 'Your partner'} ${down ? 'has placed' : 'places'} ${SN[mine]}’s opening card. If ${SN[mine]}’s is the lower card, you make the first move, from your own hand: nobody else sees it, your partner included.`;
    return `<h2>Opening cards</h2><p class="mute">${text}</p>${stakeLine(V)}${turnClock(V)}${nudgeLine(V)}${drawLine(V)}${opponentNote(V)}${first ? '' : lastMove(V)}
      ${boardView(V)}
      <div class="handbar">${handView(V, false)}</div>
      ${gameOptions(V)}`;
  }
  const placed = V.opening.mine;
  const other = V.opening.down[OTHER[mine]];
  const text = placed
    ? `${other != null ? '' : signal()}You placed the ${short(placed)} face down.${other != null ? '' : ` Waiting for ${SN[OTHER[mine]]}.`}`
    : first
      ? 'Pick a card to place face down in the middle of your home row. The lower card goes first, and the higher one holds its space.'
      : 'It’s a tie! Pick another card, then click the glowing space on either side of your first card where you want it. The lower card goes first.';
  const selected = state.local.selected;
  const again = !placed && state.local.pending && selected ? ` Tap the space again to place the ${short(selected)} there.` : '';
  return `<h2>${placed ? 'Card placed' : first ? 'Choose your opening card' : 'Tie: choose again'}</h2>
    <p class="mute">${text}${again}</p>${stakeLine(V)}${turnClock(V)}${nudgeLine(V)}${drawLine(V)}${opponentNote(V)}${placed ? '' : hintLine(V)}${first ? '' : lastMove(V)}
    ${boardView(V, { openSpots: placed ? [] : spots })}
    <div class="handbar">${handView(V, !placed)}
      ${placed || cols.length !== 1 ? '' : `<button id="placecard" class="btn team steady s${mine}" data-act="open" data-col="${esc(cols[0])}" ${selected ? '' : 'disabled'}>${steady(`Place ${selected ? 'the ' + short(selected) : 'a card'} face down`, 'Place the 10♦ face down')}</button>`}
      ${placed ? '' : hintButton(V)}</div>
    ${gameOptions(V)}`;
}

// ---------------------------------------------------------------- hints and keys

/** Which move a hint was for: a hint goes once anything moves on. */
export const hintKey = (/** @type {View} */ V) =>
  `${V.phase}:${V.turnAt}:${V.opening ? `${V.opening.round}:${V.opening.mine || ''}` : ''}:${V.log.length ? V.log[V.log.length - 1].n : 0}`;

/**
 * In a practice game, the move the bot would make in your seat, worked out
 * from your own view (so it knows no more than you do): { key, card, cell,
 * discard }, with cell null for a discard. Null when there's nothing to hint.
 * @param {View} V
 */
export function hintFor(V, random = Math.random) {
  if (!V || !V.practice || !V.mySeat || V.daily) return null; // the daily deal is played without help
  const c = botChoice(V, random, 'hard');
  if (!c) return null;
  const cell = c.type === 'play' ? c.cell : c.type === 'open' ? cellAt(HOME[V.mySeat], c.col) : null;
  // why, in the same words as the replay's better moves (see whyMove in rules.js)
  const why = c.type === 'open' ? OPENING_WHY : whyMove(V, c.card, c.type === 'play' ? c.cell : null);
  return { key: hintKey(V), card: c.card, cell, discard: c.type === 'discard', why };
}

const OPENING_WHY = 'a middling card, low enough to have a chance of going first and high enough to hold its space';

/** The Hint button, in a practice game when it's your move (not in the daily deal). */
const hintButton = (/** @type {View} */ V) => (V.practice && V.mySeat && !V.daily ? '<button class="btn ghost" data-act="hint" title="What the bot would do in your seat">Hint</button>' : '');

/** Against the practice bot: Undo takes back your latest move, and the bot's reply with it. */
const undoButton = (/** @type {View} */ V) =>
  (V.mayUndo ? '<button class="btn ghost" id="undo" data-act="undo" title="Take back your last move, and the bot’s reply">Undo</button>' : '');

/**
 * Plan your next move: during someone else's turn, the move you've planned
 * (and where, counted as the board's own labels count for you) and a way to
 * drop it. On your turn, a short note if your plan couldn't be made: what the
 * moves since changed. A plan waiting on your turn is one held back by a draw
 * offered to you (see runPlan in rules.js): it's made once you answer.
 */
function planLine(/** @type {View} */ V) {
  if (!V.mySeat || V.phase !== 'play') return '';
  const drop = '<button class="btn ghost sm" data-act="plan" data-v="off">Drop the plan</button>';
  const p = V.plan;
  if (myTurn(V)) {
    if (p) {
      return `<p class="planline"><span><b>Planned:</b> the ${short(p.card)} on ${placeOf(V, p.cell)}. It waits for your answer to the draw offer: play on and it’s played, if it still can be.</span>
        ${drop}</p>`;
    }
    const g = V.planGone;
    if (!g) return '';
    const top = V.board[g.cell];
    // a plan still open to the card was dropped because your own color took the space first: your partner's card
    const open = legalCells(V.board, V.mySeat, rankOf(g.card), V.settings.rules).includes(g.cell);
    const own = !!top && top.seat === V.mySeat;
    const whose = own ? (pairs(V) ? 'your partner’s' : 'your') : `${SN[top?.seat] || ''}’s`;
    const why = top && (!beats(rankOf(g.card), rankOf(top.card), V.settings.rules) || (own && open))
      ? `${whose} ${short(top.card)} is on that space now`
      : 'that space doesn’t link back to your home row any more';
    return `<p class="planline gone" role="status">Your planned ${short(g.card)} wasn’t played: ${why}. Choose again.</p>`;
  }
  if (!p) return '';
  return `<p class="planline"><span><b>Planned:</b> the ${short(p.card)} on ${placeOf(V, p.cell)}, played the moment your turn starts if it still can be.</span>
    ${drop}</p>`;
}

/** What the hint says, once asked for. */
function hintLine(/** @type {View} */ V) {
  const h = state.local.hint;
  if (!h || h.key !== hintKey(V)) return '';
  const why = h.why ? esc(h.why) : '';
  const what = h.discard
    ? `discard the ${short(h.card)}${why ? `: ${why}` : ''}`
    : V.phase === 'opening'
      ? `place the ${short(h.card)} on the starred space${why ? `: ${why}` : ''}`
      : `play the ${short(h.card)} on the starred space.${why ? ` It ${why}` : ''}`;
  return `<p class="hintline"><b>Hint:</b> ${what}.</p>`;
}

/**
 * The spaces the selected card can go to right now, for the arrow keys: on
 * your turn, or while you choose an opening card. Empty otherwise.
 * @param {View} V @returns {number[]}
 */
export function keyTargets(V) {
  const sel = state.local.selected;
  if (!V || !V.mySeat || !sel || !(V.hand || []).includes(sel)) return [];
  if (V.phase === 'play') return myTurn(V) ? legalCells(V.board, V.mySeat, rankOf(sel), V.settings.rules) : [];
  if (V.phase === 'opening' && V.opening && !V.opening.mine && opener(V)) return V.opening.cols.map((c) => cellAt(HOME[V.mySeat], c));
  return [];
}

/**
 * During someone else's turn, the spaces the selected card could be planned
 * on, for the arrow keys (Enter plans it there). Empty otherwise.
 * @param {View} V @returns {number[]}
 */
export function planTargets(V) {
  const sel = state.local.selected;
  if (!V || !V.mySeat || V.phase !== 'play' || myTurn(V) || !sel || !(V.hand || []).includes(sel)) return [];
  return legalCells(V.board, V.mySeat, rankOf(sel), V.settings.rules);
}

/** Whether you choose an opening card now: you place your color's (with partners, the first partner does), and haven't yet. */
const choosingOpening = (/** @type {View} */ V) => V.phase === 'opening' && !!V.opening && !V.opening.mine && opener(V);

/** Whether the keys play now: on your turn, or while you choose an opening card. */
export const keysLive = (/** @type {View | null} */ V) => !!V && !!V.mySeat && (myTurn(V) || choosingOpening(V));

/** Whether 1, 2 and 3 pick a card now: whenever your hand can be picked from, so you can plan while others move. */
export const pickLive = (/** @type {View | null} */ V) =>
  !!V && !!V.mySeat && !!V.hand?.length && (V.phase === 'play' || choosingOpening(V));

/** Where a space is on this screen, as [row, column] from the top left (the board is turned for Black). */
export const screenPlace = (/** @type {View} */ V, cell) => {
  const n = V.mySeat === 'B' ? SIZE * SIZE - 1 - cell : cell;
  return [Math.floor(n / SIZE), n % SIZE];
};

/** For a seated player: a line when another seat's player (with partners, any of the other three) is offline, has left, or the seat is empty. */
function opponentNote(/** @type {View} */ V) {
  const st = V.mySpot ? spotsNow(V).filter((s) => s !== V.mySpot).map((s) => seatState(V, s)).find((x) => x && !x.bot) : null;
  if (!st) return '';
  const next = isHost(V)
    ? 'Wait for them, let someone watching take over, or end the game below.'
    : 'Waiting for them to come back, or for someone watching to take over.';
  return `<p class="bad">${st.what}. ${next}</p>`;
}

/**
 * Below the board during a game: each player can offer a draw or resign (a
 * second click confirms), and the host can end a game that can't go on (say,
 * a player left for good) and go back to the waiting room.
 */
function gameOptions(/** @type {View} */ V) {
  const buttons = [];
  if (V.mySeat) {
    // with partners, either partner speaks for both
    const ask = pairs(V) ? 'Ask the other side to end the game as a draw, for you and your partner' : 'Ask the other player to end the game as a draw';
    const give = pairs(V) ? 'Give up this game for you and your partner: the other side wins' : 'Give up this game: the other player wins';
    if (V.mayOffer) buttons.push(`<button class="btn ghost sm" data-act="draw" data-v="offer" title="${ask}">Offer a draw</button>`);
    buttons.push(`<button class="btn ghost sm" data-act="resign" title="${give}">${armed('resign') ? 'Sure? Resign' : 'Resign'}</button>`);
  }
  if (isHost(V)) buttons.push(`<button class="btn ghost sm" data-act="endgame" title="Stop this game without a result">${armed('endgame') ? 'Sure? End this game' : 'End game'}</button>`);
  return buttons.length ? `<div class="actions endgame">${buttons.join('')}</div>` : '';
}

/**
 * A draw on offer: the player it's offered to accepts it or plays on; whoever
 * offered it waits; everyone else is told. A turned-down offer says so until
 * the next move.
 */
function drawLine(/** @type {View} */ V) {
  const o = V.drawOffer;
  if (!o) return '';
  // with partners: who offered it, for their side, and either of the other side answers
  const four = pairs(V);
  const offerer = four && o.by ? (o.by === V.me ? 'You' : esc(nameOf(V, o.by))) : esc(whoPlays(V, o.seat));
  const by = four ? `${offerer} (${SN[o.seat]})` : offerer;
  const to = esc(sideNames(V, OTHER[o.seat]));
  if (o.declined) return `<p class="drawline mute">${to} said no to a draw.</p>`;
  if (V.mySeat === OTHER[o.seat]) {
    const either = four ? ' Either of you can answer.' : '';
    return `<div class="drawask" role="group" aria-label="Draw offer"><p><b>${by} ${four ? 'offers a draw, for their side' : 'offers a draw'}.</b> Accept it and the game ends level; play on and it’s turned down.${either}</p>
      <div class="actions"><button class="btn" data-act="draw" data-v="yes">Accept the draw</button><button class="btn ghost" data-act="draw" data-v="no">Play on</button></div></div>`;
  }
  if (V.mySeat === o.seat) {
    const you = !four || !o.by || o.by === V.me ? 'You offered a draw' : `Your partner ${esc(nameOf(V, o.by))} offered a draw, for you both`;
    return `<p class="drawline mute">${signal()}${you}. Waiting for ${to} to answer.</p>`;
  }
  return `<p class="drawline mute">${by} offered a draw.</p>`;
}

/**
 * With no clock (turn timer or time bank), a player keeping the game waiting can be nudged: a
 * button for everyone else once they've had a while to move (the host says
 * when), and who sent the latest nudge. The nudged player sees a message.
 */
function nudgeLine(/** @type {View} */ V) {
  const to = V.nudgeTo;
  const target = to && V.seats[to];
  if (!target) return '';
  const from = V.nudgeBy === V.me ? 'You' : esc(nameOf(V, V.nudgeBy));
  if (target === V.me) return V.nudges ? `<p class="nudged" role="status">${from} sent a nudge: everyone is waiting for your move.</p>` : '';
  const ready = V.nudgeIn != null && waitLeft(V.nudgeIn) === 0;
  const sent = V.nudges ? `<span class="mute">${from} sent a nudge.</span>` : '';
  if (!ready && !sent) return '';
  return `<div class="actions nudgebar">${ready ? `<button class="btn ghost sm" id="nudge" data-act="nudge">Nudge ${esc(nameOf(V, target))}</button>` : ''}${sent}</div>`;
}

/** Whether the order of turns shows now: with partners, during play. */
const orderShown = (/** @type {View} */ V) => pairs(V) && V.phase === 'play' && !!V.order && !!V.turnAt;

/**
 * With partners, the order of turns from the player on turn: who plays now,
 * who's next, and the rest, so it's plain whose move it is and whose comes
 * after. Each says how many cards they hold, and with a time bank how much
 * time they have left (main.js keeps the one on the clock counting down), so
 * the banks don't need a row of their own above the board. Someone out of
 * cards is skipped, and says so.
 */
function turnOrder(/** @type {View} */ V) {
  if (!orderShown(V)) return '';
  const i = V.order.indexOf(V.turnAt);
  const ring = V.order.slice(i).concat(V.order.slice(0, i));
  const elapsed = Date.now() - state.viewAt;
  const items = ring.map((s) => {
    const out = V.holds?.[s] === 0 && !V.counts[colorOf(s)].deck;
    const now = s === V.turnAt, next = !now && s === V.upNext;
    const tag = now ? 'to play' : next ? 'next' : out ? 'out of cards' : '';
    const k = V.holds?.[s];
    const b = V.banks?.[s] ? bankShown(V.banks, s, elapsed) : null;
    // the comma is for screen readers, and only when a time or a tag follows
    const comma = b || tag ? ',' : '';
    const held = Number.isFinite(k) ? `<small class="held" title="${k} card${k === 1 ? '' : 's'} in hand"><span class="or-sr">holding </span>${esc(k)}<span class="or-sr"> card${k === 1 ? '' : 's'}${comma}</span></small>` : '';
    // once a bank is empty, the time is what's left for the move: the words for that are for screen readers, the red is for the eye
    const time = b ? `<span class="otime${b.grace ? ' grace' : ''}${b.urgent ? ' urgent' : ''}" data-bank="${s}" title="Time bank"><b>${b.text}</b><i class="or-sr">${b.grace ? ' to move' : ''}</i></span>` : '';
    return `<li class="s${colorOf(s)}${now ? ' now' : ''}${next ? ' next' : ''}${out ? ' out' : ''}" title="${placeLabel(V, s)}"><span class="sw"></span><span class="pn">${esc(whoPlays(V, s))}</span>${held}${time}${tag ? `<em>${tag}</em>` : ''}</li>`;
  });
  return `<ol class="order" aria-label="Order of turns, from the player on turn">${items.join('<li class="arrow" aria-hidden="true">›</li>')}</ol>`;
}

function play(/** @type {View} */ V) {
  if (state.local.catchup != null && replayable(V)) return catchupView(V);
  const mine = V.mySeat;
  const yours = myTurn(V);
  const four = pairs(V);
  const at = V.turnAt; // the place on turn: with partners, which of its color's two
  const onTurn = at ? V.seats[at] : null;
  const sel = state.local.selected;
  const discarding = yours && !!sel && !!state.local.pending?.discard; // confirm moves: Discard pressed once
  const reach = mine && sel ? legalCells(V.board, mine, rankOf(sel), V.settings.rules) : [];
  const targets = yours ? reach : [];
  let title, hint;
  if (!mine) {
    title = `${SN[V.turn]} to play`;
    hint = onTurn ? `${esc(nameOf(V, onTurn))}${four ? ` (${placeLabel(V, at)})` : ''} is choosing a card.` : `${placeLabel(V, at)}’s seat is empty.`;
  } else if (yours) {
    title = 'Your turn';
    hint = !sel
      ? 'Pick a card from your hand to see where it can go.'
      : discarding
        ? `Press Discard again to throw the ${short(sel)} away, or pick another card.`
      : state.local.pending
        ? `Tap the space again to play the ${short(sel)} there, or tap another glowing space.`
      : targets.length
        ? `The ${short(sel)} can go on any glowing space. Or discard it.`
        : `The ${short(sel)} has nowhere to go. Pick another card, or discard it.`;
  } else {
    title = onTurn ? `${esc(nameOf(V, onTurn))}’s turn` : `${placeLabel(V, at)}’s turn`;
    // with partners, the player on turn by name (your partner, or which of the other side), else the color
    const whom = !four ? SN[V.turn] : at && colorOf(at) === mine ? `your partner ${onTurn ? esc(nameOf(V, onTurn)) : ''}`.trim() : onTurn ? esc(nameOf(V, onTurn)) : placeLabel(V, at);
    if (!V.hand?.length) hint = `${signal()}You’re out of cards, so your turns are skipped. Waiting for ${whom} to play.`;
    // while waiting, a card picked can be planned on a space, to be played the moment your turn starts
    else if (!sel) hint = `${signal()}Waiting for ${whom} to play. Pick a card to see where it could go, and plan your next move.`;
    else hint = `${signal()}Waiting for ${whom}. ${reach.length ? `Tap an outlined space to plan the ${short(sel)} there: it’s played the moment your turn starts, if the space is still open to it.` : `The ${short(sel)} has nowhere to go right now.`}`;
  }
  const away = opponentNote(V);
  const watchBar = !mine ? takeOverBar(V) : '';
  const turnNow = yours && state.local.turnFresh;
  const discard = discarding ? `Press again to discard the ${short(sel)}` : `Discard ${sel ? 'the ' + short(sel) : 'a card'}`;
  const longest = confirmOn() ? 'Press again to discard the 10♦' : 'Discard the 10♦';
  return `${watchBar}<h2${turnNow ? ` class="yourturn"${state.local.turnFresh.style}` : ''}>${title}</h2><p class="mute">${hint}</p>${turnOrder(V)}${turnClock(V, orderShown(V))}${nudgeLine(V)}${drawLine(V)}${away}${planLine(V)}${yours ? hintLine(V) : ''}${lastMove(V)}
    ${boardView(V, { targets, plans: yours ? [] : reach, planned: V.plan })}
    ${mine ? `<div class="handbar">${handView(V, true, true)}
      ${yours ? `<button class="btn ghost steady${discarding ? ' pending' : ''}" data-act="discard" ${sel ? '' : 'disabled'}>${steady(discard, longest)}</button>${hintButton(V)}` : ''}${undoButton(V)}</div>` : ''}
    ${gameOptions(V)}`;
}

/**
 * A button's words, kept as wide as its longest wording (`longest`, said by
 * nobody: it's hidden), so the button doesn't grow as a card is picked and
 * push the Hint button beside it onto a row of its own.
 */
const steady = (words, longest) => `<span>${words}</span><span class="sizer" aria-hidden="true">${longest}</span>`;

/**
 * Looking back during a game: the moves so far, one at a time, as this
 * player saw them (the other player's discards face down, and no ratings,
 * which only come once the game is over). The game carries on meanwhile.
 */
function catchupView(/** @type {View} */ V) {
  const r = replayView(V);
  const turn = myTurn(V) ? '<b>It’s your turn:</b> go back to the game to play.' : `It’s ${esc(whoPlays(V, V.turnAt))}’s turn.`;
  noteHand(V); // the hand isn't drawn meanwhile: cards drawn now aren't new by the time the player is back
  // the step buttons go above anything that changes as the game goes on, or from one move to the next, so they stay put
  return `<h2>The game so far</h2><p class="mute">Step through the moves made so far; the game carries on meanwhile.</p>
    ${r.bar}<p class="mute">${turn}</p>${turnClock(V)}${nudgeLine(V)}${drawLine(V)}${r.text}${r.board}`;
}

/**
 * The turn clock, while one is set: main.js updates the [data-countdown] time
 * every quarter second, from when the latest view said it would run out.
 * `inOrder`: the order of turns above it already shows each time bank.
 */
function turnClock(/** @type {View} */ V, inOrder = false) {
  if (V.banks) return bankClock(V, inOrder);
  if (V.turnIn == null || state.turnAt == null) return '';
  const secs = Math.max(0, Math.ceil((state.turnAt - Date.now()) / 1000));
  if (V.phase === 'opening' && V.opening) {
    // both players choose at once (with partners, each color's first partner): the clock is on whoever hasn't
    // put a card down
    const waiting = SEATS.filter((s) => V.opening.down[s] == null);
    if (!waiting.length) return '';
    const mine = !!V.mySpot && waiting.includes(V.mySpot);
    const who = mine ? 'Place a card within' : `${waiting.map((s) => esc(whoPlays(V, s))).join(' and ')} must place a card within`;
    return `<p class="clock${secs <= 10 ? ' urgent' : ''}" data-countdown role="timer">${who} <b>${clockText(secs)}</b>
      ${mine ? '<small>When time runs out, your middle card is placed for you.</small>' : ''}</p>`;
  }
  if (!V.turnAt) return '';
  const mine = myTurn(V);
  const who = mine ? 'Your turn ends in' : `${esc(whoPlays(V, V.turnAt))}’s turn ends in`;
  return `<p class="clock${secs <= 10 ? ' urgent' : ''}" data-countdown role="timer">${who} <b>${clockText(secs)}</b>
    ${mine ? '<small>When time runs out, your lowest card is discarded.</small>' : ''}</p>`;
}

/**
 * What a time bank shows `elapsed` ms after the view arrived: the time left
 * in it (m:ss), counting down while that seat is on the clock; once it's
 * empty, the grace left for the move (`grace`). `urgent` in the last ten
 * seconds before a discard. main.js calls this every quarter second.
 * @param {NonNullable<View['banks']>} B @param {import('./types.d.ts').Spot} s @param {number} elapsed
 */
export function bankShown(B, s, elapsed) {
  const b = B[s] || { ms: 0, due: null };
  const running = b.due != null;
  const left = running ? Math.max(0, b.ms - elapsed) : b.ms;
  const due = running ? Math.max(0, b.due - elapsed) : null;
  const grace = running && left === 0;
  const secs = Math.ceil((grace ? due : left) / 1000);
  return { text: clockText(secs), running, grace, urgent: running && due <= 10000, due };
}

/**
 * The time banks during a game: each player's thinking time left for the
 * whole game (with partners, each of the four has their own), the one on the
 * clock counting down (main.js keeps the [data-bank] times going). Once a
 * bank is empty, the grace for each move. Yours comes first. With partners
 * during play, the times are in the order of turns instead (see turnOrder),
 * which leaves only the note for the player on the clock.
 */
function bankClock(/** @type {View} */ V, inOrder = false) {
  const B = V.banks;
  const mineRuns = !!V.mySpot && B[V.mySpot]?.due != null;
  const note = mineRuns ? `<small>Your time bank runs only while it’s your move. Once it’s empty, you have ${GRACE_SECS} seconds a move, then your lowest card is discarded.</small>` : '';
  if (inOrder) return note ? `<p class="clock banks">${note}</p>` : '';
  const elapsed = Date.now() - state.viewAt;
  const all = SPOTS.filter((s) => B[s]);
  const order = V.mySpot && all.includes(V.mySpot) ? [V.mySpot, ...all.filter((s) => s !== V.mySpot)] : all;
  const items = order.map((s) => {
    const b = bankShown(B, s, elapsed);
    return `<span class="bank s${colorOf(s)}${b.running ? ' run' : ''}${b.grace ? ' grace' : ''}${b.urgent ? ' urgent' : ''}" data-bank="${s}"><span class="sw"></span>${esc(whoPlays(V, s))} <b>${b.text}</b><i>${b.grace ? ' to move' : ''}</i></span>`;
  });
  return `<p class="clock banks" role="timer" aria-label="Time banks">${items.join('')}${note}</p>`;
}

/** Someone watching can step in for a player who left, once they've been gone TAKEOVER_AFTER (or at once if they left on purpose). */
function takeOverBar(/** @type {View} */ V) {
  const open = spotsNow(V).filter((s) => seatState(V, s));
  if (!open.length) return `<p class="mute">You’re watching.${V.phase === 'play' && replayable(V) ? ' <button class="btn ghost sm" id="catchupw" data-act="catchup">Catch up on the moves so far</button>' : ''}</p>${lineView(V)}`;
  return `<div class="watchers">${open.map((s) => {
    const st = seatState(V, s);
    return `<div class="offer"><span>${seatText(st)}</span>
      ${st.open ? `<button class="btn team sm s${colorOf(s)}" data-act="seat" data-seat="${s}">Take over ${placeLabel(V, s)}</button>` : ''}</div>`;
  }).join('')}</div>${lineView(V)}`;
}

function over(/** @type {View} */ V) {
  const w = V.winner;
  const mine = myColor(V); // the color you played, even if seats changed since
  // with partners, the winning pair by name: "Ana and Bo win!"
  const title = w === 'draw' ? 'It’s a draw' : mine === w ? 'You win!' : pairsPlayed(V) ? `${esc(sideNames(V, w))} win!` : `${esc(whoPlays(V, w))} wins!`;
  const lost = mine && w !== 'draw' && mine !== w;
  const m = matchFor(V);
  const midMatch = !!m && !m.champ; // the next game carries the match on, in swapped colors
  // a match just won, its players still sitting down: the next game starts a new match, the colors still swapping
  const nextMatch = !!m?.champ && spotsNow(V).every((s) => inMatch(m, V.seats[s]));
  const hostControls = midMatch
    ? `<button class="btn" data-act="again">Next game</button>
    <button class="btn ghost" data-act="reset">Back to the waiting room</button>
    ${endMatchButton()}`
    : nextMatch
      ? `<button class="btn" data-act="again">Start a new match</button>
    <button class="btn ghost" data-act="reset">Back to the waiting room</button>`
      : `<button class="btn" data-act="again">Play again</button>
    <button class="btn ghost" data-act="swapagain">Swap colors and play again</button>
    <button class="btn ghost" data-act="reset">Back to the waiting room</button>`;
  const rematch = rematchLine(V);
  const replay = replayView(V);
  const daily = V.daily ? `<p class="dailytag">${dailyLine(V.daily)}</p>` : '';
  return `<div class="banner ${w === 'draw' ? '' : 's' + esc(w)}">${mine && mine === w ? confetti() : ''}<h2>${title}</h2>${lost ? '<p class="lost">You lost.</p>' : ''}<p>${esc(V.reason)}</p>
      ${V.underdog ? '<span class="underdog">Underdog finish: won on a 2 or a 3!</span>' : ''}${runEnded(V)}${newRecord(V)}${m?.champ ? matchLine(V) : ''}${daily}</div>
    ${midMatch ? matchLine(V) : ''}${headToHead(V)}${lineView(V)}
    ${replay ? `${replay.bar}${replay.turns}${replay.text}${replay.board}${replay.chart}` : `${lastMove(V)}${boardView(V)}`}
    ${tallyView(V)}
    ${shareBox(V)}
    ${nextSeats(V)}
    ${rematch && (V.mySeat && !isHost(V)) ? `<div class="actions">${rematch}</div>` : `<div class="actions">${isHost(V) ? hostControls : `<p class="mute">${esc(nameOf(V, V.host))} can start another game.</p>`}${rematch}</div>`}
    ${isHost(V) && !midMatch ? dailyBox(V) : ''}${isHost(V) ? moveRoomBox('outrank/', state.local.arm) : ''}`;
}

// ---------------------------------------------------------------- replay

/** Whether the view holds the whole game, from its opening cards (games saved before it was kept don't). */
const replayable = (/** @type {View} */ V) =>
  Array.isArray(V.history) && V.history.length > 1 && V.history[0].n === 1 && V.history[0].kind === 'open' && Array.isArray(V.history[0].cells);

/**
 * The move the replay shows: 1 is the opening cards, the last is the end of
 * the game. After a game, the replay's step; during one, the step someone
 * looking back has reached (see catchupView).
 */
export const replayStep = (/** @type {View} */ V) => {
  const n = V.history?.length || 0;
  const k = V.phase === 'over' ? state.local.replay : state.local.catchup;
  return k == null ? n : Math.max(1, Math.min(n, Math.floor(k) || 1));
};

/** How each grade looks: a mark like chess analysis uses, and its name. Colors are in styles.css. */
export const GRADE_LOOK = {
  best: ['★', 'Best'], excellent: ['!', 'Excellent'], good: ['✓', 'Good'], inaccuracy: ['?!', 'Inaccuracy'], mistake: ['?', 'Mistake'], blunder: ['??', 'Blunder'],
};
const gradeTag = (g) => (GRADE_LOOK[g] ? ` <span class="grade g-${g}"><b aria-hidden="true">${GRADE_LOOK[g][0]}</b> ${GRADE_LOOK[g][1]}</span>` : '');

/** What would have been better than a move, for the player who made it: the card, and where (or a discard), and why. */
function betterLine(/** @type {View} */ V, b) {
  const why = b.why ? esc(b.why) : '';
  const what = b.cell == null
    ? `discard the ${short(b.card)}${why ? `: ${why}` : ''}.`
    : `the ${short(b.card)} on ${placeOf(V, b.cell)}, marked on the board.${why ? ` It ${why}.` : ''}`;
  return `<p class="betterline"><b>Better:</b> ${what}</p>`;
}

/**
 * Stepping through a game: the board as it was after each move, the move in
 * words, and first, previous, next and last. After a game, each move's grade,
 * what would have been better (only for the player who made it), and Play,
 * which steps through by itself. During a game, looking back through the
 * moves so far, with no grades, and a way back to the game. It shows only
 * what the view does (the other player's discards stay face down, with no
 * grade). Null without the whole game to show. The page puts the step
 * buttons (`bar`) above the move's words and the board, so they stay put,
 * and in view on a phone, as the words change length from move to move.
 */
function replayView(/** @type {View} */ V) {
  if (!replayable(V)) return null;
  const L = state.local;
  const ended = V.phase === 'over';
  const n = V.history.length;
  const k = replayStep(V);
  const m = V.history[k - 1];
  const at = k === n ? V : { ...V, board: boardAfterMoves(V.history, k), last: m };
  // a step animates its move, as in play; until the first step, the last move animates only as the result arrives
  const stepped = fresh(L, 'replay', `${ended ? 'over' : 'back'}:${k}`, { ms: 1400 });
  const moved = (ended ? L.replay : L.catchup) == null ? L.moveFresh : stepped;
  const sp = score(at.board, V.settings.rules);
  const better = ended && m.better ? m.better : null;
  // aria-disabled rather than disabled, so the keyboard stays on the button at either end
  const btn = (v, label, text, off) => `<button class="btn ghost sm" type="button" data-act="replay" data-v="${v}" aria-label="${label}"${off ? ' aria-disabled="true"' : ''}>${text}</button>`;
  const auto = ended ? `<button class="btn sm" id="replayplay" type="button" data-act="autoplay" aria-pressed="${!!L.autoplay}" title="Step through the game by itself">${L.autoplay ? 'Pause' : 'Play'}</button>` : '';
  const toGame = ended ? '' : '<button class="btn sm" id="catchupoff" type="button" data-act="catchup" data-v="off">Back to the game</button>';
  // after a game: the turning points to jump to, and who was ahead after every move
  const leads = ended ? leadsOf(V) : null;
  return {
    turns: leads ? turnsView(V, leads) : '',
    chart: leads ? leadChart(V, leads, k) : '',
    text: `<div class="replaytexts"><p class="lastmove replaytext mute"><b>Move ${k} of ${n}:</b> ${esc(moveText(V, m))}${gradeTag(m.grade)} <small>Red ${esc(sp.R)} · Black ${esc(sp.B)} spaces.</small></p>${better ? betterLine(V, better) : ''}</div>`,
    board: boardView(at, { moved, better: better ? better.cell : null }),
    bar: `<div class="replay" role="group" aria-label="${ended ? 'Replay the game' : 'Look back through the game'}">
      ${btn('first', 'First move', '⏮', k === 1)}${btn('prev', 'Previous move', '◀', k === 1)}${auto}${btn('next', 'Next move', '▶', k === n)}${btn('last', 'Last move', '⏭', k === n)}
      <span class="mute">${ended ? 'Step through the game (or use the ← and → keys).' : 'Use the ← and → keys too.'}</span>${toGame}</div>`,
  };
}

/**
 * Who was ahead after each move of a game: Red's spaces less Black's, counted
 * as the rules in play count them. One number for each move in the history.
 * @param {View} V @returns {number[]}
 */
export function leadsOf(V) {
  const h = V.history || [];
  const out = [];
  for (let k = 1; k <= h.length; k++) {
    const n = score(boardAfterMoves(h, k), V.settings.rules);
    out.push(n.R - n.B);
  }
  return out;
}

const WEAK = ['inaccuracy', 'mistake', 'blunder']; // the grades that make a move one of your weakest

/**
 * The game's turning points, from what this player's view shows: `weak`, up
 * to three of their own weakest moves, worst first (Inaccuracies or worse;
 * empty if they had none, null for someone who didn't play), and `swing`, the
 * move that changed the lead the most ({ n, seat it favoured, by how many
 * spaces }), or null in a game where nothing changed it.
 * @param {View} V @param {number[]} leads
 */
export function turningPoints(V, leads) {
  const h = V.history || [];
  const mine = V.final ? myPlace(V) : null; // with partners, your own moves, not your partner's
  const weak = mine
    ? h.filter((m) => m.seat && moveSpot(m) === mine && WEAK.includes(m.grade)).sort((a, b) => GRADES.indexOf(b.grade) - GRADES.indexOf(a.grade) || a.n - b.n).slice(0, 3)
    : null;
  let swing = null;
  for (let k = 1; k < leads.length; k++) {
    const d = leads[k] - leads[k - 1];
    if (d && (!swing || Math.abs(d) > swing.by)) swing = { n: h[k].n, seat: d > 0 ? 'R' : 'B', by: Math.abs(d) };
  }
  return { weak, swing };
}

/**
 * Buttons that jump the replay straight to the moves that mattered: your
 * weakest moves, by grade, and the biggest swing of the game.
 * @param {View} V @param {number[]} leads
 */
function turnsView(V, leads) {
  const { weak, swing } = turningPoints(V, leads);
  const parts = [];
  if (weak?.length) {
    parts.push(`<span class="mute">Your weakest moves:</span>${weak.map((m) => `<button class="btn ghost sm" type="button" data-act="jump" data-v="${esc(m.n)}" aria-label="Move ${esc(m.n)}, ${GRADE_LOOK[m.grade][1]}"><b class="gm g-${m.grade}" aria-hidden="true">${GRADE_LOOK[m.grade][0]}</b> Move ${esc(m.n)}</button>`).join('')}`);
  } else if (weak) parts.push('<span class="mute">None of your moves was below Good.</span>');
  if (swing) {
    parts.push(`<button class="btn ghost sm" type="button" data-act="swing" data-v="${esc(swing.n)}" title="The move that changed the lead the most: ${SN[swing.seat]} gained ${esc(swing.by)}">Biggest swing: move ${esc(swing.n)}</button>`);
  }
  return parts.length ? `<div class="turns" role="group" aria-label="Turning points">${parts.join('')}</div>` : '';
}

// The lead chart's size, in the units of its viewBox, and the room left at each end of the line
const LEAD_W = 300, LEAD_H = 64, LEAD_PAD = 5;

/**
 * The move nearest a tap on the lead chart of a game of `n` moves, from how
 * far across the chart it landed (`frac`, 0 at its left edge, 1 at its
 * right): 1 to n. On a phone each move's strip is only a few pixels wide, so
 * the tap goes by where it landed rather than which strip it hit.
 */
export function leadAt(n, frac) {
  if (!(n > 1) || !Number.isFinite(frac)) return 1;
  const i = Math.round(((frac * LEAD_W - LEAD_PAD) * (n - 1)) / (LEAD_W - 2 * LEAD_PAD));
  return Math.max(1, Math.min(n, i + 1));
}

/**
 * A small chart of who was ahead after every move, under the replay: the
 * line rises while Red leads and falls while Black does (turned over for
 * someone who played Black, so their lead is up), with a marker on the move
 * the replay shows. Tapping it jumps to the move nearest the tap (main.js
 * works that out with leadAt). SVG, scaled to the width of the board; each
 * move has a strip the full height of the chart, which on a wider screen
 * lights up under the pointer and says which move it is.
 * @param {View} V @param {number[]} leads @param {number} k the move shown
 */
function leadChart(V, leads, k) {
  const n = leads.length;
  if (n < 2) return '';
  const up = V.final && myColor(V) === 'B' ? 'B' : 'R'; // whose lead goes up
  const sign = up === 'R' ? 1 : -1;
  const W = LEAD_W, H = LEAD_H, PAD = LEAD_PAD;
  const most = Math.max(2, ...leads.map((d) => Math.abs(d)));
  const x = (i) => PAD + (i * (W - 2 * PAD)) / (n - 1);
  const y = (d) => H / 2 - ((sign * d) / most) * (H / 2 - PAD);
  const f = (v) => Math.round(v * 10) / 10;
  const pts = leads.map((d, i) => `${f(x(i))},${f(y(d))}`).join(' ');
  const mid = f(H / 2);
  const area = `${f(x(0))},${mid} ${pts} ${f(x(n - 1))},${mid}`;
  const lead = (d) => (d ? `${SN[d > 0 ? 'R' : 'B']} ahead by ${Math.abs(d)}` : 'level');
  const half = (W - 2 * PAD) / (n - 1) / 2;
  const hits = leads.map((d, i) => {
    const x0 = Math.max(0, x(i) - half), x1 = Math.min(W, x(i) + half);
    return `<rect class="hit" data-v="${i + 1}" x="${f(x0)}" y="0" width="${f(x1 - x0)}" height="${H}"><title>Move ${i + 1}: ${lead(d)}</title></rect>`;
  }).join('');
  const at = Math.max(1, Math.min(n, k)) - 1;
  // in words, for screen readers: each side's biggest lead, and how it ended
  const best = (s) => {
    let b = null;
    leads.forEach((d, i) => {
      const by = s === 'R' ? d : -d;
      if (by > (b ? b.by : 0)) b = { by, n: i + 1 };
    });
    return b;
  };
  const said = SEATS.map((s) => {
    const b = best(s);
    return b ? `${SN[s]}’s biggest lead: ${b.by} after move ${b.n}.` : `${SN[s]} never led.`;
  }).join(' ');
  const label = `Who was ahead after each move. ${said} At the end: ${lead(leads[n - 1])}. Now showing move ${at + 1}.`;
  const other = OTHER[up];
  return `<div class="leadchart"><div class="leadkey"><span class="s${up}"><span class="sw"></span>${SN[up]} ahead</span><span class="s${other}"><span class="sw"></span>${SN[other]} ahead</span></div>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}" data-act="lead" data-n="${n}">
      <clipPath id="orleadup"><rect x="0" y="0" width="${W}" height="${mid}"/></clipPath>
      <clipPath id="orleaddown"><rect x="0" y="${mid}" width="${W}" height="${f(H - mid)}"/></clipPath>
      <polygon class="area a${up}" points="${area}" clip-path="url(#orleadup)"/>
      <polygon class="area a${other}" points="${area}" clip-path="url(#orleaddown)"/>
      <line class="zero" x1="0" y1="${mid}" x2="${W}" y2="${mid}"/>
      <polyline class="lead" points="${pts}"/>
      <line class="now" x1="${f(x(at))}" y1="0" x2="${f(x(at))}" y2="${H}"/>
      <circle class="now" cx="${f(x(at))}" cy="${f(y(leads[at]))}" r="3.5"/>
      ${hits}</svg></div>`;
}

/**
 * After a game, how each player's moves rated: their accuracy (see
 * accuracyOf in rules.js) and how many moves earned each grade. Moves nobody
 * chose (the opening cards, discards the turn timer made) aren't rated.
 */
function tallyView(/** @type {View} */ V) {
  const T = V.tally;
  if (!T) return '';
  // worked out by the host, so it counts every move, others' face-down discards too. With partners, a row for
  // each of the four, partners together
  const rows = BY_SIDE.map((s) => {
    const t = T[s];
    if (!t) return '';
    const counts = GRADES.map((g, i) => [g, Math.max(0, Math.floor(t.grades[i]) || 0)]).filter(([, k]) => k)
      .map(([g, k]) => `<span class="grade g-${g}" title="${GRADE_LOOK[g][1]}"><b aria-hidden="true">${GRADE_LOOK[g][0]}</b> ${k}<span class="or-sr"> ${GRADE_LOOK[g][1]}</span></span>`);
    const others = Math.max(0, Math.floor(t.others) || 0);
    if (!counts.length && !others) return '';
    // the row is named for whoever played the place at the end: moves someone else made in that seat aren't theirs
    const note = others ? `<small class="mute">Not counting ${others} move${others === 1 ? '' : 's'} ${t.bot ? 'the practice bot' : 'someone else'} made as ${placeLabel(V, s)}.</small>` : '';
    const where = pairsPlayed(V) ? ` <small class="mute">${placeLabel(V, s)}</small>` : '';
    return `<li class="s${colorOf(s)}"><span class="sw"></span><span class="pn">${esc(whoPlays(V, s))}</span>${where}${t.acc == null ? '' : `<span class="acc">${esc(t.acc)}% accuracy</span>`}<span class="gcounts">${counts.join('')}</span>${note}</li>`;
  }).join('');
  if (!rows) return '';
  return `<section class="tally" aria-label="How each player’s moves rated"><h3>How the moves rated</h3><ul>${rows}</ul>
    <p class="mute">Each move is compared with the best one open then, judged the way the Hard bot judges, from what that player could see. Accuracy is how close the moves came to the best ones, on average.</p></section>`;
}

// ---------------------------------------------------------------- sharing a game

/** The board as rows of colored squares, Black's home row at the top, for pasting into a chat. */
export function boardSquares(board) {
  const rows = [];
  for (let r = 0; r < SIZE; r++) rows.push(Array.from({ length: SIZE }, (_, c) => ({ R: '🟥', B: '⬛' })[board[cellAt(r, c)]?.seat] || '⬜').join(''));
  return rows;
}

/** A daily deal's date ('2026-12-09') in words, as this device writes dates: "Wed 9 Dec". */
export function dayText(key) {
  const [y, m, d] = String(key).split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return Number.isNaN(date.getTime()) ? String(key) : date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

/**
 * The line on a daily deal's result, as HTML. The deal is the host's date's; on that date (on this device's
 * calendar) everyone who plays it gets the same cards. Looked at on a later day, it's that day's deal, which
 * nobody can start any more, so it says which day rather than "today".
 */
export function dailyLine(key, now = Date.now()) {
  const day = esc(dayText(key));
  return key === dayKey(now) ? `The daily deal for ${day}: everyone who plays it today gets these same cards.`
    : `The daily deal from ${day}: everyone who played it that day got these same cards.`;
}

/** The name of whoever played a place in a finished game, as plain text (never "You": the text is for others to read). */
const playedBy = (/** @type {View} */ V, s) => V.final?.names?.[s] || V.players[V.final?.[s]]?.name || placeLabel(V, s);

/** Whoever played a color in a finished game, as plain text: a name, or with partners "Ana & Bo". */
const sidePlayed = (/** @type {View} */ V, c) => spotsShown(V).filter((s) => colorOf(s) === c).map((s) => playedBy(V, s)).join(' & ');

/**
 * A finished game as a short text to paste into the group chat: who beat
 * whom and by how much, each player's accuracy, the final board, and the
 * game's best and worst moves. The best is the move that swung the lead
 * furthest its player's way; the worst, the lowest-graded move this player's
 * view shows (others' face-down discards aren't graded for them). With
 * partners, a side is both its players, and each move names its player.
 * @param {View} V
 */
export function recapText(V) {
  const n = V.spaces, w = V.winner;
  const both = `${sidePlayed(V, 'R')} (Red) and ${sidePlayed(V, 'B')} (Black)`;
  let head;
  if (w === 'draw') head = V.how === 'agreed' ? `${both} agreed to a draw, at ${n.R} spaces to ${n.B}.` : `${both} drew, ${n.R} spaces each.`;
  else {
    const l = OTHER[w];
    const how = V.how === 'resign' ? `, when ${sidePlayed(V, l)} resigned` : n[w] === n[l] ? ', on the tiebreak' : '';
    head = `${sidePlayed(V, w)} (${SN[w]}) beat ${sidePlayed(V, l)} (${SN[l]}), ${n[w]} spaces to ${n[l]}${how}.`;
  }
  const lines = [`Outrank: ${head}`];
  const m = matchFor(V);
  if (m?.champ) {
    const [a, b] = m.who.map((x) => x.won).sort((x, y) => y - x);
    const c = m.who.find((x) => x.id === m.champ);
    const champ = c?.mate ? `${V.players[c.id]?.name || c.name} & ${V.players[c.mate]?.name || c.mateName}` : V.players[m.champ]?.name || c?.name || 'Someone';
    lines.push(`${champ} ${c?.mate ? 'win' : 'wins'} the best of ${m.of}, ${a} games to ${b}.`);
  }
  const acc = BY_SIDE.filter((s) => V.tally?.[s]?.acc != null).map((s) => `${playedBy(V, s)} ${V.tally[s].acc}%`);
  if (acc.length) lines.push(`Accuracy: ${acc.join(', ')}.`);
  lines.push('', 'The final board, Black’s home row at the top:', ...boardSquares(V.board));
  const h = V.history || [];
  const leads = leadsOf(V);
  const mover = (x) => (x.bot ? 'the practice bot' : playedBy(V, moveSpot(x))); // it follows "Best move:" or "Worst move:"
  // the best move: the furthest the lead swung its player's way; between two the same, the better grade, then the earlier
  const rank = (x) => (x.grade ? GRADES.indexOf(x.grade) : GRADES.length);
  let best = null;
  h.forEach((x, i) => {
    if (!i || x.kind !== 'play') return;
    const gain = (leads[i] - leads[i - 1]) * (x.seat === 'R' ? 1 : -1);
    if (gain > 0 && (!best || gain > best.gain || (gain === best.gain && rank(x) < rank(best.x)))) best = { x, gain };
  });
  const notes = [];
  if (best) {
    // whose card was taken: with partners, the other color's (which of the two played it, the move doesn't say)
    const from = pairsPlayed(V) ? SN[OTHER[best.x.seat]] : playedBy(V, OTHER[best.x.seat]);
    const took = best.x.took ? `, taking ${from}’s ${cardLabel(best.x.took)}` : '';
    notes.push(`Best move: ${mover(best.x)}’s ${cardLabel(best.x.card)} at move ${best.x.n}${took}, a swing of ${best.gain} space${best.gain === 1 ? '' : 's'}.`);
  }
  // the worst move, from Good down: a discard says only that it was one, since the card stays face down to others
  const worst = h.filter((x) => x.grade && rank(x) >= GRADES.indexOf('good')).reduce((a, x) => (!a || rank(x) > rank(a) ? x : a), null);
  if (worst) {
    const what = worst.kind === 'play' ? `${cardLabel(worst.card)} at move ${worst.n}` : `discard at move ${worst.n}`;
    notes.push(`Worst move: ${mover(worst)}’s ${what}, rated ${GRADE_LOOK[worst.grade][1]}.`);
  } else if (h.some((x) => x.grade)) notes.push('No move was worse than Excellent.');
  if (notes.length) lines.push('', ...notes);
  return lines.join('\n');
}

/**
 * A daily deal's result to copy and compare: the date, how it went against
 * the bot, the accuracy and the final board, without a card in it, so it
 * gives nothing away to friends who haven't played it yet. Its last line
 * gives the date as numbers too, so a friend's Outrank can read it back and
 * put it beside theirs (readDaily in daily.js), whatever language their
 * device writes dates in.
 * @param {View} V
 */
export function dailyText(V) {
  const mine = V.final ? SEATS.find((s) => V.final[s] === V.me) : null;
  const s = mine || 'R', o = OTHER[s];
  const bot = `the ${LEVEL_NAMES[V.players[V.final?.[o]]?.level] || 'Hard'} bot`;
  const n = V.spaces;
  const count = `${n[s]} spaces to ${n[o]}`;
  const did = V.winner === 'draw' ? `drew with ${bot}, ${count}`
    : V.winner === s ? `beat ${bot}${n[s] === n[o] ? ' on the tiebreak' : ''}, ${count}`
      : V.how === 'resign' ? `resigned to ${bot}, at ${count}` : `lost to ${bot}, ${count}`;
  // from the person who played it, as they paste it; someone who watched names them
  const said = mine ? did[0].toUpperCase() + did.slice(1) : `${playedBy(V, s)} ${did}`;
  const acc = V.tally?.[s]?.acc;
  const rules = V.settings.rules !== 'standard' ? ` (${RULE_NAMES[V.settings.rules]})` : '';
  return [`Outrank daily deal, ${dayText(V.daily)}${rules}`, `${said}.${acc != null ? ` Accuracy ${acc}%.` : ''}`, ...boardSquares(V.board),
    `Paste this into Outrank to compare it with yours (deal ${V.daily}).`].join('\n');
}

const OUTCOME_WORDS = { won: 'beat the bot', lost: 'lost to the bot', draw: 'drew with the bot', resigned: 'resigned to the bot' };

/** A final board as kept (see daily.js), drawn small: who holds each space, Black's home row at the top. `who` is HTML-safe. */
function miniBoard(board, who) {
  const cells = [...board];
  const held = (c) => cells.filter((x) => x === c).length;
  return `<div class="miniboard" role="img" aria-label="${who}: the final board, Red ${held('R')} spaces, Black ${held('B')}, ${held('.')} empty">${cells
    .map((c) => (c === 'R' || c === 'B' ? `<i class="own-${c}"></i>` : '<i></i>')).join('')}</div>`;
}

/**
 * A friend's daily deal result beside yours, for the same day's cards: each
 * final board (who holds each space, no cards), how it went against the bot
 * and the accuracy. `theirs` came from pasted text (readDaily in daily.js):
 * its name is escaped like anything else a player typed. `mine` is your own
 * result for that day, or null if this browser has none.
 * @param {import('./daily.js').DailyResult & { date: string, name: string }} theirs
 * @param {import('./daily.js').DailyResult | null} mine
 */
export function compareView(theirs, mine, now = Date.now()) {
  const day = esc(dayText(theirs.date));
  const them = theirs.name ? esc(theirs.name) : 'Your friend';
  // the board first, so the two line up whatever their captions say
  const side = (who, r) => `<figure class="cmpside">${miniBoard(r.board, who)}<figcaption><b>${who}</b> ${OUTCOME_WORDS[r.outcome] || 'played the bot'}, ${esc(r.mine)} to ${esc(r.bot)}${r.acc != null ? ` · Accuracy ${esc(r.acc)}%` : ''}${r.rules !== 'standard' ? `<small>${RULE_NAMES[r.rules] || ''}</small>` : ''}</figcaption></figure>`;
  if (!mine) {
    const today = theirs.date === dayKey(now);
    return `<div class="compare"><h3>The daily deal for ${day}</h3><div class="cmpboards">${side(them, theirs)}</div>
      <p class="mute">You haven’t played ${today ? 'today’s deal' : 'that day’s deal'} in this browser, so there’s nothing of yours to put beside it${today ? ' yet. Play it, then compare' : ''}.</p></div>`;
  }
  const d = mine.mine - theirs.mine;
  const spaces = (k) => `${k} space${k === 1 ? '' : 's'}`;
  const verdict = d > 0 ? `You held ${spaces(d)} more than ${them}.` : d < 0 ? `${them} held ${spaces(-d)} more than you.` : `You both held ${spaces(mine.mine)}.`;
  const rules = mine.rules !== theirs.rules ? ' You played under different rules, so the scores don’t quite compare.' : '';
  return `<div class="compare"><h3>The daily deal for ${day}, side by side</h3><div class="cmpboards">${side('You', mine)}${side(them, theirs)}</div><p>${verdict}${rules}</p></div>`;
}

/** What a Compare press found (see readDaily in daily.js), as HTML: the two results side by side, or what's wrong. */
export function compareFound(found, mine, now = Date.now()) {
  return found.error ? `<p class="err">${esc(found.error)}</p>` : compareView(found.result, mine, now);
}

/**
 * Your own result for a day's deal, to compare: the one on screen if it's that
 * day's and you played it, otherwise this browser's first for that day.
 */
export function myDaily(date) {
  const V = state.view;
  return (V && V.daily === date ? dailyResultOf(V) : null) || dailyResults()[date] || null;
}

/** After a daily deal you played: a box to paste a friend's copied result into, to see it beside yours. */
function compareBox(/** @type {View} */ V) {
  const L = state.local;
  const found = L.cmp && L.cmp.game === V.gameId ? L.cmp : null; // the last Compare, this game
  const open = L.cmpOpen === V.gameId;
  return `<details class="recap cmpbox" id="cmpbox"${open ? ' open' : ''}><summary id="cmpsum">Compare with a friend’s result</summary>
    <p class="mute">Paste the result a friend copied after the same day’s deal: their final board and accuracy go beside yours.</p>
    <textarea id="cmppaste" rows="4" maxlength="${MAX_PASTE}" data-keep aria-label="A friend’s copied result" placeholder="Outrank daily deal, …">${esc(L.cmppaste || '')}</textarea>
    <div class="actions"><button class="btn ghost sm" data-act="compare">Compare</button></div>${found ? compareFound(found, found.result ? myDaily(found.result.date) : null) : ''}</details>`;
}

/**
 * The first page's daily deal run (see dailyRuns in daily.js), as HTML: days
 * in a row played and won, up to today, or up to yesterday while today's is
 * still to play.
 * @param {Record<string, import('./daily.js').DailyResult>} results
 */
export function dailyRunText(results, now = Date.now()) {
  const { days, wins, today } = dailyRuns(results, now);
  const start = 'Create a room and press <b>Play today’s daily deal</b>';
  if (!days) {
    const last = Object.keys(results).filter((k) => k <= dayKey(now)).sort().pop();
    return last ? `<p>No run going: you last played the daily deal on ${esc(dayText(last))}. ${start} to start a new one.</p>`
      : `<p>One shuffle a day against the Hard bot, the same for everyone who plays it. ${start} to start a run.</p>`;
  }
  return `<p class="runs"><span class="runfig"><b>${days}</b> played</span> <span class="runfig"><b>${wins}</b> won</span></p>
    <p class="mute">Days in a row, up to ${today ? 'today. Today’s is played: come back tomorrow to keep the run going.' : 'yesterday. Play today’s to keep the run going.'}</p>`;
}

/**
 * After a game, its recap to copy for the group chat, and the same text to
 * read (and copy by hand where the browser won't allow copying). After a
 * daily deal, the result to compare instead, which names no cards, and for
 * whoever played it, a box to compare a friend's result with theirs.
 */
function shareBox(/** @type {View} */ V) {
  if (!replayable(V)) return '';
  const daily = !!V.daily;
  const open = state.local.recapOpen === V.gameId;
  return `<div class="share"><div class="actions"><button class="btn ghost" data-act="recap">${daily ? 'Copy your result' : 'Copy the game recap'}</button>
      <span class="mute">${daily ? 'To compare with friends: it gives away no cards.' : 'To paste into the group chat.'}</span></div>
    <details class="recap" id="recap"${open ? ' open' : ''}><summary id="recapsum">${daily ? 'Your result as text' : 'The recap as text'}</summary><pre>${esc(daily ? dailyText(V) : recapText(V))}</pre></details>${daily && dailyResultOf(V) ? compareBox(V) : ''}</div>`;
}

/** After a game: anyone can sit in an empty seat, or one whose player is offline, for the next game. */
function nextSeats(/** @type {View} */ V) {
  const buttons = spotsNow(V).filter((s) => V.seats[s] !== V.me).map((s) => {
    const st = seatState(V, s);
    // the bot's seat is for someone watching: a player taking it would leave their own seat empty
    if (!st || (st.bot && V.mySeat)) return '';
    return `<div class="offer"><span>${st.what}.</span><button class="btn team sm s${colorOf(s)}" data-act="seat" data-seat="${s}">Play ${seatLabel(V, s)} next game</button></div>`;
  }).join('');
  return buttons ? `<div class="watchers">${buttons}</div>` : '';
}

const PHASES = { lobby, opening, play, over };

// ---------------------------------------------------------------- side column

function playerItem(/** @type {View} */ V, id) {
  const p = V.players[id];
  if (!p) return '';
  const inGame = V.phase === 'opening' || V.phase === 'play';
  const canRemove = isHost(V) && id !== V.me && (!inGame || !p.online || !p.seat);
  const canHost = isHost(V) && id !== V.me && p.online && !p.bot;
  const actions = [
    canHost ? `<button class="x" data-act="handoff" data-id="${esc(id)}" title="Move the game to ${esc(p.name)}’s browser">${armed('handoff:' + id) ? 'Sure? Make host' : 'Make host'}</button>` : '',
    canRemove ? `<button class="x" data-act="kick" data-id="${esc(id)}" title="Remove ${esc(p.name)} from the room">${armed('kick:' + id) ? 'Sure? Remove' : 'Remove'}</button>` : '',
  ].join('');
  // whose turn it is, and with partners who's next and who's run out of cards
  const spot = p.seat ? spotsNow(V).find((s) => V.seats[s] === id) : null;
  const turn = V.phase === 'play' && !!spot && V.turnAt === spot;
  const next = pairs(V) && V.phase === 'play' && !!spot && !turn && V.upNext === spot;
  const out = pairs(V) && V.phase === 'play' && !!spot && V.holds?.[spot] === 0 && !V.counts[colorOf(spot)].deck;
  const place = V.line.indexOf(id); // winner stays on: their place in line
  return `<li><i class="dot${p.online ? ' on' : ''}" title="${p.online ? 'Online' : 'Offline'}"></i>
    <span class="who">${id === V.me ? myMarkButton(p.mark) : markHtml(p.mark)}<span class="pn">${esc(p.name)}</span>${p.bot ? `<em>bot · ${(LEVEL_NAMES[p.level] || 'Medium').toLowerCase()}</em>` : ''}${id === V.me ? '<em>you</em>' : ''}${id === V.host ? '<em>host</em>' : ''}
      ${turn ? '<em class="hl">to play</em>' : ''}${next ? '<em>next</em>' : ''}${out ? '<em>out of cards</em>' : ''}${place >= 0 ? `<em>${place ? `${ordinal(place + 1)} in line` : 'next in line'}</em>` : ''}${p.online ? '' : '<em>offline</em>'}${lookHtml(p)}</span>
    ${actions ? `<span class="acts">${actions}</span>` : ''}</li>`;
}

function playersCard(/** @type {View} */ V) {
  // a group for each color: its player, or with partners both, in their places
  const groups = SEATS.map((c) => `<div class="pgroup s${c}"><h4><span class="sw"></span>${SN[c]}</h4>
    <ul class="ppl">${spotsNow(V).filter((s) => colorOf(s) === c).map((s) => (V.seats[s] ? playerItem(V, V.seats[s]) : `<li class="mute">${pairs(V) ? `${seatLabel(V, s)}: empty seat` : 'Empty seat'}</li>`)).join('')}</ul></div>`);
  if (V.watchers.length) groups.push(`<div class="pgroup"><h4>Watching</h4><ul class="ppl">${V.watchers.map((id) => playerItem(V, id)).join('')}</ul></div>`);
  return `<section class="card"><h3 class="ct">Players</h3>${groups.join('')}</section>`;
}

function chat(/** @type {View} */ V, L) {
  const messages = V.chat.map((m) => {
    const p = V.players[m.from];
    return `<p class="msg${p?.seat ? ' s' + esc(p.seat) : ''}">${markHtml(p?.mark)}<b>${esc(p ? p.name : 'Someone')}</b> ${esc(m.text)}</p>`;
  }).join('');
  return `<section class="card chat"><h3 class="ct">Chat</h3>
    <div id="chatlog" class="chatlog">${messages || '<p class="mute">Everyone in the room can read this.</p>'}</div>
    ${reactionsBar()}
    <form id="chatform" class="chatin" autocomplete="off">
      <input id="chatin" type="text" maxlength="240" aria-label="Message" placeholder="Message the room" value="${esc(L.chatin || '')}" data-keep>
      <button class="btn sm" type="submit">Send</button></form></section>`;
}

function scoreboard(/** @type {View} */ V) {
  const st = V.stats;
  const rows = Object.entries(st.players).filter(([, p]) => p.played)
    .sort((a, b) => b[1].won - a[1].won || b[1].spaces - a[1].spaces || a[1].name.localeCompare(b[1].name));
  if (!st.games) return '';
  const body = rows.map(([id, p]) => `<tr><td>${esc(V.players[id]?.name || p.name || 'Someone')}</td>
    <td class="n">${esc(p.won)}/${esc(p.played)}</td><td class="n">${esc(p.spaces)}</td></tr>`).join('');
  const canClear = isHost(V) && (V.phase === 'lobby' || V.phase === 'over');
  return `<section class="card tonight"><h3 class="ct">Tonight <small>${esc(st.games)} game${st.games === 1 ? '' : 's'}${st.draws ? `, ${esc(st.draws)} drawn` : ''}</small></h3>
    <table><thead><tr><th>Player</th><th class="n" title="Games won of games played">Won</th><th class="n" title="Spaces held at the end of each game, added up">Spaces</th></tr></thead><tbody>${body}</tbody></table>
    ${canClear ? '<div class="actions"><button class="btn ghost sm" data-act="clearStats">Clear scoreboard</button></div>' : ''}</section>`;
}

const howTo = (/** @type {View} */ V) => `<section class="card howto"><h3 class="ct">How a turn works</h3><ol>
  <li>Play a card on an empty space or on a lower card, yours or theirs.</li>
  <li>It must sit in your home row or next to a space you hold that links home. Not diagonally.</li>
  <li>Or discard a card instead.</li>
  <li>Then draw back up to three, so you can plan your next move while the other player takes theirs.</li>
  <li>Waiting for your turn? Pick a card and tap an outlined space to plan it: it’s played the moment your turn starts, if that space is still open to it. If a draw is offered to you, it waits for your answer.</li>
  <li>${endText(V.settings)}</li>
  <li>Either player can offer a draw, or resign and give the other the win. A draw offer is turned down by an answer, or by a move its player chooses: not by a card the clock discards.</li>
  ${V.settings.partners ? `<li>${PARTNERS_TURNS}</li>` : ''}</ol>
  <p class="mute">With four players, partners share a color: each has their own three cards, drawn from the color’s half deck, and nobody sees their partner’s. Red 1 and Black 1 place the opening cards.</p>
  <p class="mute">Against the practice bot, Hint shows what the bot would do in your seat, and Undo takes back your last move and the bot’s reply. The daily deal gives everyone the same cards each day, against the Hard bot, with no Hint or Undo: paste a friend’s copied result under yours to see your final boards side by side, and Outrank’s first page shows how many days in a row you’ve played it and won. After a game, the replay jumps to your weakest moves and the biggest swing, a chart shows who was ahead after every move, and Copy makes a recap for the group chat.</p>
  <p class="mute keys">On a keyboard: 1, 2 and 3 pick a card, the arrow keys move between the glowing spaces, Enter plays (with confirm moves on, Enter on the waiting space plays it; during the other player’s turn, Enter plans it), D discards, and Escape lets go of the card.</p></section>`;

/**
 * Who wins at the end, under the rules and tiebreak in play. Under "Cut-off
 * spaces don't score" the spaces that count are already the linked ones, so a
 * tie goes straight to the discards.
 */
function endText(/** @type {View['settings']} */ s) {
  const cutoff = s.rules === 'cutoff';
  const most = cutoff ? 'most spaces still linked to home wins: cut-off spaces don’t count' : 'most spaces wins';
  const tie = !s.tiebreak ? 'A tie is a draw.' : cutoff ? 'On a tie, fewest discards.' : 'On a tie, most spaces linked to home, then fewest discards.';
  // winner stays on: what happens to the seats after the game, and what starts a run of wins again (rules.js)
  const stay = s.stayOn
    ? ` Then the ${s.partners ? 'losing pair’s seats go' : 'loser’s seat goes'} to the next in line${s.bestOf > 1 ? ', once a match is won' : ''}. The header shows the winner’s run of wins, and whoever ends a run of three or more gets confetti. A win in a game with a practice bot doesn’t add to a run, but a loss there still ends one. The winner leaving the table${s.partners ? ', a change of partners' : ''}, a change to the number of players, or a switch between single games and matches starts the run again. Whoever is about to face a run of two or more is told there’s a run to end. The waiting room keeps the night’s longest run (single games and matches each have their own), and the result says when a run goes past it.`
    : '';
  return `When ${s.partners ? 'both colors' : 'both'} run out of cards, ${most}. ${tie}${stay}`;
}

const prefs = () =>
  `<div class="prefs"><button class="btn ghost sm" data-act="confirm" aria-pressed="${confirmOn()}" title="Tap a space twice to play there, so a slip of the finger doesn’t play a card">Confirm moves: ${confirmOn() ? 'on' : 'off'}</button>
    <button class="btn ghost sm" data-act="sound" aria-pressed="${soundOn()}">${soundOn() ? 'Sound on' : 'Sound off'}</button></div>`;

/** The tab's title: what's happening, so a glance at the tab says whether it's your move. Plain text. */
export function pageTitle(/** @type {View | null} */ V) {
  const t = (what) => `${what} · Outrank`;
  if (!V) return 'Outrank';
  if (V.phase === 'lobby') return t('Waiting room');
  if (V.phase === 'opening') return t('Opening cards');
  if (V.phase === 'play') return t(myTurn(V) ? 'Your turn' : `${whoPlays(V, V.turnAt)}’s turn`);
  const mine = myColor(V);
  return t(mine && V.winner === mine ? 'You win!' : 'Game over');
}

/**
 * A finished game, for this browser's record of past games (common/records.js),
 * or null before the end, or for a game between two bots. Keyed by the room and the game's id, so the same
 * result arriving again (a reload, a chat message) isn't kept twice.
 * @param {View | null} V @returns {import('../../common/records.js').Result | null}
 */
export function resultFor(V) {
  if (!V || V.phase !== 'over' || !V.final || !V.gameId || !V.winner) return null;
  const spots = BY_SIDE.filter((s) => spotsShown(V).includes(s)); // with partners, all four, partners together
  if (spots.every((s) => BOT_IDS.includes(V.final[s]))) return null; // bots only: nobody's game
  const mine = myColor(V);
  /** @type {'won' | 'lost' | 'draw' | 'watched'} */
  const outcome = !mine ? 'watched' : V.winner === 'draw' ? 'draw' : V.winner === mine ? 'won' : 'lost';
  const players = spots.map((s) => playedBy(V, s));
  const how = V.how === 'resign' ? `, ${SN[OTHER[V.winner]]} resigned`
    : V.how === 'agreed' ? ', a draw by agreement'
      : V.winner === 'draw' ? ', a draw' : V.spaces.R === V.spaces.B ? `, ${SN[V.winner]} on the tiebreak` : '';
  const m = matchFor(V);
  const c = m?.champ ? m.who.find((w) => w.id === m.champ) : null;
  const champName = c?.mate ? `${V.players[c.id]?.name || c.name} and ${V.players[c.mate]?.name || c.mateName}` : V.players[m?.champ]?.name || c?.name || 'Someone';
  const champ = m?.champ ? `; ${champName} won the match` : '';
  // the winners: one name, or with partners both
  const winners = V.winner === 'draw' ? [] : spots.filter((s) => colorOf(s) === V.winner).map((s) => players[spots.indexOf(s)]);
  const winner = winners.length ? winners.join(' and ') : null;
  /** @type {import('../../common/records.js').Result} */
  const r = {
    game: 'outrank/',
    key: `${V.room}:${V.gameId}`,
    room: V.room,
    outcome,
    // a daily deal is kept with the practice games, apart from games against friends, and says which day's it was
    summary: `${V.daily ? `Daily deal ${V.daily}: ` : ''}${SN.R} ${V.spaces.R}, ${SN.B} ${V.spaces.B}${how}${champ}${V.practice ? ' (practice)' : ''}`,
    players,
    practice: !!V.practice,
    winners,
  };
  const behind = winner ? deepestHole(V, V.winner) : 0;
  if (behind >= COMEBACK_MIN) r.highlight = { kind: 'comeback', text: `${winner} came back from ${behind} spaces down`, size: behind };
  return r;
}

// A winner who was this many spaces behind at some point made a comeback worth retelling. One space behind
// happens in most games, to whoever moves second, so it takes two.
const COMEBACK_MIN = 2;

/**
 * The most spaces `seat` was behind after any move of the game, counted as the
 * rules count them; 0 if they never were, or if they didn't end level or
 * ahead (a game resigned while still behind isn't a comeback).
 */
function deepestHole(/** @type {View} */ V, seat) {
  const h = V.history;
  if (!Array.isArray(h) || !h.length || !SEATS.includes(seat)) return 0;
  const gap = (board) => {
    const n = score(board, V.settings.rules);
    return n[OTHER[seat]] - n[seat];
  };
  if (gap(V.board) > 0) return 0;
  let most = 0;
  for (let k = 1; k <= h.length; k++) most = Math.max(most, gap(boardAfterMoves(h, k)));
  return most;
}

/**
 * As the result arrives, the two space counts count up from 0. The final
 * numbers are already on the page; this only animates them, finding the
 * elements again each frame so a rebuild doesn't stop it.
 */
function countUp() {
  if (typeof requestAnimationFrame !== 'function' || typeof matchMedia !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const start = performance.now();
  const MS = 900;
  const frame = (t) => {
    const k = Math.min(1, (t - start) / MS);
    for (const el of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('#game .score b.n'))) {
      el.textContent = String(Math.round(+el.dataset.n * (1 - (1 - k) ** 3)));
    }
    if (k < 1) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- render

const held = holdWhileBusy(() => render());

export function render() {
  const V = state.view, L = state.local;
  const landing = $('#landing'), game = $('#game'), foot = $('#foot');
  if (!V) {
    landing.hidden = false;
    foot.hidden = false;
    game.hidden = true;
    game.innerHTML = '';
    const s = $('#lstatus');
    s.textContent = state.status;
    s.hidden = !state.status;
    const run = $('#dailyrun'); // your daily deal run, from this browser's results
    if (run) run.innerHTML = dailyRunText(dailyResults());
    return;
  }
  if (!game.hidden && held()) return; // a word is still being typed: catch up after
  landing.hidden = true;
  foot.hidden = true;
  game.hidden = false;

  if (L.selected && !(V.hand || []).includes(L.selected)) L.selected = null; // played, discarded or placed
  if (L.pending && !pendingStillGood(V, L)) L.pending = null;
  if (L.hint && L.hint.key !== hintKey(V)) L.hint = null; // a hint is for one move
  if (V.phase !== 'over') Object.assign(L, { replay: null, autoplay: false }); // the next game's replay starts at its end
  // looking back is during one game only; a new game, or its end, takes the player back to it
  if (V.phase !== 'play' || L.catchupGame !== V.gameId) L.catchup = null;
  L.catchupGame = V.gameId;
  // a friend's result pasted after one daily deal isn't for the next one: a new game empties the box (compareBox)
  if (L.cmpGame !== V.gameId) L.cmppaste = '';
  L.cmpGame = V.gameId;
  if ((L.matchAsk != null || L.playersAsk != null) && !(isHost(V) && matchUnderWay(V) && (V.phase === 'lobby' || V.phase === 'over'))) L.matchAsk = L.playersAsk = null;
  // a new phase closes any pile left open, so it can't pop up again by itself in a later game
  if (L.pilePhase !== undefined && L.pilePhase !== V.phase) L.pile = null;
  L.pilePhase = V.phase;
  // each new deal counts as a new game, so numbers from the last one don't pop (see bump)
  if (V.phase === 'opening' && L.gamePhase !== 'opening') L.game = (L.game || 0) + 1;
  L.gamePhase = V.phase;
  L.game = L.game || 0;
  // what just happened, each animated once and carried on across rebuilds (fresh() in dom.js). A move taken
  // back (Undo) leaves an earlier one as the latest, which doesn't land a second time
  const lastKey = V.last ? JSON.stringify(V.last) : '';
  const lastN = V.last?.n ?? 0;
  if (L.lastGame === V.gameId && lastN < (L.lastN ?? 0)) L.quietMove = lastKey;
  Object.assign(L, { lastGame: V.gameId, lastN });
  const moved = fresh(L, 'move', lastKey, { ms: 1400 });
  L.moveFresh = moved && L.quietMove !== lastKey ? moved : null;
  // a new turn: the turn passing, or others' planned moves coming straight back after yours (the turn never
  // seemed to leave you)
  const reply = V.last?.kind === 'play' && V.last.planned && moveSpot(V.last) !== V.turnAt ? `:${lastN}` : '';
  L.turnFresh = fresh(L, 'turn', `${V.phase}:${V.turnAt}${reply}`, { ms: 1200 });
  L.champFresh = fresh(L, 'champ', V.match?.champ ? `${V.match.champ}:${V.match.games}` : '', { ms: 1600 });
  // winner stays on: a run of wins the game just ended, celebrated as it ends (not on a first view of the result)
  L.runFresh = fresh(L, 'ended', V.phase === 'over' && V.ended ? V.gameId : '', { ms: 2600 });
  // and a run that's just gone past the night's longest
  L.recordFresh = fresh(L, 'record', V.phase === 'over' && V.newRecord ? V.gameId : '', { ms: 1600 });

  const focus = rememberFocus();
  // the chat stays where it was: at the bottom, following new messages, or wherever the player scrolled up to
  const log = $('#chatlog');
  const chatAtBottom = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  const chatAt = log ? log.scrollTop : 0;

  // the panel rises in when the step changes (a new phase, or a new seat), not on every update
  const step = `${V.phase}:${V.mySeat}`;
  const arrive = fresh(L, 'step', step, { ms: 2000, first: true });
  // from the opening into play the board stays put: only its two opening cards turn over
  const keepBoard = arrive && V.phase === 'play' && arrive.before?.startsWith('opening');

  const main = PHASES[V.phase](V);
  const side = chat(V, L) + moveLog(V) + playersCard(V) + (V.phase === 'lobby' || V.phase === 'over' ? scoreboard(V) : '') + (V.phase === 'lobby' ? howTo(V) : '') + prefs();
  const tint = V.mySeat ? ' s' + V.mySeat : '';
  game.innerHTML = `${header(V)}<main class="wrap">
    <div class="mainc"><section class="panel${tint}${arrive ? ' arrive' : ''}${keepBoard ? ' keepboard' : ''}"${arrive ? arrive.style : ''}>${main}</section></div>
    <aside class="side">${side}</aside></main>`;

  // a played card's space or a placed card's button is gone: move on to your hand, or the next button
  restoreFocus(focus, '#game .hand button.hcard:not([disabled]), #game .panel .actions button:not([disabled])');
  announce(spokenText(V, $('#game .panel h2')?.textContent));
  const newLog = $('#chatlog');
  if (newLog) newLog.scrollTop = chatAtBottom ? newLog.scrollHeight : chatAt;
  if (arrive && arrive.age === 0 && V.phase === 'over') countUp();
}

/** Whether a move waiting for its second tap (confirm moves) can still be made as it is: a card on a space, or a discard. */
function pendingStillGood(/** @type {View} */ V, L) {
  const { card, cell } = L.pending;
  if (card !== L.selected || !V.mySeat || !(V.hand || []).includes(card)) return false;
  if (L.pending.discard) return myTurn(V);
  if (V.phase === 'play') return myTurn(V) && legalCells(V.board, V.mySeat, rankOf(card), V.settings.rules).includes(cell);
  if (V.phase === 'opening') return choosingOpening(V) && V.opening.cols.some((c) => cellAt(HOME[V.mySeat], c) === cell);
  return false;
}
