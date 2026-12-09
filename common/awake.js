// Keeps the host's screen on while others are playing. The host's browser runs the game, so a phone
// that dims and locks stops it for everyone. Browsers let a page hold a screen wake lock only while
// it's in view, and let go of it when it's hidden, so this asks again whenever the lock is wanted
// and the page is visible. Where the browser can't (or won't, on battery saver, say), nothing
// happens and the screen sleeps as usual.

let lock = null; // the wake lock held, if any
let asking = false; // a request is on its way
let wanted = false;

/**
 * Call with whether the screen should stay on, whenever that may have changed, and again when the
 * page becomes visible. `nav` and `doc` stand in for the browser's in tests.
 * @param {boolean} want
 * @param {any} [nav] the browser's navigator
 * @param {any} [doc] the page's document
 */
export function keepAwake(want, nav = globalThis.navigator, doc = globalThis.document) {
  wanted = !!want;
  const api = nav?.wakeLock;
  if (!api) return;
  if (!wanted) {
    if (lock) letGo(lock);
    lock = null;
    return;
  }
  if (lock || asking || doc?.visibilityState === 'hidden') return;
  asking = true;
  let request;
  try {
    request = Promise.resolve(api.request('screen'));
  } catch (e) {
    request = Promise.reject(e);
  }
  request.then(
    (l) => {
      asking = false;
      if (!wanted) return letGo(l); // no longer needed by the time it came
      lock = l;
      // the browser lets go of it when the page is hidden: ask again when it's back (see setup.js)
      l.addEventListener?.('release', () => {
        if (lock === l) lock = null;
      });
    },
    () => {
      asking = false;
    },
  );
}

function letGo(l) {
  try {
    Promise.resolve(l.release()).catch(() => {});
  } catch {
    // already gone
  }
}

/** Whether a wake lock is held right now (for tests). */
export const holdingWakeLock = () => !!lock;
