// What Outrank's viewFor() returns and ui.js reads. Checked by tsc only.
export type Seat = 'R' | 'B';
export type Card = string; // rank then suit, e.g. '14h'
// `under`: the cards beneath the top one, newest first (missing in games saved before piles were kept)
export interface Space { card: Card; seat: Seat; depth: number; under?: { card: Card; seat: Seat }[] }
export interface View {
  room: string;
  host: string;
  me: string;
  mySeat: Seat | null;
  phase: 'lobby' | 'opening' | 'play' | 'over';
  // mark: the symbol the player picked (common/profile.js), or null
  players: Record<string, { name: string; mark: string | null; seat: Seat | null; online: boolean; bot: boolean; level: 'easy' | 'medium' | 'hard' | null; left: boolean; wait: number | null }>;
  seats: Record<Seat, string | null>;
  watchers: string[];
  board: (Space | null)[];
  hand: Card[] | null;
  counts: Record<Seat, { held: number; deck: number; discards: number }>;
  opening: { round: number; cols: number[]; down: Record<Seat, number | null>; mine: Card | null } | null;
  turn: Seat | null;
  last: (Move & { n?: number }) | null; // n: its number in the game (missing in games saved before it was kept)
  log: (Move & { n: number })[]; // the game's latest moves, oldest first
  // every move of the game so far, for stepping back through it (null between games). Once the game is over,
  // each move a player chose carries its rating
  history: (Move & { n: number } & Rating)[] | null;
  // after a game, how each color's moves rated, counted by the host: accuracy (null with no rated moves), how many
  // moves earned each grade (in GRADES order), and moves someone else made in that seat, not counted (bot: all the bot's)
  tally: Record<Seat, { acc: number | null; grades: number[]; others: number; bot: boolean } | null> | null;
  gameId: string; // a new one each deal
  practice: boolean; // a game against a practice bot, which doesn't count on the scoreboard
  match: MatchView | null;
  spaces: Record<Seat, number>;
  winner: Seat | 'draw' | null;
  final: { R: string | null; B: string | null; names: Record<Seat, string> } | null;
  reason: string;
  how: 'resign' | 'agreed' | null; // after a game that ended early: a player resigned, or both agreed to a draw
  underdog: boolean;
  drawOffer: { seat: Seat; declined: boolean } | null; // a draw offered during the game, by `seat`
  mayOffer: boolean; // whether this player may offer a draw now
  nudges: number; // nudges sent this turn
  nudgeBy: string | null; // who sent the latest
  nudgeTo: Seat | null; // the seat that can be nudged now (with no turn timer, the one keeping the game waiting)
  nudgeIn: number | null; // ms until it can be: 0 now, null when nobody can be
  chat: { from: string; text: string; ts: number; n: number }[];
  stats: { games: number; draws: number; players: Record<string, { name: string; played: number; won: number; spaces: number }> };
  // bank: seconds of time bank each (0: none; a game has it or a turn timer, not both). stayOn: winner stays on
  settings: { tiebreak: boolean; rules: 'standard' | 'cutoff' | 'twoace'; timer: number; bestOf: number; bank: number; stayOn: boolean };
  turnIn: number | null; // ms left on the turn clock (with a time bank: until the player on the clock must have moved)
  rematch: Record<Seat, boolean> | null; // after a game: which players want to play again
  // the time banks during a game: ms each seat has left, and for a seat on the clock, ms until it must have moved
  banks: Record<Seat, { ms: number; due: number | null }> | null;
  plan: { card: Card; cell: number } | null; // your own planned move, during the other player's turn
  planGone: { card: Card; cell: number } | null; // your plan that couldn't be made as your turn began
  mayUndo: boolean; // you may take back your last move (against the practice bot)
  daily: string | null; // the daily deal's date ('2026-12-09'), in a game that is one
  line: string[]; // winner stays on: ids of people waiting to play, first in line first
  streak: { id: string; n: number } | null; // winner stays on: who holds the table, and their wins in a row
}
// A best-of-3 or best-of-5 match: its length, the wins needed, games played and drawn, who won it (an id),
// and each of its two players' wins.
export interface MatchView {
  of: number;
  need: number;
  games: number;
  draws: number;
  champ: string | null;
  who: { id: string; name: string; won: number }[];
}
export type Move =
  | { seat: null; kind: 'open'; cards: Record<Seat, Card>; cells?: number[] } // cells: where Red's and Black's went
  // bot: the practice bot made it; planned: planned during the other player's turn, and made as this one began
  | { seat: Seat; kind: 'play'; card: Card; cell: number; took: Card | null; bot?: boolean; planned?: boolean }
  | { seat: Seat; kind: 'discard'; card: Card | null; late?: boolean; bot?: boolean }; // late: the turn clock ran out
export type Grade = 'best' | 'excellent' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';
// How a move rated, after the game: its grade (not for the other player's discards, which stay face down), and,
// for the player who made it only, the best move then (cell null: a discard) and why
export interface Rating { grade?: Grade; better?: { card: Card; cell: number | null; why: string } }
export interface PageState { view: View | null; status: string; viewAt: number; turnAt: number | null; local: Record<string, any> }
