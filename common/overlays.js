// What's drawn over a game, outside #game: the heads-up before the room moves to another game,
// the reactions that float up over the page, and the picker for the symbol by your name. A game's
// render() replaces everything in #game on every update, which would cut these short or close
// them, so they live in the page's body instead and the game never touches them. They're built
// from text nodes, since names come from other players. Nothing here touches the network:
// setup.js wires them up.
import { MARKS, MARK_NAMES, cleanMark } from './profile.js';

/** @returns {any} */
const make = (tag, className = '', text = '') => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
};

// A game's own keys listen on the whole page (Outrank's 1, 2 and 3, its arrows and Enter). Keys
// pressed in these pieces stay in them, so Enter on a button here presses it, and nothing moves
// behind them.
const keepKeys = (el) => el.addEventListener('keydown', (e) => e.stopPropagation());

// ---------------------------------------------------------------- the heads-up before the room moves

let bar = null;

/**
 * Shows the heads-up bar at the foot of the screen: `text`, read out to screen readers at once;
 * under it `then(seconds left until until)`, kept up to date; and a button. Showing it again
 * changes what it says (the button too) while the countdown carries on.
 * @param {{ text: string, then: (secs: number) => string, until: number, button: string, onButton: () => void }} o
 */
export function showHeadsUp({ text, then, until, button, onButton }) {
  if (!bar) {
    const el = make('div', 'headsup');
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', 'Moving to another game');
    const msg = make('p', 'hu-msg');
    msg.setAttribute('role', 'alert');
    const sub = make('p', 'hu-sub');
    sub.setAttribute('aria-hidden', 'true'); // a number changing every second would be read out every second
    const btn = make('button', 'btn sm');
    btn.type = 'button';
    btn.addEventListener('click', () => bar?.onButton());
    // a line that runs down with the time left (base.css, only where motion is welcome)
    const time = make('span', 'hu-time');
    time.setAttribute('aria-hidden', 'true');
    time.style.animationDuration = `${Math.max(0, until - Date.now())}ms`;
    el.append(msg, sub, btn, time);
    keepKeys(el);
    document.body.prepend(el); // first on the page, so it's near at hand for the keyboard too
    bar = { el, msg, sub, btn, timer: null };
  }
  Object.assign(bar, { then, until, onButton });
  if (bar.msg.textContent !== text) bar.msg.textContent = text;
  bar.btn.textContent = button;
  countDown();
  clearInterval(bar.timer);
  bar.timer = setInterval(countDown, 250);
  // reactions floating up rise from above it, not behind it (base.css), however tall its text made it
  document.body.classList.add('huup');
  const tall = bar.el.offsetHeight;
  if (tall) document.body.style.setProperty?.('--hu-h', `${tall}px`);
}

function countDown() {
  if (bar) bar.sub.textContent = bar.then(Math.max(0, Math.ceil((bar.until - Date.now()) / 1000)));
}

/** Takes the heads-up bar away, if it's up. */
export function hideHeadsUp() {
  if (!bar) return;
  clearInterval(bar.timer);
  bar.el.remove();
  bar = null;
  document.body.classList.remove('huup');
}

/** Whether the heads-up bar is up (for tests). */
export const headsUpShown = () => !!bar;

// ---------------------------------------------------------------- reactions floating up

export const FLOATS_MAX = 6; // more at once than this and the oldest goes early
export const FLOAT_MS = 2600; // how long each one shows; base.css moves it over the same time
let layer = null;

/**
 * Floats a reaction up over the page for a moment, with who sent it. Several at once stack in a
 * column, the newest at the bottom, rather than landing on top of each other. Screen readers hear
 * about it from setup.js; the floating copy is hidden from them.
 */
export function floatReaction(emoji, who) {
  if (!layer?.isConnected) {
    layer = make('div', 'floats');
    layer.setAttribute('aria-hidden', 'true');
    document.body.append(layer);
  }
  const el = make('div', 'float');
  el.append(make('span', 'fe', emoji), make('span', 'fw', who));
  layer.append(el);
  while (layer.children.length > FLOATS_MAX) layer.firstElementChild.remove();
  setTimeout(() => el.remove(), FLOAT_MS);
}

// ---------------------------------------------------------------- the symbol picker

const COLUMNS = 4; // the symbols sit in a 4×4 grid (base.css), which the arrow keys follow
let picker = null;

/**
 * Opens the picker for the symbol by your name, over the game: a dialog with every symbol (the
 * one you have is marked pressed) and No symbol. The arrow keys move between the symbols; Escape,
 * Close or a click outside closes it with no change. `onPick` gets the one chosen ('' for none).
 * Focus then goes back to `returnTo`, found again by its selector since the game may have redrawn it.
 * @param {{ current: string, onPick: (mark: string) => void, returnTo?: string }} o
 */
export function openMarkPicker({ current, onPick, returnTo = '#mymark' }) {
  if (!picker?.dlg.isConnected) picker = buildPicker(); // built once, unless something took it off the page
  Object.assign(picker, { onPick, returnTo });
  const m = cleanMark(current);
  for (const b of picker.buttons) b.setAttribute('aria-pressed', String(b.getAttribute('data-mark') === m));
  picker.none.setAttribute('aria-pressed', String(!m));
  const d = picker.dlg;
  if (!d.open) {
    if (typeof d.showModal === 'function') d.showModal(); // keeps focus inside, and the page behind out of reach
    else d.setAttribute('open', '');
  }
  (picker.buttons[MARKS.indexOf(m)] || picker.buttons[0]).focus();
}

/** Closes the symbol picker, if it's open, with no change. */
export function closeMarkPicker() {
  const d = picker?.dlg;
  if (!d || !d.open) return;
  if (typeof d.close === 'function') d.close(); // says 'close', which puts focus back too (a click outside, say)
  else d.removeAttribute('open');
  refocus(); // not left to that alone: a browser may say 'close' late, or after focus has gone elsewhere
}

/** Whether the symbol picker is open (for tests). */
export const markPickerOpen = () => !!picker?.dlg.open;

function refocus() {
  /** @type {HTMLElement | null} */ (document.querySelector(picker.returnTo))?.focus();
}

function buildPicker() {
  const dlg = make('dialog', 'markdlg');
  dlg.setAttribute('aria-labelledby', 'markdlg-h');
  const box = make('div', 'markbox');
  const h = make('h2', '', 'Your symbol');
  h.id = 'markdlg-h';
  const p = make('p', 'mute', 'It shows by your name for everyone in the room, and this browser remembers it.');
  const grid = make('div', 'markgrid');
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', 'Symbols');
  const buttons = MARKS.map((m) => {
    const b = make('button', 'markpick', m);
    b.type = 'button';
    b.setAttribute('data-mark', m);
    b.setAttribute('aria-label', MARK_NAMES[m]);
    b.title = MARK_NAMES[m];
    return b;
  });
  grid.append(...buttons);
  const none = make('button', 'btn ghost sm', 'No symbol');
  none.type = 'button';
  const close = make('button', 'btn sm', 'Close');
  close.type = 'button';
  const actions = make('div', 'actions');
  actions.append(none, close);
  box.append(h, p, grid, actions);
  dlg.append(box);

  const pick = (m) => {
    const then = picker.onPick;
    closeMarkPicker();
    then?.(m);
  };
  for (const b of buttons) b.addEventListener('click', () => pick(b.getAttribute('data-mark')));
  none.addEventListener('click', () => pick(''));
  close.addEventListener('click', () => closeMarkPicker());
  // the dialog has no padding of its own, so a click that lands on it, not on the box, is outside the box
  dlg.addEventListener('click', (e) => e.target === dlg && closeMarkPicker());
  dlg.addEventListener('close', refocus);
  const MOVES = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLUMNS, ArrowDown: COLUMNS };
  dlg.addEventListener('keydown', (e) => {
    const i = buttons.indexOf(document.activeElement);
    if (i < 0) return;
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : Object.hasOwn(MOVES, e.key) ? i + MOVES[e.key] : null;
    if (to === null) return;
    e.preventDefault();
    buttons[to >= 0 && to < buttons.length ? to : i].focus(); // at the edge, it stays put
  });
  keepKeys(dlg);
  document.body.append(dlg);
  return { dlg, buttons, none, onPick: null, returnTo: '' };
}
