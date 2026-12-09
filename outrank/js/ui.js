// Rendering for Outrank. render() rebuilds the game screen from state.view
// (what this player may see, from viewFor in rules.js) and keeps typing,
// focus and the chat scroll position intact across rebuilds.
// Anything another player typed (names, chat) goes through esc() first.
import {
  SEATS, OTHER, SEAT_NAMES as SN, SIZE, HAND, HOME, RULES, TIMER_CHOICES, BOT_ID, BOT_LEVELS, legalCells, linked, cellAt, rankOf, suitOf, rankName, cardName, cardLabel, SUIT_SYMBOLS,
} from './rules.js';
import { soundOn } from '../../common/sound.js';
import { rememberFocus, restoreFocus, announce, holdWhileBusy, coerceView, esc, fresh } from '../../common/dom.js';
import { armed as armedFor, inviteBox, signal, confetti } from '../../common/page.js';
import { local, load, save } from '../../common/storage.js';
import { CONFIRM_KEY } from './keys.js';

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
  numbers: ['depth', 'held', 'deck', 'discards', 'cell', 'round', 'cols', 'games', 'draws', 'won', 'played', 'spaces', 'ts', 'n', 'wait', 'turnIn', 'timer'],
  oneOf: { seat: SEATS, mySeat: SEATS, turn: SEATS, winner: [...SEATS, 'draw'], phase: ['lobby', 'opening', 'play', 'over'], kind: ['open', 'play', 'discard'], rules: RULES, level: BOT_LEVELS },
  text: ['room', 'host', 'me', 'name', 'watchers', 'hand', 'mine', 'reason', 'card', 'took', 'from', 'text', 'R', 'B'],
  flags: ['online', 'bot', 'left', 'late', 'underdog', 'tiebreak'],
  maps: ['players', 'seats', 'counts', 'down', 'spaces', 'cards', 'names', 'rematch'],
  groups: ['board', 'opening', 'last', 'log', 'final', 'stats', 'chat', 'under', 'settings'],
};
const CARD = /^(?:[2-9]|1[0-4])[hdsc]$/; // rank 2 to 14 (ace), then the suit
const realCard = (c) => (typeof c === 'string' && CARD.test(c) ? c : null);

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
  const move = (m) => {
    for (const k of ['card', 'took']) if (k in m) m[k] = realCard(m[k]);
    if (m.cards) for (const s of SEATS) m.cards[s] = realCard(m.cards[s]);
    return m;
  };
  if (v.last) move(v.last);
  v.log = Array.isArray(v.log) ? v.log.filter((m) => m && typeof m === 'object').map(move) : [];
  if (v.opening) v.opening.mine = realCard(v.opening.mine);
  return v;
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
  if (!id) return { open: true, what: `${SN[s]}’s seat is empty`, secs: 0 };
  const p = V.players[id];
  if (p?.bot) return { open: true, what: `The practice bot is playing ${SN[s]}`, secs: 0, bot: true };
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
const hasBot = (/** @type {View} */ V) => SEATS.some((s) => V.players[V.seats[s]]?.bot);
const LEVEL_NAMES = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };

/** Who sat in a seat: during play the current player; after a game, whoever played it. */
const seatId = (/** @type {View} */ V, seat) => (V.phase === 'over' && V.final ? V.final[seat] : V.seats[seat]);

/** "You", a name, or the color, as plain text. */
function whoPlays(/** @type {View} */ V, seat) {
  const id = seatId(V, seat);
  if (id && id === V.me) return 'You';
  return V.players[id]?.name || (V.phase === 'over' && V.final?.names?.[seat]) || SN[seat];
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
  const who = m.bot && V.players[seatId(V, m.seat)]?.bot !== true ? 'The practice bot' : whoPlays(V, m.seat);
  if (m.kind === 'discard') return `${who}${m.late ? ' ran out of time and' : ''} discarded ${m.card ? 'the ' + card(m.card) : 'a card'}.`;
  const where = spoken && Number.isInteger(m.cell) ? ` on ${placeOf(V, m.cell)}` : '';
  const took = m.took ? `, taking ${seatId(V, OTHER[m.seat]) === V.me ? 'your' : SN[OTHER[m.seat]] + '’s'} ${card(m.took)}` : '';
  return `${who} played the ${card(m.card)}${where}${took}.`;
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
  const score = (s) => {
    const c = V.counts[s];
    const left = c.held + c.deck;
    const id = seatId(V, s); // after a game, whoever played that color, even if they've gone
    const name = V.players[id]?.name || (V.phase === 'over' && V.final?.names?.[s]);
    const who = name ? esc(name) : 'empty seat';
    if (V.phase === 'lobby') {
      return `<div class="score s${s}"><span class="sw"></span><span><b>${SN[s]}</b> <small>${who}${id && id === V.me ? ' (you)' : ''}</small></span></div>`;
    }
    const held = bump(L, 'spaces' + s, V.spaces[s]);
    const gone = bump(L, 'left' + s, left);
    return `<div class="score s${s}${V.turn === s ? ' turn' : ''}"><span class="sw"></span>
      <span><b>${SN[s]}</b> <small>${who}${id && id === V.me ? ' (you)' : ''}</small></span>
      <b class="n${held.cls}" title="Spaces held" data-n="${esc(V.spaces[s])}"${held.style}>${esc(V.spaces[s])}</b><small>spaces · <span class="left${gone.cls}"${gone.style}>${esc(left)}</span> card${left === 1 ? '' : 's'} left</small></div>`;
  };
  return `<header class="bar"><span class="brand">Outrank</span>
    <div class="scores">${score('R')}${score('B')}</div>
    <div class="meta"><button class="chip" data-act="copy" title="Copy the invite">Room <b>${esc(V.room)}</b></button>
      <button class="btn ghost sm" data-act="leave">${armed('leave') ? 'Sure? Leave' : 'Leave'}</button></div></header>
    ${state.status ? `<div class="net" role="status">${esc(state.status)}</div>` : ''}`;
}

// ---------------------------------------------------------------- the board

/**
 * The 5×5 board, turned so your home row is at the bottom (Red's for people
 * watching). `targets` are spaces the selected card can go; `openSpots` are
 * the home-row spaces your next opening card can go; `plans` are spaces it
 * could go once it's your turn (shown, not clickable). Each space is labelled
 * by row and column as they appear on screen, for screen readers.
 */
function boardView(/** @type {View} */ V, { targets = [], openSpots = [], plans = [] } = {}) {
  const flip = V.mySeat === 'B';
  const bottom = flip ? 'B' : 'R';
  const live = { R: linked(V.board, 'R'), B: linked(V.board, 'B') };
  const sel = state.local.selected;
  const pending = state.local.pending; // confirm moves: the space tapped once, waiting for a second tap
  const order = [...Array(SIZE * SIZE).keys()];
  if (flip) order.reverse();
  // the latest move animates once, carried on across rebuilds (see render)
  const moved = state.local.moveFresh;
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
    const place = `Row ${Math.floor(n / SIZE) + 1}, column ${(n % SIZE) + 1}`;
    const lands = isLast && moved;
    const flips = revealed.has(i);
    const cls = `cell${home}${top ? ' own-' + top.seat : ''}${isLast ? ' last' : ''}${lands ? ' fresh' : ''}${lands && V.last.kind === 'play' && V.last.took ? ' took' : ''}${flips ? ' reveal s' + top.seat : ''}${cut ? ' cut' : ''}`;
    const style = (lands || flips) ? moved.style : '';
    const waiting = pending && sel && pending.cell === i && pending.card === sel;
    const ghost = waiting ? face(sel, 'ghost') : '';
    if (sel && targets.includes(i)) {
      const label = waiting ? `Tap again to play ${cardName(sel)} here` : `Play ${cardName(sel)} here`;
      return `<button class="${cls} can${waiting ? ' pending' : ''}" data-cell="${i}"${style} aria-label="${label}. ${place}: ${what}">${content}${ghost}</button>`;
    }
    if (sel && openSpots.includes(i)) {
      const label = waiting ? `Tap again to place ${cardName(sel)} face down here` : `Place ${cardName(sel)} face down here`;
      return `<button class="${cls} can${waiting ? ' pending' : ''}" data-act="open" data-col="${i % SIZE}" data-spot="${i}"${style} aria-label="${label}. ${place}">${content}${ghost}</button>`;
    }
    const plan = sel && plans.includes(i) ? ' plan' : '';
    const planText = plan ? `. The ${cardName(sel)} could go here` : '';
    if (under.length) {
      // a pile: click it to see every card in it
      const open = state.local.pile === i;
      return `<button class="${cls}${plan} stack" data-act="pile" data-pile="${i}"${style} aria-pressed="${open}" aria-label="${place}: ${what}${planText}. Show the pile" title="${cardName(top.card)} on top of ${under.length === 1 ? 'one card' : under.length + ' cards'}. Click to see them">${content}</button>`;
    }
    return `<div class="${cls}${plan}"${style} role="img" aria-label="${place}: ${what}${planText}"${top ? ` title="${cardName(top.card)}${cut ? ': ' + cutText : ''}"` : ''}>${content}</div>`;
  });
  const label = (s, where) => `<div class="rowlabel s${s}"><span class="sw"></span>${SN[s]}’s home row${V.seats[s] === V.me ? ' (yours)' : ''} ${where}</div>`;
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
  const drawn = fresh(L, 'hand', V.hand.join(','), { ms: 1000 });
  const before = drawn && drawn.before != null ? drawn.before.split(',') : null;
  let k = 0; // dealt cards one after another
  const cards = V.hand.map((c) => {
    const stuck = dim && !!V.mySeat && !legalCells(V.board, V.mySeat, rankOf(c), V.settings.rules).length;
    const dealt = !!before && !before.includes(c);
    const cls = `hcard${stuck ? ' stuck' : ''}${dealt ? ' dealt' : ''}`;
    const style = dealt ? ` style="--age:-${drawn.age}ms;--i:${k++}"` : '';
    return `<button class="${cls}"${style} data-card="${esc(c)}" aria-pressed="${c === sel}" aria-label="${cardName(c)}${stuck ? ', nowhere to go' : ''}"${selectable ? '' : ' disabled'}>${face(c)}</button>`;
  });
  for (let i = V.hand.length; i < HAND; i++) cards.push('<span class="hcard none" aria-hidden="true"><span class="pc"></span></span>');
  const pulse = L.turnFresh && V.phase === 'play' && V.turn === V.mySeat;
  return `<div class="hand${pulse ? ' pulse' : ''}" role="group" aria-label="Your hand"${pulse ? L.turnFresh.style : ''}>${cards.join('')}</div>`;
}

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
  return `<section class="card movelog"><h3 class="ct">Latest moves</h3><ul>${items}</ul></section>`;
}

/** Games each of the two players sitting down has won tonight, from the scoreboard. */
function headToHead(/** @type {View} */ V) {
  const ids = SEATS.map((s) => V.seats[s]);
  if (!V.stats.games || ids.some((id) => !id) || hasBot(V)) return '';
  const won = (id) => V.stats.players[id]?.won || 0;
  const draws = V.stats.draws ? ` · ${esc(V.stats.draws)} drawn` : '';
  return `<p class="h2h" title="Games won tonight">Tonight: ${ids.map((id) => `<span class="pn">${esc(nameOf(V, id))}</span> <b>${esc(won(id))}</b>`).join(' · ')}${draws}</p>`;
}

/** Between games, the host chooses whether a game level on spaces is broken by a tiebreak. */
function settingsLine(/** @type {View} */ V) {
  const S = V.settings;
  const on = S.tiebreak;
  if (!isHost(V)) {
    return `<div class="setline mute"><p><b>Rules:</b> ${RULE_NAMES[S.rules] || RULE_NAMES.standard}: ${RULE_HELP[S.rules] || RULE_HELP.standard}.</p>
      <p><b>A tie on spaces:</b> ${on ? 'more spaces linked to home wins, then fewer discards' : 'stays a draw'}.</p>
      <p><b>Turn timer:</b> ${S.timer ? `${esc(S.timer)} seconds a turn, then the lowest card in hand is discarded; the same to choose an opening card, then the middle card is placed` : 'off'}.</p></div>`;
  }
  const select = (id, label, options, chosen) => `<label class="sel setline">${label} <select id="${id}">${options
    .map(([v, text]) => `<option value="${v}"${v === chosen ? ' selected' : ''}>${text}</option>`).join('')}</select></label>`;
  return `<div class="setrows">
    ${select('rules', 'Rules', RULES.map((r) => [r, RULE_NAMES[r]]), S.rules)}
    ${select('tiebreak', 'A tie on spaces', [['1', 'Break it: more spaces linked to home, then fewer discards'], ['0', 'Leave it as a draw']], on ? '1' : '0')}
    ${select('turnTimer', 'Turn timer', TIMER_CHOICES.map((t) => [String(t), t ? `${t} seconds` : 'Off']), String(S.timer))}
    <p class="mute hint">${RULE_NAMES[S.rules]}: ${RULE_HELP[S.rules]}. With a turn timer, a player who runs out of time discards their lowest card, and one who doesn’t choose an opening card in time has their middle card placed.</p></div>`;
}

/** After a game: either player can ask to play again, and the next game starts once both have. The host can start it at once. */
function rematchLine(/** @type {View} */ V) {
  const R = V.rematch;
  if (!R) return '';
  const mine = V.mySeat, other = mine && OTHER[mine];
  const who = (s) => (V.seats[s] ? esc(nameOf(V, V.seats[s])) : SN[s]);
  if (mine && !isHost(V) && V.players[V.seats[other]]?.bot) {
    return '<button class="btn" data-act="rematch" data-want="1">Play again</button><span class="mute">The practice bot is always up for another game.</span>';
  }
  if (mine && !isHost(V)) {
    return R[mine]
      ? `<button class="btn ghost" data-act="rematch" data-want="0">Not now</button><span class="mute">${signal()}Waiting for ${who(other)} to say yes.</span>`
      : `<button class="btn" data-act="rematch" data-want="1">Play again</button><span class="mute">${R[other] ? `${who(other)} wants a rematch.` : 'The next game starts once you both say yes.'}</span>`;
  }
  const asking = SEATS.filter((s) => R[s] && V.seats[s] && V.seats[s] !== V.me);
  return asking.length ? `<span>${asking.map((s) => `${who(s)} wants a rematch.`).join(' ')}</span>` : '';
}

// ---------------------------------------------------------------- phases

function lobby(/** @type {View} */ V) {
  const seat = (s) => {
    const id = V.seats[s];
    const mine = id === V.me;
    let action = '';
    const addBot = isHost(V) && !V.players[BOT_ID] ? `<button class="btn ghost sm" data-act="bot" data-seat="${s}">Add the practice bot</button>` : '';
    if (!id) action = `<button class="btn team" data-act="seat" data-seat="${s}">${V.mySeat ? 'Switch to' : 'Play'} ${SN[s]}</button>${addBot}`;
    else if (V.players[id].bot) {
      const level = V.players[id].level || 'medium';
      const choose = isHost(V)
        ? `<label class="sel">Level <select id="botLevel">${BOT_LEVELS.map((l) => `<option value="${l}"${l === level ? ' selected' : ''}>${LEVEL_NAMES[l]}</option>`).join('')}</select></label>`
        : `<p class="mute">Level: ${LEVEL_NAMES[level]}.</p>`;
      action = `${choose}${V.mySeat ? '' : `<button class="btn team sm" data-act="seat" data-seat="${s}">Play ${SN[s]} instead</button>`}
        ${isHost(V) ? `<button class="btn ghost sm" data-act="unbot">Remove the bot</button>` : ''}
        <p class="mute">Practice games don’t count on the scoreboard.</p>`;
    } else if (mine) action = '<button class="btn ghost sm" data-act="watch">Watch instead</button>';
    else if (!V.players[id].online) action = `<button class="btn team sm" data-act="seat" data-seat="${s}">${V.players[id].left ? 'They left: play' : 'They’re offline: play'} ${SN[s]}</button>`;
    return `<div class="seat s${s}"><h3><span class="sw"></span>${SN[s]}</h3>
      <div class="who">${id ? `<i class="dot${V.players[id].online ? ' on' : ''}"></i> <span class="pn">${esc(nameOf(V, id))}</span>${mine ? ' <em>you</em>' : ''}` : '<span class="mute">Empty seat</span>'}</div>
      ${action}</div>`;
  };
  const watching = V.watchers.map((id) => `<span class="pn">${esc(nameOf(V, id))}${id === V.me ? ' (you)' : ''}</span>`).join(', ');
  const ready = SEATS.every((s) => V.seats[s] && V.players[V.seats[s]].online);
  const hostControls = `<button class="btn" data-act="start" ${ready ? '' : 'disabled'}>Start game</button>
    <button class="btn ghost" data-act="swap">Swap colors</button>
    ${ready ? '' : '<span class="mute">Both seats need a player online.</span>'}`;
  return `<div class="lobby-top">
      <div style="flex:1 1 280px"><h2>Waiting room</h2>
        ${isHost(V)
    ? `<p class="mute">Your opponent opens this page, enters their name and the room code. The first two people play; anyone else can watch.</p>
        <p class="mute">Keep this tab open: your browser is running the game. If you need to go, click Leave and the game moves to another player’s browser.</p>`
    : `<p class="mute">You’re in. The first two people play; anyone else watches. Waiting for ${esc(nameOf(V, V.host))} to start.</p>`}</div>
      ${inviteBox(V.room, state.local.qr)}
    </div>
    <div class="seats">${seat('R')}${seat('B')}</div>
    <div class="watchers"><b>Watching:</b> ${watching || '<span class="mute">nobody</span>'}</div>
    ${headToHead(V)}${settingsLine(V)}
    ${isHost(V) ? `<div class="actions">${hostControls}</div>` : ''}`;
}

function opening(/** @type {View} */ V) {
  const mine = V.mySeat;
  const first = V.opening.round === 0;
  const cols = V.opening.cols;
  const spots = mine ? cols.map((c) => cellAt(HOME[mine], c)) : [];
  if (!mine) {
    return `${takeOverBar(V)}<h2>Opening cards</h2><p class="mute">Each player places a card face down in their home row. The lower card goes first.</p>
      ${turnClock(V)}${lastMove(V)}${boardView(V)}${hostEnd(V)}`;
  }
  const placed = V.opening.mine;
  const other = V.opening.down[OTHER[mine]];
  const text = placed
    ? `You placed the ${short(placed)} face down. ${other ? '' : `${signal()}Waiting for ${SN[OTHER[mine]]}.`}`
    : first
      ? 'Pick a card to place face down in the middle of your home row. The lower card goes first, and the higher one holds its space.'
      : 'It’s a tie! Pick another card, then click the glowing space on either side of your first card where you want it. The lower card goes first.';
  const selected = state.local.selected;
  const again = !placed && state.local.pending && selected ? ` Tap the space again to place the ${short(selected)} there.` : '';
  return `<h2>${placed ? 'Card placed' : first ? 'Choose your opening card' : 'Tie: choose again'}</h2>
    <p class="mute">${text}${again}</p>${turnClock(V)}${opponentNote(V)}${first ? '' : lastMove(V)}
    ${boardView(V, { openSpots: placed ? [] : spots })}
    <div class="handbar">${handView(V, !placed)}
      ${placed || cols.length !== 1 ? '' : `<button id="placecard" class="btn team s${mine}" data-act="open" data-col="${esc(cols[0])}" ${selected ? '' : 'disabled'}>Place ${selected ? 'the ' + short(selected) : 'a card'} face down</button>`}</div>
    ${hostEnd(V)}`;
}

/** For a seated player: a line when the other seat's player is offline, has left, or the seat is empty. */
function opponentNote(/** @type {View} */ V) {
  const st = V.mySeat && seatState(V, OTHER[V.mySeat]);
  if (!st || st.bot) return '';
  const next = isHost(V)
    ? 'Wait for them, let someone watching take over, or end the game below.'
    : 'Waiting for them to come back, or for someone watching to take over.';
  return `<p class="bad">${st.what}. ${next}</p>`;
}

/** The host can end a game that can't go on (say, a player left for good) and go back to the waiting room. */
const hostEnd = (/** @type {View} */ V) => (isHost(V)
  ? `<div class="actions endgame"><button class="btn ghost sm" data-act="endgame">${armed('endgame') ? 'Sure? End this game' : 'End game'}</button></div>`
  : '');

function play(/** @type {View} */ V) {
  const mine = V.mySeat;
  const myTurn = mine && V.turn === mine;
  const sel = state.local.selected;
  const reach = mine && sel ? legalCells(V.board, mine, rankOf(sel), V.settings.rules) : [];
  const targets = myTurn ? reach : [];
  let title, hint;
  if (!mine) {
    title = `${SN[V.turn]} to play`;
    hint = V.seats[V.turn] ? `${esc(nameOf(V, V.seats[V.turn]))} is choosing a card.` : `${SN[V.turn]}’s seat is empty.`;
  } else if (myTurn) {
    title = 'Your turn';
    hint = !sel
      ? 'Pick a card from your hand to see where it can go.'
      : state.local.pending
        ? `Tap the space again to play the ${short(sel)} there, or tap another glowing space.`
      : targets.length
        ? `The ${short(sel)} can go on any glowing space. Or discard it.`
        : `The ${short(sel)} has nowhere to go. Pick another card, or discard it.`;
  } else {
    title = V.seats[V.turn] ? `${esc(nameOf(V, V.seats[V.turn]))}’s turn` : `${SN[V.turn]}’s turn`;
    hint = !sel
      ? `${signal()}Waiting for ${SN[V.turn]} to play. Pick a card to see where it could go.`
      : `${signal()}Waiting for ${SN[V.turn]}. ${reach.length ? `The ${short(sel)} could go on the outlined spaces, if they stay free.` : `The ${short(sel)} has nowhere to go right now.`}`;
  }
  const away = opponentNote(V);
  const watchBar = !mine ? takeOverBar(V) : '';
  const turnNow = myTurn && state.local.turnFresh;
  return `${watchBar}<h2${turnNow ? ` class="yourturn"${state.local.turnFresh.style}` : ''}>${title}</h2><p class="mute">${hint}</p>${turnClock(V)}${away}${lastMove(V)}
    ${boardView(V, { targets, plans: myTurn ? [] : reach })}
    ${mine ? `<div class="handbar">${handView(V, true, true)}
      ${myTurn ? `<button class="btn ghost" data-act="discard" ${sel ? '' : 'disabled'}>Discard ${sel ? 'the ' + short(sel) : 'a card'}</button>` : ''}</div>` : ''}
    ${hostEnd(V)}`;
}

/**
 * The turn clock, while one is set: main.js updates the [data-countdown] time
 * every quarter second, from when the latest view said it would run out.
 */
function turnClock(/** @type {View} */ V) {
  if (V.turnIn == null || state.turnAt == null) return '';
  const secs = Math.max(0, Math.ceil((state.turnAt - Date.now()) / 1000));
  if (V.phase === 'opening' && V.opening) {
    // both players choose at once: the clock is on whoever hasn't put a card down
    const waiting = SEATS.filter((s) => V.opening.down[s] == null);
    if (!waiting.length) return '';
    const mine = !!V.mySeat && waiting.includes(V.mySeat);
    const who = mine ? 'Place a card within' : `${waiting.map((s) => esc(whoPlays(V, s))).join(' and ')} must place a card within`;
    return `<p class="clock${secs <= 10 ? ' urgent' : ''}" data-countdown role="timer">${who} <b>${clockText(secs)}</b>
      ${mine ? '<small>When time runs out, your middle card is placed for you.</small>' : ''}</p>`;
  }
  if (!V.turn) return '';
  const mine = V.mySeat === V.turn;
  const who = mine ? 'Your turn ends in' : `${esc(whoPlays(V, V.turn))}’s turn ends in`;
  return `<p class="clock${secs <= 10 ? ' urgent' : ''}" data-countdown role="timer">${who} <b>${clockText(secs)}</b>
    ${mine ? '<small>When time runs out, your lowest card is discarded.</small>' : ''}</p>`;
}

/** Someone watching can step in for a player who left, once they've been gone TAKEOVER_AFTER (or at once if they left on purpose). */
function takeOverBar(/** @type {View} */ V) {
  const open = SEATS.filter((s) => seatState(V, s));
  if (!open.length) return '<p class="mute">You’re watching.</p>';
  return `<div class="watchers">${open.map((s) => {
    const st = seatState(V, s);
    return `<span>${seatText(st)}</span>
      ${st.open ? `<button class="btn team sm s${s}" data-act="seat" data-seat="${s}">Take over ${SN[s]}</button>` : ''}`;
  }).join('')}</div>`;
}

function over(/** @type {View} */ V) {
  const w = V.winner;
  const mine = V.final ? SEATS.find((s) => V.final[s] === V.me) : V.mySeat; // the color you played, even if seats changed since
  const title = w === 'draw' ? 'It’s a draw' : mine === w ? 'You win!' : `${esc(whoPlays(V, w))} wins!`;
  const lost = mine && w !== 'draw' && mine !== w;
  const hostControls = `<button class="btn" data-act="again">Play again</button>
    <button class="btn ghost" data-act="swapagain">Swap colors and play again</button>
    <button class="btn ghost" data-act="reset">Back to the waiting room</button>`;
  const rematch = rematchLine(V);
  return `<div class="banner ${w === 'draw' ? '' : 's' + esc(w)}">${mine && mine === w ? confetti() : ''}<h2>${title}</h2>${lost ? '<p class="lost">You lost.</p>' : ''}<p>${esc(V.reason)}</p>
      ${V.underdog ? '<span class="underdog">Underdog finish: won on a 2 or a 3!</span>' : ''}</div>
    ${headToHead(V)}${lastMove(V)}
    ${boardView(V)}
    ${nextSeats(V)}
    ${rematch && (V.mySeat && !isHost(V)) ? `<div class="actions">${rematch}</div>` : `<div class="actions">${isHost(V) ? hostControls : `<p class="mute">${esc(nameOf(V, V.host))} can start another game.</p>`}${rematch}</div>`}`;
}

/** After a game: anyone can sit in an empty seat, or one whose player is offline, for the next game. */
function nextSeats(/** @type {View} */ V) {
  const buttons = SEATS.filter((s) => V.seats[s] !== V.me).map((s) => {
    const st = seatState(V, s);
    if (!st) return '';
    return `<span>${st.what}.</span><button class="btn team sm s${s}" data-act="seat" data-seat="${s}">Play ${SN[s]} next game</button>`;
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
  const turn = inGame && p.seat && V.turn === p.seat;
  return `<li><i class="dot${p.online ? ' on' : ''}" title="${p.online ? 'Online' : 'Offline'}"></i>
    <span class="who"><span class="pn">${esc(p.name)}</span>${p.bot ? `<em>bot · ${(LEVEL_NAMES[p.level] || 'Medium').toLowerCase()}</em>` : ''}${id === V.me ? '<em>you</em>' : ''}${id === V.host ? '<em>host</em>' : ''}
      ${turn ? '<em class="hl">to play</em>' : ''}${p.online ? '' : '<em>offline</em>'}</span>
    ${actions ? `<span class="acts">${actions}</span>` : ''}</li>`;
}

function playersCard(/** @type {View} */ V) {
  const groups = SEATS.map((s) => `<div class="pgroup s${s}"><h4><span class="sw"></span>${SN[s]}</h4>
    <ul class="ppl">${V.seats[s] ? playerItem(V, V.seats[s]) : '<li class="mute">Empty seat</li>'}</ul></div>`);
  if (V.watchers.length) groups.push(`<div class="pgroup"><h4>Watching</h4><ul class="ppl">${V.watchers.map((id) => playerItem(V, id)).join('')}</ul></div>`);
  return `<section class="card"><h3 class="ct">Players</h3>${groups.join('')}</section>`;
}

// Quick reactions: each posts its emoji to the chat.
export const REACTIONS = [['👏', 'Applause'], ['😮', 'Wow'], ['😂', 'Ha'], ['🔥', 'On fire'], ['😬', 'Yikes'], ['👍', 'Nice one']];

function chat(/** @type {View} */ V, L) {
  const messages = V.chat.map((m) => {
    const p = V.players[m.from];
    return `<p class="msg${p?.seat ? ' s' + esc(p.seat) : ''}"><b>${esc(p ? p.name : 'Someone')}</b> ${esc(m.text)}</p>`;
  }).join('');
  return `<section class="card chat"><h3 class="ct">Chat</h3>
    <div id="chatlog" class="chatlog">${messages || '<p class="mute">Everyone in the room can read this.</p>'}</div>
    <div class="reacts" role="group" aria-label="Quick reactions">${REACTIONS.map(([e, label]) => `<button class="react" type="button" data-act="react" data-emoji="${e}" aria-label="Send ${label} (${e})" title="${label}">${e}</button>`).join('')}</div>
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
  <li>When both run out of cards, most spaces wins.${V.settings.tiebreak ? ' On a tie, most spaces linked to home, then fewest discards.' : ''}</li></ol></section>`;

const prefs = () =>
  `<div class="prefs"><button class="btn ghost sm" data-act="confirm" aria-pressed="${confirmOn()}" title="Tap a space twice to play there, so a slip of the finger doesn’t play a card">Confirm moves: ${confirmOn() ? 'on' : 'off'}</button>
    <button class="btn ghost sm" data-act="sound" aria-pressed="${soundOn()}">${soundOn() ? 'Sound on' : 'Sound off'}</button></div>`;

/** The tab's title: what's happening, so a glance at the tab says whether it's your move. Plain text. */
export function pageTitle(/** @type {View | null} */ V) {
  const t = (what) => `${what} · Outrank`;
  if (!V) return 'Outrank';
  if (V.phase === 'lobby') return t('Waiting room');
  if (V.phase === 'opening') return t('Opening cards');
  if (V.phase === 'play') return t(V.mySeat && V.turn === V.mySeat ? 'Your turn' : `${whoPlays(V, V.turn)}’s turn`);
  const mine = V.final ? SEATS.find((s) => V.final[s] === V.me) : V.mySeat;
  return t(mine && V.winner === mine ? 'You win!' : 'Game over');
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
    return;
  }
  if (!game.hidden && held()) return; // a word is still being typed: catch up after
  landing.hidden = true;
  foot.hidden = true;
  game.hidden = false;

  if (L.selected && !(V.hand || []).includes(L.selected)) L.selected = null; // played, discarded or placed
  if (L.pending && !pendingStillGood(V, L)) L.pending = null;
  // a new phase closes any pile left open, so it can't pop up again by itself in a later game
  if (L.pilePhase !== undefined && L.pilePhase !== V.phase) L.pile = null;
  L.pilePhase = V.phase;
  // each new deal counts as a new game, so numbers from the last one don't pop (see bump)
  if (V.phase === 'opening' && L.gamePhase !== 'opening') L.game = (L.game || 0) + 1;
  L.gamePhase = V.phase;
  L.game = L.game || 0;
  // what just happened, each animated once and carried on across rebuilds (fresh() in dom.js)
  L.moveFresh = fresh(L, 'move', V.last ? JSON.stringify(V.last) : '', { ms: 1400 });
  L.turnFresh = fresh(L, 'turn', `${V.phase}:${V.turn}`, { ms: 1200 });

  const focus = rememberFocus();
  const log = $('#chatlog');
  const chatAtBottom = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 60;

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
  announce($('#game .panel h2')?.textContent);
  const newLog = $('#chatlog');
  if (newLog && chatAtBottom) newLog.scrollTop = newLog.scrollHeight;
  if (arrive && arrive.age === 0 && V.phase === 'over') countUp();
}

/** Whether a move waiting for its second tap (confirm moves) can still be made as it is. */
function pendingStillGood(/** @type {View} */ V, L) {
  const { card, cell } = L.pending;
  if (card !== L.selected || !V.mySeat || !(V.hand || []).includes(card)) return false;
  if (V.phase === 'play') return V.turn === V.mySeat && legalCells(V.board, V.mySeat, rankOf(card), V.settings.rules).includes(cell);
  if (V.phase === 'opening') return !V.opening.mine && V.opening.cols.some((c) => cellAt(HOME[V.mySeat], c) === cell);
  return false;
}
