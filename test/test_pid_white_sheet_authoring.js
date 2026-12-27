'use strict';

/**
 * White-Sheet P&ID Authoring Test Suite (Workstream E1).
 *
 * Exercises the blank-first OmniEng P&ID studio end to end in a fake DOM
 * (harness patterns copied from test_pid_studio_ui_tier1.js):
 *   1. Blank-first init: select mode, one empty A1 sheet, white paper +
 *      title block rendered, empty schedule, NO generatePID IPC call.
 *   2. Click-to-place a pump (startPlacement + canvas mousedown, 5mm snap).
 *   3. Rotate (R) / flip (X) a selected valve via the real keydown handler,
 *      then Delete it so later valve counts stay meaningful.
 *   4. Pipe pump discharge nozzle -> vessel nozzle (orthogonal waypoints).
 *   5. Inline a gate valve on the pipe segment (split into two lines).
 *   6. Signal lines PT -> PIC -> control valve form one control loop.
 *   7. Multi-sheet: add / rename / duplicate / delete sheets, off-page link.
 *   8. Undo/redo around a placement + pipe.
 *   9. .pid.json export/import round-trip on a fresh studio instance.
 *  10. Backend plant IPC via a mock ipcMain (tier-1 case 77 pattern):
 *      validate-custom, autoroute, hydraulic sizing, DXF export, blank gen.
 *  11. Blank-sheet symbol dragging regressions: shape-target vs paper-target
 *      grabs, wrapper-only transform, sheet clamp, arrow-key nudge vs pan,
 *      dropdown placement cancel, classless SVG group guard, overlay/hit-rect.
 *  12. Pipe-authoring regressions: orthogonal axis-lock (preview==commit),
 *      free pipe start + Enter finish, symbol-body nozzle snap, e.detail>1
 *      dblclick no-phantom, _setMode finish-if-started, inspector doc
 *      write-back, line-trace Delete, Layers visibleLayers, redline doc.
 *  13-20. Nozzle-tip alignment table + rotation, endpoint-touching render,
 *      snap-connect Enter, direction arrows, service colours, inspector
 *      direction/colour write-back, context-menu Reverse Flow, createLine
 *      defaults/validation.
 *  21-30. Just-landed fix regressions: mousedown segment select, blur-on-
 *      trace Delete, delete funnel + Drafting Delete button, nothing-selected
 *      status, finish-to-nozzle orthogonalize, drag-commit straighten,
 *      context-menu Straighten Pipe (+undo), rotate-connected orthogonal,
 *      inline valve at a bend, contextmenu zoom-scaled segment tolerance.
 *  31-38. Equipment/valve completeness sweep (every model type nozzled,
 *      placed + rendered, doc JSON restored after), palette exposure for
 *      all model types, normalizer spots, dropdown PLC/MOV/SOV/PISTON,
 *      actuator glyphs (M/S/piston/hydraulic/FC), Technical Data box
 *      write-back by family + instrument tag->functionLetters resync,
 *      and Connected Lines / mounted-line summaries.
 *  39-46. Line-inspector chem/material datalist choices + label htmlFor,
 *      immediate Direction/Colour change-apply (with undo), shell.css
 *      .pid-inspector-body min-height contract, Clean View .active sync in
 *      routed doc mode, tech failPosition blank 'none' label, minimap
 *      mousedown stopPropagation, and menubar :not(.pid-menu-trigger)
 *      source contracts.
 *  50-52. Minimap toggle/canvas/pointer jump, signal preview overlay
 *      polyline lifecycle, and DXF clone-points export (original doc
 *      line stays point-free).
 *
 * Self-contained (no run_all registration needed): node test/test_pid_white_sheet_authoring.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { PIDStudioUI } = require('../src/ui/pid_studio_ui');
const PIDDocumentModel = require('../src/ui/pid_document_model');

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
    this.listeners.set(
      type,
      list.filter((f) => f !== fn)
    );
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
  if (
    !selector.startsWith('.') &&
    !selector.startsWith('#') &&
    !selector.startsWith('[') &&
    dotIndex === -1 &&
    bracketIndex === -1 &&
    hashIndex === -1
  ) {
    return (
      (el.nodeName || '').toLowerCase() === selector.toLowerCase() ||
      (el.tagName || '').toUpperCase() === selector.toUpperCase()
    );
  }

  // Compound selector starting with tag name (e.g. path.pid-line or g[data-tag])
  if (!selector.startsWith('.') && !selector.startsWith('#') && !selector.startsWith('[')) {
    const firstSpec = Math.min(...[dotIndex, bracketIndex, hashIndex].filter((i) => i > 0));
    const tagPart = selector.slice(0, firstSpec);
    const rest = selector.slice(firstSpec);
    if (
      (el.nodeName || '').toLowerCase() !== tagPart.toLowerCase() &&
      (el.tagName || '').toUpperCase() !== tagPart.toUpperCase()
    ) {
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
      const attrVal =
        (attr === 'id' ? el.id : attr === 'class' ? el.className : null) ||
        (el.getAttribute ? el.getAttribute(attr) : null) ||
        el[attr];
      return typeof attrVal === 'string' && attrVal.startsWith(cleanVal);
    }
    if (inner.includes('="')) {
      const [attr, val] = inner.split('="');
      const cleanVal = val.replace(/"/g, '');
      const attrVal =
        (attr === 'id' ? el.id : attr === 'class' ? el.className : null) ||
        (el.getAttribute ? el.getAttribute(attr) : null) ||
        el[attr];
      return attrVal === cleanVal;
    }
    const attrVal =
      (inner === 'id' ? el.id : inner === 'class' ? el.className : null) ||
      (el.getAttribute ? el.getAttribute(inner) : null) ||
      el[inner];
    return attrVal !== null && attrVal !== undefined;
  }
  return false;
}

async function runWhiteSheetAuthoringTests() {
  console.log('=== Running PID White-Sheet Authoring Test Suite ===');
  let passed = 0;
  let total = 0;

  function check(name, fn) {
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

  async function checkAsync(name, fn) {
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
      querySelector: (sel) =>
        (byId.get('pid-studio') && byId.get('pid-studio').querySelector(sel)) ||
        global.document.body.querySelector(sel),
      querySelectorAll: (sel) =>
        (byId.get('pid-studio') && byId.get('pid-studio').querySelectorAll(sel)) ||
        global.document.body.querySelectorAll(sel)
    };

    global.window = {
      print: () => {},
      addEventListener: (type, fn) => {
        if (!winListeners.has(type)) winListeners.set(type, []);
        winListeners.get(type).push(fn);
      },
      removeEventListener: (type, fn) => {
        const list = winListeners.get(type) || [];
        winListeners.set(
          type,
          list.filter((f) => f !== fn)
        );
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
        svg.viewBox = {
          baseVal: { x: parts[0] || 0, y: parts[1] || 0, width: parts[2] || 1189, height: parts[3] || 841 }
        };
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

      if (
        !svg.querySelector('[data-tag="TK-7001A"]') &&
        !xml.includes('16-P-900-CS') &&
        !xml.includes('s1') &&
        !xml.includes('s2')
      ) {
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
        return {
          documentElement: svg,
          querySelector: (q) => svg.querySelector(q),
          querySelectorAll: (q) => svg.querySelectorAll(q)
        };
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
    // --- Shared authoring session state/helpers ---------------------------
    // Counting generatePID stub: blank-first boot must never call it.
    let generatePidCalls = 0;
    global.window.omniEngAPI = {
      generatePID: async () => {
        generatePidCalls++;
        throw new Error('generatePID must not be called during blank-first authoring');
      }
    };

    ui = new PIDStudioUI('pid-container');
    ui.render();

    const docSheet = (idx = 0) => ui.pidDocument.sheets[idx];
    const findEquipment = (predicate) => docSheet(0).equipment.find(predicate);
    const clientForSheet = (sheetX, sheetY) => {
      const rect = ui.elements.previewHost.getBoundingClientRect();
      return {
        clientX: rect.left + ui.panX + sheetX * (ui.zoom || 1),
        clientY: rect.top + ui.panY + sheetY * (ui.zoom || 1)
      };
    };
    // Real canvas path: mousedown listener on the preview host converts
    // client coords via _eventToSheetCoords + _snapDocCoords.
    const canvasMouseDownAt = (sheetX, sheetY) => {
      const pt = clientForSheet(sheetX, sheetY);
      ui.elements.previewHost.dispatchEvent({
        type: 'mousedown',
        button: 0,
        shiftKey: false,
        target: ui.svgNode,
        clientX: pt.clientX,
        clientY: pt.clientY,
        preventDefault: () => {},
        stopPropagation: () => {}
      });
    };
    const placeAt = (spec, sheetX, sheetY) => {
      ui.startPlacement(spec);
      canvasMouseDownAt(sheetX, sheetY);
    };
    // First nozzle-to-nozzle pipe click finishes through the async
    // _finishDocPipeAutoroute (local orthogonal fallback when no autoroute
    // IPC is wired), so let that promise settle before asserting.
    const settleAutoroute = async () => {
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));
    };
    const keyDown = (key) => ui._keydownHandler({ key, preventDefault: () => {} });
    const walkTree = (el, out = []) => {
      if (!el) return out;
      out.push(el);
      for (const child of el.children || []) walkTree(child, out);
      return out;
    };
    const assertOrthogonal = (points, label) => {
      assert.ok(points.length >= 2, `${label}: need at least 2 points`);
      for (let i = 0; i + 1 < points.length; i++) {
        const a = points[i];
        const b = points[i + 1];
        const axisAligned = Math.abs(a.x - b.x) < 0.001 || Math.abs(a.y - b.y) < 0.001;
        assert.strictEqual(
          axisAligned,
          true,
          `${label}: segment ${i} (${a.x},${a.y})->(${b.x},${b.y}) must be axis-aligned`
        );
      }
    };
    const nozzlesOf = (sheetIdx, predicate) => {
      const sheet = docSheet(sheetIdx);
      const colls = ['equipment', 'valves', 'instruments', 'offPageConnectors'];
      for (const coll of colls) {
        const item = (sheet[coll] || []).find(predicate);
        if (item) return { item, collection: coll, nozzles: PIDDocumentModel.getSymbolNozzles(item) };
      }
      return null;
    };

    // --- 1. Blank-first studio init ---------------------------------------
    check('1a. Blank-first init: select mode, one A1 sheet (841x594), no generatePID IPC', () => {
      assert.strictEqual(ui.mode, 'select');
      assert.strictEqual(generatePidCalls, 0, 'init/render must not call generatePID');
      assert.ok(ui.pidDocument, 'blank document must be created on boot');
      assert.strictEqual(ui.pidDocument.sheets.length, 1);
      const sheet = docSheet(0);
      assert.strictEqual(sheet.format, 'A1');
      assert.strictEqual(sheet.widthMm, 841);
      assert.strictEqual(sheet.heightMm, 594);
      assert.strictEqual(ui.pidDocument.activeSheetId, sheet.id);
      assert.strictEqual(sheet.gridStepMm, 5);
    });

    check('1b. Blank sheet starts empty: 0 equipment/valves/instruments/lines/signals/loops', () => {
      const sheet = docSheet(0);
      for (const key of [
        'equipment',
        'valves',
        'instruments',
        'lines',
        'signalLines',
        'controlLoops',
        'offPageConnectors'
      ]) {
        assert.strictEqual(sheet[key].length, 0, `${key} must start empty`);
      }
    });

    check('1c. White sheet rendered: paper rect fill #FFFFFF (841x594), title block present', () => {
      assert.ok(ui.svgNode, 'svgNode must exist after blank render');
      assert.strictEqual(ui.svgNode.getAttribute('viewBox'), '0 0 841 594');
      const all = walkTree(ui.svgNode);
      const paper = all.find(
        (el) =>
          el.nodeName === 'rect' &&
          el.getAttribute('fill') === '#FFFFFF' &&
          el.getAttribute('width') === '841' &&
          el.getAttribute('height') === '594'
      );
      assert.ok(paper, 'paper rect (fill #FFFFFF, 841x594) must be rendered');
      const texts = all.filter((el) => el.nodeName === 'text').map((el) => el.textContent);
      assert.ok(texts.includes('Project'), 'title block Project label must render');
      assert.ok(texts.includes('Drawing No.'), 'title block Drawing No. label must render');
      const tb = docSheet(0).titleBlock;
      assert.ok(tb && typeof tb === 'object', 'sheet titleBlock must be present');
      assert.strictEqual(tb.revision, 'A');
    });

    check('1d. Schedule starts as empty arrays', () => {
      for (const key of ['equipment', 'lines', 'instruments', 'valves', 'controlLoops', 'signalLines']) {
        assert.ok(Array.isArray(ui.schedule[key]), `schedule.${key} must be an array`);
        assert.strictEqual(ui.schedule[key].length, 0, `schedule.${key} must be empty`);
      }
    });

    // --- 2. Click-to-place pump -------------------------------------------
    check('2. Click-to-place pump via startPlacement + mousedown: snapped to 5mm grid, tag P-<n>', () => {
      placeAt({ kind: 'equipment', type: 'pump' }, 157, 212);
      const eq = docSheet(0).equipment;
      assert.strictEqual(eq.length, 1);
      assert.strictEqual(eq[0].type, 'pump');
      // Off-grid click (157, 212) must snap to the 5mm grid (155, 210).
      assert.strictEqual(eq[0].x, 155);
      assert.strictEqual(eq[0].y, 210);
      assert.strictEqual(eq[0].x % 5, 0);
      assert.strictEqual(eq[0].y % 5, 0);
      assert.ok(/^P-\d+$/.test(eq[0].tag), `pump tag must match P-<n>, got ${eq[0].tag}`);
      assert.strictEqual(ui._placement, null, 'placement must end after a non-shift click');
    });

    // --- 3. Rotate / flip ---------------------------------------------------
    check('3a. Place gate valve, select it via canvas mousedown in select mode', () => {
      placeAt({ kind: 'valve', type: 'gate-valve' }, 203, 403);
      const sheet = docSheet(0);
      assert.strictEqual(sheet.valves.length, 1);
      assert.strictEqual(sheet.valves[0].x, 205);
      assert.strictEqual(sheet.valves[0].y, 405);
      ui._setMode('select');
      canvasMouseDownAt(sheet.valves[0].x, sheet.valves[0].y);
      assert.strictEqual(ui._selectedDocItemId, sheet.valves[0].id, 'canvas click must select the valve');
    });

    check("3b. Keydown 'r' rotates selected valve to 90, 'x' flips it (real _keydownHandler)", () => {
      const valveId = docSheet(0).valves[0].id;
      keyDown('r');
      let valve = docSheet(0).valves.find((v) => v.id === valveId);
      assert.strictEqual(valve.rotation, 90);
      keyDown('x');
      valve = docSheet(0).valves.find((v) => v.id === valveId);
      assert.strictEqual(valve.flipX, true);
      assert.strictEqual(valve.rotation, 90, 'flip must not disturb rotation');
    });

    check('3c. Delete key removes the rotate-test valve (cleanup for inline counts)', () => {
      keyDown('Delete');
      assert.strictEqual(docSheet(0).valves.length, 0);
    });

    // --- 4. Pipe pump nozzle -> vessel nozzle ------------------------------
    check('4a. Place vertical vessel V-1 snapped to grid', () => {
      placeAt({ kind: 'equipment', type: 'vertical_separator' }, 403, 207);
      const vessel = findEquipment((e) => e.type === 'vertical_separator');
      assert.ok(vessel, 'vessel must exist');
      assert.strictEqual(vessel.x, 405);
      assert.strictEqual(vessel.y, 205);
      assert.ok(/^V-\d+$/.test(vessel.tag), `vessel tag must match V-<n>, got ${vessel.tag}`);
    });

    // Set the line-spec bar (real inputs) BEFORE piping so the created line
    // carries size/fluid/material from the studio defaults path.
    if (ui.elements.docLineSizeInput) ui.elements.docLineSizeInput.value = '2';
    if (ui.elements.docLineFluidInput) ui.elements.docLineFluidInput.value = 'Water';
    if (ui.elements.docLineMaterialInput) ui.elements.docLineMaterialInput.value = 'CS';

    await checkAsync(
      '4b. Pipe pump discharge nozzle -> vessel nozzle: endpoints, L-<n>, spec, orthogonal',
      async () => {
        const pump = findEquipment((e) => e.type === 'pump');
        const vessel = findEquipment((e) => e.type === 'vertical_separator');
        const pumpDischarge = PIDDocumentModel.getSymbolNozzles(pump).find((n) => n.id === 'N2');
        const vesselInlet = PIDDocumentModel.getSymbolNozzles(vessel).find((n) => n.id === 'N3');
        assert.ok(pumpDischarge && vesselInlet, 'model nozzles must resolve');

        ui._setMode('pipe');
        canvasMouseDownAt(pumpDischarge.x, pumpDischarge.y);
        assert.ok(ui._docPipe && ui._docPipe.start.itemId === pump.id, 'first nozzle click must start the doc pipe');
        assert.strictEqual(ui._docPipe.start.nozzleId, 'N2');
        canvasMouseDownAt(vesselInlet.x, vesselInlet.y);
        await settleAutoroute();

        const sheet = docSheet(0);
        assert.strictEqual(sheet.lines.length, 1);
        const line = sheet.lines[0];
        assert.deepStrictEqual(line.from, { itemId: pump.id, nozzleId: 'N2' });
        assert.deepStrictEqual(line.to, { itemId: vessel.id, nozzleId: 'N3' });
        assert.ok(/^L-\d+$/.test(line.lineNumber), `lineNumber must match L-<n>, got ${line.lineNumber}`);
        assert.strictEqual(line.sizeIn, 2, 'line size must come from the line-spec bar');
        assert.strictEqual(line.spec.fluid, 'Water');
        assert.strictEqual(line.spec.material, 'CS');
        assert.strictEqual(
          JSON.stringify(ui.pidDocument).includes('CH4'),
          false,
          'no hardcoded CH4 anywhere in doc JSON'
        );

        const pts = [pumpDischarge, ...line.waypoints, vesselInlet];
        assertOrthogonal(pts, 'pump->vessel pipe');
      }
    );

    // --- 5. Inline valve -----------------------------------------------------
    check('5. Inline gate valve on pipe segment: valves 1, lines 2, size matches line, rotation 0 (horizontal)', () => {
      // Horizontal pipe segment runs at y=192 from x=155..361 (see case 4;
      // pump N2 dy=-12 now puts the row at 192, was 187 when dy=-22).
      placeAt({ kind: 'valve', type: 'gate-valve' }, 257, 192);
      const sheet = docSheet(0);
      assert.strictEqual(sheet.valves.length, 1, 'exactly one valve after inlining');
      assert.strictEqual(sheet.lines.length, 2, 'pipe must split into two lines around the valve');
      const valve = sheet.valves[0];
      assert.strictEqual(valve.y, 192, 'valve must sit on the horizontal segment');
      assert.strictEqual(valve.x % 5, 0, 'valve x must be snapped');
      assert.strictEqual(valve.sizeIn, 2, 'valve sizeIn must inherit the line size');
      assert.strictEqual(valve.sizeIn, sheet.lines[0].sizeIn);
      assert.strictEqual(sheet.lines[1].sizeIn, 2);
      assert.strictEqual(valve.rotation, 0, 'horizontal segment means rotation 0');
      assert.ok(
        sheet.lines.some((l) => l.to.itemId === valve.id && l.to.nozzleId === 'N1'),
        'left line must end at valve N1'
      );
      assert.ok(
        sheet.lines.some((l) => l.from.itemId === valve.id && l.from.nozzleId === 'N2'),
        'right line must start at valve N2'
      );
    });

    // --- 6. Signal + control loop -------------------------------------------
    check('6a. Place PT (field), PIC (dcs), control-valve at snapped coords', () => {
      placeAt({ kind: 'instrument', type: 'instrument', location: 'field', functionLetters: 'PT' }, 152, 302);
      placeAt({ kind: 'instrument', type: 'instrument', location: 'dcs', functionLetters: 'PIC' }, 302, 297);
      placeAt({ kind: 'valve', type: 'control-valve' }, 452, 302);
      const sheet = docSheet(0);
      const pt = sheet.instruments.find((i) => i.functionLetters === 'PT');
      const pic = sheet.instruments.find((i) => i.functionLetters === 'PIC');
      const cv = sheet.valves.find((v) => v.type === 'control-valve');
      assert.ok(
        pt && pt.location === 'field' && pt.x === 150 && pt.y === 300,
        'PT field instrument must be placed snapped'
      );
      assert.ok(
        pic && pic.location === 'dcs' && pic.x === 300 && pic.y === 295,
        'PIC dcs instrument must be placed snapped'
      );
      assert.ok(cv && cv.x === 450 && cv.y === 300, 'control valve must be placed snapped');
      assert.strictEqual(sheet.lines.length, 2, 'control valve placement far from pipes must not inline/split');
    });

    check('6b. Signal PT->PIC->control-valve via signal-mode clicks forms one control loop', () => {
      const sheet0 = docSheet(0);
      const pt = sheet0.instruments.find((i) => i.functionLetters === 'PT');
      const pic = sheet0.instruments.find((i) => i.functionLetters === 'PIC');
      const cv = sheet0.valves.find((v) => v.type === 'control-valve');
      ui._setMode('signal');
      canvasMouseDownAt(pt.x, pt.y);
      assert.strictEqual(ui._docSignalStartId, pt.id, 'first signal click must capture the sensor');
      canvasMouseDownAt(pic.x, pic.y);
      canvasMouseDownAt(pic.x, pic.y);
      canvasMouseDownAt(cv.x, cv.y);
      const sheet = docSheet(0);
      assert.strictEqual(sheet.signalLines.length, 2);
      assert.strictEqual(sheet.signalLines[0].from.itemId, pt.id);
      assert.strictEqual(sheet.signalLines[0].to.itemId, pic.id);
      assert.strictEqual(sheet.signalLines[1].from.itemId, pic.id);
      assert.strictEqual(sheet.signalLines[1].to.itemId, cv.id);
      assert.strictEqual(sheet.controlLoops.length, 1, 'exactly one control loop must be registered');
      const loop = sheet.controlLoops[0];
      assert.strictEqual(loop.sensorId, pt.id);
      assert.strictEqual(loop.controllerId, pic.id);
      assert.strictEqual(loop.finalElementId, cv.id);
    });

    // --- 7. Multi-sheet -------------------------------------------------------
    check('7a. Add sheet via _addDocSheet: 2 sheets, new sheet active', () => {
      ui._setMode('select');
      const added = ui._addDocSheet();
      assert.ok(added, 'add sheet must return the new sheet');
      assert.strictEqual(ui.pidDocument.sheets.length, 2);
      assert.strictEqual(ui.pidDocument.activeSheetId, added.id);
      assert.strictEqual(added.tabLabel, 'Sheet 2');
    });

    check('7b. Rename active sheet via Sheet Settings apply path (_applySheetSettings)', () => {
      assert.ok(ui.elements.sheetTabLabelInput, 'sheet tab label input must exist');
      ui.elements.sheetTabLabelInput.value = 'Sheet 2 Renamed';
      assert.strictEqual(ui._applySheetSettings(), true);
      assert.strictEqual(ui._activeDocSheet().tabLabel, 'Sheet 2 Renamed');
      assert.strictEqual(ui.sheets[ui.activeSheetIndex].tabLabel, 'Sheet 2 Renamed', 'sheet shim must sync tab label');
    });

    check('7c. Duplicate sheet: 3 sheets with unique sheet and item ids doc-wide', () => {
      const dup = ui._duplicateDocSheet();
      assert.ok(dup, 'duplicate must return the clone');
      assert.strictEqual(ui.pidDocument.sheets.length, 3);
      const sheetIds = ui.pidDocument.sheets.map((s) => s.id);
      assert.strictEqual(new Set(sheetIds).size, sheetIds.length, 'sheet ids must be unique');
      const itemIds = [];
      for (const s of ui.pidDocument.sheets) {
        for (const coll of [
          'equipment',
          'valves',
          'instruments',
          'offPageConnectors',
          'lines',
          'signalLines',
          'controlLoops'
        ]) {
          for (const entry of s[coll] || []) itemIds.push(entry.id);
        }
      }
      assert.ok(itemIds.length > 0);
      assert.strictEqual(
        new Set(itemIds).size,
        itemIds.length,
        'item/line/signal/loop ids must be unique after duplicate'
      );
    });

    check('7d. Delete duplicate sheet: back to 2 sheets', () => {
      assert.strictEqual(ui._deleteDocSheet(), true);
      assert.strictEqual(ui.pidDocument.sheets.length, 2);
    });

    check('7e. Off-page connector on sheet 1 linked to sheet 2 with matching connector', () => {
      ui._showSheet(0);
      assert.strictEqual(ui.pidDocument.activeSheetId, ui.pidDocument.sheets[0].id);
      placeAt({ kind: 'offpage', type: 'off-page-connector' }, 703, 103);
      const srcSheet = docSheet(0);
      assert.strictEqual(srcSheet.offPageConnectors.length, 1);
      const conn = srcSheet.offPageConnectors[0];
      assert.ok(/^OP-\d+$/.test(conn.tag), `connector tag must match OP-<n>, got ${conn.tag}`);

      assert.strictEqual(ui._linkSelectedOffPage(), true);
      const linked = docSheet(0).offPageConnectors.find((c) => c.id === conn.id);
      assert.strictEqual(linked.targetSheetId, ui.pidDocument.sheets[1].id, 'connector must target sheet 2');
      assert.ok(linked.targetConnectorId, 'targetConnectorId must be set');
      const match = docSheet(1).offPageConnectors.find((c) => c.tag === linked.tag);
      assert.ok(match, 'matching connector must exist on sheet 2');
      assert.strictEqual(match.id, linked.targetConnectorId);
      assert.strictEqual(match.targetSheetId, ui.pidDocument.sheets[0].id);
    });

    // --- 8. Undo / redo ---------------------------------------------------------
    await checkAsync('8. Undo/redo around placement+pipe restores counts and tags', async () => {
      ui._showSheet(0);
      ui._setMode('select');
      const beforeEq = docSheet(0).equipment.length;
      const beforeLines = docSheet(0).lines.length;
      assert.strictEqual(beforeEq, 2);
      assert.strictEqual(beforeLines, 2);

      placeAt({ kind: 'equipment', type: 'compressor' }, 155, 452);
      const compFound = nozzlesOf(0, (e) => e.type === 'compressor');
      assert.ok(compFound, 'compressor must be placed');
      const comp = compFound.item;
      const compOutlet = compFound.nozzles.find((n) => n.id === 'N2');
      const vessel = findEquipment((e) => e.type === 'vertical_separator');
      const vesselInlet = PIDDocumentModel.getSymbolNozzles(vessel).find((n) => n.id === 'N3');

      ui._setMode('pipe');
      canvasMouseDownAt(compOutlet.x, compOutlet.y);
      canvasMouseDownAt(vesselInlet.x, vesselInlet.y);
      await settleAutoroute();
      assert.strictEqual(docSheet(0).equipment.length, beforeEq + 1);
      assert.strictEqual(docSheet(0).lines.length, beforeLines + 1);

      assert.strictEqual(ui.undo(), true, 'undo must succeed');
      assert.strictEqual(docSheet(0).equipment.length, beforeEq + 1, 'undo of pipe keeps the placed compressor');
      assert.strictEqual(docSheet(0).lines.length, beforeLines, 'undo must revert to the pre-pipe line count');
      assert.ok(
        findEquipment((e) => e.type === 'compressor'),
        'compressor must survive pipe undo'
      );

      assert.strictEqual(ui.redo(), true, 'redo must succeed');
      assert.strictEqual(docSheet(0).equipment.length, beforeEq + 1);
      assert.strictEqual(docSheet(0).lines.length, beforeLines + 1, 'redo must restore the pipe');
      const compAfter = findEquipment((e) => e.type === 'compressor');
      assert.ok(compAfter && compAfter.tag === comp.tag, 'redo must restore the same compressor tag');
      assert.ok(
        docSheet(0).lines.some((l) => l.from.itemId === compAfter.id && l.to.itemId === vessel.id),
        'restored pipe must connect compressor -> vessel'
      );
    });

    // --- 9. .pid.json round-trip --------------------------------------------------
    check('9. exportDocumentJson -> fresh studio loadDocumentJson deep-equals (serialize both)', () => {
      const json = ui.exportDocumentJson();
      assert.strictEqual(typeof json, 'string');
      assert.strictEqual(json.includes('CH4'), false);

      const container2 = new FakeElement('div', 'pid-container-2');
      byId.set('pid-container-2', container2);
      const ui2 = new PIDStudioUI('pid-container-2');
      try {
        ui2.render();
        assert.strictEqual(generatePidCalls, 0, 'fresh studio blank init must also avoid generatePID');
        assert.strictEqual(ui2.loadDocumentJson(json), true);
        const expected = PIDDocumentModel.serializeDocument(ui.pidDocument);
        const actual = PIDDocumentModel.serializeDocument(ui2.pidDocument);
        assert.strictEqual(actual, expected, 'round-tripped document must serialize identically');
      } finally {
        try {
          ui2.destroy();
        } catch (_err) {
          // Best-effort teardown.
        }
        byId.delete('pid-container-2');
      }
      assert.strictEqual(generatePidCalls, 0, 'no generatePID IPC during the whole authoring session');
    });

    // --- 10. Backend IPC (mock ipcMain, tier-1 case 77 pattern) -------------------
    // Real handler result shapes (read from src/main/ipc/plant_ipc.js and
    // src/core/plant/pipe_sizing_engine.js):
    //   validate-custom -> { success, valid, errors, warnings, checkedCounts }
    //   autoroute       -> { success, waypoints, from, to }
    //   size-hydraulic  -> { success, mode, result } where result (from
    //     PipeSizingEngine.sizeLine) is { success, status, compliant, service,
    //     recommended { nps, nominalInch, velocityMS, pressureDropBarPer100m,
    //     reynoldsNumber, mawpBar, ... }, designLimits,
    //     candidatesEvaluatedCount, compliantCandidatesCount, ... }
    //   export-dxf      -> { success, filename, dxf }
    //   generate-p-id 'blank' -> { success, sheets[0].schedule (empty), schedule }
    const withCapturedPlantIpc = async (fn) => {
      const { withIpcMain, channelRegistry } = require('../src/main/ipc/define_handler');
      const { registerPlantIpc } = require('../src/main/ipc/plant_ipc');
      const { pathToFileURL } = require('url');
      const handlers = new Map();
      const mockIpcMain = {
        handle: (ch, handler) => handlers.set(ch, handler),
        removeHandler: (ch) => handlers.delete(ch)
      };
      const entryUrl = pathToFileURL(path.join(__dirname, '..', 'src', 'index.html')).href;
      const trustedEvent = {
        sender: { isDestroyed: () => false, mainFrame: { frameTreeNodeId: 42 } },
        senderFrame: { frameTreeNodeId: 42, url: entryUrl }
      };
      const savedRegistry = new Map(channelRegistry);
      try {
        channelRegistry.clear();
        withIpcMain(mockIpcMain, () => registerPlantIpc(mockIpcMain));
        return await fn(handlers, trustedEvent);
      } finally {
        channelRegistry.clear();
        for (const [ch, entry] of savedRegistry.entries()) channelRegistry.set(ch, entry);
      }
    };

    await checkAsync('10a. omni:pid-validate-custom on authored doc: success, valid, errors empty', async () => {
      await withCapturedPlantIpc(async (handlers, trustedEvent) => {
        const handler = handlers.get('omni:pid-validate-custom');
        assert.strictEqual(typeof handler, 'function', 'validate handler must be registered');
        const authoredDoc = JSON.parse(ui.exportDocumentJson());
        const res = await handler(trustedEvent, { document: authoredDoc });
        assert.strictEqual(res.success, true);
        assert.strictEqual(res.valid, true);
        assert.deepStrictEqual(res.errors, []);
        assert.ok(Array.isArray(res.warnings), 'warnings must be an array (PSV advisory allowed)');
      });
    });

    await checkAsync(
      '10b. omni:pid-autoroute around obstacle (orthogonal) + omni:pid-size-hydraulic line sizing',
      async () => {
        await withCapturedPlantIpc(async (handlers, trustedEvent) => {
          const routeHandler = handlers.get('omni:pid-autoroute');
          assert.strictEqual(typeof routeHandler, 'function');
          const routed = await routeHandler(trustedEvent, {
            from: { x: 100, y: 100, direction: 'right' },
            to: { x: 300, y: 200, direction: 'left' },
            obstacles: [{ x: 180, y: 80, width: 40, height: 140 }]
          });
          assert.strictEqual(routed.success, true);
          assert.ok(Array.isArray(routed.waypoints) && routed.waypoints.length >= 2, 'autoroute must return waypoints');
          assertOrthogonal(routed.waypoints, 'autoroute waypoints');
          assert.deepStrictEqual({ x: routed.waypoints[0].x, y: routed.waypoints[0].y }, { x: 100, y: 100 });
          const lastWp = routed.waypoints[routed.waypoints.length - 1];
          assert.deepStrictEqual({ x: lastWp.x, y: lastWp.y }, { x: 300, y: 200 });

          const sizeHandler = handlers.get('omni:pid-size-hydraulic');
          assert.strictEqual(typeof sizeHandler, 'function');
          const sized = await sizeHandler(trustedEvent, {
            mode: 'line',
            line: { massFlowKgS: 10, densityKgM3: 1000, viscosityPaS: 0.001, designPressureBar: 10, lengthM: 100 }
          });
          assert.strictEqual(sized.success, true);
          assert.ok(sized.result && typeof sized.result === 'object', 'sizing result must be an object');
          assert.ok(Object.keys(sized.result).length > 0, 'sizing result must be non-empty');
          assert.ok(sized.result.recommended, 'sizeLine result must carry a recommended candidate');
          assert.ok(
            Number.isFinite(sized.result.recommended.velocityMS) && sized.result.recommended.velocityMS > 0,
            'recommended velocity must be finite/positive'
          );
          assert.ok(sized.result.recommended.nps, 'recommended NPS must be present');
          assert.ok(sized.result.candidatesEvaluatedCount > 0, 'sizing must have evaluated candidates');
        });
      }
    );

    await checkAsync(
      "10c. omni:pid-export-dxf contains ENTITIES/EOF/PIPING + omni:generate-p-id 'blank' is empty",
      async () => {
        await withCapturedPlantIpc(async (handlers, trustedEvent) => {
          const dxfHandler = handlers.get('omni:pid-export-dxf');
          assert.strictEqual(typeof dxfHandler, 'function');
          const authoredDoc = JSON.parse(ui.exportDocumentJson());
          const dxfRes = await dxfHandler(trustedEvent, { document: authoredDoc });
          assert.strictEqual(dxfRes.success, true);
          assert.strictEqual(typeof dxfRes.dxf, 'string');
          assert.ok(dxfRes.dxf.includes('ENTITIES'), 'DXF must contain ENTITIES section');
          assert.ok(dxfRes.dxf.includes('EOF'), 'DXF must contain EOF marker');
          assert.ok(dxfRes.dxf.includes('PIPING'), 'DXF must contain the PIPING layer');

          const blankHandler = handlers.get('omni:generate-p-id');
          assert.strictEqual(typeof blankHandler, 'function');
          const blankRes = await blankHandler(trustedEvent, { template: 'blank', options: {} });
          assert.strictEqual(blankRes.success, true);
          assert.strictEqual(blankRes.sheets.length, 1);
          const sched = blankRes.sheets[0].schedule;
          for (const key of ['equipment', 'lines', 'instruments', 'valves', 'controlLoops']) {
            assert.deepStrictEqual(sched[key], [], `blank sheet schedule.${key} must be empty`);
          }
          assert.strictEqual(
            blankRes.schedule.equipment.length,
            0,
            'blank top-level schedule must have zero equipment'
          );
        });
      }
    );

    // --- 11. Blank-sheet symbol dragging regressions -------------------------
    // Window listeners are captured in winListeners above (same pattern as
    // tier-1 drag cases: dispatch via the registered mousemove/mouseup fns,
    // coordinates converted with clientForSheet so the fake host rect
    // (left=100, top=50) is accounted for: client = rect + pan + sheet*zoom).
    const dispatchWindow = (type, ev) => {
      for (const fn of winListeners.get(type) || []) fn(ev);
    };
    const windowMouseToSheet = (type, sheetX, sheetY) => {
      const pt = clientForSheet(sheetX, sheetY);
      dispatchWindow(type, {
        type,
        clientX: pt.clientX,
        clientY: pt.clientY,
        preventDefault: () => {},
        stopPropagation: () => {}
      });
    };
    const mouseDownWithTarget = (target, sheetX, sheetY) => {
      const pt = clientForSheet(sheetX, sheetY);
      ui.elements.previewHost.dispatchEvent({
        type: 'mousedown',
        button: 0,
        shiftKey: false,
        target,
        clientX: pt.clientX,
        clientY: pt.clientY,
        preventDefault: () => {},
        stopPropagation: () => {}
      });
    };
    const findDocWrapper = (itemId) => {
      const viaQuery =
        ui.svgNode && typeof ui.svgNode.querySelector === 'function'
          ? ui.svgNode.querySelector('[data-item-id="' + String(itemId) + '"]')
          : null;
      if (viaQuery) return viaQuery;
      return (
        walkTree(ui.svgNode).find(
          (el) =>
            el && typeof el.getAttribute === 'function' && el.getAttribute('data-item-id') === String(itemId)
        ) || null
      );
    };
    const classAttrOf = (el) => {
      if (!el) return '';
      const attr = typeof el.getAttribute === 'function' ? el.getAttribute('class') : null;
      if (typeof attr === 'string') return attr;
      if (typeof el.className === 'string') return el.className;
      if (el.className && typeof el.className.baseVal === 'string') return el.className.baseVal;
      return '';
    };
    const parseFirstTranslate = (tf) => {
      const m = String(tf || '').match(/translate\(\s*([-\d.]+)(?:\s*,\s*|\s+)([-\d.]+)/);
      return m ? { x: parseFloat(m[1]), y: parseFloat(m[2]) } : null;
    };
    const placeFreshSeparator = (sheetX, sheetY) => {
      ui._showSheet(0);
      ui._setMode('select');
      const before = docSheet(0).equipment.length;
      placeAt({ kind: 'equipment', type: 'vertical_separator' }, sheetX, sheetY);
      const item = docSheet(0).equipment[before];
      assert.ok(item && item.type === 'vertical_separator', 'fresh separator must be placed');
      return item;
    };

    check('11a. Drag via real shape target: wrapper-only transform, doc undo stack (not legacy), undo/redo', () => {
      ui._showSheet(0);
      ui._setMode('select');
      ui.zoom = 1;
      ui.panX = 0;
      ui.panY = 0;
      // Reuse the vertical_separator placed at (405,205) in check 4a: placing
      // a second separator at the same centre would tie-break in the
      // near-hit lookup to the first item, so the existing vessel is the
      // deterministic drag subject at the required coordinates.
      const vessel = findEquipment((e) => e.type === 'vertical_separator');
      assert.ok(vessel, 'vessel from check 4a must exist');
      assert.strictEqual(vessel.x, 405, 'precondition: vessel starts at x=405');
      assert.strictEqual(vessel.y, 205, 'precondition: vessel starts at y=205');
      const vesselId = vessel.id;
      const vesselNow = () => docSheet(0).equipment.find((e) => e.id === vesselId);

      const wrapper = findDocWrapper(vesselId);
      assert.ok(wrapper, 'pid-doc-item wrapper for the vessel must render');
      const hitRect = wrapper.children[0];
      assert.ok(hitRect, 'wrapper must have a first child (hit rect)');
      assert.ok(
        classAttrOf(hitRect).split(/\s+/).includes('pid-doc-hit-rect'),
        `wrapper first child must be pid-doc-hit-rect, got "${classAttrOf(hitRect)}"`
      );
      const shape = (wrapper.querySelectorAll('rect') || []).find(
        (r) => !classAttrOf(r).split(/\s+/).includes('pid-doc-hit-rect')
      );
      assert.ok(shape, 'wrapper must contain a real shape rect besides the hit rect');
      const inner = wrapper.children[1];
      assert.ok(inner && inner !== hitRect, 'wrapper second child must be the inner symbol group');

      // Sub-assert: the hit rect itself is also a valid grab target (no move,
      // so no document change and no undo entry is expected).
      mouseDownWithTarget(hitRect, 405, 205);
      assert.ok(ui._dragSymbol, 'hit-rect mousedown must begin a drag');
      assert.strictEqual(
        ui._dragSymbol.el.getAttribute('data-item-id'),
        String(vesselId),
        'hit-rect drag.el must be the wrapper'
      );
      windowMouseToSheet('mouseup', 405, 205);
      assert.strictEqual(ui._dragSymbol, null, 'mouseup must clear the no-move hit-rect drag');
      assert.strictEqual(vesselNow().x, 405, 'no-move hit-rect drag must not move the item');

      const docUndoBefore = ui._docUndoStack.length;
      const legacyUndoBefore = ui._undoStack.length;

      mouseDownWithTarget(shape, 405, 205);
      assert.ok(ui._dragSymbol, 'shape-target mousedown must begin a drag');
      assert.ok(
        ui._dragSymbol.el && typeof ui._dragSymbol.el.getAttribute === 'function',
        'drag.el must be an element'
      );
      assert.strictEqual(
        ui._dragSymbol.el.getAttribute('data-item-id'),
        String(vesselId),
        'drag.el must be the pid-doc-item wrapper, not the inner shape'
      );

      windowMouseToSheet('mousemove', 505, 245);
      const duringTf = ui._dragSymbol.el.getAttribute('transform') || '';
      assert.ok(
        /^translate\(\s*505\s*(?:,|\s)\s*245\s*\)/.test(duringTf),
        `during drag wrapper transform must start translate(505, 245) (either separator), got "${duringTf}"`
      );
      const innerTf = inner.getAttribute('transform') || '';
      assert.ok(
        !innerTf.includes('505'),
        `inner symbol group must not double-transform during drag, got "${innerTf}"`
      );

      windowMouseToSheet('mouseup', 505, 245);
      assert.strictEqual(ui._dragSymbol, null, 'mouseup must finish the drag');
      assert.strictEqual(vesselNow().x, 505, 'doc item x must follow the drag');
      assert.strictEqual(vesselNow().y, 245, 'doc item y must follow the drag');
      assert.ok(ui._docUndoStack.length > docUndoBefore, '_docUndoStack must grow on doc drag finish');
      assert.strictEqual(ui._undoStack.length, legacyUndoBefore, 'legacy _undoStack must be untouched by a doc drag');

      assert.strictEqual(ui.undo(), true, 'doc undo must succeed');
      assert.strictEqual(vesselNow().x, 405, 'undo must restore x=405');
      assert.strictEqual(vesselNow().y, 205, 'undo must restore y=205');
      assert.strictEqual(ui.redo(), true, 'doc redo must succeed');
      assert.strictEqual(vesselNow().x, 505, 'redo must restore x=505');
      assert.strictEqual(vesselNow().y, 245, 'redo must restore y=245');
    });

    check('11b. Paper-target grab (target=ui.svgNode) starts near-hit drag and moves fresh separator', () => {
      ui._showSheet(0);
      ui._setMode('select');
      ui.zoom = 1;
      ui.panX = 0;
      ui.panY = 0;
      const item = placeFreshSeparator(605, 405);
      assert.strictEqual(item.x, 605, 'precondition: fresh separator at x=605');
      assert.strictEqual(item.y, 405, 'precondition: fresh separator at y=405');
      const itemNow = () => docSheet(0).equipment.find((e) => e.id === item.id);

      mouseDownWithTarget(ui.svgNode, item.x, item.y);
      assert.ok(ui._dragSymbol, 'paper-target mousedown at item centre must begin drag via doc near-hit fallback');
      assert.strictEqual(
        ui._dragSymbol.el.getAttribute('data-item-id'),
        String(item.id),
        'paper-target drag.el must resolve to the item wrapper'
      );

      windowMouseToSheet('mousemove', 655, 435);
      windowMouseToSheet('mouseup', 655, 435);
      assert.strictEqual(ui._dragSymbol, null, 'mouseup must finish the paper-target drag');
      assert.strictEqual(itemNow().x, 655, 'paper-target drag must move x to 655');
      assert.strictEqual(itemNow().y, 435, 'paper-target drag must move y to 435');
    });

    check('11c. Drag clamp: dragging toward (5000,5000) keeps wrapper and doc item inside 841x594', () => {
      ui._showSheet(0);
      ui._setMode('select');
      ui.zoom = 1;
      ui.panX = 0;
      ui.panY = 0;
      const item = placeFreshSeparator(205, 505);
      assert.strictEqual(item.x, 205, 'precondition: fresh separator at x=205');
      assert.strictEqual(item.y, 505, 'precondition: fresh separator at y=505');
      const wrapper = findDocWrapper(item.id);
      assert.ok(wrapper, 'wrapper for the clamp separator must render');

      mouseDownWithTarget(ui.svgNode, item.x, item.y);
      assert.ok(ui._dragSymbol, 'clamp drag must begin');
      windowMouseToSheet('mousemove', 5000, 5000);
      const duringTf = ui._dragSymbol.el.getAttribute('transform') || '';
      const duringPos = parseFirstTranslate(duringTf);
      assert.ok(duringPos, `during clamp drag wrapper transform must parse, got "${duringTf}"`);
      assert.ok(
        duringPos.x <= 841 && duringPos.y <= 594,
        `during drag translate must be clamped to <=841/<=594, got "${duringTf}"`
      );

      windowMouseToSheet('mouseup', 5000, 5000);
      const after = docSheet(0).equipment.find((e) => e.id === item.id);
      assert.ok(after, 'clamp separator must still exist after drag');
      assert.ok(
        after.x >= 0 && after.x <= 841 && after.y >= 0 && after.y <= 594,
        `doc item must stay inside the sheet after clamp drag, got (${after.x},${after.y})`
      );
    });

    check('11d. Arrow keys nudge selected separator (+5, Shift +25); Ctrl+ArrowRight pans view only', () => {
      ui._showSheet(0);
      ui._setMode('select');
      ui.zoom = 1;
      ui.panX = 0;
      ui.panY = 0;
      const item = placeFreshSeparator(705, 405);
      const itemNow = () => docSheet(0).equipment.find((e) => e.id === item.id);
      assert.strictEqual(itemNow().x, 705, 'precondition: fresh separator at x=705');
      assert.strictEqual(itemNow().y, 405, 'precondition: fresh separator at y=405');

      canvasMouseDownAt(item.x, item.y);
      windowMouseToSheet('mouseup', item.x, item.y);
      assert.strictEqual(ui._selectedDocItemId, item.id, 'fresh separator must be selected for arrow nudge');

      ui._keydownHandler({ key: 'ArrowRight', shiftKey: false, preventDefault: () => {} });
      assert.strictEqual(itemNow().x, 710, 'ArrowRight must nudge the selected item +5 in x');
      assert.strictEqual(itemNow().y, 405, 'ArrowRight must not change y');

      ui._keydownHandler({ key: 'ArrowRight', shiftKey: true, preventDefault: () => {} });
      assert.strictEqual(itemNow().x, 735, 'Shift+ArrowRight must nudge the selected item +25 more in x');
      assert.strictEqual(itemNow().y, 405, 'Shift+ArrowRight must not change y');

      const panBefore = ui.panX;
      ui._keydownHandler({ key: 'ArrowRight', ctrlKey: true, shiftKey: false, preventDefault: () => {} });
      assert.strictEqual(ui.panX, panBefore - 40, 'Ctrl+ArrowRight must pan the view (-40) instead of nudging');
      assert.strictEqual(itemNow().x, 735, 'Ctrl+ArrowRight must leave item x unchanged');
      assert.strictEqual(itemNow().y, 405, 'Ctrl+ArrowRight must leave item y unchanged');
    });

    check("11e. cancelPlacement: _placeFromDropdown('equip','COLUMN') clears an active pump placement", () => {
      ui._showSheet(0);
      ui._setMode('select');
      ui.startPlacement({ kind: 'equipment', type: 'pump' });
      assert.ok(ui._placement, 'startPlacement must set _placement');
      assert.strictEqual(ui._placement.type, 'pump', 'placement spec must be the check-2 pump spec');
      ui._placeFromDropdown('equip', 'COLUMN');
      assert.strictEqual(ui._placement, null, '_placeFromDropdown must cancel the active placement');
    });

    check('11f. Classless-group guard: _findSymbolGroupElement tolerates className {baseVal} SVGAnimatedString chain', () => {
      ui._showSheet(0);
      assert.ok(ui.svgNode, 'svgNode must exist for the stub chain');
      const wrapperStub = new FakeElement('g');
      wrapperStub.className = { baseVal: '' };
      wrapperStub.setAttribute('data-item-id', 'stub-item-11f');
      wrapperStub.setAttribute('data-tag', 'V-STUB');
      const innerStub = new FakeElement('g');
      innerStub.className = { baseVal: '' };
      innerStub.setAttribute('data-tag', 'V-STUB');
      const shapeStub = new FakeElement('rect');
      shapeStub.className = { baseVal: '' };
      ui.svgNode.appendChild(wrapperStub);
      wrapperStub.appendChild(innerStub);
      innerStub.appendChild(shapeStub);

      let found = null;
      assert.doesNotThrow(() => {
        found = ui._findSymbolGroupElement(shapeStub);
      }, '_findSymbolGroupElement must not throw on a baseVal className chain');
      assert.strictEqual(found, wrapperStub, 'classless chain must resolve to the data-item-id wrapper');
      assert.doesNotThrow(() => {
        const dragTarget = ui._findDraggableTarget(shapeStub);
        assert.ok(dragTarget && dragTarget.el === wrapperStub, 'classless chain must resolve via _findDraggableTarget too');
      }, '_findDraggableTarget must not throw on a baseVal className chain');

      wrapperStub.remove();
    });

    check('11g. Selection overlay rect pointer-events=none; wrapper hit-rect first child pointer-events=all', () => {
      ui._showSheet(0);
      ui._setMode('select');
      ui.zoom = 1;
      ui.panX = 0;
      ui.panY = 0;
      const target = findEquipment((e) => e.type === 'vertical_separator');
      assert.ok(target, 'a vertical_separator must exist to select');
      assert.strictEqual(target.x, 505, 'precondition: check-4a vessel sits at x=505 after check 11a redo');
      assert.strictEqual(target.y, 245, 'precondition: check-4a vessel sits at y=245 after check 11a redo');

      canvasMouseDownAt(target.x, target.y);
      windowMouseToSheet('mouseup', target.x, target.y);
      assert.strictEqual(ui._selectedDocItemId, target.id, 'canvas click must select the vessel');
      ui._renderDocumentSheet();

      const overlayRect = ui.svgNode.querySelector('.pid-doc-selection-overlay rect');
      assert.ok(overlayRect, 'selection overlay rect must render for the selected item');
      assert.strictEqual(
        overlayRect.getAttribute('pointer-events'),
        'none',
        'selection overlay rect must not intercept pointer events'
      );

      const wrapper = findDocWrapper(target.id);
      assert.ok(wrapper, 'wrapper for the selected vessel must render');
      assert.ok(
        classAttrOf(wrapper).split(/\s+/).includes('pid-doc-item'),
        `wrapper class must contain pid-doc-item, got "${classAttrOf(wrapper)}"`
      );
      const firstChild = wrapper.children[0];
      assert.ok(firstChild, 'wrapper must have a first child');
      assert.ok(
        classAttrOf(firstChild).split(/\s+/).includes('pid-doc-hit-rect'),
        `wrapper first child must be pid-doc-hit-rect, got "${classAttrOf(firstChild)}"`
      );
      assert.strictEqual(
        firstChild.getAttribute('pointer-events'),
        'all',
        'hit rect must accept pointer events'
      );
    });

    // --- 12. Pipe-authoring regressions (axis-lock et al.) -------------------
    // Adaptation notes (harness/state limits, nothing silently weakened):
    //  * 12a starts from a FRESH pump placed at (455,105) instead of the
    //    check-4b pump: the pre-existing 4b pipe runs east from that nozzle
    //    at the same y, so a same-row waypoint click there would be claimed
    //    by the tee/segment-hit branch (6mm) before axis-lock. A fresh pump
    //    nozzle exercises the identical _orthogonalPipePoint path.
    //  * 12d clicks a freshly placed separator centre (255,105) with the
    //    harness svgNode target (near-hit path), since the check-4a vessel
    //    was dragged to (505,245) by check 11a.
    const resetDocView = () => {
      ui._showSheet(0);
      ui._setMode('select');
      ui.zoom = 1;
      ui.panX = 0;
      ui.panY = 0;
    };
    const cancelActivePipe = () => {
      keyDown('Escape');
      assert.strictEqual(ui._docPipe, null, 'Escape must cancel the active doc pipe');
    };
    const pumpAt455105 = () =>
      docSheet(0).equipment.find((e) => e.type === 'pump' && e.x === 455 && e.y === 105);
    const mouseDownDetailAt = (sheetX, sheetY, detail) => {
      const pt = clientForSheet(sheetX, sheetY);
      ui.elements.previewHost.dispatchEvent({
        type: 'mousedown',
        button: 0,
        shiftKey: false,
        detail,
        target: ui.svgNode,
        clientX: pt.clientX,
        clientY: pt.clientY,
        preventDefault: () => {},
        stopPropagation: () => {}
      });
    };
    const overlayPolylinePoints = () => {
      assert.ok(ui._docOverlayG, 'doc pipe overlay group must exist');
      const line = (ui._docOverlayG.children || []).find((el) => el.nodeName === 'polyline');
      assert.ok(line, 'doc pipe overlay polyline must render');
      return String(line.getAttribute('points') || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((pair) => {
          const [x, y] = pair.split(',').map(Number);
          return { x, y };
        });
    };
    let regressionSepId = null;

    check('12a. Axis-lock: horizontal then vertical continuation from pump nozzle stays locked (exact shared coords, no diagonals)', () => {
      resetDocView();
      const linesBefore = docSheet(0).lines.length;
      placeAt({ kind: 'equipment', type: 'pump' }, 457, 107);
      const pump = pumpAt455105();
      assert.ok(pump, 'fresh regression pump must be placed snapped at (455,105)');
      const noz = PIDDocumentModel.getSymbolNozzles(pump).find((n) => n.id === 'N2');
      assert.ok(noz, 'fresh pump discharge nozzle N2 must resolve');

      ui._setMode('pipe');
      canvasMouseDownAt(noz.x, noz.y);
      assert.ok(ui._docPipe && ui._docPipe.start.itemId === pump.id, 'pipe must start at the pump nozzle');
      const start = { x: ui._docPipe.start.x, y: ui._docPipe.start.y };

      canvasMouseDownAt(noz.x + 70, noz.y + 2);
      assert.strictEqual(ui._docPipe.waypoints.length, 1);
      const wp0 = ui._docPipe.waypoints[0];
      assert.strictEqual(wp0.y, start.y, 'horizontal continuation must lock y to the start row');
      assert.ok(wp0.x > start.x, 'horizontal waypoint must advance east');

      canvasMouseDownAt(wp0.x + 60, wp0.y - 2);
      assert.strictEqual(ui._docPipe.waypoints.length, 2);
      const wp1 = ui._docPipe.waypoints[1];
      assert.strictEqual(wp1.y, wp0.y, 'second horizontal continuation must keep the locked row');
      assert.ok(wp1.x > wp0.x, 'second waypoint must advance east');

      canvasMouseDownAt(wp1.x + 2, wp1.y + 70);
      assert.strictEqual(ui._docPipe.waypoints.length, 3);
      const wp2 = ui._docPipe.waypoints[2];
      assert.strictEqual(wp2.x, wp1.x, 'vertical continuation must lock x to the previous point');
      assert.ok(wp2.y > wp1.y, 'vertical waypoint must advance south');

      const pts = [start, wp0, wp1, wp2];
      for (let i = 0; i + 1 < pts.length; i++) {
        assert.ok(
          pts[i].x === pts[i + 1].x || pts[i].y === pts[i + 1].y,
          `segment ${i} ${JSON.stringify(pts[i])}->${JSON.stringify(pts[i + 1])} must share x or y exactly (no diagonal)`
        );
      }
      cancelActivePipe();
      assert.strictEqual(docSheet(0).lines.length, linesBefore, 'cancelled axis-lock pipe must not commit a line');
    });

    check('12b. Preview==commit: _updateDocPipeOverlay last point equals the committed waypoint at the same raw coords', () => {
      resetDocView();
      const pump = pumpAt455105();
      assert.ok(pump, 'regression pump from 12a must exist');
      const noz = PIDDocumentModel.getSymbolNozzles(pump).find((n) => n.id === 'N2');

      ui._setMode('pipe');
      canvasMouseDownAt(noz.x, noz.y);
      assert.ok(ui._docPipe && ui._docPipe.start.itemId === pump.id, 'pipe must start at the pump nozzle');

      const raw = { x: noz.x + 50, y: noz.y + 30 };
      ui._updateDocPipeOverlay(raw.x, raw.y);
      const previewPts = overlayPolylinePoints();
      assert.ok(previewPts.length >= 2, 'preview polyline must include start and cursor');
      const previewLast = previewPts[previewPts.length - 1];
      assert.strictEqual(previewLast.y, noz.y, 'preview cursor must be axis-locked to the start row');

      canvasMouseDownAt(raw.x, raw.y);
      assert.strictEqual(ui._docPipe.waypoints.length, 1, 'click at the previewed coords must commit one waypoint');
      const committed = ui._docPipe.waypoints[ui._docPipe.waypoints.length - 1];
      assert.deepStrictEqual(
        { x: committed.x, y: committed.y },
        { x: previewLast.x, y: previewLast.y },
        'committed waypoint must match the preview last point exactly'
      );
      cancelActivePipe();
    });

    check('12c. Free pipe start on blank paper + Enter finish: plain {x,y} endpoints, rendered polyline', () => {
      resetDocView();
      const linesBefore = docSheet(0).lines.length;

      ui._setMode('pipe');
      canvasMouseDownAt(705, 505);
      assert.ok(ui._docPipe, 'mousedown on blank paper must start a free doc pipe');
      assert.strictEqual(ui._docPipe.start.itemId, undefined, 'free start must carry no itemId');
      assert.deepStrictEqual(
        { x: ui._docPipe.start.x, y: ui._docPipe.start.y },
        { x: 705, y: 505 },
        'free start must be the snapped paper point'
      );

      canvasMouseDownAt(705, 435);
      assert.strictEqual(ui._docPipe.waypoints.length, 1);
      assert.deepStrictEqual(ui._docPipe.waypoints[0], { x: 705, y: 435 });

      keyDown('Enter');
      assert.strictEqual(ui._docPipe, null, 'Enter must finish and clear the doc pipe');
      const sheet = docSheet(0);
      assert.strictEqual(sheet.lines.length, linesBefore + 1, 'Enter must commit exactly one line');
      const line = sheet.lines[sheet.lines.length - 1];
      assert.deepStrictEqual(line.from, { x: 705, y: 505 }, 'free line from must be a plain point');
      assert.deepStrictEqual(line.to, { x: 705, y: 435 }, 'free line to must be a plain point');
      const poly = ui.svgNode.querySelector('polyline[data-line-number="' + line.lineNumber + '"]');
      assert.ok(poly, `rendered polyline[data-line-number="${line.lineNumber}"] must exist`);
      assert.ok(String(poly.getAttribute('points') || '').includes('705,505'), 'rendered polyline must start at the free start point');
    });

    check('12d. Symbol-body start: pipe mousedown at separator centre synthesizes a nozzle start', () => {
      resetDocView();
      const sep = placeFreshSeparator(255, 105);
      regressionSepId = sep.id;
      assert.strictEqual(sep.x, 255);
      assert.strictEqual(sep.y, 105);

      ui._setMode('pipe');
      canvasMouseDownAt(sep.x, sep.y);
      assert.ok(ui._docPipe, 'centre mousedown on the symbol body must start a doc pipe');
      assert.strictEqual(ui._docPipe.start.itemId, sep.id, 'symbol-body start must resolve to the separator item');
      assert.ok(ui._docPipe.start.nozzleId, 'symbol-body start must synthesize a nozzleId');
      cancelActivePipe();
    });

    await checkAsync('12e. Dblclick at nozzle commits exactly one line and no phantom pipe (e.detail>1 + routing guards)', async () => {
      resetDocView();
      const pump = docSheet(0).equipment.find((e) => e.type === 'pump' && e.x === 155 && e.y === 210);
      const vessel = docSheet(0).equipment.find((e) => e.type === 'vertical_separator' && e.x === 505 && e.y === 245);
      assert.ok(pump && vessel, 'preconditions: 4b pump and dragged vessel must exist');
      const pumpNoz = PIDDocumentModel.getSymbolNozzles(pump).find((n) => n.id === 'N2');
      const vesselNoz = PIDDocumentModel.getSymbolNozzles(vessel).find((n) => n.id === 'N3');
      assert.ok(pumpNoz && vesselNoz, 'endpoint nozzles must resolve');
      const linesBefore = docSheet(0).lines.length;

      ui._setMode('pipe');
      canvasMouseDownAt(pumpNoz.x, pumpNoz.y);
      assert.ok(ui._docPipe && ui._docPipe.start.itemId === pump.id, 'pipe must start at the pump nozzle');

      mouseDownDetailAt(vesselNoz.x, vesselNoz.y, 1);
      windowMouseToSheet('mouseup', vesselNoz.x, vesselNoz.y);
      mouseDownDetailAt(vesselNoz.x, vesselNoz.y, 2);
      windowMouseToSheet('mouseup', vesselNoz.x, vesselNoz.y);
      const dblPt = clientForSheet(vesselNoz.x, vesselNoz.y);
      ui.elements.previewHost.dispatchEvent({
        type: 'dblclick',
        target: ui.svgNode,
        clientX: dblPt.clientX,
        clientY: dblPt.clientY,
        preventDefault: () => {},
        stopPropagation: () => {}
      });

      await settleAutoroute();
      await settleAutoroute();
      assert.strictEqual(docSheet(0).lines.length, linesBefore + 1, 'dblclick sequence must commit exactly one new line');
      assert.strictEqual(ui._docPipe, null, 'no phantom pipe may remain after the dblclick finish');
      assert.strictEqual(ui._docPipeRouting, false, 'autoroute re-entrancy flag must clear after settle');
    });

    check('12f. Mode-switch finish: _setMode(select) commits the started pipe at its last waypoint', () => {
      resetDocView();
      const pump = pumpAt455105();
      assert.ok(pump, 'regression pump from 12a must exist');
      const noz = PIDDocumentModel.getSymbolNozzles(pump).find((n) => n.id === 'N2');
      const linesBefore = docSheet(0).lines.length;

      ui._setMode('pipe');
      canvasMouseDownAt(noz.x, noz.y);
      canvasMouseDownAt(noz.x + 70, noz.y + 2);
      assert.strictEqual(ui._docPipe.waypoints.length, 1);
      const wp = ui._docPipe.waypoints[0];

      ui._setMode('select');
      assert.strictEqual(ui._docPipe, null, 'mode switch must clear the doc pipe');
      assert.strictEqual(docSheet(0).lines.length, linesBefore + 1, 'mode switch must commit the started pipe');
      const line = docSheet(0).lines[docSheet(0).lines.length - 1];
      assert.strictEqual(line.from.itemId, pump.id, 'finished line must start at the pump');
      assert.deepStrictEqual(line.to, { x: wp.x, y: wp.y }, 'finished line must end at the last waypoint');
    });

    check('12g. Inspector doc edit persists: _applyInspectorEdit updates doc tag/description and export JSON', () => {
      resetDocView();
      const sep = docSheet(0).equipment.find((e) => e.id === regressionSepId);
      assert.ok(sep, 'separator from 12d must exist');

      canvasMouseDownAt(sep.x, sep.y);
      windowMouseToSheet('mouseup', sep.x, sep.y);
      assert.strictEqual(ui._selectedDocItemId, sep.id, 'canvas click must select the separator');

      const ok = ui._applyInspectorEdit(sep.tag, { tag: 'V-9001', description: 'Regression separator' });
      assert.strictEqual(ok, true, 'doc inspector edit must report success');
      const after = docSheet(0).equipment.find((e) => e.id === sep.id);
      assert.strictEqual(after.tag, 'V-9001', 'doc item tag must be written back');
      assert.strictEqual(after.description, 'Regression separator', 'doc item description must be written back');
      assert.ok(ui.exportDocumentJson().includes('V-9001'), 'exported document JSON must contain the new tag');
    });

    check('12h. Delete-after-trace: traced line is deleted, endpoint symbols survive', () => {
      resetDocView();
      const sep = docSheet(0).equipment.find((e) => e.id === regressionSepId);
      assert.ok(sep, 'separator from 12d must exist');
      canvasMouseDownAt(sep.x, sep.y);
      windowMouseToSheet('mouseup', sep.x, sep.y);
      assert.strictEqual(ui._selectedDocItemId, sep.id, 'symbol must be selected before tracing');

      const line = docSheet(0).lines.find((l) => l.from.itemId && l.to.itemId);
      assert.ok(line, 'a committed item-to-item line must exist to trace');
      const linesBefore = docSheet(0).lines.length;
      const fromId = line.from.itemId;
      const toId = line.to.itemId;

      ui._traceLineInSvg(line.lineNumber);
      assert.ok(ui._selectedDocLineId, 'tracing must select the doc line');
      assert.strictEqual(ui._selectedDocLineId, line.id || line.lineNumber);

      keyDown('Delete');
      assert.strictEqual(docSheet(0).lines.length, linesBefore - 1, 'Delete must remove exactly the traced line');
      assert.ok(!docSheet(0).lines.some((l) => l.id === line.id), 'traced line must be gone from the sheet');
      const symbolExists = (id) =>
        ['equipment', 'valves', 'instruments', 'offPageConnectors'].some((coll) =>
          (docSheet(0)[coll] || []).some((entry) => entry.id === id)
        );
      assert.ok(symbolExists(fromId), 'from symbol must survive line deletion');
      assert.ok(symbolExists(toId), 'to symbol must survive line deletion');
    });

    check('12i. Layers blank in doc mode: valves=false hides the valves layer group, restoring shows it', () => {
      resetDocView();
      const prevValves = ui.layers.valves;
      const layerGroup = (name) =>
        walkTree(ui.svgNode).find((el) => el && typeof el.getAttribute === 'function' && el.getAttribute('data-layer') === name);
      try {
        ui.layers.valves = false;
        ui._applyLayerVisibility();
        const hidden = layerGroup('valves');
        assert.ok(hidden, 'valves layer group must render in doc mode');
        assert.strictEqual(hidden.getAttribute('display'), 'none', 'valves=false must hide the valves group');

        ui.layers.valves = true;
        ui._applyLayerVisibility();
        const shown = layerGroup('valves');
        assert.ok(shown, 'valves layer group must re-render when restored');
        assert.notStrictEqual(shown.getAttribute('display'), 'none', 'valves=true must not hide the valves group');
      } finally {
        ui.layers.valves = prevValves === undefined ? true : prevValves;
        ui._applyLayerVisibility();
      }
    });

    check('12j. Redline persists in doc: _addRedline appends to sheet.redlines and renders its polyline', () => {
      resetDocView();
      const before = (docSheet(0).redlines || []).length;

      const redline = ui._addRedline(705, 520);
      assert.ok(redline, '_addRedline must return the stored redline');
      const sheet = docSheet(0);
      assert.strictEqual(sheet.redlines.length, before + 1, 'active sheet must gain exactly one redline');
      assert.deepStrictEqual(redline.points[0], { x: 705, y: 520 });
      assert.strictEqual(redline.text, 'Verify nozzle rating', 'default redline text must apply');

      const poly = walkTree(ui.svgNode).find(
        (el) =>
          el.nodeName === 'polyline' &&
          el.getAttribute('data-item-id') === String(redline.id) &&
          el.getAttribute('stroke') === '#DC2626'
      );
      assert.ok(poly, 'redline polyline (data-item-id, #DC2626) must render in the sheet SVG');
      assert.ok(String(poly.getAttribute('points') || '').includes('705,520'), 'redline polyline must start at the redline point');
    });

    // --- 13-20. Nozzle alignment, endpoint-touching render, snap-connect,
    // direction arrows, service colours, inspector/context write-back -----}
    // 13a adaptation: getSymbolNozzles (pid_document_model.js:541) needs only
    // {type, x, y, rotation, location?} (id/tag unused), so plain objects at
    // a known centre assert the offset table without polluting doc counts.
    let tipSepId = null;
    let tipValveId = null;
    const findTipLine = () => docSheet(0).lines.find((l) => l.lineNumber === 'L-77') || null;
    const findRenderedLine = (lineNumber) => {
      const viaQuery =
        ui.svgNode && typeof ui.svgNode.querySelector === 'function'
          ? ui.svgNode.querySelector('polyline[data-line-number="' + lineNumber + '"]')
          : null;
      if (viaQuery) return viaQuery;
      return (
        walkTree(ui.svgNode).find(
          (el) => el.nodeName === 'polyline' && el.getAttribute('data-line-number') === lineNumber
        ) || null
      );
    };
    const parsePolylinePoints = (poly) =>
      String(poly.getAttribute('points') || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((pair) => {
          const [x, y] = pair.split(',').map(Number);
          return { x, y };
        });
    const lineArrows = (lineNumber) =>
      walkTree(ui.svgNode).filter(
        (el) => el.nodeName === 'g' && el.getAttribute('data-line-number') === lineNumber
      );
    const arrowAngleOf = (arrowG) => {
      const m = String(arrowG.getAttribute('transform') || '').match(/rotate\(\s*([-\d.]+)/);
      assert.ok(m, `arrow <g> transform must carry rotate(...), got "${arrowG.getAttribute('transform')}"`);
      return parseFloat(m[1]);
    };

    check('13. Nozzle-tip alignment table (plain-object centres) + rotation 90 flips N4 below centre', () => {
      const CX = 400;
      const CY = 300;
      const offsetOf = (type, nozzleId, extra) => {
        const item = Object.assign({ type, x: CX, y: CY, rotation: 0 }, extra || {});
        let nozzles = null;
        assert.doesNotThrow(() => {
          nozzles = PIDDocumentModel.getSymbolNozzles(item);
        }, `${type} getSymbolNozzles must not throw`);
        const nz = (nozzles || []).find((n) => n.id === nozzleId);
        assert.ok(nz, `${type} ${nozzleId} must resolve`);
        return { dx: nz.x - CX, dy: nz.y - CY };
      };
      // Model SYMBOL_NOZZLES keys: valves are hyphenated ('gate-valve',
      // 'check-valve'), equipment keys use underscores, psv is bare.
      const table = [
        ['vertical_separator', 'N1', 0, -28],
        ['vertical_separator', 'N3', -18, 0],
        ['vertical_separator', 'N4', 18, 0],
        ['horizontal_vessel', 'N1', -32, 0],
        ['horizontal_vessel', 'N3', 0, -14],
        ['pump', 'N1', -20, 0],
        ['pump', 'N2', -8, -12],
        ['gate-valve', 'N1', -10, 0],
        ['gate-valve', 'N2', 10, 0],
        ['check-valve', 'N2', 8, 0],
        ['psv', 'N1', 0, 15],
        ['psv', 'N2', 10, 0],
        ['storage_tank', 'N1', 0, -25],
        ['absorption_column', 'N1', 0, -55],
        ['absorption_column', 'N3', -16, -15],
        ['compressor', 'N1', -20, 0],
        ['air_cooler', 'N1', 0, -12],
        ['air_cooler', 'N2', 0, 14],
        ['off-page-connector', 'N1', -17, 0],
        ['off-page-connector', 'N2', 17, 0]
      ];
      for (const [type, nozzleId, dx, dy] of table) {
        assert.deepStrictEqual(offsetOf(type, nozzleId), { dx, dy }, `${type} ${nozzleId} offset from centre`);
      }
      // Instrument branch keys off item.location: 'panel' -> dy 7, else 10.
      assert.deepStrictEqual(
        offsetOf('instrument', 'N1', { location: 'field' }),
        { dx: 0, dy: 10 },
        'instrument (field/default) N1 offset'
      );
      assert.deepStrictEqual(offsetOf('instrument', 'N1'), { dx: 0, dy: 10 }, 'instrument (no location) N1 offset');
      assert.deepStrictEqual(
        offsetOf('instrument', 'N1', { location: 'panel' }),
        { dx: 0, dy: 7 },
        'instrument (panel) N1 offset'
      );
      // Flip-then-rotate: N4 (18,0) at rotation 90 -> (-dy, dx) = (0, 18).
      assert.deepStrictEqual(
        offsetOf('vertical_separator', 'N4', { rotation: 90 }),
        { dx: 0, dy: 18 },
        'vertical_separator rotation=90 N4 offset must be below centre'
      );
    });

    check('14. Endpoint-touching render: separator N4 -> gate-valve N1 renders tip-to-tip with zero gap', () => {
      resetDocView();
      const sep = placeFreshSeparator(300, 250);
      assert.strictEqual(sep.x, 300, 'precondition: separator centre x=300');
      assert.strictEqual(sep.y, 250, 'precondition: separator centre y=250');
      const valvesBefore = docSheet(0).valves.length;
      placeAt({ kind: 'valve', type: 'gate-valve' }, 500, 250);
      const valve = docSheet(0).valves[valvesBefore];
      assert.ok(valve && valve.type === 'gate-valve', 'gate valve must be placed via harness helper');
      assert.strictEqual(valve.x, 500, 'precondition: gate valve centre x=500 (not inlined onto an older segment)');
      assert.strictEqual(valve.y, 250, 'precondition: gate valve centre y=250');
      tipSepId = sep.id;
      tipValveId = valve.id;

      docSheet(0).lines.push({
        id: 'line-L77-tip',
        lineNumber: 'L-77',
        from: { itemId: sep.id, nozzleId: 'N4' },
        to: { itemId: valve.id, nozzleId: 'N1' },
        waypoints: [],
        spec: { fluid: '' }
      });
      ui._renderDocumentSheet();

      const poly = findRenderedLine('L-77');
      assert.ok(poly, 'rendered polyline[data-line-number="L-77"] must exist');
      const pts = parsePolylinePoints(poly);
      assert.strictEqual(pts.length, 2, 'tip-to-tip line must render exactly start+end points');
      assert.deepStrictEqual(pts[0], { x: 318, y: 250 }, 'start must touch separator N4 tip (300+18,250)');
      assert.deepStrictEqual(
        pts[pts.length - 1],
        { x: 490, y: 250 },
        'end must touch gate-valve N1 tip (500-10,250)'
      );
    });

    await checkAsync('15. Snap-connect Enter: cursor 16mm short of valve tip + Enter connects to valve nozzle', async () => {
      resetDocView();
      const sep = docSheet(0).equipment.find((e) => e.id === tipSepId);
      const valve = docSheet(0).valves.find((v) => v.id === tipValveId);
      assert.ok(sep && valve, 'check-14 separator and valve must exist');
      const sideNoz = PIDDocumentModel.getSymbolNozzles(sep).find((n) => n.id === 'N4');
      assert.ok(sideNoz, 'separator N4 must resolve');
      assert.deepStrictEqual({ x: sideNoz.x, y: sideNoz.y }, { x: 318, y: 250 }, 'precondition: separator side nozzle');

      const linesBefore = docSheet(0).lines.length;
      ui._setMode('pipe');
      canvasMouseDownAt(sideNoz.x, sideNoz.y);
      assert.ok(
        ui._docPipe && ui._docPipe.start.itemId === sep.id && ui._docPipe.start.nozzleId === 'N4',
        'pipe must start at the separator side nozzle'
      );

      // Raw cursor point (valve.x-26, valve.y) is 16mm short of the valve N1
      // tip (490,250). The move goes through the window-mousemove overlay
      // path, which grid-snaps the cursor to (475,250).
      windowMouseToSheet('mousemove', valve.x - 26, valve.y);
      assert.ok(ui._docPipeCursor, 'mousemove must set the pipe cursor');
      assert.deepStrictEqual(
        { x: ui._docPipeCursor.x, y: ui._docPipeCursor.y },
        { x: 475, y: 250 },
        'pipe cursor must be the grid-snapped short point'
      );

      keyDown('Enter');
      await settleAutoroute();
      await settleAutoroute();
      assert.strictEqual(ui._docPipe, null, 'Enter must finish and clear the doc pipe');
      const sheet = docSheet(0);
      assert.strictEqual(sheet.lines.length, linesBefore + 1, 'Enter must commit exactly one new line');
      const line = sheet.lines[sheet.lines.length - 1];
      assert.ok(
        line.id !== 'line-L77-tip' && line.lineNumber !== 'L-77',
        'committed line must be the new Enter line, not L-77'
      );
      assert.strictEqual(line.from.itemId, sep.id);
      assert.strictEqual(line.to.itemId, valve.id, 'Enter near valve tip must snap-connect to the valve');
      assert.strictEqual(line.to.nozzleId, 'N1', 'snapped end must be valve N1');
      assert.strictEqual(line.to.x, undefined, 'snapped end must not be a free {x,y} point');
    });

    check('16. Direction arrows: forward 1, reverse 1 rotated 180, both 2; data-direction matches', () => {
      resetDocView();
      const line = findTipLine();
      assert.ok(line, 'L-77 must exist');
      const renderWith = (dir) => {
        line.direction = dir;
        ui._renderDocumentSheet();
        const poly = findRenderedLine('L-77');
        assert.ok(poly, `polyline for L-77 (${dir}) must render`);
        assert.strictEqual(poly.getAttribute('data-direction'), dir, `polyline data-direction must be ${dir}`);
        return lineArrows('L-77').map(arrowAngleOf);
      };

      const fwd = renderWith('forward');
      assert.strictEqual(fwd.length, 1, 'forward must render exactly one arrow <g>');
      assert.strictEqual(fwd[0], 0, 'forward arrow on the eastbound L-77 must point east (0deg)');

      const rev = renderWith('reverse');
      assert.strictEqual(rev.length, 1, 'reverse must render exactly one arrow <g>');
      assert.strictEqual(
        ((rev[0] - fwd[0]) % 360 + 360) % 360,
        180,
        'reverse arrow angle must differ from forward by 180 degrees'
      );

      const both = renderWith('both');
      assert.strictEqual(both.length, 2, 'both must render exactly two arrow <g> elements');
      assert.deepStrictEqual(both.slice().sort((a, b) => a - b), [0, 180], 'both arrows must point east and west');

      line.direction = 'forward';
      ui._renderDocumentSheet();
    });

    check('17. Service colours: nitrogen/water/steam/ink strokes, explicit colour override, invalid colour fallback', () => {
      resetDocView();
      const line = findTipLine();
      assert.ok(line, 'L-77 must exist');
      if (!line.spec || typeof line.spec !== 'object') line.spec = { fluid: '' };
      const strokeFor = (fluid, color) => {
        line.spec.fluid = fluid;
        if (color === undefined) delete line.color;
        else line.color = color;
        ui._renderDocumentSheet();
        const poly = findRenderedLine('L-77');
        assert.ok(poly, `polyline for L-77 (fluid=${fluid}, color=${color}) must render`);
        return poly.getAttribute('stroke');
      };

      assert.strictEqual(strokeFor('Nitrogen', undefined), '#0891b2', 'Nitrogen must stroke #0891b2');
      const arrows = lineArrows('L-77');
      assert.strictEqual(arrows.length, 1, 'nitrogen line (forward) must render one arrow');
      const arrowPath = (arrows[0].children || []).find((el) => el.nodeName === 'path');
      assert.ok(arrowPath, 'nitrogen arrow <g> must contain a <path>');
      assert.strictEqual(
        arrowPath.getAttribute('fill'),
        '#0891b2',
        'nitrogen arrow path fill must equal the polyline stroke'
      );

      assert.strictEqual(strokeFor('Water', undefined), '#2563eb', 'Water must stroke #2563eb');
      assert.strictEqual(strokeFor('Steam', undefined), '#dc2626', 'Steam must stroke #dc2626');
      assert.strictEqual(strokeFor('', undefined), '#111827', 'empty fluid must stroke ink #111827');
      assert.strictEqual(
        strokeFor('Water', '#123456'),
        '#123456',
        'explicit line colour must override the fluid stroke'
      );
      assert.strictEqual(
        strokeFor('Water', 'red'),
        '#2563eb',
        'invalid colour "red" must fall back to the fluid stroke (Water #2563eb)'
      );

      delete line.color;
      line.spec.fluid = '';
      ui._renderDocumentSheet();
    });

    check('18. Inspector write-back: Direction select + colour input + Auto off + Apply persists to doc and export JSON', () => {
      resetDocView();
      const line = findTipLine();
      assert.ok(line, 'L-77 must exist');
      line.direction = 'forward';
      delete line.color;

      ui._traceLineInSvg('L-77');
      assert.ok(ui._selectedDocLineId, 'trace must select the doc line');
      const body = ui.elements.inspectorBody;
      assert.ok(body, 'pipeline inspector body must exist');
      const els = walkTree(body);
      const dirSelect = els.find((el) => el.id === 'pid-inspect-direction');
      const colourInput = els.find((el) => el.id === 'pid-inspect-colour');
      const colourAuto = els.find((el) => el.id === 'pid-inspect-colour-auto');
      assert.ok(dirSelect, 'Direction select #pid-inspect-direction must render');
      assert.ok(colourInput, 'Colour input #pid-inspect-colour must render');
      assert.ok(colourAuto, 'Auto checkbox #pid-inspect-colour-auto must render');

      dirSelect.value = 'both';
      colourInput.value = '#123456';
      colourAuto.checked = false;
      const applyBtn = els.find(
        (el) => el.nodeName === 'button' && String(el.textContent || '').includes('Apply Changes')
      );
      assert.ok(applyBtn, 'Apply Changes button must render in the pipeline inspector');
      applyBtn.click();

      const after = findTipLine();
      assert.ok(after, 'L-77 must still exist after Apply');
      assert.strictEqual(after.direction, 'both', 'doc line direction must be written back as both');
      assert.strictEqual(after.color, '#123456', 'doc line colour must be written back as #123456');
      const json = ui.exportDocumentJson().toLowerCase();
      assert.ok(json.includes('"both"'), 'exported JSON must include "both"');
      assert.ok(json.includes('#123456'), 'exported JSON must include #123456');
    });

    check('19. Context Reverse Flow: real menu button cycles forward->reverse->both', () => {
      resetDocView();
      const line = findTipLine();
      assert.ok(line, 'L-77 must exist');
      line.direction = 'forward'; // precondition: check 18 left it at 'both'
      ui._traceLineInSvg('L-77');
      assert.ok(ui._selectedDocLineId, 'trace must select the doc line');

      const clickReverseFlow = () => {
        ui._showDocContextMenu(120, 120, null, line);
        const menu = ui._contextMenuEl;
        assert.ok(menu, 'doc context menu must render');
        const btn = walkTree(menu).find(
          (el) => el.nodeName === 'button' && String(el.textContent || '').trim() === 'Reverse Flow'
        );
        assert.ok(btn, 'Reverse Flow button must render in the context menu');
        assert.notStrictEqual(btn.disabled, true, 'Reverse Flow must be enabled for a selected line');
        btn.click();
      };

      clickReverseFlow();
      assert.strictEqual(findTipLine().direction, 'reverse', 'first Reverse Flow click must cycle forward->reverse');
      clickReverseFlow();
      assert.strictEqual(findTipLine().direction, 'both', 'second Reverse Flow click must cycle reverse->both');
    });

    check('20. createLine defaults/validation: forward+absent colour, both+hex preserved, invalid values sanitized', () => {
      const dflt = PIDDocumentModel.createLine({ from: { x: 0, y: 0 }, to: { x: 10, y: 0 } });
      assert.strictEqual(dflt.direction, 'forward', 'default direction must be forward');
      assert.strictEqual(dflt.color, undefined, 'default colour must be undefined');
      assert.ok(!('color' in dflt), 'default colour must be absent on the line object');

      const explicit = PIDDocumentModel.createLine({
        from: { x: 0, y: 0 },
        to: { x: 10, y: 0 },
        direction: 'both',
        color: '#abcdef'
      });
      assert.strictEqual(explicit.direction, 'both', 'explicit direction both must be preserved');
      assert.strictEqual(explicit.color, '#abcdef', 'explicit hex colour must be preserved');

      const badDir = PIDDocumentModel.createLine({
        from: { x: 0, y: 0 },
        to: { x: 10, y: 0 },
        direction: 'sideways'
      });
      assert.strictEqual(badDir.direction, 'forward', 'invalid direction must sanitize to forward');

      const badColor = PIDDocumentModel.createLine({
        from: { x: 0, y: 0 },
        to: { x: 10, y: 0 },
        color: 'blue'
      });
      assert.ok(
        badColor.color === undefined || badColor.color === null,
        'invalid colour "blue" must be absent/null'
      );
    });

    // --- 21-30. Just-landed fix regressions -----------------------------------
    // Adaptation notes (nothing silently weakened):
    //  * 22 sets document.activeElement by plain assignment: the harness
    //    document stub above is a plain object literal, so the property is
    //    settable (no defineProperty needed); it is restored in finally.
    //    The harness keyDown helper synthesizes a targetless keydown (the
    //    12h pattern), so blur-by-trace is asserted on the fake element
    //    itself and Delete is then dispatched through the real handler.
    //  * 23/28 reuse the check-14 separator/valve pair and L-77 line (the
    //    14->15 chaining pattern): L-77 is pushed back literally (check-14
    //    pattern) for the Drafting-button half of 23, and the real
    //    check-15 pipe between the same pair is the connected line in 28.
    //  * 27 passes the diagonal line object directly to
    //    _showDocContextMenu (check-19 pattern); the first two args are
    //    client positioning only, so the segment sheet point is passed.
    //  * 30 dispatches a real 'contextmenu' event through previewHost:
    //    FakeElement.dispatchEvent invokes the captured listener registry,
    //    so no direct-handler substitution is needed.
    const statusTextNow = () =>
      String((ui.elements && ui.elements.status && ui.elements.status.textContent) || '');
    const assertExactAxisAligned = (points, label) => {
      assert.ok(
        Array.isArray(points) && points.length >= 2,
        `${label}: need at least 2 resolved points, got ${JSON.stringify(points)}`
      );
      for (let i = 0; i + 1 < points.length; i++) {
        const a = points[i];
        const b = points[i + 1];
        assert.ok(
          a.x === b.x || a.y === b.y,
          `${label}: segment ${i} (${a.x},${a.y})->(${b.x},${b.y}) must share x or y exactly`
        );
      }
    };
    const docSymbolCount = () =>
      ['equipment', 'valves', 'instruments', 'offPageConnectors'].reduce(
        (n, coll) => n + (docSheet(0)[coll] || []).length,
        0
      );
    // Real pipe creation for a free horizontal line (12c pattern): blank-paper
    // start click, on-row waypoint click, Enter finish.
    const createFreeHorizontalLine = (x1, y, x2) => {
      resetDocView();
      const linesBefore = docSheet(0).lines.length;
      ui._setMode('pipe');
      canvasMouseDownAt(x1, y);
      assert.ok(ui._docPipe, 'free pipe must start on blank paper');
      canvasMouseDownAt(x2, y);
      assert.ok(ui._docPipe, 'pipe must stay open after the waypoint click');
      assert.strictEqual(ui._docPipe.waypoints.length, 1, 'on-row click must commit exactly one waypoint');
      keyDown('Enter');
      assert.strictEqual(ui._docPipe, null, 'Enter must finish and clear the doc pipe');
      assert.strictEqual(docSheet(0).lines.length, linesBefore + 1, 'Enter must commit exactly one line');
      return docSheet(0).lines[docSheet(0).lines.length - 1];
    };
    let seg21Line = null;

    check('21. Mousedown-on-segment selects line: segment midpoint click traces line, no marquee, inspector shows line', () => {
      const line = createFreeHorizontalLine(60, 60, 180);
      seg21Line = line;
      const pts = ui._docLinePoints(docSheet(0), line);
      assertExactAxisAligned(pts, '21 free horizontal line');
      assert.deepStrictEqual(pts[0], { x: 60, y: 60 }, 'line must start at the free start point');
      assert.deepStrictEqual(pts[pts.length - 1], { x: 180, y: 60 }, 'line must end at the waypoint');

      const mid = { x: 120, y: 60 };
      // Precondition for the segment branch: the near-hit fallback (25mm)
      // must not claim the click before the segment search runs.
      for (const coll of ['equipment', 'valves', 'instruments', 'offPageConnectors']) {
        for (const item of docSheet(0)[coll] || []) {
          const d = Math.hypot(Number(item.x) - mid.x, Number(item.y) - mid.y);
          assert.ok(
            d > 30,
            `precondition: midpoint must be >30mm from every symbol centre, ${item.tag || item.id} (${item.x},${item.y}) is ${d.toFixed(1)}mm away`
          );
        }
      }

      ui._setMode('select');
      ui._selectedDocLineId = null;
      ui._selectedDocItemId = null;
      ui._docSelection = new Set();
      canvasMouseDownAt(mid.x, mid.y);
      windowMouseToSheet('mouseup', mid.x, mid.y);
      assert.strictEqual(
        ui._selectedDocLineId,
        line.id || line.lineNumber,
        'mousedown on the segment must select (trace) the line'
      );
      assert.ok(!ui._docMarquee, '_docMarquee must stay falsy after a segment-select click');
      const body = ui.elements.inspectorBody;
      assert.ok(body, 'pipeline inspector body must exist');
      const els = walkTree(body);
      assert.ok(
        els.find((el) => el.id === 'pid-inspect-direction'),
        'inspector Direction select must render for the traced line (check-18 pattern)'
      );
      assert.ok(
        els.map((el) => String(el.textContent || '')).join(' ').includes(line.lineNumber),
        'inspector must show the traced line number'
      );
    });

    check('22. Blur-on-trace + Delete with input focus: trace blurs active INPUT, Delete then deletes traced line', () => {
      resetDocView();
      const line = seg21Line;
      assert.ok(line && docSheet(0).lines.includes(line), 'precondition: line from check 21 must still exist');
      const linesBefore = docSheet(0).lines.length;
      const fakeActive = {
        tagName: 'INPUT',
        blurred: false,
        blur() {
          this.blurred = true;
        }
      };
      const prevActive = global.document.activeElement;
      try {
        global.document.activeElement = fakeActive;
        ui._traceLineInSvg(line.lineNumber);
        assert.strictEqual(
          ui._selectedDocLineId,
          line.id || line.lineNumber,
          'trace must select the line before Delete'
        );
        assert.strictEqual(fakeActive.blurred, true, '_traceLineInSvg must blur the focused INPUT');
        keyDown('Delete');
        assert.strictEqual(docSheet(0).lines.length, linesBefore - 1, 'Delete after blur-on-trace must remove the traced line');
        assert.ok(!docSheet(0).lines.includes(line), 'traced line must be gone after Delete');
      } finally {
        if (prevActive === undefined) delete global.document.activeElement;
        else global.document.activeElement = prevActive;
      }
      assert.strictEqual(global.document.activeElement, prevActive, 'document.activeElement must be restored');
    });

    check('23. Funnel + Drafting Delete button: _deleteSelectedDocSelection deletes traced L-77 (symbols remain, Deleted status); #pid-btn-delete-doc click deletes re-added line', () => {
      resetDocView();
      const line = findTipLine();
      assert.ok(line, 'precondition: L-77 from check 14 must exist');
      const sepId = tipSepId;
      const valveId = tipValveId;
      const symbolsBefore = docSymbolCount();
      const linesBefore = docSheet(0).lines.length;

      ui._traceLineInSvg('L-77');
      assert.ok(ui._selectedDocLineId, 'trace must select L-77');
      assert.ok(
        ui._docSelection && ui._docSelection.size === 0,
        'trace must leave a line-only selection (_docSelection empty)'
      );
      assert.ok(!ui._selectedDocItemId, 'trace must clear the item selection');
      assert.strictEqual(ui._deleteSelectedDocSelection(), true, 'funnel must report the traced line deleted');
      assert.ok(!docSheet(0).lines.includes(line) && !findTipLine(), 'L-77 must be gone after the funnel delete');
      assert.strictEqual(docSheet(0).lines.length, linesBefore - 1, 'funnel must remove exactly one line');
      assert.strictEqual(docSymbolCount(), symbolsBefore, 'endpoint symbols must remain after line deletion');
      assert.ok(
        docSheet(0).equipment.some((e) => e.id === sepId) && docSheet(0).valves.some((v) => v.id === valveId),
        'separator and valve endpoints must survive the funnel delete'
      );
      assert.ok(statusTextNow().includes('Deleted'), `status must contain 'Deleted', got "${statusTextNow()}"`);

      // Re-add the same literal line (check-14 push pattern), trace again,
      // and delete through the real Drafting-panel button.
      docSheet(0).lines.push(line);
      ui._renderDocumentSheet();
      ui._traceLineInSvg('L-77');
      assert.strictEqual(ui._selectedDocLineId, line.id || line.lineNumber, 're-traced L-77 must be selected');
      const btn = walkTree(ui.container).find(
        (el) =>
          el &&
          (el.id === 'pid-btn-delete-doc' ||
            (typeof el.getAttribute === 'function' && el.getAttribute('id') === 'pid-btn-delete-doc'))
      );
      assert.ok(btn, '#pid-btn-delete-doc must exist in the studio DOM');
      btn.click();
      assert.ok(!docSheet(0).lines.includes(line) && !findTipLine(), 'Drafting Delete button must delete the traced line');
      assert.strictEqual(docSymbolCount(), symbolsBefore, 'symbols must remain after the button delete');
    });

    check('24. Nothing-selected status: funnel returns false and status contains Nothing selected', () => {
      resetDocView();
      ui._selectedDocLineId = null;
      ui._selectedDocItemId = null;
      ui._docSelection = new Set();
      ui.selectedItem = null;
      const linesBefore = docSheet(0).lines.length;
      const symbolsBefore = docSymbolCount();
      assert.strictEqual(ui._deleteSelectedDocSelection(), false, 'funnel must return false with nothing selected');
      assert.ok(
        statusTextNow().includes('Nothing selected'),
        `status must contain 'Nothing selected', got "${statusTextNow()}"`
      );
      assert.strictEqual(docSheet(0).lines.length, linesBefore, 'nothing-selected funnel must not delete lines');
      assert.strictEqual(docSymbolCount(), symbolsBefore, 'nothing-selected funnel must not delete symbols');
    });

    check('25. Finish-to-nozzle orthogonal: pump -> off-row waypoint -> valve N1 direct click commits axis-aligned line', () => {
      resetDocView();
      const valve = docSheet(0).valves.find((v) => v.id === tipValveId);
      assert.ok(valve, 'precondition: check-14 gate valve must exist');
      const valveN1 = PIDDocumentModel.getSymbolNozzles(valve).find((n) => n.id === 'N1');
      assert.ok(valveN1, 'valve N1 must resolve');
      assert.deepStrictEqual(
        { x: valveN1.x, y: valveN1.y },
        { x: 490, y: 250 },
        'precondition: valve N1 tip at (490,250)'
      );

      const linesBefore = docSheet(0).lines.length;
      placeAt({ kind: 'equipment', type: 'pump' }, 107, 157);
      const pump = findEquipment((e) => e.type === 'pump' && e.x === 105 && e.y === 155);
      assert.ok(pump, 'fresh pump must be placed snapped at (105,155)');
      const pumpN2 = PIDDocumentModel.getSymbolNozzles(pump).find((n) => n.id === 'N2');
      assert.ok(pumpN2, 'pump discharge N2 must resolve');
      assert.deepStrictEqual({ x: pumpN2.x, y: pumpN2.y }, { x: 97, y: 143 }, 'pump N2 tip must be (97,143)');

      // Preconditions: the deliberately off-row waypoint click must land on
      // blank paper (no nozzle claim, no tee/segment claim).
      assert.strictEqual(
        ui._findNearestDocNozzle(400, 180, 12, docSheet(0)),
        null,
        'precondition: waypoint (400,180) must not hit a nozzle'
      );
      assert.strictEqual(
        ui._findNearestDocLineSegment(400, 180, 6, docSheet(0)),
        null,
        'precondition: waypoint (400,180) must not hit an existing segment'
      );

      ui._setMode('pipe');
      canvasMouseDownAt(pumpN2.x, pumpN2.y);
      assert.ok(ui._docPipe && ui._docPipe.start.itemId === pump.id, 'pipe must start at the pump nozzle');
      canvasMouseDownAt(400, 180);
      assert.ok(
        ui._docPipe && ui._docPipe.waypoints.length === 1,
        'off-row click must commit one waypoint and keep the pipe open'
      );
      assert.notStrictEqual(
        ui._docPipe.waypoints[0].y,
        valveN1.y,
        'waypoint must be deliberately off-row from the valve tip'
      );
      canvasMouseDownAt(valveN1.x, valveN1.y);
      assert.strictEqual(ui._docPipe, null, 'direct nozzle click must finish and clear the pipe');
      assert.strictEqual(docSheet(0).lines.length, linesBefore + 1, 'finish-to-nozzle must commit exactly one line');

      const line = docSheet(0).lines.find(
        (l) => l.from.itemId === pump.id && l.to.itemId === valve.id && l.to.nozzleId === 'N1'
      );
      assert.ok(line, 'committed line must run pump -> valve N1');
      assert.strictEqual(line.from.nozzleId, 'N2', 'committed line must start at pump N2');
      const pts = ui._docLinePoints(docSheet(0), line);
      assertExactAxisAligned(pts, '25 pump->waypoint->valve pipe');
      assert.deepStrictEqual(pts[0], { x: 97, y: 143 }, 'resolved start must be the pump N2 tip');
      assert.deepStrictEqual(
        pts[pts.length - 1],
        { x: 490, y: 250 },
        'resolved end must be the valve N1 tip'
      );
    });

    check('26. Drag-connected straightens: dragging separator +40mm vertically keeps pump pipe axis-aligned with elbow waypoint', () => {
      resetDocView();
      const sep = placeFreshSeparator(655, 305);
      assert.strictEqual(sep.x, 655, 'precondition: separator at x=655');
      assert.strictEqual(sep.y, 305, 'precondition: separator at y=305');
      placeAt({ kind: 'equipment', type: 'pump' }, 755, 305);
      const pump = findEquipment((e) => e.type === 'pump' && e.x === 755 && e.y === 305);
      assert.ok(pump, 'fresh pump must be placed at (755,305)');
      const sepN4 = PIDDocumentModel.getSymbolNozzles(sep).find((n) => n.id === 'N4');
      const pumpN1 = PIDDocumentModel.getSymbolNozzles(pump).find((n) => n.id === 'N1');
      assert.ok(sepN4 && pumpN1, 'separator N4 and pump N1 must resolve');
      assert.deepStrictEqual({ x: sepN4.x, y: sepN4.y }, { x: 673, y: 305 }, 'separator N4 tip must be (673,305)');
      assert.deepStrictEqual({ x: pumpN1.x, y: pumpN1.y }, { x: 735, y: 305 }, 'pump N1 tip must be (735,305)');

      assert.strictEqual(
        ui._findNearestDocNozzle(705, 305, 12, docSheet(0)),
        null,
        'precondition: on-row waypoint (705,305) must not hit a nozzle'
      );
      assert.strictEqual(
        ui._findNearestDocLineSegment(705, 305, 6, docSheet(0)),
        null,
        'precondition: on-row waypoint (705,305) must not hit an existing segment'
      );

      const linesBefore = docSheet(0).lines.length;
      ui._setMode('pipe');
      canvasMouseDownAt(sepN4.x, sepN4.y);
      assert.ok(ui._docPipe && ui._docPipe.start.itemId === sep.id, 'pipe must start at the separator nozzle');
      canvasMouseDownAt(705, 305);
      assert.ok(ui._docPipe && ui._docPipe.waypoints.length === 1, 'on-row click must commit one waypoint');
      canvasMouseDownAt(pumpN1.x, pumpN1.y);
      assert.strictEqual(ui._docPipe, null, 'nozzle finish must clear the pipe');
      assert.strictEqual(docSheet(0).lines.length, linesBefore + 1, 'pipe must commit exactly one line');
      const line = docSheet(0).lines.find((l) => l.from.itemId === sep.id && l.to.itemId === pump.id);
      assert.ok(line, 'horizontal separator->pump line must exist');
      assertExactAxisAligned(ui._docLinePoints(docSheet(0), line), '26 pre-drag horizontal pipe');

      // 11a drag pattern: mousedown on the real shape, window mousemove/mouseup.
      ui._setMode('select');
      ui.zoom = 1;
      ui.panX = 0;
      ui.panY = 0;
      const origY = sep.y;
      const wrapper = findDocWrapper(sep.id);
      assert.ok(wrapper, 'separator wrapper must render');
      const shape = (wrapper.querySelectorAll('rect') || []).find(
        (r) => !classAttrOf(r).split(/\s+/).includes('pid-doc-hit-rect')
      );
      assert.ok(shape, 'wrapper must contain a real shape rect besides the hit rect');
      mouseDownWithTarget(shape, sep.x, sep.y);
      assert.ok(ui._dragSymbol, 'shape-target mousedown must begin the drag');
      assert.strictEqual(
        ui._dragSymbol.el.getAttribute('data-item-id'),
        String(sep.id),
        'drag.el must be the separator wrapper'
      );
      windowMouseToSheet('mousemove', sep.x, origY + 40);
      windowMouseToSheet('mouseup', sep.x, origY + 40);
      assert.strictEqual(ui._dragSymbol, null, 'mouseup must finish the drag');

      const sepAfter = docSheet(0).equipment.find((e) => e.id === sep.id);
      assert.ok(sepAfter, 'separator must survive the drag');
      assert.strictEqual(sepAfter.x, 655, 'vertical drag must keep separator x');
      assert.strictEqual(sepAfter.y, origY + 40, 'vertical drag must move separator +40mm in y');
      assert.strictEqual(line.from.itemId, sep.id, 'line must still start at the separator (itemId endpoint)');
      assert.strictEqual(line.to.itemId, pump.id, 'line must still end at the pump (itemId endpoint)');
      assert.ok(
        Array.isArray(line.waypoints) && line.waypoints.length >= 1,
        `drag-commit straighten must leave an elbow waypoint, got ${JSON.stringify(line.waypoints)}`
      );
      const ptsAfter = ui._docLinePoints(docSheet(0), line);
      assertExactAxisAligned(ptsAfter, '26 after drag-commit straighten');
      assert.deepStrictEqual(ptsAfter[0], { x: 673, y: origY + 40 }, 'resolved start must follow the dragged separator N4 tip');
      assert.deepStrictEqual(ptsAfter[ptsAfter.length - 1], { x: 735, y: 305 }, 'resolved end must stay at the pump N1 tip');
    });

    check('27. Straighten legacy diagonal: context-menu Straighten Pipe orthogonalizes literal diagonal, endpoints unchanged, undo restores diagonal', () => {
      resetDocView();
      assert.ok(
        !docSheet(0).lines.some((l) => l.lineNumber === 'L-98'),
        'precondition: L-98 must not already exist'
      );
      const line = {
        id: 'line-L98-straighten',
        lineNumber: 'L-98',
        from: { x: 150, y: 400 },
        to: { x: 350, y: 520 },
        waypoints: [{ x: 250, y: 430 }],
        spec: { fluid: '' },
        direction: 'forward'
      };
      docSheet(0).lines.push(line);
      ui._renderDocumentSheet();
      const hasDiagonal = (pts) => pts.some((p, i) => i + 1 < pts.length && p.x !== pts[i + 1].x && p.y !== pts[i + 1].y);
      assert.ok(hasDiagonal(ui._docLinePoints(docSheet(0), line)), 'precondition: literal line must start diagonal');

      ui._showDocContextMenu(250, 430, null, line);
      const menu = ui._contextMenuEl;
      assert.ok(menu, 'doc context menu must render');
      const btn = walkTree(menu).find(
        (el) => el.nodeName === 'button' && String(el.textContent || '').trim() === 'Straighten Pipe'
      );
      assert.ok(btn, "'Straighten Pipe' button must render in the context menu");
      assert.notStrictEqual(btn.disabled, true, "'Straighten Pipe' must be enabled for the passed line");
      btn.click();

      const afterPts = ui._docLinePoints(docSheet(0), line);
      assertExactAxisAligned(afterPts, '27 straightened diagonal');
      assert.deepStrictEqual(line.from, { x: 150, y: 400 }, 'from endpoint must be unchanged by straighten');
      assert.deepStrictEqual(line.to, { x: 350, y: 520 }, 'to endpoint must be unchanged by straighten');
      assert.deepStrictEqual(afterPts[0], { x: 150, y: 400 }, 'resolved start must be the literal from point');
      assert.deepStrictEqual(
        afterPts[afterPts.length - 1],
        { x: 350, y: 520 },
        'resolved end must be the literal to point'
      );

      assert.strictEqual(ui.undo(), true, 'undo after Straighten Pipe must succeed');
      const restored = docSheet(0).lines.find((l) => l.lineNumber === 'L-98');
      assert.ok(restored, 'L-98 must still exist after undo');
      assert.deepStrictEqual(restored.from, { x: 150, y: 400 }, 'undo must keep the from endpoint');
      assert.deepStrictEqual(restored.to, { x: 350, y: 520 }, 'undo must keep the to endpoint');
      assert.ok(
        hasDiagonal(ui._docLinePoints(docSheet(0), restored)),
        'undo must restore the original diagonal routing'
      );
    });

    check('28. Rotate connected keeps orthogonal: R-rotate selected separator, connected valve pipe stays axis-aligned', () => {
      resetDocView();
      const sep = docSheet(0).equipment.find((e) => e.id === tipSepId);
      const valve = docSheet(0).valves.find((v) => v.id === tipValveId);
      assert.ok(sep && valve, 'precondition: check-14 separator and valve must exist');
      const expectedRotation = (((Number(sep.rotation) || 0) + 90) % 360 + 360) % 360;

      canvasMouseDownAt(sep.x, sep.y);
      windowMouseToSheet('mouseup', sep.x, sep.y);
      assert.strictEqual(ui._selectedDocItemId, sep.id, 'canvas click must select the separator');
      keyDown('r');
      const sepAfter = docSheet(0).equipment.find((e) => e.id === sep.id);
      assert.ok(sepAfter, 'separator must survive rotation');
      assert.strictEqual(sepAfter.rotation, expectedRotation, 'R must rotate the separator by 90 degrees (3b pattern)');

      const line = docSheet(0).lines.find(
        (l) => l.from.itemId === sep.id && l.from.nozzleId === 'N4' && l.to.itemId === valve.id && l.to.nozzleId === 'N1'
      );
      assert.ok(line, 'precondition: check-15 separator->valve pipe must exist');
      assert.strictEqual(line.from.itemId, sep.id, 'line must still start at the separator');
      assert.strictEqual(line.to.itemId, valve.id, 'line must still end at the valve');
      assertExactAxisAligned(
        ui._docLinePoints(docSheet(0), line),
        '28 separator->valve pipe after R rotation'
      );
    });

    check('29. Inline valve at bend: gate valve dropped on first segment of L line splits it into two axis-aligned lines', () => {
      resetDocView();
      assert.ok(
        !docSheet(0).lines.some((l) => l.lineNumber === 'L-99'),
        'precondition: L-99 must not already exist'
      );
      const bend = {
        id: 'line-L99-bend',
        lineNumber: 'L-99',
        from: { x: 100, y: 100 },
        to: { x: 300, y: 300 },
        waypoints: [{ x: 300, y: 100 }],
        spec: { fluid: '' },
        direction: 'forward'
      };
      docSheet(0).lines.push(bend);
      ui._renderDocumentSheet();
      const valvesBefore = docSheet(0).valves.length;
      const linesBefore = docSheet(0).lines.length;

      // Check-5 pattern: placeAt placement path calls _tryInlineDocValve on drop.
      placeAt({ kind: 'valve', type: 'gate-valve' }, 200, 100);
      assert.strictEqual(docSheet(0).valves.length, valvesBefore + 1, 'exactly one valve must be added');
      const valve = docSheet(0).valves.find((v) => v.x === 200 && v.y === 100);
      assert.ok(valve, 'inlined gate valve must sit at (200,100) on the first segment');
      assert.strictEqual(valve.rotation, 0, 'horizontal first segment means rotation 0');
      assert.ok(!docSheet(0).lines.includes(bend), 'original bend line must be replaced by the inline split');
      assert.strictEqual(docSheet(0).lines.length, linesBefore + 1, 'inline must replace 1 line with 2 lines');

      const halves = docSheet(0).lines.filter(
        (l) => (l.from && l.from.itemId === valve.id) || (l.to && l.to.itemId === valve.id)
      );
      assert.strictEqual(halves.length, 2, 'exactly two lines must touch the inlined valve');
      for (const half of halves) {
        assertExactAxisAligned(
          ui._docLinePoints(docSheet(0), half),
          '29 inline half ' + (half.lineNumber || half.id)
        );
      }
      assert.ok(
        halves.some((l) => l.from.x === 100 && l.from.y === 100 && l.to.itemId === valve.id && l.to.nozzleId === 'N1'),
        'left half must run from the bend start (100,100) to valve N1'
      );
      assert.ok(
        halves.some((l) => l.from.itemId === valve.id && l.from.nozzleId === 'N2' && l.to.x === 300 && l.to.y === 300),
        'right half must run from valve N2 to the bend end (300,300)'
      );
    });

    check('30. Contextmenu segment tolerance: right-click 8mm from horizontal line at zoom 0.5 (tol 20) opens menu with Delete + Straighten Pipe enabled', () => {
      const line = createFreeHorizontalLine(100, 555, 300);
      try {
        ui.zoom = 0.5;
        ui.panX = 0;
        ui.panY = 0;
        const pt = clientForSheet(200, 563);
        ui.elements.previewHost.dispatchEvent({
          type: 'contextmenu',
          target: ui.svgNode,
          clientX: pt.clientX,
          clientY: pt.clientY,
          preventDefault: () => {},
          stopPropagation: () => {}
        });
        const menu = ui._contextMenuEl;
        assert.ok(menu, 'contextmenu 8mm from the line at zoom 0.5 (tol 20mm) must open the doc menu');
        const buttons = walkTree(menu).filter((el) => el.nodeName === 'button');
        const deleteBtn = buttons.find((b) => String(b.textContent || '').trim() === 'Delete');
        const straightenBtn = buttons.find((b) => String(b.textContent || '').trim() === 'Straighten Pipe');
        assert.ok(deleteBtn, "menu must contain a 'Delete' button");
        assert.notStrictEqual(deleteBtn.disabled, true, "'Delete' must be enabled for the segment hit");
        assert.ok(straightenBtn, "menu must contain a 'Straighten Pipe' button");
        assert.notStrictEqual(straightenBtn.disabled, true, "'Straighten Pipe' must be enabled for the segment hit");
        // Prove the menu is bound to the segment-hit line, not a stale
        // selection: its Straighten action must name this line in status.
        straightenBtn.click();
        assert.ok(
          statusTextNow().includes('Straightened') && statusTextNow().includes(line.lineNumber),
          `Straighten from segment-hit menu must act on ${line.lineNumber}, got "${statusTextNow()}"`
        );
      } finally {
        ui.zoom = 1;
        ui.panX = 0;
        ui.panY = 0;
        if (typeof ui._closeDocContextMenu === 'function') ui._closeDocContextMenu();
      }
    });

    // --- 31-38. Completeness, palette, dropdowns, glyphs, tech, connected --
    // Adaptation notes (nothing silently weakened):
    //  * 31 places the valve batch on a final free row (y=555, 55mm pitch)
    //    via _addDocumentItem instead of a second sheet, so equipment and
    //    valve wrappers stay rendered together for the batch-count assert;
    //    the direct _addDocumentItem path also avoids inline-valve splitting.
    //    The saved doc JSON is restored in finally (loadDocumentJson +
    //    render) so the sweep cannot perturb the shared sequential doc.
    //  * 32 reads the _buildSymbolPalette() return value {panel, entries}
    //    directly: the boot palette renders every category at once
    //    (activeCat default 'all'); the cat-tab buttons toggle entry
    //    display, so Rotating/All tab clicks are still exercised.
    //  * 34 asserts on the doc sheet's newest item: _placeFromDropdown
    //    routes via _addPlacedSymbol -> _addDocumentItem, and the doc item
    //    carries the normalized type/actuator/location.
    //  * 36/37 select via _inspectItem(docItem) (allowed) instead of a
    //    canvas click, whose 25mm near-hit could tie-break on this crowded
    //    shared sheet. 38 does canvas-select both symbols, then renders
    //    the inspector for the sheet objects via _inspectItem.
    //  * 38 creates the pipe by literal push (check-14 pattern), then sets
    //    spec.fluid/sizeIn by direct doc mutation.
    const inspectorBodyEl = () => ui.elements.inspectorBody;
    const inspectorElById = (id) => walkTree(inspectorBodyEl()).find((el) => el && el.id === id) || null;
    const inspectorTextNow = () => String((inspectorBodyEl() && inspectorBodyEl().textContent) || '');
    const clickApplyChanges = () => {
      const btn = walkTree(inspectorBodyEl()).find(
        (el) => el.nodeName === 'button' && String(el.textContent || '').includes('Apply Changes')
      );
      assert.ok(btn, 'Apply Changes button must render in the inspector (check-18 pattern)');
      btn.click();
    };

    check('31. Completeness sweep: every EQUIPMENT_TYPES + VALVE_TYPES type nozzled, placed, rendered (wrappers/distinct draws); doc JSON restored', () => {
      resetDocView();
      const savedJson = ui.exportDocumentJson();
      const eqBefore = docSheet(0).equipment.length;
      const valvesBefore = docSheet(0).valves.length;
      const equipItemByType = {};
      const valveItemByType = {};
      const equipIds = [];
      const valveIds = [];
      const countBatchWrappers = (ids) => {
        const wanted = new Set(ids.map(String));
        return walkTree(ui.svgNode).filter(
          (el) =>
            el && typeof el.getAttribute === 'function' && wanted.has(String(el.getAttribute('data-item-id')))
        ).length;
      };
      try {
        // Nozzle sweep on plain objects (check-13 pattern).
        for (const type of PIDDocumentModel.EQUIPMENT_TYPES) {
          let nozzles = null;
          assert.doesNotThrow(() => {
            nozzles = PIDDocumentModel.getSymbolNozzles({ type, x: 400, y: 300, rotation: 0 });
          }, `${type} getSymbolNozzles must not throw`);
          assert.ok(Array.isArray(nozzles) && nozzles.length >= 1, `${type} must have at least 1 nozzle`);
        }
        for (const type of PIDDocumentModel.VALVE_TYPES) {
          let nozzles = null;
          assert.doesNotThrow(() => {
            nozzles = PIDDocumentModel.getSymbolNozzles({ type, x: 400, y: 300, rotation: 0 });
          }, `${type} getSymbolNozzles must not throw`);
          assert.ok(Array.isArray(nozzles) && nozzles.length >= 1, `${type} must have at least 1 nozzle`);
        }

        // Equipment batch on the spec grid (8 cols x 6 rows within 841x594).
        PIDDocumentModel.EQUIPMENT_TYPES.forEach((type, i) => {
          const col = i % 8;
          const row = Math.floor(i / 8);
          const item = ui._addDocumentItem('equipment', { type, x: 60 + col * 110, y: 60 + row * 90 });
          assert.ok(item, `placing ${type} via _addDocumentItem must return an item`);
          assert.strictEqual(item.type, type, `placed equipment type must round-trip as ${type}, got ${item.type}`);
          equipItemByType[type] = item;
          equipIds.push(item.id);
        });
        assert.doesNotThrow(() => ui._renderDocumentSheet(), 'rendering the equipment batch must not throw');
        assert.strictEqual(
          countBatchWrappers(equipIds),
          equipIds.length,
          'equipment batch must render one [data-item-id] wrapper per placed item'
        );
        for (const id of equipIds) {
          assert.ok(findDocWrapper(id), `wrapper [data-item-id="${id}"] must render for a swept equipment item`);
        }

        // Valve batch on the final free row, rendered together with equipment.
        PIDDocumentModel.VALVE_TYPES.forEach((type, i) => {
          const item = ui._addDocumentItem('valve', { type, x: 60 + i * 55, y: 555 });
          assert.ok(item, `placing ${type} via _addDocumentItem must return an item`);
          assert.strictEqual(item.type, type, `placed valve type must round-trip as ${type}, got ${item.type}`);
          valveItemByType[type] = item;
          valveIds.push(item.id);
        });
        assert.doesNotThrow(() => ui._renderDocumentSheet(), 'rendering the valve batch must not throw');
        assert.strictEqual(
          countBatchWrappers([...equipIds, ...valveIds]),
          equipIds.length + valveIds.length,
          'equipment+valve batches must render one wrapper per placed item'
        );

        // Distinct draws for the newly landed symbols.
        const sphereW = findDocWrapper(equipItemByType['sphere'].id);
        assert.ok(sphereW, 'sphere wrapper must render');
        assert.ok(
          (sphereW.querySelectorAll('circle') || []).length >= 1,
          'sphere wrapper must contain a circle'
        );
        const heaterW = findDocWrapper(equipItemByType['fired-heater'].id);
        assert.ok(heaterW, 'fired-heater wrapper must render');
        const heaterRects = (heaterW.querySelectorAll('rect') || []).filter(
          (r) => !classAttrOf(r).split(/\s+/).includes('pid-doc-hit-rect')
        );
        assert.ok(heaterRects.length >= 1, 'fired-heater wrapper must contain a body rect (besides hit rect)');
        assert.ok(
          (heaterW.querySelectorAll('line') || []).length >= 1,
          'fired-heater wrapper must contain a stack/coil line'
        );
        const needleW = findDocWrapper(valveItemByType['needle-valve'].id);
        assert.ok(
          (needleW.querySelectorAll('polygon') || []).some((p) =>
            String(p.getAttribute('points') || '').includes('-8,-5')
          ),
          "needle-valve wrapper polygon points must contain '-8,-5'"
        );
        const plugW = findDocWrapper(valveItemByType['plug-valve'].id);
        assert.ok(
          (plugW.querySelectorAll('polygon') || []).some((p) =>
            String(p.getAttribute('points') || '').includes('-10,0')
          ),
          "plug-valve wrapper polygon points must contain '-10,0'"
        );
        const diaphragmW = findDocWrapper(valveItemByType['diaphragm-valve'].id);
        assert.ok(
          (diaphragmW.querySelectorAll('path') || []).some((p) =>
            String(p.getAttribute('d') || '').includes('Q')
          ),
          "diaphragm-valve wrapper must contain a path with 'Q' (diaphragm dome)"
        );
      } finally {
        ui.loadDocumentJson(savedJson);
        ui._renderDocumentSheet();
      }
      assert.strictEqual(
        ui.exportDocumentJson(),
        savedJson,
        'doc JSON must be restored byte-identical after the invasive sweep'
      );
      assert.strictEqual(docSheet(0).equipment.length, eqBefore, 'equipment count must be restored after sweep');
      assert.strictEqual(docSheet(0).valves.length, valvesBefore, 'valve count must be restored after sweep');
    });

    check('32. Palette exposure: static+rotating entries == EQUIPMENT_TYPES, sphere/fired-heater/reciprocating labels, needle/plug/diaphragm valves, Rotating/All tabs', () => {
      resetDocView();
      assert.strictEqual(typeof ui._buildSymbolPalette, 'function', '_buildSymbolPalette must exist');
      const refs = ui._buildSymbolPalette();
      assert.ok(refs && refs.panel && Array.isArray(refs.entries), 'palette build must return {panel, entries}');
      const entries = refs.entries;
      const equipEntries = entries.filter(
        (e) => e && e.spec && e.spec.kind === 'equipment' && (e.category === 'static' || e.category === 'rotating')
      );
      assert.strictEqual(
        equipEntries.length,
        PIDDocumentModel.EQUIPMENT_TYPES.length,
        `static+rotating palette equipment entries (${equipEntries.length}) must equal EQUIPMENT_TYPES (${PIDDocumentModel.EQUIPMENT_TYPES.length})`
      );
      for (const type of PIDDocumentModel.EQUIPMENT_TYPES) {
        assert.strictEqual(
          equipEntries.filter((e) => e.spec.type === type).length,
          1,
          `palette must expose ${type} exactly once`
        );
      }
      const labelOfType = (type) => {
        const entry = equipEntries.find((e) => e.spec.type === type);
        return entry ? String(entry.el.textContent || '') : '';
      };
      assert.ok(/sphere/i.test(labelOfType('sphere')), `sphere palette label must say Sphere, got "${labelOfType('sphere')}"`);
      assert.ok(
        /fired heater/i.test(labelOfType('fired-heater')),
        `fired-heater palette label must say Fired Heater, got "${labelOfType('fired-heater')}"`
      );
      assert.ok(
        /reciprocating/i.test(labelOfType('reciprocating-pump')),
        `reciprocating-pump palette label must say Reciprocating, got "${labelOfType('reciprocating-pump')}"`
      );
      assert.ok(
        /reciprocating/i.test(labelOfType('reciprocating-compressor')),
        `reciprocating-compressor palette label must say Reciprocating, got "${labelOfType('reciprocating-compressor')}"`
      );
      const valveEntries = entries.filter((e) => e && e.spec && e.spec.kind === 'valve');
      for (const [type, labelRe] of [
        ['needle-valve', /needle/i],
        ['plug-valve', /plug/i],
        ['diaphragm-valve', /diaphragm/i]
      ]) {
        const entry = valveEntries.find((e) => e.spec.type === type);
        assert.ok(entry, `valve palette must expose ${type}`);
        assert.ok(
          labelRe.test(String(entry.el.textContent || '')),
          `${type} palette label must match ${labelRe}, got "${entry.el.textContent}"`
        );
      }
      const domEquipButtons = (refs.panel.querySelectorAll('.pid-symbol-palette-item') || []).filter(
        (b) => String(b.getAttribute('data-kind') || '') === 'equipment'
      );
      assert.strictEqual(
        domEquipButtons.length,
        PIDDocumentModel.EQUIPMENT_TYPES.length,
        'palette DOM equipment buttons must equal the model EQUIPMENT_TYPES count'
      );
      const catButton = (cat) =>
        walkTree(refs.panel).find(
          (el) =>
            el.nodeName === 'button' &&
            classAttrOf(el).split(/\s+/).includes('pid-palette-cat-btn') &&
            el.getAttribute('data-cat') === cat
        );
      const rotatingEntries = equipEntries.filter((e) => e.category === 'rotating');
      const staticEntries = equipEntries.filter((e) => e.category === 'static');
      assert.ok(rotatingEntries.length >= 1 && staticEntries.length >= 1, 'both static and rotating groups must render');
      const rotBtn = catButton('rotating');
      assert.ok(rotBtn, 'Rotating palette tab button must exist');
      rotBtn.click();
      for (const entry of rotatingEntries) {
        assert.notStrictEqual(entry.el.style && entry.el.style.display, 'none', 'rotating entries must show on the Rotating tab');
      }
      for (const entry of staticEntries) {
        assert.strictEqual(entry.el.style && entry.el.style.display, 'none', 'static entries must hide on the Rotating tab');
      }
      const allBtn = catButton('all');
      assert.ok(allBtn, 'All palette tab button must exist');
      allBtn.click();
      for (const entry of equipEntries) {
        assert.notStrictEqual(entry.el.style && entry.el.style.display, 'none', 'All tab must restore every equipment entry');
      }
    });

    check('33. Normalizer spots: swing_check/y_strainer/plug/needle valves + turboexpander/drum_v/sphere/fired_heater/reciprocating_pump equipment', () => {
      assert.strictEqual(ui._normalizeDocValveType('swing_check_valve'), 'check-valve');
      assert.strictEqual(ui._normalizeDocValveType('y_strainer'), 'strainer');
      assert.strictEqual(ui._normalizeDocValveType('plug_valve'), 'plug-valve');
      assert.strictEqual(ui._normalizeDocValveType('needle_valve'), 'needle-valve');
      assert.strictEqual(ui._normalizeDocEquipmentType('turboexpander'), 'gtg');
      assert.strictEqual(ui._normalizeDocEquipmentType('drum_v'), 'knockout_drum');
      assert.strictEqual(ui._normalizeDocEquipmentType('sphere'), 'sphere');
      assert.strictEqual(ui._normalizeDocEquipmentType('fired_heater'), 'fired-heater');
      assert.strictEqual(ui._normalizeDocEquipmentType('reciprocating_pump'), 'reciprocating-pump');
    });

    check('34. Dropdown PLC/MOV/SOV/PISTON: PLC location plc, MOV control-valve+motor, SOV control-valve+solenoid, PISTON control-valve+piston', () => {
      resetDocView();
      const instBefore = docSheet(0).instruments.length;
      ui._placeFromDropdown('instrument', 'PLC');
      assert.strictEqual(docSheet(0).instruments.length, instBefore + 1, 'PLC dropdown must add exactly one instrument');
      const plcInst = docSheet(0).instruments[docSheet(0).instruments.length - 1];
      assert.ok(plcInst, 'PLC dropdown instrument must exist on the doc sheet');
      assert.strictEqual(plcInst.location, 'plc', `PLC dropdown instrument location must be plc, got ${plcInst.location}`);

      const valvesBefore = docSheet(0).valves.length;
      ui._placeFromDropdown('valve', 'MOV');
      assert.strictEqual(docSheet(0).valves.length, valvesBefore + 1, 'MOV dropdown must add exactly one valve');
      let newestValve = docSheet(0).valves[docSheet(0).valves.length - 1];
      assert.strictEqual(newestValve.type, 'control-valve', `MOV type must normalize to control-valve, got ${newestValve.type}`);
      assert.strictEqual(newestValve.actuator, 'motor', `MOV actuator must be motor, got ${newestValve.actuator}`);

      ui._placeFromDropdown('valve', 'SOV');
      assert.strictEqual(docSheet(0).valves.length, valvesBefore + 2, 'SOV dropdown must add exactly one more valve');
      newestValve = docSheet(0).valves[docSheet(0).valves.length - 1];
      assert.strictEqual(newestValve.type, 'control-valve', `SOV type must normalize to control-valve, got ${newestValve.type}`);
      assert.strictEqual(newestValve.actuator, 'solenoid', `SOV actuator must be solenoid, got ${newestValve.actuator}`);

      ui._placeFromDropdown('valve', 'PISTON');
      assert.strictEqual(docSheet(0).valves.length, valvesBefore + 3, 'PISTON dropdown must add exactly one more valve');
      newestValve = docSheet(0).valves[docSheet(0).valves.length - 1];
      assert.strictEqual(newestValve.type, 'control-valve', `PISTON type must normalize to control-valve, got ${newestValve.type}`);
      assert.strictEqual(newestValve.actuator, 'piston', `PISTON actuator must be piston, got ${newestValve.actuator}`);
    });

    check('35. Actuator glyphs render: motor M, solenoid S + filled rect, piston rect, hydraulic filled rect, FC INK polygon', () => {
      resetDocView();
      const motor = ui._addDocumentItem('valve', { type: 'control-valve', actuator: 'motor', x: 760, y: 120 });
      const solenoid = ui._addDocumentItem('valve', { type: 'control-valve', actuator: 'solenoid', x: 760, y: 180 });
      const piston = ui._addDocumentItem('valve', { type: 'control-valve', actuator: 'piston', x: 760, y: 240 });
      const hydraulic = ui._addDocumentItem('valve', { type: 'control-valve', actuator: 'hydraulic', x: 760, y: 300 });
      const fcMotor = ui._addDocumentItem('valve', {
        type: 'control-valve',
        actuator: 'motor',
        failPosition: 'FC',
        x: 760,
        y: 360
      });
      for (const [label, item] of [
        ['motor', motor],
        ['solenoid', solenoid],
        ['piston', piston],
        ['hydraulic', hydraulic],
        ['fcMotor', fcMotor]
      ]) {
        assert.ok(item, `${label} control-valve must be placed via _addDocumentItem`);
      }
      assert.strictEqual(motor.actuator, 'motor');
      assert.strictEqual(solenoid.actuator, 'solenoid');
      assert.strictEqual(fcMotor.failPosition, 'FC', 'failPosition FC must be carried on the doc valve');
      ui._renderDocumentSheet();

      const textsOf = (w) =>
        walkTree(w)
          .filter((el) => el.nodeName === 'text')
          .map((el) => String(el.textContent || '').trim());
      const bodyRectsOf = (w) =>
        (w.querySelectorAll('rect') || []).filter(
          (r) => !classAttrOf(r).split(/\s+/).includes('pid-doc-hit-rect')
        );
      const hasInkFill = (w, tag) =>
        (w.querySelectorAll(tag) || []).some((el) =>
          String(el.getAttribute('fill') || '').toUpperCase().includes('111827')
        );

      const motorW = findDocWrapper(motor.id);
      assert.ok(motorW && textsOf(motorW).includes('M'), "motor wrapper must contain text 'M'");
      const solenoidW = findDocWrapper(solenoid.id);
      assert.ok(solenoidW && textsOf(solenoidW).includes('S'), "solenoid wrapper must contain text 'S'");
      assert.ok(hasInkFill(solenoidW, 'rect'), 'solenoid wrapper must contain a filled (#111827) rect');
      const pistonW = findDocWrapper(piston.id);
      assert.ok(pistonW && bodyRectsOf(pistonW).length >= 1, 'piston wrapper must contain a piston rect (besides hit rect)');
      const hydraulicW = findDocWrapper(hydraulic.id);
      assert.ok(hydraulicW && hasInkFill(hydraulicW, 'rect'), 'hydraulic wrapper must contain a filled (#111827) rect');

      const fcW = findDocWrapper(fcMotor.id);
      assert.ok(fcW, 'FC motor wrapper must render');
      const fcPolygons = fcW.querySelectorAll('polygon') || [];
      assert.ok(
        fcPolygons.some((p) => String(p.getAttribute('fill') || '').toUpperCase().includes('111827')),
        'FC wrapper must contain a filled (#111827) triangle polygon'
      );
      assert.ok(
        fcPolygons.some((p) => String(p.getAttribute('points') || '') === '10,-8 3,-5 10,-2'),
        'FC triangle points must be the FC geometry (10,-8 3,-5 10,-2)'
      );
    });

    check('36. Tech box pump: ratedFlow/head inputs persist numbers on Apply + export, clearing flow removes the key', () => {
      resetDocView();
      const pump = ui._addDocumentItem('equipment', { type: 'pump', x: 700, y: 430 });
      assert.ok(pump && pump.type === 'pump', 'pump must be placed via _addDocumentItem');
      ui._inspectItem(pump);
      assert.ok(inspectorTextNow().includes('Technical Data'), 'pump inspector must render the Technical Data section');
      const flowInput = inspectorElById('pid-inspect-tech-ratedFlowM3H');
      assert.ok(flowInput, '#pid-inspect-tech-ratedFlowM3H must exist for a pump');
      const headInput = inspectorElById('pid-inspect-tech-differentialHeadM');
      assert.ok(headInput, '#pid-inspect-tech-differentialHeadM must exist for a pump');
      flowInput.value = '120';
      headInput.value = '45';
      clickApplyChanges();

      const after = docSheet(0).equipment.find((e) => e.id === pump.id);
      assert.ok(after, 'pump must still exist after Apply');
      assert.strictEqual(after.ratedFlowM3H, 120, 'ratedFlowM3H must write back as number 120');
      assert.strictEqual(after.differentialHeadM, 45, 'differentialHeadM must write back as number 45');
      assert.ok(ui.exportDocumentJson().includes('ratedFlowM3H'), 'exported JSON must include ratedFlowM3H');

      ui._inspectItem(after);
      const flowAgain = inspectorElById('pid-inspect-tech-ratedFlowM3H');
      assert.ok(flowAgain, 're-inspected pump must re-render the flow tech input');
      assert.strictEqual(String(flowAgain.value), '120', 're-inspect must reflect the persisted flow value');
      flowAgain.value = '';
      clickApplyChanges();
      const cleared = docSheet(0).equipment.find((e) => e.id === pump.id);
      assert.ok(cleared, 'pump must still exist after clearing flow');
      assert.ok(!('ratedFlowM3H' in cleared), 'clearing flow + Apply must remove the ratedFlowM3H key');
      assert.strictEqual(cleared.differentialHeadM, 45, 'differentialHeadM must survive clearing the flow');
    });

    check('37. Tech by family: separator volumeM3, valve cvValue+failPosition select, instrument location/functionLetters, dcs Apply, FT-9 tag resync', () => {
      resetDocView();
      const sep = ui._addDocumentItem('equipment', { type: 'vertical_separator', x: 760, y: 430 });
      assert.ok(sep && sep.type === 'vertical_separator', 'separator must be placed via _addDocumentItem');
      ui._inspectItem(sep);
      assert.ok(inspectorTextNow().includes('Technical Data'), 'separator inspector must render Technical Data');
      assert.ok(inspectorElById('pid-inspect-tech-volumeM3'), '#pid-inspect-tech-volumeM3 must exist for a separator');

      const valve = ui._addDocumentItem('valve', { type: 'gate-valve', x: 760, y: 490 });
      assert.ok(valve && valve.type === 'gate-valve', 'valve must be placed via _addDocumentItem');
      ui._inspectItem(valve);
      assert.ok(inspectorElById('pid-inspect-tech-cvValue'), '#pid-inspect-tech-cvValue must exist for a valve');
      const failSelect = inspectorElById('pid-inspect-tech-failPosition');
      assert.ok(failSelect, '#pid-inspect-tech-failPosition must exist for a valve');
      assert.strictEqual(
        String(failSelect.nodeName || '').toLowerCase(),
        'select',
        'failPosition tech input must be a select'
      );

      // PT preset via the check-6a placeAt pattern.
      placeAt({ kind: 'instrument', type: 'instrument', location: 'field', functionLetters: 'PT' }, 157, 522);
      const inst = docSheet(0).instruments.find((i) => i.functionLetters === 'PT' && i.x === 155 && i.y === 520);
      assert.ok(inst, 'fresh PT instrument must be placed snapped at (155,520)');
      ui._inspectItem(inst);
      assert.ok(
        inspectorElById('pid-inspect-tech-functionLetters'),
        '#pid-inspect-tech-functionLetters must exist for an instrument'
      );
      const locationSelect = inspectorElById('pid-inspect-tech-location');
      assert.ok(locationSelect, '#pid-inspect-tech-location must exist for an instrument');
      assert.strictEqual(
        String(locationSelect.nodeName || '').toLowerCase(),
        'select',
        'location tech input must be a select'
      );
      locationSelect.value = 'dcs';
      clickApplyChanges();
      const instAfter = docSheet(0).instruments.find((i) => i.id === inst.id);
      assert.ok(instAfter, 'instrument must still exist after tech Apply');
      assert.strictEqual(instAfter.location, 'dcs', 'tech location Apply must write dcs to the doc instrument');

      const oldTag = instAfter.tag;
      assert.ok(oldTag, 'instrument must carry a tag before the resync edit');
      assert.strictEqual(ui._applyInspectorEdit(oldTag, { tag: 'FT-9' }), true, 'tag edit must report success (12g pattern)');
      const instFinal = docSheet(0).instruments.find((i) => i.id === inst.id);
      assert.ok(instFinal, 'instrument must still exist after the tag edit');
      assert.strictEqual(instFinal.tag, 'FT-9', 'doc instrument tag must be FT-9');
      assert.strictEqual(instFinal.functionLetters, 'FT', 'instrument tag change must resync functionLetters to FT');
    });

    check('38. Connected Lines box: separator+valve pipe (Water, 4in) summaries on both endpoints + valve mounted-line summary', () => {
      resetDocView();
      assert.ok(!docSheet(0).lines.some((l) => l.lineNumber === 'L-388'), 'precondition: L-388 must not already exist');
      const sep = ui._addDocumentItem('equipment', { type: 'vertical_separator', x: 780, y: 80 });
      const valve = ui._addDocumentItem('valve', { type: 'gate-valve', x: 700, y: 80, lineNumber: 'L-388' });
      assert.ok(sep && valve, 'separator and valve must be placed via _addDocumentItem');
      assert.strictEqual(valve.lineNumber, 'L-388', 'valve lineNumber must be carried on the doc valve');

      const line = {
        id: 'line-L388-connected',
        lineNumber: 'L-388',
        from: { itemId: sep.id, nozzleId: 'N4' },
        to: { itemId: valve.id, nozzleId: 'N1' },
        waypoints: [],
        spec: { fluid: '', material: '' },
        direction: 'forward'
      };
      docSheet(0).lines.push(line);
      line.spec.fluid = 'Water';
      line.sizeIn = 4;
      ui._renderDocumentSheet();
      const sepNow = () => docSheet(0).equipment.find((e) => e.id === sep.id);
      const valveNow = () => docSheet(0).valves.find((v) => v.id === valve.id);
      assert.ok(sepNow() && valveNow(), 'both endpoint symbols must exist on the sheet');

      canvasMouseDownAt(sepNow().x, sepNow().y);
      windowMouseToSheet('mouseup', sepNow().x, sepNow().y);
      assert.strictEqual(ui._selectedDocItemId, sep.id, 'canvas click must select the separator');
      ui._inspectItem(sepNow());
      let text = inspectorTextNow();
      assert.ok(text.includes('Connected Lines'), 'separator inspector must render the Connected Lines box');
      assert.ok(text.includes('L-388'), 'separator connected summary must include the line number L-388');
      assert.ok(text.includes('Water'), 'separator connected summary must include fluid Water');

      canvasMouseDownAt(valveNow().x, valveNow().y);
      windowMouseToSheet('mouseup', valveNow().x, valveNow().y);
      assert.strictEqual(ui._selectedDocItemId, valve.id, 'canvas click must select the valve');
      ui._inspectItem(valveNow());
      text = inspectorTextNow();
      assert.ok(text.includes('L-388'), 'valve inspector must include the mounted/connected line number L-388');
      const mounted = walkTree(inspectorBodyEl()).find((el) =>
        classAttrOf(el).split(/\s+/).includes('pid-valve-line-summary')
      );
      assert.ok(mounted, 'valve inspector must render the mounted-line summary element near the line field');
      assert.ok(
        String(mounted.textContent || '').includes('L-388'),
        'mounted-line summary must name L-388'
      );
    });

    // --- 39-46. Inspector choices, immediate apply, CSS/source contracts -----
    // Adaptation notes (harness realities, nothing silently weakened):
    //  * FakeElement has no label.htmlFor reflection, so 39 reads the 'for'
    //    attribute the implementation sets via setAttribute('for', id)
    //    (falling back to .htmlFor when present) — same contract, DOM-real.
    //  * 40/41 dispatch a real Event('change') through FakeElement's
    //    dispatchEvent registry — the harness-native equivalent of the
    //    browser change event — instead of the check-18 value+Apply-click
    //    path, because Direction/Colour now apply on change with no Apply.
    //  * 44 locates the blank failPosition option by value '' rather than
    //    options[0]: _techFieldSpecsFor orders options ['FC','FO',''], so the
    //    blank is last; the '— none —' label contract is identical.
    //  * 43 normalizes Clean ISA ON via _toggleCleanIsaMode(true) first, so
    //    the OFF->ON button-click sequence is deterministic in routed mode.
    const dispatchChange = (el) => {
      assert.ok(el, 'dispatchChange requires an element');
      try {
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } catch (_err) {
        el.dispatchEvent({ type: 'change', target: el });
      }
    };

    check('39. Line inspector choices: empty chem/material initial + placeholder, datalists (Nitrogen / ASTM A106), label htmlFor', () => {
      resetDocView();
      assert.ok(
        !docSheet(0).lines.some((l) => l.lineNumber === 'L-399'),
        'precondition: L-399 must not already exist'
      );
      const line399 = {
        id: 'line-L399-choices',
        lineNumber: 'L-399',
        from: { x: 600, y: 520 },
        to: { x: 700, y: 520 },
        waypoints: [],
        spec: { fluid: '', material: '', class: '', insulation: '' },
        direction: 'forward'
      };
      docSheet(0).lines.push(line399);
      ui._renderDocumentSheet();
      try {
        ui._traceLineInSvg('L-399');
        assert.ok(ui._selectedDocLineId, 'trace must select the L-399 doc line');

        const chemInput = inspectorElById('pid-inspect-chemical');
        assert.ok(chemInput, '#pid-inspect-chemical must render for the traced line');
        assert.strictEqual(
          chemInput.value,
          '',
          'unset fluid must initialise the chemical input to an empty string'
        );
        assert.ok(
          String(chemInput.placeholder || '').includes('Not set'),
          'unset chemical input must carry the Not-set placeholder'
        );
        const chemListId = chemInput.getAttribute && chemInput.getAttribute('list');
        assert.ok(chemListId, 'chemical input must point at a datalist via its list attribute');
        const datalists = walkTree(inspectorBodyEl()).filter(
          (el) => el && el.nodeName === 'datalist'
        );
        const chemList = datalists.find((el) => el.id === chemListId);
        assert.ok(chemList, `chemical datalist #${chemListId} must render in the inspector`);
        const chemOptions = (chemList.children || []).filter(
          (el) => el && el.nodeName === 'option'
        );
        assert.ok(
          chemOptions.length >= 8,
          `chemical datalist must offer >=8 options, got ${chemOptions.length}`
        );
        assert.ok(
          chemOptions.some(
            (o) => o.value === 'Nitrogen' || String(o.textContent || '') === 'Nitrogen'
          ),
          'chemical datalist must include Nitrogen'
        );

        const matInput = inspectorElById('pid-inspect-material-spec');
        assert.ok(matInput, '#pid-inspect-material-spec must render');
        assert.strictEqual(
          matInput.value,
          '',
          'unset material must initialise the material input to an empty string'
        );
        const matListId = matInput.getAttribute && matInput.getAttribute('list');
        assert.ok(matListId, 'material input must point at a datalist via its list attribute');
        const matList = datalists.find((el) => el.id === matListId);
        assert.ok(matList, `material datalist #${matListId} must render in the inspector`);
        const matOptions = (matList.children || []).filter(
          (el) => el && el.nodeName === 'option'
        );
        assert.ok(
          matOptions.length >= 5,
          `material datalist must offer >=5 options, got ${matOptions.length}`
        );
        assert.ok(
          matOptions.some(
            (o) =>
              String(o.value || '').includes('ASTM A106') ||
              String(o.textContent || '').includes('ASTM A106')
          ),
          'material datalist must include an ASTM A106 option'
        );

        const htmlForOf = (input) => {
          const container = input.parentElement;
          assert.ok(container, 'inspect input must sit inside its field container');
          const lbl = (container.children || []).find((el) => el && el.nodeName === 'label');
          assert.ok(lbl, 'field container must render a label element');
          return lbl.htmlFor !== undefined && lbl.htmlFor !== null && lbl.htmlFor !== ''
            ? lbl.htmlFor
            : lbl.getAttribute && lbl.getAttribute('for');
        };
        assert.strictEqual(
          htmlForOf(chemInput),
          chemInput.id,
          'chemical label htmlFor/for must equal the chemical input id'
        );
        assert.strictEqual(
          htmlForOf(matInput),
          matInput.id,
          'material label htmlFor/for must equal the material input id'
        );
      } finally {
        const sheet = docSheet(0);
        const idx = sheet.lines.findIndex((l) => l.lineNumber === 'L-399');
        if (idx >= 0) sheet.lines.splice(idx, 1);
        ui._renderDocumentSheet();
      }
    });

    // 40/41 adaptation: L-77 does not survive to the tail (earlier Delete
    // checks remove it), so both push a fresh literal free-endpoint line
    // (check-14/39 pattern) and resolve it live from the doc by lineNumber.
    const findImmediateLine = () => docSheet(0).lines.find((l) => l.lineNumber === 'L-40D') || null;
    const ensureImmediateLine = () => {
      let existing = findImmediateLine();
      if (!existing) {
        existing = {
          id: 'line-L40D-immediate',
          lineNumber: 'L-40D',
          from: { x: 600, y: 60 },
          to: { x: 700, y: 60 },
          waypoints: [],
          spec: { fluid: '', material: '', class: '', insulation: '' },
          direction: 'forward'
        };
        docSheet(0).lines.push(existing);
      }
      existing.direction = 'forward';
      delete existing.color;
      ui._renderDocumentSheet();
      return findImmediateLine();
    };

    check('40. Direction immediate apply: change writes doc direction without Apply; undo restores forward', () => {
      resetDocView();
      const line = ensureImmediateLine();
      assert.ok(line, 'L-40D must exist');

      ui._traceLineInSvg('L-40D');
      assert.ok(ui._selectedDocLineId, 'trace must select L-40D');
      const dirSelect = inspectorElById('pid-inspect-direction');
      assert.ok(dirSelect, 'Direction select #pid-inspect-direction must render');
      assert.strictEqual(
        String(dirSelect.value),
        'forward',
        'precondition: Direction select must start at forward'
      );

      dirSelect.value = 'reverse';
      dispatchChange(dirSelect);

      const after = findImmediateLine();
      assert.ok(after, 'L-40D must still exist after the change');
      assert.strictEqual(
        after.direction,
        'reverse',
        'change must write the doc direction immediately (no Apply click)'
      );
      assert.strictEqual(ui.undo(), true, 'undo of the immediate direction write must succeed');
      assert.strictEqual(
        findImmediateLine().direction,
        'forward',
        'undo must restore the forward direction'
      );
    });

    check('41. Colour immediate apply: colour change writes doc colour + stroke; Auto re-check nulls it (no Apply)', () => {
      resetDocView();
      const line = ensureImmediateLine();
      assert.ok(line, 'L-40D must exist');

      ui._traceLineInSvg('L-40D');
      const colourInput = inspectorElById('pid-inspect-colour');
      const colourAuto = inspectorElById('pid-inspect-colour-auto');
      assert.ok(colourInput && colourAuto, 'Colour input + Auto checkbox must render');
      assert.strictEqual(
        colourAuto.checked,
        true,
        'precondition: no doc colour means Auto starts checked'
      );

      colourAuto.checked = false;
      dispatchChange(colourAuto);
      colourInput.value = '#0277bd';
      dispatchChange(colourInput);

      const afterColour = findImmediateLine();
      assert.ok(afterColour, 'L-40D must still exist after the colour change');
      assert.strictEqual(
        String(afterColour.color || '').toLowerCase(),
        '#0277bd',
        'colour change must write the doc colour immediately (no Apply click)'
      );
      const poly = findRenderedLine('L-40D');
      assert.ok(poly, 'rendered L-40D polyline must exist after the colour change');
      assert.strictEqual(
        String(poly.getAttribute('stroke') || '').toLowerCase(),
        '#0277bd',
        'rendered stroke must equal the new colour'
      );

      colourAuto.checked = true;
      dispatchChange(colourAuto);
      const afterAuto = findImmediateLine();
      assert.ok(
        afterAuto.color === null || afterAuto.color === undefined,
        're-checking Auto must null/absent the doc colour'
      );
      delete afterAuto.color;
      ui._renderDocumentSheet();
      const sheet = docSheet(0);
      const idx = sheet.lines.findIndex((l) => l.lineNumber === 'L-40D');
      if (idx >= 0) sheet.lines.splice(idx, 1);
      ui._renderDocumentSheet();
    });

    check('42. CSS contract: .pid-inspector-body rule sets min-height: 0 in shell.css', () => {
      const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'styles', 'shell.css'), 'utf8');
      assert.ok(
        /\.pid-inspector-body\s*\{[^}]*min-height\s*:\s*0/.test(css),
        'shell.css .pid-inspector-body rule must set min-height: 0'
      );
    });

    check('43. Clean View sync in routed doc mode: OFF then ON clicks keep .active matching viewOptions', () => {
      resetDocView();
      assert.strictEqual(
        ui._shouldRouteToDocument(),
        true,
        'precondition: the white harness runs in routed doc mode'
      );
      const btn = ui.elements.btnCleanIsa;
      assert.ok(btn, '#pid-btn-clean-isa must exist in the harness DOM');

      ui._toggleCleanIsaMode(true);
      assert.strictEqual(ui.viewOptions.cleanIsaMode, true, 'precondition: Clean ISA normalised ON');
      assert.strictEqual(
        btn.classList.contains('active'),
        true,
        'ON state must sync .active even in routed doc mode'
      );

      btn.click();
      assert.strictEqual(ui.viewOptions.cleanIsaMode, false, 'first click must turn Clean ISA OFF');
      assert.strictEqual(
        btn.classList.contains('active'),
        false,
        'OFF state must clear .active in routed doc mode (sync before routed early-return)'
      );
      assert.strictEqual(
        ui._shouldRouteToDocument(),
        true,
        'still routed after the OFF click (doc mode throughout)'
      );

      btn.click();
      assert.strictEqual(ui.viewOptions.cleanIsaMode, true, 'second click must turn Clean ISA back ON');
      assert.strictEqual(
        btn.classList.contains('active'),
        true,
        'ON state must re-sync .active in routed doc mode'
      );
    });

    check('44. Tech failPosition blank option: value-empty option is labelled none (located by value; blank is last)', () => {
      resetDocView();
      const valve = ui._addDocumentItem('valve', { type: 'gate-valve', x: 620, y: 520 });
      assert.ok(valve && valve.type === 'gate-valve', 'valve must be placed via _addDocumentItem');
      ui._inspectItem(valve);

      const failSelect = inspectorElById('pid-inspect-tech-failPosition');
      assert.ok(failSelect, '#pid-inspect-tech-failPosition must exist for a valve');
      assert.strictEqual(
        String(failSelect.nodeName || '').toLowerCase(),
        'select',
        'failPosition tech input must be a select'
      );
      const options = (failSelect.children || []).filter(
        (el) => el && el.nodeName === 'option'
      );
      assert.ok(options.length >= 1, 'failPosition select must render options');
      const blank = options.find((o) => String(o.value) === '');
      assert.ok(blank, 'failPosition select must carry a value-empty (blank) option');
      assert.ok(
        String(blank.textContent || '').toLowerCase().includes('none'),
        `blank failPosition option must be labelled none, got "${blank.textContent}"`
      );
    });

    check('45. Minimap mousedown stopPropagation: DOM dispatch is swallowed + source wiring present', () => {
      const minimap = ui.elements && ui.elements.minimap;
      assert.ok(minimap, 'minimap element must exist in the harness DOM');
      let stopped = 0;
      minimap.dispatchEvent({
        type: 'mousedown',
        target: minimap,
        stopPropagation: () => {
          stopped++;
        }
      });
      assert.ok(
        stopped >= 1,
        'minimap mousedown must call stopPropagation (no canvas drag/pan leak)'
      );
      const src = fs.readFileSync(
        path.join(__dirname, '..', 'src', 'ui', 'pid_studio_ui.js'),
        'utf8'
      );
      assert.ok(
        /minimap\.addEventListener\(\s*['"]mousedown['"][\s\S]{0,300}stopPropagation/.test(src),
        'pid_studio_ui.js source must wire minimap mousedown -> stopPropagation'
      );
    });

    check('46. Menubar exclusion source contract: app.js queries .ws-menu-trigger:not(.pid-menu-trigger)', () => {
      const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'app.js'), 'utf8');
      assert.ok(
        src.includes(':not(.pid-menu-trigger)'),
        'app.js must exclude P&ID menu triggers via :not(.pid-menu-trigger)'
      );
    });

    // --- 47-49. PID panel splitters (#pid-split-lib / #pid-split-insp) --------
    // Harness adaptation (verified): the handles are the real rendered
    // FakeElements (ui.elements.splitLib / splitInsp) wired by
    // _wirePanelSplitter. Mousedown goes on the handle element; the drag
    // move/up handlers are registered on the fake window at mousedown, so
    // they are fired via the shared dispatchWindow helper with RAW clientX
    // (splitter drags use client deltas directly, unlike sheet-coord drags
    // which go through clientForSheet). Widths are applied as inline
    // style.width on the sidebar/drawer elements; this fake's elements
    // carry no offsetWidth, so _currentLibWidth/_currentInspWidth read the
    // inline style back. localStorage is not stubbed in this harness, so
    // persistence calls no-op by design and only inline widths are asserted.
    const pidLibHandle = () => ui.elements.splitLib || ui._splitLibEl;
    const pidInspHandle = () => ui.elements.splitInsp || ui._splitInspEl;
    const pidLibSidebarEl = () => ui.elements.librarySidebar;
    const pidInspDrawerEl = () => ui.elements.inspectorDrawer || ui.inspectorDrawer;
    const pidSplitMouse = (type, clientX, clientY = 100) =>
      dispatchWindow(type, {
        type,
        clientX,
        clientY,
        button: 0,
        preventDefault: () => {},
        stopPropagation: () => {}
      });
    const pidSplitDown = (handle, clientX, clientY = 100) =>
      handle.dispatchEvent({
        type: 'mousedown',
        button: 0,
        clientX,
        clientY,
        target: handle,
        preventDefault: () => {},
        stopPropagation: () => {}
      });
    const resetPidPanelWidths = () => {
      if (ui.isLibraryCollapsed) ui._toggleLibrarySidebar(false);
      if (ui.isInspectorCollapsed) ui._toggleInspector();
      ui._restorePanelWidths();
    };

    check('47. PID lib splitter: drag +60 => 284px inline, ArrowRight +8, overshoot clamps <=420px', () => {
      resetPidPanelWidths();
      const handle = pidLibHandle();
      const libEl = pidLibSidebarEl();
      assert.ok(handle && handle.id === 'pid-split-lib', '#pid-split-lib handle must render');
      assert.ok(libEl, 'library sidebar element must exist');
      assert.strictEqual(libEl.style.width, '224px', 'precondition: library starts at the 224px default inline width');

      pidSplitDown(handle, 200);
      assert.ok(ui._panelSplitDrag && ui._panelSplitDrag.kind === 'lib', 'lib mousedown must start the panel-split drag');
      pidSplitMouse('mousemove', 260);
      assert.strictEqual(libEl.style.width, '284px', 'drag +60 must apply library inline width 284px live (224+60)');
      pidSplitMouse('mouseup', 260);
      assert.strictEqual(libEl.style.width, '284px');
      assert.strictEqual(ui._panelSplitDrag, null, 'mouseup must end the lib splitter drag');

      handle.dispatchEvent({
        type: 'keydown',
        key: 'ArrowRight',
        shiftKey: false,
        target: handle,
        preventDefault: () => {},
        stopPropagation: () => {}
      });
      assert.strictEqual(libEl.style.width, '292px', 'ArrowRight on lib handle must add +8 (284->292)');

      pidSplitDown(handle, 292);
      pidSplitMouse('mousemove', 292 + 100000);
      assert.strictEqual(libEl.style.width, '420px', 'overshoot drag must clamp library inline width to the 420px max');
      pidSplitMouse('mouseup', 292 + 100000);
      assert.strictEqual(libEl.style.width, '420px');
      assert.ok(parseFloat(libEl.style.width) <= 420, 'clamped library width must be <=420');
    });

    check('48. PID insp splitter: drag left (dx=-60) grows inspector 268px -> 328px inline (direction)', () => {
      resetPidPanelWidths();
      const handle = pidInspHandle();
      const inspEl = pidInspDrawerEl();
      assert.ok(handle && handle.id === 'pid-split-insp', '#pid-split-insp handle must render');
      assert.ok(inspEl, 'inspector drawer element must exist');
      assert.strictEqual(inspEl.style.width, '268px', 'precondition: inspector starts at the 268px default inline width');

      pidSplitDown(handle, 600);
      assert.ok(ui._panelSplitDrag && ui._panelSplitDrag.kind === 'insp', 'insp mousedown must start the panel-split drag');
      pidSplitMouse('mousemove', 540);
      assert.strictEqual(inspEl.style.width, '328px', 'dragging the insp handle left (-60) must GROW the inspector to 328px (268+60)');
      pidSplitMouse('mouseup', 540);
      assert.strictEqual(inspEl.style.width, '328px');
      assert.strictEqual(ui._panelSplitDrag, null, 'mouseup must end the insp splitter drag');
    });

    check('49. PID lib splitter collapsed guard: drag/keyboard ignored while collapsed; widths restored after', () => {
      resetPidPanelWidths();
      const handle = pidLibHandle();
      const libEl = pidLibSidebarEl();
      const inspEl = pidInspDrawerEl();
      assert.ok(handle && libEl && inspEl, 'PID splitter handles/panels must exist');
      assert.strictEqual(libEl.style.width, '224px', 'precondition: library restored to 224px before collapse');

      ui._toggleLibrarySidebar(true);
      assert.strictEqual(ui.isLibraryCollapsed, true, 'precondition: library collapsed');
      assert.strictEqual(libEl.style.width, '', 'collapsed library must clear its inline width');

      pidSplitDown(handle, 200);
      assert.ok(!ui._panelSplitDrag, 'collapsed lib handle mousedown must not start a drag');
      pidSplitMouse('mousemove', 260);
      pidSplitMouse('mouseup', 260);
      assert.strictEqual(libEl.style.width, '', 'collapsed guard: drag must leave the library inline width unchanged (cleared)');
      assert.strictEqual(ui._pidLibW, 224, 'collapsed guard: drag must not change the remembered library width');

      handle.dispatchEvent({
        type: 'keydown',
        key: 'ArrowRight',
        shiftKey: false,
        target: handle,
        preventDefault: () => {},
        stopPropagation: () => {}
      });
      assert.strictEqual(libEl.style.width, '', 'collapsed guard: ArrowRight must not resize the collapsed library');

      // Cleanup: restore default panel widths after the splitter session.
      ui._toggleLibrarySidebar(false);
      resetPidPanelWidths();
      assert.strictEqual(libEl.style.width, '224px', 'cleanup: library inline width restored to 224px');
      assert.strictEqual(inspEl.style.width, '268px', 'cleanup: inspector inline width restored to 268px');
    });

    // --- 50-52. Minimap jump, signal preview, DXF clone points --------------
    await checkAsync(
      '50. Minimap: toggle on (key n), canvas in container after render, pointerdown+move jumps (pan changes), click no-throw',
      async () => {
        resetDocView();
        const savedJson = ui.exportDocumentJson();
        try {
          placeAt({ kind: 'equipment', type: 'pump' }, 707, 157);
          const pump = docSheet(0).equipment[docSheet(0).equipment.length - 1];
          assert.ok(pump && pump.type === 'pump', 'fresh minimap pump must be placed');
          const noz = PIDDocumentModel.getSymbolNozzles(pump).find((n) => n.id === 'N2');
          assert.ok(noz, 'pump N2 must resolve');
          ui._setMode('pipe');
          canvasMouseDownAt(noz.x, noz.y);
          assert.ok(ui._docPipe && ui._docPipe.start.itemId === pump.id, 'pipe must start at the fresh pump nozzle');
          canvasMouseDownAt(noz.x + 70, noz.y + 2);
          ui._setMode('select');
          assert.ok(docSheet(0).lines.length > 0, 'pipe must commit before the minimap jump');

          if (ui.showMinimap) ui._toggleMinimap();
          keyDown('n');
          assert.strictEqual(ui.showMinimap, true, "key 'n' must toggle the minimap on");
          ui._renderDocumentSheet();
          const minimapEl = ui.elements.minimap;
          assert.ok(minimapEl, 'minimap container must exist');
          const canvases = walkTree(minimapEl).filter((el) => el.nodeName === 'canvas');
          assert.ok(canvases.length >= 1, 'minimap container must contain a canvas element after render');
          assert.ok(
            ui._minimapCanvas && canvases.includes(ui._minimapCanvas),
            'minimap canvas element must live inside the minimap container'
          );

          ui.panX = 0;
          ui.panY = 0;
          let jumpCalls = 0;
          const origJump = ui._jumpToMinimapPoint;
          ui._jumpToMinimapPoint = function (mx, my) {
            jumpCalls++;
            return origJump.call(ui, mx, my);
          };
          try {
            const rect = minimapEl.getBoundingClientRect();
            const pointerEvent = (type, dx, dy) => ({
              type,
              target: minimapEl,
              clientX: rect.left + dx,
              clientY: rect.top + dy,
              pointerId: 1,
              preventDefault: () => {},
              stopPropagation: () => {}
            });
            minimapEl.dispatchEvent(pointerEvent('pointerdown', 10, 10));
            assert.strictEqual(ui._minimapDragging, true, 'pointerdown on minimap must start a minimap drag');
            minimapEl.dispatchEvent(pointerEvent('pointermove', 80, 56));
            assert.ok(jumpCalls >= 1, 'pointermove over minimap must call _jumpToMinimapPoint');
            assert.ok(ui.panX !== 0 || ui.panY !== 0, `minimap jump must move the view (pan ${ui.panX},${ui.panY})`);
            minimapEl.dispatchEvent(pointerEvent('pointerup', 80, 56));
            const jumpsBeforeClick = jumpCalls;
            assert.doesNotThrow(
              () => minimapEl.dispatchEvent(pointerEvent('click', 80, 56)),
              'minimap click after a moved drag must not throw'
            );
            assert.strictEqual(jumpCalls, jumpsBeforeClick, 'click ending a moved drag must be swallowed (no second jump)');
            assert.doesNotThrow(
              () => minimapEl.dispatchEvent(pointerEvent('click', 40, 30)),
              'plain minimap click must not throw'
            );
            assert.ok(jumpCalls > jumpsBeforeClick, 'plain minimap click must jump');
          } finally {
            delete ui._jumpToMinimapPoint;
          }
        } finally {
          if (ui._docPipe) keyDown('Escape');
          ui._setMode('select');
          ui.loadDocumentJson(savedJson);
          ui._renderDocumentSheet();
          if (ui.showMinimap) ui._toggleMinimap();
          resetDocView();
        }
      }
    );

    check('51. Signal preview: signal-mode click + mousemove draws overlay polyline; second click completes and clears preview', () => {
      resetDocView();
      const savedJson = ui.exportDocumentJson();
      try {
        placeAt({ kind: 'instrument', type: 'instrument', location: 'field', functionLetters: 'PT' }, 707, 407);
        placeAt({ kind: 'instrument', type: 'instrument', location: 'dcs', functionLetters: 'PIC' }, 762, 407);
        const sheet = docSheet(0);
        const pt = sheet.instruments[sheet.instruments.length - 2];
        const pic = sheet.instruments[sheet.instruments.length - 1];
        assert.ok(
          pt && pt.functionLetters === 'PT' && pic && pic.functionLetters === 'PIC',
          'fresh PT/PIC instruments must be placed'
        );
        const signalsBefore = sheet.signalLines.length;
        ui._setMode('signal');
        canvasMouseDownAt(pt.x, pt.y);
        assert.strictEqual(ui._docSignalStartId, pt.id, 'first signal click must capture the PT');
        windowMouseToSheet('mousemove', (pt.x + pic.x) / 2, pt.y - 40);
        const overlay =
          walkTree(ui.svgNode).find((el) => el.getAttribute && el.getAttribute('id') === 'pid-doc-overlay') ||
          ui._docOverlayG;
        assert.ok(overlay, 'signal preview overlay group (#pid-doc-overlay) must exist');
        const polylines = (overlay.children || []).filter((c) => c.nodeName === 'polyline');
        assert.ok(polylines.length >= 1, 'mousemove must draw a signal preview polyline in the overlay');
        canvasMouseDownAt(pic.x, pic.y);
        assert.strictEqual(
          docSheet(0).signalLines.length,
          signalsBefore + 1,
          'second signal click must complete exactly one signal line'
        );
        assert.strictEqual(ui._docSignalStartId, null, 'signal start must clear on completion');
        const overlayAfter =
          walkTree(ui.svgNode).find((el) => el.getAttribute && el.getAttribute('id') === 'pid-doc-overlay') ||
          ui._docOverlayG;
        const previewAfter = overlayAfter
          ? (overlayAfter.children || []).filter((c) => c.nodeName === 'polyline')
          : [];
        assert.strictEqual(previewAfter.length, 0, 'overlay preview polyline must be cleared after completion');
      } finally {
        ui._setMode('select');
        ui.loadDocumentJson(savedJson);
        ui._renderDocumentSheet();
        resetDocView();
      }
    });

    await checkAsync(
      '52. DXF points: downloadDxf clones doc with resolved line points, original line stays point-free',
      async () => {
        resetDocView();
        const savedJson = ui.exportDocumentJson();
        const pidApi = global.window.omniEngAPI;
        const origExportPidDxf = pidApi.exportPidDxf;
        try {
          placeAt({ kind: 'equipment', type: 'pump' }, 107, 462);
          placeAt({ kind: 'valve', type: 'gate-valve' }, 657, 462);
          const sheet = docSheet(0);
          const pump = sheet.equipment[sheet.equipment.length - 1];
          const valve = sheet.valves[sheet.valves.length - 1];
          assert.ok(
            pump && pump.type === 'pump' && valve && valve.type === 'gate-valve',
            'fresh DXF pump+valve must be placed'
          );
          const pumpN2 = PIDDocumentModel.getSymbolNozzles(pump).find((n) => n.id === 'N2');
          const valveN1 = PIDDocumentModel.getSymbolNozzles(valve).find((n) => n.id === 'N1');
          assert.ok(pumpN2 && valveN1, 'DXF pipe nozzles must resolve');
          // Blank-paper waypoint search (check-25 precondition pattern).
          let waypoint = null;
          for (const cand of [
            { x: 400, y: 430 },
            { x: 350, y: 480 },
            { x: 450, y: 410 },
            { x: 300, y: 440 },
            { x: 500, y: 450 },
            { x: 250, y: 480 },
            { x: 550, y: 420 }
          ]) {
            if (
              ui._findNearestDocNozzle(cand.x, cand.y, 12, sheet) === null &&
              ui._findNearestDocLineSegment(cand.x, cand.y, 6, sheet) === null
            ) {
              waypoint = cand;
              break;
            }
          }
          assert.ok(waypoint, 'a blank-paper waypoint candidate must exist');
          const linesBefore = sheet.lines.length;
          ui._setMode('pipe');
          canvasMouseDownAt(pumpN2.x, pumpN2.y);
          assert.ok(ui._docPipe && ui._docPipe.start.itemId === pump.id, 'DXF pipe must start at the pump nozzle');
          canvasMouseDownAt(waypoint.x, waypoint.y);
          assert.ok(
            ui._docPipe && ui._docPipe.waypoints.length >= 1,
            'waypoint click must keep the pipe open with a waypoint'
          );
          canvasMouseDownAt(valveN1.x, valveN1.y);
          await settleAutoroute();
          assert.strictEqual(ui._docPipe, null, 'nozzle finish must clear the active pipe');
          assert.strictEqual(docSheet(0).lines.length, linesBefore + 1, 'DXF pipe must commit exactly one line');
          const line = docSheet(0).lines.find((l) => l.from.itemId === pump.id && l.to.itemId === valve.id);
          assert.ok(line, 'committed DXF line must run pump -> valve');
          const expectedPts = ui._docLinePoints(docSheet(0), line).map((p) => ({ x: p.x, y: p.y }));
          assert.ok(expectedPts.length >= 3, `pipe with waypoint must resolve >=3 points (got ${expectedPts.length})`);
          assertOrthogonal(expectedPts, '52 DXF pipe');
          assert.strictEqual(
            Object.prototype.hasOwnProperty.call(line, 'points'),
            false,
            'precondition: original line must have no points key'
          );

          let captured = null;
          pidApi.exportPidDxf = async (payload) => {
            captured = payload;
            return { success: true, filename: 'white52.dxf', dxf: '0\nEOF\n' };
          };
          await ui.downloadDxf();
          assert.ok(captured && captured.document, 'downloadDxf must call omniEngAPI.exportPidDxf with a document payload');
          assert.notStrictEqual(captured.document, ui.pidDocument, 'DXF payload document must be a clone, not the live document');
          const cloneSheet =
            (captured.document.sheets || []).find((s) => s.id === docSheet(0).id) || captured.document.sheets[0];
          const cloneLine = (cloneSheet.lines || []).find((l) => l.id === line.id);
          assert.ok(cloneLine, 'captured clone must contain the DXF line');
          assert.ok(
            Array.isArray(cloneLine.points) && cloneLine.points.length >= 3,
            `clone line points must have >=3 entries (got ${cloneLine.points && cloneLine.points.length})`
          );
          assert.deepStrictEqual(
            cloneLine.points.map((p) => ({ x: p.x, y: p.y })),
            expectedPts,
            'clone line points must match _docLinePoints of the original line'
          );
          assert.strictEqual(
            Object.prototype.hasOwnProperty.call(line, 'points'),
            false,
            'original doc line must gain no points key from DXF export'
          );
        } finally {
          if (origExportPidDxf === undefined) delete pidApi.exportPidDxf;
          else pidApi.exportPidDxf = origExportPidDxf;
          if (ui._docPipe) keyDown('Escape');
          ui._setMode('select');
          ui.loadDocumentJson(savedJson);
          ui._renderDocumentSheet();
          resetDocView();
        }
      }
    );

    check('53. Scale factories preserve tiny values and reject unsafe geometry', () => {
      const tiny = PIDDocumentModel.createEquipmentItem('pump', { x: 0, y: 0, scale: 0.0004 });
      assert.strictEqual(tiny.scale, 0.0004, 'tiny positive scale must not round to zero');
      assert.doesNotThrow(() => PIDDocumentModel.getSymbolNozzles(tiny));
      assert.throws(
        () => PIDDocumentModel.createEquipmentItem('pump', { x: 0, y: 0, scale: 1e308 }),
        RangeError,
        'unsafe scale overflow must be rejected'
      );
      assert.throws(() => PIDDocumentModel.getSymbolNozzles({ ...tiny, scale: -1 }), RangeError);
    });

    check('54. Symbol resize handles resize and undo through the real drag path', () => {
      resetDocView();
      const savedJson = ui.exportDocumentJson();
      try {
        const pump = ui._addDocumentItem('equipment', { type: 'pump', x: 200, y: 200 });
        ui._selectedDocItemId = pump.id;
        ui._docSelection = new Set([pump.id]);
        ui._renderDocumentSheet();
        const handles = walkTree(ui.svgNode).filter(
          (el) => el.getAttribute && el.getAttribute('data-handle-kind') === 'resize-symbol'
        );
        assert.strictEqual(handles.length, 4, 'single selected symbol must expose four resize handles');
        const se = handles.find((el) => el.getAttribute('data-handle-corner') === 'se');
        assert.ok(se, 'south-east resize handle must exist');
        const handleX = Number(se.getAttribute('x')) + Number(se.getAttribute('width')) / 2;
        const handleY = Number(se.getAttribute('y')) + Number(se.getAttribute('height')) / 2;
        mouseDownWithTarget(se, handleX, handleY);
        assert.strictEqual(ui._docHandleDrag?.kind, 'resize-symbol');
        windowMouseToSheet('mousemove', 320, 320);
        assert.ok(Number(pump.scale) > 1, 'dragging outward must increase symbol scale');
        windowMouseToSheet('mouseup', 320, 320);
        assert.strictEqual(ui._docHandleDrag, null);
        assert.ok(ui._docUndoStack.length > 0, 'completed handle drag must record undo');
        ui.undo();
        const restored = ui._findDocItemById(pump.id);
        assert.ok(restored, 'undo must restore the resized symbol');
        assert.strictEqual(restored.item.scale, undefined, 'undo must restore the original scale');
      } finally {
        ui.loadDocumentJson(savedJson);
        ui._renderDocumentSheet();
        resetDocView();
      }
    });

    check('55. Area-box inspector clamps size/position and deletes the inspected box', () => {
      resetDocView();
      const savedJson = ui.exportDocumentJson();
      try {
        const area = PIDDocumentModel.createAreaBox({ label: 'A', x: 20, y: 20, widthMm: 100, heightMm: 80 });
        docSheet(0).areaBoxes.push(area);
        ui._selectedDocItemId = area.id;
        ui._docSelection = new Set([area.id]);
        ui._renderAreaBoxInspector(area);
        const body = ui.elements.inspectorBody;
        const field = (id) => walkTree(body).find((el) => el.id === id);
        field('pid-inspect-area-x').value = '-50';
        field('pid-inspect-area-y').value = '-50';
        field('pid-inspect-area-w').value = '5';
        field('pid-inspect-area-h').value = '1000';
        const apply = walkTree(body).find((el) => el.textContent === 'Apply Changes');
        assert.ok(apply, 'area inspector apply button must exist');
        apply.click();
        assert.strictEqual(area.widthMm, 10, 'area minimum width must match handle dragging');
        assert.strictEqual(area.heightMm, 594, 'area height must clamp to the sheet');
        assert.strictEqual(area.x, 0);
        assert.strictEqual(area.y, 0);
        const remove = walkTree(body).find((el) => el.textContent === 'Delete Area Box');
        assert.ok(remove, 'area inspector delete button must exist');
        remove.click();
        assert.strictEqual(docSheet(0).areaBoxes.includes(area), false, 'delete must target the inspected area');
      } finally {
        ui.loadDocumentJson(savedJson);
        ui._renderDocumentSheet();
        resetDocView();
      }
    });

    check('56. Pipeline inspector edits nominal size and extends/shortens pipe length', () => {
      resetDocView();
      const savedJson = ui.exportDocumentJson();
      try {
        const line = PIDDocumentModel.createLine({
          lineNumber: 'L-FLEX',
          from: { x: 100, y: 100 },
          to: { x: 200, y: 100 },
          waypoints: [],
          sizeIn: 2
        });
        docSheet(0).lines.push(line);
        ui._selectedDocLineId = line.id;
        ui._renderPipelineInspectorDrawer(line, ui._describeLineDetails(line));
        const body = ui.elements.inspectorBody;
        const byId = (id) => walkTree(body).find((el) => el.id === id);
        const sizeInput = byId('pid-inspect-pipe-size-in');
        assert.ok(sizeInput, 'pipeline inspector must expose a nominal size input');
        sizeInput.value = '6';
        sizeInput.dispatchEvent({ type: 'change', target: sizeInput });
        assert.strictEqual(line.sizeIn, 6, 'nominal size input must update the document line');
        const extend = byId('pid-btn-pipe-extend');
        assert.ok(extend, 'pipe extend button must exist');
        extend.click();
        assert.strictEqual(line.to.x, 210, 'extend must increase the free pipe end by 10 mm');
        const shorten = byId('pid-btn-pipe-shorten');
        assert.ok(shorten, 'pipe shorten button must exist');
        shorten.click();
        assert.strictEqual(line.to.x, 200, 'shorten must decrease the free pipe end by 10 mm');
      } finally {
        ui.loadDocumentJson(savedJson);
        ui._renderDocumentSheet();
        resetDocView();
      }
    });

    check('57. Loading a project keeps subsequently minted IDs unique', () => {
      const savedJson = ui.exportDocumentJson();
      try {
        ui.createBlankProject('id-roundtrip');
        ui._addDocumentItem('equipment', { type: 'pump', x: 200, y: 200 });
        const serialized = ui.exportDocumentJson();
        ui.loadDocumentJson(serialized);
        ui._addDocumentItem('equipment', { type: 'valve', x: 300, y: 200 });
        const ids = [];
        for (const sheet of ui.pidDocument.sheets) {
          for (const collection of ['equipment', 'valves', 'instruments', 'lines', 'signalLines', 'annotations', 'areaBoxes']) {
            for (const item of sheet[collection] || []) ids.push(item.id);
          }
        }
        assert.strictEqual(new Set(ids).size, ids.length, 'loaded document and new item must not share IDs');
        assert.doesNotThrow(() => ui.exportDocumentJson(), 'serialization must remain valid after loading and editing');
      } finally {
        ui.loadDocumentJson(savedJson);
        ui._renderDocumentSheet();
        resetDocView();
      }
    });

    check('58. Annotation and redline handles resize and redline nudge preserves points', () => {
      resetDocView();
      const savedJson = ui.exportDocumentJson();
      try {
        const annotation = PIDDocumentModel.createAnnotation({ text: 'Note', x: 200, y: 200 });
        docSheet(0).annotations.push(annotation);
        ui._selectedDocItemId = annotation.id;
        ui._docSelection = new Set([annotation.id]);
        ui._renderDocumentSheet();
        const annotationHandles = walkTree(ui.svgNode).filter(
          (el) =>
            el.getAttribute &&
            el.getAttribute('data-handle-kind') === 'resize-symbol' &&
            el.getAttribute('data-handle-item-id') === annotation.id
        );
        assert.strictEqual(annotationHandles.length, 4, 'annotation must expose resize handles');
        const annotationHandle =
          annotationHandles.find((el) => el.getAttribute('data-handle-corner') === 'se') || annotationHandles[0];
        const annotationX = Number(annotationHandle.getAttribute('x')) + Number(annotationHandle.getAttribute('width')) / 2;
        const annotationY = Number(annotationHandle.getAttribute('y')) + Number(annotationHandle.getAttribute('height')) / 2;
        mouseDownWithTarget(annotationHandle, annotationX, annotationY);
        windowMouseToSheet('mousemove', 280, 280);
        windowMouseToSheet('mouseup', 280, 280);
        assert.ok(Number(annotation.scale) > 1, 'annotation handle must scale the label');

        const redline = { id: 'redline-flex-test', points: [{ x: 300, y: 300 }, { x: 340, y: 320 }] };
        docSheet(0).redlines.push(redline);
        ui._selectedDocItemId = redline.id;
        ui._docSelection = new Set([redline.id]);
        ui._renderDocumentSheet();
        const redlineHandles = walkTree(ui.svgNode).filter(
          (el) => el.getAttribute && el.getAttribute('data-handle-kind') === 'resize-redline'
        );
        assert.strictEqual(redlineHandles.length, 4, 'redline must expose resize handles');
        const redlineHandle = redlineHandles[0];
        const redlineX = Number(redlineHandle.getAttribute('x')) + Number(redlineHandle.getAttribute('width')) / 2;
        const redlineY = Number(redlineHandle.getAttribute('y')) + Number(redlineHandle.getAttribute('height')) / 2;
        mouseDownWithTarget(redlineHandle, redlineX, redlineY);
        assert.strictEqual(ui._docHandleDrag?.kind, 'resize-redline');
        windowMouseToSheet('mousemove', 400, 400);
        windowMouseToSheet('mouseup', 400, 400);
        assert.notDeepStrictEqual(redline.points, [{ x: 300, y: 300 }, { x: 340, y: 320 }]);

        redline.points = [{ x: 300, y: 300 }, { x: 340, y: 320 }];
        ui._selectedDocItemId = redline.id;
        ui._docSelection = new Set([redline.id]);
        ui._keydownHandler({ key: 'ArrowRight', altKey: true, preventDefault: () => {} });
        assert.strictEqual(redline.points[0].x, 305, 'Alt+Arrow must translate redline points');
        assert.strictEqual(redline.x, undefined, 'redline nudge must not create stray x/y properties');
      } finally {
        ui.loadDocumentJson(savedJson);
        ui._renderDocumentSheet();
        resetDocView();
      }
    });

    check('59. Redline align, distribute, and transforms preserve point geometry', () => {
      resetDocView();
      const savedJson = ui.exportDocumentJson();
      try {
        const pump = ui._addDocumentItem('equipment', { type: 'pump', x: 500, y: 200 });
        const mixed = { id: 'redline-align-mixed', points: [{ x: 300, y: 300 }, { x: 340, y: 320 }] };
        docSheet(0).redlines.push(mixed);
        ui._selectedDocItemId = pump.id;
        ui._docSelection = new Set([pump.id, mixed.id]);
        assert.strictEqual(ui._docAlignSelection('right'), true);
        assert.strictEqual(pump.x, 500, 'the symbol anchor must remain the alignment target');
        assert.deepStrictEqual(mixed.points, [{ x: 480, y: 300 }, { x: 520, y: 320 }]);
        assert.strictEqual(mixed.x, undefined, 'alignment must not invent redline x/y fields');

        const first = { id: 'redline-align-first', points: [{ x: 100, y: 100 }, { x: 120, y: 120 }] };
        const second = { id: 'redline-align-second', points: [{ x: 300, y: 300 }, { x: 340, y: 320 }] };
        docSheet(0).redlines.push(first, second);
        ui._selectedDocItemId = first.id;
        ui._docSelection = new Set([first.id, second.id]);
        assert.strictEqual(ui._docAlignSelection('left'), true);
        assert.deepStrictEqual(first.points, [{ x: 100, y: 100 }, { x: 120, y: 120 }]);
        assert.deepStrictEqual(second.points, [{ x: 90, y: 300 }, { x: 130, y: 320 }]);

        const leftPump = ui._addDocumentItem('equipment', { type: 'pump', x: 0, y: 400 });
        const rightPump = ui._addDocumentItem('equipment', { type: 'pump', x: 300, y: 400 });
        const distributed = { id: 'redline-distribute', points: [{ x: 80, y: 100 }, { x: 120, y: 120 }] };
        docSheet(0).redlines.push(distributed);
        ui._selectedDocItemId = leftPump.id;
        ui._docSelection = new Set([leftPump.id, rightPump.id, distributed.id]);
        assert.strictEqual(ui._docDistributeSelection('h'), true);
        assert.deepStrictEqual(distributed.points, [{ x: 130, y: 100 }, { x: 170, y: 120 }]);
        assert.strictEqual(leftPump.x, 0);
        assert.strictEqual(rightPump.x, 300);

        const transformed = { id: 'redline-transform', points: [{ x: 100, y: 100 }, { x: 140, y: 120 }] };
        docSheet(0).redlines.push(transformed);
        ui._selectedDocItemId = transformed.id;
        ui._docSelection = new Set([transformed.id]);
        assert.strictEqual(ui._docTransformSelection('r'), true);
        assert.deepStrictEqual(transformed.points, [{ x: 110, y: 130 }, { x: 130, y: 90 }]);
        assert.strictEqual(transformed.rotation, undefined, 'redline rotation must be baked into points');
        transformed.points = [{ x: 100, y: 100 }, { x: 140, y: 120 }];
        assert.strictEqual(ui._docTransformSelection('x'), true);
        assert.deepStrictEqual(transformed.points, [{ x: 140, y: 100 }, { x: 100, y: 120 }]);
        assert.strictEqual(transformed.flipX, undefined);

        const stringRedline = { id: 'redline-string-transform', points: '100,100 140,120' };
        docSheet(0).redlines.push(stringRedline);
        ui._selectedDocItemId = stringRedline.id;
        ui._docSelection = new Set([stringRedline.id]);
        assert.strictEqual(ui._docTransformSelection('x'), true);
        assert.strictEqual(stringRedline.points, '140,100 100,120');
        stringRedline.points = '100,100 140,120';
        ui._keydownHandler({ key: 'x', preventDefault: () => {} });
        assert.strictEqual(stringRedline.points, '140,100 100,120', 'single-item keyboard transform must use points too');
      } finally {
        ui.loadDocumentJson(savedJson);
        ui._renderDocumentSheet();
        resetDocView();
      }
    });

    check('60. Segment handles slide diagonals and preserve invalid raw waypoints', () => {
      resetDocView();
      const savedJson = ui.exportDocumentJson();
      const selectLine = (line) => {
        ui._selectedDocItemId = null;
        ui._docSelection = new Set();
        ui._selectedDocLineId = line.id;
        ui._renderDocumentSheet();
      };
      const segmentHandle = (line, segmentIndex = 0) =>
        walkTree(ui.svgNode).find(
          (el) =>
            el.getAttribute &&
            el.getAttribute('data-handle-kind') === 'line-segment' &&
            el.getAttribute('data-line-id') === String(line.id) &&
            el.getAttribute('data-seg-index') === String(segmentIndex)
        );
      try {
        const diagonal = PIDDocumentModel.createLine({
          lineNumber: 'L-DIAGONAL-FLEX',
          from: { x: 100, y: 100 },
          to: { x: 200, y: 200 },
          waypoints: []
        });
        docSheet(0).lines.push(diagonal);
        selectLine(diagonal);
        const diagonalHandle = segmentHandle(diagonal);
        assert.ok(diagonalHandle, 'diagonal segment must expose a move handle');
        mouseDownWithTarget(diagonalHandle, 150, 150);
        assert.strictEqual(ui._docHandleDrag?.kind, 'line-segment');
        windowMouseToSheet('mousemove', 170, 160);
        windowMouseToSheet('mouseup', 170, 160);
        assert.strictEqual(diagonal.waypoints.length, 0, 'diagonal slide must not insert a bend');
        assert.deepStrictEqual(diagonal.from, { x: 120, y: 110 });
        assert.deepStrictEqual(diagonal.to, { x: 220, y: 210 });

        const invalidWaypoint = { x: Number.NaN, y: 5 };
        const horizontal = PIDDocumentModel.createLine({
          lineNumber: 'L-INVALID-WAYPOINT',
          from: { x: 100, y: 100 },
          to: { x: 300, y: 100 },
          waypoints: [{ x: 150, y: 100 }, invalidWaypoint]
        });
        docSheet(0).lines.push(horizontal);
        selectLine(horizontal);
        const horizontalHandle = segmentHandle(horizontal);
        assert.ok(horizontalHandle, 'horizontal segment must expose a handle');
        mouseDownWithTarget(horizontalHandle, 125, 100);
        windowMouseToSheet('mousemove', 125, 130);
        windowMouseToSheet('mouseup', 125, 130);
        assert.strictEqual(horizontal.waypoints.length, 2, 'segment edit must retain raw waypoint count');
        assert.strictEqual(horizontal.waypoints[0].y, 130);
        assert.ok(
          Number.isNaN(horizontal.waypoints[1].x),
          'invalid raw waypoint must survive the edit'
        );
        assert.strictEqual(horizontal.waypoints[1].y, 5);
        assert.strictEqual(ui._straightenDocLine(docSheet(0), horizontal), false);
        assert.strictEqual(horizontal.waypoints.length, 2, 'straighten guard must not strip invalid waypoints');

        const shortLine = PIDDocumentModel.createLine({
          lineNumber: 'L-SHORT-SEGMENT',
          from: { x: 400, y: 400 },
          to: { x: 405, y: 400 },
          waypoints: []
        });
        docSheet(0).lines.push(shortLine);
        selectLine(shortLine);
        const shortHandle = segmentHandle(shortLine);
        assert.ok(shortHandle, 'segments shorter than 8 mm must still expose a midpoint handle');
        mouseDownWithTarget(shortHandle, 402.5, 400);
        windowMouseToSheet('mousemove', 402.5, 430);
        windowMouseToSheet('mouseup', 402.5, 430);
        assert.deepStrictEqual(shortLine.from, { x: 400, y: 430 });
        assert.deepStrictEqual(shortLine.to, { x: 405, y: 430 });
        assert.strictEqual(shortLine.waypoints.length, 0);

        const legacyLine = PIDDocumentModel.createLine({
          lineNumber: 'L-LEGACY-NO-ID',
          from: { x: 500, y: 500 },
          to: { x: 600, y: 500 },
          waypoints: []
        });
        delete legacyLine.id;
        docSheet(0).lines.push(legacyLine);
        ui._selectedDocItemId = null;
        ui._docSelection = new Set();
        ui._selectedDocLineId = legacyLine.lineNumber;
        ui._renderDocumentSheet();
        const legacyHandle = walkTree(ui.svgNode).find(
          (el) =>
            el.getAttribute &&
            el.getAttribute('data-handle-kind') === 'line-segment' &&
            el.getAttribute('data-line-id') === legacyLine.lineNumber
        );
        assert.ok(legacyHandle, 'id-less legacy lines must expose handles through lineNumber');
        const legacyPolyline = walkTree(ui.svgNode).find(
          (el) => el.getAttribute && el.getAttribute('data-line-id') === legacyLine.lineNumber && el.nodeName === 'polyline'
        );
        assert.ok(legacyPolyline, 'id-less legacy line must render with its lineNumber key');

        const unresolved = PIDDocumentModel.createLine({
          lineNumber: 'L-UNRESOLVED-ENDPOINT',
          from: { itemId: 'missing-nozzle-item', x: 650, y: 500 },
          to: { x: 750, y: 500 },
          waypoints: []
        });
        docSheet(0).lines.push(unresolved);
        selectLine(unresolved);
        const unresolvedFrom = walkTree(ui.svgNode).find(
          (el) =>
            el.getAttribute &&
            el.getAttribute('data-handle-kind') === 'line-endpoint' &&
            el.getAttribute('data-line-id') === String(unresolved.id) &&
            el.getAttribute('data-endpoint') === 'from'
        );
        assert.ok(unresolvedFrom, 'coordinate-fallback endpoint must still have a handle');
        assert.strictEqual(unresolvedFrom.getAttribute('stroke'), '#d97706', 'unresolved itemId must not be labelled as attached');
      } finally {
        ui.loadDocumentJson(savedJson);
        ui._renderDocumentSheet();
        resetDocView();
      }
    });

    check('61. Selection respects layers, area interiors, zoom, and duplicate tags', () => {
      resetDocView();
      const savedJson = ui.exportDocumentJson();
      const savedLayers = Object.assign({}, ui.layers);
      try {
        ui.createBlankProject('selection-regression');
        const firstSheet = docSheet(0);
        const first = ui._addDocumentItem('equipment', { type: 'pump', x: 200, y: 200 });
        const second = ui._addDocumentItem('equipment', { type: 'pump', x: 300, y: 200 });
        first.tag = 'DUP';
        second.tag = 'DUP';
        ui._duplicateDocSheet();
        ui._showSheet(1);
        const activeSheet = ui._activeDocSheet();
        assert.notStrictEqual(activeSheet, firstSheet);
        const byTag = ui._findDocItemByTag('DUP');
        assert.ok(byTag && byTag.sheet === activeSheet, 'tag lookup must prefer the active sheet');

        const target = activeSheet.equipment[1];
        const wrapper = document.createElement('g');
        wrapper.setAttribute('data-item-id', target.id);
        const child = document.createElement('g');
        child.setAttribute('data-tag', 'DUP');
        child.parentElement = wrapper;
        wrapper.parentElement = ui.svgNode;
        const byTarget = ui._docItemFromTarget(child);
        assert.ok(byTarget && byTarget.item === target, 'explicit item ID must beat a descendant tag');

        ui.layers.equipment = false;
        ui._selectedDocItemId = target.id;
        ui._docSelection = new Set([target.id]);
        ui._selectedDocLineId = null;
        ui._renderDocumentSheet();
        const hiddenHandles = walkTree(ui.svgNode).filter(
          (el) =>
            el.getAttribute &&
            el.getAttribute('data-handle-kind') === 'resize-symbol' &&
            el.getAttribute('data-handle-item-id') === String(target.id)
        );
        assert.strictEqual(hiddenHandles.length, 0, 'hidden layers must not emit selection handles');
        assert.strictEqual(ui._findDocItemNear(target.x, target.y, 25), null, 'hidden items must not be near-hit targets');
        ui.layers.equipment = true;

        const area = PIDDocumentModel.createAreaBox({ label: 'Area', x: 400, y: 350, widthMm: 100, heightMm: 80 });
        activeSheet.areaBoxes.push(area);
        ui._selectedDocItemId = area.id;
        ui._docSelection = new Set([area.id]);
        ui._renderDocumentSheet();
        const areaHit = walkTree(ui.svgNode).find(
          (el) => el.getAttribute && String(el.getAttribute('class') || '').includes('pid-doc-area-hit')
        );
        assert.ok(areaHit, 'area hit target must be rendered');
        assert.strictEqual(areaHit.getAttribute('pointer-events'), 'all');
        assert.strictEqual(areaHit.getAttribute('fill'), 'transparent');
        const interiorHit = ui._findDocItemNear(area.x + 50, area.y + 40, 25);
        assert.ok(interiorHit && interiorHit.item === area, 'area interior must be selectable');

        const inside = ui._addDocumentItem('equipment', { type: 'pump', x: area.x + 50, y: area.y + 40 });
        const symbolHit = ui._findDocItemNear(inside.x, inside.y, 25);
        assert.ok(symbolHit && symbolHit.item === inside, 'area must not steal a symbol click');

        ui._selectedDocItemId = target.id;
        ui._docSelection = new Set([target.id]);
        ui._selectedDocLineId = null;
        ui.zoom = 0.5;
        ui._renderDocumentSheet();
        const zoomHandle = walkTree(ui.svgNode).find(
          (el) =>
            el.getAttribute &&
            el.getAttribute('data-handle-kind') === 'resize-symbol' &&
            el.getAttribute('data-handle-item-id') === String(target.id)
        );
        assert.ok(zoomHandle, 'selected symbol must have a resize handle');
        assert.ok(Math.abs(Number(zoomHandle.getAttribute('width')) - 9.2) < 1e-6, 'handles must remain constant on screen when zoomed out');
      } finally {
        ui.layers = savedLayers;
        ui.zoom = 1;
        ui.loadDocumentJson(savedJson);
        ui._renderDocumentSheet();
        resetDocView();
      }
    });

    check('62. Corner resize pins the opposite handle and inspector clamps scaled extent', () => {
      resetDocView();
      const savedJson = ui.exportDocumentJson();
      try {
        const pump = ui._addDocumentItem('equipment', { type: 'pump', x: 200, y: 200 });
        ui._selectedDocItemId = pump.id;
        ui._docSelection = new Set([pump.id]);
        ui._selectedDocLineId = null;
        ui._renderDocumentSheet();
        const rendererApi = ui._pidRenderer();
        const originalBox = rendererApi.selectionBoxForItem(pump, 'equipment');
        const se = walkTree(ui.svgNode).find(
          (el) =>
            el.getAttribute &&
            el.getAttribute('data-handle-kind') === 'resize-symbol' &&
            el.getAttribute('data-handle-item-id') === String(pump.id) &&
            el.getAttribute('data-handle-corner') === 'se'
        );
        assert.ok(se, 'south-east handle must exist');
        const handleX = Number(se.getAttribute('x')) + Number(se.getAttribute('width')) / 2;
        const handleY = Number(se.getAttribute('y')) + Number(se.getAttribute('height')) / 2;
        mouseDownWithTarget(se, handleX, handleY);
        windowMouseToSheet('mousemove', 320, 320);
        windowMouseToSheet('mouseup', 320, 320);
        assert.ok(Number(pump.scale) > 1, 'outward corner drag must enlarge the symbol');
        assert.ok(Math.abs(pump.x - 200) > 0.01 || Math.abs(pump.y - 200) > 0.01, 'anchored resize must move the centre');
        const resizedBox = rendererApi.selectionBoxForItem(pump, 'equipment');
        assert.ok(Math.abs(resizedBox.x - originalBox.x) < 1e-6, 'north-west x anchor must stay fixed');
        assert.ok(Math.abs(resizedBox.y - originalBox.y) < 1e-6, 'north-west y anchor must stay fixed');

        ui.loadDocumentJson(savedJson);
        ui._renderDocumentSheet();
        resetDocView();
        const positioned = ui._addDocumentItem('equipment', { type: 'pump', x: 200, y: 200 });
        positioned.scale = 2;
        ui._selectedDocItemId = positioned.id;
        ui._docSelection = new Set([positioned.id]);
        ui._renderInspectorDrawer(positioned);
        const field = (id) => walkTree(ui.elements.inspectorBody).find((el) => el.id === id);
        const xInput = field('pid-inspect-x');
        assert.ok(xInput, 'position inspector must expose X');
        xInput.value = '841';
        xInput.dispatchEvent({ type: 'change', target: xInput });
        assert.strictEqual(positioned.x, 793, 'scale-2 pump must remain inside the right sheet edge');
        const scaleInput = field('pid-inspect-scale');
        assert.ok(scaleInput, 'scale inspector must exist');
        scaleInput.value = '5';
        scaleInput.dispatchEvent({ type: 'change', target: scaleInput });
        const resizedXInput = field('pid-inspect-x');
        resizedXInput.value = '841';
        resizedXInput.dispatchEvent({ type: 'change', target: resizedXInput });
        assert.strictEqual(positioned.x, 721, 'scale-5 pump must be re-clamped using its larger extent');
      } finally {
        ui.loadDocumentJson(savedJson);
        ui._renderDocumentSheet();
        resetDocView();
      }
    });

    check('63. Copy and paste preserves annotation, area, and redline collections', () => {
      resetDocView();
      const savedJson = ui.exportDocumentJson();
      try {
        ui.createBlankProject('paste-regression');
        const sheet = docSheet(0);
        const annotation = PIDDocumentModel.createAnnotation({ text: 'Paste note', x: 100, y: 100 });
        const area = PIDDocumentModel.createAreaBox({ label: 'Paste area', x: 200, y: 200, widthMm: 80, heightMm: 60 });
        const redline = { id: 'redline-paste-source', points: [{ x: 300, y: 300 }, { x: 340, y: 320 }], text: 'Check' };
        sheet.annotations.push(annotation);
        sheet.areaBoxes.push(area);
        sheet.redlines.push(redline);
        ui._selectedDocItemId = annotation.id;
        ui._docSelection = new Set([annotation.id, area.id, redline.id]);
        assert.strictEqual(ui._copyDocSelection(), true);
        assert.strictEqual(ui._pasteDocSelection(), true);
        assert.strictEqual(sheet.annotations.length, 2);
        assert.strictEqual(sheet.areaBoxes.length, 2);
        assert.strictEqual(sheet.redlines.length, 2);
        assert.strictEqual(sheet.equipment.length, 0, 'non-symbol paste must not create equipment');
        const pastedAnnotation = sheet.annotations[1];
        const pastedArea = sheet.areaBoxes[1];
        const pastedRedline = sheet.redlines[1];
        assert.notStrictEqual(pastedAnnotation.id, annotation.id);
        assert.notStrictEqual(pastedArea.id, area.id);
        assert.notStrictEqual(pastedRedline.id, redline.id);
        assert.strictEqual(pastedAnnotation.x, 110);
        assert.strictEqual(pastedAnnotation.y, 110);
        assert.strictEqual(pastedArea.x, 210);
        assert.strictEqual(pastedArea.y, 210);
        assert.deepStrictEqual(pastedRedline.points, [{ x: 310, y: 310 }, { x: 350, y: 330 }]);
        assert.strictEqual(pastedRedline.x, undefined);
        assert.strictEqual(pastedRedline.y, undefined);
      } finally {
        ui.loadDocumentJson(savedJson);
        ui._renderDocumentSheet();
        resetDocView();
      }
    });

    check('64. Tee branch cancellation and completion are atomic undo transactions', () => {
      resetDocView();
      const savedJson = ui.exportDocumentJson();
      try {
        ui.createBlankProject('tee-transaction-regression');
        const sheet = docSheet(0);
        const base = PIDDocumentModel.createLine({
          lineNumber: 'L-TEE-BASE',
          from: { x: 100, y: 100 },
          to: { x: 300, y: 100 },
          waypoints: []
        });
        base.teePoints = [];
        sheet.lines.push(base);
        ui._docUndoStack = [];
        ui._docRedoStack = [];

        ui._docPipe = {
          start: { x: 200, y: 100 },
          waypoints: [],
          teeOfLineId: base.id,
          pendingTee: { lineId: base.id, point: { x: 200, y: 100 } }
        };
        ui._cancelDocPipe();
        assert.strictEqual(ui._docPipe, null, 'cancel must clear the pending branch');
        assert.deepStrictEqual(base.teePoints, [], 'cancel must not add a tee point');
        assert.strictEqual(ui._docUndoStack.length, 0, 'cancel must not create an undo entry');

        ui._docPipe = {
          start: { x: 200, y: 100 },
          waypoints: [],
          teeOfLineId: base.id,
          pendingTee: { lineId: base.id, point: { x: 200, y: 100 } }
        };
        const created = ui._finishDocPipeToPoint({ x: 360, y: 220 });
        assert.ok(created, 'completed branch must create a pipe');
        assert.strictEqual(sheet.lines.length, 2, 'completed branch must add exactly one line');
        assert.deepStrictEqual(base.teePoints, [{ x: 200, y: 100 }], 'completed branch must add one tee point');
        assert.strictEqual(ui._docUndoStack.length, 1, 'completed branch must create exactly one undo entry');
        assert.strictEqual(ui.undo(), true, 'undo must restore the pre-branch document');
        assert.strictEqual(docSheet(0).lines.length, 1, 'undo must remove the branch line');
        assert.deepStrictEqual(docSheet(0).lines[0].teePoints, [], 'undo must restore the original tee list');
        assert.strictEqual(ui.redo(), true, 'redo must restore the completed branch');
        assert.strictEqual(docSheet(0).lines.length, 2, 'redo must restore the branch line');
        assert.deepStrictEqual(docSheet(0).lines[0].teePoints, [{ x: 200, y: 100 }], 'redo must restore the tee point');
      } finally {
        ui._cancelDocPipe();
        ui.loadDocumentJson(savedJson);
        ui._renderDocumentSheet();
        resetDocView();
      }
    });

    await checkAsync('65. Escape cancels deferred autoroute and blocks route mutation commands', async () => {
      resetDocView();
      const savedJson = ui.exportDocumentJson();
      const originalAutoroute = ui._autorouteDocWaypoints;
      try {
        ui.createBlankProject('autoroute-cancel-regression');
        const source = ui._addDocumentItem('equipment', { type: 'pump', x: 180, y: 180 });
        const target = ui._addDocumentItem('equipment', { type: 'pump', x: 520, y: 320 });
        const sourceNozzle = PIDDocumentModel.getSymbolNozzles(source)[0];
        const targetNozzle = PIDDocumentModel.getSymbolNozzles(target)[1] || PIDDocumentModel.getSymbolNozzles(target)[0];
        ui._docUndoStack = [];
        ui._docRedoStack = [];
        ui._docPipe = {
          start: {
            itemId: source.id,
            nozzleId: sourceNozzle.id,
            x: sourceNozzle.x,
            y: sourceNozzle.y,
            direction: 'right'
          },
          waypoints: [],
          teeOfLineId: null
        };
        let releaseRoute;
        ui._autorouteDocWaypoints = () => new Promise((resolve) => { releaseRoute = resolve; });
        const pending = ui._finishDocPipeAutoroute({
          item: target,
          nozzleId: targetNozzle.id,
          x: targetNozzle.x,
          y: targetNozzle.y
        });
        assert.strictEqual(ui._docPipeRouting, true, 'autoroute must be pending');
        assert.strictEqual(ui.undo(), false, 'undo must be blocked during autoroute');
        assert.strictEqual(ui.redo(), false, 'redo must be blocked during autoroute');
        assert.strictEqual(ui._deleteSelectedDocSelection(), false, 'delete must be blocked during autoroute');
        keyDown('Escape');
        assert.strictEqual(ui._docPipe, null, 'Escape must clear the pending pipe');
        assert.strictEqual(ui._docPipeRouting, false, 'Escape must clear the routing flag');
        assert.strictEqual(docSheet(0).lines.length, 0, 'cancelled autoroute must not commit a line');
        assert.strictEqual(ui._docUndoStack.length, 0, 'cancelled autoroute must not create undo state');
        releaseRoute({ waypoints: [], usedFallback: true });
        await pending;
        assert.strictEqual(docSheet(0).lines.length, 0, 'late autoroute completion must remain cancelled');
      } finally {
        ui._autorouteDocWaypoints = originalAutoroute;
        ui._cancelDocPipe();
        ui.loadDocumentJson(savedJson);
        ui._renderDocumentSheet();
        resetDocView();
      }
    });

    check('66. Process lines and signals use collection-safe copy and paste', () => {
      resetDocView();
      const savedJson = ui.exportDocumentJson();
      try {
        ui.createBlankProject('line-clipboard-regression');
        const sheet = docSheet(0);
        const line = PIDDocumentModel.createLine({
          lineNumber: 'L-100',
          from: { x: 100, y: 100 },
          to: { x: 260, y: 100 },
          waypoints: [{ x: 180, y: 100 }]
        });
        line.id = 'line-copy-source';
        const signal = PIDDocumentModel.createSignalLine({
          style: 'electrical',
          from: { x: 100, y: 180 },
          to: { x: 220, y: 180 },
          waypoints: []
        });
        signal.id = 'signal-copy-source';
        sheet.lines.push(line);
        sheet.signalLines.push(signal);
        ui._selectedDocItemId = null;
        ui._selectedDocLineId = null;
        ui._docSelection = new Set([line.id, signal.id]);
        assert.strictEqual(ui._copyDocSelection(), true, 'line and signal selection must be copyable');
        assert.strictEqual(ui._pasteDocSelection(), true, 'line and signal selection must be pasteable');
        assert.strictEqual(sheet.lines.length, 2, 'paste must add one process line');
        assert.strictEqual(sheet.signalLines.length, 2, 'paste must add one signal line');
        assert.strictEqual(sheet.equipment.length, 0, 'process-line paste must not create equipment');
        const pastedLine = sheet.lines.find((entry) => entry.id !== line.id);
        const pastedSignal = sheet.signalLines.find((entry) => entry.id !== signal.id);
        assert.ok(pastedLine && pastedSignal, 'both pasted collections must contain a new entry');
        assert.notStrictEqual(pastedLine.id, line.id, 'pasted process line must have a fresh ID');
        assert.notStrictEqual(pastedSignal.id, signal.id, 'pasted signal must have a fresh ID');
        assert.deepStrictEqual(pastedLine.from, { x: 110, y: 110 }, 'process-line start must be offset');
        assert.deepStrictEqual(pastedLine.to, { x: 270, y: 110 }, 'process-line end must be offset');
        assert.deepStrictEqual(pastedLine.waypoints, [{ x: 190, y: 110 }], 'process-line waypoints must be offset');
        assert.ok(pastedLine.lineNumber, 'pasted process line must retain a usable line number');
        assert.deepStrictEqual(pastedSignal.from, { x: 110, y: 190 }, 'signal start must be offset');
        assert.deepStrictEqual(pastedSignal.to, { x: 230, y: 190 }, 'signal end must be offset');
        assert.strictEqual(ui._selectedDocItemId, pastedSignal.id, 'pasted signal must remain the active selection');
        assert.strictEqual(ui._selectedDocLineId, null, 'signal selection must not be treated as a process-line selection');

        ui._selectedDocItemId = null;
        ui._selectedDocLineId = null;
        ui._docSelection = new Set([line.id]);
        assert.strictEqual(ui._copyDocSelection(), true, 'process line must be copyable on its own');
        assert.strictEqual(ui._pasteDocSelection(), true, 'process line must be pasteable on its own');
        const secondPastedLine = sheet.lines[sheet.lines.length - 1];
        assert.strictEqual(ui._selectedDocLineId, secondPastedLine.id, 'pasted process line must become the active line selection');
        assert.strictEqual(ui._selectedDocItemId, null, 'process-line selection must not use the symbol selection field');
      } finally {
        ui.loadDocumentJson(savedJson);
        ui._renderDocumentSheet();
        resetDocView();
      }
    });

    check('67. Alt pipe routing preserves free coordinates and clears transient snap state', () => {
      resetDocView();
      const savedJson = ui.exportDocumentJson();
      try {
        ui.createBlankProject('alt-pipe-regression');
        ui._setMode('pipe');
        ui._altDragBypass = false;
        ui._handleDocPipeClick(ui.svgNode, 103, 97, { altKey: true });
        assert.ok(ui._docPipe, 'Alt click must start a free pipe');
        assert.deepStrictEqual(ui._docPipe.start, { x: 103, y: 97 }, 'Alt start must not snap to the 5 mm grid');
        ui._handleDocPipeClick(ui.svgNode, 203, 197, { altKey: true });
        assert.deepStrictEqual(ui._docPipe.waypoints, [{ x: 203, y: 97 }], 'Alt waypoint must retain free x with axis lock');
        ui._updateDocPipeOverlay(303, 197, { disableSnap: true });
        assert.deepStrictEqual(ui._docPipeCursor, { x: 303, y: 97 }, 'Alt preview must use the same free-coordinate axis lock');
        ui._docPipeCursor = { x: 303, y: 197 };
        ui._keydownHandler({ key: 'Enter', altKey: true, preventDefault: () => {} });
        assert.strictEqual(docSheet(0).lines.length, 1, 'Alt+Enter must finish the pipe');
        const created = docSheet(0).lines[0];
        assert.deepStrictEqual(created.to, { x: 303, y: 197 }, 'Alt+Enter must not snap the destination');
        assert.strictEqual(ui._altDragBypass, false, 'finishing a route must clear the transient Alt flag');
      } finally {
        ui._altDragBypass = false;
        ui._cancelDocPipe();
        ui.loadDocumentJson(savedJson);
        ui._renderDocumentSheet();
        resetDocView();
      }
    });

    check('68. Attached endpoints and short segments cannot be silently detached or lengthened', () => {
      resetDocView();
      const savedJson = ui.exportDocumentJson();
      try {
        ui.createBlankProject('pipe-length-guard-regression');
        const sheet = docSheet(0);
        const target = ui._addDocumentItem('equipment', { type: 'pump', x: 400, y: 300 });
        const nozzle = PIDDocumentModel.getSymbolNozzles(target)[0];
        const attached = PIDDocumentModel.createLine({
          lineNumber: 'L-ATTACHED-GUARD',
          from: { x: 100, y: 100 },
          to: { itemId: target.id, nozzleId: nozzle.id },
          waypoints: []
        });
        sheet.lines.push(attached);
        ui._selectedDocLineId = attached.id;
        ui._renderPipelineInspectorDrawer(attached, ui._describeLineDetails(attached));
        const byId = (id) => walkTree(ui.elements.inspectorBody).find((el) => el.id === id);
        const attachedExtend = byId('pid-btn-pipe-extend');
        const attachedShorten = byId('pid-btn-pipe-shorten');
        assert.ok(attachedExtend && attachedShorten, 'attached pipe must expose length controls');
        assert.strictEqual(attachedExtend.disabled, true, 'attached Extend must be disabled');
        assert.strictEqual(attachedShorten.disabled, true, 'attached Shorten must be disabled');
        assert.ok(String(attachedExtend.title).includes('Detach To'), 'attached control must explain the required detach step');
        const attachedTo = JSON.parse(JSON.stringify(attached.to));
        const undoBeforeAttached = ui._docUndoStack.length;
        attachedExtend.click();
        attachedShorten.click();
        assert.deepStrictEqual(attached.to, attachedTo, 'disabled-button click must not detach the endpoint');
        assert.strictEqual(ui._docUndoStack.length, undoBeforeAttached, 'rejected attached edits must not create undo entries');
        assert.ok(String(ui.elements.status.textContent).includes('Detach To'), 'rejected edit must explain how to proceed');

        const shortLine = PIDDocumentModel.createLine({
          lineNumber: 'L-SHORT-GUARD',
          from: { x: 100, y: 100 },
          to: { x: 100.5, y: 100 },
          waypoints: []
        });
        sheet.lines.push(shortLine);
        ui._selectedDocLineId = shortLine.id;
        ui._renderPipelineInspectorDrawer(shortLine, ui._describeLineDetails(shortLine));
        const shortShorten = byId('pid-btn-pipe-shorten');
        assert.ok(shortShorten, 'short free pipe must expose Shorten');
        const undoBeforeShort = ui._docUndoStack.length;
        shortShorten.click();
        assert.deepStrictEqual(shortLine.to, { x: 100.5, y: 100 }, 'shortening below the minimum must not lengthen the segment');
        assert.strictEqual(ui._docUndoStack.length, undoBeforeShort, 'refused short edit must not create undo state');
      } finally {
        ui._cancelDocPipe();
        ui.loadDocumentJson(savedJson);
        ui._renderDocumentSheet();
        resetDocView();
      }
    });

    check('69. Duplicate sheet remaps internal references and auxiliary collections', () => {
      resetDocView();
      const savedJson = ui.exportDocumentJson();
      try {
        ui.createBlankProject('duplicate-reference-regression');
        const src = docSheet(0);
        const first = ui._addDocumentItem('equipment', { type: 'pump', x: 150, y: 150 });
        const second = ui._addDocumentItem('equipment', { type: 'pump', x: 450, y: 150 });
        const parent = PIDDocumentModel.createLine({
          lineNumber: 'L-DUP-PARENT',
          from: { itemId: first.id, nozzleId: 'N1' },
          to: { itemId: second.id, nozzleId: 'N2' },
          waypoints: []
        });
        parent.id = 'line-dup-parent';
        const branch = PIDDocumentModel.createLine({
          lineNumber: 'L-DUP-BRANCH',
          from: { x: 250, y: 150 },
          to: { x: 250, y: 250 },
          waypoints: []
        });
        branch.id = 'line-dup-branch';
        branch.teeOfLineId = parent.id;
        src.lines.push(parent, branch);
        const signal = PIDDocumentModel.createSignalLine({
          style: 'electrical',
          from: { itemId: first.id, nozzleId: 'N1' },
          to: { itemId: second.id, nozzleId: 'N2' },
          waypoints: []
        });
        signal.id = 'signal-dup-source';
        src.signalLines.push(signal);
        const loop = {
          id: 'loop-dup-source',
          tag: 'DUP-LOOP',
          sensorId: first.id,
          controllerId: second.id,
          finalElementId: first.id,
          signalStyle: 'electrical'
        };
        src.controlLoops.push(loop);
        const connectorA = PIDDocumentModel.createOffPageConnector({ tag: 'OP-A', x: 700, y: 100 });
        const connectorB = PIDDocumentModel.createOffPageConnector({ tag: 'OP-B', x: 750, y: 100 });
        connectorA.id = 'item-dup-connector-a';
        connectorB.id = 'item-dup-connector-b';
        connectorA.targetSheetId = src.id;
        connectorA.targetConnectorId = connectorB.id;
        src.offPageConnectors.push(connectorA, connectorB);
        const annotation = PIDDocumentModel.createAnnotation({ text: 'duplicate note', x: 100, y: 400 });
        annotation.id = 'annotation-dup-source';
        const area = PIDDocumentModel.createAreaBox({ label: 'duplicate area', x: 300, y: 350, widthMm: 80, heightMm: 60 });
        area.id = 'area-dup-source';
        const redline = { id: 'redline-dup-source', points: [{ x: 400, y: 400 }, { x: 450, y: 450 }] };
        src.annotations.push(annotation);
        src.areaBoxes.push(area);
        src.redlines.push(redline);

        const clone = ui._duplicateDocSheet();
        assert.ok(clone, 'duplicate must return the cloned sheet');
        const clonedSheet = docSheet(1);
        const clonedFirst = clonedSheet.equipment[0];
        const clonedSecond = clonedSheet.equipment[1];
        const clonedParent = clonedSheet.lines[0];
        const clonedBranch = clonedSheet.lines[1];
        assert.strictEqual(clonedParent.from.itemId, clonedFirst.id, 'pipe origin must reference the cloned item');
        assert.strictEqual(clonedParent.to.itemId, clonedSecond.id, 'pipe destination must reference the cloned item');
        assert.strictEqual(clonedBranch.teeOfLineId, clonedParent.id, 'tee reference must reference the cloned parent line');
        assert.strictEqual(clonedSheet.signalLines[0].from.itemId, clonedFirst.id, 'signal origin must be remapped');
        assert.strictEqual(clonedSheet.signalLines[0].to.itemId, clonedSecond.id, 'signal destination must be remapped');
        assert.strictEqual(clonedSheet.controlLoops[0].sensorId, clonedFirst.id, 'loop sensor must be remapped');
        assert.strictEqual(clonedSheet.controlLoops[0].controllerId, clonedSecond.id, 'loop controller must be remapped');
        assert.strictEqual(clonedSheet.controlLoops[0].finalElementId, clonedFirst.id, 'loop final element must be remapped');
        assert.strictEqual(clonedSheet.offPageConnectors[0].targetSheetId, clonedSheet.id, 'internal sheet link must target the clone');
        assert.strictEqual(
          clonedSheet.offPageConnectors[0].targetConnectorId,
          clonedSheet.offPageConnectors[1].id,
          'internal connector link must target the cloned connector'
        );
        assert.notStrictEqual(clonedSheet.annotations[0].id, annotation.id, 'annotation ID must be fresh');
        assert.notStrictEqual(clonedSheet.areaBoxes[0].id, area.id, 'area ID must be fresh');
        assert.notStrictEqual(clonedSheet.redlines[0].id, redline.id, 'redline ID must be fresh');
        assert.strictEqual(parent.from.itemId, first.id, 'source sheet references must remain unchanged');
        assert.strictEqual(branch.teeOfLineId, parent.id, 'source tee reference must remain unchanged');
        const allIds = [];
        for (const sheet of ui.pidDocument.sheets) {
          for (const collection of ['equipment', 'valves', 'instruments', 'offPageConnectors', 'lines', 'signalLines', 'controlLoops', 'annotations', 'areaBoxes', 'redlines']) {
            for (const entry of sheet[collection] || []) allIds.push(entry.id);
          }
        }
        assert.strictEqual(new Set(allIds).size, allIds.length, 'all duplicated collection IDs must be doc-wide unique');
      } finally {
        ui.loadDocumentJson(savedJson);
        ui._renderDocumentSheet();
        resetDocView();
      }
    });

    check('70. Segment selection uses exact line IDs when line numbers duplicate', () => {
      resetDocView();
      const savedJson = ui.exportDocumentJson();
      try {
        ui.createBlankProject('duplicate-line-selection-regression');
        const sheet = docSheet(0);
        const first = PIDDocumentModel.createLine({
          lineNumber: 'DUP-LINE-NUMBER',
          from: { x: 100, y: 100 },
          to: { x: 200, y: 100 },
          waypoints: []
        });
        first.id = 'line-select-first';
        const second = PIDDocumentModel.createLine({
          lineNumber: 'DUP-LINE-NUMBER',
          from: { x: 100, y: 200 },
          to: { x: 200, y: 200 },
          waypoints: []
        });
        second.id = 'line-select-second';
        sheet.lines.push(first, second);
        ui._setMode('select');
        canvasMouseDownAt(150, 200);
        assert.strictEqual(ui._selectedDocLineId, second.id, 'click must select the exact second line ID');
        assert.strictEqual(ui.selectedItem, second, 'inspector model must be the clicked line');
        canvasMouseDownAt(150, 100);
        assert.strictEqual(ui._selectedDocLineId, first.id, 'click must switch to the exact first line ID');
        assert.strictEqual(ui.selectedItem, first, 'inspector model must follow the clicked line');
      } finally {
        ui.loadDocumentJson(savedJson);
        ui._renderDocumentSheet();
        resetDocView();
      }
    });

    check('71. Legacy id-less duplicate lines delete the clicked line and signals delete safely', () => {
      resetDocView();
      const savedJson = ui.exportDocumentJson();
      try {
        ui.createBlankProject('legacy-line-delete-regression');
        const sheet = docSheet(0);
        const first = PIDDocumentModel.createLine({
          lineNumber: 'LEGACY-DUP-LINE',
          from: { x: 100, y: 100 },
          to: { x: 200, y: 100 },
          waypoints: []
        });
        const second = PIDDocumentModel.createLine({
          lineNumber: 'LEGACY-DUP-LINE',
          from: { x: 100, y: 200 },
          to: { x: 200, y: 200 },
          waypoints: []
        });
        delete first.id;
        delete second.id;
        sheet.lines.push(first, second);
        ui._setMode('select');
        canvasMouseDownAt(150, 200);
        assert.strictEqual(ui.selectedItem, second, 'legacy click must retain the clicked line as the inspector model');
        assert.strictEqual(ui._deleteSelectedDocSelection(), true, 'legacy line delete must succeed');
        assert.strictEqual(sheet.lines.length, 1, 'exactly one legacy line must be deleted');
        assert.strictEqual(sheet.lines[0], first, 'delete must remove the clicked second line, not the first duplicate');

        const signal = PIDDocumentModel.createSignalLine({
          style: 'electrical',
          from: { x: 100, y: 300 },
          to: { x: 220, y: 300 },
          waypoints: []
        });
        sheet.signalLines.push(signal);
        ui._selectedDocLineId = null;
        ui._selectedDocItemId = signal.id;
        ui._docSelection = new Set([signal.id]);
        assert.strictEqual(ui._deleteSelectedDocSelection(), true, 'signal delete must succeed');
        assert.strictEqual(sheet.signalLines.length, 0, 'signal must be removed from its own collection');
        assert.strictEqual(sheet.lines.length, 1, 'signal delete must not remove process lines');
      } finally {
        ui.loadDocumentJson(savedJson);
        ui._renderDocumentSheet();
        resetDocView();
      }
    });

    check('72. Keyboard guards and status/canvas accessibility attributes stay synchronized', () => {
      resetDocView();
      const savedJson = ui.exportDocumentJson();
      try {
        ui.createBlankProject('keyboard-accessibility-regression');
        const status = ui.elements.status;
        ui._setStatusText('Ready');
        assert.strictEqual(status.getAttribute('role'), 'status');
        assert.strictEqual(status.getAttribute('aria-live'), 'polite');
        assert.strictEqual(status.getAttribute('aria-atomic'), 'true');
        ui._showStatusError('bad status');
        assert.strictEqual(status.getAttribute('role'), 'alert');
        assert.strictEqual(status.getAttribute('aria-live'), 'assertive');
        ui._setStatusText('Recovered');
        assert.strictEqual(status.getAttribute('role'), 'status');
        assert.strictEqual(status.getAttribute('aria-live'), 'polite');
        assert.strictEqual(status.getAttribute('aria-atomic'), 'true');

        const canvas = ui.elements.previewHost;
        assert.strictEqual(canvas.getAttribute('role'), 'application');
        assert.strictEqual(canvas.getAttribute('tabindex'), '0');
        assert.strictEqual(canvas.getAttribute('aria-label'), 'P&ID drawing canvas');
        assert.strictEqual(canvas.tabIndex, 0, 'canvas must be keyboard focusable');

        ui.isSpaceDown = false;
        let spacePrevented = false;
        ui._keydownHandler({
          key: ' ',
          code: 'Space',
          target: { tagName: 'BUTTON' },
          preventDefault: () => { spacePrevented = true; }
        });
        assert.strictEqual(ui.isSpaceDown, false, 'Space on a button must retain native button behavior');
        assert.strictEqual(spacePrevented, false, 'Space on a button must not be cancelled by canvas shortcuts');

        ui._docPipe = { start: { x: 10, y: 10 }, waypoints: [] };
        const pendingPipe = ui._docPipe;
        let escapePrevented = false;
        ui._keydownHandler({
          key: 'Escape',
          defaultPrevented: true,
          preventDefault: () => { escapePrevented = true; }
        });
        assert.strictEqual(ui._docPipe, pendingPipe, 'an already-handled event must not cancel the route twice');
        assert.strictEqual(escapePrevented, false, 'defaultPrevented events must be left untouched');
      } finally {
        ui._cancelDocPipe();
        ui.isSpaceDown = false;
        ui.loadDocumentJson(savedJson);
        ui._renderDocumentSheet();
        resetDocView();
      }
    });
  } finally {
    try {
      ui && ui.destroy && ui.destroy();
    } catch (_err) {
      // Best-effort teardown of the fake-DOM studio.
    }
    global.document = prevDoc;
    global.window = prevWin;
    global.DOMParser = prevDOMParser;
    global.Blob = prevBlob;
    global.URL = prevURL;
  }

  console.log(`\nPID White-Sheet Authoring Suite: ${passed}/${total} checks passed.`);
  return { total, passed, failed: total - passed };
}

if (require.main === module) {
  runWhiteSheetAuthoringTests()
    .then((stats) => {
      if (stats.failed > 0) process.exitCode = 1;
    })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
}

module.exports = { runWhiteSheetAuthoringTests };
