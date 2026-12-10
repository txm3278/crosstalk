// Entry point for Outrank: starts the page (common/setup.js does what every
// game does), then handles Outrank's own buttons and forms, and plays sound cues.
import * as net from '../../common/net.js';
import * as rules from './rules.js';
import {
  state, render, cleanView, moveText, clockText, pageTitle, confirmOn, setConfirm, hintFor, keyTargets, keysLive, pickLive, screenPlace, replayStep, resultFor, matchUnderWay,
  planTargets, bankShown, recapText, dailyText, myTurn, leadAt, compareFound, myDaily,
} from './ui.js';
import { noteDaily, readDaily, dailyResultOf } from './daily.js';
import { toast, copyText } from '../../common/page.js';
import { startPage } from '../../common/setup.js';
import { announceMessage } from '../../common/dom.js';
import { getAttention, setTitle } from '../../common/attention.js';
import { newMessages } from '../../common/chat.js';
import { noteResult, sawItEnd } from '../../common/records.js';
import { play } from '../../common/sound.js';
import { KEYS } from './keys.js';

/** @type {(s: string) => any} */
const $ = (s) => document.querySelector(s);

let kept = ''; // the finished game last noted, so each view of the same result doesn't read storage again
let keptDaily = ''; // … and the daily deal last noted
const { clean, SEATS, SPOTS, OTHER, colorOf, moveSpot } = rules;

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
    // A seat someone watching may take once a wait is over, or a Nudge button that's due: redraw then, since
    // the host sends nothing.
    const waits = v ? [...Object.values(v.players).map((p) => p.wait), v.nudgeIn].filter((w) => w > 0) : [];
    if (waits.length) setTimeout(() => state.view === v && render(), Math.min(...waits) + 50);
    soundsFor(before, v);
    nudged(before, v);
    drawOffered(before, v);
    readOutChat(before, v);
    readOutMoves(before, v);
    setTitle(pageTitle(v));
    keepResult(before, v);
    keepDaily(v);
  },
});

// ---------------------------------------------------------------- past games

/** Notes a finished game this tab saw end in this browser's record of past games (practice games too, marked so). */
function keepResult(before, v) {
  if (!sawItEnd(before, v)) return;
  const r = resultFor(v);
  if (!r || r.key === kept) return;
  kept = r.key;
  noteResult(r);
}

/**
 * Notes how a daily deal you played went, for your run on the first page and to compare with friends
 * (daily.js). Any view of its result will do, a reload's too; only the first try at a day's deal is kept.
 */
function keepDaily(v) {
  if (!v || v.phase !== 'over' || !v.daily || keptDaily === `${v.room}:${v.gameId}`) return;
  const r = dailyResultOf(v);
  if (!r) return;
  keptDaily = `${v.room}:${v.gameId}`;
  noteDaily(v.daily, r);
}

/**
 * Compare: reads a friend's copied daily deal result, and puts it beside yours. On the first page from the box
 * there; after a daily deal, from the box under your result (state.local.cmppaste, kept as it's typed).
 */
function compareDaily() {
  const V = state.view;
  const found = readDaily(V ? state.local.cmppaste : $('#dailypaste')?.value);
  const r = found.result;
  if (V) {
    Object.assign(state.local, { cmp: { ...found, game: V.gameId }, cmpOpen: V.gameId });
    render();
  } else {
    const out = $('#dailyout');
    if (out) out.innerHTML = compareFound(found, r ? myDaily(r.date) : null);
  }
  announceMessage(found.error || `${r.name || 'Your friend'}’s result is ${myDaily(r.date) ? 'beside yours' : 'below'}.`);
}

// ---------------------------------------------------------------- sound cues

/** @param {import('./types.d.ts').View} before @param {import('./types.d.ts').View} after */
function soundsFor(before, after) {
  if (!before || !after || before.room !== after.room) return;
  const mine = after.mySeat, spot = after.mySpot;
  if (after.phase === 'over' && before.phase !== 'over') {
    // the color you played (with partners, yours and your partner's)
    const at = after.final ? SPOTS.find((s) => after.final[s] === after.me) : spot;
    const played = at ? colorOf(at) : null;
    play(!played || after.winner === 'draw' || after.winner === played ? 'win' : 'lose');
    return;
  }
  const L = after.last;
  // a move taken back (Undo) leaves an earlier move as the latest: that's no new card put down
  const undone = !!L && !!before.last && before.gameId === after.gameId && (L.n ?? 0) < (before.last.n ?? 0);
  const fresh = L && !undone && JSON.stringify(L) !== JSON.stringify(before.last);
  if (fresh && (L.kind === 'play' || L.kind === 'discard')) {
    // a player hears a capture as good or bad news (a partner's too); any other move by someone else (every move,
    // watching) is a card put down
    if (L.kind === 'play' && L.took && mine) play(L.seat === mine ? 'good' : 'bad');
    else if (moveSpot(L) !== spot) play('card');
  }
  rematchAsked(before, after);
  // your turn: it just came round, or others' planned moves came straight back after yours
  const plannedReply = fresh && L.kind === 'play' && L.planned && moveSpot(L) !== spot;
  if (myTurn(after) && (before.turnAt !== spot || before.phase !== 'play' || plannedReply)) {
    play('turn');
    getAttention('● Your turn');
  }
  if (newMessages(before.chat, after.chat).some((m) => m.from !== after.me)) play('chat');
  if (after.phase === 'lobby' && Object.keys(after.players).length > Object.keys(before.players).length) play('join');
}

/** When another player (or, for the host, any player) asks for a rematch: a cue, and the tab's title flashes. */
function rematchAsked(before, after) {
  if (after.phase !== 'over' || before.phase !== 'over' || !after.rematch || !before.rematch) return;
  const asking = SPOTS.filter((s) => after.rematch[s] && !before.rematch[s] && after.seats[s] && after.seats[s] !== after.me);
  const forMe = after.mySeat ? asking.length > 0 : after.host === after.me && asking.length > 0;
  if (!forMe) return;
  play('turn');
  getAttention('● Rematch?');
}

/** Tells a player someone nudged them: a sound, a message, and a flashing tab title if they're elsewhere (as in Crosstalk). */
function nudged(before, after) {
  if (!before || !after || before.room !== after.room || !after.nudgeTo || after.seats[after.nudgeTo] !== after.me) return;
  const was = before.phase === after.phase && before.turnAt === after.turnAt ? before.nudges || 0 : 0; // nudges start again each turn
  if (after.nudges <= was) return;
  play('turn');
  toast(`${after.players[after.nudgeBy]?.name || 'Someone'} sent a nudge: everyone is waiting for your move.`);
  getAttention('● Everyone is waiting for your move', { buzz: true });
}

/** When the other player (with partners, either of the other side) offers a draw: a cue, and the tab's title flashes, since it waits on an answer. */
function drawOffered(before, after) {
  const o = after?.drawOffer;
  if (!before || !o || o.declined || !after.mySeat || o.seat !== OTHER[after.mySeat]) return;
  const b = before.drawOffer;
  if (b && !b.declined && b.seat === o.seat) return;
  play('turn');
  getAttention('● A draw is offered');
}

/** Reads others' moves (a partner's too, and both opening cards) out to screen readers; someone watching hears every move. */
function readOutMoves(before, after) {
  if (!before || !after || before.room !== after.room) return;
  let seen = before.log.length ? before.log[before.log.length - 1].n : 0;
  const latest = after.log.length ? after.log[after.log.length - 1].n : 0;
  if (latest < seen) {
    // a new game numbers its moves from 1; in the same game, moves were taken back (Undo against the bot)
    if (before.gameId === after.gameId) return announceMessage('A move was taken back.');
    seen = 0;
  }
  for (const m of after.log) if (m.n > seen && (!m.seat || moveSpot(m) !== after.mySpot)) announceMessage(moveText(after, m, true));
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
  else if (a === 'partners') net.send({ type: 'swap', partners: true }); // with partners: Red 1 gets the next partner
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
    if (L.selected && secondPress()) net.send({ type: 'discard', card: L.selected });
  } else if (a === 'again') net.send({ type: 'start' });
  else if (a === 'swapagain') net.send({ type: 'start', swap: true });
  else if (a === 'endgame') confirmThen('endgame', () => net.send({ type: 'reset' }));
  else if (a === 'rematch') net.send({ type: 'rematch', want: b.dataset.want !== '0' });
  else if (a === 'bot') net.send({ type: 'bot', seat: b.dataset.seat });
  else if (a === 'unbot') net.send({ type: 'kick', id: b.dataset.id || rules.BOT_ID });
  else if (a === 'endmatch') confirmThen('endmatch', () => net.send({ type: 'endMatch' }));
  else if (a === 'resign') confirmThen('resign', () => net.send({ type: 'resign' }));
  else if (a === 'draw') net.send(b.dataset.v === 'offer' ? { type: 'draw' } : { type: 'draw', accept: b.dataset.v === 'yes' });
  else if (a === 'nudge') net.send({ type: 'nudge' });
  else if (a === 'plan') {
    // during the other player's turn: plan the picked card on a space, or drop the plan (tapping it again does too)
    const P = state.view?.plan;
    if (b.dataset.v === 'off') return net.send({ type: 'plan', card: null });
    if (!L.selected) return toast('Pick a card from your hand first.');
    planAt(+b.dataset.spot, P);
  } else if (a === 'undo') {
    Object.assign(L, { selected: null, pending: null, hint: null, keyCell: null });
    net.send({ type: 'undo' });
  } else if (a === 'daily') net.send({ type: 'daily' });
  else if (a === 'line') net.send({ type: 'line', join: b.dataset.v === 'join' });
  else if (a === 'jump' || a === 'swing') jumpTo(+b.dataset.v);
  else if (a === 'lead') {
    // a tap on the lead chart jumps to the move nearest where it landed: on a phone a move's strip is too thin to aim at
    const box = b.getBoundingClientRect();
    if (box.width) jumpTo(leadAt(+b.dataset.n, (e.clientX - box.left) / box.width));
  }
  else if (a === 'recap' && state.view) {
    const daily = !!state.view.daily;
    copyText(daily ? dailyText(state.view) : recapText(state.view), daily ? 'Your result is copied. Paste it to friends to compare.' : 'Game recap copied. Paste it into your group chat.',
      `Your browser didn’t allow copying. Open “${daily ? 'Your result as text' : 'The recap as text'}” and copy it from there.`);
  } else if (a === 'compare') compareDaily();
  else if (a === 'autoplay') toggleAutoplay();
  else if (a === 'catchup') lookBack(b.dataset.v !== 'off');
  else if (a === 'matchlen') {
    // the answer to "End the current match?" (see matchAsk in ui.js): a new length, or a new number of players
    const of = L.matchAsk, four = L.playersAsk;
    L.matchAsk = L.playersAsk = null;
    if (b.dataset.v === 'end' && four != null) net.send({ type: 'settings', partners: four, endMatch: true });
    else if (b.dataset.v === 'end' && of != null) net.send({ type: 'settings', bestOf: of, endMatch: true });
    render();
    $(four != null ? '#players' : '#bestOf')?.focus();
  }
  else if (a === 'hint') {
    // what the bot would do in your seat, from your own view: the card is picked, and focus moves to the
    // starred space (or Discard), so Enter plays it there like any other space, not Hint again
    const h = hintFor(state.view);
    if (!h) return;
    Object.assign(L, { hint: h, selected: h.card, pending: null, keyCell: h.cell });
    render();
    $(h.cell == null ? '#game [data-act="discard"]' : `#game [data-cell="${h.cell}"], #game [data-spot="${h.cell}"]`)?.focus();
  } else if (a === 'replay') stepReplay(b.dataset.v);
  else if (a === 'confirm') {
    setConfirm(!confirmOn());
    L.pending = null;
    render();
  }
});

/**
 * With confirm moves on, Discard (the button or the D key) needs pressing
 * twice, like placing a card: the first press only asks (false), the second
 * discards (true).
 */
function secondPress() {
  const L = state.local;
  if (!confirmOn()) return true;
  if (L.pending?.discard && L.pending.card === L.selected) {
    L.pending = null;
    return true;
  }
  L.pending = { card: L.selected, discard: true };
  render();
  return false;
}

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

/** Plans the picked card on a space for when your turn starts; the same card on the space it's planned for drops the plan. */
function planAt(cell, P = state.view?.plan) {
  const card = state.local.selected;
  if (P && P.card === card && P.cell === cell) net.send({ type: 'plan', card: null });
  else net.send({ type: 'plan', card, cell });
}

// Folding sections stay open or shut across redraws: the recap as text, and comparing with a friend, for this
// game. The toggle event doesn't bubble, so it's caught on its way down.
document.addEventListener('toggle', (e) => {
  const el = /** @type {HTMLDetailsElement} */ (e.target);
  if (el.id === 'recap') state.local.recapOpen = el.open ? state.view?.gameId : null;
  if (el.id === 'cmpbox') state.local.cmpOpen = el.open ? state.view?.gameId : null;
}, true);

document.addEventListener('change', (e) => {
  const el = /** @type {HTMLSelectElement} */ (e.target);
  if (el.id === 'players') {
    // two players, or four as partners; part way through a match, that would end it: ask first (see matchAsk in ui.js)
    const four = el.value === '4';
    if (state.view && matchUnderWay(state.view)) {
      Object.assign(state.local, { playersAsk: four, matchAsk: null });
      render();
    } else net.send({ type: 'settings', partners: four });
  } else if (el.id === 'tiebreak') net.send({ type: 'settings', tiebreak: el.value === '1' });
  else if (el.id === 'stayOn') net.send({ type: 'settings', stayOn: el.value === '1' });
  else if (el.id === 'rules') net.send({ type: 'settings', rules: el.value });
  // the clock: a turn timer ("30") or a time bank ("b300"), each turning the other off
  else if (el.id === 'turnTimer') net.send(el.value.startsWith('b') ? { type: 'settings', bank: +el.value.slice(1), timer: 0 } : { type: 'settings', timer: +el.value, bank: 0 });
  else if (el.id === 'bestOf') {
    // part way through a match, a new length would end it: ask first (see matchAsk in ui.js)
    if (state.view && matchUnderWay(state.view)) {
      Object.assign(state.local, { matchAsk: +el.value, playersAsk: null });
      render();
    } else net.send({ type: 'settings', bestOf: +el.value });
  }
  else if (el.id.startsWith('botLevel')) net.send({ type: 'bot', id: el.dataset.id, level: el.value });
});

// ---------------------------------------------------------------- turn clock

let lastSecond = null;
setInterval(() => {
  const V = state.view;
  if (!V || state.turnAt == null) return;
  let secs = Math.max(0, Math.ceil((state.turnAt - Date.now()) / 1000));
  for (const el of document.querySelectorAll('[data-countdown]')) {
    el.querySelector('b').textContent = clockText(secs);
    el.classList.toggle('urgent', secs <= 10);
  }
  if (V.banks) {
    // the time banks: the one on the clock counts down, then the grace for the move once it's empty
    const elapsed = Date.now() - state.viewAt;
    for (const el of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-bank]'))) {
      const s = SPOTS.find((x) => x === el.dataset.bank); // a place: with partners, each of the four has a bank
      if (!s) continue;
      const b = bankShown(V.banks, s, elapsed);
      el.querySelector('b').textContent = b.text;
      el.querySelector('i').textContent = b.grace ? ' to move' : '';
      el.classList.toggle('grace', b.grace);
      el.classList.toggle('urgent', b.urgent);
    }
    // both players can be on the clock while choosing opening cards: the ticks are for this player's own
    const mine = V.mySpot && V.banks[V.mySpot];
    if (mine && mine.due != null) secs = Math.ceil(bankShown(V.banks, V.mySpot, elapsed).due / 1000);
  }
  if (secs !== lastSecond) {
    lastSecond = secs;
    if (secs > 0 && secs <= 5 && onTheClock(V)) play('tick'); // only for the player whose clock it is
  }
}, 250);

/** Whether the clock is on this player: their turn, or an opening card they haven't put down yet (with partners, a first partner's). */
function onTheClock(V) {
  if (!V.mySpot) return false;
  if (V.phase === 'opening') return !!V.opening && SEATS.includes(V.mySpot) && V.opening.down[V.mySpot] == null;
  return myTurn(V);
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

/**
 * Steps the replay after a game, or the look back during one: 'first',
 * 'prev', 'next' or 'last'. A step by hand pauses the replay playing itself.
 * Returns whether it moved.
 */
function stepReplay(v, auto = false) {
  const V = state.view, L = state.local;
  if (!V || !document.querySelector('#game .replay')) return false;
  const over = V.phase === 'over';
  if (!over && L.catchup == null) return false;
  const n = V.history.length;
  const k = replayStep(V);
  const to = v === 'first' ? 1 : v === 'last' ? n : v === 'prev' ? k - 1 : v === 'next' ? k + 1 : k;
  if (to < 1 || to > n || to === k) return false;
  if (!auto) stopAutoplay();
  if (over) L.replay = to;
  else L.catchup = to;
  render();
  announceMessage([...document.querySelectorAll('#game .replaytexts p')].map((p) => p.textContent).join(' '));
  return true;
}

/** After a game, the replay jumps straight to move `k`: a turning point, or a point on the lead chart. */
function jumpTo(k) {
  const V = state.view, L = state.local;
  if (!V || V.phase !== 'over' || !V.history?.length || !Number.isFinite(k)) return;
  stopAutoplay();
  L.replay = Math.max(1, Math.min(V.history.length, Math.floor(k)));
  render();
  announceMessage([...document.querySelectorAll('#game .replaytexts p')].map((p) => p.textContent).join(' '));
}

const AUTOPLAY_EVERY = 1700; // ms each move stays on screen while the replay plays itself: long enough to read the line
let autoTimer = null;

/** Play: the replay steps through the game by itself, from the start if it's at the end. Pause stops it. */
function toggleAutoplay() {
  const V = state.view, L = state.local;
  if (!V || V.phase !== 'over' || !V.history?.length) return;
  if (L.autoplay) {
    stopAutoplay();
    render();
    return;
  }
  stopAutoplay();
  if (replayStep(V) >= V.history.length) L.replay = 1;
  L.autoplay = true;
  render();
  autoTimer = setInterval(() => {
    const W = state.view;
    if (!state.local.autoplay || !W || W.phase !== 'over' || !stepReplay('next', true)) {
      stopAutoplay();
      if (state.view) render();
    }
  }, AUTOPLAY_EVERY);
}

function stopAutoplay() {
  clearInterval(autoTimer);
  autoTimer = null;
  state.local.autoplay = false;
}

/** During a game, opens the look back through the moves so far (at the latest one), or goes back to the game. */
function lookBack(open) {
  const V = state.view, L = state.local;
  if (open && V?.phase === 'play' && V.history?.length) {
    L.catchup = V.history.length;
    render();
    $('#game .replay [data-v="prev"]')?.focus();
  } else if (!open && L.catchup != null) {
    L.catchup = null;
    render();
    $('#catchup')?.focus();
  }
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

// Whenever you hold cards you can pick from, 1, 2 and 3 pick one and Escape lets go of it. On your turn,
// and while you choose an opening card, the arrow keys move between the glowing spaces, Enter plays and
// D discards (twice, with confirm moves on). During the other player's turn, the arrows move between the
// spaces the card could go, and Enter plans it there. After a game, and looking back during one, ← and →
// step through the moves. Nothing here fires while typing in chat or choosing in a dropdown.
document.addEventListener('keydown', (e) => {
  const V = state.view, L = state.local;
  if (!V || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = /** @type {Element} */ (e.target);
  if (t?.closest?.('input, textarea, select, [contenteditable]')) return;
  // looking back during a game: ← and → step, Escape goes back to the game
  if (L.catchup != null && V.phase === 'play') {
    if (e.key === 'Escape') lookBack(false);
    else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && stepReplay(e.key === 'ArrowLeft' ? 'prev' : 'next')) e.preventDefault();
    return;
  }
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
  // a card can be picked to plan with during the other player's turn too, as with a click
  if (e.key === '1' || e.key === '2' || e.key === '3') {
    const card = pickLive(V) && V.hand[+e.key - 1];
    if (!card) return;
    e.preventDefault();
    Object.assign(L, { selected: card, pending: null, keyCell: null });
    render();
    return;
  }
  // during the other player's turn, the keys plan a move rather than play it
  const planning = !keysLive(V) && planTargets(V).length > 0;
  if (!keysLive(V) && !planning) return;
  const targets = planning ? planTargets(V) : keyTargets(V);
  if (e.key === 'd' || e.key === 'D') {
    if (planning || V.phase !== 'play' || !L.selected) return;
    e.preventDefault();
    if (secondPress()) net.send({ type: 'discard', card: L.selected }); // with confirm moves on, D twice
  } else if (ARROWS[e.key]) {
    if (!targets.length) return;
    e.preventDefault();
    const cell = nextSpace(V, targets, L.keyCell, ARROWS[e.key]);
    L.keyCell = cell;
    // with confirm moves on, the space the arrows reach is the first tap: Enter there is the second
    if (confirmOn() && !planning) {
      L.pending = { card: L.selected, cell };
      render();
    }
    $(`#game [data-cell="${cell}"], #game [data-spot="${cell}"]`)?.focus();
  } else if (e.key === 'Enter') {
    if (t?.closest?.('#game button, #game a')) return; // a focused button (a glowing space too) presses as usual
    const cell = targets.includes(L.keyCell) ? L.keyCell : targets.length === 1 ? targets[0] : null;
    if (cell == null) return;
    e.preventDefault();
    if (planning) planAt(cell);
    else playAt(cell);
  }
});
