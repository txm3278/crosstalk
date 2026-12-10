// The site's build number. Every tab in a room must run the same code: a page
// loaded before an update could misread the game, or send actions the host no
// longer understands. Players send this in their hello and the host in every
// state message (see net.js); a mismatch makes the older page update itself.
//
// Bump it in any pull request that changes common/net.js, common/night.js,
// common/scoreboard.js or a game's js/rules.js. The pull-request check fails
// if you forget.
// Pages from before build numbers send none, which counts as 1.
export const BUILD = 13;
