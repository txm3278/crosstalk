// The tab's title, and getting a player's attention when the game needs them
// and their tab is in the background, where a sound may not be heard: the
// title flashes until they come back to it, a phone that can vibrates, and a
// player who switched notifications on gets one (notify.js), for when the
// page is behind another app and the title can't be seen at all.
import { notify, clearNotifications } from './notify.js';

let timer = null;
let title = ''; // the title to show when not flashing: what the game last set, or the page's own

function stop() {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
  document.title = title;
}

/** Sets the tab's title to what's happening in the game ("Your turn · Outrank"). A flashing title keeps flashing, and goes back to this. */
export function setTitle(text) {
  title = text;
  if (!timer) document.title = text;
}

/**
 * Flashes `text` in the tab's title while the tab is hidden, and shows it as a notification if the player
 * switched those on. With `buzz`, a phone vibrates too.
 */
export function getAttention(text, { buzz = false } = {}) {
  // Phones only buzz once the player has touched the page; before that, browsers refuse (and complain).
  if (buzz && navigator.userActivation?.hasBeenActive !== false) {
    try {
      navigator.vibrate?.([180, 90, 180]);
    } catch {
      // not allowed here
    }
  }
  if (!document.hidden) return;
  stop();
  title = title || document.title;
  let on = true;
  timer = setInterval(() => {
    on = !on;
    document.title = on ? text : title;
  }, 1000);
  document.title = text;
  notify(text);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  stop();
  clearNotifications(); // back in view: they've done their job
});
