// Entry point for Outrank: starts the page (common/setup.js does what every
// game does), then handles Outrank's own buttons and forms, and plays sound cues.
import * as net from '../../common/net.js';
import * as rules from './rules.js';
import {
  state, render, cleanView, moveText, clockText, pageTitle, confirmOn, setConfirm, hintFor, keyTargets, keysLive, screenPlace, replayStep, resultFor,
} from './ui.js';
import { toast } from '../../common/page.js';
import { startPage } from '../../common/setup.js';
import { announceMessage } from '../../common/dom.js';
import { getAttention, setTitle } from '../../common/attention.js';
import { newMessages, isReaction } from '../../common/chat.js';
import { noteResult, sawItEnd } from '../../common/records.js';
import { play } from '../../common/sound.js';
import { KEYS } from './keys.js';

/** @type {(s: string) => any} */
const $ = (s) => document.querySelector(s);
const { clean, SEATS, OTHER } = rules;

const { confirmThen } = startPage({
  game: rules,
  idPrefix: 'outrank-v1-',
  keys: KEYS,
  state,
  render,
  cleanView,
  clean,
  title: 'Outrank',
  invitees: 'your opponent',
  onView(before, v) {
    // Each device counts the turn clock down on its own clock, from "ms left" in the view.
    state.turnAt = v && v.turnIn != null ? Date.now() + v.turnIn : null;
    // A seat someone watching may take once a wait is over: redraw then, since the host sends nothing.
    const waits = v ? Object.values(v.players).map((p) => p.wait).filter((w) => w > 0) : [];
    if (waits.length) setTimeout(() => state.view === v && render(), Math.min(...waits) + 50);
    soundsFor(before, v);
    readOutChat(before, v);
    readOutMoves(before, v);
    setTitle(pageTitle(v));
    keepResult(before, v);
  },
});

// ---------------------------------------------------------------- past games

let kept = ''; // the finished game last noted, so each view of the same result doesn't read storage again

/** Notes a finished game this tab saw end in this browser's record of past games (practice games too, marked so). */
function keepResult(before, v) {
  if (!sawItEnd(before, v)) return;
  const r = resultFor(v);
  if (!r || r.key === kept) return;
  kept = r.key;
  noteResult(r);
}

// ---------------------------------------------------------------- sound cues

/** @param {import('./types.d.ts').View} before @param {import('./types.d.ts').View} after */
function soundsFor(before, after) {
  if (!before || !after || before.room !== after.room) return;
  const mine = after.mySeat;
  if (after.phase === 'over' && before.phase !== 'over') {
    const played = after.final ? SEATS.find((s) => after.final[s] === after.me) : mine;
    play(!played || after.winner === 'draw' || after.winner === played ? 'win' : 'lose');
    return;
  }
  const L = after.last;
  const fresh = L && JSON.stringify(L) !== JSON.stringify(before.last);
  if (fresh && (L.kind === 'play' || L.kind === 'discard')) {
    // a player hears a capture as good or bad news; any other move by someone else (every move, watching) is a card put down
    if (L.kind === 'play' && L.took && mine) play(L.seat === mine ? 'good' : 'bad');
    else if (L.seat !== mine) play('card');
  }
  rematchAsked(before, after);
  if (after.phase === 'play' && mine && after.turn === mine && (before.turn !== mine || before.phase !== 'play')) {
    play('turn');
    getAttention('● Your turn');
  }
  if (newMessages(before.chat, after.chat).some((m) => m.from !== after.me)) play('chat');
  if (after.phase === 'lobby' && Object.keys(after.players).length > Object.keys(before.players).length) play('join');
}

/** When the other player (or, for the host, either player) asks for a rematch: a cue, and the tab's title flashes. */
function rematchAsked(before, after) {
  if (after.phase !== 'over' || before.phase !== 'over' || !after.rematch || !before.rematch) return;
  const asking = SEATS.filter((s) => after.rematch[s] && !before.rematch[s] && after.seats[s] && after.seats[s] !== after.me);
  const forMe = after.mySeat ? asking.includes(OTHER[after.mySeat]) : after.host === after.me && asking.length > 0;
  if (!forMe) return;
  play('turn');
  getAttention('● Rematch?');
}

/** Reads the other player's moves (and both opening cards) out to screen readers; someone watching hears every move. */
function readOutMoves(before, after) {
  if (!before || !after || before.room !== after.room) return;
  let seen = before.log.length ? before.log[before.log.length - 1].n : 0;
  if ((after.log.length ? after.log[after.log.length - 1].n : 0) < seen) seen = 0; // a new game numbers its moves from 1
  for (const m of after.log) if (m.n > seen && (!m.seat || m.seat !== after.mySeat)) announceMessage(moveText(after, m, true));
}

/** Reads new chat messages from other people out to screen readers. */
function readOutChat(before, after) {
  if (!before || !after || before.room !== after.room) return;
  for (const m of newMessages(before.chat, after.chat)) {
    if (m.from !== after.me) announceMessage(`${after.players[m.from]?.name || 'Someone'}: ${m.text}`);
  }
}

// ---------------------------------------------------------------- events

const SIMPLE_ACTIONS = ['start', 'swap', 'reset', 'clearStats'];

document.addEventListener('click', (e) => {
  const b = /** @type {HTMLButtonElement | null} */ (/** @type {Element} */ (e.target).closest('[data-act],[data-card],[data-cell]'));
  if (!b || b.disabled) return;
  const L = state.local;
  if (b.dataset.card) {
    L.selected = L.selected === b.dataset.card ? null : b.dataset.card;
    L.pending = null;
    L.keyCell = null;
    render();
    return;
  }
  if (b.dataset.cell) {
    if (!L.selected) return toast('Pick a card from your hand first.');
    const cell = +b.dataset.cell;
    if (!secondTap(cell)) return;
    net.send({ type: 'play', card: L.selected, cell });
    return;
  }
  const a = b.dataset.act;
  if (SIMPLE_ACTIONS.includes(a)) net.send({ type: a });
  else if (a === 'seat') net.send({ type: 'seat', seat: b.dataset.seat });
  else if (a === 'pile') {
    // show the cards in a pile, or hide them again
    const i = +b.dataset.pile;
    L.pile = L.pile === i ? null : i;
    render();
  }
  else if (a === 'watch') net.send({ type: 'seat', seat: null });
  else if (a === 'open') {
    if (!L.selected) return toast('Pick a card from your hand first.');
    // a space on the board waits for its second tap when confirming moves; the Place button below the hand doesn't
    if (b.dataset.spot && !secondTap(+b.dataset.spot)) return;
    net.send({ type: 'open', card: L.selected, col: +b.dataset.col });
  } else if (a === 'discard') {
    if (L.selected) net.send({ type: 'discard', card: L.selected });
  } else if (a === 'again') net.send({ type: 'start' });
  else if (a === 'swapagain') net.send({ type: 'start', swap: true });
  else if (a === 'endgame') confirmThen('endgame', () => net.send({ type: 'reset' }));
  else if (a === 'rematch') net.send({ type: 'rematch', want: b.dataset.want !== '0' });
  else if (a === 'bot') net.send({ type: 'bot', seat: b.dataset.seat });
  else if (a === 'unbot') net.send({ type: 'kick', id: b.dataset.id || rules.BOT_ID });
  else if (a === 'endmatch') confirmThen('endmatch', () => net.send({ type: 'endMatch' }));
  else if (a === 'hint') {
    // what the bot would do in your seat, from your own view: the card is picked, and focus moves to the
    // starred space (or Discard), so Enter plays it there like any other space, not Hint again
    const h = hintFor(state.view);
    if (!h) return;
    Object.assign(L, { hint: h, selected: h.card, pending: null, keyCell: h.cell });
    render();
    $(h.cell == null ? '#game [data-act="discard"]' : `#game [data-cell="${h.cell}"], #game [data-spot="${h.cell}"]`)?.focus();
  } else if (a === 'replay') stepReplay(b.dataset.v);
  else if (a === 'react' && isReaction(b.dataset.emoji)) net.send({ type: 'chat', text: b.dataset.emoji });
  else if (a === 'confirm') {
    setConfirm(!confirmOn());
    L.pending = null;
    render();
  }
});

/**
 * With confirm moves on, the first tap on a space only shows the card there
 * (false: don't play yet); a second tap on the same space plays it (true).
 */
function secondTap(cell) {
  const L = state.local;
  if (!confirmOn()) return true;
  if (L.pending && L.pending.cell === cell && L.pending.card === L.selected) {
    L.pending = null;
    return true;
  }
  L.pending = { card: L.selected, cell };
  render();
  return false;
}

document.addEventListener('change', (e) => {
  const el = /** @type {HTMLSelectElement} */ (e.target);
  if (el.id === 'tiebreak') net.send({ type: 'settings', tiebreak: el.value === '1' });
  else if (el.id === 'rules') net.send({ type: 'settings', rules: el.value });
  else if (el.id === 'turnTimer') net.send({ type: 'settings', timer: +el.value });
  else if (el.id === 'bestOf') net.send({ type: 'settings', bestOf: +el.value });
  else if (el.id.startsWith('botLevel')) net.send({ type: 'bot', id: el.dataset.id, level: el.value });
});

// ---------------------------------------------------------------- turn clock

let lastSecond = null;
setInterval(() => {
  const V = state.view;
  if (!V || state.turnAt == null) return;
  const secs = Math.max(0, Math.ceil((state.turnAt - Date.now()) / 1000));
  for (const el of document.querySelectorAll('[data-countdown]')) {
    el.querySelector('b').textContent = clockText(secs);
    el.classList.toggle('urgent', secs <= 10);
  }
  if (secs !== lastSecond) {
    lastSecond = secs;
    if (secs > 0 && secs <= 5 && onTheClock(V)) play('tick'); // only for the player whose clock it is
  }
}, 250);

/** Whether the clock is on this player: their turn, or an opening card they haven't put down yet. */
function onTheClock(V) {
  if (!V.mySeat) return false;
  if (V.phase === 'opening') return !!V.opening && V.opening.down[V.mySeat] == null;
  return V.phase === 'play' && V.turn === V.mySeat;
}

document.addEventListener('submit', (e) => {
  const f = /** @type {HTMLFormElement} */ (e.target);
  if (f.id === 'chatform') {
    e.preventDefault();
    const input = $('#chatin');
    const text = input.value.trim();
    if (!text) return;
    net.send({ type: 'chat', text });
    state.local.chatin = '';
    input.value = '';
  }
});

// ---------------------------------------------------------------- the replay

/** Steps the replay after a game: 'first', 'prev', 'next' or 'last'. Returns whether it moved. */
function stepReplay(v) {
  const V = state.view;
  if (!V || V.phase !== 'over' || !document.querySelector('#game .replay')) return false;
  const n = V.history.length;
  const k = replayStep(V);
  const to = v === 'first' ? 1 : v === 'last' ? n : v === 'prev' ? k - 1 : v === 'next' ? k + 1 : k;
  if (to < 1 || to > n || to === k) return false;
  state.local.replay = to;
  render();
  announceMessage($('#game .replaytext')?.textContent);
  return true;
}

// ---------------------------------------------------------------- keyboard play

const ARROWS = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

/**
 * The glowing space an arrow key moves to from `from`: the nearest one that
 * way on screen, keeping to the same row or column where it can. The first
 * press starts on the one nearest the middle of your home row.
 */
function nextSpace(V, cells, from, [dr, dc]) {
  if (!cells.includes(from)) {
    const near = (cell) => {
      const [r, c] = screenPlace(V, cell);
      return (rules.SIZE - 1 - r) * 2 + Math.abs(c - (rules.SIZE - 1) / 2);
    };
    return cells.reduce((a, b) => (near(b) < near(a) ? b : a));
  }
  const [r, c] = screenPlace(V, from);
  let best = from, bestScore = Infinity;
  for (const cell of cells) {
    const [r2, c2] = screenPlace(V, cell);
    const along = (r2 - r) * dr + (c2 - c) * dc; // how far it is the way the arrow points
    if (along <= 0) continue;
    const score = along + 2 * Math.abs(dr ? c2 - c : r2 - r);
    if (score < bestScore) [best, bestScore] = [cell, score];
  }
  return best;
}

/** Plays the selected card on a space (or places an opening card), with confirm moves' second tap. */
function playAt(cell) {
  const V = state.view, L = state.local;
  if (!secondTap(cell)) return;
  if (V.phase === 'play') net.send({ type: 'play', card: L.selected, cell });
  else net.send({ type: 'open', card: L.selected, col: cell % rules.SIZE });
}

// On your turn, and while you choose an opening card: 1, 2 and 3 pick a card, the arrow keys move
// between the glowing spaces, Enter plays, D discards and Escape lets go of the card. After a game,
// ← and → step through the replay. Nothing here fires while typing in chat or choosing in a dropdown.
document.addEventListener('keydown', (e) => {
  const V = state.view, L = state.local;
  if (!V || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = /** @type {Element} */ (e.target);
  if (t?.closest?.('input, textarea, select, [contenteditable]')) return;
  if (e.key === 'Escape') {
    if (L.selected || L.pending || L.hint) {
      Object.assign(L, { selected: null, pending: null, hint: null, keyCell: null });
      render();
    }
    return;
  }
  if (V.phase === 'over') {
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && stepReplay(e.key === 'ArrowLeft' ? 'prev' : 'next')) e.preventDefault();
    return;
  }
  if (!keysLive(V)) return;
  if (e.key === '1' || e.key === '2' || e.key === '3') {
    const card = V.hand[+e.key - 1];
    if (!card) return;
    e.preventDefault();
    Object.assign(L, { selected: card, pending: null, keyCell: null });
    render();
  } else if (e.key === 'd' || e.key === 'D') {
    if (V.phase !== 'play' || !L.selected) return;
    e.preventDefault();
    net.send({ type: 'discard', card: L.selected });
  } else if (ARROWS[e.key]) {
    const cells = keyTargets(V);
    if (!cells.length) return;
    e.preventDefault();
    const cell = nextSpace(V, cells, L.keyCell, ARROWS[e.key]);
    L.keyCell = cell;
    // with confirm moves on, the space the arrows reach is the first tap: Enter there is the second
    if (confirmOn()) {
      L.pending = { card: L.selected, cell };
      render();
    }
    $(`#game [data-cell="${cell}"], #game [data-spot="${cell}"]`)?.focus();
  } else if (e.key === 'Enter') {
    if (t?.closest?.('#game button, #game a')) return; // a focused button (a glowing space too) presses as usual
    const cells = keyTargets(V);
    const cell = cells.includes(L.keyCell) ? L.keyCell : cells.length === 1 ? cells[0] : null;
    if (cell == null) return;
    e.preventDefault();
    playAt(cell);
  }
});
