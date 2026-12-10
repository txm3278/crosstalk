// The slice of PeerJS 1.5.x that common/net.js uses. PeerJS is loaded as a
// global <script> from a CDN, so there is no package to take types from.
interface PeerError extends Error { type: string }
interface PeerDataConnection {
  open: boolean;
  send(data: unknown): void;
  close(): void;
  on(event: 'open' | 'close', cb: () => void): void;
  on(event: 'data', cb: (data: any) => void): void;
  on(event: 'error', cb: (err: PeerError) => void): void;
  // set by net.js on the host side
  cid?: string;
  seen?: number;
  openedAt?: number; // player: when this connection to the host opened
  parts?: { k: unknown; n: number; got: string[]; count: number } | null; // a message coming in parts (see joinPart)
}
interface PeerOptions { debug?: 0 | 1 | 2 | 3; host?: string; port?: number; path?: string; secure?: boolean; key?: string; config?: RTCConfiguration }
declare class Peer {
  constructor(id?: string, options?: PeerOptions);
  constructor(options?: PeerOptions);
  id: string;
  destroyed: boolean;
  disconnected: boolean;
  connect(id: string, options?: { reliable?: boolean; serialization?: 'json' | 'binary' | 'raw'; metadata?: unknown }): PeerDataConnection;
  reconnect(): void;
  destroy(): void;
  on(event: 'open', cb: (id: string) => void): void;
  on(event: 'connection', cb: (conn: PeerDataConnection) => void): void;
  on(event: 'disconnected' | 'close', cb: () => void): void;
  on(event: 'error', cb: (err: PeerError) => void): void;
}
interface Window { webkitAudioContext?: typeof AudioContext }
