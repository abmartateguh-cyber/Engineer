'use strict';

/**
 * OmniEng branch-gap coverage suite (batch 34).
 *
 * Targets uncovered V8 branch-target blocks inside already-called functions across:
 *   1. src/core/plant/pcf_export.js
 *   2. src/core/eda/hardware_isp_pipeline.js
 *   3. src/core/plant/rigorous_distillation_column.js
 *   4. src/main/ipc/plant_ipc.js
 *   5. src/core/plant/pid_engine.js
 *   6. src/ui/pid_studio_ui.js
 *   7. src/ui/viewport3d.js
 */

const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

const { PCFExporter, exportPCF } = require('../src/core/plant/pcf_export');
const { HardwareIspPipeline } = require('../src/core/eda/hardware_isp_pipeline');
const { RigorousDistillationColumnSolver } = require('../src/core/plant/rigorous_distillation_column');
const { PIDEngine } = require('../src/core/plant/pid_engine');
const { PIDStudioUI } = require('../src/ui/pid_studio_ui');
const { withIpcMain, channelRegistry } = require('../src/main/ipc/define_handler');
const { registerPlantIpc } = require('../src/main/ipc/plant_ipc');

// ---------------------------------------------------------------------------
// Minimal deterministic FakeDOM / FakeSVG harness (mirrors gap33_pid_plant)
// ---------------------------------------------------------------------------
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
      const want = tok.slice(1);
      const idVal = el.id || (el.getAttribute && el.getAttribute('id'));
      if (idVal !== want) return false;
    } else if (tok.startsWith('.')) {
      const cls = tok.slice(1);
      const attrCls = el.getAttribute ? el.getAttribute('class') : null;
      const inList = el.classList && el.classList.contains(cls);
      const inName = el.className && String(el.className).split(/\s+/).includes(cls);
      const inAttr = attrCls && String(attrCls).split(/\s+/).includes(cls);
      if (!inList && !inName && !inAttr) return false;
    } else if (tok.startsWith('[') && tok.endsWith(']')) {
      const inner = tok.slice(1, -1);
      const eqIdx = inner.indexOf('=');
      if (eqIdx < 0) {
        if (!el.hasAttribute || !el.hasAttribute(inner.trim())) return false;
      } else {
        const prefixMatch = inner[eqIdx - 1] === '^';
        const attrName = (prefixMatch ? inner.slice(0, eqIdx - 1) : inner.slice(0, eqIdx)).trim();
        const expected = inner
          .slice(eqIdx + 1)
          .trim()
          .replace(/^['"]|['"]$/g, '');
        const actual =
          (attrName === 'id' ? el.id : attrName === 'class' ? el.className : null) ||
          (el.getAttribute ? el.getAttribute(attrName) : null);
        if (prefixMatch) {
          if (typeof actual !== 'string' || !actual.startsWith(expected)) return false;
        } else if (actual !== expected) {
          return false;
        }
      }
    } else {
      const tag = (el.nodeName || el.tagName || '').toLowerCase();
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
  add(...classes) {
    for (const c of classes) if (c) this._set.add(c);
    if (this._el) this._el._syncClassAttr();
  }
  remove(...classes) {
    for (const c of classes) this._set.delete(c);
    if (this._el) this._el._syncClassAttr();
  }
  toggle(c, force) {
    if (force === undefined) {
      if (this._set.has(c)) {
        this._set.delete(c);
        if (this._el) this._el._syncClassAttr();
        return false;
      }
      this._set.add(c);
      if (this._el) this._el._syncClassAttr();
      return true;
    }
    if (force) {
      this._set.add(c);
      if (this._el) this._el._syncClassAttr();
      return true;
    }
    this._set.delete(c);
    if (this._el) this._el._syncClassAttr();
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
    this.nodeType = 1;
    this.id = id;
    this.children = [];
    this.style = {};
    this.dataset = {};
    this.attributes = new Map();
    this.listeners = new Map();
    this._textContent = '';
    this._className = '';
    this.disabled = false;
    this.checked = true;
    this.value = '';
    this.title = '';
    this.placeholder = '';
    this.colSpan = 1;
    this.scrollTop = 0;
    this.clientWidth = 1200;
    this.clientHeight = 800;
    this.offsetParent = {};
    this.classList = new FakeClassList(this);
    this.parentElement = null;
    if (id) this.attributes.set('id', id);
  }
  get className() {
    return this._className;
  }
  set className(val) {
    this._className = String(val || '');
    this.classList._syncFrom(this._className);
    if (this._className) this.attributes.set('class', this._className);
    else this.attributes.delete('class');
  }
  _syncClassAttr() {
    const joined = [...this.classList._set].join(' ');
    this._className = joined;
    if (joined) this.attributes.set('class', joined);
    else this.attributes.delete('class');
  }
  get firstElementChild() {
    return this.children[0] || null;
  }
  get firstChild() {
    return this.children[0] || null;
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
  get innerText() {
    return this.textContent;
  }
  set innerText(val) {
    this.textContent = val;
  }
  get innerHTML() {
    return this.children.map((c) => c.outerHTML).join('');
  }
  set innerHTML(val) {
    if (val === '') this.children = [];
  }
  get outerHTML() {
    const attrs = [];
    if (this.id && !this.attributes.has('id')) attrs.push(`id="${this.id}"`);
    for (const [k, v] of this.attributes.entries()) attrs.push(`${k}="${String(v).replace(/"/g, '&quot;')}"`);
    const attrStr = attrs.length ? ' ' + attrs.join(' ') : '';
    const inner = this.children.length ? this.children.map((c) => c.outerHTML).join('') : this._textContent;
    return `<${this.nodeName}${attrStr}>${inner}</${this.nodeName}>`;
  }
  setAttribute(k, v) {
    const s = String(v);
    this.attributes.set(k, s);
    if (k === 'id') this.id = s;
    if (k === 'class') {
      this._className = s;
      this.classList._syncFrom(s);
    }
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this.dataset[camel] = s;
    }
  }
  getAttribute(k) {
    if (k === 'id' && this.id) return this.id;
    if (k === 'class' && this._className) return this._className;
    return this.attributes.has(k) ? this.attributes.get(k) : null;
  }
  hasAttribute(k) {
    if (k === 'id' && this.id) return true;
    if (k === 'class' && this._className) return true;
    return this.attributes.has(k);
  }
  removeAttribute(k) {
    this.attributes.delete(k);
    if (k === 'id') this.id = '';
    if (k === 'class') {
      this._className = '';
      this.classList._syncFrom('');
    }
  }
  appendChild(child) {
    if (!child) return child;
    if (child.parentElement && child.parentElement !== this) {
      child.parentElement.children = child.parentElement.children.filter((c) => c !== child);
    }
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  append(...nodes) {
    for (const n of nodes) {
      if (typeof n === 'string') {
        const span = new FakeElement('span');
        span.textContent = n;
        this.appendChild(span);
      } else if (n) {
        this.appendChild(n);
      }
    }
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  removeChild(child) {
    this.children = this.children.filter((c) => c !== child);
    if (child) child.parentElement = null;
    return child;
  }
  remove() {
    if (this.parentElement) {
      this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
      this.parentElement = null;
    }
  }
  cloneNode(deep = false) {
    const copy = new FakeElement(this.nodeName, this.id);
    copy._textContent = this._textContent;
    copy._className = this._className;
    copy.classList._syncFrom(this._className);
    for (const [k, v] of this.attributes.entries()) copy.attributes.set(k, v);
    if (deep) {
      for (const ch of this.children) copy.appendChild(ch.cloneNode(true));
    }
    return copy;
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
  dispatchEvent(ev) {
    const e = Object.assign({ type: '', target: this, preventDefault: () => {}, stopPropagation: () => {} }, ev || {});
    let cur = this;
    while (cur) {
      const fns = cur.listeners.get(e.type) || [];
      for (const fn of fns) fn.call(cur, e);
      cur = e.bubbles !== false ? cur.parentElement : null;
    }
    return true;
  }
  click() {
    this.dispatchEvent({ type: 'click', target: this });
  }
  focus() {}
  select() {}
  closest(selector) {
    let cur = this;
    while (cur) {
      if (matchesSelector(cur, selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const ch of node.children || []) {
        if (matchesSelector(ch, selector)) out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, width: this.clientWidth || 1200, height: this.clientHeight || 800 };
  }
  getContext() {
    return {
      clearRect: () => {},
      fillRect: () => {},
      strokeRect: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      stroke: () => {},
      fill: () => {},
      arc: () => {},
      fillText: () => {},
      save: () => {},
      restore: () => {},
      scale: () => {},
      translate: () => {},
      setLineDash: () => {}
    };
  }
}

function parseSvgXml(svgStr) {
  const stack = [];
  const rootWrap = new FakeElement('div');
  stack.push(rootWrap);
  const tagRe = /<(\/)?([a-zA-Z0-9_:-]+)([^>]*?)(\/?)>/g;
  let lastIndex = 0;
  let m;
  while ((m = tagRe.exec(svgStr)) !== null) {
    const textBetween = svgStr.slice(lastIndex, m.index);
    if (textBetween && stack.length > 1) {
      const top = stack[stack.length - 1];
      const decoded = textBetween.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
      if (decoded.trim()) top._textContent += decoded;
    }
    lastIndex = tagRe.lastIndex;
    const isClose = Boolean(m[1]);
    const tagName = m[2];
    const attrText = m[3] || '';
    const isSelfClose = Boolean(m[4]);
    if (isClose) {
      if (stack.length > 1) stack.pop();
    } else {
      const el = new FakeElement(tagName);
      const attrRe = /([a-zA-Z0-9_:-]+)\s*=\s*"([^"]*)"/g;
      let am;
      while ((am = attrRe.exec(attrText)) !== null) {
        el.setAttribute(am[1], am[2]);
      }
      stack[stack.length - 1].appendChild(el);
      if (!isSelfClose) stack.push(el);
    }
  }
  return rootWrap.children[0] || new FakeElement('svg');
}

async function runBranchGap34CoverageTests() {
  let total = 0;
  let passed = 0;
  let failed = 0;

  async function check(name, fn) {
    total++;
    try {
      await fn();
      passed++;
      console.log(`  ✓ PASSED: ${name}`);
    } catch (err) {
      failed++;
      console.error(`  ✗ FAILED: ${name}`);
      console.error(`    ${err && err.stack ? err.stack : err}`);
    }
  }

  // =========================================================================
  // 1. src/core/plant/pcf_export.js
  // =========================================================================
  await check('pcf_export: all component types, aliases, ISOGEN header & validation errors', () => {
    const emptyPcf = exportPCF([], { isogenHeader: true, projectName: 'PROJ', pipelineRef: 'L-1' });
    assert.ok(emptyPcf.startsWith('ISOGEN-FILES ISOGEN.FLS'));
    assert.ok(!emptyPcf.includes('\nNODE\n'));

    const exporter = new PCFExporter({
      projectName: 'P',
      pipelineRef: 'L',
      unitsBore: 'INCH',
      unitsCoords: 'MM',
      unitsPressure: 'BAR',
      unitsTemperature: 'C',
      unitsWeight: 'KG',
      unitsDim: 'MM'
    });
    const fullDoc = exporter.exportPCF([
      {
        type: 'pipe',
        ref: 'REF-1',
        skKey: 'SK-P',
        position: [0, 0, 0],
        orient: { x: 1, y: 0, z: 0 },
        ep1: [0, 0, 0],
        ep2: [1000, 0, 0],
        nominalSize: 100,
        wallThickness: 6.02,
        endPreparation: 'bw',
        materialGrade: 'A106-B',
        specCode: 'A1A',
        itemCode: 'ITM-P'
      },
      {
        kind: 'elbow',
        reference: 'REF-2',
        key: 'EL90',
        end1: { x: 1000, y: 0, z: 0 },
        end2: { x: 1150, y: 150, z: 0 },
        cp: [1150, 0, 0],
        dn: 100,
        bendRadius: 152,
        angle: 90,
        wallThk: 6.02,
        connection: 'sw',
        grade: 'A234-WPB',
        specification: 'A1A',
        item: 'ITM-E'
      },
      {
        type: 'tee',
        centre: [1150, 150, 0],
        bp: [1150, 300, 0],
        nps: 100,
        prep: 'TH'
      },
      {
        type: 'reducer',
        position: [1200, 150, 0],
        nps: 80
      },
      {
        type: 'flange',
        position: [1300, 150, 0],
        pressureClass: '300#',
        flangeFace: 'RF'
      },
      {
        type: 'valve',
        position: [1400, 150, 0],
        style: 'GATE'
      },
      {
        type: 'weld',
        position: [1500, 150, 0],
        weldType: 'BUTT'
      }
    ]);
    assert.ok(fullDoc.includes('ELEM ELBOW'));
    assert.ok(fullDoc.includes('BEND-RADIUS 152'));
    assert.ok(fullDoc.includes('BRANCH-POINT 1150 300 0'));
    assert.ok(fullDoc.includes('RATING 300#'));
    assert.ok(fullDoc.includes('FLANGE-FACE RF'));
    assert.ok(fullDoc.includes('VALVE-TYPE GATE'));
    assert.ok(fullDoc.includes('WELD-TYPE BUTT'));
    assert.ok(fullDoc.includes('NODE 7 7 START'));

    // Validation errors
    assert.throws(() => new PCFExporter({ projectName: '   ' }), /must not be empty/);
    assert.throws(() => exporter.exportPCF(null), /must be an array/);
    assert.throws(() => exporter.exportPCF([null]), /must be an object/);
    assert.throws(() => exporter.exportPCF([{}]), /missing a type/);
    assert.throws(() => exporter.exportPCF([{ type: 'TURBINE', position: [0, 0, 0] }]), /invalid component type/);
    assert.throws(() => exporter.exportPCF([{ type: 'PIPE' }]), /missing coordinates/);
    assert.throws(() => exporter.exportPCF([{ type: 'PIPE', position: [1, 2] }]), /length >= 3/);
    assert.throws(() => exporter.exportPCF([{ type: 'PIPE', position: 123 }]), /array or \{x, y, z\}/);
    assert.throws(() => exporter.exportPCF([{ type: 'PIPE', position: [1, 2, NaN] }]), /finite numbers/);
    assert.throws(() => exporter.exportPCF([{ type: 'PIPE', position: [0, 0, 0], nps: 'bad' }]), /finite number/);
    assert.throws(
      () => exporter.exportPCF([{ type: 'PIPE', position: [0, 0, 0], endPrep: 'INVALID' }]),
      /invalid end preparation/
    );
    assert.throws(() => exporter.exportPCF([{ type: 'PIPE', position: [0, 0, 0], ref: '  ' }]), /must not be empty/);
  });

  // =========================================================================
  // 2. src/core/eda/hardware_isp_pipeline.js
  // =========================================================================
  await check('hardware_isp_pipeline: patterns, BLC/LSC/DPC/temporal/CCM/sharpen/RAW12 branches & guards', () => {
    assert.throws(() => new HardwareIspPipeline([]), /must be an object/);
    assert.throws(() => new HardwareIspPipeline({ rows: 5, cols: 6 }), /must be even/);
    assert.throws(() => new HardwareIspPipeline({ rows: 4.5, cols: 6 }), /must be integers/);
    assert.throws(() => new HardwareIspPipeline({ rows: 6, cols: 6, bitDepth: 7 }), /bitDepth must be/);
    assert.throws(() => new HardwareIspPipeline({ rows: 6, cols: 6, pattern: 'XYZW' }), /Unsupported Bayer/);

    const makeRaw = (rows, cols, fn) =>
      Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (__, c) => fn(r, c)));

    // 1. BGGR 8x8 at bitDepth=10, array BLC offsets, negative/over-range clipping, radial clamps, temporal IIR
    const ispBggr = new HardwareIspPipeline({ rows: 8, cols: 8, bitDepth: 10, pattern: 'BGGR' });
    assert.throws(() => ispBggr.processFrame([]), /options object/);
    assert.throws(() => ispBggr.processFrame({ rawBayer: [] }), /2D array/);
    assert.throws(() => ispBggr.processFrame({ rawBayer: Array.from({ length: 8 }, () => []) }), /numbers/);
    assert.throws(
      () => ispBggr.processFrame({ rawBayer: makeRaw(8, 8, () => 200), blcOffsetsPerChannel: [1, 2] }),
      /4 entries/
    );
    assert.throws(
      () => ispBggr.processFrame({ rawBayer: makeRaw(8, 8, () => 200), blcOffsetsPerChannel: 'bad' }),
      /object or array/
    );
    assert.throws(() => ispBggr.processFrame({ rawBayer: makeRaw(8, 8, () => 200), ccm: [[1]] }), /3x3 array/);
    assert.throws(
      () => ispBggr.processFrame({ rawBayer: makeRaw(8, 8, () => 200), ccm: [[1], [0, 1, 0], [0, 0, 1]] }),
      /3-element array/
    );
    assert.throws(() => ispBggr.processFrame({ rawBayer: makeRaw(8, 8, () => NaN) }), /finite number/);

    const frameA = makeRaw(8, 8, (r, c) => (r === 0 && c === 0 ? 5 : r === 3 && c === 3 ? 1500 : 120 + (r + c) * 35));
    const res1 = ispBggr.processFrame({
      rawBayer: frameA,
      blcOffsetsPerChannel: [20, 20, 20, 20],
      lscRadial: { k2: -5, k4: 0 }, // hits gain < 0.05 clamp
      dpcThresholdDn: 30,
      temporalAlpha: 0.5,
      sharpenAmount: 0 // hits early return in _stageSharpen
    });
    assert.strictEqual(res1.stages.noiseReduction.temporalAccumulated, true);
    assert.strictEqual(res1.stages.sharpen.coredLaplacianMeanAbs, 0);

    // Second frame updates existing _temporalAcc + high radial gain clamp + extreme CCM & sharpening clamps
    const frameB = makeRaw(8, 8, (r, c) => ((r + c) % 2 === 0 ? 950 : 40));
    const res2 = ispBggr.processFrame({
      rawBayer: frameB,
      blcOffsetsPerChannel: { R: 10, G: 15, B: 20 },
      lscRadial: { k2: 20, k4: 10 }, // hits gain > 8 clamp
      flatField: makeRaw(8, 8, () => 400),
      ccm: [
        [2.5, -0.8, -0.5],
        [-0.6, 2.5, -0.6],
        [-0.5, -0.8, 2.5]
      ],
      temporalAlpha: 0.5,
      sharpenAmount: 6,
      coreThreshold: 0.01
    });
    assert.strictEqual(res2.stages.lsc.meshSource, 'flat-field-mesh');
    assert.strictEqual(res2.stages.noiseReduction.temporalAccumulated, true);
    ispBggr.reset();

    // 2. GBRG with lscRadial: false + lscMesh per-channel, single gains grid, & validation errors
    const ispGbrg = new HardwareIspPipeline({ rows: 6, cols: 6, bitDepth: 12, pattern: 'GBRG' });
    const raw6 = makeRaw(6, 6, (r, c) => 500 + r * 80 + c * 40);
    const gainGrid = makeRaw(3, 3, () => 1.1);
    const res3 = ispGbrg.processFrame({
      rawBayer: raw6,
      blcOffsetsPerChannel: { R: 10, Gr: 10, Gb: 10, B: 10 },
      lscRadial: false,
      lscMesh: { channels: { R: gainGrid } }
    });
    assert.strictEqual(res3.stages.lsc.meshSource, 'provided-mesh');
    const res4 = ispGbrg.processFrame({ rawBayer: raw6, lscRadial: false, lscMesh: { gains: gainGrid } });
    assert.strictEqual(res4.stages.lsc.meshSource, 'provided-mesh');
    assert.strictEqual(HardwareIspPipeline.unpackRaw12(res3.packedRaw12, 6, 6).length, 36);

    assert.throws(() => ispGbrg.processFrame({ rawBayer: raw6, lscMesh: 'bad' }), /gains grid/);
    assert.throws(() => ispGbrg.processFrame({ rawBayer: raw6, lscMesh: { channels: {} } }), /no usable grids/);
    assert.throws(() => ispGbrg.processFrame({ rawBayer: raw6, lscMesh: { gains: [[1, 1]] } }), /at least 2 rows/);
    assert.throws(() => ispGbrg.processFrame({ rawBayer: raw6, lscMesh: { gains: [[1], [1]] } }), /at least 2 numbers/);
    assert.throws(
      () => ispGbrg.processFrame({ rawBayer: raw6, lscMesh: { gains: [[1, 1], [1]] } }),
      /must contain 2 numbers/
    );
  });

  // =========================================================================
  // 3. src/core/plant/rigorous_distillation_column.js
  // =========================================================================
  await check('rigorous_distillation_column: input validations, DIPPR/Wilson/NRTL/CMO, non-convergence', () => {
    const expectIncomplete = (spec) => {
      const res = RigorousDistillationColumnSolver.solve(spec);
      assert.strictEqual(res.success, false);
      assert.strictEqual(res.status, 'invalid-input');
      assert.strictEqual(res.error.code, 'INCOMPLETE_SPEC');
    };

    expectIncomplete(null);
    expectIncomplete({ stages: 2, feedStage: 1, components: ['Benzene', 'Toluene'] });
    expectIncomplete({ stageCount: 5, feedStage: 9, components: ['Benzene', 'Toluene'] });
    expectIncomplete({ stageCount: 5, feedStage: 3, components: ['Benzene'] });
    expectIncomplete({ stageCount: 5, feedStage: 3, components: ['Benzene', 'Benzene'] });
    expectIncomplete({ stageCount: 5, feedStage: 3, components: ['Benzene', 'UnknownX'] });
    expectIncomplete({
      stageCount: 5,
      feedStage: 3,
      components: ['Benzene', 'Toluene'],
      feedFractions: [-0.1, 1.1]
    });
    expectIncomplete({
      stageCount: 5,
      feedStage: 3,
      components: ['Benzene', 'Toluene'],
      feedComposition: { Benzene: 0.2, Toluene: 0.2 }
    });
    expectIncomplete({
      stageCount: 5,
      feedStage: 3,
      components: ['Benzene', 'Toluene'],
      feedComposition: [0.5, 0.5],
      refluxRatio: 0
    });
    expectIncomplete({
      stageCount: 5,
      feedStage: 3,
      components: ['Benzene', 'Toluene'],
      feedComposition: [0.5, 0.5],
      refluxRatio: 2,
      distillateRate: 1.0
    });
    expectIncomplete({
      stageCount: 5,
      feedStage: 3,
      components: ['Benzene', 'Toluene'],
      feedComposition: [0.5, 0.5],
      refluxRatio: 2,
      distillateRate: 0.5,
      pressureProfilePa: [101325]
    });
    expectIncomplete({
      stageCount: 5,
      feedStage: 3,
      components: ['Benzene', 'Toluene'],
      feedComposition: [0.5, 0.5],
      refluxRatio: 2,
      distillateRate: 0.5,
      pressurePa: -1
    });
    expectIncomplete({
      stageCount: 5,
      feedStage: 3,
      components: ['Benzene', 'Toluene'],
      feedComposition: [0.5, 0.5],
      refluxRatio: 2,
      distillateRate: 0.5,
      pressurePa: 101325,
      feedVaporFraction: 1.5
    });
    expectIncomplete({
      stageCount: 5,
      feedStage: 3,
      components: ['Benzene', 'Toluene'],
      feedComposition: [0.5, 0.5],
      refluxRatio: 2,
      distillateRate: 0.5,
      pressurePa: 101325,
      kValueModel: 'peng_robinson'
    });
    expectIncomplete({
      stageCount: 5,
      feedStage: 3,
      components: ['Benzene', 'Toluene'],
      feedComposition: [0.5, 0.5],
      refluxRatio: 2,
      distillateRate: 0.5,
      pressurePa: 101325,
      flowModel: 'invalid'
    });
    expectIncomplete({
      stageCount: 5,
      feedStage: 3,
      components: ['Benzene', 'Toluene'],
      feedComposition: [0.5, 0.5],
      refluxRatio: 2,
      distillateRate: 0.5,
      pressurePa: 101325,
      maxIterations: 0
    });
    expectIncomplete({
      stageCount: 5,
      feedStage: 3,
      components: ['Benzene', 'Toluene'],
      feedComposition: [0.5, 0.5],
      refluxRatio: 2,
      distillateRate: 0.5,
      pressurePa: 101325,
      tolerance: 0
    });
    expectIncomplete({
      stageCount: 5,
      feedStage: 3,
      components: ['Methane', 'Water'],
      feedComposition: [0.5, 0.5],
      refluxRatio: 2,
      distillateRate: 0.5,
      pressurePa: 101325
    });
    expectIncomplete({
      stageCount: 5,
      feedStage: 3,
      components: ['Benzene', 'Toluene'],
      feedComposition: [0.5, 0.5],
      refluxRatio: 2,
      distillateRate: 0.5,
      pressurePa: 101325,
      kValueModel: 'wilson',
      wilsonLambda: [[1]]
    });
    expectIncomplete({
      stageCount: 5,
      feedStage: 3,
      components: ['Benzene', 'Toluene'],
      feedComposition: [0.5, 0.5],
      refluxRatio: 2,
      distillateRate: 0.5,
      pressurePa: 101325,
      kValueModel: 'nrtl',
      nrtl: {
        aMatrix: [
          [0, 0],
          [0, 0]
        ]
      }
    });

    // Non-convergence (maxIterations: 1, tight tolerance)
    const nonConv = RigorousDistillationColumnSolver.solve({
      stageCount: 6,
      feedStage: 3,
      components: ['Benzene', 'Toluene'],
      feedFractions: [0.5, 0.5],
      refluxRatio: 2.0,
      distillateRate: 0.5,
      pressurePa: 101325,
      maxIterations: 1,
      tolerance: 1e-14
    });
    assert.strictEqual(nonConv.success, false);
    assert.strictEqual(nonConv.status, 'not-converged');

    // Valid DIPPR + pressureProfilePa + CMO flowModel
    const dipprRes = RigorousDistillationColumnSolver.solve({
      stages: 5,
      feedStage: 3,
      components: ['benzene', 'toluene'],
      useDippr: true,
      kValueModel: 'dippr',
      flowModel: 'rigorous',
      feedComposition: { benzene: 0.5, toluene: 0.5 },
      refluxRatio: 2.0,
      distillateRate: 0.5,
      pressureProfilePa: [101325, 102000, 103000, 104000, 105000],
      feedVaporFraction: 0.3
    });
    assert.strictEqual(dipprRes.success, true);

    const cmoRes = RigorousDistillationColumnSolver.solve({
      stages: 5,
      feedStage: 3,
      components: ['Benzene', 'Toluene'],
      flowModel: 'cmo',
      feedComposition: { Benzene: 0.5, Toluene: 0.5 },
      refluxRatio: 2.0,
      distillateRate: 0.5,
      pressurePa: 101325,
      feedVaporFraction: 0.3,
      feedTemperatureK: 365
    });
    assert.strictEqual(cmoRes.success, true);

    // Valid Wilson + NRTL runs
    const wilsonRes = RigorousDistillationColumnSolver.solve({
      stageCount: 5,
      feedStage: 3,
      components: ['Benzene', 'Toluene'],
      feedComposition: [0.5, 0.5],
      refluxRatio: 2.0,
      distillateRate: 0.5,
      pressurePa: 101325,
      kValueModel: 'wilson',
      wilsonLambda: [
        [1, 0.9],
        [1.1, 1]
      ]
    });
    assert.strictEqual(wilsonRes.success, true);

    const nrtlRes = RigorousDistillationColumnSolver.solve({
      stageCount: 5,
      feedStage: 3,
      components: ['Ethanol', 'Water'],
      feedComposition: [0.4, 0.6],
      refluxRatio: 2.5,
      distillateRate: 0.4,
      pressurePa: 101325,
      kValueModel: 'nrtl',
      nrtl: {
        aMatrix: [
          [0, 0],
          [0, 0]
        ],
        bMatrix: [
          [0, 120],
          [400, 0]
        ],
        alphaMatrix: [
          [0, 0.3],
          [0.3, 0]
        ]
      }
    });
    assert.strictEqual(nrtlRes.success, true);
  });

  // =========================================================================
  // 4. src/main/ipc/plant_ipc.js
  // =========================================================================
  await check('plant_ipc: VLLE regimes, flowsheet variants, P&ID upgrade params & IPC routes', async () => {
    const saved = new Map(channelRegistry);
    const handlers = new Map();
    const fakeEvent = {
      sender: { isDestroyed: () => false, mainFrame: { frameTreeNodeId: 77 } },
      senderFrame: {
        frameTreeNodeId: 77,
        url: pathToFileURL(path.join(__dirname, '../src/index.html')).href
      }
    };

    try {
      channelRegistry.clear();
      withIpcMain(
        {
          handle: (ch, fn) => handlers.set(ch, fn)
        },
        registerPlantIpc
      );

      const call = (ch, payload) => handlers.get(ch)(fakeEvent, payload);

      // VLLE: pure vapor, subcooled LLE, single-liquid VLE, 3-phase VLLE, and object components
      const vlleVapor = await call('omni:solve-vlle-flash', {
        components: [
          { name: 'Water', Tc: 647.1, Pc: 22.06e6, omega: 0.345, Tb: 373.15, moleFraction: 0.5 },
          { name: 'Hexane', Tc: 507.6, Pc: 3.02e6, omega: 0.301, Tb: 341.9, moleFraction: 0.5 }
        ],
        temperatureC: 250,
        pressureBar: 0.5
      });
      assert.strictEqual(vlleVapor.success, true);

      const vlleLle = await call('omni:solve-vlle-flash', {
        components: ['water', 'n-hexane', 'ethanol'],
        feedFractions: [0.45, 0.45, 0.1],
        temperatureC: 25,
        pressureBar: 30
      });
      assert.strictEqual(vlleLle.success, true);

      const vlleSingleLiq = await call('omni:solve-vlle-flash', {
        feedComposition: { water: 0.99, ethanol: 0.01 },
        temperatureC: 99,
        pressureBar: 1.0
      });
      assert.strictEqual(vlleSingleLiq.success, true);

      const vlleThreePhase = await call('omni:solve-vlle-flash', {
        components: ['water', 'n-hexane', 'n-pentane'],
        feedFractions: [0.45, 0.35, 0.2],
        temperatureC: 72,
        pressureBar: 1.2
      });
      assert.strictEqual(vlleThreePhase.success, true);

      // Flowsheet: object streams map + operations + recycleTearStreams + all unit types + error paths
      assert.strictEqual((await call('omni:solve-flowsheet', {})).success, false);
      assert.strictEqual((await call('omni:solve-flowsheet', { streams: {}, units: [] })).success, false);
      assert.strictEqual(
        (await call('omni:solve-flowsheet', { streams: [null], units: [{ type: 'MIXER' }] })).success,
        false
      );
      assert.strictEqual(
        (
          await call('omni:solve-flowsheet', {
            streams: { S1: { T_K: 300, P_Pa: 1e5, molarFlow_mol_s: 10, composition: { Methane: 1 } } },
            operations: [{ type: 'UNKNOWN_UNIT' }]
          })
        ).success,
        false
      );

      const blankStream = {
        temperatureC: 40,
        pressureKPa: 200,
        molarFlowKmolH: 1,
        vaporFraction: 0.5,
        composition: { benzene: 0.5, toluene: 0.5 }
      };
      const fsRes = await call('omni:solve-flowsheet', {
        streams: {
          F1: {
            temperatureC: 50,
            pressureKPa: 200,
            molarFlowKmolH: 10,
            vaporFraction: 0.2,
            composition: { benzene: 0.5, toluene: 0.5 }
          },
          R1: {
            temperatureC: 50,
            pressureKPa: 200,
            molarFlowKmolH: 1,
            vaporFraction: 1.0,
            composition: { benzene: 0.5, toluene: 0.5 }
          },
          M1: { ...blankStream },
          H1: { ...blankStream },
          V1: { ...blankStream },
          L1: { ...blankStream },
          P1: { ...blankStream },
          K1: { ...blankStream },
          VLV1: { ...blankStream },
          S_A: { ...blankStream },
          D1: { ...blankStream },
          B1: { ...blankStream }
        },
        recycleTearStreams: ['R1'],
        operations: [
          { type: 'MIXER', name: 'MX', inlets: ['F1', 'R1'], outlet: 'M1' },
          { type: 'HEATER', name: 'HX', inlet: 'M1', outlet: 'H1', outletTemperatureC: 95 },
          {
            type: 'FLASH_DRUM',
            name: 'FL',
            feed: 'H1',
            vaporOutlet: 'V1',
            liquidOutlet: 'L1',
            temperatureC: 95,
            pressureKPa: 180,
            useDippr: true
          },
          { type: 'PUMP', name: 'PM', inlet: 'L1', outlet: 'P1', dischargePressureKPa: 300, pumpEfficiency: 0.75 },
          {
            type: 'COMPRESSOR',
            name: 'CP',
            inlet: 'V1',
            outlet: 'K1',
            dischargePressureKPa: 300,
            heatCapacityRatio: 1.25,
            polytropicEfficiency: 0.8
          },
          { type: 'VALVE', name: 'VL', inlet: 'K1', outlet: 'VLV1', outletPressureKPa: 200, jouleThomsonCoeff: 0.01 },
          { type: 'SPLITTER', name: 'SP', inlet: 'VLV1', outlets: ['S_A', 'R1'], splitFractions: [0.8, 0.2] },
          {
            type: 'DISTILLATION_COLUMN',
            name: 'DC',
            feed: 'P1',
            distillate: 'D1',
            bottoms: 'B1',
            stageCount: 5,
            feedStage: 3,
            refluxRatio: 2.0,
            distillateRate: 0.5,
            pressureKPa: 101.325,
            kValueModel: 'dippr'
          }
        ],
        maxIterations: 25,
        tolerance: 1e-2
      });
      assert.strictEqual(fsRes.success, true);

      // DIPPR, eNRTL, MESH distillation, Water hammer MOC, NRTL activity
      assert.strictEqual((await call('omni:query-dippr-database', {})).success, false);
      const dipprCommon = await call('omni:query-dippr-database', { query: 'not_found_xyz' });
      assert.strictEqual(dipprCommon.success, true);
      assert.ok(dipprCommon.count >= 1);
      assert.strictEqual((await call('omni:query-dippr-database', { query: 'water' })).count, 1);

      assert.strictEqual((await call('omni:evaluate-enrtl-co2', {})).success, false);
      const enrtlOk = await call('omni:evaluate-enrtl-co2', {
        temperatureK: 313.15,
        meaMassFraction: 0.3,
        co2Loading: 0.35,
        richLoading: 0.48,
        leanLoading: 0.2,
        liquidFlowKgH: 100000
      });
      assert.strictEqual(enrtlOk.success, true);

      assert.strictEqual((await call('omni:solve-mesh-distillation', {})).success, false);
      assert.strictEqual((await call('omni:solve-mesh-distillation', { stages: 2 })).success, false);
      const meshOk = await call('omni:solve-mesh-distillation', {
        stages: 5,
        feedStage: 3,
        components: ['Benzene', 'Toluene'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 2,
        distillateRate: 0.5,
        pressurePa: 101325
      });
      assert.strictEqual(meshOk.success, true);

      assert.strictEqual((await call('omni:solve-water-hammer-moc', {})).success, false);
      assert.strictEqual(
        (
          await call('omni:solve-water-hammer-moc', {
            fluidDensity: 1000,
            fluidBulkModulus: 2.1e9,
            pipeElasticModulus: 2e11,
            pipeWallThickness: 0.01,
            restraintFactor: 1.0,
            runMOC: false
          })
        ).success,
        false
      );
      assert.strictEqual(
        (
          await call('omni:solve-water-hammer-moc', {
            fluidDensity: 1000,
            fluidBulkModulus: 2.1e9,
            pipeElasticModulus: 2e11,
            pipeWallThickness: 0.01,
            restraintFactor: 1.0,
            pipeDiameter: 0.2,
            runMOC: false
          })
        ).success,
        false
      );
      assert.strictEqual(
        (
          await call('omni:solve-water-hammer-moc', {
            fluidDensity: 1000,
            fluidBulkModulus: 2.1e9,
            pipeElasticModulus: 2e11,
            pipeWallThickness: 0.01,
            restraintFactor: 1.0,
            pipeDiameter: 0.2,
            steadyVelocity: 2.0,
            runMOC: true
          })
        ).success,
        false
      );
      const whOk = await call('omni:solve-water-hammer-moc', {
        fluidDensity: 1000,
        fluidBulkModulus: 2.1e9,
        pipeElasticModulus: 2e11,
        pipeWallThickness: 0.01,
        restraintFactor: 1.0,
        pipeDiameter: 0.2,
        steadyVelocity: 2.0,
        runMOC: false
      });
      assert.strictEqual(whOk.success, true);

      assert.strictEqual((await call('omni:plant-nrtl-activity', {})).success, false);
      const nrtlIpc = await call('omni:plant-nrtl-activity', {
        liquidComposition: [0.5, 0.5],
        temperatureK: 320,
        delta_g: [
          [0, 300],
          [500, 0]
        ],
        alpha: [
          [0, 0.3],
          [0.3, 0]
        ]
      });
      assert.strictEqual(nrtlIpc.success, true);

      // P&ID with tpl='lng' + plantParams (hits applyPlantEngineUpgradeParams non-ccpp path + updateScheduleSet)
      const pidLngUpgraded = await call('omni:generate-p-id', {
        template: 'lng',
        options: {
          studioMode: true,
          plantParams: {
            gtgMW: 28,
            stgMW: 11,
            lngSendoutPressureBarg: 45,
            fuelGasSuperheatC: 75,
            seawaterTempLimitC: 29,
            thtDosingMgNm3: 18,
            nh3DosingKgH: 52
          }
        }
      });
      assert.strictEqual(pidLngUpgraded.success, true);
      assert.strictEqual(pidLngUpgraded.plantSummary.appliedParams.targetGrossMW, 39);

      // Also hit rawGross-only branch and gtgMW-only / stgMW-only branches
      const pidGtgOnly = await call('omni:generate-p-id', {
        template: 'oilgas',
        options: { plantParams: { gtgMW: 26 } }
      });
      assert.strictEqual(pidGtgOnly.success, true);
      const pidStgOnly = await call('omni:generate-p-id', {
        template: 'oilgas',
        options: { plantParams: { stgMW: 10 } }
      });
      assert.strictEqual(pidStgOnly.success, true);
      const pidGrossOnly = await call('omni:generate-p-id', {
        template: 'oilgas',
        options: { plantParams: { targetGrossMW: 44 } }
      });
      assert.strictEqual(pidGrossOnly.success, true);
    } finally {
      channelRegistry.clear();
      for (const [k, v] of saved) channelRegistry.set(k, v);
    }
  });

  // =========================================================================
  // 5. src/core/plant/pid_engine.js
  // =========================================================================
  await check(
    'pid_engine: drawEquipmentSymbol variants, validateConfig errors/warnings, multi-area PSV cross-area sheet',
    () => {
      const engine = new PIDEngine();

      // 5A. Equipment symbol branches (dedicated, isa, actuator, fallback, worldNozzles)
      for (const eqType of [
        '',
        'unknown_custom_type',
        'wellhead',
        'fired_heater',
        'expander',
        'turboexpander',
        'claus_furnace',
        'incinerator',
        'sulfur_pit',
        'pig_trap',
        'cold_box',
        'boiler',
        'flare_stack',
        'slugCatcher',
        'diaphragmSpring'
      ]) {
        const svg = PIDEngine.drawEquipmentSymbol(
          {
            tag: `T-${eqType || 'EMPTY'}`,
            type: eqType,
            cx: 200,
            cy: 200,
            nozzles: { N1: { id: 'N1', side: 'left' }, N2: { id: 'N2', side: 'top' } },
            worldNozzles: { N1: [170, 208], N2: [200, 170] }
          },
          { inLayout: true, deferText: false }
        );
        assert.ok(svg.includes('<g'));
        if (eqType === 'fired_heater') assert.ok(svg.includes('<rect'));
        if (eqType === 'expander' || eqType === 'turboexpander') assert.ok(svg.includes('<polygon'));
      }
      assert.strictEqual(PIDEngine.drawEquipmentSymbol(null), '');

      // 5B. Comprehensive invalid config to hit validateConfig errors & warnings
      const badCfg = {
        project: { name: 'Bad', number: 'P-1', revision: '1', date: '2026-01-01' },
        areas: [
          { id: 'A0', name: 'NoEq' },
          {
            id: 'A1',
            name: 'Valid',
            equipment: [
              { type: 'pump' }, // missing tag
              {
                tag: 'V-101',
                type: 'vertical_separator',
                x: -5,
                y: -1,
                nozzles: [{ id: 'N1', side: 'right', offset: 0 }],
                inletNozzles: ['MISSING_NZ'],
                ventNozzles: ['N1']
              },
              { tag: 'V-101', type: 'bogus_type', x: NaN, y: Infinity },
              { tag: 'P-101', type: 'pump', nozzles: [{ id: 'N1', side: 'left', offset: 0 }] }
            ]
          }
        ],
        lines: [
          { sizeIn: 4 }, // missing lineNumber
          {
            lineNumber: 'BAD-LINE',
            from: { tag: 'NO_EQ' },
            to: { tag: 'V-101', nozzle: 'NO_NZ' },
            service: 'crude oil',
            sizeIn: 30,
            class: '999'
          },
          {
            lineNumber: 'BAD-LINE',
            sizeIn: 6,
            material: 'CS',
            class: '150',
            from: { tag: 'V-101', nozzle: 'NO_NZ' },
            to: { tag: 'NO_EQ2' }
          },
          {
            lineNumber: 'L-1001-04-CS-150-N',
            sizeIn: 4,
            material: 'CS',
            class: '150',
            from: { tag: 'V-101', nozzle: 'N1' },
            to: { tag: 'P-101', nozzle: 'N1' }
          }
        ],
        instruments: [
          {}, // missing tag
          { tag: 'PT-101', location: 'mars', connectedTo: { tag: 'NO_EQ' } },
          { tag: 'PT-101', connectedTo: { tag: 'V-101', nozzle: 'NO_NZ' } },
          { tag: 'TT-101' }
        ],
        valves: [
          {}, // missing tag
          { tag: 'PSV-101', type: 'psv', actuator: 'magic', lineNumber: 'MISSING_LINE' },
          { tag: 'PSV-101', type: 'bogus_valve', setPressureBarg: -5, lineNumber: 'L-1001-04-CS-150-N' },
          { tag: 'PSV-102', type: 'psv', setPressureBarg: -1, lineNumber: 'L-1001-04-CS-150-N' }
        ],
        controlLoops: [
          {}, // missing loopTag
          {
            loopTag: 'LIC-101',
            sensorTag: 'NO_S',
            controllerTag: 'NO_C',
            finalElementTag: 'NO_V',
            type: 'feedforward'
          },
          { loopTag: 'LIC-101' }
        ]
      };
      const badRes = engine.createPID(badCfg);
      assert.strictEqual(badRes.success, false);
      assert.ok(badRes.validation.errors.length >= 10);
      assert.ok(badRes.validation.warnings.length >= 5);

      // 5C. Multi-area config with cross-area PSV valve + dcs/panel/local instruments + long tags -> buildSheetView cross-area PSV path
      const crossAreaCfg = {
        project: { name: 'CrossArea', number: 'CA-1', revision: '0', date: '2026-01-01' },
        options: { multiSheet: true },
        areas: [
          {
            id: 'A1',
            name: 'Area 1',
            order: 1,
            equipment: [
              {
                tag: 'V-1001',
                type: 'vertical_separator',
                nozzles: [
                  { id: 'N1', side: 'left', offset: 0 },
                  { id: 'N2', side: 'right', offset: 0 },
                  { id: 'N3', side: 'top', offset: 0 }
                ]
              }
            ]
          },
          {
            id: 'A2',
            name: 'Area 2',
            order: 2,
            equipment: [
              {
                tag: 'P-2001',
                type: 'pump',
                nozzles: [
                  { id: 'N1', side: 'left', offset: 0 },
                  { id: 'N2', side: 'right', offset: 0 }
                ]
              }
            ]
          }
        ],
        lines: [
          {
            lineNumber: 'L-1001-08-CS-300-N',
            sizeIn: 8,
            material: 'CS',
            class: '300',
            service: 'Gas Export',
            operatingPressureBarg: 32,
            operatingTemperatureC: 45,
            flowRateTH: 12.5,
            from: { tag: 'V-1001', nozzle: 'N2' },
            to: { tag: 'P-2001', nozzle: 'N1' }
          }
        ],
        valves: [
          { tag: 'PSV-1001', type: 'psv', setPressureBarg: 38, lineNumber: 'L-1001-08-CS-300-N' },
          { tag: 'XV-1001', type: 'gate', actuator: 'pneumatic', lineNumber: 'L-1001-08-CS-300-N' }
        ],
        instruments: [
          { tag: 'PT-1001', location: 'dcs', connectedTo: { tag: 'V-1001', nozzle: 'N3' } },
          { tag: 'TI-10002', location: 'panel', connectedTo: { tag: 'V-1001', nozzle: 'N1' } },
          { tag: 'PI-2001', location: 'local', connectedTo: { tag: 'P-2001', nozzle: 'N2' } }
        ],
        controlLoops: []
      };
      const crossRes = engine.createPID(crossAreaCfg);
      assert.strictEqual(crossRes.success, true);
      assert.strictEqual(crossRes.sheets.length, 2);

      // 5D. createStudioPackage('lng_ccpp_33mw') with plantParams
      const ccppUpgraded = engine.createStudioPackage('lng_ccpp_33mw', {
        plantParams: { targetGrossMW: 45, lngSendoutPressureBarg: 44 }
      });
      assert.strictEqual(ccppUpgraded.success, true);
      assert.ok(ccppUpgraded.sheets.length >= 1);
    }
  );

  // =========================================================================
  // 6. src/ui/pid_studio_ui.js (drag/drop, connected pipes, inspector, interactions, locate)
  // =========================================================================
  await check(
    'pid_studio_ui: drag all target kinds, connected pipe polyline/path, _describeLineDetails, edit/delete/dup',
    async () => {
      const prevDoc = global.document;
      const prevWin = global.window;
      const prevDOMParser = global.DOMParser;
      const prevBlob = global.Blob;
      const prevURL = global.URL;
      let ui = null;
      const byId = new Map();
      const docListeners = new Map();
      const winListeners = new Map();

      try {
        const body = new FakeElement('body');
        const modal = new FakeElement('div', 'modal-pid-studio');
        modal.classList.add('active');
        const modalCard = new FakeElement('div');
        modalCard.classList.add('modal-card');
        modal.appendChild(modalCard);
        const container = new FakeElement('div', 'pid-container');
        modalCard.appendChild(container);
        body.appendChild(modal);

        byId.set('modal-pid-studio', modal);
        byId.set('pid-container', container);
        byId.set('ribbon-btn-pid', new FakeElement('button', 'ribbon-btn-pid'));
        const themeBtn = new FakeElement('button', 'btn-theme-toggle');
        themeBtn.appendChild(new FakeElement('span'));
        byId.set('btn-theme-toggle', themeBtn);

        global.document = {
          body,
          createElement: (tag) => new FakeElement(tag),
          createElementNS: (_ns, tag) => new FakeElement(tag),
          getElementById: (id) => byId.get(id) || container.querySelector(`#${id}`) || null,
          querySelector: (sel) => container.querySelector(sel) || body.querySelector(sel),
          querySelectorAll: (sel) => container.querySelectorAll(sel),
          addEventListener: (type, fn) => {
            if (!docListeners.has(type)) docListeners.set(type, []);
            docListeners.get(type).push(fn);
          },
          removeEventListener: (type, fn) => {
            docListeners.set(
              type,
              (docListeners.get(type) || []).filter((f) => f !== fn)
            );
          }
        };

        global.window = {
          innerWidth: 1440,
          innerHeight: 900,
          print: () => {},
          addEventListener: (type, fn) => {
            if (!winListeners.has(type)) winListeners.set(type, []);
            winListeners.get(type).push(fn);
          },
          removeEventListener: (type, fn) => {
            winListeners.set(
              type,
              (winListeners.get(type) || []).filter((f) => f !== fn)
            );
          },
          __OMNI_TEST_MODE__: false
        };

        global.DOMParser = class FakeDOMParser {
          parseFromString(str) {
            const root = parseSvgXml(str);
            return {
              documentElement: root,
              querySelector: (q) => root.querySelector(q),
              querySelectorAll: (q) => root.querySelectorAll(q)
            };
          }
        };

        global.Blob = class FakeBlob {
          constructor(parts, opts) {
            this.parts = parts;
            this.type = opts && opts.type;
          }
        };
        global.URL = { createObjectURL: () => 'blob:gap34', revokeObjectURL: () => {} };

        const pidPkg = new PIDEngine().createStudioPackage('oilgas');
        global.window.omniEngAPI = {
          generatePID: async () => ({
            success: true,
            sheets: pidPkg.sheets,
            schedule: pidPkg.schedule,
            validation: pidPkg.validation,
            note: 'gap34'
          })
        };

        ui = new PIDStudioUI('pid-container');
        ui.render();
        await ui.generate('oilgas');

        // 6A. _describeLineDetails across all material & chemical branches
        assert.deepStrictEqual(ui._describeLineDetails(null), {});
        const lineSamples = [
          {
            lineNumber: 'L-1',
            sizeIn: 6,
            material: 'SS',
            chemical: 'Process',
            service: 'Well fluid crude',
            class: 'ASME 150#',
            from: { id: 'W-1', nozzle: 'N2' },
            to: { name: 'S-1', nozzle: 'N1' },
            flowRateTH: 10
          },
          {
            lineNumber: 'L-2',
            material: 'SS316',
            chemical: 'Process',
            service: 'Sour feed gas H2S',
            from: 'A',
            to: 'B'
          },
          { lineNumber: 'L-3', material: 'LTCS', chemical: 'Process', service: 'Sweet sales gas' },
          { lineNumber: 'L-4', chemical: 'Process', service: 'Acid gas to SRU' },
          { lineNumber: 'L-5', chemical: 'Process', service: 'aMDEA amine loop' },
          { lineNumber: 'L-6', chemical: 'Process', service: 'Subcooled LNG rundown' },
          { lineNumber: 'L-7', chemical: 'Process', service: 'Mixed refrigerant MR' },
          { lineNumber: 'L-8', chemical: 'Process', service: 'Propane C3 chiller' },
          { lineNumber: 'L-9', chemical: 'Process', service: 'Stabilized condensate NGL' },
          { lineNumber: 'L-10', chemical: 'Process', service: 'Flare relief header' },
          { lineNumber: 'L-11', chemical: 'Process', service: 'Cooling water H2O' },
          { lineNumber: 'L-12', chemical: 'Process', service: 'HP superheated steam' },
          { lineNumber: 'L-13', chemical: 'Process', service: 'Nitrogen N2 purge' },
          { lineNumber: 'L-14', chemical: 'Process', service: 'Instrument air header' },
          { lineNumber: 'L-15', chemical: 'Process', service: 'Unknown fluid' }
        ];
        for (const ls of lineSamples) {
          const desc = ui._describeLineDetails(ls);
          assert.ok(desc.chemical && desc.materialSpec);
        }

        // 6B. Drag all 5 target kinds + linkedTexts/linkedCircles + _updateConnectedPipesForMove on polyline & path (with arc A)
        const firstEq = ui.currentData.equipment[0];
        const eqTag = firstEq.tag;
        const eqEl = ui.svgNode.querySelector(`[data-tag="${eqTag}"]`);

        // Add synthetic annotation text (with rotate), nozzle circle group, path pipe with arc, callout pill, stream diamond, and redline
        const annGroup = ui.svgNode.querySelector('.pid-plot-annotations') || ui.svgNode;
        const rotText = ui._createSvgEl(
          'text',
          {
            x: String(firstEq.x || 200),
            y: String(firstEq.y || 200),
            transform: `rotate(90 ${firstEq.x || 200} ${firstEq.y || 200})`
          },
          eqTag
        );
        annGroup.appendChild(rotText);

        const nozzleGrp = ui._createSvgEl('g', { stroke: '#1a1a1a', 'stroke-width': '0.5', fill: '#ffffff' });
        nozzleGrp.appendChild(
          ui._createSvgEl('circle', { cx: String(firstEq.x || 200), cy: String(firstEq.y || 200), r: '1.3' })
        );
        ui.svgNode.appendChild(nozzleGrp);

        const arcPath = ui._createSvgEl('path', {
          class: 'pid-pipe-line',
          'data-from': eqTag,
          'data-to': 'NONEXISTENT_TO',
          d: `M ${firstEq.x || 200},${firstEq.y || 200} L ${firstEq.x || 200},${(firstEq.y || 200) + 40} A 3 3 0 0 1 ${(firstEq.x || 200) + 6},${(firstEq.y || 200) + 40} L ${(firstEq.x || 200) + 40},${(firstEq.y || 200) + 40} L ${(firstEq.x || 200) + 80},${(firstEq.y || 200) + 40}`
        });
        const polyPipe = ui._createSvgEl('polyline', {
          class: 'pid-pipe-line',
          'data-from': 'NONEXISTENT_FROM',
          'data-to': eqTag,
          points: `100,100 ${firstEq.x || 200},100 ${firstEq.x || 200},${firstEq.y || 200}`
        });
        const polyShort = ui._createSvgEl('polyline', {
          class: 'pid-pipe-line',
          'data-line-number': ui.currentData.lines[0]?.lineNumber || 'L-1001',
          points: '10,10 50,10'
        });
        const polyEmpty = ui._createSvgEl('polyline', { class: 'pid-pipe-line', 'data-from': eqTag, points: '' });
        const pathEmpty = ui._createSvgEl('path', { class: 'pid-pipe-line', 'data-from': eqTag, d: '' });
        ui.svgNode.append(arcPath, polyPipe, polyShort, polyEmpty, pathEmpty);

        // Edge guards on _beginSymbolDrag & _updateConnectedPipesForMove
        const savedSvg = ui.svgNode;
        ui.svgNode = null;
        assert.strictEqual(ui._beginSymbolDrag({ target: eqEl }, 200, 200), false);
        ui._updateConnectedPipesForMove(eqTag, 10, 10);
        ui.svgNode = savedSvg;
        assert.strictEqual(ui._beginSymbolDrag({ target: ui.svgNode }, 200, 200), false);
        ui._updateConnectedPipesForMove(eqTag, 0, 0);
        ui.currentData.lines.push({ tag: 'L-STR', fromTag: eqTag, toTag: 'OTHER' });
        ui._updateConnectedPipesForMove(eqTag, 5, 5);

        // Drag symbol (with linkedTexts & linkedCircles)
        assert.strictEqual(ui._beginSymbolDrag({ target: eqEl }, 200, 200), true);
        ui._updateSymbolDrag(250, 240);
        ui._finishSymbolDrag();
        ui._moveElementTo(eqTag, 260, 250);
        assert.strictEqual(ui._moveElementTo('', 0, 0), false);
        assert.strictEqual(ui._moveElementTo('NO_SUCH_TAG', 100, 100), false);

        // Drag unlisted symbol (item === null -> _inspectItem(tag))
        const unlistedSym = ui._createSvgEl('g', {
          id: 'eq-UNLISTED',
          'data-tag': 'UNLISTED',
          transform: 'translate(100,100)'
        });
        ui.svgNode.appendChild(unlistedSym);
        assert.strictEqual(ui._beginSymbolDrag({ target: unlistedSym }, 100, 100), true);
        ui._dragSymbol = null;

        // Drag callout pill
        const pill = ui._createSvgEl('g', {
          class: 'pid-line-callout-pill',
          'data-line-number': ui.currentData.lines[0]?.lineNumber || 'L-1001',
          transform: 'translate(100, 100)'
        });
        ui.svgNode.appendChild(pill);
        assert.strictEqual(ui._beginSymbolDrag({ target: pill }, 100, 100), true);
        ui._updateSymbolDrag(130, 130);
        ui._finishSymbolDrag();

        // Drag redline
        const rl = ui._addRedline(180, 180, 'Check valve');
        const rlEl = ui.svgNode.querySelector(`[data-redline-id="${rl.id}"]`);
        if (rlEl) {
          assert.strictEqual(ui._beginSymbolDrag({ target: rlEl }, 180, 180), true);
          ui._updateSymbolDrag(210, 210);
          ui._finishSymbolDrag();
        }

        // Drag stream diamond (both <g> and <polygon> child)
        const dmG = ui._createSvgEl('g', { class: 'pid-stream-diamond' });
        const dmPoly = ui._createSvgEl('polygon', {
          class: 'pid-stream-diamond',
          points: '100,97 104,100 100,103 96,100'
        });
        const dmTxt = ui._createSvgEl('text', { x: '100', y: '101' }, '12');
        dmG.append(dmPoly, dmTxt);
        ui.svgNode.appendChild(dmG);
        assert.strictEqual(ui._beginSymbolDrag({ target: dmG }, 100, 100), true);
        ui._updateSymbolDrag(120, 120);
        ui._finishSymbolDrag();
        assert.strictEqual(ui._beginSymbolDrag({ target: dmPoly }, 120, 120), true);
        ui._updateSymbolDrag(130, 130);
        ui._finishSymbolDrag();
        assert.strictEqual(ui._beginSymbolDrag({ target: dmTxt }, 130, 130), true);
        ui._dragSymbol = null;

        // Drag rotated annotation text
        assert.strictEqual(ui._beginSymbolDrag({ target: rotText }, 200, 200), true);
        ui._updateSymbolDrag(220, 220);
        ui._finishSymbolDrag();

        // Drag line item returns false
        const lineNode = ui.svgNode.querySelector('[data-line-number]');
        if (lineNode) {
          ui._beginSymbolDrag({ target: lineNode }, 100, 100);
        }

        // 6C. _resolvePipeEndpoint, _handlePipeConnectClick (same tag guard, cancel, connect), connectEquipmentPipe string & horizontal
        ui._setMode('pipe');
        const eq2 = ui.currentData.equipment[1] || firstEq;
        const ep1 = ui._handlePipeConnectClick(eqEl, 200, 200);
        assert.ok(ep1);
        assert.strictEqual(ui._handlePipeConnectClick(eqEl, 205, 205), null); // same tag
        ui._deleteSelectedElement(eqTag); // clears active _pipeConnectStart while in pipe mode
        const pipeHoriz = ui.connectEquipmentPipe(
          { tag: eq2.tag, x: 100, y: 200 },
          { tag: eq2.tag, x: 300, y: 201 },
          { material: 'SS', class: '300' }
        );
        assert.ok(pipeHoriz && pipeHoriz.lineNumber);
        assert.strictEqual(ui.connectEquipmentPipe(null, eq2.tag), null);
        assert.strictEqual(ui.connectEquipmentPipe('', eq2.tag), null);

        // Delete annotation text item & duplicate invalid/line guards
        assert.strictEqual(ui._deleteSelectedElement(null), false);
        assert.strictEqual(ui._deleteSelectedElement(''), false);
        assert.strictEqual(ui._deleteSelectedElement({ isAnnotationText: true, el: rotText }), true);
        assert.strictEqual(ui._duplicateSelectedElement(null), null);
        assert.strictEqual(ui._duplicateSelectedElement(pipeHoriz.lineNumber), null);

        // 6D. _applyInspectorEdit (line & instrument & non-numeric size/pressure & tag rename in SVG text)
        const inst = ui.currentData.instruments[0];
        if (inst) {
          const instOld = inst.tag;
          const instNew = `${instOld}-RENAME`;
          ui._applyInspectorEdit(instOld, {
            tag: instNew,
            description: 'Updated transmitter',
            size: 'DN50',
            pressure: '15 barg',
            temperature: '80 C',
            category: 'Instruments'
          });
        }
        ui._applyInspectorEdit(pipeHoriz.lineNumber, {
          tag: `${pipeHoriz.lineNumber}-X`,
          description: 'New line service',
          size: '8'
        });

        // 6E. _wireSvgInteractions: mouseover regex heuristics (valve HV-999, equip P-999), redline click, unknown tag click, text click, BL dblclick
        const fakeValveEl = ui._createSvgEl('g', { id: 'valve-HV-999', 'data-tag': 'HV-999' });
        const fakeEquipEl = ui._createSvgEl('g', { id: 'eq-P-999', 'data-tag': 'P-999' });
        const fakeInstEl = ui._createSvgEl('g', { id: 'inst-XI-999', 'data-tag': 'XI-999' });
        const plainTextEl = ui._createSvgEl('text', { x: '300', y: '300' }, 'GENERAL NOTE');
        const blCustom = ui._createSvgEl('g', {
          class: 'pid-equipment',
          'data-type': 'BATTERY_LIMIT',
          'data-tag': 'BL-CUSTOM'
        });
        ui.svgNode.append(fakeValveEl, fakeEquipEl, fakeInstEl, plainTextEl, blCustom);
        for (const el of [fakeValveEl, fakeEquipEl, fakeInstEl]) {
          ui.svgNode.dispatchEvent({ type: 'mouseover', target: el });
          ui.svgNode.dispatchEvent({ type: 'click', target: el });
        }
        ui.svgNode.dispatchEvent({ type: 'click', target: plainTextEl });
        if (rlEl) ui.svgNode.dispatchEvent({ type: 'click', target: rlEl });
        ui.svgNode.dispatchEvent({ type: 'dblclick', target: blCustom });
        ui.svgNode.dispatchEvent({ type: 'mouseout', target: fakeValveEl });

        // _locateTagInSvg fallbacks: points, path d, getBBox without getScreenCTM, text-only node
        const polyLoc = ui._createSvgEl('polyline', { 'data-tag': 'LOC-POLY', points: '100,100 200,200' });
        const pathLoc = ui._createSvgEl('path', { 'data-tag': 'LOC-PATH', d: 'M 150 150 L 250 250' });
        const bboxLoc = ui._createSvgEl('rect', { 'data-tag': 'LOC-BBOX' });
        bboxLoc.getBBox = () => ({ x: 50, y: 50, width: 40, height: 30 });
        const txtParent = ui._createSvgEl('g', {});
        txtParent.appendChild(ui._createSvgEl('text', { x: '320', y: '240' }, 'LOC-TEXT-HIT'));
        ui.svgNode.append(polyLoc, pathLoc, bboxLoc, txtParent);
        for (const t of ['LOC-POLY', 'LOC-PATH', 'LOC-BBOX', 'LOC-TEXT-HIT']) {
          ui._locateTagInSvg(t);
        }

        // _zoomBy & _applyBoxZoom (tiny box early return + normal box)
        ui._zoomBy(1.2, 600, 400);
        ui._applyBoxZoom(10, 10, 15, 15);
        ui._applyBoxZoom(100, 100, 350, 280);
      } finally {
        ui?.destroy?.();
        global.document = prevDoc;
        global.window = prevWin;
        global.DOMParser = prevDOMParser;
        global.Blob = prevBlob;
        global.URL = prevURL;
      }
    }
  );

  // =========================================================================
  // 7. src/ui/viewport3d.js (togglePerspOrtho, quad pan, physics card, ray click, CAE summary, lens)
  // =========================================================================
  await check(
    'viewport3d: persp/ortho guards, quad pan, physicsCard branches, CAE summary & camera lens signatures',
    async () => {
      const savedKeys = [
        'window',
        'document',
        'THREE',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'ResizeObserver',
        'InteractiveCadToFea',
        'addEventListener',
        'removeEventListener'
      ];
      const saved = {};
      const had = {};
      for (const k of savedKeys) {
        had[k] = Object.hasOwn(global, k);
        saved[k] = global[k];
      }

      try {
        const THREE = require('three');
        const bodyEl = new FakeElement('body');
        const doc = {
          body: bodyEl,
          hidden: false,
          createElement: (tag) => new FakeElement(tag),
          getElementById: (id) => bodyEl.querySelector(`#${id}`),
          querySelector: (sel) => bodyEl.querySelector(sel),
          querySelectorAll: (sel) => bodyEl.querySelectorAll(sel),
          addEventListener: () => {},
          removeEventListener: () => {}
        };
        const canvas = new FakeElement('canvas', 'vp3d-gap34-canvas');
        const host = new FakeElement('div');
        host.className = 'canvas-host';
        host.appendChild(canvas);
        bodyEl.appendChild(host);

        global.window = global;
        global.window.__OMNI_TEST_MODE__ = true;
        global.window.addEventListener = () => {};
        global.window.removeEventListener = () => {};
        global.document = doc;
        global.THREE = THREE;
        global.requestAnimationFrame = () => 1;
        global.cancelAnimationFrame = () => {};
        global.ResizeObserver = class {
          observe() {}
          unobserve() {}
          disconnect() {}
        };

        const { Viewport3D } = require('../src/ui/viewport3d');
        const vp = new Viewport3D('vp3d-gap34-canvas');
        vp.controls = { target: new THREE.Vector3(), update() {} };

        // 7A. getInteractiveCaeSummary empty + applyDeformedResult error paths
        const emptySummary = vp.getInteractiveCaeSummary();
        assert.strictEqual(emptySummary.selectedFaceId, null);
        assert.strictEqual(emptySummary.lastFea, null);
        assert.strictEqual(vp.applyDeformedResult(null).error, 'no-fea-result');
        assert.strictEqual(vp.applyDeformedResult({ success: true }).success, false);

        // 7B. togglePerspOrtho without camera + with clientWidth=0 + roundtrip
        const origCam = vp.camera;
        vp.camera = null;
        assert.strictEqual(vp.togglePerspOrtho(), false);
        vp.camera = origCam;
        canvas.clientWidth = 0;
        canvas.clientHeight = 0;
        assert.strictEqual(vp.togglePerspOrtho(), true);
        assert.strictEqual(vp.togglePerspOrtho(), false);
        canvas.clientWidth = 1200;
        canvas.clientHeight = 800;

        // 7C. panScreen missing camera/canvas + quad view sub-cameras + invalid coords
        vp.camera = null;
        vp.panScreen(10, 10);
        vp.camera = origCam;
        assert.strictEqual(vp._getQuadCameraAt(10, 10), origCam); // not quad view yet
        vp.setQuadView(true);
        assert.strictEqual(vp._getQuadCameraAt(NaN, NaN), vp.camera);
        vp.panScreen(20, -15, vp.topCamera);
        vp.panScreen(10, 5, vp.rightCamera);
        vp.panScreen(-10, 10, vp.frontCamera);
        vp.setQuadView(false);

        // 7D. renderCameraLens3D alternate call signatures
        const grpArg = new THREE.Group();
        const exploded = [];
        vp.renderCameraLens3D(grpArg, exploded, 2.0, 0.1, 85);
        vp.renderCameraLens3D(50, 1.8, 0.1, false, false);
        vp.renderCameraLens3D({ cutaway: false, fStop: 2.8, focalLengthMm: 35, showRays: false });

        // 7E. openPhysicsCard without document, with document (canvasHost fallback), button clicks, FEA solve + applyDeformedResult + close
        const box = new THREE.Mesh(
          new THREE.BoxGeometry(10, 10, 10),
          new THREE.MeshStandardMaterial({ color: 0x3b82f6 })
        );
        box.userData = { isPickableSolid: true, materialName: 'Al-6061' };
        const solidGrp = new THREE.Group();
        solidGrp.add(box);
        vp.currentMesh = solidGrp;
        if (vp.scene) vp.scene.add(solidGrp);

        // Click handlers on canvas
        vp._suppressNextClick = true;
        canvas.dispatchEvent({ type: 'click', clientX: 600, clientY: 400 });
        vp.isMeasuring = true;
        canvas.dispatchEvent({ type: 'click', clientX: 600, clientY: 400 });
        vp.isMeasuring = false;
        vp.interactiveFacePickMode = true;
        canvas.dispatchEvent({ type: 'click', shiftKey: true, clientX: 600, clientY: 400 });

        // Direct pickSolidFaceAt miss & hit
        assert.strictEqual(vp.pickSolidFaceAt(5, 5).error, 'no-hit');
        const facePick = vp.pickSolidFaceAt(0, 0);
        if (facePick.success) {
          const cardState = vp._interactiveState().physicsCard;
          const fixBtn = cardState.element.querySelector('.physics-card-fix');
          const pInput = cardState.element.querySelector('.physics-card-pressure-magnitude');
          const pBtn = cardState.element.querySelector('.physics-card-pressure');
          const solveBtn = cardState.element.querySelector('.physics-card-solve');
          const closeBtn = cardState.element.querySelector('.physics-card-close');
          if (fixBtn) fixBtn.click();
          if (pInput) pInput.value = '-5';
          if (pBtn) pBtn.click();
          if (pInput) pInput.value = '2.5';
          if (pBtn) pBtn.click();
          if (solveBtn) {
            solveBtn.click();
            await new Promise((r) => setTimeout(r, 20));
          }
          const postSummary = vp.getInteractiveCaeSummary();
          assert.ok(postSummary.boundaryConditions.length >= 1);
          if (closeBtn) closeBtn.click();
        }

        // openPhysicsCard when document is temporarily missing
        global.document = undefined;
        assert.strictEqual(
          vp.openPhysicsCard({ faceId: 'F0', solidName: 'Box', normalLocal: [0, 0, 1], area: 100, triangleCount: 2 })
            .error,
          'document-unavailable'
        );
        global.document = doc;

        // openPhysicsCard when solveInteractiveFEA rejects -> exercises catch() handler
        vp.openPhysicsCard({ faceId: 'F0', solidName: 'Box', normalLocal: [0, 0, 1], area: 100, triangleCount: 2 });
        const origSolveFea = vp.solveInteractiveFEA;
        vp.solveInteractiveFEA = () => Promise.reject(new Error('synthetic reject'));
        vp._interactiveState().physicsCard.element.querySelector('.physics-card-solve').click();
        await new Promise((r) => setTimeout(r, 10));
        vp.solveInteractiveFEA = origSolveFea;
        vp.closePhysicsCard();
        vp.clearMesh();
      } finally {
        for (const k of savedKeys) {
          if (had[k]) global[k] = saved[k];
          else delete global[k];
        }
      }
    }
  );

  // =========================================================================
  // 8. src/main/ipc/cad_ipc.js
  // =========================================================================
  await check('cad_ipc: SLVS constraint aliases, resolveSolid variants & runOccBrepOperation errors', () => {
    const { runSolveSlvsConstraints, runOccBrepOperation, occSolidRegistry } = require('../src/main/ipc/cad_ipc');
    const { TopoSolid } = require('../src/core/cad/opencascade_kernel');

    const savedOcc = new Map(occSolidRegistry);
    try {
      // SLVS object points + all constraint types & aliases
      const slvs = runSolveSlvsConstraints({
        points: {
          p1: [0, 0, 0],
          p2: { x: 10, y: 0, z: 0, fixed: true },
          p3: { x: 10, y: 10, z: 0 },
          p4: null
        },
        constraints: [
          null,
          { type: 'coincident_x', p1: 'p1', p2: 'p1b' },
          { type: 'distance', p1: 'p1', p2: 'p2', val: 10 },
          { type: 'concentric', c1: 'p2', c2: 'p2b' },
          { type: 'perpendicular', line1: ['p1', 'p2'], line2: ['p2', 'p3'] },
          { type: 'tangent', line: ['p1', 'p2'], circle: { center: 'p3', radius: 5 } },
          { type: 'angle', line1: ['p1', 'p2'], line2: ['p2', 'p3'], angleRad: Math.PI / 2 }
        ]
      });
      assert.strictEqual(slvs.success, true);
      assert.throws(
        () => runSolveSlvsConstraints({ points: {}, constraints: [{ type: 'unknown_c' }] }),
        /Unsupported constraint/
      );

      // runOccBrepOperation error paths & resolveSolid operand forms
      assert.throws(() => runOccBrepOperation({ operation: 'box', params: {} }), /requires dx/);
      assert.throws(() => runOccBrepOperation({ operation: 'cylinder', params: {} }), /requires radius/);
      assert.throws(() => runOccBrepOperation({ operation: 'sphere', params: {} }), /requires radius/);
      assert.throws(() => runOccBrepOperation({ operation: 'cone', params: {} }), /requires r1/);
      assert.throws(() => runOccBrepOperation({ operation: 'cut', params: {} }), /requires both/);
      assert.throws(() => runOccBrepOperation({ operation: 'fuse', params: {} }), /requires both/);
      assert.throws(() => runOccBrepOperation({ operation: 'common', params: {} }), /requires both/);
      assert.throws(() => runOccBrepOperation({ operation: 'fillet', params: {} }), /requires a solid/);
      assert.throws(() => runOccBrepOperation({ operation: 'chamfer', params: {} }), /requires a solid/);
      assert.throws(() => runOccBrepOperation({ operation: 'verifyEulerPoincare', params: {} }), /requires a solid/);
      assert.throws(() => runOccBrepOperation({ operation: 'shapeFix', params: {} }), /requires a solid/);
      assert.throws(() => runOccBrepOperation({ operation: 'mysteryOp', params: {} }), /Unsupported OCC/);
      assert.throws(
        () => runOccBrepOperation({ operation: 'verifyEulerPoincare', solid: 'MISSING_ID' }),
        /not found in registry/
      );
      assert.throws(
        () => runOccBrepOperation({ operation: 'verifyEulerPoincare', solid: { bad: true } }),
        /Cannot resolve solid/
      );

      const boxRes = runOccBrepOperation({
        operation: 'box',
        params: { width: 8, height: 8, depth: 8, origin: [0, 0, 0] }
      });
      const boxId = boxRes.solid.id;
      assert.strictEqual(runOccBrepOperation({ operation: 'verifyEulerPoincare', solid: { id: boxId } }).success, true);
      assert.strictEqual(
        runOccBrepOperation({ operation: 'verifyEulerPoincare', solid: occSolidRegistry.get(boxId) }).success,
        true
      );
      assert.strictEqual(
        runOccBrepOperation({ operation: 'shapeFix', solid: { type: 'box', width: 4, height: 4, depth: 4 } }).success,
        true
      );
      assert.strictEqual(
        runOccBrepOperation({ operation: 'shapeFix', solid: { type: 'cylinder', r: 3, h: 6 } }).success,
        true
      );
      assert.strictEqual(runOccBrepOperation({ operation: 'shapeFix', solid: { type: 'sphere', r: 4 } }).success, true);
      assert.strictEqual(
        runOccBrepOperation({ operation: 'shapeFix', solid: { type: 'cone', radius1: 4, radius2: 1, h: 5 } }).success,
        true
      );
      const customTopo = new TopoSolid([]);
      assert.strictEqual(
        runOccBrepOperation({ operation: 'shapeFix', solid: { faces: customTopo.faces, shells: 1, genus: 0 } }).success,
        true
      );
      assert.strictEqual(
        runOccBrepOperation({ operation: 'shapeFix', solid: { mesh: { vertices: [], indices: [] }, boundingBox: {} } })
          .success,
        true
      );
    } finally {
      occSolidRegistry.clear();
      for (const [k, v] of savedOcc) occSolidRegistry.set(k, v);
    }
  });

  // =========================================================================
  // 9. src/main/ipc/system_ipc.js
  // =========================================================================
  await check('system_ipc: CAS blobs, pcg/gaussian, lifecycle, out-of-core & hpc routes', async () => {
    const { registerSystemIpc } = require('../src/main/ipc/system_ipc');
    const { shutdownSharedLocalCluster } = require('../src/core/hpc/hpc_engine_adapter');
    const saved = new Map(channelRegistry);
    const handlers = new Map();
    const fakeEvent = {
      sender: { isDestroyed: () => false, mainFrame: { frameTreeNodeId: 66 } },
      senderFrame: {
        frameTreeNodeId: 66,
        url: pathToFileURL(path.join(__dirname, '../src/index.html')).href
      }
    };

    const crypto = require('node:crypto');
    const { StenographerSupervisor } = require('../src/main/stenographer_supervisor');
    const mockBlobs = new Map();
    const fakeProj = {
      archive: {
        manifest: { projectName: 'G34', revision: 1 },
        blobs: mockBlobs,
        listBlobs: () => Array.from(mockBlobs.keys())
      },
      currentFilePath: null,
      addBlob: (buf, mime) => {
        const h = crypto.createHash('sha256').update(buf).digest('hex');
        mockBlobs.set(h, { buf, mimeType: mime });
        return h;
      },
      getBlob: (h) => mockBlobs.get(h)?.buf || null
    };
    const fakeSup = new StenographerSupervisor({});

    try {
      channelRegistry.clear();
      withIpcMain({ handle: (ch, fn) => handlers.set(ch, fn) }, () =>
        registerSystemIpc({ projectService: fakeProj, stenographerSupervisor: fakeSup })
      );
      const call = (ch, payload) => handlers.get(ch)(fakeEvent, payload);

      // CAS blobs: object payloads (string, base64, Buffer, Uint8Array), schema guard, get-blob, list-blobs
      await assert.rejects(() => call('omni:add-blob', 'hello-blob'), /Schema Validation Error/);
      const b1 = await call('omni:add-blob', { content: 'hello-blob', mimeType: 'text/plain' });
      assert.strictEqual(b1.success, true);
      const b2 = await call('omni:add-blob', {
        content: Buffer.from('xyz').toString('base64'),
        encoding: 'base64',
        mimeType: 'text/plain'
      });
      assert.strictEqual(b2.success, true);
      assert.strictEqual((await call('omni:add-blob', { data: Buffer.from([1, 2, 3]) })).success, true);
      assert.strictEqual((await call('omni:add-blob', { data: new Uint8Array([4, 5]) })).success, true);
      assert.strictEqual((await call('omni:get-blob', {})).success, false);
      assert.strictEqual((await call('omni:get-blob', { hash: '0'.repeat(64) })).success, false);
      assert.strictEqual((await call('omni:get-blob', { hash: b1.hash })).success, true);
      assert.strictEqual((await call('omni:list-blobs', {})).success, true);

      // omni:solve-pcg-dense: gaussian, pcg, mismatch, non-finite, singular
      assert.strictEqual(
        (
          await call('omni:solve-pcg-dense', {
            method: 'gaussian',
            A: [
              [2, 0],
              [0, 4]
            ],
            b: [4, 8]
          })
        ).success,
        true
      );
      assert.strictEqual(
        (
          await call('omni:solve-pcg-dense', {
            method: 'pcg',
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
        (await call('omni:solve-pcg-dense', { method: 'gaussian', A: [[1]], b: [1, 2] })).success,
        false
      );
      assert.strictEqual(
        (
          await call('omni:solve-pcg-dense', {
            method: 'gaussian',
            A: [
              [0, 0],
              [0, 0]
            ],
            b: [1, 2]
          })
        ).success,
        false
      );

      // omni:validate-lifecycle & omni:hpc-plan-out-of-core & omni:hpc-execute-local-parallel & omni:hpc-local-dispatch
      await assert.rejects(() => call('omni:validate-lifecycle', null), /Expected object|requires an object/);
      assert.strictEqual((await call('omni:validate-lifecycle', {})).success, false);
      assert.strictEqual(
        (await call('omni:validate-lifecycle', { rootItem: { id: 'R1', status: 'IN_WORK', children: [] } })).success,
        true
      );

      await assert.rejects(() => call('omni:hpc-plan-out-of-core', null), /Expected object|requires an object/);
      assert.strictEqual((await call('omni:hpc-plan-out-of-core', {})).success, false);
      assert.strictEqual(
        (
          await call('omni:hpc-plan-out-of-core', {
            dofCount: 500,
            availableRamBytes: 1e8,
            assumptions: { matrixNonzerosPerDof: 20, factorEntriesPerDof: 80 }
          })
        ).success,
        true
      );

      await assert.rejects(() => call('omni:hpc-execute-local-parallel', null), /Expected object|requires an object/);
      assert.strictEqual((await call('omni:hpc-execute-local-parallel', {})).success, false);

      const hpcDisp = await call('omni:hpc-local-dispatch', { n: 8, timeoutMs: 3000 });
      assert.strictEqual(typeof hpcDisp.success, 'boolean');
    } finally {
      channelRegistry.clear();
      for (const [k, v] of saved) channelRegistry.set(k, v);
      try {
        await Promise.resolve(shutdownSharedLocalCluster?.());
      } catch (_) {}
    }
  });

  // =========================================================================
  // 10. src/core/cad/step_translator.js
  // =========================================================================
  await check('step_translator: parseSTEP all entity types, cylindrical faces, assembly & PMI', () => {
    const { StepTranslator } = require('../src/core/cad/step_translator');
    const { BRepPrimitives } = require('../src/core/cad/brep_topology');

    assert.throws(() => StepTranslator.parseSTEP(''), /non-empty string/);
    assert.deepStrictEqual(StepTranslator.parseSTEP('ISO-10303-21;HEADER;ENDSEC;').entities, {});

    const richStep = [
      'ISO-10303-21;',
      "HEADER;FILE_DESCRIPTION(('D'),'2;1');FILE_NAME('f.stp','','','','','','');FILE_SCHEMA(('AP214'));ENDSEC;",
      'DATA;',
      "#1=CARTESIAN_POINT('',(0.,0.,0.));",
      "#2=CARTESIAN_POINT('',(1.,0.,0.));",
      "#3=CARTESIAN_POINT('',(0.,1.,0.));",
      "#4=CARTESIAN_POINT('',(1.,1.,0.));",
      "#5=DIRECTION('',(0.,0.,1.));",
      "#6=ADVANCED_FACE('',(),#1,.T.);",
      "#7=MANIFOLD_SOLID_BREP('S1',#6);",
      "#8=PRODUCT('P1','P1','',(#1));",
      "#9=PRODUCT_DEFINITION('d','',#8,#1);",
      "#10=PRODUCT_DEFINITION_SHAPE('','',#9);",
      '#11=SHAPE_DEFINITION_REPRESENTATION(#10,#12);',
      "#12=SHAPE_REPRESENTATION('sr',(#7),#1);",
      "#13=NEXT_ASSEMBLY_USAGE_OCCURRENCE(#9,#9,'RD1','Inst1','Desc1');",
      "#14=ITEM_DEFINED_TRANSFORMATION('','',#15,#7);",
      "#15=CARTESIAN_TRANSFORMATION_3D('','','',#5,#5,#1,1.);",
      "#16=DRAUGHTING_MODEL('',(#1),#1);",
      "#17=LAYER_ASSIGNMENT('L1',(#7));",
      "#18=COLOUR_RGB('red',1.,0.,0.);",
      "#19=B_SPLINE_SURFACE_WITH_KNOTS('s1',1,1,((#1,#3),(#2,#4)),.PLANAR.,.F.,.F.,.F.,(0.,0.,1.,1.),(0.,0.,1.,1.),.UNSPECIFIED.);",
      "#20=RATIONAL_B_SPLINE_SURFACE('s2',1,1,((#1,#3),(#2,#4)),.CYLINDRICAL.,.F.,.F.,.F.,(0.,0.,1.,1.),(0.,0.,1.,1.),.UNSPECIFIED.,((1.,1.),(1.,1.)));",
      "#21=B_SPLINE_CURVE_WITH_KNOTS('c1',1,(#1,#2),.UNSPECIFIED.,.F.,.F.,(0.,0.,1.,1.),.UNSPECIFIED.);",
      "#22=RATIONAL_B_SPLINE_CURVE_WITH_KNOTS('c2',1,(#1,#2),.UNSPECIFIED.,.F.,.F.,(0.,0.,1.,1.),.UNSPECIFIED.,(1.,1.));",
      "#23=PCURVE('',#19,#21);",
      "#24=SURFACE_CURVE('',#21,(#23),.PCURVE_S1.);",
      "#25=FACE_BOUND('',#27,.T.);",
      "#26=FACE_OUTER_BOUND('',#27,.T.);",
      "#27=EDGE_LOOP('',(#21));",
      "#28=DATUM('A','Primary',#6);",
      "#29=GEOMETRIC_TOLERANCE('FLATNESS',0.05,(#28),(#6));",
      "#30=TOLERANCED_SIZE('DIA',10.0,(#6));",
      'ENDSEC;',
      'END-ISO-10303-21;'
    ].join('\n');
    const parsed = StepTranslator.parseSTEP(richStep);
    assert.strictEqual(parsed.summary.rationalBSplineSurfacesCount, 1);
    assert.strictEqual(parsed.summary.rationalBSplineCurvesCount, 1);
    assert.strictEqual(parsed.summary.datumsCount, 1);
    assert.strictEqual(parsed.summary.geometricTolerancesCount, 1);
    assert.strictEqual(parsed.summary.tolerancedSizesCount, 1);

    // Cylinder classification + assembly children + PMI
    const cyl = BRepPrimitives.createCylinder(10, 20, 12);
    cyl.id = 'CYL1';
    cyl.datums = [
      { id: 'D1', label: 'A', entityId: 'CYL1' },
      { id: 'D2', label: 'B', entityId: 'MISSING' }
    ];
    cyl.geometricTolerances = [
      { type: 'CYLINDRICITY', value: 0.02, entityId: 'CYL1', datumRefs: ['D1'], nominalSize: 20 },
      { type: 'FLATNESS', value: 0.01, entityId: 'MISSING' }
    ];
    const cylClass = StepTranslator._classifyCylindricalFaces(cyl);
    assert.ok(cylClass.groups.length === 4);
    assert.strictEqual(
      StepTranslator._emitPlanarNurbsSurface([], () => '#1', null, 0),
      null
    );
    assert.deepStrictEqual(
      StepTranslator._emitCylinderPatches({ aStart: 1, aEnd: 0 }, () => '#1', { aStart: 1, aEnd: 0 }, 0),
      []
    );
    assert.strictEqual(StepTranslator._emitPmi([], () => '#1', null).datums, 0);

    const asmStep = StepTranslator.exportAssemblySTEP({
      solids: [{ id: 'S1', name: 'CylPart', solid: cyl, layer: 'MECH', color: [0.2, 0.4, 0.8] }],
      assembly: {
        nodes: [
          { id: 'ROOT', name: 'RootAsm', solidId: 'S1', children: ['N1'], transforms: { origin: [0, 0, 0] } },
          { id: 'N1', name: 'Child1', solidId: 'S1' }
        ]
      }
    });
    assert.ok(asmStep.includes('NEXT_ASSEMBLY_USAGE_OCCURRENCE'));
    assert.ok(asmStep.includes('ITEM_DEFINED_TRANSFORMATION'));
  });

  // =========================================================================
  // 11. src/core/cae/fvm_navier_stokes_3d.js & pid_engine exported helpers
  // =========================================================================
  await check('fvm_navier_stokes_3d & pid_engine: wall relax branches, thomasSolve & pid helpers', () => {
    const { FVMNavierStokes3D } = require('../src/core/cae/fvm_navier_stokes_3d');
    const fvm3d = new FVMNavierStokes3D({ localTimeStepping: true, steadyImplicitWallRelax: true });
    fvm3d.createBoxDomain(3, 3, 2, 0.2, 0.05, 0.02);
    fvm3d._relaxWallNormalColumns(); // hits nx*ny !== cells.length early return

    const fvmNoTwoLayer = new FVMNavierStokes3D({
      localTimeStepping: true,
      steadyImplicitWallRelax: true,
      steadyImplicitWallRelaxOmega: 0.5,
      steadyImplicitWallRelaxMaxCorrection: 0,
      twoLayerAllYPlus: false,
      wallDragRampLength: 0.05
    });
    fvmNoTwoLayer.createBoxDomain(4, 3, 1, 0.2, 0.05, 0.02);
    fvmNoTwoLayer.step(20, 1, 'ausm');
    fvmNoTwoLayer.steadyImplicitWallRelaxOmega = 0;
    fvmNoTwoLayer._relaxWallNormalColumns();

    assert.strictEqual(fvmNoTwoLayer._thomasSolve([], [], [], [], [], 0), true);
    assert.strictEqual(fvmNoTwoLayer._thomasSolve([0], [0], [0], [1], new Float64Array(1), 1), false);
    assert.strictEqual(fvmNoTwoLayer._thomasSolve([0, 1], [1, 1], [1, 0], [1, 1], new Float64Array(2), 2), false);

    // pid_engine exported helpers
    assert.ok(PIDEngine.equipmentSvg({ tag: 'EQ-1', type: 'pump' }).includes('<g'));
    assert.ok(PIDEngine.valveSvg({ tag: 'V-1', type: 'gate', x: 10, y: 10, actuator: 'motor' }).includes('<g'));
    assert.ok(PIDEngine.valveSvg({}).includes('<g'));
    assert.ok(PIDEngine.inferMaterialSpec('CS', '150'));
    assert.ok(PIDEngine.inferChemicalFromService('Cryogenic LNG', 'L-1', '150'));
  });

  // =========================================================================
  // 12. src/core/aerospace/nasa_rocket_propulsion.js
  // =========================================================================
  await check('nasa_rocket_propulsion: shock expansion edges, cone stall, nozzle, ascent & cooling/pump errors', () => {
    const { NasaRocketPropulsion, solveNozzleExitMach } = require('../src/core/aerospace/nasa_rocket_propulsion');
    const rocket = new NasaRocketPropulsion();

    // _doubleWedgeShockExpansion: alpha === delta (upperTurn ~ 0), subsonic downstream, referenceAreaM2 default
    const zeroUpperTurn = rocket.runAerospaceCFD({
      machNumber: 2.5,
      angleOfAttackDeg: 5,
      wedgeHalfAngleDeg: 5,
      chordM: 1.2
    });
    assert.strictEqual(zeroUpperTurn.success, true);
    assert.strictEqual(zeroUpperTurn.referenceAreaM2, 1.2);

    // Downstream M2 <= 1.0001 branch on aft surfaces
    const nearSonic = rocket._doubleWedgeShockExpansion(1.12, 1.4, 0.0, (2 * Math.PI) / 180, 1.0, 101325, 50000);
    assert.ok(nearSonic.surfacePressuresPa || nearSonic.success === false);

    // Cone attached & detached shock
    const coneOk = rocket.runAerospaceCFD({
      geometry: 'cone',
      machNumber: 2.2,
      coneAngleDeg: 10,
      angleOfAttackDeg: 2,
      chordM: 1.0
    });
    assert.strictEqual(coneOk.success, true);
    const coneDetached = rocket._conicalFlowShockExpansion(0.9, 1.4, 0, 0.2, 1.0, 101325, 50000);
    assert.strictEqual(coneDetached.success, false);

    // solveNozzleExitMach & compileRocketNozzle
    assert.strictEqual(solveNozzleExitMach(1.0, 1.4), 1.0);
    assert.throws(() => solveNozzleExitMach(0.5, 1.4), RangeError);
    assert.strictEqual(rocket.compileRocketNozzle('bad').success, false);
    assert.strictEqual(
      rocket.compileRocketNozzle({
        chamberPressureBar: 40,
        expansionRatio: 8,
        throatDiameterM: 0.1,
        ambientPressurePa: -1,
        chamberTempK: -5
      }).success,
      false
    );
    const nozArea = rocket.compileRocketNozzle({
      chamberPressureBar: 40,
      expansionRatio: 10,
      throatAreaM2: 0.01,
      molarMassKgMol: 0.024,
      ambientPressurePa: 0
    });
    assert.strictEqual(nozArea.success, true);
    assert.strictEqual(
      rocket.compileRocketNozzle({
        chamberPressureBar: 40,
        expansionRatio: 1e200,
        throatRadiusM: 0.05
      }).success,
      false
    );

    // simulateAscentTrajectory validation & trajectory failure branches
    assert.strictEqual(rocket.simulateAscentTrajectory('bad').success, false);
    const baseAscent = {
      liftOffMassKg: 50000,
      stage1PropellantMassKg: 35000,
      stage1EngineCount: 1,
      thrustPerEngineSL_kN: 700,
      Isp_sl: 280,
      Isp_vac: 310,
      rocketDiameterM: 2.0,
      burnTimeS: 60,
      timeStepS: 5,
      inputSourceDescription: 'test',
      dragCoefficientByMach: [
        { machNumber: 0, dragCoefficient: 0.3 },
        { machNumber: 10, dragCoefficient: 0.3 }
      ],
      pitchAngleByAltitude: [
        { altitudeM: 0, pitchAngleDeg: 90 },
        { altitudeM: 100000, pitchAngleDeg: 45 }
      ]
    };
    assert.strictEqual(rocket.simulateAscentTrajectory({ ...baseAscent, stage1EngineCount: 1.5 }).success, false);
    assert.strictEqual(
      rocket.simulateAscentTrajectory({ ...baseAscent, stage1PropellantMassKg: 60000 }).success,
      false
    );
    assert.strictEqual(rocket.simulateAscentTrajectory({ ...baseAscent, Isp_vac: 200 }).success, false);
    assert.strictEqual(rocket.simulateAscentTrajectory({ ...baseAscent, burnTimeS: 500 }).success, false);
    assert.strictEqual(
      rocket.simulateAscentTrajectory({
        ...baseAscent,
        dragCoefficientByMach: [
          { machNumber: 0, dragCoefficient: 0.3 },
          { machNumber: 0.01, dragCoefficient: 0.3 }
        ]
      }).success,
      false
    );
    assert.strictEqual(
      rocket.simulateAscentTrajectory({
        ...baseAscent,
        pitchAngleByAltitude: [
          { altitudeM: 0, pitchAngleDeg: 90 },
          { altitudeM: 1, pitchAngleDeg: 90 }
        ]
      }).success,
      false
    );
    // Low thrust falls below ground on step 1 -> altitude < 0
    assert.strictEqual(
      rocket.simulateAscentTrajectory({
        ...baseAscent,
        thrustPerEngineSL_kN: 10,
        burnTimeS: 10,
        timeStepS: 1
      }).success,
      false
    );

    // calculateBartzRegenerativeCooling & calculateTurbopumpSystem invalid branches
    assert.strictEqual(
      rocket.calculateBartzRegenerativeCooling(
        {
          success: true,
          throatDiameterM: -1,
          thermo: { chamberPressurePa: -1, characteristicVelocityM_s: -1, chamberTemperatureK: -1, gamma: 1.0 }
        },
        {}
      ).success,
      false
    );
    const enginePerf = rocket.calculateEnginePerformance({
      propellantType: 'LOX_LH2',
      chamberPressureBar: 70,
      ofRatio: 6,
      throatDiameterM: 0.15,
      expansionRatio: 12,
      ambientPressureBar: 1.0
    });
    assert.strictEqual(enginePerf.success, true);
    const baseCoolant = {
      gasViscosityPaS: 8e-5,
      gasSpecificHeatJKgK: 2500,
      gasPrandtl: 0.75,
      bartzCorrectionFactor: 0.85,
      recoveryFactor: 0.9,
      throatRadiusOfCurvatureM: 0.08,
      coolantChannelCount: 60,
      channelWidthM: 0.004,
      channelHeightM: 0.005,
      wallThicknessM: 0.001,
      coolantInletTempK: 30,
      coolantMassFlowKgS: 12,
      coolantDensityKgM3: 70,
      coolantViscosityPaS: 1.3e-5,
      coolantSpecificHeatJKgK: 10000,
      coolantPrandtl: 1.1,
      coolantThermalConductivityWmK: 0.1,
      linerThermalConductivityWmK: 320,
      effectiveHeatTransferAreaM2: 0.5,
      coolantChannelLengthM: 0.8,
      inputSourceDescription: 'test coolant'
    };
    assert.strictEqual(
      rocket.calculateBartzRegenerativeCooling(enginePerf, {
        ...baseCoolant,
        bartzCorrectionFactor: 1.5,
        recoveryFactor: 1.5
      }).success,
      false
    );
    assert.strictEqual(
      rocket.calculateBartzRegenerativeCooling(enginePerf, { ...baseCoolant, coolantMassFlowKgS: 1e-4 }).success,
      false
    );
    assert.strictEqual(
      rocket.calculateTurbopumpSystem(
        { success: true, thermo: { chamberPressurePa: -1 }, massFlowOxKgS: 0, massFlowFuelKgS: -1 },
        { success: true, coolantPressureDropPa: 1e5 },
        {
          fuelDensityKgM3: 70,
          oxidizerDensityKgM3: 1140,
          fuelPumpEfficiency: 1.5,
          oxidizerPumpEfficiency: 1.5,
          injectorPressureDropPa: 1e6,
          oxidizerAdditionalPressureDropPa: 5e5,
          fuelPumpSpeedRPM: 20000,
          oxidizerPumpSpeedRPM: 10000,
          fuelImpellerTipSpeedM_s: 300,
          oxidizerImpellerTipSpeedM_s: 150,
          turbineEfficiency: 1.5,
          oxidizerTankPressurePa: 1e5,
          oxidizerVaporPressurePa: 2e5,
          oxidizerNpshRequiredM: 5,
          inputSourceDescription: ''
        }
      ).success,
      false
    );
  });

  // =========================================================================
  // 13. src/core/eda/spice_engine.js & src/core/eda/eda_engine_adapter.js
  // =========================================================================
  await check('spice_engine & eda_engine_adapter: waveforms, floating MOSFETs, all execute routes', async () => {
    const { SpiceEngine } = require('../src/core/eda/spice_engine');
    const { EDAEngineAdapter } = require('../src/core/eda/eda_engine_adapter');
    const { JobRequest } = require('../src/core/contracts/JobRequest');
    const { OmniError } = require('../src/core/contracts/OmniError');

    // SpiceEngine addDiode forms & waveforms
    const sp = new SpiceEngine();
    sp.addDiode('D_OBJ', 'n1', 'n2', { Is: 2e-14, n: 1.2 });
    sp.addDiode('D_DEF', 'n2', '0', 0, 0);
    assert.strictEqual(
      sp._getVoltageAtTime({ dcValue: 5, waveform: { type: 'STEP', delay: 1e-3, v1: 1, v2: 4 } }, 0),
      1
    );
    assert.strictEqual(sp._getVoltageAtTime({ dcValue: 5, waveform: { type: 'STEP', delay: 1e-3 } }, 2e-3), 5);
    assert.strictEqual(sp._getVoltageAtTime({ dcValue: 5, waveform: { type: 'STEP' } }, 0), 5);
    assert.strictEqual(sp._getVoltageAtTime({ dcValue: 2, waveform: { type: 'SINE' } }, 0), 0);
    assert.strictEqual(sp._getVoltageAtTime({ dcValue: 3, waveform: { type: 'PULSE' } }, 1e-4), 3);
    assert.strictEqual(sp._getVoltageAtTime({ dcValue: 3, waveform: { type: 'PULSE', v1: -1 } }, 7e-4), -1);
    assert.strictEqual(sp._getVoltageAtTime({ dcValue: 3, waveform: { type: 'PULSE' } }, 7e-4), 0);
    assert.strictEqual(sp._getVoltageAtTime({ dcValue: 7, waveform: { type: 'OTHER' } }, 0), 7);

    // Floating source MOSFET in Saturation & Linear regions + CurrentSource + Inductor
    const mosSat = new SpiceEngine();
    mosSat.addVoltageSource('Vdd', 'dd', '0', 5.0);
    mosSat.addVoltageSource('Vg', 'g', '0', 3.5);
    mosSat.addResistor('Rd', 'dd', 'd', 500);
    mosSat.addResistor('Rs', 's', '0', 100);
    mosSat.addInductor('L1', 'd', 'd2', 1e-3, 0);
    mosSat.addResistor('Rload', 'd2', '0', 2000);
    mosSat.addCurrentSource('Ibias', 'dd', 's', 1e-4);
    mosSat.addDiode('D1', 'g', 's', 1e-14, 1.0);
    mosSat.addMOSFET('M1', 'd', 'g', 's', 'NMOS', 0.7, 2e-3, 0.02);
    assert.strictEqual(mosSat.solveDCOperatingPoint(100, 1e-6).converged, true);

    const mosLin = new SpiceEngine();
    mosLin.addVoltageSource('Vdd', 'dd', '0', 0.4);
    mosLin.addVoltageSource('Vg', 'g', '0', 4.0);
    mosLin.addResistor('Rd', 'dd', 'd', 100);
    mosLin.addResistor('Rs', 's', '0', 50);
    mosLin.addMOSFET('M1', 'd', 'g', 's', 'NMOS', 0.7, 5e-3, 0.01);
    assert.strictEqual(mosLin.solveDCOperatingPoint(100, 1e-6).converged, true);

    // Singular MNA error & stubs
    const spSing = new SpiceEngine();
    spSing.addResistor('R1', 'a', 'b', 100);
    assert.throws(() => spSing.solveDCOperatingPoint(), /Singular MNA matrix/);
    assert.strictEqual(SpiceEngine.createRocketIgnitionControllerCircuit().success, false);
    assert.strictEqual(SpiceEngine.simulateDualAugmentedSparkIgniter().success, false);

    // EDAEngineAdapter: floating nonlinear transient (all idx >= 0 / idS >= 0 / Cgs=0 / is&n explicit)
    const adapter = new EDAEngineAdapter();
    assert.ok(adapter.describeCapabilities().supportedOperations.includes('simulate_spice_dc'));

    const nlFloat = await adapter.execute(
      new JobRequest({
        domain: 'eda',
        operation: 'simulate_spice_transient',
        parameters: {
          tStop: 3e-5,
          dt: 1e-5,
          components: [
            { type: 'V', id: 'V1', nPlus: '1', nMinus: 'ref', dcValue: 5.0 },
            { type: 'R', id: 'Rref', n1: 'ref', n2: '0', value: 10 },
            { type: 'R', id: 'Rd', n1: '1', n2: '2', value: 500 },
            { type: 'R', id: 'Rs', n1: 's', n2: '0', value: 100 },
            { type: 'L', id: 'L1', n1: '2', n2: '3', value: 1e-3, i0: 0 },
            { type: 'R', id: 'R3', n1: '3', n2: '0', value: 1000 },
            { type: 'D', id: 'D1', anode: '1', cathode: 's', is: 1e-14, n: 1.1 },
            { type: 'M', id: 'M1', drain: '2', gate: '1', source: 's', vth: 0.7, kp: 2e-3, Cgs: 2e-12, Cgd: 1e-12 },
            { type: 'M', id: 'M2', drain: '3', gate: 's', source: '0', vth: 2.0, Cgs: 0, Cgd: 0 }
          ]
        }
      })
    );
    assert.strictEqual(nlFloat.status, 'COMPLETED');

    // simulate_spice_dc with all component types
    const dcRes = await adapter.execute(
      new JobRequest({
        domain: 'eda',
        operation: 'simulate_spice_dc',
        parameters: {
          components: [
            { type: 'V', id: 'V1', nPlus: '1', nMinus: '0', dcValue: 5 },
            { type: 'R', id: 'R1', n1: '1', n2: '2', value: 1000 },
            { type: 'C', id: 'C1', n1: '2', n2: '0', value: 1e-9 },
            { type: 'L', id: 'L1', n1: '2', n2: '3', value: 1e-6 },
            { type: 'R', id: 'R2', n1: '3', n2: '0', value: 1000 },
            { type: 'I', id: 'I1', nFrom: '1', nTo: '3', current: 1e-4 },
            { type: 'D', id: 'D1', anode: '2', cathode: '0', is: 1e-14 },
            { type: 'M', id: 'M1', drain: '2', gate: '1', source: '0', kp: 1e-3, vth: 0.7 }
          ]
        }
      })
    );
    assert.strictEqual(dcRes.status, 'COMPLETED');

    // Other execute operations + quantity extractors + OASIS + SPEF + crosstalk + DRC box + synth + PnR + STA
    const staRes = await adapter.execute(
      new JobRequest({
        domain: 'eda',
        operation: 'static_timing_analysis',
        parameters: {
          clockPeriodPs: 500,
          stages: [{ cellName: 'INV', delayPs: 600, loadCapacitanceFf: 10, driveResistanceOhm: 100, wireLengthUm: 50 }]
        }
      })
    );
    assert.strictEqual(staRes.status, 'COMPLETED');
    assert.strictEqual(
      (
        await adapter.execute(
          new JobRequest({
            domain: 'eda',
            operation: 'extract_wire_parasitics',
            parameters: { wireLengthUm: 100, widthUm: 0.2, thicknessUm: 0.3, heightUm: 0.2 }
          })
        )
      ).status,
      'COMPLETED'
    );
    assert.strictEqual(
      (
        await adapter.execute(
          new JobRequest({
            domain: 'eda',
            operation: 'run_drc',
            parameters: {
              mode: 'box',
              shapes: [{ id: 'B1', layer: 'M1', x: 0, y: 0, w: 10, h: 10 }],
              rules: { minWidth: 1, minSpacing: 1 }
            }
          })
        )
      ).status,
      'COMPLETED'
    );
    assert.strictEqual(
      (
        await adapter.execute(
          new JobRequest({
            domain: 'eda',
            operation: 'synthesize_logic',
            parameters: { verilogSource: 'module top(input a, input b, output y); assign y = a & b; endmodule' }
          })
        )
      ).status,
      'COMPLETED'
    );
    const pnrRes = await adapter.execute(
      new JobRequest({
        domain: 'eda',
        operation: 'place_and_route',
        parameters: {
          coreWidth: 100,
          coreHeight: 100,
          cells: [
            { id: 'c1', width: 5, height: 10 },
            { id: 'c2', width: 5, height: 10 }
          ],
          nets: [{ name: 'n1', pins: ['c1', 'c2'] }]
        }
      })
    );
    assert.strictEqual(pnrRes.status, 'COMPLETED');
    const oasisRes = await adapter.execute(
      new JobRequest({
        domain: 'eda',
        operation: 'serialize_oasis',
        parameters: {
          layout: {
            cells: [
              {
                name: 'TOP',
                polygons: [
                  {
                    layer: 1,
                    points: [
                      [0, 0],
                      [10, 0],
                      [10, 10]
                    ]
                  }
                ]
              }
            ]
          }
        }
      })
    );
    assert.strictEqual(oasisRes.status, 'COMPLETED');
    assert.strictEqual(
      (
        await adapter.execute(
          new JobRequest({
            domain: 'eda',
            operation: 'deserialize_oasis',
            parameters: { bytes: oasisRes.outputData.bytes }
          })
        )
      ).status,
      'COMPLETED'
    );
    assert.strictEqual(
      (
        await adapter.execute(
          new JobRequest({
            domain: 'eda',
            operation: 'evaluate_oasis_compression',
            parameters: {
              layout: {
                cells: [
                  {
                    name: 'TOP',
                    polygons: [
                      {
                        layer: 1,
                        points: [
                          [0, 0],
                          [10, 0],
                          [10, 10]
                        ]
                      }
                    ]
                  }
                ]
              }
            }
          })
        )
      ).status,
      'COMPLETED'
    );
    const spefText =
      '*SPEF "IEEE 1481-1998"\n*DESIGN "t"\n*T_UNIT 1 PS\n*C_UNIT 1 FF\n*R_UNIT 1 OHM\n*D_NET n1 10\n*CONN\n*I u1:a I\n*END\n';
    assert.strictEqual(
      (await adapter.execute(new JobRequest({ domain: 'eda', operation: 'parse_spef', parameters: { spefText } })))
        .status,
      'COMPLETED'
    );
    assert.strictEqual(
      (
        await adapter.execute(
          new JobRequest({
            domain: 'eda',
            operation: 'extract_spef',
            parameters: {
              designName: 't',
              techPdk: {
                name: 'p',
                provenance: { source: 's', license: 'MIT' },
                layers: { M1: { sheetResOhmSq: 0.1, capAreaFfUm2: 0.05, capFringeFfUm: 0.02, viaResOhm: 1.0 } }
              },
              nets: [
                {
                  name: 'n1',
                  pins: [{ name: 'u1:a', direction: 'input', isPort: false }],
                  crossCouplings: [],
                  segments: [
                    { layer: 'M1', lengthUm: 20, widthUm: 0.2, fromNode: 'u1:a', toNode: 'n1:1', hasVia: false }
                  ]
                }
              ]
            }
          })
        )
      ).status,
      'COMPLETED'
    );
    assert.strictEqual(
      (
        await adapter.execute(
          new JobRequest({
            domain: 'eda',
            operation: 'evaluate_crosstalk',
            parameters: {
              aggressorVoltageSwingV: 1.0,
              aggressorTransitionTimePs: 40,
              couplingCapacitanceFf: 8,
              victimGroundCapacitanceFf: 15,
              victimDriverResistanceOhms: 100,
              noiseMarginThresholdV: 0.2
            }
          })
        )
      ).status,
      'COMPLETED'
    );
    const emRes = await adapter.execute(
      new JobRequest({
        domain: 'eda',
        operation: 'calculate_electromigration',
        parameters: {
          currentDensity: 1e5,
          tempC: 100,
          model: {
            preExponentialCoefficient: 1e12,
            activationEnergyEV: 0.7,
            currentDensityExponent: 2,
            boltzmannEVPerK: 8.617333e-5,
            provenance: 'Black 1969 test'
          }
        }
      })
    );
    assert.strictEqual(emRes.status, 'COMPLETED');

    await assert.rejects(
      () =>
        adapter.execute(
          new JobRequest({
            domain: 'eda',
            operation: 'simulate_spice_dc',
            parameters: { components: [{ type: 'X', id: 'x1' }] }
          })
        ),
      OmniError
    );
    await assert.rejects(
      () => adapter.execute(new JobRequest({ domain: 'eda', operation: 'unknown_eda_op', parameters: {} })),
      OmniError
    );
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      () =>
        adapter.execute(
          new JobRequest({ domain: 'eda', operation: 'static_timing_analysis', parameters: {} }),
          () => {},
          ac.signal
        ),
      OmniError
    );
  });

  // =========================================================================
  // 14. src/core/optics/iso10110_tolerance_evaluator.js
  // =========================================================================
  await check('iso10110_tolerance_evaluator: zernike sag/grad, planar/spherical ray clipping & OPD guards', () => {
    const iso = require('../src/core/optics/iso10110_tolerance_evaluator');
    const { zernikeSagValue, zernikeSagGradient } = (() => {
      // Exercised via traceRayThroughZernikeSurface & perturbSurfaceWithZernikeSag
      return {};
    })();
    void zernikeSagValue;
    void zernikeSagGradient;

    // Planar surface trace branches (terminated, parallel N=0, behind t0<0, aperture clip, Zernike surface standard indexing)
    const surfFlat = {
      id: 'FLAT',
      radius: 0,
      zVertex: 10,
      clearRadius: 5,
      nIncident: 1,
      nTransmitted: 1.5,
      conic: 0,
      asphericCoeffs: [0, 0, 0, 0],
      zernikeSagCoeffs: [0, 1e-4, 1e-4, 1e-4, 1e-4, 1e-4, ...new Array(31).fill(0)],
      zernikeRho0: 5,
      zernikeIndexing: 'standard'
    };
    assert.strictEqual(iso.traceRayThroughZernikeSurface({ isTerminated: true }, surfFlat).isTerminated, true);
    assert.strictEqual(
      iso.traceRayThroughZernikeSurface({ x: 0, y: 0, z: 0, L: 1, M: 0, N: 0, opl: 0, isTerminated: false }, surfFlat)
        .isTerminated,
      true
    );
    assert.strictEqual(
      iso.traceRayThroughZernikeSurface({ x: 0, y: 0, z: 20, L: 0, M: 0, N: 1, opl: 0, isTerminated: false }, surfFlat)
        .isTerminated,
      true
    );
    assert.strictEqual(
      iso.traceRayThroughZernikeSurface({ x: 10, y: 0, z: 0, L: 0, M: 0, N: 1, opl: 0, isTerminated: false }, surfFlat)
        .isTerminated,
      true
    );
    // On-axis ray hits r < 1e-7 branch in zernikeSagGradient
    const onAxisHit = iso.traceRayThroughZernikeSurface(
      { x: 0, y: 0, z: 0, L: 0, M: 0, N: 1, opl: 0, isTerminated: false },
      surfFlat
    );
    assert.strictEqual(onAxisHit.isTerminated, false);
    // Off-axis ray hits general r >= 1e-7 with m>0, m<0, m===0 modes
    const offAxisHit = iso.traceRayThroughZernikeSurface(
      { x: 1, y: 1, z: 0, L: 0, M: 0, N: 1, opl: 0, isTerminated: false },
      surfFlat
    );
    assert.strictEqual(offAxisHit.isTerminated, false);

    // Spherical surface (radius < 0, disc < 0 miss, behind t0 <= 1e-9)
    const surfNeg = {
      id: 'NEG',
      radius: -20,
      zVertex: 10,
      clearRadius: 5,
      nIncident: 1.5,
      nTransmitted: 1.0,
      conic: 0,
      asphericCoeffs: [0, 0, 0, 0]
    };
    assert.strictEqual(
      iso.traceRayThroughZernikeSurface({ x: 0, y: 0, z: 0, L: 0, M: 0, N: 1, opl: 0, isTerminated: false }, surfNeg)
        .isTerminated,
      false
    );
    assert.strictEqual(
      iso.traceRayThroughZernikeSurface({ x: 0, y: 0, z: 20, L: 0, M: 0, N: 1, opl: 0, isTerminated: false }, surfNeg)
        .isTerminated,
      true
    );

    // opdToReferenceSphere errors & default imageIndex
    assert.throws(() => iso.opdToReferenceSphere([], 0, { focusZ: NaN, centerZ: 0 }), TypeError);
    assert.throws(
      () => iso.opdToReferenceSphere([{ isTerminated: true }], 0, { focusZ: 50, centerZ: 10 }),
      /did not reach/
    );
    assert.throws(
      () =>
        iso.opdToReferenceSphere([{ x: 100, y: 0, z: 10, L: 0, M: 0, N: 1, opl: 0 }], 0, { focusZ: 20, centerZ: 10 }),
      /not intersected/
    );
    assert.throws(
      () =>
        iso.opdToReferenceSphere([{ x: 0, y: 0, z: 100, L: 0, M: 0, N: 1, opl: 0 }], 0, { focusZ: 20, centerZ: 10 }),
      /behind ray/
    );
    assert.ok(
      Array.isArray(
        iso.opdToReferenceSphere([{ x: 0, y: 0, z: 10, L: 0, M: 0, N: 1, opl: 5 }], 5, { focusZ: 50, centerZ: 10 })
      )
    );
    assert.ok(
      iso.evaluateIso10110SurfaceForm({ callout: '3/0.200(5)', radialPoints: 5, angularPoints: 8, targetStrehl: 1.0 })
        .measured.deltaRmsWfeUm >= 0
    );
    assert.ok(iso.evaluateIso10110SurfaceForm().measured.deltaStrehl > 0);
  });

  // =========================================================================
  // 15. src/core/cad/edge_blender.js
  // =========================================================================
  await check('edge_blender: serialized hydration, plain objects, error guards, fillet, chamfer, blendEdges', () => {
    const { EdgeBlender } = require('../src/core/cad/edge_blender');
    const { BRepPrimitives } = require('../src/core/cad/brep_topology');

    // Serialized plain object cube with explicit vertex IDs and edges
    const cubeJson = {
      name: 'SerCube',
      id: 'CUBE_SER',
      vertices: [
        { id: 0, point: [0, 0, 0] },
        { id: 1, point: { x: 10, y: 0, z: 0 } },
        { id: 2, point: [10, 10, 0] },
        { id: 3, point: [0, 10, 0] },
        { id: 4, point: [0, 0, 10] },
        { id: 5, point: [10, 0, 10] },
        { id: 6, point: [10, 10, 10] },
        { id: 7, point: [0, 10, 10] }
      ],
      faces: [
        { id: 'f0', vertices: [0, 1, 2, 3], material: { name: 'alu' } },
        { id: 'f1', vertices: [4, 5, 6, 7], normal: [0, 0, 1] },
        { id: 'f2', vertices: [0, 1, 5, 4] },
        { id: 'f3', vertices: [1, 2, 6, 5] },
        { id: 'f4', vertices: [2, 3, 7, 6] },
        { id: 'f5', vertices: [3, 0, 4, 7] }
      ],
      edges: [{ id: 'E_TEST', start: 0, end: 1 }]
    };
    const filletRes = EdgeBlender.applyFillet(cubeJson, 'E_TEST', 1.0, { subdivisions: 4 });
    assert.ok(filletRes.filletSurfaceArea >= 0);

    // Hydrate without edges & apply chamfer with asymmetric distance2
    const serNoEdges = { ...cubeJson, edges: undefined };
    const serHydrated = EdgeBlender._hydrateSolid(serNoEdges);
    const chamRes = EdgeBlender.applyChamfer(serHydrated, serHydrated.edges[0].id, 1.0, 0.8);
    assert.ok(chamRes.solid || chamRes);

    // blendEdges with array of indices
    const box = BRepPrimitives.createBox(10, 10, 10);
    const blended = EdgeBlender.blendEdges(box, [0], 0.5, { subdivisions: 3 });
    assert.ok(blended.faces.length >= 6);

    // Sequential blend retargeting (FIP-33 follow-up): targets resolve against
    // the original edge list, disjoint edges blend to a valid manifold, and
    // edges sharing an already-blended corner are skipped with a typed report
    // instead of emitting T-junction boundary edges.
    const seqDisjoint = EdgeBlender.blendEdges(BRepPrimitives.createBox(10, 10, 10), [0, 4], 0.5, {
      subdivisions: 3
    });
    assert.strictEqual(seqDisjoint.blendBatch.requested, 2);
    assert.strictEqual(seqDisjoint.blendBatch.blended, 2);
    assert.strictEqual(seqDisjoint.blendBatch.skippedSharedCorner, 0);
    assert.strictEqual(seqDisjoint.blendBatch.manifoldAudit.isValid, true);
    assert.strictEqual(seqDisjoint.blendBatch.manifoldAudit.boundaryEdgeCount, 0);

    const seqSharedCorner = EdgeBlender.blendEdges(BRepPrimitives.createBox(10, 10, 10), [0, 1], 0.5, {
      subdivisions: 3
    });
    assert.strictEqual(seqSharedCorner.blendBatch.blended, 1);
    assert.strictEqual(seqSharedCorner.blendBatch.skippedSharedCorner, 1);
    assert.strictEqual(seqSharedCorner.blendBatch.outcomes[0].status, 'blended');
    assert.strictEqual(seqSharedCorner.blendBatch.outcomes[1].status, 'skipped-shared-corner');
    assert.ok(
      seqSharedCorner.blendBatch.outcomes[1].reason.includes('corner blends are not implemented'),
      'skip reason must be explicit'
    );
    assert.strictEqual(seqSharedCorner.blendBatch.manifoldAudit.isValid, true);
    assert.strictEqual(seqSharedCorner.blendBatch.manifoldAudit.boundaryEdgeCount, 0);

    const seqDuplicate = EdgeBlender.blendEdges(BRepPrimitives.createBox(10, 10, 10), [0, 0], 0.5, {
      subdivisions: 3
    });
    assert.strictEqual(seqDuplicate.blendBatch.blended, 1);
    assert.strictEqual(seqDuplicate.blendBatch.skippedSharedCorner, 1);
    assert.strictEqual(seqDuplicate.blendBatch.manifoldAudit.isValid, true);

    const seqMissing = EdgeBlender.blendEdges(BRepPrimitives.createBox(10, 10, 10), [0, 999], 0.5, {
      subdivisions: 3
    });
    assert.strictEqual(seqMissing.blendBatch.blended, 1);
    assert.strictEqual(seqMissing.blendBatch.outcomes[1].status, 'missing');
    assert.strictEqual(seqMissing.blendBatch.manifoldAudit.isValid, true);
    assert.throws(() => EdgeBlender.blendEdges(null, [0], 0.5), TypeError);

    // Serialized solids with point-form edge endpoints (a shape _hydrateSolid
    // supports) must blend without crashing on corner tracking — regression:
    // the batch loop used point.clone() on raw array/plain-object endpoints.
    const serPointEdges = {
      name: 'SerPlainObj',
      vertices: [
        { id: 0, point: [0, 0, 0] },
        { id: 1, point: { x: 10, y: 0, z: 0 } },
        { id: 2, point: [10, 10, 0] },
        { id: 3, point: [0, 10, 0] },
        { id: 4, point: [0, 0, 10] },
        { id: 5, point: [10, 0, 10] },
        { id: 6, point: [10, 10, 10] },
        { id: 7, point: [0, 10, 10] }
      ],
      faces: [
        { vertices: [0, 1, 2, 3] },
        { vertices: [4, 5, 6, 7] },
        { vertices: [0, 1, 5, 4] },
        { vertices: [1, 2, 6, 5] },
        { vertices: [2, 3, 7, 6] },
        { vertices: [3, 0, 4, 7] }
      ],
      edges: [{ start: { point: { x: 0, y: 0, z: 0 } }, end: { point: { x: 10, y: 0, z: 0 } } }]
    };
    const serBlend = EdgeBlender.blendEdges(serPointEdges, [0], 1.0, { subdivisions: 3 });
    assert.strictEqual(serBlend.blendBatch.blended, 1);
    assert.strictEqual(serBlend.blendBatch.skippedSharedCorner, 0);
    assert.strictEqual(serBlend.blendBatch.manifoldAudit.isValid, true);

    // Error guards in _hydrateSolid / applyFillet / applyChamfer / _faceCentroid
    assert.throws(() => EdgeBlender._hydrateSolid(null), TypeError);
    assert.throws(() => EdgeBlender._hydrateSolid({ vertices: [], faces: [] }), TypeError);
    assert.throws(() => EdgeBlender._hydrateSolid({ vertices: [null], faces: [{ vertices: [0, 0, 0] }] }), TypeError);
    assert.throws(
      () =>
        EdgeBlender._hydrateSolid({
          vertices: [
            { id: 'a', point: [0, 0, 0] },
            { id: 'a', point: [1, 0, 0] }
          ],
          faces: [{ vertices: ['a', 'a', 'a'] }]
        }),
      TypeError
    );
    assert.throws(
      () =>
        EdgeBlender._hydrateSolid({
          vertices: [{ id: 'a', point: [0, 0, 0] }],
          faces: [{ vertices: ['missing', 'a', 'a'] }]
        }),
      TypeError
    );
    assert.throws(
      () => EdgeBlender._hydrateSolid({ vertices: [{ point: [0, 0, 0] }], faces: [{ vertices: [] }] }),
      TypeError
    );
    assert.throws(
      () =>
        EdgeBlender._hydrateSolid({
          vertices: [{ point: [0, 0, 0] }],
          faces: [
            {
              vertices: [
                [0, 0, 0],
                [1, 0, 0],
                [0, 1, 0]
              ]
            }
          ],
          edges: 'bad'
        }),
      TypeError
    );
    assert.throws(() => EdgeBlender.applyFillet(box, 'MISSING', 1), /not found/);
    assert.throws(() => EdgeBlender.applyFillet(box, box.edges[0].id, 0), /strictly positive/);
    assert.throws(() => EdgeBlender.applyChamfer(box, box.edges[0].id, 0), /must be positive/);
    assert.throws(() => EdgeBlender.applyChamfer(box, 'MISSING', 1), /not found/);
    assert.strictEqual(EdgeBlender._faceCentroid(null).length(), 0);
  });

  // =========================================================================
  // 16. src/core/eda/drc_engine.js & src/core/eda/camera_board_pdn_routing.js
  // =========================================================================
  await check('drc_engine & camera_board_pdn_routing: polygon guards, intersections & thermal defaults', () => {
    const { DRCEngine } = require('../src/core/eda/drc_engine');
    const { CameraBoardPdnRouting } = require('../src/core/eda/camera_board_pdn_routing');

    assert.strictEqual(DRCEngine.runPolygonDRC([], { minWidth: 1, minSpacing: 1 }).success, false);
    assert.strictEqual(
      DRCEngine.runPolygonDRC([{ id: 'P1', layer: 'M1', x: 0, y: 0, w: 5, h: 5 }], null).success,
      false
    );
    assert.strictEqual(
      DRCEngine.runPolygonDRC([{ id: 'P1', layer: 'M1', x: 0, y: 0, w: 5, h: 5 }], { minWidth: 0, minSpacing: 1 })
        .success,
      false
    );
    assert.strictEqual(
      DRCEngine.runPolygonDRC([{ id: 'P1', layer: 'M1', x: 0, y: 0, w: 5, h: 5 }], {
        minWidth: 1,
        minSpacing: 1,
        allowNegativeCoordinates: 'nope'
      }).success,
      false
    );
    assert.strictEqual(
      DRCEngine.runPolygonDRC([{ id: 'P1', layer: 'M1', x: -1, y: 0, w: 5, h: 5 }], {
        minWidth: 1,
        minSpacing: 1,
        allowNegativeCoordinates: false
      }).success,
      false
    );
    assert.strictEqual(
      DRCEngine.runPolygonDRC(
        [
          {
            id: 'P_DUP_CLOSE',
            layer: 'M1',
            vertices: [
              { x: 0, y: 0 },
              { x: 5, y: 0 },
              { x: 0, y: 0 }
            ]
          }
        ],
        { minWidth: 1, minSpacing: 1 }
      ).success,
      false
    );
    // Valid runPolygonDRC with object minWidth & minNotch, spacingByLayer, intersecting/adjacent corners
    const okPoly = DRCEngine.runPolygonDRC(
      [
        {
          id: 'P1',
          layer: 'M1',
          vertices: [
            { x: 0, y: 0 },
            { x: 10, y: 0 },
            { x: 10, y: 10 },
            { x: 0, y: 10 },
            { x: 0, y: 0 }
          ]
        },
        { id: 'P2', layer: 'M2', x: 20, y: 0, w: 10, h: 10 }
      ],
      { minWidth: { M1: 2 }, minSpacing: 1, minNotch: { M1: 1 }, spacingByLayer: { M1: 2 } }
    );
    assert.strictEqual(okPoly.success, true);

    const board = new CameraBoardPdnRouting();
    const tbDef = board.thermalBudget();
    assert.ok(tbDef.junctionTempC > 45);
    assert.ok(board.thermalBudget({ ambientC: 25, diePowerW: 0.2, viaCount: 20 }).junctionTempC > 25);
  });

  // =========================================================================
  // 17. src/core/security/pkcs11_smartcard.js
  // =========================================================================
  await check(
    'pkcs11_smartcard: native probe errors, emulator PIN lock, CKM numbers & C_SignInit/C_Verify branches',
    () => {
      const fs = require('node:fs');
      const os = require('node:os');
      const {
        PKCS11HardwareToken,
        SoftwareTokenEmulator,
        CKR,
        CKU,
        CKM
      } = require('../src/core/security/pkcs11_smartcard');

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-p11-'));
      const fakeNode = path.join(tmpDir, 'bad_bridge.node');
      try {
        fs.writeFileSync(fakeNode, 'not-a-native-addon');
        assert.strictEqual(
          new PKCS11HardwareToken({ driverPath: path.join(tmpDir, 'missing.node') }).driverUnavailableCode,
          'DRIVER_PATH_MISSING'
        );
        assert.strictEqual(
          new PKCS11HardwareToken({ driverPath: __filename }).driverUnavailableCode,
          'DRIVER_NOT_NODE_BRIDGE'
        );
        assert.strictEqual(new PKCS11HardwareToken({ driverPath: fakeNode }).driverUnavailableCode, 'DLOPEN_FAILED');
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }

      const emu = new SoftwareTokenEmulator({ maxPinAttempts: 2 });
      assert.strictEqual(emu.C_GetSlotList().rv, CKR.CKR_CRYPTOKI_NOT_INITIALIZED);
      assert.strictEqual(emu.C_GetTokenInfo(0).rv, CKR.CKR_CRYPTOKI_NOT_INITIALIZED);
      assert.strictEqual(emu.C_OpenSession(0).rv, CKR.CKR_CRYPTOKI_NOT_INITIALIZED);
      assert.strictEqual(emu.C_Login(1, CKU.CKU_USER, 'omnieng-dev-pin'), CKR.CKR_CRYPTOKI_NOT_INITIALIZED);

      assert.strictEqual(emu.C_Initialize(), CKR.CKR_OK);
      assert.strictEqual(emu.C_Initialize(), CKR.CKR_CRYPTOKI_ALREADY_INITIALIZED);
      assert.strictEqual(emu.C_GetTokenInfo(9).rv, CKR.CKR_SLOT_ID_INVALID);
      assert.strictEqual(emu.C_OpenSession(9).rv, CKR.CKR_SLOT_ID_INVALID);

      const { hSession } = emu.C_OpenSession(0);
      assert.strictEqual(emu.C_SignInit(hSession, 'ECDSA-SHA384'), CKR.CKR_USER_NOT_LOGGED_IN);
      assert.strictEqual(emu.C_SignInit(9999, 'ECDSA-SHA384'), CKR.CKR_SESSION_HANDLE_INVALID);
      assert.strictEqual(emu.C_Login(hSession, CKU.CKU_USER, 'omnieng-dev-pin'), CKR.CKR_OK);

      // Valid CKM numeric constant & unknown CKM/mechanism & missing keyId & RSA mismatch
      assert.strictEqual(emu.C_SignInit(hSession, 999999), CKR.CKR_FUNCTION_NOT_SUPPORTED);
      assert.strictEqual(emu.C_SignInit(hSession, {}), CKR.CKR_FUNCTION_NOT_SUPPORTED);
      assert.strictEqual(emu.C_SignInit(hSession, 'ecdsa-sha384'), CKR.CKR_OK);
      assert.strictEqual(emu.C_SignInit(hSession, CKM.CKM_ECDSA_SHA384), CKR.CKR_OK);
      assert.strictEqual(emu.C_SignInit(hSession, CKM.CKM_ECDSA_SHA384, 'NO_SUCH_KEY'), CKR.CKR_KEY_HANDLE_INVALID);
      assert.strictEqual(emu.C_SignInit(hSession, CKM.CKM_SHA384_RSA_PKCS), CKR.CKR_FUNCTION_NOT_SUPPORTED);

      // RSA keypair generation & signBytes with keyId
      const rsaKey = emu.generateKeyPair({ algorithm: 'RSA4096-SHA384', keyId: 'RSA_TEST' });
      const sigRsa = emu.signBytes(Buffer.from('hello-rsa'), { mechanism: 'RSA-SHA384', keyId: rsaKey.keyId });
      assert.strictEqual(sigRsa.success, true);
      assert.strictEqual(emu.C_Verify(rsaKey.keyId, 'hello-rsa', sigRsa.signatureHex).valid, true);
      assert.strictEqual(emu.C_Verify('MISSING', 'a', '00').rv, CKR.CKR_KEY_HANDLE_INVALID);
      assert.strictEqual(emu.C_Verify(rsaKey.keyId, 'tampered', 'not-valid-hex-sig').valid, false);
      assert.ok(emu.signEngineeringArtifact({ doc: 1 }).hsmSignature);

      // Wrong PIN twice -> PIN_LOCKED + zeroized -> signBytes/signEngineeringArtifact fail
      assert.strictEqual(emu.C_Login(hSession, CKU.CKU_USER, 'wrong'), CKR.CKR_PIN_INCORRECT);
      assert.strictEqual(emu.C_Login(hSession, CKU.CKU_USER, 'wrong'), CKR.CKR_PIN_LOCKED);
      assert.strictEqual(emu.signBytes(Buffer.from('x')).success, false);
      assert.throws(() => emu.signEngineeringArtifact({ doc: 2 }), /login failed/);
      assert.strictEqual(emu.C_CloseSession(9999), CKR.CKR_SESSION_HANDLE_INVALID);
      assert.strictEqual(emu.C_Logout(9999), CKR.CKR_SESSION_HANDLE_INVALID);
    }
  );

  // =========================================================================
  // 18. src/core/plant/process_flowsheet_solver.js & dippr_expanded_catalog.js
  // =========================================================================
  await check('process_flowsheet_solver & dippr_expanded_catalog: splitter, DIPPR flash, fallbacks', () => {
    const { ProcessFlowsheetSolver, ProcessStream } = require('../src/core/plant/process_flowsheet_solver');
    const { DipprExpandedCatalog } = require('../src/core/plant/dippr_expanded_catalog');

    // DIPPR catalog fallbacks using isolated instance (does not mutate singleton)
    const cat = new DipprExpandedCatalog();
    cat._registerSpecies({
      id: 'SYN_MOD',
      name: 'Syn-Mod',
      cas: '999-99-9',
      Tc: 500,
      Pc: 4e6,
      omega: 0.25,
      mw: 50,
      dippr107_cp0: [30, 10, 0, 5, 0],
      dippr106_dhvap: [4e4, 0.38, 0, 0, 0.01]
    });
    cat._registerSpecies({ id: 'SYN_MIN', Tc: 500, Pc: 4e6, omega: 0.25, mw: 50, Tb: 350 });
    assert.strictEqual(cat.getSpecies(null), null);
    assert.strictEqual(cat.getSpecies({ id: 'SYN_MOD' }).cas, '999-99-9');
    assert.strictEqual(cat.getSpecies({ id: 'UNREGISTERED', custom: true }).custom, true);
    assert.strictEqual(cat.getSpecies('999-99-9').id, 'SYN_MOD');
    assert.strictEqual(cat.getSpecies('syn mod').id, 'SYN_MOD');
    assert.strictEqual(cat.getSpecies('syn_mod').id, 'SYN_MOD');
    assert.strictEqual(cat.getSpecies('NONE'), null);
    const props = cat.resolveProperties('SYN_MIN');
    assert.ok(props.evalVaporPressure(350) > 0);
    assert.ok(props.evalVaporPressure(600) === 4e6);
    assert.ok(props.evalLiquidDensity(350) > 0);
    assert.ok(props.evalIdealGasCp(350) > 0);
    assert.ok(props.evalIdealGasEnthalpy(400) > 0);
    assert.ok(props.evalLiquidViscosity(350) > 0);
    assert.ok(props.evalHeatOfVaporization(350) > 0);
    assert.strictEqual(cat.evalHeatOfVaporization('SYN_MOD', 600), 0);
    assert.ok(cat.evalHeatOfVaporization('SYN_MOD', 350) > 0);
    assert.ok(cat.evalIdealGasEnthalpy('SYN_MOD', 400) > 0);
    assert.ok(cat.evalIdealGasCp('SYN_MOD', 400) === 30);

    // Flowsheet SPLITTER with enthalpy propagation + DIPPR non-PR flash
    const f = new ProcessFlowsheetSolver();
    f.addStream(
      new ProcessStream('IN', {
        temperatureC: 85,
        pressureKPa: 101.325,
        molarFlowKmolH: 100,
        vaporFraction: 0,
        composition: { benzene: 0.5, toluene: 0.5 },
        enthalpyKjKmol: 15000
      })
    );
    f.addStream(
      new ProcessStream('OUT1', {
        temperatureC: 85,
        pressureKPa: 101.325,
        molarFlowKmolH: 50,
        vaporFraction: 0,
        composition: { benzene: 0.5, toluene: 0.5 }
      })
    );
    f.addStream(
      new ProcessStream('OUT2', {
        temperatureC: 85,
        pressureKPa: 101.325,
        molarFlowKmolH: 50,
        vaporFraction: 0,
        composition: { benzene: 0.5, toluene: 0.5 }
      })
    );
    f.addStream(
      new ProcessStream('V_OUT', {
        temperatureC: 92,
        pressureKPa: 101.325,
        molarFlowKmolH: 25,
        vaporFraction: 1,
        composition: { benzene: 0.5, toluene: 0.5 }
      })
    );
    f.addStream(
      new ProcessStream('L_OUT', {
        temperatureC: 92,
        pressureKPa: 101.325,
        molarFlowKmolH: 25,
        vaporFraction: 0,
        composition: { benzene: 0.5, toluene: 0.5 }
      })
    );
    f.addSplitter('SPL', 'IN', 'OUT1', 'OUT2', { splitRatio: 0.5 });
    f.addFlashDrum('FL', 'OUT1', 'V_OUT', 'L_OUT', { temperatureC: 92, pressureKPa: 101.325, useDippr: true });
    assert.strictEqual(f.solve(5, 1e-4).success, true);
  });

  // =========================================================================
  // 19. src/core/plant/lng/lng_plant_engine.js & extra DIPPR branches
  // =========================================================================
  await check('lng_plant_engine & dippr_expanded_catalog: helper builders, Rackett/viscosity & error paths', () => {
    const { LngPlantEngine } = require('../src/core/plant/lng/lng_plant_engine');
    const { DipprExpandedCatalog } = require('../src/core/plant/dippr_expanded_catalog');
    const lng = new LngPlantEngine();

    const lDef = lng._line('L-1', 'A', 'B');
    assert.strictEqual(lDef.sizeIn, 4);
    assert.strictEqual(lDef.vaporFraction, 0.0);
    const lGas = lng._line('L-2', 'A', 'B', 12, 'Flare Gas', 'SS', '300', 'NONE', 20, -100, 50, 9);
    assert.strictEqual(lGas.vaporFraction, 1.0);
    assert.strictEqual(lGas.sizeIn, 12);

    const eqCont = lng._eq('E-1', 'pump', 'Booster', undefined, [], [], [], {
      toDwg: 'D2',
      fromDwg: 'D1',
      toUnit: 'U2',
      fromUnit: 'U1',
      streamNumber: 'S1'
    });
    assert.strictEqual(eqCont.isBoundary, true);
    assert.strictEqual(eqCont.toDwg, 'D2');
    assert.strictEqual(lng._eq('BL-1', 'battery_limit', 'BL', { left: [['N1', 10]] }).isBoundary, true);

    assert.strictEqual(lng._valve('V1', null, 'FG-1001-8-300').sizeIn, 8);
    assert.strictEqual(lng._valve('V2', 'bsv', 'NOMATCH').sizeIn, 2);
    assert.strictEqual(lng._valve('V3', 'needle', 'NOMATCH').sizeIn, 2);
    assert.strictEqual(lng._valve('V4', 'gate', 'FG-1001-6-150', 'd', 'pneumatic-fo', 0, null, 0, 0.4).state, 'FO');
    assert.strictEqual(lng._valve('V5', 'control', 'NOMATCH', 'd', 'pneumatic-fc').state, 'FC');
    assert.strictEqual(lng._valve('V-DRN-1', 'manual', 'NOMATCH').state, 'NC');
    assert.strictEqual(lng._valve('V-ISO-1', 'ball', 'NOMATCH').state, 'LO');
    assert.strictEqual(lng._valve('V-CHK-1', 'check', 'NOMATCH').state, 'NO');
    assert.strictEqual(lng._valve('PSV-1', 'psv', 'NOMATCH').setPressureBarg, 75.0);
    assert.strictEqual(lng._valve('PSV-2', 'psv', 'NOMATCH', '', null, 42.5).setPressureBarg, 42.5);

    assert.strictEqual(lng._inst('PT101', null, 'E-1').location, 'field');
    assert.strictEqual(lng._inst('TIC-101', 'TIC', 'E-1', 'Temp').location, 'dcs');
    assert.strictEqual(lng._inst('ABC', 'FC', 'E-1').location, 'dcs');

    const cat = new DipprExpandedCatalog();
    cat._registerSpecies({ id: 'SYN_BARE', Tc: 500, Pc: 4e6 });
    cat._registerSpecies({ id: 'SYN_NO_OMEGA', Tc: 500, Pc: 4e6, mw: 40 });
    cat._registerSpecies({
      id: 'SYN_RACK',
      name: 'syn-rack',
      Tc: 500,
      Pc: 4e6,
      mw: 44,
      Vc: 0.2,
      dippr105_rackett: [1, 0.25, 500, 0.28],
      dippr102_viscosity: [-10, 500, 0, 0, 0]
    });
    cat._registerSpecies({ id: 'SYN_NOVC', Tc: 500, Pc: 4e6, dippr105_rackett: [1, 0.25, 500, 0.28] });
    cat._registerSpecies({ id: 'SYN_NOTC', Pc: 2e6 });

    assert.strictEqual(cat.getSpecies('syn rack').id, 'SYN_RACK');
    assert.ok(cat.resolveProperties('SYN_BARE').molecularWeightGPerMol === 18.015);
    assert.throws(() => cat.resolveProperties('MISSING_SPECIES'), /not found/);
    assert.throws(() => cat.evalVaporPressure('MISSING', 300), /not found/);
    assert.throws(() => cat.evalVaporPressure('SYN_BARE', -1), TypeError);
    assert.throws(() => cat.evalVaporPressure('SYN_NOTC', 300), /Insufficient data/);
    assert.ok(cat.evalLiquidDensity('SYN_RACK', 350) > 0);
    assert.ok(cat.evalLiquidDensity('SYN_RACK', 600) > 0);
    assert.ok(cat.evalLiquidDensity('SYN_NOVC', 600) > 0);
    assert.ok(cat.evalLiquidDensity('SYN_NO_OMEGA', 350) > 0);
    assert.throws(() => cat.evalLiquidDensity('MISSING', 300), /not found/);
    assert.throws(() => cat.evalLiquidDensity('SYN_BARE', 0), TypeError);
    assert.throws(() => cat.evalLiquidDensity('SYN_BARE', 300), /Insufficient data/);
    assert.ok(cat.evalLiquidViscosity('SYN_RACK', 350) > 0);
    assert.throws(() => cat.evalLiquidViscosity('MISSING', 300), /not found/);
    assert.throws(() => cat.evalLiquidViscosity('SYN_BARE', -5), TypeError);
    assert.throws(() => cat.evalLiquidViscosity('SYN_BARE', 300), /Insufficient data/);
    assert.throws(() => cat.evalHeatOfVaporization('MISSING', 300), /not found/);
    assert.throws(() => cat.evalHeatOfVaporization('SYN_BARE', 0), TypeError);
    assert.ok(cat.evalHeatOfVaporization('SYN_NOTC', 350) > 0);
  });

  // =========================================================================
  // 20. src/core/robotics/robotics_engine_adapter.js & drc_engine intersections
  // =========================================================================
  await check(
    'robotics_engine_adapter & drc_engine: validation, POE/URDF guards, FK residuals & self-intersection',
    async () => {
      const { RoboticsEngineAdapter } = require('../src/core/robotics/robotics_engine_adapter');
      const { DRCEngine } = require('../src/core/eda/drc_engine');
      const { JobRequest } = require('../src/core/contracts/JobRequest');
      const { OmniError } = require('../src/core/contracts/OmniError');
      const ad = new RoboticsEngineAdapter();

      assert.throws(() => ad.validate(null), OmniError);
      assert.throws(
        () => ad.validate(new JobRequest({ domain: 'eda', operation: 'forward_kinematics', parameters: {} })),
        OmniError
      );
      assert.throws(
        () => ad.validate(new JobRequest({ domain: 'robotics', operation: 'bad_op', parameters: {} })),
        OmniError
      );

      const expectBad = async (op, params) => {
        await assert.rejects(() => ad.execute({ domain: 'robotics', operation: op, parameters: params }), OmniError);
      };

      const bigDh = Array.from({ length: 33 }, () => ({ a: 0, alpha: 0, d: 0 }));
      await expectBad('forward_kinematics', { dhTable: [], q: [] });
      await expectBad('forward_kinematics', { dhTable: bigDh, q: new Array(33).fill(0) });
      await expectBad('forward_kinematics', { dhTable: [null], q: [0] });
      await expectBad('forward_kinematics', { dhTable: [{ a: NaN }], q: [0] });
      await expectBad('forward_kinematics', {
        poeConfig: { screwAxes: new Array(33).fill([0, 0, 1, 0, 0, 0]), homeTransform: [[1, 0, 0, 0]] },
        q: new Array(33).fill(0)
      });
      await expectBad('forward_kinematics', { preset: 'NO_SUCH_ROBOT', q: [0] });
      await expectBad('forward_kinematics', { urdf: '', q: [0] });
      await expectBad('forward_kinematics', { urdf: '<link/>', q: [0] });
      await expectBad('forward_kinematics', { urdf: '<robot><joint type="screw"/></robot>', q: [0] });
      await expectBad('forward_kinematics', { urdf: '<robot><link name="b"/></robot>', q: [] });
      await expectBad('forward_kinematics', { urdf: { joints: [{ type: 'planar_bogus' }] }, q: [0] });
      await expectBad('forward_kinematics', { urdf: 12345, q: [0] });

      const validPoe = {
        screwAxes: [[0, 0, 1, 0, 0, 0]],
        homeTransform: [
          [1, 0, 0, 1],
          [0, 1, 0, 0],
          [0, 0, 1, 0],
          [0, 0, 0, 1]
        ]
      };
      await expectBad('inverse_kinematics', { poeConfig: validPoe, targetPosition: [1, 0, 0] });
      await expectBad('inverse_kinematics', { preset: 'PUMA_560' });
      await expectBad('inverse_kinematics', { preset: 'PUMA_560', targetPose: [1, 2] });
      await expectBad('inverse_kinematics', { preset: 'PUMA_560', targetPose: { position: [1, 2] } });
      await expectBad('inverse_dynamics', { poeConfig: validPoe, q: [0], qd: [0], qdd: [0] });
      await expectBad('inverse_dynamics', {
        preset: 'PUMA_560',
        q: new Array(6).fill(0),
        qd: new Array(6).fill(0),
        qdd: new Array(6).fill(0),
        linkDynamics: [{ mass: -1 }, ...Array(5).fill({ mass: 1 })]
      });
      await expectBad('trajectory_plan', { qStart: [0, 0], qEnd: [1, 1], duration: 1, numSteps: 1 });
      await expectBad('collision_check', { poeConfig: validPoe, qStart: [0], qEnd: [0], obstacles: [] });
      await expectBad('collision_check', {
        preset: 'PUMA_560',
        qStart: new Array(6).fill(0),
        qEnd: new Array(6).fill(0),
        obstacles: [],
        step: 1e-10
      });

      // Valid FK with qd, 4x4 matrix targetPose, and { position, rotationMatrix } targetPose + trajectory_plan
      const fkMat = await ad.execute(
        new JobRequest({
          domain: 'robotics',
          operation: 'forward_kinematics',
          parameters: {
            preset: 'PUMA_560',
            q: new Array(6).fill(0),
            qd: [0.1, 0, 0, 0, 0, 0],
            targetPose: [
              [1, 0, 0, 0.5],
              [0, 1, 0, 0],
              [0, 0, 1, 0.5],
              [0, 0, 0, 1]
            ]
          }
        })
      );
      assert.strictEqual(fkMat.status, 'COMPLETED');
      const fkRot = await ad.execute(
        new JobRequest({
          domain: 'robotics',
          operation: 'forward_kinematics',
          parameters: {
            preset: 'PUMA_560',
            q: new Array(6).fill(0.1),
            targetPose: {
              position: [0.3, 0.2, 0.4],
              rotationMatrix: [
                [1, 0, 0],
                [0, 1, 0],
                [0, 0, 1]
              ]
            }
          }
        })
      );
      assert.strictEqual(fkRot.status, 'COMPLETED');
      const traj = await ad.execute(
        new JobRequest({
          domain: 'robotics',
          operation: 'trajectory_plan',
          parameters: {
            qStart: [0, 0],
            qEnd: [1, 1],
            v0: [0, 0],
            vf: [0, 0],
            a0: [0, 0],
            af: [0, 0],
            duration: 1.0,
            numSteps: 10
          }
        })
      );
      assert.strictEqual(traj.status, 'COMPLETED');

      // DRCEngine self-intersecting bowtie & endpoint-touching polygon
      assert.strictEqual(
        DRCEngine.runPolygonDRC(
          [
            {
              id: 'BOW',
              layer: 'M1',
              vertices: [
                { x: 0, y: 0 },
                { x: 10, y: 10 },
                { x: 10, y: 0 },
                { x: 0, y: 10 }
              ]
            }
          ],
          { minWidth: 1, minSpacing: 1 }
        ).success,
        false
      );
      assert.strictEqual(
        DRCEngine.runPolygonDRC(
          [
            {
              id: 'TOUCH',
              layer: 'M1',
              vertices: [
                { x: 0, y: 0 },
                { x: 10, y: 0 },
                { x: 10, y: 10 },
                { x: 5, y: 0 },
                { x: 0, y: 10 }
              ]
            }
          ],
          { minWidth: 1, minSpacing: 1 }
        ).success,
        false
      );
    }
  );

  console.log(`\n  Branch-gap batch 34: ${passed}/${total} passed, ${failed} failed\n`);
  return { total, passed, failed };
}

module.exports = { runBranchGap34CoverageTests };

if (require.main === module) {
  runBranchGap34CoverageTests().then(
    (stats) => {
      if (stats.failed > 0) process.exitCode = 1;
    },
    (err) => {
      console.error(err);
      process.exitCode = 1;
    }
  );
}
