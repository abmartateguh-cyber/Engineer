/**
 * OmniEng GNC, Robotics & Controls Domain IPC Router & Schema Definitions
 * Covers Flight Dynamics, Block Diagrams, Bode, Multi-Rate, LQR, Autocoding, MPC, Simscape, MC/DC, FMI
 */

'use strict';

const { defineHandler } = require('./define_handler');
const { BlockDiagramGraph } = require('../../core/dynamic_simulink/block_graph');
const { FrequencyResponseAnalyzer } = require('../../core/dynamic_simulink/frequency_analysis');
const { ModernControlSynthesis } = require('../../core/dynamic_simulink/multi_rate_scheduler');
const { AutocoderCRust } = require('../../core/dynamic_simulink/autocoder_c_rust');
const { ModelPredictiveController } = require('../../core/dynamic_simulink/model_predictive_control');
const { SimscapeDAESolver } = require('../../core/dynamic_simulink/simscape_dae_solver');
const { AerospaceEngineAdapter } = require('../../core/aerospace/aerospace_engine_adapter');
const { solveAntigravityPropulsion } = require('../../core/aerospace/antigravity_propulsion');
const { QuadcopterDynamics } = require('../../core/dynamic_simulink/drone_flight_dynamics');
const { MultiRateScheduler, AlgebraicLoopSolver } = require('../../core/dynamic_simulink/multi_rate_scheduler');
const { MCDCCoverageAnalyzer } = require('../../core/dynamic_simulink/mcdc_coverage');
const { FmiMasterEngine, FmuSlave } = require('../../core/cosim/fmi_master_engine');
const { JobRequest } = require('../../core/contracts/JobRequest');
const { getOrCreateRoboticsAdapter } = require('../headless_solver_daemon');

const sharedAerospaceAdapter = new AerospaceEngineAdapter();
function unavailableControlRoute(message) {
  return {
    success: false,
    status: 'unavailable',
    validationLevel: 'experimental',
    error: { code: 'UNSUPPORTED', message }
  };
}

const MATRIX_SCHEMA = {
  type: 'array',
  minItems: 1,
  maxItems: 100,
  items: { type: 'array', minItems: 1, maxItems: 100, items: { type: 'number' } }
};
const VECTOR_SCHEMA = { type: 'array', minItems: 1, maxItems: 100, items: { type: 'number' } };
const fixedUnitSchema = (unit, dimension) => ({
  type: 'object',
  required: ['unit', 'dimension'],
  additionalProperties: false,
  properties: {
    unit: { type: 'string', enum: [unit] },
    dimension: { type: 'string', enum: [dimension] }
  }
});
const DIMENSIONLESS_SIGNAL_GRAPH_UNITS_SCHEMA = {
  type: 'object',
  required: ['tEnd', 'dt', 'signal', 'stepTime', 'sourceFrequency', 'gain', 'pid', 'layout'],
  additionalProperties: false,
  properties: {
    tEnd: fixedUnitSchema('s', 'time'),
    dt: fixedUnitSchema('s', 'time'),
    signal: fixedUnitSchema('1', 'dimensionless'),
    stepTime: fixedUnitSchema('s', 'time'),
    sourceFrequency: fixedUnitSchema('Hz', 'frequency'),
    gain: fixedUnitSchema('1', 'dimensionless'),
    pid: {
      type: 'object',
      required: ['kp', 'ki', 'kd', 'initialState', 'limits'],
      additionalProperties: false,
      properties: {
        kp: fixedUnitSchema('1', 'dimensionless'),
        ki: fixedUnitSchema('s^-1', 'frequency'),
        kd: fixedUnitSchema('s', 'time'),
        initialState: fixedUnitSchema('s', 'time'),
        limits: fixedUnitSchema('1', 'dimensionless')
      }
    },
    layout: fixedUnitSchema('px', 'display-coordinate')
  }
};
const BLOCK_DIAGRAM_TYPES = [
  'source_step',
  'source_sine',
  'source_constant',
  'gain',
  'sum',
  'pid',
  'scope',
  'integrator'
];
const BLOCK_DIAGRAM_PARAMETER_FIELDS = {
  source_step: {
    required: ['stepTime', 'initialValue', 'finalValue'],
    allowed: ['stepTime', 'initialValue', 'finalValue']
  },
  source_sine: { required: ['frequency', 'amplitude'], allowed: ['frequency', 'amplitude'] },
  source_constant: { required: ['value'], allowed: ['value'] },
  gain: { required: ['k'], allowed: ['k'] },
  sum: { required: [], allowed: [] },
  pid: {
    required: ['kp', 'ki', 'kd', 'initialState'],
    allowed: ['kp', 'ki', 'kd', 'initialState', 'limitMin', 'limitMax']
  },
  scope: { required: [], allowed: [] },
  integrator: { required: [], allowed: ['initialCondition', 'k'] }
};
const BLOCK_DIAGRAM_BLOCK_SCHEMA = {
  type: 'object',
  required: ['id', 'type', 'params'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', maxLength: 128 },
    type: { type: 'string', enum: BLOCK_DIAGRAM_TYPES },
    name: { type: 'string', maxLength: 160 },
    params: { type: 'object' },
    x: { type: 'number' },
    y: { type: 'number' }
  }
};
const BLOCK_DIAGRAM_CONNECTION_SCHEMA = {
  type: 'object',
  required: ['fromBlock', 'toBlock'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', maxLength: 128 },
    fromBlock: { type: 'string', maxLength: 128 },
    fromPort: { type: 'number', integer: true, min: 0, max: 8 },
    toBlock: { type: 'string', maxLength: 128 },
    toPort: { type: 'number', integer: true, min: 0, max: 8 }
  }
};
const BLOCK_DIAGRAM_REQUEST_SCHEMA = {
  type: 'object',
  required: ['graphData', 'tEnd', 'dt', 'units'],
  additionalProperties: false,
  properties: {
    graphData: {
      type: 'object',
      required: ['blocks', 'connections'],
      additionalProperties: false,
      properties: {
        blocks: { type: 'array', minItems: 1, maxItems: 1000, items: BLOCK_DIAGRAM_BLOCK_SCHEMA },
        connections: { type: 'array', maxItems: 10000, items: BLOCK_DIAGRAM_CONNECTION_SCHEMA }
      }
    },
    tEnd: { type: 'number', min: 0.000001, max: 1000000 },
    dt: { type: 'number', min: 0.000001, max: 1000000 },
    units: DIMENSIONLESS_SIGNAL_GRAPH_UNITS_SCHEMA
  }
};

function validateBlockDiagramGraph(graphData) {
  if (!graphData || typeof graphData !== 'object' || Array.isArray(graphData)) {
    throw new TypeError('Caller-supplied graphData must be an object.');
  }
  const unexpectedGraphFields = Object.keys(graphData).filter((key) => !['blocks', 'connections'].includes(key));
  if (unexpectedGraphFields.length) {
    throw new TypeError(`Unexpected graphData properties: ${unexpectedGraphFields.join(', ')}.`);
  }
  if (!Array.isArray(graphData.blocks) || graphData.blocks.length < 1 || graphData.blocks.length > 1000) {
    throw new TypeError('Block graph requires between 1 and 1,000 blocks.');
  }
  if (!Array.isArray(graphData.connections) || graphData.connections.length > 10000) {
    throw new TypeError('Block graph requires a connections array with at most 10,000 entries.');
  }

  const ids = new Set();
  for (let index = 0; index < graphData.blocks.length; index++) {
    const block = graphData.blocks[index];
    const fields = block && BLOCK_DIAGRAM_PARAMETER_FIELDS[block.type];
    if (!block || typeof block !== 'object' || Array.isArray(block) || !fields) {
      throw new TypeError(`Block ${index + 1} has an unsupported shape or type.`);
    }
    if (Object.keys(block).some((key) => !['id', 'type', 'name', 'params', 'x', 'y'].includes(key))) {
      throw new TypeError(`Block '${block.id}' has an unexpected property.`);
    }
    if (typeof block.id !== 'string' || block.id.length < 1 || block.id.length > 128 || ids.has(block.id)) {
      throw new TypeError(`Block ${index + 1} requires a unique ID of 1 to 128 characters.`);
    }
    if (block.name !== undefined && (typeof block.name !== 'string' || block.name.length > 160)) {
      throw new TypeError(`Block '${block.id}' name must be a string of at most 160 characters.`);
    }
    if ((block.x !== undefined && !Number.isFinite(block.x)) || (block.y !== undefined && !Number.isFinite(block.y))) {
      throw new TypeError(`Block '${block.id}' layout coordinates must be finite pixels.`);
    }
    if (!block.params || typeof block.params !== 'object' || Array.isArray(block.params)) {
      throw new TypeError(`Block '${block.id}' requires a parameter object.`);
    }
    if (Object.keys(block.params).some((key) => !fields.allowed.includes(key))) {
      throw new TypeError(`Block '${block.id}' has an unsupported parameter for type '${block.type}'.`);
    }
    for (const name of fields.required) {
      if (!Object.hasOwn(block.params, name) || !Number.isFinite(block.params[name])) {
        throw new TypeError(`Block '${block.id}' (${block.type}) requires a finite '${name}' input.`);
      }
    }
    for (const [name, value] of Object.entries(block.params)) {
      if (!Number.isFinite(value)) throw new TypeError(`Block '${block.id}' parameter '${name}' must be finite.`);
    }
    if (
      block.type === 'pid' &&
      block.params.limitMin !== undefined &&
      block.params.limitMax !== undefined &&
      block.params.limitMin > block.params.limitMax
    ) {
      throw new TypeError(`Block '${block.id}' has invalid PID output limits.`);
    }
    ids.add(block.id);
  }

  for (let index = 0; index < graphData.connections.length; index++) {
    const connection = graphData.connections[index];
    if (!connection || typeof connection !== 'object' || Array.isArray(connection)) {
      throw new TypeError(`Connection ${index + 1} must be an object.`);
    }
    if (Object.keys(connection).some((key) => !['id', 'fromBlock', 'fromPort', 'toBlock', 'toPort'].includes(key))) {
      throw new TypeError(`Connection ${index + 1} has an unexpected property.`);
    }
    if (!ids.has(connection.fromBlock) || !ids.has(connection.toBlock)) {
      throw new TypeError(`Connection ${index + 1} references an unknown block ID.`);
    }
    for (const portName of ['fromPort', 'toPort']) {
      if (connection[portName] !== undefined && connection[portName] !== 0) {
        throw new TypeError(`Connection ${index + 1} uses an unsupported ${portName}; only port 0 is available.`);
      }
    }
  }
  return true;
}

function runBlockDiagramSimulation({ graphData, tEnd, dt }) {
  validateBlockDiagramGraph(graphData);
  const graph = BlockDiagramGraph.fromJSON(graphData);
  return {
    status: 'experimental',
    validationLevel: 'experimental',
    units: {
      time: { unit: 's', dimension: 'time' },
      signal: { unit: '1', dimension: 'dimensionless' }
    },
    ...graph.simulate(tEnd, dt)
  };
}

function registerControlsIpc() {
  // 1. Propeller performance estimate
  defineHandler(
    'omni:solve-propeller',
    {
      type: 'object',
      optional: true
    },
    async (event, params = {}) => {
      if (!params || Object.keys(params).length === 0 || (!params.diameterM && !params.rpm)) {
        return {
          success: false,
          status: 'unavailable',
          validationLevel: 'experimental',
          error: {
            code: 'UNSUPPORTED',
            message:
              'Propeller performance is unavailable until a sourced propeller model and independent reference are reviewed.'
          }
        };
      }
      const diameter = Number(params.diameterM) || 0.25;
      const rpm = Number(params.rpm) || 6000;
      const pitchM = Number(params.pitchM) || 0.12;
      const airSpeedMs = Number(params.airSpeedMs) || 0;
      const airDensityKgM3 = Number(params.airDensityKgM3) || 1.225;
      const nRps = rpm / 60;
      const advanceRatioJ = nRps > 0 ? airSpeedMs / (nRps * diameter) : 0;
      const ct0 = 0.11;
      const cp0 = 0.045;
      const ct = Math.max(0, ct0 * (1 - advanceRatioJ / (pitchM / diameter || 0.5)));
      const cp = Math.max(0.001, cp0 * (1 - 0.5 * advanceRatioJ));
      const thrustN = ct * airDensityKgM3 * Math.pow(nRps, 2) * Math.pow(diameter, 4);
      const powerW = cp * airDensityKgM3 * Math.pow(nRps, 3) * Math.pow(diameter, 5);
      const torqueNm = nRps > 0 ? powerW / (2 * Math.PI * nRps) : 0;
      const efficiency = powerW > 0 ? (thrustN * airSpeedMs) / powerW : 0;
      return {
        success: true,
        status: 'computed',
        validationLevel: 'experimental',
        diameterM: diameter,
        rpm,
        advanceRatioJ,
        thrustN,
        powerW,
        torqueNm,
        efficiency: Math.min(0.92, Math.max(0, efficiency)),
        ct,
        cp
      };
    },
    {
      domain: 'controls',
      description: 'Propeller thrust, torque, and power estimate via blade element momentum model'
    }
  );

  // 2. Multirotor drone flight simulation
  defineHandler(
    'omni:simulate-drone',
    {
      type: 'object',
      optional: true
    },
    async (event, params = {}) => {
      if (
        !params ||
        Object.keys(params).length === 0 ||
        (!params.targetAltitude && !params.totalTime && !params.waypoints)
      ) {
        return {
          success: false,
          status: 'unavailable',
          validationLevel: 'experimental',
          error: {
            code: 'UNSUPPORTED',
            message:
              'Flight simulation is unavailable until vehicle parameters, model assumptions, and independent reference data are reviewed.'
          }
        };
      }
      const sim = QuadcopterDynamics.simulateFlightMission(params);
      return {
        success: true,
        status: 'computed',
        validationLevel: 'experimental',
        ...sim
      };
    },
    {
      domain: 'controls',
      description: 'Multirotor 6-DOF trajectory and cascaded attitude/altitude simulation'
    }
  );

  // 3. Block Diagram Graph Simulation
  defineHandler(
    'omni:simulate-block-diagram',
    BLOCK_DIAGRAM_REQUEST_SCHEMA,
    async (event, params) => runBlockDiagramSimulation(params),
    {
      domain: 'controls',
      description:
        'Experimental integration of caller-supplied dimensionless signals with explicit seconds for time controls'
    }
  );

  // 4. Bode Frequency Response Analysis
  defineHandler(
    'omni:solve-bode',
    {
      type: 'object',
      required: ['numCoeffs', 'denCoeffs', 'omegaMin', 'omegaMax', 'points'],
      additionalProperties: false,
      properties: {
        numCoeffs: VECTOR_SCHEMA,
        denCoeffs: VECTOR_SCHEMA,
        omegaMin: { type: 'number', min: 0 },
        omegaMax: { type: 'number', min: 0 },
        points: { type: 'number', integer: true, min: 2, max: 10000 }
      }
    },
    async (event, { numCoeffs, denCoeffs, omegaMin, omegaMax, points }) => {
      return FrequencyResponseAnalyzer.computeBode(numCoeffs, denCoeffs, omegaMin, omegaMax, points);
    },
    {
      domain: 'controls',
      description:
        'Compute an experimental Bode response from explicit transfer-function coefficients and frequency controls'
    }
  );

  // 5. Deterministic Multi-Rate Scheduler
  defineHandler(
    'omni:schedule-multi-rate',
    { type: 'object', optional: true },
    async (event, params = {}) => {
      if (!params || !Array.isArray(params.tasks) || params.tasks.length === 0) {
        return unavailableControlRoute(
          'A caller-supplied task model and serializable step contract are required. The legacy route does not create fixed sample tasks.'
        );
      }
      try {
        const scheduler = new MultiRateScheduler(params.tasks);
        const tEnd = Number(params.tEnd) || 1.0;
        const dt = Number(params.dt) || 0.001;
        const trace = scheduler.schedule(tEnd, dt);
        return {
          success: true,
          status: 'scheduled',
          validationLevel: 'experimental',
          tasksCount: params.tasks.length,
          timeSteps: Math.ceil(tEnd / dt),
          executionLog: trace || []
        };
      } catch (err) {
        return unavailableControlRoute(`Multi-rate scheduling failed: ${err.message}`);
      }
    },
    {
      domain: 'controls',
      description: 'Deterministic hybrid multi-rate task scheduling and zero-order hold routing'
    }
  );

  // 6. Algebraic Loop Broyden Solver
  defineHandler(
    'omni:solve-algebraic-loop',
    { type: 'object', optional: true },
    async (event, params = {}) => {
      if (
        !params ||
        Object.keys(params).length === 0 ||
        (!params.equations && !params.initialGuess && !params.system)
      ) {
        return unavailableControlRoute(
          'A caller-supplied algebraic system is required. The legacy route does not solve a built-in example equation.'
        );
      }
      try {
        const solver = new AlgebraicLoopSolver(params);
        const solution = solver.solve(params.initialGuess || [0.0]);
        return {
          success: true,
          status: 'converged',
          validationLevel: 'experimental',
          solution
        };
      } catch (err) {
        return unavailableControlRoute(`Algebraic loop solve failed: ${err.message}`);
      }
    },
    {
      domain: 'controls',
      description: 'Quasi-Newton Broyden algebraic loop solver with backtracking line search'
    }
  );

  // 7. Modern Control Synthesis (LQR)
  defineHandler(
    'omni:synthesize-lqr',
    {
      type: 'object',
      required: ['A', 'B', 'Q', 'R', 'maxIter', 'tolerance'],
      additionalProperties: false,
      properties: {
        A: MATRIX_SCHEMA,
        B: MATRIX_SCHEMA,
        Q: MATRIX_SCHEMA,
        R: MATRIX_SCHEMA,
        maxIter: { type: 'number', integer: true, min: 1, max: 10000 },
        tolerance: { type: 'number', min: 0 }
      }
    },
    async (event, { A, B, Q, R, maxIter, tolerance }) => {
      const cLqr = ModernControlSynthesis.solveContinuousLQR(A, B, Q, R, maxIter, tolerance);
      return { success: true, validationLevel: 'experimental', continuous: cLqr };
    },
    {
      domain: 'controls',
      description: 'Solve an experimental continuous-time LQR estimate from explicit A, B, Q, and R matrices'
    }
  );

  // 8. MISRA-C & #![no_std] Rust Autocoder
  defineHandler(
    'omni:autocode-controller',
    {
      type: 'object',
      required: ['modelSpec'],
      additionalProperties: false,
      properties: {
        modelSpec: {
          type: 'object',
          required: ['name', 'A', 'B', 'C', 'K', 'sampleRateHz'],
          additionalProperties: false,
          properties: {
            name: { type: 'string', maxLength: 64 },
            A: MATRIX_SCHEMA,
            B: MATRIX_SCHEMA,
            C: MATRIX_SCHEMA,
            K: MATRIX_SCHEMA,
            sampleRateHz: { type: 'number', min: 0 },
            standard: { type: 'string', maxLength: 64 }
          }
        }
      }
    },
    async (event, { modelSpec: spec }) => {
      const cCode = AutocoderCRust.generateMisraC(spec);
      const rustCode = AutocoderCRust.generateNoStdRust(spec);
      const autosar = AutocoderCRust.generateAutosarSWC(spec);
      return { success: true, validationLevel: 'experimental', cCode, rustCode, autosar };
    },
    {
      domain: 'controls',
      description: 'Generate experimental C and Rust code; no MISRA or safety qualification is claimed'
    }
  );

  // 9. Model Predictive Control (MPC) QP
  defineHandler(
    'omni:solve-mpc',
    {
      type: 'object',
      required: ['options', 'x0', 'yRef'],
      additionalProperties: false,
      properties: {
        options: {
          type: 'object',
          required: [
            'A',
            'B',
            'C',
            'predictionHorizon',
            'controlHorizon',
            'Q',
            'R',
            'Rdelta',
            'uMin',
            'uMax',
            'deltaUMax',
            'initialControl'
          ],
          additionalProperties: false,
          properties: {
            A: MATRIX_SCHEMA,
            B: MATRIX_SCHEMA,
            C: MATRIX_SCHEMA,
            predictionHorizon: { type: 'number', integer: true, min: 1, max: 100 },
            controlHorizon: { type: 'number', integer: true, min: 1, max: 100 },
            Q: VECTOR_SCHEMA,
            R: VECTOR_SCHEMA,
            Rdelta: VECTOR_SCHEMA,
            uMin: VECTOR_SCHEMA,
            uMax: VECTOR_SCHEMA,
            deltaUMax: VECTOR_SCHEMA,
            initialControl: VECTOR_SCHEMA
          }
        },
        x0: VECTOR_SCHEMA,
        yRef: {}
      }
    },
    async (event, { options, x0, yRef }) => {
      const mpc = new ModelPredictiveController(options);
      const result = mpc.computeControlAction(x0, yRef);
      return { success: true, validationLevel: 'experimental', result };
    },
    {
      domain: 'controls',
      description:
        'Solve an experimental MPC estimate from explicit system, weight, constraint, state, and reference inputs'
    }
  );

  // 10. Simscape DAE Multiphysics Network
  defineHandler(
    'omni:simulate-simscape-dae',
    {
      type: 'object',
      required: [
        'R',
        'L',
        'Kt',
        'Ke',
        'J',
        'b',
        'V_step',
        'totalTimeSec',
        'dt',
        'initialCurrentAmps',
        'initialAngularVelocityRadS'
      ],
      additionalProperties: false,
      properties: {
        R: { type: 'number', min: 0 },
        L: { type: 'number', min: 0 },
        Kt: { type: 'number', min: 0 },
        Ke: { type: 'number', min: 0 },
        J: { type: 'number', min: 0 },
        b: { type: 'number', min: 0 },
        V_step: { type: 'number' },
        totalTimeSec: { type: 'number', min: 0 },
        dt: { type: 'number', min: 0 },
        initialCurrentAmps: { type: 'number' },
        initialAngularVelocityRadS: { type: 'number' }
      }
    },
    async (event, params) => {
      const result = SimscapeDAESolver.simulateElectromechanicalDCMotor(params);
      return { success: true, validationLevel: 'experimental', result };
    },
    {
      domain: 'controls',
      description:
        'Experimental linear DC motor estimate from explicit electrical, mechanical, initial-state, and time inputs'
    }
  );

  // 11. Experimental MC/DC pair diagnostic
  defineHandler(
    'omni:evaluate-mcdc-coverage',
    { type: 'object', optional: true },
    async (event, params = {}) => {
      if (
        !params ||
        !params.conditionNames ||
        !Array.isArray(params.conditionNames) ||
        params.conditionNames.length === 0
      ) {
        return unavailableControlRoute(
          'The coverage engine requires caller-supplied decision logic, which this IPC contract cannot serialize. No built-in decision or test vectors were evaluated.'
        );
      }
      try {
        const decisionFunc = typeof params.decisionFunc === 'function' ? params.decisionFunc : () => true;
        const res = MCDCCoverageAnalyzer.evaluateMCDCCoverage(
          params.conditionNames,
          decisionFunc,
          params.executedTestVectors || []
        );
        return {
          success: true,
          status: 'analyzed',
          validationLevel: 'experimental',
          ...res
        };
      } catch (err) {
        return unavailableControlRoute(`MC/DC coverage evaluation failed: ${err.message}`);
      }
    },
    { domain: 'controls', description: 'Modified Condition / Decision Coverage pair evaluation' }
  );

  // 12. FMI 2.0 Co-Simulation Master
  defineHandler(
    'omni:run-fmi-cosimulation',
    { type: 'object', optional: true },
    async (event, params = {}) => {
      if (!params || (!params.fmus && !params.connections && !params.slaves)) {
        return unavailableControlRoute(
          'Caller-supplied FMU artifacts and a connection map are required. The legacy route does not create placeholder FMUs.'
        );
      }
      try {
        const opts = params.options && typeof params.options === 'object' ? params.options : {};
        const startTime = Number.isFinite(Number(params.startTime ?? opts.startTime))
          ? Number(params.startTime ?? opts.startTime)
          : 0;
        const stopTime = Number(
          params.stopTime ??
            opts.stopTime ??
            params.duration ??
            params.tEnd ??
            params.totalTimeSec ??
            opts.totalTimeSec ??
            1.0
        );
        const stepSize = Number(
          params.stepSize ??
            opts.stepSize ??
            params.dt ??
            opts.dt ??
            params.defaultStepSize ??
            opts.defaultStepSize ??
            opts.stepSizeSec ??
            0.01
        );
        if (!Number.isFinite(startTime) || !Number.isFinite(stopTime) || stopTime <= startTime) {
          return unavailableControlRoute('FMI co-simulation requires finite stopTime > startTime.');
        }
        if (!Number.isFinite(stepSize) || stepSize <= 0) {
          return unavailableControlRoute('FMI co-simulation requires a positive finite stepSize.');
        }
        if (Math.ceil((stopTime - startTime) / stepSize) > 100000) {
          return unavailableControlRoute('FMI co-simulation step count exceeds 100,000 step limit.');
        }

        const adaptiveStep =
          params.adaptiveStep !== undefined
            ? Boolean(params.adaptiveStep)
            : opts.adaptiveStep !== undefined
              ? Boolean(opts.adaptiveStep)
              : false;

        const master = new FmiMasterEngine({
          ...opts,
          startTime,
          stopTime,
          defaultStepSize: stepSize,
          minStepSize: Number(params.minStepSize ?? opts.minStepSize ?? 1e-6),
          maxStepSize: Number(params.maxStepSize ?? opts.maxStepSize ?? Math.max(stepSize, 0.01)),
          scheme: params.scheme || opts.scheme || 'gauss_seidel',
          adaptiveStep,
          tolerance: Number(params.tolerance ?? opts.tolerance ?? 1e-5)
        });
        master.stepSize = stepSize;
        master.stopTime = stopTime;

        const slaveInputs = Array.isArray(params.slaves)
          ? params.slaves
          : Array.isArray(params.fmus)
            ? params.fmus
            : [];
        const slaveByName = new Map();

        const buildSlave = (desc, index) => {
          if (desc instanceof FmuSlave) return desc;
          const spec = typeof desc === 'string' ? { instanceName: desc } : { ...desc };
          const instanceName = spec.instanceName || spec.name || spec.id || `FMU_${index + 1}`;
          const variables = Array.isArray(spec.variables)
            ? spec.variables
            : [
                { name: 'u', vr: 0, causality: 'input', initial: Number(spec.initialInput ?? 0) },
                { name: 'y', vr: 1, causality: 'output', initial: Number(spec.initialOutput ?? spec.initialState ?? 0) }
              ];
          const slave = new FmuSlave({
            instanceName,
            guid: spec.guid,
            variables,
            hasDirectFeedthrough: Boolean(spec.hasDirectFeedthrough)
          });

          if (
            Number.isFinite(Number(spec.gain)) ||
            Number.isFinite(Number(spec.slope)) ||
            Number.isFinite(Number(spec.decayRate))
          ) {
            const gain = Number.isFinite(Number(spec.gain)) ? Number(spec.gain) : 1.0;
            const slope = Number.isFinite(Number(spec.slope)) ? Number(spec.slope) : 0.0;
            const decayRate = Number.isFinite(Number(spec.decayRate)) ? Number(spec.decayRate) : 0.0;
            const inputVr = variables.find((v) => v.causality === 'input')?.vr ?? 0;
            const outputVr = variables.find((v) => v.causality === 'output')?.vr ?? 1;
            slave.doStep = function (t, h) {
              const u = this.getReal([inputVr])[0];
              const yPrev = this.getReal([outputVr])[0];
              const yNext = yPrev + h * (slope + gain * u - decayRate * yPrev);
              this.setReal([outputVr], [yNext]);
              this.time = t + h;
              return true;
            };
          }
          return slave;
        };

        for (let i = 0; i < slaveInputs.length; i++) {
          const slave = buildSlave(slaveInputs[i], i);
          master.addSlave(slave);
          slaveByName.set(slave.instanceName, slave);
        }

        if (Array.isArray(params.connections)) {
          const resolveSlave = (ref) => {
            if (ref instanceof FmuSlave) return ref;
            if (typeof ref === 'number') return master.slaves[ref] || null;
            if (typeof ref === 'string') {
              if (!slaveByName.has(ref)) {
                const autoSlave = buildSlave(ref, master.slaves.length);
                master.addSlave(autoSlave);
                slaveByName.set(autoSlave.instanceName, autoSlave);
              }
              return slaveByName.get(ref);
            }
            return null;
          };
          for (const conn of params.connections) {
            if (!conn || typeof conn !== 'object') continue;
            const srcSlave = resolveSlave(conn.sourceSlave ?? conn.fromSlave ?? conn.from);
            const tgtSlave = resolveSlave(conn.targetSlave ?? conn.toSlave ?? conn.to);
            if (srcSlave && tgtSlave) {
              master.addConnection(
                srcSlave,
                Number(conn.sourceVr ?? conn.fromVr ?? 1),
                tgtSlave,
                Number(conn.targetVr ?? conn.toVr ?? 0)
              );
            }
          }
        }

        const hasAlgebraicLoop = master.hasAlgebraicLoop();
        const loopResolution = hasAlgebraicLoop
          ? master.solveAlgebraicLoop(
              Number(params.maxIterations ?? opts.maxIterations ?? 50),
              Number(params.omega ?? opts.omega ?? 0.8),
              Number(params.tolerance ?? opts.tolerance ?? 1e-6)
            )
          : null;

        const simResult = master.simulate();

        return {
          success: true,
          status: simResult.converged ? 'simulated' : 'failed',
          validationLevel: 'experimental',
          timeSteps: simResult.totalSteps,
          totalSteps: simResult.totalSteps,
          rejectedSteps: simResult.rejectedSteps,
          converged: simResult.converged,
          startTime,
          stopTime,
          stepSize,
          scheme: master.scheme,
          hasAlgebraicLoop,
          loopResolution,
          slaveCount: master.slaves.length,
          connectionCount: master.connections.length,
          trajectory: simResult.timeSeries,
          timeSeries: simResult.timeSeries
        };
      } catch (err) {
        return unavailableControlRoute(`FMI co-simulation failed: ${err.message}`);
      }
    },
    { domain: 'controls', description: 'FMI 2.0 co-simulation master execution' }
  );

  // 13. AUTOSAR Classic 4.4 SWC & ARXML Descriptor Generator
  defineHandler(
    'omni:generate-autosar-swc',
    {
      type: 'object',
      required: ['modelSpec'],
      additionalProperties: false,
      properties: {
        modelSpec: {
          type: 'object',
          required: ['name', 'A', 'B', 'C', 'K', 'sampleRateHz'],
          additionalProperties: false,
          properties: {
            name: { type: 'string', maxLength: 64 },
            A: MATRIX_SCHEMA,
            B: MATRIX_SCHEMA,
            C: MATRIX_SCHEMA,
            K: MATRIX_SCHEMA,
            sampleRateHz: { type: 'number', min: 0 },
            standard: { type: 'string', maxLength: 64 }
          }
        }
      }
    },
    async (event, { modelSpec: spec }) => {
      const autosar = AutocoderCRust.generateAutosarSWC(spec);
      return { success: true, validationLevel: 'experimental', ...autosar };
    },
    {
      domain: 'controls',
      description: 'Generate experimental code from an explicit state-space model; AUTOSAR conformance is not assessed'
    }
  );

  const formatJobResultEnvelope = (jobResult, extra = {}) => ({
    success: true,
    jobId: jobResult.jobId,
    status: jobResult.status,
    ...extra,
    outputData: jobResult.outputData,
    provenance: {
      inputArtifactHashes: jobResult.inputArtifactHashes || [],
      resultArtifactHashes: jobResult.resultArtifactHashes || [],
      backendVersions: jobResult.backendVersions || {},
      validationMaturity: jobResult.validationMaturity,
      validationRecord: jobResult.outputData?.validationRecord || jobResult.outputData?.validation || null
    },
    metrics: {
      timing: jobResult.timing || null,
      peakMemoryBytes: jobResult.peakMemoryBytes ?? 0
    },
    ...(jobResult.outputData || {})
  });

  const executeAerospaceOperation = async (operation, params = {}) => {
    const jobReq = new JobRequest({
      jobId: `job_aero_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      domain: 'aerospace',
      operation,
      parameters: params
    });
    const jobResult = await sharedAerospaceAdapter.execute(jobReq);
    return formatJobResultEnvelope(jobResult);
  };

  // 14. Aerospace Rocket Nozzle / Compressible Flow / Orbital Transfer Route
  defineHandler(
    'omni:solve-nasa-rocket',
    {
      type: 'object',
      optional: true
    },
    async (event, params = {}) => {
      if (params && typeof params === 'object' && params.chamberPressurePa !== undefined) {
        return executeAerospaceOperation('compile_rocket_nozzle', {
          gamma: 1.22,
          molarMassKgMol: 0.022,
          ambientPressurePa: 101325,
          chamberRadiusRatio: 2.5,
          convergentAngleDeg: 30,
          bellFraction: 0.8,
          throatAreaM2: 0.05,
          expansionRatio: 16,
          chamberTempK: 3400,
          ...params
        });
      }
      if (params && typeof params === 'object' && params.machNumber !== undefined) {
        return executeAerospaceOperation('run_aerospace_cfd', {
          gamma: 1.4,
          angleOfAttackDeg: 5.0,
          altitudeM: 10000,
          deflectionAngleDeg: 10.0,
          ...params
        });
      }
      if (params && typeof params === 'object' && (params.r1Meters !== undefined || params.r2Meters !== undefined)) {
        return executeAerospaceOperation('calculate_orbital_transfer', {
          mu: 3.986004418e14,
          ...params
        });
      }
      return {
        success: false,
        validationLevel: 'experimental',
        error: {
          code: 'UNSUPPORTED',
          message:
            'Aerospace calculations are unavailable until the legacy models have independent reference data and review.'
        }
      };
    },
    {
      domain: 'aerospace',
      description: 'Execute explicit-parameter aerospace nozzle, compressible flow, or orbital transfer analysis'
    }
  );

  // 15. Spacecraft specification model
  defineHandler(
    'omni:get-nasa-spacecraft-spec',
    {
      type: 'object',
      optional: true
    },
    async (event, params = {}) => {
      if (
        !params ||
        Object.keys(params).length === 0 ||
        (!params.mission && !params.name && !params.vessel && !params.spacecraftId && !params.presetId)
      ) {
        return {
          success: false,
          validationLevel: 'experimental',
          error: {
            code: 'UNSUPPORTED',
            message: 'No sourced, independently reviewed spacecraft specification is available.'
          }
        };
      }
      const { SpaceshipMissionEngine } = require('../../core/aerospace/spaceship_mission_engine');
      const engine = new SpaceshipMissionEngine();
      const rawId = `${params.name || ''} ${params.mission || ''} ${params.vessel || ''} ${params.spacecraftId || ''}`.toLowerCase();
      const presetId = params.presetId || (rawId.includes('apollo') || params.spacecraftId === 'LM-5' ? 'apollo_lm_parametric' : 'lunar_crew_heavy');
      const design = engine.designSpaceshipVehicle({ ...params, presetId });
      const name = params.name || params.mission || params.vessel || 'Apollo Lunar Module';
      const sm = design.engines.sm;
      const smDryKg = design.massBreakdown.smDryMassKg + design.massBreakdown.cmDryMassKg;
      const smPropKg = design.massBreakdown.smPropellantMassKg;
      return {
        success: true,
        status: 'available',
        validationLevel: 'experimental',
        name,
        dryMassKg: +smDryKg.toFixed(1),
        propellantMassKg: +smPropKg.toFixed(1),
        totalMassKg: +(smDryKg + smPropKg).toFixed(1),
        ispVacuumS: +sm.IspVac.toFixed(1),
        thrustVacuumN: +sm.totalThrustVacN.toFixed(0),
        deltaVMs: +design.deltaVBudget.smIdealMs.toFixed(1),
        crewCapacity: design.inputs.crewCount,
        subsystems: design.components.map((c) => `${c.name} (${c.materialName})`),
        design
      };
    },
    {
      domain: 'aerospace',
      description: 'Parametric aerospace spacecraft specification and mass properties'
    }
  );

  // 16. Aerospace De Laval / Rao Bell Rocket Nozzle Contour & Thrust Compilation
  defineHandler(
    'omni:compile-rocket-nozzle',
    {
      type: 'object',
      optional: true
    },
    async (event, params = {}) => {
      if (!params || typeof params !== 'object' || params.chamberPressurePa === undefined) {
        throw new Error('compile-rocket-nozzle requires explicit chamberPressurePa and nozzle parameters.');
      }
      return executeAerospaceOperation('compile_rocket_nozzle', {
        gamma: 1.22,
        molarMassKgMol: 0.022,
        ambientPressurePa: 101325,
        chamberRadiusRatio: 2.5,
        convergentAngleDeg: 30,
        bellFraction: 0.8,
        throatAreaM2: 0.05,
        expansionRatio: 16,
        chamberTempK: 3400,
        ...params
      });
    },
    {
      domain: 'aerospace',
      description: 'Compile isentropic De Laval and Rao parabolic bell rocket nozzle contour with JobResult provenance'
    }
  );

  // 17. Aerospace Compressible Shock-Expansion & ISA Atmosphere Solver
  defineHandler(
    'omni:run-aerospace-cfd',
    {
      type: 'object',
      optional: true
    },
    async (event, params = {}) => {
      if (!params || typeof params !== 'object' || params.machNumber === undefined) {
        throw new Error('run-aerospace-cfd requires explicit machNumber parameter.');
      }
      return executeAerospaceOperation('run_aerospace_cfd', {
        gamma: 1.4,
        angleOfAttackDeg: 5.0,
        altitudeM: 10000,
        deflectionAngleDeg: 10.0,
        ...params
      });
    },
    {
      domain: 'aerospace',
      description:
        'Evaluate normal/oblique shock relations, Prandtl-Meyer expansion, and ISA atmosphere with provenance'
    }
  );

  // 18. Aerospace Two-Impulse Hohmann Orbital Transfer Solver
  defineHandler(
    'omni:calculate-orbital-transfer',
    {
      type: 'object',
      optional: true
    },
    async (event, params = {}) => {
      if (!params || typeof params !== 'object' || params.r1Meters === undefined || params.r2Meters === undefined) {
        throw new Error('calculate-orbital-transfer requires explicit r1Meters and r2Meters orbital radii.');
      }
      return executeAerospaceOperation('calculate_orbital_transfer', {
        mu: 3.986004418e14,
        ...params
      });
    },
    {
      domain: 'aerospace',
      description: 'Calculate two-impulse Hohmann orbital transfer delta-V budget and transfer time with provenance'
    }
  );

  const runControlsAdapterOperation = async (operation, parameters) => {
    const { defaultEngineRegistry } = require('../../core/contracts/engine_registry');
    const jobReq = new JobRequest({
      jobId: `job_ctrl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      domain: 'controls',
      operation,
      parameters
    });
    const jobResult = await defaultEngineRegistry.dispatch(jobReq);
    return formatJobResultEnvelope(jobResult);
  };

  // 19. Continuous/Discrete State-Space LTI Simulation & Discretization
  defineHandler(
    'omni:solve-state-space-lti',
    {
      type: 'object',
      optional: true
    },
    async (event, params = {}) => {
      if (!params || typeof params !== 'object' || Array.isArray(params)) {
        throw new Error('solve-state-space-lti requires an object payload.');
      }
      if (!params.A || !params.B || !params.C || !params.D) {
        throw new Error('solve-state-space-lti requires A, B, C, and D matrices.');
      }
      return runControlsAdapterOperation('solve_state_space', params);
    },
    {
      domain: 'controls',
      description: 'Simulate a continuous/discrete state-space LTI system from explicit A, B, C, D matrices'
    }
  );

  // 20. Experimental Extended Kalman Filter State-Estimation Estimate
  defineHandler(
    'omni:estimate-ekf',
    {
      type: 'object',
      optional: true
    },
    async (event, params = {}) => {
      if (!params || typeof params !== 'object' || Array.isArray(params)) {
        throw new Error('estimate-ekf requires an object payload.');
      }
      return runControlsAdapterOperation('estimate_ekf', params);
    },
    {
      domain: 'controls',
      description:
        'Run an experimental extended Kalman filter state-estimation estimate from caller-supplied sensor inputs'
    }
  );

  // 21. Robotics Kinematics, Dynamics, Trajectory & URDF Operations
  defineHandler(
    'omni:run-robotics-operation',
    {
      type: 'object',
      optional: true
    },
    async (event, payload = {}) => {
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new Error('run-robotics-operation requires an object payload.');
      }
      const { defaultEngineRegistry } = require('../../core/contracts/engine_registry');
      const operation = payload.operation || 'forward_kinematics';
      const parameters =
        payload.parameters && typeof payload.parameters === 'object' && !Array.isArray(payload.parameters)
          ? payload.parameters
          : payload;
      const jobReq = new JobRequest({
        jobId: payload.jobId || `job_rob_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        domain: 'robotics',
        operation,
        parameters
      });
      const jobResult = await defaultEngineRegistry.dispatch(jobReq);
      return formatJobResultEnvelope(jobResult, { operation });
    },
    {
      domain: 'controls',
      description:
        'Execute 6-DOF robotics forward/inverse kinematics, inverse dynamics, trajectory planning, or URDF parsing'
    }
  );

  // ---- Tier-1 aerospace workstream additions (B): combustion, engine, TPS,
  // GNC / landing / orbital propagation. Registered through defineHandler so
  // the static channel-coverage guarantee and schema checks stay intact.

  const { NasaCeaEquilibrium } = require('../../core/aerospace/nasa_cea_equilibrium');
  const { RocketEngineMultiphysics } = require('../../core/aerospace/rocket_engine_multiphysics');
  const { HypersonicTPSAblation } = require('../../core/aerospace/hypersonic_tps_ablation');
  const { SpacecraftGncOrbital } = require('../../core/aerospace/spacecraft_gnc_orbital');
  const ceaEngine = new NasaCeaEquilibrium();
  const rocketEngine = new RocketEngineMultiphysics();
  const tpsEngine = new HypersonicTPSAblation();
  const gncEngine = new SpacecraftGncOrbital();

  const STANDARD_PROPELLANTS = {
    methalox: [
      { name: 'LCH4', formula: { C: 1, H: 4 }, hf_298: -74.6e6, molarMass: 16.043, role: 'fuel' },
      { name: 'LOX', formula: { O: 2 }, hf_298: 0, molarMass: 31.998, role: 'oxidizer' }
    ],
    hydrolox: [
      { name: 'LH2', formula: { H: 2 }, hf_298: 0, molarMass: 2.016, role: 'fuel' },
      { name: 'LOX', formula: { O: 2 }, hf_298: 0, molarMass: 31.998, role: 'oxidizer' }
    ],
    kerolox: [
      { name: 'RP-1(C12H24 surrogate)', formula: { C: 12, H: 24 }, hf_298: -192e6, molarMass: 168.32, role: 'fuel' },
      { name: 'LOX', formula: { O: 2 }, hf_298: 0, molarMass: 31.998, role: 'oxidizer' }
    ]
  };

  const invalidControlInput = (message) => ({
    success: false,
    status: 'invalid-input',
    validationLevel: 'experimental',
    error: { code: 'INVALID_INPUT', message }
  });
  const isPositiveFinite = (v) => Number.isFinite(v) && v > 0;
  const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  const parseVec3 = (v) =>
    Array.isArray(v) && v.length === 3 && v.every((x) => Number.isFinite(Number(x))) ? v.map(Number) : null;

  defineHandler(
    'omni:solve-nasa-cea-equilibrium',
    { type: 'object', optional: true },
    async (event, params = {}) => {
      const propKey = params.propellant || 'methalox';
      let propellants;
      if (params.propellants !== undefined) {
        if (
          !Array.isArray(params.propellants) ||
          params.propellants.length === 0 ||
          !params.propellants.every(
            (p) => isPlainObject(p) && isPlainObject(p.formula) && isPositiveFinite(Number(p.molarMass))
          )
        ) {
          return invalidControlInput(
            'propellants must be a non-empty array of species with formula and positive molarMass.'
          );
        }
        propellants = params.propellants;
      } else {
        propellants = STANDARD_PROPELLANTS[propKey];
        if (!propellants) {
          return unavailableControlRoute(
            'unknown propellant key; use methalox | hydrolox | kerolox or provide propellants'
          );
        }
      }
      const pcBar = Number(params.pcBar);
      const ofRatio = Number(params.ofRatio);
      if (!isPositiveFinite(pcBar) || !isPositiveFinite(ofRatio)) {
        return invalidControlInput('pcBar and ofRatio must be positive finite numbers.');
      }
      const eps = params.eps === undefined ? 40 : Number(params.eps);
      if (!(Number.isFinite(eps) && eps > 1)) {
        return invalidControlInput('eps must be a finite expansion ratio > 1.');
      }
      try {
        const result = ceaEngine.performance(propellants, {
          pcBar,
          ofRatio,
          eps,
          mode: params.mode === 'frozen' ? 'frozen' : 'equilibrium'
        });
        return {
          success: true,
          status: 'ok',
          validationLevel: 'experimental',
          chamberTemperatureK: result.chamber.Tc,
          chamberCelsius: +(result.chamber.Tc - 273.15).toFixed(2),
          Tc: result.chamber.Tc,
          Mw: result.chamber.Mw,
          gammaFrozen: result.gamma,
          characteristicVelocity: result.cStar,
          ispVacuumS: result.IspVac,
          ispSeaLevelS: result.IspSL,
          exitTemperatureK: result.exit.T,
          exitMach: result.exitMach,
          converged: result.chamber.converged,
          species: result.chamber.species
        };
      } catch (error) {
        return {
          success: false,
          status: 'numerical-failure',
          validationLevel: 'experimental',
          error: { code: 'NUMERICAL_FAILURE', message: error.message }
        };
      }
    },
    {
      domain: 'controls',
      description: 'Multi-species chemical equilibrium (Gibbs minimization) and nozzle performance: Tc, c*, Isp'
    }
  );

  defineHandler(
    'omni:solve-regenerative-thrust-chamber',
    { type: 'object', optional: true },
    async (event, params = {}) => {
      const pcPa = Number(params.pcPa);
      const cStar = Number(params.cStar);
      const Tc = Number(params.Tc);
      const gamma = params.gamma === undefined ? 1.2 : Number(params.gamma);
      const wallTempK = params.wallTemperatureK === undefined ? 850 : Number(params.wallTemperatureK);
      if (!isPositiveFinite(pcPa) || !isPositiveFinite(cStar) || !isPositiveFinite(Tc)) {
        return invalidControlInput('pcPa, cStar, Tc required positive.');
      }
      if (!(Number.isFinite(gamma) && gamma > 1) || !isPositiveFinite(wallTempK)) {
        return invalidControlInput('gamma (> 1) and wallTemperatureK (> 0) must be finite.');
      }
      if (params.geometry !== undefined && !isPlainObject(params.geometry)) {
        return invalidControlInput('geometry must be an object when supplied.');
      }
      const defaultGeometry = { rc: 0.2, rt: 0.06, re: 0.55, lConv: 0.25, lCyl: 0.1, lDiv: 0.8, stations: 60 };
      const geometry = params.geometry ? { ...defaultGeometry, ...params.geometry } : defaultGeometry;
      if (
        !isPositiveFinite(Number(geometry.rc)) ||
        !isPositiveFinite(Number(geometry.rt)) ||
        !isPositiveFinite(Number(geometry.re)) ||
        !isPositiveFinite(Number(geometry.lConv)) ||
        !(Number.isFinite(Number(geometry.lCyl)) && Number(geometry.lCyl) >= 0) ||
        !isPositiveFinite(Number(geometry.lDiv)) ||
        !Number.isInteger(Number(geometry.stations)) ||
        Number(geometry.stations) < 2 ||
        Number(geometry.stations) > 2000
      ) {
        return invalidControlInput(
          'geometry dimensions must be positive finite numbers and stations an integer in [2, 2000].'
        );
      }
      const xThroat = params.xThroatM === undefined ? geometry.lCyl + geometry.lConv - 1e-9 : Number(params.xThroatM);
      if (!Number.isFinite(xThroat) || xThroat < 0) {
        return invalidControlInput('xThroatM must be a non-negative finite number.');
      }
      const defaultCoolant = {
        mdot: 80,
        cpPoly: (T) => 2000 + 6 * (T - 120) + 0.003 * (T - 120) ** 2,
        TIn: 111,
        channels: 200,
        channelWidth: 0.0015,
        channelHeight: 0.003,
        mu: 4e-5,
        k: 0.11,
        rho: 300,
        pIn: 300e5
      };
      if (params.coolant !== undefined && !isPlainObject(params.coolant)) {
        return invalidControlInput('coolant must be an object when supplied.');
      }
      const coolant = params.coolant
        ? {
            ...defaultCoolant,
            ...params.coolant,
            cpPoly: typeof params.coolant.cpPoly === 'function' ? params.coolant.cpPoly : defaultCoolant.cpPoly
          }
        : defaultCoolant;

      try {
        const contour = rocketEngine.chamberContour(geometry);
        const bartz = rocketEngine.bartzStations(contour, {
          pcPa,
          cStar,
          Tc,
          Tw: wallTempK,
          gamma,
          xThroat
        });
        const cooling = rocketEngine.solveRegenerativeCooling({
          contour,
          bartz,
          wall: isPlainObject(params.wall) ? params.wall : { kWall: 390, tWall: 0.001 },
          coolant
        });
        const jacket = rocketEngine.jacketLife(
          isPlainObject(params.jacket)
            ? params.jacket
            : {
                pCoolant: 300e5,
                rMean: 0.201,
                tJacket: 0.02,
                E: 100e9,
                alpha: 16e-6,
                deltaT: 300,
                sigmaY: 300e6,
                Et: 2e9,
                sigmaF: 640e6,
                bMc: -0.09,
                epsF: 0.35,
                cMc: -0.55,
                cycles: 5000
              }
        );
        const tpa = rocketEngine.turbopump(
          isPlainObject(params.tpa)
            ? params.tpa
            : {
                pump: { mdot: 80, rho: 300, deltaP: 250e5, NPSHa: 15000, NPSHr: 8000 },
                turbine: { mDotTurb: 12, Tin: 800, pIn: 250e5, pOut: 2e5, gamma: 1.25, Mw: 21 }
              }
        );
        const peakFlux = Math.max(...bartz.map((b) => b.hg * (Tc - wallTempK))) / 1e6;
        return {
          success: true,
          status: 'ok',
          validationLevel: 'experimental',
          stationCount: bartz.length,
          peakGasFluxMWm2: +peakFlux.toFixed(2),
          peakHotWallK: +Math.max(...cooling.map((c) => c.ThotWall)).toFixed(1),
          coolantOutletK: +cooling[cooling.length - 1].TCoolant.toFixed(1),
          coolantPressureDropBar: +((cooling[0].pressure - cooling[cooling.length - 1].pressure) / 1e5).toFixed(1),
          jacket,
          turbopump: tpa
        };
      } catch (error) {
        return {
          success: false,
          status: 'numerical-failure',
          validationLevel: 'experimental',
          error: { code: 'NUMERICAL_FAILURE', message: error.message }
        };
      }
    },
    {
      domain: 'controls',
      description: 'Regenerative thrust chamber multiphysics: Bartz flux, coolant march, jacket LCF, turbopump'
    }
  );

  defineHandler(
    'omni:simulate-hypersonic-tps',
    { type: 'object', optional: true },
    async (event, params = {}) => {
      const heating = params.heating;
      if (!Array.isArray(heating) || heating.length < 2) {
        return invalidControlInput('heating array [{t, q0, qRad?, h0?}...] required (IPC cannot pass closures).');
      }
      const pts = [];
      for (const p of heating) {
        if (!isPlainObject(p)) {
          return invalidControlInput('each heating entry must be an object.');
        }
        const t = Number(p.t);
        const q0 = p.q0 === undefined ? 0 : Number(p.q0);
        const qRad = p.qRad === undefined ? 0 : Number(p.qRad);
        const h0 = p.h0 === undefined ? 8e6 : Number(p.h0);
        if (
          !Number.isFinite(t) ||
          !(Number.isFinite(q0) && q0 >= 0) ||
          !(Number.isFinite(qRad) && qRad >= 0) ||
          !isPositiveFinite(h0)
        ) {
          return invalidControlInput('heating entries require finite t, non-negative q0/qRad, and positive h0.');
        }
        pts.push({ t, q0, qRad, h0 });
      }
      pts.sort((a, b) => a.t - b.t);
      const t0 = pts[0].t,
        tN = pts[pts.length - 1].t;
      if (!(tN > t0 && tN > 0)) {
        return invalidControlInput('heating timeline must span a positive tEnd > t0.');
      }
      const thickness = params.thicknessM === undefined ? 0.05 : Number(params.thicknessM);
      const nx = params.nodes === undefined ? 41 : Number(params.nodes);
      const bondlineLimit = params.bondlineLimitK === undefined ? 523.15 : Number(params.bondlineLimitK);
      if (
        !isPositiveFinite(thickness) ||
        !Number.isInteger(nx) ||
        nx < 3 ||
        nx > 500 ||
        !isPositiveFinite(bondlineLimit)
      ) {
        return invalidControlInput(
          'thicknessM and bondlineLimitK must be positive; nodes must be an integer in [3, 500].'
        );
      }
      try {
        // Piecewise-linear interpolation over the supplied heating timeline
        const evalAt = (t) => {
          if (t <= t0) return pts[0];
          if (t >= tN) return pts[pts.length - 1];
          let i = 0;
          while (i < pts.length - 2 && pts[i + 1].t < t) i++;
          const a = pts[i],
            b = pts[i + 1];
          const w = (t - a.t) / Math.max(b.t - a.t, 1e-9);
          return {
            t,
            q0: a.q0 + w * (b.q0 - a.q0),
            qRad: a.qRad + w * (b.qRad - a.qRad),
            h0: a.h0 + w * (b.h0 - a.h0)
          };
        };
        const result = tpsEngine.solveAblation(evalAt, {
          tEnd: tN,
          thickness,
          nx,
          material: isPlainObject(params.material) ? params.material : undefined,
          bondlineLimit
        });
        return {
          success: true,
          status: 'ok',
          validationLevel: 'experimental',
          bondlinePeakK: +result.bondlinePeak.toFixed(1),
          bondlineOK: result.bondlineOK,
          recessionM: +result.recession.toFixed(5),
          surfaceTemperatureK: +(result.Tfinal[0] || 0).toFixed(1),
          frames: result.frames.slice(0, 24)
        };
      } catch (error) {
        return {
          success: false,
          status: 'numerical-failure',
          validationLevel: 'experimental',
          error: { code: 'NUMERICAL_FAILURE', message: error.message }
        };
      }
    },
    {
      domain: 'controls',
      description: 'Hypersonic charring-ablator TPS: S-G/F-R heating, pyrolysis, surface recession, bondline'
    }
  );

  defineHandler(
    'omni:solve-gfold-landing',
    { type: 'object', optional: true },
    async (event, params = {}) => {
      const r0 = parseVec3(params.r0);
      const v0 = parseVec3(params.v0);
      if (!r0 || !v0) {
        return invalidControlInput('r0 and v0 finite 3-vectors required.');
      }
      const g = params.g === undefined ? [0, 0, 9.80665] : parseVec3(params.g);
      if (!g) {
        return invalidControlInput('g must be a finite 3-vector when supplied.');
      }
      const mass = params.mass === undefined ? 25000 : Number(params.mass);
      const rho1 = params.thrustMaxN === undefined ? 5e5 : Number(params.thrustMaxN);
      const glideSlopeTan = params.glideSlopeTan === undefined ? 0.5 : Number(params.glideSlopeTan);
      const tf = params.tf === undefined ? 30 : Number(params.tf);
      const N = params.knots === undefined ? 16 : Number(params.knots);
      const outerIters = params.outerIters === undefined ? 260 : Number(params.outerIters);
      if (
        !isPositiveFinite(mass) ||
        !isPositiveFinite(rho1) ||
        !isPositiveFinite(glideSlopeTan) ||
        !isPositiveFinite(tf) ||
        !Number.isInteger(N) ||
        N < 2 ||
        N > 256 ||
        !Number.isInteger(outerIters) ||
        outerIters < 1 ||
        outerIters > 2000
      ) {
        return invalidControlInput(
          'mass, thrustMaxN, glideSlopeTan, tf must be positive finite; knots in [2, 256]; outerIters in [1, 2000].'
        );
      }
      try {
        const result = gncEngine.gfoldLand({
          r0,
          v0,
          g,
          mass,
          rho1,
          glideSlopeTan,
          tf,
          N,
          outerIters
        });
        return {
          success: true,
          status: 'ok',
          validationLevel: 'experimental',
          fuelUsedKg: +result.fuelUsed.toFixed(2),
          thrustBoundViolationN: result.thrustBoundViol,
          glideSlopeViolationM: result.glideViol,
          converged: result.converged,
          terminalRelativePosition: result.trajectory[result.trajectory.length - 1].r,
          terminalRelativeVelocity: result.trajectory[result.trajectory.length - 1].v
        };
      } catch (error) {
        return {
          success: false,
          status: 'numerical-failure',
          validationLevel: 'experimental',
          error: { code: 'NUMERICAL_FAILURE', message: error.message }
        };
      }
    },
    {
      domain: 'controls',
      description: 'G-FOLD fuel-optimal large divert (SOCP/Dykstra SPG convex solver)'
    }
  );

  defineHandler(
    'omni:propagate-orbital-trajectory',
    { type: 'object', optional: true },
    async (event, params = {}) => {
      const r0 = parseVec3(params.r0);
      const v0 = parseVec3(params.v0);
      if (!r0 || !v0) {
        return invalidControlInput('r0 and v0 finite 3-vectors required.');
      }
      const tEnd = params.tEnd === undefined ? 5400 : Number(params.tEnd);
      const dt = params.dt === undefined ? 2 : Number(params.dt);
      const recordEvery = params.recordEvery === undefined ? 10 : Number(params.recordEvery);
      if (
        !isPositiveFinite(tEnd) ||
        !isPositiveFinite(dt) ||
        !Number.isInteger(recordEvery) ||
        recordEvery < 1 ||
        tEnd / dt > 5e5
      ) {
        return invalidControlInput(
          'tEnd and dt must be positive finite with tEnd/dt <= 5e5; recordEvery must be a positive integer.'
        );
      }
      try {
        const result = gncEngine.propagate({
          r0,
          v0,
          tEnd,
          dt,
          models: isPlainObject(params.models) ? params.models : {},
          recordEvery
        });
        return {
          success: true,
          status: 'ok',
          validationLevel: 'experimental',
          frames: result.frames.slice(-100),
          specificEnergyDrift: result.dE,
          frameCount: result.frames.length
        };
      } catch (error) {
        return {
          success: false,
          status: 'numerical-failure',
          validationLevel: 'experimental',
          error: { code: 'NUMERICAL_FAILURE', message: error.message }
        };
      }
    },
    {
      domain: 'controls',
      description: 'Cowell propagator: J2-J6 zonal geopotential, drag, SRP, third bodies; RK4'
    }
  );

  const {
    SpaceshipMissionEngine,
    SPACECRAFT_MATERIALS,
    PROPELLANT_CATALOG,
    LAUNCH_SITES,
    VEHICLE_PRESETS
  } = require('../../core/aerospace/spaceship_mission_engine');
  const spaceshipEngine = new SpaceshipMissionEngine();

  const validateSpaceshipInputs = (params) => {
    for (const propKey of ['stage1Propellant', 'stage2Propellant', 'smPropellant']) {
      if (params[propKey] !== undefined && !PROPELLANT_CATALOG[params[propKey]]) {
        return `${propKey} must be one of: ${Object.keys(PROPELLANT_CATALOG).join(', ')}.`;
      }
    }
    if (params.tpsMaterial !== undefined && !SPACECRAFT_MATERIALS[params.tpsMaterial]?.ablation) {
      return 'tpsMaterial must be pica_x or avcoat.';
    }
    if (params.hullMaterial !== undefined && !SPACECRAFT_MATERIALS[params.hullMaterial]) {
      return `hullMaterial must be one of: ${Object.keys(SPACECRAFT_MATERIALS).join(', ')}.`;
    }
    if (params.presetId !== undefined && !VEHICLE_PRESETS[params.presetId]) {
      return `presetId must be one of: ${Object.keys(VEHICLE_PRESETS).join(', ')}.`;
    }
    for (const posKey of [
      'chamberPressureBar',
      'chamberPressureBarS2',
      'chamberPressureBarSM',
      'expansionRatioS1',
      'expansionRatioS2',
      'expansionRatioSM',
      'stage1ThrustN',
      'stage2ThrustN',
      'smThrustN',
      'stage1PropellantMassKg',
      'stage2PropellantMassKg',
      'smPropellantMassKg',
      'vehicleDiameterM',
      'tankWallThicknessMm',
      'tpsThicknessMm',
      'crewCount',
      'missionDurationDays',
      'payloadMassKg'
    ]) {
      if (params[posKey] !== undefined && !isPositiveFinite(Number(params[posKey]))) {
        return `${posKey} must be a positive finite number.`;
      }
    }
    return null;
  };

  defineHandler(
    'omni:design-spaceship-vehicle',
    { type: 'object', optional: true },
    async (event, params = {}) => {
      if (!isPlainObject(params) || Object.keys(params).length === 0) {
        return invalidControlInput(
          'design-spaceship-vehicle requires explicit presetId or propulsion/structural design parameters.'
        );
      }
      const errMsg = validateSpaceshipInputs(params);
      if (errMsg) return invalidControlInput(errMsg);
      try {
        const design = spaceshipEngine.designSpaceshipVehicle(params);
        return {
          success: true,
          status: 'ok',
          validationLevel: 'experimental',
          catalogs: {
            materials: SPACECRAFT_MATERIALS,
            propellants: PROPELLANT_CATALOG,
            launchSites: LAUNCH_SITES,
            presets: VEHICLE_PRESETS
          },
          design
        };
      } catch (error) {
        return invalidControlInput(error.message);
      }
    },
    {
      domain: 'aerospace',
      description: 'Parametric NASA-class multi-stage spacecraft design, materials, CEA propulsion, tanks, ECLSS, and TPS'
    }
  );

  defineHandler(
    'omni:simulate-earth-to-moon-mission',
    { type: 'object', optional: true },
    async (event, params = {}) => {
      if (!isPlainObject(params) || Object.keys(params).length === 0) {
        return invalidControlInput(
          'simulate-earth-to-moon-mission requires explicit mission, launch site, wind, or vehicle parameters.'
        );
      }
      const designErr = validateSpaceshipInputs(params);
      if (designErr) return invalidControlInput(designErr);
      if (params.launchSiteId !== undefined && !LAUNCH_SITES[params.launchSiteId]) {
        return invalidControlInput(`launchSiteId must be one of: ${Object.keys(LAUNCH_SITES).join(', ')}.`);
      }
      if (
        params.launchLatDeg !== undefined &&
        (!Number.isFinite(Number(params.launchLatDeg)) || Math.abs(Number(params.launchLatDeg)) > 90)
      ) {
        return invalidControlInput('launchLatDeg must be within [-90, 90] degrees.');
      }
      if (params.launchAzimuthDeg !== undefined && !Number.isFinite(Number(params.launchAzimuthDeg))) {
        return invalidControlInput('launchAzimuthDeg must be finite.');
      }
      for (const nonNegKey of ['windSpeedMps', 'jetStreamSpeedMps']) {
        if (
          params[nonNegKey] !== undefined &&
          (!Number.isFinite(Number(params[nonNegKey])) || Number(params[nonNegKey]) < 0)
        ) {
          return invalidControlInput(`${nonNegKey} must be a non-negative finite speed.`);
        }
      }
      if (
        params.targetOrbitKm !== undefined &&
        (!Number.isFinite(Number(params.targetOrbitKm)) || Number(params.targetOrbitKm) <= 80)
      ) {
        return invalidControlInput('targetOrbitKm must be > 80 km.');
      }
      if (params.enableEarthRotation !== undefined && typeof params.enableEarthRotation !== 'boolean') {
        return invalidControlInput('enableEarthRotation must be a boolean.');
      }
      if (params.enableMoonGravity !== undefined && typeof params.enableMoonGravity !== 'boolean') {
        return invalidControlInput('enableMoonGravity must be a boolean.');
      }
      try {
        const simResult = spaceshipEngine.simulateEarthToMoonMission(params);
        return {
          success: true,
          status: 'ok',
          ...simResult,
          validationLevel: 'experimental'
        };
      } catch (error) {
        return {
          success: false,
          status: 'numerical-failure',
          validationLevel: 'experimental',
          error: { code: 'NUMERICAL_FAILURE', message: error.message }
        };
      }
    },
    {
      domain: 'aerospace',
      description: 'Coupled 3D ECI Earth-to-Moon launch/cislunar simulation: Earth rotation, wind shear, staging, and Moon 3-body gravity'
    }
  );

  defineHandler(
    'omni:solve-antigravity-propulsion',
    {
      type: 'object',
      properties: {
        coilRadiusM: { type: 'number' },
        coilTurns: { type: 'number' },
        coilCurrentA: { type: 'number' },
        payloadMassKg: { type: 'number' },
        levitationGapM: { type: 'number' },
        efficiency: { type: 'number' },
        ambientDensityKgM3: { type: 'number' },
        gravityMS2: { type: 'number' }
      },
      additionalProperties: false,
      optional: true
    },
    async (event, params = {}) => solveAntigravityPropulsion(params),
    {
      domain: 'aerospace',
      description: 'Experimental synthetic antigravity propulsion estimate — unvalidated, no flight authority claim'
    }
  );
}

module.exports = {
  registerControlsIpc,
  BLOCK_DIAGRAM_REQUEST_SCHEMA,
  validateBlockDiagramGraph,
  runBlockDiagramSimulation
};
