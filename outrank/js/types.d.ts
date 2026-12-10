// What Outrank's viewFor() returns and ui.js reads. Checked by tsc only.
export type Seat = 'R' | 'B'; // a color
// A place at the table: in a two-player game, the color; with partners, R and B are each color's first partner
// (who places its opening card), R2 and B2 the second
export type Spot = 'R' | 'B' | 'R2' | 'B2';
export type Card = string; // rank then suit, e.g. '14h'
// `under`: the cards beneath the top one, newest first (missing in games saved before piles were kept)
export interface Space { card: Card; seat: Seat; depth: number; under?: { card: Card; seat: Seat }[] }
export interface View {
  room: string;
  host: string;
  me: string;
  mySeat: Seat | null; // the color you play
  mySpot: Spot | null; // and your place (with two players, the same as the color)
  phase: 'lobby' | 'opening' | 'play' | 'over';
  // mark: the symbol the player picked (common/profile.js), or null. seat: the color they play
  // elsewhere: their page is out of sight (common/looking.js)
  players: Record<string, { name: string; mark: string | null; seat: Seat | null; online: boolean; bot: boolean; level: 'easy' | 'medium' | 'hard' | null; left: boolean; wait: number | null; elsewhere?: boolean }>;
  seats: Record<Spot, string | null>; // who sits where; with two players, R2 and B2 are null
  watchers: string[];
  board: (Space | null)[];
  hand: Card[] | null; // your own hand only, never a partner's
  counts: Record<Seat, { held: number; deck: number; discards: number }>; // by color: with partners, held is both hands
  holds: Partial<Record<Spot, number>> | null; // during a game, how many cards each place holds
  opening: { round: number; cols: number[]; down: Record<Seat, number | null>; mine: Card | null } | null;
  turn: Seat | null; // the color whose turn it is
  turnAt: Spot | null; // and the place
  upNext: Spot | null; // during play, whose turn comes next
  order: Spot[] | null; // with partners, during play, the order of turns this game
  final: { R: string | null; B: string | null; R2?: string | null; B2?: string | null; names: Partial<Record<Spot, string>> } | null;
  last: (Move & { n?: number }) | null; // n: its number in the game (missing in games saved before it was kept)
  log: (Move & { n: number })[]; // the game's latest moves, oldest first
  // every move of the game so far, for stepping back through it (null between games). Once the game is over,
  // each move a player chose carries its rating
  history: (Move & { n: number } & Rating)[] | null;
  // after a game, how each place's moves rated, counted by the host: accuracy (null with no rated moves), how many
  // moves earned each grade (in GRADES order), and moves someone else made in that seat, not counted (bot: all the
  // bot's). By color with two players; with partners, a row for each of the four
  tally: Partial<Record<Spot, { acc: number | null; grades: number[]; others: number; bot: boolean } | null>> | null;
  gameId: string; // a new one each deal
  practice: boolean; // a game against a practice bot, which doesn't count on the scoreboard
  match: MatchView | null;
  spaces: Record<Seat, number>;
  winner: Seat | 'draw' | null;
  reason: string;
  how: 'resign' | 'agreed' | null; // after a game that ended early: a player resigned, or both agreed to a draw
  underdog: boolean;
  // a draw offered during the game, by `seat`; with partners, `by` says which of its two offered it, for both
  drawOffer: { seat: Seat; declined: boolean; by?: string } | null;
  mayOffer: boolean; // whether this player may offer a draw now
  nudges: number; // nudges sent this turn
  nudgeBy: string | null; // who sent the latest
  nudgeTo: Spot | null; // the place that can be nudged now (with no turn timer, the one keeping the game waiting)
  nudgeIn: number | null; // ms until it can be: 0 now, null when nobody can be
  chat: { from: string; text: string; ts: number; n: number }[];
  stats: { games: number; draws: number; players: Record<string, { name: string; played: number; won: number; spaces: number }> };
  // bank: seconds of time bank each (0: none; a game has it or a turn timer, not both). stayOn: winner stays on.
  // partners: four players, two to a color
  settings: { tiebreak: boolean; rules: 'standard' | 'cutoff' | 'twoace'; timer: number; bestOf: number; bank: number; stayOn: boolean; partners: boolean };
  turnIn: number | null; // ms left on the turn clock (with a time bank: until the player on the clock must have moved)
  rematch: Partial<Record<Spot, boolean>> | null; // after a game: which players want to play again
  // the time banks during a game: ms each place has left, and for a place on the clock, ms until it must have moved
  banks: Partial<Record<Spot, { ms: number; due: number | null }>> | null;
  plan: { card: Card; cell: number } | null; // your own planned move, during someone else's turn
  planGone: { card: Card; cell: number } | null; // your plan that couldn't be made as your turn began
  mayUndo: boolean; // you may take back your last move (against the practice bot)
  daily: string | null; // the daily deal's date ('2026-12-09'), in a game that is one
  line: string[]; // winner stays on: ids of people waiting to play, first in line first
  // winner stays on: who holds the table, and their wins in a row; with partners, mate is the winner's partner
  streak: { id: string; n: number; mate?: string } | null;
  // winner stays on, after a game: the run of wins (RUN_TO_END or more) that the game brought to an end, whose it
  // was (with partners, a pair's: mate), and their names, in case they've left the room since
  ended: { n: number; id: string; name: string; mate?: string; mateName?: string } | null;
  // winner stays on: the night's longest run of wins (RUN_FROM or more) of the kind being played, games or matches,
  // whose it is (with partners, a pair's: mate), and their names, in case they've left the room since
  longest: { n: number; id: string; name: string; mate?: string; mateName?: string } | null;
  // winner stays on, after a game that took a run past the night's longest run before it: how long the run is now
  newRecord: number | null;
}
// A best-of-3 or best-of-5 match: its length, the wins needed, games played and drawn, who won it (a side's id),
// and each of its two sides' wins. With partners, a side is two players: `mate` is the second.
export interface MatchView {
  of: number;
  need: number;
  games: number;
  draws: number;
  champ: string | null;
  who: { id: string; name: string; won: number; mate?: string; mateName?: string }[];
}
export type Move =
  | { seat: null; kind: 'open'; cards: Record<Seat, Card>; cells?: number[] } // cells: where Red's and Black's went
  // bot: the practice bot made it; planned: planned during someone else's turn, and made as this one began.
  // at: with partners, the place whose move it was (seat is its color)
  | { seat: Seat; at?: Spot; kind: 'play'; card: Card; cell: number; took: Card | null; bot?: boolean; planned?: boolean }
  | { seat: Seat; at?: Spot; kind: 'discard'; card: Card | null; late?: boolean; bot?: boolean }; // late: the turn clock ran out
export type Grade = 'best' | 'excellent' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';
// How a move rated, after the game: its grade (not for the other player's discards, which stay face down), and,
// for the player who made it only, the best move then (cell null: a discard) and why
export interface Rating { grade?: Grade; better?: { card: Card; cell: number | null; why: string } }
export interface PageState { view: View | null; status: string; viewAt: number; turnAt: number | null; local: Record<string, any> }
