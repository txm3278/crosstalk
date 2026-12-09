// Tests for the shared page pieces: QR codes, new chat messages, recent rooms,
// the home page's Rejoin card and scoreboard rows. Run with: node --test
import '../testing/fake-peer.js'; // a stand-in for the browser's storage
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import jsQR from 'jsqr';
import { qrModules, qrSvg } from '../qr.js';
import { newMessages } from '../chat.js';
import { keysFor, recentRoom, roomToOffer, noteMovedOn, notePlace, placeIn, placesIn, forgetPlace } from '../storage.js';
import { roomsToRejoin, showRooms } from '../home.js';
import { claimStatsRow } from '../scoreboard.js';
import { installDom, h } from '../testing/fake-dom.js';

/** Reads a QR code the way a phone would: drawn as pixels, then scanned. */
function scan(rows) {
  const S = 4, n = rows.length + 8, w = n * S; // 4 pixels a module, and the 4-module quiet zone
  const data = new Uint8ClampedArray(w * w * 4).fill(255);
  rows.forEach((row, y) => row.forEach((dark, x) => {
    if (!dark) return;
    for (let dy = 0; dy < S; dy++) {
      for (let dx = 0; dx < S; dx++) data.fill(0, (((y + 4) * S + dy) * w + (x + 4) * S + dx) * 4, (((y + 4) * S + dy) * w + (x + 4) * S + dx) * 4 + 3);
    }
  }));
  return jsQR(data, w, w)?.data;
}

describe('QR codes', () => {
  const links = [
    'https://txm3278.github.io/game-night/crosstalk/#ABCDE',
    'https://txm3278.github.io/game-night/outrank/#ZZZZZ',
    'http://localhost:8769/crosstalk/#QWERT',
    'https://a-much-longer-host-name.example.org/some/deeper/path/to/the/game-night/crosstalk/#HJKMN',
  ];
  for (const link of links) {
    test(`an invite scans as its link: ${link.slice(0, 40)}…`, () => {
      assert.equal(scan(qrModules(link)), link);
    });
  }

  test('an invite link makes a small code that a phone can read across a table', () => {
    const rows = qrModules(links[0]);
    assert.equal(rows.length, 33); // version 4
    assert.ok(rows.every((r) => r.length === rows.length));
  });

  test('the SVG has a white quiet zone, one square per dark module, and a label', () => {
    const rows = qrModules(links[0]);
    const svg = qrSvg(links[0], 'Room <ABCDE>');
    const n = rows.length + 8;
    assert.match(svg, new RegExp(`viewBox="0 0 ${n} ${n}"`));
    assert.match(svg, /<rect width="\d+" height="\d+" fill="#fff"\/>/);
    assert.equal((svg.match(/h1v1h-1z/g) || []).length, rows.flat().filter(Boolean).length);
    assert.match(svg, /aria-label="Room &lt;ABCDE&gt;"/, 'the label is escaped');
    assert.match(svg, /M4 4h1v1h-1z/, 'the top-left finder starts after the quiet zone');
  });
});

describe('new chat messages', () => {
  const m = (from, text, ts, n = undefined) => ({ from, text, ts, n });
  const a = m('p1', 'hi', 100), b = m('p2', 'hey', 200), c = m('p1', 'go', 300);

  test('go by the host’s numbering, which a hand-off keeps while it moves the times', () => {
    const x = m('p1', 'hi', 100, 7), y = m('p2', 'hi', 50, 9), z = m('p1', 'hi', 60, 12);
    assert.deepEqual(newMessages([x], [{ ...x, ts: 5000 }, { ...y, ts: 5100 }, { ...z, ts: 5200 }]).map((q) => q.n), [9, 12]);
    assert.deepEqual(newMessages([x, y], [{ ...x, ts: 1 }, { ...y, ts: 2 }]), []);
  });

  test('without numbers, are the ones after the last message already seen', () => {
    assert.deepEqual(newMessages([a], [a, b, c]), [b, c]);
    assert.deepEqual(newMessages([a, b, c], [a, b, c]), []);
    assert.deepEqual(newMessages([], [a]), [a]);
    assert.deepEqual(newMessages(undefined, undefined), []);
  });

  test('the same words sent twice both count', () => {
    const again = m('p1', 'hi', 160);
    assert.deepEqual(newMessages([a], [a, again]), [again]);
  });

  test('still found once old messages scroll out of the list', () => {
    assert.deepEqual(newMessages([a, b], [c]), [c]);
    assert.deepEqual(newMessages([a, b], [b, c]), [c]);
  });
});

describe('recent rooms', () => {
  const HOUR = 3600 * 1000, now = 1_800_000_000_000;
  const ct = keysFor('ct-'), or = keysFor('or-');
  const note = (keys, last) => window.localStorage.setItem(keys.last, JSON.stringify(last));
  beforeEach(() => window.localStorage.clear());
  /** A stand-in for the page, for the Rejoin card to be built into: elements that keep their children. */
  function fakeCard() {
    const made = [];
    const list = { children: [], append(...xs) { this.children.push(...xs); } };
    globalThis.document = /** @type {any} */ ({
      createElement: (tag) => {
        const el = {
          tag, children: [], attrs: {},
          append(...xs) { this.children.push(...xs); },
          setAttribute(k, v) { this.attrs[k] = v; },
          remove() { list.children.splice(list.children.indexOf(this), 1); },
        };
        made.push(el);
        return el;
      },
    });
    const box = /** @type {any} */ ({ hidden: true, querySelector: () => list });
    return { list, box, made };
  }

  test('a room from the last 12 hours is offered; older ones, and ones saved without a time, are not', () => {
    note(ct, { cid: 'c1', name: 'Pat', room: 'ABCDE', host: false, at: now - 11 * HOUR });
    assert.equal(recentRoom(ct, now)?.room, 'ABCDE');
    note(ct, { cid: 'c1', name: 'Pat', room: 'ABCDE', host: false, at: now - 13 * HOUR });
    assert.equal(recentRoom(ct, now), null);
    note(ct, { cid: 'c1', name: 'Pat', room: 'ABCDE', host: false });
    assert.equal(recentRoom(ct, now), null);
    window.localStorage.setItem(ct.last, 'not json');
    assert.equal(recentRoom(ct, now), null);
  });

  test('the Rejoin card, filled in again (Back to the home page), lists each room once, or goes', () => {
    note(ct, { cid: 'c1', name: 'Pat', room: 'ABCDE', host: false, at: Date.now() });
    const doc = installDom();
    const box = h('section', { id: 'back', hidden: true }, h('ul'));
    doc.body.append(box);
    showRooms(box);
    showRooms(box);
    assert.equal(box.querySelector('ul').children.length, 1);
    window.localStorage.removeItem(ct.last);
    showRooms(box);
    assert.equal(box.hidden, true);
    delete globalThis.document;
  });

  test('the home page lists each game’s recent room, newest first', () => {
    assert.deepEqual(roomsToRejoin(now), []);
    note(ct, { cid: 'c1', name: 'Pat', room: 'ABCDE', host: false, at: now - 2 * HOUR });
    note(or, { cid: 'c2', name: 'Sam', room: 'QWERT', host: true, at: now - HOUR });
    assert.deepEqual(roomsToRejoin(now).map((r) => [r.title, r.room, r.name, r.path]), [
      ['Outrank', 'QWERT', 'Sam', 'outrank/'],
      ['Crosstalk', 'ABCDE', 'Pat', 'crosstalk/'],
    ]);
  });

  test('a room this browser left for another game with everyone isn’t offered, until it’s back in it', () => {
    note(ct, { cid: 'c1', name: 'Pat', room: 'ABCDE', host: false, at: now - HOUR });
    note(or, { cid: 'c2', name: 'Pat', room: 'QWERT', host: false, at: now - 2 * HOUR });
    noteMovedOn(ct);
    assert.equal(roomToOffer(ct, now), null);
    assert.equal(recentRoom(ct, now)?.room, 'ABCDE', 'still known, to come back to as the same player');
    assert.deepEqual(roomsToRejoin(now).map((r) => r.room), ['QWERT']);
    note(ct, { cid: 'c1', name: 'Pat', room: 'ABCDE', host: false, at: now }); // in it again: net.js notes it afresh
    assert.equal(roomToOffer(ct, now)?.room, 'ABCDE');
    window.localStorage.removeItem(ct.last);
    noteMovedOn(ct);
    assert.equal(window.localStorage.getItem(ct.last), null, 'nothing to mark, nothing made up');
  });

  test('a tab marks only its own room as left behind: the browser’s last room may be another tab’s, still open', () => {
    note(ct, { cid: 'c1', name: 'Pat', room: 'ABCDE', host: false, at: now - HOUR });
    noteMovedOn(ct, { room: 'QWERT', cid: 'c1' });
    noteMovedOn(ct, { room: 'ABCDE', cid: 'c2' });
    assert.equal(roomToOffer(ct, now)?.room, 'ABCDE');
    noteMovedOn(ct, { room: 'ABCDE', cid: 'c1' });
    assert.equal(roomToOffer(ct, now), null);
  });

  test('each tab remembers who it was in each room, apart from the other tabs, and forgets a room it left', () => {
    notePlace(ct, { cid: 'c1', name: 'Pat', room: 'ABCDE', host: false }, now);
    notePlace(or, { cid: 'c2', name: 'Pat', room: 'ABCDE', host: true }, now + 1);
    notePlace(ct, { cid: 'c3', name: 'Pat', room: 'QWERT', host: true }, now + 2);
    assert.deepEqual(placeIn(ct, 'ABCDE', now + 3), { cid: 'c1', host: false, name: 'Pat', at: now });
    assert.deepEqual(placesIn(ct, now + 3).map((p) => p.room), ['QWERT', 'ABCDE'], 'newest first, this game only');
    assert.equal(placeIn(ct, 'ABCDE', now + 13 * HOUR), null, 'tonight only');
    forgetPlace(ct, 'ABCDE');
    assert.equal(placeIn(ct, 'ABCDE', now + 3), null);
    assert.equal(placeIn(or, 'ABCDE', now + 3)?.cid, 'c2');
    window.sessionStorage.clear();
  });

  test('the Rejoin card links back in, and puts names on the page as text', () => {
    note(ct, { cid: 'c1', name: '<img src=x onerror=alert(1)>', room: 'ABCDE', host: false, at: Date.now() });
    const { list, box, made } = fakeCard();
    showRooms(box);
    delete globalThis.document;
    assert.equal(box.hidden, false);
    const link = list.children[0].children[0];
    assert.equal(link.href, 'crosstalk/?rejoin#ABCDE');
    assert.equal(link.textContent, 'Rejoin Crosstalk room ABCDE as <img src=x onerror=alert(1)>');
    assert.ok(made.every((el) => !('innerHTML' in el)), 'nothing is set as HTML');
  });

  test('Forget stops offering a room, and the card goes once it’s empty', () => {
    note(ct, { cid: 'c1', name: 'Pat', room: 'ABCDE', host: false, at: Date.now() });
    note(or, { cid: 'c2', name: 'Sam', room: 'QWERT', host: true, at: Date.now() - HOUR });
    const { list, box } = fakeCard();
    showRooms(box);
    delete globalThis.document;
    assert.equal(list.children.length, 2);
    list.children[0].children[1].onclick(); // Crosstalk's row: the newer one
    assert.equal(recentRoom(ct), null);
    assert.equal(recentRoom(or)?.room, 'QWERT');
    assert.equal(list.children.length, 1);
    assert.equal(box.hidden, false);
    list.children[0].children[1].onclick();
    assert.equal(recentRoom(or), null);
    assert.equal(box.hidden, true);
  });

  test('with no recent room the card stays hidden', () => {
    const box = /** @type {any} */ ({ hidden: true, querySelector: () => null });
    showRooms(box);
    assert.equal(box.hidden, true);
  });
});

describe('scoreboard rows', () => {
  test('someone back as a new player keeps their row; people online keep their own', () => {
    const rows = { gone: { name: 'Ana', won: 3 }, away: { name: 'Cy', won: 1 }, here: { name: 'Bo', won: 2 } };
    const players = { away: { name: 'Cy', online: false }, here: { name: 'Bo', online: true } };
    players.ana2 = { name: ' ana', online: true };
    claimStatsRow(rows, players, 'ana2');
    assert.deepEqual(rows.ana2, { name: 'Ana', won: 3 }, 'the row of someone no longer in the room');
    assert.ok(!rows.gone);
    players.cy2 = { name: 'Cy', online: true };
    claimStatsRow(rows, players, 'cy2');
    assert.equal(rows.cy2.won, 1, 'or in the room but offline');
    players.bo2 = { name: 'Bo', online: true };
    claimStatsRow(rows, players, 'bo2');
    assert.ok(!rows.bo2 && rows.here.won === 2, 'two people online with one name stay apart');
    claimStatsRow(rows, players, 'here');
    assert.equal(rows.here.won, 2, 'a row of their own stays put');
  });
});

