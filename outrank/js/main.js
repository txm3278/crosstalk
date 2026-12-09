// Entry point for Outrank: starts the page (common/setup.js does what every
// game does), then handles Outrank's own buttons and forms, and plays sound cues.
import * as net from '../../common/net.js';
import * as rules from './rules.js';
import { state, render, cleanView, moveText, clockText, REACTIONS } from './ui.js';
import { toast } from '../../common/page.js';
import { startPage } from '../../common/setup.js';
import { announceMessage } from '../../common/dom.js';
import { getAttention } from '../../common/attention.js';
import { newMessages } from '../../common/chat.js';
import { play } from '../../common/sound.js';
import { KEYS } from './keys.js';

/** @type {(s: string) => any} */
const $ = (s) => document.querySelector(s);
const { clean, SEATS } = rules;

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
  if (fresh && L.kind === 'play' && L.took && mine) play(L.seat === mine ? 'good' : 'bad');
  if (after.phase === 'play' && mine && after.turn === mine && (before.turn !== mine || before.phase !== 'play')) {
    play('turn');
    getAttention('● Your turn');
  }
  if (newMessages(before.chat, after.chat).some((m) => m.from !== after.me)) play('chat');
  if (after.phase === 'lobby' && Object.keys(after.players).length > Object.keys(before.players).length) play('join');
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
    render();
    return;
  }
  if (b.dataset.cell) {
    if (!L.selected) return toast('Pick a card from your hand first.');
    net.send({ type: 'play', card: L.selected, cell: +b.dataset.cell });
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
});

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
    if (secs > 0 && secs <= 5 && V.turn && V.turn === V.mySeat) play('tick'); // only for the player whose clock it is
  }
}, 250);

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

// Escape drops the selected card.
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.local.selected) {
    state.local.selected = null;
    render();
  }
});
