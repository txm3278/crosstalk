// Tests for Whereabouts' rules (rules.js) and its places (places.js). Run with: node --test
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  newGame, addPlayer, act, viewFor, expire, normalizeState, shiftClock, removable, lineUp, placePool, useSavedSettings, nextAsker,
  MAX_SEATS, MIN_SEATS, MIN_LIST, POINTS, VOTE_SECS, FINAL_SECS, LAST_SECS, TAKEOVER_AFTER, NUDGE_AFTER, NUDGE_EVERY, PASS_AFTER, NEXT_AFTER, STATE_VERSION,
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

/** Makes `id` the round's outsider (the one before takes their role), so a test knows who it is. */
function outsiderIs(S, id) {
  const R = S.R;
  if (R.outsider === id) return;
  R.roles[R.outsider] = R.roles[id];
  delete R.roles[id];
  R.outsider = id;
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

  test('the host’s settings: packs, minutes, rounds and roles, with anything else refused', () => {
    const S = room(3);
    assert.equal(run(S, 'h', { type: 'settings', packs: ['tall'], minutes: 5, rounds: 3, withRoles: false }), null);
    assert.deepEqual(S.settings, { packs: ['tall'], minutes: 5, rounds: 3, withRoles: false });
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
    const S = useSavedSettings(newGame('ABCDE', 'h'), { packs: ['work', 'gone'], minutes: 10, rounds: 42, withRoles: false });
    assert.deepEqual(S.settings, { packs: ['work'], minutes: 10, rounds: 5, withRoles: false });
    assert.deepEqual(useSavedSettings(newGame('ABCDE', 'h'), null).settings.packs, DEFAULT_PACKS);
  });
});

describe('dealing a round', () => {
  test('one outsider; everyone else gets the place and a role; a random player asks first', () => {
    const S = room(5);
    run(S, 'h', { type: 'start' });
    const R = S.R;
    assert.equal(R.ids.length, 5);
    assert.ok(R.ids.includes(R.outsider));
    assert.deepEqual(Object.keys(R.roles).sort(), R.ids.filter((id) => id !== R.outsider).sort());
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
    const someone = S.R.ids.find((id) => id !== S.R.outsider);
    assert.deepEqual(viewFor(S, someone, T0).card, { outside: false, place: S.R.place, role: null });
  });

  test('a place doesn’t come up again tonight until the list runs short', () => {
    const S = room(3);
    run(S, 'h', { type: 'settings', packs: ['town'], rounds: 10 });
    const pool = placePool(S.settings).length;
    run(S, 'h', { type: 'start' });
    const seen = [S.R.place];
    for (let i = 0; i < pool - MIN_LIST; i++) {
      run(S, S.R.outsider, { type: 'guess', place: S.R.place });
      S.round = 1; // keep the game going
      assert.equal(run(S, 'h', { type: 'next' }), null);
      assert.ok(!seen.includes(S.R.place), `${S.R.place} came up twice`);
      seen.push(S.R.place);
      assert.equal(S.R.list.length, pool - seen.length + 1);
    }
    const last = S.R.place;
    run(S, S.R.outsider, { type: 'guess', place: S.R.place });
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
  });

  test('the host can pass the turn of an asker who has held it 90 seconds to the next player online', () => {
    const S = started(5, { first: 'p3' });
    assert.match(run(S, 'h', { type: 'pass' }, T0 + PASS_AFTER - 1000), /Give Sam a little longer/);
    assert.match(run(S, 'p4', { type: 'pass' }, T0 + PASS_AFTER), /Only the host/);
    assert.equal(viewFor(S, 'p4', T0 + 1000).round.passIn, PASS_AFTER - 1000);
    S.players.p4.online = false;
    assert.equal(nextAsker(S), 'p5', 'someone offline is skipped');
    assert.equal(run(S, 'h', { type: 'pass' }, T0 + PASS_AFTER), null);
    assert.deepEqual(S.R.q, { from: 'p3', to: 'p5', at: T0 + PASS_AFTER });
    assert.equal(S.R.nudge.n, 0);
    assert.match(run(S, 'h', { type: 'pass' }, T0 + PASS_AFTER + 1000), /a little longer/, 'the new asker gets their own time');
    run(S, 'p5', { type: 'ask', id: 'h' }, T0 + PASS_AFTER + 1000);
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
    assert.deepEqual(S.R.accusations, [{ by: 'h', target: 'p3', yes: ['h', 'p2'], no: ['p4'], none: [], passed: false }]);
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
    assert.equal(viewFor(S, 'p4', T0).round.caught, 'p2');
    assert.equal(viewFor(S, 'p4', T0).round.suspects.length, 4);
    assert.match(run(S, 'h', { type: 'guess', place: S.R.place }), /Only the outsider/);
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
    assert.match(run(S, 'h', { type: 'calloff' }, at), /ends with their last guess/);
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
    run(S, 'h', { type: 'next' });
    assert.equal(S.round, 1);
    assert.equal(S.phase, 'play');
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
    for (const id of ['h', 'p2', 'p3', 'w']) {
      const json = JSON.stringify(viewFor(S, id, T0));
      assert.ok(!json.includes('"secrets"'));
      assert.ok(!json.includes('"outsider"'), `${id} isn’t told who the outsider is`);
      assert.ok(!json.includes('"roles"'));
      for (const pid of ['p3', 'p4']) if (pid !== id) assert.ok(!json.includes(JSON.stringify(S.R.roles[pid])) || S.R.roles[pid] === S.R.roles[id], `${id} sees ${pid}’s role`);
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
