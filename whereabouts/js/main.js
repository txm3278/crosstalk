// Entry point for Whereabouts: starts the page (common/setup.js does what every
// game does), then handles Whereabouts’ own buttons, and runs the clocks and
// sound cues.
import * as net from '../../common/net.js';
import * as rules from './rules.js';
import { state, render, cleanView, clockText, pageTitle, resultRecord, outsidersOf } from './ui.js';
import { nextMark, nextPersonMark, sharedNotes } from './notes.js';
import { toast } from '../../common/page.js';
import { startPage } from '../../common/setup.js';
import { announceMessage } from '../../common/dom.js';
import { getAttention, setTitle } from '../../common/attention.js';
import { newMessages } from '../../common/chat.js';
import { noteResult, sawItEnd } from '../../common/records.js';
import { play } from '../../common/sound.js';
import { load, save } from '../../common/storage.js';
import { KEYS, PREFS_KEY } from './keys.js';

/** @type {(s: string) => any} */
const $ = (s) => document.querySelector(s);

let kept = ''; // the finished game last noted, so each view of the same result doesn't note it again

const { confirmThen } = startPage({
  // a new room starts with the settings this browser's host used last time
  game: { ...rules, newGame: (room, id) => rules.useSavedSettings(rules.newGame(room, id), load(localStorage, PREFS_KEY)) },
  idPrefix: 'whereabouts-v1-',
  keys: KEYS,
  state,
  render,
  cleanView,
  clean: rules.clean,
  title: 'Whereabouts',
  invitees: 'your friends',
  onView(before, v) {
    // Waits the host counts (taking an absent asker's turn, a nudge, passing a turn on, calling off a
    // round, moving on from a result): redraw as each is over, since the host sends nothing then.
    const R = v?.round;
    const waits = v ? [R?.takeIn, R?.awayIn, R?.nudgeIn, R?.passIn, v.nextIn].filter((w) => w > 0) : [];
    for (const w of waits) setTimeout(() => state.view === v && render(), w + 50);
    soundsFor(before, v);
    nudged(before, v);
    readOutChat(before, v);
    rememberSettings(v);
    keepResult(before, v);
    setTitle(pageTitle(v));
  },
});

// ---------------------------------------------------------------- past games

/** Notes a finished game this tab saw end in this browser's record of past games. */
function keepResult(before, v) {
  if (!sawItEnd(before, v)) return;
  const r = resultRecord(v);
  if (r.key === kept) return;
  kept = r.key;
  noteResult(r);
}

/** After the host changes a setting, this browser keeps the settings for their next room. */
function rememberSettings(v) {
  if (!state.local.settingsChanged || !v || v.host !== v.me || v.phase !== 'lobby') return;
  state.local.settingsChanged = false;
  const S = v.settings;
  save(localStorage, PREFS_KEY, { packs: S.packs, minutes: S.minutes, rounds: S.rounds, withRoles: S.withRoles, outsiders: S.outsiders });
}

// ---------------------------------------------------------------- sound cues

const inRound = (v) => !!v?.round && v.round.ids.includes(v.me);

/** The latest question's number in a view, or 0. */
const lastAsked = (v) => v?.round?.log.at(-1)?.n || 0;

/** Plays a cue for whatever changed between two views, and flashes the tab's title when the player is needed. */
function soundsFor(before, after) {
  if (!before || !after || before.room !== after.room) return;
  const R = after.round;
  const stepped = before.phase !== after.phase || before.roundNo !== after.roundNo || before.gameNo !== after.gameNo;
  const newRound = stepped && after.phase === 'play' && before.phase !== 'accuse';
  // It's this player's turn to ask: a new round they start, or a question just put to them.
  if (after.phase === 'play' && R.asker === after.me && (newRound || (lastAsked(after) !== lastAsked(before) && R.log.at(-1)?.to === after.me))) {
    play('turn');
    getAttention('● Your turn to ask', { buzz: newRound });
    return;
  }
  if (newRound) {
    play('clues');
    if (inRound(after)) getAttention('● A new round', { buzz: true });
    return;
  }
  if (stepped) {
    if (after.phase === 'accuse' && inRound(after)) {
      play('turn');
      if (R.vote.target !== after.me && R.vote.by !== after.me) getAttention(`● Vote: is someone ${R.outsiders > 1 ? 'an' : 'the'} outsider?`, { buzz: true });
    } else if (after.phase === 'final' && inRound(after)) {
      play('turn');
      getAttention('● Time’s up: vote', { buzz: true });
    } else if (after.phase === 'last') {
      const me = (R.caught || []).includes(after.me); // a doctored view could leave it out
      play(me ? 'turn' : 'clues');
      if (me) getAttention('● Name the place');
    } else if (after.phase === 'reveal') {
      const r = R.result;
      if (r.end !== 'void') play(!inRound(after) || (r.winner === 'outsider') === outsidersOf(r).includes(after.me) ? 'good' : 'bad');
    } else if (after.phase === 'over') play((after.winners || []).includes(after.me) || !after.score.some((x) => x.id === after.me) ? 'win' : 'lose');
    if (after.phase !== 'play') return;
  }
  if (newMessages(before.chat, after.chat).some((m) => m.from !== after.me)) play('chat');
  else if (after.phase === 'lobby' && Object.keys(after.players).length > Object.keys(before.players).length) play('join');
}

/** Tells the asker that someone nudged them: a sound, a message, and a flashing tab title if they're elsewhere. */
function nudged(before, after) {
  const R = after?.round;
  if (!before || !R || before.room !== after.room || after.phase !== 'play' || R.asker !== after.me) return;
  const was = before.phase === 'play' && before.round?.asker === after.me && before.roundNo === after.roundNo ? before.round.nudges || 0 : 0;
  if (R.nudges <= was) return;
  play('turn');
  toast(`${after.players[R.nudgeBy]?.name || 'Someone'} sent a nudge: everyone is waiting for your question.`);
  getAttention('● Everyone is waiting for your question', { buzz: true });
}

/** Reads new chat messages from other people out to screen readers. */
function readOutChat(before, after) {
  if (!before || !after || before.room !== after.room) return;
  for (const m of newMessages(before.chat, after.chat)) if (m.from !== after.me) announceMessage(`${after.players[m.from]?.name || 'Someone'}: ${m.text}`);
}

// ---------------------------------------------------------------- clocks

let lastSecond = null;

setInterval(() => {
  // waits counted down on the page, such as "You can take their turn in 14 s" (the screen is redrawn when one is over)
  for (const el of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('#game [data-wait]'))) {
    el.textContent = String(Math.max(1, Math.ceil((+el.dataset.wait - Date.now()) / 1000)));
  }
  // clocks: the round's, a vote's, a caught outsider's last guess
  let soonest = null;
  for (const el of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('#game [data-until]'))) {
    const secs = Math.max(0, Math.ceil((+el.dataset.until - Date.now()) / 1000));
    el.textContent = clockText(secs);
    const box = /** @type {HTMLElement | null} */ (el.closest('[data-urgent]'));
    if (box) box.classList.toggle('urgent', secs <= +box.dataset.urgent);
    soonest = soonest === null ? secs : Math.min(soonest, secs);
  }
  if (soonest !== lastSecond) {
    lastSecond = soonest;
    if (soonest > 0 && soonest <= 5 && needed(state.view)) play('tick');
  }
}, 250);

/** Whether the clock running out matters to this player now: in the round, or with a vote still to cast. */
function needed(V) {
  if (!V || !inRound(V)) return false;
  const R = V.round;
  if (V.phase === 'play') return true;
  if (V.phase === 'accuse') return R.vote.target !== V.me && R.vote.by !== V.me && R.vote.mine == null;
  if (V.phase === 'final') return !R.myPick;
  return V.phase === 'last' && (R.caught || []).includes(V.me);
}

// ---------------------------------------------------------------- events

const SIMPLE_ACTIONS = ['start', 'again', 'take', 'nudge', 'pass', 'next', 'reset', 'clearStats'];

document.addEventListener('click', (e) => {
  const b = /** @type {HTMLButtonElement | null} */ (/** @type {Element} */ (e.target).closest('[data-act]'));
  if (!b || b.disabled) return;
  const a = b.dataset.act;
  const V = state.view;
  if (SIMPLE_ACTIONS.includes(a)) net.send({ type: a });
  else if (a === 'play' || a === 'watch') net.send({ type: 'seat', play: a === 'play' });
  else if (a === 'ask') net.send({ type: 'ask', id: b.dataset.id });
  else if (a === 'accuse') confirmThen('accuse:' + b.dataset.id, () => net.send({ type: 'accuse', id: b.dataset.id }));
  else if (a === 'vote') net.send({ type: 'vote', yes: b.dataset.ok === '1' });
  else if (a === 'suspect') net.send({ type: 'suspect', id: b.dataset.id });
  else if (a === 'guess' && V?.round) {
    const place = V.round.list[+b.dataset.i];
    if (place) confirmThen('guess:' + b.dataset.i, () => net.send({ type: 'guess', place }));
  } else if (a === 'note' && V?.round) {
    // a mark on the list, for this player only: it stays in this tab, and nothing is sent (notes.js)
    const place = V.round.list[+b.dataset.i];
    if (place) {
      nextMark(state.local, V, place);
      render();
    }
  } else if (a === 'suspicion' && V?.round) {
    // a mark on someone in the round, the same: this tab's alone (notes.js)
    nextPersonMark(state.local, V, b.dataset.id);
    render();
  } else if (a === 'share') {
    // once the round is over, and only if the player asks: their notes, for everyone to see
    const notes = sharedNotes(state.local, V);
    if (notes) net.send({ type: 'share', ...notes });
  } else if (a === 'clock') net.send({ type: 'clock', pause: b.dataset.op === 'pause' });
  else if (a === 'calloff') confirmThen('calloff', () => net.send({ type: 'calloff' }));
  else if (a === 'endgame') confirmThen('endgame', () => net.send({ type: 'reset' }));
  else if (a === 'hide') {
    state.local.hide = !state.local.hide;
    render();
  }
});

// Folding sections stay open or shut across redraws: the questions so far, the list of places (from round
// to round too), the rules during a game, each pack's places in the waiting room, and on a round's result,
// the places each player showed they'd ruled out (under the round's number, so the next starts shut). The
// toggle event doesn't bubble, so it's caught on its way down.
document.addEventListener('toggle', (e) => {
  const el = /** @type {HTMLDetailsElement} */ (e.target);
  if (el.id === 'qlog') state.local.logOpen = el.open;
  else if (el.id === 'placelist') state.local.placesOpen = el.open;
  else if (el.id === 'gamehelp') state.local.helpOpen = el.open;
  else if (el.id.startsWith('peek-')) state.local.peek = { ...state.local.peek, [el.id.slice(5)]: el.open };
  else if (el.id.startsWith('ruled-') && state.view?.round) state.local.ruled = { ...state.local.ruled, [`${state.view.round.deal}:${el.id.slice(6)}`]: el.open };
}, true);

document.addEventListener('submit', (e) => {
  const f = /** @type {HTMLFormElement} */ (e.target);
  if (f.id === 'enter') return; // setup.js joins the room
  e.preventDefault();
  if (f.id === 'chatform') {
    const input = $('#chatin');
    const text = input.value.trim();
    if (!text) return;
    net.send({ type: 'chat', text });
    state.local.chatin = '';
    input.value = '';
  }
});

document.addEventListener('change', (e) => {
  const el = /** @type {HTMLInputElement} */ (e.target);
  if (['rounds', 'minutes', 'withRoles', 'outsiders'].includes(el.id) || el.dataset.pack) state.local.settingsChanged = true;
  if (el.id === 'rounds') net.send({ type: 'settings', rounds: +el.value });
  else if (el.id === 'outsiders') net.send({ type: 'settings', outsiders: +el.value });
  else if (el.id === 'minutes') net.send({ type: 'settings', minutes: +el.value });
  else if (el.id === 'withRoles') net.send({ type: 'settings', withRoles: el.value === '1' });
  else if (el.dataset.pack) {
    const packs = [.../** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('[data-pack]'))].filter((x) => x.checked).map((x) => x.dataset.pack);
    if (!packs.length) {
      el.checked = true; // at least one pack stays on
      toast('Keep at least one pack of places.');
      return;
    }
    net.send({ type: 'settings', packs });
  }
});
