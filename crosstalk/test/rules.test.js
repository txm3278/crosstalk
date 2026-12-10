// Tests for the game rules. Run with: node --test
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { act, viewFor, newGame, addPlayer, members, wordsMatch, typoOf, clueProblem, expire, normalizeState, parseCustomWords, wordPool, shiftClock, removable, useSavedSettings, findClue, CODES, OPP, TIMEOUT_CLUE, TAKEOVER_AFTER, AWAY_AFTER, NUDGE_EVERY, ADD_TIME } from '../js/rules.js';
import { WORDS, PACKS } from '../js/words.js';

/** A lobby with a host (h) and three friends: h and p3 on Coral (A), p2 and p4 on Cobalt (B). */
function lobby() {
  const S = newGame('ABCDE', 'h');
  addPlayer(S, 'h', 'Host');
  addPlayer(S, 'p2', 'Pat');
  addPlayer(S, 'p3', 'Sam');
  addPlayer(S, 'p4', 'Alex');
  return S;
}

function started(rounds = 0) {
  const S = lobby();
  if (rounds) assert.equal(act(S, 'h', { type: 'rounds', n: rounds }), null);
  assert.equal(act(S, 'h', { type: 'start' }), null);
  return S;
}

const ok = (S, id, a) => assert.equal(act(S, id, a), null, `${a.type} by ${id} should be accepted`);
const refused = (S, id, a) => assert.equal(typeof act(S, id, a), 'string', `${a.type} by ${id} should be refused`);
const guesser = (S, k) => members(S, k).find((id) => id !== S.teams[k].enc);
const wrong = (code) => [code[1], code[0], code[2]];

/** After a round's results, someone on each team says they're ready, so the game moves on. */
function moveOn(S) {
  ok(S, 'h', { type: 'next' });
  if (S.phase === 'reveal') ok(S, 'p2', { type: 'next' });
}

/** Plays one round. `decode[k]` / `intercept[k]` say whether team k guesses right. */
function playRound(S, { decode = { A: true, B: true }, intercept = { A: false, B: false } } = {}) {
  for (const k of ['A', 'B']) ok(S, S.teams[k].enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] });
  assert.equal(S.phase, 'guess');
  for (const k of ['A', 'B']) {
    const T = S.teams[k], O = S.teams[OPP[k]], g = guesser(S, k);
    (decode[k] ? T.code : wrong(T.code)).forEach((v, i) => ok(S, g, { type: 'pick', k: 'decode', i, v }));
    if (S.round >= 2) (intercept[k] ? O.code : wrong(O.code)).forEach((v, i) => ok(S, g, { type: 'pick', k: 'intercept', i, v }));
    ok(S, g, { type: 'lock' });
  }
  assert.equal(S.phase, 'reveal');
}

describe('setup', () => {
  test('every pack has enough words and no duplicates, and there are 24 codes', () => {
    for (const [id, pack] of Object.entries(PACKS)) {
      assert.equal(new Set(pack.words).size, pack.words.length, `${id} has duplicates`);
      assert.ok(pack.words.length >= 8, `${id} is too small`);
    }
    assert.equal(WORDS, PACKS.classic.words);
    assert.equal(CODES.length, 24);
  });

  test('players alternate teams as they arrive', () => {
    const S = lobby();
    assert.deepEqual(['h', 'p2', 'p3', 'p4'].map((id) => S.players[id].team), ['A', 'B', 'A', 'B']);
  });

  test('only the host can start, and each team needs two players', () => {
    const S = lobby();
    refused(S, 'p2', { type: 'start' });
    ok(S, 'h', { type: 'team', team: 'B' });
    refused(S, 'h', { type: 'start' }); // 1 v 3
    ok(S, 'h', { type: 'team', team: 'A' });
    ok(S, 'h', { type: 'start' });
    assert.equal(S.phase, 'clue');
  });

  test('each team gets four different words, with no overlap', () => {
    const S = started();
    assert.equal(S.teams.A.words.length, 4);
    assert.equal(S.teams.B.words.length, 4);
    assert.ok(!S.teams.A.words.some((w) => S.teams.B.words.includes(w)));
  });

  test('teams are locked once the game starts', () => {
    refused(started(), 'p2', { type: 'team', team: 'A' });
  });
});

describe('hidden information', () => {
  test('a player never receives the other team’s words or code', () => {
    const S = started();
    const v = viewFor(S, 'p2');
    assert.equal(v.teams.A.words, null);
    assert.equal(v.teams.A.code, null);
    assert.ok(v.teams.B.words);
    assert.ok(!JSON.stringify(v).includes(`"${S.teams.A.words[0]}"`));
  });

  test('only the encryptor sees the code', () => {
    const S = started();
    const enc = S.teams.A.enc;
    assert.deepEqual(viewFor(S, enc).teams.A.code, S.teams.A.code);
    assert.equal(viewFor(S, guesser(S, 'A')).teams.A.code, null);
  });

  test('the other team’s clues stay hidden until both teams have sent', () => {
    const S = started();
    ok(S, S.teams.A.enc, { type: 'clues', clues: ['a', 'b', 'c'] });
    assert.equal(viewFor(S, 'p2').teams.A.clues, null);
    ok(S, S.teams.B.enc, { type: 'clues', clues: ['d', 'e', 'f'] });
    assert.deepEqual(viewFor(S, 'p2').teams.A.clues, ['a', 'b', 'c']);
  });

  test('team chat stays within the team', () => {
    const S = started();
    ok(S, 'h', { type: 'chat', ch: 'team', text: 'secret plan' });
    ok(S, 'p2', { type: 'chat', ch: 'all', text: 'hello all' });
    assert.ok(!JSON.stringify(viewFor(S, 'p2')).includes('secret plan'));
    assert.ok(JSON.stringify(viewFor(S, 'h')).includes('hello all'));
  });
});

describe('rounds', () => {
  test('the encryptor cannot decode, and nobody intercepts in round 1', () => {
    const S = started();
    for (const k of ['A', 'B']) ok(S, S.teams[k].enc, { type: 'clues', clues: ['a', 'b', 'c'] });
    refused(S, S.teams.A.enc, { type: 'pick', k: 'decode', i: 0, v: 1 });
    refused(S, guesser(S, 'A'), { type: 'pick', k: 'intercept', i: 0, v: 1 });
  });

  test('picking a used digit moves it, and 0 clears it', () => {
    const S = started();
    for (const k of ['A', 'B']) ok(S, S.teams[k].enc, { type: 'clues', clues: ['a', 'b', 'c'] });
    const g = guesser(S, 'A');
    ok(S, g, { type: 'pick', k: 'decode', i: 0, v: 2 });
    ok(S, g, { type: 'pick', k: 'decode', i: 1, v: 2 });
    assert.deepEqual(S.teams.A.draft.decode, [0, 2, 0]);
    ok(S, g, { type: 'pick', k: 'decode', i: 1, v: 0 });
    assert.deepEqual(S.teams.A.draft.decode, [0, 0, 0]);
    refused(S, g, { type: 'pick', k: 'decode', i: 1, v: 5 });
  });

  test('two teammates picking the same number agree instead of cancelling out', () => {
    const S = lobby();
    addPlayer(S, 'p5', 'Kim'); // a third Coral player
    ok(S, 'h', { type: 'start' });
    for (const k of ['A', 'B']) ok(S, S.teams[k].enc, { type: 'clues', clues: ['a', 'b', 'c'] });
    const [g1, g2] = members(S, 'A').filter((id) => id !== S.teams.A.enc);
    ok(S, g1, { type: 'pick', k: 'decode', i: 0, v: 3 });
    ok(S, g2, { type: 'pick', k: 'decode', i: 0, v: 3 });
    assert.deepEqual(S.teams.A.draft.decode, [3, 0, 0]);
  });

  test('an encryptor whose teammates are all offline decodes and locks in', () => {
    const S = started();
    for (const k of ['A', 'B']) ok(S, S.teams[k].enc, { type: 'clues', clues: ['a', 'b', 'c'] });
    const enc = S.teams.A.enc;
    refused(S, enc, { type: 'pick', k: 'decode', i: 0, v: 1 });
    assert.equal(viewFor(S, enc).teams.A.soloIn, null);
    S.players[guesser(S, 'A')].online = false;
    S.teams.A.code.forEach((v, i) => ok(S, enc, { type: 'pick', k: 'decode', i, v }));
    ok(S, enc, { type: 'lock' });
    assert.ok(S.teams.A.locked);
    ok(S, enc, { type: 'unlock' });
    assert.equal(viewFor(S, enc).teams.A.soloIn, 0);
  });

  test('a teammate who only just dropped out (or a host reload) doesn’t leave the encryptor alone yet', () => {
    const S = started();
    for (const k of ['A', 'B']) ok(S, S.teams[k].enc, { type: 'clues', clues: ['a', 'b', 'c'] });
    const enc = S.teams.A.enc, mateId = guesser(S, 'A'), mate = S.players[mateId];
    const t = 5_000_000;
    mate.online = false;
    mate.offlineAt = t - 5000;
    assert.match(act(S, enc, { type: 'pick', k: 'decode', i: 0, v: 1 }, { now: t }), /15 seconds/);
    assert.match(act(S, enc, { type: 'lock' }, { now: t }), /seconds/);
    assert.equal(viewFor(S, enc, t).teams.A.soloIn, 15000);
    assert.equal(viewFor(S, mateId, t).teams.A.soloIn, null); // only the encryptor is told
    S.teams.A.code.forEach((v, i) => assert.equal(act(S, enc, { type: 'pick', k: 'decode', i, v }, { now: t + 15000 }), null));
    assert.equal(act(S, enc, { type: 'lock' }, { now: t + 15000 }), null);
  });

  test('the encryptor can’t lock in or unlock for their team', () => {
    const S = started();
    for (const k of ['A', 'B']) ok(S, S.teams[k].enc, { type: 'clues', clues: ['a', 'b', 'c'] });
    const enc = S.teams.A.enc;
    const g = guesser(S, 'A');
    S.teams.A.code.forEach((v, i) => ok(S, g, { type: 'pick', k: 'decode', i, v }));
    refused(S, enc, { type: 'lock' });
    assert.equal(S.teams.A.locked, null);
    ok(S, g, { type: 'lock' });
    refused(S, enc, { type: 'unlock' });
    assert.ok(S.teams.A.locked);
  });

  test('locking needs every pick; locked teams can unlock', () => {
    const S = started();
    for (const k of ['A', 'B']) ok(S, S.teams[k].enc, { type: 'clues', clues: ['a', 'b', 'c'] });
    const g = guesser(S, 'A');
    refused(S, g, { type: 'lock' });
    [1, 2, 3].forEach((v, i) => ok(S, g, { type: 'pick', k: 'decode', i, v }));
    ok(S, g, { type: 'lock' });
    refused(S, g, { type: 'pick', k: 'decode', i: 0, v: 4 });
    ok(S, g, { type: 'unlock' });
    ok(S, g, { type: 'pick', k: 'decode', i: 0, v: 4 });
  });

  test('the encryptor role rotates each round', () => {
    const S = started();
    const first = S.teams.A.enc;
    playRound(S);
    moveOn(S);
    assert.equal(S.round, 2);
    assert.notEqual(S.teams.A.enc, first);
  });

  test('a team never gets the same code twice in a game', () => {
    const S = started();
    const seen = new Set([S.teams.A.code.join('')]);
    for (let r = 2; r <= 8; r++) {
      playRound(S);
      moveOn(S);
      assert.ok(!seen.has(S.teams.A.code.join('')));
      seen.add(S.teams.A.code.join(''));
    }
  });
});

describe('winning', () => {
  test('two intercepts wins', () => {
    const S = started();
    playRound(S);
    moveOn(S);
    playRound(S, { intercept: { A: true, B: false } });
    assert.equal(S.teams.A.intercepts, 1);
    moveOn(S);
    playRound(S, { intercept: { A: true, B: false } });
    assert.equal(S.after, 'over');
    assert.equal(S.winner, 'A');
    moveOn(S);
    assert.equal(S.phase, 'over');
    assert.equal(viewFor(S, 'p2').teams.A.words, null, 'not until Cobalt has had its go at naming them');
    ok(S, 'p2', { type: 'name', skip: true });
    assert.ok(viewFor(S, 'p2').teams.A.words, 'then they’re revealed');
  });

  test('two fumbles loses', () => {
    const S = started();
    playRound(S, { decode: { A: true, B: false } });
    moveOn(S);
    playRound(S, { decode: { A: true, B: false } });
    assert.equal(S.winner, 'A');
    assert.match(S.reason, /Cobalt fumbled/);
  });

  test('a tie after the last round goes to the word tiebreak', () => {
    const S = started(8);
    for (let r = 1; r <= 8; r++) {
      playRound(S);
      if (r < 8) moveOn(S);
    }
    assert.equal(S.after, 'tiebreak');
    moveOn(S);
    assert.equal(S.phase, 'tiebreak');
    const Bw = S.teams.B.words, Aw = S.teams.A.words;
    ok(S, 'h', { type: 'tb', words: [Bw[0] + 's', Bw[1].toUpperCase(), 'nope', ''] });
    assert.equal(viewFor(S, 'p2').teams.A.tb, null, 'guesses stay hidden until both teams lock in');
    ok(S, 'p2', { type: 'tb', words: [Aw[0], 'x', 'y', 'z'] });
    assert.equal(S.phase, 'over');
    assert.equal(S.winner, 'A');
  });

  test('both teams finishing together on equal scores goes to the tiebreak', () => {
    const S = started();
    playRound(S, { decode: { A: false, B: false } });
    moveOn(S);
    playRound(S, { decode: { A: false, B: false } });
    assert.equal(S.after, 'tiebreak');
  });

  test('the tiebreak forgives case, spaces, accents and plurals, in any alphabet', () => {
    assert.ok(wordsMatch('Glasses', 'glass'));
    assert.ok(wordsMatch(' ice-cream ', 'icecream'));
    assert.ok(wordsMatch('cherries', 'Cherry'));
    assert.ok(wordsMatch('Café', 'cafe'));
    assert.ok(wordsMatch('москва', 'Москва'));
    assert.ok(wordsMatch('北京', '北京'));
    assert.ok(wordsMatch('the anchor', 'Anchor'));
    assert.ok(wordsMatch('wolves', 'wolf'));
    assert.ok(!wordsMatch('कमाल', 'कमल'));
    assert.ok(!wordsMatch('fog', 'foggy'));
    assert.ok(!wordsMatch('', 'glass'));
    assert.ok(!wordsMatch('cat', 'dog'));
  });

  test('a new game keeps the players and the room chat, but not team chat', () => {
    const S = started();
    ok(S, 'h', { type: 'chat', ch: 'team', text: 'their words are fruit' });
    ok(S, 'p2', { type: 'chat', ch: 'all', text: 'gg' });
    ok(S, 'h', { type: 'reset' });
    assert.equal(S.phase, 'lobby');
    assert.equal(Object.keys(S.players).length, 4);
    assert.equal(S.chat.length, 1);
    // whoever is on Coral next time can't read what Coral said last game
    ok(S, 'p2', { type: 'team', team: 'A' });
    assert.ok(!JSON.stringify(viewFor(S, 'p2')).includes('fruit'));
  });
});

describe('players coming and going', () => {
  test('a teammate can take over from an encryptor who has been offline a little while', () => {
    const S = started();
    const enc = S.teams.B.enc, mate = guesser(S, 'B');
    refused(S, mate, { type: 'takeover' });
    S.players[enc].online = false;
    S.players[enc].offlineAt = Date.now() - 1000; // a dropped connection that may come right back
    assert.match(act(S, mate, { type: 'takeover' }), /seconds/);
    S.players[enc].offlineAt = Date.now() - TAKEOVER_AFTER;
    ok(S, mate, { type: 'takeover' });
    assert.equal(S.teams.B.enc, mate);
  });

  test('the teammates of an encryptor who dropped out are told how long until they can take over', () => {
    const S = started();
    const enc = S.teams.B.enc, mate = guesser(S, 'B'), t = 1_000_000;
    assert.equal(viewFor(S, mate, t).teams.B.takeoverIn, null, 'while the encryptor is there');
    S.players[enc].online = false;
    S.players[enc].offlineAt = t - 6000;
    assert.equal(viewFor(S, mate, t).teams.B.takeoverIn, TAKEOVER_AFTER - 6000);
    assert.equal(viewFor(S, mate, t + TAKEOVER_AFTER).teams.B.takeoverIn, 0);
    assert.equal(viewFor(S, 'h', t).teams.B.takeoverIn, null, 'the other team isn’t told');
    assert.equal(viewFor(S, enc, t).teams.B.takeoverIn, null);
    ok(S, enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] });
    assert.equal(viewFor(S, mate, t).teams.B.takeoverIn, null, 'nothing to take over once the clues are in');
  });

  test('only players move the game on after a reveal', () => {
    const S = started();
    addPlayer(S, 'w', 'Watcher');
    playRound(S);
    refused(S, 'w', { type: 'next' });
    assert.equal(S.phase, 'reveal');
    moveOn(S);
    assert.equal(S.phase, 'clue');
  });

  test('odd actions are refused without breaking anything', () => {
    const S = started();
    assert.doesNotThrow(() => act(S, 'h', { type: 'chat', text: { toString: 1 } }));
    assert.equal(S.chat.length, 0);
    refused(S, 'h', { type: 'kick', id: '__proto__' });
    refused(S, 'h', { type: 'handoff', id: '__proto__' });
    assert.equal(act(S, '__proto__', { type: 'chat', text: 'hi' }), 'You’re not in this room.');
    assert.equal({}.name, undefined);
  });

  test('offline players who aren’t needed can make room', () => {
    const S = started();
    addPlayer(S, 'w', 'Watcher');
    assert.ok(removable(S, 'w'));
    assert.ok(!removable(S, 'p2'));
    ok(S, 'h', { type: 'reset' });
    assert.ok(removable(S, 'p2'));
  });

  test('a hand-off moves the clock and chat times onto the new host’s clock', () => {
    const S = started();
    S.deadline = 1000;
    ok(S, 'h', { type: 'chat', text: 'hi' });
    const ts = S.chat[0].ts;
    shiftClock(S, 500);
    assert.equal(S.deadline, 1500);
    assert.equal(S.chat[0].ts, ts + 500);
  });

  test('the encryptor can pass the role on, and the new encryptor gets a fresh code', () => {
    const S = started();
    const enc = S.teams.B.enc, seen = S.teams.B.code.join('');
    ok(S, enc, { type: 'pass' });
    assert.notEqual(S.teams.B.enc, enc);
    assert.notEqual(S.teams.B.code.join(''), seen); // the old encryptor now guesses, so the code they saw is gone
    assert.equal(viewFor(S, enc).teams.B.code, null);
  });

  test('taking over deals a fresh code too', () => {
    const S = started();
    const enc = S.teams.B.enc, mate = guesser(S, 'B'), seen = S.teams.B.code.join('');
    S.players[enc].online = false;
    S.players[enc].offlineAt = 0; // left on purpose
    ok(S, mate, { type: 'takeover' });
    assert.notEqual(S.teams.B.code.join(''), seen);
  });

  test('removing the encryptor hands the role to a teammate', () => {
    const S = started();
    const enc = S.teams.B.enc, seen = S.teams.B.code.join('');
    refused(S, 'h', { type: 'kick', id: enc }); // they're online: the screen doesn't offer it either
    S.players[enc].online = false;
    S.players[enc].offlineAt = Date.now();
    ok(S, 'h', { type: 'kick', id: enc });
    assert.equal(S.players[enc], undefined);
    assert.equal(S.teams.B.enc, members(S, 'B')[0]);
    assert.notEqual(S.teams.B.code.join(''), seen);
    refused(S, 'h', { type: 'kick', id: 'h' });
  });

  test('unknown players and actions are refused', () => {
    const S = started();
    refused(S, 'stranger', { type: 'chat', text: 'hi' });
    refused(S, 'h', { type: 'explode' });
    refused(S, 'h', { type: 'toString' });
  });
});

describe('word packs and custom words', () => {
  test('only the host changes settings, and only in the lobby', () => {
    const S = lobby();
    refused(S, 'p2', { type: 'settings', packs: ['food'] });
    ok(S, 'h', { type: 'settings', packs: ['food', 'myth'] });
    assert.deepEqual(S.settings.packs, ['food', 'myth']);
    refused(S, 'h', { type: 'settings', packs: ['nope'] });
    ok(S, 'h', { type: 'start' });
    refused(S, 'h', { type: 'settings', packs: ['classic'] });
  });

  test('custom words are cleaned, de-duplicated and capped', () => {
    assert.deepEqual(parseCustomWords('  Grandma ,grandma\nthe  office;; pizza night '), ['Grandma', 'the office', 'pizza night']);
    assert.equal(parseCustomWords(Array.from({ length: 150 }, (_, i) => 'w' + i)).length, 100);
  });

  test('a game needs at least 8 words to deal', () => {
    const S = lobby();
    refused(S, 'h', { type: 'settings', packs: [], custom: 'one, two, three' });
    ok(S, 'h', { type: 'settings', packs: [], custom: 'a1, a2, a3, a4, a5, a6, a7, a8' });
    ok(S, 'h', { type: 'start' });
    const dealt = [...S.teams.A.words, ...S.teams.B.words].sort();
    assert.deepEqual(dealt, ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8']);
  });

  test('the pool combines packs and custom words without repeats', () => {
    const pool = wordPool({ packs: ['classic', 'food'], custom: ['Pizza', 'Grandma'] });
    const lower = pool.map((w) => w.toLowerCase());
    assert.equal(new Set(lower).size, lower.length);
    assert.ok(lower.includes('grandma'));
  });

  test('only the host sees the custom list; everyone sees how many', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', custom: 'inside joke, the lake house' });
    assert.deepEqual(viewFor(S, 'h').settings.custom, ['inside joke', 'the lake house']);
    assert.equal(viewFor(S, 'p2').settings.custom, null);
    assert.equal(viewFor(S, 'p2').settings.customCount, 2);
  });

  test('every pack has a name, a level and a game’s worth of words, and no word (or its plural) is in two packs', () => {
    for (const [id, pack] of Object.entries(PACKS)) {
      assert.ok(pack.name && ['easy', 'medium', 'hard'].includes(pack.level), id);
      assert.ok(pack.words.length >= 40, `${id} has ${pack.words.length} words`);
      for (const w of pack.words) assert.match(w, /^[a-z]+$/, `${id}: “${w}” is one plain word, in lower case`);
    }
    const all = Object.entries(PACKS).flatMap(([id, pack]) => pack.words.map((w) => ({ id, w })));
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        if (all[i].id !== all[j].id) assert.ok(!wordsMatch(all[i].w, all[j].w), `${all[i].w} (${all[i].id}) and ${all[j].w} (${all[j].id})`);
      }
    }
  });

  // A word inside another (fork in forklift, crow in crowbar) all but names the other when both are dealt. The older packs
  // have some, kept so their words stay as people know them; every pack since, and any word added to an older one, has none.
  test('no word holds another word of four letters or more from any pack, but for a few kept in the older packs', () => {
    const KEPT = new Set(['butterfly>butter', 'cello>cell', 'clock>lock', 'crown>crow', 'rainbow>rain', 'scarecrow>crow', 'cupcake>cake', 'lemonade>lemon',
      'marshmallow>mall', 'mustard>star', 'pancake>cake', 'pineapple>apple', 'pineapple>pine', 'dragonfly>dragon', 'jellyfish>jelly', 'porcupine>pine',
      'bookstore>book', 'cellar>cell', 'planetarium>planet', 'shipyard>ship', 'skatepark>park', 'supermarket>market', 'meteorite>meteor', 'warlock>lock', 'werewolf>wolf']);
    const all = Object.values(PACKS).flatMap((p) => p.words);
    const clashes = [];
    for (const a of all) for (const b of all) if (a !== b && b.length >= 4 && a.includes(b) && !KEPT.has(`${a}>${b}`)) clashes.push(`${a} holds ${b}`);
    assert.deepEqual(clashes, []);
    const newer = new Set(['house', 'sports', 'music', 'workshop'].flatMap((id) => PACKS[id].words));
    for (const k of KEPT) {
      const [a, b] = k.split('>');
      assert.ok(all.includes(a) && a.includes(b) && all.includes(b), `${k} is still in the packs (or comes off this list)`);
      assert.ok(!newer.has(a) && !newer.has(b), `${k}: none kept in the newer packs`);
    }
    // pairs too close to deal together, one inside the other or the same thing twice: one of each has gone
    for (const [a, b] of [['fork', 'forklift'], ['wheel', 'wheelbarrow'], ['key', 'keyboard'], ['hedge', 'hedgehog'], ['crow', 'crowbar'], ['rug', 'rugby'],
      ['quilt', 'blanket'], ['duvet', 'blanket'], ['rug', 'carpet'], ['oar', 'paddle'], ['shovel', 'spade'], ['kayak', 'canoe'], ['skateboard', 'skatepark']]) {
      assert.ok(!(all.includes(a) && all.includes(b)), `${a} and ${b}`);
    }
  });

  test('the newer packs: home, sport, music and the workshop, each dealt on its own or with the rest', () => {
    for (const id of ['house', 'sports', 'music', 'workshop']) {
      assert.ok(PACKS[id], id);
      const S = lobby();
      ok(S, 'h', { type: 'settings', packs: [id] });
      assert.equal(viewFor(S, 'p2').settings.poolSize, PACKS[id].words.length);
      ok(S, 'h', { type: 'start' });
      for (const w of [...S.teams.A.words, ...S.teams.B.words]) assert.ok(PACKS[id].words.includes(w), w);
    }
    const every = Object.keys(PACKS);
    assert.equal(wordPool({ packs: every, custom: [] }).length, every.reduce((n, id) => n + PACKS[id].words.length, 0), 'no word is dealt from two packs');
  });
});

describe('round timer', () => {
  const T0 = 1_000_000;
  const at = (S, id, a, now) => assert.equal(act(S, id, a, { now }), null);

  function timed(seconds = 30) {
    const S = lobby();
    ok(S, 'h', { type: 'settings', timer: seconds });
    ok(S, 'h', { type: 'start' });
    return S;
  }

  test('no timer means no clock', () => {
    const S = started();
    ok(S, S.teams.A.enc, { type: 'clues', clues: ['a', 'b', 'c'] });
    assert.equal(S.deadline, null);
  });

  test('the clock starts when one encryptor finishes, and blanks fill in when it runs out', () => {
    const S = timed(30);
    at(S, S.teams.A.enc, { type: 'clues', clues: ['a', 'b', 'c'] }, T0);
    assert.equal(S.deadline, T0 + 30000);
    assert.equal(viewFor(S, 'p2', T0 + 10000).deadlineIn, 20000);
    assert.equal(expire(S, T0 + 29999), false);
    assert.equal(expire(S, T0 + 30000), true);
    assert.equal(S.phase, 'guess');
    assert.deepEqual(S.teams.B.clues, [TIMEOUT_CLUE, TIMEOUT_CLUE, TIMEOUT_CLUE]);
    assert.equal(S.deadline, null);
  });

  test('a new encryptor gets the full time, not what was left', () => {
    const S = timed(30);
    at(S, S.teams.A.enc, { type: 'clues', clues: ['a', 'b', 'c'] }, T0);
    const enc = S.teams.B.enc, mate = guesser(S, 'B');
    S.players[enc].online = false;
    S.players[enc].offlineAt = T0 - 1000;
    at(S, mate, { type: 'takeover' }, T0 + 20000);
    assert.equal(S.deadline, T0 + 50000);
    S.players[enc].online = true;
    at(S, mate, { type: 'pass' }, T0 + 25000); // passing back gives the full time again
    assert.equal(S.deadline, T0 + 55000);
  });

  test('when guessing, the clock locks in the slower team’s current picks', () => {
    const S = timed(60);
    for (const k of ['A', 'B']) at(S, S.teams[k].enc, { type: 'clues', clues: ['a', 'b', 'c'] }, T0);
    assert.equal(S.deadline, null, 'both sent: no clock until someone locks in');
    const gA = guesser(S, 'A'), gB = guesser(S, 'B');
    S.teams.A.code.forEach((v, i) => at(S, gA, { type: 'pick', k: 'decode', i, v }, T0));
    at(S, gA, { type: 'lock' }, T0 + 1000);
    assert.equal(S.deadline, T0 + 61000);
    at(S, gB, { type: 'pick', k: 'decode', i: 0, v: S.teams.B.code[0] }, T0 + 2000);
    assert.equal(expire(S, T0 + 61000), true);
    assert.equal(S.phase, 'reveal');
    assert.equal(S.result.B.late, true);
    assert.equal(S.result.B.decOk, false);
    assert.equal(S.teams.B.fumbles, 1);
    assert.equal(S.result.A.late, false);
  });

  test('unlocking stops the clock when nobody is locked in', () => {
    const S = timed(30);
    for (const k of ['A', 'B']) at(S, S.teams[k].enc, { type: 'clues', clues: ['a', 'b', 'c'] }, T0);
    const g = guesser(S, 'A');
    [1, 2, 3].forEach((v, i) => at(S, g, { type: 'pick', k: 'decode', i, v }, T0));
    at(S, g, { type: 'lock' }, T0);
    assert.ok(S.deadline);
    at(S, g, { type: 'unlock' }, T0);
    assert.equal(S.deadline, null);
  });

  test('only offers off, 30, 60 or 90 seconds', () => {
    refused(lobby(), 'h', { type: 'settings', timer: 45 });
  });
});

describe('spectators', () => {
  test('someone arriving mid-game watches, and sees no secrets', () => {
    const S = started();
    ok(S, 'h', { type: 'chat', ch: 'team', text: 'coral secret' });
    addPlayer(S, 'late', 'Jo');
    assert.equal(S.players.late.team, null);
    const v = viewFor(S, 'late');
    assert.deepEqual(v.spectators, ['late']);
    assert.equal(v.teams.A.words, null);
    assert.equal(v.teams.B.words, null);
    assert.equal(v.teams.A.draft, null);
    assert.ok(!JSON.stringify(v).includes('coral secret'));
  });

  test('mid-game, a spectator asks to join a team and the host lets them in; players can’t leave theirs', () => {
    const S = started();
    addPlayer(S, 'late', 'Jo');
    ok(S, 'late', { type: 'team', team: 'B' });
    assert.equal(S.players.late.team, null);
    assert.equal(viewFor(S, 'late').teams.B.words, null);
    assert.equal(viewFor(S, 'late').myAsk, 'B');
    assert.deepEqual(viewFor(S, 'h').asks, [{ id: 'late', team: 'B' }]);
    assert.equal(viewFor(S, 'p2').asks, null);
    refused(S, 'p2', { type: 'letin', id: 'late', ok: true });
    ok(S, 'h', { type: 'letin', id: 'late', ok: true });
    assert.equal(S.players.late.team, 'B');
    assert.ok(viewFor(S, 'late').teams.B.words);
    assert.deepEqual(viewFor(S, 'h').asks, []);
    refused(S, 'late', { type: 'team', team: null });
    refused(S, 'p2', { type: 'team', team: null });
  });

  test('the host can say no, a request can be taken back, and a removed player’s request goes with them', () => {
    const S = started();
    addPlayer(S, 'x', 'Jo');
    ok(S, 'x', { type: 'team', team: 'A' });
    ok(S, 'h', { type: 'letin', id: 'x', ok: false });
    assert.equal(S.players.x.team, null);
    ok(S, 'x', { type: 'team', team: 'A' });
    ok(S, 'x', { type: 'team', team: null });
    assert.deepEqual(viewFor(S, 'h').asks, []);
    ok(S, 'h', { type: 'letin', id: 'x', ok: true }); // nothing to answer any more
    assert.equal(S.players.x.team, null);
    ok(S, 'x', { type: 'team', team: 'A' });
    ok(S, 'h', { type: 'kick', id: 'x' });
    assert.ok(!Object.hasOwn(S.asks, 'x'));
    ok(S, 'h', { type: 'reset' });
    assert.deepEqual(S.asks, {});
  });

  test('in the lobby anyone can watch, and watchers aren’t shuffled or counted', () => {
    const S = lobby();
    addPlayer(S, 'p5', 'Jo');
    addPlayer(S, 'p6', 'Max');
    ok(S, 'p5', { type: 'team', team: null });
    ok(S, 'p6', { type: 'team', team: null });
    ok(S, 'h', { type: 'shuffle' });
    assert.equal(S.players.p5.team, null);
    assert.equal(S.players.p6.team, null);
    ok(S, 'p2', { type: 'team', team: null });
    refused(S, 'h', { type: 'start' }); // Cobalt is down to one player
  });

  test('a spectator’s chat goes to everyone', () => {
    const S = started();
    addPlayer(S, 'late', 'Jo');
    ok(S, 'late', { type: 'chat', ch: 'team', text: 'hi all' });
    assert.equal(S.chat.at(-1).text, 'hi all');
  });
});

describe('game night scoreboard', () => {
  function winForA(S) {
    playRound(S);
    moveOn(S);
    playRound(S, { intercept: { A: true, B: false } });
    moveOn(S);
    playRound(S, { intercept: { A: true, B: false } });
  }

  test('records each encryptor’s rounds, once the game counts', () => {
    const S = started();
    const encA = S.teams.A.enc, encB = S.teams.B.enc;
    playRound(S, { decode: { A: true, B: false } });
    assert.equal(S.stats.players[encA]?.clued ?? 0, 0, 'not while the game might still be ended part way through');
    moveOn(S);
    playRound(S, { intercept: { A: true, B: false } });
    moveOn(S);
    playRound(S, { intercept: { A: true, B: false } });
    assert.equal(S.winner, 'A');
    const st = (id) => S.stats.players[id];
    assert.deepEqual([st(encA).clued, st(encA).decoded, st(encB).clued, st(encB).decoded], [2, 2, 2, 1]);
    const intercepted = ['p2', 'p4'].reduce((n, id) => n + st(id).intercepted, 0);
    assert.equal(intercepted, 2, 'Coral intercepted Cobalt’s encryptors twice');
    moveOn(S);
    ok(S, 'h', { type: 'again' });
    assert.equal(st(encA).clued, 2, 'counted once');
  });

  test('an encryptor the host removes keeps their name on the scoreboard and on their clues', () => {
    const S = started();
    for (const k of ['A', 'B']) ok(S, S.teams[k].enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] });
    const enc = S.teams.B.enc, name = S.players[enc].name;
    S.players[enc].online = false;
    S.players[enc].offlineAt = 0;
    ok(S, 'h', { type: 'kick', id: enc });
    assert.deepEqual(viewFor(S, 'h').gone, [{ id: enc, name }]);
    // Cobalt, now one player, guesses without them; Coral intercepts from round 2 and wins
    const left = members(S, 'B')[0];
    const guessAll = () => {
      for (const k of ['A', 'B']) {
        const T = S.teams[k], who = k === 'A' ? guesser(S, 'A') : left;
        T.code.forEach((v, i) => ok(S, who, { type: 'pick', k: 'decode', i, v }));
        if (S.round >= 2) (k === 'A' ? S.teams.B.code : wrong(S.teams.A.code)).forEach((v, i) => ok(S, who, { type: 'pick', k: 'intercept', i, v }));
        ok(S, who, { type: 'lock' });
      }
      ok(S, 'h', { type: 'next' });
      if (S.phase === 'reveal') ok(S, left, { type: 'next' });
    };
    guessAll();
    while (S.phase === 'clue') {
      for (const k of ['A', 'B']) ok(S, S.teams[k].enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] });
      guessAll();
    }
    assert.equal(S.phase, 'over');
    assert.equal(S.winner, 'A');
    assert.equal(S.stats.players[enc].name, name);
    assert.equal(S.stats.players[enc].clued, 1);
    assert.deepEqual(viewFor(S, left).gone, [{ id: enc, name }], 'still named after the game');
    ok(S, 'h', { type: 'reset' });
    assert.deepEqual(viewFor(S, 'h').gone, [], 'the next game starts without them');
    assert.equal(S.stats.players[enc].name, name);
  });

  test('records a win once per game and survives a new game', () => {
    const S = started();
    winForA(S);
    assert.equal(S.stats.games, 1);
    assert.equal(S.stats.wins.A, 1);
    moveOn(S); // to the game-over screen
    assert.equal(S.stats.games, 1, 'moving on does not count it twice');
    assert.equal(S.stats.players.h.won, 1);
    assert.equal(S.stats.players.p2.played, 1);
    assert.equal(S.stats.players.p2.won, 0);
    ok(S, 'h', { type: 'reset' });
    ok(S, 'h', { type: 'start' });
    winForA(S);
    assert.equal(S.stats.games, 2);
    assert.equal(S.stats.players.h.played, 2);
  });

  test('a drawn tiebreak counts as a draw', () => {
    const S = started(8);
    for (let r = 1; r <= 8; r++) {
      playRound(S);
      if (r < 8) moveOn(S);
    }
    moveOn(S);
    ok(S, 'h', { type: 'tb', words: ['x', '', '', ''] });
    ok(S, 'p2', { type: 'tb', words: ['y', '', '', ''] });
    assert.equal(S.winner, null);
    assert.equal(S.stats.draws, 1);
  });

  test('only the host clears it, between games', () => {
    const S = started();
    winForA(S);
    moveOn(S);
    refused(S, 'p2', { type: 'clearStats' });
    ok(S, 'h', { type: 'clearStats' });
    assert.equal(S.stats.games, 0);
  });

  test('older saved games load with the new fields filled in', () => {
    const old = lobby();
    delete old.settings;
    delete old.stats;
    delete old.deadline;
    delete old.recorded;
    normalizeState(old);
    assert.deepEqual(old.settings.packs, ['classic']);
    assert.equal(old.stats.games, 0);
    ok(old, 'h', { type: 'start' });
  });
});

describe('round limit', () => {
  test('there is no limit by default: the game goes on until a team wins', () => {
    const S = started();
    assert.equal(S.maxRounds, 0);
    for (let r = 1; r <= 12; r++) {
      playRound(S);
      assert.equal(S.after, 'next', `round ${r} should not end the game`);
      moveOn(S);
    }
    assert.equal(S.round, 13);
  });

  test('the host can pick 6, 8 or 10 rounds, or no limit', () => {
    const S = lobby();
    for (const n of [6, 8, 10, 0]) ok(S, 'h', { type: 'rounds', n });
    refused(S, 'h', { type: 'rounds', n: 7 });
  });
});

describe('clue check', () => {
  const words = ['banana', 'fire', 'hamburger', 'Lake house'];
  const blocked = (clue, list) => (clueProblem(clue, list)?.blocked ? clueProblem(clue, list).word : null);
  const warned = (clue, list) => (clueProblem(clue, list)?.blocked === false ? clueProblem(clue, list).word : null);

  test('blocks a clue that is one of your words or a form of it, even spelled out or in another alphabet', () => {
    const more = [...words, 'bee', 'fog', 'cherry', 'Москва', 'Café', 'bake', 'wolf', 'knife', 'The'];
    for (const [clue, word] of [
      ['Bananas', 'banana'], ['camp fire', 'fire'], ['fires', 'fire'], ['lake', 'Lake house'], ['b e e', 'bee'], ['Bee', 'bee'],
      ['foggy', 'fog'], ['cherries', 'cherry'], ['МОСКВА', 'Москва'], ['cafe', 'Café'], ['baking', 'bake'],
      ['wolves', 'wolf'], ['knives', 'knife'], ['the', 'The'],
    ]) assert.equal(blocked(clue, more), word, clue);
  });

  test('warns, without blocking, about a clue that contains a word or part of one', () => {
    const more = [...words, 'bee', 'fox', 'bicycle', 'rain', 'mall', 'key', 'carpet', '猫'];
    for (const [clue, word] of [
      ['firetruck', 'fire'], ['ham', 'hamburger'], ['burger', 'hamburger'], ['houseboat', 'Lake house'],
      ['beehive', 'bee'], ['foxhole', 'fox'], ['cycle', 'bicycle'], ['train', 'rain'], ['small', 'mall'],
      ['monkey', 'key'], ['car', 'carpet'], ['子猫', '猫'],
    ]) assert.equal(warned(clue, more), word, clue);
  });

  test('lets ordinary clues through', () => {
    for (const clue of ['yellow', 'monkey snack', 'lane', 'the', 'flame', '—', 'giant', 'start', 'scar', 'hive', 'wood']) {
      assert.equal(clueProblem(clue, [...words, 'planet', 'ant', 'art', 'car', 'bee']), null, clue);
    }
    // words that merely start the same way aren't forms of each other
    for (const [clue, word] of [['beer', 'bee'], ['being', 'bee'], ['runs', 'rune'], ['pins', 'pine'], ['kits', 'kite'], ['ferris', 'ferry'], ['fuss', 'fuse']]) {
      assert.equal(clueProblem(clue, [word]), null, clue);
    }
    // in Hindi the marks are vowels: कमाल (wonder) is not कमल (lotus)
    assert.equal(clueProblem('कमाल', ['कमल']), null);
  });

  test('the host refuses a blocked clue but accepts one that only looks like a word', () => {
    const S = started();
    S.teams.A.words = words.slice();
    const enc = S.teams.A.enc;
    const msg = act(S, enc, { type: 'clues', clues: ['yellow', 'fires', 'grill'] });
    assert.match(msg, /fires.*fire/);
    assert.equal(S.teams.A.clues, null);
    ok(S, enc, { type: 'clues', clues: ['yellow', 'firetruck', 'grill'] });
  });
});

describe('team notes', () => {
  test('teammates share notes the other team can’t see', () => {
    const S = started();
    ok(S, 'h', { type: 'notes', i: 2, text: '  something   edible? ' });
    assert.deepEqual(viewFor(S, 'p3').teams.A.notes, ['', '', 'something edible?', '']);
    assert.equal(viewFor(S, 'p2').teams.A.notes, null);
    addPlayer(S, 'late', 'Jo');
    assert.equal(viewFor(S, 'late').teams.A.notes, null);
    refused(S, 'late', { type: 'notes', i: 0, text: 'x' });
    refused(S, 'h', { type: 'notes', i: 4, text: 'x' });
  });

  test('notes start empty in each new game, and not before', () => {
    const S = lobby();
    refused(S, 'h', { type: 'notes', i: 0, text: 'x' });
    ok(S, 'h', { type: 'start' });
    ok(S, 'h', { type: 'notes', i: 0, text: 'x' });
    ok(S, 'h', { type: 'reset' });
    ok(S, 'h', { type: 'start' });
    assert.deepEqual(S.teams.A.notes, ['', '', '', '']);
  });
});

describe('host hand-off', () => {
  test('chat messages are numbered, and old saves get numbers too', () => {
    const S = started();
    ok(S, 'p2', { type: 'chat', text: 'one' });
    ok(S, 'p2', { type: 'chat', ch: 'team', text: 'two' });
    assert.ok(S.teams.B.chat[0].n > S.chat[0].n);
    const old = JSON.parse(JSON.stringify(S));
    for (const m of [...old.chat, ...old.teams.B.chat]) delete m.n;
    normalizeState(old);
    assert.ok(old.chat[0].n > 0 && old.teams.B.chat[0].n > old.chat[0].n);
  });

  test('the host can hand the game to an online player', () => {
    const S = started();
    refused(S, 'p2', { type: 'handoff', id: 'p3' });
    refused(S, 'h', { type: 'handoff', id: 'h' });
    S.players.p4.online = false;
    refused(S, 'h', { type: 'handoff', id: 'p4' });
    ok(S, 'h', { type: 'handoff', id: 'p2' });
    assert.equal(S.host, 'p2');
    assert.equal(viewFor(S, 'p2').host, 'p2');
    refused(S, 'h', { type: 'reset' });
  });
});

describe('after a round’s results', () => {
  test('by default the game waits until someone on each team is ready, and either can take it back', () => {
    const S = started();
    assert.equal(S.settings.pause, true);
    playRound(S);
    ok(S, 'h', { type: 'next' });
    assert.equal(S.phase, 'reveal');
    assert.equal(viewFor(S, 'p2').teams.A.ready, true, 'the other team sees Coral is ready');
    assert.equal(viewFor(S, 'p2').teams.A.readyBy, 'h');
    ok(S, 'p3', { type: 'next', ready: false });
    assert.equal(viewFor(S, 'p2').teams.A.ready, false);
    ok(S, 'p2', { type: 'next', ready: true });
    assert.equal(S.phase, 'reveal');
    ok(S, 'p3', { type: 'next', ready: true });
    assert.equal(S.phase, 'clue');
    assert.equal(S.round, 2);
    playRound(S);
    assert.equal(viewFor(S, 'h').teams.A.ready, false, 'readiness starts over each round');
  });

  test('the host can move everyone on without waiting; nobody else can', () => {
    const S = started();
    playRound(S);
    refused(S, 'p2', { type: 'next', force: true });
    assert.equal(S.phase, 'reveal');
    ok(S, 'h', { type: 'next', force: true });
    assert.equal(S.phase, 'clue');
  });

  test('a team with nobody online doesn’t hold the game up', () => {
    const S = started();
    playRound(S);
    S.players.p2.online = false;
    S.players.p4.online = false;
    ok(S, 'h', { type: 'next' });
    assert.equal(S.phase, 'clue');
  });

  test('with the pause off, anyone on a team moves everyone on', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', pause: false });
    refused(S, 'h', { type: 'settings', pause: 'no' });
    ok(S, 'h', { type: 'start' });
    playRound(S);
    ok(S, 'p4', { type: 'next' });
    assert.equal(S.phase, 'clue');
    assert.equal(viewFor(S, 'p4').settings.pause, false);
  });
});

describe('choosing encryptors', () => {
  test('whoever has gone longest without encrypting goes next, and the order carries on into the next game', () => {
    const S = lobby();
    addPlayer(S, 'p5', 'Kim'); // Coral: h, p3, p5
    ok(S, 'h', { type: 'start' });
    const order = [S.teams.A.enc];
    for (let r = 0; r < 3; r++) {
      playRound(S);
      moveOn(S);
      order.push(S.teams.A.enc);
    }
    assert.deepEqual(order, ['h', 'p3', 'p5', 'h']);
    ok(S, 'h', { type: 'reset' });
    ok(S, 'h', { type: 'start' });
    assert.equal(S.teams.A.enc, 'p3', 'p3 has waited longest');
  });

  test('passing goes to the teammate who has waited longest, and only to someone online', () => {
    const S = lobby();
    addPlayer(S, 'p5', 'Kim');
    ok(S, 'h', { type: 'start' });
    ok(S, 'h', { type: 'pass' });
    assert.equal(S.teams.A.enc, 'p3');
    S.players.h.online = false;
    S.players.p5.online = false;
    refused(S, 'p3', { type: 'pass' });
  });

  test('the host can pick an encryptor before their team’s clues are in, who gets a new code', () => {
    const S = started();
    const code = S.teams.A.code.join('');
    refused(S, 'p2', { type: 'encryptor', id: 'p3' });
    ok(S, 'h', { type: 'encryptor', id: 'p3' });
    assert.equal(S.teams.A.enc, 'p3');
    assert.notEqual(S.teams.A.code.join(''), code, 'the old encryptor saw the first code');
    assert.deepEqual(viewFor(S, 'p3').teams.A.code, S.teams.A.code);
    assert.equal(viewFor(S, 'h').teams.A.code, null);
    refused(S, 'h', { type: 'encryptor', id: 'nobody' });
    S.players.p4.online = false;
    refused(S, 'h', { type: 'encryptor', id: 'p4' });
    ok(S, 'p3', { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] });
    refused(S, 'h', { type: 'encryptor', id: 'h' });
  });
});

describe('nudges', () => {
  const T0 = 1_000_000;
  test('anyone can nudge an encryptor everyone is waiting on, now and then', () => {
    const S = started();
    const enc = S.teams.B.enc;
    assert.equal(act(S, 'h', { type: 'nudge', team: 'B' }, { now: T0 }), null);
    assert.equal(viewFor(S, enc).teams.B.nudges, 1);
    assert.equal(viewFor(S, enc).teams.B.nudgeBy, 'h');
    assert.equal(typeof act(S, 'p3', { type: 'nudge', team: 'B' }, { now: T0 + 1000 }), 'string', 'too soon after the last');
    assert.equal(act(S, 'p3', { type: 'nudge', team: 'B' }, { now: T0 + NUDGE_EVERY }), null);
    assert.equal(S.teams.B.nudges, 2);
    assert.equal(typeof act(S, enc, { type: 'nudge', team: 'B' }, { now: T0 + 2 * NUDGE_EVERY }), 'string', 'not yourself');
    refused(S, 'h', { type: 'nudge', team: 'C' });
    ok(S, enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] });
    assert.equal(typeof act(S, 'h', { type: 'nudge', team: 'B' }, { now: T0 + 3 * NUDGE_EVERY }), 'string', 'their clues are in');
  });

  test('a new encryptor starts with no nudges', () => {
    const S = started();
    assert.equal(act(S, 'h', { type: 'nudge', team: 'B' }, { now: T0 }), null);
    ok(S, S.teams.B.enc, { type: 'pass' });
    assert.equal(S.teams.B.nudges, 0);
  });
});

describe('the host’s clock controls', () => {
  const at = (S, id, a, now) => assert.equal(act(S, id, a, { now }), null);
  const no = (S, id, a, now) => assert.equal(typeof act(S, id, a, { now }), 'string');
  const clues = { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] };

  function timed(more = {}) {
    const S = lobby();
    at(S, 'h', { type: 'settings', timer: 30, ...more }, 0);
    at(S, 'h', { type: 'start' }, 0);
    return S;
  }

  test('pause, start again and add time', () => {
    const S = timed();
    assert.equal(S.deadline, null, 'by default the clock waits for one team to finish');
    no(S, 'h', { type: 'clock', pause: true }, 500);
    at(S, S.teams.A.enc, clues, 1000);
    assert.equal(S.deadline, 31000);
    no(S, 'p2', { type: 'clock', pause: true }, 2000);
    at(S, 'h', { type: 'clock', pause: true }, 11000);
    assert.equal(S.deadline, null);
    assert.equal(expire(S, 60000), false, 'a paused clock never runs out');
    assert.equal(viewFor(S, 'p2', 60000).pausedLeft, 20000);
    at(S, 'h', { type: 'clock', add: true }, 60000);
    assert.equal(viewFor(S, 'p2', 60000).pausedLeft, 20000 + ADD_TIME * 1000);
    at(S, 'h', { type: 'clock', pause: false }, 70000);
    assert.equal(S.deadline, 70000 + 20000 + ADD_TIME * 1000);
    assert.equal(viewFor(S, 'p2', 70000).pausedLeft, null);
    at(S, 'h', { type: 'clock', add: true }, 80000);
    assert.equal(S.deadline, 70000 + 20000 + 2 * ADD_TIME * 1000);
  });

  test('a paused clock stays paused into the next step, with that step’s full time, until the host resumes', () => {
    const S = timed();
    at(S, S.teams.A.enc, clues, 1000);
    at(S, 'h', { type: 'clock', pause: true }, 2000);
    at(S, S.teams.B.enc, clues, 3000);
    assert.equal(S.phase, 'guess');
    assert.equal(S.deadline, null);
    assert.equal(viewFor(S, 'p2', 3000).pausedLeft, null, 'the guessing clock waits for one team to lock in');
    assert.equal(viewFor(S, 'p2', 3000).held, true, 'but everyone sees the host paused it');
    const g = guesser(S, 'A');
    S.teams.A.code.forEach((v, i) => at(S, g, { type: 'pick', k: 'decode', i, v }, 4000));
    at(S, g, { type: 'lock' }, 5000);
    assert.equal(S.deadline, null, 'still paused');
    assert.equal(viewFor(S, 'p2', 5000).pausedLeft, 30000, 'with the full time');
    assert.equal(expire(S, 99000), false);
    at(S, 'h', { type: 'clock', pause: false }, 9000);
    assert.equal(S.deadline, 39000);
    assert.equal(viewFor(S, 'p2', 9000).held, false);
    assert.equal(viewFor(S, 'p2', 9000).pausedLeft, null);
  });

  test('timed from the start of each step, the next step starts paused with its full time', () => {
    const S = timed({ clockFrom: 'start' });
    at(S, 'h', { type: 'clock', pause: true }, 10000);
    assert.equal(S.paused, 20000);
    for (const k of ['A', 'B']) at(S, S.teams[k].enc, clues, 11000);
    assert.equal(S.phase, 'guess');
    assert.equal(S.deadline, null);
    assert.equal(viewFor(S, 'p2', 11000).pausedLeft, 30000);
    at(S, 'h', { type: 'clock', add: true }, 11500);
    at(S, 'h', { type: 'clock', pause: false }, 12000);
    assert.equal(S.deadline, 12000 + 30000 + ADD_TIME * 1000);
  });

  test('a pause with no clock running yet just lifts when the host resumes; a new game starts without one', () => {
    const S = timed();
    at(S, S.teams.A.enc, clues, 1000);
    at(S, 'h', { type: 'clock', pause: true }, 2000);
    at(S, S.teams.B.enc, clues, 3000);
    no(S, 'p2', { type: 'clock', pause: false }, 3500);
    at(S, 'h', { type: 'clock', add: true }, 3500); // nothing to add to
    at(S, 'h', { type: 'clock', pause: false }, 3500);
    assert.equal(S.deadline, null, 'the clock still waits for a team to lock in');
    assert.equal(S.held, false);
    const g = guesser(S, 'A');
    S.teams.A.code.forEach((v, i) => at(S, g, { type: 'pick', k: 'decode', i, v }, 4000));
    at(S, g, { type: 'lock' }, 5000);
    assert.equal(S.deadline, 35000);
    at(S, 'h', { type: 'clock', pause: true }, 6000);
    at(S, 'h', { type: 'reset' }, 7000);
    assert.equal(S.held, false);
    const old = timed();
    at(old, old.teams.A.enc, clues, 1000);
    at(old, 'h', { type: 'clock', pause: true }, 2000);
    delete old.held; // saved before a pause lasted from step to step
    normalizeState(old);
    assert.equal(old.held, true);
    at(old, 'h', { type: 'clock', pause: false }, 3000);
    assert.equal(old.deadline, 32000);
  });

  test('a new encryptor gets the full time, even while the clock is paused', () => {
    const S = timed();
    at(S, S.teams.A.enc, clues, 1000);
    at(S, 'h', { type: 'clock', pause: true }, 29000);
    at(S, 'h', { type: 'encryptor', id: members(S, 'B').find((id) => id !== S.teams.B.enc) }, 30000);
    assert.equal(viewFor(S, 'h', 30000).pausedLeft, 30000);
  });

  test('the clock can run for both teams from the start of each step', () => {
    const S = timed({ clockFrom: 'start' });
    no(S, 'h', { type: 'settings', clockFrom: 'later' }, 0);
    assert.equal(S.deadline, 30000, 'clues are timed from the start');
    assert.ok(expire(S, 30000));
    assert.equal(S.phase, 'guess');
    assert.deepEqual(S.teams.A.clues, [TIMEOUT_CLUE, TIMEOUT_CLUE, TIMEOUT_CLUE]);
    assert.equal(S.deadline, 60000, 'guessing is timed from its start too');
    const g = guesser(S, 'A');
    S.teams.A.code.forEach((v, i) => at(S, g, { type: 'pick', k: 'decode', i, v }, 31000));
    at(S, g, { type: 'lock' }, 32000);
    at(S, g, { type: 'unlock' }, 33000);
    assert.equal(S.deadline, 60000, 'unlocking doesn’t stop it');
    assert.ok(expire(S, 60000));
    assert.equal(S.phase, 'reveal');
    at(S, 'h', { type: 'next', force: true }, 70000);
    assert.equal(S.deadline, 100000, 'the next round’s clues are timed from its start');
  });
});

describe('between games', () => {
  function toTheEnd(S) {
    playRound(S);
    moveOn(S);
    playRound(S, { intercept: { A: true, B: false } });
    moveOn(S);
    playRound(S, { intercept: { A: true, B: false } });
    moveOn(S);
    assert.equal(S.phase, 'over');
  }

  test('the host can start the next game straight away, with the same teams', () => {
    const S = started();
    ok(S, 'p2', { type: 'chat', ch: 'team', text: 'our secret plan' });
    refused(S, 'h', { type: 'again' });
    toTheEnd(S);
    refused(S, 'p2', { type: 'again' });
    ok(S, 'h', { type: 'again' });
    assert.equal(S.phase, 'clue');
    assert.equal(S.round, 1);
    assert.deepEqual(members(S, 'A'), ['h', 'p3']);
    assert.equal(S.teams.A.intercepts, 0);
    assert.equal(S.teams.B.chat.length, 0, 'team chat goes with the game');
    assert.equal(S.stats.games, 1, 'the last game stays on the scoreboard');
  });

  test('or shuffle the teams first, with the players online spread evenly', () => {
    const S = lobby();
    for (const id of ['p5', 'p6']) addPlayer(S, id, id);
    ok(S, 'h', { type: 'start' });
    toTheEnd(S);
    S.players.p5.online = false;
    S.players.p6.online = false;
    ok(S, 'h', { type: 'again', shuffle: true });
    assert.equal(S.phase, 'clue');
    for (const t of ['A', 'B']) assert.equal(members(S, t).filter((id) => S.players[id].online).length, 2);
  });

  test('shuffling needs four players online on teams; the same teams need two on each', () => {
    const S = started();
    toTheEnd(S);
    S.players.p4.online = false;
    refused(S, 'h', { type: 'again', shuffle: true });
    refused(S, 'h', { type: 'again' });
    assert.equal(S.phase, 'over');
    assert.deepEqual(members(S, 'B'), ['p2', 'p4'], 'nothing changed');
  });

  test('after a game, someone watching picks a team for the next one without asking, and joins it when that starts', () => {
    const S = lobby();
    addPlayer(S, 'w', 'Wren');
    addPlayer(S, 'x', 'Xi');
    ok(S, 'w', { type: 'team', team: null });
    ok(S, 'x', { type: 'team', team: null });
    ok(S, 'h', { type: 'start' });
    ok(S, 'h', { type: 'seer', id: 'x' });
    toTheEnd(S);
    ok(S, 'w', { type: 'team', team: 'B' });
    ok(S, 'x', { type: 'team', team: 'A' }); // seeing everything doesn't matter now: everyone's words are out
    assert.equal(S.players.w.team, null, 'not on the team that just played');
    assert.equal(viewFor(S, 'w').myAsk, 'B');
    assert.deepEqual(viewFor(S, 'h').asks, [{ id: 'w', team: 'B' }, { id: 'x', team: 'A' }]);
    ok(S, 'h', { type: 'letin', id: 'w', ok: true });
    assert.equal(S.players.w.team, null, 'the host doesn’t need to let them in');
    refused(S, 'p2', { type: 'team', team: 'A' }); // players stay put until the next game
    ok(S, 'x', { type: 'team', team: null }); // changed their mind
    ok(S, 'h', { type: 'again' });
    assert.deepEqual(members(S, 'B'), ['p2', 'p4', 'w']);
    assert.equal(S.players.x.team, null);
    assert.deepEqual(S.asks, {});
  });

  test('a team picked after a game also counts towards starting the next, and holds in the waiting room', () => {
    const S = started();
    addPlayer(S, 'w', 'Wren');
    toTheEnd(S);
    S.players.p4.online = false;
    refused(S, 'h', { type: 'again' }); // Cobalt has one player online
    ok(S, 'w', { type: 'team', team: 'B' });
    ok(S, 'h', { type: 'again' });
    assert.equal(S.players.w.team, 'B');
    const T = started();
    addPlayer(T, 'w', 'Wren');
    toTheEnd(T);
    ok(T, 'w', { type: 'team', team: 'A' });
    ok(T, 'h', { type: 'reset' });
    assert.equal(T.players.w.team, 'A');
  });

  test('the host can end a game part way through, and it doesn’t count', () => {
    const S = started();
    const enc = S.teams.A.enc;
    playRound(S, { intercept: { A: true, B: false } });
    ok(S, 'h', { type: 'reset' });
    assert.equal(S.phase, 'lobby');
    assert.equal(S.stats.games, 0);
    const row = S.stats.players[enc];
    assert.ok(!row || (row.clued === 0 && row.decoded === 0), 'nor do its rounds as encryptor');
    ok(S, 'h', { type: 'start' });
    assert.deepEqual(S.clueTally, {}, 'the next game starts its own count');
  });

  test('an older save part way through a game keeps the rounds it already counted, and counts the rest once', () => {
    const S = started();
    const enc = S.teams.A.enc;
    playRound(S);
    delete S.clueTally; // saved before rounds waited for the end of the game:
    S.stats.players[enc] = { name: 'Host', played: 0, won: 0, clued: 1, decoded: 1, intercepted: 0 }; // round 1 was counted then
    normalizeState(S);
    moveOn(S);
    playRound(S, { intercept: { A: true, B: false } });
    moveOn(S);
    playRound(S, { intercept: { A: true, B: false } });
    assert.equal(S.phase, 'reveal');
    assert.equal(S.winner, 'A');
    assert.equal(S.stats.players[enc].clued, 2, 'round 1 before the save, and round 3 after it');
  });

  test('games saved before these settings load with the pause on and the clock as it was', () => {
    const S = started();
    delete S.settings.pause;
    delete S.settings.clockFrom;
    delete S.paused;
    delete S.encSeq;
    delete S.teams.A.ready;
    delete S.teams.A.nudges;
    normalizeState(S);
    assert.equal(S.settings.pause, true);
    assert.equal(S.settings.clockFrom, 'first');
    assert.equal(S.paused, null);
    assert.equal(S.encSeq, 0);
    assert.equal(S.teams.A.ready, null);
    assert.equal(S.teams.A.nudges, 0);
    assert.deepEqual(S.teams.A.words.length, 4, 'the game itself is kept');
  });
});

/** A game that has reached the word tiebreak: Coral (h, p3) against Cobalt (p2, p4). */
function atTiebreak() {
  const S = started();
  playRound(S, { decode: { A: false, B: false } });
  moveOn(S);
  playRound(S, { decode: { A: false, B: false } });
  moveOn(S);
  assert.equal(S.phase, 'tiebreak');
  return S;
}

/** Both teams' clues are in, so the guessing has started. */
function guessing(S) {
  for (const k of ['A', 'B']) ok(S, S.teams[k].enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] });
  assert.equal(S.phase, 'guess');
  return S;
}

describe('a fairer tiebreak', () => {
  test('the team sees who locked in, and can unlock to change its guesses until the other team is in', () => {
    const S = atTiebreak();
    ok(S, 'p3', { type: 'tb', words: ['a', 'b', 'c', 'd'] });
    assert.equal(viewFor(S, 'h').teams.A.tb.by, 'p3');
    assert.equal(viewFor(S, 'p2').teams.A.tb, null, 'the other team only sees that they’re in');
    assert.equal(viewFor(S, 'p2').teams.A.tbIn, true);
    refused(S, 'p2', { type: 'tbunlock' }); // Cobalt has nothing to unlock
    ok(S, 'h', { type: 'tbunlock' });
    assert.equal(viewFor(S, 'p2').teams.A.tbIn, false);
    assert.deepEqual(viewFor(S, 'p3').teams.A.tbLast, ['a', 'b', 'c', 'd'], 'the form starts again from the unlocked guesses');
    assert.equal(viewFor(S, 'p2').teams.A.tbLast, null);
    ok(S, 'h', { type: 'tb', words: S.teams.B.words });
    ok(S, 'p2', { type: 'tb', words: ['x', '', '', ''] });
    assert.equal(S.phase, 'over');
    assert.equal(S.winner, 'A');
    refused(S, 'h', { type: 'tbunlock' });
  });

  test('once a team is in and the other has all gone a while, the host can settle it without them', () => {
    const S = atTiebreak();
    const t = 1_000_000;
    const at = (id, a, now = t) => act(S, id, a, { now });
    assert.equal(typeof at('h', { type: 'tbsettle' }), 'string', 'nobody is in yet');
    assert.equal(at('p3', { type: 'tb', words: [S.teams.B.words[0], '', '', ''] }), null);
    assert.match(at('h', { type: 'tbsettle' }), /still online/);
    assert.equal(viewFor(S, 'h', t).teams.B.awayIn, null);
    for (const id of ['p2', 'p4']) Object.assign(S.players[id], { online: false, offlineAt: t - 5000 });
    assert.equal(viewFor(S, 'h', t).teams.B.awayIn, TAKEOVER_AFTER - 5000, 'how long until the host can');
    assert.equal(viewFor(S, 'h', t).teams.A.awayIn, null);
    assert.match(at('h', { type: 'tbsettle' }), /seconds/);
    assert.equal(typeof at('p3', { type: 'tbsettle' }, t + TAKEOVER_AFTER), 'string', 'only the host');
    assert.equal(viewFor(S, 'h', t + TAKEOVER_AFTER).teams.B.awayIn, 0);
    assert.equal(at('h', { type: 'tbsettle' }, t + TAKEOVER_AFTER), null);
    assert.equal(S.phase, 'over');
    assert.equal(S.winner, 'A');
    assert.deepEqual(S.tbResult.B.n, 0, 'Cobalt named none');
    assert.match(S.reason, /Nobody on Cobalt was online to answer\./);
    assert.equal(S.stats.games, 1, 'the game counts');
  });

  test('settling a tiebreak where the team that’s in named nothing either is a draw', () => {
    const S = atTiebreak();
    ok(S, 'h', { type: 'tb', words: ['nothing like it', '', '', ''] });
    for (const id of ['p2', 'p4']) Object.assign(S.players[id], { online: false, offlineAt: 0 }); // left on purpose
    ok(S, 'h', { type: 'tbsettle' });
    assert.equal(S.winner, null);
    assert.equal(S.stats.draws, 1);
  });

  test('a guess with one letter missing or two swapped counts, in a word of five letters or more', () => {
    assert.ok(typoOf('elphant', 'Elephant'));
    assert.ok(typoOf('elehpant', 'elephant'));
    assert.ok(typoOf('Elphants', 'elephant'));
    assert.ok(typoOf('the elephnat', 'Elephant'));
    assert.ok(typoOf('glases', 'Glasses'));
    assert.ok(typoOf('мсоква', 'Москва'));
    assert.ok(!typoOf('horse', 'house'), 'a wrong letter makes another word');
    assert.ok(!typoOf('eelephant', 'elephant'), 'not an extra letter');
    assert.ok(!typoOf('elpehnat', 'elephant'), 'not two slips');
    assert.ok(!typoOf('kiw', 'kiwi'), 'not in a short word');
    assert.ok(!typoOf('कमल', 'कमाल'), 'not where a mark is a vowel');
    assert.ok(!typoOf('', 'elephant'));
  });

  test('near misses are counted, and marked as such in the result', () => {
    const S = atTiebreak();
    S.teams.B.words = ['Elephant', 'Glasses', 'House', 'Kiwi'];
    S.teams.A.words = ['Moon', 'Star', 'Comet', 'Planet'];
    ok(S, 'h', { type: 'tb', words: ['elphant', 'glasses', 'horse', 'kiw'] });
    ok(S, 'p2', { type: 'tb', words: ['moon', '', '', ''] });
    assert.deepEqual(S.tbResult.A.m, [true, true, false, false]);
    assert.deepEqual(S.tbResult.A.typo, [true, false, false, false]);
    assert.equal(S.tbResult.A.n, 2);
    assert.equal(S.winner, 'A');
    assert.deepEqual(viewFor(S, 'p4').tbResult.A.typo, [true, false, false, false]);
  });

  test('a team sees who locked in its answers when guessing', () => {
    const S = guessing(started());
    const g = guesser(S, 'A');
    S.teams.A.code.forEach((v, i) => ok(S, g, { type: 'pick', k: 'decode', i, v }));
    ok(S, g, { type: 'lock' });
    assert.equal(viewFor(S, S.teams.A.enc).teams.A.myLock.by, g);
    assert.equal(viewFor(S, 'p2').teams.A.myLock, null);
  });
});

describe('who set each number', () => {
  test('each pick remembers who set it, for that team only', () => {
    const S = lobby();
    addPlayer(S, 'p5', 'Kim'); // a third player on Coral
    ok(S, 'h', { type: 'start' });
    guessing(S);
    const [x, y] = members(S, 'A').filter((id) => id !== S.teams.A.enc);
    ok(S, x, { type: 'pick', k: 'decode', i: 0, v: 2 });
    ok(S, y, { type: 'pick', k: 'decode', i: 1, v: 3 });
    assert.deepEqual(viewFor(S, x).teams.A.pickBy.dec, [x, y, null]);
    ok(S, y, { type: 'pick', k: 'decode', i: 2, v: 2 }); // the 2 moves from clue 1 to clue 3
    assert.deepEqual(S.teams.A.draft.decode, [0, 3, 2]);
    assert.deepEqual(S.teams.A.pickBy.dec, [null, y, y]);
    ok(S, x, { type: 'pick', k: 'decode', i: 1, v: 0 });
    assert.deepEqual(S.teams.A.pickBy.dec, [null, null, y]);
    assert.equal(viewFor(S, 'p2').teams.A.pickBy, null, 'the other team doesn’t see it');
  });

  test('a new round starts with nobody’s picks', () => {
    const S = started();
    playRound(S);
    moveOn(S);
    assert.deepEqual(S.teams.A.pickBy, { dec: [null, null, null], icp: [null, null, null] });
  });
});

describe('seeing everything', () => {
  /** A game under way, with Wren watching. */
  function watched() {
    const S = lobby();
    addPlayer(S, 'w', 'Wren');
    ok(S, 'w', { type: 'team', team: null });
    refused(S, 'h', { type: 'seer', id: 'w' }); // not before the game
    ok(S, 'h', { type: 'start' });
    return S;
  }

  test('the host can let someone watching see what both teams see, and everyone sees who', () => {
    const S = watched();
    refused(S, 'p2', { type: 'seer', id: 'w' });
    refused(S, 'h', { type: 'seer', id: 'p2' }); // on a team
    ok(S, 'w', { type: 'team', team: 'A' }); // asks to join
    ok(S, 'h', { type: 'seer', id: 'w' });
    assert.equal(S.asks.w, undefined, 'their request to join is dropped');
    const v = viewFor(S, 'w');
    for (const k of ['A', 'B']) {
      assert.deepEqual(v.teams[k].words, S.teams[k].words);
      assert.deepEqual(v.teams[k].code, S.teams[k].code);
    }
    assert.deepEqual(viewFor(S, 'p2').seers, ['w']);
    ok(S, 'h', { type: 'chat', ch: 'team', text: 'psst' });
    assert.ok(!JSON.stringify(viewFor(S, 'w')).includes('psst'), 'team chat stays with the team');
    refused(S, 'w', { type: 'team', team: 'B' });
    addPlayer(S, 'x', 'Xi'); // someone else watching sees nothing new
    assert.equal(viewFor(S, 'x').teams.A.words, null);
    assert.equal(viewFor(S, 'x').teams.A.code, null);
  });

  test('someone who sees everything stays in the room when they leave, so they can’t come back as someone new to ask to join', () => {
    const S = watched();
    addPlayer(S, 'x', 'Xi');
    assert.ok(removable(S, 'x'), 'someone else watching can be dropped');
    ok(S, 'h', { type: 'seer', id: 'w' });
    assert.ok(!removable(S, 'w'));
    Object.assign(S, { phase: 'over' });
    assert.ok(removable(S, 'w'), 'after the game everyone’s words are out anyway');
  });

  test('it lasts until the game ends, and goes with a removed player', () => {
    const S = watched();
    ok(S, 'h', { type: 'seer', id: 'w' });
    ok(S, 'h', { type: 'reset' });
    assert.deepEqual(S.seers, {});
    assert.equal(viewFor(S, 'w').seers.length, 0);
    ok(S, 'w', { type: 'team', team: 'A' });
    const T = watched();
    ok(T, 'h', { type: 'seer', id: 'w' });
    ok(T, 'h', { type: 'kick', id: 'w' });
    assert.deepEqual(T.seers, {});
  });
});

describe('the host’s saved settings', () => {
  test('a new room starts with them, leaving out any that no longer work', () => {
    const S = useSavedSettings(newGame('ABCDE', 'h'), { packs: ['classic', 'gone'], custom: ['Alpha', 'Beta'], timer: 60, clockFrom: 'start', pause: false, stakes: 3, rounds: 8 });
    assert.deepEqual(S.settings, { packs: ['classic'], custom: ['Alpha', 'Beta'], timer: 60, clockFrom: 'start', pause: false, stakes: 3 });
    assert.equal(useSavedSettings(newGame('F', 'h'), { stakes: 5 }).settings.stakes, 2, 'stakes that aren’t offered fall back to 2');
    assert.equal(S.maxRounds, 8);
    const own = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    assert.deepEqual(useSavedSettings(newGame('B', 'h'), { packs: [], custom: own }).settings.packs, [], 'only their own words');
    const few = useSavedSettings(newGame('C', 'h'), { packs: [], custom: ['a'] });
    assert.deepEqual([few.settings.packs, few.settings.custom], [['classic'], ['a']], 'never fewer than eight words');
    assert.equal(useSavedSettings(newGame('D', 'h'), null).settings.timer, 0);
    assert.equal(useSavedSettings(newGame('E', 'h'), { timer: 45, rounds: 7 }).maxRounds, 0);
  });
});

describe('the scoreboard rows', () => {
  test('a player who leaves and comes back as someone new keeps their row', () => {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Host');
    addPlayer(S, 'b', 'Bo');
    S.stats.players.b = { name: 'Bo', played: 1, won: 1, clued: 4, decoded: 3, intercepted: 1 };
    delete S.players.b; // Bo left
    addPlayer(S, 'b2', 'Bo');
    assert.equal(viewFor(S, 'b2').stats.players.b2.clued, 4);
    assert.ok(!S.stats.players.b);
  });
});

describe('stakes', () => {
  test('the host can play to three intercepts or fumbles; everyone sees it', () => {
    const S = lobby();
    assert.equal(S.settings.stakes, 2, 'two, as usual, unless the host changes it');
    refused(S, 'p2', { type: 'settings', stakes: 3 });
    refused(S, 'h', { type: 'settings', stakes: 4 });
    refused(S, 'h', { type: 'settings', stakes: '3' });
    ok(S, 'h', { type: 'settings', stakes: 3 });
    assert.equal(viewFor(S, 'p2').settings.stakes, 3);
    ok(S, 'h', { type: 'start' });
    refused(S, 'h', { type: 'settings', stakes: 2 }); // not during a game
  });

  test('playing to three, two intercepts don’t win yet; the third does', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', stakes: 3 });
    ok(S, 'h', { type: 'start' });
    playRound(S);
    moveOn(S);
    for (let i = 0; i < 2; i++) {
      playRound(S, { intercept: { A: true, B: false } });
      assert.equal(S.after, 'next', `${i + 1} intercepts`);
      moveOn(S);
    }
    playRound(S, { intercept: { A: true, B: false } });
    assert.equal(S.winner, 'A');
    assert.equal(S.reason, 'Coral intercepted three codes.');
  });

  test('playing to three, the third fumble loses', () => {
    const S = lobby();
    ok(S, 'h', { type: 'settings', stakes: 3 });
    ok(S, 'h', { type: 'start' });
    for (let i = 0; i < 2; i++) {
      playRound(S, { decode: { A: true, B: false } });
      moveOn(S);
    }
    playRound(S, { decode: { A: true, B: false } });
    assert.equal(S.reason, 'Cobalt fumbled three of its own codes.');
  });

  test('older saves play to two', () => {
    const S = started();
    delete S.settings.stakes;
    assert.equal(normalizeState(S).settings.stakes, 2);
  });
});

describe('no repeats tonight', () => {
  /** A lobby whose only words are sixteen of the host's own. */
  function sixteen() {
    const S = lobby();
    ok(S, 'h', { type: 'settings', packs: [], custom: Array.from({ length: 16 }, (_, i) => 'word' + String.fromCharCode(97 + i)).join(',') });
    return S;
  }
  const dealt = (S) => [...S.teams.A.words, ...S.teams.B.words];

  test('the next game deals words not dealt yet, and the list starts over when they run out', () => {
    const S = sixteen();
    ok(S, 'h', { type: 'start' });
    const first = dealt(S);
    assert.equal(viewFor(S, 'h').settings.unused, 8);
    ok(S, 'h', { type: 'reset' });
    ok(S, 'h', { type: 'start' });
    const second = dealt(S);
    assert.ok(!second.some((w) => first.includes(w)), 'none of the first game’s words');
    assert.equal(viewFor(S, 'h').settings.unused, 0);
    ok(S, 'h', { type: 'reset' });
    ok(S, 'h', { type: 'start' });
    assert.equal(dealt(S).length, 8, 'all words dealt: the whole pool is back');
    assert.equal(viewFor(S, 'h').settings.unused, 8);
  });

  test('playing again counts too, and nobody is sent the list', () => {
    const S = sixteen();
    ok(S, 'h', { type: 'start' });
    const first = dealt(S);
    Object.assign(S, { phase: 'over' });
    ok(S, 'h', { type: 'again' });
    assert.ok(!dealt(S).some((w) => first.includes(w)));
    for (const id of ['h', 'p2']) assert.ok(!JSON.stringify(viewFor(S, id)).includes('"dealt"'));
  });

  test('an older save part way through a game counts its words as dealt', () => {
    const S = sixteen();
    ok(S, 'h', { type: 'start' });
    const words = dealt(S);
    delete S.dealt;
    normalizeState(S);
    assert.deepEqual(S.dealt.slice().sort(), words.map((w) => w.toLowerCase()).sort());
  });
});

describe('best-clue vote', () => {
  /** A game Coral won in three rounds: Host wrote Coral's clues in round 1, Sam in round 2. */
  function finished() {
    const S = started();
    playRound(S);
    moveOn(S);
    playRound(S, { intercept: { A: true, B: false } });
    moveOn(S);
    playRound(S, { intercept: { A: true, B: false } });
    moveOn(S);
    assert.equal(S.phase, 'over');
    return S;
  }

  test('opens when the game ends: one vote each, which moves, or can be taken back', () => {
    const S = started();
    refused(S, 'p2', { type: 'vote', clue: 'A:1:0' }); // not yet
    const G = finished();
    const mine = G.teams.A.history[0].enc;
    const other = members(G, 'B')[0];
    refused(G, mine, { type: 'vote', clue: 'A:1:0' }); // their own clue
    ok(G, other, { type: 'vote', clue: 'A:1:0' });
    ok(G, 'p4', { type: 'vote', clue: 'A:1:0' });
    assert.deepEqual(viewFor(G, mine).votes, [{ clue: 'A:1:0', n: 2 }]);
    assert.equal(viewFor(G, other).myVote, 'A:1:0');
    assert.equal(viewFor(G, mine).myVote, null);
    ok(G, other, { type: 'vote', clue: 'B:2:1' });
    assert.deepEqual(viewFor(G, mine).votes, [{ clue: 'A:1:0', n: 1 }, { clue: 'B:2:1', n: 1 }]);
    ok(G, other, { type: 'vote', clue: null });
    assert.deepEqual(viewFor(G, mine).votes, [{ clue: 'A:1:0', n: 1 }]);
  });

  test('only this game’s clues, and not a blank left when time ran out', () => {
    const G = finished();
    for (const clue of ['A:9:0', 'A:1:3', 'C:1:0', 'A:1', 7, undefined, '__proto__']) refused(G, 'p2', { type: 'vote', clue });
    G.teams.B.history[0].clues[2] = TIMEOUT_CLUE;
    refused(G, 'h', { type: 'vote', clue: 'B:1:2' });
    assert.deepEqual(findClue(G, 'B:1:1'), { text: 'zqb', enc: G.teams.B.history[0].enc, team: 'B', r: 1, i: 1 });
  });

  test('the vote of someone who has left the room no longer counts, so coming back as someone new can’t vote twice', () => {
    const G = finished();
    const other = members(G, 'B')[0];
    G.players.w = { name: 'Wat', team: null, online: true };
    ok(G, 'w', { type: 'vote', clue: 'A:1:0' });
    ok(G, other, { type: 'vote', clue: 'A:1:0' });
    assert.deepEqual(viewFor(G, other).votes, [{ clue: 'A:1:0', n: 2 }]);
    delete G.players.w; // a watcher who leaves is dropped from the room
    assert.deepEqual(viewFor(G, other).votes, [{ clue: 'A:1:0', n: 1 }]);
  });

  test('a new game starts without votes', () => {
    const G = finished();
    ok(G, 'p2', { type: 'vote', clue: 'A:1:0' });
    ok(G, 'h', { type: 'again' });
    assert.deepEqual(G.votes, {});
    assert.equal(viewFor(G, 'p2').votes, null);
  });
});

describe('watchers guessing the codes', () => {
  function watching() {
    const S = lobby();
    addPlayer(S, 'w', 'Wren');
    addPlayer(S, 'v', 'Vi');
    ok(S, 'w', { type: 'team', team: null });
    ok(S, 'v', { type: 'team', team: null });
    ok(S, 'h', { type: 'start' });
    for (const k of ['A', 'B']) ok(S, S.teams[k].enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] });
    return S;
  }
  const guess = (S, id, team, code) => code.forEach((v, i) => ok(S, id, { type: 'predict', team, i, v }));

  test('only people watching guess, once the clues are in, and nobody else sees their guesses', () => {
    const S = watching();
    refused(S, 'p2', { type: 'predict', team: 'A', i: 0, v: 1 }); // a player
    refused(S, 'w', { type: 'predict', team: 'C', i: 0, v: 1 });
    refused(S, 'w', { type: 'predict', team: 'A', i: 3, v: 1 });
    guess(S, 'w', 'A', S.teams.A.code);
    assert.deepEqual(viewFor(S, 'w').myPred.A, S.teams.A.code);
    assert.deepEqual(viewFor(S, 'w').myPred.B, [0, 0, 0]);
    for (const id of ['h', 'p2', 'v']) assert.equal(viewFor(S, id).myPred, null, `${id} doesn’t see Wren’s guesses`);
    const T = lobby();
    addPlayer(T, 'w', 'Wren');
    ok(T, 'w', { type: 'team', team: null });
    ok(T, 'h', { type: 'start' });
    refused(T, 'w', { type: 'predict', team: 'A', i: 0, v: 1 }); // still writing clues
  });

  test('someone the host lets see everything has nothing to guess', () => {
    const S = watching();
    guess(S, 'w', 'A', [1, 2, 3]);
    ok(S, 'h', { type: 'seer', id: 'w' });
    refused(S, 'w', { type: 'predict', team: 'A', i: 0, v: 1 });
    assert.equal(viewFor(S, 'w').myPred, null);
  });

  test('the results say who got which code right, and the game keeps a tally', () => {
    const S = watching();
    guess(S, 'w', 'A', S.teams.A.code);
    guess(S, 'w', 'B', wrong(S.teams.B.code));
    guess(S, 'v', 'B', S.teams.B.code);
    for (const k of ['A', 'B']) {
      S.teams[k].code.forEach((v, i) => ok(S, guesser(S, k), { type: 'pick', k: 'decode', i, v }));
      ok(S, guesser(S, k), { type: 'lock' });
    }
    assert.equal(S.phase, 'reveal');
    const v = viewFor(S, 'p2');
    assert.deepEqual(v.predRound, [{ id: 'w', okA: true, okB: false }, { id: 'v', okA: null, okB: true }]);
    assert.deepEqual(v.predTally, [{ id: 'w', name: 'Wren', right: 1, tried: 2 }, { id: 'v', name: 'Vi', right: 1, tried: 1 }]);
    moveOn(S);
    assert.equal(viewFor(S, 'w').myPred, null, 'guesses start again each round');
    assert.equal(viewFor(S, 'p2').predRound, null);
    assert.equal(viewFor(S, 'p2').predTally.length, 2, 'the tally lasts the game');
    ok(S, 'h', { type: 'reset' });
    assert.deepEqual(S.predTally, {});
  });

  test('someone watching who leaves and comes back keeps their tally, by name', () => {
    const S = watching();
    guess(S, 'w', 'A', S.teams.A.code);
    for (const k of ['A', 'B']) {
      S.teams[k].code.forEach((v, i) => ok(S, guesser(S, k), { type: 'pick', k: 'decode', i, v }));
      ok(S, guesser(S, k), { type: 'lock' });
    }
    delete S.players.w; // someone watching who leaves is dropped from the room
    addPlayer(S, 'w2', 'wren'); // and comes back as someone new
    assert.deepEqual(viewFor(S, 'p2').predTally, [{ id: 'w2', name: 'Wren', right: 1, tried: 1 }], 'one line for them, not two');
  });

  test('someone let onto a team before the results doesn’t count', () => {
    const S = watching();
    guess(S, 'w', 'A', S.teams.A.code);
    ok(S, 'w', { type: 'team', team: 'A' });
    ok(S, 'h', { type: 'letin', id: 'w', ok: true });
    for (const k of ['A', 'B']) {
      S.teams[k].code.forEach((v, i) => ok(S, guesser(S, k), { type: 'pick', k: 'decode', i, v }));
      ok(S, guesser(S, k), { type: 'lock' });
    }
    assert.deepEqual(viewFor(S, 'h').predRound, []);
  });
});

describe('player marks', () => {
  test('a player’s symbol goes to everyone with their name', () => {
    const S = lobby();
    S.players.p2.mark = '🦊';
    assert.equal(viewFor(S, 'h').players.p2.mark, '🦊');
    assert.equal(viewFor(S, 'h').players.p3.mark, '');
  });
});

describe('encryptor progress', () => {
  test('the encryptor’s page sends how many clues are written, and everyone sees the count', () => {
    const S = started();
    addPlayer(S, 'w', 'Jo');
    const enc = S.teams.A.enc;
    ok(S, enc, { type: 'progress', n: 2 });
    for (const id of ['h', 'p2', 'p3', 'p4', 'w']) assert.equal(viewFor(S, id).teams.A.written, 2, id);
    assert.equal(viewFor(S, 'h').teams.B.written, 0);
    refused(S, enc, { type: 'progress', n: 4 });
    refused(S, enc, { type: 'progress', n: '2' });
    ok(S, guesser(S, 'A'), { type: 'progress', n: 3 }); // not theirs to send: nothing changes, and nobody is told off
    assert.equal(S.teams.A.written, 2);
    ok(S, enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] });
    ok(S, enc, { type: 'progress', n: 1 }); // a count that arrives after the clues changes nothing
    assert.equal(viewFor(S, 'p2').teams.A.written, 0, 'once the clues are in, they’re what counts');
    assert.ok(!JSON.stringify(viewFor(S, 'p2')).includes('zqa'), 'and the clues stay hidden until both teams are in');
  });

  test('a new encryptor, or a fresh code, starts from nothing', () => {
    const S = started();
    ok(S, S.teams.B.enc, { type: 'progress', n: 2 });
    ok(S, S.teams.B.enc, { type: 'pass' });
    assert.equal(viewFor(S, 'h').teams.B.written, 0);
    ok(S, S.teams.B.enc, { type: 'progress', n: 1 });
    playRound(S);
    moveOn(S);
    assert.equal(S.teams.B.written, 0, 'the next round too');
  });
});

describe('naming their words after the game', () => {
  /** A game Coral wins outright, by intercepting twice. */
  function won() {
    const S = started();
    addPlayer(S, 'w', 'Jo');
    playRound(S);
    moveOn(S);
    for (let i = 0; i < 2; i++) {
      playRound(S, { intercept: { A: true, B: false } });
      moveOn(S);
    }
    assert.equal(S.phase, 'over');
    assert.equal(S.winner, 'A');
    return S;
  }

  test('each team has one go at the other team’s words, which it only sees after', () => {
    const S = won();
    S.teams.A.words = ['Elephant', 'Glasses', 'House', 'Kiwi'];
    assert.equal(viewFor(S, 'p2').teams.A.words, null, 'Cobalt hasn’t had its go yet');
    assert.equal(viewFor(S, 'w').teams.A.words, null, 'nor does anyone watching see them');
    assert.deepEqual(viewFor(S, 'h').teams.A.words, S.teams.A.words, 'Coral sees its own');
    ok(S, 'p2', { type: 'name', words: ['elphant', 'glass', 'horse', ''] });
    assert.deepEqual(S.teams.B.named, { guess: ['elphant', 'glass', 'horse', ''], by: 'p2', m: [true, true, false, false], typo: [true, false, false, false], n: 2 });
    assert.deepEqual(viewFor(S, 'p4').teams.A.words, S.teams.A.words, 'now Cobalt sees them');
    assert.deepEqual(viewFor(S, 'w').teams.A.words, S.teams.A.words, 'and so does everyone');
    assert.equal(viewFor(S, 'h').teams.B.words, null, 'Coral still has its go to come');
    assert.equal(viewFor(S, 'h').teams.B.named.n, 2);
    refused(S, 'p4', { type: 'name', words: ['a', 'b', 'c', 'd'] });
    ok(S, 'h', { type: 'name', skip: true });
    assert.equal(S.teams.A.named.skip, true);
    assert.equal(S.teams.A.named.n, 0);
    assert.deepEqual(viewFor(S, 'w').teams.B.words, S.teams.B.words);
    assert.equal(S.winner, 'A', 'it doesn’t change who won');
    assert.deepEqual([S.stats.games, S.stats.wins.A, S.stats.wins.B], [1, 1, 0], 'nor the scoreboard');
  });

  test('not during a game, not for people watching, not after a tiebreak, and not with nothing named', () => {
    const G = started();
    refused(G, 'p2', { type: 'name', words: ['a', '', '', ''] });
    const S = won();
    refused(S, 'w', { type: 'name', words: ['a', '', '', ''] });
    refused(S, 'p2', { type: 'name', words: ['', ' ', '', ''] });
    refused(S, 'p2', { type: 'name', words: 'a' });
    const T = atTiebreak();
    ok(T, 'h', { type: 'tb', words: ['a', '', '', ''] });
    ok(T, 'p2', { type: 'tb', words: ['b', '', '', ''] });
    assert.equal(T.phase, 'over');
    refused(T, 'h', { type: 'name', words: ['a', '', '', ''] });
    assert.ok(viewFor(T, 'p2').teams.A.words && viewFor(T, 'h').teams.B.words, 'after a tiebreak, all the words are out');
  });

  test('it never holds up the next game, which starts without it', () => {
    const S = won();
    ok(S, 'p2', { type: 'name', words: ['a', '', '', ''] });
    ok(S, 'h', { type: 'again' });
    assert.equal(S.phase, 'clue');
    assert.equal(S.teams.A.named, null);
    assert.equal(S.teams.B.named, null);
  });

  test('a team with nobody here misses its go, so the other team’s words don’t stay hidden for good', () => {
    const S = won();
    for (const id of ['p2', 'p4']) ok(S, id, { type: 'away', away: true });
    assert.equal(S.teams.B.named?.missed, true, 'Cobalt is all away: it misses its go at once');
    assert.equal(S.teams.B.named.by, null);
    assert.equal(S.teams.B.named.n, 0);
    assert.deepEqual(viewFor(S, 'w').teams.A.words, S.teams.A.words, 'Coral’s words are out');
    assert.equal(viewFor(S, 'w').teams.B.words, null, 'Cobalt’s wait for Coral’s go');
    ok(S, 'p2', { type: 'away', away: false });
    refused(S, 'p2', { type: 'name', words: ['a', '', '', ''] }); // too late
    assert.equal(S.teams.A.named, null, 'Coral, who are here, still have theirs');
  });

  test('a team that has all dropped out misses its go once they’ve been gone a while, without anyone doing anything', () => {
    const S = won();
    const now = Date.now();
    for (const id of ['p2', 'p4']) Object.assign(S.players[id], { online: false, offlineAt: now });
    // the network code marks them offline and sends everyone new views: no action
    const v = viewFor(S, 'w', now + 1000);
    assert.equal(v.teams.A.words, null, 'a blip, or a host reload, doesn’t count');
    assert.equal(S.deadline, now + TAKEOVER_AFTER, 'the host looks again when the wait is over');
    assert.equal(v.deadlineIn, null, 'which isn’t a clock anyone sees');
    assert.equal(expire(S, now + TAKEOVER_AFTER - 1), false);
    assert.equal(expire(S, now + TAKEOVER_AFTER), true);
    assert.equal(S.teams.B.named?.missed, true);
    assert.deepEqual(viewFor(S, 'w', now + TAKEOVER_AFTER).teams.A.words, S.teams.A.words);
    // someone who comes back in time keeps their team's go
    const T = won();
    for (const id of ['p2', 'p4']) Object.assign(T.players[id], { online: false, offlineAt: now });
    viewFor(T, 'h', now);
    Object.assign(T.players.p4, { online: true, offlineAt: undefined });
    assert.equal(expire(T, now + TAKEOVER_AFTER), false);
    assert.equal(T.teams.B.named, null);
    ok(T, 'p4', { type: 'name', words: ['a', '', '', ''] });
  });

  test('the host can show a team’s words without waiting, and the other team misses its go', () => {
    const S = won();
    refused(S, 'p2', { type: 'showwords', team: 'A' });
    refused(S, 'h', { type: 'showwords', team: 'X' });
    refused(started(), 'h', { type: 'showwords', team: 'A' });
    ok(S, 'h', { type: 'showwords', team: 'A' });
    const no = [false, false, false, false];
    assert.deepEqual(S.teams.B.named, { guess: ['', '', '', ''], by: 'h', m: no, typo: no, n: 0, skip: true, missed: true });
    assert.deepEqual(viewFor(S, 'w').teams.A.words, S.teams.A.words);
    assert.equal(viewFor(S, 'w').teams.B.words, null, 'Cobalt’s stay hidden until Coral has had its go');
    refused(S, 'p2', { type: 'name', words: ['a', '', '', ''] });
    ok(S, 'h', { type: 'showwords', team: 'A' }); // again: nothing more to do
    assert.equal(S.teams.B.named.by, 'h');
  });

  test('older saves have nobody’s go at naming yet, and nothing written', () => {
    const S = won();
    for (const t of ['A', 'B']) {
      delete S.teams[t].named;
      delete S.teams[t].written;
    }
    normalizeState(S);
    assert.equal(S.teams.B.named, null);
    assert.equal(S.teams.A.written, 0);
    ok(S, 'p2', { type: 'name', skip: true });
  });
});

describe('the replay', () => {
  test('each round keeps who set each number, shown once the game is over', () => {
    const S = started();
    playRound(S);
    moveOn(S);
    playRound(S, { intercept: { A: true, B: false } });
    const gA = guesser(S, 'A'), gB = guesser(S, 'B');
    const [r1, r2] = S.teams.A.history;
    assert.deepEqual(r1.pickBy.icp, [null, null, null], 'nobody intercepts in round 1');
    assert.deepEqual(r2.pickBy.dec, [gA, gA, gA], 'Coral’s own picks');
    assert.deepEqual(r2.pickBy.icp, [gB, gB, gB], 'Cobalt’s picks at Coral’s code');
    for (const id of ['h', 'p2']) assert.ok(viewFor(S, id).teams.A.history.every((h) => !('pickBy' in h)), 'not during the game');
    moveOn(S);
    playRound(S, { intercept: { A: true, B: false } });
    moveOn(S);
    assert.equal(S.phase, 'over');
    assert.deepEqual(viewFor(S, 'p2').teams.A.history[1].pickBy, { dec: [gA, gA, gA], icp: [gB, gB, gB] });
  });
});

describe('be right back', () => {
  test('someone away is shown as away, and skipped when encryptors are picked until they’re back', () => {
    const S = lobby();
    addPlayer(S, 'p5', 'Jo'); // a third on Coral, who steps away (and so doesn't guess: picking a number says they're back)
    assert.equal(S.players.p5.team, 'A');
    ok(S, 'p5', { type: 'away', away: true });
    assert.equal(viewFor(S, 'p2').players.p5.away, true);
    assert.equal(viewFor(S, 'p2').players.h.away, false);
    refused(S, 'p5', { type: 'away', away: 'yes' });
    ok(S, 'h', { type: 'start' });
    for (let r = 0; r < 3; r++) {
      assert.notEqual(S.teams.A.enc, 'p5', `round ${S.round}`);
      playRound(S);
      moveOn(S);
    }
    ok(S, 'p5', { type: 'away', away: false });
    assert.equal(viewFor(S, 'p2').players.p5.away, false);
    assert.equal(viewFor(S, 'p5').myBack, null, 'tapping “I’m back” isn’t news to them');
    playRound(S);
    moveOn(S);
    assert.equal(S.teams.A.enc, 'p5', 'back, and the one who has waited longest');
  });

  test('an encryptor who goes away hands the job to a teammate who’s here, with a fresh code', () => {
    const S = started();
    const enc = S.teams.A.enc, mate = guesser(S, 'A');
    ok(S, enc, { type: 'progress', n: 2 });
    ok(S, enc, { type: 'away', away: true });
    assert.equal(S.teams.A.enc, mate);
    assert.equal(S.teams.A.used.length, 2, 'a fresh code: the first was seen by someone now guessing');
    assert.equal(S.teams.A.written, 0);
  });

  test('with nobody else here, the job stays theirs; a teammate who comes back can take it over, but isn’t made to', () => {
    const S = started();
    const enc = S.teams.A.enc, mate = guesser(S, 'A');
    ok(S, mate, { type: 'away', away: true });
    ok(S, enc, { type: 'away', away: true });
    assert.equal(S.teams.A.enc, enc, 'nobody to hand it to');
    refused(S, enc, { type: 'pass' });
    assert.equal(act(S, mate, { type: 'takeover' }), 'Tap “I’m back” first.', 'not while away themselves');
    assert.equal(S.teams.A.enc, enc);
    const code = S.teams.A.code;
    ok(S, mate, { type: 'away', away: false });
    assert.equal(S.teams.A.enc, enc, 'coming back doesn’t make them the encryptor');
    assert.equal(S.teams.A.code, code, 'nor deal a new code');
    assert.equal(viewFor(S, mate).teams.A.takeoverIn, 0, 'they’re offered it at once');
    ok(S, mate, { type: 'takeover' });
    assert.equal(S.teams.A.enc, mate);
    assert.equal(S.teams.A.used.length, 2, 'with a fresh code');
    ok(S, enc, { type: 'away', away: false });
    assert.equal(S.teams.A.enc, mate, 'coming back doesn’t take the job back');
  });

  test('a teammate can take over from an encryptor who’s away at once; the host can’t pick someone away', () => {
    const S = started();
    addPlayer(S, 'w', 'Jo');
    const enc = S.teams.A.enc, mate = guesser(S, 'A');
    ok(S, mate, { type: 'away', away: true });
    ok(S, enc, { type: 'away', away: true });
    ok(S, 'w', { type: 'team', team: 'A' });
    ok(S, 'h', { type: 'letin', id: 'w', ok: true });
    assert.equal(viewFor(S, 'w').teams.A.takeoverIn, 0, 'no wait for someone who said they’d be right back');
    ok(S, 'w', { type: 'takeover' });
    assert.equal(S.teams.A.enc, 'w');
    assert.match(act(S, 'h', { type: 'encryptor', id: mate }), /away/);
  });

  test('away teammates don’t stop the encryptor deciding alone, nor the game moving on after the results', () => {
    const S = guessing(started());
    const enc = S.teams.A.enc, mate = guesser(S, 'A');
    refused(S, enc, { type: 'pick', k: 'decode', i: 0, v: 1 });
    ok(S, mate, { type: 'away', away: true });
    assert.equal(viewFor(S, enc).teams.A.soloIn, 0);
    S.teams.A.code.forEach((v, i) => ok(S, enc, { type: 'pick', k: 'decode', i, v }));
    ok(S, enc, { type: 'lock' });
    S.teams.B.code.forEach((v, i) => ok(S, guesser(S, 'B'), { type: 'pick', k: 'decode', i, v }));
    ok(S, guesser(S, 'B'), { type: 'lock' });
    assert.equal(S.phase, 'reveal');
    ok(S, enc, { type: 'next' }); // Coral is ready
    assert.equal(S.phase, 'reveal', 'Cobalt is here and reading');
    for (const id of members(S, 'B')) ok(S, id, { type: 'away', away: true });
    assert.equal(S.phase, 'clue', 'with nobody on Cobalt here, the game moves on');
  });

  test('anyone can be right back: someone watching, or waiting for a captain to pick them, and back again', () => {
    const S = lobby();
    addPlayer(S, 'w', 'Jo');
    ok(S, 'w', { type: 'team', team: null });
    ok(S, 'w', { type: 'away', away: true });
    assert.equal(viewFor(S, 'h').players.w.away, true);
    ok(S, 'p3', { type: 'away', away: true }); // on a team…
    ok(S, 'h', { type: 'captains', a: 'h', b: 'p2' }); // …then waiting to be picked
    assert.ok(S.picking.pool.includes('p3'));
    ok(S, 'p3', { type: 'away', away: false });
    assert.equal(viewFor(S, 'h').players.p3.away, false);
  });

  test('the tiebreak still waits for a team that’s away: it has no clock, and decides the game', () => {
    const S = atTiebreak();
    ok(S, 'h', { type: 'tb', words: ['a', '', '', ''] });
    for (const id of ['p2', 'p4']) ok(S, id, { type: 'away', away: true });
    assert.equal(viewFor(S, 'h').teams.B.awayIn, null);
    assert.match(act(S, 'h', { type: 'tbsettle' }), /still online/);
  });
});

describe('back when you act', () => {
  const away = (S, id) => S.players[id].away === true;

  test('chatting says you’re back; only you are told why, and the next turn as encryptor can be yours again', () => {
    const S = started();
    addPlayer(S, 'p5', 'Jo');
    ok(S, 'p5', { type: 'team', team: 'A' });
    ok(S, 'h', { type: 'letin', id: 'p5', ok: true });
    ok(S, 'p5', { type: 'away', away: true });
    ok(S, 'p5', { type: 'chat', ch: 'team', text: 'back in 5' });
    assert.ok(!away(S, 'p5'));
    assert.equal(viewFor(S, 'h').players.p5.away, false, 'everyone sees the badge go');
    assert.deepEqual(viewFor(S, 'p5').myBack, { n: 1, why: 'chat' });
    assert.equal(viewFor(S, 'h').myBack, null, 'nobody else is told');
    for (let r = 0; r < 2; r++) {
      playRound(S);
      moveOn(S);
    }
    assert.equal(S.teams.A.enc, 'p5', 'not skipped: they joined Coral last, so their turn comes after Sam’s');
  });

  test('picking a number says you’re back: on a team, or guessing a code while watching', () => {
    const S = guessing(started());
    const mate = guesser(S, 'A');
    addPlayer(S, 'w', 'Jo'); // watching
    for (const id of [mate, 'w']) ok(S, id, { type: 'away', away: true });
    ok(S, mate, { type: 'pick', k: 'decode', i: 0, v: 2 });
    assert.ok(!away(S, mate));
    assert.deepEqual(viewFor(S, mate).myBack, { n: 1, why: 'pick' });
    ok(S, 'w', { type: 'predict', team: 'B', i: 1, v: 3 });
    assert.ok(!away(S, 'w'));
    assert.deepEqual(viewFor(S, 'w').myBack, { n: 1, why: 'pick' });
    // each time counts, so the page can tell them each time
    ok(S, mate, { type: 'away', away: true });
    ok(S, mate, { type: 'pick', k: 'decode', i: 0, v: 0 });
    assert.deepEqual(viewFor(S, mate).myBack, { n: 2, why: 'pick' });
  });

  test('a teammate back by picking a number decides for the team again: the encryptor no longer locks in alone', () => {
    const S = guessing(started());
    const enc = S.teams.A.enc, mate = guesser(S, 'A');
    ok(S, mate, { type: 'away', away: true });
    assert.equal(viewFor(S, enc).teams.A.soloIn, 0);
    S.teams.A.code.forEach((v, i) => ok(S, enc, { type: 'pick', k: 'decode', i, v }));
    ok(S, mate, { type: 'pick', k: 'decode', i: 0, v: S.teams.A.code[0] });
    assert.equal(viewFor(S, enc).teams.A.soloIn, null);
    refused(S, enc, { type: 'lock' });
    ok(S, mate, { type: 'lock' });
  });

  test('writing clues says an encryptor is back: the count their page sends as they type, or the clues', () => {
    const S = started();
    const enc = S.teams.A.enc, mate = guesser(S, 'A');
    ok(S, mate, { type: 'away', away: true });
    ok(S, enc, { type: 'away', away: true }); // nobody to hand the clues to: they stay with the encryptor
    assert.equal(S.teams.A.enc, enc);
    ok(S, enc, { type: 'progress', n: 1 });
    assert.ok(!away(S, enc));
    assert.equal(S.teams.A.enc, enc, 'still writing this round’s clues');
    assert.equal(S.teams.A.written, 1);
    assert.deepEqual(viewFor(S, enc).myBack, { n: 1, why: 'clue' });
    ok(S, enc, { type: 'away', away: true });
    ok(S, enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] });
    assert.ok(!away(S, enc));
    assert.deepEqual(viewFor(S, enc).myBack, { n: 2, why: 'clue' });
  });

  test('locking in says you’re back: the team’s answers, its guesses in the tiebreak, and its go at naming the other team’s words', () => {
    // the answers, for a round
    const S = guessing(started());
    const mate = guesser(S, 'A');
    S.teams.A.code.forEach((v, i) => ok(S, mate, { type: 'pick', k: 'decode', i, v }));
    ok(S, mate, { type: 'away', away: true });
    ok(S, mate, { type: 'lock' });
    assert.deepEqual([away(S, mate), viewFor(S, mate).myBack], [false, { n: 1, why: 'lock' }]);
    // the guesses at the other team's words, in the tiebreak
    const T = atTiebreak();
    ok(T, 'p3', { type: 'away', away: true });
    ok(T, 'p3', { type: 'tb', words: ['a', '', '', ''] });
    assert.deepEqual([away(T, 'p3'), viewFor(T, 'p3').myBack], [false, { n: 1, why: 'tb' }]);
    // after a game, naming the other team's words, or skipping that
    const G = started();
    playRound(G);
    moveOn(G);
    for (let i = 0; i < 2; i++) {
      playRound(G, { intercept: { A: true, B: false } });
      moveOn(G);
    }
    assert.equal(G.phase, 'over');
    for (const id of ['p3', 'p4']) ok(G, id, { type: 'away', away: true });
    ok(G, 'p3', { type: 'name', words: ['a', '', '', ''] });
    ok(G, 'p4', { type: 'name', skip: true });
    for (const id of ['p3', 'p4']) assert.deepEqual([away(G, id), viewFor(G, id).myBack], [false, { n: 1, why: 'name' }], id);
  });

  test('an empty message, or a count of clues from anyone but the encryptor, doesn’t: nobody did anything', () => {
    const S = started();
    addPlayer(S, 'w', 'Jo'); // watching
    const enc = S.teams.A.enc, mate = guesser(S, 'A');
    for (const id of [mate, 'w', 'p2']) ok(S, id, { type: 'away', away: true });
    const said = S.chat.length + S.teams.A.chat.length, written = S.teams.A.written;
    // not refused (the page isn't told off), but nothing changes, and nobody is brought back
    ok(S, mate, { type: 'chat', ch: 'team', text: '   ' });
    ok(S, 'w', { type: 'chat', ch: 'all', text: '' });
    ok(S, mate, { type: 'progress', n: 2 }); // Coral's encryptor is someone else
    ok(S, 'w', { type: 'progress', n: 1 }); // watching
    ok(S, 'p2', { type: 'progress', n: 3 }); // on Cobalt, which has an encryptor of its own
    assert.deepEqual([S.chat.length + S.teams.A.chat.length, S.teams.A.written], [said, written]);
    for (const id of [mate, 'w', 'p2']) assert.deepEqual([away(S, id), viewFor(S, id).myBack], [true, null], id);
    // the encryptor's own count, arriving just after their clues went, still does: they were typing
    ok(S, enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] });
    ok(S, enc, { type: 'away', away: true });
    ok(S, enc, { type: 'progress', n: 3 });
    assert.deepEqual([away(S, enc), viewFor(S, enc).myBack], [false, { n: 1, why: 'clue' }]);
  });

  test('not what the page sends on its own, nor a refused action, nor anything else', () => {
    const S = started();
    const enc = S.teams.A.enc, mate = guesser(S, 'A');
    ok(S, mate, { type: 'away', away: true });
    ok(S, enc, { type: 'away', away: true });
    ok(S, enc, { type: 'progress', n: 2, auto: true }); // the count put right after a reload
    assert.ok(away(S, enc));
    assert.equal(S.teams.A.written, 2);
    ok(S, enc, { type: 'clues', clues: ['zqa', TIMEOUT_CLUE, TIMEOUT_CLUE], auto: true }); // the clock ran out
    assert.ok(away(S, enc));
    assert.deepEqual(S.teams.A.clues, ['zqa', TIMEOUT_CLUE, TIMEOUT_CLUE], 'what was typed is still sent');
    assert.equal(viewFor(S, enc).myBack, null);
    refused(S, mate, { type: 'pick', k: 'decode', i: 0, v: 1 }); // not time to guess yet
    for (const a of [{ type: 'notes', i: 0, text: 'fish' }, { type: 'nudge', team: 'B' }, { type: 'away', away: true }]) ok(S, mate, a);
    assert.ok(away(S, mate));
    assert.equal(viewFor(S, mate).myBack, null);
  });

  test('a save from before this keeps working: nobody has been brought back yet', () => {
    const S = started();
    ok(S, 'p3', { type: 'away', away: true });
    const saved = normalizeState(JSON.parse(JSON.stringify(S)));
    assert.equal(viewFor(saved, 'p3').myBack, null);
    ok(saved, 'p3', { type: 'chat', ch: 'all', text: 'hi' });
    assert.deepEqual(viewFor(saved, 'p3').myBack, { n: 1, why: 'chat' });
  });
});

describe('captains pick teams', () => {
  /** A waiting room of six on teams (h, p3 and p5 on Coral; p2, p4 and p6 on Cobalt) and Lu watching. */
  function six() {
    const S = lobby();
    addPlayer(S, 'p5', 'Jo');
    addPlayer(S, 'p6', 'Kim');
    addPlayer(S, 'w', 'Lu');
    ok(S, 'w', { type: 'team', team: null });
    return S;
  }

  test('the host names two captains, who take turns picking everyone else on a team', () => {
    const S = six();
    refused(S, 'p2', { type: 'captains', a: 'p2', b: 'p5' });
    refused(S, 'h', { type: 'captains', a: 'p2', b: 'p2' });
    refused(S, 'h', { type: 'captains', a: 'p2', b: 'nobody' });
    ok(S, 'h', { type: 'captains', a: 'p2', b: 'p5' });
    assert.deepEqual([S.players.p2.team, S.players.p5.team], ['A', 'B']);
    const v = viewFor(S, 'p3');
    assert.deepEqual(v.picking, { capA: 'p2', capB: 'p5', turn: 'A', pool: ['h', 'p3', 'p4', 'p6'] });
    assert.deepEqual(v.spectators, ['w'], 'those waiting to be picked aren’t watching');
    refused(S, 'p5', { type: 'choose', id: 'p3' }); // Coral picks first
    refused(S, 'h', { type: 'choose', id: 'p3' }); // the host doesn't, while Coral's captain is here
    refused(S, 'p2', { type: 'choose', id: 'w' }); // not waiting to be picked
    refused(S, 'h', { type: 'start' });
    ok(S, 'p2', { type: 'choose', id: 'p3' });
    assert.equal(S.players.p3.team, 'A');
    assert.equal(S.picking.turn, 'B');
    ok(S, 'p5', { type: 'choose', id: 'h' });
    ok(S, 'p2', { type: 'choose', id: 'p6' });
    ok(S, 'p5', { type: 'choose', id: 'p4' }); // the last pick ends it
    assert.equal(S.picking, null);
    assert.deepEqual(members(S, 'A'), ['p2', 'p3', 'p6'], 'in the order they were picked');
    assert.deepEqual(members(S, 'B'), ['p5', 'h', 'p4']);
    assert.equal(S.players.w.team, null, 'anyone watching stays watching');
    ok(S, 'h', { type: 'start' });
  });

  test('the host picks for a captain who’s offline, and can stop the picking', () => {
    const S = six();
    ok(S, 'h', { type: 'captains', a: 'p2', b: 'p5' });
    S.players.p2.online = false;
    assert.equal(viewFor(S, 'h').picking.turn, 'A');
    ok(S, 'h', { type: 'choose', id: 'p3' });
    assert.equal(S.players.p3.team, 'A');
    refused(S, 'h', { type: 'choose', id: 'p4' }); // Cobalt's captain is here to pick
    refused(S, 'p3', { type: 'captains', stop: true });
    ok(S, 'h', { type: 'captains', stop: true });
    assert.equal(S.picking, null);
    assert.deepEqual([members(S, 'A').length, members(S, 'B').length], [3, 3], 'everyone not picked joins the smaller team');
  });

  test('newcomers wait to be picked; someone watching can ask to be; anyone not picked can watch instead', () => {
    const S = six();
    ok(S, 'h', { type: 'captains', a: 'p2', b: 'p5' });
    addPlayer(S, 'x', 'Mo');
    assert.equal(S.players.x.team, null);
    assert.ok(viewFor(S, 'h').picking.pool.includes('x'));
    ok(S, 'w', { type: 'team', team: 'B' });
    assert.ok(S.picking.pool.includes('w'));
    assert.equal(S.players.w.team, null, 'until a captain picks them');
    ok(S, 'p3', { type: 'team', team: null });
    assert.ok(!S.picking.pool.includes('p3'));
    assert.ok(viewFor(S, 'h').spectators.includes('p3'));
    refused(S, 'p2', { type: 'team', team: null }); // a captain stays one
    ok(S, 'p2', { type: 'choose', id: 'w' });
    refused(S, 'w', { type: 'team', team: 'A' }); // picked
  });

  test('shuffling, or removing a captain, stops the picking with everyone on a team', () => {
    const S = six();
    ok(S, 'h', { type: 'captains', a: 'p2', b: 'p5' });
    ok(S, 'h', { type: 'shuffle' });
    assert.equal(S.picking, null);
    assert.equal(members(S, 'A').length + members(S, 'B').length, 6);
    ok(S, 'h', { type: 'captains', a: 'p2', b: 'p5' });
    ok(S, 'h', { type: 'kick', id: 'p5' });
    assert.equal(S.picking, null);
    assert.equal(members(S, 'A').length + members(S, 'B').length, 5);
  });

  test('the picking ends once nobody is left to pick: the last one waiting watches instead, or leaves', () => {
    const S = six();
    ok(S, 'h', { type: 'captains', a: 'p2', b: 'p5' });
    for (const [cap, id] of [['p2', 'h'], ['p5', 'p3'], ['p2', 'p4']]) ok(S, cap, { type: 'choose', id });
    ok(S, 'p6', { type: 'team', team: null }); // the last one waiting watches instead
    assert.equal(S.picking, null);
    assert.equal(viewFor(S, 'h').picking, null);
    ok(S, 'h', { type: 'start' });
    // the network code drops someone who clicks Leave in the waiting room, with no action: the views that
    // follow mustn't show a picking with nobody left to pick, and Start mustn't be refused
    const T = six();
    ok(T, 'h', { type: 'captains', a: 'p2', b: 'p5' });
    for (const [cap, id] of [['p2', 'h'], ['p5', 'p3'], ['p2', 'p4']]) ok(T, cap, { type: 'choose', id });
    delete T.players.p6;
    assert.equal(viewFor(T, 'h').picking, null);
    assert.equal(T.picking, null);
    ok(T, 'h', { type: 'start' });
  });

  test('a captain who leaves stops the picking at once, with everyone not picked yet on a team', () => {
    const S = six();
    ok(S, 'h', { type: 'captains', a: 'p2', b: 'p5' });
    ok(S, 'p2', { type: 'choose', id: 'p3' });
    delete S.players.p5; // Cobalt's captain clicks Leave: dropped by the network code, with no action
    const v = viewFor(S, 'h');
    assert.equal(v.picking, null, 'the host isn’t asked to pick for a captain who has gone');
    assert.deepEqual(v.spectators, ['w'], 'nobody is left between the teams');
    assert.equal(members(S, 'A').length + members(S, 'B').length, 5);
    assert.ok(Math.abs(members(S, 'A').length - members(S, 'B').length) <= 1, 'they join the smaller team');
    ok(S, 'h', { type: 'start' });
  });

  test('older saves have no picking, and nor does a game under way', () => {
    const S = six();
    delete S.picking;
    normalizeState(S);
    assert.equal(S.picking, null);
    const G = started();
    G.picking = { capA: 'h', capB: 'p2', turn: 'A', pool: ['p3'] };
    normalizeState(G);
    assert.equal(G.picking, null);
  });
});

describe('away by itself', () => {
  /** A player's page goes out of sight `ago` ms back, as net.js marks it (elsewhere); the host notes when as it sends views. */
  const lookAway = (S, id, ago = 0) => {
    S.players[id].elsewhere = true;
    viewFor(S, 'h', Date.now() - ago);
  };
  /** The page is back in sight, as net.js marks it. */
  const lookBack = (S, id) => delete S.players[id].elsewhere;
  /** A lobby with three on Coral: h, p3 and p5 (Jo). */
  const three = () => {
    const S = lobby();
    addPlayer(S, 'p5', 'Jo');
    return S;
  };

  test('a page out of sight for two minutes: marked away as the next round starts, skipped, and back on looking again', () => {
    const S = three();
    ok(S, 'h', { type: 'start' });
    playRound(S);
    moveOn(S);
    assert.equal(S.teams.A.enc, 'p3');
    assert.equal(viewFor(S, 'h').teams.A.next, 'p5', 'Jo writes next…');
    lookAway(S, 'p5', AWAY_AFTER + 1000);
    assert.equal(viewFor(S, 'h').teams.A.next, 'h', '…unless she’s still not looking');
    assert.equal(S.players.p5.away, undefined, 'nobody is marked away part way through a round');
    playRound(S);
    moveOn(S);
    assert.equal(S.players.p5.away, true, 'marked as the round started');
    assert.equal(S.teams.A.enc, 'h', 'and skipped');
    const seen = viewFor(S, 'p2').players.p5;
    assert.deepEqual([seen.away, seen.elsewhere], [true, true], 'everyone sees the badge, and that her page is out of sight');
    assert.equal(viewFor(S, 'p5').myBack, null);
    // Jo looks at the game again: back at once, and told why
    lookBack(S, 'p5');
    const v = viewFor(S, 'p5');
    assert.equal(v.players.p5.away, false);
    assert.deepEqual(v.myBack, { n: 1, why: 'look' });
    assert.equal(viewFor(S, 'p5').myBack.n, 1, 'once');
    playRound(S);
    moveOn(S);
    assert.equal(S.teams.A.enc, 'p5', 'her turn: she has waited longest');
  });

  test('not before two minutes, and not an encryptor part way through: a teammate can take over from them then', () => {
    const S = started();
    playRound(S);
    lookAway(S, 'p3', 60000); // Sam has been looking away for a minute as round 2 starts
    moveOn(S);
    assert.equal(S.teams.A.enc, 'p3', 'a minute isn’t long enough');
    assert.equal(S.players.p3.away, undefined);
    const wait = viewFor(S, 'h').teams.A.takeoverIn;
    assert.ok(wait > AWAY_AFTER - 61000 && wait <= AWAY_AFTER - 60000, `the host’s page knows when it can take over (${wait})`);
    assert.match(act(S, 'h', { type: 'takeover' }), /^If Sam still isn’t looking at the game in \d+ seconds, you can take over\.$/);
    // minutes later, with the clues still to come: he isn't marked away, and the clues are still his to send…
    const later = Date.now() + 5 * 60000;
    assert.equal(act(S, 'p2', { type: 'chat', text: 'hello?' }, { now: later }), null);
    assert.equal(S.players.p3.away, undefined);
    assert.equal(viewFor(S, 'h', later).teams.A.takeoverIn, 0, '…unless a teammate takes them over');
    assert.equal(viewFor(S, 'p2', later).teams.A.takeoverIn, null, 'only for his own team');
    const used = S.teams.A.used.length;
    assert.equal(act(S, 'h', { type: 'takeover' }, { now: later }), null);
    assert.equal(S.teams.A.enc, 'h');
    assert.equal(S.teams.A.used.length, used + 1, 'with a fresh code');
    // an encryptor who looks back in time keeps the job
    const T = started();
    lookAway(T, T.teams.B.enc, AWAY_AFTER - 1000);
    lookBack(T, T.teams.B.enc);
    assert.equal(viewFor(T, guesser(T, 'B')).teams.B.takeoverIn, null);
  });

  test('doing something starts the wait again; what the page sends on its own doesn’t', () => {
    const S = started();
    playRound(S);
    lookAway(S, 'p4', AWAY_AFTER + 1000);
    ok(S, 'p4', { type: 'chat', text: 'still here' }); // the host hadn't heard yet that Alex's page is back in sight
    ok(S, 'h', { type: 'next' });
    ok(S, 'p2', { type: 'next' });
    assert.equal(S.teams.B.enc, 'p4', 'not marked away: he just did something');
    assert.equal(S.players.p4.away, undefined);
    playRound(S);
    lookAway(S, 'p2', AWAY_AFTER + 1000);
    ok(S, 'p2', { type: 'progress', n: 1, auto: true }); // sent by the page, not by Pat
    ok(S, 'h', { type: 'next' });
    ok(S, 'p4', { type: 'next' });
    assert.equal(S.players.p2.away, true);
    assert.equal(S.teams.B.enc, 'p4', 'nobody else on Cobalt is here, so Alex goes again');
  });

  test('passing, or going away, hands the job only to someone looking at the game; tapping “Be right back” stays', () => {
    const S = three();
    ok(S, 'h', { type: 'start' });
    lookAway(S, 'p3', AWAY_AFTER + 1000);
    ok(S, 'h', { type: 'pass' });
    assert.equal(S.teams.A.enc, 'p5', 'Sam was next, but isn’t looking');
    assert.equal(S.players.p3.away, undefined, 'only skipped: he’s marked away as a round starts');
    lookAway(S, 'h', AWAY_AFTER + 1000);
    ok(S, 'p5', { type: 'away', away: true });
    assert.equal(S.teams.A.enc, 'p5', 'nobody to hand it to');
    ok(S, 'p5', { type: 'away', away: false });
    assert.equal(act(S, 'p5', { type: 'pass' }), 'No teammate is here to pass to.');
    // tapping it while the game has you marked away makes it yours: looking again doesn't undo it
    const T = three();
    ok(T, 'h', { type: 'start' });
    playRound(T);
    lookAway(T, 'p5', AWAY_AFTER + 1000);
    moveOn(T);
    assert.equal(T.players.p5.away, true);
    ok(T, 'p5', { type: 'away', away: true });
    lookBack(T, 'p5');
    assert.deepEqual([viewFor(T, 'p5').players.p5.away, viewFor(T, 'p5').myBack], [true, null]);
    // nor does looking away and back undo a tap of “Be right back”
    ok(T, 'p3', { type: 'away', away: true });
    lookAway(T, 'p3', AWAY_AFTER + 1000);
    lookBack(T, 'p3');
    assert.equal(viewFor(T, 'p3').players.p3.away, true);
  });

  test('a teammate the game marked away doesn’t leave the encryptor to decode alone at once: only once the clues have been in a little while', () => {
    const S = started();
    playRound(S);
    assert.equal(S.teams.B.enc, 'p2');
    lookAway(S, 'p4', AWAY_AFTER + 1000); // Alex, due to write next, hasn't looked at the game during the results
    moveOn(S);
    assert.equal(S.players.p4.away, true, 'marked away as round 2 started');
    assert.equal(S.teams.B.enc, 'p2', 'so Pat writes again');
    const t = Date.now() + 1000;
    for (const k of ['A', 'B']) assert.equal(act(S, S.teams[k].enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] }, { now: t }), null);
    assert.equal(S.phase, 'guess');
    assert.equal(viewFor(S, 'p2', t).teams.B.soloIn, TAKEOVER_AFTER, 'Pat waits, as for a teammate who dropped out just as the clues went in');
    const pick = (i, now) => act(S, 'p2', { type: 'pick', k: 'decode', i, v: S.teams.B.code[i] }, { now });
    assert.equal(pick(0, t + 1000), 'Your teammates aren’t looking at the game. If they’re not back in 19 seconds, you can decide for your team.');
    assert.match(act(S, 'p2', { type: 'lock' }, { now: t + 1000 }), /aren’t looking at the game/);
    // the old save and the hand-off keep the wait where it was
    const moved = structuredClone(S);
    shiftClock(moved, 5000);
    assert.equal(viewFor(moved, 'p2', t + 5000).teams.B.soloIn, TAKEOVER_AFTER, 'a hand-off moves it onto the new host’s clock');
    delete moved.cluesInAt;
    normalizeState(moved);
    assert.equal(viewFor(moved, 'p2', t).teams.B.soloIn, 0, 'a save from before waits for nobody');
    // Alex looks again in time: he's back, and Pat stays quiet
    const back = structuredClone(S);
    delete back.players.p4.elsewhere;
    assert.equal(viewFor(back, 'p2', t + 5000).teams.B.soloIn, null);
    assert.match(act(back, 'p2', { type: 'pick', k: 'decode', i: 0, v: 1 }, { now: t + TAKEOVER_AFTER }), /You wrote these clues/);
    // he doesn't: once the clues have been in a while, Pat decides for the team
    for (const i of [0, 1, 2]) {
      assert.equal(pick(i, t + TAKEOVER_AFTER), null);
      assert.equal(act(S, 'p2', { type: 'pick', k: 'intercept', i, v: i + 1 }, { now: t + TAKEOVER_AFTER }), null);
    }
    assert.equal(act(S, 'p2', { type: 'lock' }, { now: t + TAKEOVER_AFTER }), null);
    assert.ok(S.teams.B.locked);
    // someone who taps "Be right back" said so: no wait for them
    const T = started();
    ok(T, 'p4', { type: 'away', away: true });
    for (const k of ['A', 'B']) ok(T, T.teams[k].enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] });
    assert.equal(viewFor(T, 'p2').teams.B.soloIn, 0);
  });

  test('someone offline keeps their time; it goes with them, and older saves and a hand-off are looked after', () => {
    const S = three();
    ok(S, 'h', { type: 'start' });
    lookAway(S, 'p5', 1000);
    const at = S.hiddenAt.p5;
    S.players.p5.online = false; // a phone that drops the connection while out of sight…
    delete S.players.p5.elsewhere;
    viewFor(S, 'h');
    assert.equal(S.hiddenAt.p5, at, '…is still out of sight');
    S.players.p5.online = true; // and comes back with the page in sight
    viewFor(S, 'h');
    assert.equal(S.hiddenAt.p5, undefined);
    lookAway(S, 'p5');
    S.players.p5.online = false;
    ok(S, 'h', { type: 'kick', id: 'p5' });
    viewFor(S, 'h');
    assert.deepEqual(S.hiddenAt, {});
    lookAway(S, 'p3', 5000);
    const old = JSON.parse(JSON.stringify(S));
    shiftClock(old, 1000);
    assert.equal(old.hiddenAt.p3, S.hiddenAt.p3 + 1000, 'a hand-off moves it onto the new host’s clock');
    delete old.hiddenAt;
    normalizeState(old);
    assert.deepEqual(old.hiddenAt, {}, 'a save from before has none');
    assert.ok(!JSON.stringify(viewFor(S, 'p2')).includes('hiddenAt'), 'it stays with the host');
  });
});

/** Who writes each team's clues next, in a view. */
const nextUp = (v) => ({ A: v.teams.A.next, B: v.teams.B.next });

describe('who writes next', () => {
  test('whoever on the team has waited longest, skipping anyone away or offline, and everyone sees it', () => {
    const S = lobby();
    addPlayer(S, 'p5', 'Jo'); // Coral: h, p3, p5
    addPlayer(S, 'w', 'Lu');
    ok(S, 'w', { type: 'team', team: null });
    assert.equal(viewFor(S, 'h').teams.A.next, null, 'not before a game');
    ok(S, 'h', { type: 'start' });
    for (const id of ['h', 'p2', 'p3', 'w']) assert.deepEqual(nextUp(viewFor(S, id)), { A: 'p3', B: 'p4' }, id);
    ok(S, 'p3', { type: 'away', away: true });
    assert.equal(nextUp(viewFor(S, 'w')).A, 'p5');
    ok(S, 'p3', { type: 'away', away: false });
    S.players.p3.online = false;
    assert.equal(nextUp(viewFor(S, 'w')).A, 'p5');
    S.players.p3.online = true;
    assert.equal(nextUp(viewFor(S, 'w')).A, 'p3');
    guessing(S);
    assert.equal(nextUp(viewFor(S, 'w')).A, 'p3', 'while guessing');
    for (const k of ['A', 'B']) {
      S.teams[k].code.forEach((v, i) => ok(S, guesser(S, k), { type: 'pick', k: 'decode', i, v }));
      ok(S, guesser(S, k), { type: 'lock' });
    }
    assert.equal(S.phase, 'reveal');
    assert.equal(nextUp(viewFor(S, 'w')).A, 'p3', 'at the results');
    moveOn(S);
    assert.equal(S.teams.A.enc, 'p3', 'as it said');
    assert.equal(nextUp(viewFor(S, 'w')).A, 'p5');
  });

  test('a page out of sight: the view says when its player stops being next, and who is then, so it never names someone the round won’t pick', () => {
    const S = lobby();
    addPlayer(S, 'p5', 'Jo'); // Coral: h, p3 (Sam), p5 (Jo)
    ok(S, 'h', { type: 'start' });
    playRound(S);
    const t = Date.now();
    assert.deepEqual([viewFor(S, 'p2', t).teams.A.next, viewFor(S, 'p2', t).teams.A.nextLater], ['p3', []], 'Sam, and nothing to change by itself');
    // Sam's page has been out of sight for 1:50, and Jo's for 1:30: each is skipped once it has been two minutes
    S.players.p3.elsewhere = true;
    viewFor(S, 'h', t - (AWAY_AFTER - 10000));
    S.players.p5.elsewhere = true;
    viewFor(S, 'h', t - (AWAY_AFTER - 30000));
    const v = viewFor(S, 'p2', t);
    assert.equal(v.teams.A.next, 'p3');
    assert.deepEqual(v.teams.A.nextLater, [{ ms: 10000, id: 'p5' }, { ms: 30000, id: 'h' }], 'everyone’s page can switch as each is due');
    assert.deepEqual(v.teams.B.nextLater, []);
    const later = viewFor(S, 'p2', t + 15000).teams.A;
    assert.deepEqual([later.next, later.nextLater], ['p5', [{ ms: 15000, id: 'h' }]], 'and a later view agrees');
    // nobody does anything until the round starts, 40 seconds on: the host writes, as the view said by then
    for (const id of ['h', 'p2']) assert.equal(act(S, id, { type: 'next' }, { now: t + 40000 }), null);
    assert.equal(S.round, 2);
    assert.equal(S.teams.A.enc, 'h');
    // someone away by their own say isn't counted, being skipped already, and nor is anyone in the last round
    const T = started(6);
    ok(T, 'p3', { type: 'away', away: true });
    T.players.p3.elsewhere = true;
    assert.deepEqual(viewFor(T, 'h').teams.A.nextLater, []);
    ok(T, 'p3', { type: 'away', away: false });
    for (let r = 1; r < 6; r++) {
      playRound(T);
      moveOn(T);
    }
    T.players.p4.elsewhere = true;
    assert.deepEqual([viewFor(T, 'h').teams.B.next, viewFor(T, 'h').teams.B.nextLater], [null, []], 'round 6 of 6');
  });

  test('only when there’s a round to come: none in the last round, nor once the game is over', () => {
    const S = started(6);
    assert.deepEqual(nextUp(viewFor(S, 'h')), { A: 'p3', B: 'p4' });
    for (let r = 1; r < 6; r++) {
      playRound(S);
      assert.equal(S.after, 'next');
      assert.ok(nextUp(viewFor(S, 'h')).A, `at round ${r}’s results`);
      moveOn(S);
    }
    assert.equal(S.round, 6);
    assert.deepEqual(nextUp(viewFor(S, 'h')), { A: null, B: null }, 'the last of six rounds');
    playRound(S);
    assert.equal(S.after, 'tiebreak');
    assert.deepEqual(nextUp(viewFor(S, 'h')), { A: null, B: null }, 'a tiebreak comes next, not a round');
    const G = started();
    playRound(G, { decode: { A: true, B: false } });
    moveOn(G);
    playRound(G, { decode: { A: true, B: false } });
    assert.equal(G.after, 'over');
    assert.deepEqual(nextUp(viewFor(G, 'h')), { A: null, B: null }, 'Cobalt fumbled twice: the game is over');
  });
});
