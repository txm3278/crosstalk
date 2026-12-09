# Game Night

Small online games to play with friends, each on their own screen. No accounts, nothing to install.

**Play:** https://txm3278.github.io/game-night/

| Game | Players | What it is |
| --- | --- | --- |
| [Crosstalk](https://txm3278.github.io/game-night/crosstalk/) | 4–16, two teams | Give clues your team can decode without letting the other team crack your code. |
| [Outrank](https://txm3278.github.io/game-night/outrank/) | 2, plus watchers | Beat your opponent's cards with higher ones on a 5×5 board and hold the most ground. |

Players connect directly to each other in the browser (via PeerJS). Whoever creates a room keeps their tab open: their browser runs the game. If they need to go, **Leave** passes the game to another player's browser. Nothing is stored on a server.

## Crosstalk

1. One person opens the page, enters a name and clicks **Create a room**.
2. Everyone else opens the same page, enters their name and the 5-letter room code, and picks a team. Each team needs at least two players.
3. Each team has four secret words, numbered 1 to 4. Every round, one player per team gets a three-digit code (like 3·1·4) and writes a clue for each of those words.
4. Your team guesses your code. From round 2, you also try to guess the other team's.
5. Guess theirs right: one intercept. Miss your own: one fumble. Two intercepts wins, two fumbles loses.

#### Settings

The host sets these in the waiting room before starting:

- **Word packs:** Classic, Food & drink, Animals & nature, Places, Science & space, Myths & monsters. Mix any of them.
- **Your own words:** inside jokes, names, places. Other players only see how many you added.
- **Rounds:** no limit (the default: play until a team wins), or 6, 8 or 10.
- **Timer:** off, 30, 60 or 90 seconds. Once one team finishes a step, the other team has that long. Unsent clues are sent as typed, and unfinished guesses are locked in as they are.

#### Also in the room

- **Watching:** anyone can watch instead of playing, and people who arrive mid-game start out watching. Watchers never see secret words or team chat, and can join a team at any time.
- **Tonight's scoreboard:** wins for each team and each player's record, kept across games in the same room until the host clears it.
- **Sounds:** short cues for your turn, results and chat. Each player can turn them off.
- **Clue check:** an encryptor can't send a clue that gives away one of their own words, such as the word itself, another form of it ("foggy" for fog), or part of it ("ham" for hamburger, "beehive" for bee). It works in any alphabet and ignores accents.
- **Team notes:** each team keeps shared notes on what the other team's words might be. They show beside the other team's past clues and on the intercept buttons.
- **Hand off hosting:** the host can make another player the host, and leaving hands the game over automatically, so the game keeps going.

## Outrank

1. Red against Black. Each player gets half a deck: Red has the hearts and diamonds, Black the spades and clubs. Aces are high.
2. The board is 5×5, and your home row is the edge nearest you.
3. To start, both players secretly place a card in the middle of their home row. The lower card moves first. On a tie, each player places another card on either side of their first one.
4. On your turn, draw back up to three cards, then play one on an empty space or on top of a lower card (yours or theirs). Or discard one.
5. Every card must link back to your home row through spaces you hold: up, down, left or right, not diagonally.
6. When both players run out of cards, whoever holds the most spaces wins.

The first two people in the room play; anyone else watches, and can take over a seat if a player has been gone for 30 seconds (or left on purpose). The host can end a game that can't go on, swap colors between games, and a scoreboard keeps track of the night.

## How it's built

Plain HTML, CSS and JavaScript modules. There is no build step: GitHub Pages serves the files as they are.

| Path | What it does |
| --- | --- |
| `index.html` | The Game Night home page, listing the games |
| `common/net.js` | Connections, shared by every game: the host's browser runs the game and sends each player their own view. Also hands the game to another player when the host leaves. Each tab has a secret token that only it and the host know; everyone else only ever sees a separate public id, so nobody can connect as someone else |
| `common/dom.js` | Screen helpers: keeps keyboard focus and typing across redraws, tells screen readers what changed, and cleans up views from the host before they're drawn |
| `common/storage.js` | Saved state in the browser, with a key prefix per game |
| `common/sound.js` | Sound effects, made with Web Audio (no audio files) |
| `common/base.css` | The shared look: colors, fonts, buttons, header, chat, player lists |
| `<game>/index.html` | A game's landing page |
| `<game>/js/rules.js` | The game's rules, as pure functions: `act()` applies a player's action, `viewFor()` builds what one player may see |
| `<game>/js/ui.js` | Draws the game screen from a view |
| `<game>/js/main.js` | Starts the game and handles clicks and forms |
| `<game>/test/rules.test.js` | Tests for the rules |
| `common/test/net.test.js` | Tests for the connections, with a stand-in for PeerJS (`common/testing/fake-peer.js`) |

### Adding a game

1. Make a folder for it, with an `index.html` that loads `../common/base.css` and the PeerJS script.
2. Write `js/rules.js` with `newGame`, `addPlayer`, `act`, `viewFor`, `normalizeState`, `MAX_PLAYERS` and `STATE_VERSION`. `act` must handle `{ type: 'handoff', id }` so the host can pass the game on. Optionally add `shiftClock` (moves timestamps after a hand-off), `removable` (which offline players can make room in a full room) and `expire` (for a game clock). Outrank's rules are a short example.
3. In `js/main.js`, call `net.init({ game: rules, idPrefix: '<game>-v1-', keys: keysFor('<xx>-'), ... })` with a prefix of its own.
4. Add tests next to it, and a card for it on the home page.

## Running it locally

Browsers won't load JavaScript modules from a file on disk, so serve the folder:

```
python -m http.server 8000
```

Then open http://localhost:8000 and pick a game. Open more tabs to play as more people.

Run the tests (Node 20 or newer):

```
node --test
```
