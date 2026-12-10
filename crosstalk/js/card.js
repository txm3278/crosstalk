// The picture of a finished game, to save or post in a group chat: the final score, both teams' players
// and words, how each team did at naming the other's, a strip of the rounds showing where each team's
// intercepts and fumbles fell, and the game's best clue, with its round marked in the strip. What it shows comes
// from cardContent() in ui.js. cardLayout() works out where everything goes, as a list of shapes and
// lines of text, without the page, so the tests can check it in Node; drawCard() paints that list on a
// canvas, and makeCardFile() and shareFile() turn it into a picture and share or save it, in the browser.

export const CARD_WIDTH = 1080;
const PAD = 64; // around the edge
const GAP = 28; // between the blocks
const INSET = 30; // inside a block
// The strip of rounds: a mark for an intercept or a fumble, the lane each team's marks sit in, and the
// width of a round, which goes no narrower than two marks side by side need (a round can bring both).
export const MARK = 32;
const LANE = 52;
const ROUND_WIDTH = { least: 2 * MARK + 14, most: 128 };
const PILL = 36; // how tall the pill is behind the number of the round the best clue came from

/** The round the game's best clue came from, if the strip of rounds shows it, or null. */
const bestRound = (c, rounds) => (c.best && rounds.includes(c.best.r) ? c.best.r : null);

// The site's colours (base.css, styles.css), on the night-time background, which reads well in any chat app.
// An intercept is marked in the yellow of the game's intercept pips, and a fumble in the red of its fumble pips.
export const CARD_COLORS = {
  bg: '#141019', panel: '#1e1828', ink: '#f6f1ff', mute: '#aba1bd', sun: '#ffcf3f', window: '#120e19', dark: '#1b1526', draw: '#342a45',
  bad: '#ff7a80', A: '#ff5a44', B: '#3b63ff', Aink: '#2b0c07', Bink: '#ffffff',
};

const DISPLAY = '"Saira Stencil One", Impact, "Arial Narrow Bold", sans-serif';
const BODY = '"Instrument Sans", system-ui, -apple-system, "Segoe UI", sans-serif';
export const CARD_FONTS = {
  brand: `400 56px ${DISPLAY}`,
  headline: `400 92px ${DISPLAY}`,
  team: `400 50px ${DISPLAY}`,
  digit: `400 40px ${DISPLAY}`,
  body: `500 30px ${BODY}`,
  word: `700 30px ${BODY}`,
  clue: `700 36px ${BODY}`,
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
 * `text` broken into lines no wider than `max`, at most `most` of them (the last cut short if it must be).
 * A word too long for a line on its own is cut short too.
 * @param {(text: string, font: string) => number} measure
 */
export function wrapText(text, font, max, measure, most = 4) {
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
 * `font` made smaller, down to `least` px, until `text` fits in `max`: a long word stays whole rather than
 * being cut short, as far as it can. `measure(text, font)` is its width in px.
 * @param {(text: string, font: string) => number} measure
 */
export function shrinkFont(text, font, max, measure, least) {
  const size = px(font);
  const wide = measure(text, font);
  if (wide <= max) return font;
  // text gets narrower in step with its size, near enough: start there, and go down a pixel at a time
  let n = Math.max(least, Math.min(size - 1, Math.floor((size * max) / wide)));
  let f = font.replace(/\d+px/, `${n}px`);
  while (n > least && measure(text, f) > max) f = font.replace(/\d+px/, `${--n}px`);
  return f;
}

/**
 * Names as one list, "Pat, Sam, Jo", in at most `most` lines of `max` px; a list too long for that ends
 * "and 3 more", rather than being cut short part way through a name.
 * @param {(text: string, font: string) => number} measure
 */
export function namesList(names, font, max, measure, most) {
  const fits = (s) => wrapText(s, font, max, measure, Infinity).length <= most;
  const all = names.join(', ');
  if (fits(all)) return all;
  for (let n = names.length - 1; n > 0; n--) {
    const s = `${names.slice(0, n).join(', ')} and ${names.length - n} more`;
    if (fits(s)) return s;
  }
  return `${names.length} players`;
}

/**
 * @typedef {{ type: 'rect', x: number, y: number, w: number, h: number, r: number, fill: string }} RectOp
 * @typedef {{ type: 'text', text: string, x: number, y: number, max: number, font: string, fill: string, align: 'left' | 'right' | 'center' }} TextOp
 *   (y is the text's baseline; max is the width it was fitted to)
 * @typedef {{ width: number, height: number, ops: (RectOp | TextOp)[] }} CardLayout
 */

/**
 * Where everything on the card goes, from top to bottom: the name of the game and the room, the result in
 * the winners' colour, a column for each team (score, players, the four words, how they did at naming the
 * other team's), the strip of rounds, the best clue, and where to play. The height follows from what's on it.
 * @param {ReturnType<typeof import('./ui.js').cardContent>} c
 * @param {(text: string, font: string) => number} measure the width of a text in a font, in px
 * @returns {CardLayout}
 */
export function cardLayout(c, measure) {
  const C = CARD_COLORS, F = CARD_FONTS;
  /** @type {(RectOp | TextOp)[]} */
  const ops = [];
  const inner = CARD_WIDTH - 2 * PAD;
  const rect = (x, y, w, h, r, fill) => ops.push({ type: 'rect', x, y, w, h, r, fill });
  const text = (s, x, y, max, font, fill, align = /** @type {'left' | 'right' | 'center'} */ ('left')) =>
    ops.push({ type: 'text', text: fitText(s, font, max, measure), x, y, max, font, fill, align });
  /** Lines of wrapped text from y (the top of the first line); returns the y below them. */
  const lines = (s, x, y, max, font, fill, most = 4) => {
    for (const l of wrapText(s, font, max, measure, most)) {
      y += lineHeight(font);
      text(l, x, y - Math.round(lineHeight(font) * 0.25), max, font, fill);
    }
    return y;
  };

  // the name of the game, in the two teams' colours, and which room and game this was
  let y = PAD;
  const half = measure('CROSS', F.brand);
  text('CROSS', PAD, y + px(F.brand), half + 1, F.brand, C.A);
  text('TALK', PAD + half, y + px(F.brand), measure('TALK', F.brand) + 1, F.brand, C.B);
  const brandEnd = PAD + half + measure('TALK', F.brand) + 24;
  text(`Room ${c.room} · game ${c.gameNo}`, CARD_WIDTH - PAD, y + px(F.brand) - 6, CARD_WIDTH - PAD - brandEnd, F.small, C.mute, 'right');
  y += px(F.brand) + GAP + 8;

  // the result, in the winners' colour
  const bannerTop = y;
  const ink = c.winner ? C[c.winner + 'ink'] : C.ink;
  const bannerOps = ops.length;
  let by = bannerTop + INSET + px(F.headline);
  text(c.headline, PAD + INSET, by, inner - 2 * INSET, F.headline, ink);
  by += 12;
  if (c.reason) by = lines(c.reason, PAD + INSET, by, inner - 2 * INSET, F.body, ink, 3);
  const bannerH = by + INSET - bannerTop;
  ops.splice(bannerOps, 0, { type: 'rect', x: PAD, y: bannerTop, w: inner, h: bannerH, r: 28, fill: c.winner ? C[c.winner] : C.draw });
  y = bannerTop + bannerH + GAP;

  // a column for each team; both as tall as the taller one
  const colW = (inner - GAP) / 2;
  const colTop = y;
  const colOps = ops.length;
  let colBottom = colTop;
  c.teams.forEach((T, n) => {
    const x = PAD + n * (colW + GAP) + INSET;
    const w = colW - 2 * INSET;
    let cy = colTop + INSET + px(F.team);
    text(T.name, x, cy, w, F.team, C[T.t]);
    cy += 14;
    cy = lines(`${T.intercepts} intercept${T.intercepts === 1 ? '' : 's'} · ${T.fumbles} fumble${T.fumbles === 1 ? '' : 's'}`, x, cy, w, F.small, C.mute, 1);
    cy = lines(T.players.length ? namesList(T.players, F.small, w, measure, 3) : 'Nobody', x, cy + 4, w, F.small, C.ink, 3);
    cy += 18;
    const key = 60;
    (T.words || ['?', '?', '?', '?']).forEach((word, i) => {
      rect(x, cy, key, key, 14, C[T.t]);
      text(String(i + 1), x + key / 2, cy + key / 2 + px(F.digit) * 0.36, key - 8, F.digit, C[T.t + 'ink'], 'center');
      rect(x + key + 12, cy, w - key - 12, key, 12, C.window);
      // a long word (a team's own, up to 24 letters) in a smaller size, so it fits whole
      const shown = String(word).toUpperCase(), room = w - key - 12 - 20;
      const font = shrinkFont(shown, F.word, room, measure, 16);
      text(shown, x + key + 12 + (w - key - 12) / 2, cy + key / 2 + px(font) * 0.36, room, font, T.words ? C.ink : C.mute, 'center');
      cy += key + 12;
    });
    if (!T.words) cy = lines('Not revealed yet', x, cy, w, F.small, C.mute, 2);
    if (T.named) cy = lines(T.named, x, cy + 4, w, F.small, C.sun, 2);
    colBottom = Math.max(colBottom, cy + INSET - 12);
  });
  const colH = colBottom - colTop;
  ops.splice(colOps, 0, ...c.teams.map((T, n) => /** @type {RectOp} */ ({ type: 'rect', x: PAD + n * (colW + GAP), y: colTop, w: colW, h: colH, r: 28, fill: C.panel })));
  y = colBottom + GAP;

  // the rounds, in a strip: in each team's lane, a dot where it intercepted the other team's code and a ring where
  // it fumbled its own, as the game's pips do, under the round's number. A long game goes on over more rows, so
  // each round stays wide enough for its marks. The round the best clue came from has its number on a pill in the
  // yellow of the best-clue box below, which names the round too.
  const rounds = [...new Set(c.teams.flatMap((T) => T.rounds.map((x) => x.r)))].sort((a, b) => a - b);
  if (rounds.length) {
    const top = y;
    const at = ops.length;
    const left = PAD + INSET, right = PAD + inner - INSET;
    /** A mark `s` across, centred on (cx, cy): a dot for an intercept, or for a fumble a ring, the colour `hole` inside. */
    const mark = (cx, cy, s, fumble, hole) => {
      rect(cx - s / 2, cy - s / 2, s, s, s / 2, fumble ? C.bad : C.sun);
      const d = Math.round(s * 0.55);
      if (fumble) rect(cx - d / 2, cy - d / 2, d, d, d / 2, hole);
    };
    /** A pill `w` by `h`, centred on cx and on a line of small text with its baseline at `base`: the best clue's round. */
    const pill = (cx, base, w, h) => rect(cx - w / 2, base - px(F.small) * 0.36 - h / 2, w, h, h / 2, C.sun);
    // the heading, and what the marks mean on the right (each `w` across: the best clue's pill is wider than a dot)
    let cy = top + INSET + px(F.small);
    const key = 24, best = bestRound(c, rounds);
    const legend = [{ s: 'Intercept', w: key, fumble: false }, { s: 'Fumble', w: key, fumble: true }, ...(best ? [{ s: c.best.label, w: 2 * key, pill: true }] : [])];
    const keyW = legend.reduce((sum, { s, w }) => sum + w + 10 + measure(s, F.small), 0) + 28 * (legend.length - 1);
    let kx = right - keyW;
    for (const { s, w, fumble, pill: isPill } of legend) {
      if (isPill) pill(kx + w / 2, cy, w, key);
      else mark(kx + w / 2, cy - px(F.small) * 0.36, key, fumble, C.panel);
      text(s, kx + w + 10, cy, measure(s, F.small) + 1, F.small, C.mute);
      kx += w + 10 + measure(s, F.small) + 28;
    }
    text('ROUND BY ROUND', left, cy, right - keyW - 24 - left, F.small, C.mute);
    // the rounds, as many to a row as fit, and the rows as even as can be
    const label = Math.max(...c.teams.map((T) => measure(T.name, F.small))) + 20;
    const x0 = left + label, room = right - x0;
    const rows = Math.ceil(rounds.length / Math.max(1, Math.floor(room / ROUND_WIDTH.least)));
    const per = Math.ceil(rounds.length / rows);
    const w = Math.min(ROUND_WIDTH.most, room / per);
    for (let i = 0; i < rounds.length; i += per) {
      const row = rounds.slice(i, i + per);
      cy += 22 + px(F.small);
      row.forEach((r, j) => {
        const cx = x0 + (j + 0.5) * w;
        if (r === best) pill(cx, cy, Math.min(w - 4, Math.max(PILL * 1.5, measure(String(r), F.small) + 28)), PILL);
        text(String(r), cx, cy, w - 4, F.small, r === best ? C.dark : C.mute, 'center');
      });
      for (const T of c.teams) {
        cy += 12;
        const mid = cy + LANE / 2;
        text(T.name, left, mid + px(F.small) * 0.36, label - 12, F.small, C[T.t]);
        rect(x0, cy, row.length * w, LANE, LANE / 2, C.window);
        row.forEach((r, j) => {
          const cx = x0 + (j + 0.5) * w;
          const got = T.rounds.find((x) => x.r === r);
          const marks = [...(got?.intercept ? [false] : []), ...(got?.fumble ? [true] : [])]; // true for a fumble
          if (!marks.length) rect(cx - 5, mid - 5, 10, 10, 5, C.draw); // a round with neither
          marks.forEach((fumble, n) => mark(cx + (marks.length - 1) * (n - 0.5) * (MARK + 6), mid, MARK, fumble, C.window));
        });
        cy += LANE;
      }
    }
    const h = cy + INSET - top;
    ops.splice(at, 0, { type: 'rect', x: PAD, y: top, w: inner, h, r: 28, fill: C.panel });
    y = top + h + GAP;
  }

  // the game's best clue, and the round it came from (marked in the strip)
  if (c.best) {
    const top = y;
    const at = ops.length;
    let cy = top + INSET + px(F.small);
    const from = bestRound(c, rounds) !== null ? ` · ROUND ${c.best.r}` : '';
    text(c.best.label.toUpperCase() + from, PAD + INSET, cy, inner - 2 * INSET, F.small, C.dark);
    cy = lines(c.best.text, PAD + INSET, cy + 8, inner - 2 * INSET, F.clue, C.dark, 3);
    const h = cy + INSET - top;
    ops.splice(at, 0, { type: 'rect', x: PAD, y: top, w: inner, h, r: 24, fill: C.sun });
    y = top + h + GAP;
  }

  // where to play
  text('Game Night · txm3278.github.io/game-night', CARD_WIDTH / 2, y + px(F.small), inner, F.small, C.mute, 'center');
  y += px(F.small) + PAD;
  ops.unshift({ type: 'rect', x: 0, y: 0, w: CARD_WIDTH, h: y, r: 0, fill: C.bg });
  return { width: CARD_WIDTH, height: Math.ceil(y), ops };
}

/** Paints a card's layout on a canvas's 2D context, the size of the layout. @param {CanvasRenderingContext2D} ctx @param {CardLayout} layout */
export function drawCard(ctx, layout) {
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
 * The card as a PNG file called `name`, in the browser. The page's fonts are loaded first, so the card
 * looks like the game (a font that won't load falls back to the next in its list).
 * @param {ReturnType<typeof import('./ui.js').cardContent>} content @returns {Promise<File>}
 */
export async function makeCardFile(content, name) {
  if (document.fonts?.load) await Promise.all(Object.values(CARD_FONTS).map((f) => document.fonts.load(f).catch(() => null)));
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const measure = (s, font) => {
    ctx.font = font;
    return ctx.measureText(s).width;
  };
  const layout = cardLayout(content, measure);
  canvas.width = layout.width; // resizing a canvas clears it, and its settings: so before drawing
  canvas.height = layout.height;
  drawCard(ctx, layout);
  const blob = await new Promise((done) => {
    canvas.toBlob(done, 'image/png');
  });
  if (!blob) throw new Error('The picture couldn’t be made.');
  return new File([blob], name, { type: 'image/png' });
}

/**
 * Shares a picture through the device's share sheet (the Web Share API with files: most phones, some
 * computers), or else saves it as a download. Returns 'shared', 'cancelled' (the share sheet was shut)
 * or 'saved'. A browser that won't share it (say, because preparing it took too long after the tap)
 * saves it instead.
 * @param {File} file
 */
export async function shareFile(file, title) {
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
