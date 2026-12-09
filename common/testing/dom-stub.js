// A stand-in for the little of `document` the games' ui.js uses, so their
// screens can be drawn in Node tests. Import it before the game's ui.js.
// page() is the game screen's HTML after the last render().
const els = new Map();
const el = (key) => {
  if (!els.has(key)) {
    els.set(key, {
      hidden: false,
      innerHTML: '',
      textContent: '',
      value: '',
      style: {},
      classList: { add() {}, remove() {}, toggle() {} },
      setAttribute() {},
      removeAttribute() {},
      toggleAttribute() {},
      append() {},
      focus() {},
    });
  }
  return els.get(key);
};
const PAGE_PARTS = ['#landing', '#game', '#foot', '#lstatus', '#toast', '#rejoin', '#err'];

/** @type {any} a stand-in with only what ui.js touches */
const stub = {
  addEventListener() {},
  querySelector: (s) => (PAGE_PARTS.includes(s) ? el(s) : null),
  querySelectorAll: () => [],
  getElementById: () => null,
  activeElement: null,
  createElement: () => el('new'),
  body: { append() {} },
};
globalThis.document = stub;
// Invite links are built from the page's address.
/** @type {any} */ (globalThis).location ??= { origin: 'https://example.test', pathname: '/game/', search: '', hash: '' };

export const page = () => el('#game').innerHTML;
