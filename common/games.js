// The site's games: for the home page (Rejoin, joining by code, past games) and for taking a
// room from one game to another.
import { keysFor } from './storage.js';
import { armed } from './page.js';

/** path: the game's folder; idPrefix: what its PeerJS ids start with (as its main.js passes to startPage). */
export const GAMES = [
  { path: 'crosstalk/', title: 'Crosstalk', idPrefix: 'crosstalk-v1-', keys: keysFor('ct-') },
  { path: 'outrank/', title: 'Outrank', idPrefix: 'outrank-v1-', keys: keysFor('or-') },
];

/**
 * For the host, between games: a button for each other game, which takes everyone in the room to
 * a new room in that game (setup.js does the moving, on a second click). Show it to the host only.
 * @param {string} here this game's folder, e.g. 'outrank/'
 * @param {{ key: string, at: number } | null | undefined} arm the page's state.local.arm (two-click confirms)
 */
export function moveRoomBox(here, arm) {
  const buttons = GAMES.filter((g) => g.path !== here).map((g) => {
    const sure = armed(arm, 'move:' + g.path);
    return `<button class="btn ghost sm" type="button" data-act="move-game" data-game="${g.path}">${sure ? `Sure? Take everyone to ${g.title}` : g.title}</button>`;
  });
  return `<div class="moveroom"><span class="mute">Play something else, all together:</span> ${buttons.join(' ')}</div>`;
}
