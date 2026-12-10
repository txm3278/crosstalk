// Tests for what's drawn over a game, outside #game (common/overlays.js): the heads-up before the
// room moves, reactions floating up, the symbol picker, the dock between games; and toasts closing on a
// tap (page.js).
// They run on a small stand-in for the page (common/testing/fake-dom.js).
import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, event } from '../testing/fake-dom.js';
import {
  showHeadsUp, hideHeadsUp, headsUpShown, floatReaction, FLOATS_MAX, FLOAT_MS, openMarkPicker, closeMarkPicker, markPickerOpen,
  showDock, hideDock, dockShown,
} from '../overlays.js';
import { toast } from '../page.js';
import { MARKS, MARK_COLUMNS } from '../profile.js';

const tick = (ms) => {
  for (let i = 0; i < ms; i++) mock.timers.tick(1);
};

let doc;
beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
  doc = installDom();
});
afterEach(() => {
  hideHeadsUp();
  closeMarkPicker();
  hideDock();
  mock.timers.reset();
});

/** Whether anything was ever set as HTML in the page: everything here is built from text. */
const noHtml = () => doc.body.querySelectorAll('div').concat(doc.body.querySelectorAll('span')).every((x) => !Object.hasOwn(x, 'innerHTML'));

describe('the heads-up before the room moves', () => {
  const show = (over = {}) => {
    const pressed = [];
    showHeadsUp({
      text: 'Ana is taking everyone to Outrank', then: (n) => (n ? `Going in ${n}` : 'Going…'), until: Date.now() + 6000,
      button: 'Stay here', onButton: () => pressed.push(1), ...over,
    });
    return pressed;
  };

  test('it says where the room is going, to screen readers at once, and counts down', () => {
    show();
    const bar = doc.body.firstElementChild;
    assert.ok(bar.classList.contains('headsup'));
    const msg = bar.querySelector('[role=alert]');
    assert.equal(msg.textContent, 'Ana is taking everyone to Outrank');
    const sub = bar.querySelector('.hu-sub');
    assert.equal(sub.getAttribute('aria-hidden'), 'true', 'the number ticking down isn’t read out every second');
    assert.equal(sub.textContent, 'Going in 6');
    tick(2000);
    assert.equal(sub.textContent, 'Going in 4');
    tick(4000);
    assert.equal(sub.textContent, 'Going…');
    assert.equal(bar.querySelector('.hu-time').style.animationDuration, '6000ms');
    assert.ok(noHtml());
  });

  test('its button does what it says, and showing it again changes what it says without starting over', () => {
    const pressed = show();
    const bar = doc.body.firstElementChild;
    bar.querySelector('button').click();
    assert.equal(pressed.length, 1);
    tick(1000);
    show({ text: 'You’re staying here.', button: 'Come along', until: Date.now() + 5000 });
    assert.equal(doc.body.firstElementChild, bar, 'the same bar');
    assert.equal(bar.querySelector('[role=alert]').textContent, 'You’re staying here.');
    assert.equal(bar.querySelector('button').textContent, 'Come along');
    hideHeadsUp();
    assert.equal(headsUpShown(), false);
    assert.equal(bar.parentNode, null);
  });

  test('while it’s up, reactions floating up rise from above it (base.css), not behind it', () => {
    show();
    assert.ok(doc.body.classList.contains('huup'));
    hideHeadsUp();
    assert.equal(doc.body.classList.contains('huup'), false);
  });

  test('keys pressed in it stay in it, so a game’s own keys don’t act behind it', () => {
    show();
    const heard = [];
    doc.addEventListener('keydown', (e) => heard.push(e.key));
    doc.body.firstElementChild.querySelector('button').dispatchEvent(event('keydown', { key: 'Enter' }));
    assert.deepEqual(heard, []);
  });
});

describe('reactions floating up', () => {
  test('one floats up with who sent it, as text, hidden from screen readers (setup.js tells them), and goes', () => {
    floatReaction('👏', '<img src=x onerror=alert(1)>');
    const layer = doc.body.querySelector('.floats');
    assert.equal(layer.getAttribute('aria-hidden'), 'true');
    const [f] = layer.children;
    assert.equal(f.querySelector('.fe').textContent, '👏');
    assert.equal(f.querySelector('.fw').textContent, '<img src=x onerror=alert(1)>');
    assert.ok(noHtml());
    tick(FLOAT_MS);
    assert.equal(layer.children.length, 0);
  });

  test('several at once stack, newest last, and too many at once lets the oldest go early', () => {
    for (let i = 0; i < FLOATS_MAX + 2; i++) {
      floatReaction('😂', `P${i}`);
      tick(100);
    }
    const names = doc.body.querySelector('.floats').children.map((f) => f.querySelector('.fw').textContent);
    assert.equal(names.length, FLOATS_MAX);
    assert.equal(names.at(-1), `P${FLOATS_MAX + 1}`);
    assert.equal(names[0], 'P2');
    assert.equal(doc.body.querySelectorAll('.floats').length, 1, 'one layer for all of them');
  });
});

describe('the symbol picker', () => {
  /** The game's button by your own name, as myMarkButton() draws it. */
  const myButton = () => {
    const b = doc.createElement('button');
    b.id = 'mymark';
    doc.body.append(b);
    return b;
  };
  const symbols = () => doc.body.querySelectorAll('[data-mark]');

  test('it opens over the page with your symbol marked, and focus on it', () => {
    myButton();
    openMarkPicker({ current: '🦉', onPick() {} });
    assert.equal(markPickerOpen(), true);
    const dlg = doc.body.querySelector('dialog');
    assert.equal(doc.getElementById(dlg.getAttribute('aria-labelledby')).textContent, 'Your symbol');
    assert.equal(symbols().length, MARKS.length);
    assert.deepEqual(symbols().filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent), ['🦉']);
    assert.ok(symbols().every((b) => b.getAttribute('aria-label')), 'each has a name for screen readers');
    assert.equal(doc.activeElement.textContent, '🦉');
    assert.equal(dlg.parentNode, doc.body, 'outside the game, so its rebuilds leave it open');
  });

  test('the arrow keys move around the grid, staying put at its edges, and keys don’t reach the game', () => {
    openMarkPicker({ current: '', onPick() {} });
    const heard = [];
    doc.addEventListener('keydown', (e) => heard.push(e.key));
    const press = (key) => doc.activeElement.dispatchEvent(event('keydown', { key }));
    const at = () => symbols().indexOf(doc.activeElement);
    assert.equal(at(), 0);
    press('ArrowRight');
    assert.equal(at(), 1);
    press('ArrowDown');
    assert.equal(at(), 1 + MARK_COLUMNS, 'down a row');
    press('ArrowUp');
    press('ArrowUp');
    assert.equal(at(), 1, 'the top row stays put going up');
    press('End');
    assert.equal(at(), MARKS.length - 1);
    press('ArrowRight');
    assert.equal(at(), MARKS.length - 1);
    press('Home');
    assert.equal(at(), 0);
    press('1');
    assert.deepEqual(heard, []);
  });

  test('picking one passes it on, closes, and puts focus back on the button, even one the game redrew', () => {
    const old = myButton();
    const picked = [];
    openMarkPicker({ current: '🦉', onPick: (m) => picked.push(m) });
    old.remove();
    const redrawn = myButton();
    symbols().find((b) => b.textContent === '🦊').click();
    assert.deepEqual(picked, ['🦊']);
    assert.equal(markPickerOpen(), false);
    assert.equal(doc.activeElement, redrawn);
    openMarkPicker({ current: '🦊', onPick: (m) => picked.push(m) });
    doc.body.querySelector('dialog').querySelector('button.ghost').click(); // No symbol
    assert.deepEqual(picked, ['🦊', '']);
    assert.equal(doc.body.querySelectorAll('dialog').length, 1, 'built once');
  });

  test('focus goes back to your button as it closes, even in a browser that says close late, or not at all', () => {
    const mine = myButton();
    openMarkPicker({ current: '', onPick() {} });
    const dlg = doc.body.querySelector('dialog');
    dlg.close = function () {
      this.open = false; // and no 'close' event
    };
    symbols()[0].click();
    assert.equal(doc.activeElement, mine);
  });

  test('Close, or a click outside the box, closes it with no change', () => {
    myButton();
    const picked = [];
    openMarkPicker({ current: '', onPick: (m) => picked.push(m) });
    const dlg = doc.body.querySelector('dialog');
    dlg.querySelector('.markbox').click(); // inside the box: stays open
    assert.equal(markPickerOpen(), true);
    dlg.click(); // the dialog itself: around the box
    assert.equal(markPickerOpen(), false);
    openMarkPicker({ current: '', onPick: (m) => picked.push(m) });
    dlg.querySelectorAll('button').find((b) => b.textContent === 'Close').click();
    assert.equal(markPickerOpen(), false);
    assert.deepEqual(picked, []);
    assert.equal(doc.activeElement.id, 'mymark');
  });
});

describe('the dock between games', () => {
  /** The dock as setup.js shows it on a result: a vote with these counts, the player's own pressed. */
  const model = (counts = {}, mine = '', order = ['outrank/', 'crosstalk/', 'whereabouts/']) => ({
    vote: {
      options: order.map((game) => ({ game, label: game === 'outrank/' ? 'Same again' : game.slice(0, -1), count: counts[game] || 0, mine: mine === game })),
      open: true,
    },
    standings: true,
    notify: { on: false },
    onVote() {}, onVoteOpen() {}, onStandings() {}, onNotify() {},
  });
  const voteFor = (game) => doc.body.querySelector(`.dock [data-vote="${game}"]`);
  /** What screen readers have been told, in the log region (dom.js). */
  const heard = () => doc.body.querySelectorAll('[role=log] p').map((p) => p.textContent);

  test('a vote button keeps keyboard focus as the votes come in, and when the games’ order changes', () => {
    showDock(model());
    voteFor('crosstalk/').focus();
    showDock(model({ 'crosstalk/': 1 }, 'crosstalk/'));
    showDock(model({ 'crosstalk/': 2, 'outrank/': 1 }, 'crosstalk/'));
    assert.equal(doc.activeElement, voteFor('crosstalk/'));
    assert.equal(voteFor('crosstalk/').getAttribute('aria-label'), 'crosstalk: 2 votes');
    showDock(model({}, '', ['crosstalk/', 'outrank/', 'whereabouts/']));
    assert.deepEqual(doc.body.querySelectorAll('.dock [data-vote]').map((b) => b.getAttribute('data-vote')), ['crosstalk/', 'outrank/', 'whereabouts/']);
    assert.equal(doc.activeElement, voteFor('crosstalk/'), 'moved, and its focus put back');
  });

  test('screen readers hear the dock come up, once, apart from the game’s own heading', () => {
    showDock(model());
    showDock(model({ 'outrank/': 1 }));
    assert.deepEqual(heard(), ['What next? Vote for the next game, at the foot of the screen.']);
    hideDock();
    showDock({ ...model(), vote: null, standings: true, notify: { on: false } });
    assert.equal(heard().at(-1), 'At the foot of the screen: tonight’s standings and notifications on your turn.');
    assert.ok(dockShown());
  });

  test('the switch for notifications is named in full for screen readers, though a phone shows it shorter', () => {
    showDock(model());
    const b = doc.body.querySelector('.dock [data-dock=notify]');
    assert.equal(b.getAttribute('aria-label'), 'Notify me on my turn');
    assert.equal(b.querySelector('.dk-long').textContent, ' on my turn', 'the part base.css leaves out on a narrow screen');
  });
});

describe('toasts', () => {
  const toastBox = () => {
    const t = doc.createElement('div');
    t.id = 'toast';
    t.hidden = true;
    doc.body.append(t);
    return t;
  };

  test('one says it can be closed, which a tap or Escape does; screen readers hear the message alone', () => {
    const t = toastBox();
    toast('<b>Ana</b> is hosting the game now.');
    assert.equal(t.querySelector('span').textContent, '<b>Ana</b> is hosting the game now.');
    const x = t.querySelector('button');
    assert.equal(x.textContent, '×');
    assert.equal(x.getAttribute('aria-hidden'), 'true');
    x.click(); // the whole message is the button: the × only shows it
    tick(250);
    assert.equal(t.hidden, true);
    toast('Again');
    toast('And again'); // one way to close it, however many there have been
    doc.body.dispatchEvent(event('keydown', { key: 'Enter' }));
    tick(250);
    assert.equal(t.hidden, false);
    doc.body.dispatchEvent(event('keydown', { key: 'Escape' }));
    tick(250);
    assert.equal(t.hidden, true);
    assert.equal(t.querySelectorAll('span').length, 1, 'one message at a time');
  });

  test('a tap closes one at once; otherwise it goes by itself', () => {
    const t = toastBox();
    toast('Ana is hosting the game now.');
    assert.equal(t.hidden, false);
    t.onclick();
    tick(250);
    assert.equal(t.hidden, true);
    toast('Again');
    tick(3000);
    assert.equal(t.hidden, false, 'a tap’s timer doesn’t cut the next one short');
    tick(1100);
    assert.equal(t.hidden, true);
  });
});
