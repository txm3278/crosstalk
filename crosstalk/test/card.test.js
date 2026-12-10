// Tests for the picture of a finished game: what it shows (cardContent in ui.js) and where everything goes
// (cardLayout in card.js). The drawing itself needs a browser's canvas; here a stand-in measures text.
// Run with: node --test
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import '../../common/testing/dom-stub.js';
import { newGame, addPlayer, act, viewFor, members, TEAMS, OPP } from '../js/rules.js';
import { cleanView, cardContent } from '../js/ui.js';
import { cardLayout, fitText, wrapText, shrinkFont, namesList, CARD_WIDTH, CARD_FONTS } from '../js/card.js';

/** Text about as wide as a canvas would draw it: each character a little over half the font's size. */
const measure = (text, font) => [...text].length * +/(\d+)px/.exec(font)[1] * 0.56;
const look = (S, id) => cleanView(JSON.parse(JSON.stringify(viewFor(S, id))));
const texts = (layout) => layout.ops.filter((op) => op.type === 'text').map((op) => op.text);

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
    for (const op of layout.ops) {
      if (op.type === 'rect') assert.ok(op.x >= 0 && op.y >= 0 && op.x + op.w <= CARD_WIDTH + 0.5 && op.y + op.h <= layout.height + 0.5, JSON.stringify(op));
      else {
        assert.ok(measure(op.text, op.font) <= op.max + 0.5, `“${op.text}” is wider than its space`);
        assert.ok(op.y > 0 && op.y < layout.height, `“${op.text}” is on the card`);
        const left = op.align === 'right' ? op.x - measure(op.text, op.font) : op.align === 'center' ? op.x - measure(op.text, op.font) / 2 : op.x;
        assert.ok(left >= 0 && left + measure(op.text, op.font) <= CARD_WIDTH + 0.5, `“${op.text}” fits across the card`);
      }
    }
    const all = texts(layout);
    for (const s of ['CROSS', 'TALK', 'Coral wins!', 'Coral', 'Cobalt', 'Host, Sam', 'Pat, Alex', 'Room ABCDE · game 1']) assert.ok(all.includes(s), s);
    for (const w of [...S.teams.A.words, ...S.teams.B.words]) assert.ok(all.includes(w.toUpperCase()), w);
    assert.ok(all.includes('TRICKIEST CLUE'));
    assert.equal(layout.ops[0].type, 'rect', 'the background goes first');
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
