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

export const TEAMS = ['A', 'B'];
export const OPP = { A: 'B', B: 'A' };
export const TEAM_NAMES = { A: 'Coral', B: 'Cobalt' };
export const WIN_TOKENS = 2; // intercepts needed to win, and fumbles that lose
export const INTERCEPT_FROM = 2; // first round in which teams may intercept
export const MAX_PLAYERS = 16;
export const CHAT_MAX = 60; // messages kept per chat channel
export const ROUND_CHOICES = [0, 6, 8, 10]; // 0 = no limit: play until a team wins
export const TIMER_CHOICES = [0, 30, 60, 90]; // seconds; 0 = no timer
export const MIN_WORDS = 8; // a game deals 4 words to each team
export const MAX_CUSTOM_WORDS = 100;
export const TIMEOUT_CLUE = '—'; // stands in for a clue that wasn't written in time
export const NOTE_MAX = 60; // characters per team note
export const TAKEOVER_AFTER = 20000; // ms an encryptor must be gone before a teammate can take over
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

export const defaultSettings = () => ({ packs: DEFAULT_PACKS.slice(), custom: [], timer: 0 });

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
    locked: null, // { decode, intercept, late? } once the team locks in (late: the timer locked it)
    intercepts: 0,
    fumbles: 0,
    history: [], // one entry per finished round: { r, code, clues, enc, decode, intercept, decOk, icpOk, late }
    chat: [], // team-only messages
    tb: null, // tiebreak guesses: { guess: [four words] }
    notes: ['', '', '', ''], // the team's shared guesses at the other team's words 1 to 4
  };
}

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
    seq: 0, // counter that orders players within a team
    players: {}, // id → { name, team: 'A' | 'B' | null (watching), online, seq }
    teams: { A: newTeam(), B: newTeam() },
    chat: [], // the room-wide channel
    result: null, // the round's reveal, while phase is 'reveal'
    after: null, // where 'next' goes after a reveal: 'next' | 'tiebreak' | 'over'
    winner: null,
    reason: '',
    tbResult: null,
    stats: newStats(),
    recorded: false, // this game's result is on the scoreboard
  };
}

/** Fills in fields added since a saved game was written, so older saves still load. */
export function normalizeState(S) {
  S.settings = { ...defaultSettings(), ...(S.settings || {}) };
  S.stats = S.stats || newStats();
  if (S.deadline === undefined) S.deadline = null;
  if (S.recorded === undefined) S.recorded = S.phase === 'over';
  for (const k of TEAMS) if (!Array.isArray(S.teams[k].notes)) S.teams[k].notes = ['', '', '', ''];
  return S;
}

/** Moves the game's timestamps onto another browser's clock (after a host hand-off). */
export function shiftClock(S, ms) {
  if (S.deadline) S.deadline += ms;
  for (const list of [S.chat, S.teams.A.chat, S.teams.B.chat]) for (const m of list) m.ts += ms;
}

/** Whether an offline player can be dropped to make room: anyone in the lobby, or someone who was watching. */
export const removable = (S, id) => S.phase === 'lobby' || S.players[id].team === null;

/** Whether a player has been gone long enough for someone to take their place. */
const goneAWhile = (p, now) => !p || (!p.online && now - (p.offlineAt ?? 0) >= TAKEOVER_AFTER);

/** Whether anyone on the team other than `id` is connected. */
const othersOnline = (S, team, id) => members(S, team).some((m) => m !== id && S.players[m].online);

/** Player ids on a team (or watching, with team null), in the order they joined it. */
export function members(S, team) {
  return Object.keys(S.players)
    .filter((id) => S.players[id].team === team)
    .sort((a, b) => S.players[a].seq - S.players[b].seq);
}

/** In the lobby, adds a player to the smaller team (Coral when equal). Mid-game they start out watching. */
export function addPlayer(S, id, name) {
  let team = null;
  if (S.phase === 'lobby') team = members(S, 'A').length <= members(S, 'B').length ? 'A' : 'B';
  S.players[id] = { name: clean(name, 20) || 'Player', team, online: true, seq: ++S.seq };
}

/** The next online teammate after `prev`, wrapping around. Falls back to the next one even if offline. */
function nextEncryptor(S, team, prev) {
  const m = members(S, team);
  if (!m.length) return null;
  const i = m.indexOf(prev);
  for (let j = 1; j <= m.length; j++) {
    const id = m[(i + j + m.length) % m.length];
    if (S.players[id].online) return id;
  }
  return m[(i + 1 + m.length) % m.length];
}

// ---------------------------------------------------------------- flow

function startGame(S, words) {
  const w = shuffled(words).slice(0, 8);
  for (const k of TEAMS) S.teams[k] = { ...newTeam(), chat: S.teams[k].chat };
  S.teams.A.words = w.slice(0, 4);
  S.teams.B.words = w.slice(4, 8);
  S.round = 0;
  S.tbResult = null;
  S.recorded = false;
  startRound(S);
}

function startRound(S) {
  S.round++;
  S.phase = 'clue';
  S.result = null;
  S.after = null;
  S.winner = null;
  S.reason = '';
  S.deadline = null;
  for (const k of TEAMS) {
    const T = S.teams[k];
    T.enc = nextEncryptor(S, k, T.enc);
    let pool = CODES.filter((c) => !T.used.includes(c.join('')));
    if (!pool.length) pool = CODES;
    T.code = pool[rnd(pool.length)].slice();
    T.used.push(T.code.join(''));
    T.clues = null;
    T.draft = { decode: [0, 0, 0], intercept: [0, 0, 0] };
    T.locked = null;
    T.tb = null;
  }
}

/** One team has finished its step: with a timer on, the other team's clock starts. */
function startClock(S, now) {
  if (S.settings.timer > 0 && !S.deadline) S.deadline = now + S.settings.timer * 1000;
}

/**
 * Applies the timer if it has run out: unwritten clues become blanks, and
 * teams still guessing are locked in with their current picks.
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
    return true;
  }
  if (S.phase === 'guess') {
    const canIntercept = S.round >= INTERCEPT_FROM;
    for (const k of TEAMS) {
      const T = S.teams[k];
      if (!T.locked) {
        T.locked = { decode: T.draft.decode.slice(), intercept: canIntercept ? T.draft.intercept.slice() : null, late: true };
      }
    }
    reveal(S);
    return true;
  }
  return false;
}

/** Both teams have locked in: score the round, record it and update the scoreboard. */
function reveal(S) {
  S.deadline = null;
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
    T.history.push({ r: S.round, ...result[k] });
    const st = statsFor(S, T.enc);
    if (st) {
      st.clued++;
      if (result[k].decOk) st.decoded++;
      if (result[k].icpOk) st.intercepted++;
    }
  }
  for (const k of TEAMS) {
    if (!result[k].decOk) S.teams[k].fumbles++;
    if (result[k].icpOk) S.teams[OPP[k]].intercepts++;
  }
  S.result = result;
  S.phase = 'reveal';
  decideWhatsNext(S);
}

function decideWhatsNext(S) {
  const A = S.teams.A;
  const B = S.teams.B;
  const aWins = A.intercepts >= WIN_TOKENS || B.fumbles >= WIN_TOKENS;
  const bWins = B.intercepts >= WIN_TOKENS || A.fumbles >= WIN_TOKENS;

  if (aWins !== bWins) {
    const w = aWins ? 'A' : 'B';
    S.after = 'over';
    S.winner = w;
    S.reason = S.teams[w].intercepts >= WIN_TOKENS
      ? `${TN[w]} intercepted two codes.`
      : `${TN[OPP[w]]} fumbled two of its own codes.`;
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

/** Lower case without accents, so "Café" and "cafe" (or "Москва" and "москва") compare equal. Works for any alphabet. */
const fold = (s) => clean(s, 80).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const normalizeWord = (s) => fold(s).replace(/[^\p{L}\p{N}]/gu, '');

/** Whether `b` is `a` or its plural: -s, -es, or y → -ies (cherry, cherries). */
const pluralOf = (a, b) => a === b || b === a + 's' || b === a + 'es' || (a.length > 2 && a.endsWith('y') && b === a.slice(0, -1) + 'ies');

/** Forgiving word comparison for the tiebreak: ignores case, accents, spaces, punctuation and plurals. */
export function wordsMatch(a, b) {
  a = normalizeWord(a);
  b = normalizeWord(b);
  return !!a && !!b && (pluralOf(a, b) || pluralOf(b, a));
}

// Endings that make another form of the same word: foggy, runner, baked, cherries.
const SUFFIXES = ['s', 'es', 'ies', 'y', 'ly', 'er', 'ers', 'est', 'ed', 'ing', 'ings', 'ish', 'ness', 'ful', 'less'];

/** Whether clue token `c` is word `w` or a form of it (fog → foggy, bake → baking, cherry → cherries). */
function formOf(c, w) {
  if (c === w) return true;
  const stems = [w];
  if (w.length >= 3) stems.push(w + w.at(-1)); // a doubled last letter: fog → fogg-y, run → runn-ing
  if (w.length >= 3 && w.endsWith('e')) stems.push(w.slice(0, -1)); // bake → bak-ing
  if (w.length >= 3 && w.endsWith('y')) stems.push(w.slice(0, -1) + 'i'); // cherry → cherri-es
  return stems.some((st) => c.length > st.length && c.startsWith(st) && SUFFIXES.includes(c.slice(st.length)));
}

// Small words that don't give anything away, even when a secret phrase contains them.
const STOP_WORDS = new Set(['a', 'an', 'the', 'of', 'in', 'on', 'at', 'to', 'by', 'and', 'or', 'for', 'with', 'my', 'our', 'your', 'its', 'is']);
const tokens = (s) => fold(s).split(/[^\p{L}\p{N}]+/u).filter((t) => t && !STOP_WORDS.has(t));

/**
 * Whether clue token `c` gives away secret word `w`: it's the word or a form
 * of it ("bananas", "foggy"), contains it ("firetruck" for fire, "beehive"
 * for bee), or is the start or end of it ("ham" or "burger" for hamburger,
 * "cycle" for bicycle).
 */
function givesAway(c, w) {
  if (formOf(c, w) || formOf(w, c)) return true;
  if (w.length >= 4 && c.includes(w)) return true;
  // a short word at either end of a longer one: "beehive", "foxhole", but not "start" for art
  if (w.length === 3 && c.length - w.length >= 3 && (c.startsWith(w) || c.endsWith(w))) return true;
  const rest = w.length - c.length;
  return (w.startsWith(c) || w.endsWith(c)) && ((c.length >= 3 && rest >= 3) || (c.length >= 4 && rest >= 2));
}

/**
 * The team's own secret word that a clue gives away, or null. A clue can't be
 * one of the words or a form of it, contain one, or be the start or end of
 * one (see givesAway). Spelling a word out ("b e e") counts too.
 */
export function clueProblem(clue, words) {
  const ct = tokens(clue);
  const joined = ct.join('');
  if (!joined) return null;
  for (const word of words || []) {
    const wt = tokens(word);
    const whole = wt.join('');
    if (!whole) continue;
    if ((whole.length >= 4 && joined.includes(whole)) || formOf(joined, whole)) return word;
    for (const w of wt) for (const c of ct) if (givesAway(c, w)) return word;
  }
  return null;
}

function resolveTiebreak(S) {
  const r = {};
  for (const k of TEAMS) {
    const guess = S.teams[k].tb.guess;
    const m = S.teams[OPP[k]].words.map((w, i) => wordsMatch(guess[i], w));
    r[k] = { m, n: m.filter(Boolean).length };
  }
  S.tbResult = r;
  S.phase = 'over';
  if (r.A.n !== r.B.n) {
    S.winner = r.A.n > r.B.n ? 'A' : 'B';
    S.reason = `Tiebreak: ${TN.A} named ${r.A.n} of ${TN.B}’s words and ${TN.B} named ${r.B.n} of ${TN.A}’s.`;
  } else {
    S.winner = null;
    S.reason = `Tiebreak: both teams named ${r.A.n} of the other’s words.`;
  }
  recordGame(S);
}

// ---------------------------------------------------------------- scoreboard

/** A player's scoreboard entry, created on first use. Keeps the last known name for players who left. */
function statsFor(S, id) {
  if (!id) return null;
  const all = S.stats.players;
  if (!all[id]) all[id] = { name: '', played: 0, won: 0, clued: 0, decoded: 0, intercepted: 0 };
  if (S.players[id]) all[id].name = S.players[id].name;
  return all[id];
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
}

// ---------------------------------------------------------------- actions

// Each handler gets (S, action, ctx) and returns an error string to refuse,
// or nothing to accept. ctx = { id, p, k, T, phase, isHost, words, now }:
// the acting player's id and record, their team key (null when watching) and
// team state, the phase, whether they host, a word list override and the time.
const ACTIONS = {
  // Pick a team, or { team: null } to watch. Mid-game, only someone watching may join a team.
  team(S, a, { p, phase }) {
    const target = a.team ?? null;
    if (target !== null && !TEAMS.includes(target)) return 'Unknown team.';
    if (phase !== 'lobby') {
      if (p.team !== null) return 'Teams are set once the game starts.';
      if (target === null) return;
    }
    p.team = target;
    p.seq = ++S.seq;
  },

  shuffle(S, a, { isHost, phase }) {
    if (!isHost || phase !== 'lobby') return 'Only the host can shuffle teams.';
    const playing = Object.keys(S.players).filter((id) => S.players[id].team !== null);
    shuffled(playing).forEach((id, i) => {
      S.players[id].team = TEAMS[i % 2];
      S.players[id].seq = ++S.seq;
    });
  },

  kick(S, a, { isHost, phase }) {
    if (!isHost) return 'Only the host can remove players.';
    const target = String(a.id);
    if (target === S.host || !has(S.players, target)) return 'Can’t remove that player.';
    delete S.players[target];
    if (phase === 'clue') {
      for (const t of TEAMS) {
        const X = S.teams[t];
        if (X.enc === target && !X.clues) X.enc = nextEncryptor(S, t, null);
      }
    }
  },

  rounds(S, a, { isHost, phase }) {
    if (!isHost || phase !== 'lobby') return 'Only the host can change that.';
    if (!ROUND_CHOICES.includes(a.n)) return 'Pick no limit, or 6, 8 or 10 rounds.';
    S.maxRounds = a.n;
  },

  // Any of { packs: [ids], custom: text or [words], timer: seconds }.
  settings(S, a, { isHost, phase }) {
    if (!isHost || phase !== 'lobby') return 'Only the host can change the settings.';
    const next = { ...S.settings };
    if (a.packs !== undefined) {
      if (!Array.isArray(a.packs) || a.packs.some((id) => !Object.hasOwn(PACKS, id))) return 'Unknown word pack.';
      next.packs = [...new Set(a.packs)];
    }
    if (a.custom !== undefined) next.custom = parseCustomWords(a.custom);
    if (a.timer !== undefined) {
      if (!TIMER_CHOICES.includes(a.timer)) return 'Pick no timer, or 30, 60 or 90 seconds.';
      next.timer = a.timer;
    }
    if (wordPool(next).length < MIN_WORDS) return `That leaves fewer than ${MIN_WORDS} words. Pick a pack or add more of your own.`;
    S.settings = next;
  },

  start(S, a, { isHost, phase, words }) {
    if (!isHost) return 'Only the host can start the game.';
    if (phase !== 'lobby') return 'The game has already started.';
    for (const t of TEAMS) {
      if (members(S, t).filter((id) => S.players[id].online).length < 2) return `${TN[t]} needs at least two players.`;
    }
    const pool = words || wordPool(S.settings);
    if (pool.length < MIN_WORDS) return `There are fewer than ${MIN_WORDS} words to deal. Add a word pack.`;
    startGame(S, pool);
  },

  clues(S, a, { id, T, phase, now }) {
    if (phase !== 'clue' || !T || T.enc !== id) return 'It’s not your turn to write clues.';
    if (T.clues) return 'Your clues are already sent.';
    const c = Array.isArray(a.clues) ? a.clues.map((x) => clean(x, 40)) : [];
    if (c.length !== 3 || c.some((x) => !x)) return 'Write all three clues.';
    for (const x of c) {
      const word = clueProblem(x, T.words);
      if (word) return `“${x}” gives away your word “${word}”. Pick another clue.`;
    }
    T.clues = c;
    if (TEAMS.every((t) => S.teams[t].clues)) {
      S.phase = 'guess';
      S.deadline = null;
    } else startClock(S, now);
  },

  takeover(S, a, { id, T, phase, now }) {
    if (phase !== 'clue' || !T || T.clues) return 'You can’t take over right now.';
    if (T.enc === id) return;
    const enc = has(S.players, T.enc) ? S.players[T.enc] : null;
    if (enc?.online) return 'Your encryptor is still connected.';
    if (!goneAWhile(enc, now)) {
      return `${enc.name} only just dropped out. If they’re not back in ${Math.ceil((TAKEOVER_AFTER - (now - (enc.offlineAt ?? 0))) / 1000)} seconds, you can take over.`;
    }
    T.enc = id;
  },

  pass(S, a, { id, k, T, phase }) {
    if (phase !== 'clue' || !T || T.enc !== id || T.clues) return 'You can’t pass right now.';
    const next = nextEncryptor(S, k, id);
    if (next === id) return 'No teammate is online to pass to.';
    T.enc = next;
  },

  // Sets clue i's number to v ({ k: 'decode' | 'intercept', i: 0-2, v: 1-4 }), or clears it with v: 0.
  // Sending the number to set, not a toggle, means two teammates tapping the same one agree.
  pick(S, a, { id, k, T, phase }) {
    if (phase !== 'guess' || !T) return 'It’s not time to guess yet.';
    if (T.locked) return 'Your team has locked in. Unlock to change it.';
    const which = a.k;
    if (which !== 'decode' && which !== 'intercept') return 'Unknown guess.';
    if (which === 'intercept' && S.round < INTERCEPT_FROM) return 'No intercepts in round 1.';
    if (which === 'decode' && T.enc === id && othersOnline(S, k, id)) return 'You wrote these clues, so your team decodes them.';
    if (!isInt(a.i, 0, 2) || !isInt(a.v, 0, 4)) return 'Unknown guess.';
    // A number already used on another clue moves here.
    const d = T.draft[which].slice();
    if (a.v) {
      const j = d.indexOf(a.v);
      if (j >= 0) d[j] = 0;
    }
    d[a.i] = a.v;
    T.draft[which] = d;
  },

  // The encryptor can't lock in while a teammate is connected to do it; if they're the only one left, they can.
  lock(S, a, { id, k, T, phase, now }) {
    if (phase !== 'guess' || !T) return 'It’s not time to guess yet.';
    if (T.enc === id && othersOnline(S, k, id)) return 'You wrote the clues, so your teammates lock in.';
    if (T.locked) return;
    const full = (x) => x.every((v) => v > 0);
    const canIntercept = S.round >= INTERCEPT_FROM;
    if (!full(T.draft.decode)) return 'Pick a number for each of your own team’s clues.';
    if (canIntercept && !full(T.draft.intercept)) return `Pick a number for each of ${TN[OPP[k]]}’s clues.`;
    T.locked = { decode: T.draft.decode.slice(), intercept: canIntercept ? T.draft.intercept.slice() : null };
    if (TEAMS.every((t) => S.teams[t].locked)) reveal(S);
    else startClock(S, now);
  },

  unlock(S, a, { id, k, T, phase }) {
    if (phase !== 'guess' || !T || !T.locked) return 'Nothing to unlock.';
    if (T.enc === id && othersOnline(S, k, id)) return 'You wrote the clues, so your teammates decide this.';
    T.locked = null;
    if (!TEAMS.some((t) => S.teams[t].locked)) S.deadline = null; // nobody is waiting any more
  },

  next(S, a, { T, phase }) {
    if (phase !== 'reveal') return; // someone else already moved on
    if (!T) return 'The players move the game on.';
    if (S.after === 'next') startRound(S);
    else if (S.after === 'tiebreak') {
      S.phase = 'tiebreak';
      for (const t of TEAMS) S.teams[t].tb = null;
    } else S.phase = 'over';
  },

  tb(S, a, { T, phase }) {
    if (phase !== 'tiebreak' || !T) return 'It’s not tiebreak time.';
    if (T.tb) return 'Your team has already locked in.';
    const guess = Array.isArray(a.words) ? a.words.map((x) => clean(x, 30)) : [];
    if (guess.length !== 4 || guess.every((x) => !x)) return 'Name at least one of their words.';
    T.tb = { guess };
    if (TEAMS.every((t) => S.teams[t].tb)) resolveTiebreak(S);
  },

  // A team's shared guess at one of the other team's words: { i: 0-3, text }.
  notes(S, a, { T, phase }) {
    if (!T) return 'Join a team to take notes.';
    if (phase === 'lobby') return 'Notes open when the game starts.';
    if (!isInt(a.i, 0, 3)) return 'Unknown note.';
    T.notes[a.i] = clean(a.text, NOTE_MAX);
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
    if (!text) return;
    const box = a.ch === 'team' && T ? T.chat : S.chat;
    box.push({ from: id, text, ts: now });
    if (box.length > CHAT_MAX) box.splice(0, box.length - CHAT_MAX);
  },

  reset(S, a, { isHost }) {
    if (!isHost) return 'Only the host can do that.';
    for (const t of TEAMS) S.teams[t] = { ...newTeam(), chat: S.teams[t].chat };
    Object.assign(S, { phase: 'lobby', round: 0, deadline: null, result: null, after: null, winner: null, reason: '', tbResult: null });
  },

  clearStats(S, a, { isHost, phase }) {
    if (!isHost) return 'Only the host can clear the scoreboard.';
    if (phase !== 'lobby' && phase !== 'over') return 'Clear the scoreboard between games.';
    S.stats = newStats();
  },
};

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
  const ctx = {
    id,
    p,
    k: p.team,
    T: p.team ? S.teams[p.team] : null,
    phase: S.phase,
    isHost: id === S.host,
    words: opts.words,
    now: opts.now ?? Date.now(),
  };
  return handler(S, a, ctx) ?? null;
}

// ---------------------------------------------------------------- views

/** What one player is allowed to see. This is all the host ever sends them. */
export function viewFor(S, id, now = Date.now()) {
  const p = has(S.players, id) ? S.players[id] : null;
  const my = p ? p.team : null;
  const ph = S.phase;
  const live = ph === 'clue' || ph === 'guess';
  const ended = ph === 'reveal' || ph === 'tiebreak' || ph === 'over';

  const players = {};
  for (const pid of Object.keys(S.players)) {
    const q = S.players[pid];
    players[pid] = { name: q.name, team: q.team, online: q.online };
  }

  const teams = {};
  for (const k of TEAMS) {
    const T = S.teams[k];
    const mine = k === my;
    teams[k] = {
      members: members(S, k),
      enc: T.enc,
      words: mine || ph === 'over' ? T.words : null,
      code: mine && live && T.enc === id ? T.code : null, // only the encryptor sees the code
      clues: ph === 'clue' && !mine ? null : T.clues, // the other team's clues stay hidden until both are in
      sent: !!T.clues,
      draft: mine ? T.draft : null,
      locked: !!T.locked,
      myLock: mine ? T.locked : null,
      intercepts: T.intercepts,
      fumbles: T.fumbles,
      history: T.history,
      chat: mine ? T.chat : [],
      tb: mine || ph === 'over' ? T.tb : null,
      tbIn: !!T.tb,
      notes: mine ? T.notes : null,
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
    settings: {
      packs: S.settings.packs,
      timer: S.settings.timer,
      customCount: S.settings.custom.length,
      custom: id === S.host ? S.settings.custom : null, // a short custom list would give the game away
      poolSize: wordPool(S.settings).length,
    },
    deadlineIn: S.deadline ? Math.max(0, S.deadline - now) : null, // ms left on the clock
    players,
    spectators: members(S, null),
    teams,
    chat: S.chat,
    result: ph === 'reveal' ? S.result : null,
    after: ph === 'reveal' ? S.after : null,
    winner: ended ? S.winner : null,
    reason: ended ? S.reason : '',
    tbResult: ph === 'over' ? S.tbResult : null,
    stats: S.stats,
  };
}
