# Game Night

Small online games to play with friends, each on their own screen. No accounts, nothing to install.

**Play:** https://txm3278.github.io/game-night/

| Game | Players | What it is |
| --- | --- | --- |
| [Crosstalk](https://txm3278.github.io/game-night/crosstalk/) | 4–16, two teams | Give clues your team can decode without letting the other team crack your code. |
| [Outrank](https://txm3278.github.io/game-night/outrank/) | 2, plus watchers | Beat your opponent's cards with higher ones on a 5×5 board and hold the most ground. |

Players connect directly to each other in the browser (via PeerJS). Whoever creates a room keeps their tab open: their browser runs the game, and it asks before closing while others are playing. If they need to go, **Leave** passes the game to another player's browser, and everyone carries on within a second or two. If the host's tab does close, the game is saved in their browser: the others are told so, and rejoin where they left off when the host opens the room again. Nothing is stored on a server.

Direct connections work on most home and phone networks. Some office and school networks block them, and there's no relay server to fall back on yet (PeerJS's free ones have shut down), so on those networks try a phone hotspot. The page says so if its first try to reach the host times out, and **Cancel** stops trying while keeping the room to rejoin.

## Crosstalk

1. One person opens the page, enters a name and clicks **Create a room**.
2. Everyone else opens the same page, enters their name and the 5-letter room code, and picks a team. Each team needs at least two players.
3. Each team has four secret words, numbered 1 to 4. Every round, one player per team gets a three-digit code (like 3·1·4) and writes a clue for each of those words.
4. Your team guesses your code. From round 2, you also try to guess the other team's.
5. Guess theirs right: one intercept. Miss your own: one fumble. Two intercepts wins, two fumbles loses (or three of each, if the host picks a longer game).
6. If a round limit runs out, or both teams finish in the same round, the score is intercepts minus fumbles. Still tied? Each team names the other team's four words. Plurals count, and so does one letter missing or two swapped in a word of five letters or more. A team can unlock its guesses to change them until the other team is in.

#### Settings

The host sets these in the waiting room before starting. The host's browser remembers them, own words included, for the next room they create:

- **Word packs:** Classic, Food & drink, Animals & nature, Places, Science & space, Myths & monsters. Mix any of them. Each pack is marked easy, medium or hard, by how hard its words are to clue without giving them away. A room doesn't deal a word again in later games until the packs run out, and the settings say how many words haven't been dealt yet tonight.
- **Play to:** two intercepts or fumbles (the usual game) or three, for a longer one.
- **Your own words:** inside jokes, names, places. Other players only see how many you added, unless you make one of them host. "Copy my list" copies them, to keep or to use on another device.
- **Rounds:** no limit (the default: play until a team wins), or 6, 8 or 10.
- **Timer:** off, 30, 60 or 90 seconds. Once one team finishes a step, the other team has that long; or both teams can be timed from the start of each step. Unsent clues are sent as typed, and unfinished guesses are locked in as they are. During a game the host can pause the clock and add 30 seconds.
- **After each round:** by default the game moves on from the results once someone on each team says they're ready, so nobody skips them before the other team has read them. The host can move everyone on without waiting, or set it so anyone can move on.

#### Also in the room

- **Watching:** anyone can watch instead of playing, and people who arrive mid-game start out watching. Watchers never see secret words or team chat. Once a game has started, joining a team shows you its words, so watchers ask and the host lets them in. During a game, the host can also let someone watching see everything both teams see (words, codes, clues and picks, but not team chat). Everyone sees a "sees all" badge next to their name, and they stay watching until that game ends.
- **Tonight's scoreboard:** wins for each team and each player's record, kept across games in the same room until the host clears it. Someone who leaves and comes back under the same name keeps their row.
- **Sounds:** short cues for your turn, results and chat. Each player can turn them off. When the clues are in, a player whose tab is in the background sees its title flash (and a phone buzzes), and the tab's title always says what's happening.
- **Clue check:** an encryptor can't send one of their own words or another form of it, even as one word of a longer clue ("foggy" or "fog lamp" for fog, "b e e" for bee). The encryptor sees all four of their words while writing, with the one not in the code dimmed. A clue that contains a word or part of one ("beehive" for bee, "cycle" for bicycle, but also "train" for rain) gets a warning, and the encryptor decides. It works in any alphabet and ignores accents on Latin, Greek and Cyrillic letters.
- **Dropped connections:** a teammate can take over writing the clues once the encryptor has been gone 20 seconds, and gets a fresh code and the full time. An encryptor whose teammates have all been gone 20 seconds decodes and locks in for the team.
- **Guessing together:** your team's picks are shared live, and each picked number shows who set it. Next to the **Lock in** button the team sees how many numbers are picked, and who locked in. On a keyboard, click a clue (or Tab to its numbers) and type 1 to 4 to give it that number; the next clue is then ready for its number, so a whole code can be typed (3, 1, 4), and Enter locks in once every clue has one. People watching can type their guesses the same way.
- **Chat:** starts on Everyone in the waiting room and after a game, and on your team's chat during one.
- **Game recap:** at the end, each team's words with every clue given for them, as text to copy into a group chat.
- **Phones:** on a narrow screen the header is shorter, chat sits right under the game panel, above the boards, and while guessing, **Lock in** and a chat button stay at the bottom of the screen.
- **Team notes:** each team keeps shared notes on what the other team's words might be. They show beside the other team's past clues and on the intercept buttons.
- **Hand off hosting:** the host can make another player the host, and leaving hands the game over automatically, so the game keeps going.
- **Encryptors:** each round, whoever on the team has gone longest without being encryptor takes a turn, and the order carries on into the next game. The host can pick a team's encryptor before its clues are in (they get a fresh code).
- **Nudges:** anyone waiting on an encryptor can nudge them, once every 20 seconds. The encryptor hears a sound and sees a message; if their tab is in the background, its title flashes.
- **Between games:** the host can play again with the same teams or shuffled ones in one click, or go back to the waiting room. The host can also end a game part way through; it doesn't count on the scoreboard.
- **Watchers' guesses:** people watching can guess both teams' codes each round, just for fun. Nobody sees their guesses until the round's results, which say who got them right, and the game's end gives each watcher's total.
- **Awards:** at the end of a game, the trickiest clue (one its own team got and the other team put on the wrong number; if several did, the one whose word already had the most clues) and the most intercepted encryptor. Everyone can also vote for the best clue of the game, though not for one of their own; tap another to move your vote.

## Outrank

1. Red against Black. Each player gets half a deck: Red has the hearts and diamonds, Black the spades and clubs. Aces are high.
2. The board is 5×5, and your home row is the edge nearest you.
3. To start, both players secretly place a card in the middle of their home row. The lower card moves first. On a tie, each player places another card on either side of their first one.
4. On your turn, play one of your three cards on an empty space or on top of a lower card (yours or theirs), or discard one. Then draw back up to three straight away (the new card takes the place of the one you played), so you can plan your next move during the other player's turn. Covered cards stay in the pile, and anyone can click a pile to see them.
5. Every card must link back to your home row through spaces you hold: up, down, left or right, not diagonally.
6. When both players run out of cards, whoever holds the most spaces wins. A tie on spaces is a draw, unless the host turns on the tiebreak: then whoever has more spaces still linked to their home row wins, then whoever discarded fewer cards.
7. Either player can offer a draw, which the other accepts or turns down (playing on turns it down too), or resign, which gives the other player the win. Both count on the scoreboard and in a match. Against the practice bot, it takes a draw only when it holds fewer spaces than you.

The first two people in the room play; anyone else watches, and can take over a seat if a player has been gone for 30 seconds (or left on purpose). Between games, anyone can sit in for a player who's offline. The host can end a game that can't go on, swap colors between games, and a scoreboard keeps track of the night. A list of the latest moves helps anyone watching or coming back catch up, and after a game either player can ask for a rematch: the next game starts once both have. Each player can turn on **Confirm moves**, so a card is only played on a second tap of the same space, and Discard needs a second press too. Each space on the board is framed in the color of whoever holds it, and spaces cut off from home are hatched.

After a game, anyone can step through it move by move, from the opening cards to the last discard (the arrow keys work too), or press **Play** to watch it go by. The other player's discards stay face down. Each move is rated, from Best to Blunder (★ ! ✓ ?! ? ??), by how it compares with the best move open then, judged the way the Hard bot judges from what that player could see; opening cards and moves the turn timer made aren't rated. On your own moves you're also shown what would have been better and why, and each player gets an accuracy score.

During a game, anyone can step back through the moves so far without leaving it. With no turn timer, anyone waiting can **Nudge** a slow player after 30 seconds, at most once every 20 seconds: they hear a sound and see a message, and their tab's title flashes. **On a keyboard,** 1, 2 and 3 pick a card, the arrow keys move between the spaces it can go on, Enter plays it, D discards it and Escape lets go.

#### Options

The host picks these in the waiting room, between games:

- **Rules:** the standard game; "Cut-off spaces don't score", where at the end only spaces still linked to your home row count; or "A 2 beats an ace", where a 2 can be played on an ace (and an ace still beats a 2).
- **A tie on spaces:** left as a draw (the default), or broken by the tiebreak: more spaces still linked to home wins, then fewer discards.
- **Match:** single games, best of 3 or best of 5. The first to win 2 (or 3) games takes the match, and the header shows each player's wins. Colors swap after every game, and a drawn game doesn't count, so the match goes on until someone has won enough. If someone new sits down, a new match starts. Changing the match length part way through a match asks first, since it ends the match. Someone who leaves between games and comes back under the same name keeps their place and wins.
- **Turn timer:** off, 30, 60 or 90 seconds a turn, and the same to choose each opening card. A player who runs out of time discards their lowest card, and one who hasn't chosen an opening card has their middle card placed, so a stalled game keeps moving.
- **Practice bot:** the host can put a bot in an empty seat, at Easy, Medium or Hard, to learn the game or play alone. It plays only from what its own seat can see, like a person: never your hand or the order of either deck. Hard counts the cards it has seen on the board and looks one move ahead. Games that start against it don't count on the scoreboard, even if someone takes its seat part way through; anyone can take its seat, even mid-game. Playing against it, **Hint** shows what the bot would do in your seat, and why. The host can also put a bot in both seats, and everyone watches it play itself.

## In both games

- **Your symbol:** pick one of 16 symbols on a game's first page. It shows next to your name for everyone in the room, and your browser remembers it. Tap it again to go without one. To change it without leaving, tap your symbol (or the face by your name) in the player list: in Crosstalk's waiting room, or in Outrank's list of players.
- **Quick reactions:** a row of reactions under the chat (applause, wow, ha, on fire, yikes, nice one) sends one in a tap. It floats up over the page on everyone's screen for a moment, with your name, both teams and watchers included, rather than going into the chat.
- **Play something else together:** in the waiting room and after a game, the host can take the whole room to the other game. Everyone first sees where it's going for a few seconds, with a Stay here button, and the host can call it off. Then everyone's tab opens it, the host's first, and the others join under the same names, watchers too. Anyone who stayed is back on the game's first page, with a button to join the others. Taking the room back to a game the host had a room in earlier that night reopens that room, with its scoreboard (and in Crosstalk the words already dealt), and people who were in it get their seat or team back.
- **Join with just a code:** the home page takes a room code on its own and finds which game it's in.
- **Your games:** each game you finish is noted in your browser, and nowhere else. The home page shows how many you've played, won, lost and drawn of each game, and your latest games, and can export them all as a CSV file. Games against the practice bot are counted on a line of their own, and the export says which games were practice, and who won.
- **Tonight:** the home page sums up tonight's games on this device: who won how many of each game, the best clue and the biggest comeback, ready to copy into the group chat (or share, on a phone). A night is a run of games without a break of more than four hours; practice games aren't in it.
- **Install it:** on a phone, add the site to your home screen and it opens like an app, full screen.
- **The host's screen stays on** while others are playing, on browsers that allow it, since a phone that locks would stop the game for everyone.
- **Messages** at the top of the screen close when you tap them.
- **Waking up:** when a phone wakes up or gets its network back, the page checks its connection straight away and reconnects within a few seconds if it needs to.

## How it's built

Plain HTML, CSS and JavaScript modules. There is no build step: GitHub Pages serves the files as they are.

| Path | What it does |
| --- | --- |
| `index.html` | The Game Night home page, listing the games, with a card to get back into a room this browser was in during the last 12 hours, or forget it, a box to join with just a room code, a summary of tonight's games to copy for the group chat, and this browser's past games (`common/home.js`) |
| `manifest.webmanifest`, `images/icon-*.png` | What a phone needs to add the site to its home screen and open it like an app |
| `common/net.js` | Connections, shared by every game: the host's browser runs the game and sends each player their own view. Also hands the game to another player when the host leaves. Each tab has a secret token that only it and the host know; everyone else only ever sees a separate public id, so nobody can connect as someone else |
| `common/version.js` | The site's build number. Every tab in a room must run the same code, so a page that's out of date reloads itself, or asks the host to reload. Bump it whenever `common/net.js`, `common/scoreboard.js` or a game's `js/rules.js` changes; the pull-request check insists |
| `common/scoreboard.js` | Keeps one scoreboard row per person: someone who comes back as a new player takes over the row under their name |
| `common/setup.js` | Starts a game's page and does what every game does the same way: the landing form and symbol picker, rejoining, the invite, leaving, handing the game over, removing a player, taking the room to another game (with the heads-up before it moves), changing your symbol during a game, quick reactions, checking the connection when a phone wakes up, and the sound switch |
| `common/games.js` | The list of games, with each one's page, connection prefix and storage keys, the waiting room's "Play something else" buttons, and which room to reopen when the room comes back to a game |
| `common/profile.js` | The symbols players can pick, and the one this browser remembers |
| `common/records.js` | This browser's past games: noting each one (and later who won and its highlight), the tallies on the home page (practice games apart), the CSV export, and the summary of tonight's games |
| `common/probe.js` | Finds which game a room code belongs to, for the home page, by asking the connection service whether each game's room is open |
| `common/awake.js` | Keeps the host's screen on while others are playing |
| `common/overlays.js` | What's drawn over a game rather than in it, so the game's redraws leave it alone: the heads-up before the room moves, reactions floating up, and the symbol picker |
| `common/page.js` | Screen pieces every game shares: toasts (a tap closes one), the Rejoin button, two-click confirms, the waiting room's invite box (copy, share, QR code), the pulsing "waiting on someone" signal, and the winners' confetti |
| `common/dom.js` | Screen helpers: `esc()` for player text, keeps keyboard focus and typing across redraws, lets one-off animations finish across redraws (`fresh()`), tells screen readers what changed and reads out new chat messages, and cleans up views from the host before they're drawn |
| `common/attention.js` | The tab's title, which says what's happening in the game ("Your turn · Outrank"), and flashes when the game needs someone whose tab is in the background |
| `common/chat.js` | Finds the chat messages that are new since the last view, for sound cues and screen readers, and draws the quick reactions |
| `common/qr.js`, `common/vendor/qrcodegen.js` | QR codes for invite links, drawn as SVG. The encoding is Project Nayuki's QR Code generator (MIT License), compiled from TypeScript and kept as it came, apart from an export line; its header says which version. ESLint skips `common/vendor/` |
| `common/storage.js` | Saved state in the browser, with a key prefix per game (`<game>/js/keys.js`) |
| `common/sound.js` | Sound effects, made with Web Audio (no audio files) |
| `common/base.css` | The shared look: colors, fonts, buttons, header, chat and reactions, player lists, symbols |
| `<game>/index.html` | A game's landing page |
| `images/` | The site icon and the pictures chat apps show when someone pastes a link. The pages point at the pictures with full addresses on txm3278.github.io, so a copy hosted elsewhere needs to change those |
| `<game>/js/rules.js` | The game's rules, as pure functions: `act()` applies a player's action, `viewFor()` builds what one player may see |
| `<game>/js/ui.js` | Draws the game screen from a view |
| `<game>/js/main.js` | Starts the game and handles clicks and forms |
| `<game>/test/rules.test.js` | Tests for the rules |
| `<game>/test/ui.test.js` | Tests that draw the game's screens in Node, with a stand-in for the page (`common/testing/dom-stub.js`) |
| `<game>/test/random-games.test.js` | Plays seeded random games, nonsense actions included, and checks every view after every step: nobody is sent a secret, every field is one the screen knows how to clean, and every screen draws |
| `common/test/net.test.js` | Tests for the connections, with a stand-in for PeerJS (`common/testing/fake-peer.js`) |
| `common/test/site.test.js` | Tests for the site-wide pieces: symbols, past games and their export, the "Play something else" buttons, finding a room's game, keeping the screen on, and tonight's summary |
| `common/test/overlays.test.js` | Tests for the heads-up, floating reactions, the symbol picker and toasts, on a stand-in for the page (`common/testing/fake-dom.js`) |
| `common/test/shared.test.js` | Tests for the QR codes (each is scanned with the jsQR reader and must read back as its link), new chat messages, and the rooms offered for rejoining |
| `common/types.d.ts`, `<game>/js/types.d.ts`, `types/` | Types for the type check: what a game's rules must provide, the messages between host and players, each game's views, and the parts of PeerJS the site uses. The browser never loads them |
| `eslint.config.js`, `tsconfig.json` | Settings for ESLint and the type check |
| `.github/workflows/check.yml` | Runs the tests, ESLint and the type check on every pull request, and checks the build number was bumped |
| `.github/pull_request_template.md` | A checklist for changes: the build number, new state and view fields, rules text, phone widths |

### Adding a game

1. Make a folder for it, with an `index.html` that loads `../common/base.css` and the PeerJS script.
2. Write `js/rules.js` with `newGame`, `addPlayer`, `act`, `viewFor`, `normalizeState`, `MAX_PLAYERS` and `STATE_VERSION`. `act` must handle `{ type: 'handoff', id }` so the host can pass the game on. Optionally add `shiftClock` (moves timestamps after a hand-off), `removable` (which players can be dropped when they leave, or when they're offline and the room is full) and `expire` (for a game clock). `GameModule` in `common/types.d.ts` lists all of it. Outrank's rules are a short example.
   Keep `rules.js` pure: no page, network or storage. ESLint enforces it, because the host and the tests run the same rules.
3. In `js/main.js`, call `startPage({ game: rules, idPrefix: '<game>-v1-', keys: keysFor('<xx>-'), ... })` from `common/setup.js`, with prefixes of its own, then handle the game's own buttons. Add the game to `GAMES` in `common/games.js`, so the home page can offer its rooms and find them by code, and the other games can take a room to it. When a game ends, pass a summary to `noteResult()` from `common/records.js` for the home page's past games.
4. In `js/ui.js`, pass player text through `esc()`, and clean views from the host before drawing them: list every field of the view in a `VIEW_SHAPE` for `coerceView` (see Outrank's `cleanView`). Put `inviteBox()` from `common/page.js` in the waiting room, and for the host, `moveRoomBox()` from `common/games.js` there and after a game. Draw names with `markHtml()` from `common/profile.js` before them (and `myMarkButton()` for the player's own, once on the page, so they can change it), and `reactionsBar()` from `common/chat.js` above the chat box. Number chat messages (`n`), so new ones are still told apart after a hand-off.
5. Add tests next to it, including a random-game test like Outrank's, which checks nobody is sent a secret and that `VIEW_SHAPE` covers every field. Add a card for the game on the home page.

## Running it locally

Browsers won't load JavaScript modules from a file on disk, so serve the folder:

```
python -m http.server 8000
```

Then open http://localhost:8000 and pick a game. Open more tabs to play as more people.

The tests, ESLint and the type check need their tools installed once (Node 24 recommended). Nothing they install is served by the site:

```
npm install
npm run check
```

`npm run check` runs the tests (`npm test`), then `npm run lint` (ESLint) and `npm run typecheck` (TypeScript checking the JavaScript and its type comments, with no build step). Pull requests run the same checks on GitHub.
