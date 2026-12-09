// Rendering. render() rebuilds the game screen from state.view (what this
// player may see, made by viewFor in rules.js) and keeps typing, focus and the
// chat scroll position intact across rebuilds.
//
// Anything that came from another player (names, clues, chat, words) is
// passed through esc() before it goes into HTML.
import { TEAMS, OPP, TEAM_NAMES as TN, WIN_TOKENS, INTERCEPT_FROM, ROUND_CHOICES } from './rules.js';
import { local, load, KEYS } from './storage.js';

export const state = {
  view: null, // the latest view; null shows the landing page
  status: '', // connection banner text, '' when all is well
  local: {}, // this tab only: unsent inputs (by element id), chat tab, unread marks, leave confirmation
};

const $ = (s) => document.querySelector(s);
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);

// Inputs whose unsent text is cleared when a new round starts.
const ROUND_INPUTS = ['clue0', 'clue1', 'clue2', 'tb0', 'tb1', 'tb2', 'tb3'];

// ---------------------------------------------------------------- small pieces

const nameOf = (V, id) => V.players[id]?.name || 'Someone';
const isHost = (V) => V.host === V.me;
const SIGNAL = '<span class="sig" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';

const pips = (n, cls) =>
  `<span class="pips">${Array.from({ length: WIN_TOKENS }, (_, i) => `<i class="${i < n ? cls : ''}"></i>`).join('')}</span>`;

const teamStatus = (t, text, done) =>
  `<span class="st t${t}${done ? ' done' : ''}"><span class="sw"></span>${TN[t]}: ${text}</span>`;

const statusLine = (V, mine, theirs) => {
  const k = V.myTeam;
  return `<p class="status">${teamStatus(k, ...mine)}${teamStatus(OPP[k], ...theirs)}</p>`;
};

function ticket(code, words, small = false) {
  const digits = code.map((d) => `<div class="dig"><b>${d}</b>${words ? `<span>${esc(words[d - 1])}</span>` : ''}</div>`);
  return `<div class="ticket${small ? ' sm' : ''}">${digits.join('')}</div>`;
}

function playerItem(V, id) {
  const p = V.players[id];
  if (!p) return '';
  const t = V.teams[p.team];
  const encrypting = t && ['clue', 'guess', 'reveal'].includes(V.phase) && t.enc === id;
  const canRemove = isHost(V) && id !== V.me && (V.phase === 'lobby' || !p.online);
  return `<li>
    <i class="dot${p.online ? ' on' : ''}" title="${p.online ? 'Online' : 'Offline'}"></i>
    <span class="pn">${esc(p.name)}</span>
    ${id === V.me ? '<em>you</em>' : ''}${id === V.host ? '<em>host</em>' : ''}
    ${encrypting ? '<em class="enc">encryptor</em>' : ''}${p.online ? '' : '<em>offline</em>'}
    ${canRemove ? `<button class="x" data-act="kick" data-id="${esc(id)}">Remove</button>` : ''}
  </li>`;
}

// ---------------------------------------------------------------- header

function header(V, L) {
  const score = (t) => {
    const T = V.teams[t];
    const mine = V.myTeam === t;
    return `<div class="score t${t}${mine ? ' mine' : ''}"><span class="sw"></span><b>${TN[t]}${mine ? ' (you)' : ''}</b>
      <span class="tok" title="Intercepts: ${T.intercepts} of ${WIN_TOKENS}">${pips(T.intercepts, 'i')}<small>intercepts</small></span>
      <span class="tok" title="Fumbles: ${T.fumbles} of ${WIN_TOKENS}">${pips(T.fumbles, 'f')}<small>fumbles</small></span></div>`;
  };
  const round = { lobby: 'Waiting room', over: 'Game over', tiebreak: 'Tiebreak' }[V.phase] || `Round ${V.round} of ${V.maxRounds}`;
  const leaveArmed = L.leaveArm && Date.now() - L.leaveArm < 3000;
  return `<header class="bar"><span class="brand">Crosstalk</span>
    <div class="scores">${score('A')}${score('B')}</div>
    <div class="meta"><span class="round">${round}</span>
      <button class="chip" data-act="copy" title="Copy the invite">Room <b>${esc(V.room)}</b></button>
      <button class="btn ghost sm" data-act="leave">${leaveArmed ? 'Sure? Leave' : 'Leave'}</button></div>
    <span class="rm">${round}</span></header>
    ${state.status ? `<div class="net" role="status">${esc(state.status)}</div>` : ''}`;
}

// ---------------------------------------------------------------- phases

function lobby(V) {
  const column = (t) => {
    const m = V.teams[t].members;
    return `<div class="tcol t${t}">
      <h3><span class="sw"></span>${TN[t]}<small>${m.length} player${m.length === 1 ? '' : 's'}</small></h3>
      <ul class="ppl">${m.map((id) => playerItem(V, id)).join('') || '<li class="mute">Nobody yet</li>'}</ul>
      ${V.myTeam === t ? `<p class="here">You’re on ${TN[t]}</p>` : `<button class="btn team" data-act="team" data-team="${t}">Join ${TN[t]}</button>`}
    </div>`;
  };
  const ready = TEAMS.every((t) => V.teams[t].members.filter((id) => V.players[id]?.online).length >= 2);
  const hostControls = `<button class="btn" data-act="start" ${ready ? '' : 'disabled'}>Start game</button>
    <button class="btn ghost" data-act="shuffle">Shuffle teams</button>
    <label class="sel">Rounds <select id="rounds">${ROUND_CHOICES.map((n) => `<option value="${n}"${n === V.maxRounds ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
    ${ready ? '' : '<span class="mute">Each team needs two players online.</span>'}`;
  return `<div class="lobby-top">
      <div style="flex:1 1 280px"><h2>Waiting room</h2>
        <p class="mute">Friends open this page, enter their name and the room code, then pick a team. You need at least two players per team.</p>
        ${isHost(V) ? '<p class="mute">Keep this tab open: your browser is running the game for everyone.</p>' : ''}</div>
      <div class="codebox"><span>Room code</span><b>${esc(V.room)}</b><button class="btn sm" data-act="copy">Copy invite link</button></div>
    </div>
    <div class="tcols">${column('A')}${column('B')}</div>
    <div class="actions">${isHost(V) ? hostControls : `<p class="mute">${SIGNAL}Waiting for ${esc(nameOf(V, V.host))} to start the game.</p>`}</div>`;
}

function cluePhase(V, L) {
  const k = V.myTeam, o = OPP[k], T = V.teams[k], O = V.teams[o];
  const iAmEncryptor = T.enc === V.me;
  const status = statusLine(V, [T.sent ? 'clues sent' : 'writing clues', T.sent], [O.sent ? 'clues sent' : 'writing clues', O.sent]);

  if (iAmEncryptor && !T.sent && T.code) {
    const fields = T.code.map((d, i) => `<label class="field"><span>Clue for <b>${d}</b> · ${esc(T.words[d - 1])}</span>
      <input id="clue${i}" type="text" maxlength="40" value="${esc(L['clue' + i] || '')}" data-keep></label>`);
    return `<h2>You’re the encryptor this round</h2>
      <p class="mute">Write one clue for each number, in this order. Your team sees only the clues, and so does ${TN[o]}.</p>
      <div class="encgrid t${k}">${ticket(T.code, T.words)}
        <form id="clueform" class="clues" autocomplete="off">${fields.join('')}
          <div class="actions" style="margin-top:4px"><button class="btn team" type="submit">Send clues</button>
          <button class="btn ghost" type="button" data-act="pass">Pass to a teammate</button></div></form></div>${status}`;
  }

  if (T.sent) {
    const rows = T.clues.map((c, i) => `<div class="row"><span class="clue">${esc(c)}</span>${iAmEncryptor && T.code ? `<span class="mute">for ${T.code[i]}</span>` : ''}</div>`);
    return `<h2>${iAmEncryptor ? 'Clues sent' : 'Your team’s clues are in'}</h2>
      <p class="mute">${O.sent ? 'Both teams are ready.' : `${SIGNAL}Waiting for ${TN[o]}’s encryptor, ${esc(nameOf(V, O.enc))}.`}</p>
      <div class="tx t${k}">${rows.join('')}</div>${status}`;
  }

  const offline = V.players[T.enc] && !V.players[T.enc].online;
  return `<h2>${esc(nameOf(V, T.enc))} is writing your clues</h2>
    <p class="wait mute">${SIGNAL}They’re looking at your team’s secret code. Look over both boards while you wait.</p>
    ${offline ? `<div class="actions"><span class="bad">${esc(nameOf(V, T.enc))} is offline.</span><button class="btn team t${k}" data-act="takeover">Take over as encryptor</button></div>` : ''}
    ${status}`;
}

/** A row of 1–4 buttons per clue. `draft` marks the picked digits; null shows none. */
function pickerRows(which, clues, draft, editable) {
  return clues.map((c, i) => {
    const buttons = [1, 2, 3, 4].map((v) => {
      const on = !!draft && draft[i] === v;
      const attrs = editable ? `data-pick="${which}" data-i="${i}" data-v="${v}"` : 'disabled';
      return `<button class="d${on ? ' on' : ''}" id="pk-${which}-${i}-${v}" ${attrs} aria-pressed="${on}" aria-label="${v}">${v}</button>`;
    });
    return `<div class="row"><span class="clue">${esc(c)}</span><div class="pick" role="group" aria-label="Number for clue ${i + 1}">${buttons.join('')}</div></div>`;
  }).join('');
}

function guessPhase(V) {
  const k = V.myTeam, o = OPP[k], T = V.teams[k], O = V.teams[o];
  const iAmEncryptor = T.enc === V.me;
  const locked = T.myLock;
  const canIntercept = V.round >= INTERCEPT_FROM;

  const decode = `<div class="tx t${k}"><h3><span class="sw"></span>Decode your team’s clues</h3>
    <p class="note">${iAmEncryptor ? 'You wrote these, so stay quiet and let your team work it out.' : 'Which of your words does each clue point to? Your teammates see your picks live.'}</p>
    ${pickerRows('decode', T.clues, locked ? locked.decode : T.draft.decode, !locked && !iAmEncryptor)}</div>`;

  const intercept = `<div class="tx t${o}"><h3><span class="sw"></span>Intercept ${TN[o]}’s code</h3>
    <p class="note">${canIntercept ? 'Use their clue log below to guess which number each clue is for.' : 'No intercepts in round 1: there’s nothing to go on yet. Study their clues for later.'}</p>
    ${pickerRows('intercept', O.clues, canIntercept ? (locked ? locked.intercept : T.draft.intercept) : null, canIntercept && !locked)}</div>`;

  return `<h2>${locked ? 'Locked in' : 'Crack the codes'}</h2>
    <p class="mute">${locked ? `${SIGNAL}Waiting for ${TN[o]} to lock in.` : 'Talk it over in team chat, then anyone on your team can lock in.'}</p>
    ${iAmEncryptor && T.code ? `<div class="mycode">Your code was ${ticket(T.code)}</div>` : ''}
    ${decode}${intercept}
    <div class="actions">${locked ? '<button class="btn ghost" data-act="unlock">Unlock to change</button>' : `<button class="btn team t${k}" data-act="lock">Lock in our answers</button>`}</div>
    ${statusLine(V, [T.locked ? 'locked in' : 'thinking', T.locked], [O.locked ? 'locked in' : 'thinking', O.locked])}`;
}

function revealPhase(V) {
  const card = (t) => {
    const r = V.result[t], o = OPP[t], words = V.teams[t].words;
    const clues = r.clues.map((c, i) => `<li><b>${r.code[i]}</b>${esc(c)}${words ? ` <small>(${esc(words[r.code[i] - 1])})</small>` : ''}</li>`);
    const decoded = r.decOk ? `✓ ${TN[t]} decoded it.` : `✗ ${TN[t]} guessed ${r.decode.join('·')}. One fumble.`;
    const intercepted = !r.intercept
      ? `${TN[o]} couldn’t intercept in round 1.`
      : r.icpOk ? `✗ ${TN[o]} intercepted it! One intercept for ${TN[o]}.` : `✓ ${TN[o]} guessed ${r.intercept.join('·')} and missed.`;
    return `<div class="res t${t}"><h3>${TN[t]}’s code<small>Clues by ${esc(nameOf(V, r.enc))}</small></h3>
      ${ticket(r.code, null, true)}<ul class="rclues">${clues.join('')}</ul>
      <p class="${r.decOk ? 'ok' : 'bad'}">${decoded}</p>
      <p class="${r.intercept ? (r.icpOk ? 'bad' : 'ok') : 'mute'}">${intercepted}</p></div>`;
  };
  const next = { next: 'Next round', tiebreak: 'Go to the tiebreak' }[V.after] || 'See who won';
  return `<h2>Round ${V.round} results</h2>
    <div class="results">${card(V.myTeam)}${card(OPP[V.myTeam])}</div>
    ${V.reason ? `<p class="verdict">${esc(V.reason)}</p>` : ''}
    <div class="actions"><button class="btn" data-act="next">${next}</button><span class="mute">Anyone can move on.</span></div>`;
}

function tiebreakPhase(V, L) {
  const k = V.myTeam, o = OPP[k], T = V.teams[k], O = V.teams[o];
  const status = statusLine(V, [T.tbIn ? 'locked in' : 'thinking', T.tbIn], [O.tbIn ? 'locked in' : 'thinking', O.tbIn]);
  if (T.tb) {
    const guesses = T.tb.guess.map((g, i) => `${i + 1}. ${esc(g || '—')}`).join(', ');
    return `<h2>Locked in</h2><p class="mute">${SIGNAL}Your guesses for ${TN[o]}’s words: ${guesses}. Waiting for ${TN[o]}.</p>${status}`;
  }
  const fields = [0, 1, 2, 3].map((i) => `<label class="field"><span>Their word ${i + 1}</span>
    <input id="tb${i}" type="text" maxlength="30" value="${esc(L['tb' + i] || '')}" data-keep></label>`);
  return `<h2>Tiebreak: name ${TN[o]}’s four words</h2>
    <p class="mute">${esc(V.reason)} Use their clue log below. The team that names more of the other team’s words wins. Plurals count.</p>
    <form id="tbform" class="tbgrid t${k}" autocomplete="off">${fields.join('')}
      <div class="actions"><button class="btn team" type="submit">Lock in our guesses</button>
      <span class="mute">Agree in team chat first: one lock-in counts for the whole team.</span></div></form>${status}`;
}

function overPhase(V) {
  const w = V.winner, r = V.tbResult;
  const tiebreak = !r ? '' : `<div class="results">${TEAMS.map((t) => {
    const o = OPP[t], guess = V.teams[t].tb?.guess || [];
    const items = V.teams[o].words.map((x, i) => `<li class="${r[t].m[i] ? 'ok' : 'bad'}">${esc(guess[i] || '—')} <span class="mute">(${esc(x)})</span></li>`);
    return `<div class="tbres t${t}"><h3>${TN[t]} named ${r[t].n} of 4</h3><ul>${items.join('')}</ul></div>`;
  }).join('')}</div>`;
  return `<div class="banner ${w ? 't' + w : ''}"><h2>${w ? `${TN[w]} wins!` : 'It’s a draw'}</h2><p>${esc(V.reason)}</p></div>${tiebreak}
    <p class="mute" style="margin-top:14px">Both teams’ words are now revealed on the boards below.</p>
    <div class="actions">${isHost(V) ? '<button class="btn" data-act="reset">New game with these players</button>' : `<p class="mute">${esc(nameOf(V, V.host))} can start a new game.</p>`}</div>`;
}

const PHASES = { clue: cluePhase, guess: guessPhase, reveal: revealPhase, tiebreak: tiebreakPhase, over: overPhase };

// ---------------------------------------------------------------- boards, chat, side

/** A team's four keys, with every clue given so far listed under its number. */
function board(V, t, mine) {
  const T = V.teams[t];
  const columns = [[], [], [], []];
  for (const h of T.history) h.code.forEach((d, i) => columns[d - 1].push({ r: h.r, clue: h.clues[i] }));
  const title = mine
    ? `Your words <small>${TN[t]}. Only your team can see these.</small>`
    : `${TN[t]}’s transmissions <small>${T.words ? 'Their words, revealed.' : 'Every clue they’ve given, sorted by number.'}</small>`;
  const keys = [0, 1, 2, 3].map((i) => {
    const log = columns[i].map((x) => `<li><span>${esc(x.clue)}</span><small>R${x.r}</small></li>`).join('') || '<li class="none">No clues yet</li>';
    const word = T.words ? esc(T.words[i]) : '<span class="q">?</span>';
    return `<div class="key"><div class="cap"><b class="n">${i + 1}</b><span class="win">${word}</span></div><ul class="log">${log}</ul></div>`;
  });
  return `<section class="board t${t}"><h2><span class="sw"></span>${title}</h2><div class="keys">${keys.join('')}</div></section>`;
}

function chat(V, L) {
  const k = V.myTeam;
  const tab = L.tab === 'all' || !k ? 'all' : 'team';
  const lists = { team: k ? V.teams[k].chat : [], all: V.chat };
  L.seen = L.seen || {};
  const lastTs = (list) => (list.length ? list[list.length - 1].ts : 0);
  const unread = (x) => (x === tab ? 0 : lists[x].filter((m) => m.ts > (L.seen[x] || 0) && m.from !== V.me).length);
  L.seen[tab] = lastTs(lists[tab]);
  const tabButton = (x, label) => {
    const n = unread(x);
    return `<button role="tab" aria-selected="${tab === x}" data-act="tab" data-tab="${x}">${label}${n ? `<span class="badge">${n}</span>` : ''}</button>`;
  };
  const messages = lists[tab].map((m) => {
    const p = V.players[m.from];
    return `<p class="msg"><b class="${p ? 't' + p.team : ''}">${esc(p ? p.name : 'Someone')}</b> ${esc(m.text)}</p>`;
  }).join('');
  const empty = tab === 'team' ? `Only ${TN[k]} can read this. Talk tactics here.` : 'Everyone in the room can read this.';
  return `<section class="card chat ${k ? 't' + k : ''}">
    <div class="tabs" role="tablist">${k ? tabButton('team', `${TN[k]} chat`) : ''}${tabButton('all', 'Everyone')}</div>
    <div id="chatlog" class="chatlog">${messages || `<p class="mute">${empty}</p>`}</div>
    <form id="chatform" class="chatin" autocomplete="off">
      <input id="chatin" type="text" maxlength="240" aria-label="Message" placeholder="${tab === 'team' ? 'Message your team' : 'Message everyone'}" value="${esc(L.chatin || '')}" data-keep>
      <button class="btn sm" type="submit">Send</button></form></section>`;
}

function playersCard(V) {
  const teams = TEAMS.map((t) => `<div class="pteam t${t}"><h4><span class="sw"></span>${TN[t]}</h4>
    <ul class="ppl">${V.teams[t].members.map((id) => playerItem(V, id)).join('') || '<li class="mute">Nobody</li>'}</ul></div>`);
  return `<section class="card"><h3 class="ct">Players</h3>${teams.join('')}</section>`;
}

const HOW_TO = `<section class="card howto"><h3 class="ct">How a round works</h3><ol>
  <li>Each team has four secret words, numbered 1 to 4.</li>
  <li>An encryptor gets a code like 3·1·4 and writes a clue for each of those words, in order.</li>
  <li>Your team guesses your code. From round 2, you also try to guess the other team’s.</li>
  <li>Guess theirs right: one intercept. Miss your own: one fumble.</li>
  <li>Two intercepts wins. Two fumbles loses.</li></ol></section>`;

// ---------------------------------------------------------------- render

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
  landing.hidden = true;
  foot.hidden = true;
  game.hidden = false;

  if (L.round !== V.round) {
    L.round = V.round;
    for (const id of ROUND_INPUTS) delete L[id];
  }

  // Remember focus, cursor and chat scroll so the rebuild doesn't disturb typing.
  const active = document.activeElement;
  const focusId = active && active.id;
  const selStart = active && active.selectionStart;
  const selEnd = active && active.selectionEnd;
  const log = $('#chatlog');
  const chatAtBottom = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 60;

  const k = V.myTeam;
  let main;
  if (V.phase === 'lobby') main = lobby(V);
  else if (!k) main = '<h2>Joining…</h2>';
  else main = (PHASES[V.phase] || (() => ''))(V, L);
  const boards = V.phase === 'lobby' || !k ? '' : board(V, k, true) + board(V, OPP[k], false);
  const side = chat(V, L) + (V.phase === 'lobby' ? HOW_TO : playersCard(V));

  game.innerHTML = `${header(V, L)}<main class="wrap">
    <div class="mainc"><section class="panel ${k ? 't' + k : ''}" aria-live="polite">${main}</section>${boards}</div>
    <aside class="side">${side}</aside></main>`;

  if (focusId) {
    const el = document.getElementById(focusId);
    if (el) {
      el.focus({ preventScroll: true });
      try {
        if (selStart != null) el.setSelectionRange(selStart, selEnd);
      } catch {
        // not a text input
      }
    }
  }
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
