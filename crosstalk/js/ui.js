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
import { armed, inviteBox, signal, confetti } from '../../common/page.js';
import { reactionsBar } from '../../common/chat.js';
import { markHtml, myMarkButton } from '../../common/profile.js';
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
    'stakes', 'unused', 'right', 'tried', 'gameNo', 'takeoverIn', 'awayIn'],
  oneOf: { myTeam: TEAMS, team: TEAMS, myAsk: TEAMS, winner: TEAMS, phase: ['lobby', 'clue', 'guess', 'reveal', 'tiebreak', 'over'], after: ['next', 'tiebreak', 'over'], clockFrom: CLOCK_FROM },
  text: ['room', 'host', 'me', 'id', 'name', 'spectators', 'seers', 'members', 'enc', 'words', 'clues', 'notes', 'guess', 'packs', 'custom', 'reason', 'from', 'text',
    'readyBy', 'nudgeBy', 'by', 'dec', 'icp', 'tbLast', 'mark', 'clue', 'myVote'],
  flags: ['online', 'sent', 'locked', 'decOk', 'icpOk', 'late', 'tbIn', 'm', 'typo', 'ready', 'pause', 'okA', 'okB', 'held'],
  maps: ['players', 'teams', 'result', 'tbResult'],
  groups: ['settings', 'stats', 'wins', 'chat', 'history', 'draft', 'pickBy', 'myLock', 'tb', 'asks', 'myPred', 'predRound', 'predTally', 'votes', 'gone'],
};
/** Cleans a view from the host before anything is drawn from it. */
export const cleanView = (view) => coerceView(view, VIEW_SHAPE);

// Inputs whose unsent text is cleared when a new round starts.
const ROUND_INPUTS = ['clue0', 'clue1', 'clue2', 'tb0', 'tb1', 'tb2', 'tb3'];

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
 * each team's words with every clue given for them.
 */
export function recapText(/** @type {View} */ V) {
  const lines = [`Crosstalk, room ${V.room}: ${V.winner ? `${TN[V.winner]} wins!` : 'it’s a draw.'} ${V.reason}`.trim()];
  for (const t of TEAMS) {
    const T = V.teams[t];
    const who = T.members.map((id) => nameOf(V, id)).join(', ');
    const columns = cluesByNumber(T.history);
    lines.push('', `${TN[t]}’s words${who ? ` (${who})` : ''}:`);
    (T.words || []).forEach((w, i) => lines.push(`${i + 1}. ${w}: ${columns[i].map((x) => `${x.clue} (round ${x.r})`).join(', ') || 'no clues'}`));
  }
  return lines.join('\n');
}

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

function ticket(code, words, small = false) {
  const digits = code.map((d) => `<div class="dig"><b>${esc(d)}</b>${words ? `<span>${esc(words[d - 1])}</span>` : ''}</div>`);
  return `<div class="ticket${small ? ' sm' : ''}">${digits.join('')}</div>`;
}

function playerItem(/** @type {View} */ V, id) {
  const p = V.players[id];
  if (!p) return '';
  const t = V.teams[p.team];
  const encrypting = t && ['clue', 'guess', 'reveal'].includes(V.phase) && t.enc === id;
  const canRemove = isHost(V) && id !== V.me && (V.phase === 'lobby' || !p.online || !p.team);
  const canHost = isHost(V) && id !== V.me && p.online;
  // the host picks a team's encryptor while its clues are still to come
  const canEnc = isHost(V) && V.phase === 'clue' && !!t && !t.sent && t.enc !== id && p.online;
  const sees = V.seers.includes(id);
  // and can let someone watching see both teams' secrets for the rest of the game
  const canSee = isHost(V) && !p.team && !sees && ['clue', 'guess', 'reveal', 'tiebreak'].includes(V.phase);
  const sure = (what) => armed(state.local.arm, what + ':' + id);
  const actions = [
    canSee ? `<button class="x" data-act="seer" data-id="${esc(id)}" title="Let ${esc(p.name)} see both teams’ words, codes and picks until this game ends. They can’t join a team until then">${sure('seer') ? 'Sure? Show everything' : 'Show everything'}</button>` : '',
    canEnc ? `<button class="x" data-act="encryptor" data-id="${esc(id)}" title="Make ${esc(p.name)} ${TN[p.team]}’s encryptor this round, with a new code">${sure('encryptor') ? 'Sure? Make encryptor' : 'Make encryptor'}</button>` : '',
    canHost ? `<button class="x" data-act="handoff" data-id="${esc(id)}" title="Move the game to ${esc(p.name)}’s browser">${sure('handoff') ? 'Sure? Make host' : 'Make host'}</button>` : '',
    canRemove ? `<button class="x" data-act="kick" data-id="${esc(id)}" title="Remove ${esc(p.name)} from the room">${sure('kick') ? 'Sure? Remove' : 'Remove'}</button>` : '',
  ].join('');
  // in the waiting room, your own symbol is a button that lets you pick another (setup.js opens the picker)
  const mark = id === V.me && V.phase === 'lobby' ? myMarkButton(p.mark) : markHtml(p.mark);
  return `<li>
    <i class="dot${p.online ? ' on' : ''}" title="${p.online ? 'Online' : 'Offline'}"></i>
    <span class="who"><span class="pn">${mark}${esc(p.name)}</span>
      ${id === V.me ? '<em>you</em>' : ''}${id === V.host ? '<em>host</em>' : ''}
      ${encrypting ? '<em class="enc">encryptor</em>' : ''}${sees ? '<em class="seer" title="The host lets them see both teams’ words this game">sees all</em>' : ''}${p.online ? '' : '<em>offline</em>'}</span>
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
  const column = (t) => {
    const m = V.teams[t].members;
    return `<div class="tcol t${t}">
      <h3><span class="sw"></span>${TN[t]}<small>${m.length} player${m.length === 1 ? '' : 's'}</small></h3>
      <ul class="ppl">${m.map((id) => playerItem(V, id)).join('') || '<li class="mute">Nobody yet</li>'}</ul>
      ${V.myTeam === t ? `<p class="here">You’re on ${TN[t]}</p>` : `<button class="btn team" data-act="team" data-team="${t}">Join ${TN[t]}</button>`}
    </div>`;
  };
  // someone watching can change their symbol here too, as a player does in their team's list
  const watchers = V.spectators.map((id) => (id === V.me
    ? `<span class="pn">${myMarkButton(V.players[id]?.mark)}${esc(nameOf(V, id))} (you)</span>`
    : `<span class="pn">${nameHtml(V, id)}</span>`)).join(', ');
  const watchRow = `<div class="watchers"><b>Watching:</b> ${watchers || '<span class="mute">nobody</span>'}
    ${V.myTeam ? '<button class="btn ghost sm" data-act="watch">Watch instead</button>' : ''}</div>`;
  const ready = TEAMS.every((t) => V.teams[t].members.filter((id) => V.players[id]?.online).length >= 2);
  const hostControls = `<button class="btn" data-act="start" ${ready ? '' : 'disabled'}>Start game</button>
    <button class="btn ghost" data-act="shuffle">Shuffle teams</button>
    ${ready ? '' : '<span class="mute">Each team needs two players online.</span>'}`;
  return `<div class="lobby-top">
      <div style="flex:1 1 280px"><h2>Waiting room</h2>
        ${isHost(V)
    ? `<p class="mute">Friends open this page, enter their name and the room code, then pick a team. You need at least two players per team. Anyone else can watch.</p>
        <p class="mute">Keep this tab open: your browser is running the game for everyone. If you need to go, click Leave and the game moves to another player’s browser.</p>`
    : `<p class="mute">You’re in. ${V.myTeam ? `You’re on ${TN[V.myTeam]}.` : 'Pick a team,'} ${V.myTeam ? 'Now' : 'then'} wait for ${esc(nameOf(V, V.host))} to start. Each team needs at least two players; anyone else can watch.</p>`}</div>
      ${inviteBox(V.room, state.local.qr)}
    </div>
    <div class="tcols">${column('A')}${column('B')}</div>${watchRow}
    ${settingsPanel(V, L)}
    <div class="actions">${isHost(V) ? hostControls : `<p class="mute">${signal()}Waiting for ${esc(nameOf(V, V.host))} to start the game.</p>`}</div>
    ${isHost(V) ? moveRoomBox('crosstalk/', L.arm) : ''}`;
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
  const status = statusLine(V, (X) => [X.sent ? 'clues sent' : 'writing clues', X.sent]);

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
      ${O.sent ? '' : nudgeButton(V, o)}${clock(V)}<div class="tx t${k}">${rows.join('')}</div>${status}${intelBox(V)}`;
  }

  // An encryptor who dropped out: a teammate can take over once they've been gone a little while
  // (rules.js), so a blip doesn't count. Until then, how long is left, counting down.
  const away = T.takeoverIn != null;
  const wait = waitSecs(T.takeoverIn);
  const takeover = !away ? ''
    : `<div class="actions"><span class="bad">${esc(nameOf(V, T.enc))} is offline.</span>${wait
      ? `<span class="mute">You can take over as encryptor in ${wait} s, if they’re not back by then.</span>`
      : `<button class="btn team t${k}" data-act="takeover">Take over as encryptor</button>`}</div>`;
  return `<h2>${esc(nameOf(V, T.enc))} is writing your clues</h2>
    <p class="wait mute">${signal()}They’re looking at your team’s secret code. Work on your notes about ${TN[o]}’s words while you wait.</p>
    ${away ? '' : nudgeButton(V, k)}${clock(V)}${takeover}
    ${status}${intelBox(V)}`;
}

/**
 * The other team's clues so far, sorted by number, each with your team's
 * shared note on what that word might be. Notes save as you type.
 */
function intel(/** @type {View} */ V, tiebreak = false) {
  const k = V.myTeam, o = OPP[k];
  const notes = V.teams[k].notes || ['', '', '', ''];
  const L = state.local;
  const columns = cluesByNumber(V.teams[o].history);
  const keys = [0, 1, 2, 3].map((i) => {
    const log = columns[i].map((x) => `<li><span>${esc(x.clue)}</span><small>R${esc(x.r)}</small></li>`).join('') || '<li class="none">No clues yet</li>';
    return `<div class="ikey"><label class="ihead" for="${tiebreak ? 'tb' : 'note'}${i}"><b class="n">${i + 1}</b><span class="sr">${TN[o]}’s word ${i + 1}: your team’s guess</span></label>
      ${tiebreak
        ? `<input id="tb${i}" type="text" maxlength="30" data-keep value="${esc(L['tb' + i] ?? V.teams[k].tbLast?.[i] ?? notes[i])}" placeholder="Their word" autocomplete="off">`
        : `<input id="note${i}" type="text" maxlength="${NOTE_MAX}" data-note="${i}" data-live value="${esc(notes[i])}" placeholder="Their word?" autocomplete="off">`}
      <ul class="log">${log}</ul></div>`;
  });
  const none = columns.every((c) => !c.length);
  const help = tiebreak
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

  const decodeNote = !iAmEncryptor
    ? 'Which of your words does each clue point to? Your teammates see your picks live.'
    : alone
      ? 'Your teammates are all offline, so you decode and lock in for your team this round.'
      : soloLeft
        ? `Your teammates just dropped out. If they’re not back in about ${Math.ceil(soloLeft / 1000)} seconds, you can decode and lock in for your team.`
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
    : `<button class="btn team t${k}" data-act="lock">Lock in<span class="wide"> our answers</span></button>`;
  // On phones this row sticks to the bottom of the screen (styles.css), with a way to team chat.
  const unread = teamUnread(V, L);
  const toChat = `<button class="btn ghost sm tochat" data-act="tochat" aria-label="Team chat${unread ? `, ${unread} unread` : ''}">💬${unread ? `<span class="badge">${unread}</span>` : ''}</button>`;
  const progress = locked ? 'Locked in' : `${needed - missing} of ${needed} picked`;
  const lockedBy = locked?.by ? `${locked.by === V.me ? 'You' : esc(nameOf(V, locked.by))} locked in your answers. ` : '';
  return `<h2>${locked ? 'Locked in' : 'Crack the codes'}</h2>
    <p class="mute">${locked ? `${signal()}${lockedBy}Waiting for ${TN[o]} to lock in.` : !decides
      ? 'You can help intercept, but your teammates decide when to lock in.'
      : alone ? 'Your teammates are offline, so lock in when you’re ready.' : 'Talk it over in team chat, then anyone on your team except the encryptor can lock in.'}</p>
    ${clock(V)}
    ${iAmEncryptor && T.code ? `<div class="mycode">Your code was ${ticket(T.code)}</div>` : ''}
    ${decode}${intercept}
    ${!decides ? '' : `<div class="actions lockbar"><span class="prog" id="lockprog" tabindex="-1">${progress}</span>${locked
      ? '<button class="btn ghost" data-act="unlock">Unlock to change</button>'
      : lockButton}${toChat}</div>`}
    ${statusLine(V, (X) => [X.locked ? 'locked in' : 'thinking', X.locked])}`;
}

function resultCard(/** @type {View} */ V, t) {
  const r = V.result[t], o = OPP[t], words = V.teams[t].words;
  const clues = r.clues.map((c, i) => `<li><b>${esc(r.code[i])}</b>${esc(c)}${words ? ` <small>(${esc(words[r.code[i] - 1])})</small>` : ''}</li>`);
  const late = r.late ? ' Time ran out.' : '';
  // an encryptor out of time with nothing typed sends only blanks: say so, rather than what the team picked for them
  const blank = r.clues.every((c) => c === TIMEOUT_CLUE);
  const decoded = r.decOk ? `✓ ${TN[t]} decoded it.`
    : blank ? '✗ No clues were sent in time. One fumble.'
    : `✗${late} ${TN[t]} guessed ${codeText(r.decode)}. One fumble.`;
  // The intercept is marked for whoever reads it: good news for the other team is bad news for this
  // one. Someone on the team that tried to intercept sees their own success as a ✓, and their miss as a ✗.
  const good = V.myTeam === o ? r.icpOk : !r.icpOk;
  const intercepted = !r.intercept
    ? `${TN[o]} couldn’t intercept in round 1.`
    : `${good ? '✓' : '✗'} ${r.icpOk ? `${TN[o]} intercepted it! One intercept for ${TN[o]}.` : `${TN[o]} guessed ${codeText(r.intercept)} and missed.`}`;
  return `<div class="res t${t}"><h3>${TN[t]}’s code<small>Clues by ${esc(nameOf(V, r.enc))}</small></h3>
    ${ticket(r.code, null, true)}<ul class="rclues">${clues.join('')}</ul>
    <p class="${r.decOk ? 'ok' : 'bad'}">${decoded}</p>
    <p class="${r.intercept ? (good ? 'ok' : 'bad') : 'mute'}">${intercepted}</p></div>`;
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
  return `<h2>Round ${V.round} results</h2>
    <div class="results">${order.map((t) => resultCard(V, t)).join('')}</div>
    ${V.reason ? `<p class="verdict">${esc(V.reason)}</p>` : ''}
    ${predictions(V)}${moveOn}`;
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
    <form id="tbform" class="tx t${o}" autocomplete="off">${intel(V, true)}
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
  const words = (t) => V.teams[t].words || [];
  const trickText = trick
    ? `“${esc(trick.clue)}” by ${nameHtml(V, trick.enc)} for ${esc(words(trick.t)[trick.d - 1] || trick.d)} (${TN[trick.t]}, round ${esc(trick.r)}). ${TN[OPP[trick.t]]} put it on ${esc(trick.guess)}.`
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
      const about = `${TN[t]}, round ${h.r}, for ${words(t)[h.code[i] - 1] || h.code[i]}${n ? `, ${n} vote${n === 1 ? '' : 's'}` : ''}${own ? ' (your clue)' : ''}`;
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
    ${rows ? `<h3>Vote for the best clue</h3><p class="note">One vote each. Tap another clue to move yours, or tap yours again to take it back.</p>
    <div class="votes">${rows}</div>${leading}` : ''}</section>`;
}

/** The end of a game. `next`: for someone watching, a choice of team for the next game, above the buttons that start it. */
function overPhase(/** @type {View} */ V, next = '') {
  const w = V.winner, r = V.tbResult;
  const tiebreak = !r ? '' : `<div class="results">${TEAMS.map((t) => {
    const o = OPP[t], guess = V.teams[t].tb?.guess || [];
    const items = V.teams[o].words.map((x, i) => `<li class="${r[t].m[i] ? 'ok' : 'bad'}">${esc(guess[i] || '—')} <span class="mute">(${esc(x)})</span>${r[t].typo?.[i] ? ' <small class="near">close enough</small>' : ''}</li>`);
    return `<div class="tbres t${t}"><h3>${TN[t]} named ${esc(r[t].n)} of 4</h3><ul>${items.join('')}</ul></div>`;
  }).join('')}</div>`;
  const k = V.myTeam;
  const you = w && k ? `<p class="you">${k === w ? 'You won!' : 'You lost.'}</p>` : '';
  // for the host, beside the buttons that start the next game: who's joining a team for it
  const picked = isHost(V) ? (V.asks || []).filter((x) => V.players[x.id]).map((x) => `${esc(nameOf(V, x.id))} joins ${TN[x.team]} when the next game starts.`).join(' ') : '';
  return `<div class="banner ${w ? 't' + esc(w) : ''}">${w && k === w ? confetti() : ''}<h2>${w ? `${TN[w]} wins!` : 'It’s a draw'}</h2>${you}<p>${esc(V.reason)}</p></div>${tiebreak}
    ${awards(V)}
    <p class="mute" style="margin-top:14px">Both teams’ words are now revealed on the boards below.</p>
    <details class="recap" id="recap"${state.local.recapOpen === V.gameNo ? ' open' : ''}><summary id="recapsum">The whole game as text</summary><pre>${esc(recapText(V))}</pre></details>
    <div class="actions"><button class="btn ghost" data-act="recap">Copy the game recap</button><span class="mute">To paste into a group chat.</span></div>
    ${next}${picked ? `<p class="mute">${picked}</p>` : ''}<div class="actions">${isHost(V)
    ? `<button class="btn" data-act="again">Play again</button><button class="btn ghost" data-act="again" data-shuffle="1">Shuffle teams and play again</button>
      <button class="btn ghost" data-act="reset">Back to the waiting room</button>`
    : `<p class="mute">${esc(nameOf(V, V.host))} can start the next game.</p>`}</div>
    ${isHost(V) ? moveRoomBox('crosstalk/', state.local.arm) : ''}`;
}

/**
 * A finished game, for this browser's record of past games (common/records.js; the home page
 * lists them). The room code, the game's number in the room and both teams' words (everyone sees
 * them once a game is over) name it: the same on a reload or a hand-off, and different for the
 * next game, or for another night's room that happens to get the same code.
 * For the night's summary it also names the winners and the game's best clue (clueHighlight).
 * @returns {import('../../common/records.js').Result}
 */
export function resultRecord(/** @type {View} */ V) {
  const words = TEAMS.map((t) => (V.teams[t].words || []).join(',')).join('|');
  const k = V.myTeam, w = V.winner;
  const names = (t) => V.teams[t].members.map((id) => V.players[id]?.name).filter(Boolean);
  const highlight = clueHighlight(V);
  return {
    game: 'crosstalk/',
    key: `${V.room}:${V.gameNo}:${words}`,
    room: V.room,
    outcome: !k ? 'watched' : !w ? 'draw' : k === w ? 'won' : 'lost',
    summary: `${w ? `${TN[w]} won.` : 'A draw.'} ${V.reason}`.trim(),
    players: TEAMS.flatMap(names),
    winners: w ? names(w) : [],
    ...(highlight ? { highlight } : {}),
  };
}

/**
 * The game's clue worth retelling, for the night's summary, as one plain line: “orbit” by Cy, for
 * railway. The one leading the best-clue vote, sized by its votes (a tie goes to the same clue on
 * every screen: the vote's order comes from the host); before anyone votes, the trickiest clue, size 0.
 * Null if there's neither.
 * @returns {import('../../common/records.js').Highlight | null}
 */
export function clueHighlight(/** @type {View} */ V) {
  const line = (text, enc, t, d) => {
    const word = V.teams[t].words?.[d - 1];
    return `“${text}” by ${nameOf(V, enc)}${word ? `, for ${word}` : ''}`;
  };
  const top = V.votes?.[0];
  const best = top ? findClue(V, top.clue) : null;
  if (best) {
    const h = V.teams[best.team].history.find((x) => x.r === best.r);
    return { kind: 'clue', text: line(best.text, best.enc, best.team, h?.code[best.i]), size: top.n };
  }
  const trick = trickiestClue(V);
  return trick ? { kind: 'clue', text: line(trick.clue, trick.enc, trick.t, trick.d), size: 0 } : null;
}

/**
 * The record to note again, or null. `noted` is the finished game this tab noted when it saw it end
 * (main.js); while that game's result is up, the best-clue vote can change its highlight (another clue
 * leads, or the leader gains a vote), and the night's summary should have the latest. A tab that
 * didn't see the game end noted nothing, so it has nothing to note again.
 * @param {import('../../common/records.js').Result | null} noted
 */
export function resultAgain(noted, /** @type {View | null} */ V) {
  if (!noted || V?.phase !== 'over') return null;
  const r = resultRecord(V);
  return r.key === noted.key && JSON.stringify(r.highlight) !== JSON.stringify(noted.highlight) ? r : null;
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
      const sent = T.clues ? `<ul class="rclues">${T.clues.map((c, i) => `<li><b>${esc(T.code[i])}</b>${esc(c)}</li>`).join('')}</ul>` : `<p class="note">${signal()}${esc(nameOf(V, T.enc))} is writing clues.</p>`;
      return `<div class="tx t${t}"><h3><span class="sw"></span>${TN[t]}’s code, for ${esc(nameOf(V, T.enc))}</h3>${ticket(T.code, T.words, true)}${sent}</div>`;
    }).join('');
    body = `<h2>Encryptors are writing clues</h2>${clock(V)}${codes}${statusLine(V, (X) => [X.sent ? 'clues sent' : 'writing clues', X.sent])}`;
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

/** For the host during a game: end it and go back to the waiting room (two clicks). */
const endGameBar = () => `<div class="actions endgame"><button class="btn ghost sm" data-act="endgame">${armed(state.local.arm, 'endgame') ? 'Sure? End this game' : 'End this game'}</button></div>`;

// ---------------------------------------------------------------- boards, chat, side

/** A team's four keys, with every clue given so far listed under its number. */
function board(/** @type {View} */ V, t, mine) {
  const T = V.teams[t];
  const columns = cluesByNumber(T.history);
  const notes = !mine && V.myTeam ? V.teams[V.myTeam].notes : null;
  const title = mine
    ? `Your words <small>${TN[t]}. ${V.phase === 'over' ? 'Now revealed to everyone.' : 'Only your team can see these.'}</small>`
    : `${TN[t]}’s transmissions <small>${!T.words ? 'Every clue they’ve given, sorted by number.' : V.phase === 'over' ? 'Their words, revealed.' : 'Their words, which the host lets you see.'}</small>`;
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
  <li>An encryptor gets a code like 3·1·4 and writes a clue for each of those words, in order.</li>
  <li>Your team guesses your code. From round 2, you also try to guess the other team’s.</li>
  <li>Guess theirs right: one intercept. Miss your own: one fumble.</li>
  <li>${stakesRule(V)}</li>
  <li>If the rounds run out, or both teams finish in the same round, the score is intercepts minus fumbles. Still tied? Each team names the other team’s four words. If everyone on a team has gone, the host can settle it without them.</li></ol>
  <p class="mute">On a keyboard, when guessing: click a clue and type its number, 1 to 4. The next clue is then ready for its number, so 3, 1, 4 puts in a whole code, and Enter locks in.</p>
  <p class="mute">People watching can guess both codes each round, just for fun. After the game come the awards: the trickiest clue (one its own team got and the other team put on the wrong number; if several did, the one whose word already had the most clues), the most intercepted encryptor, and everyone’s vote for the best clue.</p>`;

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
  if (V.phase === 'lobby') what = 'Waiting room';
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
 * Where focus goes when the control that had it went away in a redraw (`key`, from rememberFocus). A
 * clue row or the Lock in button, gone as the team locked in, hands it to the lock bar's "Locked in"
 * (`lockBar`: it's on screen), not to Unlock beside it, where a second Enter (or one held down) would
 * take the answers back. Otherwise, the panel's next button along (Lock in → Unlock, say).
 */
export const focusAfter = (key, lockBar) =>
  (lockBar && /^#row-|\[data-act="lock"\]/.test(key || '') ? '#lockprog' : '#game .panel .actions button:not([disabled])');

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
  announce($('#game .panel h2')?.textContent);
  const newLog = $('#chatlog');
  if (newLog) newLog.scrollTop = chatScrollTop(chatWas, newLog);
}
