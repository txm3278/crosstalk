// Tests for the shared networking (common/net.js), with a stand-in for PeerJS.
// Each test opens a room in one fake browser and joins from others. Run with: node --test
import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  resetNetwork, dropNext, rawClient, failSignIn, setReleaseDelay, hangConnects, Peer, findPeer, goQuiet, loseSignal, switchTab, JSON_LIMIT,
  linkedPeers,
} from '../testing/fake-peer.js';
import { BUILD } from '../version.js';
import { keysFor, noteMovedOn } from '../storage.js';
import { roomToReopen, tokenFor } from '../games.js';
import * as outrank from '../../outrank/js/rules.js';
import { GO_LATE, REACT_MAX, deliver } from '../net.js';

const PREFIX = 'test-v1-';
const ROOM = 'ROOMA';
const roomPeer = PREFIX + ROOM.toLowerCase();
/** Moves time on a millisecond at a time, so timers set by other timers run too. */
const tick = (ms) => {
  for (let i = 0; i < ms; i++) mock.timers.tick(1);
};
const token = (n) => 'token' + String(n).padStart(8, '0');

let copies = 0;
/** A browser tab running its own copy of net.js. */
async function browser(keyPrefix = null) {
  const net = await import(`../net.js?copy=${++copies}`);
  const b = { net, view: null, views: 0, status: '', toasts: [], failed: null, left: 0, goes: [], soons: [], offs: 0, reacts: [] };
  net.init({
    game: outrank,
    idPrefix: PREFIX,
    keys: keysFor(keyPrefix || `b${copies}-`),
    onUpdate(p) {
      if ('view' in p) {
        b.view = p.view;
        b.views++;
      }
      if ('status' in p) b.status = p.status;
    },
    onError: (m) => b.toasts.push(m),
    onFail: (m) => {
      b.failed = m;
    },
    onRoom() {},
    onLeft() {
      b.left++;
      b.view = null;
    },
    onGo: (go) => b.goes.push(go),
    onGoSoon: (soon) => b.soons.push(soon),
    onGoOff: () => b.offs++,
    onReact: (r) => b.reacts.push(r),
  });
  return b;
}

/** A room with a host on Red and Pat on Black. */
async function room() {
  const H = await browser('host-');
  H.net.host({ cid: token(1), name: 'Host', room: null, host: true }, ROOM, false);
  tick(10);
  const P = await browser();
  P.net.join({ cid: token(2), name: 'Pat', room: null, host: false }, ROOM);
  tick(20);
  return { H, P };
}

const hello = (c, cid, name = 'Raw', b = BUILD) => c.conn.send({ t: 'hello', cid, name, b });
/** A stand-in host that answers every hello with `replies`, to play a host on another build, or one sending what it shouldn't. */
function fakeHost(...replies) {
  const peer = new Peer(roomPeer);
  peer.on('connection', (c) => c.on('data', (m) => m.t === 'hello' && replies.forEach((r) => c.send(r))));
  return peer;
}
const playerCount = (b) => Object.keys(b.view.players).length;

beforeEach(() => {
  resetNetwork();
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
});
afterEach(() => mock.timers.reset());

describe('who’s who', () => {
  test('players get public ids, and their secret tokens never appear in a view', async () => {
    const { H, P } = await room();
    assert.equal(playerCount(H), 2);
    assert.ok(P.view.me && P.view.me !== token(2));
    const seen = JSON.stringify([H.view, P.view]);
    assert.ok(!seen.includes(token(1)) && !seen.includes(token(2)));
  });

  test('knowing someone’s id doesn’t let you connect as them', async () => {
    const { H, P } = await room();
    const victim = P.view.me;
    const raw = rawClient(roomPeer);
    tick(5);
    hello(raw, victim); // their public id, used as if it were a token
    tick(10);
    const view = raw.got.find((m) => m.t === 'state').v;
    assert.notEqual(view.me, victim);
    assert.equal(view.hand, null);
    assert.equal(playerCount(H), 3);
    assert.ok(H.view.players[victim].online, 'the real player stays connected');
  });

  test('a token like __proto__ is turned away', async () => {
    const { H } = await room();
    const raw = rawClient(roomPeer);
    tick(5);
    hello(raw, '__proto__', 'PWNED');
    tick(10);
    assert.ok(raw.closed());
    assert.equal({}.name, undefined);
    assert.equal(playerCount(H), 2);
  });

  test('one connection is one player', async () => {
    const { H } = await room();
    const raw = rawClient(roomPeer);
    tick(5);
    for (let i = 10; i < 15; i++) hello(raw, token(i));
    tick(10);
    assert.equal(playerCount(H), 3);
  });

  test('the same player in a second tab: the first tab steps out and stays out', async () => {
    const { H, P } = await room();
    const D = await browser();
    D.net.join({ cid: token(2), name: 'Pat', room: null, host: false }, ROOM);
    tick(20);
    assert.match(P.failed, /another tab/);
    assert.equal(P.view, null);
    tick(30000);
    assert.equal(P.view, null, 'it doesn’t reconnect and kick the other tab out');
    assert.ok(D.view);
    assert.equal(playerCount(H), 2);
  });
});

describe('coming and going', () => {
  test('this browser notes which room it’s in, and keeps noting it, for Rejoin buttons', async () => {
    const { P } = await room();
    const keys = keysFor(`b${copies}-`);
    const noted = () => JSON.parse(window.localStorage.getItem(keys.last));
    const first = noted();
    assert.equal(first.room, ROOM);
    assert.equal(first.cid, token(2));
    assert.equal(first.at, Date.now() - 20);
    tick(65000);
    assert.ok(noted().at > first.at, 'still there a minute on');
    P.net.leaveRoom();
    tick(10);
    assert.equal(noted(), null, 'leaving forgets it');
  });

  test('a removed player can’t come back in', async () => {
    const { H, P } = await room();
    const id = P.view.me;
    H.net.send({ type: 'kick', id });
    tick(20);
    assert.equal(P.view, null);
    assert.ok(P.toasts.some((m) => /removed/.test(m)));
    P.net.join({ cid: token(2), name: 'Pat', room: null, host: false }, ROOM);
    tick(20);
    assert.equal(P.view, null);
    assert.equal(playerCount(H), 1);
  });

  test('a full room says so; an offline watcher makes room', async () => {
    const { H } = await room();
    const raws = [];
    for (let i = 10; i < 10 + outrank.MAX_PLAYERS - 2; i++) {
      const r = rawClient(roomPeer);
      tick(5);
      hello(r, token(i));
      tick(5);
      raws.push(r);
    }
    assert.equal(playerCount(H), outrank.MAX_PLAYERS);
    const late = await browser();
    late.net.join({ cid: token(99), name: 'Late', room: null, host: false }, ROOM);
    tick(20);
    assert.equal(late.failed, 'This room is full.');
    raws[0].peer.destroy(); // a watcher leaves
    tick(10);
    late.net.join({ cid: token(99), name: 'Late', room: null, host: false }, ROOM);
    tick(20);
    assert.ok(late.view, 'the newcomer gets in');
    assert.equal(playerCount(H), outrank.MAX_PLAYERS);
  });

  test('leaving on purpose frees your seat at once', async () => {
    const { H, P } = await room();
    const W = await browser();
    W.net.join({ cid: token(3), name: 'Watcher', room: null, host: false }, ROOM);
    tick(20);
    H.net.send({ type: 'start' });
    tick(10);
    P.net.leave();
    tick(500);
    W.net.send({ type: 'seat', seat: 'B' });
    tick(10);
    assert.equal(W.view.mySeat, 'B');
    assert.deepEqual(W.toasts, []);
  });

  test('someone who isn’t needed leaves the room altogether when they go', async () => {
    const { H } = await room();
    const W = await browser();
    W.net.join({ cid: token(3), name: 'Watcher', room: null, host: false }, ROOM);
    tick(20);
    assert.equal(playerCount(H), 3);
    W.net.leave();
    tick(500);
    assert.equal(playerCount(H), 2, 'a watcher who leaves doesn’t pile up as an offline player');
  });

  test('between games, a player who leaves frees their seat for the next person to arrive', async () => {
    const { H, P } = await room();
    P.net.leave();
    tick(500);
    assert.equal(H.view.seats.B, null);
    const N = await browser();
    N.net.join({ cid: token(4), name: 'New', room: null, host: false }, ROOM);
    tick(20);
    assert.equal(N.view.mySeat, 'B');
  });

  test('a connection that goes quiet counts as gone from when it was last heard', async () => {
    const H = await browser('host-');
    H.net.host({ cid: token(1), name: 'Host', room: null, host: true }, ROOM, false);
    tick(10);
    const quiet = rawClient(roomPeer); // takes Black, then never sends another message
    tick(5);
    hello(quiet, token(7), 'Quiet');
    tick(10);
    const W = await browser();
    W.net.join({ cid: token(3), name: 'Watcher', room: null, host: false }, ROOM);
    tick(20);
    H.net.send({ type: 'start' });
    tick(10);
    const quietId = H.view.seats.B;
    tick(95000); // the host gives up on a silent player after its drop time
    assert.equal(H.view.players[quietId].online, false);
    W.net.send({ type: 'seat', seat: 'B' }); // the takeover wait was over long before the host noticed
    tick(10);
    assert.equal(W.view.mySeat, 'B', W.toasts.at(-1));
  });

  test('a dropped connection keeps its seat for a while', async () => {
    const { H, P } = await room();
    const W = await browser();
    W.net.join({ cid: token(3), name: 'Watcher', room: null, host: false }, ROOM);
    tick(20);
    H.net.send({ type: 'start' });
    tick(10);
    P.net.join({ cid: token(4), name: 'Someone', room: null, host: false }, 'ZZZZZ'); // Pat's tab goes elsewhere: their connection closes
    tick(20);
    W.net.send({ type: 'seat', seat: 'B' });
    tick(10);
    assert.match(W.toasts.at(-1), /seconds/);
    assert.equal(W.view.mySeat, null);
  });

  test('an old join attempt doesn’t interfere with a newer one', async () => {
    const { H } = await room();
    const B = await browser();
    B.net.join({ cid: token(5), name: 'Bo', room: null, host: false }, 'ZZZZZ');
    tick(20);
    assert.match(B.failed, /no open room/);
    B.failed = null;
    B.net.join({ cid: token(5), name: 'Bo', room: null, host: false }, ROOM);
    tick(20);
    assert.ok(B.view);
    tick(20000);
    assert.equal(B.status, '');
    assert.equal(B.failed, null);
    assert.equal(playerCount(H), 3);
  });

  test('a malformed action doesn’t break the host', async () => {
    const { H } = await room();
    const raw = rawClient(roomPeer);
    tick(5);
    hello(raw, token(7));
    tick(5);
    raw.conn.send({ t: 'act', a: { type: 'chat', text: { toString: 1 } } });
    raw.conn.send({ t: 'act', a: null });
    raw.conn.send({ t: 'act', a: { type: 'seat', seat: { bad: true } } });
    tick(10);
    H.net.send({ type: 'chat', text: 'still here' });
    tick(5);
    assert.equal(H.view.chat.at(-1).text, 'still here');
  });
});

describe('host hand-off', () => {
  test('the game moves to another player, and the old host rejoins as a player', async () => {
    const { H, P } = await room();
    const hostId = H.view.me, patId = P.view.me;
    H.net.send({ type: 'chat', text: 'before' });
    tick(5);
    H.net.handOff(patId);
    tick(15000);
    assert.equal(P.view.host, patId);
    assert.equal(P.view.me, patId);
    assert.equal(H.view.me, hostId, 'the old host keeps their place');
    assert.equal(H.view.host, patId);
    assert.equal(P.view.chat[0].text, 'before');
  });

  test('a seated host who leaves mid-game frees their seat at once', async () => {
    const { H, P } = await room();
    const W = await browser();
    W.net.join({ cid: token(3), name: 'Watcher', room: null, host: false }, ROOM);
    tick(20);
    H.net.send({ type: 'start' });
    tick(10);
    const patId = P.view.me;
    H.net.handOff(patId, true);
    tick(15000);
    assert.equal(P.view.host, patId);
    assert.equal(H.view, null, 'the old host left');
    W.net.send({ type: 'seat', seat: 'R' });
    tick(10);
    assert.equal(W.view.mySeat, 'R', W.toasts.at(-1));
  });

  test('a game too big for one message still moves, and a host who leaves goes', async () => {
    const { H, P } = await room();
    const patId = P.view.me;
    // enough chat that the whole game, and each view, is far bigger than one message can be
    for (let i = 0; i < 100; i++) {
      H.net.send({ type: 'chat', text: `message ${i}: ${'é’🦊'.repeat(40)}` });
      tick(2);
    }
    tick(50);
    assert.equal(P.view.chat.length, H.view.chat.length, 'the big view reached the player');
    assert.ok(new TextEncoder().encode(JSON.stringify(P.view)).byteLength > JSON_LIMIT, 'too big for one message');
    const chat = H.view.chat.length;
    H.net.leaveRoom();
    tick(15000);
    assert.equal(P.view.host, patId, P.toasts.join(' / '));
    assert.equal(P.view.chat.length, chat, 'the whole game moved, chat and all');
    assert.equal(H.view, null, 'the old host left');
  });

  test('a leaving host who can’t hand the game on is told, and can go anyway', async () => {
    const { H } = await room();
    dropNext('handoff-ok');
    H.net.leaveRoom();
    tick(10000);
    assert.ok(H.view, 'still here');
    assert.match(H.toasts.at(-1), /Leave again to go anyway/);
    H.net.leaveRoom();
    tick(10);
    assert.equal(H.view, null, 'gone at the second try');
  });

  /** A room with the host, Pat and Wes. */
  async function withWes() {
    const { H, P } = await room();
    const W = await browser();
    W.net.join({ cid: token(3), name: 'Wes', room: null, host: false }, ROOM);
    tick(20);
    return { H, P, W };
  }
  /** Who the host is handing the game to, from the status line. */
  const handingTo = (b) => /Handing the game to (\w+)/.exec(b.status)?.[1];

  test('after a hand-off that failed, Leave again tries someone not tried yet, and goes even if that fails too', async () => {
    const { H } = await withWes();
    dropNext('handoff-ok');
    H.net.leaveRoom();
    tick(10); // everyone answers the check
    const first = handingTo(H);
    tick(10000);
    assert.ok(H.view, 'still here');
    assert.match(H.toasts.at(-1), new RegExp(`Couldn’t hand the game to ${first}.*Leave again to go anyway`));
    dropNext('handoff-ok');
    H.net.leaveRoom();
    tick(10);
    const second = handingTo(H);
    assert.ok(second && second !== first, `tried ${second} after ${first}`);
    tick(10000);
    assert.equal(H.view, null, 'gone after the second, as the toast said');
    assert.match(H.toasts.at(-1), new RegExp(`Couldn’t hand the game to ${second} either`));
  });

  test('after a hand-off that failed, Leave again hands the game to someone else if it can', async () => {
    const { H, P, W } = await withWes();
    dropNext('handoff-ok');
    H.net.leaveRoom();
    const first = handingTo(H);
    tick(10000);
    H.net.leaveRoom();
    const other = [P, W].find((b) => b.view.players[b.view.me].name !== first);
    tick(15000);
    assert.equal(H.view, null, 'the host left');
    assert.equal(other.view.host, other.view.me, 'the other player has the game');
  });

  test('Leave while the game is being handed over waits for it, rather than closing the room', async () => {
    const { H, P } = await room();
    const patId = P.view.me;
    H.net.leaveRoom();
    assert.match(H.status, /Handing the game on/, 'checking who’s there first');
    H.net.leaveRoom();
    assert.ok(H.view, 'still here');
    assert.match(H.toasts.at(-1), /Still finding someone to hand the game to/);
    for (let ms = 0; ms < 50 && !/Handing the game to Pat/.test(H.status); ms++) tick(1); // Pat answers
    assert.match(H.status, /Handing the game to Pat/);
    H.net.leaveRoom();
    assert.ok(H.view, 'still here');
    assert.match(H.toasts.at(-1), /Still handing the game to Pat/);
    tick(15000);
    assert.equal(H.view, null, 'gone once Pat had it');
    assert.equal(P.view.host, patId);
    assert.equal(P.status, '');
  });

  test('Leave while a hand-off that then fails is under way leaves the host in charge, and the room open', async () => {
    const { H, P } = await room();
    const hostId = H.view.me;
    dropNext('handoff-ok');
    H.net.leaveRoom();
    H.net.leaveRoom();
    tick(10000);
    assert.ok(H.view, 'still here');
    assert.equal(H.view.host, hostId);
    tick(30000);
    assert.equal(P.view.host, hostId, 'Pat never took over');
    assert.equal(P.status, '', 'and is still in the room');
  });

  test('a symbol or a page out of sight that changes during a hand-off that fails still reaches everyone', async () => {
    const { H, P, W } = await withWes();
    const wes = W.view.me;
    dropNext('handoff-ok');
    H.net.handOff(P.view.me);
    tick(5);
    W.net.lookAway(true);
    W.net.setMyMark('🦊');
    tick(10);
    assert.equal(P.view.players[wes].elsewhere, undefined, 'not while the game is changing hands');
    tick(10000);
    assert.match(H.toasts.at(-1), /still the host/);
    for (const b of [H, P, W]) {
      assert.equal(b.view.players[wes].elsewhere, true, 'out of sight');
      assert.equal(b.view.players[wes].mark, '🦊');
    }
  });

  test('a leaving host skips a player whose connection has gone quiet, and the next one gets the game a second later', async () => {
    const { H, P, W } = await withWes();
    const [patPeer] = linkedPeers(findPeer(roomPeer)); // Pat joined first
    P.net.send({ type: 'chat', text: 'back in a sec' }); // Pat was heard from last, so Leave would pick Pat first
    tick(5);
    goQuiet(patPeer); // Pat's phone sleeps: nothing gets through, and the host can't tell
    H.net.leaveRoom();
    let t = 0;
    while (W.view?.host !== W.view?.me && t < 10000) {
      tick(10);
      t += 10;
    }
    assert.equal(W.view.host, W.view.me, 'Wes has the game');
    assert.ok(t >= 1000 && t < 2500, `after ${t} ms: a second for Pat to answer, not the whole hand-off timeout`);
    tick(3000);
    assert.equal(H.view, null, 'the old host left');
    assert.ok(!H.toasts.some((m) => /Couldn’t hand/.test(m)), 'no hand-off failed');
    assert.ok(!P.toasts.some((m) => /You’re the host/.test(m)), 'Pat never had it');
  });

  test('a leaving host hands the game to someone looking at the page before someone whose page is out of sight', async () => {
    const { H, P, W } = await withWes();
    P.net.lookAway(true); // Pat's phone is in a pocket, but still answers for now
    tick(5);
    P.net.send({ type: 'chat', text: 'brb' }); // and Pat was heard from last
    tick(5);
    assert.equal(H.view.players[P.view.me].elsewhere, true);
    H.net.leaveRoom();
    tick(10); // everyone answers the check
    assert.equal(handingTo(H), 'Wes');
    tick(3000);
    assert.equal(W.view.host, W.view.me, 'Wes has the game');
  });

  test('a leaving host whose players all go unanswered hands the game to the first anyway, as before', async () => {
    const { H } = await withWes();
    const host = findPeer(roomPeer);
    for (const p of linkedPeers(host)) goQuiet(p);
    H.net.leaveRoom();
    assert.match(H.status, /Handing the game on/);
    tick(1100);
    const first = handingTo(H);
    assert.ok(first, 'tried after the second was up');
    tick(9000); // the hand-off's own timeout, the last resort
    assert.ok(H.view, 'still here');
    assert.match(H.toasts.at(-1), new RegExp(`Couldn’t hand the game to ${first}.*Leave again to go anyway`));
  });

  test('a hand-off that times out leaves exactly one host', async () => {
    const { H, P } = await room();
    const hostId = H.view.me;
    dropNext('handoff-ok');
    H.net.handOff(P.view.me);
    tick(10000);
    assert.equal(H.view.host, hostId);
    assert.ok(H.toasts.some((m) => /still the host/.test(m)));
    tick(120000);
    assert.equal(P.view.host, hostId);
    assert.equal(H.view.host, hostId);
    assert.ok(!P.toasts.some((m) => /You’re the host/.test(m)), 'the other player never took over');
  });

  test('a host tab that can’t claim the room code doesn’t overwrite the real game', async () => {
    const { H } = await room();
    tick(10);
    const saved = () => JSON.parse(window.localStorage.getItem('host-host-' + ROOM));
    assert.equal(saved().chat.length, 0);
    const copy = await browser('host-');
    copy.net.host({ cid: token(1), name: 'Host', room: ROOM, host: true }, ROOM, true); // the same host in a second tab
    tick(10);
    copy.net.send({ type: 'chat', text: 'from the copy' });
    tick(100000);
    assert.equal(saved().chat.length, 0);
    assert.match(copy.status, /another tab/);
    H.net.send({ type: 'chat', text: 'from the real host' });
    assert.equal(saved().chat.at(-1).text, 'from the real host');
  });
});

describe('sending', () => {
  test('a double click sends an action once', async () => {
    const { H, P } = await room();
    for (const b of [H, P]) {
      b.net.send({ type: 'chat', text: 'hi from ' + b.view.me });
      b.net.send({ type: 'chat', text: 'hi from ' + b.view.me });
    }
    tick(20);
    assert.equal(H.view.chat.length, 2);
    tick(700);
    P.net.send({ type: 'chat', text: 'hi from ' + P.view.me });
    tick(20);
    assert.equal(H.view.chat.length, 3, 'the same action later is sent again');
  });

  /** `m` as `n` parts, as deliver sends a big message, whatever its size. */
  const inParts = (m, n, k = 1) => {
    const text = JSON.stringify(m);
    const size = Math.ceil(text.length / n);
    return Array.from({ length: n }, (_, i) => ({ t: 'part', k, i, n, d: text.slice(i * size, (i + 1) * size) }));
  };

  test('the host keeps no parts from a page that hasn’t said hello, and only a few of a player’s message', async () => {
    const { H } = await room();
    const raw = rawClient(roomPeer);
    tick(5);
    const end = findPeer(roomPeer).conns.find((c) => c.other === raw.conn); // the host's end of it
    raw.conn.send(inParts({ t: 'hello', cid: token(7), name: 'Raw', b: BUILD }, 2)[0]);
    tick(5);
    assert.equal(end.parts ?? null, null, 'nothing kept before the hello');
    hello(raw, token(7));
    tick(5);
    // an action in a few parts is what a player might send: it's joined and applied
    for (const p of inParts({ t: 'act', a: { type: 'chat', text: 'in parts' } }, 3)) raw.conn.send(p);
    tick(5);
    assert.equal(H.view.chat.at(-1)?.text, 'in parts');
    // in more parts than an action ever needs, it's dropped, part by part
    for (const p of inParts({ t: 'act', a: { type: 'chat', text: 'too many parts' } }, 9, 2)) raw.conn.send(p);
    tick(5);
    assert.equal(H.view.chat.at(-1)?.text, 'in parts');
    assert.equal(end.parts ?? null, null);
  });

  test('a message too big even for every part a page keeps isn’t sent at all, and the sender hears so', () => {
    const sent = [];
    const c = /** @type {any} */ ({ send: (m) => sent.push(m) });
    assert.throws(() => deliver(c, { t: 'err', msg: 'x'.repeat(256 * 4000 + 1) }));
    assert.equal(sent.length, 0, 'not even its first parts');
    deliver(c, { t: 'err', msg: 'x'.repeat(20000) });
    assert.ok(sent.length > 1 && sent.every((m) => m.t === 'part'), 'a big one that fits goes in parts');
  });
});

describe('versions', () => {
  test('a player on an older page is told to update, and isn’t let in', async () => {
    const { H } = await room();
    const raw = rawClient(roomPeer);
    tick(5);
    hello(raw, token(7), 'Old', BUILD - 1);
    tick(400);
    assert.ok(raw.got.some((m) => m.t === 'outdated' && m.who === 'you'));
    assert.ok(!raw.got.some((m) => m.t === 'state'), 'they never see the game');
    assert.ok(raw.closed());
    assert.equal(playerCount(H), 2);
  });

  test('a page from before build numbers gets an error it understands', async () => {
    await room();
    const raw = rawClient(roomPeer);
    tick(5);
    raw.conn.send({ t: 'hello', cid: token(7), name: 'Old' });
    tick(400);
    assert.ok(raw.got.some((m) => m.t === 'err' && /out of date/.test(m.msg)));
  });

  test('a player on a newer page waits, and the host is asked to reload, once in a while', async () => {
    const { H } = await room();
    for (let i = 0; i < 3; i++) {
      const raw = rawClient(roomPeer);
      tick(5);
      hello(raw, token(7), 'New', BUILD + 1);
      tick(400);
      assert.ok(raw.got.some((m) => m.t === 'outdated' && m.who === 'host'));
      tick(8000);
    }
    assert.equal(H.toasts.filter((m) => /newer version/.test(m)).length, 1);
    assert.equal(playerCount(H), 2);
  });

  test('every state carries the build, and a player ignores views from an older host', async () => {
    const { P } = await room();
    assert.equal(P.status, '');
    resetNetwork();
    fakeHost({ t: 'state', v: { me: 'x', players: {} } }); // a host from before build numbers
    const Q = await browser();
    Q.net.join({ cid: token(3), name: 'Quinn', room: null, host: false }, ROOM);
    tick(20);
    assert.equal(Q.view, null);
    assert.match(Q.status, /host’s page is out of date/);
  });

  test('an out-of-date player fetches fresh files and reloads, at most once every two minutes', async () => {
    const fetched = [];
    let reloads = 0;
    globalThis.location = /** @type {any} */ ({ origin: 'https://site', pathname: '/outrank/', reload: () => reloads++ });
    mock.method(performance, 'getEntriesByType', () => [{ name: 'https://site/outrank/js/ui.js' }, { name: 'https://cdn.example/peerjs.min.js' }]);
    mock.method(globalThis, 'fetch', async (u, o) => fetched.push([u, o.cache]));
    try {
      fakeHost({ t: 'outdated', who: 'you' });
      const P = await browser();
      P.net.join({ cid: token(2), name: 'Pat', room: null, host: false }, ROOM);
      tick(20);
      for (let i = 0; i < 5; i++) await Promise.resolve();
      assert.deepEqual(fetched, [['/outrank/', 'reload'], ['https://site/outrank/js/ui.js', 'reload']]);
      assert.equal(reloads, 1);
      assert.equal(P.left, 0, 'they’re still in the room, so the reload rejoins it');
      assert.ok(window.sessionStorage.getItem(keysFor(`b${copies}-`).me), 'who they are is kept for the reload');

      const again = await browser(`b${copies}-`); // the reloaded page, still served old files
      again.net.join({ cid: token(2), name: 'Pat', room: null, host: false }, ROOM);
      tick(20);
      for (let i = 0; i < 5; i++) await Promise.resolve();
      assert.equal(reloads, 1, 'no reload loop');
      assert.match(again.status, /Reload it to keep playing/);
    } finally {
      delete globalThis.location;
      mock.restoreAll();
    }
  });
});

describe('the signal server', () => {
  test('a player whose first try can’t sign in keeps trying with a new connection', async () => {
    const H = await browser('host-');
    H.net.host({ cid: token(1), name: 'Host', room: null, host: true }, ROOM, false);
    tick(10);
    const P = await browser();
    failSignIn();
    P.net.join({ cid: token(2), name: 'Pat', room: null, host: false }, ROOM);
    tick(20);
    assert.match(P.status, /connection service/);
    tick(5000);
    assert.ok(P.view, 'joined on the next try');
    assert.equal(P.failed, null);
  });

  test('a join that hangs says what usually helps after one try, and Cancel stops it but keeps the room for Rejoin', async () => {
    const H = await browser('host-');
    H.net.host({ cid: token(1), name: 'Host', room: null, host: true }, ROOM, false);
    tick(10);
    const P = await browser('pat-');
    hangConnects(1);
    P.net.join({ cid: token(2), name: 'Pat', room: null, host: false }, ROOM);
    tick(15100);
    assert.match(P.status, /Still trying.*phone hotspot/);
    P.net.cancel();
    assert.equal(P.left, 1);
    tick(20000);
    assert.equal(P.view, null, 'no more tries after Cancel');
    assert.equal(JSON.parse(window.localStorage.getItem('pat-last')).room, ROOM, 'still offered to rejoin');
  });

  test('a host whose room can’t sign in tries again', async () => {
    const H = await browser('host-');
    failSignIn();
    H.net.host({ cid: token(1), name: 'Host', room: null, host: true }, ROOM, false);
    tick(20);
    assert.match(H.status, /connection service/);
    tick(5000);
    assert.equal(H.status, '');
    const P = await browser();
    P.net.join({ cid: token(2), name: 'Pat', room: null, host: false }, ROOM);
    tick(20);
    assert.ok(P.view);
  });
});

describe('a host that moves or goes', () => {
  /** The host, Pat, and Wes watching. */
  async function three() {
    const { H, P } = await room();
    const W = await browser();
    W.net.join({ cid: token(3), name: 'Wes', room: null, host: false }, ROOM);
    tick(20);
    return { H, P, W };
  }
  /** Ticks until `done()`, up to `max` ms; returns how long it took. */
  const until = (done, max = 30000) => {
    let t = 0;
    while (!done() && t < max) {
      tick(10);
      t += 10;
    }
    return t;
  };
  const backWith = (b, host) => b.view?.host === host && b.status === '';

  test('everyone is back with the new host within a couple of seconds', async () => {
    const { H, P, W } = await three();
    setReleaseDelay(500); // the signal server frees the old host's code half a second after it lets go
    const patId = P.view.me;
    H.net.handOff(patId);
    tick(20);
    assert.match(W.status, /Pat is taking over as host/, 'the others hear who the game is moving to');
    const t = until(() => backWith(W, patId) && backWith(H, patId) && backWith(P, patId));
    assert.ok(t <= 2500, `everyone was back after ${t} ms`);
    // the tries that found no host yet are over: nothing comes of them later
    const said = new Set();
    for (let ms = 0; ms < 20000; ms += 10) {
      tick(10);
      said.add(W.status).add(H.status);
    }
    assert.deepEqual([...said], ['']);
  });

  test('a new host who leaves before anyone has reconnected waits, and hands the game on', async () => {
    const { H, P, W } = await three();
    const hostId = H.view.me, patId = P.view.me;
    H.net.handOff(patId);
    until(() => P.view?.host === patId && P.status === '' && P.view.players[patId] && !P.view.players[hostId].online);
    assert.ok(!P.view.players[hostId].online && !P.view.players[W.view.me].online, 'nobody has reconnected yet');
    P.net.leaveRoom();
    assert.match(P.status, /Waiting for another player to reconnect/);
    until(() => P.view === null && backWith(H, H.view?.me) && backWith(W, H.view?.me));
    assert.equal(P.view, null, 'Pat left');
    assert.equal(H.view.host, hostId, 'the game went to the first to reconnect');
    assert.equal(W.view.host, hostId);
    assert.ok(!H.view.players[patId] || !H.view.players[patId].online);
  });

  test('leaving again while waiting goes at once, and nobody to wait for means no wait', async () => {
    const { H, P } = await room();
    P.net.join({ cid: token(4), name: 'Someone', room: null, host: false }, 'ZZZZZ'); // Pat's connection drops
    tick(20);
    assert.equal(H.net.hostingForOthers(), true, 'Pat is likely back soon');
    H.net.leaveRoom();
    assert.match(H.status, /Waiting for another player/);
    H.net.leaveRoom();
    assert.equal(H.view, null);
    const A = await browser('host-');
    A.net.host({ cid: token(5), name: 'Alone', room: null, host: true }, 'ROOMB', false);
    tick(10);
    A.net.leaveRoom();
    assert.equal(A.view, null, 'alone, the host just leaves');
  });

  test('the host is warned before closing a tab others are playing in, and told once that it runs the game', async () => {
    const H = await browser('host-');
    H.net.host({ cid: token(1), name: 'Host', room: null, host: true }, ROOM, false);
    tick(10);
    assert.equal(H.net.hostingForOthers(), false, 'nobody else here');
    const P = await browser();
    P.net.join({ cid: token(2), name: 'Pat', room: null, host: false }, ROOM);
    tick(20);
    assert.equal(H.net.hostingForOthers(), true);
    assert.equal(H.toasts.filter((m) => /You’re hosting/.test(m)).length, 1);
    P.net.leave();
    tick(20);
    assert.equal(H.net.hostingForOthers(), false, 'Pat left on purpose');
    const W = await browser();
    W.net.join({ cid: token(3), name: 'Wes', room: null, host: false }, ROOM);
    tick(20);
    assert.equal(H.toasts.filter((m) => /You’re hosting/.test(m)).length, 1, 'only once');
    assert.equal(P.net.hostingForOthers(), false, 'players never get the warning');
  });

  test('a player whose host has gone is told the game is saved on the host’s device, and rejoins when it’s back', async () => {
    const { H, P } = await room();
    H.net.send({ type: 'chat', text: 'kept' });
    tick(10);
    H.net.leave(); // as good as closing the tab: the host's peer goes, and nobody is told
    tick(10000);
    assert.match(P.status, /offline/);
    tick(15000);
    assert.match(P.status, /seems to be closed.*saved in their browser/);
    hangConnects(1); // a try that neither connects nor fails says the same
    const said = new Set();
    for (let t = 0; t < 20000; t += 10) {
      tick(10);
      said.add(P.status);
    }
    assert.deepEqual([...said].filter((m) => !/seems to be closed/.test(m)), []);
    H.net.host({ cid: token(1), name: 'Host', room: ROOM, host: true }, ROOM, true);
    const t = until(() => backWith(P, H.view?.me));
    assert.ok(t <= 10000, `Pat was back after ${t} ms`);
    assert.equal(P.view.chat.at(-1).text, 'kept');
  });
});


/** The game as the host saved it (net.js saves every change once it holds the room code). */
const saved = (keyPrefix, code = ROOM) => JSON.parse(window.localStorage.getItem(keysFor(keyPrefix).host(code)));

describe('the symbol by each name', () => {
  test('a player’s symbol reaches the host’s game, and the host’s own too, if the site offers it', async () => {
    const H = await browser('host-');
    H.net.host({ cid: token(1), name: 'Host', mark: '🦉', room: null, host: true }, ROOM, false);
    tick(10);
    const P = await browser();
    P.net.join({ cid: token(2), name: 'Pat', mark: '🦊', room: null, host: false }, ROOM);
    tick(20);
    const raw = rawClient(roomPeer);
    tick(5);
    raw.conn.send({ t: 'hello', cid: token(3), name: 'Raw', mark: '<b>bold</b>', b: BUILD });
    tick(10);
    const S = saved('host-');
    assert.equal(S.players[H.view.me].mark, '🦉');
    assert.equal(S.players[P.view.me].mark, '🦊');
    const rawId = Object.keys(S.players).find((id) => S.players[id].name === 'Raw');
    assert.ok(rawId && !('mark' in S.players[rawId]), 'anything else is dropped');
  });

  test('someone coming back with another symbol, or none, has it changed', async () => {
    const { P } = await room();
    const id = P.view.me;
    P.net.join({ cid: token(2), name: 'Pat', mark: '🐝', room: null, host: false }, ROOM);
    tick(20);
    assert.equal(saved('host-').players[id].mark, '🐝');
    P.net.join({ cid: token(2), name: 'Pat', room: null, host: false }, ROOM);
    tick(20);
    assert.ok(!('mark' in saved('host-').players[id]));
  });

  test('a host who hands the game on keeps their symbol as a player, and the new host keeps theirs', async () => {
    const H = await browser('host-');
    H.net.host({ cid: token(1), name: 'Host', mark: '🦉', room: null, host: true }, ROOM, false);
    tick(10);
    const P = await browser('pat-');
    P.net.join({ cid: token(2), name: 'Pat', mark: '🦊', room: null, host: false }, ROOM);
    tick(20);
    const [hostId, patId] = [H.view.me, P.view.me];
    H.net.handOff(patId);
    tick(3000);
    const S = saved('pat-');
    assert.equal(S.host, patId);
    assert.equal(S.players[patId].mark, '🦊');
    assert.equal(S.players[hostId].mark, '🦉');
  });
});

describe('taking the room to another game', () => {
  test('everyone connected, watchers too, is told where to go, as who they are', async () => {
    const { H, P } = await room();
    const W = await browser();
    W.net.join({ cid: token(3), name: 'Wren', mark: '🌵', room: null, host: false }, ROOM);
    tick(20);
    assert.equal(P.net.moveRoom('crosstalk/', 'NEWRM'), null, 'only the host can');
    const host = H.net.moveRoom('crosstalk/', 'NEWRM');
    assert.deepEqual(host, { name: 'Host', mark: '' });
    tick(10);
    assert.deepEqual(P.goes, [{ game: 'crosstalk/', room: 'NEWRM', host: 'Host', name: 'Pat', mark: '' }]);
    assert.deepEqual(W.goes, [{ game: 'crosstalk/', room: 'NEWRM', host: 'Host', name: 'Wren', mark: '🌵' }]);
  });

  test('a go that isn’t well formed is ignored', async () => {
    fakeHost({ t: 'go', game: '../../evil', room: 'abc' });
    const P = await browser();
    P.net.join({ cid: token(2), name: 'Pat', room: null, host: false }, ROOM);
    tick(20);
    assert.deepEqual(P.goes, []);
  });

  test('stepping out leaves the room quietly: a reload won’t go back in, but Rejoin still offers it', async () => {
    const H = await browser('host-');
    H.net.host({ cid: token(1), name: 'Host', room: null, host: true }, ROOM, false);
    tick(10);
    const P = await browser('pat-');
    P.net.join({ cid: token(2), name: 'Pat', room: null, host: false }, ROOM);
    tick(20);
    const keys = keysFor('pat-');
    assert.ok(window.sessionStorage.getItem(keys.me));
    P.net.stepOut();
    assert.equal(window.sessionStorage.getItem(keys.me), null);
    assert.ok(window.localStorage.getItem(keys.last));
    assert.equal(P.left, 0, 'the page isn’t sent back to its landing form: it’s going elsewhere');
  });

  test('players who get there first wait for the host by name, and are in once the room opens', async () => {
    const P = await browser();
    P.net.join({ cid: token(2), name: 'Pat', room: null, host: false }, 'NEWRM', true, 'Ana');
    tick(20);
    assert.match(P.status, /Ana/);
    tick(5000);
    assert.equal(P.failed, null);
    assert.equal(P.view, null);
    const H = await browser('ana-');
    H.net.host({ cid: token(1), name: 'Ana', room: null, host: true }, 'NEWRM', false);
    tick(3000);
    assert.ok(P.view, 'Pat is in');
    assert.equal(Object.keys(H.view.players).length, 2);
    assert.equal(P.status, '');
  });

  test('a room left while waiting for its host doesn’t hurry the next join, somewhere else', async () => {
    const H = await browser('host-');
    H.net.host({ cid: token(1), name: 'Host', room: null, host: true }, ROOM, false);
    tick(10);
    const P = await browser();
    P.net.join({ cid: token(2), name: 'Pat', room: null, host: false }, 'NEWRM', true, 'Ana');
    tick(2000);
    P.net.leave();
    P.net.join({ cid: token(2), name: 'Pat', room: null, host: false }, ROOM);
    hangConnects(3); // a slow network: each try takes its full time
    tick(13000);
    assert.equal(P.failed, null, 'still trying, at the ordinary pace');
    assert.doesNotMatch(P.status, /Ana/);
  });

  test('arriving at a room that never opens gives up once the window is up, saying the room isn’t open', async () => {
    const P = await browser();
    P.net.join({ cid: token(2), name: 'Pat', room: null, host: false }, 'NEWRM', true, 'Ana');
    tick(15000);
    assert.equal(P.failed, null, 'waiting for Ana to open it, at first');
    const said = new Set();
    for (let ms = 0; ms < 20000 && !P.failed; ms += 10) {
      tick(10);
      said.add(P.status);
    }
    assert.equal(P.failed, 'That room isn’t open any more.');
    assert.equal(P.left, 1, 'back on the first page');
    assert.ok(![...said].some((m) => /seems to be closed/.test(m)), 'never that the game is saved on a host’s page');
  });

  test('a first try that hangs while the host is opening the room is given up on in seconds, not fifteen', async () => {
    const P = await browser();
    P.net.join({ cid: token(2), name: 'Pat', room: null, host: false }, 'NEWRM', true, 'Ana');
    hangConnects(1); // a try made before the room opened: the service holds it, and it never opens
    tick(1500);
    const H = await browser('ana-');
    H.net.host({ cid: token(1), name: 'Ana', room: null, host: true }, 'NEWRM', false);
    tick(6000);
    assert.ok(P.view, 'Pat is in well before an ordinary try would have timed out');
    assert.match(P.status, /^$/);
  });
});

describe('the heads-up before the room moves', () => {
  /** The host, Pat, and Wes watching. */
  async function three() {
    const { H, P } = await room();
    const W = await browser();
    W.net.join({ cid: token(3), name: 'Wes', room: null, host: false }, ROOM);
    tick(20);
    return { H, P, W };
  }

  test('everyone hears where the room is going a few seconds ahead, and goes when the host says go', async () => {
    const { H, P, W } = await three();
    assert.deepEqual(H.net.moveRoom('crosstalk/', 'NEWRM', 6000), { name: 'Host', mark: '' });
    assert.equal(H.net.moveRoom('crosstalk/', 'OTHER', 6000), null, 'one move at a time');
    tick(10);
    for (const b of [P, W]) {
      assert.deepEqual(b.soons, [{ game: 'crosstalk/', room: 'NEWRM', host: 'Host', wait: 6000, name: b === P ? 'Pat' : 'Wes' }]);
      assert.deepEqual(b.goes, [], 'nobody goes yet');
    }
    assert.equal(H.net.moveRoomNow(), true);
    assert.equal(H.net.moveRoomNow(), false, 'only once');
    tick(10);
    assert.deepEqual(P.goes, [{ game: 'crosstalk/', room: 'NEWRM', host: 'Host', name: 'Pat', mark: '' }]);
    assert.equal(W.goes.length, 1);
  });

  test('the host can call it off, and then go never comes', async () => {
    const { H, P, W } = await three();
    H.net.moveRoom('crosstalk/', 'NEWRM', 6000);
    tick(10);
    H.net.callOffMove();
    tick(10);
    assert.equal(P.offs, 1);
    assert.equal(W.offs, 1);
    assert.equal(H.net.moveRoomNow(), false);
    tick(10);
    assert.deepEqual(P.goes, []);
    assert.ok(H.net.moveRoom('crosstalk/', 'NEWRM', 6000), 'the host can try again later');
  });

  test('someone who arrives during the heads-up gets it too, with the time that’s left', async () => {
    const { H } = await room();
    H.net.moveRoom('crosstalk/', 'NEWRM', 6000);
    tick(2000);
    const L = await browser();
    L.net.join({ cid: token(5), name: 'Late', room: null, host: false }, ROOM);
    tick(20);
    assert.equal(L.soons.length, 1);
    assert.ok(L.soons[0].wait <= 4000 && L.soons[0].wait > 3900, `${L.soons[0].wait} ms left`);
  });

  test('a host who hands the game on calls the move off, on their page and everyone else’s', async () => {
    const { H, P, W } = await three();
    H.net.moveRoom('crosstalk/', 'NEWRM', 6000);
    tick(10);
    H.net.handOff(P.view.me);
    tick(10);
    assert.equal(H.offs, 1);
    assert.equal(P.offs, 1);
    assert.equal(W.offs, 1);
    assert.equal(H.net.moveRoomNow(), false);
  });

  test('a host who leaves calls the move off as the check before the hand-off starts, and the room can’t move during it', async () => {
    const { H, P, W } = await three();
    const [patPeer] = linkedPeers(findPeer(roomPeer)); // Pat joined first
    P.net.send({ type: 'chat', text: 'ready' }); // Pat was heard from last, so the check waits for Pat first
    tick(5);
    H.net.moveRoom('crosstalk/', 'NEWRM', 5000);
    tick(4500);
    goQuiet(patPeer); // Pat's answer won't come, so the check runs its whole second
    H.net.leaveRoom();
    assert.match(H.status, /Handing the game on/);
    tick(10);
    assert.deepEqual([H.offs, W.offs], [1, 1], 'called off at once, on the host’s page and the others’');
    tick(600); // the heads-up's time comes during the check
    assert.equal(H.net.moveRoomNow(), false);
    assert.equal(H.net.moveRoom('crosstalk/', 'NEWRM', 0), null, 'and no new move can start');
    tick(3000);
    assert.deepEqual(W.goes, [], 'nobody is taken anywhere');
    assert.equal(W.view.host, W.view.me, 'Wes has the game');
  });

  test('a game starting during the heads-up calls the move off, on the host’s page and everyone’s', async () => {
    const { H, P, W } = await three();
    H.net.moveRoom('crosstalk/', 'NEWRM', 6000);
    tick(10);
    H.net.send({ type: 'start' }); // a rematch would do the same
    tick(10);
    assert.notEqual(H.view.phase, 'lobby');
    assert.deepEqual([H.offs, P.offs, W.offs], [1, 1, 1]);
    assert.equal(H.net.moveRoomNow(), false);
    tick(10);
    assert.deepEqual(P.goes, [], 'nobody is taken out of the game');
    assert.equal(H.net.moveRoom('crosstalk/', 'NEWRM', 6000), null, 'and the room can’t move until it’s over');
  });

  test('a host page held up past the time to go calls the move off, rather than taking everyone without warning', async () => {
    const { H, P } = await three();
    H.net.moveRoom('crosstalk/', 'NEWRM', 6000);
    tick(6000 + GO_LATE + 100); // a phone asleep, say: the page's own timer is that late
    assert.equal(H.net.moveRoomNow(), false);
    tick(10);
    assert.equal(P.offs, 1);
    assert.deepEqual(P.goes, []);
    assert.ok(H.net.moveRoom('crosstalk/', 'NEWRM', 6000), 'the host can try again');
    tick(6000 + GO_LATE - 100);
    assert.equal(H.net.moveRoomNow(), true, 'a moment late is still in time');
    tick(10);
    assert.equal(P.goes.length, 1);
  });

  test('a heads-up that isn’t well formed is ignored, and a long wait is cut short', async () => {
    fakeHost(
      { t: 'go-soon', game: '../../evil', room: 'abc', name: 'X', wait: 100 },
      { t: 'go-soon', game: 'crosstalk/', room: 'NEWRM', name: '<b>a very long name indeed, really</b>', wait: 1e9 },
      { t: 'go-soon', game: 'crosstalk/', room: 'NEWRM', name: 'Ana', wait: 'soon' },
    );
    const P = await browser();
    P.net.join({ cid: token(2), name: 'Pat', room: null, host: false }, ROOM);
    tick(20);
    assert.deepEqual(P.soons.map((s) => [s.host, s.wait]), [['<b>a very long name ', 15000], ['Ana', 0]]);
  });
});

describe('changing your symbol during a game', () => {
  test('a player’s new symbol reaches the host’s game and everyone’s views; anything else takes it off', async () => {
    const { H, P } = await room();
    const id = P.view.me;
    P.net.setMyMark('🐝');
    tick(10);
    assert.equal(saved('host-').players[id].mark, '🐝');
    assert.equal(H.view.players[id].mark, '🐝');
    assert.equal(P.view.players[id].mark, '🐝');
    P.net.setMyMark('<img src=x onerror=alert(1)>');
    tick(10);
    assert.ok(!('mark' in saved('host-').players[id]));
    const raw = rawClient(roomPeer);
    tick(5);
    hello(raw, token(7), 'Raw');
    tick(5);
    raw.conn.send({ t: 'mark', mark: { toString: '🦊' } });
    tick(10);
    const rawId = Object.keys(saved('host-').players).find((x) => saved('host-').players[x].name === 'Raw');
    assert.ok(!('mark' in saved('host-').players[rawId]));
  });

  test('changing symbol over and over sends everyone views only a few times, and the last one still gets there', async () => {
    const { H, P } = await room();
    const id = P.view.me;
    const before = P.views;
    const picks = ['🦊', '🐙', '🦉', '🐢', '🦄', '🐝', '🌵'];
    for (const m of picks) P.net.setMyMark(m);
    tick(10);
    assert.equal(P.views - before, 4, 'views for the first few only');
    assert.equal(P.view.players[id].mark, '🐢');
    tick(10000);
    assert.equal(P.view.players[id].mark, '🌵', 'the latest goes out a little later');
    assert.equal(H.view.players[id].mark, '🌵');
    assert.equal(saved('host-').players[id].mark, '🌵');
    assert.equal(P.views - before, 5, 'once, for all the ones held back');
  });

  test('the host can change theirs too, and a hand-off keeps it', async () => {
    const H = await browser('host-');
    H.net.host({ cid: token(1), name: 'Host', room: null, host: true }, ROOM, false);
    tick(10);
    const P = await browser('pat-');
    P.net.join({ cid: token(2), name: 'Pat', room: null, host: false }, ROOM);
    tick(20);
    const hostId = H.view.me;
    H.net.setMyMark('🦉');
    tick(10);
    assert.equal(P.view.players[hostId].mark, '🦉');
    H.net.handOff(P.view.me);
    tick(3000);
    assert.equal(saved('pat-').players[hostId].mark, '🦉');
  });
});

describe('reactions', () => {
  /** The host, Pat, and Wes watching. */
  async function three() {
    const { H, P } = await room();
    const W = await browser();
    W.net.join({ cid: token(3), name: 'Wes', mark: '🌵', room: null, host: false }, ROOM);
    tick(20);
    return { H, P, W };
  }

  test('a reaction reaches everyone in the room, the sender too, with who sent it, and isn’t kept', async () => {
    const { H, P, W } = await three();
    W.net.react('👏');
    tick(10);
    const from = W.view.me;
    for (const b of [H, P, W]) assert.deepEqual(b.reacts, [{ e: '👏', from, name: 'Wes', mark: '🌵' }]);
    H.net.react('🔥');
    tick(10);
    assert.deepEqual(P.reacts.at(-1), { e: '🔥', from: H.view.me, name: 'Host', mark: '' });
    assert.ok(!JSON.stringify(saved('host-')).includes('👏'), 'nothing of it is saved');
    assert.equal(H.view.chat.length, 0, 'and it isn’t a chat message');
  });

  test('only the site’s reactions are passed on, and only a few at a time from each person', async () => {
    const { H, P, W } = await three();
    P.net.react('💩');
    P.net.react('<b>');
    tick(10);
    assert.deepEqual(H.reacts, []);
    for (let i = 0; i < 6; i++) P.net.react('😂');
    W.net.react('😮');
    tick(10);
    assert.equal(H.reacts.filter((r) => r.e === '😂').length, 4, 'a burst is cut off');
    assert.equal(H.reacts.filter((r) => r.e === '😮').length, 1, 'someone else isn’t held up by it');
    tick(4000);
    P.net.react('😂');
    tick(10);
    assert.equal(W.reacts.filter((r) => r.e === '😂').length, 5, 'after a few seconds, more get through');
  });

  test('a page holds back its own reactions past what the host passes on, and says how long until the next', async () => {
    const { H, P } = await room();
    const waits = [];
    for (let i = 0; i < REACT_MAX + 2; i++) {
      waits.push(P.net.react('👏'));
      tick(100);
    }
    assert.deepEqual(waits, [0, 0, 0, 0, 3600, 3500], 'until the first of them is 4 seconds old');
    assert.equal(H.reacts.length, REACT_MAX);
    tick(3400);
    assert.equal(P.net.react('👏'), 0);
    tick(10);
    assert.equal(H.reacts.length, REACT_MAX + 1);
    // a page that doesn't hold back is still cut off by the host
    const raw = rawClient(roomPeer);
    tick(5);
    hello(raw, token(7), 'Raw');
    tick(5);
    for (let i = 0; i < 6; i++) raw.conn.send({ t: 'react', e: '😂' });
    tick(10);
    assert.equal(H.reacts.filter((r) => r.e === '😂').length, REACT_MAX);
  });

  test('a reaction a host sends is checked before it’s shown', async () => {
    fakeHost(
      { t: 'react', e: '<img src=x onerror=alert(1)>', from: 'x', name: 'X', mark: '' },
      { t: 'react', e: '👍', from: 'x', name: '<b>someone with a very long name</b>', mark: '<b>' },
      { t: 'react', e: '👍', from: 5, name: 'Y', mark: '' },
    );
    const P = await browser();
    P.net.join({ cid: token(2), name: 'Pat', room: null, host: false }, ROOM);
    tick(20);
    assert.deepEqual(P.reacts, [{ e: '👍', from: 'x', name: '<b>someone with a ve', mark: '' }]);
  });
});

describe('waking up', () => {
  /** Ticks until `done()`, up to `max` ms; returns how long it took. */
  const until = (done, max = 30000) => {
    let t = 0;
    while (!done() && t < max) {
      tick(10);
      t += 10;
    }
    return t;
  };

  test('a player whose link died while the phone slept finds out in seconds, and is back', async () => {
    const { H, P } = await room();
    const host = findPeer(roomPeer);
    const before = host.conns.length;
    goQuiet(host); // nothing gets through, and neither end hears it closed
    P.net.checkConnection(); // the page is back in view
    const t = until(() => host.conns.length > before && H.view.players[P.view.me].online && P.status === '', 10000);
    assert.ok(t <= 4500, `Pat was back on a new link after ${t} ms`);
    H.net.send({ type: 'chat', text: 'hello again' });
    tick(10);
    assert.equal(P.view.chat.at(-1).text, 'hello again');
  });

  test('a link that’s fine is left alone', async () => {
    const { P } = await room();
    const host = findPeer(roomPeer);
    const before = host.conns.length;
    P.net.checkConnection();
    tick(10000);
    assert.equal(host.conns.length, before, 'no new connection');
    assert.equal(P.status, '');
  });

  test('a player waiting for the host tries again at once, instead of at the next retry', async () => {
    const { H, P } = await room();
    H.net.leave(); // as good as closing the tab
    tick(130000); // by now the player tries only every ten seconds
    H.net.host({ cid: token(1), name: 'Host', room: ROOM, host: true }, ROOM, true);
    tick(5);
    tick(100);
    assert.notEqual(P.status, '', 'still waiting for the next try');
    P.net.checkConnection();
    tick(100);
    assert.equal(P.status, '');
    assert.equal(P.view.host, H.view.me);
  });

  test('a host that lost the connection service gets back on it at once', async () => {
    const { H } = await room();
    const host = findPeer(roomPeer);
    loseSignal(host);
    H.net.checkConnection();
    assert.equal(host.reconnects, 1);
    assert.equal(host.disconnected, false);
    H.net.checkConnection();
    assert.equal(host.reconnects, 1, 'not again while it’s on');
  });

  test('a host whose room PeerJS gave up on opens it again at once, and players find it', async () => {
    const { H, P } = await room();
    findPeer(roomPeer).destroy();
    tick(2);
    H.net.checkConnection();
    tick(2);
    assert.ok(findPeer(roomPeer) && !findPeer(roomPeer).destroyed, 'the room is open again');
    until(() => P.status === '' && H.view.players[P.view.me].online);
    assert.equal(P.view.host, H.view.me);
  });
});

describe('coming back to a room', () => {
  test('a host who takes the room back to a game reopens its room as it was, and players come back as themselves', async () => {
    const H = await browser('host-');
    H.net.host({ cid: token(1), name: 'Host', room: null, host: true }, ROOM, false);
    tick(10);
    const P = await browser('pat-');
    P.net.join({ cid: token(2), name: 'Pat', room: null, host: false }, ROOM);
    tick(20);
    H.net.send({ type: 'chat', text: 'from earlier tonight' });
    tick(10);
    const [hostId, patId] = [H.view.me, P.view.me];
    assert.equal(P.view.mySeat, 'B');
    // everyone goes to the other game, and comes back later
    H.net.stepOut();
    P.net.stepOut();
    tick(60000);
    const again = roomToReopen(keysFor('host-'));
    assert.deepEqual(again, { room: ROOM, cid: token(1) });
    assert.equal(tokenFor(keysFor('pat-'), ROOM), token(2));
    assert.equal(tokenFor(keysFor('host-'), ROOM), null, 'the host’s own token is never used to join as a player: the host would turn it away');
    assert.equal(roomToReopen(keysFor('pat-')), null, 'only the browser that hosted it reopens it');
    H.net.host({ cid: again.cid, name: 'Host', room: null, host: true }, again.room, true);
    P.net.join({ cid: tokenFor(keysFor('pat-'), ROOM), name: 'Pat', room: null, host: false }, ROOM, true, 'Host');
    tick(3000);
    assert.equal(H.view.me, hostId);
    assert.equal(P.view.me, patId);
    assert.equal(P.view.mySeat, 'B', 'in the same seat');
    assert.equal(P.view.chat[0].text, 'from earlier tonight');
  });

  test('two tabs of one browser following the room each go in as themselves, and come back as themselves', async () => {
    const H = await browser('host-');
    H.net.host({ cid: token(1), name: 'Host', room: null, host: true }, 'NEWRM', false);
    tick(10);
    const keys = keysFor('two-'); // the game's keys in the other browser, which both its tabs share
    switchTab('ana');
    const A = await browser('two-');
    A.net.join({ cid: tokenFor(keys, 'NEWRM', 'Ana') || token(2), name: 'Ana', room: null, host: false }, 'NEWRM', true, 'Host');
    tick(3000);
    switchTab('bo');
    assert.equal(tokenFor(keys, 'NEWRM', 'Bo'), null, 'not Ana’s, though the browser’s last room is hers');
    const B = await browser('two-');
    B.net.join({ cid: tokenFor(keys, 'NEWRM', 'Bo') || token(3), name: 'Bo', room: null, host: false }, 'NEWRM', true, 'Host');
    tick(3000);
    assert.ok(A.view && B.view && A.view.me !== B.view.me, 'two players');
    assert.equal(A.failed, null, 'neither stepped the other out');
    assert.equal(Object.keys(H.view.players).length, 3);
    // each tab comes back to the room as itself; a tab opened afresh is the browser's last player there, under their name
    switchTab('ana');
    assert.equal(tokenFor(keys, 'NEWRM', 'Ana'), token(2));
    switchTab('bo');
    assert.equal(tokenFor(keys, 'NEWRM'), token(3));
    switchTab('new');
    assert.equal(tokenFor(keys, 'NEWRM', 'Bo'), token(3));
    assert.equal(tokenFor(keys, 'NEWRM', 'Ana'), null);
  });

  test('a room another tab of the browser is hosting isn’t reopened from this one', async () => {
    const keys = keysFor('two-');
    switchTab('one');
    const T = await browser('two-');
    T.net.host({ cid: token(1), name: 'Host', room: null, host: true }, 'NEWRM', false);
    tick(10);
    assert.deepEqual(roomToReopen(keys), { room: 'NEWRM', cid: token(1) }, 'this tab’s own room');
    switchTab('two');
    assert.equal(roomToReopen(keys), null, 'the browser’s last room there is open in the other tab');
    // once that tab has gone on from it with everyone, the room can come back from any tab (one opened afresh, say)
    switchTab('one');
    noteMovedOn(keys, JSON.parse(window.sessionStorage.getItem(keys.me)));
    T.net.stepOut();
    switchTab('two');
    assert.deepEqual(roomToReopen(keys), { room: 'NEWRM', cid: token(1) });
  });

  test('a host reopening a saved room moves its clocks on by the time it was closed', async () => {
    const H = await browser('host-');
    H.net.host({ cid: token(1), name: 'Host', room: null, host: true }, ROOM, false);
    tick(10);
    const keys = keysFor('host-');
    const openAt = () => JSON.parse(window.localStorage.getItem(keys.hostOpen(ROOM)));
    const first = openAt();
    assert.ok(Date.now() - first < 20, 'noted as the game is saved');
    tick(5000);
    assert.ok(openAt() > first, 'and every few seconds while it’s open');
    // the page goes with a turn clock 20 seconds from its end
    const s = saved('host-');
    s.deadline = s.turnEnds = Date.now() + 20000;
    window.localStorage.setItem(keys.host(ROOM), JSON.stringify(s));
    window.localStorage.setItem(keys.hostOpen(ROOM), JSON.stringify(Date.now()));
    H.net.stepOut();
    tick(60000);
    const back = Date.now();
    H.net.host({ cid: token(1), name: 'Host', room: null, host: true }, ROOM, true);
    tick(10);
    assert.equal(saved('host-').deadline, back + 20000, 'still 20 seconds to go');
    assert.equal(saved('host-').turnEnds, back + 20000);
    // a room saved before its page noted the time is reopened as it was
    H.net.stepOut();
    window.localStorage.removeItem(keys.hostOpen(ROOM));
    tick(60000);
    H.net.host({ cid: token(1), name: 'Host', room: null, host: true }, ROOM, true);
    tick(10);
    assert.equal(saved('host-').deadline, back + 20000);
  });

  test('a room isn’t reopened once its game is gone from this browser', async () => {
    const H = await browser('host-');
    H.net.host({ cid: token(1), name: 'Host', room: null, host: true }, ROOM, false);
    tick(10);
    H.net.stepOut();
    window.localStorage.removeItem(keysFor('host-').host(ROOM));
    assert.equal(roomToReopen(keysFor('host-')), null);
  });
});
