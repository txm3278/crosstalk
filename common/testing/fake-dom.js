// A small stand-in for the page, richer than dom-stub.js, for testing the pieces that build their
// own elements (common/overlays.js, the home page's cards): elements with children, text,
// attributes and classes, events that bubble up to the document, focus, simple selectors (a tag,
// #id, .class and [attr] or [attr=value], together), and a <dialog> that opens and closes.
// installDom() puts a fresh one in place as globalThis.document and returns it.

class Text {
  constructor(text) {
    this.nodeType = 3;
    this.textContent = String(text);
    this.parentNode = null;
  }
}

class Element {
  constructor(tag, doc) {
    this.tagName = tag.toUpperCase();
    this.ownerDocument = doc;
    this.nodes = []; // children, text included
    this.parentNode = null;
    this.attrs = new Map();
    this.listeners = {};
    this.style = {};
    this.open = false; // for a dialog
    this.classList = {
      add: (...cs) => this.setClass([...new Set([...this.classes(), ...cs])]),
      remove: (...cs) => this.setClass(this.classes().filter((c) => !cs.includes(c))),
      contains: (c) => this.classes().includes(c),
      toggle: (c, on = !this.classList.contains(c)) => (on ? this.classList.add(c) : this.classList.remove(c), on),
    };
  }
  classes() {
    return (this.attrs.get('class') || '').split(/\s+/).filter(Boolean);
  }
  setClass(cs) {
    this.attrs.set('class', cs.join(' '));
  }
  get className() {
    return this.attrs.get('class') || '';
  }
  set className(v) {
    this.attrs.set('class', String(v));
  }
  get id() {
    return this.attrs.get('id') || '';
  }
  set id(v) {
    this.attrs.set('id', String(v));
  }
  get title() {
    return this.attrs.get('title') || '';
  }
  set title(v) {
    this.attrs.set('title', String(v));
  }
  get type() {
    return this.attrs.get('type') || '';
  }
  set type(v) {
    this.attrs.set('type', String(v));
  }
  get hidden() {
    return this.attrs.has('hidden');
  }
  set hidden(v) {
    if (v) this.attrs.set('hidden', '');
    else this.attrs.delete('hidden');
  }
  setAttribute(k, v) {
    this.attrs.set(k, String(v));
  }
  getAttribute(k) {
    return this.attrs.has(k) ? this.attrs.get(k) : null;
  }
  hasAttribute(k) {
    return this.attrs.has(k);
  }
  removeAttribute(k) {
    this.attrs.delete(k);
  }
  get children() {
    return this.nodes.filter((n) => n instanceof Element);
  }
  get firstElementChild() {
    return this.children[0] || null;
  }
  get textContent() {
    return this.nodes.map((n) => n.textContent).join('');
  }
  set textContent(v) {
    for (const n of this.nodes) n.parentNode = null;
    this.nodes = v === '' || v == null ? [] : [new Text(v)];
  }
  adopt(n) {
    const node = n instanceof Element || n instanceof Text ? n : new Text(n);
    node.parentNode?.nodes.splice(node.parentNode.nodes.indexOf(node), 1);
    node.parentNode = this;
    return node;
  }
  append(...ns) {
    for (const n of ns) this.nodes.push(this.adopt(n));
  }
  prepend(...ns) {
    this.nodes.unshift(...ns.map((n) => this.adopt(n)));
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.nodes.splice(this.parentNode.nodes.indexOf(this), 1);
    this.parentNode = null;
  }
  /** Whether it's in the page now: a page installed since is another page. */
  get isConnected() {
    let el = this;
    while (el.parentNode) el = el.parentNode;
    return el === this.ownerDocument.body && globalThis.document === this.ownerDocument;
  }
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }
  /** Sends an event here, then up through each parent and on to the document, unless one stops it. */
  dispatchEvent(e) {
    e.target ??= this;
    for (let el = this; el && !e.stopped; el = el.parentNode) for (const f of el.listeners[e.type] || []) f(e);
    if (!e.stopped && this.isConnected) for (const f of this.ownerDocument.listeners[e.type] || []) f(e);
    return !e.defaultPrevented;
  }
  click() {
    this.dispatchEvent(event('click'));
  }
  focus() {
    this.ownerDocument.activeElement = this;
  }
  showModal() {
    this.open = true;
  }
  close() {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent(event('close'));
  }
  matches(sel) {
    const m = /^([a-z]*)((?:[#.][\w-]+|\[[\w-]+(?:="?[^\]"]*"?)?\])*)$/i.exec(sel.trim());
    if (!m) throw new Error(`the fake page can't match ${sel}`);
    if (m[1] && m[1].toUpperCase() !== this.tagName) return false;
    for (const [, kind, name, , value] of m[2].matchAll(/([#.]|\[)([\w-]+)(="?([^\]"]*)"?)?\]?/g)) {
      if (kind === '#' && this.id !== name) return false;
      if (kind === '.' && !this.classes().includes(name)) return false;
      if (kind === '[' && (!this.attrs.has(name) || (value !== undefined && this.attrs.get(name) !== value))) return false;
    }
    return true;
  }
  closest(sel) {
    for (let el = this; el instanceof Element; el = el.parentNode) if (el.matches(sel)) return el;
    return null;
  }
  querySelectorAll(sel) {
    const found = [];
    const walk = (el) => {
      for (const c of el.children) {
        if (c.matches(sel)) found.push(c);
        walk(c);
      }
    };
    walk(this);
    return found;
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
}

/** An event to dispatch: event('keydown', { key: 'ArrowRight' }). */
export function event(type, extra = {}) {
  return {
    type, defaultPrevented: false, stopped: false, ...extra,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {
      this.stopped = true;
    },
  };
}

/** Puts a fresh page in place as globalThis.document, and returns it. */
export function installDom() {
  const doc = {
    listeners: {},
    activeElement: null,
    visibilityState: 'visible',
    createElement: (tag) => new Element(tag, doc),
    addEventListener(type, fn) {
      (this.listeners[type] ||= []).push(fn);
    },
    querySelector: (sel) => doc.body.querySelector(sel),
    querySelectorAll: (sel) => doc.body.querySelectorAll(sel),
    getElementById: (id) => doc.body.querySelector(`#${id}`),
  };
  doc.body = new Element('body', doc);
  doc.activeElement = doc.body;
  globalThis.document = /** @type {any} */ (doc);
  return doc;
}

/** Builds elements from a plain description, for a page's fixed parts: h('section', { id: 'x' }, h('p', { class: 'when' })). */
export function h(tag, attrs = {}, ...kids) {
  const e = globalThis.document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v === true ? '' : v);
  e.append(...kids);
  return e;
}
