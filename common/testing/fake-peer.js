// A stand-in for PeerJS and browser storage, so common/net.js runs in Node.
// Every "browser" in a test is its own copy of net.js (imported with a
// different query string); they all reach each other through this registry.
// Messages and events arrive on timers, so tests drive time with mock timers.

const store = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    key: (i) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
  };
};
// @ts-expect-error a two-property stand-in for window
globalThis.window = { localStorage: store(), sessionStorage: store() };

// Tabs of one browser share its localStorage, but each has a sessionStorage of its own.
const tabs = new Map(); // tab name → what its sessionStorage held when another tab came to the front
let frontTab = 'first';
/**
 * Brings another tab of the browser to the front: from now on, sessionStorage is that tab's (empty, for
 * a new one), until the next switch. Whatever runs meanwhile (every copy of net.js) uses that tab's.
 */
export function switchTab(name) {
  const s = window.sessionStorage;
  const kept = new Map();
  for (let i = 0; i < s.length; i++) kept.set(s.key(i), s.getItem(s.key(i)));
  tabs.set(frontTab, kept);
  s.clear();
  for (const [k, v] of tabs.get(name) || []) s.setItem(k, v);
  frontTab = name;
}

/** The size, in bytes, from which PeerJS refuses a message on a JSON connection (its chunkedMTU). */
export const JSON_LIMIT = 16300;

const registry = new Map(); // peer id → Peer
let anon = 0;
let drop = null; // drop the next message of this type
let failSignIns = 0; // this many new peers can't reach the signal server
let releaseDelay = 0; // ms the signal server takes to free a closed peer's id
let hangs = 0; // this many connection attempts neither open nor fail

/** Makes the next `n` connection attempts hang, as one can when the signal server still lists a closed peer. */
export const hangConnects = (n = 1) => {
  hangs = n;
};

/** Makes the signal server take `ms` to free the id of a peer that closed, as the real one does. */
export const setReleaseDelay = (ms) => {
  releaseDelay = ms;
};

/** Makes the next `n` new peers fail to sign in to the signal server. */
export const failSignIn = (n = 1) => {
  failSignIns = n;
};

/** Makes the next message with this `t` vanish in transit. */
export const dropNext = (t) => {
  drop = t;
};

/** The peer registered under this id (a room's host, say), if any. */
export const findPeer = (id) => registry.get(id);

/**
 * Lets every connection of `peer` die without a word, as a phone's can while it sleeps: nothing
 * sent either way arrives, and neither end hears that it closed.
 */
export const goQuiet = (peer) => {
  for (const c of peer.conns) c.quiet = true;
};

/**
 * The peers at the other end of each of `peer`'s open connections, in the order they connected: a room's
 * players, for the room's peer (findPeer). Each test browser's copy of net.js keeps its own peer to itself,
 * so this is how a test gets hold of a player's, to make it go quiet, say.
 */
export const linkedPeers = (peer) => peer.conns.filter((c) => c.open).map((c) => c.other.peer);

/** `peer` loses the signal server without hearing so yet, as a page the phone put to sleep does. */
export const loseSignal = (peer) => {
  peer.disconnected = true;
};

export function resetNetwork() {
  registry.clear();
  drop = null;
  failSignIns = 0;
  releaseDelay = 0;
  hangs = 0;
  window.localStorage.clear();
  window.sessionStorage.clear();
  tabs.clear();
  frontTab = 'first';
}

class Emitter {
  constructor() {
    this.handlers = {};
  }
  on(e, f) {
    (this.handlers[e] ||= []).push(f);
  }
  emit(e, ...a) {
    for (const f of this.handlers[e] || []) f(...a);
  }
}

class Conn extends Emitter {
  constructor() {
    super();
    this.open = false;
    this.other = null;
    this.peer = null; // the peer this end belongs to
    this.quiet = false; // see goQuiet
  }
  send(data) {
    if (!this.open) throw new Error('closed');
    // PeerJS (1.5) won't send a message this big on a JSON connection: it fires an error event instead, and
    // the message is lost
    if (new TextEncoder().encode(JSON.stringify(data)).byteLength >= JSON_LIMIT) {
      this.emit('error', { type: 'message-too-big' });
      return;
    }
    if (this.quiet || this.other.quiet) return;
    const m = JSON.parse(JSON.stringify(data));
    if (drop && m && m.t === drop) {
      drop = null;
      return;
    }
    const o = this.other;
    setTimeout(() => o.open && o.emit('data', m), 1);
  }
  close() {
    if (!this.open) return;
    for (const c of [this, this.other]) {
      if (!c.open) continue;
      c.open = false;
      setTimeout(() => c.emit('close'), 1);
    }
  }
}

export class Peer extends Emitter {
  constructor(id) {
    super();
    this.id = typeof id === 'string' ? id : 'anon-' + ++anon;
    this.destroyed = false;
    this.disconnected = false;
    this.reconnects = 0;
    this.conns = [];
    setTimeout(() => {
      if (this.destroyed) return;
      if (failSignIns > 0) {
        // like PeerJS when the signal server can't be reached: report it, then give up on this peer
        failSignIns--;
        this.emit('error', { type: 'server-error' });
        this.destroy();
        return;
      }
      if (registry.has(this.id)) this.emit('error', { type: 'unavailable-id' });
      else {
        registry.set(this.id, this);
        this.emit('open', this.id);
      }
    }, 1);
  }
  connect(id) {
    const mine = new Conn(), theirs = new Conn();
    mine.other = theirs;
    theirs.other = mine;
    mine.peer = this;
    this.conns.push(mine);
    if (hangs > 0) {
      hangs--;
      return mine;
    }
    setTimeout(() => {
      const target = registry.get(id);
      if (this.destroyed) return;
      if (!target || target.destroyed) return this.emit('error', { type: 'peer-unavailable' }); // gone, if not yet freed
      theirs.peer = target;
      target.conns.push(theirs);
      target.emit('connection', theirs);
      mine.open = theirs.open = true;
      theirs.emit('open');
      mine.emit('open');
    }, 2);
    return mine;
  }
  /** Gets back onto the signal server, which says open again, as PeerJS's does. */
  reconnect() {
    this.reconnects++;
    if (this.destroyed || !this.disconnected) return;
    this.disconnected = false;
    setTimeout(() => !this.destroyed && this.emit('open', this.id), 1);
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    const free = () => registry.get(this.id) === this && registry.delete(this.id);
    if (releaseDelay) setTimeout(free, releaseDelay);
    else free();
    for (const c of this.conns) c.close();
  }
}
// @ts-expect-error the fake stands in for the PeerJS global
globalThis.Peer = Peer;

/**
 * A hand-made client, for sending messages the real page never would.
 * Returns { conn, got } once connected; `got` collects what the host sends.
 */
export function rawClient(roomPeerId) {
  const peer = new Peer();
  const conn = peer.connect(roomPeerId);
  const got = [];
  conn.on('data', (m) => got.push(m));
  return { peer, conn, got, closed: () => !conn.open };
}
