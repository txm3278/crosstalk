// Who's looking: whether a player's page is out of sight just now (another app or tab in front), so the
// room knows who a nudge will reach only as a flashing title or a notification. Each page tells the host
// as it goes out of sight and comes back, and the host keeps it on the player's record (see Who's looking
// in net.js). Every game passes it on in its views with lookOf, and shows it in its player list with
// lookHtml, so it reads the same in every game. Nothing here touches the page or the network, so a game's
// rules.js can use it.

/**
 * What a game's view says about whether a player's page is in sight: `{ elsewhere: true }` while it's out
 * of sight, nothing otherwise (or while they're offline, which says more). Spread it into the player's
 * entry in the view: `{ name: p.name, ...lookOf(p) }`.
 * @param {{ online?: boolean, elsewhere?: boolean, bot?: boolean } | null | undefined} p the player's record in the game's state
 * @returns {{ elsewhere?: true }}
 */
export const lookOf = (p) => (p && p.online && p.elsewhere === true && !p.bot ? { elsewhere: true } : {});

/** What the mark by their name says, on hover and to screen readers: the same words both ways. */
export const LOOK_TEXT = 'Not looking at the game just now';

/**
 * The small mark by a player's name in a game's player list while their page is out of sight, or '' (see
 * lookOf). Fixed text only, so it can go on the page as it is.
 * @param {{ online?: boolean, elsewhere?: boolean } | null | undefined} p the player's entry in the view
 */
export const lookHtml = (p) =>
  p && p.online && p.elsewhere === true ? `<em class="look" role="img" aria-label="${LOOK_TEXT}" title="${LOOK_TEXT}">💤</em>` : '';
