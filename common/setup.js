// Starts a game page. Connects net.js to the screen, and handles what every
// game's page does the same way: the landing form (create, join, rejoin, and
// the symbol shown by your name), the invite (copy, share, QR code), leaving,
// handing the game over, removing a player, the sound switch, rejoining after
// a reload, taking the room to another game, and keeping the host's screen on.
// Each game's main.js calls startPage() once, then handles its own buttons and
// forms.
import * as net from './net.js';
import { session, local, load, save, remove, savedName, recentRoom } from './storage.js';
import { setSound, soundOn, unlockAudio } from './sound.js';
import { toast, showError, setHash, showRejoin, armed, inviteLink, canShare } from './page.js';
import { MARKS, MARK_NAMES, cleanMark, savedMark, saveMark } from './profile.js';
import { GAMES } from './games.js';
import { keepAwake } from './awake.js';

/** @type {(s: string) => any} */
const $ = (s) => document.querySelector(s);
const NO_LIBRARY = 'The connection library didn’t load. Check your internet connection and reload.';
// sessionStorage: the room this tab is on its way to, when the host took everyone to another game.
// { game, room, host (true: create it), name, mark, hostName, at }. Read once, by that game's page.
const GO_KEY = 'gn-go';
const GO_FRESH = 60000; // ms: an older note is stale (the tab went somewhere else first)

/**
 * @param {object} o
 * @param {any} o.game the game's rules module
 * @param {string} o.idPrefix PeerJS ids are global, so each game namespaces its own, e.g. 'crosstalk-v1-'
 * @param {ReturnType<typeof import('./storage.js').keysFor>} o.keys
 * @param {{ view: any, status: string, viewAt: number, local: Record<string, any> }} o.state the game's page state (ui.js)
 * @param {() => void} o.render
 * @param {(view: any) => any} o.cleanView
 * @param {(s: any, max: number) => string} o.clean
 * @param {(before: any, after: any) => void} [o.onView] runs when a view arrives, before the redraw (after is null on leaving)
 * @param {string} o.title the game's name, for the share sheet
 * @param {string} o.invitees who the invite is for, as in "Send it to your friends."
 */
export function startPage(o) {
  const { state, render, keys } = o;
  const here = GAMES.find((g) => g.idPrefix === o.idPrefix); // this game, in the site's list

  function update(patch) {
    const before = state.view;
    if (patch.view) patch = { ...patch, view: o.cleanView(patch.view) };
    Object.assign(state, patch);
    if ('view' in patch) {
      state.viewAt = Date.now();
      o.onView?.(before, state.view);
    }
    render();
    // While this tab is still trying to get into a room, it can stop (and keep the room for Rejoin).
    const cancel = document.getElementById('cancel');
    if (cancel) cancel.hidden = !!state.view || !state.status;
    keepAwake(net.hostingForOthers()); // the host's screen stays on while others play (awake.js)
  }

  net.init({
    game: o.game,
    idPrefix: o.idPrefix,
    keys,
    onUpdate: update,
    onError: toast,
    onFail: showError,
    onRoom: setHash,
    onLeft() {
      for (const key in state.local) delete state.local[key];
      setHash('');
      update({ view: null, status: '' });
      showRejoin(keys);
    },
    // the host is taking everyone to another game: follow, as the same person
    onGo: (go) => travel(go.game, go.room, { host: false, name: go.name, mark: go.mark, hostName: go.host }),
  });

  // ---------------------------------------------------------------- landing

  function enteredName() {
    const name = o.clean($('#name').value, 20);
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
    net.host({ cid: net.newPlayerId(), name, mark: savedMark(), room: null, host: true }, net.newRoomCode(), false);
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
    const last = load(local, keys.last);
    const sameSeat = last && last.room === code && !last.host && last.cid && last.name === name;
    net.join({ cid: sameSeat ? last.cid : net.newPlayerId(), name, mark: savedMark(), room: null, host: false }, code);
  }

  /** Goes back into a room as the same player: as its host, or to its host. */
  function resume(p) {
    const me = { cid: p.cid, name: p.name, mark: savedMark(), room: p.room, host: !!p.host };
    if (me.host) net.host(me, me.room, true);
    else net.join(me, me.room);
  }

  function rejoin() {
    const last = recentRoom(keys);
    if (!last) return showRejoin(keys);
    if (!net.hasPeerLibrary()) return showError(NO_LIBRARY);
    resume(last);
  }

  // ---------------------------------------------------------------- invite

  function copyInvite() {
    const room = state.view.room;
    try {
      navigator.clipboard.writeText(inviteLink(room)).then(
        () => toast(`Invite link copied. Send it to ${o.invitees}.`),
        () => toast(`Room code: ${room}`),
      );
    } catch {
      toast(`Room code: ${room}`);
    }
  }

  function shareInvite() {
    const room = state.view.room;
    if (!canShare()) return copyInvite();
    navigator.share({ title: o.title, text: `Join my ${o.title} game. Room code: ${room}`, url: inviteLink(room) }).catch((e) => {
      if (e?.name !== 'AbortError') copyInvite(); // closing the share sheet isn't a failure
    });
  }

  // ---------------------------------------------------------------- taking the room to another game

  /**
   * Sends this tab to `room` in the game at `path`, to create the room (the host) or join it, under
   * the same name and symbol. The note in sessionStorage tells that game's page what to do.
   */
  function travel(path, room, plan) {
    const g = GAMES.find((x) => x.path === path);
    if (!g || g === here) return;
    save(session, GO_KEY, { ...plan, game: path, room, at: Date.now() });
    net.stepOut(); // the others are going too; a reload of this page won't go back into the old room
    location.assign(new URL(`../${path}#${room}`, location.href).href);
  }

  /** Host: takes everyone in the room to a new room in the game at `path` (moveRoomBox in games.js). */
  function moveTo(path) {
    const g = GAMES.find((x) => x.path === path);
    const V = state.view;
    if (!g || g === here || !V || V.host !== V.me) return;
    const room = net.newRoomCode();
    const host = net.moveRoom(path, room);
    if (!host) return toast('The room can’t move just now. Try again in a moment.');
    toast(`Taking everyone to ${g.title}…`);
    // a moment for the message to leave before this page (and the room with it) goes
    setTimeout(() => travel(path, room, { host: true, name: host.name || savedName() || 'Host', mark: host.mark }), 400);
  }

  /** Arrives from another game's room (see travel): creates the new room, or joins it once the host has. */
  function arrive(go) {
    const player = { cid: net.newPlayerId(), name: o.clean(go.name, 20), mark: cleanMark(go.mark), room: null, host: !!go.host };
    if (player.host) net.host(player, go.room, false);
    else net.join(player, go.room, true, o.clean(go.hostName, 20) || 'the host');
  }

  // ---------------------------------------------------------------- the symbol by your name

  /** Adds the symbol picker under the name field: one row of symbols, folded away until opened. */
  function addMarkPicker() {
    const field = $('#name')?.closest('.field');
    if (!field) return;
    const box = document.createElement('details');
    box.className = 'marks';
    const summary = document.createElement('summary');
    const label = document.createElement('span');
    label.textContent = 'Your symbol: ';
    const current = document.createElement('b');
    const hint = document.createElement('small');
    hint.className = 'mute';
    hint.textContent = 'optional, shown by your name';
    summary.append(label, current, ' ', hint);
    const list = document.createElement('div');
    list.className = 'marklist';
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', 'Symbols');
    const show = () => {
      const m = savedMark();
      current.textContent = m ? `${m} ${MARK_NAMES[m]}` : 'none';
      for (const b of list.children) b.setAttribute('aria-pressed', String(b.getAttribute('data-mark') === m));
    };
    for (const m of MARKS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'markpick';
      b.textContent = m;
      b.setAttribute('data-mark', m);
      b.setAttribute('aria-label', MARK_NAMES[m]);
      b.title = MARK_NAMES[m];
      // a second click on the one picked clears it
      b.addEventListener('click', () => {
        saveMark(savedMark() === m ? '' : m);
        show();
      });
      list.append(b);
    }
    box.append(summary, list);
    field.after(box);
    show();
  }
  addMarkPicker();

  // ---------------------------------------------------------------- two-click confirms

  /** The first click arms the button for 3 seconds ("Sure? …"), the second runs `then`. */
  function confirmThen(key, then) {
    const L = state.local;
    if (armed(L.arm, key)) {
      L.arm = null;
      then();
      return;
    }
    L.arm = { key, at: Date.now() };
    render();
    setTimeout(() => state.view && render(), 3100); // turn "Sure? …" back into the plain label
  }

  // ---------------------------------------------------------------- events

  document.addEventListener('click', (e) => {
    const b = /** @type {HTMLButtonElement | null} */ (/** @type {Element} */ (e.target).closest('[data-act]'));
    if (!b || b.disabled) return;
    const a = b.dataset.act;
    if (a === 'create') createRoom();
    else if (a === 'rejoin') rejoin();
    else if (a === 'cancel') net.cancel();
    else if (a === 'copy') copyInvite();
    else if (a === 'share') shareInvite();
    else if (a === 'qr') {
      state.local.qr = !state.local.qr;
      render();
    } else if (a === 'kick') confirmThen('kick:' + b.dataset.id, () => net.send({ type: 'kick', id: b.dataset.id }));
    else if (a === 'handoff') confirmThen('handoff:' + b.dataset.id, () => net.handOff(b.dataset.id));
    // The host leaving passes the game to another player, so it keeps going without them.
    else if (a === 'leave') confirmThen('leave', () => net.leaveRoom());
    else if (a === 'move-game') {
      const path = b.dataset.game;
      confirmThen('move:' + path, () => moveTo(path));
    }
    else if (a === 'sound') {
      setSound(!soundOn());
      render();
    }
  });

  document.addEventListener('submit', (e) => {
    if (/** @type {HTMLFormElement} */ (e.target).id !== 'enter') return;
    e.preventDefault();
    joinRoom();
  });

  document.addEventListener('input', (e) => {
    const el = /** @type {HTMLInputElement} */ (e.target);
    if (el.matches('[data-keep]')) state.local[el.id] = el.value; // survives re-renders
    if (el.id === 'code') {
      const caret = el.selectionStart;
      el.value = el.value.toUpperCase();
      try {
        el.setSelectionRange(caret, caret);
      } catch {
        // ignore
      }
      if (invited) joinLabel();
    }
  });

  // Someone who came from an invite link (this page with #CODE) is here to join: Join comes first and is
  // the main button, named with the room, and Create a room steps back.
  const joinButton = /** @type {HTMLButtonElement} */ ($('#enter [type=submit]'));
  let invited = false;
  function joinLabel() {
    const code = $('#code').value.toUpperCase().replace(/[^A-Z]/g, '');
    joinButton.textContent = code.length === 5 ? `Join room ${code}` : 'Join room';
  }
  function invite() {
    invited = true;
    $('#enter').classList.add('invited');
    $('#enter [data-act=create]').classList.add('ghost');
    joinButton.classList.remove('ghost');
    const or = $('#enter .or');
    if (or) or.textContent = 'or start a room of your own';
    joinLabel();
  }

  // A wake lock goes when the page is hidden: take it again on coming back (awake.js).
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') keepAwake(net.hostingForOthers());
  });

  // Browsers only start audio after a click or key press.
  document.addEventListener('pointerdown', unlockAudio, { capture: true });
  document.addEventListener('keydown', unlockAudio, { capture: true });

  // The host's tab runs the game: closing it while others play stops their game (it's saved, and carries
  // on when the host comes back). Browsers show their own wording for this, so the host is also told
  // in the page, when the first player joins (see HOST_TIP in net.js).
  addEventListener('beforeunload', (e) => {
    if (!net.hostingForOthers()) return;
    e.preventDefault();
    e.returnValue = ''; // older browsers show the prompt only with this
  });

  // ---------------------------------------------------------------- start up

  const nameBefore = savedName();
  if (nameBefore) $('#name').value = nameBefore;
  const hashCode = location.hash.slice(1).toUpperCase().replace(/[^A-Z]/g, '');
  if (hashCode.length === 5) {
    $('#code').value = hashCode;
    invite();
  }
  if (!net.hasPeerLibrary()) showError(NO_LIBRARY);

  // The home page's Rejoin card links here with ?rejoin#CODE.
  const askedToRejoin = new URLSearchParams(location.search).has('rejoin');
  if (askedToRejoin) {
    try {
      history.replaceState(null, '', location.pathname + location.hash);
    } catch {
      // ignore
    }
  }
  // On the way here from another game's room? That comes first: this tab may also have been in a room
  // of this game earlier, which a reload would otherwise rejoin. The note is used once.
  const go = load(session, GO_KEY);
  remove(session, GO_KEY);
  const arriving =
    go && here && go.game === here.path && go.room === hashCode && Date.now() - go.at < GO_FRESH && o.clean(go.name, 20) ? go : null;
  const recent = recentRoom(keys);
  const me = load(session, keys.me); // this tab was in a game before a reload
  // A link to another room, opened in this tab, means that room: the earlier one stays on offer as Rejoin.
  const sameRoom = me && (hashCode.length !== 5 || hashCode === me.room);
  if (arriving && net.hasPeerLibrary()) arrive(arriving);
  else if (sameRoom && me.room && me.cid && net.hasPeerLibrary()) resume(me);
  else if (askedToRejoin && recent && recent.room === hashCode && net.hasPeerLibrary()) resume(recent);
  else {
    showRejoin(keys);
    render();
    if (hashCode.length === 5) (nameBefore ? joinButton : $('#name')).focus();
  }

  return { confirmThen };
}
