// Tests for the votes for what to play next (net.js): between games each player says which game they'd
// like, the host counts them and sends everyone the count, and the host's "Play something else" box shows
// it (moveRoomBox in games.js). The networking runs on the stand-in for PeerJS, as in net.test.js.
import { resetNetwork, rawClient, findPeer } from '../testing/fake-peer.js'; // also a stand-in for the browser's storage
import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { keysFor } from '../storage.js';
import { moveRoomBox, votesLine, noteVotes } from '../games.js';
import { BUILD } from '../version.js';
import * as outrank from '../../outrank/js/rules.js';

const tick = (ms) => {
  for (let i = 0; i < ms; i++) mock.timers.tick(1);
};
const token = (n) => 'token' + String(n).padStart(8, '0');
const ROOM = 'ROOMA';
const roomPeer = 'vote-v1-' + ROOM.toLowerCase();

let copies = 0;
/** A browser tab running its own copy of net.js, noting each count of votes it's sent. */
async function browser(keyPrefix = null) {
  const net = await import(`../net.js?votes=${++copies}`);
  const b = { net, view: null, counts: [] };
  net.init({
    game: outrank,
    idPrefix: 'vote-v1-',
    keys: keysFor(keyPrefix || `v${copies}-`),
    onUpdate(p) {
      if ('view' in p) b.view = p.view;
    },
    onVotes: (v) => b.counts.push(v),
  });
  return b;
}
/** Ana hosting, Bo seated, and Cy watching. */
async function room() {
  const H = await browser('ana-');
  H.net.host({ cid: token(1), name: 'Ana', room: null, host: true }, ROOM, false);
  tick(10);
  const P = await browser('bo-');
  P.net.join({ cid: token(2), name: 'Bo', room: null, host: false }, ROOM);
  tick(20);
  const W = await browser('cy-');
  W.net.join({ cid: token(3), name: 'Cy', room: null, host: false }, ROOM);
  tick(20);
  return { H, P, W };
}
const latest = (b) => b.counts.at(-1);

beforeEach(() => {
  resetNetwork();
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
});
afterEach(() => {
  mock.timers.reset();
  noteVotes({});
});

describe('votes for what’s next', () => {
  test('everyone’s vote is counted, watchers’ and the host’s too, and everyone hears the count', async () => {
    const { H, P, W } = await room();
    P.net.vote('crosstalk/');
    W.net.vote('crosstalk/');
    H.net.vote('outrank/');
    tick(300);
    for (const b of [H, P, W]) assert.deepEqual(latest(b), { 'crosstalk/': 2, 'outrank/': 1 });
    P.net.vote('outrank/'); // changed their mind
    W.net.vote(''); // took it back
    tick(300);
    assert.deepEqual(latest(W), { 'outrank/': 2 });
  });

  test('a burst of votes goes out as one count, and nothing goes out when the count is the same', async () => {
    const { H, P } = await room();
    const before = P.counts.length;
    for (let i = 0; i < 20; i++) P.net.vote(i % 2 ? 'crosstalk/' : 'outrank/');
    tick(300);
    assert.equal(P.counts.length - before, 1);
    assert.deepEqual(latest(H), { 'crosstalk/': 1 }, 'the last one counts');
    H.net.send({ type: 'chat', text: 'no news' });
    tick(300);
    assert.equal(P.counts.length - before, 1);
  });

  test('only games’ folders count, and only from players in the room', async () => {
    const { H } = await room();
    const raw = rawClient(roomPeer);
    tick(5);
    raw.conn.send({ t: 'vote', g: 'crosstalk/' }); // not introduced yet
    raw.conn.send({ t: 'hello', cid: token(9), name: 'Raw', b: BUILD });
    tick(10);
    for (const g of ['../../evil/', '<b>/', 'CROSSTALK/', 5, { x: 1 }]) raw.conn.send({ t: 'vote', g });
    tick(300);
    assert.deepEqual(latest(H) || {}, {});
    raw.conn.send({ t: 'vote', g: 'quiz/' }); // a game this page doesn't know is counted, but shown nowhere (setup.js)
    tick(300);
    assert.deepEqual(latest(H), { 'quiz/': 1 });
  });

  test('someone who goes offline drops out of the count, and is back in it when they come back', async () => {
    const { H, P } = await room();
    P.net.vote('crosstalk/');
    tick(300);
    assert.deepEqual(latest(H), { 'crosstalk/': 1 });
    P.net.stepOut(); // a reload, say: the page sends its vote again as it reconnects
    tick(300);
    assert.deepEqual(latest(H), {});
    P.net.vote('crosstalk/'); // gone from the room: nothing to send it to
    P.net.join({ cid: token(2), name: 'Bo', room: null, host: false }, ROOM);
    tick(20);
    P.net.vote('crosstalk/');
    tick(300);
    assert.deepEqual(latest(H), { 'crosstalk/': 1 });
  });

  test('a page sends its vote again when it reconnects, so a hand-off keeps everyone’s votes', async () => {
    const { H, P, W } = await room();
    P.net.vote('crosstalk/');
    W.net.vote('crosstalk/');
    H.net.vote('outrank/');
    tick(300);
    H.net.handOff(P.view.me); // Ana stays, as a player now
    tick(3000);
    assert.equal(P.view.host, P.view.me);
    tick(300);
    assert.deepEqual(latest(P), { 'crosstalk/': 2, 'outrank/': 1 });
  });

  test('a game starting clears the votes, and none are taken during it', async () => {
    const { H, P } = await room();
    P.net.vote('crosstalk/');
    tick(300);
    H.net.send({ type: 'start' });
    tick(300);
    assert.equal(H.view.phase, 'opening');
    assert.deepEqual(latest(P), {});
    P.net.vote('crosstalk/');
    tick(300);
    assert.deepEqual(latest(H), {});
  });

  test('a count a host sends is checked before it’s shown', async () => {
    const { H, P } = await room();
    tick(10);
    const conn = findPeer(roomPeer).conns.find((c) => c.open && c.cid === P.view.me);
    conn.send({ t: 'votes', v: JSON.parse('{ "outrank/": 3, "<img>/": 1, "__proto__": 2, "crosstalk/": 1e9, "x/": -1, "y/": 1.5 }') });
    tick(10);
    assert.deepEqual(latest(P), { 'outrank/': 3, 'crosstalk/': 99 });
    conn.send({ t: 'votes', v: ['outrank/'] });
    tick(10);
    assert.deepEqual(latest(P), {});
    assert.ok(H.view, 'the host is fine');
  });
});

describe('the host’s box for playing something else', () => {
  test('it shows the count of votes under the buttons, this game’s as “same again”, most first', () => {
    assert.equal(votesLine('outrank/', {}), '');
    assert.doesNotMatch(moveRoomBox('outrank/', null, {}), /nextvotes/);
    const box = moveRoomBox('outrank/', null, { 'outrank/': 1, 'crosstalk/': 3, 'quiz/': 2 });
    assert.match(box, /<p class="nextvotes">Votes for what’s next: Crosstalk 3, same again 1<\/p>/);
    assert.match(box, /data-act="move-game" data-game="crosstalk\/"/, 'the buttons are as they were');
  });

  test('called as the games call it, it shows the votes the page noted last', () => {
    noteVotes({ 'outrank/': 2 });
    assert.match(moveRoomBox('crosstalk/', null), /Votes for what’s next: Outrank 2/);
    noteVotes(/** @type {any} */ ('nonsense'));
    assert.doesNotMatch(moveRoomBox('crosstalk/', null), /nextvotes/);
  });
});
