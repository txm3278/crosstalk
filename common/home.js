// The home page's Rejoin card: the rooms this browser was in during the last
// 12 hours, newest first, each a link back in. The link's ?rejoin tells the
// game page to go straight back in (see setup.js).
import { keysFor, recentRoom } from './storage.js';

const GAMES = [
  { path: 'crosstalk/', title: 'Crosstalk', keys: keysFor('ct-') },
  { path: 'outrank/', title: 'Outrank', keys: keysFor('or-') },
];

/** The rooms to offer, newest first: [{ path, title, room, name, at }]. */
export function roomsToRejoin(now = Date.now()) {
  return GAMES.map((g) => ({ g, last: recentRoom(g.keys, now) }))
    .filter(({ last }) => last)
    .sort((a, b) => b.last.at - a.last.at)
    .map(({ g, last }) => ({ path: g.path, title: g.title, room: last.room, name: last.name, at: last.at }));
}

/** Fills in the card (the element with id "back"), or leaves it hidden. Built with text nodes: names came from players. */
export function showRooms(box = document.getElementById('back')) {
  const rooms = roomsToRejoin();
  if (!box || !rooms.length) return;
  const list = box.querySelector('ul');
  for (const r of rooms) {
    const a = document.createElement('a');
    a.href = `${r.path}?rejoin#${r.room}`;
    a.className = 'btn';
    a.textContent = `Rejoin ${r.title} room ${r.room} as ${r.name}`;
    const li = document.createElement('li');
    li.append(a);
    list.append(li);
  }
  box.hidden = false;
}
