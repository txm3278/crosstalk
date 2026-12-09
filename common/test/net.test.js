// Tests for the shared networking (common/net.js), with a stand-in for PeerJS.
// Each test opens a room in one fake browser and joins from others. Run with: node --test
import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { resetNetwork, dropNext, rawClient, failSignIn, setReleaseDelay, hangConnects, Peer } from '../testing/fake-peer.js';
import { BUILD } from '../version.js';
import { keysFor } from '../storage.js';
import * as outrank from '../../outrank/js/rules.js';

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
  const b = { net, view: null, status: '', toasts: [], failed: null, left: 0, goes: [] };
  net.init({
    game: outrank,
    idPrefix: PREFIX,
    keys: keysFor(keyPrefix || `b${copies}-`),
    onUpdate(p) {
      if ('view' in p) b.view = p.view;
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
/** A stand-in host that answers every hello with `reply`, to play a host on another build. */
function fakeHost(reply) {
  const peer = new Peer(roomPeer);
  peer.on('connection', (c) => c.on('data', (m) => m.t === 'hello' && c.send(reply)));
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
