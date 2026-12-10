// Plays random games of Whereabouts, with players dropping out, joining mid-round,
// switching between playing and watching, running out clocks and sending nonsense,
// some with one outsider a round and some, in bigger rooms, with two.
// After every step it checks each player's view, by asking what the view would
// have been had the secret been different:
//   - nobody can tell who an outsider is (until a vote catches them or the round
//     ends), not even the other outsider: the view is the same with someone else in
//     that outsider's part;
//   - outsiders and people watching can't tell the place: the view is the same
//     with another place from the list, and other roles;
//   - nobody sees anyone else's role, nor anyone else's vote before it's counted;
//   - nobody's notes can be shown while a round is on, and no view has any then;
//   - no secret token, and nothing of S.secrets, is ever sent.
// It also checks that every field is one the screen knows how to clean, that every
// screen draws, that during a round an outsider's panel, card, list of places and
// players card carry the same classes as everyone else's (so nothing gives them
// away across a table), that only players in the round have a question count by
// their name, and that the buttons a screen offers send something the host accepts
// (showing your notes on a round's result too, with notes made up for the tab).
// Seeded, so a failure can be replayed. Run with: node --test
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { page } from '../../common/testing/dom-stub.js';
import { seeded, pick, stringsIn, kindsIn, shapeProblems, focusClashes } from '../../common/testing/random.js';
import { act, viewFor, newGame, addPlayer, expire, LIVE, MINUTE_CHOICES, ROUND_CHOICES, PAIR_FROM } from '../js/rules.js';
import { PACKS } from '../js/places.js';
import { state, render, cleanView, VIEW_SHAPE } from '../js/ui.js';
import { notesKey, sharedNotes } from '../js/notes.js';
import { MARKS } from '../../common/profile.js';

const GAMES = 8; // with one outsider a round
const PAIR_GAMES = 4; // in a bigger room, with the setting for two
const STEPS = 500;

/** Nonsense a doctored page might send. */
function junk(rng) {
  const values = [null, 0, -1, 5, 99, 'x', 'h', '__proto__', [], ['town'], {}, true, false, 1e9, 'bakery'];
  const types = ['seat', 'settings', 'start', 'again', 'ask', 'take', 'nudge', 'pass', 'accuse', 'vote', 'suspect', 'guess', 'clock', 'calloff', 'next', 'kick', 'handoff',
    'chat', 'reset', 'clearStats', 'nope'];
  const v = () => pick(rng, values);
  return { type: pick(rng, types), play: v(), packs: v(), minutes: v(), rounds: v(), withRoles: v(), outsiders: v(), id: v(), yes: v(), place: v(), pause: v(), text: v() };
}

/** A secret token for a player, as net.js keeps them in S.secrets. */
const token = (id) => `Tok${id}Secret99`;

/** Some of a list, each item with chance `p`. */
const some = (rng, list, p = 0.2) => list.filter(() => rng() < p);

/**
 * Someone tries to show their notes on the round (the share action): made-up notes they could have
 * made, or now and then nonsense. The host must refuse them unless the round's result is up, they
 * played it, and they haven't shown any yet (only the first counts, and then stays as it was); then it
 * must take any they could have made.
 */
function tryShare(S, rng, now) {
  const by = pick(rng, Object.keys(S.players));
  const R = S.R;
  const before = R && Object.hasOwn(R.shared, by) ? structuredClone(R.shared[by]) : null;
  const list = R ? R.list : ['bakery', 'ferry'];
  const others = (R ? R.ids : Object.keys(S.players)).filter((x) => x !== by);
  const ruledOut = some(rng, list);
  const suspect = some(rng, others, 0.4);
  const notes = { ruledOut, maybe: some(rng, list.filter((p) => !ruledOut.includes(p))), suspect, trust: some(rng, others.filter((x) => !suspect.includes(x)), 0.4) };
  const nonsense = rng() < 0.25;
  if (nonsense) notes[pick(rng, ['ruledOut', 'maybe', 'suspect', 'trust'])] = pick(rng, [['nowhere'], [by], 'x', {}, [7], [...list, ...list], [list[0], list[0]], [...others, by]]);
  const said = act(S, by, { type: 'share', ...notes }, { now });
  const where = `${by} showing notes in phase ${S.phase}`;
  if (S.phase !== 'reveal' || !R.ids.includes(by) || nonsense || before) assert.equal(typeof said, 'string', `${where}: should be refused`);
  else if (Object.values(notes).some((x) => x.length)) assert.equal(said, null, `${where}: should be taken`);
  if (before) assert.deepEqual(R.shared[by], before, `${where}: notes already shown were changed`);
}

/**
 * Plays random games in one room, calling check(S, now, step) after every step. With `pair`, a room of
 * nine players and the setting for two outsiders, so most rounds have two (and some, with people
 * gone, one). With `side`, a second stream of random numbers, now and then someone tries to show their
 * notes (tryShare): a stream of its own, so each seed still plays the same game.
 */
function play(rng, check, { pair = false, side = null } = {}) {
  let now = 1_000_000;
  const S = newGame('ABCDE', 'h');
  S.secrets = {};
  const join = (id, name) => {
    addPlayer(S, id, name);
    S.secrets[token(id)] = id;
    if (rng() < 0.6) S.players[id].mark = pick(rng, MARKS);
  };
  const first = pair ? ['h', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9'] : ['h', 'p2', 'p3', 'p4', 'p5'];
  [...first, 'w'].forEach((id, i) => join(id, 'Nm' + i));
  let made = 0;
  const say = (tag) => `${tag}${++made}q`; // something a player types
  const run = (id, a) => act(S, id, a, { now });
  run('w', { type: 'seat', play: false });
  run('h', { type: 'settings', minutes: 3, rounds: 3, outsiders: pair ? 2 : 1 });
  let joiners = 0;
  for (let step = 0; step < STEPS; step++) {
    now += rng() < 0.03 ? 200000 : Math.floor(rng() * 6000); // now and then, long enough for the round's clock to run out
    if (S.deadline && now >= S.deadline) expire(S, now);
    const ids = Object.keys(S.players);
    const anyone = () => pick(rng, ids);
    const R = S.R;
    // one of a list of outsiders: with just one, no random number is used, so one-outsider seeds play as they always have
    const one = (list) => (list.length > 1 ? pick(rng, list) : list[0]);
    const anOutsider = () => one(R.outs);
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
      else if (r2 < 0.2) run(S.host, { type: 'settings', packs: Object.keys(PACKS).filter(() => rng() < 0.5), withRoles: rng() < 0.7, outsiders: pair ? 2 : 1 });
      else run(S.host, { type: 'start' });
    } else if (S.phase === 'play') {
      const r2 = rng();
      const player = () => pick(rng, R.ids);
      if (r2 < 0.5) run(R.q.to, { type: 'ask', id: player() });
      else if (r2 < 0.56) run(player(), { type: 'take' });
      else if (r2 < 0.6) run(anyone(), { type: 'nudge' });
      else if (r2 < 0.62) run(S.host, { type: 'pass' });
      else if (r2 < 0.72) run(player(), { type: 'accuse', id: rng() < 0.5 ? anOutsider() : player() });
      else if (r2 < 0.78) run(anOutsider(), { type: 'guess', place: rng() < 0.4 ? R.place : pick(rng, R.list) });
      else if (r2 < 0.83) run(S.host, { type: 'clock', pause: rng() < 0.5 });
      else if (r2 < 0.85) run(S.host, { type: 'calloff' });
      else run(player(), { type: 'chat', text: say('ch') });
    } else if (S.phase === 'accuse') {
      run(pick(rng, R.ids), { type: 'vote', yes: rng() < 0.75 });
    } else if (S.phase === 'final') {
      run(pick(rng, R.ids), { type: 'suspect', id: rng() < 0.6 ? anOutsider() : pick(rng, R.ids) });
    } else if (S.phase === 'last') {
      // a caught outsider guesses; now and then the other, still hidden, tries to (and is refused)
      if (rng() < 0.3) run(R.outs.length > 1 && rng() < 0.2 ? anOutsider() : one(R.caught), { type: 'guess', place: rng() < 0.5 ? R.place : pick(rng, R.list) });
    } else if (S.phase === 'reveal') {
      run(rng() < 0.5 ? S.host : pick(rng, R.ids), { type: 'next' });
    } else if (S.phase === 'over') {
      const r2 = rng();
      if (r2 < 0.5) run(S.host, { type: 'again' });
      else if (r2 < 0.7) run(S.host, { type: 'reset' });
      else if (r2 < 0.75) run(S.host, { type: 'clearStats' });
    }
    if (side && side() < (S.phase === 'reveal' ? 0.5 : 0.08)) tryShare(S, side, now);
    check(S, now, step);
  }
}

/** A copy of the game with someone else in outsider `o`'s part: `w` takes it, and `o` gets w's role. */
function otherOutsider(S, o, w) {
  const C = structuredClone(S);
  const R = C.R;
  R.roles[o] = R.roles[w];
  delete R.roles[w];
  R.outs = R.outs.map((x) => (x === o ? w : x));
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
  // showing your notes sends the ones this tab kept (main.js)
  if (html.includes('data-act="share"')) out.push([{ type: 'share', ...sharedNotes(state.local, V) }, 'share']);
  return out;
}

/**
 * What a screen in a round looks like at a glance: the classes on its panel, its card, and its list of
 * places and each place on it, and those in its players card, leaving out words only screen readers hear.
 * In the players card, everyone's own row differs from the rest (their own symbol is a button, and others'
 * names are buttons to mark them), and the host's has buttons to make someone else host: so its classes
 * are counted, not listed in order, and those are left out.
 */
function lookOf(html) {
  const list = html.match(/<(details|section) class="placelist[^]*?<\/\1>/)?.[0] || '';
  const classes = (part) => [...part.matchAll(/class="([^"]*)"/g)].map((m) => m[1]).filter((c) => c !== 'sr').join(' ');
  const places = [...list.matchAll(/<ul class="places">[^]*?<\/ul>/g)].map(([ul]) => classes(ul)).join(' | ');
  const card = html.match(/<section class="card"><h3 class="ct">Players[^]*?<\/section>/)?.[0] || '';
  const people = [...card.matchAll(/class="([^"]*)"/g)].map((m) => m[1]).filter((c) => !['sr', 'mark', 'markbtn', 'acts', 'x'].includes(c)).sort().join(' ');
  return `${html.match(/<section class="(panel[^"]*)"/)?.[1]} / ${html.match(/<section class="(tag[^"]*)"/)?.[1]} / ${list.match(/class="(placelist[^"]*)"/)?.[1]} / ${places} / ${people}`;
}

/** Made-up notes for player `id`'s tab, kept under the round in view (notes.js), as if they'd marked these. */
function makeNotes(V, id, rng) {
  const marks = Object.create(null);
  const people = Object.create(null);
  for (const p of some(rng, V.round.list, 0.15)) marks[p] = pick(rng, ['out', 'maybe']);
  for (const other of some(rng, V.round.ids.filter((x) => x !== id), 0.3)) people[other] = pick(rng, ['suspect', 'trust']);
  state.local.notes = { key: notesKey(V), marks, people };
}

/** Plays seed `g`'s games, checking every view after every step (see the top of this file). Returns what it saw. */
function checkGames(g, pair) {
  const rng = seeded(g);
  const side = seeded(g + 1000); // for showing notes (see play)
  const notesRng = seeded(g + 2000); // for the notes a tab makes up before it's drawn
  const kinds = new Map();
  const seen = { rounds: 0, ended: 0, pairs: 0, lastOne: false, lastBoth: false };
  const random = Math.random;
  Math.random = rng; // the places and outsiders too, so the seed replays the same game
  try {
    play(rng, (S, now, step) => {
      if (S.phase === 'reveal') seen.rounds++;
      if (S.phase === 'over') seen.ended++;
      const R = S.R;
      const isLive = LIVE.includes(S.phase);
      if (isLive) {
        const want = S.settings.outsiders === 2 && R.ids.length >= PAIR_FROM ? 2 : 1;
        assert.equal(R.outs.length, want, `seed ${g}, step ${step}: ${want} outsiders for ${R.ids.length} players`);
        assert.equal(new Set(R.outs).size, R.outs.length);
        if (R.outs.length > 1 && S.phase === 'play') seen.pairs++;
        if (S.phase === 'last' && R.outs.length > 1) {
          if (R.caught.length === 1) seen.lastOne = true;
          else seen.lastBoth = true;
        }
      }
      const looks = new Map(); // during a round: each player in it → how their screen looks at a glance
      for (const id of Object.keys(S.players)) {
        const v = viewFor(S, id, now);
        const where = `seed ${g}, step ${step}, ${id} in phase ${S.phase}`;
        const json = JSON.stringify(v);
        assert.ok(!json.includes('"secrets"') && !json.includes('Secret99'), `${where}: sent a secret token`);
        for (const [key, s] of stringsIn(v)) assert.ok(!/^Tok.*Secret99$/.test(s), `${where}: sent a token under ${key}`);
        if (isLive) {
          const inIt = R.ids.includes(id);
          const outsider = R.outs.includes(id);
          // who the outsiders are: the same view with anyone else in an outsider's part, until a vote
          // catches them. For everyone, the other outsider too: neither knows who the other is.
          for (const o of R.outs) {
            if (o === id || R.caught.includes(o)) continue;
            const w = R.ids.find((x) => x !== id && !R.outs.includes(x));
            if (w) assert.deepEqual(viewFor(otherOutsider(S, o, w), id, now), v, `${where}: could tell ${o} is an outsider`);
          }
          // the place: outsiders and people watching see the same view at another place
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
          // notes: nobody's, nor that anyone has any, until the round is over
          assert.equal(v.round.shared, null, `${where}: notes shown during the round`);
          assert.deepEqual(R.shared, {}, `${where}: notes taken during the round`);
        } else assert.equal(v.card, null);
        kindsIn(v, VIEW_SHAPE.maps, kinds);
        if (step % 3 === 0) {
          for (const key of Object.keys(state.local)) delete state.local[key];
          state.view = cleanView(JSON.parse(json));
          state.viewAt = Date.now();
          // on a round's result, a player in it may have made notes, which they can show
          if (S.phase === 'reveal' && R.ids.includes(id) && notesRng() < 0.6) makeNotes(state.view, id, notesRng);
          assert.doesNotThrow(render, `${where}: the screen broke`);
          const html = page();
          assert.ok(html.length > 0);
          assert.deepEqual(focusClashes(html), [], `${where}: two controls focus can’t tell apart`);
          // every button the screen offers sends something the host accepts
          for (const [a, what] of offered(html, state.view)) assert.equal(act(structuredClone(S), id, a, { now }), null, `${where}: the ${what} button`);
          // a player's marks on the list, and on other players, are their own (notes.js), and nobody made any here
          assert.doesNotMatch(html, /class="pl (out|maybe)|class="pm /, `${where}: a mark nobody made`);
          // in the players card, how many questions each has had: only for those in the round (and still in the room)
          const counts = (html.match(/<em class="qn"/g) || []).length;
          assert.equal(counts, isLive ? R.ids.filter((x) => S.players[x]).length : 0, `${where}: a question count for someone not in the round`);
          if (isLive && R.ids.includes(id)) looks.set(id, lookOf(html));
        }
      }
      // an outsider's screen looks like everyone else's in the round (the words aside)
      for (const o of R?.outs || []) {
        if (!looks.has(o)) continue;
        for (const [id, look] of looks) assert.equal(look, looks.get(o), `seed ${g}, step ${step}, phase ${S.phase}: ${id}’s screen looks different from outsider ${o}’s`);
      }
    }, { pair, side });
  } finally {
    Math.random = random;
  }
  assert.deepEqual(shapeProblems(kinds, VIEW_SHAPE), [], 'view fields VIEW_SHAPE in ui.js doesn’t cover');
  assert.ok(seen.rounds > 0 && seen.ended > 0, `rounds were played (${seen.rounds}) and a game ended (${seen.ended})`);
  for (const k of ['vote', 'accusations', 'suspects', 'shared', 'result', 'winners', 'card', ...(pair ? ['others'] : [])]) {
    assert.ok([...(kinds.get(k) || [])].some((x) => x !== 'null'), `the random games reached a view with ${k}`);
  }
  return seen;
}

describe('random games', () => {
  for (let g = 1; g <= GAMES; g++) {
    test(`game ${g}: nobody is sent a secret, and every view draws`, () => {
      checkGames(g, false);
    });
  }
  const pairs = [];
  for (let g = GAMES + 1; g <= GAMES + PAIR_GAMES; g++) {
    test(`game ${g}, two outsiders: nobody is sent a secret, nor who the other outsider is, and every view draws`, () => {
      const seen = checkGames(g, true);
      assert.ok(seen.pairs > 0, 'rounds with two outsiders were played');
      pairs.push(seen);
    });
  }
  test('across the seeds with two outsiders, the vote caught one while the other stayed hidden, and caught both', () => {
    // (checked across them: it needs the vote to land on one outsider alone, or on both tied)
    assert.equal(pairs.length, PAIR_GAMES);
    assert.ok(pairs.some((x) => x.lastOne), 'one caught, the other hidden through the last guess');
    assert.ok(pairs.some((x) => x.lastBoth), 'both caught');
  });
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
