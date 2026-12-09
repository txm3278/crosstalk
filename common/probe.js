// Working out which game a room code belongs to, for the home page's code box. Each game's rooms
// are PeerJS ids under its own prefix (games.js), so this asks the connection service about the
// code under every prefix at once. A room that exists answers: its host's page accepts the
// connection, which closes again straight away. That's harmless there: net.js only adds a player
// when a connection says hello, and forgets one that closes without. A code nobody holds gets
// "peer-unavailable" from the service, though only after it has kept the request for about five
// seconds, in case the room is just opening. So a code that hasn't been turned down by then, but
// hasn't connected either (a network that blocks direct connections), counts as there.
// The home page loads this module, and the PeerJS script, only when someone looks a code up.
/* global Peer */
import { GAMES } from './games.js';
import { PEER_OPTIONS } from './net.js';

/** The PeerJS script the game pages load. Keep it the same as their <script> tag (a test checks). */
export const PEER_SCRIPT = {
  src: 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js',
  integrity: 'sha384-nlUQ8ZqCbvStErob+biJNzSgltf6urV3VGqhfIfzhmg9RXmpeRm76ELw0pYnKlTR',
};

const SURE_AFTER = 9000; // ms: the service turns down a code nobody holds well within this

/** Loads the PeerJS script into the page once, if it isn't there yet. Rejects if it can't. */
export function loadPeerLibrary(doc = document) {
  if (typeof Peer !== 'undefined') return Promise.resolve();
  return /** @type {Promise<void>} */ (
    new Promise((resolve, reject) => {
      const s = doc.createElement('script');
      s.src = PEER_SCRIPT.src;
      s.integrity = PEER_SCRIPT.integrity;
      s.crossOrigin = 'anonymous';
      s.onload = () => (typeof Peer !== 'undefined' ? resolve() : reject(new Error('no Peer')));
      s.onerror = () => {
        s.remove(); // so a later try adds it afresh
        reject(new Error('PeerJS didn’t load'));
      };
      doc.head.append(s);
    })
  );
}

/**
 * Finds the games that have an open room with this code. `found` lists their folders ('outrank/');
 * `trouble` is true if the connection service couldn't be reached for any game, so nothing is known.
 * @param {string} code five letters
 * @returns {Promise<{ found: string[], trouble: boolean }>}
 */
export function findRoom(code, { games = GAMES, sureAfter = SURE_AFTER } = {}) {
  const id = String(code).toLowerCase();
  return new Promise((resolve) => {
    const asked = new Set(); // games whose question reached the service
    const missing = new Set(); // … and were told nobody has the code
    const found = new Set();
    const failed = new Set(); // games whose question couldn't reach the service at all
    const peers = [];
    let done = false;
    const finish = (known) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      for (const p of peers) {
        try {
          p.destroy();
        } catch {
          // ignore
        }
      }
      // trouble: a game couldn't be asked, so "no room" wouldn't be the whole story
      resolve({ found: games.filter((g) => known.has(g.path)).map((g) => g.path), trouble: !known.size && (failed.size > 0 || !asked.size) });
    };
    const settle = () => {
      if (found.size) finish(found); // one game's room answered: that's where to go
      else if (missing.size === games.length) finish(found); // nobody has it anywhere
      else if (missing.size + failed.size === games.length) finish(found); // as much as can be known
    };
    const timer = setTimeout(() => {
      // still not turned down: there, but slow to connect (or blocked)
      for (const g of games) if (asked.has(g.path) && !missing.has(g.path)) found.add(g.path);
      finish(found);
    }, sureAfter);
    for (const g of games) {
      const p = new Peer(PEER_OPTIONS);
      peers.push(p);
      p.on('open', () => {
        if (done) return;
        asked.add(g.path);
        const c = p.connect(g.idPrefix + id, { reliable: true, serialization: 'json' });
        c.on('open', () => {
          found.add(g.path);
          try {
            c.close();
          } catch {
            // ignore
          }
          settle();
        });
        c.on('error', () => {});
      });
      p.on('error', (e) => {
        if (done) return;
        if (e?.type === 'peer-unavailable') {
          missing.add(g.path);
          settle();
        } else if (!asked.has(g.path)) {
          // the service can't be reached: this game stays unknown
          failed.add(g.path);
          settle();
        }
      });
    }
  });
}
