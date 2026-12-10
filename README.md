# Game Night

Small online games to play with friends, each on their own screen. No accounts, nothing to install.

**Play:** https://txm3278.github.io/game-night/

| Game | Players | What it is |
| --- | --- | --- |
| [Crosstalk](https://txm3278.github.io/game-night/crosstalk/) | 4–16, two teams | Give clues your team can decode without letting the other team crack your code. |
| [Outrank](https://txm3278.github.io/game-night/outrank/) | 2, plus watchers | Beat your opponent's cards with higher ones on a 5×5 board and hold the most ground. |
| [Whereabouts](https://txm3278.github.io/game-night/whereabouts/) | 3–10, plus watchers | Everyone knows where they are except the outsider: ask questions, spot the bluffer, and don't give the place away. |

One person creates a room and shares its link or code; everyone else joins on their own phone or computer. Players connect directly to each other in the browser, and the host's browser runs the game, so nothing is stored on a server. Some office and school networks block direct connections; on those, try a phone hotspot.

## Learn more

The [wiki](https://github.com/txm3278/game-night/wiki) has everything else:

- **Playing:** [playing together](https://github.com/txm3278/game-night/wiki/Playing-together), the full rules and features of [Crosstalk](https://github.com/txm3278/game-night/wiki/Crosstalk), [Outrank](https://github.com/txm3278/game-night/wiki/Outrank) and [Whereabouts](https://github.com/txm3278/game-night/wiki/Whereabouts), and what works [in every game](https://github.com/txm3278/game-night/wiki/In-both-games).
- **Building:** [how the site works](https://github.com/txm3278/game-night/wiki/How-the-site-works), file by file, [running it locally](https://github.com/txm3278/game-night/wiki/Running-it-locally), and [adding a game](https://github.com/txm3278/game-night/wiki/Adding-a-game).

## Running it locally

Browsers won't load JavaScript modules from a file on disk, so serve the folder:

```
python -m http.server 8000
```

Then open http://localhost:8000 and pick a game. Open more tabs to play as more people.

The tests, ESLint and the type check need Node (24 recommended):

```
npm install
npm run check
```

Pull requests run the same checks on GitHub.
