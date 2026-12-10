// A picture of tonight's standings, to save or post in a group chat, from the standings window (setup.js).
// standingsPicture() works out where everything goes, as a list of shapes and lines of text, without the
// page, so the tests can check it in Node; drawPicture() paints that list on a canvas, and makePicture()
// and sharePicture() turn it into a file and share or save it, in the browser. Crosstalk's picture of a
// finished game (crosstalk/js/card.js) is made the same way.
/** @import { StandingsTable } from './night.js' */

export const PICTURE_WIDTH = 1080;
const PAD = 64; // around the edge
const GAP = 28; // between the blocks
const INSET = 30; // inside a block
const ROW = 58; // from one row of a table to the next
const PLACE_W = 60; // the place, before each name
const NUMBER_W = 116; // each column of numbers
export const FIRST_ROWS = 16; // the most rows of the first table drawn; the rest are "and 4 more"
export const GAME_ROWS = 6; // … and of each game's own table

// The site's colours (base.css), on the night-time background, which reads well in any chat app.
export const PICTURE_COLORS = { bg: '#141019', panel: '#1e1828', ink: '#f6f1ff', mute: '#aba1bd', sun: '#ffcf3f', dark: '#1b1526' };

const DISPLAY = '"Saira Stencil One", Impact, "Arial Narrow Bold", sans-serif';
const BODY = '"Instrument Sans", system-ui, -apple-system, "Segoe UI", sans-serif';
export const PICTURE_FONTS = {
  brand: `400 56px ${DISPLAY}`,
  headline: `400 84px ${DISPLAY}`,
  title: `400 44px ${DISPLAY}`,
  body: `500 30px ${BODY}`,
  pair: `700 30px ${BODY}`,
  name: `700 32px ${BODY}`,
  number: `600 32px ${BODY}`,
  small: `600 26px ${BODY}`,
};
/** The size of a font in px, from its description. */
const px = (font) => +/(\d+)px/.exec(font)[1];
/** The distance from one line of text to the next. */
const lineHeight = (font) => Math.round(px(font) * 1.3);

/**
 * `text` cut short with an ellipsis, if it's wider than `max` in `font`. `measure(text, font)` is its width in px.
 * @param {(text: string, font: string) => number} measure
 */
export function fitText(text, font, max, measure) {
  if (measure(text, font) <= max) return text;
  const chars = [...text];
  while (chars.length && measure(chars.join('').trimEnd() + '…', font) > max) chars.pop();
  return chars.join('').trimEnd() + '…';
}

/**
 * `font` made smaller, down to `least` px, until `text` fits in `max`, so a long name stays whole as far as it can.
 * @param {(text: string, font: string) => number} measure
 */
function shrinkFont(text, font, max, measure, least) {
  let n = px(font);
  let f = font;
  while (n > least && measure(text, f) > max) f = font.replace(/\d+px/, `${--n}px`);
  return f;
}

/**
 * `text` broken into lines no wider than `max`, at most `most` of them (the last cut short if it must be).
 * @param {(text: string, font: string) => number} measure
 */
function wrapText(text, font, max, measure, most) {
  const lines = [];
  let line = '';
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (measure(next, font) <= max || !line) line = next;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  if (lines.length > most) {
    lines.length = most;
    lines[most - 1] += ' …';
  }
  return lines.map((l) => fitText(l, font, max, measure));
}

/**
 * @typedef {{ type: 'rect', x: number, y: number, w: number, h: number, r: number, fill: string }} RectOp
 * @typedef {{ type: 'text', text: string, x: number, y: number, max: number, font: string, fill: string, align: 'left' | 'right' | 'center' }} TextOp
 *   (y is the text's baseline; max is the width it was fitted to)
 * @typedef {{ width: number, height: number, ops: (RectOp | TextOp)[] }} PictureLayout
 * @typedef {{ date: string, line: string, pair?: string, tables: StandingsTable[] }} StandingsPlan what the picture
 *   shows: the day ("Wed 9 Dec"), the night's games in a line, the best pair in a line (pairLine in night.js) or ''
 *   for none, and the tables (standingsTables in night.js)
 */

/**
 * Where everything in the picture of tonight's standings goes, from top to bottom: the site's name and the
 * day, the heading, the night's games and the best pair (in yellow), a block for each table (the night as a
 * whole first, then each game's own: a place, a name and the numbers on each row, whoever leads picked out in
 * yellow), and where to play. Long tables stop at FIRST_ROWS or GAME_ROWS rows, with how many more. The
 * height follows from what's on it.
 * @param {StandingsPlan} p @param {(text: string, font: string) => number} measure the width of a text in a font, in px
 * @returns {PictureLayout}
 */
export function standingsPicture(p, measure) {
  const C = PICTURE_COLORS, F = PICTURE_FONTS;
  /** @type {(RectOp | TextOp)[]} */
  const ops = [];
  const inner = PICTURE_WIDTH - 2 * PAD;
  const rect = (x, y, w, h, r, fill) => ops.push({ type: 'rect', x, y, w, h, r, fill });
  const text = (s, x, y, max, font, fill, align = /** @type {'left' | 'right' | 'center'} */ ('left')) =>
    ops.push({ type: 'text', text: fitText(String(s), font, max, measure), x, y, max, font, fill, align });
  /** Lines of wrapped text from y (the top of the first line); returns the y below them. */
  const lines = (s, x, y, max, font, fill, most) => {
    for (const l of wrapText(s, font, max, measure, most)) {
      y += lineHeight(font);
      text(l, x, y - Math.round(lineHeight(font) * 0.25), max, font, fill);
    }
    return y;
  };

  // the site's name, as on its home page, and the day
  let y = PAD;
  const first = measure('GAME ', F.brand);
  text('GAME', PAD, y + px(F.brand), first, F.brand, C.ink);
  text('NIGHT', PAD + first, y + px(F.brand), measure('NIGHT', F.brand) + 1, F.brand, C.sun);
  const brandEnd = PAD + first + measure('NIGHT', F.brand) + 24;
  text(p.date, PICTURE_WIDTH - PAD, y + px(F.brand) - 6, PICTURE_WIDTH - PAD - brandEnd, F.small, C.mute, 'right');
  y += px(F.brand) + GAP + px(F.headline);
  text('Tonight’s standings', PAD, y, inner, F.headline, C.ink);
  y = lines(p.line, PAD, y + 8, inner, F.body, C.mute, 2);
  // the best pair whole, on as many lines as it takes: tied pairs cut off with "…" would leave some out, and
  // the line is never long (pairLine names at most PAIRS_SHOWN pairs, then how many more)
  if (p.pair) y = lines(p.pair, PAD, y + 4, inner, F.pair, C.sun, Infinity);
  y += GAP;

  p.tables.forEach((t, i) => {
    const top = y;
    const at = ops.length;
    const x0 = PAD + INSET, w = inner - 2 * INSET, right = x0 + w;
    let ty = top + INSET;
    if (t.title) {
      ty += px(F.title);
      const lineW = t.line ? measure(t.line, F.small) + 24 : 0;
      text(t.title, x0, ty, w - lineW, F.title, C.ink);
      if (t.line) text(t.line, right, ty, lineW, F.small, C.mute, 'right');
      ty += 18;
    }
    // the columns: the place, the name, then the numbers, each right-aligned in its own width
    const numbersLeft = right - t.head.length * NUMBER_W;
    const nameX = x0 + PLACE_W, nameW = numbersLeft - nameX - 16;
    const colRight = (j) => numbersLeft + (j + 1) * NUMBER_W;
    ty += px(F.small);
    text('Player', nameX, ty, nameW, F.small, C.mute);
    t.head.forEach((h, j) => text(h, colRight(j), ty, NUMBER_W - 12, F.small, C.mute, 'right'));
    ty += 16;
    const shown = t.rows.slice(0, i === 0 ? FIRST_ROWS : GAME_ROWS);
    for (const r of shown) {
      // whoever leads (with a win to their name) picked out, as the winners are in a game
      const lead = r.place === 1 && r.cells[0] > 0;
      const h = ROW - 8;
      if (lead) rect(x0 - 14, ty, w + 28, h, 14, C.sun);
      const base = ty + h / 2 + px(F.name) * 0.36;
      const ink = lead ? C.dark : C.ink;
      text(String(r.place), x0 + 4, base, PLACE_W - 12, F.number, lead ? C.dark : C.mute);
      const font = shrinkFont(r.name, F.name, nameW, measure, 22);
      text(r.name, nameX, base, nameW, font, ink);
      r.cells.forEach((v, j) => text(String(v), colRight(j), base, NUMBER_W - 12, F.number, ink, 'right'));
      ty += ROW;
    }
    const more = t.rows.length - shown.length;
    if (more) ty = lines(`and ${more} more`, x0, ty, w, F.small, C.mute, 1);
    if (t.note) ty = lines(t.note, x0, ty + 4, w, F.small, C.mute, 3);
    const h = ty + INSET - 8 - top;
    ops.splice(at, 0, { type: 'rect', x: PAD, y: top, w: inner, h, r: 28, fill: C.panel });
    y = top + h + GAP;
  });

  // where to play
  text('Game Night · txm3278.github.io/game-night', PICTURE_WIDTH / 2, y + px(F.small), inner, F.small, C.mute, 'center');
  y += px(F.small) + PAD;
  ops.unshift({ type: 'rect', x: 0, y: 0, w: PICTURE_WIDTH, h: y, r: 0, fill: C.bg });
  return { width: PICTURE_WIDTH, height: Math.ceil(y), ops };
}

/** Paints a layout on a canvas's 2D context, the size of the layout. @param {CanvasRenderingContext2D} ctx @param {PictureLayout} layout */
export function drawPicture(ctx, layout) {
  ctx.textBaseline = 'alphabetic';
  for (const op of layout.ops) {
    ctx.fillStyle = op.fill;
    if (op.type === 'rect') {
      ctx.beginPath();
      if (op.r && typeof ctx.roundRect === 'function') ctx.roundRect(op.x, op.y, op.w, op.h, op.r);
      else ctx.rect(op.x, op.y, op.w, op.h);
      ctx.fill();
    } else {
      ctx.font = op.font;
      ctx.textAlign = op.align;
      ctx.fillText(op.text, op.x, op.y);
    }
  }
}

/**
 * The picture of tonight's standings as a PNG file called `name`, in the browser. The page's fonts are
 * loaded first, so it looks like the site (a font that won't load falls back to the next in its list).
 * @param {StandingsPlan} plan @returns {Promise<File>}
 */
export async function makePicture(plan, name) {
  if (document.fonts?.load) await Promise.all(Object.values(PICTURE_FONTS).map((f) => document.fonts.load(f).catch(() => null)));
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const measure = (s, font) => {
    ctx.font = font;
    return ctx.measureText(s).width;
  };
  const layout = standingsPicture(plan, measure);
  canvas.width = layout.width; // resizing a canvas clears it, and its settings: so before drawing
  canvas.height = layout.height;
  drawPicture(ctx, layout);
  const blob = await new Promise((done) => {
    canvas.toBlob(done, 'image/png');
  });
  if (!blob) throw new Error('The picture couldn’t be made.');
  return new File([blob], name, { type: 'image/png' });
}

/**
 * Shares a picture through the device's share sheet (the Web Share API with files: most phones, some
 * computers), or else saves it as a download. Returns 'shared', 'cancelled' (the share sheet was shut)
 * or 'saved'. A browser that won't share it (say, because making it took too long after the tap) saves
 * it instead.
 * @param {File} file
 */
export async function sharePicture(file, title) {
  if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return 'shared';
    } catch (e) {
      if (e?.name === 'AbortError') return 'cancelled';
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return 'saved';
}
