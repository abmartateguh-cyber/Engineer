/**
 * OmniEng Browser IPC Bridge Polyfill.
 *
 * Automatically detects whether OmniEng is running inside Electron (native)
 * or in a standard web browser (Chrome, Safari, Firefox, Edge, iPad).
 *
 * In browser mode:
 * - Transparently maps `window.electronAPI.invoke(channel, ...args)` to HTTP POST /api/ipc.
 * - Exposes full `window.omniEngAPI`, `window.omnieng`, and `window.electronAPI` parity with preload.js.
 * - Enables full workstation functionality without native desktop wrappers.
 */

'use strict';

(function () {
  const isElectron = !!(window.process && window.process.type) || !!window.omniEngAPI;
  if (isElectron) {
    console.log('[OmniEng Bridge] Running in native Electron environment.');
    return;
  }

  console.log('[OmniEng Bridge] Running in Web Workstation mode; initializing HTTP IPC bridge.');
  window.__OMNI_WEB_BRIDGE__ = true;

  let sessionToken = null;
  let sessionPromise = null;

  async function ensureSessionToken(forceRefresh = false) {
    if (sessionToken && !forceRefresh) return sessionToken;
    if (sessionPromise && !forceRefresh) return sessionPromise;
    sessionPromise = (async () => {
      try {
        const res = await fetch('/api/session', { method: 'GET' });
        if (res.ok) {
          const data = await res.json();
          sessionToken = data.token || null;
        }
      } catch (_) {
        sessionToken = null;
      } finally {
        sessionPromise = null;
      }
      return sessionToken;
    })();
    return sessionPromise;
  }

  function uint8ToBase64(bytes) {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  function encodeBinaryPayloads(value, seen = new WeakSet()) {
    if (value === null || typeof value !== 'object') return value;
    if (value instanceof Uint8Array) {
      return { __omniBinaryBase64: uint8ToBase64(value) };
    }
    if (value instanceof ArrayBuffer) {
      return { __omniBinaryBase64: uint8ToBase64(new Uint8Array(value)) };
    }
    if (ArrayBuffer.isView(value)) {
      return {
        __omniBinaryBase64: uint8ToBase64(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))
      };
    }
    if (seen.has(value)) return value;
    seen.add(value);
    if (Array.isArray(value)) {
      return value.map((item) => encodeBinaryPayloads(item, seen));
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = encodeBinaryPayloads(v, seen);
    }
    return out;
  }

  async function callServerIpc(channel, args, multiArg = false, retryOn401 = true) {
    try {
      const token = await ensureSessionToken();
      const response = await fetch('/api/ipc', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-OmniEng-Channel': channel,
          ...(token ? { 'X-OmniEng-Session': token } : {})
        },
        body: JSON.stringify({ channel, args: encodeBinaryPayloads(args), multiArg })
      });

      if (response.status === 401 && retryOn401) {
        sessionToken = null;
        await ensureSessionToken(true);
        return callServerIpc(channel, args, multiArg, false);
      }

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({
          error: { message: `HTTP ${response.status} ${response.statusText}` }
        }));
        throw new Error(errorData.error?.message || `IPC Call Failed: ${channel}`);
      }

      return await response.json();
    } catch (err) {
      console.error(`[Web IPC Error] ${channel}:`, err);
      throw err;
    }
  }

  const DEFAULT_BLOCK_DIAGRAM_UNITS = Object.freeze({
    tEnd: Object.freeze({ unit: 's', dimension: 'time' }),
    dt: Object.freeze({ unit: 's', dimension: 'time' }),
    signal: Object.freeze({ unit: '1', dimension: 'dimensionless' }),
    stepTime: Object.freeze({ unit: 's', dimension: 'time' }),
    sourceFrequency: Object.freeze({ unit: 'Hz', dimension: 'frequency' }),
    gain: Object.freeze({ unit: '1', dimension: 'dimensionless' }),
    pid: Object.freeze({
      kp: Object.freeze({ unit: '1', dimension: 'dimensionless' }),
      ki: Object.freeze({ unit: 's^-1', dimension: 'frequency' }),
      kd: Object.freeze({ unit: 's', dimension: 'time' }),
      initialState: Object.freeze({ unit: 's', dimension: 'time' }),
      limits: Object.freeze({ unit: '1', dimension: 'dimensionless' })
    }),
    layout: Object.freeze({ unit: 'px', dimension: 'display-coordinate' })
  });

  function invokeChannel(channel, ...args) {
    const multiArg = args.length > 1;
    const payload = args.length === 1 ? args[0] : multiArg ? args : undefined;
    return callServerIpc(channel, payload, multiArg);
  }

  // Universal electronAPI shim (matching preload.js)
  window.electronAPI = {
    invoke: invokeChannel,
    on: () => {},
    removeListener: () => {},
    cad: {
      solveSlvsConstraints: (params) => invokeChannel('cad:solve-slvs-constraints', params),
      executeOccBrepOperation: (params) => invokeChannel('cad:execute-occ-brep-operation', params)
    },
    plant: {
      getAsmePipingCatalog: (params) => invokeChannel('plant:get-asme-piping-catalog', params),
      generatePiping3DGeometry: (params) => invokeChannel('plant:generate-piping-3d-geometry', params),
      runCaesarStressAnalysis: (params) => invokeChannel('plant:run-caesar-stress-analysis', params),
      exportPCF: (params) => invokeChannel('plant:export-pcf', params)
    },
    hpc: {
      generateSlurmBatchScript: (params) => invokeChannel('hpc:generate-slurm-batch-script', params),
      generateOpenfoamCase: (params) => invokeChannel('hpc:generate-openfoam-case', params),
      generateCalculixCase: (params) => invokeChannel('hpc:generate-calculix-case', params),
      parseSolverTelemetry: (params) => invokeChannel('hpc:parse-solver-telemetry', params)
    }
  };

  // Complete 194-method channel mapping matching preload.js (+ CAD/electronAPI aliases)
  const METHOD_TO_CHANNEL = {
    // Consumer Electronics
    solveDropTest: 'omni:solve-drop-test',
    solveThermal: 'omni:solve-thermal',

    // Semiconductor & EDA
    synthesizeVerilog: 'omni:synthesize-verilog-with-options',
    runDRC: 'omni:run-drc',
    runLVS: 'omni:run-lvs',

    // Drone & Aerospace
    solveCFD: 'omni:solve-cfd',
    solvePropellerThrust: 'omni:solve-propeller',
    simulateDrone: 'omni:simulate-drone',
    solveNasaRocket: 'omni:solve-nasa-rocket',
    solveCryogenicLoading: 'omni:solve-cryogenic-loading',
    simulateAsiIgnition: 'omni:simulate-asi-ignition',
    getRocketFeatureTree: 'omni:get-rocket-feature-tree',
    getNasaSpacecraftSpec: 'omni:get-nasa-spacecraft-spec',

    // Oil & Gas
    solveHYSYSFlash: 'omni:solve-hysys-flash',
    simulateDistillation: 'omni:simulate-distillation',
    evaluatePipingStress: 'omni:evaluate-piping-stress',

    // Universal CAD & Dynamic Systems
    createCadPrimitive: 'omni:create-cad-primitive',
    simulateBlockDiagram: 'omni:simulate-block-diagram',

    // OmniAI Co-Pilot & Extensibility
    processAIPrompt: 'omni:ai-process-prompt',
    aiTrainSurrogate: 'omni:ai-train-surrogate',
    aiPredictSurrogate: 'omni:ai-predict-surrogate',
    aiGradientCheck: 'omni:ai-gradient-check',

    // Digital Camera & Silicon CIS
    simulateCmosSensor: 'omni:simulate-cmos-sensor',
    runHardwareIsp: 'omni:run-hardware-isp',
    evaluateCameraPdn: 'omni:evaluate-camera-pdn',

    // Flight Spacecraft & Launch Vehicle
    solveNasaCeaEquilibrium: 'omni:solve-nasa-cea-equilibrium',
    solveRegenerativeThrustChamber: 'omni:solve-regenerative-thrust-chamber',
    simulateHypersonicTps: 'omni:simulate-hypersonic-tps',
    solveGfoldLanding: 'omni:solve-gfold-landing',
    propagateOrbitalTrajectory: 'omni:propagate-orbital-trajectory',
    designSpaceshipVehicle: 'omni:design-spaceship-vehicle',
    simulateEarthToMoonMission: 'omni:simulate-earth-to-moon-mission',

    // Community Samples & Project Data
    getCommunitySamples: 'omni:get-community-samples',
    exportCADOBJ: 'omni:export-cad-obj',

    // Cloud-Native HPC Cluster
    getClusterStatus: 'omni:get-cluster-status',
    setMembership: 'omni:set-membership',
    submitHPCJob: 'omni:submit-hpc-job',

    // Engineering Verification & Audit Report
    generateAuditReport: 'omni:generate-audit-report',

    // Engineering Materials Database
    getMaterialsList: 'omni:get-materials-list',
    materialsCatalogQuery: 'omni:materials-catalog-query',
    computeInertia: 'omni:compute-inertia',
    computeCuboidMassProperties: 'omni:compute-cuboid-mass-properties',

    // Advanced Transient Dynamics & Frequency Analysis
    solveTransientDrop: 'omni:solve-transient-drop',
    solveBode: 'omni:solve-bode',

    // Interactive CAD-to-CAE bridge
    interactiveTet10Fea: 'omni:interactive-tet10-fea',

    // Advanced Chemical Process Thermodynamics
    getVLEEnvelope: 'omni:get-vle-envelope',
    getColumnProfile: 'omni:get-column-profile',

    // Camera Lens Optics & Optomechanics
    solveOptics: 'omni:solve-optics',
    traceRays: 'omni:trace-rays',
    getLensPrescription: 'omni:get-lens-prescription',
    solveSkewOptics: 'omni:solve-skew-optics',
    getCameraLensMaster: 'omni:get-camera-lens-master',

    // CAD, EDA and Process IPC methods
    exportSTEP: 'omni:export-step',
    exportGerber: 'omni:export-gerber',
    solveSpiceCircuit: 'omni:solve-spice-circuit',
    solveFlowsheet: 'omni:solve-flowsheet',

    // Universal Usability & Archive & Wizard APIs
    packageOmniArchive: 'omni:package-omni-archive',
    loadOmniArchive: 'omni:load-omni-archive',
    runDesignWizard: 'omni:run-design-wizard',
    selfHealDesign: 'omni:self-heal-design',

    // Project Lifecycle, Atomic Persistence & Undo/Redo
    newProject: 'omni:new-project',
    saveProject: 'omni:save-project',
    openProject: 'omni:open-project',
    undoProjectCommand: 'omni:undo',
    redoProjectCommand: 'omni:redo',
    getProjectHistory: 'omni:get-project-history',
    recordProjectCommand: 'omni:record-project-command',
    getProjectSummary: 'omni:get-project-summary',

    // CAD Geometry & Modeling APIs
    evaluateNurbs: 'omni:evaluate-nurbs',
    intersectBasicNurbs: 'omni:intersect-basic-nurbs-ssi',
    applyEdgeBlend: 'omni:apply-edge-blend',
    solveAssemblyMates: 'omni:solve-assembly-mates',
    generateDraftingSheet: 'omni:generate-drafting-sheet',

    // Structural Mechanics & Fluid Multiphysics APIs
    meshDelaunay3D: 'omni:mesh-delaunay-3d',
    solveContinuumPlasticity3D: 'omni:solve-continuum-plasticity-3d',
    solveFvmCFD3D: 'omni:solve-fvm-cfd-3d',

    // Semiconductor EDA & High-Order Optics APIs
    evaluateAsphericOptics: 'omni:evaluate-aspheric-optics',
    evaluateThinFilmCoating: 'omni:evaluate-thin-film-coating',
    synthesizeSystemVerilog: 'omni:synthesize-system-verilog',
    synthesizeClockTree: 'omni:synthesize-clock-tree',
    solveBsim4Vtc: 'omni:solve-bsim4-vtc',

    // Controls, Chemical-Process & Industrial APIs
    scheduleMultiRate: 'omni:schedule-multi-rate',
    solveAlgebraicLoop: 'omni:solve-algebraic-loop',
    synthesizeLQR: 'omni:synthesize-lqr',
    autocodeController: 'omni:autocode-controller',
    queryDipprDatabase: 'omni:query-dippr-database',
    solveVlleFlash: 'omni:solve-vlle-flash',
    solveMeshDistillation: 'omni:solve-mesh-distillation',
    solveWaterHammerMOC: 'omni:solve-water-hammer-moc',
    exportGdsii: 'omni:export-gdsii',
    importGdsii: 'omni:import-gdsii',
    evaluateOpticalThermalSoak: 'omni:evaluate-optical-thermal-soak',
    solveMPC: 'omni:solve-mpc',

    // Master Implementation Plan 2.0 APIs
    intersectNurbsSSI: 'omni:intersect-nurbs-ssi',
    unfoldSheetMetal: 'omni:unfold-sheet-metal',
    evaluateGDT: 'omni:evaluate-gdt',
    solveSparseCholesky: 'omni:solve-sparse-cholesky',
    solveGenericSparse: 'omni:solve-generic-sparse',
    solveRadauIIA: 'omni:solve-radau-iia',
    computeShellMITC4: 'omni:compute-shell-mitc4',
    computeBeamTimoshenko: 'omni:compute-beam-timoshenko',
    evaluateCompositeCLPT: 'omni:evaluate-composite-clpt',
    stepSimpleCFD: 'omni:step-simple-cfd',
    runMcmmSTA: 'omni:run-mcmm-sta',
    extractPex3D: 'omni:extract-pex-3d',
    evaluateWavefrontPSF: 'omni:evaluate-wavefront-psf',
    simulateSimscapeDAE: 'omni:simulate-simscape-dae',
    evaluateMcdcCoverage: 'omni:evaluate-mcdc-coverage',
    flashPengRobinson: 'omni:flash-peng-robinson',
    rateTemaHeatExchanger: 'omni:rate-tema-heat-exchanger',
    sizeApi520PRV: 'omni:size-api520-prv',
    runFmiCoSimulation: 'omni:run-fmi-cosimulation',

    // Compatibility API methods
    solveVariationalSketch: 'omni:solve-variational-sketch',
    healCadGeometry: 'omni:heal-cad-geometry',
    optimizeOpticalDLS: 'omni:optimize-optical-dls',
    evaluateASMEVIIIDiv2: 'omni:evaluate-asme-viii-div2',
    visualDiffCAD: 'omni:visual-diff-cad',
    rollupEBOM: 'omni:rollup-ebom',
    computeCadValidationProperties: 'omni:compute-cad-validation-properties',

    // WASM, GPU & WebGPU Solver APIs
    solveWasmSparseMultifrontal: 'omni:solve-wasm-sparse-multifrontal',
    solveGpuParallelPCG: 'omni:solve-gpu-parallel-pcg',
    solveWebGPUCFDPoisson: 'omni:solve-webgpu-cfd-poisson',

    // Security, Fasteners, LOD, Audit & Keymaps
    securityValidateInput: 'omni:security-validate-input',
    vaultEncryptProject: 'omni:vault-encrypt-project',
    vaultDecryptProject: 'omni:vault-decrypt-project',
    getStandardFastener: 'omni:get-standard-fastener',
    getOutOfCoreLOD: 'omni:get-out-of-core-lod',
    auditRecordAction: 'omni:audit-record-action',
    getKeymapProfiles: 'omni:get-keymap-profiles',
    getAcceleratorInfo: 'omni:get-accelerator-info',

    // Flagship Domain Depth & Compute Host
    solveContactMechanics3D: 'omni:solve-contact-mechanics-3d',
    importZmxOptics: 'omni:import-zmx-optics',
    submitComputeJob: 'omni:submit-compute-job',
    cancelComputeJob: 'omni:cancel-compute-job',
    getComputeTelemetry: 'omni:get-compute-telemetry',
    runVVBenchmarks: 'omni:run-vv-benchmarks',

    // Domain Compatibility API methods
    cadExtrudeProfile: 'omni:cad-extrude-profile',
    cadRevolveProfile: 'omni:cad-revolve-profile',
    cadShellBody: 'omni:cad-shell-body',
    camGenerateToolpath: 'omni:cam-generate-toolpath',
    caeNonlinearLargeDeflection: 'omni:cae-nonlinear-large-deflection',
    edaPlaceAndRoute: 'omni:eda-place-and-route',
    plantNrtlActivity: 'omni:plant-nrtl-activity',

    // Experimental CAE Simulation APIs
    meshHybridPrismTet: 'omni:mesh-hybrid-prism-tet',
    solveTransonicRiemann: 'omni:solve-transonic-riemann',
    solveFeaHEX20: 'omni:solve-fea-hex20',
    solvePenaltyContact: 'omni:solve-penalty-contact',

    // Open Silicon EDA & Polarization Optics APIs
    edaSky130Pdk: 'omni:eda-sky130-pdk',
    edaParseLef: 'omni:eda-parse-lef',
    edaParseDef: 'omni:eda-parse-def',
    edaSerializeDef: 'omni:eda-serialize-def',
    tracePolarizationRay: 'omni:trace-polarization-ray',
    queryGlassCatalog: 'omni:query-glass-catalog',
    opticsGlassLookup: 'omni:optics-glass-lookup',
    runOpticalTolerancing: 'omni:run-optical-tolerancing',

    // Chemical eNRTL, AUTOSAR, Hardware Security & Headless HPC APIs
    evaluateEnrtlCO2: 'omni:evaluate-enrtl-co2',
    generateAutosarSWC: 'omni:generate-autosar-swc',
    pkcs11SignPayload: 'omni:pkcs11-sign-payload',
    pkcs11VerifySignature: 'omni:pkcs11-verify-signature',
    iamEvaluateAccess: 'omni:iam-evaluate-access',
    generateSBOM: 'omni:generate-sbom',
    meshDomainDecomposition: 'omni:mesh-domain-decomposition',
    run100GoldBenchmarks: 'omni:run-100-gold-benchmarks',

    // System & Environment
    getFeatureMaturity: 'omni:get-feature-maturity',
    getSystemInfo: 'omni:get-system-info',
    toggleWindowFullscreen: 'omni:toggle-window-fullscreen',
    isWindowFullScreen: 'omni:is-window-fullscreen',
    onWindowFullscreenChanged: 'omni:window-fullscreen-changed',

    // Stenographer Supervisor, CAS Blobs, Steam, Robotics & Aerospace
    stenographerQuery: 'omni:stenographer-query',
    stenographerGetTools: 'omni:stenographer-get-tools',
    stenographerGetProposals: 'omni:stenographer-get-proposals',
    stenographerEvaluateProposal: 'omni:stenographer-evaluate-proposal',
    stenographerExecuteTool: 'omni:stenographer-execute-tool',
    stenographerVerifyLedger: 'omni:stenographer-verify-ledger',
    addBlob: 'omni:add-blob',
    getBlob: 'omni:get-blob',
    listBlobs: 'omni:list-blobs',
    calculateSteamProperties: 'omni:calculate-steam-properties',
    generatePID: 'omni:generate-p-id',
    validateCustomPID: 'omni:pid-validate-custom',
    autoroutePID: 'omni:pid-autoroute',
    sizePidHydraulics: 'omni:pid-size-hydraulic',
    exportPidDxf: 'omni:pid-export-dxf',
    runRoboticsOperation: 'omni:run-robotics-operation',
    compileRocketNozzle: 'omni:compile-rocket-nozzle',
    runAerospaceCFD: 'omni:run-aerospace-cfd',
    calculateOrbitalTransfer: 'omni:calculate-orbital-transfer',
    generateRocketEngineMesh: 'omni:generate-rocket-engine-mesh',
    buildRocketCad: 'omni:build-rocket-cad',

    // Industrial capability route aliases
    solveStateSpaceLTI: 'omni:solve-state-space-lti',
    estimateEKF: 'omni:estimate-ekf',
    validateLifecycle: 'omni:validate-lifecycle',
    hpcExecuteLocalParallel: 'omni:hpc-execute-local-parallel',
    hpcPlanOutOfCore: 'omni:hpc-plan-out-of-core',
    hpcLocalDispatch: 'omni:hpc-local-dispatch',
    solveSparseOrdering: 'omni:solve-sparse-ordering',
    solvePcgDense: 'omni:solve-pcg-dense',
    hashArtifactSha256: 'omni:hash-artifact-sha256',
    evaluateSignalIntegrityPower: 'omni:evaluate-signal-integrity-power',
    generateMaturityReport: 'omni:generate-maturity-report',
    solveFEA: 'omni:solve-fea-hex20',
    verifyLedger: 'omni:stenographer-verify-ledger',
    getProposals: 'omni:stenographer-get-proposals',
    evaluateProposal: 'omni:stenographer-evaluate-proposal',
    executeTool: 'omni:stenographer-execute-tool'
  };

  // Channel aliases outside omniEngAPI top-level (for fallback proxy lookups such as app.js)
  const FALLBACK_ALIAS_CHANNELS = {
    solveSlvsConstraints: 'cad:solve-slvs-constraints',
    executeOccBrepOperation: 'cad:execute-occ-brep-operation'
  };

  const ZERO_ARG_METHODS = new Set([
    'getCommunitySamples',
    'getClusterStatus',
    'getMaterialsList',
    'undoProjectCommand',
    'redoProjectCommand',
    'getProjectHistory',
    'getProjectSummary',
    'getAcceleratorInfo',
    'getComputeTelemetry',
    'run100GoldBenchmarks',
    'getFeatureMaturity',
    'getSystemInfo',
    'stenographerGetTools',
    'stenographerGetProposals',
    'stenographerVerifyLedger',
    'listBlobs',
    'verifyLedger',
    'getProposals'
  ]);

  // Custom argument-packing wrappers matching preload.js
  const CUSTOM_API_METHODS = {
    synthesizeVerilog: (source, options) => invokeChannel('omni:synthesize-verilog-with-options', { source, options }),
    runDRC: (shapes, rules) => invokeChannel('omni:run-drc', { shapes, rules }),
    runLVS: (schematic, layout) => invokeChannel('omni:run-lvs', { schematic, layout }),
    createCadPrimitive: (type, params) => invokeChannel('omni:create-cad-primitive', { type, params }),
    simulateBlockDiagram: (graphData, tEnd, dt) =>
      invokeChannel('omni:simulate-block-diagram', {
        graphData,
        tEnd,
        dt,
        units: DEFAULT_BLOCK_DIAGRAM_UNITS
      }),
    processAIPrompt: (prompt, context) => invokeChannel('omni:ai-process-prompt', { prompt, context }),
    submitHPCJob: (jobType, params, ranks) => invokeChannel('omni:submit-hpc-job', { jobType, params, ranks }),
    runDesignWizard: (wizardType, inputs) => invokeChannel('omni:run-design-wizard', { wizardType, inputs }),
    selfHealDesign: (currentDesign, safetyFactor) =>
      invokeChannel('omni:self-heal-design', { currentDesign, safetyFactor }),
    importZmxOptics: (input) => {
      const content = typeof input === 'string' ? input : input?.content;
      return invokeChannel('omni:import-zmx-optics', typeof content === 'string' ? { content } : {});
    },
    submitComputeJob: (taskType, payload, options) =>
      invokeChannel('omni:submit-compute-job', { taskType, payload, options }),
    cancelComputeJob: (jobId) => invokeChannel('omni:cancel-compute-job', { jobId }),
    toggleWindowFullscreen: async () => {
      if (typeof document !== 'undefined' && document) {
        try {
          if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
            await document.exitFullscreen();
            return { isFullScreen: Boolean(document.fullscreenElement) };
          }
          if (
            document.fullscreenEnabled &&
            document.documentElement &&
            typeof document.documentElement.requestFullscreen === 'function'
          ) {
            await document.documentElement.requestFullscreen();
            return { isFullScreen: Boolean(document.fullscreenElement) };
          }
        } catch (_) {
          // Browser fullscreen denied without user activation; fall back to IPC query.
        }
      }
      return invokeChannel('omni:toggle-window-fullscreen');
    },
    isWindowFullScreen: async () => {
      if (typeof document !== 'undefined' && document && document.fullscreenElement) {
        return { isFullScreen: true };
      }
      return invokeChannel('omni:is-window-fullscreen');
    },
    onWindowFullscreenChanged: (cb) => {
      if (typeof document === 'undefined' || !document || typeof document.addEventListener !== 'function') {
        return () => {};
      }
      const listener = () => {
        try {
          if (typeof cb === 'function') {
            cb({ isFullScreen: Boolean(document.fullscreenElement) });
          }
        } catch (_) {}
      };
      document.addEventListener('fullscreenchange', listener);
      return () => document.removeEventListener('fullscreenchange', listener);
    }
  };

  const omniEngApiTarget = {};
  for (const [methodName, channel] of Object.entries(METHOD_TO_CHANNEL)) {
    if (Object.hasOwn(CUSTOM_API_METHODS, methodName)) {
      omniEngApiTarget[methodName] = CUSTOM_API_METHODS[methodName];
    } else if (ZERO_ARG_METHODS.has(methodName)) {
      omniEngApiTarget[methodName] = () => invokeChannel(channel);
    } else {
      omniEngApiTarget[methodName] = (param) => invokeChannel(channel, param);
    }
  }

  window.omniEngAPI = new Proxy(omniEngApiTarget, {
    get: (target, prop) => {
      if (Object.hasOwn(target, prop)) return target[prop];
      if (typeof prop !== 'string' || prop === 'then' || prop === 'domains') return undefined;
      if (Object.hasOwn(FALLBACK_ALIAS_CHANNELS, prop)) {
        const ch = FALLBACK_ALIAS_CHANNELS[prop];
        return (...args) => invokeChannel(ch, ...args);
      }
      return undefined;
    }
  });

  // Startup consistency check (FIP-32f): METHOD_TO_CHANNEL is the hand-maintained parity
  // table against preload.js. When an API surface is available, verify every bridged
  // method is actually materialized on it and warn once on mismatch; check only, never
  // throws. (In native Electron mode preload owns the surface and this bridge bails out
  // early, so the check runs in the web-workstation bridge it protects.)
  function verifyBridgeSurfaceConsistency() {
    if (typeof window === 'undefined' || !window.omniEngAPI) return;
    const missing = Object.keys(METHOD_TO_CHANNEL).filter(
      (methodName) => !Object.hasOwn(omniEngApiTarget, methodName)
    );
    if (missing.length > 0) {
      console.warn(
        `[OmniEng Bridge] IPC surface parity: ${missing.length} METHOD_TO_CHANNEL method(s) are not exposed on window.omniEngAPI: ${missing.join(', ')}`
      );
    }
  }
  verifyBridgeSurfaceConsistency();

  // Grouped OmniEng API namespace matching preload.js
  window.omnieng = {
    projects: {
      newProject: (params) => invokeChannel('omni:new-project', params),
      saveProject: (params) => invokeChannel('omni:save-project', params),
      openProject: (params) => invokeChannel('omni:open-project', params),
      new: (params) => invokeChannel('omni:new-project', params),
      save: (params) => invokeChannel('omni:save-project', params),
      open: (params) => invokeChannel('omni:open-project', params),
      undo: () => invokeChannel('omni:undo'),
      redo: () => invokeChannel('omni:redo'),
      getHistory: () => invokeChannel('omni:get-project-history'),
      recordCommand: (params) => invokeChannel('omni:record-project-command', params),
      getSummary: () => invokeChannel('omni:get-project-summary'),
      addBlob: (payload) => invokeChannel('omni:add-blob', payload),
      getBlob: (payload) => invokeChannel('omni:get-blob', payload),
      listBlobs: () => invokeChannel('omni:list-blobs')
    },
    jobs: {
      submit: (taskType, payload, options) => invokeChannel('omni:submit-compute-job', { taskType, payload, options }),
      cancel: (jobId) => invokeChannel('omni:cancel-compute-job', { jobId }),
      getTelemetry: () => invokeChannel('omni:get-compute-telemetry')
    },
    artifacts: {
      package: (params) => invokeChannel('omni:package-omni-archive', params),
      load: (archiveBytes) => invokeChannel('omni:load-omni-archive', archiveBytes),
      encryptVault: (params) => invokeChannel('omni:vault-encrypt-project', params),
      decryptVault: (params) => invokeChannel('omni:vault-decrypt-project', params)
    },
    domains: {
      cad: {
        createPrimitive: (type, params) => invokeChannel('omni:create-cad-primitive', { type, params }),
        evaluateNurbs: (params) => invokeChannel('omni:evaluate-nurbs', params),
        intersectNurbsSSI: (params) => invokeChannel('omni:intersect-nurbs-ssi', params),
        applyEdgeBlend: (params) => invokeChannel('omni:apply-edge-blend', params),
        solveAssemblyMates: (params) => invokeChannel('omni:solve-assembly-mates', params),
        solveVariationalSketch: (params) => invokeChannel('omni:solve-variational-sketch', params),
        healGeometry: (params) => invokeChannel('omni:heal-cad-geometry', params),
        exportSTEP: (bodyData) => invokeChannel('omni:export-step', bodyData),
        exportCADOBJ: (bodyData) => invokeChannel('omni:export-cad-obj', bodyData),
        visualDiffCAD: (params) => invokeChannel('omni:visual-diff-cad', params),
        solveSlvsConstraints: (params) => invokeChannel('cad:solve-slvs-constraints', params),
        executeOccBrepOperation: (params) => invokeChannel('cad:execute-occ-brep-operation', params)
      },
      cae: {
        solveFEA: (params) => invokeChannel('omni:solve-fea-hex20', params),
        solveDropTest: (params) => invokeChannel('omni:solve-drop-test', params),
        solveTransientDrop: (params) => invokeChannel('omni:solve-transient-drop', params),
        interactiveTet10Fea: (spec) => invokeChannel('omni:interactive-tet10-fea', spec),
        solveContinuumPlasticity3D: (params) => invokeChannel('omni:solve-continuum-plasticity-3d', params),
        solveContactMechanics3D: (params) => invokeChannel('omni:solve-contact-mechanics-3d', params),
        meshDelaunay3D: (params) => invokeChannel('omni:mesh-delaunay-3d', params),
        meshHybridPrismTet: (params) => invokeChannel('omni:mesh-hybrid-prism-tet', params)
      },
      cfd: {
        solveFvmCFD3D: (params) => invokeChannel('omni:solve-fvm-cfd-3d', params),
        stepSimpleCFD: (params) => invokeChannel('omni:step-simple-cfd', params),
        solveWebGPUCFDPoisson: (params) => invokeChannel('omni:solve-webgpu-cfd-poisson', params)
      },
      controls: {
        simulateBlockDiagram: (graphData, tEnd, dt) =>
          invokeChannel('omni:simulate-block-diagram', {
            graphData,
            tEnd,
            dt,
            units: DEFAULT_BLOCK_DIAGRAM_UNITS
          }),
        solveBode: (params) => invokeChannel('omni:solve-bode', params),
        solveMPC: (params) => invokeChannel('omni:solve-mpc', params),
        runFmiCoSimulation: (params) => invokeChannel('omni:run-fmi-cosimulation', params),
        scheduleMultiRate: (params) => invokeChannel('omni:schedule-multi-rate', params),
        solveAlgebraicLoop: (params) => invokeChannel('omni:solve-algebraic-loop', params)
      },
      robotics: {
        runRoboticsOperation: (payload) => invokeChannel('omni:run-robotics-operation', payload)
      },
      eda: {
        synthesizeVerilog: (source, options) => invokeChannel('omni:synthesize-verilog-with-options', { source, options }),
        synthesizeSystemVerilog: (params) => invokeChannel('omni:synthesize-system-verilog', params),
        runDRC: (shapes, rules) => invokeChannel('omni:run-drc', { shapes, rules }),
        runLVS: (schematic, layout) => invokeChannel('omni:run-lvs', { schematic, layout }),
        runMcmmSTA: (params) => invokeChannel('omni:run-mcmm-sta', params),
        extractPex3D: (params) => invokeChannel('omni:extract-pex-3d', params),
        solveSpiceCircuit: (netlist) => invokeChannel('omni:solve-spice-circuit', netlist),
        exportGerber: (pcbData) => invokeChannel('omni:export-gerber', pcbData),
        exportGdsii: (params) => invokeChannel('omni:export-gdsii', params),
        importGdsii: (buffer) => invokeChannel('omni:import-gdsii', buffer),
        simulateCmosSensor: (params) => invokeChannel('omni:simulate-cmos-sensor', params),
        runHardwareIsp: (params) => invokeChannel('omni:run-hardware-isp', params),
        evaluateCameraPdn: (params) => invokeChannel('omni:evaluate-camera-pdn', params)
      },
      optics: {
        solveOptics: (params) => invokeChannel('omni:solve-optics', params),
        traceRays: (params) => invokeChannel('omni:trace-rays', params),
        solveSkewOptics: (params) => invokeChannel('omni:solve-skew-optics', params),
        tracePolarizationRay: (params) => invokeChannel('omni:trace-polarization-ray', params),
        queryGlassCatalog: (params) => invokeChannel('omni:query-glass-catalog', params),
        queryGlassLookup: (params) => invokeChannel('omni:optics-glass-lookup', params),
        runOpticalTolerancing: (params) => invokeChannel('omni:run-optical-tolerancing', params)
      },
      plant: {
        solveHYSYSFlash: (params) => invokeChannel('omni:solve-hysys-flash', params),
        flashPengRobinson: (params) => invokeChannel('omni:flash-peng-robinson', params),
        simulateDistillation: (params) => invokeChannel('omni:simulate-distillation', params),
        solveMeshDistillation: (params) => invokeChannel('omni:solve-mesh-distillation', params),
        solveWaterHammerMOC: (params) => invokeChannel('omni:solve-water-hammer-moc', params),
        getVLEEnvelope: (params) => invokeChannel('omni:get-vle-envelope', params),
        plantNrtlActivity: (params) => invokeChannel('omni:plant-nrtl-activity', params),
        calculateSteamProperties: (payload) => invokeChannel('omni:calculate-steam-properties', payload),
        generatePID: (params) => invokeChannel('omni:generate-p-id', params),
        validateCustomPID: (params) => invokeChannel('omni:pid-validate-custom', params),
        autoroutePID: (params) => invokeChannel('omni:pid-autoroute', params),
        sizePidHydraulics: (params) => invokeChannel('omni:pid-size-hydraulic', params),
        exportPidDxf: (params) => invokeChannel('omni:pid-export-dxf', params),
        getAsmePipingCatalog: (params) => invokeChannel('plant:get-asme-piping-catalog', params),
        generatePiping3DGeometry: (params) => invokeChannel('plant:generate-piping-3d-geometry', params),
        runCaesarStressAnalysis: (params) => invokeChannel('plant:run-caesar-stress-analysis', params),
        exportPCF: (params) => invokeChannel('plant:export-pcf', params)
      },
      cam: {
        camGenerateToolpath: (params) => invokeChannel('omni:cam-generate-toolpath', params)
      },
      aerospace: {
        solveNasaRocket: (params) => invokeChannel('omni:solve-nasa-rocket', params),
        solvePropellerThrust: (params) => invokeChannel('omni:solve-propeller', params),
        simulateDrone: (params) => invokeChannel('omni:simulate-drone', params),
        compileRocketNozzle: (params) => invokeChannel('omni:compile-rocket-nozzle', params),
        runAerospaceCFD: (params) => invokeChannel('omni:run-aerospace-cfd', params),
        calculateOrbitalTransfer: (params) => invokeChannel('omni:calculate-orbital-transfer', params),
        generateRocketEngineMesh: (params) => invokeChannel('omni:generate-rocket-engine-mesh', params),
        buildRocketCad: (params) => invokeChannel('omni:build-rocket-cad', params),
        solveNasaCeaEquilibrium: (params) => invokeChannel('omni:solve-nasa-cea-equilibrium', params),
        solveRegenerativeThrustChamber: (params) => invokeChannel('omni:solve-regenerative-thrust-chamber', params),
        simulateHypersonicTps: (params) => invokeChannel('omni:simulate-hypersonic-tps', params),
        solveGfoldLanding: (params) => invokeChannel('omni:solve-gfold-landing', params),
        propagateOrbitalTrajectory: (params) => invokeChannel('omni:propagate-orbital-trajectory', params),
        designSpaceshipVehicle: (params) => invokeChannel('omni:design-spaceship-vehicle', params),
        simulateEarthToMoonMission: (params) => invokeChannel('omni:simulate-earth-to-moon-mission', params)
      },
      pdm: {
        rollupEBOM: (params) => invokeChannel('omni:rollup-ebom', params),
        visualDiffCAD: (params) => invokeChannel('omni:visual-diff-cad', params)
      },
      hpc: {
        getClusterStatus: () => invokeChannel('omni:get-cluster-status'),
        setMembership: (active) => invokeChannel('omni:set-membership', active),
        submitHPCJob: (jobType, params, ranks) => invokeChannel('omni:submit-hpc-job', { jobType, params, ranks }),
        localDispatch: (params) => invokeChannel('omni:hpc-local-dispatch', params),
        generateSlurmBatchScript: (params) => invokeChannel('hpc:generate-slurm-batch-script', params),
        generateOpenfoamCase: (params) => invokeChannel('hpc:generate-openfoam-case', params),
        generateCalculixCase: (params) => invokeChannel('hpc:generate-calculix-case', params),
        parseSolverTelemetry: (params) => invokeChannel('hpc:parse-solver-telemetry', params)
      }
    },
    stenographer: {
      processPrompt: (prompt, context) => invokeChannel('omni:stenographer-query', { prompt, context }),
      query: (payload) => invokeChannel('omni:stenographer-query', payload),
      getTools: () => invokeChannel('omni:stenographer-get-tools'),
      getProposals: () => invokeChannel('omni:stenographer-get-proposals'),
      evaluateProposal: (payload) => invokeChannel('omni:stenographer-evaluate-proposal', payload),
      executeTool: (payload) => invokeChannel('omni:stenographer-execute-tool', payload),
      verifyLedger: () => invokeChannel('omni:stenographer-verify-ledger')
    },
    window: {
      toggleFullscreen: () => omniEngApiTarget.toggleWindowFullscreen(),
      isFullScreen: () => omniEngApiTarget.isWindowFullScreen(),
      onFullscreenChanged: (cb) => omniEngApiTarget.onWindowFullscreenChanged(cb)
    }
  };

  console.log('[OmniEng Bridge] Web Workstation IPC Bridge successfully mounted.');
})();
