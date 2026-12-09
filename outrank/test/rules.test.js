// Tests for Outrank's rules. Run from the repository root with: node --test
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  act, viewFor, newGame, addPlayer, normalizeState, deckFor, legalCells, linked, spaces, cellAt, rankOf, seated, openingCols,
  shiftClock, removable, OTHER, HOME, SIZE, TAKEOVER_AFTER, LOG_MAX,
} from '../js/rules.js';

/** A lobby with a host on Red, Bo on Black and Cy watching. */
function lobby() {
  const S = newGame('ABCDE', 'h');
  addPlayer(S, 'h', 'Host');
  addPlayer(S, 'b', 'Bo');
  addPlayer(S, 'w', 'Cy');
  return S;
}

const ok = (S, id, a) => assert.equal(act(S, id, a), null, `${a.type} by ${id} should be accepted`);
const refused = (S, id, a) => assert.equal(typeof act(S, id, a), 'string', `${a.type} by ${id} should be refused`);
const idOf = { R: 'h', B: 'b' };

/** Deals, then sets both hands so the opening is predictable: Red opens with `r`, Black with `b`. */
function opened(r = '5h', b = '9s') {
  const S = lobby();
  ok(S, 'h', { type: 'start' });
  for (const [seat, card] of [['R', r], ['B', b]]) {
    const deck = S.decks[seat].concat(S.hands[seat]).filter((c) => c !== card);
    S.hands[seat] = [card, deck.pop(), deck.pop()];
    S.decks[seat] = deck;
  }
  ok(S, 'h', { type: 'open', card: r });
  ok(S, 'b', { type: 'open', card: b });
  return S;
}

/** Plays the first legal move for whoever's turn it is, or discards if there is none. */
function autoMove(S) {
  const seat = S.turn;
  for (const card of S.hands[seat]) {
    const cells = legalCells(S.board, seat, rankOf(card));
    if (cells.length) return ok(S, idOf[seat], { type: 'play', card, cell: cells[0] });
  }
  ok(S, idOf[seat], { type: 'discard', card: S.hands[seat][0] });
}

const total = (S) =>
  ['R', 'B'].reduce((n, s) => n + S.hands[s].length + S.decks[s].length + S.discards[s], 0) +
  S.board.reduce((n, c) => n + (c ? c.depth : 0), 0);

describe('setup', () => {
  test('each player has half a deck in their own colors', () => {
    const red = deckFor('R'), black = deckFor('B');
    assert.equal(red.length, 26);
    assert.equal(new Set([...red, ...black]).size, 52);
    assert.ok(red.every((c) => /[hd]$/.test(c)) && black.every((c) => /[sc]$/.test(c)));
  });

  test('the first two people sit down; the rest watch', () => {
    const S = lobby();
    assert.equal(seated(S, 'R'), 'h');
    assert.equal(seated(S, 'B'), 'b');
    assert.equal(S.players.w.seat, null);
  });

  test('only the host starts, and only with both seats filled', () => {
    const S = lobby();
    refused(S, 'b', { type: 'start' });
    ok(S, 'b', { type: 'seat', seat: null });
    refused(S, 'h', { type: 'start' });
    ok(S, 'w', { type: 'seat', seat: 'B' });
    ok(S, 'h', { type: 'start' });
    assert.equal(S.phase, 'opening');
    assert.deepEqual([S.hands.R.length, S.decks.R.length], [3, 23]);
  });

  test('the host can swap colors between games', () => {
    const S = lobby();
    refused(S, 'b', { type: 'swap' });
    ok(S, 'h', { type: 'swap' });
    assert.deepEqual([seated(S, 'R'), seated(S, 'B')], ['b', 'h']);
  });

  test('a seat whose player left can be taken between games', () => {
    const S = lobby();
    refused(S, 'w', { type: 'seat', seat: 'B' });
    S.players.b.online = false;
    ok(S, 'w', { type: 'seat', seat: 'B' });
    assert.equal(seated(S, 'B'), 'w');
    assert.equal(S.players.b.seat, null);
  });

  test('swap and start is one step that changes nothing if the game can’t start', () => {
    const S = lobby();
    S.players.b.online = false;
    refused(S, 'h', { type: 'start', swap: true });
    assert.deepEqual([seated(S, 'R'), seated(S, 'B'), S.phase], ['h', 'b', 'lobby']);
    S.players.b.online = true;
    ok(S, 'h', { type: 'start', swap: true });
    assert.deepEqual([seated(S, 'R'), seated(S, 'B'), S.phase], ['b', 'h', 'opening']);
  });
});

describe('opening', () => {
  test('opening cards stay hidden until both are down, then the lower card starts', () => {
    const S = lobby();
    ok(S, 'h', { type: 'start' });
    const card = S.hands.R[0];
    ok(S, 'h', { type: 'open', card });
    assert.equal(viewFor(S, 'b').opening.mine, null);
    assert.equal(viewFor(S, 'b').opening.down.R, 2, 'Black sees where the face-down card is'); 
    assert.ok(!JSON.stringify(viewFor(S, 'b')).includes(`"${card}"`), 'Black can’t see Red’s opening card');
    refused(S, 'h', { type: 'open', card: S.hands.R[0] });
  });

  test('lower opening card goes first, and both players draw back up to three', () => {
    const S = opened('5h', '9s');
    assert.equal(S.phase, 'play');
    assert.equal(S.turn, 'R');
    assert.equal(S.board[cellAt(HOME.R, 2)].card, '5h');
    assert.equal(S.board[cellAt(HOME.B, 2)].card, '9s');
    assert.equal(S.hands.R.length, 3);
    assert.equal(S.hands.B.length, 3);
  });

  test('you draw back up as soon as you move, so you can plan during the other player’s turn', () => {
    const S = opened('5h', '9s');
    const before = S.decks.R.length;
    ok(S, 'h', { type: 'discard', card: S.hands.R[0] });
    assert.equal(S.turn, 'B');
    assert.equal(S.hands.R.length, 3);
    assert.equal(S.decks.R.length, before - 1);
    assert.equal(viewFor(S, 'h').hand.length, 3);
  });

  test('the first opening card goes in the middle', () => {
    const S = lobby();
    ok(S, 'h', { type: 'start' });
    refused(S, 'h', { type: 'open', card: S.hands.R[0], col: 1 });
    ok(S, 'h', { type: 'open', card: S.hands.R[0], col: 2 });
  });

  test('after a tie, each player chooses either side of their first card', () => {
    const S = opened('7h', '7s');
    assert.equal(S.phase, 'opening');
    assert.equal(S.opening.round, 1);
    assert.equal(S.hands.R.length, 3, 'each draws back up after a tie');
    assert.deepEqual(openingCols(S.board, 'R', 1), [1, 3]);
    assert.deepEqual(viewFor(S, 'h').opening.cols, [1, 3]);
    const r = S.hands.R.find((c) => rankOf(c) !== 7);
    const b = S.hands.B.find((c) => rankOf(c) !== 7 && rankOf(c) !== rankOf(r));
    refused(S, 'h', { type: 'open', card: r }); // two choices, so the space must be given
    refused(S, 'h', { type: 'open', card: r, col: 0 }); // not beside the first card
    refused(S, 'h', { type: 'open', card: r, col: 2 }); // taken
    ok(S, 'h', { type: 'open', card: r, col: 3 });
    ok(S, 'b', { type: 'open', card: b, col: 1 });
    assert.equal(S.phase, 'play');
    assert.equal(S.turn, rankOf(r) < rankOf(b) ? 'R' : 'B');
    assert.equal(S.board[cellAt(HOME.R, 3)].card, r);
    assert.equal(S.board[cellAt(HOME.B, 1)].card, b);
  });

  test('a second tie can go beside either opening card', () => {
    const S = opened('7h', '7s');
    for (const [id, seat, card, col] of [['h', 'R', '9h', 1], ['b', 'B', '9s', 3]]) {
      const i = S.hands[seat].indexOf(card);
      if (i < 0) {
        S.decks[seat] = S.decks[seat].filter((c) => c !== card);
        S.hands[seat][0] = card;
      }
      ok(S, id, { type: 'open', card, col });
    }
    assert.equal(S.opening.round, 2);
    assert.deepEqual(openingCols(S.board, 'R', 2), [0, 3]);
    assert.deepEqual(openingCols(S.board, 'B', 2), [1, 4]);
  });
});

describe('placing cards', () => {
  /** A play-phase game with an empty board and chosen hands. */
  function board(hands) {
    const S = opened();
    S.board = Array(SIZE * SIZE).fill(null);
    S.hands.R = hands.R || ['2h', '8h', '14h'];
    S.hands.B = hands.B || ['3s', '9s', '13s'];
    S.turn = 'R';
    return S;
  }

  test('any empty home-row space is open; nothing else is at first', () => {
    const S = board({});
    assert.deepEqual(legalCells(S.board, 'R', 8), [20, 21, 22, 23, 24]);
    assert.deepEqual(legalCells(S.board, 'B', 8), [0, 1, 2, 3, 4]);
  });

  test('a card must link back to the home row, not diagonally', () => {
    const S = board({});
    ok(S, 'h', { type: 'play', card: '8h', cell: 22 });
    S.turn = 'R';
    const cells = legalCells(S.board, 'R', 10);
    assert.ok(cells.includes(17), 'straight up from a linked card');
    assert.ok(!cells.includes(16) && !cells.includes(18), 'not diagonal');
    refused(S, 'h', { type: 'play', card: '14h', cell: 12 });
  });

  test('a card must be higher than the one it covers, either player’s', () => {
    const S = board({ R: ['2h', '8h', '14h'] });
    S.board[22] = { card: '9s', seat: 'B', depth: 1 };
    refused(S, 'h', { type: 'play', card: '8h', cell: 22 });
    S.board[22] = { card: '8s', seat: 'B', depth: 1 };
    refused(S, 'h', { type: 'play', card: '8h', cell: 22 }); // same rank
    ok(S, 'h', { type: 'play', card: '14h', cell: 22 });
    assert.equal(S.board[22].seat, 'R');
    assert.equal(S.board[22].depth, 2);
    assert.equal(S.last.took, '8s');
  });

  test('you can cover your own card with a higher one', () => {
    const S = board({});
    ok(S, 'h', { type: 'play', card: '2h', cell: 21 });
    S.turn = 'R';
    ok(S, 'h', { type: 'play', card: '8h', cell: 21 });
    assert.equal(S.board[21].card, '8h');
  });

  test('taking a space can cut the other player off from their home row', () => {
    const S = board({});
    // Black runs a line down the middle column; Red holds the space beside its end.
    S.board[2] = { card: '3s', seat: 'B', depth: 1 };
    S.board[7] = { card: '3c', seat: 'B', depth: 1 };
    S.board[12] = { card: '4s', seat: 'B', depth: 1 };
    S.board[22] = { card: '5h', seat: 'R', depth: 1 };
    S.board[17] = { card: '5d', seat: 'R', depth: 1 };
    assert.ok(linked(S.board, 'B').has(12));
    ok(S, 'h', { type: 'play', card: '8h', cell: 12 }); // 12 is next to Red's 17
    assert.ok(!linked(S.board, 'B').has(12));
    assert.equal(spaces(S.board).R, 3);
  });

  test('only on your turn, and only cards in your hand', () => {
    const S = board({});
    refused(S, 'b', { type: 'play', card: '3s', cell: 2 });
    refused(S, 'h', { type: 'play', card: '3s', cell: 22 });
    refused(S, 'w', { type: 'play', card: '2h', cell: 22 });
  });

  test('you can always discard instead, and turns alternate', () => {
    const S = board({});
    ok(S, 'h', { type: 'discard', card: '14h' });
    assert.equal(S.discards.R, 1);
    assert.equal(S.turn, 'B');
    assert.equal(S.hands.B.length, 3);
  });
});

describe('a whole game', () => {
  test('plays out to the end with every card accounted for', () => {
    for (let g = 0; g < 30; g++) {
      const S = lobby();
      ok(S, 'h', { type: 'start' });
      while (S.phase === 'opening') {
        for (const [id, seat] of [['h', 'R'], ['b', 'B']]) {
          if (S.phase === 'opening' && !S.opening.picks[seat]) {
            ok(S, id, { type: 'open', card: S.hands[seat][0], col: openingCols(S.board, seat, S.opening.round)[0] });
          }
        }
      }
      let moves = 0;
      while (S.phase === 'play') {
        autoMove(S);
        assert.equal(total(S), 52);
        assert.ok(++moves < 60);
      }
      assert.equal(S.phase, 'over');
      const n = spaces(S.board);
      assert.ok(n.R + n.B <= 25);
      // level on spaces: more spaces linked to home wins, then fewer discards
      const l = { R: linked(S.board, 'R').size, B: linked(S.board, 'B').size }, d = S.discards;
      const level = n.R === n.B ? (l.R !== l.B ? (l.R > l.B ? 'R' : 'B') : d.R !== d.B ? (d.R < d.B ? 'R' : 'B') : 'draw') : null;
      assert.equal(S.winner, level || (n.R > n.B ? 'R' : 'B'));
      assert.equal(S.stats.games, 1);
      assert.deepEqual([S.final.R, S.final.B], ['h', 'b']);
    }
  });

  test('the result screen remembers who played which color, even after seats change', () => {
    const S = opened();
    while (S.phase === 'play') autoMove(S);
    ok(S, 'h', { type: 'swap' });
    const v = viewFor(S, 'h');
    assert.equal(v.mySeat, 'B');
    assert.deepEqual([v.final.R, v.final.B, v.final.names.R], ['h', 'b', 'Host']);
    ok(S, 'h', { type: 'start' });
    assert.equal(viewFor(S, 'h').final, null);
  });

  test('the scoreboard counts each game once and survives a new game', () => {
    const S = opened();
    while (S.phase === 'play') autoMove(S);
    const winner = S.winner;
    ok(S, 'h', { type: 'reset' });
    assert.equal(S.stats.games, 1);
    if (winner !== 'draw') assert.equal(S.stats.players[idOf[winner]].won, 1);
    else assert.equal(S.stats.draws, 1);
    refused(S, 'b', { type: 'clearStats' });
    ok(S, 'h', { type: 'clearStats' });
    assert.equal(S.stats.games, 0);
  });

  test('an underdog finish: winning with a 2 or a 3 as the last card', () => {
    const S = opened();
    S.board = Array(SIZE * SIZE).fill(null);
    for (let i = 5; i < 25; i++) S.board[i] = { card: '14d', seat: 'R', depth: 1 };
    for (const s of ['R', 'B']) {
      S.decks[s] = [];
      S.hands[s] = [];
    }
    S.hands.R = ['2h'];
    S.turn = 'R';
    S.board[22] = null;
    ok(S, 'h', { type: 'play', card: '2h', cell: 22 });
    assert.equal(S.phase, 'over');
    assert.equal(S.winner, 'R');
    assert.equal(S.underdog, true);
  });

  test('the underdog finish counts the winner’s own last card, even if the other player moved last', () => {
    const S = opened();
    S.board = Array(SIZE * SIZE).fill(null);
    for (let i = 5; i < 25; i++) S.board[i] = { card: '14d', seat: 'R', depth: 1 };
    for (const s of ['R', 'B']) {
      S.decks[s] = [];
      S.hands[s] = [];
    }
    S.board[22] = null;
    S.hands.R = ['3h'];
    S.hands.B = ['5s'];
    S.turn = 'R';
    ok(S, 'h', { type: 'play', card: '3h', cell: 22 }); // Red's last card
    ok(S, 'b', { type: 'discard', card: '5s' }); // Black moves last
    assert.equal(S.phase, 'over');
    assert.equal(S.winner, 'R');
    assert.equal(S.underdog, true);
  });
});

describe('piles', () => {
  test('a covered card stays in the pile, and everyone can see it', () => {
    const S = opened();
    S.board = Array(SIZE * SIZE).fill(null);
    S.board[22] = { card: '4h', seat: 'R', depth: 1, under: [] };
    S.board[17] = { card: '3s', seat: 'B', depth: 1, under: [] };
    for (const c of [2, 7, 12]) S.board[c] = { card: '13c', seat: 'B', depth: 1, under: [] }; // Black's line home
    S.hands.R = ['5h', '9d', '2h'];
    S.hands.B = ['8s', '2s', '3c'];
    S.turn = 'R';
    ok(S, 'h', { type: 'play', card: '5h', cell: 17 }); // Red covers Black's 3
    ok(S, 'b', { type: 'play', card: '8s', cell: 17 }); // and Black covers that
    assert.equal(S.board[17].depth, 3);
    assert.deepEqual(S.board[17].under, [{ card: '5h', seat: 'R' }, { card: '3s', seat: 'B' }]);
    for (const id of ['h', 'b', 'w']) assert.deepEqual(viewFor(S, id).board[17].under, S.board[17].under);
  });

  test('older saved games without piles still load', () => {
    const S = opened();
    S.board[22] = { card: '4h', seat: 'R', depth: 2 }; // saved before piles were kept
    const T = normalizeState(JSON.parse(JSON.stringify(S)));
    assert.equal(T.board[22].card, '4h');
  });
});

describe('players and secrets', () => {
  test('a discard after your last play rules out an underdog finish', () => {
    const S = opened();
    S.board = Array(SIZE * SIZE).fill(null);
    for (let i = 5; i < 25; i++) S.board[i] = { card: '14d', seat: 'R', depth: 1 };
    for (const s of ['R', 'B']) {
      S.decks[s] = [];
      S.hands[s] = [];
    }
    S.board[22] = null;
    S.hands.R = ['3h', '9h'];
    S.hands.B = ['5s', '6s'];
    S.turn = 'R';
    ok(S, 'h', { type: 'play', card: '3h', cell: 22 });
    ok(S, 'b', { type: 'discard', card: '5s' });
    ok(S, 'h', { type: 'discard', card: '9h' }); // Red's very last move is a discard
    ok(S, 'b', { type: 'discard', card: '6s' });
    assert.equal(S.phase, 'over');
    assert.equal(S.winner, 'R');
    assert.equal(S.underdog, false);
  });

  test('the view says who left, and how long until a dropped player’s seat can be taken', () => {
    const S = opened();
    const t = 9_000_000;
    S.players.b.online = false;
    S.players.b.offlineAt = t - 10000;
    assert.equal(viewFor(S, 'w', t).players.b.wait, TAKEOVER_AFTER - 10000);
    assert.equal(viewFor(S, 'w', t).players.b.left, false);
    S.players.b.offlineAt = 0;
    assert.equal(viewFor(S, 'w', t).players.b.wait, 0);
    assert.equal(viewFor(S, 'w', t).players.b.left, true);
    assert.equal(viewFor(S, 'w', t).players.h.wait, null);
  });

  test('nobody sees the other hand, and watchers see no hand at all', () => {
    const S = opened();
    const red = viewFor(S, 'h'), black = viewFor(S, 'b'), watcher = viewFor(S, 'w');
    assert.deepEqual(red.hand, S.hands.R);
    assert.ok(!JSON.stringify(black).includes(JSON.stringify(S.hands.R)));
    assert.equal(watcher.hand, null);
    assert.equal(black.counts.R.held, S.hands.R.length);
    assert.ok(!('decks' in black), 'deck order never leaves the host');
  });

  test('a discarded card stays secret from the other player', () => {
    const S = opened();
    const card = S.hands.R[0];
    ok(S, 'h', { type: 'discard', card });
    assert.equal(viewFor(S, 'h').last.card, card);
    assert.equal(viewFor(S, 'b').last.card, null);
    assert.equal(viewFor(S, 'w').last.card, null);
  });

  test('a watcher can take over a seat whose player has been offline a little while', () => {
    const S = opened();
    refused(S, 'w', { type: 'seat', seat: 'B' });
    S.players.b.online = false;
    S.players.b.offlineAt = Date.now() - 1000; // a dropped connection that may come right back
    assert.match(act(S, 'w', { type: 'seat', seat: 'B' }), /seconds/);
    S.players.b.offlineAt = Date.now() - TAKEOVER_AFTER;
    ok(S, 'w', { type: 'seat', seat: 'B' });
    assert.equal(seated(S, 'B'), 'w');
    assert.equal(S.players.b.seat, null);
    assert.deepEqual(viewFor(S, 'w').hand, S.hands.B);
    refused(S, 'h', { type: 'seat', seat: null }); // players can’t walk away mid-game
  });

  test('the host can hand the game to an online player', () => {
    const S = opened();
    refused(S, 'b', { type: 'handoff', id: 'w' });
    ok(S, 'h', { type: 'handoff', id: 'b' });
    assert.equal(S.host, 'b');
  });

  test('older saved games load', () => {
    const S = lobby();
    delete S.stats;
    delete S.lastPlayed;
    delete S.final;
    normalizeState(S);
    assert.equal(S.stats.games, 0);
    assert.deepEqual(S.lastPlayed, { R: null, B: null });
  });

  test('mid-game, the host can remove a player only once they’re offline, and someone watching at any time', () => {
    const S = opened();
    refused(S, 'h', { type: 'kick', id: 'b' });
    ok(S, 'h', { type: 'kick', id: 'w' });
    S.players.b.online = false;
    S.players.b.offlineAt = Date.now();
    ok(S, 'h', { type: 'kick', id: 'b' });
    assert.ok(!seated(S, 'B'));
  });

  test('odd actions are refused without breaking anything', () => {
    const S = opened();
    assert.doesNotThrow(() => act(S, 'h', { type: 'chat', text: { toString: 1 } }));
    assert.equal(S.chat.length, 0);
    refused(S, 'h', { type: 'kick', id: '__proto__' });
    refused(S, 'h', { type: 'handoff', id: 'constructor' });
    assert.equal(act(S, '__proto__', { type: 'seat', seat: 'R' }), 'You’re not in this room.');
    assert.equal({}.seat, undefined);
  });

  test('offline watchers, and anyone between games, can make room', () => {
    const S = opened();
    assert.ok(removable(S, 'w'));
    assert.ok(!removable(S, 'b'));
    ok(S, 'h', { type: 'reset' });
    assert.ok(removable(S, 'b'));
  });

  test('a hand-off moves chat times onto the new host’s clock', () => {
    const S = lobby();
    ok(S, 'h', { type: 'chat', text: 'hi' });
    const ts = S.chat[0].ts;
    shiftClock(S, -200);
    assert.equal(S.chat[0].ts, ts - 200);
  });

  test('chat messages are numbered, and so are ones in games saved before they were', () => {
    const S = lobby();
    ok(S, 'h', { type: 'chat', text: 'hi' });
    ok(S, 'h', { type: 'chat', text: 'hi' });
    const [a, b] = S.chat;
    assert.ok(a.n > 0 && b.n > a.n);
    S.chat.push({ from: 'h', text: 'old', ts: 1 });
    normalizeState(S);
    assert.ok(S.chat[2].n > b.n);
    assert.equal(viewFor(S, 'h').chat[1].n, b.n, 'players see the numbers');
  });

  test('OTHER pairs the seats', () => {
    assert.deepEqual(OTHER, { R: 'B', B: 'R' });
  });
});

/**
 * A game that ends on the next two moves: both players discard their last
 * card. `cells` are [seat, row, col] spaces held at the end; `discards` are
 * each player's discards before those two.
 */
function ending(cells, { discards = { R: 0, B: 0 }, tiebreak = true } = {}) {
  const S = lobby();
  ok(S, 'h', { type: 'settings', tiebreak });
  ok(S, 'h', { type: 'start' });
  Object.assign(S, { phase: 'play', opening: null, turn: 'R', board: Array(SIZE * SIZE).fill(null), hands: { R: ['2h'], B: ['2s'] }, decks: { R: [], B: [] }, discards: { ...discards } });
  for (const [seat, row, col] of cells) S.board[cellAt(row, col)] = { card: seat === 'R' ? '9h' : '9s', seat, depth: 1, under: [] };
  ok(S, 'h', { type: 'discard', card: '2h' });
  ok(S, 'b', { type: 'discard', card: '2s' });
  assert.equal(S.phase, 'over');
  return S;
}

describe('a tie on spaces', () => {
  // Red holds 3 spaces, one cut off from home; Black holds 3, all linked.
  const cutOff = [['R', 4, 0], ['R', 4, 1], ['R', 2, 2], ['B', 0, 0], ['B', 0, 1], ['B', 0, 2]];
  const linkedPairs = [['R', 4, 0], ['R', 4, 1], ['B', 0, 0], ['B', 0, 1]];

  test('goes to whoever has more spaces still linked to home', () => {
    const S = ending(cutOff);
    assert.equal(S.winner, 'B');
    assert.match(S.reason, /Both players hold 3 spaces\. Tiebreak: Black has 3 still linked to home, Red 2\./);
    assert.equal(S.stats.draws, 0);
    assert.equal(S.stats.players.b.won, 1);
  });

  test('then to whoever discarded fewer cards', () => {
    const S = ending(linkedPairs, { discards: { R: 2, B: 0 } });
    assert.equal(S.winner, 'B');
    assert.match(S.reason, /2 of them linked to home\. Tiebreak: Black discarded 1 card, Red 3 cards\./);
  });

  test('and is a draw when those are level too', () => {
    const S = ending(linkedPairs);
    assert.equal(S.winner, 'draw');
    assert.match(S.reason, /each discarded 1 card\./);
    assert.equal(S.stats.draws, 1);
  });

  test('the host can turn the tiebreak off between games, leaving a draw', () => {
    const S = ending(cutOff, { tiebreak: false });
    assert.equal(S.winner, 'draw');
    assert.equal(S.reason, 'Both players hold 3 spaces.');
    refused(S, 'b', { type: 'settings', tiebreak: true });
    refused(S, 'h', { type: 'settings', tiebreak: 'yes' });
    ok(S, 'h', { type: 'settings', tiebreak: true });
    ok(S, 'h', { type: 'start' });
    refused(S, 'h', { type: 'settings', tiebreak: false });
    assert.equal(viewFor(S, 'b').settings.tiebreak, true);
  });

  test('a clear win on spaces is unchanged', () => {
    const S = ending([['R', 4, 0], ['R', 4, 1], ['B', 0, 0]]);
    assert.equal(S.winner, 'R');
    assert.equal(S.reason, 'Red holds 2 spaces to Black’s 1.');
  });
});

describe('the move log', () => {
  test('numbers each move, keeps the latest few, and starts over each game', () => {
    const S = opened('5h', '9s');
    assert.deepEqual(S.log.map((m) => [m.n, m.kind]), [[1, 'open']]);
    for (let i = 0; i < LOG_MAX + 3 && S.phase === 'play'; i++) autoMove(S);
    assert.equal(S.log.length, LOG_MAX);
    assert.equal(S.log[S.log.length - 1].n, LOG_MAX + 4);
    assert.deepEqual(viewFor(S, 'w').log.map((m) => m.n), S.log.map((m) => m.n), 'watchers see it too');
    ok(S, 'h', { type: 'reset' });
    assert.deepEqual(S.log, []);
    ok(S, 'h', { type: 'start' });
    assert.deepEqual(S.log, []);
  });

  test('a discard in the log stays face down to everyone but the player who made it', () => {
    const S = opened('5h', '9s');
    const card = S.hands[S.turn][0], seat = S.turn;
    ok(S, idOf[seat], { type: 'discard', card });
    const entry = (id) => viewFor(S, id).log.find((m) => m.kind === 'discard');
    assert.equal(entry(idOf[seat]).card, card);
    assert.equal(entry(idOf[OTHER[seat]]).card, null);
    assert.equal(entry('w').card, null);
  });
});

describe('rematches', () => {
  test('either player can ask to play again, and the next game starts once both have', () => {
    const S = ending([['R', 4, 0], ['B', 0, 0], ['B', 0, 1]]);
    refused(S, 'w', { type: 'rematch' });
    ok(S, 'b', { type: 'rematch' });
    assert.equal(S.phase, 'over');
    assert.deepEqual(viewFor(S, 'h').rematch, { R: false, B: true });
    ok(S, 'b', { type: 'rematch', want: false });
    assert.deepEqual(viewFor(S, 'h').rematch, { R: false, B: false });
    ok(S, 'b', { type: 'rematch' });
    ok(S, 'h', { type: 'rematch' });
    assert.equal(S.phase, 'opening');
    assert.equal(viewFor(S, 'h').rematch, null);
    refused(S, 'h', { type: 'rematch' });
  });

  test('the second yes waits until both players are online, so nobody is left waiting on a yes already given', () => {
    const S = ending([['R', 4, 0], ['B', 0, 0], ['B', 0, 1]]);
    ok(S, 'b', { type: 'rematch' });
    S.players.b.online = false;
    assert.match(act(S, 'h', { type: 'rematch' }), /Black needs a player online/);
    assert.deepEqual(S.rematch, { R: false, B: true });
    S.players.b.online = true;
    ok(S, 'h', { type: 'rematch' });
    assert.equal(S.phase, 'opening');
  });

  test('a change of players at the table starts the asking over', () => {
    const S = ending([['R', 4, 0], ['B', 0, 0], ['B', 0, 1]]);
    ok(S, 'b', { type: 'rematch' });
    S.players.h.online = false;
    ok(S, 'w', { type: 'seat', seat: 'R' });
    assert.deepEqual(S.rematch, { R: false, B: false });
    ok(S, 'w', { type: 'rematch' });
    ok(S, 'b', { type: 'rematch' });
    assert.equal(S.phase, 'opening', 'Cy plays Bo');
  });

  test('games saved before these load with the tiebreak on and an empty log', () => {
    const S = opened();
    delete S.settings;
    delete S.rematch;
    delete S.log;
    delete S.moves;
    normalizeState(S);
    assert.equal(S.settings.tiebreak, true);
    assert.deepEqual(S.rematch, { R: false, B: false });
    assert.deepEqual(S.log, []);
    autoMove(S);
    assert.equal(S.log[0].n, 1);
  });
});

