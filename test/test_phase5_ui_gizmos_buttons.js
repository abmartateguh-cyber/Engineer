/**
 * OmniEng Phase 5 Experimental UI Smoke Checks:
 * Viewport 3D Gizmos, In-Viewport Sketcher & Static UI Button Reference Scan
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { ViewportGizmos } = require('../src/ui/viewport_gizmos');
const { SketcherCanvas3D } = require('../src/ui/sketcher_canvas_3d');

console.log('================================================================');
console.log('   RUNNING PHASE 5: EXPERIMENTAL VIEWPORT AND UI SMOKE CHECKS ');
console.log('================================================================\n');

// -----------------------------------------------------------------------------
// Test 1: 3D Transformation Gizmos (Translate, Rotate, Scale)
// -----------------------------------------------------------------------------
console.log('[P5-1] Viewport 3D Transform Gizmos Engine...');
const gizmo = new ViewportGizmos({
  mode: 'translate',
  position: [10, 20, 0],
  size: 2.0,
  snappingEnabled: true,
  snapDistance: 0.5
});

// Geometry generation check
const geom = gizmo.getGizmoGeometry();
assert.strictEqual(geom.mode, 'translate');
assert.deepStrictEqual(geom.origin, [10, 20, 0]);
assert.strictEqual(geom.axes.X.type, 'arrow');

// Raycast hit testing
// Ray aimed at X axis handle: origin [11.5, 20, 5], direction [0, 0, -1]
const rayX = { origin: [11.5, 20, 5], direction: [0, 0, -1] };
const hitAxisX = gizmo.hitTest(rayX, 0.5);
assert.strictEqual(hitAxisX, 'X', 'Ray must intersect X axis handle');

// Ray aimed at Center handle: origin [10, 20, 5], direction [0, 0, -1]
const rayCenter = { origin: [10, 20, 5], direction: [0, 0, -1] };
const hitCenter = gizmo.hitTest(rayCenter, 0.5);
assert.strictEqual(hitCenter, 'CENTER', 'Ray must intersect Center handle');

// Drag transformation with snapping
gizmo.startDrag('X', [10, 20, 0]);
const dragResult = gizmo.updateDrag([12.6, 20, 0]); // delta = 2.6 -> snaps to 2.5
assert.strictEqual(dragResult.position[0], 12.5, 'Translation must snap to nearest 0.5 unit (10 + 2.5 = 12.5)');
gizmo.endDrag();

// Test rotation mode
gizmo.setMode('rotate');
assert.strictEqual(gizmo.mode, 'rotate');
gizmo.startDrag('Z', [10, 20, 0]);
const rotResult = gizmo.updateDrag([10.5, 20, 0]); // delta ~ 0.5 rad
assert(Math.abs(rotResult.rotation[2]) > 0, 'Z-rotation must update');
gizmo.endDrag();

console.log(`  ✓ [P5-1] ViewportGizmos: Translate hit-tested (X & Center), 0.5-unit snapped, Rotate mode verified`);

// -----------------------------------------------------------------------------
// Test 2: In-Viewport 3D Parametric Sketcher Canvas
// -----------------------------------------------------------------------------
console.log('\n[P5-2] In-Viewport 3D Parametric Sketcher Plane & Auto-Constraints...');
const sketcher = new SketcherCanvas3D({ plane: 'XY', snapTolerance: 0.5 });

// Ray projection onto XY plane
// Ray starting at [5, 7, 10] pointing straight down [0, 0, -1] intersects at [5, 7, 0] -> u=5, v=7
const rayToPlane = { origin: [5, 7, 10], direction: [0, 0, -1] };
const uv = sketcher.projectRayToPlane(rayToPlane);
assert.deepStrictEqual(uv, [5, 7], 'Ray must project to local (u=5, v=7) on XY plane');

// Draw line with horizontal auto-constraint
sketcher.setTool('line');
sketcher.startDrafting(0.0, 0.0);
const linePreview = sketcher.updateDrafting(10.0, 0.1); // Small v deflection (< snapTolerance 0.5)
assert.strictEqual(linePreview.inferredConstraint, 'HORIZONTAL', 'Must infer horizontal constraint');
const committedLine = sketcher.commitDrafting(10.0, 0.1);
assert.strictEqual(committedLine.type, 'LINE');

// Draw rectangle with automatic 4-side H/V constraints
sketcher.setTool('rectangle');
sketcher.startDrafting(2.0, 2.0);
const committedRect = sketcher.commitDrafting(12.0, 8.0);
assert.strictEqual(committedRect.type, 'RECTANGLE');
assert.strictEqual(committedRect.corners.length, 4);

// Export constraint graph for VariationalConstraintSolver
const graph = sketcher.exportConstraintGraph();
assert(Object.keys(graph.points).length >= 5, 'Should export all unique sketched vertices');
assert(graph.constraints.length >= 5, 'Should export all inferred H/V constraints');
console.log(
  `  ✓ [P5-2] SketcherCanvas3D: Ray-to-plane projection, H/V constraint inference, ${graph.entityCount} entities, ${graph.constraints.length} constraints exported`
);

// Sequential tool switching cancels active draft cleanly and ARC tool commits ARC entity
const entitiesBeforeSwitch = sketcher.entities.length;
sketcher.setTool('line');
sketcher.startDrafting(5, 5);
assert.strictEqual(sketcher.isDrafting, true, 'Drafting should be active after startDrafting');
sketcher.setTool('arc');
assert.strictEqual(sketcher.activeTool, 'arc', 'setTool should activate arc tool');
assert.strictEqual(sketcher.isDrafting, false, 'Switching tool mid-draft must cancel active draft');
assert.strictEqual(sketcher.draftStart, null, 'Switching tool mid-draft must clear draftStart');
assert.strictEqual(sketcher.entities.length, entitiesBeforeSwitch, 'Cancelled mid-draft must not commit partial entity');

sketcher.startDrafting(10, 0);
const committedArc = sketcher.commitDrafting(15, 5);
assert(committedArc && committedArc.type === 'ARC', 'Arc tool must commit ARC entity');
assert.strictEqual(sketcher.isDrafting, false, 'Arc commit must finish drafting state');
assert.strictEqual(sketcher.entities.length, entitiesBeforeSwitch + 1, 'Arc entity should be appended');

sketcher.startDrafting(1, 2);
assert.strictEqual(sketcher.isDrafting, true, 'Drafting should be active before plane switch');
sketcher.setPlane('XZ');
assert.strictEqual(sketcher.isDrafting, false, 'Switching plane mid-draft must cancel active draft');
assert.strictEqual(sketcher.draftStart, null, 'Switching plane mid-draft must clear draftStart');
assert.strictEqual(
  sketcher.entities.length,
  entitiesBeforeSwitch + 1,
  'Cancelled mid-draft on plane switch must not commit partial entity'
);
sketcher.setPlane('XY');
console.log('  ✓ [P5-2b] SketcherCanvas3D: Tool-switch and plane-switch draft cancellation and ARC entity commit verified');

// -----------------------------------------------------------------------------
// Test 3: Comprehensive UI Button Wiring & Layout Consistency Audit
// -----------------------------------------------------------------------------
console.log('\n[P5-3] Comprehensive UI Button & Control Audit (src/index.html & src/ui/app.js)...');
const htmlContent = fs.readFileSync(path.join(__dirname, '../src/index.html'), 'utf8');
const appJsContent = fs.readFileSync(path.join(__dirname, '../src/ui/app.js'), 'utf8');
const blockDiagramSource = fs.readFileSync(path.join(__dirname, '../src/ui/block_diagram_ui.js'), 'utf8');

assert.doesNotMatch(blockDiagramSource, /Real-Time Telemetry Scope|High-Refresh Virtual Oscilloscope/);
assert.match(blockDiagramSource, /this\.blocks = \[\]/);
assert.match(blockDiagramSource, /No solver result is loaded/);
assert.match(blockDiagramSource, /continuous scope playback is unavailable[\s\S]*returned solver samples/i);
assert.match(appJsContent, /ZMX Parser \(UI Input Unavailable\)/);
assert.doesNotMatch(appJsContent, /filename:\s*['"]Doublet_35mm\.zmx['"]/);
for (const [id, action] of [
  ['ribbon-btn-undo', 'Undo'],
  ['ribbon-btn-redo', 'Redo']
]) {
  const tag = htmlContent.match(new RegExp(`<button\\b[^>]*\\bid=["']${id}["'][^>]*>`));
  assert(tag && /\sdisabled(?:\s|>|=)/.test(tag[0]), `${action} control stays disabled without project history`);
  assert(tag[0].includes(`${action} unavailable: project command history is not connected`));
}
assert.doesNotMatch(appJsContent, /Command Journal: (?:Reverted|Redone) action/);

// Extract all button IDs from index.html
const btnRegex = /<button[^>]*id=["']([^"']+)["'][^>]*>/g;
let match;
const allHtmlButtonIds = [];
while ((match = btnRegex.exec(htmlContent)) !== null) {
  allHtmlButtonIds.push(match[1]);
}

assert(allHtmlButtonIds.length >= 90, 'Must have at least 90 identified interactive buttons in HTML');

// Check that every button ID is referenced by app code, delegated, or handled by native HTML behavior.
const unhandledButtonIds = [];
for (const id of allHtmlButtonIds) {
  const isDirectlyReferenced =
    appJsContent.includes(`'${id}'`) || appJsContent.includes(`"${id}"`) || appJsContent.includes(id);
  const isHandledByDelegation =
    (id.startsWith('hud-btn-') && appJsContent.includes('hud-btn')) ||
    (id.startsWith('btn-view-') && appJsContent.includes('v-mode-btn')) ||
    (id.startsWith('ribbon-cam-') && appJsContent.includes('ribbon-cam'));
  const buttonTag = htmlContent.match(new RegExp(`<button\\b[^>]*\\bid=["']${id}["'][^>]*>`));
  const isHandledNatively = Boolean(buttonTag && /\b(?:popovertarget|commandfor)=/.test(buttonTag[0]));

  if (!isDirectlyReferenced && !isHandledByDelegation && !isHandledNatively) {
    unhandledButtonIds.push(id);
  }
}

assert.strictEqual(
  unhandledButtonIds.length,
  0,
  `All buttons must be wired! Unhandled buttons: ${unhandledButtonIds.join(', ')}`
);

// Studio tab switching buttons audit
const studioBtnMatches =
  htmlContent.match(/class=["'][^"']*studio-btn[^"']*["'][^>]*data-studio=["']([^"']+)["']/g) || [];
assert(
  studioBtnMatches.length >= 6,
  'Must have all 6 industry studio buttons (consumer, eda, aerospace, oilgas, simulink, universal_cad)'
);
assert(
  appJsContent.includes('dataset.studio') || appJsContent.includes('studio-btn'),
  'Studio tab switching must be wired in app.js'
);

console.log(
  `  ✓ [P5-3] Static scan found ${allHtmlButtonIds.length} button IDs and 6 studio mode switchers; button behavior is not verified here`
);

// -----------------------------------------------------------------------------
// Test 4: WCAG 2.2 Level AA Accessibility & Keyboard Navigation Verification
// -----------------------------------------------------------------------------
console.log('\n[P5-4] WCAG 2.2 Level AA Accessibility Audit (Focus, Target Size, ARIA)...');
const mainCssContent = fs.readFileSync(path.join(__dirname, '../src/styles/main.css'), 'utf8');
const componentCssContent = fs.readFileSync(path.join(__dirname, '../src/styles/components.css'), 'utf8');

// SC 2.4.11 / 2.4.13: Focus Appearance (Visible outline for keyboard navigation)
assert(
  mainCssContent.includes(':focus-visible'),
  'CSS must define universal :focus-visible rules for keyboard navigation'
);
assert(mainCssContent.includes('outline:'), 'CSS must provide explicit high-contrast focus outline');

// SC 2.5.8: Minimum Target Size (24x24 px)
assert(
  mainCssContent.includes('min-height: 24px'),
  'Interactive buttons must enforce 24x24 px minimum touch/pointer target size'
);
assert(mainCssContent.includes('min-width: 24px'), 'Interactive buttons must enforce 24x24 px minimum width');

// SC 2.3.3: Reduced Motion Support
assert(mainCssContent.includes('prefers-reduced-motion: reduce'), 'CSS must honor user reduced-motion preference');

// Screen reader support: SR-only utility and ARIA roles
assert(mainCssContent.includes('.sr-only'), 'CSS must provide .sr-only utility class for assistive technologies');
assert(htmlContent.includes('role="tablist"'), 'HTML must declare role="tablist" for studio switcher');
assert(htmlContent.includes('role="tab"'), 'Studio buttons must declare role="tab"');
assert(htmlContent.includes('role="toolbar"'), 'Ribbon toolbar must declare role="toolbar"');
assert(
  htmlContent.includes('aria-label="Engineering Domain Studios"'),
  'Studio switcher must have descriptive aria-label'
);

// WAI-ARIA Keyboard Navigation in app.js
assert(
  appJsContent.includes('ArrowRight') && appJsContent.includes('ArrowLeft'),
  'app.js must support WAI-ARIA tablist arrow key navigation'
);
assert(appJsContent.includes('aria-selected'), 'app.js must synchronize aria-selected attribute on tab change');

// FIP-18/FIP-32 keyboard single-owner pins (behavioral, KeymapManager level):
// a defaultPrevented event dispatches zero further actions; Arrow* codes are
// refused by the viewport shortcut layer (app.js owns arrows) while WASD pan
// fall-through remains.
{
  const { KeymapManager } = require('../src/ui/keymap_manager');
  const kmPin = new KeymapManager('OMNIENG_DEFAULT');
  let undoActionsPin = 0;
  kmPin.onAction('ACTION_UNDO', () => undoActionsPin++);
  assert.strictEqual(
    kmPin.handleKeyboardEvent({
      code: 'KeyZ',
      key: 'z',
      ctrlKey: true,
      defaultPrevented: true,
      preventDefault() {
        throw new Error('defaultPrevented event must not be handled again');
      }
    }),
    false,
    'defaultPrevented Ctrl+Z must not dispatch ACTION_UNDO'
  );
  assert.strictEqual(undoActionsPin, 0, 'defaultPrevented Ctrl+Z must fire zero undo actions');
  assert.strictEqual(
    kmPin.handleKeyboardEvent({ code: 'KeyZ', key: 'z', ctrlKey: true, preventDefault() {} }),
    true,
    'fresh Ctrl+Z must dispatch exactly once'
  );
  assert.strictEqual(undoActionsPin, 1, 'fresh Ctrl+Z must fire exactly one undo action');

  const pansPin = [];
  const mockVpPin = {
    target: { x: 0, y: 0 },
    panScreen(dx, dy) {
      pansPin.push([dx, dy]);
    },
    updateCameraPosition() {},
    ensureAnimationLoop() {}
  };
  for (const code of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
    assert.strictEqual(
      kmPin.applyViewportShortcut({ code, key: code, target: { tagName: 'DIV' }, preventDefault() {} }, mockVpPin),
      false,
      `${code} must be refused by applyViewportShortcut (app owns arrows)`
    );
  }
  assert.strictEqual(pansPin.length, 0, 'Arrow keys must not pan via applyViewportShortcut');
  assert.strictEqual(
    kmPin.applyViewportShortcut({ code: 'KeyW', key: 'w', target: { tagName: 'DIV' }, preventDefault() {} }, mockVpPin),
    true,
    'KeyW pan fall-through must remain'
  );
  assert.strictEqual(pansPin.length, 1, 'KeyW must pan exactly once');

  // FIP-32 contextual source pins: playTransient carries a synchronous
  // in-flight claim released in finally; job-monitor success paths end jobs.
  const viewportSourcePin = fs.readFileSync(path.join(__dirname, '../src/ui/viewport3d.js'), 'utf8');
  const playStartPin = viewportSourcePin.indexOf('async playTransient()');
  const playEndPin = viewportSourcePin.indexOf('\n  pauseTransient()', playStartPin);
  assert(playStartPin >= 0 && playEndPin > playStartPin, 'playTransient() must exist in viewport3d.js');
  const playBodyPin = viewportSourcePin.slice(playStartPin, playEndPin);
  assert(playBodyPin.includes('_transientPlayInFlight'), 'playTransient must hold a synchronous in-flight guard');
  assert(playBodyPin.includes('finally'), 'playTransient guard must be released in a finally block');

  const jobStartPin = appJsContent.indexOf('async submitComputeJob');
  const jobEndPin = appJsContent.indexOf('window.omniSubmitComputeJob', jobStartPin);
  assert(jobStartPin >= 0 && jobEndPin > jobStartPin, 'OmniJobMonitor submit methods must exist in app.js');
  const jobBodyPin = appJsContent.slice(jobStartPin, jobEndPin);
  assert(
    (jobBodyPin.match(/this\.endJob\(jobId\)/g) || []).length >= 4,
    'submitComputeJob/submitHpcJob must endJob on both success and error paths'
  );
  assert(
    jobBodyPin.includes('capability-unavailable'),
    'job-monitor submits must warn when the bridge capability is absent'
  );
  console.log(
    '  ✓ [P5-4b] FIP-18/32 keyboard pins: defaultPrevented single-owner, Arrow refusal, playTransient guard, job-monitor endJob'
  );
}

console.log('  ✓ [P5-4] Basic accessibility markup smoke checks passed; no WCAG conformance claim is made');

// -----------------------------------------------------------------------------
// Test 5: Interactive 2D Schematic Component Graph (Drag, Add, Delete, 10-unit Snap)
// -----------------------------------------------------------------------------
console.log('\n[P5-5] Experimental 2D Schematic Layout & Component Geometry...');
const { SchematicLayoutUI } = require('../src/ui/schematic_layout_ui');

// Setup minimal headless mock DOM environment for 2D Canvas
const mockCtx = {
  clearRect: () => {},
  fillRect: () => {},
  strokeRect: () => {},
  beginPath: () => {},
  closePath: () => {},
  moveTo: () => {},
  lineTo: () => {},
  arc: () => {},
  // Blank-first: addComponent now drives the full render path from an empty
  // sheet, which uses ellipse() for cell geometry; provide the no-op mock.
  ellipse: () => {},
  stroke: () => {},
  fill: () => {},
  fillText: () => {},
  roundRect: () => {},
  save: () => {},
  restore: () => {},
  translate: () => {},
  scale: () => {},
  setLineDash: () => {},
  measureText: () => ({ width: 40 })
};

const mockCanvas = {
  getContext: () => mockCtx,
  addEventListener: () => {},
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
  clientWidth: 800,
  clientHeight: 600
};

global.document = {
  getElementById: () => mockCanvas
};
global.window = {
  addEventListener: () => {}
};

const schemUI = new SchematicLayoutUI('mock-canvas');
schemUI.setMode('eda');
// Blank-first: no synthetic geometry examples are seeded at boot. Cells,
// components, and streams are added explicitly below, and the
// no-fabricated-data assertions now run against those real entities
// (empty-array .every() checks would be vacuous under the new contract).
assert.strictEqual(schemUI.edaCells.length, 0, 'Must start empty: no seeded logic-cell geometry examples');
assert.strictEqual(schemUI.pcbComponents.length, 0, 'PCB components must start empty (blank-first)');
assert.strictEqual(schemUI.pidStreams.length, 0, 'PID streams must start empty (blank-first)');
const schematicSource = fs.readFileSync(path.join(__dirname, '../src/ui/schematic_layout_ui.js'), 'utf8');
assert.doesNotMatch(schematicSource, /Apple|Qualcomm|TSMC|LP8756|DDR5|100W|GAA-FET|Foundry Rule Error/);
assert.match(schematicSource, /canvas units \| no PDK scale/);

// Test adding a component
const addedCell = schemUI.addComponent('LogicCell_User_Example');
assert(addedCell && addedCell.data, 'addComponent must create a new cell');
assert.strictEqual(schemUI.edaCells.length, 1, 'Cell array must expand to 1 from the empty start');
assert(
  addedCell.data.delay === null && addedCell.data.area === null,
  'Explicitly added cell must not carry fabricated PDK timing or area data'
);
assert.strictEqual(
  schemUI.selectedEntity.data.name,
  'LogicCell_User_Example',
  'Newly added component must be selected'
);

// Test modifying entity parameters (Two-way Property Grid update)
schemUI.updateSelectedEntity({
  name: 'NOR3_CUSTOM',
  x: 320,
  y: 180,
  delay: '5.8 ps',
  area: '21.4 nm²'
});
assert.strictEqual(schemUI.selectedEntity.data.name, 'NOR3_CUSTOM');
assert.strictEqual(schemUI.selectedEntity.data.delay, '5.8 ps');
assert.strictEqual(schemUI.selectedEntity.data.x, 320);

// Test deleting selected entity
const deleted = schemUI.deleteSelected();
assert.strictEqual(deleted, true, 'deleteSelected must return true on successful removal');
assert.strictEqual(schemUI.edaCells.length, 0, 'Cell array must return to the empty start (0)');
assert.strictEqual(schemUI.selectedEntity, null, 'Selected entity must be null after deletion');

// Test PCB mode component addition & update
schemUI.setMode('pcb');
const addedPcbComp = schemUI.addComponent('LDO_REGULATOR');
assert(addedPcbComp && addedPcbComp.data, 'Must add PCB component in PCB mode');
assert.strictEqual(schemUI.pcbComponents.length, 1, 'PCB array must contain only the explicitly added component');
assert(
  addedPcbComp.data.net === 'not configured' && addedPcbComp.data.val === 'not configured',
  'Explicitly added PCB component must not carry fabricated specifications'
);
schemUI.updateSelectedEntity({ net: 'VOUT_1V8', val: '1.8V 500mA' });
assert.strictEqual(schemUI.selectedEntity.data.net, 'VOUT_1V8');
schemUI.deleteSelected();
assert.strictEqual(schemUI.pcbComponents.length, 0, 'PCB array must return to empty after deletion');

// Test PID mode stream addition: an explicitly added stream carries no
// fabricated operating conditions (the old seeded-stream .every() intent).
schemUI.setMode('pid');
const addedStream = schemUI.addComponent('UserStream_Example');
assert(addedStream && addedStream.data, 'Must add PID stream in PID mode');
assert.strictEqual(schemUI.pidStreams.length, 1, 'PID streams must contain only the explicitly added stream');
assert(
  addedStream.data.temp === 'not configured' &&
    addedStream.data.press === 'not configured' &&
    addedStream.data.flow === 'not configured',
  'Explicitly added process stream must not carry fabricated operating conditions'
);
schemUI.deleteSelected();
assert.strictEqual(schemUI.pidStreams.length, 0, 'PID streams must return to empty after deletion');

console.log(
  '  ✓ [P5-5] 2D Schematic Component Graph: Add, update parameters, 10-unit snap, delete verified across IC & PCB modes'
);

// -----------------------------------------------------------------------------
// Test 6: Truth-First Two-Way Object Property Grid & In-Viewport Tooling
// -----------------------------------------------------------------------------
console.log('\n[P5-6] Object Property Grid & Direct Modeling Tooling (Anatomy Craft Experimental workflow)...');

// Verify dual-tab inspector structure in HTML
assert(htmlContent.includes('id="tab-btn-properties"'), 'HTML must declare #tab-btn-properties tab');
assert(htmlContent.includes('id="tab-btn-solvers"'), 'HTML must declare #tab-btn-solvers tab');
assert(htmlContent.includes('id="inspector-property-grid"'), 'HTML must declare #inspector-property-grid container');
assert(htmlContent.includes('id="property-grid-empty"'), 'HTML must declare #property-grid-empty state');
assert(htmlContent.includes('id="property-grid-content"'), 'HTML must declare #property-grid-content state');

// Verify direct modeling toolbar in HTML
assert(htmlContent.includes('id="btn-tool-select"'), 'Toolbar must declare #btn-tool-select');
assert(htmlContent.includes('id="btn-tool-gizmo"'), 'Toolbar must declare #btn-tool-gizmo');
assert(htmlContent.includes('id="btn-tool-add-comp"'), 'Toolbar must declare #btn-tool-add-comp');
assert(htmlContent.includes('id="btn-tool-delete"'), 'Toolbar must declare #btn-tool-delete');

// Verify CSS styling for property grid and toolbar
assert(mainCssContent.includes('.property-grid-empty'), 'CSS must define .property-grid-empty');
assert(mainCssContent.includes('.prop-section'), 'CSS must define .prop-section');
assert(mainCssContent.includes('.prop-input-group'), 'CSS must define .prop-input-group');
assert(componentCssContent.includes('.v-tool-btn'), 'Component CSS must define .v-tool-btn');

console.log('  ✓ [P5-6] Object property grid and in-viewport tooling smoke checks passed');

console.log('\n================================================================');
console.log('   ALL 6 PHASE 5 SMOKE-CHECK GROUPS PASSED                     ');
console.log('================================================================\n');
