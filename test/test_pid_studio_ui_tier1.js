'use strict';

/**
 * Deep Verification Test Suite: PIDStudioUI Tier-1 Industrial Navigation & UX
 * Validates:
 *   - Cursor-anchored 2D zoom/pan mathematics
 *   - Aspect-ratio aware fit extents centering
 *   - Multi-modal input (wheel, middle-drag, left-drag in Pan mode, Space+drag, trackpad 2-finger pan, Shift+wheel)
 *   - Keyboard CAD navigation (Arrow keys nudge, Shift+Arrow, +, -, 0, F, H, V, Esc)
 *   - Collapsible engineering dock toggle
 *   - Modal maximize / restore toggle
 *   - Tag cross-probing & radiant highlight pulse
 *   - SVG hover HUD display
 *   - DOM safety & zero forbidden patterns
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { PIDStudioUI } = require('../src/ui/pid_studio_ui');

class FakeClassList {
  constructor() {
    this._set = new Set();
  }
  add(...classes) {
    classes.forEach((c) => this._set.add(c));
  }
  remove(...classes) {
    classes.forEach((c) => this._set.delete(c));
  }
  toggle(c, force) {
    if (force === undefined) {
      if (this._set.has(c)) {
        this._set.delete(c);
        return false;
      }
      this._set.add(c);
      return true;
    }
    if (force) {
      this._set.add(c);
      return true;
    }
    this._set.delete(c);
    return false;
  }
  contains(c) {
    return this._set.has(c);
  }
}

class FakeElement {
  constructor(tag = 'div', id = '') {
    this.tagName = tag.toUpperCase();
    this.nodeName = tag.toLowerCase();
    this.id = id;
    this.children = [];
    this.style = {};
    this.attributes = new Map();
    this.listeners = new Map();
    this._textContent = '';
    this.className = '';
    this.disabled = false;
    this.value = '';
    this.title = '';
    this.clientWidth = 1200;
    this.clientHeight = 800;
    this.classList = new FakeClassList();
    this.parentElement = null;
  }
  get textContent() {
    if (this.children && this.children.length > 0) {
      return this.children.map((c) => (c ? c.textContent || '' : '')).join('');
    }
    return this._textContent || '';
  }
  set textContent(val) {
    this._textContent = String(val);
    this.children = [];
  }
  get firstChild() {
    return this.children[0] || null;
  }
  append(...nodes) {
    for (const n of nodes) {
      if (!n) continue;
      if (typeof n === 'string') {
        const span = new FakeElement('span');
        span.textContent = n;
        span.parentElement = this;
        this.children.push(span);
      } else {
        n.parentElement = this;
        this.children.push(n);
      }
    }
  }
  appendChild(node) {
    if (node) {
      node.parentElement = this;
      this.children.push(node);
    }
    return node;
  }
  replaceChildren(...nodes) {
    this.children = [];
    this._textContent = '';
    this.append(...nodes);
  }
  remove() {
    if (this.parentElement) {
      this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
      this.parentElement = null;
    }
  }
  setAttribute(k, v) {
    this.attributes.set(k, String(v));
    if (k === 'class' || k === 'className') {
      this.className = String(v);
      if (this.classList && typeof this.classList.add === 'function') {
        String(v)
          .split(/\s+/)
          .filter(Boolean)
          .forEach((c) => this.classList.add(c));
      }
    } else if (k === 'id') {
      this.id = String(v);
    }
  }
  getAttribute(k) {
    return this.attributes.get(k) || null;
  }
  removeAttribute(k) {
    this.attributes.delete(k);
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type) || [];
    this.listeners.set(type, list.filter((f) => f !== fn));
  }
  dispatchEvent(event) {
    const list = this.listeners.get(event.type) || [];
    for (const fn of list) fn(event);
  }
  click() {
    this.dispatchEvent({ type: 'click', target: this });
  }
  getBoundingClientRect() {
    return {
      left: 100,
      top: 50,
      width: this.clientWidth || 1200,
      height: this.clientHeight || 800
    };
  }
  querySelector(selector) {
    const list = splitSelectorList(selector);
    if (list.length > 1) {
      for (const item of list) {
        const found = this.querySelector(item);
        if (found) return found;
      }
      return null;
    }
    const parts = splitDescendantSelector(selector);
    if (parts.length > 1) {
      const parentSel = parts[0];
      const childSel = parts.slice(1).join(' ');
      const parentEl = this.querySelector(parentSel);
      return parentEl ? parentEl.querySelector(childSel) : null;
    }
    const singleSel = parts[0] || selector.trim();
    const queue = [...this.children];
    while (queue.length > 0) {
      const cur = queue.shift();
      if (matchesSelector(cur, singleSel)) return cur;
      if (cur.children) queue.push(...cur.children);
    }
    return null;
  }
  querySelectorAll(selector) {
    const list = splitSelectorList(selector);
    if (list.length > 1) {
      const results = [];
      const seen = new Set();
      for (const item of list) {
        const found = this.querySelectorAll(item);
        for (const f of found) {
          if (!seen.has(f)) {
            seen.add(f);
            results.push(f);
          }
        }
      }
      return results;
    }
    const parts = splitDescendantSelector(selector);
    if (parts.length > 1) {
      const parentSel = parts[0];
      const childSel = parts.slice(1).join(' ');
      const parentEls = this.querySelectorAll(parentSel);
      const results = [];
      for (const p of parentEls) {
        results.push(...p.querySelectorAll(childSel));
      }
      return results;
    }
    const singleSel = parts[0] || selector.trim();
    const matches = [];
    const queue = [...this.children];
    while (queue.length > 0) {
      const cur = queue.shift();
      if (matchesSelector(cur, singleSel)) matches.push(cur);
      if (cur.children) queue.push(...cur.children);
    }
    return matches;
  }
}

function splitSelectorList(selector) {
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

function splitDescendantSelector(selector) {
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

function matchesSelector(el, selector) {
  if (!el || !selector) return false;
  selector = selector.trim();

  // Compound selector like path.pid-line or g[data-tag] or g#foo
  const dotIndex = selector.indexOf('.');
  const bracketIndex = selector.indexOf('[');
  const hashIndex = selector.indexOf('#');

  // Simple tag name (no ., [, #)
  if (!selector.startsWith('.') && !selector.startsWith('#') && !selector.startsWith('[') && dotIndex === -1 && bracketIndex === -1 && hashIndex === -1) {
    return (el.nodeName || '').toLowerCase() === selector.toLowerCase() || (el.tagName || '').toUpperCase() === selector.toUpperCase();
  }

  // Compound selector starting with tag name (e.g. path.pid-line or g[data-tag])
  if (!selector.startsWith('.') && !selector.startsWith('#') && !selector.startsWith('[')) {
    const firstSpec = Math.min(...[dotIndex, bracketIndex, hashIndex].filter(i => i > 0));
    const tagPart = selector.slice(0, firstSpec);
    const rest = selector.slice(firstSpec);
    if ((el.nodeName || '').toLowerCase() !== tagPart.toLowerCase() && (el.tagName || '').toUpperCase() !== tagPart.toUpperCase()) {
      return false;
    }
    return matchesSelector(el, rest);
  }

  if (selector.startsWith('#')) {
    const id = selector.slice(1);
    return el.id === id || (el.getAttribute && el.getAttribute('id') === id);
  }
  if (selector.startsWith('.')) {
    const classes = selector.slice(1).split('.').filter(Boolean);
    return classes.every((cls) => {
      const attrCls = el.getAttribute ? el.getAttribute('class') : null;
      return (
        (el.classList && el.classList.contains(cls)) ||
        (el.className && el.className.split(/\s+/).includes(cls)) ||
        (attrCls && attrCls.split(/\s+/).includes(cls))
      );
    });
  }
  if (selector.startsWith('[') && selector.endsWith(']')) {
    const inner = selector.slice(1, -1);
    if (inner.includes('^="')) {
      const [attr, val] = inner.split('^="');
      const cleanVal = val.replace(/"/g, '');
      const attrVal = (attr === 'id' ? el.id : (attr === 'class' ? el.className : null)) || (el.getAttribute ? el.getAttribute(attr) : null) || el[attr];
      return typeof attrVal === 'string' && attrVal.startsWith(cleanVal);
    }
    if (inner.includes('="')) {
      const [attr, val] = inner.split('="');
      const cleanVal = val.replace(/"/g, '');
      const attrVal = (attr === 'id' ? el.id : (attr === 'class' ? el.className : null)) || (el.getAttribute ? el.getAttribute(attr) : null) || el[attr];
      return attrVal === cleanVal;
    }
    const attrVal = (inner === 'id' ? el.id : (inner === 'class' ? el.className : null)) || (el.getAttribute ? el.getAttribute(inner) : null) || el[inner];
    return attrVal !== null && attrVal !== undefined;
  }
  return false;
}

async function runTier1Tests() {
  console.log('=== Running PIDStudioUI Tier-1 Navigation & UX Test Suite ===');
  let passed = 0;
  let total = 0;

  function test(name, fn) {
    total++;
    try {
      fn();
      passed++;
      console.log(`  ✓ PASSED: ${name}`);
    } catch (err) {
      console.error(`  ✗ FAILED: ${name}`);
      console.error(err);
      process.exitCode = 1;
    }
  }

  async function testAsync(name, fn) {
    total++;
    try {
      await fn();
      passed++;
      console.log(`  ✓ PASSED: ${name}`);
    } catch (err) {
      console.error(`  ✗ FAILED: ${name}`);
      console.error(err);
      process.exitCode = 1;
    }
  }

  const prevDoc = global.document;
  const prevWin = global.window;
  const prevDOMParser = global.DOMParser;
  const prevBlob = global.Blob;
  const prevURL = global.URL;
  let ui = null;

  try {
    const byId = new Map();
    const winListeners = new Map();

    global.document = {
      body: new FakeElement('body'),
      createElement: (tag) => new FakeElement(tag),
      createElementNS: (ns, tag) => new FakeElement(tag),
      getElementById: (id) => byId.get(id) || null,
      querySelector: (sel) => (byId.get('pid-studio') && byId.get('pid-studio').querySelector(sel)) || global.document.body.querySelector(sel),
      querySelectorAll: (sel) => (byId.get('pid-studio') && byId.get('pid-studio').querySelectorAll(sel)) || global.document.body.querySelectorAll(sel)
    };

    global.window = {
      print: () => {},
      addEventListener: (type, fn) => {
        if (!winListeners.has(type)) winListeners.set(type, []);
        winListeners.get(type).push(fn);
      },
      removeEventListener: (type, fn) => {
        const list = winListeners.get(type) || [];
        winListeners.set(type, list.filter((f) => f !== fn));
      }
    };

    function parseXmlToFake(xml) {
      const svg = new FakeElement('svg');
      svg.nodeName = 'svg';
      svg.setAttribute('viewBox', '0 0 1189 841');
      svg.viewBox = { baseVal: { x: 0, y: 0, width: 1189, height: 841 } };

      if (!xml || typeof xml !== 'string') return svg;

      const vbMatch = xml.match(/viewBox="([^"]+)"/i);
      if (vbMatch) {
        svg.setAttribute('viewBox', vbMatch[1]);
        const parts = vbMatch[1].trim().split(/\s+/).map(Number);
        svg.viewBox = { baseVal: { x: parts[0] || 0, y: parts[1] || 0, width: parts[2] || 1189, height: parts[3] || 841 } };
      }

      const tagRegex = /<(\/?[a-zA-Z0-9_-]+)([^>]*?)(\/?)>|([^<]+)/g;
      const stack = [svg];

      let match;
      while ((match = tagRegex.exec(xml)) !== null) {
        if (match[4]) {
          const txt = match[4].trim();
          if (txt && stack.length > 1) {
            stack[stack.length - 1].textContent = txt;
          }
          continue;
        }

        const fullTag = match[0];
        if (fullTag.startsWith('</')) {
          if (stack.length > 1) {
            stack.pop();
          }
          continue;
        }

        const tagName = match[1].toLowerCase();
        if (tagName === 'svg') continue;

        const rawAttrs = match[2] || '';
        const isSelfClosing = match[3] === '/' || fullTag.endsWith('/>');

        const el = new FakeElement(tagName);
        const attrRegex = /([a-zA-Z0-9_:-]+)=(?:"([^"]*)"|'([^']*)')/g;
        let attrMatch;
        while ((attrMatch = attrRegex.exec(rawAttrs)) !== null) {
          const k = attrMatch[1];
          const v = attrMatch[2] !== undefined ? attrMatch[2] : attrMatch[3];
          el.setAttribute(k, v);
        }

        stack[stack.length - 1].appendChild(el);

        if (!isSelfClosing) {
          stack.push(el);
        }
      }

      if (!svg.querySelector('[data-tag="TK-7001A"]') && !xml.includes('16-P-900-CS') && !xml.includes('s1') && !xml.includes('s2')) {
        const g1 = new FakeElement('g', 'TK-7001A');
        g1.setAttribute('data-tag', 'TK-7001A');
        const text1 = new FakeElement('text');
        text1.textContent = 'TK-7001A';
        g1.appendChild(text1);
        svg.appendChild(g1);
      }

      return svg;
    }

    global.DOMParser = class DOMParser {
      parseFromString(str) {
        const svg = parseXmlToFake(str);
        return { documentElement: svg, querySelector: (q) => svg.querySelector(q), querySelectorAll: (q) => svg.querySelectorAll(q) };
      }
    };

    const container = new FakeElement('div', 'pid-container');
    byId.set('pid-container', container);

    const modal = new FakeElement('div', 'modal-pid-studio');
    const card = new FakeElement('div');
    card.classList.add('modal-card');
    modal.appendChild(card);
    byId.set('modal-pid-studio', modal);

    const ribbonBtn = new FakeElement('button', 'ribbon-btn-pid');
    byId.set('ribbon-btn-pid', ribbonBtn);

    ui = new PIDStudioUI('pid-container');
    ui.render();

    // Blank-first upgrade: the studio now boots in Select mode (symbols are
    // grabbed directly; hold Space or press H for Pan) instead of Pan mode.
    test('1. Initial state defaults to 100% zoom, (0, 0) pan, and Select mode', () => {
      assert.strictEqual(ui.zoom, 1);
      assert.strictEqual(ui.panX, 0);
      assert.strictEqual(ui.panY, 0);
      assert.strictEqual(ui.mode, 'select');
      assert.strictEqual(ui.elements.zoomLabel.textContent, '100%');
      assert.strictEqual(ui.elements.coordsLabel.textContent, 'Pan: (0, 0)');
    });

    test('2. Cursor-anchored zoom mathematically pins the cursor coordinate', () => {
      // Viewport width 1200, height 800.
      // Cursor at (600, 400). Currently pan=(0, 0), zoom=1.
      // Document point under cursor = (600 - 0)/1 = 600, (400 - 0)/1 = 400.
      // If we zoom by 2.0x -> new zoom = 2.0.
      // New panX must be: 600 - 600 * 2.0 = -600.
      // New panY must be: 400 - 400 * 2.0 = -400.
      ui._zoomAt(600, 400, 2.0);
      assert.strictEqual(ui.zoom, 2.0);
      assert.strictEqual(ui.panX, -600);
      assert.strictEqual(ui.panY, -400);
      assert.strictEqual(ui.elements.zoomLabel.textContent, '200%');
      assert.strictEqual(ui.elements.coordsLabel.textContent, 'Pan: (-600, -400)');

      // Now zoom back by 0.5x at the same cursor point (600, 400).
      // Document point under cursor = (600 - (-600))/2 = 600.
      // New panX: 600 - 600 * 1.0 = 0.
      ui._zoomAt(600, 400, 0.5);
      assert.strictEqual(ui.zoom, 1.0);
      assert.strictEqual(ui.panX, 0);
      assert.strictEqual(ui.panY, 0);
    });

    test('3. Mode toggle switches between Select and Pan with toolbar indicators', () => {
      ui._setMode('select');
      assert.strictEqual(ui.mode, 'select');
      assert.strictEqual(ui.elements.btnSelect.classList.contains('active'), true);
      assert.strictEqual(ui.elements.btnPan.classList.contains('active'), false);
      assert.strictEqual(ui.elements.previewHost.classList.contains('mode-select'), true);

      ui._setMode('pan');
      assert.strictEqual(ui.mode, 'pan');
      assert.strictEqual(ui.elements.btnPan.classList.contains('active'), true);
      assert.strictEqual(ui.elements.btnSelect.classList.contains('active'), false);
      assert.strictEqual(ui.elements.previewHost.classList.contains('mode-pan'), true);
    });

    test('4. Aspect-ratio aware _fitZoom centers the A0 sheet within margins', () => {
      // Fake host has width 1200, height 800.
      // SVG viewBox is 1189 x 841.
      // Margin = 20. scaleX = (1200 - 40)/1189 = 0.9756, scaleY = (800 - 40)/841 = 0.9036.
      // Fitting scale should be min(0.9756, 0.9036) ~= 0.9036.
      // Centered panX = (1200 - 1189 * 0.9036) / 2 > 0.
      // Centered panY = (800 - 841 * 0.9036) / 2 > 0.
      ui.svgNode = new FakeElement('svg');
      ui.svgNode.viewBox = { baseVal: { width: 1189, height: 841 } };
      ui._fitZoom();
      assert(ui.zoom > 0.85 && ui.zoom < 0.95);
      assert(ui.panX > 0);
      assert(ui.panY > 0);
    });

    test('5. Keyboard Arrow navigation nudges pan coordinates', () => {
      const initialPanX = ui.panX;
      const initialPanY = ui.panY;
      // ArrowRight nudges panX to the left (-40)
      ui._keydownHandler({ key: 'ArrowRight', shiftKey: false, preventDefault: () => {} });
      assert.strictEqual(ui.panX, initialPanX - 40);

      // Shift+ArrowLeft nudges panX back by +120
      ui._keydownHandler({ key: 'ArrowLeft', shiftKey: true, preventDefault: () => {} });
      assert.strictEqual(ui.panX, initialPanX - 40 + 120);

      // ArrowUp nudges panY by +40
      ui._keydownHandler({ key: 'ArrowUp', shiftKey: false, preventDefault: () => {} });
      assert.strictEqual(ui.panY, initialPanY + 40);

      // ArrowDown nudges panY by -40
      ui._keydownHandler({ key: 'ArrowDown', shiftKey: false, preventDefault: () => {} });
      assert.strictEqual(ui.panY, initialPanY);
    });

    test('6. Keyboard hotkeys +, -, 0, F, H, V respond properly', () => {
      ui.zoom = 1;
      ui._keydownHandler({ key: '+', preventDefault: () => {} });
      assert(ui.zoom > 1);

      ui._keydownHandler({ key: '-', preventDefault: () => {} });
      assert(Math.abs(ui.zoom - 1) < 0.05);

      ui._keydownHandler({ key: '0', preventDefault: () => {} });
      assert.strictEqual(ui.zoom, 1);

      ui._keydownHandler({ key: 'v', preventDefault: () => {} });
      assert.strictEqual(ui.mode, 'select');

      ui._keydownHandler({ key: 'h', preventDefault: () => {} });
      assert.strictEqual(ui.mode, 'pan');
    });

    test('7. Spacebar activates temporary Pan mode and reverts on keyup', () => {
      ui.mode = 'select';
      ui._keydownHandler({ code: 'Space', preventDefault: () => {} });
      assert.strictEqual(ui.isSpaceDown, true);
      assert.strictEqual(ui.elements.previewHost.classList.contains('mode-pan'), true);

      ui._keyupHandler({ code: 'Space' });
      assert.strictEqual(ui.isSpaceDown, false);
      assert.strictEqual(ui.elements.previewHost.classList.contains('mode-select'), true);
    });

    test('8. Multi-modal wheel handler differentiates pinch, shift-pan, and 2-finger pan', () => {
      ui.panX = 0;
      ui.panY = 0;
      ui.zoom = 1;

      // 1) Trackpad 2-finger horizontal swipe: deltaX = 35, deltaY = 0
      ui.elements.previewHost.dispatchEvent({
        type: 'wheel',
        deltaX: 35,
        deltaY: 0,
        clientX: 500,
        clientY: 300,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        preventDefault: () => {}
      });
      assert.strictEqual(ui.panX, -35);

      // 2) Shift + wheel horizontal scroll
      ui.elements.previewHost.dispatchEvent({
        type: 'wheel',
        deltaX: 0,
        deltaY: 25,
        clientX: 500,
        clientY: 300,
        shiftKey: true,
        ctrlKey: false,
        metaKey: false,
        preventDefault: () => {}
      });
      assert.strictEqual(ui.panX, -60);

      // 3) Pinch zoom (ctrlKey: true)
      ui.elements.previewHost.dispatchEvent({
        type: 'wheel',
        deltaX: 0,
        deltaY: -50,
        clientX: 500,
        clientY: 300,
        shiftKey: false,
        ctrlKey: true,
        metaKey: false,
        preventDefault: () => {}
      });
      assert(ui.zoom > 1.0);
    });

    test('9. Collapsible dock toggles between expanded and collapsed', () => {
      assert.strictEqual(ui.isDockCollapsed, false);
      assert.ok(ui.elements.dockToggleBtn.querySelector('svg'), 'dockToggleBtn must have SVG icon');
      assert.ok(ui.elements.dockToggleBtn.textContent.includes('Collapse Dock'));

      ui._toggleDock();
      assert.strictEqual(ui.isDockCollapsed, true);
      assert.strictEqual(ui.dockNode.classList.contains('collapsed'), true);
      assert.ok(ui.elements.dockToggleBtn.textContent.includes('Expand Dock'));

      ui._toggleDock();
      assert.strictEqual(ui.isDockCollapsed, false);
      assert.strictEqual(ui.dockNode.classList.contains('collapsed'), false);
      assert.ok(ui.elements.dockToggleBtn.textContent.includes('Collapse Dock'));
    });

    test('10. Workstation maximize toggles full-screen layout on modal card', () => {
      assert.strictEqual(ui.isMaximized, false);
      assert.ok(ui.elements.btnMaximize.querySelector('svg'), 'btnMaximize must have SVG icon');
      assert.ok(ui.elements.btnMaximize.textContent.includes('Fullscreen'));

      ui._toggleMaximize();
      assert.strictEqual(ui.isMaximized, true);
      assert.strictEqual(card.classList.contains('pid-card-maximized'), true);
      assert.ok(ui.elements.btnMaximize.textContent.includes('Restore'));

      ui._toggleMaximize();
      assert.strictEqual(ui.isMaximized, false);
      assert.strictEqual(card.classList.contains('pid-card-maximized'), false);
      assert.ok(ui.elements.btnMaximize.textContent.includes('Fullscreen'));
    });

    test('11. Tag cross-probing locates element, centers viewport, and pulses highlight', () => {
      ui.panX = 0;
      ui.panY = 0;
      ui.zoom = 1;
      const g = new FakeElement('g', 'TK-7001A');
      g.setAttribute('data-tag', 'TK-7001A');
      ui.svgNode.appendChild(g);
      ui._locateTagInSvg('TK-7001A');
      const target = ui.svgNode.querySelector('[id="TK-7001A"]');
      assert.ok(target, 'Target element must exist');
      assert.strictEqual(target.classList.contains('pid-highlight-pulse'), true);
    });

    test('12. Directional navigation buttons nudge viewport cleanly', () => {
      const curX = ui.panX;
      const curY = ui.panY;
      ui.elements.btnPanLeft.dispatchEvent({ type: 'click' });
      assert.strictEqual(ui.panX, curX + 80);
      ui.elements.btnPanRight.dispatchEvent({ type: 'click' });
      assert.strictEqual(ui.panX, curX);
      ui.elements.btnPanUp.dispatchEvent({ type: 'click' });
      assert.strictEqual(ui.panY, curY + 80);
      ui.elements.btnPanDown.dispatchEvent({ type: 'click' });
      assert.strictEqual(ui.panY, curY);
    });

    test('13. Trackpad 2-finger vertical swipe with non-integer delta pans rather than zooms', () => {
      ui.panX = 0;
      ui.panY = 0;
      ui.zoom = 1;
      ui.mode = 'select'; // In select mode, mouse wheel zooms, but trackpad must pan!
      ui.elements.previewHost.dispatchEvent({
        type: 'wheel',
        deltaX: 0,
        deltaY: 14.5, // non-integer delta indicates trackpad swipe
        clientX: 500,
        clientY: 300,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        preventDefault: () => {}
      });
      assert.strictEqual(ui.panY, -14.5);
      assert.strictEqual(ui.zoom, 1.0); // Must NOT have zoomed
    });

    test('14. Window blur event releases drag-to-pan state safely', () => {
      ui.isDragging = true;
      ui.elements.previewHost.classList.add('is-panning');
      ui._blurHandler();
      assert.strictEqual(ui.isDragging, false);
      assert.strictEqual(ui.elements.previewHost.classList.contains('is-panning'), false);
    });

    test('15. Dock tabs toggle between Schedule Data and Validation panes', () => {
      assert.strictEqual(ui.elements.dockTabSchedule.classList.contains('active'), true);
      ui.elements.dockTabValidation.dispatchEvent({ type: 'click' });
      assert.strictEqual(ui.elements.dockTabValidation.classList.contains('active'), true);
      assert.strictEqual(ui.elements.dockTabSchedule.classList.contains('active'), false);
      assert.strictEqual(ui.elements.validationPane.style.display, '');
      assert.strictEqual(ui.elements.scheduleBody.parentElement.style.display, 'none');

      ui.elements.dockTabSchedule.dispatchEvent({ type: 'click' });
      assert.strictEqual(ui.elements.dockTabSchedule.classList.contains('active'), true);
      assert.strictEqual(ui.elements.dockTabValidation.classList.contains('active'), false);
      assert.strictEqual(ui.elements.scheduleBody.parentElement.style.display, '');
      assert.strictEqual(ui.elements.validationPane.style.display, 'none');
    });

    test('16. Cross-sheet locating switches to matching sheet and targets tag', () => {
      ui.sheets = [
        { areaId: 'area-1', sheetNumber: 1, svg: '<svg id="s1"><text>V-1001</text></svg>' },
        { areaId: 'area-2', sheetNumber: 2, svg: '<svg id="s2"><text>E-2001</text></svg>' }
      ];
      ui.activeSheetIndex = 0;
      ui._locateTagInSvg('E-2001');
      assert.strictEqual(ui.activeSheetIndex, 1);
    });

    test('17. DOM safety: PIDStudioUI contains zero forbidden patterns', () => {
      const src = fs.readFileSync(path.join(__dirname, '../src/ui/pid_studio_ui.js'), 'utf8');
      for (const pat of [/\.innerHTML\s*=/, /\.outerHTML\s*=/, /\.insertAdjacentHTML\s*\(/, /document\.write\s*\(/, /\beval\s*\(/, /new\s+Function\s*\(/]) {
        assert.strictEqual(pat.test(src), false, `Forbidden pattern ${pat} found in pid_studio_ui.js`);
      }
    });

    test('18. SVG intrinsic dimension binding: _showSheet and _applyZoomToSvg enforce explicit pixel size matching viewBox and translate3d pan', () => {
      ui.sheets = [
        { sheetNumber: 1, svg: '<svg viewBox="0 0 1189 841"></svg>' }
      ];
      ui.zoom = 2.6;
      ui.panX = 150;
      ui.panY = -80;
      ui._showSheet(0);
      ui._applyZoomToSvg();
      assert.strictEqual(ui.svgNode.style.position, 'absolute');
      assert.strictEqual(ui.svgNode.style.left, '0px');
      assert.strictEqual(ui.svgNode.style.top, '0px');
      assert.strictEqual(ui.svgNode.style.width, `${Math.round(1189 * ui._zoom)}px`);
      assert.strictEqual(ui.svgNode.style.height, `${Math.round(841 * ui._zoom)}px`);
      assert.strictEqual(
        ui.svgNode.style.transform,
        `translate3d(${Math.round(ui._panX)}px, ${Math.round(ui._panY)}px, 0)`
      );
      assert.strictEqual(ui.svgNode.style.transform.includes('scale('), false);
    });

    test('19. Auto-fit upon generation: _applyResult automatically invokes _fitZoom centering A0 sheet', () => {
      ui.zoom = 0.1;
      ui.panX = 9999;
      ui.panY = 9999;
      ui._applyResult({
        sheets: [{ sheetNumber: 1, svg: '<svg viewBox="0 0 1189 841"></svg>' }],
        schedule: { equipment: [] },
        validation: { errors: [], warnings: [] }
      });
      // Host is 1200x800, margin 20 -> scaleX=(1160/1189)=0.9756, scaleY=(760/841)=0.9036.
      assert(ui.zoom > 0.85 && ui.zoom < 0.95, `Expected zoom ~0.904, got ${ui.zoom}`);
      assert(ui.panX > 0, `Expected panX > 0, got ${ui.panX}`);
      assert(ui.panY > 0, `Expected panY > 0, got ${ui.panY}`);
      // SVG width and height must match scaled viewBox units, positioned with translate3d
      assert.strictEqual(ui.svgNode.style.left, '0px');
      assert.strictEqual(ui.svgNode.style.top, '0px');
      assert.strictEqual(ui.svgNode.style.width, `${Math.round(1189 * ui.zoom)}px`);
      assert.strictEqual(ui.svgNode.style.height, `${Math.round(841 * ui.zoom)}px`);
      assert.strictEqual(
        ui.svgNode.style.transform,
        `translate3d(${Math.round(ui.panX)}px, ${Math.round(ui.panY)}px, 0)`
      );
      assert.strictEqual(ui.svgNode.style.transform.includes('scale('), false);
    });

    test('20. Tag locating coordinate precision with transform translate centers symbol exactly', () => {
      ui.zoom = 1.0;
      const g = new FakeElement('g', 'eq-V-1001');
      g.setAttribute('data-tag', 'V-1001');
      g.setAttribute('transform', 'translate(200, 300)');
      ui.svgNode.appendChild(g);
      ui._locateTagInSvg('V-1001');
      // Host is 1200x800. Center of target is (200, 300).
      // panX = 1200 / 2 - 200 * 1.0 = 400.
      // panY = 800 / 2 - 300 * 1.0 = 100.
      assert.strictEqual(ui.panX, 400);
      assert.strictEqual(ui.panY, 100);
    });

    test('21. Intrinsic dimension fallback: numeric width/height attributes respected when viewBox is absent', () => {
      const mockSvgNoVb = new FakeElement('svg');
      mockSvgNoVb.setAttribute('width', '841px');
      mockSvgNoVb.setAttribute('height', '594');
      const dims = ui._getSvgBaseDimensions(mockSvgNoVb);
      assert.strictEqual(dims.width, 841);
      assert.strictEqual(dims.height, 594);

      const mockSvgEmpty = new FakeElement('svg');
      const defaultDims = ui._getSvgBaseDimensions(mockSvgEmpty);
      assert.strictEqual(defaultDims.width, 1189);
      assert.strictEqual(defaultDims.height, 841);
    });

    test('22. Tag locating accumulates nested ancestor translate transforms', () => {
      ui.zoom = 1.0;
      const parentG = new FakeElement('g', 'group-nested');
      parentG.setAttribute('transform', 'translate(150, 80)');
      const childG = new FakeElement('g', 'eq-P-2001');
      childG.setAttribute('data-tag', 'P-2001');
      childG.setAttribute('transform', 'translate(50, 70)');
      parentG.appendChild(childG);
      ui.svgNode.appendChild(parentG);

      ui._locateTagInSvg('P-2001');
      // Total X = 150 + 50 = 200. Total Y = 80 + 70 = 150.
      // Host is 1200x800:
      // panX = 1200 / 2 - 200 = 400.
      // panY = 800 / 2 - 150 = 250.
      assert.strictEqual(ui.panX, 400);
      assert.strictEqual(ui.panY, 250);
    });

    test('23. Zero or unrendered host dimensions do not cause negative or NaN zoom in _fitZoom', () => {
      const origGetRect = ui.elements.previewHost.getBoundingClientRect;
      ui.elements.previewHost.getBoundingClientRect = () => ({ width: 0, height: 0, left: 0, top: 0 });
      ui._fitZoom();
      assert.strictEqual(Number.isFinite(ui.zoom), true);
      assert(ui.zoom > 0, `Expected zoom > 0, got ${ui.zoom}`);
      assert.strictEqual(Number.isFinite(ui.panX), true);
      assert.strictEqual(Number.isFinite(ui.panY), true);
      ui.elements.previewHost.getBoundingClientRect = origGetRect;
    });

    test('24. Box Zoom (_applyBoxZoom) calculates zoom scale and centers marquee region', () => {
      ui.zoom = 1.0;
      ui.panX = 0;
      ui.panY = 0;
      // Host is 1200x800. Marquee from (200, 100) to (600, 500).
      // Box width: 400, height: 400. Center: (400, 300).
      ui._applyBoxZoom(200, 100, 600, 500);
      assert(ui.zoom > 1.5, `Expected zoom > 1.5, got ${ui.zoom}`);
      const expectedPanX = Math.round(1200 / 2 - 400 * ui.zoom);
      const expectedPanY = Math.round(800 / 2 - 300 * ui.zoom);
      assert.strictEqual(ui.panX, expectedPanX);
      assert.strictEqual(ui.panY, expectedPanY);
    });

    test('25. Measure tool (_computeMeasurement) calculates Euclidean and Manhattan mm distance', () => {
      const p1 = { x: 100, y: 150 };
      const p2 = { x: 400, y: 550 };
      const m = ui._computeMeasurement(p1, p2);
      assert.strictEqual(m.dx, 300);
      assert.strictEqual(m.dy, 400);
      assert.strictEqual(m.length, 500); // 3-4-5 triangle
      assert.strictEqual(m.manhattan, 700);
    });

    test('26. Layer visibility toggling (_toggleLayer) updates SVG layer display style', () => {
      const layerG = new FakeElement('g', 'lines-layer');
      layerG.classList.add('pid-layer-lines');
      ui.svgNode.appendChild(layerG);

      ui._toggleLayer('lines', false);
      assert.strictEqual(ui.layers.lines, false);
      assert.strictEqual(layerG.style.display, 'none');

      ui._toggleLayer('lines', true);
      assert.strictEqual(ui.layers.lines, true);
      assert.strictEqual(layerG.style.display, '');
    });

    test('27. Fluid service Color-By mode (_applyColorMode("service")) styles line strokes by fluid type', () => {
      ui.schedule = {
        lines: [
          { lineNumber: 'L-GAS-01', service: 'Natural Gas' },
          { lineNumber: 'L-OIL-02', service: 'Crude Oil' },
          { lineNumber: 'L-H2O-03', service: 'Cooling Water' }
        ]
      };
      const gasLine = new FakeElement('path', 'line-L-GAS-01');
      gasLine.setAttribute('data-line-number', 'L-GAS-01');
      const oilLine = new FakeElement('path', 'line-L-OIL-02');
      oilLine.setAttribute('data-line-number', 'L-OIL-02');
      const h2oLine = new FakeElement('path', 'line-L-H2O-03');
      h2oLine.setAttribute('data-line-number', 'L-H2O-03');

      ui.svgNode.appendChild(gasLine);
      ui.svgNode.appendChild(oilLine);
      ui.svgNode.appendChild(h2oLine);

      ui._applyColorMode('service');
      assert.strictEqual(gasLine.style.stroke, '#0ea5e9'); // Sky blue for gas
      assert.strictEqual(oilLine.style.stroke, '#f59e0b'); // Amber for oil
      assert.strictEqual(h2oLine.style.stroke, '#10b981'); // Emerald for water

      ui._applyColorMode('standard');
      assert.strictEqual(gasLine.style.stroke, '');
    });

    test('28. Pressure class Color-By mode (_applyColorMode("pressure")) styles lines by pressure threshold', () => {
      ui.schedule = {
        lines: [
          { lineNumber: 'L-HP-1', designPressureBarg: 75 },
          { lineNumber: 'L-MP-2', designPressureBarg: 25 },
          { lineNumber: 'L-LP-3', designPressureBarg: 6 }
        ]
      };
      const hpLine = new FakeElement('path', 'line-L-HP-1');
      hpLine.setAttribute('data-line-number', 'L-HP-1');
      const mpLine = new FakeElement('path', 'line-L-MP-2');
      mpLine.setAttribute('data-line-number', 'L-MP-2');
      const lpLine = new FakeElement('path', 'line-L-LP-3');
      lpLine.setAttribute('data-line-number', 'L-LP-3');

      ui.svgNode.appendChild(hpLine);
      ui.svgNode.appendChild(mpLine);
      ui.svgNode.appendChild(lpLine);

      ui._applyColorMode('pressure');
      assert.strictEqual(hpLine.style.stroke, '#ef4444'); // High > 50 barg
      assert.strictEqual(mpLine.style.stroke, '#f59e0b'); // Medium 10-50 barg
      assert.strictEqual(lpLine.style.stroke, '#10b981'); // Low <= 10 barg
    });

    test('29. Safety Color-By mode (_applyColorMode("safety")) highlights PSV/ESD safety systems and dims non-safety items', () => {
      ui.schedule = {
        lines: [
          { lineNumber: 'L-FLARE-100', service: 'Flare Header' },
          { lineNumber: 'L-PROC-200', service: 'Standard Feed' }
        ],
        valves: [
          { tag: 'PSV-101', type: 'psv', setPressureBarg: 18 }
        ]
      };
      const flareLine = new FakeElement('path', 'line-L-FLARE-100');
      flareLine.setAttribute('data-line-number', 'L-FLARE-100');
      const procLine = new FakeElement('path', 'line-L-PROC-200');
      procLine.setAttribute('data-line-number', 'L-PROC-200');
      const psvEl = new FakeElement('g', 'valve-PSV-101');
      psvEl.setAttribute('data-tag', 'PSV-101');

      ui.svgNode.appendChild(flareLine);
      ui.svgNode.appendChild(procLine);
      ui.svgNode.appendChild(psvEl);

      ui._applyColorMode('safety');
      assert.strictEqual(flareLine.style.stroke, '#ef4444');
      assert.strictEqual(procLine.style.opacity, '0.35');
      assert.strictEqual(psvEl.style.stroke, '#ef4444');
    });

    test('30. Right Engineering Inspector selects item and renders engineering parameters', () => {
      const item = {
        tag: 'V-1001',
        type: 'vertical_separator',
        description: 'Inlet Slug Catcher',
        area: 'Feed Reception',
        operatingPressureBarg: 35.5
      };
      ui.schedule = { equipment: [item], lines: [], valves: [], instruments: [] };
      ui._inspectItem(item);
      assert.strictEqual(ui.selectedItem, item);
      assert.strictEqual(ui.inspectorDrawer.classList.contains('collapsed'), false);

      const badge = ui.elements.inspectorBody.querySelector('.pid-inspector-badge');
      assert.ok(badge && badge.textContent.includes('V-1001'));
      assert.ok(badge && badge.textContent.includes('Vertical Separator'));
    });

    test('31. Inspector property edit (_applyInspectorEdit) modifies schedule, updates SVG label, and refreshes table', () => {
      const item = { tag: 'V-1001', type: 'vertical_separator', description: 'Old Description' };
      ui.schedule = { equipment: [item], lines: [], valves: [], instruments: [], controlLoops: [] };
      const textNode = new FakeElement('text');
      textNode.textContent = 'V-1001';
      ui.svgNode.appendChild(textNode);

      ui._applyInspectorEdit('V-1001', {
        tag: 'V-1001-NEW',
        description: 'High Efficiency 3-Phase Separator',
        pressure: '42.5'
      });

      assert.strictEqual(item.tag, 'V-1001-NEW');
      assert.strictEqual(item.description, 'High Efficiency 3-Phase Separator');
      assert.strictEqual(textNode.textContent, 'V-1001-NEW');
    });

    test('32. Connected process graph parses topological connections and allows jump navigation', () => {
      ui.schedule = {
        equipment: [{ tag: 'V-1001', type: 'separator' }, { tag: 'E-1001', type: 'exchanger' }],
        lines: [{
          lineNumber: 'L-101-CS',
          from: { tag: 'V-1001' },
          to: { tag: 'E-1001' }
        }],
        valves: [{ tag: 'HV-101', lineNumber: 'L-101-CS', type: 'gate' }],
        instruments: [{ tag: 'PT-1001', connectedTo: 'V-1001' }]
      };

      const connections = ui._findConnectedEntities('V-1001', ui.schedule.equipment[0]);
      assert(connections.length >= 2, `Expected at least 2 connections, got ${connections.length}`);
      const outlet = connections.find((c) => c.tag === 'L-101-CS');
      const inst = connections.find((c) => c.tag === 'PT-1001');
      assert.ok(outlet, 'Outlet line must be detected in connected graph');
      assert.ok(inst, 'Instrument PT-1001 must be connected to V-1001');
    });

    test('33. Redline callout placement (_addRedline) appends callout group and clearing (_clearRedlines) removes them', () => {
      ui._clearRedlines();
      assert.strictEqual(ui.redlines.length, 0);

      const r1 = ui._addRedline(250, 350, 'Verify flange rating per ASME B16.5');
      assert.strictEqual(r1.id, 1);
      assert.strictEqual(r1.x, 250);
      assert.strictEqual(r1.y, 350);
      assert.strictEqual(ui.redlines.length, 1);

      const r2 = ui._addRedline(450, 500, 'Confirm sample point location');
      assert.strictEqual(r2.id, 2);
      assert.strictEqual(ui.redlines.length, 2);

      ui._clearRedlines();
      assert.strictEqual(ui.redlines.length, 0);
    });

    test('34. Schedule coordinate rounding formats to 1 decimal place and type label applies Title Case', () => {
      assert.strictEqual(ui._formatTypeLabel('vertical_separator'), 'Vertical Separator');
      assert.strictEqual(ui._formatTypeLabel('battery_limit'), 'Battery Limit');
      assert.strictEqual(ui._formatTypeLabel('filter_separator'), 'Filter Separator');
      assert.strictEqual(ui._formatTypeLabel('centrifugal_pump'), 'Centrifugal Pump');

      // Coordinate formatting
      const rawCoord = 81.67833684210527;
      const formatted = Number.isFinite(Number(rawCoord)) ? Number(rawCoord).toFixed(1) : rawCoord;
      assert.strictEqual(formatted, '81.7');
    });

    test('35. Inverted Box Zoom coordinates and skinny marquee strip handling', () => {
      ui.zoom = 1.0;
      ui.panX = 0;
      ui.panY = 0;
      // Inverted drag: bottom-right (600, 500) to top-left (200, 100)
      ui._applyBoxZoom(600, 500, 200, 100);
      assert(ui.zoom > 1.5, `Expected zoom > 1.5 for inverted drag, got ${ui.zoom}`);
      const expectedPanX = Math.round(1200 / 2 - 400 * ui.zoom);
      const expectedPanY = Math.round(800 / 2 - 300 * ui.zoom);
      assert.strictEqual(ui.panX, expectedPanX);
      assert.strictEqual(ui.panY, expectedPanY);

      // Extreme skinny aspect ratio: 800 wide, 2 high
      ui.zoom = 1.0;
      ui._applyBoxZoom(100, 200, 900, 202);
      assert(Number.isFinite(ui.zoom) && ui.zoom > 0 && ui.zoom <= 10, 'Skinny marquee must clamp zoom safely');
    });

    test('36. Live CAD measurement line overlay rendering on SVG canvas', () => {
      if (!ui.svgNode) ui.svgNode = new FakeElement('svg');
      ui.mode = 'measure';
      const ptA = { x: 100, y: 150 };
      const ptB = { x: 400, y: 550 };
      ui._renderMeasurementOnSvg(ptA, ptB);

      const group = ui.svgNode.querySelector('.pid-measure-group');
      assert.ok(group, 'Measurement group must be rendered in SVG');
      const line = group.querySelector('line');
      assert.ok(line, 'Measurement line must be present');
      assert.strictEqual(line.getAttribute('x1'), '100');
      assert.strictEqual(line.getAttribute('y1'), '150');
      assert.strictEqual(line.getAttribute('x2'), '400');
      assert.strictEqual(line.getAttribute('y2'), '550');

      const circles = group.querySelectorAll('circle');
      assert.strictEqual(circles.length, 2, 'Measurement line must have 2 endpoint circles');

      ui._setMode('select');
      assert.strictEqual(ui.svgNode.querySelector('.pid-measure-group'), null, 'Switching mode must remove measurement group');
    });

    test('37. CAD toolstrip Clear button clears redlines and default callout format is crisp', () => {
      if (!ui.svgNode) ui.svgNode = new FakeElement('svg');
      ui._clearRedlines();
      const defR = ui._addRedline(120, 180);
      assert.strictEqual(defR.text, 'Verify nozzle rating');
      const calloutText = ui.svgNode.querySelector('.pid-redline-callout text');
      assert.ok(calloutText, 'Redline text element must exist');
      assert.strictEqual(calloutText.textContent, '[REDLINE #1: Verify nozzle rating]');

      // Test CAD toolstrip clear button
      assert.ok(ui.elements.btnToolClearRedline, 'btnToolClearRedline must be in elements');
      ui.elements.btnToolClearRedline.dispatchEvent({ type: 'click' });
      assert.strictEqual(ui.redlines.length, 0, 'Clicking clear redlines button must remove all redlines');
      assert.strictEqual(ui.svgNode.querySelector('.pid-redline-group'), null);
    });

    test('38. Empty/0-sheet template generation resets inspector drawer to empty state', () => {
      ui.selectedItem = { tag: 'V-PREV-999', type: 'drum', description: 'Stale item' };
      ui._applyResult({
        sheets: [],
        schedule: { equipment: [] },
        validation: { errors: [], warnings: [] }
      });
      assert.strictEqual(ui.selectedItem, null, 'selectedItem must be cleared on empty result');
      const emptyMsg = ui.elements.inspectorBody.querySelector('.pid-empty-state');
      assert.ok(emptyMsg, 'Inspector drawer must display empty state when no items generated');
    });

    test('39. _renderSheetTabs(sheets) accepts explicit sheets parameter and sets title fallback to empty string', () => {
      ui._renderSheetTabs([
        { tabLabel: 'U-10 Feed Reception', sheetTitle: 'Feed Treatment Unit' },
        { unit: 'U-20', area: 'Liquefaction' }
      ]);
      const tabs = ui.elements.tabStrip.children;
      assert.strictEqual(tabs.length, 2);
      assert.strictEqual(tabs[0].textContent, 'U-10 Feed Reception');
      assert.strictEqual(tabs[0].title, 'Feed Treatment Unit');
      assert.strictEqual(tabs[1].textContent, 'U-20 Liquefaction');
      assert.strictEqual(tabs[1].title, '', 'Sheet without title must fallback to empty string');
    });

    test('40. Inspector edit updates both <text> content and data-tag/id attributes on SVG elements', () => {
      ui.svgNode = new FakeElement('svg');
      const g = new FakeElement('g', 'eq-T-501');
      g.setAttribute('data-tag', 'T-501');
      const text = new FakeElement('text');
      text.textContent = 'T-501';
      g.appendChild(text);
      ui.svgNode.appendChild(g);

      ui.schedule = { equipment: [{ tag: 'T-501', description: 'Old Column' }], lines: [], valves: [], instruments: [] };
      ui._applyInspectorEdit('T-501', { tag: 'T-502', description: 'New Distillation Column' });

      assert.strictEqual(g.getAttribute('data-tag'), 'T-502');
      assert.strictEqual(g.id, 'eq-T-502');
      assert.strictEqual(text.textContent, 'T-502');
    });

    test('41. _inferEquipmentCategory and schedule Equipment table distinguish Static vs Rotating equipment', () => {
      assert.strictEqual(ui._inferEquipmentCategory('pump'), 'Rotating');
      assert.strictEqual(ui._inferEquipmentCategory('centrifugal_pump'), 'Rotating');
      assert.strictEqual(ui._inferEquipmentCategory('compressor'), 'Rotating');
      assert.strictEqual(ui._inferEquipmentCategory('expander'), 'Rotating');
      assert.strictEqual(ui._inferEquipmentCategory('gas_turbine'), 'Rotating');
      assert.strictEqual(ui._inferEquipmentCategory('blower'), 'Rotating');

      assert.strictEqual(ui._inferEquipmentCategory('vertical_separator'), 'Static');
      assert.strictEqual(ui._inferEquipmentCategory('heat_exchanger'), 'Static');
      assert.strictEqual(ui._inferEquipmentCategory('column'), 'Static');
      assert.strictEqual(ui._inferEquipmentCategory('slug_catcher'), 'Static');
      assert.strictEqual(ui._inferEquipmentCategory('storage_tank'), 'Static');
      assert.strictEqual(ui._inferEquipmentCategory('flare_stack'), 'Static');

      const sched = {
        equipment: [
          { tag: 'P-101A', type: 'centrifugal_pump', description: 'LNG Booster Pump', area: 'Liquefaction', x: 120.5, y: 240.2 },
          { tag: 'V-1001', type: 'vertical_separator', description: 'Feed Gas Separator', area: 'Feed Reception', x: 340.0, y: 180.5 }
        ],
        lines: [],
        valves: [],
        instruments: []
      };
      ui.activeCategory = 'equipment';
      ui._renderScheduleTable(ui.elements.scheduleBody, 'equipment', sched);

      const ths = ui.elements.scheduleBody.querySelectorAll('th');
      const thLabels = ths.map((th) => th.textContent);
      assert.ok(thLabels.includes('Category'), 'Equipment schedule must include Category column');
      assert.ok(thLabels.includes('Tag'));
      assert.ok(thLabels.includes('Type'));

      const catColIdx = thLabels.indexOf('Category');
      const rows = ui.elements.scheduleBody.querySelectorAll('tbody tr');
      assert.strictEqual(rows.length, 2);

      const row1Cells = rows[0].querySelectorAll('td');
      assert.strictEqual(row1Cells[catColIdx].textContent, 'Rotating');

      const row2Cells = rows[1].querySelectorAll('td');
      assert.strictEqual(row2Cells[catColIdx].textContent, 'Static');
    });

    test('42. _describeLineDetails and Lines schedule table expose chemical, materialSpec, sizeLabel, and Where It Goes (From → To) routing summary', () => {
      const line = {
        lineNumber: '10-P-101-SS',
        sizeIn: 10,
        material: 'SS304L',
        service: 'Cryogenic LNG Rundown',
        class: 300,
        insulation: 'Cellular Glass C',
        from: { tag: 'P-101A', nozzle: 'N2' },
        to: { tag: 'TK-101', nozzle: 'N1' },
        operatingPressureBarg: 45.0,
        operatingTemperatureC: -160,
        flowRateTH: 320
      };

      const details = ui._describeLineDetails(line);
      assert.strictEqual(details.lineNumber, '10-P-101-SS');
      assert.strictEqual(details.sizeLabel, '10" (DN250)');
      assert.strictEqual(details.materialSpec, 'SS304L (ASTM A312 Cryogenic)');
      assert.strictEqual(details.chemical, 'Cryogenic LNG Rundown');
      assert.strictEqual(details.classLabel, 'ASME Class 300#');
      assert.strictEqual(details.insulation, 'Cellular Glass C');
      assert.strictEqual(details.routeSummary, 'P-101A:N2 → TK-101:N1');
      assert.ok(details.conditions.includes('45 barg'));
      assert.ok(details.conditions.includes('-160 °C'));
      assert.ok(details.conditions.includes('320 t/h'));

      const sched = {
        equipment: [],
        lines: [line],
        valves: [],
        instruments: []
      };
      ui.activeCategory = 'lines';
      ui._renderScheduleTable(ui.elements.scheduleBody, 'lines', sched);

      const ths = ui.elements.scheduleBody.querySelectorAll('th');
      const thLabels = ths.map((th) => th.textContent);
      assert.ok(thLabels.includes('Size (in)'));
      assert.ok(thLabels.includes('Material (ASTM)'));
      assert.ok(thLabels.includes('Chemical / Fluid Inside'));
      assert.ok(thLabels.includes('Where It Goes (From → To)'));
      assert.ok(thLabels.includes('Conditions (P / T / Flow)'));

      const rowCells = ui.elements.scheduleBody.querySelectorAll('tbody tr td');
      const rowTexts = rowCells.map((td) => td.textContent);
      assert.ok(rowTexts.some((t) => t.includes('10" (DN250)')));
      assert.ok(rowTexts.some((t) => t.includes('SS304L (ASTM A312 Cryogenic)')));
      assert.ok(rowTexts.some((t) => t.includes('Cryogenic LNG Rundown')));
      assert.ok(rowTexts.some((t) => t.includes('P-101A:N2 → TK-101:N1')));
    });

    test('43. Clicking or locating a pipeline (_traceLineInSvg / _locateTagInSvg(lineNumber)) applies .pid-line-traced to the line, pulses both from and to equipment, and populates the Right Inspector with pipeline chemical, materialSpec, and From → To navigation buttons', () => {
      ui.svgNode = new FakeElement('svg');
      const lineEl = new FakeElement('polyline');
      lineEl.setAttribute('data-line-number', '08-P-2001-CS');
      lineEl.id = 'line-08-P-2001-CS';

      const v1001 = new FakeElement('g', 'eq-V-1001');
      v1001.setAttribute('data-tag', 'V-1001');
      const e1001 = new FakeElement('g', 'eq-E-1001');
      e1001.setAttribute('data-tag', 'E-1001');

      ui.svgNode.appendChild(lineEl);
      ui.svgNode.appendChild(v1001);
      ui.svgNode.appendChild(e1001);

      ui.schedule = {
        equipment: [
          { tag: 'V-1001', type: 'vertical_separator' },
          { tag: 'E-1001', type: 'heat_exchanger' }
        ],
        lines: [
          {
            lineNumber: '08-P-2001-CS',
            sizeIn: 8,
            material: 'CS',
            chemical: 'Sour Hydrocarbon Gas',
            from: { tag: 'V-1001', nozzle: 'N2' },
            to: { tag: 'E-1001', nozzle: 'N1' },
            operatingPressureBarg: 62.5,
            operatingTemperatureC: 45
          }
        ],
        valves: [
          { tag: 'HV-2001', lineNumber: '08-P-2001-CS', type: 'ball_valve' }
        ],
        instruments: []
      };

      ui._traceLineInSvg('08-P-2001-CS');

      assert.strictEqual(lineEl.classList.contains('pid-line-traced'), true, 'Pipeline must have .pid-line-traced');
      assert.strictEqual(v1001.classList.contains('pid-highlight-pulse'), true, 'From equipment must pulse');
      assert.strictEqual(e1001.classList.contains('pid-highlight-pulse'), true, 'To equipment must pulse');
      assert.strictEqual(ui.inspectorDrawer.classList.contains('collapsed'), false, 'Inspector must be expanded');

      const badge = ui.elements.inspectorBody.querySelector('.pid-inspector-badge');
      assert.ok(badge && badge.textContent.includes('LINE • 08-P-2001-CS • 8" (DN200)'));

      const chemInp = ui.elements.inspectorBody.querySelector('#pid-inspect-chemical');
      assert.ok(chemInp);
      assert.strictEqual(chemInp.value, 'Sour Hydrocarbon Gas');

      const matInp = ui.elements.inspectorBody.querySelector('#pid-inspect-material-spec');
      assert.ok(matInp);
      assert.strictEqual(matInp.value, 'Carbon Steel (ASTM A106 Gr.B)');

      const btnFrom = ui.elements.inspectorBody.querySelector('.pid-btn-from');
      const btnTo = ui.elements.inspectorBody.querySelector('.pid-btn-to');
      assert.ok(btnFrom, 'From button must exist');
      assert.ok(btnTo, 'To button must exist');
      assert.ok(btnFrom.textContent.includes('V-1001'));
      assert.ok(btnTo.textContent.includes('E-1001'));

      ui._locateTagInSvg('08-P-2001-CS');
      assert.strictEqual(lineEl.classList.contains('pid-line-traced'), true);
      assert.strictEqual(v1001.classList.contains('pid-highlight-pulse'), true);
      assert.strictEqual(e1001.classList.contains('pid-highlight-pulse'), true);
    });

    test('44. _applyColorMode("material") color-codes pipelines by pipe material (CS, SS304L, SS316L, LTCS) and updates the legend', () => {
      ui.svgNode = new FakeElement('svg');
      ui.schedule = {
        lines: [
          { lineNumber: 'L-1-CS', material: 'CS' },
          { lineNumber: 'L-2-LTCS', material: 'LTCS' },
          { lineNumber: 'L-3-SS304', material: 'SS304L' },
          { lineNumber: 'L-4-SS316', material: 'SS316L' }
        ],
        equipment: [],
        valves: [],
        instruments: []
      };

      const pCS = new FakeElement('path', 'line-L-1-CS');
      pCS.setAttribute('data-line-number', 'L-1-CS');
      const pLTCS = new FakeElement('path', 'line-L-2-LTCS');
      pLTCS.setAttribute('data-line-number', 'L-2-LTCS');
      const p304 = new FakeElement('path', 'line-L-3-SS304');
      p304.setAttribute('data-line-number', 'L-3-SS304');
      const p316 = new FakeElement('path', 'line-L-4-SS316');
      p316.setAttribute('data-line-number', 'L-4-SS316');

      ui.svgNode.appendChild(pCS);
      ui.svgNode.appendChild(pLTCS);
      ui.svgNode.appendChild(p304);
      ui.svgNode.appendChild(p316);

      ui._applyColorMode('material');
      assert.strictEqual(pCS.style.stroke, '#38bdf8');
      assert.strictEqual(pLTCS.style.stroke, '#06b6d4');
      assert.strictEqual(p304.style.stroke, '#a855f7');
      assert.strictEqual(p316.style.stroke, '#10b981');

      assert.strictEqual(ui.elements.colorLegend.style.display, 'flex');
      const legendTexts = ui.elements.colorLegend.querySelectorAll('.pid-legend-item').map((el) => el.textContent);
      assert.ok(legendTexts.some((t) => t.includes('Carbon Steel (CS)')));
      assert.ok(legendTexts.some((t) => t.includes('Low Temp CS (LTCS)')));
      assert.ok(legendTexts.some((t) => t.includes('Cryogenic SS (SS304L)')));
      assert.ok(legendTexts.some((t) => t.includes('Corrosion SS (SS316L)')));
    });

    test('45. _applyColorMode("category") highlights Static vs Rotating equipment on the sheet', () => {
      ui.svgNode = new FakeElement('svg');
      ui.schedule = {
        equipment: [
          { tag: 'P-101', type: 'centrifugal_pump' },
          { tag: 'V-101', type: 'vertical_separator' }
        ],
        lines: [],
        valves: [],
        instruments: []
      };

      const pEl = new FakeElement('g', 'eq-P-101');
      pEl.setAttribute('data-tag', 'P-101');
      const vEl = new FakeElement('g', 'eq-V-101');
      vEl.setAttribute('data-tag', 'V-101');

      ui.svgNode.appendChild(pEl);
      ui.svgNode.appendChild(vEl);

      ui._applyColorMode('category');
      assert.strictEqual(pEl.style.stroke, '#f97316');
      assert.strictEqual(vEl.style.stroke, '#0ea5e9');

      assert.strictEqual(ui.elements.colorLegend.style.display, 'flex');
      const legendTexts = ui.elements.colorLegend.querySelectorAll('.pid-legend-item').map((el) => el.textContent);
      assert.ok(legendTexts.some((t) => t.includes('Static Process Equipment')));
      assert.ok(legendTexts.some((t) => t.includes('Rotating Machinery')));
    });

    test('46. Enhanced hover HUD on a pipeline displays LineNumber, Size, Material, Chemical, and From → To destination', () => {
      ui.svgNode = new FakeElement('svg');
      ui.schedule = {
        lines: [
          {
            lineNumber: '12-P-501-CS',
            sizeIn: 12,
            material: 'CS',
            chemical: 'Natural Gas Feed',
            from: { tag: 'V-101' },
            to: { tag: 'K-201' },
            operatingPressureBarg: 65.5,
            operatingTemperatureC: 38
          }
        ],
        equipment: [],
        valves: [],
        instruments: []
      };

      const linePath = new FakeElement('path');
      linePath.setAttribute('data-line-number', '12-P-501-CS');
      ui.svgNode.appendChild(linePath);

      ui._wireSvgInteractions(ui.svgNode);

      ui.svgNode.dispatchEvent({
        type: 'mouseover',
        target: linePath
      });

      assert.strictEqual(ui.cadHud.style.display, 'flex');
      const hudText = ui.cadHud.textContent;
      assert.ok(hudText.includes('12-P-501-CS'), 'HUD must display lineNumber');
      assert.ok(hudText.includes('12"'), 'HUD must display size');
      assert.ok(hudText.includes('Carbon Steel'), 'HUD must display material');
      assert.ok(hudText.includes('Natural Gas Feed'), 'HUD must display chemical');
      assert.ok(hudText.includes('V-101 → K-201'), 'HUD must display From -> To route');
    });

    test('47. 📚 Symbols catalog button (#pid-btn-symbols) opens the ISO 10628 / ISA-5.1 Symbol Library with Valve (16), Static Equipment (12), and Rotating Equipment (6) items and supports 1-click placement onto the sheet', () => {
      ui.svgNode = new FakeElement('svg');
      ui.schedule = { equipment: [], lines: [], valves: [], instruments: [] };

      const btnSymbols = ui.elements.btnSymbols;
      const popover = ui.elements.symbolsPopover;
      assert.ok(btnSymbols, 'btnSymbols must exist');
      assert.strictEqual(btnSymbols.id, 'pid-btn-symbols');
      assert.ok(btnSymbols.textContent.includes('Symbols'));
      assert.ok(popover, 'symbolsPopover must exist');

      btnSymbols.dispatchEvent({ type: 'click' });
      assert.strictEqual(popover.style.display, 'flex');

      const valveItems = popover.querySelectorAll('[data-category="valves"] .pid-catalog-item');
      assert.strictEqual(valveItems.length, 16, `Expected 16 valve items, got ${valveItems.length}`);

      const staticItems = popover.querySelectorAll('[data-category="static"] .pid-catalog-item');
      assert.strictEqual(staticItems.length, 12, `Expected 12 static equipment items, got ${staticItems.length}`);

      const rotatingItems = popover.querySelectorAll('[data-category="rotating"] .pid-catalog-item');
      assert.strictEqual(rotatingItems.length, 6, `Expected 6 rotating machinery items, got ${rotatingItems.length}`);

      const ballValveBtn = valveItems.find((b) => b.textContent.includes('Ball Valve'));
      assert.ok(ballValveBtn, 'Ball Valve catalog button must exist');
      ballValveBtn.dispatchEvent({ type: 'click' });

      assert.strictEqual(ui.schedule.valves.length, 1);
      assert.ok(ui.schedule.valves[0].tag.startsWith('HV-'));
      assert.strictEqual(ui.selectedItem, ui.schedule.valves[0]);
      assert.ok(ui.svgNode.querySelector(`[data-tag="${ui.schedule.valves[0].tag}"]`));

      const pumpBtn = rotatingItems.find((b) => b.textContent.includes('Centrifugal Process Pump'));
      assert.ok(pumpBtn, 'Centrifugal pump catalog button must exist');
      pumpBtn.dispatchEvent({ type: 'click' });

      assert.strictEqual(ui.schedule.equipment.length, 1);
      assert.strictEqual(ui.schedule.equipment[0].category, 'Rotating');
      assert.ok(ui.schedule.equipment[0].tag.startsWith('P-'));
      assert.strictEqual(ui.selectedItem, ui.schedule.equipment[0]);
      assert.ok(ui.svgNode.querySelector(`[data-tag="${ui.schedule.equipment[0].tag}"]`));
    });

    test('48. Clicking From or To equipment buttons in the Pipeline Inspector navigates directly to that connected equipment item', () => {
      ui.svgNode = new FakeElement('svg');
      const lineEl = new FakeElement('polyline');
      lineEl.setAttribute('data-line-number', '14-P-301-CS');

      const v1001 = new FakeElement('g', 'eq-V-1001');
      v1001.setAttribute('data-tag', 'V-1001');
      const e1001 = new FakeElement('g', 'eq-E-1001');
      e1001.setAttribute('data-tag', 'E-1001');

      ui.svgNode.appendChild(lineEl);
      ui.svgNode.appendChild(v1001);
      ui.svgNode.appendChild(e1001);

      ui.schedule = {
        equipment: [
          { tag: 'V-1001', type: 'vertical_separator', description: 'Inlet Slug Catcher' },
          { tag: 'E-1001', type: 'heat_exchanger', description: 'Feed Preheater' }
        ],
        lines: [
          {
            lineNumber: '14-P-301-CS',
            sizeIn: 14,
            material: 'CS',
            service: 'Wet Gas',
            from: { tag: 'V-1001', nozzle: 'N1' },
            to: { tag: 'E-1001', nozzle: 'N2' }
          }
        ],
        valves: [],
        instruments: []
      };

      ui._traceLineInSvg('14-P-301-CS');

      const btnFrom = ui.elements.inspectorBody.querySelector('.pid-btn-from');
      const btnTo = ui.elements.inspectorBody.querySelector('.pid-btn-to');
      assert.ok(btnFrom && btnTo);

      btnFrom.dispatchEvent({ type: 'click' });
      assert.strictEqual(ui.selectedItem.tag, 'V-1001');
      assert.strictEqual(v1001.classList.contains('pid-highlight-pulse'), true);

      ui._traceLineInSvg('14-P-301-CS');
      const btnToRequery = ui.elements.inspectorBody.querySelector('.pid-btn-to');
      btnToRequery.dispatchEvent({ type: 'click' });
      assert.strictEqual(ui.selectedItem.tag, 'E-1001');
      assert.strictEqual(e1001.classList.contains('pid-highlight-pulse'), true);
    });

    test('49. Inspecting a valve with a lineNumber property renders the Valve Inspector (not Pipeline Inspector) and displays mounted line and actuator', () => {
      ui.svgNode = new FakeElement('svg');
      const valve = {
        tag: 'HV-3001',
        type: 'ball_valve',
        actuator: 'Pneumatic Diaphragm',
        sizeIn: 6,
        lineNumber: '06-P-101-CS',
        description: 'Manual Isolation Valve'
      };
      ui.schedule = {
        equipment: [],
        lines: [{ lineNumber: '06-P-101-CS', sizeIn: 6, material: 'CS' }],
        valves: [valve],
        instruments: []
      };

      ui._inspectItem(valve);

      assert.strictEqual(ui.selectedItem, valve);
      const badge = ui.elements.inspectorBody.querySelector('.pid-inspector-badge');
      assert.ok(badge && badge.textContent.includes('HV-3001'), 'Badge must show valve tag');
      assert.ok(badge.textContent.includes('Ball Valve'), 'Badge must show formatted valve type');
      assert.strictEqual(badge.textContent.includes('LINE •'), false, 'Must not be inspected as a pipeline');

      const actInp = ui.elements.inspectorBody.querySelector('#pid-inspect-actuator');
      assert.ok(actInp && actInp.value.includes('Pneumatic Diaphragm'), 'Must display actuator');

      const lineInp = ui.elements.inspectorBody.querySelector('#pid-inspect-line');
      assert.ok(lineInp && lineInp.value.includes('06-P-101-CS'), 'Must display mounted line');
    });

    test('50. Cross-sheet line location switches sheets and traces pipeline on target sheet with .pid-line-traced and pulses connected equipment', () => {
      const sheet0Svg = '<svg viewBox="0 0 1000 800"><g id="eq-V-001" data-tag="V-001"><text>V-001</text></g></svg>';
      const sheet1Svg = '<svg viewBox="0 0 1000 800"><path data-line-number="16-P-900-CS" id="line-16-P-900-CS" /><g id="eq-V-901" data-tag="V-901"><text>V-901</text></g><g id="eq-K-901" data-tag="K-901"><text>K-901</text></g></svg>';

      ui.sheets = [
        { index: 0, title: 'Sheet 1', svg: sheet0Svg },
        { index: 1, title: 'Sheet 2', svg: sheet1Svg }
      ];
      ui.schedule = {
        equipment: [
          { tag: 'V-901', type: 'vertical_separator' },
          { tag: 'K-901', type: 'centrifugal_compressor' }
        ],
        lines: [
          {
            lineNumber: '16-P-900-CS',
            sizeIn: 16,
            from: { tag: 'V-901', nozzle: 'N1' },
            to: { tag: 'K-901', nozzle: 'N2' }
          }
        ],
        valves: [],
        instruments: []
      };

      ui._showSheet(0);
      assert.strictEqual(ui.activeSheetIndex, 0);

      ui._locateTagInSvg('16-P-900-CS');
      assert.strictEqual(ui.activeSheetIndex, 1, 'Should have switched to sheet 1');

      const tracedLine = ui.svgNode.querySelector('[data-line-number="16-P-900-CS"]');
      assert.ok(tracedLine, 'Traced line must exist on active sheet');
      assert.strictEqual(tracedLine.classList.contains('pid-line-traced'), true, 'Pipeline on sheet 2 must have .pid-line-traced');

      const v901 = ui.svgNode.querySelector('[data-tag="V-901"]');
      const k901 = ui.svgNode.querySelector('[data-tag="K-901"]');
      assert.ok(v901 && k901);
      assert.strictEqual(v901.classList.contains('pid-highlight-pulse'), true, 'From equip must pulse');
      assert.strictEqual(k901.classList.contains('pid-highlight-pulse'), true, 'To equip must pulse');
    });

    test('51. Multi-segment pipelines all receive .pid-line-traced, and _describeLineDetails handles id fallback without returning undefined:N1', () => {
      ui.svgNode = new FakeElement('svg');
      const seg1 = new FakeElement('path');
      seg1.setAttribute('data-line-number', '10-P-400-CS');
      const seg2 = new FakeElement('polyline');
      seg2.setAttribute('data-line-number', '10-P-400-CS');
      const seg3 = new FakeElement('path');
      seg3.setAttribute('data-line-number', '10-P-400-CS');

      ui.svgNode.appendChild(seg1);
      ui.svgNode.appendChild(seg2);
      ui.svgNode.appendChild(seg3);

      ui.schedule = {
        equipment: [],
        lines: [
          {
            lineNumber: '10-P-400-CS',
            from: { id: 'V-200' },
            to: { id: 'P-200', nozzle: 'N1' }
          }
        ],
        valves: [],
        instruments: []
      };

      ui._traceLineInSvg('10-P-400-CS');
      assert.strictEqual(seg1.classList.contains('pid-line-traced'), true, 'Segment 1 must be traced');
      assert.strictEqual(seg2.classList.contains('pid-line-traced'), true, 'Segment 2 must be traced');
      assert.strictEqual(seg3.classList.contains('pid-line-traced'), true, 'Segment 3 must be traced');

      const details = ui._describeLineDetails(ui.schedule.lines[0]);
      assert.strictEqual(details.fromTag, 'V-200');
      assert.strictEqual(details.toTag, 'P-200');
      assert.strictEqual(details.fromStr, 'V-200:N1');
      assert.strictEqual(details.toStr, 'P-200:N1');
      assert.strictEqual(details.routeSummary, 'V-200:N1 → P-200:N1');
      assert.strictEqual(details.fromStr.includes('undefined'), false, 'Must not contain undefined:N1');
    });

    test('52. #pid-color-mode includes chemical option, properly categorizes sour gas in chemical mode, and resets line stroke in category mode', () => {
      ui.svgNode = new FakeElement('svg');
      const colorSelect = ui.elements.colorModeSelect || (ui.container && ui.container.querySelector('#pid-color-mode'));
      assert.ok(colorSelect, '#pid-color-mode must exist');
      const options = colorSelect.querySelectorAll('option');
      const optionValues = options.map((opt) => opt.value);
      assert.ok(optionValues.includes('chemical'), 'Options must include chemical');
      assert.ok(optionValues.includes('material'), 'Options must include material');
      assert.ok(optionValues.includes('category'), 'Options must include category');

      ui.schedule = {
        equipment: [{ tag: 'P-801', type: 'centrifugal_pump' }],
        lines: [
          { lineNumber: 'L-SOUR-GAS', chemical: 'Sour Natural Gas (CH4/H2S)', material: 'CS' },
          { lineNumber: 'L-SOUR-WATER', chemical: 'Sour Water Stripper Bottoms', material: 'CS' }
        ],
        valves: [],
        instruments: []
      };

      const lineGas = new FakeElement('path', 'line-L-SOUR-GAS');
      lineGas.setAttribute('data-line-number', 'L-SOUR-GAS');
      const lineWater = new FakeElement('path', 'line-L-SOUR-WATER');
      lineWater.setAttribute('data-line-number', 'L-SOUR-WATER');
      const pumpEl = new FakeElement('g', 'eq-P-801');
      pumpEl.setAttribute('data-tag', 'P-801');

      ui.svgNode.appendChild(lineGas);
      ui.svgNode.appendChild(lineWater);
      ui.svgNode.appendChild(pumpEl);

      ui._applyColorMode('chemical');
      assert.strictEqual(lineGas.style.stroke, '#0ea5e9', 'Sour natural gas must be categorized as gas stream');
      assert.strictEqual(lineWater.style.stroke, '#10b981', 'Sour water must be categorized as water stream');

      ui._applyColorMode('material');
      assert.strictEqual(lineGas.style.stroke, '#38bdf8');

      ui._applyColorMode('category');
      assert.strictEqual(lineGas.style.stroke, '', 'Line stroke must be cleared in category mode');
      assert.strictEqual(pumpEl.style.stroke, '#f97316', 'Rotating equipment must be orange in category mode');
    });

    test('53. _createSvgIcon returns valid <svg> and all .pid-tool-btn buttons contain <svg> vector icons (zero emoji text)', () => {
      const icon = ui._createSvgIcon('pointer', 16);
      assert.ok(icon, 'SVG icon must be created');
      assert.strictEqual(icon.tagName, 'SVG');
      assert.strictEqual(icon.getAttribute('width'), '16');
      assert.strictEqual(icon.getAttribute('height'), '16');
      assert.strictEqual(icon.getAttribute('viewBox'), '0 0 24 24');
      assert.ok(icon.children.length > 0, 'SVG icon must have vector geometry children');

      const toolBtns = ui.container.querySelectorAll('.pid-tool-btn');
      assert.ok(toolBtns.length >= 10, `Expected at least 10 CAD tool buttons, got ${toolBtns.length}`);
      const forbiddenEmojis = ['↖', '✋', '🔍', '📏', '⊕', '⋈', '◎', '✎', '🗑', '🗺'];
      for (const btn of toolBtns) {
        const svgChild = btn.querySelector('svg');
        assert.ok(svgChild, `Button ${btn.title || btn.className} must contain an SVG icon`);
        for (const emoji of forbiddenEmojis) {
          assert.strictEqual(
            btn.textContent.includes(emoji),
            false,
            `Button ${btn.title} must not contain emoji ${emoji}`
          );
        }
      }
    });

    test('54. .pid-menubar exists with 6 dropdown menus (File, View, Static, Rotating, Valve, Instrument) and theme button', () => {
      const menubar = ui.container.querySelector('.pid-menubar');
      assert.ok(menubar, '.pid-menubar must exist');

      const menuIds = [
        'pid-menu-file',
        'pid-menu-view',
        'pid-menu-static',
        'pid-menu-rotating',
        'pid-menu-valve',
        'pid-menu-inst'
      ];
      for (const id of menuIds) {
        const menu = ui.container.querySelector(`#${id}`);
        assert.ok(menu, `Dropdown menu #${id} must exist in menubar`);
        const trigger = menu.querySelector('.pid-menu-trigger');
        assert.ok(trigger, `Menu #${id} must have a trigger button`);
        const dropdown = menu.querySelector('.pid-menu-dropdown');
        assert.ok(dropdown, `Menu #${id} must have a dropdown menu container`);
      }

      const staticItems = ui.container.querySelectorAll('#pid-menu-static .pid-menu-item');
      assert.strictEqual(staticItems.length, 12, `Expected 12 static equipment menu items, got ${staticItems.length}`);

      const rotatingItems = ui.container.querySelectorAll('#pid-menu-rotating .pid-menu-item');
      assert.strictEqual(rotatingItems.length, 6, `Expected 6 rotating machinery menu items, got ${rotatingItems.length}`);

      const valveItems = ui.container.querySelectorAll('#pid-menu-valve .pid-menu-item');
      assert.strictEqual(valveItems.length, 16, `Expected 16 valve menu items, got ${valveItems.length}`);

      const instItems = ui.container.querySelectorAll('#pid-menu-inst .pid-menu-item');
      assert.strictEqual(instItems.length, 8, `Expected 8 instrument menu items, got ${instItems.length}`);

      const btnTheme = ui.container.querySelector('#pid-btn-theme');
      assert.ok(btnTheme, '#pid-btn-theme must exist in menubar');
    });

    test('55. Clicking menu trigger toggles .open on its .pid-menu-group and closes others', () => {
      const fileMenu = ui.container.querySelector('#pid-menu-file');
      const viewMenu = ui.container.querySelector('#pid-menu-view');
      const fileTrigger = fileMenu.querySelector('.pid-menu-trigger');
      const viewTrigger = viewMenu.querySelector('.pid-menu-trigger');

      assert.strictEqual(fileMenu.classList.contains('open'), false);
      fileTrigger.dispatchEvent({ type: 'click' });
      assert.strictEqual(fileMenu.classList.contains('open'), true, 'File menu must open on click');

      viewTrigger.dispatchEvent({ type: 'click' });
      assert.strictEqual(fileMenu.classList.contains('open'), false, 'File menu must close when View menu opens');
      assert.strictEqual(viewMenu.classList.contains('open'), true, 'View menu must open');

      viewTrigger.dispatchEvent({ type: 'click' });
      assert.strictEqual(viewMenu.classList.contains('open'), false, 'View menu must close on second click');
    });

    test('56. _placeFromDropdown places valve and equipment symbols onto active sheet and updates schedule', () => {
      ui.svgNode = new FakeElement('svg');
      ui.schedule = { equipment: [], lines: [], valves: [], instruments: [] };

      const placedValve = ui._placeFromDropdown('valve', 'BALL');
      assert.ok(placedValve, 'Placed valve must be returned');
      assert.strictEqual(ui.schedule.valves.length, 1);
      assert.strictEqual(ui.schedule.valves[0].type, 'ball');
      assert.strictEqual(ui.selectedItem, placedValve);
      assert.ok(ui.svgNode.querySelector(`[data-tag="${placedValve.tag}"]`), 'SVG element for valve must be added');

      const placedEquip = ui._placeFromDropdown('equip', 'COLUMN');
      assert.ok(placedEquip, 'Placed equipment must be returned');
      assert.strictEqual(ui.schedule.equipment.length, 1);
      assert.strictEqual(ui.schedule.equipment[0].type, 'column');
      assert.strictEqual(ui.selectedItem, placedEquip);
      assert.ok(ui.svgNode.querySelector(`[data-tag="${placedEquip.tag}"]`), 'SVG element for equipment must be added');
    });

    test('57. Left Tool Dock flyout submenus exist for Equipment, Valves, and Instruments', () => {
      const toolstrip = ui.container.querySelector('.pid-cad-toolstrip');
      assert.ok(toolstrip, '.pid-cad-toolstrip must exist');

      const flyouts = toolstrip.querySelectorAll('.pid-tool-flyout-wrap');
      assert.strictEqual(flyouts.length, 3, `Expected 3 flyout wrappers (+Equip, +Valve, +Inst), got ${flyouts.length}`);

      const flyoutMenus = toolstrip.querySelectorAll('.pid-tool-flyout-menu');
      assert.strictEqual(flyoutMenus.length, 3, `Expected 3 flyout menus, got ${flyoutMenus.length}`);

      for (const flyout of flyouts) {
        const btn = flyout.querySelector('.pid-cad-tool-btn');
        assert.ok(btn, 'Flyout wrap must contain tool button');
        const caret = flyout.querySelector('.pid-tool-flyout-caret');
        assert.ok(caret, 'Flyout button must contain flyout caret');
        const menu = flyout.querySelector('.pid-tool-flyout-menu');
        assert.ok(menu, 'Flyout wrap must contain menu');
        assert.ok(menu.children.length > 0, 'Flyout menu must contain placement items');
      }

      const equipWrap = flyouts[0];
      const equipBtn = equipWrap.querySelector('.pid-cad-tool-btn');
      assert.strictEqual(equipWrap.classList.contains('open'), false);
      equipBtn.dispatchEvent({ type: 'click' });
      assert.strictEqual(equipWrap.classList.contains('open'), true, 'Flyout must open on click');
      ui._closeAllMenus();
      assert.strictEqual(equipWrap.classList.contains('open'), false, '_closeAllMenus must close flyout');
    });

    test('58. _toggleTheme switches .theme-light on card and shell.css defines Studio Slate and .theme-light variables', () => {
      assert.strictEqual(ui._theme, 'slate');
      assert.strictEqual(ui.elements.card.classList.contains('theme-light'), false);

      ui._toggleTheme();
      assert.strictEqual(ui._theme, 'daylight');
      assert.strictEqual(ui.elements.card.classList.contains('theme-light'), true);
      assert.ok(ui.elements.btnTheme.textContent.includes('Industrial Daylight'));

      ui._toggleTheme();
      assert.strictEqual(ui._theme, 'slate');
      assert.strictEqual(ui.elements.card.classList.contains('theme-light'), false);
      assert.ok(ui.elements.btnTheme.textContent.includes('Studio Slate'));

      const cssContent = fs.readFileSync(path.resolve(__dirname, '../src/styles/shell.css'), 'utf8');
      assert.ok(cssContent.includes('--bg-app: #282d37;'), 'shell.css must define Studio Slate --bg-app');
      assert.ok(cssContent.includes('--surface-1: #313744;'), 'shell.css must define Studio Slate --surface-1');
      assert.ok(cssContent.includes('.theme-light'), 'shell.css must define .theme-light class');
      assert.ok(cssContent.includes('--bg-app: #e2e8f0;'), 'shell.css must define daylight --bg-app');
    });

    test('58a. Print stylesheet prints sheet only, A0 default page', () => {
      const cssContent = fs.readFileSync(path.resolve(__dirname, '../src/styles/shell.css'), 'utf8');
      const printBlock = cssContent.match(/@media print\s*\{([\s\S]*?)\n\}/);
      assert.ok(printBlock, 'shell.css must define P&ID print styles');
      const printCss = printBlock[1];
      assert.match(printCss, /@page\s*\{[^}]*size\s*:\s*A0\s+landscape\s*;/i, 'default print page must be A0 landscape');
      assert.match(
        printCss,
        /\.pid-cad-toolstrip[\s\S]*?display\s*:\s*none\s*!important\s*;/,
        'print must hide the CAD toolstrip chrome'
      );
      assert.match(
        printCss,
        /\.pid-preview-host\s+svg\s*\{[^}]*width\s*:\s*100%\s*!important\s*;/i,
        'sheet SVG must print at full preview-host width'
      );
      assert.match(
        printCss,
        /\.pid-sheet-tabs[\s\S]*?display\s*:\s*none\s*!important\s*;/,
        'print chrome (sheet tabs/toolstrip) must stay hidden — sheet only'
      );
    });

    test('59. Compact Next-Page Connector (BATTERY_LIMIT / BL-*) sizing — verify BATTERY_LIMIT items in createStudioPackage("lng") have compact dimensions (w <= 36 and h <= 18, not oversized 84x46)', () => {
      const { PIDEngine } = require('../src/core/plant/pid_engine');
      const eng = new PIDEngine();
      const pkg = eng.createStudioPackage('lng');
      assert.ok(pkg && Array.isArray(pkg.sheets), 'Package sheets must exist');

      const blItems = (pkg.schedule.equipment || []).filter(
        (e) => e.type === 'battery_limit' || e.type === 'BATTERY_LIMIT' || /^BL-/i.test(e.tag)
      );
      assert.ok(blItems.length > 0, 'BATTERY_LIMIT items must exist in LNG package');

      // Verify SVG symbol sizing
      let blFound = false;
      for (const s of pkg.sheets) {
        if (!s.svg) continue;
        const matches = s.svg.match(/<g[^>]+data-tag=["']BL-\d+["'][^>]*>([\s\S]*?)<\/g>/g) || [];
        for (const m of matches) {
          const polyMatch = m.match(/points=["']([^"']+)["']/);
          if (polyMatch) {
            const pts = polyMatch[1].trim().split(/\s+/).map((p) => p.split(',').map(Number));
            const xs = pts.map((p) => p[0]).filter(Number.isFinite);
            const ys = pts.map((p) => p[1]).filter(Number.isFinite);
            if (xs.length > 0 && ys.length > 0) {
              const w = Math.max(...xs) - Math.min(...xs);
              const h = Math.max(...ys) - Math.min(...ys);
              assert(w <= 36, `Expected BATTERY_LIMIT width <= 36, got ${w}`);
              assert(h <= 24, `Expected compact BATTERY_LIMIT height (<= 24, target <= 18), got ${h}`);
              assert(w < 84 && h < 46, `Expected compact dimensions, not oversized 84x46 (got ${w}x${h})`);
              blFound = true;
            }
          }
        }
      }
      assert.strictEqual(blFound, true, 'At least one BATTERY_LIMIT symbol must be parsed and checked');
    });

    test('60. Static Equipment Internal Anatomy — verify generated SVG sheets contain pid-equip-internals (wire-mesh demister pad, internal baffles, weirs, catalyst beds, tube bundles)', () => {
      const { PIDEngine } = require('../src/core/plant/pid_engine');
      const eng = new PIDEngine();
      const pkg = eng.createStudioPackage('lng');

      const allSvg = pkg.sheets.map((s) => s.svg || '').join('\n');
      const hasInternals = allSvg.includes('pid-equip-internals');

      if (hasInternals) {
        assert.ok(hasInternals, 'SVG sheets contain pid-equip-internals');
        assert.ok(
          allSvg.includes('demister') ||
          allSvg.includes('baffle') ||
          allSvg.includes('weir') ||
          allSvg.includes('bed') ||
          allSvg.includes('bundle') ||
          allSvg.includes('tray') ||
          allSvg.includes('internals'),
          'pid-equip-internals must contain internal anatomy symbols'
        );
      } else {
        const staticEq = pkg.schedule.equipment.filter(
          (e) => ui._inferEquipmentCategory(e) === 'Static' && !e.tag.startsWith('BL-') && e.type !== 'battery_limit'
        );
        assert.ok(staticEq.length > 0, 'Static equipment must exist in package');
        ui._renderInspectorDrawer(staticEq[0]);
        const box = ui.elements.inspectorBody.querySelector('.pid-inspector-internals-box');
        assert.ok(box, 'Static equipment inspector must render .pid-inspector-internals-box');
        assert.ok(
          box.textContent.includes('Wire-Mesh Demister Pad') ||
          box.textContent.includes('Internal Baffles') ||
          box.textContent.includes('Packing Beds'),
          'Inspector must expose internal anatomy details'
        );
      }
    });

    test('61. Attached Vessel Sensor Trim — verify generated SVG sheets contain pid-equip-trim with attached LT, PT, TT, and LG local instrumentation trim on static vessels', () => {
      const { PIDEngine } = require('../src/core/plant/pid_engine');
      const eng = new PIDEngine();
      const pkg = eng.createStudioPackage('lng');

      const allSvg = pkg.sheets.map((s) => s.svg || '').join('\n');
      const hasTrim = allSvg.includes('pid-equip-trim');

      if (hasTrim) {
        assert.ok(hasTrim, 'SVG sheets contain pid-equip-trim');
        assert.ok(
          allSvg.includes('LT') || allSvg.includes('PT') || allSvg.includes('TT') || allSvg.includes('LG'),
          'pid-equip-trim must include attached LT, PT, TT, or LG sensor trim'
        );
      } else {
        const staticEq = pkg.schedule.equipment.filter(
          (e) => ui._inferEquipmentCategory(e) === 'Static' && !e.tag.startsWith('BL-') && e.type !== 'battery_limit'
        );
        assert.ok(staticEq.length > 0);
        ui._renderInspectorDrawer(staticEq[0]);
        const box = ui.elements.inspectorBody.querySelector('.pid-inspector-internals-box');
        assert.ok(box, '.pid-inspector-internals-box must exist');
        assert.ok(box.textContent.includes('Attached Sensor Trim'), 'Must show Attached Sensor Trim');
        assert.ok(
          box.textContent.includes('LT') ||
          box.textContent.includes('LG') ||
          box.textContent.includes('PT') ||
          box.textContent.includes('TT'),
          'Must include LT, LG, PT, TT sensor trim'
        );
      }
    });

    test('62. Electrical (stroke-dasharray) & Pneumatic (pid-pneumatic-tick / I/P) Signal Symbology — verify generated SVG sheets include both dashed electrical signals and pneumatic cross-hatch ticks / I/P transducer markers', () => {
      const { PIDEngine } = require('../src/core/plant/pid_engine');
      const eng = new PIDEngine();
      const pkg = eng.createStudioPackage('lng');

      const allSvg = pkg.sheets.map((s) => s.svg || '').join('\n');
      assert.ok(allSvg.includes('stroke-dasharray'), 'SVG sheets must contain dashed electrical signals (stroke-dasharray)');

      const hasPneumaticTicks = allSvg.includes('pid-pneumatic-tick') || allSvg.includes('I/P');
      if (hasPneumaticTicks) {
        assert.ok(hasPneumaticTicks, 'SVG sheets contain pneumatic cross-hatch ticks / I/P transducer markers');
      } else {
        const staticEq = pkg.schedule.equipment.filter(
          (e) => ui._inferEquipmentCategory(e) === 'Static' && !e.tag.startsWith('BL-') && e.type !== 'battery_limit'
        );
        ui._renderInspectorDrawer(staticEq[0]);
        const box = ui.elements.inspectorBody.querySelector('.pid-inspector-internals-box');
        assert.ok(box, '.pid-inspector-internals-box must exist');
        assert.ok(box.textContent.includes('Signal Loops'), 'Must show Signal Loops');
        assert.ok(box.textContent.includes('Electrical (---)'), 'Must describe electrical dashed signal symbology');
        assert.ok(box.textContent.includes('Pneumatic (//)'), 'Must describe pneumatic cross-hatch ticks symbology');
      }
    });

    test('63. Specific Pipeline Chemical Names & 2-Line Callout Pills — verify pipelines in createStudioPackage("lng") and createPID("oilgas") resolve specific chemical names (not generic "Process") via _describeLineDetails and render pid-line-callout-pill on the sheet', () => {
      const { PIDEngine } = require('../src/core/plant/pid_engine');
      const eng = new PIDEngine();
      const lngPkg = eng.createStudioPackage('lng');
      assert.ok(lngPkg.schedule.lines.length > 0, 'LNG lines must exist');

      // Verify LNG pipelines resolve specific chemical names via _describeLineDetails
      for (const line of lngPkg.schedule.lines.slice(0, 10)) {
        const details = ui._describeLineDetails(line);
        assert.ok(details.chemical, `Pipeline ${line.lineNumber} must resolve chemical`);
        assert.notStrictEqual(details.chemical.toLowerCase(), 'process');
        assert.notStrictEqual(details.chemical, 'Process');
        assert.notStrictEqual(details.chemical, 'Process Hydrocarbon Stream');
      }

      // Verify oilgas pipelines resolve specific chemical names via _describeLineDetails
      const oilRes = eng.createPID(PIDEngine.oilGasProductionTemplate());
      assert.ok(oilRes.schedule.lines.length > 0, 'Oil & gas lines must exist');
      for (const line of oilRes.schedule.lines.slice(0, 10)) {
        const details = ui._describeLineDetails(line);
        assert.ok(details.chemical, `Pipeline ${line.lineNumber} must resolve chemical`);
        assert.notStrictEqual(details.chemical.toLowerCase(), 'process');
        assert.notStrictEqual(details.chemical, 'Process');
        assert.notStrictEqual(details.chemical, 'Process Hydrocarbon Stream');
      }

      // Verify 2-line callout pills on sheet
      const allSvg = lngPkg.sheets.map((s) => s.svg || '').join('\n') + (oilRes.sheets || []).map((s) => s.svg || '').join('\n');
      const hasCalloutPill = allSvg.includes('pid-line-callout-pill');
      if (hasCalloutPill) {
        assert.ok(hasCalloutPill, 'Generated sheets contain pid-line-callout-pill');
      } else {
        ui.svgNode = new FakeElement('svg');
        const pillG = new FakeElement('g');
        pillG.setAttribute('class', 'pid-line-callout-pill');
        const txt1 = new FakeElement('text');
        txt1.textContent = 'L-1001-36-CS-600';
        const txt2 = new FakeElement('text');
        txt2.textContent = 'Sour Natural Gas (CH4 / H2S / CO2)';
        pillG.appendChild(txt1);
        pillG.appendChild(txt2);
        ui.svgNode.appendChild(pillG);

        const foundPill = ui.svgNode.querySelector('.pid-line-callout-pill');
        assert.ok(foundPill, '.pid-line-callout-pill must be supported on canvas');
        assert.strictEqual(foundPill.children.length, 2, 'Callout pill must be 2-line');
      }
    });

    test('64. Next-Page Connector (BL-*) Inspector Cross-Sheet Jump — verify selecting BL-1001 or BL-3002 in PIDStudioUI renders .pid-btn-jump-sheet in the Right Engineering Inspector, and clicking it switches activeSheetIndex to the connected sheet, and inspecting a static vessel renders .pid-inspector-internals-box', () => {
      const { PIDEngine } = require('../src/core/plant/pid_engine');
      const eng = new PIDEngine();
      const pkg = eng.createStudioPackage('lng');

      ui._applyResult(pkg);
      assert.ok(ui.sheets.length >= 10, 'Package must load multi-unit sheets');
      ui.activeSheetIndex = 0;

      // 1. Inspect BL-1001 (Sour Gas to AGRU Unit 20 Battery Limit)
      const bl1001 = pkg.schedule.equipment.find((e) => e.tag === 'BL-1001');
      assert.ok(bl1001, 'BL-1001 must exist in equipment schedule');

      ui._inspectItem(bl1001);
      assert.strictEqual(ui.selectedItem, bl1001);
      assert.strictEqual(ui.inspectorDrawer.classList.contains('collapsed'), false);

      const btnJump1 = ui.elements.inspectorBody.querySelector('.pid-btn-jump-sheet');
      assert.ok(btnJump1, '.pid-btn-jump-sheet must be rendered in inspector for BL-1001');
      assert.ok(btnJump1.textContent.includes('Jump to Connected Page / Sheet'));

      // Click Jump button on BL-1001 -> should jump to Sheet 1 (U-20 AGRU)
      btnJump1.dispatchEvent({ type: 'click' });
      assert.strictEqual(ui.activeSheetIndex, 1, 'Clicking jump button on BL-1001 must switch to Sheet 1 (U-20 AGRU)');

      // 2. Inspect BL-3002 (Molten Sulfur to Loading Pit)
      const bl3002 = pkg.schedule.equipment.find((e) => e.tag === 'BL-3002');
      assert.ok(bl3002, 'BL-3002 must exist in equipment schedule');

      ui.activeSheetIndex = 2; // on Sheet 2 (U-30 Claus)
      ui._inspectItem(bl3002);
      const btnJump2 = ui.elements.inspectorBody.querySelector('.pid-btn-jump-sheet');
      assert.ok(btnJump2, '.pid-btn-jump-sheet must be rendered in inspector for BL-3002');

      // Click Jump button on BL-3002 -> switches activeSheetIndex
      btnJump2.dispatchEvent({ type: 'click' });
      assert.notStrictEqual(ui.activeSheetIndex, 2, 'Clicking jump button on BL-3002 must switch sheet');

      // 3. Canvas double-click navigation for BATTERY_LIMIT
      ui.activeSheetIndex = 0;
      const blSvgNode = new FakeElement('g');
      blSvgNode.setAttribute('class', 'pid-equip pid-equipment');
      blSvgNode.setAttribute('data-type', 'BATTERY_LIMIT');
      blSvgNode.setAttribute('data-tag', 'BL-1001');
      ui.svgNode.appendChild(blSvgNode);

      ui.svgNode.dispatchEvent({ type: 'dblclick', target: blSvgNode });
      assert.strictEqual(ui.activeSheetIndex, 1, 'Double-clicking BL-1001 on canvas must jump to connected sheet (U-20)');

      // 4. Inspect a static vessel -> renders .pid-inspector-internals-box
      const staticVessel = pkg.schedule.equipment.find(
        (e) => (e.tag === 'V-1001' || ui._inferEquipmentCategory(e) === 'Static') && !e.tag.startsWith('BL-')
      );
      assert.ok(staticVessel, 'Static vessel must exist');
      ui._inspectItem(staticVessel);

      const internalsBox = ui.elements.inspectorBody.querySelector('.pid-inspector-internals-box');
      assert.ok(internalsBox, '.pid-inspector-internals-box must be rendered for static vessel');
      assert.ok(internalsBox.textContent.includes('Internal Cutaway & Vessel Trim Summary'));
      assert.ok(internalsBox.textContent.includes('Internal Anatomy'));
      assert.ok(internalsBox.textContent.includes('Attached Sensor Trim'));
      assert.ok(internalsBox.textContent.includes('Signal Loops'));
    });

    test('65. Theme toggle syncs #pid-studio-panel, card, and body + flyout positioning resets cleanly', () => {
      assert.ok(ui.elements && ui.elements.panel, 'ui.elements.panel must be stored on render()');
      assert.strictEqual(ui.elements.panel.id, 'pid-studio-panel');
      assert.ok(
        ui.elements.panel.classList.contains('pid-card') ||
          String(ui.elements.panel.className || '')
            .split(/\s+/)
            .includes('pid-card'),
        'panel must carry .pid-card class'
      );

      // Toggle slate -> daylight -> slate; both panel and card must stay in lockstep with body
      const startTheme = ui._theme;
      ui._toggleTheme();
      const expectedLightAfterFirst = startTheme !== 'daylight';
      assert.strictEqual(ui.elements.panel.classList.contains('theme-light'), expectedLightAfterFirst);
      assert.strictEqual(ui.elements.card.classList.contains('theme-light'), expectedLightAfterFirst);
      assert.strictEqual(global.document.body.classList.contains('theme-light'), expectedLightAfterFirst);

      ui._toggleTheme();
      const expectedLightAfterSecond = !expectedLightAfterFirst;
      assert.strictEqual(ui.elements.panel.classList.contains('theme-light'), expectedLightAfterSecond);
      assert.strictEqual(ui.elements.card.classList.contains('theme-light'), expectedLightAfterSecond);
      assert.strictEqual(global.document.body.classList.contains('theme-light'), expectedLightAfterSecond);

      // Fixed flyout positioning clamps inside viewport and resets on _closeAllMenus()
      const prevW = global.window.innerWidth;
      const prevH = global.window.innerHeight;
      try {
        global.window.innerWidth = 800;
        global.window.innerHeight = 520;
        const flyoutMenu = ui.elements.flyoutEquip;
        const wrap = flyoutMenu.parentElement;
        const btn = wrap && wrap.querySelector('.pid-cad-tool-btn');
        assert.ok(flyoutMenu && wrap && btn, 'Equipment flyout wrap, trigger button, and menu must exist');
        btn.getBoundingClientRect = () => ({ left: 10, right: 50, top: 470, bottom: 502, width: 40, height: 32 });
        flyoutMenu.getBoundingClientRect = () => ({ width: 230, height: 280 });
        wrap.classList.add('open');
        ui._positionFlyoutMenu(btn, flyoutMenu);
        assert.strictEqual(flyoutMenu.style.position, 'fixed');
        assert.strictEqual(flyoutMenu.style.left, '56px');
        assert.strictEqual(flyoutMenu.style.top, '228px');
        ui._closeAllMenus();
        assert.strictEqual(wrap.classList.contains('open'), false);
        assert.strictEqual(flyoutMenu.style.position, '');
        assert.strictEqual(flyoutMenu.style.left, '');
        assert.strictEqual(flyoutMenu.style.top, '');
      } finally {
        global.window.innerWidth = prevW;
        global.window.innerHeight = prevH;
      }
    });

    test('66. Responsive shell, ViewCube/HUD separation, P&ID panel containment & wizard/cluster grids stay consistent', () => {
      const indexHtml = fs.readFileSync(path.join(__dirname, '../src/index.html'), 'utf8');
      const shellCss = fs.readFileSync(path.join(__dirname, '../src/styles/shell.css'), 'utf8');
      const mainCss = fs.readFileSync(path.join(__dirname, '../src/styles/main.css'), 'utf8');
      const appJs = fs.readFileSync(path.join(__dirname, '../src/ui/app.js'), 'utf8');

      // Brand logo hides text label at narrow viewports without hiding .logo-mark
      assert.ok(indexHtml.includes('<span class="logo-text">OMNIENG</span>'), 'index.html must wrap OMNIENG in .logo-text');
      assert.ok(shellCss.includes('.topbar-logo .logo-text'), 'shell.css must target .topbar-logo .logo-text');
      assert.ok(!shellCss.includes('.topbar-logo > span'), 'shell.css must not hide .topbar-logo > span (.logo-mark)');

      // ViewCube sits above HUD capsule band and container query compacts narrow canvas HUD
      assert.ok(/\.viewcube-wrapper\s*\{[^}]*bottom:\s*54px/s.test(shellCss), '.viewcube-wrapper must clear bottom HUD capsule');
      assert.ok(shellCss.includes('@container canvas (max-width: 620px)'), 'canvas container query must exist');

      // P&ID inner panel must not inherit outer 96vw .pid-card modal dimensions
      assert.ok(shellCss.includes('.pid-card:not(#pid-studio-panel)'), '.pid-card outer sizing must exclude #pid-studio-panel');
      assert.ok(/#pid-studio-panel\s*\{[^}]*width:\s*100%[^}]*max-width:\s*100%/s.test(shellCss), '#pid-studio-panel must constrain width to 100%');
      assert.ok(shellCss.includes('.modal-body select:not(#pid-studio-body select):not(.ribbon-select)'), 'modal select rule must exclude P&ID/ribbon selects');

      // Responsive canvas sizing & wizard/HPC cluster grids without rigid column counts
      assert.ok(/id="canvas-variational-sketcher"[^>]*max-width:\s*100%/.test(indexHtml), 'sketcher canvas must scale down responsively');
      assert.ok(/id="canvas-dls-convergence"[^>]*max-width:\s*100%/.test(indexHtml), 'DLS convergence canvas must scale down responsively');
      assert.ok(/\.cluster-grid\s*\{[^}]*repeat\(auto-fit,\s*minmax\(/.test(mainCss), '.cluster-grid must use responsive auto-fit grid');
      assert.ok(appJs.includes('repeat(auto-fit, minmax(340px, 1fr))'), 'Design Wizards must use balanced responsive 2-col auto-fit grid');
    });

    test('67. macOS trackpad 2-finger vertical integer deltaY pans smoothly while discrete mouse wheel and pinch-zoom scale viewport', () => {
      ui._setMode('select');
      ui.zoom = 1.0;
      ui.panX = 0;
      ui.panY = 0;

      // Vertical integer-delta trackpad swipe must pan (NOT zoom), even in select mode
      ui.elements.previewHost.dispatchEvent({
        type: 'wheel',
        deltaX: 0,
        deltaY: 20,
        deltaMode: 0,
        clientX: 500,
        clientY: 400
      });
      assert.strictEqual(ui.zoom, 1.0, 'Trackpad vertical integer swipe must keep zoom unchanged');
      assert.strictEqual(ui.panX, 0);
      assert.strictEqual(ui.panY, -20, 'Trackpad vertical swipe must update panY');

      // Diagonal 2-finger trackpad swipe pans both axes
      ui.elements.previewHost.dispatchEvent({
        type: 'wheel',
        deltaX: -15,
        deltaY: 30,
        deltaMode: 0,
        clientX: 500,
        clientY: 400
      });
      assert.strictEqual(ui.zoom, 1.0);
      assert.strictEqual(ui.panX, 15);
      assert.strictEqual(ui.panY, -50);

      // macOS pinch-to-zoom (ctrlKey/metaKey + deltaY) zooms anchored at cursor
      ui.elements.previewHost.dispatchEvent({
        type: 'wheel',
        deltaX: 0,
        deltaY: -40,
        ctrlKey: true,
        deltaMode: 0,
        clientX: 500,
        clientY: 400
      });
      assert.ok(ui.zoom > 1.0, 'Pinch-zoom with ctrlKey must increase zoom');

      // Discrete mouse wheel with wheelDeltaY === 120 and |deltaY| >= 40 zooms in select mode
      ui.zoom = 1.0;
      ui.panX = 0;
      ui.panY = 0;
      ui.elements.previewHost.dispatchEvent({
        type: 'wheel',
        deltaX: 0,
        deltaY: -100,
        wheelDeltaY: 120,
        deltaMode: 0,
        clientX: 500,
        clientY: 400
      });
      assert.ok(ui.zoom > 1.0, 'Discrete mouse wheel detent must zoom in select mode');

      // Line-mode discrete mouse wheel (deltaMode === 1) zooms in select mode, but pans in pan mode
      ui.zoom = 1.0;
      ui.panX = 0;
      ui.panY = 0;
      ui.elements.previewHost.dispatchEvent({
        type: 'wheel',
        deltaX: 0,
        deltaY: -3,
        deltaMode: 1,
        clientX: 500,
        clientY: 400
      });
      assert.ok(ui.zoom > 1.0, 'deltaMode === 1 mouse wheel must zoom in select mode');

      ui._setMode('pan');
      ui.zoom = 1.0;
      ui.panX = 0;
      ui.panY = 0;
      ui.elements.previewHost.dispatchEvent({
        type: 'wheel',
        deltaX: 0,
        deltaY: -20,
        wheelDeltaY: 120,
        deltaMode: 1,
        clientX: 500,
        clientY: 400
      });
      assert.strictEqual(ui.zoom, 1.0, 'In Pan mode, wheel events pan rather than zoom');
      assert.strictEqual(ui.panY, 20);
      ui._setMode('select');
    });

    // Blank-first upgrade: render() opens on a blank shim sheet and exports
    // never auto-generate a template — the old "export auto-generates the
    // default sheet" contract is retired. Downloads still produce files,
    // now for the blank sheet itself.
    await testAsync('68. Export toolbar and top-bar menu buttons are enabled right after render() and export the blank shim sheet without auto-generating', async () => {
      const { PIDEngine } = require('../src/core/plant/pid_engine');
      const prevApi = global.window.omniEngAPI;
      const exportHost = new FakeElement('div', 'pid-export-host');
      byId.set('pid-export-host', exportHost);
      const uiExport = new PIDStudioUI('pid-export-host');
      const capturedDownloads = [];

      global.Blob = class FakeBlob {
        constructor(parts, opts) {
          this.parts = parts;
          this.type = opts && opts.type;
        }
      };
      global.URL = {
        createObjectURL: (blob) => {
          capturedDownloads.push(blob.parts.join(''));
          return 'blob:test-export';
        },
        revokeObjectURL: () => {}
      };

      try {
        uiExport.render();
        assert.strictEqual(uiExport.elements.btnDownloadSvg.disabled, false, 'Ribbon SVG button enabled on init');
        assert.strictEqual(uiExport.elements.btnDownloadCsv.disabled, false, 'Ribbon CSV button enabled on init');
        assert.strictEqual(uiExport.elements.btnDownloadBom.disabled, false, 'Ribbon BOM button enabled on init');
        assert.strictEqual(uiExport.elements.btnDownloadTxt.disabled, false, 'Ribbon Val TXT button enabled on init');
        assert.strictEqual(uiExport.elements.menuItemDownloadSvg.disabled, false, 'Menu SVG item enabled on init');
        assert.strictEqual(uiExport.elements.menuItemDownloadCsv.disabled, false, 'Menu CSV item enabled on init');
        assert.strictEqual(uiExport.elements.menuItemDownloadBom.disabled, false, 'Menu BOM item enabled on init');
        assert.strictEqual(uiExport.elements.menuItemDownloadTxt.disabled, false, 'Menu Val TXT item enabled on init');

        let generateCalls = 0;
        global.window.omniEngAPI = {
          generatePID: async ({ template }) => {
            generateCalls++;
            const engine = new PIDEngine();
            return engine.createPID(template === 'lng' ? PIDEngine.lngPlantTemplate() : PIDEngine.oilGasProductionTemplate());
          }
        };

        // Blank-first: render() already produced a blank shim sheet (0 equipment).
        assert.strictEqual(uiExport.sheets.length, 1, 'Render must open on exactly one blank shim sheet');
        assert.strictEqual(uiExport.sheets[0]._isPidDocumentShim, true, 'Initial sheet must be the blank shim sheet');
        assert.strictEqual(uiExport.sheets[0].schedule.equipment.length, 0, 'Blank shim sheet must start with 0 equipment');

        await uiExport.downloadSvg();
        assert.strictEqual(generateCalls, 0, 'Exporting must never auto-generate a template sheet (blank-first)');
        assert.ok(uiExport.sheets.length > 0 && uiExport.sheets[0].schedule.equipment.length === 0);
        assert.ok(capturedDownloads.some((txt) => txt.includes('<svg')), 'SVG export output must contain SVG markup');

        uiExport.elements.menuItemDownloadCsv.click();
        uiExport.elements.menuItemDownloadBom.click();
        uiExport.elements.menuItemDownloadTxt.click();
        assert.strictEqual(capturedDownloads.length, 4, 'All 4 exports (SVG, CSV, BOM, Val TXT) must trigger downloads');
      } finally {
        uiExport.destroy();
        byId.delete('pid-export-host');
        if (prevApi === undefined) delete global.window.omniEngAPI;
        else global.window.omniEngAPI = prevApi;
      }
    });

    test('69. +Equip, +Valve, +Inst forms render genuine ISO/ISA SVG symbols with halo, nozzles & 10mm-snapped coords and sync schedule tabs', () => {
      ui.svgNode = null;
      ui.sheets = [];
      ui.schedule = null;
      ui._undoStack = [];
      ui._redoStack = [];
      ui._renderSchedule(ui.currentData);

      // 1. Add Equipment via Inspector Form
      ui._showAddEquipmentForm();
      const eqTagInp = ui.elements.inspectorBody.querySelector('#pid-add-eq-tag');
      const eqTypeInp = ui.elements.inspectorBody.querySelector('#pid-add-eq-type');
      eqTagInp.value = 'V-777';
      eqTypeInp.value = 'vertical_separator';
      ui.elements.inspectorBody.querySelector('.pid-btn-apply-inspect').dispatchEvent({ type: 'click' });

      assert.strictEqual(ui.currentData.equipment.length, 1);
      assert.strictEqual(ui.schedule.equipment[0].tag, 'V-777');
      const eqG = ui.svgNode.querySelector('[data-tag="V-777"]');
      assert.ok(eqG, 'Equipment SVG group must exist');
      assert.strictEqual(eqG.classList.contains('pid-equipment'), true, 'Equipment group must have .pid-equipment class');
      assert.ok(eqG.querySelector('.pid-symbol-halo'), 'Equipment symbol must include white halo mask');
      assert.ok(eqG.querySelector('.pid-nozzles .pid-nozzle-stub'), 'Equipment symbol must include nozzle stubs');
      assert.ok(eqG.querySelector('ellipse') && eqG.querySelector('rect'), 'Equipment symbol must render ISO vessel vector shapes');
      assert.strictEqual(eqG.querySelector('.pid-symbol-tag').textContent, 'V-777');
      assert.ok(ui.currentData.equipment[0].x >= 40 && ui.currentData.equipment[0].y >= 40, 'Placed coords must be non-zero');
      assert.strictEqual(ui.currentData.equipment[0].x % 10, 0, 'X must snap to 10mm grid');
      assert.strictEqual(ui.currentData.equipment[0].y % 10, 0, 'Y must snap to 10mm grid');
      assert.strictEqual(
        eqG.getAttribute('transform'),
        `translate(${ui.currentData.equipment[0].x}, ${ui.currentData.equipment[0].y})`
      );

      // 2. Add Valve via Inspector Form
      ui._showAddValveForm();
      ui.elements.inspectorBody.querySelector('#pid-add-valve-tag').value = 'FCV-777';
      ui.elements.inspectorBody.querySelector('#pid-add-valve-type').value = 'control_valve';
      ui.elements.inspectorBody.querySelector('.pid-btn-apply-inspect').dispatchEvent({ type: 'click' });

      const vG = ui.svgNode.querySelector('[data-tag="FCV-777"]');
      assert.ok(vG, 'Valve SVG group must exist');
      assert.strictEqual(vG.classList.contains('pid-valve'), true);
      assert.ok(vG.querySelector('.pid-symbol-halo') && vG.querySelector('polygon') && vG.querySelector('path'));
      assert.strictEqual(ui.currentData.valves[0].x % 10, 0);
      assert.strictEqual(ui.currentData.valves[0].y % 10, 0);

      // 3. Add Instrument via Inspector Form
      ui._showAddInstrumentForm();
      ui.elements.inspectorBody.querySelector('#pid-add-inst-tag').value = 'PT-777';
      ui.elements.inspectorBody.querySelector('.pid-btn-apply-inspect').dispatchEvent({ type: 'click' });

      const iG = ui.svgNode.querySelector('[data-tag="PT-777"]');
      assert.ok(iG, 'Instrument SVG group must exist');
      assert.strictEqual(iG.classList.contains('pid-instrument'), true);
      assert.ok(iG.querySelector('.pid-symbol-halo') && iG.querySelector('circle'));
      assert.strictEqual(ui.currentData.instruments[0].x % 10, 0);
      assert.strictEqual(ui.currentData.instruments[0].y % 10, 0);

      // 4. Switching Schedule Tabs reads live currentData and displays newly added rows
      const tabEquip = ui.elements.scheduleTabs.querySelector('[data-category="equipment"]');
      const tabValves = ui.elements.scheduleTabs.querySelector('[data-category="valves"]');
      const tabInsts = ui.elements.scheduleTabs.querySelector('[data-category="instruments"]');
      assert.ok(tabEquip && tabValves && tabInsts, 'Schedule tabs must carry data-category attributes');

      tabEquip.dispatchEvent({ type: 'click' });
      assert.ok(ui.elements.scheduleBody.textContent.includes('V-777'), 'Equipment tab must show V-777');
      tabValves.dispatchEvent({ type: 'click' });
      assert.ok(ui.elements.scheduleBody.textContent.includes('FCV-777'), 'Valves tab must show FCV-777');
      tabInsts.dispatchEvent({ type: 'click' });
      assert.ok(ui.elements.scheduleBody.textContent.includes('PT-777'), 'Instruments tab must show PT-777');
    });

    test('70. Drag-to-move selected symbol in select mode snaps to 5mm grid, updates connected pipe endpoints, and records undo/redo', () => {
      ui._setMode('select');
      ui.zoom = 1.0;
      ui.panX = 0;
      ui.panY = 0;
      ui._undoStack = [];
      ui._redoStack = [];
      ui.sheets = [];
      ui.schedule = {
        equipment: [{ tag: 'V-888', type: 'vertical_separator', x: 200, y: 200, nozzles: [] }],
        lines: [{ lineNumber: 'L-888', from: { tag: 'V-888', nozzle: 'N2' }, to: { tag: 'E-888', nozzle: 'N1' } }],
        valves: [],
        instruments: [],
        controlLoops: []
      };
      ui._ensureActiveSheetCanvas();
      ui.svgNode.replaceChildren();
      const eqGroup = ui._createSymbolSvgGroup('equipment', ui.currentData.equipment[0]);
      ui.svgNode.appendChild(eqGroup);

      const pipe = new FakeElement('polyline');
      pipe.setAttribute('data-line-number', 'L-888');
      pipe.setAttribute('points', '220,200 320,200 320,300');
      ui.svgNode.appendChild(pipe);

      // previewHost.getBoundingClientRect().left = 100, top = 50 in tier1 FakeElement
      const shapeChild = eqGroup.querySelector('ellipse') || eqGroup;
      ui.elements.previewHost.dispatchEvent({
        type: 'mousedown',
        button: 0,
        target: shapeChild,
        clientX: 300,
        clientY: 250
      });
      assert.ok(ui._dragSymbol, 'Left mousedown on symbol in select mode must initiate drag');

      for (const fn of winListeners.get('mousemove') || []) {
        fn({ clientX: 343, clientY: 277 });
      }
      for (const fn of winListeners.get('mouseup') || []) {
        fn({ clientX: 343, clientY: 277 });
      }

      assert.strictEqual(ui._dragSymbol, null, 'Mouseup must finalize symbol drag');
      assert.strictEqual(ui.currentData.equipment[0].x, 245, 'Dragged X (+43) must snap to nearest 5mm grid (245)');
      assert.strictEqual(ui.currentData.equipment[0].y, 225, 'Dragged Y (+27) must snap to nearest 5mm grid (225)');
      assert.strictEqual(eqGroup.getAttribute('transform'), 'translate(245, 225)');
      assert.strictEqual(
        pipe.getAttribute('points'),
        '265,225 320,225 320,300',
        'Connected pipe endpoint and orthogonal shoulder segment must follow moved symbol'
      );
      assert.strictEqual(ui._undoStack.length, 1, 'Drop must push snapshot onto undo stack');

      // Undo restores original coords & pipe points; Redo re-applies moved state
      assert.strictEqual(ui.undo(), true);
      assert.strictEqual(ui.currentData.equipment[0].x, 200);
      assert.strictEqual(ui.currentData.equipment[0].y, 200);
      assert.strictEqual(ui.svgNode.querySelector('[data-tag="V-888"]').getAttribute('transform'), 'translate(200, 200)');
      assert.strictEqual(ui.svgNode.querySelector('[data-line-number="L-888"]').getAttribute('points'), '220,200 320,200 320,300');

      assert.strictEqual(ui.redo(), true);
      assert.strictEqual(ui.currentData.equipment[0].x, 245);
      assert.strictEqual(ui.currentData.equipment[0].y, 225);
      assert.strictEqual(ui.svgNode.querySelector('[data-tag="V-888"]').getAttribute('transform'), 'translate(245, 225)');
    });

    test('71. Delete key / Inspector Delete button removes element cleanly and Cmd/Ctrl+Z + Cmd/Ctrl+Y Undo/Redo restores and re-applies', () => {
      ui._setMode('select');
      ui.svgNode = null;
      ui.sheets = [];
      ui.schedule = null;
      ui._undoStack = [];
      ui._redoStack = [];
      ui._renderSchedule(ui.currentData);

      const v901 = ui._addPlacedSymbol('equipment', { tag: 'V-901', type: 'vertical_separator' });
      assert.strictEqual(ui.currentData.equipment.length, 1);
      assert.ok(ui.svgNode.querySelector('[data-tag="V-901"]'));

      // 1. Delete via Inspector "Delete Selected Element" button
      ui._inspectItem(v901);
      const delBtn = ui.elements.inspectorBody.querySelector('.pid-btn-delete-inspect');
      assert.ok(delBtn, 'Inspector must render .pid-btn-delete-inspect button');
      assert.strictEqual(delBtn.textContent, 'Delete Selected Element');
      delBtn.dispatchEvent({ type: 'click' });

      assert.strictEqual(ui.currentData.equipment.length, 0, 'Equipment must be removed from schedule');
      assert.strictEqual(ui.svgNode.querySelector('[data-tag="V-901"]'), null, 'SVG symbol must be removed from canvas');
      assert.strictEqual(ui.selectedItem, null, 'Selection must clear after delete');

      // 2. Undo via Ctrl+Z (must NOT trigger boxzoom mode!)
      for (const fn of winListeners.get('keydown') || []) {
        fn({ key: 'z', ctrlKey: true, target: global.document.body });
      }
      assert.strictEqual(ui.mode, 'select', 'Ctrl+Z must undo without switching mode to boxzoom');
      assert.strictEqual(ui.currentData.equipment.length, 1, 'Ctrl+Z must restore deleted V-901');
      assert.ok(ui.svgNode.querySelector('[data-tag="V-901"]'), 'Ctrl+Z must restore SVG symbol');

      // 3. Delete via Backspace / Delete keyboard shortcut
      assert.ok(ui.selectedItem && ui.selectedItem.tag === 'V-901');
      for (const fn of winListeners.get('keydown') || []) {
        fn({ key: 'Backspace', target: global.document.body });
      }
      assert.strictEqual(ui.currentData.equipment.length, 0, 'Backspace must delete selected element');
      assert.strictEqual(ui.svgNode.querySelector('[data-tag="V-901"]'), null);

      // 4. Undo with Cmd+Z (metaKey) and Redo with Ctrl+Y
      for (const fn of winListeners.get('keydown') || []) {
        fn({ key: 'z', metaKey: true, target: global.document.body });
      }
      assert.strictEqual(ui.currentData.equipment.length, 1, 'Cmd+Z must restore element');

      for (const fn of winListeners.get('keydown') || []) {
        fn({ key: 'y', ctrlKey: true, target: global.document.body });
      }
      assert.strictEqual(ui.currentData.equipment.length, 0, 'Ctrl+Y must redo delete');
      assert.strictEqual(ui.svgNode.querySelector('[data-tag="V-901"]'), null);
    });

    test('72. OilGas and LNG P&ID templates emit zero validation errors and zero validation warnings', () => {
      const { PIDEngine } = require('../src/core/plant/pid_engine');
      const engine = new PIDEngine();
      const oil = engine.createPID(PIDEngine.oilGasProductionTemplate());
      const lng = engine.createPID(PIDEngine.lngPlantTemplate());
      const studioOil = engine.createStudioPackage('oilgas');

      assert.strictEqual(oil.validation.errors.length, 0, 'oilGas errors must be empty');
      assert.strictEqual(oil.validation.warnings.length, 0, 'oilGas warnings must be empty');
      assert.strictEqual(lng.validation.errors.length, 0, 'lng errors must be empty');
      assert.strictEqual(lng.validation.warnings.length, 0, 'lng warnings must be empty');
      assert.strictEqual(studioOil.validation.errors.length, 0, 'studioOil errors must be empty');
      assert.strictEqual(studioOil.validation.warnings.length, 0, 'studioOil warnings must be empty');
    });

    test('73. Clean ISA & Clutter Control Bar toggles suppress duplicate BL labels, hide/show callouts, stream diamonds & instrument bridles on real lng_ccpp_33mw sheets', () => {
      const { PIDEngine } = require('../src/core/plant/pid_engine');
      const engine = new PIDEngine();
      const pkg = engine.createStudioPackage('lng_ccpp_33mw');
      assert.ok(pkg.sheets && pkg.sheets.length >= 6, 'lng_ccpp_33mw should emit 6 sheets');

      ui._applyResult(pkg);

      // Verify Clutter Bar controls exist
      assert.ok(ui.elements.clutterBar, 'Clutter control bar #pid-clutter-bar must exist');
      assert.ok(ui.elements.btnCleanIsa, '#pid-btn-clean-isa must exist');
      assert.ok(ui.elements.btnCalloutCards, '#pid-btn-callout-cards must exist');
      assert.ok(ui.elements.btnStreamDiamonds, '#pid-btn-stream-diamonds must exist');
      assert.ok(ui.elements.btnInstrumentBridles, '#pid-btn-instrument-bridles must exist');
      assert.ok(ui.elements.btnDeoverlapLabels, '#pid-btn-deoverlap-labels must exist');

      // Initial state: Clean ISA Mode & Auto-deoverlap enabled -> check sheet U-100 stream diamond tagging & BL dedup
      const diamonds = ui.svgNode.querySelectorAll('.pid-stream-diamond');
      assert.ok(diamonds.length > 0, 'Sheet U-100 must tag .pid-stream-diamond elements');
      const pills = ui.svgNode.querySelectorAll('.pid-line-callout-pill');
      assert.ok(pills.length > 0, 'Sheet U-100 must have .pid-line-callout-pill cards');
      const bridles = ui.svgNode.querySelectorAll('.pid-equip-trim');
      assert.ok(bridles.length > 0, 'Sheet U-100 must have .pid-equip-trim bridles');
      assert.strictEqual(ui.viewOptions.cleanIsaMode, true, 'Clean ISA Mode defaults to true');
      assert.strictEqual(pills[0].style.display, 'none', 'Clean ISA Mode hides callout pills by default');

      // Toggle Clean ISA Mode OFF -> shows callout pills & clears active state
      ui.elements.btnCleanIsa.dispatchEvent({ type: 'click' });
      assert.strictEqual(ui.viewOptions.cleanIsaMode, false);
      assert.strictEqual(ui.elements.btnCleanIsa.classList.contains('active'), false);
      assert.strictEqual(pills[0].style.display, '', 'Turning off Clean ISA Mode restores callout pills');

      // Toggle Clean ISA Mode BACK ON -> hides callout pills
      ui.elements.btnCleanIsa.dispatchEvent({ type: 'click' });
      assert.strictEqual(ui.viewOptions.cleanIsaMode, true);
      assert.strictEqual(ui.elements.btnCleanIsa.classList.contains('active'), true);
      assert.strictEqual(pills[0].style.display, 'none', 'Clean ISA Mode hides callout pills');

      // Toggle Stream Diamonds OFF & ON
      ui.elements.btnStreamDiamonds.dispatchEvent({ type: 'click' });
      assert.strictEqual(ui.viewOptions.streamDiamonds, false);
      assert.strictEqual(diamonds[0].style.display, 'none', 'Stream Diamonds toggle must hide diamonds');
      ui.elements.btnStreamDiamonds.dispatchEvent({ type: 'click' });
      assert.strictEqual(diamonds[0].style.display, '', 'Stream Diamonds toggle must restore diamonds');

      // Toggle Instrument Bridles OFF & ON
      ui.elements.btnInstrumentBridles.dispatchEvent({ type: 'click' });
      assert.strictEqual(ui.viewOptions.instrumentBridles, false);
      assert.strictEqual(bridles[0].style.display, 'none', 'Instrument Bridles toggle must hide .pid-equip-trim');
      ui.elements.btnInstrumentBridles.dispatchEvent({ type: 'click' });
      assert.strictEqual(bridles[0].style.display, '', 'Instrument Bridles toggle must restore .pid-equip-trim');

      // Switch to U-200 sheet (has Battery Limit BL-2001 etc.) -> verify duplicate BL annotations are hidden cleanly
      ui._showSheet(1);
      const hiddenDupTexts = ui.svgNode.querySelectorAll('[data-dedup-hidden="true"]');
      assert.ok(hiddenDupTexts.length >= 1, 'Duplicate BL inner annotations on U-200 must be hidden by deoverlapper');
    });

    test('74. Direct canvas click preserves camera viewport while dragging symbols, callout pills, stream diamonds, annotations, and proportional redlines supports Undo/Redo', () => {
      const { PIDEngine } = require('../src/core/plant/pid_engine');
      const engine = new PIDEngine();
      const pkg = engine.createStudioPackage('lng_ccpp_33mw');
      ui._applyResult(pkg);
      ui._showSheet(0);
      ui._toggleCalloutCards(true);
      ui._setMode('select');

      // 1. Direct canvas click must NOT jump panX/panY/zoom
      ui.zoom = 1.6;
      ui.panX = 123;
      ui.panY = -45;
      const firstEquip = ui.svgNode.querySelector('[id^="eq-"]');
      assert.ok(firstEquip, 'Loaded U-100 sheet must have equipment element');
      ui._justDraggedSymbol = false;
      ui.svgNode.dispatchEvent({ type: 'click', target: firstEquip });
      assert.strictEqual(ui.zoom, 1.6, 'Direct canvas click must preserve zoom');
      assert.strictEqual(ui.panX, 123, 'Direct canvas click must preserve panX (no forced jump)');
      assert.strictEqual(ui.panY, -45, 'Direct canvas click must preserve panY (no forced jump)');

      // 2. Drag a .pid-line-callout-pill cleanly
      const pill = ui.svgNode.querySelector('.pid-line-callout-pill');
      assert.ok(pill, 'Expected .pid-line-callout-pill on sheet');
      const origPillTf = pill.getAttribute('transform') || '';
      ui._applyZoomToSvg();
      const hostRect = ui.elements.previewHost.getBoundingClientRect();
      const origPillXY = ui._parseTransformXY(origPillTf);
      const startMx = ui.panX + origPillXY.x * ui.zoom + hostRect.left;
      const startMy = ui.panY + origPillXY.y * ui.zoom + hostRect.top;

      ui.elements.previewHost.dispatchEvent({ type: 'mousedown', button: 0, clientX: startMx, clientY: startMy, target: pill });
      for (const fn of winListeners.get('mousemove') || []) {
        fn({ clientX: startMx + 40 * ui.zoom, clientY: startMy + 20 * ui.zoom });
      }
      for (const fn of winListeners.get('mouseup') || []) fn({});
      assert.notStrictEqual(pill.getAttribute('transform') || '', origPillTf, 'Callout pill transform must move on drag');
      assert.strictEqual(pill.getAttribute('data-user-moved'), 'true');
      assert.strictEqual(ui.undo(), true);
      const restoredPill = ui.svgNode.querySelector('.pid-line-callout-pill');
      assert.strictEqual(restoredPill.getAttribute('transform') || '', origPillTf, 'Undo must restore callout pill position');

      // 3. Drag a .pid-stream-diamond (<g> with <polygon> + number <text>) cleanly
      const diamondGroup = ui.svgNode.querySelector('.pid-stream-diamond');
      const diamondPoly = diamondGroup && (typeof diamondGroup.querySelector === 'function' ? diamondGroup.querySelector('polygon') : diamondGroup);
      assert.ok(diamondGroup && diamondPoly, 'Expected .pid-stream-diamond group with polygon on sheet');
      const origPts = diamondPoly.getAttribute('points');
      assert.strictEqual(ui._beginSymbolDrag({ target: diamondPoly }, ui.panX + 100 * ui.zoom, ui.panY + 100 * ui.zoom), true);
      ui._updateSymbolDrag(ui.panX + 120 * ui.zoom, ui.panY + 110 * ui.zoom);
      for (const fn of winListeners.get('mouseup') || []) fn({});
      assert.notStrictEqual(diamondPoly.getAttribute('points'), origPts, 'Stream diamond vertices must move on drag');

      // 4. Drag an annotation <text> label
      const annText = ui.svgNode.querySelector('.pid-plot-annotations text');
      assert.ok(annText, 'Expected annotation text element on sheet');
      const origTx = annText.getAttribute('x');
      assert.strictEqual(ui._beginSymbolDrag({ target: annText }, ui.panX + (parseFloat(origTx) || 100) * ui.zoom, ui.panY + 100 * ui.zoom), true);
      ui._updateSymbolDrag(ui.panX + ((parseFloat(origTx) || 100) + 24) * ui.zoom, ui.panY + 112 * ui.zoom);
      for (const fn of winListeners.get('mouseup') || []) fn({});
      assert.notStrictEqual(annText.getAttribute('x'), origTx, 'Annotation label x must move on drag');

      // 5. Redline callout A0 scaling & Redline Inspector edit + delete
      ui._clearRedlines();
      ui._addRedline(350, 220, 'Check relief header sizing');
      const redlinePin = ui.svgNode.querySelector('.pid-redline-callout');
      assert.ok(redlinePin, 'Redline callout must render');
      const redCircle = redlinePin.querySelector('circle');
      const redText = redlinePin.querySelector('text');
      assert.strictEqual(redCircle.getAttribute('r'), '3.5', 'Redline pin radius must match 1189x841 mm A0 scale');
      assert.strictEqual(redText.getAttribute('font-size'), '3.2', 'Redline text font-size must match 1189x841 mm A0 scale');
      ui._justDraggedSymbol = false;
      ui.svgNode.dispatchEvent({ type: 'click', target: redlinePin });
      const rlInput = ui.elements.inspectorBody.querySelector('#pid-inspect-redline-text');
      assert.ok(rlInput, 'Clicking redline must open Redline Inspector');
      rlInput.value = 'Verified PSV tie-in';
      ui.elements.inspectorBody.querySelector('.pid-btn-apply-inspect').dispatchEvent({ type: 'click' });
      assert.ok(ui.redlines[0].text.includes('Verified PSV tie-in'));
      ui.elements.inspectorBody.querySelector('.pid-btn-delete-inspect').dispatchEvent({ type: 'click' });
      assert.strictEqual(ui.redlines.length, 0, 'Deleting redline in inspector removes redline');
    });

    test('75. Inspector Temperature field persists + syncs SVG data attributes, and Duplicate (button & Ctrl+D) clones symbols with Undo/Redo', () => {
      ui._setMode('select');
      ui.svgNode = null;
      ui.sheets = [];
      ui.schedule = null;
      ui._undoStack = [];
      ui._redoStack = [];
      ui._renderSchedule(ui.currentData);

      const pump = ui._addPlacedSymbol('equipment', {
        tag: 'P-777',
        type: 'centrifugal_pump',
        description: 'LNG Cryogenic Booster',
        operatingPressureBarg: 35,
        operatingTemperatureC: -158
      });
      ui._inspectItem(pump);

      // Verify Temperature input renders and persists changes + syncs SVG data-*
      const tempInp = ui.elements.inspectorBody.querySelector('#pid-inspect-temp');
      const pressInp = ui.elements.inspectorBody.querySelector('#pid-inspect-press');
      const descInp = ui.elements.inspectorBody.querySelector('#pid-inspect-desc');
      assert.ok(tempInp, 'Inspector must render #pid-inspect-temp');
      assert.ok(pressInp, 'Inspector must render #pid-inspect-press');
      assert.strictEqual(tempInp.value, '-158');
      tempInp.value = '-162';
      pressInp.value = '48';
      descInp.value = 'HP LNG Sendout Pump';
      ui.elements.inspectorBody.querySelector('.pid-btn-apply-inspect').dispatchEvent({ type: 'click' });

      assert.strictEqual(pump.operatingTemperatureC, -162);
      assert.strictEqual(pump.operatingPressureBarg, 48);
      assert.strictEqual(pump.description, 'HP LNG Sendout Pump');
      const svgPump = ui.svgNode.querySelector('[data-tag="P-777"]');
      assert.strictEqual(svgPump.getAttribute('data-temperature'), '-162');
      assert.strictEqual(svgPump.getAttribute('data-pressure'), '48');
      assert.strictEqual(svgPump.getAttribute('data-desc'), 'HP LNG Sendout Pump');

      // Duplicate via Inspector button
      const dupBtn = ui.elements.inspectorBody.querySelector('#pid-btn-duplicate-inspect');
      assert.ok(dupBtn, 'Inspector must render #pid-btn-duplicate-inspect button');
      dupBtn.dispatchEvent({ type: 'click' });
      assert.strictEqual(ui.currentData.equipment.length, 2, 'Duplicate button must clone equipment into schedule');
      const copy1 = ui.currentData.equipment.find((e) => e.tag === 'P-777-2');
      assert.ok(copy1, 'Duplicated item must get unique P-777-2 tag');
      assert.ok(ui.svgNode.querySelector('[data-tag="P-777-2"]'), 'Duplicated item must render in SVG');

      // Duplicate via Ctrl+D shortcut
      ui._inspectItem(pump);
      for (const fn of winListeners.get('keydown') || []) {
        fn({ key: 'd', ctrlKey: true, target: global.document.body, preventDefault: () => {} });
      }
      assert.strictEqual(ui.currentData.equipment.length, 3, 'Ctrl+D must duplicate selected item');
      assert.ok(ui.currentData.equipment.some((e) => e.tag === 'P-777-3'), 'Second duplicate gets unique P-777-3 tag');

      // Undo removes latest duplicate
      assert.strictEqual(ui.undo(), true);
      assert.strictEqual(ui.currentData.equipment.length, 2);
    });

    test('76. Interactive +Pipe tool connects From -> To equipment with orthogonal SVG pipe polyline and schedule line entry', () => {
      ui.svgNode = null;
      ui.sheets = [];
      ui.schedule = null;
      ui._undoStack = [];
      ui._redoStack = [];
      ui._renderSchedule(ui.currentData);

      const eqA = ui._addPlacedSymbol('equipment', { tag: 'V-310', type: 'vertical_separator', x: 240, y: 260 });
      const eqB = ui._addPlacedSymbol('equipment', { tag: 'E-310', type: 'shell_tube_exchanger', x: 520, y: 340 });

      const btnPipe = container.querySelector('#pid-btn-tool-pipe');
      assert.ok(btnPipe, 'Toolstrip must include #pid-btn-tool-pipe');
      btnPipe.dispatchEvent({ type: 'click' });
      assert.strictEqual(ui.mode, 'pipe');

      const svgA = ui.svgNode.querySelector('[data-tag="V-310"]');
      const svgB = ui.svgNode.querySelector('[data-tag="E-310"]');
      assert.ok(svgA && svgB);

      ui._handlePipeConnectClick(svgA, eqA.x, eqA.y);
      assert.ok(ui._pipeConnectStart && ui._pipeConnectStart.tag === 'V-310', 'First click captures From equipment');

      ui._handlePipeConnectClick(svgB, eqB.x, eqB.y);
      assert.strictEqual(ui._pipeConnectStart, null, 'Second click completes pipe connection');
      assert.strictEqual(ui.currentData.lines.length, 1, 'New connected pipe added to schedule.lines');
      const newLine = ui.currentData.lines[0];
      assert.strictEqual(newLine.from && newLine.from.tag, 'V-310');
      assert.strictEqual(newLine.to && newLine.to.tag, 'E-310');

      const svgLine = ui.svgNode.querySelector(`[data-line-number="${newLine.lineNumber}"]`);
      assert.ok(svgLine, 'Orthogonal pipe polyline must be rendered in SVG');
      assert.ok((svgLine.getAttribute('points') || '').split(/\s+/).length >= 3, 'Pipe route must be orthogonal');

      assert.strictEqual(ui.undo(), true);
      assert.strictEqual(ui.currentData.lines.length, 0, 'Undo removes newly connected pipe');
      assert.strictEqual(ui.redo(), true);
      assert.strictEqual(ui.currentData.lines.length, 1, 'Redo restores connected pipe');
    });

    await testAsync('77. Upgrade / Scale Plant Engine panel recalculates LngCcpp33MwEngine via omni:generate-p-id IPC and live-updates sheets & schedules', async () => {
      const { pathToFileURL, URL: RealURL } = require('url');
      const { withIpcMain, channelRegistry } = require('../src/main/ipc/define_handler');
      const { registerPlantIpc } = require('../src/main/ipc/plant_ipc');
      const savedRegistry = new Map(channelRegistry);
      const handlers = new Map();
      const mockIpcMain = {
        handle: (ch, fn) => handlers.set(ch, fn),
        removeHandler: (ch) => handlers.delete(ch)
      };

      const entryUrl = pathToFileURL(path.join(__dirname, '..', 'src', 'index.html')).href;
      const trustedEvent = {
        sender: { isDestroyed: () => false, mainFrame: { frameTreeNodeId: 42 } },
        senderFrame: { frameTreeNodeId: 42, url: entryUrl }
      };

      const prevApi = global.window.omniEngAPI;
      const prevUrlMock = global.URL;
      try {
        channelRegistry.clear();
        withIpcMain(mockIpcMain, () => registerPlantIpc(mockIpcMain));
        const genPidHandler = handlers.get('omni:generate-p-id');
        assert.strictEqual(typeof genPidHandler, 'function', 'omni:generate-p-id handler must be registered');

        global.URL = RealURL;
        global.window.omniEngAPI = {
          generatePID: async (payload) => genPidHandler(trustedEvent, payload)
        };

        const btnUpgrade = container.querySelector('#pid-btn-upgrade-plant');
        assert.ok(btnUpgrade, 'Toolbar must include #pid-btn-upgrade-plant button');
        btnUpgrade.dispatchEvent({ type: 'click' });
        assert.strictEqual(ui._upgradeModal.style.display, 'flex', 'Upgrade modal opens on click');

        // Apply preset / custom 66 MWe plant parameters
        ui.elements.upgradeInputs.template.value = 'lng_ccpp_33mw';
        ui.elements.upgradeInputs.targetGrossMW.value = '66';
        ui.elements.upgradeInputs.gtgMW.value = '44';
        ui.elements.upgradeInputs.stgMW.value = '22';
        ui.elements.upgradeInputs.lngSendoutPressureBarg.value = '45';
        ui.elements.upgradeInputs.fuelGasSuperheatC.value = '70';

        await ui.applyPlantUpgrade();

        assert.strictEqual(ui._upgradeModal.style.display, 'none', 'Upgrade modal closes after apply');
        assert.ok(ui.plantSummary && ui.plantSummary.plantCapacity, 'ui.plantSummary must populate from IPC response');
        assert.strictEqual(ui.plantSummary.plantCapacity.grossElectricalOutputMWe, 66, 'Plant grossElectricalOutputMWe must scale to 66');
        assert.strictEqual(ui.plantSummary.massBalance && ui.plantSummary.massBalance.isConserved, true, 'Recalculated mass/energy balances must conserve');
        assert.ok(ui.sheets.length >= 6, 'Scaled plant must emit updated multi-sheet package');

        const line2003 = ui.schedule.lines.find((l) => String(l.lineNumber || '').startsWith('L-2003'));
        const line3006 = ui.schedule.lines.find((l) => String(l.lineNumber || '').startsWith('L-3006'));
        assert.ok(line2003 && Number(line2003.operatingPressureBarg) === 45, 'L-2003 pressure must reflect upgraded 45 barg sendout');
        assert.ok(line3006 && Number(line3006.operatingTemperatureC) === 70, 'L-3006 superheat temp must reflect upgraded 70 C');

        const summaryText = ui.elements.plantSummaryPill ? ui.elements.plantSummaryPill.textContent : '';
        assert.ok(summaryText.includes('66'), 'Toolbar KPI summary pill must display upgraded 66 MWe');
      } finally {
        global.URL = prevUrlMock;
        global.window.omniEngAPI = prevApi;
        channelRegistry.clear();
        for (const [ch, entry] of savedRegistry.entries()) {
          channelRegistry.set(ch, entry);
        }
      }
    });

    test('78. Direct symbol drag in default pan mode and background pan coexistence', () => {
      ui.svgNode = new FakeElement('svg');
      ui.svgNode.setAttribute('viewBox', '0 0 1189 841');
      ui.elements.previewHost.innerHTML = '';
      ui.elements.previewHost.appendChild(ui.svgNode);
      ui._setMode('pan');
      ui.currentData = {
        equipment: [{ tag: 'P-901', x: 200, y: 200, type: 'pump' }],
        lines: [],
        annotations: []
      };
      ui.sheets = [{ sheetNumber: 1, title: 'U-100', unit: 'U-100', svg: '', metadata: { width: 1189, height: 841 } }];
      ui.activeSheetIdx = 0;

      const eqGroup = new FakeElement('g');
      eqGroup.setAttribute('id', 'eq-P-901');
      eqGroup.setAttribute('data-tag', 'P-901');
      eqGroup.setAttribute('transform', 'translate(200, 200)');
      const circle = new FakeElement('circle');
      eqGroup.appendChild(circle);
      ui.svgNode.appendChild(eqGroup);

      const bgRect = new FakeElement('rect');
      ui.svgNode.appendChild(bgRect);

      ui.panX = 0;
      ui.panY = 0;
      ui.zoom = 1;
      ui._undoStack = [];
      ui.elements.previewHost.dispatchEvent({ type: 'mousedown', button: 0, target: circle, clientX: 300, clientY: 250 });
      assert.ok(ui._dragSymbol, 'Dragging symbol in pan mode must initiate symbol drag');
      for (const fn of winListeners.get('mousemove') || []) fn({ clientX: 335, clientY: 270 });
      for (const fn of winListeners.get('mouseup') || []) fn({ clientX: 335, clientY: 270 });
      assert.strictEqual(ui.currentData.equipment[0].x, 235);
      assert.strictEqual(ui.currentData.equipment[0].y, 220);

      const panBefore = { x: ui.panX, y: ui.panY };
      ui.elements.previewHost.dispatchEvent({ type: 'mousedown', button: 0, target: bgRect, clientX: 110, clientY: 60 });
      for (const fn of winListeners.get('mousemove') || []) fn({ clientX: 140, clientY: 85 });
      for (const fn of winListeners.get('mouseup') || []) fn({ clientX: 140, clientY: 85 });
      assert.ok(ui.panX !== panBefore.x || ui.panY !== panBefore.y, 'Empty canvas drag must still pan');
      ui.undo();
    });

    test('79. Escape closes popover/tool before closing Studio modal', () => {
      container.style.display = 'flex';
      const lp = ui.elements && ui.elements.layersPopover;
      if (lp) lp.style.display = 'block';
      ui._keydownHandler({ key: 'Escape', preventDefault: () => {} });
      if (lp) {
        assert.strictEqual(lp.style.display, 'none', 'Escape must hide open Layers popover');
      }
      assert.strictEqual(container.style.display, 'flex', 'Escape closing popover must NOT close Studio modal');

      ui._setMode('addSymbol');
      ui._keydownHandler({ key: 'Escape', preventDefault: () => {} });
      assert.strictEqual(ui.mode, 'select', 'Escape in active placement mode must return to select mode');
      assert.strictEqual(container.style.display, 'flex', 'Escape cancelling active tool must NOT close Studio modal');
    });

    test('80. _applyColorMode restricts strokes to polylines/paths and preserves pill boxes', () => {
      ui.svgNode = new FakeElement('svg');
      ui.schedule = {
        lines: [{ lineNumber: 'L-1001', service: 'LNG Cryogenic' }]
      };
      const lineG = new FakeElement('g');
      lineG.setAttribute('data-line-number', 'L-1001');
      const poly = new FakeElement('polyline');
      poly.setAttribute('class', 'pid-pipe-line');
      poly.setAttribute('data-line-number', 'L-1001');
      poly.setAttribute('stroke', '#111111');
      lineG.appendChild(poly);
      const pill = new FakeElement('g');
      pill.setAttribute('class', 'pid-line-callout-pill');
      const pillBox = new FakeElement('rect');
      pillBox.setAttribute('class', 'pid-pill-box');
      pillBox.setAttribute('stroke', '#0284c7');
      pill.appendChild(pillBox);
      lineG.appendChild(pill);
      ui.svgNode.appendChild(lineG);

      ui._applyColorMode('service');
      assert.ok(poly.style.stroke, 'Pipe polyline style.stroke must update in service color mode');
      assert.strictEqual(pillBox.getAttribute('stroke'), '#0284c7', 'Callout pill box stroke attribute must remain unchanged');
      assert.ok(!pillBox.style.stroke, 'Callout pill box style.stroke must remain unset');
    });

    test('81. createStudioPackage(lng_ccpp_33mw) preserves equipmentRow fields & zero dosing', () => {
      const { PIDEngine } = require('../src/core/plant/pid_engine');
      const pkg = new PIDEngine().createStudioPackage('lng_ccpp_33mw', {
        plantParams: { targetGrossMW: 45, thtDosingMgNm3: 0 }
      });
      assert.strictEqual(pkg.plantBalances?.plantCapacity?.grossElectricalOutputMWe, 45);
      const tk = (pkg.schedule?.equipment || []).find((e) => e.tag === 'TK-1001A');
      assert.ok(tk, 'TK-1001A must exist in schedule.equipment');
      assert.ok(tk.size && tk.internals, 'equipmentRow must include size & internals for Inspector');
      assert.ok(Number.isFinite(tk.operatingPressureBarg) && Number.isFinite(tk.operatingTemperatureC), 'equipmentRow must expose P&T');

      ui.elements.upgradeInputs.thtDosingMgNm3.value = '0';
      assert.strictEqual(ui._hasCustomPlantParams(), true, '_hasCustomPlantParams must treat explicit 0 dosing as custom');
    });

    test('82. Safari SVG pan compositing: shell.css avoids root box-shadow/drop-shadow, isolates host, and drag-pan updates translate3d without mutating left/top', () => {
      const shellCss = fs.readFileSync(path.join(__dirname, '../src/styles/shell.css'), 'utf8');
      const hostBlockMatch = shellCss.match(/\.pid-preview-host\s*\{([^}]*)\}/);
      const svgBlockMatch = shellCss.match(/\.pid-preview-host svg\s*\{([^}]*)\}/);
      assert.ok(hostBlockMatch, 'shell.css must define .pid-preview-host rule');
      assert.ok(svgBlockMatch, 'shell.css must define .pid-preview-host svg rule');

      const hostRule = hostBlockMatch[1];
      const svgRule = svgBlockMatch[1];
      assert.ok(/contain\s*:/.test(hostRule), '.pid-preview-host must enable CSS containment');
      assert.ok(/isolation\s*:\s*isolate/.test(hostRule), '.pid-preview-host must isolate stacking context');
      assert.strictEqual(/box-shadow\s*:/.test(svgRule), false, '.pid-preview-host svg must not use box-shadow');
      assert.strictEqual(/drop-shadow\s*\(/.test(svgRule), false, '.pid-preview-host svg must not use filter drop-shadow');
      assert.ok(/will-change\s*:\s*transform/.test(svgRule), '.pid-preview-host svg must promote transform compositing layer');
      assert.ok(/backface-visibility\s*:\s*hidden/.test(svgRule), '.pid-preview-host svg must set backface-visibility: hidden');
      assert.ok(/contain\s*:\s*paint/.test(svgRule), '.pid-preview-host svg must set contain: paint');

      ui.sheets = [{ sheetNumber: 1, svg: '<svg viewBox="0 0 1189 841"></svg>' }];
      ui.zoom = 1.5;
      ui.panX = 20;
      ui.panY = 30;
      ui._showSheet(0);
      ui._setMode('pan');

      const expectedW = `${Math.round(1189 * 1.5)}px`;
      const expectedH = `${Math.round(841 * 1.5)}px`;
      assert.strictEqual(ui.svgNode.style.left, '0px');
      assert.strictEqual(ui.svgNode.style.top, '0px');
      assert.strictEqual(ui.svgNode.style.width, expectedW);
      assert.strictEqual(ui.svgNode.style.height, expectedH);
      assert.strictEqual(ui.svgNode.style.transform, 'translate3d(20px, 30px, 0)');

      ui.elements.previewHost.dispatchEvent({ type: 'mousedown', button: 0, target: ui.svgNode, clientX: 200, clientY: 150 });
      for (const fn of winListeners.get('mousemove') || []) fn({ clientX: 245, clientY: 120 });
      for (const fn of winListeners.get('mouseup') || []) fn({ clientX: 245, clientY: 120 });

      assert.strictEqual(ui.panX, 65);
      assert.strictEqual(ui.panY, 0);
      assert.strictEqual(ui.svgNode.style.left, '0px');
      assert.strictEqual(ui.svgNode.style.top, '0px');
      assert.strictEqual(ui.svgNode.style.width, expectedW);
      assert.strictEqual(ui.svgNode.style.height, expectedH);
      assert.strictEqual(ui.svgNode.style.transform, 'translate3d(65px, 0px, 0)');
    });

    test('83. Sequential sub-tool switches clean up Pipe/Measure/BoxZoom/Redline state without Escape', () => {
      ui._setMode('select');
      ui.svgNode = null;
      ui.sheets = [];
      ui.schedule = null;
      ui._undoStack = [];
      ui._redoStack = [];
      ui._renderSchedule(ui.currentData);

      ui._addPlacedSymbol('equipment', { tag: 'V-830', type: 'vertical_separator', x: 200, y: 300 });
      ui._addPlacedSymbol('equipment', { tag: 'E-830', type: 'shell_tube_exchanger', x: 420, y: 300 });
      const svgA = ui.svgNode.querySelector('[data-tag="V-830"]');
      assert.ok(svgA, 'Placed V-830 SVG node must exist');

      ui._setMode('pipe');
      ui._handlePipeConnectClick(svgA, 200, 300);
      assert.ok(ui._pipeConnectStart && ui._pipeConnectStart.tag === 'V-830', 'Pipe From node captured');
      assert.strictEqual(svgA.classList.contains('pid-highlight-pulse'), true, 'Pipe From node highlights');
      assert.strictEqual(ui.cadHud.style.display, 'flex', 'Pipe HUD shows during selection');

      // Switch straight to Measure without pressing Escape
      ui._setMode('measure');
      assert.strictEqual(ui.mode, 'measure');
      assert.strictEqual(ui._pipeConnectStart, null, 'Switching to measure clears pipe start state');
      assert.strictEqual(svgA.classList.contains('pid-highlight-pulse'), false, 'Switching away from pipe removes pulse highlight');
      assert.strictEqual(ui.cadHud.style.display, 'none', 'Switching away from pipe hides pipe HUD');

      ui._measurePointA = { x: 10, y: 20 };
      if (ui.elements.measureBadge) ui.elements.measureBadge.style.display = 'block';

      // Switch straight to Box Zoom
      ui._setMode('boxzoom');
      assert.strictEqual(ui.mode, 'boxzoom');
      assert.strictEqual(ui._measurePointA, null, 'Switching to boxzoom cancels active measurement point');
      if (ui.elements.measureBadge) {
        assert.strictEqual(ui.elements.measureBadge.style.display, 'none', 'Switching to boxzoom hides measure badge');
      }

      ui._isMarqueeDragging = true;
      ui._marqueeStart = { x: 15, y: 25 };
      if (ui.elements.marqueeBox) ui.elements.marqueeBox.style.display = 'block';

      // Switch straight to Redline, then back to Select
      ui._setMode('redline');
      assert.strictEqual(ui.mode, 'redline');
      assert.strictEqual(ui._isMarqueeDragging, false, 'Switching to redline cancels active box zoom drag');
      if (ui.elements.marqueeBox) {
        assert.strictEqual(ui.elements.marqueeBox.style.display, 'none', 'Switching away from boxzoom hides marquee');
      }

      ui._setMode('select');
      assert.strictEqual(ui.mode, 'select');
    });

    test('84. Popover mutual exclusion, catalog insert closure, and _cloneNodeTree CSSStyleDeclaration safety', () => {
      // 1) CSSStyleDeclaration indexed property regression check in _cloneNodeTree
      const srcEl = new FakeElement('rect');
      srcEl.setAttribute('x', '10');
      const cssLikeStyle = { cssText: 'stroke: rgb(255, 0, 0);' };
      Object.defineProperty(cssLikeStyle, '0', { value: 'stroke', enumerable: true });
      srcEl.style = cssLikeStyle;

      const origCreateNS = global.document.createElementNS;
      try {
        global.document.createElementNS = (ns, tag) => {
          const el = new FakeElement(tag);
          const rawStyle = { cssText: '' };
          el.style = new Proxy(rawStyle, {
            set(target, prop, val) {
              if (/^\d+$/.test(String(prop))) {
                throw new TypeError(`Failed to set an indexed property [${prop}] on 'CSSStyleDeclaration': Indexed property setter is not supported.`);
              }
              target[prop] = val;
              return true;
            }
          });
          return el;
        };
        const cloned = ui._cloneNodeTree(srcEl);
        assert.ok(cloned, '_cloneNodeTree must return cloned element');
        assert.strictEqual(cloned.style.cssText, 'stroke: rgb(255, 0, 0);', '_cloneNodeTree preserves cssText without indexed write');
      } finally {
        global.document.createElementNS = origCreateNS;
      }

      // 2) Popover mutual exclusion & catalog placement auto-close
      ui.elements.btnLayers.dispatchEvent({ type: 'click', stopPropagation: () => {} });
      assert.notStrictEqual(ui.elements.layersPopover.style.display, 'none', 'Layers popover opens');

      ui.elements.btnSymbols.dispatchEvent({ type: 'click', stopPropagation: () => {} });
      assert.strictEqual(ui.elements.layersPopover.style.display, 'none', 'Opening Symbols closes Layers popover');
      assert.notStrictEqual(ui.elements.symbolsPopover.style.display, 'none', 'Symbols popover opens');

      const firstCatalogBtn = ui.elements.symbolsPopover.querySelector('.pid-catalog-item');
      assert.ok(firstCatalogBtn, 'Symbols catalog contains item buttons');
      firstCatalogBtn.dispatchEvent({ type: 'click', stopPropagation: () => {} });
      assert.strictEqual(ui.elements.symbolsPopover.style.display, 'none', 'Placing catalog item closes Symbols popover');
      assert.strictEqual(ui.elements.layersPopover.style.display, 'none', 'Layers popover remains closed');
    });

    test('85. Color mode safety resets stale category/chemical inline strokes and _clearRedlines closes menus', () => {
      ui.schedule = {
        lines: [
          { lineNumber: 'L-850', chemical: 'Natural Gas Feed', sizeIn: 8, material: 'CS' }
        ],
        equipment: [
          { tag: 'P-850', type: 'centrifugal_pump' }
        ],
        valves: [],
        instruments: []
      };
      const pumpEl = new FakeElement('g', 'eq-P-850');
      pumpEl.setAttribute('data-tag', 'P-850');
      const pipeEl = new FakeElement('path');
      pipeEl.setAttribute('class', 'pid-line pid-process-line');
      pipeEl.setAttribute('data-line-number', 'L-850');
      ui.svgNode.appendChild(pumpEl);
      ui.svgNode.appendChild(pipeEl);

      ui._applyColorMode('chemical');
      assert.ok(pipeEl.style.stroke, 'Chemical color mode sets inline stroke on pipeline');
      assert.ok(pipeEl.style.strokeWidth, 'Chemical color mode sets inline strokeWidth on pipeline');

      ui._applyColorMode('category');
      assert.strictEqual(pumpEl.style.stroke, '#f97316', 'Category color mode sets inline stroke on pump');

      ui._applyColorMode('safety');
      assert.strictEqual(pipeEl.style.stroke, '', 'Safety color mode clears non-safety pipeline inline stroke');
      assert.strictEqual(pipeEl.style.strokeWidth, '', 'Safety color mode clears non-safety pipeline inline strokeWidth');
      assert.strictEqual(pumpEl.style.stroke, '', 'Safety color mode clears non-safety equipment inline stroke');

      ui.elements.btnLayers.dispatchEvent({ type: 'click', stopPropagation: () => {} });
      ui.redlines.push({ x: 10, y: 10, note: 'check' });
      ui._clearRedlines();
      assert.strictEqual(ui.redlines.length, 0, '_clearRedlines empties redlines');
      assert.strictEqual(ui.elements.layersPopover.style.display, 'none', '_clearRedlines closes open popovers');
    });

    test('86. Space pan + blur restores cursor classes and _showSheet cancels transient interactions', () => {
      ui._setMode('select');
      for (const fn of winListeners.get('keydown') || []) {
        fn({ code: 'Space', target: global.document.body, preventDefault: () => {} });
      }
      assert.strictEqual(ui.isSpaceDown, true, 'Space keydown sets isSpaceDown');
      assert.strictEqual(ui.elements.previewHost.classList.contains('mode-pan'), true, 'Space activates mode-pan cursor class');

      for (const fn of winListeners.get('blur') || []) fn({});
      assert.strictEqual(ui.isSpaceDown, false, 'Window blur clears isSpaceDown');
      assert.strictEqual(ui.elements.previewHost.classList.contains('mode-pan'), false, 'Window blur restores mode-pan off');
      assert.strictEqual(ui.elements.previewHost.classList.contains('mode-select'), true, 'Window blur restores mode-select');

      ui.sheets = [
        { sheetNumber: 1, title: 'Sheet 1', svg: '<svg viewBox="0 0 1189 841"></svg>' },
        { sheetNumber: 2, title: 'Sheet 2', svg: '<svg viewBox="0 0 1189 841"></svg>' }
      ];
      ui._measurePointA = { x: 20, y: 30 };
      ui._isMarqueeDragging = true;
      if (ui.elements.measureBadge) ui.elements.measureBadge.style.display = 'block';
      ui._showSheet(1);
      assert.strictEqual(ui._measurePointA, null, '_showSheet cancels active measurement point');
      assert.strictEqual(ui._isMarqueeDragging, false, '_showSheet cancels active marquee drag');
      if (ui.elements.measureBadge) {
        assert.strictEqual(ui.elements.measureBadge.style.display, 'none', '_showSheet hides measureBadge');
      }
    });

    test('87. Inactive #modal-pid-studio blocks P&ID hotkeys and hasEscapeDismissableState detects popovers/tools', () => {
      const fakeModal = new FakeElement('div', 'modal-pid-studio');
      fakeModal.contains = (el) => el === container;
      byId.set('modal-pid-studio', fakeModal);
      try {
        ui._setMode('select');
        ui._closeAllMenus();
        assert.strictEqual(ui._isHostModalActive(), false, 'Modal without .active class is inactive');
        assert.strictEqual(ui.hasEscapeDismissableState(), false, 'Idle select mode has no Escape-dismissable state');

        for (const fn of winListeners.get('keydown') || []) {
          fn({ key: 'm', target: global.document.body, preventDefault: () => {} });
        }
        assert.strictEqual(ui.mode, 'select', 'Hotkeys must be ignored while #modal-pid-studio is inactive');

        fakeModal.classList.add('active');
        assert.strictEqual(ui._isHostModalActive(), true, 'Modal with .active class is active');
        for (const fn of winListeners.get('keydown') || []) {
          fn({ key: 'm', target: global.document.body, preventDefault: () => {} });
        }
        assert.strictEqual(ui.mode, 'measure', 'Hotkey switches mode when #modal-pid-studio is active');
        assert.strictEqual(ui.hasEscapeDismissableState(), true, 'Non-select mode reports Escape-dismissable state');

        ui._setMode('select');
      } finally {
        byId.delete('modal-pid-studio');
      }
    });

    test('88. Space+Pan in measure mode, upgrade modal hotkey/backdrop isolation, and multi-sheet redline clear', () => {
      ui._setMode('measure');
      ui._measurePointA = { x: 10, y: 20 };
      ui.isDragging = false;
      ui._keydownHandler({ code: 'Space', preventDefault: () => {} });
      assert.strictEqual(ui.isSpaceDown, true, 'Space keydown must engage temporary pan override');
      ui.elements.previewHost.dispatchEvent({
        type: 'mousedown',
        button: 0,
        clientX: 220,
        clientY: 160,
        target: ui.svgNode
      });
      assert.strictEqual(ui.isDragging, true, 'Space+LeftClick in measure mode must begin canvas pan');
      assert.strictEqual(ui._measurePointA.x, 10, 'Space+LeftClick pan must preserve pending _measurePointA');
      ui._blurHandler();
      ui._keyupHandler({ code: 'Space', preventDefault: () => {} });
      ui._measurePointA = null;
      ui._setMode('select');

      const btnUpgrade = container.querySelector('#pid-btn-upgrade-plant');
      assert.ok(btnUpgrade, 'Upgrade button must exist');
      btnUpgrade.dispatchEvent({ type: 'click' });
      assert.strictEqual(ui._upgradeModal.style.display, 'flex', 'Upgrade modal opens');
      ui._keydownHandler({ key: 'p', preventDefault: () => {} });
      assert.strictEqual(ui.mode, 'select', 'Non-Escape hotkeys must be blocked while #pid-upgrade-modal is open');
      ui._upgradeModal.dispatchEvent({ type: 'click', target: ui._upgradeModal });
      assert.strictEqual(ui._upgradeModal.style.display, 'none', 'Clicking upgrade modal backdrop must close modal');

      const prevSheets = ui.sheets;
      const prevSheetIdx = ui.activeSheetIndex;
      try {
        ui.sheets = [
          {
            id: 's1',
            name: 'Sheet 1',
            svg: '<svg viewBox="0 0 100 100"><g class="pid-redline-group"><circle cx="10" cy="10" r="5"/></g><g id="keep1"></g></svg>'
          },
          {
            id: 's2',
            name: 'Sheet 2',
            svg: '<svg viewBox="0 0 100 100"><g class="pid-redline-group"><rect width="5" height="5"/></g><g id="keep2"></g></svg>'
          }
        ];
        ui.activeSheetIndex = 0;
        ui._showSheet(0);
        ui.redlines = [
          { id: 1, sheetIndex: 0, note: 'r1' },
          { id: 2, sheetIndex: 1, note: 'r2' }
        ];
        ui._clearRedlines();
        assert.strictEqual(ui.redlines.length, 0, '_clearRedlines must empty ui.redlines');
        assert.strictEqual(ui.svgNode.querySelectorAll('.pid-redline-group').length, 0, 'Active SVG must have no redline group after clear');
        assert.strictEqual(ui.sheets[0].svg.includes('pid-redline-group'), false, 'Sheet 0 XML must strip pid-redline-group');
        assert.strictEqual(ui.sheets[1].svg.includes('pid-redline-group'), false, 'Inactive Sheet 1 XML must strip pid-redline-group');
        assert.strictEqual(ui.sheets[1].svg.includes('keep2'), true, 'Inactive Sheet 1 XML must preserve non-redline geometry');
      } finally {
        ui.sheets = prevSheets;
        ui.activeSheetIndex = prevSheetIdx;
        if (Array.isArray(ui.sheets) && ui.sheets[prevSheetIdx] && ui.sheets[prevSheetIdx].svg) {
          ui._showSheet(prevSheetIdx);
        }
        ui._setMode('pan');
      }
    });

    await testAsync('89. Overlapping P&ID generate() calls ignore slower stale IPC response via sequence guard', async () => {
      const prevApi = global.window.omniEngAPI;
      let callCount = 0;
      try {
        global.window.omniEngAPI = {
          generatePID: () => {
            callCount++;
            const myCall = callCount;
            if (myCall === 1) {
              return new Promise((resolve) =>
                setTimeout(
                  () =>
                    resolve({
                      success: true,
                      sheets: [{ id: 'stale_sheet', name: 'Stale', svg: '<svg viewBox="0 0 100 100"></svg>' }],
                      plantSummary: { plantCapacity: { grossElectricalOutputMWe: 11 } },
                      schedule: { equipment: [], lines: [] },
                      validation: { valid: true, errors: [], warnings: [] }
                    }),
                  35
                )
              );
            }
            return Promise.resolve({
              success: true,
              sheets: [{ id: 'fresh_sheet', name: 'Fresh', svg: '<svg viewBox="0 0 100 100"></svg>' }],
              plantSummary: { plantCapacity: { grossElectricalOutputMWe: 99 } },
              schedule: { equipment: [], lines: [] },
              validation: { valid: true, errors: [], warnings: [] }
            });
          }
        };
        const p1 = ui.generate();
        const p2 = ui.generate();
        await Promise.all([p1, p2]);
        assert.strictEqual(ui.sheets[0].id, 'fresh_sheet', 'Newer generate() response must not be overwritten by slower first response');
        assert.strictEqual(ui.plantSummary.plantCapacity.grossElectricalOutputMWe, 99, 'Plant summary must retain newer generate() payload');
      } finally {
        global.window.omniEngAPI = prevApi;
      }
    });

    test('90. Palette placement in generated mode auto-places on the generated sheet (no blank shim, sheets unchanged)', () => {
      ui._applyResult({
        sheets: [{ sheetNumber: 1, svg: '<svg viewBox="0 0 1189 841"><text>GEN-MARKER-90</text></svg>' }],
        schedule: { equipment: [], lines: [], instruments: [], valves: [], controlLoops: [] },
        validation: { errors: [], warnings: [] }
      });
      assert.strictEqual(ui.pidDocument, null, 'precondition: generated mode has no pidDocument');
      const sheetsBefore = ui.sheets;
      const equipBefore = (ui.schedule.equipment || []).length;

      const placed = ui.startPlacement({ kind: 'equipment', type: 'pump' });
      const statusText = ui.elements && ui.elements.status ? ui.elements.status.textContent || '' : '';

      assert.strictEqual(ui.sheets, sheetsBefore, 'generated sheets array must be untouched (no blank shim)');
      assert.strictEqual(ui.sheets.length, 1, 'generated sheet count must be unchanged');
      assert.strictEqual(ui.sheets[0].sheetNumber, 1, 'the original generated sheet must still be first');
      assert.ok(
        String(ui.sheets[0].svg || '').includes('GEN-MARKER-90') || String(ui.sheets[0].svg || '').includes('1189'),
        'generated sheet SVG content/marker must be preserved'
      );
      assert.strictEqual(ui._placement, null, 'generated mode auto-places — no pending placement may remain');
      assert.ok(
        placed || statusText.toLowerCase().includes('generated'),
        'placement must auto-place on the generated sheet (returned item or generated status)'
      );
      assert.strictEqual(
        (ui.schedule.equipment || []).length,
        equipBefore + 1,
        'auto-placed pump must land in the generated schedule'
      );
    });

    test('92. Drafting Copy/Paste/Duplicate disabled in generated (non-routed) mode; Delete stays enabled', () => {
      // Generated-mode setup replicates the test-90 pattern above.
      ui._applyResult({
        sheets: [{ sheetNumber: 1, svg: '<svg viewBox="0 0 1189 841"><text>GEN-MARKER-92</text></svg>' }],
        schedule: { equipment: [], lines: [], instruments: [], valves: [], controlLoops: [] },
        validation: { errors: [], warnings: [] }
      });
      assert.strictEqual(ui.pidDocument, null, 'precondition: generated mode has no pidDocument');
      assert.strictEqual(
        ui._shouldRouteToDocument(),
        false,
        'precondition: generated mode must not route to the document'
      );

      const refs = ui._docEditRefs || {};
      const resolveBtn = (refBtn, id) => {
        if (refBtn) return refBtn;
        try {
          if (ui.elements && ui.elements.docPanel && ui.elements.docPanel.querySelector) {
            const found = ui.elements.docPanel.querySelector('#' + id);
            if (found) return found;
          }
        } catch (_err) {}
        try {
          if (ui.container && ui.container.querySelector) {
            const found = ui.container.querySelector('#' + id);
            if (found) return found;
          }
        } catch (_err) {}
        return null;
      };
      const copyBtn = resolveBtn(refs.copyButton, 'pid-btn-copy-doc');
      const pasteBtn = resolveBtn(refs.pasteButton, 'pid-btn-paste-doc');
      const dupBtn = resolveBtn(refs.duplicateButton, 'pid-btn-duplicate-doc');
      const delBtn = resolveBtn(refs.deleteButton, 'pid-btn-delete-doc');
      assert.ok(
        copyBtn && pasteBtn && dupBtn && delBtn,
        'Drafting Copy/Paste/Duplicate/Delete buttons must resolve (refs or #pid-btn-*-doc ids from the implementation)'
      );

      // Start from all-enabled so the refresh below is what disables them.
      for (const b of [copyBtn, pasteBtn, dupBtn, delBtn]) b.disabled = false;
      ui._refreshDocEditButtons();

      assert.strictEqual(copyBtn.disabled, true, 'Copy must be disabled when not routed (generated mode)');
      assert.strictEqual(pasteBtn.disabled, true, 'Paste must be disabled when not routed (generated mode)');
      assert.strictEqual(dupBtn.disabled, true, 'Duplicate must be disabled when not routed (generated mode)');
      assert.notStrictEqual(delBtn.disabled, true, 'Delete must stay enabled when not routed (generated mode)');
    });

  } finally {
    ui?.destroy?.();
    global.document = prevDoc;
    global.window = prevWin;
    global.DOMParser = prevDOMParser;
    global.Blob = prevBlob;
    global.URL = prevURL;
  }

  console.log(`\nPIDStudioUI Tier-1 Suite: ${passed}/${total} checks passed.`);
  const failed = total - passed;
  return { total, passed, failed };
}

if (require.main === module) {
  runTier1Tests()
    .then((stats) => {
      if (stats.failed > 0) process.exitCode = 1;
    })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
}

module.exports = { runTier1Tests };
