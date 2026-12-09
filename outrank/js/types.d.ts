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
  players: Record<string, { name: string; seat: Seat | null; online: boolean; bot: boolean; level: 'easy' | 'medium' | 'hard' | null; left: boolean; wait: number | null }>;
  seats: Record<Seat, string | null>;
  watchers: string[];
  board: (Space | null)[];
  hand: Card[] | null;
  counts: Record<Seat, { held: number; deck: number; discards: number }>;
  opening: { round: number; cols: number[]; down: Record<Seat, number | null>; mine: Card | null } | null;
  turn: Seat | null;
  last: Move | null;
  log: (Move & { n: number })[]; // the game's latest moves, oldest first
  spaces: Record<Seat, number>;
  winner: Seat | 'draw' | null;
  final: { R: string | null; B: string | null; names: Record<Seat, string> } | null;
  reason: string;
  underdog: boolean;
  chat: { from: string; text: string; ts: number; n: number }[];
  stats: { games: number; draws: number; players: Record<string, { name: string; played: number; won: number; spaces: number }> };
  settings: { tiebreak: boolean; rules: 'standard' | 'cutoff' | 'twoace'; timer: number };
  turnIn: number | null; // ms left on the turn clock
  rematch: Record<Seat, boolean> | null; // after a game: which players want to play again
}
export type Move =
  | { seat: null; kind: 'open'; cards: Record<Seat, Card> }
  | { seat: Seat; kind: 'play'; card: Card; cell: number; took: Card | null; bot?: boolean } // bot: the practice bot made it
  | { seat: Seat; kind: 'discard'; card: Card | null; late?: boolean; bot?: boolean }; // late: the turn clock ran out
export interface PageState { view: View | null; status: string; viewAt: number; turnAt: number | null; local: Record<string, any> }
