// Tests for the site-wide pieces: the symbol by your name, the record of past games, the summary of
// tonight's and your record against each friend (head to head), taking a room to another game, finding
// a room from its code, and keeping the host's screen on.
import { resetNetwork, failSignIn, hangConnects, Peer } from '../testing/fake-peer.js'; // also a stand-in for the browser's storage
import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MARKS, MARK_NAMES, MARK_COLUMNS, cleanMark, savedMark, saveMark, markHtml, myMarkButton } from '../profile.js';
import {
  results, noteResult, resultsSummary, resultsCsv, sawItEnd, MAX_RESULTS, isPractice, tonight, nightSummary, NIGHT_GAP, NIGHT_OVER,
  playingAs, onNoted, opponents, headToHead, nameJoins, joinNames, unjoinName, sameAs, withJoins, playedTogether, localDay,
} from '../records.js';
import { GAMES, moveRoomBox } from '../games.js';
import { findRoom, PEER_SCRIPT } from '../probe.js';
import { keepAwake, holdingWakeLock } from '../awake.js';
import { tallyText, showResults, showTonight, showHeadToHead } from '../home.js';
import { installDom, h as make } from '../testing/fake-dom.js';
import { canCopyPicture, copyPicture } from '../page.js';

const tick = (ms) => {
  for (let i = 0; i < ms; i++) mock.timers.tick(1);
};

describe('the symbol by your name', () => {
  beforeEach(() => window.localStorage.clear());

  test('only the site’s own symbols count, and each has a name', () => {
    for (const m of MARKS) {
      assert.equal(cleanMark(m), m);
      assert.ok(MARK_NAMES[m], `a name for ${m}`);
    }
    for (const bad of ['', 'x', '<b>', '🦊🦊', null, 5, {}]) assert.equal(cleanMark(bad), '');
  });

  test('every symbol is offered once, as a single emoji, and the ones from before are all still there', () => {
    assert.equal(new Set(MARKS).size, MARKS.length);
    for (const m of MARKS) assert.equal([...m].length, 1, `${m} (${MARK_NAMES[m]}) is one character, with nothing added`);
    assert.ok(MARKS.includes('🐻'), 'the bear, as asked');
    assert.equal(MARKS.length % MARK_COLUMNS, 0, 'full rows in the picker');
    // a room or a browser saved before more were added keeps the symbol it had
    const before = ['🦊', '🐙', '🦉', '🐢', '🦄', '🐝', '🌵', '🍄', '🌙', '⭐', '🔥', '🍀', '🎲', '🎯', '🎈', '👾'];
    for (const m of before) assert.equal(cleanMark(m), m);
    window.localStorage.setItem('gn-mark', JSON.stringify('🦉'));
    assert.equal(savedMark(), '🦉');
  });

  test('a picked symbol is kept for every game, and can be cleared', () => {
    assert.equal(savedMark(), '');
    saveMark('🐙');
    assert.equal(savedMark(), '🐙');
    saveMark('<script>');
    assert.equal(savedMark(), '');
  });

  test('on the page it’s a decorative span, and nothing at all for anything else', () => {
    assert.equal(markHtml('🦉'), '<span class="mark" aria-hidden="true">🦉</span>');
    assert.equal(markHtml('<img src=x onerror=alert(1)>'), '');
    assert.equal(markHtml(undefined), '');
  });

  test('the button to change your own shows it, or a plain face for none, and nothing else', () => {
    assert.match(myMarkButton('🦉'), /id="mymark"[^>]*data-act="mymark"[^>]*>🦉<\/button>$/);
    assert.match(myMarkButton(''), />☺<\/button>$/);
    assert.doesNotMatch(myMarkButton('<img src=x>'), /img/);
  });
});

describe('past games', () => {
  beforeEach(() => window.localStorage.clear());
  /** @param {number} n @param {Partial<import('../records.js').Result>} [extra] @returns {import('../records.js').Result} */
  const result = (n, extra = {}) => ({
    game: 'outrank/', key: `ROOMA:${n}`, room: 'ROOMA', outcome: 'won', summary: 'Red 13, Black 9', players: ['Ana', 'Ben'], ...extra,
  });

  test('a finished game is kept once, however often its view arrives, newest first', () => {
    assert.equal(noteResult(result(1), 1000), true);
    assert.equal(noteResult(result(1), 2000), false);
    assert.equal(noteResult(result(2), 3000), true);
    assert.deepEqual(results().map((r) => [r.key, r.at]), [['ROOMA:2', 3000], ['ROOMA:1', 1000]]);
    assert.equal(noteResult(result(1, { game: 'crosstalk/' }), 4000), true, 'the same key in another game is another game');
  });

  test('a game counts as one of yours only if this tab saw it end, not if you arrived on its result', () => {
    const at = (phase, room = 'ROOMA') => ({ room, phase });
    assert.equal(sawItEnd(at('play'), at('over')), true);
    assert.equal(sawItEnd(at('guess'), at('over')), true);
    assert.equal(sawItEnd(null, at('over')), false, 'joined on the result screen');
    assert.equal(sawItEnd(at('over'), at('over')), false, 'another view of the same result');
    assert.equal(sawItEnd(at('lobby'), at('over')), false);
    assert.equal(sawItEnd(at('play', 'ROOMB'), at('over')), false, 'another room');
    assert.equal(sawItEnd(at('play'), at('play')), false);
  });

  test('a result that isn’t whole isn’t kept, and the oldest go past the limit', () => {
    assert.equal(noteResult(/** @type {any} */ ({ game: 'outrank/', key: 'x', outcome: 'maybe' })), false);
    assert.equal(noteResult(/** @type {any} */ ({ key: 'x', outcome: 'won' })), false);
    for (let i = 0; i < MAX_RESULTS + 5; i++) noteResult(result(i), i);
    const all = results();
    assert.equal(all.length, MAX_RESULTS);
    assert.equal(all[0].key, `ROOMA:${MAX_RESULTS + 4}`);
  });

  test('a stored list that isn’t a list, or has odd entries, reads as what’s usable', () => {
    window.localStorage.setItem('gn-results', '{"not":"a list"}');
    assert.deepEqual(results(), []);
    window.localStorage.setItem('gn-results', JSON.stringify([null, 5, result(1)]));
    assert.equal(results().length, 1);
  });

  test('each game’s tally counts games played apart from games watched', () => {
    const list = [
      result(1), result(2, { outcome: 'lost' }), result(3, { outcome: 'draw' }), result(4, { outcome: 'watched' }),
      result(5, { game: 'crosstalk/', outcome: 'won' }),
    ];
    assert.deepEqual(resultsSummary(list), [
      { game: 'outrank/', practice: false, played: 3, won: 1, lost: 1, draw: 1, watched: 1 },
      { game: 'crosstalk/', practice: false, played: 1, won: 1, lost: 0, draw: 0, watched: 0 },
    ]);
    assert.equal(tallyText(resultsSummary(list)[0]), '3 played · 1 won · 1 lost · 1 drawn · 1 watched');
    assert.equal(tallyText(resultsSummary(list)[1]), '1 played · 1 won');
  });

  test('games against the practice bot are counted on a line of their own, older ones told by their summary', () => {
    const list = [
      result(1, { practice: true }), result(2, { summary: 'Red 13, Black 9 (practice)' }), result(3, { outcome: 'lost' }),
      result(4, { practice: true, outcome: 'lost' }),
    ];
    assert.ok(isPractice(list[0]) && isPractice(list[1]) && !isPractice(list[2]));
    assert.ok(!isPractice(result(5, { summary: 'Practice makes perfect' })));
    assert.deepEqual(resultsSummary(list), [
      { game: 'outrank/', practice: false, played: 1, won: 0, lost: 1, draw: 0, watched: 0 },
      { game: 'outrank/', practice: true, played: 3, won: 2, lost: 1, draw: 0, watched: 0 },
    ]);
  });

  test('the export quotes what needs it, names that look like formulas open as text, and says which games were practice', () => {
    const csv = resultsCsv([
      result(1, { at: Date.UTC(2026, 11, 9, 20), summary: 'Ana said "hi", then won', players: ['=HYPERLINK("x")', 'Bo'], winners: ['=Ana'] }),
      result(2, { at: Date.UTC(2026, 11, 9, 21), practice: true }),
    ], (g) => g.toUpperCase());
    const [head, row, practice] = csv.trim().split('\r\n');
    assert.equal(head, 'Date,Game,Room,Outcome,Practice,Summary,Players,Winners');
    assert.equal(row, '2026-12-09T20:00:00.000Z,OUTRANK/,ROOMA,won,,"Ana said ""hi"", then won","\'=HYPERLINK(""x""); Bo",\'=Ana');
    assert.equal(practice, '2026-12-09T21:00:00.000Z,OUTRANK/,ROOMA,won,yes,"Red 13, Black 9",Ana; Ben,');
  });

  test('a saved file is named after the day on this device’s calendar, not the day in UTC', () => {
    const tz = process.env.TZ;
    try {
      process.env.TZ = 'America/Los_Angeles';
      const evening = new Date(Date.UTC(2026, 11, 10, 5, 30)); // half past nine on the 9th, in California
      assert.equal(evening.toISOString().slice(0, 10), '2026-12-10', 'already the 10th in UTC');
      assert.equal(localDay(evening), '2026-12-09');
      process.env.TZ = 'Pacific/Auckland';
      assert.equal(localDay(new Date(Date.UTC(2026, 11, 8, 12, 30))), '2026-12-09', 'and the other way round');
    } finally {
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    }
  });

  test('a result noted again keeps when it ended and how it went, but takes who won and its highlight', () => {
    /** @returns {import('../records.js').Highlight} */
    const clue = (size) => ({ kind: 'clue', text: '“orbit” by Cy, for railway', size });
    noteResult(result(1, { winners: ['Ana'], highlight: clue(0) }), 1000);
    assert.equal(noteResult(result(1, { outcome: 'lost', at: 5, winners: ['Ana', 'Bo'], highlight: clue(2) }), 2000), false);
    const [r] = results();
    assert.equal(r.at, 1000);
    assert.equal(r.outcome, 'won');
    assert.deepEqual(r.winners, ['Ana', 'Bo']);
    assert.deepEqual(r.highlight, clue(2));
    noteResult(result(1), 3000);
    assert.deepEqual(results()[0].highlight, clue(2), 'a result without one leaves it be');
    noteResult(result(1, { highlight: null }), 3000);
    assert.ok(!('highlight' in results()[0]), 'null takes it away');
    noteResult(result(2, /** @type {any} */ ({ highlight: { kind: 'boast', text: 'x', size: 1 }, practice: 'yes' })), 4000);
    assert.ok(!('highlight' in results()[0]) && !('practice' in results()[0]), 'only whole highlights, and practice only when true');
  });

  /** A stand-in for the card: lists that keep what's put in them, and elements made with text only. */
  function fakePastCard() {
    const made = [];
    const part = () => ({ children: [], append(...xs) { this.children.push(...xs); }, addEventListener() {} });
    const parts = { '.tallies': part(), '.latest': part(), '[data-act=export]': part() };
    globalThis.document = /** @type {any} */ ({
      createElement: (tag) => {
        const el = { tag, children: [], append(...xs) { this.children.push(...xs); } };
        made.push(el);
        return el;
      },
    });
    const box = /** @type {any} */ ({ hidden: true, querySelector: (s) => parts[s] });
    return { box, parts, made };
  }

  test('filled in again (Back to the home page), the card of past games has each game once', () => {
    const doc = installDom();
    const box = make('section', { id: 'past', hidden: true },
      make('ul', { class: 'tallies' }), make('ul', { class: 'latest' }), make('button', { 'data-act': 'export' }));
    doc.body.append(box);
    showResults(box, [result(1, { at: Date.now() })]);
    showResults(box, [result(2, { at: Date.now() }), result(1, { at: Date.now() - 1 })]);
    assert.equal(box.querySelector('.latest').children.length, 2);
    assert.equal(box.querySelector('.tallies').children.length, 1);
    assert.match(box.querySelector('.tallies').textContent, /2 played/);
    delete globalThis.document;
  });

  test('the home page’s card shows the tallies and the latest games as text, or stays hidden', () => {
    const empty = fakePastCard();
    showResults(empty.box, []);
    assert.equal(empty.box.hidden, true);
    const { box, parts, made } = fakePastCard();
    showResults(box, [result(1, { at: Date.now(), players: ['<img src=x onerror=alert(1)>'] })]);
    delete globalThis.document;
    assert.equal(box.hidden, false);
    assert.equal(parts['.tallies'].children.length, 1);
    const li = parts['.latest'].children[0];
    assert.equal(li.children[0].textContent, 'Won');
    assert.match(li.children.at(-1).textContent, /<img src=x onerror=alert\(1\)>/);
    assert.ok(made.every((el) => !('innerHTML' in el)), 'nothing is set as HTML');
  });
});

describe('tonight', () => {
  const HOUR = 3600 * 1000, now = Date.UTC(2026, 11, 9, 23);
  /** @param {number} n @param {Partial<import('../records.js').Result>} [extra] @returns {import('../records.js').Result} */
  const game = (n, extra = {}) => ({
    game: 'crosstalk/', key: `ROOMA:${n}`, room: 'ROOMA', outcome: 'won', summary: '', players: [], winners: [], ...extra,
  });

  test('tonight is the latest run of games without a long break, while it’s fresh, leaving out practice', () => {
    const list = [
      game(5, { at: now - HOUR }), game(4, { at: now - 2 * HOUR, practice: true }), game(3, { at: now - 3 * HOUR }),
      game(2, { at: now - 3 * HOUR - NIGHT_GAP - 1 }), game(1, { at: now - 30 * HOUR }),
    ];
    assert.deepEqual(tonight(list, now).map((r) => r.key), ['ROOMA:5', 'ROOMA:3']);
    assert.deepEqual(tonight(list, now + NIGHT_OVER), [], 'the next day, it’s over');
    assert.deepEqual(tonight([game(1, { at: now, practice: true })], now), []);
    assert.deepEqual(tonight([], now), []);
  });

  test('the summary says who won what in each game, and the night’s best clue and biggest comeback', () => {
    const night = [
      game(6, { game: 'outrank/', at: now - 1, winners: ['Bo'], highlight: { kind: 'comeback', text: 'Bo came back from 4 spaces down', size: 4 } }),
      game(5, { game: 'outrank/', at: now - 2, winners: ['Ana'], highlight: { kind: 'comeback', text: 'Ana came back from 2 spaces down', size: 2 } }),
      game(4, { game: 'outrank/', at: now - 3, winners: [] }),
      game(3, { at: now - 4, winners: ['Ana', 'Cy'], highlight: { kind: 'clue', text: '“tides” by Cy, for moon', size: 1 } }),
      game(2, { at: now - 5, winners: ['Bo', 'Di'], highlight: { kind: 'clue', text: '“orbit” by Di, for railway', size: 3 } }),
      game(1, { at: now - 6, winners: ['Ana', 'Cy'] }),
    ];
    const s = nightSummary(night, (g) => ({ 'crosstalk/': 'Crosstalk', 'outrank/': 'Outrank' })[g]);
    assert.match(s.heading, /^Game night, /);
    assert.deepEqual(s.lines, [
      'Crosstalk: 3 games. Wins: Ana 2, Cy 2, Bo 1, Di 1',
      'Outrank: 3 games, 1 drawn. Wins: Ana 1, Bo 1',
      'Best clue: “orbit” by Di, for railway',
      'Biggest comeback: Bo came back from 4 spaces down',
    ]);
    assert.equal(s.text, [s.heading, ...s.lines].join('\n'));
    assert.equal(nightSummary([]), null);
  });

  test('older results, from before games said who won, are still counted', () => {
    const s = nightSummary([game(2, { at: now, winners: undefined, outcome: 'draw' }), game(1, { at: now - 1, winners: undefined })]);
    assert.deepEqual(s.lines, ['crosstalk/: 2 games, 1 drawn']);
  });

  /** The home page's card, as index.html has it. */
  function nightCard() {
    const doc = installDom();
    const box = make('section', { id: 'tonight', hidden: true },
      make('p', { class: 'when' }), make('ul', { class: 'lines' }),
      make('button', { 'data-act': 'copy-night' }), make('button', { 'data-act': 'share-night', hidden: true }), make('p', { role: 'status' }));
    doc.body.append(box);
    return box;
  }

  test('the home page’s card shows tonight as text, and copies it for the group chat', async () => {
    const box = nightCard();
    const copied = [];
    const nav = { clipboard: { writeText: async (t) => copied.push(t) } };
    const list = [game(1, { at: now - HOUR, winners: ['<img src=x onerror=alert(1)>'], highlight: { kind: 'clue', text: '“<b>”', size: 1 } })];
    showTonight(box, list, now, nav);
    assert.equal(box.hidden, false);
    assert.deepEqual(box.querySelector('.lines').children.map((li) => li.textContent), [
      'Crosstalk: 1 game. Wins: <img src=x onerror=alert(1)> 1', 'Best clue: “<b>”',
    ]);
    assert.ok(box.querySelectorAll('li').every((li) => !Object.hasOwn(li, 'innerHTML')), 'names and clues go in as text');
    assert.equal(box.querySelector('[data-act=share-night]').hidden, true, 'no share sheet here');
    box.querySelector('[data-act=copy-night]').click();
    await Promise.resolve();
    await Promise.resolve();
    assert.match(copied[0], /^Game night, .*\nCrosstalk: 1 game/);
    assert.match(box.querySelector('[role=status]').textContent, /Copied/);
  });

  test('where there’s a share sheet, it offers that too; and with no games tonight the card stays hidden', async () => {
    const box = nightCard();
    const shared = [];
    showTonight(box, [game(1, { at: now })], now, { clipboard: null, share: async (d) => shared.push(d) });
    box.querySelector('[data-act=share-night]').click();
    assert.equal(shared.length, 1);
    assert.match(shared[0].text, /Crosstalk: 1 game/);
    box.querySelector('[data-act=copy-night]').click();
    assert.match(box.querySelector('[role=status]').textContent, /didn’t allow/);
    const empty = nightCard();
    showTonight(empty, [game(1, { at: now - 2 * NIGHT_OVER })], now);
    assert.equal(empty.hidden, true);
    delete globalThis.document;
  });

  test('filled in again (Back to the home page), the card shows the night as it is now, and copies it once', async () => {
    const box = nightCard();
    const copied = [];
    const nav = { clipboard: { writeText: async (t) => copied.push(t) } };
    showTonight(box, [game(1, { at: now - HOUR, winners: ['Ana'] })], now, nav);
    box.querySelector('[data-act=copy-night]').click();
    await Promise.resolve();
    showTonight(box, [game(2, { at: now, winners: ['Bo'] }), game(1, { at: now - HOUR, winners: ['Ana'] })], now, nav);
    assert.deepEqual(box.querySelector('.lines').children.map((li) => li.textContent), ['Crosstalk: 2 games. Wins: Ana 1, Bo 1']);
    assert.equal(box.querySelector('[role=status]').textContent, '', 'the last copy’s message goes');
    box.querySelector('[data-act=copy-night]').click();
    await Promise.resolve();
    assert.equal(copied.length, 2, 'once a click');
    assert.match(copied[1], /2 games/);
    showTonight(box, [], now, nav);
    assert.equal(box.hidden, true, 'and with none now, it goes');
    delete globalThis.document;
  });
});

describe('head to head', () => {
  beforeEach(() => {
    window.localStorage.clear();
    playingAs('');
  });
  /** @param {number} n @param {Partial<import('../records.js').Result>} [extra] @returns {import('../records.js').Result} */
  const game = (n, extra = {}) => ({
    game: 'outrank/', key: `ROOMA:${n}`, room: 'ROOMA', outcome: 'won', summary: '', players: ['Me', 'Ana'], winners: ['Me'], ...extra,
  });
  const team = (n, extra = {}) => game(n, { game: 'crosstalk/', players: ['Me', 'Bo', 'Ana', 'Cy'], winners: ['Me', 'Bo'], ...extra });

  test('who won tells who was on the other side; a draw, or an older game, only in a game for two', () => {
    assert.deepEqual(opponents(game(1), ''), ['Ana']);
    assert.deepEqual(opponents(game(2, { outcome: 'lost', winners: ['Ana'] }), ''), ['Ana']);
    assert.deepEqual(opponents(game(3, { outcome: 'draw', winners: [] }), 'me'), ['Ana'], 'case aside');
    assert.equal(opponents(game(4, { outcome: 'draw', winners: [] }), ''), null, 'which name is mine?');
    assert.deepEqual(opponents(team(5), ''), ['Ana', 'Cy'], 'won: everyone who didn’t');
    assert.deepEqual(opponents(team(6, { outcome: 'lost', winners: ['Ana', 'Cy'] }), 'Me'), ['Ana', 'Cy'], 'lost: whoever won');
    assert.equal(opponents(team(7, { outcome: 'draw', winners: [] }), 'Me'), null, 'a drawn team game doesn’t say who was on which team');
    assert.deepEqual(opponents(game(8, { winners: undefined }), 'Me'), ['Ana'], 'from before results said who won');
    assert.equal(opponents(team(9, { winners: undefined }), 'Me'), null);
    assert.equal(opponents(game(10, { players: ['Sam', 'Sam'], winners: undefined }), 'Sam'), null, 'two of the same name: can’t tell');
  });

  test('each friend’s record, most games together first, game by game, leaving out games watched and practice', () => {
    const list = [
      game(1), game(2, { outcome: 'lost', winners: ['ana'] }), game(3, { outcome: 'draw', winners: [] }),
      team(4), team(5, { outcome: 'lost', winners: ['Ana', 'Cy'] }),
      game(6, { outcome: 'watched' }), game(7, { practice: true, players: ['Me', 'Bot'] }),
      team(8, { outcome: 'draw', winners: [] }), game(9, { winners: undefined, players: ['Me', 'Di'] }), game(10, { winners: undefined, players: ['X', 'Y'] }),
    ];
    const { rows, uncounted } = headToHead(list, 'Me');
    assert.deepEqual(rows, [
      { name: 'Ana', won: 2, lost: 2, drawn: 1, games: { 'outrank/': { won: 1, lost: 1, drawn: 1 }, 'crosstalk/': { won: 1, lost: 1, drawn: 0 } } },
      { name: 'Cy', won: 1, lost: 1, drawn: 0, games: { 'crosstalk/': { won: 1, lost: 1, drawn: 0 } } },
      { name: 'Di', won: 1, lost: 0, drawn: 0, games: { 'outrank/': { won: 1, lost: 0, drawn: 0 } } },
    ]);
    assert.equal(uncounted, 2, 'the drawn team game, and the old one this player wasn’t named in');
  });

  test('a result keeps the name its player went by, which head to head uses before this browser’s latest name', () => {
    playingAs('Me');
    noteResult(game(1, { outcome: 'draw', winners: [] }), 1000);
    playingAs('Someone else');
    noteResult(game(1, { outcome: 'draw', winners: [] }), 2000);
    assert.equal(results()[0].me, 'Me', 'kept as first noted');
    assert.deepEqual(headToHead(results(), 'Renamed').rows.map((r) => r.name), ['Ana']);
    noteResult(game(2, { me: 'Given' }), 3000);
    assert.equal(results()[0].me, 'Given', 'a game can say it itself');
  });

  test('each result noted is passed on, new or noted again, as it’s kept', () => {
    const seen = [];
    const stop = onNoted((r) => seen.push([r.key, r.winners]));
    noteResult(game(1));
    noteResult(game(1, { winners: ['Ana'] }));
    noteResult(/** @type {any} */ ({ key: 'x' }));
    stop();
    noteResult(game(2));
    assert.deepEqual(seen, [['ROOMA:1', ['Me']], ['ROOMA:1', ['Ana']]]);
  });

  test('the home page’s card says it as text, and how many games it couldn’t count', () => {
    const doc = installDom();
    const box = make('section', { id: 'vs', hidden: true }, make('ul', { class: 'rivals' }), make('p', { class: 'note' }));
    doc.body.append(box);
    showHeadToHead(box, [], 'Me');
    assert.equal(box.hidden, true, 'nothing to say');
    showHeadToHead(box, [game(1, { players: ['Me', '<b>Ana</b>'] }), game(2, { players: ['Me', '<b>Ana</b>'], outcome: 'lost', winners: ['<b>Ana</b>'] }),
      team(3, { players: ['Me', 'Bo', '<b>Ana</b>'] }), team(4, { outcome: 'draw', winners: [] })], 'Me');
    assert.equal(box.hidden, false);
    const items = box.querySelectorAll('.rivals li');
    assert.equal(items[0].textContent, 'You and <b>Ana</b>: 2 to 1Outrank 1 to 1 · Crosstalk 1 to 0', 'names as text, game by game under it');
    assert.equal(box.querySelector('b').textContent, '<b>Ana</b>');
    assert.equal(box.querySelector('.note').textContent, 'Not counted: 1 game that doesn’t say who was on the other side (older games, and drawn team games).');
    showHeadToHead(box, [game(1)], 'Me');
    assert.equal(box.querySelectorAll('.rivals li').length, 1, 'filled in again, not added to');
    assert.equal(box.querySelector('.rivals li').textContent, 'You and Ana: 1 to 0');
    assert.equal(box.querySelector('.note').hidden, true);
    delete globalThis.document;
  });
});

describe('the same person under two names', () => {
  beforeEach(() => window.localStorage.clear());
  /** @param {number} n @param {Partial<import('../records.js').Result>} [extra] @returns {import('../records.js').Result} */
  const game = (n, extra = {}) => ({
    game: 'outrank/', key: `ROOMA:${n}`, room: 'ROOMA', outcome: 'won', summary: 'Done.', players: ['Me', 'Ana'], winners: ['Me'], at: 1000 + n, ...extra,
  });

  test('a join counts one name as another, follows on, is kept on this device only, and each undoes on its own', () => {
    assert.deepEqual(nameJoins(), []);
    assert.equal(joinNames('Sammy', 'Sam'), true);
    assert.equal(joinNames(' sammy ', 'SAM'), false, 'one person already');
    assert.equal(joinNames('Sam', 'sam'), false);
    assert.equal(joinNames('', 'Sam'), false);
    assert.equal(joinNames('Samantha', 'Sammy'), true, 'joined to the person Sammy counts as');
    assert.deepEqual(nameJoins(), [{ name: 'Sammy', as: 'Sam' }, { name: 'Samantha', as: 'Sam' }]);
    const same = sameAs(nameJoins());
    assert.equal(same('samantha'), 'Sam');
    assert.equal(same('Bo'), 'Bo');
    assert.equal(unjoinName('sammy'), true);
    assert.deepEqual(nameJoins(), [{ name: 'Samantha', as: 'Sam' }], 'the other join stays');
    assert.equal(unjoinName('Nobody'), false);
    // what's kept is checked as it's read
    window.localStorage.setItem('gn-same', JSON.stringify([{ name: 'A', as: 'a' }, { name: 'x'.repeat(30), as: 'Bo' }, 'nonsense', { name: 'Cy' }, { name: 'X'.repeat(20), as: 'Di' }]));
    assert.deepEqual(nameJoins(), [{ name: 'x'.repeat(20), as: 'Bo' }], 'each name joined once');
    // and a loop can't hang anything: the join that would close it isn't kept
    window.localStorage.setItem('gn-same', JSON.stringify([{ name: 'A', as: 'B' }, { name: 'B', as: 'A' }]));
    assert.deepEqual(nameJoins(), [{ name: 'A', as: 'B' }]);
    assert.equal(sameAs(nameJoins())('A'), 'B');
    window.localStorage.setItem('gn-same', JSON.stringify([{ name: 'A', as: 'B' }, { name: 'B', as: 'C' }, { name: 'c', as: 'a' }, { name: 'D', as: 'A' }]));
    assert.deepEqual(nameJoins(), [{ name: 'A', as: 'B' }, { name: 'B', as: 'C' }, { name: 'D', as: 'A' }], 'C back to A would be a loop');
    assert.deepEqual(['A', 'B', 'C', 'D'].map(sameAs(nameJoins())), ['C', 'C', 'C', 'C']);
  });

  test('two names that played in the same game are two people, and can’t be joined', () => {
    // Ben (this browser) beat Cy, and Di; Cy and Di never played together
    const list = [game(2, { players: ['Ben', 'Di'], me: 'Ben' }), game(1, { players: ['Ben', 'Cy'], me: 'Ben' })];
    assert.equal(playedTogether(list, [], 'cy', 'BEN'), true);
    assert.equal(playedTogether(list, [], 'Cy', 'Di'), false);
    assert.equal(joinNames('Cy', 'Ben', list), false);
    assert.deepEqual(nameJoins(), []);
    assert.equal(joinNames('Cy', 'Di', list), true);
    // Di now counts Cy's games as theirs too, so Di and Ben have played together, as have Cy and Ben
    assert.equal(playedTogether(list, nameJoins(), 'Di', 'Ben'), true);
    assert.equal(joinNames('Di', 'Ben', list), false);
  });

  test('results with joins: each name as the person it counts as, each person once; the results themselves as noted', () => {
    const list = [game(1, { players: ['Me', 'Sammy', 'Sam'], winners: ['Sammy'], me: 'Me' })];
    const joined = withJoins(list, [{ name: 'Sammy', as: 'Sam' }]);
    assert.deepEqual([joined[0].players, joined[0].winners], [['Me', 'Sam'], ['Sam']]);
    assert.deepEqual(list[0].players, ['Me', 'Sammy', 'Sam']);
    assert.equal(withJoins(list, []), list);
  });

  test('on the home page, head to head counts them as one, past games show the name they count as, and Undo puts it back', () => {
    const doc = installDom();
    const vs = make('section', { id: 'vs', hidden: true }, make('ul', { class: 'rivals' }), make('p', { class: 'note' }), make('div', { class: 'same' }));
    const past = make('section', { id: 'past', hidden: true }, make('ul', { class: 'tallies' }), make('ul', { class: 'latest' }), make('button', { 'data-act': 'export' }));
    doc.body.append(vs, past);
    const list = [game(3, { players: ['Me', 'Bo'] }), game(2, { players: ['Me', 'Sam'], outcome: 'lost', winners: ['Sam'] }), game(1, { players: ['Me', '<b>Sammy</b>'] })];
    for (const r of [...list].reverse()) noteResult(r);
    showHeadToHead(vs, list, 'Me');
    const rows = () => vs.querySelectorAll('.rivals li').map((li) => li.textContent);
    assert.deepEqual(rows(), ['You and <b>Sammy</b>: 1 to 0', 'You and Bo: 1 to 0', 'You and Sam: 0 to 1']);
    assert.equal(vs.querySelector('.joins').hidden, true, 'no joins yet');
    const [count, as] = vs.querySelectorAll('select');
    assert.deepEqual(count.children.map((o) => o.textContent), ['<b>Sammy</b>', 'Bo', 'Me', 'Sam'], 'every name, as text');
    const join = vs.querySelector('.samerow button');
    count.value = 'Sam';
    as.value = 'Sam';
    join.click();
    assert.match(vs.querySelector('[role=status]').textContent, /Pick two different names/);
    count.value = '<b>Sammy</b>';
    join.click();
    assert.deepEqual(rows(), ['You and Sam: 1 to 1Also played as <b>Sammy</b>', 'You and Bo: 1 to 0']);
    assert.equal(vs.querySelector('.joins li').textContent, '<b>Sammy</b> counts as Sam. Undo');
    assert.match(vs.querySelector('[role=status]').textContent, /counts as Sam now/);
    assert.match(past.querySelector('.latest').children[2].textContent, /Done\. · Me, Sam$/, 'past games too');
    assert.deepEqual(count.children.map((o) => o.textContent), ['Bo', 'Me', 'Sam'], 'Sammy is Sam now');
    assert.deepEqual(JSON.parse(window.localStorage.getItem('gn-results')).map((r) => r.players[1]), ['Bo', 'Sam', '<b>Sammy</b>'], 'the games stay as noted');
    // undone: two people again, and focus goes on to the way to join names, not the top of the page
    vs.querySelector('.joins button').click();
    assert.equal(rows().length, 3);
    assert.equal(vs.querySelector('.joins').hidden, true);
    assert.equal(doc.activeElement, vs.querySelector('summary'));
    assert.match(past.querySelector('.latest').children[2].textContent, /Me, <b>Sammy<\/b>$/);
    delete globalThis.document;
  });

  /** The head-to-head card as the home page has it, with its heading, filled in from `list` for this browser's `me`. */
  function card(list, me) {
    const doc = installDom();
    const vs = make('section', { id: 'vs', hidden: true }, make('h2', { id: 'vs-h' }, 'Head to head'), make('ul', { class: 'rivals' }), make('p', { class: 'note' }), make('div', { class: 'same' }));
    doc.body.append(vs);
    for (const r of [...list].reverse()) noteResult(r);
    showHeadToHead(vs, list, me);
    const [count, as] = vs.querySelectorAll('select');
    return {
      doc, vs, count, as, join: vs.querySelector('.samerow button'),
      rows: () => vs.querySelectorAll('.rivals li').map((li) => li.textContent),
      said: () => vs.querySelector('[role=status]').textContent,
    };
  }

  test('on the home page, joining two names that played in the same game is refused, saying why', () => {
    // Ben (this browser) beat Cy, and Di
    const list = [game(2, { players: ['Ben', 'Di'], me: 'Ben' }), game(1, { players: ['Ben', 'Cy'], me: 'Ben' })];
    const { vs, count, as, join, rows, said } = card(list, 'Ben');
    assert.deepEqual(rows(), ['You and Cy: 1 to 0', 'You and Di: 1 to 0']);
    count.value = 'Cy';
    as.value = 'Ben';
    join.click();
    assert.equal(said(), 'Cy and Ben played in the same game, so they must be two different people.');
    assert.deepEqual(nameJoins(), [], 'not joined');
    assert.deepEqual(rows(), ['You and Cy: 1 to 0', 'You and Di: 1 to 0'], 'both games still counted');
    assert.equal(vs.querySelector('.note').hidden, true, 'nothing left uncounted');
    as.value = 'Di';
    join.click();
    assert.deepEqual(rows(), ['You and Di: 2 to 0Also played as Cy']);
    delete globalThis.document;
  });

  test('after a join, the two lists start on two different names, and focus isn’t lost when there’s nothing left to join', () => {
    const list = [game(3, { players: ['Me', 'Cy'] }), game(2, { players: ['Me', 'Bo'] }), game(1, { players: ['Me', 'Ana'] })];
    const c = card(list, 'Me');
    assert.deepEqual([c.count.value, c.as.value], ['Ana', 'Bo'], 'the first two names to start with');
    c.count.value = 'Bo';
    c.as.value = 'Ana';
    c.join.click();
    assert.match(c.said(), /Bo counts as Ana now/);
    assert.deepEqual(c.count.children.map((o) => o.textContent), ['Ana', 'Cy', 'Me']);
    assert.deepEqual([c.count.value, c.as.value], ['Cy', 'Ana'], 'Bo is gone: the first list moves on to a name the other hasn’t got');
    delete globalThis.document;
    window.localStorage.clear();
    // two names from games of one player each (as a browser can have from before games kept who was in them):
    // once they're joined there's nothing left to join, and focus goes to the card's heading
    const d = card([game(2, { players: ['Ana'], me: 'Ana' }), game(1, { players: ['Bo'], me: 'Bo' })], 'Ana');
    d.join.focus();
    d.join.click();
    assert.match(d.said(), /Ana counts as Bo now/);
    assert.equal(d.vs.querySelector('details').hidden, true);
    assert.equal(d.doc.activeElement, d.vs.querySelector('h2'), 'on the card’s heading, not the top of the page');
    delete globalThis.document;
  });
});

describe('taking the room to another game', () => {
  test('the host sees every other game, and a second click is asked for', () => {
    const box = moveRoomBox('outrank/', null);
    assert.match(box, /data-act="move-game" data-game="crosstalk\/"/);
    assert.doesNotMatch(box, /data-game="outrank\/"/);
    assert.match(box, />Crosstalk</);
    const armed = moveRoomBox('outrank/', { key: 'move:crosstalk/', at: Date.now() });
    assert.match(armed, /Sure\? Take everyone to Crosstalk/);
  });
});

describe('finding a room from its code', () => {
  beforeEach(() => {
    resetNetwork();
    mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
  });
  afterEach(() => mock.timers.reset());
  /** A game's open room, as the connection service sees it. */
  const openRoom = (path, code) => new Peer(GAMES.find((g) => g.path === path).idPrefix + code.toLowerCase());

  test('the game whose room has the code is found, and the probe’s connections close again', async () => {
    const host = openRoom('outrank/', 'ABCDE');
    tick(5);
    const asking = findRoom('ABCDE');
    tick(30);
    assert.deepEqual(await asking, { found: ['outrank/'], trouble: false });
    tick(10);
    assert.ok(host.conns.every((c) => !c.open), 'nothing is left connected to the room');
  });

  test('a code no game has is said so', async () => {
    const asking = findRoom('QWERT');
    tick(30);
    assert.deepEqual(await asking, { found: [], trouble: false });
  });

  test('a room slow to answer still counts once the service hasn’t turned the code down', async () => {
    openRoom('crosstalk/', 'SLOWW');
    tick(5);
    hangConnects(1); // the first game asked (Crosstalk) neither connects nor fails
    const asking = findRoom('SLOWW', { sureAfter: 200 });
    tick(250);
    assert.deepEqual(await asking, { found: ['crosstalk/'], trouble: false });
  });

  test('with the connection service out of reach, nothing is known', async () => {
    failSignIn(GAMES.length);
    const asking = findRoom('ABCDE');
    tick(30);
    assert.deepEqual(await asking, { found: [], trouble: true });
  });

  test('when one game can be asked and the other can’t, “no such room” isn’t the answer', async () => {
    failSignIn(1); // the first game's question can't reach the service; the second is told nobody has the code
    const asking = findRoom('ABCDE');
    tick(30);
    assert.deepEqual(await asking, { found: [], trouble: true });
  });

  test('the PeerJS script loaded on demand is the one the game pages load', () => {
    for (const path of GAMES.map((g) => g.path)) {
      const html = readFileSync(new URL(`../../${path}index.html`, import.meta.url), 'utf8');
      assert.ok(html.includes(`src="${PEER_SCRIPT.src}" integrity="${PEER_SCRIPT.integrity}"`), `${path} loads the same file`);
    }
  });
});

describe('keeping the host’s screen on', () => {
  /** A stand-in for navigator.wakeLock: counts requests and releases. */
  function fakeNav({ refuse = false } = {}) {
    const n = { requests: 0, releases: 0 };
    n.wakeLock = {
      request: () => {
        n.requests++;
        if (refuse) return Promise.reject(new Error('not allowed'));
        const handlers = [];
        n.last = {
          release() {
            n.releases++;
            for (const h of handlers) h();
            return Promise.resolve();
          },
          addEventListener: (e, h) => e === 'release' && handlers.push(h),
        };
        return Promise.resolve(n.last);
      },
    };
    return n;
  }
  const visible = { visibilityState: 'visible' }, hidden = { visibilityState: 'hidden' };
  const settle = () =>
    new Promise((r) => {
      setImmediate(r);
    });
  afterEach(async () => {
    keepAwake(false, fakeNav());
    await settle();
  });

  test('a lock is taken while wanted, once, and let go when not', async () => {
    const nav = fakeNav();
    keepAwake(true, nav, visible);
    keepAwake(true, nav, visible);
    await settle();
    assert.equal(nav.requests, 1);
    assert.ok(holdingWakeLock());
    keepAwake(false, nav, visible);
    assert.equal(nav.releases, 1);
    assert.ok(!holdingWakeLock());
  });

  test('a hidden page doesn’t ask; on coming back it does, and after the browser lets go it asks again', async () => {
    const nav = fakeNav();
    keepAwake(true, nav, hidden);
    await settle();
    assert.equal(nav.requests, 0);
    keepAwake(true, nav, visible);
    await settle();
    assert.equal(nav.requests, 1);
    nav.last.release(); // as the browser does when the page is hidden
    assert.ok(!holdingWakeLock());
    keepAwake(true, nav, visible);
    await settle();
    assert.equal(nav.requests, 2);
  });

  test('a browser without wake locks, or one that refuses, is fine', async () => {
    assert.doesNotThrow(() => keepAwake(true, {}, visible));
    const nav = fakeNav({ refuse: true });
    keepAwake(true, nav, visible);
    await settle();
    assert.ok(!holdingWakeLock());
    keepAwake(true, nav, visible);
    await settle();
    assert.equal(nav.requests, 2, 'it can ask again later');
  });
});

describe('copying a picture, to paste into a chat', () => {
  const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  /**
   * A stand-in clipboard: keeps what each write was given, and can refuse the first one.
   * @param {{ refuse?: string }} [o]
   */
  function fakeClipboard({ refuse = '' } = {}) {
    const writes = [];
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        clipboard: {
          write: async (items) => {
            writes.push(items);
            if (refuse && writes.length === 1) throw Object.assign(new Error('no'), { name: refuse });
          },
        },
      },
    });
    /** @type {any} */ (globalThis).ClipboardItem = class {
      constructor(parts) {
        this.parts = parts;
      }
    };
    return writes;
  }
  afterEach(() => {
    if (real) Object.defineProperty(globalThis, 'navigator', real);
    else delete /** @type {any} */ (globalThis).navigator;
    delete /** @type {any} */ (globalThis).ClipboardItem;
  });

  test('only where the browser has a clipboard that takes pictures', () => {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
    assert.equal(canCopyPicture(), false);
    fakeClipboard();
    assert.equal(canCopyPicture(), true);
  });

  test('the clipboard is asked at once with a PNG to follow, and gets the picture', async () => {
    const writes = fakeClipboard();
    const file = new Blob(['picture'], { type: 'image/png' });
    let ready;
    const coming = new Promise((r) => {
      ready = r;
    });
    const copied = copyPicture(coming);
    assert.equal(writes.length, 1, 'asked before the picture is ready, still inside the tap');
    ready(file);
    await copied;
    const png = writes[0][0].parts['image/png'];
    assert.equal(await png, file);
  });

  test('a browser that won’t wait for the picture gets it once it’s ready; one that says no is left alone', async () => {
    let writes = fakeClipboard({ refuse: 'TypeError' });
    const file = new Blob(['picture'], { type: 'image/png' });
    await copyPicture(file);
    assert.equal(writes.length, 2);
    assert.equal(writes[1][0].parts['image/png'], file);
    writes = fakeClipboard({ refuse: 'NotAllowedError' });
    await assert.rejects(copyPicture(file), { name: 'NotAllowedError' });
    assert.equal(writes.length, 1);
  });
});
