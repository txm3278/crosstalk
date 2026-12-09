# Crosstalk

A team word game for 4 to 16 players, each on their own screen.

**Play:** https://txm3278.github.io/crosstalk/

## How to play

1. One person opens the page, enters a name and clicks **Create a room**. Keep that tab open: it runs the game.
2. Everyone else opens the same page, enters their name and the 5-letter room code, and picks a team. Each team needs at least two players.
3. Each team has four secret words, numbered 1 to 4. Every round, one player per team gets a three-digit code (like 3·1·4) and writes a clue for each of those words.
4. Your team guesses your code. From round 2, you also try to guess the other team's.
5. Guess theirs right: one intercept. Miss your own: one fumble. Two intercepts wins, two fumbles loses.

Players connect directly to each other in the browser (via PeerJS). Nothing is stored on a server.
