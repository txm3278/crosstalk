// A player's look in every game: the name they type (shared already, as 'gn-name') and a symbol
// they pick, shown beside their name in player lists and chat. The symbol is one of a fixed set,
// so it can go on the page as it is, and the host drops anything else (see net.js).
import { local, load, save } from './storage.js';

export const MARKS = ['🦊', '🐙', '🦉', '🐢', '🦄', '🐝', '🌵', '🍄', '🌙', '⭐', '🔥', '🍀', '🎲', '🎯', '🎈', '👾'];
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
  '🦊': 'Fox', '🐙': 'Octopus', '🦉': 'Owl', '🐢': 'Turtle', '🦄': 'Unicorn', '🐝': 'Bee', '🌵': 'Cactus', '🍄': 'Mushroom',
  '🌙': 'Moon', '⭐': 'Star', '🔥': 'Fire', '🍀': 'Clover', '🎲': 'Die', '🎯': 'Target', '🎈': 'Balloon', '👾': 'Space invader',
};

/**
 * The button beside your own name in a game's player list that lets you change your symbol without
 * leaving (setup.js opens the picker). Shows your symbol, or a plain one to pick with if you have none.
 */
export const myMarkButton = (m) =>
  `<button class="markbtn" id="mymark" type="button" data-act="mymark" aria-label="Change your symbol" title="Change your symbol">${cleanMark(m) || '☺'}</button>`;
