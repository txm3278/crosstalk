// Notifications for the moments a game needs someone: "Your turn", "Clues are in". attention.js asks
// for one whenever it flashes the tab's title, so every game gets them without deciding again; they're
// for a player whose page is behind another app, or in a pocket, where a flashing title goes unseen.
// The page itself shows them (there's no server to send one), so they come only while it runs: for a
// while after the player switches away, but not once a phone has put the hidden page to sleep. One is
// taken away when the page is back in view, or when the moment it was about has passed (attention.js).
// Each player switches them on for themselves (setup.js), which is when the browser asks for
// permission, and this browser remembers the choice for every game. Phones show notifications only
// through a service worker (sw.js, at the site's root), registered once they're on; a computer's
// browser without one shows them directly. Where there are none at all (an iPhone's browser outside a
// home-screen app, say), nothing is offered and nothing happens.
import { local, load, save } from './storage.js';

const KEY = 'gn-notify'; // localStorage: true once the player switched them on, false once off
const TAG = 'gn-turn'; // a new notification takes the place of the last, rather than piling up
const WORKER = new URL('../sw.js', import.meta.url).href;
const SCOPE = new URL('../', import.meta.url).href;
const ICON = new URL('../images/icon-192.png', import.meta.url).href;

let from = ''; // the game's name, under each notification's text
/** @type {Notification | null} */
let shown = null; // the last notification shown directly (without the service worker), to take away

/** Whether this browser has notifications at all. */
export const notifySupported = () => typeof Notification === 'function' && typeof Notification.requestPermission === 'function';

/** Whether they're on: switched on here, and still allowed by the browser (which can take that back in its settings). */
export const notifyOn = () => notifySupported() && Notification.permission === 'granted' && load(local, KEY) === true;

/** Whether the browser refuses them for this site (the player said no, or its settings do), so switching on can't work. */
export const notifyBlocked = () => notifySupported() && Notification.permission === 'denied';

/** The game's name, to put under each notification's text ("Crosstalk"). */
export function notifyFrom(name) {
  from = typeof name === 'string' ? name : '';
}

/**
 * Registers the service worker that phones need for notifications. Quietly nothing where there are none.
 * @param {{ serviceWorker?: any }} [nav] the browser's navigator
 */
export function registerWorker(nav = globalThis.navigator) {
  try {
    if (!nav?.serviceWorker) return Promise.resolve(null);
    // updateViaCache: the browser always fetches the worker afresh when it checks for a new one
    return nav.serviceWorker.register(WORKER, { scope: SCOPE, updateViaCache: 'none' }).catch(() => null);
  } catch {
    return Promise.resolve(null);
  }
}

/**
 * Switches notifications on, asking the browser for permission if it hasn't been given (only call this
 * from the player's own click: browsers ask only then), or off. Resolves to what came of it: 'on';
 * 'off'; 'blocked', when the browser refuses them; 'dismissed', when the player closed its question
 * without an answer; or 'unsupported'.
 * @returns {Promise<'on' | 'off' | 'blocked' | 'dismissed' | 'unsupported'>}
 */
export async function switchNotify(on) {
  if (!notifySupported()) return 'unsupported';
  if (!on) {
    save(local, KEY, false);
    return 'off';
  }
  let answer = Notification.permission;
  if (answer === 'default') {
    try {
      answer = await Notification.requestPermission();
    } catch {
      answer = 'default';
    }
  }
  if (answer !== 'granted') {
    save(local, KEY, false);
    return answer === 'denied' ? 'blocked' : 'dismissed';
  }
  save(local, KEY, true);
  await registerWorker();
  return 'on';
}

/**
 * Shows `text` ("● Your turn": the title attention.js flashes) as a notification, if they're on and this
 * page is out of sight. Through the service worker where there is one (a tap on it brings this page back:
 * see sw.js), otherwise directly; a phone without the worker shows nothing. They come only while this page
 * runs: a phone that has put a hidden page to sleep (as phones do, a while after another app comes up)
 * can't show one until the page is back. Resolves to whether one showed.
 * @param {string} text @param {{ hidden?: boolean }} [doc] the page @param {{ serviceWorker?: any }} [nav] the browser's navigator
 */
export async function notify(text, doc = globalThis.document, nav = globalThis.navigator) {
  if (!notifyOn() || !doc?.hidden) return false;
  const title = String(text).replace(/^●\s*/, '');
  // renotify: a phone buzzes again for the next one, though it takes the last one's place
  const options = { body: from, tag: TAG, renotify: true, icon: ICON, data: { url: globalThis.location?.href || SCOPE } };
  try {
    const sw = nav?.serviceWorker;
    const reg = await sw?.getRegistration(SCOPE);
    if (reg) {
      // A worker registered moments ago (notifications just switched on) may not be running yet, and until it
      // is it can't show one: wait for it.
      const live = reg.active ? reg : await sw.ready;
      if (!doc.hidden) return false; // back in view meanwhile: the page says it itself
      await live.showNotification(title, options);
      return true;
    }
  } catch {
    // no worker after all: show it directly
  }
  if (!doc.hidden) return false; // back in view while the browser looked for the worker
  try {
    shown?.close();
    const n = new Notification(title, options);
    n.onclick = () => {
      globalThis.focus?.();
      n.close();
    };
    shown = n;
    return true;
  } catch {
    return false; // a phone's browser, which shows them only through the worker
  }
}

/**
 * Takes away the notifications this page showed: it's back in view, or the moment they were about has
 * passed, so they've done their job. Those of another tab (another room, or another game) stay; with
 * `all`, they go too (the room moved to another game, so a tap on one would open a room that's gone).
 * @param {{ all?: boolean }} [o] @param {{ serviceWorker?: any }} [nav] the browser's navigator
 */
export async function clearNotifications({ all = false } = {}, nav = globalThis.navigator) {
  shown?.close();
  shown = null;
  if (!notifyOn()) return;
  try {
    const reg = await nav?.serviceWorker?.getRegistration(SCOPE);
    const here = globalThis.location?.href;
    for (const n of (await reg?.getNotifications({ tag: TAG })) || []) if (all || !n.data?.url || n.data.url === here) n.close();
  } catch {
    // nothing to take away
  }
}
