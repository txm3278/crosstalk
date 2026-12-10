// Rendering. render() rebuilds the game screen from state.view (what this
// player may see, made by viewFor in rules.js) and keeps typing, focus and the
// chat scroll position intact across rebuilds.
//
// Anything that came from another player (names, clues, chat, words) is
// passed through esc() before it goes into HTML.
import { TEAMS, OPP, TEAM_NAMES as TN, WIN_TOKENS, STAKES_CHOICES, NUMBER_WORDS, INTERCEPT_FROM, ROUND_CHOICES, TIMER_CHOICES, CLOCK_FROM, ADD_TIME, NOTE_MAX, TIMEOUT_CLUE,
  clueProblem, findClue } from './rules.js';
import { PACKS } from './words.js';
import { soundOn } from '../../common/sound.js';
import { rememberFocus, restoreFocus, announce, holdWhileBusy, coerceView, esc, fresh } from '../../common/dom.js';
import { armed, inviteBox, signal, confetti, canCopyPicture } from '../../common/page.js';
import { reactionsBar } from '../../common/chat.js';
import { markHtml, myMarkButton } from '../../common/profile.js';
import { lookHtml } from '../../common/looking.js';
import { moveRoomBox } from '../../common/games.js';
/** @import { View, Local, PageState } from './types.d.ts' */

/** @type {PageState} */
export const state = {
  view: null, // the latest view; null shows the landing page
  status: '', // connection banner text, '' when all is well
  deadlineAt: null, // when the round timer runs out, on this device's clock
  viewAt: 0, // when the latest view arrived, on this device's clock (for waits counted from it)
  local: {}, // this tab only: unsent inputs (by element id), chat tab, unread marks, animation memory
};

const $ = (s) => document.querySelector(s);

// What the fields of a view may hold, so a doctored view can't put markup on the page (see coerceView).
export const VIEW_SHAPE = {
  numbers: ['round', 'maxRounds', 'deadlineIn', 'intercepts', 'fumbles', 'code', 'decode', 'intercept', 'r', 'n', 'ts',
    'timer', 'customCount', 'poolSize', 'games', 'draws', 'won', 'played', 'clued', 'decoded', 'intercepted', 'A', 'B', 'soloIn', 'nudges', 'pausedLeft',
    'stakes', 'unused', 'right', 'tried', 'gameNo', 'takeoverIn', 'awayIn', 'written', 'ms'],
  oneOf: { myTeam: TEAMS, team: TEAMS, myAsk: TEAMS, winner: TEAMS, turn: TEAMS, phase: ['lobby', 'clue', 'guess', 'reveal', 'tiebreak', 'over'], after: ['next', 'tiebreak', 'over'], clockFrom: CLOCK_FROM,
    why: ['pick', 'lock', 'tb', 'name', 'chat', 'clue', 'look'] },
  text: ['room', 'host', 'me', 'id', 'name', 'spectators', 'seers', 'members', 'enc', 'next', 'words', 'clues', 'notes', 'guess', 'packs', 'custom', 'reason', 'from', 'text',
    'readyBy', 'nudgeBy', 'by', 'dec', 'icp', 'tbLast', 'mark', 'clue', 'myVote', 'capA', 'capB', 'pool'],
  flags: ['online', 'sent', 'locked', 'decOk', 'icpOk', 'late', 'tbIn', 'm', 'typo', 'ready', 'pause', 'okA', 'okB', 'held', 'away', 'skip', 'missed', 'elsewhere'],
  maps: ['players', 'teams', 'result', 'tbResult'],
  groups: ['settings', 'stats', 'wins', 'chat', 'history', 'draft', 'pickBy', 'myLock', 'tb', 'asks', 'myPred', 'predRound', 'predTally', 'votes', 'gone',
    'named', 'picking', 'myBack', 'nextLater'],
};
/** Cleans a view from the host before anything is drawn from it. */
export const cleanView = (view) => coerceView(view, VIEW_SHAPE);

// Inputs whose unsent text is cleared when a new round starts, and when a new game does.
const ROUND_INPUTS = ['clue0', 'clue1', 'clue2', 'tb0', 'tb1', 'tb2', 'tb3'];
const GAME_INPUTS = ['nm0', 'nm1', 'nm2', 'nm3'];

// ---------------------------------------------------------------- small pieces

/** A player's name; for someone the host removed from a team during the game, the name they had then. */
const nameOf = (/** @type {View} */ V, id) => V.players[id]?.name || (V.gone || []).find((x) => x.id === id)?.name || 'Someone';
/** A player's name as HTML, after the symbol they picked (if any). */
const nameHtml = (/** @type {View} */ V, id) => `${markHtml(V.players[id]?.mark)}${esc(nameOf(V, id))}`;
/** Intercepts that win, and fumbles that lose, this game. */
const stakesOf = (/** @type {View} */ V) => (STAKES_CHOICES.includes(V.settings.stakes) ? V.settings.stakes : WIN_TOKENS);
/** "Two intercepts wins. Two fumbles loses." for this game's stakes. */
const stakesRule = (/** @type {View} */ V) => {
  const n = NUMBER_WORDS[stakesOf(V)];
  const N = n[0].toUpperCase() + n.slice(1);
  return `${N} intercepts wins. ${N} fumbles loses.`;
};
const isHost = (/** @type {View} */ V) => V.host === V.me;
const codeText = (code) => esc(code.map((d) => d || '?').join('·'));
const timerLabel = (s) => (s ? `${s} seconds` : 'Off');
const roundLabel = (/** @type {View} */ V) => `Round ${esc(V.round)}${V.maxRounds ? ` of ${esc(V.maxRounds)}` : ''}`;
/** "you" or a player's name, as plain text. */
const youOr = (/** @type {View} */ V, id) => (id === V.me ? 'you' : nameOf(V, id));
/** Whether the host has let you, watching, see both teams' secrets this game. */
const seesAll = (/** @type {View} */ V) => !V.myTeam && V.seers.includes(V.me);
/** Who set each picked number, as names for pickerRows, or null. */
const setters = (/** @type {View} */ V, ids) => (ids ? ids.map((id) => (id ? youOr(V, id) : '')) : null);

/**
 * The whole game as plain text, to paste into a group chat: the result, then
 * each team's words with every clue given for them. A team's words this player
 * can't see yet (the other team is still to name them) are left out: just the
 * clues, by number.
 */
export function recapText(/** @type {View} */ V) {
  const lines = [`Crosstalk, room ${V.room}: ${V.winner ? `${TN[V.winner]} wins!` : 'it’s a draw.'} ${V.reason}`.trim()];
  for (const t of TEAMS) {
    const T = V.teams[t];
    const who = T.members.map((id) => nameOf(V, id)).join(', ');
    const columns = cluesByNumber(T.history);
    lines.push('', `${TN[t]}’s ${T.words ? 'words' : 'clues by number, words still hidden'}${who ? ` (${who})` : ''}:`);
    columns.forEach((col, i) => lines.push(`${i + 1}. ${T.words ? `${T.words[i]}: ` : ''}${col.map((x) => `${x.clue} (round ${x.r})`).join(', ') || 'no clues'}`));
  }
  return lines.join('\n');
}

/** A short fingerprint of some text (FNV-1a), to tell one game from another in this browser's records. */
const fingerprint = (s) => {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return (h >>> 0).toString(36);
};

/** A team's past clues grouped by number: [[{ r, clue }], …] for words 1 to 4. */
function cluesByNumber(history) {
  const columns = [[], [], [], []];
  for (const h of history) h.code.forEach((d, i) => columns[d - 1].push({ r: h.r, clue: h.clues[i] }));
  return columns;
}

/**
 * The note under an encryptor's clue, as plain text, or null: blocked clues
 * can't be sent; others only look like a word, and the encryptor decides.
 */
export function clueWarning(clue, words) {
  const problem = clueProblem(clue, words);
  if (!problem) return null;
  return problem.blocked
    ? { text: `Gives away your word “${problem.word}”.`, blocked: true }
    : { text: `Looks a lot like your word “${problem.word}”. Fine if it isn’t a giveaway.`, blocked: false };
}

/** Ms left of a wait the host sent in the latest view (counted on this device's clock). */
const waitLeft = (ms) => Math.max(0, ms - (Date.now() - state.viewAt));

/**
 * The seconds left of a wait the host sent in the latest view, as HTML that counts down on the page
 * (main.js; the screen is redrawn when the wait is over), or '' once it's over.
 */
const waitSecs = (ms) => {
  const left = ms == null ? 0 : waitLeft(ms);
  return left > 0 ? `<b data-wait="${esc(state.viewAt + ms)}">${Math.ceil(left / 1000)}</b>` : '';
};

/** A team's changes to come in who writes its clues next (nextLater in rules.js): [{ ms, id }], none if the view holds none. */
export const nextChanges = (/** @type {View['teams']['A'] | undefined} */ T) =>
  (Array.isArray(T?.nextLater) ? T.nextLater.filter((x) => x && typeof x === 'object') : []);

/**
 * Who writes team t's clues next round, as things stand (rules.js): the view's `next`, or who it is by now if a
 * page out of sight has since been out of sight long enough to be skipped (nextLater; main.js redraws then).
 */
function nextWriter(/** @type {View} */ V, t) {
  let id = V.teams[t].next;
  for (const x of nextChanges(V.teams[t])) if (waitLeft(x.ms) === 0) id = x.id;
  return id;
}

/** Seconds as m:ss. */
export const clockText = (secs) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

/** Token pips, one per intercept or fumble the game is played to; ones gained since `before` get a pop animation. */
const pips = (n, cls, before, of) =>
  `<span class="pips">${Array.from({ length: of }, (_, i) =>
    `<i class="${i < n ? cls : ''}${i < n && i >= before ? ' new' : ''}"></i>`).join('')}</span>`;

/** On phones the pips give way to an icon and a count (styles.css); a count that just went up pops too. */
const count = (n, cls, before, icon) => `<span class="cnt ${cls}${n > before ? ' new' : ''}" aria-hidden="true">${icon}${esc(n)}</span>`;

const teamStatus = (t, text, done) =>
  `<span class="st t${t}${done ? ' done' : ''}"><span class="sw"></span>${TN[t]}: ${text}</span>`;

/** Both teams' progress, yours first. `of(team)` returns [text, done]. */
function statusLine(/** @type {View} */ V, of) {
  const order = V.myTeam ? [V.myTeam, OPP[V.myTeam]] : TEAMS;
  return `<p class="status">${order.map((t) => teamStatus(t, ...of(V.teams[t]))).join('')}</p>`;
}

/** Both teams' progress while clues are written, with how many of its clues each encryptor has written so far. */
const clueStatus = (/** @type {View} */ V) =>
  statusLine(V, (X) => [X.sent ? 'clues sent' : X.written ? `writing clues, ${esc(X.written)} of 3` : 'writing clues', X.sent]);

/**
 * How far team t's encryptor has got with this round's clues, from the count their page sends (never the
 * clues themselves): "Ana has written 2 of 3 clues.", beside three marks that fill in. A mark just filled
 * pops in (fresh() in dom.js); not on a player's first look, nor when the job moves to someone else.
 */
function writtenLine(/** @type {View} */ V, t) {
  const T = V.teams[t];
  if (V.phase !== 'clue' || T.sent || !T.enc) return '';
  const n = Math.max(0, Math.min(3, Math.floor(T.written) || 0));
  const job = `${V.gameNo}:${V.round}:${T.enc}`;
  const f = fresh(state.local, 'written' + t, `${job}|${n}`, { ms: 700 });
  const [jobBefore, nBefore] = (f?.before || '').split('|');
  const was = jobBefore === job ? Math.min(n, +nBefore || 0) : n;
  const marks = [0, 1, 2].map((i) => `<i class="${i < n ? 'on' : ''}${i < n && i >= was ? ' new' : ''}"></i>`).join('');
  const who = esc(nameOf(V, T.enc));
  // in the writing team's colour, not the colour of the panel it's in (the other team's, for its players)
  return `<p class="wrote t${t}"><span class="meter" aria-hidden="true"${f ? f.style : ''}>${marks}</span>
    <span>${n ? `${who} has written ${n} of 3 clues.` : `${who} hasn’t written a clue yet.`}</span></p>`;
}

/**
 * How many of the encryptor's clue boxes hold a clue the host would take (`L` is state.local, where the
 * typing is kept): the count their page sends the host as they type (main.js), so others see the progress.
 */
export function cluesWritten(/** @type {Local} */ L, words) {
  return [0, 1, 2].filter((i) => {
    const c = String(L['clue' + i] ?? '').trim();
    return c && !clueProblem(c, words)?.blocked;
  }).length;
}

function ticket(code, words, small = false) {
  const digits = code.map((d) => `<div class="dig"><b>${esc(d)}</b>${words ? `<span>${esc(words[d - 1])}</span>` : ''}</div>`);
  return `<div class="ticket${small ? ' sm' : ''}">${digits.join('')}</div>`;
}

/**
 * Be right back, for anyone in the room: by your name in a list of players, or in the waiting room, beside
 * "Watch instead" for someone watching or waiting to be picked. Its id brings focus back to it as it turns
 * into "I'm back", and the reminder's own "I'm back" (awayBar) hands focus here as that goes (focusAfter).
 */
function awayButton(/** @type {View} */ V, cls) {
  const away = !!V.players[V.me]?.away;
  const why = V.myTeam ? 'you won’t be picked to write clues until you’re back' : 'everyone sees you’ll be right back';
  return `<button class="${cls}" id="brb" data-act="away" data-to="${away ? '0' : '1'}" title="${away ? 'Say you’re back' : `Mark yourself as away: ${why}`}">${away ? 'I’m back' : 'Be right back'}</button>`;
}

/**
 * One player in a list of players, with their badges and what the host (or they themselves) can do.
 * `cls`: a class for the row (a player a captain has just picked pops in).
 */
function playerItem(/** @type {View} */ V, id, cls = '') {
  const p = V.players[id];
  if (!p) return '';
  const t = V.teams[p.team];
  const encrypting = t && ['clue', 'guess', 'reveal'].includes(V.phase) && t.enc === id;
  // next round's encryptor, as things stand (rules.js); the one writing this round's too, if nobody else on the team is here
  const writesNext = !!t && nextWriter(V, p.team) === id;
  const canRemove = isHost(V) && id !== V.me && (V.phase === 'lobby' || !p.online || !p.team);
  const canHost = isHost(V) && id !== V.me && p.online;
  // the host picks a team's encryptor while its clues are still to come (not someone who's away)
  const canEnc = isHost(V) && V.phase === 'clue' && !!t && !t.sent && t.enc !== id && p.online && !p.away;
  const captain = !!V.picking && (V.picking.capA === id || V.picking.capB === id);
  const sees = V.seers.includes(id);
  // and can let someone watching see both teams' secrets for the rest of the game
  const canSee = isHost(V) && !p.team && !sees && ['clue', 'guess', 'reveal', 'tiebreak'].includes(V.phase);
  const sure = (what) => armed(state.local.arm, what + ':' + id);
  const brb = id === V.me ? awayButton(V, 'x') : '';
  const actions = [
    brb,
    canSee ? `<button class="x" data-act="seer" data-id="${esc(id)}" title="Let ${esc(p.name)} see both teams’ words, codes and picks until this game ends. They can’t join a team until then">${sure('seer') ? 'Sure? Show everything' : 'Show everything'}</button>` : '',
    canEnc ? `<button class="x" data-act="encryptor" data-id="${esc(id)}" title="Make ${esc(p.name)} ${TN[p.team]}’s encryptor this round, with a new code">${sure('encryptor') ? 'Sure? Make encryptor' : 'Make encryptor'}</button>` : '',
    canHost ? `<button class="x" data-act="handoff" data-id="${esc(id)}" title="Move the game to ${esc(p.name)}’s browser">${sure('handoff') ? 'Sure? Make host' : 'Make host'}</button>` : '',
    canRemove ? `<button class="x" data-act="kick" data-id="${esc(id)}" title="Remove ${esc(p.name)} from the room">${sure('kick') ? 'Sure? Remove' : 'Remove'}</button>` : '',
  ].join('');
  // in the waiting room, your own symbol is a button that lets you pick another (setup.js opens the picker)
  const mark = id === V.me && V.phase === 'lobby' ? myMarkButton(p.mark) : markHtml(p.mark);
  return `<li${cls ? ` class="${cls}"` : ''}>
    <i class="dot${p.online ? ' on' : ''}" title="${p.online ? 'Online' : 'Offline'}"></i>
    <span class="who"><span class="pn">${mark}${esc(p.name)}</span>
      ${id === V.me ? '<em>you</em>' : ''}${id === V.host ? '<em>host</em>' : ''}${captain ? '<em class="captain">captain</em>' : ''}
      ${encrypting ? '<em class="enc">encryptor</em>' : ''}${writesNext ? `<em class="next" title="Next to write ${TN[p.team]}’s clues: whoever has gone longest without, skipping anyone away">writes next</em>` : ''}${sees ? '<em class="seer" title="The host lets them see both teams’ words this game">sees all</em>' : ''}${p.online ? '' : '<em>offline</em>'}${lookHtml(p)}${p.away ? '<em class="away" title="Be right back: not picked to write clues until they’re back">away</em>' : ''}</span>
    ${actions ? `<span class="acts">${actions}</span>` : ''}
  </li>`;
}

/**
 * The round timer, while it runs. In the clue phase the clock is on whoever
 * hasn't sent clues; when guessing, on whoever hasn't locked in.
 * main.js updates the [data-countdown] text every quarter second.
 */
function clock(/** @type {View} */ V) {
  const host = isHost(V);
  const add = `<button class="btn sm" data-act="clock" data-op="add">+${ADD_TIME} s</button>`;
  const resume = '<button class="btn sm" data-act="clock" data-op="resume">Resume</button>';
  if (V.pausedLeft != null) {
    const secs = Math.ceil(V.pausedLeft / 1000);
    return `<p class="clock paused" role="timer">The host paused the clock with <b>${clockText(secs)}</b> left
      ${host ? `<span class="clockctl">${resume}${add}</span>` : ''}</p>`;
  }
  // paused in an earlier step, in one whose clock waits for a team to finish: it won't start until the host resumes
  if (V.held) {
    return `<p class="clock paused" role="timer">The host paused the clock. It won’t start until they resume.
      ${host ? `<span class="clockctl">${resume}</span>` : ''}</p>`;
  }
  if (V.deadlineIn == null || state.deadlineAt == null) return '';
  const waiting = TEAMS.filter((t) => (V.phase === 'clue' ? !V.teams[t].sent : !V.teams[t].locked));
  if (!waiting.length) return '';
  const secs = Math.max(0, Math.ceil((state.deadlineAt - Date.now()) / 1000));
  const mine = waiting.includes(V.myTeam);
  let text;
  if (!mine) text = `${waiting.map((t) => TN[t]).join(' and ')} must finish in`;
  else if (V.phase === 'clue') text = V.teams[V.myTeam].enc === V.me ? 'Send your clues in' : 'Your encryptor must send clues in';
  else text = V.teams[V.myTeam].enc === V.me ? 'Your team must lock in within' : 'Lock in within';
  const after = !mine ? '' : V.phase === 'clue'
    ? '<small>When time runs out, whatever is typed is sent.</small>'
    : '<small>When time runs out, your current picks are locked in.</small>';
  const controls = host ? `<span class="clockctl"><button class="btn sm" data-act="clock" data-op="pause">Pause</button>${add}</span>` : '';
  return `<p class="clock${secs <= 10 ? ' urgent' : ''}" data-countdown role="timer">${text} <b>${clockText(secs)}</b>${controls}${after}</p>`;
}

// ---------------------------------------------------------------- header

function header(/** @type {View} */ V, /** @type {Local} */ L) {
  const score = (t) => {
    const T = V.teams[t];
    const mine = V.myTeam === t;
    // Nothing to count before a game starts.
    if (V.phase === 'lobby') return `<div class="score t${t}${mine ? ' mine' : ''}"><span class="sw"></span><b>${TN[t]}${mine ? ' (you)' : ''}</b></div>`;
    // A pip just won or lost pops in, and keeps going across rebuilds until it's done. At a round's
    // results it waits for the result cards (styles.css), so the header doesn't give the result away.
    const f = fresh(L, 'tokens' + t, `${T.intercepts}:${T.fumbles}`, { ms: 1900 });
    const [wasI, wasF] = f?.before ? f.before.split(':').map(Number) : [T.intercepts, T.fumbles];
    const late = f && V.phase === 'reveal' ? ' late' : '';
    const of = stakesOf(V);
    return `<div class="score t${t}${mine ? ' mine' : ''}${late}"${f ? f.style : ''}><span class="sw"></span><b>${TN[t]}${mine ? '<span class="you"> (you)</span>' : ''}</b>
      <span class="tok" title="Intercepts: ${esc(T.intercepts)} of ${of}">${pips(T.intercepts, 'i', wasI, of)}<small>intercepts</small>${count(T.intercepts, 'i', wasI, '🎯')}<span class="sr">Intercepts: ${esc(T.intercepts)} of ${of}</span></span>
      <span class="tok" title="Fumbles: ${esc(T.fumbles)} of ${of}">${pips(T.fumbles, 'f', wasF, of)}<small>fumbles</small>${count(T.fumbles, 'f', wasF, '💥')}<span class="sr">Fumbles: ${esc(T.fumbles)} of ${of}</span></span></div>`;
  };
  const round = { lobby: 'Waiting room', over: 'Game over', tiebreak: 'Tiebreak' }[V.phase] || roundLabel(V);
  const leaveArmed = armed(L.arm, 'leave');
  // During a game, phones leave out the room code to keep the header short (styles.css); it's back between games.
  const playing = V.phase !== 'lobby' && V.phase !== 'over';
  return `<header class="bar${playing ? ' playing' : ''}"><span class="brand">Crosstalk</span>
    <div class="scores">${score('A')}${score('B')}</div>
    <div class="meta"><span class="round">${round}${V.myTeam ? '' : ' · watching'}</span>
      <button class="chip" id="roomchip" data-act="copy" title="Copy the invite">Room <b>${esc(V.room)}</b></button>
      <button class="btn ghost sm" data-act="leave">${leaveArmed ? 'Sure? Leave' : 'Leave'}</button></div>
    <span class="rm">${round}${V.myTeam ? '' : ' · watching'}</span></header>
    ${state.status ? `<div class="net" role="status">${esc(state.status)}</div>` : ''}`;
}

// ---------------------------------------------------------------- lobby

function settingsPanel(/** @type {View} */ V, /** @type {Local} */ L) {
  const S = V.settings;
  const stakes = stakesOf(V);
  if (!isHost(V)) {
    const packs = S.packs.map((id) => (PACKS[id] ? `${PACKS[id].name} (${PACKS[id].level})` : '')).filter(Boolean).join(', ') || 'none';
    const custom = S.customCount ? ` plus ${esc(S.customCount)} of the host’s own` : '';
    return `<div class="settings readonly"><h3 class="sethead">Game settings <small>chosen by the host</small></h3><p><b>Words:</b> ${esc(packs)}${custom} (${esc(S.poolSize)} in all${unusedNote(S)})</p>
      <p><b>Play to:</b> ${stakes} intercepts or fumbles${stakes === WIN_TOKENS ? '' : ', a longer game than usual'} · <b>Rounds:</b> ${V.maxRounds ? `up to ${esc(V.maxRounds)}` : 'no limit'}</p>
      <p><b>Timer:</b> ${timerLabel(S.timer)}${S.timer ? (S.clockFrom === 'start' ? ', for both teams from the start of each step' : ', once one team finishes a step') : ''}</p>
      <p><b>After each round:</b> ${S.pause ? 'the game moves on once both teams are ready' : 'anyone can move the game on'}</p></div>`;
  }
  const packs = Object.entries(PACKS).map(([id, p]) => {
    const on = S.packs.includes(id);
    return `<label class="pack${on ? ' on' : ''}"><input type="checkbox" data-pack="${id}"${on ? ' checked' : ''}>${esc(p.name)} <small>${p.words.length}</small>
      <em class="lvl ${esc(p.level)}" title="How hard its words are to clue without giving them away">${esc(p.level)}</em></label>`;
  });
  const typed = L.customWords ?? (S.custom || []).join(', ');
  // "Copy my list" is always there, if only greyed out, so nothing below it moves as the words are
  // saved: that happens as you click away from the box, perhaps on the Start button.
  return `<div class="settings">
    <h3 class="sethead">Game settings <small>only you can change these, and this browser remembers them for your next room</small></h3>
    <div><h3>Word packs</h3><div class="packs">${packs.join('')}</div></div>
    <div><h3><label for="customWords">Your own words</label> <small>optional</small></h3>
      <textarea id="customWords" data-keep rows="3" placeholder="Inside jokes, names, places… separated by commas or new lines">${esc(typed)}</textarea>
      <p class="hint">${S.customCount ? `${esc(S.customCount)} of your own words saved.` : 'Saved when you click away.'} Other players only see how many you added, unless you make one of them host. ${esc(S.poolSize)} words in play${unusedNote(S)}.</p>
      <div class="actions"><button class="btn ghost sm" type="button" data-act="copylist"${S.customCount ? '' : ' disabled title="Add some words of your own first"'}>Copy my list</button></div></div>
    <div class="setrow">
      <label class="sel">Play to <select id="stakes">${STAKES_CHOICES.map((n) => `<option value="${n}"${n === stakes ? ' selected' : ''}>${n} intercepts or fumbles${n === WIN_TOKENS ? '' : ' (longer)'}</option>`).join('')}</select></label>
      <label class="sel">Rounds <select id="rounds">${ROUND_CHOICES.map((n) => `<option value="${n}"${n === V.maxRounds ? ' selected' : ''}>${n || 'No limit'}</option>`).join('')}</select></label>
      <label class="sel">Timer <select id="timer">${TIMER_CHOICES.map((s) => `<option value="${s}"${s === S.timer ? ' selected' : ''}>${s ? s + ' s' : 'Off'}</option>`).join('')}</select></label>
      <label class="sel">Timer starts <select id="clockFrom">${[['first', 'When one team finishes'], ['start', 'At the start of each step']].map(([v, label]) => `<option value="${v}"${v === S.clockFrom ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
      <label class="sel">After each round <select id="pause">${[['1', 'Wait for both teams'], ['0', 'Anyone moves on']].map(([v, label]) => `<option value="${v}"${(v === '1') === S.pause ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
      <p class="hint">A team wins with ${stakes} intercepts and loses with ${stakes} fumbles. With no round limit, play goes on until a team wins. With a timer, once one team finishes writing or guessing, the other team has that long, or both teams have it from the start. You can pause the clock or add time during the game. After each round’s results, waiting for both teams means nobody skips past them before the other team has read them.</p></div>
  </div>`;
}

/**
 * No repeats tonight: how many of the pool's words haven't been dealt in this room yet, when some have.
 * A new game deals from those while there are eight; then the whole pool is back in play.
 */
const unusedNote = (/** @type {View['settings']} */ S) =>
  S.unused < S.poolSize ? `, ${esc(S.unused)} not dealt yet tonight${S.unused < 8 ? ': the next game starts the list over' : ''}` : '';

function lobby(/** @type {View} */ V, /** @type {Local} */ L) {
  const P = V.picking;
  const captains = P ? [P.capA, P.capB] : [];
  // while captains pick, whoever was just picked pops into their team's list (not on a first look)
  const f = P ? fresh(L, 'picked', TEAMS.map((t) => V.teams[t].members.join(',')).join('|'), { ms: 800 }) : null;
  const before = new Set((f?.before || '').split(/[|,]/));
  const column = (t) => {
    const m = V.teams[t].members;
    const join = V.myTeam === t ? `<p class="here">You’re on ${TN[t]}</p>`
      : P ? '' : `<button class="btn team" data-act="team" data-team="${t}">Join ${TN[t]}</button>`;
    return `<div class="tcol t${t}">
      <h3><span class="sw"></span>${TN[t]}<small>${m.length} player${m.length === 1 ? '' : 's'}</small></h3>
      <ul class="ppl"${f ? f.style : ''}>${m.map((id) => playerItem(V, id, f && !before.has(id) ? 'new' : '')).join('') || '<li class="mute">Nobody yet</li>'}</ul>
      ${join}
    </div>`;
  };
  // someone watching can change their symbol here too, as a player does in their team's list
  const watchers = V.spectators.map((id) => {
    const away = V.players[id]?.away ? ' <small>away</small>' : '';
    return id === V.me
      ? `<span class="pn">${myMarkButton(V.players[id]?.mark)}${esc(nameOf(V, id))} (you)${away}</span>`
      : `<span class="pn">${nameHtml(V, id)}${away}</span>`;
  }).join(', ');
  const watchRow = `<div class="watchers"><b>Watching:</b> ${watchers || '<span class="mute">nobody</span>'}
    ${V.myTeam && !captains.includes(V.me) ? '<button class="btn ghost sm" data-act="watch">Watch instead</button>' : ''}
    ${V.spectators.includes(V.me) ? awayButton(V, 'btn ghost sm') : ''}</div>`;
  const ready = !P && TEAMS.every((t) => V.teams[t].members.filter((id) => V.players[id]?.online).length >= 2);
  const hostControls = `<button class="btn" data-act="start" ${ready ? '' : 'disabled'}>Start game</button>
    <button class="btn ghost" data-act="shuffle">Shuffle teams</button>
    ${P ? '<span class="mute">The captains are still picking.</span>' : ready ? '' : '<span class="mute">Each team needs two players online.</span>'}`;
  return `<div class="lobby-top">
      <div style="flex:1 1 280px"><h2>Waiting room</h2>
        ${isHost(V)
    ? `<p class="mute">Friends open this page, enter their name and the room code, then pick a team. You need at least two players per team. Anyone else can watch.</p>
        <p class="mute">Keep this tab open: your browser is running the game for everyone. If you need to go, click Leave and the game moves to another player’s browser.</p>`
    : P ? '<p class="mute">You’re in. Two captains are picking the teams.</p>'
    : `<p class="mute">You’re in. ${V.myTeam ? `You’re on ${TN[V.myTeam]}.` : 'Pick a team,'} ${V.myTeam ? 'Now' : 'then'} wait for ${esc(nameOf(V, V.host))} to start. Each team needs at least two players; anyone else can watch.</p>`}</div>
      ${inviteBox(V.room, state.local.qr)}
    </div>
    <div class="tcols">${column('A')}${column('B')}</div>${pickingBox(V)}${watchRow}
    ${settingsPanel(V, L)}
    <div class="actions">${isHost(V) ? hostControls : `<p class="mute">${signal()}Waiting for ${esc(nameOf(V, V.host))} to start the game.</p>`}</div>
    ${isHost(V) && !P ? captainsForm(V, L) : ''}
    ${isHost(V) ? moveRoomBox('crosstalk/', L.arm) : ''}`;
}

/**
 * For the host in the waiting room, as well as Shuffle: name two captains, who then take turns picking
 * the players. What's chosen is kept in this tab (main.js) until the button sends it.
 */
function captainsForm(/** @type {View} */ V, /** @type {Local} */ L) {
  const online = Object.keys(V.players).filter((id) => V.players[id].online)
    .sort((a, b) => nameOf(V, a).localeCompare(nameOf(V, b)));
  const chosen = (k) => (online.includes(L[k]) ? L[k] : '');
  const select = (k, t) => `<label class="sel">${TN[t]}’s captain <select id="${k}"><option value="">Choose…</option>${online
    .map((id) => `<option value="${esc(id)}"${chosen(k) === id ? ' selected' : ''}>${esc(nameOf(V, id))}</option>`).join('')}</select></label>`;
  const both = chosen('capA') && chosen('capB') && chosen('capA') !== chosen('capB');
  return `<div class="capset"><h3>Or let two captains pick</h3>
    <p class="hint">They take turns picking players, ${TN.A}’s captain first. Anyone watching stays watching.</p>
    <div class="setrow">${select('capA', 'A')}${select('capB', 'B')}
    <button class="btn ghost" id="capgo" data-act="captains"${both ? '' : ' disabled'}>Captains pick teams</button></div></div>`;
}

/**
 * While captains pick: who's still to be picked, whose turn it is, and for the captain on their turn (or the
 * host, for a captain who's offline) a button for each player. People watching can ask to be picked.
 * The box takes focus after a pick by keyboard (focusAfter), so it doesn't fall on "Stop picking".
 */
function pickingBox(/** @type {View} */ V) {
  const P = V.picking;
  if (!P) return '';
  const cap = P.turn === 'A' ? P.capA : P.capB;
  const capOnline = !!V.players[cap]?.online;
  const mine = cap === V.me || (isHost(V) && !capOnline);
  const turn = cap === V.me ? `Your pick, for ${TN[P.turn]}: tap a name.`
    : mine ? `${esc(nameOf(V, cap))}, ${TN[P.turn]}’s captain, is offline, so you pick for them.`
    : `${esc(nameOf(V, cap))} picks next, for ${TN[P.turn]}.`;
  const pool = P.pool.filter((id) => V.players[id]);
  const names = pool.map((id) => {
    const q = V.players[id];
    const away = !q.online ? ' <small>offline</small>' : q.away ? ' <small>away</small>' : '';
    return mine
      ? `<button class="btn team sm t${P.turn}" data-act="choose" data-id="${esc(id)}">${nameHtml(V, id)}${away}</button>`
      : `<span class="chip pchip">${nameHtml(V, id)}${away}</span>`;
  }).join('');
  const inPool = pool.includes(V.me);
  const me = inPool ? `<p class="mute">You’re waiting to be picked.</p><button class="btn ghost sm" data-act="watch">Watch instead</button>${awayButton(V, 'btn ghost sm')}`
    : !V.myTeam ? '<button class="btn ghost sm" data-act="team" data-team="A">Ask to be picked</button>' : '';
  const stop = isHost(V) ? `<button class="btn ghost sm" data-act="captains" data-op="stop" title="Anyone not picked yet joins the smaller team">Stop picking</button>` : '';
  return `<div class="picking tx t${P.turn}" id="picking" tabindex="-1"><h3><span class="sw"></span>Captains are picking teams</h3>
    <p class="turn"><b>${turn}</b></p>
    <div class="pool">${names || '<span class="mute">Nobody left to pick.</span>'}</div>
    ${me || stop ? `<div class="actions">${me}${stop}</div>` : ''}</div>`;
}

// ---------------------------------------------------------------- phases (players)

/** A button to nudge the team's encryptor, who everyone is waiting on, and who nudged them last. */
function nudgeButton(/** @type {View} */ V, t) {
  const T = V.teams[t];
  const by = T.nudges ? ` <span class="mute">${T.nudgeBy === V.me ? 'You' : esc(nameOf(V, T.nudgeBy))} sent a nudge.</span>` : '';
  return `<div class="actions"><button class="btn ghost sm" data-act="nudge" data-team="${t}">Nudge ${esc(nameOf(V, T.enc))}</button>${by}</div>`;
}

function cluePhase(/** @type {View} */ V, /** @type {Local} */ L) {
  const k = V.myTeam, o = OPP[k], T = V.teams[k], O = V.teams[o];
  const iAmEncryptor = T.enc === V.me;
  const status = clueStatus(V);

  if (iAmEncryptor && !T.sent && T.code) {
    const before = cluesByNumber(T.history);
    const nudged = T.nudges ? `<p class="nudged" role="status">${esc(nameOf(V, T.nudgeBy))} sent a nudge: everyone is waiting for your clues.</p>` : '';
    const fields = T.code.map((d, i) => {
      const past = before[d - 1].map((x) => esc(x.clue)).join(', ');
      const warn = clueWarning(L['clue' + i], T.words);
      return `<label class="field"><span>Clue for <b>${esc(d)}</b> · ${esc(T.words[d - 1])}</span>
        <input id="clue${i}" type="text" maxlength="40" value="${esc(L['clue' + i] || '')}" data-keep${warn?.blocked ? ' aria-invalid="true"' : ''} aria-describedby="clue${i}-warn">
        ${past ? `<small class="past">Your earlier clues for ${d}: ${past}</small>` : ''}
        <small class="warn${warn && !warn.blocked ? ' soft' : ''}" id="clue${i}-warn" aria-live="polite">${esc(warn?.text)}</small></label>`;
    });
    // All four words, so a clue doesn't point at the one that isn't in the code.
    const all = T.words.map((w, i) => {
      const used = T.code.includes(i + 1);
      return `<span class="aw${used ? '' : ' unused'}"><b>${i + 1}</b>${esc(w)}${used ? '' : ' <small>not in the code</small>'}</span>`;
    });
    return `<h2>You’re the encryptor this round</h2>
      <p class="mute">Write one clue for each number, in this order. Your team sees only the clues, and so does ${TN[o]}. A clue can’t use one of your words or a form of it, even as one word of a phrase (“fog lamp” for fog), and you’ll get a warning if it contains part of one (“foghorn”).</p>
      ${nudged}${clock(V)}
      <p class="allwords t${k}"><span class="mute">Your words:</span> ${all.join('')}</p>
      <div class="encgrid t${k}">${ticket(T.code, T.words)}
        <form id="clueform" class="clues" autocomplete="off">${fields.join('')}
          <div class="actions" style="margin-top:4px"><button class="btn team" type="submit">${armed(L.arm, 'sendclues') ? 'Sure? Send anyway' : 'Send clues'}</button>
          <button class="btn ghost" type="button" data-act="pass">Pass to a teammate</button></div></form></div>${status}`;
  }

  if (T.sent) {
    const rows = T.clues.map((c, i) => `<div class="row"><span class="clue">${esc(c)}</span>${iAmEncryptor && T.code ? `<span class="mute">for ${esc(T.code[i])}</span>` : ''}</div>`);
    return `<h2>${iAmEncryptor ? 'Clues sent' : 'Your team’s clues are in'}</h2>
      <p class="mute">${O.sent ? 'Both teams are ready.' : `${signal()}Waiting for ${TN[o]}’s encryptor, ${esc(nameOf(V, O.enc))}.`}</p>
      ${writtenLine(V, o)}${O.sent ? '' : nudgeButton(V, o)}${clock(V)}<div class="tx t${k}">${rows.join('')}</div>${status}${intelBox(V)}`;
  }

  // An encryptor who dropped out: a teammate can take over once they've been gone a little while
  // (rules.js), so a blip doesn't count. Until then, how long is left, counting down. One who said
  // they'd be right back can be taken over at once, but not by someone who's away too: they come back first.
  const off = takeoverState(V, T);
  const takeover = !off.offer ? ''
    : `<div class="actions"><span class="bad">${esc(nameOf(V, T.enc))} ${off.gone}.</span>${off.wait
      ? `<span class="mute">You can take over as encryptor in ${off.wait} s, if they’re not back by then.</span>`
      : V.players[V.me]?.away ? '<span class="mute">Tap “I’m back” first, then you can take over as encryptor.</span>'
      : `<button class="btn team t${k}" data-act="takeover">Take over as encryptor</button>`}</div>`;
  return `<h2>${esc(nameOf(V, T.enc))} is writing your clues</h2>
    <p class="wait mute">${signal()}They’re looking at your team’s secret code. Work on your notes about ${TN[o]}’s words while you wait.</p>
    ${writtenLine(V, k)}${off.nudge ? nudgeButton(V, k) : ''}${clock(V)}${takeover}
    ${status}${intelBox(V)}`;
}

/**
 * For a teammate of an encryptor who hasn't sent the clues: whether they can take over writing them (rules.js), and
 * why. `offer`: there's a way to, now or after `wait` (seconds counting down, as HTML, or ''); `gone`: what's become of
 * the encryptor; `nudge`: whether a nudge still reaches them. One who dropped out can be taken over once they've been
 * gone a little while, so a blip doesn't count, and one who's away at once. One who's still connected, with their page
 * out of sight, once it has been for a couple of minutes, and with no countdown till then: a nudge (which flashes
 * their tab's title) may bring them back any moment. main.js redraws the screen as a wait is over.
 */
function takeoverState(/** @type {View} */ V, /** @type {View['teams']['A']} */ T) {
  const q = V.players[T.enc];
  const lookedAway = T.takeoverIn != null && !!q?.online && !q.away;
  return {
    offer: T.takeoverIn != null && !(lookedAway && waitLeft(T.takeoverIn) > 0),
    wait: lookedAway ? '' : waitSecs(T.takeoverIn),
    gone: !q?.online ? 'is offline' : q.away ? 'is away' : 'hasn’t looked at the game for a couple of minutes',
    nudge: T.takeoverIn == null || lookedAway,
  };
}

/**
 * The other team's clues so far, sorted by number, each with your team's
 * shared note on what that word might be. Notes save as you type. With `form`
 * ('tb' for the tiebreak, 'nm' for naming their words after a game), a box for
 * each of their words instead, filled in from the notes to start.
 */
function intel(/** @type {View} */ V, form = '') {
  const k = V.myTeam, o = OPP[k];
  const notes = V.teams[k].notes || ['', '', '', ''];
  const L = state.local;
  const columns = cluesByNumber(V.teams[o].history);
  const keys = [0, 1, 2, 3].map((i) => {
    const log = columns[i].map((x) => `<li><span>${esc(x.clue)}</span><small>R${esc(x.r)}</small></li>`).join('') || '<li class="none">No clues yet</li>';
    const start = form === 'tb' ? L['tb' + i] ?? V.teams[k].tbLast?.[i] ?? notes[i] : L[form + i] ?? notes[i];
    return `<div class="ikey"><label class="ihead" for="${form || 'note'}${i}"><b class="n">${i + 1}</b><span class="sr">${TN[o]}’s word ${i + 1}: your team’s guess</span></label>
      ${form
        ? `<input id="${form}${i}" type="text" maxlength="30" data-keep value="${esc(start)}" placeholder="Their word" autocomplete="off">`
        : `<input id="note${i}" type="text" maxlength="${NOTE_MAX}" data-note="${i}" data-live value="${esc(notes[i])}" placeholder="Their word?" autocomplete="off">`}
      <ul class="log">${log}</ul></div>`;
  });
  const none = columns.every((c) => !c.length);
  const help = form
    ? `Name each of ${TN[o]}’s words. Your notes are filled in to start.`
    : none
      ? `${TN[o]}’s clues land here, by number, after each round’s results. Write your guesses at their words: your team sees them live.`
      : `${TN[o]}’s clues so far, by number. Write your guesses at their words: your team sees them live.`;
  return `<div class="intel"><p class="note">${help}</p>
    <div class="ikeys">${keys.join('')}</div></div>`;
}

const intelBox = (/** @type {View} */ V) => `<div class="tx t${OPP[V.myTeam]}"><h3><span class="sw"></span>${TN[OPP[V.myTeam]]}’s words: your notes</h3>${intel(V)}</div>`;

/**
 * A row of 1–4 buttons per clue. `draft` marks the picked digits; null shows
 * none. `labels` puts a word under each number: your words, or your notes.
 * `by` names who set each clue's number (plain text, '' for nobody).
 * A row you can change takes focus (click its clue), so a number key sets its
 * number (main.js); its id brings focus back after a rebuild, and a row that
 * can't be changed any more has none, so focus moves on to the lock bar.
 */
function pickerRows(which, clues, draft, editable, labels = null, by = null) {
  return clues.map((c, i) => {
    const who = draft && draft[i] && by?.[i] ? esc(by[i]) : '';
    const buttons = [1, 2, 3, 4].map((v) => {
      const on = !!draft && draft[i] === v;
      const attrs = editable ? `data-pick="${which}" data-i="${i}" data-v="${v}"` : 'disabled';
      const label = labels && labels[v - 1] ? esc(labels[v - 1]) : '';
      const aria = `${v}${label ? ': ' + label : ''}${on && who ? `, set by ${who}` : ''}`;
      return `<button class="d${on ? ' on' : ''}" id="pk-${which}-${i}-${v}" ${attrs} aria-pressed="${on}" aria-label="${aria}"><b>${v}</b>${label ? `<small>${label}</small>` : ''}</button>`;
    });
    const keys = editable
      ? ` id="row-${which}-${i}" data-row="${which}" data-i="${i}" tabindex="-1" role="group" aria-keyshortcuts="1 2 3 4"
        aria-label="Clue ${i + 1}, ${esc(c)}: ${draft?.[i] ? `number ${esc(draft[i])}` : 'no number yet'}"`
      : '';
    return `<div class="row${labels ? ' wide' : ''}"${keys}><span class="clue">${esc(c)}${who ? `<small class="by" aria-hidden="true">set by ${who}</small>` : ''}</span><div class="pick" role="group" aria-label="Number for clue ${i + 1}">${buttons.join('')}</div></div>`;
  }).join('');
}

/**
 * What tapping a number (`toggle`) or typing one sends for clue i: your team's pick at its own code
 * ('decode') or the other team's ('intercept'), or the guess of someone watching at a team's code
 * ('predA', 'predB'). The number to set is sent, not a toggle, so two teammates tapping the same one
 * agree; tapping the number already set clears it (0). Null when there's nothing to send: a key for
 * the number the clue already has, or a row that isn't one of these.
 */
export function pickAction(/** @type {View} */ V, which, i, v, toggle = false) {
  const pred = /^pred([AB])$/.exec(which);
  const T = V.myTeam ? V.teams[V.myTeam] : null;
  if (!pred && !(T && (which === 'decode' || which === 'intercept'))) return null;
  const now = pred ? V.myPred?.[pred[1]]?.[i] : T.draft?.[which]?.[i];
  if (now === v && !toggle) return null;
  const to = now === v ? 0 : v;
  return pred ? { type: 'predict', team: pred[1], i, v: to } : { type: 'pick', k: which, i, v: to };
}

/**
 * What a key does in the guess step with focus on a clue row you can change (`which`, clue `i`; see
 * pickerRows). 1 to 4 sets that clue's number and moves on to the next clue, so a code goes in as
 * it's typed ({ send, next }; send is null if the clue has that number already). Enter locks in once
 * your team has a number for every clue ({ send }), or says how many are left ({ say }), for whoever
 * decides for the team. Null for any other key.
 */
export function guessKey(/** @type {View} */ V, key, which, i) {
  if (!V || V.phase !== 'guess') return null;
  if (['1', '2', '3', '4'].includes(key)) return { send: pickAction(V, which, i, +key), next: true };
  if (key !== 'Enter' || !V.myTeam || V.teams[V.myTeam].myLock || !guessRole(V).decides) return null;
  const { needed, missing } = picksLeft(V);
  return missing ? { say: `${needed - missing} of ${needed} picked. Give every clue a number, then press Enter to lock in.` } : { send: { type: 'lock' } };
}

/**
 * How this player guesses this round. The encryptor stays quiet while a teammate is around to decode,
 * and decides for the team once they've all been gone a while: soloLeft is ms until then (0 once they
 * may), or null while nobody has dropped out.
 */
function guessRole(/** @type {View} */ V) {
  const T = V.teams[V.myTeam];
  const encryptor = T.enc === V.me;
  const soloLeft = encryptor && T.soloIn != null ? waitLeft(T.soloIn) : null;
  return { encryptor, soloLeft, alone: soloLeft === 0, decides: !encryptor || soloLeft === 0 };
}

/** How many numbers your team must pick to lock in, and how many are still blank: your own clues, and from round 2 the other team's (rules.js). */
function picksLeft(/** @type {View} */ V) {
  const draft = V.teams[V.myTeam].draft || { decode: [], intercept: [] };
  const canIntercept = V.round >= INTERCEPT_FROM;
  const needed = draft.decode.length + (canIntercept ? draft.intercept.length : 0);
  const missing = draft.decode.filter((v) => !v).length + (canIntercept ? draft.intercept.filter((v) => !v).length : 0);
  return { needed, missing };
}

/**
 * Team messages from others that came in during this guess step, since this player last went to
 * team chat from the lock bar or wrote there. For the lock bar's badge on phones, where the chat
 * is down the page out of sight.
 */
export function teamUnread(/** @type {View} */ V, /** @type {Local} */ L) {
  const list = V.myTeam ? V.teams[V.myTeam].chat : [];
  const last = list.length ? list[list.length - 1].n || 0 : 0;
  if (L.teamReadRound !== V.round) {
    L.teamReadRound = V.round;
    L.teamRead = last; // what came before the guessing counts as read
  }
  return list.filter((m) => (m.n || 0) > L.teamRead && m.from !== V.me).length;
}

function guessPhase(/** @type {View} */ V, /** @type {Local} */ L) {
  const k = V.myTeam, o = OPP[k], T = V.teams[k], O = V.teams[o];
  // An encryptor whose teammates have all been gone a while decodes and locks in themselves, so the game can go on.
  const { encryptor: iAmEncryptor, soloLeft, alone, decides } = guessRole(V);
  const locked = T.myLock;
  const canIntercept = V.round >= INTERCEPT_FROM;
  // waiting to decide alone: teammates who dropped out, or whom the game marked away for not looking at it (rules.js)
  const dropped = T.members.every((id) => id === V.me || !V.players[id]?.online);

  const decodeNote = !iAmEncryptor
    ? 'Which of your words does each clue point to? Your teammates see your picks live.'
    : alone
      ? 'Your teammates are all away or offline, so you decode and lock in for your team this round.'
      : soloLeft
        ? `Your teammates ${dropped ? 'just dropped out' : 'aren’t looking at the game'}. If they’re not back in about ${Math.ceil(soloLeft / 1000)} seconds, you can decode and lock in for your team.`
        : 'You wrote these, so stay quiet and let your team work it out.';
  const decode = `<div class="tx t${k}"><h3><span class="sw"></span>Decode your team’s clues</h3>
    <p class="note">${decodeNote}</p>
    ${pickerRows('decode', T.clues, locked ? locked.decode : T.draft.decode, !locked && decides, T.words, setters(V, T.pickBy?.dec))}</div>`;

  const intercept = `<div class="tx t${o}"><h3><span class="sw"></span>Intercept ${TN[o]}’s code</h3>
    <p class="note">${canIntercept ? 'Which of their numbers is each clue for? Your notes show on the buttons.' : 'No intercepts in round 1: there’s nothing to go on yet. Start your notes for later.'}</p>
    ${pickerRows('intercept', O.clues, canIntercept ? (locked ? locked.intercept : T.draft.intercept) : null, canIntercept && !locked, T.notes, setters(V, T.pickBy?.icp))}
    ${intel(V)}</div>`;

  // Locking in needs a number for every clue: your own team's, and from round 2 the other team's (rules.js).
  const { needed, missing } = picksLeft(V);
  const lockButton = missing
    ? `<button class="btn team t${k}" data-act="lock" disabled>Lock in</button>`
    : `<button class="btn team t${k}" data-act="lock">Lock in<span class="wide">&nbsp;our answers</span></button>`;
  // On phones this row sticks to the bottom of the screen (styles.css), with a way to team chat.
  const unread = teamUnread(V, L);
  const toChat = `<button class="btn ghost sm tochat" data-act="tochat" aria-label="Team chat${unread ? `, ${unread} unread` : ''}">💬${unread ? `<span class="badge">${unread}</span>` : ''}</button>`;
  const progress = locked ? 'Locked in' : `${needed - missing} of ${needed} picked`;
  const lockedBy = locked?.by ? `${locked.by === V.me ? 'You' : esc(nameOf(V, locked.by))} locked in your answers. ` : '';
  return `<h2>${locked ? 'Locked in' : 'Crack the codes'}</h2>
    <p class="mute">${locked ? `${signal()}${lockedBy}Waiting for ${TN[o]} to lock in.` : !decides
      ? 'You can help intercept, but your teammates decide when to lock in.'
      : alone ? 'Your teammates are away or offline, so lock in when you’re ready.' : 'Talk it over in team chat, then anyone on your team except the encryptor can lock in.'}</p>
    ${clock(V)}
    ${iAmEncryptor && T.code ? `<div class="mycode">Your code was ${ticket(T.code)}</div>` : ''}
    ${decode}${intercept}
    ${!decides ? '' : `<div class="actions lockbar"><span class="prog" id="lockprog" tabindex="-1">${progress}</span>${locked
      ? '<button class="btn ghost" data-act="unlock">Unlock to change</button>'
      : lockButton}${toChat}</div>`}
    ${statusLine(V, (X) => [X.locked ? 'locked in' : 'thinking', X.locked])}`;
}

/**
 * What a round's result says about team t decoding its own code (`r`, its RoundResult), as plain text.
 * `code` writes out a code: with dots on the page, with commas for screen readers.
 */
function decodeVerdict(t, r, code) {
  if (r.decOk) return `${TN[t]} decoded it.`;
  // an encryptor out of time with nothing typed sends only blanks: say so, rather than what the team picked for them
  if (r.clues.every((c) => c === TIMEOUT_CLUE)) return 'No clues were sent in time. One fumble.';
  return `${r.late ? 'Time ran out. ' : ''}${TN[t]} guessed ${code(r.decode)}. One fumble.`;
}

/**
 * What a round's result says about team t's go at intercepting the other team's code (`ro`, that code's
 * RoundResult), as plain text (see decodeVerdict). It names the code, as it's on team t's card, beside
 * team t's own code.
 */
function interceptVerdict(t, ro, code) {
  const o = OPP[t];
  if (!ro.intercept) return `${TN[t]} couldn’t intercept in round 1.`;
  return ro.icpOk ? `${TN[t]} intercepted ${TN[o]}’s code! One intercept for ${TN[t]}.` : `${TN[t]} guessed ${code(ro.intercept)} for ${TN[o]}’s code and missed.`;
}

/** A code as screen readers hear it: "3, 1, 4", with "blank" for a number nobody picked. */
const spokenCode = (code) => code.map((d) => d || 'blank').join(', ');

function resultCard(/** @type {View} */ V, t) {
  const r = V.result[t], words = V.teams[t].words;
  const clues = r.clues.map((c, i) => `<li><b>${esc(r.code[i])}</b>${esc(c)}${words ? ` <small>(${esc(words[r.code[i] - 1])})</small>` : ''}</li>`);
  // A team's card says only what that team did: decoding its own code, then its go at the other
  // team's. Each line's mark agrees with its words, the same for everyone: ✓ when the guess was
  // right, ✗ when it missed. (Marking good news for the reader put a ✓ by "Cobalt … missed".)
  const ro = V.result[OPP[t]];
  const icp = ro ? `<p class="${ro.intercept ? (ro.icpOk ? 'ok' : 'bad') : 'mute'}">${ro.intercept ? `${ro.icpOk ? '✓' : '✗'} ` : ''}${interceptVerdict(t, ro, codeText)}</p>` : '';
  return `<div class="res t${t}"><h3>${TN[t]}’s code<small>Clues by ${esc(nameOf(V, r.enc))}</small></h3>
    ${ticket(r.code, null, true)}<ul class="rclues">${clues.join('')}</ul>
    <p class="${r.decOk ? 'ok' : 'bad'}">${r.decOk ? '✓' : '✗'} ${decodeVerdict(t, r, codeText)}</p>
    ${icp}</div>`;
}

/**
 * What screen readers hear when a round's results or a game's end come up, rather than the heading
 * alone (render() passes it to announce() in dom.js): each team's code, both verdict lines for it, and
 * the reason the game moves on as it does. '' at other steps, which announce their heading.
 */
export function spokenResults(/** @type {View} */ V) {
  if (V.phase === 'over') {
    const you = V.winner && V.myTeam ? (V.winner === V.myTeam ? ' You won.' : ' You lost.') : '';
    return `${V.winner ? `${TN[V.winner]} wins!` : 'It’s a draw.'}${you} ${V.reason || ''}`.trim();
  }
  if (V.phase !== 'reveal' || !V.result) return '';
  const order = V.myTeam ? [V.myTeam, OPP[V.myTeam]] : TEAMS;
  const parts = [`Round ${V.round} results.`];
  for (const t of order) {
    const r = V.result[t];
    if (!r) continue;
    // as on the cards: each team's code and what that team did, its go at the other team's code included
    const ro = V.result[OPP[t]];
    parts.push(`${TN[t]}’s code was ${spokenCode(r.code)}, with clues by ${nameOf(V, r.enc)}.`, decodeVerdict(t, r, spokenCode), ro ? interceptVerdict(t, ro, spokenCode) : '');
  }
  if (V.reason) parts.push(V.reason);
  return parts.join(' ');
}

/**
 * What screen readers hear after a redraw (render() passes it to announce() in dom.js, which only speaks
 * when the text changes). While captains pick, "Your pick" for the captain on their turn. At a round's
 * results, the results in full (spokenResults). At a game's end, who won (spokenResults), and then each
 * change that comes later, on its own: a team's go at naming the other team's words, and words that come
 * out. `L` (state.local) remembers what this tab has said about the game. '' at other steps, which
 * announce their heading.
 */
export function spokenNews(/** @type {View} */ V, /** @type {Local} */ L) {
  const P = V.phase === 'lobby' ? V.picking : null;
  if (P) return (P.turn === 'A' ? P.capA : P.capB) === V.me ? `Your pick, for ${TN[P.turn]}. Choose a player.` : 'Captains are picking teams.';
  if (V.phase !== 'over') return spokenResults(V);
  const named = (t) => {
    const N = V.teams[t].named;
    return !N ? '' : N.missed ? 'missed' : N.skip ? 'skip' : `n${N.n}`;
  };
  const now = { game: V.gameNo, named: TEAMS.map(named), out: TEAMS.map((t) => !!V.teams[t].words) };
  const was = L.said?.game === V.gameNo ? L.said : null;
  if (!was) {
    L.said = { ...now, text: spokenResults(V) };
    return L.said.text;
  }
  const news = [];
  TEAMS.forEach((t, i) => {
    const N = V.teams[t].named;
    if (!N || was.named[i] === now.named[i]) return;
    const who = t === V.myTeam ? 'Your team' : TN[t];
    const whose = OPP[t] === V.myTeam ? 'your' : `${TN[OPP[t]]}’s`;
    news.push(N.missed ? `${who} missed its go at naming ${whose} words.` : N.skip ? `${who} skipped naming ${whose} words.` : `${who} named ${N.n} of ${whose} four words.`);
  });
  TEAMS.forEach((t, i) => {
    if (!was.out[i] && now.out[i]) news.push(`${t === V.myTeam ? 'Your' : `${TN[t]}’s`} words are out: ${V.teams[t].words.join(', ')}.`);
  });
  L.said = { ...now, text: news.length ? news.join(' ') : was.text };
  return L.said.text;
}

function revealPhase(/** @type {View} */ V) {
  const k = V.myTeam;
  const order = k ? [k, OPP[k]] : TEAMS;
  const next = { next: 'Next round', tiebreak: 'Go to the tiebreak' }[V.after] || 'See who won';
  let moveOn = '';
  if (!V.settings.pause) {
    if (k) moveOn = `<div class="actions"><button class="btn" data-act="next">${next}</button><span class="mute">Anyone can move on.</span></div>`;
    // a host who is watching moves everyone on as the host (rules.js), since only players move on themselves
    else if (isHost(V)) moveOn = `<div class="actions"><button class="btn" data-act="next" data-force="1">${next}</button><span class="mute">Anyone on a team can move on, and so can you, as the host.</span></div>`;
  } else {
    // Both teams say when they're ready, so nobody skips the results before the other team has read them.
    const T = k ? V.teams[k] : null;
    const mine = !T ? '' : T.ready
      ? `<button class="btn ghost" data-act="next" data-ready="0">Not ready yet</button>
        <span class="mute">${signal()}${T.readyBy === V.me ? 'You said' : `${esc(nameOf(V, T.readyBy))} said`} ${TN[k]} is ready. Waiting for ${TN[OPP[k]]}.</span>`
      : `<button class="btn" data-act="next" data-ready="1">${next}</button><span class="mute">Moves on once both teams are ready. One click counts for your team.</span>`;
    const force = isHost(V) ? '<button class="btn ghost sm" data-act="next" data-force="1">Move on without waiting</button>' : '';
    moveOn = `${mine || force ? `<div class="actions">${mine}${force}</div>` : ''}${statusLine(V, (X) => [X.ready ? 'ready' : 'reading', X.ready])}`;
  }
  // who writes your team's clues next round, as things stand (rules.js), so they can be ready; the player list says it too
  const up = k && V.after === 'next' ? nextWriter(V, k) : null;
  const nextUp = !up ? '' : `<p class="nextup">${up === V.me ? 'Next round, you write your team’s clues.' : `Next round, ${nameHtml(V, up)} writes your team’s clues.`}</p>`;
  return `<h2>Round ${V.round} results</h2>
    <div class="results">${order.map((t) => resultCard(V, t)).join('')}</div>
    ${V.reason ? `<p class="verdict">${esc(V.reason)}</p>` : ''}
    ${predictions(V)}${nextUp}${moveOn}`;
}

/** A watcher's codes guessed right this game, as "3 of 4", or '' before they've tried one. */
function predScore(/** @type {View} */ V, id) {
  const t = (V.predTally || []).find((x) => x.id === id);
  return t && t.tried ? `${esc(t.right)} of ${esc(t.tried)}` : '';
}

/** At a round's results: which codes each person watching guessed right, for fun. */
function predictions(/** @type {View} */ V) {
  const rows = (V.predRound || []).filter((x) => V.players[x.id]);
  if (!rows.length) return '';
  const items = rows.map((x) => {
    const marks = TEAMS.map((t) => {
      const ok = x['ok' + t];
      return ok == null ? '' : `<span class="${ok ? 'ok' : 'bad'}">${TN[t]} ${ok ? '✓' : '✗'}</span>`;
    }).filter(Boolean).join(' ');
    const sofar = predScore(V, x.id);
    return `<li><b>${nameHtml(V, x.id)}${x.id === V.me ? ' (you)' : ''}</b> ${marks}${sofar ? ` <small>${sofar} this game</small>` : ''}</li>`;
  });
  return `<div class="preds"><h3>Watchers’ guesses at the codes</h3><ul>${items.join('')}</ul></div>`;
}

/**
 * For the host in the tiebreak, which has no clock: once one team is in and nobody on the other has
 * been online for a while, a way to settle it without them (they name none of the words). Until the
 * wait is over, how long is left.
 */
function settleBar(/** @type {View} */ V) {
  const waiting = TEAMS.filter((t) => !V.teams[t].tbIn);
  if (!isHost(V) || waiting.length !== 1 || V.teams[waiting[0]].awayIn == null) return '';
  const t = waiting[0];
  const wait = waitSecs(V.teams[t].awayIn);
  if (wait) return `<p class="mute">Nobody on ${TN[t]} is online. If they’re not back in ${wait} s, you can settle the tiebreak without them.</p>`;
  return `<div class="actions"><button class="btn ghost" data-act="tbsettle">${armed(state.local.arm, 'tbsettle') ? 'Sure? Settle it' : 'Settle the tiebreak'}</button>
    <span class="mute">Nobody on ${TN[t]} is online, so they name none of ${TN[OPP[t]]}’s words.</span></div>`;
}

function tiebreakPhase(/** @type {View} */ V) {
  const k = V.myTeam, o = OPP[k], T = V.teams[k];
  const status = statusLine(V, (X) => [X.tbIn ? 'locked in' : 'thinking', X.tbIn]);
  if (T.tb) {
    const guesses = T.tb.guess.map((g, i) => `${i + 1}. ${esc(g || '—')}`).join(', ');
    const by = T.tb.by ? `${T.tb.by === V.me ? 'You' : esc(nameOf(V, T.tb.by))} locked in your guesses for ${TN[o]}’s words` : `Your guesses for ${TN[o]}’s words`;
    return `<h2>Locked in</h2><p class="mute">${signal()}${by}: ${guesses}. Waiting for ${TN[o]}.</p>
      <div class="actions"><button class="btn ghost" data-act="tbunlock">Unlock to change</button>
      <span class="mute">Anyone on your team can, until ${TN[o]} locks in too.</span></div>${settleBar(V)}${status}`;
  }
  return `<h2>Tiebreak: name ${TN[o]}’s four words</h2>
    <p class="mute">${esc(V.reason)} The team that names more of the other team’s words wins. Plurals count, and so does one letter missing or two swapped in a word of five letters or more.</p>
    <form id="tbform" class="tx t${o}" autocomplete="off">${intel(V, 'tb')}
      <div class="actions"><button class="btn team" type="submit">Lock in our guesses</button>
      <span class="mute">Agree in team chat first: one lock-in counts for the whole team.</span></div></form>${status}`;
}

/**
 * The trickiest clue of the game: one its own team put on the right number while the other team,
 * trying to intercept, put it on a wrong one. Of those, the one whose word already had the most
 * clues on the board (the hardest to keep hidden), then the latest. Null if no clue did that.
 */
export function trickiestClue(/** @type {View} */ V) {
  let best = null;
  for (const t of TEAMS) {
    const onBoard = [0, 0, 0, 0]; // clues given so far for each word
    for (const h of V.teams[t].history) {
      h.code.forEach((d, i) => {
        const slipped = h.decode[i] === d && h.intercept && h.intercept[i] > 0 && h.intercept[i] !== d && h.clues[i] !== TIMEOUT_CLUE;
        if (slipped && (!best || onBoard[d - 1] > best.before || (onBoard[d - 1] === best.before && h.r > best.r))) {
          best = { t, r: h.r, i, d, clue: h.clues[i], enc: h.enc, guess: h.intercept[i], before: onBoard[d - 1] };
        }
      });
      for (const d of h.code) onBoard[d - 1]++;
    }
  }
  return best;
}

/** The encryptors whose codes were intercepted most this game, and how many times (0 if none were). */
export function mostIntercepted(/** @type {View} */ V) {
  const n = {};
  for (const t of TEAMS) for (const h of V.teams[t].history) if (h.icpOk && h.enc) n[h.enc] = (n[h.enc] || 0) + 1;
  const most = Math.max(0, ...Object.values(n));
  return { ids: Object.keys(n).filter((id) => n[id] === most), times: most };
}

const timesText = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
/** Names as "Pat", "Pat and Sam" or "Pat, Sam and Jo" (HTML). */
const namesHtml = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);

/** After a game: the trickiest clue, the most intercepted encryptor, and a vote for the best clue. */
function awards(/** @type {View} */ V) {
  const trick = trickiestClue(V);
  // a team's word, or its number while its words are still hidden from this player (until their go at naming them)
  const wordFor = (t, d) => V.teams[t].words?.[d - 1] || `word ${d}`;
  const trickText = trick
    ? `“${esc(trick.clue)}” by ${nameHtml(V, trick.enc)} for ${esc(wordFor(trick.t, trick.d))} (${TN[trick.t]}, round ${esc(trick.r)}). ${TN[OPP[trick.t]]} put it on ${esc(trick.guess)}.`
    : 'No clue slipped past the other team this game.';
  const hit = mostIntercepted(V);
  const hitText = hit.times
    ? `${namesHtml(hit.ids.map((id) => nameHtml(V, id)))}: ${hit.ids.length > 1 ? 'codes' : 'code'} intercepted ${timesText(hit.times)}.`
    : 'Nobody’s code was intercepted.';

  // The vote: every clue of the game, by team, as a button. Your own clues can't be picked.
  const tally = Object.fromEntries((V.votes || []).map((x) => [x.clue, x.n]));
  const rows = TEAMS.map((t) => {
    const chips = V.teams[t].history.flatMap((h) => h.clues.map((c, i) => {
      if (!c || c === TIMEOUT_CLUE) return '';
      const key = `${t}:${h.r}:${i}`;
      const on = V.myVote === key;
      const own = h.enc === V.me;
      const n = tally[key] || 0;
      const about = `${TN[t]}, round ${h.r}, for ${wordFor(t, h.code[i])}${n ? `, ${n} vote${n === 1 ? '' : 's'}` : ''}${own ? ' (your clue)' : ''}`;
      return `<button class="vote${on ? ' on' : ''}" id="vote-${t}-${esc(h.r)}-${i}" data-act="vote" data-clue="${esc(key)}" aria-pressed="${on}"${own ? ' disabled' : ''}
        aria-label="${esc(`${c}: ${about}`)}" title="${esc(about)}">${esc(c)}${n ? `<small>${n}</small>` : ''}</button>`;
    })).join('');
    return chips ? `<div class="vrow t${t}"><span class="sw" title="${TN[t]}"></span>${chips}</div>` : '';
  }).join('');
  const top = (V.votes || []).filter((x) => x.n === V.votes[0].n).map((x) => findClue(V, x.clue)).filter(Boolean);
  const leading = top.length
    ? `<p class="lead"><b>${top.length > 1 ? 'Tied for best clue' : 'Best clue so far'}:</b> ${top.map((c) => `“${esc(c.text)}” by ${nameHtml(V, c.enc)}`).join(', ')} (${V.votes[0].n} vote${V.votes[0].n === 1 ? '' : 's'}${top.length > 1 ? ' each' : ''})</p>`
    : '';
  // someone watching who has left is gone from the player list, but their guesses keep their name
  const watched = (V.predTally || []).filter((x) => x.tried);
  const preds = watched.length
    ? `<li><b>Watchers’ guesses</b> ${watched.map((x) => `${V.players[x.id] ? nameHtml(V, x.id) : esc(x.name)} ${esc(x.right)} of ${esc(x.tried)}`).join(' · ')} codes right.</li>`
    : '';
  return `<section class="awards"><h3>Awards</h3>
    <ul><li><b>Trickiest clue</b> ${trickText}</li><li><b>Most intercepted</b> ${hitText}</li>${preds}</ul>
    ${naming(V)}
    ${rows ? `<h3>Vote for the best clue</h3><p class="note">One vote each. Tap another clue to move yours, or tap yours again to take it back.</p>
    <div class="votes">${rows}</div>${leading}` : ''}</section>`;
}

/**
 * How team t did at naming team o's words (`r`: { m, typo, n }, `guess`: what they typed), beside the words.
 * For the tiebreak's results, and for each team's go after a game.
 */
function namedList(/** @type {View} */ V, t, r, guess, title) {
  const words = V.teams[OPP[t]].words || [];
  const items = words.map((x, i) => `<li class="${r.m?.[i] ? 'ok' : 'bad'}">${esc(guess?.[i] || '—')} <span class="mute">(${esc(x)})</span>${r.typo?.[i] ? ' <small class="near">close enough</small>' : ''}</li>`);
  return `<div class="tbres t${t}"><h3>${title}</h3><ul>${items.join('')}</ul></div>`;
}

/**
 * After a game (one not settled by a tiebreak): each team's one go at naming the other team's words, for
 * bragging rights, beside the awards. Your team's form until it has had its go (filled in from your notes,
 * as in the tiebreak), then how each team did. A team's words show once the other team has had its go.
 * Locking in can't be taken back, so it asks "Sure?" first, as skipping does (main.js): Enter in a box
 * sends the form, and one stray Enter mustn't use up the whole team's go. The host can show a team's words
 * without waiting for the other team, which then misses its go (rules.js), as a team with nobody here does.
 */
function naming(/** @type {View} */ V) {
  if (V.tbResult) return '';
  const k = V.myTeam;
  const mine = k ? V.teams[k] : null;
  const L = state.local;
  const form = mine && !mine.named
    ? `<form id="nameform" class="tx t${OPP[k]}" autocomplete="off">${intel(V, 'nm')}
      <div class="actions"><button class="btn team" type="submit">${armed(L.arm, 'namelock') ? `Sure? Lock in for ${TN[k]}` : 'Lock in our guesses'}</button>
      <button class="btn ghost" type="button" data-act="nameskip">${armed(L.arm, 'nameskip') ? 'Sure? Skip and see them' : 'Skip and see their words'}</button></div>
      <p class="note">One go for your whole team, so agree in your team’s chat first.</p></form>`
    : '';
  const cards = (k ? [k, OPP[k]] : TEAMS).map((t) => {
    const N = V.teams[t].named, o = OPP[t];
    const whose = o === k ? 'your' : `${TN[o]}’s`;
    if (!N) {
      if (t === k) return ''; // the form
      const show = !isHost(V) ? ''
        : `<div class="actions"><button class="btn ghost sm" data-act="showwords" data-team="${o}" title="${TN[t]} misses its go at naming them">${armed(L.arm, 'showwords:' + o) ? `Sure? ${TN[t]} misses its go` : `Show ${TN[o]}’s words`}</button></div>`;
      return `<div class="tbres t${t}"><h3>${TN[t]}</h3><p class="mute">${signal()}Still to name ${whose} words.</p>${show}</div>`;
    }
    const by = N.by && V.players[N.by] ? ` <small>by ${N.by === V.me ? 'you' : esc(nameOf(V, N.by))}</small>` : '';
    if (N.missed) {
      const why = N.by ? `${N.by === V.me ? 'You' : 'The host'} showed ${whose} words without waiting for them.` : `Nobody on ${TN[t]} was here to name ${whose} words.`;
      return `<div class="tbres t${t}"><h3>${TN[t]} missed its go</h3><p class="mute">${why}</p></div>`;
    }
    if (N.skip) return `<div class="tbres t${t}"><h3>${TN[t]} skipped${by}</h3><p class="mute">They didn’t try to name ${whose} words.</p></div>`;
    return namedList(V, t, N, N.guess, `${TN[t]} named ${esc(N.n)} of 4${by}`);
  }).join('');
  return `<h3>Name their words</h3>
    <p class="note">Each team gets one go at naming the other team’s four words, just for bragging rights: it doesn’t change who won. A team’s words show once the other team has had its go, or has missed it because nobody on it is here.</p>
    ${form}${cards ? `<div class="results">${cards}</div>` : ''}`;
}

/** The rounds of a finished game, in order. */
const playedRounds = (/** @type {View} */ V) => [...new Set(TEAMS.flatMap((t) => V.teams[t].history.map((h) => h.r)))].sort((a, b) => a - b);

/** The round the replay shows: the one this tab stepped to in this game (main.js), or the first. */
function replayRound(/** @type {View} */ V, /** @type {Local} */ L) {
  const rounds = playedRounds(V);
  const want = L.replay?.game === V.gameNo ? L.replay.r : rounds[0];
  return rounds.includes(want) ? want : rounds[0];
}

/**
 * Steps the replay (in this tab only) to round `i`, or with `op` to the round before ('prev') or after
 * ('next') the one it shows. main.js redraws after.
 */
export function replayTo(/** @type {View} */ V, /** @type {Local} */ L, { op = '', i = 0 } = {}) {
  const rounds = playedRounds(V);
  if (!rounds.length) return;
  const at = rounds.indexOf(replayRound(V, L));
  const r = rounds.includes(i) ? i : op === 'prev' ? rounds[Math.max(0, at - 1)] : op === 'next' ? rounds[Math.min(rounds.length - 1, at + 1)] : rounds[at];
  L.replay = { game: V.gameNo, r };
}

/** Whether a round changed the score: an intercept or a fumble for either team. */
const scored = (/** @type {View} */ V, r) => TEAMS.some((t) => V.teams[t].history.some((h) => h.r === r && (h.icpOk || !h.decOk)));

/** Team t's code in round r of the replay: the clues, what each team put on each, and who set each number. */
function replayCard(/** @type {View} */ V, t, r) {
  const h = V.teams[t].history.find((x) => x.r === r);
  if (!h) return '';
  const o = OPP[t], words = V.teams[t].words;
  const by = h.pickBy || { dec: [], icp: [] };
  // one team's number for a clue: right or wrong, and who on that team set it
  const guess = (team, v, d, who) => (v
    ? `<span class="rpg ${v === d ? 'ok' : 'bad'}">${v === d ? '✓' : '✗'} ${TN[team]} ${esc(v)}${who ? ` <small>${who === V.me ? 'you' : esc(nameOf(V, who))}</small>` : ''}</span>`
    : `<span class="rpg mute">${TN[team]} –</span>`);
  const rows = h.clues.map((c, i) => {
    const d = h.code[i], word = words?.[d - 1];
    return `<li><b>${esc(d)}</b><span class="rpc">${esc(c)}${word ? ` <small>(${esc(word)})</small>` : ''}</span>
      <span class="rpgs">${guess(t, h.decode?.[i], d, by.dec?.[i])}${h.intercept ? guess(o, h.intercept[i], d, by.icp?.[i]) : ''}</span></li>`;
  }).join('');
  const dec = h.decOk ? `${TN[t]} decoded it.` : `${TN[t]} missed it: a fumble.`;
  const icp = !h.intercept ? `${TN[o]} couldn’t intercept in round 1.` : h.icpOk ? `${TN[o]} intercepted it.` : `${TN[o]} didn’t intercept it.`;
  // coloured by what the line says, as on a round's results (resultCard): a miss is red, whoever reads it
  return `<div class="rpcard t${t}"><div class="rphead"><h4>${TN[t]}’s code</h4>${ticket(h.code, null, true)}</div>
    <p class="mute">Clues by ${esc(nameOf(V, h.enc))}${h.late ? '. Time ran out, so the picks were locked in as they were' : ''}.</p>
    <ul class="rpclues">${rows}</ul><p class="${h.decOk ? 'ok' : 'bad'}">${dec}</p><p class="${h.intercept ? (h.icpOk ? 'ok' : 'bad') : 'mute'}">${icp}</p></div>`;
}

/**
 * After a game: step back through it a round at a time, with both teams' clues, what each team guessed
 * and who set each number, and the score after each round, so everyone can see where it turned. Rounds
 * where someone scored an intercept or a fumble are marked. Folded away; its id keeps it open across
 * redraws (main.js). A new round slides in as you step (fresh() in dom.js), but not on a first look.
 */
function replay(/** @type {View} */ V, /** @type {Local} */ L) {
  const rounds = playedRounds(V);
  if (!rounds.length) return '';
  const r = replayRound(V, L);
  const at = rounds.indexOf(r);
  const order = V.myTeam ? [V.myTeam, OPP[V.myTeam]] : TEAMS; // yours first, as in a round's results
  const f = fresh(L, 'replay', `${V.gameNo}:${r}`, { ms: 500 });
  const chips = rounds.map((n) => `<button class="rpr${scored(V, n) ? ' hit' : ''}" data-act="replay" data-i="${n}" aria-pressed="${n === r}"
    aria-label="Round ${n}${scored(V, n) ? ', an intercept or fumble' : ''}">${n}</button>`).join('');
  const score = order.map((t) => {
    const i = V.teams[OPP[t]].history.filter((h) => h.r <= r && h.icpOk).length;
    const fu = V.teams[t].history.filter((h) => h.r <= r && !h.decOk).length;
    return `<span class="st t${t}"><span class="sw"></span>${TN[t]}: ${i} intercept${i === 1 ? '' : 's'}, ${fu} fumble${fu === 1 ? '' : 's'}</span>`;
  }).join('');
  return `<details class="replay" id="replay"${L.replayOpen === V.gameNo ? ' open' : ''}><summary id="replaysum">Replay the game, round by round</summary>
    <div class="rpnav" role="group" aria-label="Rounds"><button class="btn ghost sm" data-act="replay" data-op="prev"${at > 0 ? '' : ' disabled'} aria-label="Round before">‹</button>${chips}<button class="btn ghost sm" data-act="replay" data-op="next"${at < rounds.length - 1 ? '' : ' disabled'} aria-label="Round after">›</button></div>
    <div class="rpround${f ? ' turn' : ''}"${f ? f.style : ''}><h3>Round ${esc(r)}</h3>
      <div class="results">${order.map((t) => replayCard(V, t, r)).join('')}</div>
      <p class="status"><span class="mute">After round ${esc(r)}:</span> ${score}</p></div></details>`;
}

/** The end of a game. `next`: for someone watching, a choice of team for the next game, above the buttons that start it. */
function overPhase(/** @type {View} */ V, next = '') {
  const w = V.winner, r = V.tbResult;
  const tiebreak = !r ? '' : `<div class="results">${TEAMS.map((t) => namedList(V, t, r[t], V.teams[t].tb?.guess || [], `${TN[t]} named ${esc(r[t].n)} of 4`)).join('')}</div>`;
  const k = V.myTeam;
  const you = w && k ? `<p class="you">${k === w ? 'You won!' : 'You lost.'}</p>` : '';
  // for the host, beside the buttons that start the next game: who's joining a team for it
  const picked = isHost(V) ? (V.asks || []).filter((x) => V.players[x.id]).map((x) => `${esc(nameOf(V, x.id))} joins ${TN[x.team]} when the next game starts.`).join(' ') : '';
  const allOut = TEAMS.every((t) => V.teams[t].words);
  return `<div class="banner ${w ? 't' + esc(w) : ''}">${w && k === w ? confetti() : ''}<h2>${w ? `${TN[w]} wins!` : 'It’s a draw'}</h2>${you}<p>${esc(V.reason)}</p></div>${tiebreak}
    ${roundsStrip(V, state.local)}
    ${awards(V)}
    ${replay(V, state.local)}
    <p class="mute" style="margin-top:14px">${allOut ? 'Both teams’ words are revealed on the boards below.' : 'The boards below show each team’s words once the other team has had its go at naming them.'}</p>
    <details class="recap" id="recap"${state.local.recapOpen === V.gameNo ? ' open' : ''}><summary id="recapsum">The whole game as text</summary><pre>${esc(recapText(V))}</pre></details>
    <div class="actions"><button class="btn ghost" data-act="recap">Copy the game recap</button><button class="btn ghost" data-act="card">Share a picture of the result</button>${canCopyPicture() ? '<button class="btn ghost" data-act="cardcopy">Copy the picture</button>' : ''}
      <span class="mute">For your group chat.</span></div>
    ${next}${picked ? `<p class="mute">${picked}</p>` : ''}<div class="actions">${isHost(V)
    ? `<button class="btn" data-act="again">Play again</button><button class="btn ghost" data-act="again" data-shuffle="1">Shuffle teams and play again</button>
      <button class="btn ghost" data-act="reset">Back to the waiting room</button>`
    : `<p class="mute">${esc(nameOf(V, V.host))} can start the next game.</p>`}</div>
    ${isHost(V) ? moveRoomBox('crosstalk/', state.local.arm) : ''}`;
}

/**
 * A finished game, for this browser's record of past games (common/records.js; the home page
 * lists them). The room code, the game's number in the room and a fingerprint of every clue given
 * (everyone sees them all once a game is over, unlike the words, which wait for the other team's go
 * at naming them) name it: the same on a reload or a hand-off, and different for the next game, or
 * for another night's room that happens to get the same code.
 * For the night's summary it also names the winners and the game's best clue (clueHighlight).
 * @returns {import('../../common/records.js').Result}
 */
export function resultRecord(/** @type {View} */ V) {
  const clues = fingerprint(TEAMS.map((t) => V.teams[t].history.map((h) => h.clues.join('\n')).join('\n\n')).join('\n\n\n'));
  const k = V.myTeam, w = V.winner;
  const names = (t) => V.teams[t].members.map((id) => V.players[id]?.name).filter(Boolean);
  const highlight = clueHighlight(V);
  return {
    game: 'crosstalk/',
    key: `${V.room}:${V.gameNo}:${clues}`,
    room: V.room,
    outcome: !k ? 'watched' : !w ? 'draw' : k === w ? 'won' : 'lost',
    summary: `${w ? `${TN[w]} won.` : 'A draw.'} ${V.reason}`.trim(),
    players: TEAMS.flatMap(names),
    winners: w ? names(w) : [],
    ...(highlight ? { highlight } : {}),
    ...namedBy(V, names),
  };
}

/**
 * For tonight's standings: how many of the other team's words each player's team named, in the tiebreak or
 * in its go after the game, for each team that has had it. Nothing while neither has.
 * @param {(t: string) => string[]} names @returns {{ named?: { name: string, n: number }[] }}
 */
function namedBy(/** @type {View} */ V, names) {
  const named = TEAMS.flatMap((t) => {
    const n = V.tbResult?.[t]?.n ?? V.teams[t].named?.n;
    return Number.isInteger(n) ? names(t).map((name) => ({ name, n })) : [];
  });
  return named.length ? { named } : {};
}

/**
 * The game's clue worth retelling, for the night's summary, as one plain line: “orbit” by Cy, for
 * railway. The one leading the best-clue vote, sized by its votes (a tie goes to the same clue on
 * every screen: the vote's order comes from the host); before anyone votes, the trickiest clue, size 0.
 * Null if there's neither.
 * @returns {import('../../common/records.js').Highlight | null}
 */
export function clueHighlight(/** @type {View} */ V) {
  const b = bestClue(V);
  if (!b) return null;
  const word = V.teams[b.t].words?.[b.d - 1];
  return { kind: 'clue', text: `“${b.text}” by ${nameOf(V, b.enc)}${word ? `, for ${word}` : ''}`, size: b.votes };
}

/**
 * The game's clue worth retelling (see clueHighlight), with where it came from: { t, r, d, text, enc, votes }, its
 * team, round and number, the clue and who gave it, and its votes (0 for the trickiest clue, before anyone votes).
 * Null if there's neither. The picture of the result, and the strip of rounds on screen, mark its round.
 */
function bestClue(/** @type {View} */ V) {
  const top = V.votes?.[0];
  const best = top ? findClue(V, top.clue) : null;
  if (best) {
    const h = V.teams[best.team].history.find((x) => x.r === best.r);
    return { t: best.team, r: best.r, d: h?.code[best.i], text: best.text, enc: best.enc, votes: top.n };
  }
  const trick = trickiestClue(V);
  return trick ? { t: trick.t, r: trick.r, d: trick.d, text: trick.clue, enc: trick.enc, votes: 0 } : null;
}

/**
 * What the picture of a finished game shows (card.js draws it): the result and why, each team's score,
 * players and words, how each team did at naming the other's, each round's intercepts and fumbles, and the
 * game's clue worth retelling (clueHighlight), with the round it came from, which the strip of rounds marks.
 * Only what this player can see: words still hidden from them are left out (null), and the card says they
 * aren't revealed yet. Plain text: a canvas draws it as it is. The strip of rounds on screen shows the same.
 */
export function cardContent(/** @type {View} */ V) {
  const best = clueHighlight(V), from = bestClue(V);
  const rounds = playedRounds(V);
  return {
    room: V.room,
    gameNo: V.gameNo,
    winner: V.winner,
    headline: V.winner ? `${TN[V.winner]} wins!` : 'It’s a draw',
    reason: V.reason || '',
    teams: TEAMS.map((t) => {
      const T = V.teams[t], o = OPP[t];
      const tb = V.tbResult?.[t], N = T.named;
      const named = tb ? `Named ${tb.n} of ${TN[o]}’s words in the tiebreak` : N && !N.skip ? `Named ${N.n} of ${TN[o]}’s words` : '';
      return {
        t, name: TN[t], players: T.members.map((id) => nameOf(V, id)), words: T.words ? T.words.slice(0, 4) : null,
        intercepts: T.intercepts, fumbles: T.fumbles, named,
        // round by round: whether the team intercepted the other team's code (it's in that team's history), and whether it fumbled its own
        rounds: rounds.map((r) => ({
          r, intercept: V.teams[o].history.some((h) => h.r === r && h.icpOk), fumble: T.history.some((h) => h.r === r && !h.decOk),
        })),
      };
    }),
    best: best && from ? { label: best.size ? 'Best clue' : 'Trickiest clue', text: best.text, t: from.t, r: from.r } : null,
  };
}

// Rounds to a row of the strip at most, so a phone 375 px wide has room for an intercept and a fumble side by side in each.
const STRIP_ROW = 6;

/**
 * After a game: its rounds in a strip, as on the picture of the result (cardContent, card.js). In each team's lane,
 * a dot where it intercepted the other team's code and a ring where it fumbled its own, under the round's number;
 * a long game goes on over more rows, as even as can be, each with the teams' names. The round the game's best
 * clue came from is marked in the sun yellow of the best-clue box, and pops when the vote moves it to another
 * round (fresh() in dom.js; not on a first look, nor as a new game's result comes up). Screen readers get it as a
 * list instead, a round at a time.
 */
function roundsStrip(/** @type {View} */ V, /** @type {Local} */ L) {
  const c = cardContent(V);
  const rounds = playedRounds(V);
  if (!rounds.length) return '';
  const best = c.best;
  // keyed on the round alone: a best clue from the other team in the same round leaves the pill where it is
  const key = `${V.gameNo}:${best ? best.r : ''}`;
  const f = fresh(L, 'bestround', key, { ms: 700 });
  const moved = !!best && !!f && (f.before || '').split(':')[0] === String(V.gameNo);
  const num = (r) => (r === best?.r ? `<b class="rn best${moved ? ' new' : ''}"${moved ? f.style : ''}>${esc(r)}</b>` : `<b class="rn">${esc(r)}</b>`);
  const marks = (x) => `${x?.intercept ? '<i class="mk i"></i>' : ''}${x?.fumble ? '<i class="mk f"></i>' : ''}` || '<i class="mk q"></i>';
  const rows = Math.ceil(rounds.length / STRIP_ROW), per = Math.ceil(rounds.length / rows);
  const grid = [];
  for (let i = 0; i < rounds.length; i += per) {
    const row = rounds.slice(i, i + per);
    const lanes = c.teams.map((T) => `<span class="ln t${T.t}">${T.name}</span>${row.map((r, j) =>
      `<span class="cell t${T.t}${j === 0 ? ' s' : ''}${j === row.length - 1 ? ' e' : ''}">${marks(T.rounds.find((x) => x.r === r))}</span>`).join('')}`);
    grid.push(`<div class="srow" style="--n:${row.length}"><span></span>${row.map(num).join('')}${lanes.join('')}</div>`);
  }
  // the same, to be read out: what happened in each round, and where the best clue came from
  const said = rounds.map((r) => {
    const what = c.teams.map((T) => {
      const x = T.rounds.find((y) => y.r === r);
      const icp = `intercepted ${TN[OPP[T.t]]}’s code`;
      return x?.intercept && x.fumble ? `${T.name} ${icp} and fumbled its own` : x?.intercept ? `${T.name} ${icp}` : x?.fumble ? `${T.name} fumbled its own code` : '';
    }).filter(Boolean);
    const told = what.length ? `${what.join(', and ')}.` : 'No intercepts or fumbles.';
    return `<li>Round ${esc(r)}: ${told}${r === best?.r ? ` The ${best.label.toLowerCase()} came from this round.` : ''}</li>`;
  });
  const legend = `<span><i class="mk i"></i>Intercept</span><span><i class="mk f"></i>Fumble</span>${best ? `<span><i class="mk b"></i>${best.label}</span>` : ''}`;
  return `<section class="strip"><div class="shead"><h3>Round by round</h3><div class="skey" aria-hidden="true">${legend}</div></div>
    <div aria-hidden="true">${grid.join('')}</div><ol class="sr">${said.join('')}</ol></section>`;
}

/**
 * The record to note again, or null. `noted` is the finished game this tab noted when it saw it end
 * (main.js); while that game's result is up, the best-clue vote can change its highlight (another clue
 * leads, or the leader gains a vote), and the night's summary should have the latest; and each team's go
 * at naming the other team's words comes in, which tonight's standings count. A tab that didn't see the
 * game end noted nothing, so it has nothing to note again.
 * @param {import('../../common/records.js').Result | null} noted
 */
export function resultAgain(noted, /** @type {View | null} */ V) {
  if (!noted || V?.phase !== 'over') return null;
  const r = resultRecord(V);
  const changed = (k) => JSON.stringify(r[k]) !== JSON.stringify(noted[k]);
  return r.key === noted.key && (changed('highlight') || changed('named')) ? r : null;
}

/**
 * This finished game's record among this browser's past games (`list`, from records.js), or null.
 * A tab reloaded on the result screen didn't see the game end, but if this browser noted it before,
 * the vote can still change its highlight: main.js keeps that record up to date, as resultAgain does.
 * @param {import('../../common/records.js').Result[]} list
 * @returns {import('../../common/records.js').Result | null}
 */
export function notedBefore(list, /** @type {View | null} */ V) {
  if (V?.phase !== 'over') return null;
  const key = resultRecord(V).key;
  return list.find((r) => r.game === 'crosstalk/' && r.key === key) || null;
}

// ---------------------------------------------------------------- phases (watching)

function watchingPhase(/** @type {View} */ V) {
  // Joining a team mid-game shows you its words, so the host lets people in. After a game the words
  // are out, so anyone watching picks a team for the next one, and joins it when that starts (rules.js).
  const sees = seesAll(V);
  const join = V.phase === 'over'
    ? V.myAsk
      ? `<div class="watchbar"><span>You’ll join ${TN[V.myAsk]} when the next game starts.</span>
        <button class="btn ghost sm" data-act="watch">Keep watching</button></div>`
      : `<div class="watchbar"><span>You’re watching. Play in the next game:</span>
        ${TEAMS.map((t) => `<button class="btn team sm t${t}" data-act="team" data-team="${t}">Join ${TN[t]}</button>`).join('')}</div>`
    : sees
    ? `<div class="watchbar"><span>The host lets you see both teams’ words, codes and picks, so you’re watching until this game ends. Keep them to yourself!</span></div>`
    : V.myAsk
    ? `<div class="watchbar"><span>${signal()}Waiting for ${esc(nameOf(V, V.host))} to let you into ${TN[V.myAsk]}.</span>
      <button class="btn ghost sm" data-act="watch">Cancel</button></div>`
    : `<div class="watchbar"><span>You’re watching. ${isHost(V) ? 'Join a team to play:' : 'Ask the host to let you join a team:'}</span>
      ${TEAMS.map((t) => `<button class="btn team sm t${t}" data-act="team" data-team="${t}">${isHost(V) ? 'Join' : 'Ask to join'} ${TN[t]}</button>`).join('')}</div>`;
  let body = '';
  if (V.phase === 'clue') {
    // someone seeing everything watches each encryptor's code, and their clues once sent
    const codes = !sees ? '' : TEAMS.map((t) => {
      const T = V.teams[t];
      if (!T.code) return '';
      const sent = T.clues ? `<ul class="rclues">${T.clues.map((c, i) => `<li><b>${esc(T.code[i])}</b>${esc(c)}</li>`).join('')}</ul>` : writtenLine(V, t);
      return `<div class="tx t${t}"><h3><span class="sw"></span>${TN[t]}’s code, for ${esc(nameOf(V, T.enc))}</h3>${ticket(T.code, T.words, true)}${sent}</div>`;
    }).join('');
    // everyone else watching sees how far each encryptor has got
    const progress = sees ? '' : TEAMS.map((t) => writtenLine(V, t)).join('');
    body = `<h2>Encryptors are writing clues</h2>${progress}${clock(V)}${codes}${clueStatus(V)}`;
  } else if (V.phase === 'guess') {
    const tx = TEAMS.map((t) => {
      const T = V.teams[t];
      if (!sees) {
        // everyone else watching guesses both codes for fun: only they see their guesses until the results
        return `<div class="tx t${t}"><h3><span class="sw"></span>${TN[t]}’s clues: your guess at their code</h3>
          ${pickerRows('pred' + t, T.clues, V.myPred?.[t] || null, true)}</div>`;
      }
      // someone seeing everything also sees each team's picks at its own code, under its words
      const picks = (T.myLock ? T.myLock.decode : T.draft?.decode) || null;
      const code = T.code ? `<div class="mycode">Their code is ${ticket(T.code, null, true)}</div>` : '';
      return `<div class="tx t${t}"><h3><span class="sw"></span>${TN[t]}’s clues: their team’s picks</h3>${code}${pickerRows('watch' + t, T.clues, picks, false, T.words, setters(V, T.pickBy?.dec))}</div>`;
    });
    const guessNote = sees ? '' : `<p class="mute">Guess both teams’ codes for fun while they work. Nobody else sees your guesses; the results say who got them right.${predScore(V, V.me) ? ` So far: ${predScore(V, V.me)}.` : ''}</p>`;
    body = `<h2>Teams are cracking codes</h2>${guessNote}${clock(V)}${tx.join('')}${statusLine(V, (X) => [X.locked ? 'locked in' : 'thinking', X.locked])}`;
  } else if (V.phase === 'reveal') body = revealPhase(V);
  else if (V.phase === 'tiebreak') {
    body = `<h2>Tiebreak</h2><p class="mute">${esc(V.reason)} Each team is naming the other team’s words.</p>${settleBar(V)}${statusLine(V, (X) => [X.tbIn ? 'locked in' : 'thinking', X.tbIn])}`;
  } else if (V.phase === 'over') return overPhase(V, join); // the banner first; the choice of team for the next game further down
  return join + body;
}

/**
 * For the host: people watching who asked to join a team mid-game. If someone of the same name could
 * see both teams' words earlier in the game (and left, say, to come back as someone new), the host is
 * told. After a game, nobody asks: people watching pick a team for the next game themselves (overPhase).
 */
function asksBar(/** @type {View} */ V) {
  const asks = (V.asks || []).filter((x) => V.players[x.id]);
  if (!asks.length || V.phase === 'over') return '';
  const same = (a, b) => nameOf(V, a).trim().toLowerCase() === nameOf(V, b).trim().toLowerCase();
  return asks.map((x) => {
    const saw = V.seers.some((s) => s !== x.id && same(s, x.id))
      ? ` <b>Careful: someone called ${esc(nameOf(V, x.id))} could see both teams’ words earlier this game.</b>` : '';
    return `<div class="watchbar ask"><span>${esc(nameOf(V, x.id))} wants to join ${TN[x.team]}. They’ll see that team’s words.${saw}</span>
    <button class="btn team sm t${x.team}" data-act="letin" data-id="${esc(x.id)}" data-ok="1">Let them in</button>
    <button class="btn ghost sm" data-act="letin" data-id="${esc(x.id)}" data-ok="0">No</button></div>`;
  }).join('');
}

const PHASES = { clue: cluePhase, guess: guessPhase, reveal: revealPhase, tiebreak: tiebreakPhase, over: (V) => overPhase(V) };

/**
 * For anyone who said they'd be right back: a reminder at the top, with the way back. If this round's
 * clues are still theirs (nobody else on the team was here to take them), it says so; and if their
 * encryptor is gone too, that they can take the clues over once they're back (rules.js: not while away).
 */
function awayBar(/** @type {View} */ V) {
  if (!V.players[V.me]?.away) return '';
  const k = V.myTeam, T = k ? V.teams[k] : null;
  const writing = V.phase === 'clue' && T && !T.sent;
  const off = writing && T.enc !== V.me ? takeoverState(V, T) : null;
  const note = !writing ? ''
    : T.enc === V.me ? ` Nobody else on ${TN[k]} is here, so this round’s clues are still yours, unless a teammate comes back and takes them over.`
    : off?.offer ? ` ${esc(nameOf(V, T.enc))} ${off.gone}, so once you’re back you can take over this round’s clues.`
    : '';
  const what = k ? 'you won’t be picked to write clues until you’re back' : 'everyone sees an “away” badge by your name until you’re back';
  return `<div class="watchbar awaybar"><span>You’re away: ${what}.${note} ${awayToo(V)} brings you back too.</span>
    <button class="btn sm" id="imback" data-act="away" data-to="0">I’m back</button></div>`;
}

/**
 * For the away reminder (awayBar): what else says you're back (BACK_ON in rules.js), so that a "back in five
 * minutes" in chat doesn't come as a surprise (backNote). Only what you could do at this step: in the tiebreak
 * and after a game, a team's guesses at the other team's words while it still has them to give, and chatting.
 */
function awayToo(/** @type {View} */ V) {
  const T = V.myTeam ? V.teams[V.myTeam] : null;
  if (V.phase === 'lobby' || seesAll(V)) return 'Chatting';
  if (V.phase === 'tiebreak') return T && !T.tbIn ? 'Locking in your team’s guesses or chatting' : 'Chatting';
  if (V.phase === 'over') return T && !V.tbResult && !T.named ? 'Having your team’s go at naming their words, or chatting' : 'Chatting';
  return T ? 'Picking a number, locking in, chatting or writing a clue' : 'Chatting or guessing a code';
}

/**
 * What to tell a player whom the host has just marked as back (rules.js): they had said they'd be right back, then
 * picked a number, locked in, named the other team's words, sent a message or wrote a clue. Or the game had marked
 * them away, with their page out of sight a while, and it's back in sight. As plain text, or null if that didn't
 * just happen. Tapping "I'm back" isn't counted there, so it says nothing: they know. Nor does a first view, after a
 * reload, say.
 */
export function backNote(/** @type {View | null} */ before, /** @type {View | null} */ after) {
  const b = after?.myBack;
  if (!before || !b || before.room !== after.room || before.me !== after.me || b.n <= (before.myBack?.n || 0)) return null;
  if (b.why === 'look') return 'Welcome back. This page was out of sight for a couple of minutes, so the game marked you as away until now.';
  const did = {
    pick: 'you picked a number',
    lock: 'you locked in',
    tb: 'you locked in your team’s guesses',
    name: 'you took your team’s go at naming their words',
    chat: 'you sent a message',
    clue: 'you wrote a clue',
  }[b.why] || 'you joined in';
  return `You’re back: ${did}. Still away? Tap “Be right back” again.`;
}

/** For the host during a game: end it and go back to the waiting room (two clicks). */
const endGameBar = () => `<div class="actions endgame"><button class="btn ghost sm" data-act="endgame">${armed(state.local.arm, 'endgame') ? 'Sure? End this game' : 'End this game'}</button></div>`;

// ---------------------------------------------------------------- boards, chat, side

/** A team's four keys, with every clue given so far listed under its number. */
function board(/** @type {View} */ V, t, mine) {
  const T = V.teams[t];
  const columns = cluesByNumber(T.history);
  const notes = !mine && V.myTeam ? V.teams[V.myTeam].notes : null;
  // after a game, a team's words are out once the other team has had its go at naming them (rules.js)
  const out = V.phase === 'over' && (!!V.tbResult || !!V.teams[OPP[t]].named);
  const namer = V.myTeam ? 'your team has' : `${TN[OPP[t]]} has`;
  const title = mine
    ? `Your words <small>${TN[t]}. ${V.phase !== 'over' ? 'Only your team can see these.' : out ? 'Now revealed to everyone.' : `${TN[OPP[t]]} sees them once they’ve had their go at naming them.`}</small>`
    : `${TN[t]}’s transmissions <small>${!T.words
      ? `Every clue they’ve given, sorted by number.${V.phase === 'over' ? ` Their words show once ${namer} had a go at naming them.` : ''}`
      : V.phase === 'over' ? 'Their words, revealed.' : 'Their words, which the host lets you see.'}</small>`;
  const keys = [0, 1, 2, 3].map((i) => {
    const log = columns[i].map((x) => `<li><span>${esc(x.clue)}</span><small>R${esc(x.r)}</small></li>`).join('') || '<li class="none">No clues yet</li>';
    const word = T.words ? esc(T.words[i]) : notes && notes[i] ? `<span class="guess" title="Your team’s note">${esc(notes[i])}</span>` : '<span class="q">?</span>';
    return `<div class="key"><div class="cap"><b class="n">${i + 1}</b><span class="win">${word}</span></div><ul class="log">${log}</ul></div>`;
  });
  return `<section class="board t${t}"><h2><span class="sw"></span>${title}</h2><div class="keys">${keys.join('')}</div></section>`;
}

/**
 * Which chat channel this player sees and sends to: the one they picked, or
 * else everyone in the waiting room and after a game (to say hi, or "good
 * game"), and their team during one. A game starting or ending goes back to
 * that default. main.js sends with the same answer.
 */
export function chatTab(/** @type {View} */ V, /** @type {Local} */ L) {
  if (!V.myTeam) return 'all';
  const inGame = V.phase !== 'lobby' && V.phase !== 'over';
  if (L.tabInGame !== inGame) {
    L.tabInGame = inGame;
    delete L.tab;
  }
  return L.tab === 'all' || L.tab === 'team' ? L.tab : inGame ? 'team' : 'all';
}

function chat(/** @type {View} */ V, /** @type {Local} */ L) {
  const k = V.myTeam;
  const tab = chatTab(V, L);
  const lists = { team: k ? V.teams[k].chat : [], all: V.chat };
  L.seen = L.seen || {};
  // by message number, not time: a hand-off moves every timestamp onto the new host's clock
  const lastN = (list) => (list.length ? list[list.length - 1].n || 0 : 0);
  const unread = (x) => (x === tab ? 0 : lists[x].filter((m) => (m.n || 0) > (L.seen[x] || 0) && m.from !== V.me).length);
  L.seen[tab] = lastN(lists[tab]);
  const tabButton = (x, label) => {
    const n = unread(x);
    return `<button aria-pressed="${tab === x}" data-act="tab" data-tab="${x}">${label}${n ? `<span class="badge" aria-label="${n} unread">${n}</span>` : ''}</button>`;
  };
  const messages = lists[tab].map((m) => {
    const p = V.players[m.from];
    return `<p class="msg"><b class="${p?.team ? 't' + esc(p.team) : ''}">${markHtml(p?.mark)}${esc(nameOf(V, m.from))}</b> ${esc(m.text)}</p>`;
  }).join('');
  const empty = tab === 'team' ? `Only ${TN[k]} can read this. Talk tactics here.` : 'Everyone in the room can read this.';
  // data-ch: which channel the log shows, so a redraw keeps its scroll position only on the same one (render)
  return `<section class="card chat ${k ? 't' + k : ''}">
    <div class="tabs" role="group" aria-label="Chat channel">${k ? tabButton('team', `${TN[k]} chat`) : ''}${tabButton('all', 'Everyone')}</div>
    <div id="chatlog" class="chatlog" data-ch="${tab}">${messages || `<p class="mute">${empty}</p>`}</div>
    ${reactionsBar()}
    <form id="chatform" class="chatin" autocomplete="off">
      <input id="chatin" type="text" maxlength="240" aria-label="Message" placeholder="${tab === 'team' ? 'Message your team' : 'Message everyone'}" value="${esc(L.chatin || '')}" data-keep>
      <button class="btn sm" type="submit">Send</button></form></section>`;
}

function playersCard(/** @type {View} */ V) {
  const teams = TEAMS.map((t) => `<div class="pteam t${t}"><h4><span class="sw"></span>${TN[t]}</h4>
    <ul class="ppl">${V.teams[t].members.map((id) => playerItem(V, id)).join('') || '<li class="mute">Nobody</li>'}</ul></div>`);
  const watching = V.spectators.length
    ? `<div class="pteam"><h4>Watching</h4><ul class="ppl">${V.spectators.map((id) => playerItem(V, id)).join('')}</ul></div>`
    : '';
  return `<section class="card"><h3 class="ct">Players</h3>${teams.join('')}${watching}</section>`;
}

/** Tonight's scoreboard: games won by each team, and how each player has done. */
function scoreboard(/** @type {View} */ V) {
  const st = V.stats;
  const rows = Object.entries(st.players).filter(([, p]) => p.played || p.clued)
    .sort((a, b) => b[1].won - a[1].won || b[1].decoded - a[1].decoded || a[1].name.localeCompare(b[1].name));
  if (!st.games && !rows.length) return '';
  const tally = [
    `<span class="st tA"><span class="sw"></span>${TN.A} ${esc(st.wins.A)}</span>`,
    `<span class="st tB"><span class="sw"></span>${TN.B} ${esc(st.wins.B)}</span>`,
    st.draws ? `<span class="st">Draws ${esc(st.draws)}</span>` : '',
  ].join('');
  const body = rows.map(([id, p]) => `<tr><td>${esc(V.players[id]?.name || p.name || 'Someone')}</td>
    <td class="n">${esc(p.won)}/${esc(p.played)}</td><td class="n">${esc(p.decoded)}/${esc(p.clued)}</td><td class="n">${esc(p.intercepted)}</td></tr>`).join('');
  const canClear = isHost(V) && (V.phase === 'lobby' || V.phase === 'over');
  return `<section class="card tonight"><h3 class="ct">Tonight <small>${esc(st.games)} game${st.games === 1 ? '' : 's'}</small></h3>
    <p class="tally">${tally}</p>
    ${rows.length ? `<table><thead><tr><th>Player</th><th class="n" title="Games won of games played">Won</th>
      <th class="n" title="Rounds as encryptor where their team decoded the clues">Clues cracked</th>
      <th class="n" title="Rounds as encryptor where the other team intercepted">Intercepted</th></tr></thead><tbody>${body}</tbody></table>` : ''}
    ${canClear ? '<div class="actions"><button class="btn ghost sm" data-act="clearStats">Clear scoreboard</button></div>' : ''}</section>`;
}

const howToBody = (/** @type {View} */ V) => `<ol>
  <li>Each team has four secret words, numbered 1 to 4.</li>
  <li>An encryptor gets a code like 3·1·4 and writes a clue for each of those words, in order. Each round it’s whoever on the team has waited longest: the list of players says who writes next.</li>
  <li>Your team guesses your code. From round 2, you also try to guess the other team’s.</li>
  <li>Guess theirs right: one intercept. Miss your own: one fumble.</li>
  <li>${stakesRule(V)}</li>
  <li>If the rounds run out, or both teams finish in the same round, the score is intercepts minus fumbles. Still tied? Each team names the other team’s four words. If everyone on a team has gone, the host can settle it without them.</li></ol>
  <p class="mute">While an encryptor writes, everyone waiting sees how many of the three clues they’ve written, never the clues themselves.</p>
  <p class="mute">On a keyboard, when guessing: click a clue and type its number, 1 to 4. The next clue is then ready for its number, so 3, 1, 4 puts in a whole code, and Enter locks in.</p>
  <p class="mute">Stepping away? Tap “Be right back” by your name: anyone can, playing or watching. You won’t be picked to write clues until you’re back: tap “I’m back”, or just pick a number, lock in, name the other team’s words, send a message or write a clue. If you’re writing this round’s clues, the job goes to a teammate who’s here. If nobody is, they stay yours until a teammate comes back and takes them over. If the game has been out of sight on your screen for a couple of minutes, you’re marked as away anyway when the next round starts, until you look at it again; and a teammate can take over from an encryptor who hasn’t looked at the game for a couple of minutes.</p>
  <p class="mute">In the waiting room, the host can shuffle the teams, or name two captains who take turns picking the players.</p>
  <p class="mute">People watching can guess both codes each round, just for fun. After the game come the awards: the trickiest clue (one its own team got and the other team put on the wrong number; if several did, the one whose word already had the most clues), the most intercepted encryptor, and everyone’s vote for the best clue. Each team also gets one go at naming the other team’s words, for bragging rights: it doesn’t change who won. A team with nobody here misses its go, so the other team’s words still come out. A strip of the rounds shows the round each intercept and fumble came in, and the round the best clue came from. Then you can replay the game round by round, and share a picture of the result, which has the same strip.</p>`;

/** The rules, in the waiting room. */
const howTo = (/** @type {View} */ V) => `<section class="card howto"><h3 class="ct">How a round works</h3>${howToBody(V)}</section>`;

/** The same during a game, folded away, for anyone who came in late or wants to check. Its id keeps it open or shut across redraws (main.js). */
const howToFolded = (/** @type {View} */ V, /** @type {Local} */ L) =>
  `<details class="card howto" id="gamehelp"${L.helpOpen ? ' open' : ''}><summary class="ct" id="helpsum">How a round works</summary>${howToBody(V)}</details>`;

const prefs = () =>
  `<div class="prefs"><button class="btn ghost sm" data-act="sound" aria-pressed="${soundOn()}">${soundOn() ? 'Sound on' : 'Sound off'}</button></div>`;

/** The tab's title: what's happening, so a glance at the tab says whether it's your move. */
export function pageTitle(/** @type {View | null} */ V) {
  if (!V) return 'Crosstalk';
  const T = V.myTeam ? V.teams[V.myTeam] : null;
  let what = `Round ${V.round}`;
  const P = V.phase === 'lobby' ? V.picking : null;
  if (P && (P.turn === 'A' ? P.capA : P.capB) === V.me) what = 'Your pick';
  else if (V.phase === 'lobby') what = 'Waiting room';
  else if (V.phase === 'over') what = 'Game over';
  else if (V.phase === 'tiebreak') what = 'Tiebreak';
  else if (V.phase === 'clue' && T && T.enc === V.me && !T.sent) what = 'Write your clues';
  else if (V.phase === 'reveal') what = `Round ${V.round} results`;
  return `${what} · Crosstalk`;
}

// ---------------------------------------------------------------- render

const held = holdWhileBusy(() => render());

/**
 * Clears the clue fields once they no longer go with the code on screen: the job came back to this
 * player in the same round with a fresh code (passed on, then back), or they stopped writing clues.
 * Clues typed for another code mustn't show, nor be sent when the clock runs out (main.js).
 */
export function forgetOldClues(/** @type {View} */ V, /** @type {Local} */ L) {
  const T = V.myTeam ? V.teams[V.myTeam] : null;
  const code = V.phase === 'clue' && T && T.enc === V.me && !T.sent && T.code ? `${V.gameNo}:${V.round}:${T.code.join('')}` : null;
  if (Object.hasOwn(L, 'cluesFor') && L.cluesFor !== code) {
    for (const i of [0, 1, 2]) delete L['clue' + i];
    L.autoSent = null;
  }
  L.cluesFor = code;
}

/**
 * Where the chat log scrolls to after a redraw. `was` is how it was before ({ ch, top, atBottom }), or
 * null. Someone who scrolled up to read earlier messages stays there; otherwise (at the latest
 * messages, or on another channel now) it goes to the bottom, so new messages show.
 * @param {{ ch: string | undefined, top: number, atBottom: boolean } | null} was
 * @param {{ dataset: DOMStringMap, scrollHeight: number }} log the chat log now
 */
export const chatScrollTop = (was, log) => (was && !was.atBottom && was.ch === log.dataset.ch ? was.top : log.scrollHeight);

/**
 * Where focus goes when the control that had it went away, or can't be pressed any more, in a redraw (`key`,
 * from rememberFocus). Never somewhere a second Enter (or one held down) would do what can't be undone:
 * - A clue row or the Lock in button, gone as the team locked in: the lock bar's "Locked in" (`lockBar`:
 *   it's on screen), not Unlock beside it, which would take the answers back.
 * - The replay's ‹ or ›, turned off at the first or last round: the round it now shows, not a button of
 *   the naming form below it.
 * - A captain's pick, or naming the captains: the picking box, not "Stop picking"; once the picking is
 *   over, the host's choice of captains.
 * - "I'm back" at the top, gone with the reminder: your own Be right back button, not Lock in or Send clues.
 * Otherwise, the panel's next button along (Lock in → Unlock, say).
 */
export function focusAfter(key, lockBar) {
  const k = key || '';
  if (lockBar && /^#row-|\[data-act="lock"\]/.test(k)) return '#lockprog';
  if (/\[data-act="replay"\]/.test(k)) return '#game .rpnav [aria-pressed="true"]';
  if (k === '#capgo' || /\[data-act="(?:choose|captains)"\]/.test(k)) return '#picking, #capA';
  if (k === '#imback') return '#brb';
  return '#game .panel .actions button:not([disabled])';
}

export function render() {
  const V = state.view, L = state.local;
  const landing = $('#landing'), game = $('#game'), foot = $('#foot');

  if (!V) {
    landing.hidden = false;
    foot.hidden = false;
    game.hidden = true;
    game.innerHTML = '';
    const s = $('#lstatus');
    s.textContent = state.status;
    s.hidden = !state.status;
    return;
  }
  if (!game.hidden && held()) return; // a dropdown is open, or a word is being typed: catch up after
  landing.hidden = true;
  foot.hidden = true;
  game.hidden = false;

  if (L.round !== V.round) {
    L.round = V.round;
    for (const id of ROUND_INPUTS) delete L[id];
    L.autoSent = null;
  }
  if (L.gameNo !== V.gameNo) {
    L.gameNo = V.gameNo;
    for (const id of GAME_INPUTS) delete L[id];
  }
  forgetOldClues(V, L);

  // Remember focus, cursor and chat scroll so the rebuild doesn't disturb typing or reading.
  const focus = rememberFocus();
  const log = $('#chatlog');
  const chatWas = log ? { ch: log.dataset.ch, top: log.scrollTop, atBottom: log.scrollHeight - log.scrollTop - log.clientHeight < 60 } : null;

  // Animate the panel when the step changes, not on every update, and let a rebuild part way through
  // carry the animation on rather than cut it short (fresh() in dom.js).
  const step = `${V.phase}:${V.round}:${V.myTeam}`;
  const arrive = fresh(L, 'step', step, { ms: 2000, first: true });

  const k = V.myTeam;
  let main;
  if (V.phase === 'lobby') main = lobby(V, L);
  else if (!k) main = watchingPhase(V);
  else main = (PHASES[V.phase] || (() => ''))(V, L);
  if (V.phase !== 'lobby') main = asksBar(V) + main;
  main = awayBar(V) + main;
  if (isHost(V) && V.phase !== 'lobby' && V.phase !== 'over') main += endGameBar();
  let boards = '';
  if (V.phase !== 'lobby') boards = k ? board(V, k, true) + board(V, OPP[k], false) : board(V, 'A', false) + board(V, 'B', false);
  const showScores = V.phase === 'lobby' || V.phase === 'over';
  const help = V.phase === 'lobby' ? howTo(V) : V.phase === 'over' ? '' : howToFolded(V, L);
  const side = chat(V, L) + (V.phase === 'lobby' ? '' : playersCard(V)) + help + (showScores ? scoreboard(V) : '') + prefs();

  game.innerHTML = `${header(V, L)}<main class="wrap">
    <div class="mainc"><section class="panel ${k ? 't' + k : ''}${arrive ? ' arrive' : ''}"${arrive ? arrive.style : ''}>${main}</section>${boards}</div>
    <aside class="side">${side}</aside></main>`;

  restoreFocus(focus, focusAfter(focus?.key, !!$('#lockprog')));
  // The encryptor's clue form just appeared: start them in the first clue, unless they're typing elsewhere.
  const first = $('#clue0');
  if (!first) L.cluesFocused = null; // so the next clue form, even a new game's round 1, starts in its first clue too
  else if (L.cluesFocused !== step) {
    L.cluesFocused = step;
    const typing = document.activeElement?.matches?.('input[type=text], textarea');
    if (!typing) first.focus({ preventScroll: true }); // without scrolling the step's heading out of sight
  }
  // a round's results (and a game's end, and what comes after it) are read out in full, not just their heading
  announce(spokenNews(V, L) || $('#game .panel h2')?.textContent);
  const newLog = $('#chatlog');
  if (newLog) newLog.scrollTop = chatScrollTop(chatWas, newLog);
}
