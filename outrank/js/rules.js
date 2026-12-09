// Outrank game rules. Pure functions with no DOM or network access, so they
// run the same way in the host's browser and in the Node tests.
//
// Two players, Red and Black, each hold half a deck (Red: hearts and diamonds,
// Black: spades and clubs). They take spaces on a 5×5 board by playing cards:
// on an empty space, or on top of a lower card. Every card played has to link
// back to the player's home row through spaces they hold (up, down, left or
// right; not diagonally). When both run out of cards, most spaces wins.
//
// The host keeps the full state `S`. act() applies one player's action;
// viewFor() builds what one player may see (never the other player's hand).

export const SEATS = ['R', 'B'];
export const OTHER = { R: 'B', B: 'R' };
export const SEAT_NAMES = { R: 'Red', B: 'Black' };
export const SIZE = 5; // the board is SIZE × SIZE
export const HAND = 3; // cards in hand at the start of each turn
export const HOME = { R: SIZE - 1, B: 0 }; // each player's home row (Red's is row 4, Black's row 0)
export const OPENING_COL = 2; // the first opening card goes in the middle of the home row
export const MAX_PLAYERS = 12; // two players; everyone else watches
export const TAKEOVER_AFTER = 30000; // ms a player must be gone before someone watching can take their seat mid-game
export const CHAT_MAX = 60;
export const LOG_MAX = 12; // moves kept in the move log
export const STATE_VERSION = 1;

const SUITS = { R: ['h', 'd'], B: ['s', 'c'] };
const RANKS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]; // 11 J, 12 Q, 13 K, 14 A
const RANK_NAMES = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
const SUIT_NAMES = { h: 'hearts', d: 'diamonds', s: 'spades', c: 'clubs' };
export const SUIT_SYMBOLS = { h: '♥', d: '♦', s: '♠', c: '♣' };

export const rnd = (n) => Math.floor(Math.random() * n);
export const clean = (s, max) => (typeof s === 'string' || typeof s === 'number' ? String(s) : '').replace(/\s+/g, ' ').trim().slice(0, max);
const has = (o, k) => !!o && Object.hasOwn(o, k);

export function shuffled(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------------------------------------------------------------- cards

/** Cards are strings: rank then suit, e.g. '14h' is the ace of hearts. */
export const rankOf = (card) => parseInt(card, 10);
export const suitOf = (card) => card.slice(-1);
export const rankName = (rank) => RANK_NAMES[rank] || String(rank);
export const cardName = (card) => `${rankName(rankOf(card))} of ${SUIT_NAMES[suitOf(card)]}`;
export const cardLabel = (card) => rankName(rankOf(card)) + SUIT_SYMBOLS[suitOf(card)];

/** One player's 26 cards, in order. */
export const deckFor = (seat) => SUITS[seat].flatMap((s) => RANKS.map((r) => r + s));

// ---------------------------------------------------------------- the board

export const cellAt = (row, col) => row * SIZE + col;
export const rowOf = (cell) => Math.floor(cell / SIZE);
export const colOf = (cell) => cell % SIZE;

function neighbours(cell) {
  const r = rowOf(cell), c = colOf(cell);
  const out = [];
  if (r > 0) out.push(cell - SIZE);
  if (r < SIZE - 1) out.push(cell + SIZE);
  if (c > 0) out.push(cell - 1);
  if (c < SIZE - 1) out.push(cell + 1);
  return out;
}

/** The spaces a player holds that link back to their home row. */
export function linked(board, seat) {
  const home = HOME[seat];
  const seen = new Set();
  const queue = [];
  for (let c = 0; c < SIZE; c++) {
    const cell = cellAt(home, c);
    if (board[cell]?.seat === seat) {
      seen.add(cell);
      queue.push(cell);
    }
  }
  while (queue.length) {
    for (const n of neighbours(queue.shift())) {
      if (!seen.has(n) && board[n]?.seat === seat) {
        seen.add(n);
        queue.push(n);
      }
    }
  }
  return seen;
}

/**
 * Where a card of this rank can go: any space in the home row or next to a
 * linked space, that is empty or topped by a lower card (either player's).
 */
export function legalCells(board, seat, rank) {
  const reach = new Set();
  for (let c = 0; c < SIZE; c++) reach.add(cellAt(HOME[seat], c));
  for (const cell of linked(board, seat)) for (const n of neighbours(cell)) reach.add(n);
  return [...reach].filter((cell) => !board[cell] || rankOf(board[cell].card) < rank).sort((a, b) => a - b);
}

export function spaces(board) {
  const n = { R: 0, B: 0 };
  for (const cell of board) if (cell) n[cell.seat]++;
  return n;
}

/**
 * Home-row columns where a seat's next opening card can go: the middle for
 * the first one, then after a tie any empty space beside one of their own
 * opening cards (so either side of the first).
 */
export function openingCols(board, seat, round) {
  const row = HOME[seat];
  if (round === 0) return board[cellAt(row, OPENING_COL)] ? [] : [OPENING_COL];
  const cols = [];
  for (let c = 0; c < SIZE; c++) {
    if (board[cellAt(row, c)]) continue;
    if ([c - 1, c + 1].some((n) => n >= 0 && n < SIZE && board[cellAt(row, n)]?.seat === seat)) cols.push(c);
  }
  return cols;
}

// ---------------------------------------------------------------- state

const newStats = () => ({ games: 0, draws: 0, players: {} });
// tiebreak: a game level on spaces goes to whoever has more spaces linked to home, then fewer discards.
const defaultSettings = () => ({ tiebreak: true });
const noRematch = () => ({ R: false, B: false });

export function newGame(room, hostId) {
  return {
    v: STATE_VERSION,
    room,
    host: hostId,
    phase: 'lobby', // lobby → opening → play → over
    seq: 0,
    players: {}, // id → { name, seat: 'R' | 'B' | null (watching), online, seq }
    board: Array(SIZE * SIZE).fill(null), // each space: null or { card, seat, depth } (depth = cards stacked there)
    decks: { R: [], B: [] }, // face down, top card last
    hands: { R: [], B: [] },
    discards: { R: 0, B: 0 },
    opening: null, // { round, picks: { R, B } } while choosing opening cards; a pick is { card, col }
    turn: null, // whose turn it is during play
    last: null, // the latest move, for highlighting: { seat, kind: 'open' | 'play' | 'discard', card, cell?, took? }
    log: [], // the game's latest moves, oldest first: like `last`, each numbered n
    moves: 0, // moves made this game, for numbering the log
    lastPlayed: { R: null, B: null }, // each player's latest card put on the board
    winner: null, // 'R' | 'B' | 'draw'
    final: null, // who played which color in the game that just ended: { R: id, B: id, names: { R, B } }
    reason: '',
    underdog: false, // the winner's last card on the board was a 2 or a 3
    chat: [],
    stats: newStats(),
    recorded: false,
    settings: defaultSettings(),
    rematch: noRematch(), // after a game: which seats' players want to play again
  };
}

export function normalizeState(S) {
  S.stats = S.stats || newStats();
  S.lastPlayed = S.lastPlayed || { R: null, B: null };
  if (S.final === undefined) S.final = null;
  S.settings = { ...defaultSettings(), ...(S.settings || {}) };
  if (!S.rematch) S.rematch = noRematch();
  if (!Array.isArray(S.log)) S.log = [];
  if (typeof S.moves !== 'number') S.moves = S.log.length;
  for (const m of S.chat) if (!m.n) m.n = ++S.seq; // saves from before chat was numbered
  if (S.opening) {
    // saves from before players chose where their tie-break card goes held just the card
    for (const s of SEATS) {
      const p = S.opening.picks[s];
      if (typeof p === 'string') S.opening.picks[s] = { card: p, col: openingCols(S.board, s, S.opening.round)[0] ?? OPENING_COL };
    }
  }
  return S;
}

/** Moves the game's timestamps onto another browser's clock (after a host hand-off). */
export function shiftClock(S, ms) {
  for (const m of S.chat) m.ts += ms;
}

/** Whether an offline player can be dropped to make room: anyone between games, or someone who was watching. */
export const removable = (S, id) => S.phase === 'lobby' || S.phase === 'over' || !S.players[id].seat;

/** The player sitting in a seat, or null. */
export const seated = (S, seat) => Object.keys(S.players).find((id) => S.players[id].seat === seat) || null;

/** People watching, in the order they arrived. */
export const watchers = (S) =>
  Object.keys(S.players).filter((id) => !S.players[id].seat).sort((a, b) => S.players[a].seq - S.players[b].seq);

/** In the lobby, newcomers take a free seat (Red first). Otherwise they watch. */
export function addPlayer(S, id, name) {
  let seat = null;
  if (S.phase === 'lobby' || S.phase === 'over') seat = SEATS.find((s) => !seated(S, s)) || null;
  S.players[id] = { name: clean(name, 20) || 'Player', seat, online: true, seq: ++S.seq };
}

const cardsLeft = (S, seat) => S.hands[seat].length + S.decks[seat].length;

/** Why a game can't start with the seats as they are, or null. */
function seatsProblem(S) {
  for (const s of SEATS) {
    const id = seated(S, s);
    if (!id || !S.players[id].online) return `${SEAT_NAMES[s]} needs a player online.`;
  }
  return null;
}

function draw(S, seat) {
  while (S.hands[seat].length < HAND && S.decks[seat].length) S.hands[seat].push(S.decks[seat].pop());
}

function deal(S) {
  S.board = Array(SIZE * SIZE).fill(null);
  for (const s of SEATS) {
    S.decks[s] = shuffled(deckFor(s));
    S.hands[s] = [];
    S.discards[s] = 0;
    draw(S, s);
  }
  S.phase = 'opening';
  S.opening = { round: 0, picks: { R: null, B: null } };
  Object.assign(S, { turn: null, last: null, log: [], moves: 0, lastPlayed: { R: null, B: null }, winner: null, final: null, reason: '', underdog: false, recorded: false, rematch: noRematch() });
}

/** Records a move as the latest one, and in the move log. */
function logMove(S, move) {
  S.last = move;
  S.log.push({ n: ++S.moves, ...move });
  if (S.log.length > LOG_MAX) S.log.splice(0, S.log.length - LOG_MAX);
}

/**
 * Both opening cards are in: turn them up, and the lower card starts. A tie
 * goes again, each player choosing a space beside their earlier opening cards.
 * If a player has run out of room or cards for that, a coin toss decides.
 */
function resolveOpening(S) {
  const { round, picks } = S.opening;
  for (const s of SEATS) S.board[cellAt(HOME[s], picks[s].col)] = { card: picks[s].card, seat: s, depth: 1, under: [] };
  logMove(S, { seat: null, kind: 'open', cards: { R: picks.R.card, B: picks.B.card } });
  const r = rankOf(picks.R.card), b = rankOf(picks.B.card);
  if (r === b && SEATS.every((s) => cardsLeft(S, s) && openingCols(S.board, s, round + 1).length)) {
    S.opening = { round: round + 1, picks: { R: null, B: null } };
    for (const s of SEATS) draw(S, s);
    return;
  }
  S.opening = null;
  S.phase = 'play';
  for (const s of SEATS) draw(S, s); // both hands are full before the first move
  startTurn(S, r === b ? SEATS[rnd(2)] : r < b ? 'R' : 'B');
}

function startTurn(S, seat) {
  S.turn = seat;
  draw(S, seat); // already full, except in a game saved before players drew at the end of their turn
}

/**
 * After a move: the player draws back up straight away, so they can plan
 * their next move during the other player's turn. Then the other player goes
 * next if they have cards left; the game ends when nobody has.
 */
function endTurn(S, seat) {
  draw(S, seat);
  const other = OTHER[seat];
  if (cardsLeft(S, other)) startTurn(S, other);
  else if (cardsLeft(S, seat)) startTurn(S, seat);
  else finish(S);
}

function finish(S) {
  S.phase = 'over';
  S.turn = null;
  const ids = { R: seated(S, 'R'), B: seated(S, 'B') };
  S.final = { ...ids, names: { R: ids.R ? S.players[ids.R].name : '', B: ids.B ? S.players[ids.B].name : '' } };
  const n = spaces(S.board);
  const { winner, reason } = n.R !== n.B ? bySpaces(n) : S.settings.tiebreak ? tiebreak(S, n.R) : { winner: 'draw', reason: `Both players hold ${n.R} spaces.` };
  S.winner = winner;
  S.reason = reason;
  S.underdog = winner !== 'draw' && !!S.lastPlayed[winner] && rankOf(S.lastPlayed[winner]) <= 3;
  recordGame(S);
}

function bySpaces(n) {
  const w = n.R > n.B ? 'R' : 'B';
  return { winner: w, reason: `${SEAT_NAMES[w]} holds ${n[w]} spaces to ${SEAT_NAMES[OTHER[w]]}’s ${n[OTHER[w]]}.` };
}

const cards = (k) => `${k} card${k === 1 ? '' : 's'}`;

/** A game level on spaces: more spaces still linked to home wins, then fewer discards; otherwise a draw. */
function tiebreak(S, held) {
  const l = { R: linked(S.board, 'R').size, B: linked(S.board, 'B').size };
  const d = S.discards;
  if (l.R !== l.B) {
    const w = l.R > l.B ? 'R' : 'B', o = OTHER[w];
    return { winner: w, reason: `Both players hold ${held} spaces. Tiebreak: ${SEAT_NAMES[w]} has ${l[w]} still linked to home, ${SEAT_NAMES[o]} ${l[o]}.` };
  }
  if (d.R !== d.B) {
    const w = d.R < d.B ? 'R' : 'B', o = OTHER[w];
    return { winner: w, reason: `Both players hold ${held} spaces, ${l.R} of them linked to home. Tiebreak: ${SEAT_NAMES[w]} discarded ${cards(d[w])}, ${SEAT_NAMES[o]} ${cards(d[o])}.` };
  }
  return { winner: 'draw', reason: `Both players hold ${held} spaces, ${l.R} of them linked to home, and each discarded ${cards(d.R)}.` };
}

function recordGame(S) {
  if (S.recorded) return;
  S.recorded = true;
  S.stats.games++;
  if (S.winner === 'draw') S.stats.draws++;
  const n = spaces(S.board);
  for (const s of SEATS) {
    const id = seated(S, s);
    if (!id) continue;
    const st = S.stats.players[id] || (S.stats.players[id] = { name: '', played: 0, won: 0, spaces: 0 });
    st.name = S.players[id].name;
    st.played++;
    st.spaces += n[s];
    if (S.winner === s) st.won++;
  }
}

// ---------------------------------------------------------------- actions

// Each handler gets (S, action, ctx) and returns an error string to refuse,
// or nothing to accept. ctx = { id, p, seat, phase, isHost, now }.
const ACTIONS = {
  // Take a seat ({ seat: 'R' | 'B' }) or watch ({ seat: null }). A seat whose
  // player is offline can be taken: between games at once, and during a game
  // once they've been gone TAKEOVER_AFTER, so a dropped connection can come back.
  seat(S, a, { id, p, phase, now }) {
    const target = a.seat ?? null;
    if (target !== null && !SEATS.includes(target)) return 'Unknown seat.';
    const holder = target && seated(S, target);
    const h = holder ? S.players[holder] : null;
    if (phase === 'lobby' || phase === 'over') {
      if (h && holder !== id && h.online) return `${h.name} is already playing ${SEAT_NAMES[target]}.`;
      if (h && holder !== id) h.seat = null;
      p.seat = target;
      S.rematch = noRematch(); // a rematch is between the players sitting down
      return;
    }
    if (p.seat) return 'You’re in the middle of a game.';
    if (!target) return;
    if (h && h.online) return `${h.name} is still playing ${SEAT_NAMES[target]}.`;
    const gone = h ? now - (h.offlineAt ?? 0) : Infinity;
    if (gone < TAKEOVER_AFTER) {
      return `${h.name} only just dropped out. If they’re not back in ${Math.ceil((TAKEOVER_AFTER - gone) / 1000)} seconds, you can take over.`;
    }
    if (h) h.seat = null;
    p.seat = target;
  },

  swap(S, a, { isHost, phase }) {
    if (!isHost) return 'Only the host can swap colors.';
    if (phase !== 'lobby' && phase !== 'over') return 'Swap colors between games.';
    const r = seated(S, 'R'), b = seated(S, 'B');
    if (r) S.players[r].seat = 'B';
    if (b) S.players[b].seat = 'R';
    S.rematch = noRematch();
  },

  kick(S, a, { isHost }) {
    if (!isHost) return 'Only the host can remove players.';
    const target = String(a.id);
    if (target === S.host || !has(S.players, target)) return 'Can’t remove that player.';
    const p = S.players[target];
    if ((S.phase === 'opening' || S.phase === 'play') && p.seat && p.online) return `${p.name} is playing: you can remove them if they go offline.`;
    delete S.players[target]; // a seat left empty mid-game can be taken by someone watching
    S.rematch = noRematch();
  },

  // Starts a game; { swap: true } swaps colors first. Nothing changes unless the game can start.
  start(S, a, { isHost, phase }) {
    if (!isHost) return 'Only the host can start the game.';
    if (phase !== 'lobby' && phase !== 'over') return 'The game has already started.';
    const no = seatsProblem(S);
    if (no) return no;
    if (a.swap) for (const id of SEATS.map((s) => seated(S, s))) S.players[id].seat = OTHER[S.players[id].seat];
    deal(S);
  },

  // After a game, a player says they'd play again ({ want: false } takes it back). Once both do, the next game starts.
  rematch(S, a, { seat, phase }) {
    if (phase !== 'over' || !seat) return 'The players can ask for a rematch after a game.';
    const want = a.want !== false;
    if (want && S.rematch[OTHER[seat]]) {
      // the second yes starts the game, so it waits until both players are here
      const no = seatsProblem(S);
      if (no) return no;
      deal(S);
      return;
    }
    S.rematch[seat] = want;
  },

  // Between games, the host's settings: { tiebreak: true | false }.
  settings(S, a, { isHost, phase }) {
    if (!isHost) return 'Only the host can change the settings.';
    if (phase !== 'lobby' && phase !== 'over') return 'Change the settings between games.';
    if (a.tiebreak !== undefined) {
      if (typeof a.tiebreak !== 'boolean') return 'Unknown setting.';
      S.settings.tiebreak = a.tiebreak;
    }
  },

  // The opening card, placed face down in the home row until both are in: { card, col }.
  open(S, a, { seat, phase }) {
    if (phase !== 'opening' || !seat) return 'It’s not time for opening cards.';
    if (S.opening.picks[seat]) return 'Your opening card is already down.';
    const i = S.hands[seat].indexOf(a.card);
    if (i < 0) return 'That card isn’t in your hand.';
    const cols = openingCols(S.board, seat, S.opening.round);
    const col = a.col ?? (cols.length === 1 ? cols[0] : null); // with only one choice, the space can be left out
    if (!cols.includes(col)) {
      return S.opening.round === 0 ? 'Your opening card goes in the middle of your home row.' : 'Place it in your home row, beside one of your opening cards.';
    }
    S.hands[seat].splice(i, 1);
    S.opening.picks[seat] = { card: a.card, col };
    if (SEATS.every((s) => S.opening.picks[s])) resolveOpening(S);
  },

  play(S, a, { seat, phase }) {
    if (phase !== 'play' || !seat) return 'It’s not time to play.';
    if (S.turn !== seat) return 'It’s not your turn.';
    const i = S.hands[seat].indexOf(a.card);
    if (i < 0) return 'That card isn’t in your hand.';
    const cell = a.cell;
    if (!Number.isInteger(cell) || cell < 0 || cell >= SIZE * SIZE) return 'Pick a space on the board.';
    const top = S.board[cell];
    if (top && rankOf(top.card) === rankOf(a.card)) return 'A card can’t go on one of the same rank.';
    if (top && rankOf(top.card) > rankOf(a.card)) return `A ${rankName(rankOf(a.card))} can’t beat a ${rankName(rankOf(top.card))}.`;
    if (!legalCells(S.board, seat, rankOf(a.card)).includes(cell)) return 'That space doesn’t link back to your home row.';
    S.hands[seat].splice(i, 1);
    // the covered cards stay in the pile, face up, so anyone can see what's underneath (newest first)
    const under = top ? [{ card: top.card, seat: top.seat }, ...(top.under || [])] : [];
    S.board[cell] = { card: a.card, seat, depth: (top?.depth || 0) + 1, under };
    logMove(S, { seat, kind: 'play', card: a.card, cell, took: top && top.seat !== seat ? top.card : null });
    S.lastPlayed[seat] = a.card;
    endTurn(S, seat);
  },

  discard(S, a, { seat, phase }) {
    if (phase !== 'play' || !seat) return 'It’s not time to play.';
    if (S.turn !== seat) return 'It’s not your turn.';
    const i = S.hands[seat].indexOf(a.card);
    if (i < 0) return 'That card isn’t in your hand.';
    S.hands[seat].splice(i, 1);
    S.discards[seat]++;
    logMove(S, { seat, kind: 'discard', card: a.card });
    S.lastPlayed[seat] = null; // an underdog finish needs the 2 or 3 to be the winner's very last move
    endTurn(S, seat);
  },

  chat(S, a, { id, now }) {
    const text = clean(a.text, 240);
    if (!text) return;
    S.chat.push({ from: id, text, ts: now, n: ++S.seq }); // n: new messages are told apart by this, as a hand-off moves ts
    if (S.chat.length > CHAT_MAX) S.chat.splice(0, S.chat.length - CHAT_MAX);
  },

  reset(S, a, { isHost }) {
    if (!isHost) return 'Only the host can do that.';
    Object.assign(S, { phase: 'lobby', board: Array(SIZE * SIZE).fill(null), opening: null, turn: null, last: null, log: [], moves: 0, winner: null, final: null, reason: '', underdog: false, rematch: noRematch() });
    for (const s of SEATS) {
      S.decks[s] = [];
      S.hands[s] = [];
      S.discards[s] = 0;
    }
  },

  clearStats(S, a, { isHost, phase }) {
    if (!isHost) return 'Only the host can clear the scoreboard.';
    if (phase !== 'lobby' && phase !== 'over') return 'Clear the scoreboard between games.';
    S.stats = newStats();
  },

  // Makes another player the host. The network code then moves the game to their browser.
  handoff(S, a, { id, isHost }) {
    if (!isHost) return 'Only the host can hand off the game.';
    const target = String(a.id);
    if (target === id || !has(S.players, target)) return 'Pick another player to host.';
    if (!S.players[target].online) return `${S.players[target].name} is offline.`;
    S.host = target;
  },
};

/** Applies one player's action. Returns null on success, or why it was refused. */
export function act(S, id, a, opts = {}) {
  const p = has(S.players, id) ? S.players[id] : null;
  if (!p || !a || typeof a !== 'object') return 'You’re not in this room.';
  const handler = Object.hasOwn(ACTIONS, a.type) ? ACTIONS[a.type] : null;
  if (!handler) return 'Unknown action.';
  const ctx = { id, p, seat: p.seat, phase: S.phase, isHost: id === S.host, now: opts.now ?? Date.now() };
  return handler(S, a, ctx) ?? null;
}

// ---------------------------------------------------------------- views

/** What one player may see: everything on the board, but only their own hand. */
export function viewFor(S, id, now = Date.now()) {
  const p = has(S.players, id) ? S.players[id] : null;
  const mine = p ? p.seat : null;
  const midGame = S.phase === 'opening' || S.phase === 'play';
  const players = {};
  for (const pid of Object.keys(S.players)) {
    const q = S.players[pid];
    players[pid] = {
      name: q.name,
      seat: q.seat,
      online: q.online,
      left: !q.online && q.offlineAt === 0, // left on purpose: their seat can be taken at once
      // a seated player who dropped out mid-game: ms until someone watching can take over (0 = now)
      wait: !q.online && q.seat && midGame ? Math.max(0, TAKEOVER_AFTER - (now - (q.offlineAt ?? 0))) : null,
    };
  }
  const counts = {};
  for (const s of SEATS) counts[s] = { held: S.hands[s].length, deck: S.decks[s].length, discards: S.discards[s] };
  // a discard stays face down: only the player who threw it away sees which card it was
  const seen = (m) => (m && m.kind === 'discard' && m.seat !== mine ? { ...m, card: null } : m);
  return {
    room: S.room,
    host: S.host,
    me: id,
    mySeat: mine,
    phase: S.phase,
    players,
    seats: { R: seated(S, 'R'), B: seated(S, 'B') },
    watchers: watchers(S),
    board: S.board,
    hand: mine ? S.hands[mine] : null,
    counts,
    opening: S.opening && {
      round: S.opening.round,
      cols: mine ? openingCols(S.board, mine, S.opening.round) : [], // where your next opening card may go
      down: { R: S.opening.picks.R?.col ?? null, B: S.opening.picks.B?.col ?? null }, // where each face-down card sits, not what it is
      mine: mine ? S.opening.picks[mine]?.card ?? null : null,
    },
    turn: S.turn,
    last: seen(S.last),
    log: S.log.map(seen),
    spaces: spaces(S.board),
    winner: S.winner,
    final: S.phase === 'over' ? S.final : null,
    reason: S.reason,
    underdog: S.underdog,
    chat: S.chat,
    stats: S.stats,
    settings: S.settings,
    rematch: S.phase === 'over' ? S.rematch : null,
  };
}
