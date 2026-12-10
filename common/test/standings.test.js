// Tests for tonight's standings game by game (night.js's `by`), the words each Crosstalk team named adding
// up across the night, the standings window (overlays.js: its tables, the best pair, and the host's way to
// join names), and the picture of the standings (picture.js): where everything goes, worked out in Node.
import { resetNetwork } from '../testing/fake-peer.js'; // also a stand-in for the browser's storage
import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { addToNight, cleanNight, cleanStandings, mergeNights, standingsOf, standingsTables, pairLine, NAMED_NOTE } from '../night.js';
import { noteResult, onNoted } from '../records.js';
import { standingsPicture, drawPicture, PICTURE_WIDTH, PICTURE_COLORS, PICTURE_FONTS, FIRST_ROWS, GAME_ROWS } from '../picture.js';
import { showStandings, closeStandings, standingsOpen } from '../overlays.js';
import { installDom } from '../testing/fake-dom.js';
import { keysFor } from '../storage.js';
import * as outrank from '../../outrank/js/rules.js';

const TITLES = { 'outrank/': 'Outrank', 'crosstalk/': 'Crosstalk', 'whereabouts/': 'Whereabouts' };
const titleOf = (g) => TITLES[g] || g;

/** @param {number} n @param {Partial<import('../records.js').Result>} [extra] @returns {import('../records.js').Result} */
const result = (n, extra = {}) => ({
  game: 'outrank/', key: `ROOMA:${n}`, room: 'ROOMA', outcome: 'won', summary: '', players: ['Ana', 'Bo'], winners: ['Ana'], ...extra,
});
/** A Crosstalk game: Ana and Bo against Cy and Di, Cy and Di winning. */
const crosstalk = (n, extra = {}) => result(n, { game: 'crosstalk/', players: ['Ana', 'Bo', 'Cy', 'Di'], winners: ['Cy', 'Di'], ...extra });
/** What each team named: Ana and Bo's team `a`, Cy and Di's `c`. */
const named = (a, c) => [{ name: 'Ana', n: a }, { name: 'Bo', n: a }, { name: 'Cy', n: c }, { name: 'Di', n: c }];

describe('tonight’s standings, game by game', () => {
  test('each game keeps its own rows, so a win at a game for two is told from one at a game for four', () => {
    let n = addToNight(null, result(1), 1000);
    n = addToNight(n, result(2, { winners: [] }), 2000);
    n = addToNight(n, crosstalk(3), 3000);
    assert.deepEqual(n.by['outrank/'], [{ name: 'Ana', played: 2, won: 1, drawn: 1 }, { name: 'Bo', played: 2, won: 0, drawn: 1 }]);
    assert.deepEqual(n.by['crosstalk/'].map((r) => [r.name, r.won, r.played]), [['Ana', 0, 1], ['Bo', 0, 1], ['Cy', 1, 1], ['Di', 1, 1]]);
    assert.deepEqual(standingsOf(n).by, n.by, 'everyone is sent them');
    // the night as a whole first, then each game's own, most played first, with how many it's from
    const tables = standingsTables(standingsOf(n), titleOf);
    assert.deepEqual(tables.map((t) => [t.title, t.line, t.head.join(' ')]), [
      ['', '', 'Won Played Drawn'], ['Outrank', '2 games', 'Won Played Drawn'], ['Crosstalk', '1 game', 'Won Played'],
    ]);
    assert.deepEqual(tables[0].rows.map((r) => [r.place, r.name, ...r.cells]), [
      [1, 'Ana', 1, 3, 1], [2, 'Cy', 1, 1, 0], [2, 'Di', 1, 1, 0], [4, 'Bo', 0, 3, 1],
    ], 'the same wins, draws and games share a place');
  });

  test('with one kind of game, that game’s table on its own', () => {
    const n = addToNight(addToNight(null, result(1), 1000), result(2), 2000);
    const tables = standingsTables(standingsOf(n), titleOf);
    assert.equal(tables.length, 1);
    assert.deepEqual(tables[0], {
      title: '', line: '', head: ['Won', 'Played'], note: '',
      rows: [{ name: 'Ana', place: 1, cells: [2, 2] }, { name: 'Bo', place: 2, cells: [0, 2] }],
    });
  });

  test('a game’s rows by game, from elsewhere, are cleaned: only games in the table, and named words as whole numbers', () => {
    const s = cleanStandings({
      games: { 'crosstalk/': 1 },
      rows: [{ name: 'Ana', played: 1, won: 1, named: 4 }],
      by: JSON.parse(`{ "crosstalk/": [{ "name": "Ana", "played": 1, "won": 1, "named": 3 }, { "name": "Bo", "played": 1, "named": "lots" }],
        "outrank/": [{ "name": "Ana", "played": 1 }], "__proto__": [{ "name": "x", "played": 1 }], "../x/": [] }`),
    });
    assert.deepEqual(s.by, { 'crosstalk/': [{ name: 'Ana', played: 1, won: 1, drawn: 0, named: 3 }, { name: 'Bo', played: 1, won: 0, drawn: 0 }] });
    assert.deepEqual(s.rows, [{ name: 'Ana', played: 1, won: 1, drawn: 0 }], 'the night as a whole has no named words');
    assert.deepEqual(cleanStandings({ games: { 'outrank/': 1 }, rows: [], by: 'nonsense' }).by, {});
  });
});

describe('the naming tally: the other team’s words each team named, across the night', () => {
  test('a Crosstalk game counted before either team had its go takes in what each named as it comes', () => {
    let n = addToNight(null, crosstalk(1), 1000);
    assert.equal(n.by['crosstalk/'][0].named, undefined, 'not yet');
    // the page notes the game again as a team has its go (crosstalk/js/ui.js)
    n = addToNight(n, crosstalk(1, { named: [{ name: 'Ana', n: 3 }, { name: 'Bo', n: 3 }] }), 2000);
    assert.deepEqual(n.by['crosstalk/'].map((r) => [r.name, r.named]), [['Ana', 3], ['Bo', 3], ['Cy', undefined], ['Di', undefined]]);
    assert.equal(n.games['crosstalk/'], 1, 'still one game');
    assert.equal(n.at, 1000, 'not a new game');
    n = addToNight(n, crosstalk(1, { named: named(3, 1) }), 3000);
    assert.equal(addToNight(n, crosstalk(1, { named: named(3, 1) }), 4000), null, 'nothing new');
    assert.equal(addToNight(n, crosstalk(1, { winners: ['Ana', 'Bo'] }), 4000), null, 'who won doesn’t change once counted');
    // a second game adds up
    n = addToNight(n, crosstalk(2, { winners: ['Ana', 'Bo'], named: named(2, 0) }), 5000);
    assert.deepEqual(n.by['crosstalk/'].map((r) => [r.name, r.won, r.played, r.named]), [['Ana', 1, 2, 5], ['Bo', 1, 2, 5], ['Cy', 1, 2, 1], ['Di', 1, 2, 1]]);
    const [table] = standingsTables(standingsOf(n), titleOf);
    assert.deepEqual(table.head, ['Won', 'Played', 'Named']);
    assert.equal(table.note, NAMED_NOTE);
    assert.deepEqual(table.rows.map((r) => r.cells), [[1, 2, 5], [1, 2, 5], [1, 2, 1], [1, 2, 1]], 'it doesn’t change the order');
    // only Crosstalk's table has the column
    n = addToNight(n, result(3), 6000);
    const tables = standingsTables(standingsOf(n), titleOf);
    assert.deepEqual(tables.map((t) => t.head.includes('Named')), [false, true, false]);
    assert.deepEqual(tables.map((t) => t.note), ['', NAMED_NOTE, '']);
  });

  test('named words are kept with the table, cleaned, and a merge keeps the copy that says more', () => {
    const n = addToNight(null, crosstalk(1, { named: [...named(2, 1), { name: 'Mallory', n: 4 }, { name: 'Ana', n: 9 }, { name: 'Cy', n: 1.5 }] }), 1000);
    assert.deepEqual(n.counted[0].named, [{ name: 'Ana', n: 2 }, { name: 'Bo', n: 2 }, { name: 'Cy', n: 1 }, { name: 'Di', n: 1 }], 'only who played, each once');
    const saved = cleanNight(JSON.parse(JSON.stringify(n)), 2000);
    assert.deepEqual(saved.by, n.by, 'saved with the room, and back');
    // the room moved on before Cy and Di's team had its go there, but had it in the table the night took along
    const half = addToNight(null, crosstalk(1, { named: [{ name: 'Ana', n: 2 }, { name: 'Bo', n: 2 }] }), 1000);
    assert.deepEqual(mergeNights(half, n, 2000).counted[0].named, n.counted[0].named);
    assert.deepEqual(mergeNights(n, half, 2000).counted[0].named, n.counted[0].named, 'whichever way round');
  });

  test('a Crosstalk page noting the game again passes on what each team named, for the host to count', () => {
    window.localStorage.clear();
    let night = null;
    const stop = onNoted((r) => {
      night = addToNight(night, r) || night;
    });
    noteResult(crosstalk(1, { at: Date.now() }));
    noteResult(crosstalk(1, { named: named(4, 0) }));
    stop();
    assert.deepEqual(night.by['crosstalk/'].map((r) => r.named), [4, 4, 0, 0]);
  });
});

// ---------------------------------------------------------------- the standings window

describe('the standings window', () => {
  beforeEach(() => installDom());
  afterEach(() => {
    closeStandings();
    delete /** @type {any} */ (globalThis).document;
  });

  test('a table for the night, then one for each game with its name, the Named column and what it means', () => {
    let n = addToNight(null, result(1), 1000);
    n = addToNight(n, crosstalk(2, { named: named(1, 3) }), 2000);
    const tables = standingsTables(standingsOf(n), titleOf).map((t) => ({ ...t, rows: t.rows.map((r) => ({ ...r, you: r.name === 'Bo' })) }));
    let shared = 0;
    showStandings({ line: '2 games: Outrank 1, Crosstalk 1', tables, note: 'Kept by the host.', onPicture: () => shared++ });
    assert.ok(standingsOpen());
    const doc = /** @type {any} */ (globalThis.document);
    assert.deepEqual(doc.querySelectorAll('.nightdlg h3').map((h) => h.textContent), ['Outrank 1 game', 'Crosstalk 1 game']);
    const heads = doc.querySelectorAll('.nightdlg thead tr').map((tr) => tr.textContent);
    assert.deepEqual(heads, ['PlayerWonPlayed', 'PlayerWonPlayed', 'PlayerWonPlayedNamed']);
    const crosstalkRows = doc.querySelectorAll('.nightdlg tbody')[2].children.map((tr) => tr.textContent);
    assert.deepEqual(crosstalkRows, ['Cy113', 'Di113', 'Ana011', 'Bo (you)011']);
    assert.equal(doc.querySelectorAll('.nightdlg .dk-note')[0].textContent, NAMED_NOTE);
    assert.equal(doc.querySelectorAll('.nightdlg tr.you').length, 3, 'your row in each table');
    doc.querySelector('.nightdlg [data-night=picture]').click();
    assert.equal(shared, 1);
    // brought up to date while open, it's filled in again, not added to
    showStandings({ line: '1 game: Outrank 1', tables: standingsTables(standingsOf(addToNight(null, result(1), 1000))).map((t) => ({ ...t, rows: t.rows })), note: '' }, { open: false });
    assert.equal(doc.querySelectorAll('.nightdlg table').length, 1);
    assert.equal(doc.querySelector('.nightdlg [data-night=picture]').hidden, true, 'no picture without a way to make it');
    assert.equal(doc.querySelector('.nightdlg [data-night=copy]').hidden, true, 'nor a copy of it');
    let copied = 0;
    showStandings({ line: '1 game: Outrank 1', tables: [], note: '', onPicture: () => {}, onCopy: () => copied++ }, { open: false });
    assert.equal(doc.querySelector('.nightdlg [data-night=copy]').hidden, false);
    doc.querySelector('.nightdlg [data-night=copy]').click();
    assert.equal(copied, 1);
  });

  /** The host's way to join names, working on a list of joins it keeps here as the host's page would. */
  function hostJoins(names, list = []) {
    const model = {
      list, names,
      onJoin(a, b) {
        if (a === 'Ana' && b === 'Bo') return 'Ana and Bo played in the same game, so they must be two different people.';
        model.list = [...model.list, { name: a, as: b }];
        model.names = model.names.filter((n) => n !== a);
        show();
        return '';
      },
      onUndo(name) {
        model.list = model.list.filter((j) => j.name !== name);
        model.names = [...model.names, name].sort();
        show();
        return '';
      },
    };
    const show = (open = false) => showStandings({ line: '3 games', tables: [], note: '', joins: model }, { open });
    show(true);
    return model;
  }

  test('the best pair has a line of its own, under the night’s games, when there is one', () => {
    showStandings({ line: '3 games', pair: 'Best pair tonight: Ana and Bo, with 2 wins together', tables: [], note: '' });
    const doc = /** @type {any} */ (globalThis.document);
    assert.equal(doc.querySelector('.nightdlg .nightpair').textContent, 'Best pair tonight: Ana and Bo, with 2 wins together');
    showStandings({ line: '3 games', tables: [], note: '' }, { open: false });
    assert.equal(doc.querySelector('.nightdlg .nightpair').hidden, true);
  });

  /** Whether each list of names has a label that names it. */
  const labelled = (doc) => doc.querySelectorAll('.nightsame select').every((sel) => doc.querySelectorAll('.nightsame label').some((l) => l.htmlFor === sel.id));

  test('only the host has the way to join names; everyone else sees the standings alone', () => {
    const doc = /** @type {any} */ (globalThis.document);
    showStandings({ line: '3 games', tables: [], note: '' });
    assert.equal(doc.querySelector('.nightsame').hidden, true);
    hostJoins(['Ana', 'Bo', 'Sammy']);
    assert.equal(doc.querySelector('.nightsame').hidden, false);
    assert.deepEqual(doc.querySelectorAll('#night-name option').map((o) => o.textContent), ['Ana', 'Bo', 'Sammy']);
    assert.deepEqual([doc.querySelector('#night-name').value, doc.querySelector('#night-as').value], ['Ana', 'Bo'], 'two different names to start with');
    assert.ok(labelled(doc), 'each list has its label');
  });

  test('Join says why not, or what it did; Undo moves focus on to the next join, and the lists keep what was picked', () => {
    const doc = /** @type {any} */ (globalThis.document);
    hostJoins(['Ana', 'Bo', 'Sam', 'Sammy', 'Samuel']);
    const $ = (s) => doc.querySelector(s);
    const join = (a, b) => {
      $('#night-name').value = a;
      $('#night-as').value = b;
      $('[data-night=join]').focus();
      $('[data-night=join]').click();
    };
    join('Ana', 'Bo');
    assert.match($('.nightsame [role=status]').textContent, /played in the same game/);
    join('Sammy', 'Sam');
    assert.equal($('.nightsame [role=status]').textContent, 'Sammy counts as Sam now, for everyone in the room.');
    assert.equal($('#night-as').value, 'Sam', 'still picked');
    assert.equal($('#night-name').value, 'Ana', 'Sammy has gone from the list: the first name that isn’t Sam');
    assert.equal(doc.activeElement, $('[data-night=join]'), 'focus stays on Join');
    join('Samuel', 'Sam');
    assert.deepEqual(doc.querySelectorAll('.nightsame .joins li').map((li) => li.textContent), ['Sammy counts as Sam. Undo', 'Samuel counts as Sam. Undo']);
    // the standings come in again for something else: an Undo with focus keeps it
    doc.querySelectorAll('[data-unjoin]')[1].focus();
    showStandings({ line: '4 games', tables: [], note: '', joins: { list: [{ name: 'Sammy', as: 'Sam' }, { name: 'Samuel', as: 'Sam' }], names: ['Ana', 'Bo', 'Sam'], onJoin: () => '', onUndo: () => '' } }, { open: false });
    assert.equal(doc.activeElement.getAttribute('data-unjoin'), 'Samuel');
  });

  test('Undo goes on to the next join’s Undo; the last two names joined leave focus on their Undo', () => {
    const doc = /** @type {any} */ (globalThis.document);
    hostJoins(['Ana', 'Sam'], [{ name: 'Sammy', as: 'Sam' }, { name: 'Samuel', as: 'Sam' }]);
    doc.querySelectorAll('[data-unjoin]')[0].click();
    assert.equal(doc.querySelector('.nightsame [role=status]').textContent, 'Sammy counts as someone of their own again.');
    assert.equal(doc.activeElement.getAttribute('data-unjoin'), 'Samuel', 'on to the next');
    // two names left: joined, nothing's left to join, so the way to do it folds away, and focus goes to the new Undo
    const model = hostJoins(['Ana', 'Sam']);
    doc.querySelector('#night-name').value = 'Ana';
    doc.querySelector('#night-as').value = 'Sam';
    doc.querySelector('[data-night=join]').focus();
    model.onJoin = function (a, b) {
      this.list = [{ name: a, as: b }];
      this.names = ['Sam'];
      showStandings({ line: '3 games', tables: [], note: '', joins: this }, { open: false });
      return '';
    };
    doc.querySelector('[data-night=join]').click();
    assert.equal(doc.querySelector('.nightsame details').hidden, true);
    assert.equal(doc.activeElement.getAttribute('data-unjoin'), 'Ana');
  });
});

// ---------------------------------------------------------------- the picture

/** Text as wide as a plain sans serif would draw it, near enough: what the layout is checked against. */
const measure = (s, font) => [...String(s)].length * +/(\d+)px/.exec(font)[1] * 0.56;
/** A night of `people` players, each with a game of Outrank (against the next one), and a Crosstalk game for the first four. */
function plan(people = 4, extra = {}) {
  const names = Array.from({ length: people }, (_, i) => `Player ${i + 1}`);
  let n = null;
  for (let i = 0; i < people; i++) n = addToNight(n, result(i, { players: [names[i], names[(i + 1) % people]], winners: [names[i]] }), 1000 + i);
  n = addToNight(n, crosstalk(99, { players: names.slice(0, 4), winners: names.slice(0, 2), named: names.slice(0, 4).map((name, i) => ({ name, n: i })) }), 5000);
  return { date: 'Wed 9 Dec', line: `${people + 1} games`, tables: standingsTables(standingsOf(n), titleOf), ...extra };
}
const texts = (layout) => layout.ops.filter((o) => o.type === 'text').map((o) => /** @type {any} */ (o));

describe('the picture of tonight’s standings', () => {
  test('every line of text fits its space, and everything is inside the picture', () => {
    for (const people of [2, 6, 40]) {
      const layout = standingsPicture(plan(people), measure);
      assert.equal(layout.width, PICTURE_WIDTH);
      for (const t of texts(layout)) {
        assert.ok(measure(t.text, t.font) <= t.max + 0.01, `“${t.text}” fits in ${t.max}`);
        const left = t.align === 'right' ? t.x - t.max : t.align === 'center' ? t.x - t.max / 2 : t.x;
        assert.ok(left >= 0 && left + t.max <= PICTURE_WIDTH + 0.01, `“${t.text}” is inside the picture`);
        assert.ok(t.y > 0 && t.y < layout.height, `“${t.text}” is inside the picture`);
      }
      for (const r of layout.ops.filter((o) => o.type === 'rect')) assert.ok(r.x >= 0 && r.x + r.w <= PICTURE_WIDTH && r.y + r.h <= layout.height);
    }
  });

  test('it shows the heading, the day, each table with its name, and where to play', () => {
    const shown = texts(standingsPicture(plan(4), measure)).map((t) => t.text);
    for (const s of ['GAME', 'NIGHT', 'Wed 9 Dec', 'Tonight’s standings', '5 games', 'Outrank', '4 games', 'Crosstalk', 'Named', 'Game Night · txm3278.github.io/game-night']) {
      assert.ok(shown.includes(s), `shows ${s}`);
    }
    assert.ok(shown.some((s) => s.startsWith('Named: how many')), 'and what Named means');
  });

  test('long tables stop, saying how many more; the leaders are picked out', () => {
    const layout = standingsPicture(plan(40), measure);
    const shown = texts(layout).map((t) => t.text);
    assert.ok(shown.includes(`and ${40 - FIRST_ROWS} more`), 'the night’s table');
    assert.ok(shown.includes(`and ${40 - GAME_ROWS} more`), 'Outrank’s table');
    assert.ok(!shown.includes('Player 40'), 'nobody past the end is drawn');
    const taller = standingsPicture(plan(6), measure).height;
    assert.ok(layout.height > taller && taller > standingsPicture(plan(2), measure).height, 'the height follows from what’s on it');
    // everyone with a win is first equal in the night's table here: each picked out in yellow
    const sun = (l) => l.ops.filter((o) => o.type === 'rect' && o.fill === PICTURE_COLORS.sun).length;
    assert.ok(sun(standingsPicture(plan(2), measure)) >= 1);
    const nobody = plan(2);
    nobody.tables = nobody.tables.map((t) => ({ ...t, rows: t.rows.map((r) => ({ ...r, cells: r.cells.map(() => 0) })) }));
    assert.equal(sun(standingsPicture(nobody, measure)), 0, 'no wins, nobody leads');
  });

  test('a long name is drawn smaller rather than cut short, as far as it can be', () => {
    const row = (name) => ({ name, place: 1, cells: [1, 1, 0, 4] });
    const table = (name) => ({ title: '', line: '', head: ['Won', 'Played', 'Drawn', 'Named'], note: '', rows: [row(name)] });
    const name = (s, m = measure) => texts(standingsPicture({ date: '', line: '', tables: [table(s)] }, m)).find((t) => t.text.startsWith('WW'));
    const long = name('W'.repeat(20));
    assert.equal(long.text, 'W'.repeat(20), 'whole');
    assert.ok(+/(\d+)px/.exec(long.font)[1] < 32, 'smaller');
    // with very wide letters, there's a smallest size: then it's cut short
    const wide = name('W'.repeat(20), (s, font) => measure(s, font) * 3);
    assert.match(wide.text, /…$/);
  });

  test('the best pair has a line under the night’s games, in yellow, that fits; none without one', () => {
    const line = 'Best pairs tonight, with 3 wins together each: Anastasia and Bartholomew; Cyrus and Dimitra; and 4 more pairs';
    const layout = standingsPicture(plan(4, { pair: line }), measure);
    const pairIn = (l) => texts(l).filter((t) => t.font === PICTURE_FONTS.pair);
    const pair = pairIn(layout);
    assert.ok(pair.length >= 2, 'a long one wraps');
    assert.ok(pair.every((t) => t.fill === PICTURE_COLORS.sun), 'in yellow');
    assert.equal(pair.map((t) => t.text).join(' '), line);
    for (const t of pair) assert.ok(measure(t.text, t.font) <= t.max + 0.01);
    const games = texts(layout).find((t) => t.text === '5 games');
    assert.ok(pair[0].y > games.y, 'under the night’s games');
    assert.ok(layout.height > standingsPicture(plan(4), measure).height, 'it makes room for itself');
    assert.equal(pairIn(standingsPicture(plan(4), measure)).length, 0);
  });

  test('tied pairs with the longest names are all in the picture, with how many more, however many lines that takes', () => {
    const long = (c) => c.toUpperCase() + c.repeat(19); // 20 characters, the most a name has
    const line = pairLine({ names: [[long('w'), long('m')], [long('a'), long('b')], [long('c'), long('d')]], wins: 2, more: 4 });
    // the test's own widths, and letters half as wide again (a W in a bold font is wider than most)
    for (const m of [measure, (s, font) => measure(s, font) * 1.5]) {
      const pair = texts(standingsPicture(plan(4, { pair: line }), m)).filter((t) => t.font === PICTURE_FONTS.pair);
      assert.ok(pair.length > 3);
      assert.equal(pair.map((t) => t.text).join(' '), line, 'nothing cut off, the count included');
      assert.ok(pair.every((t) => !t.text.endsWith('…')));
      for (const t of pair) assert.ok(m(t.text, t.font) <= t.max + 0.01);
    }
  });

  test('drawn on a canvas, each shape and line of text is painted once', () => {
    const layout = standingsPicture(plan(4), measure);
    const calls = { fill: 0, fillText: 0 };
    const ctx = /** @type {any} */ ({
      beginPath() {}, rect() {}, roundRect() {},
      fill: () => calls.fill++, fillText: () => calls.fillText++,
    });
    drawPicture(ctx, layout);
    assert.equal(calls.fill, layout.ops.filter((o) => o.type === 'rect').length);
    assert.equal(calls.fillText, texts(layout).length);
  });
});

// ---------------------------------------------------------------- over the network

const tick = (ms) => {
  for (let i = 0; i < ms; i++) mock.timers.tick(1);
};
const token = (n) => 'token' + String(n).padStart(8, '0');

describe('the naming tally, in a room', () => {
  beforeEach(() => {
    resetNetwork();
    mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 10_000_000 });
  });
  afterEach(() => mock.timers.reset());

  test('what a team named after the game was counted reaches everyone’s standings', async () => {
    const browser = async (n) => {
      const net = await import(`../net.js?standings=${n}`);
      const b = { net, nights: [] };
      net.init({ game: outrank, idPrefix: 'tally-v1-', keys: keysFor(`t${n}-`), onNight: (x) => b.nights.push(x) });
      return b;
    };
    const H = await browser(1);
    H.net.host({ cid: token(1), name: 'Ana', room: null, host: true }, 'ROOMA', false);
    tick(10);
    const P = await browser(2);
    P.net.join({ cid: token(2), name: 'Cy', room: null, host: false }, 'ROOMA');
    tick(20);
    assert.equal(H.net.addResult(crosstalk(1)), true);
    assert.equal(H.net.addResult(crosstalk(1, { named: named(2, 1) })), true, 'noted again with what each team named');
    assert.equal(H.net.addResult(crosstalk(1, { named: named(2, 1) })), false, 'nothing new');
    tick(10);
    assert.deepEqual(P.nights.at(-1).games, { 'crosstalk/': 1 });
    assert.deepEqual(P.nights.at(-1).by['crosstalk/'].map((r) => r.named), [2, 2, 1, 1]);
  });
});
