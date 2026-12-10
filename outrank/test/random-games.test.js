// Plays random games of Outrank, with players dropping out, watchers taking
// seats and nonsense actions mixed in, and moves planned ahead, taken back
// against the bot, daily deals, time banks, winner stays on, and partner games
// of four. After every step it checks each player's view: nobody sees a deck,
// anyone else's hand (a partner's included) or anyone else's discards, nobody
// but its player sees a planned move, every field is one the screen knows how
// to clean, and the screen draws without an error. Move ratings appear only
// once a game is over, and what would have been better only for the player
// who made the move. Seeded, so a failure can be replayed.
// Run with: node --test
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { page } from '../../common/testing/dom-stub.js';
import { seeded, pick, stringsIn, kindsIn, shapeProblems, focusClashes } from '../../common/testing/random.js';
import {
  act, viewFor, newGame, addPlayer, legalCells, openingCols, rankOf, seated, expire, SEATS, SPOTS, RULES, TIMER_CHOICES, BANK_CHOICES, MATCH_CHOICES, BOT_LEVELS, BOT_IDS, colorOf, moveSpot, spotOf,
} from '../js/rules.js';
import { state, render, cleanView, VIEW_SHAPE } from '../js/ui.js';
import { MARKS } from '../../common/profile.js';

const GAMES = 10;
const STEPS = 400;
// The new view fields that the random games saw with something in them, across all the games: each must be
// reached at least once, so the checks above cover them
const reached = new Set();

/** Nonsense a doctored page might send. */
function junk(rng) {
  const values = [null, 0, -1, 99, 'x', '5h', '__proto__', [], {}, true, 1e9, 'R2', 'B2'];
  const types = ['play', 'discard', 'open', 'seat', 'start', 'reset', 'kick', 'swap', 'chat', 'handoff', 'rematch', 'settings', 'bot', 'endMatch', 'resign', 'draw', 'nudge', 'plan', 'undo',
    'daily', 'line', 'nope'];
  return { type: pick(rng, types), card: pick(rng, values), cell: pick(rng, values), col: pick(rng, values), seat: pick(rng, values), id: pick(rng, values), text: pick(rng, values), swap: pick(rng, values),
    want: pick(rng, values), tiebreak: pick(rng, values), rules: pick(rng, values), timer: pick(rng, values), level: pick(rng, values), bestOf: pick(rng, values), accept: pick(rng, values),
    endMatch: pick(rng, values), bank: pick(rng, values), stayOn: pick(rng, values), join: pick(rng, values), partners: pick(rng, values) };
}

/**
 * Plays one random game, calling check(S, now, discarded) after every step.
 * discarded[spot] lists the cards that place threw away this game, which the
 * state itself only counts.
 */
function play(rng, check, partners) {
  let now = 1_000_000;
  const S = newGame('ABCDE', 'h');
  const ids = ['h', 'b', 'w', 'x'];
  ids.forEach((id, i) => addPlayer(S, id, 'Pl' + i));
  // the symbols people picked (the network code drops anything else before the rules see it)
  S.players.h.mark = pick(rng, MARKS);
  S.players.w.mark = pick(rng, MARKS);
  // some games start with partners: the next two people sit as Red 2 and Black 2
  if (partners) act(S, 'h', { type: 'settings', partners: true }, { now });
  const none = () => Object.fromEntries(SPOTS.map((s) => [s, []]));
  let discarded = none();
  let joiners = 0;
  const run = (id, a) => {
    const before = S.phase;
    const err = act(S, id, a, { now });
    if (S.phase === 'opening' && before !== 'opening') discarded = none(); // a new deal
    return err;
  };
  let logged = 0; // the last move numbered in the log that's been checked for discards
  for (let step = 0; step < STEPS; step++) {
    now += rng() < 0.03 ? 45000 : Math.floor(rng() * 6000); // now and then, long enough for a turn clock to run out
    // the host's clock: the bot's moves, and discards when a turn clock runs out
    if (S.deadline && now >= S.deadline) {
      const before = S.phase;
      expire(S, now);
      if (S.phase === 'opening' && before !== 'opening') discarded = none();
    }
    const r = rng();
    const others = Object.keys(S.players).filter((id) => id !== S.host && !S.players[id].bot);
    if (r < 0.04 && others.length) {
      const p = S.players[pick(rng, others)];
      if (p.online) {
        p.online = false;
        p.offlineAt = rng() < 0.3 ? 0 : now; // 0: left on purpose
      } else {
        p.online = true;
        delete p.offlineAt;
      }
    } else if (r < 0.07) {
      run(pick(rng, Object.keys(S.players)), junk(rng));
    } else if (r < 0.1) {
      run(pick(rng, Object.keys(S.players)), { type: 'chat', text: 'msg' + step });
    } else if (r < 0.12 && joiners < 4) {
      addPlayer(S, 'j' + ++joiners, 'Jn' + joiners);
    } else if (r < 0.15) {
      // someone watching sits down, or gets in line (or out of it) for winner stays on
      const watcher = pick(rng, Object.keys(S.players).filter((id) => !S.players[id].seat && !S.players[id].bot));
      if (watcher && rng() < 0.5) run(watcher, { type: 'line', join: rng() < 0.8 });
      else if (watcher) run(watcher, { type: 'seat', seat: pick(rng, [...SPOTS, null]) });
    } else if (S.phase === 'lobby' || S.phase === 'over') {
      const r2 = rng();
      // the tiebreak both ways (it starts off), and now and then a new match length that ends a match under way; a
      // turn timer or a time bank; winner stays on, or not; two players or four
      const clock = rng() < 0.5 ? { timer: pick(rng, TIMER_CHOICES), bank: 0 } : { timer: 0, bank: pick(rng, BANK_CHOICES) };
      const players = rng() < 0.15 ? { partners: !S.settings.partners } : {};
      if (r2 < 0.1) run(S.host, { type: 'settings', tiebreak: rng() < 0.5, rules: pick(rng, RULES), ...clock, bestOf: pick(rng, MATCH_CHOICES), endMatch: rng() < 0.5, stayOn: rng() < 0.6, ...players });
      else if (r2 < 0.13) run(S.host, { type: 'daily' }); // refused while someone else is playing, or with partners
      else if (r2 < 0.18) run(S.host, rng() < 0.7 ? { type: 'bot', seat: pick(rng, SPOTS), level: pick(rng, BOT_LEVELS) } : { type: 'kick', id: pick(rng, BOT_IDS) });
      else if (r2 < 0.2) run(S.host, rng() < 0.5 ? { type: 'seat', seat: null } : { type: 'endMatch' }); // the host watches (bots, say)
      else if (r2 < 0.22) run(S.host, { type: 'swap', partners: rng() < 0.5 }); // swap colors, or with partners change them
      else if (r2 < 0.26) run(S.host, { type: 'reset' });
      else if (r2 < 0.56 && S.phase === 'over') run(seated(S, pick(rng, SPOTS)) || S.host, { type: 'rematch', want: rng() < 0.85 });
      else run(S.host, { type: 'start', swap: rng() < 0.5 });
    } else if (r < 0.17 && (S.phase === 'opening' || S.phase === 'play')) {
      // a draw offered or answered, a nudge, and now and then a player resigning
      const id = pick(rng, Object.keys(S.players));
      const r2 = rng();
      if (r2 < 0.4) run(id, { type: 'draw' });
      else if (r2 < 0.7) run(id, { type: 'draw', accept: rng() < 0.3 });
      else if (r2 < 0.95) run(id, { type: 'nudge' });
      else run(id, { type: 'resign' });
    } else if (S.phase === 'opening') {
      // the opening cards: each color's first partner (with two players, the player)
      for (const seat of SEATS) {
        const id = seated(S, seat);
        if (!id || S.players[id].bot || S.opening.picks[seat] || !S.hands[seat].length) continue;
        const cols = openingCols(S.board, seat, S.opening.round);
        run(id, { type: 'open', card: pick(rng, S.hands[seat]), col: cols.length ? pick(rng, cols) : 0 });
        break;
      }
    } else if (S.phase === 'play') {
      const spot = S.turn, color = colorOf(spot);
      const id = seated(S, spot);
      // a player waiting plans their next move now and then (or drops the plan)
      const waiting = pick(rng, Object.keys(S.players).filter((k) => S.players[k].seat && !S.players[k].bot && spotOf(S.players[k]) !== spot));
      if (waiting && rng() < 0.3) {
        const ws = spotOf(S.players[waiting]);
        const card = pick(rng, S.hands[ws] || []);
        const cells = card ? legalCells(S.board, colorOf(ws), rankOf(card), S.settings.rules) : [];
        run(waiting, cells.length && rng() < 0.9 ? { type: 'plan', card, cell: pick(rng, cells) } : { type: 'plan', card: null });
      } else if (id && !S.players[id].bot) {
        const card = pick(rng, S.hands[spot]);
        const cells = card ? legalCells(S.board, color, rankOf(card), S.settings.rules) : [];
        if (rng() < 0.12) run(id, { type: 'undo' }); // refused except against the bot, with two players
        else if (cells.length && rng() < 0.85) run(id, { type: 'play', card, cell: pick(rng, cells) });
        else if (card && !run(id, { type: 'discard', card })) discarded[spot].push(card);
      }
    }
    // discards the clock or the bot made, which the state only counts; a discard taken back is back in hand
    for (const m of S.log) if (m.n > logged && m.kind === 'discard' && !discarded[moveSpot(m)].includes(m.card)) discarded[moveSpot(m)].push(m.card);
    logged = S.log.length ? S.log[S.log.length - 1].n : 0;
    for (const s of SPOTS) discarded[s] = discarded[s].filter((c) => !(S.hands[s] || []).includes(c) && !S.decks[colorOf(s)].includes(c));
    check(S, now, discarded, step);
  }
}

/**
 * Cards a player must never be sent: every deck, and every other place's hand, discards and face-down
 * opening card, a partner's included. `mine`: the place they play now, or after a game the one they
 * played in it.
 */
function secretsFor(S, mine, discarded) {
  const out = new Set();
  for (const s of SEATS) for (const c of S.decks[s]) out.add(c);
  for (const s of SPOTS) {
    if (s === mine) continue;
    for (const c of S.hands[s] || []) out.add(c);
    for (const c of discarded[s]) out.add(c);
    const down = S.opening?.picks[s]?.card;
    if (down) out.add(down);
  }
  return out;
}

describe('random games', () => {
  for (let g = 1; g <= GAMES; g++) {
    const partners = g % 2 === 0; // every other game starts with partners (and any can switch between games)
    test(`game ${g}${partners ? ', partners' : ''}: nobody is sent a secret card, and every view draws`, () => {
      const rng = seeded(g);
      const kinds = new Map();
      let games = 0;
      const random = Math.random;
      Math.random = rng; // the deal too, so the seed replays the same game
      try {
        play(rng, (S, now, discarded, step) => {
        if (S.phase === 'over') games++;
        for (const id of Object.keys(S.players)) {
          const v = viewFor(S, id, now);
          const played = S.phase === 'over' && S.final ? SPOTS.find((s) => S.final[s] === id) ?? null : spotOf(S.players[id]);
          const secret = secretsFor(S, played, discarded);
          for (const [key, s] of stringsIn(v)) {
            if (key === 'text') continue; // chat: a player may type anything, "5h" included
            assert.ok(!secret.has(s), `seed ${g}, step ${step}: ${id} was sent ${s} (under "${key}") in phase ${S.phase}`);
          }
          kindsIn(v, VIEW_SHAPE.maps, kinds);
          // ratings only after a game; what would have been better only to whoever made the move, and played it to the end
          for (const [i, m] of (v.history || []).entries()) {
            if (S.phase !== 'over') assert.ok(!('grade' in m) && !('better' in m) && !('loss' in m) && !('rate' in m), `seed ${g}, step ${step}: ${id} saw a rating mid-game`);
            if ('rate' in m) assert.fail(`seed ${g}, step ${step}: ${id} was sent a move’s rating as the host keeps it`);
            if (m.better) assert.ok(S.history[i].rate.by === id && S.final[moveSpot(m)] === id, `seed ${g}, step ${step}: ${id} saw a better move that wasn’t theirs`);
            // every grade, except a face-down discard's: how it rated would say which card it was
            const faceDown = m.kind === 'discard' && moveSpot(m) !== played;
            if (S.phase === 'over' && S.history[i].rate) assert.equal(m.grade, faceDown ? undefined : S.history[i].rate.g, `seed ${g}, step ${step}: ${id}’s grades`);
            assert.ok(!('loss' in m), 'how far a move fell short stays on the host');
          }
          for (const m of [v.last, ...v.log]) assert.ok(!m || !('rate' in m || 'grade' in m), 'the log carries no ratings');
          // a planned move, and a plan that couldn't be made, reach only the player who planned it
          const own = (k) => (S[k][id] ? { card: S[k][id].card, cell: S[k][id].cell } : null);
          if (S.phase === 'play' || S.phase === 'opening') assert.deepEqual(v.plan, own('plans'), `seed ${g}, step ${step}: ${id}’s plan`);
          else assert.equal(v.plan, null);
          if (S.phase === 'play') assert.deepEqual(v.planGone, own('planGone'), `seed ${g}, step ${step}: ${id}’s dropped plan`);
          // someone else's planned card is in their hand, so it's nowhere in this view
          for (const [pid, plan] of Object.entries(S.plans)) {
            if (pid !== id) assert.ok(!stringsIn(v).some(([k, s]) => k !== 'text' && s === plan.card), `seed ${g}, step ${step}: ${id} saw ${pid}’s planned ${plan.card}`);
          }
          assert.ok(!('undo' in v) && !('plans' in v) && !('bankFrom' in v), 'what the host keeps stays on the host');
          if (v.mayUndo) {
            assert.ok(!S.settings.partners, `seed ${g}, step ${step}: no Undo with partners`);
            assert.ok(S.players[id].seat && S.undo.length && S.players[seated(S, SEATS.find((s) => s !== S.players[id].seat))]?.bot, `seed ${g}, step ${step}: Undo only against the bot`);
          }
          // a place and its color agree, and the hand is the viewer's own place's
          if (v.mySpot) assert.equal(colorOf(v.mySpot), v.mySeat);
          if (v.turnAt) assert.equal(colorOf(v.turnAt), v.turn);
          if (S.phase === 'play' || S.phase === 'opening') assert.deepEqual(v.hand, v.mySpot ? S.hands[v.mySpot] : null);
          // what the random games reach, for the check after them all
          if (v.plan) reached.add('plan');
          if (v.planGone) reached.add('planGone');
          if (v.banks) reached.add('banks');
          if (v.line.length) reached.add('line');
          if (v.streak) reached.add('streak');
          if (v.daily) reached.add('daily');
          if (v.mayUndo) reached.add('mayUndo');
          if ((v.history || []).some((m) => m.planned)) reached.add('planned');
          if (v.order) reached.add('order');
          if (v.drawOffer?.by) reached.add('drawOffer.by');
          if (v.match?.who.some((w) => w.mate)) reached.add('match.mate');
          if (v.streak?.mate) reached.add('streak.mate');
          if (v.ended) reached.add('ended');
          if (v.longest) reached.add('longest');
          if (v.longest?.mate) reached.add('longest.mate');
          if (v.newRecord) reached.add('newRecord');
          if (v.final && 'R2' in v.final) reached.add('final.R2');
          if (v.banks?.R2) reached.add('banks.R2');
          if (v.tally?.B2) reached.add('tally.B2');
          if (v.phase === 'over' && v.mySpot === 'R2') reached.add('mySpot.R2');
          if (step % 3 === 0) {
            for (const key of Object.keys(state.local)) delete state.local[key];
            if (v.hand?.length && rng() < 0.5) state.local.selected = pick(rng, v.hand);
            state.view = cleanView(JSON.parse(JSON.stringify(v)));
            state.viewAt = now;
            assert.doesNotThrow(render, `seed ${g}, step ${step}: the screen broke for ${id} in phase ${S.phase}`);
            assert.ok(page().length > 0);
            assert.deepEqual(focusClashes(page()), [], `seed ${g}, step ${step}: two controls focus can’t tell apart`);
          }
        }
        }, partners);
      } finally {
        Math.random = random;
      }
      assert.deepEqual(shapeProblems(kinds, VIEW_SHAPE), [], 'view fields VIEW_SHAPE in ui.js doesn’t cover');
      assert.ok(games > 0, 'at least one game reached the end');
      for (const k of ['grade', 'better', 'why', 'drawOffer', 'nudgeTo', 'tally']) assert.ok(kinds.has(k), `the random games reached a view with ${k}`);
      if (partners) for (const k of ['at', 'upNext', 'holds', 'order']) assert.ok(kinds.has(k), `the partner game reached a view with ${k}`);
    });
  }

  /**
   * After a game played on purpose: every view, for everyone in the room, holds no secret card and only fields
   * the screen cleans, and draws. `check(v, id)` looks at what each view should hold.
   */
  function checkAll(S, check) {
    const kinds = new Map();
    const none = Object.fromEntries(SPOTS.map((s) => [s, []]));
    for (const id of Object.keys(S.players)) {
      if (S.players[id].bot) continue;
      const v = viewFor(S, id);
      check(v, id);
      const secret = secretsFor(S, SPOTS.find((s) => S.final?.[s] === id) ?? null, none);
      for (const [key, s] of stringsIn(v)) assert.ok(key === 'text' || !secret.has(s), `${id} was sent ${s} (under "${key}")`);
      kindsIn(v, VIEW_SHAPE.maps, kinds);
      state.view = cleanView(JSON.parse(JSON.stringify(v)));
      assert.doesNotThrow(render, `the screen broke for ${id}`);
      assert.deepEqual(focusClashes(page()), [], `two controls focus can’t tell apart, for ${id}`);
    }
    assert.deepEqual(shapeProblems(kinds, VIEW_SHAPE), [], 'view fields VIEW_SHAPE in ui.js doesn’t cover');
  }

  // Random games seldom see one player win three in a row and then lose, or a run go past the night's longest
  // run, so these are played on purpose
  test('a run of wins someone ends, and a run past the longest: nobody is sent a secret card, every field is one the screen cleans, and every view draws', () => {
    const S = newGame('ABCDE', 'h');
    ['h', 'b', 'w', 'x'].forEach((id, i) => addPlayer(S, id, 'Pl' + i));
    assert.equal(act(S, 'h', { type: 'settings', stayOn: true }), null);
    for (const id of ['w', 'x']) assert.equal(act(S, id, { type: 'line', join: true }), null);
    // the host wins three, each challenger resigning (some in the opening, cards still in hand), then loses one
    for (let i = 0; i < 4; i++) {
      assert.equal(act(S, 'h', { type: 'start' }), null);
      if (i % 2) for (const seat of SEATS) act(S, seated(S, seat), { type: 'open', card: S.hands[seat][0], col: openingCols(S.board, seat, 0)[0] });
      assert.equal(act(S, i < 3 ? seated(S, 'B') : 'h', { type: 'resign' }), null);
    }
    checkAll(S, (v) => {
      assert.deepEqual([v.ended, v.longest, v.newRecord], [{ n: 3, id: 'h', name: 'Pl0' }, { n: 3, id: 'h', name: 'Pl0' }, null]);
      reached.add('ended');
      reached.add('longest');
    });
    // Black, who ended it, wins four: one past the host's three
    for (let i = 0; i < 3; i++) {
      assert.equal(act(S, 'h', { type: 'start' }), null);
      assert.equal(act(S, seated(S, 'R'), { type: 'resign' }), null);
    }
    checkAll(S, (v) => {
      assert.deepEqual([v.newRecord, v.longest], [4, { n: 4, id: 'b', name: 'Pl1' }]);
      reached.add('newRecord');
    });
  });

  test('a pair’s run, the longest of the night: nobody is sent a secret card, every field is one the screen cleans, and every view draws', () => {
    const S = newGame('ABCDE', 'h');
    ['h', 'b', 'w', 'x', 'y'].forEach((id, i) => addPlayer(S, id, 'Pl' + i));
    assert.equal(act(S, 'h', { type: 'settings', partners: true, stayOn: true }), null);
    for (let i = 0; i < 2; i++) {
      assert.equal(act(S, 'h', { type: 'start' }), null);
      assert.equal(act(S, seated(S, 'B2'), { type: 'resign' }), null); // nobody waiting: the same four play on
    }
    checkAll(S, (v) => {
      assert.deepEqual(v.longest, { n: 2, id: 'h', name: 'Pl0', mate: 'w', mateName: 'Pl2' });
      reached.add('longest.mate');
    });
  });

  test('between them, the games reached planned moves, time banks, Undo, the daily deal, winner stays on and partners', () => {
    for (const k of ['plan', 'planGone', 'planned', 'banks', 'mayUndo', 'daily', 'line', 'streak', 'order', 'drawOffer.by', 'match.mate', 'final.R2', 'banks.R2', 'tally.B2', 'streak.mate', 'mySpot.R2', 'ended', 'longest', 'longest.mate',
      'newRecord']) {
      assert.ok(reached.has(k), `no view had ${k}`);
    }
  });
});
