'use strict';

/**
 * Clean-boot / no-mock smoke suite (Workstream E1).
 *
 * Verifies that the main studios boot EMPTY (no auto-loaded rocket, phone,
 * lens, piping loop, preset RTL, demo schematic data, or P&ID template):
 *   1. Viewport3D with an absent canvas and with a stub canvas: no model,
 *      idempotent clearSceneModel(), finite resetCamera() on an empty scene.
 *   2. SchematicLayoutUI: edaCells/pcbComponents/pidStreams start empty and
 *      clearAll() is a no-throw reset (absent canvas and stub canvas).
 *   3. EDAStudioUI: default preset '' and Verilog source '', while an
 *      explicit preset load through the real preset <select> still works.
 *   4. app.js / index.html source assertions: start overlay + pid stage
 *      host exist, project hydration wiring is present, and switchStudio()
 *      contains no auto-render calls.
 *   5. pid_studio_ui.js source assertions: the download/export methods do
 *      not fall back to _onGenerate().
 *   6. .omni custom sections round-trip through ProjectManager (core only;
 *      GUI hydration of a loaded project is covered by audit/manual checks).
 *
 * Self-contained: minimal FakeElement/canvas/2D-context shims below (same
 * pattern family as test_pid_studio_ui_tier1.js and the gap31 suite), no
 * network, no Electron. Run standalone: node test/test_clean_boot_no_mocks.js
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// ---------------------------------------------------------------------------
// Minimal DOM shims (assigned to globals BEFORE requiring the UI modules,
// whose top-level code probes window/document/THREE at load time).
// ---------------------------------------------------------------------------

const elementsById = new Map();
const winListeners = new Map();
const docListeners = new Map();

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
    if (force) this._set.add(c);
    else this._set.delete(c);
    return Boolean(force);
  }
  contains(c) {
    return this._set.has(c);
  }
}

function matchesSimpleSelector(el, selector) {
  if (!el || !selector) return false;
  const sel = String(selector).trim();
  if (sel.startsWith('#')) return el.id === sel.slice(1);
  if (sel.startsWith('.')) return el.classList && el.classList.contains(sel.slice(1));
  return (el.tagName || '').toLowerCase() === sel.toLowerCase();
}

class FakeElement {
  constructor(tag = 'div', id = '') {
    this.tagName = String(tag).toUpperCase();
    this.nodeName = this.tagName;
    this.id = id || '';
    this.children = [];
    this.style = {};
    this.dataset = {};
    this.attributes = new Map();
    this.listeners = new Map();
    this._textContent = '';
    this.className = '';
    this.disabled = false;
    this.value = '';
    this.title = '';
    this.width = 0;
    this.height = 0;
    this.clientWidth = 800;
    this.clientHeight = 500;
    this.classList = new FakeClassList();
    this.parentElement = null;
    this.ownerDocument = typeof document !== 'undefined' ? document : null;
  }
  get textContent() {
    if (this.children.length > 0) {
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
    if (k === 'id') this.id = String(v);
    if (k === 'class' || k === 'className') {
      this.className = String(v);
      String(v)
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => this.classList.add(c));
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
    for (const fn of list.slice()) fn(event);
    return true;
  }
  click() {
    this.dispatchEvent({ type: 'click', target: this, preventDefault: () => {} });
  }
  getBoundingClientRect() {
    return {
      left: 0,
      top: 0,
      width: this.clientWidth || 800,
      height: this.clientHeight || 500,
      right: this.clientWidth || 800,
      bottom: this.clientHeight || 500
    };
  }
  closest() {
    return null;
  }
  contains(other) {
    if (other === this) return true;
    for (const child of this.children) {
      if (child && typeof child.contains === 'function' && child.contains(other)) return true;
    }
    return false;
  }
  querySelector(selector) {
    const queue = [...this.children];
    while (queue.length > 0) {
      const cur = queue.shift();
      if (matchesSimpleSelector(cur, selector)) return cur;
      if (cur.children) queue.push(...cur.children);
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const queue = [...this.children];
    while (queue.length > 0) {
      const cur = queue.shift();
      if (matchesSimpleSelector(cur, selector)) out.push(cur);
      if (cur.children) queue.push(...cur.children);
    }
    return out;
  }
}

function makeCtx2DStub() {
  const gradient = { addColorStop: () => {} };
  const target = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: '',
    textBaseline: '',
    globalAlpha: 1,
    save: () => {},
    restore: () => {},
    clearRect: () => {},
    fillRect: () => {},
    strokeRect: () => {},
    beginPath: () => {},
    closePath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    rect: () => {},
    arc: () => {},
    ellipse: () => {},
    quadraticCurveTo: () => {},
    bezierCurveTo: () => {},
    stroke: () => {},
    fill: () => {},
    fillText: () => {},
    strokeText: () => {},
    setLineDash: () => {},
    translate: () => {},
    scale: () => {},
    rotate: () => {},
    setTransform: () => {},
    resetTransform: () => {},
    measureText: (text) => ({ width: String(text || '').length * 6 }),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    createPattern: () => ({}),
    drawImage: () => {},
    putImageData: () => {},
    createImageData: (w, h) => ({ data: new Uint8ClampedArray((w || 0) * (h || 0) * 4), width: w, height: h }),
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray((w || 0) * (h || 0) * 4), width: w, height: h })
  };
  // Unknown 2D-context members used by render code become harmless no-ops
  // instead of crashing the empty-boot render pass.
  return new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop];
      if (typeof prop === 'string') return () => {};
      return undefined;
    },
    set(t, prop, value) {
      t[prop] = value;
      return true;
    }
  });
}

function makeCanvasElement(id) {
  const el = new FakeElement('canvas', id);
  el.width = 800;
  el.height = 500;
  el.clientWidth = 800;
  el.clientHeight = 500;
  const ctx = makeCtx2DStub();
  el._ctx2d = ctx;
  el.getContext = (type) => (type === '2d' ? ctx : null);
  if (id) elementsById.set(id, el);
  return el;
}

globalThis.window = globalThis;
globalThis.__OMNI_TEST_MODE__ = true;
// Real THREE from node_modules (Viewport3D probes window.THREE / require).
globalThis.THREE = require('three');

const bodyElement = new FakeElement('body', '__body__');
globalThis.document = {
  body: bodyElement,
  activeElement: null,
  createElement: (tag) => new FakeElement(tag),
  createElementNS: (_ns, tag) => new FakeElement(tag),
  createTextNode: (text) => {
    const node = new FakeElement('span');
    node.textContent = String(text);
    return node;
  },
  createDocumentFragment: () => new FakeElement('fragment'),
  getElementById: (id) => elementsById.get(id) || null,
  querySelector: () => null,
  querySelectorAll: () => [],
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
bodyElement.ownerDocument = globalThis.document;

globalThis.addEventListener = (type, fn) => {
  if (!winListeners.has(type)) winListeners.set(type, []);
  winListeners.get(type).push(fn);
};
globalThis.removeEventListener = (type, fn) => {
  const list = winListeners.get(type) || [];
  winListeners.set(
    type,
    list.filter((f) => f !== fn)
  );
};
// Never schedule real animation frames in tests. Viewport3D also skips RAF
// scheduling entirely under __OMNI_TEST_MODE__ (see animate()).
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};
globalThis.ResizeObserver = class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};
globalThis.localStorage = {
  _map: new Map(),
  getItem(k) {
    return this._map.has(k) ? this._map.get(k) : null;
  },
  setItem(k, v) {
    this._map.set(k, String(v));
  },
  removeItem(k) {
    this._map.delete(k);
  },
  clear() {
    this._map.clear();
  }
};

// UI + core modules under test (loaded only after globals exist).
const { Viewport3D } = require('../src/ui/viewport3d');
const { SchematicLayoutUI } = require('../src/ui/schematic_layout_ui');
const { EDAStudioUI } = require('../src/ui/eda_studio_ui');
const { ProjectManager } = require('../src/core/storage/project_manager');
const { OmniArchiveV2, calculateCRC32 } = require('../src/core/storage/omni_archive');

function runCleanBootTests() {
  console.log('=== Running Clean-Boot / No-Mocks Test Suite ===');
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
  function assertFiniteCamera(vp, label) {
    assert.ok(vp.target, `${label}: camera target must exist`);
    for (const axis of ['x', 'y', 'z']) {
      assert.ok(Number.isFinite(vp.target[axis]), `${label}: target.${axis} must be finite, got ${vp.target[axis]}`);
    }
    assert.ok(Number.isFinite(vp.cameraDistance) && vp.cameraDistance > 0, `${label}: cameraDistance finite`);
    assert.ok(Number.isFinite(vp.cameraAngle.theta), `${label}: theta finite`);
    assert.ok(Number.isFinite(vp.cameraAngle.phi), `${label}: phi finite`);
  }

  check('1a. Viewport3D absent canvas: currentMesh null, clearSceneModel idempotent, finite resetCamera', () => {
    const vp = new Viewport3D('three-canvas-absent');
    assert.strictEqual(vp.canvas, null, 'absent canvas must stay null');
    assert.strictEqual(vp.currentMesh, null, 'no model may be auto-loaded on init');
    assert.strictEqual(vp.clearSceneModel(), null);
    assert.strictEqual(vp.clearSceneModel(), null, 'second clear must be a no-throw no-op');
    assert.strictEqual(vp.currentMesh, null);
    const reset = vp.resetCamera();
    assert.strictEqual(reset.success, true);
    assert.ok(Array.isArray(reset.target) && reset.target.length === 3);
    assert.ok(
      reset.target.every((n) => Number.isFinite(n)),
      'reset target must be finite'
    );
    assert.ok(Number.isFinite(reset.distance) && reset.distance > 0, 'reset distance must be finite/positive');
    assertFiniteCamera(vp, 'absent-canvas viewport');
  });

  check('1b. Viewport3D stub canvas (test-noop renderer): currentMesh null, finite resetCamera on empty scene', () => {
    const canvas = makeCanvasElement('three-canvas');
    const vp = new Viewport3D('three-canvas');
    assert.strictEqual(vp.canvas, canvas);
    assert.ok(vp.scene, 'scene must be built for a present canvas');
    assert.strictEqual(vp.rendererMode, 'test-noop', '__OMNI_TEST_MODE__ must select the noop renderer');
    assert.strictEqual(vp.currentMesh, null, 'no model may be auto-loaded on init');
    assert.strictEqual(vp.clearSceneModel(), null);
    assert.strictEqual(vp.clearSceneModel(), null, 'second clear must be idempotent');
    assert.strictEqual(vp.currentMesh, null);
    const reset = vp.resetCamera();
    assert.strictEqual(reset.success, true);
    assert.ok(
      reset.target.every((n) => Number.isFinite(n)),
      'reset target must be finite on empty scene'
    );
    assert.ok(Number.isFinite(reset.distance) && reset.distance > 0);
    assertFiniteCamera(vp, 'stub-canvas viewport');
    assert.ok(vp.camera, 'camera must exist with a stub canvas');
    for (const axis of ['x', 'y', 'z']) {
      assert.ok(Number.isFinite(vp.camera.position[axis]), `camera.position.${axis} finite`);
    }
  });

  check('2a. SchematicLayoutUI absent canvas: eda/pcb/pid collections empty, clearAll no-throw', () => {
    const ui = new SchematicLayoutUI('eda-canvas-absent');
    assert.strictEqual(ui.canvas, null);
    assert.deepStrictEqual(ui.edaCells, []);
    assert.deepStrictEqual(ui.pcbComponents, []);
    assert.deepStrictEqual(ui.pidStreams, []);
    assert.doesNotThrow(() => ui.clearAll());
    assert.deepStrictEqual(ui.edaCells, []);
    assert.deepStrictEqual(ui.pcbComponents, []);
    assert.deepStrictEqual(ui.pidStreams, []);
    assert.doesNotThrow(() => ui.destroy());
  });

  check('2b. SchematicLayoutUI stub canvas: collections empty at boot, clearAll empties and tolerates calls', () => {
    makeCanvasElement('eda-canvas');
    const ui = new SchematicLayoutUI('eda-canvas');
    assert.ok(ui.canvas, 'stub canvas must be picked up');
    assert.ok(ui.ctx, '2d context stub must be picked up');
    assert.deepStrictEqual(ui.edaCells, [], 'no demo cells at boot');
    assert.deepStrictEqual(ui.pcbComponents, [], 'no demo components at boot');
    assert.deepStrictEqual(ui.pidStreams, [], 'no demo streams at boot');
    ui.edaCells.push({ id: 'probe-cell' });
    ui.pcbComponents.push({ id: 'probe-comp' });
    ui.pidStreams.push({ id: 'probe-stream' });
    assert.strictEqual(ui.clearAll(), true);
    assert.deepStrictEqual(ui.edaCells, []);
    assert.deepStrictEqual(ui.pcbComponents, []);
    assert.deepStrictEqual(ui.pidStreams, []);
    assert.doesNotThrow(() => ui.clearAll(), 'clearAll on empty state must not throw');
    assert.doesNotThrow(() => ui.destroy());
  });

  check("3a. EDAStudioUI default boot: selectedPreset '' and Verilog source ''", () => {
    const ui = new EDAStudioUI();
    assert.strictEqual(ui.getSelectedPreset(), '');
    assert.strictEqual(ui.selectedPreset, '');
    // No getVerilogSource() getter exists in EDAStudioUI; the real source
    // accessors are the _verilogSource field and setVerilogSource()'s return.
    assert.strictEqual(ui._verilogSource, '');
    assert.strictEqual(ui.setVerilogSource(''), '');
    assert.strictEqual(ui.mounted, false, 'no container must not auto-mount');
  });

  check('3b. EDAStudioUI explicit preset load via preset <select> still works (and blank reset)', () => {
    const host = new FakeElement('div', 'eda-clean-boot-host');
    const ui = new EDAStudioUI({ container: host, document: globalThis.document });
    assert.strictEqual(ui.mounted, true);
    assert.ok(ui._elements && ui._elements.presetSelect, 'mounted preset select must exist');
    assert.strictEqual(ui._elements.presetSelect.value, '', 'preset select must boot blank');
    assert.strictEqual(ui._elements.rtlEditor.value, '', 'RTL editor must boot blank');
    assert.strictEqual(ui.getSelectedPreset(), '');

    const preset = EDAStudioUI.PRESETS[1];
    ui._elements.presetSelect.value = preset.id;
    ui._elements.presetSelect.dispatchEvent({ type: 'change' });
    assert.strictEqual(ui.getSelectedPreset(), preset.id);
    assert.strictEqual(ui._verilogSource, preset.source);
    assert.ok(ui._verilogSource.length > 0, 'loaded preset source must be non-empty');
    assert.strictEqual(ui._elements.rtlEditor.value, preset.source);

    ui._elements.presetSelect.value = '';
    ui._elements.presetSelect.dispatchEvent({ type: 'change' });
    assert.strictEqual(ui.getSelectedPreset(), '');
    assert.strictEqual(ui._verilogSource, '');
    assert.strictEqual(ui._elements.rtlEditor.value, '');

    // Constructor-option preset path (explicit caller choice, not a boot default).
    const viaOption = new EDAStudioUI({ preset: EDAStudioUI.PRESETS[0].id, autoMount: false });
    assert.strictEqual(viaOption.getSelectedPreset(), EDAStudioUI.PRESETS[0].id);
    assert.strictEqual(viaOption._verilogSource, EDAStudioUI.PRESETS[0].source);

    ui.destroy();
    assert.strictEqual(ui.mounted, false);
  });

  check('4a. index.html has start-workspace-overlay + pid-stage-host (clean-boot hosts)', () => {
    const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.html'), 'utf8');
    assert.ok(/id="start-workspace-overlay"/.test(indexHtml), 'index.html must contain #start-workspace-overlay');
    assert.ok(/id="pid-stage-host"/.test(indexHtml), 'index.html must contain #pid-stage-host');
  });

  check(
    '4b. app.js wiring: _hydrateLoadedProject + createBlankProject present, no single-arg full_stack auto-load',
    () => {
      const appSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'app.js'), 'utf8');
      assert.ok(appSrc.includes('_hydrateLoadedProject'), 'app.js must define/use _hydrateLoadedProject hydration');
      assert.ok(appSrc.includes('createBlankProject'), 'app.js must wire createBlankProject for blank P&ID boot');
      // The auto-load pattern is the single-argument call. User-triggered
      // renders elsewhere pass a second options argument and are not this
      // pattern, so only the exact single-arg form is asserted absent.
      assert.strictEqual(
        appSrc.includes("renderNasaSpaceRocket3D('full_stack')"),
        false,
        "app.js must not contain the single-arg renderNasaSpaceRocket3D('full_stack') auto-load pattern"
      );
    }
  );

  check('4c. switchStudio() body contains no auto-render calls (defensive slice, loud anchors)', () => {
    const appSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'app.js'), 'utf8');
    const startIdx = appSrc.indexOf('function switchStudio');
    assert.ok(startIdx >= 0, 'FAIL LOUDLY: switchStudio anchor missing from app.js');
    const rest = appSrc.slice(startIdx + 1);
    const nextMatch = rest.match(/\n[ \t]{0,2}(?:async\s+)?function\s+[A-Za-z_$]/);
    assert.ok(nextMatch, 'FAIL LOUDLY: next top-level function after switchStudio not found');
    const body = rest.slice(0, nextMatch.index + 1);
    assert.ok(body.length > 500, `switchStudio slice suspiciously short (${body.length} chars)`);
    assert.ok(body.includes('_hideStartOverlay'), 'switchStudio slice must be the real function body');
    for (const forbidden of [
      'renderSmartphoneCad(',
      'renderNasaSpaceRocket3D(',
      'renderPipingLoop3D(',
      'renderCameraLens3D('
    ]) {
      assert.strictEqual(body.includes(forbidden), false, `switchStudio must not auto-render via ${forbidden}`);
    }
  });

  check('5. pid_studio_ui downloads never fall back to _onGenerate (definition slices)', () => {
    const pidSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'pid_studio_ui.js'), 'utf8');
    // Slice by method DEFINITIONS (menu handlers also mention downloadSvg()
    // earlier in the file, so first-occurrence slicing would be trivial).
    const sliceBetween = (fromName, toName) => {
      const fromAnchor = `\n  ${fromName}() {`;
      const fromIdx = pidSrc.indexOf(fromAnchor);
      assert.ok(fromIdx >= 0, `FAIL LOUDLY: definition anchor for ${fromName} missing`);
      const toIdx = pidSrc.indexOf(`\n  ${toName}() {`, fromIdx + fromAnchor.length);
      assert.ok(toIdx > fromIdx, `FAIL LOUDLY: definition anchor for ${toName} missing after ${fromName}`);
      return pidSrc.slice(fromIdx, toIdx);
    };
    const svgSlice = sliceBetween('downloadSvg', 'downloadCsv');
    const csvSlice = sliceBetween('downloadCsv', 'downloadBomTxt');
    const bomSlice = sliceBetween('downloadBomTxt', 'downloadValidationTxt');
    for (const [label, slice] of [
      ['downloadSvg', svgSlice],
      ['downloadCsv', csvSlice],
      ['downloadBomTxt', bomSlice]
    ]) {
      assert.strictEqual(
        slice.includes('_onGenerate'),
        false,
        `${label} must not call _onGenerate (no auto-generate on export)`
      );
      assert.ok(
        slice.includes('_triggerDownload') || slice.includes('_setStatusText'),
        `${label} slice must be the real export body`
      );
    }
  });

  check('6. .omni custom sections (pidDocument/activeStudio) round-trip via ProjectManager (core only)', () => {
    // NOTE: this verifies core persistence only. GUI hydration of a loaded
    // project (app.js _hydrateLoadedProject wiring) is covered by audit /
    // manual checks, not by a fake-DOM boot here.
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnieng-clean-boot-'));
    const tmpFile = path.join(tmpDir, 'clean-boot.omni');
    try {
      const pidDocJson = '{"schemaVersion":"omnieng.pid.v2","sheets":[]}';
      const pm = new ProjectManager({ projectName: 'CleanBoot' });
      const setRes = pm.setCustomSections({ pidDocument: pidDocJson, activeStudio: 'plant' });
      assert.strictEqual(setRes.success, true);
      const saveRes = pm.saveProject(tmpFile);
      assert.strictEqual(saveRes.success, true);
      assert.ok(fs.existsSync(tmpFile), 'saved .omni file must exist');

      const pm2 = new ProjectManager();
      const summary = pm2.openProject(tmpFile);
      assert.ok(summary.sections, 'opened summary must expose persisted sections');
      // OmniArchiveV2.loadFromBuffer reads custom sections with
      // getSection(name, true), so a JSON-text section round-trips as the
      // parsed object; a plain-text section stays a string. Normalize both.
      const roundTrippedPid =
        typeof summary.sections.pidDocument === 'string'
          ? JSON.parse(summary.sections.pidDocument)
          : summary.sections.pidDocument;
      assert.deepStrictEqual(roundTrippedPid, { schemaVersion: 'omnieng.pid.v2', sheets: [] });
      assert.strictEqual(summary.sections.activeStudio, 'plant');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    assert.strictEqual(fs.existsSync(tmpFile), false, 'temp .omni file must be cleaned up');
  });

  check('7. Custom sections merge without dropping unspecified P&ID data', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnieng-section-merge-'));
    const tmpFile = path.join(tmpDir, 'merged.omni');
    try {
      const pm = new ProjectManager({ projectName: 'SectionMerge' });
      pm.setCustomSections({ pidDocument: '{"schemaVersion":"omnieng.pid.v2","sheets":[]}', activeStudio: 'plant' });
      pm.setCustomSections({ activeViewMode: '3d' });
      assert.strictEqual(pm.archive.extraSections.size, 3, 'unspecified sections must survive a later update');
      assert.ok(pm.archive.extraSections.has('pidDocument'), 'P&ID section must survive merge');
      assert.strictEqual(pm.archive.extraSections.get('activeStudio'), 'plant');
      assert.strictEqual(pm.archive.extraSections.get('activeViewMode'), '3d');
      assert.strictEqual(pm.saveProject(tmpFile).success, true);
      const opened = new ProjectManager();
      const summary = opened.openProject(tmpFile);
      assert.ok(summary.sections.pidDocument, 'merged P&ID section must persist in the archive');
      assert.strictEqual(summary.sections.activeStudio, 'plant');
      assert.strictEqual(summary.sections.activeViewMode, '3d');
      pm.setCustomSections({ activeStudio: null });
      assert.strictEqual(pm.archive.extraSections.has('activeStudio'), false, 'explicit null must remove a section');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  check('8. Unreadable custom archive sections fail loudly instead of being skipped', () => {
    const archive = new OmniArchiveV2({ projectName: 'CorruptCustomSection' });
    archive.extraSections.set('bad', { hello: 'world' });
    const buffer = archive.saveToBuffer();
    const sectionCount = buffer.readUInt32BE(8);
    let offset = 12;
    let found = false;
    for (let i = 0; i < sectionCount; i += 1) {
      const nameLength = buffer.readUInt16BE(offset);
      offset += 2;
      const name = buffer.subarray(offset, offset + nameLength).toString('utf8');
      offset += nameLength;
      const compressedLength = buffer.readUInt32BE(offset + 4);
      const crcOffset = offset + 8;
      offset += 12;
      const dataOffset = offset;
      if (name === 'sections/bad') {
        buffer.fill(0, dataOffset, dataOffset + compressedLength);
        buffer.writeUInt32BE(
          calculateCRC32(buffer.subarray(dataOffset, dataOffset + compressedLength)),
          crcOffset
        );
        found = true;
      }
      offset += compressedLength;
    }
    assert.strictEqual(found, true, 'fixture must contain the custom section');
    assert.throws(
      () => OmniArchiveV2.loadFromBuffer(buffer),
      /Unreadable custom section 'bad'/,
      'corrupt custom data must reject the load rather than silently disappear'
    );
  });

  console.log(`\nClean-Boot / No-Mocks Suite: ${passed}/${total} checks passed.`);
  return { total, passed, failed: total - passed };
}

if (require.main === module) {
  const stats = runCleanBootTests();
  if (stats.failed > 0) process.exitCode = 1;
}

module.exports = { runCleanBootTests };
