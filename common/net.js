// Networking, shared by every game on the site. The host's browser runs the
// game; every other player connects to it directly over a WebRTC data channel
// (PeerJS, loaded as a global <script>). Players send actions, the host applies
// them with the game's act() and sends each player their own view from its
// viewFor(), so secret information never leaves the host.
//
// A game passes its rules to init() as `game`:
//   newGame(room, hostId), addPlayer(S, id, name), act(S, id, action) → error | null,
//   viewFor(S, id), normalizeState(S), MAX_PLAYERS, STATE_VERSION,
//   and optionally:
//     expire(S, now) → changed      for games with a clock in S.deadline
//     shiftClock(S, ms)             moves the game's timestamps on by ms: onto another browser's
//                                   clock, or past the time the room was closed
//     removable(S, id) → boolean    whether an offline player can be dropped to make room
// A player record with bot: true is played by the game itself (Outrank's practice bot):
// it has no connection, and stays online.
// act() must accept { type: 'handoff', id } from the host (see handOff below).
// A game with phases calls its waiting room 'lobby' and its result 'over': the
// room moves to another game only from those (see Moving on).
//
// Who's who: each browser tab has a secret token (me.cid) that only it and the
// host know, and the host gives each player a separate public id. Views and
// actions only ever use public ids, so knowing someone's id doesn't let you
// connect as them. The host keeps the token → id map in S.secrets.
//
// Messages
//   player → host:  { t: 'hello', cid, name, mark, b, elsewhere } | { t: 'act', a } | { t: 'ping' } | { t: 'bye' }
//                   | { t: 'handoff-ok', n } | { t: 'mark', mark } | { t: 'react', e } | { t: 'vote', g }
//                   | { t: 'elsewhere', on } | { t: 'pong', n }
//   host → player:  { t: 'state', v, b } | { t: 'err', msg } | { t: 'pong' } | { t: 'ping', n } | { t: 'kicked' } | { t: 'full' }
//                   | { t: 'replaced' } | { t: 'outdated', who } | { t: 'handoff', s, n, at, b }
//                   | { t: 'handoff-go', n } | { t: 'handoff-cancel', n } | { t: 'moving', name }
//                   | { t: 'go-soon', game, room, name, wait } | { t: 'go-off' } | { t: 'go', game, room, name }
//                   | { t: 'react', e, from, name, mark } | { t: 'votes', v, mine } | { t: 'night', n }
//   either way:     { t: 'part', k, i, n, d }: a message too big to send whole, in parts (see deliver below);
//                   the host keeps none from a player before their hello, and fewer of them than a player keeps
//
// A hello's mark is the symbol the player picked (profile.js). The host keeps
// it on their player record only if it's one the site offers, so a game can
// put it on the page as it is. A player who picks another symbol during the
// game sends 'mark' with it (setMyMark), checked the same way; the host puts
// it on their record and sends everyone new views, for at most MARK_MAX
// changes from each player in MARK_WINDOW ms. A change past that is still on
// the record, and goes out with the next views, MARK_WINDOW ms later at most.
//
// Reactions: a tapped reaction ('react', e being one of REACTIONS in chat.js)
// goes to the host, who passes it on to everyone in the room, the sender too,
// with the sender's public id, name and symbol. It never goes into the game's
// state, so it reaches everyone whatever the game's chat channels are (both
// teams and the watchers, in Crosstalk), and nothing of it is saved. The host
// passes on at most REACT_MAX from each player in REACT_WINDOW ms, and each
// page holds back its own past that (react() says how long until the next).
//
// Who's looking: a page out of sight (another app or tab in front) only hears a nudge as a flashing title
// or a notification, if at all, so the room is shown who that is. Each page says when it goes out of sight
// and when it's back ('elsewhere', on: true or false; setup.js calls lookAway as the page's visibility
// changes), and says it in its hello too (elsewhere: true, or nothing). The host keeps it on the player's
// record (elsewhere: true, or nothing; an offline player has none) and sends everyone new views, where every
// game shows a small mark by the name (common/looking.js). The host sends new views for at most LOOK_MAX
// changes from each player in LOOK_WINDOW ms; a change past that is still on the record, and goes out with
// the next views, LOOK_WINDOW ms later at most. Each page sends at most as many, and past that sends how it
// is once it can. A host that's new (a reload, a hand-off) starts with nobody marked but itself: each page
// says again as it connects.
//
// Votes for what's next: on a game's result (its phase is 'over'), each player can say which game
// they'd like to play next ('vote', g being a game's folder, such as 'outrank/', this game's own for
// "same again", or '' to take it back). The host keeps one vote per player and counts the votes of
// those online. It sends each player the count for each game and their own vote ('votes', v: {
// folder: count }, mine: a folder or '') when either changes, at most once every VOTES_EVERY ms, and
// as they connect, even with no votes at all: a host that's new (a hand-off, a reload) starts with
// none, and every page then shows that rather than the count from before. The room leaving the
// result (back to the waiting room, or a new game) clears them. They're never saved: a page sends its
// vote again whenever it connects, so a hand-off or the host's reload keeps it, and a page that
// reloaded shows its vote again from `mine`. For VOTE_SETTLE ms after sending one, a page keeps its
// own vote over the host's `mine`, since a count already on its way says the one before. The host
// takes at most VOTE_MAX votes from each player in VOTE_WINDOW ms, and each page holds back its own
// past that (vote() says how long until the next). The host only decides; the votes are there for it
// to see.
//
// The night's standings: one table for the whole evening, across every game the room plays
// (night.js). The host keeps it with the game, as S.night (net.js's, like S.secrets, and never in a
// view), so it's saved with the room and goes with the game on a hand-off. The page adds each
// finished game to it as it notes the result (addResult; games against the practice bot stay out),
// and the host sends everyone the table ('night', n: { games, rows, by, joins?, pair? }) when it
// changes, and to each player as they connect; each page checks it (cleanStandings). The host's page
// can also join two names in it into one person (joinNightNames, unjoinNightName: someone who changed
// their name partway through the night), which goes to everyone in the same way; the table works out
// the best pair itself. When the room moves to another game, the host's page takes the table
// along and carryNight() puts it in the new room (setup.js), merged with any that room had already
// (a room reopened), game by game, so none is lost or counted twice, and name by name for the joins.
// A table whose last game is more than NIGHT_GAP old (records.js) is another night's, and goes.
//
// Moving on: between games (the game's phase is 'lobby' or 'over'), the host
// can take everyone to a room in another game (moveRoom). First each player
// gets a heads-up, 'go-soon', with the other game's folder, the room's code,
// the host's name and how many ms until the room goes; the page shows it, with
// a way to stay behind. Someone who arrives during those seconds gets it too,
// with the time that's left. The host can call it off ('go-off'); a hand-off
// calls it off too (a host who leaves, as soon as they do: see Handing off),
// and so does a game starting (a rematch, say), since the room only moves
// between games. When the time is up, the host's page says
// 'go' (moveRoomNow) and every player who didn't choose to stay opens that
// game, where the host creates (or reopens) the room under that code and
// everyone else joins it, waiting for the host as they would after a hand-off.
// A host page held up more than GO_LATE ms past the time (a phone asleep)
// calls the move off instead: the players' heads-up has gone by then. A 'go'
// without a heads-up moves at once. A tab that misses the message (one
// reloading just then) stays behind, and can join with the code from someone
// else's screen. A tab arriving at a room that still isn't open once
// MOVE_WINDOW is up (one following the others long after they went, say)
// gives up: the room isn't open any more.
//
// Waking up: a phone puts a hidden page to sleep, and its connections can die
// without a word. When the page is back in view, or the network comes back,
// the page calls checkConnection(): a player pings the host and gives up on the
// link if no answer comes within WAKE_PING_TIMEOUT, rather than after the
// usual PING_TIMEOUT, and a player already reconnecting tries again at once.
// A host gets back onto the connection service if it lost it.
//
// Versions: b is the site's build number (version.js). The host only lets in
// players on its own build. A player on an older page is told 'outdated' with
// who: 'you', and reloads with fresh files, which rejoins the room. A player
// on a newer page is told who: 'host': they wait, and the host is asked to
// reload. Every tab in a room therefore runs the same code, and a hand-off
// only ever goes to a tab that can read the game.
//
// Handing off: the host sends the whole game to another player ('handoff'),
// who keeps it and answers 'handoff-ok'. The host then says 'handoff-go' and
// lets go of the room code; only then does the new host claim it, so a
// hand-off that timed out ('handoff-cancel') can never leave two hosts.
// Everyone else is told the host is 'moving', and looks for the new host under
// the same code every RETRY_FAST ms until they find it; the new host retries
// the code just as often while the old one lets go of it.
//
// A host who leaves first checks who's there to take the game: it sends each
// player it could hand it to a 'ping' with a fresh n, and each page answers at
// once with a 'pong' with the same n. The game goes to the first of them, in
// the order Leave prefers (those looking at the page before those whose page
// is out of sight), who answers within CHECK_WAIT ms, so a phone asleep or a
// link gone quiet (which the host can't tell from one that's fine) is skipped
// rather than holding everyone up for HANDOFF_TIMEOUT. If nobody answers, the
// game goes to the first as it did before the check, and the hand-off's own
// timeout is the last resort. The check calls off a move the room has a
// heads-up about, and the room can't move while it's on. Make host doesn't
// check: the host picked that player, so there's nobody to skip to.
//
// A host who leaves with nobody connected yet (say, just after being handed
// the game, while the others reconnect) waits up to LEAVE_WAIT for someone to
// hand the game to, so it isn't lost. A player whose host stays missing is
// told the host's page seems closed, and that the game is saved there.
// A host who leaves while a hand-off is under way waits for it. If the
// hand-off as they leave fails, they're still the host; Leave again tries
// someone who hasn't failed in the last LEAVE_AGAIN ms, and the host goes
// whether or not that one works (with nobody else to try, at once).
//
// Closing and reopening: the host's page notes in localStorage when it last
// had its room open (keys.hostOpen: at every save, every heartbeat, and as the
// page goes). Reopening the saved room (a reload, Rejoin, or the room coming
// back to this game), the host moves the game's clocks on by the time it was
// closed (shiftClock, as a hand-off does), so a turn's clock stands still
// while nobody can play.
//
// The page hears about changes through the handlers passed to init():
//   onUpdate({ view?, status? })  new view and/or connection banner text
//   onError(msg)                  a refused action or a passing problem (toast)
//   onFail(msg)                   couldn't join at all; back on the landing page
//   onRoom(code)                  the room code to show in the address bar
//   onLeft()                      left the room (or was removed)
//   onGoSoon({ game, room, host, wait, name })  the host is about to take everyone to another game (see Moving on)
//   onGoOff()                     … and has called it off
//   onGo({ game, room, host, name, mark })  the host is taking everyone to another game now
//   onReact({ e, from, name, mark })        someone in the room sent a reaction
//   onVotes({ folder: count }, mine)  the room's votes for the next game, or this page's own, changed (see Votes for what's next)
//   onNight({ games, rows } | null)  the night's standings changed, or arrived (null: no game in them yet)
/* global Peer */
/** @import { GameModule, Keys, Me, Handlers, PlayerMsg, HostMsg } from './types.d.ts' */
import { session, local, load, save, remove, removeAllStartingWith, notePlace, forgetPlace } from './storage.js';
import { BUILD } from './version.js';
import { cleanMark } from './profile.js';
import { isReaction } from './chat.js';
import { addToNight, cleanNight, cleanStandings, countsAs, joinNames, mergeNights, nameKey, standingsOf, unjoinName } from './night.js';

let PREFIX = ''; // PeerJS ids are global, so each game namespaces its own, e.g. 'crosstalk-v1-'
/** @type {GameModule} */
let G = null; // the game's rules
/** @type {Keys} */
let KEYS = null; // the game's storage keys, from keysFor()
// Servers that tell each browser its public address, so two browsers behind home routers can connect
// directly. PeerJS's default list also named relay (TURN) servers, eu-0 and us-0.turn.peerjs.com, for
// networks that block direct connections, but those names no longer resolve (checked December 2026),
// so this list replaces it. A relay server would go here too.
const ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }];
/** @type {PeerOptions} */
export const PEER_OPTIONS = { debug: 0, config: { iceServers: ICE_SERVERS } };
const SIGNAL_ERRORS = ['network', 'server-error', 'socket-error', 'socket-closed'];
const HEARTBEAT_EVERY = 5000;
// The host marks a silent player offline after this long. Background tabs may ping only once a minute,
// so it's longer than that; and their offline time counts from when they were last heard.
const HOST_DROP_AFTER = 90000;
const PING_TIMEOUT = 20000; // a player gives up on an unanswered ping after this long
const JOIN_TIMEOUT = 15000; // how long one attempt to reach the host may take
const TIMER_GRACE = 1500; // lets a player's own last-second action arrive before the host enforces the clock
const HANDOFF_TIMEOUT = 8000; // how long the new host has to confirm a hand-off
// A host who leaves first checks who's there to take the game: a page that's awake answers in well under a
// second, so one that hasn't by then is skipped (see Handing off).
const CHECK_WAIT = 1000;
const RECLAIM_FAST = 400; // ms between the first tries to claim the room code after a hand-off or a reload
const RECLAIM_FAST_TRIES = 15; // after these, every RECLAIM_SLOW ms
const RECLAIM_SLOW = 3000;
const RECLAIM_TRIES = 45; // about a minute and a half in all; then another tab must hold the code
const RETRY_FAST = 600; // ms between a player's tries to reach a host that's moving
const MOVE_WINDOW = 20000; // how long after hearing the host is moving a player keeps trying that fast
// One try while the host is just opening the room (after a hand-off, or when the room moves to another
// game). A try made before the room opened can be held by the connection service and then never open,
// so it's given up on soon rather than after JOIN_TIMEOUT.
const MOVING_TIMEOUT = 4000;
const ARRIVE_HEAD_START = 1200; // ms a player arriving from a moved room waits, so the host's page can open it first
const HEADS_UP_MAX = 15000; // the longest heads-up a player believes, whatever the host says
// A host page whose heads-up ran this long past its time (a phone asleep, say) calls the move off instead
// of saying go: the players' pages stop showing a heads-up a few seconds after its time (setup.js), and a
// go after that would take them without warning, and without their choice to stay.
export const GO_LATE = 3000;
// The room only moves between games: from the waiting room, or a game's result. Both games call those
// phases this; a game without phases can move at any time.
const BETWEEN_GAMES = ['lobby', 'over'];
const betweenGames = (s) => typeof s?.phase !== 'string' || BETWEEN_GAMES.includes(s.phase);
// The votes for what's next are for a game's result: in the waiting room nobody is asked, so none are kept there.
const atResult = (s) => typeof s?.phase !== 'string' || s.phase === 'over';
// A page coming back into view pings the host and waits this long for the answer. A link that's
// alive answers in well under a second; a phone's network can take a moment to come back, and a
// wrong guess only costs a quick reconnect.
const WAKE_PING_TIMEOUT = 4000;
const TRY_GRACE = 3000; // a try to reach the host started this recently is left to finish
export const REACT_WINDOW = 4000; // the host passes on at most REACT_MAX reactions from each player in this many ms
export const REACT_MAX = 4;
// The host sends new views for at most MARK_MAX symbol changes from each player in MARK_WINDOW ms; a change
// past that still counts, and goes out with the next views (at the latest when MARK_WINDOW is up).
const MARK_WINDOW = 10000;
const MARK_MAX = 4;
// The host sends new views for at most LOOK_MAX changes in whether a player's page is in sight in LOOK_WINDOW ms
// (see Who's looking), and each page sends at most as many: someone flicking between apps changes it often.
export const LOOK_WINDOW = 10000;
export const LOOK_MAX = 4;
const VOTES_EVERY = 250; // the host sends the count of votes at most this often, however fast they come
// The host takes at most VOTE_MAX votes from each player in VOTE_WINDOW ms (more than anyone changes their
// mind), so a page sending nothing but votes can't keep everyone's count changing.
export const VOTE_WINDOW = 5000;
export const VOTE_MAX = 10;
// A page keeps its own vote this long after sending it, over the host's word for it: a count the host sent
// before the vote reached it may still be on its way.
const VOTE_SETTLE = 3000;
const GAME_PATH = /^[a-z]{1,30}\/$/; // a game's folder, as setup.js names games: 'outrank/'
const VOTES_MAX = 99; // what a page believes of one game's count, whatever the host says
const HOST_GONE_AFTER = 20000; // a host missing this long has probably closed their page
const LEAVE_WAIT = 15000; // a host leaving with nobody connected waits this long for someone to hand the game to
// After a hand-off that failed as the host left, how long Leave skips that player, and goes even if the next
// hand-off fails too (see leaveRoom).
const LEAVE_AGAIN = 120000;
const BACK_SOON = 60000; // a player who dropped this recently is likely to reconnect
const RECENT = 15000; // a player heard from this recently is a good pick to hand the game to
const TOKEN = /^[A-Za-z0-9]{8,40}$/; // a player's secret token
const UPDATED_KEY = 'gn-updated-at'; // sessionStorage: when this tab last reloaded to update, so it can't loop
const HOST_BEHIND = 'The host’s page is out of date. Ask them to reload it; you’ll join as soon as they have.';
const HOST_GONE = 'The host’s page seems to be closed. The game is saved in their browser: when they open the room again, you’ll pick up where you left off. This page keeps trying.';
const BLOCKED_HINT = 'Some office and school networks block direct connections; a phone hotspot usually works.';
const HOST_TIP = 'You’re hosting: this tab runs the game, so keep it open. To go, use Leave and the game moves to another player.';

/** @type {Handlers} */
const ui = {
  onUpdate() {}, onError() {}, onFail() {}, onRoom() {}, onLeft() {}, onGoSoon() {}, onGoOff() {}, onGo() {}, onReact() {}, onVotes() {}, onNight() {},
};

/** @type {Me | null} */
let me = null; // { cid (secret token), name, mark, room, host }
let S = null; // the full game state, on the host only
let claimed = false; // host: this browser holds the room code, so its copy of the game is the real one
let joined = false; // a player has received at least one view
/** @type {Peer | null} */
let peer = null;
/** @type {PeerDataConnection | null} */
let hostConn = null; // player → host connection
/** @type {Map<string, PeerDataConnection>} */
const conns = new Map(); // host: player id → connection
let lastHeard = 0;
let pingAt = 0;
let retryTimer = null;
let joinTries = 0;
let expiryTimer = null;
let handoff = null; // host: { id, name, leaving, n, timer } while a hand-off is under way
let checking = null; // host: { n, order, answered, again, timer } while checking who's there, before handing the game on as it leaves
let incoming = null; // player: { s, n, shift, timer } a game offered to us, until the old host says go
let newPeer = null; // player: starts a fresh PeerJS peer for this join, when the old one gave up
let gen = 0; // bumped whenever this tab starts or leaves a room; callbacks from an older attempt do nothing
let hostBehind = false; // player: the host runs older code than this page, so we wait for them to reload
let newerAt = 0; // host: when we last said a newer page couldn't join
let lastSent = { json: '', at: 0 }; // the last action sent, to drop the second click of a double click
const DOUBLE_CLICK = 600; // ms
let lastSavedAt = 0; // when this browser last noted that it's in the room (for Rejoin buttons)
const SAVE_EVERY = 60000;
let movingAt = 0; // player: when we heard the host is handing the game to someone (0: not moving)
let movingTo = ''; // … and the new host's name
let hostMissing = 0; // player: when the host's room code stopped answering (0: it answers)
let leaveWait = null; // host: { timer } while waiting for someone to hand the game to before leaving
/** @type {{ id: string, at: number }[]} */
let leaveFailed = []; // host: each hand-off to `id` that never got through as the host left, and when (see leaveRoom)
let hostTipShown = false; // host: this tab has explained that it runs the game
let attempt = 0; // player: counts tries to reach the host, so an older try's timeout does nothing
let tryingAt = 0; // player: when the latest try to reach the host started, until it opens or times out (0: none)
let wakeTimer = null; // player: waiting for the answer to the ping sent on coming back into view
let reopenHost = null; // host: opens a fresh peer for the room, when PeerJS gave up on the last one
let moveSoon = null; // host: { game, room, name, until } while the room is about to move to another game
const reactTimes = new Map(); // host: player id → when the host last passed on their reactions
const markTimes = new Map(); // host: player id → when the host last sent views for their symbol changes
let markTimer = null; // host: sends the views held back by the limit on symbol changes
const myReacts = []; // when this page last sent reactions, so it holds back the ones the host would drop
let arriving = false; // player: joining a room that moved here, and not in it yet (no view from it so far)
const votes = new Map(); // host: player id → the game they'd like next (see Votes for what's next)
const voteTimes = new Map(); // host: player id → when the host last took their votes
let votesSent = ''; // host: the votes as last sent (see votesKey)
let votesTimer = null; // host: sends the count, a moment after the votes change
let myVote = ''; // this tab's vote for the next game, sent again whenever it connects
let myVoteAt = 0; // … when this page last sent it (0: not in this page's life, as after a reload)
const myVotes = []; // when this page last sent votes, so it holds back the ones the host would drop
let elsewhere = false; // this page is out of sight just now (lookAway); kept from room to room, as the page is
let lookSent = null; // player: what the host last heard of it on this link (true: out of sight), null before the hello
const myLooks = []; // when this page last told the host, so it holds back what the host would hold back
let lookTimer = null; // player: tells the host a change held back by the limit, once it can go
const lookTimes = new Map(); // host: player id → when the host last sent views for their page going out of sight or back
let lookLater = null; // host: sends the views held back by the limit on those
const ROOM_GONE = 'That room isn’t open any more.';

const rnd = (n) => Math.floor(Math.random() * n);
const clean = (s, max) => (typeof s === 'string' ? s : '').replace(/\s+/g, ' ').trim().slice(0, max);
const has = (o, k) => !!o && Object.hasOwn(o, k);
/** Puts a player's symbol on their record, or takes it off: only one the site offers is kept (profile.js). */
const setMark = (p, mark) => {
  const m = cleanMark(mark);
  if (m) p.mark = m;
  else delete p.mark;
};
// PeerJS won't send a message of MSG_LIMIT bytes or more on these (JSON) connections: it fires an error
// event, and the message is lost. A room's whole game, sent on a hand-off, or a long view can be bigger, so
// a big message goes in parts ({ t: 'part', k, i, n, d }: part i of n of message k, d a slice of its JSON)
// and the other end joins them (joinPart). Each part holds at most PART_CHARS characters, which come to at
// most 3 bytes each once encoded and quoted again: well under the limit.
const MSG_LIMIT = 16300;
const PART_CHARS = 4000;
const PARTS_MAX = 256; // a megabyte: far more than any game needs, and a cap on what a page will keep
// Only actions go from a player to the host in parts, and an action is a few hundred characters at most, so
// the host keeps far fewer parts of a player's message: a page sending nonsense can't make it hold much.
const PARTS_FROM_PLAYER = 8;
let partsSent = 0;

/**
 * Sends a message, in parts if it's too big for one. Throws if the connection is broken, or if the message
 * is too big even for PARTS_MAX parts (the other end wouldn't keep it), so a caller with a way to fail
 * (a hand-off) takes it. Exported for the tests.
 * @param {PeerDataConnection} c @param {PlayerMsg | HostMsg} m
 */
export function deliver(c, m) {
  const text = JSON.stringify(m);
  const big = text.length * 3 >= MSG_LIMIT - 200 && new TextEncoder().encode(text).byteLength >= MSG_LIMIT - 200;
  if (!big) return c.send(m);
  const n = Math.ceil(text.length / PART_CHARS);
  if (n > PARTS_MAX) throw new Error('too big to send');
  const k = ++partsSent;
  for (let i = 0; i < n; i++) c.send({ t: 'part', k, i, n, d: text.slice(i * PART_CHARS, (i + 1) * PART_CHARS) });
}

/**
 * Keeps one part of a message that came in parts. Returns the whole message once its last part is in,
 * otherwise null. Parts arrive in order on a connection, so a part of another message means the one before
 * was cut short: it's dropped. A message in more than `most` parts is dropped too.
 * @param {PeerDataConnection} c @param {import('./types').PartMsg} m @param {number} [most]
 * @returns {any} the message, checked like any other by whoever handles it, or null
 */
function joinPart(c, m, most = PARTS_MAX) {
  const { k, i, n, d } = m;
  if (!Number.isInteger(n) || n < 2 || n > most || !Number.isInteger(i) || i < 0 || i >= n) return null;
  if (typeof d !== 'string' || d.length > PART_CHARS) return null;
  if (!c.parts || c.parts.k !== k || c.parts.n !== n) c.parts = { k, n, got: new Array(n), count: 0 };
  const P = c.parts;
  if (P.got[i] === undefined) {
    P.got[i] = d;
    P.count++;
  }
  if (P.count < n) return null;
  c.parts = null;
  try {
    return JSON.parse(P.got.join(''));
  } catch {
    return null;
  }
}

/** @type {(c: PeerDataConnection, m: PlayerMsg | HostMsg) => void} */
const tell = (c, m) => {
  try {
    deliver(c, m);
  } catch {
    // a broken connection is cleaned up by its close event or the heartbeat
  }
};
const shut = (c, after = 0) => {
  const go = () => {
    try {
      c.close();
    } catch {
      // ignore
    }
  };
  if (after) setTimeout(go, after);
  else go();
};

/**
 * Sets up networking for one game: init({ game, idPrefix, keys, onUpdate, onError, … }).
 * @param {{ game: GameModule<any, any>, idPrefix: string, keys: Keys } & Partial<Handlers>} options
 */
export function init({ game, idPrefix, keys, ...handlers }) {
  G = game;
  PREFIX = idPrefix;
  KEYS = keys;
  Object.assign(ui, handlers);
  const t = setInterval(heartbeat, HEARTBEAT_EVERY);
  t?.unref?.(); // lets the Node tests exit
  // a host's page going (closed or reloaded): the time it went is when the game's clocks stop (see host)
  globalThis.addEventListener?.('pagehide', () => me?.host && S && claimed && !handoff && noteOpen());
}

export const hasPeerLibrary = () => typeof Peer !== 'undefined';
export const newRoomCode = () => Array.from({ length: 5 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ'[rnd(23)]).join('');
export function newPlayerId() {
  try {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 20);
  } catch {
    return (Math.random().toString(36).slice(2) + Date.now().toString(36)).slice(0, 20);
  }
}

const status = (text) => ui.onUpdate({ status: text });
function rememberMe() {
  save(session, KEYS.me, me);
  noteRoom();
  save(local, KEYS.name, me.name);
}
/**
 * Notes the room this browser is in, and when, so Rejoin buttons can offer it (see recentRoom in storage.js),
 * and who this tab is in it, so the tab can come back to it as the same player (notePlace in storage.js).
 */
function noteRoom() {
  lastSavedAt = Date.now();
  save(local, KEYS.last, { ...me, at: lastSavedAt });
  notePlace(KEYS, me, lastSavedAt);
}
function reconnectPeer() {
  try {
    if (peer && !peer.destroyed && peer.disconnected) peer.reconnect();
  } catch {
    // the next heartbeat or error handler tries again
  }
}

/** Stops whatever this tab was doing in a room, without forgetting it. */
function teardown() {
  gen++;
  clearTimeout(retryTimer);
  clearTimeout(expiryTimer);
  clearTimeout(wakeTimer);
  if (handoff) clearTimeout(handoff.timer);
  if (checking) clearTimeout(checking.timer);
  if (incoming) clearTimeout(incoming.timer);
  if (leaveWait) clearTimeout(leaveWait.timer);
  handoff = null;
  checking = null;
  incoming = null;
  leaveWait = null;
  leaveFailed = [];
  moveSoon = null;
  reopenHost = null;
  tryingAt = 0;
  arriving = false;
  reactTimes.clear();
  markTimes.clear();
  clearTimeout(markTimer);
  markTimer = null;
  lookTimes.clear();
  clearTimeout(lookLater);
  lookLater = null;
  clearTimeout(lookTimer);
  lookTimer = null;
  lookSent = null;
  myLooks.length = 0; // a host this page connects to from here on hasn't counted them
  votes.clear();
  voteTimes.clear();
  myVotes.length = 0; // a host this page connects to from here on hasn't counted them (its own start afresh too)
  clearTimeout(votesTimer);
  votesTimer = null;
  votesSent = votesKey();
  try {
    if (peer) peer.destroy();
  } catch {
    // ignore
  }
  peer = null;
  newPeer = null;
  hostConn = null;
  conns.clear();
  S = null;
  claimed = false;
  joined = false;
}

// ---------------------------------------------------------------- host

/** The host's own public id. */
const myId = () => (S && me && has(S.secrets, me.cid) ? S.secrets[me.cid] : null);

/**
 * Opens a room. With resume, reloads the saved game for that code and
 * reclaims the code. `given` is a game handed over by the previous host.
 */
export function host(player, room, resume, given = null) {
  teardown();
  const g = gen;
  me = player;
  S = given ? normalize(given) : null;
  if (resume && !S) {
    const saved = load(local, KEYS.host(room));
    if (saved && saved.v === G.STATE_VERSION && saved.room === room) {
      S = normalize(saved);
      // Nobody could play while the room was closed, so its clocks stood still: a turn's time left is as it was.
      const openAt = Number(load(local, KEYS.hostOpen(room)));
      const closedFor = openAt > 0 ? Date.now() - openAt : 0;
      if (closedFor > 0) shiftTimes(S, closedFor);
    }
  }
  if (S && !S.secrets) {
    // saved before players had secret tokens: their old ids stand in for both
    S.secrets = {};
    for (const id of Object.keys(S.players)) if (TOKEN.test(id)) S.secrets[id] = id;
  }
  if (!S) {
    removeAllStartingWith(local, KEYS.hostPrefix); // drop older saved games
    const id = newPlayerId();
    S = G.newGame(room, id);
    S.secrets = { [me.cid]: id };
  }
  if (!myId()) S.secrets[me.cid] = newPlayerId();
  const id = myId();
  S.host = id;
  if (!has(S.players, id)) G.addPlayer(S, id, me.name);
  setMark(S.players[id], me.mark);
  const now = Date.now();
  for (const pid of Object.keys(S.players)) {
    // everyone else reconnects on their own
    const p = S.players[pid];
    if (p.bot) continue; // played by the game itself, so always here
    p.online = pid === id;
    if (pid !== id && p.offlineAt == null) p.offlineAt = now;
    if (pid === id) delete p.offlineAt;
    delete p.elsewhere; // each page says again as it connects (see Who's looking)
  }
  if (elsewhere) S.players[id].elsewhere = true;
  me.room = S.room;
  me.host = true;
  rememberMe();
  ui.onRoom(S.room);
  status('Opening your room…');
  commit();
  ui.onNight(standingsOf(S.night));
  if (myVote) castVote(id, myVote); // this page's vote from before (a hand-off brought the game here)
  // A host that's new starts with no votes but its own: this page shows that now, not the count from before,
  // and each player gets it as they connect (hello).
  votesSent = votesKey();
  showVotes(voteCount());

  let tries = 0;
  const open = () => {
    if (g !== gen) return; // left, or started something else, while waiting to retry
    const p = (peer = new Peer(PREFIX + S.room.toLowerCase(), PEER_OPTIONS));
    p.on('open', () => {
      if (g !== gen || p !== peer) return;
      claimed = true;
      status('');
      commit(); // saves the game now that this browser holds the code
    });
    p.on('connection', (c) => {
      c.on('data', (m) => g === gen && onHostMessage(c, m));
      c.on('close', () => g === gen && dropConnection(c));
      c.on('error', () => g === gen && dropConnection(c));
    });
    p.on('disconnected', () => {
      if (g === gen && p === peer && !p.destroyed) {
        status('Lost the connection service. Reconnecting…');
        setTimeout(() => g === gen && reconnectPeer(), 2000);
      }
    });
    p.on('error', (e) => {
      if (g !== gen || p !== peer) return;
      // Each wait to open the room again goes in retryTimer (a host has no other use for it), so coming
      // back into view (checkConnection) can open it at once without a second peer racing the first.
      clearTimeout(retryTimer);
      if (e.type === 'unavailable-id') {
        p.destroy();
        if (resume && tries < RECLAIM_TRIES) {
          // after a reload or a hand-off the old connection can hold the code for a moment: try often at first
          status('Reclaiming your room code…');
          retryTimer = setTimeout(open, tries++ < RECLAIM_FAST_TRIES ? RECLAIM_FAST : RECLAIM_SLOW);
        } else if (!resume) {
          // someone else has this code: pick another
          S.room = newRoomCode();
          me.room = S.room;
          rememberMe();
          ui.onRoom(S.room);
          commit();
          retryTimer = setTimeout(open, 200);
        } else status('This room is open in another tab or browser. Leave and rejoin it there, or create a new room.');
      } else if (SIGNAL_ERRORS.includes(e.type)) {
        status('Can’t reach the connection service. Retrying…');
        // PeerJS gives up on a peer that couldn't sign in (it reports the error, then destroys it): start a new one
        retryTimer = setTimeout(() => g === gen && p === peer && p.destroyed && open(), 4000);
      } else console.warn('peer error', e.type, e);
    });
  };
  reopenHost = () => {
    if (g !== gen) return;
    clearTimeout(retryTimer);
    open();
  };
  open();
}

/**
 * A saved or handed-over game, as the game reads it, with the night's standings checked (and dropped if
 * they're another night's): they're net.js's part of the state, which the game's normalizeState needn't know.
 */
function normalize(s) {
  const night = cleanNight(s.night);
  const out = G.normalizeState(s);
  out.night = night;
  return out;
}

/** Host: notes that this page has the room open now (see host: a closed room's clocks stand still). */
function noteOpen() {
  save(local, KEYS.hostOpen(S.room), Date.now());
}

/**
 * Moves a game's timestamps on by `ms`: onto this browser's clock, for a game handed over from another,
 * or past the time a room was closed, for one reopened.
 */
function shiftTimes(s, ms) {
  for (const id of Object.keys(s.players)) if (s.players[id].offlineAt) s.players[id].offlineAt += ms;
  G.shiftClock?.(s, ms);
}

/** Saves the game and sends everyone their view. Call after every change. */
function commit() {
  if (!S || handoff?.going) return; // the game is the new host's now: their copy is the one that counts
  // Until this browser holds the room code, another tab may be running this
  // game, so don't overwrite its save.
  if (claimed) {
    save(local, KEYS.host(S.room), S);
    noteOpen();
  }
  for (const [id, c] of conns) if (c.open) tell(c, { t: 'state', v: G.viewFor(S, id), b: BUILD });
  ui.onUpdate({ view: G.viewFor(S, myId()) });
  scheduleExpiry();
  if (moveSoon && !betweenGames(S)) {
    // a game started during the heads-up (Start, or a rematch): everyone stays to play it
    callOffMove();
    ui.onGoOff();
  }
  if (!S) return; // the page left the room as it drew the view
  if (!atResult(S)) {
    // the room left the result (a new game, or the waiting room): the next "what next?" starts afresh
    votes.clear();
    myVote = '';
  }
  if (votesKey() !== votesSent) sendVotesSoon(); // someone with a vote came or went, say
}

/** When the round timer is running, enforce it when it runs out. */
function scheduleExpiry() {
  clearTimeout(expiryTimer);
  if (!S || !S.deadline || !G.expire) return;
  const g = gen;
  expiryTimer = setTimeout(() => {
    if (g !== gen || !S || handoff) return;
    if (G.expire(S, Date.now())) commit();
    else scheduleExpiry();
  }, Math.max(0, S.deadline - Date.now()) + TIMER_GRACE);
}

/** Applies an action without letting a malformed one break the host. */
function apply(id, a) {
  try {
    return G.act(S, id, a);
  } catch (e) {
    console.warn('action failed', e);
    return 'That didn’t work.';
  }
}

/** @param {PeerDataConnection} c @param {PlayerMsg} m */
function onHostMessage(c, m) {
  if (!S || !m || typeof m !== 'object') return;
  // a hello is small enough to come whole: until it has, nothing in parts is kept (see PARTS_FROM_PLAYER)
  if (m.t === 'part') m = c.cid ? joinPart(c, m, PARTS_FROM_PLAYER) : null;
  if (!m || typeof m !== 'object' || m.t === 'part') return;
  if (m.t === 'hello') return hello(c, m);

  const id = c.cid;
  if (!id || conns.get(id) !== c) return; // not introduced yet, or replaced
  c.seen = Date.now();
  if (m.t === 'ping') return tell(c, { t: 'pong' });
  if (m.t === 'pong') return heardBack(id, m.n);
  if (m.t === 'handoff-ok') {
    if (handoff && handoff.id === id && m.n === handoff.n && !handoff.going) {
      clearTimeout(handoff.timer);
      handoff.going = true;
      tell(c, { t: 'handoff-go', n: m.n });
      // everyone else: look for the new host straight away
      for (const other of conns.values()) if (other !== c) tell(other, { t: 'moving', name: handoff.name });
      setTimeout(finishHandoff, 400); // lets the go message leave before the connections close
    } else tell(c, { t: 'handoff-cancel', n: m.n }); // too late: this hand-off was called off
    return;
  }
  if (m.t === 'bye') {
    conns.delete(id);
    shut(c, 300);
    if (has(S.players, id)) {
      markLeft(S, id);
      commit();
    }
    return;
  }
  if (m.t === 'mark') {
    // While a hand-off is under way the new host already has the game: the player's next hello carries it
    // there. It still goes on the record here, which counts if the hand-off fails (abortHandoff sends it).
    if (!changeMark(id, m.mark) || handoff) return;
    if (allowed(markTimes, id, Date.now(), MARK_MAX, MARK_WINDOW)) commit();
    else if (!markTimer) {
      // too many at once: the change is on their record, and goes out a little later, with any others
      const g = gen;
      markTimer = setTimeout(() => {
        markTimer = null;
        if (g === gen && S && !handoff) commit();
      }, MARK_WINDOW);
    }
    return;
  }
  if (m.t === 'react') return passOnReaction(id, m.e);
  if (m.t === 'elsewhere') return setLook(id, m.on === true);
  if (m.t === 'vote') return allowed(voteTimes, id, Date.now(), VOTE_MAX, VOTE_WINDOW) && castVote(id, m.g);
  if (m.t === 'act') {
    if (handoff) return tell(c, { t: 'err', msg: 'The host is changing. Try again in a moment.' });
    if (!has(S.players, id)) return tell(c, { t: 'kicked' });
    const err = apply(id, m.a);
    if (err) tell(c, { t: 'err', msg: err });
    else afterAction(m.a);
  }
}

/** A player introduces themselves with their secret token. */
function hello(c, m) {
  if (handoff) return shut(c); // they'll retry and find the new host
  if (c.cid) return; // one player per connection
  const b = Number.isInteger(m.b) ? m.b : 1; // pages from before build numbers send none
  if (b !== BUILD) {
    if (b < BUILD) {
      // pages from before 'outdated' existed only understand an error
      if (!Number.isInteger(m.b)) tell(c, { t: 'err', msg: 'This page is out of date. Reload it to join the game.' });
      tell(c, { t: 'outdated', who: 'you' });
    } else {
      tell(c, { t: 'outdated', who: 'host' });
      if (Date.now() - newerAt > 30000) {
        newerAt = Date.now();
        ui.onError('Someone on a newer version of the game is trying to join. Reload this page to update: the game carries on where it left off.');
      }
    }
    return shut(c, 300);
  }
  const token = typeof m.cid === 'string' && TOKEN.test(m.cid) ? m.cid : null;
  if (!token || token === me.cid) return shut(c);
  let id = has(S.secrets, token) ? S.secrets[token] : null;
  if (id && !has(S.players, id)) {
    // the host removed this player: don't let them back in
    tell(c, { t: 'kicked' });
    return shut(c, 300);
  }
  if (!id) {
    if (Object.keys(S.players).length >= G.MAX_PLAYERS && !makeRoom()) {
      tell(c, { t: 'full' });
      return shut(c, 300);
    }
    id = newPlayerId();
    S.secrets[token] = id;
    G.addPlayer(S, id, clean(m.name, 20));
    if (!hostTipShown) {
      hostTipShown = true;
      ui.onError(HOST_TIP);
    }
  } else {
    const name = clean(m.name, 20);
    if (name) S.players[id].name = name;
  }
  setMark(S.players[id], m.mark); // a player coming back may have picked another symbol, or none
  if (m.elsewhere === true) S.players[id].elsewhere = true; // connecting with the page out of sight (see Who's looking)
  else delete S.players[id].elsewhere;
  const old = conns.get(id);
  if (old && old !== c) {
    // the same player connected again (a reload, or the same room in another tab): keep the newest
    tell(old, { t: 'replaced' });
    shut(old, 300);
  }
  c.cid = id;
  c.seen = Date.now();
  conns.set(id, c);
  S.players[id].online = true;
  delete S.players[id].offlineAt;
  commit();
  // arriving while the room is about to move: the same heads-up as everyone, with the time that's left
  if (moveSoon) tell(c, { t: 'go-soon', game: moveSoon.game, room: moveSoon.room, name: moveSoon.name, wait: Math.max(0, moveSoon.until - Date.now()) });
  // what's next, and the night so far, as everyone else has them; the votes even when there are none, so a
  // page that showed a count from before (a hand-off, a reload of this page) shows this one
  tell(c, { t: 'votes', v: voteCount(), mine: votes.get(id) || '' });
  if (standingsOf(S.night)) tell(c, { t: 'night', n: standingsOf(S.night) });
  if (leaveWait) handOff(id, true); // we were only waiting for someone to take the game
}

/** Puts a symbol on a player's record (see setMark). Returns whether it changed. */
function changeMark(id, mark) {
  if (!S || !has(S.players, id)) return false;
  const before = S.players[id].mark || '';
  setMark(S.players[id], mark);
  return (S.players[id].mark || '') !== before;
}

/** Whether one more from this player may go out now: at most `max` in `windowMs` ms. `times` keeps count, by player id. */
function allowed(times, id, now, max, windowMs) {
  const recent = (times.get(id) || []).filter((t) => now - t < windowMs);
  const ok = recent.length < max;
  if (ok) recent.push(now);
  times.set(id, recent);
  return ok;
}
const reactionAllowed = (id, now) => allowed(reactTimes, id, now, REACT_MAX, REACT_WINDOW);

/**
 * Host: a player's page went out of sight (out: true) or came back (see Who's looking). It goes on their
 * record, and everyone gets new views, for at most LOOK_MAX changes from each player in LOOK_WINDOW ms; past
 * that, it goes out with the next views. While a hand-off is under way the new host has the game already:
 * the player's next hello carries it there. It still goes on the record here, without new views, since a
 * hand-off that fails leaves the game here, and sends everyone views then (abortHandoff).
 */
function setLook(id, out) {
  if (!S || !has(S.players, id) || !S.players[id].online || !!S.players[id].elsewhere === out) return;
  if (out) S.players[id].elsewhere = true;
  else delete S.players[id].elsewhere;
  if (handoff) return;
  if (allowed(lookTimes, id, Date.now(), LOOK_MAX, LOOK_WINDOW)) commit();
  else if (!lookLater) {
    const g = gen;
    lookLater = setTimeout(() => {
      lookLater = null;
      if (g === gen && S && !handoff) commit();
    }, LOOK_WINDOW);
  }
}

/** A player gone offline: whether their page was in sight no longer means anything. */
const notHere = (p) => {
  p.online = false;
  delete p.elsewhere;
};

/** Host: sends a player's reaction to everyone in the room, this page included. Nothing of it is kept. */
function passOnReaction(id, e) {
  if (!S || handoff || !has(S.players, id) || !isReaction(e) || !reactionAllowed(id, Date.now())) return;
  const { name } = S.players[id];
  const mark = cleanMark(S.players[id].mark);
  for (const c of conns.values()) if (c.open) tell(c, { t: 'react', e, from: id, name, mark });
  ui.onReact({ e, from: id, name, mark });
}

// ---------------------------------------------------------------- votes for what's next, and the night's standings

/** Host: notes a player's vote for the next game (see Votes for what's next): a game's folder, or anything else to take it back. */
function castVote(id, g) {
  if (!S || handoff || !atResult(S) || !has(S.players, id)) return;
  if (typeof g === 'string' && GAME_PATH.test(g)) votes.set(id, g);
  else votes.delete(id);
  sendVotesSoon();
}

/**
 * Host: the votes as they stand, as one string, to tell whether there's news to send: the count, and each
 * player's own vote, since a player is told theirs (an offline player's vote can go without the count changing).
 */
const votesKey = () => JSON.stringify([voteCount(), [...votes].sort((a, b) => (a[0] < b[0] ? -1 : 1))]);

/** Host: shows this page the count, and its own vote (which then goes along if this page hands the game on). */
function showVotes(count) {
  myVote = votes.get(myId()) || '';
  ui.onVotes(count, myVote);
}

/** Host: the votes of the players online, counted for each game, in the order of the games' names. */
function voteCount() {
  /** @type {Record<string, number>} */
  const count = {};
  for (const [id, g] of [...votes].sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))) {
    if (S?.players[id]?.online) count[g] = (count[g] || 0) + 1;
  }
  return count;
}

/** Host: sends everyone the count of votes, and their own vote, in a moment, with any others that come in meanwhile. */
function sendVotesSoon() {
  if (votesTimer) return;
  const g = gen;
  votesTimer = setTimeout(() => {
    votesTimer = null;
    if (g !== gen || !S || handoff) return;
    const key = votesKey();
    if (key === votesSent) return;
    votesSent = key;
    const count = voteCount();
    for (const [id, c] of conns) if (c.open) tell(c, { t: 'votes', v: count, mine: votes.get(id) || '' });
    showVotes(count);
  }, VOTES_EVERY);
}

/**
 * Says which game this player would like to play next (see Votes for what's next): `game` is its folder,
 * or '' to take the vote back. The page sends it again whenever it connects, until it's taken back.
 * The host takes only VOTE_MAX in VOTE_WINDOW ms from each player, so past that this page sends nothing,
 * and says how many ms until another can go (0 when this one went).
 */
export function vote(game) {
  if (!me) return 0;
  const now = Date.now();
  while (myVotes.length && now - myVotes[0] >= VOTE_WINDOW) myVotes.shift();
  if (myVotes.length >= VOTE_MAX) return myVotes[0] + VOTE_WINDOW - now;
  myVotes.push(now);
  myVote = typeof game === 'string' && GAME_PATH.test(game) ? game : '';
  myVoteAt = now;
  if (me.host) castVote(myId(), myVote);
  else if (hostConn && hostConn.open) tell(hostConn, { t: 'vote', g: myVote });
  return 0;
}

/**
 * The vote this page sends when it connects: its own, or its taking one back while it was away. Null for nothing to send.
 * @returns {PlayerMsg | null}
 */
function voteToResend() {
  if (!myVote && !myVoteAt) return null; // none in this page's life (a reload): the host's word for it stands
  myVoteAt = Date.now();
  myVotes.push(myVoteAt); // the host counts it as one of this player's (see vote)
  return { t: 'vote', g: myVote };
}

/** Player: a count of votes from the host, with this page's own vote as the host has it. */
function votesFromHost(m) {
  // a vote sent a moment ago may not be in this count yet: this page's own stands until the host has had time to hear it
  if (Date.now() - myVoteAt > VOTE_SETTLE) myVote = typeof m.mine === 'string' && GAME_PATH.test(m.mine) ? m.mine : '';
  ui.onVotes(cleanVotes(m.v), myVote);
}

/** Host: saves the night's standings with the game and sends them to everyone, this page included. */
function shareNight() {
  if (claimed) save(local, KEYS.host(S.room), S); // until then, another tab may hold the room (see commit)
  const n = standingsOf(S.night);
  for (const c of conns.values()) if (c.open) tell(c, { t: 'night', n });
  ui.onNight(n);
}

/**
 * Host: adds a finished game to the night's standings (records.js's result, as the page notes it), unless
 * it's a game against the practice bot or one counted already. Returns whether it was added.
 * @param {import('./records.js').Result} r
 */
export function addResult(r) {
  if (!me || !me.host || !S || handoff) return false;
  const next = addToNight(S.night, r, Date.now());
  if (!next) return false;
  S.night = next;
  shareNight();
  return true;
}

/** Host: the night's standings as this page keeps them, to take along when the room moves (setup.js), or null. */
export const nightToCarry = () => (me && me.host && S && S.night) || null;

/**
 * Host: puts in this room the night's standings brought from the room the players came from (setup.js,
 * when the room moved here). A room reopened from earlier tonight has a table of its own: the two are
 * merged game by game (mergeNights in night.js), so a game in either is in the standings once.
 */
export function carryNight(night) {
  if (!cleanNight(night) || !me || !me.host || !S || handoff) return;
  S.night = mergeNights(S.night, night);
  shareNight();
}

// What the host is told when a join or an undo didn't take. Only a join in the table dated as far ahead as one
// can be (JOIN_AHEAD in night.js), which only a changed host's page would make, comes after one made just now;
// a moment later, it doesn't.
const NIGHT_AGAIN = 'That didn’t go through just now. Try again in a moment.';

/** Host: why the night's standings can't change just now (a hand-off under way, say), or '' if they can. */
function nightLocked() {
  if (!me || !me.host || !S) return 'Only the host can change tonight’s standings.';
  if (handoff) return 'The host is changing. Try again in a moment.';
  return S.night ? '' : 'There’s no game in tonight’s standings yet.';
}

/**
 * Host: counts one name in the night's standings as another from now on, for the whole room (joinNames in
 * night.js checks they're two names in the table that never played in the same game). Returns '' when
 * done, or what to tell the host.
 */
export function joinNightNames(name, as) {
  const locked = nightLocked();
  if (locked) return locked;
  const next = joinNames(S.night, name, as, Date.now());
  if (typeof next === 'string') return next;
  if (nameKey(countsAs(next, name)) !== nameKey(countsAs(next, as))) return NIGHT_AGAIN; // only done once it is
  S.night = next;
  shareNight();
  return '';
}

/** Host: makes a name joined to another in the night's standings a person of their own again. Returns '' when done, or what to tell the host. */
export function unjoinNightName(name) {
  const locked = nightLocked();
  if (locked) return locked;
  const next = unjoinName(S.night, name, Date.now());
  if (!next) return `${name} doesn’t count as anyone else.`;
  if (nameKey(countsAs(next, name)) !== nameKey(name)) return NIGHT_AGAIN; // only done once it is
  S.night = next;
  shareNight();
  return '';
}

/** Takes a player out of the room. Their token goes too: if they come back, they're someone new. */
function dropPlayer(state, id) {
  delete state.players[id];
  for (const t of Object.keys(state.secrets || {})) if (state.secrets[t] === id) delete state.secrets[t];
}

/**
 * A player left on purpose. Someone the game doesn't need (see removable) is
 * dropped from the room, so people coming and going don't pile up; anyone
 * else keeps their place, marked as left, so it's free to take at once.
 */
function markLeft(state, id) {
  if (!has(state.players, id)) return;
  if (G.removable?.(state, id)) return dropPlayer(state, id);
  notHere(state.players[id]);
  state.players[id].offlineAt = 0;
}

/** The room is full: drop someone who left and isn't needed, if the game allows it. */
function makeRoom() {
  if (!G.removable) return false;
  const gone = Object.keys(S.players)
    .filter((id) => id !== S.host && !S.players[id].online && G.removable(S, id))
    .sort((a, b) => (S.players[a].offlineAt ?? 0) - (S.players[b].offlineAt ?? 0))[0];
  if (!gone) return false;
  dropPlayer(S, gone);
  return true;
}

function afterAction(a) {
  if (a && a.type === 'kick') {
    const id = String(a.id);
    const c = conns.get(id);
    if (c) {
      tell(c, { t: 'kicked' });
      conns.delete(id);
      shut(c, 300);
    }
  }
  commit();
}

function dropConnection(c) {
  if (c.cid && conns.get(c.cid) === c) {
    conns.delete(c.cid);
    if (S && has(S.players, c.cid)) {
      notHere(S.players[c.cid]);
      S.players[c.cid].offlineAt = c.seen || Date.now(); // gone since we last heard from them
      commit();
    }
  }
}

/**
 * Host: moves the game to another player's browser. With `leaving`, this
 * browser leaves the room afterwards; otherwise it rejoins as a player.
 * `again`: the host is leaving after a hand-off that failed, so if this one
 * fails too, the host goes without handing the game on (see leaveRoom).
 */
export function handOff(id, leaving = false, again = false) {
  if (!me || !me.host || !S || handoff) return;
  if (checking) return ui.onError('Still finding someone to hand the game to…');
  const c = conns.get(id);
  if (!c || !c.open) return ui.onError('That player isn’t connected right now.');
  const err = apply(myId(), { type: 'handoff', id });
  if (err) return ui.onError(err);
  if (moveSoon) {
    // the room was about to move with this host: it stays, with the new one
    callOffMove();
    ui.onGoOff();
  }
  const name = S.players[id].name;
  if (leaveWait) clearTimeout(leaveWait.timer);
  leaveWait = null;
  const n = newPlayerId(); // ties the answers to this hand-off
  clearTimeout(expiryTimer); // the new host runs the clock from here
  handoff = { id, name, leaving, again: leaving && again, n, timer: setTimeout(abortHandoff, HANDOFF_TIMEOUT) };
  status(`Handing the game to ${name}…`);
  // Leaving for good: hand the game over with this player already gone, so their seat is free at once.
  let s = S;
  if (leaving) {
    s = JSON.parse(JSON.stringify(S));
    markLeft(s, myId());
  }
  try {
    deliver(c, { t: 'handoff', s, n, at: Date.now(), b: BUILD });
  } catch {
    abortHandoff();
  }
}

function abortHandoff() {
  if (!handoff || !S || handoff.going) return;
  clearTimeout(handoff.timer);
  const { id, name, n, leaving, again } = handoff;
  handoff = null;
  const c = conns.get(id);
  if (c) tell(c, { t: 'handoff-cancel', n });
  S.host = myId();
  status('');
  commit(); // with whatever changed meanwhile (a symbol, a page out of sight), which waited for this
  if (!leaving) return ui.onError(`Couldn’t reach ${name}. You’re still the host.`);
  if (again) {
    // The second in a row: the host has asked twice to go, so they go. (A player who had the game and whose
    // answer went astray still takes it over once this page lets go of the room code: see takeOver.)
    leave();
    return ui.onError(`Couldn’t hand the game to ${name} either, so you left anyway.`);
  }
  // the host wanted to go: the next Leave tries someone not tried yet, or goes without handing the game on
  leaveFailed.push({ id, at: Date.now() });
  ui.onError(`Couldn’t hand the game to ${name}, so you’re still the host. Leave again to go anyway.`);
}

/** The new host has the game: let go of the room code so they can claim it. */
function finishHandoff() {
  if (!handoff || !S) return;
  const { name, leaving } = handoff;
  const player = { cid: me.cid, name: me.name, mark: me.mark, room: null, host: false };
  const room = S.room;
  for (const c of conns.values()) shut(c);
  teardown();
  if (leaving) {
    leave();
    ui.onError(`${name} is hosting the game now.`);
  } else {
    me = player;
    me.room = room;
    movingAt = Date.now();
    movingTo = name;
    status(`${name} is hosting now. Reconnecting…`);
    ui.onError(`${name} is hosting the game now.`);
    const g = gen;
    setTimeout(() => g === gen && join(player, room, true), 300);
  }
}

/** Players other than the host who dropped moments ago, and are likely to reconnect (after a hand-off or a reload). */
function backSoon(now = Date.now()) {
  const self = myId();
  return Object.keys(S.players).filter((id) => {
    const p = S.players[id];
    return id !== self && !p.bot && !p.online && p.offlineAt > 0 && now - p.offlineAt < BACK_SOON;
  });
}

/**
 * Leaves the room. A host with someone online to take over hands the game to
 * them first, after checking who answers (checkThenHandOff); with nobody
 * connected yet but someone likely to reconnect, the host waits up to
 * LEAVE_WAIT for them. Leave again to go at once. After a hand-off that
 * failed, Leave again tries someone not tried yet, and goes whether or not
 * that works; with nobody else to try, it goes at once. While a hand-off (or
 * the check before it) is under way, Leave waits for it.
 */
export function leaveRoom() {
  if (me && me.host && S && checking) {
    ui.onError('Still finding someone to hand the game to…');
    return;
  }
  if (me && me.host && S && handoff) {
    // Going now would close the room while the player it's going to may be about to take it, or think they
    // have. Once it's going, a host who's leaving goes as soon as it's done.
    if (!handoff.going || !handoff.leaving) ui.onError(`Still handing the game to ${handoff.name}…`);
    return;
  }
  if (me && me.host && S && !leaveWait) {
    const now = Date.now();
    const self = myId();
    // after hand-offs that never got through (in the last LEAVE_AGAIN ms), not those players again
    leaveFailed = leaveFailed.filter((f) => now - f.at < LEAVE_AGAIN);
    const failed = new Set(leaveFailed.map((f) => f.id));
    // Those looking at the page first, the most recently heard from first among them: a page out of sight
    // (see Who's looking) may still answer the check until the phone puts it to sleep, but its player isn't
    // there to carry on with the game.
    const away = (id) => (S.players[id].elsewhere ? 1 : 0);
    const ready = Object.keys(S.players)
      .filter((id) => id !== self && !failed.has(id) && S.players[id].online && conns.get(id)?.open)
      .sort((a, b) => away(a) - away(b) || (conns.get(b).seen || 0) - (conns.get(a).seen || 0));
    const next = ready.find((id) => now - (conns.get(id).seen || 0) < RECENT) || ready[0];
    if (next) return checkThenHandOff([next, ...ready.filter((id) => id !== next)], failed.size > 0);
    if (!failed.size && backSoon(now).length) {
      const g = gen;
      leaveWait = { timer: setTimeout(() => g === gen && leave(), LEAVE_WAIT) };
      status('Waiting for another player to reconnect, so the game can carry on without you. Leave again to go now.');
      return;
    }
  }
  leave();
}

/**
 * Host, leaving: asks each player it could hand the game to whether they're there ('ping'), and hands it to
 * the first in `order` who answers ('pong'), skipping anyone who hasn't within CHECK_WAIT ms (a phone asleep,
 * a link gone quiet). If nobody answers, it tries the first anyway, as before the check: then the hand-off's
 * own HANDOFF_TIMEOUT is the last resort. `again`: as for handOff.
 * @param {string[]} order the players to try, the best first
 */
function checkThenHandOff(order, again) {
  const g = gen;
  const n = newPlayerId(); // ties the answers to this check
  checking = { n, order, answered: new Set(), again, timer: setTimeout(() => g === gen && pickChecked(true), CHECK_WAIT) };
  status('Handing the game on…');
  if (moveSoon) {
    // the room was about to move with this host, who's going: it stays, with whoever takes the game (as in
    // handOff, but now, so the heads-up can't run out and take everyone while the check is on)
    callOffMove();
    ui.onGoOff();
  }
  for (const id of order) {
    const c = conns.get(id);
    if (c?.open) tell(c, { t: 'ping', n });
  }
}

/** Host: a player answered the check before handing the game on. */
function heardBack(id, n) {
  if (!checking || n !== checking.n || !checking.order.includes(id)) return;
  checking.answered.add(id);
  pickChecked(false);
}

/**
 * Host: hands the game on to the first player in the check's order who answered, as soon as everyone ahead
 * of them has answered or had their time (`timeUp`: everyone has). With nobody answering, the first who's
 * still connected; with nobody connected any more, Leave starts again (it may wait for someone, or go).
 */
function pickChecked(timeUp) {
  if (!checking || !S || !me) return;
  const { order, answered, again } = checking;
  const live = order.filter((id) => conns.get(id)?.open && S.players[id]?.online);
  let pick = null;
  for (const id of live) {
    if (answered.has(id)) {
      pick = id;
      break;
    }
    if (!timeUp) return; // they may still answer
  }
  clearTimeout(checking.timer);
  checking = null;
  status('');
  if (pick || live.length) return handOff(pick || live[0], true, again);
  leaveRoom();
}

/** Whether this tab is hosting a game that others are playing (or are about to reconnect to): closing it would stop their game. */
export const hostingForOthers = () =>
  !!(me && me.host && S && (backSoon().length || Object.keys(S.players).some((id) => id !== myId() && S.players[id].online && !S.players[id].bot)));

/**
 * Host: tells everyone connected that the room is moving to `room` in another game (`game` is its
 * folder, e.g. 'outrank/'; setup.js picks both and opens the page). With `wait` (ms), that's a
 * heads-up ('go-soon'): the page then calls moveRoomNow() when the time is up, or callOffMove().
 * Without, everyone goes at once. Returns the host's own name and symbol, to arrive with, or null if
 * this tab isn't hosting just now (or a move is already under way, or the game is being handed on).
 */
export function moveRoom(game, room, wait = 0) {
  if (!me || !me.host || !S || handoff || checking || moveSoon || !betweenGames(S)) return null;
  const name = S.players[myId()]?.name || me.name;
  if (wait > 0) {
    moveSoon = { game, room, name, until: Date.now() + wait };
    for (const c of conns.values()) if (c.open) tell(c, { t: 'go-soon', game, room, name, wait });
  } else for (const c of conns.values()) if (c.open) tell(c, { t: 'go', game, room, name });
  return { name, mark: cleanMark(me.mark) };
}

/**
 * Host: the heads-up is over, so everyone goes now. False if the move was called off meanwhile (a hand-off,
 * say), or if this comes more than GO_LATE ms after the heads-up's time, which calls it off.
 */
export function moveRoomNow() {
  if (!moveSoon || !me || !me.host || !S || handoff || checking) return false;
  if (Date.now() - moveSoon.until > GO_LATE) {
    callOffMove();
    return false;
  }
  const { game, room, name } = moveSoon;
  moveSoon = null;
  for (const c of conns.values()) if (c.open) tell(c, { t: 'go', game, room, name });
  return true;
}

/** Host: calls off the move the room has a heads-up about: everyone stays. */
export function callOffMove() {
  if (!moveSoon) return;
  moveSoon = null;
  for (const c of conns.values()) if (c.open) tell(c, { t: 'go-off' });
}

/**
 * Changes this player's symbol in the room, as the hello would (the host checks it): on the host
 * directly, from a player by a message. A player who isn't connected just now sends it with the
 * next hello.
 */
export function setMyMark(mark) {
  if (!me) return;
  me.mark = cleanMark(mark);
  if (me.room) save(session, KEYS.me, me);
  if (me.host) {
    if (S && changeMark(myId(), me.mark) && !handoff) commit(); // on the record even during a hand-off, as a player's is
  } else if (hostConn && hostConn.open) tell(hostConn, { t: 'mark', mark: me.mark });
}

/**
 * Sends a quick reaction (one of REACTIONS in chat.js) to everyone in the room, through the host. The host
 * passes on only REACT_MAX in REACT_WINDOW ms from each player, so past that this page sends nothing, and
 * says how many ms until another can go (0 when this one went).
 */
export function react(e) {
  if (!me || !isReaction(e)) return 0;
  const now = Date.now();
  while (myReacts.length && now - myReacts[0] >= REACT_WINDOW) myReacts.shift();
  if (myReacts.length >= REACT_MAX) return myReacts[0] + REACT_WINDOW - now;
  myReacts.push(now);
  if (me.host) passOnReaction(myId(), e);
  else if (hostConn && hostConn.open) tell(hostConn, { t: 'react', e });
  return 0;
}

/**
 * Says whether this page is out of sight just now (setup.js calls it as the page's visibility changes): the
 * host marks it on this player's record, for everyone to see (see Who's looking). On the host's own page it
 * goes straight on the record. A player connected to the host tells it, for at most LOOK_MAX changes in
 * LOOK_WINDOW ms; past that, this page tells it how things are once it can. Not in a room, it's kept for the
 * next hello.
 */
export function lookAway(out) {
  elsewhere = !!out;
  if (!me) return;
  if (me.host) setLook(myId(), elsewhere);
  else tellLook();
}

/** Player: tells the host whether this page is out of sight, if that's news to it and the limit allows; or later. */
function tellLook() {
  clearTimeout(lookTimer);
  lookTimer = null;
  if (!me || me.host || !hostConn || !hostConn.open || lookSent === null || lookSent === elsewhere) return;
  const now = Date.now();
  while (myLooks.length && now - myLooks[0] >= LOOK_WINDOW) myLooks.shift();
  if (myLooks.length >= LOOK_MAX) {
    const g = gen;
    lookTimer = setTimeout(() => g === gen && tellLook(), myLooks[0] + LOOK_WINDOW - now);
    return;
  }
  myLooks.push(now);
  lookSent = elsewhere;
  tell(hostConn, { t: 'elsewhere', on: elsewhere });
}

// ---------------------------------------------------------------- player

/**
 * Joins someone else's room. `waitForHost`: keep trying while a new host takes over, or (given
 * `hostName`) while that host opens the room, as when the room moves to another game.
 */
export function join(player, room, waitForHost = false, hostName = '') {
  teardown();
  const g = gen;
  me = player;
  joined = waitForHost; // a missing host is then a reason to retry, not to give up
  joinTries = 0;
  if (!waitForHost) {
    // an ordinary join: nothing left over from a room this tab was waiting in before
    hostMissing = 0;
    movingAt = 0;
  }
  if (hostName) {
    // like a hand-off: look for the host often for a while, since they're opening the room right now
    movingAt = Date.now();
    movingTo = hostName;
    arriving = true;
  }
  me.room = room;
  me.host = false;
  rememberMe();
  ui.onRoom(room);
  status(hostName ? `Waiting for ${hostName} to open the room…` : waitForHost ? 'Waiting for the new host…' : 'Connecting to the room…');
  const open = () => {
    if (g !== gen) return;
    const p = (peer = new Peer(PEER_OPTIONS));
    // PeerJS says open again after getting back onto the connection service (reconnectPeer): a link
    // to the host that stayed up, or a try already on its way, needs no second one
    p.on('open', () => g === gen && p === peer && !hostConn?.open && Date.now() - tryingAt > TRY_GRACE && connectToHost());
    p.on('error', (e) => {
      if (g !== gen || p !== peer) return;
      if (e.type === 'peer-unavailable') {
        tryingAt = 0; // that try is over
        if (incoming) takeOver(); // the old host let go of the room code without saying go
        else if (joined) hostAway();
        else fail(`There’s no open room called ${room}. Check the code with your host.`);
      } else if (SIGNAL_ERRORS.includes(e.type)) {
        if (!joined && ++joinTries > 3) fail('Can’t reach the connection service. Check your internet and try again.');
        else {
          status('Can’t reach the connection service. Retrying…');
          retry(4000); // starts a new peer if PeerJS gave up on this one (see connectToHost)
        }
      } else console.warn('peer error', e.type, e);
    });
    p.on('disconnected', () => {
      if (g === gen && p === peer && !p.destroyed) setTimeout(() => g === gen && reconnectPeer(), 2000);
    });
  };
  newPeer = open;
  if (hostName) setTimeout(open, ARRIVE_HEAD_START);
  else open();
}

function connectToHost() {
  clearTimeout(retryTimer);
  if (!me || !me.room) return;
  if (!peer || peer.destroyed) {
    // PeerJS destroys a peer that couldn't sign in to the signal server: start a new one
    newPeer?.();
    return;
  }
  if (peer.disconnected) {
    retry(3000);
    return;
  }
  const g = gen;
  const mine = ++attempt;
  const quick = Date.now() - movingAt < MOVE_WINDOW; // the host is just opening the room: see MOVING_TIMEOUT
  const c = peer.connect(PREFIX + me.room.toLowerCase(), { reliable: true, serialization: 'json' });
  tryingAt = Date.now();
  const timeout = setTimeout(() => {
    if (g !== gen || c.open) return;
    if (mine === attempt) tryingAt = 0;
    shut(c);
    // a later try took over (this one found no host, say), or got through: it has its own timeout
    if (mine !== attempt || (hostConn && hostConn.open)) return;
    // an arrival not in by the end of the window is like any other join: it gives up after a few tries
    if ((!joined || (arriving && !quick)) && ++joinTries > 2) {
      fail(`Couldn’t connect to the host. ${BLOCKED_HINT}`);
    } else {
      // a first try that timed out often means a network that blocks direct connections: say what helps, early
      if (quick) status(`Waiting for ${movingTo || 'the new host'}…`);
      else status(joined ? missingText('Still trying to reach the host…') : `Still trying to reach the host… ${BLOCKED_HINT}`);
      retry(quick ? RETRY_FAST : 1000);
    }
  }, quick ? MOVING_TIMEOUT : JOIN_TIMEOUT);

  c.on('open', () => {
    clearTimeout(timeout);
    if (g !== gen) return shut(c);
    if (mine === attempt) tryingAt = 0;
    c.openedAt = Date.now();
    hostConn = c;
    lastHeard = Date.now();
    pingAt = 0;
    tell(c, { t: 'hello', cid: me.cid, name: me.name, mark: cleanMark(me.mark), b: BUILD, ...(elsewhere ? { elsewhere: true } : {}) });
    lookSent = elsewhere;
    const again = voteToResend(); // a host that's new, or reloaded, hasn't heard it
    if (again) tell(c, again);
  });
  c.on('data', (/** @type {HostMsg} */ m) => {
    if (g !== gen || c !== hostConn) return;
    lastHeard = Date.now();
    if (!m || typeof m !== 'object') return;
    if (m.t === 'part') m = joinPart(c, m);
    if (!m || typeof m !== 'object' || m.t === 'part') return;
    if (m.t === 'state' && m.v) {
      if (m.b !== BUILD) {
        // an older host, from before hosts checked: its views may not suit this page
        hostBehind = true;
        return status(HOST_BEHIND);
      }
      hostBehind = false;
      joined = true;
      arriving = false;
      if (!atResult(m.v)) myVote = ''; // the host clears the votes as the room leaves a result (see commit)
      if (movingAt && c.openedAt < movingAt) return ui.onUpdate({ view: m.v }); // the old host, still letting go: keep looking
      hostMissing = 0;
      movingAt = 0;
      ui.onUpdate({ view: m.v, status: '' });
    } else if (m.t === 'outdated') {
      if (m.who === 'host') {
        hostBehind = true;
        status(HOST_BEHIND);
      } else updatePage();
    } else if (m.t === 'err') ui.onError(m.msg);
    else if (m.t === 'kicked') {
      leave();
      ui.onError('The host removed you from the room.');
    } else if (m.t === 'full') fail('This room is full.');
    else if (m.t === 'replaced') {
      // this player connected again from another tab: that one carries on
      teardown();
      me = null;
      myVote = '';
      myVoteAt = 0;
      ui.onLeft();
      ui.onFail('You’re in this room in another tab, so this one has stepped out.');
    } else if (m.t === 'handoff') offered(c, m);
    else if (m.t === 'handoff-go' && incoming && m.n === incoming.n) takeOver();
    else if (m.t === 'handoff-cancel' && incoming && m.n === incoming.n) {
      clearTimeout(incoming.timer);
      incoming = null;
    } else if (m.t === 'moving') {
      movingAt = Date.now();
      movingTo = clean(m.name, 20);
      status(`${movingTo || 'Someone else'} is taking over as host…`);
    } else if (m.t === 'go' || m.t === 'go-soon') {
      // the host is taking everyone to another game: the page decides whether to follow (a game it knows)
      const game = typeof m.game === 'string' && GAME_PATH.test(m.game) ? m.game : '';
      const room = typeof m.room === 'string' && /^[A-Z]{5}$/.test(m.room) ? m.room : '';
      if (!game || !room) return;
      if (m.t === 'go') ui.onGo({ game, room, host: clean(m.name, 20), name: me.name, mark: cleanMark(me.mark) });
      else {
        const wait = Number.isFinite(m.wait) ? Math.min(Math.max(m.wait, 0), HEADS_UP_MAX) : 0;
        ui.onGoSoon({ game, room, host: clean(m.name, 20), wait, name: me.name });
      }
    } else if (m.t === 'go-off') ui.onGoOff();
    else if (m.t === 'ping') {
      // the host is checking who's there to take the game (see Handing off)
      if (typeof m.n === 'string' && m.n.length <= 40) tell(c, { t: 'pong', n: m.n });
    } else if (m.t === 'react') {
      if (!isReaction(m.e) || typeof m.from !== 'string') return;
      ui.onReact({ e: m.e, from: m.from.slice(0, 40), name: clean(m.name, 20) || 'Someone', mark: cleanMark(m.mark) });
    } else if (m.t === 'votes') votesFromHost(m);
    else if (m.t === 'night') ui.onNight(cleanStandings(m.n));
  });
  c.on('close', () => {
    clearTimeout(timeout);
    if (g === gen && hostConn === c) {
      hostConn = null;
      if (me && me.room) {
        const moving = Date.now() - movingAt < MOVE_WINDOW;
        if (incoming) status('Taking over as host…');
        else if (hostBehind) status(HOST_BEHIND);
        else status(moving ? `${movingTo || 'Someone else'} is taking over as host…` : 'Lost the host. Reconnecting…');
        retry(incoming ? 1000 : hostBehind ? 8000 : moving ? RETRY_FAST : 3000);
      }
    }
  });
  c.on('error', () => {});
}

/** The count of votes from a host, as this page believes it: games' folders only, and whole counts of a sensible size. */
function cleanVotes(v) {
  /** @type {Record<string, number>} */
  const count = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return count;
  for (const [g, n] of Object.entries(v).slice(0, 20)) if (GAME_PATH.test(g) && Number.isInteger(n) && n > 0) count[g] = Math.min(n, VOTES_MAX);
  return count;
}

/**
 * The host's room code isn't answering. Just after a hand-off, look again
 * soon; otherwise every few seconds, saying once it's been a while that the
 * host's page seems closed (another network problem would show differently).
 */
function hostAway() {
  const now = Date.now();
  if (now - movingAt < MOVE_WINDOW) {
    status(`Waiting for ${movingTo || 'the new host'}…`);
    return retry(RETRY_FAST);
  }
  // Arriving from a room that moved, and the room still isn't open: everyone else went on (or home) long ago.
  // There's no saved game of it to wait for.
  if (arriving) return fail(ROOM_GONE);
  status(missingText('The host is offline. Retrying…'));
  retry(now - hostMissing > 120000 ? 10000 : 4000);
}

/**
 * What to tell a player while the host isn't answering: `meanwhile` at first, then that their page seems
 * closed (but not to one who was never in the room: there's no game of theirs saved there).
 */
function missingText(meanwhile) {
  const now = Date.now();
  hostMissing ||= now;
  return now - hostMissing >= HOST_GONE_AFTER && !arriving ? HOST_GONE : meanwhile;
}

/** The host offered us the game: keep it and say we're ready, then wait for go. */
function offered(c, m) {
  const s = m.s;
  if (!me || !s || typeof s !== 'object' || s.room !== me.room || s.v !== G.STATE_VERSION || m.b !== BUILD) return;
  if (!has(s.secrets, me.cid) || s.host !== s.secrets[me.cid]) return;
  if (incoming) clearTimeout(incoming.timer);
  const g = gen;
  incoming = {
    s,
    n: m.n,
    shift: typeof m.at === 'number' ? Date.now() - m.at : 0, // our clock minus the old host's
    timer: setTimeout(() => {
      if (g === gen) incoming = null; // the old host gave up on us
    }, HANDOFF_TIMEOUT + 4000),
  };
  tell(c, { t: 'handoff-ok', n: m.n });
}

/** The old host has let go: claim the room code and run the game from here. */
function takeOver() {
  if (!incoming || !me) return;
  const { s, shift } = incoming;
  const player = { cid: me.cid, name: me.name, mark: me.mark, room: null, host: true };
  const room = s.room;
  if (shift) shiftTimes(s, shift);
  teardown();
  status('Taking over as host…');
  host(player, room, true, s); // claims the room code once the old host has let go
  hostTipShown = true;
  ui.onError('You’re the host now. Keep this tab open: it runs the game.');
}

/**
 * This page is older than the host's. Fetch the site's files afresh, so the
 * browser's cache can't hand back the old ones, then reload: the reload
 * rejoins the room as the same player. Only once every two minutes, in case
 * the new files aren't being served yet.
 */
function updatePage() {
  teardown(); // stop reconnecting; who we are stays in this tab's storage
  const last = Number(load(session, UPDATED_KEY)) || 0;
  if (!session || typeof location === 'undefined' || Date.now() - last < 120000) {
    status('This page is out of date. Reload it to keep playing.');
    return;
  }
  save(session, UPDATED_KEY, Date.now());
  status('Updating this page…');
  const files = performance
    .getEntriesByType('resource')
    .map((e) => e.name)
    .filter((u) => u.startsWith(location.origin));
  Promise.allSettled([location.pathname, ...files].map((u) => fetch(u, { cache: 'reload' }))).then(() => location.reload());
}

function retry(ms) {
  clearTimeout(retryTimer);
  const g = gen;
  retryTimer = setTimeout(() => g === gen && connectToHost(), ms);
}

function fail(msg) {
  leave();
  ui.onFail(msg);
}

// ---------------------------------------------------------------- both

/** Sends an action: applied directly on the host, sent to the host from a player. */
export function send(a, { quiet = false } = {}) {
  if (!me) return;
  const json = JSON.stringify(a);
  if (json === lastSent.json && Date.now() - lastSent.at < DOUBLE_CLICK) return; // the same action again: a double click
  lastSent = { json, at: Date.now() };
  if (me.host) {
    if (!S) return;
    if (handoff) {
      if (!quiet) ui.onError('The host is changing. Try again in a moment.');
      return;
    }
    const err = apply(myId(), a);
    if (err) ui.onError(err);
    else afterAction(a);
  } else if (hostConn && hostConn.open) {
    try {
      deliver(hostConn, { t: 'act', a });
    } catch {
      ui.onError('Couldn’t send that. Reconnecting…');
    }
  } else if (!quiet) ui.onError('Reconnecting to the host…');
}

/**
 * Stops trying to get into a room (still connecting, or reclaiming a room
 * code), without forgetting it: the landing page offers it again to rejoin.
 */
export function cancel() {
  if (!me) return;
  teardown();
  me = null;
  myVote = '';
  myVoteAt = 0;
  remove(session, KEYS.me);
  ui.onLeft();
}

/**
 * Stops this tab's part in the room without a word, as the page moves on to another game: the
 * others are going too. The room is still offered for Rejoin, but a reload of this page won't go
 * back into it.
 */
export function stepOut() {
  if (!me) return;
  teardown();
  me = null;
  myVote = '';
  myVoteAt = 0;
  remove(session, KEYS.me);
}

/** Leaves the room and forgets it. */
export function leave() {
  const c = hostConn;
  if (c && c.open && !(me && me.host)) {
    // tell the host, so they don't wait for us; give the message a moment to leave
    tell(c, { t: 'bye' });
    const p = peer;
    peer = null;
    setTimeout(() => {
      try {
        p?.destroy();
      } catch {
        // ignore
      }
    }, 300);
  }
  teardown();
  if (me?.room) forgetPlace(KEYS, me.room); // back in this room later, this tab is someone new
  me = null;
  myVote = '';
  myVoteAt = 0;
  remove(session, KEYS.me);
  remove(local, KEYS.last);
  ui.onLeft();
}

/**
 * Checks the connection straight away, for a page that has just come back into view or back online
 * (see Waking up). A player with a link to the host pings it, and reconnects if no answer comes
 * soon; one already trying to reconnect tries again now. A host gets back onto the connection
 * service, if it lost it, so players can find the room.
 */
export function checkConnection() {
  if (!me || !me.room) return;
  const g = gen;
  if (me.host) {
    if (!S) return;
    if (!peer || peer.destroyed) reopenHost?.();
    else if (peer.disconnected) reconnectPeer();
    return;
  }
  if (peer && !peer.destroyed && peer.disconnected) reconnectPeer();
  if (hostConn && hostConn.open) {
    const c = hostConn;
    const at = Date.now();
    pingAt = at;
    tell(c, { t: 'ping' });
    clearTimeout(wakeTimer);
    wakeTimer = setTimeout(() => {
      if (g !== gen || hostConn !== c || lastHeard >= at) return; // it answered, or something else took over
      hostConn = null;
      shut(c);
      status('Lost the host. Reconnecting…');
      retry(0);
    }, WAKE_PING_TIMEOUT);
  } else if (!incoming && !hostBehind && Date.now() - tryingAt > TRY_GRACE) {
    // between tries (or with a try from before the page slept, whose timeout never came): try now
    retry(0);
  }
}

// Host: drop players we haven't heard from. Player: ping the host, and
// reconnect if a ping goes unanswered. Background tabs may run this only once
// a minute, so a player is judged on unanswered pings, not on silence.
function heartbeat() {
  const now = Date.now();
  if (me && me.room && (S || joined) && now - lastSavedAt > SAVE_EVERY) noteRoom();
  if (me && me.host && S && claimed && !handoff) noteOpen();
  if (me && me.host && S && !handoff) {
    let changed = false;
    for (const [id, c] of conns) {
      if (now - (c.seen || 0) > HOST_DROP_AFTER) {
        conns.delete(id);
        shut(c);
        if (has(S.players, id)) {
          notHere(S.players[id]);
          S.players[id].offlineAt = c.seen || now; // gone since we last heard from them
          changed = true;
        }
      }
    }
    if (changed) commit();
  }
  if (me && !me.host && hostConn && hostConn.open) {
    if (pingAt && lastHeard < pingAt && now - pingAt > PING_TIMEOUT) {
      const c = hostConn;
      hostConn = null;
      shut(c);
      status('Lost the host. Reconnecting…');
      retry(1000);
    } else if (!pingAt || lastHeard >= pingAt) {
      pingAt = now;
      tell(hostConn, { t: 'ping' });
    }
  }
}
