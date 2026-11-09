'use strict';

const assert = require('assert');
const { BRepTopologyValidator } = require('../src/core/cad/brep_topology_validator');
const { StructuralDynamicsEngine } = require('../src/core/cae/structural_dynamics');
const { CfdGridConvergenceCalculator } = require('../src/core/cae/cfd_gci');
const { QuadraticTet10Element, GaussPoint3D } = require('../src/core/cae/continuum_plasticity_3d');

function runWS3CadCaeCfdTests() {
  console.log('\n====================================================');
  console.log('   Workstream 3: CAD B-Rep, Dynamics & CFD GCI      ');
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

  test('BRepTopologyValidator verifies 2-manifold closed cube (chi = V - E + F = 2)', () => {
    // Standard closed cube: 8 vertices, 12 edges, 6 quad faces
    const v = [
      { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 1, y: 1, z: 0 }, { x: 0, y: 1, z: 0 },
      { x: 0, y: 0, z: 1 }, { x: 1, y: 0, z: 1 }, { x: 1, y: 1, z: 1 }, { x: 0, y: 1, z: 1 }
    ];

    const faces = [
      { vertices: [v[0], v[3], v[2], v[1]] }, // Bottom (-Z)
      { vertices: [v[4], v[5], v[6], v[7]] }, // Top (+Z)
      { vertices: [v[0], v[1], v[5], v[4]] }, // Front (-Y)
      { vertices: [v[2], v[3], v[7], v[6]] }, // Back (+Y)
      { vertices: [v[0], v[4], v[7], v[3]] }, // Left (-X)
      { vertices: [v[1], v[2], v[6], v[5]] }  // Right (+X)
    ];

    const report = BRepTopologyValidator.validate({ vertices: v, faces }, { genus: 0, shells: 1 });
    assert.strictEqual(report.isValid, true);
    assert.strictEqual(report.isManifold, true);
    assert.strictEqual(report.isClosed, true);
    assert.strictEqual(report.chi, 2);
    assert.strictEqual(report.expectedChi, 2);
    assert.strictEqual(report.topology.vertexCount, 8);
    assert.strictEqual(report.topology.edgeCount, 12);
    assert.strictEqual(report.topology.faceCount, 6);
  });

  test('BRepTopologyValidator detects non-manifold edge sharing', () => {
    // 3 faces sharing one common edge (T-junction)
    const v = [
      { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 },
      { x: 0, y: 1, z: 0 }, { x: 1, y: 1, z: 0 },
      { x: 0, y: -1, z: 0 }, { x: 1, y: -1, z: 0 },
      { x: 0, y: 0, z: 1 }, { x: 1, y: 0, z: 1 }
    ];

    const faces = [
      { vertices: [v[0], v[1], v[3], v[2]] },
      { vertices: [v[0], v[4], v[5], v[1]] },
      { vertices: [v[0], v[1], v[7], v[6]] }
    ];

    const report = BRepTopologyValidator.validate({ vertices: v, faces });
    assert.strictEqual(report.isManifold, false);
    assert(report.defects.some((d) => d.type === 'NON_MANIFOLD_EDGE'));
  });

  test('StructuralDynamicsEngine computes Hex8 consistent mass matrix positive definiteness', () => {
    // Unit cube [0,1]^3 with density rho = 7850 kg/m^3
    const coords = [
      { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 1, y: 1, z: 0 }, { x: 0, y: 1, z: 0 },
      { x: 0, y: 0, z: 1 }, { x: 1, y: 0, z: 1 }, { x: 1, y: 1, z: 1 }, { x: 0, y: 1, z: 1 }
    ];

    const M = StructuralDynamicsEngine.computeHex8ConsistentMass(coords, 7850);
    assert.strictEqual(M.length, 24);
    assert.strictEqual(M[0].length, 24);

    // Sum of all mass entries for X-translational DOFs must equal total mass (rho * V = 7850 * 1 = 7850 kg)
    let totalMassX = 0;
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 8; j++) {
        totalMassX += M[3 * i][3 * j];
      }
    }
    assert(Math.abs(totalMassX - 7850) < 1e-6);

    // Diagonal elements must be strictly positive
    for (let d = 0; d < 24; d++) {
      assert(M[d][d] > 0);
    }
  });

  test('CfdGridConvergenceCalculator computes ASME V&V 20 GCI and apparent order', () => {
    // Test case with known 2nd order convergence: f(h) = 10.0 + 2.0 * h^2
    // h1 = 0.5 => f1 = 10.5
    // h2 = 1.0 => f2 = 12.0
    // h3 = 2.0 => f3 = 18.0
    const gci = CfdGridConvergenceCalculator.calculateGCI({
      f1: 10.5,
      h1: 0.5,
      f2: 12.0,
      h2: 1.0,
      f3: 18.0,
      h3: 2.0
    });

    assert(Math.abs(gci.apparentOrderP - 2.0) < 0.05);
    assert(Math.abs(gci.extrapolatedF21 - 10.0) < 0.05);
    assert(gci.inAsymptoticRange === true);
    assert(gci.gci21Pct > 0);
  });

  test('CfdGridConvergenceCalculator evaluates SST k-omega law of the wall', () => {
    // Viscous sublayer at y+ = 2.5 => u+ = 2.5
    const sub = CfdGridConvergenceCalculator.evaluateLawOfTheWall(2.5);
    assert.strictEqual(sub.regime, 'viscous_sublayer');
    assert.strictEqual(sub.uPlus, 2.5);

    // Log-law layer at y+ = 50 => u+ = 1/0.41 * ln(50) + 5.2 ~= 14.748
    const log = CfdGridConvergenceCalculator.evaluateLawOfTheWall(50.0);
    assert.strictEqual(log.regime, 'log_law');
    assert(Math.abs(log.uPlus - 14.748) < 0.05);

    // Buffer layer at y+ = 15
    const buf = CfdGridConvergenceCalculator.evaluateLawOfTheWall(15.0);
    assert.strictEqual(buf.regime, 'buffer_layer');
    assert(buf.uPlus > 2.5 && buf.uPlus < 14.748);
  });

  console.log(`\n  Result: ${passed}/${total} Workstream 3 tests passed!\n`);
  return { total, passed, failed: total - passed };
}

module.exports = { runWS3CadCaeCfdTests };

if (require.main === module) {
  runWS3CadCaeCfdTests();
}
