// Screen helpers shared by the games. Each game rebuilds its screen from the
// latest view on every change; these keep that from getting in the way:
// keyboard focus comes back to the same control, screen readers hear what
// changed, and a rebuild waits while a dropdown is open or a phone keyboard
// is still composing a word.

// The data attributes that tell one control from another, in the order they're matched.
// The random-game tests check that no two controls on any screen share all of these (focusClashes).
export const KEY_ATTRS = ['act', 'id', 'seat', 'team', 'card', 'cell', 'col', 'spot', 'pile', 'pick', 'i', 'v', 'tab', 'pack', 'note',
  'op', 'ok', 'ready', 'force', 'shuffle', 'want', 'game', 'emoji', 'clue'];

/** A selector that finds the same control again after the screen is rebuilt, or null. */
export function focusKey(el) {
  if (!el || !el.closest || !el.closest('#game')) return null;
  if (el.id) return '#' + CSS.escape(el.id);
  const parts = KEY_ATTRS.filter((a) => el.dataset[a] !== undefined).map((a) => `[data-${a}="${CSS.escape(el.dataset[a])}"]`);
  return parts.length ? '#game ' + el.tagName.toLowerCase() + parts.join('') : null;
}

/** What to put back after a rebuild: the focused control, its caret, and its typed text if it's a live field. */
export function rememberFocus() {
  const el = /** @type {HTMLInputElement} */ (document.activeElement);
  const key = focusKey(el);
  if (!key) return null;
  return {
    key,
    start: el.selectionStart,
    end: el.selectionEnd,
    live: el.matches('[data-live]') ? el.value : null,
  };
}

/**
 * Puts focus back after a rebuild. If the control is gone (a played card's
 * space, a Lock button that became Unlock), focus moves to the first match of
 * `fallback` instead of dropping to the page.
 */
export function restoreFocus(f, fallback = '') {
  if (!f) return;
  let el = /** @type {HTMLInputElement | null} */ (document.querySelector(f.key));
  if (!el || el.disabled) {
    el = fallback ? document.querySelector(fallback) : null;
    if (el) el.focus({ preventScroll: true });
    return;
  }
  if (f.live !== null && el.matches('[data-live]')) el.value = f.live;
  el.focus({ preventScroll: true });
  try {
    if (f.start != null) el.setSelectionRange(f.start, f.end);
  } catch {
    // not a text field
  }
}

/**
 * Lets a one-off animation run to its end. render() rebuilds the screen on
 * every update, which would cut an animation short, or start it again.
 * `fresh` notes when `key` last changed, under `name` in the tab's `memory`
 * (state.local). For `ms` after a change it returns { age, before, style }:
 * how long ago the change was, the key before it, and a style attribute
 * setting --age to minus that. CSS adds --age to the animation's delay, so a
 * rebuilt element carries on from where the old one had got to. Otherwise it
 * returns null. The first key it sees counts as a change only with `first`
 * (a screen arriving, but not a move made before you came in).
 * @param {any} memory @param {string} name @param {string} key
 * @returns {{ age: number, before: string | null, style: string } | null}
 */
export function fresh(memory, name, key, { ms = 1000, first = false } = {}) {
  const now = Date.now();
  const all = (memory.fresh ??= {});
  const was = all[name];
  if (!was) all[name] = { key, before: null, at: first ? now : -Infinity };
  else if (was.key !== key) all[name] = { key, before: was.key, at: now };
  const { at, before } = all[name];
  const age = now - at;
  return age < ms ? { age, before, style: ` style="--age:-${age}ms"` } : null;
}

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Makes text safe to put in HTML. Everything that came from a player goes through this. */
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);

const hidden = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap';
let log = null;
/**
 * Reads a new chat message out to screen readers. Messages go into a log
 * region of their own, one after another, so two identical messages are
 * both read and a status update can't cut one off.
 */
export function announceMessage(text) {
  if (!text) return;
  if (!log) {
    log = document.createElement('div');
    log.setAttribute('role', 'log');
    log.setAttribute('aria-live', 'polite');
    log.style.cssText = hidden;
    document.body.append(log);
  }
  const p = document.createElement('p');
  p.textContent = text;
  log.append(p);
  while (log.childElementCount > 5) log.firstElementChild.remove();
}

let region = null;
/** Tells screen readers about a change (a new heading, say) through one live region that stays put. */
export function announce(text) {
  if (!region) {
    region = document.createElement('div');
    region.setAttribute('aria-live', 'polite');
    region.setAttribute('role', 'status');
    region.style.cssText = hidden;
    document.body.append(region);
  }
  if (text && region.textContent !== text) region.textContent = text;
}

/**
 * Holds rebuilds while the player is using a dropdown in the game, so it
 * doesn't snap shut, and while a phone keyboard is composing a word.
 * A dropdown's hold ends when it changes, loses focus, or is closed with
 * Escape, Enter or Tab, and after 5 seconds at most: closing one without a
 * change fires no event at all. Composing holds for up to 15 seconds.
 * Returns held(): true means skip this rebuild; `rerender` runs once released.
 */
export function holdWhileBusy(rerender) {
  let on = false;
  let pending = false;
  let timer = null;
  const release = () => {
    if (!on) return;
    on = false;
    clearTimeout(timer);
    if (pending) {
      pending = false;
      rerender();
    }
  };
  const hold = (ms) => {
    on = true;
    clearTimeout(timer);
    timer = setTimeout(release, ms);
  };
  const isSelect = (e) => e.target && e.target.matches && e.target.matches('#game select');
  const CLOSE_KEYS = ['Escape', 'Enter', 'Tab'];
  document.addEventListener('pointerdown', (e) => {
    if (isSelect(e)) hold(5000);
    else if (on) setTimeout(release); // clicked elsewhere: any dropdown is shut
  });
  document.addEventListener('keydown', (e) => isSelect(e) && !CLOSE_KEYS.includes(e.key) && hold(5000));
  document.addEventListener('keyup', (e) => isSelect(e) && CLOSE_KEYS.includes(e.key) && setTimeout(release));
  document.addEventListener('change', (e) => isSelect(e) && setTimeout(release));
  document.addEventListener('focusout', (e) => isSelect(e) && setTimeout(release));
  document.addEventListener('compositionstart', (e) => /** @type {Element} */ (e.target).closest?.('#game') && hold(15000));
  document.addEventListener('compositionend', () => setTimeout(release));
  return () => {
    if (on) pending = true;
    return on;
  };
}

/**
 * Makes a view from the host safe to build HTML from, whoever the host is.
 * Fields are matched by name wherever they appear in the view:
 *   numbers  become numbers (null stays null)
 *   oneOf    keep their value only if it's one of the allowed ones (else null)
 *   text     become strings, which the screen still escapes (null stays null)
 *   flags    become true or false (null stays null)
 *   maps     objects keyed by ids or letters (players by id): their keys are
 *            left alone, and what their values hold is cleaned by its own names
 *   groups   objects and lists cleaned by the names of what they hold
 * A game's random-game test checks that every field of every view is named
 * here, so a new field can't slip past (see common/testing/random.js).
 */
export function coerceView(view, { numbers = [], oneOf = {}, text = [], flags = [], maps = [] }) {
  const walk = (x, key) => {
    if (Array.isArray(x)) return x.map((y) => walk(y, key));
    if (x && typeof x === 'object') {
      const o = {};
      const isMap = maps.includes(key);
      for (const k of Object.keys(x)) o[k] = walk(x[k], isMap ? null : k);
      return o;
    }
    if (key === null || x == null) return x;
    if (numbers.includes(key)) return Number.isFinite(+x) ? +x : 0;
    if (Object.hasOwn(oneOf, key)) return oneOf[key].includes(x) ? x : null;
    if (text.includes(key)) return String(x);
    if (flags.includes(key)) return !!x;
    return x;
  };
  return walk(view, '');
}
