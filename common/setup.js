// Starts a game page. Connects net.js to the screen, and handles what every
// game's page does the same way: the landing form (create, join, rejoin, the
// symbol shown by your name, and invite links opened in the tab or pasted into
// the code box), the invite (copy, share, QR code), leaving, handing the game
// over, removing a player, the sound switch, rejoining after a reload, taking
// the room to another game (with a heads-up first, and a way to stay behind),
// changing your symbol during a game, quick reactions, checking the connection
// when a phone wakes up, keeping the host's screen on, and between games the
// dock at the foot of the screen: the vote for what to play next (with the
// host's "Pick for us"), tonight's standings (which the host keeps for the
// whole room, and takes along to the next game; game by game, with the best
// pair, a picture to share, and for the host a way to join two names into one
// person), and the switch for notifications on your turn (also on the first
// page). It also tells the host whenever the page goes out of sight or comes
// back, so the room sees who's looking (net.js). Each game's main.js calls
// startPage() once, then handles its own buttons and forms.
import * as net from './net.js';
import { session, load, save, remove, savedName, recentRoom, noteMovedOn } from './storage.js';
import { setSound, soundOn, unlockAudio } from './sound.js';
import { toast, showError, setHash, showRejoin, armed, justArmed, inviteLink, canShare, canCopyPicture, copyPicture, takePastedCodes } from './page.js';
import { MARKS, MARK_NAMES, cleanMark, savedMark, saveMark } from './profile.js';
import { GAMES, roomToReopen, reopenable, tokenFor, noteVotes, votesFor, votedPick, mostVoted } from './games.js';
import { keepAwake } from './awake.js';
import { REACTIONS, isReaction } from './chat.js';
import { announceMessage } from './dom.js';
import {
  showHeadsUp, hideHeadsUp, floatReaction, openMarkPicker, closeMarkPicker, showDock, hideDock, showStandings, closeStandings, standingsOpen,
  sayInStandings,
} from './overlays.js';
import { onNoted, playingAs, localDay, sameAs } from './records.js';
import { gamesLine, nameKey, pairLine, standingsTables } from './night.js';
import { makePicture, sharePicture } from './picture.js';
import { notifySupported, notifyOn, notifyBlocked, switchNotify, notifyFrom, registerWorker, clearNotifications } from './notify.js';

/** @type {(s: string) => any} */
const $ = (s) => document.querySelector(s);
const NO_LIBRARY = 'The connection library didn’t load. Check your internet connection and reload.';
// sessionStorage: the room this tab is on its way to, when the host took everyone to another game.
// { game, room, host (true: create it), name, mark, hostName, cid (the host's, to reopen its room), night
// (the host's: tonight's standings, see net.js), at }. Read once, by that game's page.
const GO_KEY = 'gn-go';
const GO_FRESH = 60000; // ms: an older note is stale (the tab went somewhere else first)
// sessionStorage: where the others went, after this tab chose to stay behind, so the first page can still
// offer to join them after a reload. { game, room, host, name, from (the game stayed in), at }
const OTHERS_KEY = 'gn-others';
const OTHERS_FRESH = 30 * 60000; // ms it's offered for
const HEADS_UP = 6000; // ms everyone has to see where the room is going, and to choose to stay, before it goes
const HEADS_UP_LATE = 8000; // a heads-up whose go hasn't come this long after its time is dropped (the host's page went, say)
const STAY_KEPT = 5 * 60000; // … but a choice to stay is kept this long after that, in case the go is only late
const seconds = (n) => `${n} second${n === 1 ? '' : 's'}`;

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

  // Between games (see the dock, below). Here, before anything can draw the page.
  let votes = {}; // the room's votes for the next game, by game's folder (net.js's 'votes')
  let myVote = ''; // this player's vote, as net.js has it (the host says it again after a reload)
  let standings = null; // the night's standings, as the host sent them (net.js's 'night'), while they have a game in them
  let standingsHost = false; // … and whether their window shows the host's way to join names, as it was last drawn
  let seen = 0; // results this tab has seen arrive, so a vote put away on one result comes back for the next
  let shutFor = -1; // … the result whose vote this player put away
  let arrived = -1; // … the result whose vote slides in: one seen arriving, not one found on joining

  function update(patch) {
    const before = state.view;
    if (patch.view) patch = { ...patch, view: o.cleanView(patch.view) };
    Object.assign(state, patch);
    if ('view' in patch) {
      state.viewAt = Date.now();
      viewChanged(before, state.view);
      o.onView?.(before, state.view);
    }
    if (state.view) hideJoinOthers(true); // in a room again
    render();
    // While this tab is still trying to get into a room, it can stop (and keep the room for Rejoin).
    const cancel = document.getElementById('cancel');
    if (cancel) cancel.hidden = !!state.view || !state.status;
    keepAwake(net.hostingForOthers()); // the host's screen stays on while others play (awake.js)
    showDockNow();
    // the game changed hands with the standings open: only the host has the way to join names
    if (standings && standingsOpen() && amHost(state.view) !== standingsHost) showStandings(standingsModel(), { open: false });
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
      dropMove();
      toLanding();
    },
    onGoSoon: headsUp,
    onGoOff: calledOff,
    onGo: follow,
    onReact: reacted,
    onVotes: votesCame,
    onNight: standingsCame,
  });
  // The host adds each finished game to the night's standings as the game's page notes it (records.js).
  // net.js leaves out results noted on a player's page: the host's page notes the same game.
  onNoted((r) => net.addResult(r));
  notifyFrom(o.title);
  if (notifyOn()) registerWorker(); // ready before the first notification: phones need it to show one

  /** Back to the landing page, with nothing left over from the room. */
  function toLanding() {
    closeMarkPicker();
    closeStandings();
    for (const key in state.local) delete state.local[key];
    setHash('');
    update({ view: null, status: '' });
    showRejoin(keys);
  }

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
    // Same person rejoining the same room on this browser gets their old seat back (tokenFor in games.js).
    net.join({ cid: tokenFor(keys, code, name) || net.newPlayerId(), name, mark: savedMark(), room: null, host: false }, code);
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
    remove(session, OTHERS_KEY);
    noteMovedOn(keys, load(session, keys.me)); // the room here is empty now: the home page stops offering it, until the room comes back
    net.stepOut(); // the others are going too; a reload of this page won't go back into the old room
    // A notification from the room here would open a room that's gone: the next comes from the new one. This
    // page may go before they're all closed, so the new one closes them again as it arrives (see arrive).
    clearNotifications({ all: true });
    // in place of this page, so Back doesn't come back to an invite to the room that just left
    location.replace(new URL(`../${path}#${room}`, location.href).href);
  }

  // The heads-up before the room moves (see Moving on in net.js). The host's page counts down and
  // then says go; each player's page shows the same countdown, and follows on go unless they chose
  // to stay. Only one move at a time.
  let moving = null; // host: { title, timer } while the room is about to move
  let soon = null; // player: { game, room, host, title, back, until, stay, timer } the host's heads-up
  let stayed = null; // player: { game, room, until } a choice to stay, kept a while after its heads-up went

  /** Takes the heads-up away, on either side, and forgets the move. */
  function dropMove() {
    clearTimeout(moving?.timer);
    clearTimeout(soon?.timer);
    moving = soon = stayed = null;
    hideHeadsUp();
    showDockNow(); // back, if the room is between games
  }

  /** Player: no go came in time (the host's page went, say). The heads-up goes, but a choice to stay is kept a while. */
  function dropSoon() {
    const keep = soon?.stay ? { game: soon.game, room: soon.room, until: Date.now() + STAY_KEPT } : null;
    dropMove();
    stayed = keep;
  }

  /** Player: whether they chose to stay behind when the room goes to `x.room` in `x.game`. */
  const choseToStay = (x) =>
    (!!soon && soon.stay && soon.game === x.game && soon.room === x.room) ||
    (!!stayed && stayed.game === x.game && stayed.room === x.room && Date.now() < stayed.until);

  /**
   * Host: takes everyone in the room to the game at `path` (moveRoomBox in games.js), after a
   * heads-up. A room this browser hosted in that game tonight is opened again, as it was;
   * otherwise it's a new room.
   */
  function moveTo(path) {
    const g = GAMES.find((x) => x.path === path);
    const V = state.view;
    if (!g || g === here || !V || V.host !== V.me) return;
    if (moving) return toast('The room is already about to move.');
    const again = roomToReopen(g.keys);
    const room = again?.room || net.newRoomCode();
    const host = net.moveRoom(path, room, HEADS_UP);
    if (!host) return toast('The room can’t move just now. Try again in a moment.');
    const until = Date.now() + HEADS_UP;
    moving = {
      title: g.title,
      timer: setTimeout(() => {
        const late = Date.now() - until > net.GO_LATE; // this page was paused (a phone asleep, say)
        dropMove();
        if (!net.moveRoomNow()) {
          // called off meanwhile, or now, being late: the others' heads-up has gone, so they'd go without warning
          if (late) toast(`The move to ${g.title} is off: this page was paused when it was time to go. Try again.`);
          return;
        }
        hideDock(); // going
        // a moment for the message to leave before this page (and the room with it) goes; the night's
        // standings go along, for the new room
        const night = net.nightToCarry();
        setTimeout(() => travel(path, room, { host: true, name: host.name || savedName() || 'Host', mark: host.mark, cid: again?.cid, night }), 400);
      }, HEADS_UP),
    };
    closeMarkPicker(); // it would keep the heads-up out of reach
    closeStandings();
    hideDock(); // where the heads-up goes; back if the move is called off
    showHeadsUp({
      text: again ? `Taking everyone back to ${g.title}, room ${room}` : `Taking everyone to ${g.title}`,
      then: (n) => (n ? `Going in ${seconds(n)}` : 'Going…'),
      until,
      button: 'Call it off',
      onButton: callOff,
    });
  }

  /** Host: calls off the move during the heads-up. Everyone stays. */
  function callOff() {
    if (!moving) return;
    net.callOffMove();
    dropMove();
    toast('Called off. Everyone stays here.');
  }

  /** Player: the host is about to take everyone to another game. */
  function headsUp(s) {
    const g = GAMES.find((x) => x.path === s.game);
    if (!g || g === here) return;
    // the same heads-up again (after reconnecting, say) keeps the choice to stay
    const stay = choseToStay(s);
    clearTimeout(soon?.timer);
    soon = {
      ...s, title: g.title, stay, until: Date.now() + s.wait,
      back: !!tokenFor(g.keys, s.room, s.name), // a room this tab was in earlier tonight
      timer: setTimeout(dropSoon, s.wait + HEADS_UP_LATE),
    };
    closeMarkPicker(); // it would keep the heads-up out of reach
    closeStandings();
    hideDock(); // where the heads-up goes; back if the move is called off
    showSoon();
  }

  function showSoon() {
    const { host, title, back, stay, until } = soon;
    const to = `${back ? 'back ' : ''}to ${title}`;
    showHeadsUp(
      stay
        ? { text: `You’re staying here. ${host} is taking the others ${to}.`, then: (n) => (n ? `They go in ${seconds(n)}` : 'They’re going…'), until, button: 'Come along', onButton: toggleStay }
        : { text: `${host} is taking everyone ${to}`, then: (n) => (n ? `Going in ${seconds(n)}` : 'Going…'), until, button: 'Stay here', onButton: toggleStay },
    );
  }

  function toggleStay() {
    if (!soon) return;
    soon.stay = !soon.stay;
    showSoon();
  }

  /** The move is off: the host called it off, handed the game on, or started a game. */
  function calledOff() {
    const what = moving || soon;
    stayed = null;
    if (!what) return;
    dropMove();
    toast(`The move to ${what.title} is off. Everyone stays here.`);
  }

  /** Player: the host is taking everyone to another game now. Follow, as the same person, unless staying. */
  function follow(go) {
    const g = GAMES.find((x) => x.path === go.game);
    if (!g || g === here) return;
    const stay = choseToStay(go);
    dropMove();
    if (!stay) {
      hideDock(); // going
      return travel(go.game, go.room, { host: false, name: go.name, mark: go.mark, hostName: go.host });
    }
    // Staying: the room here goes with its host, so this page goes back to its first page, with a way
    // to join the others later (after a reload too), ready to press. The code box no longer means a room.
    noteMovedOn(keys, load(session, keys.me));
    net.stepOut();
    toLanding();
    $('#code').value = '';
    if (invited) joinLabel();
    const note = { game: go.game, room: go.room, host: go.host, name: go.name, from: here?.path, at: Date.now() };
    save(session, OTHERS_KEY, note);
    othersNoted = true;
    showJoinOthers(note, g);
    othersBox?.querySelector('button')?.focus();
  }

  let othersBox = null;
  /**
   * On the landing page, after staying behind: where the others went, and a button to join them.
   * @param {{ game: string, room: string, host: string, name: string }} go @param {typeof GAMES[number]} g
   */
  function showJoinOthers(go, g) {
    hideJoinOthers();
    const form = $('#enter');
    if (!form) return;
    const box = document.createElement('div');
    box.className = 'joinothers';
    box.setAttribute('role', 'status');
    const p = document.createElement('p');
    p.textContent = `${go.host || 'The host'} took everyone else to ${g.title}, room ${go.room}.`;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn';
    b.textContent = `Join them in ${g.title}`;
    b.addEventListener('click', () => {
      const name = o.clean($('#name')?.value, 20) || go.name;
      travel(go.game, go.room, { host: false, name, mark: savedMark(), hostName: go.host });
    });
    box.append(p, b);
    form.prepend(box);
    othersBox = box;
  }
  let othersNoted = true; // there may be a note of where the others went (OTHERS_KEY) from before a reload
  /** Takes the box away; with `forget`, its note too (in a room again: the offer's over). */
  function hideJoinOthers(forget = false) {
    if (forget && othersNoted) {
      othersNoted = false;
      remove(session, OTHERS_KEY);
    }
    othersBox?.remove();
    othersBox = null;
  }

  /** The others' room to offer on the first page, from before a reload, or null. */
  function othersToOffer() {
    const n = load(session, OTHERS_KEY);
    const g = n && typeof n === 'object' && GAMES.find((x) => x.path === n.game);
    const ok = g && here && g !== here && n.from === here.path && typeof n.room === 'string' && /^[A-Z]{5}$/.test(n.room) && Date.now() - n.at < OTHERS_FRESH;
    return ok ? { note: { ...n, host: o.clean(n.host, 20), name: o.clean(n.name, 20) }, g } : null;
  }

  /**
   * Arrives from another game's room (see travel): creates the room, or joins it once the host has.
   * A host coming back to a room this browser hosted tonight opens it again as it was; a player who
   * was in it comes back as themselves (same seat or team, same scoreboard row).
   */
  function arrive(go) {
    const name = o.clean(go.name, 20), mark = cleanMark(go.mark);
    clearNotifications({ all: true }); // any left from the room before (see travel)
    if (go.host) {
      // The room moveTo picked, as the player it picked: not whatever this browser's last room is by now,
      // which another tab may have changed during the heads-up. Opening it afresh would wipe its saved game.
      if (go.cid && reopenable(keys, go.room, go.cid)) net.host({ cid: go.cid, name, mark, room: null, host: true }, go.room, true);
      else net.host({ cid: net.newPlayerId(), name, mark, room: null, host: true }, go.room, false);
      net.carryNight(go.night); // the night so far, from the room everyone came from (net.js checks it)
    } else {
      net.join({ cid: tokenFor(keys, go.room, name) || net.newPlayerId(), name, mark, room: null, host: false }, go.room, true, o.clean(go.hostName, 20) || 'the host');
    }
  }

  // ---------------------------------------------------------------- reactions

  let restTimer = null;
  /**
   * This player sent as many reactions as the host passes on at once (net.js): the row dims (base.css)
   * for the `ms` until the next can go, rather than more vanishing without a word.
   */
  function restReactions(ms) {
    if (!document.body.classList.contains('reactrest')) announceMessage('Wait a moment before the next reaction.');
    document.body.classList.add('reactrest');
    clearTimeout(restTimer);
    restTimer = setTimeout(() => document.body.classList.remove('reactrest'), ms);
  }

  /** Someone in the room (perhaps this player) sent a reaction: it floats up over the page for a moment. */
  function reacted(r) {
    const mine = !!state.view && r.from === state.view.me;
    floatReaction(r.e, mine ? 'You' : `${r.mark ? r.mark + ' ' : ''}${r.name}`);
    if (!mine) announceMessage(`${r.name}: ${REACTIONS.find(([e]) => e === r.e)?.[1] || r.e}`);
  }

  // ---------------------------------------------------------------- the symbol by your name

  let showSavedMark = () => {}; // brings the landing page's picker up to date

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
    showSavedMark = show;
  }
  addMarkPicker();

  /** During a game: the picker over the page (overlays.js). The new symbol is saved, and the host told. */
  function changeMark() {
    const V = state.view;
    const mine = V?.players?.[V.me];
    openMarkPicker({
      current: mine ? mine.mark || '' : savedMark(), // the one the room shows by your name
      onPick(m) {
        saveMark(m);
        showSavedMark();
        net.setMyMark(m);
        announceMessage(m ? `Your symbol is now ${MARK_NAMES[m]}.` : 'You have no symbol now.');
      },
    });
  }

  // ---------------------------------------------------------------- between games: the dock

  // The dock sits at the foot of the screen between games (overlays.js), for everyone, host or not. On a
  // game's result it asks "What next?": each player taps the game they'd like, this one being "Same
  // again", and the host sees the count beside the "Play something else" buttons (moveRoomBox in
  // games.js). Once the night has a game in it, it has a button for tonight's standings, which the host
  // keeps for the whole room (net.js); and where there are notifications, the switch for them. During a
  // game it's away, and so is it while the heads-up before a move is up.

  const between = (V) => !!V && (V.phase === 'lobby' || V.phase === 'over');
  const nameIn = (V) => V?.players?.[V.me]?.name || '';
  const titleOf = (path) => GAMES.find((g) => g.path === path)?.title || path;
  // People in the room, the practice bot aside: alone with the bot, there's nobody to agree with on what's next.
  const people = (V) => Object.values(V?.players || {}).filter((p) => p && !p.bot).length;

  /** A new view (null on leaving): who this player is in it, for the results noted (records.js), and what it means for the vote. */
  function viewChanged(before, V) {
    playingAs(nameIn(V));
    if (V?.phase === 'over' && before && before.room === V.room && before.phase !== 'over') arrived = ++seen;
    if (V?.phase !== 'over' && (myVote || Object.keys(votes).length)) {
      // The room left the result (a game started, back to the waiting room) or the page left the room: the
      // vote is over, and the next starts afresh. The host clears the votes too (net.js); the host's box
      // stops showing them now rather than when the count comes.
      myVote = '';
      votes = {};
      noteVotes(votes);
    }
    if (V?.phase !== 'over') delete state.local.picked; // the next result's "Pick for us" tosses afresh
    if (V) return;
    standings = null;
    closeStandings();
  }

  /** Shows the dock as things are now, or takes it away. */
  function showDockNow() {
    const V = state.view;
    if (!between(V) || moving || soon) return hideDock();
    const vote = V.phase === 'over' && here && people(V) > 1
      ? {
        options: [here, ...GAMES.filter((g) => g !== here)].map((g) => ({
          game: g.path, label: g === here ? 'Same again' : g.title, count: votesFor(votes, g.path), mine: myVote === g.path,
        })),
        open: shutFor !== seen,
        arrived: arrived === seen,
      }
      : null;
    const notify = notifySupported() ? { on: notifyOn() } : null;
    if (!vote && !standings && !notify) return hideDock();
    showDock({
      vote,
      standings: !!standings,
      notify,
      onVote: castVote,
      onVoteOpen(open) {
        shutFor = open ? -1 : seen;
        showDockNow();
      },
      onStandings: openStandings,
      onNotify: toggleNotify,
    });
    if (vote?.open) arrived = -1; // it slid in once: shown again (after a heads-up that was called off), it's just there
  }

  /** This player taps a game in "What next?": their vote, or, tapped again, no vote. */
  function castVote(game) {
    const next = myVote === game ? '' : game;
    // the host takes only so many votes at once from each player (net.js): past that, this one waits
    if (net.vote(next)) return toast('Wait a moment before you vote again.');
    myVote = next;
    showDockNow();
  }

  /** The room's votes for the next game, or this player's own (as the host has it), changed: the dock's buttons, and the host's "Play something else" box. */
  function votesCame(v, mine) {
    votes = v;
    myVote = mine;
    noteVotes(v);
    if (state.view && state.view.host === state.view.me) render(); // only the host's screen has the box
    showDockNow();
  }

  /** The night's standings changed, or arrived. */
  function standingsCame(s) {
    standings = s && s.rows.length ? s : null;
    if (!standings) closeStandings();
    else if (standingsOpen()) {
      showStandings(standingsModel(), { open: false });
      preparePicture();
    }
    showDockNow();
  }

  /** Whether this player hosts the room in view. */
  function amHost(V) {
    return !!V && V.host === V.me;
  }

  function standingsModel() {
    const joins = standings.joins || [];
    // your row is the one your name counts as, if the host joined it to another
    const me = nameKey(sameAs(joins)(nameIn(state.view)));
    standingsHost = amHost(state.view);
    return {
      line: gamesLine(standings.games, titleOf),
      pair: pairLine(standings.pair),
      tables: standingsTables(standings, titleOf).map((t) => ({ ...t, rows: t.rows.map((r) => ({ ...r, you: !!me && nameKey(r.name) === me })) })),
      note: 'The host’s page keeps this for the whole room, from game to game. Games against the practice bot aren’t in it.',
      onPicture: shareStandings,
      onCopy: canCopyPicture() ? copyStandings : undefined,
      // only the host can join two names into one person; everyone else sees the standings that come of it
      joins: standingsHost
        ? {
          list: joins,
          names: standings.rows.map((r) => r.name).sort((a, b) => a.localeCompare(b)),
          onJoin: net.joinNightNames,
          onUndo: net.unjoinNightName,
        }
        : null,
    };
  }

  function openStandings() {
    if (!standings) return;
    showStandings(standingsModel());
    preparePicture();
  }

  // The picture of the standings (picture.js), made as the standings open, and again when they change while
  // they're open: a phone's share sheet only opens straight after a tap, so it must be ready by then.
  let picture = { key: '', file: /** @type {Promise<File> | null} */ (null) };
  function preparePicture() {
    if (!standings) return;
    const plan = {
      date: new Date().toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }),
      line: gamesLine(standings.games, titleOf),
      pair: pairLine(standings.pair),
      tables: standingsTables(standings, titleOf),
    };
    const key = JSON.stringify(plan);
    if (picture.key === key) return;
    const file = makePicture(plan, `game-night-standings-${localDay()}.png`);
    file.catch(() => null); // a failure shows when someone asks for it
    picture = { key, file };
  }

  /**
   * Shares the picture of the standings, or saves it where the device can't share it. What became of it is
   * said in the standings' window, or in a toast if the window was closed meanwhile (sayInStandings).
   */
  async function shareStandings() {
    if (!standings) return;
    preparePicture();
    const say = (text) => sayInStandings(text) || toast(text);
    try {
      const how = await sharePicture(await picture.file, 'Tonight’s standings');
      if (how === 'saved') say('Saved a picture of tonight’s standings. Post it in your group chat.');
    } catch {
      picture.key = ''; // to try again next time
      say('Your browser couldn’t make the picture.');
    }
  }

  /** Puts the picture of the standings on the clipboard, to paste into a chat such as Discord. */
  async function copyStandings() {
    if (!standings) return;
    preparePicture();
    const say = (text) => sayInStandings(text) || toast(text);
    try {
      await copyPicture(picture.file);
      say('Copied the picture. Paste it into your group chat.');
    } catch {
      picture.key = ''; // to try again next time
      say('Your browser couldn’t copy the picture. Share it or save it instead.');
    }
  }

  // ---------------------------------------------------------------- pick for us

  /**
   * Host: "Pick for us", beside the votes for what's next (moveRoomBox in games.js): the game with the most
   * votes, a tie settled at random (and kept, so asking again doesn't toss again). Another game goes through
   * "Sure?" and the heads-up, as its own button does. This one, when the most votes are for the same again,
   * stays: the host starts the next game.
   */
  function pickForUs() {
    const L = state.local;
    const armedFor = L.arm && typeof L.arm.key === 'string' && L.arm.key.startsWith('pick:') && armed(L.arm, L.arm.key) ? L.arm.key.slice(5) : '';
    const path = votedPick(votes, armedFor || L.picked || '');
    if (!path) return toast('Nobody has voted yet.');
    L.picked = path;
    if (path !== here?.path) return confirmThen('pick:' + path, () => moveTo(path));
    L.arm = null;
    render();
    toast(mostVoted(votes).length > 1
      ? 'A tie, and the toss says the same again. Start the next game when you’re ready.'
      : 'The most votes are for the same again. Start the next game when you’re ready.');
  }

  // ---------------------------------------------------------------- notifications on your turn

  let showNotifySwitch = () => {}; // brings the first page's switch up to date

  /**
   * Switches notifications on your turn on or off (notify.js), from either switch: the first page's, or
   * the dock's. Switching on is when the browser asks for permission, so it's only ever this click.
   */
  async function toggleNotify() {
    const was = notifyOn();
    const got = await switchNotify(!was);
    if (got === 'on') toast('You’ll get a notification when it’s your turn and this page is out of sight.');
    else if (got === 'off') toast('Notifications are off.');
    else if (got === 'blocked') toast('Your browser blocks notifications from this site. To get them, allow them in its settings for this page.');
    else if (got === 'dismissed') toast('Notifications are still off. To get them, say yes when your browser asks.');
    showNotifySwitch();
    showDockNow();
  }

  /** Adds the switch for notifications on your turn under the symbol picker, where the browser has notifications. */
  function addNotifySwitch() {
    if (!notifySupported()) return;
    const after = $('#enter .marks') || $('#name')?.closest('.field');
    if (!after) return;
    const box = document.createElement('div');
    box.className = 'notifyme';
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn ghost sm';
    b.id = 'notifyme';
    b.textContent = '🔔 Notify me on my turn';
    const hint = document.createElement('small');
    hint.className = 'mute';
    box.append(b, ' ', hint);
    after.after(box);
    const show = () => {
      b.setAttribute('aria-pressed', String(notifyOn()));
      hint.textContent = notifyBlocked() ? 'Your browser blocks notifications from this site.' : 'when this page is out of sight, behind another app';
    };
    b.addEventListener('click', toggleNotify);
    show();
    showNotifySwitch = show;
  }
  addNotifySwitch();

  // ---------------------------------------------------------------- two-click confirms

  /**
   * The first click arms the button for 3 seconds ("Sure? …"), the second runs `then`. A second click
   * straight after the first is a double click, so it's let go: "Sure?" is there to be read first.
   */
  function confirmThen(key, then) {
    const L = state.local;
    if (armed(L.arm, key)) {
      if (justArmed(L.arm)) return;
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
    } else if (a === 'pick-voted') pickForUs();
    else if (a === 'mymark') changeMark();
    else if (a === 'react' && isReaction(b.dataset.emoji)) {
      const wait = net.react(b.dataset.emoji);
      if (wait) restReactions(wait);
    } else if (a === 'sound') {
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
  /** Whatever the address names as a room (#CODE): five letters, or ''. */
  const codeInAddress = () => location.hash.slice(1).toUpperCase().replace(/[^A-Z]/g, '');

  // An invite link opened in a tab already on this first page changes only the address's #CODE: the page
  // doesn't load again, so it takes the new code itself. Not in a room (or on the way into one), whose
  // code the address shows.
  addEventListener('hashchange', () => {
    const code = codeInAddress();
    if (state.view || state.status || code.length !== 5) return;
    $('#code').value = code;
    invite();
    showError('');
    (o.clean($('#name').value, 20) ? joinButton : $('#name')).focus();
  });
  // An invite link pasted into the code box: its code goes in, not the start of the link.
  takePastedCodes($('#code'), () => {
    if (invited) joinLabel();
    showError('');
  });

  // Coming back into view: a wake lock goes when the page is hidden, so take it again (awake.js);
  // and a phone that slept may have lost its connection without a word, so check it now rather
  // than at the next ping (net.js, Waking up). The same when the network comes back.
  // Either way, the host hears whether this page is in sight, so the room sees who's looking (net.js).
  document.addEventListener('visibilitychange', () => {
    net.lookAway(document.visibilityState === 'hidden');
    if (document.visibilityState !== 'visible') return;
    keepAwake(net.hostingForOthers());
    net.checkConnection();
  });
  net.lookAway(document.visibilityState === 'hidden'); // a page opened behind another, say
  addEventListener('online', () => net.checkConnection());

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
  const hashCode = codeInAddress();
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
  // Going into a room waits until the game's own page has finished loading: a host reopening a room
  // draws the first view at once, and the game's onView must not run before the rest of its main.js has
  // (a variable it reads that isn't set up yet would stop the room from opening at all).
  queueMicrotask(() => {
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
      const others = othersToOffer(); // stayed behind when the room here went, before a reload
      if (others) showJoinOthers(others.note, others.g);
      if (hashCode.length === 5) (nameBefore ? joinButton : $('#name')).focus();
    }
  });

  return { confirmThen };
}
