// Entry point: connects the network to the screen, handles clicks and forms,
// and rejoins the game this tab was in after a reload.
import * as net from './net.js';
import { state, render, toast, showError, showRejoin, setHash } from './ui.js';
import { clean } from './rules.js';
import { session, local, load, KEYS } from './storage.js';

const $ = (s) => document.querySelector(s);
const NO_LIBRARY = 'The connection library didn’t load. Check your internet connection and reload.';

net.init({
  onUpdate(patch) {
    Object.assign(state, patch);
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
  // Same person rejoining the same room on this browser gets their old seat back.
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
      () => toast('Invite link copied. Send it to your friends.'),
      () => toast(`Room code: ${room}`),
    );
  } catch {
    toast(`Room code: ${room}`);
  }
}

function askToLeave() {
  const L = state.local;
  if (L.leaveArm && Date.now() - L.leaveArm < 3000) {
    L.leaveArm = 0;
    net.leave();
    return;
  }
  L.leaveArm = Date.now();
  render();
  setTimeout(() => state.view && render(), 3100); // turn "Sure? Leave" back into "Leave"
}

// ---------------------------------------------------------------- events

// Buttons that send an action with no extra data.
const SIMPLE_ACTIONS = ['start', 'shuffle', 'pass', 'takeover', 'lock', 'unlock', 'next', 'reset'];

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act],[data-pick]');
  if (!b || b.disabled) return;
  if (b.dataset.pick) {
    net.send({ type: 'pick', k: b.dataset.pick, i: +b.dataset.i, v: +b.dataset.v });
    return;
  }
  const a = b.dataset.act;
  if (SIMPLE_ACTIONS.includes(a)) net.send({ type: a });
  else if (a === 'create') createRoom();
  else if (a === 'rejoin') rejoin();
  else if (a === 'team') net.send({ type: 'team', team: b.dataset.team });
  else if (a === 'kick') net.send({ type: 'kick', id: b.dataset.id });
  else if (a === 'copy') copyInvite();
  else if (a === 'leave') askToLeave();
  else if (a === 'tab') {
    state.local.tab = b.dataset.tab;
    render();
    $('#chatin')?.focus();
  }
});

document.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target;
  if (f.id === 'enter') joinRoom();
  else if (f.id === 'clueform') {
    const clues = [0, 1, 2].map((i) => ($('#clue' + i).value || '').trim());
    if (clues.some((c) => !c)) return toast('Write all three clues.');
    net.send({ type: 'clues', clues });
  } else if (f.id === 'chatform') {
    const input = $('#chatin');
    const text = input.value.trim();
    if (!text) return;
    const toTeam = state.local.tab !== 'all' && state.view.myTeam;
    net.send({ type: 'chat', ch: toTeam ? 'team' : 'all', text });
    state.local.chatin = '';
    input.value = '';
  } else if (f.id === 'tbform') {
    net.send({ type: 'tb', words: [0, 1, 2, 3].map((i) => $('#tb' + i).value) });
  }
});

document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.matches('[data-keep]')) state.local[el.id] = el.value; // survives re-renders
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

document.addEventListener('change', (e) => {
  if (e.target.id === 'rounds') net.send({ type: 'rounds', n: +e.target.value });
});

// ---------------------------------------------------------------- start up

const savedName = load(local, KEYS.name);
if (savedName) $('#name').value = savedName;
const hashCode = location.hash.slice(1).toUpperCase().replace(/[^A-Z]/g, '');
if (hashCode.length === 5) $('#code').value = hashCode;
if (!net.hasPeerLibrary()) showError(NO_LIBRARY);

const me = load(session, KEYS.me); // this tab was in a game before a reload
if (me && me.room && me.cid && net.hasPeerLibrary()) {
  if (me.host) net.host(me, me.room, true);
  else net.join(me, me.room);
} else {
  showRejoin();
  render();
  if (hashCode.length === 5 && !savedName) $('#name').focus();
}
