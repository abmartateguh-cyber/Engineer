'use strict';

/**
 * test_coverage_app_and_ipc.js
 * Behavioral & regression suite covering:
 *   1. Real src/ui/app.js orchestration loaded over parsed src/index.html DOM:
 *      - All 6 studios (aerospace, consumer + phone/lens, eda, oilgas, simulink, universal_cad)
 *      - Async sequence guards & live-state checks (isCadFeatureLive, optics, mass props,
 *        drop test, NRTL, Simulink, CSG boolean, Verilog modal, HPC, Audit Report, Bode, Drafting)
 *      - Modal lifecycle & closeModalOverlay routing + promptVaultPassword Escape/Enter isolation
 *      - P&ID Studio open & closed-during-generate cleanup
 *      - Flowsheet PFD & SPICE Oscilloscope missing-IPC honest UI mounting
 *   2. Security PKCS#11 smartcard token + software emulator (src/core/security/pkcs11_smartcard.js)
 *   3. HPC SLURM/OpenFOAM/CalculiX IPC handlers (src/main/ipc/hpc_ipc.js)
 *   4. Uncovered Controls, Plant, System, CAD IPC routes & validation/error branches
 *   5. EDA Result View layout canvas & Diagnostics Console interactive lifecycle
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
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

  // Tokenize compound selector e.g. button.class1.class2#id[attr="val"]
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
      this.scrollHeight = 100;
      this.scrollTop = 0;
      this.src = '';
      this.srcdoc = '';
      this.download = '';
      this.href = '';
      this.type = '';
      this.tabIndex = 0;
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
      return { left: 0, top: 0, right: this.width, bottom: this.height, width: this.width, height: this.height };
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

async function runAppAndIpcCoverageTests() {
  console.log('================================================================');
  console.log('   COVERAGE SUITE: APP ORCHESTRATION, SECURITY & DOMAIN IPCs    ');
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

  // Save globals BEFORE running UI/DOM suites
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
    'atob',
    'btoa',
    'setTimeout',
    'clearTimeout',
    'setInterval',
    'clearInterval'
  ];
  const savedGlobals = Object.create(null);
  const hadGlobal = Object.create(null);
  for (const key of savedKeys) {
    hadGlobal[key] = Object.hasOwn(global, key);
    savedGlobals[key] = global[key];
  }
  const origSetTimeout = global.setTimeout;
  const origClearTimeout = global.clearTimeout;
  const origSetInterval = global.setInterval;
  const origClearInterval = global.clearInterval;
  const trackedTimeouts = new Set();
  const trackedIntervals = new Set();

  // Register real IPC handlers via explicit ipcMain adapter (no Module._load patching needed)
  const defineHandlerMod = require('../src/main/ipc/define_handler');
  const prevRegistryEntries = new Map(defineHandlerMod.channelRegistry);
  const ipcHandlers = new Map();
  const mockHpcEngine = {
    configured: true,
    providerName: 'Local-Test-Slurm',
    getClusterStatus: () => ({
      success: true,
      configured: true,
      provider: 'Local-Test-Slurm',
      providerName: 'Local-Test-Slurm',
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
    submitSimulationJob: (jobType, params, ranks) => ({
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
    sender: { isDestroyed: () => false, mainFrame: { frameTreeNodeId: 77 } },
    senderFrame: { frameTreeNodeId: 77, url: entryUrl }
  };
  const callIpc = async (channel, payload) => {
    const fn = ipcHandlers.get(channel);
    if (!fn) throw new Error(`Missing IPC handler: ${channel}`);
    return fn(ipcEvent, payload);
  };

  try {
    // =========================================================================
    // PART 1: Security PKCS#11 Smartcard Token & Software Emulator
    // =========================================================================
    await check('PKCS11HardwareToken fail-closed unconfigured & SoftwareTokenEmulator lifecycle', async () => {
      const {
        PKCS11HardwareToken,
        SoftwareTokenEmulator,
        CKR,
        CKU,
        CKM
      } = require('../src/core/security/pkcs11_smartcard');

      assert.strictEqual(CKR.CKR_OK, 0x00000000);
      assert.strictEqual(CKU.CKU_USER, 1);
      assert.strictEqual(CKM.CKM_ECDSA_SHA384, 0x00001042);

      // Fail-closed defaults
      const unconfigured = new PKCS11HardwareToken();
      assert.strictEqual(unconfigured.status, 'unavailable');
      assert.strictEqual(unconfigured.C_Initialize(), CKR.CKR_FUNCTION_NOT_SUPPORTED);
      assert.strictEqual(unconfigured.C_Finalize(), CKR.CKR_FUNCTION_NOT_SUPPORTED);
      assert.strictEqual(unconfigured.C_GetSlotList().rv, CKR.CKR_FUNCTION_NOT_SUPPORTED);
      assert.strictEqual(unconfigured.C_GetTokenInfo(0).success, false);
      assert.strictEqual(unconfigured.C_OpenSession(0).success, false);
      assert.strictEqual(unconfigured.C_CloseSession(1), CKR.CKR_FUNCTION_NOT_SUPPORTED);
      assert.strictEqual(unconfigured.C_Login(1, CKU.CKU_USER, 'pin'), CKR.CKR_FUNCTION_NOT_SUPPORTED);
      assert.strictEqual(unconfigured.C_Logout(1), CKR.CKR_FUNCTION_NOT_SUPPORTED);
      assert.strictEqual(unconfigured.C_SignInit(1, 'ECDSA', 'k'), CKR.CKR_FUNCTION_NOT_SUPPORTED);
      assert.strictEqual(unconfigured.C_Sign(1, 'data').success, false);
      assert.strictEqual(unconfigured.C_Verify('k', 'data', 'sig').valid, false);
      assert.strictEqual(unconfigured.generateKeyPair().success, false);
      assert.strictEqual(unconfigured.getPublicKeyPem('k'), null);
      assert.strictEqual(unconfigured.signBytes('data').success, false);
      assert.strictEqual(unconfigured.signEngineeringArtifact({ ok: true }).success, false);
      assert.strictEqual(unconfigured.describe().status, 'unavailable');

      // Nonexistent & non-.node driver paths fail closed with specific codes
      const missingDriver = new PKCS11HardwareToken({ driverPath: '/nonexistent/driver.node' });
      assert.strictEqual(missingDriver.driverUnavailableCode, 'DRIVER_PATH_MISSING');
      assert.strictEqual(missingDriver.C_GetSlotList().rv, CKR.CKR_FUNCTION_NOT_SUPPORTED);

      const dummyFile = path.join(os.tmpdir(), `pkcs11_dummy_${Date.now()}.so`);
      fs.writeFileSync(dummyFile, 'dummy');
      try {
        const notNode = new PKCS11HardwareToken({ driverPath: dummyFile });
        assert.strictEqual(notNode.driverUnavailableCode, 'DRIVER_NOT_NODE_BRIDGE');
      } finally {
        fs.rmSync(dummyFile, { force: true });
      }
      const existingNonNative = new PKCS11HardwareToken({ driverPath: __filename });
      assert.strictEqual(existingNonNative.driverUnavailableCode, 'DRIVER_NOT_NODE_BRIDGE');

      // Software emulator happy path & error branches via PKCS11HardwareToken wrapper
      const token = new PKCS11HardwareToken({ emulateSoftwareToken: true, maxPinAttempts: 2 });
      assert.strictEqual(token.C_GetSlotList().rv, CKR.CKR_CRYPTOKI_NOT_INITIALIZED);
      assert.strictEqual(token.C_Initialize(), CKR.CKR_OK);
      assert.strictEqual(token.C_Initialize(), CKR.CKR_CRYPTOKI_ALREADY_INITIALIZED);
      assert.deepStrictEqual(token.C_GetSlotList(true).slots, [0]);
      assert.strictEqual(token.C_GetTokenInfo(0).rv, CKR.CKR_OK);
      assert.strictEqual(token.C_GetTokenInfo(99).rv, CKR.CKR_SLOT_ID_INVALID);
      assert.strictEqual(token.C_OpenSession(99).rv, CKR.CKR_SLOT_ID_INVALID);
      const opened = token.C_OpenSession(0);
      assert.strictEqual(opened.rv, CKR.CKR_OK);
      const session = opened.hSession;
      assert.strictEqual(token.C_SignInit(999, 'ECDSA', 'k'), CKR.CKR_SESSION_HANDLE_INVALID);
      assert.strictEqual(token.C_SignInit(session, 'ECDSA', 'k'), CKR.CKR_USER_NOT_LOGGED_IN);

      // Wrong PIN once -> recovers on valid default PIN
      assert.strictEqual(token.C_Login(session, CKU.CKU_USER, 'wrong'), CKR.CKR_PIN_INCORRECT);
      assert.strictEqual(token.C_Login(session, CKU.CKU_SO, 'omnieng-dev-pin'), CKR.CKR_OK);

      const ecGen = token.generateKeyPair({ algorithm: 'ECDSA' });
      const rsaGen = token.generateKeyPair({ algorithm: 'RSA' });
      assert.strictEqual(ecGen.rv, CKR.CKR_OK);
      assert.ok(token.getPublicKeyPem(ecGen.keyId).includes('PUBLIC KEY'));
      assert.strictEqual(token.getPublicKeyPem('missing'), null);

      assert.strictEqual(token.C_SignInit(session, CKM.CKM_ECDSA_SHA384, 'missing'), CKR.CKR_KEY_HANDLE_INVALID);
      assert.strictEqual(
        token.C_SignInit(session, CKM.CKM_SHA384_RSA_PKCS, ecGen.keyId),
        CKR.CKR_FUNCTION_NOT_SUPPORTED
      );
      assert.strictEqual(token.C_Sign(session, 'abc').rv, CKR.CKR_CRYPTOKI_NOT_INITIALIZED);

      assert.strictEqual(token.C_SignInit(session, CKM.CKM_ECDSA_SHA384, ecGen.keyId), CKR.CKR_OK);
      const ecSig = token.C_Sign(session, 'test-payload');
      assert.strictEqual(ecSig.rv, CKR.CKR_OK);
      assert.strictEqual(token.C_Verify(ecGen.keyId, 'test-payload', ecSig.signatureBuffer).valid, true);
      assert.strictEqual(token.C_Verify(ecGen.keyId, 'tampered', ecSig.signatureBuffer).valid, false);

      assert.strictEqual(token.C_SignInit(session, 'RSA', rsaGen.keyId), CKR.CKR_OK);
      const rsaSig = token.C_Sign(session, Buffer.from('rsa-data'));
      assert.strictEqual(token.C_Verify(rsaGen.keyId, 'rsa-data', rsaSig.signatureHex).valid, true);

      const signedBytes = token.signBytes('raw-bytes', { keyId: ecGen.keyId });
      assert.strictEqual(signedBytes.success, true);
      assert.strictEqual(token.C_Verify(ecGen.keyId, 'raw-bytes', signedBytes.signatureBuffer).valid, true);
      const signedArtifact = token.signEngineeringArtifact({ model: 'beam', factor: 2.1 });
      assert.strictEqual(signedArtifact.cryptoAlgorithm, 'ECDSA-P384-SHA384');
      assert.strictEqual(token.describe().status, 'available');

      assert.strictEqual(token.C_Logout(session), CKR.CKR_OK);
      assert.strictEqual(token.C_CloseSession(session), CKR.CKR_OK);
      assert.strictEqual(token.C_CloseSession(session), CKR.CKR_SESSION_HANDLE_INVALID);

      // Exhaust PIN attempts -> PIN locked & zeroize
      const s2 = token.C_OpenSession(0).hSession;
      assert.strictEqual(token.C_Login(s2, CKU.CKU_USER, 'bad1'), CKR.CKR_PIN_INCORRECT);
      assert.strictEqual(token.C_Login(s2, CKU.CKU_USER, 'bad2'), CKR.CKR_PIN_LOCKED);
      assert.strictEqual(token.C_Login(s2, CKU.CKU_USER, 'omnieng-dev-pin'), CKR.CKR_PIN_LOCKED);
      assert.strictEqual(token.C_Finalize(), CKR.CKR_OK);
      assert.strictEqual(new SoftwareTokenEmulator().C_Finalize(), CKR.CKR_OK);
    });

    // =========================================================================
    // PART 2: HPC IPC Handlers
    // =========================================================================
    await check('HPC IPC: Slurm/PBS, OpenFOAM, CalculiX & telemetry parser', async () => {
      const hpcTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-hpc-ipc-'));
      tempDirs.push(hpcTmp);

      const slurm = await callIpc('hpc:generate-slurm-batch-script', {
        jobName: 'wing_cfd',
        scheduler: 'slurm',
        ntasksPerNode: 16,
        nodes: 2,
        walltime: '04:00:00',
        decomposeMethod: 'scotch',
        partition: 'compute',
        mpiBindings: 'cores'
      });
      assert.strictEqual(slurm.success, true);
      assert.ok(slurm.script.includes('#SBATCH --nodes=2'));

      const pbs = await callIpc('hpc:generate-slurm-batch-script', {
        jobName: 'shell_fea',
        scheduler: 'pbs',
        solverType: 'calculix',
        totalCores: 32,
        decomposeMethod: 'metis'
      });
      assert.strictEqual(pbs.success, true);
      assert.ok(pbs.script.includes('#PBS -l nodes='));

      await assert.rejects(() => callIpc('hpc:generate-slurm-batch-script', null));

      const ofDir = path.join(hpcTmp, 'openfoam_case');
      const ofComp = await callIpc('hpc:generate-openfoam-case', {
        solver: 'rhoCentralFoam',
        cores: 8,
        writeToDisk: true,
        casePath: ofDir
      });
      assert.strictEqual(ofComp.success, true);
      assert.ok(fs.existsSync(path.join(ofDir, 'system', 'controlDict')));

      const ofMulti = await callIpc('hpc:generate-openfoam-case', {
        solver: 'interFoam'
      });
      assert.strictEqual(ofMulti.success, true);

      const traversalOf = await callIpc('hpc:generate-openfoam-case', {
        writeToDisk: true,
        casePath: '/etc/bad_openfoam_escape'
      });
      assert.strictEqual(traversalOf.success, false);

      const ccxFile = path.join(hpcTmp, 'bracket_nl.inp');
      const ccxPlastic = await callIpc('hpc:generate-calculix-case', {
        heading: 'bracket_nl',
        yieldStress_MPa: 350,
        isNonLinearGeom: true,
        writeToDisk: true,
        casePath: ccxFile
      });
      assert.strictEqual(ccxPlastic.success, true);
      assert.ok(fs.existsSync(ccxFile));

      const traversalCcx = await callIpc('hpc:generate-calculix-case', {
        writeToDisk: true,
        casePath: '/etc/bad_ccx_escape.inp'
      });
      assert.strictEqual(traversalCcx.success, false);

      const ofLog = [
        'Time = 0.005',
        'GAMG: Solving for p, Initial residual = 0.25, Final residual = 1.2e-5, No Iterations 12',
        'smoothSolver: Solving for Ux, Initial residual = 0.1, Final residual = 4e-6, No Iterations 6',
        'ExecutionTime = 1.5 s'
      ].join('\n');
      const parsedOf = await callIpc('hpc:parse-solver-telemetry', { logContent: ofLog, solver: 'openfoam' });
      assert.strictEqual(parsedOf.success, true);
      assert.strictEqual(parsedOf.solver, 'openfoam');

      const ccxLog = [
        '*STATIC',
        'EQUILIBRIUM ITERATION 1',
        'TIME STEP = 0.25',
        'FORCE RESIDUAL = 0.04',
        'DISPLACEMENT RESIDUAL = 1.2e-3'
      ].join('\n');
      const parsedCcx = await callIpc('hpc:parse-solver-telemetry', { logContent: ccxLog, solver: 'calculix' });
      assert.strictEqual(parsedCcx.success, true);
      assert.strictEqual(parsedCcx.solver, 'calculix');

      const emptyLog = await callIpc('hpc:parse-solver-telemetry', { logContent: 'nothing relevant' });
      assert.strictEqual(emptyLog.success, true);
      await assert.rejects(() => callIpc('hpc:parse-solver-telemetry', {}));
    });

    // =========================================================================
    // PART 3: Controls, Plant, System, CAD Uncovered IPC Routes
    // =========================================================================
    await check('Controls IPC: aerospace, FMI, MPC, Simscape, LQR, AUTOSAR, robotics, error branches', async () => {
      assert.strictEqual((await callIpc('omni:schedule-multi-rate', {})).success, false);
      assert.strictEqual(
        (
          await callIpc('omni:schedule-multi-rate', {
            tasks: [{ name: 'fast', rateHz: 100 }],
            tEnd: 0.05,
            dt: 0.01
          })
        ).success,
        false
      );

      assert.strictEqual((await callIpc('omni:solve-algebraic-loop', {})).success, false);
      const algBad = await callIpc('omni:solve-algebraic-loop', {
        equations: [(x) => x[0] * x[0] - 4],
        initialGuess: [1.5]
      });
      assert.strictEqual(typeof algBad.success, 'boolean');

      const lqr = await callIpc('omni:synthesize-lqr', {
        A: [
          [0, 1],
          [0, 0]
        ],
        B: [[0], [1]],
        Q: [
          [1, 0],
          [0, 1]
        ],
        R: [[1]],
        maxIter: 50,
        tolerance: 1e-6
      });
      assert.strictEqual(lqr.success, true);

      const auto = await callIpc('omni:autocode-controller', {
        modelSpec: {
          name: 'ctrl_demo',
          A: [
            [0, 1],
            [-1, -2]
          ],
          B: [[0], [1]],
          C: [[1, 0]],
          K: [[1, 1]],
          sampleRateHz: 100
        }
      });
      assert.strictEqual(auto.success, true);
      assert.ok(auto.cCode && auto.rustCode && auto.autosar);

      const mpc = await callIpc('omni:solve-mpc', {
        options: {
          A: [
            [1, 0.1],
            [0, 1]
          ],
          B: [[0], [0.1]],
          C: [[1, 0]],
          predictionHorizon: 6,
          controlHorizon: 2,
          Q: [1],
          R: [0.1],
          Rdelta: [0.01],
          uMin: [-5],
          uMax: [5],
          deltaUMax: [2],
          initialControl: [0]
        },
        x0: [0, 0],
        yRef: [1]
      });
      assert.strictEqual(mpc.success, true);

      const simscape = await callIpc('omni:simulate-simscape-dae', {
        R: 1.5,
        L: 0.01,
        Kt: 0.1,
        Ke: 0.1,
        J: 0.02,
        b: 0.005,
        V_step: 12,
        totalTimeSec: 0.05,
        dt: 0.01,
        initialCurrentAmps: 0,
        initialAngularVelocityRadS: 0
      });
      assert.strictEqual(simscape.success, true);

      assert.strictEqual((await callIpc('omni:evaluate-mcdc-coverage', {})).success, false);
      const mcdcRes = await callIpc('omni:evaluate-mcdc-coverage', {
        conditionNames: ['A', 'B'],
        decisionFunc: (a, b) => a && b,
        executedTestVectors: [
          [true, true],
          [false, true],
          [true, false]
        ]
      });
      assert.strictEqual(mcdcRes.success, true);

      assert.strictEqual((await callIpc('omni:run-fmi-cosimulation', {})).success, false);
      assert.strictEqual(
        (await callIpc('omni:run-fmi-cosimulation', { fmus: ['a'], stopTime: 0, startTime: 1 })).success,
        false
      );
      assert.strictEqual((await callIpc('omni:run-fmi-cosimulation', { fmus: ['a'], stepSize: -1 })).success, false);
      const fmi = await callIpc('omni:run-fmi-cosimulation', {
        fmus: [
          { instanceName: 'plant', gain: 1.2, decayRate: 0.5, initialOutput: 0.1 },
          { instanceName: 'ctrl', slope: 0.3, initialOutput: 0 }
        ],
        connections: [
          { sourceSlave: 'plant', sourceVr: 1, targetSlave: 'ctrl', targetVr: 0 },
          { sourceSlave: 'ctrl', sourceVr: 1, targetSlave: 'plant', targetVr: 0 }
        ],
        stopTime: 0.05,
        stepSize: 0.01,
        adaptiveStep: true
      });
      assert.strictEqual(fmi.success, true);

      const autosar = await callIpc('omni:generate-autosar-swc', {
        modelSpec: {
          name: 'WheelCtrl',
          A: [
            [0, 1],
            [-1, -2]
          ],
          B: [[0], [1]],
          C: [[1, 0]],
          K: [[1, 1]],
          sampleRateHz: 100
        }
      });
      assert.strictEqual(autosar.success, true);

      assert.strictEqual((await callIpc('omni:solve-nasa-rocket', {})).success, false);
      assert.strictEqual(
        (await callIpc('omni:solve-nasa-rocket', { chamberPressurePa: 5e6, expansionRatio: 12, throatAreaM2: 0.05 }))
          .success,
        true
      );
      assert.strictEqual((await callIpc('omni:compile-rocket-nozzle', { chamberPressurePa: 4e6 })).success, true);
      await assert.rejects(() => callIpc('omni:run-aerospace-cfd', { machNumber: 2.2 }), /chordM/);
      assert.strictEqual(
        (await callIpc('omni:run-aerospace-cfd', { machNumber: 2.2, wedgeHalfAngleDeg: 10, chordM: 1.5 })).success,
        true
      );
      assert.strictEqual(
        (await callIpc('omni:calculate-orbital-transfer', { r1Meters: 6.7e6, r2Meters: 4.2e7 })).success,
        true
      );
      assert.strictEqual(
        (
          await callIpc('omni:solve-state-space-lti', {
            A: [
              [0, 1],
              [-2, -3]
            ],
            B: [[0], [1]],
            C: [[1, 0]],
            D: [[0]],
            initialX: [0, 0],
            tEnd: 0.2,
            dt: 0.05
          })
        ).success,
        true
      );
      assert.strictEqual(
        (await callIpc('omni:estimate-ekf', { dt: 0.01, gyro: [0, 0, 0], accel: [0, 0, -9.81] })).success,
        true
      );
      assert.strictEqual(
        (
          await callIpc('omni:run-robotics-operation', {
            operation: 'forward_kinematics',
            parameters: { preset: 'UR5E', jointAnglesRad: [0, 0, 0, 0, 0, 0] }
          })
        ).success,
        true
      );
      assert.strictEqual(
        (await callIpc('omni:solve-nasa-cea-equilibrium', { propellant: 'hydrolox', pcBar: 60, ofRatio: 6, eps: 20 }))
          .success,
        true
      );
      assert.strictEqual(
        (await callIpc('omni:solve-nasa-cea-equilibrium', { propellant: 'bad', pcBar: 10, ofRatio: 3 })).success,
        false
      );
      assert.strictEqual(
        (await callIpc('omni:solve-nasa-cea-equilibrium', { propellant: 'methalox', pcBar: -1, ofRatio: 3 })).success,
        false
      );
      assert.strictEqual(
        (
          await callIpc('omni:solve-regenerative-thrust-chamber', {
            pcPa: 1e7,
            cStar: 1800,
            Tc: 3300,
            geometry: { rc: 0.2, rt: 0.06, re: 0.5, lConv: 0.25, lCyl: 0.1, lDiv: 0.7, stations: 20 }
          })
        ).success,
        true
      );
      assert.strictEqual(
        (await callIpc('omni:solve-regenerative-thrust-chamber', { pcPa: -1, cStar: 1, Tc: 1 })).success,
        false
      );
      assert.strictEqual(
        (
          await callIpc('omni:simulate-hypersonic-tps', {
            heating: [
              { t: 0, q0: 5e5, qRad: 5e4, h0: 8e6 },
              { t: 5, q0: 1e6, qRad: 1e5, h0: 9e6 }
            ],
            thicknessM: 0.04,
            nodes: 15
          })
        ).success,
        true
      );
      assert.strictEqual((await callIpc('omni:simulate-hypersonic-tps', { heating: [{ t: 0 }] })).success, false);
      assert.strictEqual(
        (await callIpc('omni:solve-gfold-landing', { r0: [0, 0, 1500], v0: [-20, 0, -60], tf: 25, knots: 10 })).success,
        true
      );
      assert.strictEqual((await callIpc('omni:solve-gfold-landing', { r0: [0], v0: [0] })).success, false);
      assert.strictEqual(
        (
          await callIpc('omni:propagate-orbital-trajectory', {
            r0: [6778000, 0, 0],
            v0: [0, 7670, 0],
            tEnd: 120,
            dt: 10,
            recordEvery: 2
          })
        ).success,
        true
      );
      assert.strictEqual(
        (await callIpc('omni:propagate-orbital-trajectory', { r0: [1, 2, 3], v0: [0, 0, 0], tEnd: -5 })).success,
        false
      );
    });

    await check(
      'Plant IPC: VLLE regimes, Flowsheet units, MESH, PR78, TEMA, API520, eNRTL, Steam, P&ID, CAESAR, PCF',
      async () => {
        assert.strictEqual((await callIpc('omni:solve-vlle-flash', {})).success, false);
        // 3-phase VLLE (water + n-hexane) at partial vaporization
        const vlle3 = await callIpc('omni:solve-vlle-flash', {
          components: ['water', 'hexane', 'methanol'],
          feed: [0.45, 0.45, 0.1],
          temperatureC: 72,
          pressureBar: 1.01325,
          componentProperties: {
            hexane: { criticalTemperatureK: 507.6, criticalPressurePa: 3.025e6, acentricFactor: 0.301 }
          }
        });
        assert.strictEqual(vlle3.success, true);
        // Subcooled liquid-only LLE regime
        const vlleLiq = await callIpc('omni:solve-vlle-flash', {
          components: ['water', 'n-hexane'],
          feed: [0.5, 0.5],
          temperatureK: 295,
          pressureBar: 5.0
        });
        assert.strictEqual(vlleLiq.success, true);
        // Superheated vapor regime
        const vlleVap = await callIpc('omni:solve-vlle-flash', {
          components: ['methane', 'ethane'],
          feed: [0.6, 0.4],
          temperatureC: 150,
          pressureBar: 1.0
        });
        assert.strictEqual(vlleVap.success, true);

        // Flowsheet IPC with Mixer + Splitter + Heater + Pump + Valve + Flash + bad unit
        assert.strictEqual((await callIpc('omni:solve-flowsheet', {})).success, false);
        assert.strictEqual((await callIpc('omni:solve-flowsheet', { streams: [], units: [] })).success, false);
        const fsBad = await callIpc('omni:solve-flowsheet', {
          streams: [
            {
              id: 'S1',
              temperatureC: 25,
              pressureBar: 1,
              molarFlowKmolH: 100,
              vaporFraction: 0,
              composition: { water: 1 }
            }
          ],
          units: [{ type: 'UNKNOWN_OP', name: 'bad' }]
        });
        assert.strictEqual(fsBad.success, false);

        const fsOk = await callIpc('omni:solve-flowsheet', {
          streams: [
            {
              id: 'S1',
              temperatureC: 25,
              pressureKPa: 101.325,
              molarFlowKmolH: 60,
              vaporFraction: 0,
              composition: { ethanol: 0.4, water: 0.6 }
            },
            {
              id: 'S2',
              temperatureC: 35,
              pressureKPa: 101.325,
              molarFlowKmolH: 40,
              vaporFraction: 0,
              composition: { ethanol: 0.2, water: 0.8 }
            },
            {
              id: 'S3',
              temperatureC: 25,
              pressureKPa: 101.325,
              molarFlowKmolH: 100,
              vaporFraction: 0,
              composition: { ethanol: 0.32, water: 0.68 }
            },
            {
              id: 'S4',
              temperatureC: 25,
              pressureKPa: 101.325,
              molarFlowKmolH: 100,
              vaporFraction: 0,
              composition: { ethanol: 0.32, water: 0.68 }
            },
            {
              id: 'S5',
              temperatureC: 25,
              pressureKPa: 101.325,
              molarFlowKmolH: 50,
              vaporFraction: 0,
              composition: { ethanol: 0.32, water: 0.68 }
            },
            {
              id: 'S6',
              temperatureC: 25,
              pressureKPa: 101.325,
              molarFlowKmolH: 50,
              vaporFraction: 0,
              composition: { ethanol: 0.32, water: 0.68 }
            }
          ],
          units: [
            { type: 'MIXER', name: 'M1', inletStreamIds: ['S1', 'S2'], outletStreamId: 'S3' },
            { type: 'HEATER', name: 'H1', inletStreamId: 'S3', outletStreamId: 'S4', outletTemperatureC: 60 },
            { type: 'SPLITTER', name: 'SP1', inletStreamId: 'S4', outletStreamIds: ['S5', 'S6'], splitRatio: 0.6 }
          ]
        });
        assert.strictEqual(fsOk.success, true);

        assert.strictEqual((await callIpc('omni:solve-mesh-distillation', {})).success, false);
        assert.strictEqual(
          (
            await callIpc('omni:solve-water-hammer-moc', {
              fluidDensity: 998,
              fluidBulkModulus: 2.2e9,
              pipeElasticModulus: 2.0e11,
              pipeWallThickness: 0.01,
              restraintFactor: 1.0,
              pipeDiameter: 0.3,
              steadyVelocity: 2.0,
              runMOC: true,
              pipeLength: 500,
              darcyFrictionFactor: 0.02,
              reservoirHead: 80,
              valveClosureTime: 0.5,
              valveClosureLaw: 'linear',
              simulationDuration: 2.0,
              reaches: 10
            })
          ).success,
          true
        );
        assert.strictEqual((await callIpc('omni:solve-water-hammer-moc', { runMOC: false })).success, false);

        const pr = await callIpc('omni:flash-peng-robinson', {
          components: [
            {
              name: 'Methane',
              criticalTemperatureK: 190.56,
              criticalPressurePa: 45.99e5,
              acentricFactor: 0.011,
              provenance: { source: 'DIPPR / NIST Chemistry WebBook', license: 'Open' }
            },
            {
              name: 'Ethane',
              criticalTemperatureK: 305.32,
              criticalPressurePa: 48.72e5,
              acentricFactor: 0.099,
              provenance: { source: 'DIPPR / NIST Chemistry WebBook', license: 'Open' }
            }
          ],
          k_ij: [
            [0, 0.005],
            [0.005, 0]
          ],
          z: [0.5, 0.5],
          T: 260,
          P: 3e6,
          maxIter: 40,
          tol: 1e-8
        });
        assert.strictEqual(pr.success, true);

        assert.strictEqual(
          (
            await callIpc('omni:rate-tema-heat-exchanger', {
              geom: { Ds: 0.5, do: 0.01905, Pt: 0.0254, L: 3.0, B: 0.25, Bc: 0.2, Nt: 200 },
              fluid: { massFlow: 20, rho: 995, mu: 0.0008, Cp: 4180, k: 0.62 }
            })
          ).success,
          true
        );
        assert.strictEqual(
          (
            await callIpc('omni:size-api520-prv', {
              massFlow: 5000,
              P1: 1.5e6,
              Pb: 101325,
              T: 350,
              M: 28,
              k: 1.3
            })
          ).success,
          true
        );
        assert.strictEqual(
          (
            await callIpc('omni:evaluate-enrtl-co2', {
              temperatureK: 313.15,
              meaMassFraction: 0.3,
              co2Loading: 0.35,
              richLoading: 0.48,
              leanLoading: 0.2,
              liquidFlowKgH: 100000
            })
          ).success,
          true
        );

        // Steam properties in Pa, Bar, and domain error checks
        assert.strictEqual(
          (await callIpc('omni:calculate-steam-properties', { temperatureK: 400, pressureMPa: 0.5 })).success,
          true
        );
        assert.strictEqual(
          (await callIpc('omni:calculate-steam-properties', { temperatureK: 650, pressurePa: 5e6 })).success,
          true
        );
        assert.strictEqual(
          (await callIpc('omni:calculate-steam-properties', { temperatureK: 400, pressureBar: 5 })).success,
          true
        );
        assert.strictEqual(
          (await callIpc('omni:calculate-steam-properties', { temperatureK: 200, pressureMPa: 1 })).success,
          false
        );
        assert.strictEqual(
          (await callIpc('omni:calculate-steam-properties', { temperatureK: 400, pressureMPa: 120 })).success,
          false
        );

        // P&ID studioMode + plantParams variations
        const pidStd = await callIpc('omni:generate-p-id', { template: 'oilgas' });
        assert.strictEqual(pidStd.success, true);
        const pidUpgrade = await callIpc('omni:generate-p-id', {
          template: 'lng_ccpp_33mw',
          options: {
            studioMode: true,
            plantParams: { targetGrossMW: 45, lngSendoutPressureBarg: 42, fuelGasSuperheatC: 60 }
          }
        });
        assert.strictEqual(pidUpgrade.success, true);
        assert.ok(pidUpgrade.plantSummary.appliedParams.targetGrossMW === 45);
        const pidLngUpgrade = await callIpc('omni:generate-p-id', {
          template: 'lng',
          options: { studioMode: true, plantParams: { gtgMW: 28 } }
        });
        assert.strictEqual(pidLngUpgrade.success, true);

        // ASME catalog, 3D piping geometry, CAESAR stress, PCF
        const cat = await callIpc('plant:get-asme-piping-catalog', {
          nps: '6',
          schedule: '40',
          rating: '300',
          fitting: true,
          material: 'A106-B',
          temperature_C: 200
        });
        assert.strictEqual(cat.success, true);

        for (const compType of ['pipe', 'elbow', 'flange', 'tee']) {
          const geo = await callIpc('plant:generate-piping-3d-geometry', {
            componentType: compType,
            nps: '4',
            schedule: '40'
          });
          assert.strictEqual(geo.success, true);
        }

        assert.strictEqual(
          (
            await callIpc('plant:run-caesar-stress-analysis', {
              analysisType: 'nozzle',
              nps: '4',
              Fx: 500,
              Fy: 300,
              Fz: 400,
              Mx: 100,
              My: 80,
              Mz: 90
            })
          ).success,
          true
        );
        assert.strictEqual(
          (
            await callIpc('plant:run-caesar-stress-analysis', {
              analysisType: 'spring',
              operatingLoad_N: 8000,
              verticalTravel_mm: 20
            })
          ).success,
          true
        );
        assert.strictEqual(
          (
            await callIpc('plant:run-caesar-stress-analysis', {
              analysisType: 'comprehensive',
              nps: '6',
              schedule: '40',
              material: 'A106-B',
              operatingTempC: 220
            })
          ).success,
          true
        );

        assert.strictEqual((await callIpc('plant:export-pcf', { components: [] })).success, false);
        const pcf = await callIpc('plant:export-pcf', {
          pipelineRef: 'L-100-TEST',
          projectName: 'CoverageTest',
          components: [{ type: 'PIPE', position: [0, 0, 0], ep1: [0, 0, 0], ep2: [1000, 0, 0], nps: 6 }]
        });
        assert.strictEqual(pcf.success, true);
        assert.ok(pcf.pcf.includes('PIPE'));
      }
    );

    await check(
      'System & CAD IPC uncovered validation, AI, sparse, ODE, stenographer, project, SBOM routes',
      async () => {
        const projTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-sys-ipc-'));
        tempDirs.push(projTmp);

        // AI surrogate validation + training + predict + gradient check
        const trained = await callIpc('omni:ai-train-surrogate', {
          dataset: {
            inputs: [
              [0, 0],
              [0, 1],
              [1, 0],
              [1, 1]
            ],
            outputs: [[0], [1], [1], [0]]
          },
          config: { hiddenUnits: [4], epochs: 2, batchSize: 2, learningRate: 0.1, momentum: 0.5, seed: 42 }
        });
        assert.strictEqual(trained.success, true);
        assert.strictEqual(
          (
            await callIpc('omni:ai-gradient-check', {
              model: trained.model,
              x: [[0, 1]],
              y: [[1]]
            })
          ).success,
          true
        );
        assert.strictEqual(
          (
            await callIpc('omni:ai-train-surrogate', {
              dataset: { inputs: [[0]], outputs: [[0]] },
              config: { epochs: 999999 }
            })
          ).success,
          false
        );
        assert.strictEqual(
          (await callIpc('omni:ai-predict-surrogate', { model: { format: 'bad' }, x: [[0]] })).success,
          false
        );

        // Generic sparse & Radau IIA & PCG/Gaussian & sparse ordering
        assert.strictEqual(
          (
            await callIpc('omni:solve-generic-sparse', {
              A: { rows: 2, cols: 2, values: [4, 1, 1, 3] },
              b: [1, 2]
            })
          ).success,
          true
        );
        assert.strictEqual((await callIpc('omni:solve-generic-sparse', { A: 'bad', b: [1] })).success, false);
        assert.strictEqual(
          (await callIpc('omni:solve-radau-iia', { system: 'decay', t0: 0, y0: [1], tEnd: 0.5 })).success,
          true
        );
        assert.strictEqual(
          (await callIpc('omni:solve-radau-iia', { system: 'vanderpol', t0: 0, y0: [2, 0], tEnd: 0.5 })).success,
          true
        );
        assert.strictEqual(
          (await callIpc('omni:solve-radau-iia', { system: 'vanderpol', t0: 1, y0: [2, 0], tEnd: 0 })).success,
          false
        );
        assert.strictEqual(
          (await callIpc('omni:solve-radau-iia', { system: 'vanderpol', t0: 0, y0: [2], tEnd: 0.5 })).success,
          false
        );
        assert.strictEqual(
          (
            await callIpc('omni:solve-pcg-dense', {
              method: 'gaussian',
              A: [
                [4, 1],
                [1, 3]
              ],
              b: [1, 2]
            })
          ).success,
          true
        );
        assert.strictEqual(
          (
            await callIpc('omni:solve-pcg-dense', {
              method: 'pcg',
              A: [[4, 1]],
              b: [1, 2]
            })
          ).success,
          false
        );
        assert.strictEqual((await callIpc('omni:solve-sparse-ordering', { N: 12 })).success, true);

        // Project save/open in tmpdir + vault error branches + CAS + SBOM (writeFiles: false!)
        const projFile = path.join(projTmp, 'sample.omni');
        await callIpc('omni:new-project', { projectName: 'CovProj', engineeringDomain: 'cad', author: 'Test' });
        const blobRes = await callIpc('omni:add-blob', { content: 'hello-cas', mimeType: 'text/plain' });
        assert.strictEqual(blobRes.success, true);
        const blobHash = typeof blobRes.hash === 'string' ? blobRes.hash : blobRes.hash?.hash;
        assert.strictEqual((await callIpc('omni:get-blob', { hash: blobHash })).success, true);
        assert.strictEqual((await callIpc('omni:list-blobs')).success, true);
        assert.strictEqual((await callIpc('omni:save-project', { filePath: projFile })).success, true);
        assert.strictEqual((await callIpc('omni:open-project', { filePath: projFile })).success, true);
        await callIpc('omni:new-project', { projectName: 'Default' });

        assert.strictEqual((await callIpc('omni:vault-decrypt-project', { password: '' })).success, false);
        assert.strictEqual(
          (await callIpc('omni:vault-decrypt-project', { password: 'short-pass-ok', encryptedBase64: '!!!' })).success,
          false
        );
        assert.strictEqual(
          (await callIpc('omni:vault-decrypt-project', { password: 'short-pass-ok', encryptedBase64: '' })).success,
          false
        );

        // HPC local dispatch, out-of-core, lifecycle, SBOM (no disk writes)
        assert.strictEqual((await callIpc('omni:hpc-local-dispatch', { n: 8 })).success, true);
        assert.strictEqual(
          (
            await callIpc('omni:hpc-plan-out-of-core', {
              dofCount: 1000,
              availableRamBytes: 1e9,
              assumptions: { matrixNonzerosPerDof: 10, factorEntriesPerDof: 50 }
            })
          ).success,
          true
        );
        assert.strictEqual((await callIpc('omni:hpc-plan-out-of-core', { dofCount: 0 })).success, false);
        assert.strictEqual(
          (
            await callIpc('omni:validate-lifecycle', {
              item: { partNumber: 'P1', name: 'P1', lifecycleState: 'in_work' }
            })
          ).success,
          true
        );
        assert.strictEqual((await callIpc('omni:validate-lifecycle', {})).success, false);
        assert.strictEqual((await callIpc('omni:generate-sbom', { writeFiles: false })).success, true);
        assert.strictEqual(
          (
            await callIpc('omni:evaluate-asme-viii-div2', {
              sclPoints: [
                { x: -5, stressMpa: 100 },
                { x: 5, stressMpa: 130 }
              ],
              wallThicknessMm: 10,
              allowableStressS: 140,
              allowableStressSource: '   ',
              isSecondaryThermal: false
            })
          ).success,
          false
        );
        assert.strictEqual((await callIpc('omni:stenographer-verify-ledger')).success, true);
        assert.strictEqual((await callIpc('omni:stenographer-query', { prompt: '   ' })).success, false);
      }
    );

    // =========================================================================
    // PART 4: Setup Fake Browser Environment for UI Views + app.js
    // =========================================================================
    const env = createFakeDomEnvironment();
    const { doc, bodyEl, winListeners } = env;

    // Load Three.js & wire DOM environment cleanly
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
        const u = `blob:cov/${downloadedBlobs.length}`;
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

    // Load UI modules in src/index.html order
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
    // PART 5: EDA Result View Layout Canvas & Diagnostics Console View
    // =========================================================================
    await check(
      'OmniEdaResultView layout canvas, polygon DRC hit-test, layer visibility & signoff retargeting',
      async () => {
        const host = doc.createElement('div');
        bodyEl.appendChild(host);

        assert.strictEqual(global.OmniEdaResultView.buildLayoutModel(null).success, false);
        assert.strictEqual(global.OmniEdaResultView.renderEdaLayoutResult(null, doc, host).success, false);
        assert.strictEqual(
          global.OmniEdaResultView.renderEdaLayoutResult({ placements: [] }, doc, host).success,
          false
        );

        const layoutPayload = {
          coreWidthUm: 80,
          coreHeightUm: 50,
          placements: {
            U1: { x: 10, y: 10, width: 12, height: 10 },
            U2: { x: 30, y: 15, width: 14, height: 12 }
          },
          routes: [
            {
              net: 'clk',
              segments: [
                { layer: 'M1', x1: 12, y1: 15, x2: 32, y2: 15 },
                { layer: 'M2', x1: 32, y1: 15, x2: 32, y2: 20 }
              ]
            }
          ],
          shapes: [
            {
              id: 'poly1',
              layer: 'Metal1',
              vertices: [
                { x: 10, y: 10 },
                { x: 20, y: 10 },
                { x: 20, y: 20 },
                { x: 10, y: 20 }
              ]
            },
            { id: 'rect1', layer: 'Metal2', x: 30, y: 15, w: 8, h: 6 }
          ],
          violations: [
            { type: 'MIN_WIDTH', shapeId: 'poly1', severity: 'ERROR', foundValue: 0.1, ruleLimit: 0.2 },
            { type: 'SPACING', shapeIds: ['rect1'], severity: 'WARN' },
            { type: 'OFFGRID', location: { x: 45, y: 35 } }
          ],
          options: { replace: true }
        };

        const res = global.OmniEdaResultView.renderEdaLayoutResult(layoutPayload, doc, host);
        assert.strictEqual(res.success, true);
        const { canvas } = res;
        const v0 = canvas.edaLayoutState.layoutModel.violations[0];
        assert.strictEqual(global.OmniEdaResultView.highlightDrcViolation(canvas, v0.id).success, true);
        assert.strictEqual(global.OmniEdaResultView.highlightDrcViolation(canvas, 'unknown').success, false);
        assert.strictEqual(global.OmniEdaResultView.highlightDrcViolation(canvas, null).success, true);
        assert.strictEqual(global.OmniEdaResultView.setLayerVisibility(canvas, 'Metal1', false).success, true);
        assert.strictEqual(global.OmniEdaResultView.setLayerVisibility(canvas, 'BadLayer', false).success, false);

        // Click on polygon violation and then on empty area
        const { scale, originX, originY } = canvas.edaLayoutState;
        canvas.dispatchEvent({ type: 'click', offsetX: originX + 15 * scale, offsetY: originY + 15 * scale });
        assert.ok(canvas.edaLayoutState.selectedViolationId !== null);
        canvas.dispatchEvent({ type: 'click', offsetX: originX + 75 * scale, offsetY: originY + 45 * scale });
        assert.strictEqual(canvas.edaLayoutState.selectedViolationId, null);

        // Light theme & replace cleanup
        bodyEl.classList.add('theme-light');
        doc.dispatchEvent(new global.CustomEvent('omni:theme-change'));
        const res2 = global.OmniEdaResultView.renderEdaLayoutResult(layoutPayload, doc, host);
        assert.strictEqual(res2.success, true);
        bodyEl.classList.remove('theme-light');
        res2.canvas.remove();
        doc.dispatchEvent(new global.CustomEvent('omni:theme-change'));

        // Period retargeting branch in resolveSignoff + renderVerilogResult
        const fakeSynth = {
          success: true,
          gateCount: 2,
          totalArea_um2: 12.5,
          gates: [],
          signoff: {
            status: 'computed',
            clockPeriodNs: 5,
            clockSkewNs: 0.1,
            effectiveSkewNs: 0.1,
            setupConstraintNs: 0.08,
            pathLaunch: 'register',
            criticalPathDelayNs: 1.2,
            maxFrequencyMHz: 800,
            criticalPath: [{ gateId: 'U1', cell: 'NAND2' }],
            setup: { dataArrivalTimeNs: 1.2, dataRequiredTimeNs: 5.02, slackNs: 3.82, passed: true },
            hold: { passed: true, slackNs: 0.15 }
          }
        };
        assert.strictEqual(
          global.OmniEdaResultView.renderVerilogResult(fakeSynth, doc, host, { clockPeriodNs: 2, clockSkewNs: 0.05 })
            .success,
          true
        );
        host.remove();
      }
    );

    await check(
      'OmniDiagnosticsConsoleView tabs, telemetry, evidence, assistant, race guards & error listeners',
      async () => {
        const root = doc.createElement('div');
        bodyEl.appendChild(root);

        const deferredTel = createDeferred();
        let assistantCalls = 0;
        const mounted = global.OmniDiagnosticsConsoleView.mount(
          doc,
          root,
          {
            getComputeTelemetry: () => deferredTel.promise,
            getClusterStatus: async () => mockHpcEngine.getClusterStatus(),
            getFeatureMaturity: async () => ({ success: true, domains: { cad: { state: 'experimental' } } }),
            verifyLedger: async () => ({ success: true, valid: true }),
            runVVBenchmarks: async () => ({ success: false, error: { message: 'not configured' } }),
            processAIPrompt: async (promptText) => {
              assistantCalls++;
              return { success: true, assistantMessage: `Answer: ${promptText}` };
            }
          },
          { collapsed: true }
        );
        assert.strictEqual(mounted.success, true);
        assert.strictEqual(global.OmniDiagnosticsConsoleView.appendLog('test', 'Booted', 'info').success, true);

        // Expand & switch tabs via real DOM controls
        root.querySelector('.diagconsole-collapse-btn').click();
        root.querySelector('[data-diagconsole-tab="solver-telemetry"]').click();
        deferredTel.resolve({
          success: true,
          telemetry: {
            executionMode: 'main-event-loop',
            runningCount: 0,
            queuedCount: 0,
            activeCount: 0,
            heapUsedMb: 42
          }
        });
        await new Promise((r) => setTimeout(r, 10));

        root.querySelector('[data-diagconsole-tab="vv-evidence"]').click();
        await new Promise((r) => setTimeout(r, 10));

        root.querySelector('[data-diagconsole-tab="omniai-assistant"]').click();
        const promptInput = root.querySelector('.diagconsole-prompt-input');
        const sendBtn = root.querySelector('.diagconsole-send-btn');
        promptInput.value = '   ';
        sendBtn.click(); // empty prompt ignored gracefully
        promptInput.value = 'Check structural factor';
        sendBtn.click();
        await new Promise((r) => setTimeout(r, 10));
        assert.strictEqual(assistantCalls, 1);

        for (const toolBtn of root.querySelectorAll('.diagconsole-tool-btn')) {
          toolBtn.click();
        }
        await new Promise((r) => setTimeout(r, 10));
        root.remove();
      }
    );

    // =========================================================================
    // PART 6: App.js Orchestration + Race/Lifecycle Regression Verification
    // =========================================================================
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

    global.window.omniEngAPI = buildApiProxy();

    // Boot real app.js
    delete require.cache[require.resolve('../src/ui/app.js')];
    require('../src/ui/app.js');
    doc.dispatchEvent({ type: 'DOMContentLoaded' });
    await new Promise((r) => setTimeout(r, 30));

    const studioBtns = doc.querySelectorAll('.studio-btn');
    const clickStudio = (id) => {
      const btn = studioBtns.find((b) => b.dataset.studio === id);
      assert.ok(btn, `Studio button ${id} missing`);
      btn.click();
    };

    await check(
      'App.js Consumer Studio: Optics scalar seq guard & Mass Props seq guard & Drop Test studio guard',
      async () => {
        clickStudio('consumer');
        // Switch to Lens subtab and start request 1
        doc.getElementById('subtab-lens').click();
        doc.getElementById('input-lens-estimate-focal-length').value = '50';
        doc.getElementById('input-lens-estimate-f-number').value = '1.8';
        doc.getElementById('input-lens-estimate-distance').value = '2.0';
        doc.getElementById('input-lens-estimate-wavelength').value = '550';
        doc.getElementById('input-lens-estimate-coc').value = '0.03';

        const req1 = createDeferred();
        const req2 = createDeferred();
        let callNum = 0;
        apiOverrides.solveOptics = () => (++callNum === 1 ? req1.promise : req2.promise);

        doc.getElementById('btn-run-optics').click();
        // User switches subtab away & back (re-mounts fresh form) and runs req2
        doc.getElementById('subtab-phone').click();
        doc.getElementById('subtab-lens').click();
        doc.getElementById('input-lens-estimate-focal-length').value = '85';
        doc.getElementById('input-lens-estimate-f-number').value = '2.0';
        doc.getElementById('input-lens-estimate-distance').value = '3.0';
        doc.getElementById('input-lens-estimate-wavelength').value = '550';
        doc.getElementById('input-lens-estimate-coc').value = '0.03';
        const btnOpt2 = doc.getElementById('btn-run-optics');
        btnOpt2.click();
        req2.resolve({ success: true, diffractionAiryDiskUm: 2.2, hyperfocalDistM: 100 });
        await new Promise((r) => setTimeout(r, 15));
        // Stale req1 resolves with failure - must be ignored and live button stays enabled
        req1.reject(new Error('stale failure'));
        await new Promise((r) => setTimeout(r, 15));
        assert.ok(!doc.getElementById('lens-optics-telemetry').textContent.includes('stale failure'));
        assert.strictEqual(btnOpt2.disabled, false);
        delete apiOverrides.solveOptics;

        // Phone subtab: Mass Props + Drop Test studio switch guard
        doc.getElementById('subtab-phone').click();
        doc.getElementById('slider-drop-h').value = '1.5';
        doc.getElementById('select-drop-angle').value = 'corner';
        doc.getElementById('input-drop-mass').value = '0.2';
        doc.getElementById('input-drop-duration-ms').value = '10';
        doc.getElementById('input-drop-step-count').value = '5';
        const pendingDrop = createDeferred();
        apiOverrides.solveDropTest = () => pendingDrop.promise;
        doc.getElementById('btn-run-drop').click();
        clickStudio('aerospace');
        pendingDrop.resolve({ success: true, maxStressMpa: 123, shockG: 999 });
        await new Promise((r) => setTimeout(r, 15));
        delete apiOverrides.solveDropTest;
      }
    );

    await check('App.js OilGas NRTL stale race & studio switch guard + re-enable recovery', async () => {
      clickStudio('oilgas');
      doc.getElementById('btn-load-nrtl-example').click();
      const d1 = createDeferred();
      const d2 = createDeferred();
      let idx = 0;
      apiOverrides.plantNrtlActivity = () => (++idx === 1 ? d1.promise : d2.promise);

      doc.getElementById('btn-run-nrtl').click();
      // Switch studio away and back to launch overlapping NRTL call on fresh UI
      clickStudio('aerospace');
      clickStudio('oilgas');
      doc.getElementById('btn-load-nrtl-example').click();
      const btnNrtl2 = doc.getElementById('btn-run-nrtl');
      btnNrtl2.click();
      d2.resolve({ success: true, activityCoefficients: [1.23, 1.45], temperatureK: 350 });
      await new Promise((r) => setTimeout(r, 15));
      d1.resolve({ success: true, activityCoefficients: [9.99, 9.99], temperatureK: 300 });
      await new Promise((r) => setTimeout(r, 15));
      assert.ok(doc.getElementById('nrtl-telemetry-container').textContent.includes('1.23'));
      assert.strictEqual(btnNrtl2.disabled, false);
      delete apiOverrides.plantNrtlActivity;
    });

    await check(
      'App.js Simulink invalid trajectory validation & simulinkRunSeq race cancellation on edit',
      async () => {
        clickStudio('simulink');
        const modelJson = doc.getElementById('simulink-model-json');
        const tEndIn = doc.getElementById('simulink-t-end-seconds');
        const dtIn = doc.getElementById('simulink-dt-seconds');
        const btnRun = doc.getElementById('btn-run-simulink');
        modelJson.value = JSON.stringify({
          blocks: [
            { id: 's', type: 'source_step', params: { stepTime: 0, initialValue: 0, finalValue: 1 } },
            { id: 'g', type: 'gain', params: { k: 2 } },
            { id: 'sc', type: 'scope', params: {} }
          ],
          connections: [
            { fromBlock: 's', toBlock: 'g' },
            { fromBlock: 'g', toBlock: 'sc' }
          ]
        });
        tEndIn.value = '0.5';
        dtIn.value = '0.1';
        modelJson.dispatchEvent({ type: 'input' });
        assert.strictEqual(btnRun.disabled, false);

        // Case 1: invalid trajectory (empty time[]) rejected cleanly
        apiOverrides.simulateBlockDiagram = async () => ({ success: true, time: [], signals: {} });
        btnRun.click();
        await new Promise((r) => setTimeout(r, 15));
        assert.ok(
          doc.getElementById('simulink-telemetry-container').textContent.includes('no valid simulation trajectory')
        );

        // Case 2: edit invalidates in-flight run via simulinkRunSeq increment
        const dRun = createDeferred();
        apiOverrides.simulateBlockDiagram = () => dRun.promise;
        btnRun.click();
        modelJson.dispatchEvent({ type: 'input' });
        dRun.resolve({ success: true, time: [0, 0.5], signals: { sc: [0, 2] } });
        await new Promise((r) => setTimeout(r, 15));
        assert.ok(!doc.getElementById('simulink-telemetry-container').textContent.includes('Experimental result: 2'));
        delete apiOverrides.simulateBlockDiagram;
      }
    );

    await check(
      'App.js Parametric CAD isCadFeatureLive() aborts stale async B-Rep update after Undo/switch',
      async () => {
        clickStudio('universal_cad');
        const pendingExtrude = createDeferred();
        apiOverrides.cadExtrudeProfile = () => pendingExtrude.promise;

        doc.getElementById('btn-cad-extrude').click();
        const feat = global.window.omniAppState.cadFeatureList.find((f) => f.type === 'extrude');
        assert.ok(feat, 'Extrude feature created immediately');
        const origGeom = feat.mesh.geometry;

        // Undo before async IPC resolves (btnUndo is now synced immediately!)
        assert.strictEqual(doc.getElementById('ribbon-btn-undo').disabled, false);
        doc.getElementById('ribbon-btn-undo').click();
        assert.strictEqual(global.window.omniAppState.cadFeatureList.includes(feat), false);

        // Now stale B-Rep resolves with triangles -> must NOT mutate undone feature
        pendingExtrude.resolve({
          success: true,
          volume: 1000,
          triangles: [
            [
              [0, 0, 0],
              [10, 0, 0],
              [0, 10, 0]
            ]
          ]
        });
        await new Promise((r) => setTimeout(r, 20));
        assert.strictEqual(feat.mesh.geometry, origGeom);

        // CSG Boolean cut race guard across re-mount
        const csg1 = createDeferred();
        const csg2 = createDeferred();
        let csgCount = 0;
        apiOverrides.executeOccBrepOperation = () => (++csgCount === 1 ? csg1.promise : csg2.promise);
        doc.getElementById('btn-cad-boolean-cut').click();
        clickStudio('aerospace');
        clickStudio('universal_cad');
        doc.getElementById('btn-cad-boolean-fuse').click();
        csg2.resolve({ success: true, solid: { id: 'fuse_2', volume: 500 }, topology: { V: 8, E: 12, F: 6 } });
        await new Promise((r) => setTimeout(r, 15));
        csg1.resolve({ success: true, solid: { id: 'cut_stale', volume: 10 }, topology: { V: 1, E: 1, F: 1 } });
        await new Promise((r) => setTimeout(r, 15));
        assert.ok(doc.getElementById('cad-brep-csg-status').textContent.includes('fuse_2'));

        delete apiOverrides.cadExtrudeProfile;
        delete apiOverrides.executeOccBrepOperation;
      }
    );

    await check(
      'App.js Modals: unavailable SPICE/Flowsheet mounting, HPC lock recovery, Audit Report timer & closeModalOverlay',
      async () => {
        // SPICE & Flowsheet unavailable fallback rendering
        const savedSpice = global.window.omniEngAPI.solveSpiceCircuit;
        const savedFlow = global.window.omniEngAPI.solveFlowsheet;
        delete global.window.omniEngAPI.solveSpiceCircuit;
        delete global.window.omniEngAPI.solveFlowsheet;

        doc.getElementById('ribbon-btn-scope').click();
        await new Promise((r) => setTimeout(r, 15));
        assert.ok(doc.getElementById('spice-run-status').textContent.includes('SPICE service is unavailable'));
        doc.getElementById('btn-close-spice-oscilloscope').click();
        assert.strictEqual(doc.getElementById('modal-spice-oscilloscope').classList.contains('active'), false);

        doc.getElementById('ribbon-btn-pfd').click();
        await new Promise((r) => setTimeout(r, 15));
        assert.ok(doc.getElementById('flowsheet-pfd-body').textContent.includes('unavailable'));
        doc.getElementById('btn-close-flowsheet-pfd').click();
        assert.strictEqual(doc.getElementById('modal-flowsheet-pfd').classList.contains('active'), false);

        global.window.omniEngAPI.solveSpiceCircuit = savedSpice;
        global.window.omniEngAPI.solveFlowsheet = savedFlow;

        // HPC validation error re-enables button
        doc.getElementById('ribbon-btn-hpc').click();
        await new Promise((r) => setTimeout(r, 15));
        const submitBtn = doc.getElementById('btn-submit-hpc-job');
        assert.strictEqual(submitBtn.disabled, false);
        doc.getElementById('hpc-job-type-input').value = '';
        submitBtn.click();
        await new Promise((r) => setTimeout(r, 10));
        assert.strictEqual(submitBtn.disabled, false);
        assert.ok(doc.getElementById('hpc-submit-status').textContent.includes('Enter a job type'));
        doc.getElementById('btn-close-hpc').click();

        // P&ID Studio open & close before generate resolves
        const pendingPid = createDeferred();
        apiOverrides.generatePID = () => pendingPid.promise;
        doc.getElementById('ribbon-btn-pid').click();
        // Default P&ID entry is the inline stage (pid-workspace-active), not the modal.
        assert.strictEqual(doc.getElementById('modal-pid-studio').classList.contains('active'), false);
        assert.ok(
          doc.getElementById('pid-stage-host')?.classList.contains('active') ||
            doc.body?.classList?.contains('pid-workspace-active'),
          'P&ID Studio should open in the inline stage by default'
        );
        doc.getElementById('btn-close-pid-studio').click();
        assert.strictEqual(doc.getElementById('modal-pid-studio').classList.contains('active'), false);
        pendingPid.resolve({ success: true, sheets: [], schedule: {}, validation: {} });
        await new Promise((r) => setTimeout(r, 15));
        delete apiOverrides.generatePID;

        // Bode & Audit Report & Verilog Modal
        doc.getElementById('ribbon-btn-bode').click();
        await new Promise((r) => setTimeout(r, 15));
        doc.getElementById('btn-close-bode').click();
        assert.strictEqual(doc.getElementById('modal-bode').classList.contains('active'), false);

        doc.getElementById('ribbon-btn-report').click();
        doc.getElementById('btn-close-report').click();
        await new Promise((r) => setTimeout(r, 15));
        assert.strictEqual(doc.getElementById('modal-report').classList.contains('active'), false);

        doc.getElementById('ribbon-btn-verilog').click();
        doc.getElementById('btn-modal-verilog-load-preset')?.click();
        doc.getElementById('btn-synthesize-modal').click();
        await new Promise((r) => setTimeout(r, 20));
        doc.getElementById('btn-close-verilog').click();
        assert.strictEqual(doc.getElementById('modal-verilog').classList.contains('active'), false);

        // Aerospace spacecraft tabs + closeModalOverlay
        doc.getElementById('btn-inspect-nasa-ship-spec')?.click();
        for (const chip of doc.querySelectorAll('#nasa-ship-filter-bar .palette-filter-chip')) {
          chip.click();
        }
        doc.getElementById('btn-close-nasa-ship-spec')?.click();

        // Test promptVaultPassword Escape propagation stop via Command Palette when another modal is active
        doc.getElementById('btn-open-palette').click();
        const vaultCmd = doc
          .getElementById('command-palette-results')
          .querySelectorAll('.command-item')
          .find((item) => item.textContent.includes('Export Encrypted Session Snapshot'));
        assert.ok(vaultCmd, 'Vault command item present in command palette');
        doc.getElementById('modal-bode').classList.add('active');
        vaultCmd.click();
        const overlays = doc.querySelectorAll('.modal-overlay.active');
        const vaultOverlay = overlays[overlays.length - 1];
        assert.ok(vaultOverlay && vaultOverlay.id !== 'modal-bode');
        const vaultInput = vaultOverlay.querySelector('input');
        vaultInput.dispatchEvent({ type: 'keydown', key: 'Escape', target: vaultInput, bubbles: true });
        await new Promise((r) => setTimeout(r, 10));
        assert.strictEqual(doc.getElementById('modal-bode').classList.contains('active'), true);
        doc.getElementById('modal-bode').classList.remove('active');

        // Industrial probes panel toggle + execute 1 probe
        const toggleProbesBtn = doc.getElementById('btn-toggle-industrial-probes');
        toggleProbesBtn?.click();
        const shaProbe = doc
          .getElementById('industrial-capability-probes')
          ?.querySelectorAll('button')
          .find((b) => b.textContent.includes('Artifact SHA-256'));
        shaProbe?.click();
        await new Promise((r) => setTimeout(r, 15));
        toggleProbesBtn?.click();
      }
    );

    // =========================================================================
    // PART 7: Viewport3D Interactive CAE/Nav/Colormaps, ISA-5.1, J2, FVM LTS & P&ID/IPC Branches
    // =========================================================================
    await check('Viewport3D Interactive CAE, camera nav tools, quad camera, colormaps & toolpath', async () => {
      const THREE = require('three');
      const vp = global.window.viewport3D;
      assert.ok(vp, 'window.viewport3D mounted');

      assert.strictEqual(vp.setNavToolMode('pan'), 'pan');
      assert.strictEqual(vp.setNavToolMode('orbit'), 'orbit');
      assert.strictEqual(vp.setNavToolMode('select'), 'select');
      assert.strictEqual(vp.setNavToolMode('bogus'), 'select');

      assert.strictEqual(vp.togglePerspOrtho(), true);
      vp.panScreen(12, -8);
      assert.strictEqual(vp.togglePerspOrtho(), false);
      vp.panScreen(8, 6);

      vp.isQuadView = true;
      assert.ok(vp._getQuadCameraAt(10, 10));
      assert.ok(vp._getQuadCameraAt(700, 10));
      assert.ok(vp._getQuadCameraAt(10, 450));
      assert.ok(vp._getQuadCameraAt(700, 450));
      vp.panScreen(4, -4, vp.topCamera);
      vp.isQuadView = false;

      vp.tweenCameraToDirection({ x: 1, y: 1, z: 1 }, 20);
      vp.startAnimation();
      vp.getActiveModel();
      vp.getActiveModelGeometry();

      assert.strictEqual(vp.loadSolidGeometry(null).success, false);
      assert.strictEqual((await vp.solveInteractiveFEA()).error, 'no-solid-selected');
      vp.setInteractiveFacePickMode(true);
      const boxGeom = new THREE.BoxGeometry(10, 4, 4);
      const loaded = vp.loadSolidGeometry(boxGeom, 'TestBlock');
      assert.strictEqual(loaded.success, true);

      vp.camera.position.set(0, 0, 20);
      vp.camera.lookAt(0, 0, 0);
      vp.camera.updateMatrixWorld();
      const picked = vp.pickSolidFaceAt(0, 0);
      assert.strictEqual(picked.success, true);
      assert.strictEqual(vp.pickSolidFaceAt(8, 8).success, false);

      // Re-pick front face so selectedFace & faceTable exist for BC assignment + solve
      const frontPick = vp.pickSolidFaceAt(0, 0);
      assert.strictEqual((await vp.solveInteractiveFEA()).error, 'no-fixed-support');
      assert.strictEqual(vp.assignBoundaryCondition({ type: 'unknown_kind' }).success, false);
      assert.strictEqual(vp.assignBoundaryCondition({ type: 'pressure_load', magnitude: -5 }).success, false);
      const otherFace = vp.interactiveCae.faceTable.faces.find((f) => f.id !== frontPick.faceId);
      assert.strictEqual(
        vp.assignBoundaryCondition({ type: 'fixed_support', faceId: otherFace ? otherFace.id : frontPick.faceId })
          .success,
        true
      );
      assert.strictEqual(vp.assignBoundaryCondition({ type: 'pressure_load', magnitude: 250000 }).success, true);

      const feaRes = await vp.solveInteractiveFEA({ divisions: [2, 2, 2] });
      assert.strictEqual(feaRes.success, true);
      const defRes = vp.applyDeformedResult(feaRes);
      assert.strictEqual(defRes.success, true);
      assert.strictEqual(vp.clearBoundaryConditions().success, true);
      vp.closePhysicsCard();
      vp.setInteractiveFacePickMode(false);

      // Stress colormap & element stress expansion + invalid guard branches
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4), new THREE.MeshStandardMaterial());
      const vCount = mesh.geometry.attributes.position.count;
      assert.strictEqual(vp.applyStressColormap(null, [1]).error, 'no-mesh');
      assert.strictEqual(vp.applyStressColormap(mesh, []).error, 'no-stress-data');
      assert.strictEqual(vp.applyStressColormap(mesh, Array(vCount).fill('bad')).error, 'non-numeric-stress');
      for (const cmap of ['turbo', 'rainbow', 'viridis']) {
        const res = vp.applyStressColormap(
          mesh,
          Array.from({ length: vCount }, (_, i) => i * 10),
          { colormap: cmap }
        );
        assert.strictEqual(res.success, true);
      }
      // Per-element stress expansion (fewer entries than vertices)
      assert.strictEqual(vp.applyStressColormap(mesh, [10, 20, 30, 40], { min: 0, max: 50 }).success, true);

      assert.strictEqual(vp.runToolpath3D('invalid').success, false);
      const tpRes = vp.runToolpath3D([
        [
          { coords: [0, 0, 5], type: 'rapid' },
          { coords: [10, 0, 0], type: 'cut' },
          { x: 10, y: 10, z: 0, type: 'cut' }
        ]
      ]);
      assert.strictEqual(tpRes.success, true);
    });

    await check('ISA-5.1 Symbols, J2 Plasticity, Flowsheet Helpers & PIDEngine Validation/Specs', async () => {
      // ISA-5.1 all 19 symbol builders
      const isa = require('../src/core/plant/isa51_symbols');
      assert.ok(isa.gateValve().length > 0);
      assert.ok(isa.globeValve().length > 0);
      assert.ok(isa.ballValve().length > 0);
      assert.ok(isa.checkValve().length > 0);
      assert.ok(isa.butterflyValve().length > 0);
      assert.ok(isa.Actuators.diaphragmSpring().length > 0);
      assert.ok(isa.Actuators.piston().length > 0);
      assert.ok(isa.Actuators.motor(0, 0).length > 0);
      assert.ok(isa.ActuatorGlyphs.solenoid().length > 0);
      for (const fn of Object.values(isa.Equipment)) {
        assert.ok(Array.isArray(fn()) && fn().length > 0);
      }

      // J2 Plasticity elastic + Voce + Chaboche kinematic hardening + tangent
      const { J2PlasticityModel, validateMaterial, yieldStress } = require('../src/core/cae/j2_plasticity');
      assert.throws(() => validateMaterial(null), TypeError);
      assert.throws(() => validateMaterial({ E: -1, nu: 0.3, yieldStress: 200 }), RangeError);
      assert.throws(() => validateMaterial({ E: 2e5, nu: 0.3, yieldStress: 200, hardeningModulus: -1 }), RangeError);
      assert.throws(
        () => validateMaterial({ E: 2e5, nu: 0.3, yieldStress: 200, voce: { Rinf: 100, b: -1 } }),
        RangeError
      );
      assert.throws(() => validateMaterial({ E: 2e5, nu: 0.3, yieldStress: 200, kinematic: 'bad' }), TypeError);
      assert.throws(
        () => validateMaterial({ E: 2e5, nu: 0.3, yieldStress: 200, kinematic: [{ C: 0, gamma: 1 }] }),
        RangeError
      );
      const mat = {
        E: 210000,
        nu: 0.3,
        yieldStress: 250,
        hardeningModulus: 1200,
        voce: { Rinf: 80, b: 12 },
        kinematic: [{ C: 2500, gamma: 15 }]
      };
      let st = J2PlasticityModel.makeState(mat);
      assert.ok(yieldStress(mat, 0.01) > 250);
      assert.strictEqual(J2PlasticityModel.elasticTangent(mat.E, mat.nu).length, 6);
      const elOut = J2PlasticityModel.integrate(mat, st, [1e-4, 0, 0, 0, 0, 0]);
      assert.strictEqual(elOut.isPlastic, false);
      const elTan = J2PlasticityModel.algorithmicTangent(mat, st, [1e-4, 0, 0, 0, 0, 0]);
      assert.strictEqual(elTan.length, 6);
      const plStep = [0.004, -0.001, -0.001, 0.002, 0.001, 0];
      const plTan = J2PlasticityModel.algorithmicTangent(mat, elOut.state, plStep);
      assert.strictEqual(plTan.length, 6);
      const plOut = J2PlasticityModel.integrate(mat, elOut.state, plStep);
      assert.strictEqual(plOut.isPlastic, true);
      assert.ok(plOut.state.equivPlasticStrain > 0);
      assert.throws(() => J2PlasticityModel.integrate(mat, plOut.state, [1, 2]), TypeError);
      assert.throws(() => J2PlasticityModel.algorithmicTangent(mat, plOut.state, [1, 2]), TypeError);

      // ProcessFlowsheetSolver wrapper methods + DIPPR static helpers
      const { ProcessStream, ProcessFlowsheetSolver } = require('../src/core/plant/process_flowsheet_solver');
      const fsSolver = new ProcessFlowsheetSolver();
      const sFeed = new ProcessStream('F1', {
        temperatureC: 80,
        pressureKPa: 1000,
        molarFlowKmolH: 100,
        vaporFraction: 0.5,
        composition: { methane: 0.6, ethane: 0.4 }
      });
      const blankStreamProps = {
        temperatureC: 25,
        pressureKPa: 500,
        molarFlowKmolH: 0,
        vaporFraction: 0,
        composition: { methane: 0.6, ethane: 0.4 }
      };
      fsSolver.addStream(sFeed);
      fsSolver.addStream(new ProcessStream('V1', blankStreamProps));
      fsSolver.addStream(new ProcessStream('L1', blankStreamProps));
      fsSolver.addStream(new ProcessStream('H1', blankStreamProps));
      fsSolver.addStream(new ProcessStream('C1', blankStreamProps));
      fsSolver.addFlashSeparator('SEP-1', 'F1', 'V1', 'L1', {
        temperatureC: 25,
        pressureKPa: 500,
        componentProperties: {
          methane: {
            source: 'test',
            license: 'internal',
            criticalTemperatureK: 190.6,
            criticalPressurePa: 4.599e6,
            acentricFactor: 0.011
          },
          ethane: {
            source: 'test',
            license: 'internal',
            criticalTemperatureK: 305.3,
            criticalPressurePa: 4.872e6,
            acentricFactor: 0.099
          }
        }
      });
      fsSolver.addHeater('HTR-1', 'V1', 'H1', { outletTemperatureC: 95 });
      fsSolver.addCooler('CLR-1', 'L1', 'C1', { outletTemperatureC: 10 });
      assert.throws(() => fsSolver.addHeatExchanger('', 'V1', 'H1', {}), TypeError);
      assert.throws(() => fsSolver.addHeatExchanger('H-BAD', 'V1', 'H1', null), TypeError);
      assert.throws(() => fsSolver.addDistillationColumn('', 'F1', 'V1', 'L1', {}), TypeError);
      const hDippr = ProcessFlowsheetSolver.evalStreamEnthalpyDippr(sFeed);
      assert.ok(Number.isFinite(hDippr));
      assert.ok(ProcessFlowsheetSolver.resolveDipprProperties(['methane', 'water']).water);
      assert.strictEqual(ProcessFlowsheetSolver.solveCryogenicLoadingCycle().success, false);

      // PIDEngine chemical inference, material spec & validateConfig error branches
      const {
        PIDEngine,
        inferChemicalFromService,
        inferMaterialSpec,
        equipmentSvg,
        valveSvg
      } = require('../src/core/plant/pid_engine');
      for (const svc of [
        ['S8 Molten', 'L-301'],
        ['SCOT Hydrogenation', 'L-351'],
        ['Claus Tail Gas', 'L-352'],
        ['Furnace Gas', 'L-305'],
        ['AG Acid Gas', 'L-101'],
        ['Rich MDEA', 'L-201'],
        ['Lean MDEA', 'L-202'],
        ['AM Amine', 'L-203'],
        ['THT Odorant', 'L-3005'],
        ['NaOCl Chlorinat', 'L-6001'],
        ['NH3 AIG', 'L-4001'],
        ['Flare Relief', 'L-6005'],
        ['Seawater SW', 'L-6008'],
        ['Vacuum Exhaust Steam', 'L-5001'],
        ['LP Steam', 'L-5002'],
        ['Demin Water SWRO', 'L-5004'],
        ['BFW Boiler Feed Water', 'L-5005'],
        ['Hotwell Condensate', 'L-5008'],
        ['GTG Exhaust Gas', 'L-4002'],
        ['Filtered Intake Air', 'L-4003'],
        ['Superheated Fuel Gas', 'L-3002'],
        ['LNG Product', 'L-701'],
        ['Boil-Off Gas BOG', 'L-705'],
        ['Mixed Refrigerant MR', 'L-601'],
        ['Propane C3', 'L-602'],
        ['Filtered Feed Gas', 'L-102'],
        ['Sour Feed Gas', 'L-103'],
        ['Bone Dry Gas', 'L-401'],
        ['Regen Gas', 'L-402'],
        ['Spent Regen Gas', 'L-403'],
        ['Sweet Treated Gas', 'L-801'],
        ['Deethanizer C1/C2', 'L-501'],
        ['Depropanizer Butane LPG', 'L-502'],
        ['NGL Feed', 'L-503'],
        ['Stabilized Condensate', 'L-504'],
        ['NGL Cond', 'L-505'],
        ['HP Superheated Steam', 'L-901'],
        ['Cooling Water CW', 'L-951'],
        ['Crude Wellfluid', 'L-110'],
        ['Gaseous Nitrogen N2', 'L-952'],
        ['Instrument Air IA', 'L-953'],
        ['Produced Water PW', 'L-954'],
        ['', 'L-1001'],
        ['', 'L-2001'],
        ['', 'L-3001'],
        ['', 'L-4001'],
        ['', 'L-5001'],
        ['', 'L-6001']
      ]) {
        assert.ok(inferChemicalFromService(svc[0], svc[1], '150', 'E-1', 'E-2').length > 0);
      }
      for (const [matCode, tempC] of [
        ['LTCS', -40],
        ['9NI', -120],
        ['DS', 25],
        ['DUPLEX', 25],
        ['CM', 400],
        ['SS316L', 25],
        ['SS304L', -150],
        ['SS304L', 25],
        ['CS', 25],
        ['ALLOY20', 25]
      ]) {
        assert.ok(inferMaterialSpec(matCode, '150', tempC).length > 0);
      }
      assert.ok(equipmentSvg({ tag: 'P-1', type: 'pump', x: 50, y: 50 }).includes('<g'));
      assert.ok(valveSvg({ tag: 'FV-1', type: 'control', x: 50, y: 50 }).includes('<g'));
      const eng = new PIDEngine();
      assert.ok(eng.lngPlantTemplate().areas.length > 0);
      const invalidCfgRes = eng.createPID({
        areas: [
          { id: 'A1', equipment: 'bad' },
          {
            id: 'A2',
            equipment: [
              { type: 'pump', x: 100, y: 100 },
              { tag: 'P-1', type: 'pump', x: 100, y: 100, inletNozzles: ['BAD-NZ'] },
              { tag: 'P-1', type: 'NOT_A_TYPE', x: -5, y: NaN }
            ]
          }
        ],
        lines: [{}, { lineNumber: 'BAD-PATTERN' }, { lineNumber: 'BAD-PATTERN' }]
      });
      assert.strictEqual(invalidCfgRes.success, false);
      assert.ok(invalidCfgRes.validation.errors.length >= 6);
    });

    await check(
      'FVMNavierStokes3D LTS/SST/Projection, PIDStudioUI controls & Plant/Controls/System IPC error branches',
      async () => {
        // FVMNavierStokes3D localTimeStepping + ausm + roe + projection + steadyLineRelax + steadyImplicitWallRelax
        const { FVMNavierStokes3D } = require('../src/core/cae/fvm_navier_stokes_3d');
        const fvmAusm = new FVMNavierStokes3D({
          localTimeStepping: true,
          projection: true,
          steadyLineRelax: true,
          steadyImplicitWallRelax: true,
          fluxScheme: 'ausm',
          outflowSpongeLength: 0.1
        });
        fvmAusm.createBoxDomain(4, 4, 3, 0.4, 0.4, 0.3);
        fvmAusm.step(5.0, 2, 'ausm');
        assert.strictEqual(fvmAusm.stepCount, 2);

        const fvmRoe = new FVMNavierStokes3D({
          localTimeStepping: true,
          projection: false,
          steadyLineRelax: true,
          fluxScheme: 'roe'
        });
        fvmRoe.createBoxDomain(4, 4, 3, 0.4, 0.4, 0.3);
        fvmRoe.step(5.0, 1, 'roe');
        assert.strictEqual(fvmRoe.stepCount, 1);

        const fvmTwoLayer = new FVMNavierStokes3D({
          twoLayerAllYPlus: true,
          cflBasis: 'convective',
          fluxScheme: 'ausm_plus'
        });
        fvmTwoLayer.createBoxDomain(4, 4, 3, 0.4, 0.4, 0.3);
        for (const c of fvmTwoLayer.cells) c.u = 5.0;
        fvmTwoLayer.step(5.0, 1, 'ausm_plus');
        assert.strictEqual(fvmTwoLayer.stepCount, 1);

        // PIDStudioUI getters/setters, quick-find, menu dropdowns, theme, color modes, layer toggles
        const pid = global.window.pidStudio;
        if (pid) {
          pid._zoom = 1.25;
          assert.strictEqual(pid._zoom, 1.25);
          pid._panX = 12;
          assert.strictEqual(pid._panX, 12);
          pid._panY = -8;
          assert.strictEqual(pid._panY, -8);
          pid._activeScheduleCat = 'lines';
          assert.strictEqual(pid._activeScheduleCat, 'lines');
          pid._activeScheduleCat = 'controlLoops';
          pid._activeScheduleCat = 'equipment';
          const snap = pid._lastResult;
          pid._lastResult = snap;

          const findInput = doc.querySelector('.pid-find-input');
          const findBtn = doc.querySelector('.pid-btn-find');
          if (findInput && findBtn) {
            findInput.value = 'P-';
            findInput.dispatchEvent({ type: 'keydown', key: 'Enter', target: findInput, bubbles: true });
            findBtn.click();
          }
          const colorSel = doc.getElementById('pid-color-mode');
          if (colorSel) {
            for (const mode of ['service', 'chemical', 'material', 'pressure', 'safety', 'category', 'standard']) {
              colorSel.value = mode;
              colorSel.dispatchEvent({ type: 'change', target: colorSel, bubbles: true });
            }
          }
          doc.getElementById('pid-btn-theme')?.click();
          doc.getElementById('pid-btn-theme')?.click();
        }

        // Additional Controls/Plant/System IPC validation & execution branches
        assert.strictEqual(
          (await callIpc('omni:solve-regenerative-thrust-chamber', { pcPa: 1e7, cStar: 1800, Tc: 3300, gamma: 0.9 }))
            .success,
          false
        );
        assert.strictEqual(
          (
            await callIpc('omni:solve-regenerative-thrust-chamber', {
              pcPa: 1e7,
              cStar: 1800,
              Tc: 3300,
              geometry: 'bad'
            })
          ).success,
          false
        );
        assert.strictEqual(
          (
            await callIpc('omni:solve-regenerative-thrust-chamber', {
              pcPa: 1e7,
              cStar: 1800,
              Tc: 3300,
              geometry: { rc: 0.2, rt: 0.06, re: 0.55, lConv: 0.25, lCyl: 0.1, lDiv: 0.8, stations: 1 }
            })
          ).success,
          false
        );
        assert.strictEqual(
          (await callIpc('omni:solve-regenerative-thrust-chamber', { pcPa: 1e7, cStar: 1800, Tc: 3300, xThroatM: -1 }))
            .success,
          false
        );
        assert.strictEqual(
          (
            await callIpc('omni:solve-regenerative-thrust-chamber', {
              pcPa: 1e7,
              cStar: 1800,
              Tc: 3300,
              coolant: 'bad'
            })
          ).success,
          false
        );
        assert.strictEqual(
          (await callIpc('omni:run-fmi-cosimulation', { fmus: ['a'], stopTime: 200, startTime: 0, stepSize: 0.001 }))
            .success,
          false
        );

        assert.strictEqual((await callIpc('omni:query-dippr-database', {})).status, 'unavailable');
        assert.strictEqual((await callIpc('omni:query-dippr-database', { query: 'methane' })).success, true);
        assert.strictEqual((await callIpc('omni:query-dippr-database', { query: 'nonexistent_xyz' })).success, true);

        const flowStreamMap = await callIpc('omni:solve-flowsheet', {
          streams: {
            S1: { temperatureC: 25, pressureKPa: 200, molarFlowKmolH: 50, vaporFraction: 0, composition: { water: 1 } },
            S2: { temperatureC: 25, pressureKPa: 200, molarFlowKmolH: 0, vaporFraction: 0, composition: { water: 1 } },
            S3: { temperatureC: 25, pressureKPa: 200, molarFlowKmolH: 0, vaporFraction: 0, composition: { water: 1 } },
            S4: { temperatureC: 25, pressureKPa: 200, molarFlowKmolH: 0, vaporFraction: 0, composition: { water: 1 } },
            S5: { temperatureC: 25, pressureKPa: 200, molarFlowKmolH: 0, vaporFraction: 0, composition: { water: 1 } }
          },
          operations: [
            { type: 'HEATER', name: 'H1', inlet: 'S1', outlet: 'S2', outletTemperatureC: 80 },
            { type: 'COOLER', name: 'C1', inlet: 'S2', outlet: 'S3', outletTemperatureC: 40 },
            { type: 'PUMP', name: 'P1', inlet: 'S3', outlet: 'S4', dischargePressureKPa: 500 },
            {
              type: 'VALVE',
              name: 'V1',
              inlet: 'S4',
              outlet: 'S5',
              outletPressureKPa: 200,
              jouleThomsonCoeff: 0.002
            }
          ]
        });
        assert.strictEqual(flowStreamMap.success, true);

        assert.strictEqual((await callIpc('omni:hpc-execute-local-parallel', {})).success, false);
        await assert.rejects(() => callIpc('omni:hpc-execute-local-parallel', []));
      }
    );

    await check('PIDStudioUI menubar/interactions/HUD & PIDEngine symbols/nozzle/sheet-index branches', async () => {
      const { PIDEngine, equipmentSvg, valveSvg, inferTargetSheetIndex } = require('../src/core/plant/pid_engine');
      // 1. PIDEngine inferTargetSheetIndex across CCPP + LNG 11-sheet BL tags & area names
      for (const spec of [
        { targetSheetIndex: 2 },
        { tag: 'BL-1000', toDwg: 'PID-U100' },
        { tag: 'BL-1001', toDwg: 'PID-U200' },
        { tag: 'BL-1002', toDwg: 'PID-U300' },
        { tag: 'BL-2000', toDwg: 'PID-U400' },
        { tag: 'BL-2001', toDwg: 'PID-U500' },
        { tag: 'BL-2002', toDwg: 'PID-U600' },
        { tag: 'BL-3000' },
        { tag: 'BL-3001' },
        { tag: 'BL-3002' },
        { tag: 'BL-3500' },
        { tag: 'BL-3501' },
        { tag: 'BL-3502' },
        { tag: 'BL-4000' },
        { tag: 'BL-4001' },
        { tag: 'BL-4002' },
        { tag: 'BL-4003' },
        { tag: 'BL-5000' },
        { tag: 'BL-5001' },
        { tag: 'BL-5002' },
        { tag: 'BL-5003' },
        { tag: 'BL-6000' },
        { tag: 'BL-6001' },
        { tag: 'BL-6002' },
        { tag: 'BL-7000' },
        { tag: 'BL-7001' },
        { tag: 'BL-7002' },
        { tag: 'BL-8000' },
        { tag: 'BL-8001' },
        { tag: 'BL-9000' },
        { tag: 'BL-9001' },
        { tag: 'BL-9500' },
        { toDwg: 'U-10 FEED REC' },
        { toDwg: 'U-20 AGRU' },
        { toDwg: 'U-30 CLAUS' },
        { toDwg: 'U-35 SCOT' },
        { toDwg: 'U-40 DEHY' },
        { toDwg: 'U-50 NGL FRAC' },
        { toDwg: 'U-60 LNG C3MR' },
        { toDwg: 'U-70 STORAGE BOG' },
        { toDwg: 'U-80 REGAS' },
        { toDwg: 'U-90 STEAM POWER' },
        { toDwg: 'U-95 FLARE UTIL' }
      ]) {
        assert.ok(Number.isInteger(inferTargetSheetIndex(spec)));
      }

      // 2. All equipment symbol parts + valve actuators + symbolNozzleTarget via createPID
      const allEqTypes = [
        'wellhead',
        'blower',
        'cooling_tower',
        'manifold',
        'slug_catcher',
        'horizontal_vessel',
        'heater_treater',
        'vertical_separator',
        'scrubber',
        'filter_separator',
        'knockout_drum',
        'absorption_column',
        'stabilizer_column',
        'compressor',
        'pump',
        'heat_exchanger',
        'whb',
        'mche',
        'stg',
        'boiler',
        'air_cooler',
        'storage_tank',
        'produced_water_tank',
        'flare',
        'pig_launcher',
        'pig_receiver',
        'meter_skid',
        'claus_furnace',
        'heat_recovery',
        'incinerator',
        'sulfur_pit',
        'pig_trap',
        'cold_box',
        'gtg',
        'hrsg',
        'flare_stack',
        'loading_arm'
      ];
      for (const eqType of allEqTypes) {
        assert.ok(equipmentSvg({ tag: `T-${eqType}`, type: eqType, x: 50, y: 50 }).includes('<g'));
      }
      for (const vType of [
        'gate',
        'globe',
        'ball',
        'plug',
        'needle',
        'diaphragm',
        'control',
        'fcv',
        'sdv',
        'esdv',
        'mov',
        'psv',
        'prv',
        'check',
        'butterfly'
      ]) {
        assert.ok(valveSvg({ tag: `V-${vType}`, type: vType, angle: 90, x: 50, y: 50 }).includes('<g'));
      }

      const areas = [];
      for (let chunk = 0; chunk < Math.ceil(allEqTypes.length / 10); chunk++) {
        const slice = allEqTypes.slice(chunk * 10, (chunk + 1) * 10);
        areas.push({
          id: `A-${(chunk + 1) * 100}`,
          name: `Symbol Area ${chunk + 1}`,
          equipment: slice.map((tp, idx) => ({
            tag: `EQ-${100 + chunk * 10 + idx}`,
            type: tp,
            name: `${tp} unit`,
            x: 110 + (idx % 5) * 170,
            y: 140 + Math.floor(idx / 5) * 140
          }))
        });
      }
      const linesSpec = [];
      for (let chunk = 0; chunk < areas.length; chunk++) {
        const eqs = areas[chunk].equipment;
        for (let i = 0; i < eqs.length - 1; i++) {
          linesSpec.push({
            lineNumber: `L-${1001 + chunk * 20 + i}-8-CS-150-P`,
            service: i % 2 === 0 ? 'FUEL GAS' : 'SEAWATER',
            from: { tag: eqs[i].tag },
            to: { tag: eqs[i + 1].tag },
            sizeIn: 8,
            material: 'CS',
            class: '150'
          });
        }
      }
      const customPid = new PIDEngine().createPID({
        project: { name: 'AllSymbolsPlant', code: 'ASP-01' },
        areas,
        lines: linesSpec
      });
      assert.strictEqual(customPid.success, true, JSON.stringify(customPid.validation?.errors));

      // 3. Drive mounted PIDStudioUI menubar items, downloads, toggles, CAD HUD mouseover & drag
      const prevPrint = global.window.print;
      const prevCreateObjUrl = global.window.URL?.createObjectURL;
      const prevRevokeObjUrl = global.window.URL?.revokeObjectURL;
      const prevBlob = global.Blob;
      global.window.print = () => {};
      if (!global.window.URL) global.window.URL = {};
      global.window.URL.createObjectURL = () => 'blob:mock-url';
      global.window.URL.revokeObjectURL = () => {};
      global.Blob = function MockBlob(parts, opts) {
        this.parts = parts;
        this.type = opts?.type || '';
      };

      try {
        doc.getElementById('ribbon-btn-pid').click();
        await new Promise((r) => setTimeout(r, 30));
        const pid = global.window.pidStudio;
        if (pid) {
          const pkg = new PIDEngine().createStudioPackage('oilgas');
          pid._applyResult(pkg);
          pid._showSheet(0);

          // Click every menu trigger & item (except generate/upgrade which call IPC/open modal)
          for (const item of doc.querySelectorAll('.pid-menu-item')) {
            if (item.id === 'pid-menu-item-gen' || item.id === 'pid-menu-item-upgrade') continue;
            item.click();
          }
          // Toggle every toolbar group + export
          pid.openUpgradePanel?.();
          pid.closeUpgradePanel?.();
          pid._toggleCleanIsaMode?.();
          pid._toggleCalloutCards?.();
          pid._toggleStreamDiamonds?.();
          pid._toggleInstrumentBridles?.();
          pid._toggleAutoDeoverlap?.();
          pid._toggleMinimap?.();
          pid._toggleInspector?.();
          pid._toggleDock?.();

          // Mouseover CAD HUD across pipeline, valve, equipment targets
          const lineEl = pid.svgNode?.querySelector('[data-line-number]');
          if (lineEl) pid.svgNode.dispatchEvent({ type: 'mouseover', target: lineEl, bubbles: true });
          const valveEl = pid.svgNode?.querySelector('[id^="valve-"]');
          if (valveEl) pid.svgNode.dispatchEvent({ type: 'mouseover', target: valveEl, bubbles: true });
          const eqEl = pid.svgNode?.querySelector('[id^="eq-"]');
          if (eqEl) {
            pid.svgNode.dispatchEvent({ type: 'mouseover', target: eqEl, bubbles: true });
            pid._inspectItem?.('equipment', eqEl.getAttribute?.('data-tag') || '');
            pid._applyInspectorEdit?.();
            pid._beginSymbolDrag?.({ target: eqEl }, 120, 120);
          }

          // Toggle layers checkboxes
          for (const chk of doc.querySelectorAll('.pid-layers-item input')) {
            chk.checked = !chk.checked;
            chk.dispatchEvent({ type: 'change', target: chk, bubbles: true });
            chk.checked = !chk.checked;
            chk.dispatchEvent({ type: 'change', target: chk, bubbles: true });
          }

          doc.getElementById('btn-close-pid-studio')?.click();
        }
      } finally {
        global.window.print = prevPrint;
        if (prevCreateObjUrl) global.window.URL.createObjectURL = prevCreateObjUrl;
        if (prevRevokeObjUrl) global.window.URL.revokeObjectURL = prevRevokeObjUrl;
        global.Blob = prevBlob;
      }
    });

    await check(
      'CAD/Plant/Controls/System IPCs, DockingManager, DiagnosticsConsoleView & OmniEdaResultView branches',
      async () => {
        // CAD IPC: SLVS constraints (array + map points + all 8 types) & OCC B-Rep operations
        const slvsRes = await callIpc('cad:solve-slvs-constraints', {
          points: {
            p1: [0, 0, 0],
            p2: { x: 10, y: 0, z: 0, fixed: false },
            p3: { x: 0, y: 5, z: 0 }
          },
          constraints: [
            { type: 'distance', p1: 'p1', p2: 'p2', distance: 12 },
            { type: 'horizontal', p1: 'p1', p2: 'p2' },
            { type: 'vertical', p1: 'p1', p2: 'p3' },
            { type: 'coincident', p1: 'p1', p2: 'p4' },
            { type: 'concentric', p1: 'p1', p2: 'p2' },
            { type: 'perpendicular', p1: 'p1', p2: 'p2', p3: 'p1', p4: 'p3' },
            { type: 'tangent', p1: 'p1', p2: 'p2', center: 'p3', radius: 5 },
            { type: 'angle', p1: 'p1', p2: 'p2', p3: 'p1', p4: 'p3', angle: Math.PI / 2 }
          ]
        });
        assert.strictEqual(slvsRes.success, true);

        const boxA = await callIpc('cad:execute-occ-brep-operation', {
          operation: 'makeBox',
          params: { dx: 10, dy: 10, dz: 10 }
        });
        const cylB = await callIpc('cad:execute-occ-brep-operation', {
          operation: 'makeCylinder',
          params: { radius: 3, height: 12 }
        });
        const sphC = await callIpc('cad:execute-occ-brep-operation', {
          operation: 'makeSphere',
          params: { radius: 4 }
        });
        const coneD = await callIpc('cad:execute-occ-brep-operation', {
          operation: 'makeCone',
          params: { r1: 4, r2: 1, height: 8 }
        });
        assert.strictEqual(boxA.success && cylB.success && sphC.success && coneD.success, true);
        assert.strictEqual(
          (
            await callIpc('cad:execute-occ-brep-operation', {
              operation: 'booleanCut',
              solidA: boxA.solid.id,
              solidB: cylB.solid.id
            })
          ).success,
          true
        );
        assert.strictEqual(
          (
            await callIpc('cad:execute-occ-brep-operation', {
              operation: 'booleanFuse',
              solidA: boxA.solid.id,
              solidB: sphC.solid.id
            })
          ).success,
          true
        );
        assert.strictEqual(
          (
            await callIpc('cad:execute-occ-brep-operation', {
              operation: 'booleanCommon',
              solidA: boxA.solid.id,
              solidB: coneD.solid.id
            })
          ).success,
          true
        );
        assert.strictEqual(
          (
            await callIpc('cad:execute-occ-brep-operation', {
              operation: 'makeFillet',
              solid: boxA.solid.id,
              radius: 1.0
            })
          ).success,
          true
        );
        assert.strictEqual(
          (
            await callIpc('cad:execute-occ-brep-operation', {
              operation: 'makeChamfer',
              solid: boxA.solid.id,
              distance: 1.0
            })
          ).success,
          true
        );
        for (const badOcc of [
          { operation: 'makeBox', params: {} },
          { operation: 'makeCylinder', params: {} },
          { operation: 'makeSphere', params: {} },
          { operation: 'makeCone', params: {} },
          { operation: 'booleanCut' },
          { operation: 'booleanFuse' },
          { operation: 'booleanCommon' },
          { operation: 'makeFillet' },
          { operation: 'makeChamfer' }
        ]) {
          await assert.rejects(() => callIpc('cad:execute-occ-brep-operation', badOcc));
        }

        // Plant IPC: CAESAR nozzle/spring/unknown-pipe
        assert.strictEqual(
          (
            await callIpc('plant:run-caesar-stress-analysis', {
              analysisType: 'nozzle',
              Fx: 500,
              Fy: 200,
              Fz: 100,
              Mx: 50,
              My: 20,
              Mz: 10
            })
          ).success,
          true
        );
        assert.strictEqual(
          (
            await callIpc('plant:run-caesar-stress-analysis', {
              analysisType: 'spring',
              operatingLoad_N: 12000,
              verticalTravel_mm: 20
            })
          ).success,
          true
        );
        assert.strictEqual(
          (await callIpc('plant:run-caesar-stress-analysis', { nps: '999', schedule: 'XXS', Do_m: 0.2, wt_m: 0.01 }))
            .success,
          true
        );

        // Controls IPC: validateBlockDiagramGraph bad inputs & FMI jacobi/adaptive=false
        for (const badGraph of [
          'not-object',
          { blocks: [], connections: [], extra: 1 },
          { blocks: [], connections: [] },
          { blocks: [{ id: 'b1', type: 'gain', params: { k: 1 } }], connections: 'bad' },
          { blocks: [{ id: '', type: 'gain', params: { k: 1 } }], connections: [] },
          { blocks: [{ id: 'b1', type: 'gain', params: { k: 1 }, extra: 1 }], connections: [] },
          { blocks: [{ id: 'b1', type: 'gain', params: { k: 1 }, x: NaN }], connections: [] },
          { blocks: [{ id: 'b1', type: 'gain', params: 'bad' }], connections: [] },
          { blocks: [{ id: 'b1', type: 'gain', params: { k: 1, bogus: 2 } }], connections: [] },
          { blocks: [{ id: 'b1', type: 'gain', params: { k: NaN } }], connections: [] }
        ]) {
          await assert.rejects(() =>
            callIpc('omni:simulate-block-diagram', {
              graphData: badGraph,
              tEnd: 1,
              dt: 0.01,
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
            })
          );
        }
        assert.strictEqual(
          (
            await callIpc('omni:run-fmi-cosimulation', {
              fmus: [
                {
                  instanceName: 'p1',
                  variables: [
                    { name: 'u', vr: 0, causality: 'input', initial: 0 },
                    { name: 'y', vr: 1, causality: 'output', initial: 1 }
                  ],
                  gain: 0.9
                },
                'c2'
              ],
              connections: [{ sourceSlave: 'p1', sourceVr: 1, targetSlave: 'c2', targetVr: 0 }],
              scheme: 'jacobi',
              adaptiveStep: false,
              stopTime: 0.04,
              stepSize: 0.01
            })
          ).success,
          true
        );

        // System IPC: AI train/predict/gradient validation error branches
        const baseDataset = { inputs: [[0.1, 0.2]], outputs: [[0.5]] };
        for (const badTrain of [
          { dataset: 'bad' },
          { dataset: { inputs: [[0.1], [0.2, 0.3]], outputs: [[1], [2]] } },
          { dataset: { inputs: [[0.1], [0.2]], outputs: [[1], [2, 3]] } },
          { dataset: baseDataset, config: [] },
          { dataset: baseDataset, config: { hiddenUnits: [] } },
          { dataset: baseDataset, config: { hiddenUnits: [0] } },
          { dataset: baseDataset, config: { epochs: 0 } },
          { dataset: baseDataset, config: { batchSize: 0 } },
          { dataset: baseDataset, config: { learningRate: -1 } },
          { dataset: baseDataset, config: { momentum: 1.0 } },
          { dataset: baseDataset, config: { seed: 1.5 } },
          { dataset: baseDataset, config: { activation: 'bad_act' } },
          { dataset: baseDataset, config: { outputActivation: 'bad_out' } },
          { dataset: baseDataset, config: { loss: 'bad_loss' } }
        ]) {
          const r = await callIpc('omni:ai-train-surrogate', badTrain).catch(() => ({ success: false }));
          assert.strictEqual(r.success, false);
        }
        for (const badPred of [
          { model: 'bad', x: [[1]] },
          { model: { layers: [] }, x: [[1]] },
          { model: { layers: [{ fanIn: 1, fanOut: 1, activation: 'relu', W: 'bad', b: [0] }] }, x: [[1]] }
        ]) {
          const r = await callIpc('omni:ai-predict-surrogate', badPred).catch(() => ({ success: false }));
          assert.strictEqual(r.success, false);
        }

        // DockingManager toggle/isPanelOpen/getActivePanels/tearOffPanel/restoreLayout
        const prevBroadcastChannel = global.BroadcastChannel;
        const sentSyncMsgs = [];
        global.BroadcastChannel = class MockBroadcastChannel {
          constructor() {
            this.onmessage = null;
          }
          unref() {}
          postMessage(msg) {
            sentSyncMsgs.push(msg);
          }
          close() {}
        };
        const dmRoot = doc.createElement('div');
        bodyEl.appendChild(dmRoot);
        const dm = new global.window.DockingManager();
        const dmPanelEl = doc.createElement('div');
        dm.registerPanel('p-dock', dmPanelEl, { title: 'Dock Panel', preferredSlot: 'right' });
        assert.strictEqual(dm.isPanelOpen('p-dock'), false);
        assert.strictEqual(dm.togglePanel('p-dock'), true);
        assert.strictEqual(dm.isPanelOpen('p-dock'), true);
        assert.strictEqual(dm.getActivePanels().length, 1);
        assert.strictEqual(dm.togglePanel('missing'), false);
        const prevOpen = global.window.open;
        global.window.open = () => ({ closed: false, focus: () => {}, close: () => {} });
        assert.strictEqual(dm.tearOffPanel('p-dock'), true);
        assert.strictEqual(dm.tearOffPanel('p-dock'), true);
        dm._syncChannel?.onmessage?.({ data: { type: 'panel-request-sync', panelId: 'p-dock' } });
        dm._syncChannel?.onmessage?.({ data: { type: 'panel-dock-back', panelId: 'p-dock' } });
        doc.dispatchEvent(new global.CustomEvent('omni:theme-change', { detail: { theme: 'dark' } }));
        assert.ok(sentSyncMsgs.length >= 2);
        dm._syncChannel?.close?.();
        global.window.open = prevOpen;
        global.BroadcastChannel = prevBroadcastChannel;
        dmRoot.remove();

        // DiagnosticsConsoleView error/unhandledrejection listeners + missing API placeholders
        const diagRoot = doc.createElement('div');
        bodyEl.appendChild(diagRoot);
        assert.strictEqual(global.OmniDiagnosticsConsoleView.mount(doc, diagRoot, null).success, true);
        global.window.dispatchEvent(new global.CustomEvent('error', { detail: { message: 'boom' } }));
        global.window.dispatchEvent(new global.CustomEvent('unhandledrejection', { detail: { reason: 'rej' } }));
        diagRoot.remove();
      }
    );

    await check(
      'StenographerSupervisor, InteractiveCadToFea Sanitizers, LNG Engine, OmniArchive & StepTranslator',
      async () => {
        // 1. StenographerSupervisor lifecycle & error gates
        const { StenographerSupervisor } = require('../src/main/stenographer_supervisor');
        const { ToolDefinition, ToolApprovalClass } = require('../src/core/contracts/ToolDefinition');
        const { ApprovalDecision } = require('../src/core/contracts/ApprovalRecord');
        const { defaultEngineRegistry } = require('../src/core/contracts/engine_registry');
        const sup = new StenographerSupervisor({ engineRegistry: defaultEngineRegistry });

        assert.throws(() => sup.registerTool({}), Error);
        assert.throws(
          () =>
            sup.registerTool(
              new ToolDefinition({
                name: 'bad_ro',
                approvalClass: ToolApprovalClass.READ_ONLY,
                modifiesState: true
              })
            ),
          Error
        );
        sup.registerTool(
          new ToolDefinition({
            name: 'custom_ro',
            description: 'Read-only check',
            approvalClass: ToolApprovalClass.READ_ONLY,
            modifiesState: false
          })
        );
        sup.registerTool(
          new ToolDefinition({
            name: 'custom_write',
            description: 'Write guarded check',
            approvalClass: ToolApprovalClass.MUTATION_PREVIEW,
            modifiesState: true
          })
        );

        for (const badProp of [
          null,
          {},
          { toolName: 'unregistered', originatingProjectRevision: 1 },
          { toolName: 'custom_ro', approvalClass: ToolApprovalClass.MUTATION_PREVIEW, originatingProjectRevision: 1 },
          { toolName: 'custom_ro', originatingProjectRevision: 0 }
        ]) {
          assert.throws(() => sup.proposeToolCall(badProp));
        }
        const pRo = sup.proposeToolCall({
          toolName: 'custom_ro',
          originatingProjectRevision: 1,
          idempotencyKey: 'k-ro'
        });
        assert.throws(() =>
          sup.proposeToolCall({ toolName: 'custom_ro', originatingProjectRevision: 1, idempotencyKey: 'k-ro' })
        );
        const execRo = await sup.executeApprovedTool(pRo.id, async () => ({ ok: true }));
        assert.strictEqual(execRo.result.ok, true);

        const pWr1 = sup.proposeToolCall({ toolName: 'custom_write', originatingProjectRevision: 1 });
        await assert.rejects(() => sup.executeTool(pWr1.id));
        sup.evaluateProposal({ proposalId: pWr1.id, decision: ApprovalDecision.REJECTED, reason: 'nope' });
        await assert.rejects(() => sup.executeTool(pWr1.id));

        const pWr2 = sup.proposeToolCall({ toolName: 'custom_write', originatingProjectRevision: 1 });
        sup.evaluateProposal(pWr2.id, true, 'lead', 'lgtm');
        await assert.rejects(() =>
          sup.executeTool(pWr2.id, async () => {
            throw new Error('exec boom');
          })
        );
        assert.throws(() => sup.evaluateProposal('missing', true));

        sup.processQuery({ prompt: 'list available tools', projectRevision: 1 });
        sup.processQuery({ prompt: 'verify audit ledger', projectRevision: 1 });
        sup.processQuery({ prompt: 'project status', projectRevision: 1 });
        sup.processQuery('run thermal fea study');
        assert.strictEqual(sup.verifyLedgerIntegrity().valid, true);
        sup.ledger[0].payload.tampered = true;
        assert.strictEqual(sup.verifyLedgerIntegrity().valid, false);

        // 2. InteractiveCadToFea all sanitizer failure branches
        const icf = require('../src/core/cae/interactive_cad_to_fea');
        for (const badSpec of [
          {},
          { bounds: { min: [0, 0, 0], max: [0, 1, 1] } },
          { bounds: { min: [0, 0, 0], max: [1, 1, 1] }, divisions: [1, 2, 2] },
          { bounds: { min: [0, 0, 0], max: [1, 1, 1] }, divisions: [8, 8, 8] },
          { bounds: { min: [0, 0, 0], max: [1, 1, 1] }, divisions: [2, 2, 2], material: { E: -1 } },
          { bounds: { min: [0, 0, 0], max: [1, 1, 1] }, divisions: [2, 2, 2], boundaryConditions: null },
          { bounds: { min: [0, 0, 0], max: [1, 1, 1] }, divisions: [2, 2, 2], boundaryConditions: [{ kind: 'bad' }] },
          {
            bounds: { min: [0, 0, 0], max: [1, 1, 1] },
            divisions: [2, 2, 2],
            boundaryConditions: [{ kind: 'fixed_support' }]
          },
          {
            bounds: { min: [0, 0, 0], max: [1, 1, 1] },
            divisions: [2, 2, 2],
            boundaryConditions: [{ kind: 'fixed_support', planeNormal: [0, 0, 0] }]
          },
          {
            bounds: { min: [0, 0, 0], max: [1, 1, 1] },
            divisions: [2, 2, 2],
            boundaryConditions: [{ kind: 'fixed_support', planeNormal: [0, 0, 1], planeOffset: NaN }]
          },
          {
            bounds: { min: [0, 0, 0], max: [1, 1, 1] },
            divisions: [2, 2, 2],
            boundaryConditions: [{ kind: 'fixed_support', planeNormal: [0, 0, 1], planeOffset: 0, bbox: null }]
          },
          {
            bounds: { min: [0, 0, 0], max: [1, 1, 1] },
            divisions: [2, 2, 2],
            boundaryConditions: [
              {
                kind: 'pressure_load',
                planeNormal: [0, 0, 1],
                planeOffset: 1,
                bbox: { min: [0, 0, 1], max: [1, 1, 1] },
                magnitude: -1
              }
            ]
          },
          {
            bounds: { min: [0, 0, 0], max: [1, 1, 1] },
            divisions: [2, 2, 2],
            boundaryConditions: [
              {
                kind: 'pressure_load',
                planeNormal: [0, 0, 1],
                planeOffset: 1,
                bbox: { min: [0, 0, 1], max: [1, 1, 1] },
                magnitude: 100,
                faceArea: 0
              }
            ]
          },
          {
            bounds: { min: [0, 0, 0], max: [1, 1, 1] },
            divisions: [2, 2, 2],
            boundaryConditions: [
              {
                kind: 'fixed_support',
                planeNormal: [0, 0, 1],
                planeOffset: 99,
                bbox: { min: [0, 0, 99], max: [1, 1, 99] }
              }
            ]
          }
        ]) {
          assert.strictEqual(icf.solveInteractiveCadFea(badSpec).success, false);
        }
        assert.strictEqual(icf.extractDeformedSurfaceMesh(null).success, false);

        // 3. LNG CCPP resetToBaseline, recalculateWithOverrides, getUnitInventory
        const { LngCcpp33MwEngine } = require('../src/core/plant/lng/lng_ccpp_33mw_engine');
        const lngEng = new LngCcpp33MwEngine();
        assert.strictEqual(lngEng.getUnitInventory().length, 6);
        const upg = lngEng.recalculateWithOverrides({ targetGrossMW: 50, thtDosingMgNm3: 0 });
        assert.strictEqual(upg.balances.plantCapacity.grossElectricalOutputMWe, 50);
        lngEng.resetToBaseline();
        assert.strictEqual(lngEng.designBasis.project.grossElectricalOutputMWe, 33.0);

        // 4. OmniArchiveV2 loadFromFileStreaming & StepTranslator exportTrimmedSurfaces / parseSTEP
        const { OmniArchiveV2 } = require('../src/core/storage/omni_archive');
        const archDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-arch18-'));
        tempDirs.push(archDir);
        const archFile = path.join(archDir, 'stream_test.omni');
        const arch = new OmniArchiveV2({ name: 'StreamTest' });
        const ref = arch.addBlob(Buffer.from('binary-mesh-payload'));
        await arch.saveToFileStreaming(archFile);
        const streamed = OmniArchiveV2.loadFromFileStreaming(archFile);
        assert.strictEqual(streamed.getBlob(ref.hash).toString(), 'binary-mesh-payload');

        const { StepTranslator } = require('../src/core/cad/step_translator');
        const { TrimmedNurbsSurface } = require('../src/core/cad/nurbs_trimmed_ssi');
        const trimmedSurf = new TrimmedNurbsSurface({});
        const stepTrimmed = StepTranslator.exportTrimmedSurfaces([trimmedSurf], 'TrimTest');
        assert.ok(stepTrimmed.includes('ISO-10303-21'));
        const parsedStep = StepTranslator.parseSTEP(stepTrimmed);
        assert.ok(parsedStep && typeof parsedStep === 'object');
      }
    );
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

    // Restore IPC channel registry cleanly
    defineHandlerMod.channelRegistry.clear();
    for (const [ch, entry] of prevRegistryEntries.entries()) {
      defineHandlerMod.channelRegistry.set(ch, entry);
    }

    // Restore globals
    for (const key of savedKeys) {
      if (hadGlobal[key]) global[key] = savedGlobals[key];
      else delete global[key];
    }
  }

  console.log(`\nApp & IPC Coverage Suite: ${passed}/${total} checks passed.`);
  return { total, passed, failed };
}

if (require.main === module) {
  runAppAndIpcCoverageTests()
    .then(({ failed }) => {
      if (failed > 0) process.exit(1);
    })
    .catch((err) => {
      console.error('Fatal suite error:', err);
      process.exit(1);
    });
}

module.exports = { runAppAndIpcCoverageTests };
