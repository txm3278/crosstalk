// Screen pieces every game page shares: toasts, the landing page's error line
// and Rejoin button, the room code in the address bar, room codes pasted as
// links, two-click confirms, the waiting room's invite box (copy, share, QR
// code), the waiting signal and the winners' confetti. Nothing here touches
// the network, so each game's ui.js can use it in Node tests.
import { esc } from './dom.js';
import { roomToOffer } from './storage.js';
import { qrSvg } from './qr.js';

/** @type {(s: string) => any} */
const $ = (s) => document.querySelector(s);

let toastTimer = null;
let escapeCloses = null; // the page whose Escape key closes toasts (set up once, with the first)
/**
 * Shows a short message for a few seconds: longer ones stay up longer, so there's time to read them.
 * On a phone it can cover the header (and its Leave button), so tapping it closes it at once, and so
 * does Escape. The × in its corner says so; it's only a picture of that (the whole message is the button),
 * so screen readers hear the message alone.
 */
export function toast(msg) {
  const t = $('#toast');
  const text = document.createElement('span');
  text.textContent = msg;
  const x = document.createElement('button');
  x.type = 'button';
  x.className = 'tx';
  x.tabIndex = -1;
  x.setAttribute('aria-hidden', 'true');
  x.textContent = '×';
  t.textContent = '';
  t.append(text, x);
  t.hidden = false;
  t.classList.remove('out');
  t.onclick = () => closeToast(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => closeToast(t), Math.max(3800, String(msg).length * 60));
  if (escapeCloses !== document) {
    escapeCloses = document;
    document.addEventListener('keydown', (e) => {
      const now = $('#toast');
      if (e.key === 'Escape' && now && !now.hidden && !now.classList.contains('out')) closeToast(now);
    });
  }
}

/** Fades the toast out (base.css), then hides it. */
function closeToast(t) {
  clearTimeout(toastTimer);
  t.classList.add('out');
  toastTimer = setTimeout(() => {
    t.hidden = true;
    t.classList.remove('out');
  }, 200);
}

/** Copies text to the clipboard, then says `done`, or `failed` if the browser won't allow it. */
export function copyText(text, done, failed = 'Your browser didn’t allow copying.') {
  try {
    navigator.clipboard.writeText(text).then(() => toast(done), () => toast(failed));
  } catch {
    toast(failed);
  }
}

/** Shows an error under the landing page's form, or hides it when `msg` is empty. */
export function showError(msg) {
  const e = $('#err');
  e.textContent = msg || '';
  e.hidden = !msg;
}

/** Puts the room code in the address bar (#CODE), so the address doubles as an invite link. */
export function setHash(code) {
  try {
    if (code) history.replaceState(null, '', '#' + code);
    else history.replaceState(null, '', location.pathname + location.search);
  } catch {
    // ignore
  }
}

/**
 * Shows the landing page's Rejoin button for the room this browser was in, if it was in the last 12
 * hours, and didn't go on from it to another game with everyone else.
 */
export function showRejoin(keys) {
  const last = roomToOffer(keys);
  const b = $('#rejoin');
  if (last) {
    b.textContent = `Rejoin room ${last.room} as ${last.name}`;
    b.hidden = false;
  } else b.hidden = true;
}

/** Whether the two-click button `key` had its first click in the last 3 seconds (see confirmThen in setup.js). */
export const armed = (arm, key) => !!arm && arm.key === key && Date.now() - arm.at < 3000;

/**
 * Whether a two-click button had its first click only a moment ago: a second click this soon is the
 * other half of a double click, not a yes to "Sure?", which needs reading first.
 */
export const justArmed = (arm) => !!arm && Date.now() - arm.at < CONFIRM_GAP;
const CONFIRM_GAP = 400; // ms

/**
 * The room code in text pasted into a code box: the five letters after # in an invite link (or anywhere
 * in a message with one), five letters on their own, or a code in capitals in a message ("Room code:
 * ABCDE"). '' if there isn't one.
 */
export function codeIn(text) {
  const s = String(text ?? '');
  const hash = s.lastIndexOf('#');
  if (hash >= 0) {
    const after = /^[A-Za-z]{5}/.exec(s.slice(hash + 1));
    if (after) return after[0].toUpperCase();
  }
  const letters = s.replace(/[^A-Za-z]/g, '');
  if (letters.length === 5) return letters.toUpperCase();
  return s.match(/(?:^|[^A-Za-z])([A-Z]{5})(?![A-Za-z])/g)?.at(-1)?.slice(-5) || '';
}

/**
 * Lets a room-code box take an invite link pasted into it (its maxlength would cut the link to "https"):
 * the code from it goes in the box instead, then `then` runs. Anything else pastes as usual.
 * @param {HTMLInputElement | null} input @param {() => void} [then]
 */
export function takePastedCodes(input, then = () => {}) {
  input?.addEventListener('paste', (e) => {
    const code = codeIn(e.clipboardData?.getData('text'));
    if (!code) return;
    e.preventDefault();
    input.value = code;
    then();
  });
}

/** The invite link for a room: this page with the room code after #. */
export const inviteLink = (room) => `${location.origin}${location.pathname}#${room}`;

/** Whether this device has a share sheet (most phones, some desktop browsers). */
export const canShare = () => typeof navigator !== 'undefined' && typeof navigator.share === 'function';

/** Whether this browser can put a picture on the clipboard, to paste into a chat such as Discord. */
export const canCopyPicture = () => typeof navigator !== 'undefined' && typeof navigator.clipboard?.write === 'function' && typeof ClipboardItem === 'function';

/**
 * Puts a PNG picture on the clipboard. `file` is the picture or a promise of it. The clipboard is
 * asked at once, still inside the tap, with the picture to follow, since Safari refuses a request
 * made after waiting on anything. A browser that won't take a picture still to come gets it once
 * it's ready. Rejects if the browser won't copy it.
 * @param {Blob | Promise<Blob>} file
 */
export async function copyPicture(file) {
  const png = Promise.resolve(file).then((f) => (f.type === 'image/png' ? f : new Blob([f], { type: 'image/png' })));
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
  } catch (e) {
    if (e?.name === 'NotAllowedError') throw e;
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': await png })]);
  }
}

/**
 * The signal shown while waiting on someone: four pulsing bars. Each rebuild
 * of the screen makes new bars, so they start a little way into the pulse,
 * in step with the clock, and carry on smoothly instead of starting over.
 */
export const signal = () =>
  `<span class="sig" aria-hidden="true" style="--sigt:-${Date.now() % 1200}ms"><i></i><i></i><i></i><i></i></span>`;

const CONFETTI_COLORS = ['#ffcf3f', '#ff5a44', '#3b63ff', '#2fbf6b', '#f0364d', '#f6f1ff'];
/**
 * A burst of confetti for a winners' banner: put it inside the .banner. It
 * plays once, while the panel is arriving (base.css), and is the same on
 * every rebuild so it doesn't jump about.
 */
export function confetti() {
  const bits = Array.from({ length: 22 }, (_, i) => {
    const x = (i * 37) % 100; // spread across the banner
    const dx = ((i * 53) % 120) - 60;
    const dy = 140 + ((i * 29) % 120);
    return `<i style="--x:${x}%;--dx:${dx}px;--dy:${dy}px;--r:${(i * 97) % 540 - 270}deg;--d:${(i % 6) * 0.04}s;--c:${CONFETTI_COLORS[i % CONFETTI_COLORS.length]}"></i>`;
  });
  return `<span class="confetti" aria-hidden="true">${bits.join('')}</span>`;
}

/** The waiting room's invite box: the room code; Copy, and Share where the device has a share sheet; and a QR code to scan. */
export function inviteBox(room, showQr) {
  const qr = showQr
    ? `<div class="qrwrap">${qrSvg(inviteLink(room), `QR code for the invite link to room ${room}`)}<small>Point a phone’s camera at this to join.</small></div>`
    : '';
  return `<div class="codebox"><span>Room code</span><b>${esc(room)}</b>
    <div class="invite"><button class="btn sm" data-act="copy">Copy invite link</button>${canShare() ? '<button class="btn sm" data-act="share">Share</button>' : ''}<button class="btn sm" data-act="qr" aria-expanded="${!!showQr}">${showQr ? 'Hide QR code' : 'QR code'}</button></div>${qr}</div>`;
}
