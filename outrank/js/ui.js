// Rendering for Outrank. render() rebuilds the game screen from state.view
// (what this player may see, from viewFor in rules.js) and keeps typing,
// focus and the chat scroll position intact across rebuilds.
// Anything another player typed (names, chat) goes through esc() first.
import {
  SEATS, OTHER, SEAT_NAMES as SN, SIZE, HAND, HOME, legalCells, linked, cellAt, rankOf, suitOf, rankName, cardName, cardLabel, SUIT_SYMBOLS,
} from './rules.js';
import { local, load } from '../../common/storage.js';
import { soundOn } from '../../common/sound.js';
import { rememberFocus, restoreFocus, announce, holdWhileBusy, coerceView } from '../../common/dom.js';
import { KEYS } from './keys.js';

/** @import { View, PageState } from './types.d.ts' */
/** @type {PageState} */
export const state = {
  view: null, // the latest view; null shows the landing page
  status: '', // connection banner text, '' when all is well
  viewAt: 0, // when the latest view arrived, on this device's clock (for waits counted from it)
  local: {}, // this tab only: the selected card, unsent chat, button confirmations, animation memory
};

const $ = (s) => document.querySelector(s);
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);

const nameOf = (/** @type {View} */ V, id) => V.players[id]?.name || 'Someone';
const isHost = (/** @type {View} */ V) => V.host === V.me;
const armed = (key) => {
  const arm = state.local.arm;
  return !!arm && arm.key === key && Date.now() - arm.at < 3000;
};
const SIGNAL = '<span class="sig" aria-hidden="true">●</span>';

// What the fields of a view may hold, so a doctored view can't put markup on the page or break it (see coerceView).
export const VIEW_SHAPE = {
  numbers: ['depth', 'held', 'deck', 'discards', 'cell', 'round', 'cols', 'games', 'draws', 'won', 'played', 'spaces', 'ts', 'wait'],
  oneOf: { seat: SEATS, mySeat: SEATS, turn: SEATS, winner: [...SEATS, 'draw'], phase: ['lobby', 'opening', 'play', 'over'], kind: ['open', 'play', 'discard'] },
  text: ['room', 'host', 'me', 'name', 'watchers', 'hand', 'mine', 'reason', 'card', 'took', 'from', 'text', 'R', 'B'],
  flags: ['online', 'left', 'underdog'],
  maps: ['players', 'seats', 'counts', 'down', 'spaces', 'cards', 'names'],
  groups: ['board', 'opening', 'last', 'final', 'stats', 'chat', 'under'],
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
  if (v.last) {
    for (const k of ['card', 'took']) if (k in v.last) v.last[k] = realCard(v.last[k]);
    if (v.last.cards) for (const s of SEATS) v.last.cards[s] = realCard(v.last.cards[s]);
  }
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

/** Who sat in a seat: during play the current player; after a game, whoever played it. */
const seatId = (/** @type {View} */ V, seat) => (V.phase === 'over' && V.final ? V.final[seat] : V.seats[seat]);

/** "You", a name, or the color, for status lines. */
function seatPlayer(/** @type {View} */ V, seat) {
  const id = seatId(V, seat);
  if (id && id === V.me) return 'You';
  const name = V.players[id]?.name || (V.phase === 'over' && V.final?.names?.[seat]);
  return name ? esc(name) : SN[seat];
}

// ---------------------------------------------------------------- header

function header(/** @type {View} */ V) {
  const score = (s) => {
    const c = V.counts[s];
    const left = c.held + c.deck;
    const id = seatId(V, s); // after a game, whoever played that color, even if they've gone
    const name = V.players[id]?.name || (V.phase === 'over' && V.final?.names?.[s]);
    const who = name ? esc(name) : 'empty seat';
    return `<div class="score s${s}${V.turn === s ? ' turn' : ''}"><span class="sw"></span>
      <span><b>${SN[s]}</b> <small>${who}${id && id === V.me ? ' (you)' : ''}</small></span>
      ${V.phase === 'lobby' ? '' : `<b class="n" title="Spaces held">${esc(V.spaces[s])}</b><small>spaces · ${esc(left)} card${left === 1 ? '' : 's'} left</small>`}</div>`;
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
  const order = [...Array(SIZE * SIZE).keys()];
  if (flip) order.reverse();
  const fresh = state.local.freshMove; // the last move lands with an animation once, not on every rebuild
  const cells = order.map((i, n) => {
    const row = Math.floor(i / SIZE);
    const home = row === HOME.R ? ' homeR' : row === HOME.B ? ' homeB' : '';
    const top = V.board[i];
    const isLast = V.last && V.last.kind === 'play' && V.last.cell === i;
    const cut = top && !live[top.seat]?.has(i);
    const under = top?.under || [];
    let content = '';
    let what = 'empty';
    if (top) {
      // a pile shows the card just under the top one, and how many more are below that
      const peek = under.length ? `<span class="under" aria-hidden="true">${miniCard(under[0].card)}${under.length > 1 ? ` +${under.length - 1}` : ''}</span>` : '';
      content = face(top.card) + peek;
      what = `${cardName(top.card)}, ${SN[top.seat] || ''}${under.length ? `, on top of ${under.map((u) => cardName(u.card)).join(', ')}` : ''}${cut ? ', cut off from home' : ''}`;
    }
    for (const s of SEATS) {
      const down = V.opening?.down[s];
      if (down != null && i === cellAt(HOME[s], down) && !top) {
        content = back(); // face down until both are in
        what = `${SN[s]}’s face-down card`;
      }
    }
    const place = `Row ${Math.floor(n / SIZE) + 1}, column ${(n % SIZE) + 1}`;
    const cls = `cell${home}${isLast ? ' last' : ''}${isLast && fresh ? ' fresh' : ''}${cut ? ' cut' : ''}`;
    if (sel && targets.includes(i)) {
      return `<button class="${cls} can" data-cell="${i}" aria-label="Play ${cardName(sel)} here. ${place}: ${what}">${content}</button>`;
    }
    if (sel && openSpots.includes(i)) {
      return `<button class="${cls} can" data-act="open" data-col="${i % SIZE}" aria-label="Place ${cardName(sel)} face down here. ${place}">${content}</button>`;
    }
    const plan = sel && plans.includes(i) ? ' plan' : '';
    const planText = plan ? `. The ${cardName(sel)} could go here` : '';
    if (under.length) {
      // a pile: click it to see every card in it
      const open = state.local.pile === i;
      return `<button class="${cls}${plan} stack" data-act="pile" data-pile="${i}" aria-pressed="${open}" aria-label="${place}: ${what}${planText}. Show the pile" title="${cardName(top.card)} on top of ${under.length === 1 ? 'one card' : under.length + ' cards'}. Click to see them">${content}</button>`;
    }
    return `<div class="${cls}${plan}" role="img" aria-label="${place}: ${what}${planText}"${top ? ` title="${cardName(top.card)}${cut ? ': cut off from home' : ''}"` : ''}>${content}</div>`;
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
  const sel = state.local.selected;
  const cards = V.hand.map((c) => {
    const stuck = dim && !!V.mySeat && !legalCells(V.board, V.mySeat, rankOf(c)).length;
    return `<button class="hcard${stuck ? ' stuck' : ''}" data-card="${esc(c)}" aria-pressed="${c === sel}" aria-label="${cardName(c)}${stuck ? ', nowhere to go' : ''}"${selectable ? '' : ' disabled'}>${face(c)}</button>`;
  });
  for (let i = V.hand.length; i < HAND; i++) cards.push('<span class="hcard none" aria-hidden="true"><span class="pc"></span></span>');
  return `<div class="hand" role="group" aria-label="Your hand">${cards.join('')}</div>`;
}

function lastMove(/** @type {View} */ V) {
  const L = V.last;
  if (!L) return '';
  if (L.kind === 'open') {
    const tie = rankOf(L.cards.R) === rankOf(L.cards.B);
    const after = !tie ? '' : V.phase === 'opening' ? ' A tie, so both go again.' : ` Another tie with no room left, so a coin toss picked ${SN[V.turn] || 'who starts'}.`;
    return `<p class="lastmove mute">Opening cards: Red ${short(L.cards.R)}, Black ${short(L.cards.B)}.${after}</p>`;
  }
  const who = seatPlayer(V, L.seat);
  if (L.kind === 'discard') return `<p class="lastmove mute">${who} discarded ${L.card ? 'the ' + short(L.card) : 'a card'}.</p>`;
  const took = L.took ? `, taking ${seatId(V, OTHER[L.seat]) === V.me ? 'your' : SN[OTHER[L.seat]] + '’s'} ${short(L.took)}` : '';
  return `<p class="lastmove mute">${who} played the ${short(L.card)}${took}.</p>`;
}

// ---------------------------------------------------------------- phases

function lobby(/** @type {View} */ V) {
  const seat = (s) => {
    const id = V.seats[s];
    const mine = id === V.me;
    let action = '';
    if (!id) action = `<button class="btn team" data-act="seat" data-seat="${s}">Play ${SN[s]}</button>`;
    else if (mine) action = '<button class="btn ghost sm" data-act="watch">Watch instead</button>';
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
        <p class="mute">Your opponent opens this page, enters their name and the room code. The first two people play; anyone else can watch.</p>
        ${isHost(V) ? '<p class="mute">Keep this tab open: your browser is running the game. If you need to go, click Leave and the game moves to another player’s browser.</p>' : ''}</div>
      <div class="codebox"><span>Room code</span><b>${esc(V.room)}</b><button class="btn sm" data-act="copy">Copy invite link</button></div>
    </div>
    <div class="seats">${seat('R')}${seat('B')}</div>
    <div class="watchers"><b>Watching:</b> ${watching || '<span class="mute">nobody</span>'}</div>
    <div class="actions">${isHost(V) ? hostControls : `<p class="mute">Waiting for ${esc(nameOf(V, V.host))} to start the game.</p>`}</div>`;
}

function opening(/** @type {View} */ V) {
  const mine = V.mySeat;
  const first = V.opening.round === 0;
  const cols = V.opening.cols;
  const spots = mine ? cols.map((c) => cellAt(HOME[mine], c)) : [];
  if (!mine) {
    return `${takeOverBar(V)}<h2>Opening cards</h2><p class="mute">Each player places a card face down in their home row. The lower card goes first.</p>
      ${lastMove(V)}${boardView(V)}${hostEnd(V)}`;
  }
  const placed = V.opening.mine;
  const other = V.opening.down[OTHER[mine]];
  const text = placed
    ? `You placed the ${short(placed)} face down. ${other ? '' : `${SIGNAL} Waiting for ${SN[OTHER[mine]]}.`}`
    : first
      ? 'Pick a card to place face down in the middle of your home row. The lower card goes first, and the higher one holds its space.'
      : 'It’s a tie! Pick another card, then click the glowing space on either side of your first card where you want it. The lower card goes first.';
  const selected = state.local.selected;
  return `<h2>${placed ? 'Card placed' : first ? 'Choose your opening card' : 'Tie: choose again'}</h2>
    <p class="mute">${text}</p>${opponentNote(V)}${first ? '' : lastMove(V)}
    ${boardView(V, { openSpots: placed ? [] : spots })}
    <div class="handbar">${handView(V, !placed)}
      ${placed || cols.length !== 1 ? '' : `<button id="placecard" class="btn team s${mine}" data-act="open" data-col="${esc(cols[0])}" ${selected ? '' : 'disabled'}>Place ${selected ? 'the ' + short(selected) : 'a card'} face down</button>`}</div>
    ${hostEnd(V)}`;
}

/** For a seated player: a line when the other seat's player is offline, has left, or the seat is empty. */
function opponentNote(/** @type {View} */ V) {
  const st = V.mySeat && seatState(V, OTHER[V.mySeat]);
  if (!st) return '';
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
  const reach = mine && sel ? legalCells(V.board, mine, rankOf(sel)) : [];
  const targets = myTurn ? reach : [];
  let title, hint;
  if (!mine) {
    title = `${SN[V.turn]} to play`;
    hint = V.seats[V.turn] ? `${esc(nameOf(V, V.seats[V.turn]))} is choosing a card.` : `${SN[V.turn]}’s seat is empty.`;
  } else if (myTurn) {
    title = 'Your turn';
    hint = !sel
      ? 'Pick a card from your hand to see where it can go.'
      : targets.length
        ? `The ${short(sel)} can go on any glowing space. Or discard it.`
        : `The ${short(sel)} has nowhere to go. Pick another card, or discard it.`;
  } else {
    title = V.seats[V.turn] ? `${esc(nameOf(V, V.seats[V.turn]))}’s turn` : `${SN[V.turn]}’s turn`;
    hint = !sel
      ? `${SIGNAL} Waiting for ${SN[V.turn]} to play. Pick a card to see where it could go.`
      : `${SIGNAL} Waiting for ${SN[V.turn]}. ${reach.length ? `The ${short(sel)} could go on the outlined spaces, if they stay free.` : `The ${short(sel)} has nowhere to go right now.`}`;
  }
  const away = opponentNote(V);
  const watchBar = !mine ? takeOverBar(V) : '';
  return `${watchBar}<h2>${title}</h2><p class="mute">${hint}</p>${away}${lastMove(V)}
    ${boardView(V, { targets, plans: myTurn ? [] : reach })}
    ${mine ? `<div class="handbar">${handView(V, true, true)}
      ${myTurn ? `<button class="btn ghost" data-act="discard" ${sel ? '' : 'disabled'}>Discard ${sel ? 'the ' + short(sel) : 'a card'}</button>` : ''}</div>` : ''}
    ${hostEnd(V)}`;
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
  const title = w === 'draw' ? 'It’s a draw' : mine === w ? 'You win!' : `${SN[w]} wins!`;
  const hostControls = `<button class="btn" data-act="again">Play again</button>
    <button class="btn ghost" data-act="swapagain">Swap colors and play again</button>
    <button class="btn ghost" data-act="reset">Back to the waiting room</button>`;
  return `<div class="banner ${w === 'draw' ? '' : 's' + esc(w)}"><h2>${title}</h2><p>${esc(V.reason)}</p>
      ${V.underdog ? '<span class="underdog">Underdog finish: won on a 2 or a 3!</span>' : ''}</div>
    ${lastMove(V)}
    ${boardView(V)}
    ${nextSeats(V)}
    <div class="actions">${isHost(V) ? hostControls : `<p class="mute">${esc(nameOf(V, V.host))} can start another game.</p>`}</div>`;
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
  const canHost = isHost(V) && id !== V.me && p.online;
  const actions = [
    canHost ? `<button class="x" data-act="handoff" data-id="${esc(id)}" title="Move the game to ${esc(p.name)}’s browser">${armed('handoff:' + id) ? 'Sure? Make host' : 'Make host'}</button>` : '',
    canRemove ? `<button class="x" data-act="kick" data-id="${esc(id)}" title="Remove ${esc(p.name)} from the room">${armed('kick:' + id) ? 'Sure? Remove' : 'Remove'}</button>` : '',
  ].join('');
  const turn = inGame && p.seat && V.turn === p.seat;
  return `<li><i class="dot${p.online ? ' on' : ''}" title="${p.online ? 'Online' : 'Offline'}"></i>
    <span class="who"><span class="pn">${esc(p.name)}</span>${id === V.me ? '<em>you</em>' : ''}${id === V.host ? '<em>host</em>' : ''}
      ${turn ? '<em class="hl">to play</em>' : ''}${p.online ? '' : '<em>offline</em>'}</span>
    ${actions ? `<span class="acts">${actions}</span>` : ''}</li>`;
}

function playersCard(/** @type {View} */ V) {
  const groups = SEATS.map((s) => `<div class="pgroup s${s}"><h4><span class="sw"></span>${SN[s]}</h4>
    <ul class="ppl">${V.seats[s] ? playerItem(V, V.seats[s]) : '<li class="mute">Empty seat</li>'}</ul></div>`);
  if (V.watchers.length) groups.push(`<div class="pgroup"><h4>Watching</h4><ul class="ppl">${V.watchers.map((id) => playerItem(V, id)).join('')}</ul></div>`);
  return `<section class="card"><h3 class="ct">Players</h3>${groups.join('')}</section>`;
}

function chat(/** @type {View} */ V, L) {
  const messages = V.chat.map((m) => {
    const p = V.players[m.from];
    return `<p class="msg${p?.seat ? ' s' + esc(p.seat) : ''}"><b>${esc(p ? p.name : 'Someone')}</b> ${esc(m.text)}</p>`;
  }).join('');
  return `<section class="card chat"><h3 class="ct">Chat</h3>
    <div id="chatlog" class="chatlog">${messages || '<p class="mute">Everyone in the room can read this.</p>'}</div>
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

const HOW_TO = `<section class="card howto"><h3 class="ct">How a turn works</h3><ol>
  <li>Play a card on an empty space or on a lower card, yours or theirs.</li>
  <li>It must sit in your home row or next to a space you hold that links home. Not diagonally.</li>
  <li>Or discard a card instead.</li>
  <li>Then draw back up to three, so you can plan your next move while the other player takes theirs.</li>
  <li>When both run out of cards, most spaces wins.</li></ol></section>`;

const prefs = () =>
  `<div class="prefs"><button class="btn ghost sm" data-act="sound" aria-pressed="${soundOn()}">${soundOn() ? 'Sound on' : 'Sound off'}</button></div>`;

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
  const move = V.last ? JSON.stringify(V.last) : '';
  L.freshMove = L.lastMoveKey !== undefined && move !== L.lastMoveKey;
  L.lastMoveKey = move;

  const focus = rememberFocus();
  const log = $('#chatlog');
  const chatAtBottom = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 60;

  const step = `${V.phase}:${V.mySeat}`;
  const entering = L.step !== step;
  L.step = step;

  const main = PHASES[V.phase](V);
  const side = chat(V, L) + playersCard(V) + (V.phase === 'lobby' || V.phase === 'over' ? scoreboard(V) : '') + (V.phase === 'lobby' ? HOW_TO : '') + prefs();
  const tint = V.mySeat ? ' s' + V.mySeat : '';
  game.innerHTML = `${header(V)}<main class="wrap">
    <div class="mainc"><section class="panel${tint}${entering ? ' arrive' : ''}">${main}</section></div>
    <aside class="side">${side}</aside></main>`;

  // a played card's space or a placed card's button is gone: move on to your hand, or the next button
  restoreFocus(focus, '#game .hand button.hcard:not([disabled]), #game .panel .actions button:not([disabled])');
  announce($('#game .panel h2')?.textContent);
  const newLog = $('#chatlog');
  if (newLog && chatAtBottom) newLog.scrollTop = newLog.scrollHeight;
}

// ---------------------------------------------------------------- landing helpers

let toastTimer = null;
export function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    t.hidden = true;
  }, 3800);
}

export function showError(msg) {
  const e = $('#err');
  e.textContent = msg || '';
  e.hidden = !msg;
}

export function setHash(code) {
  try {
    if (code) history.replaceState(null, '', '#' + code);
    else history.replaceState(null, '', location.pathname + location.search);
  } catch {
    // ignore
  }
}

export function showRejoin() {
  const last = load(local, KEYS.last);
  const b = $('#rejoin');
  if (last && last.room && last.cid) {
    b.textContent = `Rejoin room ${last.room} as ${last.name}`;
    b.hidden = false;
  } else b.hidden = true;
}
