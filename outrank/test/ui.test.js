// Tests that draw Outrank's screens (ui.js) in Node, with a stand-in for the page.
// They check what each player is shown, and that a doctored view can't break the page. Run with: node --test
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { page } from '../../common/testing/dom-stub.js';
import { newGame, addPlayer, act, viewFor } from '../js/rules.js';
import { state, render, cleanView } from '../js/ui.js';

/** Draws the screen as player `id` sees it, through the same cleaning as a view from the network. */
function draw(S, id, now = Date.now(), doctor = (v) => v) {
  state.view = cleanView(doctor(JSON.parse(JSON.stringify(viewFor(S, id, now)))));
  state.viewAt = Date.now();
  render();
  return page();
}

/** The host on Red, Bo on Black and Cy watching. */
function lobby() {
  const S = newGame('ABCDE', 'h');
  addPlayer(S, 'h', 'Host');
  addPlayer(S, 'b', 'Bo');
  addPlayer(S, 'w', 'Cy');
  return S;
}

/** Both opening cards down: play has started. */
function playing() {
  const S = lobby();
  assert.equal(act(S, 'h', { type: 'start' }), null);
  assert.equal(act(S, 'h', { type: 'open', card: S.hands.R[0] }), null);
  assert.equal(act(S, 'b', { type: 'open', card: S.hands.B[0] }), null);
  if (S.phase === 'opening') return playing(); // a tie: deal again
  return S;
}

beforeEach(() => {
  for (const key of Object.keys(state.local)) delete state.local[key];
});

/** Draws with a share sheet on the device, as on most phones. */
function withShareSheet(draw_) {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { share() {} }, configurable: true });
  try {
    return draw_();
  } finally {
    if (had) Object.defineProperty(globalThis, 'navigator', had);
    else delete globalThis.navigator;
  }
}

describe('Outrank screens', () => {
  test('the waiting room’s invite: copy, a QR code on request, and Share where the device has a share sheet', () => {
    const S = lobby();
    let html = draw(S, 'h');
    assert.match(html, /data-act="copy">Copy invite link/);
    assert.match(html, /data-act="qr" aria-expanded="false">QR code/);
    assert.ok(!html.includes('<svg class="qr"'));
    assert.ok(!html.includes('data-act="share"'), 'no Share button without a share sheet');
    state.local.qr = true;
    html = draw(S, 'h');
    assert.match(html, /<svg class="qr" [^>]*aria-label="QR code for the invite link to room ABCDE"/);
    assert.match(html, /aria-expanded="true">Hide QR code/);
    assert.match(withShareSheet(() => draw(S, 'b')), /data-act="share">Share/);
  });

  test('in the waiting room, a seat whose player is offline can be taken', () => {
    const S = lobby();
    assert.ok(!draw(S, 'w').includes('data-seat="B"'));
    S.players.b.online = false;
    S.players.b.offlineAt = Date.now();
    assert.match(draw(S, 'w'), /data-act="seat" data-seat="B"/);
  });

  test('after a game, someone watching can sit in for a player who’s offline', () => {
    const S = playing();
    Object.assign(S, { phase: 'over', winner: 'R', reason: 'Red holds more spaces.', final: { R: 'h', B: 'b', names: { R: 'Host', B: 'Bo' } } });
    assert.ok(!draw(S, 'w').includes('next game'));
    S.players.b.online = false;
    S.players.b.offlineAt = Date.now();
    assert.match(draw(S, 'w'), /Play Black next game/);
  });

  test('mid-game, the wait to take over is counted down; someone who left can be replaced at once', () => {
    const S = playing();
    S.players.b.online = false;
    S.players.b.offlineAt = Date.now() - 5000;
    const waiting = draw(S, 'w');
    assert.match(waiting, /not back in about 25 seconds/);
    assert.ok(!waiting.includes('data-seat="B"'));
    S.players.b.offlineAt = 0;
    const left = draw(S, 'w');
    assert.match(left, /Bo left the game/);
    assert.match(left, /data-act="seat" data-seat="B"/);
    assert.match(draw(S, 'h'), /Bo left the game\. Wait for them/);
  });

  test('an empty seat mid-game is explained, not shown as “Someone”', () => {
    const S = playing();
    S.players.b.online = false;
    S.players.b.offlineAt = Date.now();
    assert.equal(act(S, 'h', { type: 'kick', id: 'b' }), null);
    S.turn = 'B';
    const host = draw(S, 'h');
    assert.match(host, /Black’s seat is empty/);
    assert.ok(!host.includes('Someone'));
  });

  test('a pile shows the card underneath, and clicking it lists the whole pile', () => {
    const S = playing();
    S.board[12] = { card: '9h', seat: 'R', depth: 3, under: [{ card: '7s', seat: 'B' }, { card: '2h', seat: 'R' }] };
    const html = draw(S, 'w');
    assert.match(html, /data-act="pile" data-pile="12"/);
    assert.match(html, /class="under"[^>]*><b class="k">7♠<\/b> \+1/);
    assert.match(html, /9 of hearts, Red, on top of 7 of spades, 2 of hearts/);
    assert.ok(!html.includes('class="pile"'));
    state.local.pile = 12;
    const open = draw(S, 'w');
    assert.match(open, /class="pile"/);
    assert.match(open, /3 cards, top to bottom/);
  });

  test('after a game, the header names who played each color, even once someone else sits down', () => {
    const S = playing();
    Object.assign(S, { phase: 'over', turn: null, winner: 'R', reason: 'Red holds more spaces.', final: { R: 'h', B: 'b', names: { R: 'Host', B: 'Bo' } } });
    S.players.b.seat = null;
    S.players.w.seat = 'B'; // Cy sits down for the next game
    const html = draw(S, 'w');
    const black = html.slice(html.indexOf('<b>Black</b>'), html.indexOf('</small>', html.indexOf('<b>Black</b>')));
    assert.match(black, /Bo/);
    assert.ok(!black.includes('you'), black);
  });

  test('cards with nowhere to go are dimmed, and can still be picked to discard', () => {
    const S = playing();
    const id = S.turn === 'R' ? 'h' : 'b';
    S.hands[S.turn] = ['2h', '14h', '13h'].map((c) => (S.turn === 'R' ? c : c.replace('h', 's')));
    // every space taken by an ace of theirs, except our own 5: only a card above 5 has somewhere to go
    const five = S.turn === 'R' ? '5h' : '5s';
    S.board = S.board.map((x) => (x && x.seat === S.turn ? { ...x, card: five } : { card: S.turn === 'R' ? '14s' : '14h', seat: S.turn === 'R' ? 'B' : 'R', depth: 1, under: [] }));
    const html = draw(S, id);
    const stuck = [...html.matchAll(/class="hcard stuck"[^>]*aria-label="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(stuck, [`2 of ${S.turn === 'R' ? 'hearts' : 'spades'}, nowhere to go`]);
    assert.equal((html.match(/class="hcard"/g) || []).length, 2, 'the ace and king can go on the 5');
    assert.ok(!/class="hcard stuck"[^>]*disabled/.test(html), 'still pickable');
  });

  test('a doctored view can’t break the page or put markup on it', () => {
    const S = playing();
    const html = draw(S, S.turn === 'R' ? 'h' : 'b', Date.now(), (v) => {
      v.hand = [5, '<img src=x onerror=alert(1)>', v.hand[0]];
      v.board[0] = { card: 7, seat: 'R', depth: 1 };
      v.board[1] = { card: '9h', seat: 'R', depth: 2, under: [{ card: '<img src=z onerror=alert(3)>', seat: 'B' }, 'junk'] };
      v.last = { seat: 'R', kind: 'play', card: {}, cell: 0, took: '<b>x</b>' };
      v.players.b.name = '<img src=y onerror=alert(2)>';
      return v;
    });
    assert.ok(!html.includes('<img'), 'no markup from the view');
    assert.ok(html.length > 100);
  });
});
