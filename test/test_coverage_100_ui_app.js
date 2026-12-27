'use strict';

/**
 * test_coverage_100_ui_app.js
 * Comprehensive behavioral and branch-coverage suite for Bucket 3 (src/ui/**
 * excluding src/ui/pid_studio_ui.js) and Bucket 1 (src/ui/app.js).
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function splitTopLevelCommas(selector) {
  const parts = [];
  let cur = '';
  let inBracket = false;
  let inQuote = false;
  let quoteChar = '';
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (inQuote) {
      cur += ch;
      if (ch === quoteChar) inQuote = false;
    } else if (ch === '"' || ch === "'") {
      inQuote = true;
      quoteChar = ch;
      cur += ch;
    } else if (ch === '[') {
      inBracket = true;
      cur += ch;
    } else if (ch === ']') {
      inBracket = false;
      cur += ch;
    } else if (ch === ',' && !inBracket) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function splitDescendants(selector) {
  const parts = [];
  let cur = '';
  let inBracket = false;
  let inQuote = false;
  let quoteChar = '';
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (inQuote) {
      cur += ch;
      if (ch === quoteChar) inQuote = false;
    } else if (ch === '"' || ch === "'") {
      inQuote = true;
      quoteChar = ch;
      cur += ch;
    } else if (ch === '[') {
      inBracket = true;
      cur += ch;
    } else if (ch === ']') {
      inBracket = false;
      cur += ch;
    } else if (/\s/.test(ch) && !inBracket) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function matchesSimple(el, sel) {
  if (!el || !sel) return false;
  const s = sel.trim();
  if (!s) return false;
  if (s === '*') return true;

  const tokens = s.match(/(?:#[^\s.#[\]]+|\.[^\s.#[\]]+|\[[^\]]+\]|[^\s.#[\]]+)/g);
  if (!tokens || tokens.length === 0) return false;
  for (const tok of tokens) {
    if (tok.startsWith('#')) {
      if (el.id !== tok.slice(1)) return false;
    } else if (tok.startsWith('.')) {
      const cls = tok.slice(1);
      if (!el.classList || !el.classList.contains(cls)) return false;
    } else if (tok.startsWith('[') && tok.endsWith(']')) {
      const inner = tok.slice(1, -1);
      const eqIdx = inner.indexOf('=');
      if (eqIdx < 0) {
        if (!el.hasAttribute(inner.trim())) return false;
      } else {
        const prefixMatch = inner[eqIdx - 1] === '^';
        const attrName = (prefixMatch ? inner.slice(0, eqIdx - 1) : inner.slice(0, eqIdx)).trim();
        const expected = inner
          .slice(eqIdx + 1)
          .trim()
          .replace(/^['"]|['"]$/g, '');
        const actual = el.getAttribute(attrName);
        if (prefixMatch) {
          if (typeof actual !== 'string' || !actual.startsWith(expected)) return false;
        } else if (actual !== expected) {
          return false;
        }
      }
    } else {
      const tag = (el.tagName || '').toLowerCase();
      if (tag !== tok.toLowerCase()) return false;
    }
  }
  return true;
}

function matchesSelector(el, selector) {
  if (!el || !selector) return false;
  const groups = splitTopLevelCommas(String(selector));
  for (const group of groups) {
    const chain = splitDescendants(group.replace(/\s*>\s*/g, ' '));
    if (chain.length === 0) continue;
    if (!matchesSimple(el, chain[chain.length - 1])) continue;
    let cur = el.parentElement;
    let idx = chain.length - 2;
    while (idx >= 0 && cur) {
      if (matchesSimple(cur, chain[idx])) idx--;
      cur = cur.parentElement;
    }
    if (idx < 0) return true;
  }
  return false;
}

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr'
]);

function parseAttributes(rawAttrStr) {
  const attrs = [];
  const rx = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>/]+)))?/g;
  let m;
  while ((m = rx.exec(rawAttrStr)) !== null) {
    attrs.push([m[1], m[2] ?? m[3] ?? m[4] ?? '']);
  }
  return attrs;
}

function createFakeDomEnvironment() {
  const idMap = new Map();
  const docListeners = new Map();
  const winListeners = new Map();
  const storageMap = new Map([['omnieng.theme', 'slate']]);
  let activeElement = null;
  let doc = null;

  function make2dCtx() {
    return {
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      font: '12px sans-serif',
      globalAlpha: 1,
      save() {},
      restore() {},
      clearRect() {},
      fillRect() {},
      strokeRect() {},
      beginPath() {},
      closePath() {},
      moveTo() {},
      lineTo() {},
      bezierCurveTo() {},
      quadraticCurveTo() {},
      rect() {},
      clip() {},
      stroke() {},
      fill() {},
      arc() {},
      ellipse() {},
      roundRect() {},
      fillText() {},
      strokeText() {},
      measureText: (txt) => ({ width: String(txt || '').length * 6 }),
      setLineDash() {},
      getLineDash: () => [],
      translate() {},
      scale() {},
      rotate() {},
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(Math.max(1, w) * Math.max(1, h) * 4) }),
      putImageData() {},
      setTransform() {},
      resetTransform() {}
    };
  }

  class FakeClassList {
    constructor(el) {
      this._el = el;
      this._set = new Set();
    }
    _syncFrom(str) {
      this._set = new Set(
        String(str || '')
          .split(/\s+/)
          .filter(Boolean)
      );
    }
    _syncTo() {
      this._el._className = [...this._set].join(' ');
    }
    add(...cls) {
      for (const c of cls) if (c) this._set.add(c);
      this._syncTo();
    }
    remove(...cls) {
      for (const c of cls) this._set.delete(c);
      this._syncTo();
    }
    toggle(c, force) {
      if (force === undefined) {
        if (this._set.has(c)) {
          this._set.delete(c);
          this._syncTo();
          return false;
        }
        this._set.add(c);
        this._syncTo();
        return true;
      }
      if (force) {
        this._set.add(c);
        this._syncTo();
        return true;
      }
      this._set.delete(c);
      this._syncTo();
      return false;
    }
    contains(c) {
      return this._set.has(c);
    }
    replace(oldCls, newCls) {
      if (this._set.has(oldCls)) {
        this._set.delete(oldCls);
        if (newCls) this._set.add(newCls);
        this._syncTo();
        return true;
      }
      return false;
    }
  }

  class FakeElement {
    constructor(tagName = 'div', id = '') {
      this.tagName = String(tagName).toUpperCase();
      this.nodeName = String(tagName).toLowerCase();
      this._id = '';
      this._className = '';
      this.classList = new FakeClassList(this);
      this.attributes = Object.create(null);
      this.dataset = {};
      this.style = {
        cssText: '',
        display: '',
        setProperty() {},
        removeProperty() {},
        getPropertyValue: () => ''
      };
      this.children = [];
      this.parentNode = null;
      this.parentElement = null;
      this.ownerDocument = null;
      this.listeners = Object.create(null);
      this._textContent = '';
      this._innerHTML = '';
      this.value = '';
      this.checked = false;
      this.disabled = false;
      this.hidden = false;
      this.selected = false;
      this.selectedIndex = 0;
      this.options = [];
      this.files = [];
      this.width = 960;
      this.height = 600;
      this.clientWidth = 960;
      this.clientHeight = 600;
      this.offsetWidth = 260;
      this.offsetHeight = 320;
      this.offsetParent = { tagName: 'BODY' };
      this.scrollHeight = 100;
      this.scrollTop = 0;
      this.src = '';
      this.srcdoc = '';
      this.download = '';
      this.href = '';
      this.type = '';
      this.tabIndex = 0;
      this._ctx2d = null;
      this._disable2d = false;
      this._customRect = null;
      this._detached = false;
      if (id) this.id = id;
    }
    get id() {
      return this._id;
    }
    set id(v) {
      if (this._id && idMap.get(this._id) === this) {
        idMap.delete(this._id);
      }
      this._id = String(v || '');
      if (this._id) idMap.set(this._id, this);
    }
    get className() {
      return this._className;
    }
    set className(v) {
      this._className = String(v || '');
      this.classList._syncFrom(this._className);
    }
    get isConnected() {
      if (this._detached) return false;
      let cur = this;
      while (cur.parentElement) cur = cur.parentElement;
      return cur === doc.body || cur === doc.documentElement || this.id === '__body__';
    }
    get childNodes() {
      return this.children;
    }
    get firstChild() {
      return this.children[0] || null;
    }
    get lastChild() {
      return this.children[this.children.length - 1] || null;
    }
    get nextElementSibling() {
      if (!this.parentElement) return null;
      const arr = this.parentElement.children;
      const idx = arr.indexOf(this);
      return idx >= 0 && idx + 1 < arr.length ? arr[idx + 1] : null;
    }
    get textContent() {
      if (this.children.length > 0) {
        return this.children.map((c) => c.textContent || '').join('');
      }
      return this._textContent;
    }
    set textContent(v) {
      this.children.length = 0;
      this._textContent = String(v ?? '');
      if (this.tagName === 'OPTION' && this.parentElement?.tagName === 'SELECT') {
        if (!this.hasAttribute('value')) this.value = this._textContent.trim();
      }
    }
    get innerHTML() {
      return this._innerHTML;
    }
    set innerHTML(html) {
      this.replaceChildren();
      this._innerHTML = String(html || '');
      parseIntoParent(this._innerHTML, this);
    }
    setAttribute(k, v) {
      const key = String(k);
      const val = String(v);
      this.attributes[key] = val;
      if (key === 'id') this.id = val;
      else if (key === 'class') this.className = val;
      else if (key === 'value') this.value = val;
      else if (key === 'type') this.type = val;
      else if (key === 'disabled') this.disabled = val !== 'false';
      else if (key === 'checked') this.checked = val !== 'false';
      else if (key === 'selected') this.selected = val !== 'false';
      else if (key.startsWith('data-')) {
        const camel = key.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[camel] = val;
      }
    }
    getAttribute(k) {
      if (k === 'id') return this._id || null;
      if (k === 'class') return this._className || null;
      if (k === 'type' && this.type) return this.type;
      if (Object.hasOwn(this.attributes, k)) return this.attributes[k];
      if (String(k).startsWith('data-')) {
        const camel = String(k)
          .slice(5)
          .replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        if (Object.hasOwn(this.dataset, camel)) return this.dataset[camel];
      }
      return null;
    }
    hasAttribute(k) {
      return this.getAttribute(k) !== null;
    }
    removeAttribute(k) {
      delete this.attributes[k];
      if (k === 'disabled') this.disabled = false;
      if (k === 'checked') this.checked = false;
      if (k === 'selected') this.selected = false;
    }
    appendChild(child) {
      if (!child || typeof child !== 'object') return child;
      child._detached = false;
      child.parentNode = this;
      child.parentElement = this;
      child.ownerDocument = doc;
      this.children.push(child);
      if (this.tagName === 'SELECT' && child.tagName === 'OPTION') {
        this.options.push(child);
        if (child.selected || this.options.length === 1) {
          this.value = child.value || child.textContent.trim();
          this.selectedIndex = this.options.length - 1;
        }
      }
      return child;
    }
    insertBefore(newNode, refNode) {
      if (!newNode || typeof newNode !== 'object') return newNode;
      if (!refNode) return this.appendChild(newNode);
      const idx = this.children.indexOf(refNode);
      if (idx < 0) return this.appendChild(newNode);
      newNode._detached = false;
      newNode.parentNode = this;
      newNode.parentElement = this;
      newNode.ownerDocument = doc;
      this.children.splice(idx, 0, newNode);
      return newNode;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      if (child) {
        child.parentNode = null;
        child.parentElement = null;
        child._detached = true;
      }
      return child;
    }
    remove() {
      if (this.parentElement) {
        this.parentElement.removeChild(this);
      } else {
        this._detached = true;
      }
    }
    append(...nodes) {
      for (const n of nodes) {
        if (n === null || n === undefined) continue;
        if (typeof n === 'string') {
          const span = new FakeElement('#text');
          span.textContent = n;
          this.appendChild(span);
        } else {
          this.appendChild(n);
        }
      }
    }
    prepend(...nodes) {
      for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i];
        if (!n) continue;
        const node = typeof n === 'string' ? Object.assign(new FakeElement('#text'), { textContent: n }) : n;
        this.insertBefore(node, this.children[0] || null);
      }
    }
    replaceChildren(...nodes) {
      for (const old of this.children) {
        old.parentNode = null;
        old.parentElement = null;
        old._detached = true;
      }
      this.children.length = 0;
      this._textContent = '';
      if (this.tagName === 'SELECT') this.options.length = 0;
      this.append(...nodes);
    }
    contains(target) {
      if (target === this) return true;
      return this.children.some((c) => c.contains?.(target));
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (matchesSelector(cur, sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.children) {
          if (ch.nodeName !== '#text' && matchesSelector(ch, sel)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    getElementsByTagName(tag) {
      return this.querySelectorAll(tag);
    }
    addEventListener(type, fn) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(fn);
    }
    removeEventListener(type, fn) {
      if (!this.listeners[type]) return;
      this.listeners[type] = this.listeners[type].filter((f) => f !== fn);
    }
    dispatchEvent(ev = {}) {
      const type = ev.type || 'click';
      let stopped = false;
      let defaultPrevented = false;
      const eventObj = {
        type,
        target: ev.target || this,
        currentTarget: this,
        button: 0,
        bubbles: ev.bubbles !== undefined ? Boolean(ev.bubbles) : type === 'keydown' || type === 'click',
        preventDefault() {
          defaultPrevented = true;
        },
        stopPropagation() {
          stopped = true;
        },
        get defaultPrevented() {
          return defaultPrevented;
        },
        ...ev
      };
      if (this.tagName === 'INPUT' && this.type === 'checkbox' && type === 'click') {
        this.checked = !this.checked;
      }
      let cur = this;
      while (cur) {
        eventObj.currentTarget = cur;
        for (const fn of [...(cur.listeners[type] || [])]) {
          fn.call(cur, eventObj);
        }
        if (stopped || !eventObj.bubbles) break;
        cur = cur.parentElement;
      }
      if (!stopped && eventObj.bubbles) {
        eventObj.currentTarget = doc;
        for (const fn of [...(docListeners.get(type) || [])]) {
          fn.call(doc, eventObj);
        }
      }
      if (!stopped && eventObj.bubbles) {
        eventObj.currentTarget = global.window;
        for (const fn of [...(winListeners.get(type) || [])]) {
          fn.call(global.window, eventObj);
        }
      }
      return !defaultPrevented;
    }
    click() {
      if (this.disabled) return false;
      return this.dispatchEvent({ type: 'click', target: this, bubbles: true });
    }
    focus() {
      activeElement = this;
    }
    blur() {
      if (activeElement === this) activeElement = null;
    }
    scrollIntoView() {}
    select() {}
    matches(sel) {
      return matchesSelector(this, sel);
    }
    getBoundingClientRect() {
      if (this._customRect) return this._customRect;
      return { left: 0, top: 0, right: this.width, bottom: this.height, width: this.width, height: this.height };
    }
    getContext(kind) {
      if (kind === '2d') {
        if (this._disable2d) return null;
        if (!this._ctx2d) this._ctx2d = make2dCtx();
        return this._ctx2d;
      }
      return null;
    }
  }

  function parseIntoParent(markup, rootParent) {
    const cleaned = String(markup || '')
      .replace(/<!DOCTYPE[^>]*>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');

    const stack = [rootParent];
    const tokenRx = /<\/?([a-zA-Z0-9_:-]+)([^>]*)>|([^<]+)/g;
    let match;
    while ((match = tokenRx.exec(cleaned)) !== null) {
      if (match[3] !== undefined) {
        const text = match[3]
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"')
          .replace(/&times;/g, '×');
        if (text.trim()) {
          const parent = stack[stack.length - 1];
          if (parent.children.length === 0) {
            parent._textContent += text;
          } else {
            const tnode = new FakeElement('#text');
            tnode.textContent = text;
            parent.appendChild(tnode);
          }
        }
        continue;
      }
      const rawTag = match[0];
      const tag = match[1].toLowerCase();
      const attrPart = match[2] || '';
      if (rawTag.startsWith('</')) {
        if (stack.length > 1) {
          for (let i = stack.length - 1; i >= 1; i--) {
            if (stack[i].nodeName === tag) {
              const closedEl = stack[i];
              if (tag === 'option') {
                if (!closedEl.hasAttribute('value')) {
                  closedEl.value = closedEl.textContent.trim();
                }
                const selParent = closedEl.parentElement;
                if (selParent?.tagName === 'SELECT' && (closedEl.selected || selParent.options.length === 1)) {
                  selParent.value = closedEl.value;
                  selParent.selectedIndex = selParent.options.indexOf(closedEl);
                }
              } else if (tag === 'textarea' && !closedEl.hasAttribute('value')) {
                closedEl.value = closedEl.textContent;
              }
              stack.length = i;
              break;
            }
          }
        }
        continue;
      }
      const el = new FakeElement(tag);
      for (const [k, v] of parseAttributes(attrPart)) {
        if (k === 'disabled' || k === 'checked' || k === 'selected' || k === 'hidden' || k === 'required') {
          if (k === 'disabled') el.disabled = true;
          else if (k === 'checked') el.checked = true;
          else if (k === 'selected') el.selected = true;
          else if (k === 'hidden') el.hidden = true;
          el.setAttribute(k, v);
        } else {
          el.setAttribute(k, v);
        }
      }
      const parent = stack[stack.length - 1];
      parent.appendChild(el);
      const selfClosing = attrPart.trim().endsWith('/') || VOID_TAGS.has(tag);
      if (!selfClosing) {
        stack.push(el);
      }
    }
  }

  const htmlEl = new FakeElement('html', '__html__');
  const headEl = new FakeElement('head', '__head__');
  const bodyEl = new FakeElement('body', '__body__');

  doc = {
    documentElement: htmlEl,
    head: headEl,
    body: bodyEl,
    title: '',
    hidden: false,
    get activeElement() {
      return activeElement;
    },
    set activeElement(el) {
      activeElement = el;
    },
    createElement(tag) {
      const el = new FakeElement(tag);
      el.ownerDocument = doc;
      return el;
    },
    createElementNS(_ns, tag) {
      return doc.createElement(tag);
    },
    createTextNode(text) {
      const n = new FakeElement('#text');
      n.textContent = String(text ?? '');
      n.ownerDocument = doc;
      return n;
    },
    createDocumentFragment() {
      const f = new FakeElement('#fragment');
      f.ownerDocument = doc;
      return f;
    },
    getElementById(id) {
      const el = idMap.get(String(id));
      return el && el.isConnected ? el : null;
    },
    querySelector(sel) {
      const str = String(sel || '').trim();
      if (/^#[a-zA-Z0-9_-]+$/.test(str)) {
        const el = idMap.get(str.slice(1));
        return el && el.isConnected ? el : null;
      }
      return htmlEl.querySelector(str);
    },
    querySelectorAll(sel) {
      return htmlEl.querySelectorAll(sel);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      if (!docListeners.has(type)) return;
      docListeners.set(
        type,
        docListeners.get(type).filter((f) => f !== fn)
      );
    },
    dispatchEvent(ev = {}) {
      const type = ev.type;
      if (!type) return false;
      for (const fn of [...(docListeners.get(type) || [])]) {
        fn(ev);
      }
      return true;
    },
    loadFromIndexHtml() {
      const raw = fs.readFileSync(path.join(__dirname, '../src/index.html'), 'utf8');
      const bodyMatch = raw.match(/<body\b[^>]*>([\s\S]*)<\/body>/i);
      parseIntoParent(bodyMatch ? bodyMatch[1] : raw, bodyEl);
    }
  };

  htmlEl.ownerDocument = doc;
  headEl.ownerDocument = doc;
  bodyEl.ownerDocument = doc;
  htmlEl.appendChild(headEl);
  htmlEl.appendChild(bodyEl);

  return {
    doc,
    bodyEl,
    idMap,
    FakeElement,
    winListeners,
    docListeners,
    storageMap,
    localStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: (k) => storageMap.delete(k),
      clear: () => storageMap.clear()
    },
    parseSvg(str) {
      const root = new FakeElement('root');
      root.ownerDocument = doc;
      parseIntoParent(str, root);
      return {
        documentElement: root.children[0] || doc.createElement('svg'),
        querySelector: (s) => root.querySelector(s),
        querySelectorAll: (s) => root.querySelectorAll(s)
      };
    }
  };
}

async function runCoverage100UiAppTests() {
  console.log('================================================================');
  console.log('   COVERAGE SUITE 100: UI MODULES & APP ORCHESTRATION           ');
  console.log('================================================================');

  let total = 0;
  let passed = 0;
  let failed = 0;
  const tempDirs = [];

  async function check(name, fn) {
    total++;
    try {
      await fn();
      passed++;
      console.log(`  ✓ PASSED: ${name}`);
    } catch (err) {
      failed++;
      console.error(`  ✗ FAILED: ${name}: ${err?.stack || err}`);
      process.exitCode = 1;
    }
  }

  const savedKeys = [
    'window',
    'document',
    'THREE',
    'DOMParser',
    'Blob',
    'URL',
    'localStorage',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'ResizeObserver',
    'BroadcastChannel',
    'Event',
    'CustomEvent',
    'atob',
    'btoa',
    'setTimeout',
    'clearTimeout',
    'setInterval',
    'clearInterval',
    'TactileSpringPhysics',
    'ProceduralHardware',
    'ProceduralPbrMaterials',
    'PhenomenaShaders',
    'StorytellingRails',
    'NasaSpaceRocket3D',
    'OmniIcons',
    'OmniSafeDOM',
    'OmniPropertyGridView',
    'OmniWorkspaceTabView',
    'OmniCommandPaletteView',
    'OmniEdaResultView',
    'OmniEngineeringResultView',
    'OmniMeasurementHudView',
    'OmniBodeChartModel',
    'OmniMaterialsCatalogView',
    'OmniOpticsGlassLookupView',
    'OmniAiSurrogateTrainerView',
    'OmniHpcLocalDispatchView',
    'OmniDiagnosticsConsoleView',
    'OpticalInspectorUI',
    'SpiceOscilloscopeUI',
    'FlowsheetPfdUI',
    'KeymapManager',
    'KEYMAP_PROFILES',
    'DockingManager',
    'SpaceMouseController',
    'SketcherCanvas3D',
    'ViewportGizmos',
    'BlockDiagramUI',
    'SchematicLayoutUI',
    'Viewport3D',
    'EDAStudioUI',
    'LibertySTASignoffEngine',
    'omniEngAPI',
    'keymapManager',
    'omniAppState',
    'omniStorytelling',
    'storytellingRails',
    'viewport3D',
    'pidStudio',
    'omniSubmitComputeJob',
    'omniSubmitHpcJob',
    'omniAutoRemediate',
    'renderStenographerProposalCard',
    'refreshStenographerBadge',
    'omniSetSolverProgress',
    'omniMaturityReport',
    'omniProjectEvidence',
    'updateProjectHistoryUI',
    'initProjectPersistenceUI',
    'openNasaWbsModal',
    'openNasaShipSpecModal',
    '__omniSessionSolves',
    '__omniLastExportedStl',
    '__omniLastGerberExport',
    '__omniLastExportedObj',
    '__OMNI_APP_VERSION__',
    '__OMNI_TEST_MODE__',
    'OmniJobMonitor',
    'omniGizmos',
    'omniSketcher3D',
    'dockingManager',
    'spaceMouseController',
    '_omniHistoryKeybound',
    'OmniCommandPaletteView',
    'OmniWorkspaceTabView',
    'OmniEdaStudioUI',
    'COMMUNITY_SAMPLES',
    'PIDStudioUI',
    'omniSolverProgressState',
    'print',
    'electronAPI',
    'omnieng',
    '__omniLastObjExport'
  ];
  const savedGlobals = Object.create(null);
  const hadGlobal = Object.create(null);
  for (const key of savedKeys) {
    hadGlobal[key] = Object.hasOwn(global, key);
    savedGlobals[key] = global[key];
  }
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origSetTimeout = global.setTimeout;
  const origClearTimeout = global.clearTimeout;
  const origSetInterval = global.setInterval;
  const origClearInterval = global.clearInterval;
  const trackedTimeouts = new Set();
  const trackedIntervals = new Set();

  const env = createFakeDomEnvironment();
  const { doc, bodyEl, winListeners, docListeners } = env;
  const broadcastMessages = [];
  const broadcastRegistry = new Map();

  class FakeBroadcastChannel {
    constructor(name) {
      this.name = name;
      this.onmessage = null;
      this.closed = false;
      if (!broadcastRegistry.has(name)) broadcastRegistry.set(name, new Set());
      broadcastRegistry.get(name).add(this);
    }
    postMessage(msg) {
      broadcastMessages.push({ channel: this.name, msg });
      for (const ch of broadcastRegistry.get(this.name) || []) {
        if (ch !== this && !ch.closed && typeof ch.onmessage === 'function') {
          ch.onmessage({ data: msg });
        }
      }
    }
    close() {
      this.closed = true;
      broadcastRegistry.get(this.name)?.delete(this);
    }
    unref() {}
  }

  let windowOpenCalls = [];
  let windowClosed = false;
  const downloadedBlobs = [];
  const BaseUrlClass = savedGlobals.URL || URL;

  try {
    global.THREE = require('three');
    global.window = global;
    global.window.__OMNI_TEST_MODE__ = true;
    global.window.innerWidth = 1440;
    global.window.innerHeight = 900;
    global.window.location = { search: '' };
    global.window.open = (url, target, features) => {
      const win = {
        url,
        target,
        features,
        closed: false,
        focused: false,
        focus() {
          this.focused = true;
        }
      };
      windowOpenCalls.push(win);
      return win;
    };
    global.window.close = () => {
      windowClosed = true;
    };
    global.window.addEventListener = (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    };
    global.window.removeEventListener = (type, fn) => {
      if (!winListeners.has(type)) return;
      winListeners.set(
        type,
        winListeners.get(type).filter((f) => f !== fn)
      );
    };
    global.window.dispatchEvent = (ev) => {
      const type = typeof ev === 'string' ? ev : ev?.type;
      if (!type) return false;
      const evt =
        typeof ev === 'string'
          ? { type, preventDefault() {}, stopPropagation() {} }
          : { preventDefault() {}, stopPropagation() {}, ...ev };
      for (const fn of [...(winListeners.get(type) || [])]) {
        fn(evt);
      }
      return true;
    };
    global.document = doc;
    global.localStorage = env.localStorage;
    global.BroadcastChannel = FakeBroadcastChannel;
    global.requestAnimationFrame = () => 1;
    global.cancelAnimationFrame = () => {};
    global.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    global.Event =
      savedGlobals.Event ||
      class {
        constructor(type, init = {}) {
          this.type = type;
          this.bubbles = Boolean(init.bubbles);
        }
      };
    global.CustomEvent =
      savedGlobals.CustomEvent ||
      class {
        constructor(type, init = {}) {
          this.type = type;
          this.detail = init.detail || null;
        }
      };
    global.Blob = class {
      constructor(parts, opts = {}) {
        this.parts = parts;
        this.type = opts.type || 'text/plain';
      }
    };
    global.URL = class extends BaseUrlClass {
      static createObjectURL(blob) {
        const u = `blob:cov100/${downloadedBlobs.length}`;
        downloadedBlobs.push(blob);
        return u;
      }
      static revokeObjectURL() {}
    };
    global.DOMParser = class {
      parseFromString(str) {
        return env.parseSvg(str);
      }
    };
    const NativeBuffer = Buffer;
    global.atob = (b64) => NativeBuffer.from(String(b64), 'base64').toString('binary');
    global.btoa = (bin) => NativeBuffer.from(String(bin), 'binary').toString('base64');
    global.setTimeout = (fn, ms, ...args) => {
      const id = origSetTimeout(() => {
        trackedTimeouts.delete(id);
        fn(...args);
      }, ms);
      trackedTimeouts.add(id);
      return id;
    };
    global.clearTimeout = (id) => {
      trackedTimeouts.delete(id);
      return origClearTimeout(id);
    };
    global.setInterval = (fn, ms, ...args) => {
      const id = origSetInterval(fn, ms, ...args);
      trackedIntervals.add(id);
      return id;
    };
    global.clearInterval = (id) => {
      trackedIntervals.delete(id);
      return origClearInterval(id);
    };

    // Load UI prerequisites in clean order
    global.TactileSpringPhysics = require('../src/ui/tactile_spring_physics');
    global.ProceduralHardware = require('../src/ui/procedural_hardware');
    global.ProceduralPbrMaterials = require('../src/ui/procedural_pbr_materials');
    global.PhenomenaShaders = require('../src/ui/phenomena_shaders');
    global.StorytellingRails = require('../src/ui/storytelling_rails');
    global.NasaSpaceRocket3D = require('../src/ui/nasa_space_rocket_3d').NasaSpaceRocket3D;
    global.OmniIcons = require('../src/ui/icons');
    global.OmniSafeDOM = require('../src/ui/safe_dom');
    global.OmniPropertyGridView = require('../src/ui/property_grid_view');
    global.OmniMeasurementHudView = require('../src/ui/measurement_hud_view');
    global.OmniBodeChartModel = require('../src/ui/bode_chart_model');
    global.OmniEdaResultView = require('../src/ui/eda_result_view');
    global.OmniEngineeringResultView = require('../src/ui/engineering_result_view');
    global.OmniMaterialsCatalogView = require('../src/ui/materials_catalog_view');
    global.OmniOpticsGlassLookupView = require('../src/ui/optics_glass_lookup_view');
    global.OmniAiSurrogateTrainerView = require('../src/ui/ai_surrogate_trainer_view');
    global.OmniHpcLocalDispatchView = require('../src/ui/hpc_local_dispatch_view');
    global.OmniDiagnosticsConsoleView = require('../src/ui/diagnostics_console_view');
    global.KeymapManager = require('../src/ui/keymap_manager').KeymapManager;
    global.KEYMAP_PROFILES = require('../src/ui/keymap_manager').KEYMAP_PROFILES;
    global.DockingManager = require('../src/ui/docking_manager').DockingManager;
    global.ViewportGizmos = require('../src/ui/viewport_gizmos').ViewportGizmos;
    global.SketcherCanvas3D = require('../src/ui/sketcher_canvas_3d').SketcherCanvas3D;
    global.SpaceMouseController = require('../src/ui/spacemouse_controller').SpaceMouseController;
    global.Viewport3D = require('../src/ui/viewport3d').Viewport3D;

    // =========================================================================
    // CHECK 1: EDAStudioUI complete lifecycle, DOM events, errors & 3D push
    // =========================================================================
    await check('EDAStudioUI full synthesis->P&R->DRC->MCMM->GDSII->3D lifecycle & edge branches', async () => {
      const { EDAStudioUI } = require('../src/ui/eda_studio_ui');
      const {
        handleVerilogSynthesisRequest,
        handlePlaceAndRouteRequest,
        handleDrcRequest,
        handleGdsiiExportRequest
      } = require('../src/main/ipc/eda_ipc');
      const { MCMMStaticTimingEngine } = require('../src/core/eda/mcmm_sta_engine');
      const { ParasiticExtraction3D } = require('../src/core/eda/parasitic_extraction_3d');
      const { JobRequest } = require('../src/core/contracts/JobRequest');
      const { defaultEngineRegistry } = require('../src/core/contracts/engine_registry');
      const { SiliconLayoutGenerator } = require('../src/core/cad/silicon_layout_generator');

      const host = doc.createElement('div');
      host.id = 'eda-studio-test-host';
      bodyEl.appendChild(host);

      // Guard branches on invalid mount & missing document
      const unmounted = new EDAStudioUI({ autoMount: false, document: null });
      assert.strictEqual(unmounted.mount(null).success, false);
      assert.strictEqual(unmounted.setVerilogSource(12345), '12345');

      const noDocUi = new EDAStudioUI({ autoMount: false, document: { notADoc: true } });
      const origDoc = global.document;
      try {
        global.document = null;
        assert.strictEqual(noDocUi.mount({ appendChild() {} }).success, false);
      } finally {
        global.document = origDoc;
      }

      const statusEvents = [];
      const resultEvents = [];
      const loadedSolids = [];
      const fakeViewport = {
        loadSolidGeometry(geom, name) {
          loadedSolids.push({ geom, name });
          return { success: true, vertexCount: geom.attributes.position.count };
        }
      };

      const realApi = {
        synthesizeVerilog: async (source, opts) => handleVerilogSynthesisRequest(source, opts),
        edaPlaceAndRoute: async (payload) => handlePlaceAndRouteRequest(payload),
        runDRC: async (shapes, rules) => handleDrcRequest({ shapes, rules }),
        runMcmmSTA: async (opts) => ({ success: true, result: MCMMStaticTimingEngine.runMCMMAnalysis(opts) }),
        extractPex3D: async (opts) => ({ success: true, result: ParasiticExtraction3D.extractWireRC(opts) }),
        evaluateSignalIntegrityPower: async (req) => {
          const kind = req.kind === 'power' ? 'power' : 'signal';
          const operation = kind === 'power' ? 'analyze_ir_drop' : 'evaluate_crosstalk';
          const jobResult = await defaultEngineRegistry.dispatch(
            new JobRequest({ domain: 'eda', operation, parameters: req })
          );
          return { success: true, kind, outputData: jobResult.outputData, ...(jobResult.outputData || {}) };
        },
        exportGdsii: async (req) => handleGdsiiExportRequest(req)
      };

      const uiById = new EDAStudioUI('eda-studio-test-host');
      assert.strictEqual(uiById.mounted, true);
      uiById.destroy();

      const ui = new EDAStudioUI({
        container: host,
        document: doc,
        api: realApi,
        viewport: fakeViewport,
        SiliconLayoutGenerator,
        THREE: global.THREE,
        onStatus: (ev) => {
          statusEvents.push(ev);
          if (ev.level === 'ok') throw new Error('harmless callback throw');
        },
        onResult: (ev) => {
          resultEvents.push(ev);
          throw new Error('harmless result callback throw');
        }
      });
      assert.strictEqual(ui.mounted, true);
      // Blank-first (EDA): no preset auto-loads at boot; the explicit preset
      // selection immediately below is what loads a template.
      assert.strictEqual(ui.getSelectedPreset(), '');

      // Interactive DOM preset/editor/clock/node controls
      const secondPreset = EDAStudioUI.PRESETS[1].id;
      ui._elements.presetSelect.value = secondPreset;
      ui._elements.presetSelect.dispatchEvent({ type: 'change' });
      assert.strictEqual(ui.getSelectedPreset(), secondPreset);

      // Restore the explicit alu_4bit preset (PRESETS[0]) loaded by selection, not by boot default
      ui._elements.presetSelect.value = EDAStudioUI.PRESETS[0].id;
      ui._elements.presetSelect.dispatchEvent({ type: 'change' });

      // Full pipeline via API methods + click toolbar buttons
      const synthRes = await ui.runSynthesis({ clockPeriodNs: 8.0 });
      assert.strictEqual(synthRes.success, true);

      // Clock period change triggers signoff re-resolution
      ui._elements.clockInput.value = '4.5';
      ui._elements.clockInput.dispatchEvent({ type: 'change' });
      assert.strictEqual(ui.clockPeriodNs, 4.5);

      const pnrRes = await ui.runPlaceAndRoute();
      assert.strictEqual(pnrRes.success, true);

      // Trigger DRC with synthetic tiny shape to force violations + highlight buttons
      const drcRes = await ui.runDrc({
        shapes: [
          { id: 'bad_w', layer: 'Metal1', x: 1, y: 1, w: 0.05, h: 0.5 },
          { id: 'near_a', layer: 'Metal1', x: 5, y: 5, w: 1, h: 1 },
          { id: 'near_b', layer: 'Metal1', x: 6.02, y: 5, w: 1, h: 1 }
        ],
        rules: { minWidth: 0.22, minSpacing: 0.14, minArea: 0.05 }
      });
      assert.strictEqual(drcRes.success, true);
      assert.ok(drcRes.violationCount >= 1);
      const drcBtn = ui._elements.drcSlot.querySelector('.eda-drc-violation-btn');
      if (drcBtn) drcBtn.click();
      if (ui.lastCanvas) {
        ui.lastCanvas.dispatchEvent({ type: 'click', offsetX: 30, offsetY: 30 });
      }

      const mcmmRes = await ui.runMcmmAndSi();
      assert.strictEqual(mcmmRes.success, true);

      // Export binary GDSII with Blob download and header parsing
      const gdsRes = await ui.exportGdsii();
      assert.strictEqual(gdsRes.success, true);
      assert.strictEqual(gdsRes.downloaded, true);
      assert.ok(Array.isArray(gdsRes.headerBytes));

      // Push 3D with Generator + THREE.BufferGeometry
      const pushThree = await ui.push3DToViewport();
      assert.strictEqual(pushThree.success, true);

      // Push 3D with Generator + THREE=null (exercises gen.buildDieMeshData fallback)
      const pushNoThree = await ui.push3DToViewport({ THREE: {} });
      assert.strictEqual(pushNoThree.success, true);

      // Push 3D without Generator + WITH THREE + WITHOUT THREE (exercises buildProceduralDieGeometry both branches)
      const origGen = ui.SiliconLayoutGeneratorCtor;
      ui.SiliconLayoutGeneratorCtor = null;
      const savedWinGen = global.window.SiliconLayoutGenerator;
      global.window.SiliconLayoutGenerator = null;
      const gdsFallback = await ui.exportGdsii();
      assert.strictEqual(gdsFallback.success, true);
      assert.strictEqual((await ui.push3DToViewport({ THREE: global.THREE })).success, true);
      assert.strictEqual((await ui.push3DToViewport({ THREE: {} })).success, true);
      global.window.SiliconLayoutGenerator = savedWinGen;
      ui.SiliconLayoutGeneratorCtor = origGen;

      // Test GDSII base64 atob fallback when Buffer is shadowed & Blob unavailable
      const origBuf = global.Buffer;
      const origBlob = global.Blob;
      const origGdsFn = realApi.exportGdsii;
      try {
        const sampleB64 = origBuf.from([0, 6, 0, 2, 2, 88]).toString('base64');
        realApi.exportGdsii = async () => ({ success: true, base64: sampleB64, sizeBytes: 6 });
        global.Buffer = undefined;
        global.Blob = undefined;
        const gdsAtob = await ui.exportGdsii({ polygons: gdsFallback ? undefined : [] });
        assert.strictEqual(gdsAtob.success, true);
        assert.strictEqual(gdsAtob.downloaded, false);
      } finally {
        realApi.exportGdsii = origGdsFn;
        global.Buffer = origBuf;
        global.Blob = origBlob;
      }

      // Restore cached results on fresh instance + rtl/node change invalidation
      const ui2 = new EDAStudioUI({
        container: doc.createElement('div'),
        document: doc,
        api: realApi,
        SiliconLayoutGenerator
      });
      ui2.restoreCachedResults({
        lastSynthesis: ui.lastSynthesis,
        lastSignoff: ui.lastSignoff,
        lastLayout: ui.lastLayout,
        lastDrc: ui.lastDrc,
        lastMcmm: ui.lastMcmm,
        lastPex: ui.lastPex,
        lastSignalIntegrity: ui.lastSignalIntegrity,
        lastPowerIntegrity: ui.lastPowerIntegrity,
        lastGdsii: ui.lastGdsii,
        last3D: ui.last3D,
        lastStatus: 'Restored cache'
      });
      assert.strictEqual(ui2.lastStatus, 'Restored cache');
      ui2._elements.rtlEditor.value = 'module m(input a, output y); assign y = ~a; endmodule';
      ui2._elements.rtlEditor.dispatchEvent({ type: 'input' });
      ui2._elements.nodeSelect.value = 'sky130_fd_sc_hs';
      ui2._elements.nodeSelect.dispatchEvent({ type: 'change' });
      assert.strictEqual(ui2.foundryNode, 'sky130_fd_sc_hs');
      ui2.destroy();

      // Toolbar button error catch, missing API methods & stale-epoch cancellation
      const emptyApiUi = new EDAStudioUI({ container: doc.createElement('div'), document: doc, api: {} });
      assert.strictEqual((await emptyApiUi.runSynthesis()).success, false);
      assert.strictEqual((await emptyApiUi.runPlaceAndRoute()).success, false);
      emptyApiUi.lastSynthesis = ui.lastSynthesis;
      assert.strictEqual((await emptyApiUi.runPlaceAndRoute()).success, false);
      emptyApiUi.lastLayout = ui.lastLayout;
      assert.strictEqual((await emptyApiUi.runDrc()).success, false);
      assert.strictEqual((await emptyApiUi.exportGdsii()).success, false);
      assert.strictEqual((await emptyApiUi.push3DToViewport()).success, false);
      emptyApiUi._elements.buttons.btnSynth.click();
      emptyApiUi.destroy();

      // Rejection / error return / stale epoch checks
      const dSynth = createDeferred();
      const dPnr = createDeferred();
      const dDrc = createDeferred();
      const dMcmm = createDeferred();
      const dGds = createDeferred();
      const raceUi = new EDAStudioUI({
        container: doc.createElement('div'),
        document: doc,
        viewport: { loadSolidGeometry: () => ({ success: false, error: 'Rejected by viewport' }) },
        api: {
          synthesizeVerilog: () => dSynth.promise,
          edaPlaceAndRoute: () => dPnr.promise,
          runDRC: () => dDrc.promise,
          runMcmmSTA: () => dMcmm.promise,
          extractPex3D: async () => ({ success: true }),
          evaluateSignalIntegrityPower: async () => ({ success: true }),
          exportGdsii: () => dGds.promise
        }
      });
      const pSynth = raceUi.runSynthesis();
      raceUi._invalidateDownstream({ clearSynthesis: true });
      dSynth.resolve({ success: true });
      assert.strictEqual((await pSynth).stale, true);

      raceUi.lastSynthesis = ui.lastSynthesis;
      const pPnr = raceUi.runPlaceAndRoute();
      raceUi._invalidateDownstream({ clearSynthesis: true });
      dPnr.resolve({ success: true });
      assert.strictEqual((await pPnr).stale, true);

      raceUi.lastLayout = ui.lastLayout;
      const pDrc = raceUi.runDrc();
      raceUi._invalidateDownstream({ clearSynthesis: true });
      dDrc.resolve({ success: true });
      assert.strictEqual((await pDrc).stale, true);

      raceUi.lastSynthesis = ui.lastSynthesis;
      const pMcmm = raceUi.runMcmmAndSi();
      raceUi._invalidateDownstream({ clearSynthesis: true });
      dMcmm.resolve({ success: true });
      assert.strictEqual((await pMcmm).stale, true);

      raceUi.lastLayout = ui.lastLayout;
      const pGds = raceUi.exportGdsii();
      raceUi._invalidateDownstream({ clearSynthesis: true });
      dGds.resolve({ success: true, bytes: new Uint8Array([0, 6, 0, 2, 2, 88]) });
      assert.strictEqual((await pGds).stale, true);

      // Push 3D rejection + failure results
      raceUi.lastSynthesis = ui.lastSynthesis;
      raceUi.lastLayout = ui.lastLayout;
      const failPush = await raceUi.push3DToViewport();
      assert.strictEqual(failPush.success, false);
      const failUi = new EDAStudioUI({
        container: doc.createElement('div'),
        document: doc,
        api: {
          synthesizeVerilog: async () => ({ success: false, error: 'bad rtl' }),
          edaPlaceAndRoute: async () => ({ success: false, error: 'pnr err' }),
          runDRC: async () => ({ success: false, error: 'drc err' }),
          exportGdsii: async () => ({ success: false, error: 'gds err' })
        }
      });
      assert.strictEqual((await failUi.runSynthesis()).success, false);
      failUi.lastSynthesis = ui.lastSynthesis;
      assert.strictEqual((await failUi.runPlaceAndRoute()).success, false);
      failUi.lastLayout = ui.lastLayout;
      assert.strictEqual((await failUi.runDrc()).success, false);
      assert.strictEqual((await failUi.exportGdsii()).success, false);
      failUi.destroy();
      raceUi.destroy();
      ui.destroy();
      host.remove();
      assert.ok(loadedSolids.length >= 3);
      assert.ok(statusEvents.length > 0 && resultEvents.length > 0);
    });

    // =========================================================================
    // CHECK 2: SketcherCanvas3D, ViewportGizmos, SpaceMouseController
    // =========================================================================
    await check('SketcherCanvas3D, ViewportGizmos, and SpaceMouseController full branch coverage', async () => {
      // --- SketcherCanvas3D ---
      const skXZ = new global.SketcherCanvas3D({ plane: 'XZ' });
      const skYZ = new global.SketcherCanvas3D({ plane: 'YZ' });
      const customPlane = { origin: [1, 2, 3], normal: [0, 0, 1], uAxis: [1, 0, 0], vAxis: [0, 1, 0] };
      skXZ.setPlane(customPlane);
      assert.throws(() => skXZ.setPlane('INVALID_PLANE'), /Unsupported plane/);
      assert.throws(() => skXZ.setPlane(123), /Invalid plane specification/);

      // projectRayToPlane: hit, parallel (null), behind (null)
      assert.ok(Array.isArray(skYZ.projectRayToPlane({ origin: [5, 2, 4], direction: [-1, 0, 0] })));
      assert.strictEqual(skXZ.projectRayToPlane({ origin: [0, 0, 10], direction: [1, 0, 0] }), null);
      assert.strictEqual(skXZ.projectRayToPlane({ origin: [0, 0, 10], direction: [0, 0, 1] }), null);

      // Drafting lifecycle across all 4 tools + horizontal/vertical/diagonal snap + cancel on switch
      assert.strictEqual(skXZ.updateDrafting(1, 2), null);
      assert.strictEqual(skXZ.commitDrafting(1, 2), null);
      skXZ.startDrafting(0, 0);
      assert.strictEqual(skXZ.updateDrafting(5, 0.05).inferredConstraint, 'HORIZONTAL');
      const hLine = skXZ.commitDrafting(5, 0.05);
      assert.strictEqual(hLine.type, 'LINE');

      skXZ.startDrafting(10, 0);
      assert.strictEqual(skXZ.updateDrafting(10.05, 8).inferredConstraint, 'VERTICAL');
      skXZ.commitDrafting(10.05, 8);

      skXZ.startDrafting(0, 0);
      skXZ.setTool('circle'); // cancels active draft
      assert.strictEqual(skXZ.isDrafting, false);
      skXZ.startDrafting(2, 2);
      const circle = skXZ.commitDrafting(5, 6);
      assert.strictEqual(circle.type, 'CIRCLE');

      skXZ.setTool('arc');
      skXZ.startDrafting(1, 1);
      const arc = skXZ.commitDrafting(4, 1);
      assert.strictEqual(arc.type, 'ARC');

      skXZ.setTool('rectangle');
      skXZ.startDrafting(0, 0);
      const rect = skXZ.commitDrafting(10, 10);
      assert.strictEqual(rect.type, 'RECTANGLE');
      skXZ.startDrafting(1, 1);
      skXZ.setPlane('XY'); // cancels active draft
      assert.strictEqual(skXZ.exportConstraintGraph().entityCount >= 7, true);

      // --- ViewportGizmos ---
      let eventsSeen = [];
      const gizmos = new global.ViewportGizmos({
        mode: 'translate',
        position: [0, 0, 0],
        snappingEnabled: true,
        snapDistance: 0.5,
        snapAngleRad: Math.PI / 12,
        onTransformStart: (e) => eventsSeen.push(e.mode),
        onTransformDrag: (e) => eventsSeen.push(e.axis),
        onTransformEnd: (e) => eventsSeen.push(e.mode)
      });
      assert.throws(() => gizmos.setMode('shear'), /Invalid gizmo mode/);
      gizmos.setPosition([1, 2, 3]);
      gizmos.activeAxis = 'X';
      assert.strictEqual(gizmos.getGizmoGeometry().axes.X.color, '#ffffff');
      gizmos.setMode('rotate');
      gizmos.activeAxis = 'Y';
      assert.strictEqual(gizmos.getGizmoGeometry().axes.Y.type, 'ring');
      gizmos.activeAxis = 'Z';
      assert.strictEqual(gizmos.getGizmoGeometry().axes.Z.color, '#ffffff');
      gizmos.setMode('scale');
      gizmos.activeAxis = 'CENTER';
      assert.strictEqual(gizmos.getGizmoGeometry().axes.CENTER.color, '#ffffff');
      gizmos.activeAxis = null;

      // Hit tests: CENTER, X, Y, Z, miss, collinear segment fallback (denom <= 1e-12)
      gizmos.setPosition([0, 0, 0]);
      assert.strictEqual(gizmos.hitTest({ origin: [0, 0, 5], direction: [0, 0, -1] }), 'CENTER');
      assert.strictEqual(gizmos.hitTest({ origin: [0.8, 0, 5], direction: [0, 0, -1] }), 'X');
      assert.strictEqual(gizmos.hitTest({ origin: [0, 0.8, 5], direction: [0, 0, -1] }), 'Y');
      assert.strictEqual(gizmos.hitTest({ origin: [0, 5, 0.8], direction: [0, -1, 0] }), 'Z');
      assert.strictEqual(gizmos.hitTest({ origin: [20, 20, 20], direction: [0, 0, -1] }), null);
      assert.ok(
        Number.isFinite(
          gizmos._distanceRayToSegment({ origin: [-1, 0, 0], direction: [1, 0, 0] }, [0, 0, 0], [1, 0, 0])
        )
      );

      assert.strictEqual(gizmos.updateDrag([1, 1, 1]), null);
      assert.strictEqual(gizmos.endDrag(), null);

      gizmos.setMode('translate');
      gizmos.startDrag('X', [0, 0, 0]);
      gizmos.updateDrag([1.2, 0, 0]);
      gizmos.endDrag();
      gizmos.startDrag('Y', [0, 0, 0]);
      gizmos.updateDrag([0, 1.3, 0]);
      gizmos.endDrag();
      gizmos.startDrag('Z', [0, 0, 0]);
      gizmos.updateDrag([0, 0, 1.1]);
      gizmos.endDrag();
      gizmos.snappingEnabled = false;
      gizmos.startDrag('CENTER', [0, 0, 0]);
      gizmos.updateDrag([0.2, 0.3, 0.4]);
      gizmos.endDrag();

      gizmos.snappingEnabled = true;
      gizmos.setMode('rotate');
      for (const axis of ['X', 'Y', 'Z']) {
        gizmos.startDrag(axis, [0, 0, 0]);
        gizmos.updateDrag([0.6, 0.2, 0]);
        gizmos.endDrag();
      }
      gizmos.snappingEnabled = false;
      gizmos.startDrag('X', [0, 0, 0]);
      gizmos.updateDrag([0.5, 0, 0]);
      gizmos.endDrag();

      gizmos.setMode('scale');
      gizmos.startDrag('CENTER', [0, 0, 0]);
      gizmos.updateDrag([-100, -100, -100]); // clamps to 0.01
      gizmos.endDrag();
      assert.ok(eventsSeen.length >= 10);

      // --- SpaceMouseController ---
      const smNoVp = new global.SpaceMouseController(null);
      smNoVp.applyMotionToViewport();
      Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });
      assert.strictEqual(await smNoVp.requestDevice(), false);

      for (const errName of ['NotAllowedError', 'UnexpectedHardwareError']) {
        Object.defineProperty(globalThis, 'navigator', {
          value: {
            hid: {
              requestDevice: async () => {
                const e = new Error('err');
                e.name = errName;
                throw e;
              }
            }
          },
          configurable: true,
          writable: true
        });
        assert.strictEqual(await smNoVp.requestDevice(), false);
      }
      Object.defineProperty(globalThis, 'navigator', {
        value: { hid: { requestDevice: async () => [] } },
        configurable: true,
        writable: true
      });
      assert.strictEqual(await smNoVp.requestDevice(), false);

      let hidListeners = {};
      const fakeHidDev = {
        opened: false,
        productName: '',
        async open() {
          this.opened = true;
        },
        close() {
          this.opened = false;
        },
        addEventListener(type, fn) {
          hidListeners[type] = fn;
        }
      };
      Object.defineProperty(globalThis, 'navigator', {
        value: { hid: { requestDevice: async () => [fakeHidDev] } },
        configurable: true,
        writable: true
      });
      const smTargetOnly = new global.SpaceMouseController({
        target: { x: 0, y: 0, z: 0 },
        camera: { quaternion: { x: 0, y: 0, z: 0, w: 1 } },
        cameraDistance: 200,
        cameraAngle: { theta: 0.2, phi: 0.8 },
        updateCameraPosition() {}
      });
      assert.strictEqual(await smTargetOnly.requestDevice(), true);
      smTargetOnly.handleInputReport({ data: null, reportId: 1 });
      const buf1 = new ArrayBuffer(6);
      new DataView(buf1).setInt16(0, 100, true);
      new DataView(buf1).setInt16(2, -120, true);
      new DataView(buf1).setInt16(4, 2, true); // within deadband -> 0
      hidListeners.inputreport({ data: new DataView(buf1), reportId: 1 });
      const buf2 = new ArrayBuffer(6);
      new DataView(buf2).setInt16(0, 50, true);
      new DataView(buf2).setInt16(2, -60, true);
      new DataView(buf2).setInt16(4, 2, true);
      hidListeners.inputreport({ data: new DataView(buf2), reportId: 2 });

      // Spherical fallback without quaternion + panScreen viewport
      const smSpherical = new global.SpaceMouseController({
        target: { x: 0, y: 0, z: 0 },
        camera: {},
        cameraDistance: 200,
        cameraAngle: { theta: 0.2, phi: 0.8 }
      });
      smSpherical.simulateInput({ tx: 100, ty: -80, tz: 50, rx: 40, ry: -30, rz: 10 });
      const smPan = new global.SpaceMouseController({
        panScreen() {},
        updateCameraPosition() {},
        cameraDistance: 200,
        cameraAngle: { theta: 0, phi: 1.0 }
      });
      smPan.simulateInput({ tx: 40, ty: 40 });
      smTargetOnly.disconnect();
    });

    // =========================================================================
    // CHECK 3: panel_host, DockingManager, KeymapManager, PropertyGrid, FlowsheetPfdUI, InteractiveBlockCanvas
    // =========================================================================
    await check('panel_host, DockingManager, KeymapManager, PropertyGrid, FlowsheetPfd, BlockCanvas', async () => {
      // --- panel_host.js ---
      const panelTitleEl = doc.createElement('div');
      panelTitleEl.id = 'panel-title';
      const panelHostEl = doc.createElement('div');
      panelHostEl.id = 'panel-content-host';
      const dockBackBtn = doc.createElement('button');
      dockBackBtn.id = 'btn-dock-back';
      bodyEl.append(panelTitleEl, panelHostEl, dockBackBtn);

      global.window.location.search = `?panelId=modal-eda&title=Custom&slot=left&theme=dark&summary=${encodeURIComponent(JSON.stringify([{ label: 'Gate', value: 42 }]))}`;
      delete require.cache[require.resolve('../src/ui/panel_host')];
      require('../src/ui/panel_host');
      assert.strictEqual(panelTitleEl.textContent, 'CUSTOM');

      const peerCh = new FakeBroadcastChannel('omnieng-dock-sync');
      peerCh.postMessage(null);
      peerCh.postMessage({ type: 'theme-change', theme: 'light' });
      peerCh.postMessage({ type: 'panel-snapshot', panelId: 'modal-eda', theme: 'slate', rows: [] });
      global.window.dispatchEvent({ type: 'storage', key: 'omnieng.theme', newValue: 'light' });
      dockBackBtn.click();
      assert.strictEqual(windowClosed, true);
      peerCh.close();

      // Bad JSON in summary + replaceChildren missing
      panelHostEl.replaceChildren = undefined;
      global.window.location.search = '?panelId=modal-test&summary=NOT_JSON';
      delete require.cache[require.resolve('../src/ui/panel_host')];
      require('../src/ui/panel_host');
      panelTitleEl.remove();
      panelHostEl.remove();
      dockBackBtn.remove();

      // --- DockingManager ---
      const dock = new global.DockingManager();
      const pEl = doc.createElement('div');
      pEl.innerHTML =
        '<div class="telemetry-row"><span class="telemetry-label">L</span><span class="telemetry-value">V</span></div>' +
        '<table><tbody><tr><td>C1</td><td>C2</td></tr></tbody></table>' +
        '<div class="status-indicator">Ready</div>' +
        '<input id="in-txt" value="hello" /><input id="in-chk" type="checkbox" />';
      dock.registerPanel('p1', pEl, { title: 'Panel 1', preferredSlot: 'left' });
      dock.openPanel('p1');
      assert.strictEqual(dock.tearOffPanel('p1'), true);
      assert.strictEqual(windowOpenCalls.length, 1);
      assert.strictEqual(dock.tearOffPanel('p1'), true); // focuses existing window
      dock.registerPanel('p2', doc.createElement('div'), { title: '' });
      env.storageMap.set(
        dock.storageKey,
        JSON.stringify({
          p1: null,
          p2: { isOpen: true, slot: 'bad_slot', floatingBounds: { top: 20, left: 30, width: 400, height: 300 } }
        })
      );
      dock.restoreLayout();
      dock._syncChannel?.close?.();

      // --- KeymapManager ---
      const km = new global.KeymapManager();
      assert.strictEqual(km._applyViewportAction(null, null), false);
      assert.strictEqual(km._applyViewportAction('UNKNOWN_ACTION', {}), false);
      const spyCalls = [];
      const mockVp = {
        isClipping: false,
        clipAxis: 'x',
        clipOffset: 5,
        _zoomAtCursor: (d) => spyCalls.push(['zoom', d]),
        setCameraPreset: (p) => spyCalls.push(['preset', p]),
        resetCamera: () => spyCalls.push(['reset']),
        togglePerspOrtho: () => spyCalls.push(['persp']),
        setGizmoMode: (m) => spyCalls.push(['gizmo', m]),
        toggleQuadView: () => spyCalls.push(['quad']),
        setViewMode: (m) => spyCalls.push(['view', m]),
        setClippingPlane: (e) => spyCalls.push(['clip', e]),
        toggleMeasureTool: () => spyCalls.push(['measure']),
        panScreen: (dx, dy) => spyCalls.push(['pan', dx, dy]),
        ensureAnimationLoop: () => spyCalls.push(['anim'])
      };
      for (const act of [
        'ACTION_ZOOM_IN',
        'ACTION_ZOOM_OUT',
        'ACTION_VIEW_FRONT',
        'ACTION_VIEW_BACK',
        'ACTION_VIEW_TOP',
        'ACTION_VIEW_BOTTOM',
        'ACTION_VIEW_RIGHT',
        'ACTION_VIEW_LEFT',
        'ACTION_VIEW_ISO',
        'ACTION_FIT_ALL',
        'ACTION_TOGGLE_PERSP_ORTHO',
        'ACTION_TRANSLATE_SELECTION',
        'ACTION_ROTATE_SELECTION',
        'ACTION_SCALE_SELECTION',
        'ACTION_TOGGLE_QUAD_VIEW',
        'ACTION_VIEW_SOLID',
        'ACTION_VIEW_WIREFRAME',
        'ACTION_VIEW_XRAY',
        'ACTION_TOGGLE_SECTION_CLIP',
        'ACTION_TOGGLE_CALIPER_MEASURE'
      ]) {
        assert.strictEqual(km._applyViewportAction(act, mockVp), true);
      }
      // Fallback branches without _zoomAtCursor / panScreen / resetCamera
      const minVp = {
        cameraDistance: 200,
        target: { x: 0, y: 0, z: 0 },
        updateCameraPosition() {},
        setCameraPreset() {},
        toggleProjection() {}
      };
      km._applyViewportAction('ACTION_ZOOM_IN', minVp);
      km._applyViewportAction('ACTION_ZOOM_OUT', minVp);
      km._applyViewportAction('ACTION_FIT_VIEWPORT', minVp);
      km._applyViewportAction('ACTION_TOGGLE_PERSP_ORTHO', minVp);
      km.applyViewportShortcut({ code: 'ArrowLeft', key: 'ArrowLeft', target: { tagName: 'INPUT' } }, mockVp);
      km.applyViewportShortcut({ code: 'KeyA', key: 'a', shiftKey: true, preventDefault() {} }, minVp);
      km.applyViewportShortcut({ code: 'ArrowRight', key: 'ArrowRight', preventDefault() {} }, mockVp);
      km.applyViewportShortcut({ code: 'ArrowUp', key: 'ArrowUp', preventDefault() {} }, mockVp);
      km.applyViewportShortcut({ code: 'ArrowDown', key: 'ArrowDown', preventDefault() {} }, mockVp);
      km.applyViewportShortcut({ code: 'Equal', key: '=', preventDefault() {} }, mockVp);
      km.applyViewportShortcut({ code: 'Minus', key: '-', preventDefault() {} }, mockVp);
      assert.strictEqual(
        km.importCustomBindings(JSON.stringify({ profile: 'solidworks', bindings: { K: 'ACTION_ZOOM_IN' } })),
        true
      );
      assert.strictEqual(km.importCustomBindings('{bad'), false);
      assert.strictEqual(km.getBinding('K'), 'ACTION_ZOOM_IN');
      const prevLS = global.localStorage;
      global.localStorage = {
        getItem() {
          throw new Error('denied');
        },
        setItem() {
          throw new Error('denied');
        }
      };
      km.saveToStorage();
      km.restoreFromStorage();
      global.localStorage = prevLS;

      // --- PropertyGridView ---
      const pg3d = global.OmniPropertyGridView.createPropertyGridElements(doc, {
        name: 'Thruster',
        is3D: true,
        userData: {
          partNumber: 'PN-1',
          materialName: 'Inconel 718',
          massKg: 12.4,
          performanceTelemetry: {
            ispVacuumS: 365,
            chamberTemperatureK: 3400,
            cStarMS: 1850,
            bartzPeakHeatFluxMWm2: 65
          },
          shockCellSpacingM: 0.42,
          planckRadiantEmittanceMWm2: 1.5
        },
        position: { x: 1, y: 2, z: 3 },
        dimensions: { width: 10, height: 20, depth: 30 }
      });
      assert.ok(pg3d.some((el) => el.className?.includes('pgrid-telemetry-section')));
      const pg2d = global.OmniPropertyGridView.createPropertyGridElements(doc, {
        is3D: false,
        position: { x: 5, y: 6 },
        width: 80,
        height: 40
      });
      assert.ok(pg2d.length >= 3);

      // --- FlowsheetPfdUI ---
      const { FlowsheetPfdUI } = require('../src/ui/flowsheet_pfd_ui');
      const pfdHost = doc.createElement('div');
      pfdHost.id = 'pfd-test-host';
      bodyEl.appendChild(pfdHost);
      const pfd = new FlowsheetPfdUI('pfd-test-host', null);
      const dPfd = createDeferred();
      pfd.setSolveCallback(() => dPfd.promise);
      pfd.render({
        success: true,
        iterations: 3,
        overallMassBalanceClosure: 1e-6,
        overallEnergyBalanceClosure: 2e-6,
        balances: { ok: true },
        streams: [
          { id: 'S1', pressureBar: 5, vaporFraction: 2, temperatureC: 25, molarFlowKmolH: 10, composition: { A: 1 } }
        ],
        units: [null, { id: 'U1' }, { name: 'Mixer', type: 'MIXER' }]
      });
      pfdHost.querySelector('#btn-solve-flowsheet').click(); // empty json msg
      const ta = pfdHost.querySelector('#flowsheet-json-input');
      ta.value = '{bad';
      ta.dispatchEvent({ type: 'input' });
      pfdHost.querySelector('#btn-solve-flowsheet').click();
      pfdHost.querySelector('#btn-load-example-flowsheet').click();
      pfdHost.querySelector('#btn-solve-flowsheet').click();
      dPfd.reject(new Error('solver crash'));
      await new Promise((r) => setTimeout(r, 15));
      pfd.render({ streams: [null], units: [] });
      assert.ok(pfdHost.textContent.includes('No stream records were supplied.'));
      pfdHost.remove();

      // --- InteractiveBlockCanvasEngine ---
      const { InteractiveBlockCanvasEngine } = require('../src/ui/interactive_block_canvas');
      const ibc = new InteractiveBlockCanvasEngine();
      const b1 = ibc.createBlock('B1 & <1>', 'Gain "A"', 10, 20);
      const outP = b1.addOutputPort('out');
      const b2 = ibc.createBlock('B2', "Scope 'B'", 200, 50);
      const inP = b2.addInputPort('in');
      assert.deepStrictEqual(b1.getPortPosition('unknown'), { x: 10, y: 20 });
      ibc.selectedBlock = b1;
      ibc.connectPorts(outP.id, inP.id);
      bodyEl.classList.add('theme-light');
      const svgLight = ibc.renderToSVG(-5, 0);
      assert.ok(svgLight.includes('&amp;'));
      bodyEl.classList.remove('theme-light');
      const svgDark = ibc.renderToSVG(640, 360);
      assert.ok(svgDark.includes('width="640"'));
      assert.strictEqual(ibc.removeBlock('missing'), false);
      assert.strictEqual(ibc.removeBlock('B1 & <1>'), true);
      assert.strictEqual(ibc.selectedBlock, null);
    });

    // =========================================================================
    // CHECK 4: OpticalInspectorUI, SpiceOscilloscopeUI, OmniEdaResultView, BodeChartModel
    // =========================================================================
    await check('OpticalInspectorUI, SpiceOscilloscopeUI, EdaResultView & BodeChartModel edge branches', async () => {
      const { OpticalInspectorUI } = require('../src/ui/optical_inspector_ui');
      const { SpiceOscilloscopeUI } = require('../src/ui/spice_oscilloscope_ui');

      // --- OpticalInspectorUI ---
      const optHost = doc.createElement('div');
      optHost.id = 'opt-test-host';
      bodyEl.appendChild(optHost);
      const opt = new OpticalInspectorUI('opt-test-host');
      assert.strictEqual(opt.hasMountedForm(), false);
      opt.captureDraftInputs();
      opt.render({
        surfaces: [{ radius: 0, thickness: 5, nTransmitted: 1.5, clearRadius: 10 }, {}],
        aperture: 2.0,
        wavelengthNm: 550,
        spotDiagram: {
          rmsRadiusMm: 0.015,
          centroidX: 0,
          centroidY: 0,
          spots: [{ x: 0.002, y: 0.001 }, null, { x: NaN, y: 0 }]
        },
        mtf: {
          frequencies: [0, 30, 60],
          tangentialMTF: [1, 0.7, 0.4],
          sagittalMTF: [1, 0.8, 0.5],
          diffractionLimitMTF: [1, 0.9, 0.75]
        }
      });
      bodyEl.classList.add('theme-light');
      doc.dispatchEvent(new global.CustomEvent('omni:theme-change'));
      bodyEl.classList.remove('theme-light');
      for (const cid of ['canvas-spot-diagram', 'canvas-mtf-curve']) {
        const c = doc.getElementById(cid);
        if (c) {
          c.dispatchEvent({ type: 'mousedown', button: 0, clientX: 50, clientY: 50 });
          c.dispatchEvent({ type: 'mousemove', clientX: 70, clientY: 60 });
          c.dispatchEvent({ type: 'wheel', deltaX: 5, deltaY: 10, deltaMode: 0, preventDefault() {} });
          c.dispatchEvent({
            type: 'wheel',
            deltaX: 0,
            deltaY: -120,
            wheelDeltaY: 120,
            clientX: 40,
            clientY: 40,
            preventDefault() {}
          });
          c.dispatchEvent({ type: 'mouseup' });
          c.dispatchEvent({ type: 'dblclick' });
        }
      }
      global.window.dispatchEvent('blur');
      optHost.remove();
      doc.dispatchEvent(new global.CustomEvent('omni:theme-change')); // triggers isConnected === false detach

      // --- SpiceOscilloscopeUI ---
      const spHost = doc.createElement('div');
      spHost.id = 'spice-test-host';
      bodyEl.appendChild(spHost);
      const dSpice1 = createDeferred();
      let spCalls = 0;
      const sp = new SpiceOscilloscopeUI('spice-test-host', () =>
        ++spCalls === 1 ? dSpice1.promise : Promise.reject(new Error('sp crash'))
      );
      sp.render();
      sp.renderResult({
        success: true,
        analysis: { stepS: 0.001 },
        warnings: ['flat test'],
        transient: { time: [0, 0, 2], nodes: { n1: [3.3, 3.3, 3.3], 0: [0, 0, 0] } }
      });
      bodyEl.classList.add('theme-light');
      doc.dispatchEvent(new global.CustomEvent('omni:theme-change'));
      bodyEl.classList.remove('theme-light');
      const spCanvas = spHost.querySelector('#canvas-oscilloscope-screen');
      spCanvas.dispatchEvent({ type: 'mousedown', button: 0, clientX: 20, clientY: 20 });
      spCanvas.dispatchEvent({ type: 'mousemove', clientX: 50, clientY: 30 });
      spCanvas.dispatchEvent({ type: 'wheel', deltaX: 4, deltaY: 4, deltaMode: 0, preventDefault() {} });
      spCanvas.dispatchEvent({ type: 'wheel', deltaY: -120, wheelDeltaY: 120, shiftKey: true, preventDefault() {} });
      spCanvas.dispatchEvent({ type: 'mouseleave' });
      spCanvas.dispatchEvent({ type: 'dblclick' });
      const spTa = spHost.querySelector('#spice-request-json');
      spTa.value = JSON.stringify({ analysis: { type: 'tran' }, components: [] });
      spTa.dispatchEvent({ type: 'input' });
      const spForm = spHost.querySelector('#spice-request-form');
      spForm.dispatchEvent({ type: 'submit' });
      spForm.dispatchEvent({ type: 'submit' }); // supersedes req1 and rejects req2
      dSpice1.resolve({ success: false });
      await new Promise((r) => setTimeout(r, 15));
      spHost.remove();
      doc.dispatchEvent(new global.CustomEvent('omni:theme-change'));

      // --- OmniEdaResultView ---
      assert.strictEqual(
        global.OmniEdaResultView.resolveSignoff({ success: true, gates: [] }, { clockPeriodNs: 4 }).source,
        'local-engine'
      );
      assert.strictEqual(
        global.OmniEdaResultView.resolveSignoff(
          {
            success: true,
            gates: [{ id: 'U1', cell: 'INV', inputs: { a: 'in' }, output: 'out' }],
            signoff: {
              status: 'computed',
              clockPeriodNs: 5,
              clockSkewNs: 0,
              effectiveSkewNs: 0,
              pathLaunch: 'primary-input',
              setupConstraintNs: 0.08,
              criticalPathDelayNs: 1.0,
              setup: { dataArrivalTimeNs: 1.0, passed: true },
              hold: { status: 'not applicable' }
            }
          },
          { clockPeriodNs: 3, clockSkewNs: 0.2, setupConstraintNs: 0.1 }
        ).success,
        true
      );
      const edaHost = doc.createElement('div');
      bodyEl.appendChild(edaHost);
      const layRes = global.OmniEdaResultView.renderEdaLayoutResult(
        {
          coreWidthUm: 40,
          coreHeightUm: 30,
          placements: [{ id: 'U1', x: 5, y: 5, width: 8, height: 6 }],
          shapes: [{ id: 's1', layer: 'Metal1', x: 2, y: 2, w: 4, h: 4 }],
          violations: [{ type: 'SPACING', shapeId: 's1', severity: 'ERR' }]
        },
        doc,
        edaHost
      );
      global.OmniEdaResultView.highlightDrcViolation(layRes.canvas, layRes.layoutModel.violations[0].id);
      edaHost.remove();

      // --- BodeChartModel ---
      assert.strictEqual(
        global.OmniBodeChartModel.fromAnalyzerResult({
          validationLevel: 'experimental',
          bodePoints: [
            { omegaRadS: 1, magnitudeDb: 0, phaseDeg: -45 },
            { omegaRadS: 1, magnitudeDb: -3, phaseDeg: -90 }
          ]
        }).success,
        false
      );
      assert.strictEqual(
        global.OmniBodeChartModel.fromAnalyzerResult({
          validationLevel: 'experimental',
          gainMarginDb: Infinity,
          bodePoints: [
            { omegaRadS: 1, magnitudeDb: 0, phaseDeg: 0 },
            { omegaRadS: 10, magnitudeDb: -20, phaseDeg: -90 }
          ]
        }).success,
        false
      );
    });

    // =========================================================================
    // CHECK 5: Shaders, ProceduralHardware, PBR, Rocket Fallback & Viewport3D
    // =========================================================================
    await check('PhenomenaShaders, ProceduralHardware, NasaSpaceRocket3D & Viewport3D complete coverage', async () => {
      // Shaders & Hardware & PBR
      const plumeMat = global.PhenomenaShaders.createSupersonicPlumeMaterial({
        shockCount: 5,
        coreColor: 0xff5500,
        machFrequency: 6,
        shockCellSpacingM: 0.5,
        exitMach: 3.2,
        plumeTempK: 2400
      });
      assert.ok(plumeMat.uniforms.u_exitMach === undefined, 'u_exitMach must not be a dead shader uniform (FIP-32)');
      assert.ok(plumeMat.uniforms.u_visualFrequency.value === 6, 'machFrequency must drive u_visualFrequency');
      global.PhenomenaShaders.createCausticBeamShaderMaterial(new global.THREE.Color(0x00ff00), 3.0);
      global.PhenomenaShaders.createThermalMirageMaterial(new global.THREE.Color(0xff0000), 25);

      global.ProceduralHardware.createKnurledCylinder(8, 6, 24, 0xff8800);
      global.ProceduralHardware.createKnurledCylinder(8, 6, new global.THREE.MeshStandardMaterial(), 20);
      global.ProceduralHardware.createFastenerArray([{ x: 1, y: 2, z: 3, rotX: 0.2, rotY: 0.3, rotZ: 0.4 }]);
      global.ProceduralHardware.createCoilSpring(8, 1.0, 40, 6, 'x', 0x38bdf8);
      global.ProceduralHardware.createCoilSpring(8, 40, 6, 1.0, 0x38bdf8, 'z');
      global.ProceduralHardware.createWeldBead([
        new global.THREE.Vector3(0, 0, 0),
        new global.THREE.Vector3(5, 2, 0),
        new global.THREE.Vector3(10, 0, 0)
      ]);
      const savD = global.document;
      try {
        global.document = undefined;
        assert.strictEqual(global.ProceduralPbrMaterials.createBrushedMetalNormalMap({ width: 16, height: 16 }), null);
      } finally {
        global.document = savD;
      }

      // NasaSpaceRocket3D fallback path
      const rocketBuilder = new global.NasaSpaceRocket3D();
      rocketBuilder.getRocketCadGenerator = () => null;
      const gRocket = new global.THREE.Group();
      rocketBuilder.buildAssembly('engine_macro', gRocket, {
        ProceduralHardware: global.ProceduralHardware,
        ProceduralPbrMaterials: global.ProceduralPbrMaterials,
        PhenomenaShaders: global.PhenomenaShaders
      });
      assert.ok(gRocket.children.length > 0);

      // Viewport3D comprehensive interactions & CAD scenes
      const vpCanvas = doc.createElement('canvas');
      vpCanvas.id = 'viewport-canvas';
      vpCanvas.width = 800;
      vpCanvas.height = 600;
      vpCanvas.clientWidth = 800;
      vpCanvas.clientHeight = 600;
      const statsEl = doc.createElement('div');
      statsEl.id = 'viewport-stats';
      const navCube = doc.createElement('div');
      navCube.id = 'nav-cube';
      const faceFront = doc.createElement('div');
      faceFront.className = 'cube-face';
      faceFront.setAttribute('data-view', 'front');
      navCube.appendChild(faceFront);
      const measHud = doc.createElement('div');
      measHud.id = 'measurement-hud';
      bodyEl.append(vpCanvas, statsEl, navCube, measHud);

      const vp = new global.Viewport3D('viewport-canvas');
      vp.renderSmartphoneAssembly3D(75, 8.2, 160);
      vp.renderPressureVessel3D({
        shellLength: 100,
        shellDiameter: 44,
        cutaway: false,
        explodeFactor: 0.5,
        designPressureBar: 30,
        designTempC: 210
      });
      vp.renderPressureVessel3D(80, 42, 22);
      vp.renderTurbofan3D({ cutaway: false, bypassRatio: 10.5, fanBlades: 20, explodeFactor: 0.5 });
      vp.renderNasaSpaceRocket3D('engine_macro');
      vp.renderNasaSpaceRocket3D('spacecraft_interior');
      vp.renderCameraLens3D(new global.THREE.Group(), [], 1.8, 0.25, 85);
      vp.renderCameraLens3D(50, 2.0, 0.2, false, false);
      vp.renderCameraLensMaster3D(new global.THREE.Group(), [], 1.4, 0.2);
      vp.renderDrone3D({ armLength: 90, rpm: 9000 });
      vp.renderPipingLoop3D({ straightLength: 50, loopWidth: 12, pipeDiameter: 8 });

      // Ortho, Quad view, panScreen, zoomAtCursor, viewCube, tween, animate
      assert.strictEqual(vp.togglePerspOrtho(), true);
      vp.panScreen(20, 15);
      vp._zoomAtCursor(-120);
      assert.strictEqual(vp.togglePerspOrtho(), false);
      vp.setQuadView(true);
      vp._cursorClient = { x: 100, y: 100 };
      vp.panScreen(10, 10); // topCamera ortho branch
      vp._zoomAtCursor(-120);
      vp._cursorClient = { x: 700, y: 500 };
      vp._zoomAtCursor(-120); // rightCamera
      vp._cursorClient = { x: 100, y: 500 };
      vp._zoomAtCursor(-120); // frontCamera
      vp.setQuadView(false);

      faceFront.click();
      vp.tweenCameraToDirection([0, 0, -1]); // anti-parallel path
      for (let i = 0; i < 65; i++) vp.animate();

      // Mouse/wheel/drag-box/gizmo/select/delete interactions
      vp.setGizmoMode('rotate');
      vp.setGizmoMode('invalid');
      const boxMesh = new global.THREE.Mesh(
        new global.THREE.BoxGeometry(10, 10, 10),
        new global.THREE.MeshStandardMaterial()
      );
      boxMesh.userData = { partName: 'Bracket', wbsId: 'WBS-1', entityName: 'Structure', materialName: 'Al 6061-T6' };
      const groupSolid = new global.THREE.Group();
      groupSolid.add(boxMesh);
      vp.currentMesh = groupSolid;
      vp.currentSolid = boxMesh;
      vp.scene.add(groupSolid);
      vp.selectPart(boxMesh);
      vp.updateSelectedPart({
        position: { x: 1, y: 2, z: 3 },
        rotation: { x: 10, y: 20, z: 30 },
        scale: { x: 1.1, y: 1.1, z: 1.1 },
        materialName: 'Ti-6Al-4V',
        name: 'BracketV2'
      });
      vp._selectFromDragBox();
      vpCanvas.dispatchEvent({ type: 'mousedown', button: 0, clientX: 400, clientY: 300 });
      global.window.dispatchEvent({ type: 'mousemove', clientX: 450, clientY: 340 });
      global.window.dispatchEvent({ type: 'mouseup' });
      vpCanvas.dispatchEvent({ type: 'wheel', deltaX: 5, deltaY: 5, deltaMode: 0, preventDefault() {} });
      vpCanvas.dispatchEvent({
        type: 'wheel',
        deltaX: 0,
        deltaY: -120,
        wheelDeltaY: 120,
        ctrlKey: true,
        preventDefault() {}
      });
      vp.deleteSelectedPart();

      // Measure tool + FEA + Physics card + colormap + toolpath
      vp.toggleMeasureTool(true);
      vp.addMeasurePoint(new global.THREE.Vector3(0, 0, 0));
      vp.addMeasurePoint(new global.THREE.Vector3(NaN, 0, 0));
      vp.addMeasurePoint(new global.THREE.Vector3(0, 0, 0));
      vp.addMeasurePoint(new global.THREE.Vector3(3, 4, 0));

      vp.currentMesh = groupSolid;
      vp.currentSolid = boxMesh;
      const pickRes = vp.pickSolidFaceAt(0, 0);
      if (pickRes.success) {
        const card = vp._interactiveState().physicsCard.element;
        card.querySelector('.physics-card-fix')?.click();
        card.querySelector('.physics-card-pressure')?.click();
        const feaRes = await vp.solveInteractiveFEA({ divisions: [2, 2, 2] });
        if (feaRes.success) {
          vp.applyDeformedResult(feaRes, { colormap: 'viridis' });
          vp.applyDeformedResult(feaRes, { colormap: 'rainbow' });
        }
        card.querySelector('.physics-card-close')?.click();
      }
      assert.strictEqual(vp.assignBoundaryCondition({ faceId: 'missing', type: 'Fixed Support' }).success, false);
      assert.strictEqual(vp.assignBoundaryCondition({ faceId: 0, type: 'Unknown' }).success, false);
      assert.strictEqual(
        vp.runToolpath3D({
          layers: [
            [
              { x: 0, y: 0, z: 0 },
              { coords: [5, 0, 0], type: 'cut' }
            ]
          ]
        }).success,
        true
      );
      assert.strictEqual(vp.runToolpath3D(null).success, false);
      vp.pauseTransient();
      vpCanvas.remove();
      statsEl.remove();
      navCube.remove();
      measHud.remove();
    });

    // =========================================================================
    // CHECK 6: Remaining Bucket 3 Views (SchematicLayout, BlockDiagram, Diagnostics, Storytelling, AI, HPC, OpticsGlass, Materials, WebGPU, Icons, SafeDOM, Wizards)
    // =========================================================================
    await check('Remaining Bucket 3 UI modules edge & interaction coverage', async () => {
      const { SchematicLayoutUI } = require('../src/ui/schematic_layout_ui');
      delete require.cache[require.resolve('../src/ui/block_diagram_ui')];
      require('../src/ui/block_diagram_ui');
      const BlockDiagramUI = global.window.BlockDiagramUI;

      const schCanvas = doc.createElement('canvas');
      schCanvas.id = 'sch-canvas-100';
      const bdCanvas = doc.createElement('canvas');
      bdCanvas.id = 'bd-canvas-100';
      bodyEl.append(schCanvas, bdCanvas);

      const sch = new SchematicLayoutUI('sch-canvas-100');
      const addedSch = sch.addComponent('NAND2');
      schCanvas.dispatchEvent({
        type: 'mousedown',
        button: 0,
        clientX: addedSch.data.x + 10,
        clientY: addedSch.data.y + 10
      });
      global.window.dispatchEvent({ type: 'mousemove', clientX: addedSch.data.x + 40, clientY: addedSch.data.y + 30 });
      global.window.dispatchEvent({ type: 'mouseup' });
      schCanvas.dispatchEvent({ type: 'wheel', deltaX: 5, deltaY: 5, deltaMode: 0, preventDefault() {} });
      schCanvas.dispatchEvent({ type: 'wheel', deltaY: -120, wheelDeltaY: 120, ctrlKey: true, preventDefault() {} });
      sch.destroy();

      const bd = new BlockDiagramUI('bd-canvas-100');
      bd.loadModel({
        blocks: [
          { id: 'b1', type: 'gain', x: 50, y: 50, params: { k: 2 } },
          { id: 'b2', type: 'scope', x: 250, y: 50, params: {} }
        ],
        connections: []
      });
      // Click output port of b1 (50 + 150 = 200, 50 + 37.5 = 87.5) and wire to b2
      bdCanvas.dispatchEvent({ type: 'mousedown', button: 0, clientX: 200, clientY: 87.5 });
      global.window.dispatchEvent({ type: 'mousemove', clientX: 250, clientY: 87.5 });
      global.window.dispatchEvent({ type: 'mouseup', clientX: 250, clientY: 87.5 });
      // Drop wire without valid target too
      bdCanvas.dispatchEvent({ type: 'mousedown', button: 0, clientX: 200, clientY: 87.5 });
      global.window.dispatchEvent({ type: 'mouseup', clientX: 5, clientY: 5 });
      bdCanvas.dispatchEvent({ type: 'wheel', deltaX: 5, deltaY: 5, deltaMode: 0, preventDefault() {} });
      bd.destroy();
      schCanvas.remove();
      bdCanvas.remove();

      // StorytellingRails
      const tourBtn = doc.createElement('button');
      tourBtn.id = 'btn-storytelling-play';
      bodyEl.appendChild(tourBtn);
      const rails = global.StorytellingRails.createController({
        viewport3d: {
          controls: { target: { set() {} } },
          cameraAngle: { theta: 0.2, phi: 0.8 },
          cameraDistance: 200,
          updateCameraPosition() {},
          sectionCutEnabled: false,
          toggleSectionCut() {}
        }
      });
      rails.setStage(1);
      rails.startTour(25);
      await new Promise((r) => setTimeout(r, 35));
      rails.pauseTour();
      tourBtn.remove();

      // AI Surrogate Trainer, HPC Local Dispatch, Optics Glass, Materials Catalog
      const r1 = doc.createElement('div');
      bodyEl.appendChild(r1);
      global.OmniAiSurrogateTrainerView.mount(doc, r1, {
        aiTrainSurrogate: async () => ({
          success: true,
          model: { weights: [1] },
          initialLoss: 1.2,
          finalLoss: 0.01,
          converged: true,
          lossHistory: [1.2, 0.01]
        }),
        aiPredictSurrogate: async () => ({ success: true, predictions: [[3.1415]] })
      });
      r1.querySelectorAll('button')[0].click(); // train
      await new Promise((r) => setTimeout(r, 10));
      const numInputs = r1.querySelectorAll('input');
      numInputs[0].value = '1';
      numInputs[1].value = '2';
      r1.querySelectorAll('button')[1].click(); // predict
      await new Promise((r) => setTimeout(r, 10));
      assert.ok(r1.textContent.includes('3.1415'));

      global.OmniHpcLocalDispatchView.mount(doc, r1, {
        hpcLocalDispatch: async () => ({
          success: true,
          jobId: 'j1',
          status: 'COMPLETED',
          provider: 'local',
          scheduler: 'worker',
          transitions: [{ from: 'queued', to: 'running', event: 'start', at: '2026-01-01T12:00:00Z' }],
          result: { relativeResidual: 1e-8, checksum: 'abcdef0123456789', iterations: 5, converged: true },
          executionDurationMs: 4
        })
      });
      r1.querySelector('button').click();
      await new Promise((r) => setTimeout(r, 10));

      global.OmniOpticsGlassLookupView.mount(doc, r1, {
        opticsGlassLookup: async () => ({
          success: true,
          glasses: [
            {
              name: 'N-BK7',
              supplier: 'SCHOTT',
              nd: 1.5168,
              Abbe_Vd: 64.17,
              sellmeier: { B: [1], C: [0.01] },
              dndTPerK: 1e-6,
              provenance: { manufacturer: 'SCHOTT', note: 'Ref' }
            },
            { name: 'SF11', supplier: 'SCHOTT', nd: 1.78 }
          ]
        })
      });
      await new Promise((r) => setTimeout(r, 10));
      const glassSel = r1.querySelector('select');
      glassSel.value = 'SF11';
      glassSel.dispatchEvent({ type: 'change' });

      global.OmniMaterialsCatalogView.mount(doc, r1, {
        materialsCatalogQuery: async () => ({
          success: true,
          cards: [{ id: 'AL', name: 'Al 6061', source: { reference: '' } }]
        })
      });
      await new Promise((r) => setTimeout(r, 10));
      const slider = r1.querySelector('input[type="range"]');
      slider.value = '400';
      slider.dispatchEvent({ type: 'change' });
      const searchIn = r1.querySelector('input[type="text"]');
      searchIn.value = 'Al';
      searchIn.dispatchEvent({ type: 'input' });
      r1.remove();

      const { HighCapacityWebGPUViewport } = require('../src/ui/viewport3d_webgpu');
      Object.defineProperty(globalThis, 'navigator', {
        value: {
          gpu: {
            requestAdapter: async () => {
              throw new Error('no gpu');
            }
          }
        },
        configurable: true,
        writable: true
      });
      const wgpu = new HighCapacityWebGPUViewport('missing');
      assert.strictEqual(await wgpu.checkGPUCapabilities(), false);
      assert.strictEqual(wgpu.createInstancedPartMesh('p', {}, [{ x: 1, y: 2, z: 3 }]).totalPolygons > 0, true);
      global.OmniIcons.hydrateAll({});
      const sd = doc.createElement('div');
      global.OmniSafeDOM.appendSafeInlineMarkup(sd, 'A<strong>B</strong><br/>C');
      assert.strictEqual(global.OmniEngineeringResultView.renderOpticsEstimateResult({}, doc, null).success, false);
    });

    await check('Check 7: Bucket 3 deep branch and uncovered function polish', async () => {
      // 7a. EDAStudioUI remaining functions & branches (toolbar wrappers, DRC empty/item click, MCMM negative slack/fallbacks,
      // procedural die fallback & _buildGdsPolygonsFallback & non-THREE buffer getters)
      const { EDAStudioUI } = require('../src/ui/eda_studio_ui');
      const slgPath = require.resolve('../src/core/cad/silicon_layout_generator');
      const origSlgMod = require.cache[slgPath];
      const origSlgExports = origSlgMod ? origSlgMod.exports : null;
      const root7 = doc.createElement('div');
      bodyEl.appendChild(root7);
      const savedThree7 = global.THREE;
      try {
        if (origSlgMod) origSlgMod.exports = {};

        // Snake-case API adapter + signed negative Int16 GDS stream record
        const negStream = Buffer.from([
          0x00,
          0x06,
          0x00,
          0x02,
          0x02,
          0x58, // HEADER
          0x00,
          0x0c,
          0x10,
          0x03,
          0xff,
          0x9c,
          0xff,
          0x9c,
          0x00,
          0x64,
          0x00,
          0x64, // XY with -100
          0x00,
          0x04,
          0x04,
          0x00 // ENDEL
        ]).toString('base64');

        const snakeApi = {
          eda_synthesize_verilog: async (p) => ({
            success: true,
            moduleName: 'mod_snake',
            verilogSource: p.verilogSource,
            gates: [{ id: 'g1', type: 'AND' }],
            wires: [{ id: 'w1', from: 'a', to: 'b' }]
          }),
          eda_place_and_route: async () => ({
            success: true,
            die: { x: 0, y: 0, width: 120, height: 100 },
            placement: {
              placedCells: [{ id: 'c1', name: 'INV', x: 5, y: 5, width: 12, height: 10 }],
              shapes: []
            },
            routing: { segments: [{ x1: 5, y1: 10, x2: 40, y2: 10, layer: 'M1' }] },
            shapes: []
          }),
          eda_run_drc: async () => ({
            success: true,
            ruleCount: 4,
            violations: [] // clean 0-violation path
          }),
          eda_run_mcmm_sta: async () => ({
            success: true,
            corners: [{ name: 'WC', voltageV: 0.85, tempC: 125, setupSlackNs: -0.25, holdSlackNs: -0.05 }],
            worstSetupSlackNs: -0.25,
            worstHoldSlackNs: -0.05
          }),
          eda_extract_pex_3d: async () => {
            throw new Error('PEX down');
          },
          eda_evaluate_signal_integrity_power: async () => ({ success: false, error: 'SI unavailable' }),
          eda_export_gdsii: async () => ({
            success: true,
            libName: '   ', // hits sanitizeGdsName fallback -> TOP_CELL
            bytesBase64: negStream,
            sizeBytes: 22
          })
        };

        let last3dGroup = null;
        let lastLoadedGeom = null;
        const ui7 = new EDAStudioUI({
          container: root7,
          document: doc,
          api: snakeApi,
          SiliconLayoutGenerator: null,
          THREE: global.THREE,
          viewport: {
            clearMesh() {},
            setCurrentMesh(g) {
              last3dGroup = g;
            },
            loadSolidGeometry(geom) {
              lastLoadedGeom = geom;
              return { success: true };
            },
            setViewportStats() {},
            resetCamera() {}
          }
        });
        assert.strictEqual(ui7.mounted, true);

        // Exercise setVerilogSource & mounted toolbar buttons directly
        const setStr = ui7.setVerilogSource('module custom_m(input a, output y); assign y = a; endmodule');
        assert.strictEqual(setStr.includes('custom_m'), true);
        ui7._elements.presetSelect?.dispatchEvent({ type: 'change' });
        for (const btn of root7.querySelectorAll('button')) {
          const txt = (btn.textContent || '').toLowerCase();
          if (
            txt.includes('synth') ||
            txt.includes('p&r') ||
            txt.includes('place') ||
            txt.includes('drc') ||
            txt.includes('mcmm') ||
            txt.includes('gds')
          ) {
            btn.click();
            await new Promise((r) => setTimeout(r, 10));
          }
        }
        // Reset button if present
        ui7._elements.resetBtn?.click?.();
        ui7._elements.synthBtn?.click?.();
        await new Promise((r) => setTimeout(r, 12));
        ui7._elements.pnrBtn?.click?.();
        await new Promise((r) => setTimeout(r, 12));
        ui7._elements.drcBtn?.click?.();
        await new Promise((r) => setTimeout(r, 12));
        ui7._elements.mcmmBtn?.click?.();
        await new Promise((r) => setTimeout(r, 12));
        ui7._elements.gdsBtn?.click?.();
        await new Promise((r) => setTimeout(r, 12));

        // Plain THREE object WITHOUT BufferGeometry to cover fallback geometry getters (L2012-2024)
        ui7.THREE = {
          Group: savedThree7.Group,
          Mesh: savedThree7.Mesh,
          MeshStandardMaterial: savedThree7.MeshStandardMaterial
        };
        global.THREE = ui7.THREE;
        ui7._elements.push3dBtn?.click?.();
        await new Promise((r) => setTimeout(r, 12));
        const checkGeom =
          lastLoadedGeom || last3dGroup?.children?.find((m) => m.geometry?.attributes?.position?.getX)?.geometry;
        if (checkGeom?.attributes?.position?.getX) {
          assert.strictEqual(Number.isFinite(checkGeom.attributes.position.getX(0)), true);
          assert.strictEqual(Number.isFinite(checkGeom.attributes.position.getY(0)), true);
          assert.strictEqual(Number.isFinite(checkGeom.attributes.position.getZ(0)), true);
          assert.strictEqual(Number.isFinite(checkGeom.index?.getX?.(0) ?? 0), true);
        }
        ui7.THREE = savedThree7;
        global.THREE = savedThree7;

        // DRC violation item click + missing MCMM/PEX/SI APIs + restoreCachedResults null/populated
        ui7.api = {
          edaRunDrc: async () => ({
            success: true,
            violations: [
              {
                rule: 'M1.W',
                message: 'Min width',
                shapeIds: ['cell_0', 'c1'],
                bounds: { x: 2, y: 2, width: 10, height: 10 }
              }
            ]
          })
        };
        await ui7.runDrc();
        const drcBtn7 = ui7._elements.drcSlot?.querySelector('.eda-drc-violation-btn');
        drcBtn7?.click();
        await ui7.runMcmmAndSi();
        ui7.cache = {};
        ui7.restoreCachedResults();
        ui7.destroy();
        assert.strictEqual(new EDAStudioUI(null).mounted, false);
      } finally {
        global.THREE = savedThree7;
        if (origSlgMod) origSlgMod.exports = origSlgExports;
        root7.remove();
      }

      // 7b. Viewport3D & NasaSpaceRocket3D & ProceduralHardware & PhenomenaShaders & ProceduralPbrMaterials
      const { Viewport3D } = require('../src/ui/viewport3d');
      const vpHost = doc.createElement('div');
      vpHost.id = 'vp7-host';
      vpHost.style.width = '800px';
      vpHost.style.height = '500px';
      bodyEl.appendChild(vpHost);
      const hud7 = doc.createElement('div');
      hud7.id = 'measurement-hud';
      bodyEl.appendChild(hud7);

      const badVp = new Viewport3D('does-not-exist-999');
      assert.strictEqual(badVp.canvas, null);
      badVp.onResize();
      badVp.updateCameraPosition();
      badVp.animate();

      const vp7 = new Viewport3D('vp7-host');
      vp7.setNavToolMode('pan');
      vp7.setNavToolMode('zoom');
      vp7.setNavToolMode('orbit');
      vp7.setNavToolMode('select');
      vp7.setGizmoMode('rotate');
      vp7.setGizmoMode('scale');
      vp7.setGizmoMode('translate');
      vp7.setGizmoMode('invalid_mode');
      vp7.togglePerspOrtho();
      vp7.togglePerspOrtho();
      vp7.toggleQuadView();
      vp7._getQuadCameraAt(0.1, 0.1);
      vp7._getQuadCameraAt(0.9, 0.1);
      vp7._getQuadCameraAt(0.1, 0.9);
      vp7._getQuadCameraAt(0.9, 0.9);
      vp7.panScreen(10, -5);
      vp7.toggleQuadView();
      vp7.onResize();
      vp7.setCameraPreset('top');
      vp7.setCameraPreset('front');
      vp7.setCameraPreset('right');
      vp7.setCameraPreset('back');
      vp7.setCameraPreset('left');
      vp7.setCameraPreset('bottom');
      vp7.setCameraPreset('iso');
      vp7.tweenCameraToDirection(new THREE.Vector3(1, 1, 1));

      // All 3D domain renderers + exploded/cutaway variants
      vp7.renderCameraLens3D({ fStop: 2.8, cutaway: false, explodeFactor: 0.25, showRays: false });
      vp7.renderCameraLens3D({ fStop: 8, cutawayAngle: Math.PI, explodeFactor: 0, showRays: true });
      vp7.renderCameraLensMaster3D({ fStop: 4, cutawayAngle: Math.PI / 2, explodeFactor: 0.2, showRays: true });
      vp7.renderDrone3D({ armLength: 140, rpm: 9500 });
      vp7.renderPipingLoop3D({ straightLength: 60, loopWidth: 14, pipeDiameter: 7 });
      vp7.renderPipingLoop3D(40, 10, 6);
      vp7.renderPressureVessel3D({ shellLength: 120, shellDiameter: 50, designPressureBar: 25 });
      vp7.renderRaptorTestStand3D();
      vp7.renderTurbofan3D({ bypassRatio: 8.5, fanBlades: 22 });
      vp7.renderNasaSpaceRocket3D('engine_macro');
      vp7.renderNasaSpaceRocket3D('spacecraft_interior');
      vp7.renderNasaSpaceRocket3D('full_stack');

      const box7 = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10), new THREE.MeshStandardMaterial());
      box7.userData = { isEngineeringPart: true, isPickableSolid: true, partName: 'Box7', materialName: 'Al' };
      const grp7 = new THREE.Group();
      grp7.add(box7);
      vp7.currentMesh = grp7;
      vp7.currentSolid = box7;
      vp7.scene.add(grp7);
      vp7.selectPart(box7);
      assert.strictEqual(vp7.getPartProperties(box7)?.name, 'Box7');
      assert.strictEqual(vp7.getPartProperties(null), null);
      vp7.updateSelectedPart({
        position: { x: 1, y: 2, z: 3 },
        scale: { x: 1.1, y: 1.1, z: 1.1 },
        material: 'Ti-6Al-4V'
      });
      vp7.updateTransform({ position: [1, 0, 0], rotation: [0, 0.1, 0], scale: [1.2, 1.2, 1.2] });
      vp7.selectPart(null);
      vp7.deselectPart();
      vp7.deleteSelectedPart();
      vp7.toggleMeasureTool(true);
      vp7.addMeasurePoint(new THREE.Vector3(0, 0, 0));
      vp7.addMeasurePoint(new THREE.Vector3(10, 0, 0));
      vp7.toggleMeasureTool(false);
      vp7.loadTransientDropData({
        frames: [
          { timeMs: 0, positionZ_mm: 50, inContact: false, contactResponseIndex: 0, acceleration_G: 1 },
          { timeMs: 5, positionZ_mm: 0, inContact: true, contactResponseIndex: 0.8, acceleration_G: 120 }
        ]
      });
      vp7.renderTransientFrame(1);
      await vp7.playTransient();
      vp7.pauseTransient();
      vp7.resetTransient();
      assert.strictEqual(vp7.openPhysicsCard(box7).success, false);
      vp7.loadSolidGeometry(new THREE.BoxGeometry(10, 10, 10), 'SolidBox7');
      const facePick7 = vp7.pickSolidFaceAt(0, 0);
      if (facePick7.success) {
        vp7.assignBoundaryCondition({ faceId: facePick7.faceId, type: 'Fixed Support' });
        vp7.assignBoundaryCondition({ faceId: facePick7.faceId, type: 'Pressure Load', magnitude: 5 });
        const fea7 = await vp7.solveInteractiveFEA({ divisions: [2, 2, 2] });
        if (fea7.success) vp7.applyDeformedResult(fea7, { colormap: 'turbo' });
        assert.strictEqual(Boolean(vp7.getInteractiveCaeSummary()), true);
        vp7.closePhysicsCard();
      }
      vp7.renderFEAStressHeatmap('high', 220);
      vp7.renderToolpath3D([
        [
          { x: 0, y: 0, z: 0 },
          { x: 10, y: 0, z: 0, type: 'cut' }
        ]
      ]);
      vp7.runToolpath3D([
        [
          { x: 0, y: 0, z: 0 },
          { x: 5, y: 5, z: 0, type: 'cut' }
        ]
      ]);
      vp7.setTheme('light');
      vp7.setTheme('dark');
      vp7._onThemeChange?.({ detail: { theme: 'light' } });
      vp7.setViewportStats('Ready');
      vp7.clearMesh();
      vpHost.remove();
      hud7.remove();

      // Procedural hardware + PBR + Phenomena shaders
      assert.strictEqual(Boolean(global.ProceduralHardware.createBallBearingAssembly(8, 20, 8, 8)), true);
      assert.strictEqual(Boolean(global.ProceduralHardware.createRetainingRing(12)), true);
      assert.strictEqual(Boolean(global.ProceduralHardware.createCotterPin(2, 18)), true);
      const dial = global.ProceduralHardware.createDialGauge(20);
      if (typeof dial?.setNeedleValue === 'function') dial.setNeedleValue(65);
      assert.strictEqual(Boolean(global.ProceduralPbrMaterials.createMicroScratchRoughnessMap()), true);
      assert.strictEqual(Boolean(global.ProceduralPbrMaterials.createAnodizedAluminumMaterial()), true);
      assert.strictEqual(Boolean(global.ProceduralPbrMaterials.createTurnedStainlessSteelMaterial()), true);
      assert.throws(() => global.ProceduralPbrMaterials.createOpticalArCoatingMaterial(), TypeError);
      assert.strictEqual(Boolean(global.ProceduralPbrMaterials.createOpticalArCoatingMaterial(1.52)), true);
      assert.strictEqual(Boolean(global.PhenomenaShaders.createCausticBeamMaterial()), true);
      assert.strictEqual(Boolean(global.PhenomenaShaders.createThermalShimmerMaterial()), true);
      const { NasaSpaceRocket3D } = require('../src/ui/nasa_space_rocket_3d');
      assert.strictEqual(
        Boolean(new NasaSpaceRocket3D().buildAssembly('full_stack', new THREE.Group()).partsList),
        true
      );

      // 7c. OpticalInspectorUI + SpiceOscilloscopeUI + EdaResultView + FlowsheetPfdUI + BodeChartModel fallbacks
      const optBox = doc.createElement('div');
      optBox.id = 'opt7-host';
      bodyEl.appendChild(optBox);
      const optNoCtx = new global.OpticalInspectorUI(optBox);
      optNoCtx.setInputRequest({
        surfaces: [
          {
            radius: 50,
            zVertex: 0,
            clearRadius: 12,
            nIncident: 1,
            nTransmitted: 1.5,
            conic: 0,
            asphericCoeffs: [0, 0, 0, 0]
          },
          {
            radius: -50,
            zVertex: 5,
            clearRadius: 12,
            nIncident: 1.5,
            nTransmitted: 1,
            conic: 0,
            asphericCoeffs: [0, 0, 0, 0]
          }
        ],
        entrancePupilRadiusMm: 5,
        pupilPlaneZMm: 0,
        wavelengthUm: 0.55,
        numRings: 3,
        raysPerRing: 6,
        fieldAngleDeg: 0,
        sensorZMm: 55,
        fStop: 2.8,
        maxFrequencyLpMm: 100
      });
      optNoCtx.render(null);
      assert.strictEqual(Number.isFinite(optNoCtx.readInputRequest().wavelengthUm), true);
      const surfIn = optBox.querySelector('#optical-surfaces-input');
      if (surfIn) surfIn.value = '{bad';
      assert.throws(() => optNoCtx.readInputRequest(), /valid JSON/);
      if (surfIn) surfIn.value = '[]';
      assert.throws(() => optNoCtx.readInputRequest(), /at least two/);
      optNoCtx.render({
        success: true,
        surfaces: [],
        spotData: { spots: [{ x: NaN, y: 0 }] },
        mtfData: { frequencies: [0, 10], tangentialMTF: [1, 0.5], sagittalMTF: [1, 0.5], diffractionLimitMTF: [1, 0.5] }
      });
      for (const c of optBox.querySelectorAll('canvas')) c._disable2d = true;
      optNoCtx._drawSpotDiagram();
      optNoCtx._drawMTFCurve();
      const spotC = optBox.querySelector('#canvas-spot-diagram');
      if (spotC) {
        spotC._customRect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
        spotC.dispatchEvent({ type: 'mousemove', clientX: 5, clientY: 5 });
        spotC.dispatchEvent({ type: 'mousedown', clientX: 5, clientY: 5, button: 0 });
        spotC.dispatchEvent({ type: 'mousemove', clientX: 15, clientY: 10 });
        spotC.dispatchEvent({ type: 'mouseup' });
        spotC.dispatchEvent({ type: 'wheel', deltaY: 120, preventDefault() {} });
      }
      new global.OpticalInspectorUI(null).render({});
      optBox.remove();

      const spiceBox = doc.createElement('div');
      spiceBox.id = 'spice7-host';
      bodyEl.appendChild(spiceBox);
      const spice = new global.SpiceOscilloscopeUI(spiceBox, async () => {
        throw new Error('spice boom');
      });
      assert.strictEqual(spice.hasMountedForm(), false);
      spice.render();
      assert.strictEqual(spice.hasMountedForm(), true);
      spice.renderResult({ success: true, transient: { time: [0, 0.001], nodes: { V1: [1, 2] } } });
      const badJsonIn = spiceBox.querySelector('#spice-request-json');
      if (badJsonIn) badJsonIn.value = '{not json';
      spiceBox.querySelector('#spice-request-form')?.dispatchEvent({ type: 'submit', preventDefault() {} });
      if (badJsonIn) badJsonIn.value = '{"analysis":{"type":"tran"},"components":[]}';
      spiceBox.querySelector('#spice-request-form')?.dispatchEvent({ type: 'submit', preventDefault() {} });
      await new Promise((r) => setTimeout(r, 10));
      new global.SpiceOscilloscopeUI(null).render();
      spiceBox.remove();

      const edaR1 = doc.createElement('div');
      bodyEl.appendChild(edaR1);
      global.OmniEdaResultView.renderVerilogResult(
        { success: true, moduleName: 'm', gateCount: 1, totalArea_um2: 10, gates: [] },
        doc,
        edaR1
      );
      const fakeLayC = doc.createElement('canvas');
      fakeLayC.getContext = () => ({
        save() {},
        restore() {},
        fillRect() {},
        strokeRect() {},
        fillText() {},
        beginPath() {},
        moveTo() {},
        lineTo() {},
        closePath() {},
        fill() {},
        stroke() {}
      });
      fakeLayC.getBoundingClientRect = undefined;
      const layoutM7 = global.OmniEdaResultView.buildLayoutModel({
        coreWidthUm: 20,
        coreHeightUm: 20,
        placements: [{ id: 'c1', x: 0, y: 0, width: 10, height: 10, layer: 'Metal1' }],
        shapes: [{ id: 's1', layer: 'Metal1', x: 1, y: 1, w: 5, h: 5 }]
      });
      global.OmniEdaResultView.renderLayoutCanvas(fakeLayC, layoutM7);
      fakeLayC.dispatchEvent({ type: 'click', clientX: 5, clientY: 5 });
      edaR1.remove();

      const flBox = doc.createElement('div');
      bodyEl.appendChild(flBox);
      const fl = new global.FlowsheetPfdUI(flBox);
      fl.setSolveCallback(null);
      fl.render({ streams: [{ name: 'S1', temperatureK: NaN, pressurePa: 1e5, composition: {} }], converged: false });
      flBox.querySelector('form, button')?.click?.();
      new global.FlowsheetPfdUI(null).render({});
      flBox.remove();

      const bodeModel = global.OmniBodeChartModel.fromAnalyzerResult({
        validationLevel: 'experimental',
        bodePoints: [
          { omegaRadS: 1, magnitudeDb: 0, phaseDeg: -5 },
          { omegaRadS: 10, magnitudeDb: -20, phaseDeg: -85 }
        ]
      });
      assert.strictEqual(bodeModel.success, true);
      global.OmniBodeChartModel.render(null, doc, { points: [] });

      // 7d. Small views & utilities polish
      const mHud = doc.createElement('div');
      bodyEl.appendChild(mHud);
      assert.strictEqual(global.OmniMeasurementHudView.renderMeasurementHud(null, doc, {}).success, false);
      assert.strictEqual(
        global.OmniMeasurementHudView.renderMeasurementHud(mHud, doc, { phase: 'anchored', point: null }).success,
        true
      );
      assert.strictEqual(
        global.OmniMeasurementHudView.renderMeasurementHud(mHud, doc, { phase: 'result', distance: -1 }).success,
        true
      );
      assert.strictEqual(
        global.OmniMeasurementHudView.renderMeasurementHud(mHud, doc, { phase: 'unknown' }).success,
        true
      );
      assert.strictEqual(
        global.OmniMeasurementHudView.render(mHud, doc, { distanceMm: 42.5, deltaX: 1, deltaY: 2, deltaZ: 3 }).success,
        true
      );
      mHud.remove();

      const s1 = new global.TactileSpringPhysics.TactileSpring1D({ initialValue: 0 });
      s1.setPreset('CRITICALLY_DAMPED');
      s1.setPreset('SPRINGY_SNAP');
      s1.setPreset('HEAVY_INSTRUMENT');
      s1.setPreset('STIFF');
      s1.setTarget(10);
      assert.strictEqual(s1.getTarget(), 10);
      s1.setValue(5);
      assert.strictEqual(s1.getValue(), 5);
      assert.strictEqual(Number.isFinite(s1.getVelocity()), true);
      assert.strictEqual(s1.isSettled(), false);
      const s2 = new global.TactileSpringPhysics.TactileSpring2D();
      s2.setPreset('STIFF');
      s2.setValue(1, 1);
      s2.setTarget(2, 3);
      s2.update(0.016);
      assert.strictEqual(Number.isFinite(s2.getValues().x), true);
      assert.strictEqual(s2.isSettled(), false);
      const s3 = new global.TactileSpringPhysics.TactileSpringFollower3D();
      s3.setPreset?.('CRITICALLY_DAMPED');
      s3.update(0);

      assert.strictEqual(global.OmniPropertyGridView.readOptionalNumberInput(null), null);
      assert.strictEqual(global.OmniPropertyGridView.readOptionalNumberInput({ value: ' 12.5 ' }), 12.5);
      assert.strictEqual(global.OmniPropertyGridView.readOptionalNumberInput({ value: 'bad' }), null);

      const km7 = new global.KeymapManager('CATIA_V5');
      assert.strictEqual(km7.getProfilesList().length > 0, true);
      km7.setCustomBinding('ACTION_FIT_VIEWPORT', 'KeyF');
      assert.strictEqual(typeof km7.exportCustomBindings(), 'string');
      km7.importCustomBindings('{bad');
      km7.resetCustomBindings();
      km7.setProfile('SIEMENS_NX');

      const vBox = doc.createElement('div');
      bodyEl.appendChild(vBox);
      global.OmniAiSurrogateTrainerView.mount(doc, vBox, {
        aiTrainSurrogate: async () => ({ success: false, error: { message: 'train fail' } }),
        aiPredictSurrogate: async () => ({ success: false, error: { message: 'pred fail' } })
      });
      vBox.querySelectorAll('button').forEach((b) => b.click());
      await new Promise((r) => setTimeout(r, 10));

      global.OmniHpcLocalDispatchView.mount(doc, vBox, {
        hpcLocalDispatch: async () => ({ success: false, error: { message: 'hpc err' }, transitions: [] })
      });
      vBox.querySelector('button')?.click();
      await new Promise((r) => setTimeout(r, 10));

      global.OmniOpticsGlassLookupView.mount(doc, vBox, {
        opticsGlassLookup: async () => ({ success: false, glasses: [] })
      });
      await new Promise((r) => setTimeout(r, 10));

      global.OmniMaterialsCatalogView.mount(doc, vBox, {
        materialsCatalogQuery: async () => ({ success: false, cards: [] })
      });
      await new Promise((r) => setTimeout(r, 10));

      const diag7 = global.OmniDiagnosticsConsoleView.mount?.(doc, vBox, {
        getTelemetry: async () => {
          throw new Error('tel err');
        },
        verifyLedger: async () => ({ success: false }),
        getProposals: async () => ({ success: false })
      });
      await new Promise((r) => setTimeout(r, 10));
      diag7?.selectTab?.('invalid');
      vBox.remove();

      const { HighCapacityWebGPUViewport } = require('../src/ui/viewport3d_webgpu');
      const wgpu7 = new HighCapacityWebGPUViewport({ canvasId: 'vp7-wgpu' });
      wgpu7.setZebraStriping(true);
      wgpu7.performFrustumCulling([]);
      assert.strictEqual(wgpu7.renderedPolygonsCount, null);
      assert.strictEqual(typeof wgpu7.getTelemetry(), 'object');

      const { ViewportGizmos } = require('../src/ui/viewport_gizmos');
      const g7 = new ViewportGizmos();
      assert.strictEqual(g7.startDrag(null), false);
      g7.endDrag();
      const { SketcherCanvas3D } = require('../src/ui/sketcher_canvas_3d');
      const sk7 = new SketcherCanvas3D();
      assert.strictEqual(sk7.commitDrafting(0, 0), null);
      const { SpaceMouseController } = require('../src/ui/spacemouse_controller');
      const sm7 = new SpaceMouseController();
      sm7.handleInputReport({ reportId: 1, data: new DataView(new ArrayBuffer(4)) });
      sm7.applyMotionToViewport(null);
    });

    // =========================================================================
    // CHECK 8: Bucket 1 (src/ui/app.js) full boot, UI handlers, modals, commands & probes
    // =========================================================================
    await check('Bucket 1: app.js complete boot, studios, modals, commands, keymaps & diagnostic probes', async () => {
      bodyEl.replaceChildren();
      doc.loadFromIndexHtml();

      global.window.OmniCommandPaletteView = require('../src/ui/command_palette_view');
      global.window.OmniWorkspaceTabView = require('../src/ui/workspace_tab_view');
      delete require.cache[require.resolve('../src/ui/block_diagram_ui')];
      require('../src/ui/block_diagram_ui');
      global.window.SchematicLayoutUI = require('../src/ui/schematic_layout_ui').SchematicLayoutUI;
      global.window.EDAStudioUI = require('../src/ui/eda_studio_ui').EDAStudioUI;
      global.window.OmniEdaStudioUI = global.window.EDAStudioUI;
      global.window.FlowsheetPfdUI = require('../src/ui/flowsheet_pfd_ui').FlowsheetPfdUI;
      global.window.OpticalInspectorUI = require('../src/ui/optical_inspector_ui').OpticalInspectorUI;
      global.window.SpiceOscilloscopeUI = require('../src/ui/spice_oscilloscope_ui').SpiceOscilloscopeUI;
      global.window.PIDStudioUI = class {
        constructor(id) {
          this.id = id;
          this.elements = { templateSelect: doc.createElement('select') };
          this.sheets = [{}];
          this.isMaximized = false;
        }
        render() {}
        async generate() {}
        _showSheet() {}
        _toggleMaximize() {
          this.isMaximized = true;
        }
        _fitZoom() {}
        destroy() {}
      };
      global.window.COMMUNITY_SAMPLES = [
        { id: 's1', name: 'Bracket Sample', studio: 'consumer', category: 'CAD', params: { cadWidth: 80 } }
      ];
      global.window.print = () => {};

      // Invoke-capturing sketcher solver mock: every payload is deep-cloned
      // at call time (app.js passes live state by reference) and the solver
      // echoes its input points back trivially ("solved" points = input).
      const sketcherSolveCalls = [];

      const mockApiBase = {
        getFeatureMaturity: async () => ({
          success: true,
          domains: { cad: { state: 'experimental' }, fea: { state: 'experimental' } }
        }),
        getCommunitySamples: async () => ({ success: true, samples: global.window.COMMUNITY_SAMPLES }),
        verifyLedger: async () => ({ success: true, valid: true, entryCount: 4, daemonConnected: false }),
        getProposals: async () => ({ success: true, proposals: [] }),
        evaluateProposal: async () => ({ success: true, status: 'approved' }),
        executeTool: async () => ({ success: true, result: { applied: true } }),
        processAIPrompt: async () => ({
          success: true,
          summary: 'Mock AI plan',
          actions: [{ type: 'param', key: 'lensFStop', value: 2.8, label: 'Set f/2.8' }]
        }),
        auditRecordAction: async () => ({ success: true }),
        solveTransientDrop: async () => ({
          success: true,
          frames: [{ timeMs: 0, positionZ_mm: 50, inContact: false, contactResponseIndex: 0, acceleration_G: 1 }]
        }),
        solveDropTest: async () => ({ success: true, peakStressMPa: 120, peakAccelG: 45 }),
        solveOptics: async () => ({
          success: true,
          surfaces: [],
          spotData: { spots: [{ x: 0.001, y: 0.001 }], rmsRadiusMm: 0.001 },
          mtfData: {
            frequencies: [0, 50],
            tangentialMTF: [1, 0.7],
            sagittalMTF: [1, 0.7],
            diffractionLimitMTF: [1, 0.8]
          }
        }),
        solveSkewOptics: async () => ({
          success: true,
          surfaces: [],
          spotData: { spots: [{ x: 0.001, y: 0 }], rmsRadiusMm: 0.001 },
          mtfData: {
            frequencies: [0, 50],
            tangentialMTF: [1, 0.7],
            sagittalMTF: [1, 0.7],
            diffractionLimitMTF: [1, 0.8]
          }
        }),
        evaluateWavefrontPSF: async () => ({ success: true, strehlRatio: 0.94, rmsWfeWaves: 0.04 }),
        evaluateThinFilmCoating: async () => ({ success: true, reflectance: 0.01 }),
        optimizeOpticalDLS: async () => ({
          success: true,
          iterations: 5,
          initialMerit: 1.2,
          finalMerit: 0.05,
          meritHistory: [1.2, 0.5, 0.1, 0.05],
          optimizedSurfaces: [{ radius: 42 }]
        }),
        solveSpiceCircuit: async () => ({ success: true, transient: { time: [0, 0.001], nodes: { v1: [0, 5] } } }),
        solveBode: async () => ({
          success: true,
          validationLevel: 'experimental',
          bodePoints: [
            { omegaRadS: 1, magnitudeDb: 0, phaseDeg: -5 },
            { omegaRadS: 100, magnitudeDb: -20, phaseDeg: -85 }
          ]
        }),
        solveFlowsheet: async () => ({ success: true, streams: [], units: [] }),
        flashPengRobinson: async () => ({ success: true, vaporFraction: 0.4, K: [2.1, 0.5] }),
        rateTemaHeatExchanger: async () => ({ success: true, heatDutyW: 12000, overallU: 450 }),
        evaluatePipingStress: async () => ({ success: true, maxStressMPa: 65, expansionMm: 4.2 }),
        evaluateASMEVIIIDiv2: async () => ({ success: true, stressRatio: 0.42 }),
        solveNasaRocket: async () => ({ success: true, thrustN: 2.2e6, ispS: 363 }),
        runAerospaceCFD: async () => ({ success: true, mach: 2.5, cd: 0.32 }),
        solveTransonicRiemann: async () => ({ success: true, mach: 1.4, pressureRatio: 2.1 }),
        synthesizeVerilog: async () => ({ success: true, moduleName: 'm', gateCount: 2, totalArea_um2: 12, gates: [] }),
        edaPlaceAndRoute: async () => ({
          success: true,
          coreWidthUm: 40,
          coreHeightUm: 30,
          placements: [],
          shapes: []
        }),
        runDRC: async () => ({ success: true, ruleCount: 3, violations: [] }),
        runMcmmSTA: async () => ({ success: true, corners: [], worstSetupSlackNs: 1.2, worstHoldSlackNs: 0.3 }),
        extractPex3D: async () => ({ success: true, totalCapFf: 4.5, totalResOhm: 12 }),
        evaluateSignalIntegrityPower: async () => ({ success: true, maxIrDropMv: 14, crosstalkMv: 8 }),
        exportGdsii: async () => ({
          success: true,
          base64: Buffer.from([0, 6, 0, 2, 2, 88]).toString('base64'),
          sizeBytes: 6
        }),
        exportSTEP: async () => ({ success: true, stepContent: 'ISO-10303-21;\nEND-ISO-10303-21;\n', entityCount: 5 }),
        exportGerber: async () => ({
          success: true,
          layers: { F_Cu: 'G04*\nM02*\n' },
          filename: 'board.gbr'
        }),
        exportCADOBJ: async () => ({ success: true, objContent: 'v 0 0 0\n', sizeBytes: 8 }),
        solveVariationalSketch: async (params) => {
          sketcherSolveCalls.push(params ? JSON.parse(JSON.stringify(params)) : params);
          const echoedPoints = {};
          for (const pt of (params && params.points) || []) {
            if (pt && pt.id) echoedPoints[pt.id] = { x: pt.x, y: pt.y };
          }
          return {
            success: true,
            residualNorm: 1e-10,
            iterations: 3,
            degreesOfFreedom: 0,
            status: 'converged',
            points: echoedPoints
          };
        },
        healCadGeometry: async () => ({ success: true, stitchedVerticesCount: 2, collapsedSliversCount: 1 }),
        visualDiffCAD: async () => ({
          success: true,
          commitA: 'A',
          commitB: 'B',
          summary: { totalFacesA: 10, unchangedCount: 8, modifiedCount: 1, removedCount: 1, addedCount: 2 },
          volumetric: { volumeDeltaMm3: 15.5 }
        }),
        rollupEBOM: async () => ({
          success: true,
          requestedTotals: { totalPartCount: 3, rolledUpMassKg: 1.25, rolledUpCostUsd: 42.5 },
          indented: [
            {
              indentDisplay: 'Top',
              partNumber: 'P-1',
              revision: 'A',
              quantity: 1,
              unitMassKg: 1.25,
              totalMassKg: 1.25,
              unitCostUsd: 42.5,
              totalCostUsd: 42.5
            }
          ],
          flattened: [
            {
              name: 'Part1',
              partNumber: 'P-1',
              revision: 'A',
              totalQuantity: 1,
              unitMassKg: 1.25,
              extendedMassKg: 1.25,
              unitCostUsd: 42.5,
              extendedCostUsd: 42.5
            }
          ],
          csv: 'part,qty\nP-1,1\n'
        }),
        computeCadValidationProperties: async () => ({
          success: true,
          properties: {
            volume: 1000,
            surfaceArea: 600,
            centroid: { x: 0, y: 0, z: 0 },
            boundingBox: { minX: -5, minY: -5, minZ: -5, maxX: 5, maxY: 5, maxZ: 5 }
          }
        }),
        computeCuboidMassProperties: async () => ({ success: true, massKg: 2.7, volumeMm3: 1000 }),
        evaluateNurbs: async () => ({ success: true, point: [5, 2, 0] }),
        intersectBasicNurbs: async () => ({ success: true, intersections: [{ t: 0.5, point: [5, 0, 0] }] }),
        executeOccBrepOperation: async () => ({ success: true, mesh: { triangles: [] }, volume: 500 }),
        applyEdgeBlend: async () => ({ success: true, mesh: { triangles: [] } }),
        cadExtrudeProfile: async () => ({ success: true, mesh: { triangles: [] } }),
        cadRevolveProfile: async () => ({ success: true, mesh: { triangles: [] } }),
        cadShellBody: async () => ({ success: true, mesh: { triangles: [] } }),
        camGenerateToolpath: async () => ({
          success: true,
          gcode: 'G90 G00 Z5\nM30\n',
          layers: [
            [
              { x: 0, y: 0, z: 0 },
              { x: 10, y: 0, z: 0, type: 'cut' }
            ]
          ]
        }),
        solveAssemblyMates: async () => ({
          success: true,
          result: { iterations: 4, maxResidual: 1e-8, rank: 6, totalDOFs: 6, dofRemaining: 0 }
        }),
        meshDelaunay3D: async () => ({
          success: true,
          mesh: {
            type: 'TET10',
            nodeCount: 27,
            elementCount: 12,
            metrics: { averageQuality: 0.88, validElementPercentage: 100 }
          }
        }),
        solveFvmCFD3D: async () => ({ success: true, result: { maxVelocity: 26.4, maxTurbulentViscosity: 1.2e-4 } }),
        unfoldSheetMetal: async () => ({
          success: true,
          flat: { totalDevelopedLengthMm: 101.2 },
          bendAllowanceMm: 2.8,
          bendDeductionMm: 1.2
        }),
        evaluateGDT: async () => ({
          success: true,
          result: { positionErrorDiameter: 0.12, bonusTolerance: 0.05, totalAllowableTolerance: 0.3 }
        }),
        runFmiCoSimulation: async () => ({ success: true, result: { slaveCount: 2, totalSteps: 10, finalTime: 0.1 } }),
        runDesignWizard: async (kind) => ({
          success: true,
          result: {
            plainSummary: `Wizard ${kind} complete`,
            inputs: {},
            modelAssumptions: [],
            physics: {},
            opticalSpecs: { focalLengthMm: 50 },
            stackup: { traceWidthMm: 0.18 }
          }
        }),
        packageOmniArchive: async () => ({
          success: true,
          filename: 'test.omni',
          sizeBytes: 12,
          sectionCount: 1,
          sections: ['activeParams'],
          base64: Buffer.from('OMNIARCHIVE1').toString('base64')
        }),
        loadOmniArchive: async () => ({ success: true, sections: ['activeParams'] }),
        newProject: async () => ({
          success: true,
          project: { projectName: 'TestProj', revision: 1, canUndo: false, canRedo: false }
        }),
        saveProject: async () => ({ success: true, revision: 2, filePath: '/tmp/test.omni' }),
        openProject: async () => ({
          success: true,
          project: { projectName: 'Opened', revision: 3, blobCount: 1, canUndo: true, canRedo: false }
        }),
        undoProject: async () => ({
          success: true,
          undoneEntry: { description: 'edit' },
          canUndo: false,
          canRedo: true
        }),
        redoProject: async () => ({
          success: true,
          redoneEntry: { description: 'edit' },
          canUndo: true,
          canRedo: false
        }),
        recordProjectCommand: async () => ({ success: true }),
        getProjectHistory: async () => ({ success: true, canUndo: true, canRedo: false }),
        vaultEncryptProject: async () => ({
          success: true,
          encryptedBase64: Buffer.from('ENC').toString('base64'),
          encryptedBytes: 3
        }),
        vaultDecryptProject: async () => ({ success: true, payload: { format: 'experimental-session-snapshot' } }),
        validateLifecycle: async () => ({ success: true, valid: true }),
        hpcExecuteLocalParallel: async () => ({ success: true, status: 'COMPLETED', transitions: [] }),
        hpcPlanOutOfCore: async () => ({ success: true, chunks: 2, estimatedMemMb: 12 }),
        submitComputeJob: async () => ({ success: true, percent: 100, message: 'Done' }),
        submitHPCJob: async () => ({ success: true, percent: 100, message: 'HPC Done' }),
        cancelComputeJob: async () => ({ success: true }),
        solveSparseCholesky: async () => ({ success: true, x: [1, 2], residual: 1e-12 }),
        solveSparseOrdering: async () => ({ success: true, nnz: 120 }),
        solvePcgDense: async () => ({ success: true, iterations: 4, residual: 1e-9 }),
        solveWasmSparseMultifrontal: async () => ({ success: true, residual: 1e-11 }),
        solveGpuParallelPCG: async () => ({ success: true, iterations: 5 }),
        synthesizeLQR: async () => ({ success: true, K: [[1, 2]] }),
        solveMPC: async () => ({ success: true, u: [0.5] }),
        solveStateSpaceLTI: async () => ({ success: true, states: [[0, 0]] }),
        estimateEKF: async () => ({ success: true, xHat: [1, 0] }),
        runRoboticsOperation: async () => ({ success: true, joints: [0, 0.5] }),
        simulateBlockDiagram: async () => ({ success: true, time: [0, 0.1], signals: { y: [0, 1] } }),
        generateAuditReport: async () => ({ success: true, markdown: '# Audit' }),
        generateMaturityReport: async () => ({ success: true, domains: {} }),
        addBlob: async () => ({ success: true, hash: 'sha256:abc' }),
        getBlob: async () => ({ success: true, data: 'hello' }),
        hashArtifactSha256: async () => ({ success: true, hash: 'abc' }),
        materialsCatalogQuery: async () => ({ success: true, cards: [] }),
        opticsGlassLookup: async () => ({ success: true, glasses: [] }),
        aiTrainSurrogate: async () => ({ success: true, model: {} }),
        aiPredictSurrogate: async () => ({ success: true, predictions: [[1]] }),
        hpcLocalDispatch: async () => ({ success: true, status: 'COMPLETED', transitions: [] }),
        getTelemetry: async () => ({ success: true, cpuCount: 4 }),
        getClusterStatus: async () => ({ success: true, workers: 2 }),
        run100GoldBenchmarks: async () => ({ success: true, passed: 100, total: 100 }),
        caeNonlinearLargeDeflection: async () => ({ success: true, maxDisplacementMm: 1.2 }),
        calculateOrbitalTransfer: async () => ({ success: true, deltaV_m_s: 3900 }),
        solveFEA: async () => ({ success: true, maxVonMisesMPa: 85 }),
        plantNrtlActivity: async () => ({ success: true, gamma: [1.1, 1.2] })
      };

      global.window.omniEngAPI = new Proxy(mockApiBase, {
        get(target, prop) {
          if (prop in target) return target[prop];
          return async () => ({ success: true });
        }
      });

      const appPath = require.resolve('../src/ui/app');
      delete require.cache[appPath];
      require('../src/ui/app');
      doc.dispatchEvent({ type: 'DOMContentLoaded' });
      await new Promise((r) => setTimeout(r, 40));

      assert.strictEqual(Boolean(global.window.viewport3D), true);
      assert.strictEqual(Boolean(global.window.OmniJobMonitor), true);
      assert.strictEqual(Boolean(global.window.keymapManager), true);

      // JobMonitor & cancellation
      await global.window.omniSubmitComputeJob('fea', { nodes: 8 }, { label: 'FEA Job' });
      await global.window.omniSubmitHpcJob('pcg', { N: 10 }, 2);
      doc.getElementById('btn-cancel-active-job')?.click();
      await new Promise((r) => setTimeout(r, 10));

      // AI prompt, autoRemediate, stenographer proposal card
      global.window.omniAutoRemediate('param', 'lensFStop', 4);
      global.window.omniAutoRemediate('param', 'badKey', 999);
      global.window.omniAutoRemediate('studio', '', 'eda');
      global.window.omniAutoRemediate('solve');
      const cardApprove = global.window.renderStenographerProposalCard({
        proposalId: 'prop-1',
        toolName: 'solve_fea',
        rationale: 'Test',
        parameters: { E: 70e9 }
      });
      cardApprove?.querySelector('.btn-approve-proposal')?.click();
      const cardReject = global.window.renderStenographerProposalCard({
        proposalId: 'prop-2',
        toolId: 'drc',
        args: {}
      });
      cardReject?.querySelector('.btn-reject-proposal')?.click();
      const aiIn = doc.getElementById('ai-prompt-input');
      if (aiIn) {
        aiIn.value = 'Check phone drop stress';
        aiIn.dispatchEvent({ type: 'keydown', key: 'Enter', preventDefault() {} });
        aiIn.value = 'Optimize camera lens';
      }
      doc.getElementById('btn-send-ai')?.click();
      doc.querySelector('.prompt-chip')?.click();
      await new Promise((r) => setTimeout(r, 20));

      // Activity rail, studios, inspector tabs, sidebar tabs, tools
      for (const id of [
        'act-Model',
        'act-Sketch',
        'act-Assembly',
        'act-Cae',
        'act-Cam',
        'act-Drawing',
        'act-System',
        'act-Flight',
        'btn-tool-select',
        'btn-tool-gizmo',
        'btn-tool-add-comp',
        'btn-tool-delete',
        'btn-inspect-wbs',
        'tab-btn-properties',
        'tab-btn-solvers',
        'tab-samples',
        'tab-tree',
        'rail-btn-samples',
        'rail-btn-tree'
      ]) {
        doc.getElementById(id)?.click();
      }

      // Aerospace scene buttons & OilGas piping buttons & EDA buttons
      doc.getElementById('act-Flight')?.click();
      for (const id of [
        'btn-cad-drone',
        'btn-cad-raptor',
        'btn-cad-nasa-rocket',
        'btn-cad-nasa-engine',
        'btn-cad-nasa-ship',
        'btn-storytelling-nasa',
        'btn-view-cad-tree'
      ]) {
        doc.getElementById(id)?.click();
      }
      doc.getElementById('act-System')?.click();
      const pipeLoopChk = doc.getElementById('chk-pipe-loop');
      if (pipeLoopChk) {
        pipeLoopChk.checked = true;
        pipeLoopChk.dispatchEvent({ type: 'change' });
      }
      const pipeLoopSel = doc.getElementById('select-pipe-loop');
      if (pipeLoopSel) {
        pipeLoopSel.value = 'yes';
        pipeLoopSel.dispatchEvent({ type: 'change' });
      }
      doc.getElementById('btn-run-pipe')?.click();
      doc.getElementById('btn-inspect-vle')?.click();
      doc.getElementById('btn-inspect-tray')?.click();
      doc.getElementById('btn-view-eda')?.click();
      doc.getElementById('btn-view-pcb')?.click();
      const txtV = doc.getElementById('txt-verilog');
      if (txtV) {
        txtV.value = 'module top(input a, output y); assign y = a; endmodule';
        txtV.dispatchEvent({ type: 'input' });
      }
      doc.getElementById('btn-eda-load-preset')?.click();
      doc.getElementById('btn-run-synth')?.click();
      doc.getElementById('btn-run-drc')?.click();
      await new Promise((r) => setTimeout(r, 20));

      // Ribbon render, camera, transient, theme, tools menu, quick actions
      for (const id of [
        'ribbon-btn-shaded',
        'ribbon-btn-wire',
        'ribbon-btn-xray',
        'ribbon-btn-fea',
        'ribbon-btn-clip',
        'ribbon-btn-quad-view',
        'ribbon-cam-iso',
        'ribbon-cam-top',
        'ribbon-cam-front',
        'ribbon-cam-right',
        'ribbon-cam-reset',
        'nav-gizmo',
        'btn-transient-play',
        'btn-transient-pause',
        'btn-transient-reset',
        'ribbon-btn-toggle-theme',
        'ribbon-btn-toggle-theme',
        'btn-toggle-ai-dock',
        'btn-toggle-ai-dock',
        'btn-tools-menu',
        'btn-new-sketch',
        'btn-run-cae',
        'btn-view-shaded',
        'btn-view-wire',
        'btn-view-cae',
        'btn-cam-iso',
        'btn-cam-top',
        'btn-cam-front',
        'btn-cam-right',
        'btn-cam-fit',
        'btn-export-step-action',
        'btn-export-stl-action'
      ]) {
        doc.getElementById(id)?.click();
      }
      const cmapSel = doc.getElementById('ribbon-fea-colormap');
      if (cmapSel) {
        cmapSel.value = 'viridis';
        cmapSel.dispatchEvent({ type: 'change' });
      }
      const expSlider = doc.getElementById('ribbon-explode-slider');
      if (expSlider) {
        expSlider.value = '50';
        expSlider.dispatchEvent({ type: 'input' });
      }
      const tSlider = doc.getElementById('transient-time-slider');
      if (tSlider) {
        tSlider.value = '0';
        tSlider.dispatchEvent({ type: 'input' });
      }
      const userLvl = doc.getElementById('ribbon-user-level');
      if (userLvl) {
        userLvl.value = 'expert';
        userLvl.dispatchEvent({ type: 'change' });
      }

      // Exports & Project persistence
      for (const id of [
        'ribbon-btn-step',
        'ribbon-btn-gerber',
        'ribbon-btn-obj',
        'ribbon-btn-omni-archive',
        'ribbon-btn-new-project',
        'ribbon-btn-save-project',
        'ribbon-btn-open-project',
        'ribbon-btn-undo',
        'ribbon-btn-redo',
        'ribbon-btn-assembly',
        'ribbon-btn-mesher',
        'ribbon-btn-fvm-cfd',
        'ribbon-btn-sheet-metal',
        'ribbon-btn-gdt',
        'ribbon-btn-fmi'
      ]) {
        doc.getElementById(id)?.click();
      }
      await new Promise((r) => setTimeout(r, 25));

      // Optical inspector modal
      doc.getElementById('ribbon-btn-optical-inspector')?.click();
      await new Promise((r) => setTimeout(r, 15));
      doc.getElementById('btn-run-optical-inspection')?.click();
      doc.getElementById('btn-close-optical-inspector')?.click();

      // Wizards modal (valid + invalid)
      doc.getElementById('ribbon-btn-wizards')?.click();
      doc.getElementById('wizard-run-drop')?.click();
      doc.getElementById('wizard-run-lens')?.click();
      doc.getElementById('wizard-run-pcb')?.click();
      const setVal = (id, v) => {
        const el = doc.getElementById(id);
        if (el) el.value = String(v);
      };
      setVal('wizard-drop-mass', '0.2');
      setVal('wizard-drop-height', '1.5');
      setVal('wizard-drop-angle', 'corner');
      setVal('wizard-lens-focal-length', '50');
      setVal('wizard-lens-f-number', '2.8');
      setVal('wizard-lens-distance', '3');
      setVal('wizard-lens-wavelength', '550');
      setVal('wizard-lens-coc', '0.03');
      setVal('wizard-pcb-layer-count', '4');
      setVal('wizard-pcb-dielectric-height', '0.2');
      setVal('wizard-pcb-target-impedance', '50');
      setVal('wizard-pcb-er', '4.2');
      setVal('wizard-pcb-copper-thickness', '0.035');
      doc.getElementById('wizard-run-drop')?.click();
      doc.getElementById('wizard-run-lens')?.click();
      doc.getElementById('wizard-run-pcb')?.click();
      await new Promise((r) => setTimeout(r, 20));
      doc.getElementById('btn-close-design-wizards')?.click();

      // Sketcher modal
      doc.getElementById('ribbon-btn-sketcher')?.click();
      const skPreset = doc.getElementById('sketcher-preset-select');
      if (skPreset && skPreset.options.length > 0) {
        skPreset.value = skPreset.options[0].value;
        skPreset.dispatchEvent({ type: 'change' });
      }
      const skCanvas = doc.getElementById('canvas-variational-sketcher');
      // Regression: live dimension update while dragging P2 (DISTANCE
      // constraint + glyph follow the drag, persist through mouseup/solve),
      // and fixed P1 refuses to drag. Preset quad_constrained: P1 (200,300)
      // fixed, P2 (560,300), DISTANCE P1-P2 = 40mm at 9 world units/mm.
      // After loadSketcherPreset, pan=0/zoom=1, so client coords derive from
      // the canvas rect stub exactly as the smoke drag below (560,300) does.
      if (skCanvas) {
        const skCtx = skCanvas.getContext?.('2d');
        const skFillTexts = [];
        if (skCtx) {
          const origFillText = skCtx.fillText;
          skCtx.fillText = (text, ...rest) => {
            skFillTexts.push(String(text));
            return origFillText.apply(skCtx, [text, ...rest]);
          };
        }
        if (skPreset) {
          skPreset.value = 'quad_constrained';
          skPreset.dispatchEvent({ type: 'change' });
        }
        await new Promise((r) => setTimeout(r, 80));
        const skRect = skCanvas.getBoundingClientRect();
        const skScaleX = skRect.width > 0 && skCanvas.width > 0 ? skCanvas.width / skRect.width : 1;
        const skScaleY = skRect.height > 0 && skCanvas.height > 0 ? skCanvas.height / skRect.height : 1;
        const skClient = (wx, wy) => ({
          clientX: skRect.left + wx / skScaleX,
          clientY: skRect.top + wy / skScaleY
        });
        const skDistIn = (call) =>
          ((call && call.constraints) || []).find(
            (c) =>
              c &&
              c.type === 'DISTANCE' &&
              ((c.point1 === 'P1' && c.point2 === 'P2') || (c.point1 === 'P2' && c.point2 === 'P1'))
          )?.value;
        const skPointIn = (call, id) => ((call && call.points) || []).find((p) => p && p.id === id);
        const skExpectedLive = 40 + 60 / 9;
        const skBaselineCall = sketcherSolveCalls[sketcherSolveCalls.length - 1];
        assert.ok(
          Math.abs((skDistIn(skBaselineCall) ?? -1) - 40) <= 0.6,
          `preset reload must solve with DISTANCE P1-P2=40 (got ${skDistIn(skBaselineCall)})`
        );
        skFillTexts.length = 0;
        sketcherSolveCalls.length = 0;
        const p2Client = skClient(560, 300);
        skCanvas.dispatchEvent({ type: 'pointerdown', button: 0, clientX: p2Client.clientX, clientY: p2Client.clientY });
        global.window.dispatchEvent({
          type: 'pointermove',
          clientX: p2Client.clientX + 60,
          clientY: p2Client.clientY
        });
        // BEFORE mouseup: constraint + glyph must already reflect the drag.
        const skLiveCall = sketcherSolveCalls[sketcherSolveCalls.length - 1];
        const skLiveDist = skDistIn(skLiveCall);
        assert.ok(
          Number.isFinite(skLiveDist) && Math.abs(skLiveDist - skExpectedLive) <= 0.6,
          `live DISTANCE P1-P2 must be ~${skExpectedLive.toFixed(2)} before mouseup (got ${skLiveDist})`
        );
        assert.ok(
          skFillTexts.some((t) => /46\.\d/.test(t)),
          `live glyph must show the dragged distance (46.x) before mouseup (got ${skFillTexts.join(' | ')})`
        );
        const skLiveP2 = skPointIn(skLiveCall, 'P2');
        global.window.dispatchEvent({
          type: 'pointerup',
          clientX: p2Client.clientX + 60,
          clientY: p2Client.clientY
        });
        await new Promise((r) => setTimeout(r, 30));
        const skFinalCall = sketcherSolveCalls[sketcherSolveCalls.length - 1];
        const skFinalDist = skDistIn(skFinalCall);
        assert.ok(
          Number.isFinite(skFinalDist) && Math.abs(skFinalDist - skExpectedLive) <= 0.6 && skFinalDist > 45,
          `DISTANCE P1-P2 must persist after mouseup (no snap-back to 40; got ${skFinalDist})`
        );
        const skFinalP2 = skPointIn(skFinalCall, 'P2');
        assert.ok(
          skLiveP2 &&
            skFinalP2 &&
            Math.abs(skFinalP2.x - skLiveP2.x) <= 0.6 &&
            Math.abs(skFinalP2.y - skLiveP2.y) <= 0.6,
          `echo-solved P2 must be unchanged after solve resolves (live ${JSON.stringify(skLiveP2)} vs final ${JSON.stringify(skFinalP2)})`
        );
        doc.getElementById('btn-solve-sketcher')?.click();
        await new Promise((r) => setTimeout(r, 30));
        const skResolvedCall = sketcherSolveCalls[sketcherSolveCalls.length - 1];
        const skResolvedDist = skDistIn(skResolvedCall);
        assert.ok(
          Number.isFinite(skResolvedDist) && Math.abs(skResolvedDist - skExpectedLive) <= 0.6,
          `DISTANCE P1-P2 must still be ~${skExpectedLive.toFixed(2)} after an explicit solve (got ${skResolvedDist})`
        );

        // Fixed P1: press + move must not drag it (no solve, glyph intact).
        skFillTexts.length = 0;
        const skCallsBeforeP1 = sketcherSolveCalls.length;
        const p1Client = skClient(200, 300);
        skCanvas.dispatchEvent({ type: 'pointerdown', button: 0, clientX: p1Client.clientX, clientY: p1Client.clientY });
        global.window.dispatchEvent({
          type: 'pointermove',
          clientX: p1Client.clientX + 60,
          clientY: p1Client.clientY
        });
        assert.ok(
          skFillTexts.some((t) => /46\.\d/.test(t)) && !skFillTexts.some((t) => /40\.0/.test(t)),
          `dragging fixed P1 must not change the P1-P2 distance glyph (got ${skFillTexts.join(' | ')})`
        );
        global.window.dispatchEvent({
          type: 'pointerup',
          clientX: p1Client.clientX + 60,
          clientY: p1Client.clientY
        });
        await new Promise((r) => setTimeout(r, 20));
        assert.strictEqual(
          sketcherSolveCalls.length,
          skCallsBeforeP1,
          'dragging fixed P1 must not trigger a solve with moved points'
        );
        // Restore the pristine preset so the smoke drag below sees P2 at 560,300.
        if (skPreset) {
          skPreset.value = 'quad_constrained';
          skPreset.dispatchEvent({ type: 'change' });
        }
        await new Promise((r) => setTimeout(r, 30));
      }
      if (skCanvas) {
        skCanvas.dispatchEvent({ type: 'mousedown', button: 0, clientX: 560, clientY: 300 });
        global.window.dispatchEvent({ type: 'mousemove', clientX: 570, clientY: 310 });
        global.window.dispatchEvent({ type: 'mouseup' });
        skCanvas.dispatchEvent({ type: 'wheel', deltaY: -100, preventDefault() {} });
        skCanvas.dispatchEvent({ type: 'wheel', deltaX: 5, deltaY: 5, shiftKey: true, preventDefault() {} });
      }
      doc.getElementById('btn-solve-sketcher')?.click();
      doc.getElementById('btn-reset-sketcher')?.click();
      doc.getElementById('btn-close-variational-sketcher')?.click();

      // Topological Healer, DLS, ASME, Visual Diff, EBOM, NIST, NASA WBS, ShipSpec
      doc.getElementById('ribbon-btn-heal')?.click();
      const healSlider = doc.getElementById('slider-healing-tol');
      if (healSlider) {
        healSlider.value = '0.05';
        healSlider.dispatchEvent({ type: 'input' });
      }
      doc.getElementById('btn-run-auto-heal')?.click();
      doc.getElementById('btn-close-topological-healer')?.click();

      doc.getElementById('ribbon-btn-opt-dls')?.click();
      doc.getElementById('btn-run-dls-opt')?.click();
      doc.getElementById('btn-close-dls-optimizer')?.click();

      doc.getElementById('ribbon-btn-asme-report')?.click();
      doc.getElementById('btn-export-asme-pdf')?.click();
      doc.getElementById('btn-close-asme-report')?.click();

      doc.getElementById('ribbon-btn-cad-diff')?.click();
      setVal('diff-rev-a-input', '{"faces":[{"id":1,"centroid":[0,0,0]}]}');
      setVal('diff-rev-b-input', '{"faces":[{"id":1,"centroid":[0.1,0,0]}]}');
      setVal('diff-tolerance-mm', '0.5');
      setVal('diff-modification-threshold-mm', '1.0');
      doc.getElementById('btn-run-cad-diff')?.click();
      await new Promise((r) => setTimeout(r, 15));
      doc.getElementById('diff-rev-a-input')?.dispatchEvent({ type: 'input' });
      doc.getElementById('btn-close-cad-diff')?.click();

      doc.getElementById('ribbon-btn-ebom')?.click();
      setVal('ebom-input-json', '{"name":"Top","partNumber":"P-1","quantity":1,"children":[]}');
      doc.getElementById('btn-run-ebom')?.click();
      await new Promise((r) => setTimeout(r, 15));
      doc.getElementById('btn-consolidate-hardware')?.click();
      doc.getElementById('btn-export-ebom-csv')?.click();
      doc.getElementById('ebom-input-json')?.dispatchEvent({ type: 'input' });
      doc.getElementById('btn-close-ebom-manager')?.click();

      doc.getElementById('ribbon-btn-nist-props')?.click();
      doc.getElementById('btn-recompute-nist')?.click();
      doc.getElementById('btn-export-nist-report')?.click();
      doc.getElementById('btn-close-nist-validation')?.click();

      doc.getElementById('ribbon-btn-nasa-wbs')?.click();
      doc.getElementById('btn-nasa-wbs-view-engine')?.click();
      doc.getElementById('btn-nasa-wbs-view-stack')?.click();
      doc.getElementById('btn-close-nasa-wbs')?.click();
      doc.getElementById('ribbon-btn-nasa-rocket')?.click();
      global.window.openNasaShipSpecModal?.('overview');
      doc.getElementById('btn-ship-spec-focus-3d')?.click();
      doc.getElementById('btn-close-nasa-ship-spec')?.click();

      // Workspace document tabs
      doc.getElementById('btn-new-doc-tab')?.click();
      const firstDocTab = doc.querySelector('#workspace-tabs-list .workspace-tab');
      firstDocTab?.click();
      firstDocTab?.querySelector('.doc-close-btn')?.click();

      // Command Palette: open, search, navigate, and invoke ALL commands
      doc.getElementById('btn-open-palette')?.click();
      const palIn = doc.getElementById('command-palette-input');
      if (palIn) {
        palIn.dispatchEvent({ type: 'keydown', key: 'ArrowDown', preventDefault() {} });
        palIn.dispatchEvent({ type: 'keydown', key: 'ArrowUp', preventDefault() {} });
        palIn.value = 'zzzz_nomatch';
        palIn.dispatchEvent({ type: 'input' });
        palIn.value = '';
        palIn.dispatchEvent({ type: 'input' });
      }
      const palCount = doc.querySelectorAll('#command-palette-results .command-item').length;
      for (let idx = 0; idx < palCount; idx++) {
        doc.getElementById('btn-open-palette')?.click();
        const items = doc.querySelectorAll('#command-palette-results .command-item');
        if (items[idx]) {
          // Skip vault verify file picker which awaits user file selection forever
          if (items[idx].getAttribute('data-cmd-id') === 'vault-verify') continue;
          items[idx].click();
        }
      }

      // KeymapManager actions
      for (const act of [
        'ACTION_FIT_VIEWPORT',
        'ACTION_VIEW_ISOMETRIC',
        'ACTION_VIEW_SOLID',
        'ACTION_VIEW_WIREFRAME',
        'ACTION_VIEW_XRAY',
        'ACTION_VIEW_FEA_STRESS',
        'ACTION_TOGGLE_SECTION_CLIP',
        'ACTION_TOGGLE_CALIPER_MEASURE',
        'ACTION_OPEN_COMMAND_PALETTE',
        'ACTION_TOGGLE_AI_DOCK',
        'ACTION_SAVE_PROJECT',
        'ACTION_VIEW_FRONT',
        'ACTION_VIEW_TOP',
        'ACTION_VIEW_RIGHT',
        'ACTION_VIEW_CAMERA',
        'ACTION_ZOOM_IN',
        'ACTION_ZOOM_OUT',
        'ACTION_TOGGLE_PERSP_ORTHO',
        'ACTION_TRANSLATE_SELECTION',
        'ACTION_ROTATE_SELECTION',
        'ACTION_SCALE_SELECTION',
        'ACTION_TOGGLE_SPEC_TREE',
        'ACTION_ALIGN_ORTHOGONAL_VIEW',
        'ACTION_OPEN_ORIENTATION_DIALOG',
        'ACTION_UNDO',
        'ACTION_TOGGLE_QUAD_VIEW',
        'ACTION_REDO'
      ]) {
        global.window.keymapManager?.dispatchAction(act);
      }

      // Storytelling HUD buttons
      doc.getElementById('btn-anatomy-card')?.click();
      doc.getElementById('btn-storytelling-play')?.click();
      doc.getElementById('btn-storytelling-next')?.click();
      doc.getElementById('viewport-hud-capsule')?.click();

      // Industrial Capability Probes: click every probe button and close
      const probeSection = doc.getElementById('industrial-capability-probes');
      if (probeSection) {
        const probeBtns = probeSection.querySelectorAll('button.ribbon-btn');
        for (const pb of probeBtns) pb.click();
        await new Promise((r) => setTimeout(r, 40));
        probeSection.querySelector('.modal-close-btn')?.click();
      }

      // Clean up app.js timers/DOM inside check 8
      global.window.storytellingRails?.pauseTour?.();
      global.window.viewport3D?.pauseTransient?.();
    });

    await check('Bucket 1 P&ID save refuses incomplete archives and preserves valid saves', async () => {
      doc.getElementById('ribbon-btn-pid')?.click();
      await new Promise((resolve) => setTimeout(resolve, 20));
      const pid = global.window.pidStudio;
      assert.ok(pid, 'P&ID studio must be initialized for the save regression');
      const originalDocument = pid.pidDocument;
      const originalExport = pid.exportDocumentJson;
      const originalSave = global.window.omniEngAPI.saveProject;
      const originalPackage = global.window.omniEngAPI.packageOmniArchive;
      const originalBridge = global.window.__OMNI_WEB_BRIDGE__;
      let saveCalls = 0;
      let packageCalls = 0;
      global.window.__OMNI_WEB_BRIDGE__ = false;
      global.window.omniEngAPI.saveProject = async () => {
        saveCalls += 1;
        return { success: true, revision: 9, filePath: '/tmp/pid-save.omni' };
      };
      global.window.omniEngAPI.packageOmniArchive = async () => {
        packageCalls += 1;
        return { success: true, sections: ['pidDocument'], base64: Buffer.from('archive').toString('base64') };
      };
      try {
        pid.pidDocument = { sheets: [] };
        pid.exportDocumentJson = () => {
          throw new Error('serialization failed for regression');
        };
        assert.throws(
          () => global.window._collectOmniSections({}),
          (err) => err?.code === 'SECTION_WOULD_BE_DROPPED',
          'collection must refuse to omit a live P&ID document'
        );
        doc.getElementById('ribbon-btn-save-project')?.click();
        await new Promise((resolve) => setTimeout(resolve, 30));
        assert.strictEqual(saveCalls, 0, 'failed P&ID serialization must not call native save');
        assert.strictEqual(packageCalls, 0, 'failed P&ID serialization must not package an archive');
        assert.strictEqual(global.window.__omniPidDirty, true, 'refused save must preserve dirty state');

        doc.getElementById('ribbon-btn-omni-archive')?.click();
        await new Promise((resolve) => setTimeout(resolve, 30));
        assert.strictEqual(packageCalls, 0, 'failed P&ID serialization must not export an archive');
        assert.strictEqual(global.window.__omniPidDirty, true, 'refused export must preserve dirty state');

        pid.exportDocumentJson = () => JSON.stringify({ schemaVersion: 'omnieng.pid.v2', sheets: [] });
        doc.getElementById('ribbon-btn-save-project')?.click();
        await new Promise((resolve) => setTimeout(resolve, 30));
        assert.strictEqual(saveCalls, 1, 'valid P&ID serialization must still save');
        assert.strictEqual(global.window.__omniPidDirty, false, 'successful save must clear dirty state');
      } finally {
        pid.pidDocument = originalDocument;
        pid.exportDocumentJson = originalExport;
        global.window.omniEngAPI.saveProject = originalSave;
        global.window.omniEngAPI.packageOmniArchive = originalPackage;
        global.window.__OMNI_WEB_BRIDGE__ = originalBridge;
        bodyEl.replaceChildren();
      }
    });
  } finally {
    globalThis.storytellingRails?.pauseTour?.();
    globalThis.viewport3D?.pauseTransient?.();
    globalThis.pidStudio?.destroy?.();
    winListeners.clear();
    docListeners.clear();
    for (const tid of trackedTimeouts) origClearTimeout(tid);
    for (const iid of trackedIntervals) origClearInterval(iid);
    for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
    if (origNavigatorDesc) Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    else delete globalThis.navigator;
    for (const key of savedKeys) {
      if (hadGlobal[key]) global[key] = savedGlobals[key];
      else delete global[key];
    }
  }

  console.log(`\nCoverage 100 UI & App Suite: ${passed}/${total} checks passed.`);
  return { total, passed, failed };
}

if (require.main === module) {
  runCoverage100UiAppTests()
    .then(({ failed }) => {
      if (failed > 0) process.exit(1);
    })
    .catch((err) => {
      console.error('Fatal suite error:', err);
      process.exit(1);
    });
}

module.exports = { runCoverage100UiAppTests };
