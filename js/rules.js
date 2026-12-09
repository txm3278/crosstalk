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
import { WORDS } from './words.js';

export const TEAMS = ['A', 'B'];
export const OPP = { A: 'B', B: 'A' };
export const TEAM_NAMES = { A: 'Coral', B: 'Cobalt' };
export const WIN_TOKENS = 2; // intercepts needed to win, and fumbles that lose
export const INTERCEPT_FROM = 2; // first round in which teams may intercept
export const MAX_PLAYERS = 16;
export const CHAT_MAX = 60; // messages kept per chat channel
export const ROUND_CHOICES = [6, 8, 10];
export const STATE_VERSION = 1; // bump if the saved state's shape changes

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

/** Collapse whitespace, trim and cap the length. Applied to every string a player sends. */
export const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

const sameCode = (a, b) => !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);
const signed = (n) => (n > 0 ? '+' + n : n < 0 ? '−' + -n : '0');
const isInt = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;

// ---------------------------------------------------------------- state

function newTeam() {
  return {
    words: [], // the team's four secret words
    enc: null, // player id of this round's encryptor
    code: null, // this round's secret code, e.g. [3, 1, 4]
    clues: null, // the encryptor's three clues, once sent
    used: [], // codes already dealt to this team, so they don't repeat
    draft: { decode: [0, 0, 0], intercept: [0, 0, 0] }, // live picks shared by the team (0 = none)
    locked: null, // { decode, intercept } once the team locks in
    intercepts: 0,
    fumbles: 0,
    history: [], // one entry per finished round: { r, code, clues, enc, decode, intercept, decOk, icpOk }
    chat: [], // team-only messages
    tb: null, // tiebreak guesses: { guess: [four words] }
  };
}

export function newGame(room, hostId) {
  return {
    v: STATE_VERSION,
    room,
    host: hostId,
    phase: 'lobby', // lobby → clue → guess → reveal → (clue again | tiebreak) → over
    round: 0,
    maxRounds: 8,
    seq: 0, // counter that orders players within a team
    players: {}, // id → { name, team, online, seq }
    teams: { A: newTeam(), B: newTeam() },
    chat: [], // the room-wide channel
    result: null, // the round's reveal, while phase is 'reveal'
    after: null, // where 'next' goes after a reveal: 'next' | 'tiebreak' | 'over'
    winner: null,
    reason: '',
    tbResult: null,
  };
}

/** Player ids on a team, in the order they joined it. */
export function members(S, team) {
  return Object.keys(S.players)
    .filter((id) => S.players[id].team === team)
    .sort((a, b) => S.players[a].seq - S.players[b].seq);
}

/** Adds a player to the smaller team (Coral when they're equal). */
export function addPlayer(S, id, name) {
  const a = members(S, 'A').length;
  const b = members(S, 'B').length;
  S.players[id] = { name: clean(name, 20) || 'Player', team: a <= b ? 'A' : 'B', online: true, seq: ++S.seq };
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
  startRound(S);
}

function startRound(S) {
  S.round++;
  S.phase = 'clue';
  S.result = null;
  S.after = null;
  S.winner = null;
  S.reason = '';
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

/** Both teams have locked in: score the round and record it. */
function reveal(S) {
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
    };
    T.history.push({ r: S.round, ...result[k] });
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
    return;
  }
  if (!aWins && S.round < S.maxRounds) {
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
  } else {
    S.after = 'tiebreak';
    S.reason = `${why}, and both teams are on ${signed(sa)} (intercepts minus fumbles).`;
  }
}

const normalizeWord = (s) => clean(s, 40).toLowerCase().replace(/[^a-z0-9]/g, '');

/** Forgiving word comparison for the tiebreak: ignores case, spaces, punctuation and plural -s/-es. */
export function wordsMatch(a, b) {
  a = normalizeWord(a);
  b = normalizeWord(b);
  return !!a && (a === b || a + 's' === b || b + 's' === a || a + 'es' === b || b + 'es' === a);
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
}

// ---------------------------------------------------------------- actions

// Each handler gets (S, action, ctx) and returns an error string to refuse,
// or nothing to accept. ctx = { id, p, k, T, phase, isHost, words }:
// the acting player's id and record, their team key and team state.
const ACTIONS = {
  team(S, a, { p, phase }) {
    if (phase !== 'lobby') return 'Teams are set once the game starts.';
    if (!TEAMS.includes(a.team)) return 'Unknown team.';
    p.team = a.team;
    p.seq = ++S.seq;
  },

  shuffle(S, a, { isHost, phase }) {
    if (!isHost || phase !== 'lobby') return 'Only the host can shuffle teams.';
    shuffled(Object.keys(S.players)).forEach((id, i) => {
      S.players[id].team = TEAMS[i % 2];
      S.players[id].seq = ++S.seq;
    });
  },

  kick(S, a, { isHost, phase }) {
    if (!isHost) return 'Only the host can remove players.';
    const target = String(a.id);
    if (target === S.host || !S.players[target]) return 'Can’t remove that player.';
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
    if (!ROUND_CHOICES.includes(a.n)) return 'Pick 6, 8 or 10 rounds.';
    S.maxRounds = a.n;
  },

  start(S, a, { isHost, phase, words }) {
    if (!isHost) return 'Only the host can start the game.';
    if (phase !== 'lobby') return 'The game has already started.';
    for (const t of TEAMS) {
      if (members(S, t).filter((id) => S.players[id].online).length < 2) return `${TN[t]} needs at least two players.`;
    }
    startGame(S, words);
  },

  clues(S, a, { id, T, phase }) {
    if (phase !== 'clue' || !T || T.enc !== id) return 'It’s not your turn to write clues.';
    if (T.clues) return 'Your clues are already sent.';
    const c = Array.isArray(a.clues) ? a.clues.map((x) => clean(x, 40)) : [];
    if (c.length !== 3 || c.some((x) => !x)) return 'Write all three clues.';
    T.clues = c;
    if (TEAMS.every((t) => S.teams[t].clues)) S.phase = 'guess';
  },

  takeover(S, a, { id, T, phase }) {
    if (phase !== 'clue' || !T || T.clues) return 'You can’t take over right now.';
    if (T.enc === id) return;
    if (S.players[T.enc]?.online) return 'Your encryptor is still connected.';
    T.enc = id;
  },

  pass(S, a, { id, k, T, phase }) {
    if (phase !== 'clue' || !T || T.enc !== id || T.clues) return 'You can’t pass right now.';
    const next = nextEncryptor(S, k, id);
    if (next === id) return 'No teammate is online to pass to.';
    T.enc = next;
  },

  pick(S, a, { id, T, phase }) {
    if (phase !== 'guess' || !T) return 'It’s not time to guess yet.';
    if (T.locked) return 'Your team has locked in. Unlock to change it.';
    const which = a.k;
    if (which !== 'decode' && which !== 'intercept') return 'Unknown guess.';
    if (which === 'intercept' && S.round < INTERCEPT_FROM) return 'No intercepts in round 1.';
    if (which === 'decode' && T.enc === id) return 'You wrote these clues, so your team decodes them.';
    if (!isInt(a.i, 0, 2) || !isInt(a.v, 1, 4)) return 'Unknown guess.';
    // Picking the same digit again clears it; picking one used on another clue moves it here.
    const d = T.draft[which].slice();
    if (d[a.i] === a.v) d[a.i] = 0;
    else {
      const j = d.indexOf(a.v);
      if (j >= 0) d[j] = 0;
      d[a.i] = a.v;
    }
    T.draft[which] = d;
  },

  lock(S, a, { k, T, phase }) {
    if (phase !== 'guess' || !T) return 'It’s not time to guess yet.';
    if (T.locked) return;
    const full = (x) => x.every((v) => v > 0);
    const canIntercept = S.round >= INTERCEPT_FROM;
    if (!full(T.draft.decode)) return 'Pick a number for each of your own team’s clues.';
    if (canIntercept && !full(T.draft.intercept)) return `Pick a number for each of ${TN[OPP[k]]}’s clues.`;
    T.locked = { decode: T.draft.decode.slice(), intercept: canIntercept ? T.draft.intercept.slice() : null };
    if (TEAMS.every((t) => S.teams[t].locked)) reveal(S);
  },

  unlock(S, a, { T, phase }) {
    if (phase !== 'guess' || !T || !T.locked) return 'Nothing to unlock.';
    T.locked = null;
  },

  next(S, a, { phase }) {
    if (phase !== 'reveal') return; // someone else already moved on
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

  chat(S, a, { id, T }) {
    const text = clean(a.text, 240);
    if (!text) return;
    const box = a.ch === 'team' && T ? T.chat : S.chat;
    box.push({ from: id, text, ts: Date.now() });
    if (box.length > CHAT_MAX) box.splice(0, box.length - CHAT_MAX);
  },

  reset(S, a, { isHost }) {
    if (!isHost) return 'Only the host can do that.';
    for (const t of TEAMS) S.teams[t] = { ...newTeam(), chat: S.teams[t].chat };
    Object.assign(S, { phase: 'lobby', round: 0, result: null, after: null, winner: null, reason: '', tbResult: null });
  },
};

/**
 * Applies one player's action to the game state, in place.
 * Returns null on success, or a message explaining why it was refused.
 */
export function act(S, id, a, words = WORDS) {
  const p = S.players[id];
  if (!p || !a || typeof a !== 'object') return 'You’re not in this room.';
  const handler = Object.hasOwn(ACTIONS, a.type) ? ACTIONS[a.type] : null;
  if (!handler) return 'Unknown action.';
  const ctx = { id, p, k: p.team, T: p.team ? S.teams[p.team] : null, phase: S.phase, isHost: id === S.host, words };
  return handler(S, a, ctx) ?? null;
}

// ---------------------------------------------------------------- views

/** What one player is allowed to see. This is all the host ever sends them. */
export function viewFor(S, id) {
  const p = S.players[id];
  const my = p ? p.team : null;
  const ph = S.phase;
  const live = ph === 'clue' || ph === 'guess';
  const ended = ph === 'reveal' || ph === 'tiebreak' || ph === 'over';

  const players = {};
  for (const pid in S.players) {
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
    players,
    teams,
    chat: S.chat,
    result: ph === 'reveal' ? S.result : null,
    after: ph === 'reveal' ? S.after : null,
    winner: ended ? S.winner : null,
    reason: ended ? S.reason : '',
    tbResult: ph === 'over' ? S.tbResult : null,
  };
}
