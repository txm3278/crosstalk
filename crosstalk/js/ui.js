// Rendering. render() rebuilds the game screen from state.view (what this
// player may see, made by viewFor in rules.js) and keeps typing, focus and the
// chat scroll position intact across rebuilds.
//
// Anything that came from another player (names, clues, chat, words) is
// passed through esc() before it goes into HTML.
import { TEAMS, OPP, TEAM_NAMES as TN, WIN_TOKENS, INTERCEPT_FROM, ROUND_CHOICES, TIMER_CHOICES, CLOCK_FROM, ADD_TIME, NOTE_MAX, clueProblem } from './rules.js';
import { PACKS } from './words.js';
import { soundOn } from '../../common/sound.js';
import { rememberFocus, restoreFocus, announce, holdWhileBusy, coerceView, esc, fresh } from '../../common/dom.js';
import { armed, inviteBox, signal, confetti } from '../../common/page.js';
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
    'timer', 'customCount', 'poolSize', 'games', 'draws', 'won', 'played', 'clued', 'decoded', 'intercepted', 'A', 'B', 'soloIn', 'nudges', 'pausedLeft'],
  oneOf: { myTeam: TEAMS, team: TEAMS, myAsk: TEAMS, winner: TEAMS, phase: ['lobby', 'clue', 'guess', 'reveal', 'tiebreak', 'over'], after: ['next', 'tiebreak', 'over'], clockFrom: CLOCK_FROM },
  text: ['room', 'host', 'me', 'id', 'name', 'spectators', 'seers', 'members', 'enc', 'words', 'clues', 'notes', 'guess', 'packs', 'custom', 'reason', 'from', 'text',
    'readyBy', 'nudgeBy', 'by', 'dec', 'icp', 'tbLast'],
  flags: ['online', 'sent', 'locked', 'decOk', 'icpOk', 'late', 'tbIn', 'm', 'typo', 'ready', 'pause'],
  maps: ['players', 'teams', 'result', 'tbResult'],
  groups: ['settings', 'stats', 'wins', 'chat', 'history', 'draft', 'pickBy', 'myLock', 'tb', 'asks'],
};
/** Cleans a view from the host before anything is drawn from it. */
export const cleanView = (view) => coerceView(view, VIEW_SHAPE);

// Inputs whose unsent text is cleared when a new round starts.
const ROUND_INPUTS = ['clue0', 'clue1', 'clue2', 'tb0', 'tb1', 'tb2', 'tb3'];

// ---------------------------------------------------------------- small pieces

const nameOf = (/** @type {View} */ V, id) => V.players[id]?.name || 'Someone';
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

/** Seconds as m:ss. */
export const clockText = (secs) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

/** Token pips; ones gained since `before` get a pop animation. */
const pips = (n, cls, before) =>
  `<span class="pips">${Array.from({ length: WIN_TOKENS }, (_, i) =>
    `<i class="${i < n ? cls : ''}${i < n && i >= before ? ' new' : ''}"></i>`).join('')}</span>`;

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
  return `<li>
    <i class="dot${p.online ? ' on' : ''}" title="${p.online ? 'Online' : 'Offline'}"></i>
    <span class="who"><span class="pn">${esc(p.name)}</span>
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
  if (V.pausedLeft != null) {
    const secs = Math.ceil(V.pausedLeft / 1000);
    return `<p class="clock paused" role="timer">The host paused the clock with <b>${clockText(secs)}</b> left
      ${host ? `<span class="clockctl"><button class="btn sm" data-act="clock" data-op="resume">Resume</button>${add}</span>` : ''}</p>`;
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
    return `<div class="score t${t}${mine ? ' mine' : ''}${late}"${f ? f.style : ''}><span class="sw"></span><b>${TN[t]}${mine ? ' (you)' : ''}</b>
      <span class="tok" title="Intercepts: ${esc(T.intercepts)} of ${WIN_TOKENS}">${pips(T.intercepts, 'i', wasI)}<small>intercepts</small></span>
      <span class="tok" title="Fumbles: ${esc(T.fumbles)} of ${WIN_TOKENS}">${pips(T.fumbles, 'f', wasF)}<small>fumbles</small></span></div>`;
  };
  const round = { lobby: 'Waiting room', over: 'Game over', tiebreak: 'Tiebreak' }[V.phase] || roundLabel(V);
  const leaveArmed = armed(L.arm, 'leave');
  return `<header class="bar"><span class="brand">Crosstalk</span>
    <div class="scores">${score('A')}${score('B')}</div>
    <div class="meta"><span class="round">${round}${V.myTeam ? '' : ' · watching'}</span>
      <button class="chip" data-act="copy" title="Copy the invite">Room <b>${esc(V.room)}</b></button>
      <button class="btn ghost sm" data-act="leave">${leaveArmed ? 'Sure? Leave' : 'Leave'}</button></div>
    <span class="rm">${round}${V.myTeam ? '' : ' · watching'}</span></header>
    ${state.status ? `<div class="net" role="status">${esc(state.status)}</div>` : ''}`;
}

// ---------------------------------------------------------------- lobby

function settingsPanel(/** @type {View} */ V, /** @type {Local} */ L) {
  const S = V.settings;
  if (!isHost(V)) {
    const packs = S.packs.map((id) => PACKS[id]?.name).filter(Boolean).join(', ') || 'none';
    const custom = S.customCount ? ` plus ${esc(S.customCount)} of the host’s own` : '';
    return `<div class="settings readonly"><h3 class="sethead">Game settings <small>chosen by the host</small></h3><p><b>Words:</b> ${esc(packs)}${custom} (${esc(S.poolSize)} in all)</p>
      <p><b>Rounds:</b> ${V.maxRounds ? `up to ${esc(V.maxRounds)}` : 'no limit'} · <b>Timer:</b> ${timerLabel(S.timer)}${S.timer ? (S.clockFrom === 'start' ? ', for both teams from the start of each step' : ', once one team finishes a step') : ''}</p>
      <p><b>After each round:</b> ${S.pause ? 'the game moves on once both teams are ready' : 'anyone can move the game on'}</p></div>`;
  }
  const packs = Object.entries(PACKS).map(([id, p]) => {
    const on = S.packs.includes(id);
    return `<label class="pack${on ? ' on' : ''}"><input type="checkbox" data-pack="${id}"${on ? ' checked' : ''}>${esc(p.name)} <small>${p.words.length}</small></label>`;
  });
  const typed = L.customWords ?? (S.custom || []).join(', ');
  return `<div class="settings">
    <h3 class="sethead">Game settings <small>only you can change these, and this browser remembers them for your next room</small></h3>
    <div><h3>Word packs</h3><div class="packs">${packs.join('')}</div></div>
    <div><h3><label for="customWords">Your own words</label> <small>optional</small></h3>
      <textarea id="customWords" data-keep rows="3" placeholder="Inside jokes, names, places… separated by commas or new lines">${esc(typed)}</textarea>
      <p class="hint">${S.customCount ? `${esc(S.customCount)} of your own words saved.` : 'Saved when you click away.'} Other players only see how many you added, unless you make one of them host. ${esc(S.poolSize)} words in play.</p>
      ${S.customCount ? '<div class="actions"><button class="btn ghost sm" type="button" data-act="copylist">Copy my list</button></div>' : ''}</div>
    <div class="setrow">
      <label class="sel">Rounds <select id="rounds">${ROUND_CHOICES.map((n) => `<option value="${n}"${n === V.maxRounds ? ' selected' : ''}>${n || 'No limit'}</option>`).join('')}</select></label>
      <label class="sel">Timer <select id="timer">${TIMER_CHOICES.map((s) => `<option value="${s}"${s === S.timer ? ' selected' : ''}>${s ? s + ' s' : 'Off'}</option>`).join('')}</select></label>
      <label class="sel">Timer starts <select id="clockFrom">${[['first', 'When one team finishes'], ['start', 'At the start of each step']].map(([v, label]) => `<option value="${v}"${v === S.clockFrom ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
      <label class="sel">After each round <select id="pause">${[['1', 'Wait for both teams'], ['0', 'Anyone moves on']].map(([v, label]) => `<option value="${v}"${(v === '1') === S.pause ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
      <p class="hint">With no round limit, play goes on until a team wins. With a timer, once one team finishes writing or guessing, the other team has that long, or both teams have it from the start. You can pause the clock or add time during the game. After each round’s results, waiting for both teams means nobody skips past them before the other team has read them.</p></div>
  </div>`;
}

function lobby(/** @type {View} */ V, /** @type {Local} */ L) {
  const column = (t) => {
    const m = V.teams[t].members;
    return `<div class="tcol t${t}">
      <h3><span class="sw"></span>${TN[t]}<small>${m.length} player${m.length === 1 ? '' : 's'}</small></h3>
      <ul class="ppl">${m.map((id) => playerItem(V, id)).join('') || '<li class="mute">Nobody yet</li>'}</ul>
      ${V.myTeam === t ? `<p class="here">You’re on ${TN[t]}</p>` : `<button class="btn team" data-act="team" data-team="${t}">Join ${TN[t]}</button>`}
    </div>`;
  };
  const watchers = V.spectators.map((id) => `<span class="pn">${esc(nameOf(V, id))}${id === V.me ? ' (you)' : ''}</span>`).join(', ');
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
    <div class="actions">${isHost(V) ? hostControls : `<p class="mute">${signal()}Waiting for ${esc(nameOf(V, V.host))} to start the game.</p>`}</div>`;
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

  const offline = V.players[T.enc] && !V.players[T.enc].online;
  return `<h2>${esc(nameOf(V, T.enc))} is writing your clues</h2>
    <p class="wait mute">${signal()}They’re looking at your team’s secret code. Work on your notes about ${TN[o]}’s words while you wait.</p>
    ${offline ? '' : nudgeButton(V, k)}${clock(V)}
    ${offline ? `<div class="actions"><span class="bad">${esc(nameOf(V, T.enc))} is offline.</span><button class="btn team t${k}" data-act="takeover">Take over as encryptor</button></div>` : ''}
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
    return `<div class="row${labels ? ' wide' : ''}"><span class="clue">${esc(c)}${who ? `<small class="by" aria-hidden="true">set by ${who}</small>` : ''}</span><div class="pick" role="group" aria-label="Number for clue ${i + 1}">${buttons.join('')}</div></div>`;
  }).join('');
}

function guessPhase(/** @type {View} */ V) {
  const k = V.myTeam, o = OPP[k], T = V.teams[k], O = V.teams[o];
  const iAmEncryptor = T.enc === V.me;
  // An encryptor whose teammates have all been gone a while decodes and locks in themselves, so the game can go on.
  const soloLeft = iAmEncryptor && T.soloIn != null ? waitLeft(T.soloIn) : null;
  const alone = soloLeft === 0;
  const decides = !iAmEncryptor || alone;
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
  const draft = T.draft || { decode: [], intercept: [] };
  const missing = draft.decode.filter((v) => !v).length + (canIntercept ? draft.intercept.filter((v) => !v).length : 0);
  const lockButton = missing
    ? `<button class="btn team t${k}" data-act="lock" disabled>Pick ${missing} more to lock in</button>`
    : `<button class="btn team t${k}" data-act="lock">Lock in our answers</button>`;
  const lockedBy = locked?.by ? `${locked.by === V.me ? 'You' : esc(nameOf(V, locked.by))} locked in your answers. ` : '';
  return `<h2>${locked ? 'Locked in' : 'Crack the codes'}</h2>
    <p class="mute">${locked ? `${signal()}${lockedBy}Waiting for ${TN[o]} to lock in.` : !decides
      ? 'You can help intercept, but your teammates decide when to lock in.'
      : alone ? 'Your teammates are offline, so lock in when you’re ready.' : 'Talk it over in team chat, then anyone on your team except the encryptor can lock in.'}</p>
    ${clock(V)}
    ${iAmEncryptor && T.code ? `<div class="mycode">Your code was ${ticket(T.code)}</div>` : ''}
    ${decode}${intercept}
    ${!decides ? '' : `<div class="actions">${locked
      ? '<button class="btn ghost" data-act="unlock">Unlock to change</button>'
      : lockButton}</div>`}
    ${statusLine(V, (X) => [X.locked ? 'locked in' : 'thinking', X.locked])}`;
}

function resultCard(/** @type {View} */ V, t) {
  const r = V.result[t], o = OPP[t], words = V.teams[t].words;
  const clues = r.clues.map((c, i) => `<li><b>${esc(r.code[i])}</b>${esc(c)}${words ? ` <small>(${esc(words[r.code[i] - 1])})</small>` : ''}</li>`);
  const late = r.late ? ' Time ran out.' : '';
  const decoded = r.decOk ? `✓ ${TN[t]} decoded it.` : `✗${late} ${TN[t]} guessed ${codeText(r.decode)}. One fumble.`;
  const intercepted = !r.intercept
    ? `${TN[o]} couldn’t intercept in round 1.`
    : r.icpOk ? `✗ ${TN[o]} intercepted it! One intercept for ${TN[o]}.` : `✓ ${TN[o]} guessed ${codeText(r.intercept)} and missed.`;
  return `<div class="res t${t}"><h3>${TN[t]}’s code<small>Clues by ${esc(nameOf(V, r.enc))}</small></h3>
    ${ticket(r.code, null, true)}<ul class="rclues">${clues.join('')}</ul>
    <p class="${r.decOk ? 'ok' : 'bad'}">${decoded}</p>
    <p class="${r.intercept ? (r.icpOk ? 'bad' : 'ok') : 'mute'}">${intercepted}</p></div>`;
}

function revealPhase(/** @type {View} */ V) {
  const k = V.myTeam;
  const order = k ? [k, OPP[k]] : TEAMS;
  const next = { next: 'Next round', tiebreak: 'Go to the tiebreak' }[V.after] || 'See who won';
  let moveOn = '';
  if (!V.settings.pause) {
    if (k) moveOn = `<div class="actions"><button class="btn" data-act="next">${next}</button><span class="mute">Anyone can move on.</span></div>`;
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
    ${moveOn}`;
}

function tiebreakPhase(/** @type {View} */ V) {
  const k = V.myTeam, o = OPP[k], T = V.teams[k];
  const status = statusLine(V, (X) => [X.tbIn ? 'locked in' : 'thinking', X.tbIn]);
  if (T.tb) {
    const guesses = T.tb.guess.map((g, i) => `${i + 1}. ${esc(g || '—')}`).join(', ');
    const by = T.tb.by ? `${T.tb.by === V.me ? 'You' : esc(nameOf(V, T.tb.by))} locked in your guesses for ${TN[o]}’s words` : `Your guesses for ${TN[o]}’s words`;
    return `<h2>Locked in</h2><p class="mute">${signal()}${by}: ${guesses}. Waiting for ${TN[o]}.</p>
      <div class="actions"><button class="btn ghost" data-act="tbunlock">Unlock to change</button>
      <span class="mute">Anyone on your team can, until ${TN[o]} locks in too.</span></div>${status}`;
  }
  return `<h2>Tiebreak: name ${TN[o]}’s four words</h2>
    <p class="mute">${esc(V.reason)} The team that names more of the other team’s words wins. Plurals count, and so does one letter missing or two swapped in a word of five letters or more.</p>
    <form id="tbform" class="tx t${o}" autocomplete="off">${intel(V, true)}
      <div class="actions"><button class="btn team" type="submit">Lock in our guesses</button>
      <span class="mute">Agree in team chat first: one lock-in counts for the whole team.</span></div></form>${status}`;
}

function overPhase(/** @type {View} */ V) {
  const w = V.winner, r = V.tbResult;
  const tiebreak = !r ? '' : `<div class="results">${TEAMS.map((t) => {
    const o = OPP[t], guess = V.teams[t].tb?.guess || [];
    const items = V.teams[o].words.map((x, i) => `<li class="${r[t].m[i] ? 'ok' : 'bad'}">${esc(guess[i] || '—')} <span class="mute">(${esc(x)})</span>${r[t].typo?.[i] ? ' <small class="near">close enough</small>' : ''}</li>`);
    return `<div class="tbres t${t}"><h3>${TN[t]} named ${esc(r[t].n)} of 4</h3><ul>${items.join('')}</ul></div>`;
  }).join('')}</div>`;
  const k = V.myTeam;
  const you = w && k ? `<p class="you">${k === w ? 'You won!' : 'You lost.'}</p>` : '';
  return `<div class="banner ${w ? 't' + esc(w) : ''}">${w && k === w ? confetti() : ''}<h2>${w ? `${TN[w]} wins!` : 'It’s a draw'}</h2>${you}<p>${esc(V.reason)}</p></div>${tiebreak}
    <p class="mute" style="margin-top:14px">Both teams’ words are now revealed on the boards below.</p>
    <details class="recap"><summary>The whole game as text</summary><pre>${esc(recapText(V))}</pre></details>
    <div class="actions"><button class="btn ghost" data-act="recap">Copy the game recap</button><span class="mute">To paste into a group chat.</span></div>
    <div class="actions">${isHost(V)
    ? `<button class="btn" data-act="again">Play again</button><button class="btn ghost" data-act="again" data-shuffle="1">Shuffle teams and play again</button>
      <button class="btn ghost" data-act="reset">Back to the waiting room</button>`
    : `<p class="mute">${esc(nameOf(V, V.host))} can start the next game.</p>`}</div>`;
}

// ---------------------------------------------------------------- phases (watching)

function watchingPhase(/** @type {View} */ V) {
  // Joining a team mid-game shows you its words, so the host lets people in.
  const sees = seesAll(V);
  const join = sees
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
      // someone seeing everything also sees each team's picks at its own code, under its words
      const picks = sees ? (T.myLock ? T.myLock.decode : T.draft?.decode) || null : null;
      const code = sees && T.code ? `<div class="mycode">Their code is ${ticket(T.code, null, true)}</div>` : '';
      return `<div class="tx t${t}"><h3><span class="sw"></span>${TN[t]}’s clues${sees ? ': their team’s picks' : ''}</h3>${code}${pickerRows('watch' + t, T.clues, picks, false, sees ? T.words : null, sees ? setters(V, T.pickBy?.dec) : null)}</div>`;
    });
    body = `<h2>Teams are cracking codes</h2>${clock(V)}${tx.join('')}${statusLine(V, (X) => [X.locked ? 'locked in' : 'thinking', X.locked])}`;
  } else if (V.phase === 'reveal') body = revealPhase(V);
  else if (V.phase === 'tiebreak') {
    body = `<h2>Tiebreak</h2><p class="mute">${esc(V.reason)} Each team is naming the other team’s words.</p>${statusLine(V, (X) => [X.tbIn ? 'locked in' : 'thinking', X.tbIn])}`;
  } else if (V.phase === 'over') body = overPhase(V);
  return (V.phase === 'over' ? '' : join) + body;
}

/** For the host: people watching who asked to join a team mid-game. */
function asksBar(/** @type {View} */ V) {
  const asks = (V.asks || []).filter((x) => V.players[x.id]);
  if (!asks.length) return '';
  return asks.map((x) => `<div class="watchbar ask"><span>${esc(nameOf(V, x.id))} wants to join ${TN[x.team]}. They’ll see that team’s words.</span>
    <button class="btn team sm t${x.team}" data-act="letin" data-id="${esc(x.id)}" data-ok="1">Let them in</button>
    <button class="btn ghost sm" data-act="letin" data-id="${esc(x.id)}" data-ok="0">No</button></div>`).join('');
}

const PHASES = { clue: cluePhase, guess: guessPhase, reveal: revealPhase, tiebreak: tiebreakPhase, over: overPhase };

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
    return `<p class="msg"><b class="${p?.team ? 't' + esc(p.team) : ''}">${esc(p ? p.name : 'Someone')}</b> ${esc(m.text)}</p>`;
  }).join('');
  const empty = tab === 'team' ? `Only ${TN[k]} can read this. Talk tactics here.` : 'Everyone in the room can read this.';
  return `<section class="card chat ${k ? 't' + k : ''}">
    <div class="tabs" role="group" aria-label="Chat channel">${k ? tabButton('team', `${TN[k]} chat`) : ''}${tabButton('all', 'Everyone')}</div>
    <div id="chatlog" class="chatlog">${messages || `<p class="mute">${empty}</p>`}</div>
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

const HOW_TO = `<section class="card howto"><h3 class="ct">How a round works</h3><ol>
  <li>Each team has four secret words, numbered 1 to 4.</li>
  <li>An encryptor gets a code like 3·1·4 and writes a clue for each of those words, in order.</li>
  <li>Your team guesses your code. From round 2, you also try to guess the other team’s.</li>
  <li>Guess theirs right: one intercept. Miss your own: one fumble.</li>
  <li>Two intercepts wins. Two fumbles loses.</li></ol></section>`;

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

  // Remember focus, cursor and chat scroll so the rebuild doesn't disturb typing.
  const focus = rememberFocus();
  const log = $('#chatlog');
  const chatAtBottom = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 60;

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
  const side = chat(V, L) + (V.phase === 'lobby' ? HOW_TO : playersCard(V)) + (showScores ? scoreboard(V) : '') + prefs();

  game.innerHTML = `${header(V, L)}<main class="wrap">
    <div class="mainc"><section class="panel ${k ? 't' + k : ''}${arrive ? ' arrive' : ''}"${arrive ? arrive.style : ''}>${main}</section>${boards}</div>
    <aside class="side">${side}</aside></main>`;

  restoreFocus(focus, '#game .panel .actions button:not([disabled])'); // a button that went away (Lock → Unlock): the next one along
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
  if (newLog && chatAtBottom) newLog.scrollTop = newLog.scrollHeight;
}
