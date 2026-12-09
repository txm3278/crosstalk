// Entry point for Outrank: connects the network to the screen, handles clicks
// and forms, plays sound cues, and rejoins the game this tab was in after a reload.
import * as net from '../../common/net.js';
import * as rules from './rules.js';
import { state, render, toast, showError, showRejoin, setHash, cleanView } from './ui.js';
import { session, local, load, savedName } from '../../common/storage.js';
import { play, soundOn, setSound, unlockAudio } from '../../common/sound.js';
import { KEYS } from './keys.js';

/** @type {(s: string) => any} */
const $ = (s) => document.querySelector(s);
const NO_LIBRARY = 'The connection library didn’t load. Check your internet connection and reload.';
const { clean, SEATS } = rules;

net.init({
  game: rules,
  idPrefix: 'outrank-v1-', // PeerJS ids are global, so namespace ours
  keys: KEYS,
  onUpdate(patch) {
    const before = state.view;
    if (patch.view) patch = { ...patch, view: cleanView(patch.view) };
    Object.assign(state, patch);
    if ('view' in patch) {
      const v = patch.view;
      state.viewAt = Date.now();
      // A seat someone watching may take once a wait is over: redraw then, since the host sends nothing.
      const waits = v ? Object.values(v.players).map((p) => p.wait).filter((w) => w > 0) : [];
      if (waits.length) setTimeout(() => state.view === v && render(), Math.min(...waits) + 50);
      soundsFor(before, v);
    }
    render();
  },
  onError: toast,
  onFail: showError,
  onRoom: setHash,
  onLeft() {
    state.view = null;
    state.status = '';
    for (const key in state.local) delete state.local[key];
    setHash('');
    render();
    showRejoin();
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
  if (after.phase === 'play' && mine && after.turn === mine && (before.turn !== mine || before.phase !== 'play')) play('turn');
  const m = after.chat[after.chat.length - 1];
  const old = before.chat[before.chat.length - 1];
  if (m && m.from !== after.me && (!old || m.ts > old.ts)) play('chat');
  if (after.phase === 'lobby' && Object.keys(after.players).length > Object.keys(before.players).length) play('join');
}

document.addEventListener('pointerdown', unlockAudio, { capture: true });
document.addEventListener('keydown', unlockAudio, { capture: true });

// ---------------------------------------------------------------- landing

function enteredName() {
  const name = clean($('#name').value, 20);
  if (!name) {
    showError('Type your name first.');
    $('#name').focus();
    return null;
  }
  showError('');
  return name;
}

function createRoom() {
  const name = enteredName();
  if (!name) return;
  if (!net.hasPeerLibrary()) return showError(NO_LIBRARY);
  net.host({ cid: net.newPlayerId(), name, room: null, host: true }, net.newRoomCode(), false);
}

function joinRoom() {
  const name = enteredName();
  if (!name) return;
  const code = $('#code').value.toUpperCase().replace(/[^A-Z]/g, '');
  if (code.length !== 5) {
    showError('Room codes are five letters.');
    $('#code').focus();
    return;
  }
  if (!net.hasPeerLibrary()) return showError(NO_LIBRARY);
  const last = load(local, KEYS.last);
  const sameSeat = last && last.room === code && !last.host && last.cid && last.name === name;
  net.join({ cid: sameSeat ? last.cid : net.newPlayerId(), name, room: null, host: false }, code);
}

function rejoin() {
  const last = load(local, KEYS.last);
  if (!last || !last.room) return;
  if (!net.hasPeerLibrary()) return showError(NO_LIBRARY);
  if (last.host) net.host(last, last.room, true);
  else net.join(last, last.room);
}

function copyInvite() {
  const room = state.view.room;
  const link = `${location.origin}${location.pathname}#${room}`;
  try {
    navigator.clipboard.writeText(link).then(
      () => toast('Invite link copied. Send it to your opponent.'),
      () => toast(`Room code: ${room}`),
    );
  } catch {
    toast(`Room code: ${room}`);
  }
}

/** Two-click confirm: the first click arms the button for 3 seconds, the second runs `then`. */
function confirmThen(key, then) {
  const L = state.local;
  if (L.arm && L.arm.key === key && Date.now() - L.arm.at < 3000) {
    L.arm = null;
    then();
    return;
  }
  L.arm = { key, at: Date.now() };
  render();
  setTimeout(() => state.view && render(), 3100);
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
  else if (a === 'create') createRoom();
  else if (a === 'rejoin') rejoin();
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
  else if (a === 'kick') confirmThen('kick:' + b.dataset.id, () => net.send({ type: 'kick', id: b.dataset.id }));
  else if (a === 'handoff') confirmThen('handoff:' + b.dataset.id, () => net.handOff(b.dataset.id));
  else if (a === 'copy') copyInvite();
  else if (a === 'leave') confirmThen('leave', () => net.leaveRoom());
  else if (a === 'sound') {
    setSound(!soundOn());
    render();
  }
});

document.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = /** @type {HTMLFormElement} */ (e.target);
  if (f.id === 'enter') joinRoom();
  else if (f.id === 'chatform') {
    const input = $('#chatin');
    const text = input.value.trim();
    if (!text) return;
    net.send({ type: 'chat', text });
    state.local.chatin = '';
    input.value = '';
  }
});

document.addEventListener('input', (e) => {
  const el = /** @type {HTMLInputElement} */ (e.target);
  if (el.matches('[data-keep]')) state.local[el.id] = el.value;
  if (el.id === 'code') {
    const caret = el.selectionStart;
    el.value = el.value.toUpperCase();
    try {
      el.setSelectionRange(caret, caret);
    } catch {
      // ignore
    }
  }
});

// Escape drops the selected card.
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.local.selected) {
    state.local.selected = null;
    render();
  }
});

// ---------------------------------------------------------------- start up

const nameBefore = savedName();
if (nameBefore) $('#name').value = nameBefore;
const hashCode = location.hash.slice(1).toUpperCase().replace(/[^A-Z]/g, '');
if (hashCode.length === 5) $('#code').value = hashCode;
if (!net.hasPeerLibrary()) showError(NO_LIBRARY);

const me = load(session, KEYS.me);
if (me && me.room && me.cid && net.hasPeerLibrary()) {
  if (me.host) net.host(me, me.room, true);
  else net.join(me, me.room);
} else {
  showRejoin();
  render();
  if (hashCode.length === 5 && !nameBefore) $('#name').focus();
}

