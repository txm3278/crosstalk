// Entry point: connects the network to the screen, handles clicks and forms,
// runs the countdown and sound cues, and rejoins the game this tab was in
// after a reload.
import * as net from '../../common/net.js';
import * as rules from './rules.js';
import { state, render, toast, showError, showRejoin, setHash, clockText, clueWarning, cleanView } from './ui.js';
import { clean, clueProblem, TIMEOUT_CLUE } from './rules.js';
import { session, local, load, savedName, KEYS } from './storage.js';
import { play, soundOn, setSound, unlockAudio } from './sound.js';

/** @type {(s: string) => any} */
const $ = (s) => document.querySelector(s);
const NO_LIBRARY = 'The connection library didn’t load. Check your internet connection and reload.';

net.init({
  game: rules,
  idPrefix: 'crosstalk-v1-', // PeerJS ids are global, so namespace ours
  keys: KEYS,
  onUpdate(patch) {
    const before = state.view;
    if (patch.view) patch = { ...patch, view: cleanView(patch.view) };
    Object.assign(state, patch);
    if ('view' in patch) {
      const v = patch.view;
      // Each device counts down on its own clock from "ms left" in the view.
      state.deadlineAt = v && v.deadlineIn != null ? Date.now() + v.deadlineIn : null;
      state.viewAt = Date.now();
      // An encryptor waiting to decode alone: redraw when the wait is over, since the host sends nothing then.
      const solo = v?.myTeam ? v.teams[v.myTeam]?.soloIn : null;
      if (solo > 0) setTimeout(() => state.view === v && render(), solo + 50);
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
    state.deadlineAt = null;
    for (const key in state.local) delete state.local[key];
    setHash('');
    render();
    showRejoin();
  },
});

// ---------------------------------------------------------------- sound cues

const lastMessage = (list) => (list.length ? list[list.length - 1] : null);

/** Plays a cue for whatever changed between two views. */
function soundsFor(before, after) {
  if (!before || !after || before.room !== after.room) return;
  const k = after.myTeam;
  if (before.phase !== after.phase || before.round !== after.round) {
    if (after.phase === 'clue' && k && after.teams[k].enc === after.me) play('turn');
    else if (after.phase === 'guess') play('clues');
    else if (after.phase === 'reveal') {
      const mine = k && after.result[k];
      play(!mine || (mine.decOk && !mine.icpOk) ? 'good' : 'bad');
    } else if (after.phase === 'over') play(after.winner && k && after.winner !== k ? 'lose' : 'win');
    return;
  }
  const channels = (v) => [v.chat, k ? v.teams[k].chat : []];
  const fresh = channels(after).some((list, i) => {
    const m = lastMessage(list);
    const old = lastMessage(channels(before)[i]);
    return m && m.from !== after.me && (!old || m.ts > old.ts);
  });
  if (fresh) play('chat');
  else if (after.phase === 'lobby' && Object.keys(after.players).length > Object.keys(before.players).length) play('join');
}

// Browsers only start audio after a click or key press.
document.addEventListener('pointerdown', unlockAudio, { capture: true });
document.addEventListener('keydown', unlockAudio, { capture: true });

// ---------------------------------------------------------------- round timer

let lastSecond = null;

setInterval(() => {
  const V = state.view;
  if (!V || state.deadlineAt == null) return;
  const left = Math.max(0, state.deadlineAt - Date.now());
  const secs = Math.ceil(left / 1000);
  for (const el of document.querySelectorAll('[data-countdown]')) {
    el.querySelector('b').textContent = clockText(secs);
    el.classList.toggle('urgent', secs <= 10);
  }
  if (secs !== lastSecond) {
    lastSecond = secs;
    if (secs > 0 && secs <= 5) play('tick');
  }
  if (left === 0) sendTypedCluesIfOutOfTime(V);
}, 250);

/** When the clock runs out on an encryptor, send whatever they've typed. Blanks, and clues the host would refuse, become dashes. */
function sendTypedCluesIfOutOfTime(V) {
  const k = V.myTeam;
  if (V.phase !== 'clue' || !k || V.teams[k].enc !== V.me || V.teams[k].sent) return;
  if (state.local.autoSent === V.round) return;
  state.local.autoSent = V.round;
  const words = V.teams[k].words;
  const clues = [0, 1, 2].map((i) => {
    const c = clean(state.local['clue' + i], 40);
    return c && !clueProblem(c, words)?.blocked ? c : TIMEOUT_CLUE;
  });
  net.send({ type: 'clues', clues });
}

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
  setTimeout(() => state.view && render(), 3100); // turn "Sure? …" back into the plain label
}

// The host leaving passes the game to another player, so it keeps going without them.
const askToLeave = () => confirmThen('leave', () => net.leaveRoom());

// ---------------------------------------------------------------- team notes

// Notes save as you type, a moment after you stop, and right away when you click out.
const noteTimers = {};
function sendNote(el, now) {
  const i = +el.dataset.note;
  clearTimeout(noteTimers[i]);
  const go = () => net.send({ type: 'notes', i, text: el.value }, { quiet: true });
  if (now) go();
  else noteTimers[i] = setTimeout(go, 400);
}

// ---------------------------------------------------------------- events

// Buttons that send an action with no extra data.
const SIMPLE_ACTIONS = ['start', 'shuffle', 'pass', 'takeover', 'lock', 'unlock', 'next', 'reset', 'clearStats'];

document.addEventListener('click', (e) => {
  const b = /** @type {HTMLButtonElement | null} */ (/** @type {Element} */ (e.target).closest('[data-act],[data-pick]'));
  if (!b || b.disabled) return;
  if (b.dataset.pick) {
    // Send the number to set (0 clears), so two teammates tapping the same one agree.
    const V = state.view, i = +b.dataset.i, v = +b.dataset.v;
    const now = V?.myTeam ? V.teams[V.myTeam].draft?.[b.dataset.pick]?.[i] : null;
    net.send({ type: 'pick', k: b.dataset.pick, i, v: now === v ? 0 : v });
    return;
  }
  const a = b.dataset.act;
  if (SIMPLE_ACTIONS.includes(a)) net.send({ type: a });
  else if (a === 'create') createRoom();
  else if (a === 'rejoin') rejoin();
  else if (a === 'team') net.send({ type: 'team', team: b.dataset.team });
  else if (a === 'watch') net.send({ type: 'team', team: null });
  else if (a === 'letin') net.send({ type: 'letin', id: b.dataset.id, ok: b.dataset.ok === '1' });
  else if (a === 'kick') confirmThen('kick:' + b.dataset.id, () => net.send({ type: 'kick', id: b.dataset.id }));
  else if (a === 'handoff') confirmThen('handoff:' + b.dataset.id, () => net.handOff(b.dataset.id));
  else if (a === 'copy') copyInvite();
  else if (a === 'leave') askToLeave();
  else if (a === 'sound') {
    setSound(!soundOn());
    render();
  } else if (a === 'tab') {
    state.local.tab = b.dataset.tab;
    render();
    $('#chatin')?.focus();
  }
});

document.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = /** @type {HTMLFormElement} */ (e.target);
  if (f.id === 'enter') joinRoom();
  else if (f.id === 'clueform') {
    const clues = [0, 1, 2].map((i) => ($('#clue' + i).value || '').trim());
    if (clues.some((c) => !c)) return toast('Write all three clues.');
    const words = state.view.teams[state.view.myTeam].words;
    const problems = clues.map((c) => clueProblem(c, words));
    const i = problems.findIndex((x) => x?.blocked);
    if (i >= 0) return toast(`“${clues[i]}” gives away your word “${problems[i].word}”. Pick another clue.`);
    const send = () => net.send({ type: 'clues', clues });
    if (!problems.some(Boolean)) return send();
    // A clue only looks like one of the words: the encryptor confirms it isn't a giveaway.
    if (!state.local.arm || state.local.arm.key !== 'sendclues') toast('A clue looks a lot like one of your words. Send again if it isn’t a giveaway.');
    confirmThen('sendclues', send);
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
  const el = /** @type {HTMLInputElement} */ (e.target);
  if (el.matches('[data-keep]')) state.local[el.id] = el.value; // survives re-renders
  if (el.dataset.note) sendNote(el, false);
  if (/^clue[0-2]$/.test(el.id) && state.view) {
    const V = state.view;
    const warn = clueWarning(el.value, V.teams[V.myTeam]?.words);
    const box = document.getElementById(el.id + '-warn');
    if (box) {
      box.textContent = warn?.text || '';
      box.classList.toggle('soft', !!warn && !warn.blocked);
    }
    el.toggleAttribute('aria-invalid', !!warn?.blocked);
  }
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
  const el = /** @type {HTMLInputElement} */ (e.target);
  if (el.dataset.note) sendNote(el, true);
  else if (el.id === 'rounds') net.send({ type: 'rounds', n: +el.value });
  else if (el.id === 'timer') net.send({ type: 'settings', timer: +el.value });
  else if (el.id === 'customWords') net.send({ type: 'settings', custom: el.value });
  else if (el.dataset.pack) {
    const packs = [.../** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('[data-pack]'))].filter((x) => x.checked).map((x) => x.dataset.pack);
    net.send({ type: 'settings', packs });
  }
});

// ---------------------------------------------------------------- start up

const nameBefore = savedName();
if (nameBefore) $('#name').value = nameBefore;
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
  if (hashCode.length === 5 && !nameBefore) $('#name').focus();
}
