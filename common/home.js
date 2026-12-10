// The home page: the Rejoin card (the rooms this browser was in during the last
// 12 hours, newest first, each a link back in, and a Forget button for a room
// that's over; the link's ?rejoin tells the game page to go straight back in,
// see setup.js), the box for joining with just a room code, the summary of
// tonight's games to send to the group, your record against each friend (head
// to head), and the card of this browser's past games with its export. The
// cards are filled in again when Back brings the page back as it was left
// (showCards), since games may have been played since.
import { roomToOffer, local, remove, savedName } from './storage.js';
import { GAMES } from './games.js';
import { results, resultsSummary, resultsCsv, isPractice, tonight, nightSummary, headToHead } from './records.js';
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
 * side aren't counted, and the card says how many. Hidden while there's nothing to say. Built with text
 * nodes: names came from other players.
 * @param {any} [box] @param {import('./records.js').Result[]} [list] @param {string} [me] the name this browser last played under
 */
export function showHeadToHead(box = document.getElementById('vs'), list = results(), me = savedName() || '') {
  if (!box) return;
  const { rows, uncounted } = headToHead(list, typeof me === 'string' ? me : '');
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
    ul.append(li);
  }
  const note = box.querySelector('.note');
  note.textContent = uncounted
    ? `Not counted: ${plural(uncounted, 'game')} that ${uncounted === 1 ? 'doesn’t' : 'don’t'} say who was on the other side (older games, and drawn team games).`
    : '';
  note.hidden = !uncounted;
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
 * none. Built with text nodes: names and summaries came from other players.
 */
export function showResults(box = document.getElementById('past'), list = results()) {
  if (!box) return;
  box.hidden = !list.length;
  if (!list.length) return;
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
  for (const r of list.slice(0, LATEST)) {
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
    a.download = `game-night-results-${new Date().toISOString().slice(0, 10)}.csv`;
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
