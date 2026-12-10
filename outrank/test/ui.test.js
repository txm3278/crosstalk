// Tests that draw Outrank's screens (ui.js) in Node, with a stand-in for the page.
// They check what each player is shown, and that a doctored view can't break the page. Run with: node --test
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { page } from '../../common/testing/dom-stub.js';
import { newGame, addPlayer, act, viewFor, cellAt, rankName, rankOf, suitOf, expire, legalCells, openingCols, boardAfterMoves, cardLabel, SUIT_SYMBOLS, HOME, BOT_ID, BOT2_ID, NUDGE_AFTER, SIZE } from '../js/rules.js';
import {
  state, render, cleanView, moveText, pageTitle, hintFor, keyTargets, keysLive, pickLive, resultFor, dailyText, recapText, leadsOf, turningPoints, bankShown, boardSquares, leadAt, dailyLine,
  spokenText, stakeText,
} from '../js/ui.js';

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

  test('the waiting room shows the tiebreak setting, off to start with: a choice for the host, a line for everyone else', () => {
    const S = lobby();
    assert.match(draw(S, 'h'), /<select id="tiebreak"><option value="0" selected>Leave it as a draw<\/option><option value="1">Break it/);
    assert.match(draw(S, 'b'), /A tie on spaces:<\/b> stays a draw/);
    assert.match(draw(S, 'b'), /most spaces wins\. A tie is a draw\./, 'the help card too');
    assert.equal(act(S, 'h', { type: 'settings', tiebreak: true }), null);
    assert.match(draw(S, 'h'), /<option value="1" selected>Break it/);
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

  test('after a game against several bots, Play again speaks of them all', () => {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Host');
    addPlayer(S, 'p', 'Pat');
    assert.equal(act(S, 'h', { type: 'settings', partners: true }), null);
    assert.equal(act(S, 'h', { type: 'seat', seat: null }), null);
    assert.equal(act(S, 'p', { type: 'seat', seat: 'R' }), null);
    for (const seat of ['B', 'R2', 'B2']) assert.equal(act(S, 'h', { type: 'bot', seat }), null);
    Object.assign(S, { phase: 'over', winner: 'B', reason: 'Black holds 9 spaces to Red’s 7.', final: { R: 'p', B: BOT_ID, R2: BOT2_ID, B2: 'bot3', names: { R: 'Pat', B: 'Practice bot', R2: 'Practice bot 2', B2: 'Practice bot 3' } } });
    assert.match(draw(S, 'p'), /data-act="rematch" data-want="1">Play again<\/button><span class="mute">The practice bots are always up for another game\.<\/span>/);
  });

  test('a player out of cards in a two-player game is told their turns are skipped', () => {
    const S = playing();
    const off = S.turn === 'R' ? 'B' : 'R';
    S.hands[off] = [];
    S.decks[off] = [];
    const html = draw(S, off === 'R' ? 'h' : 'b');
    assert.match(html, new RegExp(`You’re out of cards, so your turns are skipped\\. Waiting for ${off === 'R' ? 'Black' : 'Red'} to play\\.`));
    assert.ok(!html.includes('Pick a card'));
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
    assert.match(html, /<small class="sub">spaces<span class="togo"> · <span class="left">\d+<\/span><span class="wide"> cards<\/span> left<\/span><\/small>/, 'a phone drops the word “cards”');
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
    assert.match(html, /data-act="again">Start a new match<\/button>/, 'once it’s won, the next game starts a new one');
    assert.ok(!html.includes('data-act="swapagain"'), 'its colors still swapping');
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
    assert.match(html, /<p class="hintline"><b>Hint:<\/b> place the [^<]+ on the starred space: a middling card, low enough to have a chance of going first and high enough to hold its space\.<\/p>/);
    assert.match(html, /class="hcard[^"]* hinted"[^>]*aria-pressed="true"/);
    assert.match(html, /class="cell[^"]* hinted can" data-act="open"[^>]*aria-label="Place [^"]+ face down here \(the hint\)[^>]*>[^]*?<span class="star" aria-hidden="true">★<\/span><\/button>/,
      'the star is an element: a cut-off space’s hatching is its ::before');
    assert.match(html, /<button id="placecard" class="btn team steady sR"[^>]*><span>Place the [^<]+ face down<\/span><span class="sizer" aria-hidden="true">Place the 10♦ face down<\/span><\/button>/,
      'Place keeps the width of its longest wording, so Hint beside it stays put');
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

describe('Outrank screens: ratings, looking back, and more', () => {
  test('after a game, the replay shows each move’s grade, and a tally of each player’s moves', () => {
    const S = finished();
    // a rated card on the board, which everyone sees graded (a discard is face down to a watcher, and so is its grade)
    const played = S.history.find((m) => m.rate && m.kind === 'play');
    assert.ok(played, 'the test game has a rated move on the board');
    state.local.replay = played.n;
    const html = draw(S, 'w');
    assert.match(html, /<span class="grade g-(best|excellent|good|inaccuracy|mistake|blunder)"><b aria-hidden="true">[^<]+<\/b> (Best|Excellent|Good|Inaccuracy|Mistake|Blunder)<\/span>/);
    assert.match(html, /<section class="tally"[^>]*><h3>How the moves rated<\/h3>/);
    assert.match(html, /<li class="sR"><span class="sw"><\/span><span class="pn">Host<\/span><span class="acc">\d+% accuracy<\/span>/);
    assert.match(html, /<li class="sB"><span class="sw"><\/span><span class="pn">Bo<\/span>/);
    state.local.replay = 1;
    assert.ok(!/class="replaytext[^"]*">[^]*?class="grade/.test(draw(S, 'w').split('</p>')[0]), 'the opening cards aren’t graded');
  });

  test('what would have been better shows only to the player who made the move, marked on the board', () => {
    const S = finished();
    const m = S.history.find((x) => x.rate?.better && x.rate.better.cell != null && x.seat === 'R');
    assert.ok(m, 'the test game has a move to improve on');
    state.local.replay = m.n;
    const mine = draw(S, 'h');
    assert.match(mine, /<p class="betterline"><b>Better:<\/b> the [^ ]+ on row \d, column \d, marked on the board\. It [^<]+\.<\/p>/);
    assert.match(mine, new RegExp(`class="cell[^"]* better"[^>]*aria-label="[^"]*A better move went here`));
    for (const id of ['b', 'w']) {
      const theirs = draw(S, id);
      assert.ok(!theirs.includes('betterline') && !theirs.includes(' better"'), id);
    }
  });

  test('Play steps through the replay by itself, and Pause stops it', () => {
    const S = finished();
    let html = draw(S, 'b');
    assert.match(html, /<button class="btn sm" id="replayplay" type="button" data-act="autoplay" aria-pressed="false"[^>]*>Play<\/button>/);
    state.local.autoplay = true;
    html = draw(S, 'b');
    assert.match(html, /id="replayplay"[^>]*aria-pressed="true"[^>]*>Pause<\/button>/);
    assert.equal(act(S, 'h', { type: 'start' }), null);
    draw(S, 'h');
    assert.equal(state.local.autoplay, false, 'a new game stops it');
  });

  test('during a game, anyone can step back through the moves so far, with no grades, and go back to the game', () => {
    const S = playing();
    for (let i = 0; i < 6 && S.phase === 'play'; i++) {
      const seat = S.turn, id = seat === 'R' ? 'h' : 'b';
      const card = S.hands[seat].find((c) => legalCells(S.board, seat, rankOf(c)).length);
      act(S, id, card ? { type: 'play', card, cell: legalCells(S.board, seat, rankOf(card))[0] } : { type: 'discard', card: S.hands[seat][0] });
    }
    assert.ok(S.history.some((m) => m.rate), 'the host has rated moves already');
    let html = draw(S, 'w');
    assert.match(html, /id="catchupw" data-act="catchup">Catch up on the moves so far/);
    assert.match(html, /id="catchup" data-act="catchup">Step back through the game/);
    state.local.catchup = 2;
    html = draw(S, 'w');
    assert.match(html, /<h2>The game so far<\/h2>/);
    assert.match(html, new RegExp(`<b>Move 2 of ${S.history.length}:</b>`));
    assert.match(html, /id="catchupoff" type="button" data-act="catchup" data-v="off">Back to the game/);
    assert.ok(!html.includes('class="grade') && !html.includes('id="replayplay"'), 'no grades, no Play');
    const cards = (html.match(/class="cell[^"]* own-[RB]/g) || []).length;
    assert.equal(cards, boardAfterMoves(S.history, 2).filter(Boolean).length, 'the board as it was then');
    const on = S.turn === 'R' ? 'h' : 'b';
    state.local.catchup = 1;
    assert.match(draw(S, on), /<b>It’s your turn:<\/b> go back to the game to play\./);
    Object.assign(S, { phase: 'over', turn: null, winner: 'R', reason: 'Red holds 9 spaces to Black’s 7.', final: { R: 'h', B: 'b', names: { R: 'Host', B: 'Bo' } } });
    draw(S, 'w');
    assert.equal(state.local.catchup, null, 'the game’s end takes everyone back to it');
  });

  test('with confirm moves on, Discard needs a second press', () => {
    const S = playing();
    const seat = S.turn, on = seat === 'R' ? 'h' : 'b';
    const card = S.hands[seat][0];
    state.local.selected = card;
    state.local.pending = { card, discard: true };
    const html = draw(S, on);
    assert.match(html, /<button class="btn ghost steady pending" data-act="discard" ><span>Press again to discard the [^<]+<\/span>/);
    assert.match(html, /Press Discard again to throw the [^ ]+ away, or pick another card\./);
    state.local.selected = S.hands[seat][1];
    assert.ok(!draw(S, on).includes('Press again'), 'another card picked: it asks again');
  });

  test('changing the match length part way through a match asks first', () => {
    const S = lobby();
    S.match = { of: 3, ids: ['h', 'b'], names: { h: 'Host', b: 'Bo' }, wins: { h: 1, b: 0 }, draws: 0, games: 1, champ: null, last: { R: 'h', B: 'b' } };
    S.settings.bestOf = 3;
    assert.ok(!draw(S, 'h').includes('End the current match?'));
    state.local.matchAsk = 5;
    const html = draw(S, 'h');
    assert.match(html, /<div class="ask" role="alert"><p><b>End the current match\?<\/b> It stands at <span class="pn">You<\/span> <b>1<\/b> · <span class="pn">Bo<\/span> <b>0<\/b>\. Changing to best of 5 starts a new match\.<\/p>/);
    assert.match(html, /data-act="matchlen" data-v="end">End it and change<\/button><button class="btn ghost sm" data-act="matchlen" data-v="keep">Keep playing it/);
    assert.ok(!draw(S, 'b').includes('End the current match?'), 'only the host');
    S.match = null;
    draw(S, 'h');
    assert.equal(state.local.matchAsk, null, 'nothing to ask about any more');
  });

  test('players can offer a draw or resign; the other is asked, and everyone is told', () => {
    const S = playing();
    let html = draw(S, 'h');
    assert.match(html, /data-act="draw" data-v="offer"[^>]*>Offer a draw<\/button>/);
    assert.match(html, /data-act="resign"[^>]*>Resign<\/button>/);
    assert.ok(!draw(S, 'w').includes('data-act="resign"'), 'not someone watching');
    assert.equal(act(S, 'h', { type: 'draw' }), null);
    html = draw(S, 'b');
    assert.match(html, /<div class="drawask" role="group" aria-label="Draw offer"><p><b>Host offers a draw\.<\/b>/);
    assert.match(html, /data-act="draw" data-v="yes">Accept the draw<\/button><button class="btn ghost" data-act="draw" data-v="no">Play on/);
    assert.match(draw(S, 'h'), /You offered a draw\. Waiting for Bo to answer\./);
    assert.ok(!draw(S, 'h').includes('data-v="offer"'), 'one offer at a time');
    assert.match(draw(S, 'w'), /Host offered a draw\./);
    assert.equal(act(S, 'b', { type: 'draw', accept: false }), null);
    assert.match(draw(S, 'h'), /Bo said no to a draw\./);
    assert.match(draw(S, 'b'), /You said no to a draw\./);
    state.local.arm = { key: 'resign', at: Date.now() };
    assert.match(draw(S, 'b'), /data-act="resign"[^>]*>Sure\? Resign<\/button>/);
    state.local.arm = null;
    assert.equal(act(S, 'b', { type: 'resign' }), null);
    html = draw(S, 'h');
    assert.match(html, /<h2>You win!<\/h2><p>Black resigned\.<\/p>/);
    assert.match(resultFor(viewOf(S, 'h')).summary, /, Black resigned$/);
  });

  test('with no turn timer, the player on turn can be nudged after a while, and sees who nudged them', () => {
    const S = playing();
    const on = S.turn === 'R' ? 'h' : 'b', off = on === 'h' ? 'b' : 'h';
    const t = S.waitFrom;
    assert.ok(!draw(S, off, t + 1000).includes('id="nudge"'), 'not straight away');
    assert.match(draw(S, off, t + NUDGE_AFTER), new RegExp(`id="nudge" data-act="nudge">Nudge ${S.players[on].name}</button>`));
    assert.match(draw(S, 'w', t + NUDGE_AFTER), /id="nudge"/, 'someone watching can too');
    assert.ok(!draw(S, on, t + NUDGE_AFTER).includes('id="nudge"'), 'not yourself');
    assert.equal(act(S, off, { type: 'nudge' }, { now: t + NUDGE_AFTER }), null);
    assert.match(draw(S, on, t + NUDGE_AFTER), new RegExp(`<p class="nudged" role="status">${S.players[off].name} sent a nudge: everyone is waiting for your move\\.</p>`));
    const theirs = draw(S, off, t + NUDGE_AFTER + 1000);
    assert.match(theirs, /You sent a nudge\./);
    assert.ok(!theirs.includes('id="nudge"'), 'not again so soon');
  });

  test('a hint says why', () => {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Host');
    assert.equal(act(S, 'h', { type: 'bot', seat: 'B' }), null);
    assert.equal(act(S, 'h', { type: 'start' }), null);
    Object.assign(S, { phase: 'play', opening: null, turn: 'R', board: Array(SIZE * SIZE).fill(null) });
    S.board[22] = { card: '5h', seat: 'R', depth: 1, under: [] };
    S.board[17] = { card: '7s', seat: 'B', depth: 1, under: [] };
    S.hands.R = ['9h', '2h', '3d'];
    const h = hintFor(viewOf(S, 'h'), () => 0);
    assert.deepEqual([h.card, h.cell], ['9h', 17]);
    Object.assign(state.local, { hint: h, selected: h.card });
    assert.match(draw(S, 'h'), /<p class="hintline"><b>Hint:<\/b> play the 9♥ on the starred space\. It takes their 7♠[^<]*\.<\/p>/);
    S.board = S.board.map((x, i) => (i >= 20 ? { card: '14s', seat: 'B', depth: 1, under: [] } : null)); // nowhere to go
    const d = hintFor(viewOf(S, 'h'), () => 0);
    Object.assign(state.local, { hint: d, selected: d.card });
    assert.match(draw(S, 'h'), /<b>Hint:<\/b> discard the 2♥: none of your cards has anywhere to go, and it’s the one you can best spare\./);
  });

  test('your own symbol in the player list is a button to change it; others’ are plain', () => {
    const S = lobby();
    S.players.b.mark = '🐙';
    S.players.h.mark = '🦊';
    const html = draw(S, 'b');
    assert.match(html, /<span class="who"><button class="markbtn" id="mymark" type="button" data-act="mymark"[^>]*>🐙<\/button><span class="pn">Bo<\/span>/);
    assert.match(html, /<span class="who"><span class="mark" aria-hidden="true">🦊<\/span><span class="pn">Host<\/span>/);
    assert.equal((html.match(/id="mymark"/g) || []).length, 1);
  });

  test('a finished game’s record: practice or not, who won, and a comeback worth retelling', () => {
    const S = lobby();
    assert.equal(act(S, 'h', { type: 'start' }), null);
    // Black takes three spaces while Red has one, then Red takes five and wins
    /** @type {any[]} */
    const moves = [{ seat: null, kind: 'open', cards: { R: '5h', B: '5s' }, cells: [22, 2] }];
    const plays = [['B', 1, '6s'], ['R', 21, '6h'], ['B', 3, '7s'], ['R', 20, '7h'], ['B', 0, '8s'], ['B', 4, '9s'], ['B', 7, '10s'], ['R', 23, '8h'], ['R', 24, '9h'], ['R', 17, '10h'], ['R', 15, '11h'], ['R', 19, '12h']];
    for (const [seat, cell, card] of plays) moves.push({ seat, kind: 'play', card, cell, took: null });
    S.history = moves.map((m, i) => ({ n: i + 1, ...m }));
    Object.assign(S, { phase: 'over', turn: null, board: boardAfterMoves(S.history), winner: 'R', reason: 'Red holds 8 spaces to Black’s 6.', final: { R: 'h', B: 'b', names: { R: 'Host', B: 'Bo' } } });
    const r = resultFor(viewOf(S, 'b'));
    assert.equal(r.practice, false);
    assert.deepEqual(r.winners, ['Host']);
    assert.deepEqual(r.highlight, { kind: 'comeback', text: 'Host came back from 3 spaces down', size: 3 });
    S.winner = 'draw';
    assert.deepEqual(resultFor(viewOf(S, 'b')).winners, []);
    assert.equal(resultFor(viewOf(S, 'b')).highlight, undefined);
    const T = finished();
    T.practice = true;
    assert.equal(resultFor(viewOf(T, 'h')).practice, true);
  });
});

describe('Outrank screens: matches, the tally, and steadier controls', () => {
  /** Plays a game out: Red plays its first card that can go anywhere, Black only discards. */
  function redWins(S) {
    const idOf = { R: S.players.h.seat === 'R' ? 'h' : 'b', B: S.players.h.seat === 'R' ? 'b' : 'h' };
    for (let i = 0; i < 300 && S.phase !== 'over'; i++) {
      if (S.phase === 'opening') {
        for (const seat of ['R', 'B']) {
          if (S.phase === 'opening' && !S.opening.picks[seat]) act(S, idOf[seat], { type: 'open', card: S.hands[seat][0], col: openingCols(S.board, seat, S.opening.round)[0] });
        }
        continue;
      }
      const seat = S.turn;
      const card = seat === 'R' && S.hands.R.find((c) => legalCells(S.board, 'R', rankOf(c)).length);
      act(S, idOf[seat], card ? { type: 'play', card, cell: legalCells(S.board, 'R', rankOf(card))[0] } : { type: 'discard', card: S.hands[seat][0] });
    }
    assert.equal(S.winner, 'R');
  }

  test('a match stays on screen when one of its players comes back under a new id', () => {
    const S = lobby();
    assert.equal(act(S, 'h', { type: 'settings', bestOf: 3 }), null);
    assert.equal(act(S, 'h', { type: 'start' }), null);
    redWins(S); // the host wins on Red
    S.players.b.online = false; // Bo's tab closed, and he's back in a new one
    addPlayer(S, 'b2', 'Bo');
    let html = draw(S, 'b2');
    assert.match(html, /<p class="lost">You lost\.<\/p>/);
    assert.match(html, /<span class="pips" role="img" aria-label="0 of 2 wins in the match"/);
    assert.match(html, /<b>Best of 3:<\/b> <span class="pn">Host<\/span> <b>1<\/b> · <span class="pn">You<\/span> <b>0<\/b>/);
    const own = S.history.find((m) => m.kind === 'discard' && m.seat === 'B');
    state.local.replay = own.n;
    assert.match(draw(S, 'b2'), new RegExp(`<b>Move ${own.n} of \\d+:</b> You discarded the `), 'his own discards, face up');
    html = draw(S, 'h');
    assert.match(html, /data-act="again">Next game/);
    assert.ok(!html.includes('data-act="swapagain"'));
    // back in the waiting room, with Bo's old seat emptied: the match can still be ended
    assert.equal(act(S, 'h', { type: 'reset' }), null);
    delete S.players.b;
    html = draw(S, 'h');
    assert.match(html, /data-act="start" disabled>Start the next game/);
    assert.match(html, /data-act="endmatch">End the match/);
    assert.ok(!html.includes('data-act="swap"'));
    // someone else sits down: the next game would start a new match, and the waiting room says so
    assert.equal(act(S, 'w', { type: 'seat', seat: S.players.h.seat === 'R' ? 'B' : 'R' }), null);
    html = draw(S, 'h');
    assert.match(html, /data-act="start" >Start game/);
    assert.match(html, /data-act="swap">Swap colors/);
    assert.match(html, /data-act="endmatch">End the match/);
    assert.match(html, /Cy is sitting down, so the next game starts a new match\./);
  });

  test('the tally comes from the host, and says when some of a color’s moves weren’t its player’s', () => {
    const S = finished();
    const doctor = (v) => Object.assign(v, { tally: { R: { acc: 91, grades: [5, 1, 0, 0, 0, 1], others: 0, bot: false }, B: { acc: 64, grades: [2, 0, 0, 1, 0, 0], others: 6, bot: true } } });
    let html = draw(S, 'w', Date.now(), doctor);
    assert.match(html, /<li class="sR"><span class="sw"><\/span><span class="pn">Host<\/span><span class="acc">91% accuracy<\/span><span class="gcounts"><span class="grade g-best"[^>]*><b aria-hidden="true">★<\/b> 5/);
    assert.match(html, /<span class="pn">Bo<\/span><span class="acc">64% accuracy<\/span>[^]*?<small class="mute">Not counting 6 moves the practice bot made as Black\.<\/small><\/li>/);
    html = draw(S, 'w', Date.now(), (v) => Object.assign(v, { tally: { R: null, B: { acc: null, grades: [0, 0, 0, 0, 0, 0], others: 1, bot: false } } }));
    assert.match(html, /Not counting 1 move someone else made as Black\./);
    assert.ok(!draw(S, 'w', Date.now(), (v) => Object.assign(v, { tally: 'x' })).includes('class="tally"'), 'a doctored tally draws nothing');
    // the other player's discards show with no grade
    const d = S.history.find((m) => m.kind === 'discard' && m.seat === 'B' && m.rate);
    if (d) {
      state.local.replay = d.n;
      assert.ok(!/<b>Move \d+ of \d+:<\/b> Bo discarded a card\. <span class="grade/.test(draw(S, 'h')));
      assert.match(draw(S, 'b'), /<b>Move \d+ of \d+:<\/b> You discarded the [^<]+<span class="grade/);
    }
  });

  test('the replay’s step buttons sit above the move’s words and the board, so they don’t move from step to step', () => {
    const S = finished();
    state.local.replay = 2;
    let html = draw(S, 'h');
    assert.ok(html.indexOf('class="replay"') < html.indexOf('class="replaytexts"'));
    assert.ok(html.indexOf('class="replaytexts"') < html.indexOf('class="boardwrap"'));
    const P = playing();
    const on = P.turn === 'R' ? 'h' : 'b';
    const card = P.hands[P.turn][0];
    assert.equal(act(P, on, { type: 'discard', card }), null);
    draw(P, 'w');
    state.local.catchup = 1;
    html = draw(P, 'w');
    assert.match(html, /<h2>The game so far<\/h2>/);
    assert.ok(html.indexOf('class="replay"') < html.indexOf('class="replaytexts"'), 'looking back too');
  });

  test('coming back from looking back, cards drawn meanwhile aren’t dealt in again', () => {
    const S = playing();
    const on = S.turn === 'R' ? 'h' : 'b';
    assert.equal(act(S, on, { type: 'discard', card: S.hands[S.turn][0] }), null); // a move to look back on
    const me = S.turn === 'R' ? 'h' : 'b';
    draw(S, me);
    state.local.catchup = 1;
    draw(S, me);
    // the turn clock runs out while they look back, and their lowest card goes: a new one is drawn
    Object.assign(S, { turnEnds: 1, deadline: 1 });
    assert.equal(expire(S, 2), true);
    draw(S, me);
    state.local.fresh.hand.at = -Infinity; // a while ago
    state.local.catchup = null;
    assert.ok(!/class="hcard[^"]* dealt/.test(draw(S, me)));
  });

  test('two face-down discards in a row: the second flashes its line too', () => {
    const S = playing();
    const other = S.turn === 'R' ? 'B' : 'R', id = S.turn === 'R' ? 'h' : 'b';
    Object.assign(S.hands, { [other]: [] });
    S.decks[other] = [];
    assert.equal(act(S, id, { type: 'discard', card: S.hands[S.turn][0] }), null);
    draw(S, 'w');
    state.local.fresh.move.at = -Infinity; // the first flash is long over
    assert.equal(act(S, id, { type: 'discard', card: S.hands[S.turn][0] }), null);
    assert.match(draw(S, 'w'), /<p class="lastmove mute flash" style="--age:-\d+ms">/);
  });

  test('the chat keeps its place when you’ve scrolled up, and follows new messages at the bottom', () => {
    const S = lobby();
    S.chat = Array.from({ length: 30 }, (_, i) => ({ from: 'b', text: 'msg' + i, ts: i, n: i + 1 }));
    draw(S, 'h');
    const before = { scrollTop: 100, scrollHeight: 1000, clientHeight: 200 };
    const after = { scrollTop: 0, scrollHeight: 1000, clientHeight: 200 };
    // the page stand-in has no chat log: this one hands out the log before the rebuild, then the new one
    const doc = /** @type {any} */ (globalThis).document;
    const real = doc.querySelector;
    let n = 0;
    doc.querySelector = (sel) => (sel === '#chatlog' ? (n++ ? after : before) : real(sel));
    try {
      draw(S, 'h');
      assert.equal(after.scrollTop, 100, 'where it was');
      Object.assign(before, { scrollTop: 790 });
      Object.assign(after, { scrollTop: 0, scrollHeight: 1100 });
      n = 0;
      draw(S, 'h');
      assert.equal(after.scrollTop, 1100, 'at the bottom: the newest message');
    } finally {
      doc.querySelector = real;
    }
  });

  test('1, 2 and 3 pick a card whenever your hand can be picked from, not only on your turn', () => {
    const S = playing();
    const off = S.turn === 'R' ? 'b' : 'h';
    assert.equal(keysLive(viewOf(S, off)), false);
    assert.equal(pickLive(viewOf(S, off)), true);
    assert.equal(pickLive(viewOf(S, 'w')), false, 'not someone watching');
    const O = lobby();
    assert.equal(act(O, 'h', { type: 'start' }), null);
    assert.equal(pickLive(viewOf(O, 'h')), true);
    assert.equal(act(O, 'h', { type: 'open', card: O.hands.R[0] }), null);
    assert.equal(pickLive(viewOf(O, 'h')), false, 'not once the opening card is down');
  });

  test('the help card says what counts under “cut-off spaces don’t score”', () => {
    const S = lobby();
    assert.match(draw(S, 'b'), /When both run out of cards, most spaces wins\. A tie is a draw\./);
    assert.equal(act(S, 'h', { type: 'settings', rules: 'cutoff' }), null);
    assert.match(draw(S, 'b'), /When both run out of cards, most spaces still linked to home wins: cut-off spaces don’t count\. A tie is a draw\./);
    assert.equal(act(S, 'h', { type: 'settings', tiebreak: true }), null);
    assert.match(draw(S, 'b'), /cut-off spaces don’t count\. On a tie, fewest discards\./);
  });

  test('Discard keeps the width of its longest wording', () => {
    const S = playing();
    const on = S.turn === 'R' ? 'h' : 'b';
    assert.match(draw(S, on), /<button class="btn ghost steady" data-act="discard" disabled><span>Discard a card<\/span><span class="sizer" aria-hidden="true">Discard the 10♦<\/span><\/button>/);
  });
});

/** Ana hosting against the practice bot (on Black), played on to her first turn; `daily` deals today's daily deal. */
function againstBot(daily = false) {
  const S = newGame('ABCDE', 'h');
  addPlayer(S, 'h', 'Ana');
  let now = Date.now();
  if (daily) assert.equal(act(S, 'h', { type: 'daily' }, { now }), null);
  else {
    assert.equal(act(S, 'h', { type: 'bot', seat: 'B' }), null);
    assert.equal(act(S, 'h', { type: 'start' }, { now }), null);
  }
  for (let i = 0; i < 60 && !(S.phase === 'play' && S.turn === 'R'); i++) {
    now += 1300;
    if (S.phase === 'opening' && !S.opening.picks.R) act(S, 'h', { type: 'open', card: S.hands.R[0], col: openingCols(S.board, 'R', S.opening.round)[0] }, { now });
    else expire(S, now);
  }
  return { S, now };
}

/**
 * A short finished game, Host on Red against Bo, for the replay's turning points and the recap: the middle
 * column changes hands three times. Red's 6♥ is a Mistake and its K♥ a Blunder; Black's 9♠ is Good.
 */
function turnedGame() {
  const S = lobby();
  assert.equal(act(S, 'h', { type: 'start' }), null);
  const rate = (g, loss, by) => ({ g, loss, by });
  /** @type {any[]} */
  const moves = [
    { seat: null, kind: 'open', cards: { R: '5h', B: '5s' }, cells: [22, 2] },
    { seat: 'B', kind: 'play', card: '6s', cell: 7, took: null, rate: rate('best', 0, 'b') },
    { seat: 'R', kind: 'play', card: '6h', cell: 17, took: null, rate: rate('mistake', 4, 'h') },
    { seat: 'B', kind: 'play', card: '7s', cell: 12, took: null, rate: rate('best', 0, 'b') },
    { seat: 'R', kind: 'play', card: '8h', cell: 12, took: '7s', rate: rate('best', 0, 'h') },
    { seat: 'B', kind: 'play', card: '9s', cell: 12, took: '8h', rate: rate('good', 1.5, 'b') },
    { seat: 'R', kind: 'play', card: '13h', cell: 12, took: '9s', rate: rate('blunder', 6, 'h') },
  ];
  S.history = moves.map((m, i) => ({ n: i + 1, ...m }));
  Object.assign(S, { phase: 'over', turn: null, board: boardAfterMoves(S.history), winner: 'R', reason: 'Red holds 3 spaces to Black’s 2.', final: { R: 'h', B: 'b', names: { R: 'Host', B: 'Bo' } } });
  return S;
}

describe('Outrank screens: winner stays on, the daily deal, plans, time banks, Undo and sharing', () => {
  test('winner stays on: the host turns it on, people watching get in line, and the next in line comes on', () => {
    const S = lobby();
    assert.match(draw(S, 'h'), /<select id="stayOn"><option value="0" selected>Off<\/option>/);
    assert.ok(!draw(S, 'w').includes('data-act="line"'), 'no line while it’s off');
    assert.equal(act(S, 'h', { type: 'settings', stayOn: true }), null);
    assert.match(draw(S, 'b'), /<b>Winner stays on:<\/b> on: after each game, the loser’s seat goes to the next person in line\./);
    assert.match(draw(S, 'b'), /When both run out of cards, most spaces wins\. A tie is a draw\. Then the loser’s seat goes to the next in line\./);
    assert.match(draw(S, 'w'), /<button class="btn team sm" id="linebtn" data-act="line" data-v="join">Get in line to play<\/button>/);
    assert.equal(act(S, 'w', { type: 'line', join: true }), null);
    let html = draw(S, 'w');
    assert.match(html, /In line: <span class="pn">You<\/span> first\./);
    assert.match(html, /id="linebtn" data-act="line" data-v="leave">Leave the line/, 'the same id, so the keyboard stays on it');
    assert.match(draw(S, 'h'), /<span class="pn">Cy<\/span>[^]*?<em>next in line<\/em>/);
    assert.equal(act(S, 'h', { type: 'start' }), null);
    assert.match(draw(S, 'w'), /You’re watching\.[^]*<b>Winner stays on\.<\/b>/);
    assert.equal(act(S, 'b', { type: 'resign' }), null);
    html = draw(S, 'b');
    assert.match(html, /<h2>Host wins!<\/h2><p class="lost">You lost\.<\/p>/, 'the result is still Bo’s');
    assert.match(html, /<b>Winner stays on\.<\/b> Host has won the last game\. Cy takes Black’s seat for the next game\. In line: <span class="pn">You<\/span> first\./);
  });

  test('winner stays on: the holder’s run shows in the header from two wins, and whoever ends a run of three gets confetti', () => {
    const S = lobby();
    addPlayer(S, 'x', 'Di');
    assert.equal(act(S, 'h', { type: 'settings', stayOn: true }), null);
    for (const id of ['w', 'x']) assert.equal(act(S, id, { type: 'line', join: true }), null);
    const runIn = (html) => /<div class="score s([RB])[^"]*">(?:(?!<div class="score)[^])*?<span class="run[^"]*"[^>]*title="([^"]+)">♛ (\d+)<span class="wide"> in a row<\/span><\/span>/.exec(html)?.slice(1) ?? null;
    assert.equal(act(S, 'h', { type: 'start' }), null);
    assert.equal(act(S, 'b', { type: 'resign' }), null); // the host has won 1: Cy comes on
    assert.equal(runIn(draw(S, 'h')), null, 'one win is no run yet');
    assert.equal(act(S, 'h', { type: 'start' }), null);
    assert.equal(act(S, 'w', { type: 'resign' }), null); // 2: Di comes on
    let html = draw(S, 'b');
    assert.deepEqual(runIn(html), ['R', 'Host has won 2 games in a row', '2']);
    assert.match(html, /<span class="run new" style="--age:-\d+ms" role="img" aria-label="Won 2 games in a row"/, 'reaching two pops in: the first run, as later ones do');
    assert.deepEqual(runIn(draw(S, 'h')), ['R', 'You have won 2 games in a row', '2']);
    assert.equal(act(S, 'h', { type: 'start' }), null);
    for (const key of Object.keys(state.local)) delete state.local[key]; // a first view: a reload, say
    html = draw(S, 'x');
    assert.deepEqual(runIn(html), ['R', 'Host has won 2 games in a row', '2'], 'during the game too');
    assert.ok(!/class="run new"/.test(html), 'nothing pops on a first view');
    assert.equal(act(S, 'x', { type: 'resign' }), null); // 3: Bo comes back on
    html = draw(S, 'x');
    assert.match(html, /<span class="run new" style="--age:-\d+ms" role="img" aria-label="Won 3 games in a row"/, 'a longer run pops in');
    assert.ok(!html.includes('class="runover'), 'nothing ended');
    // Bo ends it: confetti for him as it happens, and the others are told
    assert.equal(act(S, 'h', { type: 'start' }), null);
    draw(S, 'b');
    assert.equal(act(S, 'h', { type: 'resign' }), null);
    html = draw(S, 'b');
    assert.match(html, /<span class="runover new" style="--age:-\d+ms"><span class="confetti" aria-hidden="true">(?:<i [^>]*><\/i>)+<\/span>You ended Host’s run of 3 games in a row!<\/span>/);
    assert.equal(runIn(html), null, 'Bo has won one');
    // screen readers hear it with the result's heading (the stand-in page has no heading, so render() says the run
    // alone, into the one element the stand-in makes for anything)
    assert.equal(globalThis.document.createElement('div').textContent, 'You ended Host’s run of 3 games in a row!');
    assert.equal(spokenText(state.view, 'You win!'), 'You win! You ended Host’s run of 3 games in a row!');
    assert.equal(spokenText(viewOf(S, 'h'), 'Bo wins!'), 'Bo wins! Bo ended your run of 3 games in a row.');
    assert.match(draw(S, 'h'), /<span class="runover new"[^>]*>Bo ended your run of 3 games in a row\.<\/span>/, 'no confetti for the loser');
    assert.match(draw(S, 'w'), /<span class="runover new"[^>]*>Bo ended Host’s run of 3 games in a row\.<\/span>/);
    // a first view of the result (a reload, say) tells of it, without the confetti
    for (const key of Object.keys(state.local)) delete state.local[key];
    assert.match(draw(S, 'b'), /<span class="runover">You ended Host’s run of 3 games in a row!<\/span>/);
    // and the next game has none of it
    assert.equal(act(S, 'h', { type: 'start' }), null);
    assert.ok(!draw(S, 'b').includes('runover'));
    assert.equal(spokenText(state.view, 'Opening cards'), 'Opening cards');
  });

  test('winner stays on: going from single games to matches starts the run again, so three games won aren’t told as three matches', () => {
    const S = lobby();
    assert.equal(act(S, 'h', { type: 'settings', stayOn: true }), null);
    assert.match(draw(S, 'w'), /The header shows the winner’s run of wins, and whoever ends a run of three or more gets confetti\. A win in a game with a practice bot doesn’t add to a run, but a loss there still ends one\. The winner leaving the table, a change to the number of players, or a switch between single games and matches starts the run again\./, 'the help card says so');
    const won = (by, loser) => {
      assert.equal(act(S, 'h', { type: 'start' }), null);
      assert.equal(act(S, loser, { type: 'resign' }), null);
      assert.equal(S.winner === 'draw' ? null : S.final[S.winner], by);
    };
    for (let i = 0; i < 3; i++) won('h', 'b');
    assert.match(draw(S, 'w'), /title="Host has won 3 games in a row">♛ 3/);
    assert.equal(act(S, 'h', { type: 'settings', bestOf: 3 }), null);
    let html = draw(S, 'w');
    assert.ok(!/class="run|in a row|the last (?:game|match)/.test(html), 'no run in the header or the waiting room');
    // three matches won in a row are three matches, in the header and when one is ended
    for (let i = 0; i < 6; i++) won('h', 'b');
    assert.match(draw(S, 'w'), /title="Host has won 3 matches in a row">♛ 3/);
    for (let i = 0; i < 2; i++) won('b', 'h');
    html = draw(S, 'w');
    assert.match(html, /<span class="runover[^"]*"[^>]*>Bo ended Host’s run of 3 matches in a row\.<\/span>/);
    // back to single games, the line about the run of matches goes with it
    assert.equal(act(S, 'h', { type: 'settings', bestOf: 1 }), null);
    assert.ok(!draw(S, 'w').includes('runover'));
  });

  test('a pair’s run of wins: both names, and confetti for both who ended it', () => {
    const S = partnersFinished(); // Host and Cy (Red) beat Bo and Di
    S.settings.stayOn = true;
    S.ended = { n: 4, id: 'b', name: 'Bo', mate: 'd', mateName: 'Di' };
    state.local.fresh = { ended: { key: '', before: null, at: -Infinity } }; // as if this tab had seen the game being played
    assert.match(draw(S, 'h'), /<span class="runover new"[^>]*><span class="confetti"[^]*?<\/span>You and Cy ended Bo and Di’s run of 4 games in a row!<\/span>/);
    assert.match(draw(S, 'c'), /<span class="confetti"[^]*?<\/span>You and Host ended Bo and Di’s run of 4 games in a row!<\/span>/);
    assert.match(draw(S, 'd'), /<span class="runover new"[^>]*>Host and Cy ended your pair’s run of 4 games in a row\.<\/span>/);
    assert.match(draw(S, 'e'), /<span class="runover new"[^>]*>Host and Cy ended Bo and Di’s run of 4 games in a row\.<\/span>/);
    // someone who's left the room since is still named
    delete S.players.d;
    assert.match(draw(S, 'e'), /ended Bo and Di’s run/);
    // a doctored view can't put markup on the page, nor a run that isn't one
    const doctor = (ended) => (v) => ({ ...v, ended });
    assert.match(draw(S, 'e', Date.now(), doctor({ n: 3, id: 'b', name: '<b>x</b>' })), /ended Bo’s run/, 'Bo is still in the room');
    assert.match(draw(S, 'e', Date.now(), doctor({ n: 3, id: 'zz', name: '<b>x</b>' })), /ended &lt;b&gt;x&lt;\/b&gt;’s run/);
    for (const junk of [{ n: 0, id: 'b' }, { n: 'x', id: 'b' }, { n: 3 }, 'b', [1]]) assert.ok(!draw(S, 'e', Date.now(), doctor(junk)).includes('runover'), JSON.stringify(junk));
  });

  test('winner stays on: the night’s longest run in the waiting room and the result, and a line when a run goes past it', () => {
    const S = lobby();
    addPlayer(S, 'x', 'Di');
    assert.equal(act(S, 'h', { type: 'settings', stayOn: true }), null);
    for (const id of ['w', 'x']) assert.equal(act(S, id, { type: 'line', join: true }), null);
    assert.match(draw(S, 'w'), /Whoever is about to face a run of two or more is told there’s a run to end\. The waiting room keeps the night’s longest run \(single games and matches each have their own\), and the result says when a run goes past it\./, 'the help card says so');
    const won = (loser) => {
      assert.equal(act(S, 'h', { type: 'start' }), null);
      assert.equal(act(S, loser, { type: 'resign' }), null);
    };
    won('b'); // the host has won 1: Cy comes on
    assert.ok(!draw(S, 'b').includes('longest run'), 'one win is no run');
    won('w'); // 2: Di comes on
    let html = draw(S, 'b');
    assert.match(html, /Host has won 2 games in a row, the longest run tonight\. Di takes Black’s seat/, 'said once, with the run');
    assert.ok(!html.includes('Longest run tonight') && !html.includes('newrecord'), 'the first run breaks no record');
    assert.match(draw(S, 'h'), /You have won 2 games in a row, the longest run tonight\./);
    won('x'); // 3: Bo comes back on
    won('h'); // Bo ends it: Cy comes on for the host
    html = draw(S, 'x');
    assert.match(html, /Bo has won the last game\. Longest run tonight: Host, 3 games\./);
    assert.match(draw(S, 'h'), /Longest run tonight: You, 3 games\./);
    won('w');
    won('x'); // Bo 3: as long, which is no record
    html = draw(S, 'b');
    assert.match(html, /You have won 3 games in a row\. Longest run tonight: Host, 3 games\./);
    assert.ok(!html.includes('newrecord'));
    // Bo goes past it: a line on the result, popping in as it happens, and heard with the result
    assert.equal(act(S, 'h', { type: 'start' }), null);
    draw(S, 'b');
    assert.equal(act(S, 'h', { type: 'resign' }), null);
    html = draw(S, 'b');
    assert.match(html, /<span class="newrecord new" style="--age:-\d+ms">A new record: 4 games in a row!<\/span>/);
    assert.match(html, /You have won 4 games in a row, the longest run tonight\./);
    assert.equal(spokenText(state.view, 'You win!'), 'You win! A new record: 4 games in a row!');
    assert.match(draw(S, 'w'), /<span class="newrecord new"[^>]*>A new record: 4 games in a row!<\/span>[^]*Bo has won 4 games in a row, the longest run tonight\./);
    // a first view of the result (a reload, say) tells of it, without the pop
    for (const key of Object.keys(state.local)) delete state.local[key];
    assert.match(draw(S, 'b'), /<span class="newrecord">A new record: 4 games in a row!<\/span>/);
    // and the next game has none of it
    assert.equal(act(S, 'h', { type: 'start' }), null);
    assert.ok(!draw(S, 'b').includes('newrecord'));
    // in matches, a run counts matches, and so does its longest
    assert.equal(act(S, 'h', { type: 'reset' }), null);
    S.settings.bestOf = 3;
    S.longest.matches = { n: 2, id: 'h', name: 'Host', live: false };
    assert.match(draw(S, 'w'), /Longest run tonight: Host, 2 matches\./);
  });

  test('winner stays on: whoever is about to face a run of two or more is told there’s a run to end, and only they are', () => {
    const S = lobby();
    addPlayer(S, 'x', 'Di');
    assert.equal(act(S, 'h', { type: 'settings', stayOn: true }), null);
    for (const id of ['w', 'x']) assert.equal(act(S, id, { type: 'line', join: true }), null);
    const won = (loser) => {
      assert.equal(act(S, 'h', { type: 'start' }), null);
      assert.equal(act(S, loser, { type: 'resign' }), null);
    };
    won('b'); // the host has won 1: Cy comes on
    assert.ok(!draw(S, 'w').includes('class="stake"'), 'one win is no run to end');
    won('w'); // 2: Di comes on, and is told after the game, for the next one; nobody else is
    assert.match(draw(S, 'x'), /<div class="stayon"><p class="stake"><span aria-hidden="true">♛ <\/span>Win the next game to end Host’s run of 2 games in a row\.<\/p><p><b>Winner stays on\.<\/b>/);
    for (const id of ['h', 'b', 'w']) assert.ok(!draw(S, id).includes('class="stake"'), id);
    // in the waiting room too, and as the game starts
    assert.equal(act(S, 'h', { type: 'reset' }), null);
    assert.match(draw(S, 'x'), /<p class="stake">[^]*?Win the next game to end Host’s run of 2 games in a row\.<\/p>/);
    assert.equal(act(S, 'h', { type: 'start' }), null);
    assert.match(draw(S, 'x'), /<p class="stake"><span aria-hidden="true">♛ <\/span>Win this game to end Host’s run of 2 games in a row\.<\/p>/);
    for (const id of ['h', 'b']) assert.ok(!draw(S, id).includes('class="stake"'), id);
    // not once the game is under way
    while (S.phase === 'opening') {
      for (const [id, seat] of [['h', 'R'], ['x', 'B']]) {
        if (S.phase === 'opening' && !S.opening.picks[seat]) act(S, id, { type: 'open', card: S.hands[seat][0], col: openingCols(S.board, seat, S.opening.round)[0] });
      }
    }
    assert.ok(!draw(S, 'x').includes('class="stake"'));
    // a doctored name can't put markup on the page
    assert.equal(act(S, 'x', { type: 'resign' }), null); // 3: Bo comes on
    S.players.h.name = '<b>H</b>';
    assert.match(draw(S, 'b'), /Win the next game to end &lt;b&gt;H&lt;\/b&gt;’s run of 3 games in a row\./);
    // in a match, it's the match to win
    const T = lobby();
    assert.equal(act(T, 'h', { type: 'settings', stayOn: true, bestOf: 3 }), null);
    for (let i = 0; i < 4; i++) {
      assert.equal(act(T, 'h', { type: 'start' }), null);
      assert.equal(act(T, 'b', { type: 'resign' }), null);
    }
    assert.match(draw(T, 'b'), /Win the match to end Host’s run of 2 matches in a row\./);
    assert.equal(act(T, 'h', { type: 'start' }), null);
    assert.match(draw(T, 'b'), /Win this match to end Host’s run of 2 matches in a row\./);
    // not in the daily deal, which isn't part of the run
    assert.equal(act(T, 'h', { type: 'reset' }), null);
    assert.equal(act(T, 'h', { type: 'endMatch' }), null);
    assert.equal(act(T, 'h', { type: 'settings', bestOf: 1 }), null);
    T.streak = { id: 'h', n: 2 };
    assert.equal(act(T, 'b', { type: 'seat', seat: null }), null);
    assert.equal(act(T, 'h', { type: 'daily' }), null);
    assert.equal(stakeText(viewOf(T, 'h')), '');
  });

  test('winner stays on: with partners, both of the pair facing a run are told, each with their partner’s name, or the bot’s', () => {
    const S = foursome(); // Host and Cy on Red, Bo and Di on Black, Ed watching
    S.settings.stayOn = true;
    S.streak = { id: 'h', n: 3, mate: 'c' };
    assert.match(draw(S, 'b'), /<p class="stake">[^]*?Win the next game with Di to end Host and Cy’s run of 3 games in a row\.<\/p>/);
    assert.match(draw(S, 'd'), /Win the next game with Bo to end Host and Cy’s run of 3 games in a row\./);
    for (const id of ['h', 'c', 'e']) assert.ok(!draw(S, id).includes('class="stake"'), id);
    // a bot partner
    assert.equal(act(S, 'd', { type: 'seat', seat: null }), null);
    assert.equal(act(S, 'h', { type: 'bot', seat: 'B2' }), null);
    assert.match(draw(S, 'b'), /Win the next game with the practice bot to end Host and Cy’s run of 3 games in a row\./);
    assert.equal(act(S, 'h', { type: 'start' }), null);
    assert.match(draw(S, 'b'), /Win this game with the practice bot to end Host and Cy’s run of 3 games in a row\./);
    // the night's longest run, a pair's, with you first if it's yours
    assert.equal(act(S, 'h', { type: 'reset' }), null);
    S.longest.games = { n: 4, id: 'b', name: 'Bo', mate: 'd', mateName: 'Di', live: false };
    assert.match(draw(S, 'e'), /Host and Cy have won 3 games in a row\. Longest run tonight: Bo and Di, 4 games\./);
    assert.match(draw(S, 'd'), /Longest run tonight: You and Bo, 4 games\./);
    // someone who's left the room since is still named, and a doctored view can't put markup on the page, nor a run that isn't one
    delete S.players.d;
    assert.match(draw(S, 'e'), /Longest run tonight: Bo and Di, 4 games\./);
    const doctor = (fields) => (v) => ({ ...v, ...fields });
    assert.match(draw(S, 'e', Date.now(), doctor({ longest: { n: 5, id: 'zz', name: '<b>x</b>' } })), /Longest run tonight: &lt;b&gt;x&lt;\/b&gt;, 5 games\./);
    for (const junk of [{ n: 1, id: 'b' }, { n: 'x', id: 'b' }, { n: [5], id: 'b' }, { n: 3 }, 'b', [1]]) assert.ok(!draw(S, 'e', Date.now(), doctor({ longest: junk })).includes('Longest run'), JSON.stringify(junk));
    const T = partnersFinished();
    T.settings.stayOn = true;
    assert.match(draw(T, 'e', Date.now(), doctor({ newRecord: 3 })), /<span class="newrecord[^"]*"[^>]*>A new record: 3 games in a row!<\/span>/);
    for (const junk of [1, 'x', '<b>', [5], { n: 5 }]) assert.ok(!draw(T, 'e', Date.now(), doctor({ newRecord: junk })).includes('newrecord'), JSON.stringify(junk));
  });

  test('winner stays on: once someone new joins a run’s side, nobody is told of a run to end, nor of one ended by that side’s next win', () => {
    const S = foursome(); // Host and Cy on Red, Bo and Di on Black, Ed watching
    assert.equal(act(S, 'h', { type: 'settings', stayOn: true }), null);
    assert.match(draw(S, 'e'), /The winner leaving the table, a change of partners, a change to the number of players/, 'the help card says so');
    // a run the host holds alone, with a bot partner: Bo and Di can end it
    assert.equal(act(S, 'c', { type: 'seat', seat: null }), null);
    assert.equal(act(S, 'h', { type: 'bot', seat: 'R2' }), null);
    S.streak = { id: 'h', n: 3 };
    assert.equal(stakeText(viewOf(S, 'b')), 'Win the next game with Di to end Host’s run of 3 games in a row.');
    // Cy takes the bot's seat: a new side, with no run yet
    assert.equal(act(S, 'c', { type: 'seat', seat: 'R2' }), null);
    for (const id of ['b', 'd']) assert.equal(stakeText(viewOf(S, id)), '', id);
    assert.ok(!draw(S, 'b').includes('class="stake"'));
    assert.equal(act(S, 'h', { type: 'start' }), null);
    assert.equal(act(S, 'b', { type: 'resign' }), null);
    for (const id of ['c', 'b']) assert.ok(!draw(S, id).includes('runover'), `${id}: their first win together ends nobody’s run`);
  });

  test('the daily deal: a button for the host, no Hint, and a result to compare that names no cards', () => {
    const L = newGame('ABCDE', 'h');
    addPlayer(L, 'h', 'Ana');
    assert.match(draw(L, 'h'), /<button class="btn ghost" data-act="daily">Play today’s daily deal<\/button>/);
    assert.ok(!draw(lobby(), 'b').includes('data-act="daily"'), 'only the host starts it');
    const { S } = againstBot(true);
    let html = draw(S, 'h');
    assert.ok(!html.includes('data-act="hint"') && !html.includes('id="undo"'), 'no Hint, no Undo');
    let now = Date.now();
    for (let i = 0; i < 400 && S.phase !== 'over'; i++) {
      now += 1300;
      if (S.phase === 'play' && S.turn === 'R') act(S, 'h', { type: 'discard', card: S.hands.R[0] }, { now });
      else if (S.phase === 'opening' && !S.opening.picks.R) act(S, 'h', { type: 'open', card: S.hands.R[0], col: openingCols(S.board, 'R', S.opening.round)[0] }, { now });
      else expire(S, now);
    }
    assert.equal(S.phase, 'over');
    html = draw(S, 'h');
    assert.match(html, /The daily deal for [^<]+: everyone who plays it today gets these same cards\./);
    // looked at on a later day, it's that day's deal: it says which day, not "today"
    const day = new Date(2026, 11, 9, 12).getTime();
    assert.match(dailyLine('2026-12-09', day), /^The daily deal for [^:]+: everyone who plays it today gets these same cards\.$/);
    assert.match(dailyLine('2026-12-09', day + 86400000), /^The daily deal from [^:]*9[^:]*: everyone who played it that day got these same cards\.$/);
    S.daily = '2020-01-02';
    assert.match(draw(S, 'h'), /<p class="dailytag">The daily deal from [^<]+: everyone who played it that day got these same cards\.<\/p>/, 'a deal from an earlier day');
    assert.match(html, /data-act="recap">Copy your result<\/button>/);
    const text = dailyText(viewOf(S, 'h'));
    const lines = text.split('\n');
    assert.match(lines[0], /^Outrank daily deal, \S/);
    assert.match(lines[1], /^(Beat|Lost to|Drew with) the Hard bot, \d+ spaces to \d+\. Accuracy \d+%\.$/);
    assert.equal(lines.length, 8);
    assert.ok(lines.slice(2, 7).every((l) => /^[🟥⬛⬜]{5}$/u.test(l)), 'the final board');
    assert.equal(lines[7], `Paste this into Outrank to compare it with yours (deal ${S.daily}).`, 'the date as numbers, for a friend’s Outrank to read');
    assert.ok(!/[♥♦♠♣]|\b(?:[2-9]|10|[JQKA])\b(?! spaces)/.test(lines.slice(1).join(' ').replace(/\d+ spaces to \d+|\d+%|\d{4}-\d{2}-\d{2}/g, '')), 'no cards');
    const r = resultFor(viewOf(S, 'h'));
    assert.match(r.summary, /^Daily deal \d{4}-\d{2}-\d{2}: Red \d+, Black \d+.* \(practice\)$/);
    assert.equal(r.practice, true);
  });

  test('waiting for your turn, a tap on an outlined space plans a card there, and only you see it', () => {
    const S = playing();
    const on = S.turn === 'R' ? 'h' : 'b', off = on === 'h' ? 'b' : 'h', seat = S.turn === 'R' ? 'B' : 'R';
    const card = S.hands[seat].find((c) => legalCells(S.board, seat, rankOf(c)).length);
    const cell = legalCells(S.board, seat, rankOf(card))[0];
    state.local.selected = card;
    let html = draw(S, off);
    assert.match(html, /Tap an outlined space to plan the [^ ]+ there: it’s played the moment your turn starts/);
    assert.match(html, new RegExp(`<button class="cell[^"]* plan" data-act="plan" data-spot="${cell}"[^>]*aria-label="Plan to play [^"]+ here as your turn starts`));
    assert.equal(act(S, off, { type: 'plan', card, cell }), null);
    html = draw(S, off);
    // the space by row and column, counted as the board's own labels count them for this player (turned for Black)
    const n = seat === 'B' ? SIZE * SIZE - 1 - cell : cell;
    const where = `row ${Math.floor(n / SIZE) + 1}, column ${(n % SIZE) + 1}`;
    assert.match(html, new RegExp(`<p class="planline"><span><b>Planned:</b> the ${cardLabel(card)} on ${where}, played the moment your turn starts if it still can be\\.`));
    assert.match(html, new RegExp(`data-spot="${cell}" aria-label="The [^"]+ is planned for here: tap to drop the plan\\. ${where[0].toUpperCase() + where.slice(1)}:`), 'the board’s label for that space says the same');
    assert.match(html, /data-act="plan" data-v="off">Drop the plan<\/button>/);
    assert.match(html, /class="pc [rk] ghost planned"/);
    assert.match(html, new RegExp(`class="hcard[^"]* planned"[^>]*data-card="${card}"`));
    assert.match(html, /The [^"]+ is planned for here: tap to drop the plan/);
    for (const id of [on, 'w']) {
      const theirs = draw(S, id);
      assert.ok(!theirs.includes('Planned:') && !theirs.includes('ghost planned'), id);
    }
    assert.match(moveText(viewOf(S, 'w'), { seat: 'R', kind: 'play', card: '7h', cell: 12, took: null, planned: true }), /^Host played the 7♥, planned ahead\.$/);
  });

  test('on your turn, a plan waits for your answer to a draw offer, and says so', () => {
    const S = playing();
    const on = S.turn === 'R' ? 'h' : 'b', off = on === 'h' ? 'b' : 'h', seat = S.turn === 'R' ? 'B' : 'R';
    const card = S.hands[seat].find((c) => legalCells(S.board, seat, rankOf(c)).length);
    const cell = legalCells(S.board, seat, rankOf(card))[0];
    assert.equal(act(S, off, { type: 'plan', card, cell }), null);
    assert.equal(act(S, on, { type: 'draw' }), null);
    assert.equal(act(S, on, { type: 'discard', card: S.hands[S.turn][0] }), null);
    const html = draw(S, off);
    assert.match(html, /<h2[^>]*>Your turn<\/h2>/);
    assert.match(html, new RegExp(`<p class="planline"><span><b>Planned:</b> the ${cardLabel(card)} on row \\d, column \\d\\. It waits for your answer to the draw offer: play on and it’s played, if it still can be\\.`));
    assert.match(html, /data-act="plan" data-v="off">Drop the plan<\/button>/);
    assert.match(html, /class="pc [rk] ghost planned"/, 'the planned card shows faintly on its space');
    assert.match(html, /data-act="draw" data-v="no">Play on<\/button>/);
  });

  test('with partners, a plan dropped because your partner played there first says so', () => {
    const S = partnersPlaying();
    S.turn = 'R';
    S.board[17] = { card: '7h', seat: 'R', depth: 1, under: [] };
    S.planGone = { h: { card: '13h', cell: 17 } };
    assert.match(draw(S, 'h'), /Your planned K♥ wasn’t played: your partner’s 7♥ is on that space now\. Choose again\./);
    S.board[17] = { card: '14h', seat: 'R', depth: 1, under: [] };
    assert.match(draw(S, 'h'), /Your planned K♥ wasn’t played: your partner’s A♥ is on that space now\./, 'one it can’t beat');
    S.board[17] = null;
    S.board[12] = { card: '7h', seat: 'R', depth: 1, under: [] };
    S.planGone = { h: { card: '13h', cell: 12 } };
    assert.match(draw(S, 'h'), /Your planned K♥ wasn’t played: that space doesn’t link back to your home row any more\./);
  });

  test('a plan that couldn’t be made is explained when your turn comes', () => {
    const S = playing();
    S.turn = 'R';
    const card = S.hands.R[0];
    S.board[12] = { card: '14s', seat: 'B', depth: 1, under: [] };
    S.planGone = { h: { card, cell: 12 } };
    assert.match(draw(S, 'h'), new RegExp(`<p class="planline gone" role="status">Your planned ${cardLabel(card)} wasn’t played: Black’s A♠ is on that space now\\. Choose again\\.</p>`));
    assert.ok(!draw(S, 'b').includes('planline'));
  });

  test('the time bank: picked from the clock, and each player’s bank shown, the one on the clock counting down', () => {
    const S = lobby();
    assert.equal(act(S, 'h', { type: 'settings', bank: 300 }), null);
    assert.match(draw(S, 'h'), /<select id="turnTimer">[^]*<option value="b300" selected>Time bank: 5 minutes each<\/option>/);
    assert.match(draw(S, 'b'), /<b>Time bank:<\/b> 5 minutes each for the whole game, used only while it’s your move\. Once yours is empty, you have 10 seconds a move/);
    const t0 = Date.now();
    assert.equal(act(S, 'h', { type: 'start' }, { now: t0 }), null);
    assert.match(draw(S, 'h', t0), /<span class="bank sR run" data-bank="R"><span class="sw"><\/span>You <b>5:00<\/b><i><\/i><\/span><span class="bank sB run" data-bank="B">/, 'both choose opening cards at once');
    assert.equal(act(S, 'h', { type: 'open', card: S.hands.R[0] }, { now: t0 }), null);
    assert.equal(act(S, 'b', { type: 'open', card: S.hands.B[0] }, { now: t0 }), null);
    if (S.phase !== 'play') return; // a tie on the opening cards: covered by the rules tests
    const on = S.turn === 'R' ? 'h' : 'b';
    const html = draw(S, on, S.bankFrom[S.turn] + S.bank[S.turn] + 3000);
    assert.match(html, new RegExp(`<span class="bank s${S.turn} run grace urgent" data-bank="${S.turn}"><span class="sw"></span>You <b>0:07</b><i> to move</i>`), 'an empty bank: the grace for the move');
    assert.match(html, /Once it’s empty, you have 10 seconds a move, then your lowest card is discarded\./);
    const B = { R: { ms: 5000, due: 15000 }, B: { ms: 60000, due: null } };
    assert.deepEqual(bankShown(B, 'R', 6000), { text: '0:09', running: true, grace: true, urgent: true, due: 9000 });
    assert.deepEqual(bankShown(B, 'B', 6000), { text: '1:00', running: false, grace: false, urgent: false, due: null });
  });

  test('against the bot, Undo shows once you’ve moved; not between people', () => {
    const { S, now } = againstBot();
    assert.ok(!draw(S, 'h').includes('id="undo"'));
    assert.equal(act(S, 'h', { type: 'discard', card: S.hands.R[0] }, { now }), null);
    assert.match(draw(S, 'h'), /<button class="btn ghost" id="undo" data-act="undo" title="Take back your last move, and the bot’s reply">Undo<\/button>/);
    const P = playing();
    const on = P.turn === 'R' ? 'h' : 'b';
    assert.equal(act(P, on, { type: 'discard', card: P.hands[P.turn][0] }), null);
    assert.ok(!draw(P, on).includes('id="undo"'));
  });

  test('after a game, the replay jumps to your weakest moves and the biggest swing', () => {
    const S = turnedGame();
    const V = viewOf(S, 'h');
    const leads = leadsOf(V);
    assert.deepEqual(leads, [0, -1, 0, -1, 1, -1, 1]);
    const tp = turningPoints(V, leads);
    assert.deepEqual(tp.weak.map((m) => [m.n, m.grade]), [[7, 'blunder'], [3, 'mistake']]);
    assert.deepEqual(tp.swing, { n: 5, seat: 'R', by: 2 });
    assert.deepEqual(turningPoints(viewOf(S, 'b'), leads).weak, [], 'Bo’s worst was Good');
    assert.equal(turningPoints(viewOf(S, 'w'), leads).weak, null, 'nothing of their own for someone watching');
    let html = draw(S, 'h');
    assert.match(html, /<div class="turns" role="group" aria-label="Turning points"><span class="mute">Your weakest moves:<\/span><button class="btn ghost sm" type="button" data-act="jump" data-v="7" aria-label="Move 7, Blunder"><b class="gm g-blunder" aria-hidden="true">\?\?<\/b> Move 7<\/button>/);
    assert.match(html, /data-act="swing" data-v="5"[^>]*>Biggest swing: move 5<\/button>/);
    assert.match(draw(S, 'b'), /None of your moves was below Good\./);
    html = draw(S, 'w');
    assert.ok(!html.includes('Your weakest') && html.includes('data-act="swing"'));
  });

  test('a lead chart under the replay: a point for every move to tap, turned over for Black, and said in words', () => {
    const S = turnedGame();
    state.local.replay = 3;
    const html = draw(S, 'h');
    assert.equal((html.match(/<rect class="hit" data-v="\d+"/g) || []).length, 7, 'a strip for each move, lit under the pointer');
    assert.match(html, /<rect class="hit" data-v="5"[^>]*><title>Move 5: Red ahead by 1<\/title><\/rect>/);
    assert.match(html, /<svg viewBox="0 0 300 64" role="img" aria-label="Who was ahead after each move\. Red’s biggest lead: 1 after move 5\. Black’s biggest lead: 1 after move 2\. At the end: Red ahead by 1\. Now showing move 3\." data-act="lead" data-n="7">/, 'the whole chart takes the tap');
    // a tap goes to the move nearest where it landed, however thin the strips: 7 moves, 48⅓ units apart from x = 5 to 295
    assert.deepEqual([0, 0.02, 0.09, 0.1, 0.5, 0.85, 0.99, 1].map((f) => leadAt(7, f)), [1, 1, 1, 2, 4, 6, 7, 7]);
    assert.deepEqual([leadAt(40, 0.49), leadAt(40, 0.51), leadAt(1, 0.5), leadAt(7, NaN)], [20, 21, 1, 1]);
    assert.match(html, /<div class="leadkey"><span class="sR"><span class="sw"><\/span>Red ahead<\/span><span class="sB">/);
    const x3 = 5 + (2 * 290) / 6; // the third move, of seven
    assert.match(html, new RegExp(`<line class="now" x1="${Math.round(x3 * 10) / 10}"`));
    assert.match(draw(S, 'b'), /<div class="leadkey"><span class="sB"><span class="sw"><\/span>Black ahead<\/span>/, 'Black’s lead goes up for Black');
    assert.ok(!draw(playing(), 'h').includes('leadchart'), 'not during a game');
  });

  test('Copy makes a recap for the group chat: the score, accuracy, the final board, and the best and worst moves', () => {
    const S = turnedGame();
    const text = recapText(viewOf(S, 'h'));
    const lines = text.split('\n');
    assert.equal(lines[0], 'Outrank: Host (Red) beat Bo (Black), 3 spaces to 2.');
    assert.match(lines[1], /^Accuracy: Host \d+%, Bo \d+%\.$/);
    assert.equal(lines[3], 'The final board, Black’s home row at the top:');
    assert.deepEqual(lines.slice(4, 9), ['⬜⬜⬛⬜⬜', '⬜⬜⬛⬜⬜', '⬜⬜🟥⬜⬜', '⬜⬜🟥⬜⬜', '⬜⬜🟥⬜⬜']);
    assert.equal(lines[10], 'Best move: Host’s 8♥ at move 5, taking Bo’s 7♠, a swing of 2 spaces.');
    assert.equal(lines[11], 'Worst move: Host’s K♥ at move 7, rated Blunder.');
    assert.deepEqual(boardSquares(S.board), lines.slice(4, 9));
    const html = draw(S, 'h');
    assert.match(html, /<button class="btn ghost" data-act="recap">Copy the game recap<\/button>/);
    assert.match(html, /<details class="recap" id="recap"><summary id="recapsum">The recap as text<\/summary><pre>Outrank: Host \(Red\) beat Bo \(Black\), 3 spaces to 2\./);
    state.local.recapOpen = S.gameId;
    assert.match(draw(S, 'h'), /<details class="recap" id="recap" open>/);
  });

  test('the help card tells of planning a move, Undo, the daily deal and the replay’s turning points', () => {
    const html = draw(lobby(), 'b');
    assert.match(html, /Waiting for your turn\? Pick a card and tap an outlined space to plan it/);
    assert.match(html, /Undo takes back your last move and the bot’s reply\. The daily deal gives everyone the same cards each day/);
    assert.match(html, /the replay jumps to your weakest moves and the biggest swing, a chart shows who was ahead/);
  });
});

/** Four at the table with partners on: Host and Cy on Red, Bo and Di on Black, Ed watching. */
function foursome() {
  const S = newGame('ABCDE', 'h');
  for (const [id, name] of [['h', 'Host'], ['b', 'Bo'], ['c', 'Cy'], ['d', 'Di'], ['e', 'Ed']]) addPlayer(S, id, name);
  assert.equal(act(S, 'h', { type: 'settings', partners: true }), null);
  return S;
}

/** Partners in play: Red 1 opens with the 5♥ and Black 1 with the 9♠, so Red 2 (Cy) moves first. */
function partnersPlaying(S = foursome()) {
  assert.equal(act(S, 'h', { type: 'start' }), null);
  for (const [c, card] of [['R', '5h'], ['B', '9s']]) {
    const all = S.decks[c].concat(S.hands[c], S.hands[c + '2']).filter((x) => x !== card);
    S.hands[c] = [card, all.pop(), all.pop()];
    S.hands[c + '2'] = [all.pop(), all.pop(), all.pop()];
    S.decks[c] = all;
  }
  for (const [id, card] of [[S.players.h.seat === 'R' ? 'h' : 'b', '5h'], [S.players.b.seat === 'B' ? 'b' : 'h', '9s']]) assert.equal(act(S, id, { type: 'open', card }), null);
  assert.equal(S.turn, 'R2');
  return S;
}

/** A partners game played out: Red plays its first card that can go anywhere, Black only discards. */
function partnersFinished() {
  const S = partnersPlaying();
  for (let i = 0; i < 300 && S.phase !== 'over'; i++) {
    const spot = S.turn, c = spot[0], id = Object.keys(S.players).find((k) => S.players[k].seat === c && !!S.players[k].slot === spot.length > 1);
    const card = c === 'R' && S.hands[spot].find((x) => legalCells(S.board, c, rankOf(x)).length);
    assert.equal(act(S, id, card ? { type: 'play', card, cell: legalCells(S.board, c, rankOf(card))[0] } : { type: 'discard', card: S.hands[spot][0] }), null);
  }
  assert.equal(S.phase, 'over');
  return S;
}

describe('Outrank screens: partners', () => {
  test('the waiting room has four seats, what each does, and the host’s Players setting and Change partners', () => {
    const S = foursome();
    const html = draw(S, 'h');
    assert.match(html, /<select id="players"><option value="2">2<\/option><option value="4" selected>4, as partners<\/option><\/select>/);
    const seats = [...html.matchAll(/<div class="seat s([RB])"><h3><span class="sw"><\/span>([^<]+)<\/h3><p class="mute role">([^<]+)<\/p>/g)].map((m) => m.slice(1));
    assert.deepEqual(seats, [['R', 'Red 1', 'Places the opening card'], ['B', 'Black 1', 'Places the opening card'], ['R', 'Red 2', 'Moves first if the color starts'], ['B', 'Black 2', 'Moves first if the color starts']]);
    assert.match(html, /<div class="seats four">/);
    assert.match(html, /data-act="partners"[^>]*>Change partners<\/button>/);
    assert.match(html, /The first four people play, two to a color; anyone else can watch\./);
    assert.match(draw(S, 'e'), /<b>Players:<\/b> four, as partners: two to a color, each with their own three cards/);
    assert.equal(act(S, 'd', { type: 'seat', seat: null }), null);
    const open = draw(S, 'e');
    assert.match(open, /data-act="seat" data-seat="B2">Play Black 2<\/button>/);
    assert.match(draw(S, 'h'), /All four seats need a player online\./);
    assert.ok(!draw(S, 'h').includes('data-act="daily"'), 'the daily deal is for two players');
  });

  test('during play, the header names both partners and marks whose turn it is, and the order of turns says who’s next', () => {
    const S = partnersPlaying();
    const html = draw(S, 'e');
    // each name a span of its own, so on a phone each goes on its own line (see styles.css) and neither is cut short
    assert.match(html, /<div class="score sR turn">[\s\S]*?<span class="sname two"><b>Red<\/b> <small><span>Host<\/span><span class="sep"> · <\/span><span class="on" title="Red 2, to play">Cy<\/span><\/small><\/span>/);
    assert.match(html, /<div class="score sB">[\s\S]*?<small><span>Bo<\/span><span class="sep"> · <\/span><span>Di<\/span><\/small>/);
    assert.match(draw(lobby(), 'w'), /<span class="sname"><b>Red<\/b> <small>Host<\/small><\/span>/, 'one name: as it was');
    // the order of turns, each with how many cards they hold
    const order = [...html.matchAll(/<li class="s([RB])[^"]*" title="([^"]+)"><span class="sw"><\/span><span class="pn">([^<]+)<\/span><small class="held" title="(\d) cards? in hand">[^]*?<\/small>(?:<em>([^<]+)<\/em>)?<\/li>/g)].map((m) => m.slice(1).filter(Boolean));
    assert.deepEqual(order, [['R', 'Red 2', 'Cy', '3', 'to play'], ['B', 'Black 2', 'Di', '3', 'next'], ['R', 'Red 1', 'Host', '3'], ['B', 'Black 1', 'Bo', '3']]);
    assert.match(html, /<small class="held" title="3 cards in hand"><span class="or-sr">holding <\/span>3<span class="or-sr"> cards,<\/span><\/small>/);
    assert.match(html, /<span class="pn">Bo<\/span><small class="held" title="3 cards in hand"><span class="or-sr">holding <\/span>3<span class="or-sr"> cards<\/span><\/small><\/li>/, 'no comma when nothing follows');
    assert.ok(!html.includes('class="otime'), 'no time bank, no times');
    assert.match(html, /<h2>Red to play<\/h2><p class="mute">Cy \(Red 2\) is choosing a card\.<\/p>/);
    assert.match(draw(S, 'c'), /<h2[^>]*>Your turn<\/h2>/);
    assert.match(draw(S, 'h'), /Waiting for your partner Cy to play\./);
    assert.match(draw(S, 'b'), /<h2>Cy’s turn<\/h2><p class="mute">.*Waiting for Cy to play\./);
    const side = draw(S, 'e');
    assert.match(side, /<span class="pn">Cy<\/span>\s*<em class="hl">to play<\/em>/);
    assert.match(side, /<span class="pn">Di<\/span>\s*<em>next<\/em>/);
  });

  test('a second partner waits through the opening, holding their own hand', () => {
    const S = foursome();
    assert.equal(act(S, 'h', { type: 'start' }), null);
    const html = draw(S, 'c');
    assert.match(html, /Host places Red’s opening card\. If Red’s is the lower card, you make the first move, from your own hand: nobody else sees it, your partner included\./);
    assert.equal((html.match(/<button class="hcard[^"]*"[^>]* disabled/g) || []).length, 3, 'their cards, not to be picked yet');
    assert.ok(!html.includes('data-act="hint"') && !html.includes('data-act="open"'));
    assert.equal(keysLive(viewOf(S, 'c')), false);
    assert.equal(pickLive(viewOf(S, 'c')), false);
  });

  test('a draw offer is for both partners: the other side sees who offered it, and either can answer', () => {
    const S = partnersPlaying();
    assert.equal(act(S, 'c', { type: 'draw' }), null);
    assert.match(draw(S, 'b'), /<b>Cy \(Red\) offers a draw, for their side\.<\/b> Accept it and the game ends level; play on and it’s turned down\. Either of you can answer\./);
    assert.match(draw(S, 'h'), /Your partner Cy offered a draw, for you both\. Waiting for Bo and Di to answer\./);
    assert.match(draw(S, 'h'), /title="Give up this game for you and your partner: the other side wins"/);
  });

  test('a player out of cards is told their turns are skipped, and the others see it', () => {
    const S = partnersPlaying();
    S.decks.R = [];
    S.hands.R = [];
    assert.equal(act(S, 'c', { type: 'discard', card: S.hands.R2[0] }), null);
    assert.match(draw(S, 'h'), /You’re out of cards, so your turns are skipped\. Waiting for Di to play\./);
    const html = draw(S, 'e');
    assert.match(html, /<li class="sR out" title="Red 1"><span class="sw"><\/span><span class="pn">Host<\/span><small class="held" title="0 cards in hand">[^]*?<\/small><em>out of cards<\/em><\/li>/);
    assert.match(html, /<span class="pn">Host<\/span>[^<]*(?:<em>[^<]*<\/em>\s*)*<em>out of cards<\/em>/);
  });

  test('each of the four has a time bank, shown in their pill in the order of turns, not in a row of its own', () => {
    const S = foursome();
    assert.equal(act(S, 'h', { type: 'settings', bank: 300 }), null);
    partnersPlaying(S);
    let html = draw(S, 'd');
    const banks = [...html.matchAll(/data-bank="(\w+)"/g)].map((m) => m[1]);
    assert.deepEqual(banks, ['R2', 'B2', 'R', 'B'], 'once each, from the player on turn');
    assert.match(html, /<li class="sR now" title="Red 2"><span class="sw"><\/span><span class="pn">Cy<\/span><small class="held"[^>]*>[^]*?<\/small><span class="otime" data-bank="R2" title="Time bank"><b>5:00<\/b><i class="or-sr"><\/i><\/span><em>to play<\/em><\/li>/);
    assert.ok(!html.includes('class="bank ') && !html.includes('class="clock banks"'), 'no row of banks, and no note for someone not on the clock');
    html = draw(S, 'c');
    assert.match(html, /<p class="clock banks"><small>Your time bank runs only while it’s your move\./, 'the note, for the player on the clock');
    // in grace: red, and "to move" for screen readers
    const due = S.bankFrom.R2 + S.bank.R2 + 3000;
    assert.match(draw(S, 'e', due), /<span class="otime grace urgent" data-bank="R2" title="Time bank"><b>0:07<\/b><i class="or-sr"> to move<\/i><\/span>/);
    // looking back through the game, the order of turns isn't shown: the banks have their row there
    assert.equal(act(S, 'c', { type: 'discard', card: S.hands.R2[0] }), null);
    state.local.catchup = 1;
    html = draw(S, 'd');
    assert.match(html, /<h2>The game so far<\/h2>/);
    assert.deepEqual([...html.matchAll(/class="bank [^"]*" data-bank="(\w+)"/g)].map((m) => m[1]), ['B2', 'R', 'B', 'R2'], 'your own first');
  });

  test('after the game: the winning pair, a row of grades for each player, and a recap naming both sides', () => {
    const S = partnersFinished();
    assert.match(draw(S, 'e'), /<h2>Host and Cy win!<\/h2>/);
    assert.match(draw(S, 'c'), /<h2>You win!<\/h2>/);
    assert.match(draw(S, 'd'), /<p class="lost">You lost\.<\/p>/);
    // a row for each player with rated moves, named with their place
    const rows = [...draw(S, 'e').matchAll(/<li class="s([RB])"><span class="sw"><\/span><span class="pn">(\w+)<\/span> <small class="mute">([^<]+)<\/small>/g)].map((m) => m.slice(1).join(' '));
    assert.ok(rows.includes('R Host Red 1') && rows.includes('R Cy Red 2'), rows.join(', '));
    const text = recapText(viewOf(S, 'e'));
    assert.match(text, /^Outrank: Host & Cy \(Red\) beat Bo & Di \(Black\), \d+ spaces to \d+\./);
    assert.match(text, /\nAccuracy: (Host|Cy) \d+%/);
    const r = resultFor(viewOf(S, 'c'));
    assert.deepEqual([r.outcome, r.players, r.winners], ['won', ['Host', 'Cy', 'Bo', 'Di'], ['Host', 'Cy']]);
    assert.equal(resultFor(viewOf(S, 'b')).outcome, 'lost');
  });

  test('a partners match shows each side’s two names, and Hint works for a player with a bot partner', () => {
    const S = foursome();
    assert.equal(act(S, 'h', { type: 'settings', bestOf: 3 }), null);
    partnersPlaying(S);
    assert.match(draw(S, 'e'), /<span class="pips"/);
    assert.equal(act(S, 'h', { type: 'resign' }), null);
    assert.match(draw(S, 'e'), /<b>Best of 3:<\/b> <span class="pn">Host and Cy<\/span> <b>0<\/b> · <span class="pn">Bo and Di<\/span> <b>1<\/b>\./);
    assert.match(draw(S, 'c'), /<span class="pn">Host and You<\/span>/);
    // a bot partner: the game is practice, and Hint is what the bot would do in your seat, from your own hand
    const T = foursome();
    assert.equal(act(T, 'c', { type: 'seat', seat: null }), null);
    assert.equal(act(T, 'h', { type: 'bot', seat: 'R2' }), null);
    assert.equal(act(T, 'h', { type: 'start' }), null);
    for (let i = 0; i < 40 && !(T.phase === 'play' && T.turn === 'R'); i++) {
      if (T.phase === 'opening') {
        for (const [c, id] of [['R', 'h'], ['B', 'b']]) if (T.phase === 'opening' && !T.opening.picks[c]) act(T, id, { type: 'open', card: T.hands[c][0], col: openingCols(T.board, c, T.opening.round)[0] });
      } else if (T.turn === 'R2') expire(T, T.deadline);
      else act(T, T.turn === 'B' ? 'b' : 'd', { type: 'discard', card: T.hands[T.turn][0] });
    }
    assert.deepEqual([T.phase, T.turn, T.practice], ['play', 'R', true]);
    const h = hintFor(viewOf(T, 'h'));
    assert.ok(h && T.hands.R.includes(h.card), 'the hint is a card from your own hand');
    assert.match(draw(T, 'h'), /data-act="hint"/);
    assert.ok(!draw(T, 'h').includes('id="undo"'), 'no Undo with partners');
  });

  test('a doctored view can’t put a bad count, order of turns or offerer on the page', () => {
    const S = partnersPlaying();
    assert.equal(act(S, 'c', { type: 'draw' }), null);
    const v = cleanView({ ...JSON.parse(JSON.stringify(viewFor(S, 'b'))), holds: { R: '<b>', R2: 99, X: 1 }, order: ['R', 'R', 'B', 'B2'], drawOffer: { seat: 'R', declined: false, by: 'nobody' } });
    assert.deepEqual([v.holds, v.order, 'by' in v.drawOffer], [{ R: 0, R2: 3 }, null, false]);
    assert.doesNotThrow(() => draw(S, 'b', Date.now(), (w) => ({ ...w, holds: 'x', order: 'x', turnAt: 'Q', upNext: '<i>' })));
  });

  test('the help card tells of partners', () => {
    assert.match(draw(lobby(), 'b'), /With four players, partners share a color: each has their own three cards, drawn from the color’s half deck, and nobody sees their partner’s\./);
    assert.match(draw(foursome(), 'b'), /With partners, the lower opening card’s Red 2 or Black 2 moves first, then the other color’s, then the two who placed the opening cards, and round again\./);
    assert.match(draw(foursome(), 'b'), /When both colors run out of cards, most spaces wins\./);
  });
});
