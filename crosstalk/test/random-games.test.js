// Plays random games of Crosstalk, with players dropping out, joining mid-game,
// stepping away (and coming back by joining in), looking at something else long enough to be marked away
// (and back as they look again), passing the encryptor role, running out the clock and sending
// nonsense, while people watching guess the codes, captains pick teams in the
// waiting room, and after each game the teams name each other's words and
// everyone votes for the best clue.
// After every step it checks each player's view: nobody sees the other team's
// words (after a game, until their own team has had its go at naming them),
// either team's code before the reveal unless they wrote the clues, the other
// team's chat, notes, picks or tiebreak answers, or who set each number before
// the game is over, or when anyone's page went out of sight; every field is one the
// screen knows how to clean; and the screen draws without an error.
// Seeded, so a failure can be replayed. Run with: node --test
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { page } from '../../common/testing/dom-stub.js';
import { seeded, pick, stringsIn, kindsIn, shapeProblems, focusClashes } from '../../common/testing/random.js';
import { act, viewFor, newGame, addPlayer, expire, members, TEAMS, OPP, ROUND_CHOICES, TIMER_CHOICES, CLOCK_FROM, STAKES_CHOICES } from '../js/rules.js';
import { state, render, cleanView, VIEW_SHAPE, guessKey } from '../js/ui.js';

const GAMES = 8;
const STEPS = 500;

/** Nonsense a doctored page might send. */
function junk(rng) {
  const values = [null, 0, -1, 5, 99, 'x', 'A', '__proto__', [], [1, 2, 3], {}, true, 1e9];
  const types = ['clues', 'pick', 'lock', 'unlock', 'next', 'tb', 'notes', 'team', 'letin', 'kick', 'pass', 'takeover', 'start', 'reset', 'settings', 'rounds', 'shuffle', 'chat', 'handoff',
    'again', 'clock', 'nudge', 'encryptor', 'seer', 'tbunlock', 'tbsettle', 'predict', 'vote', 'progress', 'name', 'away', 'captains', 'choose', 'showwords', 'nope'];
  const v = () => pick(rng, values);
  return { type: pick(rng, types), clues: v(), k: v(), i: v(), v: v(), words: v(), text: v(), team: v(), id: v(), ok: v(), n: v(), timer: v(), ch: v(),
    ready: v(), force: v(), shuffle: v(), pause: v(), add: v(), clockFrom: v(), stakes: v(), clue: v(), skip: v(), away: v(), a: v(), b: v(), stop: v() };
}

/**
 * Plays random games in one room, calling check(S, now, step) after every step. `looks` decides when pages go
 * out of sight and come back: a sequence of its own, so the games play out much as they did before it.
 */
function play(rng, check, looks) {
  let now = 1_000_000;
  const S = newGame('ABCDE', 'h');
  ['h', 'p2', 'p3', 'p4', 'p5', 'w'].forEach((id, i) => addPlayer(S, id, 'Nm' + i));
  let made = 0;
  const say = (tag) => `${tag}${++made}q`; // something a player types: never one of the words
  const run = (id, a) => act(S, id, a, { now });
  run('w', { type: 'team', team: null });
  let joiners = 0;
  for (let step = 0; step < STEPS; step++) {
    now += Math.floor(rng() * 5000);
    expire(S, now);
    const ids = Object.keys(S.players);
    const anyone = () => pick(rng, ids);
    if (looks() < 0.04) {
      // a page goes out of sight (another app in front), or comes back, as net.js marks it; out of sight for two
      // minutes, the game marks them away as a round starts, and they're back as they look again
      const looker = pick(looks, ids.filter((id) => S.players[id].online));
      if (looker && S.players[looker].elsewhere && looks() < 0.4) delete S.players[looker].elsewhere;
      else if (looker) S.players[looker].elsewhere = true;
    }
    const r = rng();
    if (r < 0.04) {
      const gone = pick(rng, ids.filter((id) => id !== S.host));
      const p = S.players[gone];
      if (p?.online) {
        p.online = false;
        delete p.elsewhere; // as net.js does: an offline page says nothing about being in sight
        p.offlineAt = rng() < 0.3 ? 0 : now;
        // someone who clicks Leave in the waiting room is dropped by the network code, with no action
        if (p.offlineAt === 0 && S.phase === 'lobby' && rng() < 0.5) delete S.players[gone];
      } else if (p) {
        p.online = true;
        delete p.offlineAt;
      }
    } else if (r < 0.07) {
      run(anyone(), junk(rng));
    } else if (r < 0.12) {
      run(anyone(), { type: 'chat', ch: rng() < 0.5 ? 'team' : 'room', text: say('ch') });
    } else if (r < 0.15) {
      run(anyone(), { type: 'notes', i: Math.floor(rng() * 4), text: say('nt') });
    } else if (r < 0.17 && joiners < 3) {
      addPlayer(S, 'j' + ++joiners, 'Jn' + joiners);
    } else if (r < 0.19) {
      const watcher = pick(rng, ids.filter((id) => S.players[id].team === null));
      if (watcher) {
        run(watcher, { type: 'team', team: pick(rng, TEAMS) });
        if (rng() < 0.7) run(S.host, { type: 'letin', id: watcher, ok: rng() < 0.6 });
      }
    } else if (r < 0.195) {
      run(S.host, { type: 'kick', id: anyone() });
    } else if (r < 0.205) {
      run(anyone(), { type: 'away', away: rng() < 0.4 }); // be right back, and back
    } else if (r < 0.26 && (S.phase === 'clue' || S.phase === 'guess')) {
      // the host's clock buttons, and nudges
      const r2 = rng();
      if (r2 < 0.6) run(S.host, { type: 'clock', ...pick(rng, [{ pause: true }, { pause: false }, { add: true }]) });
      else run(anyone(), { type: 'nudge', team: pick(rng, TEAMS) });
    } else if (r < 0.27 && S.phase === 'clue') {
      run(S.host, { type: 'encryptor', id: anyone() });
    } else if (r < 0.28) {
      // the host lets someone watching see everything
      const watcher = pick(rng, ids.filter((id) => S.players[id].team === null));
      if (watcher) run(S.host, { type: 'seer', id: watcher });
    } else if (S.phase === 'lobby' && S.picking) {
      // captains picking teams: the captain on their turn picks (or the host, for one who's offline), or the host stops it
      const r2 = rng(), P = S.picking;
      const cap = P.turn === 'A' ? P.capA : P.capB;
      if (r2 < 0.8) run(S.players[cap]?.online ? cap : S.host, { type: 'choose', id: pick(rng, P.pool) });
      else if (r2 < 0.85) run(S.host, { type: 'captains', stop: true });
      else if (r2 < 0.9) run(S.host, { type: 'shuffle' });
      else run(anyone(), { type: 'team', team: pick(rng, [...TEAMS, null]) });
    } else if (S.phase === 'lobby') {
      const r2 = rng();
      if (r2 < 0.03) run(S.host, { type: 'settings', stakes: pick(rng, STAKES_CHOICES) });
      else if (r2 < 0.05) run(S.host, { type: 'settings', clockFrom: pick(rng, CLOCK_FROM), pause: rng() < 0.7 });
      else if (r2 < 0.15) run(S.host, { type: 'settings', timer: pick(rng, TIMER_CHOICES) });
      else if (r2 < 0.25) run(S.host, { type: 'rounds', n: pick(rng, ROUND_CHOICES) });
      else if (r2 < 0.3) run(S.host, { type: 'shuffle' });
      else if (r2 < 0.35) run(anyone(), { type: 'team', team: pick(rng, [...TEAMS, null]) });
      else if (r2 < 0.42) run(S.host, { type: 'captains', a: anyone(), b: anyone() }); // two captains pick the teams
      else run(S.host, { type: 'start' });
    } else if (S.phase === 'clue') {
      const k = pick(rng, TEAMS.filter((t) => !S.teams[t].clues));
      const T = S.teams[k];
      const r2 = rng();
      // how many clues are written so far, and the clues; now and then sent by the page on its own (auto: after a
      // reload, or as the clock runs out), which doesn't say an encryptor who's away is back
      if (r2 < 0.2) run(T.enc, { type: 'progress', n: Math.floor(rng() * 4), auto: rng() < 0.2 });
      else if (r2 < 0.75) run(T.enc, { type: 'clues', clues: [say('zq'), say('zq'), say('zq')], auto: rng() < 0.1 });
      else if (r2 < 0.85) run(T.enc, { type: 'pass' });
      else run(pick(rng, members(S, k)), { type: 'takeover' });
    } else if (S.phase === 'guess' && rng() < 0.15) {
      // someone watching guesses a code, for fun
      const watcher = pick(rng, ids.filter((id) => S.players[id].team === null));
      if (watcher) run(watcher, { type: 'predict', team: pick(rng, TEAMS), i: Math.floor(rng() * 3), v: Math.floor(rng() * 5) });
    } else if (S.phase === 'guess') {
      const k = pick(rng, TEAMS);
      const T = S.teams[k];
      const guessers = members(S, k).filter((id) => id !== T.enc);
      const id = rng() < 0.9 && guessers.length ? pick(rng, guessers) : pick(rng, members(S, k));
      const r2 = rng();
      // a guess for an empty slot, as a team filling in its answers would: often the right one, so that
      // some games are won outright and their teams name each other's words afterwards
      const which = T.draft.decode.includes(0) || S.round < 2 ? 'decode' : 'intercept';
      const free = [1, 2, 3, 4].filter((n) => !T.draft[which].includes(n));
      const slot = Math.max(0, T.draft[which].indexOf(0));
      const right = (which === 'decode' ? T.code : S.teams[OPP[k]].code)[slot];
      if (!id) continue;
      if (r2 < 0.25) run(id, { type: 'pick', k: rng() < 0.6 ? 'decode' : 'intercept', i: Math.floor(rng() * 3), v: Math.floor(rng() * 5) });
      else if (r2 < 0.7) run(id, { type: 'pick', k: which, i: slot, v: (rng() < 0.5 ? right : pick(rng, free)) ?? 1 });
      else if (r2 < 0.95) run(id, { type: 'lock' });
      else run(id, { type: 'unlock' });
    } else if (S.phase === 'reveal') {
      const r2 = rng();
      if (r2 < 0.05) run(S.host, { type: 'next', force: true });
      else run(pick(rng, ids.filter((id) => S.players[id].team !== null)), { type: 'next', ready: r2 < 0.9 });
    } else if (S.phase === 'tiebreak') {
      const k = pick(rng, TEAMS.filter((t) => !S.teams[t].tb));
      if (k && rng() < 0.05) run(S.host, { type: 'tbsettle' }); // settles it if the team still to answer has all gone
      else if (k && rng() < 0.15) run(pick(rng, members(S, OPP[k])), { type: 'tbunlock' });
      else if (k) run(pick(rng, members(S, k)), { type: 'tb', words: [say('tb'), say('tb'), '', say('tb')] });
    } else if (S.phase === 'over') {
      const r2 = rng();
      if (r2 < 0.4) {
        // a vote for one of the game's clues, or taking a vote back
        const t = pick(rng, TEAMS), h = pick(rng, S.teams[t].history);
        run(anyone(), { type: 'vote', clue: h && rng() < 0.9 ? `${t}:${h.r}:${Math.floor(rng() * 3)}` : null });
      } else if (r2 < 0.55) run(S.host, { type: 'reset' });
      else if (r2 < 0.7) run(S.host, { type: 'again', shuffle: r2 < 0.5 });
      else if (r2 < 0.95) {
        // a team's go at naming the other team's words: a skip, its actual words, or guesses
        const k = pick(rng, TEAMS);
        const r3 = rng();
        const words = r3 < 0.35 ? null : r3 < 0.6 ? S.teams[OPP[k]].words.slice() : [say('nm'), '', say('nm'), ''];
        run(pick(rng, members(S, k)) ?? anyone(), words ? { type: 'name', words } : { type: 'name', skip: true });
      } else run(S.host, { type: 'showwords', team: pick(rng, TEAMS) }); // without waiting for the other team's go
    }
    check(S, now, step);
  }
}

/** Every list of numbers in a value, as [where, JSON] pairs, except under the given keys. */
function numberLists(x, skip, path = '', out = []) {
  if (Array.isArray(x)) {
    if (x.length && x.every((y) => typeof y === 'number')) out.push([path, JSON.stringify(x)]);
    else x.forEach((y, i) => numberLists(y, skip, `${path}[${i}]`, out));
  } else if (x && typeof x === 'object') {
    for (const k of Object.keys(x)) if (!skip.includes(k)) numberLists(x[k], skip, path ? `${path}.${k}` : k, out);
  }
  return out;
}

/** What player `id` must not be sent right now. */
function secretsFor(S, id) {
  const my = S.players[id].team;
  const live = S.phase === 'clue' || S.phase === 'guess';
  // someone the host lets see everything may see both teams' secrets, but not their team chat
  const sees = my === null && S.phase !== 'lobby' && !!S.seers[id];
  const words = new Set(), typed = new Set(), codes = new Set();
  const mark = (s) => /^(ch|nt|tb)\d+q$/.test(s) && typed.add(s); // what play() had players type, not the nonsense
  // codes revealed in earlier rounds, which may match a code by chance
  const shown = new Set(TEAMS.flatMap((k) => S.teams[k].history.filter((h) => h.r < S.round).flatMap((h) => numberLists(h, []).map(([, c]) => c))));
  // the encryptor's own code, which the other team may have been dealt too
  for (const k of TEAMS) if (S.teams[k].enc === id && S.teams[k].code) shown.add(JSON.stringify(S.teams[k].code));
  for (const k of TEAMS) {
    const T = S.teams[k];
    if (live && T.code && T.enc !== id && !sees && !shown.has(JSON.stringify(T.code))) codes.add(JSON.stringify(T.code));
    if (k === my) continue;
    for (const m of T.chat) mark(m.text);
    if (sees) continue;
    // after a game, a team's words are out once the other team has had its go at naming them (or did in the tiebreak)
    const out = S.phase === 'over' && (!!S.tbResult || !!S.teams[OPP[k]].named);
    if (!out) for (const w of T.words) words.add(w.toLowerCase());
    if (S.phase !== 'over') for (const g of [...(T.tb?.guess || []), ...(T.tbLast || [])]) mark(g);
    for (const n of T.notes) mark(n);
  }
  return { my, sees, words, typed, codes };
}

const reached = new Map(); // what the views of all the games held, for the last test

describe('random games', () => {
  for (let g = 1; g <= GAMES; g++) {
    test(`game ${g}: nobody is sent a secret, and every view draws`, () => {
      const rng = seeded(g);
      const kinds = new Map();
      let rounds = 0, ended = 0;
      const random = Math.random;
      Math.random = rng; // the words and codes too, so the seed replays the same game
      try {
        play(rng, (S, now, step) => {
          if (S.phase === 'reveal') rounds++;
          if (S.phase === 'over') ended++;
          for (const id of Object.keys(S.players)) {
            const v = viewFor(S, id, now);
            const where = `seed ${g}, step ${step}, ${id} in phase ${S.phase}`;
            const { my, sees, words, typed, codes } = secretsFor(S, id);
            for (const [key, s] of stringsIn(v)) {
              if (key !== 'packs') assert.ok(!words.has(s.toLowerCase()), `${where}: sent the other team’s word ${s} (under "${key}")`);
              assert.ok(!typed.has(s), `${where}: sent the other team’s ${s} (under "${key}")`);
            }
            // a team's own picks, and someone watching's own guesses, may match a code by chance
            for (const [at, c] of numberLists(v, ['draft', 'myLock', 'myPred'])) assert.ok(!codes.has(c), `${where}: sent a code before the reveal: ${c} at ${at}`);
            assert.deepEqual(v.myPred, S.phase === 'guess' && my === null && !sees && S.preds[id] ? S.preds[id] : null, `${where}: someone watching sees only their own guesses`);
            assert.ok(!JSON.stringify(v).includes('"dealt"'), `${where}: the words dealt in earlier games stay with the host`);
            // so do when each page went out of sight, and who the game marked away for it (only "away" goes out)
            assert.ok(!/"(hiddenAt|awayAuto)"/.test(JSON.stringify(v)), `${where}: sent what stays with the host about who's looking`);
            for (const k of TEAMS) if (v.teams[k].next) assert.ok(members(S, k).includes(v.teams[k].next), `${where}: ${k} writes next with someone off the team`);
            // who writes next later on, as a page out of sight is skipped, is who a view then would say, if nothing else happens
            if (id === S.host) {
              for (const k of TEAMS) {
                for (const x of v.teams[k].nextLater) assert.equal(viewFor(structuredClone(S), id, now + x.ms).teams[k].next, x.id, `${where}: ${k} writes next in ${x.ms} ms`);
              }
            }
            // a picking shown is one that can go on: both captains in the room, and someone left to pick
            if (v.picking) assert.ok(v.picking.pool.length && v.players[v.picking.capA] && v.players[v.picking.capB], `${where}: a picking that's over`);
            for (const k of TEAMS) if (k !== my && !sees) assert.equal(v.teams[k].draft, null, `${where}: sent the other team’s picks`);
            if (S.phase !== 'over') for (const k of TEAMS) assert.ok(v.teams[k].history.every((h) => !('pickBy' in h)), `${where}: sent who set each number before the game is over`);
            kindsIn(v, VIEW_SHAPE.maps, kinds);
            if (step % 3 === 0) {
              for (const key of Object.keys(state.local)) delete state.local[key];
              state.view = cleanView(JSON.parse(JSON.stringify(v)));
              state.viewAt = Date.now(); // the view arrives now, on this device's clock
              assert.doesNotThrow(render, `${where}: the screen broke`);
              assert.ok(page().length > 0);
              assert.deepEqual(focusClashes(page()), [], `${where}: two controls focus can’t tell apart`);
              // A number key on any clue the screen offers sends something the host accepts. Checked a
              // second later on the host's clock: the screen counts an encryptor's wait to decode alone
              // from when the view arrived, so it can't be ahead of the host.
              for (const [, which, i] of page().matchAll(/data-row="([^"]+)" data-i="(\d)"/g)) {
                const key = String(1 + ((step + +i) % 4));
                const a = guessKey(state.view, key, which, +i)?.send;
                if (a) assert.equal(act(structuredClone(S), id, a, { now: now + 1000 }), null, `${where}: ${key} on ${which} clue ${i}`);
              }
            }
          }
        }, seeded(1000 + g));
      } finally {
        Math.random = random;
      }
      assert.deepEqual(shapeProblems(kinds, VIEW_SHAPE), [], 'view fields VIEW_SHAPE in ui.js doesn’t cover');
      assert.ok(rounds > 0 && ended > 0, `rounds were played (${rounds}) and a game ended (${ended})`);
      for (const [key, seen] of kinds) reached.set(key, new Set([...(reached.get(key) || []), ...seen]));
    });
  }

  test('between them, the games reach every kind of view: progress, away and back, naming, captains and the replay', () => {
    const has = (key, kind) => assert.ok(reached.get(key)?.has(kind), `no view held ${key} as ${kind}`);
    has('written', 'number');
    has('away', 'boolean');
    has('myBack', 'object'); // someone away who picked a number, locked in, named the other team's words, chatted or wrote clues
    for (const why of ['chat', 'lock', 'name', 'look']) has('why', `s:${why}`); // look: marked away by the game, and looking again
    has('elsewhere', 'boolean');
    assert.ok([...(reached.get('next') || [])].some((k) => k.startsWith('s:')), 'no view said who writes next');
    has('nextLater', 'object'); // and who would later, as someone's page out of sight is skipped
    has('ms', 'number');
    has('named', 'object');
    has('skip', 'boolean');
    has('missed', 'boolean');
    has('picking', 'object');
    for (const key of ['capA', 'capB', 'pool']) assert.ok([...(reached.get(key) || [])].some((k) => k.startsWith('s:')), `no view held ${key}`);
    has('pickBy', 'object');
  });
});
