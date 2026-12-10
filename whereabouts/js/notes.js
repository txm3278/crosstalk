// A player's own marks on the list of places: a place they think it isn't (ruled
// out), or one it could be (maybe). They're this tab's alone: never sent to the
// host or anyone else, and drawn only on this player's screen. Everyone can make
// them, the players who know the place too, so making them gives nothing away.
//
// They're kept in sessionStorage as well as in the tab's memory, so a reload
// keeps them, under the room, the game, the round's number among the rounds dealt
// (a round called off and dealt again has a new one) and the player. So a new
// round starts with none, and another tab, as someone else, has its own.
import { session, load, save, remove } from '../../common/storage.js';
import { LIVE } from './rules.js';
import { NOTES_KEY } from './keys.js';
/** @import { View, Local } from './types.d.ts' */

/** The marks, in the order a tap moves through them: none, ruled out, maybe. */
export const MARKS = ['', 'out', 'maybe'];

/** Which round's notes a view needs, for this player: null between rounds. */
export const notesKey = (/** @type {View | null} */ V) => (V?.round && LIVE.includes(V.phase) ? `${V.room}:${V.gameNo}:${V.round.deal}:${V.me}` : null);

/** A place's mark: '', 'out' or 'maybe'. */
export const markOf = (marks, place) => (Object.hasOwn(marks, place) && MARKS.includes(marks[place]) ? marks[place] : '');

/** Real marks only, on places on the list, whatever was saved. No prototype, so a place's name can't clash with one. */
function cleanMarks(saved, list) {
  const marks = Object.create(null);
  if (saved && typeof saved === 'object') for (const place of list) if (markOf(saved, place)) marks[place] = saved[place];
  return marks;
}

/**
 * This player's marks for the round in view: place → 'out' | 'maybe'. Kept in the tab's memory `L`
 * (state.local) and in `store`; another round's are dropped.
 */
export function notesFor(/** @type {Local} */ L, /** @type {View | null} */ V, store = session) {
  const key = notesKey(V);
  if (!key) return Object.create(null);
  if (L.notes?.key !== key) {
    const saved = load(store, NOTES_KEY);
    const mine = !!saved && typeof saved === 'object' && saved.key === key;
    L.notes = { key, marks: cleanMarks(mine ? saved.marks : null, V.round.list) };
    if (saved && !mine) remove(store, NOTES_KEY); // another round's: this one starts with none
  }
  return L.notes.marks;
}

/** Moves a place's mark on (none → ruled out → maybe → none) and keeps it. Returns the new mark. */
export function nextMark(/** @type {Local} */ L, /** @type {View | null} */ V, place, store = session) {
  const marks = notesFor(L, V, store);
  if (!notesKey(V) || !V.round.list.includes(place)) return '';
  const next = MARKS[(MARKS.indexOf(markOf(marks, place)) + 1) % MARKS.length];
  if (next) marks[place] = next;
  else delete marks[place];
  save(store, NOTES_KEY, L.notes);
  return next;
}
