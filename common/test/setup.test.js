// Tests for a game's page as setup.js runs it (startPage: the first page, joining, the heads-up before
// the room moves, staying behind, reactions), and for dom.js's rules about redrawing it. They run on a
// small stand-in for the page (common/testing/fake-dom.js), connected through the stand-in for PeerJS.
import { resetNetwork, Peer, switchTab } from '../testing/fake-peer.js'; // also a stand-in for the browser's storage
import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, event, h } from '../testing/fake-dom.js';
import { startPage } from '../setup.js';
import { hideHeadsUp, headsUpShown } from '../overlays.js';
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
