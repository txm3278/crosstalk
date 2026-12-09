// Entry point for Outrank: starts the page (common/setup.js does what every
// game does), then handles Outrank's own buttons and forms, and plays sound cues.
import * as net from '../../common/net.js';
import * as rules from './rules.js';
import { state, render, cleanView, moveText, clockText, REACTIONS, pageTitle, confirmOn, setConfirm } from './ui.js';
import { toast } from '../../common/page.js';
import { startPage } from '../../common/setup.js';
import { announceMessage } from '../../common/dom.js';
import { getAttention, setTitle } from '../../common/attention.js';
import { newMessages } from '../../common/chat.js';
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
  },
});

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
  else if (a === 'unbot') net.send({ type: 'kick', id: rules.BOT_ID });
  else if (a === 'react' && REACTIONS.some(([emoji]) => emoji === b.dataset.emoji)) net.send({ type: 'chat', text: b.dataset.emoji });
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
  else if (el.id === 'botLevel') net.send({ type: 'bot', level: el.value });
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

// Escape drops the selected card, and a move waiting for its second tap.
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && (state.local.selected || state.local.pending)) {
    state.local.selected = null;
    state.local.pending = null;
    render();
  }
});
