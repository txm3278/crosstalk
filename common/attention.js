// Getting a player's attention when the game needs them and their tab is in
// the background, where a sound may not be heard: the tab's title flashes
// until they come back to it, and a phone that can vibrates.

let timer = null;
let title = '';

function stop() {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
  document.title = title;
}

/** Flashes `text` in the tab's title while the tab is hidden. With `buzz`, a phone vibrates too. */
export function getAttention(text, { buzz = false } = {}) {
  if (buzz) {
    try {
      navigator.vibrate?.([180, 90, 180]);
    } catch {
      // not allowed until the player has touched the page
    }
  }
  if (!document.hidden) return;
  stop();
  title = document.title;
  let on = true;
  timer = setInterval(() => {
    on = !on;
    document.title = on ? text : title;
  }, 1000);
  document.title = text;
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) stop();
});
