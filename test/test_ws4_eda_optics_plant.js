'use strict';

const assert = require('assert');
const { LibertyTableLookup, LibertySTASignoffEngine } = require('../src/core/eda/liberty_sta_signoff');
const { BSIM4Model, PolygonDRCEngine, NetlistLVSEngine } = require('../src/core/eda/bsim4_drc_lvs_signoff');
const { WaveNonSequentialOpticsEngine } = require('../src/core/optics/wave_nonsequential_optics');
const { IapwsIF97 } = require('../src/core/plant/steam_tables_iapws');
const { MultiphaseFlashEngine, WaterHammerMOCEngine, ASMEPipingB313Engine } = require('../src/core/plant/multiphase_column_piping');

function runWS4EdaOpticsPlantTests() {
  console.log('\n====================================================');
  console.log('   Workstream 4: EDA Signoff, Optics & Plant Tests  ');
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

  test('LibertyTableLookup performs exact 2D NLDM bilinear interpolation', () => {
    const table = {
      index1: [0.01, 0.05], // slew (ns)
      index2: [0.005, 0.020], // cap (pF)
      values: [
        [0.030, 0.060],
        [0.040, 0.080]
      ]
    };

    // Test at exact midpoint: slew = 0.03, cap = 0.0125
    // f00 = 0.030, f10 = 0.040, f01 = 0.060, f11 = 0.080
    // u = 0.5, v = 0.5 => f = 0.25 * (0.03 + 0.04 + 0.06 + 0.08) = 0.0525 ns
    const delay = LibertyTableLookup.interpolate2D(table, 0.03, 0.0125);
    assert(Math.abs(delay - 0.0525) < 1e-6);
  });

  test('LibertySTASignoffEngine computes path slack with OCV derating', () => {
    const signoff = LibertySTASignoffEngine.analyzeSignoffPath({
      cells: [
        { name: 'INV_X1', loadCapPf: 0.01, inputSlewNs: 0.02 },
        { name: 'NAND2_X1', loadCapPf: 0.015, inputSlewNs: 0.03 }
      ],
      clockPeriodNs: 1.0,
      clockSkewNs: 0.05,
      setupConstraintNs: 0.08,
      holdConstraintNs: 0.03
    });

    assert.strictEqual(typeof signoff.timingSignoffPassed, 'boolean');
    assert(signoff.setup.slackNs !== undefined);
    assert(signoff.hold.slackNs !== undefined);
    assert.strictEqual(signoff.stages.length, 2);
  });

  test('BSIM4Model evaluates physical MOSFET I-V curves across linear and saturation', () => {
    const nmos = { type: 'nmos', W: 1.0e-6, L: 0.13e-6, vth0: 0.35 };

    // Subthreshold condition (Vgs < Vth0)
    const sub = BSIM4Model.evaluateIV(nmos, { Vgs: 0.2, Vds: 1.0 });
    assert.strictEqual(sub.regime, 'subthreshold');
    assert(sub.Ids > 0 && sub.Ids < 1e-6); // Sub-microamp level

    // Saturation condition (Vgs > Vth0, Vds high)
    const sat = BSIM4Model.evaluateIV(nmos, { Vgs: 1.0, Vds: 1.2 });
    assert.strictEqual(sat.regime, 'saturation');
    assert(sat.Ids > 1e-5); // Substantial forward current
    assert(sat.Vdsat > 0);
  });

  test('PolygonDRCEngine and NetlistLVSEngine report violations and matches', () => {
    // DRC test
    const polys = [
      { id: 'poly1', layer: 'metal1', points: [{ x: 0, y: 0 }, { x: 0.08, y: 0 }, { x: 0.08, y: 1 }, { x: 0, y: 1 }] }
    ];
    const drc = PolygonDRCEngine.runDRC(polys, { minWidth: { metal1: 0.14 } });
    assert.strictEqual(drc.drcClean, false);
    assert.strictEqual(drc.violations.length, 1);

    // LVS test
    const sNet = {
      devices: [
        { id: 'M1', type: 'NMOS', pins: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' } }
      ]
    };
    const lNet = {
      devices: [
        { id: 'X1', type: 'NMOS', pins: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' } }
      ]
    };
    const lvs = NetlistLVSEngine.compareLVS(sNet, lNet);
    assert.strictEqual(lvs.lvsMatch, true);
  });

  test('WaveNonSequentialOpticsEngine computes Strehl ratio and MTF diffraction limits', () => {
    // Unaberrated system (W = 0) must yield Strehl = 1.0
    const diff = WaveNonSequentialOpticsEngine.computeDiffractionMTF({
      gridSize: 32,
      wavelengthNm: 550,
      fNumber: 4.0,
      wavefrontAberrationFn: () => 0.0
    });

    assert(Math.abs(diff.strehlRatio - 1.0) < 1e-3);
    assert.strictEqual(diff.isDiffractionLimited, true);
    assert(diff.airyDiskRadiusUm > 0);
    assert.strictEqual(diff.mtfSamples.length, 11);
  });

  test('IapwsIF97 identifies and evaluates Region 1, 2, 3, 4, and 5 properties', () => {
    // Region 1: Compressed liquid at 300 K, 10 MPa
    const r1 = IapwsIF97.getPropertiesPT(10e6, 300);
    assert.strictEqual(r1.region, 1);
    assert(r1.rho > 900 && r1.rho < 1100);

    // Region 2: Superheated steam at 700 K, 1 MPa
    const r2 = IapwsIF97.getPropertiesPT(1e6, 700);
    assert.strictEqual(r2.region, 2);
    assert(r2.v > 0.1);

    // Region 3: Near-critical at 650 K, 25 MPa
    const r3 = IapwsIF97.getPropertiesPT(25e6, 650);
    assert.strictEqual(r3.region, 3);
    assert(r3.rho > 50 && r3.rho < 800);

    // Region 5: High-temperature gas at 1500 K, 10 MPa
    const r5 = IapwsIF97.getPropertiesPT(10e6, 1500);
    assert.strictEqual(r5.region, 5);
    assert(r5.h > 3e6);

    // Region 4: Saturation pressure at 373.15 K (100 C) ~ 101.3 kPa
    const pSat100C = IapwsIF97.saturationPressure(373.15);
    assert(Math.abs(pSat100C - 101325) / 101325 < 0.02);
  });

  test('MultiphaseFlashEngine and ASMEPipingB313Engine verify physical equilibrium & stresses', () => {
    // Rachford-Rice flash
    const flash = MultiphaseFlashEngine.solveRachfordRice({
      pressurePa: 1e6,
      temperatureK: 300,
      z: [0.5, 0.5],
      K: [2.5, 0.4] // Component 1 volatile, Component 2 heavy
    });

    assert.strictEqual(flash.isTwoPhase, true);
    assert(flash.vaporFraction > 0 && flash.vaporFraction < 1.0);
    assert(Math.abs(flash.x[0] + flash.x[1] - 1.0) < 1e-6);
    assert(Math.abs(flash.y[0] + flash.y[1] - 1.0) < 1e-6);

    // Water hammer Joukowsky surge
    const surge = WaterHammerMOCEngine.evaluateJoukowskySurge(
      { diameterM: 0.3, wallThicknessM: 0.01, pipeEPa: 200e9 },
      { densityKgM3: 1000, bulkModulusPa: 2.2e9 },
      2.0 // 2 m/s valve trip
    );
    assert(surge.waveSpeedMs > 1000 && surge.waveSpeedMs < 1500);
    assert(surge.joukowskySurgePa > 1e6); // > 1 MPa surge

    // ASME B31.3 Piping Flexibility
    const piping = ASMEPipingB313Engine.evaluateB313Flexibility({
      outsideDiameterM: 0.2191, // 8-inch pipe
      nominalThicknessM: 0.00818,
      inPlaneMomentNm: 5000,
      outOfPlaneMomentNm: 4000,
      torsionalMomentNm: 2000
    });
    assert.strictEqual(typeof piping.compliant, 'boolean');
    assert(piping.inPlaneSIF >= 1.0);
    assert(piping.allowableStressRangePa > 0);
  });

  console.log(`\n  Result: ${passed}/${total} Workstream 4 tests passed!\n`);
  return { total, passed, failed: total - passed };
}

module.exports = { runWS4EdaOpticsPlantTests };

if (require.main === module) {
  runWS4EdaOpticsPlantTests();
}
