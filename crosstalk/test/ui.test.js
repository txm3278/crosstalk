// Tests that draw Crosstalk's screens (ui.js) in Node, with a stand-in for the page.
// They check what each player is shown, and that nothing from a player becomes markup. Run with: node --test
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { page } from '../../common/testing/dom-stub.js';
import { newGame, addPlayer, act, viewFor, members, shiftClock, TEAMS } from '../js/rules.js';
import { state, render, cleanView, recapText, pageTitle } from '../js/ui.js';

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

  test('at the end, the game recap lists each team’s words with their clues, ready to copy', () => {
    const S = started();
    playThrough(S);
    Object.assign(S, { phase: 'over', winner: 'A', reason: 'Coral intercepted two codes.' });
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
    assert.ok(html.includes('<details class="recap">'));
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
    assert.ok(!draw(S, 'h').includes('data-act="copylist"'));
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

  test('the lock button says how many numbers are still to pick', () => {
    const S = started();
    for (const k of TEAMS) assert.equal(act(S, S.teams[k].enc, { type: 'clues', clues: ['zqa', 'zqb', 'zqc'] }), null);
    const g = guesser(S, 'A');
    assert.match(draw(S, g), /data-act="lock" disabled>Pick 3 more to lock in</);
    assert.equal(act(S, g, { type: 'pick', k: 'decode', i: 0, v: S.teams.A.code[0] }), null);
    assert.match(draw(S, g), /data-act="lock" disabled>Pick 2 more to lock in</);
    S.teams.A.code.forEach((v, i) => act(S, g, { type: 'pick', k: 'decode', i, v }));
    assert.match(draw(S, g), /data-act="lock">Lock in our answers</);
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
