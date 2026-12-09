// Rendering for Outrank. render() rebuilds the game screen from state.view
// (what this player may see, from viewFor in rules.js) and keeps typing,
// focus and the chat scroll position intact across rebuilds.
// Anything another player typed (names, chat) goes through esc() first.
import {
  SEATS, OTHER, SEAT_NAMES as SN, SIZE, HAND, HOME, TAKEOVER_AFTER, legalCells, linked, cellAt, rankOf, suitOf, rankName, cardName, SUIT_SYMBOLS,
} from './rules.js';
import { local, load } from '../../common/storage.js';
import { soundOn } from '../../common/sound.js';
import { rememberFocus, restoreFocus, announce, holdWhileBusy } from '../../common/dom.js';
import { KEYS } from './keys.js';

export const state = {
  view: null, // the latest view; null shows the landing page
  status: '', // connection banner text, '' when all is well
  local: {}, // this tab only: the selected card, unsent chat, button confirmations, animation memory
};

const $ = (s) => document.querySelector(s);
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);

const nameOf = (V, id) => V.players[id]?.name || 'Someone';
const isHost = (V) => V.host === V.me;
const armed = (key) => {
  const arm = state.local.arm;
  return !!arm && arm.key === key && Date.now() - arm.at < 3000;
};
const SIGNAL = '<span class="sig" aria-hidden="true">●</span>';

/** A playing card face. */
function face(card, extra = '') {
  const red = suitOf(card) === 'h' || suitOf(card) === 'd';
  return `<span class="pc ${red ? 'r' : 'k'} ${extra}">${rankName(rankOf(card))}<i>${SUIT_SYMBOLS[suitOf(card)]}</i></span>`;
}
const back = () => '<span class="pc back"></span>';
const short = (card) => rankName(rankOf(card)) + SUIT_SYMBOLS[suitOf(card)];

/** Who sat in a seat: during play the current player; after a game, whoever played it. */
const seatId = (V, seat) => (V.phase === 'over' && V.final ? V.final[seat] : V.seats[seat]);

/** "You", a name, or the color, for status lines. */
function seatPlayer(V, seat) {
  const id = seatId(V, seat);
  if (id && id === V.me) return 'You';
  const name = V.players[id]?.name || (V.phase === 'over' && V.final?.names?.[seat]);
  return name ? esc(name) : SN[seat];
}

// ---------------------------------------------------------------- header

function header(V) {
  const score = (s) => {
    const c = V.counts[s];
    const left = c.hand + c.deck;
    const who = V.seats[s] ? esc(nameOf(V, V.seats[s])) : 'empty seat';
    return `<div class="score s${s}${V.turn === s ? ' turn' : ''}"><span class="sw"></span>
      <span><b>${SN[s]}</b> <small>${who}${V.seats[s] === V.me ? ' (you)' : ''}</small></span>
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
function boardView(V, { targets = [], openSpots = [], plans = [] } = {}) {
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
    let content = '';
    let what = 'empty';
    if (top) {
      content = face(top.card) + (top.depth > 1 ? `<span class="depth" title="${esc(top.depth)} cards here">×${esc(top.depth)}</span>` : '');
      what = `${cardName(top.card)}, ${SN[top.seat] || ''}${top.depth > 1 ? `, ${esc(top.depth)} cards stacked` : ''}${cut ? ', cut off from home' : ''}`;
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
    return `<div class="${cls}${plan}" role="img" aria-label="${place}: ${what}${plan ? `. The ${cardName(sel)} could go here` : ''}"${top ? ` title="${cardName(top.card)}${cut ? ': cut off from home' : ''}"` : ''}>${content}</div>`;
  });
  const label = (s, where) => `<div class="rowlabel s${s}"><span class="sw"></span>${SN[s]}’s home row${V.seats[s] === V.me ? ' (yours)' : ''} ${where}</div>`;
  return `<div class="boardwrap">${label(OTHER[bottom], '')}<div class="grid" role="group" aria-label="Board, ${SN[OTHER[bottom]]}’s home row at the top">${cells.join('')}</div>${label(bottom, '')}</div>`;
}

/** Your hand. In play, the selected card is raised; pick one to see where it can go. */
function handView(V, selectable) {
  const sel = state.local.selected;
  const cards = V.hand.map((c) => `<button class="hcard" data-card="${esc(c)}" aria-pressed="${c === sel}" aria-label="${cardName(c)}"${selectable ? '' : ' disabled'}>${face(c)}</button>`);
  for (let i = V.hand.length; i < HAND; i++) cards.push('<span class="hcard none" aria-hidden="true"><span class="pc"></span></span>');
  return `<div class="hand" role="group" aria-label="Your hand">${cards.join('')}</div>`;
}

function lastMove(V) {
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

function lobby(V) {
  const seat = (s) => {
    const id = V.seats[s];
    const mine = id === V.me;
    let action = '';
    if (!id) action = `<button class="btn team" data-act="seat" data-seat="${s}">Play ${SN[s]}</button>`;
    else if (mine) action = '<button class="btn ghost sm" data-act="watch">Watch instead</button>';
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

function opening(V) {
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
    <p class="mute">${text}</p>${first ? '' : lastMove(V)}
    ${boardView(V, { openSpots: placed ? [] : spots })}
    <div class="handbar">${handView(V, !placed)}
      ${placed || cols.length !== 1 ? '' : `<button class="btn team s${mine}" data-act="open" data-col="${esc(cols[0])}" ${selected ? '' : 'disabled'}>Place ${selected ? 'the ' + short(selected) : 'a card'} face down</button>`}</div>
    ${hostEnd(V)}`;
}

/** The host can end a game that can't go on (say, a player left for good) and go back to the waiting room. */
const hostEnd = (V) => (isHost(V)
  ? `<div class="actions endgame"><button class="btn ghost sm" data-act="endgame">${armed('endgame') ? 'Sure? End this game' : 'End game'}</button></div>`
  : '');

function play(V) {
  const mine = V.mySeat;
  const myTurn = mine && V.turn === mine;
  const sel = state.local.selected;
  const reach = mine && sel ? legalCells(V.board, mine, rankOf(sel)) : [];
  const targets = myTurn ? reach : [];
  let title, hint;
  if (!mine) {
    title = `${SN[V.turn]} to play`;
    hint = `${esc(nameOf(V, V.seats[V.turn]))} is choosing a card.`;
  } else if (myTurn) {
    title = 'Your turn';
    hint = !sel
      ? 'Pick a card from your hand to see where it can go.'
      : targets.length
        ? `The ${short(sel)} can go on any glowing space. Or discard it.`
        : `The ${short(sel)} has nowhere to go. Pick another card, or discard it.`;
  } else {
    title = `${esc(nameOf(V, V.seats[V.turn]))}’s turn`;
    hint = !sel
      ? `${SIGNAL} Waiting for ${SN[V.turn]} to play. Pick a card to see where it could go.`
      : `${SIGNAL} Waiting for ${SN[V.turn]}. ${reach.length ? `The ${short(sel)} could go on the outlined spaces, if they stay free.` : `The ${short(sel)} has nowhere to go right now.`}`;
  }
  const opponentGone = mine && V.seats[OTHER[mine]] && !V.players[V.seats[OTHER[mine]]]?.online;
  const away = opponentGone ? `<p class="bad">${esc(nameOf(V, V.seats[OTHER[mine]]))} is offline. ${isHost(V) ? 'Wait for them, or end the game below.' : 'Waiting for them to come back.'}</p>` : '';
  const watchBar = !mine ? takeOverBar(V) : '';
  return `${watchBar}<h2>${title}</h2><p class="mute">${hint}</p>${away}${lastMove(V)}
    ${boardView(V, { targets, plans: myTurn ? [] : reach })}
    ${mine ? `<div class="handbar">${handView(V, true)}
      ${myTurn ? `<button class="btn ghost" data-act="discard" ${sel ? '' : 'disabled'}>Discard ${sel ? 'the ' + short(sel) : 'a card'}</button>` : ''}</div>` : ''}
    ${hostEnd(V)}`;
}

/** Someone watching can step in for a player who left (once they've been gone a little while). */
function takeOverBar(V) {
  const open = SEATS.filter((s) => !V.seats[s] || !V.players[V.seats[s]]?.online);
  if (!open.length) return '<p class="mute">You’re watching.</p>';
  const wait = Math.round(TAKEOVER_AFTER / 1000);
  return `<div class="watchers">${open.map((s) => `<span>${V.seats[s] ? `${esc(nameOf(V, V.seats[s]))} is offline. If they’re gone ${wait} seconds, you can take over.` : SN[s] + '’s seat is empty.'}</span>
    <button class="btn team sm s${s}" data-act="seat" data-seat="${s}">Take over ${SN[s]}</button>`).join('')}</div>`;
}

function over(V) {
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
    <div class="actions">${isHost(V) ? hostControls : `<p class="mute">${esc(nameOf(V, V.host))} can start another game.</p>`}</div>`;
}

const PHASES = { lobby, opening, play, over };

// ---------------------------------------------------------------- side column

function playerItem(V, id) {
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

function playersCard(V) {
  const groups = SEATS.map((s) => `<div class="pgroup s${s}"><h4><span class="sw"></span>${SN[s]}</h4>
    <ul class="ppl">${V.seats[s] ? playerItem(V, V.seats[s]) : '<li class="mute">Empty seat</li>'}</ul></div>`);
  if (V.watchers.length) groups.push(`<div class="pgroup"><h4>Watching</h4><ul class="ppl">${V.watchers.map((id) => playerItem(V, id)).join('')}</ul></div>`);
  return `<section class="card"><h3 class="ct">Players</h3>${groups.join('')}</section>`;
}

function chat(V, L) {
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

function scoreboard(V) {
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
  <li>Draw back up to three cards.</li>
  <li>Play one on an empty space or on a lower card, yours or theirs.</li>
  <li>It must sit in your home row or next to a space you hold that links home. Not diagonally.</li>
  <li>Or discard a card instead.</li>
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

  restoreFocus(focus);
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
