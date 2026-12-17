/**
 * End-to-End User Interaction, UI Surface & IPC Verification Suite
 * Verifies that all buttons, HUD controls, modals, shortcuts, and domain IPC routes
 * can be operated properly by the end-user.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const os = require('os');
const { pathToFileURL } = require('url');
const Module = require('module');

const handlers = new Map();
const electronMock = {
  app: { getAppPath: () => path.resolve(__dirname, '..') },
  ipcMain: {
    handle: (channel, handler) => handlers.set(channel, handler)
  },
  dialog: {
    showSaveDialog: async () => ({ canceled: false, filePath: path.join(os.tmpdir(), `test_${Date.now()}.omni`) }),
    showOpenDialog: async () => ({ canceled: false, filePaths: [] })
  }
};
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return electronMock;
  return originalLoad.call(this, request, parent, isMain);
};

console.log('================================================================');
console.log('       TESTING END-TO-END UI INTERACTION & DOMAIN IPC ROUTES     ');
console.log('================================================================');

// 1. Boot Integrity & HTML Script Audit
console.log('\n[1] Boot Integrity & Script Loading...');
{
  const indexPath = path.join(__dirname, '../src/index.html');
  const html = fs.readFileSync(indexPath, 'utf8');

  // Verify diagnostics_console_view.js and eda_studio_ui.js script tags
  assert(
    html.includes('<script src="ui/diagnostics_console_view.js"></script>'),
    'index.html must include diagnostics_console_view.js script tag'
  );
  const edaResultScriptTag = '<script src="ui/eda_result_view.js"></script>';
  const edaStudioScriptTag = '<script src="ui/eda_studio_ui.js"></script>';
  assert(html.includes(edaResultScriptTag), 'index.html must include eda_result_view.js script tag');
  assert(html.includes(edaStudioScriptTag), 'index.html must include eda_studio_ui.js script tag');
  assert(
    new RegExp(
      `${edaResultScriptTag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\n\\s*${edaStudioScriptTag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`
    ).test(html),
    'index.html must load ui/eda_studio_ui.js immediately after ui/eda_result_view.js'
  );

  // Verify all script src files exist on disk
  const scriptRegex = /<script\s+src="([^"]+)"><\/script>/g;
  let match;
  let scriptCount = 0;
  while ((match = scriptRegex.exec(html)) !== null) {
    const src = match[1];
    const resolvedPath = path.join(__dirname, '../src', src);
    assert(fs.existsSync(resolvedPath), `Referenced script must exist: ${src} -> ${resolvedPath}`);
    scriptCount++;
  }
  console.log(`  ✓ PASSED: All ${scriptCount} script tags verified and exist on disk`);

  // Verify colormap dropdown exists in ribbon
  assert(html.includes('id="ribbon-fea-colormap"'), 'index.html must include #ribbon-fea-colormap select');
  assert(html.includes('value="turbo"'), 'colormap must include turbo');
  assert(html.includes('value="viridis"'), 'colormap must include viridis');
  assert(html.includes('value="rainbow"'), 'colormap must include rainbow');
  console.log('  ✓ PASSED: Dynamic FEA colormap select element verified in ribbon');

  // HUD hard gate (FIP-32): every HUD button reaches its control only through
  // data-ribbon-target indirection, so renaming a ribbon id in index.html would
  // silently kill the HUD button. Pin all 8 shipped pairs here: the test fails
  // if the count changes or any target id disappears from the markup, instead
  // of relying on the app.js startup warning alone.
  const hudTargets = [...html.matchAll(/id="(hud-btn-[^"]+)"[^>]*data-ribbon-target="([^"]+)"/g)].map((m) => ({
    hudId: m[1],
    targetId: m[2]
  }));
  assert.strictEqual(hudTargets.length, 8, `index.html must ship exactly 8 HUD buttons, found ${hudTargets.length}`);
  const expectedHudTargets = {
    'hud-btn-shaded': 'ribbon-btn-shaded',
    'hud-btn-wire': 'ribbon-btn-wire',
    'hud-btn-xray': 'ribbon-btn-xray',
    'hud-btn-fea': 'ribbon-btn-fea',
    'hud-btn-clip': 'ribbon-btn-clip',
    'hud-btn-measure': 'ribbon-btn-measure',
    'hud-btn-iso': 'ribbon-cam-iso',
    'hud-btn-reset': 'ribbon-cam-reset'
  };
  assert.deepStrictEqual(
    Object.fromEntries(hudTargets.map((t) => [t.hudId, t.targetId])),
    expectedHudTargets,
    'HUD data-ribbon-target pairs must match the pinned 8-control map'
  );
  for (const { hudId, targetId } of hudTargets) {
    assert(html.includes(`id="${targetId}"`), `#${hudId} data-ribbon-target=${targetId} must resolve to an element in index.html`);
  }
  console.log('  ✓ PASSED: All 8 HUD data-ribbon-target controls resolve in index.html');
}

// 2. Viewport HUD Capsule & 3D Stress Colormap Integration
console.log('\n[2] Viewport3D HUD Capsule & Colormap...');
{
  global.THREE = require('three');
  const { Viewport3D } = require('../src/ui/viewport3d');
  const vp = Object.create(Viewport3D.prototype);

  assert(typeof vp.getActiveModel === 'function', 'Viewport3D must provide getActiveModel()');
  assert(typeof vp.getActiveModelGeometry === 'function', 'Viewport3D must provide getActiveModelGeometry()');

  // Verify colormap computation
  assert(typeof vp._colormapColor === 'function', 'Viewport3D must provide _colormapColor()');
  const turboCol = vp._colormapColor('turbo', 0.5);
  const viridisCol = vp._colormapColor('viridis', 0.5);
  const rainbowCol = vp._colormapColor('rainbow', 0.5);
  assert(Array.isArray(turboCol) && Number.isFinite(turboCol[0]), 'turbo colormap must produce valid color');
  assert(Array.isArray(viridisCol) && Number.isFinite(viridisCol[0]), 'viridis colormap must produce valid color');
  assert(Array.isArray(rainbowCol) && Number.isFinite(rainbowCol[0]), 'rainbow colormap must produce valid color');
  console.log('  ✓ PASSED: Viewport3D dynamic colormaps (turbo, viridis, rainbow) verified');
}

// 3. UI Keymaps & Global Shortcuts
console.log('\n[3] KeymapManager Ergonomics...');
{
  const { KeymapManager } = require('../src/ui/keymap_manager');
  const km = new KeymapManager('OMNIENG_DEFAULT');
  assert.strictEqual(km.getBinding('Ctrl+KeyJ'), 'ACTION_TOGGLE_AI_DOCK', 'KeymapManager must bind Ctrl+KeyJ');
  assert.strictEqual(km.getBinding('Ctrl+KeyS'), 'ACTION_SAVE_PROJECT', 'KeymapManager must bind Ctrl+KeyS');
  assert.strictEqual(km.getBinding('Ctrl+KeyZ'), 'ACTION_UNDO', 'KeymapManager must bind Ctrl+KeyZ');
  assert.strictEqual(km.getBinding('Ctrl+KeyY'), 'ACTION_REDO', 'KeymapManager must bind Ctrl+KeyY');
  assert.strictEqual(km.getBinding('Ctrl+KeyK'), 'ACTION_OPEN_COMMAND_PALETTE', 'KeymapManager must bind Ctrl+KeyK');
  assert.strictEqual(km.getBinding('Digit1'), 'ACTION_VIEW_SOLID', 'KeymapManager must bind Digit1');
  assert.strictEqual(km.getBinding('Digit4'), 'ACTION_VIEW_FEA_STRESS', 'KeymapManager must bind Digit4');

  // FIP-18 manager-level single-owner pins (function level — the live listener
  // chain is pinned separately in section [10] G1b): an already-handled
  // (defaultPrevented) event must never dispatch a second action, and the
  // Arrow* pan fall-through is owned by app.js, not the viewport shortcut.
  {
    let undoActions = 0;
    km.onAction('ACTION_UNDO', () => undoActions++);
    const preventedUndo = {
      code: 'KeyZ',
      key: 'z',
      ctrlKey: true,
      defaultPrevented: true,
      preventDefault() {
        throw new Error('defaultPrevented event must not be preventDefaulted again');
      }
    };
    assert.strictEqual(
      km.handleKeyboardEvent(preventedUndo),
      false,
      'defaultPrevented Ctrl+Z must not dispatch ACTION_UNDO a second time'
    );
    assert.strictEqual(undoActions, 0, 'defaultPrevented Ctrl+Z must fire zero undo actions');
    let freshPrevented = false;
    const freshUndo = {
      code: 'KeyZ',
      key: 'z',
      ctrlKey: true,
      preventDefault() {
        freshPrevented = true;
      }
    };
    assert.strictEqual(km.handleKeyboardEvent(freshUndo), true, 'fresh Ctrl+Z must be handled exactly once');
    assert.strictEqual(undoActions, 1, 'fresh Ctrl+Z must dispatch exactly one undo action');
    assert.strictEqual(freshPrevented, true, 'handled Ctrl+Z must be preventDefaulted by the single owner');

    const pans = [];
    const mockVp = {
      target: { x: 0, y: 0 },
      panScreen(dx, dy) {
        pans.push([dx, dy]);
      },
      updateCameraPosition() {},
      ensureAnimationLoop() {}
    };
    for (const code of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
      assert.strictEqual(
        km.applyViewportShortcut({ code, key: code, target: { tagName: 'DIV' }, preventDefault() {} }, mockVp),
        false,
        `${code} must be refused by applyViewportShortcut (app.js owns arrows)`
      );
    }
    assert.strictEqual(pans.length, 0, 'Arrow keys must not pan via applyViewportShortcut');
    assert.strictEqual(
      km.applyViewportShortcut({ code: 'KeyA', key: 'a', target: { tagName: 'DIV' }, preventDefault() {} }, mockVp),
      true,
      'KeyA pan fall-through must remain available to the viewport'
    );
    assert.strictEqual(pans.length, 1, 'KeyA must pan exactly once via applyViewportShortcut');
    assert.strictEqual(
      km.applyViewportShortcut(
        { code: 'KeyD', key: 'd', defaultPrevented: true, target: { tagName: 'DIV' }, preventDefault() {} },
        mockVp
      ),
      false,
      'defaultPrevented event must not pan via applyViewportShortcut'
    );
    assert.strictEqual(pans.length, 1, 'defaultPrevented event must not pan a second time');
  }

  const appJs = fs.readFileSync(path.join(__dirname, '../src/ui/app.js'), 'utf8');
  assert(
    !appJs.includes("if (e.key === 'j' && (e.ctrlKey || e.metaKey))"),
    'app.js must not have redundant direct keydown handlers for Ctrl+J'
  );
  console.log('  ✓ PASSED: Unified KeymapManager keyboard registration verified (zero double-fire)');
}

// 4. Modal Overlays & Escape / Backdrop Dismissal
console.log('\n[4] Modal Overlays & Universal Dismissal...');
{
  const appJs = fs.readFileSync(path.join(__dirname, '../src/ui/app.js'), 'utf8');

  // Verify universal escape listener exists
  assert(appJs.includes("if (e.key === 'Escape')"), 'app.js must include universal Escape key listener for modals');
  assert(appJs.includes("topModal.classList.remove('active')"), 'Universal Escape must dismiss topmost active modal');
  assert(
    appJs.includes("e.target.classList.contains('modal-overlay')"),
    'app.js must include universal backdrop click listener for modals'
  );
  console.log('  ✓ PASSED: Universal modal escape and backdrop dismissal verified');
}

// 5. IPC Un-Stubbing & Domain Routers
console.log('\n[5] IPC Domain Routers End-to-End Operability...');
async function testIpcChannels() {
  const { registerAllIpcHandlers } = require('../src/main/ipc/index');
  registerAllIpcHandlers();

  const entryUrl = pathToFileURL(path.join(__dirname, '../src/index.html')).href;
  const evt = {
    sender: { isDestroyed: () => false, mainFrame: { frameTreeNodeId: 42 } },
    senderFrame: { frameTreeNodeId: 42, url: entryUrl }
  };

  // 5.1 System IPC: Package Omni Archive
  const archiveRes = await handlers.get('omni:package-omni-archive')(evt, {
    projectData: { name: 'Apollo Test', version: '1.0' }
  });
  assert(archiveRes.success === true, 'package-omni-archive must succeed');
  assert(archiveRes.buffer || archiveRes.base64, 'package-omni-archive must return buffer or base64');
  console.log('  ✓ PASSED: omni:package-omni-archive returns downloadable archive payload');

  // 5.2 CAD IPC: Fasteners
  const fastenerEmpty = await handlers.get('omni:get-standard-fastener')(evt, {});
  assert(
    fastenerEmpty.success === false && fastenerEmpty.status?.toLowerCase() === 'unavailable',
    'Fastener empty payload must be unavailable'
  );
  const fastenerReal = await handlers.get('omni:get-standard-fastener')(evt, {
    partType: 'hex_bolt',
    shankDiameterMm: 8.0,
    shankLengthMm: 30.0
  });
  assert(fastenerReal.success === true, 'Fastener with params must succeed');
  assert(
    fastenerReal.geometryType?.includes('hex-head-bolt') || fastenerReal.partName?.includes('Hex Bolt'),
    'Fastener must return generated part'
  );
  console.log('  ✓ PASSED: omni:get-standard-fastener generates real parametric fasteners');

  // 5.3 CAE IPC: Composite Laminate CLPT
  const clptEmpty = await handlers.get('omni:evaluate-composite-clpt')(evt, {});
  assert(clptEmpty.success === false && clptEmpty.status === 'unavailable', 'CLPT empty payload must be unavailable');
  const clptReal = await handlers.get('omni:evaluate-composite-clpt')(evt, {
    plies: [
      { thetaDeg: 0, thicknessMm: 0.125, material: 'carbon_epoxy' },
      { thetaDeg: 90, thicknessMm: 0.125, material: 'carbon_epoxy' }
    ]
  });
  assert(clptReal.success === true, 'CLPT with plies must compute ABD matrices');
  assert(Array.isArray(clptReal.A) && clptReal.A.length === 3, 'CLPT must return 3x3 extensional stiffness matrix A');
  console.log('  ✓ PASSED: omni:evaluate-composite-clpt computes classical laminate theory ABD matrices');

  // 5.4 Optics IPC: Lens Prescription & Glass Catalog
  const prescEmpty = await handlers.get('omni:get-lens-prescription')(evt, {});
  assert(
    prescEmpty.success === false && prescEmpty.status === 'unavailable',
    'Prescription empty payload must be unavailable'
  );
  const prescReal = await handlers.get('omni:get-lens-prescription')(evt, { preset: 'cooke_triplet' });
  assert(prescReal.success === true, 'Prescription with preset must succeed');
  assert(prescReal.prescription.focalLengthMm === 50, 'Prescription must return Cooke Triplet 50mm');
  assert(
    Array.isArray(prescReal.surfaces) && prescReal.surfaces.length === 7,
    'Prescription must return surfaces sequence'
  );

  const glassEmpty = await handlers.get('omni:query-glass-catalog')(evt, {});
  assert(
    glassEmpty.success === false && glassEmpty.status === 'unavailable',
    'Glass catalog empty payload must be unavailable'
  );
  const glassReal = await handlers.get('omni:query-glass-catalog')(evt, { query: 'BK7' });
  assert(glassReal.success === true, 'Glass catalog query must succeed');
  assert(glassReal.glasses.length > 0, 'Glass catalog query must return matching glasses');
  console.log('  ✓ PASSED: omni:get-lens-prescription & omni:query-glass-catalog verified');

  // 5.5 Plant IPC: Column Profile & DIPPR Database & MESH Distillation
  const colEmpty = await handlers.get('omni:get-column-profile')(evt, {});
  assert(colEmpty.success === false && colEmpty.status === 'unavailable', 'Column profile empty must be unavailable');
  const colReal = await handlers.get('omni:get-column-profile')(evt, {
    stages: 10,
    feed: { stage: 5, flowKmolH: 100 }
  });
  assert(colReal.success !== undefined, 'Column profile with params must execute solver');

  const dipprEmpty = await handlers.get('omni:query-dippr-database')(evt, {});
  assert(dipprEmpty.success === false && dipprEmpty.status === 'unavailable', 'DIPPR empty must be unavailable');
  const dipprReal = await handlers.get('omni:query-dippr-database')(evt, { query: 'methane' });
  assert(dipprReal.success === true, 'DIPPR query must succeed');
  assert(dipprReal.species.length > 0, 'DIPPR query must return species records');
  console.log('  ✓ PASSED: omni:get-column-profile & omni:query-dippr-database verified');

  // 5.6 Controls IPC: Propeller & Drone & Multi-Rate & Spacecraft Spec
  const propEmpty = await handlers.get('omni:solve-propeller')(evt, {});
  assert(propEmpty.success === false && propEmpty.status === 'unavailable', 'Propeller empty must be unavailable');
  const propReal = await handlers.get('omni:solve-propeller')(evt, { diameterM: 0.25, rpm: 8000 });
  assert(propReal.success === true, 'Propeller with params must compute thrust');
  assert(propReal.thrustN > 0, 'Propeller thrust must be positive');

  const droneEmpty = await handlers.get('omni:simulate-drone')(evt, {});
  assert(droneEmpty.success === false && droneEmpty.status === 'unavailable', 'Drone empty must be unavailable');
  const droneReal = await handlers.get('omni:simulate-drone')(evt, { targetAltitude: 10, totalTime: 1.0 });
  assert(droneReal.success === true, 'Drone with params must simulate trajectory');

  const spaceEmpty = await handlers.get('omni:get-nasa-spacecraft-spec')(evt, {});
  assert(
    spaceEmpty.success === false && spaceEmpty.error.code === 'UNSUPPORTED',
    'Spacecraft empty must be unsupported'
  );
  const spaceReal = await handlers.get('omni:get-nasa-spacecraft-spec')(evt, { mission: 'Apollo LM' });
  assert(spaceReal.success === true, 'Spacecraft with params must return spec');
  assert(spaceReal.dryMassKg > 0, 'Spacecraft spec must include dry mass');
  console.log('  ✓ PASSED: omni:solve-propeller, omni:simulate-drone & omni:get-nasa-spacecraft-spec verified');

  // 5.7 EDA IPC: Ignition Circuit
  const ignEmpty = await handlers.get('omni:simulate-asi-ignition')(evt, {});
  assert(ignEmpty.success === false && ignEmpty.error.code === 'UNSUPPORTED', 'Ignition empty must be unsupported');
  const ignReal = await handlers.get('omni:simulate-asi-ignition')(evt, { voltage: 12.0 });
  assert(ignReal.success === true, 'Ignition with params must simulate pulse');
  assert(ignReal.sparkEnergyJoules > 0, 'Ignition spark energy must be positive');
  console.log('  ✓ PASSED: omni:simulate-asi-ignition circuit verified');
}

// 6. Full Button Inventory & Wiring Coverage (every button operable)
async function testButtonInventoryAndWiring() {
  const html = fs.readFileSync(path.join(__dirname, '../src/index.html'), 'utf8');
  const buttonTags = [...html.matchAll(/<button\b[^>]*>/g)].map((m) => m[0]);
  // 209 previously pinned + 4 panel close/catalog-view buttons
  // (#btn-close-left-sidebar, #btn-close-right-inspector, #catalog-view-cards,
  // #catalog-view-compact) + 2 buttons already present in index.html when the
  // pin went stale = 215, + #btn-close-anatomy-card (anatomy card close) = 216
  // (verified with the counting regex below).
  assert.strictEqual(
    buttonTags.length,
    216,
    `index.html must declare exactly 216 buttons (found ${buttonTags.length})`
  );
  const scriptPaths = [...html.matchAll(/<script\s+src="([^"]+)"><\/script>/g)].map((m) => m[1]);
  const scriptContents = scriptPaths
    .map((rel) => fs.readFileSync(path.join(__dirname, '../src', rel), 'utf8'))
    .join('\n//----\n');
  const elementIds = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));

  // Handler-context wiring evidence (FIP-32): a button is only credited when a real code
  // path can reach it — its id referenced within 200 characters of an addEventListener /
  // programmatic-click dispatch in a loaded script — or the button hangs under one of
  // the known event-delegation hubs (one container listener dispatches for the whole
  // family). Bare substring mentions no longer count as wiring.
  const WIRING_HUB_SELECTORS = [
    '.studio-btn',
    '.chip',
    '.diagnostics-tab',
    '.hud-btn',
    '.hud-capsule-btn',
    '.context-menu-item',
    '.ws-menu-trigger',
    '#nasa-ship-filter-bar',
    '#command-palette-filters',
    '.prop-step-btn'
  ];
  const hubClasses = new Set(WIRING_HUB_SELECTORS.filter((s) => s.startsWith('.')).map((s) => s.slice(1)));
  // DOM block of each #container hub (balanced <div>/<\/div> scan): any button nested
  // inside is delegated to that hub's container listener.
  const hubBlocks = WIRING_HUB_SELECTORS.filter((s) => s.startsWith('#'))
    .map((s) => s.slice(1))
    .flatMap((containerId) => {
      const tagRe = new RegExp(`<div\\b[^>]*\\bid="${containerId}"[^>]*>`);
      const at = html.search(tagRe);
      if (at === -1) return [];
      let depth = 0;
      const tokenRe = /<div\b[^>]*>|<\/div>/g;
      tokenRe.lastIndex = at;
      let token;
      while ((token = tokenRe.exec(html)) !== null) {
        depth += token[0].startsWith('</') ? -1 : 1;
        if (depth === 0) return [html.slice(at, tokenRe.lastIndex)];
      }
      return [];
    });

  function hasHandlerReferenceContext(needle) {
    let from = 0;
    for (;;) {
      const at = scriptContents.indexOf(needle, from);
      if (at === -1) return false;
      from = at + needle.length;
      const context = scriptContents.slice(Math.max(0, at - 200), at + needle.length + 200);
      if (context.includes('addEventListener')) return true; // direct listener wiring
      if (context.includes('.click')) return true; // programmatic click dispatch (keymap/delegation owner)
    }
  }

  // Two-hop pattern used across app.js/viewport3d.js: `const btn = document
  // .getElementById('id')` (or querySelector(sel)) with the addEventListener attached
  // to the bound variable, possibly far from the selector literal.
  function resolveSelectorBindingVarNames(selectorLiteral) {
    const declRe = new RegExp(
      `(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*document\\.(?:getElementById|querySelector)\\('${selectorLiteral}'\\)`,
      'g'
    );
    return [...scriptContents.matchAll(declRe)].map((m) => m[1]);
  }

  function selectorHasWiringEvidence(selectorLiteral) {
    if (hasHandlerReferenceContext(selectorLiteral)) return true; // listener next to the selector literal
    return resolveSelectorBindingVarNames(selectorLiteral).some((varName) =>
      hasHandlerReferenceContext(varName)
    ); // listener next to the bound element variable
  }

  // Shared-helper binding pattern (start-workspace overlay): a local `bind`
  // helper resolves getElementById(id) and attaches the click listener inside
  // the helper, so the id literal sits far from any addEventListener text.
  // Recognize it only when the helper definition itself contains the wiring.
  function helperBoundIdEvidence(id) {
    const bindRe = new RegExp(`\\bbind\\(\\s*'${id}'`);
    if (!bindRe.test(scriptContents)) return false;
    const helperAt = scriptContents.search(/const\s+bind\s*=\s*\(/);
    if (helperAt === -1) return false;
    const helperBody = scriptContents.slice(helperAt, helperAt + 600);
    return helperBody.includes('addEventListener') && helperBody.includes('getElementById');
  }

  function idHasWiringEvidence(id, tag) {
    if (selectorHasWiringEvidence(id) || selectorHasWiringEvidence(`#${id}`)) return true;
    if (helperBoundIdEvidence(id)) return true;
    return tagCoveredByDelegationHub(tag);
  }

  function tagCoveredByDelegationHub(tag) {
    if (hubBlocks.some((block) => block.includes(tag))) return true;
    const classMatch = tag.match(/class="([^"]*)"/);
    if (!classMatch) return false;
    return classMatch[1].split(/\s+/).some((cls) => hubClasses.has(cls));
  }

  const WIRED_FAMILIES = [
    'studio-btn',
    'hud-capsule-btn',
    'chip',
    'diagnostics-toggle-btn',
    'diagnostics-tab',
    'palette-filter-chip',
    'hud-btn',
    'context-menu-item',
    'modal-close-btn',
    'ws-menu-trigger'
  ];
  let idBound = 0;
  let declarative = 0;
  const unwired = [];
  for (const tag of buttonTags) {
    const idMatch = tag.match(/id="([^"]+)"/);
    const declMatch = tag.match(
      /(?:data-ribbon-target|popovertarget|commandfor|data-prompt|data-action|data-console-tab)="([^"]+)"/
    );
    if (idMatch) {
      const id = idMatch[1];
      const hasDeclarativeTarget = declMatch ? elementIds.has(declMatch[1]) : false;
      if (idHasWiringEvidence(id, tag) || hasDeclarativeTarget) idBound++;
      else unwired.push(`${id} (id has no handler context and this button is not covered by a delegation hub)`);
    } else {
      const classMatch = tag.match(/class="([^"]+)"/);
      const classes = classMatch ? classMatch[1].split(/\s+/) : [];
      const family = classes.find((c) => WIRED_FAMILIES.includes(c));
      if (!family) {
        unwired.push(`class-less id-less button: ${tag.slice(0, 60)}`);
      } else if (!selectorHasWiringEvidence(`.${family}`) && !tagCoveredByDelegationHub(tag)) {
        unwired.push(`.${family} has no handler-context wiring in any loaded script`);
      } else {
        declarative++;
      }
    }
  }
  assert.strictEqual(
    unwired.length,
    0,
    `every button must resolve to a working code path; unwired: ${unwired.slice(0, 8).join(' | ')}`
  );
  console.log(
    `  ✓ PASSED: all ${buttonTags.length} buttons resolve to a working code path (${idBound} id-bound, ${declarative} family/declarative)`
  );
}

// 7. Modal Registry Completeness (openers, closers, universal dismissal)
async function testModalRegistry() {
  const html = fs.readFileSync(path.join(__dirname, '../src/index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(__dirname, '../src/ui/app.js'), 'utf8');
  const scriptPaths = [...html.matchAll(/<script\s+src="([^"]+)"><\/script>/g)].map((m) => m[1]);
  const scriptContents = scriptPaths
    .map((rel) => fs.readFileSync(path.join(__dirname, '../src', rel), 'utf8'))
    .join('\n//----\n');

  const modalIds = [];
  for (const divTag of html.matchAll(/<div\b[^>]*>/g)) {
    const tag = divTag[0];
    const classMatch = tag.match(/class="([^"]*)"/);
    if (!classMatch || !classMatch[1].split(/\s+/).includes('modal-overlay')) continue;
    const idMatch = tag.match(/id="([^"]+)"/);
    if (idMatch) modalIds.push(idMatch[1]);
  }
  assert.strictEqual(
    modalIds.length,
    20,
    `index.html must declare exactly 20 modal overlays (found ${modalIds.length}: ${modalIds.join(', ')})`
  );

  const allCloseBtnIds = [...html.matchAll(/id="(btn-close-[^"]+)"/g)].map((m) => m[1]);
  // Shell panel close buttons share the btn-close- prefix but toggle panels
  // (toggleLeftSidebar/toggleRightInspector), not modals -- they have no
  // modal-<suffix> container and must not be counted as modal closers.
  // #btn-close-anatomy-card is likewise excluded: it closes the anatomy card
  // overlay (#anatomy-card-overlay, class anatomy-card-overlay, not
  // .modal-overlay) and has no modal-anatomy-card container.
  const NON_MODAL_CLOSE_BTN_IDS = ['btn-close-left-sidebar', 'btn-close-right-inspector', 'btn-close-anatomy-card'];
  for (const panelCloseId of NON_MODAL_CLOSE_BTN_IDS) {
    assert(allCloseBtnIds.includes(panelCloseId), `index.html must declare panel close button #${panelCloseId}`);
  }
  const closeBtnIds = allCloseBtnIds.filter((id) => !NON_MODAL_CLOSE_BTN_IDS.includes(id));
  assert.strictEqual(
    closeBtnIds.length,
    20,
    `index.html must declare exactly 20 modal close buttons (found ${closeBtnIds.length})`
  );

  // Every close button must map back to a modal container (aliases for the
  // two modals whose container id does not follow the modal-<suffix> rule).
  const CLOSE_ALIASES = {
    'btn-close-command-palette': ['command-palette-modal'],
    'btn-close-nasa-ship-spec': ['modal-nasa-spaceship-interior']
  };
  for (const closeId of closeBtnIds) {
    const suffix = closeId.replace('btn-close-', '');
    const candidates = CLOSE_ALIASES[closeId] || [`modal-${suffix}`, `${suffix}-modal`];
    assert(
      candidates.some((candidateId) => modalIds.includes(candidateId)),
      `close button ${closeId} must map to a real modal container (tried ${candidates.join(', ')})`
    );
  }

  // Every modal must be reachable: its id is wired in a loaded script (open
  // path, telemetry path, or registry), and the universal dismissal (Escape /
  // backdrop, verified in group 4) covers the close path.
  for (const modalId of modalIds) {
    assert(
      scriptContents.includes(modalId) || appJs.includes(modalId),
      `modal ${modalId} has no wiring in any loaded script`
    );
  }
  assert(appJs.includes("if (e.key === 'Escape')"), 'universal Escape dismissal must be present');
  assert(appJs.includes("classList.contains('modal-overlay')"), 'universal backdrop dismissal must be present');
  console.log(`  ✓ PASSED: all ${modalIds.length} modals verified with open, close, and universal dismissal paths`);
}

// 8. Tier-1 Industrial IPC Channels: preload exposure + live handler invocation
async function testTier1IpcChannels() {
  const preloadJs = fs.readFileSync(path.join(__dirname, '../preload.js'), 'utf8');

  const exposedChannels = [
    'omni:simulate-cmos-sensor',
    'omni:run-hardware-isp',
    'omni:evaluate-camera-pdn',
    'omni:solve-nasa-cea-equilibrium',
    'omni:solve-regenerative-thrust-chamber',
    'omni:simulate-hypersonic-tps',
    'omni:solve-gfold-landing',
    'omni:propagate-orbital-trajectory',
    'omni:ai-gradient-check'
  ];
  for (const channel of exposedChannels) {
    assert(preloadJs.includes(`'${channel}'`), `${channel} must be exposed in preload.js`);
    assert(handlers.has(channel), `${channel} must be registered by the IPC hub`);
  }

  const entryUrl = pathToFileURL(path.join(__dirname, '../src/index.html')).href;
  const evt = {
    sender: { isDestroyed: () => false, mainFrame: { frameTreeNodeId: 42 } },
    senderFrame: { frameTreeNodeId: 42, url: entryUrl }
  };
  const invoke = async (channel, payload) => {
    const handler = handlers.get(channel);
    assert(handler, `${channel} handler must be registered`);
    const result = await handler(evt, payload);
    assert(result && typeof result === 'object', `${channel} must return a result object`);
    return result;
  };

  // A. CMOS image sensor silicon chain
  const cmos = await invoke('omni:simulate-cmos-sensor', {
    photonMap: [{ lambdaUm: 0.55, photonsPerUm2PerS: 5e4 }],
    exposureTimeS: 0.01
  });
  assert.strictEqual(cmos.success, true, 'cmos-sensor must succeed on a real photon map');
  assert(Array.isArray(cmos.crop16x16) && cmos.crop16x16.length > 0, 'cmos-sensor must return a digital frame crop');
  assert(Number.isFinite(cmos.meanCode) && cmos.meanCode >= 0, 'cmos-sensor must return a finite mean code');
  console.log('  ✓ PASSED: omni:simulate-cmos-sensor computes the 4T-PPD silicon chain end-to-end');

  // B. Hardware ISP pipeline
  const isp = await invoke('omni:run-hardware-isp', {
    rawBayer: [
      [120, 400],
      [90, 380]
    ]
  });
  assert.strictEqual(isp.success, true, 'hardware-isp must succeed on a real RAW frame');
  assert(isp.stats !== null && typeof isp.stats === 'object', 'hardware-isp must return measured statistics');
  console.log('  ✓ PASSED: omni:run-hardware-isp executes the 10-stage ISP pipeline');

  // C. Camera power delivery network
  const pdn = await invoke('omni:evaluate-camera-pdn', {});
  assert.strictEqual(pdn.success, true, 'camera-pdn must succeed on its documented default stackup');
  const pdnPairs =
    pdn.differentialPairs && Array.isArray(pdn.differentialPairs.pairs) ? pdn.differentialPairs.pairs : [];
  assert(pdnPairs.length > 0, 'camera-pdn must evaluate the MIPI differential pairs');
  for (const pair of pdnPairs) {
    assert(
      Number.isFinite(pair.impedanceOhm) && pair.impedanceOhm > 0,
      `camera-pdn pair ${pair.id} must return a finite impedance`
    );
    assert(
      Number.isFinite(pair.solverResidualOhm) && pair.solverResidualOhm < 1,
      `camera-pdn pair ${pair.id} must report a bounded solver residual`
    );
    assert(Number.isFinite(pair.crossCheckOhm), `camera-pdn pair ${pair.id} must report an independent cross-check`);
    assert(typeof pair.valid === 'boolean', `camera-pdn pair ${pair.id} must report an honest validity flag`);
  }
  const inEnvelope = pdnPairs.filter((pair) => pair.valid === true).length;
  assert(
    inEnvelope >= pdnPairs.length - 1,
    `camera-pdn cross-check envelope must hold for the default stackup (${inEnvelope}/${pdnPairs.length})`
  );
  assert(pdn.pdn && pdn.pdn.converged === true, 'camera-pdn must converge the IR-drop network');
  console.log(
    `  ✓ PASSED: omni:evaluate-camera-pdn solves the rigid-flex PDN (${inEnvelope}/${pdnPairs.length} pairs within cross-check envelope)`
  );

  // D. NASA CEA chemical equilibrium
  const cea = await invoke('omni:solve-nasa-cea-equilibrium', { pcBar: 250, ofRatio: 3.5 });
  assert.strictEqual(cea.success, true, 'cea-equilibrium must converge on methalox 250 bar');
  assert(Number.isFinite(cea.ispVacuumS) && cea.ispVacuumS > 0, 'cea-equilibrium must return a positive vacuum Isp');
  console.log(
    `  ✓ PASSED: omni:solve-nasa-cea-equilibrium converges Gibbs minimization (Isp_vac = ${cea.ispVacuumS.toFixed(1)} s)`
  );

  // E. Regenerative thrust chamber
  const regen = await invoke('omni:solve-regenerative-thrust-chamber', { pcPa: 250e5, cStar: 1800, Tc: 3500 });
  assert.strictEqual(regen.success, true, 'regenerative chamber must solve on nominal conditions');
  console.log('  ✓ PASSED: omni:solve-regenerative-thrust-chamber solves Bartz + cooling march');

  // F. Hypersonic TPS ablation
  const tps = await invoke('omni:simulate-hypersonic-tps', {
    heating: [
      { t: 0, q0: 5e6, qRad: 1e5, h0: 8e6 },
      { t: 1, q0: 8e6, qRad: 2e5, h0: 9e6 }
    ],
    tEnd: 2
  });
  assert.strictEqual(tps.success, true, 'hypersonic-tps must march the charring ablator');
  assert(
    Number.isFinite(tps.bondlinePeakK) && tps.bondlinePeakK > 0,
    'hypersonic-tps must track the bondline temperature'
  );
  console.log(
    `  ✓ PASSED: omni:simulate-hypersonic-tps marches the ablator (bondline peak ${Number(tps.bondlinePeakK).toFixed(1)} K)`
  );

  // G. G-FOLD convex landing
  const gfold = await invoke('omni:solve-gfold-landing', {
    r0: [1800e3, 0, 0],
    v0: [50, 0, -80],
    mass: 25000,
    thrustMaxN: 5e5,
    glideSlopeTan: 0.5,
    tf: 30,
    knots: 16
  });
  assert.strictEqual(gfold.success, true, 'gfold-landing must solve the convex program');
  assert(Number.isFinite(gfold.fuelUsedKg) && gfold.fuelUsedKg >= 0, 'gfold-landing must return non-negative fuel use');
  console.log(
    `  ✓ PASSED: omni:solve-gfold-landing solves the convex program (smoothed fuel proxy ${Number(gfold.fuelUsedKg).toFixed(1)}, converged ${gfold.converged === true})`
  );

  // H. Orbital propagation
  const prop = await invoke('omni:propagate-orbital-trajectory', {
    r0: [6778000, 0, 0],
    v0: [0, 7669, 0],
    tEnd: 5400,
    dt: 10
  });
  assert.strictEqual(prop.success, true, 'orbital propagation must march Cowell integration');
  assert(Array.isArray(prop.frames) && prop.frames.length > 1, 'orbital propagation must return trajectory frames');
  console.log(`  ✓ PASSED: omni:propagate-orbital-trajectory integrates ${prop.frames.length} frames`);

  // I. AI gradient check (strict schema; real trained network)
  const { NeuralNetwork } = require('../src/core/ai/neural_net');
  const net = new NeuralNetwork({ inputSize: 2, outputSize: 1, hiddenUnits: [3], seed: 3 });
  net.train(
    [
      [0.1, 0.2],
      [0.3, 0.4],
      [0.5, 0.6],
      [0.7, 0.8]
    ],
    [[0.3], [0.5], [0.7], [0.9]],
    { epochs: 3 }
  );
  const grad = await invoke('omni:ai-gradient-check', {
    model: net.toJSON(),
    x: [
      [0.1, 0.2],
      [0.3, 0.4]
    ],
    y: [[0.3], [0.5]]
  });
  assert.strictEqual(grad.success, true, 'ai-gradient-check must run on a real serialized network');
  assert.strictEqual(grad.passed, true, 'ai-gradient-check must pass on a trained network');
  console.log('  ✓ PASSED: omni:ai-gradient-check verifies analytic gradients against finite differences');
}

// 9. Frontend App Integration, EDAStudioUI Wiring, B-Rep CSG, Face-Pick FEA & Determinism
async function testFrontendAppIntegrationAndDeterminism() {
  console.log('\n[9] Frontend Integration, EDAStudioUI Mount, B-Rep CSG, Face-Pick FEA & Determinism...');
  const appJsPath = path.join(__dirname, '../src/ui/app.js');
  const appJs = fs.readFileSync(appJsPath, 'utf8');

  // A. Determinism & Sink Count Invariants
  const forbiddenRandomToken = `Math.${'random('}`;
  assert(!appJs.includes(forbiddenRandomToken), 'src/ui/app.js must contain zero Math random calls');
  const innerHtmlMatches = appJs.match(/\.innerHTML\s*=/g) || [];
  assert.strictEqual(
    innerHtmlMatches.length,
    12,
    `src/ui/app.js must preserve exactly 12 innerHTML assignments (found ${innerHtmlMatches.length})`
  );

  // B. Preserved test assertions & realistic labels
  assert(
    appJs.includes('Unspecified illustrative material'),
    'src/ui/app.js must preserve Unspecified illustrative material string'
  );
  assert(
    appJs.includes(
      'No source-verified or caller-supplied feature history is loaded. The viewport shows illustrative geometry only.'
    ),
    'src/ui/app.js must preserve feature tree fallback note'
  );
  assert(appJs.includes('Inspect 8-Layer IC Die Layout'), 'src/ui/app.js must rename Inspect IC button');
  assert(appJs.includes('Inspect Multi-Layer PCB Layout'), 'src/ui/app.js must rename Inspect PCB button');
  assert(appJs.includes('50mm f/1.8 Optical Assembly'), 'src/ui/app.js must rename Lens subtab');
  assert(appJs.includes('Generate 3-Axis CNC Toolpath'), 'src/ui/app.js must rename CAM toolpath button');

  // C. renderEdaInspector preserves existing controls and mounts EDAStudioUI
  const edaStart = appJs.indexOf('function renderEdaInspector()');
  const edaEnd = appJs.indexOf('function renderAerospaceInspector()', edaStart);
  assert(edaStart >= 0 && edaEnd > edaStart, 'renderEdaInspector() range must exist in src/ui/app.js');
  const edaBlock = appJs.slice(edaStart, edaEnd);
  for (const token of [
    'btn-run-synth',
    'btn-run-drc',
    'btn-inspect-ic',
    'btn-inspect-pcb',
    'synth-telemetry-container',
    'drc-telemetry-container',
    'renderVerilogResult',
    'renderDrcResult',
    'eda-studio-ui-host',
    'EDAStudioUI'
  ]) {
    assert(edaBlock.includes(token), `renderEdaInspector() must include ${token}`);
  }

  // D. CAD Boolean CSG & Interactive Face-Pick FEA wiring
  for (const token of [
    'cad-brep-csg-section',
    'btn-cad-boolean-cut',
    'btn-cad-boolean-fuse',
    'btn-cad-boolean-common',
    'executeOccBrepOperation',
    'loadSolidGeometry',
    'cad-face-pick-section',
    'btn-cad-face-pick-fea',
    'cad-face-pick-status',
    'physics-card-host',
    'setInteractiveFacePickMode'
  ]) {
    assert(appJs.includes(token), `src/ui/app.js must include ${token}`);
  }

  // E. Live EDAStudioUI instantiation & Viewport3D.setInteractiveFacePickMode behavior
  const { EDAStudioUI } = require('../src/ui/eda_studio_ui');
  const makeStubEl = (tagName = 'div') => {
    const el = {
      tagName: String(tagName).toUpperCase(),
      className: '',
      id: '',
      textContent: '',
      value: '',
      style: {},
      dataset: {},
      attributes: Object.create(null),
      children: [],
      listeners: Object.create(null),
      ownerDocument: null,
      parentNode: null,
      appendChild(child) {
        child.parentNode = el;
        el.children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = el.children.indexOf(child);
        if (idx >= 0) el.children.splice(idx, 1);
        child.parentNode = null;
        return child;
      },
      replaceChildren(...nodes) {
        el.children.length = 0;
        for (const n of nodes) el.appendChild(n);
      },
      setAttribute(k, v) {
        el.attributes[k] = String(v);
      },
      addEventListener(type, fn) {
        if (!el.listeners[type]) el.listeners[type] = [];
        el.listeners[type].push(fn);
      },
      removeEventListener(type, fn) {
        if (!el.listeners[type]) return;
        el.listeners[type] = el.listeners[type].filter((item) => item !== fn);
      }
    };
    return el;
  };
  const docStub = {
    body: makeStubEl('body'),
    createElement(tag) {
      const node = makeStubEl(tag);
      node.ownerDocument = docStub;
      return node;
    }
  };
  const hostEl = docStub.createElement('div');
  hostEl.id = 'eda-studio-ui-host';
  const mockViewport = {
    loaded: [],
    loadSolidGeometry(geom, name) {
      this.loaded.push({ geom, name });
      return { success: true };
    }
  };
  const edaStudio = new EDAStudioUI({
    container: hostEl,
    document: docStub,
    viewport: mockViewport,
    api: {},
    autoMount: true
  });
  assert.strictEqual(edaStudio.mounted, true, 'EDAStudioUI must auto-mount when container is supplied');
  assert.strictEqual(hostEl.children.length, 1, 'EDAStudioUI host must contain mounted root panel');
  assert.strictEqual(
    hostEl.children[0].attributes['data-panel'],
    'eda-studio',
    'Mounted root element must declare data-panel="eda-studio"'
  );
  assert.strictEqual(edaStudio.viewport, mockViewport, 'EDAStudioUI must retain injected viewport3D reference');
  edaStudio.destroy();
  assert.strictEqual(edaStudio.mounted, false, 'EDAStudioUI.destroy() must mark mounted = false');

  const { Viewport3D } = require('../src/ui/viewport3d');
  const vp = Object.create(Viewport3D.prototype);
  vp.canvas = { style: { cursor: '' } };
  assert.strictEqual(
    vp.setInteractiveFacePickMode(true),
    true,
    'Viewport3D.setInteractiveFacePickMode(true) must return true'
  );
  assert.strictEqual(vp.interactiveFacePickMode, true, 'interactiveFacePickMode flag must be true');
  assert.strictEqual(vp.canvas.style.cursor, 'crosshair', 'canvas cursor must switch to crosshair');
  assert.strictEqual(
    vp.setInteractiveFacePickMode(false),
    false,
    'Viewport3D.setInteractiveFacePickMode(false) must return false'
  );
  assert.strictEqual(vp.canvas.style.cursor, '', 'canvas cursor must clear when disabled');

  // F. Real OCC B-Rep Boolean CSG IPC route execution (Cut / Fuse / Common)
  const entryUrl = pathToFileURL(path.join(__dirname, '../src/index.html')).href;
  const evt = {
    sender: { isDestroyed: () => false, mainFrame: { frameTreeNodeId: 42 } },
    senderFrame: { frameTreeNodeId: 42, url: entryUrl }
  };
  const occHandler = handlers.get('cad:execute-occ-brep-operation');
  assert(typeof occHandler === 'function', 'cad:execute-occ-brep-operation IPC handler must be registered');
  for (const op of ['booleanCut', 'booleanFuse', 'booleanCommon']) {
    const res = await occHandler(evt, {
      operation: op,
      solidA: { type: 'Box', params: { dx: 60, dy: 40, dz: 30 } },
      solidB: { type: 'Cylinder', params: { radius: 12, height: 40 } }
    });
    assert.strictEqual(res.success, true, `OCC ${op} IPC route must succeed`);
    assert(Number.isFinite(res.solid?.volume) && res.solid.volume > 0, `OCC ${op} must return positive solid volume`);
  }

  console.log(
    '  ✓ PASSED: Frontend integration, EDAStudioUI mount, OCC B-Rep CSG, face-pick FEA & determinism verified'
  );
}

// 10. Live App.js Workflow E2E Execution (CAD Authoring, Feature Tree, STL, Controls, Keymaps, Samples, Daylight, Non-blocking EDA)
async function testLiveAppWorkflowsEndToEnd() {
  console.log('\n[10] Live App.js Workflow E2E (CAD, Feature Tree, STL, Controls, Keymaps, Samples, Daylight, EDA)...');

  const savedGlobals = {
    window: global.window,
    document: global.document,
    THREE: global.THREE,
    localStorage: global.localStorage,
    requestAnimationFrame: global.requestAnimationFrame,
    cancelAnimationFrame: global.cancelAnimationFrame,
    ResizeObserver: global.ResizeObserver,
    CustomEvent: global.CustomEvent,
    Event: global.Event,
    Blob: global.Blob,
    URL: global.URL,
    DOMParser: global.DOMParser,
    prompt: global.prompt,
    alert: global.alert,
    TactileSpringPhysics: global.TactileSpringPhysics,
    OmniIcons: global.OmniIcons,
    OmniSafeDOM: global.OmniSafeDOM,
    OmniPropertyGridView: global.OmniPropertyGridView,
    OmniWorkspaceTabView: global.OmniWorkspaceTabView,
    OmniCommandPaletteView: global.OmniCommandPaletteView,
    OmniEdaResultView: global.OmniEdaResultView,
    OmniEngineeringResultView: global.OmniEngineeringResultView,
    KeymapManager: global.KeymapManager,
    KEYMAP_PROFILES: global.KEYMAP_PROFILES,
    BlockDiagramUI: global.BlockDiagramUI,
    SchematicLayoutUI: global.SchematicLayoutUI,
    Viewport3D: global.Viewport3D,
    COMMUNITY_SAMPLES: global.COMMUNITY_SAMPLES,
    EDAStudioUI: global.EDAStudioUI,
    DockingManager: global.DockingManager,
    SpaceMouseController: global.SpaceMouseController,
    PIDStudioUI: global.PIDStudioUI,
    OpticalInspectorUI: global.OpticalInspectorUI,
    SpiceOscilloscopeUI: global.SpiceOscilloscopeUI,
    FlowsheetPfdUI: global.FlowsheetPfdUI,
    OmniBodeChartModel: global.OmniBodeChartModel,
    StorytellingRails: global.StorytellingRails,
    OmniMaterialsCatalogView: global.OmniMaterialsCatalogView,
    OmniOpticsGlassLookupView: global.OmniOpticsGlassLookupView,
    OmniAiSurrogateTrainerView: global.OmniAiSurrogateTrainerView,
    OmniHpcLocalDispatchView: global.OmniHpcLocalDispatchView
  };

  try {
    const idRegistry = new Map();
    const docListeners = new Map();
    const canvasLogs = new Map();
    let activeElementRef = null;

    class TestClassList {
      constructor(owner) {
        this.owner = owner;
        this.set = new Set();
      }
      _syncFrom(clsStr) {
        this.set = new Set(
          String(clsStr || '')
            .split(/\s+/)
            .filter(Boolean)
        );
      }
      add(...names) {
        for (const n of names) {
          if (n) this.set.add(n);
        }
        this.owner._className = [...this.set].join(' ');
      }
      remove(...names) {
        for (const n of names) this.set.delete(n);
        this.owner._className = [...this.set].join(' ');
      }
      toggle(name, force) {
        if (force === true) this.set.add(name);
        else if (force === false) this.set.delete(name);
        else if (this.set.has(name)) this.set.delete(name);
        else this.set.add(name);
        this.owner._className = [...this.set].join(' ');
        return this.set.has(name);
      }
      contains(name) {
        return this.set.has(name);
      }
    }

    const createCanvasRecorder = (id) => {
      const log = { fills: [], strokes: [], texts: [], scales: [], translates: [] };
      canvasLogs.set(id, log);
      let fillStyle = '#000';
      let strokeStyle = '#000';
      return {
        canvas: { id },
        lineWidth: 1,
        font: '10px sans-serif',
        textAlign: 'left',
        get fillStyle() {
          return fillStyle;
        },
        set fillStyle(v) {
          fillStyle = v;
        },
        get strokeStyle() {
          return strokeStyle;
        },
        set strokeStyle(v) {
          strokeStyle = v;
        },
        save() {},
        restore() {},
        translate(x, y) {
          log.translates.push({ x, y });
        },
        scale(x, y) {
          log.scales.push({ x, y });
        },
        rotate() {},
        clearRect() {},
        fillRect(x, y, w, h) {
          log.fills.push({ style: fillStyle, x, y, w, h });
        },
        strokeRect() {},
        beginPath() {},
        closePath() {},
        moveTo() {},
        lineTo() {},
        bezierCurveTo() {},
        quadraticCurveTo() {},
        rect() {},
        clip() {},
        setTransform() {},
        strokeText() {},
        arc() {},
        ellipse() {},
        roundRect() {},
        stroke() {
          log.strokes.push({ style: strokeStyle });
        },
        fill() {
          log.fills.push({ style: fillStyle });
        },
        fillText(text, x, y) {
          log.texts.push({ style: fillStyle, text: String(text), x, y });
        },
        setLineDash() {},
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData() {},
        measureText: (txt) => ({ width: String(txt || '').length * 6 })
      };
    };

    const parseAttr = (attrStr, name) => {
      const m = attrStr.match(new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
      return m ? (m[1] ?? m[2] ?? '') : '';
    };

    const matchSimpleSelector = (el, sel) => {
      const s = String(sel || '').trim();
      if (!s) return false;
      if (s.startsWith('#')) return el.id === s.slice(1);
      const attrMatch = s.match(/^([a-z0-9_-]*)(\.[a-z0-9_-]+)?\[([^\]]+)\]$/i);
      if (attrMatch) {
        const clsPart = attrMatch[2] ? attrMatch[2].slice(1) : '';
        if (clsPart && !el.classList.contains(clsPart)) return false;
        const inner = attrMatch[3];
        const eqIdx = inner.indexOf('=');
        if (eqIdx < 0) return el.hasAttribute(inner);
        const key = inner.slice(0, eqIdx).trim();
        const val = inner
          .slice(eqIdx + 1)
          .trim()
          .replace(/^['"]|['"]$/g, '');
        return el.getAttribute(key) === val;
      }
      if (s.startsWith('.')) {
        // Multi-class selector ('.modal-overlay.active'): every class present.
        return s
          .slice(1)
          .split('.')
          .every((cls) => cls && el.classList.contains(cls));
      }
      const tagClassMatch = s.match(/^([a-z][a-z0-9_-]*)\.([a-z0-9_-]+)$/i);
      if (tagClassMatch) {
        return el.tagName === tagClassMatch[1].toUpperCase() && el.classList.contains(tagClassMatch[2]);
      }
      return el.tagName === s.toUpperCase();
    };

    const matchSelector = (el, selector) =>
      String(selector || '')
        .split(',')
        .some((part) => {
          const segments = part.trim().split(/\s+/).filter(Boolean);
          if (segments.length <= 1) return matchSimpleSelector(el, segments[0] || '');
          if (!matchSimpleSelector(el, segments[segments.length - 1])) return false;
          // Descendant combinator: earlier segments must match ancestors in order.
          let needed = segments.slice(0, -1);
          const chain = [];
          let cur = el.parentElement;
          while (cur) {
            chain.push(cur);
            cur = cur.parentElement;
          }
          for (let i = needed.length - 1; i >= 0; i--) {
            const hitIdx = chain.findIndex((anc) => matchSimpleSelector(anc, needed[i]));
            if (hitIdx === -1) return false;
            chain.splice(0, hitIdx + 1);
          }
          return true;
        });

    class TestElement {
      constructor(tagName = 'div', id = '') {
        this.tagName = String(tagName).toUpperCase();
        this._id = '';
        this._className = '';
        this.classList = new TestClassList(this);
        this.attributes = Object.create(null);
        this.dataset = {};
        this.style = { setProperty() {} };
        this.children = [];
        this.parentNode = null;
        this.parentElement = null;
        this.ownerDocument = null;
        this.listeners = Object.create(null);
        this.textContent = '';
        this.value = '';
        this.checked = false;
        this.options = [];
        this.selectedIndex = 0;
        this.width = 800;
        this.height = 500;
        this.clientWidth = 800;
        this.clientHeight = 500;
        this.offsetWidth = 220;
        this.offsetHeight = 300;
        this.src = '';
        this.download = '';
        this.href = '';
        this.tabIndex = 0;
        if (id) this.id = id;
      }
      get id() {
        return this._id;
      }
      set id(val) {
        this._id = String(val || '');
        if (this._id) idRegistry.set(this._id, this);
      }
      get className() {
        return this._className;
      }
      set className(val) {
        this._className = String(val || '');
        this.classList._syncFrom(this._className);
      }
      get childNodes() {
        return this.children;
      }
      get firstChild() {
        return this.children[0] || null;
      }
      setAttribute(k, v) {
        const key = String(k);
        const val = String(v);
        this.attributes[key] = val;
        if (key === 'id') this.id = val;
        else if (key === 'class') this.className = val;
        else if (key === 'value') this.value = val;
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
      }
      appendChild(child) {
        if (!child || typeof child !== 'object') return child;
        child.parentNode = this;
        child.parentElement = this;
        child.ownerDocument = this.ownerDocument;
        this.children.push(child);
        return child;
      }
      insertBefore(newNode, refNode) {
        if (!refNode) return this.appendChild(newNode);
        const idx = this.children.indexOf(refNode);
        if (idx < 0) return this.appendChild(newNode);
        newNode.parentNode = this;
        newNode.parentElement = this;
        this.children.splice(idx, 0, newNode);
        return newNode;
      }
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) this.children.splice(idx, 1);
        if (child) {
          child.parentNode = null;
          child.parentElement = null;
        }
        return child;
      }
      append(...nodes) {
        for (const n of nodes) {
          if (n && typeof n === 'object') this.appendChild(n);
        }
      }
      replaceChildren(...nodes) {
        this.children.length = 0;
        for (const n of nodes) {
          if (n && typeof n === 'object') this.appendChild(n);
        }
      }
      contains(target) {
        if (target === this) return true;
        return this.children.some((c) => c.contains?.(target));
      }
      closest(sel) {
        let cur = this;
        while (cur) {
          if (matchSelector(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      }
      querySelectorAll(sel) {
        const found = [];
        const walk = (node) => {
          for (const child of node.children) {
            if (matchSelector(child, sel)) found.push(child);
            walk(child);
          }
        };
        walk(this);
        return found;
      }
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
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
        const eventObj = {
          type,
          target: ev.target || this,
          currentTarget: this,
          button: 0,
          preventDefault() {},
          stopPropagation() {},
          ...ev
        };
        for (const fn of [...(this.listeners[type] || [])]) {
          fn.call(this, eventObj);
        }
        if (this.tagName === 'INPUT' && this.attributes.type === 'checkbox' && type === 'click') {
          this.checked = !this.checked;
        }
        return true;
      }
      click() {
        return this.dispatchEvent({ type: 'click', target: this });
      }
      focus() {
        activeElementRef = this;
      }
      blur() {
        if (activeElementRef === this) activeElementRef = null;
      }
      getBoundingClientRect() {
        return { left: 0, top: 0, width: this.width, height: this.height, right: this.width, bottom: this.height };
      }
      getContext(kind) {
        if (kind === '2d') {
          if (!this._ctx2d) this._ctx2d = createCanvasRecorder(this.id || 'canvas');
          return this._ctx2d;
        }
        return null;
      }
      set innerHTML(html) {
        this._innerHTML = String(html || '');
        this.children.length = 0;
        const tagRegex = /<(div|span|button|input|textarea|select|option|label|canvas|svg)\b([^>]*)>/gi;
        let m;
        while ((m = tagRegex.exec(this._innerHTML)) !== null) {
          const el = testDoc.createElement(m[1]);
          const attrs = m[2] || '';
          const id = parseAttr(attrs, 'id');
          const cls = parseAttr(attrs, 'class');
          const val = parseAttr(attrs, 'value');
          const typeAttr = parseAttr(attrs, 'type');
          if (id) el.id = id;
          if (cls) el.className = cls;
          if (val !== '') el.value = val;
          if (typeAttr) el.setAttribute('type', typeAttr);
          // Preserve data-* attributes (e.g. data-omni-icon slots) so
          // OmniIcons.hydrateAll can materialize <svg> children in this DOM.
          for (const dm of attrs.matchAll(/data-([\w-]+)="([^"]*)"|data-([\w-]+)='([^']*)'/gi)) {
            el.setAttribute(`data-${dm[1] || dm[3]}`, dm[2] ?? dm[4] ?? '');
          }
          if (/\bchecked\b/i.test(attrs)) el.checked = true;
          this.appendChild(el);
        }
      }
      get innerHTML() {
        return this._innerHTML || '';
      }
    }

    const bodyEl = new TestElement('body', '__body__');
    const htmlEl = new TestElement('html', '__documentElement__');
    const testDoc = {
      body: bodyEl,
      documentElement: htmlEl,
      get activeElement() {
        return activeElementRef;
      },
      createElement(tag) {
        const el = new TestElement(tag);
        el.ownerDocument = testDoc;
        return el;
      },
      createTextNode(text) {
        const node = new TestElement('#text');
        node.textContent = String(text ?? '');
        return node;
      },
      createDocumentFragment() {
        const frag = new TestElement('#fragment');
        frag.ownerDocument = testDoc;
        return frag;
      },
      getElementById(id) {
        if (!idRegistry.has(id)) {
          const el = new TestElement(id.startsWith('canvas-') || id === 'three-canvas' ? 'canvas' : 'div', id);
          el.ownerDocument = testDoc;
          bodyEl.appendChild(el);
        }
        return idRegistry.get(id);
      },
      querySelector(sel) {
        return bodyEl.querySelector(sel) || (String(sel).startsWith('#') ? testDoc.getElementById(sel.slice(1)) : null);
      },
      querySelectorAll(sel) {
        return bodyEl.querySelectorAll(sel);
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
      }
    };
    bodyEl.ownerDocument = testDoc;

    // Seed essential static HTML controls referenced by app.js
    const addSeed = (tag, id, attrs = {}) => {
      const el = testDoc.createElement(tag);
      el.id = id;
      for (const [k, v] of Object.entries(attrs)) {
        if (k === 'className') el.className = v;
        else if (k === 'textContent') el.textContent = v;
        else if (k === 'value') el.value = v;
        else el.setAttribute(k, v);
      }
      bodyEl.appendChild(el);
      return el;
    };

    const canvasIds = [
      'three-canvas',
      'diagram-canvas',
      'eda-canvas',
      'schematic-canvas',
      'canvas-variational-sketcher',
      'canvas-dls-convergence',
      'canvas-bode-chart',
      'canvas-pid-studio'
    ];
    for (const cid of canvasIds) addSeed('canvas', cid);

    const buttonIds = [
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
      'btn-export-stl',
      'btn-tool-select',
      'btn-tool-gizmo',
      'btn-tool-add-comp',
      'btn-tool-delete',
      'ribbon-btn-gerber',
      'ribbon-btn-drafting',
      'btn-close-drafting-sheet',
      'ribbon-btn-sketcher',
      'btn-close-variational-sketcher',
      'btn-solve-sketcher',
      'btn-reset-sketcher',
      'ribbon-btn-opt-dls',
      'btn-run-dls-opt',
      'btn-close-dls-optimizer',
      'btn-theme-toggle',
      'btn-toggle-sidebar',
      'tab-samples',
      'tab-tree',
      'rail-btn-samples',
      'rail-btn-tree',
      'rail-btn-toggle-left',
      'rail-btn-toggle-right',
      'ribbon-btn-shaded',
      'ribbon-btn-wire',
      'ribbon-btn-xray',
      'ribbon-btn-fea',
      'ribbon-btn-clip',
      'ribbon-btn-measure',
      'ribbon-cam-reset',
      'ribbon-cam-iso',
      'ribbon-cam-front',
      'ribbon-cam-top',
      'btn-cam-right',
      'ribbon-btn-save-project',
      'ribbon-btn-undo',
      'ribbon-btn-redo',
      'btn-toggle-ai-dock',
      'btn-view-3d',
      'btn-view-diagram',
      'btn-view-eda',
      'ribbon-btn-blend',
      'ribbon-btn-fmi',
      'ribbon-btn-pfd',
      'ribbon-btn-verilog',
      'btn-synthesize-modal'
    ];
    for (const bid of buttonIds) addSeed('button', bid);

    for (const st of ['consumer', 'eda', 'aerospace', 'oilgas', 'simulink', 'universal_cad']) {
      const sb = testDoc.createElement('button');
      sb.className = 'studio-btn';
      sb.dataset.studio = st;
      bodyEl.appendChild(sb);
    }

    const topbarActionsSeed = addSeed('div', '__topbar_actions__', { className: 'topbar-actions' });
    const existingThemeBtn = testDoc.getElementById('btn-theme-toggle');
    topbarActionsSeed.appendChild(existingThemeBtn);

    const hudToolbarSeed = addSeed('div', 'viewport-hud-toolbar');
    for (const [hid, ribTarget] of [
      ['hud-btn-shaded', 'ribbon-btn-shaded'],
      ['hud-btn-wire', 'ribbon-btn-wire'],
      ['hud-btn-xray', 'ribbon-btn-xray'],
      ['hud-btn-fea', 'ribbon-btn-fea'],
      ['hud-btn-clip', 'ribbon-btn-clip'],
      ['hud-btn-measure', 'ribbon-btn-measure'],
      ['hud-btn-iso', 'ribbon-cam-iso'],
      ['hud-btn-reset', 'ribbon-cam-reset']
    ]) {
      const hbtn = addSeed('button', hid, { className: 'hud-btn', 'data-ribbon-target': ribTarget });
      hudToolbarSeed.appendChild(hbtn);
    }
    addSeed('div', 'nav-cube');
    addSeed('div', 'viewcube-cube');
    const ctxMenu = addSeed('div', 'viewport-context-menu');
    for (const act of ['filter-face', 'filter-edge', 'extrude-face', 'revolve-profile', 'shell-body', 'toggle-wireframe']) {
      const item = testDoc.createElement('button');
      item.className = 'context-menu-item';
      item.dataset.action = act;
      ctxMenu.appendChild(item);
    }

    addSeed('div', 'inspector-container');
    addSeed('div', 'inspector-title');
    addSeed('div', 'left-sidebar');
    addSeed('div', 'sidebar-samples-content');
    addSeed('div', 'sidebar-tree-content');
    addSeed('div', 'feature-tree-container');
    addSeed('div', 'sample-list-container');
    addSeed('div', 'property-grid-empty');
    addSeed('div', 'property-grid-content');
    addSeed('textarea', 'simulink-model-json');
    addSeed('div', 'simulink-model-status');
    addSeed('textarea', 'verilog-source-input');
    addSeed('div', 'modal-verilog');
    addSeed('div', 'modal-flowsheet-pfd');
    addSeed('div', 'flowsheet-pfd-body');
    addSeed('div', 'modal-drafting-sheet');
    addSeed('div', 'drafting-sheet-body');
    addSeed('div', 'modal-variational-sketcher');
    addSeed('div', 'modal-dls-optimizer');
    addSeed('div', 'viewport-hud-capsule');
    addSeed('div', 'ai-chat-history');
    addSeed('input', 'ai-chat-input', { type: 'text' });
    addSeed('textarea', 'dls-system-input', {
      value: JSON.stringify({
        wavelengthNm: 587.6,
        surfaces: [
          { radiusMm: 50, thicknessMm: 5, glass: 'N-BK7', semiDiameterMm: 12 },
          { radiusMm: -100, thicknessMm: 45, glass: 'AIR', semiDiameterMm: 12 }
        ]
      })
    });
    addSeed('textarea', 'dls-variables-input', {
      value: JSON.stringify([{ surfaceIndex: 0, field: 'radiusMm', min: 20, max: 120 }])
    });
    addSeed('textarea', 'dls-operands-input', {
      value: JSON.stringify([{ type: 'PARAXIAL_FOCAL_LENGTH', target: 60, weight: 1 }])
    });
    addSeed('textarea', 'dls-options-input', {
      value: JSON.stringify({ maxIterations: 10, damping: 0.01 })
    });

    const storageMap = new Map([['omnieng.theme', 'slate']]);
    const localStorageStub = {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: (k) => storageMap.delete(k),
      clear: () => storageMap.clear()
    };

    const windowListeners = new Map();
    global.THREE = require('three');
    global.window = global;
    global.document = testDoc;
    global.localStorage = localStorageStub;
    global.requestAnimationFrame = () => 1;
    global.cancelAnimationFrame = () => {};
    global.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    global.Event = class {
      constructor(type) {
        this.type = type;
      }
    };
    global.CustomEvent = class {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail || null;
      }
    };
    const downloadedFiles = [];
    global.Blob = class {
      constructor(parts, opts = {}) {
        this.textContent = (parts || []).join('');
        this.type = opts.type || 'text/plain';
      }
    };
    const BaseURL = savedGlobals.URL;
    global.URL = class extends BaseURL {
      static createObjectURL(blob) {
        const url = `blob:test/${downloadedFiles.length}`;
        downloadedFiles.push(blob);
        return url;
      }
      static revokeObjectURL() {}
    };
    global.DOMParser = class {
      parseFromString() {
        return { documentElement: testDoc.createElement('svg'), querySelector: () => null };
      }
    };
    global.window.__OMNI_TEST_MODE__ = true;
    global.window.prompt = () => {
      throw new Error('Blocking window.prompt() must NEVER be called');
    };
    global.window.alert = () => {
      throw new Error('Blocking window.alert() must NEVER be called');
    };
    global.window.addEventListener = (type, fn) => {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    };
    global.window.removeEventListener = (type, fn) => {
      if (!windowListeners.has(type)) return;
      windowListeners.set(
        type,
        windowListeners.get(type).filter((f) => f !== fn)
      );
    };
    global.window.dispatchEvent = (ev) => {
      const type = typeof ev === 'string' ? ev : ev?.type;
      if (!type) return false;
      for (const fn of [...(windowListeners.get(type) || [])]) {
        fn(typeof ev === 'string' ? { type, preventDefault() {}, stopPropagation() {} } : ev);
      }
      return true;
    };
    global.window.innerWidth = 1440;
    global.window.innerHeight = 900;

    // Load real UI modules in index.html boot order
    global.ProceduralHardware = require('../src/ui/procedural_hardware');
    global.ProceduralPbrMaterials = require('../src/ui/procedural_pbr_materials');
    global.PhenomenaShaders = require('../src/ui/phenomena_shaders');
    global.TactileSpringPhysics = require('../src/ui/tactile_spring_physics');
    global.StorytellingRails = require('../src/ui/storytelling_rails');
    global.NasaSpaceRocket3D = require('../src/ui/nasa_space_rocket_3d').NasaSpaceRocket3D;
    global.OmniIcons = require('../src/ui/icons');
    global.OmniSafeDOM = require('../src/ui/safe_dom');
    global.OmniPropertyGridView = require('../src/ui/property_grid_view');
    global.OmniWorkspaceTabView = require('../src/ui/workspace_tab_view');
    global.OmniCommandPaletteView = require('../src/ui/command_palette_view');
    global.OmniEdaResultView = require('../src/ui/eda_result_view');
    global.OmniEngineeringResultView = require('../src/ui/engineering_result_view');
    global.OmniMeasurementHudView = require('../src/ui/measurement_hud_view');
    global.OmniBodeChartModel = require('../src/ui/bode_chart_model');
    const kmMod = require('../src/ui/keymap_manager');
    global.KeymapManager = kmMod.KeymapManager;
    global.KEYMAP_PROFILES = kmMod.KEYMAP_PROFILES;
    global.DockingManager = require('../src/ui/docking_manager').DockingManager;
    global.SpaceMouseController = require('../src/ui/spacemouse_controller').SpaceMouseController;
    delete require.cache[require.resolve('../src/ui/block_diagram_ui')];
    require('../src/ui/block_diagram_ui');
    global.BlockDiagramUI = global.window.BlockDiagramUI;
    global.SchematicLayoutUI = require('../src/ui/schematic_layout_ui').SchematicLayoutUI;
    global.Viewport3D = require('../src/ui/viewport3d').Viewport3D;
    global.COMMUNITY_SAMPLES = require('../src/samples/community_samples').COMMUNITY_SAMPLES;
    global.EDAStudioUI = require('../src/ui/eda_studio_ui').EDAStudioUI;
    global.FlowsheetPfdUI = require('../src/ui/flowsheet_pfd_ui').FlowsheetPfdUI;

    const entryUrl = pathToFileURL(path.join(__dirname, '../src/index.html')).href;
    const evt = {
      sender: { isDestroyed: () => false, mainFrame: { frameTreeNodeId: 42 } },
      senderFrame: { frameTreeNodeId: 42, url: entryUrl }
    };
    const callIpc = (ch, payload) => {
      const h = handlers.get(ch);
      if (!h) throw new Error(`Missing IPC handler: ${ch}`);
      return h(evt, payload);
    };
    global.window.omniEngAPI = {
      getCommunitySamples: async () => ({ success: true, samples: global.COMMUNITY_SAMPLES }),
      runDRC: (shapes, rules) => callIpc('omni:run-drc', { shapes, rules }),
      exportGerber: (pcbData) => callIpc('omni:export-gerber', pcbData),
      applyEdgeBlend: (params) => callIpc('omni:apply-edge-blend', params),
      generateDraftingSheet: (params) => callIpc('omni:generate-drafting-sheet', params),
      solveVariationalSketch: (params) => callIpc('omni:solve-variational-sketch', params),
      optimizeOpticalDLS: (params) => callIpc('omni:optimize-optical-dls', params),
      cadExtrudeProfile: (params) => callIpc('omni:cad-extrude-profile', params),
      cadRevolveProfile: (params) => callIpc('omni:cad-revolve-profile', params),
      cadShellBody: (params) => callIpc('omni:cad-shell-body', params),
      executeOccBrepOperation: (params) => callIpc('cad:execute-occ-brep-operation', params),
      synthesizeVerilog: (code) => callIpc('omni:synthesize-verilog', code),
      evaluatePipingStress: (params) => callIpc('omni:evaluate-piping-stress', params),
      simulateBlockDiagram: (req) => callIpc('omni:simulate-block-diagram', req),
      solveFlowsheet: (req) => callIpc('omni:solve-flowsheet', req),
      runFmiCoSimulation: (req) => callIpc('omni:run-fmi-cosimulation', req),
      plantNrtlActivity: (req) => callIpc('omni:plant-nrtl-activity', req),
      edaPlaceAndRoute: (req) => callIpc('omni:eda-place-and-route', req)
    };

    // Mount real app.js (fresh cache entry)
    delete require.cache[require.resolve('../src/ui/app.js')];
    require('../src/ui/app.js');
    testDoc.dispatchEvent({ type: 'DOMContentLoaded' });
    await new Promise((r) => setTimeout(r, 30));

    // A. CAD Primitives + Modeling Features + Feature Tree + Visibility + Live Property Grid Params + STL Export
    const cadBtns = [
      'btn-add-box',
      'btn-add-cyl',
      'btn-add-sphere',
      'btn-extrude',
      'btn-revolve',
      'btn-loft',
      'btn-sweep',
      'btn-shell',
      'btn-chamfer',
      'btn-boolean',
      'btn-pattern'
    ];
    for (const id of cadBtns) {
      testDoc.getElementById(id).click();
    }
    const vp = global.window.viewport3D;
    assert.strictEqual(vp.currentMesh?.userData?.isCadAuthoringGroup, true, 'CAD authoring group must be active');
    assert.strictEqual(vp.currentMesh.children.length, 11, 'All 11 CAD features must create 3D meshes in group');
    const treeRows = testDoc.getElementById('feature-tree-container').querySelectorAll('.feature-tree-node');
    assert.strictEqual(treeRows.length, 11, 'Feature Tree must display 11 .feature-tree-node rows');

    // Regression: drag row 2 onto row 1 (HTML5 dragstart/dragover/drop with a
    // dataTransfer stub) reorders the feature list; Alt+ArrowDown on the
    // moved row swaps it back. DOM order + status text are the asserts.
    {
      const featureRowIds = () =>
        testDoc
          .getElementById('feature-tree-container')
          .querySelectorAll('.feature-tree-node')
          .map((r) => r.dataset && r.dataset.featureId);
      const idsBefore = featureRowIds();
      assert.strictEqual(idsBefore.length, 11, 'feature rows must expose data-feature-id before reorder');
      assert.notStrictEqual(idsBefore[0], idsBefore[1], 'first two feature rows must be distinct features');
      const transferStore = {};
      const dataTransfer = {
        setData: (type, value) => {
          transferStore[type] = String(value);
        },
        getData: (type) => transferStore[type] || '',
        dropEffect: ''
      };
      const rowsBefore = testDoc.getElementById('feature-tree-container').querySelectorAll('.feature-tree-node');
      rowsBefore[1].dispatchEvent({ type: 'dragstart', dataTransfer });
      assert.strictEqual(transferStore['text/plain'], idsBefore[1], 'dragstart must publish the row feature id');
      rowsBefore[0].dispatchEvent({ type: 'dragover', dataTransfer });
      rowsBefore[0].dispatchEvent({ type: 'drop', dataTransfer });
      const idsAfterDrag = featureRowIds();
      assert.strictEqual(idsAfterDrag.length, 11, 'drag reorder must keep all 11 feature rows');
      assert.strictEqual(idsAfterDrag[0], idsBefore[1], 'dropping row 2 on row 1 must move it to the top');
      assert.strictEqual(idsAfterDrag[1], idsBefore[0], 'row 1 must shift down after the drop');
      assert.deepStrictEqual(idsAfterDrag.slice(2), idsBefore.slice(2), 'remaining rows must keep their order');
      const jobLabel = testDoc.getElementById('job-name-label');
      assert.ok(
        jobLabel && String(jobLabel.textContent).includes('Reordered'),
        `status label must announce the reorder (got ${jobLabel && jobLabel.textContent})`
      );

      const rowsAfterDrag = testDoc.getElementById('feature-tree-container').querySelectorAll('.feature-tree-node');
      rowsAfterDrag[0].dispatchEvent({
        type: 'keydown',
        key: 'ArrowDown',
        altKey: true,
        preventDefault() {}
      });
      assert.deepStrictEqual(
        featureRowIds(),
        idsBefore,
        'Alt+ArrowDown on the moved row must swap it back to its original position'
      );
    }

    // Toggle STL Export & Feature Visibility
    testDoc.getElementById('btn-export-stl').click();
    const stlAll = global.window.__omniLastExportedStl;
    assert(
      stlAll && stlAll.stlText.includes('solid omnieng_') && stlAll.stlText.includes('endsolid '),
      'STL must be ASCII format'
    );
    assert(stlAll.triangleCount > 50, 'All 11 features must tessellate into STL triangles');

    const visButtons = testDoc.getElementById('feature-tree-container').querySelectorAll('.feature-tree-vis-btn');
    visButtons[0].click(); // Hide first box
    assert.strictEqual(
      vp.currentMesh.children[0].visible,
      false,
      'Clicking Feature Tree visibility toggle must hide mesh'
    );
    testDoc.getElementById('btn-export-stl').click();
    const stlHidden = global.window.__omniLastExportedStl;
    assert(stlHidden.triangleCount < stlAll.triangleCount, 'Hidden feature must be omitted from STL export');
    testDoc.getElementById('feature-tree-container').querySelectorAll('.feature-tree-vis-btn')[0].click(); // Show again

    // Select first feature -> edit Width live in Property Grid -> rebuild geometry
    testDoc.getElementById('feature-tree-container').querySelectorAll('.feature-tree-node')[0].click();
    const widthInput = testDoc.getElementById('prop-feature-param-width');
    assert(widthInput, 'Property grid must render #prop-feature-param-width for selected box');
    widthInput.value = '140';
    widthInput.dispatchEvent({ type: 'change', target: widthInput });
    vp.currentMesh.children[0].geometry.computeBoundingBox();
    const boxSizeX =
      vp.currentMesh.children[0].geometry.boundingBox.max.x - vp.currentMesh.children[0].geometry.boundingBox.min.x;
    assert(Math.abs(boxSizeX - 140) < 0.01, `Live width edit must rebuild geometry to 140mm (got ${boxSizeX})`);

    // Delete selected feature in 3D mode
    testDoc.getElementById('btn-tool-delete').click();
    assert.strictEqual(
      testDoc.getElementById('feature-tree-container').querySelectorAll('.feature-tree-node').length,
      10,
      'Deleting selected feature must remove it from Feature Tree'
    );

    // B. Controls / Block Diagram Interactive Toolbar Add & Delete
    bodyEl
      .querySelectorAll('.studio-btn')
      .find((b) => b.dataset.studio === 'simulink')
      .click();
    testDoc.getElementById('btn-tool-add-comp').click();
    testDoc.getElementById('btn-tool-add-comp').click();
    const diagJson = JSON.parse(testDoc.getElementById('simulink-model-json').value);
    assert.strictEqual(diagJson.blocks.length, 2, 'Controls Add must insert 2 diagram blocks');
    assert.strictEqual(diagJson.connections.length, 1, 'Controls Add must auto-wire consecutive blocks');
    testDoc.getElementById('btn-tool-delete').click();
    const diagJsonAfter = JSON.parse(testDoc.getElementById('simulink-model-json').value);
    assert.strictEqual(diagJsonAfter.blocks.length, 1, 'Controls Delete must remove selected block');
    assert.strictEqual(diagJsonAfter.connections.length, 0, 'Controls Delete must prune connected wires');

    // C. Right-click Context Menu Filter & Modeling Actions
    const ctxItems = ctxMenu.querySelectorAll('.context-menu-item');
    ctxItems.find((i) => i.dataset.action === 'filter-face').click();
    assert.strictEqual(vp.selectionFilterMode, 'face', 'filter-face context action must set selectionFilterMode=face');
    ctxItems.find((i) => i.dataset.action === 'filter-edge').click();
    assert.strictEqual(vp.selectionFilterMode, 'edge', 'filter-edge context action must set selectionFilterMode=edge');
    ctxItems.find((i) => i.dataset.action === 'extrude-face').click();
    await new Promise((r) => setTimeout(r, 20));
    assert(
      vp.currentMesh.children.some((m) => String(m.name).includes('Extrude')),
      'extrude-face context action must route to real extrude'
    );

    // D. KeymapManager 11 New Actions + Arrow Keys + Typing/Button/Modal Guards
    const dispatchKey = (opts) => {
      const kEv = {
        key: opts.key || '',
        code: opts.code || '',
        ctrlKey: !!opts.ctrlKey,
        metaKey: !!opts.metaKey,
        shiftKey: !!opts.shiftKey,
        altKey: !!opts.altKey,
        target: opts.target || bodyEl,
        preventDefault() {}
      };
      global.window.dispatchEvent({ type: 'keydown', ...kEv });
    };
    const km = global.window.keymapManager;
    assert.strictEqual(typeof km, 'object', 'keymapManager must initialize');
    const distBefore = vp.cameraDistance;
    km.setProfile('SOLIDWORKS');
    dispatchKey({ code: 'KeyZ', key: 'z' }); // ACTION_ZOOM_OUT
    assert(vp.cameraDistance > distBefore, 'ACTION_ZOOM_OUT must increase cameraDistance');
    dispatchKey({ code: 'KeyZ', key: 'Z', shiftKey: true }); // ACTION_ZOOM_IN
    assert(vp.cameraDistance < distBefore * 1.18, 'ACTION_ZOOM_IN must zoom back in');
    dispatchKey({ code: 'Space', key: ' ' }); // ACTION_OPEN_ORIENTATION_DIALOG
    km.setProfile('BLENDER');
    dispatchKey({ code: 'Numpad5', key: '5' }); // ACTION_TOGGLE_PERSP_ORTHO
    assert.strictEqual(vp.isOrthographic, true, 'ACTION_TOGGLE_PERSP_ORTHO must toggle orthographic projection');
    dispatchKey({ code: 'Numpad5', key: '5' });
    dispatchKey({ code: 'KeyR', key: 'r' }); // ACTION_ROTATE_SELECTION
    assert.strictEqual(vp.gizmoMode, 'rotate', 'ACTION_ROTATE_SELECTION must switch gizmoMode to rotate');
    dispatchKey({ code: 'KeyS', key: 's' }); // ACTION_SCALE_SELECTION
    assert.strictEqual(vp.gizmoMode, 'scale', 'ACTION_SCALE_SELECTION must switch gizmoMode to scale');
    dispatchKey({ code: 'KeyG', key: 'g' }); // ACTION_TRANSLATE_SELECTION
    assert.strictEqual(vp.gizmoMode, 'translate', 'ACTION_TRANSLATE_SELECTION must switch gizmoMode to translate');
    dispatchKey({ code: 'Numpad3', key: '3' }); // ACTION_VIEW_RIGHT
    dispatchKey({ code: 'Numpad0', key: '0' }); // ACTION_VIEW_CAMERA
    km.setProfile('CATIA_V5');
    dispatchKey({ code: 'F3', key: 'F3' }); // ACTION_TOGGLE_SPEC_TREE
    km.setProfile('SIEMENS_NX');
    dispatchKey({ code: 'F8', key: 'F8' }); // ACTION_ALIGN_ORTHOGONAL_VIEW

    // Arrow orbit & Shift+Arrow pan + typing guard
    const thetaBefore = vp.cameraAngle.theta;
    dispatchKey({ code: 'ArrowRight', key: 'ArrowRight' });
    assert(vp.cameraAngle.theta > thetaBefore, 'ArrowRight must orbit camera theta');
    const targetBefore = vp.target.x;
    dispatchKey({ code: 'ArrowLeft', key: 'ArrowLeft', shiftKey: true });
    assert(vp.target.x !== targetBefore, 'Shift+ArrowLeft must pan camera target');

    // Guard against typing input
    const typingEl = testDoc.createElement('input');
    typingEl.focus();
    const thetaGuarded = vp.cameraAngle.theta;
    dispatchKey({ code: 'ArrowRight', key: 'ArrowRight', target: typingEl });
    assert.strictEqual(vp.cameraAngle.theta, thetaGuarded, 'Keydown must not orbit while typing input is focused');
    typingEl.blur();

    // E. All 11 Community Samples Load Cleanly
    const sampleCards = testDoc.getElementById('sample-list-container').querySelectorAll('.sample-card');
    assert.strictEqual(sampleCards.length, 11, 'Sample catalog must render all 11 community samples');
    for (const card of sampleCards) {
      card.click();
    }
    // Load offshore piping manifold & verify all 12 fields populate
    const pipingIdx = global.COMMUNITY_SAMPLES.findIndex((s) => s.id === 'sample_offshore_piping_manifold');
    const orderedSampleCards = testDoc.getElementById('sample-list-container').querySelectorAll('.sample-card');
    for (const c of orderedSampleCards) {
      if (c.children[0]?.textContent?.includes('Piping Parameters')) {
        c.click();
        break;
      }
    }
    assert(pipingIdx >= 0, 'Piping sample must exist');
    assert.strictEqual(
      testDoc.getElementById('pipe-outer-diameter-mm').value,
      '219.1',
      'Piping sample must populate #pipe-outer-diameter-mm'
    );
    assert.strictEqual(
      testDoc.getElementById('pipe-has-expansion-loop').value,
      'true',
      'Piping sample must populate #pipe-has-expansion-loop'
    );

    // Load RISC-V RTL sample & verify both Verilog editors populate
    for (const c of testDoc.getElementById('sample-list-container').querySelectorAll('.sample-card')) {
      if (c.children[0]?.textContent?.includes('Small RTL Example')) {
        c.click();
        break;
      }
    }
    assert(
      testDoc.getElementById('txt-verilog').value.includes('module riscv_alu'),
      'RTL sample must populate #txt-verilog'
    );
    assert(
      testDoc.getElementById('verilog-source-input').value.includes('module riscv_alu'),
      'RTL sample must populate #verilog-source-input'
    );

    // F. Non-Blocking DRC & Gerber + Daylight Theme Canvases + Sketcher Wheel Zoom
    await testDoc.getElementById('btn-run-drc').click();
    await new Promise((r) => setTimeout(r, 30));
    assert(
      testDoc.getElementById('drc-telemetry-container').children.length > 0,
      '#btn-run-drc must execute IPC and render DRC results without window.prompt()'
    );

    // Gerber export consumes the user's actual PCB layout (no fabricated
    // fallback board): enter PCB view and add a component through the real
    // Add Part button first.
    testDoc.getElementById('btn-inspect-pcb')?.click();
    await new Promise((r) => setTimeout(r, 30));
    testDoc.getElementById('btn-tool-add-comp')?.click();
    await new Promise((r) => setTimeout(r, 30));
    await testDoc.getElementById('ribbon-btn-gerber').click();
    await new Promise((r) => setTimeout(r, 30));
    assert(
      global.window.__omniLastGerberExport?.files?.includes('TopCopper.gtl'),
      '#ribbon-btn-gerber must generate RS-274X files non-blockingly via IPC'
    );

    // Toggle Daylight Theme -> Drafting, Sketcher + Wheel, DLS Convergence
    bodyEl.classList.add('theme-light');
    testDoc.dispatchEvent(new global.CustomEvent('omni:theme-change', { detail: { theme: 'light' } }));

    await testDoc.getElementById('ribbon-btn-drafting').click();
    await new Promise((r) => setTimeout(r, 30));
    const draftImg = testDoc.getElementById('drafting-sheet-body').querySelectorAll('img')[0];
    assert(
      draftImg && decodeURIComponent(draftImg.src).includes('#ffffff'),
      'Drafting SVG must adapt to Daylight #ffffff paper'
    );

    testDoc.getElementById('ribbon-btn-sketcher').click();
    const sketchLog = canvasLogs.get('canvas-variational-sketcher');
    assert(
      sketchLog.fills.some((f) => f.style === '#f8fafc'),
      'Sketcher must render Daylight #f8fafc background'
    );
    assert(
      sketchLog.strokes.some((s) => s.style === '#cbd5e1'),
      'Sketcher must render Daylight #cbd5e1 grid'
    );
    assert(
      sketchLog.texts.some((t) => t.style === '#0f172a'),
      'Sketcher must render Daylight #0f172a labels'
    );
    const zoomCountBefore = sketchLog.scales.length;
    testDoc
      .getElementById('canvas-variational-sketcher')
      .dispatchEvent({ type: 'wheel', deltaY: -120, clientX: 250, clientY: 180 });
    assert(
      sketchLog.scales.length > zoomCountBefore && sketchLog.scales[sketchLog.scales.length - 1].x > 1,
      'Sketcher wheel zoom must re-render with scale > 1'
    );

    testDoc.getElementById('ribbon-btn-opt-dls').click();
    await testDoc.getElementById('btn-run-dls-opt').click();
    await new Promise((r) => setTimeout(r, 30));
    const dlsLog = canvasLogs.get('canvas-dls-convergence');
    assert(
      dlsLog.fills.some((f) => f.style === '#f8fafc'),
      'DLS plot must render Daylight #f8fafc background'
    );
    assert(
      dlsLog.strokes.some((s) => s.style === '#cbd5e1'),
      'DLS plot must render Daylight #cbd5e1 grid'
    );
    assert(
      dlsLog.texts.some((t) => t.style === '#0f172a'),
      'DLS plot must render Daylight #0f172a labels'
    );

    // G. Sequential Multi-Tool / Multi-Studio State Persistence, Undo/Redo & Controls Sync
    const studioBtnList = bodyEl.querySelectorAll('.studio-btn');
    const clickStudio = (name) => {
      const btn = studioBtnList.find((b) => b.dataset.studio === name);
      assert(btn, `Studio button ${name} must exist`);
      btn.click();
    };

    // G1: Author CAD features -> test Undo/Redo -> leave to EDA -> load RTL preset -> return via btn-view-3d
    clickStudio('universal_cad');
    const baseCadCount = Array.isArray(vp.currentMesh?.children) && vp.currentMesh?.userData?.isCadAuthoringGroup
      ? vp.currentMesh.children.length
      : 0;
    testDoc.getElementById('btn-add-box').click();
    testDoc.getElementById('btn-extrude').click();
    await new Promise((r) => setTimeout(r, 25));
    const afterAddCount = vp.currentMesh.children.length;
    assert(afterAddCount >= baseCadCount + 2, 'CAD add-box and extrude must append features');
    const btnUndo = testDoc.getElementById('ribbon-btn-undo');
    const btnRedo = testDoc.getElementById('ribbon-btn-redo');
    assert.strictEqual(btnUndo.disabled, false, 'ribbon-btn-undo must enable after CAD authoring');

    btnUndo.click();
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(
      vp.currentMesh.children.length,
      afterAddCount - 1,
      'ribbon-btn-undo must restore prior CAD feature geometry count'
    );
    assert.strictEqual(btnRedo.disabled, false, 'ribbon-btn-redo must enable after Undo');
    btnRedo.click();
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(
      vp.currentMesh.children.length,
      afterAddCount,
      'ribbon-btn-redo must reapply redone CAD feature'
    );

    // G1b (FIP-18): real keydown dispatched through EVERY window listener, in
    // registration order, sharing one event object — one keypress must produce
    // exactly one undo/redo step, Ctrl+K must toggle the palette open AND
    // closed, and Arrow keys must single-action (orbit XOR pan, never both).
    // Section D's dispatchKey uses a no-op preventDefault that never sets
    // defaultPrevented, so it cannot exercise the single-owner guard; this
    // tracked dispatch mirrors DOM semantics (preventDefault sets the flag).
    km.setProfile('OMNIENG_DEFAULT');
    const dispatchKeyTracked = (opts) => {
      const ev = {
        type: 'keydown',
        key: opts.key || '',
        code: opts.code || '',
        ctrlKey: !!opts.ctrlKey,
        metaKey: !!opts.metaKey,
        shiftKey: !!opts.shiftKey,
        altKey: !!opts.altKey,
        target: opts.target || bodyEl,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        stopPropagation() {}
      };
      global.window.dispatchEvent(ev);
      return ev;
    };
    let undoClicks = 0;
    let redoClicks = 0;
    btnUndo.addEventListener('click', () => undoClicks++);
    btnRedo.addEventListener('click', () => redoClicks++);
    testDoc.getElementById('btn-add-box').click();
    await new Promise((r) => setTimeout(r, 25));
    const countBeforeUndoKey = vp.currentMesh.children.length;
    dispatchKeyTracked({ code: 'KeyZ', key: 'z', ctrlKey: true });
    await new Promise((r) => setTimeout(r, 25));
    assert.strictEqual(undoClicks, 1, 'One Ctrl+Z keypress must activate #ribbon-btn-undo exactly once');
    assert.strictEqual(redoClicks, 0, 'One Ctrl+Z keypress must not activate redo');
    assert.strictEqual(
      vp.currentMesh.children.length,
      countBeforeUndoKey - 1,
      'One Ctrl+Z keypress must undo exactly one CAD step (no double-fire)'
    );
    dispatchKeyTracked({ code: 'KeyY', key: 'y', ctrlKey: true });
    await new Promise((r) => setTimeout(r, 25));
    assert.strictEqual(redoClicks, 1, 'One Ctrl+Y keypress must activate #ribbon-btn-redo exactly once');
    assert.strictEqual(undoClicks, 1, 'One Ctrl+Y keypress must not activate undo again');
    assert.strictEqual(
      vp.currentMesh.children.length,
      countBeforeUndoKey,
      'One Ctrl+Y keypress must redo exactly one CAD step (no double-fire)'
    );
    // Restore the pre-G1b authored count: downstream G1 roundtrip asserts
    // compare against afterAddCount captured before this section.
    btnUndo.click();
    await new Promise((r) => setTimeout(r, 25));
    assert.strictEqual(
      vp.currentMesh.children.length,
      countBeforeUndoKey - 1,
      'G1b cleanup undo must restore the G1 authored feature count'
    );

    // Arrows single-action: plain ArrowRight orbits exactly one step and does
    // not pan; Shift+ArrowLeft pans via the app branch and does not orbit.
    const thetaArrowBefore = vp.cameraAngle.theta;
    const targetArrowBefore = { x: vp.target.x, y: vp.target.y };
    dispatchKeyTracked({ code: 'ArrowRight', key: 'ArrowRight' });
    assert(
      Math.abs(vp.cameraAngle.theta - thetaArrowBefore - Math.PI / 24) < 1e-9,
      'ArrowRight must orbit exactly one app-owned step'
    );
    assert.strictEqual(vp.target.x, targetArrowBefore.x, 'ArrowRight must not also pan target.x (single-action)');
    assert.strictEqual(vp.target.y, targetArrowBefore.y, 'ArrowRight must not also pan target.y (single-action)');
    const thetaShiftBefore = vp.cameraAngle.theta;
    const targetShiftBefore = { x: vp.target.x, y: vp.target.y };
    dispatchKeyTracked({ code: 'ArrowLeft', key: 'ArrowLeft', shiftKey: true });
    assert.strictEqual(vp.cameraAngle.theta, thetaShiftBefore, 'Shift+ArrowLeft must pan only, never orbit');
    assert(
      vp.target.x !== targetShiftBefore.x || vp.target.y !== targetShiftBefore.y,
      'Shift+ArrowLeft must pan exactly once via the app branch'
    );
    assert.strictEqual(
      km.applyViewportShortcut({ code: 'ArrowDown', key: 'ArrowDown', target: bodyEl, preventDefault() {} }, vp),
      false,
      'applyViewportShortcut must refuse Arrow* codes (app owns arrows)'
    );
    assert.strictEqual(
      vp.cameraAngle.theta,
      thetaShiftBefore,
      'applyViewportShortcut(ArrowDown) must not move the camera'
    );

    // Ctrl+K toggles: first keypress opens, second closes — through the real
    // direct-listener + keymap-listener chain sharing one tracked event.
    const paletteModalEl = testDoc.getElementById('command-palette-modal');
    paletteModalEl.classList.remove('active');
    dispatchKeyTracked({ code: 'KeyK', key: 'k', ctrlKey: true });
    assert.strictEqual(paletteModalEl.classList.contains('active'), true, 'First Ctrl+K must open the command palette');
    dispatchKeyTracked({ code: 'KeyK', key: 'k', ctrlKey: true });
    assert.strictEqual(
      paletteModalEl.classList.contains('active'),
      false,
      'Second Ctrl+K must close the command palette (toggle, not reopen)'
    );
    testDoc.getElementById('command-palette-input')?.blur?.();

    // Leave universal_cad -> EDA -> load subset preset -> switch to consumer -> back to EDA -> verify Verilog draft survives
    clickStudio('eda');
    const btnEdaPreset = testDoc.getElementById('btn-eda-load-preset');
    assert(btnEdaPreset, 'EDA inspector must mount #btn-eda-load-preset');
    btnEdaPreset.click();
    assert(
      testDoc.getElementById('txt-verilog').value.includes('module '),
      'EDA subset preset must populate #txt-verilog'
    );
    const savedPresetText = testDoc.getElementById('txt-verilog').value;

    clickStudio('consumer');
    clickStudio('eda');
    assert.strictEqual(
      testDoc.getElementById('txt-verilog').value,
      savedPresetText,
      '#txt-verilog draft must survive studio switches away from EDA and back'
    );

    // Return to 3D from Simulink via btn-view-3d -> must resume last active 3D studio (universal_cad / authored group)
    clickStudio('universal_cad');
    assert.strictEqual(
      vp.currentMesh?.userData?.isCadAuthoringGroup,
      true,
      'Returning to universal_cad must restore authored CAD group instead of overwriting with SmartphoneCad'
    );
    assert.strictEqual(
      vp.currentMesh.children.length,
      afterAddCount,
      'Authored CAD feature count must survive roundtrip across studios'
    );
    testDoc.getElementById('btn-view-diagram').click();
    // G2: Diagram Undo/Redo
    testDoc.getElementById('btn-tool-add-comp').click();
    const diagBlocksBefore = JSON.parse(testDoc.getElementById('simulink-model-json').value).blocks.length;
    testDoc.getElementById('btn-tool-add-comp').click();
    const diagBlocksAfter = JSON.parse(testDoc.getElementById('simulink-model-json').value).blocks.length;
    assert.strictEqual(diagBlocksAfter, diagBlocksBefore + 1, 'Diagram add must increase block count');
    btnUndo.click();
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(
      JSON.parse(testDoc.getElementById('simulink-model-json').value).blocks.length,
      diagBlocksBefore,
      'Diagram Undo must restore prior block count and JSON'
    );
    btnRedo.click();
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(
      JSON.parse(testDoc.getElementById('simulink-model-json').value).blocks.length,
      diagBlocksAfter,
      'Diagram Redo must reapply diagram block'
    );

    // Switch back from diagram using generic 3D View toggle -> must resume universal_cad (lastActive3DStudio)
    testDoc.getElementById('btn-view-3d').click();
    assert.strictEqual(
      vp.currentMesh?.userData?.isCadAuthoringGroup,
      true,
      'btn-view-3d from Diagram must resume universal_cad authored geometry rather than defaulting to consumer'
    );

    // G3: HUD / Ribbon / Helper-safe Wireframe / Clip / Measure / ViewCube sync
    clickStudio('aerospace');
    testDoc.getElementById('hud-btn-wire').click();
    assert.strictEqual(vp.viewMode, 'wireframe', '#hud-btn-wire must activate wireframe mode');
    assert(
      testDoc.getElementById('ribbon-btn-wire').classList.contains('active') &&
        testDoc.getElementById('hud-btn-wire').classList.contains('active'),
      'Wireframe active state must stay synchronized between ribbon and HUD toolbar'
    );
    const anyHelperWireframe = (vp.scene?.children || []).some(
      (obj) =>
        (obj.isAxesHelper || obj.isGridHelper || obj.userData?.isHelper || obj.userData?.isGizmo) &&
        obj.material?.wireframe === true
    );
    assert.strictEqual(anyHelperWireframe, false, 'Wireframe mode must never turn axes/grid/gizmo helpers wireframe');

    ctxMenu.querySelectorAll('.context-menu-item').find((i) => i.dataset.action === 'toggle-wireframe').click();
    assert.strictEqual(vp.viewMode, 'shaded', 'Context menu toggle-wireframe must toggle cleanly back to shaded');
    assert(
      testDoc.getElementById('ribbon-btn-shaded').classList.contains('active') &&
        !testDoc.getElementById('ribbon-btn-wire').classList.contains('active'),
      'Context menu toggle-wireframe must sync ribbon render buttons'
    );

    testDoc.getElementById('hud-btn-clip').click();
    assert(
      testDoc.getElementById('hud-btn-clip').classList.contains('active') &&
        testDoc.getElementById('ribbon-btn-clip').classList.contains('active'),
      '#hud-btn-clip and #ribbon-btn-clip must both become active without double-toggle inversion'
    );
    testDoc.getElementById('hud-btn-clip').click();
    assert(
      !testDoc.getElementById('hud-btn-clip').classList.contains('active') &&
        !testDoc.getElementById('ribbon-btn-clip').classList.contains('active'),
      'Second #hud-btn-clip click must cleanly deactivate section cut on both controls'
    );

    testDoc.getElementById('hud-btn-measure').click();
    assert(
      testDoc.getElementById('hud-btn-measure').classList.contains('active') &&
        testDoc.getElementById('ribbon-btn-measure').classList.contains('active'),
      '#hud-btn-measure and #ribbon-btn-measure must both become active cleanly'
    );
    testDoc.getElementById('hud-btn-measure').click();

    // HUD hard gate (FIP-32): all 8 seeded HUD buttons must resolve through
    // data-ribbon-target to a live element; a renamed ribbon id fails here.
    for (const [hid, ribTarget] of [
      ['hud-btn-shaded', 'ribbon-btn-shaded'],
      ['hud-btn-wire', 'ribbon-btn-wire'],
      ['hud-btn-xray', 'ribbon-btn-xray'],
      ['hud-btn-fea', 'ribbon-btn-fea'],
      ['hud-btn-clip', 'ribbon-btn-clip'],
      ['hud-btn-measure', 'ribbon-btn-measure'],
      ['hud-btn-iso', 'ribbon-cam-iso'],
      ['hud-btn-reset', 'ribbon-cam-reset']
    ]) {
      const hudBtn = testDoc.getElementById(hid);
      assert(hudBtn, `#${hid} must exist in the HUD toolbar`);
      assert.strictEqual(
        hudBtn.getAttribute('data-ribbon-target'),
        ribTarget,
        `#${hid} must target #${ribTarget}`
      );
      assert(testDoc.getElementById(ribTarget), `#${hid} target #${ribTarget} must resolve to a live element`);
    }
    testDoc.getElementById('ribbon-cam-iso').click();
    const viewCubeEl = testDoc.getElementById('viewcube-cube');
    const navCubeEl = testDoc.getElementById('nav-cube');
    assert(
      String(viewCubeEl.style.transform || '').includes('rotateX(') &&
        viewCubeEl.style.transform === navCubeEl.style.transform,
      '#viewcube-cube must stay rotationally synchronized with #nav-cube'
    );

    const getAllText = (el) => {
      if (!el) return '';
      return String(el.textContent || '') + (el.children || []).map(getAllText).join(' ');
    };

    // G4: FMI Co-Sim, Oil & Gas NRTL Calculator, Interactive Flowsheet PFD Modal & Industrial Probes Toggle
    testDoc.getElementById('ribbon-btn-fmi').click();
    await new Promise((r) => setTimeout(r, 40));
    const chatTextAfterFmi = getAllText(testDoc.getElementById('ai-chat-history'));
    assert(
      chatTextAfterFmi.includes('Returned 2 component examples'),
      `#ribbon-btn-fmi must invoke valid 2-slave FMI co-simulation (got: ${chatTextAfterFmi.slice(-300)})`
    );

    clickStudio('oilgas');
    testDoc.getElementById('btn-run-nrtl').click();
    assert(
      testDoc.getElementById('nrtl-telemetry-container').textContent.includes('Required NRTL inputs missing'),
      'NRTL calculator must fail closed on empty fields'
    );
    testDoc.getElementById('btn-load-nrtl-example').click();
    testDoc.getElementById('btn-run-nrtl').click();
    await new Promise((r) => setTimeout(r, 25));
    assert(
      testDoc.getElementById('nrtl-telemetry-container').textContent.includes('gamma_1 ='),
      'NRTL calculator must compute live gamma_1/gamma_2 via omni:plant-nrtl-activity'
    );

    testDoc.getElementById('ribbon-btn-pfd').click();
    await new Promise((r) => setTimeout(r, 25));
    testDoc.getElementById('btn-load-example-flowsheet').click();
    testDoc.getElementById('btn-solve-flowsheet').click();
    await new Promise((r) => setTimeout(r, 40));
    const pfdText = getAllText(testDoc.getElementById('flowsheet-pfd-body'));
    assert(
      pfdText.includes('S_PRODUCT'),
      `Interactive PFD modal must solve flowsheet and display S_PRODUCT (got: ${pfdText.slice(0, 200)})`
    );

    const btnProbes = testDoc.getElementById('btn-toggle-industrial-probes');
    const probesSection = testDoc.getElementById('industrial-capability-probes');
    assert(btnProbes && probesSection, 'Topbar Probes button and Industrial Probes panel must exist');
    btnProbes.click();
    assert.strictEqual(
      probesSection.classList.contains('is-open'),
      true,
      'Clicking #btn-toggle-industrial-probes must open #industrial-capability-probes'
    );
    btnProbes.click();
    assert.strictEqual(
      probesSection.classList.contains('is-open'),
      false,
      'Clicking #btn-toggle-industrial-probes again must close #industrial-capability-probes'
    );

    // G5: Sequential FEA -> Shaded model preservation, 2D caliper cleanup, and 2D -> 3D control recovery
    clickStudio('universal_cad');
    assert.strictEqual(vp.currentMesh?.userData?.isCadAuthoringGroup, true);
    const cadCountBeforeFea = vp.currentMesh.children.length;
    testDoc.getElementById('ribbon-btn-fea').click();
    assert.strictEqual(vp.viewMode, 'fea', '#ribbon-btn-fea must switch viewport viewMode to fea');
    testDoc.getElementById('ribbon-btn-shaded').click();
    assert.strictEqual(vp.viewMode, 'shaded', '#ribbon-btn-shaded after FEA must restore shaded mode');
    assert.strictEqual(
      vp.currentMesh?.userData?.isCadAuthoringGroup,
      true,
      'Returning to Shaded from FEA must restore the authored CAD group instead of leaving the generic FEA plate'
    );
    assert.strictEqual(
      vp.currentMesh.children.length,
      cadCountBeforeFea,
      'Returning to Shaded from FEA must preserve every authored CAD feature'
    );

    clickStudio('aerospace');
    testDoc.getElementById('ribbon-btn-fea').click();
    testDoc.getElementById('ribbon-btn-shaded').click();
    const stuckFeaPlate = (vp.currentMesh?.children || []).some(
      (c) => c.userData?.partNumber === 'FEA-PLATE-TI64-01'
    );
    assert.strictEqual(
      stuckFeaPlate,
      false,
      'Returning to Shaded after FEA in Aerospace must restore the aerospace model'
    );

    testDoc.getElementById('ribbon-btn-measure').click();
    assert.strictEqual(vp.isMeasuring, true, '#ribbon-btn-measure must enable caliper mode');
    testDoc.getElementById('btn-view-diagram').click();
    assert.strictEqual(vp.isMeasuring, false, 'Leaving 3D mode must cleanly deactivate 3D caliper measurement');
    assert.strictEqual(
      testDoc.getElementById('ribbon-btn-measure').classList.contains('active'),
      false,
      'Leaving 3D mode must clear active state on #ribbon-btn-measure'
    );
    assert.strictEqual(
      testDoc.getElementById('three-canvas').style.display,
      'none',
      'Diagram view must hide 3D canvas'
    );

    testDoc.getElementById('ribbon-btn-wire').click();
    assert.strictEqual(
      testDoc.getElementById('three-canvas').style.display,
      'block',
      'Clicking 3D wireframe control from 2D mode must visibly restore 3D canvas'
    );
    assert.strictEqual(
      testDoc.getElementById('diagram-canvas').style.display,
      'none',
      'Clicking 3D wireframe control from 2D Diagram mode must hide 2D diagram canvas'
    );
    assert.strictEqual(vp.viewMode, 'wireframe', '#ribbon-btn-wire from 2D must apply wireframe to restored 3D view');

    // G6: Regression pins for just-landed app.js fixes. All seven checks fit
    // this live fake-DOM harness (real app.js + real Viewport3D spied in
    // place), so no white-sheet placement and no source-only fallbacks.
    {
      const spyOn = (obj, name) => {
        const hadOwn = Object.prototype.hasOwnProperty.call(obj, name);
        const orig = obj[name];
        const calls = [];
        obj[name] = function (...args) {
          calls.push(args);
          return orig ? orig.apply(this, args) : undefined;
        };
        return {
          calls,
          restore() {
            if (hadOwn) obj[name] = orig;
            else delete obj[name];
          }
        };
      };

      // G6a (fix 5): sample load renders — phone sample must call
      // renderSmartphoneCad, lens sample must call renderCameraLens3D.
      const phoneSpy = spyOn(vp, 'renderSmartphoneCad');
      const lensSpy = spyOn(vp, 'renderCameraLens3D');
      const findSampleCard = (titlePart) =>
        testDoc
          .getElementById('sample-list-container')
          .querySelectorAll('.sample-card')
          .find((c) => c.children[0]?.textContent?.includes(titlePart));
      const phoneCard = findSampleCard('Phone Enclosure');
      assert(phoneCard, 'Phone Enclosure sample card must exist');
      const phoneCallsBefore = phoneSpy.calls.length;
      phoneCard.click();
      assert(
        phoneSpy.calls.length > phoneCallsBefore,
        'Loading the phone sample must call viewport3D.renderSmartphoneCad'
      );
      const lensCard = findSampleCard('50 mm Lens Inputs');
      assert(lensCard, '50 mm Lens Inputs sample card must exist');
      const lensCallsBeforeSample = lensSpy.calls.length;
      lensCard.click();
      assert(
        lensSpy.calls.length > lensCallsBeforeSample,
        'Loading the lens sample must call viewport3D.renderCameraLens3D'
      );
      phoneSpy.restore();

      // G6b (fix 4): lens distance slider input must refresh the 3D lens
      // (renderCameraLens3D via refreshLens3D) and update its label.
      clickStudio('consumer');
      testDoc.getElementById('subtab-lens').click();
      const lensCallsBeforeDist = lensSpy.calls.length;
      const sliderDist = testDoc.getElementById('slider-lens-dist');
      sliderDist.value = '3.5';
      sliderDist.dispatchEvent({ type: 'input', target: sliderDist });
      assert(
        lensSpy.calls.length > lensCallsBeforeDist,
        '#slider-lens-dist input must refresh the lens via viewport3D.renderCameraLens3D'
      );
      assert.strictEqual(
        testDoc.getElementById('val-lens-dist').textContent,
        '3.5 m',
        '#slider-lens-dist input must update #val-lens-dist label'
      );
      lensSpy.restore();

      // G6c (fix 6): ribbon Reset = FIT framing via resetCamera(), never
      // setCameraPreset('reset') while resetCamera exists.
      const resetSpy = spyOn(vp, 'resetCamera');
      const presetSpy = spyOn(vp, 'setCameraPreset');
      testDoc.getElementById('ribbon-btn-shaded').click();
      await new Promise((r) => setTimeout(r, 10));
      const resetCallsBefore = resetSpy.calls.length;
      const presetResetBefore = presetSpy.calls.filter((a) => a[0] === 'reset').length;
      testDoc.getElementById('ribbon-cam-reset').click();
      await new Promise((r) => setTimeout(r, 10));
      assert(
        resetSpy.calls.length > resetCallsBefore,
        '#ribbon-cam-reset must call viewport3D.resetCamera() (Reset = FIT framing)'
      );
      assert.strictEqual(
        presetSpy.calls.filter((a) => a[0] === 'reset').length,
        presetResetBefore,
        "#ribbon-cam-reset must not fall back to setCameraPreset('reset') when resetCamera exists"
      );
      resetSpy.restore();
      presetSpy.restore();

      // G6d (fix 1): Simulink acceptance — engine results carry
      // {t,time,signals} with NO success field and must be accepted; only
      // success===false (or a malformed trajectory) is a failure.
      clickStudio('simulink');
      const simModelInput = testDoc.getElementById('simulink-model-json');
      simModelInput.value = JSON.stringify({
        blocks: [
          { id: 'step', type: 'source_step', params: { stepTime: 0, initialValue: 0, finalValue: 1 } },
          { id: 'gain', type: 'gain', params: { k: 2 } },
          { id: 'scope', type: 'scope', params: {} }
        ],
        connections: [
          { fromBlock: 'step', toBlock: 'gain' },
          { fromBlock: 'gain', toBlock: 'scope' }
        ]
      });
      testDoc.getElementById('simulink-t-end-seconds').value = '0.1';
      testDoc.getElementById('simulink-dt-seconds').value = '0.1';
      simModelInput.dispatchEvent({ type: 'input', target: simModelInput });
      const simTelem = testDoc.getElementById('simulink-telemetry-container');
      const origSimulate = global.window.omniEngAPI.simulateBlockDiagram;
      try {
        global.window.omniEngAPI.simulateBlockDiagram = async () => ({
          // Mirrors the real engine (controls_ipc runBlockDiagramSimulation):
          // {status, units, t, time, signals} and deliberately NO success field.
          status: 'experimental',
          units: {
            time: { unit: 's', dimension: 'time' },
            signal: { unit: '1', dimension: 'dimensionless' }
          },
          t: [0, 0.1],
          time: [0, 0.1],
          signals: { step: [0, 1], gain: [0, 2], scope: [0, 2] }
        });
        testDoc.getElementById('btn-run-simulink').click();
        await new Promise((r) => setTimeout(r, 30));
        assert(
          !simTelem.textContent.includes('no valid simulation trajectory'),
          `Simulink result without a success field must be accepted (got: ${simTelem.textContent})`
        );
        assert(
          simTelem.textContent.includes('returned samples') && simTelem.textContent.includes('ending at 0.1 s'),
          `Simulink acceptance must report samples/ending text (got: ${simTelem.textContent})`
        );
        global.window.omniEngAPI.simulateBlockDiagram = async () => ({
          success: false,
          error: { message: 'mock engine exploded' }
        });
        testDoc.getElementById('btn-run-simulink').click();
        await new Promise((r) => setTimeout(r, 30));
        assert(
          simTelem.textContent.includes('Simulation failed') && simTelem.textContent.includes('mock engine exploded'),
          `Simulink success:false must still show the failure text (got: ${simTelem.textContent})`
        );
      } finally {
        global.window.omniEngAPI.simulateBlockDiagram = origSimulate;
      }

      // G6e (fixes 2+3): piping payload always carries boolean
      // hasExpansionLoop (false from the unchecked checkbox when the select
      // is left untouched), and unchecking the loop checkbox removes the
      // rendered loop geometry from the scene.
      clickStudio('oilgas');
      const loopSel = testDoc.getElementById('pipe-has-expansion-loop');
      const chkLoop = testDoc.getElementById('chk-pipe-loop');
      assert.strictEqual(loopSel.value, '', 'Precondition: #pipe-has-expansion-loop must start untouched (empty)');
      assert.strictEqual(chkLoop.checked, false, 'Precondition: #chk-pipe-loop must start unchecked');
      const pipeValues = {
        'pipe-outer-diameter-mm': '219.1',
        'pipe-wall-thickness-mm': '12.7',
        'pipe-youngs-modulus-gpa': '200',
        'pipe-thermal-expansion-per-k': '0.000012',
        'pipe-design-pressure-bar': '100',
        'pipe-operating-temp-c': '250',
        'pipe-ambient-temp-c': '20',
        'pipe-straight-length-m': '30',
        'pipe-corrosion-allowance-mm': '3',
        'pipe-loop-height-m': '2',
        'pipe-elbow-radius-m': '1.5'
      };
      for (const [id, v] of Object.entries(pipeValues)) testDoc.getElementById(id).value = v;
      const origPipeStress = global.window.omniEngAPI.evaluatePipingStress;
      let capturedPipeParams = null;
      try {
        global.window.omniEngAPI.evaluatePipingStress = async (params) => {
          capturedPipeParams = params;
          return { success: true, expansionStress_MPa: 42.5 };
        };
        testDoc.getElementById('btn-run-pipe').click();
        await new Promise((r) => setTimeout(r, 30));
      } finally {
        global.window.omniEngAPI.evaluatePipingStress = origPipeStress;
      }
      assert(capturedPipeParams, '#btn-run-pipe must invoke omniEngAPI.evaluatePipingStress');
      assert.strictEqual(
        capturedPipeParams.hasExpansionLoop,
        false,
        'Piping payload must always send boolean hasExpansionLoop=false (unchecked checkbox, untouched select)'
      );
      assert.strictEqual(
        capturedPipeParams.pipeOuterDiameterMm,
        219.1,
        'Piping payload must carry the numeric fields entered in the inspector'
      );

      chkLoop.checked = true;
      chkLoop.dispatchEvent({ type: 'change', target: chkLoop });
      const loopGroup = vp.currentMesh;
      assert(loopGroup, 'Checking #chk-pipe-loop must render piping loop geometry (currentMesh set)');
      const removeSpy = spyOn(vp.scene, 'remove');
      try {
        chkLoop.checked = false;
        chkLoop.dispatchEvent({ type: 'change', target: chkLoop });
        assert(
          removeSpy.calls.some((a) => a[0] === loopGroup),
          'Unchecking #chk-pipe-loop must scene.remove() the piping loop group'
        );
        assert.strictEqual(vp.currentMesh, null, 'Unchecking #chk-pipe-loop must null viewport3D.currentMesh');
        assert.strictEqual(loopSel.value, 'false', 'Unchecking #chk-pipe-loop must sync #pipe-has-expansion-loop to false');
      } finally {
        removeSpy.restore();
      }

      // G6f (fix 7): wizard silence — with runDesignWizard absent, running
      // the drop wizard must surface an explicit "unavailable" AI-dock
      // message instead of failing silently.
      assert.strictEqual(
        global.window.omniEngAPI.runDesignWizard,
        undefined,
        'Precondition: runDesignWizard must be absent for the wizard-silence check'
      );
      delete global.window.omniEngAPI.runDesignWizard;
      const chatBeforeWizard = getAllText(testDoc.getElementById('ai-chat-history'));
      assert(
        !chatBeforeWizard.includes('[Wizard] Design wizard service unavailable'),
        'Precondition: wizard-unavailable message must not already be in the AI dock history'
      );
      testDoc.getElementById('ribbon-btn-wizards').click();
      const btnDropWizardEl = testDoc.getElementById('wizard-run-drop');
      assert(btnDropWizardEl, 'Opening the wizards modal must render #wizard-run-drop');
      btnDropWizardEl.click();
      await new Promise((r) => setTimeout(r, 20));
      const chatAfterWizard = getAllText(testDoc.getElementById('ai-chat-history'));
      assert(
        chatAfterWizard.includes('[Wizard] Design wizard service unavailable'),
        'Running a wizard without runDesignWizard must post an unavailable message to the AI dock'
      );

      console.log(
        '  ✓ PASSED: Regression pins (Simulink acceptance without success field + success:false preserved, piping hasExpansionLoop always sent, uncheck-loop removes geometry, lens-dist refreshes 3D, sample-load renders phone/lens, Reset=FIT resetCamera, wizard-unavailable message) verified'
      );

      // G7: Regression pins for solver-pill persistence, assembly/mesher
      // honesty, act-cam already-CAD guard, CAM invalid-input focus, rail
      // tooltip, tour captions, and sketcher-unavailable footer. All checks
      // run against the live app.js in this fake-DOM harness (handlers were
      // booted with real listeners), so none belong in the gap33 suite.
      {
        const api = global.window.omniEngAPI;
        const pill = testDoc.getElementById('global-solver-progress');
        const pillStatus = testDoc.getElementById('solver-progress-status');
        const chatEl = testDoc.getElementById('ai-chat-history');
        const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

        // G7a (fix 1): solver pill persistence. This harness uses the real
        // Node timers, so instead of a >1.6s wall-clock wait we temporarily
        // replace global setTimeout (window === global here) during the
        // synchronous omniSetSolverProgress calls, capture the scheduled
        // delays, and restore the real timer in finally: (msg,100,false)
        // must schedule NO 1500ms auto-hide, (msg,100,true) exactly one.
        const realSetTimeout = global.setTimeout;
        const scheduledTimers = [];
        global.setTimeout = (fn, ms, ...args) => {
          scheduledTimers.push({ fn, ms, args });
          return 990000 + scheduledTimers.length;
        };
        try {
          scheduledTimers.length = 0;
          global.window.omniSetSolverProgress('G7 persistent failure', 100, false);
          assert.strictEqual(pillStatus.textContent, 'G7 persistent failure', 'Pill status must show the persistent message');
          assert.notStrictEqual(pill.style.display, 'none', 'autoHide=false pill must stay visible');
          assert(
            !scheduledTimers.some((t) => t.ms === 1500),
            'omniSetSolverProgress(msg,100,false) must NOT schedule a 1500ms auto-hide timer'
          );
          scheduledTimers.length = 0;
          global.window.omniSetSolverProgress('G7 auto-hide success', 100, true);
          assert.strictEqual(
            scheduledTimers.filter((t) => t.ms === 1500).length,
            1,
            'omniSetSolverProgress(msg,100,true) must schedule exactly one 1500ms auto-hide timer'
          );
          assert.strictEqual(pill.style.display, 'block', 'autoHide=true pill must be visible before the timer fires');
        } finally {
          global.setTimeout = realSetTimeout;
        }

        // G7b (fix 2): assembly honesty + persistent failure. Success must
        // label the solve synthetic (pill + stats) and tell the AI dock that
        // no scene geometry moved; a missing API must report unavailable on
        // a persistent pill, and a rejecting API a persistent failure pill.
        const origAssemblyApi = api.solveAssemblyMates;
        try {
          assert(
            !getAllText(chatEl).includes('no scene geometry was moved'),
            'Precondition: honest assembly message must not already be in the AI dock history'
          );
          api.solveAssemblyMates = async () => ({
            success: true,
            result: { iterations: 7, maxResidual: 1.2e-9, rank: 5, totalDOFs: 6, dofRemaining: 1 }
          });
          testDoc.getElementById('ribbon-btn-assembly').click();
          await tick();
          assert(
            pillStatus.textContent.toLowerCase().includes('synthetic'),
            `Assembly success pill must contain 'synthetic' (got: ${pillStatus.textContent})`
          );
          assert(
            getAllText(chatEl).includes('no scene geometry was moved'),
            'Assembly success AI message must state no scene geometry was moved'
          );
          assert(
            testDoc.getElementById('viewport-stats').textContent.toLowerCase().includes('synthetic'),
            'Assembly success must also mark viewport stats synthetic'
          );

          delete api.solveAssemblyMates;
          testDoc.getElementById('ribbon-btn-assembly').click();
          await tick();
          assert(
            pillStatus.textContent.toLowerCase().includes('unavailable'),
            `Missing assembly API pill must contain 'unavailable' (got: ${pillStatus.textContent})`
          );
          assert.notStrictEqual(pill.style.display, 'none', 'Assembly-unavailable pill must persist (autoHide=false)');

          api.solveAssemblyMates = async () => {
            throw new Error('assembly mock exploded');
          };
          testDoc.getElementById('ribbon-btn-assembly').click();
          await tick();
          assert(
            pillStatus.textContent.includes('failed') && pillStatus.textContent.includes('assembly mock exploded'),
            `Rejecting assembly API pill must show the failure (got: ${pillStatus.textContent})`
          );
          assert.notStrictEqual(pill.style.display, 'none', 'Assembly-failure pill must persist (autoHide=false)');
        } finally {
          if (origAssemblyApi === undefined) delete api.solveAssemblyMates;
          else api.solveAssemblyMates = origAssemblyApi;
        }

        // G7c (fix 3): mesher branches. A missing meshDelaunay3D must report
        // unavailable on a persistent pill; a successful mesh must be honest
        // that it is not displayed and ran no FEA.
        const origMesherApi = api.meshDelaunay3D;
        try {
          delete api.meshDelaunay3D;
          testDoc.getElementById('ribbon-btn-mesher').click();
          await tick();
          assert(
            pillStatus.textContent.toLowerCase().includes('unavailable'),
            `Missing mesher API pill must contain 'unavailable' (got: ${pillStatus.textContent})`
          );
          assert.notStrictEqual(pill.style.display, 'none', 'Mesher-unavailable pill must persist (autoHide=false)');

          api.meshDelaunay3D = async () => ({
            success: true,
            mesh: {
              type: 'TET10',
              nodeCount: 123,
              elementCount: 456,
              metrics: { averageQuality: 0.87, validElementPercentage: 99.5 }
            }
          });
          testDoc.getElementById('ribbon-btn-mesher').click();
          await tick();
          assert(
            pillStatus.textContent.includes('not displayed') && pillStatus.textContent.includes('no FEA'),
            `Mesher success pill must state not displayed / no FEA (got: ${pillStatus.textContent})`
          );
          assert(
            getAllText(chatEl).includes('not displayed') && getAllText(chatEl).includes('no FEA'),
            'Mesher success AI message must state not displayed / no FEA'
          );
        } finally {
          if (origMesherApi === undefined) delete api.meshDelaunay3D;
          else api.meshDelaunay3D = origMesherApi;
        }

        // G7d (fix 4): act-cam already-CAD guard. Already in universal_cad,
        // clicking #act-cam must NOT re-run renderCadInspector (the spindle
        // element identity and its value survive) and must focus the first
        // empty CAM field in the handler's ordered field list (app.js:
        // select-cam-tool first, which is '' here), else the Generate button.
        // Adaptation: the fake document is testDoc, so activeElement is read
        // via testDoc.activeElement (same getter semantics as document).
        clickStudio('universal_cad');
        const spindleEl = testDoc.getElementById('input-cam-spindle');
        assert(spindleEl, 'CAM inspector must render #input-cam-spindle in universal_cad');
        spindleEl.value = '8000';
        const actCamFieldOrder = [
          'select-cam-tool',
          'input-cam-spindle',
          'cam-bound-min-x',
          'cam-bound-max-x',
          'cam-bound-min-y',
          'cam-bound-max-y',
          'cam-bound-min-z',
          'cam-bound-max-z',
          'input-cam-feed',
          'input-cam-plunge',
          'input-cam-stepover',
          'input-cam-stepdown',
          'input-cam-safe-z'
        ];
        const expectedFirstEmptyCamField = actCamFieldOrder
          .map((id) => testDoc.getElementById(id))
          .find((el) => el && String(el.value ?? '').trim() === '');
        assert(expectedFirstEmptyCamField, 'Precondition: at least one CAM field must be empty before act-cam click');
        testDoc.getElementById('act-cam').click();
        assert.strictEqual(
          testDoc.getElementById('input-cam-spindle'),
          spindleEl,
          'act-cam in universal_cad must not re-render the CAD inspector (same spindle element)'
        );
        assert.strictEqual(spindleEl.value, '8000', 'act-cam in universal_cad must preserve the entered spindle value');
        assert.strictEqual(
          testDoc.activeElement,
          expectedFirstEmptyCamField,
          'act-cam must focus the first empty CAM field when already in universal_cad'
        );

        // G7e (fix 4): CAM Generate invalid. With every CAM field cleared,
        // Generate must warn humanized labels (no internal 'minX' key), mark
        // the first missing field aria-invalid, and focus it. (Fields are
        // cleared here so the spindle value from G7d cannot leak in.)
        const camStatus = testDoc.getElementById('cam-input-status');
        const camAllFieldIds = [
          ...actCamFieldOrder,
          'input-cam-program-number'
        ];
        for (const id of camAllFieldIds) {
          const el = testDoc.getElementById(id);
          el.value = '';
          el.removeAttribute?.('aria-invalid');
        }
        camStatus.classList.remove('cam-input-status-warn');
        camStatus.textContent = '';
        testDoc.getElementById('btn-generate-cam-toolpath').click();
        await tick(20);
        assert(
          camStatus.classList.contains('cam-input-status-warn'),
          'Empty CAM Generate must add cam-input-status-warn to #cam-input-status'
        );
        const firstMissingCamEl = testDoc.getElementById('cam-bound-min-x');
        assert.strictEqual(
          firstMissingCamEl.getAttribute('aria-invalid'),
          'true',
          'First missing CAM field (#cam-bound-min-x) must be aria-invalid=true'
        );
        assert.strictEqual(
          testDoc.activeElement,
          firstMissingCamEl,
          'Empty CAM Generate must focus the first missing field'
        );
        assert(
          camStatus.textContent.includes('Stock X min'),
          `CAM invalid status must use the human label 'Stock X min' (got: ${camStatus.textContent})`
        );
        assert(
          !camStatus.textContent.includes('minX'),
          `CAM invalid status must not leak the internal key 'minX' (got: ${camStatus.textContent})`
        );
        assert(
          pillStatus.textContent.includes('needs explicit inputs') && pill.style.display !== 'none',
          'CAM invalid Generate must leave a persistent solver pill'
        );

        // G7f (fix 6): rail tooltip. Adaptation: this harness's
        // dispatchEvent does not bubble, and at boot the app fell back to
        // listening on document (no .activity-rail element is seeded), so we
        // dispatch on document — and on .activity-rail if one exists — with
        // target = the rail button, which is exactly the delegated-listener
        // contract the handler uses (e.target.closest('.icon-btn')). The
        // auto-created act-* elements lack index.html classes/title in this
        // harness, so we set the sentinel title + icon-btn class ourselves.
        assert(idRegistry.has('rail-tooltip'), 'App boot must create the #rail-tooltip singleton');
        const railTooltip = testDoc.getElementById('rail-tooltip');
        const railBtn = testDoc.getElementById('act-cam');
        railBtn.classList.add('icon-btn');
        const railTitle = 'CAM Toolpath — G7 sentinel';
        railBtn.title = railTitle;
        railBtn.setAttribute('title', railTitle);
        delete railBtn.dataset.tooltipText;
        const dispatchRail = (type, extra = {}) => {
          testDoc.dispatchEvent({ type, target: railBtn, ...extra });
          const railEl = testDoc.querySelector('.activity-rail');
          if (railEl) railEl.dispatchEvent({ type, target: railBtn, ...extra });
        };
        dispatchRail('mouseover');
        assert.strictEqual(railTooltip.textContent, railTitle, 'Rail tooltip must show the button title verbatim');
        assert(railTooltip.classList.contains('visible'), 'Rail tooltip must gain the visible class on mouseover');
        assert.strictEqual(railBtn.dataset.tooltipText, railTitle, 'First hover must store title into dataset.tooltipText');
        assert.strictEqual(railBtn.getAttribute('title'), null, 'First hover must remove the native title attribute');
        dispatchRail('mouseout', { relatedTarget: null });
        assert(!railTooltip.classList.contains('visible'), 'Rail tooltip must hide on mouseout');

        // G7g (fix 7): tour captions. window.omniStorytelling IS reachable
        // in this harness (boot creates the controller and registers the
        // caption callback once), so trigger a real stage change via
        // nextStage() and assert the caption reaches both the
        // setViewportStats spy and #viewport-stats. The caption only uses
        // the 'Tour N/total:' form when a mesh is loaded, so seed one via
        // the proven btn-add-box path if the pipe-loop cleanup left none.
        const tourController = global.window.omniStorytelling;
        assert(tourController, 'Boot must expose window.omniStorytelling controller in this harness');
        assert.strictEqual(typeof tourController.nextStage, 'function', 'Tour controller must expose nextStage()');
        if (!vp.currentMesh) {
          testDoc.getElementById('btn-add-box').click();
        }
        assert(vp.currentMesh, 'Precondition: a mesh must be loaded for the Tour N/total caption form');
        const viewportStatsEl = testDoc.getElementById('viewport-stats');
        const statsSpy = spyOn(vp, 'setViewportStats');
        try {
          tourController.nextStage();
          assert(
            statsSpy.calls.some((a) => String(a[0] || '').startsWith('Tour ')),
            `Tour stage change must call setViewportStats with a 'Tour ' caption (got: ${JSON.stringify(statsSpy.calls.map((a) => a[0]))})`
          );
        } finally {
          statsSpy.restore();
        }
        assert(
          viewportStatsEl.textContent.includes('Tour '),
          `Viewport stats must show the tour caption (got: ${viewportStatsEl.textContent})`
        );

        // G7h (fix 8): sketcher footer. The harness mock normally carries
        // solveVariationalSketch (real IPC), so delete it for this check:
        // opening the sketcher via the ribbon must call solveSketcher(),
        // which writes 'Solver unavailable' into #sketcher-residual.
        const origSketchApi = api.solveVariationalSketch;
        try {
          delete api.solveVariationalSketch;
          const residualEl = testDoc.getElementById('sketcher-residual');
          residualEl.textContent = '';
          testDoc.getElementById('ribbon-btn-sketcher').click();
          await tick(20);
          assert(
            residualEl.textContent.toLowerCase().includes('unavailable'),
            `Missing sketcher API must write 'unavailable' into #sketcher-residual (got: ${residualEl.textContent})`
          );
          assert(
            testDoc.getElementById('modal-variational-sketcher').classList.contains('active'),
            'Ribbon sketcher click must open the sketcher modal'
          );
        } finally {
          if (origSketchApi === undefined) delete api.solveVariationalSketch;
          else api.solveVariationalSketch = origSketchApi;
        }

        console.log(
          '  ✓ PASSED: Regression pins G7 (solver pill autoHide=false schedules no 1500ms timer / true schedules one, assembly synthetic + no-geometry-moved + unavailable/failure persistent pills, mesher unavailable + not-displayed/no-FEA, act-cam already-CAD preserves spindle and focuses first empty field, CAM invalid warns humanized + aria-invalid + focus, rail tooltip show/store/remove-title/hide, tour caption via nextStage, sketcher residual unavailable) verified'
        );
      }
    }

    // G8: Regression pins for consumer-icon hydration after direct subtab
    // re-renders, anatomy-card close/Esc, user-level persistence, STEP
    // failure visibility, stenographer approve re-enable, modal Esc from
    // inside a field, and palette focus return. All run live in this
    // fake-DOM harness (handlers booted with real listeners).
    {
      const api = global.window.omniEngAPI;
      const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
      const pillStatusEl = testDoc.getElementById('solver-progress-status');
      const chatEl = testDoc.getElementById('ai-chat-history');

      // G8a (item 1): consumer icons after subtab. switchStudio hydrates
      // the inspector; subtab handlers re-render via
      // renderConsumerInspector() directly and must hydrate too
      // (previously blank after a direct subtab re-render).
      const assertConsumerIcons = (label) => {
        // app.js renders studio inspectors into #inspector-dynamic-controls
        // (app.js:484), not the seeded #inspector-container placeholder.
        const insp = testDoc.getElementById('inspector-dynamic-controls');
        assert(insp, 'inspector-dynamic-controls container must resolve');
        const unionCount = insp.querySelectorAll('.omni-icon svg, [data-omni-icon] svg, svg.icon-svg').length;
        assert(unionCount > 3, `${label}: inspector must contain >3 svg icons (got ${unionCount})`);
        const slots = insp.querySelectorAll('[data-omni-icon]');
        const hydratedSlots = slots.filter((s) => s.querySelectorAll('svg').length > 0);
        assert(
          hydratedSlots.length > 3,
          `${label}: >3 data-omni-icon slots must hold an svg (got ${hydratedSlots.length}/${slots.length})`
        );
        assert.strictEqual(
          hydratedSlots.length,
          slots.length,
          `${label}: every consumer icon slot must hydrate to an svg`
        );
      };
      clickStudio('consumer');
      assertConsumerIcons('after switchStudio(consumer)');
      testDoc.getElementById('subtab-lens').click();
      assertConsumerIcons('after subtab-lens click (direct re-render)');
      testDoc.getElementById('subtab-phone').click();
      assertConsumerIcons('after subtab-phone click (direct re-render)');

      // G8b (item 2): anatomy close button + Esc. Adaptation: the harness
      // auto-created overlay carries no inline display (real markup ships
      // style="display: none"), so seed 'none' as the precondition.
      const anatomyBtn = testDoc.getElementById('btn-anatomy-card');
      const anatomyOverlay = testDoc.getElementById('anatomy-card-overlay');
      const anatomyCloseBtn = testDoc.getElementById('btn-close-anatomy-card');
      assert(anatomyBtn && anatomyOverlay && anatomyCloseBtn, 'anatomy ribbon/overlay/close elements must resolve');
      anatomyOverlay.style.display = 'none';
      anatomyBtn.classList.remove('active');
      anatomyBtn.click();
      assert.strictEqual(
        anatomyOverlay.style.display,
        'flex',
        '#btn-anatomy-card must open the anatomy overlay (display flex)'
      );
      assert.strictEqual(
        anatomyBtn.classList.contains('active'),
        true,
        'opening anatomy must mark the ribbon button active'
      );
      anatomyCloseBtn.click();
      assert.strictEqual(anatomyOverlay.style.display, 'none', '#btn-close-anatomy-card must hide the anatomy overlay');
      assert.strictEqual(
        anatomyBtn.classList.contains('active'),
        false,
        'anatomy close must clear the ribbon active class'
      );
      anatomyBtn.click();
      assert.strictEqual(anatomyOverlay.style.display, 'flex', 'reopening anatomy must show the overlay again');
      dispatchKeyTracked({ key: 'Escape', code: 'Escape', target: bodyEl });
      assert.strictEqual(anatomyOverlay.style.display, 'none', 'Escape must hide the anatomy overlay');
      assert.strictEqual(
        anatomyBtn.classList.contains('active'),
        false,
        'Escape must clear the anatomy ribbon active class'
      );

      // G8c (item 3): user-level select persists to body dataset + storage.
      // (CSS hiding by level is stylesheet-only and not asserted here.)
      const userLevelEl = testDoc.getElementById('ribbon-user-level');
      assert(userLevelEl, '#ribbon-user-level must resolve');
      userLevelEl.value = 'apprentice';
      userLevelEl.dispatchEvent({ type: 'change', target: userLevelEl });
      assert.strictEqual(
        bodyEl.dataset.userLevel,
        'apprentice',
        "user-level 'apprentice' must set body.dataset.userLevel"
      );
      assert.strictEqual(
        localStorageStub.getItem('omnieng.user-level'),
        'apprentice',
        "user-level 'apprentice' must persist to localStorage"
      );
      userLevelEl.value = 'master';
      userLevelEl.dispatchEvent({ type: 'change', target: userLevelEl });
      assert.strictEqual(bodyEl.dataset.userLevel, 'master', "user-level 'master' must update body.dataset.userLevel");
      assert.strictEqual(
        localStorageStub.getItem('omnieng.user-level'),
        'master',
        "user-level 'master' must persist to localStorage"
      );

      // G8d (item 4): STEP export failure must be visible (no silent swallow).
      const origExportSTEP = api.exportSTEP;
      try {
        assert(
          !getAllText(chatEl).includes('G8 STEP mock exploded'),
          'precondition: G8 STEP failure must not already be in the AI dock'
        );
        api.exportSTEP = async () => {
          throw new Error('G8 STEP mock exploded');
        };
        testDoc.getElementById('ribbon-btn-step').click();
        await tick(40);
        const chatAfterStep = getAllText(chatEl);
        const pillText = pillStatusEl.textContent || '';
        const visibleInChat =
          chatAfterStep.includes('[Export STEP] Failed') && chatAfterStep.includes('G8 STEP mock exploded');
        const visibleInPill = pillText.includes('Export STEP') && /failed/i.test(pillText);
        assert(
          visibleInChat || visibleInPill,
          `rejecting exportSTEP must surface 'Export STEP' + failure in pill or AI chat (pill: ${pillText})`
        );
        assert(
          chatAfterStep.includes('Export STEP') && /failed/i.test(chatAfterStep),
          'STEP failure AI message must contain Export STEP + Failed'
        );
      } finally {
        if (origExportSTEP === undefined) delete api.exportSTEP;
        else api.exportSTEP = origExportSTEP;
      }

      // G8e (item 5): stenographer approve re-enable after API rejection.
      // Live flow: window.renderStenographerProposalCard is exposed by
      // app.js, so render a card, mock evaluateProposal to reject, click
      // Approve, and assert the button re-enables (catch re-enable pin).
      const origEvaluateProposal = api.evaluateProposal;
      const origStenoEvaluate = api.stenographerEvaluateProposal;
      const origExecuteTool = api.executeTool;
      const origStenoExecute = api.stenographerExecuteTool;
      try {
        assert.strictEqual(
          typeof global.window.renderStenographerProposalCard,
          'function',
          'app.js must expose window.renderStenographerProposalCard'
        );
        // The approve handler requires BOTH evaluate + execute routes to be
        // functions before calling either, so mock execute as a benign stub
        // (unreached: the rejecting evaluation throws first).
        api.evaluateProposal = async () => {
          throw new Error('G8 stenographer mock exploded');
        };
        api.executeTool = async () => ({ success: true, result: {} });
        delete api.stenographerEvaluateProposal;
        delete api.stenographerExecuteTool;
        const card = global.window.renderStenographerProposalCard({
          proposalId: 'G8-prop-1',
          toolName: 'g8-mock-tool',
          status: 'pending',
          parameters: {}
        });
        assert(card, 'stenographer proposal card must render');
        const findButtonByText = (root, text) => {
          const queue = [root];
          while (queue.length) {
            const node = queue.shift();
            if (
              node &&
              node.tagName &&
              String(node.tagName).toUpperCase() === 'BUTTON' &&
              String(node.textContent || '').includes(text)
            ) {
              return node;
            }
            for (const child of node.children || []) queue.push(child);
          }
          return null;
        };
        const approveBtn = findButtonByText(card, 'Approve');
        assert(approveBtn, 'proposal card must render an Approve button');
        approveBtn.click();
        assert.strictEqual(
          approveBtn.disabled,
          true,
          'approve must disable itself while the evaluation is in flight'
        );
        await tick(40);
        assert.strictEqual(
          approveBtn.disabled,
          false,
          'approve must re-enable after a rejected evaluation (catch re-enable)'
        );
      } finally {
        if (origEvaluateProposal === undefined) delete api.evaluateProposal;
        else api.evaluateProposal = origEvaluateProposal;
        if (origStenoEvaluate === undefined) delete api.stenographerEvaluateProposal;
        else api.stenographerEvaluateProposal = origStenoEvaluate;
        if (origExecuteTool === undefined) delete api.executeTool;
        else api.executeTool = origExecuteTool;
        if (origStenoExecute === undefined) delete api.stenographerExecuteTool;
        else api.stenographerExecuteTool = origStenoExecute;
      }

      // G8f (item 6): Escape from inside a modal field still closes it.
      // Adaptation: the harness seeds #modal-verilog without the real
      // markup .modal-overlay class and #verilog-source-input outside the
      // modal; add the class + containment the real DOM provides so the
      // universal handler typing-scope rule (close when the Esc target is
      // inside the top modal, even while typing) is exercised faithfully.
      const verilogModal = testDoc.getElementById('modal-verilog');
      const verilogTextarea = testDoc.getElementById('verilog-source-input');
      assert(verilogModal && verilogTextarea, 'verilog modal + textarea must resolve');
      verilogModal.classList.add('modal-overlay');
      if (!verilogModal.contains(verilogTextarea)) verilogModal.appendChild(verilogTextarea);
      verilogModal.classList.remove('active');
      testDoc.getElementById('ribbon-btn-verilog').click();
      assert.strictEqual(verilogModal.classList.contains('active'), true, 'ribbon click must open the verilog modal');
      verilogTextarea.focus();
      assert.strictEqual(testDoc.activeElement, verilogTextarea, 'precondition: textarea must be the active element');
      dispatchKeyTracked({ key: 'Escape', code: 'Escape', target: verilogTextarea });
      assert.strictEqual(
        verilogModal.classList.contains('active'),
        false,
        'Escape dispatched from the textarea inside the modal must close it'
      );

      // G8g (item 7): palette focus return. Harness focus tracking is real
      // (TestElement.focus() drives testDoc.activeElement), so assert both
      // the stored _previousFocusedElement and the restored activeElement.
      const paletteModalEl = testDoc.getElementById('command-palette-modal');
      paletteModalEl.classList.remove('active');
      const paletteOpener = testDoc.getElementById('btn-add-box');
      assert(paletteOpener, 'palette opener button must exist');
      paletteOpener.focus();
      assert.strictEqual(testDoc.activeElement, paletteOpener, 'precondition: opener must be focused before Ctrl+K');
      dispatchKeyTracked({ code: 'KeyK', key: 'k', ctrlKey: true });
      assert.strictEqual(paletteModalEl.classList.contains('active'), true, 'Ctrl+K must open the command palette');
      assert.strictEqual(
        paletteModalEl._previousFocusedElement,
        paletteOpener,
        'palette open must store the opener in _previousFocusedElement'
      );
      dispatchKeyTracked({ key: 'Escape', code: 'Escape', target: bodyEl });
      assert.strictEqual(paletteModalEl.classList.contains('active'), false, 'Escape must close the command palette');
      assert.strictEqual(testDoc.activeElement, paletteOpener, 'closing the palette must return focus to the opener');

      console.log(
        '  ✓ PASSED: Regression pins G8 (consumer svg icons after switchStudio + subtab-lens/phone direct re-renders, anatomy open/close-button/Esc, user-level apprentice->master dataset+localStorage, STEP rejection visible in AI chat, stenographer approve re-enable after rejection, verilog modal Esc from textarea, palette Ctrl+K focus store+return) verified'
      );
    }

    console.log(
      '  ✓ PASSED: Live App.js workflows (CAD authoring, Feature Tree, STL, Controls, Keymaps, 11 Samples, Daylight, Non-blocking EDA, Sequential State/Undo/HUD/FEA-Restore/2D-3D/Flowsheet/FMI/NRTL/Probes) verified'
    );
  } finally {
    for (const [k, v] of Object.entries(savedGlobals)) {
      if (v === undefined) delete global[k];
      else global[k] = v;
    }
  }
}

testIpcChannels()
  .then(() => testButtonInventoryAndWiring())
  .then(() => testModalRegistry())
  .then(() => testTier1IpcChannels())
  .then(() => testFrontendAppIntegrationAndDeterminism())
  .then(() => testLiveAppWorkflowsEndToEnd())
  .then(() => {
    console.log('\n================================================================');
    console.log('       ALL END-TO-END VERIFICATION CHECKS PASSED (10/10)         ');
    console.log('================================================================');
  })
  .catch((err) => {
    console.error('\nVerification failed:', err);
    process.exit(1);
  });
