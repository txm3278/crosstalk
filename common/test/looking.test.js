// Tests for who's looking (net.js, looking.js): each page tells the host when it goes out of sight and
// when it's back, the host puts it on the player's record, and every game shows a small mark by the name
// in its player list. The networking runs on the stand-in for PeerJS, as in net.test.js; the screens are
// drawn with the stand-in for the page, as in each game's ui tests.
import { resetNetwork, findPeer, rawClient } from '../testing/fake-peer.js'; // also a stand-in for the browser's storage
import { page } from '../testing/dom-stub.js';
import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { keysFor } from '../storage.js';
import { lookOf, lookHtml, LOOK_TEXT } from '../looking.js';
import { LOOK_MAX, LOOK_WINDOW } from '../net.js';
import { BUILD } from '../version.js';
import * as outrank from '../../outrank/js/rules.js';
import * as crosstalk from '../../crosstalk/js/rules.js';
import * as whereabouts from '../../whereabouts/js/rules.js';
import * as outrankUi from '../../outrank/js/ui.js';
import * as crosstalkUi from '../../crosstalk/js/ui.js';
import * as whereaboutsUi from '../../whereabouts/js/ui.js';

const tick = (ms) => {
  for (let i = 0; i < ms; i++) mock.timers.tick(1);
};
const token = (n) => 'token' + String(n).padStart(8, '0');
const ROOM = 'ROOMA';
const roomPeer = 'look-v1-' + ROOM.toLowerCase();

let copies = 0;
/** A browser tab running its own copy of net.js, counting the views it's sent. */
async function browser() {
  const net = await import(`../net.js?looking=${++copies}`);
  const b = { net, view: null, views: 0 };
  net.init({
    game: outrank,
    idPrefix: 'look-v1-',
    keys: keysFor(`l${copies}-`),
    onUpdate(p) {
      if (!('view' in p)) return;
      b.view = p.view;
      b.views++;
    },
  });
  return b;
}
/** Ana hosting, Bo and Cy in the room. */
async function room({ boAway = false } = {}) {
  const H = await browser();
  H.net.host({ cid: token(1), name: 'Ana', room: null, host: true }, ROOM, false);
  tick(10);
  const P = await browser();
  if (boAway) P.net.lookAway(true);
  P.net.join({ cid: token(2), name: 'Bo', room: null, host: false }, ROOM);
  tick(20);
  const W = await browser();
  W.net.join({ cid: token(3), name: 'Cy', room: null, host: false }, ROOM);
  tick(20);
  return { H, P, W };
}
/** Whether `b`'s view shows `who` (a browser) with their page out of sight. */
const away = (b, who) => b.view.players[who.view.me].elsewhere === true;

beforeEach(() => {
  resetNetwork();
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
});
afterEach(() => mock.timers.reset());

describe('who’s looking', () => {
  test('a page going out of sight is marked in everyone’s view, and the mark goes when it’s back', async () => {
    const { H, P, W } = await room();
    assert.equal(away(W, P), false);
    P.net.lookAway(true);
    tick(10);
    for (const b of [H, P, W]) assert.equal(away(b, P), true, 'everyone sees it, Bo too');
    P.net.lookAway(true); // the same again: nothing to send
    P.net.lookAway(false);
    tick(10);
    for (const b of [H, P, W]) assert.equal(away(b, P), false);
    assert.ok(!('elsewhere' in W.view.players[P.view.me]), 'nothing at all while in sight');
  });

  test('the host’s own page is marked the same way', async () => {
    const { H, P } = await room();
    H.net.lookAway(true);
    tick(10);
    assert.equal(away(P, H), true);
    H.net.lookAway(false);
    tick(10);
    assert.equal(away(P, H), false);
  });

  test('a page out of sight as it connects says so in its hello; a host that’s new starts afresh, and each page says again', async () => {
    const { H, P, W } = await room({ boAway: true });
    assert.equal(away(W, P), true, 'in the hello');
    // the host reloads: it marks nobody but itself, and Bo, still out of sight, says so again as he's back
    H.net.lookAway(true);
    H.net.stepOut();
    tick(1000);
    H.net.host({ cid: token(1), name: 'Ana', room: null, host: true }, ROOM, true);
    tick(10);
    assert.equal(away(H, H), true, 'the host’s own page, as it is');
    assert.equal(H.view.players[P.view.me].elsewhere, undefined, 'not until Bo is back');
    tick(6000);
    assert.equal(H.view.players[P.view.me].online, true);
    assert.equal(away(H, P), true);
    assert.equal(away(H, W), false);
  });

  test('a player who goes offline loses the mark: being offline says more', async () => {
    const { H, P, W } = await room();
    P.net.lookAway(true);
    tick(10);
    const bo = P.view.me;
    P.net.leave();
    tick(500);
    assert.equal(W.view.players[bo]?.online ?? false, false);
    assert.equal(W.view.players[bo]?.elsewhere, undefined);
    assert.equal(H.view.players[bo]?.elsewhere, undefined);
  });

  test('flicking between apps sends only so much: the page holds back, the host’s views too, and how it ends up gets through', async () => {
    const { H, P, W } = await room();
    // the host's end of Bo's connection: every message Bo's page sends arrives there
    const end = findPeer(roomPeer).conns.find((c) => c.open && c.cid === P.view.me);
    let sent = 0;
    end.on('data', (m) => m.t === 'elsewhere' && sent++);
    const before = W.views;
    for (let i = 0; i < 10; i++) P.net.lookAway(i % 2 === 0); // out, back, out, back… ending back in sight
    P.net.lookAway(true); // and out of sight once more
    tick(10);
    assert.equal(sent, LOOK_MAX, 'the page sent only so many');
    assert.ok(W.views - before <= LOOK_MAX, 'and everyone got only so many new views');
    tick(LOOK_WINDOW);
    assert.equal(sent, LOOK_MAX + 1, 'then how it is now');
    assert.equal(away(W, P), true);
    assert.equal(away(H, P), true);
  });

  test('the host sends views for only so many changes from each player, whatever a page sends', async () => {
    const { H, P, W } = await room();
    const raw = rawClient(roomPeer);
    tick(10);
    raw.conn.send({ t: 'hello', cid: token(9), name: 'Mallory', b: BUILD });
    tick(10);
    const mallory = Object.keys(H.view.players).find((id) => H.view.players[id].name === 'Mallory');
    const before = W.views;
    for (let i = 0; i < 20; i++) raw.conn.send({ t: 'elsewhere', on: i % 2 === 0 });
    tick(10);
    assert.ok(W.views - before <= LOOK_MAX);
    raw.conn.send({ t: 'elsewhere', on: true });
    tick(LOOK_WINDOW + 10);
    assert.equal(W.view.players[mallory].elsewhere, true, 'the last word, once the limit lets it out');
    raw.conn.send({ t: 'elsewhere', on: 'yes' }); // not true: in sight
    tick(LOOK_WINDOW + 10);
    assert.equal(W.view.players[mallory].elsewhere, undefined);
    assert.equal(P.view.players[mallory].elsewhere, undefined);
  });
});

describe('who’s looking, on the screen', () => {
  test('the view says it only for someone online whose page is out of sight, and never for the bot', () => {
    assert.deepEqual(lookOf({ online: true, elsewhere: true }), { elsewhere: true });
    assert.deepEqual(lookOf({ online: false, elsewhere: true }), {});
    assert.deepEqual(lookOf({ online: true }), {});
    assert.deepEqual(lookOf({ online: true, elsewhere: true, bot: true }), {});
    assert.deepEqual(lookOf(null), {});
    assert.equal(lookHtml({ online: true }), '');
    assert.match(lookHtml({ online: true, elsewhere: true }), new RegExp(`<em class="look" role="img" aria-label="${LOOK_TEXT}" title="${LOOK_TEXT}">💤</em>`), 'one text, heard and seen');
  });

  /** Draws a game's screen for player `me`, with player `out` out of sight, through the game's own cleaning. */
  function drawWith(rules, ui, S, me, out) {
    S.players[out].elsewhere = true;
    const view = JSON.parse(JSON.stringify(rules.viewFor(S, me)));
    assert.equal(view.players[out].elsewhere, true, 'in the view');
    assert.ok(ui.VIEW_SHAPE.flags.includes('elsewhere'), 'a field the screen knows how to clean');
    view.players[out].elsewhere = '<b>yes</b>'; // as a doctored view might have it
    ui.state.view = ui.cleanView(view);
    assert.equal(ui.state.view.players[out].elsewhere, true);
    ui.state.viewAt = Date.now();
    ui.render();
    return page();
  }
  const marks = (html) => (html.match(/class="look"/g) || []).length;

  test('every game marks them in its player list, the same way', () => {
    // Crosstalk: the waiting room's team lists
    const C = crosstalk.newGame('ABCDE', 'h');
    for (const [id, name] of [['h', 'Host'], ['p2', 'Pat'], ['p3', 'Sam'], ['p4', 'Alex']]) crosstalk.addPlayer(C, id, name);
    assert.equal(marks(drawWith(crosstalk, crosstalkUi, C, 'h', 'p2')), 1);
    // Outrank: the list of players
    const O = outrank.newGame('ABCDE', 'h');
    outrank.addPlayer(O, 'h', 'Host');
    outrank.addPlayer(O, 'p2', 'Pat');
    assert.ok(marks(drawWith(outrank, outrankUi, O, 'h', 'p2')) >= 1);
    // Whereabouts: who'd play
    const W = whereabouts.newGame('ABCDE', 'h');
    for (const [id, name] of [['h', 'Host'], ['p2', 'Pat'], ['p3', 'Sam']]) whereabouts.addPlayer(W, id, name);
    assert.ok(marks(drawWith(whereabouts, whereaboutsUi, W, 'h', 'p2')) >= 1);
  });
});
