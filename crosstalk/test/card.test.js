// Tests for the picture of a finished game: what it shows (cardContent in ui.js) and where everything goes
// (cardLayout in card.js). The drawing itself needs a browser's canvas; here a stand-in measures text.
// Run with: node --test
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import '../../common/testing/dom-stub.js';
import { newGame, addPlayer, act, viewFor, members, TEAMS, OPP } from '../js/rules.js';
import { cleanView, cardContent } from '../js/ui.js';
import { cardLayout, fitText, wrapText, shrinkFont, namesList, CARD_WIDTH, CARD_FONTS, CARD_COLORS, MARK } from '../js/card.js';

/** Text about as wide as a canvas would draw it: each character a little over half the font's size. */
const measure = (text, font) => [...text].length * +/(\d+)px/.exec(font)[1] * 0.56;
const look = (S, id) => cleanView(JSON.parse(JSON.stringify(viewFor(S, id))));
const texts = (layout) => layout.ops.filter((op) => op.type === 'text').map((op) => op.text);

/** Every shape and line of a layout fits on the card, each line in the space it was fitted to. */
function allInside(layout) {
  for (const op of layout.ops) {
    if (op.type === 'rect') assert.ok(op.x >= 0 && op.y >= 0 && op.x + op.w <= CARD_WIDTH + 0.5 && op.y + op.h <= layout.height + 0.5, JSON.stringify(op));
    else {
      assert.ok(measure(op.text, op.font) <= op.max + 0.5, `“${op.text}” is wider than its space`);
      assert.ok(op.y > 0 && op.y < layout.height, `“${op.text}” is on the card`);
      const left = op.align === 'right' ? op.x - measure(op.text, op.font) : op.align === 'center' ? op.x - measure(op.text, op.font) / 2 : op.x;
      assert.ok(left >= 0 && left + measure(op.text, op.font) <= CARD_WIDTH + 0.5, `“${op.text}” fits across the card`);
    }
  }
}

/**
 * The strip of rounds, as drawn: each round's number (x: the middle of its place, y: its line), each team's lane
 * (y: the middle of the lane, from its name), and the marks in it (cx, cy: their middle), intercepts and fumbles.
 */
function strip(layout) {
  const ops = layout.ops;
  const numbers = ops.filter((op) => op.type === 'text' && op.font === CARD_FONTS.small && /^\d+$/.test(op.text)).map((op) => ({ r: +op.text, x: op.x, y: op.y }));
  const lanes = ops.filter((op) => op.type === 'text' && op.font === CARD_FONTS.small && (op.text === 'Coral' || op.text === 'Cobalt'))
    .map((op) => ({ name: op.text, y: op.y - 26 * 0.36 }));
  const marks = (fill) => ops.filter((op) => op.type === 'rect' && op.w === MARK && op.h === MARK && op.r === MARK / 2 && op.fill === fill)
    .map((op) => ({ cx: op.x + MARK / 2, cy: op.y + MARK / 2 }));
  return { numbers, lanes, intercepts: marks(CARD_COLORS.sun), fumbles: marks(CARD_COLORS.bad) };
}

/** Where a mark is: the team whose lane it's in, and the round it's under (the nearest of each). */
function placeOf({ numbers, lanes }, m) {
  const near = (list, d) => list.reduce((a, b) => (d(b) < d(a) ? b : a));
  const lane = near(lanes, (l) => Math.abs(l.y - m.cy));
  const above = numbers.filter((n) => n.y < m.cy);
  const row = Math.max(...above.map((n) => n.y));
  const n = near(above.filter((x) => x.y === row), (x) => Math.abs(x.x - m.cx));
  assert.ok(Math.abs(lane.y - m.cy) < 1, 'in the middle of its lane');
  return `${lane.name} ${n.r}`;
}

/** A game Coral wins by intercepting in rounds 2 and 3: the host (h) and Sam (p3) on Coral, Pat (p2) and Alex (p4) on Cobalt. */
function finished() {
  const S = newGame('ABCDE', 'h');
  for (const [id, name] of [['h', 'Host'], ['p2', 'Pat'], ['p3', 'Sam'], ['p4', 'Alex']]) addPlayer(S, id, name);
  assert.equal(act(S, 'h', { type: 'start' }), null);
  const guesser = (k) => members(S, k).find((id) => id !== S.teams[k].enc);
  for (let r = 1; S.phase !== 'over'; r++) {
    for (const k of TEAMS) assert.equal(act(S, S.teams[k].enc, { type: 'clues', clues: [`zq${r}a`, `zq${r}b`, `zq${r}c`] }), null);
    for (const k of TEAMS) {
      const g = guesser(k), O = S.teams[OPP[k]].code;
      S.teams[k].code.forEach((v, i) => act(S, g, { type: 'pick', k: 'decode', i, v }));
      if (r > 1) (k === 'A' ? O : [O[1], O[0], O[2]]).forEach((v, i) => act(S, g, { type: 'pick', k: 'intercept', i, v }));
      assert.equal(act(S, g, { type: 'lock' }), null);
    }
    for (const k of TEAMS) if (S.phase === 'reveal') act(S, members(S, k)[0], { type: 'next' });
  }
  return S;
}

describe('the picture of the result', () => {
  test('shows the result, each team’s score, players and words, and the clue worth retelling', () => {
    const S = finished();
    const c = cardContent(look(S, 'p2'));
    assert.equal(c.headline, 'Coral wins!');
    assert.equal(c.winner, 'A');
    assert.equal(c.reason, 'Coral intercepted two codes.');
    assert.deepEqual(c.teams.map((T) => [T.name, T.intercepts, T.fumbles]), [['Coral', 2, 0], ['Cobalt', 0, 0]]);
    assert.deepEqual(c.teams[0].players, ['Host', 'Sam']);
    // round by round: Coral intercepted in rounds 2 and 3, and nobody fumbled
    assert.deepEqual(c.teams.map((T) => T.rounds.map((x) => `${x.r}${x.intercept ? 'i' : ''}${x.fumble ? 'f' : ''}`)), [['1', '2i', '3i'], ['1', '2', '3']]);
    assert.equal(c.teams[0].words, null, 'Coral’s words are still hidden from Cobalt');
    assert.deepEqual(c.teams[1].words, S.teams.B.words);
    assert.equal(c.best.label, 'Trickiest clue', 'before anyone votes');
    assert.match(c.best.text, /^“zq\d[ab]” by \w+$/);
    // Cobalt has its go at Coral's words, and someone votes
    assert.equal(act(S, 'p2', { type: 'name', words: [S.teams.A.words[0], '', '', ''] }), null);
    assert.equal(act(S, 'p2', { type: 'vote', clue: 'A:1:0' }), null);
    const after = cardContent(look(S, 'p2'));
    assert.deepEqual(after.teams[0].words, S.teams.A.words);
    assert.equal(after.teams[1].named, 'Named 1 of Coral’s words');
    assert.equal(after.teams[0].named, '', 'Coral hasn’t had its go');
    assert.equal(after.best.label, 'Best clue');
    assert.match(after.best.text, /^“zq1a” by \w+, for /);
  });

  test('lays everything out inside the card, each line fitted to its space', () => {
    const S = finished();
    for (const id of ['h', 'p2']) assert.equal(act(S, id, { type: 'name', skip: true }), null); // so all the words are out
    const layout = cardLayout(cardContent(look(S, 'h')), measure);
    assert.equal(layout.width, CARD_WIDTH);
    assert.ok(layout.height > 800 && layout.height < 2400, `height ${layout.height}`);
    allInside(layout);
    const all = texts(layout);
    for (const s of ['CROSS', 'TALK', 'Coral wins!', 'Coral', 'Cobalt', 'Host, Sam', 'Pat, Alex', 'Room ABCDE · game 1', 'ROUND BY ROUND', 'Intercept', 'Fumble']) assert.ok(all.includes(s), s);
    const st = strip(layout);
    assert.deepEqual(st.intercepts.map((m) => placeOf(st, m)), ['Coral 2', 'Coral 3'], 'where Coral’s intercepts fell');
    assert.deepEqual(st.fumbles, []);
    for (const w of [...S.teams.A.words, ...S.teams.B.words]) assert.ok(all.includes(w.toUpperCase()), w);
    const c = cardContent(look(S, 'h'));
    assert.ok(all.includes(`TRICKIEST CLUE · ROUND ${c.best.r}`), 'the best clue’s box names its round');
    assert.equal(layout.ops[0].type, 'rect', 'the background goes first');
  });

  test('the round the best clue came from is marked in the strip: its number on a yellow pill, and in the legend', () => {
    const S = finished();
    for (const id of ['h', 'p2']) assert.equal(act(S, id, { type: 'name', skip: true }), null);
    // before anyone votes, the trickiest clue: one of Coral's, in round 2 or 3, which Cobalt put on the wrong number
    let c = cardContent(look(S, 'h'));
    assert.equal(c.best.t, 'A');
    assert.ok([2, 3].includes(c.best.r), `round ${c.best.r}`);
    const marked = (layout) => {
      const ops = layout.ops;
      const nums = ops.filter((op) => op.type === 'text' && op.font === CARD_FONTS.small && /^\d+$/.test(op.text));
      // a yellow pill behind a number: wider than tall, and wider than the dots for intercepts
      const pills = ops.filter((op) => op.type === 'rect' && op.fill === CARD_COLORS.sun && op.w > op.h && op.h > MARK && op.r === op.h / 2);
      return nums.filter((n) => pills.some((p) => Math.abs(p.x + p.w / 2 - n.x) < 1 && n.y > p.y && n.y < p.y + p.h))
        .map((n) => ({ r: +n.text, dark: n.fill === CARD_COLORS.dark }));
    };
    let layout = cardLayout(c, measure);
    allInside(layout);
    assert.deepEqual(marked(layout), [{ r: c.best.r, dark: true }], 'only the best clue’s round');
    assert.ok(texts(layout).includes('Trickiest clue'), 'the legend says what the pill means');
    const others = layout.ops.filter((op) => op.type === 'text' && /^\d+$/.test(op.text) && +op.text !== c.best.r && op.font === CARD_FONTS.small);
    assert.ok(others.every((op) => op.fill === CARD_COLORS.mute), 'the other rounds as before');
    // a vote moves it: to the round of the clue that leads it
    assert.equal(act(S, 'p2', { type: 'vote', clue: 'A:1:0' }), null);
    c = cardContent(look(S, 'h'));
    assert.deepEqual([c.best.label, c.best.t, c.best.r], ['Best clue', 'A', 1]);
    layout = cardLayout(c, measure);
    allInside(layout);
    assert.deepEqual(marked(layout), [{ r: 1, dark: true }]);
    assert.ok(texts(layout).includes('BEST CLUE · ROUND 1'));
    assert.ok(texts(layout).includes('Best clue'), 'in the legend');
    // a long game: still the one round, in whichever row it falls
    c.teams.forEach((T) => { T.rounds = Array.from({ length: 23 }, (_, i) => ({ r: i + 1, intercept: false, fumble: i % 7 === 0 })); });
    c.best.r = 17;
    layout = cardLayout(c, measure);
    allInside(layout);
    assert.deepEqual(marked(layout), [{ r: 17, dark: true }]);
    // and none without a best clue
    c.best = null;
    layout = cardLayout(c, measure);
    assert.deepEqual(marked(layout), []);
    assert.ok(!texts(layout).some((s) => /clue/i.test(s)));
  });

  test('words still hidden show as question marks; long names and reasons are cut to fit', () => {
    const S = finished();
    S.players.p3.name = 'Bartholomew-Maximilian';
    const c = cardContent(look(S, 'p2'));
    c.reason = 'word '.repeat(80);
    const layout = cardLayout(c, measure);
    const all = texts(layout);
    assert.equal(all.filter((s) => s === '?').length, 4, 'Coral’s four words, hidden from Cobalt');
    assert.ok(all.includes('Not revealed yet'));
    const reason = layout.ops.flatMap((op) => (op.type === 'text' && op.font === CARD_FONTS.body ? [op.text] : []));
    assert.equal(reason.length, 3, 'the reason takes three lines at most');
    assert.match(reason[2], /…$/);
    for (const op of layout.ops) if (op.type === 'text') assert.ok(measure(op.text, op.font) <= op.max + 0.5, op.text);
  });

  test('a long word shrinks to fit whole, and a long list of players ends “and 3 more”', () => {
    const S = finished();
    for (const id of ['h', 'p2']) assert.equal(act(S, id, { type: 'name', skip: true }), null);
    S.teams.A.words = ['Internationalisation', 'Moon', 'Star', 'Comet'];
    const c = cardContent(look(S, 'h'));
    c.teams[1].players = Array.from({ length: 12 }, (_, i) => `Player${i + 1}`);
    const layout = cardLayout(c, measure);
    const ops = layout.ops.flatMap((op) => (op.type === 'text' ? [op] : []));
    const word = ops.find((op) => op.text === 'INTERNATIONALISATION');
    assert.ok(word, 'the whole word, not cut short');
    const size = +/(\d+)px/.exec(word.font)[1];
    assert.ok(size < 30 && size >= 16, word.font);
    assert.ok(measure(word.text, word.font) <= word.max + 0.5);
    assert.equal(ops.find((op) => op.text === 'MOON')?.font, CARD_FONTS.word, 'a short word keeps its size');
    const names = ops.filter((op) => op.font === CARD_FONTS.small && /Player/.test(op.text)).map((op) => op.text);
    assert.ok(names.length <= 3, 'three lines at most');
    assert.match(names.at(-1), /Player\d+ and \d+ more$/);
    assert.ok(names.every((s) => !s.includes('…')), 'no name cut short');
    const shown = names.join(' ').match(/Player\d+/g).length, more = +/and (\d+) more$/.exec(names.at(-1))[1];
    assert.equal(shown + more, 12, 'everyone is counted');
  });

  test('the strip of rounds: a dot for each intercept and a ring for each fumble, in the team’s lane, under its round', () => {
    const c = cardContent(look(finished(), 'h'));
    const mk = (spec) => spec.map((x, i) => ({ r: i + 1, intercept: x.includes('i'), fumble: x.includes('f') }));
    c.teams[0].rounds = mk(['', 'i', 'if']); // Coral intercepted in round 2, and in round 3 too, when it also fumbled
    c.teams[1].rounds = mk(['f', '', '']);
    const layout = cardLayout(c, measure);
    allInside(layout);
    const st = strip(layout);
    assert.deepEqual(st.numbers.map((n) => n.r), [1, 2, 3]);
    assert.deepEqual(st.lanes.map((l) => l.name), ['Coral', 'Cobalt']);
    assert.deepEqual(st.intercepts.map((m) => placeOf(st, m)), ['Coral 2', 'Coral 3']);
    assert.deepEqual(st.fumbles.map((m) => placeOf(st, m)), ['Coral 3', 'Cobalt 1']);
    // a fumble is a ring: a dot with the lane's colour inside
    const holes = layout.ops.filter((op) => op.type === 'rect' && op.fill === CARD_COLORS.window && op.w === op.h && op.w < MARK);
    assert.equal(holes.length, 2);
    // two marks in one round sit side by side, inside the round's place
    const both = [...st.intercepts, ...st.fumbles].filter((m) => placeOf(st, m) === 'Coral 3');
    assert.ok(Math.abs(both[0].cx - both[1].cx) >= MARK, 'side by side, not on top of each other');
    const three = st.numbers.find((n) => n.r === 3), two = st.numbers.find((n) => n.r === 2);
    for (const m of both) assert.ok(Math.abs(m.cx - three.x) + MARK / 2 <= (three.x - two.x) / 2, 'inside round 3’s place');
    // a round with neither gets a small dot, so every round shows
    const quiet = layout.ops.filter((op) => op.type === 'rect' && op.fill === CARD_COLORS.draw && op.w === op.h && op.w < MARK / 2);
    assert.equal(quiet.length, 3);
  });

  test('a long game’s rounds go on over more rows, each round still wide enough for two marks', () => {
    const c = cardContent(look(finished(), 'h'));
    const n = 23;
    c.teams[0].rounds = Array.from({ length: n }, (_, i) => ({ r: i + 1, intercept: i % 3 === 0, fumble: i % 5 === 0 }));
    c.teams[1].rounds = Array.from({ length: n }, (_, i) => ({ r: i + 1, intercept: i % 4 === 1, fumble: i % 2 === 1 }));
    const layout = cardLayout(c, measure);
    allInside(layout);
    const st = strip(layout);
    assert.deepEqual(st.numbers.map((x) => x.r), Array.from({ length: n }, (_, i) => i + 1), 'every round, once, in order');
    const rows = [...new Set(st.numbers.map((x) => x.y))];
    assert.equal(rows.length, 3, 'three rows');
    const per = rows.map((y) => st.numbers.filter((x) => x.y === y).length);
    assert.ok(Math.max(...per) - Math.min(...per) <= 1, `rows as even as can be: ${per}`);
    const row = st.numbers.filter((x) => x.y === rows[0]);
    assert.ok(row[1].x - row[0].x >= 2 * MARK + 6, 'room for two marks side by side');
    assert.equal(st.lanes.length, 6, 'each row has both teams’ lanes');
    const want = (t) => c.teams[t].rounds.flatMap((x) => [...(x.intercept ? [`i ${c.teams[t].name} ${x.r}`] : []), ...(x.fumble ? [`f ${c.teams[t].name} ${x.r}`] : [])]);
    const got = [...st.intercepts.map((m) => `i ${placeOf(st, m)}`), ...st.fumbles.map((m) => `f ${placeOf(st, m)}`)];
    assert.deepEqual(got.sort(), [...want(0), ...want(1)].sort());
  });

  test('names that fit are listed in full; a font is only made smaller when it must be', () => {
    const font = '400 10px x';
    assert.equal(namesList(['Pat', 'Sam'], font, 100, measure, 1), 'Pat, Sam');
    assert.equal(namesList(['Pat', 'Sam', 'Jo', 'Alex'], font, 80, measure, 1), 'Pat and 3 more');
    assert.equal(namesList(['Pat', 'Sam', 'Jo', 'Alex'], font, 30, measure, 1), '4 players', 'not even one name fits');
    assert.equal(shrinkFont('short', font, 100, measure, 6), font);
    assert.equal(shrinkFont('a much longer line', font, 70, measure, 6), '400 6px x');
    assert.equal(shrinkFont('a much longer line', font, 10, measure, 6), '400 6px x', 'no smaller than the least');
  });

  test('text is cut with an ellipsis and wrapped at spaces', () => {
    const font = '400 10px x';
    assert.equal(fitText('short', font, 100, measure), 'short');
    assert.equal(fitText('a much longer line', font, 40, measure), 'a much…');
    assert.deepEqual(wrapText('one two three four', font, 50, measure), ['one two', 'three', 'four']);
    assert.deepEqual(wrapText('one two three four', font, 50, measure, 2), ['one two', 'three …']);
    assert.deepEqual(wrapText('', font, 60, measure), []);
  });
});
