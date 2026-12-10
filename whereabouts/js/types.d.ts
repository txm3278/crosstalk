// What Whereabouts' viewFor() returns and ui.js reads. Checked by tsc only.
export type Phase = 'lobby' | 'play' | 'accuse' | 'final' | 'last' | 'reveal' | 'over';
/** How a round ended: see ENDS in rules.js. */
export type End = 'caught' | 'framed' | 'named' | 'wrong' | 'escaped' | 'stolen' | 'cornered' | 'void';
export interface Message { from: string; text: string; ts: number; n?: number }
/**
 * An accusation once its votes are counted: who said yes, no, or nothing, and who held it up (everyone
 * who voted no, or didn't vote and wasn't away then).
 */
export interface Accusation { by: string; target: string; yes: string[]; no: string[]; none: string[]; held: string[]; passed: boolean }
/** One of the game's finished rounds (not one the host called off). */
export interface PastRound {
  r: number;
  place: string;
  outsider: string; // the outsider the round's story is about: caught, or who named a place
  name: string; // … and their name
  others: string[]; // the other outsider, in a round with two ([] with one)
  caught: string[]; // the outsiders the vote caught when time was up
  end: End;
  by: string | null; // who made the accusation that ended it
  target: string | null; // … and who it accused
  guess: string | null; // the place the outsider named
  winner: 'outsider' | 'group' | null;
  left: number; // ms left on the round's clock as it ended
}
export interface RoundView {
  deal: number; // the round's number among every round dealt in the room, called-off ones too
  ids: string[]; // the players in the round
  who: { id: string; name: string; asked: number }[]; // … with the names they had in it, and how many questions each has had
  outsiders: number; // how many outsiders the round has: 1 or 2
  list: string[]; // the places that could be in play
  asker: string | null; // whose turn it is to ask
  from: string | null; // who asked them, so can't be asked straight back
  // the latest questions; all of them, once the round is over. turn: on the first question after a turn
  // was taken from someone who dropped out, or passed on by the host
  log: { n: number; from: string; to: string; turn?: 'taken' | 'passed' | null }[];
  nudges: number;
  nudgeBy: string | null;
  nudgeIn: number | null; // ms until the asker can be nudged
  takeIn: number | null; // ms until anyone in the round can take an absent asker's turn (0 = now)
  passIn: number | null; // ms until the host can pass the asker's turn on (0 = now)
  awayIn: number | null; // ms until the host can call off the round, with someone in it gone (0 = now)
  accused: string[]; // who has made their accusation this round
  vote: { by: string; target: string; voted: string[]; mine: boolean | null } | null; // the accusation being voted on
  accusations: Accusation[];
  voted: string[] | null; // when time's up: who has voted
  myPick: string | null; // … and who you voted for
  suspects: { from: string; to: string }[] | null; // that vote, once counted
  caught: string[] | null; // the outsiders the vote caught, who have a last guess
  // once the round is over, the notes players chose to show: places they ruled out or thought maybe, and
  // players they suspected or trusted (null while it's on)
  shared: ({ id: string } & Shared)[] | null;
  result: {
    place: string;
    outsider: string; // the outsider the round's story is about
    others: string[]; // the other outsider, with two
    caught: string[]; // the outsiders the vote caught when time was up
    cards: { id: string; role: string }[];
    end: End;
    by: string | null;
    target: string | null;
    guess: string | null;
    winner: 'outsider' | 'group' | null;
    gains: { id: string; pts: number }[];
  } | null;
}
export interface View {
  room: string;
  host: string;
  me: string;
  phase: Phase;
  roundNo: number;
  rounds: number;
  gameNo: number;
  settings: { packs: string[]; minutes: number; rounds: number; withRoles: boolean; outsiders: number; listSize: number };
  // mark: a symbol the player picked, or ''; elsewhere: their page is out of sight (common/looking.js)
  players: Record<string, { name: string; mark: string; online: boolean; plays: boolean; elsewhere?: boolean }>;
  upNext: string[]; // who'd play if a round started now
  deadlineIn: number | null; // ms left on the round's clock, or on a vote's (or a last guess's)
  roundLeft: number | null;
  ticking: boolean;
  paused: boolean;
  card: { outside: boolean; place: string | null; role: string | null } | null;
  round: RoundView | null;
  score: { id: string; name: string; pts: number }[];
  history: PastRound[];
  winners: string[] | null;
  nextIn: number | null;
  chat: Message[];
  stats: {
    games: number;
    players: Record<string, { name: string; played: number; won: number; total: number; asOut: number; outWon: number; catches: number }>;
  };
}
/** A player's notes as the share action sends them, and as they're kept once shown. */
export interface Shared { ruledOut: string[]; maybe: string[]; suspect: string[]; trust: string[] }
/** What the screen remembers in this tab only. */
export type Local = Record<string, any>;
export interface PageState { view: View | null; status: string; viewAt: number; local: Local }
