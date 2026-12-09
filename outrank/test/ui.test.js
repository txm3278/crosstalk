// Tests that draw Outrank's screens (ui.js) in Node, with a stand-in for the page.
// They check what each player is shown, and that a doctored view can't break the page. Run with: node --test
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { page } from '../../common/testing/dom-stub.js';
import { newGame, addPlayer, act, viewFor, cellAt, rankName, rankOf, suitOf, expire, legalCells, openingCols, SUIT_SYMBOLS, HOME, BOT_ID, BOT2_ID } from '../js/rules.js';
import { state, render, cleanView, moveText, pageTitle, hintFor, keyTargets, keysLive, resultFor } from '../js/ui.js';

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

/** A view as it arrives from the host, cleaned as the page does. */
const viewOf = (S, id) => cleanView(JSON.parse(JSON.stringify(viewFor(S, id))));

/** A whole game played out: each player puts down their first card that can go anywhere, or discards. */
function finished() {
  const S = lobby();
  assert.equal(act(S, 'h', { type: 'start' }), null);
  const idOf = { R: 'h', B: 'b' };
  for (let i = 0; i < 300 && S.phase !== 'over'; i++) {
    if (S.phase === 'opening') {
      for (const seat of ['R', 'B']) {
        if (S.phase === 'opening' && !S.opening.picks[seat]) act(S, idOf[seat], { type: 'open', card: S.hands[seat][0], col: openingCols(S.board, seat, S.opening.round)[0] });
      }
      continue;
    }
    const seat = S.turn;
    const card = S.hands[seat].find((c) => legalCells(S.board, seat, rankOf(c)).length);
    act(S, idOf[seat], card ? { type: 'play', card, cell: legalCells(S.board, seat, rankOf(card))[0] } : { type: 'discard', card: S.hands[seat][0] });
  }
  assert.equal(S.phase, 'over');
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

  test('the move log lists the latest moves, newest first, with the other player’s discards face down', () => {
    const S = playing();
    const seat = S.turn, id = seat === 'R' ? 'h' : 'b', other = seat === 'R' ? 'b' : 'h';
    const card = S.hands[seat][0];
    assert.equal(act(S, id, { type: 'discard', card }), null);
    const label = `${rankName(rankOf(card))}${SUIT_SYMBOLS[suitOf(card)]}`;
    let html = draw(S, id);
    assert.match(html, /Latest moves/);
    assert.match(html, new RegExp(`<li><span class="mn">2</span>You discarded the ${label}\\.</li><li><span class="mn">1</span>Opening cards:`));
    html = draw(S, other);
    assert.match(html, /discarded a card\./);
    assert.ok(!html.includes(`discarded the ${label}`));
  });

  test('a move read aloud names the cards and the space, as it appears on that screen', () => {
    const S = playing();
    const view = (id) => /** @type {any} */ (viewFor(S, id));
    const V = view('b');
    const m = /** @type {const} */ ({ n: 3, seat: 'R', kind: 'play', card: '7h', cell: cellAt(4, 0), took: '5s' });
    assert.equal(moveText(V, m, true), 'Host played the 7 of hearts on row 1, column 5, taking your 5 of spades.');
    assert.equal(moveText(view('w'), m, true), 'Host played the 7 of hearts on row 5, column 1, taking Black’s 5 of spades.');
    assert.equal(moveText(V, m), 'Host played the 7♥, taking your 5♠.');
  });

  test('the waiting room shows the tiebreak setting: a choice for the host, a line for everyone else', () => {
    const S = lobby();
    assert.match(draw(S, 'h'), /<select id="tiebreak"><option value="1" selected>Break it/);
    assert.match(draw(S, 'b'), /A tie on spaces:<\/b> more spaces linked to home wins, then fewer discards/);
  });

  test('after a game: a rematch either player can ask for, the night’s head-to-head, and quick reactions', () => {
    const S = playing();
    Object.assign(S, { phase: 'over', winner: 'R', reason: 'Red holds 9 spaces to Black’s 7.', final: { R: 'h', B: 'b', names: { R: 'Host', B: 'Bo' } } });
    S.stats = { games: 2, draws: 0, players: { h: { name: 'Host', played: 2, won: 2, spaces: 18 }, b: { name: 'Bo', played: 2, won: 0, spaces: 12 } } };
    let html = draw(S, 'b');
    assert.match(html, /data-act="rematch" data-want="1">Play again/);
    assert.match(html, /Tonight: <span class="pn">Host<\/span> <b>2<\/b> · <span class="pn">Bo<\/span> <b>0<\/b>/);
    assert.match(html, /data-act="react" data-emoji="👏"/);
    assert.equal(act(S, 'b', { type: 'rematch' }), null);
    html = draw(S, 'b');
    assert.match(html, /data-want="0">Not now/);
    assert.match(html, /Waiting for Host to say yes/);
    html = draw(S, 'h');
    assert.match(html, /data-act="again">Play again/, 'the host can start it at once');
    assert.match(html, /Bo wants a rematch\./);
    assert.match(draw(S, 'w'), /Bo wants a rematch\./);
  });

  test('the host picks the rules, the tiebreak and a turn timer; everyone else reads them', () => {
    const S = lobby();
    assert.equal(act(S, 'h', { type: 'settings', rules: 'twoace', timer: 60 }), null);
    const html = draw(S, 'h');
    assert.match(html, /<select id="rules">[^]*<option value="twoace" selected>A 2 beats an ace/);
    assert.match(html, /<select id="turnTimer">[^]*<option value="60" selected>60 seconds/);
    assert.match(html, /<select id="tiebreak">/);
    const theirs = draw(S, 'b');
    assert.match(theirs, /<b>Rules:<\/b> A 2 beats an ace: a 2 can be played on an ace/);
    assert.match(theirs, /<b>Turn timer:<\/b> 60 seconds a turn, then the lowest card in hand is discarded/);
  });

  test('the turn clock counts down for the player on turn, and a discard it makes says so', () => {
    const S = lobby();
    assert.equal(act(S, 'h', { type: 'settings', timer: 30 }), null);
    const t0 = Date.now();
    assert.equal(act(S, 'h', { type: 'start' }, { now: t0 }), null);
    assert.equal(act(S, 'h', { type: 'open', card: S.hands.R[0] }, { now: t0 }), null);
    assert.equal(act(S, 'b', { type: 'open', card: S.hands.B[0] }, { now: t0 }), null);
    if (S.phase !== 'play') return; // a tie on the opening cards: covered elsewhere
    const on = S.turn === 'R' ? 'h' : 'b', off = on === 'h' ? 'b' : 'h';
    state.turnAt = Date.now() + 20000;
    assert.match(draw(S, on, t0 + 10000), /data-countdown role="timer">Your turn ends in <b>0:20<\/b>[^]*your lowest card is discarded/);
    assert.match(draw(S, 'w', t0 + 10000), /turn ends in <b>0:20<\/b>/);
    assert.equal(expire(S, t0 + 30000), true);
    state.turnAt = null;
    assert.match(draw(S, off), new RegExp(`${S.players[on].name} ran out of time and discarded a card\\.`));
  });

  test('the host can add the practice bot and set its level; others see it, and can take its seat', () => {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Host');
    let html = draw(S, 'h');
    assert.match(html, /data-act="bot" data-seat="B">Add the practice bot/);
    assert.equal(act(S, 'h', { type: 'bot', seat: 'B', level: 'easy' }), null);
    html = draw(S, 'h');
    assert.match(html, /<select id="botLevelB" data-id="bot">[^]*<option value="easy" selected>Easy/);
    assert.match(html, /data-act="unbot" data-id="bot">Remove the bot/);
    assert.match(html, /Practice games don’t count on the scoreboard/);
    assert.match(html, /<em>bot · easy<\/em>/);
    assert.ok(!html.includes('data-act="bot"'), 'only one bot');
    addPlayer(S, 'w', 'Cy');
    html = draw(S, 'w');
    assert.match(html, /Level: Easy\./);
    assert.match(html, /data-act="seat" data-seat="B">Play Black instead/);
    assert.ok(!html.includes(`data-act="handoff" data-id="${BOT_ID}"`));
  });

  test('against the bot, “Play again” starts the next game, and there’s no head-to-head', () => {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Host');
    addPlayer(S, 'p', 'Pat');
    assert.equal(act(S, 'h', { type: 'seat', seat: null }), null);
    assert.equal(act(S, 'p', { type: 'seat', seat: 'R' }), null);
    assert.equal(act(S, 'h', { type: 'bot', seat: 'B' }), null);
    Object.assign(S, { phase: 'over', winner: 'B', reason: 'Black holds 9 spaces to Red’s 7.', final: { R: 'p', B: BOT_ID, names: { R: 'Pat', B: 'Practice bot' } } });
    S.stats.games = 1;
    const html = draw(S, 'p');
    assert.match(html, /data-act="rematch" data-want="1">Play again<\/button><span class="mute">The practice bot is always up for another game/);
    assert.ok(!html.includes('class="h2h"'));
    assert.ok(!html.includes('Play Black next game'), 'the player isn’t offered the bot’s seat, which would leave theirs empty');
    assert.match(draw(S, 'h'), /The practice bot is playing Black\.<\/span><button [^>]*data-seat="B">Play Black next game/, 'someone watching is');
  });

  test('under “cut-off spaces don’t score”, a cut-off card says it doesn’t count', () => {
    const S = playing();
    assert.equal(act(S, 'h', { type: 'reset' }), null);
    assert.equal(act(S, 'h', { type: 'settings', rules: 'cutoff' }), null);
    S.phase = 'play';
    S.turn = 'R';
    S.board[cellAt(2, 2)] = { card: '9h', seat: 'R', depth: 1, under: [] };
    assert.match(draw(S, 'w'), /cut off from home, so it doesn’t count/);
  });

  test('the bot’s moves stay its own after someone takes its seat', () => {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Host');
    assert.equal(act(S, 'h', { type: 'bot', seat: 'B' }), null);
    const t0 = Date.now();
    assert.equal(act(S, 'h', { type: 'start' }, { now: t0 }), null);
    for (let now = t0; S.phase !== 'play' || S.turn !== 'B'; now += 2000) {
      if (S.deadline && now >= S.deadline) expire(S, now);
      // after a tie the card can go either side, so the space is named (leaving it out was refused, and this never ended)
      else if (S.phase === 'opening' && !S.opening.picks.R) act(S, 'h', { type: 'open', card: S.hands.R[0], col: openingCols(S.board, 'R', S.opening.round)[0] }, { now });
      else if (S.phase === 'play' && S.turn === 'R') act(S, 'h', { type: 'discard', card: S.hands.R[0] }, { now });
    }
    expire(S, S.deadline);
    const mine = S.log.filter((m) => m.seat === 'B');
    assert.ok(mine.length && mine.every((m) => m.bot), 'its moves are marked');
    assert.match(draw(S, 'h'), /Practice bot (played|discarded)/);
    addPlayer(S, 'w', 'Cy');
    assert.equal(act(S, 'w', { type: 'seat', seat: 'B' }), null);
    const html = draw(S, 'h');
    assert.match(html, /The practice bot (played|discarded)/);
    assert.ok(!/Cy (played|discarded)/.test(html));
  });

  test('in the waiting room, guests are told they’re in; the host gets the invite instructions', () => {
    const S = lobby();
    const guest = draw(S, 'b');
    assert.match(guest, /You’re in\. The first two people play; anyone else watches\. Waiting for Host to start\./);
    assert.ok(!guest.includes('Your opponent opens this page'));
    assert.match(draw(S, 'h'), /Your opponent opens this page/);
  });

  test('someone already sitting down switches color, rather than playing a second seat', () => {
    const S = lobby();
    assert.equal(act(S, 'b', { type: 'seat', seat: null }), null);
    assert.match(draw(S, 'h'), /data-act="seat" data-seat="B">Switch to Black/);
    assert.match(draw(S, 'b'), /data-act="seat" data-seat="B">Play Black/);
  });

  test('the tab’s title says what’s happening', () => {
    /** A view as it arrives from the host, cleaned as the page does. */
    const seen = (S, id) => cleanView(JSON.parse(JSON.stringify(viewFor(S, id))));
    assert.equal(pageTitle(null), 'Outrank');
    assert.equal(pageTitle(seen(lobby(), 'b')), 'Waiting room · Outrank');
    const S = playing();
    const on = S.turn === 'R' ? 'h' : 'b', off = on === 'h' ? 'b' : 'h';
    assert.equal(pageTitle(seen(S, on)), 'Your turn · Outrank');
    assert.equal(pageTitle(seen(S, off)), `${S.players[on].name}’s turn · Outrank`);
    Object.assign(S, { phase: 'over', turn: null, winner: 'R', reason: 'Red holds 9 spaces to Black’s 7.', final: { R: 'h', B: 'b', names: { R: 'Host', B: 'Bo' } } });
    assert.equal(pageTitle(seen(S, 'h')), 'You win! · Outrank');
    assert.equal(pageTitle(seen(S, 'b')), 'Game over · Outrank');
  });

  test('the result names the winner, tells the loser, and throws confetti only for the winner', () => {
    const S = playing();
    Object.assign(S, { phase: 'over', turn: null, winner: 'R', reason: 'Red holds 9 spaces to Black’s 7.', final: { R: 'h', B: 'b', names: { R: 'Host', B: 'Bo' } } });
    const won = draw(S, 'h');
    assert.match(won, /<h2>You win!<\/h2>/);
    assert.match(won, /class="confetti"/);
    const lost = draw(S, 'b');
    assert.match(lost, /<h2>Host wins!<\/h2><p class="lost">You lost\.<\/p>/);
    assert.ok(!lost.includes('class="confetti"'));
    const watching = draw(S, 'w');
    assert.match(watching, /<h2>Host wins!<\/h2><p>Red holds/);
    assert.match(watching, /<b class="n" title="Spaces held" data-n="\d+">\d+<\/b>/, 'the final counts are on the page');
  });

  test('the opening cards are on the clock: who still has to place one, and what happens if time runs out', () => {
    const S = lobby();
    assert.equal(act(S, 'h', { type: 'settings', timer: 30 }), null);
    const t0 = Date.now();
    assert.equal(act(S, 'h', { type: 'start' }, { now: t0 }), null);
    state.turnAt = Date.now() + 20000;
    assert.match(draw(S, 'h', t0 + 10000), /data-countdown role="timer">Place a card within <b>0:20<\/b>[^]*your middle card is placed for you/);
    assert.match(draw(S, 'w', t0 + 10000), /Host and Bo must place a card within <b>0:20/);
    assert.equal(act(S, 'h', { type: 'open', card: S.hands.R[0] }, { now: t0 }), null);
    assert.match(draw(S, 'h', t0 + 10000), /Bo must place a card within <b>0:20/);
    state.turnAt = null;
  });

  test('with confirm moves on, a space tapped once shows the card there until the second tap', () => {
    const S = playing();
    const seat = S.turn, on = seat === 'R' ? 'h' : 'b';
    const card = S.hands[seat].find((c) => legalCells(S.board, seat, rankOf(c)).length);
    if (!card) return; // nothing to play: covered by other games
    const cell = legalCells(S.board, seat, rankOf(card))[0];
    state.local.selected = card;
    state.local.pending = { card, cell };
    const html = draw(S, on);
    assert.match(html, new RegExp(`class="cell[^"]* can pending" data-cell="${cell}"`));
    assert.match(html, /class="pc [rk] ghost"/);
    assert.match(html, /Tap the space again to play the/);
    assert.match(html, /data-act="confirm" aria-pressed="false"[^>]*>Confirm moves: off/);
    state.local.selected = S.hands[seat].find((c) => c !== card);
    assert.ok(!draw(S, on).includes(' pending"'), 'another card picked: the waiting move goes');
    assert.equal(state.local.pending, null);
  });

  test('each space is framed in its holder’s color, a new card is dealt in, and a discard’s line flashes', () => {
    const S = playing();
    const seat = S.turn, on = seat === 'R' ? 'h' : 'b';
    const first = draw(S, on);
    assert.match(first, /class="cell homeR own-R/);
    assert.ok(!first.includes(' dealt'), 'nothing is dealt in on the first view');
    const kept = [S.hands[seat][0], S.hands[seat][2]];
    assert.equal(act(S, on, { type: 'discard', card: S.hands[seat][1] }), null);
    assert.deepEqual([S.hands[seat][0], S.hands[seat][2]], kept, 'the other two cards stay put');
    const html = draw(S, on);
    assert.match(html, /class="hcard[^"]* dealt" style="--age:-\d+ms;--i:0" data-card="/);
    assert.match(html, /class="lastmove mute flash" style="--age:-\d+ms"/);
  });

  test('the header stays short during play: the room code shows only between games', () => {
    assert.match(draw(lobby(), 'h'), /data-act="copy" title="Copy the invite">Room <b>ABCDE<\/b>/);
    const S = playing();
    const html = draw(S, 'h');
    assert.ok(!html.includes('title="Copy the invite"'));
    assert.match(html, /<small class="sub">spaces · <span class="left">\d+<\/span><span class="wide"> cards<\/span> left<\/small>/, 'a phone drops the word “cards”');
    Object.assign(S, { phase: 'over', turn: null, winner: 'R', reason: 'Red holds 9 spaces to Black’s 7.', final: { R: 'h', B: 'b', names: { R: 'Host', B: 'Bo' } } });
    assert.match(draw(S, 'b'), /title="Copy the invite">Room/);
  });

  test('a match: its score in the header, “Next game” with no swapping, and a banner for whoever wins it', () => {
    const S = playing();
    S.match = { of: 3, ids: ['h', 'b'], names: { h: 'Host', b: 'Bo' }, wins: { h: 0, b: 0 }, draws: 0, games: 0, champ: null, last: null };
    let html = draw(S, 'b');
    assert.match(html, /<span class="matchtag">Best of 3<\/span>/);
    assert.match(html, /<span class="pips" role="img" aria-label="0 of 2 wins in the match"[^>]*><i class="pip"><\/i><i class="pip"><\/i><\/span>/);
    assert.ok(!html.includes(' new"'), 'nothing pops on a first view');
    Object.assign(S, { phase: 'over', turn: null, winner: 'R', reason: 'Red holds 9 spaces to Black’s 7.', final: { R: 'h', B: 'b', names: { R: 'Host', B: 'Bo' } } });
    Object.assign(S.match, { games: 1, last: { R: 'h', B: 'b' } });
    S.match.wins.h = 1;
    html = draw(S, 'b');
    assert.match(html, /<i class="pip on new" style="--age:-\d+ms"><\/i>/, 'a new win pops in');
    html = draw(S, 'h');
    assert.match(html, /<b>Best of 3:<\/b> <span class="pn">You<\/span> <b>1<\/b> · <span class="pn">Bo<\/span> <b>0<\/b>\. First to 2 wins; colors swap each game, and a drawn game doesn’t count\./);
    assert.match(html, /data-act="again">Next game/);
    assert.match(html, /data-act="endmatch">End the match/);
    assert.ok(!html.includes('data-act="swapagain"'), 'colors swap by themselves');
    Object.assign(S.match, { games: 2, champ: 'h' });
    S.match.wins.h = 2;
    assert.match(draw(S, 'b'), /<div class="matchover new" style="--age:-\d+ms"><b>Host wins the match!<\/b> <span>2 games to 0\.<\/span><\/div>/, 'it pops in as it’s won');
    html = draw(S, 'h');
    assert.match(html, /You win the match!/);
    assert.match(html, /data-act="swapagain"/, 'once it’s won, the next game starts a new one');
    // between games, a match under way: the next game, or end it
    assert.equal(act(S, 'h', { type: 'reset' }), null);
    Object.assign(S.match, { champ: null });
    S.match.wins.h = 1;
    html = draw(S, 'h');
    assert.match(html, /data-act="start" >Start the next game/);
    assert.ok(!html.includes('data-act="swap"'));
    assert.match(html, /<b>Best of 3:<\/b>/);
    assert.match(draw(S, 'b'), /<b>Match:<\/b> single games\./, 'the setting itself is for the next match');
  });

  test('the host picks the length of a match', () => {
    const S = lobby();
    assert.equal(act(S, 'h', { type: 'settings', bestOf: 5 }), null);
    assert.match(draw(S, 'h'), /<select id="bestOf"><option value="1">Single games<\/option><option value="3">Best of 3<\/option><option value="5" selected>Best of 5/);
    assert.match(draw(S, 'b'), /<b>Match:<\/b> best of 5: the first to win 3 games takes the match, colors swap each game, and a drawn game doesn’t count\./);
  });

  test('after a game, the replay steps through it from the opening cards, discards still face down', () => {
    const S = finished();
    const n = S.history.length;
    let html = draw(S, 'b');
    assert.match(html, new RegExp(`<b>Move ${n} of ${n}:</b>`));
    assert.match(html, /data-act="replay" data-v="next" aria-label="Next move" aria-disabled="true"/);
    assert.match(html, /data-act="replay" data-v="prev" aria-label="Previous move">/);
    state.local.replay = 1;
    html = draw(S, 'b');
    assert.match(html, new RegExp(`<b>Move 1 of ${n}:</b> Opening cards: Red`));
    assert.match(html, /data-v="first" aria-label="First move" aria-disabled="true"/);
    assert.equal((html.match(/class="cell[^"]* own-[RB]/g) || []).length, 2, 'just the two opening cards on the board');
    const d = S.history.find((m) => m.kind === 'discard' && m.seat === 'R');
    if (d) {
      state.local.replay = d.n;
      assert.match(draw(S, 'b'), new RegExp(`<b>Move ${d.n} of ${n}:</b> Host discarded a card\\.`));
      assert.match(draw(S, 'h'), new RegExp(`<b>Move ${d.n} of ${n}:</b> You discarded the `));
    }
    assert.equal(act(S, 'h', { type: 'start' }), null);
    draw(S, 'h');
    assert.equal(state.local.replay, null, 'the next game’s replay starts at its end');
  });

  test('a practice game has a Hint: the bot’s choice for your seat, worked out from your own view', () => {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Host');
    assert.equal(act(S, 'h', { type: 'bot', seat: 'B' }), null);
    assert.equal(act(S, 'h', { type: 'start' }), null);
    assert.match(draw(S, 'h'), /data-act="hint"/);
    const h = hintFor(viewOf(S, 'h'), () => 0);
    assert.ok(S.hands.R.includes(h.card));
    assert.equal(h.cell, cellAt(HOME.R, 2), 'the first opening card goes in the middle');
    Object.assign(state.local, { hint: h, selected: h.card });
    const html = draw(S, 'h');
    assert.match(html, /<p class="hintline"><b>Hint:<\/b> place the [^<]+ on the starred space\.<\/p>/);
    assert.match(html, /class="hcard[^"]* hinted"[^>]*aria-pressed="true"/);
    assert.match(html, /class="cell[^"]* hinted can" data-act="open"[^>]*aria-label="Place [^"]+ face down here \(the hint\)/);
    assert.equal(act(S, 'h', { type: 'open', card: h.card }), null);
    draw(S, 'h');
    assert.equal(state.local.hint, null, 'a hint is for one move');
    const P = playing();
    const on = P.turn === 'R' ? 'h' : 'b';
    assert.ok(!draw(P, on).includes('data-act="hint"'), 'not in a game between two people');
    assert.equal(hintFor(viewOf(P, on)), null);
  });

  test('keyboard play: the keys work on your turn, and the arrows move between the glowing spaces', () => {
    const S = playing();
    const seat = S.turn, on = seat === 'R' ? 'h' : 'b', off = on === 'h' ? 'b' : 'h';
    assert.equal(keysLive(viewOf(S, on)), true);
    assert.equal(keysLive(viewOf(S, off)), false);
    assert.equal(keysLive(viewOf(S, 'w')), false);
    const V = viewOf(S, on);
    assert.deepEqual(keyTargets(V), [], 'no card picked yet');
    const card = S.hands[seat].find((c) => legalCells(S.board, seat, rankOf(c)).length);
    if (!card) return; // nothing to play: covered by other games
    state.local.selected = card;
    assert.deepEqual(keyTargets(V), legalCells(S.board, seat, rankOf(card)));
    assert.match(draw(S, on), /data-card="[^"]+"[^>]*title="[^"]+ \(key 1\)"/);
    assert.match(draw(lobby(), 'b'), /On a keyboard: 1, 2 and 3 pick a card, the arrow keys move between the glowing spaces, Enter plays/);
  });

  test('each player’s symbol goes before their name: seats, players and chat', () => {
    const S = lobby();
    S.players.h.mark = '🦊';
    S.players.b.mark = '🐙';
    assert.equal(act(S, 'b', { type: 'chat', text: 'hi' }), null);
    let html = draw(S, 'w');
    assert.match(html, /<i class="dot on"><\/i> <span class="mark" aria-hidden="true">🦊<\/span><span class="pn">Host<\/span>/);
    assert.match(html, /<span class="who"><span class="mark" aria-hidden="true">🐙<\/span><span class="pn">Bo<\/span>/);
    assert.match(html, /<p class="msg sB"><span class="mark" aria-hidden="true">🐙<\/span><b>Bo<\/b> hi<\/p>/);
    html = draw(S, 'w', Date.now(), (v) => {
      v.players.h.mark = '<img src=x>';
      return v;
    });
    assert.ok(!html.includes('<img') && !html.includes('🦊'), 'anything but one of the set is dropped');
  });

  test('the host, between games, can take everyone to another game', () => {
    assert.match(draw(lobby(), 'h'), /data-act="move-game" data-game="crosstalk\/">Crosstalk<\/button>/);
    assert.ok(!draw(lobby(), 'b').includes('move-game'));
    const S = playing();
    assert.ok(!draw(S, 'h').includes('move-game'));
    Object.assign(S, { phase: 'over', turn: null, winner: 'R', reason: 'Red holds 9 spaces to Black’s 7.', final: { R: 'h', B: 'b', names: { R: 'Host', B: 'Bo' } } });
    assert.match(draw(S, 'h'), /data-act="move-game"/);
  });

  test('the host can watch the bot play itself: a second bot goes in the other seat', () => {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Host');
    assert.equal(act(S, 'h', { type: 'seat', seat: null }), null);
    assert.equal(act(S, 'h', { type: 'bot', seat: 'R' }), null);
    let html = draw(S, 'h');
    assert.match(html, /data-act="bot" data-seat="B">Add a second bot/);
    assert.equal(act(S, 'h', { type: 'bot', seat: 'B', level: 'hard' }), null);
    html = draw(S, 'h');
    assert.match(html, /<select id="botLevelR" data-id="bot">/);
    assert.match(html, new RegExp(`<select id="botLevelB" data-id="${BOT2_ID}">[^]*<option value="hard" selected>`));
    assert.match(html, /Two bots: everyone watches them play\./);
    assert.ok(!html.includes('data-act="bot"'), 'no room for a third');
  });

  test('a finished game is kept for this browser’s past games, practice games marked so', () => {
    const S = finished();
    const mine = S.winner === 'draw' ? 'draw' : S.winner === 'R' ? 'won' : 'lost';
    const r = resultFor(viewOf(S, 'h'));
    assert.deepEqual([r.game, r.key, r.room, r.outcome, r.players], ['outrank/', `ABCDE:${S.gameId}`, 'ABCDE', mine, ['Host', 'Bo']]);
    assert.match(r.summary, /^Red \d+, Black \d+/);
    assert.equal(resultFor(viewOf(S, 'w')).outcome, 'watched');
    S.practice = true;
    assert.match(resultFor(viewOf(S, 'h')).summary, / \(practice\)$/);
    assert.equal(resultFor(viewOf(lobby(), 'h')), null);
    assert.equal(resultFor(viewOf(playing(), 'h')), null);
    Object.assign(S.final, { R: BOT2_ID, B: BOT_ID });
    assert.equal(resultFor(viewOf(S, 'h')), null, 'two bots playing each other is nobody’s game');
  });
});
