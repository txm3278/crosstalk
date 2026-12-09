// Plays random games of Outrank, with players dropping out, watchers taking
// seats and nonsense actions mixed in. After every step it checks each
// player's view: nobody sees a deck, the other player's hand or the other
// player's discards, every field is one the screen knows how to clean, and the
// screen draws without an error. Move ratings appear only once a game is over,
// and what would have been better only for the player who made the move.
// Seeded, so a failure can be replayed.
// Run with: node --test
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { page } from '../../common/testing/dom-stub.js';
import { seeded, pick, stringsIn, kindsIn, shapeProblems, focusClashes } from '../../common/testing/random.js';
import { act, viewFor, newGame, addPlayer, legalCells, openingCols, rankOf, seated, expire, SEATS, RULES, TIMER_CHOICES, MATCH_CHOICES, BOT_LEVELS, BOT_ID, BOT2_ID } from '../js/rules.js';
import { state, render, cleanView, VIEW_SHAPE } from '../js/ui.js';
import { MARKS } from '../../common/profile.js';

const GAMES = 8;
const STEPS = 400;

/** Nonsense a doctored page might send. */
function junk(rng) {
  const values = [null, 0, -1, 99, 'x', '5h', '__proto__', [], {}, true, 1e9];
  const types = ['play', 'discard', 'open', 'seat', 'start', 'reset', 'kick', 'swap', 'chat', 'handoff', 'rematch', 'settings', 'bot', 'endMatch', 'resign', 'draw', 'nudge', 'nope'];
  return { type: pick(rng, types), card: pick(rng, values), cell: pick(rng, values), col: pick(rng, values), seat: pick(rng, values), id: pick(rng, values), text: pick(rng, values), swap: pick(rng, values),
    want: pick(rng, values), tiebreak: pick(rng, values), rules: pick(rng, values), timer: pick(rng, values), level: pick(rng, values), bestOf: pick(rng, values), accept: pick(rng, values),
    endMatch: pick(rng, values) };
}

/**
 * Plays one random game, calling check(S, now, discarded) after every step.
 * discarded[seat] lists the cards that seat threw away this game, which the
 * state itself only counts.
 */
function play(rng, check) {
  let now = 1_000_000;
  const S = newGame('ABCDE', 'h');
  const ids = ['h', 'b', 'w'];
  ids.forEach((id, i) => addPlayer(S, id, 'Pl' + i));
  // the symbols people picked (the network code drops anything else before the rules see it)
  S.players.h.mark = pick(rng, MARKS);
  S.players.w.mark = pick(rng, MARKS);
  let discarded = { R: [], B: [] };
  let joiners = 0;
  const run = (id, a) => {
    const before = S.phase;
    const err = act(S, id, a, { now });
    if (S.phase === 'opening' && before !== 'opening') discarded = { R: [], B: [] }; // a new deal
    return err;
  };
  let logged = 0; // the last move numbered in the log that's been checked for discards
  for (let step = 0; step < STEPS; step++) {
    now += rng() < 0.03 ? 45000 : Math.floor(rng() * 6000); // now and then, long enough for a turn clock to run out
    // the host's clock: the bot's moves, and discards when a turn clock runs out
    if (S.deadline && now >= S.deadline) {
      const before = S.phase;
      expire(S, now);
      if (S.phase === 'opening' && before !== 'opening') discarded = { R: [], B: [] };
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
      const watcher = pick(rng, Object.keys(S.players).filter((id) => !S.players[id].seat));
      if (watcher) run(watcher, { type: 'seat', seat: pick(rng, [...SEATS, null]) });
    } else if (S.phase === 'lobby' || S.phase === 'over') {
      const r2 = rng();
      // the tiebreak both ways (it starts off), and now and then a new match length that ends a match under way
      if (r2 < 0.1) run(S.host, { type: 'settings', tiebreak: rng() < 0.5, rules: pick(rng, RULES), timer: pick(rng, TIMER_CHOICES), bestOf: pick(rng, MATCH_CHOICES), endMatch: rng() < 0.5 });
      else if (r2 < 0.18) run(S.host, rng() < 0.7 ? { type: 'bot', seat: pick(rng, SEATS), level: pick(rng, BOT_LEVELS) } : { type: 'kick', id: pick(rng, [BOT_ID, BOT2_ID]) });
      else if (r2 < 0.2) run(S.host, rng() < 0.5 ? { type: 'seat', seat: null } : { type: 'endMatch' }); // the host watches (two bots, say)
      else if (r2 < 0.25) run(S.host, { type: 'reset' });
      else if (r2 < 0.55 && S.phase === 'over') run(seated(S, pick(rng, SEATS)) || S.host, { type: 'rematch', want: rng() < 0.85 });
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
      for (const seat of SEATS) {
        const id = seated(S, seat);
        if (!id || S.players[id].bot || S.opening.picks[seat] || !S.hands[seat].length) continue;
        const cols = openingCols(S.board, seat, S.opening.round);
        run(id, { type: 'open', card: pick(rng, S.hands[seat]), col: cols.length ? pick(rng, cols) : 0 });
        break;
      }
    } else if (S.phase === 'play') {
      const seat = S.turn;
      const id = seated(S, seat);
      if (id && !S.players[id].bot) {
        const card = pick(rng, S.hands[seat]);
        const cells = card ? legalCells(S.board, seat, rankOf(card)) : [];
        if (cells.length && rng() < 0.85) run(id, { type: 'play', card, cell: pick(rng, cells) });
        else if (card && !run(id, { type: 'discard', card })) discarded[seat].push(card);
      }
    }
    // discards the clock or the bot made, which the state only counts
    for (const m of S.log) if (m.n > logged && m.kind === 'discard' && !discarded[m.seat].includes(m.card)) discarded[m.seat].push(m.card);
    logged = S.log.length ? S.log[S.log.length - 1].n : 0;
    check(S, now, discarded, step);
  }
}

/**
 * Cards a player must never be sent: every deck, and the other player's hand, discards and face-down
 * opening card. `mine`: the seat they play now, or after a game the one they played in it.
 */
function secretsFor(S, mine, discarded) {
  const out = new Set();
  for (const s of SEATS) {
    for (const c of S.decks[s]) out.add(c);
    if (s === mine) continue;
    for (const c of S.hands[s]) out.add(c);
    for (const c of discarded[s]) out.add(c);
    const down = S.opening?.picks[s]?.card;
    if (down) out.add(down);
  }
  return out;
}

describe('random games', () => {
  for (let g = 1; g <= GAMES; g++) {
    test(`game ${g}: nobody is sent a secret card, and every view draws`, () => {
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
          const played = S.phase === 'over' && S.final ? SEATS.find((s) => S.final[s] === id) ?? null : S.players[id].seat;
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
            if (m.better) assert.ok(S.history[i].rate.by === id && S.final[m.seat] === id, `seed ${g}, step ${step}: ${id} saw a better move that wasn’t theirs`);
            // every grade, except a face-down discard's: how it rated would say which card it was
            const faceDown = m.kind === 'discard' && m.seat !== played;
            if (S.phase === 'over' && S.history[i].rate) assert.equal(m.grade, faceDown ? undefined : S.history[i].rate.g, `seed ${g}, step ${step}: ${id}’s grades`);
            assert.ok(!('loss' in m), 'how far a move fell short stays on the host');
          }
          for (const m of [v.last, ...v.log]) assert.ok(!m || !('rate' in m || 'grade' in m), 'the log carries no ratings');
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
        });
      } finally {
        Math.random = random;
      }
      assert.deepEqual(shapeProblems(kinds, VIEW_SHAPE), [], 'view fields VIEW_SHAPE in ui.js doesn’t cover');
      assert.ok(games > 0, 'at least one game reached the end');
      for (const k of ['grade', 'better', 'why', 'drawOffer', 'nudgeTo', 'tally']) assert.ok(kinds.has(k), `the random games reached a view with ${k}`);
    });
  }
});
