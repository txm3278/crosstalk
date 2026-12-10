// Tests that draw Whereabouts' screens (ui.js) in Node, with a stand-in for the page.
// They check what each player is shown, and that nothing from a player (or a doctored
// view) becomes markup. Run with: node --test
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { page } from '../../common/testing/dom-stub.js';
import { newGame, addPlayer, act, viewFor, expire, NUDGE_AFTER, TAKEOVER_AFTER, PASS_AFTER } from '../js/rules.js';
import { state, render, cleanView, pageTitle, resultRecord, outsiderHighlight, listByPack, storyHtml, chatScrollTop, cap, quietFirst, closeCalls } from '../js/ui.js';
import { notesFor, nextMark, notesKey, peopleFor, nextPersonMark, sharedNotes } from '../js/notes.js';
import { NOTES_KEY } from '../js/keys.js';
import { PACKS } from '../js/places.js';
import { focusClashes } from '../../common/testing/random.js';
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
  outsidersAre(S, 'p2');
  S.R.q = { from: null, to: 'h', at: T0 };
  return S;
}

/** Makes `ids` the round's outsiders, as many as it has (those before take their roles). */
function outsidersAre(S, ...ids) {
  const R = S.R;
  assert.equal(ids.length, R.outs.length);
  const freed = R.outs.filter((x) => !ids.includes(x));
  ids.filter((x) => !R.outs.includes(x)).forEach((id, k) => {
    R.roles[freed[k]] = R.roles[id];
    delete R.roles[id];
  });
  R.outs = ids.slice();
}

/**
 * A started game with the setting for two outsiders: Host (h), Pat (p2), Sam (p3), Alex (p4), Jo (p5),
 * Kim (p6), Lee (p7) and Max (p8); Pat and Sam are the outsiders, and Host asks first.
 */
function pairStarted() {
  const S = newGame('ABCDE', 'h');
  for (const [id, name] of [['h', 'Host'], ['p2', 'Pat'], ['p3', 'Sam'], ['p4', 'Alex'], ['p5', 'Jo'], ['p6', 'Kim'], ['p7', 'Lee'], ['p8', 'Max']]) addPlayer(S, id, name);
  act(S, 'h', { type: 'settings', outsiders: 2 });
  assert.equal(act(S, 'h', { type: 'start' }, { now: T0 }), null);
  outsidersAre(S, 'p2', 'p3');
  S.R.q = { from: null, to: 'h', at: T0 };
  return S;
}

/** The row of the player called `name` in the players card, or ''. During a round, their name may be a button (to mark them). */
const rowOf = (html, name) => [...html.matchAll(/<li>\s*<i class="dot[^]*?<\/li>/g)].map(([li]) => li)
  .find((li) => li.includes(`>${name}</span>`) || li.includes(`>${name}<span class="sr">`)) || '';

/**
 * In the round's questions, a name, and with `words`, the arrow before it (with what screen readers
 * hear for it), kept together so a line never breaks between them.
 */
const link = (name, words = '') => (words ? `<wbr><span class="st"><i aria-hidden="true">→</i><span class="sr">${words}</span>${name}</span>` : `<span class="st">${name}</span>`);

/** A fake sessionStorage, for the notes a reload keeps. */
function fakeStore() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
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

  test('during a round the outsider’s screen looks like everyone else’s: the same classes on the panel, the card and the list', () => {
    /** The class of the panel, the card, and the list of places and each place on it, as player `id` sees them. */
    const classes = (S, id) => {
      const html = draw(S, id);
      const list = html.match(/<details class="placelist[^]*?<\/details>/)[0];
      const places = [...list.matchAll(/<ul class="places">[^]*?<\/ul>/g)].map(([ul]) => ul.match(/class="(?!sr")[^"]*"/g).join(' ')).join(' | ');
      return { panel: html.match(/<section class="(panel[^"]*)"/)?.[1], card: html.match(/<section class="(tag[^"]*)"/)?.[1], places };
    };
    const S1 = started();
    state.local.placesOpen = true;
    const out = draw(S1, 'p2');
    assert.match(out, /<li class="pl"><button class="plmark" data-act="note" data-i="0">/, 'the outsider marks places like everyone');
    assert.match(out, /<button class="plname" data-act="guess" data-i="0">/, '… and names one from its name');
    assert.match(draw(S1, 'p3'), /<li class="pl"><button class="plmark" data-act="note" data-i="0">[^]*?<\/button><span class="plname" aria-hidden="true">/);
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
        const mine = classes(S, 'p2');
        assert.deepEqual([mine.panel, mine.card], ['panel', 'tag'], `${step}: no outsider’s colour on the panel or the card`);
        for (const id of ['h', 'p3', 'p4']) assert.deepEqual(classes(S, id), mine, `${step}: ${id}’s screen differs from the outsider’s`);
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
    assert.doesNotMatch(html, /Host.{0,20}\bno\b/i, 'nobody sees how Host voted');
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
    assert.match(html, /<section class="placelist">/, 'the list is open for the last guess');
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
      act(S, S.R.outs[0], { type: 'guess', place: S.R.place }, { now: T0 });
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

  test('a doctored view with no list of who the vote caught still draws the last guess', () => {
    const S = started();
    expire(S, S.ends);
    for (const id of ['h', 'p3', 'p4']) act(S, id, { type: 'suspect', id: 'p2' }, { now: S.deadline - 1000 });
    act(S, 'p2', { type: 'suspect', id: 'h' }, { now: S.deadline - 1000 });
    assert.equal(S.phase, 'last');
    for (const id of ['p2', 'p3']) {
      const v = JSON.parse(JSON.stringify(viewFor(S, id, T0)));
      v.round.caught = null;
      state.view = cleanView(v);
      state.viewAt = Date.now();
      assert.doesNotThrow(render);
      assert.equal(pageTitle(state.view), 'Round 1 · Whereabouts');
    }
  });

  test('the list of places is folded the same for everyone, and stays open or shut in this tab', () => {
    const S = started();
    for (const id of ['h', 'p2', 'w']) {
      assert.match(draw(S, id), /<details class="placelist[^"]*" id="placelist"><summary id="placesum">Places that could be in play <small>\(40\)<\/small><\/summary>/);
    }
    state.local.placesOpen = true;
    assert.match(draw(S, 'p2'), /<details class="placelist" id="placelist" open>/);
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
      act(S, S.R.outs[0], { type: 'guess', place: wrong }, { now: T0 + 100000 });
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
    assert.deepEqual(h, { kind: 'outsider', text: `Pat, the outsider, named the ${S.history[0].place} with 6:55 to go`, size: 415 });
    const night = nightSummary([{ ...r, at: T0 }], () => 'Whereabouts');
    assert.ok(night.lines.includes(`Slyest outsider: ${h.text}`));
  });

  test('the chat stays where someone scrolled up to', () => {
    assert.equal(chatScrollTop({ top: 40, atBottom: false }, { scrollHeight: 900 }), 40);
    assert.equal(chatScrollTop({ top: 40, atBottom: true }, { scrollHeight: 900 }), 900);
    assert.equal(chatScrollTop(null, { scrollHeight: 900 }), 900);
  });
});

describe('notes on the list of places', () => {
  test('anyone can mark a place for themselves: a tap moves it from none to ruled out, to maybe, and back', () => {
    const S = started();
    for (const id of ['h', 'p2', 'w']) assert.match(draw(S, id), /<button class="plmark" data-act="note" data-i="0">/, `${id} can mark places`);
    const place = S.R.list[0];
    let html = draw(S, 'p2');
    assert.match(html, /Tap the circle by a place to mark it for yourself: ruled out, then maybe, then clear\. Only you see your marks\./);
    assert.match(html, /Everyone has these notes, and only you see yours\. If someone’s looking over your shoulder, Cover hides them along with your card\./, 'the help says so plainly');
    assert.equal(nextMark(state.local, state.view, place), 'out');
    html = draw(S, 'p2');
    assert.match(html, new RegExp(`<li class="pl out"><button class="plmark" data-act="note" data-i="0"><span class="ring" aria-hidden="true">✕</span><span class="sr">${cap(place)}: ruled out</span></button>`));
    assert.match(html, /<li class="pl out">[^]*?<button class="plname" data-act="guess" data-i="0">/, 'the outsider can still name a place they ruled out');
    assert.equal(nextMark(state.local, state.view, place), 'maybe');
    assert.match(draw(S, 'p2'), new RegExp(`<li class="pl maybe">[^]*?\\?</span><span class="sr">${cap(place)}: maybe</span>`));
    assert.equal(nextMark(state.local, state.view, place), '');
    assert.match(draw(S, 'p2'), new RegExp(`<li class="pl"><button class="plmark" data-act="note" data-i="0">[^]*?: not marked</span>`));
    assert.equal(nextMark(state.local, state.view, 'nowhere'), '', 'only places on the list');
    nextMark(state.local, state.view, place);
    assert.match(draw(S, 'p2'), /<li class="pl out">/);
    // they're this player's, kept in this tab: nobody else's screen has them, and the game knows nothing of them
    assert.doesNotMatch(draw(S, 'p3'), /class="pl (out|maybe)"/);
    assert.doesNotMatch(JSON.stringify(S), /"(out|maybe)"/);
  });

  test('a mark on the outsider’s list doesn’t get in the way of naming the place', () => {
    const S = started();
    draw(S, 'p2');
    nextMark(state.local, state.view, S.R.place);
    state.local.arm = { key: 'guess:' + S.R.list.indexOf(S.R.place), at: Date.now() };
    const html = draw(S, 'p2');
    assert.match(html, new RegExp(`<li class="pl out sure">[^]*?<button class="plname" data-act="guess" data-i="${S.R.list.indexOf(S.R.place)}">Sure\\? `));
    assert.equal(act(S, 'p2', { type: 'guess', place: S.R.place }, { now: T0 }), null);
  });

  test('marks survive a reload during the round; the next round, or a round dealt again, starts with none', () => {
    const S = started();
    const store = fakeStore();
    draw(S, 'p3');
    const [a, b] = S.R.list;
    nextMark(state.local, state.view, a, store);
    nextMark(state.local, state.view, b, store);
    nextMark(state.local, state.view, b, store);
    const reload = () => {
      for (const key of Object.keys(state.local)) delete state.local[key];
      return { ...notesFor(state.local, state.view, store) };
    };
    assert.deepEqual(reload(), { [a]: 'out', [b]: 'maybe' }, 'the tab’s memory is gone, but not sessionStorage');
    assert.equal(JSON.parse(store.m.get(NOTES_KEY)).key, 'ABCDE:1:1:p3', 'kept under the room, the game, the round dealt and the player');
    // whatever else is in storage is left out
    store.setItem(NOTES_KEY, JSON.stringify({ key: notesKey(state.view), marks: { [a]: 'out', nowhere: 'maybe', [b]: '<b>', constructor: 'out' } }));
    assert.deepEqual(reload(), { [a]: 'out' });
    // a round called off and dealt again keeps its number, but not its notes
    S.players.p4.online = false;
    S.players.p4.offlineAt = T0;
    assert.equal(act(S, 'h', { type: 'calloff' }, { now: T0 + TAKEOVER_AFTER }), null);
    S.players.p4.online = true;
    act(S, 'h', { type: 'next' }, { now: T0 });
    draw(S, 'p3');
    assert.equal(state.view.roundNo, 1);
    assert.deepEqual(reload(), {});
    assert.equal(store.m.has(NOTES_KEY), false, 'the last round’s are gone');
  });

  test('a covered card covers the marks too', () => {
    const S = started();
    draw(S, 'p2');
    nextMark(state.local, state.view, S.R.list[0]);
    assert.match(draw(S, 'p2'), /class="pl out"/);
    state.local.hide = true;
    const html = draw(S, 'p2');
    assert.doesNotMatch(html, /class="pl out"/);
    assert.doesNotMatch(html, /data-act="note"/);
    assert.match(html, /Your marks are hidden while your card is covered/);
    state.local.hide = false;
    assert.match(draw(S, 'p2'), /class="pl out"/, 'and back when it’s shown');
  });
});

describe('who’s been asked, and the round’s questions', () => {
  test('by each name, how many questions they’ve had this round', () => {
    const S = started();
    for (const [from, to] of [['h', 'p3'], ['p3', 'p4'], ['p4', 'p2'], ['p2', 'p3']]) assert.equal(act(S, from, { type: 'ask', id: to }, { now: T0 }), null);
    let html = draw(S, 'p3');
    assert.match(html, /data-act="ask" data-id="p4">Ask Alex<b class="qn" aria-hidden="true">1<\/b><span class="sr"> \(asked once\)<\/span><\/button>/);
    assert.match(html, /data-act="ask" data-id="h">Ask Host<b class="qn" aria-hidden="true">0<\/b><span class="sr"> \(not asked yet\)<\/span>/);
    assert.match(html, /The number by each name: questions they’ve had this round/);
    html = draw(S, 'w');
    // in the players card, a small number, 0 included, with the words for screen readers
    const count = (n, words) => `<em class="qn" title="Questions they’ve had this round"><span aria-hidden="true">${n}</span><span class="sr"> ${words}</span></em>`;
    assert.ok(rowOf(html, 'Sam').includes(count(2, 'asked twice')));
    assert.ok(rowOf(html, 'Host').includes(count(0, 'not asked yet')));
    assert.ok(rowOf(html, 'Alex').includes(count(1, 'asked once')));
    assert.match(html, /<h4>In this round <small>the number: times asked<\/small><\/h4>/);
    assert.doesNotMatch(html, /asked twice<\/em>|>not asked yet<\/em>/, 'not as a phrase on screen');
  });

  test('only players in the round have a count: not anyone watching, nor anyone joining at the next round', () => {
    const S = started();
    addPlayer(S, 'late', 'Lee'); // mid-round: plays from the next
    assert.ok(S.players.late.plays);
    for (const id of ['h', 'w', 'late']) {
      const html = draw(S, id);
      assert.match(html, /<h4>Joining next round<\/h4>/);
      assert.match(html, /<h4>Watching<\/h4>/);
      for (const name of ['Jo', 'Lee']) assert.doesNotMatch(rowOf(html, name), /class="qn"|asked/, `${id} sees a count by ${name}`);
      for (const name of ['Host', 'Pat', 'Sam', 'Alex']) assert.match(rowOf(html, name), /<em class="qn"/, `${id} sees no count by ${name}`);
    }
    assert.doesNotMatch(rowOf(draw(S, 'w'), 'Jo'), /not asked yet/, 'not “you · not asked yet” for someone watching');
  });

  test('once the round is over, the whole chain of who asked whom, beside who was who', () => {
    const S = started();
    for (const [from, to] of [['h', 'p3'], ['p3', 'p4'], ['p4', 'p2']]) act(S, from, { type: 'ask', id: to }, { now: T0 });
    act(S, 'h', { type: 'pass' }, { now: T0 + PASS_AFTER }); // Pat's turn goes to Sam
    act(S, 'p3', { type: 'ask', id: 'h' }, { now: T0 + PASS_AFTER });
    assert.doesNotMatch(draw(S, 'h'), /class="chain"/, 'not during the round');
    act(S, 'p2', { type: 'guess', place: S.R.list.find((p) => p !== S.R.place) }, { now: T0 + PASS_AFTER });
    const html = draw(S, 'h');
    assert.match(html, /<div class="rolelist">[^]*?<\/div>\s*<div class="chain"><h3>The round’s questions <small>4 asked<\/small><\/h3>/);
    const who = ', who asked ';
    assert.ok(html.includes(`<li><span class="leg">${link('You')}${link('Sam', ' asked ')}${link('Alex', who)}${link('<b class="o">Pat</b>', who)}</span></li>`
      + `<li><span class="leg"><small class="why">turn passed on:</small> ${link('Sam')}${link('you', ' asked ')}</span></li>`), 'a run for each turn passed on, which says so, the outsider’s name standing out');
  });

  test('a long run of questions goes on over lines of six names; a turn taken starts another run, which says so', () => {
    const S = started();
    // eight questions in a row, round the table: nine names
    for (let i = 0; i < 8; i++) assert.equal(act(S, S.R.q.to, { type: 'ask', id: { h: 'p2', p2: 'p3', p3: 'p4', p4: 'h' }[S.R.q.to] }, { now: T0 }), null);
    assert.equal(S.R.q.to, 'h');
    S.players.h.online = false;
    S.players.h.offlineAt = T0;
    assert.equal(act(S, 'p3', { type: 'take' }, { now: T0 + TAKEOVER_AFTER }), null);
    assert.equal(act(S, 'p3', { type: 'ask', id: 'p4' }, { now: T0 + TAKEOVER_AFTER }), null);
    S.players.h.online = true;
    act(S, 'p2', { type: 'guess', place: S.R.list.find((p) => p !== S.R.place) }, { now: T0 + TAKEOVER_AFTER });
    const html = draw(S, 'p4');
    assert.match(html, /The round’s questions <small>9 asked<\/small>/);
    const o = '<b class="o">Pat</b>';
    const who = ', who asked ';
    assert.ok(html.includes(`<li><span class="leg">${link('Host')}${link(o, ' asked ')}${link('Sam', who)}${link('you', who)}${link('Host', who)}${link(o, who)}</span>`
      + `<span class="leg">${link('Sam', who)}${link('you', who)}${link('Host', who)}</span></li>`
      + `<li><span class="leg"><small class="why">turn taken:</small> ${link('Sam')}${link('you', ' asked ')}</span></li>`), 'six names, then the rest on the next line; a screen reader hears one sentence');
  });
});

describe('two outsiders', () => {
  test('the host chooses one outsider or two; everyone else reads which, and the help says how two play', () => {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Host');
    addPlayer(S, 'p2', 'Pat');
    let html = draw(S, 'h');
    assert.match(html, /<select id="outsiders"><option value="1" selected>One<\/option><option value="2">Two, with 8 players or more<\/option><\/select>/);
    assert.doesNotMatch(html, /<b>Two outsiders<\/b>/);
    assert.match(draw(S, 'p2'), /<b>Outsiders:<\/b> one/);
    act(S, 'h', { type: 'settings', outsiders: 2 });
    html = draw(S, 'p2');
    assert.match(html, /<b>Outsiders:<\/b> two in a round of 8 players or more, who don’t know about each other \(one with fewer\)/);
    assert.match(html, /<b>Two outsiders<\/b> \(in a round of 8 players or more\): neither knows who the other is/);
  });

  test('with two chosen and fewer than 8 lined up, the host is told by Start (and Play again) that the first round has one', () => {
    const S = newGame('ABCDE', 'h');
    for (const [id, name] of [['h', 'Host'], ['p2', 'Pat']]) addPlayer(S, id, name);
    act(S, 'h', { type: 'settings', outsiders: 2 });
    assert.doesNotMatch(draw(S, 'h'), /playing: the first round/, 'not before there are enough to start');
    addPlayer(S, 'p3', 'Sam');
    addPlayer(S, 'w', 'Jo');
    S.players.w.plays = false;
    const line = (n) => `<span class="mute">${n} playing: the first round will have one outsider. Two need 8 players or more.</span>`;
    assert.ok(draw(S, 'h').includes(line(3)), 'from who’d play, not who’s in the room');
    assert.doesNotMatch(draw(S, 'p2'), /playing: the first round/, 'only by the host’s Start button');
    for (const [id, name] of [['p4', 'Alex'], ['p5', 'Kim'], ['p6', 'Lee'], ['p7', 'Max'], ['p8', 'Ned']]) addPlayer(S, id, name);
    assert.doesNotMatch(draw(S, 'h'), /playing: the first round/, 'not with 8 lined up');
    act(S, 'h', { type: 'settings', outsiders: 1 });
    S.players.p8.online = false;
    assert.doesNotMatch(draw(S, 'h'), /playing: the first round/, 'nor with one outsider chosen');
    // after a game, by Play again
    const T = started();
    T.settings.outsiders = 2;
    act(T, 'p2', { type: 'guess', place: T.R.place }, { now: T0 });
    T.round = T.settings.rounds; // the game's last round
    act(T, 'h', { type: 'next' }, { now: T0 });
    assert.equal(T.phase, 'over');
    assert.ok(draw(T, 'h').includes(line(4)));
  });

  test('each outsider’s card says “an outsider”; everyone is told the round has two, in the same words', () => {
    const S = pairStarted();
    for (const id of ['p2', 'p3']) assert.match(draw(S, id), /<b class="where">an outsider<\/b>/);
    for (const id of ['h', 'p2', 'p4']) {
      const html = draw(S, id);
      assert.match(html, /Two outsiders this round\. Neither knows who the other is, and they win or lose together\./);
      assert.match(html, /Know who one is\?|Your turn to ask/);
    }
    assert.match(draw(S, 'p2'), /Right, and the outsiders win the round; wrong, and the group does/);
    assert.match(draw(S, 'p4'), /Both outsiders see this list too/);
    assert.match(draw(S, 'p4'), /catching either outsider wins the round/);
    const T = started();
    T.settings.outsiders = 2;
    assert.match(draw(T, 'h'), /One outsider this round: two need 8 players or more/);
  });

  test('the vote can catch one, who makes the last guess while the other stays hidden; the result names both', () => {
    const S = pairStarted();
    expire(S, S.ends);
    let html = draw(S, 'h');
    assert.match(html, /<h2>Time’s up: who’s an outsider\?<\/h2>/);
    assert.match(html, /If the most votes go to an outsider \(or to both, tied\), they’re caught/);
    for (const [from, to] of Object.entries({ h: 'p2', p2: 'h', p3: 'h', p4: 'p2', p5: 'p2', p6: 'p3', p7: 'p2', p8: 'p4' })) act(S, from, { type: 'suspect', id: to }, { now: T0 });
    assert.equal(S.phase, 'last');
    for (const id of ['p3', 'p4']) {
      html = draw(S, id);
      assert.match(html, /<h2>Pat is caught!<\/h2>/);
      assert.match(html, /Pat was an outsider, and gets one last guess at the place\. Name it, and they steal the round\. The other outsider stays hidden until the result\./);
      assert.doesNotMatch(html, /data-act="guess"/, `${id} can’t name it`);
    }
    html = draw(S, 'p2');
    assert.match(html, /<h2>You’re caught!<\/h2>/);
    assert.match(html, /data-act="guess"/);
    act(S, 'p2', { type: 'guess', place: S.R.place }, { now: T0 });
    html = draw(S, 'p4');
    assert.match(html, /The outsiders steal the round!/);
    assert.match(html, /<li class="out"><b>Pat<\/b> <span>an outsider<\/span><\/li><li class="out"><b>Sam<\/b> <span>an outsider<\/span><\/li>/);
    assert.match(html, /Time ran out and the vote caught Pat, an outsider, who then named the [^.]+\. The other outsider was Sam\./);
    assert.match(html, /You lost this round/);
    assert.match(html, /Pat <b>\+3<\/b><\/span><span>Sam <b>\+3<\/b>/);
    assert.match(draw(S, 'p3'), /You won this round/);
  });

  test('when the vote catches both, either can name the place', () => {
    const S = pairStarted();
    expire(S, S.ends);
    for (const [from, to] of Object.entries({ h: 'p2', p2: 'h', p3: 'h', p4: 'p2', p5: 'p2', p6: 'p3', p7: 'p3', p8: 'p3' })) act(S, from, { type: 'suspect', id: to }, { now: T0 });
    let html = draw(S, 'h');
    assert.match(html, /<h2>Pat and Sam are caught!<\/h2>/);
    assert.match(html, /Pat and Sam were the outsiders\. Either can make one last guess at the place, and the first counts\./);
    assert.match(html, /Pat and Sam have one last guess at the place, from this list/);
    assert.doesNotMatch(html, /data-act="guess"/);
    html = draw(S, 'p2');
    assert.match(html, /The vote caught you and Sam: you’re both outsiders\. Either of you can name the place now, and the first guess counts\./);
    assert.match(html, /data-act="guess"/);
    assert.match(draw(S, 'p3'), /data-act="guess"/);
    assert.equal(pageTitle(cleanView(viewFor(S, 'p3', T0))), 'Name the place · Whereabouts');
    act(S, 'p3', { type: 'guess', place: S.R.list.find((p) => p !== S.R.place) }, { now: T0 });
    assert.match(draw(S, 'h'), /Time ran out and the vote caught both outsiders, Sam and Pat\. Sam guessed the [^.]+\. It was the /);
  });

  test('every way a round with two outsiders can end has its own story, and the recap and highlight say so', () => {
    const S = pairStarted();
    const V = cleanView(viewFor(S, 'h', T0));
    const base = { outsider: 'p2', others: ['p3'], caught: [], by: 'h', target: 'p4', guess: 'ferry', place: 'bakery' };
    const ends = ['caught', 'framed', 'named', 'wrong', 'escaped', 'stolen', 'cornered'];
    const stories = [...ends.map((end) => storyHtml(V, { ...base, end })), ...['stolen', 'cornered'].map((end) => storyHtml(V, { ...base, end, caught: ['p2', 'p3'] }))];
    assert.equal(new Set(stories).size, stories.length);
    assert.equal(stories[0], 'Host accused Pat, everyone agreed, and Pat was an outsider. The other outsider was Sam.');
    assert.equal(stories[1], 'Host accused Alex and everyone agreed, but the outsiders were Pat and Sam.');
    assert.equal(stories[4], 'Time ran out, and the vote didn’t single out the outsiders, Pat and Sam.');
    assert.equal(stories[8], 'Time ran out and the vote caught both outsiders, Pat and Sam. Pat guessed the ferry. It was the bakery.');
    assert.match(storyHtml(V, { ...base, end: 'cornered', guess: null, caught: ['p2', 'p3'] }), /neither named a place in time/);
    // after the game
    act(S, 'p3', { type: 'guess', place: S.R.place }, { now: T0 + 60000 });
    S.round = S.settings.rounds;
    act(S, 'h', { type: 'next' }, { now: T0 + 60000 });
    const over = cleanView(viewFor(S, 'h', T0));
    assert.match(draw(S, 'h'), /<span class="wO">Outsiders’ round<\/span>/);
    assert.match(outsiderHighlight(over).text, /^Sam, an outsider, named the /);
  });
});

describe('marks on the players in a round', () => {
  /** The players card as player `id` sees it. */
  const playersOf = (S, id) => draw(S, id).match(/<section class="card"><h3 class="ct">Players[^]*?<\/section>/)[0];

  test('anyone can tap someone else’s name to mark them for themselves: suspect, then trust, then clear', () => {
    const S = started();
    let html = draw(S, 'p3');
    for (const id of ['h', 'p2', 'p4']) assert.match(html, new RegExp(`<button class="pn tapname" data-act="suspicion" data-id="${id}" title="Mark [^"]+ for yourself: suspect, then trust, then clear">`));
    assert.doesNotMatch(html, /data-act="suspicion" data-id="(p3|w)"/, 'not yourself, nor anyone watching');
    assert.ok(rowOf(html, 'Pat').includes('Pat<span class="sr">: not marked</span></button>'), 'a screen reader hears the mark');
    assert.match(html, /Tap a name to mark them for yourself: suspect, then trust, then clear\. Only you see your marks\./);
    assert.deepEqual(focusClashes(html), [], 'each name keeps focus across a redraw');
    assert.equal(nextPersonMark(state.local, state.view, 'p2'), 'suspect');
    html = draw(S, 'p3');
    assert.ok(rowOf(html, 'Pat').includes('Pat<span class="sr">: suspect</span></button><em class="pm suspect" aria-hidden="true">suspect</em>'));
    assert.equal(nextPersonMark(state.local, state.view, 'p2'), 'trust');
    assert.ok(rowOf(draw(S, 'p3'), 'Pat').includes('<em class="pm trust" aria-hidden="true">trust</em>'));
    assert.equal(nextPersonMark(state.local, state.view, 'p2'), '');
    assert.doesNotMatch(draw(S, 'p3'), /class="pm /);
    assert.equal(nextPersonMark(state.local, state.view, 'p3'), '', 'not yourself');
    assert.equal(nextPersonMark(state.local, state.view, 'w'), '', 'nor anyone not in the round');
    nextPersonMark(state.local, state.view, 'h');
    assert.match(draw(S, 'p3'), /class="pm suspect"/);
    // they're this player's, kept in this tab: nobody else's screen has them, and the game knows nothing of them
    assert.doesNotMatch(draw(S, 'p4'), /class="pm /);
    assert.doesNotMatch(JSON.stringify(S), /"(suspect|trust)"/);
    // and only during the round
    act(S, 'p2', { type: 'guess', place: S.R.place }, { now: T0 });
    assert.doesNotMatch(draw(S, 'p3'), /data-act="suspicion"/);
  });

  test('everyone has them, the outsider and anyone watching too, drawn the same; a covered card covers them', () => {
    const S = started();
    const look = (html) => [...html.matchAll(/class="([^"]*)"/g)].map((m) => m[1]).filter((c) => !['sr', 'mark', 'markbtn'].includes(c)).sort().join(' ');
    assert.equal(look(playersOf(S, 'p2')), look(playersOf(S, 'p3')), 'the outsider’s players card looks like everyone else’s');
    assert.equal(look(playersOf(S, 'p2')), look(playersOf(S, 'p4')));
    assert.match(playersOf(S, 'w'), /data-act="suspicion" data-id="p2"/, 'someone watching can mark them too');
    draw(S, 'p2');
    nextPersonMark(state.local, state.view, 'p3');
    assert.match(playersOf(S, 'p2'), /class="pm suspect"/);
    state.local.hide = true;
    let html = playersOf(S, 'p2');
    assert.doesNotMatch(html, /class="pm |data-act="suspicion"/);
    assert.match(html, /Your marks are hidden while your card is covered\./);
    state.local.hide = false;
    html = playersOf(S, 'p2');
    assert.match(html, /class="pm suspect"/, 'and back when it’s shown');
  });

  test('they last through a reload during the round, with the marks on places; the next round starts with none', () => {
    const S = started();
    const store = fakeStore();
    const reload = () => {
      for (const key of Object.keys(state.local)) delete state.local[key];
    };
    draw(S, 'p3');
    nextPersonMark(state.local, state.view, 'p2', store);
    nextMark(state.local, state.view, S.R.list[0], store);
    reload();
    assert.deepEqual({ ...peopleFor(state.local, state.view, store) }, { p2: 'suspect' });
    assert.deepEqual({ ...notesFor(state.local, state.view, store) }, { [S.R.list[0]]: 'out' });
    // whatever else is in storage is left out: only real marks, on others in the round
    store.setItem(NOTES_KEY, JSON.stringify({ key: notesKey(state.view), marks: {}, people: { p2: 'trust', p3: 'suspect', w: 'suspect', h: '<b>', constructor: 'trust' } }));
    reload();
    assert.deepEqual({ ...peopleFor(state.local, state.view, store) }, { p2: 'trust' });
    act(S, 'p2', { type: 'guess', place: S.R.place }, { now: T0 });
    act(S, 'h', { type: 'next' }, { now: T0 });
    draw(S, 'p3');
    reload();
    assert.deepEqual({ ...peopleFor(state.local, state.view, store) }, {});
  });
});

describe('the Ask buttons', () => {
  test('put whoever has had the fewest questions first, with ties in the round’s order, and never whoever just asked', () => {
    const S = started();
    const order = (id) => [...draw(S, id).matchAll(/data-act="ask" data-id="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(order('h'), ['p2', 'p3', 'p4'], 'nobody asked yet: the round’s order');
    assert.match(draw(S, 'h'), /Whoever has had the fewest comes first\./);
    for (const [from, to] of [['h', 'p2'], ['p2', 'p3'], ['p3', 'h']]) act(S, from, { type: 'ask', id: to }, { now: T0 });
    // asked once each: Pat, Sam and Host; Alex not yet. Host asks, and Sam just asked them
    assert.deepEqual(order('h'), ['p4', 'p2']);
    act(S, 'h', { type: 'ask', id: 'p2' }, { now: T0 });
    // Pat asks: Host and Sam once, Alex none; Host just asked them
    assert.deepEqual(order('p2'), ['p4', 'p3']);
    act(S, 'p2', { type: 'ask', id: 'p4' }, { now: T0 });
    act(S, 'p4', { type: 'ask', id: 'p3' }, { now: T0 });
    // Sam asks: Host once, Pat twice, Alex once; Alex just asked them
    assert.deepEqual(order('p3'), ['h', 'p2']);
    const V = cleanView(viewFor(S, 'p3', T0));
    assert.deepEqual(quietFirst(V, ['p2', 'p4', 'h', 'p3']), ['p4', 'h', 'p2', 'p3'], 'Alex and Host once each, in the order given; then Pat and Sam, twice each');
  });
});

describe('showing your notes on the result', () => {
  test('once the round is over, a player who made marks can show them, by their name in Who was who', () => {
    const S = started();
    draw(S, 'p3');
    const [a, b] = S.R.list.filter((p) => p !== S.R.place);
    nextMark(state.local, state.view, a); // ruled out
    nextMark(state.local, state.view, S.R.place);
    nextMark(state.local, state.view, S.R.place); // maybe
    nextPersonMark(state.local, state.view, 'p2'); // suspect
    nextPersonMark(state.local, state.view, 'p4');
    nextPersonMark(state.local, state.view, 'p4'); // trust
    assert.equal(sharedNotes(state.local, state.view), null, 'never while the round is on');
    assert.doesNotMatch(draw(S, 'p3'), /data-act="share"/);
    act(S, 'p2', { type: 'guess', place: b }, { now: T0 });
    let html = draw(S, 'p3');
    assert.match(html, /<div class="sharebar"><button class="btn ghost sm" id="sharenotes" data-act="share">Show my notes<\/button>/);
    assert.match(html, /You marked 2 places and 2 players this round\. Only you see your marks unless you show them\./);
    const notes = sharedNotes(state.local, state.view);
    assert.deepEqual(notes, { ruledOut: [a], maybe: [S.R.place], suspect: ['p2'], trust: ['p4'] });
    assert.equal(act(S, 'p3', { type: 'share', ...notes }, { now: T0 }), null);
    html = draw(S, 'h');
    // the place and the outsider stand out
    assert.ok(html.includes(`<li><b>Sam</b> <span>${cap(S.R.roles.p3)}</span><div class="shown"><span><i>maybe</i> <b class="it">${cap(S.R.place)}</b></span>`
      + `<span><i>ruled out</i> ${cap(a)}</span><span><i>suspected</i> <b class="o">Pat</b></span><span><i>trusted</i> Alex</span></div></li>`));
    assert.doesNotMatch(html, /data-act="share"/, 'the host made no marks');
    // the line saying so keeps the button's id, and can take focus, so pressing it doesn't drop focus to the page
    html = draw(S, 'p3');
    assert.match(html, /<p class="note sharebar" id="sharenotes" tabindex="-1">Your notes are showing, by your name\.<\/p>/);
    assert.doesNotMatch(html, /data-act="share"/, 'they can’t be shown again');
    assert.doesNotMatch(draw(S, 'w'), /data-act="share"|Your notes/, 'someone watching has none to show');
  });

  test('marks on players alone can be shown; a doctored view can’t put markup on the page', () => {
    const S = started();
    draw(S, 'p2');
    nextPersonMark(state.local, state.view, 'p3');
    act(S, 'p2', { type: 'guess', place: S.R.place }, { now: T0 });
    assert.match(draw(S, 'p2'), /You marked 1 player this round/);
    assert.equal(act(S, 'p2', { type: 'share', ...sharedNotes(state.local, state.view) }, { now: T0 }), null);
    assert.match(draw(S, 'p3'), /<li class="out"><b>Pat<\/b> <span>the outsider<\/span><div class="shown"><span><i>suspected<\/i> you<\/span><\/div><\/li>/);
    const v = JSON.parse(JSON.stringify(viewFor(S, 'h', T0)));
    const evil = '<img src=x onerror=alert(1)>';
    v.round.shared = [{ id: 'p2', ruledOut: [evil], maybe: null, suspect: [evil], trust: 'x' }];
    state.view = cleanView(v);
    state.viewAt = Date.now();
    render();
    assert.ok(!page().includes('<img'));
    // nor folded, in a long list
    v.round.shared = [{ id: 'p2', ruledOut: Array(12).fill(evil), maybe: [], suspect: [], trust: [] }];
    v.round.result.place = evil;
    state.view = cleanView(v);
    render();
    assert.match(page(), /<summary id="ruledsum-p2"><i>ruled out<\/i> 12 places, the <b class="it">&lt;img/);
    assert.ok(!page().includes('<img'));
  });

  test('more than 8 places ruled out are folded under how many, with the place named by the fold if it’s there; maybes stay in sight', () => {
    const S = started();
    act(S, 'p2', { type: 'guess', place: S.R.list.find((p) => p !== S.R.place) }, { now: T0 });
    const list = S.R.list;
    // the outsider thought it could be one place, and ruled out every other, the place included
    const maybe = list.find((p) => p !== S.R.place);
    const ruledOut = list.filter((p) => p !== maybe);
    assert.equal(act(S, 'p2', { type: 'share', ruledOut, maybe: [maybe] }, { now: T0 }), null);
    // Sam ruled out 8, which are listed as they are
    const eight = list.filter((p) => p !== S.R.place).slice(0, 8);
    assert.equal(act(S, 'p3', { type: 'share', ruledOut: eight }, { now: T0 }), null);
    const html = draw(S, 'h');
    assert.ok(html.includes(`<li class="out"><b>Pat</b> <span>the outsider</span><div class="shown"><span><i>maybe</i> ${cap(maybe)}</span>`
      + `<details class="ruled" id="ruled-p2"><summary id="ruledsum-p2"><i>ruled out</i> ${ruledOut.length} places, the <b class="it">${S.R.place}</b> among them</summary>`));
    assert.ok(html.includes(`<span><i>ruled out</i> ${eight.map(cap).join(', ')}</span>`), 'eight aren’t folded');
    assert.equal((html.match(/<details class="ruled"/g) || []).length, 1);
    // the place isn't mentioned by a fold it isn't in
    const T = started();
    act(T, 'p2', { type: 'guess', place: T.R.place }, { now: T0 });
    act(T, 'p2', { type: 'share', ruledOut: T.R.list.filter((p) => p !== T.R.place) }, { now: T0 });
    assert.match(draw(T, 'h'), new RegExp(`<summary id="ruledsum-p2"><i>ruled out</i> ${T.R.list.length - 1} places</summary>`));
    // opened, it stays open across redraws in this tab, for this round only
    assert.ok(!html.includes('id="ruled-p2" open'));
    state.local.ruled = { [`${S.R.deal - 1}:p2`]: true };
    assert.ok(!draw(S, 'h').includes('id="ruled-p2" open'), 'opened in another round');
    state.local.ruled = { [`${S.R.deal}:p2`]: true };
    assert.ok(draw(S, 'h').includes('<details class="ruled" id="ruled-p2" open>'));
  });
});

describe('close calls', () => {
  test('an accusation one yes short says who held it up, and what one more yes would have done', () => {
    const S = started();
    // Sam accuses Pat, the outsider: Host yes, Alex no
    act(S, 'p3', { type: 'accuse', id: 'p2' }, { now: T0 });
    act(S, 'h', { type: 'vote', yes: true }, { now: T0 });
    act(S, 'p4', { type: 'vote', yes: false }, { now: T0 });
    // Host accuses Alex: two noes, which is no close call
    act(S, 'h', { type: 'accuse', id: 'p4' }, { now: T0 });
    act(S, 'p2', { type: 'vote', yes: false }, { now: T0 });
    act(S, 'p3', { type: 'vote', yes: false }, { now: T0 });
    // Alex accuses Sam: Host yes, Pat no
    act(S, 'p4', { type: 'accuse', id: 'p3' }, { now: T0 });
    act(S, 'h', { type: 'vote', yes: true }, { now: T0 });
    act(S, 'p2', { type: 'vote', yes: false }, { now: T0 });
    // Pat accuses Host: Sam yes, and Alex doesn't vote in time
    act(S, 'p2', { type: 'accuse', id: 'h' }, { now: T0 });
    act(S, 'p3', { type: 'vote', yes: true }, { now: T0 });
    expire(S, S.deadline);
    assert.equal(S.R.accusations.length, 4);
    assert.ok(S.R.accusations.every((x) => !x.passed));
    assert.doesNotMatch(draw(S, 'h'), /Close calls/, 'not while the round is on');
    act(S, 'p2', { type: 'guess', place: S.R.list.find((p) => p !== S.R.place) }, { now: T0 });
    const html = draw(S, 'w');
    assert.ok(html.includes('<div class="accused close"><h3>Close calls</h3><ul>'
      + '<li>Sam’s accusation of Pat was one yes short: Alex voted no. One more yes would have caught the outsider.</li>'
      + '<li>Alex’s accusation of Sam was one yes short: Pat voted no. One more yes would have won the round for the outsider.</li>'
      + '<li>Pat’s accusation of Host was one yes short: Alex didn’t vote. One more yes would have won the round for the outsider.</li></ul></div>'));
    assert.match(draw(S, 'p4'), /Sam’s accusation of Pat was one yes short: you voted no\.[^]*Your accusation of Sam was one yes short/);
    assert.deepEqual(closeCalls(cleanView(viewFor(S, 'h', T0))).map((c) => c.kind === 'accusation' && [c.by, c.target, c.held, c.voted, c.caught]), [
      ['p3', 'p2', 'p4', true, true], ['p4', 'p3', 'p2', true, false], ['p2', 'h', 'p4', false, false],
    ]);
  });

  test('a vote when time was up that one vote cast differently would have caught the outsider; nothing that isn’t so', () => {
    const vote = (votes) => {
      const S = started();
      expire(S, S.ends);
      for (const [from, to] of Object.entries(votes)) act(S, from, { type: 'suspect', id: to }, { now: T0 });
      if (S.phase === 'final') expire(S, S.deadline);
      return S;
    };
    // Sam 2, Pat 1, Host 1: had Host voted for Pat instead, Pat would have been caught
    let S = vote({ h: 'p3', p4: 'p3', p3: 'p2', p2: 'h' });
    assert.equal(S.R.end, 'escaped');
    assert.match(draw(S, 'h'), /<li>When time was up, one vote cast differently would have caught Pat, the outsider\.<\/li>/);
    assert.match(draw(S, 'p2'), /would have caught you, the outsider\./);
    // Sam 3 and Alex 1: no one vote would have done it
    S = vote({ h: 'p3', p4: 'p3', p2: 'p3', p3: 'p4' });
    assert.equal(S.R.end, 'escaped');
    assert.doesNotMatch(draw(S, 'h'), /Close calls/);
    // nobody voted: no vote to have gone the other way
    S = vote({});
    assert.equal(S.R.end, 'escaped');
    assert.deepEqual(closeCalls(cleanView(viewFor(S, 'h', T0))), []);
    // a vote that caught the outsider wasn't a near miss
    S = vote({ h: 'p2', p4: 'p2', p3: 'p2', p2: 'h' });
    act(S, 'p2', { type: 'guess', place: S.R.place }, { now: T0 });
    assert.equal(S.R.end, 'stolen');
    assert.doesNotMatch(draw(S, 'h'), /Close calls/);
  });

  /** A started game with these players (h, then p2, p3, …): Pat (p2) is the outsider, and Host asks first. */
  const playing = (...names) => {
    const S = newGame('ABCDE', 'h');
    names.forEach((name, i) => addPlayer(S, i ? `p${i + 1}` : 'h', name));
    assert.equal(act(S, 'h', { type: 'start' }, { now: T0 }), null);
    outsidersAre(S, 'p2');
    S.R.q = { from: null, to: 'h', at: T0 };
    return S;
  };
  /** Someone who has been gone long enough not to hold up a vote. */
  const gone = (S, id) => Object.assign(S.players[id], { online: false, offlineAt: T0 - TAKEOVER_AFTER });

  test('an accusation one yes short counts who held it up, not anyone away who didn’t vote', () => {
    // Sam accuses Pat: Host yes, Alex no, and Jo, who has gone, doesn't vote
    const S = playing('Host', 'Pat', 'Sam', 'Alex', 'Jo');
    gone(S, 'p5');
    act(S, 'p3', { type: 'accuse', id: 'p2' }, { now: T0 });
    act(S, 'h', { type: 'vote', yes: true }, { now: T0 });
    act(S, 'p4', { type: 'vote', yes: false }, { now: T0 });
    assert.equal(S.phase, 'play');
    act(S, 'p2', { type: 'guess', place: S.R.place }, { now: T0 });
    assert.deepEqual(closeCalls(cleanView(viewFor(S, 'h', T0))), [{ kind: 'accusation', by: 'p3', target: 'p2', held: 'p4', voted: true, caught: true }]);
    assert.ok(draw(S, 'h').includes('<li>Sam’s accusation of Pat was one yes short: Alex voted no. One more yes would have caught the outsider.</li>'));
    // with Jo here, not voting held it up as well: two short, which is no close call
    const T = playing('Host', 'Pat', 'Sam', 'Alex', 'Jo');
    act(T, 'p3', { type: 'accuse', id: 'p2' }, { now: T0 });
    act(T, 'h', { type: 'vote', yes: true }, { now: T0 });
    act(T, 'p4', { type: 'vote', yes: false }, { now: T0 });
    expire(T, T.deadline);
    act(T, 'p2', { type: 'guess', place: T.R.place }, { now: T0 });
    assert.deepEqual(closeCalls(cleanView(viewFor(T, 'h', T0))), []);
  });

  test('when time was up, only votes cast can have been cast differently, and never an outsider’s; failing that, one more vote for them', () => {
    // Host, Pat (the outsider) and Sam, who has gone: Host votes for Pat and Pat for Host, a tie.
    // Nobody's vote would have caught Pat; Sam's, had Sam been there, would have
    const S = playing('Host', 'Pat', 'Sam');
    expire(S, S.ends);
    gone(S, 'p3');
    act(S, 'h', { type: 'suspect', id: 'p2' }, { now: T0 });
    act(S, 'p2', { type: 'suspect', id: 'h' }, { now: T0 });
    assert.equal(S.R.end, 'escaped');
    assert.deepEqual(closeCalls(cleanView(viewFor(S, 'h', T0))), [{ kind: 'vote', near: ['p2'], more: true }]);
    const html = draw(S, 'h');
    assert.ok(html.includes('<li>When time was up, one more vote for Pat, the outsider, would have caught them.</li>'));
    assert.doesNotMatch(html, /cast differently/);
    assert.match(draw(S, 'p2'), /one more vote for you, the outsider, would have caught you\./);
    // Two outsiders: Host and Alex vote for Sam, Pat and Sam for Jo, and nobody else votes. Pat's vote,
    // moved to Sam, would have caught Sam, but Pat is on Sam's side: only one more vote would have done it
    const P = pairStarted();
    expire(P, P.ends);
    for (const [from, to] of Object.entries({ h: 'p3', p4: 'p3', p2: 'p5', p3: 'p5' })) act(P, from, { type: 'suspect', id: to }, { now: T0 });
    expire(P, P.deadline);
    assert.equal(P.R.end, 'escaped');
    assert.deepEqual(closeCalls(cleanView(viewFor(P, 'h', T0))), [{ kind: 'vote', near: ['p3'], more: true }]);
    assert.ok(draw(P, 'h').includes('<li>When time was up, one more vote for Sam, an outsider, would have caught them.</li>'));
  });

  test('with two outsiders, and not for a round called off', () => {
    const S = pairStarted();
    expire(S, S.ends);
    // Lee 3; Pat and Sam, the outsiders, 2 each
    for (const [from, to] of Object.entries({ h: 'p7', p4: 'p7', p5: 'p7', p6: 'p2', p8: 'p2', p2: 'p3', p7: 'p3', p3: 'p4' })) act(S, from, { type: 'suspect', id: to }, { now: T0 });
    assert.equal(S.R.end, 'escaped');
    assert.match(draw(S, 'h'), /<li>When time was up, one vote cast differently would have caught Pat or Sam\.<\/li>/);
    const T = started();
    act(T, 'p3', { type: 'accuse', id: 'p2' }, { now: T0 });
    act(T, 'h', { type: 'vote', yes: true }, { now: T0 });
    act(T, 'p4', { type: 'vote', yes: false }, { now: T0 });
    T.players.p4.online = false;
    T.players.p4.offlineAt = T0;
    act(T, 'h', { type: 'calloff' }, { now: T0 + TAKEOVER_AFTER });
    assert.equal(T.R.end, 'void');
    assert.doesNotMatch(draw(T, 'h'), /Close calls/);
  });
});

describe('looking through the packs', () => {
  test('in the waiting room, anyone can open a pack to see its places, and it stays open in this tab', () => {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Host');
    addPlayer(S, 'p2', 'Pat');
    for (const id of ['h', 'p2']) {
      const html = draw(S, id);
      assert.match(html, /What’s in each pack <small>tap one to see its places<\/small>/);
      for (const [pid, p] of Object.entries(PACKS)) {
        const chosen = S.settings.packs.includes(pid) ? ' · in play' : '';
        assert.ok(html.includes(`<details class="peek" id="peek-${pid}"><summary id="peeksum-${pid}">${p.name} <small>${p.places.length}${chosen}</small></summary>`), `${id}: ${pid}`);
      }
      assert.match(html, /<ul class="peeklist"><li>Airport lounge<\/li><li>Aquarium<\/li>/, 'in order, each with a capital');
      assert.match(html, /<li>New Year’s Eve party<\/li>/);
      assert.deepEqual(focusClashes(html), []);
    }
    state.local.peek = { party: true };
    const html = draw(S, 'p2');
    assert.match(html, /<details class="peek" id="peek-party" open>/);
    assert.doesNotMatch(html, /id="peek-town" open/);
    assert.doesNotMatch(draw(started(), 'h'), /class="peek"/, 'not during a game');
  });
});
