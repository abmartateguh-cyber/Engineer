'use strict';

const assert = require('assert');
const { ResidualDAESolver, HierarchicalStateflowEngine, FlightCodeGenerator } = require('../src/core/controls/dae_stateflow_codegen');
const { SlurmPbsJobManager, OutOfCoreSparseSolver } = require('../src/core/hpc/slurm_pbs_outofcore_hpc');

function runWS5ControlsHpcTests() {
  console.log('\n====================================================');
  console.log('   Workstream 5: Controls DAE, Stateflow & HPC      ');
  console.log('====================================================\n');

  let passed = 0;
  let total = 0;

  function test(name, fn) {
    total++;
    try {
      fn();
      passed++;
      console.log(`  ✓ PASSED: ${name}`);
    } catch (err) {
      console.error(`  ✗ FAILED: ${name}`);
      console.error(err);
      throw err;
    }
  }

  test('ResidualDAESolver solves implicit DAE system F(t, x, x_dot) = 0', () => {
    // Decay equation: x_dot + 2*x = 0 => exact x(t) = x0 * exp(-2*t)
    // Residual F = x_dot + 2*x
    const res = ResidualDAESolver.solveImplicitDAE({
      residualFn: (t, x, xDot) => [xDot[0] + 2.0 * x[0]],
      initialX: [1.0]
    }, { dt: 0.05, totalTime: 0.5 });

    assert.strictEqual(res.times.length, res.states.length);
    const finalState = res.states[res.states.length - 1][0];
    const expected = Math.exp(-2.0 * 0.5); // ~0.3678
    assert(Math.abs(finalState - expected) < 0.02);
  });

  test('HierarchicalStateflowEngine manages discrete states, events, and actions', () => {
    let motorRunning = false;
    const chart = new HierarchicalStateflowEngine({
      initialState: 'IDLE',
      states: [
        {
          id: 'IDLE',
          onEntry: (ctx) => { ctx.mode = 'IDLE'; motorRunning = false; }
        },
        {
          id: 'RUNNING',
          onEntry: (ctx) => { ctx.mode = 'RUNNING'; motorRunning = true; },
          onExit: (ctx) => { motorRunning = false; }
        },
        {
          id: 'FAULT',
          onEntry: (ctx) => { ctx.mode = 'FAULT'; motorRunning = false; }
        }
      ],
      transitions: [
        { from: 'IDLE', to: 'RUNNING', event: 'START' },
        { from: 'RUNNING', to: 'IDLE', event: 'STOP' },
        { from: 'RUNNING', to: 'FAULT', event: 'OVERHEAT' },
        { from: 'FAULT', to: 'IDLE', event: 'RESET' }
      ]
    });

    assert.strictEqual(chart.currentState, 'IDLE');
    assert.strictEqual(motorRunning, false);

    // Event START transitions IDLE -> RUNNING
    chart.step('START');
    assert.strictEqual(chart.currentState, 'RUNNING');
    assert.strictEqual(motorRunning, true);

    // Event OVERHEAT transitions RUNNING -> FAULT
    chart.step('OVERHEAT');
    assert.strictEqual(chart.currentState, 'FAULT');
    assert.strictEqual(motorRunning, false);

    // Event RESET transitions FAULT -> IDLE
    chart.step('RESET');
    assert.strictEqual(chart.currentState, 'IDLE');
  });

  test('FlightCodeGenerator produces valid MISRA-C and #![no_std] Rust code', () => {
    const cCode = FlightCodeGenerator.generateMISRAC({
      controllerName: 'ElevatorActuator',
      sampleTimeSec: 0.02
    });
    assert(cCode.includes('ElevatorActuator_Init'));
    assert(cCode.includes('ElevatorActuator_Step'));
    assert(cCode.includes('#define ELEVATORACTUATOR_SAMPLE_TIME_S'));

    const rustCode = FlightCodeGenerator.generateEmbeddedRust({
      controllerName: 'AileronActuator'
    });
    assert(rustCode.includes('#![no_std]'));
    assert(rustCode.includes('pub struct AileronActuator'));
    assert(rustCode.includes('pub fn step'));
  });

  test('SlurmPbsJobManager generates batch scripts and provenance chain', () => {
    const slurmScript = SlurmPbsJobManager.generateBatchScript({
      scheduler: 'slurm',
      jobName: 'fea_aero_run',
      numNodes: 2,
      numCoresPerNode: 64,
      command: 'mpirun -np 128 ./fea_solver mesh.h5'
    });
    assert(slurmScript.includes('#SBATCH --job-name=fea_aero_run'));
    assert(slurmScript.includes('#SBATCH --nodes=2'));
    assert(slurmScript.includes('#SBATCH --ntasks-per-node=64'));

    const pbsScript = SlurmPbsJobManager.generateBatchScript({
      scheduler: 'pbs',
      jobName: 'cfd_mesh_refine',
      command: 'mpirun -np 32 ./openfoam_case'
    });
    assert(pbsScript.includes('#PBS -N cfd_mesh_refine'));

    const prov = SlurmPbsJobManager.createProvenanceChain({
      requestPayload: JSON.stringify({ mesh: 'wing.step', dof: 50000 }),
      jobId: 'slurm-129481',
      executableName: 'omnieng-cfd',
      outputArtifactData: 'pressure_field_binary_payload'
    });
    assert.strictEqual(typeof prov.provenanceSeal, 'string');
    assert.strictEqual(prov.provenanceSeal.length, 64);
  });

  test('OutOfCoreSparseSolver solves SPD linear system within memory bounds', () => {
    const dim = 10;
    const solver = new OutOfCoreSparseSolver(dim, { blockSize: 4, maxHeapBytes: 1048576 });

    // Tridiagonal SPD matrix: 4 on diagonal, -1 on off-diagonals
    for (let i = 0; i < dim; i++) {
      solver.add(i, i, 4.0);
      if (i > 0) {
        solver.add(i, i - 1, -1.0);
        solver.add(i - 1, i, -1.0);
      }
    }

    const b = new Float64Array(dim).fill(2.0);
    const x = solver.solve(b);

    assert.strictEqual(x.length, dim);
    for (let i = 0; i < dim; i++) {
      assert(Number.isFinite(x[i]));
      assert(x[i] > 0); // Positive solution
    }
  });

  console.log(`\n  Result: ${passed}/${total} Workstream 5 tests passed!\n`);
  return { total, passed, failed: total - passed };
}

module.exports = { runWS5ControlsHpcTests };

if (require.main === module) {
  runWS5ControlsHpcTests();
}
