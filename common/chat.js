// Chat helpers both games share.

/** Quick reactions: each button posts its symbol to the chat as an ordinary message. */
export const REACTIONS = [['👏', 'Applause'], ['😮', 'Wow'], ['😂', 'Ha'], ['🔥', 'On fire'], ['😬', 'Yikes'], ['👍', 'Nice one']];

/** Whether a chat message is one of the quick reactions. */
export const isReaction = (text) => REACTIONS.some(([e]) => e === text);

/** The row of reaction buttons, for a chat card: data-act="react" and data-emoji say which was clicked. */
export function reactionsBar() {
  const buttons = REACTIONS.map(([e, label]) => `<button class="react" type="button" data-act="react" data-emoji="${e}" aria-label="Send ${label} (${e})" title="${label}">${e}</button>`);
  return `<div class="reacts" role="group" aria-label="Quick reactions">${buttons.join('')}</div>`;
}

/**
 * The messages in `after` that weren't in `before`. Messages are numbered by
 * the host (n), which a host hand-off keeps; for messages saved before they
 * were, it's everything after the last message `before` had.
 * @template {{ from: string, text: string, ts: number, n?: number }} M
 * @param {M[]} [before] @param {M[]} [after] @returns {M[]}
 */
export function newMessages(before = [], after = []) {
  const last = before[before.length - 1];
  if (!last) return after.slice();
  if (last.n) return after.filter((m) => m.n > last.n);
  const i = after.findLastIndex((m) => m.ts === last.ts && m.from === last.from && m.text === last.text);
  return i >= 0 ? after.slice(i + 1) : after.filter((m) => m.ts > last.ts);
}
