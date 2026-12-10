// Whereabouts game rules. Pure functions with no DOM or network access, so they
// run the same way in the host's browser and in the Node tests.
//
// Each round the host's browser picks a place and secretly makes one player the
// outsider. Everyone else sees the place and a role there; the outsider sees only
// the list of places that could be in play. Players take turns asking each other
// about the place, and either side can end the round early: the group by
// accusing someone (every vote must be yes), the outsider by naming the place.
// When the clock runs out, everyone votes for who they think it is.
//
// With the host's setting and 8 players or more, a round has two outsiders, who
// don't know about each other. They're one side: they win or lose together, so
// catching either one wins the round for the group, and a wrong guess at the place
// by either loses it for both.
//
// viewFor() keeps the round's secrets: it never tells an outsider the place,
// never tells anyone (the other outsider included) who an outsider is before the
// round's result (or the moment a vote catches them), and never shows a vote
// before it's counted. A player's own notes on the round (notes.js) stay in their
// tab until the round is over, when they can choose to show them (the share action).
//
// To add a new action: add a handler to ACTIONS below (return an error string to
// refuse it), send it from the page with net.send({ type: 'yourAction', ... }),
// and cover it in test/rules.test.js.
import { PACKS, DEFAULT_PACKS } from './places.js';
import { claimStatsRow } from '../../common/scoreboard.js';
import { lookOf } from '../../common/looking.js';

export const MAX_PLAYERS = 16; // in the room, people watching included
export const MIN_SEATS = 3; // players a round needs
export const MAX_SEATS = 10; // players in a round: anyone else watches
export const MINUTE_CHOICES = [3, 5, 8, 10]; // the round's clock
export const ROUND_CHOICES = [3, 5, 8, 10]; // rounds in a game
export const OUTSIDER_CHOICES = [1, 2]; // outsiders in a round: two only with PAIR_FROM players or more
export const PAIR_FROM = 8; // players a round needs for two outsiders: with fewer, the group would be too small to find them out
export const VOTE_SECS = 45; // to vote on an accusation
export const FINAL_SECS = 60; // to vote when the round's time is up
export const LAST_SECS = 45; // for a caught outsider's last guess at the place
// A round's points: the outsider scores more for a win than each member of the group does, and
// whoever made an accusation that caught the outsider scores a bonus on top. With two outsiders, each
// scores for their side's win, and only someone in the group scores the bonus.
export const POINTS = { outsider: 3, group: 1, accuser: 1 };
export const TAKEOVER_AFTER = 20000; // ms someone must be gone before others can do without them
export const NUDGE_AFTER = 30000; // ms the asker has before anyone can nudge them
export const NUDGE_EVERY = 20000; // ms between nudges
export const PASS_AFTER = 90000; // ms the asker can hold the turn before the host can pass it on
export const NEXT_AFTER = 10000; // ms a round's result is up before anyone who played it, not just the host, can move on
export const MIN_LIST = 12; // the fewest places on the list: with fewer left that haven't come up tonight, all are back
export const CHAT_MAX = 80; // messages kept
export const LOG_MAX = 150; // questions kept for a round: more than a round has time for, so its result can show them all
export const STATE_VERSION = 1; // bump if the saved state's shape changes incompatibly
// The phases of a round, while it's on: questions, an accusation's vote, the vote when time's up,
// and a caught outsider's last guess.
export const LIVE = ['play', 'accuse', 'final', 'last'];
export const PHASES = ['lobby', ...LIVE, 'reveal', 'over'];
// How a round ended. The outsider wins after framed, named, escaped and stolen; the group after
// caught, wrong and cornered; nobody scores a round the host called off (void).
export const ENDS = ['caught', 'framed', 'named', 'wrong', 'escaped', 'stolen', 'cornered', 'void'];
const OUTSIDER_WINS = ['framed', 'named', 'escaped', 'stolen'];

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
const secs = (ms) => Math.ceil(ms / 1000);

// ---------------------------------------------------------------- settings

// withRoles: everyone but the outsider gets a role at the place as well as the place itself.
// outsiders: 2 deals two outsiders to a round of PAIR_FROM players or more (and one to a smaller round).
export const defaultSettings = () => ({ packs: DEFAULT_PACKS.slice(), minutes: 8, rounds: 5, withRoles: true, outsiders: 1 });

/** Every place a game with these settings can pick from: [{ name, roles, pack }]. */
export function placePool(settings) {
  return settings.packs.flatMap((id) => (has(PACKS, id) ? PACKS[id].places.map((p) => ({ ...p, pack: id })) : []));
}

/**
 * The settings `a` asks for ({ packs, minutes, rounds, withRoles, outsiders }, any of them) on top of
 * `current`: the new settings, or why they can't be used.
 */
export function changeSettings(current, a) {
  const next = { ...current };
  if (a.packs !== undefined) {
    // a pack's id must be a string: has() would take ['town'] for 'town'
    if (!Array.isArray(a.packs) || a.packs.some((id) => typeof id !== 'string' || !has(PACKS, id))) return 'Unknown place pack.';
    if (!a.packs.length) return 'Pick at least one pack of places.';
    next.packs = [...new Set(a.packs)];
  }
  if (a.minutes !== undefined) {
    if (!MINUTE_CHOICES.includes(a.minutes)) return `Pick ${MINUTE_CHOICES.join(', ').replace(/, (\d+)$/, ' or $1')} minutes.`;
    next.minutes = a.minutes;
  }
  if (a.rounds !== undefined) {
    if (!ROUND_CHOICES.includes(a.rounds)) return `Pick ${ROUND_CHOICES.join(', ').replace(/, (\d+)$/, ' or $1')} rounds.`;
    next.rounds = a.rounds;
  }
  if (a.withRoles !== undefined) {
    if (typeof a.withRoles !== 'boolean') return 'Unknown setting.';
    next.withRoles = a.withRoles;
  }
  if (a.outsiders !== undefined) {
    if (!OUTSIDER_CHOICES.includes(a.outsiders)) return 'Pick one outsider or two.';
    next.outsiders = a.outsiders;
  }
  return next;
}

/**
 * Sets up a new room with the settings its host used last time, as saved in their browser:
 * { packs, minutes, rounds, withRoles, outsiders }. Anything that no longer works (a pack since
 * removed, say) stays at the default.
 */
export function useSavedSettings(S, saved) {
  if (!saved || typeof saved !== 'object') return S;
  for (const f of ['packs', 'minutes', 'rounds', 'withRoles', 'outsiders']) {
    if (saved[f] === undefined) continue;
    const next = changeSettings(S.settings, { [f]: f === 'packs' && Array.isArray(saved.packs) ? saved.packs.filter((id) => typeof id === 'string' && has(PACKS, id)) : saved[f] });
    if (typeof next !== 'string') S.settings = next;
  }
  return S;
}

// ---------------------------------------------------------------- state

// Tonight's scoreboard: kept across games in the same room until the host clears it.
const newStats = () => ({ games: 0, players: {} });
const noNudge = () => ({ n: 0, by: null, at: null });

export function newGame(room, hostId) {
  return {
    v: STATE_VERSION,
    room,
    host: hostId,
    phase: 'lobby', // lobby → play ⇄ accuse → (final → last) → reveal → play … → over
    seq: 0, // orders players, and numbers chat messages and questions
    players: {}, // id → { name, plays (wants to play, rather than watch), online, seq }
    settings: defaultSettings(),
    gameNo: 0, // games started in this room, so each has a number
    round: 0, // this game's round, from 1; a round the host called off doesn't count
    dealt: 0, // rounds dealt in this room, called-off ones too, so each has a number of its own
    R: null, // the round in hand (see startRound), until the game ends
    // this game's finished rounds: { r, place, outsider, name, others, caught, end, by, target, guess, winner, left }
    // (outsider and name: the outsider the round's story is about; see endRound)
    history: [],
    score: {}, // this game's points: id → { name, pts, asOut, outWon, catches }
    used: [], // places dealt in this room tonight, so later rounds deal others (kept from game to game)
    deadline: null, // whichever clock runs out next, for the network code (see expire)
    ends: null, // when the round's clock runs out (host clock, ms), while it's running
    left: null, // ms left on the round's clock while it's stopped (paused, or during a vote)
    paused: false, // the host stopped the round's clock: it stays stopped until they start it again
    voteEnds: null, // when the vote on (or a caught outsider's last guess) closes
    revealAt: null, // when the round's result came up
    winners: [], // after a game: who has the most points
    chat: [],
    stats: newStats(),
    recorded: false, // this game is on the scoreboard
  };
}

/** Fills in fields added since a saved game was written, so older saves still load. */
export function normalizeState(S) {
  S.settings = { ...defaultSettings(), ...(S.settings || {}) };
  S.stats = S.stats || newStats();
  if (!S.stats.players) S.stats.players = {};
  if (!Array.isArray(S.history)) S.history = [];
  if (!S.score || typeof S.score !== 'object') S.score = {};
  if (!Array.isArray(S.used)) S.used = [];
  if (!Array.isArray(S.winners)) S.winners = [];
  if (!Array.isArray(S.chat)) S.chat = [];
  for (const k of ['deadline', 'ends', 'left', 'voteEnds', 'revealAt', 'R']) if (S[k] === undefined) S[k] = null;
  if (typeof S.paused !== 'boolean') S.paused = false;
  if (typeof S.recorded !== 'boolean') S.recorded = S.phase === 'over';
  if (typeof S.seq !== 'number') S.seq = 0;
  if (typeof S.dealt !== 'number') S.dealt = 0;
  for (const p of Object.values(S.players || {})) if (typeof p.plays !== 'boolean') p.plays = true;
  for (const m of S.chat) if (!m.n) m.n = ++S.seq;
  // rounds from before there could be two outsiders had one, under `outsider`
  for (const h of S.history) {
    if (!Array.isArray(h.others)) h.others = [];
    if (!Array.isArray(h.caught)) h.caught = [];
  }
  const R = S.R;
  if (R) {
    if (!R.sameAs || typeof R.sameAs !== 'object') R.sameAs = {};
    R.shared = savedShares(S, R);
    // accusations saved before they kept who held them up: everyone who voted no or didn't vote, as
    // whether those who didn't were away then can't be told now
    for (const x of Array.isArray(R.accusations) ? R.accusations : []) {
      if (!Array.isArray(x.held)) x.held = x.passed ? [] : (R.ids || []).filter((id) => (x.no || []).includes(id) || (x.none || []).includes(id));
    }
    if (!Array.isArray(R.outs)) R.outs = R.outsider ? [R.outsider] : [];
    delete R.outsider;
    if (!Array.isArray(R.caught)) R.caught = S.phase === 'last' || R.end === 'stolen' || R.end === 'cornered' ? R.outs.slice() : [];
    if (R.lead === undefined) R.lead = R.end ? (R.outs[0] ?? null) : null;
    if (typeof R.deal !== 'number') R.deal = S.dealt;
    if (!R.asked || typeof R.asked !== 'object') {
      R.asked = {};
      for (const q of R.log || []) R.asked[q.to] = (R.asked[q.to] || 0) + 1;
    }
  }
  return S;
}

/**
 * The notes players showed on a saved round's result, checked again as the share action checks them
 * (shareOf), so a save someone edited can't put anything else on the page. None while a round is on
 * (nobody can show any then), and none in a round saved before notes could be shown.
 */
function savedShares(S, R) {
  const saved = R.shared;
  const shared = {};
  if (S.phase !== 'reveal' || !saved || typeof saved !== 'object' || Array.isArray(saved) || !Array.isArray(R.ids) || !Array.isArray(R.list)) return shared;
  for (const id of R.ids) {
    const notes = has(saved, id) && saved[id] && typeof saved[id] === 'object' && !Array.isArray(saved[id]) ? shareOf(R, id, saved[id]) : null;
    if (notes && typeof notes === 'object') shared[id] = notes;
  }
  return shared;
}

/** Moves the game's timestamps onto another browser's clock (after a host hand-off), or past the time the room was closed (a host reopening a saved room). */
export function shiftClock(S, ms) {
  for (const k of ['deadline', 'ends', 'voteEnds', 'revealAt']) if (S[k]) S[k] += ms;
  const R = S.R;
  if (R) {
    if (R.q?.at) R.q.at += ms;
    if (R.nudge?.at) R.nudge.at += ms;
    if (R.vote?.at) R.vote.at += ms;
  }
  for (const m of S.chat) m.ts += ms;
}

/**
 * Whether an offline player can be dropped to make room: anyone between rounds or games, or anyone not
 * in the round being played. Someone in it keeps their place: they may come back to it.
 */
export const removable = (S, id) => !LIVE.includes(S.phase) || !S.R?.ids.includes(id);

const bySeq = (S) => (a, b) => S.players[a].seq - S.players[b].seq;

/** Who'd play if a round started now: up to MAX_SEATS online players who want to play, in the order they came. */
export function lineUp(S) {
  return Object.keys(S.players).filter((id) => S.players[id].plays && S.players[id].online).sort(bySeq(S)).slice(0, MAX_SEATS);
}

/** Adds a player. They play if there's room for them, otherwise they watch; mid-round, they join from the next one. */
export function addPlayer(S, id, name) {
  const playing = Object.keys(S.players).filter((x) => S.players[x].plays && S.players[x].online).length;
  S.players[id] = { name: clean(name, 20) || 'Player', plays: playing < MAX_SEATS, online: true, seq: ++S.seq };
  claimStatsRow(S.stats.players, S.players, id); // someone back as a new player keeps their row
  const had = Object.keys(S.score);
  claimStatsRow(S.score, S.players, id); // and their points in this game
  // Mid-round, the row may have come from someone still in the round under their old id. What they
  // score in it goes to the same row (see scoreRow), so nobody ends up with two.
  const from = had.find((k) => !has(S.score, k));
  if (from && LIVE.includes(S.phase) && S.R) S.R.sameAs[from] = id;
}

/** A player's name, or for someone in the round who has since left the room, the name they had in it. */
const nameOf = (S, id) => (has(S.players, id) ? S.players[id].name : S.R?.names[id] || 'Someone');

// ---------------------------------------------------------------- the clocks

/** Ms left on the round's clock. */
export const roundLeft = (S, now) => (S.ends != null ? Math.max(0, S.ends - now) : (S.left ?? 0));

/** Stops the round's clock (a pause, or a vote), keeping the time that's left. */
function stopClock(S, now) {
  if (S.ends == null) return;
  S.left = Math.max(0, S.ends - now);
  S.ends = null;
}

/** Starts the round's clock again, unless the host has it paused. */
function runClock(S, now) {
  if (S.paused || S.ends != null || S.left == null) return;
  S.ends = now + S.left;
  S.left = null;
}

/** The clock the network code waits for: the round's during questions, otherwise the vote's (or last guess's). */
function setDeadline(S) {
  S.deadline = S.phase === 'play' ? S.ends : LIVE.includes(S.phase) ? S.voteEnds : null;
}

// ---------------------------------------------------------------- flow

/** Why a round can't be dealt now, or null. */
function cantDeal(S) {
  if (lineUp(S).length < MIN_SEATS) return `A round needs ${MIN_SEATS} players online. Wait for someone to join or come back.`;
  if (!placePool(S.settings).length) return 'Pick a pack of places first.';
  return null;
}

/** Starts a new game, or changes nothing if a round can't be dealt (so a finished game's result stays up). */
function startGame(S, now) {
  const why = cantDeal(S);
  if (why) return why;
  S.gameNo++;
  Object.assign(S, { round: 0, history: [], score: {}, winners: [], recorded: false });
  return startRound(S, now, 1);
}

/**
 * Deals a new round, numbered `number`: the players (see lineUp), a place none of tonight's rounds
 * had (while at least MIN_LIST are left that way), the outsider (two, with the setting and PAIR_FROM
 * players or more), and everyone else's role. A random player asks first. Returns why it can't
 * start, or null.
 */
function startRound(S, now, number) {
  const why = cantDeal(S);
  if (why) return why;
  const ids = lineUp(S);
  const pool = placePool(S.settings);
  let fresh = pool.filter((p) => !S.used.includes(p.name));
  if (fresh.length < MIN_LIST) {
    // the list starts again, but without last round's place, so it can't come straight back
    const last = S.used[S.used.length - 1];
    S.used = last ? [last] : [];
    fresh = pool.filter((p) => p.name !== last);
    if (!fresh.length) fresh = pool;
  }
  const spot = fresh[rnd(fresh.length)];
  S.used.push(spot.name);
  const outs = [ids[rnd(ids.length)]];
  if (S.settings.outsiders === 2 && ids.length >= PAIR_FROM) {
    const rest = ids.filter((id) => id !== outs[0]);
    outs.push(rest[rnd(rest.length)]);
  }
  const roles = {};
  const deck = shuffled(spot.roles);
  shuffled(ids.filter((id) => !outs.includes(id))).forEach((id, i) => {
    roles[id] = S.settings.withRoles ? deck[i % deck.length] : '';
  });
  S.round = number;
  S.dealt++;
  S.R = {
    deal: S.dealt, // this round's number among every round dealt in the room (the page keeps a player's notes by it)
    ids, // the players in this round, in the order they came
    names: Object.fromEntries(ids.map((id) => [id, S.players[id].name])), // for the result, if someone leaves
    place: spot.name,
    list: fresh.map((p) => p.name).sort((a, b) => a.localeCompare(b)), // every place that could be in play
    outs, // the outsiders: one, or two who don't know about each other
    roles, // everyone but the outsiders: id → role ('' with roles off)
    // to: who asks next; from: who just asked them, so can't be asked back; turn: 'taken' or 'passed'
    // when the turn came to them that way rather than by a question
    q: { from: null, to: ids[rnd(ids.length)], at: now },
    // the round's questions: { n, from, to }, and turn ('taken' or 'passed') on the first question asked
    // after a turn changed hands that way, so the result can say why the chain broke (older saves lack it)
    log: [],
    asked: {}, // how many questions each player has had this round: id → count (the log may have dropped early ones)
    nudge: noNudge(), // nudges for the asker: { n, by (who sent the latest), at }
    accused: {}, // who has made their accusation this round: id → true
    vote: null, // the accusation being voted on: { by, target, votes: id → true | false, at }
    accusations: [], // accusations voted on so far: { by, target, yes, no, none, held, passed } (see countAccusation)
    final: null, // the vote when time's up: { votes: id → id, counted }
    caught: [], // the outsiders that vote caught, who have one last guess at the place
    end: null, // how the round ended (ENDS), and then:
    lead: null, // the outsider its story is about: who was caught by an accusation, or named a place (see endRound)
    by: null, // who made the accusation that ended it
    target: null, // … and who it accused
    guess: null, // the place an outsider named
    winner: null, // 'outsider' | 'group' | null (called off)
    gains: {}, // points this round: id → points
    left: 0, // ms left on the round's clock as it ended
    sameAs: {}, // someone in the round whose points row a newcomer under the same name took: id → their id
    // the notes players chose to show once the round was over (see the share action), once each: id →
    // { ruledOut, maybe, suspect, trust }. Nobody's leave their tab before then
    shared: {},
  };
  for (const id of ids) scoreRow(S, id);
  Object.assign(S, { phase: 'play', paused: false, ends: now + S.settings.minutes * 60000, left: null, voteEnds: null, revealAt: null });
  setDeadline(S);
  return null;
}

/**
 * A player's points in this game, created on first use. Keeps the name they had. For someone in the
 * round whose row went to a newcomer under the same name (addPlayer), it's that row.
 */
function scoreRow(S, id) {
  for (let i = 0; i < 20 && S.R && has(S.R.sameAs, id); i++) id = S.R.sameAs[id];
  if (!has(S.score, id)) S.score[id] = { name: '', pts: 0, asOut: 0, outWon: 0, catches: 0 };
  const row = S.score[id];
  row.name = nameOf(S, id);
  return row;
}

/**
 * Ends the round: how (one of ENDS), and who scores what. `by` and `target`: who made the accusation
 * that ended it, and who it accused; `guess`: the place an outsider named; `lead`: the outsider the
 * round's story is about (the one caught, or who named a place), if not the first.
 * With two outsiders, they win or lose together: each scores for their side's win, and an outsider
 * who caught the other with an accusation scores nothing for it.
 */
function endRound(S, end, now, { by = null, target = null, guess = null, lead = null } = {}) {
  const R = S.R;
  const isOut = (id) => R.outs.includes(id);
  R.end = end;
  R.lead = lead ?? R.outs[0];
  R.by = by;
  R.target = target;
  R.guess = guess;
  R.left = roundLeft(S, now);
  R.vote = null;
  R.winner = end === 'void' ? null : OUTSIDER_WINS.includes(end) ? 'outsider' : 'group';
  R.gains = {};
  const bonus = end === 'caught' && by && !isOut(by); // the accuser who caught an outsider, if they're one of the group
  if (R.winner === 'outsider') for (const id of R.outs) R.gains[id] = POINTS.outsider;
  else if (R.winner === 'group') {
    for (const id of R.ids) if (!isOut(id)) R.gains[id] = POINTS.group;
    if (bonus) R.gains[by] += POINTS.accuser;
  }
  if (end !== 'void') {
    for (const id of R.ids) scoreRow(S, id).pts += R.gains[id] || 0;
    for (const id of R.outs) {
      const out = scoreRow(S, id);
      out.asOut++;
      if (R.winner === 'outsider') out.outWon++;
    }
    if (bonus) scoreRow(S, by).catches++;
    // a round called off isn't one of the game's rounds: the next takes its number
    S.history.push({
      r: S.round, place: R.place, outsider: R.lead, name: nameOf(S, R.lead), others: R.outs.filter((id) => id !== R.lead), caught: R.caught.slice(),
      end, by, target, guess, winner: R.winner, left: R.left,
    });
  }
  Object.assign(S, { phase: 'reveal', ends: null, left: null, voteEnds: null, paused: false, revealAt: now });
  setDeadline(S);
}

/** The round's time is up: everyone votes for who they think the outsider is. */
function timeUp(S, now) {
  S.ends = null;
  S.left = 0;
  S.R.final = { votes: {}, counted: false };
  S.phase = 'final';
  S.voteEnds = now + FINAL_SECS * 1000;
  setDeadline(S);
}

/**
 * Whether a player is away: gone TAKEOVER_AFTER at least, or left on purpose (net.js marks that
 * offlineAt 0), or no longer in the room. A blip, or the few seconds after a host reloads, doesn't count.
 */
const away = (S, id, now) => {
  const p = S.players[id];
  return !p || (!p.online && now - (p.offlineAt ?? 0) >= TAKEOVER_AFTER);
};

/** Whether everyone who can vote has: each of `voters` voted, or is away. The vote's clock settles the rest. */
const allIn = (S, voters, votes, now) => voters.every((id) => has(votes, id) || away(S, id, now));

/** Who votes on an accusation: everyone in the round but the accused. */
const votersOn = (R) => R.ids.filter((id) => id !== R.vote.target);

/**
 * Counts an accusation's votes. It takes every vote: any no, or anyone who didn't vote and isn't away
 * (see away), and play carries on. Someone away doesn't hold it up, but it takes two yeses at least
 * (with two voters or more), so one player can't catch someone alone while the others are gone.
 * `held` keeps who held it up, as it was then: whether someone who didn't vote was away can't be told
 * afterwards, and the result's close calls need it.
 */
function countAccusation(S, now) {
  const R = S.R;
  const V = R.vote;
  const voters = votersOn(R);
  const yes = voters.filter((id) => V.votes[id] === true);
  const no = voters.filter((id) => V.votes[id] === false);
  const none = voters.filter((id) => !has(V.votes, id));
  const held = voters.filter((id) => no.includes(id) || (none.includes(id) && !away(S, id, now)));
  const passed = !held.length && yes.length >= Math.min(2, voters.length);
  R.accusations.push({ by: V.by, target: V.target, yes, no, none, held, passed });
  R.vote = null;
  S.voteEnds = null;
  // catching either of two outsiders is enough: they're one side
  const caught = R.outs.includes(V.target);
  if (passed) return endRound(S, caught ? 'caught' : 'framed', now, { by: V.by, target: V.target, lead: caught ? V.target : null });
  S.phase = 'play';
  runClock(S, now);
  setDeadline(S);
}

/**
 * Who the vote when time's up catches: everyone with the most votes, if they're all outsiders (the
 * outsider alone; with two, either one alone or both tied). Otherwise (anyone else on top, even in a
 * tie, or no votes) nobody: []. `ids`: the players in the round, whose votes count; `outs`: the
 * outsiders; `votes`: voter → who they voted for. The page uses it too, for the result's close calls.
 */
export function caughtBy(ids, outs, votes) {
  const n = new Map();
  for (const id of ids) {
    const t = has(votes, id) ? votes[id] : null;
    if (t) n.set(t, (n.get(t) || 0) + 1);
  }
  const top = Math.max(0, ...n.values());
  const leaders = ids.filter((t) => n.get(t) === top);
  return top > 0 && leaders.every((t) => outs.includes(t)) ? leaders : [];
}

/**
 * Counts the vote when time's up. Anyone it catches (see caughtBy) gets one last guess at the place.
 * If it catches nobody, the outsiders win.
 */
function countFinal(S, now) {
  const R = S.R;
  const leaders = caughtBy(R.ids, R.outs, R.final.votes);
  R.final.counted = true;
  if (leaders.length) {
    R.caught = leaders;
    // nobody left to make the last guess
    if (leaders.every((t) => away(S, t, now))) return endRound(S, 'cornered', now, { lead: leaders[0] });
    S.phase = 'last';
    S.voteEnds = now + LAST_SECS * 1000;
    S.deadline = lastLook(S, now);
    return;
  }
  endRound(S, 'escaped', now);
}

/** Whether every outsider the vote caught has gone (see away), so none of them can make the last guess. */
const allCaughtAway = (S, now) => S.R.caught.every((id) => away(S, id, now));

/**
 * During a caught outsider's last guess, when the host looks again: when their time runs out, or once
 * they've been gone TAKEOVER_AFTER (then the group wins, rather than everyone waiting out the clock);
 * with two caught, once both have. Nothing tells the rules when someone drops out, so while one of
 * them is here it looks again every TAKEOVER_AFTER, which still ends it on time if they go in between.
 */
function lastLook(S, now) {
  let gone = now;
  for (const id of S.R.caught) {
    const p = S.players[id];
    gone = Math.max(gone, p && !p.online ? (p.offlineAt ?? 0) + TAKEOVER_AFTER : now + TAKEOVER_AFTER);
  }
  return Math.min(S.voteEnds, gone);
}

/**
 * The host calls this once S.deadline has passed: the round's time is up, a vote closes, or a caught
 * outsider has run out of time for their last guess, or gone (the group wins). Returns true if anything
 * changed.
 */
export function expire(S, now = Date.now()) {
  if (!S.deadline || now < S.deadline) return false;
  if (S.phase === 'play') timeUp(S, now);
  else if (S.phase === 'accuse') countAccusation(S, now);
  else if (S.phase === 'final') countFinal(S, now);
  else if (S.phase === 'last') {
    if (now < S.voteEnds && !allCaughtAway(S, now)) {
      S.deadline = lastLook(S, now); // still here, or only just gone: look again later
      return false;
    }
    endRound(S, 'cornered', now, { lead: S.R.caught[0] });
  } else S.deadline = null;
  return true;
}

/** After the last round: the most points wins, and a tie shares the win. Goes on the scoreboard once. */
function finishGame(S) {
  S.phase = 'over';
  S.R = null;
  const ids = Object.keys(S.score);
  const top = Math.max(0, ...ids.map((id) => S.score[id].pts));
  S.winners = ids.filter((id) => S.score[id].pts === top);
  recordGame(S);
}

/** A player's row on tonight's scoreboard, created on first use. */
function statsFor(S, id) {
  const all = S.stats.players;
  if (!has(all, id)) all[id] = { name: '', played: 0, won: 0, total: 0, asOut: 0, outWon: 0, catches: 0 };
  return all[id];
}

function recordGame(S) {
  if (S.recorded) return;
  S.recorded = true;
  S.stats.games++;
  for (const id of Object.keys(S.score)) {
    const row = S.score[id];
    const st = statsFor(S, id);
    st.name = has(S.players, id) ? S.players[id].name : row.name;
    st.played++;
    if (S.winners.includes(id)) st.won++;
    st.total += row.pts;
    st.asOut += row.asOut;
    st.outWon += row.outWon;
    st.catches += row.catches;
  }
}

/** Ends the game in hand, which then doesn't count, and goes back to the waiting room. */
function clearGame(S) {
  Object.assign(S, { phase: 'lobby', round: 0, R: null, history: [], score: {}, winners: [], deadline: null, ends: null, left: null, paused: false, voteEnds: null, revealAt: null });
}

// ---------------------------------------------------------------- waits

/**
 * Ms until anyone in the round can take the asker's turn (0 = now), or null while the asker is
 * connected. They must have been gone TAKEOVER_AFTER, so a blip (or a host reload) doesn't count.
 */
export function takeWait(S, now) {
  const p = S.players[S.R.q.to];
  if (p?.online) return null;
  return p ? Math.max(0, TAKEOVER_AFTER - (now - (p.offlineAt ?? 0))) : 0;
}

/**
 * Ms until the host can call off the round (0 = now), or null while everyone in it is connected: once
 * someone in it has been gone TAKEOVER_AFTER. It doesn't say whether that's the outsider: that would
 * give them away.
 */
export function awayWait(S, now) {
  let wait = null;
  for (const id of S.R.ids) {
    const p = S.players[id];
    if (p?.online) continue;
    const w = p ? Math.max(0, TAKEOVER_AFTER - (now - (p.offlineAt ?? 0))) : 0;
    wait = wait === null ? w : Math.min(wait, w);
  }
  return wait;
}

/** Ms until the asker can be nudged (again): NUDGE_AFTER from their turn's start, NUDGE_EVERY from the last nudge. */
const nudgeWait = (S, now) => Math.max(0, S.R.q.at + NUDGE_AFTER - now, S.R.nudge.at != null ? S.R.nudge.at + NUDGE_EVERY - now : 0);

/** Ms until the host can pass the asker's turn on (0 = now): PASS_AFTER from their turn's start. */
const passWait = (S, now) => Math.max(0, S.R.q.at + PASS_AFTER - now);

/** Who a turn passed on goes to: the next player online after the asker, in the round's order, or null. */
export function nextAsker(S) {
  const R = S.R;
  const at = R.ids.indexOf(R.q.to);
  const after = [...R.ids.slice(at + 1), ...R.ids.slice(0, at + 1)];
  return after.find((id) => id !== R.q.to && S.players[id]?.online) ?? null;
}

/**
 * Who the asker `id` may ask: anyone else in the round who's online, except whoever just asked them,
 * unless nobody else is there.
 */
export function askable(S, id) {
  const R = S.R;
  const here = R.ids.filter((x) => x !== id && S.players[x]?.online);
  const others = here.filter((x) => x !== R.q.from);
  return others.length ? others : here;
}

// What a player's shown notes hold (see the share action): places they ruled out or thought maybe, and
// players in the round they suspected or trusted.
const SHARE_LISTS = { ruledOut: 'places', maybe: 'places', suspect: 'people', trust: 'people' };

/**
 * A player's notes as the share action sends them ({ ruledOut, maybe: [places], suspect, trust: [ids] },
 * any of them), checked and put in the list's and the round's order; or why they can't be shown. Every
 * place must be on that round's list, and every player someone else in the round, each once at most, so
 * nothing sent can be bigger than the round itself.
 */
function shareOf(R, id, a) {
  const notes = {};
  const seen = { places: new Set(), people: new Set() };
  for (const [k, kind] of Object.entries(SHARE_LISTS)) {
    const sent = a[k] ?? [];
    const all = kind === 'places' ? R.list : R.ids.filter((x) => x !== id);
    if (!Array.isArray(sent) || sent.length > all.length) return 'Those notes can’t be shown.';
    for (const x of sent) {
      if (typeof x !== 'string' || !all.includes(x) || seen[kind].has(x)) {
        return kind === 'places' ? 'Only places on this round’s list can be shown, each once.' : 'Only other players in this round can be shown, each once.';
      }
      seen[kind].add(x);
    }
    notes[k] = all.filter((x) => sent.includes(x));
  }
  if (!seen.places.size && !seen.people.size) return 'You made no marks to show.';
  return notes;
}

// ---------------------------------------------------------------- actions

// Each handler gets (S, action, ctx) and returns an error string to refuse, or nothing to accept.
// ctx = { id, p, R, phase, isHost, inRound, now }: the acting player's id and record, the round in hand,
// the phase, whether they host, whether they're playing this round, and the time.
const ACTIONS = {
  // Play in the rounds, or watch them: { play: true | false }. Mid-round it counts from the next round.
  seat(S, a, { id, p }) {
    if (typeof a.play !== 'boolean') return 'Unknown choice.';
    if (a.play && !p.plays && Object.keys(S.players).filter((x) => x !== id && S.players[x].plays && S.players[x].online).length >= MAX_SEATS) {
      return `All ${MAX_SEATS} places are taken, so you’re watching for now.`;
    }
    p.plays = a.play;
  },

  // Any of { packs: [ids], minutes, rounds, withRoles: true | false }.
  settings(S, a, { isHost, phase }) {
    if (!isHost || phase !== 'lobby') return 'Only the host can change the settings, in the waiting room.';
    const next = changeSettings(S.settings, a);
    if (typeof next === 'string') return next;
    S.settings = next;
  },

  start(S, a, { isHost, phase, now }) {
    if (!isHost) return 'Only the host can start the game.';
    if (phase !== 'lobby') return 'The game has already started.';
    return startGame(S, now);
  },

  // After a game: straight into another, with the same settings.
  again(S, a, { isHost, phase, now }) {
    if (!isHost) return 'Only the host can start the next game.';
    if (phase !== 'over') return 'Finish this game first.';
    return startGame(S, now);
  },

  // Whoever's turn it is asks someone a question about the place: { id }. Then it's that player's turn.
  ask(S, a, { id, R, phase, now }) {
    if (phase !== 'play') return LIVE.includes(phase) ? 'Questions wait until the vote is over.' : 'There’s no round on.';
    if (R.q.to !== id) return `It’s ${nameOf(S, R.q.to)}’s turn to ask.`;
    const target = String(a.id);
    if (!R.ids.includes(target) || target === id) return 'Ask someone else in this round.';
    if (!S.players[target]?.online) return `${nameOf(S, target)} is offline. Ask someone else.`;
    if (!askable(S, id).includes(target)) return `${nameOf(S, target)} just asked you. Ask someone else.`;
    R.log.push({ n: ++S.seq, from: id, to: target, ...(R.q.turn ? { turn: R.q.turn } : {}) });
    if (R.log.length > LOG_MAX) R.log.splice(0, R.log.length - LOG_MAX);
    R.asked[target] = (has(R.asked, target) ? R.asked[target] : 0) + 1;
    R.q = { from: id, to: target, at: now };
    R.nudge = noNudge();
  },

  // Someone in the round takes the turn of an asker who has been gone a while.
  take(S, a, { id, R, phase, inRound, now }) {
    if (phase !== 'play' || !inRound) return 'You can’t take the turn now.';
    if (R.q.to === id) return;
    const wait = takeWait(S, now);
    if (wait === null) return `${nameOf(S, R.q.to)} is still here.`;
    if (wait > 0) return `${nameOf(S, R.q.to)} only just dropped out. If they’re not back in ${secs(wait)} seconds, you can take their turn.`;
    R.q = { from: R.q.to, to: id, at: now, turn: 'taken' };
    R.nudge = noNudge();
  },

  // Reminds the asker that everyone is waiting for their question.
  nudge(S, a, { id, R, phase, now }) {
    if (phase !== 'play') return 'Nobody is asking right now.';
    const to = R.q.to;
    if (to === id) return 'It’s your turn to ask: there’s nobody to nudge.';
    if (!S.players[to]?.online) return `${nameOf(S, to)} is offline.`;
    if (nudgeWait(S, now) > 0) return R.nudge.n ? `${nameOf(S, to)} got a nudge a moment ago.` : `Give ${nameOf(S, to)} a little longer.`;
    R.nudge = { n: R.nudge.n + 1, by: id, at: now };
  },

  // The host passes the turn of an asker who has held it PASS_AFTER (here but not asking, say) to the
  // next player in the round (see nextAsker).
  pass(S, a, { id, R, phase, isHost, now }) {
    if (!isHost) return 'Only the host can pass the turn on.';
    if (phase !== 'play') return 'Nobody is asking right now.';
    if (R.q.to === id) return 'It’s your turn: ask someone.';
    const wait = passWait(S, now);
    if (wait > 0) return `Give ${nameOf(S, R.q.to)} a little longer.`;
    const next = nextAsker(S);
    if (!next) return 'There’s nobody else online to pass the turn to.';
    R.q = { from: R.q.to, to: next, at: now, turn: 'passed' };
    R.nudge = noNudge();
  },

  // Stops the clock and accuses someone of being the outsider: { id }. Once a round each.
  accuse(S, a, { id, R, phase, inRound, now }) {
    if (phase !== 'play') return phase === 'accuse' ? 'A vote is on already.' : 'You can accuse someone while the round is on.';
    if (!inRound) return 'Only players in this round can accuse.';
    if (R.accused[id]) return 'You’ve made your accusation this round.';
    const target = String(a.id);
    if (!R.ids.includes(target) || target === id) return 'Accuse someone else in this round.';
    R.accused[id] = true;
    R.vote = { by: id, target, votes: { [id]: true }, at: now };
    stopClock(S, now);
    S.phase = 'accuse';
    S.voteEnds = now + VOTE_SECS * 1000;
    setDeadline(S);
    if (allIn(S, votersOn(R), R.vote.votes, now)) countAccusation(S, now);
  },

  // A vote on the accusation: { yes: true | false }. It can change until everyone has voted.
  vote(S, a, { id, R, phase, inRound, now }) {
    if (phase !== 'accuse') return 'There’s no vote on.';
    if (!inRound) return 'Only players in this round vote.';
    if (id === R.vote.target) return `Everyone else votes on whether you’re ${R.outs.length > 1 ? 'an' : 'the'} outsider.`;
    if (id === R.vote.by) return 'You made the accusation, so your vote is yes.';
    if (typeof a.yes !== 'boolean') return 'Vote yes or no.';
    R.vote.votes[id] = a.yes;
    if (allIn(S, votersOn(R), R.vote.votes, now)) countAccusation(S, now);
  },

  // When time's up: who you think the outsider is, { id }. It can change until everyone has voted.
  suspect(S, a, { id, R, phase, inRound, now }) {
    if (phase !== 'final') return 'This vote opens when the round’s time is up.';
    if (!inRound) return 'Only players in this round vote.';
    const target = String(a.id);
    if (!R.ids.includes(target) || target === id) return 'Vote for someone else in this round.';
    R.final.votes[id] = target;
    if (allIn(S, R.ids, R.final.votes, now)) countFinal(S, now);
  },

  // An outsider names the place: { place }, one from the list. Any time outside a vote; and once time's
  // up, an outsider the vote caught (with two caught, the first guess counts). With two outsiders, a
  // right guess wins the round for both, and a wrong one loses it for both.
  guess(S, a, { id, R, phase, now }) {
    if (phase === 'accuse' || phase === 'final') return 'Wait until the vote is over.';
    if (phase !== 'play' && phase !== 'last') return 'There’s no place to name right now.';
    if (phase === 'last' && !R.caught.includes(id)) return `Only ${R.caught.map((x) => nameOf(S, x)).join(' or ')} can name the place now.`;
    if (!R.outs.includes(id)) return R.outs.length > 1 ? 'Only an outsider names the place.' : 'Only the outsider names the place.';
    const place = typeof a.place === 'string' ? a.place : '';
    if (!R.list.includes(place)) return 'Pick one of the places on the list.';
    const right = place === R.place;
    const end = phase === 'last' ? (right ? 'stolen' : 'cornered') : right ? 'named' : 'wrong';
    endRound(S, end, now, { guess: place, lead: id });
  },

  // The host stops or starts the round's clock: { pause: true | false }.
  clock(S, a, { isHost, phase, now }) {
    if (!isHost) return 'Only the host can stop the clock.';
    if (phase !== 'play' && phase !== 'accuse') return 'The round’s clock isn’t running.';
    if (a.pause === true && !S.paused) {
      S.paused = true;
      stopClock(S, now);
    } else if (a.pause === false && S.paused) {
      S.paused = false;
      if (phase === 'play') runClock(S, now);
    }
    setDeadline(S);
  },

  // Someone in the round has been gone a while: the host can call the round off, and nobody scores.
  // Not once the vote has caught the outsider: the group has the round unless their last guess is right,
  // and it ends by itself if they've gone (see expire).
  calloff(S, a, { isHost, R, phase, now }) {
    if (!isHost) return 'Only the host can call off a round.';
    if (phase === 'last') {
      const who = R.caught.length > 1 ? 'both outsiders' : R.outs.length > 1 ? 'an outsider' : 'the outsider';
      return `The vote caught ${who}, so this round ends with their last guess.`;
    }
    if (!LIVE.includes(phase)) return 'There’s no round on.';
    const wait = awayWait(S, now);
    if (wait === null) return 'Everyone in this round is here.';
    if (wait > 0) return `Someone only just dropped out. If they’re not back in ${secs(wait)} seconds, you can call off the round.`;
    endRound(S, 'void', now);
  },

  // Once the round is over, a player in it shows everyone the notes they made during it (the page keeps
  // them: notes.js): { ruledOut, maybe: [places], suspect, trust: [ids] }. Never while a round is on:
  // they could give the place, or an outsider, away. Only the first a player sends counts: otherwise
  // someone could change theirs once they'd seen the result and everyone else's.
  share(S, a, { id, R, phase, inRound }) {
    if (LIVE.includes(phase)) return 'Notes can be shown once the round is over.';
    if (phase !== 'reveal') return 'There’s no round to show notes for.';
    if (!inRound) return 'Only players in the round show their notes.';
    if (has(R.shared, id)) return 'You’ve shown your notes for this round.';
    const notes = shareOf(R, id, a);
    if (typeof notes === 'string') return notes;
    R.shared[id] = notes;
  },

  // After a round's result: the next round, or the game's result after the last. The host can move on
  // at once; anyone who played the round, once the result has been up a little while.
  next(S, a, { R, phase, isHost, inRound, now }) {
    if (phase !== 'reveal') return; // someone else moved on already
    if (!isHost) {
      if (!inRound) return 'The players in the round move the game on.';
      if (now - S.revealAt < NEXT_AFTER) return 'Give everyone a moment to read the result.';
    }
    const again = R.end === 'void';
    if (!again && S.round >= S.settings.rounds) return finishGame(S);
    return startRound(S, now, again ? S.round : S.round + 1);
  },

  kick(S, a, { isHost, phase }) {
    if (!isHost) return 'Only the host can remove players.';
    const target = String(a.id);
    if (target === S.host || !has(S.players, target)) return 'Can’t remove that player.';
    if (LIVE.includes(phase) && S.R.ids.includes(target)) return `${nameOf(S, target)} is playing this round. You can remove them once it’s over.`;
    delete S.players[target];
  },

  // Makes another player the host. The network code then moves the game to their browser.
  handoff(S, a, { id, isHost }) {
    if (!isHost) return 'Only the host can hand off the game.';
    const target = String(a.id);
    if (target === id || !has(S.players, target)) return 'Pick another player to host.';
    if (!S.players[target].online) return `${S.players[target].name} is offline.`;
    S.host = target;
  },

  chat(S, a, { id, now }) {
    const text = clean(a.text, 240);
    if (!text) return;
    S.chat.push({ from: id, text, ts: now, n: ++S.seq }); // n: new messages go by this, as a hand-off moves ts
    if (S.chat.length > CHAT_MAX) S.chat.splice(0, S.chat.length - CHAT_MAX);
  },

  // Back to the waiting room, from the end of a game or in the middle of one (which then doesn't count).
  reset(S, a, { isHost }) {
    if (!isHost) return 'Only the host can do that.';
    clearGame(S);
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
 * opts.now overrides the clock.
 */
export function act(S, id, a, opts = {}) {
  const p = has(S.players, id) ? S.players[id] : null;
  if (!p || !a || typeof a !== 'object') return 'You’re not in this room.';
  const handler = Object.hasOwn(ACTIONS, a.type) ? ACTIONS[a.type] : null;
  if (!handler) return 'Unknown action.';
  const R = S.R;
  const ctx = {
    id,
    p,
    R,
    phase: S.phase,
    isHost: id === S.host,
    inRound: !!R && R.ids.includes(id),
    now: opts.now ?? Date.now(),
  };
  return handler(S, a, ctx) ?? null;
}

// ---------------------------------------------------------------- views

/** What one player is allowed to see. This is all the host ever sends them. */
export function viewFor(S, id, now = Date.now()) {
  const ph = S.phase;
  const R = S.R;
  const live = LIVE.includes(ph);
  const mine = !!R && R.ids.includes(id);

  const players = {};
  for (const pid of Object.keys(S.players)) {
    const q = S.players[pid];
    players[pid] = { name: q.name, mark: q.mark || '', online: q.online, plays: !!q.plays, ...lookOf(q) };
  }

  // Your card: the place and your role, or that you're an outsider (never who the other one is). Only
  // for players in the round, while it's on.
  const card = live && mine
    ? R.outs.includes(id) ? { outside: true, place: null, role: null } : { outside: false, place: R.place, role: R.roles[id] || null }
    : null;

  let round = null;
  if (R && (live || ph === 'reveal')) {
    const V = ph === 'accuse' ? R.vote : null;
    const F = R.final;
    round = {
      deal: R.deal,
      ids: R.ids,
      // with how many questions each has had this round, which everyone has seen asked
      who: R.ids.map((pid) => ({ id: pid, name: nameOf(S, pid), asked: has(R.asked, pid) ? R.asked[pid] : 0 })),
      outsiders: R.outs.length, // how many, not who: everyone knows the setting and how many play
      list: R.list,
      asker: ph === 'play' ? R.q.to : null,
      from: ph === 'play' ? R.q.from : null,
      // the latest questions, and once the round is over, all of them, for its result
      log: ph === 'reveal' ? R.log : R.log.slice(-12),
      nudges: ph === 'play' ? R.nudge.n : 0,
      nudgeBy: ph === 'play' ? R.nudge.by : null,
      nudgeIn: ph === 'play' && S.players[R.q.to]?.online ? nudgeWait(S, now) : null,
      takeIn: ph === 'play' ? takeWait(S, now) : null, // ms until anyone in the round can take an absent asker's turn
      passIn: ph === 'play' ? passWait(S, now) : null, // ms until the host can pass the asker's turn on
      awayIn: live && ph !== 'last' ? awayWait(S, now) : null, // ms until the host can call off the round, with someone gone
      accused: Object.keys(R.accused),
      // the accusation being voted on: who has voted, but only your own vote, until they're counted
      vote: V ? { by: V.by, target: V.target, voted: Object.keys(V.votes), mine: has(V.votes, id) ? V.votes[id] : null } : null,
      accusations: R.accusations,
      // the vote when time's up: the same, until it's counted; then everyone's
      voted: ph === 'final' ? Object.keys(F.votes) : null,
      myPick: ph === 'final' && has(F.votes, id) ? F.votes[id] : null,
      suspects: F?.counted ? R.ids.filter((pid) => has(F.votes, pid)).map((pid) => ({ from: pid, to: F.votes[pid] })) : null,
      // the outsiders the vote caught, who now have a last guess; with two outsiders and one caught,
      // the other stays hidden until the result
      caught: ph === 'last' ? R.caught : null,
      // the notes players chose to show, once the round is over (see share): never before
      shared: ph === 'reveal' ? R.ids.filter((pid) => has(R.shared, pid)).map((pid) => ({ id: pid, ...R.shared[pid] })) : null,
      result: ph === 'reveal'
        ? {
          place: R.place,
          outsider: R.lead, // the outsider the round's story is about
          others: R.outs.filter((pid) => pid !== R.lead), // … and the other, with two
          caught: R.caught,
          cards: R.ids.filter((pid) => !R.outs.includes(pid)).map((pid) => ({ id: pid, role: R.roles[pid] || '' })),
          end: R.end,
          by: R.by,
          target: R.target,
          guess: R.guess,
          winner: R.winner,
          gains: R.ids.filter((pid) => R.gains[pid]).map((pid) => ({ id: pid, pts: R.gains[pid] })),
        }
        : null,
    };
  }

  const score = Object.keys(S.score).map((pid) => ({ id: pid, name: S.score[pid].name, pts: S.score[pid].pts }))
    .sort((a, b) => b.pts - a.pts || a.name.localeCompare(b.name));

  return {
    room: S.room,
    host: S.host,
    me: id,
    phase: ph,
    roundNo: S.round,
    rounds: S.settings.rounds,
    gameNo: S.gameNo,
    settings: {
      packs: S.settings.packs, minutes: S.settings.minutes, rounds: S.settings.rounds, withRoles: S.settings.withRoles, outsiders: S.settings.outsiders,
      listSize: placePool(S.settings).length,
    },
    players,
    upNext: lineUp(S), // who'd play if a round started now
    // ms left on whichever clock runs out next: the round's, or a vote's (or the last guess's, whose
    // S.deadline may be sooner: see lastLook)
    deadlineIn: S.voteEnds != null ? Math.max(0, S.voteEnds - now) : S.deadline ? Math.max(0, S.deadline - now) : null,
    roundLeft: live ? roundLeft(S, now) : null, // ms left on the round's clock
    ticking: ph === 'play' && S.ends != null, // the round's clock is running
    paused: live && S.paused,
    card,
    round,
    score,
    history: S.history, // this game's finished rounds, each public since its result
    winners: ph === 'over' ? S.winners : null,
    nextIn: ph === 'reveal' ? Math.max(0, S.revealAt + NEXT_AFTER - now) : null,
    chat: S.chat,
    stats: S.stats,
  };
}
