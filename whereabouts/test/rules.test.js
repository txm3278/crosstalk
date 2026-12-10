// Tests for Whereabouts' rules (rules.js) and its places (places.js). Run with: node --test
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  newGame, addPlayer, act, viewFor, expire, normalizeState, shiftClock, removable, lineUp, placePool, useSavedSettings, nextAsker, caughtBy,
  MAX_SEATS, MIN_SEATS, MIN_LIST, POINTS, VOTE_SECS, FINAL_SECS, LAST_SECS, TAKEOVER_AFTER, NUDGE_AFTER, NUDGE_EVERY, PASS_AFTER, NEXT_AFTER, STATE_VERSION,
  PAIR_FROM, LOG_MAX,
} from '../js/rules.js';
import { PACKS, DEFAULT_PACKS } from '../js/places.js';

const T0 = 1_000_000;
const NAMES = ['Host', 'Pat', 'Sam', 'Alex', 'Jo', 'Kim', 'Lee', 'Max', 'Ned', 'Oli', 'Pip', 'Quin'];

/** A room with `n` players: h, then p2, p3, … */
function room(n = 4) {
  const S = newGame('ABCDE', 'h');
  for (let i = 0; i < n; i++) addPlayer(S, i ? 'p' + (i + 1) : 'h', NAMES[i]);
  return S;
}

/**
 * Makes `ids` the round's outsiders, as many as it has (those before take their roles), so a test
 * knows who they are.
 */
function outsiderIs(S, ...ids) {
  const R = S.R;
  assert.equal(ids.length, R.outs.length);
  const freed = R.outs.filter((x) => !ids.includes(x));
  ids.filter((x) => !R.outs.includes(x)).forEach((id, k) => {
    R.roles[freed[k]] = R.roles[id];
    delete R.roles[id];
  });
  R.outs = ids.slice();
}

/** A started game with `n` players, `out` the outsider and `first` asking first. */
function started(n = 4, { out = 'p2', first = 'h', now = T0 } = {}) {
  const S = room(n);
  assert.equal(act(S, 'h', { type: 'start' }, { now }), null);
  outsiderIs(S, out);
  S.R.q = { from: null, to: first, at: now };
  return S;
}

const run = (S, id, a, now = T0) => act(S, id, a, { now });

/** Who `id` asks to keep questions going round a room of four: h → p2 → p3 → p4 → h, never straight back. */
const nextIn = (id) => ({ h: 'p2', p2: 'p3', p3: 'p4', p4: 'h' })[id];

describe('places', () => {
  test('every pack has 15 to 25 places, each with 6 to 8 different roles, and no place name twice', () => {
    const seen = new Set();
    for (const [id, pack] of Object.entries(PACKS)) {
      assert.ok(pack.places.length >= 15 && pack.places.length <= 25, `${id}: ${pack.places.length} places`);
      assert.ok(pack.places.length >= MIN_LIST, `${id} alone fills a list`);
      for (const p of pack.places) {
        assert.ok(p.roles.length >= 6 && p.roles.length <= 8, `${p.name}: ${p.roles.length} roles`);
        assert.equal(new Set(p.roles).size, p.roles.length, `${p.name}: a role twice`);
        assert.ok(!seen.has(p.name), `${p.name} is in two packs`);
        seen.add(p.name);
        for (const s of [p.name, ...p.roles]) assert.ok(!s.includes("'"), `${s}: typographic apostrophes, please`);
      }
    }
    assert.ok(DEFAULT_PACKS.every((id) => PACKS[id]));
  });

  test('roles are one person each, in American spelling', () => {
    const all = Object.values(PACKS).flatMap((pack) => pack.places.flatMap((p) => [p.name, ...p.roles]));
    const groups = ['school class', 'birthday group', 'ground crew', 'guest band', 'tourist family', 'honeymoon couple', 'office team on a night out'];
    for (const s of all) {
      assert.ok(!groups.includes(s), `${s}: one person, please`);
      assert.doesNotMatch(s, /\b(family|couple)\b/, `${s}: one person, please`);
      assert.doesNotMatch(s, /colour|centre|theatre|newsreader|head teacher|washing|placement|backstage|parcel/, `${s}: American spelling, please`);
    }
  });
});

describe('the waiting room', () => {
  test('up to ten play; anyone after that watches', () => {
    const S = room(12);
    assert.equal(lineUp(S).length, MAX_SEATS);
    assert.equal(S.players.p11.plays, false);
    assert.match(run(S, 'p11', { type: 'seat', play: true }), /All 10 places are taken/);
    assert.equal(run(S, 'p2', { type: 'seat', play: false }), null);
    assert.equal(run(S, 'p11', { type: 'seat', play: true }), null);
    assert.ok(lineUp(S).includes('p11'));
    assert.ok(!lineUp(S).includes('p2'));
  });

  test('a round needs three players online', () => {
    const S = room(3);
    S.players.p3.online = false;
    assert.match(run(S, 'h', { type: 'start' }), new RegExp(`needs ${MIN_SEATS} players`));
    S.players.p3.online = true;
    assert.match(run(S, 'p2', { type: 'start' }), /Only the host/);
    assert.equal(run(S, 'h', { type: 'start' }), null);
    assert.equal(S.phase, 'play');
  });

  test('the host’s settings: packs, minutes, rounds, roles and outsiders, with anything else refused', () => {
    const S = room(3);
    assert.equal(run(S, 'h', { type: 'settings', packs: ['tall'], minutes: 5, rounds: 3, withRoles: false, outsiders: 2 }), null);
    assert.deepEqual(S.settings, { packs: ['tall'], minutes: 5, rounds: 3, withRoles: false, outsiders: 2 });
    for (const n of [0, 3, '2', true]) assert.match(run(S, 'h', { type: 'settings', outsiders: n }), /one outsider or two/);
    assert.equal(S.settings.outsiders, 2);
    assert.match(run(S, 'h', { type: 'settings', packs: [] }), /at least one pack/);
    assert.match(run(S, 'h', { type: 'settings', packs: ['nope'] }), /Unknown place pack/);
    assert.match(run(S, 'h', { type: 'settings', minutes: 7 }), /minutes/);
    assert.match(run(S, 'h', { type: 'settings', rounds: 99 }), /rounds/);
    assert.match(run(S, 'h', { type: 'settings', withRoles: 'yes' }), /Unknown setting/);
    assert.match(run(S, 'p2', { type: 'settings', minutes: 3 }), /Only the host/);
    assert.equal(S.settings.minutes, 5);
  });

  test('packs must be pack ids, each once', () => {
    const S = room(3);
    assert.match(run(S, 'h', { type: 'settings', packs: [['town']] }), /Unknown place pack/, 'a nested list isn’t a pack');
    assert.match(run(S, 'h', { type: 'settings', packs: ['town', ['away']] }), /Unknown place pack/);
    assert.match(run(S, 'h', { type: 'settings', packs: ['town', 7] }), /Unknown place pack/);
    assert.deepEqual(S.settings.packs, DEFAULT_PACKS);
    assert.equal(run(S, 'h', { type: 'settings', packs: ['town', 'town', 'tall'] }), null);
    assert.deepEqual(S.settings.packs, ['town', 'tall']);
    assert.deepEqual(useSavedSettings(newGame('ABCDE', 'h'), { packs: [['work'], 'tall'] }).settings.packs, ['tall']);
  });

  test('a new room takes the host’s saved settings, leaving out what no longer works', () => {
    const S = useSavedSettings(newGame('ABCDE', 'h'), { packs: ['work', 'gone'], minutes: 10, rounds: 42, withRoles: false, outsiders: 2 });
    assert.deepEqual(S.settings, { packs: ['work'], minutes: 10, rounds: 5, withRoles: false, outsiders: 2 });
    assert.equal(useSavedSettings(newGame('ABCDE', 'h'), { outsiders: 7 }).settings.outsiders, 1);
    assert.deepEqual(useSavedSettings(newGame('ABCDE', 'h'), null).settings.packs, DEFAULT_PACKS);
  });
});

describe('dealing a round', () => {
  test('one outsider; everyone else gets the place and a role; a random player asks first', () => {
    const S = room(5);
    run(S, 'h', { type: 'start' });
    const R = S.R;
    assert.equal(R.ids.length, 5);
    assert.equal(R.outs.length, 1);
    assert.ok(R.ids.includes(R.outs[0]));
    assert.deepEqual(Object.keys(R.roles).sort(), R.ids.filter((id) => !R.outs.includes(id)).sort());
    const place = placePool(S.settings).find((p) => p.name === R.place);
    for (const role of Object.values(R.roles)) assert.ok(place.roles.includes(role));
    assert.ok(R.list.includes(R.place));
    assert.deepEqual(R.list, [...R.list].sort((a, b) => a.localeCompare(b)));
    assert.ok(R.ids.includes(R.q.to));
    assert.equal(S.deadline, T0 + S.settings.minutes * 60000);
  });

  test('with roles off, everyone but the outsider sees just the place', () => {
    const S = room(4);
    run(S, 'h', { type: 'settings', withRoles: false });
    run(S, 'h', { type: 'start' });
    const someone = S.R.ids.find((id) => id !== S.R.outs[0]);
    assert.deepEqual(viewFor(S, someone, T0).card, { outside: false, place: S.R.place, role: null });
  });

  test('a place doesn’t come up again tonight until the list runs short', () => {
    const S = room(3);
    run(S, 'h', { type: 'settings', packs: ['town'], rounds: 10 });
    const pool = placePool(S.settings).length;
    run(S, 'h', { type: 'start' });
    const seen = [S.R.place];
    for (let i = 0; i < pool - MIN_LIST; i++) {
      run(S, S.R.outs[0], { type: 'guess', place: S.R.place });
      S.round = 1; // keep the game going
      assert.equal(run(S, 'h', { type: 'next' }), null);
      assert.ok(!seen.includes(S.R.place), `${S.R.place} came up twice`);
      seen.push(S.R.place);
      assert.equal(S.R.list.length, pool - seen.length + 1);
    }
    const last = S.R.place;
    run(S, S.R.outs[0], { type: 'guess', place: S.R.place });
    run(S, 'h', { type: 'next' });
    assert.equal(S.R.list.length, pool - 1, 'the list is whole again, but for last round’s place');
    assert.ok(!S.R.list.includes(last), 'last round’s place can’t come straight back');
    assert.notEqual(S.R.place, last);
    assert.deepEqual(S.used, [last, S.R.place], 'and it stays out until the list runs short again');
  });

  test('a new game can’t start without enough players online, and then nothing changes', () => {
    const S = room(3);
    run(S, 'h', { type: 'settings', rounds: 3 });
    S.players.p3.online = false;
    const before = structuredClone(S);
    assert.match(run(S, 'h', { type: 'start' }), /needs 3 players/);
    assert.deepEqual(S, before, 'a refused start leaves the room as it was');
  });
});

describe('questions', () => {
  test('the asker asks someone, who asks next, but not straight back', () => {
    const S = started(4);
    assert.match(run(S, 'p3', { type: 'ask', id: 'p4' }), /Host’s turn/);
    assert.match(run(S, 'h', { type: 'ask', id: 'h' }), /someone else/);
    assert.equal(run(S, 'h', { type: 'ask', id: 'p3' }), null);
    assert.match(run(S, 'p3', { type: 'ask', id: 'h' }), /just asked you/);
    assert.equal(run(S, 'p3', { type: 'ask', id: 'p4' }), null);
    assert.deepEqual(S.R.log.map((q) => [q.from, q.to]), [['h', 'p3'], ['p3', 'p4']]);
    const v = viewFor(S, 'p2', T0);
    assert.equal(v.round.asker, 'p4');
    assert.equal(v.round.from, 'p3');
  });

  test('nobody offline is asked, and with only the last asker online, they can be asked back', () => {
    const S = started(3); // h, p2, p3
    run(S, 'h', { type: 'ask', id: 'p3' });
    S.players.p2.online = false;
    assert.match(run(S, 'p3', { type: 'ask', id: 'p2' }), /offline/);
    assert.equal(run(S, 'p3', { type: 'ask', id: 'h' }), null);
  });

  test('an asker gone 20 seconds: anyone in the round can take their turn', () => {
    const S = started(4, { first: 'p3' });
    S.players.p3.online = false;
    S.players.p3.offlineAt = T0;
    assert.match(run(S, 'p4', { type: 'take' }, T0 + 5000), /only just dropped out. If they’re not back in 15 seconds/);
    assert.equal(viewFor(S, 'p4', T0 + 5000).round.takeIn, TAKEOVER_AFTER - 5000);
    assert.equal(run(S, 'p4', { type: 'take' }, T0 + TAKEOVER_AFTER), null);
    assert.equal(S.R.q.to, 'p4');
    S.players.p3.online = true;
    assert.match(run(S, 'h', { type: 'take' }, T0 + TAKEOVER_AFTER), /still here/);
    // the log says how the turn came to the next question's asker, so the result can say why the chain broke
    run(S, 'p4', { type: 'ask', id: 'h' }, T0 + TAKEOVER_AFTER);
    run(S, 'h', { type: 'ask', id: 'p2' }, T0 + TAKEOVER_AFTER);
    assert.deepEqual(S.R.log.map((q) => [q.from, q.to, q.turn]), [['p4', 'h', 'taken'], ['h', 'p2', undefined]]);
  });

  test('the host can pass the turn of an asker who has held it 90 seconds to the next player online', () => {
    const S = started(5, { first: 'p3' });
    assert.match(run(S, 'h', { type: 'pass' }, T0 + PASS_AFTER - 1000), /Give Sam a little longer/);
    assert.match(run(S, 'p4', { type: 'pass' }, T0 + PASS_AFTER), /Only the host/);
    assert.equal(viewFor(S, 'p4', T0 + 1000).round.passIn, PASS_AFTER - 1000);
    S.players.p4.online = false;
    assert.equal(nextAsker(S), 'p5', 'someone offline is skipped');
    assert.equal(run(S, 'h', { type: 'pass' }, T0 + PASS_AFTER), null);
    assert.deepEqual(S.R.q, { from: 'p3', to: 'p5', at: T0 + PASS_AFTER, turn: 'passed' });
    assert.equal(S.R.nudge.n, 0);
    assert.match(run(S, 'h', { type: 'pass' }, T0 + PASS_AFTER + 1000), /a little longer/, 'the new asker gets their own time');
    run(S, 'p5', { type: 'ask', id: 'h' }, T0 + PASS_AFTER + 1000);
    assert.equal(S.R.log.at(-1).turn, 'passed', 'the log says the turn was passed on');
    assert.equal(S.R.q.turn, undefined, 'and the next turn came by a question');
    assert.match(run(S, 'h', { type: 'pass' }, T0 + 2 * PASS_AFTER + 1000), /your turn/);
    S.R.q = { from: null, to: 'p5', at: T0 };
    assert.equal(nextAsker(S), 'h', 'it goes round to the start of the round');
  });

  test('a slow asker can be nudged after 30 seconds, then every 20', () => {
    const S = started(4, { first: 'p3' });
    assert.match(run(S, 'h', { type: 'nudge' }, T0 + 1000), /a little longer/);
    assert.equal(run(S, 'h', { type: 'nudge' }, T0 + NUDGE_AFTER), null);
    assert.match(run(S, 'p4', { type: 'nudge' }, T0 + NUDGE_AFTER + 1000), /a moment ago/);
    assert.equal(run(S, 'p4', { type: 'nudge' }, T0 + NUDGE_AFTER + NUDGE_EVERY), null);
    assert.equal(S.R.nudge.n, 2);
    assert.match(run(S, 'p3', { type: 'nudge' }, T0 + 99999), /your turn/);
    run(S, 'p3', { type: 'ask', id: 'p4' }, T0 + 100000);
    assert.equal(S.R.nudge.n, 0, 'nudges start again each turn');
  });

  test('everyone sees how many questions each player has had this round; a turn taken or passed on isn’t one', () => {
    const S = started(4);
    const counts = () => Object.fromEntries(viewFor(S, 'p2', T0).round.who.map((w) => [w.id, w.asked]));
    assert.deepEqual(counts(), { h: 0, p2: 0, p3: 0, p4: 0 });
    for (const [from, to] of [['h', 'p3'], ['p3', 'p4'], ['p4', 'p2'], ['p2', 'p3']]) assert.equal(run(S, from, { type: 'ask', id: to }), null);
    assert.deepEqual(counts(), { h: 0, p2: 1, p3: 2, p4: 1 });
    run(S, 'h', { type: 'pass' }, T0 + PASS_AFTER);
    assert.deepEqual(counts(), { h: 0, p2: 1, p3: 2, p4: 1 }, 'passing the turn on asks nobody anything');
    // the counts outlast the questions kept
    for (let i = 0; i < LOG_MAX; i++) assert.equal(run(S, S.R.q.to, { type: 'ask', id: nextIn(S.R.q.to) }, T0 + PASS_AFTER), null);
    assert.equal(S.R.log.length, LOG_MAX);
    assert.equal(Object.values(counts()).reduce((a, b) => a + b, 0), LOG_MAX + 4);
  });

  test('the round’s questions: the latest while it’s on, and every one of them once it’s over', () => {
    const S = started(4);
    for (let i = 0; i < 20; i++) assert.equal(run(S, S.R.q.to, { type: 'ask', id: nextIn(S.R.q.to) }), null);
    assert.equal(viewFor(S, 'h', T0).round.log.length, 12);
    run(S, 'p2', { type: 'guess', place: S.R.place });
    const log = viewFor(S, 'h', T0).round.log;
    assert.equal(log.length, 20);
    assert.deepEqual(log.slice(0, 2).map((q) => [q.from, q.to]), [['h', 'p2'], ['p2', 'p3']]);
  });
});

describe('two outsiders', () => {
  /** A started game of `n` players with the setting for two: `outs` the outsiders, Host asking first. */
  function pairGame(n = PAIR_FROM, outs = ['p2', 'p3']) {
    const S = room(n);
    run(S, 'h', { type: 'settings', outsiders: 2 });
    assert.equal(run(S, 'h', { type: 'start' }), null);
    outsiderIs(S, ...outs);
    S.R.q = { from: null, to: 'h', at: T0 };
    return S;
  }
  /** Everyone in the round but `by` and `target` votes yes on the accusation. */
  const allYes = (S, by, target) => {
    for (const id of S.R.ids) if (id !== by && id !== target) run(S, id, { type: 'vote', yes: true });
  };

  test('with the setting and 8 players or more, a round has two outsiders, with no role; with fewer, one', () => {
    for (const n of [PAIR_FROM, MAX_SEATS]) {
      const S = room(n);
      run(S, 'h', { type: 'settings', outsiders: 2 });
      run(S, 'h', { type: 'start' });
      const R = S.R;
      assert.equal(R.outs.length, 2);
      assert.notEqual(R.outs[0], R.outs[1]);
      assert.deepEqual(Object.keys(R.roles).sort(), R.ids.filter((id) => !R.outs.includes(id)).sort());
      for (const id of R.outs) assert.deepEqual(viewFor(S, id, T0).card, { outside: true, place: null, role: null });
      assert.equal(viewFor(S, 'h', T0).round.outsiders, 2);
    }
    const S = room(PAIR_FROM - 1);
    run(S, 'h', { type: 'settings', outsiders: 2 });
    run(S, 'h', { type: 'start' });
    assert.equal(S.R.outs.length, 1);
    assert.equal(viewFor(S, 'h', T0).round.outsiders, 1);
  });

  test('neither outsider is told who the other is, and nobody else is told either', () => {
    const S = pairGame();
    const C = structuredClone(S);
    outsiderIs(C, 'p2', 'p5'); // Kim is the other outsider instead of Sam
    for (const id of ['p2', 'h', 'p4', 'p6']) assert.deepEqual(viewFor(C, id, T0), viewFor(S, id, T0), `${id} can tell`);
    for (const id of S.R.ids) assert.ok(!JSON.stringify(viewFor(S, id, T0)).includes('"outs"'));
  });

  test('catching either one with an accusation wins the round for the group, and the accuser scores the bonus', () => {
    const S = pairGame();
    run(S, 'h', { type: 'accuse', id: 'p3' });
    allYes(S, 'h', 'p3');
    assert.equal(S.R.end, 'caught');
    assert.equal(S.R.winner, 'group');
    for (const id of S.R.ids) assert.equal(S.R.gains[id] || 0, id === 'h' ? POINTS.group + POINTS.accuser : id === 'p2' || id === 'p3' ? 0 : POINTS.group, id);
    for (const id of ['p2', 'p3']) assert.deepEqual([S.score[id].asOut, S.score[id].outWon], [1, 0]);
    assert.equal(S.score.h.catches, 1);
    const r = viewFor(S, 'p4', T0).round.result;
    assert.deepEqual([r.outsider, r.others], ['p3', ['p2']], 'the one caught, then the other');
    assert.deepEqual(r.cards.map((c) => c.id).sort(), S.R.ids.filter((id) => id !== 'p2' && id !== 'p3').sort());
    assert.deepEqual([S.history[0].outsider, S.history[0].name, S.history[0].others], ['p3', 'Sam', ['p2']]);
  });

  test('an outsider who catches the other loses with them, and scores nothing for it', () => {
    const S = pairGame();
    run(S, 'p2', { type: 'accuse', id: 'p3' });
    allYes(S, 'p2', 'p3');
    assert.equal(S.R.end, 'caught');
    assert.equal(S.R.gains.p2, undefined);
    assert.equal(S.score.p2.catches, 0);
    assert.equal(S.R.gains.h, POINTS.group);
  });

  test('an accusation that lands on anyone else wins the round for both outsiders', () => {
    const S = pairGame();
    run(S, 'p3', { type: 'accuse', id: 'p4' });
    allYes(S, 'p3', 'p4');
    assert.equal(S.R.end, 'framed');
    assert.deepEqual(S.R.gains, { p2: POINTS.outsider, p3: POINTS.outsider });
    for (const id of ['p2', 'p3']) assert.deepEqual([S.score[id].asOut, S.score[id].outWon], [1, 1]);
  });

  test('either can name the place: right wins the round for both, wrong loses it for both', () => {
    const S = pairGame();
    assert.match(run(S, 'h', { type: 'guess', place: S.R.place }), /Only an outsider/);
    assert.equal(run(S, 'p3', { type: 'guess', place: S.R.place }), null);
    assert.equal(S.R.end, 'named');
    assert.deepEqual(S.R.gains, { p2: POINTS.outsider, p3: POINTS.outsider });
    assert.deepEqual([S.R.lead, S.history[0].others], ['p3', ['p2']], 'the story is about whoever named it');

    const W = pairGame();
    run(W, 'p2', { type: 'guess', place: W.R.list.find((p) => p !== W.R.place) });
    assert.equal(W.R.end, 'wrong');
    assert.equal(W.R.winner, 'group');
    assert.equal(W.R.gains.p3 || 0, 0, 'the other outsider loses too');
    assert.equal(Object.keys(W.R.gains).length, PAIR_FROM - 2);
  });

  /** Everyone votes as time runs out: `votes` is voter → who they vote for. Returns when. */
  function finalVote(S, votes) {
    const at = S.ends;
    expire(S, at);
    assert.equal(S.phase, 'final');
    for (const [from, to] of Object.entries(votes)) assert.equal(run(S, from, { type: 'suspect', id: to }, at), null);
    return at;
  }

  test('time’s up, one outsider alone on top: caught, with the last guess; the other stays hidden', () => {
    const S = pairGame();
    finalVote(S, { h: 'p2', p2: 'h', p3: 'h', p4: 'p2', p5: 'p2', p6: 'p3', p7: 'p2', p8: 'p4' });
    assert.equal(S.phase, 'last');
    assert.deepEqual(S.R.caught, ['p2']);
    for (const id of ['h', 'p3', 'p4']) assert.deepEqual(viewFor(S, id, T0).round.caught, ['p2']);
    assert.match(run(S, 'p3', { type: 'guess', place: S.R.place }), /Only Pat can name the place now/, 'not the hidden one');
    assert.match(run(S, 'h', { type: 'guess', place: S.R.place }), /Only Pat/);
    assert.match(run(S, 'h', { type: 'calloff' }), /^The vote caught an outsider, so this round ends with their last guess\.$/);
    run(S, 'p2', { type: 'guess', place: S.R.list.find((p) => p !== S.R.place) });
    assert.equal(S.R.end, 'cornered');
    assert.equal(S.R.winner, 'group');
    assert.deepEqual([S.history[0].outsider, S.history[0].others, S.history[0].caught], ['p2', ['p3'], ['p2']]);
  });

  test('time’s up, both outsiders tied on top: both caught, either makes the last guess, and the first counts', () => {
    const S = pairGame();
    finalVote(S, { h: 'p2', p2: 'h', p3: 'h', p4: 'p2', p5: 'p2', p6: 'p3', p7: 'p3', p8: 'p3' });
    assert.equal(S.phase, 'last');
    assert.deepEqual(viewFor(S, 'h', T0).round.caught, ['p2', 'p3']);
    assert.equal(run(S, 'p3', { type: 'guess', place: S.R.place }), null);
    assert.equal(S.R.end, 'stolen');
    assert.deepEqual(S.R.gains, { p2: POINTS.outsider, p3: POINTS.outsider });
    assert.match(run(S, 'p2', { type: 'guess', place: S.R.place }), /no place to name/);
    const r = viewFor(S, 'h', T0).round.result;
    assert.deepEqual([r.outsider, r.others, r.caught], ['p3', ['p2'], ['p2', 'p3']]);
  });

  test('time’s up, an outsider tied on top with anyone else: the outsiders win', () => {
    const S = pairGame();
    finalVote(S, { h: 'p2', p2: 'h', p3: 'h', p4: 'p2', p5: 'p2', p6: 'h', p7: 'p3', p8: 'p4' });
    assert.equal(S.R.end, 'escaped');
    assert.deepEqual(S.R.gains, { p2: POINTS.outsider, p3: POINTS.outsider });
  });

  test('two caught: with one gone, the other can still guess; with both gone 20 seconds, the group wins', () => {
    const tied = { h: 'p2', p2: 'h', p3: 'h', p4: 'p2', p5: 'p2', p6: 'p3', p7: 'p3', p8: 'p3' };
    const S = pairGame();
    let at = finalVote(S, tied);
    Object.assign(S.players.p2, { online: false, offlineAt: at });
    assert.equal(expire(S, at + TAKEOVER_AFTER), false, 'Sam is still here');
    assert.equal(S.phase, 'last');
    assert.equal(run(S, 'p3', { type: 'guess', place: S.R.place }, at + TAKEOVER_AFTER), null);
    assert.equal(S.R.end, 'stolen');

    const B = pairGame();
    at = finalVote(B, tied);
    Object.assign(B.players.p2, { online: false, offlineAt: at });
    Object.assign(B.players.p3, { online: false, offlineAt: at + 5000 });
    assert.equal(expire(B, B.deadline), false, 'Sam has only been gone 15 seconds');
    assert.equal(B.deadline, at + 5000 + TAKEOVER_AFTER, 'the host looks again once both have been gone long enough');
    assert.match(run(B, 'h', { type: 'calloff' }, B.deadline), /^The vote caught both outsiders, so this round ends with their last guess\.$/);
    assert.equal(expire(B, B.deadline), true);
    assert.equal(B.R.end, 'cornered');
    assert.equal(B.revealAt, at + 5000 + TAKEOVER_AFTER, 'without waiting out the clock');
    assert.deepEqual(B.history[0].caught, ['p2', 'p3']);

    // both already gone when the vote catches them: the group wins at once
    const T = pairGame();
    expire(T, T.ends);
    for (const id of ['p2', 'p3']) Object.assign(T.players[id], { online: false, offlineAt: 0 });
    for (const [from, to] of Object.entries({ h: 'p2', p4: 'p2', p5: 'p2', p6: 'p3', p7: 'p3', p8: 'p3' })) run(T, from, { type: 'suspect', id: to });
    assert.equal(T.phase, 'reveal');
    assert.equal(T.R.end, 'cornered');
  });
});

describe('accusing', () => {
  test('a unanimous yes that catches the outsider: the group wins, and the accuser scores a bonus', () => {
    const S = started(4);
    assert.equal(run(S, 'h', { type: 'accuse', id: 'p2' }, T0 + 60000), null);
    assert.equal(S.phase, 'accuse');
    assert.equal(S.deadline, T0 + 60000 + VOTE_SECS * 1000);
    assert.match(run(S, 'p2', { type: 'vote', yes: false }), /Everyone else votes/);
    assert.match(run(S, 'h', { type: 'vote', yes: false }), /your vote is yes/);
    assert.equal(run(S, 'p3', { type: 'vote', yes: true }), null);
    assert.equal(S.phase, 'accuse', 'waits for every vote');
    assert.equal(run(S, 'p4', { type: 'vote', yes: true }), null);
    assert.equal(S.phase, 'reveal');
    assert.equal(S.R.end, 'caught');
    assert.deepEqual(S.R.gains, { h: POINTS.group + POINTS.accuser, p3: POINTS.group, p4: POINTS.group });
    assert.equal(S.score.h.pts, 2);
    assert.equal(S.score.p2.pts, 0);
    assert.equal(S.score.h.catches, 1);
  });

  test('a unanimous yes on someone else: the outsider wins', () => {
    const S = started(4);
    run(S, 'p2', { type: 'accuse', id: 'p3' });
    run(S, 'h', { type: 'vote', yes: true });
    run(S, 'p4', { type: 'vote', yes: true });
    assert.equal(S.R.end, 'framed');
    assert.deepEqual(S.R.gains, { p2: POINTS.outsider });
    assert.equal(S.score.p2.outWon, 1);
  });

  test('anything less than unanimous: play and the clock carry on, and nobody accuses twice', () => {
    const S = started(4);
    run(S, 'h', { type: 'accuse', id: 'p3' }, T0 + 100000);
    const left = S.settings.minutes * 60000 - 100000;
    assert.equal(S.left, left, 'the clock stops for the vote');
    run(S, 'p2', { type: 'vote', yes: true }, T0 + 110000);
    run(S, 'p4', { type: 'vote', yes: false }, T0 + 120000);
    assert.equal(S.phase, 'play');
    assert.equal(S.ends, T0 + 120000 + left, 'and carries on from where it was');
    assert.equal(S.deadline, S.ends);
    assert.deepEqual(S.R.accusations, [{ by: 'h', target: 'p3', yes: ['h', 'p2'], no: ['p4'], none: [], held: ['p4'], passed: false }]);
    assert.match(run(S, 'h', { type: 'accuse', id: 'p2' }), /made your accusation/);
    assert.equal(run(S, 'p4', { type: 'accuse', id: 'p2' }), null);
    assert.match(run(S, 'p3', { type: 'accuse', id: 'h' }), /already/);
  });

  test('a vote can change until everyone has voted; nobody sees anyone else’s until then', () => {
    const S = started(5);
    run(S, 'h', { type: 'accuse', id: 'p2' });
    run(S, 'p3', { type: 'vote', yes: false });
    run(S, 'p3', { type: 'vote', yes: true });
    assert.equal(S.R.vote.votes.p3, true);
    const v = viewFor(S, 'p4', T0);
    assert.deepEqual(v.round.vote, { by: 'h', target: 'p2', voted: ['h', 'p3'], mine: null });
    assert.equal(viewFor(S, 'p3', T0).round.vote.mine, true);
  });

  test('when the vote’s time runs out, anyone online who didn’t vote counts against; anyone who left doesn’t hold it up', () => {
    const S = started(5);
    run(S, 'h', { type: 'accuse', id: 'p2' });
    run(S, 'p3', { type: 'vote', yes: true });
    run(S, 'p4', { type: 'vote', yes: true });
    assert.equal(expire(S, T0 + 1000), false);
    assert.equal(expire(S, T0 + VOTE_SECS * 1000), true);
    assert.equal(S.phase, 'play', 'p5 was online and didn’t vote');
    assert.deepEqual(S.R.accusations[0].none, ['p5']);

    run(S, 'p3', { type: 'accuse', id: 'p2' });
    run(S, 'h', { type: 'vote', yes: true });
    S.players.p5.online = false;
    S.players.p5.offlineAt = 0; // left on purpose (net.js)
    run(S, 'p4', { type: 'vote', yes: true });
    assert.equal(S.R.end, 'caught', 'p5 has left, so the vote is in');
  });

  test('a vote waits for anyone who has only just dropped out (a blip, or the host reloading)', () => {
    const S = started(5);
    S.players.p4.online = false;
    S.players.p4.offlineAt = T0;
    run(S, 'h', { type: 'accuse', id: 'p2' }, T0 + 1000);
    run(S, 'p3', { type: 'vote', yes: true }, T0 + 2000);
    run(S, 'p5', { type: 'vote', yes: true }, T0 + 3000);
    assert.equal(S.phase, 'accuse', 'p4 has been gone 3 seconds: they may be back to vote');
    S.players.p4.online = true;
    run(S, 'p4', { type: 'vote', yes: false }, T0 + 4000);
    assert.equal(S.phase, 'play');

    // the vote's clock settles it: someone who never came back is away by then
    run(S, 'p3', { type: 'accuse', id: 'p2' }, T0 + 10000);
    S.players.p4.online = false;
    S.players.p4.offlineAt = T0 + 10000;
    run(S, 'h', { type: 'vote', yes: true }, T0 + 11000);
    run(S, 'p5', { type: 'vote', yes: true }, T0 + 12000);
    assert.equal(S.phase, 'accuse');
    expire(S, S.deadline);
    assert.equal(S.R.end, 'caught');

    // just after a host reload, everyone else is offline for a moment: the host's vote alone settles nothing
    const F = started(4);
    const up = F.ends;
    for (const id of ['p2', 'p3', 'p4']) Object.assign(F.players[id], { online: false, offlineAt: up });
    expire(F, up);
    assert.equal(run(F, 'h', { type: 'suspect', id: 'p3' }, up + 2000), null);
    assert.equal(F.phase, 'final', 'the host’s vote alone doesn’t settle it');
    // nor does an accusation with only the accuser's yes: it waits, and then it takes two yeses
    const A = started(4);
    for (const id of ['p3', 'p4']) Object.assign(A.players[id], { online: false, offlineAt: T0 });
    run(A, 'h', { type: 'accuse', id: 'p2' }, T0 + 1000);
    assert.equal(A.phase, 'accuse');
    expire(A, A.deadline);
    assert.equal(A.phase, 'play');
    assert.equal(A.R.accusations[0].passed, false);
  });

  test('a counted accusation keeps who held it up: anyone who voted no, or didn’t vote and wasn’t away', () => {
    const S = started(5);
    Object.assign(S.players.p5, { online: false, offlineAt: T0 - TAKEOVER_AFTER });
    // Sam accuses Pat: Host yes, Alex no, and Jo, away, doesn't vote. Jo doesn't hold it up
    run(S, 'p3', { type: 'accuse', id: 'p2' });
    run(S, 'h', { type: 'vote', yes: true });
    run(S, 'p4', { type: 'vote', yes: false });
    assert.equal(S.phase, 'play', 'counted at once: Jo is away');
    assert.deepEqual(S.R.accusations[0], { by: 'p3', target: 'p2', yes: ['h', 'p3'], no: ['p4'], none: ['p5'], held: ['p4'], passed: false });
    // Jo is back, and Host accuses Alex: Sam yes, Pat no, and Jo doesn't vote in time, so holds it up too
    S.players.p5.online = true;
    run(S, 'h', { type: 'accuse', id: 'p4' });
    run(S, 'p3', { type: 'vote', yes: true });
    run(S, 'p2', { type: 'vote', yes: false });
    expire(S, S.deadline);
    assert.deepEqual(S.R.accusations[1].held, ['p2', 'p5']);
    // one that passes was held up by nobody
    run(S, 'p4', { type: 'accuse', id: 'p2' });
    for (const id of ['h', 'p3', 'p5']) run(S, id, { type: 'vote', yes: true });
    assert.equal(S.R.end, 'caught');
    assert.deepEqual(S.R.accusations[2].held, []);
    // everyone sees the same, outsider or not, whatever the place: it says who was away, as the players list does, and no more
    const views = ['h', 'p2', 'p3'].map((id) => viewFor(S, id, T0).round.accusations);
    for (const v of views) assert.deepEqual(v, views[0]);
    // an accusation saved before they kept it: everyone who voted no or didn't vote, as before
    const O = started(4);
    run(O, 'h', { type: 'accuse', id: 'p3' });
    run(O, 'p2', { type: 'vote', yes: false });
    expire(O, O.deadline);
    delete O.R.accusations[0].held;
    normalizeState(O);
    assert.deepEqual(O.R.accusations[0].held, ['p2', 'p4']);
  });

  test('one yes alone never catches anyone, even with everyone else away', () => {
    const S = started(4);
    S.players.p3.online = false;
    S.players.p4.online = false;
    run(S, 'h', { type: 'accuse', id: 'p2' });
    assert.equal(S.phase, 'play');
    assert.equal(S.R.accusations[0].passed, false);
  });

  test('only players in the round accuse and vote, and not during another vote or after time’s up', () => {
    const S = started(4);
    addPlayer(S, 'w', 'Wren');
    assert.equal(S.players.w.plays, true, 'they’ll play from the next round');
    assert.match(run(S, 'w', { type: 'accuse', id: 'p2' }), /Only players in this round/);
    assert.match(run(S, 'h', { type: 'accuse', id: 'w' }), /someone else in this round/);
    run(S, 'h', { type: 'accuse', id: 'p2' });
    assert.match(run(S, 'w', { type: 'vote', yes: true }), /Only players in this round/);
  });
});

describe('the outsider’s guess', () => {
  test('naming the place wins the round for the outsider; a wrong guess wins it for the group', () => {
    const S = started(4);
    assert.match(run(S, 'h', { type: 'guess', place: S.R.place }), /Only the outsider/);
    assert.match(run(S, 'p2', { type: 'guess', place: 'nowhere' }), /on the list/);
    assert.equal(run(S, 'p2', { type: 'guess', place: S.R.place }, T0 + 30000), null);
    assert.equal(S.R.end, 'named');
    assert.deepEqual(S.R.gains, { p2: POINTS.outsider });
    assert.equal(S.history[0].left, S.settings.minutes * 60000 - 30000);

    const W = started(4);
    const wrong = W.R.list.find((p) => p !== W.R.place);
    run(W, 'p2', { type: 'guess', place: wrong });
    assert.equal(W.R.end, 'wrong');
    assert.deepEqual(W.R.gains, { h: 1, p3: 1, p4: 1 });
  });

  test('not during a vote', () => {
    const S = started(4);
    run(S, 'h', { type: 'accuse', id: 'p3' });
    assert.match(run(S, 'p2', { type: 'guess', place: S.R.place }), /Wait until the vote is over/);
  });
});

describe('time’s up', () => {
  /** A game whose round's time has just run out. */
  function timeUp(n = 4) {
    const S = started(n);
    assert.equal(expire(S, S.ends), true);
    assert.equal(S.phase, 'final');
    assert.equal(S.deadline, T0 + S.settings.minutes * 60000 + FINAL_SECS * 1000);
    return S;
  }

  test('the outsider alone on top is caught, and gets one last guess: right steals the round', () => {
    const S = timeUp();
    for (const [from, to] of [['h', 'p2'], ['p3', 'p2'], ['p4', 'h']]) assert.equal(run(S, from, { type: 'suspect', id: to }), null);
    assert.equal(S.phase, 'final', 'waits for the outsider’s vote too');
    assert.deepEqual(viewFor(S, 'h', T0).round.suspects, null, 'nobody sees the votes yet');
    run(S, 'p2', { type: 'suspect', id: 'p3' });
    assert.equal(S.phase, 'last');
    assert.deepEqual(viewFor(S, 'p4', T0).round.caught, ['p2']);
    assert.equal(viewFor(S, 'p4', T0).round.suspects.length, 4);
    assert.match(run(S, 'h', { type: 'guess', place: S.R.place }), /Only Pat can name the place now/);
    run(S, 'p2', { type: 'guess', place: S.R.place });
    assert.equal(S.R.end, 'stolen');
    assert.deepEqual(S.R.gains, { p2: POINTS.outsider });
  });

  test('a caught outsider who guesses wrong, or runs out of time, loses the round', () => {
    const S = timeUp(3);
    run(S, 'h', { type: 'suspect', id: 'p2' });
    run(S, 'p3', { type: 'suspect', id: 'p2' });
    run(S, 'p2', { type: 'suspect', id: 'h' });
    assert.equal(S.phase, 'last');
    assert.equal(S.voteEnds, T0 + LAST_SECS * 1000);
    assert.equal(viewFor(S, 'h', T0).deadlineIn, LAST_SECS * 1000, 'everyone sees the last guess’s clock');
    assert.equal(expire(S, S.deadline), false, 'the host looks again, and the outsider is still here');
    assert.equal(S.phase, 'last');
    assert.equal(expire(S, S.voteEnds), true);
    assert.equal(S.R.end, 'cornered');
    assert.equal(S.R.winner, 'group');
    assert.equal(S.deadline, null);

    const W = timeUp(3);
    for (const [from, to] of [['h', 'p2'], ['p3', 'p2'], ['p2', 'h']]) run(W, from, { type: 'suspect', id: to });
    run(W, 'p2', { type: 'guess', place: W.R.list.find((p) => p !== W.R.place) });
    assert.equal(W.R.end, 'cornered');
  });

  test('a caught outsider who has gone: the group wins once they’ve been gone 20 seconds, and the host can’t call it off', () => {
    const S = timeUp(3);
    const at = S.voteEnds - FINAL_SECS * 1000; // when time ran out
    for (const [from, to] of [['h', 'p2'], ['p3', 'p2'], ['p2', 'h']]) run(S, from, { type: 'suspect', id: to }, at);
    assert.equal(S.phase, 'last');
    const ends = S.voteEnds;
    assert.match(run(S, 'h', { type: 'calloff' }, at), /^The vote caught the outsider, so this round ends with their last guess\.$/);
    S.players.p2.online = false;
    S.players.p2.offlineAt = at + 5000;
    assert.equal(expire(S, S.deadline), false);
    assert.equal(S.deadline, at + 5000 + TAKEOVER_AFTER, 'the host looks again once they’ve been gone long enough');
    assert.match(run(S, 'h', { type: 'calloff' }, at + 5000 + TAKEOVER_AFTER), /ends with their last guess/);
    assert.equal(viewFor(S, 'h', at + 5000 + TAKEOVER_AFTER).round.awayIn, null);
    assert.equal(expire(S, S.deadline), true);
    assert.equal(S.R.end, 'cornered');
    assert.equal(S.revealAt, at + 5000 + TAKEOVER_AFTER);
    assert.ok(S.revealAt < ends, 'without waiting out the clock');
    assert.deepEqual(S.R.gains, { h: POINTS.group, p3: POINTS.group });

    // already gone when the vote catches them: the group wins at once
    const T = timeUp(3);
    T.players.p2.online = false;
    T.players.p2.offlineAt = 0;
    run(T, 'h', { type: 'suspect', id: 'p2' });
    run(T, 'p3', { type: 'suspect', id: 'p2' });
    assert.equal(T.phase, 'reveal');
    assert.equal(T.R.end, 'cornered');
  });

  test('a tie at the top, or someone else on top, and the outsider wins', () => {
    const S = timeUp();
    assert.match(run(S, 'p4', { type: 'suspect', id: 'p4' }), /someone else/);
    run(S, 'h', { type: 'suspect', id: 'p3' });
    run(S, 'p2', { type: 'suspect', id: 'p3' });
    run(S, 'p3', { type: 'suspect', id: 'p4' });
    assert.equal(S.phase, 'final');
    run(S, 'p4', { type: 'suspect', id: 'p3' });
    assert.equal(S.R.end, 'escaped', 'someone else on top');
    const T = timeUp();
    run(T, 'h', { type: 'suspect', id: 'p3' });
    run(T, 'p2', { type: 'suspect', id: 'p3' });
    run(T, 'p3', { type: 'suspect', id: 'p2' });
    run(T, 'p4', { type: 'suspect', id: 'p2' });
    assert.equal(T.R.end, 'escaped', 'a tie at the top');
    const U = timeUp();
    expire(U, U.deadline);
    assert.equal(U.R.end, 'escaped', 'nobody voted');
  });

  test('caughtBy counts the vote the way the host does, for the page’s close calls too', () => {
    const ids = ['h', 'p2', 'p3', 'p4'];
    assert.deepEqual(caughtBy(ids, ['p2'], { h: 'p2', p3: 'p2', p4: 'h' }), ['p2'], 'the outsider alone on top');
    assert.deepEqual(caughtBy(ids, ['p2'], { h: 'p2', p3: 'p4', p4: 'p2', p2: 'p4' }), [], 'tied with someone else');
    assert.deepEqual(caughtBy(ids, ['p2'], {}), [], 'no votes');
    assert.deepEqual(caughtBy(ids, ['p2', 'p3'], { h: 'p2', p4: 'p3' }), ['p2', 'p3'], 'two outsiders tied on top');
    assert.deepEqual(caughtBy(ids, ['p2'], { h: 'p3', w: 'p2', p4: 'p2' }), [], 'only votes from players in the round count');
    assert.deepEqual(caughtBy(ids, ['p2'], JSON.parse('{"__proto__": "p2", "h": "p2"}')), ['p2'], 'a doctored key counts for nothing');
  });
});

describe('the clock', () => {
  test('the host can pause it, and a pause holds through a vote', () => {
    const S = started(4);
    assert.match(run(S, 'p2', { type: 'clock', pause: true }), /Only the host/);
    run(S, 'h', { type: 'clock', pause: true }, T0 + 60000);
    assert.equal(S.deadline, null);
    assert.equal(S.left, S.settings.minutes * 60000 - 60000);
    run(S, 'p3', { type: 'accuse', id: 'h' }, T0 + 70000);
    run(S, 'p2', { type: 'vote', yes: false }, T0 + 80000);
    run(S, 'p4', { type: 'vote', yes: false }, T0 + 80000);
    assert.equal(S.phase, 'play');
    assert.equal(S.deadline, null, 'still paused');
    run(S, 'h', { type: 'clock', pause: false }, T0 + 90000);
    assert.equal(S.deadline, T0 + 90000 + S.settings.minutes * 60000 - 60000);
  });
});

describe('dropping out', () => {
  test('with someone in the round gone 20 seconds, the host can call it off: nobody scores, and the next round takes its number', () => {
    const S = started(4);
    assert.match(run(S, 'h', { type: 'calloff' }), /Everyone in this round is here/);
    S.players.p3.online = false;
    S.players.p3.offlineAt = T0;
    assert.match(run(S, 'h', { type: 'calloff' }, T0 + 1000), /19 seconds/);
    assert.match(run(S, 'p4', { type: 'calloff' }, T0 + TAKEOVER_AFTER), /Only the host/);
    assert.equal(run(S, 'h', { type: 'calloff' }, T0 + TAKEOVER_AFTER), null);
    assert.equal(S.R.end, 'void');
    assert.deepEqual(S.R.gains, {});
    assert.deepEqual(S.history, []);
    S.players.p3.online = true;
    assert.equal(viewFor(S, 'h', T0).round.deal, 1);
    run(S, 'h', { type: 'next' });
    assert.equal(S.round, 1);
    assert.equal(S.phase, 'play');
    assert.equal(viewFor(S, 'h', T0).round.deal, 2, 'the round dealt again has a number of its own, so nobody’s notes carry over');
  });

  test('someone in the round stays in it if they leave, and can’t be removed until it’s over; anyone else can go', () => {
    const S = started(4);
    addPlayer(S, 'w', 'Wren');
    assert.equal(removable(S, 'p3'), false);
    assert.equal(removable(S, 'w'), true);
    assert.match(run(S, 'h', { type: 'kick', id: 'p3' }), /playing this round/);
    assert.equal(run(S, 'h', { type: 'kick', id: 'w' }), null);
    run(S, 'p2', { type: 'guess', place: S.R.place });
    assert.equal(removable(S, 'p3'), true);
    assert.equal(run(S, 'h', { type: 'kick', id: 'p3' }), null);
    assert.equal(viewFor(S, 'h', T0).round.who.find((x) => x.id === 'p3').name, 'Sam', 'the result still names them');
  });
});

describe('a whole game', () => {
  test('rounds go on until the last; the most points wins, a tie shares it, and it goes on the scoreboard once', () => {
    const S = room(3);
    run(S, 'h', { type: 'settings', rounds: 3 });
    run(S, 'h', { type: 'start' });
    const outsiders = ['h', 'p2', 'p3'];
    for (let r = 0; r < 3; r++) {
      outsiderIs(S, outsiders[r]);
      run(S, outsiders[r], { type: 'guess', place: S.R.place }, T0);
      assert.equal(S.phase, 'reveal');
      assert.match(run(S, 'p2', { type: 'next' }, T0 + 1000), /a moment to read/);
      assert.equal(viewFor(S, 'p2', T0 + 1000).nextIn, NEXT_AFTER - 1000);
      assert.equal(run(S, outsiders[(r + 1) % 3], { type: 'next' }, T0 + NEXT_AFTER), null);
    }
    assert.equal(S.phase, 'over');
    assert.deepEqual(S.winners.sort(), ['h', 'p2', 'p3']);
    assert.equal(S.stats.games, 1);
    assert.deepEqual(S.stats.players.h, { name: 'Host', played: 1, won: 1, total: 3, asOut: 1, outWon: 1, catches: 0 });
    assert.deepEqual(viewFor(S, 'p2', T0).winners.sort(), ['h', 'p2', 'p3']);
    assert.equal(viewFor(S, 'p2', T0).history.length, 3);
    assert.equal(run(S, 'h', { type: 'again' }), null);
    assert.equal(S.gameNo, 2);
    assert.deepEqual(S.score.h.pts, 0);
    assert.equal(S.stats.games, 1);
  });

  test('ending a game part way through goes back to the waiting room, and doesn’t count', () => {
    const S = started(4);
    run(S, 'p2', { type: 'guess', place: S.R.place });
    assert.equal(run(S, 'h', { type: 'reset' }), null);
    assert.equal(S.phase, 'lobby');
    assert.equal(S.stats.games, 0);
    assert.deepEqual(S.score, {});
  });

  test('people who arrive mid-round watch it, then play the next', () => {
    const S = started(4);
    addPlayer(S, 'w', 'Wren');
    assert.equal(viewFor(S, 'w', T0).card, null);
    run(S, 'p2', { type: 'guess', place: S.R.place });
    run(S, 'h', { type: 'next' });
    assert.ok(S.R.ids.includes('w'));
  });

  test('someone back under the same name keeps their points', () => {
    const S = started(4);
    run(S, 'p2', { type: 'guess', place: S.R.place });
    delete S.players.p2;
    addPlayer(S, 'p9', 'Pat');
    assert.equal(S.score.p9.pts, POINTS.outsider);
  });

  test('someone back under the same name mid-round: what they score in it goes to their one row', () => {
    const S = started(4); // Pat (p2) is the outsider
    run(S, 'p2', { type: 'guess', place: S.R.place });
    run(S, 'h', { type: 'next' });
    outsiderIs(S, 'p3');
    // Pat leaves mid-round and comes back on another device, so as a new player
    S.players.p2.online = false;
    S.players.p2.offlineAt = 0;
    addPlayer(S, 'p9', 'pat');
    assert.equal(S.score.p9.pts, POINTS.outsider, 'they have their row');
    run(S, 'p3', { type: 'guess', place: S.R.list.find((p) => p !== S.R.place) }); // the group wins
    assert.equal(S.R.gains.p2, POINTS.group);
    const pats = Object.values(S.score).filter((r) => r.name.toLowerCase() === 'pat');
    assert.equal(pats.length, 1, 'one row');
    assert.equal(S.score.p9.pts, POINTS.outsider + POINTS.group);
    assert.ok(!Object.hasOwn(S.score, 'p2'));
    assert.equal(viewFor(S, 'h', T0).score.filter((x) => x.name.toLowerCase() === 'pat').length, 1);

    // the same when someone else joins under the name of a round player who's offline
    run(S, 'h', { type: 'next' });
    outsiderIs(S, 'p4');
    S.players.p3.online = false;
    S.players.p3.offlineAt = T0;
    addPlayer(S, 'p8', 'Sam');
    run(S, 'p4', { type: 'guess', place: S.R.place }); // the outsider wins
    run(S, 'h', { type: 'next' });
    assert.equal(Object.values(S.score).filter((r) => r.name === 'Sam').length, 1);
  });
});

describe('what each player sees', () => {
  test('the outsider never sees the place; everyone else in the round sees it and their own role; people watching see neither', () => {
    const S = started(4);
    addPlayer(S, 'w', 'Wren');
    const out = viewFor(S, 'p2', T0);
    assert.deepEqual(out.card, { outside: true, place: null, role: null });
    const mine = viewFor(S, 'h', T0);
    assert.deepEqual(mine.card, { outside: false, place: S.R.place, role: S.R.roles.h });
    assert.equal(viewFor(S, 'w', T0).card, null);
    /** Every string in a view: what it says, as opposed to the names of its fields (a role can be "host"). */
    const said = (x) => (typeof x === 'string' ? [x] : x && typeof x === 'object' ? Object.values(x).flatMap(said) : []);
    for (const id of ['h', 'p2', 'p3', 'w']) {
      const json = JSON.stringify(viewFor(S, id, T0));
      assert.ok(!json.includes('"secrets"'));
      assert.ok(!json.includes('"outsider"'), `${id} isn’t told who the outsider is`);
      assert.ok(!json.includes('"roles"'));
      const words = said(viewFor(S, id, T0));
      for (const pid of ['p3', 'p4']) if (pid !== id) assert.ok(!words.includes(S.R.roles[pid]) || S.R.roles[pid] === S.R.roles[id], `${id} sees ${pid}’s role`);
    }
  });

  test('the result shows the place, the outsider, everyone’s role, and how everyone voted', () => {
    const S = started(4);
    run(S, 'h', { type: 'accuse', id: 'p3' });
    run(S, 'p2', { type: 'vote', yes: true });
    run(S, 'p4', { type: 'vote', yes: false });
    run(S, 'p2', { type: 'guess', place: S.R.place });
    const r = viewFor(S, 'p3', T0).round;
    assert.equal(r.result.place, S.R.place);
    assert.equal(r.result.outsider, 'p2');
    assert.deepEqual(r.result.cards.map((c) => c.id).sort(), ['h', 'p3', 'p4']);
    assert.equal(r.accusations[0].no[0], 'p4');
  });
});

describe('showing your notes after a round', () => {
  /** Some notes p3 might have made on a started game's round: two places, and one player each way. */
  const notesOn = (S) => ({ ruledOut: [S.R.list[1]], maybe: [S.R.place], suspect: ['p2'], trust: ['p4'] });

  test('never while the round is on, nor between rounds: only once its result is up', () => {
    const S = started(4);
    const notes = notesOn(S);
    assert.match(run(S, 'p3', { type: 'share', ...notes }), /once the round is over/, 'during questions');
    run(S, 'h', { type: 'accuse', id: 'p4' });
    assert.equal(S.phase, 'accuse');
    assert.match(run(S, 'p3', { type: 'share', ...notes }), /once the round is over/, 'during a vote');
    run(S, 'p2', { type: 'vote', yes: false });
    run(S, 'p3', { type: 'vote', yes: false });
    expire(S, S.ends);
    assert.equal(S.phase, 'final');
    assert.match(run(S, 'p3', { type: 'share', ...notes }), /once the round is over/, 'when time’s up');
    for (const [from, to] of [['h', 'p2'], ['p3', 'p2'], ['p4', 'p2'], ['p2', 'h']]) run(S, from, { type: 'suspect', id: to });
    assert.equal(S.phase, 'last');
    assert.match(run(S, 'p3', { type: 'share', ...notes }), /once the round is over/, 'during the last guess');
    assert.deepEqual(S.R.shared, {}, 'nothing was kept');
    assert.equal(viewFor(S, 'h', T0).round.shared, null);
    run(S, 'p2', { type: 'guess', place: S.R.list.find((p) => p !== S.R.place) });
    assert.equal(S.phase, 'reveal');
    assert.equal(run(S, 'p3', { type: 'share', ...notes }), null);
    // the next round starts with nobody's
    run(S, 'h', { type: 'next' });
    assert.deepEqual(S.R.shared, {});
    assert.equal(viewFor(S, 'p3', T0).round.shared, null);
    assert.match(run(S, 'p3', { type: 'share', ...notes }), /once the round is over/);
    // nor in the waiting room, or after a game
    run(S, 'h', { type: 'reset' });
    assert.match(run(S, 'p3', { type: 'share', ...notes }), /no round to show notes for/);
  });

  test('once it’s over, a player in the round shows everyone their notes, put in order', () => {
    const S = started(4);
    addPlayer(S, 'w', 'Wren');
    run(S, 'p2', { type: 'guess', place: S.R.place });
    const [a, b, c] = S.R.list;
    assert.equal(run(S, 'p3', { type: 'share', ruledOut: [c, a], maybe: [b], suspect: ['p4', 'p2'], trust: ['h'] }), null);
    for (const id of ['h', 'p2', 'w']) {
      assert.deepEqual(viewFor(S, id, T0).round.shared, [{ id: 'p3', ruledOut: [a, c], maybe: [b], suspect: ['p2', 'p4'], trust: ['h'] }], `${id} sees them, in the list’s order and the round’s`);
    }
    // any of the lists can be left out
    assert.equal(run(S, 'p4', { type: 'share', suspect: ['p2'] }), null);
    assert.deepEqual(S.R.shared.p4, { ruledOut: [], maybe: [], suspect: ['p2'], trust: [] });
    assert.equal(run(S, 'p2', { type: 'share', maybe: [S.R.place] }), null, 'the outsider too');
    assert.deepEqual(viewFor(S, 'h', T0).round.shared.map((x) => x.id), ['p2', 'p3', 'p4'], 'in the round’s order');
    assert.match(run(S, 'w', { type: 'share', maybe: [a] }), /Only players in the round/);
  });

  test('the host checks every note: places on that round’s list, other players in it, each once, and no bigger than the round', () => {
    const S = started(4);
    run(S, 'p2', { type: 'guess', place: S.R.place });
    const [a, b] = S.R.list;
    const off = Object.values(PACKS).flatMap((p) => p.places.map((x) => x.name)).find((p) => !S.R.list.includes(p));
    for (const [notes, why] of /** @type {[object, RegExp][]} */ ([
      [{}, /no marks/],
      [{ ruledOut: [], maybe: [], suspect: [], trust: [] }, /no marks/],
      [{ ruledOut: [off] }, /places on this round’s list/],
      [{ maybe: ['nowhere'] }, /places on this round’s list/],
      [{ ruledOut: [a], maybe: [a] }, /each once/],
      [{ ruledOut: [a, a] }, /each once/],
      [{ ruledOut: [a, 7] }, /places on this round’s list/],
      [{ ruledOut: a }, /can’t be shown/],
      [{ ruledOut: { [a]: 'out' } }, /can’t be shown/],
      [{ ruledOut: [...S.R.list, b] }, /can’t be shown/],
      [{ suspect: ['p3'] }, /other players in this round/],
      [{ suspect: ['w'] }, /other players in this round/],
      [{ suspect: ['p2'], trust: ['p2'] }, /each once/],
      [{ trust: ['h', 'p2', 'p4', 'p2'] }, /can’t be shown/],
      [{ suspect: [['p2']] }, /other players in this round/],
      [{ suspect: ['__proto__'] }, /other players in this round/],
    ])) assert.match(run(S, 'p3', { type: 'share', ...notes }), why, JSON.stringify(notes));
    assert.deepEqual(S.R.shared, {}, 'nothing refused was kept');
    assert.equal(run(S, 'p3', { type: 'share', ruledOut: S.R.list.filter((p) => p !== S.R.place), maybe: [S.R.place] }), null, 'every place on the list at most');
  });

  test('normalizeState fills in a round saved before notes could be shown', () => {
    const S = started(4);
    run(S, 'p2', { type: 'guess', place: S.R.place });
    delete S.R.shared;
    normalizeState(S);
    assert.deepEqual(S.R.shared, {});
    assert.deepEqual(viewFor(S, 'h', T0).round.shared, []);
    assert.equal(run(S, 'h', { type: 'share', trust: ['p3'] }), null);
  });

  test('a player’s notes can be shown once a round: the first they send stays, so they can’t be changed after seeing the result', () => {
    const S = started(4);
    run(S, 'p2', { type: 'guess', place: S.R.list.find((p) => p !== S.R.place) });
    const [a, b] = S.R.list.filter((p) => p !== S.R.place);
    assert.equal(run(S, 'p2', { type: 'share', ruledOut: [a], suspect: ['p3'] }), null);
    const first = structuredClone(S.R.shared.p2);
    // the outsider sees the place, and Sam's notes, and would like to have known it all along
    assert.equal(run(S, 'p3', { type: 'share', maybe: [b] }), null);
    assert.match(run(S, 'p2', { type: 'share', maybe: [S.R.place], suspect: ['p4'] }), /You’ve shown your notes for this round/);
    assert.match(run(S, 'p2', { type: 'share', ruledOut: [a], suspect: ['p3'] }), /You’ve shown your notes/, 'even the same again');
    assert.deepEqual(S.R.shared.p2, first);
    assert.deepEqual(viewFor(S, 'h', T0).round.shared, [{ id: 'p2', ...first }, { id: 'p3', ruledOut: [], maybe: [b], suspect: [], trust: [] }]);
    // a refused first try doesn't use it up
    assert.match(run(S, 'p4', { type: 'share', maybe: ['nowhere'] }), /places on this round’s list/);
    assert.equal(run(S, 'p4', { type: 'share', maybe: [a] }), null);
    // and the next round, everyone can show theirs again
    run(S, 'h', { type: 'next' });
    run(S, S.R.outs[0], { type: 'guess', place: S.R.place });
    assert.equal(S.phase, 'reveal');
    assert.equal(run(S, 'p2', { type: 'share', maybe: [S.R.list[0]] }), null);
  });

  test('normalizeState checks a saved round’s shown notes again, as the share action does, and drops anything else', () => {
    const S = started(4);
    run(S, 'p2', { type: 'guess', place: S.R.place });
    const [a, b] = S.R.list;
    const off = Object.values(PACKS).flatMap((p) => p.places.map((x) => x.name)).find((p) => !S.R.list.includes(p));
    S.R.shared = {
      p3: { ruledOut: [b, a], maybe: [], suspect: ['p4', 'p2'], trust: [] }, // fine, but out of order
      p4: 'junk',
      h: [{ ruledOut: [a] }],
      p2: { ruledOut: [off] }, // not on the list
      w: { maybe: [a] }, // not in the round
    };
    normalizeState(S);
    assert.deepEqual(S.R.shared, { p3: { ruledOut: [a, b], maybe: [], suspect: ['p2', 'p4'], trust: [] } });
    // an array, or anything but an object, for the whole lot: none
    for (const junk of [[{ ruledOut: [a] }], 'x', 7, null]) {
      S.R.shared = junk;
      normalizeState(S);
      assert.deepEqual(S.R.shared, {}, JSON.stringify(junk));
    }
    // during a round, nobody can have shown any: a save that says otherwise is wrong
    const L = started(4);
    L.R.shared = { p3: { maybe: [L.R.list[0]] } };
    normalizeState(L);
    assert.deepEqual(L.R.shared, {});
    assert.equal(viewFor(L, 'h', T0).round.shared, null);
  });
});

describe('saving and handing over', () => {
  test('shiftClock moves every time on', () => {
    const S = started(4, { first: 'p3' });
    run(S, 'h', { type: 'nudge' }, T0 + NUDGE_AFTER);
    run(S, 'h', { type: 'chat', text: 'hi' }, T0 + 5);
    run(S, 'h', { type: 'accuse', id: 'p3' }, T0 + 40000);
    const before = { deadline: S.deadline, voteEnds: S.voteEnds, q: S.R.q.at, nudge: S.R.nudge.at, vote: S.R.vote.at, chat: S.chat[0].ts };
    shiftClock(S, 1000);
    assert.deepEqual({ deadline: S.deadline, voteEnds: S.voteEnds, q: S.R.q.at, nudge: S.R.nudge.at, vote: S.R.vote.at, chat: S.chat[0].ts },
      Object.fromEntries(Object.entries(before).map(([k, v]) => [k, v + 1000])));
  });

  test('normalizeState fills in what an older save lacks', () => {
    const S = normalizeState({ v: STATE_VERSION, room: 'ABCDE', host: 'h', phase: 'lobby', players: { h: { name: 'Host', online: true, seq: 1 } }, chat: [{ from: 'h', text: 'x', ts: 1 }] });
    assert.equal(S.players.h.plays, true);
    assert.equal(S.chat[0].n, 1);
    assert.deepEqual(S.settings.packs, DEFAULT_PACKS);
    assert.deepEqual(S.history, []);
    assert.equal(S.paused, false);
    assert.equal(viewFor(S, 'h', T0).phase, 'lobby');
    const R = started(4);
    delete R.R.sameAs;
    assert.deepEqual(normalizeState(R).R.sameAs, {}, 'a round saved before it had sameAs');

    // a round saved before there could be two outsiders: one, under `outsider`
    const O = started(4);
    run(O, 'h', { type: 'ask', id: 'p3' });
    run(O, 'p3', { type: 'ask', id: 'p4' });
    O.R.outsider = 'p2';
    for (const k of ['outs', 'caught', 'lead', 'deal', 'asked']) delete O.R[k];
    delete O.dealt;
    normalizeState(O);
    assert.deepEqual(O.R.outs, ['p2']);
    assert.ok(!Object.hasOwn(O.R, 'outsider'));
    assert.deepEqual([O.R.caught, O.R.lead, O.R.deal, O.dealt], [[], null, 0, 0]);
    assert.deepEqual(O.R.asked, { p3: 1, p4: 1 }, 'counted from the questions so far');
    assert.equal(viewFor(O, 'p2', T0).card.outside, true);
    run(O, 'p2', { type: 'guess', place: O.R.place });
    assert.equal(O.R.end, 'named');
    run(O, 'h', { type: 'next' });
    assert.equal(O.R.deal, 1);
    // … and one saved during a caught outsider's last guess, with a finished round from before
    const L = started(3);
    expire(L, L.ends);
    for (const [from, to] of [['h', 'p2'], ['p3', 'p2'], ['p2', 'h']]) run(L, from, { type: 'suspect', id: to });
    assert.equal(L.phase, 'last');
    L.R.outsider = 'p2';
    for (const k of ['outs', 'caught', 'lead']) delete L.R[k];
    L.history = [{ r: 1, place: 'bakery', outsider: 'p3', name: 'Sam', end: 'named', by: null, target: null, guess: 'bakery', winner: 'outsider', left: 0 }];
    normalizeState(L);
    assert.deepEqual(L.R.caught, ['p2']);
    assert.deepEqual([L.history[0].others, L.history[0].caught], [[], []]);
    assert.equal(run(L, 'p2', { type: 'guess', place: L.R.place }), null);
    assert.equal(L.R.end, 'stolen');
  });

  test('the host hands the game to someone online', () => {
    const S = started(4);
    S.players.p3.online = false;
    assert.match(run(S, 'h', { type: 'handoff', id: 'p3' }), /offline/);
    assert.match(run(S, 'p2', { type: 'handoff', id: 'p4' }), /Only the host/);
    assert.equal(run(S, 'h', { type: 'handoff', id: 'p4' }), null);
    assert.equal(S.host, 'p4');
  });

  test('nonsense is refused without breaking anything', () => {
    const S = started(4);
    for (const a of [null, {}, { type: 'nope' }, { type: '__proto__' }, { type: 'ask', id: { x: 1 } }, { type: 'guess', place: ['a'] }, { type: 'seat', play: 'yes' }]) {
      assert.equal(typeof act(S, 'p3', /** @type {any} */ (a), { now: T0 }), 'string');
    }
    assert.match(act(S, 'nobody', { type: 'chat', text: 'x' }), /not in this room/);
  });
});
