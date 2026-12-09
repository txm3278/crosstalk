// Tests for the site-wide pieces: the symbol by your name, the record of past games, taking a
// room to another game, finding a room from its code, and keeping the host's screen on.
import { resetNetwork, failSignIn, hangConnects, Peer } from '../testing/fake-peer.js'; // also a stand-in for the browser's storage
import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MARKS, MARK_NAMES, cleanMark, savedMark, saveMark, markHtml } from '../profile.js';
import { results, noteResult, resultsSummary, resultsCsv, sawItEnd, MAX_RESULTS } from '../records.js';
import { GAMES, moveRoomBox } from '../games.js';
import { findRoom, PEER_SCRIPT } from '../probe.js';
import { keepAwake, holdingWakeLock } from '../awake.js';
import { tallyText, showResults } from '../home.js';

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
      { game: 'outrank/', played: 3, won: 1, lost: 1, draw: 1, watched: 1 },
      { game: 'crosstalk/', played: 1, won: 1, lost: 0, draw: 0, watched: 0 },
    ]);
    assert.equal(tallyText(resultsSummary(list)[0]), '3 played · 1 won · 1 lost · 1 drawn · 1 watched');
    assert.equal(tallyText(resultsSummary(list)[1]), '1 played · 1 won');
  });

  test('the export quotes what needs it, and names that look like formulas open as text', () => {
    const csv = resultsCsv([result(1, { at: Date.UTC(2026, 11, 9, 20), summary: 'Ana said "hi", then won', players: ['=HYPERLINK("x")', 'Bo'] })], (g) => g.toUpperCase());
    const [head, row] = csv.trim().split('\r\n');
    assert.equal(head, 'Date,Game,Room,Outcome,Summary,Players');
    assert.equal(row, '2026-12-09T20:00:00.000Z,OUTRANK/,ROOMA,won,"Ana said ""hi"", then won","\'=HYPERLINK(""x""); Bo"');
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
