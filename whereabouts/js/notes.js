// A player's own notes on a round: marks on the list of places (a place they think
// it isn't, ruled out, or one it could be, maybe), and marks on the other players
// in it (someone they suspect, or trust). They're this tab's alone: never sent to
// the host or anyone else during the round, and drawn only on this player's
// screen. Everyone can make them, the players who know the place too, so making
// them gives nothing away. Once the round is over, the player can choose to show
// them to everyone (sharedNotes, and the share action in rules.js).
//
// They're kept in sessionStorage as well as in the tab's memory, so a reload
// keeps them, under the room, the game, the round's number among the rounds dealt
// (a round called off and dealt again has a new one) and the player. So a new
// round starts with none, and another tab, as someone else, has its own.
import { session, load, save, remove } from '../../common/storage.js';
import { LIVE } from './rules.js';
import { NOTES_KEY } from './keys.js';
/** @import { View, Local, Shared } from './types.d.ts' */

/** The marks on a place, in the order a tap moves through them: none, ruled out, maybe. */
export const MARKS = ['', 'out', 'maybe'];
/** The marks on a player, in the order a tap moves through them: none, suspect, trust. */
export const PERSON_MARKS = ['', 'suspect', 'trust'];

/**
 * Which round's notes a view needs, for this player: the round in hand, and its result (when they can
 * be shown); null between rounds.
 */
export const notesKey = (/** @type {View | null} */ V) => (V?.round && (LIVE.includes(V.phase) || V.phase === 'reveal') ? `${V.room}:${V.gameNo}:${V.round.deal}:${V.me}` : null);

/** Whether marks can be made now: only while the round is on. */
const marking = (/** @type {View | null} */ V) => !!notesKey(V) && LIVE.includes(V.phase);

/** A place's mark: '', 'out' or 'maybe'. */
export const markOf = (marks, place) => (Object.hasOwn(marks, place) && MARKS.includes(marks[place]) ? marks[place] : '');

/** A player's mark: '', 'suspect' or 'trust'. */
export const personMarkOf = (people, id) => (Object.hasOwn(people, id) && PERSON_MARKS.includes(people[id]) ? people[id] : '');

/** Real marks only, on `keys` (places on the list, or other players in the round), whatever was saved. No prototype, so a name can't clash with one. */
function cleanMarks(saved, keys, markOfIt) {
  const marks = Object.create(null);
  if (saved && typeof saved === 'object') for (const k of keys) if (markOfIt(saved, k)) marks[k] = saved[k];
  return marks;
}

/** Who this player can mark: everyone else in the round. */
const others = (/** @type {View} */ V) => V.round.ids.filter((id) => id !== V.me);

/**
 * This player's notes for the round in view: { marks: place → 'out' | 'maybe', people: id → 'suspect' |
 * 'trust' }, kept in the tab's memory `L` (state.local) and in `store`; another round's are dropped. Null
 * between rounds.
 */
function notebook(/** @type {Local} */ L, /** @type {View | null} */ V, store = session) {
  const key = notesKey(V);
  if (!key) return null;
  if (L.notes?.key !== key) {
    const saved = load(store, NOTES_KEY);
    const mine = !!saved && typeof saved === 'object' && saved.key === key;
    L.notes = {
      key,
      marks: cleanMarks(mine ? saved.marks : null, V.round.list, markOf),
      people: cleanMarks(mine ? saved.people : null, others(V), personMarkOf),
    };
    if (saved && !mine) remove(store, NOTES_KEY); // another round's: this one starts with none
  }
  return L.notes;
}

/** This player's marks on the list of places for the round in view: place → 'out' | 'maybe'. */
export const notesFor = (/** @type {Local} */ L, /** @type {View | null} */ V, store = session) => notebook(L, V, store)?.marks ?? Object.create(null);

/** This player's marks on the other players in the round in view: id → 'suspect' | 'trust'. */
export const peopleFor = (/** @type {Local} */ L, /** @type {View | null} */ V, store = session) => notebook(L, V, store)?.people ?? Object.create(null);

/** Moves the mark at `k` in `marks` on to the next of `order` (back to none after the last), and keeps it. */
function turn(L, marks, k, order, markOfIt, store) {
  const next = order[(order.indexOf(markOfIt(marks, k)) + 1) % order.length];
  if (next) marks[k] = next;
  else delete marks[k];
  save(store, NOTES_KEY, L.notes);
  return next;
}

/** Moves a place's mark on (none → ruled out → maybe → none) and keeps it. Returns the new mark. */
export function nextMark(/** @type {Local} */ L, /** @type {View | null} */ V, place, store = session) {
  const marks = notesFor(L, V, store);
  if (!marking(V) || !V.round.list.includes(place)) return '';
  return turn(L, marks, place, MARKS, markOf, store);
}

/** Moves a player's mark on (none → suspect → trust → none) and keeps it. Returns the new mark. */
export function nextPersonMark(/** @type {Local} */ L, /** @type {View | null} */ V, id, store = session) {
  const people = peopleFor(L, V, store);
  if (!marking(V) || !others(V).includes(id)) return '';
  return turn(L, people, id, PERSON_MARKS, personMarkOf, store);
}

/**
 * The notes this player made during the round, as the share action sends them, once it's over (and
 * never before): { ruledOut, maybe: [places in the list's order], suspect, trust: [ids in the round's
 * order] }. Null while the round is on, between rounds, or if they made no marks.
 * @returns {Shared | null}
 */
export function sharedNotes(/** @type {Local} */ L, /** @type {View | null} */ V, store = session) {
  if (V?.phase !== 'reveal' || !notesKey(V)) return null;
  const marks = notesFor(L, V, store);
  const people = peopleFor(L, V, store);
  const notes = {
    ruledOut: V.round.list.filter((p) => markOf(marks, p) === 'out'),
    maybe: V.round.list.filter((p) => markOf(marks, p) === 'maybe'),
    suspect: others(V).filter((id) => personMarkOf(people, id) === 'suspect'),
    trust: others(V).filter((id) => personMarkOf(people, id) === 'trust'),
  };
  return Object.values(notes).some((x) => x.length) ? notes : null;
}
