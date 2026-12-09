## What changes


## Checklist
- [ ] `npm run check` passes (tests, ESLint, type check).
- [ ] Changed `common/net.js` or a game's `js/rules.js`? Bump `BUILD` in `common/version.js`.
- [ ] New field in a game's state? Handle it in `normalizeState` (old saves won't have it), in `shiftClock` if it's a time, and in `viewFor`: who may see it?
- [ ] New field in a view? Add it to `VIEW_SHAPE` in the game's `ui.js` and to its view type, and pass any player text through `esc()`.
- [ ] Changed a rule? Update the rules on the game's page (`index.html`), the help card in `ui.js`, and the game's page in the wiki (https://github.com/txm3278/game-night/wiki).
- [ ] Changed a screen? Checked it at phone width (375 px) as well as on a computer.
