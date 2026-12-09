// Helpers for tests that play random games: a seeded random number generator,
// so a failing game can be replayed, and ways to look through a view.

import { KEY_ATTRS } from '../dom.js';

/** A seeded random number generator (mulberry32): the same seed gives the same game. */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A random item of a list, or undefined if it's empty. */
export const pick = (rng, list) => list[Math.floor(rng() * list.length)];

/** Every string in a value, with the key it sits under: [key, string] pairs. */
export function stringsIn(x, key = '', out = []) {
  if (typeof x === 'string') out.push([key, x]);
  else if (Array.isArray(x)) for (const y of x) stringsIn(y, key, out);
  else if (x && typeof x === 'object') for (const k of Object.keys(x)) stringsIn(x[k], k, out);
  return out;
}

/**
 * What each key in a view holds: a map from key to the kinds of value seen
 * under it ('number', 'boolean', 'object', 'null', or 's:' and the string).
 * An array counts as its items, as coerceView sees it. The keys of objects
 * under `maps` are ids or letters (players by id, teams by letter), so they
 * aren't listed, only what their values hold.
 */
export function kindsIn(x, maps = [], out = new Map(), key = null) {
  if (Array.isArray(x)) {
    for (const y of x) kindsIn(y, maps, out, key);
    return out;
  }
  if (key !== null) {
    if (!out.has(key)) out.set(key, new Set());
    out.get(key).add(x === null ? 'null' : typeof x === 'string' ? 's:' + x : typeof x);
  }
  if (x && typeof x === 'object') {
    const isMap = key !== null && maps.includes(key);
    for (const k of Object.keys(x)) kindsIn(x[k], maps, out, isMap ? null : k);
  }
  return out;
}

/**
 * Checks what kindsIn found against a game's VIEW_SHAPE, so a new field in a
 * view can't slip past the screen's cleaning. Lists every key that's missing
 * from the shape, or holds something its group doesn't allow.
 */
export function shapeProblems(kinds, { numbers = [], oneOf = {}, text = [], flags = [], groups = [], maps = [] }) {
  const problems = [];
  for (const [key, seen] of kinds) {
    const tests = [];
    if (numbers.includes(key)) tests.push((k) => k === 'number');
    if (Object.hasOwn(oneOf, key)) tests.push((k) => k.startsWith('s:') && oneOf[key].includes(k.slice(2)));
    if (text.includes(key)) tests.push((k) => k.startsWith('s:'));
    if (flags.includes(key)) tests.push((k) => k === 'boolean');
    if (groups.includes(key) || maps.includes(key)) tests.push((k) => k === 'object');
    if (!tests.length) {
      problems.push(`${key}: not in VIEW_SHAPE (holds ${[...seen].map((k) => (k.startsWith('s:') ? 'text' : k)).filter((k, i, a) => a.indexOf(k) === i).join(', ')})`);
      continue;
    }
    for (const k of seen) if (k !== 'null' && !tests.some((t) => t(k))) problems.push(`${key}: holds ${k.length > 40 ? k.slice(0, 40) + '…' : k}`);
  }
  return problems;
}

/**
 * Controls on a drawn screen that focusKey (common/dom.js) can't tell apart. After a rebuild, focus
 * goes back to the first match, so pressing Enter again would press a different button.
 * @param {string} html the screen's HTML @returns {string[]} the selectors shared by two controls or more
 */
export function focusClashes(html) {
  const seen = new Set();
  const twice = new Set();
  for (const [, tag, attrs] of html.matchAll(/<(button|input|select|textarea|a)\b([^>]*)>/g)) {
    const a = Object.fromEntries([...attrs.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v]));
    if (a.id) continue; // found by its id
    const key = KEY_ATTRS.filter((k) => `data-${k}` in a)
      .map((k) => `[data-${k}="${a['data-' + k]}"]`)
      .join('');
    if (!key) continue; // not given focus back at all
    if (seen.has(tag + key)) twice.add(tag + key);
    seen.add(tag + key);
  }
  return [...twice];
}
