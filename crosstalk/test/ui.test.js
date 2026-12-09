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
});
