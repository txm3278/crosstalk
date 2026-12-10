// Tests for notifications on your turn (common/notify.js, and attention.js, which asks for them): asked
// for only when the player switches them on, shown only while the page is out of sight, through the
// service worker where there is one (sw.js), and nothing at all where the browser has none.
import '../testing/fake-peer.js'; // a stand-in for the browser's storage
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { installDom } from '../testing/fake-dom.js';
import { notifySupported, notifyOn, notifyBlocked, switchNotify, notify, clearNotifications, notifyFrom, registerWorker } from '../notify.js';

/** Lets what a page started without waiting (a notification on its way) finish. */
const settled = () =>
  new Promise((r) => {
    setImmediate(r);
  });

/** A stand-in for the browser's Notification: it notes each one shown, and what was asked. */
function fakeNotifications(permission = 'default', answer = 'granted') {
  const N = class {
    static permission = permission;
    static asked = 0;
    static made = [];
    static requestPermission() {
      N.asked++;
      N.permission = answer;
      return Promise.resolve(answer);
    }
    constructor(title, options) {
      Object.assign(this, { title, options, closed: false });
      N.made.push(this);
    }
    close() {
      this.closed = true;
    }
  };
  /** @type {any} */ (globalThis).Notification = N;
  return N;
}

/**
 * A stand-in for a phone's service workers: what was registered, and the notifications shown through it.
 * With `active: false`, the worker is registered but not running yet: it shows nothing (a real one refuses)
 * until start() runs it, and `ready` waits for that, as the browser's does.
 */
function fakeWorkers({ registered = true, active = true } = {}) {
  const shown = [];
  let start = () => {};
  const reg = {
    active: active ? {} : null,
    showNotification: async (title, options) => {
      if (!reg.active) throw new TypeError('No active registration.');
      shown.push({ title, options, closed: false, data: options.data, close() {
        this.closed = true;
      } });
    },
    getNotifications: async ({ tag }) => shown.filter((n) => n.options.tag === tag && !n.closed),
  };
  const sw = {
    registered: [],
    register: async (url, options) => {
      sw.registered.push({ url, options });
      return reg;
    },
    getRegistration: async () => (registered ? reg : undefined),
    ready: new Promise((r) => {
      start = () => {
        reg.active = {};
        r(reg);
      };
      if (active) start();
    }),
  };
  return { nav: { serviceWorker: sw }, sw, shown, start: () => start() };
}

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  delete /** @type {any} */ (globalThis).Notification;
});

describe('notifications on your turn', () => {
  test('a browser without them offers nothing, and nothing happens', async () => {
    assert.equal(notifySupported(), false);
    assert.equal(notifyOn(), false);
    assert.equal(notifyBlocked(), false);
    assert.equal(await switchNotify(true), 'unsupported');
    assert.equal(await notify('● Your turn', { hidden: true }), false);
  });

  test('switching on asks the browser once, then remembers; switching off doesn’t ask', async () => {
    const N = fakeNotifications('default', 'granted');
    assert.equal(notifySupported(), true);
    assert.equal(N.asked, 0, 'not asked before the player switches them on');
    assert.equal(notifyOn(), false);
    assert.equal(await switchNotify(true), 'on');
    assert.equal(N.asked, 1);
    assert.equal(notifyOn(), true);
    assert.equal(await switchNotify(false), 'off');
    assert.equal(notifyOn(), false);
    assert.equal(await switchNotify(true), 'on');
    assert.equal(N.asked, 1, 'the browser said yes already');
  });

  test('a no from the browser, or no answer, leaves them off and says which', async () => {
    fakeNotifications('default', 'denied');
    assert.equal(await switchNotify(true), 'blocked');
    assert.equal(notifyOn(), false);
    assert.equal(notifyBlocked(), true);
    fakeNotifications('default', 'default');
    assert.equal(await switchNotify(true), 'dismissed');
    assert.equal(notifyOn(), false);
  });

  test('the service worker is registered at the site’s root, always fetched afresh', async () => {
    fakeNotifications('granted');
    const { nav, sw } = fakeWorkers();
    await registerWorker(nav);
    assert.equal(sw.registered.length, 1);
    const { url, options } = sw.registered[0];
    assert.match(url, /\/sw\.js$/);
    assert.ok(!url.includes('/common/'), 'beside index.html, so every game is in its scope');
    assert.equal(options.updateViaCache, 'none');
    assert.equal(new URL('sw.js', options.scope).href, url);
    assert.equal(await registerWorker({}), null, 'a browser without service workers: nothing');
  });

  test('one shows only while the page is out of sight, through the worker, with the game’s name', async () => {
    fakeNotifications('granted');
    await switchNotify(true);
    const { nav, shown } = fakeWorkers();
    notifyFrom('Crosstalk');
    assert.equal(await notify('● Clues are in: time to guess', { hidden: false }, nav), false, 'in sight: the page says it itself');
    assert.equal(await notify('● Clues are in: time to guess', { hidden: true }, nav), true);
    assert.equal(shown.length, 1);
    assert.equal(shown[0].title, 'Clues are in: time to guess');
    assert.equal(shown[0].options.body, 'Crosstalk');
    assert.equal(shown[0].options.tag, 'gn-turn', 'the next takes its place');
    await switchNotify(false);
    assert.equal(await notify('● Your turn', { hidden: true }, nav), false, 'switched off');
  });

  test('without the worker, a computer’s browser shows it directly; a phone’s, which won’t, shows nothing and doesn’t complain', async () => {
    const N = fakeNotifications('granted');
    await switchNotify(true);
    const { nav } = fakeWorkers({ registered: false });
    assert.equal(await notify('● Your turn', { hidden: true }, nav), true);
    assert.equal(N.made.length, 1);
    assert.equal(N.made[0].title, 'Your turn');
    /** @type {any} */ (globalThis).Notification = class extends N {
      constructor() {
        super('', {});
        throw new TypeError('Illegal constructor. Use ServiceWorkerRegistration.showNotification() instead.');
      }
    };
    assert.equal(await notify('● Your turn', { hidden: true }, nav), false);
  });

  test('back in view, the page takes away the notifications it showed, but not another tab’s', async () => {
    fakeNotifications('granted');
    await switchNotify(true);
    const { nav, shown } = fakeWorkers();
    /** @type {any} */ (globalThis).location = { href: 'https://example.test/game-night/outrank/#ROOMA' };
    await notify('● Your turn', { hidden: true }, nav);
    /** @type {any} */ (globalThis).location = { href: 'https://example.test/game-night/crosstalk/#ROOMB' };
    await notify('● Your turn to write clues', { hidden: true }, nav);
    await clearNotifications({}, nav);
    assert.deepEqual(shown.map((n) => n.closed), [false, true]);
    await clearNotifications({ all: true }, nav); // the room moved to another game
    assert.deepEqual(shown.map((n) => n.closed), [true, true], 'with all, every one of the site’s goes');
    delete /** @type {any} */ (globalThis).location;
  });

  test('a worker registered a moment ago, not running yet, shows it once it is', async () => {
    fakeNotifications('granted');
    await switchNotify(true);
    const { nav, shown, start } = fakeWorkers({ active: false });
    const going = notify('● Your turn', { hidden: true }, nav);
    await settled();
    assert.equal(shown.length, 0, 'waiting for the worker');
    start();
    assert.equal(await going, true);
    assert.equal(shown.length, 1);
  });

  test('a page back in view while the browser found its worker shows nothing: it says it itself', async () => {
    const N = fakeNotifications('granted');
    await switchNotify(true);
    const doc = { hidden: true };
    const { nav, shown, start } = fakeWorkers({ active: false });
    const going = notify('● Your turn', doc, nav);
    await settled();
    doc.hidden = false;
    start();
    assert.equal(await going, false);
    assert.equal(shown.length, 0);
    const direct = fakeWorkers({ registered: false });
    doc.hidden = true;
    const directly = notify('● Your turn', doc, direct.nav);
    doc.hidden = false; // before the browser said there's no worker
    assert.equal(await directly, false);
    assert.equal(N.made.length, 0);
  });
});

describe('the tab’s title and notifications together', () => {
  test('when the title flashes for a hidden page, a notification goes too, and coming back takes it away', async () => {
    const doc = installDom();
    const N = fakeNotifications('granted');
    await switchNotify(true);
    const { getAttention } = await import('../attention.js');
    /** @type {any} */ (doc).hidden = false;
    getAttention('● Your turn');
    await settled();
    assert.equal(N.made.length, 0, 'a page in sight shows its own news');
    /** @type {any} */ (doc).hidden = true;
    getAttention('● Your turn');
    await settled();
    assert.equal(N.made.length, 1, 'Node has no service worker: shown directly');
    assert.equal(N.made[0].title, 'Your turn');
    /** @type {any} */ (doc).hidden = false;
    for (const f of /** @type {any} */ (doc).listeners.visibilitychange) f();
    await settled();
    assert.equal(N.made[0].closed, true);
    delete globalThis.document;
  });

  test('when the moment passes while the page is away (the game’s title moves on), the flashing stops and the notification goes', async () => {
    const doc = installDom();
    const N = fakeNotifications('granted');
    await switchNotify(true);
    const { getAttention, setTitle } = await import('../attention.js');
    /** @type {any} */ (doc).title = 'Outrank';
    setTitle('Bo’s turn · Outrank');
    /** @type {any} */ (doc).hidden = true;
    // as every game's page does with a view that needs the player: attention first, then the title for it
    getAttention('● Your turn');
    setTitle('Your turn · Outrank');
    await settled();
    assert.equal(N.made.length, 1);
    assert.equal(/** @type {any} */ (doc).title, '● Your turn', 'flashing');
    setTitle('Your turn · Outrank'); // a chat message, say: still their turn
    assert.equal(N.made[0].closed, false);
    setTitle('Bo’s turn · Outrank'); // their turn's time ran out
    await settled();
    assert.equal(N.made[0].closed, true);
    assert.equal(/** @type {any} */ (doc).title, 'Bo’s turn · Outrank', 'the title says what’s happening now');
    delete globalThis.document;
  });
});

describe('the service worker', () => {
  const code = readFileSync(new URL('../../sw.js', import.meta.url), 'utf8');

  /** Runs sw.js in a stand-in for a service worker's world, with these tabs open. */
  function worker(tabs) {
    const on = {};
    const opened = [];
    const self = {
      registration: { scope: 'https://example.test/game-night/' },
      addEventListener: (type, f) => (on[type] = f),
      skipWaiting() {},
      clients: {
        matchAll: async () => tabs,
        openWindow: async (url) => opened.push(url),
      },
    };
    vm.runInNewContext(code, { self });
    /** Taps a notification that came from `url`. */
    const tap = async (url) => {
      let wait = null;
      on.notificationclick({ notification: { data: { url }, close() {} }, waitUntil: (p) => (wait = p) });
      await wait;
    };
    return { on, opened, tap };
  }
  const tab = (url) => ({ url, focused: 0, focus() {
    this.focused++;
  } });

  test('it has no fetch handler, so it can never hand back old code', () => {
    const { on } = worker([]);
    assert.deepEqual(Object.keys(on).sort(), ['install', 'notificationclick']);
    assert.doesNotMatch(code.replace(/\/\/.*$/gm, ''), /caches|fetch/, 'nor anything else that could keep files');
  });

  test('a tap brings back the page it came from, or opens it again, and only ever a page of this site', async () => {
    const game = 'https://example.test/game-night/outrank/#ROOMA';
    const other = tab('https://example.test/game-night/crosstalk/#ROOMB');
    const mine = tab('https://example.test/game-night/outrank/');
    let w = worker([other, mine]);
    await w.tap(game);
    assert.equal(mine.focused, 1, 'the same game, its room code aside');
    assert.equal(other.focused, 0);
    w = worker([]);
    await w.tap(game);
    assert.deepEqual(w.opened, [game]);
    await w.tap('https://elsewhere.test/');
    assert.deepEqual(w.opened, [game], 'not a page of somewhere else');
  });
});
