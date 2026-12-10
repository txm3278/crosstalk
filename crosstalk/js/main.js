// Entry point for Crosstalk: starts the page (common/setup.js does what every
// game does), then handles Crosstalk's own buttons and forms, and runs the
// countdown and sound cues.
import * as net from '../../common/net.js';
import * as rules from './rules.js';
import { state, render, clockText, clueWarning, cleanView, recapText, chatTab, pageTitle, resultRecord, resultAgain, notedBefore, pickAction, guessKey, forgetOldClues,
  cluesWritten, replayTo, cardContent, backNote, nextChanges } from './ui.js';
import { clean, clueProblem, TIMEOUT_CLUE, TEAMS } from './rules.js';
import { makeCardFile, shareFile } from './card.js';
import { toast, copyText, armed, copyPicture } from '../../common/page.js';
import { startPage } from '../../common/setup.js';
import { announceMessage } from '../../common/dom.js';
import { getAttention, setTitle } from '../../common/attention.js';
import { newMessages } from '../../common/chat.js';
import { noteResult, sawItEnd, results } from '../../common/records.js';
import { play } from '../../common/sound.js';
import { load, save } from '../../common/storage.js';
import { KEYS, PREFS_KEY } from './keys.js';

/** @type {(s: string) => any} */
const $ = (s) => document.querySelector(s);

let noted = null; // the finished game this tab saw end and noted, as noted last
let looked = ''; // the finished game this tab looked for among this browser's past games, so that's done once
let sent = { for: null, n: -1 }; // the encryptor's last count of clues written, sent to the host, and the code it was for (sendProgress)
let card = { key: '', file: /** @type {Promise<File> | null} */ (null) }; // the picture of the result, and what it shows (prepareCard)

const { confirmThen } = startPage({
  // a new room starts with the settings this browser's host used last time
  game: { ...rules, newGame: (room, id) => rules.useSavedSettings(rules.newGame(room, id), load(localStorage, PREFS_KEY)) },
  idPrefix: 'crosstalk-v1-',
  keys: KEYS,
  state,
  render,
  cleanView,
  clean,
  title: 'Crosstalk',
  invitees: 'your friends',
  onView(before, v) {
    // Each device counts down on its own clock from "ms left" in the view.
    state.deadlineAt = v && v.deadlineIn != null ? Date.now() + v.deadlineIn : null;
    // Waits the host counts: an encryptor's to decode alone, a teammate's to take over from an encryptor
    // who dropped out, the host's to settle a tiebreak, and until someone out of sight is skipped as next to
    // write a team's clues (nextLater). Redraw as each is over, since the host sends nothing then.
    const mine = v?.myTeam ? v.teams[v.myTeam] : null;
    const waits = v ? [mine?.soloIn, mine?.takeoverIn, ...TEAMS.flatMap((t) => [v.teams[t]?.awayIn, ...nextChanges(v.teams[t]).map((x) => x.ms)])] : [];
    for (const w of waits) if (w > 0) setTimeout(() => state.view === v && render(), w + 50);
    soundsFor(before, v);
    readOutChat(before, v);
    nudged(before, v);
    welcomeBack(before, v);
    yourPick(before, v);
    rememberSettings(v);
    keepResult(before, v);
    keepProgress(v);
    prepareCard(v);
    setTitle(pageTitle(v));
    // the team unlocked its tiebreak guesses: everyone's form starts again from them, not from what each had typed
    const k = v?.myTeam;
    if (k && v.phase === 'tiebreak' && before?.teams[k]?.tb && !v.teams[k].tb) for (const i of [0, 1, 2, 3]) delete state.local['tb' + i];
  },
});

// ---------------------------------------------------------------- past games

/**
 * This browser's past games: the ones this tab saw end. While the result is up, the best-clue vote
 * can change the game's highlight for the night's summary, so the same game is noted again then.
 * After a reload on the result screen, this tab didn't see the game end; but if this browser noted
 * it before, that record is kept up to date the same way.
 */
function keepResult(before, v) {
  if (!sawItEnd(before, v) && v?.phase === 'over') {
    const key = resultRecord(v).key;
    if (noted?.key !== key && looked !== key) {
      looked = key;
      noted = notedBefore(results(), v) ?? noted;
    }
  }
  const r = sawItEnd(before, v) ? resultRecord(v) : resultAgain(noted, v);
  if (!r) return;
  noted = r;
  noteResult(r);
}

// ---------------------------------------------------------------- encryptor progress

/**
 * The encryptor's page tells the host how many of the three clues are written (cluesWritten in ui.js), so
 * the people waiting see how it's going: only the count, as it changes, never the clues. `sent` notes the
 * last count sent and the code it was for, so a new code starts again from nothing.
 * The host takes a count as the encryptor typing, which says they're back if they were away (rules.js); so
 * while they're away, typing sends it even if it hasn't changed, and with `auto` (the page putting it right
 * on its own, keepProgress) it says it wasn't them.
 */
function sendProgress(V, auto = false) {
  const k = V?.myTeam;
  if (!k || V.phase !== 'clue' || V.teams[k].enc !== V.me || V.teams[k].sent) return;
  forgetOldClues(V, state.local); // only clues typed for this code
  const n = cluesWritten(state.local, V.teams[k].words);
  const back = !auto && !!V.players[V.me]?.away;
  if (sent.for === state.local.cluesFor && sent.n === n && !back) return;
  sent = { for: state.local.cluesFor, n };
  net.send(auto ? { type: 'progress', n, auto: true } : { type: 'progress', n }, { quiet: true });
}

/**
 * When a view says something else than this page last sent (after a reload, which loses what was
 * typed, say), the page puts it right. A view that's only behind what was just sent is left alone.
 */
function keepProgress(v) {
  const k = v?.myTeam;
  if (!k || v.phase !== 'clue' || v.teams[k].enc !== v.me || v.teams[k].sent) return;
  forgetOldClues(v, state.local);
  if (sent.for === state.local.cluesFor) return;
  if (cluesWritten(state.local, v.teams[k].words) !== v.teams[k].written) sendProgress(v, true);
}

// ---------------------------------------------------------------- the picture of the result

/**
 * The picture of a finished game (card.js), made as soon as the result is up and made again when what it
 * shows changes (a vote, a team naming the other's words). A phone's share sheet only opens straight
 * after a tap, so the picture must be ready by then.
 */
const cardName = (V) => `crosstalk-${V.room}-game-${V.gameNo}.png`;
function prepareCard(v) {
  if (v?.phase !== 'over') return;
  const content = cardContent(v);
  const key = JSON.stringify(content);
  if (card.key === key) return;
  const file = makeCardFile(content, cardName(v));
  file.catch(() => null); // a failure shows when someone asks for it
  card = { key, file };
}

/** Shares the picture of the result, or saves it where the device can't share it. */
async function shareCard() {
  const V = state.view;
  if (V?.phase !== 'over') return;
  prepareCard(V);
  try {
    const how = await shareFile(await card.file, 'Crosstalk');
    if (how === 'saved') toast('Saved a picture of the result. Post it in your group chat.');
  } catch {
    card.key = ''; // to try again next time
    toast('Your browser couldn’t make the picture. Copy the game recap instead.');
  }
}

/** Puts the picture of the result on the clipboard, to paste into a chat such as Discord. */
async function copyCard() {
  const V = state.view;
  if (V?.phase !== 'over') return;
  prepareCard(V);
  try {
    await copyPicture(card.file);
    toast('Copied the picture. Paste it into your group chat.');
  } catch {
    card.key = ''; // to try again next time
    toast('Your browser couldn’t copy the picture. Share it or save it instead.');
  }
}

/** After the host changes a setting, this browser keeps the settings for their next room. */
function rememberSettings(v) {
  if (!state.local.settingsChanged || !v || v.host !== v.me || v.phase !== 'lobby' || !v.settings.custom) return;
  state.local.settingsChanged = false;
  const S = v.settings;
  save(localStorage, PREFS_KEY, { packs: S.packs, custom: S.custom, timer: S.timer, clockFrom: S.clockFrom, pause: S.pause, stakes: S.stakes, rounds: v.maxRounds });
}

// ---------------------------------------------------------------- sound cues

/** Plays a cue for whatever changed between two views. */
function soundsFor(before, after) {
  if (!before || !after || before.room !== after.room) return;
  const k = after.myTeam;
  if (before.phase !== after.phase || before.round !== after.round) {
    if (after.phase === 'clue' && k && after.teams[k].enc === after.me) {
      play('turn');
      getAttention('● Your turn to write clues');
    }
    else if (after.phase === 'guess') {
      play('clues');
      // players often look away while the encryptors write: tell them it's time to guess
      if (k) getAttention('● Clues are in: time to guess', { buzz: true });
    }
    else if (after.phase === 'reveal') {
      const mine = k && after.result[k];
      play(!mine || (mine.decOk && !mine.icpOk) ? 'good' : 'bad');
    } else if (after.phase === 'over') play(after.winner && k && after.winner !== k ? 'lose' : 'win');
    return;
  }
  if (freshChat(before, after).length) play('chat');
  else if (after.phase === 'lobby' && Object.keys(after.players).length > Object.keys(before.players).length) play('join');
}

/** New chat messages from other people, on both channels: [{ m, team }]. */
function freshChat(before, after) {
  const k = after.myTeam;
  const team = k && before.myTeam === k ? newMessages(before.teams[k].chat, after.teams[k].chat) : [];
  return [...newMessages(before.chat, after.chat).map((m) => ({ m, team: false })), ...team.map((m) => ({ m, team: true }))]
    .filter(({ m }) => m.from !== after.me);
}

/** Tells an encryptor that someone nudged them: a sound, a message, and a flashing tab title if they're elsewhere. */
function nudged(before, after) {
  const k = after?.myTeam;
  if (!before || !k || before.room !== after.room || after.phase !== 'clue' || before.round !== after.round) return;
  const T = after.teams[k];
  if (T.enc !== after.me || T.sent || T.nudges <= (before.teams[k].nudges || 0)) return;
  play('turn');
  toast(`${after.players[T.nudgeBy]?.name || 'Someone'} sent a nudge: everyone is waiting for your clues.`);
  getAttention('● Everyone is waiting for your clues', { buzz: true });
}

/** Tells a player the host marked as back, because they picked a number, chatted or wrote a clue while away (backNote in ui.js). */
function welcomeBack(before, after) {
  const note = backNote(before, after);
  if (note) toast(note);
}

/** Tells a captain when it's their turn to pick a player, with a sound, and the tab's title if they're elsewhere. */
function yourPick(before, after) {
  const P = after?.picking;
  const onTurn = (V) => !!V?.picking && (V.picking.turn === 'A' ? V.picking.capA : V.picking.capB) === V.me;
  if (!P || !before || before.room !== after.room || !onTurn(after) || onTurn(before)) return;
  play('turn');
  getAttention('● Your pick');
}

/** Reads new chat messages from other people out to screen readers. */
function readOutChat(before, after) {
  if (!before || !after || before.room !== after.room) return;
  for (const { m, team } of freshChat(before, after)) {
    announceMessage(`${after.players[m.from]?.name || 'Someone'}${team ? ' to your team' : ''}: ${m.text}`);
  }
}

// ---------------------------------------------------------------- round timer

let lastSecond = null;

/** Whether this player's team is the one on the clock: still to send its clues, or to lock in its guesses. */
function onTheClock(V) {
  const T = V.myTeam ? V.teams[V.myTeam] : null;
  if (!T) return false;
  return V.phase === 'clue' ? !T.sent : V.phase === 'guess' ? !T.locked : false;
}

setInterval(() => {
  // waits counted down on the page, such as "You can take over in 14 s" (the screen is redrawn when one is over)
  for (const el of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('#game [data-wait]'))) {
    el.textContent = String(Math.max(1, Math.ceil((+el.dataset.wait - Date.now()) / 1000)));
  }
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
    if (secs > 0 && secs <= 5 && onTheClock(V)) play('tick'); // only for a team the clock is running on
  }
  if (left === 0) sendTypedCluesIfOutOfTime(V);
}, 250);

/**
 * When the clock runs out on an encryptor, send whatever they've typed. Blanks, and clues the host would refuse, become
 * dashes. Sent by the page, not the player (auto), so it doesn't say an encryptor who stepped away is back (rules.js).
 */
function sendTypedCluesIfOutOfTime(V) {
  const k = V.myTeam;
  if (V.phase !== 'clue' || !k || V.teams[k].enc !== V.me || V.teams[k].sent) return;
  forgetOldClues(V, state.local); // only clues typed for this code (a redraw can be held up a moment)
  if (state.local.autoSent === V.round) return;
  state.local.autoSent = V.round;
  const words = V.teams[k].words;
  const clues = [0, 1, 2].map((i) => {
    const c = clean(state.local['clue' + i], 40);
    return c && !clueProblem(c, words)?.blocked ? c : TIMEOUT_CLUE;
  });
  net.send({ type: 'clues', clues, auto: true });
}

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
const SIMPLE_ACTIONS = ['start', 'shuffle', 'pass', 'takeover', 'lock', 'unlock', 'tbunlock', 'reset', 'clearStats'];
const CLOCK_OPS = { pause: { pause: true }, resume: { pause: false }, add: { add: true } };

document.addEventListener('click', (e) => {
  const b = /** @type {HTMLButtonElement | null} */ (/** @type {Element} */ (e.target).closest('[data-act],[data-pick]'));
  if (!b || b.disabled) return;
  if (b.dataset.pick) {
    // a number for a clue: your team's pick, or someone watching guessing a team's code for fun
    const send = state.view && pickAction(state.view, b.dataset.pick, +b.dataset.i, +b.dataset.v, true);
    if (send) net.send(send);
    return;
  }
  const a = b.dataset.act;
  if (SIMPLE_ACTIONS.includes(a)) net.send({ type: a });
  else if (a === 'team') net.send({ type: 'team', team: b.dataset.team });
  else if (a === 'watch') net.send({ type: 'team', team: null });
  else if (a === 'letin') net.send({ type: 'letin', id: b.dataset.id, ok: b.dataset.ok === '1' });
  else if (a === 'next') {
    // after a round's results: say your team is ready (or not yet), or as the host, move everyone on
    net.send(b.dataset.force ? { type: 'next', force: true } : { type: 'next', ready: b.dataset.ready !== '0' });
  } else if (a === 'again') net.send({ type: 'again', shuffle: !!b.dataset.shuffle });
  else if (a === 'clock' && CLOCK_OPS[b.dataset.op]) net.send({ type: 'clock', ...CLOCK_OPS[b.dataset.op] });
  else if (a === 'nudge') net.send({ type: 'nudge', team: b.dataset.team });
  else if (a === 'encryptor') confirmThen('encryptor:' + b.dataset.id, () => net.send({ type: 'encryptor', id: b.dataset.id }));
  else if (a === 'endgame') confirmThen('endgame', () => net.send({ type: 'reset' }));
  else if (a === 'seer') confirmThen('seer:' + b.dataset.id, () => net.send({ type: 'seer', id: b.dataset.id }));
  else if (a === 'tbsettle') confirmThen('tbsettle', () => net.send({ type: 'tbsettle' }));
  else if (a === 'recap' && state.view) copyText(recapText(state.view), 'Game recap copied. Paste it into your group chat.', 'Your browser didn’t allow copying. Open “The whole game as text” and copy it from there.');
  else if (a === 'copylist' && state.view?.settings.custom) {
    const list = state.view.settings.custom;
    copyText(list.join(', '), `Copied your ${list.length} word${list.length === 1 ? '' : 's'}.`, 'Your browser didn’t allow copying. Select the words in the box instead.');
  } else if (a === 'tab') {
    state.local.tab = b.dataset.tab;
    render();
    $('#chatin')?.focus();
  } else if (a === 'tochat') {
    // the phone lock bar's chat button: team chat, scrolled into view, its messages read
    state.local.tab = 'team';
    markTeamRead();
    render();
    $('#chatin')?.focus();
    $('#chatlog')?.scrollIntoView({ block: 'nearest' });
  } else if (a === 'vote' && state.view) {
    // the best-clue vote: tapping your own vote again takes it back
    const clue = b.dataset.clue;
    net.send({ type: 'vote', clue: state.view.myVote === clue ? null : clue });
  } else if (a === 'away') net.send({ type: 'away', away: b.dataset.to === '1' });
  else if (a === 'captains') {
    // the host names the two captains chosen in the waiting room, or stops their picking
    if (b.dataset.op === 'stop') net.send({ type: 'captains', stop: true });
    else net.send({ type: 'captains', a: state.local.capA, b: state.local.capB });
  } else if (a === 'choose') net.send({ type: 'choose', id: b.dataset.id });
  else if (a === 'nameskip') confirmThen('nameskip', () => net.send({ type: 'name', skip: true }));
  else if (a === 'showwords') confirmThen('showwords:' + b.dataset.team, () => net.send({ type: 'showwords', team: b.dataset.team }));
  else if (a === 'replay' && state.view) {
    replayTo(state.view, state.local, { op: b.dataset.op, i: +b.dataset.i || 0 });
    render();
  } else if (a === 'card') shareCard();
  else if (a === 'cardcopy') copyCard();
});

// Folding sections stay open or shut across redraws: the game as text (for this game), and the rules during a game.
// The toggle event doesn't bubble, so it's caught on its way down.
document.addEventListener('toggle', (e) => {
  const el = /** @type {HTMLDetailsElement} */ (e.target);
  if (el.id === 'recap') state.local.recapOpen = el.open ? state.view?.gameNo : null;
  else if (el.id === 'replay') state.local.replayOpen = el.open ? state.view?.gameNo : null;
  else if (el.id === 'gamehelp') state.local.helpOpen = el.open;
}, true);

/** The team messages so far count as read, for the phone lock bar's badge (teamUnread in ui.js). */
function markTeamRead() {
  const V = state.view;
  const list = V?.myTeam ? V.teams[V.myTeam].chat : [];
  state.local.teamRead = list.length ? list[list.length - 1].n || 0 : 0;
}

document.addEventListener('submit', (e) => {
  const f = /** @type {HTMLFormElement} */ (e.target);
  if (f.id === 'enter') return; // setup.js joins the room
  e.preventDefault();
  if (f.id === 'clueform') {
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
    const toTeam = chatTab(state.view, state.local) === 'team';
    net.send({ type: 'chat', ch: toTeam ? 'team' : 'all', text });
    if (toTeam) markTeamRead();
    state.local.chatin = '';
    input.value = '';
  } else if (f.id === 'tbform') {
    net.send({ type: 'tb', words: [0, 1, 2, 3].map((i) => $('#tb' + i).value) });
  } else if (f.id === 'nameform') {
    // After the game, the team's one go at naming the other team's words. It can't be taken back, and Enter in
    // a box sends the form, so the first press asks "Sure?" and the second sends what the boxes hold then.
    if (!armed(state.local.arm, 'namelock')) toast('One go for your whole team. Press Enter or Lock in again to send your guesses.');
    confirmThen('namelock', () => net.send({ type: 'name', words: [0, 1, 2, 3].map((i) => $('#nm' + i).value) }));
  }
});

// Enter in the first two clue fields moves on to the next one; in the last, it sends the clues.
document.addEventListener('keydown', (e) => {
  const el = /** @type {HTMLElement} */ (e.target);
  const m = e.key === 'Enter' && !e.isComposing ? /^clue([01])$/.exec(el.id || '') : null;
  if (!m) return;
  e.preventDefault();
  $('#clue' + (+m[1] + 1))?.focus();
});

// Guessing on a keyboard: with a clue row focused (click its clue, or Tab to one of its numbers), 1 to 4
// sets that clue's number and moves on to the next clue, so a code goes in as it's typed, and Enter on
// a clue locks in once every clue has a number (guessKey in ui.js). Keys typed into chat or the notes
// are left alone, and so is Enter on one of the number buttons, which presses it as usual.
document.addEventListener('keydown', (e) => {
  const V = state.view;
  if (!V || e.defaultPrevented || e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = /** @type {HTMLElement} */ (e.target);
  if (t?.closest?.('input, textarea, select, [contenteditable]')) return;
  const row = /** @type {HTMLElement | null} */ (t?.closest?.('#game [data-row]'));
  if (!row || (e.key === 'Enter' && t !== row)) return;
  const r = guessKey(V, e.key, row.dataset.row, +row.dataset.i);
  if (!r) return;
  e.preventDefault();
  if (r.say) return toast(r.say);
  // Find the next clue before sending: in the host's own tab, sending redraws the screen straight away.
  const rows = [...document.querySelectorAll('#game [data-row]')];
  const next = r.next ? rows[rows.indexOf(row) + 1]?.id : null;
  if (r.send) net.send(r.send);
  if (next) document.getElementById(next)?.focus();
});

document.addEventListener('input', (e) => {
  const el = /** @type {HTMLInputElement} */ (e.target);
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
    sendProgress(V); // setup.js has kept what's typed in state.local already
  }
});

document.addEventListener('change', (e) => {
  const el = /** @type {HTMLInputElement} */ (e.target);
  if (el.dataset.note) return sendNote(el, true);
  if (el.id === 'capA' || el.id === 'capB') {
    // the host's choice of captains stays in this tab until "Captains pick teams" sends it
    state.local[el.id] = el.value;
    return render();
  }
  if (['rounds', 'timer', 'clockFrom', 'pause', 'stakes', 'customWords'].includes(el.id) || el.dataset.pack) state.local.settingsChanged = true;
  if (el.id === 'rounds') net.send({ type: 'rounds', n: +el.value });
  else if (el.id === 'stakes') net.send({ type: 'settings', stakes: +el.value });
  else if (el.id === 'timer') net.send({ type: 'settings', timer: +el.value });
  else if (el.id === 'clockFrom') net.send({ type: 'settings', clockFrom: el.value });
  else if (el.id === 'pause') net.send({ type: 'settings', pause: el.value === '1' });
  else if (el.id === 'customWords') net.send({ type: 'settings', custom: el.value });
  else if (el.dataset.pack) {
    const packs = [.../** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('[data-pack]'))].filter((x) => x.checked).map((x) => x.dataset.pack);
    net.send({ type: 'settings', packs });
  }
});
