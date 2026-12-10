// Tests that draw Whereabouts' screens (ui.js) in Node, with a stand-in for the page.
// They check what each player is shown, and that nothing from a player (or a doctored
// view) becomes markup. Run with: node --test
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { page } from '../../common/testing/dom-stub.js';
import { newGame, addPlayer, act, viewFor, expire, NUDGE_AFTER, TAKEOVER_AFTER, PASS_AFTER } from '../js/rules.js';
import { state, render, cleanView, pageTitle, resultRecord, outsiderHighlight, listByPack, storyHtml, chatScrollTop, cap } from '../js/ui.js';
import { nightSummary } from '../../common/records.js';

const T0 = 1_000_000;

/** Draws the screen as player `id` sees it, through the same cleaning as a view from the network. */
function draw(S, id, now = T0) {
  state.view = cleanView(JSON.parse(JSON.stringify(viewFor(S, id, now))));
  state.viewAt = Date.now();
  render();
  return page();
}

/** A started game: Host (h), Pat (p2), Sam (p3), Alex (p4); Pat is the outsider, and Host asks first. Jo (w) watches. */
function started({ rounds = 5 } = {}) {
  const S = newGame('ABCDE', 'h');
  for (const [id, name] of [['h', 'Host'], ['p2', 'Pat'], ['p3', 'Sam'], ['p4', 'Alex']]) addPlayer(S, id, name);
  addPlayer(S, 'w', 'Jo');
  S.players.w.plays = false;
  act(S, 'h', { type: 'settings', rounds });
  assert.equal(act(S, 'h', { type: 'start' }, { now: T0 }), null);
  const R = S.R;
  if (R.outsider !== 'p2') {
    R.roles[R.outsider] = R.roles.p2;
    delete R.roles.p2;
    R.outsider = 'p2';
  }
  R.q = { from: null, to: 'h', at: T0 };
  return S;
}

beforeEach(() => {
  for (const key of Object.keys(state.local)) delete state.local[key];
});

describe('Whereabouts screens', () => {
  test('the waiting room has the invite box, the seats and, for the host, the settings and other games', () => {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Host');
    addPlayer(S, 'p2', 'Pat');
    let html = draw(S, 'h');
    assert.match(html, /data-act="copy">Copy invite link/);
    assert.match(html, /data-act="start" disabled/);
    assert.match(html, /at least 3 players online/);
    assert.match(html, /data-game="crosstalk\/"/);
    assert.match(html, /data-game="outrank\/"/);
    assert.doesNotMatch(html, /data-game="whereabouts\/"/);
    assert.match(html, /id="minutes"/);
    assert.match(html, /data-pack="town" checked/);
    addPlayer(S, 'p3', 'Sam');
    assert.match(draw(S, 'h'), /data-act="start" >/);
    html = draw(S, 'p2');
    assert.doesNotMatch(html, /id="minutes"/);
    assert.doesNotMatch(html, /data-act="move-game"/);
    assert.match(html, /Waiting for Host to start/);
    assert.match(html, /data-act="watch">Watch instead/);
    assert.match(html, /id="mymark"/);
    state.local.qr = true;
    assert.match(draw(S, 'h'), /<svg class="qr" [^>]*aria-label="QR code for the invite link to room ABCDE"/);
  });

  test('the outsider’s card says so, without the place; everyone else’s has the place and their role; people watching have none', () => {
    const S = started();
    const out = draw(S, 'p2');
    assert.match(out, /<section class="tag" aria-label="Your card">/);
    assert.match(out, /<b class="where">the outsider<\/b>/);
    assert.match(out, /<span class="lbl">Your role<\/span><b class="role">Work out the place<\/b>/);
    assert.doesNotMatch(out, /You’re at/);
    assert.match(out, /data-act="guess" data-i="\d+"/, 'the outsider can name the place');
    const mine = draw(S, 'p3');
    assert.match(mine, new RegExp(`<b class="where">${cap(S.R.place).replace(/[’]/g, '.')}</b>`));
    assert.match(mine, /Your role/);
    assert.doesNotMatch(mine, /data-act="guess"/);
    assert.doesNotMatch(mine, /class="here"/, 'nothing on the list picks out the place');
    const watching = draw(S, 'w');
    assert.doesNotMatch(watching, /class="tag/);
    assert.match(watching, /You’re watching/);
    assert.match(watching, /data-act="play">Play from the next round/);
    assert.doesNotMatch(watching, /data-act="accuse"/);
  });

  test('a card can be covered, for anyone sitting close by', () => {
    const S = started();
    state.local.hide = true;
    const html = draw(S, 'p3');
    assert.match(html, /Your card is covered/);
    assert.doesNotMatch(html, /Your role/);
    assert.doesNotMatch(draw(S, 'p2'), /data-act="guess"/, 'a covered outsider’s list is everyone’s');
  });

  test('during a round the outsider’s screen looks like everyone else’s: the same classes on the panel and the card', () => {
    /** The class of the panel and of the card, as player `id` sees them. */
    const classes = (S, id) => {
      const html = draw(S, id);
      return { panel: html.match(/<section class="(panel[^"]*)"/)?.[1], card: html.match(/<section class="(tag[^"]*)"/)?.[1] };
    };
    for (const withRoles of [true, false]) {
      const S = started();
      S.settings.withRoles = withRoles;
      if (!withRoles) for (const id of Object.keys(S.R.roles)) S.R.roles[id] = '';
      const lines = (id) => (draw(S, id).match(/<section class="tag"[^]*?<\/section>/)[0].match(/class="(lbl|where|role)"/g) || []).join(' ');
      assert.equal(lines('p2'), lines('p3'), `the same lines on the card, roles ${withRoles ? 'on' : 'off'}`);
      for (const step of ['play', 'accuse', 'final']) {
        if (step === 'accuse') act(S, 'p4', { type: 'accuse', id: 'h' }, { now: T0 });
        if (step === 'final') {
          act(S, 'p3', { type: 'vote', yes: false }, { now: T0 });
          act(S, 'p2', { type: 'vote', yes: false }, { now: T0 });
          expire(S, S.ends);
        }
        assert.equal(S.phase, step);
        const out = classes(S, 'p2');
        assert.deepEqual(out, { panel: 'panel', card: 'tag' }, `${step}: no outsider’s colour on the panel or the card`);
        for (const id of ['h', 'p3', 'p4']) assert.deepEqual(classes(S, id), out, `${step}: ${id}’s screen differs from the outsider’s`);
      }
    }
  });

  test('the asker asks anyone but whoever just asked them; others can nudge a slow asker', () => {
    const S = started();
    let html = draw(S, 'h');
    assert.match(html, /<h2>Your turn to ask<\/h2>/);
    assert.match(html, /You go first/);
    for (const id of ['p2', 'p3', 'p4']) assert.match(html, new RegExp(`data-act="ask" data-id="${id}"`));
    assert.doesNotMatch(html, /data-act="ask" data-id="w"/);
    act(S, 'h', { type: 'ask', id: 'p3' }, { now: T0 });
    html = draw(S, 'p3');
    assert.match(html, /Host<\/span><i><span aria-hidden="true">→<\/span><span class="sr"> asked <\/span><\/i><span>you/, 'a screen reader hears “Host asked you”');
    assert.match(html, /Host asked you/);
    assert.doesNotMatch(html, /data-act="ask" data-id="h"/);
    assert.match(draw(S, 'p4'), /<h2>Sam is asking<\/h2>/);
    assert.doesNotMatch(draw(S, 'p4'), /data-act="nudge"/);
    assert.match(draw(S, 'p4', T0 + NUDGE_AFTER), /data-act="nudge">Nudge Sam/);
    act(S, 'p4', { type: 'nudge' }, { now: T0 + NUDGE_AFTER });
    assert.match(draw(S, 'p3', T0 + NUDGE_AFTER), /Alex sent a nudge: everyone is waiting for your question/);
  });

  test('the host can pass on the turn of an asker who has held it 90 seconds', () => {
    const S = started();
    act(S, 'h', { type: 'ask', id: 'p3' }, { now: T0 });
    assert.doesNotMatch(draw(S, 'h', T0 + PASS_AFTER - 1000), /data-act="pass"/);
    let html = draw(S, 'h', T0 + PASS_AFTER);
    assert.match(html, /data-act="pass">Pass Sam’s turn on/);
    assert.match(html, /Sam has had the turn for 90 seconds\. It goes to the next player in the round/);
    assert.doesNotMatch(draw(S, 'p4', T0 + PASS_AFTER), /data-act="pass"/, 'only the host');
    act(S, 'h', { type: 'pass' }, { now: T0 + PASS_AFTER });
    html = draw(S, 'p4', T0 + PASS_AFTER);
    assert.match(html, /You’re taking Sam’s turn/);
  });

  test('an asker who drops out: a countdown, then anyone in the round can take their turn', () => {
    const S = started();
    S.players.h.online = true;
    act(S, 'h', { type: 'ask', id: 'p3' }, { now: T0 });
    S.players.p3.online = false;
    S.players.p3.offlineAt = T0;
    assert.match(draw(S, 'p4', T0 + 5000), /take their turn in <b data-wait="\d+">15<\/b> s/);
    assert.match(draw(S, 'p4', T0 + TAKEOVER_AFTER), /data-act="take">Take their turn/);
    assert.doesNotMatch(draw(S, 'w', T0 + TAKEOVER_AFTER), /data-act="take"/);
    assert.match(draw(S, 'h', T0 + TAKEOVER_AFTER), /data-act="calloff">Call off this round/);
    act(S, 'p4', { type: 'take' }, { now: T0 + TAKEOVER_AFTER });
    let html = draw(S, 'p4', T0 + TAKEOVER_AFTER);
    assert.match(html, /You’re taking Sam’s turn/);
    assert.doesNotMatch(html, /asked you/, 'nobody asked them');
    assert.doesNotMatch(html, /class="qline/);
    assert.match(draw(S, 'h', T0 + TAKEOVER_AFTER), /Alex took Sam’s turn, and asks next/);
    S.players.p3.online = true;
    html = draw(S, 'p3', T0 + TAKEOVER_AFTER);
    assert.match(html, /took your turn, and asks next/);
  });

  test('accusing takes two clicks, and the vote shows who has voted but not how', () => {
    const S = started();
    let html = draw(S, 'p3');
    assert.match(html, /data-act="accuse" data-id="p2">Accuse Pat/);
    state.local.arm = { key: 'accuse:p2', at: Date.now() };
    assert.match(draw(S, 'p3'), /Sure\? Accuse Pat/);
    act(S, 'p3', { type: 'accuse', id: 'p2' }, { now: T0 });
    act(S, 'h', { type: 'vote', yes: false }, { now: T0 });
    html = draw(S, 'p4');
    assert.match(html, /<h2>Sam accuses Pat<\/h2>/);
    assert.match(html, /data-act="vote" data-ok="1" aria-pressed="false">Yes/);
    assert.match(html, /Waiting for you\. Nobody sees how anyone voted/);
    assert.match(draw(S, 'p3'), /Waiting for Alex\./);
    assert.doesNotMatch(html, /Host.{0,20}no/i);
    assert.match(html, /<details class="placelist" id="placelist">/, 'the list stays during a vote');
    assert.match(html, /Naming the place waits until the vote is over/);
    assert.doesNotMatch(draw(S, 'p2'), /data-act="guess"/, 'and the outsider can’t name it then');
    assert.match(html, /<em title="Has made their accusation this round">has accused<\/em>/);
    assert.match(draw(S, 'p2'), /Everyone else is voting on whether you’re the outsider/);
    assert.match(draw(S, 'h'), /data-act="vote" data-ok="0" aria-pressed="true">No/);
    assert.equal(pageTitle(cleanView(viewFor(S, 'p4', T0))), 'Vote: accusation · Whereabouts');
    act(S, 'p4', { type: 'vote', yes: true }, { now: T0 });
    html = draw(S, 'p4');
    assert.match(html, /Sam accused Pat \(yes: Sam and you; no: Host\)\. Not everyone agreed/);
  });

  test('time’s up: everyone votes; a caught outsider gets a last guess; the result tells the story', () => {
    const S = started();
    expire(S, S.ends);
    let html = draw(S, 'h');
    assert.match(html, /<h2>Time’s up: who’s the outsider\?<\/h2>/);
    assert.match(html, /data-act="suspect" data-id="p2"/);
    assert.match(html, /Waiting for you, Pat, Sam and Alex\./);
    assert.match(html, /id="placelist"/);
    for (const id of ['h', 'p3', 'p4']) act(S, id, { type: 'suspect', id: 'p2' }, { now: S.deadline - 1000 });
    act(S, 'p2', { type: 'suspect', id: 'h' }, { now: S.deadline - 1000 });
    assert.equal(S.phase, 'last');
    html = draw(S, 'p2');
    assert.match(html, /<h2>You’re caught!<\/h2>/);
    assert.match(html, /data-act="guess"/);
    assert.match(html, /Pat<\/b> 3 votes|you<\/b> 3 votes|You<\/b> 3 votes/);
    assert.match(html, /<section class="placelist guessing">/, 'the list is open for the last guess');
    assert.doesNotMatch(html, /data-act="calloff"/);
    const others = draw(S, 'p3');
    assert.match(others, /<h2>Pat is caught!<\/h2>/);
    assert.match(others, /Pat has one last guess at the place, from this list/);
    assert.doesNotMatch(others.match(/<section class="placelist"[^]*?<\/section>/)[0], /at any time outside a vote/);
    assert.equal(pageTitle(cleanView(viewFor(S, 'p2', T0))), 'Name the place · Whereabouts');
    act(S, 'p2', { type: 'guess', place: S.R.place }, { now: T0 });
    html = draw(S, 'p3');
    assert.match(html, /The outsider steals the round!/);
    assert.match(html, /You lost this round/);
    assert.match(html, /who then named the /);
    assert.match(html, /<li class="out"><b>Pat<\/b> <span>the outsider<\/span>/);
    assert.match(html, /Pat <b>\+3<\/b>/);
    assert.match(html, /You can move on in <b data-wait="\d+">10<\/b> s, or the host can now/, 'others after a moment');
    assert.match(draw(S, 'h'), /data-act="next">Next round/, 'the host at once');
    assert.match(draw(S, 'p3', S.revealAt + 10000), /data-act="next">Next round/);
    assert.match(draw(S, 'p2'), /You won this round/);
  });

  test('the last round’s result leads to the final scores, with the winners, the standings and how each round went', () => {
    const S = started({ rounds: 3 });
    for (let r = 0; r < 3; r++) {
      act(S, S.R.outsider, { type: 'guess', place: S.R.place }, { now: T0 });
      if (r < 2) act(S, 'h', { type: 'next' }, { now: T0 });
    }
    assert.match(draw(S, 'h'), /data-act="next">See the final scores/);
    act(S, 'h', { type: 'next' }, { now: T0 });
    assert.equal(S.phase, 'over');
    const winner = S.winners[0];
    let html = draw(S, winner);
    assert.match(html, /class="confetti"/);
    assert.match(html, /<table class="standings">/);
    assert.match(html, /How the rounds went/);
    assert.match(html, /Round 1: /);
    assert.match(draw(S, 'h'), /data-act="again">Play again/);
    assert.match(draw(S, 'w'), /Host can start the next game/);
    S.players.p3.online = false;
    S.players.p4.online = false;
    html = draw(S, 'h');
    assert.match(html, /data-act="again" disabled>Play again/, 'not with too few players online');
    assert.match(html, /You need at least 3 players online to play again/);
    assert.match(act(S, 'h', { type: 'again' }, { now: T0 }), /needs 3 players/);
    assert.equal(S.phase, 'over');
    assert.match(draw(S, 'h'), /<table class="standings">/, 'and the result stays up');
  });

  test('names, places and roles from the host can’t put markup on the page', () => {
    const S = started();
    const evil = '<img src=x onerror=alert(1)>';
    S.players.p3.name = evil;
    S.R.roles.p4 = evil;
    act(S, 'p3', { type: 'chat', text: evil }, { now: T0 });
    for (const id of ['h', 'p2', 'p4', 'w']) {
      const html = draw(S, id);
      assert.ok(!html.includes('<img'), `${id}: markup got through`);
    }
    const v = JSON.parse(JSON.stringify(viewFor(S, 'p4', T0)));
    v.round.list[0] = evil;
    v.card.place = evil;
    v.phase = '<b>';
    const clean = cleanView(v);
    assert.equal(clean.phase, null);
    v.phase = 'play';
    state.view = cleanView(v);
    state.viewAt = Date.now();
    render();
    assert.ok(!page().includes('<img'));
  });

  test('the list of places is folded the same for everyone, and stays open or shut in this tab', () => {
    const S = started();
    for (const id of ['h', 'p2', 'w']) {
      assert.match(draw(S, id), /<details class="placelist[^"]*" id="placelist"><summary id="placesum">Places that could be in play <small>\(40\)<\/small><\/summary>/);
    }
    state.local.placesOpen = true;
    assert.match(draw(S, 'p2'), /<details class="placelist guessing" id="placelist" open>/);
    assert.match(draw(S, 'p3'), /<details class="placelist" id="placelist" open>/);
  });

  test('someone watching is told honestly whether they’ll play the next round', () => {
    const S = newGame('ABCDE', 'h');
    for (let i = 0; i < 10; i++) addPlayer(S, i ? 'p' + i : 'h', 'P' + i);
    act(S, 'h', { type: 'start' }, { now: T0 });
    addPlayer(S, 'late', 'Late');
    assert.equal(S.players.late.plays, false, 'all 10 places are taken');
    let html = draw(S, 'late');
    assert.match(html, /All 10 places are taken for now/);
    assert.doesNotMatch(html, /data-act="play"/);
    S.players.late.plays = true; // asked to play when there was room
    html = draw(S, 'late');
    assert.match(html, /All 10 places are taken, so you’ll play once one comes free/);
    assert.doesNotMatch(html, /play from the next round/i);
    S.players.p9.online = false;
    assert.match(draw(S, 'late'), /You play from the next round/);
  });

  test('the panel arrives once as a round starts, not again at a vote, and once more for the result', () => {
    const S = started();
    draw(S, 'p3'); // the first view of the room: nothing arrives
    expire(S, S.ends);
    assert.doesNotMatch(draw(S, 'p3'), /class="panel arrive"/, 'not when time runs out');
    act(S, 'h', { type: 'suspect', id: 'p3' }, { now: T0 });
    act(S, 'p2', { type: 'suspect', id: 'p3' }, { now: T0 });
    act(S, 'p3', { type: 'suspect', id: 'p2' }, { now: T0 });
    act(S, 'p4', { type: 'suspect', id: 'p3' }, { now: T0 });
    assert.equal(S.phase, 'reveal');
    assert.match(draw(S, 'p3'), /class="panel arrive"/, 'the result');
    act(S, 'h', { type: 'next' }, { now: T0 });
    assert.match(draw(S, 'p3'), /class="panel arrive"/, 'the next round');
  });

  test('the tab’s title says when you’re needed', () => {
    const S = started();
    assert.equal(pageTitle(null), 'Whereabouts');
    assert.equal(pageTitle(cleanView(viewFor(S, 'h', T0))), 'Your turn to ask · Whereabouts');
    assert.equal(pageTitle(cleanView(viewFor(S, 'p3', T0))), 'Round 1 · Whereabouts');
    expire(S, S.ends);
    assert.equal(pageTitle(cleanView(viewFor(S, 'p3', T0))), 'Time’s up: vote · Whereabouts');
  });

  test('places on the list are grouped by their pack', () => {
    const groups = listByPack(['bakery', 'lighthouse', 'post office', 'nowhere at all']);
    assert.deepEqual(groups.map((g) => [g.name, g.places.map(([p]) => p)]), [
      ['Around town', ['bakery', 'post office']], ['Out and about', ['lighthouse']], ['Other places', ['nowhere at all']],
    ]);
    assert.deepEqual(groups[0].places[1], ['post office', 2], 'each keeps its place on the list');
  });

  test('every way a round can end has its own story', () => {
    const S = started();
    const V = cleanView(viewFor(S, 'h', T0));
    const base = { outsider: 'p2', by: 'h', target: 'p3', guess: 'ferry', place: 'bakery' };
    const stories = ['caught', 'framed', 'named', 'wrong', 'escaped', 'stolen', 'cornered', 'void'].map((end) => storyHtml(V, { ...base, end }));
    assert.equal(new Set(stories).size, stories.length);
    assert.match(stories[1], /Host accused Sam and everyone agreed, but the outsider was Pat/);
    assert.match(stories[3], /guessed the ferry, but it was the bakery/);
    assert.match(storyHtml(V, { ...base, end: 'cornered', guess: null }), /didn’t name a place in time/);
  });

  test('a finished game is noted for the home page, with its slyest outsider for tonight’s summary', () => {
    const S = started({ rounds: 3 });
    act(S, 'p2', { type: 'guess', place: S.R.place }, { now: T0 + 65000 });
    for (let r = 1; r < 3; r++) {
      act(S, 'h', { type: 'next' }, { now: T0 + 100000 });
      const wrong = S.R.list.find((p) => p !== S.R.place);
      act(S, S.R.outsider, { type: 'guess', place: wrong }, { now: T0 + 100000 });
    }
    act(S, 'h', { type: 'next' }, { now: T0 + 200000 });
    const V = cleanView(viewFor(S, 'p2', T0));
    const r = resultRecord(V);
    assert.equal(r.game, 'whereabouts/');
    assert.equal(r.key, `ABCDE:1:${S.history.map((h) => h.place).join(',')}`);
    assert.match(r.summary, /^Points after 3 rounds: /);
    assert.deepEqual(r.players.sort(), ['Alex', 'Host', 'Pat', 'Sam']);
    assert.deepEqual(r.winners, S.winners.map((id) => S.players[id].name));
    assert.equal(r.outcome, S.winners.includes('p2') ? 'won' : 'lost');
    assert.equal(resultRecord(cleanView(viewFor(S, 'w', T0))).outcome, 'watched');
    const h = outsiderHighlight(V);
    assert.deepEqual(h, { kind: 'outsider', text: `Pat named the ${S.history[0].place} as the outsider, with 6:55 to go`, size: 415 });
    const night = nightSummary([{ ...r, at: T0 }], () => 'Whereabouts');
    assert.ok(night.lines.includes(`Slyest outsider: ${h.text}`));
  });

  test('the chat stays where someone scrolled up to', () => {
    assert.equal(chatScrollTop({ top: 40, atBottom: false }, { scrollHeight: 900 }), 40);
    assert.equal(chatScrollTop({ top: 40, atBottom: true }, { scrollHeight: 900 }), 900);
    assert.equal(chatScrollTop(null, { scrollHeight: 900 }), 900);
  });
});
