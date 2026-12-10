// Tests for Outrank's rules. Run from the repository root with: node --test
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  act, viewFor, newGame, addPlayer, normalizeState, deckFor, legalCells, linked, spaces, cellAt, rankOf, seated, openingCols,
  shiftClock, removable, expire, botChoice, score, boardAfterMoves, gradeOf, accuracyOf, moveOptions, OTHER, HOME, SIZE, TAKEOVER_AFTER, LOG_MAX, BOT_ID, BOT2_ID, BOT_DELAY, SEATS,
  GRADES, NUDGE_AFTER, NUDGE_EVERY, whyMove, dayKey, seededRandom, BANK_GRACE, SPOTS, colorOf,
} from '../js/rules.js';
import { seeded } from '../../common/testing/random.js';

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
      ok(S, 'h', { type: 'settings', tiebreak: true });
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
function ending(cells, { discards = { R: 0, B: 0 }, tiebreak = true, rules = 'standard' } = {}) {
  const S = lobby();
  ok(S, 'h', { type: 'settings', tiebreak, rules });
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
    assert.equal(ending([['R', 4, 0]]).reason, 'Red holds 1 space to Black’s 0.');
    assert.equal(ending([['R', 4, 0], ['B', 0, 0]], { tiebreak: false }).reason, 'Both players hold 1 space.');
  });

  test('under “cut-off spaces don’t score”, a level game says the spaces linked to home are level, and goes to the discards', () => {
    const cutEnding = (cells, opts) => ending(cells, { ...opts, rules: 'cutoff' });
    // Red holds 3 spaces, one of them cut off; Black 2: level on the 2 each has linked to home
    const level = [['R', 4, 0], ['R', 4, 1], ['R', 2, 2], ['B', 0, 0], ['B', 0, 1]];
    assert.equal(cutEnding(level, { tiebreak: false }).reason, 'Both players have 2 spaces linked to home.');
    assert.equal(cutEnding(level, { tiebreak: true, discards: { R: 2, B: 0 } }).reason,
      'Both players have 2 spaces linked to home. Tiebreak: Black discarded 1 card, Red 3 cards.');
    assert.equal(cutEnding([['R', 4, 0], ['R', 2, 2], ['B', 0, 0]], { tiebreak: true }).reason,
      'Both players have 1 space linked to home, and each discarded 1 card.');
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

  test('the latest move carries its number, so two face-down discards in a row are told apart', () => {
    const S = opened('5h', '9s');
    // Black is out of cards: Red moves twice running
    Object.assign(S, { turn: 'R', hands: { R: S.hands.R, B: [] }, decks: { R: S.decks.R, B: [] } });
    ok(S, 'h', { type: 'discard', card: S.hands.R[0] });
    const first = viewFor(S, 'w').last;
    assert.equal(S.turn, 'R');
    ok(S, 'h', { type: 'discard', card: S.hands.R[0] });
    const second = viewFor(S, 'w').last;
    assert.equal(second.card, null, 'still face down');
    assert.notDeepEqual(second, first);
    assert.equal(second.n, first.n + 1);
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

  test('games saved before practice games were marked load as ones that count', () => {
    const S = opened();
    delete S.practice;
    assert.equal(normalizeState(S).practice, false);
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

describe('rule variants', () => {
  /** A board with one card: `top` at row 2, column 2, Red linking to it from home. */
  function boardWith(top) {
    const b = Array(SIZE * SIZE).fill(null);
    for (const row of [4, 3]) b[cellAt(row, 2)] = { card: '9h', seat: 'R', depth: 1, under: [] };
    b[cellAt(2, 2)] = { card: top, seat: 'B', depth: 1, under: [] };
    return b;
  }

  test('“A 2 beats an ace” lets a 2 go on an ace, and an ace still beats a 2', () => {
    const cell = cellAt(2, 2);
    assert.ok(!legalCells(boardWith('14s'), 'R', 2).includes(cell));
    assert.ok(legalCells(boardWith('14s'), 'R', 2, 'twoace').includes(cell));
    assert.ok(legalCells(boardWith('2s'), 'R', 14, 'twoace').includes(cell));
    assert.ok(!legalCells(boardWith('13s'), 'R', 2, 'twoace').includes(cell));
    const S = opened('5h', '9s');
    refused(S, 'h', { type: 'settings', rules: 'twoace' }); // not mid-game
  });

  test('“Cut-off spaces don’t score” counts only spaces linked to home', () => {
    const b = boardWith('14s');
    b[cellAt(2, 4)] = { card: '3h', seat: 'R', depth: 1, under: [] }; // not linked
    assert.deepEqual(score(b), { R: 3, B: 1 });
    assert.deepEqual(score(b, 'cutoff'), { R: 2, B: 0 });
    const S = ending([['R', 4, 0], ['R', 2, 2], ['R', 2, 3], ['B', 0, 0], ['B', 0, 1]]);
    assert.equal(S.winner, 'R', 'standard: 3 spaces to 2');
    const T = lobby();
    ok(T, 'h', { type: 'settings', rules: 'cutoff' });
    refused(T, 'h', { type: 'settings', rules: 'chess' });
    refused(T, 'b', { type: 'settings', rules: 'standard' });
    assert.equal(viewFor(T, 'w').settings.rules, 'cutoff');
  });

  test('under “cut-off spaces don’t score”, the result counts linked spaces only', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', rules: 'cutoff' });
    ok(S, 'h', { type: 'start' });
    Object.assign(S, { phase: 'play', opening: null, turn: 'R', board: Array(SIZE * SIZE).fill(null), hands: { R: ['2h'], B: ['2s'] }, decks: { R: [], B: [] } });
    for (const [seat, row, col] of [['R', 4, 0], ['R', 2, 2], ['R', 2, 3], ['B', 0, 0], ['B', 0, 1]]) {
      S.board[cellAt(row, col)] = { card: seat === 'R' ? '9h' : '9s', seat, depth: 1, under: [] };
    }
    ok(S, 'h', { type: 'discard', card: '2h' });
    ok(S, 'b', { type: 'discard', card: '2s' });
    assert.equal(S.winner, 'B');
    assert.equal(S.reason, 'Black holds 2 spaces linked to home to Red’s 1.');
    assert.deepEqual(viewFor(S, 'w').spaces, { R: 1, B: 2 });
  });
});

describe('the turn timer', () => {
  test('a player who runs out of time discards their lowest card, and the next turn gets the full time', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', timer: 30 });
    refused(S, 'h', { type: 'settings', timer: 45 });
    const t0 = 1_000_000;
    act(S, 'h', { type: 'start' }, { now: t0 });
    assert.equal(S.deadline, t0 + 30000, 'the opening cards are on the clock too');
    for (const [id, seat] of [['h', 'R'], ['b', 'B']]) act(S, id, { type: 'open', card: S.hands[seat][0] }, { now: t0 });
    while (S.phase === 'opening') for (const [id, seat] of [['h', 'R'], ['b', 'B']]) if (S.phase === 'opening' && !S.opening.picks[seat]) act(S, id, { type: 'open', card: S.hands[seat][0], col: openingCols(S.board, seat, S.opening.round)[0] }, { now: t0 });
    assert.equal(S.phase, 'play');
    assert.equal(S.turnEnds, t0 + 30000);
    assert.equal(viewFor(S, 'w', t0 + 10000).turnIn, 20000);
    const seat = S.turn, low = S.hands[seat].slice().sort((a, b) => rankOf(a) - rankOf(b))[0];
    assert.equal(expire(S, t0 + 29000), false);
    assert.equal(expire(S, t0 + 30000), true);
    assert.equal(S.turn, OTHER[seat]);
    assert.equal(S.discards[seat], 1);
    assert.deepEqual(S.last, { n: S.moves, seat, kind: 'discard', card: low, late: true });
    assert.equal(viewFor(S, idOf[OTHER[seat]]).last.card, null, 'still face down to the other player');
    assert.equal(S.turnEnds, t0 + 60000, 'the next turn gets the full time');
    shiftClock(S, 5000);
    assert.equal(S.turnEnds, t0 + 65000);
    assert.equal(S.deadline, t0 + 65000);
  });

  test('opening cards are on the clock: whoever hasn’t chosen in time has their middle card placed', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', timer: 30 });
    const t0 = 1_000_000;
    act(S, 'h', { type: 'start' }, { now: t0 });
    S.hands.R = ['9h', '3h', '12d'];
    S.hands.B = ['6s', '13c', '8c'];
    assert.equal(viewFor(S, 'b', t0 + 5000).turnIn, 25000, 'both players see the clock');
    assert.equal(act(S, 'h', { type: 'open', card: '12d' }, { now: t0 + 10000 }), null);
    assert.equal(S.turnEnds, t0 + 30000, 'one player choosing doesn’t restart it');
    assert.equal(expire(S, t0 + 29000), false);
    assert.equal(expire(S, t0 + 30000), true);
    assert.equal(S.phase, 'play');
    assert.equal(S.board[cellAt(HOME.B, 2)].card, '8c', 'Black’s middle card, by rank');
    assert.equal(S.board[cellAt(HOME.R, 2)].card, '12d', 'Red’s own choice stands');
    assert.equal(S.turn, 'B');
    assert.equal(S.turnEnds, t0 + 60000, 'the first turn gets the full time');
  });

  test('the clock places both cards when neither player chose, and each round of a tie gets the full time', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', timer: 30 });
    const t0 = 1_000_000;
    act(S, 'h', { type: 'start' }, { now: t0 });
    // middle cards are both 7s: a tie, so another round, with the full time again
    S.hands.R = ['7h', '2h', '11h'];
    S.hands.B = ['13s', '7s', '3c'];
    S.decks.R = S.decks.R.filter((c) => !S.hands.R.includes(c));
    S.decks.B = S.decks.B.filter((c) => !S.hands.B.includes(c));
    assert.equal(expire(S, t0 + 30000), true);
    assert.equal(S.phase, 'opening');
    assert.equal(S.opening.round, 1);
    assert.equal(S.board[cellAt(HOME.R, 2)].card, '7h');
    assert.equal(S.board[cellAt(HOME.B, 2)].card, '7s');
    assert.equal(S.turnEnds, t0 + 60000);
    assert.deepEqual([S.hands.R.length, S.hands.B.length], [3, 3]);
    assert.equal(expire(S, t0 + 60000), true, 'nobody chose again: the clock places both on the first open side');
    assert.ok(!S.opening || S.opening.round === 2, 'on to play, or to a third round on another tie');
    assert.ok(S.board[cellAt(HOME.R, 1)], 'Red’s second card went on the first open side');
  });

  test('with no timer there is no clock', () => {
    const S = opened();
    assert.equal(S.turnEnds, null);
    assert.equal(S.deadline, null);
    assert.equal(viewFor(S, 'h').turnIn, null);
  });
});

describe('your hand', () => {
  test('the card you draw takes the place of the one you played or discarded, so the others stay put', () => {
    const S = opened('5h', '9s');
    const [a, b, c] = S.hands.R;
    const next = S.decks.R[S.decks.R.length - 1];
    ok(S, 'h', { type: 'discard', card: b });
    assert.deepEqual(S.hands.R, [a, next, c]);
    const T = opened('5h', '9s');
    const first = T.hands.R[0];
    const cell = legalCells(T.board, 'R', rankOf(first))[0];
    if (cell != null) {
      const rest = T.hands.R.slice(1);
      const drawn = T.decks.R[T.decks.R.length - 1];
      ok(T, 'h', { type: 'play', card: first, cell });
      assert.deepEqual(T.hands.R, [drawn, ...rest]);
    }
  });

  test('after the opening, the card drawn goes where your opening card was', () => {
    const S = lobby();
    ok(S, 'h', { type: 'start' });
    S.hands.R = ['4h', '10h', '8d'];
    S.hands.B = ['3s', '9c', '6s'];
    S.decks.R = S.decks.R.filter((c) => !S.hands.R.includes(c));
    S.decks.B = S.decks.B.filter((c) => !S.hands.B.includes(c));
    const nextR = S.decks.R[S.decks.R.length - 1];
    ok(S, 'h', { type: 'open', card: '10h' });
    ok(S, 'b', { type: 'open', card: '3s' });
    assert.equal(S.phase, 'play');
    assert.deepEqual(S.hands.R, ['4h', nextR, '8d']);
  });
});

describe('the practice bot', () => {
  /** Ana hosting on Red, the bot on Black. */
  function withBot(level) {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Ana');
    ok(S, 'h', { type: 'bot', seat: 'B', ...(level ? { level } : {}) });
    return S;
  }

  /** Lets the bot move whenever it's due, and Ana play her first legal move, until the game ends. */
  function playOut(S, now = 1_000_000) {
    for (let step = 0; step < 300 && S.phase !== 'over'; step++) {
      now += BOT_DELAY;
      if (S.deadline && now >= S.deadline) expire(S, now);
      else if (S.phase === 'opening' && !S.opening.picks.R) act(S, 'h', { type: 'open', card: S.hands.R[0], col: openingCols(S.board, 'R', S.opening.round)[0] }, { now });
      else if (S.phase === 'play' && S.turn === 'R') {
        const card = S.hands.R.find((c) => legalCells(S.board, 'R', rankOf(c)).length);
        act(S, 'h', card ? { type: 'play', card, cell: legalCells(S.board, 'R', rankOf(card))[0] } : { type: 'discard', card: S.hands.R[0] }, { now });
      }
    }
    return now;
  }

  test('the host adds it to an empty seat between games, and picks how well it plays', () => {
    const S = lobby();
    refused(S, 'h', { type: 'bot', seat: 'B' }); // Bo is there, online
    S.players.b.online = false;
    refused(S, 'b', { type: 'bot', seat: 'B' });
    refused(S, 'h', { type: 'bot', seat: 'B', level: 'genius' });
    ok(S, 'h', { type: 'bot', seat: 'B', level: 'hard' });
    assert.equal(S.players.b.seat, null);
    assert.equal(viewFor(S, 'w').players[BOT_ID].level, 'hard');
    assert.equal(viewFor(S, 'w').players[BOT_ID].bot, true);
    refused(S, 'h', { type: 'bot', seat: 'R' }); // only one
    ok(S, 'h', { type: 'bot', level: 'easy' });
    assert.equal(S.players[BOT_ID].level, 'easy');
    refused(S, 'h', { type: 'handoff', id: BOT_ID });
    ok(S, 'h', { type: 'start' });
    refused(S, 'h', { type: 'bot', level: 'hard' }); // not mid-game
    refused(S, 'h', { type: 'kick', id: BOT_ID }); // nor removed mid-game
  });

  test('it plays a whole game by itself, on time, and the game doesn’t count on the scoreboard', () => {
    for (const level of ['easy', 'medium', 'hard']) {
      const S = withBot(level);
      const t0 = 1_000_000;
      act(S, 'h', { type: 'start' }, { now: t0 });
      assert.equal(S.botAt, t0 + BOT_DELAY, 'it places its opening card after a moment');
      playOut(S, t0);
      assert.equal(S.phase, 'over', level);
      assert.ok(S.log.some((m) => m.seat === 'B' && m.kind === 'play'), `${level}: the bot played cards`);
      assert.equal(S.stats.games, 0);
      assert.deepEqual(S.stats.players, {});
      ok(S, 'h', { type: 'rematch' }); // it's always up for another game
      assert.equal(S.phase, 'opening');
    }
  });

  test('it never cheats: what it can’t see doesn’t change its move', () => {
    const S = withBot();
    let now = 1_000_000;
    assert.equal(act(S, 'h', { type: 'start' }, { now }), null);
    // play a few turns, so there's a board and a discard to think about
    for (let i = 0; i < 12 && S.phase !== 'over'; i++) {
      now += BOT_DELAY;
      if (S.deadline && now >= S.deadline) expire(S, now);
      else if (S.phase === 'opening' && !S.opening.picks.R) act(S, 'h', { type: 'open', card: S.hands.R[0], col: openingCols(S.board, 'R', S.opening.round)[0] }, { now });
      else if (S.phase === 'play' && S.turn === 'R') act(S, 'h', { type: 'discard', card: S.hands.R[0] }, { now });
    }
    while (S.phase === 'play' && S.turn === 'R') act(S, 'h', { type: 'discard', card: S.hands.R[0] }, { now });
    assert.equal(S.phase, 'play');
    const v = viewFor(S, BOT_ID);
    assert.deepEqual(v.hand, S.hands.B, 'its own hand');
    assert.ok(v.log.filter((m) => m.seat === 'R' && m.kind === 'discard').every((m) => m.card === null), 'Red’s discards stay face down to it');
    // the same game, except Red holds and will draw different cards: every level makes the same move
    const T = JSON.parse(JSON.stringify(S));
    const hidden = T.hands.R.concat(T.decks.R).reverse();
    T.hands.R = hidden.slice(0, T.hands.R.length);
    T.decks.R = hidden.slice(T.hands.R.length);
    assert.notDeepEqual(T.hands.R, S.hands.R);
    for (const level of ['easy', 'medium', 'hard']) {
      const pick = (G) => botChoice(viewFor(G, BOT_ID), seeded(5), level);
      assert.deepEqual(pick(T), pick(S), level);
    }
    assert.equal(botChoice(viewFor(S, 'w'), () => 0.5), null, 'nothing to do for someone watching');
  });

  test('a game that started against it stays a practice game, even once someone takes its seat', () => {
    const S = withBot();
    addPlayer(S, 'w', 'Cy');
    ok(S, 'h', { type: 'start' });
    assert.equal(S.practice, true);
    ok(S, 'w', { type: 'seat', seat: 'B' });
    // a short game: a few cards each, enough for opening ties to use up a hand and still go on
    S.decks.R = S.decks.R.slice(-3);
    S.decks.B = S.decks.B.slice(-3);
    while (S.phase !== 'over') {
      if (S.phase === 'opening') {
        for (const [id, seat] of [['h', 'R'], ['w', 'B']]) {
          if (S.phase === 'opening' && !S.opening.picks[seat] && S.hands[seat].length) act(S, id, { type: 'open', card: S.hands[seat][0], col: openingCols(S.board, seat, S.opening.round)[0] });
        }
      } else ok(S, S.turn === 'R' ? 'h' : 'w', { type: 'discard', card: S.hands[S.turn][0] });
    }
    assert.equal(S.stats.games, 0);
    assert.deepEqual(S.stats.players, {});
    ok(S, 'h', { type: 'start' });
    assert.equal(S.practice, false, 'the next game, between two people, counts');
  });

  test('anyone can take its seat: at once between games, and mid-game with its hand', () => {
    const S = withBot();
    addPlayer(S, 'w', 'Cy');
    ok(S, 'w', { type: 'seat', seat: 'B' });
    assert.ok(!S.players[BOT_ID], 'the bot gives way');
    assert.equal(S.players.w.seat, 'B');
    const T = withBot();
    ok(T, 'h', { type: 'start' });
    addPlayer(T, 'w', 'Cy');
    const hand = T.hands.B.slice();
    ok(T, 'w', { type: 'seat', seat: 'B' });
    assert.equal(T.players.w.seat, 'B');
    assert.deepEqual(viewFor(T, 'w').hand, hand);
    assert.equal(T.botAt, null, 'and stops moving');
  });

  test('the harder levels win more often', () => {
    const random = Math.random;
    const wins = { hard: 0, easy: 0 };
    try {
      const rng = seeded(3);
      Math.random = rng;
      for (let g = 0; g < 30; g++) {
        const levels = g % 2 ? { R: 'hard', B: 'easy' } : { R: 'easy', B: 'hard' };
        const S = lobby();
        ok(S, 'h', { type: 'start' });
        for (let step = 0; step < 200 && S.phase !== 'over'; step++) {
          for (const seat of SEATS) {
            const a = botChoice(viewFor(S, idOf[seat]), rng, levels[seat]);
            if (a) ok(S, idOf[seat], a);
          }
        }
        if (S.winner !== 'draw') wins[levels[S.winner]]++;
      }
    } finally {
      Math.random = random;
    }
    assert.ok(wins.hard > wins.easy * 2, `hard ${wins.hard}, easy ${wins.easy}`);
  });
});

describe('the scoreboard', () => {
  test('a player who leaves and comes back as someone new keeps their wins', () => {
    const S = lobby();
    S.stats.players.b = { name: 'Bo', played: 2, won: 2, spaces: 30 };
    S.stats.games = 2;
    delete S.players.b; // Bo left the room
    addPlayer(S, 'b2', 'Bo');
    assert.equal(viewFor(S, 'b2').stats.players.b2.won, 2);
    assert.ok(!viewFor(S, 'b2').stats.players.b);
  });
});

/**
 * Plays the game out: `winner` (a player id) plays their first legal move each turn and the other
 * player only discards, so `winner` wins. With no winner both only discard, which is a draw.
 * Bots move when they're due, on the host's clock.
 */
function finishGame(S, winner = null, now = 1_000_000) {
  for (let step = 0; step < 400 && S.phase !== 'over'; step++) {
    now += BOT_DELAY;
    if (S.deadline && now >= S.deadline && S.botAt) {
      expire(S, now);
      continue;
    }
    if (S.phase === 'opening') {
      for (const seat of SEATS) {
        const id = seated(S, seat);
        if (S.phase === 'opening' && !S.opening.picks[seat] && S.hands[seat].length && !S.players[id].bot) {
          assert.equal(act(S, id, { type: 'open', card: S.hands[seat][0], col: openingCols(S.board, seat, S.opening.round)[0] }, { now }), null);
        }
      }
    } else if (S.phase === 'play') {
      const seat = S.turn, id = seated(S, seat);
      if (S.players[id].bot) continue;
      const card = id === winner && S.hands[seat].find((c) => legalCells(S.board, seat, rankOf(c), S.settings.rules).length);
      act(S, id, card ? { type: 'play', card, cell: legalCells(S.board, seat, rankOf(card), S.settings.rules)[0] } : { type: 'discard', card: S.hands[seat][0] }, { now });
    }
  }
  assert.equal(S.phase, 'over');
  return now;
}

const seatsOf = (S) => ({ R: seated(S, 'R'), B: seated(S, 'B') });

describe('a match', () => {
  test('only the host picks single games, best of 3 or best of 5, between games', () => {
    const S = lobby();
    refused(S, 'b', { type: 'settings', bestOf: 3 });
    refused(S, 'h', { type: 'settings', bestOf: 2 });
    refused(S, 'h', { type: 'settings', bestOf: '3' });
    ok(S, 'h', { type: 'settings', bestOf: 5 });
    assert.equal(viewFor(S, 'w').settings.bestOf, 5);
    ok(S, 'h', { type: 'start' });
    refused(S, 'h', { type: 'settings', bestOf: 3 });
    refused(S, 'h', { type: 'endMatch' });
  });

  test('colors swap each game, a draw doesn’t count, and the first to 2 wins takes a best of 3', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', bestOf: 3 });
    ok(S, 'h', { type: 'start' });
    assert.deepEqual(S.match.ids, ['h', 'b']);
    finishGame(S); // both only discard: a draw
    assert.equal(S.winner, 'draw');
    let m = viewFor(S, 'w').match;
    assert.deepEqual([m.of, m.need, m.games, m.draws, m.champ], [3, 2, 1, 1, null]);
    assert.deepEqual(m.who.map((w) => [w.id, w.won]), [['h', 0], ['b', 0]]);
    ok(S, 'h', { type: 'start' });
    assert.deepEqual(seatsOf(S), { R: 'b', B: 'h' }, 'the colors swap by themselves');
    finishGame(S, 'h');
    assert.equal(S.final.B, 'h');
    assert.equal(S.match.wins.h, 1);
    ok(S, 'h', { type: 'start', swap: true }); // swapping as well changes nothing: a match decides the colors
    assert.deepEqual(seatsOf(S), { R: 'h', B: 'b' });
    finishGame(S, 'h');
    m = viewFor(S, 'b').match;
    assert.equal(m.champ, 'h');
    assert.deepEqual(m.who.map((w) => w.won), [2, 0]);
    assert.equal(S.stats.games, 3, 'each game still counts on the scoreboard');
    ok(S, 'h', { type: 'start' });
    assert.deepEqual([S.match.champ, S.match.games, S.match.wins.h], [null, 0, 0], 'the next game starts a new match');
    assert.deepEqual(seatsOf(S), { R: 'b', B: 'h' }, 'with the colors still swapping');
  });

  test('a new match carries the color swap on from a won one, from the waiting room too', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', bestOf: 3 });
    ok(S, 'h', { type: 'start' });
    finishGame(S, 'h');
    ok(S, 'h', { type: 'start' });
    finishGame(S, 'h');
    assert.equal(S.match.champ, 'h');
    assert.deepEqual(S.final, { R: 'b', B: 'h', names: { R: 'Bo', B: 'Host' } });
    ok(S, 'h', { type: 'reset' });
    assert.deepEqual(seatsOf(S), { R: 'h', B: 'b' }, 'the waiting room shows the colors the next game will use');
    ok(S, 'h', { type: 'swap' }); // between matches, the host may still swap them
    ok(S, 'h', { type: 'start' });
    assert.deepEqual(seatsOf(S), { R: 'b', B: 'h' }, 'as the host left them');
    assert.equal(S.match.games, 0);
  });

  test('works with a rematch, against the practice bot, and never counts on the scoreboard', () => {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Ana');
    ok(S, 'h', { type: 'bot', seat: 'B', level: 'easy' });
    ok(S, 'h', { type: 'settings', bestOf: 3 });
    let now = 1_000_000;
    act(S, 'h', { type: 'start' }, { now });
    for (let game = 1; game <= 12 && !S.match.champ; game++) {
      const colors = seatsOf(S);
      now = finishGame(S, 'h', now);
      assert.equal(S.match.games, game);
      assert.equal(S.match.wins.h + S.match.wins[BOT_ID] + S.match.draws, game);
      if (S.match.champ) break;
      assert.equal(act(S, 'h', { type: 'rematch' }, { now }), null); // the bot is always up for another game
      assert.deepEqual(seatsOf(S), { R: colors.B, B: colors.R }, 'colors swap each game');
    }
    assert.ok(S.match.champ, 'someone won it');
    assert.equal(S.match.wins[S.match.champ], 2);
    assert.equal(S.stats.games, 0);
  });

  test('back in the waiting room, its players sit in the colors its next game gives them', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', bestOf: 3 });
    ok(S, 'h', { type: 'start' });
    finishGame(S, 'b'); // the host played Red
    ok(S, 'h', { type: 'reset' });
    assert.deepEqual(seatsOf(S), { R: 'b', B: 'h' }, 'not last game’s colors');
    ok(S, 'h', { type: 'start' });
    assert.deepEqual(seatsOf(S), { R: 'b', B: 'h' }, 'and Start keeps them');
    ok(S, 'h', { type: 'reset' }); // called off part way: it's played again, in the same colors
    assert.deepEqual(seatsOf(S), { R: 'b', B: 'h' });
    // Bo leaves; the host sits in Red meanwhile; Bo comes back as someone new, to the free seat, Black
    delete S.players.b;
    ok(S, 'h', { type: 'seat', seat: 'R' });
    addPlayer(S, 'b2', 'Bo');
    assert.deepEqual(seatsOf(S), { R: 'b2', B: 'h' }, 'back in the colors the match gives them');
  });

  test('back in the waiting room it carries on; the host can end it; a new length starts a new one', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', bestOf: 3 });
    ok(S, 'h', { type: 'start' });
    finishGame(S, 'b');
    ok(S, 'h', { type: 'start' });
    ok(S, 'h', { type: 'reset' }); // the game is called off part way
    assert.equal(S.match.wins.b, 1);
    ok(S, 'h', { type: 'start' });
    assert.deepEqual(seatsOf(S), { R: 'b', B: 'h' }, 'still swapped from the game that finished');
    ok(S, 'h', { type: 'reset' });
    refused(S, 'b', { type: 'endMatch' });
    ok(S, 'h', { type: 'endMatch' });
    assert.equal(S.match, null);
    ok(S, 'h', { type: 'start' });
    assert.equal(S.match.wins.b, 0);
    finishGame(S, 'b');
    refused(S, 'h', { type: 'settings', bestOf: 5 }); // it would throw away the score: the host is asked first
    assert.equal(S.match.wins.b, 1);
    assert.equal(S.settings.bestOf, 3);
    ok(S, 'h', { type: 'settings', bestOf: 5, endMatch: true });
    assert.equal(S.match, null);
    assert.equal(S.settings.bestOf, 5);
  });

  test('a new player at the table starts a new match, and one who takes over part way calls it off', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', bestOf: 3 });
    ok(S, 'h', { type: 'start' });
    finishGame(S, 'h');
    S.players.b.online = false;
    ok(S, 'w', { type: 'seat', seat: 'B' });
    ok(S, 'h', { type: 'start' });
    assert.deepEqual(S.match.ids, ['h', 'w']);
    assert.deepEqual(S.match.wins, { h: 0, w: 0 });
    // mid-game, Cy leaves and Bo takes over: the game finishes, but the match can't be decided by it
    S.players.b.online = true;
    S.players.w.online = false;
    S.players.w.offlineAt = 0;
    ok(S, 'b', { type: 'seat', seat: 'B' });
    finishGame(S, 'h');
    assert.equal(S.match, null);
  });

  test('games saved before matches load as single games', () => {
    const S = opened();
    delete S.match;
    delete S.history;
    delete S.gameId;
    S.settings = /** @type {any} */ ({ tiebreak: true, rules: 'standard', timer: 0 }); // as saved before matches
    normalizeState(S);
    assert.equal(S.match, null);
    assert.equal(S.settings.bestOf, 1);
    assert.deepEqual(S.history, S.log, 'only the moves the log kept');
    assert.equal(S.gameId, '');
  });
});

describe('the whole game, kept for a replay', () => {
  test('every move is kept, and replaying them rebuilds the board', () => {
    for (let g = 0; g < 10; g++) {
      const S = lobby();
      ok(S, 'h', { type: 'start' });
      const id = S.gameId;
      assert.match(id, /^[a-z0-9]{8}$/);
      finishGame(S, g % 2 ? 'h' : 'b');
      assert.equal(S.history.length, S.moves);
      assert.ok(S.history.length > LOG_MAX && S.log.length === LOG_MAX, 'the log keeps only the latest');
      assert.deepEqual(S.history.map((m) => m.n), S.history.map((m, i) => i + 1));
      assert.equal(S.history[0].kind, 'open');
      assert.deepEqual(boardAfterMoves(S.history), S.board);
      assert.deepEqual(boardAfterMoves(S.history, 1).filter(Boolean).length, 2, 'after the first step, just the opening cards');
      ok(S, 'h', { type: 'start' });
      assert.deepEqual(S.history, []);
      assert.notEqual(S.gameId, id, 'each game has its own id');
    }
  });

  test('is sent during the game for looking back, and whole after it, with the other player’s discards still face down', () => {
    const S = lobby();
    ok(S, 'h', { type: 'start' });
    assert.deepEqual(viewFor(S, 'h').history, [], 'nothing yet');
    assert.equal(viewFor(lobby(), 'h').history, null, 'none between games');
    while (S.phase === 'opening') for (const [id, seat] of [['h', 'R'], ['b', 'B']]) if (S.phase === 'opening' && !S.opening.picks[seat]) ok(S, id, { type: 'open', card: S.hands[seat][0], col: openingCols(S.board, seat, S.opening.round)[0] });
    for (let i = 0; i < 4 && S.phase === 'play'; i++) autoMove(S);
    for (const id of ['h', 'b', 'w']) assert.equal(viewFor(S, id).history.length, S.history.length, `${id} can look back through every move so far`);
    while (S.phase === 'play') autoMove(S);
    for (const [id, seat] of [['h', 'R'], ['b', 'B'], ['w', null]]) {
      const v = viewFor(S, id);
      assert.equal(v.history.length, S.history.length);
      for (const m of v.history.filter((x) => x.kind === 'discard')) assert.equal(m.card === null, m.seat !== seat, `${id}: move ${m.n}`);
    }
    ok(S, 'h', { type: 'reset' });
    assert.deepEqual(S.history, []);
    assert.equal(viewFor(S, 'h').history, null);
  });

  test('after a game, your own discards stay yours to see even once you’ve moved to the other color', () => {
    const S = opened();
    while (S.phase === 'play') autoMove(S);
    const mine = S.history.filter((m) => m.kind === 'discard' && m.seat === 'R').map((m) => m.n);
    const theirs = S.history.filter((m) => m.kind === 'discard' && m.seat === 'B').map((m) => m.n);
    ok(S, 'h', { type: 'swap' }); // the host is Black for the next game
    const v = viewFor(S, 'h');
    for (const n of mine) assert.notEqual(v.history[n - 1].card, null, 'Red’s discards: the host played Red');
    for (const n of theirs) assert.equal(v.history[n - 1].card, null, 'Black’s: Bo’s, still face down');
  });
});

describe('two practice bots', () => {
  test('the host can watch the bot play itself; the game doesn’t count', () => {
    const S = lobby();
    ok(S, 'h', { type: 'seat', seat: null });
    S.players.b.online = false;
    ok(S, 'h', { type: 'bot', seat: 'R', level: 'easy' });
    ok(S, 'h', { type: 'bot', seat: 'B', level: 'hard' });
    assert.equal(S.players[BOT2_ID].seat, 'B');
    assert.equal(S.players[BOT2_ID].name, 'Practice bot 2');
    ok(S, 'h', { type: 'bot', id: BOT2_ID, level: 'medium' });
    assert.equal(S.players[BOT2_ID].level, 'medium');
    ok(S, 'h', { type: 'bot', seat: 'B', level: 'easy' }); // a bot is already there: only its level changes
    assert.equal(S.players[BOT2_ID].level, 'easy');
    refused(S, 'h', { type: 'bot', id: 'b', level: 'easy' });
    let now = 1_000_000;
    act(S, 'h', { type: 'start' }, { now });
    assert.equal(S.practice, true);
    for (let i = 0; i < 400 && S.phase !== 'over'; i++) {
      now += BOT_DELAY;
      if (S.deadline && now >= S.deadline) expire(S, now);
    }
    assert.equal(S.phase, 'over', 'they play it out by themselves');
    assert.ok(S.log.every((m) => !m.seat || m.bot), 'every move was a bot’s');
    assert.equal(S.stats.games, 0);
    ok(S, 'h', { type: 'kick', id: BOT2_ID });
    assert.ok(!S.players[BOT2_ID]);
  });
});

describe('players’ symbols', () => {
  test('each player’s symbol is in the view; bots and players without one have none', () => {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Ana');
    S.players.h.mark = '🦊';
    ok(S, 'h', { type: 'bot', seat: 'B' });
    const v = viewFor(S, 'h');
    assert.equal(v.players.h.mark, '🦊');
    assert.equal(v.players[BOT_ID].mark, null);
  });
});

describe('the tiebreak setting', () => {
  test('a new room leaves a tie on spaces as a draw; a saved room keeps what it had', () => {
    assert.equal(newGame('ABCDE', 'h').settings.tiebreak, false);
    const S = lobby();
    S.settings.tiebreak = true;
    assert.equal(normalizeState(JSON.parse(JSON.stringify(S))).settings.tiebreak, true);
    S.settings.tiebreak = false;
    assert.equal(normalizeState(JSON.parse(JSON.stringify(S))).settings.tiebreak, false);
    const T = ending([['R', 4, 0], ['R', 4, 1], ['R', 2, 2], ['B', 0, 0], ['B', 0, 1], ['B', 0, 2]], { tiebreak: false });
    assert.equal(T.winner, 'draw');
  });
});

/** A game in play on an empty board but for `cells` ([seat, cell, card]), Red to move with `hand`. */
function position(hand, cells) {
  const S = opened();
  S.board = Array(SIZE * SIZE).fill(null);
  for (const [seat, cell, card] of cells) S.board[cell] = { card, seat, depth: 1, under: [] };
  S.decks.R = S.decks.R.concat(S.hands.R).filter((c) => !hand.includes(c) && !cells.some((x) => x[2] === c));
  S.hands.R = hand.slice();
  S.turn = 'R';
  return S;
}

describe('move ratings', () => {
  // Red's 5 at the bottom middle; Black's 7 just above it, where Red's 9 can take it
  const SPOT = [['R', 22, '5h'], ['B', 17, '7s']];

  test('the best move open is rated Best, with nothing better to suggest', () => {
    const S = position(['9h', '2h', '3d'], SPOT);
    ok(S, 'h', { type: 'play', card: '9h', cell: 17 });
    const { rate } = S.history[S.history.length - 1];
    assert.equal(rate.g, 'best');
    assert.equal(rate.better, undefined);
    assert.equal(rate.by, 'h');
  });

  test('a poor move is rated down, with what would have been better and why', () => {
    const S = position(['9h', '2h', '3d'], SPOT);
    ok(S, 'h', { type: 'play', card: '9h', cell: 22 }); // covers its own 5 instead
    const { rate } = S.history[S.history.length - 1];
    assert.ok(GRADES.indexOf(rate.g) >= GRADES.indexOf('mistake'), rate.g);
    assert.ok(rate.loss > 4);
    assert.deepEqual([rate.better.card, rate.better.cell], ['9h', 17]);
    assert.match(rate.better.why, /^takes their 7♠/);
  });

  test('a discard with a good move open is rated down; discarding a higher card than needed costs a little', () => {
    const S = position(['9h', '2h', '3d'], SPOT);
    ok(S, 'h', { type: 'discard', card: '2h' });
    assert.equal(S.history[S.history.length - 1].rate.g, 'blunder', 'a free capture given up for nothing');
    const A = position(['9h', '2h', '14d'], SPOT);
    ok(A, 'h', { type: 'discard', card: '14d' });
    assert.equal(A.history[A.history.length - 1].rate.g, 'blunder', 'an ace thrown away, with a capture open');
    const K = position(['13h', '2h', '3d'], [['R', 22, '5h']]);
    ok(K, 'h', { type: 'discard', card: '13h' });
    assert.equal(K.history[K.history.length - 1].rate.g, 'blunder', 'a king thrown away for nothing');
    // nowhere to go at all: Black's aces on every space Red could reach
    const T = position(['9h', '2h', '3d'], [0, 1, 2, 3, 4].map((c) => ['B', 20 + c, ['14s', '14c', '14s', '14c', '14s'][c]]));
    T.decks.B = T.decks.B.filter((c) => c !== '14s' && c !== '14c');
    ok(T, 'h', { type: 'discard', card: '2h' });
    const low = T.history[T.history.length - 1].rate;
    assert.equal(low.g, 'best', 'the lowest card');
    T.turn = 'R';
    T.hands.R = ['9h', '3h', '3d'];
    ok(T, 'h', { type: 'discard', card: '9h' });
    const high = T.history[T.history.length - 1].rate;
    assert.notEqual(high.g, 'best');
    assert.ok(high.loss <= 3.5, 'not a mistake: nothing could be played anyway');
    assert.equal(high.better.cell, null);
    assert.match(high.better.why, /^none of your cards has anywhere to go, and it’s the one you can best spare/);
  });

  test('why a card is safe where it goes: nothing of theirs beats it, or they can’t reach it yet', () => {
    const S = position(['2h', '14h', '3d'], [['R', 22, '5h']]);
    const V = viewFor(S, 'h');
    assert.equal(whyMove(V, '2h', 21), 'takes a space, and they can’t reach it yet');
    assert.equal(whyMove(V, '14h', 21), 'takes a space, and they can’t take it back');
    S.board[16] = { card: '9s', seat: 'B', depth: 1, under: [] }; // Black reaches row 3 now, from its home
    for (const c of [1, 6, 11]) S.board[c] = { card: '9s', seat: 'B', depth: 1, under: [] };
    assert.equal(whyMove(viewFor(S, 'h'), '2h', 21), 'takes a space', 'they could take it straight back');
  });

  test('opening cards, discards the turn timer makes, and moves with no choice to them aren’t rated', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', timer: 30 });
    act(S, 'h', { type: 'start' }, { now: 1000 });
    while (S.phase === 'opening') for (const [id, seat] of [['h', 'R'], ['b', 'B']]) if (S.phase === 'opening' && !S.opening.picks[seat]) act(S, id, { type: 'open', card: S.hands[seat][0], col: openingCols(S.board, seat, S.opening.round)[0] }, { now: 1000 });
    assert.ok(S.history.every((m) => m.kind === 'open' && !m.rate));
    expire(S, 1000 + 30000);
    assert.equal(S.history[S.history.length - 1].late, true);
    assert.equal(S.history[S.history.length - 1].rate, undefined);
    const T = position(['2h'], [0, 1, 2, 3, 4].map((c) => ['B', 20 + c, '14s']));
    T.decks.R = [];
    ok(T, 'h', { type: 'discard', card: '2h' });
    assert.equal(T.history[T.history.length - 1].rate, undefined, 'one card, nowhere to go: no choice');
  });

  test('grades and accuracy', () => {
    assert.deepEqual([0, 0.5, 2, 3.5, 4.5, 4.6].map(gradeOf), GRADES);
    assert.equal(accuracyOf([]), null);
    assert.equal(accuracyOf([0, 0, 0]), 100);
    assert.ok(accuracyOf([0, 2]) > accuracyOf([0, 6]));
    assert.equal(moveOptions(viewFor(opened(), 'w')).length, 0, 'nothing to rate for someone watching');
  });

  test('the Hard bot’s own moves rate Best, and a sensible player’s are nearly all Best, Excellent or Good', () => {
    const random = Math.random;
    const counts = { hard: {}, medium: {} };
    try {
      const rng = seeded(11);
      Math.random = rng;
      for (let g = 0; g < 4; g++) {
        const S = lobby();
        ok(S, 'h', { type: 'start' });
        const levels = g % 2 ? { R: 'hard', B: 'medium' } : { R: 'medium', B: 'hard' };
        for (let step = 0; step < 200 && S.phase !== 'over'; step++) {
          for (const seat of SEATS) {
            const a = botChoice(viewFor(S, idOf[seat]), rng, levels[seat]);
            if (a) ok(S, idOf[seat], a);
          }
        }
        for (const m of S.history) if (m.rate) counts[levels[m.seat]][m.rate.g] = (counts[levels[m.seat]][m.rate.g] || 0) + 1;
      }
    } finally {
      Math.random = random;
    }
    assert.deepEqual(Object.keys(counts.hard), ['best'], JSON.stringify(counts.hard));
    const all = Object.values(counts.medium).reduce((a, b) => a + b, 0);
    const fine = (counts.medium.best || 0) + (counts.medium.excellent || 0) + (counts.medium.good || 0);
    assert.ok(fine / all >= 0.95, JSON.stringify(counts.medium));
    assert.ok(!counts.medium.blunder, 'no blunders');
  });

  test('a face-down discard’s grade stays with whoever made it, and the tally still counts every move', () => {
    const S = lobby();
    ok(S, 'h', { type: 'start' });
    finishGame(S, 'h'); // Bo only discards
    const hidden = S.history.filter((m) => m.kind === 'discard' && m.seat === 'B' && m.rate);
    assert.ok(hidden.length > 3);
    for (const id of ['h', 'w']) {
      const v = viewFor(S, id);
      for (const m of v.history.filter((x) => x.kind === 'discard' && x.seat === 'B')) {
        assert.ok(!('grade' in m) && !('loss' in m), `${id} can’t tell Bo’s discards apart by how they rated`);
      }
    }
    const mine = viewFor(S, 'b').history.filter((x) => x.kind === 'discard' && x.seat === 'B' && x.grade);
    assert.equal(mine.length, hidden.length, 'Bo sees his own');
    assert.ok(!JSON.stringify(viewFor(S, 'b')).includes('"loss"'), 'how far a move fell short stays on the host');
    // the tally: the same for everyone, worked out from every rated move
    const t = viewFor(S, 'h').tally;
    assert.deepEqual(viewFor(S, 'w').tally, t);
    for (const s of SEATS) {
      const rated = S.history.filter((m) => m.seat === s && m.rate);
      assert.deepEqual(t[s].grades, GRADES.map((g) => rated.filter((m) => m.rate.g === g).length));
      assert.equal(t[s].acc, accuracyOf(rated.map((m) => m.rate.loss)));
      assert.equal(t[s].others, 0);
    }
    assert.equal(viewFor(T(), 'h').tally, null, 'none during a game');
    function T() {
      const P = lobby();
      ok(P, 'h', { type: 'start' });
      return P;
    }
  });

  test('the tally counts only the moves of whoever played the color at the end, and says how many weren’t theirs', () => {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Ana');
    ok(S, 'h', { type: 'bot', seat: 'B', level: 'hard' });
    addPlayer(S, 'w', 'Cy'); // watching
    let now = 1_000_000;
    act(S, 'h', { type: 'start' }, { now });
    // the bot plays a few moves, then Cy takes its seat and finishes the game
    for (let i = 0; i < 40 && !S.history.some((m) => m.seat === 'B' && m.rate); i++) {
      now += BOT_DELAY;
      if (S.deadline && now >= S.deadline) expire(S, now);
      else if (S.phase === 'opening' && !S.opening.picks.R) act(S, 'h', { type: 'open', card: S.hands.R[0], col: openingCols(S.board, 'R', S.opening.round)[0] }, { now });
      else if (S.phase === 'play' && S.turn === 'R') act(S, 'h', { type: 'discard', card: S.hands.R[0] }, { now });
    }
    const bots = S.history.filter((m) => m.seat === 'B' && m.rate).length;
    assert.ok(bots > 0, 'the bot made a rated move');
    assert.equal(act(S, 'w', { type: 'seat', seat: 'B' }, { now }), null);
    finishGame(S, 'w', now);
    const t = viewFor(S, 'h').tally.B;
    assert.deepEqual([t.others, t.bot], [bots, true]);
    const cys = S.history.filter((m) => m.seat === 'B' && m.rate && m.rate.by === 'w');
    assert.equal(t.grades.reduce((a, b) => a + b, 0), cys.length);
  });

  test('ratings stay on the host until the game is over; then everyone sees each grade, and only the player who made a move what was better', () => {
    const S = lobby();
    ok(S, 'h', { type: 'start' });
    finishGame(S, 'h'); // Bo only discards: plenty to improve on
    assert.ok(S.history.some((m) => m.rate?.better && m.seat === 'B'));
    const T = lobby();
    ok(T, 'h', { type: 'start' });
    while (T.phase === 'opening') for (const [id, seat] of [['h', 'R'], ['b', 'B']]) if (T.phase === 'opening' && !T.opening.picks[seat]) ok(T, id, { type: 'open', card: T.hands[seat][0], col: openingCols(T.board, seat, T.opening.round)[0] });
    for (let i = 0; i < 6 && T.phase === 'play'; i++) ok(T, idOf[T.turn], { type: 'discard', card: T.hands[T.turn][0] });
    for (const id of ['h', 'b', 'w']) {
      const json = JSON.stringify(viewFor(T, id));
      assert.ok(!/"(rate|grade|better|loss)"/.test(json), `${id} sees no ratings mid-game`);
    }
    for (const [id, seat] of [['h', 'R'], ['b', 'B'], ['w', null]]) {
      const v = viewFor(S, id);
      v.history.forEach((m, i) => {
        const faceDown = m.kind === 'discard' && m.seat !== seat;
        if (S.history[i].rate) assert.equal(m.grade, faceDown ? undefined : S.history[i].rate.g, 'every grade, to everyone, but for discards they can’t see');
        assert.ok(!('rate' in m));
        if (m.better) assert.equal(m.seat, seat, `${id} sees only their own better moves`);
      });
      if (seat === 'B') assert.ok(v.history.some((m) => m.better), 'Bo sees his');
    }
    assert.ok(!JSON.stringify(viewFor(S, 'w')).includes('"better"'), 'someone watching sees none');
  });

  test('the bot’s moves are rated too, but nobody sees what would have been better for it', () => {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Ana');
    ok(S, 'h', { type: 'bot', seat: 'B', level: 'easy' });
    act(S, 'h', { type: 'start' }, { now: 1_000_000 });
    finishGame(S, 'h');
    assert.ok(S.history.some((m) => m.seat === 'B' && m.rate));
    const v = viewFor(S, 'h');
    assert.ok(v.history.some((m) => m.seat === 'B' && m.grade));
    assert.ok(!v.history.some((m) => m.seat === 'B' && m.better));
  });
});

describe('resigning and draws', () => {
  /** A best-of-3 match, game one in play. */
  function matchGame() {
    const S = lobby();
    ok(S, 'h', { type: 'settings', bestOf: 3 });
    ok(S, 'h', { type: 'start' });
    while (S.phase === 'opening') for (const [id, seat] of [['h', 'R'], ['b', 'B']]) if (S.phase === 'opening' && !S.opening.picks[seat]) ok(S, id, { type: 'open', card: S.hands[seat][0], col: openingCols(S.board, seat, S.opening.round)[0] });
    return S;
  }

  test('a player who resigns loses: the other wins, on the scoreboard and in the match', () => {
    const S = matchGame();
    refused(S, 'w', { type: 'resign' });
    ok(S, 'b', { type: 'resign' });
    assert.deepEqual([S.phase, S.winner, S.how, S.reason], ['over', 'R', 'resign', 'Black resigned.']);
    assert.equal(S.stats.players.h.won, 1);
    assert.equal(S.stats.games, 1);
    assert.equal(S.match.wins.h, 1);
    assert.equal(viewFor(S, 'w').how, 'resign');
    refused(S, 'h', { type: 'resign' }); // between games
  });

  test('resigning in the opening, cards still in hand stay out of sight', () => {
    const S = lobby();
    ok(S, 'h', { type: 'start' });
    ok(S, 'h', { type: 'open', card: S.hands.R[0] });
    ok(S, 'b', { type: 'resign' });
    assert.equal(S.winner, 'R');
    assert.equal(S.opening, null);
    ok(S, 'h', { type: 'swap' });
    assert.deepEqual(viewFor(S, 'h').hand, [], 'not Black’s cards, now the host sits there');
    assert.deepEqual(viewFor(S, 'b').hand, []);
  });

  test('a draw offered and accepted ends the game level, and counts as a draw', () => {
    const S = matchGame();
    refused(S, 'w', { type: 'draw' });
    ok(S, 'h', { type: 'draw' });
    assert.deepEqual(viewFor(S, 'b').drawOffer, { seat: 'R', declined: false });
    refused(S, 'h', { type: 'draw', accept: true }); // not your own offer
    refused(S, 'h', { type: 'draw' }); // one is waiting
    assert.equal(viewFor(S, 'h').mayOffer, false);
    ok(S, 'b', { type: 'draw', accept: true });
    assert.deepEqual([S.phase, S.winner, S.how], ['over', 'draw', 'agreed']);
    assert.equal(S.stats.draws, 1);
    assert.deepEqual([S.match.draws, S.match.wins.h, S.match.wins.b], [1, 0, 0]);
    assert.equal(viewFor(S, 'b').drawOffer, null);
  });

  test('a draw can be turned down, or played on; a turned-down offer waits until both have moved to come again', () => {
    const S = matchGame();
    const first = S.turn, other = OTHER[first];
    ok(S, idOf[first], { type: 'draw' });
    ok(S, idOf[other], { type: 'draw', accept: false });
    assert.deepEqual(viewFor(S, 'w').drawOffer, { seat: first, declined: true });
    refused(S, idOf[first], { type: 'draw' });
    autoMove(S);
    assert.equal(S.drawOffer, null, 'gone after the next move');
    refused(S, idOf[first], { type: 'draw' });
    autoMove(S);
    assert.equal(viewFor(S, idOf[first]).mayOffer, true);
    ok(S, idOf[first], { type: 'draw' });
    autoMove(S); // the offering player moves: the offer stands
    assert.equal(S.drawOffer.declined, false);
    autoMove(S); // the other plays on: that turns it down
    assert.equal(S.drawOffer.declined, true);
    assert.equal(S.phase, 'play');
  });

  test('against the practice bot, it answers at once: yes only when it holds fewer spaces', () => {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Ana');
    ok(S, 'h', { type: 'bot', seat: 'B' });
    act(S, 'h', { type: 'start' }, { now: 1_000_000 });
    Object.assign(S, { phase: 'play', opening: null, turn: 'R', board: Array(SIZE * SIZE).fill(null) });
    S.board[22] = { card: '5h', seat: 'R', depth: 1, under: [] };
    S.board[2] = { card: '5s', seat: 'B', depth: 1, under: [] };
    ok(S, 'h', { type: 'draw' });
    assert.equal(S.drawOffer.declined, true, 'level: it plays on');
    S.board[21] = { card: '6h', seat: 'R', depth: 1, under: [] };
    S.drawOffer = null;
    S.offeredAt.R = -9;
    ok(S, 'h', { type: 'draw' });
    assert.deepEqual([S.phase, S.winner], ['over', 'draw'], 'behind: it takes the draw');
  });

  test('a draw turned down during the opening goes once the opening cards are turned up', () => {
    const S = lobby();
    ok(S, 'h', { type: 'start' });
    S.offeredAt = { R: -9, B: -9 };
    ok(S, 'h', { type: 'draw' });
    ok(S, 'b', { type: 'draw', accept: false });
    assert.equal(viewFor(S, 'w').drawOffer.declined, true);
    while (S.phase === 'opening') for (const [id, seat] of [['h', 'R'], ['b', 'B']]) if (S.phase === 'opening' && !S.opening.picks[seat]) ok(S, id, { type: 'open', card: S.hands[seat][0], col: openingCols(S.board, seat, S.opening.round)[0] });
    assert.equal(S.drawOffer, null);
  });

  test('a card the clock discards doesn’t turn a draw offer down: only the player’s answer or a move they choose does', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', timer: 30 });
    let now = 1_000_000;
    act(S, 'h', { type: 'start' }, { now });
    while (S.phase === 'opening') for (const [id, seat] of [['h', 'R'], ['b', 'B']]) if (S.phase === 'opening' && !S.opening.picks[seat]) act(S, id, { type: 'open', card: S.hands[seat][0], col: openingCols(S.board, seat, S.opening.round)[0] }, { now });
    const first = S.turn, other = OTHER[first];
    assert.equal(act(S, idOf[first], { type: 'draw' }, { now }), null);
    assert.equal(act(S, idOf[first], { type: 'discard', card: S.hands[first][0] }, { now }), null);
    assert.equal(expire(S, now = S.deadline), true); // the other player's time runs out
    assert.deepEqual([S.last.late, S.turn, S.drawOffer.declined], [true, first, false], 'the offer still stands');
    assert.equal(act(S, idOf[first], { type: 'discard', card: S.hands[first][0] }, { now }), null);
    assert.equal(S.drawOffer.declined, false, 'the offering player’s own move leaves it standing too');
    assert.equal(act(S, idOf[other], { type: 'discard', card: S.hands[other][0] }, { now }), null);
    assert.equal(S.drawOffer.declined, true, 'a move they chose turns it down');
  });

  test('someone taking over a seat mid-game clears a draw offer', () => {
    const S = matchGame();
    ok(S, 'h', { type: 'draw' });
    S.players.b.online = false;
    S.players.b.offlineAt = 0;
    ok(S, 'w', { type: 'seat', seat: 'B' });
    assert.equal(S.drawOffer, null);
  });
});

describe('nudges', () => {
  const T0 = 5_000_000;
  /** Play under way at T0, no turn timer. */
  function waiting() {
    const S = lobby();
    act(S, 'h', { type: 'start' }, { now: T0 });
    while (S.phase === 'opening') for (const [id, seat] of [['h', 'R'], ['b', 'B']]) if (S.phase === 'opening' && !S.opening.picks[seat]) act(S, id, { type: 'open', card: S.hands[seat][0], col: openingCols(S.board, seat, S.opening.round)[0] }, { now: T0 });
    return S;
  }

  test('anyone waiting can nudge the player on turn once they’ve had a while, then every so often', () => {
    const S = waiting();
    const on = idOf[S.turn], off = idOf[OTHER[S.turn]];
    assert.equal(viewFor(S, off, T0 + 1000).nudgeIn, NUDGE_AFTER - 1000);
    assert.equal(viewFor(S, off, T0).nudgeTo, S.turn);
    assert.match(act(S, off, { type: 'nudge' }, { now: T0 + 1000 }), /a little longer/);
    assert.equal(act(S, off, { type: 'nudge' }, { now: T0 + NUDGE_AFTER }), null);
    assert.deepEqual([viewFor(S, on).nudges, viewFor(S, on).nudgeBy], [1, off]);
    assert.match(act(S, 'w', { type: 'nudge' }, { now: T0 + NUDGE_AFTER + 1000 }), /a moment ago/);
    assert.equal(act(S, 'w', { type: 'nudge' }, { now: T0 + NUDGE_AFTER + NUDGE_EVERY }), null);
    assert.equal(S.nudge.n, 2);
    assert.match(act(S, on, { type: 'nudge' }, { now: T0 + 2 * NUDGE_AFTER + NUDGE_EVERY }), /your move/);
    shiftClock(S, 500);
    assert.deepEqual([S.waitFrom, S.nudge.at], [T0 + 500, T0 + NUDGE_AFTER + NUDGE_EVERY + 500]);
    act(S, on, { type: 'discard', card: S.hands[S.turn][0] }, { now: T0 + 200000 });
    assert.deepEqual([S.nudge.n, S.waitFrom], [0, T0 + 200000], 'the next turn starts over');
  });

  test('not with a turn timer, nor for the bot or someone offline; in the opening, the one still to choose', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', timer: 30 });
    act(S, 'h', { type: 'start' }, { now: T0 });
    assert.equal(viewFor(S, 'w', T0).nudgeTo, null);
    assert.match(act(S, 'w', { type: 'nudge' }, { now: T0 + NUDGE_AFTER }), /turn timer/);
    const O = lobby();
    act(O, 'h', { type: 'start' }, { now: T0 });
    assert.equal(viewFor(O, 'w', T0).nudgeTo, null, 'both still choosing');
    act(O, 'h', { type: 'open', card: O.hands.R[0] }, { now: T0 });
    assert.equal(viewFor(O, 'h', T0).nudgeTo, 'B');
    O.players.b.online = false;
    assert.equal(viewFor(O, 'h', T0).nudgeTo, null);
    const B = newGame('ABCDE', 'h');
    addPlayer(B, 'h', 'Ana');
    ok(B, 'h', { type: 'bot', seat: 'B' });
    act(B, 'h', { type: 'start' }, { now: T0 });
    act(B, 'h', { type: 'open', card: B.hands.R[0] }, { now: T0 });
    assert.equal(viewFor(B, 'h', T0).nudgeTo, null);
  });

  test('someone taking over the seat on turn gets a turn of their own: the full time, and the wait before a nudge', () => {
    const S = waiting();
    const seat = S.turn, on = idOf[seat], off = idOf[OTHER[seat]];
    let now = T0 + NUDGE_AFTER;
    assert.equal(act(S, off, { type: 'nudge' }, { now }), null);
    S.players[on].online = false;
    S.players[on].offlineAt = 0; // left for good
    now += 5000;
    assert.equal(act(S, 'w', { type: 'seat', seat }, { now }), null);
    assert.deepEqual([S.waitFrom, S.nudge.n], [now, 0]);
    assert.match(act(S, off, { type: 'nudge' }, { now: now + 1000 }), /a little longer/);
    // with a turn timer, they get all of it, not the second the last player left them
    const T = lobby();
    ok(T, 'h', { type: 'settings', timer: 30 });
    act(T, 'h', { type: 'start' }, { now: T0 });
    while (T.phase === 'opening') for (const [id, s] of [['h', 'R'], ['b', 'B']]) if (T.phase === 'opening' && !T.opening.picks[s]) act(T, id, { type: 'open', card: T.hands[s][0], col: openingCols(T.board, s, T.opening.round)[0] }, { now: T0 });
    const t = T.turn, gone = idOf[t];
    T.players[gone].online = false;
    T.players[gone].offlineAt = 0;
    assert.equal(act(T, 'w', { type: 'seat', seat: t }, { now: T0 + 29000 }), null);
    assert.equal(T.turnEnds, T0 + 29000 + 30000);
    assert.equal(expire(T, T0 + 30000), false, 'no card lost a second later');
    // taking the seat that isn't on turn leaves the clock alone
    const U = waiting();
    const idle = OTHER[U.turn];
    U.players[idOf[idle]].online = false;
    U.players[idOf[idle]].offlineAt = 0;
    assert.equal(act(U, 'w', { type: 'seat', seat: idle }, { now: T0 + 9000 }), null);
    assert.equal(U.waitFrom, T0);
  });

  test('games saved before nudges, draws and resigning load', () => {
    const S = waiting();
    for (const k of ['nudge', 'waitFrom', 'drawOffer', 'offeredAt', 'how']) delete S[k];
    normalizeState(S);
    assert.deepEqual([S.nudge.n, S.drawOffer, S.how], [0, null, null]);
    assert.ok(viewFor(S, 'w').nudgeIn >= 0);
    autoMove(S);
    assert.equal(typeof S.waitFrom, 'number');
  });
});

describe('a match that follows the player', () => {
  test('someone who leaves between games and comes back under the same name keeps their place and wins', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', bestOf: 3 });
    ok(S, 'h', { type: 'start' });
    finishGame(S, 'b');
    delete S.players.b; // Bo left the room, and comes back as someone new
    addPlayer(S, 'b2', 'bo');
    assert.equal(seated(S, 'B'), 'b2');
    assert.deepEqual(S.match.ids, ['h', 'b2']);
    assert.equal(S.match.wins.b2, 1);
    ok(S, 'h', { type: 'start' });
    assert.equal(S.match.games, 1, 'the same match goes on');
    assert.deepEqual(seatsOf(S), { R: 'b2', B: 'h' }, 'in swapped colors');
    assert.equal(viewFor(S, 'w').match.who.find((w) => w.id === 'b2').won, 1);
  });

  test('the game just finished follows them too: its result, their discards and their ratings', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', bestOf: 3 });
    ok(S, 'h', { type: 'start' });
    finishGame(S, 'h'); // Bo only discards, and loses
    const bos = S.history.filter((m) => m.seat === 'B' && m.rate).length;
    S.players.b.online = false; // Bo's tab closed; he's back in a new one
    addPlayer(S, 'b2', 'Bo');
    assert.deepEqual([S.final.R, S.final.B], ['h', 'b2']);
    assert.equal(S.history.filter((m) => m.rate?.by === 'b2').length, bos);
    const v = viewFor(S, 'b2');
    assert.ok(v.history.some((m) => m.kind === 'discard' && m.seat === 'B' && m.card && m.grade), 'his own discards, face up, with their grades');
    assert.ok(v.history.some((m) => m.better), 'and what would have been better');
    assert.equal(v.tally.B.others, 0, 'every move of Black’s counts as his');
  });

  test('not while the player of that name is still here and online', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', bestOf: 3 });
    ok(S, 'h', { type: 'start' });
    finishGame(S, 'b');
    addPlayer(S, 'x', 'Bo');
    assert.deepEqual(S.match.ids, ['h', 'b']);
  });

  test('nor while they still sit in a game under way: they can come back and finish it', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', bestOf: 3 });
    ok(S, 'h', { type: 'start' });
    finishGame(S, 'b');
    ok(S, 'h', { type: 'start' }); // game two: Bo on Red
    S.players.b.online = false; // Bo drops out mid-game; someone called Bo joins (his phone, say)
    S.players.b.offlineAt = 1000;
    addPlayer(S, 'x', 'Bo');
    assert.deepEqual(S.match.ids, ['h', 'b'], 'the place stays with the Bo in the game');
    S.players.b.online = true; // he's back, and finishes it
    finishGame(S, 'b');
    assert.deepEqual([S.match.games, S.match.champ], [2, 'b'], 'the match counts it');
  });

  test('the same name taking over their seat once it’s free takes the place with it', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', bestOf: 3 });
    ok(S, 'h', { type: 'start' });
    finishGame(S, 'b');
    ok(S, 'h', { type: 'start' });
    S.players.b.online = false;
    S.players.b.offlineAt = 0; // gone for good
    addPlayer(S, 'x', 'bo');
    assert.equal(act(S, 'x', { type: 'seat', seat: 'R' }), null);
    assert.deepEqual(S.match.ids, ['h', 'x']);
    finishGame(S, 'x');
    assert.deepEqual([S.match.games, S.match.champ], [2, 'x'], 'the match goes on, and is won');
  });

  test('a new match length while one is under way needs saying so; with none under way it doesn’t', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', bestOf: 3 });
    ok(S, 'h', { type: 'start' });
    ok(S, 'h', { type: 'reset' });
    ok(S, 'h', { type: 'settings', bestOf: 5 }); // no game of it finished yet: nothing to lose
    assert.equal(S.match, null);
  });
});

describe('winner stays on', () => {
  /** The host on Red, Bo on Black, Cy and Di watching, winner stays on, and both watchers in line. */
  function queued() {
    const S = lobby();
    addPlayer(S, 'x', 'Di');
    ok(S, 'h', { type: 'settings', stayOn: true });
    ok(S, 'w', { type: 'line', join: true });
    ok(S, 'x', { type: 'line', join: true });
    return S;
  }

  test('people watching get in line, only once the host turns it on; turning it off empties the line', () => {
    const S = lobby();
    refused(S, 'w', { type: 'line', join: true });
    ok(S, 'h', { type: 'settings', stayOn: true });
    refused(S, 'b', { type: 'settings', stayOn: false });
    refused(S, 'h', { type: 'settings', stayOn: 'yes' });
    ok(S, 'w', { type: 'line', join: true });
    ok(S, 'w', { type: 'line', join: true }); // once is enough
    refused(S, 'h', { type: 'line', join: true }); // playing
    assert.deepEqual(viewFor(S, 'b').line, ['w']);
    ok(S, 'w', { type: 'line', join: false });
    assert.deepEqual(viewFor(S, 'b').line, []);
    ok(S, 'w', { type: 'line', join: true });
    ok(S, 'h', { type: 'settings', stayOn: false });
    assert.deepEqual([S.line, viewFor(S, 'w').line], [[], []]);
  });

  test('the loser’s seat goes to the first in line, and the loser goes to the back', () => {
    const S = queued();
    ok(S, 'h', { type: 'start' });
    ok(S, 'b', { type: 'resign' });
    assert.deepEqual(seatsOf(S), { R: 'h', B: 'w' });
    assert.deepEqual(viewFor(S, 'h').line, ['x', 'b']);
    assert.deepEqual(viewFor(S, 'h').streak, { id: 'h', n: 1 });
    assert.deepEqual([viewFor(S, 'b').final.B, viewFor(S, 'b').winner], ['b', 'R'], 'the result still says who played');
    ok(S, 'h', { type: 'start' });
    finishGame(S, 'h');
    assert.deepEqual(seatsOf(S), { R: 'h', B: 'x' });
    assert.deepEqual(viewFor(S, 'h').streak, { id: 'h', n: 2 });
    ok(S, 'h', { type: 'start' });
    ok(S, 'h', { type: 'resign' });
    assert.deepEqual(seatsOf(S), { R: 'b', B: 'x' }, 'the host steps down too');
    assert.deepEqual(S.line, ['w', 'h']);
    assert.deepEqual(S.streak, { id: 'x', n: 1 });
  });

  test('someone in line who’s offline keeps their place, and the next goes instead; with nobody to go, nothing changes', () => {
    const S = queued();
    S.players.w.online = false;
    S.players.w.offlineAt = 1;
    ok(S, 'h', { type: 'start' });
    ok(S, 'b', { type: 'resign' });
    assert.deepEqual(seatsOf(S), { R: 'h', B: 'x' });
    assert.deepEqual(S.line, ['w', 'b']);
    const T = lobby();
    ok(T, 'h', { type: 'settings', stayOn: true });
    ok(T, 'h', { type: 'start' });
    ok(T, 'b', { type: 'resign' });
    assert.deepEqual(seatsOf(T), { R: 'h', B: 'b' }, 'nobody waiting: the loser stays');
  });

  test('on a draw, whoever held the table keeps it; in a first game, both stay', () => {
    const S = queued();
    ok(S, 'h', { type: 'start' });
    finishGame(S); // both only discard: a draw
    assert.equal(S.winner, 'draw');
    assert.deepEqual(seatsOf(S), { R: 'h', B: 'b' }, 'nobody held the table yet');
    ok(S, 'h', { type: 'start' });
    ok(S, 'b', { type: 'resign' }); // the host holds it now; Cy comes on
    ok(S, 'h', { type: 'start' });
    ok(S, 'h', { type: 'draw' });
    ok(S, 'w', { type: 'draw', accept: true });
    assert.deepEqual(seatsOf(S), { R: 'h', B: 'x' }, 'the challenger steps down on a draw');
    assert.deepEqual(S.line, ['b', 'w']);
    assert.deepEqual(S.streak, { id: 'h', n: 1 }, 'a draw adds nothing to a run of wins');
  });

  test('in a match, the line waits for the match to be won', () => {
    const S = queued();
    ok(S, 'h', { type: 'settings', bestOf: 3 });
    ok(S, 'h', { type: 'start' });
    finishGame(S, 'h');
    assert.deepEqual(new Set(Object.values(seatsOf(S))), new Set(['h', 'b']), 'one game of three: nobody moves');
    ok(S, 'h', { type: 'start' });
    finishGame(S, 'h');
    assert.equal(S.match.champ, 'h');
    assert.ok(Object.values(seatsOf(S)).includes('w') && !Object.values(seatsOf(S)).includes('b'), 'the match won: its loser steps down');
    assert.deepEqual(S.line, ['x', 'b']);
  });

  test('a run of wins ends when a bot wins and when its holder stops playing, so a draw holds nothing stale', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', stayOn: true });
    ok(S, 'h', { type: 'start' });
    ok(S, 'b', { type: 'resign' });
    assert.deepEqual([seatsOf(S), S.streak], [{ R: 'h', B: 'b' }, { id: 'h', n: 1 }], 'nobody waiting: both stay');
    // Bo makes way for the bot, and the bot wins
    ok(S, 'b', { type: 'seat', seat: null });
    ok(S, 'h', { type: 'bot', seat: 'B' });
    ok(S, 'h', { type: 'start' });
    ok(S, 'h', { type: 'resign' });
    assert.deepEqual([S.winner, S.streak, viewFor(S, 'w').streak], ['B', { id: null, n: 0 }, null], 'a win by the bot ends the host’s run');
    // so on a draw nobody holds the table, and both stay, even with Cy waiting
    ok(S, 'h', { type: 'kick', id: BOT_ID });
    ok(S, 'b', { type: 'seat', seat: 'B' });
    ok(S, 'w', { type: 'line', join: true });
    ok(S, 'h', { type: 'start' });
    finishGame(S); // both only discard: a draw
    assert.deepEqual([S.winner, seatsOf(S), S.line], ['draw', { R: 'h', B: 'b' }, ['w']]);
    // a new run, which ends as its holder goes to watch
    ok(S, 'h', { type: 'start' });
    ok(S, 'b', { type: 'resign' });
    assert.deepEqual([seatsOf(S), S.streak], [{ R: 'h', B: 'w' }, { id: 'h', n: 1 }], 'one win, not two');
    ok(S, 'h', { type: 'seat', seat: null });
    assert.deepEqual([S.streak, viewFor(S, 'b').streak], [{ id: null, n: 0 }, null]);
  });

  test('a run of three or more that someone ends is noted with the result; a shorter run, a draw or a run kept isn’t', () => {
    const S = queued();
    ok(S, 'h', { type: 'start' });
    ok(S, 'b', { type: 'resign' }); // the host 1, Cy comes on
    ok(S, 'h', { type: 'start' });
    ok(S, 'w', { type: 'resign' }); // 2, Di comes on
    assert.deepEqual([S.streak.n, S.ended, viewFor(S, 'b').ended], [2, null, null], 'a run kept is nothing to note');
    ok(S, 'h', { type: 'start' });
    ok(S, 'x', { type: 'resign' }); // 3, Bo comes back on
    ok(S, 'h', { type: 'start' });
    finishGame(S); // a draw: the host keeps the table, and the run; Bo steps down for Cy
    assert.deepEqual([S.winner, S.streak, S.ended, seatsOf(S)], ['draw', { id: 'h', n: 3 }, null, { R: 'h', B: 'w' }]);
    ok(S, 'h', { type: 'start' });
    assert.equal(viewFor(S, 'b').ended, null, 'only after a game');
    ok(S, 'h', { type: 'resign' }); // Cy ends it
    assert.deepEqual(S.streak, { id: 'w', n: 1 });
    for (const id of ['h', 'w', 'b']) assert.deepEqual(viewFor(S, id).ended, { n: 3, id: 'h', name: 'Host' }, id);
    // gone by the next deal; and a run of one ended is nothing to note
    ok(S, 'h', { type: 'start' });
    assert.deepEqual([seatsOf(S), S.ended], [{ R: 'x', B: 'w' }, null]);
    ok(S, 'w', { type: 'resign' });
    assert.deepEqual([S.streak, S.ended], [{ id: 'x', n: 1 }, null]);
  });

  test('a run of three ended by the bot is noted too', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', stayOn: true });
    for (let i = 0; i < 3; i++) {
      ok(S, 'h', { type: 'start' });
      ok(S, 'b', { type: 'resign' });
    }
    assert.deepEqual(S.streak, { id: 'h', n: 3 }, 'nobody waiting: the same two play on');
    ok(S, 'b', { type: 'seat', seat: null });
    ok(S, 'h', { type: 'bot', seat: 'B' });
    ok(S, 'h', { type: 'start' });
    ok(S, 'h', { type: 'resign' });
    assert.deepEqual([S.streak.id, S.ended], [null, { n: 3, id: 'h', name: 'Host' }]);
  });

  test('a run counts games or matches: switching between them starts it again, a new match length doesn’t', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', stayOn: true });
    const hostWins = () => {
      ok(S, 'h', { type: 'start' });
      ok(S, 'b', { type: 'resign' });
    };
    for (let i = 0; i < 3; i++) hostWins();
    assert.deepEqual(S.streak, { id: 'h', n: 3 });
    // three games won aren't three matches
    ok(S, 'h', { type: 'settings', bestOf: 3 });
    assert.deepEqual([S.streak, viewFor(S, 'b').streak], [{ id: null, n: 0 }, null]);
    // a match won is one in a row; best of 5 instead still counts matches, so the run goes on
    for (let i = 0; i < 2; i++) hostWins();
    assert.deepEqual([S.match.champ, S.streak], ['h', { id: 'h', n: 1 }]);
    ok(S, 'h', { type: 'settings', bestOf: 5 });
    assert.deepEqual(S.streak, { id: 'h', n: 1 });
    // other settings leave it alone, and back to single games it starts again
    ok(S, 'h', { type: 'settings', rules: 'cutoff', timer: 30, tiebreak: true });
    assert.deepEqual(S.streak, { id: 'h', n: 1 });
    ok(S, 'h', { type: 'settings', bestOf: 1 });
    assert.deepEqual(S.streak, { id: null, n: 0 });
    // a run of games that's just been ended goes from the result too, rather than be told as matches
    for (let i = 0; i < 3; i++) hostWins();
    ok(S, 'h', { type: 'start' });
    ok(S, 'h', { type: 'resign' }); // Bo ends it
    assert.deepEqual([S.streak, viewFor(S, 'w').ended], [{ id: 'b', n: 1 }, { n: 3, id: 'h', name: 'Host' }]);
    ok(S, 'h', { type: 'settings', bestOf: 3 });
    assert.deepEqual([S.streak, S.ended, viewFor(S, 'w').ended], [{ id: null, n: 0 }, null, null]);
  });

  test('a run that ended, in a game saved before runs were noted, loads as nothing', () => {
    const S = queued();
    delete S.ended;
    assert.equal(normalizeState(JSON.parse(JSON.stringify(S))).ended, null);
    S.ended = 'junk';
    assert.equal(normalizeState(S).ended, null);
  });

  test('the night’s longest run grows with the run that set it, and a run that goes past it takes its place, which the result notes', () => {
    const S = queued(); // the host on Red, Bo on Black; Cy then Di in line
    const won = (loser) => {
      ok(S, 'h', { type: 'start' });
      ok(S, loser, { type: 'resign' });
    };
    won('b'); // the host has won 1: no run yet. Cy comes on
    assert.deepEqual([S.longest, viewFor(S, 'b').longest], [{ games: null, matches: null }, null]);
    won('w'); // 2: the longest so far, though there was none before it to go past. Di comes on
    assert.deepEqual(S.longest.games, { n: 2, id: 'h', name: 'Host', live: true });
    assert.deepEqual([S.newRecord, viewFor(S, 'w').newRecord], [null, null], 'the first run of the night breaks no record');
    for (const id of ['h', 'b', 'w', 'x']) assert.deepEqual(viewFor(S, id).longest, { n: 2, id: 'h', name: 'Host' }, id);
    won('x'); // 3: it grows with the run, without being told again. Bo comes back on
    assert.deepEqual([S.longest.games, S.newRecord], [{ n: 3, id: 'h', name: 'Host', live: true }, null]);
    won('h'); // Bo ends it: it stays the host's, and stops growing. Cy comes on for the host
    assert.deepEqual([S.streak, S.longest.games, S.newRecord], [{ id: 'b', n: 1 }, { n: 3, id: 'h', name: 'Host', live: false }, null]);
    won('w'); // Bo 2; Di comes on
    won('x'); // Bo 3: as long, which is no record. The host comes back on
    assert.deepEqual([S.streak.n, S.longest.games.id, S.newRecord], [3, 'h', null]);
    ok(S, 'h', { type: 'start' });
    assert.equal(viewFor(S, 'b').newRecord, null, 'only after a game');
    ok(S, 'h', { type: 'resign' }); // Bo 4: past the host's 3
    assert.deepEqual([S.streak.n, S.newRecord, S.longest.games], [4, 4, { n: 4, id: 'b', name: 'Bo', live: true }]);
    for (const id of ['h', 'b', 'w', 'x']) assert.deepEqual([viewFor(S, id).newRecord, viewFor(S, id).longest], [4, { n: 4, id: 'b', name: 'Bo' }], id);
    // gone by the next deal, though the longest run stays; a draw adds nothing to it
    ok(S, 'h', { type: 'start' });
    assert.deepEqual([S.newRecord, viewFor(S, 'b').newRecord, viewFor(S, 'b').longest.n], [null, null, 4]);
    finishGame(S);
    assert.deepEqual([S.winner, S.newRecord, S.longest.games], ['draw', null, { n: 4, id: 'b', name: 'Bo', live: true }]);
  });

  test('a run that goes past its own holder’s earlier longest run is a new record too, and leaving the table or a bot’s win stops one growing', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', stayOn: true });
    const won = () => {
      ok(S, 'h', { type: 'start' });
      ok(S, 'b', { type: 'resign' });
    };
    won();
    won();
    assert.deepEqual(S.longest.games, { n: 2, id: 'h', name: 'Host', live: true });
    // the host goes to watch, and comes back: a new run
    ok(S, 'h', { type: 'seat', seat: null });
    assert.deepEqual([S.streak, S.longest.games.live], [{ id: null, n: 0 }, false]);
    ok(S, 'h', { type: 'seat', seat: 'R' });
    won();
    won();
    assert.deepEqual([S.streak.n, S.newRecord, S.longest.games.n], [2, null, 2], 'as long as it is no record');
    won();
    assert.deepEqual([S.newRecord, S.longest.games], [3, { n: 3, id: 'h', name: 'Host', live: true }]);
    // a bot's win ends the run, and the longest run with it; the bot holds nothing
    ok(S, 'b', { type: 'seat', seat: null });
    ok(S, 'h', { type: 'bot', seat: 'B' });
    ok(S, 'h', { type: 'start' });
    ok(S, 'h', { type: 'resign' });
    assert.deepEqual([S.streak.id, S.newRecord, S.longest.games], [null, null, { n: 3, id: 'h', name: 'Host', live: false }]);
  });

  test('single games and matches each keep their own longest run, and a view has the one being played', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', stayOn: true });
    const hostWins = () => {
      ok(S, 'h', { type: 'start' });
      ok(S, 'b', { type: 'resign' });
    };
    for (let i = 0; i < 3; i++) hostWins();
    ok(S, 'h', { type: 'settings', bestOf: 3 });
    assert.deepEqual([S.longest.games, S.longest.matches, viewFor(S, 'w').longest], [{ n: 3, id: 'h', name: 'Host', live: false }, null, null]);
    for (let i = 0; i < 4; i++) hostWins(); // two matches
    assert.deepEqual([S.streak.n, S.newRecord, viewFor(S, 'w').longest], [2, null, { n: 2, id: 'h', name: 'Host' }]);
    // best of 5 still counts matches
    ok(S, 'h', { type: 'settings', bestOf: 5 });
    assert.deepEqual([S.longest.matches.live, viewFor(S, 'w').longest.n], [true, 2]);
    // back to single games, theirs is back, and a new record on the result goes, as it was counted in the other
    for (let i = 0; i < 3; i++) hostWins();
    ok(S, 'h', { type: 'settings', bestOf: 1 });
    assert.deepEqual([S.longest.matches, viewFor(S, 'w').longest], [{ n: 3, id: 'h', name: 'Host', live: false }, { n: 3, id: 'h', name: 'Host' }]);
    for (let i = 0; i < 4; i++) hostWins();
    assert.deepEqual([S.newRecord, viewFor(S, 'w').newRecord], [4, 4]);
    ok(S, 'h', { type: 'settings', bestOf: 3 });
    assert.deepEqual([S.newRecord, viewFor(S, 'w').newRecord, viewFor(S, 'w').longest.n], [null, null, 3]);
    // with winner stays on off, it's out of sight, and back when it's on again
    ok(S, 'h', { type: 'settings', stayOn: false });
    assert.equal(viewFor(S, 'w').longest, null);
    ok(S, 'h', { type: 'settings', stayOn: true });
    assert.deepEqual(viewFor(S, 'w').longest, { n: 3, id: 'h', name: 'Host' });
  });

  test('clearing the scoreboard clears the longest runs, and a run going on is the longest so far', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', stayOn: true });
    const won = (loser) => {
      ok(S, 'h', { type: 'start' });
      ok(S, loser, { type: 'resign' });
    };
    for (let i = 0; i < 3; i++) won('b');
    won('h');
    won('h'); // Bo has won 2
    assert.deepEqual(S.longest.games, { n: 3, id: 'h', name: 'Host', live: false });
    refused(S, 'b', { type: 'clearStats' });
    ok(S, 'h', { type: 'clearStats' });
    assert.deepEqual([S.longest, viewFor(S, 'w').longest], [{ games: { n: 2, id: 'b', name: 'Bo', live: true }, matches: null }, { n: 2, id: 'b', name: 'Bo' }]);
    won('h'); // it grows with Bo's run, as the longest so far
    assert.deepEqual([S.longest.games.n, S.newRecord], [3, null]);
    // with no run going on, none
    ok(S, 'b', { type: 'seat', seat: null });
    ok(S, 'h', { type: 'clearStats' });
    assert.deepEqual(S.longest, { games: null, matches: null });
  });

  test('the daily deal leaves the longest run alone', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', stayOn: true });
    for (let i = 0; i < 2; i++) {
      ok(S, 'h', { type: 'start' });
      ok(S, 'b', { type: 'resign' });
    }
    ok(S, 'b', { type: 'seat', seat: null });
    ok(S, 'h', { type: 'daily' });
    ok(S, 'h', { type: 'resign' }); // the bot wins
    assert.deepEqual([S.streak, S.newRecord, S.longest.games], [{ id: 'h', n: 2 }, null, { n: 2, id: 'h', name: 'Host', live: true }]);
  });

  test('a room saved before the longest run was kept loads with none, and plays on to one', () => {
    const S = queued();
    delete S.longest;
    delete S.newRecord;
    const T = normalizeState(JSON.parse(JSON.stringify(S)));
    assert.deepEqual([T.longest, T.newRecord], [{ games: null, matches: null }, null]);
    for (const junk of ['x', [1], { games: 'x' }, { matches: 3 }]) assert.deepEqual(normalizeState({ ...S, longest: junk, newRecord: 'x' }).longest, { games: null, matches: null }, JSON.stringify(junk));
    assert.equal(normalizeState({ ...S, newRecord: '4' }).newRecord, null);
    for (const loser of ['b', 'w']) {
      ok(T, 'h', { type: 'start' });
      ok(T, loser, { type: 'resign' });
    }
    assert.deepEqual(viewFor(T, 'b').longest, { n: 2, id: 'h', name: 'Host' });
  });

  test('a saved longest run that isn’t one loads as none, so it can’t stand in the way of the night’s record', () => {
    const S = queued();
    const load = (games) => normalizeState({ ...JSON.parse(JSON.stringify(S)), longest: { games, matches: null } }).longest.games;
    for (const junk of [{}, { n: 'x', id: 5 }, { n: 1, id: 'h', name: 'Host' }, { n: 3, name: 'Host' }, { n: 3, id: '', name: 'Host' }, { n: 2.5, id: 'h', name: 'Host' },
      { n: Infinity, id: 'h', name: 'Host' }, { n: 3, id: 'h' }, { n: 3, id: 'h', name: 'Host', mate: 7, mateName: 'Cy' }, { n: 3, id: 'h', name: 'Host', mate: 'c' }, [3]]) {
      assert.equal(load(junk), null, JSON.stringify(junk));
    }
    // one that is keeps its shape, live or not, and nothing else
    assert.deepEqual(load({ n: 3, id: 'h', name: 'Host', live: 'yes', extra: '<b>' }), { n: 3, id: 'h', name: 'Host', live: false });
    assert.deepEqual(load({ n: 4, id: 'h', name: 'Host', mate: 'c', mateName: 'Cy', live: true }), { n: 4, id: 'h', name: 'Host', mate: 'c', mateName: 'Cy', live: true });
    // a room that had junk there plays on to a record
    const T = normalizeState({ ...JSON.parse(JSON.stringify(S)), longest: { games: {}, matches: null } });
    for (const loser of ['b', 'w']) {
      ok(T, 'h', { type: 'start' });
      ok(T, loser, { type: 'resign' });
    }
    assert.deepEqual([T.longest.games, viewFor(T, 'x').longest], [{ n: 2, id: 'h', name: 'Host', live: true }, { n: 2, id: 'h', name: 'Host' }]);
  });

  test('practice games count for no run: wins against the bot add nothing to one, start none and set no record, though losing one ends a run', () => {
    // someone alone with the bot, winning game after game
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Ana');
    ok(S, 'h', { type: 'settings', stayOn: true });
    ok(S, 'h', { type: 'bot', seat: 'B' });
    for (let i = 0; i < 4; i++) {
      ok(S, 'h', { type: 'start' });
      ok(S, BOT_ID, { type: 'resign' });
    }
    assert.deepEqual([S.winner, S.streak, S.longest, S.newRecord], ['R', { id: null, n: 0 }, { games: null, matches: null }, null]);
    assert.deepEqual([viewFor(S, 'h').streak, viewFor(S, 'h').longest], [null, null]);
    // a run won against people stays as it was through games against the bot, and goes on after them
    const T = lobby();
    ok(T, 'h', { type: 'settings', stayOn: true });
    const won = (loser) => {
      ok(T, 'h', { type: 'start' });
      ok(T, loser, { type: 'resign' });
    };
    won('b');
    won('b');
    assert.deepEqual([T.streak, T.longest.games], [{ id: 'h', n: 2 }, { n: 2, id: 'h', name: 'Host', live: true }]);
    ok(T, 'b', { type: 'seat', seat: null });
    ok(T, 'h', { type: 'bot', seat: 'B' });
    for (let i = 0; i < 3; i++) won(BOT_ID);
    assert.deepEqual([T.streak, T.longest.games, T.newRecord], [{ id: 'h', n: 2 }, { n: 2, id: 'h', name: 'Host', live: true }, null]);
    ok(T, 'h', { type: 'kick', id: BOT_ID });
    ok(T, 'b', { type: 'seat', seat: 'B' });
    won('b');
    assert.deepEqual([T.streak, T.longest.games.n, T.newRecord], [{ id: 'h', n: 3 }, 3, null]);
    // a game that started against the bot is practice to the end, even once someone has taken the bot's seat
    ok(T, 'b', { type: 'seat', seat: null });
    ok(T, 'h', { type: 'bot', seat: 'B' });
    ok(T, 'h', { type: 'start' });
    ok(T, 'b', { type: 'seat', seat: 'B' });
    ok(T, 'b', { type: 'resign' });
    assert.deepEqual([T.practice, T.winner, T.streak.n, T.longest.games.n], [true, 'R', 3, 3]);
  });

  test('a practice bot gives its seat to the next in line after any game, and the person who played it stays', () => {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Ana');
    ok(S, 'h', { type: 'bot', seat: 'B' });
    addPlayer(S, 'w', 'Cy');
    ok(S, 'h', { type: 'settings', stayOn: true });
    ok(S, 'h', { type: 'start' });
    ok(S, 'w', { type: 'line', join: true });
    ok(S, 'h', { type: 'resign' }); // the bot wins
    assert.deepEqual(seatsOf(S), { R: 'h', B: 'w' });
    assert.ok(!S.players[BOT_ID], 'the bot gives way');
    assert.deepEqual([S.line, S.streak.id], [[], null], 'a win by the bot holds nothing');
  });
});

describe('the daily deal', () => {
  const DAY = new Date(2026, 11, 9, 12).getTime(); // noon on 9 December, on this computer's calendar

  function room(code = 'ABCDE') {
    const S = newGame(code, 'h');
    addPlayer(S, 'h', 'Ana');
    return S;
  }

  test('the host plays Red against the Hard bot, with the same cards as anyone else that day', () => {
    const S = room(), T = room('FGHIJ'), U = room();
    assert.equal(dayKey(DAY), '2026-12-09');
    assert.equal(act(S, 'h', { type: 'daily' }, { now: DAY }), null);
    assert.equal(act(T, 'h', { type: 'daily' }, { now: DAY + 3 * 3600000 }), null);
    assert.equal(act(U, 'h', { type: 'daily' }, { now: DAY + 24 * 3600000 }), null);
    assert.deepEqual(seatsOf(S), { R: 'h', B: BOT_ID });
    assert.deepEqual([S.players[BOT_ID].level, S.daily, S.practice, S.phase], ['hard', '2026-12-09', true, 'opening']);
    assert.deepEqual([T.hands, T.decks], [S.hands, S.decks], 'the same day, another room: the same cards in the same order');
    assert.notDeepEqual(U.decks, S.decks, 'the next day deals differently');
    assert.equal(U.daily, '2026-12-10');
    assert.equal(viewFor(S, 'h').daily, '2026-12-09');
  });

  test('the same moves get the same replies from the bot, coin tosses and all', () => {
    const S = room(), T = room('FGHIJ');
    act(S, 'h', { type: 'daily' }, { now: DAY });
    act(T, 'h', { type: 'daily' }, { now: DAY });
    finishGame(S, 'h', DAY);
    finishGame(T, 'h', DAY);
    assert.deepEqual(T.history, S.history);
    assert.ok(S.history.some((m) => m.seat === 'B' && m.kind === 'play'), 'the bot played');
    const r = seededRandom('a'), q = seededRandom('a');
    assert.deepEqual([r(), r()], [q(), q()]);
    assert.notEqual(seededRandom('b')(), seededRandom('a')());
  });

  test('only the host, between games, with nobody else playing and no match under way', () => {
    const S = lobby();
    refused(S, 'b', { type: 'daily' });
    refused(S, 'h', { type: 'daily' }); // Bo is playing Black
    S.players.b.online = false;
    ok(S, 'h', { type: 'daily' });
    assert.deepEqual(seatsOf(S), { R: 'h', B: BOT_ID });
    assert.equal(S.players.b.seat, null, 'an offline player watches instead');
    refused(S, 'h', { type: 'daily' }); // mid-game
    const M = lobby();
    ok(M, 'h', { type: 'settings', bestOf: 3 });
    ok(M, 'h', { type: 'start' });
    finishGame(M, 'h');
    M.players.b.online = false;
    refused(M, 'h', { type: 'daily' });
    ok(M, 'h', { type: 'endMatch' });
    ok(M, 'h', { type: 'daily' });
    assert.equal(M.match, null, 'a daily deal is a game of its own');
  });

  test('no Undo, it doesn’t move the line, and someone taking a seat part way makes it an ordinary game', () => {
    const S = room();
    addPlayer(S, 'w', 'Cy');
    ok(S, 'w', { type: 'seat', seat: null }); // Cy watches
    ok(S, 'h', { type: 'settings', stayOn: true });
    ok(S, 'w', { type: 'line', join: true });
    act(S, 'h', { type: 'daily' }, { now: DAY });
    let now = DAY;
    while (!(S.phase === 'play' && S.turn === 'R')) {
      now += BOT_DELAY;
      if (S.phase === 'opening' && !S.opening.picks.R) act(S, 'h', { type: 'open', card: S.hands.R[0], col: openingCols(S.board, 'R', S.opening.round)[0] }, { now });
      else expire(S, now);
    }
    assert.equal(act(S, 'h', { type: 'discard', card: S.hands.R[0] }, { now }), null);
    assert.equal(viewFor(S, 'h').mayUndo, false);
    refused(S, 'h', { type: 'undo' });
    const T = JSON.parse(JSON.stringify(S));
    finishGame(S, 'h', now);
    assert.deepEqual(seatsOf(S), { R: 'h', B: BOT_ID }, 'the line waits');
    assert.equal(S.daily, '2026-12-09', 'still the daily deal on the result screen');
    ok(T, 'w', { type: 'seat', seat: 'B' });
    assert.equal(T.daily, null);
  });
});

describe('taking a move back', () => {
  /** Ana on Red against the bot, `settings` first, played to Red's first turn. */
  function practice(settings = {}, now = 1_000_000) {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Ana');
    ok(S, 'h', { type: 'bot', seat: 'B' });
    if (Object.keys(settings).length) ok(S, 'h', { type: 'settings', ...settings });
    act(S, 'h', { type: 'start' }, { now });
    for (let i = 0; i < 60 && !(S.phase === 'play' && S.turn === 'R'); i++) {
      now += BOT_DELAY;
      if (S.phase === 'opening' && !S.opening.picks.R) act(S, 'h', { type: 'open', card: S.hands.R[0], col: openingCols(S.board, 'R', S.opening.round)[0] }, { now });
      else expire(S, now);
    }
    assert.deepEqual([S.phase, S.turn], ['play', 'R']);
    return { S, now };
  }
  /** Red's move: its first card that can go anywhere, there, or else a discard. */
  function redMove(S, now) {
    const card = S.hands.R.find((c) => legalCells(S.board, 'R', rankOf(c)).length);
    const a = card ? { type: 'play', card, cell: legalCells(S.board, 'R', rankOf(card))[0] } : { type: 'discard', card: S.hands.R[0] };
    assert.equal(act(S, 'h', a, { now }), null);
  }
  /** Everything a move changes. */
  const game = (S) => JSON.parse(JSON.stringify({ board: S.board, hands: S.hands, decks: S.decks, discards: S.discards, history: S.history, log: S.log, last: S.last, moves: S.moves, turn: S.turn, lastPlayed: S.lastPlayed }));

  test('Undo rewinds your move and the bot’s reply: board, hands, decks, history and ratings', () => {
    const { S, now: t0 } = practice();
    const before = game(S);
    assert.equal(viewFor(S, 'h').mayUndo, false, 'nothing to take back yet');
    redMove(S, t0 + 3000);
    const now = S.deadline;
    expire(S, now); // the bot replies
    assert.deepEqual([S.turn, S.moves], ['R', before.moves + 2]);
    assert.ok(S.history.slice(-2).some((m) => m.rate), 'the moves were rated');
    assert.equal(viewFor(S, 'h').mayUndo, true);
    assert.equal(act(S, 'h', { type: 'undo' }, { now: now + 1000 }), null);
    assert.deepEqual(game(S), before);
    assert.equal(viewFor(S, 'h').mayUndo, false);
    refused(S, 'h', { type: 'undo' });
  });

  test('again and again, back to your first move; and while the bot is still thinking, just your move', () => {
    const { S, now: t0 } = practice();
    let now = t0;
    const first = game(S);
    const states = [];
    for (let i = 0; i < 3 && S.phase === 'play'; i++) {
      states.push(game(S));
      redMove(S, now += 1000);
      if (i < 2) expire(S, now = S.deadline);
    }
    assert.equal(S.turn, 'B', 'the bot has yet to reply to the last move');
    assert.equal(act(S, 'h', { type: 'undo' }, { now: now + 100 }), null);
    assert.deepEqual(game(S), states[2]);
    assert.equal(S.botAt, null, 'and it doesn’t');
    ok(S, 'h', { type: 'undo' });
    ok(S, 'h', { type: 'undo' });
    assert.deepEqual(game(S), first);
    refused(S, 'h', { type: 'undo' });
  });

  test('the clock goes back too: a full turn with a turn timer, and with a time bank what it had as the turn began', () => {
    const { S, now: t0 } = practice({ timer: 30 });
    redMove(S, t0 + 5000);
    let now = S.deadline;
    expire(S, now);
    ok(S, 'h', { type: 'undo' });
    assert.equal(act(S, 'h', { type: 'undo' }, { now: now + 20000 }), 'There’s no move of yours to take back.');
    const T = practice({ bank: 180 });
    const bank = { ...T.S.bank };
    redMove(T.S, T.now + 7000);
    assert.equal(T.S.bank.R, bank.R - 7000);
    expire(T.S, now = T.S.deadline);
    assert.equal(act(T.S, 'h', { type: 'undo' }, { now: now + 4000 }), null);
    assert.deepEqual(T.S.bank, bank);
    assert.deepEqual(T.S.bankFrom, { R: now + 4000, B: null }, 'Red’s bank runs again from now');
    const U = practice({ timer: 30 });
    redMove(U.S, U.now + 1000);
    expire(U.S, now = U.S.deadline);
    assert.equal(act(U.S, 'h', { type: 'undo' }, { now: now + 9000 }), null);
    assert.equal(U.S.turnEnds, now + 9000 + 30000, 'a full turn again');
  });

  test('a card the clock discarded is one move: one Undo takes back just it and the bot’s reply', () => {
    for (const settings of [{ timer: 30 }, { bank: 180 }]) {
      const { S, now: t0 } = practice(settings);
      redMove(S, t0 + 1000);
      let now = S.deadline;
      expire(S, now); // the bot replies
      assert.equal(S.turn, 'R');
      const before = game(S);
      expire(S, S.deadline); // Red's clock runs out (a turn timer, or the bank and its grace)
      assert.deepEqual([S.last.late, S.turn], [true, 'B'], `${Object.keys(settings)[0]}: the clock discarded for Red`);
      expire(S, now = S.deadline); // the bot replies
      assert.equal(S.turn, 'R');
      assert.equal(act(S, 'h', { type: 'undo' }, { now: now + 100 }), null);
      assert.deepEqual(game(S), before, 'one Undo: the discard and the bot’s reply, not Red’s move before');
      assert.equal(S.undo.length, 1, 'that move can still be taken back');
    }
  });

  test('only against the practice bot, during the game, for the player', () => {
    const S = opened();
    autoMove(S);
    refused(S, 'h', { type: 'undo' });
    refused(S, 'b', { type: 'undo' });
    const { S: P, now } = practice();
    redMove(P, now + 1000);
    addPlayer(P, 'w', 'Cy');
    refused(P, 'w', { type: 'undo' });
    assert.equal(viewFor(P, 'w').mayUndo, false);
    finishGame(P, 'h', now);
    refused(P, 'h', { type: 'undo' });
    assert.deepEqual(P.undo, [], 'nothing kept once the game is over');
  });
});

describe('the time bank', () => {
  /** A game with a time bank of `secs` each, started at t0; Red opens with the 5♥ at tR, Black the 9♠ at tB. */
  function banked(secs, t0, tR, tB) {
    const S = lobby();
    ok(S, 'h', { type: 'settings', bank: secs });
    act(S, 'h', { type: 'start' }, { now: t0 });
    for (const [seat, card] of [['R', '5h'], ['B', '9s']]) {
      const deck = S.decks[seat].concat(S.hands[seat]).filter((c) => c !== card);
      S.hands[seat] = [card, deck.pop(), deck.pop()];
      S.decks[seat] = deck;
    }
    assert.equal(act(S, 'h', { type: 'open', card: '5h' }, { now: tR }), null);
    assert.equal(act(S, 'b', { type: 'open', card: '9s' }, { now: tB }), null);
    return S;
  }

  test('the host picks a time bank or a turn timer, not both', () => {
    const S = lobby();
    refused(S, 'h', { type: 'settings', bank: 240 });
    refused(S, 'h', { type: 'settings', bank: 300, timer: 30 });
    ok(S, 'h', { type: 'settings', timer: 30 });
    ok(S, 'h', { type: 'settings', bank: 300 });
    assert.deepEqual([S.settings.bank, S.settings.timer], [300, 0]);
    ok(S, 'h', { type: 'settings', timer: 60 });
    assert.deepEqual([S.settings.bank, S.settings.timer], [0, 60]);
  });

  test('each bank runs only while it’s that player’s move, opening cards included', () => {
    const t0 = 1_000_000;
    const S = banked(180, t0, t0 + 4000, t0 + 10000);
    assert.deepEqual(S.bank, { R: 176000, B: 170000 }, 'each spent their own time on the opening card');
    assert.deepEqual([S.turn, S.bankFrom.R, S.bankFrom.B], ['R', t0 + 10000, null]);
    assert.equal(S.deadline, t0 + 10000 + 176000 + BANK_GRACE);
    assert.deepEqual(viewFor(S, 'w', t0 + 15000).banks, { R: { ms: 171000, due: 171000 + BANK_GRACE }, B: { ms: 170000, due: null } });
    assert.equal(viewFor(S, 'b', t0 + 15000).nudgeTo, null, 'the bank keeps the game moving: no nudges');
    assert.equal(act(S, 'h', { type: 'discard', card: S.hands.R[0] }, { now: t0 + 15000 }), null);
    assert.deepEqual([S.bank.R, S.bankFrom.R, S.bankFrom.B], [171000, null, t0 + 15000]);
  });

  test('an empty bank leaves the grace for each move; past it, the lowest card is discarded', () => {
    const t0 = 1_000_000;
    const S = banked(180, t0, t0, t0);
    const due = t0 + 180000 + BANK_GRACE;
    assert.equal(S.deadline, due);
    assert.equal(viewFor(S, 'h', t0 + 185000).banks.R.ms, 0, 'empty, in the grace');
    const low = S.hands.R.slice().sort((a, b) => rankOf(a) - rankOf(b))[0];
    assert.equal(expire(S, due - 1), false);
    assert.equal(expire(S, due), true);
    assert.deepEqual([S.last.card, S.last.late, S.bank.R, S.turn], [low, true, 0, 'B']);
    assert.equal(act(S, 'b', { type: 'discard', card: S.hands.B[0] }, { now: due + 2000 }), null);
    assert.equal(S.deadline, due + 2000 + BANK_GRACE, 'the next move: the grace only');
  });

  test('banks keep what they had through a hand-off and a closed room', () => {
    const t0 = 1_000_000;
    const S = banked(300, t0, t0, t0);
    const left = viewFor(S, 'h', t0 + 20000).banks;
    shiftClock(S, 60000); // the room was closed for a minute
    assert.deepEqual(viewFor(S, 'h', t0 + 80000).banks, left);
    assert.equal(S.deadline, t0 + 60000 + 300000 + BANK_GRACE);
    const T = normalizeState(JSON.parse(JSON.stringify(S)));
    assert.deepEqual([T.bank, T.bankFrom], [S.bank, S.bankFrom], 'and a reload');
  });

  test('a game saved before time banks, plans, the daily deal and winner stays on loads without them', () => {
    const S = lobby();
    ok(S, 'h', { type: 'start' });
    for (const k of ['bank', 'bankFrom', 'plans', 'planGone', 'undo', 'daily', 'line', 'streak']) delete S[k];
    delete S.settings.bank;
    delete S.settings.stayOn;
    const T = normalizeState(JSON.parse(JSON.stringify(S)));
    assert.deepEqual([T.bank, T.bankFrom, T.plans, T.planGone, T.undo, T.daily, T.line, T.streak], [{ R: 0, B: 0 }, { R: null, B: null }, {}, {}, [], null, [], { id: null, n: 0 }]);
    assert.deepEqual([T.settings.bank, T.settings.stayOn], [0, false]);
    while (T.phase === 'opening') for (const [id, seat] of [['h', 'R'], ['b', 'B']]) if (T.phase === 'opening' && !T.opening.picks[seat]) act(T, id, { type: 'open', card: T.hands[seat][0], col: openingCols(T.board, seat, T.opening.round)[0] });
    autoMove(T);
    assert.equal(viewFor(T, 'h').banks, null);
  });
});

describe('planning your next move', () => {
  // Red's 5 and 9 in the middle column from Red's home row; Black's 9 and 4 from Black's. Black can reach the
  // middle space (12), and so can Red.
  const BOARD = [['R', 22, '5h'], ['R', 17, '9h'], ['B', 2, '9s'], ['B', 7, '4s']];
  function planning() {
    const S = position(['13h', '2h', '3d'], BOARD);
    S.decks.B = S.decks.B.concat(S.hands.B).filter((c) => !['6s', '8s', '3s', '9s', '4s'].includes(c));
    S.hands.B = ['6s', '8s', '3s'];
    addPlayer(S, 'x', 'Di');
    return S;
  }

  test('a move planned during the other player’s turn is made as yours starts, and nobody else sees the plan', () => {
    const S = planning();
    refused(S, 'h', { type: 'plan', card: '2h', cell: 12 }); // Red's turn: Red plays instead
    refused(S, 'b', { type: 'plan', card: '3s', cell: 17 }); // a 3 can't beat a 9
    refused(S, 'b', { type: 'plan', card: '5s', cell: 12 }); // not in hand
    refused(S, 'w', { type: 'plan', card: '6s', cell: 12 }); // watching
    ok(S, 'b', { type: 'plan', card: '6s', cell: 12 });
    assert.deepEqual(viewFor(S, 'b').plan, { card: '6s', cell: 12 });
    for (const id of ['h', 'w']) {
      assert.equal(viewFor(S, id).plan, null);
      assert.ok(!JSON.stringify(viewFor(S, id)).includes('"6s"'), `${id} can’t see it`);
    }
    ok(S, 'h', { type: 'discard', card: '3d' });
    assert.equal(S.turn, 'R', 'Black’s planned move was made at once');
    const m = S.history[S.history.length - 1];
    assert.deepEqual([m.seat, m.card, m.cell, m.planned, !!m.rate], ['B', '6s', 12, true, true]);
    assert.equal(viewFor(S, 'b').plan, null);
  });

  test('a plan the other player’s move rules out is dropped, with a note for its player until they move', () => {
    const S = planning();
    ok(S, 'b', { type: 'plan', card: '6s', cell: 12 });
    ok(S, 'h', { type: 'play', card: '13h', cell: 12 }); // the king takes the space first
    assert.deepEqual([S.turn, S.board[12].card], ['B', '13h']);
    assert.deepEqual(viewFor(S, 'b').planGone, { card: '6s', cell: 12 });
    assert.equal(viewFor(S, 'h').planGone, null);
    ok(S, 'b', { type: 'discard', card: '3s' });
    assert.equal(viewFor(S, 'b').planGone, null);
  });

  test('a plan waits while a draw is offered to its player: their answer plays it, and accepting ends the game', () => {
    const S = planning();
    ok(S, 'b', { type: 'plan', card: '6s', cell: 12 });
    ok(S, 'h', { type: 'draw' });
    ok(S, 'h', { type: 'discard', card: '3d' });
    assert.deepEqual([S.turn, S.board[12], S.drawOffer.declined], ['B', null, false], 'not played: Bo hasn’t answered');
    assert.deepEqual(viewFor(S, 'b').plan, { card: '6s', cell: 12 }, 'Bo still sees the plan');
    ok(S, 'b', { type: 'draw', accept: false });
    assert.deepEqual([S.turn, S.board[12].card, S.history[S.history.length - 1].planned], ['R', '6s', true], 'turned down: the plan is made');
    assert.equal(S.drawOffer.declined, true, 'and the answer shows until the next move');
    ok(S, 'h', { type: 'discard', card: S.hands.R[0] });
    assert.equal(S.drawOffer, null);
    // accepting instead ends the game; playing something else instead drops the plan, and turns the offer down
    const T = planning();
    ok(T, 'b', { type: 'plan', card: '6s', cell: 12 });
    ok(T, 'h', { type: 'draw' });
    ok(T, 'h', { type: 'discard', card: '3d' });
    ok(T, 'b', { type: 'draw', accept: true });
    assert.deepEqual([T.phase, T.winner, T.plans], ['over', 'draw', {}]);
    const U = planning();
    ok(U, 'b', { type: 'plan', card: '6s', cell: 12 });
    ok(U, 'h', { type: 'draw' });
    ok(U, 'h', { type: 'discard', card: '3d' });
    ok(U, 'b', { type: 'discard', card: '3s' });
    assert.deepEqual([U.drawOffer.declined, U.plans, U.board[12]], [true, {}, null]);
  });

  test('a plan can be dropped, and goes when someone else takes over the seat', () => {
    const S = planning();
    ok(S, 'b', { type: 'plan', card: '6s', cell: 12 });
    ok(S, 'b', { type: 'plan', card: null });
    assert.equal(viewFor(S, 'b').plan, null);
    ok(S, 'b', { type: 'plan', card: '8s', cell: 12 });
    S.players.b.online = false;
    S.players.b.offlineAt = 0; // left
    ok(S, 'w', { type: 'seat', seat: 'B' });
    assert.deepEqual(S.plans, {});
    ok(S, 'h', { type: 'discard', card: '3d' });
    assert.equal(S.turn, 'B', 'nothing played for Cy');
  });

  test('against the bot, a plan made during its turn is played as soon as it has moved', () => {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Ana');
    ok(S, 'h', { type: 'bot', seat: 'B' });
    let now = 1_000_000;
    act(S, 'h', { type: 'start' }, { now });
    let planned = 0;
    for (let i = 0; i < 300 && S.phase !== 'over'; i++) {
      now += BOT_DELAY;
      if (S.phase === 'opening' && !S.opening.picks.R) act(S, 'h', { type: 'open', card: S.hands.R[0], col: openingCols(S.board, 'R', S.opening.round)[0] }, { now });
      else if (S.phase === 'play' && S.turn === 'R') act(S, 'h', { type: 'discard', card: S.hands.R[0] }, { now });
      else if (S.phase === 'play' && !S.plans.h) {
        const card = S.hands.R.find((c) => legalCells(S.board, 'R', rankOf(c)).length);
        if (card) assert.equal(act(S, 'h', { type: 'plan', card, cell: legalCells(S.board, 'R', rankOf(card))[0] }, { now }), null);
        expire(S, now += BOT_DELAY);
        if (S.history.some((m) => m.planned && m.n === S.moves)) planned++;
      } else expire(S, now);
    }
    assert.ok(planned > 3, `planned moves made: ${planned}`);
    assert.ok(S.history.filter((m) => m.planned).every((m) => m.seat === 'R'), 'the bot never plans');
  });
});

describe('partners', () => {
  /** Four at the table with partners on: Host and Cy on Red, Bo and Di on Black, Ed watching. */
  function foursome() {
    const S = newGame('ABCDE', 'h');
    for (const [id, name] of [['h', 'Host'], ['b', 'Bo'], ['c', 'Cy'], ['d', 'Di'], ['e', 'Ed']]) addPlayer(S, id, name);
    ok(S, 'h', { type: 'settings', partners: true });
    return S;
  }
  const places = (S) => Object.fromEntries(SPOTS.map((s) => [s, seated(S, s)]));

  /**
   * Deals to four, then sets the hands so the opening is predictable: Red 1 opens with `r`, Black 1 with `b`
   * (each partner keeps three cards of their own), and both are placed.
   */
  function dealt(r = '5h', b = '9s', S = foursome(), now = 1_000_000) {
    assert.equal(act(S, 'h', { type: 'start' }, { now }), null);
    for (const [c, card] of [['R', r], ['B', b]]) {
      const all = S.decks[c].concat(S.hands[c], S.hands[c + '2']).filter((x) => x !== card);
      S.hands[c] = [card, all.pop(), all.pop()];
      S.hands[c + '2'] = [all.pop(), all.pop(), all.pop()];
      S.decks[c] = all;
    }
    for (const [c, card] of [['R', r], ['B', b]]) assert.equal(act(S, seated(S, c), { type: 'open', card }, { now }), null);
    return S;
  }

  /** Plays the game out: the `winner` color's players make their first legal move, the other side only discards. Bots move on the host's clock. */
  function playOut(S, winner = null, now = 1_000_000) {
    for (let step = 0; step < 400 && S.phase !== 'over'; step++) {
      now += BOT_DELAY;
      if (S.deadline && now >= S.deadline && S.botAt) {
        expire(S, now);
        continue;
      }
      if (S.phase === 'opening') {
        for (const c of SEATS) {
          const id = seated(S, c);
          if (S.phase === 'opening' && !S.opening.picks[c] && S.hands[c].length && !S.players[id].bot) {
            assert.equal(act(S, id, { type: 'open', card: S.hands[c][0], col: openingCols(S.board, c, S.opening.round)[0] }, { now }), null);
          }
        }
      } else if (S.phase === 'play') {
        const spot = S.turn, id = seated(S, spot), c = colorOf(spot);
        if (S.players[id].bot) continue;
        const card = c === winner && S.hands[spot].find((x) => legalCells(S.board, c, rankOf(x), S.settings.rules).length);
        const a = card ? { type: 'play', card, cell: legalCells(S.board, c, rankOf(card), S.settings.rules)[0] } : { type: 'discard', card: S.hands[spot][0] };
        assert.equal(act(S, id, a, { now }), null);
      }
    }
    assert.equal(S.phase, 'over');
    return now;
  }

  test('the host turns partners on between games: the next two people sit as Red 2 and Black 2, and off again they watch', () => {
    const S = newGame('ABCDE', 'h');
    for (const [id, name] of [['h', 'Host'], ['b', 'Bo'], ['c', 'Cy']]) addPlayer(S, id, name);
    refused(S, 'b', { type: 'settings', partners: true });
    refused(S, 'h', { type: 'settings', partners: 'yes' });
    refused(S, 'c', { type: 'seat', seat: 'R2' }); // no such seat with two players
    ok(S, 'h', { type: 'settings', partners: true });
    assert.deepEqual(places(S), { R: 'h', B: 'b', R2: 'c', B2: null });
    addPlayer(S, 'd', 'Di');
    addPlayer(S, 'e', 'Ed');
    assert.deepEqual(places(S), { R: 'h', B: 'b', R2: 'c', B2: 'd' }, 'a newcomer takes the free seat');
    assert.equal(S.players.e.seat, null);
    assert.equal(act(S, 'h', { type: 'start' }), null);
    assert.deepEqual(SPOTS.map((s) => S.hands[s].length), [3, 3, 3, 3]);
    assert.deepEqual([S.decks.R.length, S.decks.B.length], [20, 20], 'each color’s half deck, shared by its two players');
    const held = SPOTS.flatMap((s) => S.hands[s]);
    assert.equal(new Set(held).size, 12);
    for (const s of SPOTS) assert.ok(S.hands[s].every((c) => deckFor(colorOf(s)).includes(c)), `${s} holds its color’s cards`);
    ok(S, 'h', { type: 'reset' });
    refused(S, 'h', { type: 'bot', seat: 'B2' }); // Di is online there
    ok(S, 'd', { type: 'seat', seat: null });
    ok(S, 'h', { type: 'bot', seat: 'B2' });
    assert.equal(seated(S, 'B2'), BOT_ID);
    ok(S, 'h', { type: 'settings', partners: false });
    assert.deepEqual(places(S), { R: 'h', B: 'b', R2: null, B2: null });
    assert.equal(S.players.c.seat, null, 'Red 2 watches');
    assert.ok(!S.players[BOT_ID], 'the bot in Black 2 goes');
  });

  test('a game needs all four seats filled, and the host can swap colors or change partners', () => {
    const S = foursome();
    ok(S, 'd', { type: 'seat', seat: null });
    assert.match(act(S, 'h', { type: 'start' }), /Black 2 needs a player online/);
    ok(S, 'd', { type: 'seat', seat: 'B2' });
    refused(S, 'c', { type: 'swap' });
    ok(S, 'h', { type: 'swap' });
    assert.deepEqual(places(S), { R: 'b', B: 'h', R2: 'd', B2: 'c' }, 'partners stay together, in their places');
    ok(S, 'h', { type: 'swap' });
    // Red 1 keeps their seat, and each press gives them the next of the other three as a partner
    const partners = [];
    for (let i = 0; i < 3; i++) {
      ok(S, 'h', { type: 'swap', partners: true });
      partners.push(seated(S, 'R2'));
      assert.equal(seated(S, 'R'), 'h');
    }
    assert.deepEqual(partners, ['b', 'd', 'c']);
    ok(S, 'h', { type: 'settings', partners: false });
    refused(S, 'h', { type: 'swap', partners: true });
  });

  test('only each color’s first partner places an opening card; nobody sees anyone else’s', () => {
    const S = foursome();
    ok(S, 'h', { type: 'start' });
    assert.match(act(S, 'c', { type: 'open', card: S.hands.R2[0] }), /Your partner places/);
    const card = S.hands.R[0];
    ok(S, 'h', { type: 'open', card });
    for (const id of ['b', 'c', 'd', 'e']) {
      const v = viewFor(S, id);
      assert.equal(v.opening.mine, null);
      assert.ok(!JSON.stringify(v).includes(`"${card}"`), `${id} can’t see Red’s opening card, a partner included`);
    }
    assert.deepEqual(viewFor(S, 'c').opening.cols, [], 'Red 2 has nowhere to place one');
    assert.equal(viewFor(S, 'h').opening.mine, card);
  });

  test('play starts with the lower card’s second partner, then turns go round the table, the colors taking turns', () => {
    const S = dealt('5h', '9s');
    assert.deepEqual([S.phase, S.order, S.turn], ['play', ['R2', 'B2', 'R', 'B'], 'R2']);
    const v = viewFor(S, 'e');
    assert.deepEqual([v.turn, v.turnAt, v.upNext, v.order], ['R', 'R2', 'B2', ['R2', 'B2', 'R', 'B']]);
    assert.equal(act(S, 'h', { type: 'discard', card: S.hands.R[0] }), 'It’s not your turn.', 'not Red 1’s turn, though Red’s');
    const seen = [];
    for (let i = 0; i < 8; i++) {
      seen.push(S.turn);
      ok(S, seated(S, S.turn), { type: 'discard', card: S.hands[S.turn][0] });
    }
    assert.deepEqual(seen, ['R2', 'B2', 'R', 'B', 'R2', 'B2', 'R', 'B']);
    for (const s of SPOTS) assert.equal(S.hands[s].length, 3, `${s} drew back up from its color’s deck`);
    const T = dealt('9h', '5s');
    assert.deepEqual([T.order, T.turn], [['B2', 'R2', 'B', 'R'], 'B2'], 'Black’s lower card: Black 2 starts');
  });

  test('nobody sees another player’s hand, plan or discard, their partner’s included', () => {
    const S = dealt();
    ok(S, 'c', { type: 'discard', card: S.hands.R2[0] }); // Cy, Red 2, throws one away
    const thrown = S.history[S.history.length - 1];
    assert.deepEqual([thrown.seat, thrown.at], ['R', 'R2']);
    const card = S.hands.R2.find((x) => legalCells(S.board, 'R', rankOf(x)).length);
    if (card) ok(S, 'c', { type: 'plan', card, cell: legalCells(S.board, 'R', rankOf(card))[0] }); // and plans during the others' turns
    for (const id of ['h', 'b', 'c', 'd', 'e']) {
      const v = viewFor(S, id);
      const spot = SPOTS.find((s) => seated(S, s) === id) ?? null;
      assert.equal(v.mySpot, spot);
      assert.deepEqual(v.hand, spot ? S.hands[spot] : null);
      const text = JSON.stringify(v);
      for (const s of SPOTS) if (s !== spot) for (const x of S.hands[s]) assert.ok(!text.includes(`"${x}"`), `${id} can’t see ${s}’s ${x}`);
      assert.equal(v.last.card, id === 'c' ? thrown.card : null, `${id} sees the discard only if it was theirs`);
      assert.deepEqual(v.holds, { R: 3, B: 3, R2: 3, B2: 3 }, 'how many cards each holds is no secret');
      if (id !== 'c') assert.equal(v.plan, null);
    }
    assert.equal(viewFor(S, 'd').counts.R.held, 6, 'a color’s count is both hands');
  });

  test('a player out of cards is skipped while their partner plays on, and the game ends when both colors are out', () => {
    const S = dealt(); // Red 2 to play
    S.decks.R = [];
    S.hands.R = []; // Red 1 has run out
    ok(S, 'c', { type: 'discard', card: S.hands.R2[0] });
    assert.equal(S.turn, 'B2');
    assert.equal(viewFor(S, 'e').upNext, 'B', 'Red 1 is skipped');
    ok(S, 'd', { type: 'discard', card: S.hands.B2[0] });
    assert.equal(S.turn, 'B');
    S.decks.B = [];
    S.hands.B2 = [];
    S.hands.B = S.hands.B.slice(0, 1);
    S.hands.R2 = S.hands.R2.slice(0, 1);
    ok(S, 'b', { type: 'discard', card: S.hands.B[0] }); // Black is out
    assert.equal(S.turn, 'R2');
    ok(S, 'c', { type: 'discard', card: S.hands.R2[0] });
    assert.equal(S.phase, 'over');
    assert.deepEqual(Object.keys(S.final).sort(), ['B', 'B2', 'R', 'R2', 'names']);
    assert.deepEqual(S.final.names, { R: 'Host', B: 'Bo', R2: 'Cy', B2: 'Di' });
  });

  test('spaces count by color, and both partners get the win on the scoreboard', () => {
    const S = dealt();
    playOut(S, 'R');
    assert.equal(S.winner, 'R');
    assert.match(S.reason, /^Red holds \d+ spaces to Black’s \d+\.$/);
    const st = S.stats.players;
    assert.deepEqual(['h', 'c', 'b', 'd'].map((id) => [st[id].played, st[id].won]), [[1, 1], [1, 1], [1, 0], [1, 0]]);
    assert.equal(st.h.spaces, st.c.spaces);
    // each player's own accuracy row, and only the player who made a move sees what would have been better
    const T = viewFor(S, 'h').tally;
    assert.deepEqual(Object.keys(T).sort(), ['B', 'B2', 'R', 'R2']);
    for (const id of ['h', 'c']) {
      for (const [i, m] of viewFor(S, id).history.entries()) if (m.better) assert.equal(S.history[i].rate.by, id, `${id} sees only their own better moves`);
    }
  });

  test('a draw offer or a resignation from either partner is for both, and either of the other side can answer', () => {
    const S = dealt(); // Red 2 to play
    ok(S, 'c', { type: 'draw' });
    assert.deepEqual(viewFor(S, 'd').drawOffer, { seat: 'R', declined: false, by: 'c' });
    assert.equal(act(S, 'h', { type: 'draw' }), 'Your partner has offered a draw: waiting for an answer.');
    refused(S, 'h', { type: 'draw', accept: true });
    ok(S, 'b', { type: 'draw', accept: true });
    assert.deepEqual([S.winner, S.how, S.reason], ['draw', 'agreed', 'Both sides agreed to a draw.']);
    const T = dealt();
    ok(T, 'd', { type: 'resign' });
    assert.deepEqual([T.winner, T.reason], ['R', 'Di resigned for Black.']);
    assert.deepEqual(['b', 'd'].map((id) => T.stats.players[id].won), [0, 0]);
  });

  test('the bot answers a draw offer only when both of the other side are bots', () => {
    const S = foursome();
    ok(S, 'b', { type: 'seat', seat: null });
    ok(S, 'h', { type: 'bot', seat: 'B' }); // Black: the bot and Di
    const T = dealt('5h', '9s', S);
    ok(T, 'c', { type: 'draw' });
    assert.equal(T.drawOffer.declined, false, 'Di answers for Black');
  });

  test('a bot’s move leaves a draw offer to its side standing: its person partner answers', () => {
    const S = foursome();
    ok(S, 'd', { type: 'seat', seat: null });
    ok(S, 'h', { type: 'bot', seat: 'B2' }); // Black: Bo, and the bot as Black 2, who moves next
    let now = 1_000_000;
    const T = dealt('5h', '9s', S, now);
    assert.equal(act(T, 'c', { type: 'draw' }, { now }), null);
    assert.equal(T.drawOffer.declined, false, 'Bo answers for Black');
    assert.equal(act(T, 'c', { type: 'discard', card: T.hands.R2[0] }, { now }), null);
    assert.equal(T.turn, 'B2');
    expire(T, now = T.deadline);
    assert.deepEqual([T.turn, T.last.at, T.last.bot, T.drawOffer.declined], ['R', 'B2', true, false], 'the bot moved, and the offer stands');
    assert.equal(act(T, 'h', { type: 'discard', card: T.hands.R[0] }, { now }), null);
    assert.equal(act(T, 'b', { type: 'draw', accept: true }, { now }), null);
    assert.deepEqual([T.winner, T.how], ['draw', 'agreed']);
  });

  test('a plan is dropped if a partner plays on that space first; one meant to cover your own card is made', () => {
    const setUp = () => {
      const T = dealt(); // Red 2 (Cy) to play, then Black 2 (Di), Red 1 (Host) and Black 1 (Bo)
      const mine = ['13h', '2h', '3h'], cys = ['7h', '4h', '6h'];
      T.decks.R = T.decks.R.concat(T.hands.R, T.hands.R2).filter((c) => !mine.includes(c) && !cys.includes(c) && c !== '5h');
      Object.assign(T.hands, { R: mine, R2: cys });
      return T;
    };
    const T = setUp();
    ok(T, 'h', { type: 'plan', card: '13h', cell: 17 }); // the empty space above Red's 5
    ok(T, 'c', { type: 'play', card: '7h', cell: 17 }); // Cy plays there first
    ok(T, 'd', { type: 'discard', card: T.hands.B2[0] });
    assert.deepEqual([T.turn, T.board[17].card, T.plans], ['R', '7h', {}], 'the king doesn’t cover Cy’s 7');
    assert.deepEqual(viewFor(T, 'h').planGone, { card: '13h', cell: 17 });
    const U = setUp();
    ok(U, 'h', { type: 'plan', card: '13h', cell: 22 }); // on Red's own 5, meaning to
    ok(U, 'c', { type: 'discard', card: '4h' });
    ok(U, 'd', { type: 'discard', card: U.hands.B2[0] });
    assert.deepEqual([U.turn, U.board[22].card, U.history[U.history.length - 1].planned], ['B', '13h', true]);
  });

  test('turning partners off, or splitting the pair, ends their run of wins', () => {
    const S = foursome();
    ok(S, 'h', { type: 'settings', stayOn: true });
    ok(S, 'h', { type: 'start' });
    playOut(S, 'R');
    assert.deepEqual(S.streak, { id: 'h', n: 1, mate: 'c' });
    ok(S, 'h', { type: 'settings', partners: false });
    assert.deepEqual([S.streak, viewFor(S, 'h').streak], [{ id: null, n: 0 }, null]);
    const T = foursome();
    ok(T, 'h', { type: 'settings', stayOn: true });
    ok(T, 'h', { type: 'start' });
    playOut(T, 'R');
    ok(T, 'h', { type: 'swap' });
    assert.deepEqual(T.streak, { id: 'h', n: 1, mate: 'c' }, 'swapping colors keeps the pair together');
    ok(T, 'h', { type: 'swap', partners: true });
    assert.deepEqual(T.streak, { id: null, n: 0 }, 'new partners: a new run');
  });

  test('each of the four has their own time bank, running only on their own turn', () => {
    const S = foursome();
    ok(S, 'h', { type: 'settings', bank: 180 });
    const now = 1_004_000;
    const T = dealt('5h', '9s', S, now - 4000);
    assert.deepEqual(Object.keys(T.bank).sort(), ['B', 'B2', 'R', 'R2']);
    assert.deepEqual(Object.entries(T.bankFrom).filter(([, v]) => v != null).map(([k]) => k), ['R2'], 'Red 2’s turn: only their bank runs');
    assert.equal(act(T, 'c', { type: 'discard', card: T.hands.R2[0] }, { now }), null);
    assert.equal(T.bank.R2, 176000);
    assert.equal(T.bankFrom.B2, now);
    const v = viewFor(T, 'd', now + 1000);
    assert.deepEqual([v.banks.B2.ms, v.banks.R2.ms, v.banks.R.due], [179000, 176000, null]);
    shiftClock(T, 500);
    assert.equal(T.bankFrom.B2, now + 500, 'a hand-off moves the running bank onto the new host’s clock');
  });

  test('a match belongs to two pairs: colors swap each game, and new partners start a new match', () => {
    const S = foursome();
    ok(S, 'h', { type: 'settings', bestOf: 3 });
    ok(S, 'h', { type: 'start' });
    assert.deepEqual([S.match.ids, S.match.mates], [['h', 'b'], { h: 'c', b: 'd' }]);
    playOut(S, 'R');
    assert.deepEqual([S.match.wins, S.match.games, S.match.last], [{ h: 1, b: 0 }, 1, { R: 'h', B: 'b' }]);
    assert.deepEqual(viewFor(S, 'e').match.who, [{ id: 'h', name: 'Host', won: 1, mate: 'c', mateName: 'Cy' }, { id: 'b', name: 'Bo', won: 0, mate: 'd', mateName: 'Di' }]);
    ok(S, 'h', { type: 'start' });
    assert.deepEqual(places(S), { R: 'b', B: 'h', R2: 'd', B2: 'c' }, 'the pairs swap colors, each partner in their place');
    playOut(S, 'B');
    assert.deepEqual([S.match.wins.h, S.match.champ], [2, 'h'], 'Host and Cy win the match');
    ok(S, 'h', { type: 'reset' });
    ok(S, 'h', { type: 'swap', partners: true });
    ok(S, 'h', { type: 'start' });
    assert.deepEqual([S.match.games, S.match.mates[seated(S, 'R')]], [0, seated(S, 'R2')], 'new partners: a new match');
    refused(S, 'h', { type: 'settings', partners: false }); // mid-game
  });

  test('changing the number of players part way through a match asks to end it first', () => {
    const S = foursome();
    ok(S, 'h', { type: 'settings', bestOf: 3 });
    ok(S, 'h', { type: 'start' });
    playOut(S, 'R');
    assert.match(act(S, 'h', { type: 'settings', partners: false }), /A match is under way/);
    ok(S, 'h', { type: 'settings', partners: false, endMatch: true });
    assert.equal(S.match, null);
  });

  test('winner stays on: the losing pair’s seats go to the next two in line, and a run of wins is the pair’s', () => {
    const S = foursome();
    addPlayer(S, 'f', 'Flo');
    ok(S, 'h', { type: 'settings', stayOn: true });
    ok(S, 'e', { type: 'line' });
    ok(S, 'f', { type: 'line' });
    ok(S, 'h', { type: 'start' });
    playOut(S, 'R');
    assert.deepEqual(places(S), { R: 'h', B: 'e', R2: 'c', B2: 'f' });
    assert.deepEqual(S.line, ['b', 'd'], 'the losers go to the back of the line');
    assert.deepEqual(viewFor(S, 'b').streak, { id: 'h', n: 1, mate: 'c' });
    ok(S, 'h', { type: 'start' });
    playOut(S, 'R');
    assert.deepEqual([places(S).B, places(S).B2, S.streak.n], ['b', 'd', 2]);
    // with one waiting, they take the first partner's seat and the second partner stays on
    ok(S, 'f', { type: 'line', join: false });
    ok(S, 'h', { type: 'start' });
    playOut(S, 'B');
    assert.deepEqual(places(S), { R: 'e', B: 'b', R2: 'c', B2: 'd' });
    assert.deepEqual([S.streak.id, S.streak.mate, S.streak.n], ['b', 'd', 1]);
  });

  test('winner stays on: a pair’s run of three, ended by the next pair, is noted with both names', () => {
    const S = foursome();
    addPlayer(S, 'f', 'Flo');
    ok(S, 'h', { type: 'settings', stayOn: true });
    ok(S, 'e', { type: 'line' });
    ok(S, 'f', { type: 'line' });
    for (let i = 0; i < 3; i++) {
      ok(S, 'h', { type: 'start' });
      playOut(S, 'R');
    }
    assert.deepEqual([S.streak, S.ended], [{ id: 'h', n: 3, mate: 'c' }, null]);
    assert.deepEqual([places(S).B, places(S).B2], ['e', 'f']);
    ok(S, 'h', { type: 'start' });
    playOut(S, 'B');
    assert.deepEqual(S.streak, { id: 'e', n: 1, mate: 'f' });
    assert.deepEqual(viewFor(S, 'b').ended, { n: 3, id: 'h', name: 'Host', mate: 'c', mateName: 'Cy' });
    // the night's longest run is the pair's, both named, and stays theirs
    assert.deepEqual(S.longest.games, { n: 3, id: 'h', name: 'Host', mate: 'c', mateName: 'Cy', live: false });
    for (const id of ['h', 'b', 'e']) assert.deepEqual(viewFor(S, id).longest, { n: 3, id: 'h', name: 'Host', mate: 'c', mateName: 'Cy' }, id);
  });

  test('winner stays on: wins with a bot partner are practice and start no run, and a run is its side’s, so someone new joining that side starts it again', () => {
    const S = foursome(); // Host and Cy on Red, Bo and Di on Black, Ed watching
    ok(S, 'h', { type: 'settings', stayOn: true });
    const redWins = () => {
      ok(S, 'h', { type: 'start' });
      ok(S, 'b', { type: 'resign' });
    };
    // the host and a bot partner win three: no run, and no longest run
    ok(S, 'c', { type: 'seat', seat: null });
    ok(S, 'h', { type: 'bot', seat: 'R2' });
    for (let i = 0; i < 3; i++) redWins();
    assert.deepEqual([S.winner, S.streak, S.longest.games, S.newRecord], ['R', { id: null, n: 0 }, null, null]);
    // Cy takes the bot's seat and they win: their first win together, which ends nobody's run
    ok(S, 'c', { type: 'seat', seat: 'R2' });
    redWins();
    assert.deepEqual([S.streak, S.ended], [{ id: 'h', n: 1, mate: 'c' }, null]);
    // a run the host won alone (their partner was removed part way through a game, say) is kept with a bot
    // partner, but starts again as a person joins their side: it was never the new pair's to go on with, nor
    // Bo and Di's to end by beating them
    ok(S, 'c', { type: 'seat', seat: null });
    ok(S, 'h', { type: 'bot', seat: 'R2' });
    S.streak = { id: 'h', n: 3 };
    ok(S, 'h', { type: 'settings', tiebreak: true });
    assert.deepEqual(viewFor(S, 'b').streak, { id: 'h', n: 3 });
    ok(S, 'c', { type: 'seat', seat: 'R2' });
    assert.deepEqual([S.streak, viewFor(S, 'b').streak, viewFor(S, 'd').streak], [{ id: null, n: 0 }, null, null]);
    redWins();
    assert.deepEqual([S.streak, S.ended], [{ id: 'h', n: 1, mate: 'c' }, null]);
    // a loss with a bot partner still ends a run: Bo and a bot end the host and Cy's, and hold nothing themselves
    S.streak = { id: 'h', n: 3, mate: 'c' };
    ok(S, 'd', { type: 'seat', seat: null });
    ok(S, 'h', { type: 'bot', seat: 'B2' });
    ok(S, 'h', { type: 'start' });
    ok(S, 'h', { type: 'resign' });
    assert.deepEqual([S.winner, S.streak, S.ended], ['B', { id: null, n: 0 }, { n: 3, id: 'h', name: 'Host', mate: 'c', mateName: 'Cy' }]);
  });

  test('a bot can take any seat, playing from its own hand alone, and four bots play a game to the end', () => {
    const S = foursome();
    ok(S, 'c', { type: 'seat', seat: null });
    ok(S, 'h', { type: 'bot', seat: 'R2', level: 'hard' }); // a bot partner for the host
    ok(S, 'h', { type: 'start' });
    assert.equal(S.practice, true, 'a game with a bot is practice');
    const v = viewFor(S, BOT_ID);
    assert.deepEqual([v.mySpot, v.hand], ['R2', S.hands.R2]);
    playOut(S, 'R');
    assert.ok(S.history.some((m) => m.at === 'R2' && m.bot), 'the bot moved as Red 2');
    assert.equal(S.stats.games, 0, 'practice games don’t count');
    // four bots: everyone watches
    const T = newGame('ABCDE', 'h');
    addPlayer(T, 'h', 'Host');
    ok(T, 'h', { type: 'settings', partners: true });
    ok(T, 'h', { type: 'seat', seat: null });
    for (const s of SPOTS) ok(T, 'h', { type: 'bot', seat: s });
    assert.deepEqual(SPOTS.map((s) => T.players[seated(T, s)].bot), [true, true, true, true]);
    let now = 1_000_000;
    assert.equal(act(T, 'h', { type: 'start' }, { now }), null);
    for (let i = 0; i < 300 && T.phase !== 'over'; i++) expire(T, (now += BOT_DELAY));
    assert.equal(T.phase, 'over');
    const turns = T.history.filter((m) => m.kind !== 'open').map((m) => m.at);
    assert.deepEqual(turns.slice(0, 4), T.order, 'round the table in the order of turns');
  });

  test('Undo and the daily deal are for two players', () => {
    const S = foursome();
    ok(S, 'b', { type: 'seat', seat: null });
    ok(S, 'd', { type: 'seat', seat: null });
    ok(S, 'h', { type: 'bot', seat: 'B' });
    ok(S, 'h', { type: 'bot', seat: 'B2' });
    refused(S, 'h', { type: 'daily' });
    const T = dealt('5h', '9s', S);
    ok(T, 'c', { type: 'discard', card: T.hands.R2[0] });
    assert.equal(viewFor(T, 'c').mayUndo, false);
    assert.match(act(T, 'c', { type: 'undo' }), /can’t be taken back/);
    assert.deepEqual(T.undo, []);
  });

  test('someone watching can take over a partner who dropped out, with their hand, and a nudge goes to whoever’s turn it is', () => {
    let now = 1_000_000;
    const S = dealt('5h', '9s', foursome(), now);
    assert.equal(viewFor(S, 'b', now).nudgeTo, 'R2');
    assert.equal(typeof act(S, 'b', { type: 'nudge' }, { now }), 'string', 'too soon');
    now += NUDGE_AFTER;
    assert.equal(act(S, 'b', { type: 'nudge' }, { now }), null);
    S.players.c.online = false;
    S.players.c.offlineAt = now;
    const hand = S.hands.R2.slice();
    assert.match(act(S, 'e', { type: 'seat', seat: 'R2' }, { now: now + 1000 }), /only just dropped out/);
    assert.equal(act(S, 'e', { type: 'seat', seat: 'R2' }, { now: now + TAKEOVER_AFTER }), null);
    assert.deepEqual([seated(S, 'R2'), viewFor(S, 'e').hand], ['e', hand]);
    assert.equal(S.players.c.seat, null);
  });

  test('a two-player save from before partners loads as one, and a partners game survives a reload', () => {
    const S = lobby();
    ok(S, 'h', { type: 'start' });
    delete S.order;
    delete S.settings.partners;
    const T = normalizeState(JSON.parse(JSON.stringify(S)));
    assert.deepEqual([T.order, T.settings.partners, Object.keys(T.hands)], [null, false, ['R', 'B']]);
    const P = dealt();
    const Q = normalizeState(JSON.parse(JSON.stringify(P)));
    assert.deepEqual([Q.order, Q.turn, Q.players.c.slot, Q.hands.R2], [P.order, 'R2', 1, P.hands.R2]);
    ok(Q, 'c', { type: 'discard', card: Q.hands.R2[0] });
    assert.equal(Q.turn, 'B2');
  });
});
