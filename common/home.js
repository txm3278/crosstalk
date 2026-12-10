// The home page: the Rejoin card (the rooms this browser was in during the last
// 12 hours, newest first, each a link back in, and a Forget button for a room
// that's over; the link's ?rejoin tells the game page to go straight back in,
// see setup.js), the box for joining with just a room code, the summary of
// tonight's games to send to the group, your record against each friend (head
// to head, where a friend who played under two names can be joined into one
// person), and the card of this browser's past games with its export. The
// cards are filled in again when Back brings the page back as it was left
// (showCards), since games may have been played since.
import { roomToOffer, local, remove, savedName } from './storage.js';
import { GAMES } from './games.js';
import {
  results, resultsSummary, resultsCsv, isPractice, tonight, nightSummary, headToHead, nameJoins, sameAs, joinNames, unjoinName, withJoins,
  playedTogether, localDay,
} from './records.js';
import { takePastedCodes } from './page.js';

/** Fills in (or again) the Still playing, Tonight, head to head and past-games cards, from what this browser has now. */
export function showCards() {
  showRooms();
  showTonight();
  showHeadToHead();
  showResults();
}

/** Empties a list that's filled in again. */
const empty = (el) => {
  if (el) el.textContent = '';
};

/**
 * The rooms to offer, newest first: [{ path, title, room, name, at }]. A room this browser left
 * for another game with everyone else is empty now, so it isn't one (roomToOffer in storage.js).
 */
export function roomsToRejoin(now = Date.now()) {
  return GAMES.map((g) => ({ g, last: roomToOffer(g.keys, now) }))
    .filter(({ last }) => last)
    .sort((a, b) => b.last.at - a.last.at)
    .map(({ g, last }) => ({ path: g.path, title: g.title, room: last.room, name: last.name, at: last.at }));
}

/** Stops offering a game's recent room in this browser (its Rejoin buttons go too). A host's saved game stays saved. */
export function forgetRoom(path) {
  const g = GAMES.find((x) => x.path === path);
  if (g) remove(local, g.keys.last);
}

/** Fills in the card (the element with id "back"), or hides it. Built with text nodes: names came from players. */
export function showRooms(box = document.getElementById('back')) {
  const rooms = roomsToRejoin();
  if (!box) return;
  const list = box.querySelector('ul');
  empty(list);
  box.hidden = !rooms.length;
  if (!rooms.length) return;
  for (const r of rooms) {
    const a = document.createElement('a');
    a.href = `${r.path}?rejoin#${r.room}`;
    a.className = 'btn';
    a.textContent = `Rejoin ${r.title} room ${r.room} as ${r.name}`;
    const forget = document.createElement('button');
    forget.type = 'button';
    forget.className = 'x';
    forget.textContent = 'Forget';
    forget.setAttribute('aria-label', `Forget ${r.title} room ${r.room}`);
    const li = document.createElement('li');
    forget.onclick = () => {
      forgetRoom(r.path);
      const next = li.nextElementSibling || li.previousElementSibling;
      li.remove();
      if (!list.children.length) box.hidden = true;
      // keyboard focus moves on to the next room, or the games, rather than back to the top of the page
      /** @type {HTMLElement | null | undefined} */ (next?.querySelector('button') || globalThis.document?.querySelector('.games a'))?.focus();
    };
    li.append(a, forget);
    list.append(li);
  }
  box.hidden = false;
}

// ---------------------------------------------------------------- joining with a room code

const titleOf = (path) => GAMES.find((g) => g.path === path)?.title || path;

/**
 * Sets up the code box (a form with id "joincode"): a code typed there is looked up in every game,
 * and this page goes to the one whose room it is, where joining takes over. The connection library
 * and the lookup load only when someone asks (probe.js).
 */
export function setUpJoinByCode(form = document.getElementById('joincode')) {
  if (!form) return;
  const input = /** @type {HTMLInputElement} */ (form.querySelector('input'));
  const button = /** @type {HTMLButtonElement} */ (form.querySelector('button'));
  const msg = form.querySelector('[role=status]');
  const say = (text, links = []) => {
    msg.textContent = text;
    for (const path of links) {
      const a = document.createElement('a');
      a.className = 'btn ghost sm';
      a.href = `${path}#${input.value}`;
      a.textContent = titleOf(path);
      msg.append(' ', a);
    }
  };
  input.addEventListener('input', () => {
    const caret = input.selectionStart;
    input.value = input.value.toUpperCase();
    try {
      input.setSelectionRange(caret, caret);
    } catch {
      // ignore
    }
  });
  takePastedCodes(input, () => say('')); // an invite link pasted in: its code, not "HTTPS"

  // Back from the room's page can bring this page back as it was left: "Opening it…", the button greyed out
  addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    button.disabled = false;
    say('');
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = input.value.toUpperCase().replace(/[^A-Z]/g, '');
    input.value = code;
    if (code.length !== 5) {
      say('Room codes are five letters.');
      input.focus();
      return;
    }
    button.disabled = true;
    say(`Looking for room ${code}…`);
    try {
      const { findRoom, loadPeerLibrary } = await import('./probe.js');
      await loadPeerLibrary();
      const { found, trouble } = await findRoom(code);
      if (found.length === 1) {
        say(`Found it: room ${code} is a ${titleOf(found[0])} room. Opening it…`);
        location.assign(`${found[0]}#${code}`);
        return;
      }
      if (found.length > 1) say(`Room ${code} is open in more than one game. Which one?`, found);
      else if (trouble) say('Couldn’t reach the connection service. Check your internet and try again.');
      else say(`There’s no open room called ${code}. Check the code with whoever sent it: they may need to open their game again.`);
    } catch {
      say('The connection library didn’t load. Check your internet and try again.');
    }
    button.disabled = false;
  });
}

// ---------------------------------------------------------------- head to head

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
/** "5 to 3", and ", 1 drawn" if there were draws: this browser's player's wins first. */
const score = (x) => `${x.won} to ${x.lost}${x.drawn ? `, ${x.drawn} drawn` : ''}`;

/**
 * Fills in the head-to-head card (the element with id "vs"): this browser's player's record against each
 * person they've played, from the games it remembers ("You and Ana: 5 to 3"), most games together first,
 * game by game under it when they've played more than one. Games that can't say who was on the other
 * side aren't counted, and the card says how many. Hidden while there's nothing to say. Names this browser
 * joined into one person (records.js) count as that person, and under the card are the joins, each with a
 * way to undo it, and a way to join two more (in its `.same` box, if it has one). Built with text nodes:
 * names came from other players.
 * @param {any} [box] @param {import('./records.js').Result[]} [list] @param {string} [me] the name this browser last played under
 * @param {import('./records.js').Join[]} [joins] names joined into one person
 */
export function showHeadToHead(box = document.getElementById('vs'), list = results(), me = savedName() || '', joins = nameJoins()) {
  if (!box) return;
  const same = sameAs(joins);
  const { rows, uncounted } = headToHead(withJoins(list, joins), same(typeof me === 'string' ? me : ''));
  box.hidden = !rows.length && !uncounted;
  const ul = box.querySelector('.rivals');
  empty(ul);
  for (const r of rows) {
    const li = document.createElement('li');
    const who = document.createElement('b');
    who.textContent = r.name;
    li.append('You and ', who, `: ${score(r)}`);
    const games = Object.entries(r.games);
    if (games.length > 1) {
      const by = document.createElement('small');
      by.className = 'mute';
      by.textContent = games.map(([g, x]) => `${titleOf(g)} ${score(x)}`).join(' · ');
      li.append(by);
    }
    const aka = joins.filter((j) => key(same(j.name)) === key(r.name)).map((j) => j.name);
    if (aka.length) {
      const also = document.createElement('small');
      also.className = 'mute';
      also.textContent = `Also played as ${aka.join(', ')}`;
      li.append(also);
    }
    ul.append(li);
  }
  const note = box.querySelector('.note');
  note.textContent = uncounted
    ? `Not counted: ${plural(uncounted, 'game')} that ${uncounted === 1 ? 'doesn’t' : 'don’t'} say who was on the other side (older games, and drawn team games).`
    : '';
  note.hidden = !uncounted;
  afterJoin = () => {
    showHeadToHead(box, list, me);
    showResults();
  };
  showJoins(box.querySelector('.same'), list, joins);
}

// ---------------------------------------------------------------- the same person under two names

const key = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Every name in this browser's games, as the person it counts as (see sameAs in records.js), each once, in
 * alphabetical order: the names that can be joined.
 * @param {import('./records.js').Result[]} list @param {import('./records.js').Join[]} joins
 */
export function joinableNames(list, joins) {
  const names = new Map();
  for (const r of withJoins(list, joins)) {
    for (const n of [...(r.players || []), ...(r.me ? [r.me] : [])]) {
      const s = String(n).replace(/\s+/g, ' ').trim();
      if (s && !names.has(key(s))) names.set(key(s), s);
    }
  }
  return [...names.values()].sort((a, b) => a.localeCompare(b)).slice(0, 300);
}

/**
 * Fills in the joins under the head-to-head card (`box`, its `.same`): each join, "Sammy counts as Sam",
 * with Undo; and, folded away, two lists of names and Join, to count one name as another (but not two
 * names that played in the same game, which are two people: Join says so). They're built
 * once and kept, so the folded part stays open and the Join button keeps focus as the card is filled in
 * again around them.
 * @param {any} box @param {import('./records.js').Result[]} list @param {import('./records.js').Join[]} joins
 */
function showJoins(box, list, joins) {
  if (!box) return;
  if (!box.querySelector('details')) buildJoins(box);
  const made = box.querySelector('.joins');
  empty(made);
  made.hidden = !joins.length;
  for (const j of joins) {
    const li = document.createElement('li');
    const name = document.createElement('b');
    name.textContent = j.name;
    const as = document.createElement('b');
    as.textContent = j.as;
    const undo = document.createElement('button');
    undo.type = 'button';
    undo.className = 'x';
    undo.textContent = 'Undo';
    undo.setAttribute('aria-label', `Undo: count ${j.name} as someone else again`);
    undo.setAttribute('data-name', j.name);
    undo.onclick = () => {
      const next = li.nextElementSibling || li.previousElementSibling;
      const nextName = next?.querySelector('button')?.getAttribute('data-name');
      unjoinName(j.name);
      afterJoin();
      box.querySelector('[role=status]').textContent = `${j.name} counts as someone of their own again.`;
      // focus goes on to the next join's Undo, or else to the way to join two names, not back to the top of the page
      const to = nextName ? [...box.querySelectorAll('.joins button')].find((b) => b.getAttribute('data-name') === nextName) : null;
      (to || box.querySelector('summary'))?.focus();
    };
    li.append(name, ' counts as ', as, '. ', undo);
    made.append(li);
  }
  joinList = list;
  const names = joinableNames(list, joins);
  const details = box.querySelector('details');
  const hide = names.length < 2;
  // the last two names just joined: focus was on Join, which goes, so it moves to the card's heading rather
  // than the top of the page
  const lost = hide && !details.hidden && document.activeElement?.closest?.('details') === details;
  details.hidden = hide;
  if (lost) {
    const heading = box.closest('section')?.querySelector('h2');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus();
    }
  }
  // The two lists keep the names picked while they're still there. One that's gone (just joined into
  // another) goes to the first name that isn't the other list's, so the two never start on the same name.
  const sels = [...box.querySelectorAll('select')];
  const picked = sels.map((sel) => (names.includes(sel.value) ? sel.value : ''));
  for (const sel of sels) {
    empty(sel);
    for (const n of names) {
      const o = document.createElement('option');
      o.value = n;
      o.textContent = n;
      sel.append(o);
    }
  }
  if (!picked[0]) picked[0] = names.find((n) => n !== picked[1]) || '';
  if (!picked[1]) picked[1] = names.find((n) => n !== picked[0]) || '';
  sels.forEach((sel, i) => {
    sel.value = picked[i];
  });
}

/** Fills in head to head (as last shown) and the past games again, after a join changed who's who. */
let afterJoin = () => {};
/**
 * The games head to head was last shown from: Join checks the two names weren't both in one of them.
 * @type {import('./records.js').Result[]}
 */
let joinList = [];

/** The folded part of the joins box: "Same person, two names?", two lists of names and Join, and a line saying what happened. */
function buildJoins(box) {
  const made = document.createElement('ul');
  made.className = 'joins';
  made.setAttribute('aria-label', 'Names joined');
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = 'Same person, two names?';
  const p = document.createElement('p');
  p.className = 'mute';
  p.textContent = 'If a friend played under two names, join them here and they count as one person. This is only on this device, and you can undo it.';
  const row = document.createElement('div');
  row.className = 'samerow';
  /** @returns {[HTMLLabelElement, HTMLSelectElement]} */
  const pick = (text, id) => {
    const label = document.createElement('label');
    label.htmlFor = id;
    label.textContent = text;
    const sel = document.createElement('select');
    sel.id = id;
    return [label, sel];
  };
  const [countL, count] = pick('Count', 'same-name');
  const [asL, as] = pick('as', 'same-as');
  const join = document.createElement('button');
  join.type = 'button';
  join.className = 'btn sm';
  join.textContent = 'Join';
  row.append(countL, count, asL, as, join);
  const status = document.createElement('p');
  status.className = 'mute';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  details.append(summary, p, row);
  box.append(made, details, status);
  join.onclick = () => {
    const a = count.value, b = as.value;
    if (!a || !b || key(a) === key(b)) {
      status.textContent = 'Pick two different names.';
      return;
    }
    const joins = nameJoins();
    const same = sameAs(joins);
    if (key(same(a)) !== key(same(b)) && playedTogether(joinList, joins, a, b)) {
      // two players in one game are two people: joined, head to head would lose one of them from that game
      status.textContent = `${a} and ${b} played in the same game, so they must be two different people.`;
      return;
    }
    if (!joinNames(a, b, joinList)) {
      status.textContent = `${a} and ${b} count as one person already.`;
      return;
    }
    afterJoin();
    status.textContent = `${a} counts as ${b} now, here and in your games below.`;
  };
}

// ---------------------------------------------------------------- past games

const OUTCOME_WORDS = { won: 'Won', lost: 'Lost', draw: 'Draw', watched: 'Watched' };
const LATEST = 10; // results listed; the export has them all

/** "3 played · 2 won · 1 lost", leaving out what's 0, plus games watched. */
export function tallyText(t) {
  const parts = [`${t.played} played`];
  if (t.won) parts.push(`${t.won} won`);
  if (t.lost) parts.push(`${t.lost} lost`);
  if (t.draw) parts.push(`${t.draw} drawn`);
  if (t.watched) parts.push(`${t.watched} watched`);
  return parts.join(' · ');
}

/**
 * Fills in the card of past games (the element with id "past"), or hides it when this browser has
 * none. A name joined to another (see head to head) shows as the person it counts as. The export has the
 * games as they were noted. Built with text nodes: names and summaries came from other players.
 */
export function showResults(box = document.getElementById('past'), list = results(), joins = nameJoins()) {
  if (!box) return;
  box.hidden = !list.length;
  if (!list.length) return;
  const shown = withJoins(list, joins);
  const tallies = box.querySelector('.tallies');
  empty(tallies);
  for (const t of resultsSummary(list)) {
    // games against the practice bot on a line of their own, so a win against it isn't counted as one against people
    const li = document.createElement('li');
    const b = document.createElement('b');
    b.textContent = `${titleOf(t.game)}${t.practice ? ' practice' : ''}`;
    li.append(b, ` ${tallyText(t)}`);
    tallies.append(li);
  }
  const latest = box.querySelector('.latest');
  empty(latest);
  for (const r of shown.slice(0, LATEST)) {
    const li = document.createElement('li');
    const outcome = document.createElement('span');
    outcome.className = `out ${r.outcome}`;
    outcome.textContent = OUTCOME_WORDS[r.outcome];
    const when = document.createElement('span');
    when.className = 'mute';
    when.textContent = `${titleOf(r.game)}${isPractice(r) ? ' practice' : ''} · ${new Date(r.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
    const what = document.createElement('span');
    what.className = 'what';
    const others = r.players.length ? ` · ${r.players.join(', ')}` : '';
    what.textContent = `${r.summary}${others}`;
    li.append(outcome, ' ', when, what);
    latest.append(li);
  }
  const exp = /** @type {HTMLElement} */ (box.querySelector('[data-act=export]'));
  exp.onclick = () => {
    const blob = new Blob([resultsCsv(results(), titleOf)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `game-night-results-${localDay()}.csv`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
}

// ---------------------------------------------------------------- tonight

/**
 * Fills in the card of tonight's games (the element with id "tonight"): who won what in each game,
 * the best clue and the biggest comeback (nightSummary in records.js), with buttons to copy it for
 * the group chat, or share it where the device has a share sheet. Stays hidden when there's been no
 * game against people lately. Built with text nodes: names and clues came from other players.
 * @param {any} [box] @param {import('./records.js').Result[]} [list] @param {any} [nav] the browser's navigator
 */
export function showTonight(box = document.getElementById('tonight'), list = results(), now = Date.now(), nav = globalThis.navigator) {
  const night = nightSummary(tonight(list, now), titleOf);
  if (!box) return;
  box.hidden = !night;
  if (!night) return;
  box.querySelector('.when').textContent = night.heading;
  const lines = box.querySelector('.lines');
  empty(lines);
  for (const line of night.lines) {
    const li = document.createElement('li');
    li.textContent = line;
    lines.append(li);
  }
  const msg = box.querySelector('[role=status]');
  const say = (text) => {
    msg.textContent = text;
  };
  say('');
  // set, not added: filled in again, the buttons copy the night as it is now, once
  box.querySelector('[data-act=copy-night]').onclick = () => {
    try {
      nav.clipboard.writeText(night.text).then(
        () => say('Copied. Paste it in the group chat.'),
        () => say('Your browser didn’t allow copying.'),
      );
    } catch {
      say('Your browser didn’t allow copying.');
    }
  };
  const share = box.querySelector('[data-act=share-night]');
  share.hidden = typeof nav?.share !== 'function';
  share.onclick = () => {
    nav.share({ title: night.heading, text: night.text }).catch(() => {}); // closing the share sheet isn't a problem
  };
}
