// Types for the contracts between common/net.js, a game's rules.js and its page.
// Never loaded by the browser: only `tsc --noEmit` reads this file.

/** What net.js itself reads and writes on every game's state. */
export interface BasePlayer {
  name: string;
  online: boolean;
  offlineAt?: number | null; // host clock, ms; 0 = left on purpose
}
export interface BaseState {
  v: number; // must equal the game's STATE_VERSION, or a saved game won't resume
  room: string;
  host: string; // public id of the hosting player
  players: Record<string, BasePlayer>;
  secrets?: Record<string, string>; // secret token → public id; added by net.js, never put in a view
  deadline?: number | null; // only for games with a clock (see expire)
}

/** Every action has a type; 'handoff' and 'kick' are the two net.js knows about. */
export interface Action {
  type: string;
  [field: string]: unknown;
}

/** A game's rules.js, as passed to net.init({ game }). */
export interface GameModule<S extends BaseState = BaseState, V extends object = object> {
  readonly MAX_PLAYERS: number;
  readonly STATE_VERSION: number;
  newGame(room: string, hostId: string): S;
  addPlayer(S: S, id: string, name: string): void;
  /** Returns null on success, or the message to show the player. Must handle { type: 'handoff', id }. */
  act(S: S, id: string, action: Action): string | null;
  viewFor(S: S, id: string | null): V;
  normalizeState(S: any): S;
  expire?(S: S, now: number): boolean;
  shiftClock?(S: S, ms: number): void;
  removable?(S: S, id: string): boolean;
}

/** Who this tab is. `cid` is the secret token. */
export interface Me {
  cid: string;
  name: string;
  room: string | null;
  host: boolean;
}

export interface Keys {
  me: string;
  last: string;
  name: string;
  hostPrefix: string;
  host(room: string): string;
}

export type PlayerMsg =
  | { t: 'hello'; cid: string; name: string; b?: number }
  | { t: 'act'; a: Action }
  | { t: 'ping' }
  | { t: 'bye' }
  | { t: 'handoff-ok'; n: string };

export type HostMsg =
  | { t: 'state'; v: object; b?: number }
  | { t: 'err'; msg: string }
  | { t: 'pong' }
  | { t: 'kicked' }
  | { t: 'full' }
  | { t: 'replaced' }
  | { t: 'outdated'; who: 'you' | 'host' }
  | { t: 'handoff'; s: BaseState; n: string; at: number; b?: number }
  | { t: 'handoff-go'; n: string }
  | { t: 'handoff-cancel'; n: string }
  | { t: 'moving'; name: string };

export interface Handlers {
  onUpdate(patch: { view?: any; status?: string }): void;
  onError(msg: string): void;
  onFail(msg: string): void;
  onRoom(code: string): void;
  onLeft(): void;
}
