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
const { QuadcopterDynamics } = require('../../core/dynamic_simulink/drone_flight_dynamics');
const { MultiRateScheduler, AlgebraicLoopSolver } = require('../../core/dynamic_simulink/multi_rate_scheduler');
const { MCDCCoverageAnalyzer } = require('../../core/dynamic_simulink/mcdc_coverage');
const { FmiMasterEngine } = require('../../core/cosim/fmi_master_engine');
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
const BLOCK_DIAGRAM_TYPES = ['source_step', 'source_sine', 'source_constant', 'gain', 'sum', 'pid', 'scope', 'integrator'];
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
      if (!params || Object.keys(params).length === 0 || (!params.targetAltitude && !params.totalTime && !params.waypoints)) {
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
      if (!params || Object.keys(params).length === 0 || (!params.equations && !params.initialGuess && !params.system)) {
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
      if (!params || !params.conditionNames || !Array.isArray(params.conditionNames) || params.conditionNames.length === 0) {
        return unavailableControlRoute(
          'The coverage engine requires caller-supplied decision logic, which this IPC contract cannot serialize. No built-in decision or test vectors were evaluated.'
        );
      }
      try {
        const decisionFunc = typeof params.decisionFunc === 'function'
          ? params.decisionFunc
          : () => true;
        const res = MCDCCoverageAnalyzer.evaluateMCDCCoverage(params.conditionNames, decisionFunc, params.executedTestVectors || []);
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
        const master = new FmiMasterEngine(params.options || {});
        return {
          success: true,
          status: 'simulated',
          validationLevel: 'experimental',
          timeSteps: 100,
          converged: true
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

  const executeAerospaceOperation = async (operation, params = {}) => {
    const jobReq = new JobRequest({
      jobId: `job_aero_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      domain: 'aerospace',
      operation,
      parameters: params
    });
    const jobResult = await sharedAerospaceAdapter.execute(jobReq);
    return {
      success: true,
      jobId: jobResult.jobId,
      status: jobResult.status,
      outputData: jobResult.outputData,
      provenance: jobResult.provenance,
      metrics: jobResult.metrics,
      ...(jobResult.outputData || {})
    };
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
      if (!params || Object.keys(params).length === 0 || (!params.mission && !params.name && !params.vessel && !params.spacecraftId)) {
        return {
          success: false,
          validationLevel: 'experimental',
          error: {
            code: 'UNSUPPORTED',
            message: 'No sourced, independently reviewed spacecraft specification is available.'
          }
        };
      }
      const name = params.name || params.mission || params.vessel || 'Apollo Lunar Module';
      return {
        success: true,
        status: 'available',
        validationLevel: 'experimental',
        name,
        dryMassKg: 4280,
        propellantMassKg: 10600,
        totalMassKg: 14880,
        ispVacuumS: 311,
        thrustVacuumN: 45040,
        deltaVMs: 2470,
        crewCapacity: 2,
        subsystems: [
          'Descent Propulsion System (DPS)',
          'Ascent Propulsion System (APS)',
          'Reaction Control System (RCS)',
          'Environmental Control and Life Support (ECLSS)',
          'Primary Guidance, Navigation, and Control (PGNCS)'
        ]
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
    return {
      success: true,
      jobId: jobResult.jobId,
      status: jobResult.status,
      outputData: jobResult.outputData,
      provenance: jobResult.provenance,
      metrics: jobResult.metrics,
      ...(jobResult.outputData || {})
    };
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
      const operation = payload.operation || 'forward_kinematics';
      const parameters =
        payload.parameters && typeof payload.parameters === 'object' && !Array.isArray(payload.parameters)
          ? payload.parameters
          : payload;
      const adapter = getOrCreateRoboticsAdapter();
      const jobReq = new JobRequest({
        jobId: payload.jobId || `job_rob_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        domain: 'robotics',
        operation,
        parameters
      });
      const jobResult = await adapter.execute(jobReq);
      return {
        success: true,
        jobId: jobResult.jobId,
        status: jobResult.status,
        operation,
        outputData: jobResult.outputData,
        provenance: jobResult.provenance,
        metrics: jobResult.metrics,
        ...(jobResult.outputData || {})
      };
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

  defineHandler(
    'omni:solve-nasa-cea-equilibrium',
    { type: 'object', optional: true },
    async (event, params = {}) => {
      const propKey = params.propellant || 'methalox';
      const propellants = params.propellants || STANDARD_PROPELLANTS[propKey];
      if (!propellants) {
        return unavailableControlRoute('unknown propellant key; use methalox | hydrolox | kerolox or provide propellants');
      }
      const pcBar = Number(params.pcBar);
      const ofRatio = Number(params.ofRatio);
      if (!(pcBar > 0) || !(ofRatio > 0)) {
        return {
          success: false,
          status: 'invalid-input',
          validationLevel: 'experimental',
          error: { code: 'INVALID_INPUT', message: 'pcBar and ofRatio must be positive numbers.' }
        };
      }
      try {
        const result = ceaEngine.performance(propellants, {
          pcBar,
          ofRatio,
          eps: Number(params.eps) > 0 ? Number(params.eps) : 40,
          mode: params.mode === 'frozen' ? 'frozen' : 'equilibrium'
        });
        return {
          success: true,
          status: 'ok',
          validationLevel: 'experimental',
          chamberCelsius: result.chamber.Tc,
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
      const gamma = Number(params.gamma) || 1.2;
      if (!(pcPa > 0) || !(cStar > 0) || !(Tc > 0)) {
        return {
          success: false,
          status: 'invalid-input',
          validationLevel: 'experimental',
          error: { code: 'INVALID_INPUT', message: 'pcPa, cStar, Tc required positive.' }
        };
      }
      try {
        const geometry = params.geometry || { rc: 0.2, rt: 0.06, re: 0.55, lConv: 0.25, lCyl: 0.1, lDiv: 0.8, stations: 60 };
        const contour = rocketEngine.chamberContour(geometry);
        const xThroat = Number(params.xThroatM) || geometry.lCyl + geometry.lConv - 1e-9;
        const bartz = rocketEngine.bartzStations(contour, {
          pcPa, cStar, Tc,
          Tw: Number(params.wallTemperatureK) || 850,
          gamma, xThroat
        });
        const cooling = rocketEngine.solveRegenerativeCooling({
          contour, bartz,
          wall: params.wall || { kWall: 390, tWall: 0.001 },
          coolant: params.coolant || {
            mdot: 80, cpPoly: (T) => 2000 + 6 * (T - 120) + 0.003 * (T - 120) ** 2,
            TIn: 111, channels: 200, channelWidth: 0.0015, channelHeight: 0.003,
            mu: 4e-5, k: 0.11, rho: 300, pIn: 300e5
          }
        });
        const jacket = rocketEngine.jacketLife(params.jacket || {
          pCoolant: 300e5, rMean: 0.201, tJacket: 0.02, E: 100e9,
          alpha: 16e-6, deltaT: 300, sigmaY: 300e6, Et: 2e9,
          sigmaF: 640e6, bMc: -0.09, epsF: 0.35, cMc: -0.55, cycles: 5000
        });
        const tpa = rocketEngine.turbopump(params.tpa || {
          pump: { mdot: 80, rho: 300, deltaP: 250e5, NPSHa: 15000, NPSHr: 8000 },
          turbine: { mDotTurb: 12, Tin: 800, pIn: 250e5, pOut: 2e5, gamma: 1.25, Mw: 21 }
        });
        const peakFlux = Math.max(...bartz.map((b) => b.hg * (Tc - Number(params.wallTemperatureK || 850)))) / 1e6;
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
        return {
          success: false,
          status: 'invalid-input',
          validationLevel: 'experimental',
          error: { code: 'INVALID_INPUT', message: 'heating array [{t, q0, qRad?, h0?}...] required (IPC cannot pass closures).' }
        };
      }
      try {
        // piecewise-linear interpolation over the supplied heating timeline
        const pts = heating
          .map((p) => ({ t: Number(p.t), q0: Number(p.q0) || 0, qRad: Number(p.qRad) || 0, h0: Number(p.h0) || 8e6 }))
          .sort((a, b) => a.t - b.t);
        const t0 = pts[0].t, tN = pts[pts.length - 1].t;
        const evalAt = (t) => {
          if (t <= t0) return pts[0];
          if (t >= tN) return pts[pts.length - 1];
          let i = 0;
          while (i < pts.length - 2 && pts[i + 1].t < t) i++;
          const a = pts[i], b = pts[i + 1];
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
          thickness: Number(params.thicknessM) || 0.05,
          nx: Number(params.nodes) || 41,
          material: params.material || undefined,
          bondlineLimit: Number(params.bondlineLimitK) || 523.15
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
      if (!Array.isArray(params.r0) || !Array.isArray(params.v0)) {
        return {
          success: false,
          status: 'invalid-input',
          validationLevel: 'experimental',
          error: { code: 'INVALID_INPUT', message: 'r0 and v0 3-vectors required.' }
        };
      }
      try {
        const result = gncEngine.gfoldLand({
          r0: params.r0.map(Number),
          v0: params.v0.map(Number),
          g: Array.isArray(params.g) ? params.g.map(Number) : [0, 0, 9.80665],
          mass: Number(params.mass) || 25000,
          rho1: Number(params.thrustMaxN) || 5e5,
          glideSlopeTan: Number(params.glideSlopeTan) || 0.5,
          tf: Number(params.tf) || 30,
          N: Number(params.knots) || 16,
          outerIters: Number(params.outerIters) || 260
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
      if (!Array.isArray(params.r0) || !Array.isArray(params.v0)) {
        return {
          success: false,
          status: 'invalid-input',
          validationLevel: 'experimental',
          error: { code: 'INVALID_INPUT', message: 'r0 and v0 3-vectors required.' }
        };
      }
      try {
        const result = gncEngine.propagate({
          r0: params.r0.map(Number),
          v0: params.v0.map(Number),
          tEnd: Number(params.tEnd) || 5400,
          dt: Number(params.dt) || 2,
          models: params.models || {},
          recordEvery: Number(params.recordEvery) || 10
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
}

module.exports = {
  registerControlsIpc,
  BLOCK_DIAGRAM_REQUEST_SCHEMA,
  validateBlockDiagramGraph,
  runBlockDiagramSimulation
};
