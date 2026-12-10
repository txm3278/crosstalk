// Plays random games of Whereabouts, with players dropping out, joining mid-round,
// switching between playing and watching, running out clocks and sending nonsense.
// After every step it checks each player's view, by asking what the view would
// have been had the secret been different:
//   - nobody but the outsider can tell who the outsider is (until a vote catches
//     them or the round ends): the view is the same with someone else as outsider;
//   - the outsider and people watching can't tell the place: the view is the same
//     with another place from the list, and other roles;
//   - nobody sees anyone else's role, nor anyone else's vote before it's counted;
//   - no secret token, and nothing of S.secrets, is ever sent.
// It also checks that every field is one the screen knows how to clean, that every
// screen draws, that during a round the outsider's panel and card carry the same
// classes as everyone else's (so nothing coloured gives them away across a table),
// and that the buttons a screen offers send something the host accepts.
// Seeded, so a failure can be replayed. Run with: node --test
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { page } from '../../common/testing/dom-stub.js';
import { seeded, pick, stringsIn, kindsIn, shapeProblems, focusClashes } from '../../common/testing/random.js';
import { act, viewFor, newGame, addPlayer, expire, LIVE, MINUTE_CHOICES, ROUND_CHOICES } from '../js/rules.js';
import { PACKS } from '../js/places.js';
import { state, render, cleanView, VIEW_SHAPE } from '../js/ui.js';
import { MARKS } from '../../common/profile.js';

const GAMES = 8;
const STEPS = 500;

/** Nonsense a doctored page might send. */
function junk(rng) {
  const values = [null, 0, -1, 5, 99, 'x', 'h', '__proto__', [], ['town'], {}, true, false, 1e9, 'bakery'];
  const types = ['seat', 'settings', 'start', 'again', 'ask', 'take', 'nudge', 'pass', 'accuse', 'vote', 'suspect', 'guess', 'clock', 'calloff', 'next', 'kick', 'handoff',
    'chat', 'reset', 'clearStats', 'nope'];
  const v = () => pick(rng, values);
  return { type: pick(rng, types), play: v(), packs: v(), minutes: v(), rounds: v(), withRoles: v(), id: v(), yes: v(), place: v(), pause: v(), text: v() };
}

/** A secret token for a player, as net.js keeps them in S.secrets. */
const token = (id) => `Tok${id}Secret99`;

/** Plays random games in one room, calling check(S, now, step) after every step. */
function play(rng, check) {
  let now = 1_000_000;
  const S = newGame('ABCDE', 'h');
  S.secrets = {};
  const join = (id, name) => {
    addPlayer(S, id, name);
    S.secrets[token(id)] = id;
    if (rng() < 0.6) S.players[id].mark = pick(rng, MARKS);
  };
  ['h', 'p2', 'p3', 'p4', 'p5', 'w'].forEach((id, i) => join(id, 'Nm' + i));
  let made = 0;
  const say = (tag) => `${tag}${++made}q`; // something a player types
  const run = (id, a) => act(S, id, a, { now });
  run('w', { type: 'seat', play: false });
  run('h', { type: 'settings', minutes: 3, rounds: 3 });
  let joiners = 0;
  for (let step = 0; step < STEPS; step++) {
    now += rng() < 0.03 ? 200000 : Math.floor(rng() * 6000); // now and then, long enough for the round's clock to run out
    if (S.deadline && now >= S.deadline) expire(S, now);
    const ids = Object.keys(S.players);
    const anyone = () => pick(rng, ids);
    const R = S.R;
    const r = rng();
    if (r < 0.04) {
      const p = S.players[pick(rng, ids.filter((id) => id !== S.host))];
      if (p?.online) {
        p.online = false;
        p.offlineAt = rng() < 0.3 ? 0 : now;
      } else if (p) {
        p.online = true;
        delete p.offlineAt;
      }
    } else if (r < 0.07) {
      run(anyone(), junk(rng));
    } else if (r < 0.1) {
      run(anyone(), { type: 'chat', text: say('ch') });
    } else if (r < 0.115 && joiners < 4) {
      join('j' + ++joiners, 'Jn' + joiners);
    } else if (r < 0.13) {
      run(anyone(), { type: 'seat', play: rng() < 0.7 });
    } else if (r < 0.135) {
      run(S.host, { type: 'kick', id: anyone() });
    } else if (r < 0.138) {
      run(S.host, { type: 'handoff', id: anyone() });
    } else if (S.phase === 'lobby') {
      const r2 = rng();
      if (r2 < 0.1) run(S.host, { type: 'settings', minutes: pick(rng, MINUTE_CHOICES.slice(0, 2)), rounds: pick(rng, ROUND_CHOICES.slice(0, 2)) });
      else if (r2 < 0.2) run(S.host, { type: 'settings', packs: Object.keys(PACKS).filter(() => rng() < 0.5), withRoles: rng() < 0.7 });
      else run(S.host, { type: 'start' });
    } else if (S.phase === 'play') {
      const r2 = rng();
      const player = () => pick(rng, R.ids);
      if (r2 < 0.5) run(R.q.to, { type: 'ask', id: player() });
      else if (r2 < 0.56) run(player(), { type: 'take' });
      else if (r2 < 0.6) run(anyone(), { type: 'nudge' });
      else if (r2 < 0.62) run(S.host, { type: 'pass' });
      else if (r2 < 0.72) run(player(), { type: 'accuse', id: rng() < 0.5 ? R.outsider : player() });
      else if (r2 < 0.78) run(R.outsider, { type: 'guess', place: rng() < 0.4 ? R.place : pick(rng, R.list) });
      else if (r2 < 0.83) run(S.host, { type: 'clock', pause: rng() < 0.5 });
      else if (r2 < 0.85) run(S.host, { type: 'calloff' });
      else run(player(), { type: 'chat', text: say('ch') });
    } else if (S.phase === 'accuse') {
      run(pick(rng, R.ids), { type: 'vote', yes: rng() < 0.75 });
    } else if (S.phase === 'final') {
      run(pick(rng, R.ids), { type: 'suspect', id: rng() < 0.6 ? R.outsider : pick(rng, R.ids) });
    } else if (S.phase === 'last') {
      if (rng() < 0.3) run(R.outsider, { type: 'guess', place: rng() < 0.5 ? R.place : pick(rng, R.list) });
    } else if (S.phase === 'reveal') {
      run(rng() < 0.5 ? S.host : pick(rng, R.ids), { type: 'next' });
    } else if (S.phase === 'over') {
      const r2 = rng();
      if (r2 < 0.5) run(S.host, { type: 'again' });
      else if (r2 < 0.7) run(S.host, { type: 'reset' });
      else if (r2 < 0.75) run(S.host, { type: 'clearStats' });
    }
    check(S, now, step);
  }
}

/** A copy of the game with someone else as the outsider: `w` takes the part, and the outsider gets w's role. */
function otherOutsider(S, w) {
  const C = structuredClone(S);
  const R = C.R;
  R.roles[R.outsider] = R.roles[w];
  delete R.roles[w];
  R.outsider = w;
  return C;
}

/** A copy of the game at another place from the list, everyone (or everyone but `keep`) with other roles. */
function otherPlace(S, keep = null) {
  const C = structuredClone(S);
  const R = C.R;
  R.place = R.list.find((p) => p !== S.R.place);
  for (const id of Object.keys(R.roles)) if (id !== keep) R.roles[id] = `zz${id}`;
  return C;
}

/** A copy of the game with everyone's vote but `id`'s turned around. */
function otherVotes(S, id) {
  const C = structuredClone(S);
  const R = C.R;
  if (C.phase === 'accuse') for (const v of Object.keys(R.vote.votes)) if (v !== id) R.vote.votes[v] = !R.vote.votes[v];
  if (C.phase === 'final') {
    for (const v of Object.keys(R.final.votes)) {
      if (v === id) continue;
      R.final.votes[v] = R.ids.find((x) => x !== v && x !== R.final.votes[v]) ?? R.final.votes[v];
    }
  }
  return C;
}

/** The buttons a screen offers, as the actions they send (see main.js): [action, what it is]. */
function offered(html, V) {
  const out = [];
  for (const [, type, id] of html.matchAll(/data-act="(ask|accuse|suspect)" data-id="([^"]+)"/g)) out.push([{ type, id }, `${type} ${id}`]);
  for (const [, i] of html.matchAll(/data-act="guess" data-i="(\d+)"/g)) out.push([{ type: 'guess', place: V.round.list[+i] }, `guess ${i}`]);
  for (const [, ok] of html.matchAll(/data-act="vote" data-ok="([01])"/g)) out.push([{ type: 'vote', yes: ok === '1' }, `vote ${ok}`]);
  for (const type of ['take', 'nudge', 'pass', 'calloff', 'play', 'watch']) if (html.includes(`data-act="${type}"`)) out.push([type === 'play' || type === 'watch' ? { type: 'seat', play: type === 'play' } : { type }, type]);
  return out;
}

describe('random games', () => {
  for (let g = 1; g <= GAMES; g++) {
    test(`game ${g}: nobody is sent a secret, and every view draws`, () => {
      const rng = seeded(g);
      const kinds = new Map();
      let rounds = 0, ended = 0;
      const random = Math.random;
      Math.random = rng; // the places and outsiders too, so the seed replays the same game
      try {
        play(rng, (S, now, step) => {
          if (S.phase === 'reveal') rounds++;
          if (S.phase === 'over') ended++;
          const R = S.R;
          const isLive = LIVE.includes(S.phase);
          const looks = new Map(); // during a round: each player in it → the classes on their panel and card
          for (const id of Object.keys(S.players)) {
            const v = viewFor(S, id, now);
            const where = `seed ${g}, step ${step}, ${id} in phase ${S.phase}`;
            const json = JSON.stringify(v);
            assert.ok(!json.includes('"secrets"') && !json.includes('Secret99'), `${where}: sent a secret token`);
            for (const [key, s] of stringsIn(v)) assert.ok(!/^Tok.*Secret99$/.test(s), `${where}: sent a token under ${key}`);
            if (isLive) {
              const inIt = R.ids.includes(id);
              const outsider = R.outsider === id;
              // who the outsider is: the same view with anyone else in the part (until a vote catches them)
              if (!outsider && S.phase !== 'last') {
                const w = R.ids.find((x) => x !== id && x !== R.outsider);
                if (w) assert.deepEqual(viewFor(otherOutsider(S, w), id, now), v, `${where}: could tell who the outsider is`);
              }
              // the place: the outsider and people watching see the same view at another place
              if (outsider || !inIt) assert.deepEqual(viewFor(otherPlace(S), id, now), v, `${where}: could tell the place`);
              // everyone else's roles
              if (inIt && !outsider) {
                const C = structuredClone(S);
                for (const x of Object.keys(C.R.roles)) if (x !== id) C.R.roles[x] = `yy${x}`;
                assert.deepEqual(viewFor(C, id, now), v, `${where}: could see someone else’s role`);
                assert.equal(v.card.place, R.place);
              }
              if (outsider) assert.deepEqual(v.card, { outside: true, place: null, role: null });
              if (!inIt) assert.equal(v.card, null, `${where}: someone watching has no card`);
              // votes: nobody else's until they're counted
              if (S.phase === 'accuse' || S.phase === 'final') assert.deepEqual(viewFor(otherVotes(S, id), id, now), v, `${where}: could see someone else’s vote`);
            } else assert.equal(v.card, null);
            kindsIn(v, VIEW_SHAPE.maps, kinds);
            if (step % 3 === 0) {
              for (const key of Object.keys(state.local)) delete state.local[key];
              state.view = cleanView(JSON.parse(json));
              state.viewAt = Date.now();
              assert.doesNotThrow(render, `${where}: the screen broke`);
              const html = page();
              assert.ok(html.length > 0);
              assert.deepEqual(focusClashes(html), [], `${where}: two controls focus can’t tell apart`);
              // every button the screen offers sends something the host accepts
              for (const [a, what] of offered(html, state.view)) assert.equal(act(structuredClone(S), id, a, { now }), null, `${where}: the ${what} button`);
              if (isLive && R.ids.includes(id)) {
                looks.set(id, `${html.match(/<section class="(panel[^"]*)"/)?.[1]} / ${html.match(/<section class="(tag[^"]*)"/)?.[1]}`);
              }
            }
          }
          // the outsider's screen looks like everyone else's in the round (the words aside)
          if (looks.has(R?.outsider)) {
            for (const [id, look] of looks) assert.equal(look, looks.get(R.outsider), `seed ${g}, step ${step}, phase ${S.phase}: ${id}’s panel or card differs from the outsider’s`);
          }
        });
      } finally {
        Math.random = random;
      }
      assert.deepEqual(shapeProblems(kinds, VIEW_SHAPE), [], 'view fields VIEW_SHAPE in ui.js doesn’t cover');
      assert.ok(rounds > 0 && ended > 0, `rounds were played (${rounds}) and a game ended (${ended})`);
      for (const k of ['vote', 'accusations', 'suspects', 'result', 'winners', 'card']) {
        assert.ok([...(kinds.get(k) || [])].some((x) => x !== 'null'), `the random games reached a view with ${k}`);
      }
    });
  }
  test('across the seeds, a caught outsider got a last guess', () => {
    // (checked here rather than in every game: it needs the vote to land on the outsider alone)
    let seen = false;
    const random = Math.random;
    try {
      for (let g = 1; g <= GAMES && !seen; g++) {
        const rng = seeded(g);
        Math.random = rng;
        play(rng, (S) => {
          seen ||= S.phase === 'last';
        });
      }
    } finally {
      Math.random = random;
    }
    assert.ok(seen);
  });
});
