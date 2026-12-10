// Tests for the daily deal in this browser (daily.js): the results kept by date, the runs of days played
// and won, and reading back a friend's copied result. Run with: node --test
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { page } from '../../common/testing/dom-stub.js';
import { newGame, addPlayer, act, expire, openingCols, viewFor } from '../js/rules.js';
import { state, render, cleanView, dailyText, compareView, compareFound, dailyRunText } from '../js/ui.js';
import { realDay, shiftDay, cleanResult, dailyResults, noteDaily, dailyRuns, dailyResultOf, readDaily, boardText, DAILY_KEEP, MAX_PASTE } from '../js/daily.js';
import { DAILY_KEY } from '../js/keys.js';
import { esc } from '../../common/dom.js';

const DAY = new Date(2026, 11, 9, 12).getTime(); // noon on Wednesday 9 December, on this computer's calendar
const HOURS = 3600 * 1000;

/** A stand-in for localStorage. */
function store(data = {}) {
  return {
    data,
    getItem(k) {
      return Object.hasOwn(this.data, k) ? this.data[k] : null;
    },
    setItem(k, v) {
      this.data[k] = String(v);
    },
  };
}

/** A whole result, as it's kept. */
const result = (outcome = 'won', more = {}) => ({ outcome, mine: 3, bot: 1, acc: 80, board: 'B' + '.'.repeat(18) + 'RRR...', rules: 'standard', ...more });

/** A view as it arrives from the host, cleaned as the page does. */
const viewOf = (S, id, now = DAY) => cleanView(JSON.parse(JSON.stringify(viewFor(S, id, now))));

/** Ana's daily deal on 9 December, played out against the bot (she plays her first card that can go anywhere), with Cy watching. */
function dailyPlayed() {
  const S = newGame('ABCDE', 'h');
  addPlayer(S, 'h', 'Ana');
  addPlayer(S, 'w', 'Cy');
  assert.equal(act(S, 'w', { type: 'seat', seat: null }), null); // the daily deal is Ana against the bot
  let now = DAY;
  assert.equal(act(S, 'h', { type: 'daily' }, { now }), null);
  for (let i = 0; i < 400 && S.phase !== 'over'; i++) {
    now += 1300;
    if (S.phase === 'opening' && !S.opening.picks.R) act(S, 'h', { type: 'open', card: S.hands.R[0], col: openingCols(S.board, 'R', S.opening.round)[0] }, { now });
    else if (S.phase === 'play' && S.turn === 'R') act(S, 'h', { type: 'discard', card: S.hands.R[0] }, { now });
    else expire(S, now);
  }
  assert.equal(S.phase, 'over');
  return S;
}

describe('the daily deal in this browser', () => {
  test('dates: real ones only, counted on this device’s calendar across months and years', () => {
    assert.ok(realDay('2026-12-09') && realDay('2028-02-29'));
    for (const bad of ['2026-02-30', '2026-13-01', '2026-12-9', '20261209', '', null, 20261209, '__proto__']) assert.equal(realDay(bad), false, String(bad));
    assert.deepEqual([shiftDay('2026-12-31', 1), shiftDay('2027-01-01', -1), shiftDay('2026-03-01', -1), shiftDay('2026-12-09', 0)], ['2027-01-01', '2026-12-31', '2026-02-28', '2026-12-09']);
  });

  test('a result is kept whole or not at all', () => {
    assert.deepEqual(cleanResult(result()), result());
    assert.deepEqual(cleanResult({ ...result(), acc: undefined, rules: 'nope', extra: '<b>' }), { ...result(), acc: null, rules: 'standard' });
    for (const bad of [null, 'won', [], { ...result(), outcome: 'cheated' }, { ...result(), mine: -1 }, { ...result(), mine: 20, bot: 10 }, { ...result(), bot: 1.5 },
      { ...result(), acc: 101 }, { ...result(), acc: '80' }, { ...result(), board: 'RRR' }, { ...result(), board: 'X'.repeat(25) }]) {
      assert.equal(cleanResult(bad), null, JSON.stringify(bad));
    }
  });

  test('each date keeps its first result only; nothing after tomorrow; and only the latest year', () => {
    const s = store();
    assert.equal(noteDaily('2026-12-09', result('lost'), DAY, s), true);
    assert.equal(noteDaily('2026-12-09', result('won'), DAY, s), false, 'played again: the first try stands');
    assert.equal(dailyResults(DAY, s)['2026-12-09'].outcome, 'lost');
    assert.equal(noteDaily('2026-12-10', result(), DAY, s), true, 'the host can be a day ahead');
    assert.equal(noteDaily('2026-12-11', result(), DAY, s), false, 'but no further');
    assert.equal(noteDaily('2026-12-08', { outcome: 'won' }, DAY, s), false, 'not a whole result');
    assert.equal(noteDaily('2026-02-30', result(), DAY, s), false, 'not a real date');
    // a year and more of days, each noted on its own day: the oldest go
    const t = store();
    const noonOn = (key) => new Date(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8), 12).getTime();
    for (let k = DAILY_KEEP + 4; k >= 0; k--) noteDaily(shiftDay('2026-12-09', -k), result(), noonOn(shiftDay('2026-12-09', -k)), t);
    const kept = Object.keys(dailyResults(DAY, t)).sort();
    assert.deepEqual([kept.length, kept[0], kept[kept.length - 1]], [DAILY_KEEP, shiftDay('2026-12-09', -(DAILY_KEEP - 1)), '2026-12-09']);
  });

  test('only a deal dated yesterday to tomorrow on this device is kept, so a doctored host can’t plant a run', () => {
    const s = store();
    assert.equal(noteDaily('2026-12-08', result(), DAY, s), true, 'the host can be a day behind, or the deal started before midnight');
    assert.equal(noteDaily('2026-12-07', result(), DAY, s), false, 'but no further back');
    // a host's page changed to send a week of wins, a year ago, and far ahead: none of it is kept
    for (let k = 2; k < 9; k++) assert.equal(noteDaily(shiftDay('2026-12-09', -k), result(), DAY, s), false);
    for (const far of ['2025-12-09', '2099-01-01']) assert.equal(noteDaily(far, result(), DAY, s), false, far);
    assert.deepEqual(Object.keys(dailyResults(DAY, s)), ['2026-12-08']);
    assert.deepEqual(dailyRuns(dailyResults(DAY, s), DAY), { days: 1, wins: 1, today: false });
    // the window moves with this device's own clock: just after midnight, the day before is still yesterday
    const late = new Date(2026, 11, 10, 0, 5).getTime();
    assert.equal(noteDaily('2026-12-09', result(), late, s), true);
    assert.equal(noteDaily('2026-12-11', result(), late, s), true);
    assert.equal(noteDaily('2026-12-12', result(), late, s), false);
  });

  test('junk in storage is left out, and doesn’t stop a new result being kept', () => {
    for (const junk of ['nonsense', '[1,2]', 'null', '"text"', '42']) assert.deepEqual(dailyResults(DAY, store({ [DAILY_KEY]: junk })), {}, junk);
    const saved = JSON.stringify({ '2026-12-08': result(), 'yesterday': result(), '2026-12-07': { outcome: 'won' }, '2099-01-01': result() });
    const s = store({ [DAILY_KEY]: `${saved.slice(0, -1)},"__proto__":${JSON.stringify(result())}}` });
    assert.deepEqual(Object.keys(dailyResults(DAY, s)), ['2026-12-08']);
    assert.equal(noteDaily('2026-12-09', result(), DAY, s), true);
    assert.deepEqual(Object.keys(JSON.parse(s.data[DAILY_KEY])).sort(), ['2026-12-08', '2026-12-09'], 'the junk is gone once something is kept');
    assert.deepEqual(dailyResults(DAY, null), {}, 'no storage at all (a private window, say)');
  });

  test('the runs: days in a row played and won, up to today, or yesterday while today’s is still to play', () => {
    const on = (list) => Object.fromEntries(list.map(([d, o]) => [d, result(o)]));
    assert.deepEqual(dailyRuns({}, DAY), { days: 0, wins: 0, today: false });
    const three = on([['2026-12-09', 'won'], ['2026-12-08', 'won'], ['2026-12-07', 'lost'], ['2026-12-05', 'won']]);
    assert.deepEqual(dailyRuns(three, DAY), { days: 3, wins: 2, today: true }, 'a missed day (the 6th) ends both');
    assert.deepEqual(dailyRuns(three, DAY + 24 * HOURS), { days: 3, wins: 2, today: false }, 'the next day, before playing it, the run still stands');
    assert.deepEqual(dailyRuns(three, DAY + 48 * HOURS), { days: 0, wins: 0, today: false }, 'a day missed: it’s over');
    assert.deepEqual(dailyRuns(on([['2026-12-09', 'draw'], ['2026-12-08', 'won']]), DAY), { days: 2, wins: 0, today: true }, 'a day not won ends the run of wins');
    assert.deepEqual(dailyRuns(on([['2026-12-31', 'won'], ['2027-01-01', 'resigned']]), new Date(2027, 0, 1, 9).getTime()), { days: 2, wins: 0, today: true }, 'across a new year');
  });

  test('the first page says so, plainly', () => {
    const on = (list) => Object.fromEntries(list.map(([d, o]) => [d, result(o)]));
    assert.match(dailyRunText({}, DAY), /One shuffle a day against the Hard bot[^]*to start a run\./);
    assert.match(dailyRunText(on([['2026-12-01', 'won']]), DAY), /^<p>No run going: you last played the daily deal on [^<]*1[^<]*\. Create a room and press <b>Play today’s daily deal<\/b> to start a new one\.<\/p>$/);
    const html = dailyRunText(on([['2026-12-08', 'won'], ['2026-12-07', 'won'], ['2026-12-06', 'lost']]), DAY);
    assert.match(html, /<p class="runs"><span class="runfig"><b>3<\/b> played<\/span> <span class="runfig"><b>2<\/b> won<\/span><\/p>/);
    assert.match(html, /Days in a row, up to yesterday\. Play today’s to keep the run going\./);
    assert.match(dailyRunText(on([['2026-12-09', 'lost']]), DAY), /<b>1<\/b> played[^]*<b>0<\/b> won[^]*Days in a row, up to today\. Today’s is played: come back tomorrow/);
  });

  test('a daily deal you played is noted from its result; someone watching notes nothing', () => {
    const S = dailyPlayed();
    const V = viewOf(S, 'h');
    const r = dailyResultOf(V);
    assert.deepEqual(Object.keys(r), ['outcome', 'mine', 'bot', 'acc', 'board', 'rules']);
    assert.deepEqual([r.mine, r.bot, r.board, r.rules], [V.spaces.R, V.spaces.B, boardText(S.board), 'standard']);
    assert.equal(r.outcome, S.winner === 'R' ? 'won' : S.winner === 'draw' ? 'draw' : 'lost');
    assert.equal(dailyResultOf(viewOf(S, 'w')), null, 'Cy only watched');
    S.daily = null;
    assert.equal(dailyResultOf(viewOf(S, 'h')), null, 'an ordinary game isn’t a daily deal');
  });

  test('a copied result reads back as it was kept, and the copy gives the date as numbers', () => {
    const S = dailyPlayed();
    const V = viewOf(S, 'h');
    const text = dailyText(V);
    assert.match(text, /\(deal 2026-12-09\)\.$/);
    const found = readDaily(text);
    assert.equal(found.error, null);
    assert.deepEqual(found.result, { ...dailyResultOf(V), date: '2026-12-09', name: '' });
    // as a chat app might pass it on: Windows line ends, spaces, the marks that ask for colored squares, and the
    // chat's own words around it
    const mangled = `[10:42] Ana:\r\n${text.split('\n').map((l) => `  ${l.replace(/⬛/g, '⬛️').replace(/⬜/g, '⬜️')} `).join('\r\n')}\r\nnice one`;
    assert.deepEqual(readDaily(mangled).result, found.result);
    // quoted in a reply, as mail and some chat apps do, once or a quote of a quote; and with non-breaking spaces
    const lines = text.split('\n');
    for (const quoted of [lines.map((l) => `> ${l}`), lines.map((l) => `>${l}`), lines.map((l) => `> > ${l}`), ['On Wed, Ana wrote:', ...lines.map((l) => `> ${l}`)]]) {
      assert.deepEqual(readDaily(quoted.join('\n')), { result: found.result, error: null }, quoted[0]);
    }
    assert.ok(text.includes(' '));
    assert.deepEqual(readDaily(text.replace(/ /g, '\u00a0')), { result: found.result, error: null }, 'non-breaking spaces');
    assert.deepEqual(readDaily(lines.map((l) => `>\u00a0${l.replace(/ /g, '\u00a0')}`).join('\n')), { result: found.result, error: null }, 'both');
    // copied by someone who watched, it names who played; quoted, the name is still only theirs
    const watched = readDaily(dailyText(viewOf(S, 'w')));
    assert.equal(watched.result.name, 'Ana');
    assert.equal(readDaily(dailyText(viewOf(S, 'w')).split('\n').map((l) => `> ${l}`).join('\n')).result.name, 'Ana');
  });

  test('anything else is turned away with a plain message', () => {
    const good = ['Outrank daily deal, Wed 9 Dec (Cut-off spaces don’t score)', 'Beat the Hard bot, 3 spaces to 1. Accuracy 91%.', '⬛⬜⬜⬜⬜', '⬜⬜⬜⬜⬜', '⬜⬜⬜⬜⬜', '⬜⬜⬜⬜⬜',
      '🟥🟥🟥🟥⬜', 'Paste this into Outrank to compare it with yours (deal 2026-12-09).'];
    const text = (change = (l) => l) => change(good.slice()).join('\n');
    const ok = readDaily(text());
    assert.deepEqual(ok.result, { outcome: 'won', mine: 3, bot: 1, acc: 91, board: 'B' + '.'.repeat(19) + 'RRRR.', rules: 'cutoff', date: '2026-12-09', name: '' },
      'under cut-off spaces, a space held but cut off doesn’t count');
    const wrong = {
      '': /Paste a friend’s copied result first/,
      [text() + ' '.repeat(2000)]: /too long/,
      'hello there': /isn’t an Outrank daily deal result/,
      [text() + '\n' + text()]: /more than one result/,
      [text((l) => l.slice(0, -1))]: /doesn’t say which day’s deal it was/,
      [text().replace('2026-12-09', '2026-02-30')]: /isn’t a real one/,
      [text().replace('Beat the Hard bot', 'Played')]: /doesn’t say how the game went/,
      [text((l) => l.filter((x, i) => i !== 3))]: /board in that result is missing or broken/,
      [text().replace('⬛⬜⬜⬜⬜', '⬛⬛⬜⬜⬜').replace('(Cut-off spaces don’t score)', '')]: /board and the score in that result don’t agree/,
      [text().replace('Accuracy 91%', 'Accuracy 191%')]: /accuracy in that result can’t be right/,
      [text().replace('3 spaces to 1', '20 spaces to 10')]: /score in that result can’t be right/,
    };
    for (const [bad, why] of Object.entries(wrong)) {
      const found = readDaily(bad);
      assert.equal(found.result, null, bad);
      assert.match(found.error, why, bad);
    }
    for (const junk of [null, undefined, 42, {}, ['Outrank daily deal']]) assert.match(readDaily(junk).error, /Paste a friend’s copied result first/);
  });

  test('side by side: both boards and accuracies, with a friend’s name kept as plain text', () => {
    const theirs = { ...result('lost', { mine: 1, bot: 3, acc: 60, board: 'BBB' + '.'.repeat(21) + 'R' }), date: '2026-12-09', name: '<img src=x onerror=alert(1)>' };
    const html = compareView(theirs, result('won'), DAY);
    assert.ok(!html.includes('<img'), 'the name is escaped');
    assert.match(html, /<h3>The daily deal for [^<]+, side by side<\/h3>/);
    const sides = [...html.matchAll(/<div class="miniboard" role="img" aria-label="([^"]+): the final board, Red (\d+) spaces, Black (\d+), (\d+) empty">((?:<i[^>]*><\/i>){25})<\/div><figcaption><b>([^<]+)<\/b> ([^<]+)<\/figcaption>/g)];
    assert.deepEqual(sides.map((m) => [m[6], m[7], m[2], m[3], m[4]]), [['You', 'beat the bot, 3 to 1 · Accuracy 80%', '3', '1', '21'], ['&lt;img src=x onerror=alert(1)&gt;', 'lost to the bot, 1 to 3 · Accuracy 60%', '1', '3', '21']]);
    assert.equal(sides[1][1], '&lt;img src=x onerror=alert(1)&gt;', 'escaped in the board’s label too');
    assert.match(sides[0][5], /^<i class="own-B"><\/i>(?:<i><\/i>){18}(?:<i class="own-R"><\/i>){3}(?:<i><\/i>){3}$/, 'Black’s home row first, as in the copied text');
    assert.match(html, /<p>You held 2 spaces more than &lt;img[^<]*\.<\/p>/);
    // no result of your own for that day: theirs alone, and why
    const alone = compareView({ ...theirs, name: '' }, null, DAY);
    assert.match(alone, /<b>Your friend<\/b>/);
    assert.match(alone, /You haven’t played today’s deal in this browser, so there’s nothing of yours to put beside it yet\. Play it, then compare\./);
    assert.match(compareView({ ...theirs, rules: 'twoace' }, result(), DAY), /<small>A 2 beats an ace<\/small>[^]*You played under different rules/);
    assert.equal(compareFound({ result: null, error: 'That isn’t <b>it</b>.' }, null), '<p class="err">That isn’t &lt;b&gt;it&lt;/b&gt;.</p>');
  });

  test('after a daily deal you played, a box to compare a friend’s result; not for someone watching', () => {
    const S = dailyPlayed();
    const draw = (id) => {
      state.view = viewOf(S, id, Date.now());
      render();
      return page();
    };
    for (const key of Object.keys(state.local)) delete state.local[key];
    let html = draw('h');
    assert.match(html, /<details class="recap cmpbox" id="cmpbox"><summary id="cmpsum">Compare with a friend’s result<\/summary>/);
    assert.match(html, /<textarea id="cmppaste" rows="4" maxlength="2000" data-keep aria-label="A friend’s copied result"[^>]*><\/textarea>/);
    assert.equal(MAX_PASTE, 2000, 'the same as outrank/index.html’s box on the first page');
    assert.ok(!draw('w').includes('id="cmpbox"'), 'Cy watched');
    // a friend's result, pasted and compared: it opens with the two side by side, and what was typed stays
    const friend = dailyText(viewOf(S, 'w')).replace(/^.*beat|^.*drew with|^.*lost to/m, 'Bo <i>x</i> lost to');
    state.local.cmppaste = friend;
    state.local.cmp = { ...readDaily(friend), game: S.gameId };
    state.local.cmpOpen = S.gameId;
    html = draw('h');
    assert.match(html, /<details class="recap cmpbox" id="cmpbox" open>/);
    assert.ok(html.includes(`>${esc(friend)}</textarea>`), 'the pasted text, escaped');
    assert.match(html, /<figcaption><b>You<\/b>[^]*<figcaption><b>Bo &lt;i&gt;x&lt;\/i&gt;<\/b> lost to the bot/);
    // a Compare from another game is left behind
    state.local.cmp.game = 'other';
    assert.ok(!draw('h').includes('class="compare"'));
    // and so is the pasted text: the next game (today's deal again, say) starts with the box empty
    state.local.cmppaste = friend;
    assert.equal(act(S, 'h', { type: 'daily' }, { now: DAY + HOURS }), null);
    draw('h');
    assert.equal(state.local.cmppaste, '');
    state.local.cmppaste = 'typed during the game';
    draw('h');
    assert.equal(state.local.cmppaste, 'typed during the game', 'the same game keeps what was typed');
  });
});
