// What's drawn over a game, outside #game: the heads-up before the room moves to another game,
// the reactions that float up over the page, the picker for the symbol by your name, the dock at
// the foot of the screen between games (what to play next, tonight's standings, notifications on
// your turn) and the standings it opens (the whole night, then each game played, the best pair, a
// button for a picture of them to share, and for the host a way to join two names into one person).
// A game's render() replaces everything in #game on every update, which would cut these short or
// close them, so they live in the page's body instead and the game never touches them. They're
// built from text nodes, since names come from other players.
// Nothing here touches the network: setup.js wires them up.
import { MARKS, MARK_NAMES, MARK_COLUMNS, cleanMark } from './profile.js';
import { announceMessage } from './dom.js';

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
  // the symbols sit in rows of MARK_COLUMNS (base.css), which the arrow keys follow
  const MOVES = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -MARK_COLUMNS, ArrowDown: MARK_COLUMNS };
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

// ---------------------------------------------------------------- between games: the dock

/**
 * @typedef {object} DockModel what the dock shows; each part only when there's something for it
 * @property {{ options: { game: string, label: string, count: number, mine: boolean }[], open: boolean, arrived?: boolean } | null} vote
 *   "What next?", on a game's result: a button for each game with its votes, the player's own pressed.
 *   Put away (open: false), it's a "What next?" button in the row under it, to bring it back. With
 *   `arrived` it slides in: the result just came (not a player's first view, on joining)
 * @property {boolean} standings a button that opens tonight's standings
 * @property {{ on: boolean } | null} notify the switch for notifications on your turn, where there are any
 * @property {(game: string) => void} onVote
 * @property {(open: boolean) => void} onVoteOpen
 * @property {() => void} onStandings
 * @property {() => void} onNotify
 */

let dock = null;
const DOCK_IN_MS = 400; // the "What next?" card's slide in (base.css)

const votesText = (n) => (n === 1 ? '1 vote' : `${n} votes`);

/**
 * Shows the dock at the foot of the screen, or changes what it shows. It's updated in place, not built
 * again, so a button with focus keeps it however often the votes come in. Keys pressed in it stay in it.
 * @param {DockModel} m
 */
export function showDock(m) {
  if (!dock?.el.isConnected) dock = buildDock();
  dock.m = m;
  const { el, card, opts, row, again, standings, notify, buttons } = dock;
  const vote = m.vote;
  const wasUp = !el.hidden;
  const wasOpen = wasUp && !card.hidden;
  card.hidden = !vote || !vote.open;
  if (vote) {
    for (const o of vote.options) {
      let b = buttons.get(o.game);
      if (!b) {
        b = make('button', 'btn ghost sm dk-opt');
        b.type = 'button';
        b.setAttribute('data-vote', o.game);
        b.addEventListener('click', () => dock?.m.onVote(o.game));
        buttons.set(o.game, b);
      }
      b.textContent = '';
      b.append(o.label);
      if (o.count) {
        const n = make('span', 'dk-n', String(o.count));
        n.setAttribute('aria-hidden', 'true');
        b.append(n);
      }
      b.setAttribute('aria-label', `${o.label}: ${votesText(o.count)}`);
      b.setAttribute('aria-pressed', String(!!o.mine));
    }
    for (const [game, b] of buttons) {
      if (vote.options.some((o) => o.game === game)) continue;
      b.remove();
      buttons.delete(game);
    }
    // In the order given. Moving a button takes its focus away, so they're moved only when the order changes
    // (it hardly ever does: the votes coming in don't change it), and focus goes back to the one that had it.
    const order = vote.options.map((o) => buttons.get(o.game));
    if (order.some((b, i) => opts.children[i] !== b)) {
      const had = order.find((b) => b === document.activeElement);
      opts.append(...order);
      had?.focus();
    }
    if (vote.arrived && !card.hidden && !wasOpen) {
      card.classList.add('in');
      clearTimeout(dock.inTimer);
      dock.inTimer = setTimeout(() => card.classList.remove('in'), DOCK_IN_MS); // so showing it again later doesn't slide in again
    }
  }
  again.hidden = !vote || vote.open;
  standings.hidden = !m.standings;
  notify.hidden = !m.notify;
  if (m.notify) notify.setAttribute('aria-pressed', String(!!m.notify.on));
  row.hidden = again.hidden && standings.hidden && notify.hidden;
  el.hidden = card.hidden && row.hidden;
  fitDock();
  if (!wasUp && !el.hidden) announceMessage(dockNews());
}

/**
 * What screen readers hear as the dock comes up, since it comes up at the foot of the screen, out of the
 * way. It goes in the log region (dom.js), not the one each game's heading goes in, so the two don't cut
 * each other off when a result arrives with the dock.
 */
function dockNews() {
  if (!dock.card.hidden) return 'What next? Vote for the next game, at the foot of the screen.';
  const parts = [
    !dock.again.hidden && 'the vote for what’s next', !dock.standings.hidden && 'tonight’s standings', !dock.notify.hidden && 'notifications on your turn',
  ].filter(Boolean);
  return `At the foot of the screen: ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]}.`;
}

/** Takes the dock away, if it's up. */
export function hideDock() {
  if (!dock) return;
  dock.el.hidden = true;
  fitDock();
}

/** Whether the dock is up (for tests). */
export const dockShown = () => !!dock?.el.isConnected && !dock.el.hidden;

/**
 * The page makes room for the dock at its foot, so the end of the game can be scrolled clear of it, and
 * reactions floating up rise from above it (base.css), however tall its buttons made it.
 */
function fitDock() {
  const up = !!dock && !dock.el.hidden;
  document.body.classList.toggle('dockup', up);
  const tall = up ? dock.el.offsetHeight : 0;
  if (tall) document.body.style.setProperty?.('--dock-h', `${tall}px`);
}

function buildDock() {
  const el = make('div', 'dock');
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', 'Between games');
  const card = make('div', 'dk-vote');
  const head = make('p', 'dk-head');
  head.append(make('b', '', 'What next?'), ' ', make('span', 'mute', 'Tap a game to vote. The host decides.'));
  const shut = make('button', 'dk-shut', '×');
  shut.type = 'button';
  shut.setAttribute('aria-label', 'Put the vote away');
  shut.title = 'Put the vote away';
  const opts = make('div', 'dk-opts');
  opts.setAttribute('role', 'group');
  opts.setAttribute('aria-label', 'Vote for the next game');
  card.append(head, shut, opts);
  const row = make('div', 'dk-row');
  const button = (cls, text, key) => {
    const b = make('button', `btn ghost sm ${cls}`, text);
    b.type = 'button';
    b.setAttribute('data-dock', key);
    return b;
  };
  const again = button('dk-again', 'What next?', 'vote');
  const standings = button('dk-night', '🏆 Standings', 'standings');
  standings.setAttribute('aria-label', 'Tonight’s standings, all games');
  standings.setAttribute('aria-haspopup', 'dialog');
  const notify = button('dk-notify', '🔔 Notify me', 'notify');
  // A phone shows the label without this (base.css). A no-break space, since the button lays its text out as
  // flex items, which drop a plain space at their start.
  notify.append(make('span', 'dk-long', ' on my turn'));
  notify.setAttribute('aria-label', 'Notify me on my turn');
  notify.title = 'A notification when it’s your turn and this page is out of sight';
  row.append(again, standings, notify);
  el.append(card, row);
  // putting the vote away leaves focus on the button that brings it back, and the other way round
  shut.addEventListener('click', () => {
    dock?.m.onVoteOpen(false);
    if (dock && !dock.again.hidden) dock.again.focus();
  });
  again.addEventListener('click', () => {
    dock?.m.onVoteOpen(true);
    if (dock && !dock.card.hidden) /** @type {HTMLElement | undefined} */ (dock.opts.firstElementChild)?.focus();
  });
  standings.addEventListener('click', () => dock?.m.onStandings());
  notify.addEventListener('click', () => dock?.m.onNotify());
  keepKeys(el);
  el.hidden = true;
  document.body.append(el);
  // its height changes with the screen's width (a phone turned) and as the fonts arrive: the room the page makes follows
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => dock?.el === el && fitDock()).observe(el);
  return { el, card, opts, row, again, standings, notify, buttons: new Map(), m: null, inTimer: null };
}

// ---------------------------------------------------------------- tonight's standings

let night = null;

/**
 * @typedef {object} StandingsModel
 * @property {string} line the night's games, as gamesLine (night.js) says them: "5 games: Crosstalk 3, Outrank 2"
 * @property {string} [pair] the best pair, as pairLine (night.js) says it, or '' for none
 * @property {(import('./night.js').StandingsTable & { rows: { you?: boolean }[] })[]} tables as standingsTables
 *   (night.js) gives them: the night as a whole, then game by game; the player's own rows marked
 * @property {string} note a line under the tables
 * @property {() => void} [onPicture] shares a picture of the standings (the button for it shows only with this)
 * @property {() => void} [onCopy] puts that picture on the clipboard (likewise)
 * @property {JoinsModel | null} [joins] for the host only: the names joined, and a way to join two more
 */

/**
 * @typedef {object} JoinsModel the host's way to count one name as another in tonight's standings
 * @property {{ name: string, as: string }[]} list the names joined so far, each with the name it counts as
 * @property {string[]} names the names in the standings, in order: the ones that can be joined
 * @property {(name: string, as: string) => string} onJoin joins two names: '' when done, or why not
 * @property {(name: string) => string} onUndo makes a joined name a person of their own again: '' when done, or why not
 */

/**
 * Opens tonight's standings over the game, in a dialog: the night's games, the best pair, and a table with
 * a row for each person (won, played, and drawn if anyone drew), then, with more than one game played, a
 * table for each game; a button to share a picture of them; and for the host, the names joined into one
 * person, each with Undo, and a way to join two more. With `open: false` it only brings them up to date,
 * if they're open. Escape, Close or a click outside closes it, and focus goes back to `returnTo`.
 * @param {StandingsModel} m @param {{ open?: boolean, returnTo?: string }} [o]
 */
export function showStandings(m, { open = true, returnTo = '[data-dock=standings]' } = {}) {
  if (!night?.dlg.isConnected) {
    if (!open) return;
    night = buildStandings();
  }
  if (!open && !night.dlg.open) return;
  night.returnTo = returnTo;
  night.onPicture = m.onPicture || null;
  night.picture.hidden = !m.onPicture;
  night.onCopy = m.onCopy || null;
  night.copy.hidden = !m.onCopy;
  night.line.textContent = m.line;
  night.pair.textContent = m.pair || '';
  night.pair.hidden = !m.pair;
  night.note.textContent = m.note;
  const cell = (tag, text, cls = '') => make(tag, cls, String(text));
  night.tables.textContent = '';
  for (const t of m.tables) {
    if (t.title) {
      const h = make('h3', '', t.title);
      if (t.line) h.append(' ', make('small', 'mute', t.line));
      night.tables.append(h);
    }
    const table = make('table');
    if (t.title) table.setAttribute('aria-label', `${t.title}${t.line ? `, ${t.line}` : ''}`);
    const thead = make('thead');
    const head = make('tr');
    head.append(cell('th', 'Player'), ...t.head.map((x) => cell('th', x, 'n')));
    thead.append(head);
    const tbody = make('tbody');
    for (const r of t.rows) {
      const tr = make('tr', r.you ? 'you' : '');
      tr.append(cell('td', r.you ? `${r.name} (you)` : r.name), ...r.cells.map((x) => cell('td', x, 'n')));
      tbody.append(tr);
    }
    table.append(thead, tbody);
    night.tables.append(table);
    if (t.note) night.tables.append(make('p', 'mute dk-note', t.note));
  }
  showJoins(m.joins || null);
  const d = night.dlg;
  if (open && !d.open) {
    night.said.textContent = ''; // what happened to a picture last time is old news
    night.same.status.textContent = '';
    if (typeof d.showModal === 'function') d.showModal(); // keeps focus inside, and the page behind out of reach
    else d.setAttribute('open', '');
    night.close.focus();
  }
}

/**
 * Says something about the standings (what became of the picture) on a line inside their window, if it's
 * open, and returns whether it was. A toast would sit behind the window's backdrop, out of reach of screen
 * readers, and a tap on it would close the window; so the page uses one only when the window is shut.
 */
export function sayInStandings(text) {
  if (!standingsOpen()) return false;
  night.said.textContent = text;
  return true;
}

/** Closes tonight's standings, if they're open. */
export function closeStandings() {
  const d = night?.dlg;
  if (!d || !d.open) return;
  if (typeof d.close === 'function') d.close(); // says 'close', which puts focus back too
  else d.removeAttribute('open');
  refocusOn(night.returnTo); // not left to that alone, as with the symbol picker
}

/** Whether tonight's standings are open (for tests, and to keep them up to date while they are). */
export const standingsOpen = () => !!night?.dlg.isConnected && !!night.dlg.open;

const refocusOn = (selector) => /** @type {HTMLElement | null} */ (selector && document.querySelector(selector))?.focus();

/** The Undo buttons of the joins listed in the standings window, in order. @returns {HTMLElement[]} */
const undoButtons = () => [...night.same.list.querySelectorAll('[data-unjoin]')];

/**
 * The host's part of the standings window: each name joined, "Sammy counts as Sam", with Undo, and folded
 * away, two lists of names and Join. Hidden with no model: everyone else sees only the standings that come
 * of it. The joins and the lists are built again only when they change, so a list that's open, or a button
 * with focus, stays as it is when the standings come in again for something else.
 * @param {JoinsModel | null} j
 */
function showJoins(j) {
  const same = night.same;
  same.model = j;
  same.box.hidden = !j;
  if (!j) return;
  const listKey = JSON.stringify(j.list);
  if (same.listKey !== listKey) {
    same.listKey = listKey;
    const had = document.activeElement?.getAttribute?.('data-unjoin') ?? null;
    same.list.textContent = '';
    for (const x of j.list) {
      const li = make('li');
      const undo = make('button', 'x', 'Undo');
      undo.type = 'button';
      undo.setAttribute('data-unjoin', x.name);
      undo.setAttribute('aria-label', `Undo: count ${x.name} as someone of their own again`);
      li.append(make('b', '', x.name), ' counts as ', make('b', '', x.as), '. ', undo);
      same.list.append(li);
    }
    same.list.hidden = !j.list.length;
    // an Undo that had focus was built again: focus goes back to it, if it's still there
    if (had !== null) undoButtons().find((b) => b.getAttribute('data-unjoin') === had)?.focus();
  }
  const namesKey = JSON.stringify(j.names);
  if (same.namesKey !== namesKey) {
    same.namesKey = namesKey;
    // the lists keep the names picked while they're still there, and never start on the same name
    const picked = same.selects.map((sel) => (j.names.includes(sel.value) ? sel.value : ''));
    for (const sel of same.selects) {
      sel.textContent = '';
      for (const n of j.names) {
        const o = make('option', '', n);
        o.value = n;
        sel.append(o);
      }
    }
    if (!picked[0]) picked[0] = j.names.find((n) => n !== picked[1]) || '';
    if (!picked[1]) picked[1] = j.names.find((n) => n !== picked[0]) || '';
    same.selects.forEach((sel, i) => {
      sel.value = picked[i];
    });
    // the last two names were just joined: focus was in the folded part, which goes, so it moves to that join's Undo
    const lost = j.names.length < 2 && !same.fold.hidden && !!document.activeElement?.closest?.('.nightsame details');
    same.fold.hidden = j.names.length < 2;
    if (lost) undoButtons().at(-1)?.focus();
  }
}

/** The host's way to join names, in the standings window: built once, and hidden until showJoins has a model for it. */
function buildJoins() {
  const box = make('div', 'nightsame');
  const list = make('ul', 'joins');
  list.setAttribute('aria-label', 'Names joined tonight');
  list.hidden = true;
  const fold = make('details');
  const summary = make('summary', '', 'Same person, two names?');
  const p = make('p', 'mute', 'Join two names and tonight’s standings count them as one person, for everyone in the room. Names that played in the same game can’t be joined.');
  const row = make('div', 'samerow');
  const join = make('button', 'btn sm', 'Join');
  join.type = 'button';
  join.setAttribute('data-night', 'join');
  /** A list of names with its label (and after the second, Join), kept together where the row wraps. @returns {HTMLSelectElement} */
  const pick = (text, id, ...after) => {
    const label = make('label', '', text);
    label.htmlFor = id;
    const sel = make('select');
    sel.id = id;
    const part = make('span', 'samepick');
    part.append(label, sel, ...after);
    row.append(part);
    return sel;
  };
  const selects = [pick('Count', 'night-name'), pick('as', 'night-as', join)];
  fold.append(summary, p, row);
  // what came of a join or an Undo, read out as it changes
  const status = make('p', 'mute');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  box.append(list, fold, status);
  const same = { box, list, fold, summary, selects, status, model: /** @type {JoinsModel | null} */ (null), listKey: '', namesKey: '' };
  join.addEventListener('click', () => {
    const [a, b] = selects.map((sel) => sel.value);
    if (!same.model) return;
    const why = same.model.onJoin(a, b);
    status.textContent = why || `${a} counts as ${b} now, for everyone in the room.`;
  });
  list.addEventListener('click', (e) => {
    const undo = /** @type {HTMLElement} */ (e.target).closest?.('[data-unjoin]');
    if (!undo || !same.model) return;
    const name = undo.getAttribute('data-unjoin');
    // focus goes on to the next join's Undo (or the one before), or else to the way to join two names
    const names = same.model.list.map((x) => x.name);
    const i = names.indexOf(name);
    const next = names[i + 1] ?? names[i - 1];
    const why = same.model.onUndo(name);
    status.textContent = why || `${name} counts as someone of their own again.`;
    if (why) return;
    const to = undoButtons().find((b) => b.getAttribute('data-unjoin') === next);
    (to || (fold.hidden ? night?.close : summary))?.focus();
  });
  box.hidden = true;
  return same;
}

function buildStandings() {
  const dlg = make('dialog', 'nightdlg');
  dlg.setAttribute('aria-labelledby', 'nightdlg-h');
  const box = make('div', 'nightbox tonight');
  const h = make('h2', '', 'Tonight, all games');
  h.id = 'nightdlg-h';
  const line = make('p', 'mute');
  // the two who won most often on the same side (pairLine in night.js), when there are two
  const pair = make('p', 'nightpair');
  pair.hidden = true;
  const tables = make('div', 'nighttables');
  const note = make('p', 'mute dk-note');
  // a picture of them, to save or post in a group chat (setup.js makes it: picture.js)
  const picture = make('button', 'btn ghost sm', 'Share a picture');
  picture.type = 'button';
  picture.setAttribute('data-night', 'picture');
  picture.title = 'A picture of tonight’s standings, to post in your group chat';
  // or the same picture on the clipboard, to paste into a chat such as Discord (where the browser can)
  const copy = make('button', 'btn ghost sm', 'Copy the picture');
  copy.type = 'button';
  copy.setAttribute('data-night', 'copy');
  copy.title = 'Copy a picture of tonight’s standings, to paste into your group chat';
  const close = make('button', 'btn sm', 'Close');
  close.type = 'button';
  close.setAttribute('data-night', 'close');
  const actions = make('div', 'actions');
  actions.append(picture, copy, close);
  // what became of the picture (sayInStandings), read out as it changes
  const said = make('p', 'mute dk-said');
  said.setAttribute('role', 'status');
  said.setAttribute('aria-live', 'polite');
  const same = buildJoins();
  box.append(h, line, pair, tables, note, same.box, actions, said);
  dlg.append(box);
  picture.addEventListener('click', () => night?.onPicture?.());
  copy.addEventListener('click', () => night?.onCopy?.());
  close.addEventListener('click', () => closeStandings());
  // the dialog has no padding of its own, so a click that lands on it, not on the box, is outside the box
  dlg.addEventListener('click', (e) => e.target === dlg && closeStandings());
  dlg.addEventListener('close', () => refocusOn(night?.returnTo));
  keepKeys(dlg);
  document.body.append(dlg);
  return { dlg, line, pair, tables, note, same, picture, copy, close, said, onPicture: null, onCopy: null, returnTo: '' };
}
