// Shared by the games' rules: keeping one scoreboard row per person.

const nameKey = (name) => String(name || '').trim().toLowerCase();

/**
 * Someone who comes back as a new player (after leaving the room, or from
 * another device) keeps their scoreboard row: when `id` has no row yet, a row
 * under the same name, case aside, whose player isn't online moves to `id`.
 * Two people online with the same name keep separate rows. Call it when a
 * player is added.
 * @param {Record<string, { name: string }>} rows the scoreboard's rows, by player id
 * @param {Record<string, { name: string, online?: boolean }>} players
 * @param {string} id
 */
export function claimStatsRow(rows, players, id) {
  const p = players[id];
  if (!p || Object.hasOwn(rows, id)) return;
  const key = nameKey(p.name);
  const old = Object.keys(rows).find((k) => k !== id && nameKey(rows[k].name) === key && !players[k]?.online);
  if (!old) return;
  rows[id] = rows[old];
  delete rows[old];
}
