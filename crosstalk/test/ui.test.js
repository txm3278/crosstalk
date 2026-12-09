// Tests that draw Crosstalk's screens (ui.js) in Node, with a stand-in for the page.
// They check what each player is shown, and that nothing from a player becomes markup. Run with: node --test
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { page } from '../../common/testing/dom-stub.js';
import { newGame, addPlayer, act, viewFor, members, shiftClock, TEAMS } from '../js/rules.js';
import { state, render, cleanView } from '../js/ui.js';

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
});

