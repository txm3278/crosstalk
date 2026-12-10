// What Crosstalk's viewFor() returns and ui.js reads. Checked by tsc only.
export type TeamKey = 'A' | 'B';
export type Phase = 'lobby' | 'clue' | 'guess' | 'reveal' | 'tiebreak' | 'over';
/** Three digits from 1 to 4; 0 is an empty pick. */
export type Code = number[];
export interface Message { from: string; text: string; ts: number; n?: number }
/** One finished round for a team, as revealed to everyone. */
export interface RoundResult {
  code: Code;
  clues: string[];
  enc: string;
  decode: Code;
  intercept: Code | null; // null in round 1, before intercepts
  decOk: boolean;
  icpOk: boolean;
  late: boolean; // the timer locked it in
  // in a team's history once the game is over: who set each number, this team's own picks (dec) and the
  // other team's at this code (icp); left out during the game, and missing from rounds saved before it was kept
  pickBy?: { dec: (string | null)[]; icp: (string | null)[] };
}
/** How a team did at naming the other team's four words, in the tiebreak or after a game. */
export interface NameScore { m: boolean[]; typo?: boolean[]; n: number }
export interface TeamView {
  members: string[];
  enc: string | null;
  // who writes the team's clues next round, as things stand: whoever has gone longest without, skipping anyone away
  // (or whose page has been out of sight a while); null when no round is to come
  next: string | null;
  // who it'll be later without a new view, as pages out of sight pass that while: from ms after the view came, it's id (soonest first)
  nextLater: { ms: number; id: string }[];
  words: string[] | null; // your own team's, or both once the game is over (or for someone the host lets see everything)
  code: Code | null; // only for the encryptor (and anyone seeing everything), while clues are written and guessed
  clues: string[] | null;
  sent: boolean;
  draft: { decode: Code; intercept: Code } | null; // your own team's live picks
  pickBy: { dec: (string | null)[]; icp: (string | null)[] } | null; // who set each of those numbers
  locked: boolean;
  myLock: { decode: Code; intercept: Code | null; late?: boolean; by?: string | null } | null;
  intercepts: number;
  fumbles: number;
  history: (RoundResult & { r: number })[];
  chat: Message[];
  tb: { guess: string[]; by?: string } | null;
  tbIn: boolean;
  tbLast: string[] | null; // guesses the team unlocked to change
  notes: string[] | null;
  soloIn: number | null; // the encryptor alone: ms until they may decide for the team
  takeoverIn: number | null; // a teammate of an encryptor who dropped out: ms until they may take over (0 = now)
  awayIn: number | null; // in the tiebreak, with nobody on the team online: ms until the host may settle it without them (0 = now)
  ready: boolean; // after a round's results: the team said it's ready to move on
  readyBy: string | null; // who said so
  nudges: number; // nudges sent to this round's encryptor
  nudgeBy: string | null; // who sent the last one
  written: number; // while clues are written: how many of the three the encryptor has written so far (only the count)
  // after a game: the team's go at naming the other team's words; missed: nobody on the team was here (by: null), or the host showed the words without waiting (by: the host)
  named: (NameScore & { guess: string[]; by: string | null; skip?: boolean; missed?: boolean }) | null;
}
export interface View {
  room: string;
  host: string;
  me: string;
  myTeam: TeamKey | null;
  phase: Phase;
  round: number;
  maxRounds: number;
  gameNo: number; // games started in this room so far, this one included
  settings: {
    packs: string[];
    timer: number;
    clockFrom: 'first' | 'start';
    pause: boolean;
    stakes: number; // intercepts that win, and fumbles that lose: 2 or 3
    customCount: number;
    custom: string[] | null;
    poolSize: number;
    unused: number; // words in the pool not yet dealt in this room tonight
  };
  deadlineIn: number | null;
  pausedLeft: number | null; // ms left on a clock the host has paused
  held: boolean; // the host paused the clock, even if it hasn't started in this step yet
  // mark: a symbol the player picked, or ''; away: they said they'd be right back; elsewhere: their page is out of sight (common/looking.js)
  players: Record<string, { name: string; team: TeamKey | null; online: boolean; mark: string; away: boolean; elsewhere?: boolean }>;
  gone: { id: string; name: string }[]; // players the host removed from a team during this game
  spectators: string[];
  seers: string[]; // people watching whom the host lets see both teams' secrets this game
  teams: Record<TeamKey, TeamView>;
  chat: Message[];
  result: Record<TeamKey, RoundResult> | null;
  after: 'next' | 'tiebreak' | 'over' | null;
  winner: TeamKey | null;
  reason: string;
  tbResult: Record<TeamKey, NameScore> | null;
  stats: {
    games: number;
    draws: number;
    wins: Record<TeamKey, number>;
    players: Record<string, { name: string; played: number; won: number; clued: number; decoded: number; intercepted: number }>;
  };
  asks: { id: string; team: TeamKey }[] | null;
  myAsk: TeamKey | null;
  // picking a number, locking in, naming the other team's words, chatting or writing clues brought you back from
  // being away, or your page coming back in sight did, after the game marked you away for it ('look'): how many
  // times so far, and why the last time (BACK_ON and tidyLooks in rules.js)
  myBack: { n: number; why: 'pick' | 'lock' | 'tb' | 'name' | 'chat' | 'clue' | 'look' } | null;
  myPred: Record<TeamKey, Code> | null; // someone watching: their own guesses at both codes this round
  predRound: { id: string; okA: boolean | null; okB: boolean | null }[] | null; // at the results: how the people watching did (null: no guess)
  predTally: { id: string; name: string; right: number; tried: number }[] | null; // this game's codes guessed by people watching
  votes: { clue: string; n: number }[] | null; // after a game: best-clue votes, most first; a clue is 'A:2:0' (team, round, which)
  myVote: string | null;
  // in the waiting room, while two captains pick the teams: the captains, whose turn it is, and who's still to be picked
  picking: { capA: string; capB: string; turn: TeamKey; pool: string[] } | null;
}
/** What the screen remembers in this tab only. */
export type Local = Record<string, any>;
export interface PageState { view: View | null; status: string; deadlineAt: number | null; viewAt: number; local: Local }
