// Rendering. render() rebuilds the game screen from state.view (what this
// player may see, made by viewFor in rules.js) and keeps typing, focus and the
// chat scroll position intact across rebuilds.
//
// Anything that came from another player (names, clues, chat, words) is
// passed through esc() before it goes into HTML.
import { TEAMS, OPP, TEAM_NAMES as TN, WIN_TOKENS, INTERCEPT_FROM, ROUND_CHOICES, TIMER_CHOICES, NOTE_MAX, clueProblem } from './rules.js';
import { PACKS } from './words.js';
import { local, load, KEYS } from './storage.js';
import { soundOn } from './sound.js';
import { rememberFocus, restoreFocus, announce, holdWhileBusy, coerceView } from '../../common/dom.js';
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
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);

// What the fields of a view may hold, so a doctored view can't put markup on the page (see coerceView).
export const VIEW_SHAPE = {
  numbers: ['round', 'maxRounds', 'deadlineIn', 'intercepts', 'fumbles', 'code', 'decode', 'intercept', 'r', 'n', 'ts',
    'timer', 'customCount', 'poolSize', 'games', 'draws', 'won', 'played', 'clued', 'decoded', 'intercepted', 'A', 'B', 'soloIn'],
  oneOf: { myTeam: TEAMS, team: TEAMS, myAsk: TEAMS, winner: TEAMS, phase: ['lobby', 'clue', 'guess', 'reveal', 'tiebreak', 'over'], after: ['next', 'tiebreak', 'over'] },
  text: ['room', 'host', 'me', 'id', 'name', 'spectators', 'members', 'enc', 'words', 'clues', 'notes', 'guess', 'packs', 'custom', 'reason', 'from', 'text'],
  flags: ['online', 'sent', 'locked', 'decOk', 'icpOk', 'late', 'tbIn', 'm'],
  maps: ['players', 'teams', 'result', 'tbResult'],
  groups: ['settings', 'stats', 'wins', 'chat', 'history', 'draft', 'myLock', 'tb', 'asks'],
};
/** Cleans a view from the host before anything is drawn from it. */
export const cleanView = (view) => coerceView(view, VIEW_SHAPE);

// Inputs whose unsent text is cleared when a new round starts.
const ROUND_INPUTS = ['clue0', 'clue1', 'clue2', 'tb0', 'tb1', 'tb2', 'tb3'];

// ---------------------------------------------------------------- small pieces

const nameOf = (/** @type {View} */ V, id) => V.players[id]?.name || 'Someone';
const isHost = (/** @type {View} */ V) => V.host === V.me;
const SIGNAL = '<span class="sig" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';
const codeText = (code) => esc(code.map((d) => d || '?').join('·'));
const timerLabel = (s) => (s ? `${s} seconds` : 'Off');
const roundLabel = (/** @type {View} */ V) => `Round ${esc(V.round)}${V.maxRounds ? ` of ${esc(V.maxRounds)}` : ''}`;
const armed = (arm, key) => !!arm && arm.key === key && Date.now() - arm.at < 3000;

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

/** Token pips; ones gained since the last render get a pop animation. */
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
  const sure = (what) => armed(state.local.arm, what + ':' + id);
  const actions = [
    canHost ? `<button class="x" data-act="handoff" data-id="${esc(id)}" title="Move the game to ${esc(p.name)}’s browser">${sure('handoff') ? 'Sure? Make host' : 'Make host'}</button>` : '',
    canRemove ? `<button class="x" data-act="kick" data-id="${esc(id)}" title="Remove ${esc(p.name)} from the room">${sure('kick') ? 'Sure? Remove' : 'Remove'}</button>` : '',
  ].join('');
  return `<li>
    <i class="dot${p.online ? ' on' : ''}" title="${p.online ? 'Online' : 'Offline'}"></i>
    <span class="who"><span class="pn">${esc(p.name)}</span>
      ${id === V.me ? '<em>you</em>' : ''}${id === V.host ? '<em>host</em>' : ''}
      ${encrypting ? '<em class="enc">encryptor</em>' : ''}${p.online ? '' : '<em>offline</em>'}</span>
    ${actions ? `<span class="acts">${actions}</span>` : ''}
  </li>`;
}

/**
 * The round timer, while it runs. In the clue phase the clock is on whoever
 * hasn't sent clues; when guessing, on whoever hasn't locked in.
 * main.js updates the [data-countdown] text every quarter second.
 */
function clock(/** @type {View} */ V) {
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
  return `<p class="clock${secs <= 10 ? ' urgent' : ''}" data-countdown role="timer">${text} <b>${clockText(secs)}</b>${after}</p>`;
}

// ---------------------------------------------------------------- header

function header(/** @type {View} */ V, /** @type {Local} */ L) {
  const before = L.tokens || {};
  const score = (t) => {
    const T = V.teams[t];
    const mine = V.myTeam === t;
    const was = before[t] || { i: T.intercepts, f: T.fumbles };
    return `<div class="score t${t}${mine ? ' mine' : ''}"><span class="sw"></span><b>${TN[t]}${mine ? ' (you)' : ''}</b>
      <span class="tok" title="Intercepts: ${esc(T.intercepts)} of ${WIN_TOKENS}">${pips(T.intercepts, 'i', was.i)}<small>intercepts</small></span>
      <span class="tok" title="Fumbles: ${esc(T.fumbles)} of ${WIN_TOKENS}">${pips(T.fumbles, 'f', was.f)}<small>fumbles</small></span></div>`;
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
      <p><b>Rounds:</b> ${V.maxRounds ? `up to ${esc(V.maxRounds)}` : 'no limit'} · <b>Timer:</b> ${timerLabel(S.timer)}</p></div>`;
  }
  const packs = Object.entries(PACKS).map(([id, p]) => {
    const on = S.packs.includes(id);
    return `<label class="pack${on ? ' on' : ''}"><input type="checkbox" data-pack="${id}"${on ? ' checked' : ''}>${esc(p.name)} <small>${p.words.length}</small></label>`;
  });
  const typed = L.customWords ?? (S.custom || []).join(', ');
  return `<div class="settings">
    <h3 class="sethead">Game settings <small>only you can change these</small></h3>
    <div><h3>Word packs</h3><div class="packs">${packs.join('')}</div></div>
    <div><h3><label for="customWords">Your own words</label> <small>optional</small></h3>
      <textarea id="customWords" data-keep rows="3" placeholder="Inside jokes, names, places… separated by commas or new lines">${esc(typed)}</textarea>
      <p class="hint">${S.customCount ? `${esc(S.customCount)} of your own words saved.` : 'Saved when you click away.'} Other players only see how many you added, unless you make one of them host. ${esc(S.poolSize)} words in play.</p></div>
    <div class="setrow">
      <label class="sel">Rounds <select id="rounds">${ROUND_CHOICES.map((n) => `<option value="${n}"${n === V.maxRounds ? ' selected' : ''}>${n || 'No limit'}</option>`).join('')}</select></label>
      <label class="sel">Timer <select id="timer">${TIMER_CHOICES.map((s) => `<option value="${s}"${s === S.timer ? ' selected' : ''}>${s ? s + ' s' : 'Off'}</option>`).join('')}</select></label>
      <p class="hint">With no round limit, play goes on until a team wins. With a timer, once one team finishes a step, the other team has that long.</p></div>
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
        <p class="mute">Friends open this page, enter their name and the room code, then pick a team. You need at least two players per team. Anyone else can watch.</p>
        ${isHost(V) ? '<p class="mute">Keep this tab open: your browser is running the game for everyone. If you need to go, click Leave and the game moves to another player’s browser.</p>' : ''}</div>
      <div class="codebox"><span>Room code</span><b>${esc(V.room)}</b><button class="btn sm" data-act="copy">Copy invite link</button></div>
    </div>
    <div class="tcols">${column('A')}${column('B')}</div>${watchRow}
    ${settingsPanel(V, L)}
    <div class="actions">${isHost(V) ? hostControls : `<p class="mute">${SIGNAL}Waiting for ${esc(nameOf(V, V.host))} to start the game.</p>`}</div>`;
}

// ---------------------------------------------------------------- phases (players)

function cluePhase(/** @type {View} */ V, /** @type {Local} */ L) {
  const k = V.myTeam, o = OPP[k], T = V.teams[k], O = V.teams[o];
  const iAmEncryptor = T.enc === V.me;
  const status = statusLine(V, (X) => [X.sent ? 'clues sent' : 'writing clues', X.sent]);

  if (iAmEncryptor && !T.sent && T.code) {
    const before = cluesByNumber(T.history);
    const fields = T.code.map((d, i) => {
      const past = before[d - 1].map((x) => esc(x.clue)).join(', ');
      const warn = clueWarning(L['clue' + i], T.words);
      return `<label class="field"><span>Clue for <b>${esc(d)}</b> · ${esc(T.words[d - 1])}</span>
        <input id="clue${i}" type="text" maxlength="40" value="${esc(L['clue' + i] || '')}" data-keep${warn?.blocked ? ' aria-invalid="true"' : ''} aria-describedby="clue${i}-warn">
        ${past ? `<small class="past">Your earlier clues for ${d}: ${past}</small>` : ''}
        <small class="warn${warn && !warn.blocked ? ' soft' : ''}" id="clue${i}-warn" aria-live="polite">${esc(warn?.text)}</small></label>`;
    });
    return `<h2>You’re the encryptor this round</h2>
      <p class="mute">Write one clue for each number, in this order. Your team sees only the clues, and so does ${TN[o]}. A clue can’t be one of your words or a form of it, and you’ll get a warning if it contains one.</p>
      ${clock(V)}
      <div class="encgrid t${k}">${ticket(T.code, T.words)}
        <form id="clueform" class="clues" autocomplete="off">${fields.join('')}
          <div class="actions" style="margin-top:4px"><button class="btn team" type="submit">${armed(L.arm, 'sendclues') ? 'Sure? Send anyway' : 'Send clues'}</button>
          <button class="btn ghost" type="button" data-act="pass">Pass to a teammate</button></div></form></div>${status}`;
  }

  if (T.sent) {
    const rows = T.clues.map((c, i) => `<div class="row"><span class="clue">${esc(c)}</span>${iAmEncryptor && T.code ? `<span class="mute">for ${esc(T.code[i])}</span>` : ''}</div>`);
    return `<h2>${iAmEncryptor ? 'Clues sent' : 'Your team’s clues are in'}</h2>
      <p class="mute">${O.sent ? 'Both teams are ready.' : `${SIGNAL}Waiting for ${TN[o]}’s encryptor, ${esc(nameOf(V, O.enc))}.`}</p>
      ${clock(V)}<div class="tx t${k}">${rows.join('')}</div>${status}${intelBox(V)}`;
  }

  const offline = V.players[T.enc] && !V.players[T.enc].online;
  return `<h2>${esc(nameOf(V, T.enc))} is writing your clues</h2>
    <p class="wait mute">${SIGNAL}They’re looking at your team’s secret code. Work on your notes about ${TN[o]}’s words while you wait.</p>
    ${clock(V)}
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
        ? `<input id="tb${i}" type="text" maxlength="30" data-keep value="${esc(L['tb' + i] ?? notes[i])}" placeholder="Their word" autocomplete="off">`
        : `<input id="note${i}" type="text" maxlength="${NOTE_MAX}" data-note="${i}" data-live value="${esc(notes[i])}" placeholder="Their word?" autocomplete="off">`}
      <ul class="log">${log}</ul></div>`;
  });
  const help = tiebreak ? `Name each of ${TN[o]}’s words. Your notes are filled in to start.` : `${TN[o]}’s clues so far, by number. Write your guesses at their words: your team sees them live.`;
  return `<div class="intel"><p class="note">${help}</p>
    <div class="ikeys">${keys.join('')}</div></div>`;
}

const intelBox = (/** @type {View} */ V) => `<div class="tx t${OPP[V.myTeam]}"><h3><span class="sw"></span>${TN[OPP[V.myTeam]]}’s words: your notes</h3>${intel(V)}</div>`;

/**
 * A row of 1–4 buttons per clue. `draft` marks the picked digits; null shows
 * none. `labels` puts a word under each number: your words, or your notes.
 */
function pickerRows(which, clues, draft, editable, labels = null) {
  return clues.map((c, i) => {
    const buttons = [1, 2, 3, 4].map((v) => {
      const on = !!draft && draft[i] === v;
      const attrs = editable ? `data-pick="${which}" data-i="${i}" data-v="${v}"` : 'disabled';
      const label = labels && labels[v - 1] ? esc(labels[v - 1]) : '';
      return `<button class="d${on ? ' on' : ''}" id="pk-${which}-${i}-${v}" ${attrs} aria-pressed="${on}" aria-label="${v}${label ? ': ' + label : ''}"><b>${v}</b>${label ? `<small>${label}</small>` : ''}</button>`;
    });
    return `<div class="row${labels ? ' wide' : ''}"><span class="clue">${esc(c)}</span><div class="pick" role="group" aria-label="Number for clue ${i + 1}">${buttons.join('')}</div></div>`;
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
    ${pickerRows('decode', T.clues, locked ? locked.decode : T.draft.decode, !locked && decides, T.words)}</div>`;

  const intercept = `<div class="tx t${o}"><h3><span class="sw"></span>Intercept ${TN[o]}’s code</h3>
    <p class="note">${canIntercept ? 'Which of their numbers is each clue for? Your notes show on the buttons.' : 'No intercepts in round 1: there’s nothing to go on yet. Start your notes for later.'}</p>
    ${pickerRows('intercept', O.clues, canIntercept ? (locked ? locked.intercept : T.draft.intercept) : null, canIntercept && !locked, T.notes)}
    ${intel(V)}</div>`;

  return `<h2>${locked ? 'Locked in' : 'Crack the codes'}</h2>
    <p class="mute">${locked ? `${SIGNAL}Waiting for ${TN[o]} to lock in.` : !decides
      ? 'You can help intercept, but your teammates decide when to lock in.'
      : alone ? 'Your teammates are offline, so lock in when you’re ready.' : 'Talk it over in team chat, then anyone on your team except the encryptor can lock in.'}</p>
    ${clock(V)}
    ${iAmEncryptor && T.code ? `<div class="mycode">Your code was ${ticket(T.code)}</div>` : ''}
    ${decode}${intercept}
    ${!decides ? '' : `<div class="actions">${locked
      ? '<button class="btn ghost" data-act="unlock">Unlock to change</button>'
      : `<button class="btn team t${k}" data-act="lock">Lock in our answers</button>`}</div>`}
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
  const order = V.myTeam ? [V.myTeam, OPP[V.myTeam]] : TEAMS;
  const next = { next: 'Next round', tiebreak: 'Go to the tiebreak' }[V.after] || 'See who won';
  return `<h2>Round ${V.round} results</h2>
    <div class="results">${order.map((t) => resultCard(V, t)).join('')}</div>
    ${V.reason ? `<p class="verdict">${esc(V.reason)}</p>` : ''}
    ${V.myTeam ? `<div class="actions"><button class="btn" data-act="next">${next}</button><span class="mute">Anyone can move on.</span></div>` : ''}`;
}

function tiebreakPhase(/** @type {View} */ V) {
  const k = V.myTeam, o = OPP[k], T = V.teams[k];
  const status = statusLine(V, (X) => [X.tbIn ? 'locked in' : 'thinking', X.tbIn]);
  if (T.tb) {
    const guesses = T.tb.guess.map((g, i) => `${i + 1}. ${esc(g || '—')}`).join(', ');
    return `<h2>Locked in</h2><p class="mute">${SIGNAL}Your guesses for ${TN[o]}’s words: ${guesses}. Waiting for ${TN[o]}.</p>${status}`;
  }
  return `<h2>Tiebreak: name ${TN[o]}’s four words</h2>
    <p class="mute">${esc(V.reason)} The team that names more of the other team’s words wins. Plurals count.</p>
    <form id="tbform" class="tx t${o}" autocomplete="off">${intel(V, true)}
      <div class="actions"><button class="btn team" type="submit">Lock in our guesses</button>
      <span class="mute">Agree in team chat first: one lock-in counts for the whole team.</span></div></form>${status}`;
}

function overPhase(/** @type {View} */ V) {
  const w = V.winner, r = V.tbResult;
  const tiebreak = !r ? '' : `<div class="results">${TEAMS.map((t) => {
    const o = OPP[t], guess = V.teams[t].tb?.guess || [];
    const items = V.teams[o].words.map((x, i) => `<li class="${r[t].m[i] ? 'ok' : 'bad'}">${esc(guess[i] || '—')} <span class="mute">(${esc(x)})</span></li>`);
    return `<div class="tbres t${t}"><h3>${TN[t]} named ${esc(r[t].n)} of 4</h3><ul>${items.join('')}</ul></div>`;
  }).join('')}</div>`;
  return `<div class="banner ${w ? 't' + esc(w) : ''}"><h2>${w ? `${TN[w]} wins!` : 'It’s a draw'}</h2><p>${esc(V.reason)}</p></div>${tiebreak}
    <p class="mute" style="margin-top:14px">Both teams’ words are now revealed on the boards below.</p>
    <div class="actions">${isHost(V) ? '<button class="btn" data-act="reset">New game with these players</button>' : `<p class="mute">${esc(nameOf(V, V.host))} can start a new game.</p>`}</div>`;
}

// ---------------------------------------------------------------- phases (watching)

function watchingPhase(/** @type {View} */ V) {
  // Joining a team mid-game shows you its words, so the host lets people in.
  const join = V.myAsk
    ? `<div class="watchbar"><span>${SIGNAL}Waiting for ${esc(nameOf(V, V.host))} to let you into ${TN[V.myAsk]}.</span>
      <button class="btn ghost sm" data-act="watch">Cancel</button></div>`
    : `<div class="watchbar"><span>You’re watching. ${isHost(V) ? 'Join a team to play:' : 'Ask the host to let you join a team:'}</span>
      ${TEAMS.map((t) => `<button class="btn team sm t${t}" data-act="team" data-team="${t}">${isHost(V) ? 'Join' : 'Ask to join'} ${TN[t]}</button>`).join('')}</div>`;
  let body = '';
  if (V.phase === 'clue') {
    body = `<h2>Encryptors are writing clues</h2>${clock(V)}${statusLine(V, (X) => [X.sent ? 'clues sent' : 'writing clues', X.sent])}`;
  } else if (V.phase === 'guess') {
    const tx = TEAMS.map((t) => `<div class="tx t${t}"><h3><span class="sw"></span>${TN[t]}’s clues</h3>${pickerRows('watch' + t, V.teams[t].clues, null, false)}</div>`);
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

// ---------------------------------------------------------------- boards, chat, side

/** A team's four keys, with every clue given so far listed under its number. */
function board(/** @type {View} */ V, t, mine) {
  const T = V.teams[t];
  const columns = cluesByNumber(T.history);
  const notes = !mine && V.myTeam ? V.teams[V.myTeam].notes : null;
  const title = mine
    ? `Your words <small>${TN[t]}. Only your team can see these.</small>`
    : `${TN[t]}’s transmissions <small>${T.words ? 'Their words, revealed.' : 'Every clue they’ve given, sorted by number.'}</small>`;
  const keys = [0, 1, 2, 3].map((i) => {
    const log = columns[i].map((x) => `<li><span>${esc(x.clue)}</span><small>R${esc(x.r)}</small></li>`).join('') || '<li class="none">No clues yet</li>';
    const word = T.words ? esc(T.words[i]) : notes && notes[i] ? `<span class="guess" title="Your team’s note">${esc(notes[i])}</span>` : '<span class="q">?</span>';
    return `<div class="key"><div class="cap"><b class="n">${i + 1}</b><span class="win">${word}</span></div><ul class="log">${log}</ul></div>`;
  });
  return `<section class="board t${t}"><h2><span class="sw"></span>${title}</h2><div class="keys">${keys.join('')}</div></section>`;
}

function chat(/** @type {View} */ V, /** @type {Local} */ L) {
  const k = V.myTeam;
  const tab = L.tab === 'all' || !k ? 'all' : 'team';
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

  // Animate the panel only when the step changes, not on every update.
  const step = `${V.phase}:${V.round}:${V.myTeam}`;
  const entering = L.step !== step;
  L.step = step;

  const k = V.myTeam;
  let main;
  if (V.phase === 'lobby') main = lobby(V, L);
  else if (!k) main = watchingPhase(V);
  else main = (PHASES[V.phase] || (() => ''))(V, L);
  if (V.phase !== 'lobby') main = asksBar(V) + main;
  let boards = '';
  if (V.phase !== 'lobby') boards = k ? board(V, k, true) + board(V, OPP[k], false) : board(V, 'A', false) + board(V, 'B', false);
  const showScores = V.phase === 'lobby' || V.phase === 'over';
  const side = chat(V, L) + (V.phase === 'lobby' ? HOW_TO : playersCard(V)) + (showScores ? scoreboard(V) : '') + prefs();

  game.innerHTML = `${header(V, L)}<main class="wrap">
    <div class="mainc"><section class="panel ${k ? 't' + k : ''}${entering ? ' arrive' : ''}">${main}</section>${boards}</div>
    <aside class="side">${side}</aside></main>`;

  L.tokens = Object.fromEntries(TEAMS.map((t) => [t, { i: V.teams[t].intercepts, f: V.teams[t].fumbles }]));

  restoreFocus(focus, '#game .panel .actions button:not([disabled])'); // a button that went away (Lock → Unlock): the next one along
  announce($('#game .panel h2')?.textContent);
  const newLog = $('#chatlog');
  if (newLog && chatAtBottom) newLog.scrollTop = newLog.scrollHeight;
}

// ---------------------------------------------------------------- landing helpers

let toastTimer = null;
export function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    t.hidden = true;
  }, 3800);
}

export function showError(msg) {
  const e = $('#err');
  e.textContent = msg || '';
  e.hidden = !msg;
}

/** Puts the room code in the address bar (#CODE), so the URL doubles as an invite link. */
export function setHash(code) {
  try {
    if (code) history.replaceState(null, '', '#' + code);
    else history.replaceState(null, '', location.pathname + location.search);
  } catch {
    // ignore
  }
}

export function showRejoin() {
  const last = load(local, KEYS.last);
  const b = $('#rejoin');
  if (last && last.room && last.cid) {
    b.textContent = `Rejoin room ${last.room} as ${last.name}`;
    b.hidden = false;
  } else b.hidden = true;
}
