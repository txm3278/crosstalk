// Tests for the night's standings (common/night.js): one table for the whole evening, kept by the host's
// page with the game, sent to everyone, kept across a reload and a hand-off, and carried to the next room;
// the best pair in it, and the names the host joins into one person. The networking runs on the stand-in
// for PeerJS, as in net.test.js.
import { resetNetwork } from '../testing/fake-peer.js'; // also a stand-in for the browser's storage
import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  addToNight, cleanStandings, cleanNight, mergeNights, standingsOf, ranked, gamesLine, ROWS_MAX, PAIRS_SHOWN, pairLine, joinNames, unjoinName,
} from '../night.js';
import { NIGHT_GAP } from '../records.js';
import { keysFor } from '../storage.js';
import * as outrank from '../../outrank/js/rules.js';

const tick = (ms) => {
  for (let i = 0; i < ms; i++) mock.timers.tick(1);
};
const token = (n) => 'token' + String(n).padStart(8, '0');
const HOUR = 3600 * 1000;

/** @param {number} n @param {Partial<import('../records.js').Result>} [extra] @returns {import('../records.js').Result} */
const result = (n, extra = {}) => ({
  game: 'outrank/', key: `ROOMA:${n}`, room: 'ROOMA', outcome: 'won', summary: '', players: ['Ana', 'Bo'], winners: ['Ana'], ...extra,
});

describe('the night’s standings, as a table', () => {
  test('each game counts once for everyone who played it, a win for whoever won, a draw for all when nobody did', () => {
    let n = addToNight(null, result(1), 1000);
    n = addToNight(n, result(2, { winners: ['Bo'] }), 2000);
    n = addToNight(n, result(3, { winners: [] }), 3000);
    n = addToNight(n, result(4, { game: 'crosstalk/', players: ['Ana', 'Bo', 'Cy', 'Di'], winners: ['Bo', 'Cy'] }), 4000);
    assert.deepEqual(n.games, { 'outrank/': 3, 'crosstalk/': 1 });
    assert.deepEqual(ranked(n.rows), [
      { name: 'Bo', played: 4, won: 2, drawn: 1 },
      { name: 'Ana', played: 4, won: 1, drawn: 1 },
      { name: 'Cy', played: 1, won: 1, drawn: 0 },
      { name: 'Di', played: 1, won: 0, drawn: 0 },
    ]);
    assert.equal(n.at, 4000);
    assert.equal(gamesLine(n.games, (g) => ({ 'outrank/': 'Outrank', 'crosstalk/': 'Crosstalk' })[g]), '4 games: Outrank 3, Crosstalk 1');
  });

  test('the same game noted again, a practice game, or half a result changes nothing', () => {
    const n = addToNight(null, result(1), 1000);
    assert.equal(addToNight(n, result(1, { winners: ['Bo'] }), 2000), null, 'counted already');
    assert.equal(addToNight(n, result(2, { practice: true }), 2000), null);
    assert.equal(addToNight(n, result(3, { summary: 'Red 13, Black 9 (practice)' }), 2000), null, 'older practice results say so in their summary');
    assert.equal(addToNight(n, /** @type {any} */ ({ key: 'x', players: ['Ana'] }), 2000), null);
    assert.equal(addToNight(n, result(4, { game: '../evil' }), 2000), null);
    assert.equal(addToNight(n, result(5, { players: ['  ', ''] }), 2000), null);
  });

  test('one row per person whatever the case, under the name they have now; results from before winners count as played', () => {
    let n = addToNight(null, result(1, { players: ['ana', 'Bo'], winners: ['ana'] }), 1000);
    n = addToNight(n, result(2, { players: ['Ana ', 'Bo'], winners: undefined }), 2000);
    assert.deepEqual(n.rows, [{ name: 'Ana', played: 2, won: 1, drawn: 0 }, { name: 'Bo', played: 2, won: 0, drawn: 0 }]);
  });

  test('a long break starts another night', () => {
    const n = addToNight(null, result(1), 1000);
    const next = addToNight(n, result(2), 1000 + NIGHT_GAP + 1);
    assert.deepEqual(next.games, { 'outrank/': 1 });
    assert.equal(next.rows[0].played, 1);
    assert.equal(cleanNight(n, 1000 + NIGHT_GAP + 1), null, 'kept, it’s dropped as another night’s');
  });

  test('a game that finished before tonight, noted again, doesn’t count as tonight’s first', () => {
    const now = 100 * HOUR;
    // Crosstalk notes a result again when its best-clue vote changes: here, a game from last night
    assert.equal(addToNight(null, result(1, { at: now - NIGHT_GAP - 1 }), now), null);
    const n = addToNight(null, result(2, { at: now - HOUR }), now);
    assert.deepEqual(n.games, { 'outrank/': 1 }, 'one from earlier this evening counts');
    assert.equal(addToNight(n, result(3, { at: now - NIGHT_GAP - 1 }), now), null);
  });

  test('two tables of the night merge game by game: each game once, none lost', () => {
    const a = addToNight(addToNight(null, result(1), 1000), result(2, { winners: ['Bo'] }), 2000);
    // the night went on in another room, from game 1, while this room's own table had game 2
    const b = addToNight(addToNight(null, result(1), 1000), result(3, { game: 'crosstalk/', players: ['Ana', 'Bo', 'Cy'], winners: ['Cy'] }), 3000);
    const both = mergeNights(a, b, 4000);
    assert.deepEqual(both.games, { 'outrank/': 2, 'crosstalk/': 1 });
    assert.deepEqual(ranked(both.rows), [
      { name: 'Cy', played: 1, won: 1, drawn: 0 },
      { name: 'Ana', played: 3, won: 1, drawn: 0 },
      { name: 'Bo', played: 3, won: 1, drawn: 0 },
    ]);
    assert.deepEqual(both.counted.map((g) => g.id), ['outrank/ROOMA:1', 'outrank/ROOMA:2', 'crosstalk/ROOMA:3'], 'in the order they were counted');
    assert.equal(both.at, 3000);
    assert.deepEqual(mergeNights(a, b, 4000), mergeNights(b, a, 4000), 'whichever way round');
    assert.deepEqual(mergeNights(a, null, 4000), a);
    assert.deepEqual(mergeNights(a, b, 2500 + NIGHT_GAP), b, 'another night’s table stays out');
    assert.equal(mergeNights(null, 'nonsense', 4000), null);
  });

  test('a table from elsewhere is cleaned: shapes, sizes and sums', () => {
    const bad = {
      games: JSON.parse('{ "outrank/": 2, "__proto__": 5, "../x": 1, "crosstalk/": -1, "quiz/": 1.5 }'),
      rows: [
        { name: '<b>a very long name that goes on</b>', played: 3, won: 9, drawn: 9 },
        { name: 'Bo', played: 2, won: 1, drawn: 0 },
        { name: 'bo', played: 5, won: 5, drawn: 0 },
        { name: '', played: 1, won: 0, drawn: 0 },
        { name: 'Cy', played: 0, won: 0, drawn: 0 },
        'nonsense', null,
      ],
    };
    assert.deepEqual(cleanStandings(bad), {
      games: { 'outrank/': 2 },
      rows: [{ name: '<b>a very long name ', played: 3, won: 3, drawn: 0 }, { name: 'Bo', played: 2, won: 1, drawn: 0 }],
      by: {},
    });
    assert.equal(cleanStandings('x'), null);
    assert.deepEqual(cleanStandings({ rows: Array.from({ length: ROWS_MAX + 10 }, (_, i) => ({ name: 'P' + i, played: 1 })) }).rows.length, ROWS_MAX);
    assert.equal(cleanNight({ games: {}, rows: [] }), null, 'without a time, it’s not a whole table');
  });

  test('a whole table from elsewhere keeps only whole games, each once, and its rows are worked out from them again', () => {
    const game = (n, extra = {}) => ({ id: `outrank/ROOMA:${n}`, game: 'outrank/', players: ['Ana', 'Bo'], winners: ['Ana'], at: 5000 + n, ...extra });
    const kept = cleanNight({
      at: 5000,
      games: { 'outrank/': 40 },
      rows: [{ name: 'Mallory', played: 40, won: 40, drawn: 0 }],
      counted: [
        game(1), game(1), 7, null, game(2, { game: '../x' }), game(3, { players: [' ', ''] }), game(4, { at: 'soon' }),
        game(5, { players: ['  Ana  ', 'Ana', 'x'.repeat(30)], winners: 'Ana' }),
      ],
    }, 6000);
    assert.deepEqual(kept.counted.map((g) => g.id), ['outrank/ROOMA:1', 'outrank/ROOMA:5']);
    assert.deepEqual(kept.counted[1].players, ['Ana', 'x'.repeat(20)]);
    assert.equal(kept.counted[1].winners, null, 'winners that aren’t a list: a game from before they were said');
    assert.deepEqual(kept.games, { 'outrank/': 2 });
    assert.deepEqual(kept.rows.map((r) => [r.name, r.played, r.won]), [['Ana', 2, 1], ['Bo', 1, 0], ['x'.repeat(20), 1, 0]]);
  });

  test('what everyone is sent leaves out the host’s bookkeeping, and nothing goes out before a game is in it', () => {
    const n = addToNight(null, result(1), 1000);
    assert.deepEqual(Object.keys(standingsOf(n)).sort(), ['by', 'games', 'rows']);
    assert.equal(standingsOf(null), null);
    assert.equal(standingsOf({ at: 1, games: {}, rows: [], by: {}, counted: [] }), null);
  });
});

/** A Crosstalk game won by `winners`, everyone else in `players` on the other team. */
const team = (n, winners, players = ['Ana', 'Bo', 'Cy', 'Di'], extra = {}) => result(n, { game: 'crosstalk/', players, winners, ...extra });

describe('the best pair', () => {
  test('the two who won most often on the same side, from two wins together; one win isn’t enough', () => {
    let n = addToNight(null, team(1, ['Ana', 'Bo']), 1000);
    assert.equal(n.pair, undefined, 'one win together could be luck');
    assert.equal(pairLine(n.pair), '');
    n = addToNight(n, team(2, ['Cy', 'Di']), 2000);
    n = addToNight(n, team(3, ['Bo', 'Ana']), 3000);
    assert.deepEqual(n.pair, { names: [['Ana', 'Bo']], wins: 2, more: 0 });
    assert.equal(pairLine(n.pair), 'Best pair tonight: Ana and Bo, with 2 wins together');
    assert.deepEqual(standingsOf(n).pair, n.pair, 'everyone is sent it');
  });

  test('pairs with as many wins together are all named, then how many more', () => {
    let n = addToNight(null, team(1, ['Ana', 'Bo']), 1000);
    n = addToNight(n, team(2, ['Ana', 'Bo']), 2000);
    n = addToNight(n, team(3, ['Di', 'Cy']), 3000);
    n = addToNight(n, team(4, ['Cy', 'Di']), 4000);
    assert.deepEqual(n.pair, { names: [['Ana', 'Bo'], ['Cy', 'Di']], wins: 2, more: 0 });
    assert.equal(pairLine(n.pair), 'Best pairs tonight, with 2 wins together each: Ana and Bo; Cy and Di');
    // a team of four winning twice is six pairs with two wins each
    const four = ['Ana', 'Bo', 'Cy', 'Di', 'Ed', 'Flo', 'Gus', 'Hal'];
    let m = addToNight(null, team(1, four.slice(0, 4), four), 1000);
    m = addToNight(m, team(2, four.slice(0, 4), four), 2000);
    assert.equal(m.pair.names.length, PAIRS_SHOWN);
    assert.equal(m.pair.more, 6 - PAIRS_SHOWN);
    assert.equal(pairLine(m.pair), 'Best pairs tonight, with 2 wins together each: Ana and Bo; Ana and Cy; Ana and Di; and 3 more pairs');
  });

  test('only Crosstalk teams and Outrank partners are pairs: Whereabouts’ winners tied, each for themselves', () => {
    let n = addToNight(null, result(1, { game: 'whereabouts/', players: ['Ana', 'Bo', 'Cy'], winners: ['Ana', 'Bo'] }), 1000);
    n = addToNight(n, result(2, { game: 'whereabouts/', players: ['Ana', 'Bo', 'Cy'], winners: ['Ana', 'Bo'] }), 2000);
    assert.equal(n.pair, undefined);
    // Outrank with partners: both partners win
    n = addToNight(n, result(3, { players: ['Ana', 'Bo', 'Cy', 'Di'], winners: ['Cy', 'Di'] }), 3000);
    n = addToNight(n, result(4, { players: ['Ana', 'Bo', 'Cy', 'Di'], winners: ['Di', 'Cy'] }), 4000);
    assert.deepEqual(n.pair, { names: [['Cy', 'Di']], wins: 2, more: 0 });
    assert.equal(addToNight(null, result(5), 1000).pair, undefined, 'a game for two has one winner');
  });

  test('a best pair from elsewhere is checked: people in the table, each pair once, and wins that add up', () => {
    const rows = [{ name: 'Ana', played: 3, won: 3 }, { name: 'Bo', played: 3, won: 2 }, { name: 'Cy', played: 3, won: 0 }];
    const pair = (p) => cleanStandings({ games: { 'crosstalk/': 3 }, rows, pair: p }).pair;
    assert.deepEqual(pair({ names: [['ana', 'BO']], wins: 2, more: -4 }), { names: [['Ana', 'Bo']], wins: 2, more: 0 }, 'spelled as the table spells them');
    assert.equal(pair({ names: [['Ana', 'Bo']], wins: 3 }), undefined, 'more wins together than Bo has wins');
    assert.equal(pair({ names: [['Ana', 'Bo']], wins: 1 }), undefined, 'one win isn’t enough');
    assert.equal(pair({ names: [['Ana', 'Mallory']], wins: 2 }), undefined, 'someone not in the table');
    assert.equal(pair({ names: [['Ana', 'ana']], wins: 2 }), undefined, 'one person isn’t a pair');
    assert.deepEqual(pair({ names: [['Ana', 'Bo'], ['Bo', 'Ana'], ['<b>', 'x'], 'Ana and Bo'], wins: 2 }).names, [['Ana', 'Bo']]);
    assert.equal(pair('nonsense'), undefined);
  });
});

describe('names the host joins into one person', () => {
  /** Sam played two games, then changed their name to Sammy for the third. */
  const night = () => {
    const four = ['Ana', 'Sam', 'Cy', 'Di'];
    let n = addToNight(null, team(1, ['Ana', 'Sam'], four), 1000);
    n = addToNight(n, team(2, ['Ana', 'Sam'], four), 2000);
    return addToNight(n, team(3, ['Cy', 'Di'], ['Ana', 'Sammy', 'Cy', 'Di']), 3000);
  };

  test('a name joined to another makes one row, under the name it counts as, in every table, for everyone', () => {
    const n = night();
    assert.deepEqual(n.rows.map((r) => r.name), ['Ana', 'Sam', 'Cy', 'Di', 'Sammy']);
    const j = /** @type {any} */ (joinNames(n, 'Sammy', 'Sam', 4000));
    assert.deepEqual(j.rows.map((r) => [r.name, r.won, r.played]), [['Ana', 2, 3], ['Sam', 2, 3], ['Cy', 1, 3], ['Di', 1, 3]]);
    assert.deepEqual(j.by['crosstalk/'].map((r) => r.name), ['Ana', 'Sam', 'Cy', 'Di']);
    assert.deepEqual(j.joins, [{ name: 'Sammy', as: 'Sam' }]);
    assert.deepEqual(standingsOf(j).joins, [{ name: 'Sammy', as: 'Sam' }], 'everyone is sent the joins…');
    assert.ok(!('joined' in standingsOf(j)), '… but not the host’s record of them');
    // Sammy goes on playing: the games count for Sam
    const more = addToNight(j, team(4, ['Sammy', 'Ana'], ['Ana', 'Sammy', 'Cy', 'Di']), 5000);
    assert.deepEqual(more.rows.find((r) => r.name === 'Sam'), { name: 'Sam', played: 4, won: 3, drawn: 0 });
    assert.deepEqual(more.pair, { names: [['Ana', 'Sam']], wins: 3, more: 0 }, 'the best pair counts them as one too');
  });

  test('two names that played in the same game are two people, so they can’t be joined', () => {
    const n = night();
    assert.equal(joinNames(n, 'Ana', 'Sam'), 'Ana and Sam played in the same game, so they must be two different people.');
    assert.equal(joinNames(n, 'Sammy', 'sammy'), 'Pick two different names.');
    assert.equal(joinNames(n, 'Sammy', 'Mallory'), 'Pick two names from tonight’s standings.');
    const j = /** @type {any} */ (joinNames(n, 'Sammy', 'Sam', 4000));
    assert.equal(joinNames(j, 'Sammy', 'Sam'), 'Sammy and Sam count as one person already.');
    assert.equal(joinNames(j, 'Cy', 'Sammy'), 'Cy and Sam played in the same game, so they must be two different people.', 'with Sammy counted as Sam');
    // a game with both names in it comes in later: they're two people after all, and the join goes
    const both = addToNight(j, team(5, ['Sam', 'Sammy'], ['Sam', 'Sammy', 'Cy', 'Di']), 6000);
    assert.equal(both.joins, undefined);
    assert.deepEqual(both.rows.map((r) => r.name).sort(), ['Ana', 'Cy', 'Di', 'Sam', 'Sammy']);
  });

  test('a join can be undone, and Sammy is someone of their own again', () => {
    const j = /** @type {any} */ (joinNames(night(), 'Sammy', 'Sam', 4000));
    const u = unjoinName(j, 'sammy', 5000);
    assert.deepEqual(u.rows.map((r) => r.name), ['Ana', 'Sam', 'Cy', 'Di', 'Sammy']);
    assert.equal(u.joins, undefined);
    assert.equal(unjoinName(u, 'Sammy', 6000), null, 'nothing to undo');
    // joined again later, it counts: the latest for each name wins
    const again = /** @type {any} */ (joinNames(u, 'Sammy', 'Sam', 7000));
    assert.deepEqual(again.joins, [{ name: 'Sammy', as: 'Sam' }]);
  });

  test('joins are kept with the table, and when two tables merge, the latest for each name counts, undone ones too', () => {
    const j = /** @type {any} */ (joinNames(night(), 'Sammy', 'Sam', 4000));
    assert.deepEqual(cleanNight(JSON.parse(JSON.stringify(j)), 5000).joins, [{ name: 'Sammy', as: 'Sam' }], 'saved with the room, and back');
    // the room moved on with the join, and it was undone there; the room left behind still has it
    const undone = unjoinName(j, 'Sammy', 6000);
    assert.equal(mergeNights(j, undone, 7000).joins, undefined, 'the undo stands');
    assert.equal(mergeNights(undone, j, 7000).joins, undefined, 'whichever way round');
    // a join made in only one of them is kept
    const other = addToNight(night(), team(9, ['Ana', 'Ed'], ['Ana', 'Ed', 'Cy', 'Di']), 3500);
    assert.deepEqual(mergeNights(other, j, 7000).joins, [{ name: 'Sammy', as: 'Sam' }]);
    // a join on a clock behind the table's latest still comes after it
    const behind = /** @type {any} */ (joinNames(undone, 'Sammy', 'Sam', 1));
    assert.deepEqual(behind.joins, [{ name: 'Sammy', as: 'Sam' }]);
  });

  test('a join or an undo dated far ahead (a changed host’s doing) is left out, so it can’t outlast the ones after it', () => {
    const n = night();
    // as a hand-off or a saved room could bring it: Sammy's join undone, at a time so far ahead that adding to it changes nothing
    const far = /** @type {any} */ (cleanNight({ ...n, joined: [{ name: 'Sammy', as: '', at: 1e300 }] }, 4000));
    assert.equal(far.joined, undefined);
    const j = /** @type {any} */ (joinNames(far, 'Sammy', 'Sam', 4000));
    assert.deepEqual(j.joins, [{ name: 'Sammy', as: 'Sam' }], 'the host’s join takes');
    // a join dated a year ahead, merged in, doesn't stick either: the undo stands
    const undone = unjoinName(j, 'Sammy', 5000);
    const ahead = { ...j, joined: [{ name: 'Sammy', as: 'Sam', at: 5000 + 365 * 24 * HOUR }] };
    assert.equal(mergeNights(undone, ahead, 6000).joins, undefined);
    assert.equal(mergeNights(ahead, undone, 6000).joins, undefined, 'whichever way round');
    // a clock a few hours out is believed
    const soon = cleanNight({ ...n, joined: [{ name: 'Sammy', as: 'Sam', at: 4000 + 5 * HOUR }] }, 4000);
    assert.deepEqual(soon.joins, [{ name: 'Sammy', as: 'Sam' }]);
  });

  test('joins from elsewhere are checked: names in the table, each joined once, and no loops', () => {
    const rows = [{ name: 'Ana', played: 3, won: 1 }, { name: 'Sam', played: 3, won: 2 }];
    const joins = (list) => cleanStandings({ games: { 'crosstalk/': 3 }, rows, joins: list }).joins;
    assert.deepEqual(joins([{ name: ' Sammy ', as: 'sam' }]), [{ name: 'Sammy', as: 'sam' }]);
    assert.deepEqual(joins([{ name: 'Sammy', as: 'Samuel' }, { name: 'Samuel', as: 'Sam' }]).length, 2, 'one counting as another, in turn');
    assert.equal(joins([{ name: 'Ana', as: 'Sam' }]), undefined, 'a name with a row of its own isn’t joined to anyone');
    assert.equal(joins([{ name: 'Sammy', as: 'Mallory' }]), undefined, 'it counts as someone in the table');
    assert.equal(joins([{ name: 'X', as: 'Y' }, { name: 'Y', as: 'X' }]), undefined, 'a loop');
    assert.deepEqual(joins([{ name: 'Sammy', as: 'Sam' }, { name: 'sammy', as: 'Ana' }]), [{ name: 'Sammy', as: 'Sam' }], 'each name once');
    assert.equal(joins('nonsense'), undefined);
  });
});

// ---------------------------------------------------------------- over the network

let copies = 0;
/** A browser tab running its own copy of net.js, noting the standings it's sent. */
async function browser(keyPrefix = null) {
  const net = await import(`../net.js?night=${++copies}`);
  const b = { net, view: null, nights: [], toasts: [] };
  net.init({
    game: outrank,
    idPrefix: 'night-v1-',
    keys: keysFor(keyPrefix || `n${copies}-`),
    onUpdate(p) {
      if ('view' in p) b.view = p.view;
    },
    onError: (m) => b.toasts.push(m),
    onNight: (n) => b.nights.push(n),
  });
  return b;
}
/** A room with Ana hosting and Bo, both seated. */
async function room() {
  const H = await browser('ana-');
  H.net.host({ cid: token(1), name: 'Ana', room: null, host: true }, 'ROOMA', false);
  tick(10);
  const P = await browser('bo-');
  P.net.join({ cid: token(2), name: 'Bo', room: null, host: false }, 'ROOMA');
  tick(20);
  return { H, P };
}
const latest = (b) => b.nights.at(-1);

beforeEach(() => {
  resetNetwork();
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 10_000_000 });
});
afterEach(() => mock.timers.reset());

describe('the night’s standings, in a room', () => {
  test('the host adds each game, and everyone in the room gets the table; a player’s page can’t add one', async () => {
    const { H, P } = await room();
    assert.equal(P.net.addResult(result(1)), false, 'only the host keeps the table');
    assert.equal(H.net.addResult(result(1)), true);
    assert.equal(H.net.addResult(result(1)), false, 'the same game again');
    assert.equal(H.net.addResult(result(2, { practice: true })), false);
    tick(10);
    const rows = [{ name: 'Ana', played: 1, won: 1, drawn: 0 }, { name: 'Bo', played: 1, won: 0, drawn: 0 }];
    const want = { games: { 'outrank/': 1 }, rows, by: { 'outrank/': rows } };
    assert.deepEqual(latest(P), want);
    assert.deepEqual(latest(H), want, 'the host’s own page too');
    assert.ok(!JSON.stringify(P.view).includes('"night"'), 'never in a view');
  });

  test('someone joining later gets the table as they come in', async () => {
    const { H } = await room();
    H.net.addResult(result(1));
    const C = await browser();
    C.net.join({ cid: token(3), name: 'Cy', room: null, host: false }, 'ROOMA');
    tick(20);
    assert.equal(latest(C).rows.length, 2);
  });

  test('it’s saved with the game, so a reload of the host’s page keeps it, and it goes with the game to a new host', async () => {
    const { H, P } = await room();
    H.net.addResult(result(1));
    tick(10);
    H.net.stepOut();
    tick(1000);
    H.net.host({ cid: token(1), name: 'Ana', room: null, host: true }, 'ROOMA', true);
    tick(10);
    assert.deepEqual(latest(H).games, { 'outrank/': 1 }, 'back after the reload');
    tick(5000); // Bo is back in
    H.net.handOff(P.view.me);
    tick(3000);
    assert.equal(P.view.host, P.view.me, 'Bo hosts now');
    assert.equal(P.net.addResult(result(2, { winners: ['Bo'] })), true);
    tick(10);
    assert.deepEqual(latest(P).rows.map((r) => [r.name, r.won, r.played]), [['Ana', 1, 2], ['Bo', 1, 2]]);
    assert.equal(P.net.addResult(result(1)), false, 'the games counted came with it');
  });

  test('a host reopening a room the next day starts the night afresh', async () => {
    const { H } = await room();
    H.net.addResult(result(1));
    tick(10);
    H.net.stepOut();
    mock.timers.tick(NIGHT_GAP + HOUR);
    H.net.host({ cid: token(1), name: 'Ana', room: null, host: true }, 'ROOMA', true);
    tick(10);
    assert.equal(latest(H), null);
  });

  test('the table carried from the last room is merged with this room’s own, so no game drops out', async () => {
    const { H, P } = await room();
    H.net.addResult(result(1));
    const carried = H.net.nightToCarry();
    assert.deepEqual(carried.games, { 'outrank/': 1 });
    assert.equal(P.net.nightToCarry(), null, 'a player has nothing to carry');
    // the night went on elsewhere: the table the host brings back has more in it
    const more = addToNight(carried, result(9, { game: 'crosstalk/', players: ['Ana', 'Bo', 'Cy', 'Di'], winners: ['Cy', 'Di'] }), Date.now());
    H.net.carryNight(more);
    tick(10);
    assert.deepEqual(latest(P).games, { 'outrank/': 1, 'crosstalk/': 1 });
    H.net.carryNight({ games: 'nonsense' });
    assert.deepEqual(latest(H).games, { 'outrank/': 1, 'crosstalk/': 1 }, 'something that isn’t a table changes nothing');
    // a table that lacks a game this room has (one from before it, say) adds its own and loses none of this room's
    H.net.addResult(result(2));
    H.net.carryNight(addToNight(null, result(8, { game: 'whereabouts/', players: ['Ana', 'Cy', 'Di'], winners: ['Di'] }), Date.now()));
    tick(10);
    assert.deepEqual(latest(P).games, { 'outrank/': 2, 'crosstalk/': 1, 'whereabouts/': 1 });
    assert.deepEqual(latest(P).rows.find((r) => r.name === 'Ana'), { name: 'Ana', played: 4, won: 2, drawn: 0 });
  });

  test('a table a host sends is checked before it’s shown', async () => {
    const { H, P } = await room();
    H.net.addResult(result(1));
    tick(10);
    // a host running changed code: it sends what it likes
    const { findPeer } = await import('../testing/fake-peer.js');
    const conn = findPeer('night-v1-rooma').conns.find((c) => c.open);
    conn.send({ t: 'night', n: { games: { '<img>': 3 }, rows: [{ name: 'x'.repeat(50), played: 2, won: 7 }] } });
    tick(10);
    assert.deepEqual(latest(P), { games: {}, rows: [{ name: 'x'.repeat(20), played: 2, won: 2, drawn: 0 }], by: {} });
    conn.send({ t: 'night', n: 'nonsense' });
    tick(10);
    assert.equal(latest(P), null);
  });

  test('the host joins two names for everyone, refuses two who played together, and the joins go with the game', async () => {
    const { H, P } = await room();
    H.net.addResult(result(1)); // Ana and Bo
    H.net.addResult(result(2, { players: ['Ana', 'Bobby'], winners: ['Bobby'] })); // Bo changed their name
    tick(10);
    assert.equal(P.net.joinNightNames('Bobby', 'Bo'), 'Only the host can change tonight’s standings.');
    assert.match(H.net.joinNightNames('Ana', 'Bo'), /played in the same game/);
    assert.equal(H.net.joinNightNames('Bobby', 'Bo'), '');
    tick(10);
    const rows = [{ name: 'Ana', played: 2, won: 1, drawn: 0 }, { name: 'Bo', played: 2, won: 1, drawn: 0 }];
    assert.deepEqual(latest(P).rows, rows, 'one row for Bo, on everyone’s screen');
    assert.deepEqual(latest(P).joins, [{ name: 'Bobby', as: 'Bo' }]);
    assert.deepEqual(latest(H).rows, rows, 'the host’s own page too');
    // saved with the game, it goes to the next host, who can undo it
    H.net.handOff(P.view.me);
    tick(3000);
    assert.equal(P.view.host, P.view.me, 'Bo hosts now');
    assert.deepEqual(latest(P).joins, [{ name: 'Bobby', as: 'Bo' }]);
    assert.equal(H.net.unjoinNightName('Bobby'), 'Only the host can change tonight’s standings.');
    assert.equal(P.net.unjoinNightName('Bobby'), '');
    tick(10);
    assert.deepEqual(latest(H).rows.map((r) => r.name), ['Ana', 'Bo', 'Bobby']);
    assert.equal(latest(H).joins, undefined);
    assert.match(P.net.unjoinNightName('Bobby'), /doesn’t count as anyone else/);
  });

  test('a join or an undo that didn’t take isn’t said to be done', async () => {
    const { H } = await room();
    H.net.addResult(result(1)); // Ana and Bo
    H.net.addResult(result(2, { players: ['Ana', 'Bobby'], winners: ['Bobby'] }));
    tick(10);
    const again = /didn’t go through just now/;
    // a table from a changed host's room, with Bobby's join undone as far ahead as a time is believed: a join
    // made now comes before it
    const DAY = 24 * HOUR;
    H.net.carryNight({ ...H.net.nightToCarry(), joined: [{ name: 'Bobby', as: '', at: Date.now() + DAY }] });
    assert.match(H.net.joinNightNames('Bobby', 'Bo'), again);
    assert.equal(latest(H).joins, undefined, 'nothing changed');
    tick(5);
    assert.equal(H.net.joinNightNames('Bobby', 'Bo'), '', 'a moment later, it takes');
    assert.deepEqual(latest(H).joins, [{ name: 'Bobby', as: 'Bo' }]);
    // and the same for an undo
    H.net.carryNight({ ...H.net.nightToCarry(), joined: [{ name: 'Bobby', as: 'Bo', at: Date.now() + DAY }] });
    assert.match(H.net.unjoinNightName('Bobby'), again);
    assert.deepEqual(latest(H).joins, [{ name: 'Bobby', as: 'Bo' }], 'still joined');
    tick(5);
    assert.equal(H.net.unjoinNightName('Bobby'), '');
    assert.equal(latest(H).joins, undefined);
  });
});
