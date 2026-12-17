'use strict';

/**
 * End-to-End interactive CAD-to-CAE verification (Workstream 5):
 *
 *   real THREE.Raycaster solid-face pick (with face highlight + physics card)
 *     -> Fixed Support / Pressure Load boundary conditions stored per face
 *     -> structured TET4 mesh -> TET10 upgrade -> FEASolver linear solve
 *     -> deformed surface render x_def = x_orig + alpha*u
 *     -> continuous von Mises colormap (turbo / viridis)
 *
 * Every chain step is exercised through the public Viewport3D API in a
 * headless (test-mode) environment with the real three.js math and the real
 * core solver chain (MeshGenerator3D, upgradeTet4ToTet10, FEASolver).
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// --- Headless browser stubs (same pattern as test_anatomy_craft_parity) ------
global.window = global;
global.window.__OMNI_TEST_MODE__ = true;
global.window.addEventListener = () => {};
global.window.removeEventListener = () => {};

function makeElement(tagName) {
  return {
    tagName,
    children: [],
    parentElement: null,
    style: {},
    dataset: {},
    attributes: {},
    className: '',
    textContent: '',
    value: '',
    type: '',
    min: '',
    handlers: {},
    setAttribute(name, val) {
      this.attributes[name] = String(val);
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
    },
    appendChild(child) {
      if (child) child.parentElement = this;
      this.children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) this.children.splice(idx, 1);
      if (child && child.parentElement === this) child.parentElement = null;
      return child;
    },
    remove() {
      if (this.parentElement && typeof this.parentElement.removeChild === 'function') {
        this.parentElement.removeChild(this);
      }
    },
    replaceChildren(...children) {
      for (const existing of this.children) {
        if (existing && existing.parentElement === this) existing.parentElement = null;
      }
      this.children = children.slice();
      for (const child of this.children) {
        if (child) child.parentElement = this;
      }
    },
    addEventListener(type, handler) {
      (this.handlers[type] = this.handlers[type] || []).push(handler);
    },
    removeEventListener(type, handler) {
      if (!this.handlers[type]) return;
      this.handlers[type] = this.handlers[type].filter((h) => h !== handler);
    },
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 800, height: 500 };
    },
    click() {
      (this.handlers.click || []).forEach((handler) => handler({ preventDefault() {}, stopPropagation() {} }));
    },
    get allText() {
      return [this.textContent, ...this.children.map((c) => c.allText ?? c.textContent)].filter(Boolean).join(' ');
    }
  };
}

const physicsCardHostStub = makeElement('div');
physicsCardHostStub.id = 'physics-card-host';

const canvasHostStub = makeElement('div');
canvasHostStub.className = 'canvas-host';

const canvasStub = {
  tagName: 'CANVAS',
  clientWidth: 800,
  clientHeight: 500,
  style: {},
  dataset: {},
  offsetParent: {},
  width: 800,
  height: 500,
  handlers: {},
  addEventListener(type, handler) {
    (this.handlers[type] = this.handlers[type] || []).push(handler);
  },
  removeEventListener(type, handler) {
    if (!this.handlers[type]) return;
    this.handlers[type] = this.handlers[type].filter((h) => h !== handler);
  },
  clearListeners() {
    this.handlers = {};
  },
  dispatchEvent(type, ev = {}) {
    const evt = {
      type,
      clientX: 400,
      clientY: 250,
      button: 0,
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      preventDefault() {},
      stopPropagation() {},
      ...ev
    };
    (this.handlers[type] || []).forEach((handler) => handler(evt));
  },
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 800, height: 500 };
  },
  closest: (selector) => (selector === '.canvas-host' ? canvasHostStub : null),
  parentElement: canvasHostStub,
  getContext: () => null
};

global.document = {
  getElementById: (id) => {
    if (id === 'three-canvas') return canvasStub;
    if (id === 'physics-card-host') return physicsCardHostStub;
    return makeElement('div');
  },
  createElement: (tag) => makeElement(tag),
  addEventListener: () => {},
  removeEventListener: () => {},
  hidden: false,
  body: makeElement('body')
};

const threeCode = fs.readFileSync(path.join(__dirname, '../src/vendor/three.min.js'), 'utf8');
vm.runInThisContext(threeCode);
const THREE = global.THREE;

const { Viewport3D } = require('../src/ui/viewport3d');
const { extractDeformedSurfaceMesh, mapBoundaryConditionsToNodes } = require('../src/core/cae/interactive_cad_to_fea');
const { ElementHEX20 } = require('../src/core/cae/element_hex20');
const { FVMNavierStokes3D } = require('../src/core/cae/fvm_navier_stokes_3d');
const { ContactFEM3D } = require('../src/core/cae/contact_fem_3d');
const { runInteractiveCadFea } = require('../src/main/ipc/cae_ipc');

// Test material: synthetic linear-elastic steel in model units (mm, N, MPa).
const TEST_MATERIAL = { name: 'Synthetic structural steel (test input)', E: 200000, nu: 0.3, yieldStress: 350 };
const BRACKET = { x: 120, y: 12, z: 40 };

function makeViewport() {
  return new Viewport3D('three-canvas');
}

function aimCamera(vp, worldVec) {
  const dir = new THREE.Vector3().subVectors(worldVec, vp.target).normalize();
  vp.cameraAngle = { theta: Math.atan2(dir.x, dir.z), phi: Math.acos(THREE.MathUtils.clamp(dir.y, -1, 1)) };
  vp.updateCameraPosition();
  vp.camera.updateMatrixWorld(); // test mode: no render loop refreshes matrices
}

function projectToNdc(vp, worldVec) {
  const v = new THREE.Vector3(worldVec.x, worldVec.y, worldVec.z).project(vp.camera);
  return { x: v.x, y: v.y };
}

async function runInteractiveCaeE2e() {
  console.log('================================================================');
  console.log('   TESTING E2E INTERACTIVE CAE: PICK -> BC -> FEA -> COLORMAP    ');
  console.log('================================================================\n');

  // 1. Face pick with real raycasting -----------------------------------------
  console.log('[1] Real raycast solid-face pick, face highlight, physics card...');
  const vp = makeViewport();
  const loaded = vp.loadSolidGeometry(new THREE.BoxGeometry(BRACKET.x, BRACKET.y, BRACKET.z), 'Test bracket');
  assert.strictEqual(loaded.success, true);

  aimCamera(vp, new THREE.Vector3(-BRACKET.x / 2, 0, 0));
  const facePick1 = projectToNdc(vp, new THREE.Vector3(-BRACKET.x / 2, 0, 0));
  const pick = vp.pickSolidFaceAt(facePick1.x, facePick1.y);
  assert.strictEqual(pick.success, true, `The -X face center must pick its planar facet (got error: ${pick.error})`);
  assert.ok(
    Math.abs(pick.normalLocal[0] + 1) < 1e-9 && Math.abs(pick.normalLocal[1]) < 1e-9,
    `Face normal must be (-1, 0, 0), got ${pick.normalLocal}`
  );
  assert.ok(
    Math.abs(pick.area - BRACKET.y * BRACKET.z) < 1e-6,
    `Face area must be 480 model units^2, got ${pick.area}`
  );
  assert.strictEqual(pick.triangleCount, 2, 'A box face is 2 triangles');
  assert.strictEqual(pick.solidName, 'Test bracket');
  // FIP-31: the facet bbox must be the facet's OWN extent, not the whole
  // solid bbox (a whole-geometry bbox made BC node scoping over-broad).
  assert.deepStrictEqual(pick.bboxLocal.min, [-BRACKET.x / 2, -BRACKET.y / 2, -BRACKET.z / 2]);
  assert.deepStrictEqual(pick.bboxLocal.max, [-BRACKET.x / 2, BRACKET.y / 2, BRACKET.z / 2]);
  const fixedFaceId = pick.faceId;

  // The highlight overlay: a child of the picked mesh that never intercepts picks.
  assert.ok(
    vp._faceHighlight && vp._faceHighlight.parent === pick.mesh,
    'The highlight overlay must attach to the picked mesh'
  );
  assert.strictEqual(vp._faceHighlight.geometry.attributes.position.count, 6, 'Two highlight triangles');
  {
    const probeRaycaster = new THREE.Raycaster();
    probeRaycaster.setFromCamera(new THREE.Vector2(0, 0), vp.camera);
    const overlayHits = probeRaycaster.intersectObject(vp._faceHighlight);
    assert.strictEqual(overlayHits.length, 0, 'The highlight overlay must never intercept raycasts');
  }

  // The physics card is real DOM with the two supported BC actions.
  assert.strictEqual(vp.interactiveCae.physicsCard.faceId, fixedFaceId);
  const cardEl = vp.interactiveCae.physicsCard.element;
  const cardText = () => cardEl.allText ?? cardEl.textContent;
  assert.match(cardText(), /Physics Card - Test bracket/);
  assert.match(cardText(), /Fixed Support/);
  assert.match(cardText(), /Pressure Load/);
  assert.match(cardText(), /Run FEA \(TET10\)/);
  assert.match(cardText(), /No boundary conditions stored yet\./);

  const fixButton = cardEl.children.find(
    (c) => (c.className || '').includes('physics-card-fix') && c.tagName === 'button'
  );
  const pressureRow = cardEl.children.find((c) => (c.className || '').includes('physics-card-pressure-row'));
  assert.ok(fixButton && pressureRow, 'Physics card must expose both BC actions');
  const magnitudeInput = pressureRow.children.find((c) =>
    (c.className || '').includes('physics-card-pressure-magnitude')
  );
  const pressureButton = pressureRow.children.find(
    (c) => (c.className || '').includes('physics-card-pressure') && c.tagName === 'button'
  );
  assert.ok(magnitudeInput && pressureButton, 'The pressure row carries a magnitude input and the action button');

  // Assign the Fixed Support through the physics card button itself.
  fixButton.click();
  assert.strictEqual(vp.interactiveCae.boundaryConditions.length, 1);
  assert.strictEqual(vp.interactiveCae.boundaryConditions[0].kind, 'fixed_support');
  assert.ok(
    cardText().includes(`bc-1: Fixed Support on ${fixedFaceId}`),
    'The card BC list must show the stored Fixed Support'
  );
  console.log(
    `  ✓ Picked ${fixedFaceId} (normal ${pick.normalLocal.map((v) => v.toFixed(2)).join(', ')}), highlighted 2 triangles, physics card shows the stored Fixed Support`
  );

  // 2. Pressure Load on the opposite face --------------------------------------
  console.log('\n[2] Pressure Load boundary condition on the opposite face...');
  aimCamera(vp, new THREE.Vector3(BRACKET.x / 2, 0, 0));
  const facePick2 = projectToNdc(vp, new THREE.Vector3(BRACKET.x / 2, 0, 0));
  const pick2 = vp.pickSolidFaceAt(facePick2.x, facePick2.y);
  assert.strictEqual(pick2.success, true);
  assert.ok(
    Math.abs(pick2.normalLocal[0] - 1) < 1e-9,
    `Opposite face normal must be (+1, 0, 0), got ${pick2.normalLocal}`
  );
  const loadedFaceId = pick2.faceId;

  // The card is rebuilt for the newly picked face.
  const cardEl2 = vp.interactiveCae.physicsCard.element;
  assert.ok(cardEl2 && cardEl2 !== cardEl, 'Picking a face opens the physics card for that face');
  const pressureRow2 = cardEl2.children.find((c) => (c.className || '').includes('physics-card-pressure-row'));
  const magnitudeInput2 = pressureRow2.children.find((c) =>
    (c.className || '').includes('physics-card-pressure-magnitude')
  );
  const pressureButton2 = pressureRow2.children.find(
    (c) => (c.className || '').includes('physics-card-pressure') && c.tagName === 'button'
  );
  assert.ok(magnitudeInput2 && pressureButton2, 'The new card carries the pressure row');

  const PRESSURE_MAGNITUDE = 1.5; // N / model unit^2
  magnitudeInput2.value = String(PRESSURE_MAGNITUDE);
  pressureButton2.click();
  assert.strictEqual(vp.interactiveCae.boundaryConditions.length, 2);
  const storedPressure = vp.interactiveCae.boundaryConditions.find((bc) => bc.faceId === loadedFaceId);
  assert.strictEqual(storedPressure.kind, 'pressure_load');
  assert.strictEqual(storedPressure.magnitude, PRESSURE_MAGNITUDE);
  assert.ok(
    cardEl2.allText.includes(`bc-2: Pressure Load ${PRESSURE_MAGNITUDE}`),
    'The card BC list must show the stored Pressure Load'
  );

  // Re-assigning the same kind on the same face replaces it (idempotent UI).
  pressureButton2.click();
  assert.strictEqual(
    vp.interactiveCae.boundaryConditions.length,
    2,
    'Same-kind BC on the same face replaces instead of duplicating'
  );
  console.log(
    `  ✓ Stored Pressure Load ${PRESSURE_MAGNITUDE} (force/area) on ${loadedFaceId}; card lists 2 boundary conditions`
  );

  // 3. TET10 FEA solve ----------------------------------------------------------
  console.log('\n[3] TET10 mesh + linear-elastic solve through the core FEASolver...');
  const fea = await vp.solveInteractiveFEA({ divisions: [4, 2, 2], material: TEST_MATERIAL });
  assert.strictEqual(fea.success, true, `FEA solve must succeed (${fea.error ?? ''})`);
  assert.strictEqual(fea.dofCount, 3 * fea.nodeCount, 'DOF count must be 3x the TET10 node count');
  assert.strictEqual(
    fea.nodeCount,
    60,
    `Structured 4x2x2 TET10 upgrade yields 60 nodes (16 corners + 44 midside), got ${fea.nodeCount}`
  );
  assert.strictEqual(fea.cornerNodeCount, 16);
  assert.strictEqual(fea.midsideNodeCount, 44);
  assert.strictEqual(fea.elementCount, 15, '5 tetrahedra per grid cell (4x2x2 divisions give 3 cells)');
  assert.ok(fea.midsideNodeCount > 0, 'The mesh must be a genuine TET10 upgrade, not raw TET4');
  assert.strictEqual(fea.solverUsed, 'LinearSolver.solveGaussian', 'The solver choice must be reported');
  assert.ok(
    Number.isFinite(fea.equilibriumResidual) && fea.equilibriumResidual < 1e-4,
    `Equilibrium residual ${fea.equilibriumResidual} must be negligible`
  );
  assert.strictEqual(fea.material.name, TEST_MATERIAL.name);
  assert.strictEqual(fea.material.E, TEST_MATERIAL.E);
  assert.strictEqual(
    fea.fixedNodeIds.length,
    9,
    `All 9 face nodes must be clamped by Fixed Support, got ${fea.fixedNodeIds.length}`
  );
  assert.strictEqual(
    fea.loadedNodeIds.length,
    9,
    `All 9 pressure-face nodes must carry load, got ${fea.loadedNodeIds.length}`
  );

  // Force balance: total applied force = pressure magnitude * face area,
  // directed into the solid (along -normal).
  const faceArea = BRACKET.y * BRACKET.z;
  assert.ok(
    Math.abs(fea.totalAppliedForce[0] - -PRESSURE_MAGNITUDE * faceArea) < 1e-9,
    `Total x-force must be ${-PRESSURE_MAGNITUDE * faceArea} N, got ${fea.totalAppliedForce[0]}`
  );
  assert.ok(Math.abs(fea.totalAppliedForce[1]) < 1e-9 && Math.abs(fea.totalAppliedForce[2]) < 1e-9);

  // Physical cross-check: uniform axial stretch u = P*L/(E*A) in model units.
  const analyticDisplacement = (PRESSURE_MAGNITUDE * faceArea * BRACKET.x) / (TEST_MATERIAL.E * faceArea);
  assert.ok(
    fea.maxDisplacement > analyticDisplacement * 0.5 && fea.maxDisplacement < analyticDisplacement * 1.5,
    `Measured max displacement ${fea.maxDisplacement.toPrecision(4)} must track the analytic axial stretch ${analyticDisplacement.toPrecision(4)} within structured-mesh tolerance`
  );
  assert.ok(
    fea.maxStress > 0 && fea.maxStress < TEST_MATERIAL.yieldStress,
    'Peak stress must be positive and below yield for this load level'
  );
  console.log(
    `  ✓ Solved ${fea.dofCount} DOF (${fea.nodeCount} TET10 nodes, ${fea.elementCount} elements): max displacement ${fea.maxDisplacement.toPrecision(4)} (analytic ${analyticDisplacement.toPrecision(4)}), max von Mises ${fea.maxStress.toPrecision(4)}, residual ${fea.equilibriumResidual.toExponential(2)}`
  );

  // 4. Deformed render with continuous colormap ---------------------------------
  console.log('\n[4] Deformed mesh render (x-def = x-orig + alpha*u) with continuous von Mises colormap...');
  const renderTurbo = vp.applyDeformedResult(fea, { colormap: 'turbo' });
  assert.strictEqual(renderTurbo.success, true);
  assert.ok(renderTurbo.alpha > 0, 'The deformation scale alpha must be positive');
  assert.strictEqual(renderTurbo.colormap, 'turbo');
  assert.strictEqual(renderTurbo.vertexCount, 58);
  assert.strictEqual(renderTurbo.triangleCount, 112);
  assert.ok(
    renderTurbo.stressRange.max > renderTurbo.stressRange.min,
    'The stress range must be non-degenerate for a continuous colormap'
  );

  // x-def = x-orig + alpha*u per component over every rendered surface vertex.
  // Tolerance reflects Float32 storage in the vertex buffer.
  {
    assert.ok(vp.currentMesh && vp.currentMesh.parent === vp.scene, 'The deformed group must be mounted in the scene');
    const meshPositions = vp.currentMesh.children.find((c) => c.isMesh && c.geometry.attributes.position).geometry
      .attributes.position;
    assert.strictEqual(meshPositions.count, renderTurbo.vertexCount);
    for (let i = 0; i < renderTurbo.vertexNodeIds.length; i++) {
      const nodeId = renderTurbo.vertexNodeIds[i];
      for (let d = 0; d < 3; d++) {
        const orig = fea.nodes[3 * nodeId + d];
        const offset = renderTurbo.alpha * fea.u[3 * nodeId + d];
        const expect = orig + offset;
        const tolerance = 1e-6 * (Math.abs(orig) + Math.abs(offset)) + 1e-5; // Float32 epsilon at these magnitudes
        assert.ok(
          Math.abs(meshPositions.array[3 * i + d] - expect) < tolerance,
          `Surface vertex ${i} component ${d}: rendered ${meshPositions.array[3 * i + d]} vs x-orig + alpha*u = ${expect}`
        );
      }
    }
  }

  // The deformed mesh carries the color attribute; edges accompany it.
  const turboMesh = vp.currentMesh.children.find((c) => c.isMesh && c.geometry.attributes.color);
  assert.ok(turboMesh, 'The deformed surface must carry a vertex color attribute');
  assert.strictEqual(turboMesh.geometry.attributes.color.count, renderTurbo.vertexCount);
  assert.ok(
    vp.currentMesh.children.some((c) => c.isLineSegments),
    'A feature-edge overlay must accompany the deformed surface'
  );

  // Continuity: many distinct vertex colors (no banding).
  const turboColors = turboMesh.geometry.attributes.color.array;
  const seenColors = new Set();
  for (let i = 0; i < turboColors.length; i += 3) {
    seenColors.add(`${turboColors[i].toFixed(4)},${turboColors[i + 1].toFixed(4)},${turboColors[i + 2].toFixed(4)}`);
  }
  assert.ok(
    seenColors.size > 8,
    `A continuous colormap must produce many distinct vertex colors, got ${seenColors.size}`
  );

  // Turbo vs viridis: both supported and producing different mappings.
  const renderViridis = vp.applyDeformedResult(fea, { colormap: 'viridis' });
  assert.strictEqual(renderViridis.success, true);
  assert.strictEqual(renderViridis.colormap, 'viridis');
  const viridisMesh = vp.currentMesh.children.find((c) => c.isMesh && c.geometry.attributes.color);
  let colorDelta = 0;
  for (let i = 0; i < turboColors.length; i++) {
    colorDelta = Math.max(colorDelta, Math.abs(viridisMesh.geometry.attributes.color.array[i] - turboColors[i]));
  }
  assert.ok(colorDelta > 0.01, 'Turbo and viridis must map the same field to different colors');
  console.log(
    `  ✓ Deformed surface: ${renderTurbo.vertexCount} vertices / ${renderTurbo.triangleCount} triangles, alpha ${renderTurbo.alpha.toPrecision(4)}, x-def identity exact; turbo & viridis both render (max channel delta ${colorDelta.toFixed(3)})`
  );

  // Renderer-side positions must agree exactly with the core bridge extraction
  // (both Float32-stored; compared at Float32 precision).
  const coreExtraction = extractDeformedSurfaceMesh(fea, { alpha: renderTurbo.alpha });
  assert.strictEqual(coreExtraction.success, true);
  assert.strictEqual(coreExtraction.triangleCount, renderTurbo.triangleCount);
  let maxPosDelta = 0;
  const viridisPositions = viridisMesh.geometry.attributes.position.array;
  for (let i = 0; i < coreExtraction.positions.length; i++) {
    maxPosDelta = Math.max(maxPosDelta, Math.abs(coreExtraction.positions[i] - viridisPositions[i]));
  }
  assert.ok(
    maxPosDelta < 1e-5,
    `Viewport render positions must match the core bridge extraction (max delta ${maxPosDelta})`
  );

  // 5. Summary + main-process route parity --------------------------------------
  console.log('\n[5] Summary state + main-process route parity...');
  const summary = vp.getInteractiveCaeSummary();
  assert.strictEqual(summary.lastFea.dofCount, fea.dofCount);
  assert.strictEqual(summary.boundaryConditions.length, 2);
  assert.strictEqual(summary.lastDeformedRender.vertexCount, renderTurbo.vertexCount);
  assert.strictEqual(summary.lastDeformedRender.colormap, 'viridis');

  // The main-process route body (omni:interactive-tet10-fea) must reproduce the
  // same solve for a spec equivalent to the one the viewport builds.
  const routeResult = runInteractiveCadFea({
    bounds: fea.bounds,
    divisions: fea.divisions,
    material: TEST_MATERIAL,
    boundaryConditions: [
      {
        kind: 'fixed_support',
        faceId: fixedFaceId,
        planeNormal: [-1, 0, 0],
        planeOffset: -fea.bounds.min[0],
        bbox: {
          min: [fea.bounds.min[0], fea.bounds.min[1], fea.bounds.min[2]],
          max: [fea.bounds.min[0], fea.bounds.max[1], fea.bounds.max[2]]
        },
        faceArea
      },
      {
        kind: 'pressure_load',
        faceId: loadedFaceId,
        planeNormal: [1, 0, 0],
        planeOffset: fea.bounds.max[0],
        bbox: {
          min: [fea.bounds.max[0], fea.bounds.min[1], fea.bounds.min[2]],
          max: [fea.bounds.max[0], fea.bounds.max[1], fea.bounds.max[2]]
        },
        faceArea,
        magnitude: PRESSURE_MAGNITUDE
      }
    ]
  });
  assert.strictEqual(routeResult.success, true, `Route solve must succeed (${routeResult.error ?? ''})`);
  assert.strictEqual(routeResult.dofCount, fea.dofCount);
  assert.ok(
    Math.abs(routeResult.maxDisplacement - fea.maxDisplacement) < 1e-12,
    'Route solve must reproduce the viewport solve'
  );
  assert.ok(Math.abs(routeResult.maxStress - fea.maxStress) < 1e-12);
  console.log('  ✓ Viewport solve, core bridge, and main-process route agree exactly');

  // 6. Honest failure paths -------------------------------------------------------
  console.log('\n[6] Failure paths fail closed with readable reasons...');
  const vp2 = makeViewport();
  vp2.loadSolidGeometry(new THREE.BoxGeometry(20, 4, 10), 'Unconstrained block');
  aimCamera(vp2, new THREE.Vector3(-10, 0, 0));
  const facePickUncon = projectToNdc(vp2, new THREE.Vector3(-10, 0, 0));
  const pickUncon = vp2.pickSolidFaceAt(facePickUncon.x, facePickUncon.y);
  assert.strictEqual(pickUncon.success, true);
  const unconstrainedSolve = await vp2.solveInteractiveFEA({ divisions: [3, 2, 2], material: TEST_MATERIAL });
  assert.strictEqual(unconstrainedSolve.success, false);
  assert.strictEqual(unconstrainedSolve.error, 'no-fixed-support', 'Solving without any Fixed Support must be refused');
  console.log('  ✓ Solve without Fixed Support refused: no-fixed-support');

  const unknownFace = vp2.assignBoundaryCondition({ faceId: 'F999', type: 'Fixed Support' });
  assert.strictEqual(unknownFace.success, false);
  assert.match(unknownFace.error, /Unknown face id/);
  const badPressure = vp2.assignBoundaryCondition({ faceId: pickUncon.faceId, type: 'Pressure Load', magnitude: -5 });
  assert.strictEqual(badPressure.success, false);
  assert.match(badPressure.error, /positive magnitude/);
  const noMagnitude = vp2.assignBoundaryCondition({ faceId: pickUncon.faceId, type: 'Pressure Load' });
  assert.strictEqual(noMagnitude.success, false);
  const unknownType = vp2.assignBoundaryCondition({ faceId: pickUncon.faceId, type: 'Initial Velocity' });
  assert.strictEqual(unknownType.success, false);
  assert.match(unknownType.error, /Unsupported boundary condition type/);
  console.log('  ✓ Unknown faces, non-positive pressures, missing magnitudes, and unsupported BC types are rejected');

  // FIP-31: invalid pressure magnitude entered in the physics card must NOT
  // be coerced to a default (e.g. 1.0); the card surfaces the error and
  // stores nothing.
  {
    const cardEl2 = vp2.interactiveCae.physicsCard.element;
    const pressureRow2 = cardEl2.children.find((c) => (c.className || '').includes('physics-card-pressure-row'));
    const magnitudeInput2 = pressureRow2.children.find((c) =>
      (c.className || '').includes('physics-card-pressure-magnitude')
    );
    const pressureButton2 = pressureRow2.children.find(
      (c) => (c.className || '').includes('physics-card-pressure') && c.tagName === 'button'
    );
    const bcCountBefore = vp2.interactiveCae.boundaryConditions.length;
    for (const bad of ['abc', '0', '-3', '']) {
      magnitudeInput2.value = bad;
      pressureButton2.click();
      assert.strictEqual(
        vp2.interactiveCae.boundaryConditions.length,
        bcCountBefore,
        `Invalid DOM pressure magnitude '${bad}' must store no BC (no coercion to 1.0)`
      );
      assert.match(vp2.physicsCardStatusLine.textContent, /positive magnitude/);
    }
    console.log('  ✓ Invalid DOM pressure magnitudes rejected on the card (no silent coercion)');
  }

  // FIP-31: an out-of-range raycast triangle index must fail closed, never
  // silently map to face 0.
  {
    const mesh2 = vp2.currentMesh.children.find((c) => c.isMesh);
    const origIntersect = vp2.raycaster.intersectObjects;
    vp2.raycaster.intersectObjects = () => [{ object: mesh2, face: { a: 0, b: 1, c: 2 }, faceIndex: 9999 }];
    const oor = vp2.pickSolidFaceAt(0, 0);
    assert.strictEqual(oor.success, false);
    assert.strictEqual(oor.error, 'face-not-indexed');
    vp2.raycaster.intersectObjects = () => [{ object: mesh2, face: { a: 99999, b: 0, c: 0 }, faceIndex: undefined }];
    const oor2 = vp2.pickSolidFaceAt(0, 0);
    assert.strictEqual(oor2.success, false);
    assert.strictEqual(oor2.error, 'face-not-indexed');
    vp2.raycaster.intersectObjects = origIntersect;
    console.log('  ✓ Out-of-range raycast triangle indices fail closed (face-not-indexed, not face 0)');
  }

  // Off-body pressure face: the mesh has no nodes there -> explicit failure.
  vp2.clearBoundaryConditions();
  vp2.assignBoundaryCondition({ faceId: pickUncon.faceId, type: 'Fixed Support' });
  const offBody = runInteractiveCadFea({
    bounds: { min: [-10, -2, -5], max: [10, 2, 5] },
    divisions: [3, 2, 2],
    material: TEST_MATERIAL,
    boundaryConditions: [
      {
        kind: 'fixed_support',
        faceId: 'far',
        planeNormal: [-1, 0, 0],
        planeOffset: 10,
        bbox: { min: [-10, -2, -5], max: [-10, 2, 5] },
        faceArea: 20
      },
      {
        kind: 'pressure_load',
        faceId: 'sky',
        planeNormal: [0, 1, 0],
        planeOffset: 2,
        bbox: { min: [-10, 1000, -5], max: [10, 1000, 5] },
        faceArea: 20,
        magnitude: 1
      }
    ]
  });
  assert.strictEqual(offBody.success, false);
  assert.match(offBody.error, /has no mesh nodes on it/);
  console.log('  ✓ A pressure face off the mesh body fails closed (no silent no-op loads)');

  // Division caps keep the interactive solve fast and bounded.
  const tooFine = runInteractiveCadFea({
    bounds: { min: [-10, -2, -5], max: [10, 2, 5] },
    divisions: [9, 9, 9],
    material: TEST_MATERIAL,
    boundaryConditions: [
      {
        kind: 'fixed_support',
        faceId: 'f',
        planeNormal: [-1, 0, 0],
        planeOffset: 10,
        bbox: { min: [-10, -2, -5], max: [-10, 2, 5] },
        faceArea: 20
      }
    ]
  });
  assert.strictEqual(tooFine.success, false);
  assert.match(tooFine.error, /divisions must be three integers in \[2, 8\]/);
  console.log('  ✓ Grid division caps enforced');

  // 7. Canvas UI click wiring, Shift+Click, highlight state transitions & close button ----
  console.log('\n[7] Canvas click wiring, Shift+Click, highlight colors & card dismissal...');
  const findByClass = (root, cls) => {
    if (!root) return null;
    if (String(root.className || '').split(/\s+/).includes(cls)) return root;
    for (const child of root.children || []) {
      const found = findByClass(child, cls);
      if (found) return found;
    }
    return null;
  };
  const ndcToClient = (ndc) => {
    const rect = canvasStub.getBoundingClientRect();
    return {
      clientX: rect.left + ((ndc.x + 1) * 0.5) * rect.width,
      clientY: rect.top + ((1 - ndc.y) * 0.5) * rect.height
    };
  };

  canvasStub.clearListeners();
  physicsCardHostStub.replaceChildren();
  const vpUi = makeViewport();
  const uiSolid = vpUi.loadSolidGeometry(new THREE.BoxGeometry(BRACKET.x, BRACKET.y, BRACKET.z), 'Bracket UI');
  assert.strictEqual(uiSolid.success, true);

  vpUi.setInteractiveFacePickMode(true);
  assert.strictEqual(vpUi.interactiveFacePickMode, true);
  assert.strictEqual(canvasStub.style.cursor, 'crosshair');

  aimCamera(vpUi, new THREE.Vector3(-BRACKET.x / 2, 0, 0));
  const pt1 = ndcToClient(projectToNdc(vpUi, new THREE.Vector3(-BRACKET.x / 2, 0, 0)));
  canvasStub.dispatchEvent('mousedown', { clientX: pt1.clientX, clientY: pt1.clientY, button: 0 });
  canvasStub.dispatchEvent('mouseup', { clientX: pt1.clientX, clientY: pt1.clientY, button: 0 });
  canvasStub.dispatchEvent('click', { clientX: pt1.clientX, clientY: pt1.clientY, button: 0 });

  assert.ok(vpUi.interactiveCae.physicsCard, 'Pick-mode canvas click must open physics card');
  assert.strictEqual(physicsCardHostStub.children.length, 1, 'Physics card host must mount 1 card');
  assert.strictEqual(
    vpUi._faceHighlight.material.color.getHex(),
    0xf59e0b,
    'Picked face must highlight in amber (0xf59e0b) before BC assignment'
  );
  const uiCard1 = vpUi.interactiveCae.physicsCard.element;
  assert.ok(findByClass(uiCard1, 'physics-card-close'), 'Physics card must include close button');

  const fixBtnUi = findByClass(uiCard1, 'physics-card-fix');
  assert.ok(fixBtnUi, 'Card 1 must expose Fixed Support button');
  fixBtnUi.click();
  assert.strictEqual(
    vpUi._faceHighlight.material.color.getHex(),
    0x22c55e,
    'Assigning Fixed Support must transition highlight color to emerald (0x22c55e)'
  );

  // Turn off pick mode and test Shift+Click on +X face
  vpUi.setInteractiveFacePickMode(false);
  assert.strictEqual(canvasStub.style.cursor, '');
  aimCamera(vpUi, new THREE.Vector3(BRACKET.x / 2, 0, 0));
  const pt2 = ndcToClient(projectToNdc(vpUi, new THREE.Vector3(BRACKET.x / 2, 0, 0)));
  canvasStub.dispatchEvent('mousedown', { clientX: pt2.clientX, clientY: pt2.clientY, button: 0, shiftKey: true });
  canvasStub.dispatchEvent('mouseup', { clientX: pt2.clientX, clientY: pt2.clientY, button: 0, shiftKey: true });
  canvasStub.dispatchEvent('click', { clientX: pt2.clientX, clientY: pt2.clientY, button: 0, shiftKey: true });

  const uiCard2 = vpUi.interactiveCae.physicsCard.element;
  assert.ok(uiCard2 && uiCard2 !== uiCard1, 'Shift+Click must open a fresh card for the new face');
  assert.strictEqual(physicsCardHostStub.children.length, 1, 'Card host must not stack multiple cards');
  assert.strictEqual(vpUi._faceHighlight.material.color.getHex(), 0xf59e0b, 'Newly picked face starts amber');

  const pressureInputUi = findByClass(uiCard2, 'physics-card-pressure-magnitude');
  const pressureBtnUi = findByClass(uiCard2, 'physics-card-pressure');
  pressureInputUi.value = '2.0';
  pressureBtnUi.click();
  assert.strictEqual(vpUi.interactiveCae.boundaryConditions.length, 2);
  assert.strictEqual(
    vpUi._faceHighlight.material.color.getHex(),
    0x22c55e,
    'Assigning Pressure Load must transition highlight color to emerald (0x22c55e)'
  );

  const feaUi = await vpUi.solveInteractiveFEA({ divisions: [4, 2, 2], material: TEST_MATERIAL });
  assert.strictEqual(feaUi.success, true);
  assert.ok(vpUi.interactiveCae.physicsCard, 'applyDeformedResult must preserve active physics card');
  assert.strictEqual(physicsCardHostStub.children.length, 1, 'Active card stays mounted after FEA deformation');

  const closeBtnUi = findByClass(vpUi.interactiveCae.physicsCard.element, 'physics-card-close');
  assert.ok(closeBtnUi, 'Close button must remain reachable after FEA solve');
  closeBtnUi.click();
  assert.strictEqual(vpUi.interactiveCae.physicsCard, null, 'Close button must dismiss physicsCard state');
  assert.strictEqual(physicsCardHostStub.children.length, 0, 'Close button must remove card from DOM host');
  assert.strictEqual(vpUi._faceHighlight, null, 'Close button must clear active face highlight');
  console.log('  ✓ Pick mode click, Shift+Click, amber/emerald highlight states, FEA retention & close dismissal verified');

  // 8. FIP-31 core pins: HEX20 fail-closed, nodeCountOnFace integer guard,
  //    FVM zero-velocity floor, contact pair-set cache invalidation,
  //    pressure-BC winding orientation (flip + degenerate warn) -------------
  console.log('\n[8] FIP-31 core pins (HEX20, nodeCountOnFace, FVM floor, contact cache, winding)...');

  // HEX20: inverted (mirrored-x) and flat elements must throw on detJ<=0 in
  // both stiffness assembly and stress recovery - never silently skip a
  // Gauss point or fall back to a finite-looking stress.
  {
    const hexIds = Array.from({ length: 20 }, (_, i) => i);
    const goodNodes = ElementHEX20.NATURAL_COORDS.map(([x, y, z]) => ({ x, y, z }));
    const goodHex = new ElementHEX20(0, hexIds, goodNodes, 200e9, 0.3);
    assert.ok(goodHex.computeStiffnessMatrix()[0] > 0, 'Valid HEX20 stiffness must assemble');
    assert.ok(Number.isFinite(goodHex.computeStress(new Float64Array(60).fill(1e-5)).vonMises));
    const invertedNodes = ElementHEX20.NATURAL_COORDS.map(([x, y, z]) => ({ x: -x, y, z }));
    const invertedHex = new ElementHEX20(1, hexIds, invertedNodes, 200e9, 0.3);
    assert.throws(() => invertedHex.computeStiffnessMatrix(), /inverted Jacobian/i);
    assert.throws(() => invertedHex.computeStress(new Float64Array(60)), /inverted Jacobian/i);
    const flatHex = new ElementHEX20(2, hexIds, Array.from({ length: 20 }, () => ({ x: 0, y: 0, z: 0 })), 200e9, 0.3);
    assert.throws(() => flatHex.computeStiffnessMatrix(), /inverted Jacobian/i);
    assert.throws(() => flatHex.computeStress(new Float64Array(60)), /inverted Jacobian/i);
    const nanNodes = ElementHEX20.NATURAL_COORDS.map(([x, y, z]) => ({ x, y, z }));
    nanNodes[0] = { x: NaN, y: -1, z: -1 };
    const nanHex = new ElementHEX20(3, hexIds, nanNodes, 200e9, 0.3);
    assert.throws(() => nanHex.computeStiffnessMatrix(), /inverted Jacobian/i);
    console.log('  ✓ HEX20 inverted/flat/NaN Jacobians throw (stiffness + stress)');
  }

  // nodeCountOnFace: load splitting divides by it; fractional/zero/missing
  // counts must throw instead of mis-splitting the load vector.
  {
    const bcFor = (count) => ({
      kind: 'pressure_load', planeNormal: [1, 0, 0], planeOffset: 0,
      bbox: { min: [-1, -1, -1], max: [1, 1, 1] }, magnitudePa: 10, faceArea: 2, nodeCountOnFace: count
    });
    for (const bad of [undefined, 0, -1, 2.5, NaN]) {
      assert.throws(
        () => mapBoundaryConditionsToNodes([0, 0, 0], [bcFor(bad)], 1e-9),
        /positive integer/,
        `nodeCountOnFace=${String(bad)} must throw`
      );
    }
    const okMap = mapBoundaryConditionsToNodes([0, 0, 0], [bcFor(2)], 1e-9);
    assert.strictEqual(okMap.forceByNode.get(0)[0], -10, 'Integer count 2 splits magnitude*area equally');
    console.log('  ✓ nodeCountOnFace fractional/zero/missing counts throw; integer count splits load');
  }

  // FVM convective CFL: an exactly-zero-velocity cell gets the 1e-6 wave-speed
  // floor (finite dt), while a NaN velocity still throws.
  {
    const makeFvm = (u, v, w) => {
      const s = new FVMNavierStokes3D({ cflBasis: 'convective' });
      s._fillDiffusionRates = () => {};
      s.cells = [{ id: 0, u, v, w, p: 101325, rho: 1.225, volume: 1, _minEdge: 0.1 }];
      s._ltsDtArr = null;
      s._diffusionRates = null;
      return s;
    };
    const dt0 = makeFvm(0, 0, 0)._computeLocalTimeSteps()[0];
    assert.ok(Number.isFinite(dt0) && dt0 > 0, `Zero-velocity convective cell must floor, got dt=${dt0}`);
    assert.throws(() => makeFvm(NaN, 0, 0)._computeLocalTimeSteps(), /invalid cell state/);
    console.log('  ✓ FVM convective zero-velocity cells floored (finite dt); NaN velocity still throws');
  }

  // Contact Schur compliance cache: replacing a pair at constant size must
  // invalidate cached vDiff rows (keyed on pair-set contents). A reused
  // solver after direct pair replacement must reproduce a fresh solver.
  {
    const buildBlock = () => {
      const N = 5;
      const s = new ContactFEM3D({ E: 200e9, nu: 0.3, penalty: 1e9, maxAugmentedIterations: 40 });
      const nid = (i, j, k) => (k * N + j) * N + i;
      for (let k = 0; k < N; k++) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) s.addNode(i, j, k);
      for (let k = 0; k < N - 1; k++) for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
        s.addHex([
          nid(i, j, k), nid(i + 1, j, k), nid(i + 1, j + 1, k), nid(i, j + 1, k),
          nid(i, j, k + 1), nid(i + 1, j, k + 1), nid(i + 1, j + 1, k + 1), nid(i, j + 1, k + 1)
        ]);
      }
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) s.fixNode(nid(i, j, 0), true, true, true);
      for (let k = 0; k < N; k++) for (let i = 0; i < N; i++) s.fixNode(nid(i, 0, k), false, true, false);
      for (let k = 0; k < N; k++) for (let j = 0; j < N; j++) s.fixNode(nid(0, j, k), true, false, false);
      s.applyNodalLoad(nid(2, 2, 4), 0, 0, -1e7);
      return { s, nid };
    };
    const pairAt = (nid, i, j) => ({ slave: nid(i, j, 2), master: nid(i, j, 3), area: 1, normalAxis: 2 }); // penetrating gap=-1
    const reused = buildBlock();
    reused.s.addContactPair(pairAt(reused.nid, 2, 2));
    reused.s.addContactPair(pairAt(reused.nid, 4, 4));
    reused.s.solve();
    reused.s._pairs[1] = pairAt(reused.nid, 0, 4); // constant-size replacement, no version bump
    const reusedResult = reused.s.solve();
    const fresh = buildBlock();
    fresh.s.addContactPair(pairAt(fresh.nid, 2, 2));
    fresh.s.addContactPair(pairAt(fresh.nid, 0, 4));
    const freshResult = fresh.s.solve();
    assert.ok(reusedResult.activeContactPairs > 0 && freshResult.activeContactPairs > 0, 'Probe pairs must be active');
    assert.ok(
      Math.abs(reusedResult.totalContactForceN - freshResult.totalContactForceN) <=
        1e-9 * Math.abs(freshResult.totalContactForceN),
      `Constant-size pair replacement must invalidate compliance cache (reused ${reusedResult.totalContactForceN} vs fresh ${freshResult.totalContactForceN})`
    );
    console.log('  ✓ Contact compliance cache invalidated on constant-size pair replacement');
  }

  // Pressure-BC winding (suspect #5): inward-wound geometry must store an
  // outward normal (with planeOffset flipped consistently); a degenerate
  // orientation reference must warn instead of silently keeping the winding.
  {
    const geo = new THREE.BoxGeometry(BRACKET.x, BRACKET.y, BRACKET.z);
    const idxArr = geo.index.array;
    for (let i = 0; i < idxArr.length; i += 3) { const t = idxArr[i + 1]; idxArr[i + 1] = idxArr[i + 2]; idxArr[i + 2] = t; }
    geo.index.needsUpdate = true;
    const vpInv = makeViewport();
    vpInv.loadSolidGeometry(geo, 'Inverted bracket');
    const invMesh = vpInv.currentMesh.children.find((c) => c.isMesh);
    if (invMesh?.material) invMesh.material.side = THREE.DoubleSide;
    aimCamera(vpInv, new THREE.Vector3(-BRACKET.x / 2, 0, 0));
    const invPickNdc = projectToNdc(vpInv, new THREE.Vector3(-BRACKET.x / 2, 0, 0));
    const invPick = vpInv.pickSolidFaceAt(invPickNdc.x, invPickNdc.y);
    assert.strictEqual(invPick.success, true);
    assert.ok(invPick.normalLocal[0] > 0, `Inverted winding facet normal must point inward (+x), got ${invPick.normalLocal}`);
    const invAssign = vpInv.assignBoundaryCondition({ faceId: invPick.faceId, type: 'Pressure Load', magnitude: 1.5 });
    assert.strictEqual(invAssign.success, true);
    assert.deepStrictEqual(
      invAssign.boundaryCondition.planeNormal.map((v) => v + 0),
      [-1, 0, 0],
      'Stored normal must be flipped outward'
    );
    assert.strictEqual(invAssign.boundaryCondition.planeOffset, BRACKET.x / 2, 'planeOffset flips with the normal (n.p = 60)');
    console.log('  ✓ Inward-wound facet pressure BC flipped to outward normal with consistent offset');

    // Degenerate orientation reference: facet centroid offset purely +Y from
    // the bbox center while the normal is +X (dot = 0) -> warn, keep winding.
    const vpDeg = makeViewport();
    const degStats = [];
    vpDeg.setViewportStats = (m) => degStats.push(String(m));
    vpDeg._interactiveState();
    vpDeg.interactiveCae.faceTable = {
      faces: [{
        id: 'F0', normal: [1, 0, 0], planeOffset: 0, centroid: [0, BRACKET.y / 2, 0], triIndices: [0], area: 10,
        bbox: { min: [-BRACKET.x / 2, -BRACKET.y / 2, -BRACKET.z / 2], max: [BRACKET.x / 2, BRACKET.y / 2, BRACKET.z / 2] }
      }],
      mesh: { geometry: new THREE.BoxGeometry(BRACKET.x, BRACKET.y, BRACKET.z) }
    };
    const degAssign = vpDeg.assignBoundaryCondition({ faceId: 'F0', type: 'Pressure Load', magnitude: 1 });
    assert.strictEqual(degAssign.success, true);
    assert.deepStrictEqual(degAssign.boundaryCondition.planeNormal, [1, 0, 0], 'Degenerate reference keeps winding normal');
    assert.ok(degStats.some((m) => /orientation not determinable \(degenerate reference\)/.test(m)),
      `Degenerate orientation must warn, got: ${degStats.join(' | ')}`);
    console.log('  ✓ Degenerate outward-reference warns instead of silently trusting winding');
  }

  console.log('\n================================================================');
  console.log('      ALL E2E INTERACTIVE CAE TESTS PASSED (8/8)                ');
  console.log('================================================================');
  console.log(
    `\nMeasured values: DOF count ${fea.dofCount} (${fea.nodeCount} TET10 nodes, ${fea.elementCount} elements) | equilibrium residual ${fea.equilibriumResidual.toExponential(2)} | max displacement ${fea.maxDisplacement.toPrecision(4)} (analytic ${analyticDisplacement.toPrecision(4)}) | max von Mises ${fea.maxStress.toPrecision(4)} | solver ${fea.solverUsed}\n`
  );
}

runInteractiveCaeE2e().then(
  () => {
    process.exitCode = 0;
  },
  (error) => {
    console.error(error);
    process.exitCode = 1;
  }
);
