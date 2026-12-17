'use strict';

/**
 * OmniEng branch-gap coverage suite (batch 33 — Core Engine & IPC).
 *
 * Targets uncovered V8 branch-target blocks inside already-called functions
 * across 23 Core Engine & IPC production files:
 *   - CAE: fvm_navier_stokes_3d, interactive_cad_to_fea, delaunay_constrained_2d, contact_fem_3d
 *   - IPC: controls_ipc, system_ipc, cad_ipc, eda_ipc, optics_ipc
 *   - CAD: opencascade_kernel, step_translator
 *   - Storage & Main: omni_archive, stenographer_supervisor
 *   - Robotics & Controls: robotics_engine_adapter, serial_manipulator_kinematics,
 *     collision_checks, controls_engine_adapter
 *   - Aerospace, EDA & Math: nasa_rocket_propulsion, aerospace_engine_adapter,
 *     camera_board_pdn_routing, liberty_sta_signoff, eda_engine_adapter, worker_pool
 *
 * No production source is modified.
 */

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const Module = require('module');
const os = require('os');
const path = require('path');
const { PassThrough } = require('stream');
const { pathToFileURL } = require('url');

const REPO_ROOT = path.resolve(__dirname, '..');

// Core Contracts & Adapters
const { JobRequest } = require('../src/core/contracts/JobRequest');
const { ToolProposal, ProposalStatus } = require('../src/core/contracts/ToolProposal');
const { ToolDefinition, ToolApprovalClass } = require('../src/core/contracts/ToolDefinition');
const { EngineRegistry } = require('../src/core/contracts/engine_registry');
const { OmniError, OmniErrorCode } = require('../src/core/contracts/OmniError');
const { shutdownSharedLocalCluster } = require('../src/core/hpc/hpc_engine_adapter');
const { GPUParallelPCGSolver } = require('../src/core/math/gpu_parallel_pcg_solver');

// CAD
const {
  OpenCascadeKernel,
  UnsupportedBooleanOperandError,
  TopoVertex,
  TopoEdge,
  TopoFace,
  TopoSolid,
  csgSolidToMeshData,
  csgSolidToTriangles
} = require('../src/core/cad/opencascade_kernel');
const { StepTranslator } = require('../src/core/cad/step_translator');
const { BRepPrimitives } = require('../src/core/cad/brep_topology');
const { NurbsSurface } = require('../src/core/cad/nurbs_engine');
const { NurbsCurve2D, TrimLoop2D, TrimmedNurbsSurface } = require('../src/core/cad/nurbs_trimmed_surface');

// CAE
const { FVMNavierStokes3D } = require('../src/core/cae/fvm_navier_stokes_3d');
const { solveInteractiveCadFea, extractDeformedSurfaceMesh } = require('../src/core/cae/interactive_cad_to_fea');
const { DelaunayConstrained2D } = require('../src/core/cae/delaunay_constrained_2d');
const { ContactFEM3D, BandedCholesky, DenseSolver } = require('../src/core/cae/contact_fem_3d');

// Storage & Stenographer
const {
  OmniArchive,
  OmniArchiveV2,
  OmniArchiveV3,
  MAGIC_BYTES_V1,
  MAGIC_BYTES_V3,
  MAX_UNCOMPRESSED_SECTION_SIZE,
  calculateCRC32
} = require('../src/core/storage/omni_archive');
const { StenographerSupervisor, LedgerEntry } = require('../src/main/stenographer_supervisor');

// Robotics & Controls
const { RoboticsEngineAdapter } = require('../src/core/robotics/robotics_engine_adapter');
const { SerialManipulatorEngine } = require('../src/core/robotics/serial_manipulator_kinematics');
const {
  toVec3,
  normalizeTriangle,
  trianglesIntersect,
  segmentTriangleDistanceSq,
  meshCollision,
  testPrimitiveVsObstacles,
  checkRobotPath
} = require('../src/core/robotics/collision_checks');
const { ControlsEngineAdapter } = require('../src/core/controls/controls_engine_adapter');
const { FmuSlave } = require('../src/core/cosim/fmi_master_engine');

// Aerospace, EDA & Math
const {
  NasaRocketPropulsion,
  solveNozzleExitMach,
  solveObliqueShockBeta,
  obliqueShockState,
  inversePrandtlMeyerFunction
} = require('../src/core/aerospace/nasa_rocket_propulsion');
const { AerospaceEngineAdapter } = require('../src/core/aerospace/aerospace_engine_adapter');
const { CameraBoardPdnRouting, fdmCoupledPairZdiff } = require('../src/core/eda/camera_board_pdn_routing');
const {
  LibertyTableLookup,
  LibertySTASignoffEngine,
  CELL_CHARACTERISTICS
} = require('../src/core/eda/liberty_sta_signoff');
const { EDAEngineAdapter } = require('../src/core/eda/eda_engine_adapter');
const { PersistentWorkerPool, ExperimentalCalculationQueue } = require('../src/core/math/worker_pool');
const { SpiceEngine } = require('../src/core/eda/spice_engine');
const { activeProjectManager } = require('../src/core/storage/project_manager');

// Electron mock & IPC router modules
const ipcHandlers = new Map();
const electronMock = {
  app: { getAppPath: () => REPO_ROOT },
  ipcMain: { handle: (channel, handler) => ipcHandlers.set(channel, handler) },
  dialog: {
    showSaveDialog: async () => ({ canceled: true }),
    showOpenDialog: async () => ({ canceled: true })
  }
};

const origLoad = Module._load;
Module._load = function loadWithElectronMock(request, parent, isMain) {
  if (request === 'electron') return electronMock;
  return origLoad.call(this, request, parent, isMain);
};

let defineHandlerModule;
let controlsIpcMod;
let systemIpcMod;
let cadIpcMod;
let edaIpcMod;
let opticsIpcMod;
try {
  defineHandlerModule = require('../src/main/ipc/define_handler');
  controlsIpcMod = require('../src/main/ipc/controls_ipc');
  systemIpcMod = require('../src/main/ipc/system_ipc');
  cadIpcMod = require('../src/main/ipc/cad_ipc');
  edaIpcMod = require('../src/main/ipc/eda_ipc');
  opticsIpcMod = require('../src/main/ipc/optics_ipc');
} finally {
  Module._load = origLoad;
}

const entryUrl = pathToFileURL(path.join(REPO_ROOT, 'src', 'index.html')).href;
const trustedEvent = {
  sender: { isDestroyed: () => false, mainFrame: { frameTreeNodeId: 77 } },
  senderFrame: { frameTreeNodeId: 77, url: entryUrl }
};

function registerOnly(regFn) {
  defineHandlerModule.channelRegistry.clear();
  ipcHandlers.clear();
  defineHandlerModule.withIpcMain(electronMock.ipcMain, regFn);
}

function buildValidBoxMeshSpec(dx = 1, dy = 1, dz = 1) {
  return {
    bounds: { min: [0, 0, 0], max: [dx, dy, dz] },
    divisions: [2, 2, 2],
    material: { E: 200e9, nu: 0.3, yieldStress: 250e6 },
    boundaryConditions: [
      {
        kind: 'fixed_support',
        faceId: 'x_min',
        planeNormal: [-1, 0, 0],
        planeOffset: 0,
        bbox: { min: [-0.01, -0.01, -0.01], max: [0.01, dy + 0.01, dz + 0.01] }
      },
      {
        kind: 'pressure_load',
        faceId: 'x_max',
        planeNormal: [1, 0, 0],
        planeOffset: dx,
        bbox: { min: [dx - 0.01, -0.01, -0.01], max: [dx + 0.01, dy + 0.01, dz + 0.01] },
        faceArea: dy * dz,
        magnitude: 1e6
      }
    ]
  };
}

function makeSimpleClockedSynthesis() {
  return {
    success: true,
    inputs: ['clk', 'd_in'],
    outputs: ['q_out'],
    gates: [
      { id: 'U_DFF1', cell: 'DFF', inputs: { D: 'd_in', CLK: 'clk' }, output: 'q1' },
      { id: 'U_INV', cell: 'INV', inputs: { A: 'q1' }, output: 'n1' },
      { id: 'U_DFF2', cell: 'DFF', inputs: { D: 'n1', CLK: 'clk' }, output: 'q_out' }
    ]
  };
}

function makeWalOp(op, payload) {
  const opText = JSON.stringify({ op, payload });
  const digest = crypto.createHash('sha256').update(opText, 'utf8').digest('hex');
  return { opText, digest };
}

function buildV1RawArchive(sections) {
  const header = Buffer.alloc(12);
  MAGIC_BYTES_V1.copy(header, 0);
  header.writeUInt32BE(sections.length, 8);
  const parts = [header];
  for (const s of sections) {
    const nameBuf = s.nameBuf ?? Buffer.from(s.name, 'utf8');
    const comp = s.compressed ?? Buffer.from([1]);
    const crc = s.crc ?? calculateCRC32(comp);
    const meta = Buffer.alloc(2 + nameBuf.length + 12);
    meta.writeUInt16BE(s.nameLen ?? nameBuf.length, 0);
    nameBuf.copy(meta, 2);
    const off = 2 + nameBuf.length;
    meta.writeUInt32BE(s.rawLength ?? comp.length, off);
    meta.writeUInt32BE(s.compLength ?? comp.length, off + 4);
    meta.writeUInt32BE(crc, off + 8);
    parts.push(meta, comp);
  }
  return Buffer.concat(parts);
}

async function runBranchGap33CoreIpcTests() {
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-gap33-'));
  const savedRegistry = new Map(defineHandlerModule.channelRegistry);
  const savedOccSolids = new Map(cadIpcMod.occSolidRegistry);
  const createdPools = [];

  let totalTests = 0;
  let passedTests = 0;
  let failedTests = 0;
  const tasks = [];

  function check(name, fn) {
    totalTests++;
    tasks.push(async () => {
      try {
        await fn();
        passedTests++;
        console.log(`  ✓ PASSED: ${name}`);
      } catch (err) {
        failedTests++;
        console.error(`  ✗ FAILED: ${name}`);
        console.error(`    ${err && err.stack ? err.stack : err}`);
      }
    });
  }

  // =========================================================================
  // 1. CONTROLS IPC
  // =========================================================================
  check('controls_ipc: validateBlockDiagramGraph rejects malformed inputs', () => {
    const { validateBlockDiagramGraph } = controlsIpcMod;
    const validBlock = { id: 'B1', type: 'gain', name: 'G', params: { k: 2 }, x: 10, y: 20 };
    assert.throws(() => validateBlockDiagramGraph({ blocks: [validBlock], connections: [], extra: 1 }), TypeError);
    assert.throws(() => validateBlockDiagramGraph({ blocks: [validBlock], connections: 'bad' }), TypeError);
    assert.throws(() => validateBlockDiagramGraph({ blocks: [null], connections: [] }), TypeError);
    assert.throws(
      () => validateBlockDiagramGraph({ blocks: [{ ...validBlock, extraProp: 1 }], connections: [] }),
      TypeError
    );
    assert.throws(
      () => validateBlockDiagramGraph({ blocks: [{ ...validBlock, name: 123 }], connections: [] }),
      TypeError
    );
    assert.throws(() => validateBlockDiagramGraph({ blocks: [{ ...validBlock, x: NaN }], connections: [] }), TypeError);
    assert.throws(
      () => validateBlockDiagramGraph({ blocks: [{ ...validBlock, params: [] }], connections: [] }),
      TypeError
    );
    assert.throws(
      () =>
        validateBlockDiagramGraph({
          blocks: [{ id: 'B1', type: 'integrator', params: { initialValue: 0, extra: Infinity } }],
          connections: []
        }),
      TypeError
    );
    assert.throws(() => validateBlockDiagramGraph({ blocks: [validBlock], connections: [null] }), TypeError);
    assert.throws(
      () =>
        validateBlockDiagramGraph({
          blocks: [validBlock],
          connections: [{ id: 'C1', fromBlock: 'B1', toBlock: 'B1', foo: 1 }]
        }),
      TypeError
    );
    assert.throws(
      () =>
        validateBlockDiagramGraph({
          blocks: [validBlock],
          connections: [{ id: 'C1', fromBlock: 'B1', toBlock: 'MISSING' }]
        }),
      TypeError
    );
    assert.throws(
      () =>
        validateBlockDiagramGraph({
          blocks: [validBlock],
          connections: [{ id: 'C1', fromBlock: 'B1', toBlock: 'B1', fromPort: 1 }]
        }),
      TypeError
    );
  });

  check('controls_ipc: propeller, drone, scheduler, algebraic loop, MCDC, spacecraft routes', async () => {
    registerOnly(controlsIpcMod.registerControlsIpc);

    const pBad = await ipcHandlers.get('omni:solve-propeller')(trustedEvent, {});
    assert.strictEqual(pBad.success, false);
    const pDefaults = await ipcHandlers.get('omni:solve-propeller')(trustedEvent, { rpm: 5000 });
    assert.strictEqual(pDefaults.success, true);
    const pZeroRpm = await ipcHandlers.get('omni:solve-propeller')(trustedEvent, {
      diameterM: 0.3,
      rpm: -1,
      pitchM: 0,
      airSpeedMs: 10,
      airDensityKgM3: 1.2
    });
    assert.strictEqual(pZeroRpm.success, true);
    assert.strictEqual(pZeroRpm.advanceRatioJ, 0);

    const droneEmpty = await ipcHandlers.get('omni:simulate-drone')(trustedEvent, {});
    assert.strictEqual(droneEmpty.success, false);
    const droneOk = await ipcHandlers.get('omni:simulate-drone')(trustedEvent, {
      targetAltitude: 5,
      totalTime: 0.2,
      dt: 0.05
    });
    assert.strictEqual(droneOk.success, true);

    const schedEmpty = await ipcHandlers.get('omni:schedule-multi-rate')(trustedEvent, {});
    assert.strictEqual(schedEmpty.success, false);
    const schedDef = await ipcHandlers.get('omni:schedule-multi-rate')(trustedEvent, {
      tasks: [{ id: 't1', rateHz: 100 }]
    });
    assert.strictEqual(schedDef.success, false);
    const schedFail = await ipcHandlers.get('omni:schedule-multi-rate')(trustedEvent, { tasks: [null] });
    assert.strictEqual(schedFail.success, false);

    const algOk = await ipcHandlers.get('omni:solve-algebraic-loop')(trustedEvent, {
      equations: [(x) => x[0] - 2]
    });
    assert.strictEqual(typeof algOk.success, 'boolean');
    const algFail = await ipcHandlers.get('omni:solve-algebraic-loop')(trustedEvent, {
      equations: 'bad',
      initialGuess: [0]
    });
    assert.strictEqual(algFail.success, false);

    const mcdcOk = await ipcHandlers.get('omni:evaluate-mcdc-coverage')(trustedEvent, {
      conditionNames: ['A']
    });
    assert.strictEqual(mcdcOk.success, true);
    const mcdcErr = await ipcHandlers.get('omni:evaluate-mcdc-coverage')(trustedEvent, {
      conditionNames: ['A'],
      executedTestVectors: 'bad'
    });
    assert.strictEqual(mcdcErr.success, false);

    const scBad = await ipcHandlers.get('omni:get-nasa-spacecraft-spec')(trustedEvent, {});
    assert.strictEqual(scBad.success, false);
    const scMission = await ipcHandlers.get('omni:get-nasa-spacecraft-spec')(trustedEvent, { mission: 'Artemis' });
    assert.strictEqual(scMission.name, 'Artemis');
    const scVessel = await ipcHandlers.get('omni:get-nasa-spacecraft-spec')(trustedEvent, { vessel: 'Orion' });
    assert.strictEqual(scVessel.name, 'Orion');
    const scId = await ipcHandlers.get('omni:get-nasa-spacecraft-spec')(trustedEvent, { spacecraftId: 'LM-5' });
    assert.strictEqual(scId.name, 'Apollo Lunar Module');
  });

  check('controls_ipc: FMI co-simulation route branches', async () => {
    registerOnly(controlsIpcMod.registerControlsIpc);
    const h = ipcHandlers.get('omni:run-fmi-cosimulation');

    const slaveInst = new FmuSlave({
      instanceName: 'DirectSlave',
      variables: [
        { name: 'u', vr: 0, causality: 'input', initial: 0 },
        { name: 'y', vr: 1, causality: 'output', initial: 1 }
      ]
    });
    const res1 = await h(trustedEvent, {
      options: { startTime: 0, adaptiveStep: false },
      stopTime: 0.05,
      stepSize: 0.025,
      fmus: [slaveInst, { id: 'S2', gain: 0.5, initialOutput: 0 }],
      connections: [
        null,
        { fromSlave: 'DirectSlave', toSlave: 'S2', fromVr: 1, toVr: 0 },
        { from: 1, to: 'AutoSlave' },
        { sourceSlave: {}, targetSlave: 99 }
      ]
    });
    assert.strictEqual(res1.success, true);
    assert.strictEqual(res1.slaveCount, 3);

    const res2 = await h(trustedEvent, {
      connections: [{ from: 'A', to: 'B' }],
      stopTime: 0.02,
      stepSize: 0.01
    });
    assert.strictEqual(res2.success, true);
    assert.strictEqual(res2.slaveCount, 2);

    const resFail = await h(trustedEvent, {
      slaves: [{ id: 'S1' }],
      stopTime: 0,
      stepSize: 0.01
    });
    assert.strictEqual(resFail.success, false);

    const resThrow = await h(trustedEvent, {
      slaves: [{ id: 'S1' }],
      scheme: 'invalid_scheme_trigger'
    });
    assert.strictEqual(typeof resThrow.success, 'boolean');
  });

  check('controls_ipc: CEA, regenerative chamber, TPS, GFOLD, orbital, adapter error routes', async () => {
    registerOnly(controlsIpcMod.registerControlsIpc);

    const ceaH = ipcHandlers.get('omni:solve-nasa-cea-equilibrium');
    assert.strictEqual((await ceaH(trustedEvent, { propellants: 'bad', pcBar: 100, ofRatio: 3 })).success, false);
    assert.strictEqual((await ceaH(trustedEvent, { pcBar: 100, ofRatio: 3, eps: 0.5 })).success, false);
    const ceaFrozen = await ceaH(trustedEvent, {
      propellant: 'methalox',
      pcBar: 50,
      ofRatio: 3.5,
      mode: 'frozen'
    });
    assert.strictEqual(ceaFrozen.success, true);

    const regH = ipcHandlers.get('omni:solve-regenerative-thrust-chamber');
    const regOk = await regH(trustedEvent, {
      pcPa: 100e5,
      cStar: 1800,
      Tc: 3300,
      wallTemperatureK: 800,
      geometry: { stations: 8 },
      coolant: { mdot: 70 },
      wall: { kWall: 390, tWall: 0.001 },
      jacket: {
        pCoolant: 300e5,
        rMean: 0.2,
        tJacket: 0.02,
        E: 100e9,
        alpha: 16e-6,
        deltaT: 250,
        sigmaY: 300e6,
        Et: 2e9,
        sigmaF: 640e6,
        bMc: -0.09,
        epsF: 0.35,
        cMc: -0.55,
        cycles: 1000
      },
      tpa: {
        pump: { mdot: 70, rho: 300, deltaP: 200e5, NPSHa: 15000, NPSHr: 8000 },
        turbine: { mDotTurb: 10, Tin: 800, pIn: 200e5, pOut: 2e5, gamma: 1.25, Mw: 21 }
      }
    });
    assert.strictEqual(regOk.success, true);
    const regErr = await regH(trustedEvent, {
      pcPa: 100e5,
      cStar: 1800,
      Tc: 3300,
      tpa: { pump: null, turbine: null }
    });
    assert.strictEqual(regErr.success, false);

    const tpsH = ipcHandlers.get('omni:simulate-hypersonic-tps');
    assert.strictEqual((await tpsH(trustedEvent, { heating: [null, {}] })).success, false);
    assert.strictEqual((await tpsH(trustedEvent, { heating: [{ t: 0, q0: -1 }, { t: 1 }] })).success, false);
    assert.strictEqual((await tpsH(trustedEvent, { heating: [{ t: 1 }, { t: 1 }] })).success, false);
    assert.strictEqual((await tpsH(trustedEvent, { heating: [{ t: 0 }, { t: 1 }], thicknessM: -1 })).success, false);
    const tpsOk = await tpsH(trustedEvent, {
      heating: [{ t: 0 }, { t: 0.2, q0: 5e5 }, { t: 0.4, q0: 1e5 }],
      thicknessM: 0.04,
      nodes: 11,
      bondlineLimitK: 500,
      material: { k: 0.25 }
    });
    assert.strictEqual(tpsOk.success, true);
    const tpsNumErr = await tpsH(trustedEvent, {
      heating: [
        { t: 0, q0: 1e5 },
        { t: 0.5, q0: 1e5 }
      ],
      nodes: 5,
      material: { rho: 0 }
    });
    assert.strictEqual(typeof tpsNumErr.success, 'boolean');

    const gfoldH = ipcHandlers.get('omni:solve-gfold-landing');
    assert.strictEqual((await gfoldH(trustedEvent, { r0: [100, 0, 100], v0: [0, 0, -10], g: [1, 2] })).success, false);
    assert.strictEqual((await gfoldH(trustedEvent, { r0: [100, 0, 100], v0: [0, 0, -10], mass: -5 })).success, false);
    const gfoldOk = await gfoldH(trustedEvent, {
      r0: [50, 0, 200],
      v0: [-5, 0, -20],
      g: [0, 0, 9.81],
      mass: 20000,
      thrustMaxN: 4e5,
      glideSlopeTan: 0.4,
      tf: 10,
      knots: 6,
      outerIters: 5
    });
    assert.strictEqual(gfoldOk.success, true);

    const orbH = ipcHandlers.get('omni:propagate-orbital-trajectory');
    const orbOk = await orbH(trustedEvent, {
      r0: [6778137, 0, 0],
      v0: [0, 7670, 0],
      tEnd: 10,
      dt: 5,
      recordEvery: 1,
      models: { j2: true }
    });
    assert.strictEqual(orbOk.success, true);

    await assert.rejects(() => ipcHandlers.get('omni:solve-state-space-lti')(trustedEvent, []));
    await assert.rejects(() => ipcHandlers.get('omni:estimate-ekf')(trustedEvent, []));
    await assert.rejects(() => ipcHandlers.get('omni:run-robotics-operation')(trustedEvent, []));
  });

  // =========================================================================
  // 2. SYSTEM IPC
  // =========================================================================
  check('system_ipc: AI model, train, predict, and gradient validators', async () => {
    registerOnly(() => systemIpcMod.registerSystemIpc({}));
    const trainH = ipcHandlers.get('omni:ai-train-surrogate');
    const predH = ipcHandlers.get('omni:ai-predict-surrogate');
    const gradH = ipcHandlers.get('omni:ai-gradient-check');

    const badTrains = [
      { dataset: { inputs: new Array(20001).fill([1]), outputs: new Array(20001).fill([1]) } },
      { dataset: { inputs: [new Array(513).fill(0)], outputs: [[1]] } },
      { dataset: { inputs: [[1]], outputs: [new Array(129).fill(0)] } },
      { dataset: { inputs: [[1]], outputs: [[1]] }, config: { hiddenUnits: [] } }
    ];
    for (const p of badTrains) {
      const r = await trainH(trustedEvent, p);
      assert.strictEqual(r.success, false);
    }

    const baseModel = {
      format: 'omnieng-neural-net-v1',
      inputSize: 2,
      loss: 'mse',
      layers: [{ fanIn: 2, fanOut: 1, activation: 'linear', b: [0], W: [[1, 1]] }]
    };

    const badModels = [
      { ...baseModel, inputSize: 0 },
      { ...baseModel, layers: [] },
      { ...baseModel, loss: 'bogus_loss' },
      { ...baseModel, layers: [null] },
      { ...baseModel, layers: [{ fanIn: 0, fanOut: 1, activation: 'linear', b: [0], W: [[1]] }] },
      { ...baseModel, layers: [{ fanIn: 2, fanOut: 1, activation: 'bad_act', b: [0], W: [[1, 1]] }] },
      { ...baseModel, layers: [{ fanIn: 2, fanOut: 1, activation: 'linear', b: [0, 1], W: [[1, 1]] }] },
      { ...baseModel, layers: [{ fanIn: 2, fanOut: 1, activation: 'linear', b: [0], W: [] }] },
      { ...baseModel, layers: [{ fanIn: 2, fanOut: 1, activation: 'linear', b: [0], W: [[1]] }] },
      { ...baseModel, layers: [{ fanIn: 2, fanOut: 1, activation: 'linear', b: [NaN], W: [[1, 1]] }] }
    ];
    for (const m of badModels) {
      const r = await predH(trustedEvent, { model: m, x: [[1, 2]] });
      assert.strictEqual(r.success, false);
    }
    const badRows = await predH(trustedEvent, { model: baseModel, x: [[1]] });
    assert.strictEqual(badRows.success, false);

    const grad1d = await gradH(trustedEvent, { model: baseModel, x: [[1, 2]], y: [1] });
    assert.strictEqual(grad1d.success, true);

    const badGrads = [
      { model: baseModel, x: [1, 2], y: [[1], [2]] },
      { model: baseModel, x: [[1, 2]], y: [[1]], options: { maxChecks: 0 } },
      { model: baseModel, x: [[1, 2]], y: [[1]], options: { eps: -1 } },
      { model: baseModel, x: [[1, 2]], y: [[1]], options: { threshold: 0 } },
      { model: baseModel, x: [[1, 2]], y: [[1]], options: { loss: 'bad' } }
    ];
    for (const g of badGrads) {
      const r = await gradH(trustedEvent, g);
      assert.strictEqual(r.success, false);
    }
  });

  check('system_ipc: CAS blobs, project open/save, vault, sparse/pcg, lifecycle, hpc routes', async () => {
    // 1. projectService default fallback (uses activeProjectManager)
    registerOnly(() => systemIpcMod.registerSystemIpc({ projectService: null }));
    const addFallback = await ipcHandlers.get('omni:add-blob')(trustedEvent, { content: 'hi' });
    assert.strictEqual(addFallback.success, true);

    // 2. custom projectService without getManifest/listBlobs + failing save/open + add/get blob paths
    const mockBlobs = new Map();
    const fakeProj = {
      archive: {
        manifest: { projectName: 'G33', revision: 1 },
        blobs: mockBlobs,
        listBlobs: () => Array.from(mockBlobs.keys())
      },
      currentFilePath: null,
      addBlob: (buf, mime) => {
        if (buf.length === 0) throw new Error('empty blob');
        const h = crypto.createHash('sha256').update(buf).digest('hex');
        mockBlobs.set(h, { buf, mimeType: mime });
        return h;
      },
      getBlob: (h) => {
        if (h === 'boom') throw new Error('bad hash');
        return mockBlobs.get(h)?.buf || null;
      },
      saveProject: () => {
        throw new Error('disk full');
      },
      openProject: () => {
        throw new Error('corrupt file');
      }
    };
    const fakeSup = new StenographerSupervisor({});
    registerOnly(() =>
      systemIpcMod.registerSystemIpc({
        projectService: fakeProj,
        stenographerSupervisor: fakeSup
      })
    );

    const addB64 = await ipcHandlers.get('omni:add-blob')(trustedEvent, {
      data: Buffer.from('abc').toString('base64'),
      encoding: 'base64',
      mimeType: 'text/plain'
    });
    assert.strictEqual(addB64.success, true);
    const addArr = await ipcHandlers.get('omni:add-blob')(trustedEvent, { content: [65, 66] });
    assert.strictEqual(addArr.success, true);
    const addErr = await ipcHandlers.get('omni:add-blob')(trustedEvent, { content: '' });
    assert.strictEqual(addErr.success, false);

    const getMissing = await ipcHandlers.get('omni:get-blob')(trustedEvent, { hash: 'missing' });
    assert.strictEqual(getMissing.success, false);
    const getErr = await ipcHandlers.get('omni:get-blob')(trustedEvent, { hash: 'boom' });
    assert.strictEqual(getErr.success, false);
    const getOk = await ipcHandlers.get('omni:get-blob')(trustedEvent, { hash: addB64.hash });
    assert.strictEqual(getOk.success, true);
    const listRes = await ipcHandlers.get('omni:list-blobs')(trustedEvent);
    assert.strictEqual(listRes.count, 2);

    const saveNoPath = await ipcHandlers.get('omni:save-project')(trustedEvent, {});
    assert.strictEqual(saveNoPath.success, false);
    const saveErr = await ipcHandlers.get('omni:save-project')(trustedEvent, { filePath: '/bad/p.omni' });
    assert.strictEqual(saveErr.success, false);
    const openNoPath = await ipcHandlers.get('omni:open-project')(trustedEvent, {});
    assert.strictEqual(openNoPath.success, false);
    const openErr = await ipcHandlers.get('omni:open-project')(trustedEvent, { filePath: '/bad/p.omni' });
    assert.strictEqual(openErr.success, false);

    const evalStale = await ipcHandlers.get('omni:stenographer-evaluate-proposal')(trustedEvent, { id: 'missing' });
    assert.strictEqual(evalStale.success, false);
    const execStale = await ipcHandlers.get('omni:stenographer-execute-tool')(trustedEvent, { id: 'missing' });
    assert.strictEqual(execStale.success, false);

    await assert.rejects(
      () =>
        ipcHandlers.get('omni:vault-decrypt-project')(trustedEvent, {
          password: 'secret',
          encryptedBase64: 'YWJjZA=='
        }),
      /Corrupt encrypted vault/
    );
    const decNonCanon = await ipcHandlers.get('omni:vault-decrypt-project')(trustedEvent, {
      password: 'secret',
      encryptedBase64: 'AB=='
    });
    assert.strictEqual(decNonCanon.success, false);

    await assert.rejects(
      () =>
        ipcHandlers.get('omni:solve-pcg-dense')(trustedEvent, {
          method: 'pcg',
          A: [[1]],
          b: [NaN]
        }),
      /finite number/
    );
    const gaussOk = await ipcHandlers.get('omni:solve-pcg-dense')(trustedEvent, {
      method: 'gaussian',
      A: [
        [2, 0],
        [0, 4]
      ],
      b: [4, 8]
    });
    assert.strictEqual(gaussOk.success, true);

    const hpcLocal = await ipcHandlers.get('omni:hpc-local-dispatch')(trustedEvent, { n: 8, timeoutMs: 5000 });
    assert.strictEqual(hpcLocal.success, true);

    await assert.rejects(() => ipcHandlers.get('omni:hpc-execute-local-parallel')(trustedEvent, []));
    await assert.rejects(() => ipcHandlers.get('omni:hpc-plan-out-of-core')(trustedEvent, []));
    await assert.rejects(() => ipcHandlers.get('omni:validate-lifecycle')(trustedEvent, []));

    const hashU8 = await ipcHandlers.get('omni:hash-artifact-sha256')(trustedEvent, {
      content: new Uint8Array([1, 2, 3])
    });
    assert.strictEqual(hashU8.success, true);
    const pkgDef = await ipcHandlers.get('omni:package-omni-archive')(trustedEvent, {});
    assert.strictEqual(pkgDef.filename, 'project.omni');
  });

  // =========================================================================
  // 3. CAD IPC
  // =========================================================================
  check('cad_ipc: runSolveSlvsConstraints all constraint types and point formats', () => {
    const { runSolveSlvsConstraints } = cadIpcMod;
    const res = runSolveSlvsConstraints({
      points: {
        p1: [0, 0, 0],
        p2: { x: 1, y: 0, z: 0, fixed: true },
        p3: { x: 1, y: 1, z: 0 },
        p4: { x: 2, y: 1, z: 0 },
        c1: { x: 0, y: 2, z: 0 },
        c2: { x: 0.1, y: 2.1, z: 0 }
      },
      constraints: [
        null,
        { type: 'coincident_x', p1: 'p1', p2: 'p2' },
        { type: 'distance', p1: 'p2', p2: 'p3', val: 1 },
        { type: 'horizontal', p1: 'p3', p2: 'p4' },
        { type: 'vertical', p1: 'p2', p2: 'p3' },
        { type: 'concentric', c1: 'c1', c2: 'c2' },
        { type: 'perpendicular', line1: ['p1', 'p2'], line2: ['p2', 'p3'] },
        { type: 'tangent', line: ['p3', 'p4'], circle: { center: 'c1', radius: 1 } },
        { type: 'angle', line1: ['p1', 'p2'], line2: ['p3', 'p4'], angleRad: 0 }
      ]
    });
    assert.strictEqual(res.success, true);
    assert.throws(
      () =>
        runSolveSlvsConstraints({
          points: [{ id: 'a', x: 0, y: 0, z: 0 }],
          constraints: [{ type: 'unknown_type', p1: 'a', p2: 'a' }]
        }),
      /Unsupported constraint type/
    );
  });

  check('cad_ipc: runOccBrepOperation, resolveSolid, and registry eviction', () => {
    const { runOccBrepOperation, occSolidRegistry } = cadIpcMod;
    const kernel = new OpenCascadeKernel();
    const boxSolid = kernel.makeBox(4, 4, 4);
    occSolidRegistry.set(boxSolid.id, boxSolid);

    const epRes = runOccBrepOperation({ operation: 'verifyEulerPoincare', solid: boxSolid.id });
    assert.strictEqual(epRes.success, true);
    assert.strictEqual(epRes.eulerPoincare.valid, true);

    const epRes2 = runOccBrepOperation({ operation: 'checkEulerPoincare', solid: { id: boxSolid.id } });
    assert.strictEqual(epRes2.success, true);

    const fixRes = runOccBrepOperation({ operation: 'shapeFix', solid: { type: 'sphere', params: { radius: 2 } } });
    assert.strictEqual(fixRes.success, true);

    const coneRes = runOccBrepOperation({ operation: 'cone', r1: 3, r2: 1, params: { height: 5 } });
    assert.strictEqual(coneRes.success, true);

    const cutDescs = runOccBrepOperation({
      operation: 'cut',
      solidA: { type: 'box', params: { dx: 6, dy: 6, dz: 6 } },
      solidB: { type: 'cylinder', params: { radius: 1, height: 8 } }
    });
    assert.strictEqual(cutDescs.success, true);

    const fuseMesh = runOccBrepOperation({
      operation: 'fuse',
      solidA: { type: 'cone', params: { r1: 2, r2: 0, height: 4 } },
      solidB: { boundingBox: { min: [0, 0, 0], max: [2, 2, 2] } }
    });
    assert.strictEqual(fuseMesh.success, true);

    const facesSolid = runOccBrepOperation({
      operation: 'checkEulerPoincare',
      solid: { faces: boxSolid.faces }
    });
    assert.strictEqual(facesSolid.success, true);

    assert.throws(
      () => runOccBrepOperation({ operation: 'shapeFix', solid: 'nonexistent_solid_id' }),
      /not found in registry/
    );
    assert.throws(() => runOccBrepOperation({ operation: 'shapeFix', solid: { foo: 1 } }), /Cannot resolve/);

    // Trigger MAX_OCC_SOLID_REGISTRY (256) eviction + re-registration
    for (let i = 0; i < 260; i++) {
      runOccBrepOperation({ operation: 'box', params: { dx: 1, dy: 1, dz: 1 } });
    }
    assert.strictEqual(occSolidRegistry.size <= 256, true);
  });

  // =========================================================================
  // 4. EDA IPC & OPTICS IPC
  // =========================================================================
  check('eda_ipc: CMOS sensor, ISP, camera PDN, SI/PI, synthesis, P&R, GDSII handlers', async () => {
    registerOnly(edaIpcMod.registerEdaIpc);

    const cmosH = ipcHandlers.get('omni:simulate-cmos-sensor');
    assert.strictEqual((await cmosH(trustedEvent, { photonMap: [], exposureTimeS: 0 })).success, false);
    const cmosOk = await cmosH(trustedEvent, {
      photonMap: [{ lambdaUm: 0.55, photonsPerUm2PerS: 1e7 }],
      exposureTimeS: 0.01,
      sensorOptions: { rows: 4, cols: 4 }
    });
    assert.strictEqual(cmosOk.success, true);
    const cmosErr = await cmosH(trustedEvent, {
      photonMap: 'bad_not_used',
      exposureTimeS: 0.01,
      sensorOptions: { rows: -1, cols: -1 }
    });
    assert.strictEqual(cmosErr.success, false);

    const ispH = ipcHandlers.get('omni:run-hardware-isp');
    assert.strictEqual((await ispH(trustedEvent, { rawBayer: [] })).success, false);
    const ispOk = await ispH(trustedEvent, {
      rawBayer: [
        [100, 120, 100, 120],
        [130, 110, 130, 110],
        [100, 120, 100, 120],
        [130, 110, 130, 110]
      ]
    });
    assert.strictEqual(ispOk.success, true);
    const ispErr = await ispH(trustedEvent, { rawBayer: [[1], [2]], options: { rows: -5 } });
    assert.strictEqual(ispErr.success, false);

    const pdnH = ipcHandlers.get('omni:evaluate-camera-pdn');
    const pdnErr = await pdnH(trustedEvent, { loads: { nodeCount: 2 } });
    assert.strictEqual(pdnErr.success, false);

    const sipiH = ipcHandlers.get('omni:evaluate-signal-integrity-power');
    await assert.rejects(() => sipiH(trustedEvent, []));
    assert.strictEqual((await sipiH(trustedEvent, { kind: 'power', vdd: -1 })).success, false);
    const sipiSignal = await sipiH(trustedEvent, {
      kind: 'signal',
      aggressorVoltageSwingV: 1.0,
      aggressorTransitionTimePs: 50,
      couplingCapacitanceFf: 40,
      victimGroundCapacitanceFf: 200,
      victimDriverResistanceOhms: 50,
      noiseMarginThresholdV: 0.3
    });
    assert.strictEqual(sipiSignal.success, true);
    const sipiPowerFail = await sipiH(trustedEvent, { kind: 'power', vdd: 1.0 });
    assert.strictEqual(sipiPowerFail.success, false);

    const ignEmpty = await ipcHandlers.get('omni:simulate-asi-ignition')(trustedEvent, {});
    assert.strictEqual(ignEmpty.success, false);
    const ignOk = await ipcHandlers.get('omni:simulate-asi-ignition')(trustedEvent, { voltage: 14 });
    assert.strictEqual(ignOk.success, true);

    const synRes = edaIpcMod.handleVerilogSynthesisRequest(
      'module m(input a, output y);\ninput a;\noutput y;\nassign y = ~a;\nendmodule',
      {
        clockPeriodNs: 2.0,
        clockSkewNs: 0.05
      }
    );
    assert.strictEqual(synRes.success, true);

    assert.strictEqual(
      edaIpcMod.handlePlaceAndRouteRequest({
        options: { coreWidth: 10, coreHeight: 10, stdCellHeight: 5 },
        cells: [],
        nets: []
      }).success,
      false
    );
    assert.strictEqual(
      edaIpcMod.handlePlaceAndRouteRequest({
        options: { coreWidth: 100, coreHeight: 100, stdCellHeight: 10 },
        cells: [{ id: '1bad', width: 5, height: 5 }],
        nets: []
      }).success,
      false
    );
    assert.strictEqual(
      edaIpcMod.handlePlaceAndRouteRequest({
        options: { coreWidth: 100, coreHeight: 100, stdCellHeight: 10 },
        cells: [{ id: 'C1', width: 5, height: 5 }],
        nets: [{ name: '', pins: ['C1'] }]
      }).success,
      false
    );

    assert.strictEqual(edaIpcMod.handleGdsiiImportRequest({ gdsBase64: 'YWJjZA==' }).success, false);
    assert.strictEqual(
      edaIpcMod.handleGdsiiImportRequest({ gdsBase64: Buffer.from([0, 6, 1, 2, 0, 0]).toString('base64') }).success,
      false
    );
  });

  check('optics_ipc: DLS, tolerancing, glass lookup, aspheric, thermal, PSF, polarization', async () => {
    registerOnly(opticsIpcMod.registerOpticsIpc);
    const {
      runOpticalDLS,
      runOpticsGlassLookup,
      runAsphericOptics,
      runOpticalThermalSoak,
      runWavefrontPSF,
      runPolarizationTrace
    } = opticsIpcMod;

    const validSurf = [
      { radius: 50, thickness: 5, refractiveIndex: 1.5 },
      { radius: -50, thickness: 40, refractiveIndex: 1.0 }
    ];
    assert.strictEqual(runOpticalDLS({ system: { surfaces: new Array(129).fill({}) } }).success, false);
    assert.strictEqual(runOpticalDLS({ system: { surfaces: [null, {}] } }).success, false);
    assert.strictEqual(runOpticalDLS({ system: { surfaces: [{ radius: NaN }, {}] } }).success, false);
    assert.strictEqual(
      runOpticalDLS({ system: { surfaces: validSurf }, variables: new Array(257).fill({}) }).success,
      false
    );
    assert.strictEqual(
      runOpticalDLS({
        system: { surfaces: validSurf },
        variables: [{ surfaceIndex: 99, min: 1, max: 2 }]
      }).success,
      false
    );
    assert.strictEqual(
      runOpticalDLS({
        system: { surfaces: validSurf },
        variables: [{ surfaceIndex: 0, min: 10, max: 100 }],
        operands: new Array(513).fill({})
      }).success,
      false
    );
    assert.strictEqual(
      runOpticalDLS({
        system: { surfaces: validSurf },
        variables: [{ surfaceIndex: 0, min: 10, max: 100 }],
        operands: [{ type: 'efl', target: 50 }],
        options: null
      }).success,
      false
    );
    assert.strictEqual(
      runOpticalDLS({
        system: { surfaces: validSurf },
        variables: [{ surfaceIndex: 0, min: 10, max: 100 }],
        operands: [{ type: 'efl', target: 50 }],
        options: { maxIterations: 0 }
      }).success,
      false
    );

    const tolH = ipcHandlers.get('omni:run-optical-tolerancing');
    const tolSys = { nominalSystem: { surfaces: validSurf } };
    await assert.rejects(() => tolH(trustedEvent, { ...tolSys, toleranceDefs: [] }), /Schema Validation Error/);
    await assert.rejects(
      () => tolH(trustedEvent, { ...tolSys, toleranceDefs: [{}], options: null }),
      /Schema Validation Error/
    );
    assert.strictEqual((await tolH(trustedEvent, { nominalSystem: {} })).success, false);
    assert.strictEqual((await tolH(trustedEvent, { ...tolSys })).success, false);
    assert.strictEqual((await tolH(trustedEvent, { ...tolSys, toleranceDefs: [{}] })).success, false);
    assert.strictEqual(
      (await tolH(trustedEvent, { ...tolSys, toleranceDefs: [{}], options: { trials: 0 } })).success,
      false
    );
    assert.strictEqual(
      (await tolH(trustedEvent, { ...tolSys, toleranceDefs: [{}], options: { trials: 2, maxIterations: 0 } })).success,
      false
    );
    assert.strictEqual(
      (await tolH(trustedEvent, { ...tolSys, toleranceDefs: [{}], options: { trials: 2, maxIterations: 2 } })).success,
      true
    );
    assert.strictEqual(
      typeof (
        await tolH(trustedEvent, {
          ...tolSys,
          toleranceDefs: [{ surfaceIndex: 99, type: 'RADIUS', tolerance: 0.1 }],
          options: { trials: 2, maxIterations: 2 }
        })
      ).success,
      'boolean'
    );

    const glassAll = runOpticsGlassLookup({ wavelengthsUm: [0.5, -1] });
    assert.strictEqual(glassAll.success, true);

    const presc = await ipcHandlers.get('omni:get-lens-prescription')(trustedEvent, {
      name: 'CustomTrip',
      focalLengthMm: 35,
      fStop: 2.0
    });
    assert.strictEqual(presc.success, true);

    const asphFlatMiss = runAsphericOptics({
      curvaturePerMm: 0,
      conic: 0,
      semiDiameterMm: 10,
      coefficients: { alpha4: 0, alpha6: 0, alpha8: 0, alpha10: 0, alpha12: 0 },
      evaluationRadiusMm: 2,
      normalPointMm: { x: 1, y: 1 },
      rayOriginMm: { x: 20, y: 0, z: -10 },
      rayDirection: { x: 0, y: 0, z: 1 },
      vertexZMm: 0,
      maxIterations: 20,
      toleranceMm: 1e-6
    });
    assert.strictEqual(asphFlatMiss.success, true);
    assert.strictEqual(asphFlatMiss.hit.hit, false);

    const asphFlatHit = runAsphericOptics({
      curvaturePerMm: 0,
      conic: 0,
      semiDiameterMm: 10,
      coefficients: { alpha4: 0, alpha6: 0, alpha8: 0, alpha10: 0, alpha12: 0 },
      evaluationRadiusMm: 2,
      normalPointMm: { x: 1, y: 1 },
      rayOriginMm: { x: 1, y: 0, z: -10 },
      rayDirection: { x: 0, y: 0, z: 1 },
      vertexZMm: 0,
      maxIterations: 20,
      toleranceMm: 1e-6
    });
    assert.strictEqual(asphFlatHit.success, true);
    assert.strictEqual(asphFlatHit.hit.hit, true);

    assert.strictEqual(
      runOpticalThermalSoak({
        housingCtePerK: 1e-5,
        housingCteSource: 'Al',
        targetTempC: -280,
        referenceTempC: 20,
        wavelengthUm: 0.55,
        pressurePa: 101325,
        elements: []
      }).success,
      false
    );
    assert.strictEqual(
      runWavefrontPSF({
        gridSize: 20,
        wavelengthUm: 0.55,
        apertureMm: 10,
        focalLengthMm: 50,
        defocusWaves: 0,
        sphericalWaves: 0,
        comaWaves: 0,
        astigmatismWaves: 0
      }).success,
      false
    );
    assert.strictEqual(runPolarizationTrace({ action: 'stokes', Ex: 1 }).success, false);

    const lMasterH = ipcHandlers.get('omni:get-camera-lens-master');
    assert.strictEqual((await lMasterH(trustedEvent, { lensType: 'Planar' })).success, true);
  });

  // =========================================================================
  // 5. CAD: OPEN CASCADE KERNEL & STEP TRANSLATOR
  // =========================================================================
  check('opencascade_kernel: resolveSolidToCsg, primitives, booleans, fillets, chamfers', () => {
    const k = new OpenCascadeKernel();
    assert.deepStrictEqual(csgSolidToMeshData(null), { vertices: [], indices: [], normals: [] });
    assert.deepStrictEqual(csgSolidToTriangles(null), []);

    assert.throws(() => k.makeBox(0, 1, 1), RangeError);
    assert.throws(() => k.makeCylinder(0, 1), RangeError);
    assert.throws(() => k.makeSphere(0), RangeError);
    assert.throws(() => k.makeCone(0, 0, 1), RangeError);

    // normalizeVector3 paths via makeBox/makeCone center ({x,y,z}, invalid fallback, array)
    const boxObjCenter = k.makeBox(2, 2, 2, { x: 1, y: 1, z: 1 });
    assert.deepStrictEqual(boxObjCenter.properties.center, [1, 1, 1]);
    const boxBadCenter = k.makeBox(2, 2, 2, 'bad');
    assert.deepStrictEqual(boxBadCenter.properties.center, [0, 0, 0]);

    const box = boxObjCenter;
    const cyl = k.makeCylinder(0.5, 4, [1, 1, 1]);
    const sph = k.makeSphere(1, [0, 0, 0]);
    const conePt = k.makeCone(2, 0, 3, [0, 0, 1.5]);
    assert(conePt.faces.length === 2);

    // resolveSolidToCsg paths via booleanFuse / booleanCut
    const emptyOperand = new TopoSolid([]);
    const meshFlatSolid = new TopoSolid([]);
    meshFlatSolid.mesh = {
      vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1],
      indices: [0, 1, 2, 0, 1, 3, 1, 2, 3, 2, 0, 3]
    };
    const bboxSolid = new TopoSolid([]);
    bboxSolid.properties = { boundingBox: { min: [0, 0, 0], max: [1, 1, 1] } };
    const propBox = new TopoSolid([]);
    propBox.properties = { type: 'box', dimensions: [2, 2, 2] };
    const propCyl = new TopoSolid([]);
    propCyl.properties = { type: 'cylinder', radius: 1, height: 2 };
    const propSph = new TopoSolid([]);
    propSph.properties = { type: 'sphere', radius: 1 };
    const propCone = new TopoSolid([]);
    propCone.properties = { type: 'cone', r1: 2, height: 3 };

    assert(k.booleanFuse(meshFlatSolid, box).properties.volume > 0);
    assert(k.booleanFuse(bboxSolid, propBox).properties.volume > 0);
    assert(k.booleanFuse(propCyl, propSph).properties.volume > 0);
    assert(k.booleanFuse(propCone, box).properties.volume > 0);

    // Manual B-Rep solid without CSG cache -> vertex fallback
    const v0 = new TopoVertex(0, 0, 0);
    const v1 = new TopoVertex(2, 2, 2);
    const manualSolid = new TopoSolid([new TopoFace([new TopoEdge(v0, v1)], 'Plane')]);
    assert(k.booleanFuse(manualSolid, box).properties.volume > 0);

    // Boolean error & non-CSG fallback paths
    assert.throws(() => k.booleanCut(box, null));
    assert.throws(() => k.booleanFuse(box, null));
    assert.throws(() => k.booleanCommon(box, null));

    const emptyA = new TopoSolid([]);
    emptyA.properties = { volume: 10, surfaceArea: 20 };
    const emptyB = new TopoSolid([]);
    emptyB.properties = { volume: 3, surfaceArea: 8 };
    // FIP-33: cut/fuse/common must never fabricate a volume/result from stale
    // operand properties (previously cut returned 10−3=7 and common silently
    // returned an empty 0-volume solid). All three fail closed with the
    // typed UnsupportedBooleanOperandError for non-CSG-resolvable operands;
    // resolvable disjoint operands still legitimately yield common 0 below.
    assert.throws(
      () => k.booleanCut(emptyA, emptyB),
      (err) => {
        assert.ok(err instanceof UnsupportedBooleanOperandError, `typed error expected, got ${err}`);
        assert.strictEqual(err.code, 'UNSUPPORTED_BOOLEAN_OPERAND');
        assert.match(err.message, /refusing to fabricate/i);
        return true;
      }
    );
    assert.throws(() => k.booleanFuse(emptyA, emptyB), /refusing to fabricate/i);
    assert.throws(() => k.booleanCommon(emptyA, emptyB), /refusing to fabricate/i);

    // Suspect #8: primitive home placements are preserved (no silent
    // recentering) — box corner-origin [0..dims], cylinder/cone base-center
    // origin z∈[0,h], sphere centered at origin; explicit center is the
    // geometric center uniformly.
    assert.deepStrictEqual(k.makeBox(100, 50, 20).properties.boundingBox, {
      min: [0, 0, 0],
      max: [100, 50, 20]
    });
    assert.deepStrictEqual(k.makeCylinder(10, 30).properties.boundingBox.min, [-10, -10, 0]);
    assert.deepStrictEqual(k.makeCylinder(10, 30).properties.boundingBox.max, [10, 10, 30]);
    assert.deepStrictEqual(k.makeSphere(25).properties.boundingBox.min, [-25, -25, -25]);
    assert.deepStrictEqual(k.makeCone(20, 10, 50).properties.boundingBox.min, [-20, -20, 0]);
    assert.deepStrictEqual(k.makeCone(20, 10, 50).properties.boundingBox.max, [20, 20, 50]);

    // Cut: cylinder cut into box (through-hole genus increase), plus total cut (resultingVol <= 1e-9)
    const cutThru = k.booleanCut(box, cyl);
    assert.strictEqual(cutThru.genus, 1);
    const cutSphere = k.booleanCut(box, sph);
    assert(cutSphere.faces.length >= 1);
    const cutAll = k.booleanCut(k.makeBox(1, 1, 1, [0, 0, 0]), k.makeBox(4, 4, 4, [0, 0, 0]));
    assert.strictEqual(cutAll.shells, 0);

    // Fuse: disjoint vs overlapping; Common: empty vs overlapping
    const disjointFuse = k.booleanFuse(k.makeBox(1, 1, 1, [0, 0, 0]), k.makeBox(1, 1, 1, [10, 0, 0]));
    assert.strictEqual(disjointFuse.shells, 2);
    const emptyCommon = k.booleanCommon(k.makeBox(1, 1, 1, [0, 0, 0]), k.makeBox(1, 1, 1, [10, 0, 0]));
    assert.strictEqual(emptyCommon.shells, 0);
    const overlapCommon = k.booleanCommon(box, k.makeBox(2, 2, 2, [0, 0, 0]));
    assert.strictEqual(overlapCommon.shells, 1);

    // Fillet & Chamfer errors + chamfer without type
    assert.throws(() => k.makeFillet(null, [], 1));
    assert.throws(() => k.makeChamfer(null, [], 1));
    const untyped = new TopoSolid([]);
    assert.strictEqual(k.makeChamfer(untyped, [], 0.5).properties.type, 'Chamfer');
  });

  check('step_translator: parseSTEP sparse/PMI entities, exportAssemblySTEP, exportTrimmedSurfaces', () => {
    const sparseStep = [
      'ISO-10303-21;',
      "HEADER;FILE_DESCRIPTION(('D'),'2;1');FILE_NAME('f.stp','','','','','','');FILE_SCHEMA(('AP214'));ENDSEC;",
      'DATA;',
      "#1=CARTESIAN_POINT('', (1.0, 2.0, 3.0));",
      '#2=MANIFOLD_SOLID_BREP(#99);',
      '#3=PRODUCT(#99, #99);',
      '#4=SHAPE_DEFINITION_REPRESENTATION();',
      '#5=NEXT_ASSEMBLY_USAGE_OCCURRENCE(#1, #2);',
      "#6=ITEM_DEFINED_TRANSFORMATION('', '');",
      "#7=LAYER_ASSIGNMENT('L1', ());",
      "#8=B_SPLINE_SURFACE_WITH_KNOTS('S', 1, 1, ((#1,#999),(#999,#1)));",
      "#9=RATIONAL_B_SPLINE_CURVE_WITH_KNOTS('C', 1, (#1,#999));",
      "#10=PCURVE('');",
      "#11=DATUM('A', 'Primary Datum', (#2));",
      "#12=GEOMETRIC_TOLERANCE('FLATNESS', 0.05, (#11), (#2));",
      "#13=TOLERANCED_SIZE('DIA', 10.0, (#2));",
      'ENDSEC;',
      'END-ISO-10303-21;'
    ].join('\n');
    const parsed = StepTranslator.parseSTEP(sparseStep);
    assert.strictEqual(parsed.parsedSolids[0].name, 'Solid_1');
    assert.strictEqual(parsed.pmi.datums.length, 1);
    assert.strictEqual(parsed.pmi.geometricTolerances.length, 1);
    assert.strictEqual(parsed.pmi.tolerancedSizes.length, 1);
    assert.strictEqual(parsed.nurbsSurfaces[0].controlPoints[0][1], null);
    assert.strictEqual(parsed.trimCurves[0].controlPoints[1], null);

    const box = BRepPrimitives.createBox(2, 2, 2);
    box.datums = [
      { id: 'D1', label: 'A', entityId: box.faces[0].id || 'missing' },
      { id: 'D2', label: 'B', entityId: box.id }
    ];
    box.geometricTolerances = [{ type: 'PERP', value: 0.02, entityId: box.id, datumRefs: ['D2'], nominalSize: 2.0 }];
    const asmStep = StepTranslator.exportAssemblySTEP({
      assembly: {
        nodes: [{ id: 'N1', solid: box, color: [0.5, 0.5, 0.5] }, { id: 'N2' }],
        references: [
          { parentId: 'MISSING', childId: 'N1' },
          { parentId: null, childId: 'N2' }
        ]
      }
    });
    assert(asmStep.includes('DATUM'));
    assert(asmStep.includes('TOLERANCED_SIZE'));

    assert.deepStrictEqual(StepTranslator._classifyCylindricalFaces(null), { cylindricalSet: new Set(), groups: [] });
    assert.deepStrictEqual(StepTranslator._classifyCylindricalFaces(box).groups, []);

    const surf = new NurbsSurface({
      degreeU: 1,
      degreeV: 1,
      knotsU: [0, 0, 1, 1],
      knotsV: [0, 0, 1, 1],
      controlPoints: [
        [
          [0, 0, 0],
          [0, 1, 0]
        ],
        [
          [1, 0, 0],
          [1, 1, 0]
        ]
      ]
    });
    const trimmed = new TrimmedNurbsSurface({
      surface: surf,
      trims: [
        new TrimLoop2D({
          isOuter: true,
          curves: [
            new NurbsCurve2D({
              degree: 1,
              controlPoints: [
                [0, 0],
                [1, 0]
              ]
            })
          ]
        }),
        new TrimLoop2D({ isOuter: false, curves: [] })
      ]
    });
    const trimStep = StepTranslator.exportTrimmedSurfaces([null, trimmed, { surface: surf }]);
    assert(trimStep.includes('ADVANCED_FACE'));
  });

  // =========================================================================
  // 6. STORAGE & STENOGRAPHER SUPERVISOR
  // =========================================================================
  check('omni_archive: applyWalOp, V1 loadFromBuffer errors, loadFromFile, V2, V3 stream/sync integrity', async () => {
    const v2 = new OmniArchiveV2({ projectName: 'WalTest' });
    const walMod = require('../src/core/storage/omni_archive');
    void walMod;

    // Exercise applyWalOp indirectly via replay onto OmniArchiveV2 or WAL file
    const v2File = path.join(TMP, 'waltest.omni');
    v2.saveToFile(v2File);
    const walPath = `${v2File}.wal`;

    // Build WAL lines for journal_execute (minimal), bump_revision (minimal), payload: null
    const op1 = makeWalOp('journal_execute', { actionType: 'EDIT' });
    const op2 = makeWalOp('bump_revision', {});
    const opBadJson = { opText: '{bad', digest: crypto.createHash('sha256').update('{bad', 'utf8').digest('hex') };
    const opBadDesc = { opText: '{}', digest: crypto.createHash('sha256').update('{}', 'utf8').digest('hex') };
    const opBadDigest = { opText: '{"op":"bump_revision"}', digest: '0'.repeat(64) };
    const opNullPayload = makeWalOp('bump_revision', null);

    const opBadAddBlob = makeWalOp('add_blob', {});
    const opGoodAddBlob = makeWalOp('add_blob', { dataBase64: Buffer.from('abc').toString('base64') });
    const opUnknown = makeWalOp('mystery_op', {});

    const writeWalAndLoad = (entries) => {
      const header = JSON.stringify(['OMNIWAL', 3, 0, path.resolve(v2File)]);
      const lines = [header];
      let seq = 1;
      for (const e of entries) {
        const rec = [seq, e.opText, e.digest];
        lines.push(JSON.stringify([...rec, calculateCRC32(Buffer.from(JSON.stringify(rec), 'utf8'))]));
        const commit = [seq, 'COMMIT', null];
        lines.push(JSON.stringify([...commit, calculateCRC32(Buffer.from(JSON.stringify(commit), 'utf8'))]));
        seq++;
      }
      fs.writeFileSync(walPath, lines.join('\n') + '\n', 'utf8');
      return OmniArchiveV2.loadFromFile(v2File, { walPath });
    };

    const replayed = writeWalAndLoad([op1, op2, opNullPayload, opGoodAddBlob]);
    assert.strictEqual(replayed.getWalStats().applied, 4);

    assert(/not valid JSON/.test(writeWalAndLoad([opBadJson]).getWalStats().skipped[0].error));
    assert(/Malformed WAL op descriptor/.test(writeWalAndLoad([opBadDesc]).getWalStats().skipped[0].error));
    assert(/digest mismatch/.test(writeWalAndLoad([opBadDigest]).getWalStats().skipped[0].error));
    assert(/dataBase64/.test(writeWalAndLoad([opBadAddBlob]).getWalStats().skipped[0].error));
    assert(/Unknown WAL op/.test(writeWalAndLoad([opUnknown]).getWalStats().skipped[0].error));
    try {
      fs.unlinkSync(walPath);
    } catch (_) {}

    // V1 loadFromBuffer malformed cases
    assert.throws(
      () => OmniArchive.loadFromBuffer(buildV1RawArchive([{ nameBuf: Buffer.alloc(0), nameLen: 0 }])),
      /must not be empty/
    );
    const truncCount = Buffer.concat([MAGIC_BYTES_V1, Buffer.from([0, 0, 0, 1]), Buffer.from([0, 10, 65])]);
    assert.throws(() => OmniArchive.loadFromBuffer(truncCount), /section count exceeds the available data/);
    const truncName = Buffer.concat([
      MAGIC_BYTES_V1,
      Buffer.from([0, 0, 0, 1]),
      Buffer.from([0, 20, 65]),
      Buffer.alloc(11)
    ]);
    assert.throws(() => OmniArchive.loadFromBuffer(truncName), /unexpected EOF in section name/);
    assert.throws(
      () => OmniArchive.loadFromBuffer(buildV1RawArchive([{ nameBuf: Buffer.from([0xff, 0xfe]) }])),
      /invalid UTF-8/
    );
    const truncMeta = Buffer.concat([
      MAGIC_BYTES_V1,
      Buffer.from([0, 0, 0, 1]),
      Buffer.from([0, 1, 65]),
      Buffer.alloc(11)
    ]);
    assert.throws(() => OmniArchive.loadFromBuffer(truncMeta), /unexpected EOF in section metadata/);
    assert.throws(
      () =>
        OmniArchive.loadFromBuffer(buildV1RawArchive([{ name: 'big', rawLength: MAX_UNCOMPRESSED_SECTION_SIZE + 1 }])),
      /Security Violation/
    );
    const badVerArchive = new OmniArchive({ projectName: 'BadVer' });
    badVerArchive.sections.delete('manifest');
    badVerArchive.addSection('manifest', { schemaVersion: '9.9.9' });
    assert.throws(() => OmniArchive.loadFromBuffer(badVerArchive.saveToBuffer()), /Unsupported archive schema version/);

    // loadFromFile directory & ENOENT
    assert.throws(() => OmniArchive.loadFromFile(TMP), /regular file/);
    assert.throws(() => OmniArchive.loadFromFile(path.join(TMP, 'missing.omni')), /not found/);

    // V2 loadFromBuffer missing schemaVersion + fromV1
    const v2BadBuf = Buffer.from(v2.saveToBuffer());
    const v1FromEmpty = OmniArchiveV2.fromV1(new OmniArchive({}));
    assert(v1FromEmpty.manifest);
    void v2BadBuf;

    // V3 streaming & readEntryBufferSync + ChunkVerifyTransform error paths
    const v3Good = path.join(TMP, 'v3good.omni');
    const payloadBuf = Buffer.from('Hello streaming archive chunk payload!');
    const ws = fs.createWriteStream(v3Good);
    const meta = await OmniArchiveV3.writeChunks(ws, [{ name: 'data.bin', stream: [payloadBuf] }], {
      chunkSize: 1024,
      compression: true
    });
    await new Promise((r) => ws.end(r));
    assert.strictEqual(OmniArchiveV3.readEntryBufferSync(v3Good, 'data.bin').toString(), payloadBuf.toString());

    // Stream with tiny highWaterMark=4 so ChunkVerifyTransform hits partial buffering
    const streamed = await new Promise((resolve, reject) => {
      const out = [];
      const rs = OmniArchiveV3.readEntryStream(v3Good, 'data.bin', { highWaterMark: 4 });
      rs.on('data', (d) => out.push(d));
      rs.on('end', () => resolve(Buffer.concat(out)));
      rs.on('error', reject);
    });
    assert.strictEqual(streamed.toString(), payloadBuf.toString());

    // Helper to build a mutated V3 archive file
    const makeMutatedV3 = (filePath, mutate) => {
      const e = { ...meta.entries[0] };
      const raw = fs.readFileSync(v3Good);
      const dataStart = e.entryOffset + 4 + Buffer.byteLength(e.name);
      const body = Buffer.from(raw.subarray(0, meta.trailerOffset));
      mutate(body, e, dataStart);
      const trailer = OmniArchiveV3._buildTrailer([e], body.length);
      fs.writeFileSync(filePath, Buffer.concat([body, trailer]));
    };

    const readStreamErr = (fp) =>
      new Promise((resolve) => {
        const rs = OmniArchiveV3.readEntryStream(fp, 'data.bin', { highWaterMark: 4 });
        rs.on('data', () => {});
        rs.on('error', (err) => resolve(err));
        rs.on('end', () => resolve(null));
      });

    // 1) chunk sha256 mismatch
    const fBadChunkSha = path.join(TMP, 'v3_bad_chunk_sha.omni');
    makeMutatedV3(fBadChunkSha, (body, e, dStart) => {
      body[dStart + 8] ^= 0xff;
    });
    assert.throws(() => OmniArchiveV3.readEntryBufferSync(fBadChunkSha, 'data.bin'), /sha256 mismatch/);

    // 2) valid chunk sha256 over corrupt compressed bytes -> inflate failed
    const fBadInflate = path.join(TMP, 'v3_bad_inflate.omni');
    makeMutatedV3(fBadInflate, (body, e, dStart) => {
      const storedLen = Number(body.readBigUInt64BE(dStart));
      body[dStart + 8] ^= 0xff;
      const newHash = crypto
        .createHash('sha256')
        .update(body.subarray(dStart + 8, dStart + 8 + storedLen))
        .digest();
      newHash.copy(body, dStart + 8 + storedLen);
    });
    assert.throws(() => OmniArchiveV3.readEntryBufferSync(fBadInflate, 'data.bin'), /inflate failed/);
    const errInf = await readStreamErr(fBadInflate);
    assert(errInf && /inflate failed/.test(errInf.message));

    // 3) wrong chunkCount
    const fBadCount = path.join(TMP, 'v3_bad_count.omni');
    makeMutatedV3(fBadCount, (body, e) => {
      e.chunkCount = 9;
    });
    assert.throws(() => OmniArchiveV3.readEntryBufferSync(fBadCount, 'data.bin'), /chunk count/);
    assert(/chunk count/.test((await readStreamErr(fBadCount)).message));

    // 4) wrong rawLength
    const fBadLen = path.join(TMP, 'v3_bad_len.omni');
    makeMutatedV3(fBadLen, (body, e) => {
      e.rawLength = 999;
    });
    assert.throws(() => OmniArchiveV3.readEntryBufferSync(fBadLen, 'data.bin'), /byte count/);
    assert(/byte count/.test((await readStreamErr(fBadLen)).message));

    // 5) wrong whole-entry sha256
    const fBadEntrySha = path.join(TMP, 'v3_bad_entry_sha.omni');
    makeMutatedV3(fBadEntrySha, (body, e) => {
      e.entrySha256 = '0'.repeat(64);
    });
    assert.throws(() => OmniArchiveV3.readEntryBufferSync(fBadEntrySha, 'data.bin'), /whole-entry sha256/);
    assert(/whole-entry sha256/.test((await readStreamErr(fBadEntrySha)).message));

    // 6) truncated chunk frame (trailing extra byte in entryLength)
    const fTruncFrame = path.join(TMP, 'v3_trunc_frame.omni');
    const rawGood = fs.readFileSync(v3Good);
    const e0 = { ...meta.entries[0] };
    const bodyExt = Buffer.concat([rawGood.subarray(0, meta.trailerOffset), Buffer.from([1, 2])]);
    e0.entryLength += 2;
    fs.writeFileSync(fTruncFrame, Buffer.concat([bodyExt, OmniArchiveV3._buildTrailer([e0], bodyExt.length)]));
    assert.throws(() => OmniArchiveV3.readEntryBufferSync(fTruncFrame, 'data.bin'), /truncated chunk frame/);
    assert(/truncated chunk frame/.test((await readStreamErr(fTruncFrame)).message));
  });

  check('stenographer_supervisor: processQuery intents, proposeToolCall, evaluateProposal, executeTool', async () => {
    const reg = new EngineRegistry();
    reg.registerAdapter({
      domain: 'plant',
      describeCapabilities: () => ({ supportedOperations: ['calculate_steam_properties'] }),
      execute: async (req) => ({
        status: 'COMPLETED',
        outputData: { pressurePa: req.parameters.pressurePa },
        toJSON: () => ({ status: 'COMPLETED' })
      })
    });
    reg.registerAdapter({
      domain: 'optics',
      describeCapabilities: () => ({ supportedOperations: ['trace_polarization'] }),
      execute: async () => ({ status: 'COMPLETED', outputData: {} })
    });
    reg.registerAdapter({
      domain: 'pdm',
      describeCapabilities: () => ({ supportedOperations: ['compute_bom_rollup'] }),
      execute: async () => ({ status: 'COMPLETED', outputData: {} })
    });
    reg.registerAdapter({
      domain: 'cad',
      describeCapabilities: () => ({
        supportedOperations: [
          'evaluate_nurbs',
          'intersect_nurbs_ssi',
          'solve_variational_sketch',
          'solve_assembly_mates',
          'boolean_subtract',
          'boolean_union',
          'apply_edge_blend'
        ]
      }),
      execute: async () => ({ status: 'COMPLETED', outputData: {} })
    });
    reg.registerAdapter({
      domain: 'cae',
      describeCapabilities: () => ({ supportedOperations: ['linear_elastic_3d', 'mesh_planar_polygon_2d'] }),
      execute: async () => ({ status: 'COMPLETED', outputData: {} })
    });
    reg.registerAdapter({
      domain: 'aerospace',
      describeCapabilities: () => ({ supportedOperations: ['calculate_engine_performance'] }),
      execute: async () => ({ status: 'COMPLETED', outputData: {} })
    });
    reg.registerAdapter({
      domain: 'custom',
      describeCapabilities: () => ({ supportedOperations: ['dotless_op'] }),
      execute: async () => ({ status: 'FAILED', error: { message: 'sim failed' } })
    });

    const sup = new StenographerSupervisor({ engineRegistry: reg });

    assert.throws(() => new LedgerEntry({ index: 0, type: 'T', payload: {}, timestamp: 'now' }), OmniError);
    const le = new LedgerEntry({ index: 0, type: 'T', payload: {}, timestamp: 'now', hmacSecret: 'k' });
    assert.strictEqual(le.prevHash, '0'.repeat(64));

    const prompts = [
      'robotics trajectory',
      'robotics urdf',
      'optics polarization',
      'pdm bom rollup',
      'cad nurbs intersect',
      'cad nurbs surface',
      'cad sketch constraint',
      'cad assembly mate',
      'cad boolean subtract',
      'cad boolean union',
      'cad fillet 5mm',
      'cae solve delaunay polygon',
      'aerospace rocket nozzle',
      'plant distillation flash'
    ];
    for (const prompt of prompts) {
      const res = sup.processQuery({ prompt, projectRevision: '3', projectId: 'P1' });
      assert.strictEqual(res.success, true);
      assert(res.proposalId);
    }

    assert.strictEqual(sup.processQuery({ prompt: 'optics grating', projectRevision: '3' }).status, 'UNAVAILABLE');
    assert.strictEqual(
      sup.processQuery({ prompt: 'optics polarization', projectRevision: 'bad' }).status,
      'INPUT_REQUIRED'
    );

    assert.strictEqual(sup.processQuery('').success, false);
    assert.strictEqual(sup.processQuery({ prompt: 'project status', projectRevision: 1 }).success, true);
    assert.strictEqual(sup.processQuery({ prompt: 'domain capabilities' }).success, true);

    // Propose with ToolProposal instance + mismatched approval class + bad revision
    const tp = new ToolProposal({
      toolName: 'plant.calculate_steam_properties',
      approvalClass: ToolApprovalClass.COMPUTE_JOB,
      originatingProjectRevision: 1
    });
    assert.strictEqual(sup.proposeToolCall(tp), tp);

    const tpBadClass = new ToolProposal({
      toolName: 'plant.calculate_steam_properties',
      approvalClass: ToolApprovalClass.READ_ONLY,
      originatingProjectRevision: 1
    });
    assert.throws(() => sup.proposeToolCall(tpBadClass), OmniError);
    assert.throws(
      () =>
        new ToolProposal({
          toolName: 'plant.calculate_steam_properties',
          approvalClass: ToolApprovalClass.COMPUTE_JOB,
          originatingProjectRevision: 0
        }),
      OmniError
    );
    assert.throws(
      () =>
        sup.proposeToolCall({
          toolName: 'plant.calculate_steam_properties',
          approvalClass: ToolApprovalClass.COMPUTE_JOB,
          originatingProjectRevision: 0
        }),
      OmniError
    );

    // evaluateProposal forms
    const p1 = sup.proposeToolCall({ toolName: 'plant.calculate_steam_properties', originatingProjectRevision: 1 });
    sup.evaluateProposal({ id: p1.id, approved: true, comment: 'ok', reviewer: 'bob' });
    const p2 = sup.proposeToolCall({ toolName: 'plant.calculate_steam_properties', originatingProjectRevision: 1 });
    sup.evaluateProposal(p2.id, 'TRUE', '', '');
    const p3 = sup.proposeToolCall({ toolName: 'plant.calculate_steam_properties', originatingProjectRevision: 1 });
    sup.evaluateProposal(p3.id, 'FALSE');
    const p4 = sup.proposeToolCall({ toolName: 'plant.calculate_steam_properties', originatingProjectRevision: 1 });
    sup.evaluateProposal(p4.id, 'REJECTED');

    // executeTool via registry (pressureMPa -> pressurePa)
    const pPlant = sup.proposeToolCall({
      toolName: 'plant.calculate_steam_properties',
      args: { pressureMPa: 2.5 },
      originatingProjectRevision: 1
    });
    sup.evaluateProposal(pPlant.id, true);
    const execPlant = await sup.executeTool(pPlant.id);
    assert.strictEqual(execPlant.result.pressurePa, 2.5e6);

    // executeTool via robotics adapter (success + unsupported op)
    const pRobOk = sup.proposeToolCall({
      toolName: 'robotics.solve_kinematics',
      args: { operation: 'forward_kinematics', preset: 'PUMA_560', q: [0, 0, 0, 0, 0, 0] },
      originatingProjectRevision: 1
    });
    sup.evaluateProposal(pRobOk.id, true);
    const execRob = await sup.executeTool(pRobOk.id);
    assert.strictEqual(execRob.success, true);

    const pRobBad = sup.proposeToolCall({
      toolName: 'robotics.solve_kinematics',
      args: { operation: 'bad_op' },
      originatingProjectRevision: 1
    });
    sup.evaluateProposal(pRobBad.id, true);
    await assert.rejects(() => sup.executeTool(pRobBad.id), OmniError);

    // executeTool with dotless tool & non-COMPLETED status
    sup.registerTool(
      new ToolDefinition({
        name: 'dotless_op',
        description: 'Custom dotless test operation',
        approvalClass: ToolApprovalClass.COMPUTE_JOB
      })
    );
    const pDotless = sup.proposeToolCall({ toolName: 'dotless_op', originatingProjectRevision: 1 });
    sup.evaluateProposal(pDotless.id, true);
    await assert.rejects(() => sup.executeTool(pDotless.id), /did not complete/);

    // Tamper ledger and verify
    sup.ledger[0] = { ...sup.ledger[0], hash: 'tampered' };
    const ver = sup.processQuery({ prompt: 'verify ledger' });
    assert.strictEqual(ver.integrity.valid, false);
    assert(ver.assistantMessage.includes('TAMPERED'));
  });

  // =========================================================================
  // 7. ROBOTICS & CONTROLS
  // =========================================================================
  check('robotics_engine_adapter: aliases, modified_dh, prismatic, non-convergence, validation errors', async () => {
    const adapter = new RoboticsEngineAdapter();
    await assert.rejects(() => adapter.execute(null), OmniError);

    // FK with prismatic joint + targetPose object + modified_dh
    const fkRes = await adapter.execute(
      new JobRequest({
        domain: 'robotics',
        operation: 'forward_kinematics',
        parameters: {
          dhTable: [
            { a: 0, alpha: 0, d: 0.5, theta: 0, type: 'revolute', convention: 'modified' },
            { a: 0.5, alpha: 0, d: 0, theta: 0, type: 'prismatic', convention: 'modified' }
          ],
          jointAnglesRad: [0.2, 0.3],
          targetPose: { position: [0.5, 0.1, 0.5] }
        }
      })
    );
    assert.strictEqual(fkRes.status, 'COMPLETED');

    // IK with initialGuess + options + failure on unreachable target
    await assert.rejects(
      () =>
        adapter.execute(
          new JobRequest({
            domain: 'robotics',
            operation: 'inverse_kinematics',
            parameters: {
              preset: 'PUMA_560',
              initialGuess: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1],
              targetPose: { position: [50, 50, 0] },
              options: { maxIterations: 3, positionTolerance: 1e-9, orientationTolerance: 1e-9, damping: 0.05 }
            }
          })
        ),
      OmniError
    );

    // Inverse dynamics with linkInertias alias (PUMA_560 6-DOF)
    const linkInertia = { mass: 1, com: [0.1, 0, 0], inertia: [0.1, 0.1, 0.1] };
    const idRes = await adapter.execute(
      new JobRequest({
        domain: 'robotics',
        operation: 'inverse_dynamics',
        parameters: {
          preset: 'PUMA_560',
          jointAnglesRad: [0.1, 0.2, 0, 0, 0, 0],
          qd: [0, 0, 0, 0, 0, 0],
          qdd: [0, 0, 0, 0, 0, 0],
          linkInertias: Array.from({ length: 6 }, () => ({ ...linkInertia })),
          gravity: [0, 0, -9.81],
          externalWrench: [0, 0, 0, 0, 0, 0]
        }
      })
    );
    assert.strictEqual(idRes.status, 'COMPLETED');

    // Trajectory plan with qStart/qEnd/T aliases
    const trRes = await adapter.execute(
      new JobRequest({
        domain: 'robotics',
        operation: 'trajectory_plan',
        parameters: {
          qStart: [0, 0],
          qEnd: [0.5, 0.5],
          T: 1.0,
          steps: 5
        }
      })
    );
    assert.strictEqual(trRes.status, 'COMPLETED');

    // Collision check with q0/qf aliases + solid with toTriangles
    const colRes = await adapter.execute({
      jobId: 'job-rob-col',
      domain: 'robotics',
      operation: 'collision_check',
      parameters: {
        preset: 'PUMA_560',
        q0: [0, 0, 0, 0, 0, 0],
        qf: [0.2, 0.2, 0, 0, 0, 0],
        obstacles: [
          {
            solid: {
              toTriangles: () => [
                [
                  [10, 10, 10],
                  [11, 10, 10],
                  [10, 11, 10]
                ]
              ]
            }
          }
        ]
      }
    });
    assert.strictEqual(colRes.status, 'COMPLETED');
  });

  check('serial_manipulator_kinematics: parseURDF edge cases, FK PoE, presets', () => {
    const jsonUrdf = JSON.stringify({
      name: 'JsonBot',
      links: [{ name: 'base' }, { name: 'l1' }],
      joints: [
        {
          name: 'j1',
          type: 'fixed',
          parent: 'base',
          child: 'l1',
          origin: { xyz: [0.5, 0, 0], rpy: [0, 0, 0] },
          limit: { min: -1, max: 1 }
        }
      ]
    });
    const parsedJson = SerialManipulatorEngine.parseURDF(jsonUrdf);
    assert.strictEqual(parsedJson.dof, 1);

    const weirdXml = `
      <robot>
        <link />
        <link name="b"/>
        <link name="l1"/>
        <joint><parent link="b"/><child link="l1"/><axis xyz="0 0 0"/></joint>
      </robot>`;
    const parsedWeird = SerialManipulatorEngine.parseURDF(weirdXml);
    assert.strictEqual(parsedWeird.joints[0].name, 'joint_1');

    assert.throws(
      () =>
        SerialManipulatorEngine.parseURDF(
          '<robot><link name="a"><inertial><mass value="1"/></inertial></link></robot>'
        ),
      /incomplete inertial/
    );
    assert.throws(
      () =>
        SerialManipulatorEngine.parseURDF(
          '<robot><link name="a"/><joint name="j"><limit lower="bad"/></joint></robot>'
        ),
      /invalid limit/
    );

    const poeRes = SerialManipulatorEngine.forwardKinematics(
      {
        screwAxes: [[0, 0, 1, 0, 0, 0]],
        homeTransform: [
          [1, 0, 0, 1],
          [0, 1, 0, 0],
          [0, 0, 1, 0],
          [0, 0, 0, 1]
        ],
        jointAngles: [Math.PI / 2]
      },
      undefined,
      'poe'
    );
    assert(poeRes.position);
    assert.throws(() => SerialManipulatorEngine.forwardKinematics([], []), /cannot be empty/);
    assert.throws(() => SerialManipulatorEngine.forwardKinematics({ joints: [{}] }, []), /non-empty dhTable/);
    assert(SerialManipulatorEngine.resolveKinematicChain('PUMA_560').length === 6);
    assert.throws(() => SerialManipulatorEngine.resolveKinematicChain('unknown_robot'), /Unknown manipulator preset/);
  });

  check('collision_checks: 3D/2D triangle intersection, meshCollision, distance primitives', () => {
    // Parallel non-coplanar
    assert.strictEqual(
      trianglesIntersect([0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1]).collided,
      false
    );
    // Separated along crossing line (lo > hi)
    assert.strictEqual(
      trianglesIntersect([0, 0, 0], [1, 0, 0], [0, 1, 0], [5, -1, -1], [5, 1, -1], [5, 0, 1]).collided,
      false
    );
    // Coplanar non-overlapping in YZ plane (k=0) and XZ plane (k=1)
    assert.strictEqual(
      trianglesIntersect([0, 0, 0], [0, 1, 0], [0, 0, 1], [0, 5, 5], [0, 6, 5], [0, 5, 6]).coplanar,
      true
    );
    assert.strictEqual(
      trianglesIntersect([0, 0, 0], [1, 0, 0], [0, 0, 1], [5, 0, 5], [6, 0, 5], [5, 0, 6]).coplanar,
      true
    );
    // Coplanar edge-crossing overlap
    assert.strictEqual(
      trianglesIntersect([0, 0, 0], [2, 0, 0], [1, 2, 0], [0, 1, 0], [2, 1, 0], [1, -1, 0]).collided,
      true
    );

    // Trigger internal pointInTriangleBarycentric denom < 1e-300 and outside-triangle checks via segmentTriangleDistanceSq
    assert.strictEqual(
      segmentTriangleDistanceSq(
        [0, 0, 1],
        [0, 0, -1],
        [
          [0, 0, 0],
          [0, 0, 0],
          [0, 0, 0]
        ]
      ).sqDist,
      0
    );
    assert(
      segmentTriangleDistanceSq(
        [5, 5, 1],
        [5, 5, -1],
        [
          [0, 0, 0],
          [1, 0, 0],
          [0, 1, 0]
        ]
      ).sqDist > 0
    );
    assert.strictEqual(
      segmentTriangleDistanceSq(
        [0, 0, 5],
        [0, 0, 1],
        [
          [0, 0, 0],
          [1, 0, 0],
          [0, 1, 0]
        ]
      ).sqDist,
      1
    );
    assert.strictEqual(
      meshCollision(
        [
          [
            [0, 0, 0],
            [1, 0, 0],
            [0, 1, 0]
          ]
        ],
        [
          [
            [0.5, 0.5, 1],
            [1.5, 0.5, 1],
            [0.5, 1.5, 1]
          ]
        ],
        { returnDetails: false }
      ),
      false
    );
    assert.strictEqual(
      meshCollision(
        [
          [
            [0, 0, 0],
            [1, 0, 0],
            [0, 1, 0]
          ]
        ],
        [
          [
            [0.5, 0.5, 1],
            [1.5, 0.5, 1],
            [0.5, 1.5, 1]
          ]
        ],
        { returnDetails: true }
      ).phase,
      'broadphase'
    );
    assert.deepStrictEqual(toVec3({ 0: 1, 1: 2, 2: 3 }), [1, 2, 3]);
    assert.throws(() => normalizeTriangle([1, 2]), /triangle must be/);
    assert.strictEqual(testPrimitiveVsObstacles({ type: 'sphere', center: [10, 10, 10], radius: 0.1 }, []).hit, false);
    assert.throws(() => checkRobotPath([{ a: 1, alpha: 0, d: 0, theta: 0 }], [0], [0.5], []), /non-empty array/);
    assert.strictEqual(checkRobotPath([{ a: 1, alpha: 0, d: 0, theta: 0 }], [0], [0.5], [{ triangles: [] }]), null);
  });

  check('controls_engine_adapter: FMI callbacks, state-space D/abort, MPC, EKF defaults', async () => {
    const adapter = new ControlsEngineAdapter();

    const blk = await adapter.execute(
      new JobRequest({
        domain: 'controls',
        operation: 'simulate_block_diagram',
        parameters: {
          blocks: [{ type: 'source_step', name: 'S', params: { stepTime: 0, initialValue: 0, finalValue: 1 } }]
        }
      })
    );
    assert.strictEqual(blk.status, 'COMPLETED');

    const ssOk = await adapter.execute(
      new JobRequest({
        domain: 'controls',
        operation: 'solve_state_space',
        parameters: { A: [[-1]], B: [[1]], C: [[1]], D: [[0.5]], u: [2], tEnd: 0.05, dt: 0.01 }
      })
    );
    assert.strictEqual(ssOk.status, 'COMPLETED');

    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      () =>
        adapter.execute(
          new JobRequest({
            domain: 'controls',
            operation: 'solve_state_space',
            parameters: { A: [[-1]], B: [[1]], C: [[1]], D: [[0]] }
          }),
          () => {},
          ac.signal
        ),
      OmniError
    );

    const fmiRes = await adapter.execute({
      jobId: 'job-fmi-cb',
      domain: 'controls',
      operation: 'fmi_cosimulation',
      parameters: {
        stopTime: 0.04,
        stepSize: 0.02,
        adaptiveStep: true,
        fmus: [
          {
            instanceName: 'F1',
            hasDirectFeedthrough: true,
            variables: [
              { name: 'u', vr: 0, causality: 'input', initial: 0 },
              { name: 'y', vr: 1, causality: 'output', initial: 0 }
            ],
            doStep: function () {
              return true;
            }
          },
          {
            instanceName: 'F2',
            hasDirectFeedthrough: true,
            variables: [
              { name: 'u', vr: 0, causality: 'input', initial: 0 },
              { name: 'y', vr: 1, causality: 'output', initial: 0 }
            ],
            stepFn: () => true
          }
        ],
        connections: [
          { fromSlave: 'F1', toSlave: 'F2', fromVr: 1, toVr: 0 },
          { fromSlave: 'F2', toSlave: 'F1', fromVr: 1, toVr: 0 }
        ]
      }
    });
    assert.strictEqual(fmiRes.status, 'COMPLETED');
    assert.strictEqual(fmiRes.outputData.hasAlgebraicLoop, true);

    const mpcRes = await adapter.execute(
      new JobRequest({
        domain: 'controls',
        operation: 'solve_mpc',
        parameters: {
          A: [[1]],
          B: [[1]],
          C: [[1]],
          Rdelta: [0.05],
          deltaUMax: [2.0],
          initialControl: [0.1]
        }
      })
    );
    assert.strictEqual(mpcRes.status, 'COMPLETED');

    const ekfRes = await adapter.execute(
      new JobRequest({ domain: 'controls', operation: 'estimate_ekf', parameters: {} })
    );
    assert.strictEqual(ekfRes.status, 'COMPLETED');
  });

  // =========================================================================
  // 8. AEROSPACE, EDA & WORKER POOL
  // =========================================================================
  check('nasa_rocket_propulsion & aerospace_engine_adapter: shock/CFD/nozzle/turbopump/6DOF', async () => {
    const rocket = new NasaRocketPropulsion();
    // _doubleWedgeShockExpansion: alpha > delta (leeward expansion), detached shock, turning <= 0
    assert(rocket._doubleWedgeShockExpansion(3.0, 1.4, 0.15, 0.05, 1.0, 1e5, 5e5, 1.0).cl > 0);
    assert(rocket._doubleWedgeShockExpansion(3.0, 1.4, -0.1, 0.05, 1.0, 1e5, 5e5, 1.0).surfacePressuresPa);
    assert.strictEqual(rocket._doubleWedgeShockExpansion(1.1, 1.4, 0.4, 0.1, 1.0, 1e5, 5e5, 1.0).success, false);
    assert.strictEqual(rocket._doubleWedgeShockExpansion(1.2, 1.4, 0.0, 0.3, 1.0, 1e5, 5e5, 1.0).success, false);

    assert.strictEqual(
      rocket.runAerospaceCFD({ machNumber: 2, wedgeHalfAngleDeg: 5, chordM: 1, altitudeM: 200000 }).success,
      false
    );
    assert.strictEqual(rocket.compileRocketNozzle({ chamberPressurePa: 5e6, expansionRatio: 10 }).success, false);
    assert.throws(() => solveNozzleExitMach(1e20, 1.4), RangeError);
    assert.strictEqual(solveObliqueShockBeta(0.5, 0.1, 1.4), null);
    assert(Number.isNaN(obliqueShockState(2.0, 0.1, 0.01, 1.4).M2));
    assert(Number.isNaN(inversePrandtlMeyerFunction(10, 1.4)));

    assert.strictEqual(rocket.solveEquilibriumComposition(3.4, 1e7).success, false);
    assert.strictEqual(rocket.solveNozzleExpansion(10, -1).success, false);

    const adapter = new AerospaceEngineAdapter();
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      () =>
        adapter.execute(
          new JobRequest({ domain: 'aerospace', operation: 'evaluate_combustion', parameters: {} }),
          () => {},
          ac.signal
        ),
      OmniError
    );

    const badReq = [
      { operation: 'regenerative_cooling', parameters: { enginePerformance: { success: false }, coolant: {} } },
      { operation: 'turbopump_analysis', parameters: { enginePerformance: { success: false }, cooling: {}, pump: {} } },
      {
        operation: 'compile_rocket_nozzle',
        parameters: { chamberPressureBar: -1, expansionRatio: 5, throatRadiusM: 0.1 }
      },
      { operation: 'run_aerospace_cfd', parameters: { machNumber: 2, wedgeHalfAngleDeg: -1, chordM: 1 } },
      {
        operation: 'calculate_orbital_transfer',
        parameters: { r1Meters: 7e6, r2Meters: 8e6, biElliptic: true, rA: 5e6 }
      },
      { operation: 'six_dof_sim', parameters: { initialState: {}, massKg: -1 } }
    ];
    for (const b of badReq) {
      await assert.rejects(() => adapter.execute(new JobRequest({ domain: 'aerospace', ...b })), OmniError);
    }

    const tpRes = await adapter.execute(
      new JobRequest({
        domain: 'aerospace',
        operation: 'turbopump_analysis',
        parameters: {
          throatDiameterM: 0.12,
          chamberPressureBar: 100,
          expansionRatio: 16,
          propellantType: 'LOX_LH2',
          ofRatio: 6,
          coolantPressureDropPa: 2e6,
          turbopumpProps: {
            fuelDensityKgM3: 70.85,
            oxidizerDensityKgM3: 1141,
            fuelPumpEfficiency: 0.72,
            oxidizerPumpEfficiency: 0.75,
            injectorPressureDropPa: 1.5e6,
            oxidizerAdditionalPressureDropPa: 0.5e6,
            fuelPumpSpeedRPM: 30000,
            oxidizerPumpSpeedRPM: 15000,
            fuelImpellerTipSpeedM_s: 350,
            oxidizerImpellerTipSpeedM_s: 200,
            turbineEfficiency: 0.78,
            oxidizerTankPressurePa: 4e5,
            oxidizerVaporPressurePa: 1e5,
            oxidizerNpshRequiredM: 8,
            turbineInletTempK: 900,
            turbinePressureRatio: 1.8,
            inputSourceDescription: 'branch-gap33 explicit test inputs'
          }
        }
      })
    );
    assert.strictEqual(tpRes.status, 'COMPLETED');
  });

  check('camera_board_pdn_routing: solvePdn, pairs, thermal, LDO, and FDM error paths', () => {
    const board = new CameraBoardPdnRouting();
    assert.throws(() => board.solvePdn({ analogLoadA: -1 }), RangeError);
    assert.throws(() => board.solvePdn({ nodeCount: 2 }), RangeError);
    const pdn6 = board.solvePdn({ nodeCount: 6, analogLoadA: 0.01, coreLoadA: 0.02, ioLoadA: 0.01 });
    assert(pdn6.warnings.length > 0);

    const pairs1 = board.evaluateDifferentialPairs({ pairCount: 1, tolerancePct: 10 });
    assert.strictEqual(pairs1.pairs[0].id, 'mipi-clock');
    assert.throws(() => board.solvePairGeometry({ targetOhm: 0 }), RangeError);
    assert.throws(() => board.solvePairGeometry({ targetOhm: 5000 }), RangeError);
    assert.throws(() => fdmCoupledPairZdiff({ region: 'bad', hUm: 10, wUm: 10, sUm: 10, er: 4 }), RangeError);
    assert.throws(
      () =>
        fdmCoupledPairZdiff({
          region: 'rigid-microstrip',
          hUm: 100,
          wUm: 60,
          sUm: 60,
          er: 4.2,
          fineNodeBudget: 20,
          maxIters: 1
        }),
      RangeError
    );

    const therm = board.thermalBudget();
    assert(therm.junctionTempC > 45);
    const ldo = board.evaluateLdoNoise({ density: 50 });
    assert(ldo.uVrms > 0);
  });

  check('liberty_sta_signoff: computeSynthesisSignoff all endpoints, port-launch, error paths', () => {
    assert.strictEqual(LibertySTASignoffEngine.computeSynthesisSignoff(null).status, 'unavailable');
    assert.strictEqual(
      LibertySTASignoffEngine.computeSynthesisSignoff({ success: true, gates: [] }).status,
      'unavailable'
    );
    assert.strictEqual(
      LibertySTASignoffEngine.computeSynthesisSignoff({
        success: true,
        gates: [{ id: 'G1', cell: 'BAD_CELL', inputs: {}, output: 'y' }]
      }).status,
      'unavailable'
    );
    assert.strictEqual(
      LibertySTASignoffEngine.computeSynthesisSignoff({
        success: true,
        gates: [{ id: 'G1', cell: 'INV', inputs: { A: 'a' }, output: 'y' }]
      }).status,
      'unavailable'
    );

    const resOpts = LibertySTASignoffEngine.computeSynthesisSignoff(makeSimpleClockedSynthesis(), {
      clockPeriodNs: 5.0,
      clockSkewNs: 0.1,
      inputSlewNs: 0.03,
      wireCapPfPerSink: 0.001,
      setupConstraintNs: 0.1,
      holdConstraintNs: 0.04
    });
    assert.strictEqual(resOpts.status, 'computed');

    // Primary-output endpoint (no capture DFF)
    const poSyn = {
      success: true,
      inputs: ['d'],
      outputs: ['q_out'],
      gates: [
        { id: 'D1', cell: 'DFF', inputs: { CLK: 'clk' }, output: 'n1' },
        { id: 'I1', cell: 'INV', inputs: { A: 'n1' }, output: 'q_out' }
      ]
    };
    assert.strictEqual(LibertySTASignoffEngine.computeSynthesisSignoff(poSyn).endpoint.kind, 'primary-output');

    // Port-launched path with/without forceHoldCheck
    const portSyn = {
      success: true,
      inputs: ['a', 'b'],
      outputs: ['y'],
      gates: [
        { id: 'A1', cell: 'AND2', inputs: { A: 'a', B: 'b' }, output: 'y' },
        { id: 'D_IDLE', cell: 'DFF', inputs: { D: 'unconnected', CLK: 'clk' }, output: 'unused' }
      ]
    };
    const pNoHold = LibertySTASignoffEngine.computeSynthesisSignoff(portSyn);
    assert.strictEqual(pNoHold.pathLaunch, 'primary-input');
    assert.strictEqual(pNoHold.hold.status, 'needs-input-delay-constraint');
    const pForceHold = LibertySTASignoffEngine.computeSynthesisSignoff(portSyn, { forceHoldCheck: true });
    assert.strictEqual(pForceHold.holdConstraintApplies, true);

    // No endpoint & un-reconstructable critical path
    assert.strictEqual(
      LibertySTASignoffEngine.computeSynthesisSignoff({
        success: true,
        inputs: [],
        outputs: [],
        gates: [{ id: 'D1', cell: 'DFF', inputs: { D: 'missing', CLK: 'clk' }, output: 'q' }]
      }).status,
      'unavailable'
    );
    assert.strictEqual(
      LibertySTASignoffEngine.computeSynthesisSignoff({
        success: true,
        inputs: ['a'],
        outputs: ['a'],
        gates: [{ id: 'D1', cell: 'DFF', inputs: { D: 'missing', CLK: 'clk' }, output: 'q' }]
      }).status,
      'unavailable'
    );

    assert.throws(() => LibertyTableLookup.interpolate2D(null, 0.01, 0.001), TypeError);
    assert.strictEqual(
      typeof LibertyTableLookup.interpolate2D(
        {
          index1: [0.01, 0.01],
          index2: [0.001, 0.001],
          values: [
            [1, 1],
            [1, 1]
          ]
        },
        0.05,
        0.01
      ),
      'number'
    );
    assert(LibertySTASignoffEngine.analyzeSignoffPath({ cells: [{ delayNs: 0.1 }] }).nominalDelayNs >= 0);
  });

  check('eda_engine_adapter: nonlinear transient ground/Newton failure & execute variants', async () => {
    const adapter = new EDAEngineAdapter();

    // Nonlinear transient with diode/MOSFET/L/V touching ground node '0' and defaults
    const nlRes = await adapter.execute(
      new JobRequest({
        domain: 'eda',
        operation: 'simulate_spice_transient',
        parameters: {
          tStop: 2e-5,
          dt: 1e-5,
          components: [
            { type: 'V', id: 'V1', nPlus: '1', nMinus: '0', dcValue: 3.3 },
            { type: 'R', id: 'R1', n1: '1', n2: '2', value: 1000 },
            { type: 'D', id: 'D1', anode: '2', cathode: '0' },
            { type: 'M', id: 'M1', drain: '2', gate: '1', source: '0' },
            { type: 'L', id: 'L1', n1: '2', n2: '0', value: 1e-3 },
            { type: 'C', id: 'C1', n1: '2', n2: '0', value: 1e-9 },
            { type: 'I', id: 'I1', nFrom: '1', nTo: '0' }
          ]
        }
      })
    );
    assert.strictEqual(nlRes.status, 'COMPLETED');

    // Unsupported transient component
    await assert.rejects(
      () =>
        adapter.execute(
          new JobRequest({
            domain: 'eda',
            operation: 'simulate_spice_transient',
            parameters: { components: [{ type: 'X', id: 'X1' }] }
          })
        ),
      OmniError
    );

    // analyze_ir_drop & calculate_electromigration validation branches
    await assert.rejects(
      () =>
        adapter.execute(
          new JobRequest({
            domain: 'eda',
            operation: 'analyze_ir_drop',
            parameters: {
              vdd: 1.0,
              maxDropThresholdPercent: -1,
              metalThickness: 1e-6,
              padNodeIds: [],
              currentLoads: []
            }
          })
        ),
      OmniError
    );
    await assert.rejects(
      () =>
        adapter.execute(
          new JobRequest({
            domain: 'eda',
            operation: 'analyze_ir_drop',
            parameters: {
              vdd: 1.0,
              maxDropThresholdPercent: 5,
              metalThickness: 1e-6,
              padNodeIds: null,
              currentLoads: []
            }
          })
        ),
      OmniError
    );
    await assert.rejects(
      () =>
        adapter.execute(
          new JobRequest({
            domain: 'eda',
            operation: 'calculate_electromigration',
            parameters: { currentDensity: 1e5, tempC: 85, model: null }
          })
        ),
      OmniError
    );

    const dcRes = await adapter.execute(
      new JobRequest({
        domain: 'eda',
        operation: 'simulate_spice_dc',
        parameters: {
          components: [
            { type: 'V', id: 'V1', nPlus: '1', nMinus: '0', dcValue: 5 },
            { type: 'R', id: 'R1', n1: '1', n2: '2', value: 1000 },
            { type: 'M', id: 'M1', drain: '2', gate: '1', source: '0', w: 1e-6, l: 1e-6, kp: 1e-3, vth: 0.7 }
          ]
        }
      })
    );
    assert.strictEqual(dcRes.status, 'COMPLETED');
  });

  check('worker_pool: ExperimentalCalculationQueue kernels, SAB fallback, PersistentWorkerPool lifecycle', async () => {
    const queue = new ExperimentalCalculationQueue();
    const echo = await queue.dispatch('ECHO_TEST', {});
    assert.strictEqual(echo.result.echo, 'ok');

    await assert.rejects(() =>
      queue.dispatch('SPARSE_CHOLESKY', {
        n: 2,
        entries: [
          [0, 0, 2],
          [1, 1, 2]
        ],
        b: [2, 4]
      })
    );

    await assert.rejects(
      () =>
        queue.dispatch('PCG_SOLVE', {
          A: [
            [4, 1],
            [1, 3]
          ],
          b: [1, 2]
        }),
      /does not support/
    );

    const varRes = await queue.dispatch('VARIATIONAL_SOLVE', {
      points: [
        { id: 'a', x: 0, y: 0, fixed: true },
        { id: 'b', x: 2, y: 0 }
      ],
      constraints: [{ type: 'distance', point1: 'a', point2: 'b', value: 1 }]
    });
    assert(varRes.result);

    const { SparseMatrixCSR } = require('../src/core/math/sparse_cholesky');
    const csr = new SparseMatrixCSR(2, 2);
    csr.addEntry(0, 0, 4);
    csr.addEntry(0, 1, 1);
    csr.addEntry(1, 0, 1);
    csr.addEntry(1, 1, 3);
    csr.finalize();
    const ooc = await queue.dispatch('OUT_OF_CORE_SPARSE', {
      A: csr,
      b: new Float64Array([1, 2]),
      options: { blockSize: 1 }
    });
    assert(ooc.result);

    await assert.rejects(() => queue.dispatch('WASM_SIMD_BLAS', { operation: 'unknown' }), /Unsupported/);

    // SAB fallback when SharedArrayBuffer throws
    const poolSabErr = new PersistentWorkerPool({ maxWorkers: 1 });
    createdPools.push(poolSabErr);
    const origSAB = global.SharedArrayBuffer;
    try {
      global.SharedArrayBuffer = class {
        constructor() {
          throw new Error('blocked');
        }
      };
      assert(queue.allocateSharedBuffer(16) instanceof ArrayBuffer);
      assert(poolSabErr.allocateSharedBuffer(16) instanceof ArrayBuffer);
      assert.throws(() => poolSabErr.allocateSharedFloat64Array(4), OmniError);
      assert.throws(() => poolSabErr._prepareSharedPayload({ v: new Float64Array(4) }), OmniError);
    } finally {
      global.SharedArrayBuffer = origSAB;
      await poolSabErr.terminateAll();
    }

    // PersistentWorkerPool SAB execution + _onWorkerMessage + _replaceWorker + terminateAll with active task
    const pool = new PersistentWorkerPool({ maxWorkers: 1, useSharedArrayBuffer: true });
    createdPools.push(pool);
    const sabRes = await pool.dispatch('ECHO_TEST', { message: 'sab', vec: new Float64Array([1, 2]) });
    assert.strictEqual(sabRes.result.echo, 'sab');

    // Non-cloneable payload hits postMessage error path
    await assert.rejects(() => pool.dispatch('ECHO_TEST', { fn: () => {} }), OmniError);

    // Direct message/complete edge branches
    const slot = pool.workers[0];
    pool._onWorkerMessage(slot, null);
    pool._completeTask(slot, { id: 'mismatch' }, { computeTimeMs: 0 });
    pool._handleTaskTimeout({ busy: false }, { id: 'x' });

    const activeP = pool.dispatch('ECHO_TEST', { delayMs: 5000 }).catch((e) => e);
    const queuedP = pool.dispatch('ECHO_TEST', { message: 'q' }).catch((e) => e);
    await pool.terminateAll();
    pool._failPool(new Error('already closing'));
    const [rAct, rQ] = await Promise.all([activeP, queuedP]);
    assert(rAct instanceof Error && rQ instanceof Error);

    // Restart-limit pool failure
    const poolFail = new PersistentWorkerPool({ maxWorkers: 1 });
    createdPools.push(poolFail);
    const fSlot = poolFail.workers[0];
    fSlot.restartCount = 100;
    assert.strictEqual(poolFail._replaceWorker(fSlot, true), false);
    await poolFail.terminateAll();
  });

  // =========================================================================
  // 9. CAE: FVM NAVIER STOKES 3D, INTERACTIVE CAD-TO-FEA, DELAUNAY, CONTACT FEM
  // =========================================================================
  check('fvm_navier_stokes_3d: projection, LTS, wall-relax, HLLC/Roe/AUSM, MRF, wall-law & error guards', () => {
    // 1. Global-dt with projection + sponge + ramp + twoLayerAllYPlus + wallWakeLaw + wallFunctionVelocityFixed
    const fvmProj = new FVMNavierStokes3D({
      projection: true,
      outflowSpongeLength: 0.05,
      outflowSpongeStrength: 50,
      wallDragRampLength: 0.05,
      twoLayerAllYPlus: true,
      wallWakeLaw: true,
      wallFunctionVelocityFixed: true,
      omegaMRF: { x: 0, y: 0, z: 2 }
    });
    fvmProj.createBoxDomain(4, 3, 1, 0.2, 0.05, 0.02, 1.1);
    assert.strictEqual(fvmProj.step(20, 1, 'hllc').stepCount, 1);

    // 2. LTS + steadyImplicitWallRelax + projection + twoLayerAllYPlus + wallFunctionVelocityFixed
    const fvmLts = new FVMNavierStokes3D({
      localTimeStepping: true,
      steadyImplicitWallRelax: true,
      steadyImplicitWallRelaxOmega: 0.3,
      steadyImplicitWallRelaxMaxCorrection: 2,
      projection: true,
      outflowSpongeLength: 0.05,
      wallDragRampLength: 0.05,
      twoLayerAllYPlus: true,
      wallFunctionVelocityFixed: true,
      omegaMRF: { x: 0, y: 0, z: 2 }
    });
    fvmLts.createBoxDomain(4, 3, 1, 0.2, 0.05, 0.02);
    assert.strictEqual(fvmLts.step(20, 1, 'hllc').stepCount, 1);

    // 3. LTS without projection + roe
    const fvmLtsRoe = new FVMNavierStokes3D({
      localTimeStepping: true,
      projection: false,
      outflowSpongeLength: 0.05,
      wallDragRampLength: 0.05,
      wallFunctionVelocityFixed: true,
      omegaMRF: { x: 0, y: 0, z: 2 }
    });
    fvmLtsRoe.createBoxDomain(4, 3, 1, 0.2, 0.05, 0.02);
    assert.strictEqual(fvmLtsRoe.step(20, 1, 'roe').stepCount, 1);

    // Zero-RHS + pressure floor + velCap branches on projection
    for (const c of fvmProj.cells) {
      c.u = 0;
      c.v = 0;
      c.w = 0;
      c.p = 101325;
    }
    fvmProj.applyPressureProjection(1e-4, 0);
    fvmLts.applyLocalPressureProjection(new Float64Array(fvmLts.cells.length).fill(1e-4), 0);

    fvmProj.cells[0].u = 500;
    fvmProj.cells[0].p = 100;
    fvmProj.applyPressureProjection(1e-4, 1);
    assert(fvmProj.cells[0].p >= 0.2 * 101325 - 1e-6);

    fvmLts.cells[0].u = 500;
    fvmLts.cells[0].p = 100;
    fvmLts.applyLocalPressureProjection(new Float64Array(fvmLts.cells.length).fill(1e-4), 1);

    // HLLC 4 regions + AUSM+ supersonic |M|>=1 + MRF zero
    const nX = { x: 1, y: 0, z: 0 };
    assert(
      fvmProj.solveHLLCRiemannFlux(
        { u: 800, v: 0, w: 0, rho: 1.2, p: 1e5 },
        { u: 800, v: 0, w: 0, rho: 1.2, p: 1e5 },
        nX,
        1
      ).massFlux > 0
    );
    assert(
      fvmProj.solveHLLCRiemannFlux(
        { u: -800, v: 0, w: 0, rho: 1.2, p: 1e5 },
        { u: -800, v: 0, w: 0, rho: 1.2, p: 1e5 },
        nX,
        1
      ).massFlux < 0
    );
    assert(
      fvmProj.solveHLLCRiemannFlux(
        { u: 0, v: 0, w: 0, rho: 1.2, p: 1e5 },
        { u: -50, v: 0, w: 0, rho: 1.2, p: 2e5 },
        nX,
        1
      ).massFlux < 0
    );
    assert(
      fvmProj.solveAUSMPlusFlux(
        { u: 600, v: 0, w: 0, rho: 1.2, p: 1e5 },
        { u: -600, v: 0, w: 0, rho: 1.2, p: 1e5 },
        nX,
        1
      ).scheme === 'ausm_plus'
    );
    const fvmNoMrf = new FVMNavierStokes3D();
    assert.deepStrictEqual(
      fvmNoMrf.computeMRFSource({ centroid: { x: 0, y: 0, z: 0 }, u: 1, v: 0, w: 0, rho: 1, volume: 1 }),
      { fx: 0, fy: 0, fz: 0 }
    );

    // Wall friction error & regime paths
    assert.throws(
      () => fvmNoMrf._wallFrictionState({ id: 0, rho: -1, wallDistance: 0.01, u: 1, v: 0, w: 0 }),
      OmniError
    );
    assert.throws(
      () => fvmNoMrf._wallFrictionState({ id: 0, rho: 1, wallDistance: 0.01, u: 1e308, v: 1e308, w: 0 }),
      OmniError
    );
    const subRes = fvmProj._wallFrictionStateAllYPlus(
      { id: 0, rho: 1.2, wallDistance: 0.01, u: 0.01, v: 0, w: 0 },
      0.01,
      1.5e-5,
      0.01
    );
    assert.strictEqual(subRes.regime, 'viscous_sublayer');
    const bufRes = fvmProj._wallFrictionStateAllYPlus(
      { id: 0, rho: 1.2, wallDistance: 0.001, u: 2.0, v: 0, w: 0 },
      0.001,
      1.5e-5,
      2.0
    );
    assert.strictEqual(bufRes.regime, 'buffer_layer');
    const logRes = fvmProj._wallFrictionStateAllYPlus(
      { id: 0, rho: 1.2, wallDistance: 0.01, u: 15.0, v: 0, w: 0 },
      0.01,
      1.5e-5,
      15.0
    );
    assert.strictEqual(logRes.regime, 'log_law');
    assert.throws(
      () =>
        fvmProj._wallFrictionStateAllYPlus(
          { id: 0, rho: 1.2, wallDistance: 0.01, u: 10, v: 0, w: 0 },
          0.01,
          1.5e-5,
          Infinity
        ),
      OmniError
    );

    // SST & diffusion failure guards
    fvmNoMrf.createBoxDomain(2, 2, 1, 0.1, 0.1, 0.1);
    fvmNoMrf.cells[0].rho = -1;
    assert.throws(() => fvmNoMrf.prepareSSTTurbulence(), OmniError);
    fvmNoMrf.cells[0].rho = 1.2;
    fvmNoMrf.cells[0].nut = -1;
    assert.throws(() => fvmNoMrf.estimateMaximumDiffusionRate(), OmniError);
  });

  check('interactive_cad_to_fea: sanitization, missing face nodes, and deformed surface mesh', () => {
    assert.strictEqual(solveInteractiveCadFea({ bounds: { min: [0, NaN, 0], max: [1, 1, 1] } }).success, false);
    assert.strictEqual(solveInteractiveCadFea({ ...buildValidBoxMeshSpec(), divisions: ['bad', 2, 2] }).success, false);
    assert.strictEqual(
      solveInteractiveCadFea({ ...buildValidBoxMeshSpec(), material: { E: 2e11, nu: 0.9 } }).success,
      false
    );
    assert.strictEqual(
      solveInteractiveCadFea({ ...buildValidBoxMeshSpec(), material: { E: 2e11, nu: 0.3, yieldStress: -1 } }).success,
      false
    );

    const spec = buildValidBoxMeshSpec();
    delete spec.divisions;
    spec.material = { E: 2e11 };
    spec.boundaryConditions.unshift(null);
    const okRes = solveInteractiveCadFea(spec);
    assert.strictEqual(okRes.success, true);

    const noNodesSpec = buildValidBoxMeshSpec();
    noNodesSpec.boundaryConditions[1].planeOffset = 999;
    assert.strictEqual(solveInteractiveCadFea(noNodesSpec).success, false);

    const surfCustom = extractDeformedSurfaceMesh(okRes, { alpha: 5 });
    assert.strictEqual(surfCustom.success, true);
    const surfFail = extractDeformedSurfaceMesh({ success: true, nodes: [0, 0, 0], elements: [], u: [0, 0, 0] });
    assert.strictEqual(surfFail.success, false);
  });

  check('delaunay_constrained_2d: flipRecover, cavityRecover, boundaryChains, interiorPoints', () => {
    const mesher = new DelaunayConstrained2D();
    const pts = [
      { id: 0, x: 0, y: 0 },
      { id: 1, x: 2, y: 0 },
      { id: 2, x: 2, y: 2 },
      { id: 3, x: 0, y: 2 }
    ];
    // Diagonal 0-2 present -> flipRecover returns true immediately
    const tris1 = [
      { a: 0, b: 1, c: 2 },
      { a: 0, b: 2, c: 3 }
    ];
    assert.strictEqual(mesher._flipRecover(tris1, pts, 0, 2), true);
    // Midpoint outside tris -> false
    assert.strictEqual(
      mesher._flipRecover(tris1, [...pts, { id: 4, x: 10, y: 10 }, { id: 5, x: 12, y: 10 }], 4, 5),
      false
    );
    // Cavity recover empty cavity -> false
    assert.strictEqual(
      mesher._cavityRecover(tris1, [...pts, { id: 4, x: 10, y: 10 }, { id: 5, x: 11, y: 10 }], 4, 5),
      false
    );
    // Boundary chains missing endpoint -> null
    assert.strictEqual(mesher._boundaryChains([[0, 1]], 0, 5), null);
    assert.strictEqual(
      mesher._boundaryChains(
        [
          [0, 1],
          [1, 2]
        ],
        0,
        2
      ),
      null
    );
    // Triangulation with holes and collinear points
    const triPoly = mesher.triangulatePolygon(
      [
        [0, 0],
        [5, 0],
        [10, 0],
        [10, 10],
        [0, 10]
      ],
      [
        [
          [3, 3],
          [6, 3],
          [6, 6],
          [3, 6]
        ]
      ],
      { interiorSpacing: 4, interiorPoints: [[1.5, 1.5]] }
    );
    assert(triPoly.triangles.length > 0);
  });

  check('contact_fem_3d: trilinear, stabilization, 300+ DOF Schur contact, DenseSolver & BandedCholesky', () => {
    const preFem = new ContactFEM3D({ E: 1e9, nu: 0.3, elementFormulation: 'trilinear' });
    assert.strictEqual(preFem.contactPressures(), null);
    assert.throws(() => new ContactFEM3D({ E: 1e9, nu: 0.3, elementFormulation: 'bad' }), RangeError);

    // Zero-volume degenerate hex8 check
    const degFem = new ContactFEM3D({ E: 1e9, nu: 0.3 });
    for (let i = 0; i < 8; i++) degFem.addNode(0, 0, 0);
    degFem.addHex([0, 1, 2, 3, 4, 5, 6, 7]);
    degFem.fixNode(0, true, true, true);
    assert.throws(() => degFem.solve(), /degenerate Jacobian/);

    // 300+ DOF mesh (5x5x3 = 6*6*4 = 144 nodes -> 432 DOFs!) with Schur path + regularization + springs
    const fem = new ContactFEM3D({
      E: 1e7,
      nu: 0.3,
      penalty: 1e9,
      regularization: 1e-6,
      stabilizationSprings: [{ nodeId: 0, axis: 0 }],
      stabilizationScale: 1e-5,
      elementFormulation: 'trilinear',
      maxAugmentedIterations: 20,
      tolerance: 1e-3,
      uTolerance: 1e-3
    });
    const nx = 6,
      ny = 6,
      nz = 4;
    const nodeIdx = (ix, iy, iz) => (iz * ny + iy) * nx + ix;
    for (let iz = 0; iz < nz; iz++) {
      for (let iy = 0; iy < ny; iy++) {
        for (let ix = 0; ix < nx; ix++) {
          fem.addNode(ix, iy, iz);
        }
      }
    }
    for (let iz = 0; iz < nz - 1; iz++) {
      for (let iy = 0; iy < ny - 1; iy++) {
        for (let ix = 0; ix < nx - 1; ix++) {
          const n000 = nodeIdx(ix, iy, iz);
          const n100 = nodeIdx(ix + 1, iy, iz);
          const n110 = nodeIdx(ix + 1, iy + 1, iz);
          const n010 = nodeIdx(ix, iy + 1, iz);
          const n001 = nodeIdx(ix, iy, iz + 1);
          const n101 = nodeIdx(ix + 1, iy, iz + 1);
          const n111 = nodeIdx(ix + 1, iy + 1, iz + 1);
          const n011 = nodeIdx(ix, iy + 1, iz + 1);
          fem.addHex([n000, n100, n110, n010, n001, n101, n111, n011]);
        }
      }
    }
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        fem.fixNode(nodeIdx(ix, iy, 0), true, true, true);
      }
    }
    fem.fixNode(nodeIdx(0, 0, 0), false, false, true);
    fem.fixNode(nodeIdx(0, 0, 0), true, true, true);
    fem.applyNodalLoad(nodeIdx(2, 2, nz - 1), 0, 0, -1e3);
    fem.addContactPair({ slave: nodeIdx(2, 2, 1), master: nodeIdx(2, 2, 2), normalAxis: 2, area: 1.0 });

    const sol1 = fem.solve();
    assert(sol1.dofCount >= 300);
    // Second solve hits _factorCache reuse
    const sol2 = fem.solve();
    assert(sol2.solverExecuted);

    // BandedCholesky.get & DenseSolver row-pivot
    const bc = new BandedCholesky(3, 2);
    bc.add(0, 1, 5);
    assert.strictEqual(bc.get(0, 1), 5);
    assert.strictEqual(bc.get(2, 0), 0);
    assert.strictEqual(bc.get(0, 2), 0);

    const ds = new DenseSolver(2);
    ds.add(0, 1, 1);
    ds.add(1, 0, 2);
    ds.add(1, 1, 1);
    ds.factorize();
    const x = ds.solve([1, 3]);
    assert(Math.abs(x[0] - 1) < 1e-9 && Math.abs(x[1] - 1) < 1e-9);
  });

  // =========================================================================
  // RUNNER & CLEANUP
  // =========================================================================
  try {
    for (const task of tasks) {
      let timeoutId;
      try {
        await Promise.race([
          task(),
          new Promise((_, reject) => {
            timeoutId = setTimeout(() => reject(new Error('check exceeded 60s budget')), 60000);
          })
        ]);
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
      }
    }
  } finally {
    // Restore global channelRegistry and occSolidRegistry
    defineHandlerModule.channelRegistry.clear();
    for (const [k, v] of savedRegistry) defineHandlerModule.channelRegistry.set(k, v);
    cadIpcMod.occSolidRegistry.clear();
    for (const [k, v] of savedOccSolids) cadIpcMod.occSolidRegistry.set(k, v);

    // Terminate any worker pools / clusters cleanly
    for (const p of createdPools) {
      try {
        await p.terminateAll();
      } catch (_) {}
    }
    try {
      await Promise.resolve(shutdownSharedLocalCluster?.());
    } catch (_) {}
    try {
      await GPUParallelPCGSolver.releaseSharedWorkerPools();
    } catch (_) {}
    try {
      fs.rmSync(TMP, { recursive: true, force: true });
    } catch (_) {}
  }

  console.log(`\n  Branch-gap batch 33 (Core & IPC): ${passedTests}/${totalTests} passed, ${failedTests} failed\n`);
  return { total: totalTests, passed: passedTests, failed: failedTests };
}

module.exports = { runBranchGap33CoreIpcTests };

if (require.main === module) {
  runBranchGap33CoreIpcTests().then(
    (stats) => process.exit(stats.failed > 0 ? 1 : 0),
    (err) => {
      console.error(err);
      process.exit(1);
    }
  );
}
