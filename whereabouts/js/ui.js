// Rendering. render() rebuilds the game screen from state.view (what this
// player may see, made by viewFor in rules.js) and keeps typing, focus and the
// chat scroll position intact across rebuilds.
//
// Anything that came from another player (names, chat) or from the host (place
// names and roles, which a host running changed code could set) is passed
// through esc() before it goes into HTML.
import { PHASES, ENDS, LIVE, MINUTE_CHOICES, ROUND_CHOICES, MIN_SEATS, MAX_SEATS, POINTS, VOTE_SECS, FINAL_SECS, LAST_SECS, PASS_AFTER, PAIR_FROM, caughtBy } from './rules.js';
import { PACKS } from './places.js';
import { notesFor, markOf, peopleFor, personMarkOf, sharedNotes } from './notes.js';
import { soundOn } from '../../common/sound.js';
import { rememberFocus, restoreFocus, announce, holdWhileBusy, coerceView, esc, fresh } from '../../common/dom.js';
import { armed, inviteBox, signal, confetti } from '../../common/page.js';
import { reactionsBar } from '../../common/chat.js';
import { markHtml, myMarkButton } from '../../common/profile.js';
import { lookHtml } from '../../common/looking.js';
import { moveRoomBox } from '../../common/games.js';
/** @import { View, Local, PageState, PastRound } from './types.d.ts' */

/** @type {PageState} */
export const state = {
  view: null, // the latest view; null shows the landing page
  status: '', // connection banner text, '' when all is well
  viewAt: 0, // when the latest view arrived, on this device's clock (clocks and waits count from it)
  local: {}, // this tab only: typed chat, two-click confirms, a hidden card, animation memory
};

const $ = (s) => document.querySelector(s);

// What the fields of a view may hold, so a doctored view can't put markup on the page (see coerceView).
export const VIEW_SHAPE = {
  numbers: ['roundNo', 'rounds', 'gameNo', 'minutes', 'outsiders', 'listSize', 'deadlineIn', 'roundLeft', 'deal', 'asked', 'n', 'ts', 'nudges', 'nudgeIn', 'takeIn',
    'passIn', 'awayIn', 'pts', 'r', 'left', 'nextIn', 'games', 'played', 'won', 'total', 'asOut', 'outWon', 'catches'],
  oneOf: { phase: PHASES, end: ENDS, winner: ['outsider', 'group'], turn: ['taken', 'passed'] },
  text: ['room', 'host', 'me', 'id', 'name', 'mark', 'packs', 'upNext', 'place', 'role', 'ids', 'list', 'asker', 'from', 'to', 'nudgeBy', 'accused',
    'by', 'target', 'voted', 'yes', 'no', 'none', 'held', 'myPick', 'caught', 'outsider', 'others', 'guess', 'winners', 'text', 'ruledOut', 'maybe', 'suspect', 'trust'],
  flags: ['withRoles', 'online', 'plays', 'ticking', 'paused', 'outside', 'mine', 'passed', 'elsewhere'],
  maps: ['players'],
  groups: ['settings', 'card', 'round', 'who', 'log', 'vote', 'accusations', 'suspects', 'shared', 'result', 'cards', 'gains', 'score', 'history', 'chat', 'stats'],
};
/** Cleans a view from the host before anything is drawn from it. */
export const cleanView = (view) => coerceView(view, VIEW_SHAPE);

// ---------------------------------------------------------------- small pieces

const isHost = (/** @type {View} */ V) => V.host === V.me;
const live = (/** @type {View} */ V) => LIVE.includes(V.phase);
/** A player's name; for someone in the round who has since left the room, the name they had in it. */
const nameOf = (/** @type {View} */ V, id) => V.players[id]?.name || V.round?.who.find((x) => x.id === id)?.name || (V.score || []).find((x) => x.id === id)?.name || 'Someone';
/** A player's name as HTML, after the symbol they picked (if any). */
const nameHtml = (/** @type {View} */ V, id) => `${markHtml(V.players[id]?.mark)}${esc(nameOf(V, id))}`;
/** "you" or a player's name, as HTML. */
const youOr = (/** @type {View} */ V, id, you = 'you') => (id === V.me ? you : nameHtml(V, id));
/** Text with its first letter in capitals: place names and roles are kept in lower case, to read well in sentences. */
export const cap = (s) => String(s ?? '').charAt(0).toUpperCase() + String(s ?? '').slice(1);
/** Names as "Pat", "Pat and Sam" or "Pat, Sam and Jo" (HTML). */
const namesHtml = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);
/** Seconds as m:ss. */
export const clockText = (secs) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
const inRound = (/** @type {View} */ V) => !!V.round && V.round.ids.includes(V.me);
/** A list from a view, or [] if a doctored view left it out. */
const listOf = (x) => (Array.isArray(x) ? x : []);
/** Whether the round in view has two outsiders. */
const pair = (/** @type {View} */ V) => (V.round?.outsiders || 1) > 1;
/** A finished round's outsiders, from its result or a past round: the one its story is about first. */
export const outsidersOf = (r) => [r.outsider, ...(r.others || [])];
/** How many questions someone has had this round, in words. */
export const timesAsked = (n) => (!n ? 'not asked yet' : n === 1 ? 'asked once' : n === 2 ? 'asked twice' : `asked ${n} times`);
/**
 * With two outsiders chosen but fewer than PAIR_FROM lined up, a line by Start (or Play again) saying the
 * first round will have one, so it's no surprise; otherwise ''. From the view's line-up, as the host deals.
 */
const oneOutsiderLine = (/** @type {View} */ V) => {
  const n = V.upNext.length;
  if (V.settings.outsiders !== 2 || n < MIN_SEATS || n >= PAIR_FROM) return '';
  return `<span class="mute">${esc(n)} playing: the first round will have one outsider. Two need ${PAIR_FROM} players or more.</span>`;
};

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

/** A clock counting down `ms` from when the view arrived, as m:ss that main.js keeps up to date. */
const countdown = (ms) => `<b data-until="${esc(state.viewAt + ms)}">${clockText(Math.ceil(waitLeft(ms) / 1000))}</b>`;

/** The places on the list grouped by their pack, in the packs' order: [{ name, places: [[place, index in list]] }]. */
export function listByPack(list) {
  const groups = Object.values(PACKS).map((p) => ({ name: p.name, names: new Set(p.places.map((x) => x.name)), places: [] }));
  const other = { name: 'Other places', names: null, places: [] };
  list.forEach((place, i) => (groups.find((g) => g.names.has(place)) || other).places.push([place, i]));
  return [...groups, other].filter((g) => g.places.length);
}

// ---------------------------------------------------------------- round stories

/**
 * How a round ended, as one plain sentence of HTML (two, with two outsiders), for its result and the
 * game's recap. `r` is the round's result or a past round: { end, outsider, others, caught, by,
 * target, guess, place }, where `outsider` is the one the story is about.
 */
export function storyHtml(/** @type {View} */ V, r) {
  const o = nameHtml(V, r.outsider);
  const others = r.others || [];
  const two = others.length > 0;
  const an = two ? 'an outsider' : 'the outsider';
  const both = namesHtml(outsidersOf(r).map((id) => nameHtml(V, id)));
  const rest = two ? ` The other outsider was ${namesHtml(others.map((id) => nameHtml(V, id)))}.` : '';
  const caughtBoth = (r.caught || []).length > 1; // the vote when time was up caught both outsiders
  const the = (p) => `the ${esc(p)}`;
  switch (r.end) {
    case 'caught': return `${nameHtml(V, r.by)} accused ${o}, everyone agreed, and ${o} was ${an}.${rest}`;
    case 'framed': return `${nameHtml(V, r.by)} accused ${nameHtml(V, r.target)} and everyone agreed, but ${two ? `the outsiders were ${both}` : `the outsider was ${o}`}.`;
    case 'named': return `${o}, ${an}, named the place: ${the(r.place)}.${rest}`;
    case 'wrong': return `${o}, ${an}, guessed ${the(r.guess)}, but it was ${the(r.place)}.${rest}`;
    case 'escaped': return two ? `Time ran out, and the vote didn’t single out the outsiders, ${both}.` : `Time ran out, and the vote didn’t single out ${o}, the outsider.`;
    case 'stolen': return caughtBoth
      ? `Time ran out and the vote caught both outsiders, ${both}. ${o} then named ${the(r.place)}.`
      : `Time ran out and the vote caught ${o}, ${an}, who then named ${the(r.place)}.${rest}`;
    case 'cornered':
      if (caughtBoth) {
        return r.guess
          ? `Time ran out and the vote caught both outsiders, ${both}. ${o} guessed ${the(r.guess)}. It was ${the(r.place)}.`
          : `Time ran out and the vote caught both outsiders, ${both}, and neither named a place in time.`;
      }
      return r.guess
        ? `Time ran out and the vote caught ${o}, ${an}, who guessed ${the(r.guess)}. It was ${the(r.place)}.${rest}`
        : `Time ran out and the vote caught ${o}, ${an}, who didn’t name a place in time.${rest}`;
    default: return 'The host called off the round, with someone gone. Nobody scores.';
  }
}

/** The round's headline. */
function winnerLine(r) {
  const two = (r.others || []).length > 0;
  if (r.end === 'void') return 'Round called off';
  if (r.end === 'stolen') return two ? 'The outsiders steal the round!' : 'The outsider steals the round!';
  if (r.winner === 'outsider') return two ? 'The outsiders win the round!' : 'The outsider wins the round!';
  return 'The group wins the round!';
}

// ---------------------------------------------------------------- header

function header(/** @type {View} */ V, /** @type {Local} */ L) {
  const what = { lobby: 'Waiting room', over: 'Game over' }[V.phase] || `Round ${esc(V.roundNo)} of ${esc(V.rounds)}`;
  const watching = live(V) && !inRound(V) ? ' · watching' : '';
  // During a round, phones leave out the room code to keep the header short (styles.css); it's back between games.
  const playing = V.phase !== 'lobby' && V.phase !== 'over';
  return `<header class="bar${playing ? ' playing' : ''}"><span class="brand">Whereabouts</span>
    <div class="meta"><span class="round">${what}${watching}</span>
      <button class="chip" id="roomchip" data-act="copy" title="Copy the invite">Room <b>${esc(V.room)}</b></button>
      <button class="btn ghost sm" data-act="leave">${armed(L.arm, 'leave') ? 'Sure? Leave' : 'Leave'}</button></div>
    <span class="rm">${what}${watching}</span></header>
    ${state.status ? `<div class="net" role="status">${esc(state.status)}</div>` : ''}`;
}

// ---------------------------------------------------------------- lobby

// A player's own mark on someone in the round (notes.js), in words.
const PERSON_WORDS = { '': 'not marked', suspect: 'suspect', trust: 'trust' };

/**
 * A row of a list of players. `pm`: during a round, your own mark on them ('', 'suspect' or 'trust'), and
 * their name is a button that moves it on; null for no button (yourself, someone not in the round, a
 * covered card).
 */
function playerItem(/** @type {View} */ V, id, { tags = '', mine = false, pm = null } = {}) {
  const p = V.players[id];
  if (!p) return `<li><i class="dot"></i><span class="who"><span class="pn">${esc(nameOf(V, id))}</span><em>left</em></span></li>`;
  const lockedIn = live(V) && V.round.ids.includes(id); // in the round: removed only once it's over (rules.js)
  const canRemove = isHost(V) && id !== V.me && !lockedIn;
  const canHost = isHost(V) && id !== V.me && p.online;
  const sure = (what) => armed(state.local.arm, what + ':' + id);
  const actions = [
    canHost ? `<button class="x" data-act="handoff" data-id="${esc(id)}" title="Move the game to ${esc(p.name)}’s browser">${sure('handoff') ? 'Sure? Make host' : 'Make host'}</button>` : '',
    canRemove ? `<button class="x" data-act="kick" data-id="${esc(id)}" title="Remove ${esc(p.name)} from the room">${sure('kick') ? 'Sure? Remove' : 'Remove'}</button>` : '',
  ].join('');
  // your own symbol is a button that lets you pick another (setup.js opens the picker), once on the page
  const mark = mine && id === V.me ? myMarkButton(p.mark) : markHtml(p.mark);
  const name = pm == null ? `<span class="pn">${mark}${esc(p.name)}</span>`
    : `<button class="pn tapname" data-act="suspicion" data-id="${esc(id)}" title="Mark ${esc(p.name)} for yourself: suspect, then trust, then clear">${mark}${esc(p.name)}<span class="sr">: ${PERSON_WORDS[pm]}</span></button>`
      + (pm ? `<em class="pm ${pm}" aria-hidden="true">${PERSON_WORDS[pm]}</em>` : '');
  return `<li>
    <i class="dot${p.online ? ' on' : ''}" title="${p.online ? 'Online' : 'Offline'}"></i>
    <span class="who">${name}
      ${id === V.me ? '<em>you</em>' : ''}${id === V.host ? '<em>host</em>' : ''}${tags}${p.online ? '' : '<em>offline</em>'}${lookHtml(p)}</span>
    ${actions ? `<span class="acts">${actions}</span>` : ''}
  </li>`;
}

/** Who'd play (in the order they came), and who's watching. More than MAX_SEATS online: the rest wait for a place. */
function seatLists(/** @type {View} */ V) {
  const ids = Object.keys(V.players);
  const playing = ids.filter((id) => V.players[id].plays);
  const up = new Set(V.upNext);
  // the order the host plays them in: upNext first (by when they came), then anyone offline, then anyone waiting for a place
  const order = [...V.upNext, ...playing.filter((id) => !up.has(id) && !V.players[id].online), ...playing.filter((id) => !up.has(id) && V.players[id].online)];
  return { playing: order, watching: ids.filter((id) => !V.players[id].plays), up };
}

/**
 * Every pack's places, each folded under the pack's name, so anyone in the waiting room (not just the
 * host) can look through them before the game starts. Each fold stays open or shut in this tab (main.js).
 */
function packBrowser(/** @type {View} */ V, /** @type {Local} */ L) {
  const open = L.peek || {};
  const folds = Object.entries(PACKS).map(([id, p]) => {
    const names = p.places.map((x) => x.name).sort((a, b) => a.localeCompare(b));
    const chosen = V.settings.packs.includes(id) ? ' · in play' : '';
    return `<details class="peek" id="peek-${esc(id)}"${open[id] ? ' open' : ''}><summary id="peeksum-${esc(id)}">${esc(p.name)} <small>${esc(p.places.length)}${chosen}</small></summary>
      <ul class="peeklist">${names.map((n) => `<li>${esc(cap(n))}</li>`).join('')}</ul></details>`;
  }).join('');
  return `<div class="browse"><h3>What’s in each pack <small>tap one to see its places</small></h3><div class="peeks">${folds}</div></div>`;
}

function settingsPanel(/** @type {View} */ V, /** @type {Local} */ L) {
  const S = V.settings;
  if (!isHost(V)) {
    const packs = S.packs.map((id) => PACKS[id]?.name).filter(Boolean).join(', ') || 'none';
    return `<div class="settings readonly"><h3 class="sethead">Game settings <small>chosen by the host</small></h3>
      <p><b>Places:</b> ${esc(packs)} (${esc(S.listSize)} in all)</p>
      <p><b>Rounds:</b> ${esc(S.rounds)} · <b>Each round:</b> ${esc(S.minutes)} minutes · <b>Roles:</b> ${S.withRoles ? 'everyone but the outsider gets one' : 'off, just the place'}</p>
      <p><b>Outsiders:</b> ${S.outsiders === 2 ? `two in a round of ${PAIR_FROM} players or more, who don’t know about each other (one with fewer)` : 'one'}</p>
      ${packBrowser(V, L)}</div>`;
  }
  const packs = Object.entries(PACKS).map(([id, p]) => {
    const on = S.packs.includes(id);
    return `<label class="pack${on ? ' on' : ''}"><input type="checkbox" data-pack="${id}"${on ? ' checked' : ''}>${esc(p.name)} <small>${p.places.length} · ${esc(p.blurb)}</small></label>`;
  });
  const choices = (list, now, label) => list.map((n) => `<option value="${n}"${n === now ? ' selected' : ''}>${label(n)}</option>`).join('');
  return `<div class="settings">
    <h3 class="sethead">Game settings <small>only you can change these, and this browser remembers them for your next room</small></h3>
    <div><h3>Places</h3><div class="packs">${packs.join('')}</div>
      <p class="hint">${esc(S.listSize)} places in play. Everyone sees the list during a round, the outsider included. A place doesn’t come up twice tonight until the list runs short.</p></div>
    ${packBrowser(V, L)}
    <div class="setrow">
      <label class="sel">Rounds <select id="rounds">${choices(ROUND_CHOICES, S.rounds, (n) => n)}</select></label>
      <label class="sel">Each round <select id="minutes">${choices(MINUTE_CHOICES, S.minutes, (n) => `${n} minutes`)}</select></label>
      <label class="sel">Roles <select id="withRoles">${[['1', 'A role at the place'], ['0', 'Just the place']].map(([v, label]) => `<option value="${v}"${(v === '1') === S.withRoles ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
      <p class="hint">More players need longer rounds: about a minute each works well. Roles give people something to answer from (the baker, a customer…), so the outsider has more to listen for.</p></div>
    <div class="setrow">
      <label class="sel">Outsiders <select id="outsiders">${[[1, 'One'], [2, `Two, with ${PAIR_FROM} players or more`]].map(([n, label]) => `<option value="${n}"${n === S.outsiders ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
      <p class="hint">Two outsiders don’t know about each other, and win or lose together: catch either one and the group wins. A round of fewer than ${PAIR_FROM} players has one.</p></div>
  </div>`;
}

function lobby(/** @type {View} */ V, /** @type {Local} */ L) {
  const { playing, watching, up } = seatLists(V);
  const me = V.players[V.me];
  const item = (id) => playerItem(V, id, { mine: true, tags: V.players[id]?.plays && V.players[id].online && !up.has(id) ? '<em>waiting for a place</em>' : '' });
  const ready = V.upNext.length >= MIN_SEATS;
  const hostControls = `<button class="btn" data-act="start" ${ready ? '' : 'disabled'}>Start the game</button>
    ${ready ? oneOutsiderLine(V) : `<span class="mute">You need at least ${MIN_SEATS} players online.</span>`}`;
  return `<div class="lobby-top">
      <div style="flex:1 1 280px"><h2>Waiting room</h2>
        ${isHost(V)
    ? `<p class="mute">Friends open this page, enter their name and the room code. ${MIN_SEATS} to ${MAX_SEATS} people play each round; anyone else watches.</p>
        <p class="mute">Keep this tab open: your browser is running the game for everyone. If you need to go, click Leave and the game moves to another player’s browser.</p>`
    : `<p class="mute">You’re in. ${me?.plays ? 'You’re playing.' : 'You’re watching.'} Now wait for ${esc(nameOf(V, V.host))} to start.</p>`}</div>
      ${inviteBox(V.room, L.qr)}
    </div>
    <div class="seats">
      <div class="seatcol"><h3>Playing <small>${esc(Math.min(playing.length, MAX_SEATS))} of ${MAX_SEATS}</small></h3>
        <ul class="ppl">${playing.map(item).join('') || '<li class="mute">Nobody yet</li>'}</ul></div>
      <div class="seatcol"><h3>Watching</h3>
        <ul class="ppl">${watching.map(item).join('') || '<li class="mute">Nobody</li>'}</ul></div>
    </div>
    <div class="actions">${me?.plays ? '<button class="btn ghost sm" data-act="watch">Watch instead</button>' : '<button class="btn ghost sm" data-act="play">Play</button>'}</div>
    ${settingsPanel(V, L)}
    <div class="actions">${isHost(V) ? hostControls : `<p class="mute">${signal()}Waiting for ${esc(nameOf(V, V.host))} to start the game.</p>`}</div>
    ${isHost(V) ? moveRoomBox('whereabouts/', L.arm) : ''}`;
}

// ---------------------------------------------------------------- a round: pieces

/**
 * Your card: the place and your role, or that you're the outsider. It can be covered, for anyone sitting
 * beside you. The outsider's card is the same paper tag as everyone else's, laid out the same way (a
 * role line too, with roles on), so it can't be told apart across a table: only the words differ.
 */
function cardBox(/** @type {View} */ V, /** @type {Local} */ L) {
  const c = V.card;
  if (!c) return '';
  if (L.hide) {
    return `<section class="tag shut" aria-label="Your card"><p>Your card is covered.</p>
      <button class="btn ghost sm" id="hidecard" data-act="hide" aria-pressed="true">Show my card</button></section>`;
  }
  const hide = '<button class="btn ghost sm" id="hidecard" data-act="hide" aria-pressed="false">Cover</button>';
  // with two outsiders, "an outsider": the card never says who the other is
  const [lbl, where, role] = c.outside
    ? ['You’re', pair(V) ? 'an outsider' : 'the outsider', V.settings.withRoles ? 'Work out the place' : '']
    : ['You’re at', cap(c.place), c.role ? cap(c.role) : ''];
  return `<section class="tag" aria-label="Your card"><div class="tagtop"><span class="lbl">${lbl}</span>${hide}</div>
    <b class="where">${esc(where)}</b>
    ${role ? `<span class="lbl">Your role</span><b class="role">${esc(role)}</b>` : ''}</section>`;
}

/** The round's clock, with the host's pause button. While a vote is on, it's stopped where it was. */
function roundClock(/** @type {View} */ V) {
  if (V.roundLeft == null) return '';
  const host = isHost(V) && (V.phase === 'play' || V.phase === 'accuse');
  const button = !host ? '' : V.paused
    ? '<button class="btn sm" data-act="clock" data-op="resume">Start the clock</button>'
    : '<button class="btn sm" data-act="clock" data-op="pause">Pause</button>';
  const secs = Math.ceil((V.ticking ? waitLeft(V.roundLeft) : V.roundLeft) / 1000);
  const shown = V.ticking ? countdown(V.roundLeft) : `<b>${clockText(secs)}</b>`;
  const text = V.paused ? 'The host paused the clock at' : V.phase === 'accuse' ? 'The clock stopped for the vote at' : 'Time left';
  const urgent = V.ticking && secs <= 30 ? ' urgent' : '';
  return `<p class="clock${V.ticking ? '' : ' paused'}${urgent}" role="timer"${V.ticking ? ' data-urgent="30"' : ''}>${text} ${shown}${button ? `<span class="clockctl">${button}</span>` : ''}</p>`;
}

/**
 * How many outsiders the round has, when the host chose two: the same words for everyone, so nobody
 * can tell anything from them. With fewer than PAIR_FROM players, a round has one.
 */
function pairLine(/** @type {View} */ V) {
  if (pair(V)) return '<p class="note pairnote">Two outsiders this round. Neither knows who the other is, and they win or lose together.</p>';
  if (V.settings.outsiders === 2) return `<p class="note pairnote">One outsider this round: two need ${PAIR_FROM} players or more.</p>`;
  return '';
}

/** The clock on a vote, or on a caught outsider's last guess. */
const voteClock = (/** @type {View} */ V, text) => (V.deadlineIn == null ? '' : `<p class="clock vclock" role="timer" data-urgent="10">${text} ${countdown(V.deadlineIn)}</p>`);

/** How many questions a player in the round has had this round. */
const askedOf = (/** @type {View} */ V, id) => V.round?.who.find((x) => x.id === id)?.asked || 0;

/** Who the asker may ask: as in rules.js, everyone else in the round who's online, but not whoever just asked them unless nobody else is there. */
function askable(/** @type {View} */ V) {
  const R = V.round;
  const here = R.ids.filter((id) => id !== V.me && V.players[id]?.online);
  const others = here.filter((id) => id !== R.from);
  return others.length ? others : here;
}

/**
 * Players in the order the asker's Ask buttons go: whoever has had the fewest questions this round first,
 * so the quiet ones get asked too. Players who have had as many stay in the round's order, so the buttons
 * don't jump about.
 */
export const quietFirst = (/** @type {View} */ V, ids) => ids.slice().sort((a, b) => askedOf(V, a) - askedOf(V, b));

/** Whose turn it is to ask, the latest question, a nudge or taking an absent asker's turn, and the questions so far. */
function questions(/** @type {View} */ V, /** @type {Local} */ L) {
  const R = V.round;
  const asker = R.asker;
  const mine = asker === V.me;
  const latest = R.log[R.log.length - 1];
  // the question the asker is answering; none when they go first, or took the turn of someone who dropped out
  const asked = latest && R.from && latest.from === R.from && latest.to === asker ? latest : null;
  // the latest question slides in when it's new, and stays put across rebuilds (fresh() in dom.js)
  const f = asked ? fresh(L, 'q', `${V.gameNo}:${V.roundNo}:${asked.n}`, { ms: 900 }) : null;
  const line = asked ? `<p class="qline${f ? ' new' : ''}"${f ? f.style : ''}><span>${youOr(V, asked.from, 'You')}</span><i><span aria-hidden="true">→</span><span class="sr"> asked </span></i><span>${youOr(V, asked.to)}</span></p>` : '';
  let body;
  if (mine) {
    const nudged = R.nudges ? `<p class="nudged" role="status">${esc(nameOf(V, R.nudgeBy))} sent a nudge: everyone is waiting for your question.</p>` : '';
    // by each name, how many questions they've had this round, and the fewest first, so the quiet ones get asked too
    const buttons = quietFirst(V, askable(V)).map((id) => {
      const n = askedOf(V, id);
      return `<button class="btn ghost sm ask" data-act="ask" data-id="${esc(id)}">Ask ${nameHtml(V, id)}<b class="qn" aria-hidden="true">${esc(n)}</b><span class="sr"> (${timesAsked(n)})</span></button>`;
    }).join('');
    const what = asked ? `${nameHtml(V, R.from)} asked you. Answer, out loud or in chat, then ask someone else.`
      : R.from ? `You’re taking ${nameHtml(V, R.from)}’s turn. Ask someone a question about the place, out loud or in chat.`
      : 'You go first. Ask someone a question about the place, out loud or in chat.';
    body = `${nudged}<p>${what}</p>
      <div class="actions asks">${buttons || '<span class="mute">Nobody else is online to ask.</span>'}</div>
      ${buttons ? '<p class="note">The number by each name: questions they’ve had this round. Whoever has had the fewest comes first.</p>' : ''}`;
  } else {
    const away = R.takeIn != null;
    const wait = waitSecs(R.takeIn);
    const take = !away ? '' : !inRound(V)
      ? `<p class="bad">${esc(nameOf(V, asker))} is offline.</p>`
      : `<div class="actions"><span class="bad">${esc(nameOf(V, asker))} is offline.</span>${wait
        ? `<span class="mute">You can take their turn in ${wait} s, if they’re not back by then.</span>`
        : '<button class="btn sm" data-act="take">Take their turn</button>'}</div>`;
    const nudgeReady = R.nudgeIn != null && waitLeft(R.nudgeIn) === 0;
    const sent = R.nudges ? `<span class="mute">${R.nudgeBy === V.me ? 'You' : esc(nameOf(V, R.nudgeBy))} sent a nudge.</span>` : '';
    const nudge = nudgeReady || sent ? `<div class="actions">${nudgeReady ? `<button class="btn ghost sm" data-act="nudge">Nudge ${esc(nameOf(V, asker))}</button>` : ''}${sent}</div>` : '';
    // for the host, once the asker has held the turn a long while: pass it to the next player (rules.js)
    const passReady = isHost(V) && R.passIn != null && waitLeft(R.passIn) === 0 && R.ids.some((id) => id !== asker && V.players[id]?.online);
    const pass = passReady ? `<div class="actions"><button class="btn ghost sm" data-act="pass">Pass ${esc(nameOf(V, asker))}’s turn on</button>
      <span class="mute">${esc(nameOf(V, asker))} has had the turn for ${PASS_AFTER / 1000} seconds. It goes to the next player in the round.</span></div>` : '';
    const what = asked ? `${youOr(V, asker)} answers, then asks someone.`
      : R.from ? `${nameHtml(V, asker)} took ${R.from === V.me ? 'your' : `${nameHtml(V, R.from)}’s`} turn, and asks next.`
      : `${nameHtml(V, asker)} goes first.`;
    body = `<p class="mute">${signal()}${what}</p>${take}${nudge}${pass}`;
  }
  const earlier = R.log.slice(0, -1).reverse().map((q) => `<li>${youOr(V, q.from, 'You')} asked ${youOr(V, q.to)}</li>`).join('');
  return `<div class="qbox">${line}${body}${earlier ? `<details class="qlog" id="qlog"${L.logOpen ? ' open' : ''}><summary id="qlogsum">Questions so far</summary><ol>${earlier}</ol></details>` : ''}</div>`;
}

/** Accusations voted on this round: who said what, now they're counted. */
function accusationsList(/** @type {View} */ V) {
  const list = V.round.accusations;
  if (!list.length) return '';
  const who = (ids) => namesHtml(ids.map((id) => youOr(V, id)));
  const items = list.map((x) => {
    const parts = [x.yes.length ? `yes: ${who(x.yes)}` : '', x.no.length ? `no: ${who(x.no)}` : '', x.none.length ? `didn’t vote: ${who(x.none)}` : ''].filter(Boolean).join('; ');
    return `<li>${youOr(V, x.by, 'You')} accused ${youOr(V, x.target)}${parts ? ` (${parts})` : ''}. ${x.passed ? 'Everyone agreed.' : 'Not everyone agreed, so play went on.'}</li>`;
  }).join('');
  return `<div class="accused"><h3>Accusations</h3><ul>${items}</ul></div>`;
}

/** For a player who hasn't accused anyone yet this round: a button for each other player (two clicks). */
function accuseBox(/** @type {View} */ V, /** @type {Local} */ L) {
  const R = V.round;
  if (!inRound(V) || V.phase !== 'play') return '';
  if (R.accused.includes(V.me)) return '<p class="mute note">You’ve made your accusation this round.</p>';
  const buttons = R.ids.filter((id) => id !== V.me).map((id) => {
    const sure = armed(L.arm, 'accuse:' + id);
    return `<button class="btn ghost sm accuse${sure ? ' sure' : ''}" data-act="accuse" data-id="${esc(id)}">${sure ? 'Sure? Accuse' : 'Accuse'} ${nameHtml(V, id)}</button>`;
  }).join('');
  const text = pair(V)
    ? 'Accuse them: the clock stops and everyone else votes. It takes every vote to catch them, and catching either outsider wins the round. You can accuse once a round.'
    : 'Accuse them: the clock stops and everyone else votes. It takes every vote to catch them, and you can accuse once a round.';
  return `<div class="accuse"><h3>${pair(V) ? 'Know who one is?' : 'Know who it is?'}</h3>
    <p class="note">${text}</p>
    <div class="actions">${buttons}</div></div>`;
}

// A player's own mark on a place (notes.js): in words for screen readers, and the sign in its circle.
const MARK_WORDS = { '': 'not marked', out: 'ruled out', maybe: 'maybe' };
const MARK_SIGNS = { '': '', out: '✕', maybe: '?' };

/**
 * The places that could be in play. Everyone sees the same list, laid out the same way, so they know
 * what the outsider is choosing between, and nothing on it picks out the place: a glimpse of it would
 * give it away. By each place is a circle anyone can tap to mark it for themselves (notes.js): ruled
 * out, then maybe, then clear. Only this tab ever sees the marks. An outsider names the place from
 * here too, by tapping its name twice; for everyone else the name is words drawn just the same.
 * A covered card covers the marks too: lots of places ruled out could look like an outsider's list.
 */
function placesBox(/** @type {View} */ V, /** @type {Local} */ L, canGuess) {
  const R = V.round;
  const covered = !!V.card && !!L.hide;
  const marks = covered ? Object.create(null) : notesFor(L, V);
  const groups = listByPack(R.list).map((g) => {
    const items = g.places.map(([place, i]) => {
      const m = markOf(marks, place);
      const name = esc(cap(place));
      const sign = `<span class="ring" aria-hidden="true">${MARK_SIGNS[m]}</span>`;
      const mark = covered ? `<span class="plmark">${sign}</span>`
        : `<button class="plmark" data-act="note" data-i="${i}">${sign}<span class="sr">${name}: ${MARK_WORDS[m]}</span></button>`;
      const sure = canGuess && armed(L.arm, 'guess:' + i);
      // the name: a button for an outsider who can name the place; otherwise, with the circle's button
      // already saying it, screen readers skip it
      const label = canGuess
        ? `<button class="plname" data-act="guess" data-i="${i}">${sure ? 'Sure? ' : '<span class="sr">Name </span>'}${name}</button>`
        : `<span class="plname"${covered ? '' : ' aria-hidden="true"'}>${name}</span>`;
      return `<li class="pl${m ? ' ' + m : ''}${sure ? ' sure' : ''}">${mark}${label}</li>`;
    }).join('');
    return `<div class="plgroup"><h4>${esc(g.name)}</h4><ul class="places">${items}</ul></div>`;
  }).join('');
  const caught = R.caught || [];
  let note;
  if (V.phase === 'last') {
    note = canGuess ? 'Name the place to steal the round. Tap its name twice.'
      : `${namesHtml(caught.map((id) => nameHtml(V, id)))} ${caught.length > 1 ? 'have' : 'has'} one last guess at the place, from this list.`;
  } else if (V.phase !== 'play') note = 'Naming the place waits until the vote is over.';
  else if (canGuess) note = `Think you know? Tap the place’s name twice to name it. Right, and ${pair(V) ? 'the outsiders win' : 'you win'} the round; wrong, and the group does.`;
  else note = `${pair(V) ? 'Both outsiders see' : 'The outsider sees'} this list too, and can name the place at any time outside a vote.`;
  const how = covered ? 'Your marks are hidden while your card is covered.'
    : 'Tap the circle by a place to mark it for yourself: ruled out, then maybe, then clear. Only you see your marks.';
  const title = `Places that could be in play <small>(${esc(R.list.length)})</small>`;
  const body = `<p class="note">${note}</p><p class="note">${how}</p>${groups}`;
  // A caught outsider's last guess is all about the list, so it's open for everyone.
  if (V.phase === 'last') return `<section class="placelist"><h3>${title}</h3>${body}</section>`;
  // Otherwise it's folded, the same for everyone (so a folded list gives nobody away), and stays open or
  // shut as this tab left it (main.js). Folded, it keeps the clock near the chat on a phone.
  return `<details class="placelist" id="placelist"${L.placesOpen ? ' open' : ''}><summary id="placesum">${title}</summary>${body}</details>`;
}

/** For the host, once someone in the round has been gone a while: a way to call the round off, with no points. */
function callOffBar(/** @type {View} */ V, /** @type {Local} */ L) {
  const R = V.round;
  if (!isHost(V) || R.awayIn == null) return '';
  const wait = waitSecs(R.awayIn);
  if (wait) return `<p class="mute">Someone in this round has dropped out. If they’re not back in ${wait} s, you can call off the round.</p>`;
  return `<div class="actions"><button class="btn ghost sm" data-act="calloff">${armed(L.arm, 'calloff') ? 'Sure? Call it off' : 'Call off this round'}</button>
    <span class="mute">Someone in this round has dropped out. Called off, nobody scores and the next round takes its number.</span></div>`;
}

/**
 * For someone watching a round: what they'll see, and whether they play the next. A place in it is only
 * promised if there is one: with every place taken, they play once one comes free.
 */
function watchBar(/** @type {View} */ V) {
  const me = V.players[V.me];
  const full = Object.keys(V.players).filter((id) => id !== V.me && V.players[id].plays && V.players[id].online).length >= MAX_SEATS;
  const see = `You’ll see the place and ${pair(V) ? 'the outsiders' : 'the outsider'} when the round ends.`;
  let next;
  if (me?.plays) {
    const when = V.upNext.includes(V.me) ? 'You play from the next round.' : `All ${MAX_SEATS} places are taken, so you’ll play once one comes free.`;
    next = `<span>You’re watching this round. ${see} ${when}</span><button class="btn ghost sm" data-act="watch">Keep watching</button>`;
  } else if (full) next = `<span>You’re watching. ${see} All ${MAX_SEATS} places are taken for now.</span>`;
  else next = `<span>You’re watching. ${see}</span><button class="btn ghost sm" data-act="play">Play from the next round</button>`;
  return `<div class="watchbar">${next}</div>`;
}

/** Who a vote is still waiting for, as HTML: "Waiting for Sam and Pat." */
function stillToVote(/** @type {View} */ V, voters, voted) {
  const left = voters.filter((id) => !voted.includes(id));
  if (!left.length) return 'Everyone has voted.';
  return `Waiting for ${namesHtml(left.map((id) => `${youOr(V, id)}${V.players[id]?.online ? '' : ' (offline)'}`))}.`;
}

// ---------------------------------------------------------------- a round: phases

function playPhase(/** @type {View} */ V, /** @type {Local} */ L) {
  const R = V.round;
  const title = R.asker === V.me ? 'Your turn to ask' : `${esc(nameOf(V, R.asker))} is asking`;
  const guessing = !!V.card?.outside && !L.hide; // a covered card shows the list as everyone else sees it
  const top = inRound(V) ? cardBox(V, L) : watchBar(V);
  return `${top}<h2>${title}</h2>${roundClock(V)}${pairLine(V)}${questions(V, L)}${accuseBox(V, L)}${accusationsList(V)}${placesBox(V, L, guessing)}${callOffBar(V, L)}`;
}

function accusePhase(/** @type {View} */ V, /** @type {Local} */ L) {
  const R = V.round, A = R.vote;
  const voters = R.ids.filter((id) => id !== A.target);
  const the = pair(V) ? 'an' : 'the';
  let body;
  if (!inRound(V)) body = `<p>Everyone in the round but ${nameHtml(V, A.target)} votes. It takes every vote to catch them.</p>`;
  else if (A.target === V.me) body = `<p>Everyone else is voting on whether you’re ${the} outsider. It takes every vote.</p>`;
  else if (A.by === V.me) body = `<p>You accused ${nameHtml(V, A.target)}, so your vote is yes. It takes everyone’s.</p>`;
  else {
    const button = (yes) => `<button class="btn${A.mine === yes ? '' : ' ghost'}" data-act="vote" data-ok="${yes ? 1 : 0}" aria-pressed="${A.mine === yes}">${yes ? 'Yes' : 'No'}</button>`;
    body = `<p>Is ${nameHtml(V, A.target)} ${the} outsider? Everyone must say yes to catch them. You can change your vote until everyone has voted.</p>
      <div class="actions votebar">${button(true)}${button(false)}</div>`;
  }
  const count = `<p class="mute">${signal()}${stillToVote(V, voters, A.voted)} Nobody sees how anyone voted until the votes are in.</p>`;
  // the heading is read out to screen readers (render), so it has names without their symbols
  const plain = (id, you) => (id === V.me ? you : esc(nameOf(V, id)));
  return `${inRound(V) ? cardBox(V, L) : watchBar(V)}<h2>${plain(A.by, 'You')} ${A.by === V.me ? 'accuse' : 'accuses'} ${plain(A.target, 'you')}</h2>
    ${body}${count}${voteClock(V, 'Votes close in')}${roundClock(V)}${pairLine(V)}${accusationsList(V)}${placesBox(V, L, false)}${callOffBar(V, L)}`;
}

function finalPhase(/** @type {View} */ V, /** @type {Local} */ L) {
  const R = V.round;
  const two = pair(V);
  let body;
  if (!inRound(V)) body = `<p>Everyone in the round votes for who they think ${two ? 'an outsider' : 'the outsider'} is.</p>`;
  else {
    const buttons = R.ids.filter((id) => id !== V.me).map((id) => {
      const on = R.myPick === id;
      return `<button class="btn${on ? '' : ' ghost'} sm" data-act="suspect" data-id="${esc(id)}" aria-pressed="${on}">${nameHtml(V, id)}</button>`;
    }).join('');
    body = two
      ? `<p>Who’s an outsider? Vote for one. If the most votes go to an outsider (or to both, tied), they’re caught, but get one last guess at the place. Anyone else on top, even in a tie, and the outsiders win.</p>
      <div class="actions votebar">${buttons}</div>`
      : `<p>Who’s the outsider? If the outsider alone gets the most votes, they’re caught, but they get one last guess at the place. Anything else, and the outsider wins.</p>
      <div class="actions votebar">${buttons}</div>`;
  }
  const count = `<p class="mute">${signal()}${stillToVote(V, R.ids, R.voted || [])} Nobody sees who voted for whom until the votes are in.</p>`;
  return `${inRound(V) ? cardBox(V, L) : watchBar(V)}<h2>Time’s up: who’s ${two ? 'an' : 'the'} outsider?</h2>${body}${count}${voteClock(V, 'Votes close in')}${pairLine(V)}${accusationsList(V)}${placesBox(V, L, false)}${callOffBar(V, L)}`;
}

/** Who voted for whom when time was up, once counted: each player with their votes, most first. */
function suspectsList(/** @type {View} */ V) {
  const list = V.round.suspects;
  if (!list) return '';
  const by = new Map();
  for (const s of list) by.set(s.to, [...(by.get(s.to) || []), s.from]);
  const rows = [...by].sort((a, b) => b[1].length - a[1].length).map(([to, from]) =>
    `<li><b>${youOr(V, to, 'You')}</b> ${from.length} vote${from.length === 1 ? '' : 's'} <small>from ${namesHtml(from.map((id) => youOr(V, id)))}</small></li>`).join('');
  return `<div class="accused"><h3>The vote when time was up</h3><ul>${rows || '<li class="mute">Nobody voted.</li>'}</ul></div>`;
}

/**
 * A caught outsider's last guess. With two outsiders, the vote may have caught one (the other stays
 * hidden until the result, so their screen is everyone else's) or both, tied: either can name the
 * place, and the first guess counts.
 */
function lastPhase(/** @type {View} */ V, /** @type {Local} */ L) {
  const R = V.round;
  const caught = R.caught || [];
  const me = caught.includes(V.me);
  const names = namesHtml(caught.map((id) => nameHtml(V, id)));
  const hidden = pair(V) && caught.length === 1 ? ' The other outsider stays hidden until the result.' : '';
  let body;
  if (me && caught.length > 1) {
    const other = caught.find((id) => id !== V.me);
    body = `<p>The vote caught you and ${nameHtml(V, other)}: you’re both outsiders. Either of you can name the place now, and the first guess counts. Right, and you steal the round.</p>`;
  } else if (me) body = `<p>The vote caught you. But name the place now, and you steal the round.${hidden}</p>`;
  else if (caught.length > 1) body = `<p class="mute">${signal()}${names} were the outsiders. Either can make one last guess at the place, and the first counts. Name it, and they steal the round.</p>`;
  else body = `<p class="mute">${signal()}${names} was ${pair(V) ? 'an' : 'the'} outsider, and gets one last guess at the place. Name it, and they steal the round.${hidden}</p>`;
  // the heading is read out to screen readers (render), so it has names without their symbols
  const plain = namesHtml(caught.map((id) => esc(nameOf(V, id))));
  const title = me ? 'You’re caught!' : `${plain} ${caught.length > 1 ? 'are' : 'is'} caught!`;
  return `${inRound(V) ? cardBox(V, L) : watchBar(V)}<h2>${title}</h2>${body}
    ${voteClock(V, me ? 'Name it within' : 'They have')}${suspectsList(V)}${placesBox(V, L, me)}`;
}

/** Whether this player won the round: an outsider when the outsiders won, everyone else in it when the group did. */
const wonRound = (/** @type {View} */ V, r) => inRound(V) && (r.winner === 'outsider' ? outsidersOf(r).includes(V.me) : r.winner === 'group' && !outsidersOf(r).includes(V.me));

// Names on one line of the round's questions: a longer run carries on, on the next line.
const CHAIN_LINE = 6;
// Why a run of questions starts afresh, from how the turn came to its first asker (rules.js).
const CHAIN_BREAK = { taken: 'turn taken:', passed: 'turn passed on:' };

/**
 * The round's questions, for its result: who asked whom, in order. Each run of questions, where whoever
 * was asked asked next, is one item ("Host → Sam → Pat"); a turn taken or passed on starts another, which
 * says so. A long run is split into lines of CHAIN_LINE names, so it reads on a phone. The outsiders'
 * names stand out, so everyone can look back at what they asked and were asked.
 */
function questionChain(/** @type {View} */ V) {
  const R = V.round;
  const outs = outsidersOf(R.result);
  /** @type {{ why: string, ids: string[] }[]} */
  const runs = [];
  for (const q of R.log) {
    const run = runs[runs.length - 1];
    if (run && run.ids[run.ids.length - 1] === q.from) run.ids.push(q.to);
    else runs.push({ why: CHAIN_BREAK[q.turn] || '', ids: [q.from, q.to] });
  }
  const name = (id, first) => {
    const n = youOr(V, id, first ? 'You' : 'you');
    return outs.includes(id) ? `<b class="o">${n}</b>` : n;
  };
  // Each name with the arrow before it, and for screen readers the words: "Host asked Sam, who asked Pat".
  // The two are kept together (styles.css), so a line that's still too long breaks before an arrow,
  // never inside a name.
  const step = (id, k) => (k ? `<wbr><span class="st"><i aria-hidden="true">→</i><span class="sr">${k === 1 ? ' asked ' : ', who asked '}</span>${name(id, false)}</span>`
    : `<span class="st">${name(id, true)}</span>`);
  const items = runs.map(({ why, ids }) => {
    const lines = [];
    for (let at = 0; at < ids.length; at += CHAIN_LINE) {
      const names = ids.slice(at, at + CHAIN_LINE).map((id, k) => step(id, at + k)).join('');
      lines.push(`<span class="leg">${!at && why ? `<small class="why">${why}</small> ` : ''}${names}</span>`);
    }
    return `<li>${lines.join('')}</li>`;
  }).join('');
  // the log keeps the latest LOG_MAX questions (rules.js), more than a round has time for; just in case
  const total = R.who.reduce((t, w) => t + (w.asked || 0), 0);
  const lost = total - R.log.length;
  return `<div class="chain"><h3>The round’s questions <small>${esc(total)} asked</small></h3>
    ${lost > 0 ? `<p class="note">The first ${esc(lost)} aren’t kept.</p>` : ''}
    ${items ? `<ol>${items}</ol>` : '<p class="mute">Nobody asked a question.</p>'}</div>`;
}

/**
 * The round's close calls, once it's over, worked out from the votes everyone sees then: each accusation
 * that failed with one player holding it up (`held`: everyone else voted yes, or was away), so one more
 * yes would have carried it; and a vote when time was up that caught nobody, where one vote would have
 * caught an outsider (counted as the host counts it: caughtBy in rules.js). That's a vote someone in the
 * group cast differently, or failing that (`more`), one more from someone in the group who didn't vote.
 * An outsider's own vote never counts for it: they'd hardly have voted to catch their own side.
 * `voted`: the one who held the accusation up voted no, rather than not voting. `caught`: it accused an
 * outsider. Nothing for a round called off.
 * @returns {({ kind: 'accusation', by: string, target: string, held: string, voted: boolean, caught: boolean } | { kind: 'vote', near: string[], more: boolean })[]}
 */
export function closeCalls(/** @type {View} */ V) {
  const R = V.round;
  const r = R?.result;
  if (!r || r.end === 'void') return [];
  const outs = outsidersOf(r);
  /** @type {ReturnType<typeof closeCalls>} */
  const calls = [];
  for (const x of R.accusations) {
    const held = listOf(x.held);
    if (!x.passed && held.length === 1) calls.push({ kind: 'accusation', by: x.by, target: x.target, held: held[0], voted: listOf(x.no).includes(held[0]), caught: outs.includes(x.target) });
  }
  if (r.end === 'escaped' && R.suspects?.length) {
    const votes = Object.fromEntries(R.suspects.map((s) => [s.from, s.to]));
    const voted = (id) => Object.hasOwn(votes, id);
    // the outsiders one vote from someone in the group (who voted, or who didn't) would have caught
    const near = (/** @type {boolean} */ cast) => {
      const found = new Set();
      for (const v of R.ids.filter((id) => !outs.includes(id) && voted(id) === cast)) {
        for (const t of R.ids) {
          if (t === v || votes[v] === t) continue;
          for (const id of caughtBy(R.ids, outs, { ...votes, [v]: t })) found.add(id);
        }
      }
      return outs.filter((id) => found.has(id));
    };
    const changed = near(true);
    const more = changed.length ? [] : near(false);
    if (changed.length || more.length) calls.push({ kind: 'vote', near: changed.length ? changed : more, more: !changed.length });
  }
  return calls;
}

/** The round's close calls (closeCalls), in plain words, for its result: only what the votes show. */
function closeCallsBox(/** @type {View} */ V) {
  const calls = closeCalls(V);
  if (!calls.length) return '';
  const two = (V.round.result.others || []).length > 0;
  const items = calls.map((c) => {
    if (c.kind === 'vote') {
      const either = c.near.map((id) => youOr(V, id)).join(' or ');
      const one = `${youOr(V, c.near[0])}, ${two ? 'an' : 'the'} outsider`;
      // one more vote, from someone who didn't vote: it says who for, as no vote cast would have done it
      if (c.more) {
        return c.near.length > 1
          ? `<li>When time was up, one more vote for ${either} would have caught an outsider.</li>`
          : `<li>When time was up, one more vote for ${one}, would have caught ${c.near[0] === V.me ? 'you' : 'them'}.</li>`;
      }
      return `<li>When time was up, one vote cast differently would have caught ${c.near.length > 1 ? either : one}.</li>`;
    }
    const whose = c.by === V.me ? 'Your' : `${nameHtml(V, c.by)}’s`;
    const then = c.caught ? `caught ${two ? 'an' : 'the'} outsider` : `won the round for ${two ? 'the outsiders' : 'the outsider'}`;
    return `<li>${whose} accusation of ${youOr(V, c.target)} was one yes short: ${youOr(V, c.held)} ${c.voted ? 'voted no' : 'didn’t vote'}. One more yes would have ${then}.</li>`;
  }).join('');
  return `<div class="accused close"><h3>Close calls</h3><ul>${items}</ul></div>`;
}

// More places than this ruled out, and they're folded under how many, so one player's notes (an outsider
// can rule out all but one of a hundred) don't fill the result.
const FOLD_RULED_OUT = 8;

/**
 * The notes a player chose to show once the round was over (see share in rules.js), by their name in
 * "Who was who": the places they thought maybe or ruled out, and who they suspected or trusted. The place
 * and the outsiders stand out, so everyone can see who was on the right track; a long list ruled out is
 * folded, and names the place by the fold if it's in there. Each fold stays open or shut across redraws
 * (main.js). '' if they showed none.
 */
function shownNotes(/** @type {View} */ V, /** @type {Local} */ L, id) {
  const R = V.round, r = R.result;
  const s = listOf(R.shared).find((x) => x.id === id);
  if (!s) return '';
  const outs = outsidersOf(r);
  const places = (list) => list.map((p) => (p === r.place ? `<b class="it">${esc(cap(p))}</b>` : esc(cap(p)))).join(', ');
  const people = (list) => namesHtml(list.map((x) => (outs.includes(x) ? `<b class="o">${youOr(V, x)}</b>` : youOr(V, x))));
  const row = (what, list, show) => (listOf(list).length ? `<span><i>${what}</i> ${show(listOf(list))}</span>` : '');
  const out = listOf(s.ruledOut);
  let ruled = row('ruled out', out, places);
  if (out.length > FOLD_RULED_OUT) {
    const open = L.ruled?.[`${R.deal}:${id}`] ? ' open' : '';
    const it = out.includes(r.place) ? `, the <b class="it">${esc(r.place)}</b> among them` : '';
    ruled = `<details class="ruled" id="ruled-${esc(id)}"${open}><summary id="ruledsum-${esc(id)}"><i>ruled out</i> ${esc(out.length)} places${it}</summary>
      <span>${places(out)}</span></details>`;
  }
  const parts = row('maybe', s.maybe, places) + ruled + row('suspected', s.suspect, people) + row('trusted', s.trust, people);
  return parts ? `<div class="shown">${parts}</div>` : '';
}

/**
 * For a player in the round, once it's over: a button to show everyone the notes they made during it
 * (notes.js), by their name. Nothing is sent until they press it, and nothing can be while a round is on.
 * The host takes only the first they send. Once they're showing, the line saying so keeps the button's id,
 * so focus stays there rather than dropping to the page.
 */
function shareBar(/** @type {View} */ V, /** @type {Local} */ L) {
  if (!inRound(V)) return '';
  if (listOf(V.round.shared).some((x) => x.id === V.me)) return '<p class="note sharebar" id="sharenotes" tabindex="-1">Your notes are showing, by your name.</p>';
  const notes = sharedNotes(L, V);
  if (!notes) return '';
  const places = notes.ruledOut.length + notes.maybe.length;
  const people = notes.suspect.length + notes.trust.length;
  const what = [places ? `${places} place${places === 1 ? '' : 's'}` : '', people ? `${people} player${people === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ');
  return `<div class="sharebar"><button class="btn ghost sm" id="sharenotes" data-act="share">Show my notes</button>
    <span class="note">You marked ${what} this round. Only you see your marks unless you show them.</span></div>`;
}

function revealPhase(/** @type {View} */ V, /** @type {Local} */ L) {
  const R = V.round, r = R.result;
  const an = (r.others || []).length ? 'an outsider' : 'the outsider';
  const roles = [
    ...outsidersOf(r).map((id) => `<li class="out"><b>${youOr(V, id, 'You')}</b> <span>${an}</span>${shownNotes(V, L, id)}</li>`),
    ...r.cards.map((c) => `<li><b>${youOr(V, c.id, 'You')}</b> <span>${c.role ? esc(cap(c.role)) : 'knew the place'}</span>${shownNotes(V, L, c.id)}</li>`),
  ].join('');
  const gains = r.gains.length
    ? `<p class="gains">${r.gains.map((g) => `<span>${youOr(V, g.id, 'You')} <b>+${esc(g.pts)}</b></span>`).join('')}</p>`
    : '';
  const last = V.roundNo >= V.rounds && r.end !== 'void';
  const label = last ? 'See the final scores' : 'Next round';
  const wait = waitSecs(V.nextIn);
  let next;
  if (isHost(V)) next = `<button class="btn" data-act="next">${label}</button>`;
  else if (inRound(V)) next = wait ? `<span class="mute">${signal()}Give everyone a moment to read this. You can move on in ${wait} s, or the host can now.</span>` : `<button class="btn" data-act="next">${label}</button>`;
  else next = `<span class="mute">${signal()}The players move the game on.</span>`;
  const you = r.end === 'void' ? '' : inRound(V) ? `<p class="you">${wonRound(V, r) ? 'You won this round.' : 'You lost this round.'}</p>` : '';
  return `<div class="banner ${r.winner === 'outsider' ? 'tO' : r.winner === 'group' ? 'tG' : ''}"><h2>${winnerLine(r)}</h2>${you}<p>${storyHtml(V, r)}</p></div>
    <div class="reveal">
      <div class="placecard"><span class="lbl">The place</span><b>${esc(cap(r.place))}</b></div>
      <div class="rolelist"><h3>Who was who</h3><ul>${roles}</ul>${shareBar(V, L)}</div>
      ${questionChain(V)}
    </div>
    ${gains}${accusationsList(V)}${suspectsList(V)}${closeCallsBox(V)}
    <div class="actions">${next}</div>`;
}

// ---------------------------------------------------------------- after a game

/** A past round in a line, for the game's recap. */
const pastLine = (/** @type {View} */ V, /** @type {PastRound} */ h) =>
  `<li><b>Round ${esc(h.r)}: ${esc(cap(h.place))}.</b> ${storyHtml(V, h)} <span class="${h.winner === 'outsider' ? 'wO' : 'wG'}">${h.winner !== 'outsider' ? 'Group’s round' : (h.others || []).length ? 'Outsiders’ round' : 'Outsider’s round'}</span></li>`;

/** For the host after a game: another with the same settings (with enough players online, as Start), or back to the waiting room. */
function againControls(/** @type {View} */ V) {
  const ready = V.upNext.length >= MIN_SEATS;
  return `<button class="btn" data-act="again"${ready ? '' : ' disabled'}>Play again</button><button class="btn ghost" data-act="reset">Back to the waiting room</button>
    ${ready ? oneOutsiderLine(V) : `<span class="mute">You need at least ${MIN_SEATS} players online to play again.</span>`}`;
}

function overPhase(/** @type {View} */ V, /** @type {Local} */ L) {
  const winners = V.winners || [];
  const won = winners.includes(V.me);
  const top = V.score.find((x) => winners.includes(x.id))?.pts ?? 0;
  const names = namesHtml(winners.map((id) => nameHtml(V, id)));
  const title = !winners.length ? 'Game over' : winners.length === 1 ? `${esc(nameOf(V, winners[0]))} wins!` : 'A shared win!';
  const lead = !winners.length ? '' : `<p>${winners.length > 1 ? `${names} share it` : `${names} won`}, with ${esc(top)} point${top === 1 ? '' : 's'}.</p>`;
  const you = V.score.some((x) => x.id === V.me) ? `<p class="you">${won ? (winners.length > 1 ? 'You share the win!' : 'You won!') : 'Not this time.'}</p>` : '';
  const rows = V.score.map((x, i) => `<tr${winners.includes(x.id) ? ' class="top"' : ''}><td class="n">${i + 1}</td><td>${V.players[x.id] ? nameHtml(V, x.id) : esc(x.name)}${x.id === V.me ? ' <em>you</em>' : ''}</td><td class="n">${esc(x.pts)}</td></tr>`).join('');
  return `<div class="banner tG">${won ? confetti() : ''}<h2>${title}</h2>${you}${lead}</div>
    <table class="standings"><thead><tr><th class="n">#</th><th>Player</th><th class="n">Points</th></tr></thead><tbody>${rows}</tbody></table>
    ${V.history.length ? `<div class="recap"><h3>How the rounds went</h3><ol>${V.history.map((h) => pastLine(V, h)).join('')}</ol></div>` : ''}
    <div class="actions">${isHost(V) ? againControls(V) : `<p class="mute">${esc(nameOf(V, V.host))} can start the next game.</p>`}</div>
    ${isHost(V) ? moveRoomBox('whereabouts/', L.arm) : ''}`;
}

/**
 * A finished game, for this browser's record of past games (common/records.js; the home page lists
 * them). The room code, the game's number in the room and its places name it: the same on a reload or
 * a hand-off, and different for the next game, or another night's room that happens to get the code.
 * @returns {import('../../common/records.js').Result}
 */
export function resultRecord(/** @type {View} */ V) {
  const winners = V.winners || [];
  const played = V.score.some((x) => x.id === V.me);
  const nameFor = (id) => V.players[id]?.name || V.score.find((x) => x.id === id)?.name || '';
  const highlight = outsiderHighlight(V);
  return {
    game: 'whereabouts/',
    key: `${V.room}:${V.gameNo}:${V.history.map((h) => h.place).join(',')}`,
    room: V.room,
    outcome: !played ? 'watched' : winners.includes(V.me) ? 'won' : 'lost',
    summary: `Points after ${V.history.length} round${V.history.length === 1 ? '' : 's'}: ${V.score.map((x) => `${x.name} ${x.pts}`).join(', ')}`,
    players: V.score.map((x) => x.name),
    winners: winners.map(nameFor).filter(Boolean),
    ...(highlight ? { highlight } : {}),
  };
}

/**
 * The game's outsider worth retelling, for the night's summary, as one plain line: the one who named
 * the place with the most time left on the clock (its size, in seconds), or else one who was caught
 * when time was up and named it anyway (size 0). Null if no outsider named the place.
 * @returns {import('../../common/records.js').Highlight | null}
 */
export function outsiderHighlight(/** @type {View} */ V) {
  const named = V.history.filter((h) => h.end === 'named' || h.end === 'stolen');
  if (!named.length) return null;
  const size = (h) => (h.end === 'named' ? Math.round(h.left / 1000) : 0);
  const best = named.reduce((a, h) => (size(h) > size(a) ? h : a));
  const the = (best.others || []).length ? 'an' : 'the'; // one of two outsiders
  const text = best.end === 'named'
    ? `${best.name}, ${the} outsider, named the ${best.place} with ${clockText(size(best))} to go`
    : `${best.name} was caught as ${the} outsider, then named the ${best.place}`;
  return { kind: 'outsider', text, size: size(best) };
}

// ---------------------------------------------------------------- side column

/**
 * The players, during a game: who's in the round, who joins at the next, and who's watching. During a
 * round, by each name in it: how many questions they've had, so the quiet ones get asked too. Your own
 * symbol is a button to change it.
 * During a round, everyone (the outsider too, and anyone watching) can tap the name of anyone else in it
 * to mark them for themselves: suspect, then trust, then clear (notes.js). Only this tab sees the marks.
 * A covered card covers them too: they could say what you're thinking to someone looking over your shoulder.
 */
function playersCard(/** @type {View} */ V, /** @type {Local} */ L) {
  const R = V.round;
  const inIt = R ? R.ids : [];
  const counting = !!R && live(V);
  const covered = !!V.card && !!L.hide;
  const people = counting && !covered ? peopleFor(L, V) : null;
  const pm = (id) => (people && R.ids.includes(id) && id !== V.me ? personMarkOf(people, id) : null);
  // only for players in the round: someone watching, or joining at the next, hasn't been in it to be asked.
  // The count is a small number, 0 included (the quiet ones are the point), with words for screen readers.
  const tags = (id) => {
    if (!counting || !R.ids.includes(id)) return '';
    const n = askedOf(V, id);
    return `${R.asker === id ? '<em class="hl">asking</em>' : ''}<em class="qn" title="Questions they’ve had this round"><span aria-hidden="true">${esc(n)}</span><span class="sr"> ${timesAsked(n)}</span></em>`
      + `${R.accused.includes(id) ? '<em title="Has made their accusation this round">has accused</em>' : ''}`;
  };
  const rest = Object.keys(V.players).filter((id) => !inIt.includes(id));
  const next = rest.filter((id) => V.upNext.includes(id));
  const watching = rest.filter((id) => !V.upNext.includes(id));
  const group = (title, ids, after = '') => (ids.length
    ? `<div class="pgroup"><h4>${title}</h4><ul class="ppl">${ids.map((id) => playerItem(V, id, { tags: tags(id), mine: true, pm: pm(id) })).join('')}</ul>${after}</div>` : '');
  const inTitle = !R ? 'Playing' : counting ? 'In this round <small>the number: times asked</small>' : 'In this round';
  const how = !counting ? '' : covered ? '<p class="note pmnote">Your marks are hidden while your card is covered.</p>'
    : '<p class="note pmnote">Tap a name to mark them for yourself: suspect, then trust, then clear. Only you see your marks.</p>';
  return `<section class="card"><h3 class="ct">Players</h3>${group(inTitle, inIt, how)}${group(R ? 'Joining next round' : 'Next game', next)}${group('Watching', watching)}</section>`;
}

/** This game's points so far, during it. */
function pointsCard(/** @type {View} */ V) {
  if (!V.score.length || V.phase === 'over') return '';
  const rows = V.score.map((x) => `<tr><td>${V.players[x.id] ? nameHtml(V, x.id) : esc(x.name)}</td><td class="n">${esc(x.pts)}</td></tr>`).join('');
  return `<section class="card tonight"><h3 class="ct">Points <small>round ${esc(V.roundNo)} of ${esc(V.rounds)}</small></h3><table><tbody>${rows}</tbody></table></section>`;
}

function chat(/** @type {View} */ V, /** @type {Local} */ L) {
  const messages = V.chat.map((m) => `<p class="msg"><b>${markHtml(V.players[m.from]?.mark)}${esc(nameOf(V, m.from))}</b> ${esc(m.text)}</p>`).join('');
  return `<section class="card chat"><h3 class="ct">Chat</h3>
    <div id="chatlog" class="chatlog">${messages || '<p class="mute">Everyone in the room can read this. Questions and answers can go here too.</p>'}</div>
    ${reactionsBar()}
    <form id="chatform" class="chatin" autocomplete="off">
      <input id="chatin" type="text" maxlength="240" aria-label="Message" placeholder="Message everyone" value="${esc(L.chatin || '')}" data-keep>
      <button class="btn sm" type="submit">Send</button></form></section>`;
}

/** Tonight's scoreboard: games won, points, and how everyone did as the outsider. */
function scoreboard(/** @type {View} */ V) {
  const st = V.stats;
  const rows = Object.entries(st.players).filter(([, p]) => p.played)
    .sort((a, b) => b[1].won - a[1].won || b[1].total - a[1].total || a[1].name.localeCompare(b[1].name));
  if (!st.games && !rows.length) return '';
  const body = rows.map(([id, p]) => `<tr><td>${esc(V.players[id]?.name || p.name || 'Someone')}</td>
    <td class="n">${esc(p.won)}/${esc(p.played)}</td><td class="n">${esc(p.total)}</td><td class="n">${esc(p.outWon)}/${esc(p.asOut)}</td><td class="n">${esc(p.catches)}</td></tr>`).join('');
  const canClear = isHost(V) && (V.phase === 'lobby' || V.phase === 'over');
  return `<section class="card tonight"><h3 class="ct">Tonight <small>${esc(st.games)} game${st.games === 1 ? '' : 's'}</small></h3>
    ${rows.length ? `<table><thead><tr><th>Player</th><th class="n" title="Games won of games played">Won</th><th class="n" title="Points, all games">Points</th>
      <th class="n" title="Rounds won as the outsider, of rounds as the outsider">Outsider</th><th class="n" title="Accusations that caught the outsider">Catches</th></tr></thead><tbody>${body}</tbody></table>` : ''}
    ${canClear ? '<div class="actions"><button class="btn ghost sm" data-act="clearStats">Clear scoreboard</button></div>' : ''}</section>`;
}

/** The rules, as the host has set them: with two outsiders, how that goes too. */
const howToBody = (/** @type {View} */ V) => `<ol>
  <li>Each round, everyone but one player sees the place and their role there. The other player is the outsider, and sees only the list of places it could be.</li>
  <li>Someone picked at random asks a player a question about the place. That player answers, then asks someone else (not the one who just asked them), and so on. The Ask buttons put whoever has had the fewest questions first. If an asker holds the turn for ${PASS_AFTER / 1000} seconds, the host can pass it to the next player.</li>
  <li>Show you know where you are without giving it away. The outsider tries to blend in and work it out.</li>
  <li>Once a round, each player can stop the clock and accuse someone. If everyone else votes yes, the round ends: catch the outsider and the group wins; catch anyone else and the outsider wins.</li>
  <li>The outsider can name the place at any time outside a vote. Right, and the outsider wins; wrong, and the group does.</li>
  <li>When time’s up, everyone votes. If the outsider alone gets the most votes, they’re caught, but one last right guess at the place steals the round.</li>
  <li>An outsider’s win scores ${POINTS.outsider}; a group win, ${POINTS.group} each, and ${POINTS.accuser} more for whoever made the accusation that caught them. Most points after the last round wins.</li></ol>
  ${V.settings.outsiders === 2 ? `<p><b>Two outsiders</b> (in a round of ${PAIR_FROM} players or more): neither knows who the other is, and they win or lose together. Catch either one with an accusation and the group wins. Either can name the place: right, and both win; wrong, and both lose. When time’s up, if the most votes go to an outsider (or to both, tied), they’re caught, and either caught outsider can make the last guess: the first counts. A win scores ${POINTS.outsider} for each outsider, and only someone in the group scores for catching one.</p>` : ''}
  <p>Tap the circle by a place on the list to mark it for yourself: ruled out, then maybe. Tap a name in the players list to mark them: suspect, then trust. Everyone has these notes, and only you see yours. If someone’s looking over your shoulder, Cover hides them along with your card. Once the round is over, you can show yours to everyone, once: what you show then stays as it is.</p>
  <p class="mute">Votes take ${VOTE_SECS} seconds at most for an accusation and ${FINAL_SECS} when time’s up, and a caught outsider has ${LAST_SECS} seconds for their last guess. Nobody sees how anyone voted until the votes are in. The round’s result says when a vote came within one of going the other way.</p>`;

/** The rules, in the waiting room. */
const howTo = (/** @type {View} */ V) => `<section class="card howto"><h3 class="ct">How a round works</h3>${howToBody(V)}</section>`;

/** The same during a game, folded away. Its id keeps it open or shut across redraws (main.js). */
const howToFolded = (/** @type {View} */ V, /** @type {Local} */ L) =>
  `<details class="card howto" id="gamehelp"${L.helpOpen ? ' open' : ''}><summary class="ct" id="helpsum">How a round works</summary>${howToBody(V)}</details>`;

const prefs = () =>
  `<div class="prefs"><button class="btn ghost sm" data-act="sound" aria-pressed="${soundOn()}">${soundOn() ? 'Sound on' : 'Sound off'}</button></div>`;

/** The tab's title: what's happening, so a glance at the tab says whether you're needed. */
export function pageTitle(/** @type {View | null} */ V) {
  if (!V) return 'Whereabouts';
  const R = V.round;
  let what = `Round ${V.roundNo}`;
  if (V.phase === 'lobby') what = 'Waiting room';
  else if (V.phase === 'over') what = 'Game over';
  else if (V.phase === 'reveal') what = `Round ${V.roundNo} result`;
  else if (V.phase === 'play' && R?.asker === V.me) what = 'Your turn to ask';
  else if (V.phase === 'accuse' && inRound(V) && R.vote.target !== V.me && R.vote.by !== V.me && R.vote.mine == null) what = 'Vote: accusation';
  else if (V.phase === 'accuse') what = 'Accusation';
  else if (V.phase === 'final' && inRound(V) && !R.myPick) what = 'Time’s up: vote';
  else if (V.phase === 'last' && R?.caught?.includes(V.me)) what = 'Name the place';
  return `${what} · Whereabouts`;
}

// ---------------------------------------------------------------- render

const PHASE_VIEWS = { play: playPhase, accuse: accusePhase, final: finalPhase, last: lastPhase, reveal: revealPhase, over: overPhase };

const held = holdWhileBusy(() => render());

/** For the host during a game: end it and go back to the waiting room (two clicks). It doesn't count. */
const endGameBar = () => `<div class="actions endgame"><button class="btn ghost sm" data-act="endgame">${armed(state.local.arm, 'endgame') ? 'Sure? End this game' : 'End this game'}</button></div>`;

/**
 * Where the chat log scrolls to after a redraw. `was` is how it was before ({ top, atBottom }), or null.
 * Someone who scrolled up to read earlier messages stays there; otherwise it goes to the bottom.
 * @param {{ top: number, atBottom: boolean } | null} was @param {{ scrollHeight: number }} log
 */
export const chatScrollTop = (was, log) => (was && !was.atBottom ? was.top : log.scrollHeight);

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

  const focus = rememberFocus();
  const log = $('#chatlog');
  const chatWas = log ? { top: log.scrollTop, atBottom: log.scrollHeight - log.scrollTop - log.clientHeight < 60 } : null;

  // The panel arrives (and your card swings in) once a round, as it starts, not at each vote; then once
  // more for its result. Not on every update, nor on the first view of a room (fresh() in dom.js). A
  // rebuild part way through carries the animation on rather than cutting it.
  const arrive = fresh(L, 'step', `${V.room}:${V.gameNo}:${V.roundNo}:${live(V) ? 'live' : V.phase}`, { ms: 2000 });

  let main = V.phase === 'lobby' ? lobby(V, L) : (PHASE_VIEWS[V.phase] || (() => ''))(V, L);
  if (isHost(V) && V.phase !== 'lobby' && V.phase !== 'over') main += endGameBar();
  const between = V.phase === 'lobby' || V.phase === 'over';
  const side = chat(V, L) + (V.phase === 'lobby' ? '' : playersCard(V, L)) + pointsCard(V) + (V.phase === 'lobby' ? howTo(V) : V.phase === 'over' ? '' : howToFolded(V, L))
    + (between ? scoreboard(V) : '') + prefs();
  // The panel has no outsider or group colour during a round: anything coloured by it (the waiting
  // bars, the Ask buttons) would give the outsider away across a table. Only the result's banner has one.
  game.innerHTML = `${header(V, L)}<main class="wrap">
    <div class="mainc"><section class="panel${arrive ? ' arrive' : ''}"${arrive ? arrive.style : ''}>${main}</section></div>
    <aside class="side">${side}</aside></main>`;

  restoreFocus(focus, '#game .panel .actions button:not([disabled])');
  announce($('#game .panel h2')?.textContent);
  const newLog = $('#chatlog');
  if (newLog) newLog.scrollTop = chatScrollTop(chatWas, newLog);
}
