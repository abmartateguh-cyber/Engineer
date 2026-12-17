'use strict';

/**
 * OmniEng branch-gap coverage suite (batch 33 — Plant & P&ID Domain).
 *
 * Exercises uncovered V8 branch-target blocks across:
 *   1. src/core/plant/naphtali_sandholm_mesh.js
 *   2. src/core/plant/process_flowsheet_solver.js
 *   3. src/core/plant/lng/lng_ccpp_33mw_engine.js
 *   4. src/main/ipc/plant_ipc.js
 *   5. src/core/plant/pid_engine.js
 *   6. src/ui/pid_studio_ui.js
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL, URL: RealURL } = require('node:url');

const { NaphtaliSandholmColumnSolver } = require('../src/core/plant/naphtali_sandholm_mesh');
const { ProcessFlowsheetSolver, ProcessStream } = require('../src/core/plant/process_flowsheet_solver');
const { LngCcpp33MwEngine } = require('../src/core/plant/lng/lng_ccpp_33mw_engine');
const { PIDEngine } = require('../src/core/plant/pid_engine');
const { PIDStudioUI } = require('../src/ui/pid_studio_ui');
const { withIpcMain, channelRegistry } = require('../src/main/ipc/define_handler');
const { registerPlantIpc } = require('../src/main/ipc/plant_ipc');

// ---------------------------------------------------------------------------
// Deterministic FakeDOM + FakeSVG harness for PIDStudioUI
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
      this.classList._syncFrom(v);
    } else if (k === 'id') {
      this.id = String(v);
    }
  }
  getAttribute(k) {
    return this.attributes.has(k) ? this.attributes.get(k) : null;
  }
  hasAttribute(k) {
    return this.attributes.has(k);
  }
  removeAttribute(k) {
    this.attributes.delete(k);
    if (k === 'class') {
      this.className = '';
      this.classList._set.clear();
    } else if (k === 'id') {
      this.id = '';
    }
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
    const ev =
      event && typeof event === 'object'
        ? { target: this, preventDefault: () => {}, stopPropagation: () => {}, ...event }
        : { type: String(event), target: this, preventDefault: () => {}, stopPropagation: () => {} };
    const list = this.listeners.get(ev.type) || [];
    for (const fn of list) fn(ev);
  }
  click() {
    this.dispatchEvent({ type: 'click', target: this });
  }
  scrollIntoView() {}
  getBoundingClientRect() {
    return {
      left: 100,
      top: 50,
      right: 140,
      bottom: 80,
      width: this.clientWidth || 1200,
      height: this.clientHeight || 800
    };
  }
  closest(selector) {
    const groups = splitTopLevelCommas(String(selector));
    let cur = this;
    while (cur) {
      for (const g of groups) {
        if (matchesSimple(cur, g.trim())) return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }
  querySelector(selector) {
    const queue = [...this.children];
    while (queue.length > 0) {
      const cur = queue.shift();
      if (matchesSelector(cur, selector)) return cur;
      if (cur.children) queue.push(...cur.children);
    }
    return null;
  }
  querySelectorAll(selector) {
    const matches = [];
    const queue = [...this.children];
    while (queue.length > 0) {
      const cur = queue.shift();
      if (matchesSelector(cur, selector)) matches.push(cur);
      if (cur.children) queue.push(...cur.children);
    }
    return matches;
  }
}

function parseSvgXml(xml) {
  const svg = new FakeElement('svg');
  svg.nodeName = 'svg';
  svg.setAttribute('viewBox', '0 0 1189 841');
  svg.viewBox = { baseVal: { x: 0, y: 0, width: 1189, height: 841 } };
  if (!xml || typeof xml !== 'string') return svg;
  if (xml.includes('<not-svg')) {
    const bad = new FakeElement('div');
    const pe = new FakeElement('parsererror');
    pe.textContent = 'Invalid XML root';
    bad.appendChild(pe);
    return bad;
  }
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
      if (txt && stack.length > 1) stack[stack.length - 1].textContent = txt;
      continue;
    }
    const fullTag = match[0];
    if (fullTag.startsWith('</')) {
      if (stack.length > 1) stack.pop();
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
      el.setAttribute(attrMatch[1], attrMatch[2] !== undefined ? attrMatch[2] : attrMatch[3]);
    }
    stack[stack.length - 1].appendChild(el);
    if (!isSelfClosing) stack.push(el);
  }
  return svg;
}

// ---------------------------------------------------------------------------
// Main test entry point
// ---------------------------------------------------------------------------
async function runBranchGap33PidPlantTests() {
  let total = 0;
  let passed = 0;
  let failed = 0;

  function check(name, fn) {
    total++;
    try {
      fn();
      passed++;
    } catch (err) {
      failed++;
      console.error(`  ✗ FAILED: ${name}`);
      console.error(err);
    }
  }

  async function checkAsync(name, fn) {
    total++;
    try {
      await fn();
      passed++;
    } catch (err) {
      failed++;
      console.error(`  ✗ FAILED: ${name}`);
      console.error(err);
    }
  }

  // =========================================================================
  // 1. naphtali_sandholm_mesh.js
  // =========================================================================
  check('mesh: buildProblem validation errors across all bounds & formats', () => {
    assert.strictEqual(NaphtaliSandholmColumnSolver.solve(null).success, false);
    assert.strictEqual(NaphtaliSandholmColumnSolver.solve([]).success, false);
    assert.strictEqual(
      NaphtaliSandholmColumnSolver.solve({
        stageCount: 4,
        feedStage: 2,
        components: ['benzene', 'toluene'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 2,
        distillateRate: 0.5,
        pressurePa: 101325
      }).success,
      false
    );
    assert.strictEqual(
      NaphtaliSandholmColumnSolver.solve({
        stageCount: 31,
        feedStage: 5,
        components: ['benzene', 'toluene'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 2,
        distillateRate: 0.5,
        pressurePa: 101325
      }).success,
      false
    );
    assert.strictEqual(
      NaphtaliSandholmColumnSolver.solve({
        stageCount: 8,
        feedStage: 0,
        components: ['benzene', 'toluene'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 2,
        distillateRate: 0.5,
        pressurePa: 101325
      }).success,
      false
    );
    assert.strictEqual(
      NaphtaliSandholmColumnSolver.solve({
        stageCount: 8,
        feedStage: 9,
        components: ['benzene', 'toluene'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 2,
        distillateRate: 0.5,
        pressurePa: 101325
      }).success,
      false
    );
    assert.strictEqual(
      NaphtaliSandholmColumnSolver.solve({
        stageCount: 8,
        feedStage: 4,
        components: ['benzene'],
        feedComposition: [1],
        refluxRatio: 2,
        distillateRate: 0.5,
        pressurePa: 101325
      }).success,
      false
    );
    assert.strictEqual(
      NaphtaliSandholmColumnSolver.solve({
        stageCount: 8,
        feedStage: 4,
        components: ['benzene', 'benzene'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 2,
        distillateRate: 0.5,
        pressurePa: 101325
      }).success,
      false
    );
    assert.strictEqual(
      NaphtaliSandholmColumnSolver.solve({
        stageCount: 8,
        feedStage: 4,
        components: ['benzene', 'unobtainium'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 2,
        distillateRate: 0.5,
        pressurePa: 101325
      }).success,
      false
    );
    assert.strictEqual(
      NaphtaliSandholmColumnSolver.solve({
        stageCount: 8,
        feedStage: 4,
        components: ['benzene', 'toluene'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 0,
        distillateRate: 0.5,
        pressurePa: 101325
      }).success,
      false
    );
    assert.strictEqual(
      NaphtaliSandholmColumnSolver.solve({
        stageCount: 8,
        feedStage: 4,
        components: ['benzene', 'toluene'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 2,
        distillateRate: 1.0,
        pressurePa: 101325
      }).success,
      false
    );
    assert.strictEqual(
      NaphtaliSandholmColumnSolver.solve({
        stageCount: 8,
        feedStage: 4,
        components: ['benzene', 'toluene'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 2,
        distillateRate: 0.5,
        pressurePa: 101325,
        feedVaporFraction: 1.5
      }).success,
      false
    );
    assert.strictEqual(
      NaphtaliSandholmColumnSolver.solve({
        stageCount: 8,
        feedStage: 4,
        components: ['benzene', 'toluene'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 2,
        distillateRate: 0.5,
        pressurePa: 101325,
        kValueModel: 'bogus'
      }).success,
      false
    );
    assert.strictEqual(
      NaphtaliSandholmColumnSolver.solve({
        stageCount: 8,
        feedStage: 4,
        components: ['benzene', 'toluene'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 2,
        distillateRate: 0.5,
        pressurePa: 101325,
        maxIterations: 0
      }).success,
      false
    );
    assert.strictEqual(
      NaphtaliSandholmColumnSolver.solve({
        stageCount: 8,
        feedStage: 4,
        components: ['benzene', 'toluene'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 2,
        distillateRate: 0.5,
        pressurePa: 101325,
        tolerance: 0
      }).success,
      false
    );
    assert.strictEqual(
      NaphtaliSandholmColumnSolver.solve({
        stageCount: 8,
        feedStage: 4,
        components: ['benzene', 'toluene'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 2,
        distillateRate: 0.5,
        pressurePa: 101325,
        feedTemperatureK: 50
      }).success,
      false
    );
    assert.strictEqual(
      NaphtaliSandholmColumnSolver.solve({
        stageCount: 8,
        feedStage: 4,
        components: ['benzene', 'toluene'],
        feedComposition: [-0.1, 1.1],
        refluxRatio: 2,
        distillateRate: 0.5,
        pressurePa: 101325
      }).success,
      false
    );
    assert.strictEqual(
      NaphtaliSandholmColumnSolver.solve({
        stageCount: 8,
        feedStage: 4,
        components: ['benzene', 'toluene'],
        feedComposition: [0.3, 0.3],
        refluxRatio: 2,
        distillateRate: 0.5,
        pressurePa: 101325
      }).success,
      false
    );
    assert.strictEqual(
      NaphtaliSandholmColumnSolver.solve({
        stageCount: 8,
        feedStage: 4,
        components: ['benzene', 'toluene'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 2,
        distillateRate: 0.5,
        pressureProfilePa: [101325]
      }).success,
      false
    );
    assert.strictEqual(
      NaphtaliSandholmColumnSolver.solve({
        stageCount: 8,
        feedStage: 4,
        components: ['benzene', 'toluene'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 2,
        distillateRate: 0.5,
        pressurePa: -100
      }).success,
      false
    );
  });

  check('mesh: DIPPR, Peng-Robinson, rigorous delegation, bubble failure & non-convergence', () => {
    const feedArrRes = NaphtaliSandholmColumnSolver.solve({
      stageCount: 6,
      feedStage: 6,
      components: ['benzene', 'toluene'],
      feedFractions: [0.5, 0.5],
      refluxRatio: 2.0,
      distillateRate: 0.5,
      pressurePa: 101325,
      useDippr: true,
      kValueModel: 'dippr'
    });
    assert.strictEqual(feedArrRes.success, true);

    const prRes = NaphtaliSandholmColumnSolver.solve({
      stageCount: 6,
      feedStage: 3,
      components: ['benzene', 'toluene'],
      feedComposition: [0.5, 0.5],
      refluxRatio: 2.5,
      distillateRate: 0.5,
      pressurePa: 101325,
      kValueModel: 'peng-robinson'
    });
    assert.strictEqual(prRes.success, true);

    const rigRes = NaphtaliSandholmColumnSolver.solve({
      model: 'rigorous',
      stageCount: 6,
      feedStage: 3,
      components: ['benzene', 'toluene'],
      feedComposition: { benzene: 0.5, toluene: 0.5 },
      refluxRatio: 2.0,
      distillateRate: 0.5,
      pressurePa: 101325
    });
    assert.strictEqual(rigRes.success, true);

    // Non-converged maxIterations=1
    const nonConv = NaphtaliSandholmColumnSolver.solve({
      stageCount: 8,
      feedStage: 4,
      components: ['benzene', 'toluene'],
      feedComposition: { benzene: 0.5, toluene: 0.5 },
      refluxRatio: 2.0,
      distillateRate: 0.5,
      pressurePa: 101325,
      maxIterations: 1,
      tolerance: 1e-15
    });
    assert.strictEqual(nonConv.success, false);
    assert.strictEqual(nonConv.error.code, 'NUMERICAL_FAILURE');

    // Bubble temperature failure at extreme pressure
    const bubFail = NaphtaliSandholmColumnSolver.solve({
      stageCount: 6,
      feedStage: 3,
      components: ['benzene', 'toluene'],
      feedComposition: { benzene: 0.5, toluene: 0.5 },
      refluxRatio: 2.0,
      distillateRate: 0.5,
      pressurePa: 1e9
    });
    assert.strictEqual(bubFail.success, false);
    assert.strictEqual(bubFail.error.code, 'NUMERICAL_FAILURE');

    // Disjoint triplePoint vs Tc or extreme Tmin/Tmax domain failure via feedTemperatureK edge
    const kFail = NaphtaliSandholmColumnSolver.solve({
      stageCount: 6,
      feedStage: 3,
      components: ['methane', 'n-hexane'],
      feedComposition: { methane: 0.5, 'n-hexane': 0.5 },
      refluxRatio: 2.0,
      distillateRate: 0.5,
      pressurePa: 101325
    });
    assert.strictEqual(typeof kFail.success, 'boolean');
  });

  // =========================================================================
  // 2. process_flowsheet_solver.js
  // =========================================================================
  check('flowsheet: ProcessStream & unit builder validation and aliases', () => {
    const sOpt = new ProcessStream('S_ALIAS', {
      T_C: 40,
      pressureBar: 2.0,
      molarFlowKmolHr: 50,
      composition: { benzene: 0.5, toluene: 0.5 },
      vaporFraction: 0
    });
    assert.strictEqual(sOpt.P_kPa, 200);
    assert.strictEqual(sOpt.molarFlowKmolHr, 50);
    sOpt.molarFlowKmolHr = 55;
    assert.strictEqual(sOpt.molarFlowKmolH, 55);

    assert.throws(
      () =>
        new ProcessStream('', {
          temperatureC: 25,
          pressureKPa: 101,
          molarFlowKmolH: 10,
          composition: { water: 1 },
          vaporFraction: 0
        })
    );
    assert.throws(
      () =>
        new ProcessStream('BAD_P', {
          temperatureC: -300,
          pressureBar: NaN,
          molarFlowKmolH: -1,
          composition: [],
          vaporFraction: 2,
          enthalpyKjKmol: NaN
        })
    );

    const f = new ProcessFlowsheetSolver();
    f.addStream(sOpt);
    f.addStream(sOpt.clone('S_OUT1'));
    f.addStream(sOpt.clone('S_OUT2'));
    f.addStream(sOpt.clone('S_OUT3'));

    assert.throws(() => f.addFlashDrum('F_BAD', 'S_ALIAS', 'S_OUT1', 'S_OUT2', null));
    assert.throws(() =>
      f.addFlashDrum('F_BAD2', 'S_ALIAS', 'S_OUT1', 'S_OUT2', { pressureKPa: -1, temperatureC: -300 })
    );
    assert.throws(() =>
      f.addFlashDrum('F_BAD3', 'S_ALIAS', 'S_OUT1', 'S_OUT2', { pressureKPa: 101, temperatureC: 25 })
    );
    assert.throws(() => f.addHeatExchanger('', 'S_ALIAS', 'S_OUT1', {}));
    assert.throws(() => f.addHeatExchanger('H_BAD', 'S_ALIAS', 'S_OUT1', null));
    assert.throws(() => f.addDistillationColumn('', 'S_ALIAS', 'S_OUT1', 'S_OUT2', {}));
    assert.throws(() => f.addDistillationColumn('DC_BAD', 'S_ALIAS', 'S_OUT1', 'S_OUT2', null));
    assert.throws(() => f.addPump('P_BAD', 'S_ALIAS', 'S_OUT1', null));

    const flashSep = f.addFlashSeparator('FS1', 'S_ALIAS', 'S_OUT1', 'S_OUT2', { pressureBar: 1.0, temperatureC: 95 });
    assert.strictEqual(flashSep.config.useDippr, true);
    const cooler = f.addCooler('C1', 'S_OUT1', 'S_OUT3', { targetTemperatureC: 30, pressureDropKPa: 5 });
    assert.strictEqual(cooler.config.outletTemperatureC, 30);
    const colDef = f.addDistillationColumn('DC1', 'S_ALIAS', 'S_OUT1', 'S_OUT2');
    assert.strictEqual(colDef.config.stageCount, 10);
  });

  check('flowsheet: Peng-Robinson flash, distillation column, cooler duty, pump & balances', () => {
    const solver = new ProcessFlowsheetSolver();
    solver.addStream(
      new ProcessStream('FEED', {
        temperatureC: 95,
        pressureKPa: 101.325,
        molarFlowKmolH: 100,
        vaporFraction: 0.2,
        composition: { benzene: 0.5, toluene: 0.5 }
      })
    );
    solver.addStream(
      new ProcessStream('VAP', {
        temperatureC: 95,
        pressureKPa: 101.325,
        molarFlowKmolH: 50,
        vaporFraction: 1.0,
        composition: { benzene: 0.5, toluene: 0.5 }
      })
    );
    solver.addStream(
      new ProcessStream('LIQ', {
        temperatureC: 95,
        pressureKPa: 101.325,
        molarFlowKmolH: 50,
        vaporFraction: 0.0,
        composition: { benzene: 0.5, toluene: 0.5 }
      })
    );
    solver.addStream(
      new ProcessStream('LIQ_P', {
        temperatureC: 95,
        pressureKPa: 300,
        molarFlowKmolH: 50,
        vaporFraction: 0.0,
        composition: { benzene: 0.5, toluene: 0.5 }
      })
    );
    solver.addStream(
      new ProcessStream('VAP_COOL', {
        temperatureC: 60,
        pressureKPa: 100,
        molarFlowKmolH: 50,
        vaporFraction: 1.0,
        composition: { benzene: 0.5, toluene: 0.5 }
      })
    );
    solver.addStream(
      new ProcessStream('DIST', {
        temperatureC: 80,
        pressureKPa: 101.325,
        molarFlowKmolH: 25,
        vaporFraction: 0.0,
        composition: { benzene: 0.5, toluene: 0.5 }
      })
    );
    solver.addStream(
      new ProcessStream('BOT', {
        temperatureC: 110,
        pressureKPa: 101.325,
        molarFlowKmolH: 25,
        vaporFraction: 0.0,
        composition: { benzene: 0.5, toluene: 0.5 }
      })
    );

    solver.addFlashDrum('F_PR', 'FEED', 'VAP', 'LIQ', {
      temperatureC: 95,
      pressureKPa: 101.325,
      flashModel: 'peng-robinson'
    });
    solver.addPump('P_1', 'LIQ', 'LIQ_P', {
      dischargePressureKPa: 300,
      pumpEfficiency: 0.8,
      liquidDensityKgM3: 850,
      heatCapacityKJperKgK: 1.8
    });
    solver.addCooler('E_COOL', 'VAP', 'VAP_COOL', { dutyKW: -15 });
    solver.addDistillationColumn('COL_1', 'LIQ_P', 'DIST', 'BOT', {
      stageCount: 8,
      feedStage: 4,
      refluxRatio: 2.0,
      distillateRate: 25,
      pressureKPa: 101.325,
      kValueModel: 'raoult',
      model: 'mesh'
    });

    const res = solver.solve(10, 1e-4);
    assert.strictEqual(res.success, true);
    assert.ok(Number.isFinite(res.balances.energyBalance.totalDutyAddedKJperH));
    assert.ok(res.balances.energyBalance.totalDutyRemovedKJperH > 0);

    // Also run PR flash when feed already has explicit enthalpyKjKmol & DIPPR flash drum
    const solver2 = new ProcessFlowsheetSolver();
    solver2.addStream(
      new ProcessStream('F2', {
        temperatureC: 95,
        pressureKPa: 101.325,
        molarFlowKmolH: 100,
        vaporFraction: 0,
        enthalpyKjKmol: 5000,
        composition: { benzene: 0.5, toluene: 0.5 }
      })
    );
    solver2.addStream(
      new ProcessStream('V2', {
        temperatureC: 95,
        pressureKPa: 101.325,
        molarFlowKmolH: 50,
        vaporFraction: 1,
        composition: { benzene: 0.5, toluene: 0.5 }
      })
    );
    solver2.addStream(
      new ProcessStream('L2', {
        temperatureC: 95,
        pressureKPa: 101.325,
        molarFlowKmolH: 50,
        vaporFraction: 0,
        composition: { benzene: 0.5, toluene: 0.5 }
      })
    );
    solver2.addFlashDrum('F_PR2', 'F2', 'V2', 'L2', { temperatureC: 95, pressureKPa: 101.325, usePR: true });
    assert.strictEqual(solver2.solve(5, 1e-4).success, true);

    // useDippr Flash Drum
    const solver3 = new ProcessFlowsheetSolver();
    solver3.addStream(
      new ProcessStream('F3', {
        temperatureC: 95,
        pressureKPa: 101.325,
        molarFlowKmolH: 100,
        vaporFraction: 0,
        composition: { benzene: 0.5, toluene: 0.5 }
      })
    );
    solver3.addStream(
      new ProcessStream('V3', {
        temperatureC: 95,
        pressureKPa: 101.325,
        molarFlowKmolH: 50,
        vaporFraction: 1,
        composition: { benzene: 0.5, toluene: 0.5 }
      })
    );
    solver3.addStream(
      new ProcessStream('L3', {
        temperatureC: 95,
        pressureKPa: 101.325,
        molarFlowKmolH: 50,
        vaporFraction: 0,
        composition: { benzene: 0.5, toluene: 0.5 }
      })
    );
    solver3.addFlashDrum('F_DIP', 'F3', 'V3', 'L3', { temperatureC: 95, pressureKPa: 101.325, useDippr: true });
    assert.strictEqual(solver3.solve(5, 1e-4).success, true);
  });

  check('flowsheet: error, snapshot restore, non-convergence, and recycle detection paths', () => {
    const mk = () =>
      new ProcessStream('S1', {
        temperatureC: 25,
        pressureKPa: 200,
        molarFlowKmolH: 10,
        vaporFraction: 0,
        composition: { water: 1 }
      });

    // Distillation failure -> NUMERICAL_FAILURE + snapshot restore
    const sDistFail = new ProcessFlowsheetSolver();
    sDistFail.addStream(
      new ProcessStream('F', {
        temperatureC: 95,
        pressureKPa: 101.325,
        molarFlowKmolH: 100,
        vaporFraction: 0,
        composition: { benzene: 0.5, toluene: 0.5 }
      })
    );
    sDistFail.addStream(
      new ProcessStream('D', {
        temperatureC: 80,
        pressureKPa: 101.325,
        molarFlowKmolH: 50,
        vaporFraction: 0,
        composition: { benzene: 0.5, toluene: 0.5 }
      })
    );
    sDistFail.addStream(
      new ProcessStream('B', {
        temperatureC: 110,
        pressureKPa: 101.325,
        molarFlowKmolH: 50,
        vaporFraction: 0,
        composition: { benzene: 0.5, toluene: 0.5 }
      })
    );
    sDistFail.addDistillationColumn('DC_FAIL', 'F', 'D', 'B', {
      model: 'mesh',
      maxIterations: 1,
      tolerance: 1e-15,
      distillateRate: 999
    });
    const dFailRes = sDistFail.solve(5, 1e-4);
    assert.strictEqual(dFailRes.success, false);
    assert.strictEqual(dFailRes.error.code, 'NUMERICAL_FAILURE');

    // Missing tear stream
    const sTear = new ProcessFlowsheetSolver();
    sTear.addStream(mk());
    sTear.addUnit('HEATER', 'H1', { inletStreamId: 'S1', outletStreamId: 'S1', outletTemperatureC: 40 });
    sTear.markRecycleStream('MISSING');
    assert.strictEqual(sTear.solve(5, 1e-4).success, false);

    // Non-converged recycle loop in 1 iteration
    const sRec = new ProcessFlowsheetSolver();
    sRec.addStream(
      new ProcessStream('S_A', {
        temperatureC: 25,
        pressureKPa: 100,
        molarFlowKmolH: 10,
        vaporFraction: 0,
        composition: { water: 1 }
      })
    );
    sRec.addStream(
      new ProcessStream('S_B', {
        temperatureC: 25,
        pressureKPa: 100,
        molarFlowKmolH: 10,
        vaporFraction: 0,
        composition: { water: 1 }
      })
    );
    sRec.addStream(
      new ProcessStream('S_R', {
        temperatureC: 25,
        pressureKPa: 100,
        molarFlowKmolH: 1,
        vaporFraction: 0,
        composition: { water: 1 }
      })
    );
    sRec.addStream(
      new ProcessStream('S_P', {
        temperatureC: 25,
        pressureKPa: 100,
        molarFlowKmolH: 9,
        vaporFraction: 0,
        composition: { water: 1 }
      })
    );
    sRec.addMixer('M1', ['S_A', 'S_R'], 'S_B');
    sRec.addSplitter('SP1', 'S_B', 'S_R', 'S_P', { splitRatio: 0.5 });
    const nonConv = sRec.solve(1, 1e-12);
    assert.strictEqual(nonConv.success, false);
    assert.strictEqual(nonConv.status, 'non-converged');

    // Auto-detect recycle with distillation column + unknown unit + error paths in _executeUnit
    const sErr = new ProcessFlowsheetSolver();
    sErr.addStream(
      new ProcessStream('Z1', {
        temperatureC: 25,
        pressureKPa: 200,
        molarFlowKmolH: 0,
        vaporFraction: 0,
        composition: { water: 1 }
      })
    );
    sErr.addStream(
      new ProcessStream('Z2', {
        temperatureC: 25,
        pressureKPa: 200,
        molarFlowKmolH: 0,
        vaporFraction: 0,
        composition: { water: 1 }
      })
    );
    sErr.addMixer('M_ZERO', ['Z1'], 'Z2');
    assert.strictEqual(sErr.solve(3, 1e-4).success, false);

    const sUnknown = new ProcessFlowsheetSolver();
    sUnknown.addStream(mk());
    sUnknown.addUnit('REACTOR', 'R1', {});
    assert.strictEqual(sUnknown.solve(3, 1e-4).success, false);

    // Invalid pump, compressor, valve, splitter, heater, computed stream state assertions
    const sBadUnits = new ProcessFlowsheetSolver();
    sBadUnits.addStream(mk());
    sBadUnits.addStream(mk().clone('S2'));
    assert.throws(() =>
      sBadUnits._executeUnit({ type: 'MIXER', name: 'M', config: { inletStreamIds: ['NOPE'], outletStreamId: 'S2' } })
    );
    assert.throws(() =>
      sBadUnits._executeUnit({
        type: 'SPLITTER',
        name: 'SP',
        config: { inletStreamId: 'NOPE', outletStreamIds: ['S2'], splitFractions: [1] }
      })
    );
    assert.throws(() =>
      sBadUnits._executeUnit({
        type: 'SPLITTER',
        name: 'SP',
        config: { inletStreamId: 'S1', outletStreamIds: ['S2'], splitFractions: [0.5, 0.5] }
      })
    );
    assert.throws(() =>
      sBadUnits._executeUnit({
        type: 'SPLITTER',
        name: 'SP',
        config: { inletStreamId: 'S1', outletStreamIds: ['NOPE'], splitFractions: [1] }
      })
    );
    assert.throws(() =>
      sBadUnits._executeUnit({
        type: 'SPLITTER',
        name: 'SP',
        config: { inletStreamId: 'S1', outletStreamIds: ['S2'], splitFractions: [2] }
      })
    );
    assert.throws(() =>
      sBadUnits._executeUnit({
        type: 'FLASH_DRUM',
        name: 'F',
        config: { feedStreamId: 'S1', vaporStreamId: 'NOPE', liquidStreamId: 'S2' }
      })
    );
    assert.throws(() =>
      sBadUnits._executeUnit({ type: 'COMPRESSOR', name: 'K', config: { inletStreamId: 'S1', outletStreamId: 'NOPE' } })
    );
    assert.throws(() =>
      sBadUnits._executeUnit({
        type: 'COMPRESSOR',
        name: 'K',
        config: {
          inletStreamId: 'S1',
          outletStreamId: 'S2',
          dischargePressureKPa: 50,
          heatCapacityRatio: 1.4,
          polytropicEfficiency: 0.8
        }
      })
    );
    assert.throws(() =>
      sBadUnits._executeUnit({ type: 'VALVE', name: 'V', config: { inletStreamId: 'S1', outletStreamId: 'NOPE' } })
    );
    assert.throws(() =>
      sBadUnits._executeUnit({
        type: 'VALVE',
        name: 'V',
        config: { inletStreamId: 'S1', outletStreamId: 'S2', outletPressureKPa: 500, jouleThomsonCoeff: 0.01 }
      })
    );
    assert.throws(() =>
      sBadUnits._executeUnit({ type: 'PUMP', name: 'P', config: { inletStreamId: 'S1', outletStreamId: 'NOPE' } })
    );
    assert.throws(() =>
      sBadUnits._executeUnit({
        type: 'PUMP',
        name: 'P',
        config: { inletStreamId: 'S1', outletStreamId: 'S2', dischargePressureKPa: 50 }
      })
    );
    assert.throws(() =>
      sBadUnits._executeUnit({
        type: 'HEAT_EXCHANGER',
        name: 'H',
        config: { inletStreamId: 'S1', outletStreamId: 'NOPE' }
      })
    );
    assert.throws(() =>
      sBadUnits._executeUnit({
        type: 'DISTILLATION_COLUMN',
        name: 'C',
        config: { feedStreamId: 'S1', distillateStreamId: 'NOPE', bottomsStreamId: 'S2' }
      })
    );

    // _assertComputedStreamStates branches
    const sBadState = new ProcessFlowsheetSolver();
    sBadState.addStream(mk());
    sBadState.getStream('S1').P_kPa = -1;
    assert.throws(() => sBadState._assertComputedStreamStates());
    sBadState.getStream('S1').P_kPa = 200;
    sBadState.getStream('S1').molarFlowKmolH = -1;
    assert.throws(() => sBadState._assertComputedStreamStates());
    sBadState.getStream('S1').molarFlowKmolH = 10;
    sBadState.getStream('S1').vaporFraction = 2;
    assert.throws(() => sBadState._assertComputedStreamStates());
    sBadState.getStream('S1').vaporFraction = 0;
    sBadState.getStream('S1').composition = { water: 0.2 };
    assert.throws(() => sBadState._assertComputedStreamStates());

    assert.strictEqual(ProcessFlowsheetSolver.evalStreamEnthalpyDippr(null), 0);
    assert.strictEqual(
      typeof ProcessFlowsheetSolver.evalStreamEnthalpyDippr({
        T_C: 25,
        vaporFraction: 0,
        composition: { water: 0, methane: 1 }
      }),
      'number'
    );
  });

  // =========================================================================
  // 3. lng_ccpp_33mw_engine.js
  // =========================================================================
  check('lng-ccpp: constructor overrides, upgradeEngine regimes & validation errors', () => {
    const eng = new LngCcpp33MwEngine({ targetGrossMW: 38 });
    assert.strictEqual(eng.designBasis.project.grossElectricalOutputMWe, 38);

    assert.throws(() => eng.upgradeEngine(null));
    assert.throws(() => eng.upgradeEngine({ targetGrossOutputMWe: -5 }));
    assert.throws(() => eng.upgradeEngine({ odorantThtKgH: -1 }));
    assert.throws(() => eng.upgradeEngine({ lngStorageTemperatureC: NaN }));
    assert.throws(() => eng.upgradeEngine({ lngStorageTemperatureC: -300 }));
    assert.throws(() => eng.upgradeEngine({ targetGrossOutputMWe: 40, gtgSplitPct: 100 }));

    eng.resetToBaseline();
    assert.throws(() => eng.upgradeEngine({ gtgSplitPct: 100 }));

    eng.resetToBaseline();
    const rSplit = eng.upgradeEngine({ targetGrossOutputMWe: 40, gtgSplitPct: 72 });
    assert.strictEqual(rSplit.success, true);

    eng.resetToBaseline();
    const rSplitOnly = eng.upgradeEngine({ gtgSplitPct: 70 });
    assert.strictEqual(rSplitOnly.success, true);

    eng.resetToBaseline();
    const rGtg = eng.upgradeEngine({ gasTurbineGrossOutputMWe: 28 });
    assert.strictEqual(rGtg.success, true);

    eng.resetToBaseline();
    const rStg = eng.upgradeEngine({ steamTurbineGrossOutputMWe: 11 });
    assert.strictEqual(rStg.success, true);

    eng.resetToBaseline();
    const rFull = eng.upgradeEngine({
      auxiliaryParasiticLoadMWe: 2.1,
      lngSendoutMassFlowKgH: 6200,
      lngStorageTemperatureC: -160,
      lngStoragePressureBarg: 0.3,
      lpSteamPressureBarg: 5.0,
      lpSteamTemperatureC: 172,
      seawaterInletTempC: 24,
      odorantThtKgH: 0.14,
      naoclDosingPpm: 2.0
    });
    assert.strictEqual(rFull.success, true);

    eng.resetToBaseline();
    const rTonnes = eng.upgradeEngine({ lngSendoutTonnesH: 6.4 });
    assert.strictEqual(rTonnes.success, true);
  });

  check('lng-ccpp: piping compliance schedules, fallback branches & builder helpers', () => {
    const eng = new LngCcpp33MwEngine();
    assert.throws(() => eng.evaluatePipingCompliance('UNKNOWN_CLASS', 6, 10, 25));

    const r600small = eng.evaluatePipingCompliance('600HS', 2, 45, 400);
    assert.strictEqual(r600small.selectedSchedule, 'Sch 160');
    const r600L = eng.evaluatePipingCompliance('600L', 4, 50, -160);
    assert.strictEqual(r600L.selectedSchedule, 'Sch 80S');
    const r150swSmall = eng.evaluatePipingCompliance('150SW', 2, 4, 25);
    assert.strictEqual(r150swSmall.selectedSchedule, 'Sch 40');
    const r300fgSmall = eng.evaluatePipingCompliance('300FG', 2, 35, 55);
    assert.strictEqual(r300fgSmall.selectedSchedule, 'Sch 80');
    const r150lsSmall = eng.evaluatePipingCompliance('150LS', 1.5, 5, 150);
    assert.strictEqual(r150lsSmall.selectedSchedule, 'Sch 80');
    const rNps24 = eng.evaluatePipingCompliance('150L', 24, 10, 25);
    assert.strictEqual(rNps24.selectedSchedule, 'Sch 40S');

    // Direct helper calls with omitted/default args
    assert.strictEqual(eng._line('L-X', null, null).sizeIn, 4);
    assert.strictEqual(eng._eq('X-1', 'pump', 'desc').tag, 'X-1');
    assert.strictEqual(eng._valve('V-1').type, 'control');
    assert.strictEqual(eng._valve('CK-1', 'check', 'L-X', '', 'none').actuator, 'spring');
    assert.strictEqual(eng._valve('PSV-X', 'psv', 'L-X').setPressureBarg, 42);
    assert.strictEqual(eng._valve('HV-X', 'manual', 'L-X').actuator, 'hand');
    assert.strictEqual(eng._valve('BSV-X', 'bsv', 'L-X').sizeIn, 2);
    assert.strictEqual(eng._inst('TIC-1', 'TIC').location, 'dcs');
    assert.strictEqual(eng._inst('PT-1', '').location, 'field');

    // Fallback branches on a cloned engine with optional designBasis fields cleared.
    // Fields are cleared to undefined (not 0): post-FIP-30 the engine honors a legit
    // numeric 0 via ?? guards, and 0 barg / 0 degC steam correctly fails closed in
    // DriverSteamTurbine instead of silently falling back. undefined exercises the
    // same ?? fallback defaults this block was written to cover. continuousBlowdownPct
    // stays 0: 0% blowdown is a legitimate honored value (pinned in test_lng_ccpp_33mw_plant).
    const engFb = new LngCcpp33MwEngine();
    engFb.designBasis.regasificationAndFuelConditioning.hpLngPressureBarg = undefined;
    engFb.designBasis.regasificationAndFuelConditioning.vaporizerOutletTemperatureC = undefined;
    engFb.designBasis.regasificationAndFuelConditioning.fuelGasConditioning.inletPressureBarg = undefined;
    engFb.designBasis.regasificationAndFuelConditioning.fuelGasConditioning.gtgDeliveryPressureBarg = undefined;
    engFb.designBasis.regasificationAndFuelConditioning.fuelGasConditioning.gtgDeliveryTemperatureC = undefined;
    engFb.designBasis.ccppPowerBlock.hrsg.hpSteamPressureBarg = undefined;
    engFb.designBasis.ccppPowerBlock.hrsg.hpSteamTemperatureC = undefined;
    engFb.designBasis.ccppPowerBlock.hrsg.lpSteamPressureBarg = undefined;
    engFb.designBasis.ccppPowerBlock.hrsg.lpSteamTemperatureC = undefined;
    engFb.designBasis.ccppPowerBlock.hrsg.continuousBlowdownPct = 0;
    engFb.designBasis.ccppPowerBlock.hrsg.stackExitTemperatureC = undefined;
    engFb.designBasis.ccppPowerBlock.hrsg.totalHeatRecoveryDutyMWth = undefined;
    engFb.designBasis.ccppPowerBlock.gasTurbine.exhaustTemperatureC = undefined;
    engFb.designBasis.ccppPowerBlock.steamTurbine.condenserPressureBara = undefined;
    engFb.designBasis.utilitiesAndElectrical.seawaterCoolingSystem.supplyTempC = undefined;
    engFb.designBasis.utilitiesAndElectrical.seawaterCoolingSystem.totalFlowM3H = undefined;
    engFb.designBasis.utilitiesAndElectrical.seawaterCoolingSystem.designSupplyTempC = undefined;
    engFb.designBasis.lngFeedAndStorage.storageDesignPressureBarg = undefined;
    engFb.chemicalCatalog.plantChemicalsAndCatalysts.catalystsAndEmissions = [];
    engFb.chemicalCatalog.plantChemicalsAndCatalysts.coolingAndUtilityChemicals = [];
    engFb.pipingSpec.pipingMaterialSpecification.lineClasses.forEach((c) => {
      c.designPressureBarg = 0;
      c.designTemperatureRangeC = undefined;
      c.allowableStressMPa = 0;
    });

    const fbBal = engFb.calculateMassAndEnergyBalances();
    assert.strictEqual(fbBal.success, true);
    assert.strictEqual(engFb.sizeSafetyReliefValves().length, 5);
    assert.strictEqual(
      engFb.evaluatePipingCompliance().length,
      engFb.pipingSpec.pipingMaterialSpecification.lineClasses.length
    );
    assert.strictEqual(engFb.generateAllPidSheets().length, 6);
  });

  // =========================================================================
  // 4. plant_ipc.js
  // =========================================================================
  await checkAsync(
    'plant_ipc: VLLE regimes, flowsheet, MESH, water hammer, steam, ASME, CAESAR, PCF, P&ID',
    async () => {
      const savedRegistry = new Map(channelRegistry);
      const handlers = new Map();
      const mockIpcMain = {
        handle: (ch, fn) => handlers.set(ch, fn),
        removeHandler: (ch) => handlers.delete(ch)
      };
      const entryUrl = pathToFileURL(path.join(__dirname, '..', 'src', 'index.html')).href;
      const trustedEvent = {
        sender: { isDestroyed: () => false, mainFrame: { frameTreeNodeId: 101 } },
        senderFrame: { frameTreeNodeId: 101, url: entryUrl }
      };
      const call = (ch, payload) => {
        const fn = handlers.get(ch);
        assert.strictEqual(typeof fn, 'function', `Handler ${ch} must be registered`);
        return fn(trustedEvent, payload);
      };

      try {
        channelRegistry.clear();
        withIpcMain(mockIpcMain, () => registerPlantIpc(mockIpcMain));

        // VLLE variations: object components, inline props, feedComposition, equal-molar, temp/press aliases, single-liquid VLE, invalid inputs
        assert.strictEqual((await call('omni:solve-vlle-flash', { components: ['water'], z: [1] })).success, false);
        assert.strictEqual((await call('omni:solve-vlle-flash', { feed: { water: -1, methane: 2 } })).success, false);
        assert.strictEqual((await call('omni:solve-vlle-flash', { feed: { water: 0, methane: 0 } })).success, false);
        assert.strictEqual(
          (await call('omni:solve-vlle-flash', { feed: { water: 0.5, benzene: 0.5 }, temperatureK: -5 })).success,
          false
        );
        assert.strictEqual(
          (await call('omni:solve-vlle-flash', { feed: { water: 0.5, benzene: 0.5 }, pressurePa: -10 })).success,
          false
        );

        const vObj = await call('omni:solve-vlle-flash', {
          components: [
            {
              name: 'water',
              moleFraction: 0.5,
              criticalTemperatureK: 647.1,
              criticalPressurePa: 2.2064e7,
              acentricFactor: 0.344,
              phaseAffinity: 'aqueous'
            },
            {
              name: 'heptane',
              moleFraction: 0.5,
              criticalTemperatureK: 540.2,
              criticalPressurePa: 2.74e6,
              acentricFactor: 0.35,
              polar: false
            }
          ],
          tempC: 78,
          pressurePa: 101325
        });
        assert.strictEqual(vObj.success, true);

        // FIP-37 #7: no unit sniffing — bare T/P are SI (K/Pa). This former
        // T:80/P:1.01325 sniffing case (80 °C / 1.01325 bar) is repinned to
        // its explicit SI equivalents so the intended regime is unchanged.
        const vEqual = await call('omni:solve-vlle-flash', {
          components: ['water', 'custom_hc_xyz'],
          temperatureK: 353.15,
          pressurePa: 101325
        });
        assert.strictEqual(vEqual.success, true);
        // Bare SI values pass through untouched (no magnitude-based guessing).
        const vBareSI = await call('omni:solve-vlle-flash', {
          components: ['water', 'custom_hc_xyz'],
          T: 150,
          P: 500
        });
        assert.strictEqual(vBareSI.success, true);
        assert.strictEqual(vBareSI.temperatureK, 150);
        assert.strictEqual(vBareSI.pressurePa, 500);

        const vSingleLiq = await call('omni:solve-vlle-flash', {
          components: ['benzene', 'toluene'],
          feedComposition: { benzene: 0.5, toluene: 0.5 },
          T: 365,
          P: 101325
        });
        assert.strictEqual(vSingleLiq.success, true);

        const vDefaultTP = await call('omni:solve-vlle-flash', {
          feed: { water: 0.5, ethanol: 0.3, hexane: 0.2 }
        });
        assert.strictEqual(vDefaultTP.success, true);

        // Column profile & MESH
        const colOk = await call('omni:get-column-profile', {
          stageCount: 7,
          feedStage: 4,
          components: ['benzene', 'toluene'],
          feedComposition: { benzene: 0.5, toluene: 0.5 },
          refluxRatio: 2.0,
          distillateRate: 0.5,
          pressurePa: 101325
        });
        assert.strictEqual(colOk.success, true);
        const colFallback = await call('omni:get-column-profile', { bad: true });
        assert.ok(colFallback);

        const meshOk = await call('omni:solve-mesh-distillation', {
          stageCount: 7,
          feedStage: 4,
          components: ['benzene', 'toluene'],
          feedComposition: { benzene: 0.5, toluene: 0.5 },
          refluxRatio: 2.0,
          distillateRate: 0.5,
          pressurePa: 101325
        });
        assert.strictEqual(meshOk.success, true);
        const meshErr = await call('omni:solve-mesh-distillation', { stages: 2 });
        assert.strictEqual(meshErr.success, false);

        // DIPPR query
        const dipOne = await call('omni:query-dippr-database', { query: 'methane' });
        assert.strictEqual(dipOne.count, 1);
        const dipCommon = await call('omni:query-dippr-database', { query: 'nonexistent_species_999' });
        assert.ok(dipCommon.count >= 1);

        // Flowsheet IPC object streams & operations + ALL unit types + error branches
        assert.strictEqual((await call('omni:solve-flowsheet', { streams: [null], units: [] })).success, false);
        assert.strictEqual(
          (
            await call('omni:solve-flowsheet', {
              streams: {
                S1: {
                  temperatureC: 25,
                  pressureKPa: 200,
                  molarFlowKmolH: 50,
                  vaporFraction: 0,
                  composition: { benzene: 0.5, toluene: 0.5 }
                }
              },
              operations: [null]
            })
          ).success,
          false
        );
        const fsAll = await call('omni:solve-flowsheet', {
          maxIterations: 15,
          tolerance: 1e-4,
          recycleTearStreams: ['REC'],
          streams: {
            F1: {
              temperatureC: 90,
              pressureKPa: 200,
              molarFlowKmolH: 80,
              vaporFraction: 0,
              composition: { benzene: 0.5, toluene: 0.5 }
            },
            REC: {
              temperatureC: 90,
              pressureKPa: 200,
              molarFlowKmolH: 20,
              vaporFraction: 0,
              composition: { benzene: 0.5, toluene: 0.5 }
            },
            MIX: {
              temperatureC: 90,
              pressureKPa: 200,
              molarFlowKmolH: 100,
              vaporFraction: 0,
              composition: { benzene: 0.5, toluene: 0.5 }
            },
            P_OUT: {
              temperatureC: 90,
              pressureKPa: 400,
              molarFlowKmolH: 100,
              vaporFraction: 0,
              composition: { benzene: 0.5, toluene: 0.5 }
            },
            V_OUT: {
              temperatureC: 88,
              pressureKPa: 150,
              molarFlowKmolH: 100,
              vaporFraction: 0,
              composition: { benzene: 0.5, toluene: 0.5 }
            },
            C_OUT: {
              temperatureC: 110,
              pressureKPa: 300,
              molarFlowKmolH: 100,
              vaporFraction: 1,
              composition: { benzene: 0.5, toluene: 0.5 }
            },
            H_OUT: {
              temperatureC: 95,
              pressureKPa: 250,
              molarFlowKmolH: 100,
              vaporFraction: 0.5,
              composition: { benzene: 0.5, toluene: 0.5 }
            },
            FV: {
              temperatureC: 95,
              pressureKPa: 101.325,
              molarFlowKmolH: 50,
              vaporFraction: 1,
              composition: { benzene: 0.5, toluene: 0.5 }
            },
            FL: {
              temperatureC: 95,
              pressureKPa: 101.325,
              molarFlowKmolH: 50,
              vaporFraction: 0,
              composition: { benzene: 0.5, toluene: 0.5 }
            },
            D_OUT: {
              temperatureC: 80,
              pressureKPa: 101.325,
              molarFlowKmolH: 25,
              vaporFraction: 0,
              composition: { benzene: 0.5, toluene: 0.5 }
            },
            B_OUT: {
              temperatureC: 110,
              pressureKPa: 101.325,
              molarFlowKmolH: 25,
              vaporFraction: 0,
              composition: { benzene: 0.5, toluene: 0.5 }
            },
            PROD: {
              temperatureC: 95,
              pressureKPa: 101.325,
              molarFlowKmolH: 30,
              vaporFraction: 1,
              composition: { benzene: 0.5, toluene: 0.5 }
            }
          },
          operations: [
            { type: 'MIXER', id: 'M1', inlets: ['F1', 'REC'], outlet: 'MIX' },
            { type: 'PUMP', id: 'P1', inlet: 'MIX', outlet: 'P_OUT', dischargePressureKPa: 400 },
            {
              type: 'VALVE',
              id: 'V1',
              inlet: 'P_OUT',
              outlet: 'V_OUT',
              outletPressureKPa: 150,
              jouleThomsonCoeff: 0.01
            },
            {
              type: 'COMPRESSOR',
              id: 'K1',
              inlet: 'V_OUT',
              outlet: 'C_OUT',
              dischargePressureKPa: 300,
              heatCapacityRatio: 1.3,
              polytropicEfficiency: 0.78
            },
            {
              type: 'HEAT_EXCHANGER',
              id: 'E1',
              inlet: 'C_OUT',
              outlet: 'H_OUT',
              outletTemperatureC: 95,
              pressureDropKPa: 50
            },
            {
              type: 'FLASH_SEPARATOR',
              id: 'F1_DRUM',
              feed: 'H_OUT',
              vaporOutlet: 'FV',
              liquidOutlet: 'FL',
              temperatureC: 95,
              pressureKPa: 101.325,
              useDippr: true
            },
            { type: 'SPLITTER', id: 'SP1', inlet: 'FV', outlets: ['REC', 'PROD'], splitFractions: [0.2, 0.8] },
            {
              type: 'DISTILLATION_COLUMN',
              id: 'DC1',
              feed: 'FL',
              distillate: 'D_OUT',
              bottoms: 'B_OUT',
              stageCount: 6,
              feedStage: 3,
              refluxRatio: 2,
              distillateRate: 0.5,
              pressureKPa: 101.325,
              model: 'mesh',
              kValueModel: 'raoult'
            }
          ]
        });
        assert.strictEqual(fsAll.success, true);

        // Water Hammer validation edges
        await assert.rejects(
          () =>
            call('omni:solve-water-hammer-moc', {
              fluidDensity: 998,
              fluidBulkModulus: 2.2e9,
              pipeElasticModulus: 2e11,
              pipeWallThickness: 0.01,
              restraintFactor: 1,
              runMOC: 'bad'
            }),
          /Schema Validation Error/i
        );
        assert.strictEqual(
          (
            await call('omni:solve-water-hammer-moc', {
              fluidDensity: 998,
              fluidBulkModulus: 2.2e9,
              pipeElasticModulus: 2e11,
              pipeWallThickness: 0.01,
              restraintFactor: 1,
              runMOC: false
            })
          ).success,
          false
        );
        assert.strictEqual(
          (
            await call('omni:solve-water-hammer-moc', {
              fluidDensity: 998,
              fluidBulkModulus: 2.2e9,
              pipeElasticModulus: 2e11,
              pipeWallThickness: 0.01,
              restraintFactor: 1,
              pipeInnerDiameter: 0.2,
              runMOC: false
            })
          ).success,
          false
        );
        assert.strictEqual(
          (
            await call('omni:solve-water-hammer-moc', {
              fluidDensity: 998,
              fluidBulkModulus: 2.2e9,
              pipeElasticModulus: 2e11,
              pipeWallThickness: 0.01,
              restraintFactor: 1,
              pipeInnerDiameter: 0.2,
              steadyFlowRate: 0.1,
              runMOC: true
            })
          ).success,
          false
        );
        const whSteady = await call('omni:solve-water-hammer-moc', {
          fluidDensity: 998,
          fluidBulkModulus: 2.2e9,
          pipeElasticModulus: 2e11,
          pipeWallThickness: 0.01,
          restraintFactor: 1,
          pipeInnerDiameter: 0.2,
          steadyFlowRate: 0.1,
          runMOC: false
        });
        assert.strictEqual(typeof whSteady.success, 'boolean');

        // NRTL & eNRTL
        assert.strictEqual((await call('omni:plant-nrtl-activity', {})).success, false);
        const nrtlOk = await call('omni:plant-nrtl-activity', {
          liquidComposition: [0.5, 0.5],
          temperatureK: 320,
          delta_g: [
            [0, 500],
            [300, 0]
          ],
          alpha: [
            [0, 0.3],
            [0.3, 0]
          ]
        });
        assert.strictEqual(nrtlOk.success, true);
        assert.strictEqual((await call('omni:evaluate-enrtl-co2', {})).success, false);

        // Steam properties error branches
        await assert.rejects(() => call('omni:calculate-steam-properties', { temperatureK: NaN, pressureMPa: 1 }));
        await assert.rejects(() => call('omni:calculate-steam-properties', { temperatureK: 400, pressureMPa: NaN }));
        await assert.rejects(() => call('omni:calculate-steam-properties', { temperatureK: 400, pressurePa: NaN }));
        await assert.rejects(() => call('omni:calculate-steam-properties', { temperatureK: 400, pressureBar: NaN }));
        await assert.rejects(() => call('omni:calculate-steam-properties', { temperatureK: 400 }));
        assert.strictEqual(
          (await call('omni:calculate-steam-properties', { temperatureK: 1200, pressureMPa: 60 })).success,
          false
        );

        // P&ID non-studioMode + plantParams variations
        const pidCcppNoStudio = await call('omni:generate-p-id', {
          template: 'lng_ccpp_33mw',
          options: { plantParams: { stgMW: 10 } }
        });
        assert.strictEqual(pidCcppNoStudio.success, true);

        const pidLngNonStudio = await call('omni:generate-p-id', {
          template: 'lng',
          options: { plantParams: { stgMW: 10 } }
        });
        assert.strictEqual(pidLngNonStudio.success, true);

        const pidOilUpgrade = await call('omni:generate-p-id', {
          template: 'oilgas',
          options: { plantParams: { nh3DosingKgH: 45 } }
        });
        assert.strictEqual(pidOilUpgrade.success, true);

        // ASME catalog, 3D piping, CAESAR, PCF
        assert.strictEqual((await call('plant:get-asme-piping-catalog', {})).success, true);
        assert.strictEqual(
          (await call('plant:get-asme-piping-catalog', { nps: '6', classRating: '300', componentType: 'fitting' }))
            .success,
          true
        );
        assert.strictEqual(
          (await call('plant:get-asme-piping-catalog', { nps: '999', schedule: '40' })).success,
          false
        );

        assert.strictEqual((await call('plant:generate-piping-3d-geometry', { type: 'bend', nps: '6' })).success, true);
        assert.strictEqual(
          (
            await call('plant:generate-piping-3d-geometry', {
              type: 'flange',
              nps: '6',
              classRating: '300',
              flangeType: 'SO'
            })
          ).success,
          true
        );
        assert.strictEqual((await call('plant:generate-piping-3d-geometry', { nps: '999' })).success, false);

        assert.strictEqual(
          (
            await call('plant:run-caesar-stress-analysis', {
              analysisType: 'nozzle',
              nozzle: { nps: '4', Fx: 200, Fy: 100, Fz: 100, Mx: 50, My: 50, Mz: 50 }
            })
          ).success,
          true
        );
        assert.strictEqual(
          (
            await call('plant:run-caesar-stress-analysis', {
              analysisType: 'spring',
              support: { operatingLoad_N: 6000, verticalTravel_mm: 10 }
            })
          ).success,
          true
        );
        assert.strictEqual(
          (
            await call('plant:run-caesar-stress-analysis', {
              nps: '99',
              temperature_C: 250,
              pressure_bar: 25,
              Do_m: 0.2,
              t_m: 0.01,
              E_Pa: 195e9,
              alpha_perC: 1.2e-5,
              Sc_Pa: 130e6,
              Sh_Pa: 120e6
            })
          ).success,
          true
        );
        assert.strictEqual((await call('plant:run-caesar-stress-analysis', { Do_m: -0.1, t_m: 0.01 })).success, false);

        const pcfDirect = await call('plant:export-pcf', {
          components: [{ type: 'PIPE', position: [0, 0, 0], ep1: [0, 0, 0], ep2: [500, 0, 0], nps: 4 }],
          options: { isogenHeader: false }
        });
        assert.strictEqual(pcfDirect.success, true);
        assert.strictEqual((await call('plant:export-pcf', { components: [null] })).success, false);
      } finally {
        channelRegistry.clear();
        for (const [ch, entry] of savedRegistry.entries()) {
          channelRegistry.set(ch, entry);
        }
      }
    }
  );

  // =========================================================================
  // 5. pid_engine.js
  // =========================================================================
  check('pid_engine: drawEquipmentSymbol, symbolNozzleTarget, equipmentInternalsSvg & valveSvg matrix', () => {
    const eqTypes = [
      'wellhead',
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
      'air_cooler',
      'storage_tank',
      'produced_water_tank',
      'flare',
      'pig_launcher',
      'pig_receiver',
      'meter_skid',
      'battery_limit',
      'claus_furnace',
      'heat_recovery',
      'whb',
      'incinerator',
      'sulfur_pit',
      'pig_trap',
      'cold_box',
      'mche',
      'blower',
      'gtg',
      'stg',
      'boiler',
      'hrsg',
      'cooling_tower',
      'flare_stack',
      'loading_arm',
      'unknown_eq_type'
    ];
    for (const type of eqTypes) {
      const eq = {
        tag: type === 'battery_limit' ? 'BL-9999' : `EQ-${type.toUpperCase()}`,
        type,
        description: `${type} unit`,
        cx: 200,
        cy: 200,
        nozzles: {
          N1: { side: 'left', offset: 0 },
          N2: { side: 'right', offset: 0 },
          N3: { side: 'top', offset: 0 },
          N4: { side: 'bottom', offset: 0 }
        },
        worldNozzles: {
          N1: [160, 200],
          N2: [240, 200],
          N3: [200, 150],
          N4: [200, 250]
        }
      };
      const out1 = PIDEngine.drawEquipmentSymbol(eq, { inLayout: true, deferText: false });
      assert.ok(out1.includes('<g'));
      const out2 = PIDEngine.drawEquipmentSymbol(eq, { inLayout: false, deferText: true });
      assert.ok(out2.includes('<g'));
    }

    // Special nozzle offset branches for domes, heater_treater skirt, stabilizer reboiler, manifold vents, wellhead, pig traps
    const specialNozzleCases = [
      {
        type: 'wellhead',
        tag: 'WH-1',
        worldNozzles: { N1: [200, 180], N2: [208, 220], N3: [185, 200] },
        nozzles: {
          N1: { side: 'top', offset: 0 },
          N2: { side: 'bottom', offset: 0.2 },
          N3: { side: 'left', offset: 0 }
        }
      },
      {
        type: 'manifold',
        tag: 'MN-1',
        worldNozzles: { N1: [200, 180], N2: [220, 180], N3: [205, 205] },
        nozzles: {
          N1: { side: 'top', offset: 0 },
          N2: { side: 'top', offset: 0.5 },
          N3: { side: 'bottom', offset: 0.1 }
        }
      },
      {
        type: 'heater_treater',
        tag: 'HT-1',
        worldNozzles: { N1: [168, 222], N2: [210, 232] },
        nozzles: { N1: { side: 'left', offset: 0.6 }, N2: { side: 'bottom', offset: 0.2 } }
      },
      {
        type: 'vertical_separator',
        tag: 'VS-1',
        worldNozzles: { N1: [180, 170], N2: [220, 230] },
        nozzles: { N1: { side: 'left', offset: -0.9 }, N2: { side: 'right', offset: 0.9 } }
      },
      {
        type: 'absorption_column',
        tag: 'C-101',
        worldNozzles: { N1: [180, 162], N2: [220, 238], N3: [200, 150], N4: [200, 250] },
        nozzles: {
          N1: { side: 'left', offset: -0.9 },
          N2: { side: 'right', offset: 0.9 },
          N3: { side: 'top', offset: 0 },
          N4: { side: 'bottom', offset: 0 }
        }
      },
      {
        type: 'stabilizer_column',
        tag: 'C-201',
        worldNozzles: { N1: [180, 155], N2: [220, 239], N3: [202, 248], N4: [180, 228] },
        nozzles: {
          N1: { side: 'left', offset: -0.9 },
          N2: { side: 'right', offset: 0.8 },
          N3: { side: 'bottom', offset: 0 },
          N4: { side: 'left', offset: 0.6 }
        }
      },
      {
        type: 'produced_water_tank',
        tag: 'PWT-1',
        worldNozzles: { N1: [205, 178], N2: [216, 178] },
        nozzles: { N1: { side: 'top', offset: 0.1 }, N2: { side: 'top', offset: 0.6 } }
      },
      {
        type: 'pig_launcher',
        tag: 'PL-1',
        worldNozzles: { N1: [165, 200], N2: [165, 206] },
        nozzles: { N1: { side: 'left', offset: 0 }, N2: { side: 'left', offset: 0.3 } }
      },
      {
        type: 'pig_receiver',
        tag: 'PR-1',
        worldNozzles: { N1: [235, 200], N2: [235, 206] },
        nozzles: { N1: { side: 'right', offset: 0 }, N2: { side: 'right', offset: 0.3 } }
      },
      {
        type: 'battery_limit',
        tag: 'BL-X',
        isBoundary: true,
        toUnit: 'Unit 200 Very Long Title Here',
        description: 'To Unit 200',
        worldNozzles: { N1: [220, 204] },
        nozzles: { N1: { side: 'right', offset: 0.4 } }
      }
    ];
    for (const sc of specialNozzleCases) {
      PIDEngine.drawEquipmentSymbol({ cx: 200, cy: 200, ...sc }, { inLayout: true, deferText: false });
    }
    assert.strictEqual(PIDEngine.drawEquipmentSymbol(null), '');

    // Internals: reactor catalyst beds + exchanger non-circular bundle + trim busy-nozzles
    PIDEngine.drawEquipmentSymbol(
      { tag: 'R-1001', type: 'reactor', description: 'catalyst reactor bed', cx: 200, cy: 200 },
      {}
    );
    PIDEngine.drawEquipmentSymbol(
      { tag: 'E-3002', type: 'kettle_reboiler', description: 'reboiler bundle', cx: 200, cy: 200 },
      {}
    );
    PIDEngine.drawEquipmentSymbol(
      {
        tag: 'V-999',
        type: 'vertical_separator',
        description: 'separator drum',
        cx: 200,
        cy: 200,
        nozzles: [
          { id: 'N1', side: 'left', offset: 0 },
          { id: 'N2', side: 'right', offset: 0 },
          { id: 'N3', side: 'top', offset: -0.1 },
          { id: 'N4', side: 'left', offset: 0.25 }
        ]
      },
      {}
    );

    // Valve types & actuators at 0 and 90 degrees and mirrored
    const vTypes = [
      'gate',
      'manual',
      'globe',
      'ball',
      'plug',
      'butterfly',
      'needle',
      'diaphragm',
      'check',
      'control',
      'fcv',
      'pcv',
      'lcv',
      'tcv',
      'jtv',
      'sdv',
      'esdv',
      'bdv',
      'xv',
      'mov',
      'psv',
      'prv',
      'tsv',
      'angle',
      'three_way',
      'spectacle_blind',
      'bsv',
      'other'
    ];
    const acts = [
      'hand',
      'manual-wheel',
      'motor',
      'pneumatic',
      'diaphragm',
      'pneumatic-fo',
      'pneumatic-fc',
      'spring',
      'hydraulic',
      'solenoid',
      'lever',
      null
    ];
    for (const vt of vTypes) {
      PIDEngine.valveSvg({ tag: `V-${vt}`, type: vt, actuator: null, angle: 0, turnSign: 1, x: 100, y: 100 });
      PIDEngine.valveSvg({ tag: `V2-${vt}`, type: vt, actuator: null, angle: 90, turnSign: -1, x: 100, y: 100 });
    }
    for (const act of acts) {
      PIDEngine.valveSvg({ tag: `VA-${act}`, type: 'control', actuator: act, angle: 90, turnSign: 1, x: 100, y: 100 });
    }
  });

  check(
    'pid_engine: inferTargetSheetIndex, inferChemicalFromService, inferMaterialSpec, validateConfig & createPID',
    () => {
      const blTags = [
        'BL-1000',
        'BL-1001',
        'BL-1002',
        'BL-2000',
        'BL-2001',
        'BL-2002',
        'BL-3000',
        'BL-3001',
        'BL-3002',
        'BL-3500',
        'BL-3501',
        'BL-3502',
        'BL-4000',
        'BL-4001',
        'BL-4002',
        'BL-4003',
        'BL-5000',
        'BL-5001',
        'BL-5002',
        'BL-5003',
        'BL-6000',
        'BL-6001',
        'BL-6002',
        'BL-7000',
        'BL-7001',
        'BL-7002',
        'BL-8000',
        'BL-8001',
        'BL-9000',
        'BL-9001',
        'BL-9500'
      ];
      for (const tag of blTags) {
        assert.strictEqual(typeof PIDEngine.inferTargetSheetIndex({ tag }), 'number');
      }
      for (const dwg of [
        'U-10',
        'U-20',
        'U-30',
        'U-35',
        'U-40',
        'U-50',
        'U-60',
        'U-70',
        'U-80',
        'U-90',
        'U-95',
        'A-100',
        'A-200',
        'A-300',
        'A-400',
        'A-500',
        'OTHER'
      ]) {
        assert.strictEqual(typeof PIDEngine.inferTargetSheetIndex({ tag: 'BL-X', toDwg: dwg }), 'number');
      }
      assert.strictEqual(PIDEngine.inferTargetSheetIndex({ targetSheetIndex: 4 }), 4);

      const services = [
        ['Molten Sulfur', 'L-301'],
        ['SCOT Tail', 'L-351'],
        ['Tail Gas', 'L-302'],
        ['Furnace Gas', 'L-303'],
        ['Acid Gas', 'L-201'],
        ['Rich Amine', 'L-202'],
        ['Lean Amine', 'L-203'],
        ['Amine', 'L-204'],
        ['THT Odorant', 'L-2011'],
        ['NaOCl', 'L-6001'],
        ['Ammonia', 'L-4008'],
        ['Flare', 'L-951'],
        ['Seawater', 'L-6002'],
        ['Vacuum Exhaust Steam', 'L-5002'],
        ['LP Steam', 'L-4006'],
        ['Demin', 'L-6003'],
        ['BFW', 'L-5009'],
        ['Hotwell Condensate', 'L-5004'],
        ['Exhaust Gas', 'L-4003'],
        ['Intake Air', 'L-4002'],
        ['Fuel Gas', 'L-3006'],
        ['LNG', 'L-1001'],
        ['BOG', 'L-1004'],
        ['Mixed Refrigerant', 'L-601'],
        ['Propane', 'L-602'],
        ['Filtered Feed', 'L-101'],
        ['Sour Gas', 'L-102'],
        ['Dry Gas', 'L-401'],
        ['Regen Gas', 'L-402'],
        ['Spent Regen', 'L-403'],
        ['Sales Gas', 'L-801'],
        ['Deethanizer', 'L-501'],
        ['Depropanizer', 'L-502'],
        ['NGL Feed', 'L-503'],
        ['Condensate', 'L-504'],
        ['NGL', 'L-505'],
        ['HP Steam', 'L-901'],
        ['Steam', 'L-902'],
        ['Cooling Water', 'L-952'],
        ['Crude Wellfluid', 'L-103'],
        ['Nitrogen', 'L-953'],
        ['Instrument Air', 'L-954'],
        ['Produced Water', 'L-955'],
        ['', 'L-1005'],
        ['', 'L-2005'],
        ['', 'L-3005'],
        ['', 'L-4005'],
        ['', 'L-5005'],
        ['', 'L-6005'],
        ['', 'L-105'],
        ['', 'L-205'],
        ['', 'L-305'],
        ['', 'L-355'],
        ['', 'L-405'],
        ['', 'L-505'],
        ['', 'L-605'],
        ['', 'L-705'],
        ['', 'L-805'],
        ['', 'L-905'],
        ['', 'L-955'],
        ['Process', 'L-X'],
        ['Custom', 'L-X'],
        ['', '']
      ];
      for (const [svc, ln] of services) {
        assert.ok(PIDEngine.inferChemicalFromService(svc, ln, '150'));
      }
      for (const [mat, t] of [
        ['LTCS', 0],
        ['9NI', -160],
        ['DS', 25],
        ['DSS', 25],
        ['CM', 400],
        ['SS316L', 25],
        ['SS304L', -50],
        ['SS304L', 25],
        ['CS', 25],
        ['INCONEL', 500]
      ]) {
        assert.ok(PIDEngine.inferMaterialSpec(mat, '150', t));
      }

      const pid = new PIDEngine();
      // Comprehensive validateConfig error + warning coverage
      const badCfg = {
        project: { name: 'Bad', number: 'P-0', revision: '1', date: '2026-01-01' },
        areas: [
          { id: 'A-1', name: 'No Equip' },
          {
            id: 'A-2',
            name: 'Bad Items',
            equipment: [
              { type: 'pump' },
              {
                tag: 'V-1',
                type: 'vertical_separator',
                x: 0,
                y: 0,
                nozzles: [{ id: 'N1', side: 'left' }],
                inletNozzles: ['MISSING'],
                ventNozzles: ['N1']
              },
              { tag: 'V-1', type: 'bad_type', x: -5, y: -5, nozzles: [] },
              { tag: 'V-2', type: 'pump', x: NaN, y: Infinity, nozzles: [] }
            ]
          }
        ],
        lines: [
          {},
          { lineNumber: 'BAD-LINE', from: {}, to: {}, service: 'oil hydrocarbon', sizeIn: 30, class: '999' },
          {
            lineNumber: 'L-101-04-CS-150-N',
            from: { tag: 'GHOST' },
            to: { tag: 'V-1', nozzle: 'NO_NZ' },
            sizeIn: 4,
            material: 'CS',
            class: '150'
          },
          {
            lineNumber: 'L-101-04-CS-150-N',
            from: { tag: 'V-1', nozzle: 'NO_NZ' },
            to: { tag: 'GHOST2' },
            sizeIn: 4,
            material: 'CS',
            class: '150'
          }
        ],
        instruments: [
          {},
          { tag: 'PT-1', location: 'outerspace', connectedTo: { tag: 'V-1', nozzle: 'NO_NZ' } },
          { tag: 'PT-1', connectedTo: { tag: 'GHOST' } },
          { tag: 'PT-2' }
        ],
        valves: [
          {},
          { tag: 'HV-1', type: 'bad_v', actuator: 'weird_act', lineNumber: 'NO_LINE' },
          { tag: 'HV-1', type: 'psv', lineNumber: 'L-101-04-CS-150-N' },
          { tag: 'PSV-2', type: 'psv', setPressureBarg: -5, lineNumber: 'BAD-LINE' }
        ],
        controlLoops: [
          {},
          { loopTag: 'LP-1', type: 'weird_loop' },
          { loopTag: 'LP-1', sensorTag: 'NO_S', controllerTag: 'NO_C', finalElementTag: 'NO_V' }
        ]
      };
      const badRes = pid.createPID(badCfg);
      assert.strictEqual(badRes.success, false);
      assert.ok(badRes.validation.errors.length > 10);
      assert.ok(badRes.validation.warnings.length > 5);

      // Valid multi-area P&ID hitting cross-area valves (psv & control), flowRateKgH, 2-phase vaporFraction, long service, cascade/ratio loops, grid off, >44 lines
      const areas = [
        {
          id: 'A-100',
          name: 'Area 100',
          order: 1,
          equipment: [
            {
              tag: 'V-101',
              type: 'vertical_separator',
              description: 'Very long separator service',
              nozzles: [
                { id: 'N1', side: 'left', offset: 0 },
                { id: 'N2', side: 'right', offset: 0 },
                { id: 'N3', side: 'top', offset: 0 }
              ]
            },
            {
              tag: 'P-101',
              type: 'pump',
              description: 'Feed Pump',
              nozzles: [
                { id: 'N1', side: 'left', offset: 0 },
                { id: 'N2', side: 'right', offset: 0 }
              ]
            }
          ]
        },
        {
          id: 'A-200',
          name: 'Area 200',
          order: 2,
          equipment: [
            {
              tag: 'E-201',
              type: 'heat_exchanger',
              description: 'Process Exchanger',
              nozzles: [
                { id: 'N1', side: 'left', offset: 0 },
                { id: 'N2', side: 'right', offset: 0 }
              ]
            },
            {
              tag: 'V-201',
              type: 'horizontal_vessel',
              description: 'Surge Drum',
              nozzles: [
                { id: 'N1', side: 'left', offset: 0 },
                { id: 'N2', side: 'right', offset: 0 }
              ]
            }
          ]
        }
      ];
      const lines = [
        {
          lineNumber: 'L-1001-06-CS-150-IH',
          from: { tag: 'V-101', nozzle: 'N2' },
          to: { tag: 'P-101', nozzle: 'N1' },
          sizeIn: 6,
          material: 'CS',
          class: '150',
          service: 'Multiphase Crude Feed Process Stream',
          flowRateKgH: 5200,
          operatingPressureBarg: 10,
          operatingTemperatureC: 45,
          vaporFraction: 0.4,
          streamNumber: 1
        },
        {
          lineNumber: 'L-1002-04-CS-300-IH',
          from: { tag: 'P-101', nozzle: 'N2' },
          to: { tag: 'E-201', nozzle: 'N1' },
          sizeIn: 4,
          material: 'CS',
          class: '300',
          service: 'Cross Area Feed',
          flowRateKgH: 5200,
          operatingPressureBarg: 25,
          operatingTemperatureC: 50,
          vaporFraction: 0.0,
          streamNumber: 2
        },
        {
          lineNumber: 'L-1003-04-SS-150-C',
          from: { tag: 'V-101', nozzle: 'N3' },
          to: { tag: 'V-201', nozzle: 'N1' },
          sizeIn: 4,
          material: 'SS',
          class: '150',
          service: 'Overhead Vapor Relief Line',
          flowRateTH: 1.5,
          operatingPressureBarg: 10,
          operatingTemperatureC: 40,
          vaporFraction: 1.0,
          streamNumber: 3
        }
      ];
      for (let k = 4; k <= 48; k++) {
        lines.push({
          lineNumber: `L-${1000 + k}-02-CS-150-N`,
          from: { tag: 'E-201', nozzle: 'N2' },
          to: { tag: 'V-201', nozzle: 'N2' },
          sizeIn: 2,
          material: 'CS',
          class: '150',
          service: `Auxiliary Line ${k}`,
          operatingPressureBarg: 5,
          operatingTemperatureC: 30,
          streamNumber: k
        });
      }
      const multiCfg = {
        project: { name: 'Multi Test', number: 'MT-01', revision: '0', date: '2026-11-19' },
        options: { showGrid: false, padInches: 0.3 },
        areas,
        lines,
        valves: [
          {
            tag: 'FCV-101',
            type: 'control',
            actuator: 'pneumatic-fo',
            lineNumber: 'L-1002-04-CS-300-IH',
            sizeIn: 4,
            positionRatio: 0.5
          },
          {
            tag: 'PSV-101',
            type: 'psv',
            actuator: 'spring',
            setPressureBarg: 16,
            lineNumber: 'L-1003-04-SS-150-C',
            sizeIn: 4
          },
          { tag: 'HV-101', type: 'manual', actuator: 'hand', lineNumber: 'L-1001-06-CS-150-IH', sizeIn: 6 }
        ],
        instruments: [
          {
            tag: 'FT-10001',
            firstLetter: 'F',
            modifier: 'T',
            location: 'local',
            connectedTo: { tag: 'V-101', nozzle: 'N1' }
          },
          {
            tag: 'FIC-10001',
            firstLetter: 'F',
            modifier: 'IC',
            location: 'panel',
            connectedTo: { tag: 'V-101', nozzle: 'N1' }
          },
          {
            tag: 'PT-20001',
            firstLetter: 'P',
            modifier: 'T',
            location: 'field',
            connectedTo: { tag: 'E-201', nozzle: 'N1' }
          },
          {
            tag: 'PIC-20001',
            firstLetter: 'P',
            modifier: 'IC',
            location: 'dcs',
            connectedTo: { tag: 'E-201', nozzle: 'N2' }
          }
        ],
        controlLoops: [
          {
            loopTag: 'LP-1',
            type: 'cascade',
            sensorTag: 'FT-10001',
            controllerTag: 'FIC-10001',
            finalElementTag: 'FCV-101'
          },
          {
            loopTag: 'LP-2',
            type: 'ratio',
            sensorTag: 'PT-20001',
            controllerTag: 'PIC-20001',
            finalElementTag: 'HV-101'
          }
        ]
      };
      const mRes = pid.createPID(multiCfg);
      assert.strictEqual(mRes.success, true);
      assert.ok(mRes.sheets.length === 2);
      const vec = pid.vectorizeSchedule(mRes.schedule);
      assert.ok(vec.equipmentCsv.includes('V-101'));

      // Also test full templates + studio packages
      const oilPkg = pid.createStudioPackage('oilgas');
      assert.strictEqual(oilPkg.success, true);
      const lngPkg = pid.createStudioPackage('lng');
      assert.strictEqual(lngPkg.success, true);
    }
  );

  // =========================================================================
  // 6. pid_studio_ui.js (Comprehensive Interactive Studio, DOM, Drag, Edit, Shortcuts)
  // =========================================================================
  await checkAsync(
    'pid_studio_ui: full workstation lifecycle, menus, drag, inspector, shortcuts, color modes, upgrade',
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
      const downloads = [];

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

        const ribbonBtn = new FakeElement('button', 'ribbon-btn-pid');
        ribbonBtn.classList.add('active', 'pressed');
        const mainThemeBtn = new FakeElement('button', 'btn-theme-toggle');
        const mainThemeSpan = new FakeElement('span');
        mainThemeBtn.appendChild(mainThemeSpan);

        byId.set('modal-pid-studio', modal);
        byId.set('pid-container', container);
        byId.set('ribbon-btn-pid', ribbonBtn);
        byId.set('btn-theme-toggle', mainThemeBtn);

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
            const list = docListeners.get(type) || [];
            docListeners.set(
              type,
              list.filter((f) => f !== fn)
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
            const list = winListeners.get(type) || [];
            winListeners.set(
              type,
              list.filter((f) => f !== fn)
            );
          },
          __OMNI_TEST_MODE__: false
        };

        global.DOMParser = class FakeDOMParser {
          parseFromString(str) {
            if (typeof str === 'string' && str.includes('THROW_PARSER')) {
              throw new Error('Synthetic parse boom');
            }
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
        global.URL = {
          createObjectURL: (blob) => {
            downloads.push(blob);
            return 'blob:fake-url';
          },
          revokeObjectURL: () => {}
        };

        ui = new PIDStudioUI('pid-container');
        ui.render();

        // 1. All _createSvgIcon variants
        for (const iconName of [
          'clear',
          'zoomout',
          '100%',
          'inspector',
          'schedule',
          'sun',
          'disk',
          'eye',
          'print',
          'download',
          'catalog',
          'pan-down',
          'pan-up',
          'pan-left',
          'pan-right',
          'center',
          'restore',
          'unknown_icon_fallback'
        ]) {
          assert.ok(ui._createSvgIcon(iconName, 16));
        }

        // 2. Empty state downloads with mock omniEngAPI.generatePID
        const pidEngine = new PIDEngine();
        const ccppPkg = pidEngine.createStudioPackage('lng_ccpp_33mw');
        const oilPkg = pidEngine.createStudioPackage('oilgas');

        global.window.omniEngAPI = {
          generatePID: async ({ template }) => {
            if (template === 'throw_err') throw new Error('IPC down');
            if (template === 'fail_pkg') {
              return {
                success: false,
                sheets: [],
                schedule: {},
                validation: { errors: ['Bad config'], warnings: ['Warn 1'] },
                note: 'Fail note'
              };
            }
            return template === 'oilgas'
              ? {
                  success: true,
                  sheets: oilPkg.sheets,
                  schedule: oilPkg.schedule,
                  validation: oilPkg.validation,
                  note: 'OilGas note'
                }
              : {
                  success: true,
                  sheets: ccppPkg.sheets,
                  schedule: ccppPkg.schedule,
                  validation: ccppPkg.validation,
                  note: 'CCPP note'
                };
          }
        };

        await ui.downloadSvg();
        await ui.generate('fail_pkg');
        ui.elements.templateSelect.value = 'lng';
        ui.sheets = [];
        ui.schedule = { equipment: [], lines: [], instruments: [], valves: [], controlLoops: [] };
        ui.svgNode = null;
        await ui.downloadCsv();
        ui.sheets = [];
        ui.schedule = { equipment: [], lines: [], instruments: [], valves: [], controlLoops: [] };
        await ui.downloadBomTxt();
        ui.sheets = [];
        ui.validation = null;
        await ui.downloadValidationTxt();
        // Blank-first contract: exports never auto-generate. Only the first
        // download (against the previously generated package) produces a file;
        // the three empty-sheet exports above must not trigger generation.
        assert.strictEqual(downloads.length, 1);

        await ui.generate('throw_err');
        assert.ok(ui.elements.status.textContent.includes('IPC down'));

        // 3. Load multi-sheet CCPP package & exercise sheet switching + bad SVGs
        await ui.generate('lng_ccpp_33mw');
        assert.ok(ui.sheets.length >= 6);
        assert.ok(ui.svgNode);

        // Show sheet with missing SVG, bad XML, parser throw, then restore sheet 0
        ui.sheets.push({ sheetNumber: 99, title: 'Empty', svg: null });
        ui._showSheet(ui.sheets.length - 1);
        ui.sheets.push({ sheetNumber: 100, title: 'BadRoot', svg: '<not-svg/>' });
        ui._showSheet(ui.sheets.length - 1);
        ui.sheets.push({ sheetNumber: 101, title: 'Throw', svg: 'THROW_PARSER' });
        ui._showSheet(ui.sheets.length - 1);
        ui.sheets.splice(-3, 3);
        ui._showSheet(1);
        ui._showSheet(0);

        // 4. All menus, flyouts, layers popover, symbols catalog, dock, theme, maximize
        ui.elements.menuFile.querySelector('.pid-menu-trigger').click();
        assert.strictEqual(ui.elements.menuFile.classList.contains('open'), true);
        for (const fn of docListeners.get('click') || []) {
          fn({ target: { nodeType: 3, parentElement: ui.container } });
        }
        assert.strictEqual(ui.elements.menuFile.classList.contains('open'), false);

        // Open flyout carets & place items via flyout buttons
        const flyouts = container.querySelectorAll('.pid-tool-flyout-caret');
        flyouts.forEach((caret) => caret.click());
        const flyoutItems = container.querySelectorAll('.pid-flyout-item');
        assert.ok(flyoutItems.length > 0);
        flyoutItems[0].click();

        // Click catalog tabs & insert multiple catalog types
        ui.elements.btnLayers.click();
        const layerInputs = ui.elements.layersPopover.querySelectorAll('input');
        for (const chk of layerInputs) {
          chk.checked = false;
          chk.dispatchEvent({ type: 'change' });
          chk.checked = true;
          chk.dispatchEvent({ type: 'change' });
        }

        ui.elements.btnSymbols.click();
        const catTabs = ui.elements.symbolsPopover.querySelectorAll('.pid-catalog-tab-btn');
        catTabs.forEach((tb) => tb.click());
        for (const itemBtn of ui.elements.symbolsPopover.querySelectorAll('.pid-catalog-item').slice(0, 12)) {
          itemBtn.click();
        }
        ui._insertCatalogItem('valves', { name: 'PSV', type: 'psv' });
        ui._insertCatalogItem('valves', { name: 'ESDV', type: 'esdv' });
        ui._insertCatalogItem('valves', { name: 'BDV', type: 'bdv' });
        ui._insertCatalogItem('valves', { name: 'Control', type: 'control_valve' });
        ui._insertCatalogItem('valves', { name: 'MOV', type: 'mov' });
        ui._insertCatalogItem('static', { name: 'Tank', type: 'storage_tank' });
        ui._insertCatalogItem('static', { name: 'Flare', type: 'flare_stack' });
        ui._insertCatalogItem('rotating', { name: 'Compressor', type: 'centrifugal_compressor' });

        // _placeFromDropdown subtypes
        for (const [c, sub] of [
          ['valve', 'CONTROL'],
          ['valve', 'MOV'],
          ['valve', 'GATE'],
          ['inst', 'ORIFICE'],
          ['inst', 'RADAR_LEVEL'],
          ['inst', 'THERMOCOUPLE'],
          ['inst', 'DCS'],
          ['inst', 'PLC'],
          ['equip', 'PUMP_CENTRIFUGAL'],
          ['equip', 'COMPRESSOR_CENTRIFUGAL'],
          ['equip', 'TURBO_EXPANDER'],
          ['equip', 'COLUMN'],
          ['equip', 'EXCHANGER'],
          ['equip', 'FIRED_HEATER'],
          ['equip', 'STORAGE_TANK'],
          ['equip', 'FILTER'],
          ['equip', 'DRUM_V']
        ]) {
          ui._placeFromDropdown(c, sub);
        }

        // Clutter buttons & dock tabs & theme & maximize
        ui.elements.btnCleanIsa.click();
        ui.elements.btnCalloutCards.click();
        ui.elements.btnStreamDiamonds.click();
        ui.elements.btnInstrumentBridles.click();
        ui.elements.btnDeoverlapLabels.click();
        ui.elements.btnRecleanSheet.click();

        ui.elements.dockTabValidation.click();
        ui.elements.dockTabSchedule.click();
        ui._toggleTheme();
        ui._toggleTheme();
        ui._toggleMaximize();
        ui._toggleDock();
        await new Promise((r) => setTimeout(r, 85));
        ui._toggleDock();
        ui._toggleMaximize();
        await new Promise((r) => setTimeout(r, 85));

        // Schedule category tabs, filter matching & empty filter, row click
        for (const tab of ui.elements.scheduleTabs.querySelectorAll('.pid-schedule-tab')) {
          tab.click();
        }
        ui.elements.filterInput.value = 'ZZZZ_NONEXISTENT';
        ui.elements.filterInput.dispatchEvent({ type: 'input' });
        ui.elements.filterInput.value = '';
        ui.elements.filterInput.dispatchEvent({ type: 'input' });
        const firstRow = ui.elements.scheduleBody.querySelector('tr[data-row-tag]');
        if (firstRow) firstRow.click();

        // 5. All 7 Color-By modes + _describeLineDetails fluid & material regexes
        for (const mode of ['service', 'chemical', 'material', 'category', 'pressure', 'safety', 'standard']) {
          ui.elements.colorModeSelect.value = mode;
          ui.elements.colorModeSelect.dispatchEvent({ type: 'change' });
        }
        for (const ln of [
          {
            lineNumber: 'L-W1',
            service: 'Wellfluid Crude Oil',
            material: 'SS304L',
            class: '150',
            from: 'A',
            to: 'B',
            operatingPressureBarg: 5,
            operatingTemperatureC: 30,
            flowRateTH: 10
          },
          { lineNumber: 'L-W2', service: 'Sour Feed Gas H2S', material: 'SS316L', class: 'ASME 600#' },
          { lineNumber: 'L-W3', service: 'Sweet Sales Gas', material: 'LTCS' },
          { lineNumber: 'L-W4', service: 'Acid Gas to SRU' },
          { lineNumber: 'L-W5', service: 'Rich MDEA Amine' },
          { lineNumber: 'L-W6', service: 'Liquefied LNG' },
          { lineNumber: 'L-W7', service: 'Mixed Refrigerant MR' },
          { lineNumber: 'L-W8', service: 'Propane C3' },
          { lineNumber: 'L-W9', service: 'NGL Condensate' },
          { lineNumber: 'L-W10', service: 'Flare Relief' },
          { lineNumber: 'L-W11', service: 'Cooling Water H2O' },
          { lineNumber: 'L-W12', service: 'HP Steam' },
          { lineNumber: 'L-W13', service: 'Nitrogen N2' },
          { lineNumber: 'L-W14', service: 'Instrument Air' },
          { lineNumber: 'L-W15', service: 'Process' },
          { lineNumber: 'L-W16', chemical: 'Process Stream' }
        ]) {
          assert.ok(ui._describeLineDetails(ln).chemical);
        }

        // 6. Dragging: symbol with connected polyline + path with bridge hop + linked texts & nozzle dots, callout-pill, redline, stream-diamond, annotation text
        ui._setMode('select');
        const eqTest = ui.currentData.equipment[0];
        const eqEl =
          ui.svgNode.querySelector(`[data-tag="${eqTest.tag}"]`) || ui.svgNode.querySelector(`[id="eq-${eqTest.tag}"]`);
        if (eqEl) {
          // Add a synthetic bridge-hop path line connected to eqTest.tag and a linked direct text
          const hopPath = ui._createSvgEl('path', {
            id: 'line-L-SYN-HOP',
            'data-line-number': 'L-SYN-HOP',
            'data-from': eqTest.tag,
            'data-to': 'NONE',
            d: 'M 200,200 L 240,200 A 3 3 0 0 1 246 200 L 280,200'
          });
          ui.svgNode.appendChild(hopPath);
          const directTxt = ui._createSvgEl(
            'text',
            { x: Number(eqTest.x || 200), y: Number(eqTest.y || 200) + 10 },
            eqTest.tag
          );
          ui.svgNode.appendChild(directTxt);

          const rect = ui.elements.previewHost.getBoundingClientRect();
          const startClientX = rect.left + (eqTest.x || 200) * ui.zoom + ui.panX;
          const startClientY = rect.top + (eqTest.y || 200) * ui.zoom + ui.panY;
          ui.elements.previewHost.dispatchEvent({
            type: 'mousedown',
            button: 0,
            target: eqEl,
            clientX: startClientX,
            clientY: startClientY
          });
          for (const fn of winListeners.get('mousemove') || [])
            fn({ clientX: startClientX + 25, clientY: startClientY + 15 });
          for (const fn of winListeners.get('mouseup') || [])
            fn({ clientX: startClientX + 25, clientY: startClientY + 15 });
          assert.strictEqual(ui._moveElementTo(eqTest.tag, 350, 260), true);
          assert.strictEqual(ui._moveElementTo('NONEXISTENT_TAG', 100, 100), false);
        }

        // Drag callout pill, stream diamond (<g> and bare <polygon>), redline, annotation text
        const pillEl = ui.svgNode.querySelector('.pid-line-callout-pill');
        if (pillEl) {
          ui.elements.previewHost.dispatchEvent({
            type: 'mousedown',
            button: 0,
            target: pillEl,
            clientX: 250,
            clientY: 200
          });
          for (const fn of winListeners.get('mousemove') || []) fn({ clientX: 280, clientY: 220 });
          for (const fn of winListeners.get('mouseup') || []) fn({ clientX: 280, clientY: 220 });
        }
        const diamondEl = ui.svgNode.querySelector('.pid-stream-diamond');
        if (diamondEl) {
          ui.elements.previewHost.dispatchEvent({
            type: 'mousedown',
            button: 0,
            target: diamondEl,
            clientX: 250,
            clientY: 200
          });
          for (const fn of winListeners.get('mousemove') || []) fn({ clientX: 270, clientY: 215 });
          for (const fn of winListeners.get('mouseup') || []) fn({ clientX: 270, clientY: 215 });
        }
        // Bare polygon stream-diamond sibling to text
        const bareWrap = ui._createSvgEl('g', { class: 'pid-lines' });
        const barePoly = ui._createSvgEl('polygon', {
          class: 'pid-stream-diamond',
          points: '100,97 104,100 100,103 96,100'
        });
        const bareTxt = ui._createSvgEl('text', { class: 'pid-stream-diamond', x: '100', y: '101' }, '99');
        bareWrap.append(barePoly, bareTxt);
        ui.svgNode.appendChild(bareWrap);
        ui.elements.previewHost.dispatchEvent({
          type: 'mousedown',
          button: 0,
          target: barePoly,
          clientX: 200,
          clientY: 150
        });
        for (const fn of winListeners.get('mousemove') || []) fn({ clientX: 220, clientY: 165 });
        for (const fn of winListeners.get('mouseup') || []) fn({ clientX: 220, clientY: 165 });

        const annTxt = ui.svgNode.querySelector('.pid-plot-annotations text');
        if (annTxt) {
          annTxt.setAttribute('transform', 'rotate(-90 200 200)');
          ui.elements.previewHost.dispatchEvent({
            type: 'mousedown',
            button: 0,
            target: annTxt,
            clientX: 250,
            clientY: 200
          });
          for (const fn of winListeners.get('mousemove') || []) fn({ clientX: 270, clientY: 215 });
          for (const fn of winListeners.get('mouseup') || []) fn({ clientX: 270, clientY: 215 });
          // Test Annotation Text Inspector apply & delete
          ui._renderAnnotationTextInspector(annTxt);
          const lblInp = ui.elements.inspectorBody.querySelector('#pid-inspect-label-text');
          if (lblInp) lblInp.value = 'UPDATED_LABEL';
          const btnApp = ui.elements.inspectorBody.querySelector('.pid-btn-apply-inspect');
          if (btnApp) btnApp.click();
          const btnDel = ui.elements.inspectorBody.querySelector('.pid-btn-delete-inspect');
          if (btnDel) btnDel.click();
        }

        // Redlines add, drag, inspect edit, inspect delete, multi-sheet clear
        ui._setMode('redline');
        ui.elements.previewHost.dispatchEvent({
          type: 'mousedown',
          button: 0,
          target: ui.svgNode,
          clientX: 300,
          clientY: 220
        });
        const rlEl = ui.svgNode.querySelector('.pid-redline-callout');
        assert.ok(rlEl);
        ui._setMode('select');
        ui.elements.previewHost.dispatchEvent({
          type: 'mousedown',
          button: 0,
          target: rlEl,
          clientX: 300,
          clientY: 220
        });
        for (const fn of winListeners.get('mousemove') || []) fn({ clientX: 325, clientY: 245 });
        for (const fn of winListeners.get('mouseup') || []) fn({ clientX: 325, clientY: 245 });
        ui.svgNode.dispatchEvent({ type: 'click', target: rlEl });
        const rlInp = ui.elements.inspectorBody.querySelector('#pid-inspect-redline-text');
        if (rlInp) rlInp.value = 'Check flange rating';
        const rlSave = ui.elements.inspectorBody.querySelector('.pid-btn-apply-inspect');
        if (rlSave) rlSave.click();
        const rlDel = ui.elements.inspectorBody.querySelector('.pid-btn-delete-inspect');
        if (rlDel) rlDel.click();
        ui._addRedline(150, 150, 'Note 2');
        ui._clearRedlines();

        // 7. Box Zoom, Measure Mode, Pipe Connect Mode, Wheel, Keyboard Shortcuts
        ui._setMode('boxzoom');
        ui.elements.previewHost.dispatchEvent({
          type: 'mousedown',
          button: 0,
          target: ui.svgNode,
          clientX: 200,
          clientY: 150
        });
        for (const fn of winListeners.get('mousemove') || []) fn({ clientX: 380, clientY: 290 });
        for (const fn of winListeners.get('mouseup') || []) fn({ clientX: 380, clientY: 290 });

        ui._setMode('measure');
        ui.elements.previewHost.dispatchEvent({
          type: 'mousedown',
          button: 0,
          target: ui.svgNode,
          clientX: 200,
          clientY: 150
        });
        ui.elements.previewHost.dispatchEvent({
          type: 'mousedown',
          button: 0,
          target: ui.svgNode,
          clientX: 320,
          clientY: 250
        });
        ui._renderMeasurementOnSvg({ x1: 10, y1: 10, x2: 50, y2: 50 });

        // Wheel events: ctrlKey, shiftKey, discrete wheel in select mode, trackpad pan
        ui._setMode('select');
        ui.elements.previewHost.dispatchEvent({
          type: 'wheel',
          ctrlKey: true,
          deltaY: -100,
          clientX: 400,
          clientY: 300
        });
        ui.elements.previewHost.dispatchEvent({
          type: 'wheel',
          shiftKey: true,
          deltaX: 0,
          deltaY: 50,
          clientX: 400,
          clientY: 300
        });
        ui.elements.previewHost.dispatchEvent({
          type: 'wheel',
          deltaMode: 1,
          deltaX: 0,
          deltaY: -40,
          wheelDeltaY: 120,
          clientX: 400,
          clientY: 300
        });
        ui.elements.previewHost.dispatchEvent({
          type: 'wheel',
          deltaMode: 0,
          deltaX: 15,
          deltaY: 25,
          clientX: 400,
          clientY: 300
        });

        // Minimap toggle + jump
        ui._toggleMinimap();
        ui.elements.minimap.dispatchEvent({ type: 'click', clientX: 140, clientY: 90 });
        ui._toggleMinimap();

        // Pipe connect via click & direct API
        ui._setMode('pipe');
        const eqA = ui.currentData.equipment[0];
        const eqB = ui.currentData.equipment[1] || ui.currentData.equipment[0];
        const elA = ui.svgNode.querySelector(`[data-tag="${eqA.tag}"]`);
        const elB = ui.svgNode.querySelector(`[data-tag="${eqB.tag}"]`);
        if (elA && elB && eqA !== eqB) {
          ui.elements.previewHost.dispatchEvent({
            type: 'mousedown',
            button: 0,
            target: elA,
            clientX: 200,
            clientY: 150
          });
          ui.elements.previewHost.dispatchEvent({
            type: 'mousedown',
            button: 0,
            target: elB,
            clientX: 400,
            clientY: 250
          });
        }
        // Proximity resolve without svg target
        ui.connectEquipmentPipe({ tag: eqA.tag, nozzle: 'N3' }, { tag: eqB.tag, nozzle: 'N4' }, { sizeIn: 6 });
        ui._resolvePipeEndpoint(ui.svgNode, (eqA.x || 200) + 5, (eqA.y || 200) + 1);

        // 8. Inspector edits, pipeline inspector, duplicate, delete, forms
        const firstLine = ui.currentData.lines[0];
        if (firstLine) {
          ui._inspectItem(firstLine);
          const fromBtn = ui.elements.inspectorBody.querySelector('.pid-btn-from');
          const toBtn = ui.elements.inspectorBody.querySelector('.pid-btn-to');
          const applyBtn = ui.elements.inspectorBody.querySelector('.pid-btn-apply-inspect');
          const centerBtn = ui.elements.inspectorBody.querySelector('.pid-btn-center-inspect');
          if (applyBtn) applyBtn.click();
          if (centerBtn) centerBtn.click();
          if (fromBtn) fromBtn.click();
          if (toBtn) toBtn.click();
          for (const chip of ui.elements.inspectorBody.querySelectorAll('.pid-graph-chip').slice(0, 2)) {
            chip.click();
          }
        }

        const psv = ui.currentData.valves.find((v) => v.type === 'psv') || ui.currentData.valves[0];
        if (psv) {
          const revTag = `${psv.tag}-REV`;
          ui._inspectItem(psv);
          ui._applyInspectorEdit(psv.tag, {
            tag: revTag,
            description: 'Updated PSV',
            size: '6',
            pressure: '48',
            temperature: '120',
            actuator: 'spring',
            lineNumber: firstLine ? firstLine.lineNumber : 'L-1001'
          });
          const dup1 = ui._duplicateSelectedElement(revTag);
          const dup2 = ui._duplicateSelectedElement(revTag);
          assert.ok(dup1 && dup2);
          ui._deleteSelectedElement(dup2.tag);
        }

        // Add forms submit & cancel
        for (const openFn of [
          () => ui._showAddEquipmentForm(),
          () => ui._showAddValveForm(),
          () => ui._showAddInstrumentForm()
        ]) {
          openFn();
          const saveBtn = ui.elements.inspectorBody.querySelector('.pid-btn-apply-inspect');
          if (saveBtn) saveBtn.click();
          openFn();
          const cancelBtn = ui.elements.inspectorBody.querySelector('.pid-btn-center-inspect');
          if (cancelBtn) cancelBtn.click();
        }

        // Mouseover, mouseout, click, dblclick on SVG items & battery limit
        for (const el of [
          ui.svgNode.querySelector('[data-line-number]'),
          ui.svgNode.querySelector('[id^="valve-"]'),
          ui.svgNode.querySelector('[id^="eq-"]'),
          ui.svgNode.querySelector('[id^="inst-"]')
        ].filter(Boolean)) {
          ui.svgNode.dispatchEvent({ type: 'mouseover', target: el });
          ui.svgNode.dispatchEvent({ type: 'click', target: el });
          ui.svgNode.dispatchEvent({ type: 'mouseout', target: el });
        }
        const blEl =
          ui.svgNode.querySelector('[data-type="BATTERY_LIMIT"]') || ui.svgNode.querySelector('[id^="eq-BL-"]');
        if (blEl) {
          ui.svgNode.dispatchEvent({ type: 'dblclick', target: blEl });
        }
        assert.strictEqual(typeof ui._resolveBatteryLimitTargetSheet({ description: 'To Unit 300' }), 'number');
        assert.strictEqual(typeof ui._resolveBatteryLimitTargetSheet({ description: 'Fallback next' }), 'number');

        // _locateTagInSvg: across inactive sheet + getBBox/getScreenCTM + points + path d + x/y + zoom < 0.75
        ui.zoom = 0.5;
        ui._showSheet(0);
        const sheet2Eq = ui.schedule.equipment.find((e) => e.sheetIndex === 2);
        if (sheet2Eq) ui._locateTagInSvg(sheet2Eq.tag);

        const ctmNode = ui._createSvgEl('g', { id: 'CTM-NODE', 'data-tag': 'CTM-NODE' });
        ctmNode.getBBox = () => ({ x: 10, y: 10, width: 20, height: 20 });
        ctmNode.getScreenCTM = () => ({ id: 'ctm' });
        ui.svgNode.getScreenCTM = () => ({ inverse: () => ({ multiply: () => ({}) }) });
        ui.svgNode.createSVGPoint = () => ({ x: 0, y: 0, matrixTransform: () => ({ x: 300, y: 250 }) });
        ui.svgNode.appendChild(ctmNode);
        ui._locateTagInSvg('CTM-NODE');

        const xyNode = ui._createSvgEl('rect', { 'data-tag': 'XY-NODE', x: '420', y: '310' });
        ui.svgNode.appendChild(xyNode);
        ui._locateTagInSvg('XY-NODE');

        // Upgrade modal presets, input listeners, reset, close, apply
        ui.openUpgradePanel();
        for (const pBtn of ui._upgradeModal.querySelectorAll('.pid-upgrade-preset-btn')) {
          pBtn.click();
        }
        ui.elements.upgradeInputs.targetGrossMW.dispatchEvent({ type: 'input' });
        ui.elements.upgradeInputs.gtgMW.dispatchEvent({ type: 'input' });
        ui.elements.upgradeInputs.fuelGasSuperheatC.dispatchEvent({ type: 'input' });
        ui._upgradeModal.querySelector('#pid-btn-reset-upgrade').click();
        ui._upgradeModal.querySelector('#pid-btn-close-upgrade').click();
        ui.openUpgradePanel();
        await ui.applyPlantUpgrade({ targetGrossMW: 50 }, 'lng_ccpp_33mw');

        // Keyboard shortcuts sweep (with input target guard, upgrade modal guard, Ctrl+Z/Shift+Z/Y/D/G, Delete, F/P/Z/M/E/W/I/R/N, Esc closing modal)
        ui._keydownHandler({ key: 'f', target: new FakeElement('INPUT'), preventDefault: () => {} });
        ui.selectedItem = ui.currentData.equipment[0];
        for (const ev of [
          { key: 'd', ctrlKey: true },
          { key: 'z', ctrlKey: true },
          { key: 'z', ctrlKey: true, shiftKey: true },
          { key: 'y', ctrlKey: true },
          { key: 'f' },
          { key: 'p' },
          { key: 'z' },
          { key: 'm' },
          { key: 'e' },
          { key: 'w' },
          { key: 'i' },
          { key: 'r' },
          { key: 'n' },
          { key: 'Delete' }
        ]) {
          ui._keydownHandler({ ...ev, preventDefault: () => {} });
        }
        ui._setMode('select');
        ui._closeAllMenus();
        ui._keydownHandler({ key: 'Escape', preventDefault: () => {} });
        assert.strictEqual(modal.classList.contains('active'), false);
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

  console.log(`\n  Branch-gap batch 33 (Plant & P&ID): ${passed}/${total} passed, ${failed} failed\n`);
  return { total, passed, failed };
}

module.exports = { runBranchGap33PidPlantTests };

if (require.main === module) {
  runBranchGap33PidPlantTests().then(
    (stats) => {
      if (stats.failed > 0) process.exitCode = 1;
    },
    (err) => {
      console.error(err);
      process.exitCode = 1;
    }
  );
}
