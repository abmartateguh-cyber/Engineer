'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { DRCEngine } = require('../src/core/eda/drc_engine');
const { LogicSynthesisEngine } = require('../src/core/eda/logic_synthesis');
const {
  renderDrcResult,
  renderVerilogResult,
  renderLayoutCanvas,
  renderEdaLayoutResult,
  buildLayoutModel,
  pickLayoutViolation,
  highlightDrcViolation,
  setLayerVisibility,
  resolveSignoff,
  fmaxSanityWarning,
  FMAX_REALISM_LIMIT_MHZ,
  FMAX_SANITY_WARNING,
  LAYOUT_LAYER_STACK
} = require('../src/ui/eda_result_view');

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.className = '';
    this.textContent = '';
    this.width = 0;
    this.height = 0;
    this.isConnected = true;
    this.mockRect = null;
    this.attributes = {};
    this.clickHandlers = [];
    this.changeHandlers = [];
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  appendChild(child) {
    this.children.push(child);
    return child;
  }

  replaceChildren(...children) {
    this.children = [];
    this.textContent = '';
    children.forEach((child) => this.appendChild(child));
  }

  addEventListener(type, handler) {
    if (type === 'click') this.clickHandlers.push(handler);
    if (type === 'change') this.changeHandlers.push(handler);
  }

  getBoundingClientRect() {
    return this.mockRect || { left: 0, top: 0, width: 860, height: 480 };
  }

  getContext() {
    const rec = this.canvasOps || (this.canvasOps = []);
    const recorder = new Proxy(
      {
        clearRect: (...args) => rec.push(['clearRect', ...args]),
        fillRect: (...args) => rec.push(['fillRect', ...args]),
        strokeRect: (...args) => rec.push(['strokeRect', ...args]),
        fillText: (text, ...args) => rec.push(['fillText', String(text), ...args]),
        beginPath: () => rec.push(['beginPath']),
        moveTo: (...args) => rec.push(['moveTo', ...args]),
        lineTo: (...args) => rec.push(['lineTo', ...args]),
        closePath: () => rec.push(['closePath']),
        stroke: () => rec.push(['stroke']),
        fill: () => rec.push(['fill']),
        rect: (...args) => rec.push(['rect', ...args]),
        setLineDash: (pattern) => rec.push(['setLineDash', ...pattern]),
        save: () => rec.push(['save']),
        restore: () => rec.push(['restore'])
      },
      {
        set(target, prop, value) {
          if (typeof prop === 'string' && ['fillStyle', 'strokeStyle', 'lineWidth', 'font'].includes(prop)) {
            rec.push([`set:${prop}`, value]);
          }
          target[prop] = value;
          return true;
        }
      }
    );
    return recorder;
  }

  get allText() {
    return [this.textContent, ...this.children.map((child) => child.allText)].filter(Boolean).join(' ');
  }
}

const SEQUENTIAL_VERILOG = [
  'module shift_demo (',
  '  input a, b, c, sel, clk,',
  '  output q_out',
  ');',
  'wire n1, n2, n4, n5;',
  'assign n1 = ~a;',
  'assign n2 = n1 | c;',
  'reg m1, m2;',
  'always @(posedge clk) m1 <= n2;',
  'assign n4 = m1 & m1;',
  'assign n5 = n4 & n4;',
  'always @(posedge clk) q_out <= n5;',
  'endmodule'
].join('\n');

const COMBINATIONAL_VERILOG = ['module tiny;', 'assign y = a & b;', 'endmodule'].join('\n');

function runEdaResultViewTests() {
  const fakeDocument = { createElement: (tagName) => new FakeElement(tagName) };

  // --- Sequential design: real Liberty NLDM signoff rows ---------------------
  const verilogContainer = new FakeElement('div');
  const verilogResult = LogicSynthesisEngine.synthesize(SEQUENTIAL_VERILOG, {
    computeTiming: true,
    clockPeriod_ps: 5000
  });
  assert.strictEqual(renderVerilogResult(verilogResult, fakeDocument, verilogContainer).success, true);
  assert.match(verilogContainer.allText, /Parsed gates \d+ Gates/);
  assert.match(verilogContainer.allText, /Signoff engine LibertySTASignoffEngine/);
  assert.match(verilogContainer.allText, /Critical path U_\d+\([A-Z0-9]+\)( -> U_\d+\([A-Z0-9]+\))+/);
  assert.match(verilogContainer.allText, /Critical path delay \d+(\.\d+)? ns/);
  assert.match(verilogContainer.allText, /Clock period \d+(\.\d+)? ns/);
  assert.match(verilogContainer.allText, /Setup slack -?\d+(\.\d+)? ns \((pass|violating)\)/);
  assert.match(verilogContainer.allText, /Hold margin /);
  assert.match(verilogContainer.allText, /Maximum frequency \d+(\.\d+)? MHz/);
  // FIP-28: the signoff panel labels its skew convention explicitly.
  assert.match(verilogContainer.allText, /Skew basis relieving \(signoff\): setup required = T \+ skew - setup/);
  assert.match(verilogContainer.allText, /not foundry signoff data/);
  assert.doesNotMatch(verilogContainer.allText, /toy gates/);
  assert.doesNotMatch(verilogContainer.allText, /Not calculated/);

  // The signoff section is real: stage delays sum to the reported path delay.
  const signoffState = resolveSignoff(verilogResult);
  assert.strictEqual(signoffState.signoff.status, 'computed');
  const stageSum = signoffState.signoff.criticalPath.reduce((sum, stage) => sum + stage.delayNs, 0);
  assert.ok(Math.abs(stageSum - signoffState.signoff.criticalPathDelayNs) < 1e-9);
  assert.strictEqual(signoffState.signoff.stages.length, signoffState.signoff.criticalPath.length);
  assert.ok(Number.isFinite(signoffState.signoff.setup.slackNs));
  assert.ok(Number.isFinite(signoffState.signoff.hold.slackNs));
  assert.ok(signoffState.signoff.maxFrequencyMHz > 0);

  // --- Combinational-only design: no timing claim, honest reason -------------
  const comboResult = LogicSynthesisEngine.synthesize(COMBINATIONAL_VERILOG);
  const comboContainer = new FakeElement('div');
  assert.strictEqual(renderVerilogResult(comboResult, fakeDocument, comboContainer).success, true);
  assert.match(comboContainer.allText, /Parsed gates 1 Gates/);
  assert.match(comboContainer.allText, /Setup slack Unavailable/);
  assert.match(comboContainer.allText, /Signoff unavailable: The netlist contains no launch\/capture flop/);
  assert.doesNotMatch(comboContainer.allText, /toy gates/);
  assert.doesNotMatch(comboContainer.allText, /Not calculated/);

  // --- Hostile/invalid metric values degrade to 'Unavailable' safely ---------
  const hostileValue = '</span><img src=x onerror=alert(1)>';
  const invalidVerilogResult = {
    ...verilogResult,
    gateCount: hostileValue,
    totalArea_um2: Number.POSITIVE_INFINITY,
    serialGateDelayEstimate_ps: null
  };
  const invalidVerilogContainer = new FakeElement('div');
  assert.strictEqual(renderVerilogResult(invalidVerilogResult, fakeDocument, invalidVerilogContainer).success, true);
  assert.match(invalidVerilogContainer.allText, /Parsed gates Unavailable/);
  assert.match(invalidVerilogContainer.allText, /Design area Unavailable/);
  assert.doesNotMatch(invalidVerilogContainer.allText, /<img src=x/);
  assert.doesNotMatch(invalidVerilogContainer.allText, /Not calculated/);

  // A result without any netlist still renders (coverage-contract shape).
  const sparseContainer = new FakeElement('div');
  assert.strictEqual(
    renderVerilogResult(
      { success: true, gateCount: 12, totalArea_um2: 5.5, serialGateDelayEstimate_ps: 3 },
      fakeDocument,
      sparseContainer
    ).success,
    true
  );
  assert.match(sparseContainer.allText, /Parsed gates 12 Gates/);
  assert.match(sparseContainer.allText, /Signoff unavailable/);

  assert.strictEqual(renderVerilogResult({ success: false }, fakeDocument, new FakeElement('div')).success, false);

  // --- DRC result card --------------------------------------------------------
  const drcResult = DRCEngine.runDRC([{ id: 'rect-1', layer: 'M1', x: 0, y: 0, w: 1, h: 1 }], {
    minWidth: 1,
    minSpacing: 1,
    minArea: 1
  });
  const drcContainer = new FakeElement('div');
  assert.strictEqual(renderDrcResult(drcResult, fakeDocument, drcContainer).success, true);
  assert.match(drcContainer.allText, /Caller rectangles checked 1/);
  assert.match(drcContainer.allText, /Rectangle rule flags 0/);
  assert.match(drcContainer.allText, /No violations were flagged/);
  assert.match(drcContainer.allText, /no process-specific rule deck/);

  const malformedDrcContainer = new FakeElement('div');
  assert.strictEqual(
    renderDrcResult(
      { success: true, totalShapesChecked: hostileValue, violationCount: Number.NaN, clean: 'yes' },
      fakeDocument,
      malformedDrcContainer
    ).success,
    true
  );
  assert.match(malformedDrcContainer.allText, /Caller rectangles checked Unavailable/);
  assert.match(malformedDrcContainer.allText, /Rectangle rule flags Unavailable/);
  assert.match(malformedDrcContainer.allText, /Rule-screen status unavailable/);
  assert.doesNotMatch(malformedDrcContainer.allText, /<img src=x/);

  const drcFail = renderDrcResult(null, fakeDocument, null);
  assert.strictEqual(drcFail.success, false);

  // --- Interactive layout canvas: stack, cells, DRC click-highlight -----------
  const pnr = require('../src/core/eda/place_and_route_engine');
  const placeEngine = new pnr.PlaceAndRouteEngine({ coreWidth: 60, coreHeight: 24, stdCellHeight: 4 });
  const cells = verilogResult.gates.map((gate, i) => ({
    id: gate.id,
    width: [1.4, 2.2, 4.8, 2.2, 2.2, 1.4, 2.2][i % 7],
    height: 4
  }));
  const nets = [];
  for (const gate of verilogResult.gates) {
    for (const key of Object.keys(gate.inputs || {})) {
      nets.push({ name: gate.inputs[key], pins: [gate.inputs[key], gate.id] });
    }
  }
  const pnrResult = placeEngine.runPlaceAndRoute({ cells, nets });
  assert.strictEqual(pnrResult.status, 'EXPERIMENTAL_LAYOUT_ESTIMATE');

  const shapes = [];
  for (const [id, p] of Object.entries(pnrResult.placements)) {
    shapes.push({ id: `cellbody-${id}`, layer: 'N-well', x: p.x, y: p.y, w: p.width, h: p.height });
  }
  shapes.push({ id: 'm2-thin', layer: 'Metal2', x: 40, y: 14, w: 0.2, h: 5 });
  shapes.push({ id: 'm1-ok', layer: 'Metal1', x: 12, y: 16, w: 3, h: 2 });
  const layoutDrc = DRCEngine.runDRC(shapes, { minWidth: 0.5, minSpacing: 0.2, minArea: 0.3 });
  assert.ok(layoutDrc.violations.length >= 1, 'The layout fixture must produce at least one DRC violation');

  const layoutModelBundle = renderEdaLayoutResult(
    {
      placements: pnrResult.placements,
      routes: pnrResult.routes,
      coreWidthUm: pnrResult.coreWidth,
      coreHeightUm: pnrResult.coreHeight,
      shapes,
      drcResult: layoutDrc
    },
    fakeDocument,
    new FakeElement('div')
  );
  assert.strictEqual(layoutModelBundle.success, true);
  assert.strictEqual(LAYOUT_LAYER_STACK.length, 8);
  assert.deepStrictEqual(
    LAYOUT_LAYER_STACK.map((layer) => layer.key),
    ['substrate', 'N-well', 'poly', 'Metal1', 'Metal2', 'Metal3', 'Metal4', 'Metal5']
  );

  const canvasHost = new FakeElement('div');
  const layoutRender = renderLayoutCanvas(fakeDocument, canvasHost, layoutModelBundle.layoutModel);
  assert.strictEqual(layoutRender.success, true);
  const canvasEl = layoutRender.canvas;
  const state = layoutRender.state;
  const ops = canvasEl.canvasOps;

  // All eight stack layers were actually drawn (distinct fill colors observed
  // via the recorded fillStyle assignments that precede each fillRect).
  const recordedStyles = ops.filter((op) => op[0] === 'set:fillStyle').map((op) => op[1]);
  for (const layer of LAYOUT_LAYER_STACK) {
    assert.ok(
      recordedStyles.includes(layer.fill),
      `Layer ${layer.key} must be drawn with its stack fill color ${layer.fill}`
    );
  }
  // Placed cell labels are drawn as text.
  assert.ok(
    ops.some((op) => op[0] === 'fillText' && op[1] === 'U_1'),
    'Placed cells must be labelled'
  );

  // Clicking a DRC error highlights its polygon.
  const violation = pickLayoutViolation(layoutModelBundle.layoutModel, 40.1, 15.0);
  assert.ok(violation, 'The violating Metal2 rectangle must be hit-testable');
  assert.strictEqual(violation.shapeId, 'm2-thin');
  assert.strictEqual(pickLayoutViolation(layoutModelBundle.layoutModel, 55, 3), null);

  const highlighted = highlightDrcViolation(canvasEl, violation.id);
  assert.strictEqual(highlighted.success, true);
  assert.strictEqual(state.selectedViolationId, violation.id);
  assert.ok(
    ops.some((op) => op[0] === 'setLineDash'),
    'The highlight must use a dashed outline'
  );
  assert.ok(canvasHost.allText.includes('Highlighted DRC error'), 'The info line must describe the highlight');
  assert.ok(canvasHost.allText.includes(violation.type));

  // Click flow through the registered canvas handler highlights as well.
  const violatingShape = shapes.find((s) => s.id === 'm2-thin');
  const clickUmX =
    canvasEl.edaLayoutState.originX + (violatingShape.x + violatingShape.w / 2) * canvasEl.edaLayoutState.scale;
  const clickUmY =
    canvasEl.edaLayoutState.originY + (violatingShape.y + violatingShape.h / 2) * canvasEl.edaLayoutState.scale;
  canvasEl.clickHandlers.forEach((handler) => handler({ offsetX: clickUmX, offsetY: clickUmY }));
  assert.strictEqual(canvasEl.edaLayoutState.selectedViolationId, violation.id);

  // Clearing the selection is supported.
  const cleared = highlightDrcViolation(canvasEl, null);
  assert.strictEqual(cleared.success, true);
  assert.strictEqual(canvasEl.edaLayoutState.selectedViolationId, null);
  assert.match(highlightDrcViolation(canvasEl, 'does-not-exist').error, /Unknown DRC violation id/);

  // Layer visibility toggles update state, checkboxes, and drawn fill styles.
  assert.ok(layoutRender.layerToggleBar, 'Layer toggle bar must be mounted alongside the canvas');
  const m3Color = LAYOUT_LAYER_STACK.find((l) => l.key === 'Metal3').fill;
  const opsBeforeHide = ops.length;
  const hideRes = setLayerVisibility(canvasEl, 'Metal3', false);
  assert.strictEqual(hideRes.success, true);
  assert.strictEqual(hideRes.visible, false);
  assert.strictEqual(canvasEl.edaLayoutState.layerCheckboxes.Metal3.checked, false);
  const redrawHideStyles = ops
    .slice(opsBeforeHide)
    .filter((op) => op[0] === 'set:fillStyle')
    .map((op) => op[1]);
  assert.strictEqual(redrawHideStyles.includes(m3Color), false, 'Hidden Metal3 layer must be skipped on redraw');

  const m3Checkbox = canvasEl.edaLayoutState.layerCheckboxes.Metal3;
  m3Checkbox.checked = true;
  m3Checkbox.changeHandlers.forEach((handler) => handler());
  assert.strictEqual(canvasEl.edaLayoutState.visibleLayers.Metal3, true);
  assert.strictEqual(setLayerVisibility(canvasEl, 'NoSuchLayer', false).success, false);
  assert.strictEqual(setLayerVisibility(null, 'Metal3', false).success, false);

  // options.replace === true replaces existing children cleanly.
  const replaceHost = new FakeElement('div');
  replaceHost.appendChild(new FakeElement('div'));
  replaceHost.appendChild(new FakeElement('div'));
  assert.strictEqual(
    renderLayoutCanvas(fakeDocument, replaceHost, layoutModelBundle.layoutModel, { replace: true }).success,
    true
  );
  assert.strictEqual(replaceHost.children.length, 1);

  // Narrowed CSS canvas dimensions still hit-test accurately via backing/CSS scaling.
  const scaledHost = new FakeElement('div');
  const scaledRender = renderLayoutCanvas(fakeDocument, scaledHost, layoutModelBundle.layoutModel);
  assert.strictEqual(scaledRender.success, true);
  const scaledCanvas = scaledRender.canvas;
  scaledCanvas.mockRect = { left: 10, top: 20, width: 430, height: 240 };
  const scaledClickX =
    scaledCanvas.edaLayoutState.originX + (violatingShape.x + violatingShape.w / 2) * scaledCanvas.edaLayoutState.scale;
  const scaledClickY =
    scaledCanvas.edaLayoutState.originY + (violatingShape.y + violatingShape.h / 2) * scaledCanvas.edaLayoutState.scale;
  scaledCanvas.clickHandlers.forEach((handler) =>
    handler({ clientX: 10 + scaledClickX / 2, clientY: 20 + scaledClickY / 2 })
  );
  assert.strictEqual(scaledCanvas.edaLayoutState.selectedViolationId, violation.id);
  highlightDrcViolation(scaledCanvas, null);
  assert.strictEqual(scaledCanvas.edaLayoutState.selectedViolationId, null);
  scaledCanvas.clickHandlers.forEach((handler) => handler({ offsetX: scaledClickX / 2, offsetY: scaledClickY / 2 }));
  assert.strictEqual(scaledCanvas.edaLayoutState.selectedViolationId, violation.id);

  // Theme listener cleanup on options.replace === true and detached canvas (isConnected === false).
  const prevGlobalDoc = global.document;
  const activeThemeListeners = [];
  const themeDoc = {
    createElement: (tagName) => new FakeElement(tagName),
    body: { classList: { contains: () => false } },
    addEventListener(type, fn) {
      if (type === 'omni:theme-change') activeThemeListeners.push(fn);
    },
    removeEventListener(type, fn) {
      if (type === 'omni:theme-change') {
        const idx = activeThemeListeners.indexOf(fn);
        if (idx !== -1) activeThemeListeners.splice(idx, 1);
      }
    }
  };
  global.document = themeDoc;
  try {
    const cleanupHost = new FakeElement('div');
    const firstRender = renderLayoutCanvas(themeDoc, cleanupHost, layoutModelBundle.layoutModel, { replace: true });
    assert.strictEqual(firstRender.success, true);
    assert.strictEqual(activeThemeListeners.length, 1);
    assert.strictEqual(typeof firstRender.canvas._cleanupThemeListener, 'function');

    const secondRender = renderLayoutCanvas(themeDoc, cleanupHost, layoutModelBundle.layoutModel, { replace: true });
    assert.strictEqual(secondRender.success, true);
    assert.strictEqual(
      activeThemeListeners.length,
      1,
      'options.replace === true must invoke prior _cleanupThemeListener before registering a new one'
    );

    secondRender.canvas.isConnected = false;
    for (const listener of [...activeThemeListeners]) {
      listener();
    }
    assert.strictEqual(
      activeThemeListeners.length,
      0,
      'omni:theme-change listener must self-remove when canvas.isConnected === false'
    );
  } finally {
    if (prevGlobalDoc === undefined) delete global.document;
    else global.document = prevGlobalDoc;
  }

  // Embedded IPC signoff retargets setup slack when caller overrides clockPeriodNs.
  const { handleVerilogSynthesisRequest } = require('../src/main/ipc/eda_ipc');
  const ipcDefaultRes = handleVerilogSynthesisRequest(SEQUENTIAL_VERILOG);
  assert.strictEqual(ipcDefaultRes.signoff.status, 'computed');
  const retargetedNoGates = resolveSignoff({ signoff: ipcDefaultRes.signoff }, { clockPeriodNs: 8.0 });
  assert.strictEqual(retargetedNoGates.signoff.clockPeriodNs, 8.0);
  assert.ok(retargetedNoGates.signoff.setup.slackNs > ipcDefaultRes.signoff.setup.slackNs);

  // FIP-25: skew-only retarget — a custom clockSkewNs must not be silently
  // swallowed by the ipc-embedded early return when the period already matches.
  const embeddedPeriodNs = ipcDefaultRes.signoff.clockPeriodNs;
  const samePeriodNoSkew = resolveSignoff({ signoff: ipcDefaultRes.signoff }, { clockPeriodNs: embeddedPeriodNs });
  assert.strictEqual(samePeriodNoSkew.source, 'ipc-embedded');
  assert.strictEqual(
    samePeriodNoSkew.signoff,
    ipcDefaultRes.signoff,
    'Matching period + no custom skew must reuse the embedded report'
  );
  const embeddedSkewNs = Number.isFinite(ipcDefaultRes.signoff.clockSkewNs) ? ipcDefaultRes.signoff.clockSkewNs : 0.05;
  const customSkewNs = embeddedSkewNs + 0.03;
  const skewOnlyNoGates = resolveSignoff(
    { signoff: ipcDefaultRes.signoff },
    { clockPeriodNs: embeddedPeriodNs, clockSkewNs: customSkewNs }
  );
  assert.strictEqual(
    skewOnlyNoGates.signoff.clockSkewNs,
    customSkewNs,
    'Skew-only retarget must honor the requested custom skew'
  );
  // Engine-parity invariant (holds under both the signoff relieving convention's
  // current defaults and the FIP-10 finite-default correction): the recomputed
  // required time must equal P + effectiveSkew - setupConstraint with the skew
  // actually applied to the reported effectiveSkewNs.
  assert.ok(
    Math.abs(
      skewOnlyNoGates.signoff.setup.dataRequiredTimeNs -
        (skewOnlyNoGates.signoff.clockPeriodNs +
          skewOnlyNoGates.signoff.effectiveSkewNs -
          skewOnlyNoGates.signoff.setupConstraintNs)
    ) < 1e-9,
    'Skew-only retarget required time must equal T + effectiveSkew - setupConstraint with the custom skew applied'
  );
  if (ipcDefaultRes.signoff.pathLaunch === 'clock-flop') {
    assert.ok(
      Math.abs(
        skewOnlyNoGates.signoff.setup.dataRequiredTimeNs - ipcDefaultRes.signoff.setup.dataRequiredTimeNs - 0.03
      ) < 1e-9,
      'For clock-flop-launched paths the custom skew must relieve setup by exactly (customSkew - embeddedSkew)'
    );
  }
  // With gates present the skew-only retarget re-evaluates through the bundled
  // engine instead of early-returning the embedded report.
  const fullPeriodNs = verilogResult.signoff?.clockPeriodNs ?? ipcDefaultRes.signoff.clockPeriodNs;
  const skewOnlyWithGates = resolveSignoff(verilogResult, {
    clockPeriodNs: fullPeriodNs,
    clockSkewNs: customSkewNs
  });
  assert.strictEqual(
    skewOnlyWithGates.source,
    'local-engine',
    'Skew-only retarget must recompute when gates are available'
  );
  assert.strictEqual(skewOnlyWithGates.signoff.clockSkewNs, customSkewNs);

  // Suspect (b): fmax sanity flag — honest labeling for synthetic-table artifacts.
  assert.strictEqual(fmaxSanityWarning(5000), null);
  assert.strictEqual(fmaxSanityWarning(FMAX_REALISM_LIMIT_MHZ), null);
  assert.strictEqual(fmaxSanityWarning(FMAX_REALISM_LIMIT_MHZ + 0.01), FMAX_SANITY_WARNING);
  assert.strictEqual(fmaxSanityWarning(Number.NaN), null);
  assert.strictEqual(fmaxSanityWarning(undefined), null);
  const fmaxBadgeResult = {
    ...verilogResult,
    signoff: {
      ...ipcDefaultRes.signoff,
      status: 'computed',
      maxFrequencyMHz: 6000
    }
  };
  const fmaxBadgeContainer = new FakeElement('div');
  assert.strictEqual(renderVerilogResult(fmaxBadgeResult, fakeDocument, fmaxBadgeContainer).success, true);
  assert.match(
    fmaxBadgeContainer.allText,
    /fmax warning fmax exceeds realistic silicon for foundry node - synthetic-table artifact/
  );
  const fmaxOkContainer = new FakeElement('div');
  assert.strictEqual(renderVerilogResult(verilogResult, fakeDocument, fmaxOkContainer).success, true);
  // The badge must track the real computed magnitude: the bundled synthetic
  // tables exceed the realism limit on tiny demo netlists, so the expectation
  // is recomputed from the engine's own fmax rather than assumed.
  const realDemoFmaxMhz = resolveSignoff(verilogResult).signoff.maxFrequencyMHz;
  if (fmaxSanityWarning(realDemoFmaxMhz)) {
    assert.match(
      fmaxOkContainer.allText,
      /fmax warning fmax exceeds realistic silicon for foundry node - synthetic-table artifact/
    );
  } else {
    assert.doesNotMatch(fmaxOkContainer.allText, /synthetic-table artifact/);
  }

  // FIP-24/FIP-25 static wiring: renderer loads the core scripts, preload
  // forwards the options envelope on both synthesizeVerilog exposures.
  const indexSource = fs.readFileSync(path.join(__dirname, '../src/index.html'), 'utf8');
  assert.match(indexSource, /<script src="core\/cad\/silicon_layout_generator.js"><\/script>/);
  assert.match(indexSource, /<script src="core\/eda\/liberty_sta_signoff.js"><\/script>/);
  assert.ok(
    indexSource.indexOf('core/cad/silicon_layout_generator.js') < indexSource.indexOf('ui/eda_studio_ui.js'),
    'silicon_layout_generator.js must load before eda_studio_ui.js resolves it'
  );
  assert.ok(
    indexSource.indexOf('core/eda/liberty_sta_signoff.js') < indexSource.indexOf('ui/eda_result_view.js'),
    'liberty_sta_signoff.js must load before eda_result_view.js resolves it'
  );
  const layoutGenModule = require('../src/core/cad/silicon_layout_generator');
  assert.strictEqual(typeof layoutGenModule.SiliconLayoutGenerator, 'function');
  const layoutGenSource = fs.readFileSync(path.join(__dirname, '../src/core/cad/silicon_layout_generator.js'), 'utf8');
  assert.match(
    layoutGenSource,
    /window\.SiliconLayoutGenerator = SiliconLayoutGenerator;/,
    'Renderer entry point relies on the window assignment'
  );
  assert.match(
    layoutGenSource,
    /typeof require === 'function' \? require\(/,
    'require calls must stay guarded so the bare script tag loads in the renderer'
  );
  const preloadSource = fs.readFileSync(path.join(__dirname, '../preload.js'), 'utf8');
  assert.match(
    preloadSource,
    /synthesizeVerilog:\s*\(source, options\)/,
    'preload must accept an options argument on both exposures'
  );
  assert.strictEqual(
    (preloadSource.match(/omni:synthesize-verilog-with-options/g) || []).length,
    2,
    'Both preload exposures must forward options through the options envelope channel'
  );
  const edaIpcSource = fs.readFileSync(path.join(__dirname, '../src/main/ipc/eda_ipc.js'), 'utf8');
  assert.match(
    edaIpcSource,
    /'omni:synthesize-verilog-with-options'/,
    'Options envelope channel must be registered through defineHandler'
  );

  assert.strictEqual(renderLayoutCanvas(fakeDocument, new FakeElement('div'), { success: false }).success, false);

  // --- App.js wiring & static sink hygiene assertions ------------------------
  const appSource = fs.readFileSync(path.join(__dirname, '../src/ui/app.js'), 'utf8');
  const edaRendererStart = appSource.indexOf('function renderEdaInspector()');
  const edaRendererEnd = appSource.indexOf('function renderAerospaceInspector()', edaRendererStart);
  assert(edaRendererStart >= 0 && edaRendererEnd > edaRendererStart, 'Expected the EDA result renderer');
  const edaRenderer = appSource.slice(edaRendererStart, edaRendererEnd);
  assert.match(edaRenderer, /OmniEdaResultView\?\.renderVerilogResult/);
  assert.match(edaRenderer, /OmniEdaResultView\?\.renderDrcResult/);
  assert.doesNotMatch(edaRenderer, /telem\.innerHTML\s*=/);

  const modalStart = appSource.indexOf('// Modal Verilog Synthesis');
  const modalEnd = appSource.indexOf('// Cloud HPC Modal', modalStart);
  assert(modalStart >= 0 && modalEnd > modalStart, 'Expected the Verilog modal renderer');
  const modalRenderer = appSource.slice(modalStart, modalEnd);
  assert.match(modalRenderer, /OmniEdaResultView\.renderVerilogResult/);
  assert.doesNotMatch(modalRenderer, /verilogResults\.innerHTML\s*=/);

  for (const relUiFile of ['../src/ui/eda_result_view.js', '../src/ui/eda_studio_ui.js']) {
    const uiSrc = fs.readFileSync(path.join(__dirname, relUiFile), 'utf8');
    assert.doesNotMatch(uiSrc, /\.innerHTML\s*=/, `${relUiFile} must not assign innerHTML`);
    assert.doesNotMatch(uiSrc, /\.outerHTML\s*=/, `${relUiFile} must not assign outerHTML`);
    assert.doesNotMatch(uiSrc, /\.insertAdjacentHTML\s*\(/, `${relUiFile} must not call insertAdjacentHTML`);
    assert.doesNotMatch(uiSrc, /\bdocument\.write\s*\(/, `${relUiFile} must not call document.write`);
    assert.doesNotMatch(uiSrc, /\beval\s*\(/, `${relUiFile} must not call eval`);
    assert.doesNotMatch(uiSrc, /\bnew\s+Function\s*\(/, `${relUiFile} must not use new Function`);
  }

  return { total: 1, passed: 1, failed: 0 };
}

if (require.main === module) {
  runEdaResultViewTests();
  console.log('EDA result view checks passed.');
}

module.exports = { runEdaResultViewTests };
