// Tests that draw Crosstalk's screens (ui.js) in Node, with a stand-in for the page.
// They check what each player is shown, and that nothing from a player becomes markup. Run with: node --test
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { page } from '../../common/testing/dom-stub.js';
import { newGame, addPlayer, act, viewFor, members, shiftClock, expire, TEAMS, OPP, TAKEOVER_AFTER, AWAY_AFTER, TIMEOUT_CLUE } from '../js/rules.js';
import { PACKS } from '../js/words.js';
import { state, render, cleanView, recapText, pageTitle, trickiestClue, mostIntercepted, resultRecord, resultAgain, notedBefore, pickAction, guessKey,
  chatScrollTop, focusAfter, forgetOldClues, cluesWritten, spokenResults, spokenNews, replayTo, backNote, cardContent } from '../js/ui.js';
import { focusClashes } from '../../common/testing/random.js';

/** Draws the screen as player `id` sees it, through the same cleaning as a view from the network. */
function draw(S, id, now = Date.now()) {
  state.view = cleanView(JSON.parse(JSON.stringify(viewFor(S, id, now))));
  state.viewAt = Date.now();
  render();
  return page();
}

/** A started game: the host (h) and Sam (p3) on Coral, Pat (p2) and Alex (p4) on Cobalt. */
function started() {
  const S = newGame('ABCDE', 'h');
  for (const [id, name] of [['h', 'Host'], ['p2', 'Pat'], ['p3', 'Sam'], ['p4', 'Alex']]) addPlayer(S, id, name);
  assert.equal(act(S, 'h', { type: 'start' }), null);
  return S;
}

const guesser = (S, k) => members(S, k).find((id) => id !== S.teams[k].enc);

/** Plays round 1 through to its results, everyone guessing right. */
function playThrough(S) {
  for (const k of TEAMS) assert.equal(act(S, S.teams[k].enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] }), null);
  for (const k of TEAMS) {
    const g = guesser(S, k);
    S.teams[k].code.forEach((v, i) => assert.equal(act(S, g, { type: 'pick', k: 'decode', i, v }), null));
    assert.equal(act(S, g, { type: 'lock' }), null);
  }
  assert.equal(S.phase, 'reveal');
}

/** Plays on from round 1's results to a finished game Coral wins by intercepting in rounds 2 and 3. */
function finish(S) {
  const next = () => {
    for (const k of TEAMS) if (S.phase === 'reveal') act(S, members(S, k)[0], { type: 'next' });
  };
  for (let r = 2; r < 6; r++) {
    next();
    if (S.phase === 'over') return;
    for (const k of TEAMS) assert.equal(act(S, S.teams[k].enc, { type: 'clues', clues: [`zq${r}a`, `zq${r}b`, `zq${r}c`] }), null);
    for (const k of TEAMS) {
      const g = guesser(S, k), O = S.teams[OPP[k]];
      S.teams[k].code.forEach((v, i) => act(S, g, { type: 'pick', k: 'decode', i, v }));
      // Coral intercepts; Cobalt guesses Coral's code with its first two numbers swapped
      const theirs = k === 'A' ? O.code : [O.code[1], O.code[0], O.code[2]];
      theirs.forEach((v, i) => act(S, g, { type: 'pick', k: 'intercept', i, v }));
      assert.equal(act(S, g, { type: 'lock' }), null);
    }
  }
  assert.fail('the game should have ended');
}

beforeEach(() => {
  for (const key of Object.keys(state.local)) delete state.local[key];
});

describe('Crosstalk screens', () => {
  test('draws every step for the encryptor, a teammate and someone watching', () => {
    const S = started();
    addPlayer(S, 'w', 'Jo');
    const everyone = ['h', 'p2', 'p3', 'p4', 'w'];
    const look = () => everyone.forEach((id) => assert.ok(draw(S, id).length > 100, `${S.phase} for ${id}`));
    look();
    for (const k of TEAMS) assert.equal(act(S, S.teams[k].enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] }), null);
    look();
    for (const k of TEAMS) {
      S.teams[k].code.forEach((v, i) => assert.equal(act(S, guesser(S, k), { type: 'pick', k: 'decode', i, v }), null));
      assert.equal(act(S, guesser(S, k), { type: 'lock' }), null);
    }
    assert.equal(S.phase, 'reveal');
    look();
  });

  test('the waiting room has the invite box, with its QR code on request', () => {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Host');
    let html = draw(S, 'h');
    assert.match(html, /data-act="copy">Copy invite link/);
    assert.match(html, /data-act="qr" aria-expanded="false"/);
    state.local.qr = true;
    html = draw(S, 'h');
    assert.match(html, /<svg class="qr" [^>]*aria-label="QR code for the invite link to room ABCDE"/);
  });

  test('a custom word shown in a clue warning can’t put markup on the page', () => {
    const S = newGame('ABCDE', 'h');
    for (const [id, name] of [['h', 'Host'], ['p2', 'Pat'], ['p3', 'Sam'], ['p4', 'Alex']]) addPlayer(S, id, name);
    const evil = '<svg onload=alert(1)>';
    assert.equal(act(S, 'h', { type: 'settings', packs: [], custom: [evil, 'w2', 'w3', 'w4', 'w5', 'w6', 'w7', 'w8'] }), null);
    assert.equal(act(S, 'h', { type: 'start' }), null);
    const k = TEAMS.find((t) => S.teams[t].words.includes(evil));
    const enc = S.teams[k].enc;
    state.local.clue0 = 'svg';
    state.local.round = S.round; // keep the typed clue
    const html = draw(S, enc);
    assert.match(html, /Gives away your word/);
    assert.ok(!html.includes('<svg'), 'the word is escaped');
    assert.ok(html.includes('&lt;svg onload=alert(1)&gt;'));
  });

  test('mid-game, someone watching asks to join a team, and only the host can let them in', () => {
    const S = started();
    addPlayer(S, 'w', 'Jo');
    assert.match(draw(S, 'w'), /Ask to join Coral/);
    assert.equal(act(S, 'w', { type: 'team', team: 'A' }), null);
    assert.match(draw(S, 'w'), /Waiting for Host to let you into Coral/);
    const host = draw(S, 'h');
    assert.match(host, /Jo wants to join Coral/);
    assert.match(host, /data-act="letin"/);
    assert.ok(!draw(S, 'p2').includes('data-act="letin"'));
  });

  test('an encryptor left alone is told how long until they can decide for the team', () => {
    const S = started();
    for (const k of TEAMS) assert.equal(act(S, S.teams[k].enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] }), null);
    const enc = S.teams.A.enc, mate = S.players[guesser(S, 'A')];
    const t = Date.now();
    mate.online = false;
    mate.offlineAt = t - 5000;
    const waiting = draw(S, enc, t);
    assert.match(waiting, /not back in about 15 seconds/);
    assert.ok(!waiting.includes('data-act="lock"'));
    const alone = draw(S, enc, t + 15000);
    assert.match(alone, /you decode and lock in for your team/);
    assert.ok(alone.includes('data-act="lock"'));
  });

  test('messages already read don’t show as unread again after a hand-off moves the clock', () => {
    const S = started();
    act(S, 'p2', { type: 'chat', text: 'hello' });
    act(S, 'p4', { type: 'chat', text: 'hi all' });
    const badge = (html) => (html.match(/data-tab="all">[^<]*<span class="badge"[^>]*>(\d+)/) || [])[1] || '0';
    assert.equal(badge(draw(S, 'p3')), '2'); // Sam reads the team tab: two unread in the room
    state.local.tab = 'all';
    draw(S, 'p3'); // reads them
    state.local.tab = 'team';
    assert.equal(badge(draw(S, 'p3')), '0');
    shiftClock(S, 60000); // a hand-off to a host whose clock is a minute ahead
    assert.equal(badge(draw(S, 'p3')), '0');
    act(S, 'p2', { type: 'chat', text: 'new' });
    assert.equal(badge(draw(S, 'p3')), '1');
  });

  test('after the results, each team says when it’s ready; the host can move everyone on', () => {
    const S = started();
    playThrough(S);
    let html = draw(S, 'p3');
    assert.match(html, /data-act="next" data-ready="1">Next round/);
    assert.match(html, /Moves on once both teams are ready/);
    assert.ok(!html.includes('data-force'), 'only the host can skip the wait');
    assert.match(draw(S, 'h'), /data-act="next" data-force="1">Move on without waiting/);
    assert.equal(act(S, 'p3', { type: 'next' }), null);
    html = draw(S, 'h');
    assert.match(html, /data-ready="0">Not ready yet/);
    assert.match(html, /Sam said Coral is ready\. Waiting for Cobalt/);
    assert.match(draw(S, 'p2'), /Coral: ready/);
  });

  test('with the pause off, anyone can move on, as before', () => {
    const S = started();
    S.settings.pause = false;
    playThrough(S);
    const html = draw(S, 'p2');
    assert.match(html, /data-act="next">Next round/);
    assert.match(html, /Anyone can move on/);
  });

  test('the host sees the clock’s controls, and everyone sees when it’s paused', () => {
    const S = started();
    S.settings.timer = 30;
    const now = Date.now();
    assert.equal(act(S, S.teams.A.enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] }, { now }), null);
    state.deadlineAt = now + 30000;
    assert.match(draw(S, 'h', now), /data-op="pause">Pause<\/button><button class="btn sm" data-act="clock" data-op="add">\+30 s/);
    assert.ok(!draw(S, 'p2', now).includes('data-act="clock"'));
    assert.equal(act(S, 'h', { type: 'clock', pause: true }, { now: now + 10000 }), null);
    state.deadlineAt = null;
    assert.match(draw(S, 'p2', now + 10000), /The host paused the clock with <b>0:20<\/b> left/);
    assert.match(draw(S, 'h', now + 10000), /data-op="resume">Resume/);
  });

  test('teammates can nudge the encryptor, who sees it', () => {
    const S = started();
    const enc = S.teams.A.enc, mate = guesser(S, 'A');
    assert.match(draw(S, mate), new RegExp(`data-act="nudge" data-team="A">Nudge ${S.players[enc].name}`));
    assert.equal(act(S, mate, { type: 'nudge', team: 'A' }), null);
    assert.match(draw(S, enc), new RegExp(`${S.players[mate].name} sent a nudge: everyone is waiting for your clues`));
    assert.match(draw(S, mate), /You sent a nudge/);
  });

  test('the host can pick an encryptor and end the game; others can’t', () => {
    const S = started();
    const other = guesser(S, 'B');
    assert.match(draw(S, 'h'), new RegExp(`data-act="encryptor" data-id="${other}"`));
    assert.match(draw(S, 'h'), /data-act="endgame">End this game/);
    const html = draw(S, 'p2');
    assert.ok(!html.includes('data-act="encryptor"') && !html.includes('data-act="endgame"'));
  });

  test('at the end, the host can play again with the same or shuffled teams', () => {
    const S = started();
    Object.assign(S, { phase: 'over', winner: 'A', reason: 'Coral intercepted two codes.' });
    const html = draw(S, 'h');
    assert.match(html, /data-act="again">Play again/);
    assert.match(html, /data-act="again" data-shuffle="1">Shuffle teams and play again/);
    assert.match(html, /data-act="reset">Back to the waiting room/);
    assert.ok(!html.includes('data-act="endgame"'));
    assert.match(draw(S, 'p2'), /Host can start the next game/);
  });

  test('the host’s settings include when the timer starts and the pause after each round', () => {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Host');
    addPlayer(S, 'p2', 'Pat');
    const html = draw(S, 'h');
    assert.match(html, /<select id="clockFrom">/);
    assert.match(html, /<select id="pause"><option value="1" selected>Wait for both teams/);
    assert.match(draw(S, 'p2'), /After each round:<\/b> the game moves on once both teams are ready/);
  });

  test('a picked number says who set it, and a name can’t put markup on the page', () => {
    const S = started();
    S.players.p3.name = '<i>Sam';
    for (const k of TEAMS) assert.equal(act(S, S.teams[k].enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] }), null);
    const g = guesser(S, 'A'), other = members(S, 'A').find((id) => id !== g);
    assert.equal(act(S, g, { type: 'pick', k: 'decode', i: 0, v: 2 }), null);
    const name = g === 'p3' ? '&lt;i&gt;Sam' : 'Host';
    assert.match(draw(S, other), new RegExp(`<small class="by" aria-hidden="true">set by ${name}</small>`));
    assert.match(draw(S, other), new RegExp(`aria-label="2: [^"]*, set by ${name}"`));
    assert.match(draw(S, g), /set by you</);
    assert.ok(!draw(S, 'p2').includes('set by'), 'the other team doesn’t see it');
  });

  test('in the tiebreak, the team sees who locked in and can unlock; a near miss is marked at the end', () => {
    const S = started();
    Object.assign(S, { phase: 'tiebreak', reason: 'That was the last of 8 rounds.' });
    S.teams.B.words = ['Elephant', 'Glasses', 'House', 'Kiwi'];
    assert.equal(act(S, 'p3', { type: 'tb', words: ['apple', 'pear', 'plum', 'fig'] }), null);
    let html = draw(S, 'h');
    assert.match(html, /Sam locked in your guesses for Cobalt’s words: 1\. apple/);
    assert.match(html, /data-act="tbunlock">Unlock to change/);
    assert.equal(act(S, 'h', { type: 'tbunlock' }), null);
    html = draw(S, 'h');
    assert.match(html, /id="tb0"[^>]*value="apple"/, 'the form starts from the unlocked guesses');
    assert.match(html, /one letter missing or two swapped/);
    assert.equal(act(S, 'h', { type: 'tb', words: ['elphant', '', '', ''] }), null);
    assert.equal(act(S, 'p2', { type: 'tb', words: ['x', '', '', ''] }), null);
    assert.match(draw(S, 'p4'), /elphant <span class="mute">\(Elephant\)<\/span> <small class="near">close enough<\/small>/);
  });

  test('at the end, the picture of the result can be copied too, where the browser can put a picture on the clipboard', () => {
    const S = started();
    playThrough(S);
    Object.assign(S, { phase: 'over', winner: 'A', reason: 'Coral intercepted two codes.' });
    assert.match(draw(S, 'p2'), /data-act="card">Share a picture of the result<\/button>\s*<span/, 'no copy button without a clipboard for pictures');
    const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { write: async () => {} } } });
    /** @type {any} */ (globalThis).ClipboardItem = class {};
    try {
      assert.match(draw(S, 'p2'), /data-act="card">Share a picture of the result<\/button><button class="btn ghost" data-act="cardcopy">Copy the picture<\/button>/);
    } finally {
      if (real) Object.defineProperty(globalThis, 'navigator', real);
      else delete /** @type {any} */ (globalThis).navigator;
      delete /** @type {any} */ (globalThis).ClipboardItem;
    }
  });

  test('at the end, the game recap lists each team’s words with their clues, ready to copy', () => {
    const S = started();
    playThrough(S);
    Object.assign(S, { phase: 'over', winner: 'A', reason: 'Coral intercepted two codes.' });
    const hidden = recapText(look(S, 'p2')).split('\n');
    assert.equal(hidden[2], 'Coral’s clues by number, words still hidden (Host, Sam):', 'until Cobalt has had its go at naming them');
    assert.equal(hidden[2 + S.teams.A.code[0]], `${S.teams.A.code[0]}. zqa (round 1)`);
    assert.equal(act(S, 'p2', { type: 'name', skip: true }), null);
    const html = draw(S, 'p2');
    assert.match(html, /data-act="recap">Copy the game recap/);
    const text = recapText(state.view);
    const lines = text.split('\n');
    assert.equal(lines[0], 'Crosstalk, room ABCDE: Coral wins! Coral intercepted two codes.');
    assert.equal(lines[2], 'Coral’s words (Host, Sam):');
    const code = S.teams.A.code;
    const w = code[0];
    assert.equal(lines[2 + w], `${w}. ${S.teams.A.words[w - 1]}: zqa (round 1)`);
    assert.ok(lines.includes('Cobalt’s words (Pat, Alex):'));
    assert.ok(text.includes(': no clues'), 'the word no clue was given for');
    assert.ok(html.includes('<details class="recap" id="recap"><summary id="recapsum">'), 'folded away');
  });

  test('the host can let someone watching see everything; everyone sees the badge', () => {
    const S = started();
    addPlayer(S, 'w', 'Jo');
    assert.match(draw(S, 'h'), /data-act="seer" data-id="w"[^>]*>Show everything</);
    assert.ok(!draw(S, 'p2').includes('data-act="seer"'));
    assert.ok(!draw(S, 'w').includes('Coral’s code, for'));
    assert.equal(act(S, 'h', { type: 'seer', id: 'w' }), null);
    assert.match(draw(S, 'p2'), /<em class="seer"[^>]*>sees all<\/em>/);
    const html = draw(S, 'w');
    assert.match(html, /The host lets you see both teams’ words, codes and picks/);
    assert.match(html, /Coral’s code, for/);
    assert.match(html, /Cobalt’s code, for/);
    assert.ok(html.includes(S.teams.A.words[0]) && html.includes(S.teams.B.words[0]));
    assert.match(html, /Their words, which the host lets you see/);
    assert.ok(!html.includes('data-act="team"'), 'no asking to join a team');
  });

  test('the host can copy their own word list, which this browser remembers', () => {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Host');
    // greyed out until there are words to copy, but there, so the Start button doesn't move as they're saved
    assert.match(draw(S, 'h'), /data-act="copylist" disabled title="Add some words of your own first">Copy my list/);
    assert.equal(act(S, 'h', { type: 'settings', custom: 'Alpha, Beta' }), null);
    const html = draw(S, 'h');
    assert.match(html, /data-act="copylist">Copy my list/);
    assert.match(html, /remembers them for your next room/);
  });

  test('after the game, your own board says everyone can see your words; players see whether they won', () => {
    const S = started();
    playThrough(S);
    assert.match(draw(S, 'h'), /Your words <small>Coral\. Only your team can see these\.<\/small>/);
    Object.assign(S, { phase: 'over', winner: 'A', reason: 'Coral intercepted two codes.' });
    assert.match(draw(S, 'h'), /Your words <small>Coral\. Cobalt sees them once they’ve had their go at naming them\.<\/small>/);
    assert.equal(act(S, 'p4', { type: 'name', skip: true }), null);
    const host = draw(S, 'h');
    assert.match(host, /Your words <small>Coral\. Now revealed to everyone\.<\/small>/);
    assert.ok(!host.includes('Only your team can see these'));
    assert.match(host, /<p class="you">You won!<\/p>/);
    assert.match(host, /class="confetti"/, 'the winners get confetti');
    const pat = draw(S, 'p2');
    assert.match(pat, /<p class="you">You lost\.<\/p>/);
    assert.ok(!pat.includes('class="confetti"'));
    addPlayer(S, 'w', 'Jo');
    const jo = draw(S, 'w');
    assert.ok(!jo.includes('class="you"') && !jo.includes('class="confetti"'), 'nothing extra for someone watching');
  });

  test('chat starts on Everyone between games and on team chat during one; a choice lasts until the game starts or ends', () => {
    const S = newGame('ABCDE', 'h');
    for (const [id, name] of [['h', 'Host'], ['p2', 'Pat'], ['p3', 'Sam'], ['p4', 'Alex']]) addPlayer(S, id, name);
    const on = (html) => (html.match(/aria-pressed="true" data-act="tab" data-tab="(\w+)"/) || [])[1];
    assert.equal(on(draw(S, 'p3')), 'all', 'the waiting room');
    assert.equal(act(S, 'h', { type: 'start' }), null);
    assert.equal(on(draw(S, 'p3')), 'team', 'a game started');
    state.local.tab = 'all';
    assert.equal(on(draw(S, 'p3')), 'all', 'their own choice');
    Object.assign(S, { phase: 'over', winner: 'A', reason: 'Coral intercepted two codes.' });
    assert.equal(on(draw(S, 'p3')), 'all', 'the game ended');
    state.local.tab = 'team';
    assert.equal(on(draw(S, 'p3')), 'team');
    assert.equal(act(S, 'h', { type: 'reset' }), null);
    assert.equal(on(draw(S, 'p3')), 'team', 'still between games: their choice stands');
    assert.equal(act(S, 'h', { type: 'start' }), null);
    assert.equal(on(draw(S, 'p3')), 'team');
  });

  test('the lock bar says how many numbers are picked, beside the lock button', () => {
    const S = started();
    for (const k of TEAMS) assert.equal(act(S, S.teams[k].enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] }), null);
    const g = guesser(S, 'A');
    assert.match(draw(S, g), /class="actions lockbar"><span class="prog" id="lockprog" tabindex="-1">0 of 3 picked<\/span><button class="btn team tA" data-act="lock" disabled>Lock in</);
    assert.equal(act(S, g, { type: 'pick', k: 'decode', i: 0, v: S.teams.A.code[0] }), null);
    assert.match(draw(S, g), /1 of 3 picked/);
    S.teams.A.code.forEach((v, i) => act(S, g, { type: 'pick', k: 'decode', i, v }));
    assert.match(draw(S, g), /3 of 3 picked<\/span><button class="btn team tA" data-act="lock">Lock in<span class="wide">&nbsp;our answers<\/span>/);
    assert.equal(act(S, g, { type: 'lock' }), null);
    assert.match(draw(S, g), /<span class="prog" id="lockprog" tabindex="-1">Locked in<\/span><button class="btn ghost" data-act="unlock">/);
    // the encryptor leaves locking in to their teammates, so has no bar
    assert.ok(!draw(S, S.teams.A.enc).includes('lockbar'));
  });

  test('the encryptor sees all four words, the one not in the code marked; the others’ notes say where clues will land', () => {
    const S = started();
    const enc = S.teams.A.enc;
    const html = draw(S, enc);
    assert.match(html, /class="allwords tA"/);
    assert.equal((html.match(/class="aw unused"/g) || []).length, 1);
    const unused = [1, 2, 3, 4].find((d) => !S.teams.A.code.includes(d));
    assert.match(html, new RegExp(`class="aw unused"><b>${unused}</b>`));
    assert.match(html, /even as one word of a phrase/);
    assert.match(draw(S, guesser(S, 'A')), /Cobalt’s clues land here, by number, after each round’s results/);
  });

  test('in the waiting room, guests are told they’re in; the host gets the invite instructions; no pips yet', () => {
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Host');
    addPlayer(S, 'p2', 'Pat');
    const pat = draw(S, 'p2');
    assert.match(pat, /You’re in\./);
    assert.match(pat, /wait for Host to start/);
    assert.ok(!pat.includes('Friends open this page'));
    const host = draw(S, 'h');
    assert.match(host, /Friends open this page/);
    assert.ok(!host.includes('You’re in.'));
    assert.ok(!host.includes('class="pips"'), 'nothing to count before a game');
  });

  test('the tab’s title says what’s happening', () => {
    assert.equal(pageTitle(null), 'Crosstalk');
    const S = newGame('ABCDE', 'h');
    addPlayer(S, 'h', 'Host');
    draw(S, 'h');
    assert.equal(pageTitle(state.view), 'Waiting room · Crosstalk');
    const G = started();
    draw(G, G.teams.A.enc);
    assert.equal(pageTitle(state.view), 'Write your clues · Crosstalk');
    draw(G, guesser(G, 'A'));
    assert.equal(pageTitle(state.view), 'Round 1 · Crosstalk');
    playThrough(G);
    draw(G, 'h');
    assert.equal(pageTitle(state.view), 'Round 1 results · Crosstalk');
    Object.assign(G, { phase: 'over', winner: 'A', reason: 'Coral intercepted two codes.' });
    draw(G, 'h');
    assert.equal(pageTitle(state.view), 'Game over · Crosstalk');
  });
});

describe('Crosstalk screens: picked ideas', () => {
  test('chat has the quick reactions, and symbols go before names in the lists and chat', () => {
    const S = started();
    S.players.p3.mark = '🦊';
    S.players.p4.mark = '<b>x</b>'; // not one of the symbols: shown as nothing
    assert.equal(act(S, 'p3', { type: 'chat', ch: 'team', text: 'hi' }), null);
    const html = draw(S, 'h');
    assert.match(html, /<div class="reacts" role="group" aria-label="Quick reactions">.*data-act="react" data-emoji="👏"/s);
    assert.ok(html.indexOf('class="reacts"') < html.indexOf('id="chatform"'), 'above the message box');
    assert.match(html, /<span class="pn"><span class="mark" aria-hidden="true">🦊<\/span>Sam<\/span>/);
    assert.match(html, /<b class="tA"><span class="mark" aria-hidden="true">🦊<\/span>Sam<\/b> hi/);
    assert.match(html, /<span class="pn">Alex<\/span>/);
    assert.ok(!html.includes('<b>x</b>'));
  });

  test('the host picks the stakes; guests see them; the header and help count to three', () => {
    const S = newGame('ABCDE', 'h');
    for (const [id, name] of [['h', 'Host'], ['p2', 'Pat'], ['p3', 'Sam'], ['p4', 'Alex']]) addPlayer(S, id, name);
    let host = draw(S, 'h');
    assert.match(host, /<select id="stakes"><option value="2" selected>2 intercepts or fumbles<\/option><option value="3">3 intercepts or fumbles \(longer\)<\/option>/);
    assert.match(host, /<li>Two intercepts wins\. Two fumbles loses\.<\/li>/);
    assert.equal(act(S, 'h', { type: 'settings', stakes: 3 }), null);
    host = draw(S, 'h');
    assert.match(host, /<option value="3" selected>/);
    assert.match(host, /<li>Three intercepts wins\. Three fumbles loses\.<\/li>/);
    assert.match(draw(S, 'p2'), /<b>Play to:<\/b> 3 intercepts or fumbles, a longer game than usual/);
    assert.equal(act(S, 'h', { type: 'start' }), null);
    const pat = draw(S, 'p2');
    assert.match(pat, /title="Intercepts: 0 of 3"><span class="pips"><i class=""><\/i><i class=""><\/i><i class=""><\/i><\/span>/);
  });

  test('packs show how hard they are, and how many words are still to be dealt tonight', () => {
    const S = newGame('ABCDE', 'h');
    for (const [id, name] of [['h', 'Host'], ['p2', 'Pat'], ['p3', 'Sam'], ['p4', 'Alex']]) addPlayer(S, id, name);
    const host = draw(S, 'h');
    assert.match(host, /data-pack="science">Science &amp; space <small>\d+<\/small>\s*<em class="lvl hard"/);
    assert.match(host, /data-pack="food">Food &amp; drink <small>\d+<\/small>\s*<em class="lvl easy"/);
    assert.match(draw(S, 'p2'), /<b>Words:<\/b> Classic \(medium\) \(\d+ in all\)/);
    assert.equal(act(S, 'h', { type: 'start' }), null);
    assert.equal(act(S, 'h', { type: 'reset' }), null);
    assert.match(draw(S, 'h'), /words in play, \d+ not dealt yet tonight\./);
  });

  test('during a game the header is marked for the short phone layout, with counts beside the pips', () => {
    const S = started();
    assert.match(draw(S, 'p2'), /<header class="bar playing">/);
    assert.match(page(), /<span class="cnt i" aria-hidden="true">🎯0<\/span>/);
    playThrough(S);
    assert.match(draw(S, 'p2'), /<header class="bar playing">/);
    Object.assign(S, { phase: 'over', winner: 'A', reason: 'Coral intercepted two codes.' });
    assert.match(draw(S, 'p2'), /<header class="bar">/);
    const L = newGame('ABCDE', 'h');
    addPlayer(L, 'h', 'Host');
    assert.match(draw(L, 'h'), /<header class="bar">/);
  });

  test('the lock bar’s chat button counts team messages that came in while guessing', () => {
    const S = started();
    assert.equal(act(S, 'p3', { type: 'chat', ch: 'team', text: 'before' }), null);
    for (const k of TEAMS) assert.equal(act(S, S.teams[k].enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] }), null);
    const g = guesser(S, 'A'), other = members(S, 'A').find((id) => id !== g);
    assert.match(draw(S, g), /data-act="tochat" aria-label="Team chat">💬<\/button>/, 'what came before counts as read');
    assert.equal(act(S, other, { type: 'chat', ch: 'team', text: 'it’s 3' }), null);
    assert.equal(act(S, other, { type: 'chat', ch: 'team', text: 'or 4' }), null);
    assert.equal(act(S, g, { type: 'chat', ch: 'team', text: 'ok' }), null);
    assert.match(draw(S, g), /aria-label="Team chat, 2 unread">💬<span class="badge">2<\/span>/);
    state.local.teamRead = S.teams.A.chat.at(-1).n; // what main.js does when they go to team chat
    assert.match(draw(S, g), /aria-label="Team chat">💬<\/button>/);
  });

  test('people watching guess both codes; the results say who got them; the end has a tally', () => {
    const S = started();
    addPlayer(S, 'w', 'Jo');
    for (const k of TEAMS) assert.equal(act(S, S.teams[k].enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] }), null);
    let jo = draw(S, 'w');
    assert.match(jo, /Coral’s clues: your guess at their code/);
    assert.match(jo, /id="pk-predA-0-1" data-pick="predA" data-i="0" data-v="1" aria-pressed="false"/);
    S.teams.A.code.forEach((v, i) => assert.equal(act(S, 'w', { type: 'predict', team: 'A', i, v }), null));
    jo = draw(S, 'w');
    assert.match(jo, new RegExp(`id="pk-predA-0-${S.teams.A.code[0]}" data-pick="predA" data-i="0" data-v="${S.teams.A.code[0]}" aria-pressed="true"`));
    assert.ok(!draw(S, 'p2').includes('predA'), 'players don’t guess, and don’t see the guesses');
    for (const k of TEAMS) {
      S.teams[k].code.forEach((v, i) => act(S, guesser(S, k), { type: 'pick', k: 'decode', i, v }));
      assert.equal(act(S, guesser(S, k), { type: 'lock' }), null);
    }
    const seen = draw(S, 'p2');
    assert.match(seen, /Watchers’ guesses at the codes<\/h3><ul><li><b>Jo<\/b> <span class="ok">Coral ✓<\/span> <small>1 of 1 this game<\/small><\/li>/);
    finish(S);
    assert.match(draw(S, 'p2'), /<b>Watchers’ guesses<\/b> Jo 1 of 1 codes right\./);
    delete S.players.w; // Jo leaves, and someone watching is dropped from the room
    assert.match(draw(S, 'p2'), /<b>Watchers’ guesses<\/b> Jo 1 of 1 codes right\./, 'still by name, not “Someone”');
  });

  test('after a game: the trickiest clue, the most intercepted encryptor, and the best-clue vote', () => {
    const S = started();
    playThrough(S);
    finish(S);
    const V = cleanView(JSON.parse(JSON.stringify(viewFor(S, 'h'))));
    // Cobalt put Coral's first two clues on the wrong numbers in rounds 2 and 3
    const trick = trickiestClue(V);
    assert.equal(trick.t, 'A');
    assert.ok([2, 3].includes(trick.r) && [0, 1].includes(trick.i));
    assert.equal(trick.clue, `zq${trick.r}${'ab'[trick.i]}`);
    // Coral intercepted in rounds 2 and 3, from a different Cobalt encryptor each time
    assert.deepEqual(mostIntercepted(V), { ids: [S.teams.B.history[1].enc, S.teams.B.history[2].enc], times: 1 });
    const pat = draw(S, 'p2');
    assert.match(pat, /<b>Trickiest clue<\/b> “zq\d[ab]” by /);
    assert.match(pat, /<b>Most intercepted<\/b> \w+ and \w+: codes intercepted once\./);
    const own = S.teams.B.history[0].enc;
    const ownHtml = draw(S, own);
    assert.match(ownHtml, /id="vote-B-1-0" data-act="vote" data-clue="B:1:0" aria-pressed="false" disabled/, 'not your own clue');
    assert.equal(act(S, 'p2', { type: 'vote', clue: 'A:1:0' }), null);
    const voted = draw(S, 'p2');
    assert.match(voted, /<button class="vote on" id="vote-A-1-0" data-act="vote" data-clue="A:1:0" aria-pressed="true"/);
    assert.match(voted, />zqa<small>1<\/small><\/button>/);
    assert.match(voted, /<b>Best clue so far:<\/b> “zqa” by .* \(1 vote\)/);
  });

  test('the host can take everyone to another game from the waiting room and after a game', () => {
    const S = newGame('ABCDE', 'h');
    for (const [id, name] of [['h', 'Host'], ['p2', 'Pat'], ['p3', 'Sam'], ['p4', 'Alex']]) addPlayer(S, id, name);
    assert.match(draw(S, 'h'), /class="moveroom".*data-act="move-game" data-game="outrank\/"/s);
    assert.ok(!draw(S, 'p2').includes('moveroom'), 'only the host');
    assert.equal(act(S, 'h', { type: 'start' }), null);
    assert.ok(!draw(S, 'h').includes('moveroom'), 'not during a game');
    Object.assign(S, { phase: 'over', winner: 'A', reason: 'Coral intercepted two codes.' });
    assert.match(draw(S, 'h'), /data-act="move-game"/);
  });

  test('the trickiest clue: placed right by its team, wrong by the other; the most clues on its word, then the latest', () => {
    const h = (r, code, clues, decode, intercept, enc, icpOk = false) => ({ r, code, clues, decode, intercept, enc, icpOk, decOk: true, late: false });
    const V = /** @type {any} */ ({
      teams: {
        A: {
          history: [
            h(1, [1, 2, 3], ['a', 'b', 'c'], [1, 2, 3], null, 'x'), // round 1: nobody intercepts yet
            h(2, [1, 4, 2], ['d', 'e', 'f'], [1, 4, 2], [4, 1, 2], 'y'), // d (a word with one clue before) and e slip past
            h(3, [3, 4, 1], ['g', 'h', 'i'], [3, 4, 1], [3, 2, 0], 'x', false), // h too, its word with one clue before; i was left blank
            h(4, [2, 3, 4], ['j', 'k', 'l'], [3, 2, 4], [2, 3, 4], 'y', true), // their own team missed j and k, and the other team got all three
          ],
        },
        B: { history: [h(2, [1, 2, 3], ['m', 'n', 'o'], [1, 2, 3], [1, 2, 3], 'z', true), h(3, [4, 2, 3], ['p', 'q', 'r'], [4, 2, 3], [4, 2, 3], 'z', true)] },
      },
    });
    assert.equal(trickiestClue(V).clue, 'h', 'd and h tie on one earlier clue each; h came later');
    assert.deepEqual(mostIntercepted(V), { ids: ['z'], times: 2 });
    V.teams.A.history = V.teams.A.history.slice(0, 1);
    assert.equal(trickiestClue(V), null);
  });

  test('a finished game is noted once, the same on every view of it, and the next game apart', () => {
    const S = started();
    addPlayer(S, 'w', 'Jo');
    Object.assign(S, { phase: 'over', winner: 'A', reason: 'Coral intercepted two codes.' });
    const seen = (id) => resultRecord(cleanView(JSON.parse(JSON.stringify(viewFor(S, id)))));
    const host = seen('h');
    assert.deepEqual({ ...host, key: '' }, {
      game: 'crosstalk/', key: '', room: 'ABCDE', outcome: 'won',
      summary: 'Coral won. Coral intercepted two codes.', players: ['Host', 'Sam', 'Pat', 'Alex'], winners: ['Host', 'Sam'],
    }, 'no clue to remember in a game with no rounds played');
    assert.equal(seen('p2').outcome, 'lost');
    assert.equal(seen('w').outcome, 'watched');
    assert.equal(seen('p2').key, host.key, 'everyone, and every reload, notes the same game');
    S.winner = null;
    assert.equal(seen('p2').outcome, 'draw');
    assert.deepEqual(seen('p2').winners, []);
    assert.equal(act(S, 'h', { type: 'again' }), null);
    Object.assign(S, { phase: 'over', winner: 'B' });
    assert.notEqual(seen('h').key, host.key, 'the next game is another');
  });
});

/** Player `id`'s view, cleaned as one from the network. */
const look = (S, id, now = Date.now()) => cleanView(JSON.parse(JSON.stringify(viewFor(S, id, now))));

describe('Crosstalk screens: number keys, your symbol, the night’s summary', () => {
  test('while guessing, your clues take number keys, each moving on to the next clue; Enter locks in once all have one', () => {
    const S = started();
    for (const k of TEAMS) assert.equal(act(S, S.teams[k].enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] }), null);
    const g = guesser(S, 'A'), enc = S.teams.A.enc, code = S.teams.A.code;
    const html = draw(S, g);
    assert.match(html, /<div class="row wide" id="row-decode-0" data-row="decode" data-i="0" tabindex="-1" role="group" aria-keyshortcuts="1 2 3 4"\s+aria-label="Clue 1, zqa: no number yet">/);
    assert.equal(html.match(/data-row=/g).length, 3, 'no intercepts in round 1');
    assert.ok(!draw(S, enc).includes('data-row='), 'the encryptor stays quiet');
    assert.deepEqual(guessKey(look(S, g), 'Enter', 'decode', 0), { say: '0 of 3 picked. Give every clue a number, then press Enter to lock in.' });
    // typing the code, 3, 1, 4: each key sets its clue's number and moves on
    code.forEach((v, i) => {
      const r = guessKey(look(S, g), String(v), 'decode', i);
      assert.deepEqual(r, { send: { type: 'pick', k: 'decode', i, v }, next: true });
      assert.equal(act(S, g, r.send), null);
    });
    assert.deepEqual(S.teams.A.draft.decode, code);
    assert.deepEqual(guessKey(look(S, g), String(code[2]), 'decode', 2), { send: null, next: true }, 'the number it has already: nothing to send');
    assert.match(draw(S, g), new RegExp(`aria-label="Clue 1, zqa: number ${code[0]}"`));
    for (const key of ['5', '0', 'a', ' ', 'ArrowDown']) assert.equal(guessKey(look(S, g), key, 'decode', 0), null, key);
    assert.equal(guessKey(look(S, enc), 'Enter', 'decode', 0), null, 'the encryptor leaves locking in to the team');
    const lock = guessKey(look(S, g), 'Enter', 'decode', 2);
    assert.deepEqual(lock, { send: { type: 'lock' } });
    assert.equal(act(S, g, lock.send), null);
    assert.ok(S.teams.A.locked);
    assert.ok(!draw(S, g).includes('data-row='), 'locked in: the rows let go of focus, which moves on to Unlock');
    assert.equal(guessKey(look(S, g), 'Enter', 'decode', 2), null);
    assert.equal(guessKey(look(S, 'p4'), '1', 'decode', 0)?.send?.k, 'decode', 'the other team types its own picks');
    S.teams.B.code.forEach((v, i) => act(S, guesser(S, 'B'), { type: 'pick', k: 'decode', i, v }));
    assert.equal(act(S, guesser(S, 'B'), { type: 'lock' }), null);
    assert.equal(S.phase, 'reveal');
    assert.equal(guessKey(look(S, g), '1', 'decode', 0), null, 'only while guessing');
  });

  test('an encryptor whose teammates have all gone decodes by keys too, once the wait is over', () => {
    const S = started();
    for (const k of TEAMS) assert.equal(act(S, S.teams[k].enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] }), null);
    const enc = S.teams.A.enc, mate = S.players[guesser(S, 'A')];
    const t = Date.now();
    mate.online = false;
    mate.offlineAt = t - 5000;
    state.viewAt = Date.now();
    assert.equal(guessKey(look(S, enc, t), 'Enter', 'decode', 0), null);
    assert.ok(!draw(S, enc, t).includes('data-row="decode"'));
    assert.match(guessKey(look(S, enc, t + 15000), 'Enter', 'decode', 0).say, /^0 of 3 picked/);
    assert.match(draw(S, enc, t + 15000), /data-row="decode"/);
  });

  test('from round 2, the other team’s clues take keys too, a number moves as with a tap, and watchers type their guesses', () => {
    const S = started();
    addPlayer(S, 'w', 'Jo');
    playThrough(S);
    for (const k of TEAMS) act(S, members(S, k)[0], { type: 'next' });
    assert.equal(S.round, 2);
    for (const k of TEAMS) assert.equal(act(S, S.teams[k].enc, { type: 'clues', clues: ['zqd', 'zqe', 'zqf'] }), null);
    const enc = S.teams.A.enc;
    const html = draw(S, enc);
    assert.match(html, /id="row-intercept-0" data-row="intercept" data-i="0"/);
    assert.ok(!html.includes('data-row="decode"'), 'the encryptor helps intercept, but doesn’t decode');
    const r = guessKey(look(S, enc), '2', 'intercept', 1);
    assert.deepEqual(r, { send: { type: 'pick', k: 'intercept', i: 1, v: 2 }, next: true });
    assert.equal(act(S, enc, r.send), null);
    assert.equal(act(S, enc, guessKey(look(S, enc), '2', 'intercept', 0).send), null);
    assert.deepEqual(S.teams.A.draft.intercept, [2, 0, 0], 'a number already on another clue moves here');
    // a tap on a clue's number clears it; that number's key leaves it
    assert.deepEqual(pickAction(look(S, enc), 'intercept', 0, 2, true), { type: 'pick', k: 'intercept', i: 0, v: 0 });
    assert.deepEqual(pickAction(look(S, enc), 'intercept', 0, 3, true), { type: 'pick', k: 'intercept', i: 0, v: 3 });
    assert.equal(pickAction(look(S, enc), 'intercept', 0, 2), null);
    // someone watching guesses both codes by keys, from one team's clues on to the other's
    const jo = draw(S, 'w');
    assert.deepEqual([...jo.matchAll(/id="(row-[^"]+)"/g)].map((m) => m[1]),
      ['row-predA-0', 'row-predA-1', 'row-predA-2', 'row-predB-0', 'row-predB-1', 'row-predB-2']);
    const p = guessKey(look(S, 'w'), '4', 'predB', 2);
    assert.deepEqual(p, { send: { type: 'predict', team: 'B', i: 2, v: 4 }, next: true });
    assert.equal(act(S, 'w', p.send), null);
    assert.equal(guessKey(look(S, 'w'), '4', 'predB', 2).send, null);
    assert.equal(guessKey(look(S, 'w'), 'Enter', 'predB', 2), null, 'nothing to lock in when watching');
    assert.equal(pickAction(look(S, 'w'), 'watchA', 0, 1), null);
    assert.equal(pickAction(look(S, 'w'), 'decode', 0, 1), null);
  });

  test('in the waiting room, your own symbol is a button to change it; everyone else’s stays as it is', () => {
    const S = newGame('ABCDE', 'h');
    for (const [id, name] of [['h', 'Host'], ['p2', 'Pat'], ['p3', 'Sam'], ['p4', 'Alex'], ['w', 'Jo']]) addPlayer(S, id, name);
    assert.equal(act(S, 'w', { type: 'team', team: null }), null);
    Object.assign(S.players.p3, { mark: '🦊' });
    Object.assign(S.players.h, { mark: '🐙' });
    const sam = draw(S, 'p3');
    assert.match(sam, /<span class="pn"><button class="markbtn" id="mymark" type="button" data-act="mymark"[^>]*>🦊<\/button>Sam<\/span>/);
    assert.match(sam, /<span class="pn"><span class="mark" aria-hidden="true">🐙<\/span>Host<\/span>/);
    assert.equal(sam.match(/id="mymark"/g).length, 1);
    const pat = draw(S, 'p2');
    assert.match(pat, /<span class="pn"><button class="markbtn" id="mymark"[^>]*>[^<]*<\/button>Pat<\/span>/, 'with no symbol yet, a button to pick one');
    assert.match(pat, /<span class="pn"><span class="mark" aria-hidden="true">🦊<\/span>Sam<\/span>/);
    assert.match(draw(S, 'w'), /<b>Watching:<\/b> <span class="pn"><button class="markbtn" id="mymark"[^>]*>[^<]*<\/button>Jo \(you\)<\/span>/);
    assert.match(draw(S, 'p3'), /<b>Watching:<\/b> <span class="pn">Jo<\/span>/);
    assert.equal(act(S, 'h', { type: 'start' }), null);
    const playing = draw(S, 'p3');
    assert.ok(!playing.includes('id="mymark"'), 'not during a game');
    assert.match(playing, /<span class="pn"><span class="mark" aria-hidden="true">🦊<\/span>Sam<\/span>/);
  });

  test('a finished game names its winners and a clue to remember: the trickiest, then the best-clue vote’s leader', () => {
    const S = started();
    playThrough(S);
    finish(S);
    const name = (id) => S.players[id].name;
    const words = (t) => S.teams[t].words;
    const trick = trickiestClue(look(S, 'h'));
    const first = resultRecord(look(S, 'p2'));
    assert.deepEqual(first.winners, members(S, 'A').map(name));
    assert.deepEqual(first.highlight, { kind: 'clue', text: `“${trick.clue}” by ${name(trick.enc)}`, size: 0 }, 'Coral’s words are hidden from Cobalt for now');
    // once Cobalt has had its go at naming Coral's words, the clue's word joins its highlight
    assert.equal(act(S, 'p2', { type: 'name', words: ['zz', '', '', ''] }), null);
    const noted = resultAgain(first, look(S, 'p2'));
    assert.equal(noted.key, first.key);
    assert.deepEqual(noted.highlight, { kind: 'clue', text: `“${trick.clue}” by ${name(trick.enc)}, for ${words(trick.t)[trick.d - 1]}`, size: 0 });
    assert.equal(resultAgain(noted, look(S, 'p2')), null, 'nothing new to note');
    assert.equal(resultAgain(null, look(S, 'p2')), null, 'a tab that didn’t see the game end noted nothing');
    // a vote comes in: the tab that noted the game notes it again, with the clue that leads
    const h = S.teams.B.history[0];
    assert.equal(act(S, 'h', { type: 'vote', clue: 'B:1:1' }), null);
    const one = resultAgain(noted, look(S, 'p2'));
    assert.equal(one.key, noted.key);
    assert.deepEqual(one.highlight, { kind: 'clue', text: `“zqb” by ${name(h.enc)}, for ${words('B')[h.code[1] - 1]}`, size: 1 });
    assert.equal(resultAgain(one, look(S, 'p2')), null);
    // another vote for it makes it bigger; a tie goes to the same clue on every screen
    assert.equal(act(S, 'p3', { type: 'vote', clue: 'B:1:1' }), null);
    const two = resultAgain(one, look(S, 'p2'));
    assert.equal(two.highlight.size, 2);
    assert.equal(act(S, 'p3', { type: 'vote', clue: 'B:1:2' }), null);
    const tied = resultAgain(two, look(S, 'p2'));
    assert.deepEqual(tied.highlight, resultRecord(look(S, 'p4')).highlight);
    assert.equal(tied.highlight.size, 1);
    // with every vote taken back, it's the trickiest clue again
    for (const id of ['h', 'p3']) assert.equal(act(S, id, { type: 'vote', clue: null }), null);
    assert.deepEqual(resultAgain(tied, look(S, 'p2')).highlight, noted.highlight);
    // the next game is another game: nothing to note again for this one
    assert.equal(act(S, 'h', { type: 'again' }), null);
    assert.equal(resultAgain(noted, look(S, 'p2')), null);
    Object.assign(S, { phase: 'over', winner: null, reason: '' });
    assert.equal(resultAgain(noted, look(S, 'p2')), null);
  });

  test('each team’s go at naming the other team’s words goes with the result, for tonight’s standings', () => {
    const S = started();
    playThrough(S);
    finish(S);
    const named = (G, t, n) => members(G, t).map((id) => ({ name: G.players[id].name, n }));
    const first = resultRecord(look(S, 'h'));
    assert.equal(first.named, undefined, 'neither team has had its go yet');
    // Coral names two of Cobalt's words: everyone on Coral has two to their name, on every screen
    const words = S.teams.B.words;
    assert.equal(act(S, 'h', { type: 'name', words: [words[0], words[1], 'zqzq', ''] }), null);
    const one = resultAgain(first, look(S, 'p2'));
    assert.deepEqual(one.named, named(S, 'A', 2));
    assert.equal(resultAgain(one, look(S, 'p2')), null, 'nothing new to note');
    // Cobalt skips its go: none for them
    assert.equal(act(S, 'p2', { type: 'name', skip: true }), null);
    assert.deepEqual(resultAgain(one, look(S, 'p2')).named, [...named(S, 'A', 2), ...named(S, 'B', 0)]);
    // after a tiebreak, the words each team named in it
    const T = started();
    Object.assign(T, { phase: 'tiebreak', reason: 'That was the last of 8 rounds.' });
    assert.equal(act(T, 'p3', { type: 'tb', words: [T.teams.B.words[0], '', '', ''] }), null);
    assert.equal(act(T, 'p2', { type: 'tb', words: ['zqzq', '', '', ''] }), null);
    assert.equal(T.phase, 'over');
    assert.deepEqual(resultRecord(look(T, 'p4')).named, [...named(T, 'A', 1), ...named(T, 'B', 0)]);
  });
});

describe('Crosstalk screens: keeping your place, waits, and the end of a game', () => {
  test('a redraw keeps the chat where you scrolled to, unless you were at the latest messages or changed channel', () => {
    const log = { dataset: { ch: 'team' }, scrollHeight: 900 };
    assert.equal(chatScrollTop({ ch: 'team', top: 120, atBottom: false }, log), 120, 'reading earlier messages');
    assert.equal(chatScrollTop({ ch: 'team', top: 120, atBottom: true }, log), 900, 'at the latest: new ones show');
    assert.equal(chatScrollTop({ ch: 'all', top: 120, atBottom: false }, log), 900, 'another channel starts at its latest');
    assert.equal(chatScrollTop(null, log), 900, 'a chat that wasn’t on screen');
    const S = started();
    assert.match(draw(S, 'h'), /<div id="chatlog" class="chatlog" data-ch="team">/);
  });

  test('clues typed for one code are gone when the job comes back with another in the same round', () => {
    const S = started();
    const enc = S.teams.B.enc, mate = guesser(S, 'B');
    assert.match(draw(S, enc), /<input id="clue0" type="text" maxlength="40" value=""/);
    state.local.clue0 = 'zqold';
    state.local.autoSent = S.round;
    assert.match(draw(S, enc), /id="clue0"[^>]*value="zqold"/, 'kept while it’s the same code');
    assert.equal(act(S, enc, { type: 'pass' }), null);
    assert.equal(act(S, mate, { type: 'pass' }), null); // straight back, before this screen saw the pass
    assert.equal(S.teams.B.enc, enc);
    const html = draw(S, enc);
    assert.match(html, /id="clue0"[^>]*value=""/, 'a fresh code starts with empty clues');
    assert.equal(state.local.clue0, undefined, 'nor would the clock send the old ones (main.js)');
    assert.equal(state.local.autoSent, null);
    // and someone who stops writing clues loses theirs too
    state.local.clue1 = 'zqmine';
    assert.equal(act(S, enc, { type: 'pass' }), null);
    forgetOldClues(look(S, enc), state.local);
    assert.equal(state.local.clue1, undefined);
  });

  test('a clock the host paused in an earlier step shows as paused, and only the host can resume it', () => {
    const S = started();
    S.settings.timer = 30;
    const now = Date.now();
    assert.equal(act(S, S.teams.A.enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] }, { now }), null);
    assert.equal(act(S, 'h', { type: 'clock', pause: true }, { now: now + 1000 }), null);
    assert.equal(act(S, S.teams.B.enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] }, { now: now + 2000 }), null);
    assert.equal(S.phase, 'guess');
    state.deadlineAt = null;
    assert.match(draw(S, 'p2', now + 2000), /<p class="clock paused" role="timer">The host paused the clock\. It won’t start until they resume\./);
    assert.ok(!page().includes('data-op="resume"'));
    assert.match(draw(S, 'h', now + 2000), /data-act="clock" data-op="resume">Resume/);
  });

  test('the game as text stays open across redraws, until the next game', () => {
    const S = started();
    playThrough(S);
    finish(S);
    assert.match(draw(S, 'p2'), /<details class="recap" id="recap"><summary/);
    state.local.recapOpen = S.gameNo; // what main.js notes when it's opened
    assert.match(draw(S, 'p2'), /<details class="recap" id="recap" open><summary/);
    assert.equal(act(S, 'p3', { type: 'vote', clue: 'B:1:0' }), null);
    assert.match(draw(S, 'p2'), /<details class="recap" id="recap" open>/, 'a vote doesn’t shut it');
    assert.equal(act(S, 'h', { type: 'again' }), null);
    Object.assign(S, { phase: 'over', winner: 'A', reason: '' });
    assert.match(draw(S, 'p2'), /<details class="recap" id="recap"><summary/, 'the next game’s starts shut');
  });

  test('a host who is watching can move everyone on, whether or not the game waits for both teams', () => {
    for (const pause of [true, false]) {
      const S = started();
      S.settings.pause = pause;
      addPlayer(S, 'w', 'Jo');
      S.host = 'w';
      playThrough(S);
      assert.match(draw(S, 'w'), /data-act="next" data-force="1"/, `pause ${pause}`);
      assert.equal(act(S, 'w', { type: 'next', force: true }), null);
      assert.equal(S.phase, 'clue');
    }
  });

  test('the host is warned when someone asking to join has the name of someone who could see everything', () => {
    const S = started();
    addPlayer(S, 'w', 'Jo');
    assert.equal(act(S, 'h', { type: 'seer', id: 'w' }), null);
    Object.assign(S.players.w, { online: false, offlineAt: 0 }); // left, and kept in the room as seeing everything
    addPlayer(S, 'w2', 'jo'); // back as someone new
    assert.equal(act(S, 'w2', { type: 'team', team: 'A' }), null);
    assert.match(draw(S, 'h'), /jo wants to join Coral\. They’ll see that team’s words\. <b>Careful: someone called jo could see both teams’ words earlier this game\.<\/b>/);
    addPlayer(S, 'x', 'Xi');
    assert.equal(act(S, 'x', { type: 'team', team: 'B' }), null);
    assert.match(draw(S, 'h'), /Xi wants to join Cobalt\. They’ll see that team’s words\.<\/span>/, 'nobody else is called that');
  });

  test('an encryptor the host removed still signs their clues', () => {
    const S = started();
    for (const k of TEAMS) assert.equal(act(S, S.teams[k].enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] }), null);
    const enc = S.teams.B.enc, name = S.players[enc].name;
    Object.assign(S.players[enc], { online: false, offlineAt: 0 });
    assert.equal(act(S, 'h', { type: 'kick', id: enc }), null);
    for (const k of TEAMS) {
      const g = members(S, k).find((id) => id !== S.teams[k].enc);
      S.teams[k].code.forEach((v, i) => assert.equal(act(S, g, { type: 'pick', k: 'decode', i, v }), null));
      assert.equal(act(S, g, { type: 'lock' }), null);
    }
    assert.match(draw(S, 'h'), new RegExp(`Cobalt’s code<small>Clues by ${name}</small>`));
    assert.ok(!page().includes('by Someone'));
  });

  test('locking in from the keyboard leaves focus on “Locked in”, not on Unlock, where another Enter would undo it', () => {
    assert.equal(focusAfter('#row-decode-2', true), '#lockprog');
    assert.equal(focusAfter('#game button[data-act="lock"]', true), '#lockprog', 'Enter on the Lock in button too');
    assert.equal(focusAfter('#row-predA-1', false), '#game .panel .actions button:not([disabled])', 'no lock bar: the next button along');
    assert.equal(focusAfter('#game button[data-act="unlock"]', true), '#game .panel .actions button:not([disabled])');
    assert.equal(focusAfter(undefined, true), '#game .panel .actions button:not([disabled])');
  });

  test('in a tiebreak the other team has all left, the host is told how long until they can settle it, then can', () => {
    const S = started();
    Object.assign(S, { phase: 'tiebreak', reason: 'That was the last of 8 rounds.' });
    const t = Date.now();
    assert.equal(act(S, 'p3', { type: 'tb', words: ['apple', '', '', ''] }), null);
    for (const id of ['p2', 'p4']) Object.assign(S.players[id], { online: false, offlineAt: t - 5000 });
    state.viewAt = Date.now();
    assert.match(draw(S, 'h', t), /Nobody on Cobalt is online\. If they’re not back in <b data-wait="\d+">15<\/b> s, you can settle the tiebreak without them\./);
    assert.ok(!draw(S, 'p3', t).includes('tbsettle'), 'only the host');
    assert.match(draw(S, 'h', t + TAKEOVER_AFTER), /data-act="tbsettle">Settle the tiebreak<\/button>\s*<span class="mute">Nobody on Cobalt is online, so they name none of Coral’s words\.<\/span>/);
    addPlayer(S, 'w', 'Jo'); // a host who is watching settles it too
    S.host = 'w';
    assert.match(draw(S, 'w', t + TAKEOVER_AFTER), /data-act="tbsettle"/);
  });

  test('after a reload on the result screen, a game this browser noted before is found again', () => {
    const S = started();
    playThrough(S);
    finish(S);
    const V = look(S, 'p2');
    const mine = resultRecord(V);
    const other = { ...mine, key: 'OTHER:1:x' };
    assert.equal(notedBefore([other, mine], V), mine);
    assert.equal(notedBefore([other], V), null, 'a game this browser didn’t note');
    assert.equal(notedBefore([{ ...mine, game: 'outrank/' }], V), null);
    assert.equal(notedBefore([mine], look(started(), 'p2')), null, 'only on the result screen');
    // from there it's kept up to date as the votes come in
    assert.equal(act(S, 'h', { type: 'vote', clue: 'B:1:1' }), null);
    assert.equal(resultAgain(notedBefore([mine], V), look(S, 'p2')).highlight.size, 1);
  });

  test('a teammate sees how long until they can take over from an encryptor who dropped out', () => {
    const S = started();
    const enc = S.teams.A.enc, mate = guesser(S, 'A'), t = Date.now();
    Object.assign(S.players[enc], { online: false, offlineAt: t - 6000 });
    state.viewAt = Date.now();
    const html = draw(S, mate, t);
    assert.match(html, /is offline\.<\/span><span class="mute">You can take over as encryptor in <b data-wait="\d+">14<\/b> s, if they’re not back by then\.<\/span>/);
    assert.ok(!html.includes('data-act="takeover"'), 'no button that would only refuse');
    assert.ok(!html.includes('data-act="nudge" data-team="A"'), 'no nudging someone who isn’t there');
    assert.match(draw(S, mate, t + 14000), /data-act="takeover">Take over as encryptor/);
  });

  test('each result line is marked by what it says, the same for everyone: ✓ for a hit, ✗ for a miss', () => {
    const S = started();
    playThrough(S);
    for (const k of TEAMS) act(S, members(S, k)[0], { type: 'next' });
    for (const k of TEAMS) assert.equal(act(S, S.teams[k].enc, { type: 'clues', clues: ['zqd', 'zqe', 'zqf'] }), null);
    for (const k of TEAMS) {
      const g = guesser(S, k);
      S.teams[k].code.forEach((v, i) => act(S, g, { type: 'pick', k: 'decode', i, v }));
      // Cobalt intercepts Coral's code; Coral misses Cobalt's
      const O = S.teams[OPP[k]].code;
      (k === 'B' ? O : [O[1], O[0], O[2]]).forEach((v, i) => act(S, g, { type: 'pick', k: 'intercept', i, v }));
      assert.equal(act(S, g, { type: 'lock' }), null);
    }
    // Cobalt, Coral and someone watching all see the intercept as a ✓ and the miss as a ✗,
    // each on the card of the team that tried it, after that team's own decoding
    addPlayer(S, 'w', 'Jo');
    for (const who of ['p2', 'h', 'w']) {
      const html = draw(S, who);
      const card = (t) => html.slice(html.indexOf(`<div class="res t${t}">`)).split('<div class="res ')[1];
      assert.match(card('B'), /<p class="ok">✓ Cobalt decoded it\.<\/p>\s*<p class="ok">✓ Cobalt intercepted Coral’s code! One intercept for Cobalt\.<\/p>/);
      assert.match(card('A'), /<p class="ok">✓ Coral decoded it\.<\/p>\s*<p class="bad">✗ Coral guessed [\d·]+ for Cobalt’s code and missed\.<\/p>/);
    }
  });

  test('during a game the rules are in the side column, folded away; they stay open once opened', () => {
    const S = started();
    addPlayer(S, 'w', 'Jo');
    assert.match(draw(S, 'w'), /<details class="card howto" id="gamehelp"><summary class="ct" id="helpsum">How a round works<\/summary><ol>/);
    state.local.helpOpen = true; // what main.js notes when it's opened
    assert.match(draw(S, 'p2'), /<details class="card howto" id="gamehelp" open>/);
    assert.match(page(), /If everyone on a team has gone, the host can settle it without them\./);
    Object.assign(S, { phase: 'over', winner: 'A', reason: '' });
    assert.ok(!draw(S, 'p2').includes('howto'), 'not after the game');
  });

  test('after a game, someone watching picks a team for the next one', () => {
    const S = started();
    addPlayer(S, 'w', 'Jo');
    assert.equal(act(S, 'h', { type: 'seer', id: 'w' }), null);
    playThrough(S);
    finish(S);
    let jo = draw(S, 'w');
    assert.match(jo, /You’re watching\. Play in the next game:<\/span>\s*<button class="btn team sm tA" data-act="team" data-team="A">Join Coral<\/button>/);
    assert.ok(jo.indexOf('class="banner') < jo.indexOf('Play in the next game'), 'below the result');
    assert.equal(act(S, 'w', { type: 'team', team: 'A' }), null);
    jo = draw(S, 'w');
    assert.match(jo, /You’ll join Coral when the next game starts\.<\/span>\s*<button class="btn ghost sm" data-act="watch">Keep watching/);
    const host = draw(S, 'h');
    assert.match(host, /Jo joins Coral when the next game starts\./);
    assert.ok(host.indexOf('class="banner') < host.indexOf('Jo joins') && host.indexOf('Jo joins') < host.indexOf('data-act="again"'), 'beside Play again');
    assert.ok(!host.includes('data-act="letin"'), 'nothing for the host to answer');
  });

  test('an encryptor who sent nothing in time: the result says so, not what the team picked', () => {
    const S = started();
    S.settings.timer = 30;
    const now = Date.now();
    assert.equal(act(S, S.teams.A.enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] }, { now }), null);
    assert.ok(expire(S, now + 30000));
    assert.deepEqual(S.teams.B.clues, [TIMEOUT_CLUE, TIMEOUT_CLUE, TIMEOUT_CLUE]);
    const g = guesser(S, 'A');
    S.teams.A.code.forEach((v, i) => assert.equal(act(S, g, { type: 'pick', k: 'decode', i, v }, { now: now + 31000 }), null));
    assert.equal(act(S, g, { type: 'lock' }, { now: now + 31000 }), null);
    assert.ok(expire(S, now + 61000)); // Cobalt, with nothing to go on, is locked in as it is
    assert.equal(S.phase, 'reveal');
    const html = draw(S, 'h');
    assert.match(html, /<p class="bad">✗ No clues were sent in time\. One fumble\.<\/p>/);
    assert.ok(!html.includes('Cobalt guessed ?·?·?'));
  });
});

describe('Crosstalk screens: progress, away, captains, naming, the replay and the results read out', () => {
  test('people waiting see how many clues the encryptor has written, a mark filling in for each', () => {
    const S = started();
    addPlayer(S, 'w', 'Jo');
    const encA = S.teams.A.enc, mateA = guesser(S, 'A'), encB = S.teams.B.enc, mateB = guesser(S, 'B');
    const name = S.players[encA].name;
    let html = draw(S, mateA);
    assert.match(html, new RegExp(`<span>${name} hasn’t written a clue yet\\.</span>`));
    assert.equal(act(S, encA, { type: 'progress', n: 2 }), null);
    html = draw(S, mateA);
    assert.match(html, new RegExp(`<p class="wrote tA"><span class="meter" aria-hidden="true" style="--age:-\\d+ms"><i class="on new"></i><i class="on new"></i><i class=""></i></span>\\s*<span>${name} has written 2 of 3 clues\\.</span>`));
    for (const key of Object.keys(state.local)) delete state.local[key];
    assert.ok(!draw(S, mateA).includes(' new"'), 'nothing pops on a first look');
    assert.match(draw(S, mateB), /Coral: writing clues, 2 of 3/);
    assert.equal(act(S, encB, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] }), null);
    assert.match(draw(S, encB), new RegExp(`Waiting for Coral’s encryptor, ${name}\\.</p>\\s*<p class="wrote tA">[\\s\\S]*?has written 2 of 3 clues`), 'Coral’s progress, in Coral’s colour');
    const jo = draw(S, 'w');
    assert.match(jo, /has written 2 of 3 clues/);
    assert.match(jo, /Cobalt: clues sent/);
    // what the encryptor's page counts: clues typed that the host would take
    assert.equal(cluesWritten({ clue0: 'zq', clue1: '  ', clue2: S.teams.A.words[0] }, S.teams.A.words), 1);
    assert.equal(cluesWritten({}, S.teams.A.words), 0);
  });

  test('be right back: a button by your name, a badge for everyone, a reminder, and a quick takeover', () => {
    const S = started();
    let sam = draw(S, 'p3');
    assert.match(sam, /<button class="x" id="brb" data-act="away" data-to="1" title="[^"]+">Be right back<\/button>/);
    assert.equal((draw(S, 'h').match(/data-act="away"/g) || []).length, 1, 'only by your own name');
    assert.equal(act(S, 'p3', { type: 'away', away: true }), null);
    assert.match(draw(S, 'p2'), /Sam<\/span>[^]*?<em class="away"[^>]*>away<\/em>/);
    sam = draw(S, 'p3');
    assert.match(sam, /<div class="watchbar awaybar"><span>You’re away: you won’t be picked to write clues until you’re back\. Picking a number, locking in, chatting or writing a clue brings you back too\.<\/span>\s*<button class="btn sm" id="imback" data-act="away" data-to="0">I’m back<\/button>/);
    assert.match(sam, /data-act="away" data-to="0" title="Say you’re back">I’m back<\/button>/);
    assert.deepEqual(focusClashes(sam), []);
    // the encryptor goes too, with nobody left on the team to hand the clues to
    const enc = S.teams.A.enc;
    assert.equal(act(S, enc, { type: 'away', away: true }), null);
    assert.equal(S.teams.A.enc, enc);
    assert.match(draw(S, enc), /Nobody else on Coral is here, so this round’s clues are still yours, unless a teammate comes back and takes them over\./);
    // Sam, away too, isn't offered the job until he's back; then he is, without being made to take it
    sam = draw(S, 'p3');
    assert.ok(!sam.includes('data-act="takeover"'));
    assert.match(sam, /Tap “I’m back” first, then you can take over as encryptor\./);
    assert.match(sam, new RegExp(`You’re away: you won’t be picked to write clues until you’re back\\. ${S.players[enc].name} is away, so once you’re back you can take over this round’s clues\\.`));
    assert.equal(act(S, 'p3', { type: 'away', away: false }), null);
    assert.equal(S.teams.A.enc, enc);
    assert.match(draw(S, 'p3'), /data-act="takeover">Take over as encryptor/);
    assert.equal(act(S, 'p3', { type: 'away', away: true }), null);
    // someone new on the team can take over straight away
    addPlayer(S, 'w', 'Jo');
    assert.equal(act(S, 'w', { type: 'team', team: 'A' }), null);
    assert.equal(act(S, 'h', { type: 'letin', id: 'w', ok: true }), null);
    assert.match(draw(S, 'w'), new RegExp(`${S.players[enc].name} is away\\.</span><button class="btn team tA" data-act="takeover">Take over as encryptor`));
    const host = draw(S, 'h');
    assert.ok(!host.includes('data-act="encryptor" data-id="p3"'), 'the host isn’t offered someone away');
    assert.match(host, /data-act="encryptor" data-id="w"/);
  });

  test('captains: the host names them, and the captain on their turn picks', () => {
    const S = newGame('ABCDE', 'h');
    for (const [id, name] of [['h', 'Host'], ['p2', 'Pat'], ['p3', 'Sam'], ['p4', 'Alex'], ['p5', 'Jo'], ['w', 'Lu']]) addPlayer(S, id, name);
    assert.equal(act(S, 'w', { type: 'team', team: null }), null);
    let host = draw(S, 'h');
    assert.match(host, /<select id="capA"><option value="">Choose…<\/option>/);
    assert.match(host, /data-act="captains" disabled>Captains pick teams/);
    assert.ok(!draw(S, 'p2').includes('id="capA"'), 'only the host');
    Object.assign(state.local, { capA: 'p2', capB: 'p4' }); // what main.js keeps as the host chooses
    host = draw(S, 'h');
    assert.match(host, /<option value="p2" selected>Pat<\/option>/);
    assert.match(host, /data-act="captains">Captains pick teams/);
    assert.equal(act(S, 'h', { type: 'captains', a: 'p2', b: 'p4' }), null);
    const pat = draw(S, 'p2');
    assert.match(pat, /<b>Your pick, for Coral: tap a name\.<\/b>/);
    assert.match(pat, /data-act="choose" data-id="p3">Sam<\/button>/);
    assert.match(pat, /<em class="captain">captain<\/em>/);
    assert.deepEqual(focusClashes(pat), []);
    const alex = draw(S, 'p4');
    assert.match(alex, /<b>Pat picks next, for Coral\.<\/b>/);
    assert.ok(!alex.includes('data-act="choose"'));
    const sam = draw(S, 'p3');
    assert.match(sam, /You’re waiting to be picked\.<\/p><button class="btn ghost sm" data-act="watch">Watch instead/);
    assert.match(draw(S, 'w'), /data-act="team" data-team="A">Ask to be picked/);
    host = draw(S, 'h');
    assert.match(host, /data-act="captains" data-op="stop"[^>]*>Stop picking/);
    assert.match(host, /data-act="start" disabled>/);
    assert.match(host, /The captains are still picking\./);
    assert.ok(!host.includes('id="capA"'), 'no naming captains again while they pick');
    assert.deepEqual(focusClashes(host), []);
    // a pick pops into its team's list (none did on the first look)
    assert.ok(!host.includes('<li class="new">'));
    assert.equal(act(S, 'p2', { type: 'choose', id: 'p3' }), null);
    const after = draw(S, 'p4');
    assert.equal((after.match(/<li class="new">/g) || []).length, 1);
    assert.match(after, /<ul class="ppl" style="--age:-\d+ms">/, 'a redraw carries the animation on');
    assert.match(after, /<li class="new">\s*<i class="dot on" title="Online"><\/i>\s*<span class="who"><span class="pn">Sam/);
  });

  test('after a game, each team names the other team’s words, shown with the awards', () => {
    const S = started();
    playThrough(S);
    finish(S);
    S.teams.A.words = ['Moon', 'Star', 'Comet', 'Planet'];
    S.teams.B.notes = ['moon?', '', '', ''];
    let pat = draw(S, 'p2');
    assert.match(pat, /<form id="nameform" class="tx tA" autocomplete="off">/);
    assert.match(pat, /<input id="nm0" type="text" maxlength="30" data-keep value="moon\?"/, 'filled in from the notes');
    assert.match(pat, /data-act="nameskip">Skip and see their words/);
    assert.match(pat, /<h3>Coral<\/h3><p class="mute">[^]*?Still to name your words\./);
    assert.match(pat, /Their words show once your team has had a go at naming them\./);
    assert.ok(!pat.includes('MOON') && !pat.includes('Planet'), 'Coral’s words stay hidden from Cobalt');
    assert.deepEqual(focusClashes(pat), []);
    assert.equal(act(S, 'p2', { type: 'name', words: ['moons', 'nope', '', ''] }), null);
    pat = draw(S, 'p2');
    assert.ok(!pat.includes('id="nameform"'));
    assert.match(pat, /<h3>Cobalt named 1 of 4 <small>by you<\/small><\/h3><ul><li class="ok">moons <span class="mute">\(Moon\)<\/span><\/li><li class="bad">nope <span class="mute">\(Star\)<\/span><\/li>/);
    assert.match(pat, /Their words, revealed\./);
    const host = draw(S, 'h');
    assert.match(host, /<form id="nameform"/, 'Coral still has its go');
    assert.match(host, /Cobalt named 1 of 4 <small>by Pat<\/small>/);
    assert.match(host, /Your words <small>Coral\. Now revealed to everyone\./);
    addPlayer(S, 'w', 'Jo');
    const jo = draw(S, 'w');
    assert.match(jo, /<h3>Coral<\/h3><p class="mute">[^]*?Still to name Cobalt’s words\./);
    assert.ok(!jo.includes('id="nameform"'), 'nothing to name when watching');
    assert.equal(act(S, 'h', { type: 'name', skip: true }), null);
    assert.match(draw(S, 'w'), /<h3>Coral skipped <small>by Host<\/small><\/h3><p class="mute">They didn’t try to name Cobalt’s words\.<\/p>/);
  });

  test('after a game, the replay steps through each round, with who set each number', () => {
    const S = started();
    playThrough(S);
    finish(S);
    let pat = draw(S, 'p2');
    assert.match(pat, /<details class="replay" id="replay"><summary id="replaysum">Replay the game, round by round<\/summary>/);
    assert.match(pat, /data-act="replay" data-op="prev" disabled/);
    assert.match(pat, /<button class="rpr" data-act="replay" data-i="1" aria-pressed="true"/);
    assert.match(pat, /<button class="rpr hit" data-act="replay" data-i="2" aria-pressed="false"\s+aria-label="Round 2, an intercept or fumble"/);
    assert.match(pat, /<h3>Round 1<\/h3>/);
    assert.ok(!pat.includes('rpround turn'), 'nothing moves on a first look');
    const h1 = S.teams.B.history[0];
    const setter = h1.pickBy.dec[0] === 'p2' ? 'you' : S.players[h1.pickBy.dec[0]].name;
    assert.match(pat, new RegExp(`<span class="rpg ok">✓ Cobalt ${h1.code[0]} <small>${setter}</small></span>`));
    replayTo(look(S, 'p2'), state.local, { op: 'next' });
    pat = draw(S, 'p2');
    assert.match(pat, /<h3>Round 2<\/h3>/);
    assert.match(pat, /class="rpround turn" style="--age:-\d+ms"/);
    assert.match(pat, /After round 2:<\/span> <span class="st tB"><span class="sw"><\/span>Cobalt: 0 intercepts, 0 fumbles<\/span><span class="st tA"><span class="sw"><\/span>Coral: 1 intercept, 0 fumbles<\/span>/, 'yours first');
    const h2 = S.teams.A.history[1]; // Cobalt put Coral's first two clues on the wrong numbers
    const icp = S.players[h2.pickBy.icp[0]].name;
    assert.match(pat, new RegExp(`<span class="rpg bad">✗ Cobalt ${h2.intercept[0]} <small>${icp === 'Pat' ? 'you' : icp}</small></span>`));
    replayTo(look(S, 'p2'), state.local, { i: 99 });
    assert.equal(state.local.replay.r, 2, 'not a round of this game');
    replayTo(look(S, 'p2'), state.local, { op: 'prev' });
    replayTo(look(S, 'p2'), state.local, { op: 'prev' });
    assert.equal(state.local.replay.r, 1);
    state.local.replayOpen = S.gameNo; // what main.js notes when it's opened
    assert.match(draw(S, 'p2'), /<details class="replay" id="replay" open>/);
    assert.deepEqual(focusClashes(page()), []);
  });

  test('a round’s results are read out in full: both teams’ verdicts, and the reason', () => {
    const S = started();
    playThrough(S);
    const said = spokenResults(look(S, 'p2'));
    const code = (t) => S.teams[t].code.join(', ');
    assert.equal(said, `Round 1 results. Cobalt’s code was ${code('B')}, with clues by Pat. Cobalt decoded it. Cobalt couldn’t intercept in round 1. `
      + `Coral’s code was ${code('A')}, with clues by Host. Coral decoded it. Coral couldn’t intercept in round 1.`);
    draw(S, 'p2');
    // what render() announced: dom.js keeps one live region, which the stand-in for the page hands out for every new element
    assert.equal(globalThis.document.createElement('div').textContent, said, 'what render() announces');
    finish(S);
    assert.equal(spokenResults(look(S, 'h')), 'Coral wins! You won. Coral intercepted two codes.');
    assert.equal(spokenResults(look(S, 'p2')), 'Coral wins! You lost. Coral intercepted two codes.');
    assert.equal(spokenResults(look(started(), 'h')), '', 'other steps announce their heading');
  });

  test('a round lost to the clock is read out as the result card says it', () => {
    const S = started();
    S.settings.timer = 30;
    const now = Date.now();
    assert.equal(act(S, S.teams.A.enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] }, { now }), null);
    assert.ok(expire(S, now + 30000)); // Cobalt's encryptor wrote nothing
    const g = guesser(S, 'B');
    const [a, b, c] = S.teams.B.code; // a wrong guess: 1, 2, 3 would be right one time in 24
    [b, a, c].forEach((v, i) => assert.equal(act(S, g, { type: 'pick', k: 'decode', i, v }, { now: now + 31000 }), null));
    assert.equal(act(S, g, { type: 'lock' }, { now: now + 31000 }), null);
    assert.ok(expire(S, now + 61000)); // and Coral is locked in as it is: with nothing picked
    assert.equal(S.phase, 'reveal');
    const said = spokenResults(look(S, 'h'));
    assert.match(said, /Cobalt’s code was [\d, ]+, with clues by Pat\. No clues were sent in time\. One fumble\./);
    assert.match(said, /Time ran out\. Coral guessed blank, blank, blank\. One fumble\./);
  });
});

describe('Crosstalk screens: picking that ends on its own, focus, naming, being away, and what’s read out', () => {
  /** A waiting room of five on teams (the host, Sam and Jo on Coral; Pat and Alex on Cobalt), with Pat and Alex as captains. */
  function picking() {
    const S = newGame('ABCDE', 'h');
    for (const [id, name] of [['h', 'Host'], ['p2', 'Pat'], ['p3', 'Sam'], ['p4', 'Alex'], ['p5', 'Jo']]) addPlayer(S, id, name);
    assert.equal(act(S, 'h', { type: 'captains', a: 'p2', b: 'p4' }), null);
    return S;
  }

  test('when the last one waiting to be picked leaves, or a captain does, the picking is over on every screen', () => {
    const S = picking();
    assert.equal(act(S, 'p2', { type: 'choose', id: 'h' }), null);
    assert.equal(act(S, 'p4', { type: 'choose', id: 'p3' }), null);
    delete S.players.p5; // clicked Leave: the network code drops them, and sends new views with no action
    const host = draw(S, 'h');
    assert.ok(!host.includes('Captains are picking teams') && !host.includes('Nobody left to pick'));
    assert.match(host, /<button class="btn" data-act="start" >Start game/);
    const T = picking();
    assert.equal(act(T, 'p2', { type: 'choose', id: 'p3' }), null);
    delete T.players.p4; // Cobalt's captain leaves
    const h = draw(T, 'h');
    assert.ok(!h.includes('data-act="choose"'), 'the host isn’t asked to pick for a captain who has gone');
    assert.ok(!h.includes('Captains are picking teams'));
    assert.match(h, /<h2>Waiting room<\/h2>/);
  });

  test('keyboard focus never lands on a button that can’t be undone', () => {
    // the replay's › at the last round (or ‹ at the first) is turned off: focus goes to the round it shows
    assert.equal(focusAfter('#game button[data-act="replay"][data-op="next"]', false), '#game .rpnav [aria-pressed="true"]');
    assert.equal(focusAfter('#game button[data-act="replay"][data-op="prev"]', true), '#game .rpnav [aria-pressed="true"]');
    const S = started();
    playThrough(S);
    finish(S);
    const last = S.teams.A.history.at(-1).r;
    replayTo(look(S, 'p2'), state.local, { i: last });
    let html = draw(S, 'p2');
    assert.match(html, /data-act="replay" data-op="next" disabled/);
    assert.match(html, new RegExp(`<button class="rpr hit" data-act="replay" data-i="${last}" aria-pressed="true"`), 'the round it lands on');
    // a captain's pick, or naming the captains: the picking box, not "Stop picking"; once it's over, the choice of captains
    for (const key of ['#game button[data-act="choose"][data-id="p3"]', '#capgo', '#game button[data-act="captains"][data-op="stop"]']) {
      assert.equal(focusAfter(key, false), '#picking, #capA', key);
    }
    const P = picking();
    html = draw(P, 'h');
    assert.match(html, /<div class="picking tx tA" id="picking" tabindex="-1">/);
    // "I’m back" at the top goes with the reminder: focus goes to your own away button, which has an id of its own
    assert.equal(focusAfter('#imback', false), '#brb');
    const G = started();
    assert.equal(act(G, 'p3', { type: 'away', away: true }), null);
    html = draw(G, 'p3');
    assert.match(html, /id="imback" data-act="away" data-to="0"/);
    assert.match(html, /<button class="x" id="brb" data-act="away" data-to="0"/);
    assert.deepEqual(focusClashes(html), []);
  });

  test('the team’s naming lock-in asks “Sure?” first, as skipping does', () => {
    const S = started();
    playThrough(S);
    finish(S);
    let pat = draw(S, 'p2');
    assert.match(pat, /<button class="btn team" type="submit">Lock in our guesses<\/button>/);
    state.local.arm = { key: 'namelock', at: Date.now() }; // what main.js's confirmThen notes on the first press
    pat = draw(S, 'p2');
    assert.match(pat, /<button class="btn team" type="submit">Sure\? Lock in for Cobalt<\/button>/);
  });

  test('after a game the host can show a team’s words without waiting; a team that missed its go says why', () => {
    const S = started();
    playThrough(S);
    finish(S);
    let host = draw(S, 'h');
    assert.match(host, /<h3>Cobalt<\/h3><p class="mute">[^]*?Still to name your words\.<\/p><div class="actions"><button class="btn ghost sm" data-act="showwords" data-team="A" title="Cobalt misses its go at naming them">Show Coral’s words<\/button>/);
    assert.ok(!host.includes('data-team="B" title="Coral'), 'not for the host’s own team: its form has Skip');
    assert.ok(!draw(S, 'p2').includes('data-act="showwords"'), 'only the host');
    state.local.arm = { key: 'showwords:A', at: Date.now() };
    assert.match(draw(S, 'h'), />Sure\? Cobalt misses its go<\/button>/);
    assert.equal(act(S, 'h', { type: 'showwords', team: 'A' }), null);
    host = draw(S, 'h');
    assert.match(host, /<h3>Cobalt missed its go<\/h3><p class="mute">You showed your words without waiting for them\.<\/p>/);
    assert.match(draw(S, 'p2'), /<h3>Cobalt missed its go<\/h3><p class="mute">The host showed Coral’s words without waiting for them\.<\/p>/);
    // a team with nobody here misses its go by itself
    const T = started();
    playThrough(T);
    finish(T);
    for (const id of ['h', 'p3']) assert.equal(act(T, id, { type: 'away', away: true }), null);
    assert.match(draw(T, 'p2'), /<h3>Coral missed its go<\/h3><p class="mute">Nobody on Coral was here to name your words\.<\/p>/);
    addPlayer(T, 'w', 'Jo');
    assert.match(draw(T, 'w'), /Cobalt’s transmissions <small>Their words, revealed\.<\/small>/, 'Cobalt’s words are out, for everyone');
    assert.match(page(), /Coral’s transmissions <small>Every clue they’ve given, sorted by number\. Their words show once Cobalt has had a go/, 'Coral’s wait for Cobalt’s go');
  });

  test('the replay colours an intercept by what the line says, the same for everyone, as the results do', () => {
    const S = started();
    playThrough(S);
    finish(S);
    addPlayer(S, 'w', 'Jo');
    for (const who of ['h', 'p2', 'w']) {
      for (const key of Object.keys(state.local)) delete state.local[key];
      replayTo(look(S, who), state.local, { i: 2 }); // Coral intercepted Cobalt's code in round 2
      assert.match(draw(S, who), /<p class="ok">Coral intercepted it\.<\/p>/, who);
    }
  });

  test('anyone can be right back: watching, or waiting for a captain to pick them; and clear it again', () => {
    const S = newGame('ABCDE', 'h');
    for (const [id, name] of [['h', 'Host'], ['p2', 'Pat'], ['p3', 'Sam'], ['p4', 'Alex'], ['w', 'Lu']]) addPlayer(S, id, name);
    assert.equal(act(S, 'w', { type: 'team', team: null }), null);
    let lu = draw(S, 'w');
    assert.match(lu, /<button class="btn ghost sm" id="brb" data-act="away" data-to="1" title="Mark yourself as away: everyone sees you’ll be right back">Be right back<\/button>/);
    assert.equal(act(S, 'w', { type: 'away', away: true }), null);
    lu = draw(S, 'w');
    assert.match(lu, /You’re away: everyone sees an “away” badge by your name until you’re back\. Chatting brings you back too\./);
    assert.match(lu, /Lu \(you\) <small>away<\/small>/);
    // Sam says he'll be right back, then the captains start picking: he can still say he's back
    assert.equal(act(S, 'p3', { type: 'away', away: true }), null);
    assert.equal(act(S, 'h', { type: 'captains', a: 'h', b: 'p2' }), null);
    const sam = draw(S, 'p3');
    assert.match(sam, /You’re waiting to be picked\.<\/p><button class="btn ghost sm" data-act="watch">Watch instead<\/button><button class="btn ghost sm" id="brb" data-act="away" data-to="0"[^>]*>I’m back<\/button>/);
    assert.match(sam, /id="imback"/);
    assert.match(draw(S, 'h'), /data-act="choose" data-id="p3">Sam <small>away<\/small><\/button>/, 'the captain sees who’s away');
    assert.deepEqual(focusClashes(sam), []);
    assert.equal(act(S, 'p3', { type: 'away', away: false }), null);
    assert.ok(!draw(S, 'p3').includes('id="imback"'));
    // during a game, someone watching has it by their name in the list of players
    const G = started();
    addPlayer(G, 'w', 'Lu');
    assert.match(draw(G, 'w'), /<button class="x" id="brb" data-act="away" data-to="1"/);
  });

  test('back by acting: the reminder says what else brings you back, and the page says why it did', () => {
    const S = started();
    addPlayer(S, 'w', 'Lu'); // watching
    for (const id of ['p3', 'w']) assert.equal(act(S, id, { type: 'away', away: true }), null);
    assert.match(draw(S, 'w'), /until you’re back\. Chatting or guessing a code brings you back too\.<\/span>/);
    assert.match(draw(S, 'p3'), /until you’re back\. Picking a number, locking in, chatting or writing a clue brings you back too\.<\/span>/);
    // Lu sends a message: the host takes it that she's back, and her page tells her why, once
    const before = look(S, 'w');
    assert.equal(act(S, 'w', { type: 'chat', ch: 'all', text: 'back in 5' }), null);
    const after = look(S, 'w');
    assert.equal(backNote(before, after), 'You’re back: you sent a message. Still away? Tap “Be right back” again.');
    assert.equal(backNote(after, look(S, 'w')), null, 'only as it happens');
    assert.equal(backNote(null, after), null, 'not on a first look, after a reload');
    assert.ok(!draw(S, 'w').includes('id="imback"'), 'the reminder has gone');
    // tapping "I’m back" says nothing: she knows
    assert.equal(act(S, 'w', { type: 'away', away: true }), null);
    const away = look(S, 'w');
    assert.equal(act(S, 'w', { type: 'away', away: false }), null);
    assert.equal(backNote(away, look(S, 'w')), null);
    // the encryptor goes too (with Sam away, the clues stay theirs), and starts writing
    const enc = S.teams.A.enc;
    assert.equal(act(S, enc, { type: 'away', away: true }), null);
    let was = look(S, enc);
    assert.equal(act(S, enc, { type: 'progress', n: 1 }), null);
    assert.match(backNote(was, look(S, enc)), /^You’re back: you wrote a clue\. /);
    // and Sam picks a number once the clues are in
    for (const k of TEAMS) assert.equal(act(S, S.teams[k].enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] }), null);
    was = look(S, 'p3');
    assert.equal(act(S, 'p3', { type: 'pick', k: 'decode', i: 0, v: 1 }), null);
    assert.match(backNote(was, look(S, 'p3')), /^You’re back: you picked a number\. /);
    // the rules say so too
    assert.match(draw(S, 'p3'), /You won’t be picked to write clues until you’re back: tap “I’m back”, or just pick a number, lock in, name the other team’s words, send a message or write a clue\./);
  });

  test('in the tiebreak and after a game, the reminder says only what brings you back there', () => {
    const S = started();
    addPlayer(S, 'w', 'Lu'); // watching
    Object.assign(S, { phase: 'tiebreak', reason: 'That was the last of 8 rounds.' });
    for (const id of ['p3', 'w']) assert.equal(act(S, id, { type: 'away', away: true }), null);
    const too = (id) => /<div class="watchbar awaybar"><span>You’re away: [^<]*?([A-Z][^.<]*) brings you back too\.<\/span>/.exec(draw(S, id))?.[1];
    assert.equal(too('p3'), 'Locking in your team’s guesses or chatting');
    assert.equal(too('w'), 'Chatting', 'someone watching has no guesses to give here');
    // once the team has locked in, only chatting is left
    assert.equal(act(S, 'h', { type: 'tb', words: ['apple', '', '', ''] }), null);
    assert.equal(too('p3'), 'Chatting');
    // the guesses brought her back, and her page says so
    assert.equal(act(S, 'h', { type: 'tbunlock' }), null);
    let was = look(S, 'p3');
    assert.equal(act(S, 'p3', { type: 'tb', words: ['pear', '', '', ''] }), null);
    assert.equal(backNote(was, look(S, 'p3')), 'You’re back: you locked in your team’s guesses. Still away? Tap “Be right back” again.');
    // after a game, the team's go at naming the other team's words, while it has it
    const G = started();
    playThrough(G);
    finish(G);
    assert.equal(G.phase, 'over');
    for (const id of ['p3', 'p4']) assert.equal(act(G, id, { type: 'away', away: true }), null);
    const after = (id) => /<div class="watchbar awaybar"><span>You’re away: [^<]*?([A-Z][^.<]*) brings you back too\.<\/span>/.exec(draw(G, id))?.[1];
    assert.equal(after('p3'), 'Having your team’s go at naming their words, or chatting');
    assert.equal(act(G, 'h', { type: 'name', skip: true }), null);
    assert.equal(after('p3'), 'Chatting', 'Coral has had its go');
    was = look(G, 'p4');
    assert.equal(act(G, 'p4', { type: 'name', words: ['a', '', '', ''] }), null);
    assert.equal(backNote(was, look(G, 'p4')), 'You’re back: you took your team’s go at naming their words. Still away? Tap “Be right back” again.');
    // and in a round, locking in the answers
    const R = started();
    for (const k of TEAMS) assert.equal(act(R, R.teams[k].enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] }), null);
    R.teams.A.code.forEach((v, i) => assert.equal(act(R, 'p3', { type: 'pick', k: 'decode', i, v }), null));
    assert.equal(act(R, 'p3', { type: 'away', away: true }), null);
    was = look(R, 'p3');
    assert.equal(act(R, 'p3', { type: 'lock' }), null);
    assert.match(backNote(was, look(R, 'p3')), /^You’re back: you locked in\. /);
  });

  test('an encryptor deciding alone is told their teammates are away or offline', () => {
    const S = started();
    for (const k of TEAMS) assert.equal(act(S, S.teams[k].enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] }), null);
    const enc = S.teams.A.enc;
    assert.equal(act(S, guesser(S, 'A'), { type: 'away', away: true }), null);
    const html = draw(S, enc);
    assert.match(html, /Your teammates are all away or offline, so you decode and lock in for your team this round\./);
    assert.match(html, /Your teammates are away or offline, so lock in when you’re ready\./);
  });

  test('what’s read out: “Your pick” to the captain on turn, and after a game each team’s go and the words as they come out', () => {
    const P = picking();
    assert.equal(spokenNews(look(P, 'p2'), {}), 'Your pick, for Coral. Choose a player.');
    assert.equal(spokenNews(look(P, 'p4'), {}), 'Captains are picking teams.');
    draw(P, 'p2');
    assert.equal(globalThis.document.createElement('div').textContent, 'Your pick, for Coral. Choose a player.', 'what render() announces');
    const S = started();
    playThrough(S);
    finish(S);
    S.teams.A.words = ['Moon', 'Star', 'Comet', 'Planet'];
    const L = {};
    assert.equal(spokenNews(look(S, 'p2'), L), 'Coral wins! You lost. Coral intercepted two codes.');
    assert.equal(spokenNews(look(S, 'p2'), L), 'Coral wins! You lost. Coral intercepted two codes.', 'the same until something changes');
    assert.equal(act(S, 'p2', { type: 'name', words: ['moon', '', '', ''] }), null);
    assert.equal(spokenNews(look(S, 'p2'), L), 'Your team named 1 of Coral’s four words. Coral’s words are out: Moon, Star, Comet, Planet.');
    assert.equal(act(S, 'h', { type: 'name', skip: true }), null);
    assert.equal(spokenNews(look(S, 'p2'), L), 'Coral skipped naming your words.');
    // someone watching hears both teams' words as they come out
    addPlayer(S, 'w', 'Jo');
    const T = started();
    playThrough(T);
    finish(T);
    addPlayer(T, 'w', 'Jo');
    const W = {};
    spokenNews(look(T, 'w'), W);
    assert.equal(act(T, 'h', { type: 'showwords', team: 'A' }), null);
    assert.match(spokenNews(look(T, 'w'), W), /^Cobalt missed its go at naming Coral’s words\. Coral’s words are out: /);
  });
});

describe('Crosstalk screens: away by itself, who writes next, the rounds at the end, and the word packs', () => {
  /** A player's page goes out of sight `ago` ms back, as net.js marks it; the host notes when as it sends views. */
  const lookAway = (S, id, ago = 0) => {
    delete S.players[id].elsewhere;
    viewFor(S, 'h'); // the time starts afresh
    S.players[id].elsewhere = true;
    viewFor(S, 'h', Date.now() - ago);
  };
  /** One player's row in the lists of players, by name. */
  const row = (html, name) => html.split('<li').find((x) => x.includes(`>${name}</span>`)) || '';

  test('who writes next: a badge in the list of players for everyone, and a line for the team at the round’s results', () => {
    const S = started();
    addPlayer(S, 'w', 'Lu'); // watching
    S.players.p3.name = '<i>Sam</i>';
    for (const id of ['h', 'p2', 'w']) {
      const html = draw(S, id);
      assert.match(row(html, '&lt;i&gt;Sam&lt;/i&gt;'), /<em class="next" title="Next to write Coral’s clues: [^"]+">writes next<\/em>/, id);
      assert.match(row(html, 'Alex'), /<em class="next" title="Next to write Cobalt’s clues: [^"]+">writes next<\/em>/, id);
      assert.ok(!row(html, 'Host').includes('writes next'), 'this round’s encryptor isn’t next');
      assert.ok(!html.includes('<i>Sam</i>'), 'names are escaped');
    }
    playThrough(S);
    assert.match(draw(S, 'p3'), /<p class="nextup">Next round, you write your team’s clues\.<\/p>/);
    assert.match(draw(S, 'h'), /<p class="nextup">Next round, &lt;i&gt;Sam&lt;\/i&gt; writes your team’s clues\.<\/p>/);
    assert.match(draw(S, 'p2'), /<p class="nextup">Next round, Alex writes your team’s clues\.<\/p>/);
    assert.ok(!draw(S, 'w').includes('class="nextup"'), 'someone watching has the badges');
    // it skips anyone away
    assert.equal(act(S, 'p3', { type: 'away', away: true }), null);
    assert.match(draw(S, 'h'), /Next round, you write your team’s clues\./, 'nobody else on Coral is here');
  });

  test('who writes next switches by itself as a page out of sight is skipped, with no new view from the host', () => {
    const S = started();
    playThrough(S);
    lookAway(S, 'p3', AWAY_AFTER - 10000); // Sam, next for Coral, has 10 seconds to go
    let html = draw(S, 'h');
    assert.match(html, /<p class="nextup">Next round, Sam writes your team’s clues\.<\/p>/);
    assert.match(row(html, 'Sam'), /writes next/);
    state.viewAt -= 10000; // ten seconds on, and nothing new has come
    render();
    html = page();
    assert.match(html, /<p class="nextup">Next round, you write your team’s clues\.<\/p>/, 'nobody else on Coral is here');
    assert.ok(!row(html, 'Sam').includes('writes next'));
    assert.match(row(html, 'Host'), /writes next/);
    // a doctored view can't break the screen with it
    state.view = cleanView({ ...state.view, teams: { ...state.view.teams, A: { ...state.view.teams.A, nextLater: 5 } } });
    assert.doesNotThrow(render);
  });

  test('an encryptor left alone by a teammate the game marked away waits a little, and is told why', () => {
    const S = started();
    playThrough(S);
    lookAway(S, 'p4', AWAY_AFTER + 1000);
    for (const k of TEAMS) assert.equal(act(S, members(S, k)[0], { type: 'next' }), null);
    assert.equal(S.teams.B.enc, 'p2');
    for (const k of TEAMS) assert.equal(act(S, S.teams[k].enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] }), null);
    const html = draw(S, 'p2');
    assert.match(html, /Your teammates aren’t looking at the game\. If they’re not back in about 20 seconds, you can decode and lock in for your team\./);
    assert.ok(!html.includes('data-pick="decode"'), 'not yet');
  });

  test('an encryptor who looked away: teammates can nudge them, and after a couple of minutes take over', () => {
    const S = started();
    const enc = S.teams.A.enc, mate = guesser(S, 'A'), name = S.players[enc].name;
    lookAway(S, enc, 60000);
    let html = draw(S, mate);
    assert.match(html, /data-act="nudge" data-team="A">Nudge /, 'a nudge flashes their tab’s title');
    assert.ok(!html.includes('data-act="takeover"'), 'not yet');
    assert.ok(!html.includes('data-wait') && !html.includes('for a couple of minutes.</span>'), 'no countdown either: they may be back any moment');
    lookAway(S, enc, AWAY_AFTER + 1000);
    html = draw(S, mate);
    assert.match(html, new RegExp(`${name} hasn’t looked at the game for a couple of minutes\\.</span><button class="btn team tA" data-act="takeover">Take over as encryptor`));
    assert.match(html, /data-act="nudge" data-team="A">Nudge /, 'the nudge is still there');
    assert.ok(!draw(S, 'p2').includes('data-act="takeover"'), 'not for the other team');
    // a teammate who's away is told they can, once they're back
    assert.equal(act(S, mate, { type: 'away', away: true }), null);
    assert.match(draw(S, mate), new RegExp(`${name} hasn’t looked at the game for a couple of minutes, so once you’re back you can take over this round’s clues\\.`));
    assert.match(draw(S, mate), /Tap “I’m back” first, then you can take over as encryptor\./);
  });

  test('marked away by the game: everyone sees the badge, and looking again brings you back with a word why', () => {
    const S = started();
    playThrough(S);
    const mate = guesser(S, 'A');
    lookAway(S, mate, AWAY_AFTER + 1000);
    for (const k of TEAMS) assert.equal(act(S, members(S, k)[0], { type: 'next' }), null);
    assert.equal(S.round, 2);
    assert.equal(S.teams.A.enc, 'h', 'nobody else on Coral is here, so the host writes again');
    const name = S.players[mate].name;
    assert.match(row(draw(S, 'p2'), name), /<em class="look"[^>]*>💤<\/em><em class="away"[^>]*>away<\/em>/);
    const before = look(S, mate);
    delete S.players[mate].elsewhere; // the page is back in sight
    const after = look(S, mate);
    assert.equal(after.players[mate].away, false);
    assert.equal(backNote(before, after), 'Welcome back. This page was out of sight for a couple of minutes, so the game marked you as away until now.');
    assert.equal(backNote(after, look(S, mate)), null, 'once');
    assert.match(draw(S, mate), /If the game has been out of sight on your screen for a couple of minutes, you’re marked as away anyway when the next round starts/, 'the rules say so');
  });

  test('the end of a game shows its rounds in a strip: intercepts, fumbles and the best clue’s round, read out as a list', () => {
    const S = started();
    playThrough(S);
    finish(S); // Coral intercepted in rounds 2 and 3
    const V = look(S, 'p2');
    const trick = trickiestClue(V);
    const html = draw(S, 'p2');
    const strip = /<section class="strip">[^]*?<\/section>/.exec(html)?.[0] || '';
    assert.match(strip, /<h3>Round by round<\/h3>/);
    assert.match(strip, /<div class="srow" style="--n:3"><span><\/span><b class="rn( best)?">1<\/b><b class="rn( best)?">2<\/b><b class="rn( best)?">3<\/b>/);
    const lanes = /<span class="ln tA">Coral<\/span>(.*?)<span class="ln tB">Cobalt<\/span>(.*?)<\/div>/.exec(strip);
    const marks = (lane) => [...lane.matchAll(/<span class="cell[^"]*">(.*?)<\/span>/g)].map((m) => m[1].replace(/<i class="mk (\w)"><\/i>/g, '$1'));
    assert.deepEqual(marks(lanes[1]), ['q', 'i', 'i'], 'Coral’s intercepts, in rounds 2 and 3');
    assert.deepEqual(marks(lanes[2]), ['q', 'q', 'q']);
    assert.equal((strip.match(/class="rn best/g) || []).length, 1);
    assert.match(strip, new RegExp(`<b class="rn best">${trick.r}</b>`), 'the trickiest clue’s round, before anyone votes');
    assert.match(strip, /<span><i class="mk b"><\/i>Trickiest clue<\/span>/);
    assert.match(strip, /<div aria-hidden="true"><div class="srow"/, 'screen readers get the list instead');
    const said = [...strip.matchAll(/<li>(.*?)<\/li>/g)].map((m) => m[1]);
    assert.deepEqual(said.map((s) => s.replace(/ The trickiest clue came from this round\./, '')), [
      'Round 1: No intercepts or fumbles.', 'Round 2: Coral intercepted Cobalt’s code.', 'Round 3: Coral intercepted Cobalt’s code.']);
    assert.match(said[trick.r - 1], /The trickiest clue came from this round\.$/);
    assert.deepEqual(focusClashes(html), []);
    // a vote moves it, with a pop (fresh() in dom.js), but not on a first look
    assert.ok(!strip.includes('rn best new'));
    assert.equal(act(S, 'h', { type: 'vote', clue: 'B:1:0' }), null);
    const voted = draw(S, 'p2');
    assert.match(voted, /<b class="rn best new" style="--age:-\d+ms">1<\/b>/);
    assert.match(voted, /<li>Round 1: No intercepts or fumbles\. The best clue came from this round\.<\/li>/);
    for (const key of Object.keys(state.local)) delete state.local[key];
    assert.match(draw(S, 'p2'), /<b class="rn best">1<\/b>/, 'a first look');
    // the vote moving to the other team's clue from the same round leaves the pill where it is, so it doesn't pop
    for (const id of ['p2', 'p4']) assert.equal(act(S, id, { type: 'vote', clue: 'A:1:0' }), null);
    assert.equal(cardContent(look(S, 'p2')).best.t, 'A');
    assert.match(draw(S, 'p2'), /<b class="rn best">1<\/b>/);
    // a fumble and an intercept in the same round sit side by side; a long game goes on over more rows, six rounds at most to a row, so a
    // phone has room for both marks in a round
    S.teams.A.history[2] = { ...S.teams.A.history[2], decOk: false };
    for (let r = 4; r <= 7; r++) for (const t of TEAMS) S.teams[t].history.push({ ...S.teams[t].history[0], r });
    const rowsOf = (drawn) => [...drawn.matchAll(/<div class="srow" style="--n:(\d)">/g)].map((m) => +m[1]);
    assert.deepEqual(rowsOf(draw(S, 'h')), [4, 3], 'seven rounds');
    for (let r = 8; r <= 9; r++) for (const t of TEAMS) S.teams[t].history.push({ ...S.teams[t].history[0], r });
    S.teams.B.history[1] = { ...S.teams.B.history[1], decOk: false };
    const long = draw(S, 'h');
    assert.deepEqual(rowsOf(long), [5, 4]);
    assert.match(long, /<span class="cell tA">(<i class="mk i"><\/i><i class="mk f"><\/i>)<\/span>/);
    assert.match(long, /<li>Round 2: Coral intercepted Cobalt’s code, and Cobalt fumbled its own code\.<\/li>/);
    assert.match(long, /<li>Round 3: Coral intercepted Cobalt’s code and fumbled its own\.<\/li>/);
  });

  test('the waiting room offers every word pack, the newer ones too, with how many words and how hard', () => {
    const S = newGame('ABCDE', 'h');
    for (const [id, name] of [['h', 'Host'], ['p2', 'Pat'], ['p3', 'Sam'], ['p4', 'Alex']]) addPlayer(S, id, name);
    const host = draw(S, 'h');
    for (const [id, p] of Object.entries(PACKS)) {
      assert.match(host, new RegExp(`data-pack="${id}"( checked)?>${p.name.replace('&', '&amp;')} <small>${p.words.length}</small>\\s*<em class="lvl ${p.level}"`), id);
    }
    for (const id of ['house', 'sports', 'music', 'workshop']) assert.ok(host.includes(`data-pack="${id}"`), id);
    assert.equal(act(S, 'h', { type: 'settings', packs: ['house', 'workshop'] }), null);
    assert.match(draw(S, 'p2'), /<b>Words:<\/b> Around the house \(easy\), Workshop &amp; garden \(hard\) \(119 in all\)/);
    assert.deepEqual(focusClashes(host), []);
  });
});
