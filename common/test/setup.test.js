// Tests for a game's page as setup.js runs it (startPage: the first page, joining, the heads-up before
// the room moves, staying behind, reactions, and between games the dock: the vote for what's next,
// tonight's standings going from room to room, and the switch for notifications), and for dom.js's rules
// about redrawing it. They run on a small stand-in for the page (common/testing/fake-dom.js), connected
// through the stand-in for PeerJS.
import { resetNetwork, Peer, switchTab } from '../testing/fake-peer.js'; // also a stand-in for the browser's storage
import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, event, h } from '../testing/fake-dom.js';
import { startPage } from '../setup.js';
import { hideHeadsUp, headsUpShown, dockShown, standingsOpen } from '../overlays.js';
import * as hostNet from '../net.js'; // the copy setup.js runs
import { noteResult, sawItEnd } from '../records.js';
import { moveRoomBox } from '../games.js';
import { keysFor, noteMovedOn } from '../storage.js';
import { codeIn } from '../page.js';
import { holdWhileBusy, rememberFocus, restoreFocus, PRESS_MAX } from '../dom.js';
import { BUILD } from '../version.js';
import * as outrank from '../../outrank/js/rules.js';
import * as crosstalk from '../../crosstalk/js/rules.js';

/** Moves time on a millisecond at a time, so timers set by other timers run too. */
const tick = (ms) => {
  for (let i = 0; i < ms; i++) mock.timers.tick(1);
};
/** Lets the page's start-up (it waits for the rest of the game's main.js) run. */
const loaded = () => Promise.resolve();
/** Lets what a click started without waiting (asking the browser about notifications) finish. */
const settled = () =>
  new Promise((r) => {
    setImmediate(r);
  });
const ORIGIN = 'https://example.test';

let win = {}; // the window's own listeners: hashchange, pagehide
let doc, loc;

/** A fresh page at `path#hash`, with a game's first page as both games have it, and an empty game screen. */
function setUp({ path = '/game-night/outrank/', hash = '' } = {}) {
  doc = installDom();
  loc = {
    origin: ORIGIN, pathname: path, search: '', hash, went: [],
    get href() {
      return this.origin + this.pathname + this.search + this.hash;
    },
    replace(u) {
      this.went.push(['replace', u]);
    },
    assign(u) {
      this.went.push(['assign', u]);
    },
  };
  /** @type {any} */ (globalThis).location = loc;
  /** @type {any} */ (globalThis).history = {
    replaceState(_s, _t, url) {
      const u = new URL(url, loc.href);
      Object.assign(loc, { pathname: u.pathname, search: u.search, hash: u.hash });
    },
  };
  win = {};
  /** @type {any} */ (globalThis).addEventListener = (type, f) => (win[type] ||= []).push(f);
  doc.body.append(
    h('form', { id: 'enter', class: 'enter' },
      h('label', { class: 'field' }, h('span', {}, 'Your name'), h('input', { id: 'name', type: 'text' })),
      h('button', { class: 'btn', type: 'button', 'data-act': 'create' }, 'Create a room'),
      h('div', { class: 'or' }, 'or join a friend’s room'),
      h('div', { class: 'joinrow' },
        h('label', { class: 'field' }, h('span', {}, 'Room code'), h('input', { id: 'code', type: 'text' })),
        h('button', { class: 'btn ghost', type: 'submit' }, 'Join room')),
      h('button', { class: 'btn ghost', type: 'button', 'data-act': 'rejoin', id: 'rejoin', hidden: true }),
      h('p', { class: 'err', id: 'err', hidden: true }),
      h('p', { id: 'lstatus', hidden: true }),
      h('button', { type: 'button', 'data-act': 'cancel', id: 'cancel', hidden: true }, 'Cancel')),
    h('div', { id: 'game', hidden: true }),
    h('div', { id: 'toast', hidden: true }),
  );
}
/** Sends the window an event (an invite link opened in this tab says hashchange). */
const fire = (type) => (win[type] || []).forEach((f) => f(event(type)));
const $ = (s) => doc.querySelector(s);

/** Starts the page, as a game's main.js does: Outrank, unless `over` says otherwise. */
function start(over = {}) {
  const page = { state: { view: null, status: '', viewAt: 0, local: {} }, views: [], api: null };
  page.api = startPage({
    game: outrank, idPrefix: 'outrank-v1-', keys: keysFor('or-'), title: 'Outrank', invitees: 'your friends',
    state: page.state, render() {}, cleanView: (v) => v, clean: outrank.clean,
    onView: (before, after) => page.views.push(after),
    ...over,
  });
  return page;
}
const asCrosstalk = { game: crosstalk, idPrefix: 'crosstalk-v1-', keys: keysFor('ct-'), title: 'Crosstalk', clean: crosstalk.clean };

/** This tab was in a room before a reload (as net.js notes it), as the host or a player. */
const wasIn = (room, host, name = host ? 'Ana' : 'Pat') =>
  window.sessionStorage.setItem('or-me', JSON.stringify({ cid: `${name.toLowerCase()}token01`, name, room, host }));

/** A stand-in host for room `room`, to say what a real one would only when it's late: it answers hello with a view. */
function fakeHost(room = 'ROOMA') {
  const peer = new Peer('outrank-v1-' + room.toLowerCase());
  const conns = [];
  peer.on('connection', (c) => c.on('data', (m) => {
    if (m.t === 'ping') return c.send({ t: 'pong' });
    if (m.t !== 'hello') return;
    conns.push(c);
    c.send({ t: 'state', v: { room, me: 'p2', host: 'p1', phase: 'lobby', players: {} }, b: BUILD });
  }));
  return { send: (m) => conns.forEach((c) => c.open && c.send(m)) };
}

let copies = 0;
/** A tab of this browser running Crosstalk, on its own copy of net.js. */
async function crosstalkTab() {
  const net = await import(`../net.js?copy=${++copies}`);
  net.init({ game: crosstalk, idPrefix: 'crosstalk-v1-', keys: keysFor('ct-') });
  return net;
}

beforeEach(() => {
  resetNetwork();
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
});
afterEach(() => {
  hideHeadsUp();
  mock.timers.reset();
});

describe('starting a game’s page', () => {
  test('going back into a room waits for the rest of the game’s main.js: its onView never runs before startPage returns', async () => {
    setUp();
    wasIn('ROOMA', true);
    const seen = [];
    // as in a game's main.js, what its onView reads is declared after startPage is called
    const page = start({ onView: () => seen.push(noted) });
    const noted = 'ready';
    assert.deepEqual(seen, [], 'not yet');
    await loaded();
    assert.ok(seen.length > 0 && seen.every((x) => x === 'ready'));
    assert.equal(page.state.view.room, 'ROOMA', 'the host is back in the room');
  });

  test('an invite link opened in a tab already on the first page fills in its code', async () => {
    setUp();
    const page = start();
    await loaded();
    $('#name').value = 'Pat';
    $('#err').textContent = 'Room codes are five letters.';
    $('#err').hidden = false;
    loc.hash = '#qwert';
    fire('hashchange');
    const join = $('#enter [type=submit]');
    assert.equal($('#code').value, 'QWERT');
    assert.equal(join.textContent, 'Join room QWERT');
    assert.ok($('#enter').classList.contains('invited'), 'joining comes first');
    assert.equal($('#err').hidden, true, 'the old error goes');
    assert.equal(doc.activeElement, join);
    // in a room, the address is that room's: the page leaves it be
    page.state.view = { room: 'QWERT' };
    loc.hash = '#ZZZZZ';
    fire('hashchange');
    assert.equal($('#code').value, 'QWERT');
  });

  test('an invite link pasted into the code box puts its code there, not “HTTPS”', async () => {
    setUp();
    start();
    await loaded();
    const code = $('#code');
    const link = event('paste', { clipboardData: { getData: () => `${ORIGIN}/game-night/outrank/#abcde` } });
    code.dispatchEvent(link);
    assert.equal(code.value, 'ABCDE');
    assert.ok(link.defaultPrevented);
    const words = event('paste', { clipboardData: { getData: () => 'no code here' } });
    code.dispatchEvent(words);
    assert.equal(words.defaultPrevented, false, 'anything else pastes as usual');
  });

  test('the code in pasted text: after # in a link, five letters alone, or in capitals in a message', () => {
    assert.equal(codeIn('https://txm3278.github.io/game-night/crosstalk/#ABCDE'), 'ABCDE');
    assert.equal(codeIn('Join my Outrank game. Room code: QWERT https://txm3278.github.io/game-night/outrank/#QWERT'), 'QWERT');
    assert.equal(codeIn('  hjkmn '), 'HJKMN');
    assert.equal(codeIn('Room code: HJKMN'), 'HJKMN');
    assert.equal(codeIn('https://txm3278.github.io/game-night/'), '');
    assert.equal(codeIn('https://example.test/#ab'), '');
    assert.equal(codeIn(undefined), '');
  });

  test('a double click doesn’t confirm a two-click button: the second click must come after a moment', async () => {
    setUp();
    const page = start();
    await loaded();
    const done = [];
    const leave = () => page.api.confirmThen('leave', () => done.push('left'));
    leave();
    tick(150);
    leave();
    assert.deepEqual(done, [], 'the second half of a double click');
    tick(400);
    leave();
    assert.deepEqual(done, ['left']);
  });
});

describe('the room moving to another game', () => {
  /** This tab as Pat, a player in a stand-in host's room. */
  async function inRoom() {
    setUp();
    const host = fakeHost();
    tick(5);
    wasIn('ROOMA', false);
    const page = start();
    await loaded();
    tick(30);
    assert.ok(page.state.view, 'in the room');
    host.send({ t: 'go-soon', game: 'crosstalk/', room: 'NEWRM', name: 'Ana', wait: 6000 });
    tick(5);
    assert.ok(headsUpShown());
    return { host, page };
  }

  test('a player goes with the others, in place of this page, so Back doesn’t offer the room that left', async () => {
    const { host } = await inRoom();
    tick(6000);
    host.send({ t: 'go', game: 'crosstalk/', room: 'NEWRM', name: 'Ana' });
    tick(5);
    assert.deepEqual(loc.went, [['replace', `${ORIGIN}/game-night/crosstalk/#NEWRM`]]);
    const go = JSON.parse(window.sessionStorage.getItem('gn-go'));
    assert.deepEqual([go.game, go.room, go.name, go.hostName], ['crosstalk/', 'NEWRM', 'Pat', 'Ana']);
  });

  test('Stay here holds even when the host’s go comes late, and the first page offers to join the others, after a reload too', async () => {
    const { host, page } = await inRoom();
    $('.headsup button').click(); // Stay here
    tick(6000 + 8000 + 1000); // no go yet: the heads-up has gone
    assert.equal(headsUpShown(), false);
    host.send({ t: 'go', game: 'crosstalk/', room: 'NEWRM', name: 'Ana' });
    tick(5);
    assert.deepEqual(loc.went, [], 'still here');
    assert.equal(page.state.view, null, 'on the first page');
    const box = $('.joinothers');
    assert.equal(box.querySelector('p').textContent, 'Ana took everyone else to Crosstalk, room NEWRM.');
    assert.equal(doc.activeElement, box.querySelector('button'), 'its button ready to press');
    assert.equal($('#code').value, '', 'the code box doesn’t hold the room that left');
    // reloaded, the page offers it again
    setUp();
    start();
    await loaded();
    const again = $('.joinothers');
    assert.ok(again, 'still offered');
    again.querySelector('button').click();
    assert.deepEqual(loc.went, [['replace', `${ORIGIN}/game-night/crosstalk/#NEWRM`]]);
    assert.equal(window.sessionStorage.getItem('gn-others'), null, 'offered until taken up');
  });

  test('joining the others long after they’ve gone says the room isn’t open any more', async () => {
    setUp({ path: '/game-night/outrank/' });
    window.sessionStorage.setItem('gn-others', JSON.stringify({ game: 'crosstalk/', room: 'NEWRM', host: 'Ana', name: 'Pat', from: 'outrank/', at: Date.now() }));
    start();
    await loaded();
    $('.joinothers button').click();
    setUp({ path: '/game-night/crosstalk/', hash: '#NEWRM' });
    const page = start(asCrosstalk);
    await loaded();
    tick(5000);
    assert.match(page.state.status, /Waiting for Ana/);
    tick(20000);
    assert.equal($('#err').textContent, 'That room isn’t open any more.');
    assert.equal(page.state.status, '');
  });

  test('the host reopens the room it picked, though another tab changed the browser’s last room meanwhile', async () => {
    // earlier tonight, in a tab since closed, this browser hosted a Crosstalk room and went on from it with everyone
    switchTab('earlier');
    const ct = await crosstalkTab();
    ct.host({ cid: 'anatoken01', name: 'Ana', room: null, host: true }, 'QWERT', false);
    tick(10);
    ct.send({ type: 'chat', text: 'from earlier tonight' });
    noteMovedOn(keysFor('ct-'), JSON.parse(window.sessionStorage.getItem('ct-me')));
    ct.stepOut();
    // now, in this tab, it hosts an Outrank room, and takes everyone back
    switchTab('now');
    setUp();
    wasIn('ROOMA', true);
    start();
    await loaded();
    $('#game').append(h('button', { 'data-act': 'move-game', 'data-game': 'crosstalk/' }));
    $('[data-act=move-game]').click();
    tick(500);
    $('[data-act=move-game]').click();
    assert.equal($('.headsup .hu-msg').textContent, 'Taking everyone back to Crosstalk, room QWERT');
    // another tab of the browser goes into a Crosstalk room of its own during the heads-up
    window.localStorage.setItem('ct-last', JSON.stringify({ cid: 'zedtoken01', name: 'Zed', room: 'ZZZZZ', host: true, at: Date.now() }));
    tick(6500);
    assert.deepEqual(loc.went, [['replace', `${ORIGIN}/game-night/crosstalk/#QWERT`]]);
    setUp({ path: '/game-night/crosstalk/', hash: '#QWERT' });
    const page = start(asCrosstalk);
    await loaded();
    tick(20);
    const saved = JSON.parse(window.localStorage.getItem('ct-host-QWERT'));
    assert.equal(page.state.view.room, 'QWERT');
    assert.equal(page.state.view.me, saved.secrets.anatoken01, 'as the same host');
    assert.ok(saved.chat.some((m) => m.text === 'from earlier tonight'), 'the room as it was');
  });
});

describe('reactions', () => {
  test('past what the host passes on at once, the row dims until the next can go', async () => {
    setUp();
    wasIn('ROOMA', true);
    start();
    await loaded();
    $('#game').append(h('button', { 'data-act': 'react', 'data-emoji': '👏' }));
    const tap = () => $('[data-act=react]').click();
    for (let i = 0; i < 4; i++) tap();
    assert.equal(doc.body.classList.contains('reactrest'), false);
    tap();
    assert.equal(doc.body.classList.contains('reactrest'), true);
    assert.equal(doc.body.querySelectorAll('.float').length, 4, 'the fifth didn’t go');
    tick(4000);
    assert.equal(doc.body.classList.contains('reactrest'), false);
    tap();
    assert.equal(doc.body.classList.contains('reactrest'), false);
  });
});

describe('between games', () => {
  /** The finished game in a view, as a game's page notes it (Outrank's own does the same, from its view). @returns {import('../records.js').Result} */
  const resultIn = (v) => ({
    game: 'outrank/', key: `${v.room}:${v.gameId}`, room: v.room, outcome: 'won', summary: '',
    players: [v.final.names.R, v.final.names.B], winners: v.winner === 'draw' ? [] : [v.final.names[v.winner]],
  });
  /** This tab hosting room ROOMA as Ana, its page noting each game it sees end, and Pat playing in another browser. */
  async function hosting() {
    setUp();
    wasIn('ROOMA', true);
    const page = start({
      onView(before, after) {
        page.views.push(after);
        if (sawItEnd(before, after)) noteResult(resultIn(after));
      },
    });
    await loaded();
    tick(10);
    const pat = { net: await import(`../net.js?copy=${++copies}`), view: null, nights: [], counts: [] };
    pat.net.init({
      game: outrank, idPrefix: 'outrank-v1-', keys: keysFor('pat-'),
      onUpdate(p) {
        if ('view' in p) pat.view = p.view;
      },
      onNight: (n) => pat.nights.push(n),
      onVotes: (v) => pat.counts.push(v),
    });
    pat.net.join({ cid: 'pattoken0001', name: 'Pat', room: null, host: false }, 'ROOMA');
    tick(30);
    return { page, pat };
  }
  let starts = 0;
  /** The host starts a game. Each start is told apart, so net.js doesn't take one as the second click of a double click. */
  const startGame = () => {
    hostNet.send({ type: 'start', n: ++starts });
    tick(10);
  };
  /** A game in the room, which Pat resigns. */
  function playOne(pat) {
    startGame();
    pat.net.send({ type: 'resign', n: starts });
    tick(10);
  }
  const voteFor = (game) => $(`.dock [data-vote="${game}"]`);
  afterEach(() => {
    delete /** @type {any} */ (globalThis).Notification;
  });

  test('after a game, “What next?” asks everyone, and the host sees the count beside the buttons to move', async () => {
    const { page, pat } = await hosting();
    assert.equal(dockShown(), false, 'nothing in the waiting room before a game');
    playOne(pat);
    assert.equal(page.state.view.phase, 'over');
    assert.ok(dockShown());
    assert.equal(voteFor('outrank/').textContent, 'Same again', 'this game first');
    assert.equal(voteFor('crosstalk/').textContent, 'Crosstalk');
    pat.net.vote('crosstalk/');
    tick(300);
    assert.equal(voteFor('crosstalk/').getAttribute('aria-label'), 'Crosstalk: 1 vote');
    assert.match(voteFor('crosstalk/').textContent, /^Crosstalk1$/, 'its count by its name');
    assert.match(moveRoomBox('outrank/', null), /Votes for what’s next: Crosstalk 1/);
    voteFor('outrank/').click();
    assert.equal(voteFor('outrank/').getAttribute('aria-pressed'), 'true');
    tick(300);
    assert.deepEqual(pat.counts.at(-1), { 'crosstalk/': 1, 'outrank/': 1 });
    voteFor('outrank/').click(); // again: taken back
    tick(300);
    assert.equal(voteFor('outrank/').getAttribute('aria-pressed'), 'false');
    assert.deepEqual(pat.counts.at(-1), { 'crosstalk/': 1 });
    // the next game starts: the dock goes, and the vote is over
    startGame();
    tick(300);
    assert.equal(dockShown(), false);
    assert.deepEqual(pat.counts.at(-1), {});
  });

  test('the vote can be put away, its button keeping focus close by, and it’s back for the next result', async () => {
    const { pat } = await hosting();
    playOne(pat);
    $('.dock .dk-shut').click();
    assert.equal($('.dock .dk-vote').hidden, true);
    const again = $('.dock [data-dock=vote]');
    assert.equal(again.hidden, false);
    assert.equal(doc.activeElement, again, 'focus on the button that brings it back');
    again.click();
    assert.equal($('.dock .dk-vote').hidden, false);
    assert.equal(doc.activeElement, voteFor('outrank/'));
    $('.dock .dk-shut').click();
    playOne(pat);
    assert.equal($('.dock .dk-vote').hidden, false, 'a new result asks again');
  });

  test('the vote slides in as a result arrives, but not for someone who arrives on the result', async () => {
    // Ana hosts in another browser; this tab is Pat's
    const ana = await import(`../net.js?copy=${++copies}`);
    ana.init({ game: outrank, idPrefix: 'outrank-v1-', keys: keysFor('ana-') });
    ana.host({ cid: 'anatoken0001', name: 'Ana', room: null, host: true }, 'ROOMA', false);
    tick(10);
    setUp();
    wasIn('ROOMA', false);
    let page = start();
    await loaded();
    tick(30);
    ana.send({ type: 'start', n: ++starts });
    tick(10);
    hostNet.send({ type: 'resign', n: starts });
    tick(10);
    assert.equal(page.state.view.phase, 'over');
    assert.ok($('.dock .dk-vote').classList.contains('in'));
    tick(500);
    assert.ok(!$('.dock .dk-vote').classList.contains('in'), 'once');
    ana.vote('crosstalk/');
    voteFor('whereabouts/').click();
    tick(300);
    // Pat's page, reloaded on the result screen: everything it knew goes with it
    hostNet.stepOut();
    setUp();
    wasIn('ROOMA', false);
    page = start();
    await loaded();
    tick(50);
    assert.equal(page.state.view.phase, 'over');
    assert.ok(dockShown());
    assert.ok(!$('.dock .dk-vote').classList.contains('in'));
    assert.equal(voteFor('crosstalk/').getAttribute('aria-label'), 'Crosstalk: 1 vote', 'the count as it is');
    assert.equal(voteFor('whereabouts/').getAttribute('aria-pressed'), 'true', 'Pat’s own vote, as the host has it');
    voteFor('whereabouts/').click(); // taken back
    tick(300);
    assert.equal(voteFor('whereabouts/').getAttribute('aria-label'), 'Whereabouts: 0 votes');
  });

  test('a vote tapped too often waits a moment, and says so', async () => {
    const { pat } = await hosting();
    playOne(pat);
    for (let i = 0; i < hostNet.VOTE_MAX; i++) voteFor('crosstalk/').click();
    assert.equal(voteFor('crosstalk/').getAttribute('aria-pressed'), 'false', 'tapped an even number of times');
    voteFor('crosstalk/').click();
    assert.equal(voteFor('crosstalk/').getAttribute('aria-pressed'), 'false', 'not this time');
    assert.match($('#toast').textContent, /Wait a moment before you vote again/);
    tick(hostNet.VOTE_WINDOW);
    voteFor('crosstalk/').click();
    assert.equal(voteFor('crosstalk/').getAttribute('aria-pressed'), 'true');
  });

  test('alone with the practice bot, nobody is asked what next', async () => {
    setUp();
    wasIn('ROOMA', true);
    const page = start();
    await loaded();
    tick(10);
    hostNet.send({ type: 'bot', seat: 'B' });
    startGame();
    hostNet.send({ type: 'resign', n: starts });
    tick(10);
    assert.equal(page.state.view.phase, 'over');
    assert.equal(dockShown(), false, 'no vote, and a practice game isn’t in the standings');
  });

  test('back in the waiting room after a result, the votes are gone: from the host’s box at once, and from everyone’s count', async () => {
    const { pat } = await hosting();
    playOne(pat);
    pat.net.vote('crosstalk/');
    tick(300);
    assert.match(moveRoomBox('outrank/', null), /Votes for what’s next: Crosstalk 1/);
    hostNet.send({ type: 'reset' });
    assert.doesNotMatch(moveRoomBox('outrank/', null), /nextvotes/, 'the box drawn with the waiting room has none');
    tick(300);
    assert.deepEqual(pat.counts.at(-1), {});
  });

  test('the heads-up takes the dock’s place, and if the move is called off the dock is back', async () => {
    const { pat } = await hosting();
    playOne(pat);
    $('#game').append(h('button', { 'data-act': 'move-game', 'data-game': 'crosstalk/' }));
    $('[data-act=move-game]').click();
    tick(500);
    $('[data-act=move-game]').click();
    assert.ok(headsUpShown());
    assert.equal(dockShown(), false);
    $('.headsup button').click(); // Call it off
    assert.ok(dockShown());
  });

  test('“Pick for us” goes where the most votes are, after “Sure?” and the heads-up; a tie is tossed once; the same again stays', async () => {
    const { page, pat } = await hosting();
    playOne(pat);
    $('#game').append(h('button', { 'data-act': 'pick-voted' })); // as moveRoomBox draws it, once someone has voted
    $('[data-act=pick-voted]').click();
    assert.match($('#toast').textContent, /Nobody has voted yet/);
    // Pat wants Crosstalk, the host Whereabouts: a tie, and the toss says Whereabouts
    pat.net.vote('crosstalk/');
    voteFor('whereabouts/').click();
    tick(300);
    const toss = mock.method(Math, 'random', () => 0.99);
    $('[data-act=pick-voted]').click();
    assert.equal(page.state.local.arm.key, 'pick:whereabouts/');
    assert.match(moveRoomBox('outrank/', page.state.local.arm), /Sure\? Take everyone to Whereabouts/);
    // asked again after "Sure?" has gone by, it doesn't toss again (its time set back, rather than waited out: a
    // tab left from the test before would reconnect as Pat after a few seconds)
    toss.mock.mockImplementation(() => 0);
    page.state.local.arm.at -= 3500;
    assert.doesNotMatch(moveRoomBox('outrank/', page.state.local.arm), /Sure\?/);
    $('[data-act=pick-voted]').click();
    assert.equal(page.state.local.arm.key, 'pick:whereabouts/');
    tick(500);
    $('[data-act=pick-voted]').click();
    assert.ok(headsUpShown());
    assert.match($('.headsup .hu-msg').textContent, /Taking everyone to Whereabouts/);
    $('.headsup button').click(); // Call it off
    // the most votes for the same again: nobody goes, and the host is told to start the next game
    voteFor('outrank/').click();
    pat.net.vote('outrank/');
    tick(300);
    $('[data-act=pick-voted]').click();
    assert.equal(headsUpShown(), false);
    assert.match($('#toast').textContent, /The most votes are for the same again/);
    toss.mock.restore();
  });

  test('tonight’s standings: the host’s page adds each game, everyone sees them, and they go along to the next game', async () => {
    const { pat } = await hosting();
    assert.equal(pat.nights.at(-1) ?? null, null);
    playOne(pat);
    const both = [{ name: 'Ana', played: 1, won: 1, drawn: 0 }, { name: 'Pat', played: 1, won: 0, drawn: 0 }];
    assert.deepEqual(pat.nights.at(-1), { games: { 'outrank/': 1 }, rows: both, by: { 'outrank/': both } });
    const button = $('.dock [data-dock=standings]');
    assert.equal(button.hidden, false);
    button.click();
    assert.ok(standingsOpen());
    const rows = doc.querySelectorAll('.nightdlg tbody tr').map((tr) => tr.textContent);
    assert.deepEqual(rows, ['Ana (you)11', 'Pat01']);
    assert.equal($('.nightdlg p').textContent, '1 game: Outrank 1');
    $('.nightdlg [data-night=close]').click();
    assert.equal(standingsOpen(), false);
    assert.equal(doc.activeElement, $('.dock [data-dock=standings]'), 'focus back on its button');
    // the host takes everyone to Crosstalk, where a new room opens with the night so far
    $('#game').append(h('button', { 'data-act': 'move-game', 'data-game': 'crosstalk/' }));
    $('[data-act=move-game]').click();
    tick(500);
    $('[data-act=move-game]').click();
    tick(6500);
    const go = JSON.parse(window.sessionStorage.getItem('gn-go'));
    assert.deepEqual(go.night.games, { 'outrank/': 1 });
    setUp({ path: '/game-night/crosstalk/', hash: '#' + go.room });
    start(asCrosstalk);
    await loaded();
    tick(20);
    assert.ok(dockShown(), 'in the new waiting room, with the standings');
    $('.dock [data-dock=standings]').click();
    assert.deepEqual(doc.querySelectorAll('.nightdlg tbody tr').map((tr) => tr.textContent), ['Ana (you)11', 'Pat01']);
    const saved = JSON.parse(window.localStorage.getItem('ct-host-' + go.room));
    assert.deepEqual(saved.night.games, { 'outrank/': 1 }, 'kept with the new room');
  });

  test('tonight’s standings: the host joins two names from their window, everyone sees one row, and Undo takes it back', async () => {
    const { pat } = await hosting();
    playOne(pat);
    // earlier tonight, Pat played as Patty, and won a game against Ana
    hostNet.addResult({ game: 'outrank/', key: 'EARLY:1', room: 'EARLY', outcome: 'lost', summary: '', players: ['Ana', 'Patty'], winners: ['Patty'] });
    tick(10);
    $('.dock [data-dock=standings]').click();
    const rows = () => doc.querySelectorAll('.nightdlg tbody tr').map((tr) => tr.textContent);
    assert.deepEqual(rows(), ['Patty11', 'Ana (you)12', 'Pat01']);
    assert.equal($('.nightsame').hidden, false, 'the host has the way to join names');
    assert.deepEqual($('#night-name').children.map((o) => o.textContent), ['Ana', 'Pat', 'Patty']);
    // Ana and Pat played together: two people
    $('#night-name').value = 'Ana';
    $('#night-as').value = 'Pat';
    $('.nightdlg [data-night=join]').click();
    assert.match($('.nightsame [role=status]').textContent, /Ana and Pat played in the same game/);
    $('#night-name').value = 'Patty';
    $('.nightdlg [data-night=join]').focus();
    $('.nightdlg [data-night=join]').click();
    tick(10);
    assert.equal($('.nightsame [role=status]').textContent, 'Patty counts as Pat now, for everyone in the room.');
    assert.deepEqual(rows(), ['Ana (you)12', 'Pat12'], 'one row for Pat');
    assert.deepEqual(pat.nights.at(-1).joins, [{ name: 'Patty', as: 'Pat' }], 'on Pat’s screen too');
    assert.equal($('.nightsame .joins').textContent, 'Patty counts as Pat. Undo');
    assert.equal(doc.activeElement, $('.nightdlg [data-night=join]'), 'focus stays on Join');
    // undone, with no other join to go on to, focus goes to the way to join names
    $('.nightsame [data-unjoin]').click();
    tick(10);
    assert.deepEqual(rows(), ['Patty11', 'Ana (you)12', 'Pat01']);
    assert.equal($('.nightsame [role=status]').textContent, 'Patty counts as someone of their own again.');
    assert.equal(pat.nights.at(-1).joins, undefined);
    assert.equal(doc.activeElement, $('.nightsame summary'), 'focus goes on to the way to join names');
  });

  test('tonight’s standings name the best pair, once two people have won together twice', async () => {
    await hosting();
    /** @returns {import('../records.js').Result} */
    const game = (n) => ({ game: 'crosstalk/', key: `CT:${n}`, room: 'CT', outcome: 'won', summary: '', players: ['Ana', 'Bo', 'Cy', 'Di'], winners: ['Ana', 'Bo'] });
    hostNet.addResult(game(1));
    tick(10);
    $('.dock [data-dock=standings]').click();
    assert.equal($('.nightdlg .nightpair').hidden, true, 'not after one win together');
    hostNet.addResult(game(2));
    tick(10);
    assert.equal($('.nightdlg .nightpair').hidden, false);
    assert.equal($('.nightdlg .nightpair').textContent, 'Best pair tonight: Ana and Bo, with 2 wins together');
  });

  test('the picture of the standings: what became of it is said in their window, and it’s named after the day where the player is', async () => {
    const { pat } = await hosting();
    // a canvas that draws nothing, and a record of the links the page clicks to save a file
    const saves = [];
    let blank = false; // the canvas fails to make the picture
    const create = doc.createElement;
    doc.createElement = (tag) => {
      if (tag === 'canvas') {
        const ctx = new Proxy({ measureText: (s) => ({ width: String(s).length * 10 }) }, { get: (o, k) => (k in o ? o[k] : () => {}), set: () => true });
        return { getContext: () => ctx, toBlob: (done) => done(blank ? null : new Blob(['png'])) };
      }
      const el = create(tag);
      if (tag === 'a') saves.push(el);
      return el;
    };
    // an evening in California: the day there is the 31st, though in UTC it's already New Year's Day
    const tz = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
    try {
      playOne(pat);
      $('.dock [data-dock=standings]').click();
      const said = () => $('.nightdlg .dk-said').textContent;
      assert.equal(said(), '');
      $('.nightdlg [data-night=picture]').click();
      await settled();
      assert.match(said(), /Saved a picture of tonight’s standings/, 'said in the window, where it can be read');
      assert.doesNotMatch($('#toast').textContent, /picture/, 'not in a toast behind it');
      assert.equal(saves.find((a) => a.download)?.download, 'game-night-standings-1969-12-31.png');
      // closed before the picture is saved: a toast says it, since the window can't
      $('.nightdlg [data-night=picture]').click();
      $('.nightdlg [data-night=close]').click();
      await settled();
      assert.equal($('#toast').hidden, false);
      assert.match($('#toast').textContent, /Saved a picture/);
      // opened again, the line starts empty; a picture that can't be made is said there too
      $('.dock [data-dock=standings]').click();
      assert.equal(said(), '');
      blank = true;
      playOne(pat); // the standings change, so the picture is made again
      $('.nightdlg [data-night=picture]').click();
      await settled();
      assert.match(said(), /couldn’t make the picture/);
      $('.nightdlg [data-night=close]').click();
    } finally {
      doc.createElement = create;
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    }
  });

  test('where the browser has notifications, the first page and the dock have a switch for them, which asks only when switched on', async () => {
    let asked = 0;
    /** @type {any} */ (globalThis).Notification = class {
      static permission = 'default';
      static requestPermission() {
        asked++;
        this.permission = 'granted';
        return Promise.resolve('granted');
      }
    };
    setUp();
    start();
    await loaded();
    const b = $('#notifyme');
    assert.ok(b, 'on the first page');
    assert.equal(b.getAttribute('aria-pressed'), 'false');
    assert.equal(asked, 0, 'not asked just for opening the page');
    b.click();
    await settled();
    assert.equal(asked, 1);
    assert.equal(b.getAttribute('aria-pressed'), 'true');
    assert.match($('#toast').textContent, /notification when it’s your turn/);
    assert.equal(window.localStorage.getItem('gn-notify'), 'true');
    b.click();
    await settled();
    assert.equal(b.getAttribute('aria-pressed'), 'false');
    assert.equal(asked, 1);
  });

  test('in a room, the switch for notifications is in the dock between games, and away during a game', async () => {
    /** @type {any} */ (globalThis).Notification = class {
      static permission = 'granted';
      static requestPermission = () => Promise.resolve('granted');
    };
    window.localStorage.setItem('gn-notify', 'true');
    const { pat } = await hosting();
    const b = $('.dock [data-dock=notify]');
    assert.ok(dockShown(), 'in the waiting room');
    assert.equal(b.hidden, false);
    assert.equal(b.getAttribute('aria-pressed'), 'true');
    startGame();
    assert.equal(dockShown(), false);
    pat.net.send({ type: 'resign', n: starts });
    tick(10);
    assert.ok(dockShown());
    b.click();
    await settled();
    assert.equal(b.getAttribute('aria-pressed'), 'false', 'switched off from the dock');
  });

  test('the room moving to another game takes away a notification from the room it left', async () => {
    const N = class {
      static permission = 'granted';
      static requestPermission = () => Promise.resolve('granted');
      constructor(title) {
        Object.assign(this, { title, closed: false });
      }
      close() {
        this.closed = true;
      }
    };
    /** @type {any} */ (globalThis).Notification = N;
    window.localStorage.setItem('gn-notify', 'true');
    const { pat } = await hosting();
    playOne(pat);
    const { notify } = await import('../notify.js');
    await notify('● Rematch?', { hidden: true }); // shown while the host's page was out of sight
    $('#game').append(h('button', { 'data-act': 'move-game', 'data-game': 'crosstalk/' }));
    $('[data-act=move-game]').click();
    tick(500);
    $('[data-act=move-game]').click();
    let shown = null;
    N.prototype.close = function () {
      shown = this;
      this.closed = true;
    };
    tick(6500);
    assert.equal(loc.went.length, 1, 'gone to the new room');
    assert.equal(shown?.title, 'Rematch?', 'a tap on it would have opened the room that went');
  });

  test('a browser that refuses notifications says so, and one without them shows no switch', async () => {
    /** @type {any} */ (globalThis).Notification = class {
      static permission = 'denied';
      static requestPermission = () => Promise.resolve('denied');
    };
    setUp();
    start();
    await loaded();
    assert.match($('.notifyme small').textContent, /blocks notifications/);
    $('#notifyme').click();
    await settled();
    assert.match($('#toast').textContent, /allow them in its settings/);
    assert.equal($('#notifyme').getAttribute('aria-pressed'), 'false');
    delete /** @type {any} */ (globalThis).Notification;
    setUp();
    start();
    await loaded();
    assert.equal($('#notifyme'), null);
  });
});

describe('redrawing the game', () => {
  /** A game screen with a text field and a button, and a redraw that counts. */
  function screen() {
    setUp();
    const game = $('#game');
    game.append(h('input', { id: 'note', type: 'text' }), h('button', { 'data-act': 'lock' }), h('button', { class: 'next', 'data-act': 'next' }));
    const page = { drawn: 0 };
    page.held = holdWhileBusy(() => page.drawn++);
    return page;
  }

  test('a redraw waits while a button is pressed, until its click, whose own handler can draw at once', () => {
    const page = screen();
    const button = $('[data-act=lock]');
    button.dispatchEvent(event('pointerdown'));
    assert.equal(page.held(), true, 'a view arriving now (the text field’s change, on the host’s page) waits');
    button.dispatchEvent(event('pointerup'));
    assert.equal(page.held(), true, 'until the click');
    const atClick = [];
    doc.addEventListener('click', () => atClick.push(page.held()));
    button.click();
    assert.deepEqual(atClick, [false]);
    assert.equal(page.drawn, 0);
    tick(1);
    assert.equal(page.drawn, 1, 'what waited is drawn just after');
  });

  test('a press without a click lets go soon after the pointer comes up, and a lost one after a while', () => {
    const page = screen();
    const button = $('[data-act=lock]');
    button.dispatchEvent(event('pointerdown'));
    button.dispatchEvent(event('pointerup'));
    page.held();
    tick(500);
    assert.equal(page.held(), false);
    assert.equal(page.drawn, 1);
    button.dispatchEvent(event('pointerdown')); // and the pointer's coming up is never heard
    page.held();
    tick(PRESS_MAX);
    assert.equal(page.held(), false);
    assert.equal(page.drawn, 2);
    $('#toast').dispatchEvent(event('pointerdown'));
    assert.equal(page.held(), false, 'a press outside the game doesn’t hold it');
  });

  test('focus goes on to the next button when a button goes, but not when a text field does', () => {
    screen();
    /** @type {any} */ (globalThis).CSS ??= { escape: (s) => s };
    $('#note').focus();
    let f = rememberFocus();
    $('#note').remove(); // the round's results arrived while a note was being typed
    restoreFocus(f, '#game .next');
    assert.notEqual(doc.activeElement, $('.next'), 'Space or Enter, meant for the note, mustn’t press it');
    $('[data-act=lock]').focus();
    f = rememberFocus();
    $('[data-act=lock]').remove();
    restoreFocus(f, '#game .next');
    assert.equal(doc.activeElement, $('.next'));
  });
});
