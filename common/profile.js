// A player's look in every game: the name they type (shared already, as 'gn-name') and a symbol
// they pick, shown beside their name in player lists and chat. The symbol is one of a fixed set,
// so it can go on the page as it is, and the host drops anything else (see net.js).
import { local, load, save } from './storage.js';

// In rows of MARK_COLUMNS, as the picker over a game shows them: animals, then nature and the sky, then things.
// Each is a single emoji with nothing added to it (no variation selector), and has been one long enough to
// draw on any phone. Symbols are saved as they are (with a room's players, and this browser's own), so one
// can join the list but never leave it: a saved one that's gone would vanish from the room.
export const MARKS = [
  '🦊', '🐙', '🦉', '🐢', '🦄', '🐝',
  '🐻', '🐧', '🐸', '🦁', '🦋', '🐳',
  '🌵', '🍄', '🍀', '🌻', '🌊', '🌈',
  '🌙', '⭐', '⚡', '🔥', '🍉', '💎',
  '🎲', '🎯', '🎈', '🚀', '🎸', '👾',
];
/** How many symbols each row of the picker over a game holds (base.css lays it out so, and the arrow keys follow it). */
export const MARK_COLUMNS = 6;
const KEY = 'gn-mark';

/** The symbol if it's one of MARKS, otherwise ''. */
export const cleanMark = (m) => (typeof m === 'string' && MARKS.includes(m) ? m : '');

/** The symbol this browser's player picked, or ''. */
export const savedMark = () => cleanMark(load(local, KEY));

/** Remembers the picked symbol for every game ('' for none). */
export const saveMark = (m) => save(local, KEY, cleanMark(m));

/** The symbol as markup to put before a name, or '' for none. Hidden from screen readers: the name says who it is. */
export const markHtml = (m) => (cleanMark(m) ? `<span class="mark" aria-hidden="true">${cleanMark(m)}</span>` : '');

/** What each symbol is called, for the picker's buttons (screen readers announce these). */
export const MARK_NAMES = {
  '🦊': 'Fox', '🐙': 'Octopus', '🦉': 'Owl', '🐢': 'Turtle', '🦄': 'Unicorn', '🐝': 'Bee',
  '🐻': 'Bear', '🐧': 'Penguin', '🐸': 'Frog', '🦁': 'Lion', '🦋': 'Butterfly', '🐳': 'Whale',
  '🌵': 'Cactus', '🍄': 'Mushroom', '🍀': 'Clover', '🌻': 'Sunflower', '🌊': 'Wave', '🌈': 'Rainbow',
  '🌙': 'Moon', '⭐': 'Star', '⚡': 'Lightning', '🔥': 'Fire', '🍉': 'Watermelon', '💎': 'Gem',
  '🎲': 'Die', '🎯': 'Target', '🎈': 'Balloon', '🚀': 'Rocket', '🎸': 'Guitar', '👾': 'Space invader',
};

/**
 * The button beside your own name in a game's player list that lets you change your symbol without
 * leaving (setup.js opens the picker). Shows your symbol, or a plain one to pick with if you have none.
 */
export const myMarkButton = (m) =>
  `<button class="markbtn" id="mymark" type="button" data-act="mymark" aria-label="Change your symbol" title="Change your symbol">${cleanMark(m) || '☺'}</button>`;
