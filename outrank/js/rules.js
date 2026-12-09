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
export const OPENING_SPOTS = [2, 1, 3, 0, 4]; // home-row columns for the opening card, then for each tie after it
export const MAX_PLAYERS = 12; // two players; everyone else watches
export const CHAT_MAX = 60;
export const STATE_VERSION = 1;

const SUITS = { R: ['h', 'd'], B: ['s', 'c'] };
const RANKS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]; // 11 J, 12 Q, 13 K, 14 A
const RANK_NAMES = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
const SUIT_NAMES = { h: 'hearts', d: 'diamonds', s: 'spades', c: 'clubs' };
export const SUIT_SYMBOLS = { h: '♥', d: '♦', s: '♠', c: '♣' };

export const rnd = (n) => Math.floor(Math.random() * n);
export const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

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

// ---------------------------------------------------------------- state

const newStats = () => ({ games: 0, draws: 0, players: {} });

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
    opening: null, // { round, picks: { R, B } } while choosing opening cards
    turn: null, // whose turn it is during play
    last: null, // the latest move, for highlighting: { seat, kind: 'open' | 'play' | 'discard', card, cell?, took? }
    winner: null, // 'R' | 'B' | 'draw'
    reason: '',
    underdog: false, // the winner's last card on the board was a 2 or a 3
    chat: [],
    stats: newStats(),
    recorded: false,
  };
}

export function normalizeState(S) {
  S.stats = S.stats || newStats();
  return S;
}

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
  Object.assign(S, { turn: null, last: null, winner: null, reason: '', underdog: false, recorded: false });
}

/** Both opening cards are in: place them, and the lower card starts. A tie goes again. */
function resolveOpening(S) {
  const { round, picks } = S.opening;
  const col = OPENING_SPOTS[round];
  for (const s of SEATS) S.board[cellAt(HOME[s], col)] = { card: picks[s], seat: s, depth: 1 };
  S.last = { seat: null, kind: 'open', cards: { ...picks } };
  const r = rankOf(picks.R), b = rankOf(picks.B);
  if (r === b && round + 1 < OPENING_SPOTS.length && SEATS.every((s) => cardsLeft(S, s))) {
    S.opening = { round: round + 1, picks: { R: null, B: null } };
    for (const s of SEATS) draw(S, s);
    return;
  }
  S.opening = null;
  S.phase = 'play';
  startTurn(S, r === b ? SEATS[rnd(2)] : r < b ? 'R' : 'B');
}

function startTurn(S, seat) {
  S.turn = seat;
  draw(S, seat);
}

/** After a move: the other player goes next if they have cards left; the game ends when nobody has. */
function endTurn(S, seat) {
  const other = OTHER[seat];
  if (cardsLeft(S, other)) startTurn(S, other);
  else if (cardsLeft(S, seat)) startTurn(S, seat);
  else finish(S);
}

function finish(S) {
  S.phase = 'over';
  S.turn = null;
  const n = spaces(S.board);
  if (n.R === n.B) {
    S.winner = 'draw';
    S.reason = `Both players hold ${n.R} spaces.`;
  } else {
    const w = n.R > n.B ? 'R' : 'B';
    S.winner = w;
    S.reason = `${SEAT_NAMES[w]} holds ${n[w]} spaces to ${SEAT_NAMES[OTHER[w]]}’s ${n[OTHER[w]]}.`;
    S.underdog = !!S.last && S.last.kind === 'play' && S.last.seat === w && rankOf(S.last.card) <= 3;
  }
  recordGame(S);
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
  // Take a seat ({ seat: 'R' | 'B' }) or watch ({ seat: null }). During a game,
  // someone watching can take over a seat that's empty or whose player is offline.
  seat(S, a, { id, p, phase }) {
    const target = a.seat ?? null;
    if (target !== null && !SEATS.includes(target)) return 'Unknown seat.';
    const holder = target && seated(S, target);
    if (phase === 'lobby' || phase === 'over') {
      if (holder && holder !== id) return `${S.players[holder].name} is already playing ${SEAT_NAMES[target]}.`;
      p.seat = target;
      return;
    }
    if (p.seat) return 'You’re in the middle of a game.';
    if (!target) return;
    if (holder && S.players[holder].online) return `${S.players[holder].name} is still playing ${SEAT_NAMES[target]}.`;
    if (holder) S.players[holder].seat = null;
    p.seat = target;
  },

  swap(S, a, { isHost, phase }) {
    if (!isHost) return 'Only the host can swap colors.';
    if (phase !== 'lobby' && phase !== 'over') return 'Swap colors between games.';
    const r = seated(S, 'R'), b = seated(S, 'B');
    if (r) S.players[r].seat = 'B';
    if (b) S.players[b].seat = 'R';
  },

  kick(S, a, { isHost }) {
    if (!isHost) return 'Only the host can remove players.';
    const target = String(a.id);
    if (target === S.host || !S.players[target]) return 'Can’t remove that player.';
    delete S.players[target]; // a seat left empty mid-game can be taken by someone watching
  },

  start(S, a, { isHost, phase }) {
    if (!isHost) return 'Only the host can start the game.';
    if (phase !== 'lobby' && phase !== 'over') return 'The game has already started.';
    for (const s of SEATS) {
      const id = seated(S, s);
      if (!id || !S.players[id].online) return `${SEAT_NAMES[s]} needs a player.`;
    }
    deal(S);
  },

  // The opening card, placed face down in the home row until both are in.
  open(S, a, { seat, phase }) {
    if (phase !== 'opening' || !seat) return 'It’s not time for opening cards.';
    if (S.opening.picks[seat]) return 'Your opening card is already down.';
    const i = S.hands[seat].indexOf(a.card);
    if (i < 0) return 'That card isn’t in your hand.';
    S.hands[seat].splice(i, 1);
    S.opening.picks[seat] = a.card;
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
    S.board[cell] = { card: a.card, seat, depth: (top?.depth || 0) + 1 };
    S.last = { seat, kind: 'play', card: a.card, cell, took: top && top.seat !== seat ? top.card : null };
    endTurn(S, seat);
  },

  discard(S, a, { seat, phase }) {
    if (phase !== 'play' || !seat) return 'It’s not time to play.';
    if (S.turn !== seat) return 'It’s not your turn.';
    const i = S.hands[seat].indexOf(a.card);
    if (i < 0) return 'That card isn’t in your hand.';
    S.hands[seat].splice(i, 1);
    S.discards[seat]++;
    S.last = { seat, kind: 'discard', card: a.card };
    endTurn(S, seat);
  },

  chat(S, a, { id, now }) {
    const text = clean(a.text, 240);
    if (!text) return;
    S.chat.push({ from: id, text, ts: now });
    if (S.chat.length > CHAT_MAX) S.chat.splice(0, S.chat.length - CHAT_MAX);
  },

  reset(S, a, { isHost }) {
    if (!isHost) return 'Only the host can do that.';
    Object.assign(S, { phase: 'lobby', board: Array(SIZE * SIZE).fill(null), opening: null, turn: null, last: null, winner: null, reason: '', underdog: false });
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
    if (target === id || !S.players[target]) return 'Pick another player to host.';
    if (!S.players[target].online) return `${S.players[target].name} is offline.`;
    S.host = target;
  },
};

/** Applies one player's action. Returns null on success, or why it was refused. */
export function act(S, id, a, opts = {}) {
  const p = S.players[id];
  if (!p || !a || typeof a !== 'object') return 'You’re not in this room.';
  const handler = Object.hasOwn(ACTIONS, a.type) ? ACTIONS[a.type] : null;
  if (!handler) return 'Unknown action.';
  const ctx = { id, p, seat: p.seat, phase: S.phase, isHost: id === S.host, now: opts.now ?? Date.now() };
  return handler(S, a, ctx) ?? null;
}

// ---------------------------------------------------------------- views

/** What one player may see: everything on the board, but only their own hand. */
export function viewFor(S, id) {
  const p = S.players[id];
  const mine = p ? p.seat : null;
  const players = {};
  for (const pid in S.players) {
    const q = S.players[pid];
    players[pid] = { name: q.name, seat: q.seat, online: q.online };
  }
  const counts = {};
  for (const s of SEATS) counts[s] = { hand: S.hands[s].length, deck: S.decks[s].length, discards: S.discards[s] };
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
      col: OPENING_SPOTS[S.opening.round],
      down: { R: !!S.opening.picks.R, B: !!S.opening.picks.B }, // face down: whether, not what
      mine: mine ? S.opening.picks[mine] : null,
    },
    turn: S.turn,
    // a discard stays face down: only the player who threw it away sees which card it was
    last: S.last && S.last.kind === 'discard' && S.last.seat !== mine ? { ...S.last, card: null } : S.last,
    spaces: spaces(S.board),
    winner: S.winner,
    reason: S.reason,
    underdog: S.underdog,
    chat: S.chat,
    stats: S.stats,
  };
}
