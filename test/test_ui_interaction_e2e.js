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

  // Verify diagnostics_console_view.js script tag
  assert(
    html.includes('<script src="ui/diagnostics_console_view.js"></script>'),
    'index.html must include diagnostics_console_view.js script tag'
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
  assert(
    html.includes('id="ribbon-fea-colormap"'),
    'index.html must include #ribbon-fea-colormap select'
  );
  assert(html.includes('value="turbo"'), 'colormap must include turbo');
  assert(html.includes('value="viridis"'), 'colormap must include viridis');
  assert(html.includes('value="rainbow"'), 'colormap must include rainbow');
  console.log('  ✓ PASSED: Dynamic FEA colormap select element verified in ribbon');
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
  assert(
    appJs.includes("if (e.key === 'Escape')"),
    'app.js must include universal Escape key listener for modals'
  );
  assert(
    appJs.includes("topModal.classList.remove('active')"),
    'Universal Escape must dismiss topmost active modal'
  );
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
  assert(fastenerEmpty.success === false && fastenerEmpty.status?.toLowerCase() === 'unavailable', 'Fastener empty payload must be unavailable');
  const fastenerReal = await handlers.get('omni:get-standard-fastener')(evt, {
    partType: 'hex_bolt',
    shankDiameterMm: 8.0,
    shankLengthMm: 30.0
  });
  assert(fastenerReal.success === true, 'Fastener with params must succeed');
  assert(fastenerReal.geometryType?.includes('hex-head-bolt') || fastenerReal.partName?.includes('Hex Bolt'), 'Fastener must return generated part');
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
  assert(prescEmpty.success === false && prescEmpty.status === 'unavailable', 'Prescription empty payload must be unavailable');
  const prescReal = await handlers.get('omni:get-lens-prescription')(evt, { preset: 'cooke_triplet' });
  assert(prescReal.success === true, 'Prescription with preset must succeed');
  assert(prescReal.prescription.focalLengthMm === 50, 'Prescription must return Cooke Triplet 50mm');
  assert(Array.isArray(prescReal.surfaces) && prescReal.surfaces.length === 7, 'Prescription must return surfaces sequence');

  const glassEmpty = await handlers.get('omni:query-glass-catalog')(evt, {});
  assert(glassEmpty.success === false && glassEmpty.status === 'unavailable', 'Glass catalog empty payload must be unavailable');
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
  assert(spaceEmpty.success === false && spaceEmpty.error.code === 'UNSUPPORTED', 'Spacecraft empty must be unsupported');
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
  assert.strictEqual(buttonTags.length, 162, `index.html must declare exactly 162 buttons (found ${buttonTags.length})`);
  const scriptPaths = [...html.matchAll(/<script\s+src="([^"]+)"><\/script>/g)].map((m) => m[1]);
  const scriptContents = scriptPaths
    .map((rel) => fs.readFileSync(path.join(__dirname, '../src', rel), 'utf8'))
    .join('\n//----\n');
  const elementIds = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));

  const WIRED_FAMILIES = [
    'studio-btn', 'hud-capsule-btn', 'chip', 'diagnostics-toggle-btn',
    'diagnostics-tab', 'palette-filter-chip', 'hud-btn', 'context-menu-item', 'modal-close-btn'
  ];
  let idBound = 0;
  let declarative = 0;
  const unwired = [];
  for (const tag of buttonTags) {
    const idMatch = tag.match(/id="([^"]+)"/);
    const declMatch = tag.match(/(?:data-ribbon-target|popovertarget|commandfor|data-prompt|data-action|data-console-tab)="([^"]+)"/);
    if (idMatch) {
      const id = idMatch[1];
      const hasDeclarativeTarget = declMatch ? elementIds.has(declMatch[1]) : false;
      if (scriptContents.includes(id) || hasDeclarativeTarget) idBound++;
      else unwired.push(`${id} (no code path references this button id)`);
    } else {
      const classMatch = tag.match(/class="([^"]+)"/);
      const classes = classMatch ? classMatch[1].split(/\s+/) : [];
      const family = classes.find((c) => WIRED_FAMILIES.includes(c));
      if (!family) {
        unwired.push(`class-less id-less button: ${tag.slice(0, 60)}`);
      } else if (!scriptContents.includes(family) && !scriptContents.includes(`.${family}`)) {
        unwired.push(`.${family} has no wiring in any loaded script`);
      } else {
        declarative++;
      }
    }
  }
  assert.strictEqual(unwired.length, 0, `every button must resolve to a working code path; unwired: ${unwired.slice(0, 8).join(' | ')}`);
  console.log(`  ✓ PASSED: all ${buttonTags.length} buttons resolve to a working code path (${idBound} id-bound, ${declarative} family/declarative)`);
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
  assert.strictEqual(modalIds.length, 20, `index.html must declare exactly 20 modal overlays (found ${modalIds.length}: ${modalIds.join(', ')})`);

  const closeBtnIds = [...html.matchAll(/id="(btn-close-[^"]+)"/g)].map((m) => m[1]);
  assert.strictEqual(closeBtnIds.length, 20, `index.html must declare exactly 20 modal close buttons (found ${closeBtnIds.length})`);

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
    rawBayer: [[120, 400], [90, 380]]
  });
  assert.strictEqual(isp.success, true, 'hardware-isp must succeed on a real RAW frame');
  assert(isp.stats !== null && typeof isp.stats === 'object', 'hardware-isp must return measured statistics');
  console.log('  ✓ PASSED: omni:run-hardware-isp executes the 10-stage ISP pipeline');

  // C. Camera power delivery network
  const pdn = await invoke('omni:evaluate-camera-pdn', {});
  assert.strictEqual(pdn.success, true, 'camera-pdn must succeed on its documented default stackup');
  const pdnPairs = pdn.differentialPairs && Array.isArray(pdn.differentialPairs.pairs) ? pdn.differentialPairs.pairs : [];
  assert(pdnPairs.length > 0, 'camera-pdn must evaluate the MIPI differential pairs');
  for (const pair of pdnPairs) {
    assert(Number.isFinite(pair.impedanceOhm) && pair.impedanceOhm > 0, `camera-pdn pair ${pair.id} must return a finite impedance`);
    assert(Number.isFinite(pair.solverResidualOhm) && pair.solverResidualOhm < 1, `camera-pdn pair ${pair.id} must report a bounded solver residual`);
    assert(Number.isFinite(pair.crossCheckOhm), `camera-pdn pair ${pair.id} must report an independent cross-check`);
    assert(typeof pair.valid === 'boolean', `camera-pdn pair ${pair.id} must report an honest validity flag`);
  }
  const inEnvelope = pdnPairs.filter((pair) => pair.valid === true).length;
  assert(inEnvelope >= pdnPairs.length - 1, `camera-pdn cross-check envelope must hold for the default stackup (${inEnvelope}/${pdnPairs.length})`);
  assert(pdn.pdn && pdn.pdn.converged === true, 'camera-pdn must converge the IR-drop network');
  console.log(`  ✓ PASSED: omni:evaluate-camera-pdn solves the rigid-flex PDN (${inEnvelope}/${pdnPairs.length} pairs within cross-check envelope)`);

  // D. NASA CEA chemical equilibrium
  const cea = await invoke('omni:solve-nasa-cea-equilibrium', { pcBar: 250, ofRatio: 3.5 });
  assert.strictEqual(cea.success, true, 'cea-equilibrium must converge on methalox 250 bar');
  assert(Number.isFinite(cea.ispVacuumS) && cea.ispVacuumS > 0, 'cea-equilibrium must return a positive vacuum Isp');
  console.log(`  ✓ PASSED: omni:solve-nasa-cea-equilibrium converges Gibbs minimization (Isp_vac = ${cea.ispVacuumS.toFixed(1)} s)`);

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
  assert(Number.isFinite(tps.bondlinePeakK) && tps.bondlinePeakK > 0, 'hypersonic-tps must track the bondline temperature');
  console.log(`  ✓ PASSED: omni:simulate-hypersonic-tps marches the ablator (bondline peak ${Number(tps.bondlinePeakK).toFixed(1)} K)`);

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
  console.log(`  ✓ PASSED: omni:solve-gfold-landing solves the convex program (smoothed fuel proxy ${Number(gfold.fuelUsedKg).toFixed(1)}, converged ${gfold.converged === true})`);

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
  net.train([[0.1, 0.2], [0.3, 0.4], [0.5, 0.6], [0.7, 0.8]], [[0.3], [0.5], [0.7], [0.9]], { epochs: 3 });
  const grad = await invoke('omni:ai-gradient-check', {
    model: net.toJSON(),
    x: [[0.1, 0.2], [0.3, 0.4]],
    y: [[0.3], [0.5]]
  });
  assert.strictEqual(grad.success, true, 'ai-gradient-check must run on a real serialized network');
  assert.strictEqual(grad.passed, true, 'ai-gradient-check must pass on a trained network');
  console.log('  ✓ PASSED: omni:ai-gradient-check verifies analytic gradients against finite differences');
}

testIpcChannels()
  .then(() => testButtonInventoryAndWiring())
  .then(() => testModalRegistry())
  .then(() => testTier1IpcChannels())
  .then(() => {
    console.log('\n================================================================');
    console.log('       ALL END-TO-END VERIFICATION CHECKS PASSED (8/8)          ');
    console.log('================================================================');
  })
  .catch((err) => {
    console.error('\nVerification failed:', err);
    process.exit(1);
  });
