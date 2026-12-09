# Crosstalk

A team word game for 4 to 16 players, each on their own screen.

**Play:** https://txm3278.github.io/crosstalk/

## How to play

1. One person opens the page, enters a name and clicks **Create a room**. Keep that tab open: it runs the game. If the host needs to go, **Leave** passes the game to another player's browser.
2. Everyone else opens the same page, enters their name and the 5-letter room code, and picks a team. Each team needs at least two players.
3. Each team has four secret words, numbered 1 to 4. Every round, one player per team gets a three-digit code (like 3·1·4) and writes a clue for each of those words.
4. Your team guesses your code. From round 2, you also try to guess the other team's.
5. Guess theirs right: one intercept. Miss your own: one fumble. Two intercepts wins, two fumbles loses.

Players connect directly to each other in the browser (via PeerJS). Nothing is stored on a server.

## Game settings

The host sets these in the waiting room before starting:

- **Word packs:** Classic, Food & drink, Animals & nature, Places, Science & space, Myths & monsters. Mix any of them.
- **Your own words:** inside jokes, names, places. Other players only see how many you added.
- **Rounds:** no limit (the default: play until a team wins), or 6, 8 or 10.
- **Timer:** off, 30, 60 or 90 seconds. Once one team finishes a step, the other team has that long. Unsent clues are sent as typed, and unfinished guesses are locked in as they are.

Also in the room:

- **Watching:** anyone can watch instead of playing, and people who arrive mid-game start out watching. Watchers never see secret words or team chat, and can join a team at any time.
- **Tonight's scoreboard:** wins for each team and each player's record, kept across games in the same room until the host clears it.
- **Sounds:** short cues for your turn, results and chat. Each player can turn them off.
- **Clue check:** an encryptor can't send a clue that gives away one of their own words, such as the word itself, a plural, or part of it ("ham" for hamburger).
- **Team notes:** each team keeps shared notes on what the other team's words might be. They show beside the other team's past clues and on the intercept buttons.
- **Hand off hosting:** the host can make another player the host, and leaving hands the game over automatically, so the game keeps going.

## How it's built

Plain HTML, CSS and JavaScript modules. There is no build step: GitHub Pages serves the files as they are.

| File | What it does |
| --- | --- |
| `index.html` | The page and the landing screen |
| `styles.css` | All styling |
| `js/rules.js` | The game rules, as pure functions: `act()` applies a player's action, `viewFor()` builds what one player may see |
| `js/words.js` | The word packs |
| `js/net.js` | Connections: the host's browser runs the game and sends each player their own view |
| `js/ui.js` | Draws the game screen from a view |
| `js/sound.js` | Sound effects, made with Web Audio (no audio files) |
| `js/main.js` | Starts everything and handles clicks and forms |
| `test/rules.test.js` | Tests for the rules |

To add a feature, start in `js/rules.js`: add a handler to `ACTIONS`, show it in `js/ui.js`, send it from `js/main.js` with `net.send({ type: ... })`, and add a test.

## Running it locally

Browsers won't load JavaScript modules from a file on disk, so serve the folder:

```
python -m http.server 8000
```

Then open http://localhost:8000. Open more tabs to play as more people.

Run the tests (Node 20 or newer):

```
node --test
```
