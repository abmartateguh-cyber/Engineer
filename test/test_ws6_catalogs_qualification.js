'use strict';

const assert = require('assert');
const { ProvenanceCatalogRegistry } = require('../src/core/materials/provenance_catalog_registry');
const { QualificationKitRunner } = require('../src/core/compliance/qualification_kit_runner');

function runWS6CatalogsQualificationTests() {
  console.log('\n====================================================');
  console.log('   Workstream 6: Catalogs & Qualification Tests     ');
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

  test('ProvenanceCatalogRegistry lists authoritative catalogs and computes digests', () => {
    const list = ProvenanceCatalogRegistry.listCatalogs();
    assert(list.length >= 3);
    assert(list.some((c) => c.id === 'MMPDS_STRUCTURAL_METALS'));
    assert(list.some((c) => c.id === 'SCHOTT_OPTICAL_GLASS'));
    assert(list.some((c) => c.id === 'IAPWS_IF97_WATER_STEAM'));

    const samplePayload = {
      alloy: 'AL6061-T6',
      yieldMpa: 276.0
    };
    const expectedDigest = ProvenanceCatalogRegistry.computeCatalogDigest(samplePayload);
    const verification = ProvenanceCatalogRegistry.verifyCatalog('MMPDS_STRUCTURAL_METALS', samplePayload, {
      temperatureK: 298.15,
      pressurePa: 101325,
      expectedDigest
    });

    assert.strictEqual(verification.verified, true);
    assert.strictEqual(verification.withinBounds, true);
    assert.strictEqual(typeof verification.digest, 'string');
    assert.strictEqual(verification.digest.length, 64);

    const tampered = ProvenanceCatalogRegistry.verifyCatalog('MMPDS_STRUCTURAL_METALS', { alloy: 'AL6061-T6', yieldMpa: 999 }, {
      expectedDigest
    });
    assert.strictEqual(tampered.verified, false);
  });

  test('ProvenanceCatalogRegistry detects operational boundary violations', () => {
    const verification = ProvenanceCatalogRegistry.verifyCatalog('MMPDS_STRUCTURAL_METALS', {
      alloy: 'AL6061-T6'
    }, { temperatureK: 950.0 }); // 950 K exceeds 600 K limit for Aluminum

    assert.strictEqual(verification.verified, false);
    assert.strictEqual(verification.withinBounds, false);
    assert(verification.warnings.length > 0);
  });

  test('QualificationKitRunner evaluates DO-330 TQL-5 requirements', () => {
    const result = QualificationKitRunner.evaluateDO330Qualification({
      totalTests: 678,
      passedTests: 678,
      failedTests: 0,
      statementCoveragePercent: 88.5,
      branchCoveragePercent: 84.2,
      openDefects: 0,
      targetTql: 'do330:TQL-5'
    });

    assert.strictEqual(result.qualifies, true);
    assert.strictEqual(result.verdict, 'evidence-satisfies-do330:TQL-5');
    assert.strictEqual(result.certificationClaimed, false);
    assert.strictEqual(typeof result.qualificationHash, 'string');
  });

  test('QualificationKitRunner verifies ASME Section VIII Div 2 Part 5 SCL stress limits', () => {
    // 5 samples along a wall thickness of 20 mm
    // In-plane tension 80 MPa + linear bending 40 MPa
    const sclSamples = [
      { s: 0,  σxx: 120, σyy: 0, σzz: 0, τxy: 0, τyz: 0, τzx: 0 },
      { s: 5,  σxx: 100, σyy: 0, σzz: 0, τxy: 0, τyz: 0, τzx: 0 },
      { s: 10, σxx: 80,  σyy: 0, σzz: 0, τxy: 0, τyz: 0, τzx: 0 },
      { s: 15, σxx: 60,  σyy: 0, σzz: 0, τxy: 0, τyz: 0, τzx: 0 },
      { s: 20, σxx: 40,  σyy: 0, σzz: 0, τxy: 0, τyz: 0, τzx: 0 }
    ];

    const asmeResult = QualificationKitRunner.evaluateASMEStressLimits(sclSamples, {
      Sm: 138.0 // 138 MPa limit for carbon steel
    });

    assert.strictEqual(asmeResult.compliant, true);
    // Membrane stress Pm should equal 80 MPa
    assert(Math.abs(asmeResult.membraneStressPm - 80) < 1e-4);
    // Bending stress Pb should equal 40 MPa
    assert(Math.abs(asmeResult.bendingStressPb - 40) < 1e-4);
    // Combined Pm + Pb = 120 <= 1.5 * 138 = 207 MPa
    assert(asmeResult.combinedPmPb < 1.5 * 138);
    assert.strictEqual(asmeResult.checks.membraneLimitPmLeSm.passed, true);
    assert.strictEqual(asmeResult.checks.combinedLimitPmPbLe15Sm.passed, true);
  });

  console.log(`\n  Result: ${passed}/${total} Workstream 6 tests passed!\n`);
  return { total, passed, failed: total - passed };
}

module.exports = { runWS6CatalogsQualificationTests };

if (require.main === module) {
  runWS6CatalogsQualificationTests();
}
