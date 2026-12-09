// Networking. The host's browser runs the game; every other player connects to
// it directly over a WebRTC data channel (PeerJS, loaded as a global <script>).
// Players send actions, the host applies them with act() and sends each player
// their own view from viewFor(), so secret information never leaves the host.
//
// Messages
//   player → host:  { t: 'hello', cid, name } | { t: 'act', a } | { t: 'ping' }
//   host → player:  { t: 'state', v } | { t: 'err', msg } | { t: 'kicked' } | { t: 'pong' }
//
// The page hears about changes through the handlers passed to init():
//   onUpdate({ view?, status? })  new view and/or connection banner text
//   onError(msg)                  a refused action or a passing problem (toast)
//   onFail(msg)                   couldn't join at all; back on the landing page
//   onRoom(code)                  the room code to show in the address bar
//   onLeft()                      left the room (or was removed)
/* global Peer */
import { act, viewFor, expire, newGame, normalizeState, addPlayer, clean, rnd, MAX_PLAYERS, STATE_VERSION } from './rules.js';
import { session, local, load, save, remove, removeAllStartingWith, KEYS } from './storage.js';

const PREFIX = 'crosstalk-v1-'; // PeerJS ids are global, so namespace ours
const PEER_OPTIONS = { debug: 0 };
const SIGNAL_ERRORS = ['network', 'server-error', 'socket-error', 'socket-closed'];
const HEARTBEAT_EVERY = 5000;
const HOST_DROP_AFTER = 150000; // host marks a silent player offline after this long
const PING_TIMEOUT = 20000; // a player gives up on an unanswered ping after this long
const JOIN_TIMEOUT = 15000; // how long one attempt to reach the host may take
const TIMER_GRACE = 1500; // lets an encryptor's own auto-send arrive before the host fills in blanks

const ui = { onUpdate() {}, onError() {}, onFail() {}, onRoom() {}, onLeft() {} };

let me = null; // { cid, name, room, host }
let S = null; // the full game state, on the host only
let joined = false; // a player has received at least one view
let peer = null;
let hostConn = null; // player → host connection
const conns = new Map(); // host: player id → connection
let lastHeard = 0;
let pingAt = 0;
let retryTimer = null;
let joinTries = 0;
let expiryTimer = null;

export function init(handlers) {
  Object.assign(ui, handlers);
  setInterval(heartbeat, HEARTBEAT_EVERY);
}

export const hasPeerLibrary = () => typeof Peer !== 'undefined';
export const newRoomCode = () => Array.from({ length: 5 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ'[rnd(23)]).join('');
export function newPlayerId() {
  try {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 20);
  } catch {
    return (Math.random().toString(36).slice(2) + Date.now().toString(36)).slice(0, 20);
  }
}

const status = (text) => ui.onUpdate({ status: text });
function rememberMe() {
  save(session, KEYS.me, me);
  save(local, KEYS.last, me);
  save(local, KEYS.name, me.name);
}
function reconnectPeer() {
  try {
    if (peer && !peer.destroyed && peer.disconnected) peer.reconnect();
  } catch {
    // the next heartbeat or error handler tries again
  }
}

// ---------------------------------------------------------------- host

/** Opens a room. With resume, reloads the saved game for that code and reclaims the code. */
export function host(player, room, resume) {
  me = player;
  S = null;
  if (resume) {
    const saved = load(local, KEYS.host(room));
    if (saved && saved.v === STATE_VERSION && saved.room === room) S = normalizeState(saved);
  }
  if (!S) {
    removeAllStartingWith(local, KEYS.hostPrefix); // drop older saved games
    S = newGame(room, me.cid);
  }
  S.host = me.cid;
  if (!S.players[me.cid]) addPlayer(S, me.cid, me.name);
  for (const id in S.players) S.players[id].online = id === me.cid; // others reconnect on their own
  me.room = S.room;
  me.host = true;
  rememberMe();
  ui.onRoom(S.room);
  status('Opening your room…');
  commit();

  let tries = 0;
  const open = () => {
    if (!me || !me.host || !S) return; // left while waiting to retry
    peer = new Peer(PREFIX + S.room.toLowerCase(), PEER_OPTIONS);
    peer.on('open', () => status(''));
    peer.on('connection', (c) => {
      c.on('data', (m) => onHostMessage(c, m));
      c.on('close', () => dropConnection(c));
      c.on('error', () => dropConnection(c));
    });
    peer.on('disconnected', () => {
      if (peer && !peer.destroyed) {
        status('Lost the signal server. Reconnecting…');
        setTimeout(reconnectPeer, 2000);
      }
    });
    peer.on('error', (e) => {
      if (e.type === 'unavailable-id') {
        peer.destroy();
        if (resume && tries++ < 30) {
          // after a reload the old connection can hold the code for a few seconds
          status('Reclaiming your room code…');
          setTimeout(open, 3000);
        } else if (!resume) {
          // someone else has this code: pick another
          S.room = newRoomCode();
          me.room = S.room;
          rememberMe();
          ui.onRoom(S.room);
          commit();
          setTimeout(open, 200);
        } else status('Couldn’t reclaim this room code. Leave and create a new room.');
      } else if (SIGNAL_ERRORS.includes(e.type)) status('Can’t reach the signal server. Retrying…');
      else console.warn('peer error', e.type, e);
    });
  };
  open();
}

/** Saves the game and sends everyone their view. Call after every change. */
function commit() {
  if (!S) return;
  save(local, KEYS.host(S.room), S);
  for (const [id, c] of conns) {
    if (c.open) {
      try {
        c.send({ t: 'state', v: viewFor(S, id) });
      } catch {
        // a broken connection is cleaned up by its close event or the heartbeat
      }
    }
  }
  ui.onUpdate({ view: viewFor(S, me.cid) });
  scheduleExpiry();
}

/** When the round timer is running, enforce it when it runs out. */
function scheduleExpiry() {
  clearTimeout(expiryTimer);
  if (!S || !S.deadline) return;
  expiryTimer = setTimeout(() => {
    if (S && expire(S, Date.now())) commit();
    else scheduleExpiry();
  }, Math.max(0, S.deadline - Date.now()) + TIMER_GRACE);
}

function onHostMessage(c, m) {
  if (!S || !m || typeof m !== 'object') return;

  if (m.t === 'hello') {
    const id = clean(m.cid, 40);
    if (!id || id === me.cid) {
      try { c.close(); } catch { /* ignore */ }
      return;
    }
    const old = conns.get(id);
    if (old && old !== c) {
      try { old.close(); } catch { /* ignore */ } // same player reconnected: keep the newest connection
    }
    let p = S.players[id];
    if (!p) {
      if (Object.keys(S.players).length >= MAX_PLAYERS) {
        try { c.send({ t: 'err', msg: 'This room is full.' }); } catch { /* ignore */ }
        return;
      }
      addPlayer(S, id, m.name);
      p = S.players[id];
    } else {
      const name = clean(m.name, 20);
      if (name) p.name = name;
    }
    c.cid = id;
    c.seen = Date.now();
    conns.set(id, c);
    p.online = true;
    commit();
    return;
  }

  const id = c.cid;
  if (!id || conns.get(id) !== c) return; // not introduced yet, or replaced
  c.seen = Date.now();
  if (m.t === 'ping') {
    try { c.send({ t: 'pong' }); } catch { /* ignore */ }
    return;
  }
  if (m.t === 'act') {
    if (!S.players[id]) {
      try { c.send({ t: 'kicked' }); } catch { /* ignore */ }
      return;
    }
    const err = act(S, id, m.a);
    if (err) {
      try { c.send({ t: 'err', msg: err }); } catch { /* ignore */ }
    } else afterAction(m.a);
  }
}

function afterAction(a) {
  if (a && a.type === 'kick') {
    const id = String(a.id);
    const c = conns.get(id);
    if (c) {
      try { c.send({ t: 'kicked' }); } catch { /* ignore */ }
      conns.delete(id);
      setTimeout(() => {
        try { c.close(); } catch { /* ignore */ }
      }, 300);
    }
  }
  commit();
}

function dropConnection(c) {
  if (c.cid && conns.get(c.cid) === c) {
    conns.delete(c.cid);
    if (S && S.players[c.cid]) {
      S.players[c.cid].online = false;
      commit();
    }
  }
}

// ---------------------------------------------------------------- player

/** Joins someone else's room. */
export function join(player, room) {
  me = player;
  S = null;
  joined = false;
  joinTries = 0;
  me.room = room;
  me.host = false;
  rememberMe();
  ui.onRoom(room);
  status('Connecting to the room…');
  peer = new Peer(PEER_OPTIONS);
  peer.on('open', connectToHost);
  peer.on('error', (e) => {
    if (e.type === 'peer-unavailable') {
      if (joined) {
        status('The host is offline. Retrying…');
        retry(4000);
      } else fail(`There’s no open room called ${room}. Check the code with your host.`);
    } else if (SIGNAL_ERRORS.includes(e.type)) {
      if (!joined && ++joinTries > 3) fail('Can’t reach the connection service. Check your internet and try again.');
      else {
        status('Can’t reach the signal server. Retrying…');
        retry(4000);
      }
    } else console.warn('peer error', e.type, e);
  });
  peer.on('disconnected', () => {
    if (peer && !peer.destroyed) setTimeout(reconnectPeer, 2000);
  });
}

function connectToHost() {
  clearTimeout(retryTimer);
  if (!peer || peer.destroyed || !me || !me.room) return;
  if (peer.disconnected) {
    retry(3000);
    return;
  }
  const c = peer.connect(PREFIX + me.room.toLowerCase(), { reliable: true, serialization: 'json' });
  const timeout = setTimeout(() => {
    if (c.open) return;
    try { c.close(); } catch { /* ignore */ }
    if (!joined && ++joinTries > 2) {
      fail('Couldn’t connect to the host. One of your networks may block direct connections; try another network or a phone hotspot.');
    } else {
      status('Still trying to reach the host…');
      retry(1000);
    }
  }, JOIN_TIMEOUT);

  c.on('open', () => {
    clearTimeout(timeout);
    hostConn = c;
    lastHeard = Date.now();
    pingAt = 0;
    c.send({ t: 'hello', cid: me.cid, name: me.name });
  });
  c.on('data', (m) => {
    lastHeard = Date.now();
    if (!m || typeof m !== 'object') return;
    if (m.t === 'state' && m.v) {
      joined = true;
      ui.onUpdate({ view: m.v, status: '' });
    } else if (m.t === 'err') ui.onError(m.msg);
    else if (m.t === 'kicked') {
      leave();
      ui.onError('The host removed you from the room.');
    }
  });
  c.on('close', () => {
    clearTimeout(timeout);
    if (hostConn === c) {
      hostConn = null;
      if (me && me.room) {
        status('Lost the host. Reconnecting…');
        retry(3000);
      }
    }
  });
  c.on('error', () => {});
}

function retry(ms) {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(connectToHost, ms);
}

function fail(msg) {
  leave();
  ui.onFail(msg);
}

// ---------------------------------------------------------------- both

/** Sends an action: applied directly on the host, sent to the host from a player. */
export function send(a) {
  if (!me) return;
  if (me.host) {
    if (!S) return;
    const err = act(S, me.cid, a);
    if (err) ui.onError(err);
    else afterAction(a);
  } else if (hostConn && hostConn.open) {
    try {
      hostConn.send({ t: 'act', a });
    } catch {
      ui.onError('Couldn’t send that. Reconnecting…');
    }
  } else ui.onError('Reconnecting to the host…');
}

export function leave() {
  clearTimeout(retryTimer);
  clearTimeout(expiryTimer);
  try {
    if (peer) peer.destroy();
  } catch {
    // ignore
  }
  peer = null;
  hostConn = null;
  conns.clear();
  S = null;
  me = null;
  joined = false;
  remove(session, KEYS.me);
  remove(local, KEYS.last);
  ui.onLeft();
}

// Host: drop players we haven't heard from. Player: ping the host, and
// reconnect if a ping goes unanswered. Background tabs may run this only once
// a minute, so a player is judged on unanswered pings, not on silence.
function heartbeat() {
  const now = Date.now();
  if (me && me.host && S) {
    let changed = false;
    for (const [id, c] of conns) {
      if (now - (c.seen || 0) > HOST_DROP_AFTER) {
        conns.delete(id);
        try { c.close(); } catch { /* ignore */ }
        if (S.players[id]) {
          S.players[id].online = false;
          changed = true;
        }
      }
    }
    if (changed) commit();
  }
  if (me && !me.host && hostConn && hostConn.open) {
    if (pingAt && lastHeard < pingAt && now - pingAt > PING_TIMEOUT) {
      const c = hostConn;
      hostConn = null;
      try { c.close(); } catch { /* ignore */ }
      status('Lost the host. Reconnecting…');
      retry(1000);
    } else if (!pingAt || lastHeard >= pingAt) {
      pingAt = now;
      try { hostConn.send({ t: 'ping' }); } catch { /* ignore */ }
    }
  }
}
