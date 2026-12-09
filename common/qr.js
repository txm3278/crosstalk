// QR codes for invite links, drawn as SVG. The encoding is Project Nayuki's
// QR Code generator (vendor/qrcodegen.js, MIT License).
import qrcodegen from './vendor/qrcodegen.js';
import { esc } from './dom.js';

/** The QR code for `text`, as rows of true (dark) and false (light) modules. Medium error correction. */
export function qrModules(text) {
  const q = qrcodegen.QrCode.encodeText(text, qrcodegen.QrCode.Ecc.MEDIUM);
  const range = [...Array(q.size).keys()];
  return range.map((y) => range.map((x) => q.getModule(x, y)));
}

/** The QR code for `text` as an SVG, dark on white, with the four-module quiet zone scanners need. */
export function qrSvg(text, label) {
  const rows = qrModules(text);
  const n = rows.length + 8;
  let d = '';
  rows.forEach((row, y) => row.forEach((dark, x) => dark && (d += `M${x + 4} ${y + 4}h1v1h-1z`)));
  return `<svg class="qr" viewBox="0 0 ${n} ${n}" role="img" aria-label="${esc(label)}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
