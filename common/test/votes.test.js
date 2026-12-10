// Tests for the votes for what to play next (net.js): on a game's result each player says which game
// they'd like, the host counts them and sends everyone the count and their own vote, and the host's "Play
// something else" box shows it (moveRoomBox in games.js). The networking runs on the stand-in for PeerJS,
// as in net.test.js.
import { resetNetwork, rawClient, findPeer } from '../testing/fake-peer.js'; // also a stand-in for the browser's storage
import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { keysFor } from '../storage.js';
import { moveRoomBox, votesLine, noteVotes, mostVoted, votedPick } from '../games.js';
import { focusClashes } from '../testing/random.js';
import { BUILD } from '../version.js';
import * as outrank from '../../outrank/js/rules.js';

const tick = (ms) => {
  for (let i = 0; i < ms; i++) mock.timers.tick(1);
};
const token = (n) => 'token' + String(n).padStart(8, '0');
const ROOM = 'ROOMA';
const roomPeer = 'vote-v1-' + ROOM.toLowerCase();

let copies = 0;
/** A browser tab running its own copy of net.js, noting each count of votes it's sent, and its own vote with it. */
async function browser(keyPrefix = null) {
  const net = await import(`../net.js?votes=${++copies}`);
  const b = { net, view: null, counts: [], mines: [] };
  net.init({
    game: outrank,
    idPrefix: 'vote-v1-',
    keys: keysFor(keyPrefix || `v${copies}-`),
    onUpdate(p) {
      if ('view' in p) b.view = p.view;
    },
    onVotes(v, mine) {
      b.counts.push(v);
      b.mines.push(mine);
    },
  });
  return b;
}
/** Ana hosting, Bo seated, and Cy watching, on the result of a game (Bo resigned it), where the votes are taken. */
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
  playOne(H, P);
  assert.equal(H.view.phase, 'over');
  return { H, P, W };
}
let games = 0;
/** A game, which the second player resigns. Each is told apart, so net.js doesn't take one as the second click of a double click. */
function playOne(H, P) {
  H.net.send({ type: 'start', n: ++games });
  tick(10);
  P.net.send({ type: 'resign', n: games });
  tick(10);
}
const latest = (b) => b.counts.at(-1);
const mine = (b) => b.mines.at(-1);
/** The host's end of a player's connection, to send what a host running changed code might. */
const hostEnd = (b) => findPeer(roomPeer).conns.find((c) => c.open && c.cid === b.view.me);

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
    for (let i = 0; i < 6; i++) P.net.vote(i % 2 ? 'crosstalk/' : 'outrank/');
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
    assert.deepEqual(raw.got.findLast((m) => m.t === 'votes'), { t: 'votes', v: { 'quiz/': 1 }, mine: 'quiz/' }, 'each player is told their own');
  });

  test('the host takes only so many votes from one player at once, and a page holds back its own past that', async () => {
    const { H, P } = await room();
    const raw = rawClient(roomPeer);
    tick(5);
    raw.conn.send({ t: 'hello', cid: token(9), name: 'Raw', b: BUILD });
    tick(10);
    for (let i = 0; i < 30; i++) raw.conn.send({ t: 'vote', g: i < H.net.VOTE_MAX ? 'outrank/' : 'crosstalk/' });
    tick(300);
    assert.deepEqual(latest(H), { 'outrank/': 1 }, 'the ones past the limit went nowhere');
    tick(H.net.VOTE_WINDOW);
    raw.conn.send({ t: 'vote', g: 'crosstalk/' });
    tick(300);
    assert.deepEqual(latest(H), { 'crosstalk/': 1 }, 'and after a while it takes them again');
    for (let i = 0; i < P.net.VOTE_MAX; i++) assert.equal(P.net.vote(i % 2 ? '' : 'outrank/'), 0);
    const wait = P.net.vote('whereabouts/');
    assert.ok(wait > 0 && wait <= P.net.VOTE_WINDOW, 'it says how long until the next can go');
    tick(300);
    assert.deepEqual(latest(H), { 'crosstalk/': 1 }, 'not sent: the host would have dropped it');
    assert.equal(mine(P), '', 'nor kept as this page’s vote');
  });

  test('the waiting room takes no votes, and the room leaving the result clears them', async () => {
    const { H, P, W } = await room();
    P.net.vote('crosstalk/');
    W.net.vote('crosstalk/');
    tick(300);
    assert.deepEqual(latest(W), { 'crosstalk/': 2 });
    H.net.send({ type: 'reset' }); // back to the waiting room
    tick(300);
    assert.equal(H.view.phase, 'lobby');
    for (const b of [H, P, W]) assert.deepEqual(latest(b), {});
    assert.equal(mine(P), '', 'the page’s own vote is over too');
    P.net.vote('outrank/');
    tick(300);
    assert.deepEqual(latest(H), {}, 'nobody is asked here');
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
    for (const b of [H, P, W]) assert.deepEqual(latest(b), { 'crosstalk/': 2, 'outrank/': 1 });
    assert.deepEqual([mine(H), mine(P), mine(W)], ['outrank/', 'crosstalk/', 'crosstalk/']);
  });

  test('a new host’s count is everyone’s at once, even with no votes in it: the count from before doesn’t linger', async () => {
    const { H, P, W } = await room();
    H.net.vote('outrank/');
    tick(300);
    assert.deepEqual(latest(W), { 'outrank/': 1 });
    H.net.handOff(P.view.me, true); // Ana leaves, and her vote with her
    tick(3000);
    assert.equal(P.view.host, P.view.me);
    tick(300);
    assert.deepEqual(latest(P), {}, 'the new host’s own page');
    assert.deepEqual(latest(W), {}, 'and everyone else’s');
  });

  test('a host’s reload starts the count afresh on every page, and each page’s vote comes back into it', async () => {
    const { H, P, W } = await room();
    H.net.vote('outrank/');
    W.net.vote('crosstalk/');
    tick(300);
    H.net.stepOut(); // a reload: the votes are only ever in the host's memory
    tick(1000);
    H.net.host({ cid: token(1), name: 'Ana', room: null, host: true }, ROOM, true);
    tick(5000); // everyone is back in
    for (const b of [H, P, W]) assert.deepEqual(latest(b), { 'crosstalk/': 1 }, 'Cy’s page sent hers again; Ana’s reloaded page had none');
  });

  test('a page that reloads hears its own vote from the host, so it shows it pressed and can take it back', async () => {
    const { H, P } = await room();
    P.net.vote('crosstalk/');
    tick(300);
    P.net.stepOut(); // a reload: the page forgets its vote, but the host keeps it
    tick(300);
    P.net.join({ cid: token(2), name: 'Bo', room: null, host: false }, ROOM);
    tick(50);
    assert.equal(mine(P), 'crosstalk/');
    assert.deepEqual(latest(P), { 'crosstalk/': 1 });
    P.net.vote('');
    tick(300);
    assert.deepEqual(latest(H), {});
    assert.equal(mine(P), '');
  });

  test('a vote taken back while the connection was down is taken back at the host too, as the page reconnects', async () => {
    const { H, P } = await room();
    P.net.vote('crosstalk/');
    tick(300);
    hostEnd(P).close(); // the connection drops; the page reconnects after a few seconds
    tick(10);
    P.net.vote('');
    tick(5000);
    assert.ok(hostEnd(P), 'back in');
    assert.deepEqual(latest(H), {});
    assert.equal(mine(P), '');
  });

  test('a count already on its way when the page voted doesn’t undo its vote, but after a moment the host’s word stands', async () => {
    const { P } = await room();
    P.net.vote('crosstalk/');
    hostEnd(P).send({ t: 'votes', v: {}, mine: '' }); // sent before the host heard the vote
    tick(10);
    assert.equal(mine(P), 'crosstalk/');
    tick(3000);
    hostEnd(P).send({ t: 'votes', v: {}, mine: '' });
    tick(10);
    assert.equal(mine(P), '');
  });

  test('a game starting clears the votes, and none are taken during it', async () => {
    const { H, P } = await room();
    P.net.vote('crosstalk/');
    tick(300);
    H.net.send({ type: 'start', n: ++games });
    tick(300);
    assert.equal(H.view.phase, 'opening');
    assert.deepEqual(latest(P), {});
    assert.equal(mine(P), '');
    P.net.vote('crosstalk/');
    tick(300);
    assert.deepEqual(latest(H), {});
  });

  test('a count a host sends is checked before it’s shown', async () => {
    const { H, P } = await room();
    const conn = hostEnd(P);
    conn.send({ t: 'votes', v: JSON.parse('{ "outrank/": 3, "<img>/": 1, "__proto__": 2, "crosstalk/": 1e9, "x/": -1, "y/": 1.5 }'), mine: 'outrank/' });
    tick(10);
    assert.deepEqual(latest(P), { 'outrank/': 3, 'crosstalk/': 99 });
    assert.equal(mine(P), 'outrank/');
    conn.send({ t: 'votes', v: ['outrank/'], mine: '<img>/' });
    tick(10);
    assert.deepEqual(latest(P), {});
    assert.equal(mine(P), '', 'only a game’s folder');
    assert.ok(H.view, 'the host is fine');
  });
});

describe('the host’s box for playing something else', () => {
  test('it shows the count of votes under the buttons, this game’s as “same again”, most first', () => {
    assert.equal(votesLine('outrank/', {}), '');
    assert.doesNotMatch(moveRoomBox('outrank/', null, {}), /nextvotes/);
    const box = moveRoomBox('outrank/', null, { 'outrank/': 1, 'crosstalk/': 3, 'quiz/': 2 });
    assert.match(box, /<p class="nextvotes">Votes for what’s next: Crosstalk 3, same again 1 <button [^>]*data-act="pick-voted"[^>]*>Pick for us<\/button><\/p>/);
    assert.match(box, /data-act="move-game" data-game="crosstalk\/"/, 'the buttons are as they were');
  });

  test('called as the games call it, it shows the votes the page noted last', () => {
    noteVotes({ 'outrank/': 2 });
    assert.match(moveRoomBox('crosstalk/', null), /Votes for what’s next: Outrank 2/);
    noteVotes(/** @type {any} */ ('nonsense'));
    assert.doesNotMatch(moveRoomBox('crosstalk/', null), /nextvotes/);
  });
});

describe('pick for us', () => {
  test('the game with the most votes; a tie settled at random, and a pick made stands while it still leads', () => {
    assert.deepEqual(mostVoted({}), []);
    assert.deepEqual(mostVoted({ 'crosstalk/': 2, 'outrank/': 1 }), ['crosstalk/']);
    assert.deepEqual(mostVoted({ 'whereabouts/': 2, 'crosstalk/': 2, 'quiz/': 5 }), ['crosstalk/', 'whereabouts/'], 'games the site has, in its order');
    assert.equal(votedPick({}), '', 'nobody has voted');
    assert.equal(votedPick({ 'crosstalk/': 2, 'outrank/': 1 }, '', () => 0.99), 'crosstalk/');
    const tie = { 'whereabouts/': 2, 'crosstalk/': 2 };
    assert.equal(votedPick(tie, '', () => 0), 'crosstalk/');
    assert.equal(votedPick(tie, '', () => 0.999), 'whereabouts/');
    assert.equal(votedPick(tie, 'whereabouts/', () => 0), 'whereabouts/', 'asked again, it doesn’t toss again');
    assert.equal(votedPick({ 'crosstalk/': 3, 'whereabouts/': 2 }, 'whereabouts/', () => 0.99), 'crosstalk/', 'unless that one no longer leads');
  });

  test('the host’s box has it beside the votes, only once someone has voted, and asks “Sure?” with where it goes', () => {
    assert.doesNotMatch(moveRoomBox('outrank/', null, {}), /pick-voted/);
    const box = moveRoomBox('outrank/', null, { 'crosstalk/': 1 });
    assert.match(box, /data-act="pick-voted"[^>]*>Pick for us</);
    assert.deepEqual(focusClashes(box), [], 'its own focus key');
    const armed = moveRoomBox('outrank/', { key: 'pick:crosstalk/', at: Date.now() }, { 'crosstalk/': 1 });
    assert.match(armed, /data-act="pick-voted"[^>]*>Sure\? Take everyone to Crosstalk</);
    assert.match(armed, /data-game="crosstalk\/">Crosstalk</, 'Crosstalk’s own button isn’t asking');
    tick(3100);
    assert.match(moveRoomBox('outrank/', { key: 'pick:crosstalk/', at: Date.now() - 3100 }, { 'crosstalk/': 1 }), />Pick for us</, 'after a while it asks again');
  });
});
