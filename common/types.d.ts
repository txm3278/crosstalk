// Types for the contracts between common/net.js, a game's rules.js and its page.
// Never loaded by the browser: only `tsc --noEmit` reads this file.

/** What net.js itself reads and writes on every game's state. */
export interface BasePlayer {
  name: string;
  mark?: string; // the symbol the player picked (common/profile.js), checked by the host; absent if none
  online: boolean;
  offlineAt?: number | null; // host clock, ms; 0 = left on purpose
  elsewhere?: boolean; // their page is out of sight (another app or tab in front), as it last said; absent if not (common/looking.js)
}
export interface BaseState {
  v: number; // must equal the game's STATE_VERSION, or a saved game won't resume
  room: string;
  host: string; // public id of the hosting player
  players: Record<string, BasePlayer>;
  secrets?: Record<string, string>; // secret token → public id; added by net.js, never put in a view
  deadline?: number | null; // only for games with a clock (see expire)
  phase?: string; // 'lobby' and 'over' are between games: the only times the room can move to another game
  night?: Night | null; // the night's standings (common/night.js); added by net.js, never put in a view
}

/** One person's line in the night's standings (common/night.js). */
export interface NightRow {
  name: string;
  played: number;
  won: number;
  drawn: number;
  named?: number; // in a game's own rows: the words their team named, over the games that said (Crosstalk's)
}
/** A name the host counts as another in the night's standings (Sammy as Sam), for everyone in the room. */
export interface NightJoin {
  name: string;
  as: string; // the name it counts as (which may count as another in turn)
}
/** … as the host keeps it, made or taken back (as: ''), and when, on the host's clock, so two tables can be merged. */
export interface NightJoinAt extends NightJoin {
  at: number;
}
/** The best pair tonight: the two people who won most often on the same side (common/night.js). */
export interface NightPair {
  names: [string, string][]; // each pair, in order of their names: more than one when they tie, PAIRS_SHOWN at most
  wins: number; // the games each of these pairs won together, PAIR_MIN at least
  more: number; // how many more pairs won as many, past those named
}
/**
 * The night's standings as everyone sees them (net.js's 'night'): games of each kind tonight, by folder, a row
 * per person, each game's own rows, by folder, the names the host joined, if any, and the best pair, if any.
 */
export interface Standings {
  games: Record<string, number>;
  rows: NightRow[];
  by: Record<string, NightRow[]>;
  joins?: NightJoin[]; // names that count as another, so their rows are that person's
  pair?: NightPair;
}
/** One finished game in the night's standings, as the host counted it. */
export interface NightGame {
  id: string; // the game's folder and its result's key, so it's counted once
  game: string; // the game's folder, e.g. 'outrank/'
  players: string[]; // the names of everyone who played it
  winners: string[] | null; // … of whoever won it ([] for a draw), or null for a result from before games said
  at: number; // when it was counted, on the host's clock
  named?: { name: string; n: number }[]; // how many of the other team's words each player's team named, once it has
}
/** … and the standings as the host keeps them, with the room's game: worked out from the games counted. */
export interface Night extends Standings {
  at: number; // when the last game was added, on the host's clock
  counted: NightGame[]; // the games in them, in the order they were counted, so two tables can be merged
  joined?: NightJoinAt[]; // each name's latest join, or join taken back, in the order they were made; joins is worked out from it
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
  mark?: string; // the symbol picked on the landing page (profile.js), sent in the hello
  room: string | null;
  host: boolean;
}

export interface Keys {
  prefix: string; // the game's own, e.g. 'ct-'
  me: string;
  last: string;
  name: string;
  hostPrefix: string;
  host(room: string): string;
  hostOpen(room: string): string; // when the host's page last had the room open
}

export type PlayerMsg =
  | { t: 'hello'; cid: string; name: string; mark?: string; b?: number; elsewhere?: boolean } // elsewhere: the page is out of sight as it connects
  | { t: 'act'; a: Action }
  | { t: 'ping' }
  | { t: 'bye' }
  | { t: 'handoff-ok'; n: string }
  | { t: 'mark'; mark: string }
  | { t: 'react'; e: string }
  | { t: 'vote'; g: string }
  | { t: 'elsewhere'; on: boolean } // the page went out of sight (on: true) or came back into view (see Who's looking in net.js)
  | { t: 'pong'; n: string } // answers the host's 'ping', with its n, at once (see Handing off in net.js)
  | PartMsg;

/** Part i of n of a message too big to send whole: d is a slice of its JSON. */
export type PartMsg = { t: 'part'; k: number; i: number; n: number; d: string };

export type HostMsg =
  | { t: 'state'; v: object; b?: number }
  | { t: 'err'; msg: string }
  | { t: 'pong' }
  | { t: 'ping'; n: string } // a host about to hand the game on checks the player is there (see Handing off in net.js)
  | { t: 'kicked' }
  | { t: 'full' }
  | { t: 'replaced' }
  | { t: 'outdated'; who: 'you' | 'host' }
  | { t: 'handoff'; s: BaseState; n: string; at: number; b?: number }
  | { t: 'handoff-go'; n: string }
  | { t: 'handoff-cancel'; n: string }
  | { t: 'moving'; name: string }
  | { t: 'go-soon'; game: string; room: string; name: string; wait: number }
  | { t: 'go-off' }
  | { t: 'go'; game: string; room: string; name: string }
  | { t: 'react'; e: string; from: string; name: string; mark: string }
  | { t: 'votes'; v: Record<string, number>; mine?: string } // mine: this player's own vote, a game's folder or ''
  | { t: 'night'; n: Standings | null }
  | PartMsg;

/** The heads-up before the host takes everyone to another game (net.js's 'go-soon'), and who this tab is. */
export interface GoSoon {
  game: string; // the other game's folder, e.g. 'outrank/'
  room: string;
  host: string; // the host's name
  wait: number; // ms until the room goes
  name: string; // this player's name
}

/** A reaction someone in the room sent (net.js's 'react'): one of REACTIONS in chat.js. */
export interface Reaction {
  e: string;
  from: string; // the sender's public id
  name: string;
  mark: string; // the sender's symbol, or ''
}

/** Where the host is taking everyone (net.js's 'go'), and who this tab is, to arrive as. */
export interface Go {
  game: string; // the other game's folder, e.g. 'outrank/'
  room: string;
  host: string; // the host's name, for "Waiting for … to open the room"
  name: string;
  mark: string;
}

export interface Handlers {
  onUpdate(patch: { view?: any; status?: string }): void;
  onError(msg: string): void;
  onFail(msg: string): void;
  onRoom(code: string): void;
  onLeft(): void;
  onGoSoon(soon: GoSoon): void;
  onGoOff(): void;
  onGo(go: Go): void;
  onReact(r: Reaction): void;
  onVotes(votes: Record<string, number>, mine: string): void; // mine: this page's own vote, a game's folder or ''
  onNight(standings: Standings | null): void;
}
