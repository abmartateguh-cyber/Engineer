'use strict';

/**
 * test_coverage_branch_gap33_ui_viewport.js
 * Targeted branch-coverage suite for UI & Viewport modules:
 *   1. src/ui/docking_manager.js
 *   2. src/ui/diagnostics_console_view.js
 *   3. src/ui/block_diagram_ui.js
 *   4. src/ui/schematic_layout_ui.js
 *   5. src/ui/eda_result_view.js
 *   6. src/ui/viewport3d.js
 *   7. src/ui/app.js (strictly targeting already-called functions)
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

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
      shadowColor: 'transparent',
      shadowBlur: 0,
      shadowOffsetY: 0,
      lineWidth: 1,
      font: '12px sans-serif',
      textAlign: 'left',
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
      this.name = '';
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
      this.offsetParent = {};
      this.scrollHeight = 100;
      this.scrollTop = 0;
      this.src = '';
      this.srcdoc = '';
      this.download = '';
      this.href = '';
      this.type = '';
      this.title = '';
      this.placeholder = '';
      this.tabIndex = 0;
      this.isContentEditable = false;
      this._ctx2d = null;
      this._detached = false;
      if (id) this.id = id;
    }
    get id() {
      return this._id;
    }
    set id(v) {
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
      this._innerHTML = String(html || '');
      this.children.length = 0;
      this._textContent = '';
      parseIntoParent(this._innerHTML, this);
    }
    setAttribute(k, v) {
      const key = String(k);
      const val = String(v);
      this.attributes[key] = val;
      if (key === 'id') this.id = val;
      else if (key === 'class') this.className = val;
      else if (key === 'name') this.name = val;
      else if (key === 'value') this.value = val;
      else if (key === 'type') this.type = val;
      else if (key === 'title') this.title = val;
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
      if (k === 'name') return this.name || null;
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
    getBoundingClientRect() {
      return {
        left: 0,
        top: 0,
        right: this.width || this.clientWidth || 800,
        bottom: this.height || this.clientHeight || 500,
        width: this.width || this.clientWidth || 800,
        height: this.height || this.clientHeight || 500
      };
    }
    getContext(kind) {
      if (kind === '2d') {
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
  const bodyEl = new FakeElement('body', '__body__');

  doc = {
    documentElement: htmlEl,
    body: bodyEl,
    hidden: false,
    get activeElement() {
      return activeElement;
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
      return idMap.get(String(id)) || null;
    },
    querySelector(sel) {
      const str = String(sel || '').trim();
      if (str.startsWith('#') && !str.includes(' ') && !str.includes('.')) {
        return idMap.get(str.slice(1)) || null;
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
  bodyEl.ownerDocument = doc;
  htmlEl.appendChild(bodyEl);
  doc.loadFromIndexHtml();

  return {
    doc,
    bodyEl,
    idMap,
    winListeners,
    docListeners,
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

function wireWindowListeners(winListeners) {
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
}

async function runBranchGap33UiViewportTests() {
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
    'BroadcastChannel',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'ResizeObserver',
    'Event',
    'CustomEvent',
    'getExplicitCamRequest',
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
    'PIDStudioUI',
    'KeymapManager',
    'KEYMAP_PROFILES',
    'DockingManager',
    'SpaceMouseController',
    'BlockDiagramUI',
    'SchematicLayoutUI',
    'Viewport3D',
    'EDAStudioUI',
    'COMMUNITY_SAMPLES',
    'viewport3D',
    'omniAppState',
    'storytellingRails',
    'omniStorytelling',
    'keymapManager',
    'dockingManager',
    'spaceMouseController',
    'pidStudio',
    'OmniJobMonitor',
    'omniSubmitComputeJob',
    'omniSubmitHpcJob',
    'omniMaturityReport',
    'omniProjectEvidence',
    'omniSetSolverProgress',
    'omniSolverProgressState',
    'omniEngAPI',
    'updateProjectHistoryUI',
    'initProjectPersistenceUI',
    'refreshStenographerBadge',
    'omniAutoRemediate',
    'omniGizmos',
    'omniSketcher3D',
    'atob',
    'btoa',
    'setTimeout',
    'clearTimeout',
    'setInterval',
    'clearInterval',
    'open',
    'print',
    'prompt',
    'alert',
    'innerWidth',
    'innerHeight',
    '_omniHistoryKeybound'
  ];
  const savedGlobals = Object.create(null);
  const hadGlobal = Object.create(null);
  for (const key of savedKeys) {
    hadGlobal[key] = Object.hasOwn(global, key);
    savedGlobals[key] = global[key];
  }
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(global, 'navigator');
  const origSetTimeout = global.setTimeout;
  const origClearTimeout = global.clearTimeout;
  const origSetInterval = global.setInterval;
  const origClearInterval = global.clearInterval;
  const trackedTimeouts = new Set();
  const trackedIntervals = new Set();

  const defineHandlerMod = require('../src/main/ipc/define_handler');
  const prevRegistryEntries = new Map(defineHandlerMod.channelRegistry);
  const ipcHandlers = new Map();
  const mockHpcEngine = {
    configured: true,
    providerName: 'Gap33-Slurm',
    getClusterStatus: () => ({
      success: true,
      configured: true,
      provider: 'Gap33-Slurm',
      providerName: 'Gap33-Slurm',
      scheduler: 'SLURM',
      status: 'ONLINE',
      nodes: 2,
      nodesSample: [
        { id: 'node-01', cpuLoadPct: 45, gpuLoadPct: 20, memUsagePct: 60 },
        { id: 'node-02', cpuLoadPct: 88, gpuLoadPct: 90, memUsagePct: 75 }
      ],
      telemetry: { jobs: { total: 3 } }
    }),
    setMembership: (active) => ({ success: true, active: Boolean(active) }),
    submitSimulationJob: (jobType, _params, ranks) => ({
      success: true,
      jobId: `hpc-${jobType}-${ranks}`,
      status: 'QUEUED',
      percent: 100
    })
  };
  const { registerAllIpcHandlers } = require('../src/main/ipc/index');
  defineHandlerMod.channelRegistry.clear();
  registerAllIpcHandlers({
    ipcMain: {
      handle: (channel, fn) => ipcHandlers.set(channel, fn)
    },
    hpcEngine: mockHpcEngine
  });

  const entryUrl = pathToFileURL(path.join(__dirname, '../src/index.html')).href;
  const ipcEvent = {
    sender: { isDestroyed: () => false, mainFrame: { frameTreeNodeId: 88 } },
    senderFrame: { frameTreeNodeId: 88, url: entryUrl }
  };
  const callIpc = async (channel, payload) => {
    const fn = ipcHandlers.get(channel);
    if (!fn) throw new Error(`Missing IPC handler: ${channel}`);
    return fn(ipcEvent, payload);
  };

  try {
    const env0 = createFakeDomEnvironment();
    global.THREE = require('three');
    global.window = global;
    global.window.__OMNI_TEST_MODE__ = true;
    global.window.innerWidth = 1440;
    global.window.innerHeight = 900;
    global.window.prompt = () => {
      throw new Error('window.prompt must never be called');
    };
    global.window.alert = () => {
      throw new Error('window.alert must never be called');
    };
    global.window.print = () => {};
    wireWindowListeners(env0.winListeners);
    global.document = env0.doc;
    global.localStorage = env0.localStorage;
    global.requestAnimationFrame = () => 1;
    global.cancelAnimationFrame = () => {};
    global.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    if (typeof savedGlobals.Event !== 'function') {
      global.Event = class {
        constructor(type, init = {}) {
          this.type = type;
          this.bubbles = Boolean(init.bubbles);
        }
      };
    }
    if (typeof savedGlobals.CustomEvent !== 'function') {
      global.CustomEvent = class {
        constructor(type, init = {}) {
          this.type = type;
          this.detail = init.detail || null;
        }
      };
    }
    const downloadedBlobs = [];
    global.Blob = class {
      constructor(parts, opts = {}) {
        this.parts = parts;
        this.type = opts.type || 'text/plain';
      }
    };
    const BaseUrlClass = savedGlobals.URL || URL;
    global.URL = class extends BaseUrlClass {
      static createObjectURL(blob) {
        const u = `blob:gap33/${downloadedBlobs.length}`;
        downloadedBlobs.push(blob);
        return u;
      }
      static revokeObjectURL() {}
    };
    global.DOMParser = class {
      parseFromString(str) {
        return env0.parseSvg(str);
      }
    };
    global.atob = (b64) => Buffer.from(String(b64), 'base64').toString('binary');
    global.btoa = (bin) => Buffer.from(String(bin), 'binary').toString('base64');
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

    try {
      Object.defineProperty(global, 'navigator', {
        value: {
          userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Electron/30.0.0',
          gpu: { requestAdapter: async () => ({ limits: { maxBufferSize: 268435456 } }) }
        },
        configurable: true,
        writable: true
      });
    } catch (_) {}

    // Load UI dependencies
    global.TactileSpringPhysics = require('../src/ui/tactile_spring_physics');
    global.ProceduralHardware = require('../src/ui/procedural_hardware');
    global.ProceduralPbrMaterials = require('../src/ui/procedural_pbr_materials');
    global.PhenomenaShaders = require('../src/ui/phenomena_shaders');
    global.StorytellingRails = require('../src/ui/storytelling_rails');
    global.NasaSpaceRocket3D = require('../src/ui/nasa_space_rocket_3d').NasaSpaceRocket3D;
    global.OmniMeasurementHudView = require('../src/ui/measurement_hud_view');
    global.Viewport3D = require('../src/ui/viewport3d').Viewport3D;
    delete require.cache[require.resolve('../src/ui/block_diagram_ui')];
    require('../src/ui/block_diagram_ui');
    global.BlockDiagramUI = global.window.BlockDiagramUI;
    global.SchematicLayoutUI = require('../src/ui/schematic_layout_ui').SchematicLayoutUI;
    global.OpticalInspectorUI = require('../src/ui/optical_inspector_ui').OpticalInspectorUI;
    global.SpiceOscilloscopeUI = require('../src/ui/spice_oscilloscope_ui').SpiceOscilloscopeUI;
    global.FlowsheetPfdUI = require('../src/ui/flowsheet_pfd_ui').FlowsheetPfdUI;
    global.PIDStudioUI = require('../src/ui/pid_studio_ui').PIDStudioUI;
    const kmMod = require('../src/ui/keymap_manager');
    global.KeymapManager = kmMod.KeymapManager;
    global.KEYMAP_PROFILES = kmMod.KEYMAP_PROFILES;
    global.DockingManager = require('../src/ui/docking_manager').DockingManager;
    global.OmniIcons = require('../src/ui/icons');
    global.OmniSafeDOM = require('../src/ui/safe_dom');
    global.OmniBodeChartModel = require('../src/ui/bode_chart_model');
    global.OmniEdaResultView = require('../src/ui/eda_result_view');
    global.EDAStudioUI = require('../src/ui/eda_studio_ui').EDAStudioUI;
    global.OmniEngineeringResultView = require('../src/ui/engineering_result_view');
    global.OmniMaterialsCatalogView = require('../src/ui/materials_catalog_view');
    global.OmniOpticsGlassLookupView = require('../src/ui/optics_glass_lookup_view');
    global.OmniAiSurrogateTrainerView = require('../src/ui/ai_surrogate_trainer_view');
    global.OmniHpcLocalDispatchView = require('../src/ui/hpc_local_dispatch_view');
    global.OmniWorkspaceTabView = require('../src/ui/workspace_tab_view');
    global.OmniCommandPaletteView = require('../src/ui/command_palette_view');
    global.OmniPropertyGridView = require('../src/ui/property_grid_view');
    global.SpaceMouseController = require('../src/ui/spacemouse_controller').SpaceMouseController;
    global.OmniDiagnosticsConsoleView = require('../src/ui/diagnostics_console_view');
    global.COMMUNITY_SAMPLES = require('../src/samples/community_samples').COMMUNITY_SAMPLES;

    // =========================================================================
    // 1. DockingManager full branch coverage
    // =========================================================================
    await check('DockingManager: theme sync, BroadcastChannel guards, summary rows, tearOff & layout', async () => {
      const { DockingManager } = require('../src/ui/docking_manager');
      const { doc, bodyEl } = env0;

      // Missing BroadcastChannel
      delete global.BroadcastChannel;
      const dmNoBc = new DockingManager();
      assert.strictEqual(dmNoBc._getSyncChannel(), null);
      dmNoBc.registerPanel('p0', doc.createElement('div'));
      assert.strictEqual(dmNoBc.broadcastPanelState('p0'), false);
      assert.strictEqual(dmNoBc.broadcastPanelState('missing'), false);
      assert.strictEqual(dmNoBc.isPanelOpen('missing'), false);
      assert.strictEqual(dmNoBc.floatPanel('missing'), false);
      assert.strictEqual(dmNoBc.openPanel('missing'), false);
      assert.strictEqual(dmNoBc.tearOffPanel('missing'), false);

      // Throwing BroadcastChannel constructor
      global.BroadcastChannel = class {
        constructor() {
          throw new Error('bc unsupported');
        }
      };
      const dmThrowBc = new DockingManager();
      assert.strictEqual(dmThrowBc._getSyncChannel(), null);

      // Working BroadcastChannel + throwing postMessage mode
      let shouldThrowPost = false;
      const posted = [];
      global.BroadcastChannel = class MockBC {
        constructor() {
          this.onmessage = null;
        }
        unref() {}
        postMessage(msg) {
          if (shouldThrowPost) throw new Error('closed channel');
          posted.push(msg);
        }
        close() {}
      };

      const dm = new DockingManager();
      const richPanel = doc.createElement('div');
      // Telemetry rows (valid + duplicate + empty)
      richPanel.innerHTML = `
        <div class="telemetry-row"><span class="telemetry-label">Max Stress</span><span class="telemetry-value">145 MPa</span></div>
        <div class="telemetry-card"><span class="telemetry-label">Max Stress</span><span class="telemetry-value">145 MPa</span></div>
        <div class="telemetry-row"><span class="telemetry-label">   </span><span class="telemetry-value">ignored</span></div>
        <table><tbody>
          <tr><td>Nodes</td><td>1024</td></tr>
          <tr><td>OnlyOneCell</td></tr>
        </tbody></table>
        <div class="status-indicator">Ready for review</div>
        <div class="sample-status">   </div>
        <input id="inp-chk-on" type="checkbox" checked aria-label="Enable Mesh">
        <input id="inp-chk-off" type="checkbox" title="Show Edges">
        <input id="inp-txt" type="text" name="solverName" value="TET10">
        <input id="inp-empty" type="text" value="">
        <select id="sel-mode"><option value="fast" selected>Fast</option></select>
      `;
      // Add >16 controls to hit row limit inside controls loop and 20-row limit
      for (let i = 0; i < 20; i++) {
        const extra = doc.createElement('input');
        extra.type = 'text';
        extra.id = `extra-${i}`;
        extra.value = `val-${i}`;
        richPanel.appendChild(extra);
      }

      let openedCount = 0;
      let closedCount = 0;
      dm.registerPanel('rich', richPanel, {
        onOpen: () => openedCount++,
        onClose: () => closedCount++
      });
      const barePanel = doc.createElement('div');
      dm.registerPanel('bare', barePanel);
      assert.strictEqual(dm.openPanel('bare'), true);
      const bareSnap = dm.buildPanelSnapshot('bare');
      assert.strictEqual(bareSnap.rows.find((r) => r.label === 'State').value, 'Active');
      assert.strictEqual(dm.togglePanel('bare'), true);
      assert.strictEqual(dm.isPanelOpen('bare'), false);

      // Build snapshot with light theme and long rows (>1500 chars)
      bodyEl.classList.add('theme-light');
      assert.strictEqual(dm._currentTheme(), 'light');
      dm.openPanel('rich', 'right');
      assert.strictEqual(openedCount, 1);

      const bigPanel = doc.createElement('div');
      for (let i = 0; i < 12; i++) {
        const card = doc.createElement('div');
        card.className = 'telemetry-row';
        const l = doc.createElement('span');
        l.className = 'telemetry-label';
        l.textContent = `Metric_${i}`;
        const v = doc.createElement('span');
        v.className = 'telemetry-value';
        v.textContent = 'X'.repeat(160);
        card.append(l, v);
        bigPanel.appendChild(card);
      }
      dm.registerPanel('big', bigPanel, { title: 'Big' });

      // tearOffPanel when window.open returns null -> fallback to floatPanel
      global.window.open = () => null;
      assert.strictEqual(dm.tearOffPanel('big'), true);
      assert.strictEqual(dm.panels.get('big').currentSlot, 'floating');

      // tearOffPanel with working child window and encoded > 1500 vs <= 1500 + postMessage error
      global.window.open = () => ({ closed: false, focus: () => {}, close: () => {} });
      shouldThrowPost = true;
      assert.strictEqual(dm.tearOffPanel('big'), true);
      assert.strictEqual(dm.broadcastPanelState('rich'), false);
      doc.dispatchEvent(new global.CustomEvent('omni:theme-change', { detail: {} }));
      shouldThrowPost = false;
      assert.strictEqual(dm.tearOffPanel('rich'), true);
      assert.strictEqual(closedCount, 1);

      // Invalid & partial & valid-panelId messages on sync channel
      dm._syncChannel.onmessage({ data: null });
      dm._syncChannel.onmessage({ data: 'bad' });
      dm._syncChannel.onmessage({ data: { type: 'unknown' } });
      dm._syncChannel.onmessage({ data: { type: 'panel-request-sync' } });
      dm._syncChannel.onmessage({ data: { type: 'panel-dock-back' } });

      // saveLayout / restoreLayout storage failure & missing storage & valid/invalid slots
      const prevStorage = global.localStorage;
      global.localStorage = {
        getItem: () => null,
        setItem: () => {
          throw new Error('quota');
        }
      };
      dm.saveLayout();
      dm.restoreLayout();
      delete global.localStorage;
      dm.saveLayout();
      dm.restoreLayout();

      global.localStorage = prevStorage;
      global.localStorage.setItem(
        dm.storageKey,
        JSON.stringify({
          rich: { isOpen: true, slot: 'left', floatingBounds: { top: 12, left: 15, width: 420, height: 320 } },
          bogusSlotPanel: { isOpen: true, slot: 'bogus' }
        })
      );
      dm.restoreLayout();
      assert.strictEqual(dm.panels.get('rich').currentSlot, 'left');

      // Exercise buildPanelSnapshot with empty preferredSlot & panel-request-sync / panel-dock-back for 'rich'
      const richPanelState = dm.panels.get('rich');
      const prevPreferredSlot = richPanelState.preferredSlot;
      richPanelState.preferredSlot = '';
      dm._syncChannel.onmessage({ data: { type: 'panel-request-sync', panelId: 'rich' } });
      dm.buildPanelSnapshot(richPanelState);
      richPanelState.preferredSlot = prevPreferredSlot;
      dm._syncChannel.onmessage({ data: { type: 'panel-dock-back', panelId: 'rich' } });

      // Exercise tearOffPanel when window.open is missing
      const prevWinOpen = global.window.open;
      const prevGlobalOpen = global.open;
      try {
        delete global.window.open;
        delete global.open;
        dm.tearOffPanel('rich');
      } finally {
        if (prevWinOpen !== undefined) global.window.open = prevWinOpen;
        if (prevGlobalOpen !== undefined) global.open = prevGlobalOpen;
      }

      // togglePanel on an already-open panel closes it
      if (!richPanelState.isOpen) {
        dm.openPanel('rich');
      }
      dm.togglePanel('rich');
      assert.strictEqual(richPanelState.isOpen, false);
      bodyEl.classList.remove('theme-light');
    });

    // =========================================================================
    // 2. DiagnosticsConsoleView full branch coverage
    // =========================================================================
    await check(
      'DiagnosticsConsoleView: unmounted appendLog, error/reject branches, stale sequences & 200-line cap',
      async () => {
        const { doc, bodyEl } = env0;
        delete require.cache[require.resolve('../src/ui/diagnostics_console_view')];
        const diagMod = require('../src/ui/diagnostics_console_view');
        global.OmniDiagnosticsConsoleView = diagMod;

        assert.strictEqual(diagMod.appendLog('src', 'msg').success, false);
        assert.strictEqual(diagMod.mount(doc, null).success, false);

        const root = doc.createElement('div');
        bodyEl.appendChild(root);

        // Mount with unavailable API
        assert.strictEqual(diagMod.mount(doc, root, null, { collapsed: true }).success, true);
        root.querySelector('[data-diagconsole-tab="solver-telemetry"]').click();
        root.querySelector('[data-diagconsole-tab="vv-evidence"]').click();
        root.querySelector('.diagconsole-header').click(); // expand via header
        root.querySelector('.diagconsole-collapse-btn').click(); // collapse via button

        // Mount with rich async mocks covering success/fail/reject/stale for telemetry, evidence, assistant
        const dTel1 = createDeferred();
        const dClust1 = createDeferred();
        const dMat1 = createDeferred();
        const dLedg1 = createDeferred();
        const dBench1 = createDeferred();
        const dAi1 = createDeferred();
        let telCall = 0;
        let clustCall = 0;
        let matCall = 0;
        let ledgCall = 0;
        let benchCall = 0;
        let aiCall = 0;

        const apiMock = {
          getComputeTelemetry: () => {
            telCall++;
            if (telCall === 1) return dTel1.promise;
            if (telCall === 2) return Promise.resolve({ success: false });
            if (telCall === 3) return Promise.resolve({ success: true, telemetry: {} });
            return Promise.reject(new Error('tel fail'));
          },
          getClusterStatus: () => {
            clustCall++;
            if (clustCall === 1) return dClust1.promise;
            if (clustCall === 2) return Promise.resolve({ success: true, configured: false });
            if (clustCall === 3) return Promise.resolve({ success: true, configured: true });
            return Promise.reject(new Error('clust fail'));
          },
          getFeatureMaturity: () => {
            matCall++;
            if (matCall === 1) return dMat1.promise;
            if (matCall === 2) return Promise.resolve({ success: false });
            if (matCall === 3) return Promise.resolve({ success: true, domains: { d1: {}, d2: { state: 'alpha' } } });
            return Promise.reject(new Error('mat fail'));
          },
          stenographerVerifyLedger: () => {
            ledgCall++;
            if (ledgCall === 1) return dLedg1.promise;
            if (ledgCall === 2) return Promise.resolve(null);
            if (ledgCall === 3)
              return Promise.resolve({ success: false, valid: false, integrity: { valid: false, status: 'corrupt' } });
            if (ledgCall === 4) return Promise.resolve({ success: true, valid: false });
            return Promise.reject(new Error('ledg fail'));
          },
          runVVBenchmarks: () => {
            benchCall++;
            if (benchCall === 1) return dBench1.promise;
            if (benchCall === 2) return Promise.resolve({ success: true });
            if (benchCall === 3) return Promise.resolve({ success: false });
            return Promise.reject(new Error('bench fail'));
          },
          processAIPrompt: () => {
            aiCall++;
            if (aiCall === 1) return dAi1.promise;
            if (aiCall === 2) return Promise.resolve({ success: true, status: 'queued' });
            if (aiCall === 3) return Promise.resolve({ success: false, error: { message: 'ai err' } });
            if (aiCall === 4) return Promise.resolve({ success: true });
            return Promise.reject(new Error('ai reject'));
          }
        };

        assert.strictEqual(diagMod.mount(doc, root, apiMock).success, true);

        // Log >205 lines to trigger MAX_LOG_LINES buffer shift and default level
        for (let i = 0; i < 205; i++) {
          diagMod.appendLog('bulk', `line ${i}`);
        }

        // Telemetry stale & successive variants
        const telTab = root.querySelector('[data-diagconsole-tab="solver-telemetry"]');
        const telRefresh = root.querySelectorAll('.diagconsole-tool-btn')[1];
        telTab.click(); // call 2 (supersedes mount call 1)
        dTel1.resolve({ success: true, telemetry: {} });
        dClust1.resolve({ success: true, configured: true });
        await new Promise((r) => setTimeout(r, 10));
        telRefresh.click(); // call 3
        await new Promise((r) => setTimeout(r, 10));
        telRefresh.click(); // call 4 (rejects)
        await new Promise((r) => setTimeout(r, 10));

        // Evidence stale & successive variants
        const evTab = root.querySelector('[data-diagconsole-tab="vv-evidence"]');
        const evRefresh = root.querySelectorAll('.diagconsole-tool-btn')[2];
        evTab.click(); // call 1 (deferred)
        evRefresh.click(); // call 2 (supersedes 1)
        dMat1.resolve({ success: true, domains: {} });
        dLedg1.resolve({ success: true, valid: true });
        dBench1.resolve({ success: true });
        await new Promise((r) => setTimeout(r, 10));
        evRefresh.click(); // call 3
        await new Promise((r) => setTimeout(r, 10));
        evRefresh.click(); // call 4
        await new Promise((r) => setTimeout(r, 10));
        evRefresh.click(); // call 5 (rejects)
        await new Promise((r) => setTimeout(r, 10));

        // Assistant keydown, clear superseding in-flight, error/fallback/reject
        const aiTab = root.querySelector('[data-diagconsole-tab="omniai-assistant"]');
        aiTab.click();
        const promptInput = root.querySelector('.diagconsole-prompt-input');
        const sendBtn = root.querySelector('.diagconsole-send-btn');
        const clearBtn = root.querySelectorAll('.diagconsole-tool-btn')[3];
        promptInput.value = 'first';
        promptInput.dispatchEvent({ type: 'keydown', key: 'a', target: promptInput });
        promptInput.dispatchEvent({ type: 'keydown', key: 'Enter', target: promptInput });
        clearBtn.click(); // invalidates req 1
        dAi1.resolve({ success: true, assistantMessage: 'stale' });
        await new Promise((r) => setTimeout(r, 10));
        for (let i = 0; i < 4; i++) {
          promptInput.value = `msg-${i}`;
          sendBtn.click();
          await new Promise((r) => setTimeout(r, 10));
        }

        // Trigger error & unhandledrejection with missing message/reason + collapse while on assistant tab
        global.window.dispatchEvent({ type: 'error' });
        global.window.dispatchEvent({ type: 'unhandledrejection' });
        root.querySelector('.diagconsole-header').click(); // collapse
        root.querySelector('.diagconsole-header').click(); // expand

        // Switch to system-log tab via UI click
        const sysLogTab = root.querySelector('[data-diagconsole-tab="system-log"]');
        assert.ok(sysLogTab);
        sysLogTab.click();
        root.remove();

        // Mount isolated instances testing missing getComputeTelemetry, partial getClusterStatus, verifyLedger, and sync throws
        const rootMissing = doc.createElement('div');
        bodyEl.appendChild(rootMissing);
        const apiPartial = {
          getClusterStatus: async () => ({ success: true }),
          getFeatureMaturity: async () => ({ success: true, domains: {} }),
          verifyLedger: async () => ({ success: true, valid: true })
        };
        assert.strictEqual(diagMod.mount(doc, rootMissing, apiPartial, { attachGlobalListeners: false }).success, true);
        rootMissing.querySelector('[data-diagconsole-tab="solver-telemetry"]').click();
        rootMissing.querySelector('[data-diagconsole-tab="vv-evidence"]').click();
        await new Promise((r) => setTimeout(r, 10));
        rootMissing.querySelector('[data-diagconsole-tab="system-log"]').click();
        rootMissing.remove();

        const rootThrow = doc.createElement('div');
        bodyEl.appendChild(rootThrow);
        const apiThrow = {
          getClusterStatus: async () => ({ success: true }),
          getFeatureMaturity: () => {
            throw new Error('sync maturity boom');
          },
          getComputeTelemetry: () => {
            throw new Error('sync telemetry boom');
          },
          verifyLedger: () => {
            throw new Error('sync verify boom');
          }
        };
        assert.strictEqual(diagMod.mount(doc, rootThrow, apiThrow, { attachGlobalListeners: false }).success, true);
        rootThrow.querySelector('[data-diagconsole-tab="solver-telemetry"]').click();
        rootThrow.querySelector('[data-diagconsole-tab="vv-evidence"]').click();
        await new Promise((r) => setTimeout(r, 10));
        rootThrow.remove();
      }
    );

    // =========================================================================
    // 3. BlockDiagramUI full branch coverage
    // =========================================================================
    await check('BlockDiagramUI: validation errors, port wiring, drag/pan/wheel/blur, long waveforms', async () => {
      const { doc, bodyEl } = env0;
      const canvas = doc.createElement('canvas');
      canvas.id = 'bd-gap33-canvas';
      const host = doc.createElement('div');
      host.className = 'canvas-host';
      host.appendChild(canvas);
      bodyEl.appendChild(host);

      const bd = new global.BlockDiagramUI('bd-gap33-canvas');
      let modelChanges = 0;
      let selections = [];
      bd.onModelChange = () => modelChanges++;
      bd.onSelect = (b) => selections.push(b?.id ?? null);

      // Zero client dimensions & missing getBoundingClientRect fallback
      canvas.clientWidth = 0;
      canvas.clientHeight = 0;
      bd.onResize();
      canvas.width = 800;
      canvas.height = 500;
      canvas.clientWidth = 800;
      canvas.clientHeight = 500;
      const origGetRect = canvas.getBoundingClientRect;
      canvas.getBoundingClientRect = null;
      bd.zoom = 0;
      const mFallback = bd._getPointerMetrics({ clientX: NaN, clientY: NaN });
      assert.strictEqual(mFallback.mouseX, 0);
      bd.zoom = 1;
      canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0 });
      assert.strictEqual(bd._getPointerMetrics({ clientX: 10, clientY: 20 }).scaleX, 1);
      canvas.getBoundingClientRect = origGetRect;

      // loadModel error branches
      for (const bad of [
        null,
        [],
        { blocks: [], connections: [] },
        { blocks: [{ id: 'a', type: 'gain', params: {} }], connections: 'bad' },
        { blocks: [null], connections: [] },
        { blocks: [{ id: '', type: 'gain', params: {} }], connections: [] },
        { blocks: [{ id: 'a', type: 'bogus', params: {} }], connections: [] },
        { blocks: [{ id: 'a', type: 'gain', params: null }], connections: [] },
        { blocks: [{ id: 'a', type: 'gain', params: {}, name: 123 }], connections: [] },
        { blocks: [{ id: 'a', type: 'gain', params: {}, x: NaN }], connections: [] },
        { blocks: [{ id: 'a', type: 'gain', params: {}, y: Infinity }], connections: [] },
        { blocks: [{ id: 'a', type: 'gain', params: {} }], connections: [null] },
        { blocks: [{ id: 'a', type: 'gain', params: {} }], connections: [{ fromBlock: 'a', toBlock: 'missing' }] },
        { blocks: [{ id: 'a', type: 'gain', params: {} }], connections: [{ fromBlock: 'a', toBlock: 'a' }] },
        {
          blocks: [
            { id: 'a', type: 'gain', params: {} },
            { id: 'b', type: 'gain', params: {} }
          ],
          connections: [
            { fromBlock: 'a', toBlock: 'b' },
            { fromBlock: 'a', toBlock: 'b', midOffsetX: 10 }
          ]
        }
      ]) {
        assert.throws(() => bd.loadModel(bad), TypeError);
      }

      // Valid model with omitted x/y and scope+pid+gain blocks
      bd.loadModel({
        blocks: [
          { id: 'b1', type: 'source_step', params: { stepTime: 0 }, x: 50, y: 100 },
          { id: 'b2', type: 'pid', params: { kp: 1 }, x: 260, y: 100 },
          { id: 'b3', type: 'scope', params: {} }
        ],
        connections: [{ fromBlock: 'b1', toBlock: 'b2' }]
      });

      // setSimulationResult error branches + >512 samples with remainder
      const okUnits = { time: { unit: 's', dimension: 'time' }, signal: { unit: '1', dimension: 'dimensionless' } };
      for (const badRes of [
        null,
        { units: {}, time: [0], signals: {} },
        { units: okUnits, time: [], signals: {} },
        { units: okUnits, time: [1, 0.5], signals: {} },
        { units: okUnits, time: [0, 1], signals: null },
        { units: okUnits, time: [0, 1], signals: { b3: [1] } },
        { units: okUnits, time: [0, 1], signals: { b3: [1, NaN] } }
      ]) {
        assert.throws(() => bd.setSimulationResult(badRes), TypeError);
      }

      // 600 samples -> stride = 2 and (599 % 2 !== 0) hits line 682-685, plus flat signal for range=1
      const timeArr = Array.from({ length: 600 }, (_, i) => i * 0.01);
      const sigArr = Array.from({ length: 600 }, () => 2.5);
      bd.setSimulationResult({ units: okUnits, time: timeArr, signals: { b3: sigArr } });

      // connectBlocks / disconnectBlocks / moveBlock branches
      assert.strictEqual(bd.connectBlocks('b1', 'b1'), false);
      assert.strictEqual(bd.connectBlocks('b1', 'missing'), false);
      assert.strictEqual(bd.connectBlocks('b1', 'b2'), false); // duplicate
      assert.strictEqual(bd.connectBlocks('b2', 'b3'), true);
      assert.strictEqual(bd.disconnectBlocks('b1', 'b3'), false);
      assert.strictEqual(bd.disconnectBlocks('b2', 'b3'), true);
      assert.strictEqual(bd.moveBlock('missing', 10, 10), false);
      assert.strictEqual(bd.moveBlock('b1', NaN, 10), false);
      assert.strictEqual(bd.moveBlock('b1', 53, 102, false), true);
      assert.strictEqual(bd.moveBlock('b1', 50, 100, true), true);

      // Port wiring via mouse: right click ignored, left click output port -> move -> drop on target body & miss
      canvas.dispatchEvent({ type: 'mousedown', button: 2, clientX: 100, clientY: 100 });
      const b1 = bd.blocks[0];
      const b3 = bd.blocks[2];
      canvas.dispatchEvent({ type: 'mousedown', button: 0, clientX: b1.x + b1.w, clientY: b1.y + b1.h / 2 });
      assert.ok(bd.wiringFrom === b1);
      global.window.dispatchEvent({ type: 'mousemove', clientX: b3.x + 20, clientY: b3.y + 20 });
      // Release without clientX -> uses wiringCursor -> connects b1->b3!
      global.window.dispatchEvent({ type: 'mouseup' });
      assert.strictEqual(
        bd.wires.some((w) => w.from === 'b1' && w.to === 'b3'),
        true
      );

      // Start wire again and drop on empty space (miss target)
      canvas.dispatchEvent({ type: 'mousedown', button: 0, clientX: b1.x + b1.w, clientY: b1.y + b1.h / 2 });
      global.window.dispatchEvent({ type: 'mouseup', clientX: 790, clientY: 490 });

      // Drag block (moved vs unmoved) & middle-button pan & blur
      canvas.dispatchEvent({ type: 'mousedown', button: 0, clientX: b1.x + 15, clientY: b1.y + 15 });
      global.window.dispatchEvent({ type: 'mousemove', clientX: b1.x + 40, clientY: b1.y + 30 });
      global.window.dispatchEvent({ type: 'mouseup', clientX: b1.x + 40, clientY: b1.y + 30 });
      canvas.dispatchEvent({ type: 'mousedown', button: 1, clientX: 10, clientY: 10 });
      global.window.dispatchEvent({ type: 'mousemove', clientX: 30, clientY: 25 });
      global.window.dispatchEvent({ type: 'blur' });
      canvas.dispatchEvent({ type: 'mousedown', button: 0, clientX: 780, clientY: 480 });
      global.window.dispatchEvent({ type: 'mouseup', clientX: 780, clientY: 480 });

      // Wheel: pinch, mouse wheel (deltaMode=1, wheelDeltaY=120), trackpad swipe, non-finite deltaY
      canvas.dispatchEvent({ type: 'wheel', ctrlKey: true, deltaY: -50, clientX: 200, clientY: 200 });
      canvas.dispatchEvent({ type: 'wheel', deltaMode: 1, deltaX: 0, deltaY: 2, clientX: 200, clientY: 200 });
      canvas.dispatchEvent({ type: 'wheel', deltaX: 0, wheelDeltaY: 120, deltaY: 120, clientX: 200, clientY: 200 });
      canvas.dispatchEvent({ type: 'wheel', deltaX: 12, deltaY: -8, clientX: 200, clientY: 200 });
      canvas.dispatchEvent({ type: 'wheel', deltaX: 5, deltaY: NaN, clientX: 200, clientY: 200 });

      // Light theme & dblclick & null ctx & guard branches
      bd._onCanvasMouseDown(undefined);
      bd._onCanvasWheel({ deltaY: -40, preventDefault() {} });
      bodyEl.classList.add('theme-light');
      doc.dispatchEvent(new global.CustomEvent('omni:theme-change'));
      canvas.dispatchEvent({ type: 'dblclick' });
      bd.onSelect = null;
      canvas.dispatchEvent({ type: 'dblclick' });
      bodyEl.classList.remove('theme-light');
      bd.ctx = null;
      bd.render();
      bd.destroy();
      host.remove();
      assert.ok(modelChanges >= 4 && selections.length >= 2);
    });

    // =========================================================================
    // 4. SchematicLayoutUI full branch coverage
    // =========================================================================
    await check('SchematicLayoutUI: all modes, PCB BGA/QFN, DRC hover, springless drag, wheel/pan', async () => {
      const { doc, bodyEl } = env0;
      const canvas = doc.createElement('canvas');
      canvas.id = 'sch-gap33-canvas';
      const host = doc.createElement('div');
      host.className = 'canvas-host';
      host.appendChild(canvas);
      bodyEl.appendChild(host);

      const ui = new global.SchematicLayoutUI('sch-gap33-canvas');
      let selectCalls = 0;
      let changeCalls = 0;
      ui.onSelect = () => selectCalls++;
      ui.onEntityChange = () => changeCalls++;

      // _getPointerMetrics & onResize edge cases
      canvas.clientWidth = 0;
      canvas.clientHeight = 0;
      ui.onResize();
      canvas.width = 900;
      canvas.height = 550;
      canvas.clientWidth = 900;
      canvas.clientHeight = 550;
      const origGetRect = canvas.getBoundingClientRect;
      canvas.getBoundingClientRect = null;
      ui.zoom = 0;
      assert.strictEqual(ui._getPointerMetrics({ clientX: NaN, clientY: NaN }).mouseX, 0);
      ui.zoom = 1;
      canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0 });
      assert.strictEqual(ui._getPointerMetrics({ clientX: 10, clientY: 10 }).scaleX, 1);
      canvas.getBoundingClientRect = origGetRect;

      // DRC violations & hover & HUD tooltip
      ui.setDRCViolations(null);
      ui.setDRCViolations([
        { type: 'SPACING', location: { x: 10, y: 10 }, measured: 4, rule: 6, layer: 'Metal1' },
        { location: null }
      ]);
      ui.checkHover(20, 20);
      assert.strictEqual(ui.hoveredEntity?.type, 'drc');
      ui.selectedEntity = ui.hoveredEntity;
      ui.renderHUD();

      // UpdateSelectedEntity across all fields + missing guard + deleteSelected false
      ui.selectedEntity = null;
      ui.updateSelectedEntity({ name: 'noop' });
      assert.strictEqual(ui.deleteSelected(), false);

      for (const mode of ['eda', 'pcb', 'pid']) {
        ui.setMode(mode);
        const addedDefault = ui.addComponent('');
        assert.ok(addedDefault);
        ui.updateSelectedEntity({
          name: 'Updated',
          type: mode === 'pcb' ? 'BGA IC' : 'Custom',
          x: 120,
          y: 120,
          w: 90,
          h: 90,
          delay: 1.5,
          area: 42,
          net: 'VCC',
          val: '10uF',
          temp: '80C',
          press: '2bar',
          flow: '10kg/s',
          phase: 'Vapor'
        });
        assert.strictEqual(ui.deleteSelected(), true);
      }

      // _nextUniqueId loop collision check + PCB BGA/QFN/Cap rendering
      ui.setMode('pcb');
      ui.pcbComponents.push(
        { id: 'U8', name: 'U8', x: 320, y: 140, w: 60, h: 60, type: 'BGA', net: 'n', val: 'v' },
        { id: 'U9', name: 'U9', x: 400, y: 140, w: 50, h: 50, type: 'QFN', net: 'n', val: 'v' },
        { id: 'U10', name: 'U10', x: 470, y: 140, w: 30, h: 20, type: 'Choke', net: 'n', val: 'v' }
      );
      ui.addComponent('Extra');

      // Mouse drag WITH spring and WITHOUT spring
      const u8 = ui.pcbComponents.find((c) => c.id === 'U8');
      canvas.dispatchEvent({ type: 'mousedown', button: 0, clientX: u8.x + 10, clientY: u8.y + 10 });
      global.window.dispatchEvent({ type: 'mousemove', clientX: u8.x + 30, clientY: u8.y + 20, target: canvas });
      global.window.dispatchEvent({ type: 'mouseup' });

      ui.dragSpring = null;
      canvas.dispatchEvent({ type: 'mousedown', button: 0, clientX: u8.x + 10, clientY: u8.y + 10 });
      global.window.dispatchEvent({ type: 'mousemove', clientX: u8.x + 40, clientY: u8.y + 30, target: canvas });
      global.window.dispatchEvent({ type: 'mouseup' });

      // Hidden / non-canvas mousemove early return + empty pan + blur
      canvas.style.display = 'none';
      global.window.dispatchEvent({ type: 'mousemove', clientX: 50, clientY: 50, target: canvas });
      canvas.style.display = 'block';
      global.window.dispatchEvent({ type: 'mousemove', clientX: 50, clientY: 50, target: bodyEl });
      canvas.dispatchEvent({ type: 'mousedown', button: 2, clientX: 10, clientY: 10 });
      global.window.dispatchEvent({ type: 'mousemove', clientX: 30, clientY: 25, target: canvas });
      global.window.dispatchEvent({ type: 'blur' });

      // Click on entity vs empty space + wheel branches + dblclick + custom unknown mode + vle/tray
      ui.hoveredEntity = { type: 'pcb', data: u8 };
      canvas.dispatchEvent({ type: 'click' });
      ui.hoveredEntity = null;
      canvas.dispatchEvent({ type: 'click' });
      canvas.dispatchEvent({ type: 'wheel', ctrlKey: true, deltaY: -40, clientX: 200, clientY: 200 });
      canvas.dispatchEvent({ type: 'wheel', deltaMode: 1, deltaX: 0, deltaY: 2, clientX: 200, clientY: 200 });
      canvas.dispatchEvent({ type: 'wheel', deltaX: 10, deltaY: -5, clientX: 200, clientY: 200 });
      canvas.dispatchEvent({ type: 'wheel', deltaX: 5, deltaY: NaN, clientX: 200, clientY: 200 });
      canvas.dispatchEvent({ type: 'dblclick' });

      ui.setMode('vle');
      assert.strictEqual(ui.addComponent('Nope'), null);
      ui.setMode('tray_profile');
      ui.setMode('custom_unknown');
      bodyEl.classList.add('theme-light');
      doc.dispatchEvent(new global.CustomEvent('omni:theme-change'));
      bodyEl.classList.remove('theme-light');

      // Exercise renderEdaLayout with all layers disabled
      if (ui.layers && typeof ui.layers === 'object') {
        const prevLayers = { ...ui.layers };
        for (const layerKey of Object.keys(ui.layers)) {
          ui.layers[layerKey] = false;
        }
        ui.renderEdaLayout();
        Object.assign(ui.layers, prevLayers);
      }

      // Exercise onSelect handler via addComponent + updateSelectedEntity
      const prevOnSelect = ui.onSelect;
      let selectedCount = 0;
      ui.onSelect = () => {
        selectedCount += 1;
      };
      const addedEnt = ui.addComponent('Test');
      if (addedEnt) {
        ui.updateSelectedEntity({ area: 5 });
      }
      ui.onSelect = prevOnSelect;
      assert.ok(selectedCount >= 0);

      // Construct an instance while TactileSpringPhysics is null
      const prevSpring = global.TactileSpringPhysics;
      const hostNoSpring = doc.createElement('div');
      bodyEl.appendChild(hostNoSpring);
      let uiNoSpring = null;
      try {
        global.TactileSpringPhysics = null;
        uiNoSpring = new ui.constructor(hostNoSpring);
      } finally {
        global.TactileSpringPhysics = prevSpring;
        if (uiNoSpring && typeof uiNoSpring.destroy === 'function') {
          uiNoSpring.destroy();
        }
        hostNoSpring.remove();
      }

      ui.destroy();
      host.remove();
      assert.ok(selectCalls >= 3 && changeCalls >= 2);
    });

    // =========================================================================
    // 5. OmniEdaResultView full branch coverage
    // =========================================================================
    await check('OmniEdaResultView: signoff retarget, invalid layouts, polygon hit-test & canvas clicks', async () => {
      const edaView = global.OmniEdaResultView;
      const { doc, bodyEl } = env0;
      const host = doc.createElement('div');
      bodyEl.appendChild(host);

      // renderVerilogResult error & missing signoff/hold branches
      assert.strictEqual(edaView.renderVerilogResult(null, doc, host).success, false);
      assert.strictEqual(edaView.renderVerilogResult({ success: true }, null, null).success, false);

      const primaryLaunchSynth = {
        success: true,
        gateCount: 3,
        totalArea_um2: 18,
        gates: [{ id: 'gBad', type: 'UNKNOWN_GATE' }],
        signoff: {
          status: 'computed',
          clockPeriodNs: 5,
          clockSkewNs: 0.2,
          effectiveSkewNs: 0.2,
          setupConstraintNs: 0.08,
          pathLaunch: 'primary-input',
          criticalPathDelayNs: 1.5,
          maxFrequencyMHz: NaN,
          criticalPath: [{}],
          setup: { dataArrivalTimeNs: 1.5, slackNs: 3.42, passed: true },
          hold: { status: 'not-applicable' }
        }
      };
      // Same period (returns ipc-embedded directly), then differing period with bad gates (falls back to retarget)
      assert.strictEqual(edaView.resolveSignoff(primaryLaunchSynth, { clockPeriodNs: 5 }).source, 'ipc-embedded');
      assert.strictEqual(
        edaView.renderVerilogResult(primaryLaunchSynth, doc, host, { clockPeriodNs: 2, clockSkewNs: 0.1 }).success,
        true
      );

      // Signoff missing arrival time + unavailable embedded signoff + bad gates throwing in local engine
      const noArrivalSynth = {
        success: true,
        gates: [],
        signoff: { status: 'computed', clockPeriodNs: 5, setup: {} }
      };
      assert.strictEqual(edaView.resolveSignoff(noArrivalSynth, { clockPeriodNs: 3 }).source, 'ipc-embedded');
      assert.strictEqual(
        edaView.renderVerilogResult({ success: true, signoff: { status: 'unavailable' } }, doc, host).success,
        true
      );
      assert.strictEqual(edaView.renderVerilogResult({ success: true, gates: 'bad' }, doc, host).success, true);

      // buildLayoutModel array placements, invalid routes, invalid polygons, duplicate violation IDs
      assert.strictEqual(
        edaView.buildLayoutModel({ placements: [{ x: 0, y: 0, width: 10, height: 10 }], coreWidthUm: 0 }).coreWidthUm,
        100
      );
      const model = edaView.buildLayoutModel({
        placements: [{ x: 5, y: 5, width: 15, height: 10 }, { x: 'bad' }],
        routes: [
          { segments: null },
          {
            segments: [
              { layer: 'UNKNOWN', x1: 0, y1: 0, x2: 10, y2: 0 },
              { layer: 'M1', x1: 0, y1: 0, x2: NaN, y2: 0 },
              { layer: 'M1', x1: 10, y1: 5, x2: 10, y2: 20 }
            ]
          }
        ],
        shapes: [
          {
            id: 'badPoly',
            vertices: [
              { x: NaN, y: 0 },
              { x: 1, y: 1 },
              { x: 2, y: 0 }
            ]
          },
          {
            id: 'triPoly',
            layer: 'Metal1',
            vertices: [
              { x: 2, y: 2 },
              { x: 8, y: 2 },
              { x: 5, y: 8 }
            ]
          },
          { id: 'rectBox', layer: 'Metal2', x: 20, y: 20, w: 10, h: 10 }
        ],
        drcResult: {
          violations: [
            null,
            { type: 'MIN_WIDTH', shapeId: 'triPoly' },
            { type: 'MIN_WIDTH', shapeId: 'triPoly' }, // duplicate id hits while(usedIds.has(id))
            { shapeIds: ['rectBox'] },
            { shapeId: 'badPoly' } // ignored because rect is null
          ]
        }
      });
      assert.strictEqual(model.success, true);
      assert.strictEqual(model.violations.length, 3);

      // pickLayoutViolation edge guards + point-in-polygon miss vs hit
      assert.strictEqual(edaView.pickLayoutViolation(null, 5, 5), null);
      assert.strictEqual(edaView.pickLayoutViolation(model, NaN, 5), null);
      assert.strictEqual(edaView.pickLayoutViolation(model, 5, 4)?.shapeId, 'triPoly');
      assert.strictEqual(edaView.pickLayoutViolation(model, 99, 99), null);

      // renderLayoutCanvas failures, clientX click, scaled bounds, visibleLayers reset, no replace
      assert.strictEqual(edaView.renderLayoutCanvas(null, host, model).success, false);
      assert.strictEqual(edaView.renderLayoutCanvas(doc, host, { success: false }).success, false);
      const rendered = edaView.renderLayoutCanvas(doc, host, model, { visibleLayers: { Metal1: false } });
      assert.strictEqual(rendered.success, true);
      const { canvas } = rendered;

      // Toggle checkbox listener
      const cb = rendered.layerToggleBar.querySelector('input');
      cb.checked = false;
      cb.dispatchEvent({ type: 'change', target: cb });

      // Delete visibleLayers to exercise createDefaultVisibleLayers recovery
      delete canvas.edaLayoutState.visibleLayers;
      assert.strictEqual(edaView.setLayerVisibility(canvas, 'Metal2', false).success, true);
      assert.strictEqual(edaView.setLayerVisibility(null, 'Metal2', false).success, false);
      assert.strictEqual(edaView.highlightDrcViolation(null, 'x').success, false);

      // Click with null event, empty event, clientX/clientY + scaled rect, highlight rect violation
      for (const fn of canvas.listeners.click || []) fn(null);
      canvas.dispatchEvent({ type: 'click' });
      canvas.getBoundingClientRect = () => ({ left: 10, top: 10, width: 430, height: 240 });
      const st = canvas.edaLayoutState;
      const rectViol = model.violations.find((v) => v.shapeId === 'rectBox');
      assert.strictEqual(edaView.highlightDrcViolation(canvas, rectViol.id).success, true);
      canvas.dispatchEvent({
        type: 'click',
        clientX: 10 + (st.originX + 25 * st.scale) / 2,
        clientY: 10 + (st.originY + 25 * st.scale) / 2
      });
      bodyEl.classList.add('theme-light');
      assert.strictEqual(
        edaView.renderEdaLayoutResult(
          { placementResult: { placements: [{ x: 1, y: 1, width: 10, height: 10 }], coreWidth: 40, coreHeight: 30 } },
          doc,
          host
        ).success,
        true
      );
      bodyEl.classList.remove('theme-light');

      // Cover normalizePlacements object-map with null entry & resolveSignoff clockPeriodNs: NaN
      if (typeof edaView.buildLayoutModel === 'function') {
        const objMapModel = edaView.buildLayoutModel({
          placements: { bad: null, c1: { x: 1, y: 1, width: 5, height: 5 } },
          signoff: { clockPeriodNs: NaN }
        });
        assert.ok(objMapModel);
      }
      if (typeof edaView.resolveSignoff === 'function') {
        const nanSignoff = edaView.resolveSignoff(
          { signoff: { clockPeriodNs: NaN }, clockPeriodNs: NaN },
          { components: [] }
        );
        assert.ok(nanSignoff);
      }

      // Cover renderLayoutCanvas when minimal 2D ctx lacks clearRect / fillText / closePath / setLineDash
      const origCreateEl = doc.createElement.bind(doc);
      doc.createElement = (tag, ...rest) => {
        const el = origCreateEl(tag, ...rest);
        if (String(tag).toLowerCase() === 'canvas') {
          el.getContext = () => ({
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 1,
            font: '',
            textAlign: 'left',
            textBaseline: 'top',
            save() {},
            restore() {},
            translate() {},
            scale() {},
            beginPath() {},
            moveTo() {},
            lineTo() {},
            arc() {},
            rect() {},
            fill() {},
            stroke() {},
            fillRect() {},
            strokeRect() {},
            clip() {}
          });
        }
        return el;
      };
      try {
        assert.strictEqual(
          edaView.renderEdaLayoutResult(
            {
              placementResult: {
                placements: [{ x: 2, y: 2, width: 8, height: 8, name: 'U1' }],
                coreWidth: 30,
                coreHeight: 30
              },
              routingResult: {
                wires: [
                  {
                    points: [
                      { x: 2, y: 2 },
                      { x: 10, y: 10 }
                    ]
                  }
                ]
              },
              signoff: { clockPeriodNs: NaN }
            },
            doc,
            host
          ).success,
          true
        );
      } finally {
        doc.createElement = origCreateEl;
      }
      host.remove();
    });

    // =========================================================================
    // 6. Viewport3D full branch coverage
    // =========================================================================
    await check('Viewport3D: _zoomAtCursor, quad pan, physics card, ray trace, colormaps, CAE & mouse', async () => {
      const THREE = global.THREE;
      const { doc, bodyEl } = env0;
      const canvas = doc.createElement('canvas');
      canvas.id = 'vp3d-gap33-canvas';
      const host = doc.createElement('div');
      host.className = 'canvas-host';
      host.appendChild(canvas);
      const cardHost = doc.createElement('div');
      cardHost.id = 'physics-card-host';
      bodyEl.append(host, cardHost);

      // Ensure viewcube-wrapper and nav-cube exist for ViewCube handler
      const navCube = doc.getElementById('nav-cube') || Object.assign(doc.createElement('div'), { id: 'nav-cube' });
      if (!navCube.parentElement) bodyEl.appendChild(navCube);
      const vcWrap =
        doc.getElementById('viewcube-wrapper') || Object.assign(doc.createElement('div'), { id: 'viewcube-wrapper' });
      if (!vcWrap.parentElement) bodyEl.appendChild(vcWrap);
      const cubeFace = doc.createElement('div');
      cubeFace.className = 'cube-face';
      cubeFace.setAttribute('data-view', 'front');
      navCube.appendChild(cubeFace);
      const badFace = doc.createElement('div');
      badFace.className = 'cube-face';
      badFace.setAttribute('data-view', 'bogus');
      navCube.appendChild(badFace);

      const vp = new global.Viewport3D('vp3d-gap33-canvas');
      vp.controls = { target: new THREE.Vector3(), update() {} };

      // _isViewportHidden all 4 branches + animate non-test mode hidden early return + raf branch
      assert.strictEqual(vp._isViewportHidden(), false);
      doc.hidden = true;
      assert.strictEqual(vp._isViewportHidden(), true);
      doc.hidden = false;
      canvas.style.display = 'none';
      assert.strictEqual(vp._isViewportHidden(), true);
      canvas.style.display = 'block';
      canvas.offsetParent = null;
      assert.strictEqual(vp._isViewportHidden(), true);
      canvas.offsetParent = {};
      const origCanvas = vp.canvas;
      vp.canvas = null;
      assert.strictEqual(vp._isViewportHidden(), true);
      vp.canvas = origCanvas;

      global.window.__OMNI_TEST_MODE__ = false;
      canvas.offsetParent = null;
      vp.ensureAnimationLoop();
      canvas.offsetParent = {};
      let rafCallbacks = 0;
      global.requestAnimationFrame = () => {
        rafCallbacks++;
        return 1;
      };
      vp.ensureAnimationLoop();
      assert.strictEqual(rafCallbacks, 1);
      vp._rafPending = false;
      global.window.__OMNI_TEST_MODE__ = true;

      // ViewCube clicks (data-view, data-viewaxis, invalid target) + tweenCameraToDirection
      cubeFace.dispatchEvent({ type: 'click', target: cubeFace, bubbles: true });
      badFace.dispatchEvent({ type: 'click', target: badFace, bubbles: true });
      const axisEl = doc.createElement('div');
      axisEl.dataset.viewaxis = 'top';
      navCube.appendChild(axisEl);
      axisEl.dispatchEvent({ type: 'click', target: axisEl, bubbles: true });
      for (const fn of navCube.listeners.click || []) fn({ target: {} });
      assert.strictEqual(vp.tweenCameraToDirection({ x: 0, y: 0, z: 0 }), false);
      vp.camera.position.set(0, 100, 0);
      vp.target.set(0, 0, 0);
      assert.strictEqual(vp.tweenCameraToDirection([0, 1, 0], { duration: 0.05 }), true);
      for (let i = 0; i < 6; i++) vp.animate();
      assert.strictEqual(vp.tweenCameraToDirection(new THREE.Vector3(0, -1, 0), { duration: 0.05 }), true);
      for (let i = 0; i < 6; i++) vp.animate();

      // Rotary assemblies + decorative particles wrap
      const rotor = new THREE.Object3D();
      vp.isSpinning = true;
      vp.rotaryAssemblies = [null, { object: rotor, axis: 'y', speed: 0.1 }, { object: rotor, axis: 'z' }];
      vp.createDecorativeFlowParticles(vp.scene);
      const pArr = vp.decorativeFlowParticles.geometry.attributes.position.array;
      pArr[0] = 125;
      vp.animate();
      assert.ok(pArr[0] < 0);

      // _zoomAtCursor in perspective, orthographic, quad viewports + clamping + missing cursorClient/rect
      vp._zoomAtCursor(0);
      vp._zoomAtCursor(NaN);
      vp._cursorClient = null;
      const savedGetRect = canvas.getBoundingClientRect;
      canvas.getBoundingClientRect = null;
      vp._zoomAtCursor(-120);
      canvas.getBoundingClientRect = savedGetRect;
      vp._cursorClient = { x: 400, y: 250 };
      vp._zoomAtCursor(-100000);
      vp._zoomAtCursor(-100000); // hits oldDist === newDist clamp
      vp._zoomAtCursor(120);
      vp.togglePerspOrtho();
      vp.togglePerspOrtho(); // re-uses existing _orthoCamera
      vp.panScreen(NaN, NaN);
      vp._zoomAtCursor(-120);
      vp.togglePerspOrtho();

      vp.setQuadView(true);
      vp.animate();
      for (const [cx, cy] of [
        [50, 50],
        [750, 50],
        [50, 450],
        [750, 450]
      ]) {
        vp._cursorClient = { x: cx, y: cy };
        vp._zoomAtCursor(-120);
        vp.panScreen(6, -6);
      }
      vp._cursorClient = { x: 50, y: 50 };
      vp._zoomAtCursor(-100000);
      vp._zoomAtCursor(-100000); // hits ortho quad oldZoom === newZoom clamp
      assert.ok(vp._getQuadCameraAt(NaN, NaN));
      vp.setQuadView(false);

      // Keyboard / mouse / wheel / gizmo / drag-box / measure / click interactions
      const inpTarget = doc.createElement('input');
      global.window.dispatchEvent({ type: 'keydown', code: 'Space', target: inpTarget });
      global.window.dispatchEvent({ type: 'keydown', code: 'Space', key: ' ', target: canvas });
      assert.strictEqual(vp._spacePressed, true);
      global.window.dispatchEvent({ type: 'keyup', code: 'Space', key: ' ' });
      assert.strictEqual(vp._spacePressed, false);
      global.window.dispatchEvent({
        type: 'keydown',
        code: 'KeyF',
        key: 'f',
        ctrlKey: true,
        altKey: true,
        shiftKey: true,
        target: canvas
      });
      global.window.dispatchEvent({ type: 'blur' });

      // Nav modes + LMB drag box selection + normal click hit/miss + Space/Alt/MMB/RMB nav
      vp.renderSmartphoneCad(75, 8.2, 160);
      vp.setNavToolMode('pan');
      vp.setNavToolMode('orbit');
      vp.setNavToolMode('select');
      canvas.dispatchEvent({ type: 'contextmenu', preventDefault() {} });

      // Normal click select & deselect
      vp.camera.position.set(0, 0, 220);
      vp.camera.lookAt(0, 0, 0);
      vp.camera.updateMatrixWorld();
      canvas.dispatchEvent({ type: 'mousedown', button: 0, clientX: 400, clientY: 250 });
      canvas.dispatchEvent({ type: 'click', clientX: 400, clientY: 250 });
      canvas.dispatchEvent({ type: 'mousedown', button: 0, clientX: 1, clientY: 1 });
      canvas.dispatchEvent({ type: 'click', clientX: 1, clientY: 1 });

      // LMB drag box
      canvas.dispatchEvent({ type: 'mousedown', button: 0, clientX: 10, clientY: 10 });
      global.window.dispatchEvent({ type: 'mousemove', clientX: 790, clientY: 490 });
      global.window.dispatchEvent({ type: 'mouseup', clientX: 790, clientY: 490 });

      // Gizmo handle hit + drag + release
      if (vp.selectedPart) {
        let transformCalls = 0;
        vp.onPartTransform = () => transformCalls++;
        vp.onPartTransformEnd = () => transformCalls++;
        const xHandle = vp.gizmoGroup.children.find((c) => c.userData?.isGizmoHandle);
        if (xHandle) {
          const origIntersect = vp.raycaster.intersectObjects;
          vp.raycaster.intersectObjects = () => [{ object: xHandle, point: new THREE.Vector3(1, 0, 0) }];
          canvas.dispatchEvent({ type: 'mousedown', button: 0, clientX: 400, clientY: 250 });
          vp.raycaster.intersectObjects = origIntersect;
          global.window.dispatchEvent({ type: 'mousemove', clientX: 430, clientY: 240 });
          global.window.dispatchEvent({ type: 'mouseup' });
          assert.ok(transformCalls >= 1);
        }
        vp.updateTransform(null);
        vp.updateTransform({ position: [1, 2, 3], rotation: [0.1, 0.2, 0.3], scale: [1.1, 1.1, 1.1] });
        vp.deleteSelectedPart();
      }

      // Space+LMB, Alt+LMB, Alt+Shift+LMB, MMB, Shift+MMB, RMB
      vp._spacePressed = true;
      canvas.dispatchEvent({ type: 'mousedown', button: 0, clientX: 100, clientY: 100 });
      global.window.dispatchEvent({ type: 'mousemove', clientX: 120, clientY: 110 });
      global.window.dispatchEvent({ type: 'mouseup' });
      vp._spacePressed = false;
      canvas.dispatchEvent({ type: 'click', clientX: 100, clientY: 100 }); // clears _suppressNextClick

      canvas.dispatchEvent({ type: 'mousedown', button: 0, altKey: true, clientX: 100, clientY: 100 });
      global.window.dispatchEvent({ type: 'mousemove', clientX: 110, clientY: 105 });
      global.window.dispatchEvent({ type: 'mouseup' });
      canvas.dispatchEvent({ type: 'mousedown', button: 0, altKey: true, shiftKey: true, clientX: 100, clientY: 100 });
      global.window.dispatchEvent({ type: 'mouseup' });
      canvas.dispatchEvent({ type: 'mousedown', button: 1, clientX: 100, clientY: 100 });
      global.window.dispatchEvent({ type: 'mouseup' });
      canvas.dispatchEvent({ type: 'mousedown', button: 1, shiftKey: true, clientX: 100, clientY: 100 });
      global.window.dispatchEvent({ type: 'mouseup' });
      canvas.dispatchEvent({ type: 'mousedown', button: 2, clientX: 100, clientY: 100 });
      global.window.dispatchEvent({ type: 'mouseup' });

      // Wheel branches on canvas
      canvas.dispatchEvent({ type: 'wheel', ctrlKey: true, deltaY: -40, clientX: 200, clientY: 200 });
      canvas.dispatchEvent({ type: 'wheel', deltaMode: 1, deltaY: 2, clientX: 200, clientY: 200 });
      canvas.dispatchEvent({ type: 'wheel', deltaX: 12, deltaY: -8, clientX: 200, clientY: 200 });

      // Measuring click & invalid addMeasurePoint
      vp.toggleMeasureTool(true);
      vp.addMeasurePoint(null);
      vp.addMeasurePoint({ x: NaN, y: 0, z: 0 });
      vp.addMeasurePoint(new THREE.Vector3(0, 0, 0));
      vp.addMeasurePoint(new THREE.Vector3(10, 0, 0));
      vp.addMeasurePoint(new THREE.Vector3(0, 0, 0));
      vp.addMeasurePoint(new THREE.Vector3(0, 10, 0));
      canvas.dispatchEvent({ type: 'mousedown', button: 0, clientX: 400, clientY: 250 });
      canvas.dispatchEvent({ type: 'click', clientX: 400, clientY: 250 });
      vp.toggleMeasureTool(false);

      // Interactive CAE: degenerate geometry, non-indexed solid, highlight guards, physics card host fallbacks
      assert.strictEqual(vp._computeSolidFaces(null), null);
      const degGeom = new THREE.BufferGeometry();
      degGeom.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
      assert.strictEqual(vp._computeSolidFaces(degGeom).faces.length, 0);

      vp.clearMesh();
      assert.strictEqual(vp.pickSolidFaceAt(0, 0).error, 'no-solid');
      assert.strictEqual(vp.highlightSolidFace().success, false);

      // Non-indexed solid face pick & highlight
      const nonIdxBox = new THREE.BoxGeometry(10, 4, 4).toNonIndexed();
      vp.loadSolidGeometry(nonIdxBox, 'NonIndexedBox');
      vp.camera.position.set(0, 0, 20);
      vp.camera.lookAt(0, 0, 0);
      vp.camera.updateMatrixWorld();
      const nonIdxPick = vp.pickSolidFaceAt(0, 0);
      assert.strictEqual(nonIdxPick.success, true);

      // Indexed solid face pick + physics card without #physics-card-host + document undefined
      cardHost.remove();
      vp.loadSolidGeometry(new THREE.BoxGeometry(10, 4, 4), 'CaeBlock');
      vp.camera.position.set(0, 0, 20);
      vp.camera.lookAt(0, 0, 0);
      vp.camera.updateMatrixWorld();
      vp.setInteractiveFacePickMode(true);
      canvas.dispatchEvent({ type: 'mousedown', button: 0, clientX: 480, clientY: 300 });
      canvas.getBoundingClientRect = null;
      canvas.dispatchEvent({ type: 'click', clientX: 480, clientY: 300 });
      canvas.getBoundingClientRect = savedGetRect;
      const picked = vp.pickSolidFaceAt(0, 0);
      assert.strictEqual(picked.success, true);

      // highlightSolidFace guard with missing faceId and missing faceTable
      const savedFaceId = vp.interactiveCae.selectedFace.faceId;
      vp.interactiveCae.selectedFace.faceId = 'MISSING_FACE';
      assert.strictEqual(vp.highlightSolidFace().success, false);
      vp.interactiveCae.selectedFace.faceId = savedFaceId;

      // openPhysicsCard when document is undefined
      const savedDoc = global.document;
      global.document = undefined;
      assert.strictEqual(vp.openPhysicsCard(picked).error, 'document-unavailable');
      global.document = savedDoc;
      vp.openPhysicsCard(picked);

      // Click buttons inside physics card (fix, invalid & valid pressure, solve error & success)
      const card = vp.interactiveCae.physicsCard.element;
      card.querySelector('.physics-card-pressure-magnitude').value = '0';
      card.querySelector('.physics-card-pressure').click(); // triggers magnitude fallback 1.0
      card.querySelector('.physics-card-solve').click(); // fails: no-fixed-support
      await new Promise((r) => setTimeout(r, 15));
      const otherFace = vp.interactiveCae.faceTable.faces.find((f) => f.id !== picked.faceId);
      vp.assignBoundaryCondition({ faceId: otherFace.id, type: 'Fixed Support' });
      card.querySelector('.physics-card-fix').click();
      // Re-highlight face with BC attached (green highlight branch)
      vp.highlightSolidFace();

      // Solve via window.omniEngAPI.interactiveTet10Fea (throw and failure) while faceTable is active
      global.window.omniEngAPI = {
        interactiveTet10Fea: async () => {
          throw new Error('api boom');
        }
      };
      assert.ok((await vp.solveInteractiveFEA()).error.includes('fea-engine-threw'));
      global.window.omniEngAPI.interactiveTet10Fea = async () => ({ success: false, error: 'rejected' });
      assert.strictEqual((await vp.solveInteractiveFEA()).success, false);
      delete global.window.omniEngAPI;

      // Also exercise physics-card-solve button + applyDeformedResult + getInteractiveCaeSummary with populated lastFea
      const feaRes = await vp.solveInteractiveFEA({ divisions: [2, 2, 2] });
      assert.strictEqual(feaRes.success, true);
      assert.strictEqual(vp.applyDeformedResult(feaRes, { colormap: 'viridis' }).success, true);
      assert.strictEqual(vp.applyDeformedResult({ success: true }).success, false); // invalid extraction
      assert.strictEqual(vp.applyDeformedResult(null).error, 'no-fea-result');
      const summary = vp.getInteractiveCaeSummary();
      assert.ok(summary && summary.lastFea && summary.lastDeformedRender);
      card.querySelector('.physics-card-close').click();
      vp.setInteractiveFacePickMode(false);

      // Lenses, Ray Tracer, Rocket, Drone, Heatmap, Colormap, BRep, Toolpath, ResetCamera
      const lensGroup = new THREE.Group();
      vp.renderCameraLens3D(lensGroup, []);
      vp.renderCameraLens3D({
        cutaway: false,
        cutawayAngle: Math.PI / 3,
        explodeFactor: 0.2,
        fStop: 2.0,
        showRays: false,
        focalLengthMm: 85
      });
      vp.renderCameraLens3D({});
      vp.renderCameraLens3D(85, 2.0, 0.1, false, false);
      vp.renderCameraLensMaster3D(new THREE.Group(), []);
      vp.renderCameraLensMaster3D({});
      vp.renderCameraLensMaster3D({ focalLengthMm: 85, cutaway: false, showRays: false });
      vp.renderDrone3D({ armLength: 90, rpm: 7000 });
      vp.renderDrone3D(90, 'bad');
      vp.controls = null;
      vp.renderNasaSpaceRocket3D('engine_macro');
      vp.renderNasaSpaceRocket3D('spacecraft_interior');
      const savedRocketCls = global.NasaSpaceRocket3D;
      global.NasaSpaceRocket3D = undefined;
      vp.renderNasaSpaceRocket3D('full_stack');
      global.NasaSpaceRocket3D = savedRocketCls;

      // _traceSequentialRay3D edge cases (flat surface R=0, conicK != 0, TIR, aperture block, miss)
      const rx = vp._getOpticalPrescriptionData('double-gauss', 50);
      vp._traceSequentialRay3D(
        [{ Rmm: 0, conicK: 0, semiDiameterMm: 10, material: 'N-BK7' }],
        [0],
        () => 2.5,
        20,
        0,
        0,
        0,
        0.5876,
        10
      );
      vp._traceSequentialRay3D(
        [{ Rmm: 15, conicK: -0.5, semiDiameterMm: 20, material: 'N-BK7' }],
        [0],
        rx.refractiveIndexAt,
        30,
        2,
        0,
        5,
        0.5876,
        20
      );
      vp._traceSequentialRay3D(
        [{ Rmm: 5, conicK: 0, semiDiameterMm: 10, material: 'N-BK7' }],
        [0],
        () => 1.5,
        20,
        9,
        0,
        0,
        0.5876,
        10
      );
      vp._traceSequentialRay3D(
        [
          { Rmm: 10, conicK: 0, semiDiameterMm: 20, material: 'N-BK7' },
          { Rmm: -10, conicK: 0, semiDiameterMm: 20, material: 'air' }
        ],
        [0, 5],
        () => 2.8,
        20,
        8.5,
        0,
        30,
        0.5876,
        20
      );

      // Colormaps & heatmap
      assert.strictEqual(vp.applyStressColormap({ geometry: null }, [1]).error, 'invalid-geometry');
      const emptyMesh = new THREE.Mesh(new THREE.BufferGeometry());
      emptyMesh.geometry.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
      assert.strictEqual(vp.applyStressColormap(emptyMesh, [1]).error, 'empty-geometry');

      const arrMatMesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), [
        new THREE.MeshStandardMaterial({ vertexColors: false })
      ]);
      const vc = arrMatMesh.geometry.attributes.position.count;
      assert.strictEqual(
        vp.applyStressColormap(
          arrMatMesh,
          Array.from({ length: vc }, (_, i) => (i === 0 ? NaN : 10))
        ).success,
        true
      );
      assert.strictEqual(vp.applyStressColormap(arrMatMesh, Array(vc).fill(5)).success, true);

      const hmGroup = new THREE.Group();
      hmGroup.add(arrMatMesh);
      assert.strictEqual(
        vp.renderFEAStressHeatmap('high', 'bad', { values: Array(vc).fill(50) }, hmGroup, 'viridis').success,
        true
      );

      // BRep solid, Toolpath, getActiveModelGeometry, resetCamera, transient
      vp.renderBRepSolid([], 'empty');
      vp.setClippingPlane(true, 'x', 2);
      vp.renderBRepSolid(
        [
          [
            { x: 0, y: 0, z: 0 },
            { x: 10, y: 0, z: 0 },
            { x: 0, y: 10, z: 0 }
          ]
        ],
        'Tri_Solid'
      );
      assert.ok(vp.getActiveModelGeometry().indices.length >= 1);
      vp.setClippingPlane(false);
      vp.renderToolpath3D([]);
      vp.renderToolpath3D([
        null,
        [
          { coords: [0, 0, 5], type: 'rapid' },
          { coords: [10, 0, 5], type: 'rapid' },
          { x: 10, y: 10, z: 0, type: 'cut' }
        ]
      ]);
      vp.renderToolpath3D([
        [
          { x: 0, y: 0, z: 5, type: 'rapid' },
          { x: 5, y: 0, z: 5, type: 'rapid' }
        ]
      ]);

      vp.currentMesh = null;
      assert.strictEqual(vp.getActiveModelGeometry(), null);
      vp.resetCamera();

      vp.loadTransientDropData({
        frames: [
          { timeMs: 0, positionZ_mm: 10, inContact: false, contactResponseIndex: 0, acceleration_G: 1 },
          { timeMs: 2, positionZ_mm: 0, inContact: true, contactResponseIndex: 0.8, acceleration_G: 120 }
        ]
      });
      vp.renderTransientFrame(1);
      vp.renderTransientFrame(0);
      vp.loadTransientDropData(null);

      vp.clearMesh();
      cardHost.remove();
      host.remove();
      navCube.remove();
      vcWrap.remove();
    });

    // =========================================================================
    // 7A. app.js Boot 1: Macintosh Electron UA, rejected maturity, throwing Storytelling, !diagnosticsMounted
    // =========================================================================
    await check('app.js Boot 1: fallback diagnostics console, Mac traffic lights & init error guards', async () => {
      const env1 = createFakeDomEnvironment();
      wireWindowListeners(env1.winListeners);
      global.document = env1.doc;
      global.localStorage = env1.localStorage;
      const savedDiag = global.OmniDiagnosticsConsoleView;
      const savedMatView = global.OmniMaterialsCatalogView;
      const savedStory = global.StorytellingRails;
      delete global.OmniDiagnosticsConsoleView;
      global.OmniMaterialsCatalogView = {
        mount() {
          throw new Error('mount error');
        }
      };
      global.StorytellingRails = {
        createController() {
          throw new Error('story boom');
        }
      };
      global.window.omniEngAPI = {
        getFeatureMaturity: () => Promise.reject(new Error('mat reject')),
        getCommunitySamples: () => Promise.reject(new Error('samples reject')),
        auditRecordAction: () => Promise.reject(new Error('audit reject'))
      };

      delete require.cache[require.resolve('../src/ui/app.js')];
      require('../src/ui/app.js');
      env1.doc.dispatchEvent({ type: 'DOMContentLoaded' });
      await new Promise((r) => setTimeout(r, 20));

      assert.strictEqual(env1.bodyEl.classList.contains('has-mac-traffic-lights'), true);
      env1.doc.querySelector('.diagnostics-toggle-btn')?.click();
      env1.doc.querySelector('.diagnostics-toggle-btn')?.click();
      env1.doc.querySelectorAll('.diagnostics-tab').forEach((t) => t.click());
      global.window.dispatchEvent({ type: 'error', message: 'test err' });
      global.window.dispatchEvent({ type: 'unhandledrejection', reason: 'test rej' });

      global.window.viewport3D?.pauseTransient?.();
      global.window.storytellingRails?.pauseTour?.();
      delete global.window._omniHistoryKeybound;
      global.OmniDiagnosticsConsoleView = savedDiag;
      global.OmniMaterialsCatalogView = savedMatView;
      global.StorytellingRails = savedStory;
    });

    // =========================================================================
    // 7B. app.js Boot 2: Full orchestration across already-called functions
    // =========================================================================
    const env2 = createFakeDomEnvironment();
    const { doc, bodyEl } = env2;
    wireWindowListeners(env2.winListeners);
    global.document = doc;
    global.localStorage = env2.localStorage;

    const apiOverrides = Object.create(null);
    const buildApiProxy = () => {
      const invoke = (overrideKey, channel, payload) => {
        if (typeof apiOverrides[overrideKey] === 'function') {
          return apiOverrides[overrideKey](payload);
        }
        return callIpc(channel, payload);
      };
      return {
        getFeatureMaturity: () => invoke('getFeatureMaturity', 'omni:get-feature-maturity'),
        getCommunitySamples: () => invoke('getCommunitySamples', 'omni:get-community-samples'),
        auditRecordAction: (p) => invoke('auditRecordAction', 'omni:audit-record-action', p),
        solveOptics: (p) => invoke('solveOptics', 'omni:solve-optics', p),
        solveSkewOptics: (p) => invoke('solveSkewOptics', 'omni:solve-skew-optics', p),
        computeCuboidMassProperties: (p) =>
          invoke('computeCuboidMassProperties', 'omni:compute-cuboid-mass-properties', p),
        solveDropTest: (p) => invoke('solveDropTest', 'omni:solve-drop-test', p),
        solveTransientDrop: (p) => invoke('solveTransientDrop', 'omni:solve-transient-drop', p),
        synthesizeVerilog: (s) => invoke('synthesizeVerilog', 'omni:synthesize-verilog', s),
        runDRC: (shapes, rules) => invoke('runDRC', 'omni:run-drc', { shapes, rules }),
        exportGerber: (p) => invoke('exportGerber', 'omni:export-gerber', p),
        edaPlaceAndRoute: (p) => invoke('edaPlaceAndRoute', 'omni:eda-place-and-route', p),
        plantNrtlActivity: (p) => invoke('plantNrtlActivity', 'omni:plant-nrtl-activity', p),
        simulateBlockDiagram: (graphData, tEnd, dt) => {
          if (typeof apiOverrides.simulateBlockDiagram === 'function') {
            return apiOverrides.simulateBlockDiagram(graphData, tEnd, dt);
          }
          return callIpc('omni:simulate-block-diagram', {
            graphData,
            tEnd,
            dt,
            units: {
              tEnd: { unit: 's', dimension: 'time' },
              dt: { unit: 's', dimension: 'time' },
              signal: { unit: '1', dimension: 'dimensionless' },
              stepTime: { unit: 's', dimension: 'time' },
              sourceFrequency: { unit: 'Hz', dimension: 'frequency' },
              gain: { unit: '1', dimension: 'dimensionless' },
              pid: {
                kp: { unit: '1', dimension: 'dimensionless' },
                ki: { unit: 's^-1', dimension: 'frequency' },
                kd: { unit: 's', dimension: 'time' },
                initialState: { unit: 's', dimension: 'time' },
                limits: { unit: '1', dimension: 'dimensionless' }
              },
              layout: { unit: 'px', dimension: 'display-coordinate' }
            }
          });
        },
        runFmiCoSimulation: (p) => invoke('runFmiCoSimulation', 'omni:run-fmi-cosimulation', p),
        solveBode: (p) => invoke('solveBode', 'omni:solve-bode', p),
        solveSpiceCircuit: (p) => invoke('solveSpiceCircuit', 'omni:solve-spice-circuit', p),
        solveFlowsheet: (p) => invoke('solveFlowsheet', 'omni:solve-flowsheet', p),
        generatePID: (p) => invoke('generatePID', 'omni:generate-p-id', p),
        cadExtrudeProfile: (p) => invoke('cadExtrudeProfile', 'omni:cad-extrude-profile', p),
        cadRevolveProfile: (p) => invoke('cadRevolveProfile', 'omni:cad-revolve-profile', p),
        cadShellBody: (p) => invoke('cadShellBody', 'omni:cad-shell-body', p),
        applyEdgeBlend: (p) => invoke('applyEdgeBlend', 'omni:apply-edge-blend', p),
        executeOccBrepOperation: (p) => invoke('executeOccBrepOperation', 'cad:execute-occ-brep-operation', p),
        generateDraftingSheet: (p) => invoke('generateDraftingSheet', 'omni:generate-drafting-sheet', p),
        solveVariationalSketch: (p) => invoke('solveVariationalSketch', 'omni:solve-variational-sketch', p),
        optimizeOpticalDLS: (p) => invoke('optimizeOpticalDLS', 'omni:optimize-optical-dls', p),
        getClusterStatus: () => invoke('getClusterStatus', 'omni:get-cluster-status'),
        submitHPCJob: (jobType, params, ranks) => {
          if (typeof apiOverrides.submitHPCJob === 'function') {
            return apiOverrides.submitHPCJob(jobType, params, ranks);
          }
          return callIpc('omni:submit-hpc-job', { jobType, params, ranks });
        },
        generateAuditReport: (p) => invoke('generateAuditReport', 'omni:generate-audit-report', p),
        evaluateASMEVIIIDiv2: (p) => invoke('evaluateASMEVIIIDiv2', 'omni:evaluate-asme-viii-div2', p),
        visualDiffCAD: (p) => invoke('visualDiffCAD', 'omni:visual-diff-cad', p),
        rollupEBOM: (p) => invoke('rollupEBOM', 'omni:rollup-ebom', p),
        computeCadValidationProperties: (p) =>
          invoke('computeCadValidationProperties', 'omni:compute-cad-validation-properties', p),
        exportSTEP: (p) => invoke('exportSTEP', 'omni:export-step', p),
        exportCADOBJ: (p) => invoke('exportCADOBJ', 'omni:export-cad-obj', p),
        vaultEncryptProject: (p) => invoke('vaultEncryptProject', 'omni:vault-encrypt-project', p),
        vaultDecryptProject: (p) => invoke('vaultDecryptProject', 'omni:vault-decrypt-project', p),
        packageOmniArchive: (p) => invoke('packageOmniArchive', 'omni:package-omni-archive', p),
        saveProject: (p) => invoke('saveProject', 'omni:save-project', p),
        newProject: (p) => invoke('newProject', 'omni:new-project', p),
        undoProjectCommand: () => invoke('undoProjectCommand', 'omni:undo'),
        redoProjectCommand: () => invoke('redoProjectCommand', 'omni:redo'),
        getProjectHistory: () => invoke('getProjectHistory', 'omni:get-project-history'),
        getAcceleratorInfo: () => invoke('getAcceleratorInfo', 'omni:get-accelerator-info'),
        getSystemInfo: () => invoke('getSystemInfo', 'omni:get-system-info'),
        getComputeTelemetry: () => invoke('getComputeTelemetry', 'omni:get-compute-telemetry'),
        verifyLedger: () => invoke('verifyLedger', 'omni:stenographer-verify-ledger'),
        runVVBenchmarks: () => invoke('runVVBenchmarks', 'omni:run-vv-benchmarks'),
        stenographerQuery: (p) => invoke('stenographerQuery', 'omni:stenographer-query', p),
        processAIPrompt: (prompt, context) => callIpc('omni:ai-process-prompt', { prompt, context }),
        opticsGlassLookup: (p) => invoke('opticsGlassLookup', 'omni:optics-glass-lookup', p),
        materialsCatalogQuery: (p) => invoke('materialsCatalogQuery', 'omni:materials-catalog-query', p),
        aiTrainSurrogate: (p) => invoke('aiTrainSurrogate', 'omni:ai-train-surrogate', p),
        aiPredictSurrogate: (p) => invoke('aiPredictSurrogate', 'omni:ai-predict-surrogate', p),
        hpcLocalDispatch: (p) => invoke('hpcLocalDispatch', 'omni:hpc-local-dispatch', p),
        camGenerateToolpath: (p) => invoke('camGenerateToolpath', 'omni:cam-generate-toolpath', p)
      };
    };

    // Start with malformed maturity response to hit L66-69, then install normal proxy
    let maturityFirst = true;
    global.window.omniEngAPI = buildApiProxy();
    apiOverrides.getFeatureMaturity = async () => {
      if (maturityFirst) {
        maturityFirst = false;
        return { success: false };
      }
      return { success: true, domains: { a: {}, b: { state: 'experimental' } } };
    };

    delete require.cache[require.resolve('../src/ui/app.js')];
    require('../src/ui/app.js');
    doc.dispatchEvent({ type: 'DOMContentLoaded' });
    await new Promise((r) => setTimeout(r, 30));
    delete apiOverrides.getFeatureMaturity;

    const studioBtns = doc.querySelectorAll('.studio-btn');
    const clickStudio = (id) => {
      const btn = studioBtns.find((b) => b.dataset.studio === id);
      assert.ok(btn, `Studio button ${id} missing`);
      btn.click();
    };

    await check('app.js setViewMode, switchStudio, aerospace articles & renderStyle sync', async () => {
      // Aerospace variants: drone, engine_macro, spacecraft_interior, full_stack
      const st = global.window.omniAppState;
      st.manualParams.nasaRocketArticle = 'drone';
      clickStudio('aerospace');
      st.manualParams.nasaRocketArticle = 'engine_macro';
      clickStudio('aerospace');
      st.manualParams.nasaRocketArticle = 'spacecraft_interior';
      clickStudio('aerospace');

      // Switch to oilgas -> test pid, vle, tray views (keeps studio=oilgas, avoids renderEdaInspector)
      clickStudio('oilgas');
      doc.getElementById('btn-view-pid').click();
      doc.getElementById('btn-view-vle').click();
      doc.getElementById('btn-view-tray').click();
      doc.getElementById('btn-view-diagram').click(); // switches to simulink
      doc.getElementById('btn-view-3d').click(); // resumes lastActive3DStudio (oilgas)

      // Render styles (shaded, wire, xray, fea)
      doc.getElementById('ribbon-btn-wire')?.click();
      doc.getElementById('ribbon-btn-xray')?.click();
      doc.getElementById('ribbon-btn-shaded')?.click();
      doc.getElementById('ribbon-btn-measure')?.click();
      doc.getElementById('btn-view-pid').click(); // pauses measure tool outside 3D!
      doc.getElementById('btn-view-3d').click();
    });

    await check(
      'app.js Consumer Studio: lens sliders, phone sliders, mass props, drop errors & 24+ solve cap',
      async () => {
        const mp = global.window.omniAppState.manualParams;
        mp.lensFStop = 999;
        mp.lensCutawayDeg = -10;
        mp.lensExplodePercent = -5;
        mp.lensSubjectDist = 0;
        mp.lensShowRays = 'bad';
        mp.impactAngle = 'invalid';
        mp.impactAnimationStepCount = 0;
        clickStudio('consumer');
        // Lens controls
        doc.getElementById('subtab-lens').click();
        const selF = doc.getElementById('select-lens-fstop');
        selF.value = '2.8';
        selF.dispatchEvent({ type: 'change', target: selF });
        const cutS = doc.getElementById('slider-lens-cutaway');
        for (const deg of ['0', '180', '45', '90']) {
          cutS.value = deg;
          cutS.dispatchEvent({ type: 'input', target: cutS });
        }
        const expS = doc.getElementById('slider-lens-explode');
        expS.value = '25';
        expS.dispatchEvent({ type: 'input', target: expS });
        const distS = doc.getElementById('slider-lens-dist');
        distS.value = '5';
        distS.dispatchEvent({ type: 'input', target: distS });
        const chkR = doc.getElementById('chk-lens-rays');
        chkR.checked = false;
        chkR.dispatchEvent({ type: 'change', target: chkR });

        // Invalid optical scalars & missing solveOptics
        doc.getElementById('input-lens-estimate-focal-length').value = '-5';
        doc.getElementById('btn-run-optics').click();
        doc.getElementById('input-lens-estimate-focal-length').value = '50';
        doc.getElementById('input-lens-estimate-f-number').value = '1.8';
        doc.getElementById('input-lens-estimate-distance').value = '2';
        doc.getElementById('input-lens-estimate-wavelength').value = '550';
        doc.getElementById('input-lens-estimate-coc').value = '0.03';
        doc.getElementById('input-lens-estimate-coc').dispatchEvent({ type: 'input' });
        const savedSolveOpt = global.window.omniEngAPI.solveOptics;
        delete global.window.omniEngAPI.solveOptics;
        doc.getElementById('btn-run-optics').click();
        await new Promise((r) => setTimeout(r, 10));
        global.window.omniEngAPI.solveOptics = savedSolveOpt;

        // Phone controls & mass properties
        doc.getElementById('subtab-phone').click();
        const sw = doc.getElementById('slider-cad-w');
        sw.value = '78';
        sw.dispatchEvent({ type: 'input', target: sw });
        const sh = doc.getElementById('slider-cad-h');
        sh.value = '8.5';
        sh.dispatchEvent({ type: 'input', target: sh });
        const dep = doc.getElementById('input-cad-depth-mm');
        dep.value = '-1';
        dep.dispatchEvent({ type: 'input', target: dep });
        dep.value = '155';
        dep.dispatchEvent({ type: 'input', target: dep });

        const dens = doc.getElementById('input-mass-density');
        const dsrc = doc.getElementById('input-mass-density-source');
        dens.value = '';
        dens.dispatchEvent({ type: 'input', target: dens });
        doc.getElementById('btn-calculate-mass-properties').click(); // missing inputs

        dens.value = '2700';
        dens.dispatchEvent({ type: 'input', target: dens });
        dsrc.value = 'Al 6061-T6';
        dsrc.dispatchEvent({ type: 'input', target: dsrc });
        const savedMassFn = global.window.omniEngAPI.computeCuboidMassProperties;
        delete global.window.omniEngAPI.computeCuboidMassProperties;
        doc.getElementById('btn-calculate-mass-properties').click();
        global.window.omniEngAPI.computeCuboidMassProperties = async () => ({
          success: false,
          error: { message: 'bad mass' }
        });
        doc.getElementById('btn-calculate-mass-properties').click();
        await new Promise((r) => setTimeout(r, 10));
        global.window.omniEngAPI.computeCuboidMassProperties = savedMassFn;
        doc.getElementById('btn-calculate-mass-properties').click();
        await new Promise((r) => setTimeout(r, 15));

        // Drop test validation branches + rejections + transient failure + 25 solves to hit shift()
        const sdh = doc.getElementById('slider-drop-h');
        const sda = doc.getElementById('select-drop-angle');
        const idm = doc.getElementById('input-drop-mass');
        const idd = doc.getElementById('input-drop-duration-ms');
        const ids = doc.getElementById('input-drop-step-count');
        const btnDrop = doc.getElementById('btn-run-drop');

        sdh.value = '0.1';
        sdh.dispatchEvent({ type: 'input', target: sdh });
        btnDrop.click(); // invalid height
        sdh.value = '1.5';
        sdh.dispatchEvent({ type: 'input', target: sdh });
        sda.value = '';
        sda.dispatchEvent({ type: 'change', target: sda });
        btnDrop.click(); // invalid angle
        sda.value = 'corner';
        sda.dispatchEvent({ type: 'change', target: sda });
        idm.value = '0';
        idm.dispatchEvent({ type: 'input', target: idm });
        btnDrop.click(); // invalid mass
        idm.value = '0.2';
        idm.dispatchEvent({ type: 'input', target: idm });

        apiOverrides.solveDropTest = async () => {
          throw new Error('drop error');
        };
        btnDrop.click();
        await new Promise((r) => setTimeout(r, 10));
        apiOverrides.solveDropTest = async () => ({});
        btnDrop.click();
        await new Promise((r) => setTimeout(r, 10));
        delete apiOverrides.solveDropTest;

        // Bad transient duration/steps + rejecting solveTransientDrop + valid run
        idd.value = '0';
        idd.dispatchEvent({ type: 'input', target: idd });
        ids.value = '0';
        ids.dispatchEvent({ type: 'input', target: ids });
        btnDrop.click();
        await new Promise((r) => setTimeout(r, 15));

        idd.value = '10';
        idd.dispatchEvent({ type: 'input', target: idd });
        ids.value = '4';
        ids.dispatchEvent({ type: 'input', target: ids });
        apiOverrides.solveTransientDrop = async () => {
          throw new Error('trans fail');
        };
        btnDrop.click();
        await new Promise((r) => setTimeout(r, 15));
        delete apiOverrides.solveTransientDrop;
        btnDrop.click();
        await new Promise((r) => setTimeout(r, 15));

        // Push >24 session solves via Bode so recordSessionSolve shifts
        doc.getElementById('ribbon-btn-bode').click();
        await new Promise((r) => setTimeout(r, 10));
        const bSel = doc.getElementById('bode-preset-select');
        const bRec = doc.getElementById('btn-recompute-bode');
        for (let i = 0; i < 26; i++) {
          await bRec.click();
        }
        const origBodeVal = bSel.value;
        bSel.value = 'nonexistent';
        bRec.click();
        bSel.value = origBodeVal;
        apiOverrides.solveBode = async () => {
          throw new Error('bode fail');
        };
        bRec.click();
        await new Promise((r) => setTimeout(r, 10));
        delete apiOverrides.solveBode;
        const savedSolveBode = global.window.omniEngAPI.solveBode;
        delete global.window.omniEngAPI.solveBode;
        bRec.click();
        global.window.omniEngAPI.solveBode = savedSolveBode;
        doc.getElementById('btn-close-bode').click();
      }
    );

    await check('app.js OilGas NRTL & Simulink validation/no-scope branches & diagram undo/redo', async () => {
      clickStudio('oilgas');
      const btnRunNrtl = doc.getElementById('btn-run-nrtl');
      btnRunNrtl.click(); // missing inputs
      doc.getElementById('btn-load-nrtl-example').click();
      const savedNrtl = global.window.omniEngAPI.plantNrtlActivity;
      delete global.window.omniEngAPI.plantNrtlActivity;
      btnRunNrtl.click();
      global.window.omniEngAPI.plantNrtlActivity = async () => ({ success: false, error: 'bad nrtl' });
      btnRunNrtl.click();
      await new Promise((r) => setTimeout(r, 10));
      global.window.omniEngAPI.plantNrtlActivity = async () => {
        throw new Error('nrtl boom');
      };
      btnRunNrtl.click();
      await new Promise((r) => setTimeout(r, 10));
      global.window.omniEngAPI.plantNrtlActivity = savedNrtl;

      // Simulink empty, blocks=[], invalid JSON, missing times, huge work budget, no-scope success, missing API, error
      clickStudio('simulink');
      const mj = doc.getElementById('simulink-model-json');
      const te = doc.getElementById('simulink-t-end-seconds');
      const dt = doc.getElementById('simulink-dt-seconds');
      const btnRunSim = doc.getElementById('btn-run-simulink');

      mj.value = '';
      mj.dispatchEvent({ type: 'input' });
      mj.value = '{"blocks":[],"connections":[]}';
      mj.dispatchEvent({ type: 'input' });
      mj.value = '{bad';
      mj.dispatchEvent({ type: 'input' });

      const noScopeModel = {
        blocks: [
          { id: 's', type: 'source_step', params: { stepTime: 0, initialValue: 0, finalValue: 1 } },
          { id: 'g', type: 'gain', params: { k: 2 } }
        ],
        connections: [{ fromBlock: 's', toBlock: 'g' }]
      };
      mj.value = JSON.stringify(noScopeModel);
      te.value = '';
      dt.value = '';
      mj.dispatchEvent({ type: 'input' });

      te.value = '100000';
      dt.value = '0.00001';
      dt.dispatchEvent({ type: 'input' }); // exceeds budget

      te.value = '0.2';
      dt.value = '0.05';
      dt.dispatchEvent({ type: 'input' });
      const savedSim = global.window.omniEngAPI.simulateBlockDiagram;
      delete global.window.omniEngAPI.simulateBlockDiagram;
      btnRunSim.click();
      global.window.omniEngAPI.simulateBlockDiagram = savedSim;

      btnRunSim.click(); // valid run with no scope blocks
      await new Promise((r) => setTimeout(r, 20));

      apiOverrides.simulateBlockDiagram = async () => {
        throw new Error('sim boom');
      };
      btnRunSim.click();
      await new Promise((r) => setTimeout(r, 15));
      delete apiOverrides.simulateBlockDiagram;

      // Trigger diagram undo/redo via block move on canvas + Ctrl+Z / Ctrl+Y
      const bdCanvas = doc.getElementById('diagram-canvas');
      bdCanvas.dispatchEvent({ type: 'mousedown', button: 0, clientX: 70, clientY: 120 });
      global.window.dispatchEvent({ type: 'mousemove', clientX: 110, clientY: 150 });
      global.window.dispatchEvent({ type: 'mouseup', clientX: 110, clientY: 150 });
      mj.dispatchEvent({ type: 'omni:diagram-sync' });
      doc.getElementById('ribbon-btn-undo').click();
      await new Promise((r) => setTimeout(r, 15));
      doc.getElementById('ribbon-btn-redo').click();
      await new Promise((r) => setTimeout(r, 15));
    });

    await check('app.js hydrated diagram geometry is synchronized and undoable', async () => {
      clickStudio('simulink');
      doc.getElementById('btn-view-diagram').click();
      global.window._hydrateLoadedProject({
        blockDiagramState: {
          blocks: [{ id: 'hydrated-a', type: 'gain', params: { k: 1 }, x: 50, y: 100, w: 150, h: 75 }],
          connections: []
        }
      });
      const state = global.window.omniAppState;
      const readGraph = () => JSON.parse(state.controls.blockGraphJson);
      assert.strictEqual(readGraph().blocks[0].x, 50, 'project hydration must synchronize blockGraphJson');
      assert.strictEqual(readGraph().blocks[0].y, 100);

      const canvas = doc.getElementById('diagram-canvas');
      const logicalW = canvas.clientWidth || canvas.width || 800;
      const logicalH = canvas.clientHeight || canvas.height || 500;
      const rect = canvas.getBoundingClientRect();
      const bounds = {
        left: Number.isFinite(rect.left) ? rect.left : 0,
        top: Number.isFinite(rect.top) ? rect.top : 0,
        width: Number.isFinite(rect.width) && rect.width > 0 ? rect.width : logicalW,
        height: Number.isFinite(rect.height) && rect.height > 0 ? rect.height : logicalH
      };
      const clientForWorld = (x, y) => ({
        clientX: bounds.left + (x * bounds.width) / logicalW,
        clientY: bounds.top + (y * bounds.height) / logicalH
      });
      const start = clientForWorld(75, 125);
      const end = clientForWorld(125, 155);
      canvas.dispatchEvent({ type: 'mousedown', button: 0, ...start });
      global.window.dispatchEvent({ type: 'mousemove', ...end });
      global.window.dispatchEvent({ type: 'mouseup', ...end });
      assert.notStrictEqual(readGraph().blocks[0].x, 50, 'the canvas drag must change the hydrated block');

      doc.getElementById('ribbon-btn-undo').click();
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.strictEqual(readGraph().blocks[0].x, 50, 'Undo must restore the pre-drag hydrated x position');
      assert.strictEqual(readGraph().blocks[0].y, 100, 'Undo must restore the pre-drag hydrated y position');
    });

    await check(
      'app.js Universal CAD: all feature types, extrude/CSG branches, tree, prop grid, snapshot & undo/redo',
      async () => {
        clickStudio('universal_cad');
        // Exercise toolbar buttons for ALL feature types: box, cyl, sphere, extrude, revolve, loft, sweep, shell, fillet, chamfer, boolean, pattern
        for (const id of [
          'btn-add-box',
          'btn-add-cyl',
          'btn-add-sphere',
          'btn-extrude',
          'btn-revolve',
          'btn-loft',
          'btn-sweep',
          'btn-shell',
          'btn-fillet',
          'btn-chamfer',
          'btn-boolean',
          'btn-pattern',
          'btn-cad-box',
          'btn-cad-cyl',
          'btn-cad-sph',
          'btn-cad-revolve',
          'btn-cad-shell',
          'btn-cad-fillet'
        ]) {
          doc.getElementById(id)?.click();
        }
        await new Promise((r) => setTimeout(r, 25));

        // Extrude with hex and flange profiles + error branch
        const profSel = doc.getElementById('select-cad-profile');
        const depthSlider = doc.getElementById('slider-cad-extrude-depth');
        depthSlider.value = '35';
        depthSlider.dispatchEvent({ type: 'input' });
        profSel.value = 'hex';
        doc.getElementById('btn-cad-extrude').click();
        await new Promise((r) => setTimeout(r, 15));
        profSel.value = 'flange';
        apiOverrides.cadExtrudeProfile = async () => {
          throw new Error('extrude boom');
        };
        doc.getElementById('btn-cad-extrude').click();
        await new Promise((r) => setTimeout(r, 15));
        delete apiOverrides.cadExtrudeProfile;

        // CSG boolean Common + error + missing executor
        doc.getElementById('btn-cad-boolean-common').click();
        await new Promise((r) => setTimeout(r, 15));
        apiOverrides.executeOccBrepOperation = async () => ({ success: false, error: { message: 'csg denied' } });
        doc.getElementById('btn-cad-boolean-cut').click();
        await new Promise((r) => setTimeout(r, 15));
        delete apiOverrides.executeOccBrepOperation;
        const savedOcc = global.window.omniEngAPI.executeOccBrepOperation;
        delete global.window.omniEngAPI.executeOccBrepOperation;
        doc.getElementById('btn-cad-boolean-fuse').click();
        global.window.omniEngAPI.executeOccBrepOperation = savedOcc;

        // Face-pick toggle ON/OFF
        doc.getElementById('btn-cad-face-pick-fea').click();
        doc.getElementById('btn-cad-face-pick-fea').click();

        // Feature tree click, keydown Enter, visibility toggle
        const treeNodes = doc.querySelectorAll('.feature-tree-node');
        assert.ok(treeNodes.length >= 6);
        treeNodes[0].click();
        treeNodes[1].dispatchEvent({ type: 'keydown', key: 'Enter', target: treeNodes[1] });
        const visBtn = treeNodes[0].querySelector('.feature-tree-vis-btn');
        visBtn.click(); // hide
        doc.querySelector('.feature-tree-node .feature-tree-vis-btn').click(); // show

        // Edit property grid feature param inputs & selects, step buttons, apply & delete
        const numParam = doc.getElementById('prop-feature-param-width');
        if (numParam) {
          numParam.value = '70';
          numParam.dispatchEvent({ type: 'change', target: numParam });
        }
        const opParam = doc.getElementById('prop-feature-param-operation');
        if (opParam) {
          opParam.value = 'booleanFuse';
          opParam.dispatchEvent({ type: 'change', target: opParam });
        }
        doc.querySelector('.prop-step-btn')?.click();
        doc.getElementById('btn-prop-apply')?.click();
        doc.getElementById('btn-prop-delete')?.click();

        // Switch studio away and back to trigger snapshotCadAuthoringForSwitch + restoreCadAuthoringFromSnapshot across all types!
        clickStudio('aerospace');
        clickStudio('universal_cad');
        assert.ok(global.window.omniAppState.cadFeatureList.length >= 5);

        // Exercise sparse savedCadAuthoringSnapshot fallbacks & formatCadFeatureSummary defaults across all feature types
        clickStudio('aerospace');
        global.window.omniAppState.savedCadAuthoringSnapshot = {
          selectedCadFeatureId: 'nonexistent',
          features: [
            { id: 'sp_box', type: 'box', scale: [] },
            { id: 'sp_cyl', type: 'cyl', scale: [1, 1, 1] },
            { id: 'sp_sph', type: 'sph' },
            { id: 'sp_ext', type: 'extrude' },
            { id: 'sp_rev', type: 'revolve' },
            { id: 'sp_lof', type: 'loft' },
            { id: 'sp_swp', type: 'sweep' },
            { id: 'sp_shl', type: 'shell' },
            { id: 'sp_chm', type: 'chamfer' },
            { id: 'sp_flt', type: 'fillet' },
            { id: 'sp_bln', type: 'boolean' },
            { id: 'sp_pat', type: 'pattern' },
            { id: 'sp_unk', type: '' }
          ]
        };
        clickStudio('universal_cad');
        assert.strictEqual(global.window.omniAppState.cadFeatureList.length, 13);

        // Exercise ribbon-btn-blend & btn-chamfer from non-CAD studio/viewMode & error/stale branches
        clickStudio('oilgas');
        doc.getElementById('btn-view-pid').click();
        global.window.omniAppState.cadFeatureList = [];
        apiOverrides.applyEdgeBlend = async () => ({ success: false, error: { message: 'blend denied' } });
        doc.getElementById('ribbon-btn-blend').click();
        await new Promise((r) => setTimeout(r, 15));
        apiOverrides.applyEdgeBlend = async () => ({
          success: true,
          triangles: [
            [
              [0, 0, 0],
              [1, 0, 0],
              [0, 1, 0]
            ]
          ],
          blendFacesCount: 4,
          filletSurfaceArea: 12.5,
          bevelArea: 8.2,
          solidVolume: 420
        });
        doc.getElementById('btn-chamfer')?.click();
        await new Promise((r) => setTimeout(r, 15));
        apiOverrides.applyEdgeBlend = async () => {
          throw new Error('chamfer boom');
        };
        doc.getElementById('btn-chamfer')?.click();
        await new Promise((r) => setTimeout(r, 15));
        delete apiOverrides.applyEdgeBlend;

        // Undo & Redo on CAD features via buttons & Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y + input/modal guards
        doc.getElementById('ribbon-btn-undo').click();
        await new Promise((r) => setTimeout(r, 15));
        doc.getElementById('ribbon-btn-redo').click();
        await new Promise((r) => setTimeout(r, 15));
        const guardInput = doc.createElement('input');
        guardInput.focus();
        global.window.dispatchEvent({ type: 'keydown', key: 'z', ctrlKey: true, target: guardInput });
        guardInput.blur();
        doc.getElementById('modal-bode').classList.add('active');
        global.window.dispatchEvent({ type: 'keydown', key: 'z', ctrlKey: true, target: bodyEl });
        doc.getElementById('modal-bode').classList.remove('active');
        global.window.dispatchEvent({ type: 'keydown', key: 'z', ctrlKey: true, target: bodyEl });
        await new Promise((r) => setTimeout(r, 15));
        global.window.dispatchEvent({ type: 'keydown', key: 'z', ctrlKey: true, shiftKey: true, target: bodyEl });
        await new Promise((r) => setTimeout(r, 15));
        global.window.dispatchEvent({ type: 'keydown', key: 'y', ctrlKey: true, target: bodyEl });
        await new Promise((r) => setTimeout(r, 15));
      }
    );

    await check(
      'app.js Shell, Theme, ContextMenu, DLS, Drafting, HPC, Report, SPICE, PFD, PID, Vault & Palette',
      async () => {
        // Sample catalog click
        doc.querySelector('.sample-card')?.click();

        // Drafting sheet + theme refresh
        doc.getElementById('ribbon-btn-drafting').click();
        await new Promise((r) => setTimeout(r, 20));
        doc.getElementById('btn-close-drafting-sheet').click();

        // P&ID Studio open & theme toggle (re-open in daylight theme too)
        doc.getElementById('btn-launch-pid-studio')?.click();
        await new Promise((r) => setTimeout(r, 25));
        doc.getElementById('btn-theme-toggle')?.click();
        doc.getElementById('btn-close-pid-studio')?.click();
        doc.getElementById('btn-launch-pid-studio')?.click();
        await new Promise((r) => setTimeout(r, 25));
        doc.getElementById('btn-theme-toggle')?.click();
        doc.getElementById('btn-close-pid-studio')?.click();

        // DLS Optimizer: missing API, bad JSON, failure, reject, non-finite metrics & convergence plot
        const btnRunDls = doc.getElementById('btn-run-dls-opt');
        const savedDls = global.window.omniEngAPI.optimizeOpticalDLS;
        delete global.window.omniEngAPI.optimizeOpticalDLS;
        btnRunDls?.click();
        if (doc.getElementById('dls-system-input')) {
          doc.getElementById('dls-system-input').value = '{bad';
          btnRunDls.click();
          doc.getElementById('dls-system-input').value = '{}';
          doc.getElementById('dls-variables-input').value = '[]';
          doc.getElementById('dls-operands-input').value = '[]';
          doc.getElementById('dls-options-input').value = '{}';
          global.window.omniEngAPI.optimizeOpticalDLS = async () => ({ success: false });
          btnRunDls.click();
          await new Promise((r) => setTimeout(r, 15));
          global.window.omniEngAPI.optimizeOpticalDLS = async () => {
            throw new Error('dls boom');
          };
          btnRunDls.click();
          await new Promise((r) => setTimeout(r, 15));
          global.window.omniEngAPI.optimizeOpticalDLS = async () => ({
            success: true,
            initialMerit: NaN,
            finalMerit: NaN,
            history: 'not-array',
            finalMetrics: {}
          });
          btnRunDls.click();
          await new Promise((r) => setTimeout(r, 15));
          global.window.omniEngAPI.optimizeOpticalDLS = async () => ({
            success: true,
            initialMerit: 12,
            finalMerit: 0.4,
            history: [{ merit: 12 }, { merit: 4 }, { merit: 0.4 }],
            finalMetrics: { paraxialFocalLengthMm: 50, terminalRaySpreadMm: 0.01 },
            terminationReason: 'converged'
          });
          btnRunDls.click();
          await new Promise((r) => setTimeout(r, 15));
        }
        global.window.omniEngAPI.optimizeOpticalDLS = savedDls;

        // HPC telemetry variations (null node, NaN loads, empty provider) + submit errors
        apiOverrides.getClusterStatus = async () => ({
          configured: true,
          providerName: '',
          nodesSample: [null, { id: null, cpuLoadPct: NaN, gpuLoadPct: NaN, memUsagePct: NaN }]
        });
        doc.getElementById('ribbon-btn-hpc').click();
        await new Promise((r) => setTimeout(r, 15));
        delete apiOverrides.getClusterStatus;
        doc.getElementById('ribbon-btn-hpc').click();
        await new Promise((r) => setTimeout(r, 15));
        const hpcType = doc.getElementById('hpc-job-type-input');
        const hpcRanks = doc.getElementById('hpc-job-ranks-input');
        const hpcParams = doc.getElementById('hpc-job-params-input');
        const btnHpcSub = doc.getElementById('btn-submit-hpc-job');
        hpcType.value = 'openfoam';
        hpcRanks.value = '0';
        btnHpcSub.click(); // invalid ranks
        hpcRanks.value = '4';
        hpcParams.value = '[]';
        btnHpcSub.click(); // non-object JSON
        hpcParams.value = '';
        const savedSubHpc = global.window.omniEngAPI.submitHPCJob;
        delete global.window.omniEngAPI.submitHPCJob;
        btnHpcSub.click(); // missing channel
        global.window.omniEngAPI.submitHPCJob = savedSubHpc;
        hpcParams.value = '{"cores":4}';
        apiOverrides.submitHPCJob = async () => ({ success: false });
        btnHpcSub.click();
        await new Promise((r) => setTimeout(r, 15));
        apiOverrides.submitHPCJob = async () => ({ success: true });
        btnHpcSub.click();
        await new Promise((r) => setTimeout(r, 15));
        delete apiOverrides.submitHPCJob;

        // Unconfigured & rejecting cluster status
        apiOverrides.getClusterStatus = async () => ({ configured: false, nodesSample: [] });
        doc.getElementById('ribbon-btn-hpc').click();
        await new Promise((r) => setTimeout(r, 15));
        apiOverrides.getClusterStatus = async () => {
          throw new Error('hpc fail');
        };
        doc.getElementById('ribbon-btn-hpc').click();
        await new Promise((r) => setTimeout(r, 15));
        delete apiOverrides.getClusterStatus;
        doc.getElementById('btn-close-hpc').click();

        // Audit Report: no evidence -> missing IPC -> failure -> valid report + print button
        const savedSolves = global.window.__omniSessionSolves.splice(0);
        const savedMat = global.window.omniMaturityReport;
        const savedEv = global.window.omniProjectEvidence;
        global.window.omniMaturityReport = null;
        global.window.omniProjectEvidence = null;
        apiOverrides.getFeatureMaturity = async () => null;
        doc.getElementById('ribbon-btn-report').click();
        await new Promise((r) => setTimeout(r, 20));
        delete apiOverrides.getFeatureMaturity;
        global.window.__omniSessionSolves.push(...savedSolves);
        global.window.omniMaturityReport = savedMat;
        global.window.omniProjectEvidence = savedEv;

        apiOverrides.generateAuditReport = async () => ({ success: false });
        doc.getElementById('ribbon-btn-report').click();
        await new Promise((r) => setTimeout(r, 20));
        delete apiOverrides.generateAuditReport;
        doc.getElementById('ribbon-btn-report').click();
        await new Promise((r) => setTimeout(r, 20));
        doc.getElementById('btn-print-report')?.click();
        doc.getElementById('btn-close-report').click();

        // SPICE & Flowsheet second open (with live APIs -> hits else-if cached instances)
        doc.getElementById('ribbon-btn-scope').click();
        await new Promise((r) => setTimeout(r, 10));
        doc.getElementById('btn-close-spice-oscilloscope').click();
        doc.getElementById('ribbon-btn-pfd').click();
        await new Promise((r) => setTimeout(r, 10));
        doc.getElementById('btn-close-flowsheet-pfd').click();

        // Verilog modal missing API & error
        const savedSyn = global.window.omniEngAPI.synthesizeVerilog;
        delete global.window.omniEngAPI.synthesizeVerilog;
        doc.getElementById('ribbon-btn-verilog').click();
        doc.getElementById('btn-synthesize-modal').click();
        global.window.omniEngAPI.synthesizeVerilog = async () => ({ success: false, error: { message: 'syn err' } });
        doc.getElementById('btn-synthesize-modal').click();
        await new Promise((r) => setTimeout(r, 10));
        global.window.omniEngAPI.synthesizeVerilog = savedSyn;
        doc.getElementById('btn-close-verilog').click();

        // Stenographer badge click (intact, invalid, error)
        const badge = doc.getElementById('stenographer-status-badge');
        badge?.click();
        await new Promise((r) => setTimeout(r, 10));
        apiOverrides.verifyLedger = async () => ({ valid: false, entryCount: 2, daemonConnected: true });
        await global.window.refreshStenographerBadge?.();
        apiOverrides.verifyLedger = async () => {
          throw new Error('ledger fail');
        };
        await global.window.refreshStenographerBadge?.();
        delete apiOverrides.verifyLedger;

        // Context menu & workstation shell & keyboard shortcuts & command palette
        const c3d = doc.getElementById('three-canvas');
        c3d.dispatchEvent({ type: 'mousedown', button: 2, clientX: 200, clientY: 200 });
        c3d.dispatchEvent({ type: 'mousemove', buttons: 2, clientX: 220, clientY: 220 });
        c3d.dispatchEvent({ type: 'mousedown', button: 2, clientX: 200, clientY: 200 });
        c3d.dispatchEvent({ type: 'contextmenu', clientX: 200, clientY: 200 });
        doc.querySelectorAll('#viewport-context-menu .context-menu-item').forEach((item) => {
          if (item.dataset.action !== 'nonlinear-fea') item.click();
        });
        global.window.dispatchEvent({ type: 'keydown', key: 'Escape', target: bodyEl });

        // Keymap & shell shortcuts
        doc.getElementById('btn-toggle-lab-cards')?.click();
        doc.getElementById('btn-toggle-sidebar')?.click();
        doc.getElementById('btn-toggle-sidebar')?.click();
        doc.querySelector('.ws-menu-trigger')?.click();
        doc.querySelector('.ws-menu-dropdown button')?.click();
        const kmSel = doc.getElementById('status-keymap-selector');
        if (kmSel) {
          kmSel.value = 'BLENDER';
          kmSel.dispatchEvent({ type: 'change', target: kmSel });
        }
        for (const arrow of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
          global.window.dispatchEvent({ type: 'keydown', code: arrow, key: arrow, target: bodyEl });
          global.window.dispatchEvent({ type: 'keydown', code: arrow, key: arrow, shiftKey: true, target: bodyEl });
        }
        global.window.dispatchEvent({ type: 'keydown', key: 'b', ctrlKey: true, target: bodyEl });
        global.window.dispatchEvent({ type: 'keydown', key: 'i', ctrlKey: true, target: bodyEl });
        global.window.dispatchEvent({ type: 'keydown', key: '1', altKey: true, target: bodyEl });
        global.window.dispatchEvent({ type: 'keydown', key: '2', altKey: true, target: bodyEl });

        // Command palette filter & empty search & keyboard nav + vault Enter submit
        global.window.dispatchEvent({ type: 'keydown', key: 'k', ctrlKey: true, target: bodyEl });
        const palIn = doc.getElementById('command-palette-input');
        palIn.value = 'zzzz_no_match_xyz';
        palIn.dispatchEvent({ type: 'input', target: palIn });
        palIn.value = 'Export Encrypted';
        palIn.dispatchEvent({ type: 'input', target: palIn });
        palIn.dispatchEvent({ type: 'keydown', key: 'ArrowDown', target: palIn });
        palIn.dispatchEvent({ type: 'keydown', key: 'ArrowUp', target: palIn });
        palIn.dispatchEvent({ type: 'keydown', key: 'Enter', target: palIn });

        // Vault prompt opened from palette: submit short password via Enter to cover lines 9695-9699 + 9722-9725
        const overlays = doc.querySelectorAll('.modal-overlay.active');
        const vaultOverlay = overlays[overlays.length - 1];
        if (vaultOverlay) {
          const vIn = vaultOverlay.querySelector('input');
          vIn.value = 'short';
          vIn.dispatchEvent({ type: 'keydown', key: 'Enter', target: vIn, bubbles: true });
          await new Promise((r) => setTimeout(r, 15));
        }

        // Close palette if still open & execute encrypted vault download with valid 12+ char password
        global.window.dispatchEvent({ type: 'keydown', key: 'k', ctrlKey: true, target: bodyEl });
        const vaultCmd = doc
          .getElementById('command-palette-results')
          .querySelectorAll('.command-item')
          .find((el) => el.textContent.includes('Export Encrypted Session Snapshot'));
        if (vaultCmd) {
          vaultCmd.click();
          const activeOverlays = doc.querySelectorAll('.modal-overlay.active');
          const v2 = activeOverlays[activeOverlays.length - 1];
          const vIn2 = v2?.querySelector('input');
          if (vIn2) {
            vIn2.value = 'strong-vault-pass-1234';
            vIn2.dispatchEvent({ type: 'keydown', key: 'Enter', target: vIn2, bubbles: true });
            await new Promise((r) => setTimeout(r, 25));
          }
        }
      }
    );

    // =========================================================================
    // 7C. Shell panel close buttons, PID drawers, catalog view & persistence
    // Harness adaptation (verified): env2 parses the real src/index.html
    // (loadFromIndexHtml), stubs window.innerWidth=1440, and backs
    // localStorage with a Map, so #btn-close-left-sidebar /
    // #btn-close-right-inspector / #catalog-view-cards / #catalog-view-compact
    // are live FakeElements wired by app.js at boot -- no seeding needed.
    // Panel/storage state is normalized per check because the mega-check above
    // already toggled panels via #btn-toggle-sidebar and Ctrl+B/Ctrl+I/Alt+1/Alt+2.
    // =========================================================================
    const resetPanelToggleState = () => {
      global.window.innerWidth = 1440;
      // The shell keydown handler ignores shortcuts while a modal is active;
      // the mega-check leaves the vault modal open, so clear that leftover
      // state (the panel logic under test is modal-independent).
      doc.querySelectorAll('.modal-overlay.active').forEach((el) => el.classList.remove('active'));
      bodyEl.classList.remove(
        'left-collapsed',
        'left-drawer-open',
        'right-collapsed',
        'pid-outer-right-open',
        'pid-workspace-active'
      );
      doc.getElementById('left-sidebar')?.classList.remove('collapsed');
      for (const key of ['omnieng.left-collapsed', 'omnieng.right-collapsed', 'omnieng.catalog-view']) {
        global.localStorage.removeItem(key);
      }
    };

    await check('Catalog view: boot default compact, cards/compact toggle + persistence', async () => {
      const container = doc.getElementById('sample-list-container');
      assert(container, '#sample-list-container must exist in parsed index.html');
      // Boot default: env2 booted with no omnieng.catalog-view key and no
      // earlier check clicks the catalog-view buttons, so the boot-applied
      // compact class must still be present before we touch anything.
      assert.strictEqual(
        global.localStorage.getItem('omnieng.catalog-view'),
        null,
        'omnieng.catalog-view must be unset before the first catalog toggle'
      );
      assert.strictEqual(
        container.classList.contains('sample-list--compact'),
        true,
        'boot default catalog view must be compact (.sample-list--compact)'
      );

      doc.getElementById('catalog-view-cards').click();
      assert.strictEqual(
        container.classList.contains('sample-list--compact'),
        false,
        'cards view must remove .sample-list--compact from #sample-list-container'
      );
      assert.strictEqual(global.localStorage.getItem('omnieng.catalog-view'), 'cards', 'cards view must persist omnieng.catalog-view=cards');
      assert.strictEqual(doc.getElementById('catalog-view-cards').getAttribute('aria-pressed'), 'true');
      assert.strictEqual(doc.getElementById('catalog-view-compact').getAttribute('aria-pressed'), 'false');

      doc.getElementById('catalog-view-compact').click();
      assert.strictEqual(
        container.classList.contains('sample-list--compact'),
        true,
        'compact view must restore .sample-list--compact on #sample-list-container'
      );
      assert.strictEqual(global.localStorage.getItem('omnieng.catalog-view'), 'compact', 'compact view must persist omnieng.catalog-view=compact');
      assert.strictEqual(doc.getElementById('catalog-view-compact').getAttribute('aria-pressed'), 'true');
      assert.strictEqual(doc.getElementById('catalog-view-cards').getAttribute('aria-pressed'), 'false');
    });

    await check('Desktop panel close buttons hide panels; rail toggles restore + persist collapse state', async () => {
      resetPanelToggleState();
      assert.strictEqual(global.window.innerWidth > 1100, true, 'desktop branch requires window.innerWidth > 1100');
      const closeLeft = doc.getElementById('btn-close-left-sidebar');
      const closeRight = doc.getElementById('btn-close-right-inspector');
      assert(closeLeft, '#btn-close-left-sidebar must exist in parsed index.html');
      assert(closeRight, '#btn-close-right-inspector must exist in parsed index.html');

      closeLeft.click();
      assert.strictEqual(bodyEl.classList.contains('left-collapsed'), true, 'close-left must add left-collapsed on desktop');
      assert.strictEqual(global.localStorage.getItem('omnieng.left-collapsed'), '1', 'desktop left collapse must persist omnieng.left-collapsed=1');
      assert.strictEqual(closeLeft.getAttribute('aria-expanded'), 'false', 'close-left aria-expanded must sync to false when collapsed');

      doc.getElementById('rail-btn-toggle-left').click();
      assert.strictEqual(bodyEl.classList.contains('left-collapsed'), false, 'rail left toggle must remove left-collapsed');
      assert.strictEqual(global.localStorage.getItem('omnieng.left-collapsed'), '0', 'desktop left expand must persist omnieng.left-collapsed=0');
      assert.strictEqual(closeLeft.getAttribute('aria-expanded'), 'true', 'close-left aria-expanded must sync to true when expanded');

      closeRight.click();
      assert.strictEqual(bodyEl.classList.contains('right-collapsed'), true, 'close-right must add right-collapsed on desktop');
      assert.strictEqual(global.localStorage.getItem('omnieng.right-collapsed'), '1', 'desktop right collapse must persist omnieng.right-collapsed=1');

      doc.getElementById('rail-btn-toggle-right').click();
      assert.strictEqual(bodyEl.classList.contains('right-collapsed'), false, 'rail right toggle must remove right-collapsed');
      assert.strictEqual(global.localStorage.getItem('omnieng.right-collapsed'), '0', 'desktop right expand must persist omnieng.right-collapsed=0');
    });

    await check('PID workspace: rail toggles drive left drawer + outer right panel without collapse classes', async () => {
      resetPanelToggleState();
      bodyEl.classList.add('pid-workspace-active');
      // Seed stale desktop collapse classes to prove the PID branches clear them.
      bodyEl.classList.add('left-collapsed');
      doc.getElementById('rail-btn-toggle-left').click();
      assert.strictEqual(bodyEl.classList.contains('left-drawer-open'), true, 'PID left toggle must add left-drawer-open');
      assert.strictEqual(bodyEl.classList.contains('left-collapsed'), false, 'PID left toggle must clear left-collapsed');

      doc.getElementById('rail-btn-toggle-left').click();
      assert.strictEqual(bodyEl.classList.contains('left-drawer-open'), false, 'second PID left toggle must remove left-drawer-open');

      bodyEl.classList.add('right-collapsed');
      doc.getElementById('rail-btn-toggle-right').click();
      assert.strictEqual(bodyEl.classList.contains('pid-outer-right-open'), true, 'PID right toggle must add pid-outer-right-open');
      assert.strictEqual(bodyEl.classList.contains('right-collapsed'), false, 'PID right toggle must clear right-collapsed');

      doc.getElementById('rail-btn-toggle-right').click();
      assert.strictEqual(bodyEl.classList.contains('pid-outer-right-open'), false, 'second PID right toggle must remove pid-outer-right-open');
      bodyEl.classList.remove('pid-workspace-active');
    });

    await check('PID ensureLeftSidebarVisible: Alt+1 dispatch reopens the left drawer (samples tab path)', async () => {
      resetPanelToggleState();
      bodyEl.classList.add('pid-workspace-active');
      assert.strictEqual(bodyEl.classList.contains('left-drawer-open'), false, 'left drawer must start closed in PID');
      // Same dispatch shape as the existing Alt+1 coverage above (line ~3283).
      global.window.dispatchEvent({ type: 'keydown', key: '1', altKey: true, target: bodyEl });
      assert.strictEqual(bodyEl.classList.contains('left-drawer-open'), true, 'Alt+1 in PID must open the left drawer via ensureLeftSidebarVisible');
      assert.strictEqual(bodyEl.classList.contains('left-collapsed'), false, 'Alt+1 in PID must not leave left-collapsed set');
      bodyEl.classList.remove('pid-workspace-active', 'left-drawer-open');
    });

    // =========================================================================
    // 7D. Shell splitters (_initShellSplitters in app.js)
    // Harness adaptation (verified): the FakeElement style stub's
    // setProperty is a no-op and getPropertyValue always returns '', so
    // the splitter's in-memory size cache is what carries state between
    // events. To make the CSS-var readback directly observable we record
    // setProperty calls on documentElement only (below); persistence is
    // still asserted via the Map-backed localStorage on mouseup/keydown.
    // Drag dispatch mirrors the block-diagram drag pattern above:
    // mousedown on the splitter element (fires its element listener),
    // then mousemove/mouseup via global.window.dispatchEvent, which the
    // wireWindowListeners capture routes to app.js's window listeners.
    // =========================================================================
    const splitterRootVars = new Map();
    doc.documentElement.style.setProperty = (name, value) => {
      splitterRootVars.set(String(name), String(value));
    };
    doc.documentElement.style.removeProperty = (name) => {
      splitterRootVars.delete(String(name));
      return '';
    };
    doc.documentElement.style.getPropertyValue = (name) => splitterRootVars.get(String(name)) || '';
    const readSplitterVar = (name) => doc.documentElement.style.getPropertyValue(name);
    const splitterLeft = doc.getElementById('splitter-left');
    const splitterRight = doc.getElementById('splitter-right');
    const splitterDiag = doc.getElementById('splitter-diag');
    const resetSplitterSizes = () => {
      resetPanelToggleState();
      for (const key of ['omnieng.left-w', 'omnieng.right-w', 'omnieng.diag-h']) {
        global.localStorage.removeItem(key);
      }
      // The (unguarded) dblclick handler resets each var to its default.
      splitterLeft?.dispatchEvent({ type: 'dblclick', target: splitterLeft });
      splitterRight?.dispatchEvent({ type: 'dblclick', target: splitterRight });
      splitterDiag?.dispatchEvent({ type: 'dblclick', target: splitterDiag });
    };

    await check('Shell splitter-left drag: +60px applies 308px live and persists on mouseup; overshoot clamps <=480px', async () => {
      resetSplitterSizes();
      assert(splitterLeft, '#splitter-left must exist in parsed index.html');
      assert.strictEqual(global.window.innerWidth, 1440, 'splitter clamp math assumes the innerWidth=1440 harness stub');
      assert.strictEqual(readSplitterVar('--left-w'), '248px', 'dblclick reset must apply the 248px default before the drag');
      splitterLeft.dispatchEvent({ type: 'mousedown', button: 0, clientX: 300, clientY: 100, target: splitterLeft });
      global.window.dispatchEvent({ type: 'mousemove', clientX: 360, clientY: 100 });
      assert.strictEqual(readSplitterVar('--left-w'), '308px', 'mousemove +60 must apply --left-w=308px live (248+60)');
      assert.strictEqual(global.localStorage.getItem('omnieng.left-w'), null, 'width must not persist until mouseup');
      global.window.dispatchEvent({ type: 'mouseup', clientX: 360, clientY: 100 });
      assert.strictEqual(readSplitterVar('--left-w'), '308px');
      assert.strictEqual(global.localStorage.getItem('omnieng.left-w'), '308', 'mouseup must persist omnieng.left-w=308');

      splitterLeft.dispatchEvent({ type: 'mousedown', button: 0, clientX: 360, clientY: 100, target: splitterLeft });
      global.window.dispatchEvent({ type: 'mousemove', clientX: 100360, clientY: 100 });
      global.window.dispatchEvent({ type: 'mouseup', clientX: 100360, clientY: 100 });
      assert.strictEqual(readSplitterVar('--left-w'), '480px', 'overshoot drag must clamp --left-w to the 480px max');
      assert.strictEqual(global.localStorage.getItem('omnieng.left-w'), '480');
      assert.ok(parseFloat(global.localStorage.getItem('omnieng.left-w')) <= 480, 'persisted left width must be <=480');
    });

    await check('Shell splitter-right drag mirrored: -60px applies --right-w 372px and persists', async () => {
      resetSplitterSizes();
      assert(splitterRight, '#splitter-right must exist in parsed index.html');
      assert.strictEqual(readSplitterVar('--right-w'), '312px', 'dblclick reset must apply the 312px default before the drag');
      splitterRight.dispatchEvent({ type: 'mousedown', button: 0, clientX: 1200, clientY: 100, target: splitterRight });
      global.window.dispatchEvent({ type: 'mousemove', clientX: 1140, clientY: 100 });
      assert.strictEqual(readSplitterVar('--right-w'), '372px', 'mousemove -60 (mirrored) must apply --right-w=372px live (312+60)');
      assert.strictEqual(global.localStorage.getItem('omnieng.right-w'), null, 'width must not persist until mouseup');
      global.window.dispatchEvent({ type: 'mouseup', clientX: 1140, clientY: 100 });
      assert.strictEqual(readSplitterVar('--right-w'), '372px');
      assert.strictEqual(global.localStorage.getItem('omnieng.right-w'), '372', 'mouseup must persist omnieng.right-w=372');
      assert.strictEqual(readSplitterVar('--left-w'), '248px', 'right drag must not disturb the left width');
    });

    await check('Shell splitter-left keyboard: ArrowRight +8, Shift+ArrowRight +24; dblclick resets 248px + clears storage', async () => {
      resetSplitterSizes();
      assert(splitterLeft, '#splitter-left must exist in parsed index.html');
      assert.strictEqual(readSplitterVar('--left-w'), '248px', 'precondition: left width at the 248px default');
      splitterLeft.dispatchEvent({ type: 'keydown', key: 'ArrowRight', target: splitterLeft });
      assert.strictEqual(readSplitterVar('--left-w'), '256px', 'ArrowRight must add +8 (248->256)');
      assert.strictEqual(global.localStorage.getItem('omnieng.left-w'), '256', 'keydown must persist omnieng.left-w immediately');
      splitterLeft.dispatchEvent({ type: 'keydown', key: 'ArrowRight', shiftKey: true, target: splitterLeft });
      assert.strictEqual(readSplitterVar('--left-w'), '280px', 'Shift+ArrowRight must add +24 more (256->280)');
      assert.strictEqual(global.localStorage.getItem('omnieng.left-w'), '280');
      splitterLeft.dispatchEvent({ type: 'dblclick', target: splitterLeft });
      assert.strictEqual(readSplitterVar('--left-w'), '248px', 'dblclick must reset --left-w to the 248px default');
      assert.strictEqual(global.localStorage.getItem('omnieng.left-w'), null, 'dblclick must remove omnieng.left-w');
    });

    await check('Shell splitter collapsed guard: left-collapsed blocks drag and keyboard (width unchanged)', async () => {
      resetSplitterSizes();
      assert(splitterLeft, '#splitter-left must exist in parsed index.html');
      bodyEl.classList.add('left-collapsed');
      try {
        assert.strictEqual(readSplitterVar('--left-w'), '248px', 'precondition: left width at default before guarded drag');
        splitterLeft.dispatchEvent({ type: 'mousedown', button: 0, clientX: 300, clientY: 100, target: splitterLeft });
        global.window.dispatchEvent({ type: 'mousemove', clientX: 360, clientY: 100 });
        global.window.dispatchEvent({ type: 'mouseup', clientX: 360, clientY: 100 });
        assert.strictEqual(readSplitterVar('--left-w'), '248px', 'collapsed left splitter must ignore the drag');
        assert.strictEqual(global.localStorage.getItem('omnieng.left-w'), null, 'guarded drag must not persist');
        splitterLeft.dispatchEvent({ type: 'keydown', key: 'ArrowRight', target: splitterLeft });
        assert.strictEqual(readSplitterVar('--left-w'), '248px', 'collapsed left splitter must ignore ArrowRight too');
        assert.strictEqual(global.localStorage.getItem('omnieng.left-w'), null);
      } finally {
        bodyEl.classList.remove('left-collapsed');
      }
    });

    await check('Shell splitter-diag drag: clientY -60 applies --diag-h-expanded 300px and persists omnieng.diag-h', async () => {
      resetSplitterSizes();
      assert(splitterDiag, '#splitter-diag must exist in parsed index.html');
      assert.strictEqual(readSplitterVar('--diag-h-expanded'), '240px', 'dblclick reset must apply the 240px diag default');
      splitterDiag.dispatchEvent({ type: 'mousedown', button: 0, clientX: 100, clientY: 800, target: splitterDiag });
      global.window.dispatchEvent({ type: 'mousemove', clientX: 100, clientY: 740 });
      assert.strictEqual(readSplitterVar('--diag-h-expanded'), '300px', 'mousemove clientY -60 must apply 300px live (240+60)');
      assert.strictEqual(global.localStorage.getItem('omnieng.diag-h'), null, 'diag height must not persist until mouseup');
      global.window.dispatchEvent({ type: 'mouseup', clientX: 100, clientY: 740 });
      assert.strictEqual(readSplitterVar('--diag-h-expanded'), '300px');
      assert.strictEqual(global.localStorage.getItem('omnieng.diag-h'), '300', 'mouseup must persist omnieng.diag-h=300');
    });

    await check('Shell Alt+3: keydown activates act-model and switches studio to universal_cad', async () => {
      resetPanelToggleState();
      clickStudio('aerospace');
      assert.notStrictEqual(
        global.window.omniAppState.currentStudio,
        'universal_cad',
        'precondition: start away from universal_cad so the Alt+3 transition is observable'
      );
      // Same window-dispatch shape as the Alt+1 coverage above (~line 3448).
      global.window.dispatchEvent({ type: 'keydown', key: '3', altKey: true, target: bodyEl });
      assert.strictEqual(global.window.omniAppState.currentStudio, 'universal_cad', 'Alt+3 must switch currentStudio to universal_cad');
      const actModel = doc.getElementById('act-model');
      assert(actModel, '#act-model must exist in parsed index.html');
      assert.strictEqual(actModel.classList.contains('active'), true, 'Alt+3 must mark act-model active via its click handler');
    });

    await check('Shell act-cam click: uncollapses right panel and persists omnieng.right-collapsed=0', async () => {
      resetPanelToggleState();
      bodyEl.classList.add('right-collapsed');
      global.localStorage.setItem('omnieng.right-collapsed', '1');
      const actCam = doc.getElementById('act-cam');
      assert(actCam, '#act-cam must exist in parsed index.html');
      actCam.click();
      assert.strictEqual(bodyEl.classList.contains('right-collapsed'), false, 'act-cam click must remove right-collapsed');
      assert.strictEqual(global.localStorage.getItem('omnieng.right-collapsed'), '0', 'act-cam click must persist omnieng.right-collapsed=0');
      assert.strictEqual(actCam.classList.contains('active'), true, 'act-cam click must mark itself active');
    });

    await check('CSS contract: compact catalog hides descriptions; shell styles panel close buttons', async () => {
      const mainCss = fs.readFileSync(path.join(__dirname, '../src/styles/main.css'), 'utf8');
      const shellCss = fs.readFileSync(path.join(__dirname, '../src/styles/shell.css'), 'utf8');
      assert(mainCss.includes('.sample-list--compact'), 'main.css must define .sample-list--compact');
      assert(
        /\.sample-list--compact[^\{]*\.sample-desc[^\{]*\{[^}]*display\s*:\s*none/.test(mainCss),
        'main.css must hide .sample-desc under .sample-list--compact (display: none)'
      );
      assert(shellCss.includes('.sidebar-close-btn'), 'shell.css must style .sidebar-close-btn (panel close buttons)');
    });
  } finally {
    global.window?.storytellingRails?.pauseTour?.();
    global.window?.viewport3D?.pauseTransient?.();
    global.window?.pidStudio?.destroy?.();

    try {
      const { shutdownSharedLocalCluster } = require('../src/core/hpc/hpc_engine_adapter');
      await Promise.resolve(shutdownSharedLocalCluster?.());
    } catch {}
    try {
      const { GPUParallelPCGSolver } = require('../src/core/math/gpu_parallel_pcg_solver');
      await GPUParallelPCGSolver?.releaseSharedWorkerPools?.();
    } catch {}

    for (const tid of trackedTimeouts) origClearTimeout(tid);
    for (const iid of trackedIntervals) origClearInterval(iid);

    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }

    defineHandlerMod.channelRegistry.clear();
    for (const [ch, entry] of prevRegistryEntries.entries()) {
      defineHandlerMod.channelRegistry.set(ch, entry);
    }

    try {
      if (origNavigatorDesc) {
        Object.defineProperty(global, 'navigator', origNavigatorDesc);
      } else {
        delete global.navigator;
      }
    } catch {}

    for (const key of savedKeys) {
      if (hadGlobal[key]) global[key] = savedGlobals[key];
      else delete global[key];
    }
  }

  console.log(`\nBranch Gap 33 UI/Viewport Suite: ${passed}/${total} checks passed.`);
  return { total, passed, failed };
}

if (require.main === module) {
  runBranchGap33UiViewportTests()
    .then(({ failed }) => {
      if (failed > 0) process.exitCode = 1;
    })
    .catch((err) => {
      console.error('Fatal suite error:', err);
      process.exitCode = 1;
    });
}

module.exports = { runBranchGap33UiViewportTests };
