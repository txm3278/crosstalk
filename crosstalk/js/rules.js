// Crosstalk game rules. Pure functions with no DOM or network access, so they
// run the same way in the host's browser and in the Node tests.
//
// The host keeps the full game state `S` and passes every player's action
// through act(). viewFor() then builds the slice of state one player is
// allowed to see: the other team's words, codes, drafts and chat are left out.
//
// To add a new action: add a handler to ACTIONS below (return an error string
// to refuse it), send it from the page with net.send({ type: 'yourAction', ... }),
// and cover it in test/rules.test.js.
import { PACKS, DEFAULT_PACKS } from './words.js';
import { claimStatsRow } from '../../common/scoreboard.js';
import { lookOf } from '../../common/looking.js';

export const TEAMS = ['A', 'B'];
export const OPP = { A: 'B', B: 'A' };
export const TEAM_NAMES = { A: 'Coral', B: 'Cobalt' };
export const WIN_TOKENS = 2; // intercepts needed to win, and fumbles that lose, unless the host raises the stakes
export const STAKES_CHOICES = [2, 3]; // what the host can play to: 2 (the usual) or 3 intercepts or fumbles
export const INTERCEPT_FROM = 2; // first round in which teams may intercept
export const MAX_PLAYERS = 16;
export const CHAT_MAX = 60; // messages kept per chat channel
export const ROUND_CHOICES = [0, 6, 8, 10]; // 0 = no limit: play until a team wins
export const TIMER_CHOICES = [0, 30, 60, 90]; // seconds; 0 = no timer
export const MIN_WORDS = 8; // a game deals 4 words to each team
export const MAX_CUSTOM_WORDS = 100;
const MAX_DEALT = 2000; // words remembered for not repeating; far more than a night of games
export const TIMEOUT_CLUE = '—'; // stands in for a clue that wasn't written in time
export const NOTE_MAX = 60; // characters per team note
export const TAKEOVER_AFTER = 20000; // ms an encryptor must be gone before a teammate can take over
export const AWAY_AFTER = 120000; // ms a player's page must be out of sight before the game treats them as away (see markHidden)
export const NUDGE_EVERY = 20000; // ms between nudges for the same encryptor
export const ADD_TIME = 30; // seconds the host's "+30 s" adds to the clock
export const CLOCK_FROM = ['first', 'start']; // the timer starts when one team finishes a step, or for both teams at its start
export const NUMBER_WORDS = { 2: 'two', 3: 'three' };
export const TYPO_FROM = 5; // letters a word needs before a slip in a tiebreak guess still counts
export const STATE_VERSION = 1; // bump if the saved state's shape changes incompatibly

const TN = TEAM_NAMES;

/** Every three-digit code made of different digits from 1 to 4 (24 of them). */
export const CODES = [];
for (let a = 1; a <= 4; a++)
  for (let b = 1; b <= 4; b++)
    for (let c = 1; c <= 4; c++)
      if (a !== b && b !== c && a !== c) CODES.push([a, b, c]);

export const rnd = (n) => Math.floor(Math.random() * n);

/** A shuffled copy of a list. */
export function shuffled(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Collapse whitespace, trim and cap the length. Applied to every string a player sends; anything else becomes ''. */
export const clean = (s, max) => (typeof s === 'string' || typeof s === 'number' ? String(s) : '').replace(/\s+/g, ' ').trim().slice(0, max);
const has = (o, k) => !!o && Object.hasOwn(o, k);

const sameCode = (a, b) => !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);
const signed = (n) => (n > 0 ? '+' + n : n < 0 ? '−' + -n : '0');
const isInt = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;

// ---------------------------------------------------------------- words

// pause: after a round's results, wait until someone on each team is ready (otherwise anyone moves everyone on).
// stakes: intercepts that win, and fumbles that lose.
export const defaultSettings = () => ({ packs: DEFAULT_PACKS.slice(), custom: [], timer: 0, clockFrom: 'first', pause: true, stakes: WIN_TOKENS });

/** Turns typed text (or a list) into clean, de-duplicated custom words. */
export function parseCustomWords(input) {
  const parts = Array.isArray(input) ? input : String(input ?? '').split(/[,;\n]/);
  const seen = new Set();
  const words = [];
  for (const part of parts) {
    const w = clean(part, 24);
    const key = w.toLowerCase();
    if (w && !seen.has(key)) {
      seen.add(key);
      words.push(w);
    }
  }
  return words.slice(0, MAX_CUSTOM_WORDS);
}

/**
 * The settings `a` asks for ({ packs, custom, timer, clockFrom, pause, stakes },
 * any of them) on top of `current`: the new settings, or why they can't be used.
 */
export function changeSettings(current, a) {
  const next = { ...current };
  if (a.packs !== undefined) {
    if (!Array.isArray(a.packs) || a.packs.some((id) => !Object.hasOwn(PACKS, id))) return 'Unknown word pack.';
    next.packs = [...new Set(a.packs)];
  }
  if (a.custom !== undefined) next.custom = parseCustomWords(a.custom);
  if (a.timer !== undefined) {
    if (!TIMER_CHOICES.includes(a.timer)) return 'Pick no timer, or 30, 60 or 90 seconds.';
    next.timer = a.timer;
  }
  if (a.clockFrom !== undefined) {
    if (!CLOCK_FROM.includes(a.clockFrom)) return 'Unknown timer setting.';
    next.clockFrom = a.clockFrom;
  }
  if (a.pause !== undefined) {
    if (typeof a.pause !== 'boolean') return 'Unknown setting.';
    next.pause = a.pause;
  }
  if (a.stakes !== undefined) {
    if (!STAKES_CHOICES.includes(a.stakes)) return 'Play to 2 or 3 intercepts or fumbles.';
    next.stakes = a.stakes;
  }
  if (wordPool(next).length < MIN_WORDS) return `That leaves fewer than ${MIN_WORDS} words. Pick a pack or add more of your own.`;
  return next;
}

/**
 * Sets up a new room with the settings its host used last time, as saved in
 * their browser: { packs, custom, timer, clockFrom, pause, stakes, rounds }. Anything
 * that no longer works (a word pack since removed, say) stays at the default.
 */
export function useSavedSettings(S, saved) {
  if (!saved || typeof saved !== 'object') return S;
  const fields = ['custom', 'packs', 'timer', 'clockFrom', 'pause', 'stakes'].filter((f) => saved[f] !== undefined);
  const all = changeSettings(S.settings, Object.fromEntries(fields.map((f) => [f, saved[f]])));
  if (typeof all !== 'string') S.settings = all;
  else {
    for (const f of fields) {
      const one = changeSettings(S.settings, { [f]: saved[f] });
      if (typeof one !== 'string') S.settings = one;
    }
  }
  if (ROUND_CHOICES.includes(saved.rounds)) S.maxRounds = saved.rounds;
  return S;
}

/** How many words of the pool haven't been dealt in this room yet (see dealWords). */
export const unusedCount = (pool, dealt) => {
  const used = new Set(dealt);
  return pool.filter((w) => !used.has(w.toLowerCase())).length;
};

/**
 * The eight words for a new game: none dealt in an earlier game in this room,
 * while the pool has eight left that weren't. Once it runs out, it starts over.
 * Notes the words in S.dealt, which stays with the host and out of every view.
 */
function dealWords(S, pool) {
  const used = new Set(S.dealt);
  let fresh = pool.filter((w) => !used.has(w.toLowerCase()));
  if (fresh.length < 8) {
    S.dealt = [];
    fresh = pool;
  }
  const w = shuffled(fresh).slice(0, 8);
  S.dealt.push(...w.map((x) => x.toLowerCase()));
  if (S.dealt.length > MAX_DEALT) S.dealt.splice(0, S.dealt.length - MAX_DEALT);
  return w;
}

/** Every word a game with these settings can deal, without duplicates. */
export function wordPool(settings) {
  const seen = new Set();
  const pool = [];
  const all = [...settings.packs.flatMap((id) => PACKS[id]?.words || []), ...settings.custom];
  for (const w of all) {
    const key = w.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      pool.push(w);
    }
  }
  return pool;
}

// ---------------------------------------------------------------- state

function newTeam() {
  return {
    words: [], // the team's four secret words
    enc: null, // player id of this round's encryptor
    code: null, // this round's secret code, e.g. [3, 1, 4]
    clues: null, // the encryptor's three clues, once sent
    used: [], // codes already dealt to this team, so they don't repeat
    draft: { decode: [0, 0, 0], intercept: [0, 0, 0] }, // live picks shared by the team (0 = none)
    pickBy: newPickBy(), // who set each of those numbers: player ids, or null
    locked: null, // { decode, intercept, late?, by } once the team locks in (late: the timer locked it; by: who did)
    intercepts: 0,
    fumbles: 0,
    history: [], // one entry per finished round: { r, code, clues, enc, decode, intercept, decOk, icpOk, late, pickBy }
    // (pickBy: who set each number, { dec: this team's own picks, icp: the other team's picks at this code }, shown after the game)
    chat: [], // team-only messages
    tb: null, // tiebreak guesses: { guess: [four words], by: who locked them in }
    tbLast: null, // guesses the team unlocked to change, to start the form from
    notes: ['', '', '', ''], // the team's shared guesses at the other team's words 1 to 4
    ready: null, // after a round's results: id of the player who said the team is ready to move on
    nudges: 0, // how many times this round's encryptor has been nudged (players hear each new one)
    nudgeBy: null, // who nudged last
    nudgeAt: 0, // when (host clock), for the cooldown
    written: 0, // how many of this round's clues the encryptor has written so far: their page sends the count, never the clues
    named: null, // after a game: the team's one go at naming the other team's words, { guess, by, m, typo, n, skip?, missed? } (see nameScore, missedGo)
  };
}

// Who set each picked number, per clue. Named apart from draft's keys, which the screen cleans as numbers.
const newPickBy = () => ({ dec: [null, null, null], icp: [null, null, null] });
const BY = { decode: 'dec', intercept: 'icp' };

// The game night scoreboard: kept across games in the same room until the host clears it.
const newStats = () => ({ games: 0, wins: { A: 0, B: 0 }, draws: 0, players: {} });

export function newGame(room, hostId) {
  return {
    v: STATE_VERSION,
    room,
    host: hostId,
    phase: 'lobby', // lobby → clue → guess → reveal → (clue again | tiebreak) → over
    round: 0,
    maxRounds: 0, // 0 = no limit
    settings: defaultSettings(),
    deadline: null, // when the timer runs out (host clock, ms), or null
    cluesInAt: 0, // when (host clock) both teams' clues were in this round and the guessing began (see soloWait)
    paused: null, // ms left on the clock while the host has it paused, or null
    held: false, // the host paused the clock: it stays paused, into the next steps too, until they start it again
    encSeq: 0, // counts encryptor turns; each player's encAt is when they last had one, across games
    seq: 0, // counter that orders players within a team, and numbers chat messages
    // id → { name, team: 'A' | 'B' | null (watching), online, seq }; away while they're away, and back once acting has brought them back (see the away action);
    // awayAuto too while the game marked them away because their page was out of sight (markHidden)
    players: {},
    // player id → when (host clock) the host first saw their page out of sight this time, or since they last did
    // something (see tidyLooks). Kept with the host, never in a view: only the mark by the name goes out (lookOf).
    hiddenAt: {},
    teams: { A: newTeam(), B: newTeam() },
    chat: [], // the room-wide channel
    result: null, // the round's reveal, while phase is 'reveal'
    after: null, // where 'next' goes after a reveal: 'next' | 'tiebreak' | 'over'
    winner: null,
    reason: '',
    tbResult: null,
    stats: newStats(),
    recorded: false, // this game's result is on the scoreboard
    clueTally: {}, // this game's rounds as encryptor: player id → { name, clued, decoded, intercepted }, added to the scoreboard if the game counts
    gone: {}, // players removed from a team during this game: id → name, so the clues they wrote still name them
    asks: {}, // mid-game requests to join a team: player id → team, until the host answers
    seers: {}, // people watching whom the host lets see both teams' secrets this game: player id → true
    gameNo: 0, // games started in this room, so each has a number (a past game's record is kept by it, in main.js)
    dealt: [], // words dealt in this room's games, lower case, so the next game deals others (kept from game to game)
    votes: {}, // after a game: player id → the clue they voted best, as 'A:2:0' (team, round, clue)
    preds: {}, // this round, people watching: player id → { A: code, B: code }, their guesses at both codes
    predRound: null, // at a round's results: player id → { A, B }, true or false for each code they guessed (null if not)
    predTally: {}, // this game: player id → { name, right, tried }, codes guessed by people watching
    // in the waiting room, while two captains pick the teams: { capA, capB, turn, pool } (the captains' ids, whose turn
    // it is, and the players still to be picked, who are off both teams until then), or null
    picking: null,
  };
}

/** Fills in fields added since a saved game was written, so older saves still load. */
export function normalizeState(S) {
  S.settings = { ...defaultSettings(), ...(S.settings || {}) };
  S.stats = S.stats || newStats();
  if (S.deadline === undefined) S.deadline = null;
  if (S.paused === undefined) S.paused = null;
  if (typeof S.held !== 'boolean') S.held = S.paused != null; // saves from before a pause lasted from step to step
  if (typeof S.encSeq !== 'number') S.encSeq = 0;
  for (const k of TEAMS) S.teams[k] = { ...newTeam(), ...S.teams[k] }; // fields added since the save
  if (S.recorded === undefined) S.recorded = S.phase === 'over';
  for (const k of TEAMS) if (!Array.isArray(S.teams[k].notes)) S.teams[k].notes = ['', '', '', ''];
  if (!S.asks || typeof S.asks !== 'object') S.asks = {};
  if (!S.seers || typeof S.seers !== 'object') S.seers = {};
  if (typeof S.gameNo !== 'number') S.gameNo = S.phase === 'lobby' ? 0 : 1;
  if (!Array.isArray(S.dealt)) S.dealt = S.phase === 'lobby' ? [] : TEAMS.flatMap((t) => S.teams[t].words.map((w) => w.toLowerCase())); // a game under way counts as dealt
  if (!S.votes || typeof S.votes !== 'object') S.votes = {};
  if (!S.preds || typeof S.preds !== 'object') S.preds = {};
  if (S.predRound === undefined) S.predRound = null;
  if (!S.predTally || typeof S.predTally !== 'object') S.predTally = {};
  // saves from before: earlier rounds of a game under way are on the scoreboard already, and later ones go here
  if (!S.clueTally || typeof S.clueTally !== 'object') S.clueTally = {};
  if (!S.gone || typeof S.gone !== 'object') S.gone = {};
  for (const list of [S.chat, S.teams.A.chat, S.teams.B.chat]) for (const m of list) if (!m.n) m.n = ++S.seq; // saves from before chat was numbered
  // saves from before captains picked teams (a picking with no pool left is over: its players are all on teams)
  if (!S.picking || typeof S.picking !== 'object' || S.phase !== 'lobby' || !Array.isArray(S.picking.pool)) S.picking = null;
  if (!S.hiddenAt || typeof S.hiddenAt !== 'object') S.hiddenAt = {}; // saves from before the game noticed pages out of sight
  if (typeof S.cluesInAt !== 'number') S.cluesInAt = 0; // saves from before: long ago, so nobody is waited for
  return S;
}

/** Moves the game's timestamps onto another browser's clock (after a host hand-off), or past the time the room was closed (a host reopening a saved room). */
export function shiftClock(S, ms) {
  if (S.deadline) S.deadline += ms;
  if (S.cluesInAt) S.cluesInAt += ms;
  for (const list of [S.chat, S.teams.A.chat, S.teams.B.chat]) for (const m of list) m.ts += ms;
  for (const id of Object.keys(S.hiddenAt || {})) S.hiddenAt[id] += ms;
}

/**
 * Whether an offline player can be dropped to make room: anyone in the lobby, or someone who was
 * watching. Not, during a game, someone the host let see both teams' words: dropped, they could come
 * back as someone new and ask to join a team. Kept, they're still marked as seeing everything.
 */
export const removable = (S, id) => S.phase === 'lobby' || (S.players[id].team === null && (S.phase === 'over' || !has(S.seers, id)));

/**
 * For a teammate of the team's encryptor, while clues are written: ms until they can take over (0 =
 * now), or null while the encryptor is connected and looking at the game. The encryptor must have been
 * gone TAKEOVER_AFTER, so a dropped connection that comes right back (or a host reload) doesn't count;
 * or, still connected, have had their page out of sight for AWAY_AFTER, as long as it takes the game
 * to treat someone as away (markHidden). They aren't marked away, though: the job is theirs until a
 * teammate takes it, and their clues still count if they come back and send them.
 */
function takeoverWait(S, T, now) {
  const enc = has(S.players, T.enc) ? S.players[T.enc] : null;
  if (enc?.online) {
    if (enc.away) return 0; // someone who said they'd be right back went on purpose: no need to wait
    const hid = hiddenFor(S, T.enc, now);
    return hid === null ? null : Math.max(0, AWAY_AFTER - hid);
  }
  return enc ? Math.max(0, TAKEOVER_AFTER - (now - (enc.offlineAt ?? 0))) : 0;
}

/** Whether a player is here to play: connected, and not marked away (see the away action). */
const isHere = (q) => !!q && q.online && !q.away;

/** How long (ms) a player's page has been out of sight while they're connected (see tidyLooks), or null if it's in sight. */
function hiddenFor(S, id, now) {
  const q = has(S.players, id) ? S.players[id] : null;
  return q?.online && q.elsewhere === true && has(S.hiddenAt, id) ? Math.max(0, now - S.hiddenAt[id]) : null;
}

/** Whether a player is here to write clues: here (isHere), with their page not out of sight for AWAY_AFTER or more. */
const present = (S, id, now) => isHere(S.players[id]) && (hiddenFor(S, id, now) ?? 0) < AWAY_AFTER;

/**
 * For an encryptor deciding for their team alone: null while a teammate is
 * connected, otherwise the ms until every teammate has been gone
 * TAKEOVER_AFTER (0 = now), so a host reload or a blip doesn't count.
 * With `away`, a teammate who said they'd be right back counts as gone, at once: the round
 * goes on without them. The tiebreak waits for them, though (tbsettle): it has no clock, and it decides the game.
 * One the game marked away (markHidden) never said so, though: they may just not have looked at the game
 * for a while, and their tab's title flashes as the clues come in (main.js). While guessing, they count as
 * gone once the clues have been in TAKEOVER_AFTER, as if they'd dropped out just then, so the encryptor
 * doesn't get to decode their own code alone straight away while a teammate could still come back to it.
 */
export function soloWait(S, team, id, now, away = false) {
  let wait = 0;
  for (const m of members(S, team)) {
    if (m === id) continue;
    const q = S.players[m];
    if (q.online && !(away && q.away)) return null;
    const since = !q.online ? (q.offlineAt ?? 0) : q.awayAuto && S.phase === 'guess' ? S.cluesInAt : null;
    if (since !== null) wait = Math.max(wait, TAKEOVER_AFTER - (now - since));
  }
  return wait;
}

/** Why an encryptor can't decode or lock in alone yet, or null if they can. */
function soloProblem(S, team, id, now, whenOnline) {
  const wait = soloWait(S, team, id, now, true);
  if (wait === null) return whenOnline;
  if (wait <= 0) return null;
  const dropped = members(S, team).every((m) => m === id || !S.players[m].online);
  return `Your teammates ${dropped ? 'only just dropped out' : 'aren’t looking at the game'}. If they’re not back in ${Math.ceil(wait / 1000)} seconds, you can decide for your team.`;
}

/** Player ids on a team (or watching, with team null), in the order they joined it. */
export function members(S, team) {
  return Object.keys(S.players)
    .filter((id) => S.players[id].team === team)
    .sort((a, b) => S.players[a].seq - S.players[b].seq);
}

/** The smaller team (Coral when equal), for someone joining in the waiting room. */
const smallerTeam = (S) => (members(S, 'A').length <= members(S, 'B').length ? 'A' : 'B');

/**
 * In the lobby, adds a player to the smaller team, or while captains are picking, to the players
 * still to be picked. Mid-game they start out watching.
 */
export function addPlayer(S, id, name) {
  let team = null;
  if (S.phase === 'lobby' && !S.picking) team = smallerTeam(S);
  S.players[id] = { name: clean(name, 20) || 'Player', team, online: true, seq: ++S.seq };
  if (S.phase === 'lobby' && S.picking) S.picking.pool.push(id);
  claimStatsRow(S.stats.players, S.players, id); // someone back as a new player keeps their row
  claimStatsRow(S.predTally, S.players, id); // and someone watching keeps their guesses at the codes
}

/**
 * Whoever on the team has gone longest without being encryptor (in this game
 * or an earlier one): players who are here first (online, not away, and with
 * their page not out of sight for AWAY_AFTER: present), then anyone online, then
 * anyone; ties go to who joined the team first. `not` leaves one player out
 * (someone passing). Nothing secret goes into it, so every view can say who
 * writes each team's clues next (viewFor).
 */
function nextEncryptor(S, team, now, not = null) {
  const m = members(S, team).filter((id) => id !== not);
  const here = m.filter((id) => present(S, id, now));
  const online = m.filter((id) => S.players[id].online);
  const pool = here.length ? here : online.length ? online : m;
  const at = (id) => S.players[id].encAt || 0;
  return pool.reduce((best, id) => (best === null || at(id) < at(best) ? id : best), null);
}

/**
 * Who'll write the team's clues next round later on, if nothing else changes: as someone's page passes
 * AWAY_AFTER out of sight, they're no longer present, so nextEncryptor can pick someone else with nobody doing
 * anything, and nothing sends a new view then. [{ ms, id }]: from `ms` after now it's `id`, soonest first, each
 * a change from the one before. Each page counts these down on its own clock and redraws as each is due
 * (main.js), so "writes next" never names someone the round won't pick. Like nextEncryptor, nothing secret.
 */
function nextLater(S, team, now) {
  const due = members(S, team)
    .map((id) => (isHere(S.players[id]) ? hiddenFor(S, id, now) : null))
    .filter((hid) => hid !== null && hid < AWAY_AFTER)
    .map((hid) => AWAY_AFTER - hid)
    .sort((a, b) => a - b);
  const later = [];
  let was = nextEncryptor(S, team, now);
  for (const ms of new Set(due)) {
    const id = nextEncryptor(S, team, now + ms);
    if (id !== was) later.push({ ms, id });
    was = id;
  }
  return later;
}

/**
 * Away by itself: as a round's encryptors are picked, anyone on the team whose page has been out of sight
 * for AWAY_AFTER is marked as away, as if they'd tapped "Be right back", so the job doesn't go to someone
 * who isn't there to do it, and the round doesn't wait on them (bothReady; an encryptor they leave alone
 * waits a little once the clues are in, though, see soloWait). awayAuto says the game
 * did it, so they're back as soon as their page is in sight again (tidyLooks). Only as a round starts: never
 * someone part way through writing clues, whose job a teammate can take over instead (takeoverWait).
 */
function markHidden(S, team, now) {
  for (const id of members(S, team)) {
    const q = S.players[id];
    if (q.away || (hiddenFor(S, id, now) ?? 0) < AWAY_AFTER) continue;
    q.away = true;
    q.awayAuto = true;
  }
}

/** Makes `id` the team's encryptor for this round, and notes the turn for choosing later encryptors. */
function setEncryptor(S, T, id) {
  T.enc = id;
  if (id && has(S.players, id)) S.players[id].encAt = ++S.encSeq;
  T.nudges = 0;
  T.nudgeBy = null;
  T.nudgeAt = 0;
  T.written = 0; // a new encryptor (or a fresh code) starts with nothing written
}

// ---------------------------------------------------------------- flow

function startGame(S, words, now) {
  const w = dealWords(S, words);
  for (const k of TEAMS) S.teams[k] = { ...newTeam(), chat: S.teams[k].chat };
  Object.assign(S, { votes: {}, preds: {}, predRound: null, predTally: {}, clueTally: {}, gone: {} });
  S.gameNo++;
  S.teams.A.words = w.slice(0, 4);
  S.teams.B.words = w.slice(4, 8);
  S.round = 0;
  S.tbResult = null;
  S.recorded = false;
  startRound(S, now);
}

function startRound(S, now) {
  S.round++;
  S.phase = 'clue';
  S.result = null;
  S.after = null;
  S.winner = null;
  S.reason = '';
  S.preds = {};
  S.predRound = null;
  for (const k of TEAMS) {
    const T = S.teams[k];
    markHidden(S, k, now);
    setEncryptor(S, T, nextEncryptor(S, k, now));
    dealCode(T);
    T.clues = null;
    T.draft = { decode: [0, 0, 0], intercept: [0, 0, 0] };
    T.pickBy = newPickBy();
    T.locked = null;
    T.tb = null;
    T.tbLast = null;
    T.ready = null;
  }
  stepClock(S, now);
}

/** Why a new game can't start with the teams as they are (each player's team by `teamOf`), or null. */
function startProblem(S, pool, teamOf = (id) => S.players[id].team) {
  for (const t of TEAMS) {
    if (Object.keys(S.players).filter((id) => teamOf(id) === t && S.players[id].online).length < 2) return `${TN[t]} needs at least two players.`;
  }
  if (pool.length < MIN_WORDS) return `There are fewer than ${MIN_WORDS} words to deal. Add a word pack.`;
  return null;
}

/**
 * Ends the captains' picking: anyone still to be picked joins the smaller team, in the order they
 * were in the pool, as a newcomer to the waiting room would.
 */
function stopPicking(S) {
  const P = S.picking;
  if (!P) return;
  S.picking = null;
  for (const id of P.pool) {
    if (!has(S.players, id) || S.players[id].team !== null) continue;
    S.players[id].team = smallerTeam(S);
    S.players[id].seq = ++S.seq;
  }
}

/**
 * The network code drops players from the waiting room without an action: anyone who clicks Leave, and
 * offline players when the room is full (removable). So the picking lets go of anyone who has gone
 * (see tidy): without a captain it stops, and with nobody left to pick it's over.
 */
function tidyPicking(S) {
  const P = S.picking;
  if (!P) return;
  if (S.phase !== 'lobby' || !has(S.players, P.capA) || !has(S.players, P.capB)) return stopPicking(S);
  P.pool = P.pool.filter((id) => has(S.players, id) && S.players[id].team === null);
  if (!P.pool.length) S.picking = null;
}

/** A team's go at naming the other team's words, missed: nobody on it was here (by: null), or the host showed the words without waiting (by: the host). */
const missedGo = (by) => ({ guess: ['', '', '', ''], by, m: [false, false, false, false], typo: [false, false, false, false], n: 0, skip: true, missed: true });

/**
 * After a game, a team's words stay hidden until the other team has had its go at naming them (wordsOut).
 * A team with nobody here misses its go, so the words come out rather than stay hidden for good: everyone on
 * it away, or offline for TAKEOVER_AFTER (so a host reload or a blip doesn't count). Players going offline
 * isn't an action, so while the wait runs, the clock is set for its end, and expire() looks again then.
 * Returns whether a team missed its go.
 */
function skipGoneNaming(S, now) {
  if (S.phase !== 'over' || S.tbResult) return false;
  let missed = false;
  for (const t of TEAMS) {
    if (S.teams[t].named) continue;
    const wait = soloWait(S, t, null, now, true);
    if (wait === 0) {
      S.teams[t].named = missedGo(null);
      missed = true;
    } else if (wait !== null) S.deadline = Math.min(S.deadline || Infinity, now + wait);
  }
  return missed;
}

/**
 * Who's looking (common/looking.js): the network code marks a player whose page is out of sight with
 * `elsewhere`, and clears it when the page is back in sight (or they go offline), without an action. So the
 * game notes when it first sees each connected player's page out of sight (S.hiddenAt), to tell when it has
 * been AWAY_AFTER (markHidden, takeoverWait), and forgets it once the page is in sight again. Someone
 * offline keeps theirs: a phone that drops the connection while out of sight is still out of sight. Anyone
 * the game marked away for it is back as soon as their page is in sight, and told why (myBack).
 */
function tidyLooks(S, now) {
  for (const id of Object.keys(S.hiddenAt)) if (!has(S.players, id)) delete S.hiddenAt[id];
  for (const id of Object.keys(S.players)) {
    const q = S.players[id];
    if (!q.online) continue;
    if (q.elsewhere === true) {
      if (!has(S.hiddenAt, id)) S.hiddenAt[id] = now;
      continue;
    }
    delete S.hiddenAt[id];
    if (q.awayAuto) comeBack(q, 'look');
  }
}

/**
 * Puts right what changes without an action. The network code drops players who leave the waiting room
 * and marks players offline, then sends everyone new views; so before and after each action, and before
 * each view, the captains' picking lets go of anyone who has gone, and after a game, a team with nobody
 * here misses its go at naming the other team's words. Nobody is shown a picking that has lost a captain
 * or has nobody left to pick, nor waits for ever on a team that has gone. And the game keeps up with
 * whose page is out of sight (tidyLooks).
 */
function tidy(S, now) {
  tidyLooks(S, now);
  tidyPicking(S);
  skipGoneNaming(S, now);
}

/** Deals everyone on a team onto the two teams at random, the online players evenly. */
function shuffleTeams(S) {
  const playing = Object.keys(S.players).filter((id) => S.players[id].team !== null);
  const online = playing.filter((id) => S.players[id].online);
  [...shuffled(online), ...shuffled(playing.filter((id) => !online.includes(id)))].forEach((id, i) => {
    S.players[id].team = TEAMS[i % 2];
    S.players[id].seq = ++S.seq;
  });
}

/** Ends the game in hand and clears the teams (team chat goes with the game, so whoever is on a team next time can't read it). */
function clearGame(S) {
  for (const t of TEAMS) S.teams[t] = newTeam();
  Object.assign(S, { round: 0, deadline: null, paused: null, held: false, result: null, after: null, winner: null, reason: '', tbResult: null, asks: {}, seers: {},
    votes: {}, preds: {}, predRound: null, predTally: {}, clueTally: {}, gone: {} });
}

/**
 * After a game, everyone's words are out, so someone watching picks a team for the next game without
 * asking (see team). They join it as the next game starts, or back in the waiting room: joining at
 * once would put them on the team that just played, in its result and the game's record.
 */
function joinPicked(S) {
  for (const id of Object.keys(S.asks)) {
    if (!has(S.players, id) || S.players[id].team !== null) continue;
    S.players[id].team = S.asks[id];
    S.players[id].seq = ++S.seq;
  }
  S.asks = {};
}

/** Deals the team a code it hasn't had yet this game (any code, once all 24 are used). */
function dealCode(T) {
  let pool = CODES.filter((c) => !T.used.includes(c.join('')));
  if (!pool.length) pool = CODES;
  T.code = pool[rnd(pool.length)].slice();
  T.used.push(T.code.join(''));
}

/**
 * Someone else writes the team's clues this round. They get a fresh code,
 * because the old encryptor has seen the first one and is now guessing; with
 * the clock running, they get the full time too.
 */
function newEncryptor(S, T, id, now) {
  if (T.enc === id) return;
  setEncryptor(S, T, id);
  dealCode(T);
  const full = S.settings.timer * 1000;
  if (S.deadline) S.deadline = Math.max(S.deadline, now + full);
  if (S.paused != null) S.paused = Math.max(S.paused, full);
}

/**
 * One team has finished its step: with a timer on, the other team's clock starts (unless it's already
 * running, or paused). While the host has the clock paused, it starts paused, with the full time.
 */
function startClock(S, now) {
  if (S.settings.timer <= 0 || S.deadline || S.paused != null) return;
  if (S.held) S.paused = S.settings.timer * 1000;
  else S.deadline = now + S.settings.timer * 1000;
}

/**
 * A new step begins (writing clues, or guessing): the clock starts now for both teams, or waits until
 * one team finishes. A pause carries on into it: the host paused for a reason, and the step doesn't
 * know whether that's over. The clock then waits, with the step's full time, until the host resumes.
 */
function stepClock(S, now) {
  const full = S.settings.timer > 0 && S.settings.clockFrom === 'start' ? S.settings.timer * 1000 : null;
  S.deadline = full && !S.held ? now + full : null;
  S.paused = full && S.held ? full : null;
}

/**
 * After a round's results, with the pause on: whether each team has said it's ready. A team with nobody
 * here (online, and not away) can't say so, so it doesn't hold the game up; but one team must have.
 */
const bothReady = (S) => TEAMS.some((t) => S.teams[t].ready) && TEAMS.every((t) => S.teams[t].ready || !members(S, t).some((m) => isHere(S.players[m])));

/** Leaves the round's results: to the next round, the tiebreak, or the end. */
function moveOn(S, now) {
  for (const t of TEAMS) S.teams[t].ready = null;
  if (S.after === 'next') startRound(S, now);
  else if (S.after === 'tiebreak') {
    S.phase = 'tiebreak';
    for (const t of TEAMS) Object.assign(S.teams[t], { tb: null, tbLast: null });
  } else S.phase = 'over';
}

/**
 * Applies the timer if it has run out: unwritten clues become blanks, and
 * teams still guessing are locked in with their current picks. After a game, the
 * clock marks the end of the wait for a team that has all gone (skipGoneNaming).
 * Returns true if anything changed. The host calls this when the clock ends.
 */
export function expire(S, now = Date.now()) {
  if (!S.deadline || now < S.deadline) return false;
  S.deadline = null;
  if (S.phase === 'clue') {
    for (const k of TEAMS) {
      const T = S.teams[k];
      if (!T.clues) T.clues = [TIMEOUT_CLUE, TIMEOUT_CLUE, TIMEOUT_CLUE];
    }
    S.phase = 'guess';
    S.cluesInAt = now;
    stepClock(S, now);
    return true;
  }
  if (S.phase === 'guess') {
    const canIntercept = S.round >= INTERCEPT_FROM;
    for (const k of TEAMS) {
      const T = S.teams[k];
      if (!T.locked) {
        T.locked = { decode: T.draft.decode.slice(), intercept: canIntercept ? T.draft.intercept.slice() : null, late: true, by: null };
      }
    }
    reveal(S);
    return true;
  }
  if (S.phase === 'over') return skipGoneNaming(S, now);
  return false;
}

/** Both teams have locked in: score the round, record it and update the scoreboard. */
function reveal(S) {
  S.deadline = null;
  S.paused = null;
  for (const t of TEAMS) S.teams[t].ready = null;
  const result = {};
  for (const k of TEAMS) {
    const T = S.teams[k];
    const O = S.teams[OPP[k]];
    const decode = T.locked.decode;
    const intercept = O.locked.intercept; // the other team's guess at our code
    result[k] = {
      code: T.code.slice(),
      clues: T.clues.slice(),
      enc: T.enc,
      decode,
      intercept,
      decOk: sameCode(decode, T.code),
      icpOk: sameCode(intercept, T.code),
      late: !!T.locked.late,
    };
    // who set each number, for the replay after the game: this team's own picks, and the other team's at this code
    T.history.push({ r: S.round, ...result[k], pickBy: { dec: T.pickBy.dec.slice(), icp: O.pickBy.icp.slice() } });
    const tally = tallyFor(S, T.enc);
    if (tally) {
      tally.clued++;
      if (result[k].decOk) tally.decoded++;
      if (result[k].icpOk) tally.intercepted++;
    }
  }
  for (const k of TEAMS) {
    if (!result[k].decOk) S.teams[k].fumbles++;
    if (result[k].icpOk) S.teams[OPP[k]].intercepts++;
  }
  S.result = result;
  S.phase = 'reveal';
  scorePredictions(S);
  decideWhatsNext(S);
}

/**
 * At a round's results: how the people watching did at guessing both codes,
 * for fun. Someone who has since joined a team, or whom the host let see both
 * codes, doesn't count. Their guesses go, ready for the next round.
 */
function scorePredictions(S) {
  S.predRound = {};
  for (const id of Object.keys(S.preds)) {
    const p = has(S.players, id) ? S.players[id] : null;
    if (!p || p.team !== null || has(S.seers, id)) continue;
    const got = {};
    for (const k of TEAMS) got[k] = S.preds[id][k].every((v) => v > 0) ? sameCode(S.preds[id][k], S.teams[k].code) : null;
    if (TEAMS.every((k) => got[k] === null)) continue;
    S.predRound[id] = got;
    if (!has(S.predTally, id)) S.predTally[id] = { name: p.name, right: 0, tried: 0 };
    const t = S.predTally[id];
    t.name = p.name;
    for (const k of TEAMS) {
      if (got[k] === null) continue;
      t.tried++;
      if (got[k]) t.right++;
    }
  }
  S.preds = {};
}

function decideWhatsNext(S) {
  const A = S.teams.A;
  const B = S.teams.B;
  const need = S.settings.stakes || WIN_TOKENS;
  const aWins = A.intercepts >= need || B.fumbles >= need;
  const bWins = B.intercepts >= need || A.fumbles >= need;

  if (aWins !== bWins) {
    const w = aWins ? 'A' : 'B';
    S.after = 'over';
    S.winner = w;
    S.reason = S.teams[w].intercepts >= need
      ? `${TN[w]} intercepted ${NUMBER_WORDS[need]} codes.`
      : `${TN[OPP[w]]} fumbled ${NUMBER_WORDS[need]} of its own codes.`;
    recordGame(S);
    return;
  }
  if (!aWins && (!S.maxRounds || S.round < S.maxRounds)) {
    S.after = 'next';
    return;
  }
  // Both finished in the same round, or rounds ran out: compare scores.
  const sa = A.intercepts - A.fumbles;
  const sb = B.intercepts - B.fumbles;
  const why = aWins ? 'Both teams finished in the same round' : `That was the last of ${S.maxRounds} rounds`;
  if (sa !== sb) {
    S.after = 'over';
    S.winner = sa > sb ? 'A' : 'B';
    S.reason = `${why}, so it comes down to intercepts minus fumbles: ${TN.A} ${signed(sa)}, ${TN.B} ${signed(sb)}.`;
    recordGame(S);
  } else {
    S.after = 'tiebreak';
    S.reason = `${why}, and both teams are on ${signed(sa)} (intercepts minus fumbles).`;
  }
}

/**
 * Lower case without accents, so "Café" and "cafe" (or "Москва" and "москва")
 * compare equal. Only Latin, Greek and Cyrillic letters lose their marks: in
 * scripts such as Hindi the marks are vowels, so कमल and कमाल stay different.
 */
const fold = (s) => clean(s, 80).normalize('NFKD').replace(/([\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}])\p{M}+/gu, '$1').toLowerCase();
const normalizeWord = (s) => fold(s).replace(/[^\p{L}\p{M}\p{N}]/gu, '');
const ARTICLE = /^(?:the|a|an)\s+/; // "the anchor" names the anchor

/** Whether `b` is `a` or its plural: -s, -es, y → -ies (cherries) or f → -ves (wolves, knives). */
const pluralOf = (a, b) => a === b || b === a + 's' || b === a + 'es'
  || (a.length > 2 && a.endsWith('y') && b === a.slice(0, -1) + 'ies')
  || (a.length > 2 && a.endsWith('f') && b === a.slice(0, -1) + 'ves')
  || (a.length > 3 && a.endsWith('fe') && b === a.slice(0, -2) + 'ves');

/** Forgiving word comparison for the tiebreak: ignores case, accents, spaces, punctuation, a leading "the", and plurals. */
export function wordsMatch(a, b) {
  a = normalizeWord(fold(a).replace(ARTICLE, ''));
  b = normalizeWord(fold(b).replace(ARTICLE, ''));
  return !!a && !!b && (pluralOf(a, b) || pluralOf(b, a));
}

// Scripts in which one letter more or less is a slip of the keyboard. In others, such as Hindi, a mark is a vowel: one more makes another word.
const ALPHABETIC = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}]+$/u;

/** Whether `g` is `w` with one letter missing, or with two letters next to each other swapped. */
function slip(g, w) {
  const a = [...g], b = [...w];
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length - 1) return a.slice(i).join('') === b.slice(i + 1).join('');
  if (a.length !== b.length || i >= a.length - 1) return false;
  return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2).join('') === b.slice(i + 2).join('');
}

/**
 * Whether a tiebreak guess is word `w` with one slip: a letter missing
 * ("elphant") or two letters next to each other swapped ("elehpant"), plural
 * or not. Only for words of TYPO_FROM letters or more, since one letter turns a
 * short word into another. A wrong letter doesn't count: "horse" isn't "house".
 */
export function typoOf(guess, w) {
  const word = normalizeWord(fold(w).replace(ARTICLE, ''));
  const g = normalizeWord(fold(guess).replace(ARTICLE, ''));
  if (!g || [...word].length < TYPO_FROM || !ALPHABETIC.test(word) || !ALPHABETIC.test(g)) return false;
  const forms = [g];
  if (g.endsWith('s')) forms.push(g.slice(0, -1));
  if (g.endsWith('es')) forms.push(g.slice(0, -2));
  return forms.some((f) => slip(f, word));
}

// Endings that make another form of the same word: foggy, quickly, baked, kindness.
const SUFFIXES = ['s', 'es', 'y', 'ly', 'er', 'ers', 'est', 'ed', 'ing', 'ings', 'ish', 'ness', 'ful', 'less'];
// After a doubled last letter or a dropped final e, only endings that start with a vowel: fogg-y, runn-ing, bak-ing.
const VOWEL_SUFFIXES = ['y', 'er', 'ers', 'est', 'ed', 'ing', 'ings', 'ish'];
// After y turns into i: cherri-es, happi-ness, funni-er.
const I_SUFFIXES = ['es', 'er', 'ers', 'est', 'ed', 'ly', 'ness', 'ful', 'less'];

/** Whether clue token `c` is word `w` or a form of it (fog → foggy, bake → baking, cherry → cherries, wolf → wolves). */
function formOf(c, w) {
  if (c === w) return true;
  const stems = [[w, SUFFIXES]];
  if (w.length >= 3) stems.push([w + w.at(-1), VOWEL_SUFFIXES]); // fog → fogg-y, run → runn-ing
  if (w.length >= 3 && w.endsWith('e') && !w.endsWith('ee')) stems.push([w.slice(0, -1), VOWEL_SUFFIXES]); // bake → bak-ing, but not bee → be-ing
  if (w.length >= 3 && w.endsWith('y')) stems.push([w.slice(0, -1) + 'i', I_SUFFIXES]); // cherry → cherri-es
  if (w.length >= 3 && w.endsWith('f')) stems.push([w.slice(0, -1) + 'v', ['es']]); // wolf → wolv-es
  if (w.length >= 4 && w.endsWith('fe')) stems.push([w.slice(0, -2) + 'v', ['es']]); // knife → kniv-es
  return stems.some(([st, ends]) => c.length > st.length && c.startsWith(st) && ends.includes(c.slice(st.length)));
}

// Small words that don't give anything away, even when a secret phrase contains them.
const STOP_WORDS = new Set(['a', 'an', 'the', 'of', 'in', 'on', 'at', 'to', 'by', 'and', 'or', 'for', 'with', 'my', 'our', 'your', 'its', 'is']);
/** The words in a clue or secret word, without small words (unless that's all there is, as in a custom word "The"). */
function tokens(s) {
  const all = fold(s).split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  const kept = all.filter((t) => !STOP_WORDS.has(t));
  return kept.length ? kept : all;
}

// Scripts written without spaces between words, where a word sits inside a longer one at any length (子猫 holds 猫).
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/**
 * Whether clue token `c` looks a lot like word `w`: it contains it ("beehive"
 * for bee) or is the start or end of it ("cycle" for bicycle). Often a
 * giveaway, but not always ("train" contains rain), so it's only a warning.
 */
function looksLike(c, w) {
  if (c.includes(w) && (w.length >= 4 || UNSPACED.test(w))) return true;
  if (w.length === 3 && c.length - w.length >= 3 && (c.startsWith(w) || c.endsWith(w))) return true; // "beehive", but not "start" for art
  const rest = w.length - c.length;
  return (w.startsWith(c) || w.endsWith(c)) && ((c.length >= 3 && rest >= 3) || (c.length >= 4 && rest >= 2));
}

/**
 * Checks a clue against the team's own secret words. Returns null when it's
 * fine, or { word, blocked }:
 * - blocked: the clue is one of the words or a form of it ("bananas",
 *   "foggy"), even spelled out ("b e e"). The host refuses it.
 * - not blocked: the clue contains a word or part of one ("beehive" for bee,
 *   "cycle" for bicycle, but also "train" for rain). The encryptor is warned
 *   and decides; clues are public, so the other team can call it out.
 */
export function clueProblem(clue, words) {
  const ct = tokens(clue);
  const joined = ct.join('');
  if (!joined) return null;
  let warn = null;
  for (const word of words || []) {
    const wt = tokens(word);
    const whole = wt.join('');
    if (!whole) continue;
    const same = (c, w) => formOf(c, w) || formOf(w, c);
    if (same(joined, whole) || wt.some((w) => ct.some((c) => same(c, w)))) return { word, blocked: true };
    if (!warn && (looksLike(joined, whole) || wt.some((w) => ct.some((c) => looksLike(c, w))))) warn = word;
  }
  return warn ? { word: warn, blocked: false } : null;
}

/**
 * How a team did at naming the other team's four words (`guess` for `words`, in order), in the tiebreak
 * or after a game: { m, typo, n }, which guesses count, which of those were near misses, and how many count.
 */
export function nameScore(guess, words) {
  const exact = words.map((w, i) => wordsMatch(guess[i], w));
  const typo = words.map((w, i) => !exact[i] && typoOf(guess[i], w)); // counted, and marked as a near miss
  const m = exact.map((x, i) => x || typo[i]);
  return { m, typo, n: m.filter(Boolean).length };
}

/**
 * Whether team k's words are out after the game: once the other team has had its go at naming
 * them (or did in the tiebreak), or missed it (skipGoneNaming, showwords). Until then only k, and
 * anyone the host let see everything, sees them.
 */
const wordsOut = (S, k) => S.phase === 'over' && (!!S.tbResult || !!S.teams[OPP[k]].named);

/** Decides the tiebreak once both teams are in. `away`: a team the host settled it without (see tbsettle), which named none. */
function resolveTiebreak(S, away = null) {
  const r = {};
  for (const k of TEAMS) r[k] = nameScore(S.teams[k].tb.guess, S.teams[OPP[k]].words);
  S.tbResult = r;
  S.phase = 'over';
  if (r.A.n !== r.B.n) {
    S.winner = r.A.n > r.B.n ? 'A' : 'B';
    S.reason = `Tiebreak: ${TN.A} named ${r.A.n} of ${TN.B}’s words and ${TN.B} named ${r.B.n} of ${TN.A}’s.`;
  } else {
    S.winner = null;
    S.reason = `Tiebreak: both teams named ${r.A.n} of the other’s words.`;
  }
  if (away) S.reason += ` Nobody on ${TN[away]} was online to answer.`;
  recordGame(S);
}

// ---------------------------------------------------------------- scoreboard

/** The name of a player, or of one the host removed during this game (see kick), or ''. */
const nameOf = (S, id) => (has(S.players, id) ? S.players[id].name : has(S.gone, id) ? S.gone[id] : '');

/** A player's scoreboard entry, created on first use. Keeps the last known name for players who left. */
function statsFor(S, id) {
  if (!id) return null;
  const all = S.stats.players;
  if (!all[id]) all[id] = { name: '', played: 0, won: 0, clued: 0, decoded: 0, intercepted: 0 };
  if (nameOf(S, id)) all[id].name = nameOf(S, id);
  return all[id];
}

/**
 * A player's rounds as encryptor in this game, created on first use. They go on the scoreboard only
 * when the game counts (recordGame): a game the host ends part way through leaves no trace there.
 */
function tallyFor(S, id) {
  if (!id) return null;
  if (!has(S.clueTally, id)) S.clueTally[id] = { name: '', clued: 0, decoded: 0, intercepted: 0 };
  const t = S.clueTally[id];
  if (nameOf(S, id)) t.name = nameOf(S, id);
  return t;
}

/** Adds a finished game to the scoreboard, once. */
function recordGame(S) {
  if (S.recorded) return;
  S.recorded = true;
  S.stats.games++;
  if (S.winner) S.stats.wins[S.winner]++;
  else S.stats.draws++;
  for (const k of TEAMS) {
    for (const id of members(S, k)) {
      const st = statsFor(S, id);
      st.played++;
      if (S.winner === k) st.won++;
    }
  }
  for (const id of Object.keys(S.clueTally)) {
    const t = S.clueTally[id];
    const st = statsFor(S, id);
    if (!st.name) st.name = t.name;
    st.clued += t.clued;
    st.decoded += t.decoded;
    st.intercepted += t.intercepted;
  }
  S.clueTally = {};
}

/**
 * A clue of this game from its key 'A:2:0' (team, round, which clue): { text, enc, team, r, i },
 * or null for anything else, or a blank left when time ran out.
 */
export function findClue(S, key) {
  const m = typeof key === 'string' ? /^([AB]):(\d{1,3}):([0-2])$/.exec(key) : null;
  if (!m) return null;
  const h = S.teams[m[1]].history.find((x) => x.r === +m[2]);
  const text = h?.clues[+m[3]];
  if (!text || text === TIMEOUT_CLUE) return null;
  return { text, enc: h.enc, team: m[1], r: h.r, i: +m[3] };
}

// ---------------------------------------------------------------- actions

// Each handler gets (S, action, ctx) and returns an error string to refuse,
// or nothing to accept. ctx = { id, p, k, T, phase, isHost, words, now }:
// the acting player's id and record, their team key (null when watching) and
// team state, the phase, whether they host, a word list override and the time.
// A handler returns NOTHING instead to accept an action that showed nobody
// doing anything (an empty chat message, say), so it doesn't count as someone
// away coming back (BACK_ON). It isn't refused: the page that sent it isn't told off.
const NOTHING = Symbol('nothing');

const ACTIONS = {
  // Pick a team, or { team: null } to watch. Mid-game, joining a team shows
  // you its words, so someone watching asks and the host lets them in (see letin).
  // After a game everyone's words are out: someone watching picks a team for the next game (joinPicked).
  // While captains pick the teams, asking for either team puts you among the players to be picked, and
  // watching takes you out of them; a captain stays a captain until the host stops the picking.
  team(S, a, { id, p, phase, isHost }) {
    const target = a.team ?? null;
    if (target !== null && !TEAMS.includes(target)) return 'Unknown team.';
    if (target !== null && has(S.seers, id) && phase !== 'over') return 'You can see both teams’ words, so you can’t join a team until this game ends.';
    const P = phase === 'lobby' ? S.picking : null;
    if (P) {
      if (id === P.capA || id === P.capB) return 'You’re a captain. The host can stop the picking if you’d rather not be.';
      if (target === null) {
        P.pool = P.pool.filter((x) => x !== id);
        if (p.team !== null) {
          p.team = null;
          p.seq = ++S.seq;
        }
        if (!P.pool.length) S.picking = null; // the last one waiting to be picked watches instead: nobody is left to pick
        return;
      }
      if (p.team !== null) return 'The captains are picking the teams.';
      if (!P.pool.includes(id)) P.pool.push(id);
      return;
    }
    if (phase !== 'lobby') {
      if (p.team !== null) return 'Teams are set once the game starts.';
      delete S.asks[id];
      if (target === null) return; // took back their request
      if (!isHost || phase === 'over') {
        S.asks[id] = target;
        return;
      }
    }
    p.team = target;
    p.seq = ++S.seq;
  },

  // The host answers a request to join a team mid-game: { id, ok: true } lets them in.
  letin(S, a, { isHost }) {
    if (!isHost) return 'Only the host can let players in.';
    const target = String(a.id);
    if (!has(S.asks, target)) return;
    if (S.phase === 'over') return; // a team picked after a game is joined when the next one starts (joinPicked)
    const team = S.asks[target];
    delete S.asks[target];
    if (a.ok !== true || !has(S.players, target) || S.players[target].team !== null || S.phase === 'lobby') return;
    S.players[target].team = team;
    S.players[target].seq = ++S.seq;
  },

  // During a game, the host lets someone watching ({ id }) see what both teams see: their words, codes,
  // clues, picks and notes, but not their team chat. Everyone can see who. It can't be taken back,
  // and lasts until the game ends; until then, that person can't join a team.
  seer(S, a, { isHost, phase }) {
    if (!isHost) return 'Only the host can do that.';
    if (!['clue', 'guess', 'reveal', 'tiebreak'].includes(phase)) return 'You can do this once the game has started.';
    const target = String(a.id);
    if (!has(S.players, target) || S.players[target].team !== null) return 'Only someone watching can see everything.';
    S.seers[target] = true;
    delete S.asks[target];
    delete S.preds[target]; // they see both codes now
  },

  // Shuffling while captains pick stops the picking: everyone still to be picked is shuffled in too.
  shuffle(S, a, { isHost, phase }) {
    if (!isHost || phase !== 'lobby') return 'Only the host can shuffle teams.';
    stopPicking(S);
    shuffleTeams(S);
  },

  // In the waiting room, the host names two captains, { a, b }: a captains Coral and b Cobalt. Everyone else on a
  // team waits to be picked, and the captains take turns picking them (see choose), Coral first.
  // { stop: true } ends it, and anyone not picked yet joins the smaller team.
  captains(S, a, { isHost, phase }) {
    if (!isHost || phase !== 'lobby') return 'Only the host can choose captains, in the waiting room.';
    if (a.stop === true) return stopPicking(S);
    const capA = String(a.a), capB = String(a.b);
    if (!has(S.players, capA) || !has(S.players, capB) || capA === capB) return 'Pick two different players as captains.';
    for (const c of [capA, capB]) if (!S.players[c].online) return `${S.players[c].name} is offline.`;
    stopPicking(S); // naming new captains starts the picking again
    const pool = Object.keys(S.players)
      .filter((id) => S.players[id].team !== null && id !== capA && id !== capB)
      .sort((x, y) => S.players[x].seq - S.players[y].seq);
    for (const id of pool) S.players[id].team = null;
    for (const [c, t] of [[capA, 'A'], [capB, 'B']]) {
      S.players[c].team = t;
      S.players[c].seq = ++S.seq;
    }
    S.picking = pool.length ? { capA, capB, turn: 'A', pool } : null;
  },

  // A captain picks a player for their team, on their turn: { id }. The host picks for a captain who is
  // offline (or gone), so the picking doesn't stall. The last pick ends it.
  choose(S, a, { id, isHost, phase }) {
    const P = phase === 'lobby' ? S.picking : null;
    if (!P) return 'Nobody is picking teams right now.';
    const cap = P['cap' + P.turn];
    const capHere = has(S.players, cap) && S.players[cap].online;
    if (id !== cap && !(isHost && !capHere)) return `It’s ${capHere ? S.players[cap].name : TN[P.turn]}’s turn to pick.`;
    const target = String(a.id);
    if (!P.pool.includes(target) || !has(S.players, target)) return 'Pick someone who’s still waiting to be picked.';
    P.pool = P.pool.filter((x) => x !== target && has(S.players, x));
    S.players[target].team = P.turn;
    S.players[target].seq = ++S.seq;
    P.turn = OPP[P.turn];
    if (!P.pool.length) S.picking = null;
  },

  kick(S, a, { isHost, phase, now }) {
    if (!isHost) return 'Only the host can remove players.';
    const target = String(a.id);
    if (target === S.host || !has(S.players, target)) return 'Can’t remove that player.';
    const p = S.players[target];
    if (phase !== 'lobby' && p.team && p.online) return `${p.name} is on a team: you can remove them if they go offline.`;
    if (phase !== 'lobby' && p.team) S.gone[target] = p.name; // their clues, and the scoreboard, still name them
    // a captain removed while picking stops it (everyone not picked yet joins a team); anyone else leaves the pool
    const P = phase === 'lobby' ? S.picking : null;
    if (P && (target === P.capA || target === P.capB)) stopPicking(S);
    else if (P) {
      P.pool = P.pool.filter((x) => x !== target);
      if (!P.pool.length) S.picking = null;
    }
    delete S.players[target];
    delete S.asks[target];
    delete S.seers[target];
    delete S.votes[target];
    delete S.preds[target];
    if (phase === 'clue') {
      for (const t of TEAMS) {
        const X = S.teams[t];
        if (X.enc === target && !X.clues) newEncryptor(S, X, nextEncryptor(S, t, now), now);
      }
    }
  },

  rounds(S, a, { isHost, phase }) {
    if (!isHost || phase !== 'lobby') return 'Only the host can change that.';
    if (!ROUND_CHOICES.includes(a.n)) return 'Pick no limit, or 6, 8 or 10 rounds.';
    S.maxRounds = a.n;
  },

  // Any of { packs: [ids], custom: text or [words], timer: seconds, clockFrom: 'first' | 'start', pause: true | false }.
  settings(S, a, { isHost, phase }) {
    if (!isHost || phase !== 'lobby') return 'Only the host can change the settings.';
    const next = changeSettings(S.settings, a);
    if (typeof next === 'string') return next;
    S.settings = next;
  },

  start(S, a, { isHost, phase, words, now }) {
    if (!isHost) return 'Only the host can start the game.';
    if (phase !== 'lobby') return 'The game has already started.';
    if (S.picking) return 'The captains are still picking teams. Wait for them to finish, or stop the picking.';
    const pool = words || wordPool(S.settings);
    const no = startProblem(S, pool);
    if (no) return no;
    startGame(S, pool, now);
  },

  // After a game: straight into the next one, with the same teams or ({ shuffle: true }) shuffled.
  again(S, a, { isHost, phase, words, now }) {
    if (!isHost) return 'Only the host can start the next game.';
    if (phase !== 'over') return 'Finish this game first.';
    const pool = words || wordPool(S.settings);
    // the teams as they'll be, with the people watching who picked one (joinPicked)
    const teamOf = (id) => S.players[id].team ?? (has(S.asks, id) ? S.asks[id] : null);
    if (a.shuffle === true) {
      const online = Object.keys(S.players).filter((id) => teamOf(id) !== null && S.players[id].online);
      if (online.length < 4) return 'Shuffling needs at least four players online on teams.';
      if (pool.length < MIN_WORDS) return `There are fewer than ${MIN_WORDS} words to deal. Add a word pack.`;
    } else {
      const no = startProblem(S, pool, teamOf);
      if (no) return no;
    }
    joinPicked(S);
    if (a.shuffle === true) shuffleTeams(S);
    clearGame(S);
    startGame(S, pool, now);
  },

  clues(S, a, { id, T, phase, now }) {
    if (phase !== 'clue' || !T || T.enc !== id) return 'It’s not your turn to write clues.';
    if (T.clues) return 'Your clues are already sent.';
    const c = Array.isArray(a.clues) ? a.clues.map((x) => clean(x, 40)) : [];
    if (c.length !== 3 || c.some((x) => !x)) return 'Write all three clues.';
    for (const x of c) {
      const problem = clueProblem(x, T.words);
      if (problem?.blocked) return `“${x}” gives away your word “${problem.word}”. Pick another clue.`;
    }
    T.clues = c;
    if (TEAMS.every((t) => S.teams[t].clues)) {
      S.phase = 'guess';
      S.cluesInAt = now;
      stepClock(S, now);
    } else startClock(S, now);
  },

  // A teammate writes the clues instead of an encryptor who dropped out, is away, or hasn't looked at the game
  // for a while (takeoverWait). Not someone who's away themselves: they'd be the encryptor while still marked as not here.
  takeover(S, a, { id, p, T, phase, now }) {
    if (phase !== 'clue' || !T || T.clues) return 'You can’t take over right now.';
    if (T.enc === id) return;
    if (p.away) return 'Tap “I’m back” first.';
    const wait = takeoverWait(S, T, now);
    if (wait === null) return 'Your encryptor is still connected.';
    const secs = Math.ceil(wait / 1000), name = S.players[T.enc].name;
    if (wait > 0 && S.players[T.enc].online) return `If ${name} still isn’t looking at the game in ${secs} seconds, you can take over.`;
    if (wait > 0) return `${name} only just dropped out. If they’re not back in ${secs} seconds, you can take over.`;
    newEncryptor(S, T, id, now);
  },

  pass(S, a, { id, k, T, phase, now }) {
    if (phase !== 'clue' || !T || T.enc !== id || T.clues) return 'You can’t pass right now.';
    const next = nextEncryptor(S, k, now, id);
    if (!next || !present(S, next, now)) return 'No teammate is here to pass to.';
    newEncryptor(S, T, next, now);
  },

  // The encryptor's page says how many of the three clues they've written so far ({ n: 0-3 }), so the
  // people waiting can see how it's going. Only the count: the clues stay on the encryptor's page until sent.
  // One from the encryptor that arrives just after their clues went leaves the count alone, though it still
  // says they're back if they were away (BACK_ON): they were typing. One from anyone else (the job went to
  // someone else, say) is nothing to go on, so it doesn't.
  progress(S, a, { id, T, phase }) {
    if (!isInt(a.n, 0, 3)) return 'Unknown count.';
    if (!T || T.enc !== id) return NOTHING;
    if (phase !== 'clue' || T.clues) return;
    T.written = a.n;
  },

  // The host picks a team's encryptor for this round, before its clues are in: { id }.
  encryptor(S, a, { isHost, phase, now }) {
    if (!isHost) return 'Only the host can choose the encryptor.';
    const target = String(a.id);
    const team = has(S.players, target) ? S.players[target].team : null;
    if (!team) return 'Pick a player on a team.';
    if (phase !== 'clue' || S.teams[team].clues) return 'Choose an encryptor before their team’s clues are in.';
    if (!S.players[target].online) return `${S.players[target].name} is offline.`;
    if (S.players[target].away) return `${S.players[target].name} is away.`;
    newEncryptor(S, S.teams[team], target, now);
  },

  // Be right back: { away: true } marks you as away, shown by your name, and { away: false } says you're back.
  // Anyone in the room can: on a team, watching, or waiting for a captain to pick them. Picking a number,
  // locking in, naming the other team's words, chatting or writing clues says you're back too (BACK_ON), in
  // case you forget to.
  // While away you're skipped when encryptors are picked (nextEncryptor). An encryptor who goes away before
  // the clues are in hands the job to a teammate who's here, with a fresh code; if nobody is, it stays theirs,
  // and a teammate who comes back can take it over at once (takeoverWait), if they choose to. Away teammates
  // don't hold up an encryptor deciding alone (soloWait), nor the game moving on after a round's results
  // (bothReady). After a game, a team that's all away misses its go at naming the other team's words (tidy).
  // Tapping it while the game has you marked away (markHidden) makes it yours: you stay away until you say.
  away(S, a, { id, p, k, T, phase, now }) {
    if (typeof a.away !== 'boolean') return 'Unknown setting.';
    if (a.away) p.away = true;
    else delete p.away;
    delete p.awayAuto;
    if (a.away && phase === 'clue' && T && !T.clues && T.enc === id) {
      const next = nextEncryptor(S, k, now, id);
      if (next && present(S, next, now)) newEncryptor(S, T, next, now);
    }
    if (phase === 'reveal' && S.settings.pause && bothReady(S)) moveOn(S, now);
  },

  // Reminds an encryptor that everyone is waiting for their clues: { team }.
  nudge(S, a, { id, phase, now }) {
    if (phase !== 'clue' || !TEAMS.includes(a.team)) return 'Nobody is writing clues right now.';
    const T = S.teams[a.team];
    if (T.clues) return `${TN[a.team]}’s clues are already in.`;
    if (T.enc === id) return 'You’re the one writing these clues.';
    if (now - T.nudgeAt < NUDGE_EVERY) return `${S.players[T.enc]?.name || 'They'} got a nudge a moment ago.`;
    T.nudges++;
    T.nudgeBy = id;
    T.nudgeAt = now;
  },

  // The host's clock controls: { pause: true } stops it, { pause: false } starts it again, { add: true } adds ADD_TIME seconds.
  // A pause lasts into the next steps until the host starts the clock again (see stepClock).
  clock(S, a, { isHost, phase, now }) {
    if (!isHost) return 'Only the host can change the clock.';
    if ((phase !== 'clue' && phase !== 'guess') || (!S.deadline && S.paused == null && !S.held)) return 'The clock isn’t running.';
    if (a.pause === true && S.deadline) {
      S.paused = Math.max(0, S.deadline - now);
      S.deadline = null;
      S.held = true;
    } else if (a.pause === false && (S.held || S.paused != null)) {
      // a step whose clock hasn't started yet (it waits for one team to finish) just goes back to that
      if (S.paused != null) S.deadline = now + S.paused;
      S.paused = null;
      S.held = false;
    } else if (a.add === true) {
      if (S.deadline) S.deadline = Math.max(S.deadline, now) + ADD_TIME * 1000;
      else if (S.paused != null) S.paused += ADD_TIME * 1000;
    }
  },

  // Sets clue i's number to v ({ k: 'decode' | 'intercept', i: 0-2, v: 1-4 }), or clears it with v: 0.
  // Sending the number to set, not a toggle, means two teammates tapping the same one agree.
  pick(S, a, { id, k, T, phase, now }) {
    if (phase !== 'guess' || !T) return 'It’s not time to guess yet.';
    if (T.locked) return 'Your team has locked in. Unlock to change it.';
    const which = a.k;
    if (which !== 'decode' && which !== 'intercept') return 'Unknown guess.';
    if (which === 'intercept' && S.round < INTERCEPT_FROM) return 'No intercepts in round 1.';
    if (which === 'decode' && T.enc === id) {
      const no = soloProblem(S, k, id, now, 'You wrote these clues, so your team decodes them.');
      if (no) return no;
    }
    if (!isInt(a.i, 0, 2) || !isInt(a.v, 0, 4)) return 'Unknown guess.';
    // A number already used on another clue moves here.
    const d = T.draft[which].slice();
    const by = T.pickBy[BY[which]].slice();
    if (a.v) {
      const j = d.indexOf(a.v);
      if (j >= 0) [d[j], by[j]] = [0, null];
    }
    d[a.i] = a.v;
    by[a.i] = a.v ? id : null;
    T.draft[which] = d;
    T.pickBy[BY[which]] = by;
  },

  // The encryptor can't lock in while a teammate is around to do it; once they've all been gone a while, they can.
  lock(S, a, { id, k, T, phase, now }) {
    if (phase !== 'guess' || !T) return 'It’s not time to guess yet.';
    if (T.enc === id) {
      const no = soloProblem(S, k, id, now, 'You wrote the clues, so your teammates lock in.');
      if (no) return no;
    }
    if (T.locked) return;
    const full = (x) => x.every((v) => v > 0);
    const canIntercept = S.round >= INTERCEPT_FROM;
    if (!full(T.draft.decode)) return 'Pick a number for each of your own team’s clues.';
    if (canIntercept && !full(T.draft.intercept)) return `Pick a number for each of ${TN[OPP[k]]}’s clues.`;
    T.locked = { decode: T.draft.decode.slice(), intercept: canIntercept ? T.draft.intercept.slice() : null, by: id };
    if (TEAMS.every((t) => S.teams[t].locked)) reveal(S);
    else startClock(S, now);
  },

  unlock(S, a, { id, k, T, phase, now }) {
    if (phase !== 'guess' || !T || !T.locked) return 'Nothing to unlock.';
    if (T.enc === id) {
      const no = soloProblem(S, k, id, now, 'You wrote the clues, so your teammates decide this.');
      if (no) return no;
    }
    T.locked = null;
    // nobody is waiting any more, so the clock waits for a team to lock in again (unless it times the whole step)
    if (!TEAMS.some((t) => S.teams[t].locked) && S.settings.clockFrom !== 'start') {
      S.deadline = null;
      S.paused = null;
    }
  },

  // After a round's results. With the pause on, { ready: true } says your team is ready (false takes it back),
  // and the game moves on once both teams are; otherwise anyone moves everyone on. The host can
  // move everyone on at any time with { force: true }, for a team that has wandered off.
  next(S, a, { id, T, phase, isHost, now }) {
    if (phase !== 'reveal') return; // someone else already moved on
    if (a.force === true) {
      if (!isHost) return 'Only the host can move everyone on.';
      return moveOn(S, now);
    }
    if (!T) return 'The players move the game on.';
    if (!S.settings.pause) return moveOn(S, now);
    T.ready = a.ready === false ? null : id;
    if (bothReady(S)) moveOn(S, now);
  },

  tb(S, a, { id, T, phase }) {
    if (phase !== 'tiebreak' || !T) return 'It’s not tiebreak time.';
    if (T.tb) return 'Your team has already locked in.';
    const guess = Array.isArray(a.words) ? a.words.map((x) => clean(x, 30)) : [];
    if (guess.length !== 4 || guess.every((x) => !x)) return 'Name at least one of their words.';
    T.tb = { guess, by: id };
    T.tbLast = null;
    if (TEAMS.every((t) => S.teams[t].tb)) resolveTiebreak(S);
  },

  // Takes the team's tiebreak guesses back to change them. Once both teams are in, the tiebreak is decided.
  tbunlock(S, a, { T, phase }) {
    if (phase !== 'tiebreak' || !T || !T.tb) return 'Nothing to unlock.';
    T.tbLast = T.tb.guess;
    T.tb = null;
  },

  // The tiebreak has no clock, so a team that has all gone would hold it up for ever. Once one team has
  // locked in, and everyone on the other has been gone a while (as before taking over from an
  // encryptor), the host settles it: the team that's gone names none of the words.
  tbsettle(S, a, { isHost, phase, now }) {
    if (!isHost) return 'Only the host can do that.';
    if (phase !== 'tiebreak') return 'It’s not tiebreak time.';
    const waiting = TEAMS.filter((t) => !S.teams[t].tb);
    if (waiting.length !== 1) return 'Wait until one team has locked in its guesses.';
    const t = waiting[0];
    const wait = soloWait(S, t, null, now);
    if (wait === null) return `Someone on ${TN[t]} is still online, so they can lock in.`;
    if (wait > 0) return `${TN[t]} only just dropped out. If they’re not back in ${Math.ceil(wait / 1000)} seconds, you can settle it.`;
    S.teams[t].tb = { guess: ['', '', '', ''], by: null };
    resolveTiebreak(S, t);
  },

  // After a game, each team has one go at naming the other team's four words, for bragging rights: { words: [four] },
  // matched as in the tiebreak. { skip: true } passes. Either way the other team's words are then out for this
  // team (and, once each team has had its go, for everyone; see wordsOut). A team with nobody here misses its
  // go (skipGoneNaming), and the host can show a team's words without waiting (showwords). It never changes
  // who won, and nothing waits for it: the next game can start whenever the host likes. After a tiebreak
  // there's nothing more to name.
  name(S, a, { id, k, T, phase }) {
    if (phase !== 'over' || !T) return 'You can name the other team’s words once the game is over.';
    if (S.tbResult) return 'Both teams named the other’s words in the tiebreak.';
    if (T.named) return 'Your team has had its go.';
    if (a.skip === true) {
      T.named = { guess: ['', '', '', ''], by: id, m: [false, false, false, false], typo: [false, false, false, false], n: 0, skip: true };
      return;
    }
    const guess = Array.isArray(a.words) ? a.words.map((x) => clean(x, 30)) : [];
    if (guess.length !== 4 || guess.every((x) => !x)) return 'Name at least one of their words, or skip.';
    T.named = { guess, by: id, ...nameScore(guess, S.teams[OPP[k]].words) };
  },

  // After a game, the host shows a team's words ({ team }) without waiting any longer for the other team's go
  // at naming them, which that team then misses: for a team that has wandered off but is still online, say
  // (a team with nobody here misses it anyway, skipGoneNaming).
  showwords(S, a, { id, isHost, phase }) {
    if (!isHost) return 'Only the host can do that.';
    if (phase !== 'over') return 'Words are shown once the game is over.';
    if (S.tbResult) return 'Both teams’ words are out already.';
    if (!TEAMS.includes(a.team)) return 'Unknown team.';
    const T = S.teams[OPP[a.team]];
    if (!T.named) T.named = missedGo(id);
  },

  // A team's shared guess at one of the other team's words: { i: 0-3, text }.
  notes(S, a, { T, phase }) {
    if (!T) return 'Join a team to take notes.';
    if (phase === 'lobby') return 'Notes open when the game starts.';
    if (!isInt(a.i, 0, 3)) return 'Unknown note.';
    T.notes[a.i] = clean(a.text, NOTE_MAX);
  },

  // Someone watching guesses a team's code, for fun: { team, i: 0-2, v: 1-4 }, or v: 0 to clear.
  // Nobody else sees it until the round's results; a number already used moves here, as with picks.
  predict(S, a, { id, p, phase }) {
    if (phase !== 'guess') return 'You can guess the codes once both teams’ clues are in.';
    if (p.team !== null) return 'Only people watching guess the codes.';
    if (has(S.seers, id)) return 'You can see both codes, so there’s nothing to guess.';
    if (!TEAMS.includes(a.team) || !isInt(a.i, 0, 2) || !isInt(a.v, 0, 4)) return 'Unknown guess.';
    if (!has(S.preds, id)) S.preds[id] = { A: [0, 0, 0], B: [0, 0, 0] };
    const d = S.preds[id][a.team].slice();
    if (a.v) {
      const j = d.indexOf(a.v);
      if (j >= 0) d[j] = 0;
    }
    d[a.i] = a.v;
    S.preds[id][a.team] = d;
  },

  // After a game, anyone votes for the best clue: { clue: 'A:2:0' } (team, round, clue), or { clue: null } to take it back.
  // One vote each, which moves if they vote again. Not for a clue of their own.
  vote(S, a, { id, phase }) {
    if (phase !== 'over') return 'Voting opens when the game ends.';
    if (a.clue === null) {
      delete S.votes[id];
      return;
    }
    const c = findClue(S, a.clue);
    if (!c) return 'Pick one of this game’s clues.';
    if (c.enc === id) return 'That’s your own clue. Vote for someone else’s.';
    S.votes[id] = a.clue;
  },

  // Makes another player the host. The network code then moves the game to their browser.
  handoff(S, a, { id, isHost }) {
    if (!isHost) return 'Only the host can hand off the game.';
    const target = String(a.id);
    if (target === id || !has(S.players, target)) return 'Pick another player to host.';
    if (!S.players[target].online) return `${S.players[target].name} is offline.`;
    S.host = target;
  },

  chat(S, a, { id, T, now }) {
    const text = clean(a.text, 240);
    if (!text) return NOTHING; // nothing was said, so it doesn't say someone away is back
    const box = a.ch === 'team' && T ? T.chat : S.chat;
    box.push({ from: id, text, ts: now, n: ++S.seq }); // n: unread counts go by this, as a hand-off moves ts
    if (box.length > CHAT_MAX) box.splice(0, box.length - CHAT_MAX);
  },

  // Back to the waiting room, from the end of a game or in the middle of one (which then doesn't count on the scoreboard).
  reset(S, a, { isHost, phase }) {
    if (!isHost) return 'Only the host can do that.';
    if (phase === 'over') joinPicked(S);
    clearGame(S);
    S.phase = 'lobby';
  },

  clearStats(S, a, { isHost, phase }) {
    if (!isHost) return 'Only the host can clear the scoreboard.';
    if (phase !== 'lobby' && phase !== 'over') return 'Clear the scoreboard between games.';
    S.stats = newStats();
  },
};

/**
 * Actions that say a player who marked themselves away is back, so nobody stays skipped as encryptor because
 * they forgot to tap "I'm back": picking a number (on a team, or guessing a code while watching), locking in
 * the team's answers, locking in its guesses in the tiebreak, having the team's go at naming the other team's
 * words after a game, chatting, and writing clues (the count of clues written their page sends as they type,
 * or the clues). Each says what brought them back, for their view (myBack). Not one their page sent without
 * them doing anything ({ auto: true }): the clues typed so far when the clock runs out, or the count put right
 * after a reload. Nor one its handler says showed nobody doing anything (NOTHING).
 * Someone the game marked away because their page was out of sight is back as their page comes back in
 * sight, without an action: the why is then 'look' (tidyLooks).
 */
const BACK_ON = { pick: 'pick', predict: 'pick', lock: 'lock', tb: 'tb', name: 'name', chat: 'chat', progress: 'clue', clues: 'clue' };

/** Marks a player who was away as back, and notes why (see BACK_ON), so their page can tell them. */
function comeBack(p, why) {
  delete p.away;
  delete p.awayAuto;
  p.back = { n: (p.back?.n || 0) + 1, why };
}

/**
 * Applies one player's action to the game state, in place.
 * Returns null on success, or a message explaining why it was refused.
 * opts.words overrides the word pool (tests); opts.now overrides the clock.
 */
export function act(S, id, a, opts = {}) {
  const p = has(S.players, id) ? S.players[id] : null;
  if (!p || !a || typeof a !== 'object') return 'You’re not in this room.';
  const handler = Object.hasOwn(ACTIONS, a.type) ? ACTIONS[a.type] : null;
  if (!handler) return 'Unknown action.';
  const now = opts.now ?? Date.now();
  tidy(S, now);
  // Doing something says the page is in sight, whatever the host last heard (each page tells it only so
  // often, see Who's looking in net.js): the wait before the game treats them as away starts again. Not
  // what the page sends on its own, which it can while out of sight (see BACK_ON).
  if (a.auto !== true && has(S.hiddenAt, id)) S.hiddenAt[id] = now;
  const ctx = {
    id,
    p,
    k: p.team,
    T: p.team ? S.teams[p.team] : null,
    phase: S.phase,
    isHost: id === S.host,
    words: opts.words,
    now,
  };
  const out = handler(S, a, ctx);
  const quiet = out === NOTHING; // accepted, but nobody did anything
  const no = quiet ? null : (out ?? null);
  // coming back changes nothing else: it can't be what lets the game move on after a round's results (bothReady)
  if (!no && !quiet && p.away && has(BACK_ON, a.type) && a.auto !== true) comeBack(p, BACK_ON[a.type]);
  tidy(S, now); // the last one waiting to be picked went, say, or a game ended with a team that has all gone
  return no;
}

// ---------------------------------------------------------------- views

/**
 * What one player is allowed to see. This is all the host ever sends them.
 * First it tidies the state (tidy): the network code drops a player who leaves the waiting room, or marks
 * one offline, and then sends everyone new views, with no action in between.
 */
export function viewFor(S, id, now = Date.now()) {
  tidy(S, now);
  const p = has(S.players, id) ? S.players[id] : null;
  const my = p ? p.team : null;
  const ph = S.phase;
  const live = ph === 'clue' || ph === 'guess';
  const ended = ph === 'reveal' || ph === 'tiebreak' || ph === 'over';
  const sees = my === null && ph !== 'lobby' && has(S.seers, id); // let in on both teams' secrets by the host
  // there's a round after this one, as far as anyone can tell yet: during one that isn't the last the host set, or at results that go on to one
  const upcoming = (live && (!S.maxRounds || S.round < S.maxRounds)) || (ph === 'reveal' && S.after === 'next');

  const players = {};
  for (const pid of Object.keys(S.players)) {
    const q = S.players[pid];
    players[pid] = { name: q.name, team: q.team, online: q.online, mark: q.mark || '', away: !!q.away, ...lookOf(q) };
  }

  const teams = {};
  for (const k of TEAMS) {
    const T = S.teams[k];
    const mine = k === my;
    teams[k] = {
      members: members(S, k),
      enc: T.enc,
      // who writes the team's clues next round, as things stand (nextEncryptor), for everyone: it gives nothing away,
      // since who wrote each round is on show, and so is who's away, offline or not looking
      next: upcoming ? nextEncryptor(S, k, now) : null,
      // and who it'll be later, as pages out of sight pass the time it takes to be skipped, which sends no new view
      nextLater: upcoming ? nextLater(S, k, now) : [],
      // after the game, the other team's words once it has had its go at naming them (wordsOut)
      words: mine || sees || wordsOut(S, k) ? T.words : null,
      code: live && ((mine && T.enc === id) || sees) ? T.code : null, // only the encryptor sees the code
      clues: ph === 'clue' && !mine && !sees ? null : T.clues, // the other team's clues stay hidden until both are in
      sent: !!T.clues,
      draft: mine || sees ? T.draft : null,
      pickBy: mine || sees ? T.pickBy : null,
      locked: !!T.locked,
      myLock: mine || sees ? T.locked : null,
      intercepts: T.intercepts,
      fumbles: T.fumbles,
      // who set each number stays with each team until the game is over, for the replay
      history: ph === 'over' ? T.history : T.history.map(withoutPickers),
      chat: mine ? T.chat : [],
      tb: mine || ph === 'over' || sees ? T.tb : null,
      tbIn: !!T.tb,
      tbLast: mine ? T.tbLast : null,
      notes: mine || sees ? T.notes : null,
      // for the encryptor: ms until they may decode and lock in alone (0 = now), or null while a teammate is around
      soloIn: mine && ph === 'guess' && T.enc === id ? soloWait(S, k, id, now, true) : null,
      // for a teammate of an encryptor who dropped out: ms until they can take over (0 = now), or null while the encryptor is there
      takeoverIn: mine && ph === 'clue' && T.enc !== id && !T.clues ? takeoverWait(S, T, now) : null,
      // in the tiebreak: ms until everyone on the team has been gone long enough for the host to settle it without them (0 = now), or null while someone is online
      awayIn: ph === 'tiebreak' ? soloWait(S, k, null, now) : null,
      ready: ph === 'reveal' && !!T.ready,
      readyBy: ph === 'reveal' ? T.ready : null,
      nudges: ph === 'clue' ? T.nudges : 0,
      nudgeBy: ph === 'clue' ? T.nudgeBy : null,
      written: ph === 'clue' && !T.clues ? T.written : 0, // how many clues the encryptor has written: only the count
      named: ph === 'over' ? T.named : null, // the team's go at naming the other team's words, once it's had it
    };
  }

  return {
    room: S.room,
    host: S.host,
    me: id,
    myTeam: my,
    phase: ph,
    round: S.round,
    maxRounds: S.maxRounds,
    gameNo: S.gameNo,
    settings: {
      packs: S.settings.packs,
      timer: S.settings.timer,
      clockFrom: S.settings.clockFrom,
      pause: S.settings.pause,
      stakes: S.settings.stakes,
      customCount: S.settings.custom.length,
      custom: id === S.host ? S.settings.custom : null, // a short custom list would give the game away
      poolSize: wordPool(S.settings).length,
      unused: unusedCount(wordPool(S.settings), S.dealt), // words not yet dealt in this room (only a count)
    },
    deadlineIn: live && S.deadline ? Math.max(0, S.deadline - now) : null, // ms left on the clock (after a game it only marks a wait: skipGoneNaming)
    pausedLeft: live && S.paused != null ? S.paused : null, // ms left on a clock the host has paused
    held: live && S.held, // the host paused the clock, even if it hasn't started in this step yet
    players,
    // players the host removed from a team during this game, so the clues they wrote still name them
    gone: Object.keys(S.gone).filter((pid) => !has(S.players, pid)).map((pid) => ({ id: pid, name: S.gone[pid] })),
    spectators: members(S, null).filter((pid) => !(ph === 'lobby' && S.picking?.pool.includes(pid))), // not those waiting to be picked
    seers: Object.keys(S.seers).filter((pid) => has(S.players, pid)),
    teams,
    chat: S.chat,
    result: ph === 'reveal' ? S.result : null,
    after: ph === 'reveal' ? S.after : null,
    winner: ended ? S.winner : null,
    reason: ended ? S.reason : '',
    tbResult: ph === 'over' ? S.tbResult : null,
    stats: S.stats,
    // mid-game requests to join a team: the host sees them all, the asker their own
    asks: id === S.host ? Object.keys(S.asks).filter((pid) => has(S.players, pid) && S.players[pid].team === null).map((pid) => ({ id: pid, team: S.asks[pid] })) : null,
    myAsk: has(S.asks, id) ? S.asks[id] : null,
    // picking a number, locking in, chatting and so on brought this player back from being away, or their page coming back in
    // sight did, after the game marked them away for it: how many times, and why the last (BACK_ON, tidyLooks)
    myBack: p?.back ? { n: p.back.n, why: p.back.why } : null,
    // someone watching: their own guesses at both codes this round, which nobody else sees
    myPred: ph === 'guess' && my === null && !has(S.seers, id) && has(S.preds, id) ? S.preds[id] : null,
    // at a round's results: how the people watching did at guessing the codes
    predRound: ph === 'reveal' && S.predRound
      ? Object.keys(S.predRound).filter((pid) => has(S.players, pid)).map((pid) => ({ id: pid, okA: S.predRound[pid].A, okB: S.predRound[pid].B }))
      : null,
    predTally: ph === 'lobby' ? null : Object.keys(S.predTally).map((pid) => ({ id: pid, ...S.predTally[pid] })), // this game's, so far
    // after a game: votes for the best clue, counted (not who voted for what), and this player's own
    votes: ph === 'over' ? tallyVotes(S) : null,
    myVote: ph === 'over' && has(S.votes, id) ? S.votes[id] : null,
    // in the waiting room, while captains pick the teams: none once a captain has gone or nobody is left to pick (tidy)
    picking: ph === 'lobby' && S.picking && has(S.players, S.picking.capA) && has(S.players, S.picking.capB) && S.picking.pool.some((pid) => has(S.players, pid))
      ? { capA: S.picking.capA, capB: S.picking.capB, turn: S.picking.turn, pool: S.picking.pool.filter((pid) => has(S.players, pid)) }
      : null,
  };
}

/** A round of a team's history without who set each number, which is only shown once the game is over. */
function withoutPickers(h) {
  const copy = { ...h };
  delete copy.pickBy;
  return copy;
}

/** The best-clue votes as [{ clue, n }], most first. Only people still in the room count: someone watching who left is gone, and back as someone new who can vote again. */
function tallyVotes(S) {
  const n = {};
  for (const [voter, key] of Object.entries(S.votes)) if (has(S.players, voter) && findClue(S, key)) n[key] = (n[key] || 0) + 1;
  return Object.keys(n).sort((a, b) => n[b] - n[a] || (a < b ? -1 : 1)).map((clue) => ({ clue, n: n[clue] }));
}
