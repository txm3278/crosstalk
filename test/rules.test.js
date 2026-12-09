// Tests for the game rules. Run with: node --test
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { act, viewFor, newGame, addPlayer, members, wordsMatch, CODES, OPP } from '../js/rules.js';
import { WORDS } from '../js/words.js';

/** A lobby with a host (h) and three friends: h and p3 on Coral (A), p2 and p4 on Cobalt (B). */
function lobby() {
  const S = newGame('ABCDE', 'h');
  addPlayer(S, 'h', 'Host');
  addPlayer(S, 'p2', 'Pat');
  addPlayer(S, 'p3', 'Sam');
  addPlayer(S, 'p4', 'Alex');
  return S;
}

function started() {
  const S = lobby();
  assert.equal(act(S, 'h', { type: 'start' }), null);
  return S;
}

const ok = (S, id, a) => assert.equal(act(S, id, a), null, `${a.type} by ${id} should be accepted`);
const refused = (S, id, a) => assert.equal(typeof act(S, id, a), 'string', `${a.type} by ${id} should be refused`);
const guesser = (S, k) => members(S, k).find((id) => id !== S.teams[k].enc);
const wrong = (code) => [code[1], code[0], code[2]];

/** Plays one round. `decode[k]` / `intercept[k]` say whether team k guesses right. */
function playRound(S, { decode = { A: true, B: true }, intercept = { A: false, B: false } } = {}) {
  for (const k of ['A', 'B']) ok(S, S.teams[k].enc, { type: 'clues', clues: ['one', 'two', 'three'] });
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
  test('word list has no duplicates and there are 24 codes', () => {
    assert.equal(new Set(WORDS).size, WORDS.length);
    assert.ok(WORDS.length >= 8);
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

  test('picking a used digit moves it, picking it again clears it', () => {
    const S = started();
    for (const k of ['A', 'B']) ok(S, S.teams[k].enc, { type: 'clues', clues: ['a', 'b', 'c'] });
    const g = guesser(S, 'A');
    ok(S, g, { type: 'pick', k: 'decode', i: 0, v: 2 });
    ok(S, g, { type: 'pick', k: 'decode', i: 1, v: 2 });
    assert.deepEqual(S.teams.A.draft.decode, [0, 2, 0]);
    ok(S, g, { type: 'pick', k: 'decode', i: 1, v: 2 });
    assert.deepEqual(S.teams.A.draft.decode, [0, 0, 0]);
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
    ok(S, 'p3', { type: 'next' });
    assert.equal(S.round, 2);
    assert.notEqual(S.teams.A.enc, first);
  });

  test('a team never gets the same code twice in a game', () => {
    const S = started();
    const seen = new Set([S.teams.A.code.join('')]);
    for (let r = 2; r <= 8; r++) {
      playRound(S);
      ok(S, 'h', { type: 'next' });
      assert.ok(!seen.has(S.teams.A.code.join('')));
      seen.add(S.teams.A.code.join(''));
    }
  });
});

describe('winning', () => {
  test('two intercepts wins', () => {
    const S = started();
    playRound(S);
    ok(S, 'h', { type: 'next' });
    playRound(S, { intercept: { A: true, B: false } });
    assert.equal(S.teams.A.intercepts, 1);
    ok(S, 'h', { type: 'next' });
    playRound(S, { intercept: { A: true, B: false } });
    assert.equal(S.after, 'over');
    assert.equal(S.winner, 'A');
    ok(S, 'p2', { type: 'next' });
    assert.equal(S.phase, 'over');
    assert.ok(viewFor(S, 'p2').teams.A.words, 'words are revealed at the end');
  });

  test('two fumbles loses', () => {
    const S = started();
    playRound(S, { decode: { A: true, B: false } });
    ok(S, 'h', { type: 'next' });
    playRound(S, { decode: { A: true, B: false } });
    assert.equal(S.winner, 'A');
    assert.match(S.reason, /Cobalt fumbled/);
  });

  test('a tie after the last round goes to the word tiebreak', () => {
    const S = started();
    for (let r = 1; r <= 8; r++) {
      playRound(S);
      if (r < 8) ok(S, 'h', { type: 'next' });
    }
    assert.equal(S.after, 'tiebreak');
    ok(S, 'h', { type: 'next' });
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
    ok(S, 'h', { type: 'next' });
    playRound(S, { decode: { A: false, B: false } });
    assert.equal(S.after, 'tiebreak');
  });

  test('the tiebreak forgives case, spaces and plurals', () => {
    assert.ok(wordsMatch('Glasses', 'glass'));
    assert.ok(wordsMatch(' ice-cream ', 'icecream'));
    assert.ok(!wordsMatch('', 'glass'));
    assert.ok(!wordsMatch('cat', 'dog'));
  });

  test('a new game keeps the players and chat', () => {
    const S = started();
    ok(S, 'h', { type: 'chat', ch: 'team', text: 'gg' });
    ok(S, 'h', { type: 'reset' });
    assert.equal(S.phase, 'lobby');
    assert.equal(Object.keys(S.players).length, 4);
    assert.equal(S.teams.A.chat.length, 1);
  });
});

describe('players coming and going', () => {
  test('a teammate can take over from an offline encryptor', () => {
    const S = started();
    const enc = S.teams.B.enc, mate = guesser(S, 'B');
    refused(S, mate, { type: 'takeover' });
    S.players[enc].online = false;
    ok(S, mate, { type: 'takeover' });
    assert.equal(S.teams.B.enc, mate);
  });

  test('the encryptor can pass the role on', () => {
    const S = started();
    const enc = S.teams.B.enc;
    ok(S, enc, { type: 'pass' });
    assert.notEqual(S.teams.B.enc, enc);
  });

  test('removing the encryptor hands the role to a teammate', () => {
    const S = started();
    const enc = S.teams.B.enc;
    ok(S, 'h', { type: 'kick', id: enc });
    assert.equal(S.players[enc], undefined);
    assert.equal(S.teams.B.enc, members(S, 'B')[0]);
    refused(S, 'h', { type: 'kick', id: 'h' });
  });

  test('unknown players and actions are refused', () => {
    const S = started();
    refused(S, 'stranger', { type: 'chat', text: 'hi' });
    refused(S, 'h', { type: 'explode' });
    refused(S, 'h', { type: 'toString' });
  });
});
