// Screen pieces every game page shares: toasts, the landing page's error line
// and Rejoin button, the room code in the address bar, two-click confirms,
// and the waiting room's invite box (copy, share, QR code). Nothing here
// touches the network, so each game's ui.js can use it in Node tests.
import { esc } from './dom.js';
import { recentRoom } from './storage.js';
import { qrSvg } from './qr.js';

/** @type {(s: string) => any} */
const $ = (s) => document.querySelector(s);

let toastTimer = null;
/** Shows a short message at the bottom of the screen for a few seconds. */
export function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    t.hidden = true;
  }, 3800);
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

/** Shows the landing page's Rejoin button for the room this browser was in, if it was in the last 12 hours. */
export function showRejoin(keys) {
  const last = recentRoom(keys);
  const b = $('#rejoin');
  if (last) {
    b.textContent = `Rejoin room ${last.room} as ${last.name}`;
    b.hidden = false;
  } else b.hidden = true;
}

/** Whether the two-click button `key` had its first click in the last 3 seconds (see confirmThen in setup.js). */
export const armed = (arm, key) => !!arm && arm.key === key && Date.now() - arm.at < 3000;

/** The invite link for a room: this page with the room code after #. */
export const inviteLink = (room) => `${location.origin}${location.pathname}#${room}`;

/** Whether this device has a share sheet (most phones, some desktop browsers). */
export const canShare = () => typeof navigator !== 'undefined' && typeof navigator.share === 'function';

/** The waiting room's invite box: the room code; Copy, and Share where the device has a share sheet; and a QR code to scan. */
export function inviteBox(room, showQr) {
  const qr = showQr
    ? `<div class="qrwrap">${qrSvg(inviteLink(room), `QR code for the invite link to room ${room}`)}<small>Point a phone’s camera at this to join.</small></div>`
    : '';
  return `<div class="codebox"><span>Room code</span><b>${esc(room)}</b>
    <div class="invite"><button class="btn sm" data-act="copy">Copy invite link</button>${canShare() ? '<button class="btn sm" data-act="share">Share</button>' : ''}<button class="btn sm" data-act="qr" aria-expanded="${!!showQr}">${showQr ? 'Hide QR code' : 'QR code'}</button></div>${qr}</div>`;
}
