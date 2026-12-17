/** Experimental smoke checks for the synthetic antigravity propulsion screening model.
 *  These checks exercise code paths and simple invariants; they are not independent
 *  reference comparisons, standards assessments, or flight-design validation.
 */

const assert = require('assert');
const {
  solveAntigravityPropulsion,
  ANTIGRAVITY_MODEL,
  defaults
} = require('../src/core/aerospace/antigravity_propulsion');

const MU0 = 4 * Math.PI * 1e-7;

function runAntigravityPropulsionTests() {
  let passedTests = 0;
  let totalTests = 0;

  function runTest(name, fn) {
    totalTests++;
    try {
      fn();
      console.log(`  ✓ PASSED: ${name}`);
      passedTests++;
    } catch (err) {
      console.error(`  ✗ FAILED: ${name}`);
      console.error(`    ${err.message}`);
    }
  }

  console.log('================================================================');
  console.log('   EXPERIMENTAL ANTIGRAVITY PROPULSION SMOKE CHECKS ONLY      ');
  console.log('   NO INDEPENDENT REFERENCE OR STANDARDS VALIDATION           ');
  console.log('================================================================');

  // -----------------------------------------------------------------------------
  // [SUITE 1] Defaults
  // -----------------------------------------------------------------------------
  console.log('\n[SUITE 1] Defaults run');

  runTest('Defaults succeed with finite result fields', () => {
    const result = solveAntigravityPropulsion();
    assert.strictEqual(result.success, true);
    assert.strictEqual(result.status, 'computed');
    assert.strictEqual(result.validationLevel, 'experimental');
    assert(
      [
        result.liftForceN,
        result.netLiftN,
        result.weightN,
        result.requiredPowerKW,
        result.specificPowerKWPerKg,
        result.effectiveG,
        result.stabilityMarginPercent,
        result.fieldStrengthT,
        result.hoverCeilingM
      ].every(Number.isFinite)
    );
  });

  runTest('Defaults produce positive lift, weight ~150g, and positive field', () => {
    const result = solveAntigravityPropulsion();
    assert(result.liftForceN > 0, 'Default lift must be positive');
    assert(Math.abs(result.weightN - 150 * 9.80665) < 1e-9, 'Weight must be 150 * g');
    assert(result.fieldStrengthT > 0, 'Field strength must be positive');
    assert.strictEqual(result.fieldCapped, false);
  });

  runTest('Defaults match the model registry', () => {
    assert.strictEqual(ANTIGRAVITY_MODEL.name, 'Experimental antigravity propulsion estimate');
    assert.strictEqual(ANTIGRAVITY_MODEL.validated, false);
    assert.strictEqual(defaults.coilRadiusM, 0.5);
    assert.strictEqual(defaults.payloadMassKg, 150);
  });

  // -----------------------------------------------------------------------------
  // [SUITE 2] Monotonic physics
  // -----------------------------------------------------------------------------
  console.log('\n[SUITE 2] Monotonic physics');

  runTest('Doubling coil current quadruples lift and power (within 1%)', () => {
    const base = solveAntigravityPropulsion();
    const doubled = solveAntigravityPropulsion({ coilCurrentA: 240 });
    const liftRatio = doubled.liftForceN / base.liftForceN;
    const powerRatio = doubled.requiredPowerKW / base.requiredPowerKW;
    assert(Math.abs(liftRatio - 4) < 0.01, `Lift ratio ${liftRatio} should be ~4`);
    assert(Math.abs(powerRatio - 4) < 0.01, `Power ratio ${powerRatio} should be ~4`);
  });

  runTest('Doubling radius quadruples lift but halves field strength (within 1%)', () => {
    const base = solveAntigravityPropulsion();
    const doubledRadius = solveAntigravityPropulsion({ coilRadiusM: 1.0 });
    const liftRatio = doubledRadius.liftForceN / base.liftForceN;
    const fieldRatio = doubledRadius.fieldStrengthT / base.fieldStrengthT;
    assert(Math.abs(liftRatio - 4) < 0.01, `Lift ratio ${liftRatio} should be ~4 (area ~ r^2)`);
    assert(Math.abs(fieldRatio - 0.5) < 0.01, `Field ratio ${fieldRatio} should be ~0.5`);
  });

  // -----------------------------------------------------------------------------
  // [SUITE 3] Hover ceiling
  // -----------------------------------------------------------------------------
  console.log('\n[SUITE 3] Hover ceiling');

  runTest('Strong coil hover ceiling exceeds levitation gap; weak coil ceiling may be below gap', () => {
    const strong = solveAntigravityPropulsion({
      coilTurns: 1000,
      coilCurrentA: 1000,
      efficiency: 1,
      levitationGapM: 0.3
    });
    assert(strong.hoverCeilingM > 0.3, 'Strong coil ceiling must exceed gap');

    const weak = solveAntigravityPropulsion({
      coilTurns: 10,
      coilCurrentA: 10,
      efficiency: 0.35,
      levitationGapM: 0.3
    });
    assert(Number.isFinite(weak.hoverCeilingM), 'Weak coil ceiling must remain finite');
    assert(weak.hoverCeilingM < 0.3, 'Weak coil ceiling may be below the gap');
  });

  runTest('Lift at hover ceiling matches weight (tolerance 3%)', () => {
    const result = solveAntigravityPropulsion({
      coilTurns: 1000,
      coilCurrentA: 1000,
      efficiency: 1,
      levitationGapM: 0.3
    });
    const areaM2 = Math.PI * result.inputs.coilRadiusM * result.inputs.coilRadiusM;
    const liftAtCeiling =
      (result.inputs.efficiency *
        (MU0 *
          result.inputs.coilTurns *
          result.inputs.coilTurns *
          result.inputs.coilCurrentA *
          result.inputs.coilCurrentA *
          areaM2)) /
      (2 * result.hoverCeilingM * result.hoverCeilingM);
    assert(
      Math.abs(liftAtCeiling - result.weightN) < 0.03 * result.weightN,
      `Lift at ceiling ${liftAtCeiling} should match weight ${result.weightN} within 3%`
    );
  });

  // -----------------------------------------------------------------------------
  // [SUITE 4] Error paths
  // -----------------------------------------------------------------------------
  console.log('\n[SUITE 4] Error paths');

  runTest('Non-finite parameters fail with INVALID_NUMERIC', () => {
    for (const key of Object.keys(defaults)) {
      const nanResult = solveAntigravityPropulsion({ [key]: NaN });
      assert.strictEqual(nanResult.success, false);
      assert.strictEqual(nanResult.error.code, 'INVALID_NUMERIC');
      const infResult = solveAntigravityPropulsion({ [key]: Infinity });
      assert.strictEqual(infResult.success, false);
      assert.strictEqual(infResult.error.code, 'INVALID_NUMERIC');
    }
  });

  runTest('Negative radius, zero payload, and non-integer turns fail with INVALID_INPUT', () => {
    assert.strictEqual(solveAntigravityPropulsion({ coilRadiusM: -1 }).error.code, 'INVALID_INPUT');
    assert.strictEqual(solveAntigravityPropulsion({ payloadMassKg: 0 }).error.code, 'INVALID_INPUT');
    assert.strictEqual(solveAntigravityPropulsion({ coilTurns: 10.5 }).error.code, 'INVALID_INPUT');
    assert.strictEqual(solveAntigravityPropulsion({ coilTurns: 0 }).error.code, 'INVALID_INPUT');
  });

  runTest('Negative current and huge radius fail with OUT_OF_RANGE', () => {
    assert.strictEqual(solveAntigravityPropulsion({ coilCurrentA: -5 }).error.code, 'OUT_OF_RANGE');
    assert.strictEqual(solveAntigravityPropulsion({ coilRadiusM: 1e6 }).error.code, 'OUT_OF_RANGE');
    assert.strictEqual(solveAntigravityPropulsion({ coilCurrentA: 2e6 }).error.code, 'OUT_OF_RANGE');
  });

  // -----------------------------------------------------------------------------
  // [SUITE 5] Field cap
  // -----------------------------------------------------------------------------
  console.log('\n[SUITE 5] Field cap');

  runTest('Extreme coil parameters cap field at 20 T and still succeed', () => {
    const result = solveAntigravityPropulsion({
      coilTurns: 1e6,
      coilCurrentA: 1e6,
      coilRadiusM: 0.5
    });
    assert.strictEqual(result.success, true);
    assert.strictEqual(result.fieldCapped, true);
    assert.strictEqual(result.warnedFieldCap, true);
    assert(result.fieldStrengthT <= 20.001, `Field ${result.fieldStrengthT} must be capped near 20 T`);
    assert(Number.isFinite(result.liftForceN) && result.liftForceN > 0);
  });

  // -----------------------------------------------------------------------------
  // [SUITE 6] Specific power sanity
  // -----------------------------------------------------------------------------
  console.log('\n[SUITE 6] Specific power sanity');

  runTest('Specific power is positive and consistent with required power', () => {
    const result = solveAntigravityPropulsion();
    assert(result.requiredPowerKW / 1000 > 0, 'requiredPowerKW / 1000 must be positive');
    assert(
      Math.abs(result.specificPowerKWPerKg - result.requiredPowerKW / result.inputs.payloadMassKg) < 1e-9
    );
  });

  // -----------------------------------------------------------------------------
  // [SUITE 7] Stability margin bounds
  // -----------------------------------------------------------------------------
  console.log('\n[SUITE 7] Stability margin bounds');

  runTest('Stability margin stays within [-100, 500]', () => {
    const strong = solveAntigravityPropulsion({ coilTurns: 1000, coilCurrentA: 1000 });
    const weak = solveAntigravityPropulsion({ coilCurrentA: 0 });
    assert(strong.stabilityMarginPercent >= -100 && strong.stabilityMarginPercent <= 500);
    assert(weak.stabilityMarginPercent >= -100 && weak.stabilityMarginPercent <= 500);
    assert.strictEqual(strong.stabilityMarginPercent, 500);
    assert.strictEqual(weak.stabilityMarginPercent, -100);
  });

  // -----------------------------------------------------------------------------
  // [SUITE 8] Idempotence
  // -----------------------------------------------------------------------------
  console.log('\n[SUITE 8] Idempotence');

  runTest('Same parameters produce identical results', () => {
    const params = { coilTurns: 250, coilCurrentA: 480, coilRadiusM: 0.75, efficiency: 0.5 };
    const first = solveAntigravityPropulsion(params);
    const second = solveAntigravityPropulsion(params);
    assert.deepStrictEqual(second, first);
  });

  console.log('================================================================');
  console.log(`  SUMMARY: ${passedTests}/${totalTests} passed`);
  console.log('================================================================');

  return { total: totalTests, passed: passedTests };
}

module.exports = { runAntigravityPropulsionTests };

if (require.main === module) {
  const res = runAntigravityPropulsionTests();
  if (res.passed !== res.total) {
    process.exitCode = 1;
  }
}
