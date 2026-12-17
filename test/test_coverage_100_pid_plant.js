'use strict';

/**
 * OmniEng Comprehensive Bucket-2 Coverage & Defect-Verification Suite
 * Covers P&ID Studio UI, P&ID Engine, Plant IPC, Flowsheet/Distillation/MESH Solvers,
 * Thermodynamics, Piping/CAESAR/ASME, Rotating Drivers, Utilities, Relief Valves, and LNG Engines.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function runCoverage100PidPlantTests() {
  let total = 0;
  let passed = 0;
  let failed = 0;

  async function check(name, fn) {
    total++;
    try {
      await fn();
      passed++;
    } catch (err) {
      failed++;
      console.error(`  ✗ FAIL: ${name}: ${err && err.stack ? err.stack : err}`);
    }
  }

  // =========================================================================
  // WAVE A: 32 Thermodynamics, Piping, Rotating, Utilities, Valves & LNG Files
  // =========================================================================

  await check('activity_coefficient_models: NRTL low-temperature underflow & NaN azeotrope fallback', () => {
    const { ActivityCoefficientModels } = require('../src/core/plant/activity_coefficient_models');
    const underflow = ActivityCoefficientModels.evaluateNRTLBinary(0.5, -227.9);
    assert.strictEqual(underflow.y1, 0);
    assert.strictEqual(underflow.y2, 0);

    const nanAzeotrope = ActivityCoefficientModels.findAzeotrope('ethanol', 'water', 78.15, { b12: 1e9, alpha12: 0 });
    assert.strictEqual(nanAzeotrope.hasAzeotrope, false);
    assert.strictEqual(nanAzeotrope.azeotropeX1, 0.894);
    assert.strictEqual(nanAzeotrope.azeotropeY1, 0.894);
  });

  await check('activity_models_unifac_nrtl: NRTL/Wilson guards, UNIQUAC, ternary LLE flash, and UNIFAC', () => {
    const { ActivityModelsUNIFACNRTL } = require('../src/core/plant/activity_models_unifac_nrtl');
    const { OmniError } = require('../src/core/contracts/OmniError');
    const model = new ActivityModelsUNIFACNRTL();

    assert.throws(() => model.evaluateNRTL([1.0], 300), OmniError);
    assert.throws(() => model.evaluateNRTL([0.5, 0.5], 0), OmniError);
    const nrtlDefault = model.evaluateNRTL([0, 1], 300, null, null, null);
    assert.ok(nrtlDefault.every((g) => Number.isFinite(g) && g > 0));
    const nrtlZeroS = model.evaluateNRTL(
      [0, 0],
      300,
      [
        [0, 0],
        [0, 0]
      ],
      [
        [0, 0],
        [0, 0]
      ],
      [
        [0, 0.3],
        [0.3, 0]
      ]
    );
    assert.strictEqual(nrtlZeroS.length, 2);

    const wilsonSparse = model.evaluateWilson([0, 0], [[], []]);
    assert.strictEqual(wilsonSparse.length, 2);

    // UNIQUAC: validation guards, default r/q/tau, explicit tau, explicit du
    assert.throws(() => model.evaluateUNIQUAC([1], 300), OmniError);
    assert.throws(() => model.evaluateUNIQUAC([0.5, 0.5], -10), OmniError);
    const gUniqDefault = model.evaluateUNIQUAC([0.4, 0.6], 300);
    assert.ok(Math.abs(gUniqDefault[0] - 1) < 1e-9);
    const gUniqDu = model.evaluateUNIQUAC([0.5, 0.5], 298.15, {
      r: [0.92, 2.1055],
      q: [1.4, 1.972],
      du: [
        [0, 350],
        [-120, 0]
      ]
    });
    assert.ok(gUniqDu.every((g) => Number.isFinite(g) && g > 0));
    const gUniqTau = model.evaluateUNIQUAC([0, 1], 298.15, {
      r: [0.92, 2.1055],
      q: [1.4, 1.972],
      tau: [
        [1, 0.4],
        [1.2, 1]
      ]
    });
    assert.ok(gUniqTau.every((g) => Number.isFinite(g) && g > 0));

    // LLE Flash: validation errors, NRTL two-phase split, UNIQUAC two-phase split, single-phase & non-finite candidate fallback
    assert.throws(() => model.solveLLEFlash(), OmniError);
    assert.throws(() => model.solveLLEFlash({ z: [1], T: 300 }), OmniError);
    assert.throws(() => model.solveLLEFlash({ z: [0.5, 0.5], T: -1 }), OmniError);

    const aLle = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0]
    ];
    const bLle = [
      [0, 2331, -500],
      [2331, 0, 0],
      [-700, 0, 0]
    ];
    const alLle = [
      [0, 0.2, 0.2],
      [0.2, 0, 0.2],
      [0.2, 0.2, 0]
    ];
    const lleSplit = model.solveLLEFlash({
      z: [0.5, 0.3, 0.2],
      T: 298.15,
      aMatrix: aLle,
      bMatrix: bLle,
      alphaMatrix: alLle
    });
    assert.strictEqual(lleSplit.split, true);
    assert.strictEqual(lleSplit.converged, true);
    assert.ok(lleSplit.equilResidual < 1e-5);
    assert.ok(lleSplit.massResidual < 1e-6);

    const lleSingle = model.solveLLEFlash({
      z: [0, 0, 1],
      T: 298.15,
      aMatrix: aLle,
      bMatrix: bLle,
      alphaMatrix: alLle
    });
    assert.strictEqual(lleSingle.split, false);

    const lleUniquac = model.solveLLEFlash({
      z: [0.45, 0.45, 0.1],
      T: 298.15,
      model: 'uniquac',
      uniquacParams: {
        r: [0.92, 3.19, 2.11],
        q: [1.4, 2.4, 1.97],
        du: [
          [0, 900, -100],
          [900, 0, 100],
          [-100, 100, 0]
        ]
      }
    });
    assert.strictEqual(lleUniquac.converged, true);

    const lleNoFeasible = model.solveLLEFlash({
      z: [0.5, 0.3, 0.2],
      T: 298.15,
      alphaMatrix: [
        [0, NaN, 0],
        [NaN, 0, 0],
        [0, 0, 0]
      ]
    });
    assert.strictEqual(lleNoFeasible.converged, false);
    assert.strictEqual(lleNoFeasible.split, false);

    // UNIFAC: validation errors + ethanol/water positive deviation + infinite dilution + acetone/chloroform negative deviation
    assert.throws(() => model.evaluateUNIFAC([1], 300), OmniError);
    assert.throws(() => model.evaluateUNIFAC([0.5, 0.5], 0), OmniError);
    assert.throws(() => model.evaluateUNIFAC([0.5, 0.5], 300, { species: ['water'] }), OmniError);
    assert.throws(() => model.evaluateUNIFAC([0.5, 0.5], 300, { species: ['water', 'unknown_xyz'] }), OmniError);

    const gUnifac = model.evaluateUNIFAC([0.4, 0.6], 343.15, { species: ['ethanol', 'water'] });
    assert.strictEqual(gUnifac.length, 2);
    assert.ok(gUnifac.every((g) => Number.isFinite(g) && g > 1.0));
    const gUnifacInf = model.evaluateUNIFAC([0, 1], 351.4, { species: ['ethanol', 'water'] });
    assert.ok(Number.isFinite(gUnifacInf[0]) && gUnifacInf[0] > 3.0 && Math.abs(gUnifacInf[1] - 1.0) < 1e-9);
    const gUnifacLabels = model.evaluateUNIFAC([0.5, 0.5], 323.15, {}, ['acetone', 'chloroform']);
    assert.ok(gUnifacLabels.every((g) => Number.isFinite(g) && g > 0));
  });

  await check('api520_relief_valve: two-phase omega near 1.0 branch', () => {
    const { Api520ReliefValve } = require('../src/core/plant/api520_relief_valve');
    const res = Api520ReliefValve.sizeTwoPhaseOmega({
      massFlow: 5000,
      P1: 1000,
      rho_0: 100,
      rho_9: 90
    });
    assert.ok(Math.abs(res.criticalPressureRatio - Math.exp(-0.5)) < 1e-12);
    assert.ok(res.requiredArea_sq_mm > 0);
  });

  await check('dippr_database: validation errors, near-critical density, VLLE convergence & singular Jacobian', () => {
    const { ExperimentalPropertyComponent, ExperimentalPropertyDatabase } = require('../src/core/plant/dippr_database');
    assert.throws(() => new ExperimentalPropertyComponent(null), TypeError);
    assert.throws(() => new ExperimentalPropertyDatabase(['bad']), TypeError);

    const db = new ExperimentalPropertyDatabase([
      {
        id: 'w',
        name: 'Water',
        formula: 'H2O',
        family: 'Aqueous',
        mw: 18.015,
        pvEq: [73.649, -7258.2, -7.3037, 4.1653e-6, 2],
        pvTmin: 273.16,
        pvTmax: 647.096,
        rhoLEq: [4.1, 0.2435, 647.1, 0.2857],
        cpEq: [33363, 26790, 2610.5, 8896, 1169],
        muEq: [-52.843, 3703.6, 5.866, -5.879e-29, 10],
        kLEq: [-0.432, 0.0057255, -0.000008078]
      },
      {
        id: 'w2',
        name: 'Water2',
        formula: 'D2O',
        family: 'Aqueous',
        mw: 20.0,
        pvEq: [73.649, -7258.2, -7.3037, 4.1653e-6, 2],
        pvTmin: 273.16,
        pvTmax: 647.096
      },
      {
        id: 'hc',
        name: 'Hexane',
        formula: 'C6H14',
        family: 'Alkane',
        mw: 86.178,
        pvEq: [104.65, -6995.5, -12.702, 1.2381e-5, 2],
        pvTmin: 177.8,
        pvTmax: 507.6
      },
      {
        id: 'c10',
        name: 'Decane',
        formula: 'C10H22',
        family: 'Alkane',
        mw: 142.28,
        pvEq: [112.73, -9749.6, -13.245, 7.1266e-6, 2],
        pvTmin: 243.5,
        pvTmax: 617.7
      },
      {
        id: 'bad',
        name: 'Bad',
        formula: 'X',
        family: 'Aqueous',
        mw: 18,
        pvEq: [1000, 0, 0, 0, 0],
        pvTmin: 200,
        pvTmax: 400,
        rhoLEq: [1e308, 1e-10, 500, 1],
        cpEq: [-10, 0, 0, 0, 0],
        muEq: [1000, 0, 0, 0, 0],
        kLEq: [-1, 0, 0]
      },
      {
        id: 'underflow_rho',
        name: 'UnderRho',
        formula: 'U',
        family: 'Aqueous',
        mw: 18,
        rhoLEq: [1e308, 1e-300, 500, 1]
      }
    ]);

    const bad = db.get('bad');
    assert.throws(() => bad.getVaporPressure(300), RangeError);
    assert.throws(() => bad.getLiquidDensity(600), RangeError);
    assert.throws(() => db.get('underflow_rho').getLiquidDensity(300), RangeError);
    assert.throws(() => bad.getIdealGasCp(300), RangeError);
    assert.throws(() => bad.getLiquidViscosity(300), RangeError);
    assert.throws(() => bad.getLiquidThermalConductivity(300), RangeError);

    assert.throws(
      () => db.solveVLLEFlash({ components: ['w', 'hc'], feedFractions: [0.5, 0.5], temperatureK: 350, pressurePa: 0 }),
      TypeError
    );

    // 3-phase VLLE convergence (vapor + aqueous + organic at T=360 K, P=120000 Pa)
    const vlle3 = db.solveVLLEFlash({
      components: ['w', 'hc', 'c10'],
      feedFractions: [0.4, 0.4, 0.2],
      temperatureK: 360,
      pressurePa: 120000
    });
    assert.strictEqual(vlle3.converged, true);
    assert.ok(vlle3.phaseFractions.vaporV > 0);
    assert.ok(vlle3.phaseFractions.aqueousLiquidL1 > 0);
    assert.ok(vlle3.phaseFractions.organicLiquidL2 > 0);

    // Degenerate 2 identical-behavior aqueous species -> singular 2x2 Jacobian (detJ === 0 break)
    const sing = db.solveVLLEFlash({
      components: ['w', 'w2'],
      feedFractions: [0.5, 0.5],
      temperatureK: 350,
      pressurePa: 101325
    });
    assert.ok(sing);
  });

  await check(
    'dippr_expanded_catalog: missing file guard, search, count, name/id variants, Cp/H/rho edge branches & critical density fix',
    () => {
      const { DipprExpandedCatalog } = require('../src/core/plant/dippr_expanded_catalog');
      const origExists = fs.existsSync;
      try {
        fs.existsSync = () => false;
        assert.throws(() => new DipprExpandedCatalog(), /Chemical property catalog missing/);
      } finally {
        fs.existsSync = origExists;
      }

      const cat = new DipprExpandedCatalog();
      assert.ok(cat.count >= 60);
      assert.strictEqual(cat.getAllSpecies().length, cat.count);
      assert.ok(cat.search('methane').length >= 1);
      assert.deepStrictEqual(cat.search(''), []);

      // DEFECT REPRO: evalLiquidDensity above Tc must return physical critical density (~322 kg/m3 for water, NOT 322,272 kg/m3)
      const waterRhoCrit = cat.evalLiquidDensity('water', 650);
      assert.ok(
        waterRhoCrit > 200 && waterRhoCrit < 500,
        `Water density near/above Tc must be ~322 kg/m3, got ${waterRhoCrit}`
      );

      // Species without Vc above Tc must also give physical density (~303 kg/m3, NOT 303,000 kg/m3)
      cat._registerSpecies({
        id: 'no-vc-hyp',
        name: 'custom_under_name',
        Tc: 647.1,
        mw: 18.015,
        dippr105_rackett: [4.100895, 0.2435, 647.1, 0.2857]
      });
      const noVcRho = cat.evalLiquidDensity('no-vc-hyp', 650);
      assert.ok(noVcRho > 200 && noVcRho < 500, `No-Vc density above Tc must be ~303 kg/m3, got ${noVcRho}`);

      // Lookup normalization branches (L68, L71, L72)
      assert.strictEqual(cat.getSpecies('custom-under-name').id, 'no-vc-hyp');
      assert.strictEqual(cat.getSpecies('no_vc_hyp').id, 'no-vc-hyp');
      assert.strictEqual(cat.getSpecies('n_Butane').id, 'n_butane');

      // Default mw fallback (L184)
      cat._registerSpecies({
        id: 'nomw',
        Tc: 500,
        dippr105_rackett: [2.0, 0.25, 500, 0.2857]
      });
      assert.ok(cat.evalLiquidDensity('nomw', 350) > 0);

      // evalIdealGasCp & evalIdealGasEnthalpy error + sinh/coth/tanh asymptotic branches
      assert.throws(() => cat.evalIdealGasCp('MISSING', 300), /Species not found/);
      assert.throws(() => cat.evalIdealGasCp('water', -1), TypeError);
      assert.throws(() => cat.evalIdealGasEnthalpy('MISSING', 300), /Species not found/);
      assert.throws(() => cat.evalIdealGasEnthalpy('water', 0), TypeError);
      assert.throws(() => cat.evalIdealGasEnthalpy('water', 300, -5), TypeError);

      cat._registerSpecies({
        id: 'cp_tiny_u',
        dippr107_cp0: [30, 10, 1e-10, 5, 20000]
      });
      assert.ok(Number.isFinite(cat.evalIdealGasEnthalpy('cp_tiny_u', 400, 300)));

      cat._registerSpecies({
        id: 'cp_large_u',
        dippr107_cp0: [30, 10, 20000, 5, 1000]
      });
      assert.ok(Number.isFinite(cat.evalIdealGasEnthalpy('cp_large_u', 350, 300)));

      cat._registerSpecies({
        id: 'cp_zero_sinh',
        dippr107_cp0: [30, 10, 1e-320, 5, 1000]
      });
      assert.ok(Number.isFinite(cat.evalIdealGasCp('cp_zero_sinh', 1000)));
    }
  );

  await check('dynamic_flowsheet_solver & enrtl_electrolyte_thermo & heat_exchanger_tema defaults', () => {
    const { DynamicFlowsheetSolver } = require('../src/core/plant/dynamic_flowsheet_solver');
    const dyn = new DynamicFlowsheetSolver({ dt: 0.1, gasConstantR: 8.314 });
    assert.strictEqual(dyn.dt, 0.1);
    assert.strictEqual(dyn.R, 8.314);
    const orif = DynamicFlowsheetSolver.evaluateBlowdownOrifice({ area: 0.001 }, 5e5, 1e5);
    assert.strictEqual(orif.isChoked, true);

    const { ElectrolyteNRTLModel } = require('../src/core/plant/enrtl_electrolyte_thermo');
    const enrtl = new ElectrolyteNRTLModel({ temperatureK: 320, meaMassFraction: 0.25 });
    assert.strictEqual(enrtl.T, 320);
    assert.strictEqual(enrtl.meaMassFraction, 0.25);
    assert.ok(Number.isFinite(enrtl.evaluatePDHContribution(0.05, 1)));

    const { HeatExchangerTEMA } = require('../src/core/plant/heat_exchanger_tema');
    const hx = new HeatExchangerTEMA({ overallU_W_m2K: 500 });
    const resObj = hx.rateExchanger({ hotInletC: 120, hotOutletC: 80, coldInletC: 20, coldOutletC: 50 });
    assert.ok(resObj.dutyKW > 0);
    const resDirect = hx.rateExchanger(
      { massFlowKgS: 10, CpJkgK: 2000, TinC: 120, ToutC: 80 },
      { massFlowKgS: 15, CpJkgK: 4180, TinC: 20, ToutC: 50 }
    );
    assert.ok(resDirect.dutyKW > 0);
  });

  await check('iapws_if97: Region 3 B23 & fundamental equation + validation ranges', () => {
    const { IAPWS_IF97 } = require('../src/core/plant/iapws_if97');
    const p23 = IAPWS_IF97.region3Boundary23(700);
    assert.ok(p23 > 16e6 && p23 < 35e6);
    const r3 = IAPWS_IF97.region3Properties(25e6, 650);
    assert.strictEqual(r3.phase, 'supercritical');
    assert.ok(r3.density_kg_m3 > 100 && r3.isobaricHeatCapacity_J_kg_K > 0);
    // Low density / high pressure bracket expansion & range guards
    const r3HighP = IAPWS_IF97.region3Properties(90e6, 630);
    assert.ok(r3HighP.density_kg_m3 > 500);
    assert.throws(() => IAPWS_IF97.region3Properties(25e6, 600), /Region 3 range/);
    assert.throws(() => IAPWS_IF97.region3Properties(25e6, 900), /Region 3 range/);
    assert.throws(() => IAPWS_IF97.region3Properties(0, 650), /Region 3 range/);
    assert.throws(() => IAPWS_IF97.region3Properties(110e6, 650), /Region 3 range/);
    assert.throws(() => IAPWS_IF97.region3Properties(10e6, 700), /B23 boundary/);

    const pNan = IAPWS_IF97.calculateProperties(1e6, 500);
    assert.strictEqual(pNan.phase, 'vapor');
  });

  await check('pcf_export: empty/missing pick fallbacks and optional fields', () => {
    const { exportPCF } = require('../src/core/plant/pcf_export');
    const doc = exportPCF([{ type: 'PIPE', position: [0, 0, 0] }]);
    assert.ok(doc.includes('ELEM PIPE'));
  });

  await check(
    'peng_robinson_eos: validation, DIPPR auto-resolution, solveCubicZ no-roots, temperature derivatives & enthalpy departure',
    () => {
      const { PengRobinsonEOS } = require('../src/core/plant/peng_robinson_eos');
      assert.throws(() => new PengRobinsonEOS([]), TypeError);
      assert.throws(() => new PengRobinsonEOS([null], [[0]]), TypeError);
      assert.throws(() => new PengRobinsonEOS([{ name: 'NOT_A_SPECIES_XYZ' }], [[0]]), TypeError);

      // Auto-resolve from DIPPR by name without Tc/Pc/omega
      const prAuto = new PengRobinsonEOS(
        [{ name: 'Methane' }, { name: 'Ethane' }],
        [
          [0, 0],
          [0, 0]
        ]
      );
      assert.strictEqual(prAuto.N, 2);

      // solveCubicZ when roots.length === 0 (e.g. A=NaN, B=1)
      assert.strictEqual(prAuto.solveCubicZ(NaN, 1, 'vapor'), 1.0);
      assert.strictEqual(prAuto.solveCubicZ(NaN, 1, 'liquid'), 1.05);

      // Pure temperature derivatives, enthalpy departure (vapor + liquid), mixture enthalpy, and high-omega (>0.49)
      const prHeavy = PengRobinsonEOS.fromDippr(
        ['Methane', 'n-Decane'],
        [
          [0, 0.04],
          [0.04, 0]
        ]
      );
      const da = prHeavy.calculatePureTemperatureDerivatives(300);
      assert.ok(da[0] < 0 && da[1] < 0);
      const depV = prHeavy.calculateEnthalpyDeparture([0.5, 0.5], 350, 5e6, 'vapor');
      const depL = prHeavy.calculateEnthalpyDeparture([0.5, 0.5], 300, 5e6, 'liquid');
      assert.ok(Number.isFinite(depV.enthalpyDepartureJmol) && depL.enthalpyDepartureJmol < 0);
      const hMix = prHeavy.calculateMixtureEnthalpy([0.5, 0.5], 350, 5e6, 'vapor');
      assert.ok(Number.isFinite(hMix));
      assert.throws(() => PengRobinsonEOS.fromDippr([]), TypeError);
    }
  );

  await check('petroleum_assay_characterizer: invalid apiGravity & curve edge interpolation', () => {
    const { PetroleumAssayCharacterizer } = require('../src/core/plant/petroleum_assay_characterizer');
    assert.throws(
      () =>
        new PetroleumAssayCharacterizer({
          apiGravity: -131.5,
          distillationType: 'TBP',
          dataSource: 'test',
          distillationData: [
            { percent: 0, tempC: 30 },
            { percent: 100, tempC: 400 }
          ]
        }),
      TypeError
    );
    const vabp = PetroleumAssayCharacterizer.computeVABP([
      { percent: 20, tempC: 100 },
      { percent: 80, tempC: 300 }
    ]);
    assert.ok(Number.isFinite(vabp));
  });

  await check('piping_network_3d & piping_stress: validation branches', () => {
    const { PipingNetwork3D } = require('../src/core/plant/piping_network_3d');
    const { PipingStressEngine } = require('../src/core/plant/piping_stress');
    const net = new PipingNetwork3D();
    assert.strictEqual(net.computeASMEB313ElbowSIF(null).status, 'unavailable');

    assert.strictEqual(PipingStressEngine.evaluateASMEB313(null).status, 'unavailable');
    assert.strictEqual(PipingStressEngine.evaluateASMEB313({ pipeOuterDiameterMm: 100 }).status, 'unavailable');

    const base = {
      pipeOuterDiameterMm: 100,
      nominalWallThicknessMm: 8,
      youngsModulusGPa: 200,
      thermalExpansionPerK: 1.2e-5,
      designPressureBar: 20,
      operatingTempC: 150,
      ambientTempC: 20,
      straightLengthM: 30,
      hasExpansionLoop: false,
      corrosionAllowanceMm: 1.5
    };
    assert.strictEqual(PipingStressEngine.evaluateASMEB313({ ...base, pipeOuterDiameterMm: NaN }).status, 'invalid');
    assert.strictEqual(PipingStressEngine.evaluateASMEB313({ ...base, nominalWallThicknessMm: 60 }).status, 'invalid');
    assert.strictEqual(PipingStressEngine.evaluateASMEB313({ ...base, youngsModulusGPa: 0 }).status, 'invalid');
    assert.strictEqual(PipingStressEngine.evaluateASMEB313({ ...base, thermalExpansionPerK: -1 }).status, 'invalid');
    assert.strictEqual(PipingStressEngine.evaluateASMEB313({ ...base, designPressureBar: 0 }).status, 'invalid');
    assert.strictEqual(PipingStressEngine.evaluateASMEB313({ ...base, operatingTempC: -300 }).status, 'invalid');
    assert.strictEqual(PipingStressEngine.evaluateASMEB313({ ...base, straightLengthM: 0 }).status, 'invalid');
    assert.strictEqual(PipingStressEngine.evaluateASMEB313({ ...base, corrosionAllowanceMm: 10 }).status, 'invalid');
    assert.strictEqual(
      PipingStressEngine.evaluateASMEB313({
        ...base,
        hasExpansionLoop: true,
        loopHeightM: 0,
        elbowCenterlineRadiusM: 0.5
      }).status,
      'invalid'
    );
  });

  await check('piping_spec_catalog_3d: error paths, temp extrapolation, fallback material & hubDiam', () => {
    const { PipingSpecCatalog3D } = require('../src/core/plant/piping_spec_catalog_3d');
    const catalogJson = require('../src/core/plant/data/asme_piping_catalog.json');

    assert.throws(() => PipingSpecCatalog3D.getFlangeSpec('999', '150'), /not found/);
    assert.throws(() => PipingSpecCatalog3D.getFlangeSpec('4', '9999'), /Class/);
    assert.throws(() => PipingSpecCatalog3D.getFittingSpec('999'), /not found/);

    const mawpHot = PipingSpecCatalog3D.calculateAllowablePressure({
      nps: '4',
      schedule: '40',
      material: 'UNKNOWN_MAT',
      temperature_C: 500
    });
    assert.ok(mawpHot.mawp_bar > 0);

    try {
      catalogJson.pipes.__TEST_NPS__ = {
        outsideDiameter_mm: 100,
        schedules: {
          80: { schedule: '80', wallThickness_mm: 6, insideDiameter_mm: 88, flowArea_mm2: 6082, nominalMass_kg_m: 14 }
        }
      };
      const sp = PipingSpecCatalog3D.getPipeSpec('__TEST_NPS__', '999');
      assert.strictEqual(sp.schedule, '80');

      catalogJson.flanges.__TEST_FL__ = {
        150: { OD: 200, T: 20, BCD: 160, bolts: 8, boltHole: 18, RF: 130, hubDiam: 0, L_WN: 60 }
      };
      const fl = PipingSpecCatalog3D.generateFlange3D({ nps: '__TEST_FL__', rating: '150', flangeType: 'WN' });
      assert.ok(fl.vertices.length > 0);
    } finally {
      delete catalogJson.pipes.__TEST_NPS__;
      delete catalogJson.flanges.__TEST_FL__;
    }
  });

  await check('asme_material_stress_catalog & asme_piping_standards: all codes, Y factors & material lookups', () => {
    const {
      resolveMaterial,
      getMaterialPropertiesAtTemp
    } = require('../src/core/plant/piping/asme_material_stress_catalog');
    const { AsmePipingStandards, getAsmeYFactor } = require('../src/core/plant/piping/asme_piping_standards');

    assert.strictEqual(resolveMaterial(null), undefined);
    assert.strictEqual(resolveMaterial('a106-b').id, 'A106-B');
    assert.strictEqual(resolveMaterial('316L').id, 'A312-TP316L');
    assert.strictEqual(resolveMaterial('a106 b').id, 'A106-B');
    assert.strictEqual(resolveMaterial('A216 WCB').id, 'A216-WCB');
    assert.strictEqual(resolveMaterial('NO_SUCH_MAT'), undefined);

    assert.throws(() => getMaterialPropertiesAtTemp('NO_SUCH', 20), /not found/);
    assert.throws(() => getMaterialPropertiesAtTemp('A106-B', -100), /below MDMT/);
    assert.throws(() => getMaterialPropertiesAtTemp('A106-B', 1000), /maximum code limit/);
    const matEdgeLow = getMaterialPropertiesAtTemp('A106-B', -29);
    const matMid = getMaterialPropertiesAtTemp('A106-B', 150);
    const matEdgeHigh = getMaterialPropertiesAtTemp('A106-B', 427);
    assert.ok(matEdgeLow.allowableStressMPa > 0 && matMid.allowableStressMPa > 0 && matEdgeHigh.allowableStressMPa > 0);

    // Y factor branches
    assert.strictEqual(getAsmeYFactor('ferritic', 500), 0.5);
    assert.strictEqual(getAsmeYFactor('ferritic', 530), 0.7);
    assert.strictEqual(getAsmeYFactor('austenitic', 580), 0.5);
    assert.strictEqual(getAsmeYFactor('austenitic', 620), 0.7);
    assert.strictEqual(getAsmeYFactor('titanium', 200), 0.4);

    // B31.3, B31.1, B31.4, B31.8 (all T derating ranges), B31.12, MAWP (0 & >0), selectPipeSchedule (normal & heaviest)
    const b313 = AsmePipingStandards.calculateAsmeB31_3({
      materialId: 'A106-B',
      designPressureBarg: 40,
      designTempC: 150,
      outsideDiameterMm: 168.3
    });
    assert.ok(b313.tNominalReqMm > 0);
    assert.throws(
      () =>
        AsmePipingStandards.calculateAsmeB31_3({
          materialId: 'A106-B',
          designPressureBarg: -5000,
          designTempC: 150,
          outsideDiameterMm: 168.3
        }),
      /Invalid ASME B31\.3 denominator/
    );

    const b311 = AsmePipingStandards.calculateAsmeB31_1({
      materialId: 'A106-B',
      designPressureBarg: 40,
      designTempC: 150,
      outsideDiameterMm: 168.3
    });
    assert.ok(b311.tNominalReqMm > 0);

    const b314 = AsmePipingStandards.calculateAsmeB31_4({
      materialId: 'API-5L-X65',
      designPressureBarg: 80,
      outsideDiameterMm: 323.8
    });
    assert.ok(b314.tNominalReqMm > 0);
    assert.throws(
      () =>
        AsmePipingStandards.calculateAsmeB31_4({ materialId: 'NOPE', designPressureBarg: 50, outsideDiameterMm: 100 }),
      /not found/
    );

    for (const tc of [25, 130, 160, 190, 220]) {
      const b318 = AsmePipingStandards.calculateAsmeB31_8({
        materialId: 'API-5L-X65',
        designPressureBarg: 80,
        designTempC: tc,
        outsideDiameterMm: 406.4
      });
      assert.ok(b318.tNominalReqMm > 0);
    }
    assert.throws(
      () =>
        AsmePipingStandards.calculateAsmeB31_8({ materialId: 'NOPE', designPressureBarg: 50, outsideDiameterMm: 100 }),
      /not found/
    );

    const b3112 = AsmePipingStandards.calculateAsmeB31_12({
      materialId: 'A106-B',
      designPressureBarg: 60,
      designTempC: 100,
      outsideDiameterMm: 114.3
    });
    assert.ok(b3112.tNominalReqMm > 0);

    assert.strictEqual(AsmePipingStandards.calculatePipeMawpBarg('A106-B', 100, 168.3, 1.0, 1.5), 0.0);
    assert.ok(AsmePipingStandards.calculatePipeMawpBarg('A106-B', 100, 168.3, 7.11, 1.5) > 0);

    const sel = AsmePipingStandards.selectPipeSchedule('6', 'A106-B', 25, 150);
    assert.strictEqual(sel.isCompliant, true);
    const selMax = AsmePipingStandards.selectPipeSchedule('6', 'A106-B', 500, 150);
    assert.strictEqual(selMax.isCompliant, false);
    assert.throws(() => AsmePipingStandards.selectPipeSchedule('999', 'A106-B', 20, 100), /not found/);
  });

  await check('piping_stress_caesar: elbow/tee factors, 3D FEA straight/elbow/Z-axis & singular stiffness', () => {
    const {
      PipingFlexibilityCharacteristics,
      PipingStressEngine,
      PipingStressCaesarEngine,
      computeElbowFactors
    } = require('../src/core/plant/piping_stress_caesar');

    assert.throws(() => PipingFlexibilityCharacteristics.computeElbowFactors({ t: 0, R1: 1, Do: 1 }), /positive/);
    const ef = PipingFlexibilityCharacteristics.computeElbowFactors({
      t: 7.11,
      R1: 228.6,
      Do: 168.3,
      pressure: 4e6,
      E: 200e9
    });
    assert.ok(ef.k >= 1 && ef.i_i >= 1);
    const tf = PipingFlexibilityCharacteristics.computeTeeFactors({ t: 7.11, Do: 168.3 });
    assert.ok(tf.i_i >= 1 && tf.i_o >= 1);
    assert.throws(() => computeElbowFactors(0, 1, 1), /positive/);
    assert.ok(computeElbowFactors(7.11, 228.6, 80.6).k >= 1);

    const eng = new PipingStressEngine();
    assert.strictEqual(eng.ambientTempC, 20.0);

    // Full 3D FEA L-bend + vertical Z run + elbow + overstressed check
    const fea = PipingStressCaesarEngine.analyze({
      pipe: { outerDiameterMm: 168.3, wallThicknessMm: 7.11 },
      material: { youngsModulusGPa: 200, thermalExpansionPerK: 1.2e-5, scMPa: 138, shMPa: 138 },
      deltaTK: 150,
      designPressureBar: 20,
      nodes: [
        { id: 'N1', x: 0, y: 0, z: 0 },
        { id: 'N2', x: 5, y: 0, z: 0 },
        { id: 'N3', x: 5, y: 4, z: 0 },
        { id: 'N4', x: 5, y: 4, z: 3 }
      ],
      members: [
        { id: 'M1', start: 'N1', end: 'N2', type: 'straight' },
        { id: 'M2', start: 'N2', end: 'N3', type: 'elbow', bendRadiusMm: 250 },
        { id: 'M3', start: 'N3', end: 'N4', type: 'straight' }
      ],
      constraints: [
        { node: 'N1', dx: 0, dy: 0, dz: 0, rx: 0, ry: 0, rz: 0 },
        { node: 'N4', dx: 0, dy: 0, dz: 0 }
      ]
    });
    assert.strictEqual(fea.success, true);
    assert.strictEqual(fea.members.length, 3);

    // Overstressed case to hit overall = false and zero-length / unknown node / singular checks
    const over = PipingStressCaesarEngine.analyze({
      pipe: { outerDiameterMm: 168.3, wallThicknessMm: 7.11 },
      material: { youngsModulusGPa: 200, thermalExpansionPerK: 1.2e-5, scMPa: 1, shMPa: 1 },
      deltaTK: 500,
      nodes: [
        { id: 'A', x: 0, y: 0, z: 0 },
        { id: 'B', x: 1, y: 0, z: 0 }
      ],
      members: [{ id: 'M1', start: 'A', end: 'B', type: 'elbow' }],
      constraints: [
        { node: 'A', dx: 0, dy: 0, dz: 0, rx: 0, ry: 0, rz: 0 },
        { node: 'B', dx: 0.5, dy: 0.5, dz: 0 }
      ]
    });
    assert.strictEqual(over.overallCodeCompliance, false);

    assert.throws(
      () =>
        PipingStressCaesarEngine.analyze({
          pipe: { outerDiameterMm: 100, wallThicknessMm: 5 },
          material: { youngsModulusGPa: 200, thermalExpansionPerK: 1e-5, scMPa: 100, shMPa: 100 },
          nodes: [
            { id: 'A', x: 0, y: 0, z: 0 },
            { id: 'B', x: 0, y: 0, z: 0 }
          ],
          members: [{ id: 'M1', start: 'A', end: 'B', type: 'straight' }],
          constraints: [{ node: 'A', dx: 0, dy: 0, dz: 0, rx: 0, ry: 0, rz: 0 }]
        }),
      /zero length/
    );
    assert.throws(
      () =>
        PipingStressCaesarEngine.analyze({
          pipe: { outerDiameterMm: 100, wallThicknessMm: 5 },
          material: { youngsModulusGPa: 200, thermalExpansionPerK: 1e-5, scMPa: 100, shMPa: 100 },
          nodes: [{ id: 'A', x: 0, y: 0, z: 0 }],
          members: [{ id: 'M1', start: 'A', end: 'NOPE', type: 'straight' }],
          constraints: []
        }),
      /unknown node/
    );
    assert.throws(
      () =>
        PipingStressCaesarEngine.analyze({
          pipe: { outerDiameterMm: 100, wallThicknessMm: 5 },
          material: { youngsModulusGPa: 200, thermalExpansionPerK: 1e-5, scMPa: 100, shMPa: 100 },
          nodes: [
            { id: 'A', x: 0, y: 0, z: 0 },
            { id: 'B', x: 1, y: 0, z: 0 }
          ],
          members: [{ id: 'M1', start: 'A', end: 'B', type: 'straight' }],
          constraints: []
        }),
      /singular/
    );
  });

  await check('regas_vaporizers, driver_gas_turbine, driver_steam_turbine, psv_api520_api526_full', () => {
    const { LngRegasVaporizers } = require('../src/core/plant/process/regas_vaporizers');
    assert.throws(() => LngRegasVaporizers.calculateRegasDuty(0), /positive/);
    const ifv = LngRegasVaporizers.sizeIntermediateFluidVaporizer({
      sendOutRateTonnesPerH: 200,
      seawaterInletTempC: 4
    });
    assert.strictEqual(ifv.technology, 'Intermediate Fluid Vaporizer (IFV)');

    const { DriverGasTurbine } = require('../src/core/plant/rotating/driver_gas_turbine');
    assert.ok(DriverGasTurbine.getGasTurbineModels().length >= 3);
    const gtDefault = DriverGasTurbine.evaluateGasTurbineDriver();
    assert.ok(gtDefault.powerAndEfficiency.siteAvailablePowerMW > 0);
    const gtUnknown = DriverGasTurbine.evaluateGasTurbineDriver({ modelKey: 'UNKNOWN_GT', ambientTempC: -50 });
    assert.ok(gtUnknown.deratingFactors.ambientTempFactor <= 1.14);
    assert.throws(() => DriverGasTurbine.evaluateGasTurbineDriver({ fuelLhvKJkg: 0 }), /Fuel LHV/);
    assert.throws(() => DriverGasTurbine.evaluateGasTurbineDriver({ ambientTempC: -300 }), /absolute zero/);
    const gtCold = DriverGasTurbine.evaluateGasTurbineDriver({
      modelKey: 'LM2500_PLUS_G4',
      ambientTempC: 15,
      exhaustLossMbar: 25
    });
    assert.ok(gtCold.exhaustEnergy.hrsgAvailableHeatMWth > 0);

    const helperReq = DriverGasTurbine.sizeHelperDriver({
      modelKey: 'LM6000_PF',
      compressorShaftPowerDemandMW: 50,
      summerDesignAmbientTempC: 45
    });
    assert.strictEqual(helperReq.helperDriverRequired, true);
    const helperNone = DriverGasTurbine.sizeHelperDriver({
      modelKey: 'LM6000_PF',
      compressorShaftPowerDemandMW: 10,
      summerDesignAmbientTempC: 15
    });
    assert.strictEqual(helperNone.helperDriverRequired, false);
    assert.throws(() => DriverGasTurbine.sizeHelperDriver({ compressorShaftPowerDemandMW: 0 }), /positive/);

    const { DriverSteamTurbine } = require('../src/core/plant/rotating/driver_steam_turbine');
    assert.throws(
      () => DriverSteamTurbine.evaluateSteamTurbine({ inletPressureBarg: 40, inletTempC: 400, shaftPowerKW: 0 }),
      /Shaft power/
    );
    assert.throws(
      () =>
        DriverSteamTurbine.evaluateSteamTurbine({
          inletPressureBarg: 40,
          inletTempC: 400,
          shaftPowerKW: 1000,
          internalEfficiency: 1.5
        }),
      /Internal efficiency/
    );
    assert.throws(
      () =>
        DriverSteamTurbine.evaluateSteamTurbine({
          inletPressureBarg: 40,
          inletTempC: 400,
          shaftPowerKW: 1000,
          mechanicalEfficiency: 0
        }),
      /Mechanical efficiency/
    );
    assert.throws(
      () =>
        DriverSteamTurbine.evaluateSteamTurbine({
          inletPressureBarg: 3,
          inletTempC: 200,
          exhaustPressureBarg: 5,
          shaftPowerKW: 1000
        }),
      /exceed exhaust/
    );
    assert.throws(
      () =>
        DriverSteamTurbine.evaluateSteamTurbine({
          inletPressureBarg: 40,
          inletTempC: 100,
          exhaustPressureBarg: 3,
          shaftPowerKW: 1000
        }),
      /subcooled/
    );

    const bp = DriverSteamTurbine.evaluateSteamTurbine({
      inletPressureBarg: 42,
      inletTempC: 420,
      exhaustPressureBarg: 3.5,
      shaftPowerKW: 5000,
      turbineType: 'BACKPRESSURE'
    });
    assert.strictEqual(bp.condenser, null);
    assert.ok(bp.steamConditions.exhaustPressureBarg > 3);

    const ext = DriverSteamTurbine.evaluateSteamTurbine({
      inletPressureBarg: 42,
      inletTempC: 420,
      exhaustPressureBara: 0.08,
      shaftPowerKW: 10000,
      turbineType: 'EXTRACTION_CONDENSING',
      extractionPressureBarg: 12,
      extractionFlowKgH: 15000
    });
    assert.ok(ext.condenser.condenserHeatDutyMWth > 0);
    assert.strictEqual(ext.consumption.extractionSteamFlowKgH, 15000);

    const supExhaust = DriverSteamTurbine.evaluateSteamTurbine({
      inletPressureBarg: 250,
      inletTempC: 500,
      exhaustPressureBara: 0.004,
      shaftPowerKW: 5000,
      turbineType: 'CONDENSING'
    });
    assert.ok(supExhaust.condenser.condenserFlowKgH !== null);

    const stPropsFallback = DriverSteamTurbine.getSteamProperties(300, 420);
    assert.ok(Number.isFinite(stPropsFallback.enthalpyKJkg));

    const willans = DriverSteamTurbine.evaluateWillansLine({ ratedPowerKW: 10000, ratedSteamRateKgKWh: 4.5 });
    assert.strictEqual(willans.performanceTable.length, 6);
    assert.throws(() => DriverSteamTurbine.evaluateWillansLine({}), /positive/);

    const { PsvApi520Api526Full } = require('../src/core/plant/valves/psv_api520_api526_full');
    const psvMidBp = PsvApi520Api526Full.sizeGasVapor({
      reliefRateKgH: 20000,
      setPressureBarg: 10,
      backpressureBarg: 3.5,
      relievingTempC: 50,
      molecularWeight: 28,
      isBalancedBellows: true,
      hasRuptureDisc: true
    });
    assert.ok(psvMidBp.deratingKb < 1.0 && psvMidBp.deratingKb > 0.85);
    const psvHighBp = PsvApi520Api526Full.sizeGasVapor({
      reliefRateKgH: 500000,
      setPressureBarg: 5,
      backpressureBarg: 4.0,
      relievingTempC: 50,
      molecularWeight: 16,
      isBalancedBellows: true
    });
    assert.strictEqual(psvHighBp.deratingKb, 0.85);
    assert.strictEqual(psvHighBp.selectedOrifice, 'T');

    const psvLiq = PsvApi520Api526Full.sizeLiquid({
      reliefRateM3H: 100,
      setPressureBarg: 20,
      backpressureBarg: 2,
      liquidDensityKgM3: 850,
      isBalancedBellows: true
    });
    assert.ok(psvLiq.requiredAreaMm2 > 0);
  });

  await check('tema_bell_delaware: laminar, transition, turbulent, pitch 45/90, sealing strips', () => {
    const { TemaBellDelaware } = require('../src/core/plant/tema_bell_delaware');
    const hx45 = new TemaBellDelaware({
      Ds: 0.6,
      do: 0.01905,
      Pt: 0.0254,
      pitchAngle: 45,
      L: 4.0,
      B: 0.3,
      Bc: 0.25,
      Nt: 250,
      delta_sb: 0.0025,
      delta_tb: 0.0006,
      Nss: 1
    });
    const lam = hx45.rateShellSide({ massFlow: 0.2, rho: 850, mu: 0.02, Cp: 2100, k: 0.13 });
    assert.ok(lam.h_shell > 0 && lam.pressureDrop.total > 0);

    const hx90 = new TemaBellDelaware({
      Ds: 0.6,
      do: 0.01905,
      Pt: 0.0254,
      pitchAngle: 90,
      L: 4.0,
      B: 0.3,
      Bc: 0.25,
      Nt: 250,
      Nss: 20
    });
    const trans = hx90.rateShellSide({ massFlow: 2.0, rho: 850, mu: 0.005, Cp: 2100, k: 0.13 });
    assert.ok(trans.h_shell > 0);
  });

  await check('thermo_compounds: critical constants, unavailable conductivity, errors, catalog metadata/list', () => {
    const {
      CorrelationPropertyComponent,
      CorrelationSpeciesCatalog,
      DOCUMENTED_CORRELATION_SET
    } = require('../src/core/plant/thermo_compounds');
    const cat = new CorrelationSpeciesCatalog();
    assert.ok(cat.listSpecies().length > 0);
    assert.strictEqual(cat.getCatalogMetadata().status, 'correlation-based');
    assert.strictEqual(cat.get(''), null);
    assert.throws(() => cat.resolveRequired('NONEXISTENT_COMP'), /Unknown species/);

    const first = cat.resolveRequired(cat.listSpecies()[0]);
    const cc = first.getCriticalConstants();
    assert.ok(cc.temperatureK > 0 && cc.pressurePa > 0);
    assert.throws(() => first.getLiquidThermalConductivity(300), /unavailable|no documented/i);
    assert.throws(() => first.getVaporPressure(0), TypeError);
    assert.ok(first.getLiquidDensity(first.Tc) > 0);

    assert.throws(() => new CorrelationSpeciesCatalog([{ ...DOCUMENTED_CORRELATION_SET[0], id: '' }]), TypeError);
    assert.throws(
      () => new CorrelationSpeciesCatalog([DOCUMENTED_CORRELATION_SET[0], DOCUMENTED_CORRELATION_SET[0]]),
      TypeError
    );

    const badComp = new CorrelationPropertyComponent({
      ...DOCUMENTED_CORRELATION_SET[0],
      id: 'bad_corr',
      cpForm: 'poly4',
      cpCoeffs: [-100, 0, 0, 0, 0],
      vpAnchor: { T: 300, P: 1e5, hvapKJmol: -10000 }
    });
    assert.throws(() => badComp.getVaporPressure(1), RangeError);
    assert.throws(() => badComp.getLatentHeatOfVaporization(250), RangeError);
    assert.throws(() => badComp.getIdealGasCp(300), RangeError);

    const badRho = new CorrelationPropertyComponent({
      ...DOCUMENTED_CORRELATION_SET[0],
      id: 'bad_rho',
      zRA: 0
    });
    assert.throws(() => badRho.getLiquidDensity(300), RangeError);
  });

  await check('thermodynamics: validation and range error branches', () => {
    const { ThermodynamicsEngine } = require('../src/core/plant/thermodynamics');
    const validRec = {
      criticalTemperatureK: 305.32,
      criticalPressurePa: 4872000,
      acentricFactor: 0.0995,
      molecularWeightKgPerMol: 0.03007,
      provenance: { source: 'test', license: 'CC0' }
    };
    assert.throws(() => ThermodynamicsEngine.getPurePRParams('', 300, validRec), TypeError);
    assert.throws(() => ThermodynamicsEngine.getPurePRParams('Ethane', 0, validRec), TypeError);
    assert.throws(
      () => ThermodynamicsEngine.getPurePRParams('Ethane', 300, { ...validRec, acentricFactor: NaN, provenance: null }),
      TypeError
    );
    assert.throws(
      () =>
        ThermodynamicsEngine.getPurePRParams('Ethane', 300, { ...validRec, provenance: { source: '', license: '' } }),
      TypeError
    );
    assert.throws(
      () =>
        ThermodynamicsEngine.getPurePRParams('Ethane', 300, {
          ...validRec,
          criticalPressurePa: 1e308,
          criticalTemperatureK: 1e-20
        }),
      RangeError
    );

    assert.throws(() => ThermodynamicsEngine.flashVLE({}, 25, 1, { Ethane: validRec }), RangeError);
    assert.throws(() => ThermodynamicsEngine.flashVLE({ Ethane: 1 }, NaN, 1, { Ethane: validRec }), TypeError);
    assert.throws(() => ThermodynamicsEngine.flashVLE({ Ethane: 1 }, -300, 1, { Ethane: validRec }), RangeError);
    assert.throws(() => ThermodynamicsEngine.flashVLE({ Ethane: 1 }, 25, 1, {}), RangeError);
    assert.throws(() => ThermodynamicsEngine.flashVLE({ Ethane: 1 }, 25, 1e308, { Ethane: validRec }), RangeError);
    assert.throws(
      () =>
        ThermodynamicsEngine.flashVLE({ Ethane: 1 }, 25, 1, {
          Ethane: { ...validRec, criticalTemperatureK: 1e6, acentricFactor: 100 }
        }),
      RangeError
    );
  });

  await check('transient_water_hammer: negative CP_valve branch', () => {
    const { TransientWaterHammerSolver } = require('../src/core/plant/transient_water_hammer');
    const res = TransientWaterHammerSolver.solveTransientMOC({
      pipeLength: 1000,
      pipeDiameter: 0.1,
      pipeWallThickness: 0.005,
      darcyFrictionFactor: 0.5,
      reservoirHead: 5,
      steadyFlowRate: 0.05,
      valveClosureTime: 2.0,
      valveClosureLaw: 'linear',
      simulationDuration: 0.5,
      reaches: 4,
      fluidDensity: 1000,
      fluidBulkModulus: 2.1e9,
      pipeElasticModulus: 200e9,
      restraintFactor: 0.9
    });
    assert.ok(res.valveTelemetry.timeHistory.length > 0);
  });

  await check(
    'utilities (fuel_gas_system & steam_condensate_balance): validation, unknown gas/header & letdown modes',
    () => {
      const { FuelGasConditioningSystem } = require('../src/core/plant/utilities/fuel_gas_system');
      assert.throws(() => FuelGasConditioningSystem.evaluateFuelProperties({ CH4: 50 }), /sum to 100/);
      const unknownComp = FuelGasConditioningSystem.evaluateFuelProperties({ CH4: 95, UNKNOWN_GAS: 5 });
      assert.ok(unknownComp.mixtureMolecularWeight > 16);
      const bigHeater = FuelGasConditioningSystem.sizeConditioningPackage({
        compositionMolPct: { CH4: 85, C3H8: 10, C5_PLUS: 5 },
        massFlowKgH: 50000,
        inletPressureBarg: 80,
        deliveryPressureBarg: 25,
        inletTempC: 10,
        jouleThomsonCoeffCPerBar: 0.6
      });
      assert.strictEqual(bigHeater.preheaterSizing.heaterType, 'Indirect Water Bath Heater');

      const { SteamCondensateBalance } = require('../src/core/plant/utilities/steam_condensate_balance');
      assert.strictEqual(SteamCondensateBalance.getSteamEnthalpy('UNKNOWN', 100), 2800.0);
      assert.strictEqual(
        SteamCondensateBalance.calculateDesuperheaterSpray(100, 2700, 2900, 440).sprayWaterRequiredKgH,
        0
      );

      // HP excess -> MP letdown + throttleLetdownToDemand=true + MP deficit case
      const balThrottle = SteamCondensateBalance.evaluateNetworkBalance({
        producers: [
          { header: 'HP', flowKgH: 50000 },
          { header: 'MP', flowKgH: 0 }
        ],
        consumers: [
          { header: 'HP', flowKgH: 10000 },
          { header: 'MP', flowKgH: 5000 },
          { header: 'LP', flowKgH: 10000 }
        ],
        throttleLetdownToDemand: true
      });
      assert.ok(balThrottle.headers.HP.letdownOutKgH > 0);

      const balMpDeficit = SteamCondensateBalance.evaluateNetworkBalance({
        producers: [{ header: 'HP', flowKgH: 10000 }],
        consumers: [
          { header: 'HP', flowKgH: 15000 },
          { header: 'MP', flowKgH: 20000 },
          { header: 'LP', flowKgH: 5000 }
        ]
      });
      assert.strictEqual(balMpDeficit.headers.MP.letdownOutKgH, 0);
    }
  );

  await check('vle_envelope: DEFECT REPRO bisection convergence & exact endpoints + invalid inputs', () => {
    const { VLEPhaseEnvelopeEngine } = require('../src/core/plant/vle_envelope');
    const { getExperimentalThermoProperties } = require('./support/experimental_property_examples');
    const comp = { Propane: 0.5, nPentane: 0.5 };
    const props = getExperimentalThermoProperties(Object.keys(comp));

    // DEFECT REPRO: valid wide temperature bracket must converge (NOT return status: 'unavailable'!)
    const env = VLEPhaseEnvelopeEngine.generatePTEnvelope(comp, 1.0, 10.0, 5, props, -60, 200);
    assert.strictEqual(env.points.length, 5);
    assert.ok(
      env.points.every((pt) => pt.status === 'experimental-estimate' && pt.bubblePointTempC <= pt.dewPointTempC),
      `Expected all bracketed points to converge, got ${JSON.stringify(env.points.map((p) => [p.status, p.bubblePointStatus, p.dewPointStatus]))}`
    );
    assert.ok(Number.isFinite(env.sampledDewPointMaxC));

    assert.throws(() => VLEPhaseEnvelopeEngine.generatePTEnvelope(comp, 10, 5, 5, props, -50, 200), RangeError);
    assert.throws(() => VLEPhaseEnvelopeEngine.generatePTEnvelope(comp, 1, 5, 1, props, -50, 200), RangeError);

    // Exact endpoint hits (lowResidual === 0 and highResidual === 0)
    const { ThermodynamicsEngine } = require('../src/core/plant/thermodynamics');
    const vLow = ThermodynamicsEngine.flashVLE(comp, -60, 2, props).vaporFraction;
    const vHigh = ThermodynamicsEngine.flashVLE(comp, 200, 2, props).vaporFraction;
    const hitLow = VLEPhaseEnvelopeEngine._findSaturationTemp(comp, 2, vLow, props, -60, 200);
    const hitHigh = VLEPhaseEnvelopeEngine._findSaturationTemp(comp, 2, vHigh, props, -60, 200);
    assert.strictEqual(hitLow.status, 'converged');
    assert.strictEqual(hitLow.iterations, 0);
    assert.strictEqual(hitHigh.status, 'converged');
    assert.strictEqual(hitHigh.iterations, 0);
  });

  await check('wegstein_recycle_solver: 1-step convergence return branch', () => {
    const { WegsteinRecycleSolver } = require('../src/core/plant/wegstein_recycle_solver');
    const solver = new WegsteinRecycleSolver({ absTol: 1e-6, maxIter: 10 });
    const res = solver.solve([0.0], () => [2.0]);
    assert.strictEqual(res.converged, true);
    assert.strictEqual(res.iterations, 1);
  });

  await check('lng_ccpp_33mw_engine & lng_plant_engine: uncalled FEED methods & fallbacks', () => {
    const { LngCcpp33MwEngine } = require('../src/core/plant/lng/lng_ccpp_33mw_engine');
    const ccpp = new LngCcpp33MwEngine();
    assert.strictEqual(ccpp._inst('PT', 'PT', 'V-1').loopId, '1001');

    // Local instance mutations to hit fallbacks safely without modifying JSON files
    const ccppMod = new LngCcpp33MwEngine();
    ccppMod.designBasis.lngFeedAndStorage.storageTemperatureC = undefined;
    ccppMod.designBasis.lngSendoutVolumetricFlowM3H = 0;
    const eqFallback = ccppMod._eq('X-99', 'vessel', 'desc', {}, [], [], []);
    assert.strictEqual(eqFallback.tag, 'X-99');
    ccppMod.pipingSpec.pipingMaterialSpecification.lineClasses.push({
      classCode: 'TEST_NO_MET',
      designPressureBarg: 10,
      designTemperatureRangeC: [-10, 50]
    });
    const compNoMet = ccppMod.evaluatePipingCompliance('TEST_NO_MET', 4, 5, 25);
    assert.ok(compNoMet.yFactor > 0);
    const compZeroNps = ccppMod.evaluatePipingCompliance('150SW', 0, 5, 25);
    assert.strictEqual(compZeroNps.outerDiameterMm, 0);

    const { LngPlantEngine } = require('../src/core/plant/lng/lng_plant_engine');
    const lng = new LngPlantEngine();
    assert.strictEqual(lng.getUnitInventory().length, 11);
    const mb = lng.calculateMassAndEnergyBalances();
    assert.strictEqual(mb.success, true);
    assert.strictEqual(mb.massBalance.isConserved, true);
    const pipeAll = lng.evaluatePipingCompliance();
    assert.ok(Array.isArray(pipeAll) && pipeAll.length > 0);
    assert.ok(lng.evaluatePipingCompliance('600S', 6, 80, 100).isCompliant !== undefined);
    assert.ok(lng.evaluatePipingCompliance('600H', 12, 80, 400).allowableStressMPa > 0);
    assert.ok(lng.evaluatePipingCompliance('150SW', 10, 10, 40).allowableStressMPa > 0);
    assert.throws(() => lng.evaluatePipingCompliance('BAD_CLASS', 6, 10, 20), /Unknown line class/);
    assert.strictEqual(lng.sizeSafetyReliefValves().length, 5);

    const lngMod = new LngPlantEngine();
    lngMod.pipingSpec.pipingMaterialSpecification.lineClasses.push({ classCode: 'TEST_MIN' });
    const allPipe = lngMod.evaluatePipingCompliance();
    assert.ok(allPipe.length >= 1);
  });

  await check(
    'Wave A tail micro-gaps: vle_envelope, dippr_catalog, dippr_db, steam_turbine, psv, tema, steam_balance, peng_robinson, caesar',
    () => {
      const { VLEPhaseEnvelopeEngine } = require('../src/core/plant/vle_envelope');
      const { getExperimentalThermoProperties } = require('./support/experimental_property_examples');
      const comp = { Propane: 0.5, nPentane: 0.5 };
      const props = getExperimentalThermoProperties(Object.keys(comp));
      assert.strictEqual(VLEPhaseEnvelopeEngine.generateColumnTrayProfile().status, 'unavailable');
      assert.throws(() => VLEPhaseEnvelopeEngine.generatePTEnvelope(null, 1, 2, 2, props, 0, 100), TypeError);
      assert.throws(() => VLEPhaseEnvelopeEngine.generatePTEnvelope(comp, 1, 2, 2, null, 0, 100), TypeError);
      assert.throws(() => VLEPhaseEnvelopeEngine.generatePTEnvelope(comp, 1, 2, 2, props, -300, 100), RangeError);
      const unbracketed = VLEPhaseEnvelopeEngine.generatePTEnvelope(comp, 1, 2, 2, props, 200, 250);
      assert.strictEqual(unbracketed.sampledDewPointMaxC, null);
      assert.strictEqual(unbracketed.points[0].status, 'unavailable');

      const { DipprExpandedCatalog } = require('../src/core/plant/dippr_expanded_catalog');
      const cat = new DipprExpandedCatalog();
      cat._registerSpecies({ id: 'vc_cm3', Tc: 500, mw: 50, Vc: 100, dippr105_rackett: [2, 0.25, 500, 0.28] });
      assert.ok(Math.abs(cat.evalLiquidDensity('vc_cm3', 600) - 500) < 1e-6);
      cat._registerSpecies({ id: 'vc_m3kmol', Tc: 500, mw: 50, Vc: 0.2, dippr105_rackett: [2, 0.25, 500, 0.28] });
      assert.ok(Math.abs(cat.evalLiquidDensity('vc_m3kmol', 600) - 250) < 1e-6);
      cat._registerSpecies({ id: 'yg_omega', Tc: 500, Pc: 4e6, mw: 40, omega: 0.2 });
      assert.ok(cat.evalLiquidDensity('yg_omega', 350) > 0);
      cat._registerSpecies({ id: 'vp_est', Tc: 500, Pc: 4e6, omega: 0.2 });
      assert.ok(cat.evalVaporPressure('vp_est', 350) > 0);
      assert.strictEqual(cat.evalVaporPressure('vp_est', 600), 4e6);
      assert.ok(cat.evalIdealGasCp('vp_est', 350) > 0);
      assert.ok(cat.evalIdealGasEnthalpy('vp_est', 400, 300) > 0);
      assert.ok(cat.evalHeatOfVaporization('water', 700) === 0);
      assert.ok(cat.evalHeatOfVaporization('vp_est', 350) > 0);
      cat._registerSpecies({ id: 'visc_est', Tb: 350, mw: 40 });
      assert.ok(cat.evalLiquidViscosity('visc_est', 300) > 0);

      const { ExperimentalPropertyDatabase } = require('../src/core/plant/dippr_database');
      const db = new ExperimentalPropertyDatabase([
        {
          id: 'w',
          name: 'Water',
          formula: 'H2O',
          family: 'Aqueous',
          mw: 18.015,
          pvEq: [73.649, -7258.2, -7.3037, 4.1653e-6, 2],
          pvTmin: 273.16,
          pvTmax: 647.096,
          cpEq: [33363, 26790, 0, 8896, 0]
        },
        {
          id: 'hc',
          name: 'Hexane',
          formula: 'C6H14',
          family: 'Alkane',
          mw: 86.178,
          pvEq: [104.65, -6995.5, -12.702, 1.2381e-5, 2],
          pvTmin: 177.8,
          pvTmax: 507.6
        }
      ]);
      assert.ok(db.get('w').getIdealGasCp(300) > 0);
      // High pressure subcooled LLE fallback inside solveVLLEFlash
      const lleSub = db.solveVLLEFlash({
        components: ['w', 'hc'],
        feedFractions: [0.5, 0.5],
        temperatureK: 310,
        pressurePa: 5e6
      });
      assert.strictEqual(lleSub.phaseFractions.vaporV, 0);

      const { DynamicFlowsheetSolver } = require('../src/core/plant/dynamic_flowsheet_solver');
      const dynDef = new DynamicFlowsheetSolver();
      assert.strictEqual(dynDef.dt, 0.05);
      assert.ok(
        DynamicFlowsheetSolver.evaluateControlValveFlow({ Cv: 10, position: 0.5, trim: 'linear' }, 5e5, 2e5) > 0
      );

      const { ElectrolyteNRTLModel } = require('../src/core/plant/enrtl_electrolyte_thermo');
      const enDef = new ElectrolyteNRTLModel();
      assert.strictEqual(enDef.T, 313.15);
      assert.ok(Number.isFinite(enDef.evaluatePDHContribution(0.05, 1, 325)));

      const { HeatExchangerTEMA } = require('../src/core/plant/heat_exchanger_tema');
      const hxDef = new HeatExchangerTEMA();
      assert.ok(hxDef.rateExchanger({ hotInletC: 100, hotOutletC: 60, coldInletC: 20, coldOutletC: 40 }).dutyKW > 0);

      const { PengRobinsonEOS } = require('../src/core/plant/peng_robinson_eos');
      assert.throws(() => new PengRobinsonEOS([{ name: 'Methane' }], [[0, 0]]), TypeError);
      assert.throws(() => new PengRobinsonEOS([{ name: 'UNKNOWN_XYZ_999' }], [[0]]), TypeError);
      const prSingle = PengRobinsonEOS.fromDippr(['Methane']);
      assert.strictEqual(prSingle.calculateEnthalpyDeparture([0], 300, 1e5, 'vapor').da_mix_dT, 0);

      const {
        PipingStressEngine: CaesarEngine,
        PipingStressCaesarEngine
      } = require('../src/core/plant/piping_stress_caesar');
      const cEng = new CaesarEngine({ ambientTempC: 25 });
      assert.strictEqual(cEng.ambientTempC, 25);
      const feaOpt = PipingStressCaesarEngine.analyze({
        pipe: { outerDiameterMm: 168.3, wallThicknessMm: 7.11 },
        material: { youngsModulusGPa: 200, thermalExpansionPerK: 1.2e-5, scMPa: 138, shMPa: 138, poissonRatio: 0.29 },
        deltaTK: 80,
        cyclicFactorF: 0.9,
        nodes: [
          { id: 'N1', x: 0, y: 0, z: 0 },
          { id: 'N2', x: 3, y: 0, z: 0 },
          { id: 'N3', x: 3, y: 3, z: 0 }
        ],
        members: [
          { id: 'M1', start: 'N1', end: 'N2', type: 'straight', planeNormal: [0, 0, 1] },
          { id: 'M2', start: 'N2', end: 'N3', type: 'elbow' }
        ],
        constraints: [
          { node: 'N1', dx: 0, dy: 0, dz: 0, rx: 0, ry: 0, rz: 0 },
          { node: 'N3', dx: 0, dy: 0, dz: 0 }
        ]
      });
      assert.strictEqual(feaOpt.success, true);

      const { DriverSteamTurbine } = require('../src/core/plant/rotating/driver_steam_turbine');
      assert.throws(() => DriverSteamTurbine.evaluateWillansLine(), /positive/);
      const stCondWithExt = DriverSteamTurbine.evaluateSteamTurbine({
        inletPressureBarg: 10,
        inletTempC: 700,
        exhaustPressureBara: 5,
        shaftPowerKW: 1000,
        turbineType: 'CONDENSING',
        extractionFlowKgH: 500
      });
      assert.ok(stCondWithExt.condenser !== null);
      const stExtDef = DriverSteamTurbine.evaluateSteamTurbine({
        inletPressureBarg: 42,
        inletTempC: 420,
        exhaustPressureBara: 0.08,
        shaftPowerKW: 5000,
        turbineType: 'EXTRACTION_CONDENSING',
        extractionFlowKgH: 5000
      });
      assert.ok(stExtDef.condenser !== null);
      // Exhaust at 220 bara -> Tsat2_K ~ 646.9 K > 623.15 K triggers catch inside region1Properties
      const stCritExh = DriverSteamTurbine.evaluateSteamTurbine({
        inletPressureBarg: 250,
        inletTempC: 600,
        exhaustPressureBara: 220,
        shaftPowerKW: 500,
        turbineType: 'BACKPRESSURE'
      });
      assert.ok(stCritExh.consumption.throttleSteamFlowKgH > 0);

      const { TemaBellDelaware } = require('../src/core/plant/tema_bell_delaware');
      const hxTurb = new TemaBellDelaware({
        Ds: 0.6,
        do: 0.01905,
        Pt: 0.0254,
        pitchAngle: 30,
        L: 4.0,
        B: 0.3,
        Bc: 0.25,
        Nt: 250
      });
      assert.ok(hxTurb.rateShellSide({ massFlow: 30, rho: 850, mu: 0.0005, Cp: 2100, k: 0.13 }).flowParams.Re > 1000);

      const { SteamCondensateBalance } = require('../src/core/plant/utilities/steam_condensate_balance');
      const unthrottled = SteamCondensateBalance.evaluateNetworkBalance({
        producers: [
          { header: 'HP', flowKgH: 50000 },
          { header: 'MP', flowKgH: 10000 }
        ],
        consumers: [
          { header: 'OTHER', flowKgH: 1000 },
          { header: 'LP', flowKgH: 5000 }
        ],
        throttleLetdownToDemand: false
      });
      assert.ok(unthrottled.headers.MP.letdownOutKgH > 0);

      const { PsvApi520Api526Full } = require('../src/core/plant/valves/psv_api520_api526_full');
      const hugeLiq = PsvApi520Api526Full.sizeLiquid({
        reliefRateM3H: 100000,
        setPressureBarg: 10,
        backpressureBarg: 2,
        liquidDensityKgM3: 1000,
        isBalancedBellows: false
      });
      assert.strictEqual(hugeLiq.selectedOrifice, 'T');
    }
  );

  // =========================================================================
  // WAVE B: plant_engine_adapter, process_flowsheet_solver, rigorous_distillation, naphtali_sandholm_mesh
  // =========================================================================

  await check('plant_engine_adapter: all operations, validation errors & quantity metadata', async () => {
    const { PlantEngineAdapter } = require('../src/core/plant/plant_engine_adapter');
    const { JobRequest } = require('../src/core/contracts/JobRequest');
    const { OmniError } = require('../src/core/contracts/OmniError');
    const { getExperimentalThermoProperties } = require('./support/experimental_property_examples');

    const adapter = new PlantEngineAdapter();

    const reqBase = new JobRequest({ domain: 'plant', operation: 'solve_vle_flash', parameters: {} });
    const reqBadParams = Object.create(reqBase);
    Object.defineProperty(reqBadParams, 'parameters', { value: [], configurable: true });
    await assert.rejects(() => adapter.validate(reqBadParams), OmniError);

    const prComps = [
      {
        name: 'Methane',
        criticalTemperatureK: 190.56,
        criticalPressurePa: 4599000,
        acentricFactor: 0.0115,
        provenance: { source: 'test', license: 'CC0' }
      },
      {
        name: 'Ethane',
        criticalTemperatureK: 305.32,
        criticalPressurePa: 4872000,
        acentricFactor: 0.0995,
        provenance: { source: 'test', license: 'CC0' }
      }
    ];

    // solve_vle_flash using z alias + convergence failure branch
    const flashRes = await adapter.execute(
      new JobRequest({
        domain: 'plant',
        operation: 'solve_vle_flash',
        parameters: {
          components: prComps,
          k_ij: [
            [0, 0],
            [0, 0]
          ],
          z: [0.5, 0.5],
          temperatureK: 230,
          pressurePa: 2e6,
          maxIter: 50,
          tol: 1e-8
        }
      })
    );
    assert.strictEqual(flashRes.status, 'COMPLETED');

    await assert.rejects(
      () =>
        adapter.execute(
          new JobRequest({
            domain: 'plant',
            operation: 'solve_vle_flash',
            parameters: {
              components: prComps,
              k_ij: [
                [0, 0],
                [0, 0]
              ],
              z: [0.5, 0.5],
              temperatureK: 230,
              pressurePa: 2e6,
              maxIter: 1,
              tol: 1e-15
            }
          })
        ),
      OmniError
    );

    // calculate_nrtl_activity & calculate_water_hammer validation guards
    await assert.rejects(
      () =>
        adapter.validate(
          new JobRequest({
            domain: 'plant',
            operation: 'calculate_nrtl_activity',
            parameters: { liquidComposition: [1], temperatureK: 300, delta_g: [[0]], alpha: [[0]] }
          })
        ),
      OmniError
    );
    await assert.rejects(
      () =>
        adapter.validate(
          new JobRequest({
            domain: 'plant',
            operation: 'calculate_water_hammer',
            parameters: {
              fluidDensity: 1000,
              fluidBulkModulus: 2.1e9,
              pipeElasticModulus: 200e9,
              pipeDiameter: 0.2,
              pipeWallThickness: 0.01,
              restraintFactor: 0.9,
              steadyVelocity: 2,
              runMOC: 'yes'
            }
          })
        ),
      OmniError
    );

    // calculate_water_hammer execution (hits joukowskySurgeHeadM Quantity)
    const whRes = await adapter.execute(
      new JobRequest({
        domain: 'plant',
        operation: 'calculate_water_hammer',
        parameters: {
          fluidDensity: 1000,
          fluidBulkModulus: 2.1e9,
          pipeElasticModulus: 200e9,
          pipeInnerDiameter: 0.2,
          pipeWallThickness: 0.01,
          restraintFactor: 0.9,
          steadyFlowRate: 0.05,
          runMOC: false
        }
      })
    );
    assert.ok(whRes.outputData.quantities.joukowskySurgeHead);
    assert.ok(whRes.outputData.quantities.joukowskySurgeHead.valueSi > 0);

    // solve_distillation_column: valid (with pressureProfilePa & feedVaporFraction), non-converged, and all validation guards
    const distOk = await adapter.execute(
      new JobRequest({
        domain: 'plant',
        operation: 'solve_distillation_column',
        parameters: {
          stageCount: 6,
          feedStage: 3,
          components: ['Benzene', 'Toluene'],
          feedComposition: [0.5, 0.5],
          refluxRatio: 2.0,
          distillateRate: 0.5,
          feedVaporFraction: 0.2,
          pressureProfilePa: [101325, 102000, 103000, 104000, 105000, 106000]
        }
      })
    );
    assert.strictEqual(distOk.outputData.success, true);

    await assert.rejects(
      () =>
        adapter.execute(
          new JobRequest({
            domain: 'plant',
            operation: 'solve_distillation_column',
            parameters: {
              stageCount: 6,
              feedStage: 3,
              components: ['Benzene', 'Toluene'],
              feedComposition: [0.5, 0.5],
              refluxRatio: 2.0,
              distillateRate: 0.5,
              pressurePa: 101325,
              maxIterations: 1,
              tolerance: 1e-14
            }
          })
        ),
      OmniError
    );

    const baseDist = {
      stageCount: 6,
      feedStage: 3,
      components: ['Benzene', 'Toluene'],
      feedComposition: [0.5, 0.5],
      refluxRatio: 2.0,
      distillateRate: 0.5,
      pressurePa: 101325
    };
    for (const badParams of [
      { ...baseDist, stageCount: 3 },
      { ...baseDist, components: ['Benzene'] },
      { ...baseDist, refluxRatio: -1 },
      { ...baseDist, feedVaporFraction: 1.5 },
      { ...baseDist, pressureProfilePa: [1e5, 1e5, 1e5, 1e5, 1e5, 1e5] },
      { ...baseDist, pressurePa: -10 },
      {
        stageCount: 6,
        feedStage: 3,
        components: ['Benzene', 'Toluene'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 2,
        distillateRate: 0.5,
        pressureProfilePa: [1e5, -1, 1e5, 1e5, 1e5, 1e5]
      },
      {
        stageCount: 6,
        feedStage: 3,
        components: ['Benzene', 'Toluene'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 2,
        distillateRate: 0.5
      }
    ]) {
      await assert.rejects(
        () =>
          adapter.validate(
            new JobRequest({ domain: 'plant', operation: 'solve_distillation_column', parameters: badParams })
          ),
        OmniError
      );
    }

    // Pinch, dynamic valve, dynamic blowdown, activity coefficients (with defaults), unsupported op, aborted signal
    const pinchRes = await adapter.execute(
      new JobRequest({
        domain: 'plant',
        operation: 'calculate_pinch_targets',
        parameters: {
          streams: [
            { name: 'H1', type: 'hot', Tin: 180, Tout: 60, mCp: 20 },
            { name: 'C1', type: 'cold', Tin: 40, Tout: 150, mCp: 18 }
          ]
        }
      })
    );
    assert.strictEqual(pinchRes.status, 'COMPLETED');
    assert.ok(pinchRes.outputData.quantities.hotUtilityTarget);
    assert.ok(pinchRes.outputData.quantities.coldUtilityTarget);

    const valveRes = await adapter.execute(
      new JobRequest({
        domain: 'plant',
        operation: 'simulate_dynamic_valve',
        parameters: { pUpstream: 5e5, pDownstream: 2e5 }
      })
    );
    assert.strictEqual(valveRes.outputData.massFlowKgS, 0);

    const blowRes = await adapter.execute(
      new JobRequest({
        domain: 'plant',
        operation: 'simulate_dynamic_blowdown',
        parameters: {
          vessel: {
            totalVolume: 10,
            initialPressure: 30e5,
            initialLiquidVolume: 2,
            temperatureK: 300,
            reliefOrificeDiameterMm: 40
          },
          duration: 2
        }
      })
    );
    assert.ok(blowRes.outputData.history.length > 0);

    const actRes = await adapter.execute(
      new JobRequest({
        domain: 'plant',
        operation: 'calculate_activity_coefficients',
        parameters: {}
      })
    );
    assert.ok(actRes.outputData.gamma1 > 0);

    const azeoRes = await adapter.execute(
      new JobRequest({
        domain: 'plant',
        operation: 'calculate_activity_coefficients',
        parameters: { findAzeotrope: true }
      })
    );
    assert.strictEqual(azeoRes.outputData.hasAzeotrope, true);

    await assert.rejects(
      () => adapter.execute(new JobRequest({ domain: 'plant', operation: 'unknown_op_xyz', parameters: {} })),
      OmniError
    );

    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      () =>
        adapter.execute(
          new JobRequest({ domain: 'plant', operation: 'calculate_activity_coefficients', parameters: {} }),
          () => {},
          ac.signal
        ),
      OmniError
    );
    assert.ok(getExperimentalThermoProperties(['Methane']).Methane);
  });

  await check(
    'process_flowsheet_solver: PR flash, distillation unit, recycle failures, balances & DIPPR fallbacks',
    () => {
      const { ProcessFlowsheetSolver, ProcessStream } = require('../src/core/plant/process_flowsheet_solver');
      const { ThermodynamicsEngine } = require('../src/core/plant/thermodynamics');
      const { getExperimentalThermoProperties } = require('./support/experimental_property_examples');

      // PR flash drum without enthalpy on feed + with enthalpy on feed + distillation column unit
      const fs1 = new ProcessFlowsheetSolver();
      fs1.addStream(
        new ProcessStream('FEED', {
          temperatureC: 30,
          pressureKPa: 2000,
          molarFlowKmolH: 100,
          composition: { Methane: 0.5, Ethane: 0.5 },
          vaporFraction: 0.5
        })
      );
      fs1.addStream(
        new ProcessStream('VAP', {
          temperatureC: 30,
          pressureKPa: 2000,
          molarFlowKmolH: 0,
          composition: { Methane: 0.5, Ethane: 0.5 },
          vaporFraction: 1
        })
      );
      fs1.addStream(
        new ProcessStream('LIQ', {
          temperatureC: 30,
          pressureKPa: 2000,
          molarFlowKmolH: 0,
          composition: { Methane: 0.5, Ethane: 0.5 },
          vaporFraction: 0
        })
      );
      fs1.addFlashDrum('F1', 'FEED', 'VAP', 'LIQ', {
        flashModel: 'peng-robinson',
        temperatureC: -50,
        pressureKPa: 2000
      });
      fs1.addStream(
        new ProcessStream('LIQ_H', {
          temperatureC: -50,
          pressureKPa: 2000,
          molarFlowKmolH: 0,
          composition: { Methane: 0.5, Ethane: 0.5 },
          vaporFraction: 0
        })
      );
      fs1.addHeatExchanger('H1', 'LIQ', 'LIQ_H', { dutyKJperH: 50000 });
      fs1.addStream(
        new ProcessStream('DIST_FEED', {
          temperatureC: 85,
          pressureKPa: 101.325,
          molarFlowKmolH: 100,
          composition: { Benzene: 0.5, Toluene: 0.5 },
          vaporFraction: 0
        })
      );
      fs1.addStream(
        new ProcessStream('DIST', {
          temperatureC: 80,
          pressureKPa: 101.325,
          molarFlowKmolH: 0,
          composition: { Benzene: 0.5, Toluene: 0.5 },
          vaporFraction: 0
        })
      );
      fs1.addStream(
        new ProcessStream('BOT', {
          temperatureC: 110,
          pressureKPa: 101.325,
          molarFlowKmolH: 0,
          composition: { Benzene: 0.5, Toluene: 0.5 },
          vaporFraction: 0
        })
      );
      fs1.addDistillationColumn('C1', 'DIST_FEED', 'DIST', 'BOT', { distillateRate: 50 });
      const sol1 = fs1.solve(5, 1e-4);
      assert.strictEqual(sol1.success, true);

      // FLASH_DRUM PR with feed enthalpy pre-set (negative duty) and HEAT_EXCHANGER unknown component fallback cpMix=50
      const fs2 = new ProcessFlowsheetSolver();
      fs2.addStream(
        new ProcessStream('F_IN', {
          temperatureC: 40,
          pressureKPa: 2000,
          molarFlowKmolH: 100,
          composition: { Methane: 0.5, Ethane: 0.5 },
          vaporFraction: 0.5,
          enthalpyKjKmol: 5000
        })
      );
      fs2.addStream(
        new ProcessStream('F_V', {
          temperatureC: 40,
          pressureKPa: 2000,
          molarFlowKmolH: 0,
          composition: { Methane: 0.5, Ethane: 0.5 },
          vaporFraction: 1
        })
      );
      fs2.addStream(
        new ProcessStream('F_L', {
          temperatureC: 40,
          pressureKPa: 2000,
          molarFlowKmolH: 0,
          composition: { Methane: 0.5, Ethane: 0.5 },
          vaporFraction: 0
        })
      );
      fs2.addFlashDrum('F2', 'F_IN', 'F_V', 'F_L', { usePR: true, temperatureC: -80, pressureKPa: 2000 });
      fs2.addStream(
        new ProcessStream('M_OUT', {
          temperatureC: 25,
          pressureKPa: 100,
          molarFlowKmolH: 0,
          composition: { Methane: 0.5, Ethane: 0.5 },
          vaporFraction: 0
        })
      );
      fs2.addMixer('M1', ['F_V', 'F_L'], 'M_OUT');
      const sol2 = fs2.solve(5, 1e-4);
      assert.strictEqual(sol2.success, true);

      // HEAT_EXCHANGER with custom component (DIPPR catch -> cpMix=50) + dutyKW
      const fsHx = new ProcessFlowsheetSolver();
      fsHx.addStream(
        new ProcessStream('S1', {
          temperatureC: 25,
          pressureKPa: 200,
          molarFlowKmolH: 10,
          composition: { CustomGasXYZ: 1.0 },
          vaporFraction: 1
        })
      );
      fsHx.addStream(
        new ProcessStream('S2', {
          temperatureC: 25,
          pressureKPa: 200,
          molarFlowKmolH: 0,
          composition: { CustomGasXYZ: 1.0 },
          vaporFraction: 1
        })
      );
      fsHx.addHeatExchanger('HX_CUSTOM', 'S1', 'S2', { dutyKW: 10 });
      assert.strictEqual(fsHx.solve(5, 1e-4).success, true);

      // Flash PR when getDipprCatalogSafe returns null (hits EOS calculateMixtureEnthalpy fallback) + resolveDipprProperties throw
      const origGetDippr = ProcessFlowsheetSolver.getDipprCatalogSafe;
      try {
        ProcessFlowsheetSolver.getDipprCatalogSafe = () => null;
        assert.throws(() => ProcessFlowsheetSolver.resolveDipprProperties(['Methane']), /not available/);
        assert.strictEqual(
          ProcessFlowsheetSolver.evalStreamEnthalpyDippr(
            new ProcessStream('X', {
              temperatureC: 25,
              pressureKPa: 100,
              molarFlowKmolH: 1,
              composition: { Methane: 1 },
              vaporFraction: 0
            })
          ),
          0
        );
        const fsNoDippr = new ProcessFlowsheetSolver();
        fsNoDippr.addStream(
          new ProcessStream('IN', {
            temperatureC: 20,
            pressureKPa: 2000,
            molarFlowKmolH: 50,
            composition: { Methane: 0.5, Ethane: 0.5 },
            vaporFraction: 0.5
          })
        );
        fsNoDippr.addStream(
          new ProcessStream('V', {
            temperatureC: 20,
            pressureKPa: 2000,
            molarFlowKmolH: 0,
            composition: { Methane: 0.5, Ethane: 0.5 },
            vaporFraction: 1
          })
        );
        fsNoDippr.addStream(
          new ProcessStream('L', {
            temperatureC: 20,
            pressureKPa: 2000,
            molarFlowKmolH: 0,
            composition: { Methane: 0.5, Ethane: 0.5 },
            vaporFraction: 0
          })
        );
        fsNoDippr.addFlashDrum('F_NODIPPR', 'IN', 'V', 'L', {
          flashModel: 'peng-robinson',
          temperatureC: -60,
          pressureKPa: 2000
        });
        assert.strictEqual(fsNoDippr.solve(5, 1e-4).success, true);
      } finally {
        ProcessFlowsheetSolver.getDipprCatalogSafe = origGetDippr;
      }

      // Invalid vaporFraction guard (L774-780) & distillation column non-convergence inside flowsheet (L993)
      const origFlashVLE = ThermodynamicsEngine.flashVLE;
      try {
        ThermodynamicsEngine.flashVLE = () => ({
          vaporFraction: 1.5,
          vaporComposition: { Methane: 1 },
          liquidComposition: { Methane: 1 }
        });
        const fsBadFlash = new ProcessFlowsheetSolver();
        fsBadFlash.addStream(
          new ProcessStream('A', {
            temperatureC: 25,
            pressureKPa: 100,
            molarFlowKmolH: 10,
            composition: { Methane: 1 },
            vaporFraction: 0
          })
        );
        fsBadFlash.addStream(
          new ProcessStream('B', {
            temperatureC: 25,
            pressureKPa: 100,
            molarFlowKmolH: 0,
            composition: { Methane: 1 },
            vaporFraction: 1
          })
        );
        fsBadFlash.addStream(
          new ProcessStream('C', {
            temperatureC: 25,
            pressureKPa: 100,
            molarFlowKmolH: 0,
            composition: { Methane: 1 },
            vaporFraction: 0
          })
        );
        fsBadFlash.addFlashDrum('FBAD', 'A', 'B', 'C', {
          temperatureC: 25,
          pressureKPa: 100,
          componentProperties: getExperimentalThermoProperties(['Methane'])
        });
        const badRes = fsBadFlash.solve(5, 1e-4);
        assert.strictEqual(badRes.success, false);
        assert.strictEqual(badRes.status, 'numerical-failure');
      } finally {
        ThermodynamicsEngine.flashVLE = origFlashVLE;
      }

      const fsBadCol = new ProcessFlowsheetSolver();
      fsBadCol.addStream(
        new ProcessStream('FC', {
          temperatureC: 85,
          pressureKPa: 101.325,
          molarFlowKmolH: 10,
          composition: { Benzene: 0.5, Toluene: 0.5 },
          vaporFraction: 0
        })
      );
      fsBadCol.addStream(
        new ProcessStream('DC', {
          temperatureC: 80,
          pressureKPa: 101.325,
          molarFlowKmolH: 0,
          composition: { Benzene: 0.5, Toluene: 0.5 },
          vaporFraction: 0
        })
      );
      fsBadCol.addStream(
        new ProcessStream('BC', {
          temperatureC: 110,
          pressureKPa: 101.325,
          molarFlowKmolH: 0,
          composition: { Benzene: 0.5, Toluene: 0.5 },
          vaporFraction: 0
        })
      );
      fsBadCol.addDistillationColumn('CBAD', 'FC', 'DC', 'BC', { maxIterations: 1, tolerance: 1e-14 });
      assert.strictEqual(fsBadCol.solve(2, 1e-4).status, 'numerical-failure');

      // Missing recycle tear stream & invalid splitter inside flowsheet
      const fsBadTear = new ProcessFlowsheetSolver();
      fsBadTear.addStream(
        new ProcessStream('T1', {
          temperatureC: 25,
          pressureKPa: 100,
          molarFlowKmolH: 10,
          composition: { Methane: 1 },
          vaporFraction: 0
        })
      );
      fsBadTear.addStream(
        new ProcessStream('T2', {
          temperatureC: 25,
          pressureKPa: 100,
          molarFlowKmolH: 0,
          composition: { Methane: 1 },
          vaporFraction: 0
        })
      );
      fsBadTear.addHeatExchanger('HT', 'T1', 'T2', { targetTemperatureC: 30 });
      fsBadTear.markRecycleStream('MISSING_TEAR');
      assert.strictEqual(fsBadTear.solve(5, 1e-4).status, 'invalid-input');

      const fsNeg = new ProcessFlowsheetSolver();
      fsNeg.addStream(
        new ProcessStream('S_FEED', {
          temperatureC: 25,
          pressureKPa: 100,
          molarFlowKmolH: 10,
          composition: { Methane: 1 },
          vaporFraction: 0
        })
      );
      fsNeg.addStream(
        new ProcessStream('S_REC', {
          temperatureC: 25,
          pressureKPa: 100,
          molarFlowKmolH: 100,
          composition: { Methane: 1 },
          vaporFraction: 0
        })
      );
      fsNeg.addStream(
        new ProcessStream('S_MIX', {
          temperatureC: 25,
          pressureKPa: 100,
          molarFlowKmolH: 0,
          composition: { Methane: 1 },
          vaporFraction: 0
        })
      );
      fsNeg.addStream(
        new ProcessStream('S_PURGE', {
          temperatureC: 25,
          pressureKPa: 100,
          molarFlowKmolH: 0,
          composition: { Methane: 1 },
          vaporFraction: 0
        })
      );
      fsNeg.addMixer('M_NEG', ['S_FEED', 'S_REC'], 'S_MIX');
      fsNeg.addSplitter('SP_NEG', 'S_MIX', 'S_REC', 'S_PURGE', { splitRatio: 0.5 });
      fsNeg.units[1].config.splitFractions = [2.0, -1.0];
      assert.strictEqual(fsNeg.solve(5, 1e-4).success, false);
    }
  );

  await check(
    'rigorous_distillation_column & naphtali_sandholm_mesh: internals, singulars, non-convergence, CMO & DIPPR',
    () => {
      const {
        RigorousDistillationColumnSolver,
        _internals: rigInt
      } = require('../src/core/plant/rigorous_distillation_column');
      const { NaphtaliSandholmColumnSolver, _internals: meshInt } = require('../src/core/plant/naphtali_sandholm_mesh');
      const { getDipprCatalog } = require('../src/core/plant/dippr_expanded_catalog');

      // Call getLiquidDensity & getLiquidViscosity on DIPPR-wrapped species in both solvers
      const probRig = rigInt.buildProblem({
        stageCount: 6,
        feedStage: 3,
        components: ['Benzene', 'Toluene'],
        feedComposition: { Benzene: 0.5, Toluene: 0.5 },
        refluxRatio: 2.0,
        distillateRate: 0.5,
        pressurePa: 101325,
        kValueModel: 'dippr'
      });
      assert.ok(probRig.props[0].getLiquidDensity(350) > 0);
      assert.ok(probRig.props[0].getLiquidViscosity(350) > 0);

      const probMesh = meshInt.buildProblem({
        stageCount: 6,
        feedStage: 3,
        components: ['Benzene', 'Toluene'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 2.0,
        distillateRate: 0.5,
        pressurePa: 101325,
        kValueModel: 'dippr'
      });
      assert.ok(probMesh.props[0].getLiquidDensity(350) > 0);
      assert.ok(probMesh.props[0].getLiquidViscosity(350) > 0);

      // Rigorous solver with CMO model, array feedFractions, pressureProfilePa, and Wilson/NRTL/Raoult paths
      const resCmo = RigorousDistillationColumnSolver.solve({
        stageCount: 6,
        feedStage: 3,
        components: ['Benzene', 'Toluene'],
        feedFractions: [0.5, 0.5],
        refluxRatio: 2.0,
        distillateRate: 0.5,
        flowModel: 'cmo',
        pressureProfilePa: [101325, 102000, 103000, 104000, 105000, 106000]
      });
      assert.strictEqual(resCmo.success, true);

      // Missing feed object/array -> incomplete spec
      assert.strictEqual(
        RigorousDistillationColumnSolver.solve({
          stageCount: 6,
          feedStage: 3,
          components: ['Benzene', 'Toluene'],
          refluxRatio: 2,
          distillateRate: 0.5,
          pressurePa: 101325
        }).status,
        'invalid-input'
      );
      assert.strictEqual(
        RigorousDistillationColumnSolver.solve({
          stageCount: 6,
          feedStage: 3,
          components: ['Benzene', 'Toluene'],
          feedComposition: [0.5, 0.5],
          refluxRatio: 'bad',
          distillateRate: 0.5,
          pressurePa: 101325
        }).status,
        'invalid-input'
      );

      // Bubble point out of range (extreme pressure -> numerical failure caught by solve)
      const bpFail = RigorousDistillationColumnSolver.solve({
        stageCount: 6,
        feedStage: 3,
        components: ['Benzene', 'Toluene'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 2,
        distillateRate: 0.5,
        pressurePa: 1e9
      });
      assert.strictEqual(bpFail.status, 'not-converged');

      // Singular linear/matrix/block-tridiagonal helpers
      assert.strictEqual(
        rigInt.eventLinearSystem(
          [
            [0, 0],
            [0, 0]
          ],
          [1, 1]
        ),
        null
      );
      assert.strictEqual(
        rigInt.solveBlockTridiagonal([null, null, null], [null, [[0]], [[1]]], [null, [[1]], null], [1, 1], [0, 1, 1]),
        null
      );
      assert.strictEqual(
        rigInt.solveBlockTridiagonal([null, null, [[1]]], [null, [[1]], [[1]]], [null, [[1]], null], [1, 1], [0, 1, 1]),
        null
      );

      // Shomate idealGasEnthalpy & non-ideal K-value failure inside MESH
      assert.ok(
        Number.isFinite(
          meshInt.kValue({ props: [{ Pc: 4e6, Tc: 500, omega: 0.2 }], kValueModel: 'pr', prEos: null }, 0, 350, 1e5)
        )
      );
      assert.throws(
        () => meshInt.bubbleTemperature({ ...probMesh, domainTmin: 100, domainTmax: 101 }, [0.5, 0.5], 1e12),
        /Bubble point/
      );
      const noOverlap = NaphtaliSandholmColumnSolver.solve({
        stageCount: 6,
        feedStage: 3,
        components: ['Methane', 'n-Octane'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 2,
        distillateRate: 0.5,
        pressurePa: 1e5
      });
      assert.strictEqual(noOverlap.success, false);

      // Singular solveLinearSystem in naphtali_sandholm_mesh via NaN/zero pressure failure
      const meshNonConv = NaphtaliSandholmColumnSolver.solve({
        stageCount: 6,
        feedStage: 3,
        components: ['Benzene', 'Toluene'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 2,
        distillateRate: 0.5,
        pressurePa: 101325,
        maxIterations: 1,
        tolerance: 1e-15
      });
      assert.strictEqual(meshNonConv.status, 'not-converged');
      assert.ok(getDipprCatalog().count > 0);
    }
  );

  // =========================================================================
  // WAVE C: src/main/ipc/plant_ipc.js
  // =========================================================================
  await check(
    'plant_ipc: VLLE regimes, flowsheet unit ops, P&ID upgrade schedules, error paths & CAESAR/PCF',
    async () => {
      const { pathToFileURL } = require('node:url');
      const { withIpcMain, channelRegistry } = require('../src/main/ipc/define_handler');
      const {
        registerPlantIpc,
        getPlantPropertyCatalogUnavailableResult,
        getVlleFlashUnavailableResult
      } = require('../src/main/ipc/plant_ipc');
      const { PIDEngine } = require('../src/core/plant/pid_engine');

      assert.strictEqual(getPlantPropertyCatalogUnavailableResult().status, 'unavailable');
      assert.strictEqual(getVlleFlashUnavailableResult().status, 'unavailable');

      const savedRegistry = new Map(channelRegistry);
      const handlers = new Map();
      const mockIpcMain = {
        handle: (ch, fn) => handlers.set(ch, fn),
        removeHandler: (ch) => handlers.delete(ch)
      };
      const entryUrl = pathToFileURL(path.join(__dirname, '..', 'src', 'index.html')).href;
      const trustedEvent = {
        sender: { isDestroyed: () => false, mainFrame: { frameTreeNodeId: 201 } },
        senderFrame: { frameTreeNodeId: 201, url: entryUrl }
      };
      const call = (ch, payload) => {
        const fn = handlers.get(ch);
        assert.strictEqual(typeof fn, 'function', `Handler ${ch} must be registered`);
        return fn(trustedEvent, payload);
      };

      try {
        channelRegistry.clear();
        withIpcMain(mockIpcMain, () => registerPlantIpc(mockIpcMain));

        // 1. omni:solve-vlle-flash: 3-phase VLLE (Water + Hexane + Methane), subcooled LLE, 1-liquid VLE, object formats
        const vlle3 = await call('omni:solve-vlle-flash', {
          components: ['Water', 'Hexane', 'Methane'],
          composition: [0.4, 0.4, 0.2],
          temperatureK: 350,
          pressureBar: 3.0
        });
        assert.strictEqual(vlle3.success, true);
        assert.ok(vlle3.phases.vapor.fraction > 0 || vlle3.phases.liquid1.fraction >= 0);

        const vlle3Tight = await call('omni:solve-vlle-flash', {
          components: ['Water', 'n-Hexane', 'Propane'],
          feedFractions: [0.45, 0.45, 0.1],
          temperatureC: 85,
          pressureBar: 2.5
        });
        assert.strictEqual(vlle3Tight.success, true);

        const vlleSubcooled = await call('omni:solve-vlle-flash', {
          components: ['Water', 'n-Hexane'],
          feedComposition: { water: 0.5, 'n-hexane': 0.5 },
          temperatureC: 25,
          pressureBar: 5.0
        });
        assert.strictEqual(vlleSubcooled.phases.vapor.fraction, 0);

        const vlleObjProps = await call('omni:solve-vlle-flash', {
          components: [
            {
              id: 'CustomAq',
              z: 0.5,
              criticalTemperatureK: 647.1,
              criticalPressurePa: 2.2e7,
              phaseAffinity: 'aqueous'
            },
            { species: 'CustomOrg', feed: 0.5 }
          ],
          temperatureK: 340,
          pressurePa: 101325
        });
        assert.strictEqual(vlleObjProps.success, true);

        const vlleSingleLiq = await call('omni:solve-vlle-flash', {
          components: ['Water', 'Ethanol'],
          z: [0.5, 0.5],
          temperatureC: 80,
          pressurePa: 101325
        });
        assert.strictEqual(vlleSingleLiq.success, true);

        // 2. omni:get-column-profile catch fallback + omni:solve-mesh-distillation failure paths
        assert.strictEqual((await call('omni:get-column-profile', {})).status, 'unavailable');
        assert.strictEqual(
          (
            await call('omni:get-column-profile', {
              stageCount: 6,
              feedStage: 3,
              components: ['Benzene', 'Toluene'],
              feedComposition: [0.5, 0.5],
              refluxRatio: 2,
              distillateRate: 0.5,
              pressurePa: 101325
            })
          ).success,
          true
        );
        assert.strictEqual((await call('omni:solve-mesh-distillation', {})).status, 'unavailable');
        assert.strictEqual(
          (
            await call('omni:solve-mesh-distillation', {
              stageCount: 6,
              feedStage: 3,
              components: ['Benzene', 'Toluene'],
              feedComposition: [0.5, 0.5],
              refluxRatio: 2,
              distillateRate: 0.5,
              pressurePa: 101325,
              maxIterations: 1,
              tolerance: 1e-15
            })
          ).status,
          'unavailable'
        );

        // 3. omni:solve-flowsheet: object streams, operations alias, COMPRESSOR, VALVE, DISTILLATION_COLUMN, recycleTearStreams, errors
        assert.strictEqual((await call('omni:solve-flowsheet', {})).status, 'unavailable');
        assert.strictEqual((await call('omni:solve-flowsheet', { streams: [] })).status, 'unavailable');
        const fsObjRes = await call('omni:solve-flowsheet', {
          streams: {
            F: {
              temperatureC: 85,
              pressureKPa: 200,
              molarFlowKmolH: 100,
              vaporFraction: 0,
              composition: { Benzene: 0.5, Toluene: 0.5 }
            },
            V1: {
              temperatureC: 85,
              pressureKPa: 120,
              molarFlowKmolH: 0,
              vaporFraction: 0,
              composition: { Benzene: 0.5, Toluene: 0.5 }
            },
            C1: {
              temperatureC: 85,
              pressureKPa: 300,
              molarFlowKmolH: 0,
              vaporFraction: 1,
              composition: { Benzene: 0.5, Toluene: 0.5 }
            },
            D1: {
              temperatureC: 80,
              pressureKPa: 300,
              molarFlowKmolH: 0,
              vaporFraction: 0,
              composition: { Benzene: 0.5, Toluene: 0.5 }
            },
            B1: {
              temperatureC: 110,
              pressureKPa: 300,
              molarFlowKmolH: 0,
              vaporFraction: 0,
              composition: { Benzene: 0.5, Toluene: 0.5 }
            },
            SP1: {
              temperatureC: 80,
              pressureKPa: 300,
              molarFlowKmolH: 0,
              vaporFraction: 0,
              composition: { Benzene: 0.5, Toluene: 0.5 }
            },
            SP2: {
              temperatureC: 80,
              pressureKPa: 300,
              molarFlowKmolH: 0,
              vaporFraction: 0,
              composition: { Benzene: 0.5, Toluene: 0.5 }
            }
          },
          operations: [
            { type: 'VALVE', id: 'VLV-1', inlet: 'F', outlet: 'V1', outletPressureKPa: 120, jouleThomsonCoeff: 0.01 },
            {
              type: 'COMPRESSOR',
              id: 'CMP-1',
              inlet: 'V1',
              outlet: 'C1',
              dischargePressureKPa: 300,
              heatCapacityRatio: 1.3,
              polytropicEfficiency: 0.8
            },
            {
              type: 'DISTILLATION_COLUMN',
              id: 'COL-1',
              feed: 'C1',
              distillate: 'D1',
              bottoms: 'B1',
              stageCount: 6,
              feedStage: 3,
              refluxRatio: 2,
              distillateRate: 0.5
            },
            { type: 'SPLITTER', id: 'SPL-1', inlet: 'D1', outlets: ['SP1', 'SP2'], splitFractions: [0.6, 0.4] }
          ]
        });
        assert.strictEqual(fsObjRes.success, true);

        assert.strictEqual(
          (await call('omni:solve-flowsheet', { streams: [null], operations: [{ type: 'MIXER' }] })).status,
          'unavailable'
        );
        assert.strictEqual(
          (
            await call('omni:solve-flowsheet', {
              streams: [
                { id: 'A', temperatureC: 25, pressureKPa: 100, molarFlowKmolH: 10, composition: { Methane: 1 } }
              ],
              operations: [{ type: 'BAD_OP' }]
            })
          ).status,
          'unavailable'
        );

        // 4. omni:query-dippr-database (empty, compound alias, fallback list)
        assert.strictEqual((await call('omni:query-dippr-database', {})).status, 'unavailable');
        assert.strictEqual((await call('omni:query-dippr-database', { compound: 'methane' })).count, 1);
        assert.ok((await call('omni:query-dippr-database', { query: 'nonexistent_xyz' })).count >= 5);

        // 5. omni:solve-water-hammer-moc, omni:plant-nrtl-activity, omni:evaluate-enrtl-co2, omni:calculate-steam-properties validation & errors
        assert.strictEqual(
          (
            await call('omni:solve-water-hammer-moc', {
              fluidDensity: 1000,
              fluidBulkModulus: 2e9,
              pipeElasticModulus: 2e11,
              pipeWallThickness: 0.01,
              restraintFactor: 0.9,
              pipeDiameter: 0.2,
              steadyVelocity: 2,
              runMOC: true
            })
          ).status,
          'unavailable'
        );
        assert.strictEqual(
          (
            await call('omni:plant-nrtl-activity', {
              liquidComposition: [0.4, 0.3, 0.3],
              temperatureK: 300,
              delta_g: [
                [0, 0],
                [0, 0]
              ],
              alpha: [
                [0, 0.3],
                [0.3, 0]
              ]
            })
          ).status,
          'unavailable'
        );
        assert.strictEqual(
          (
            await call('omni:evaluate-enrtl-co2', {
              temperatureK: 313.15,
              meaMassFraction: 0.3,
              co2Loading: 0.3,
              richLoading: 0.45,
              leanLoading: 0.2,
              liquidFlowKgH: 50000
            })
          ).success,
          true
        );
        assert.strictEqual(
          (await call('omni:calculate-steam-properties', { pressureBar: 10, temperatureK: 500 })).success,
          true
        );
        assert.strictEqual(
          (await call('omni:calculate-steam-properties', { pressureMPa: 1, temperatureK: 100 })).success,
          false
        );
        assert.strictEqual(
          (await call('omni:calculate-steam-properties', { pressureMPa: 80, temperatureK: 1500 })).success,
          false
        );

        // 6. omni:generate-p-id (studioMode, plantParams variations, updateScheduleSet, validation-failed paths)
        const pidLngStudio = await call('omni:generate-p-id', {
          template: 'lng_ccpp_33mw',
          options: {
            studioMode: true,
            plantParams: { targetGrossMW: 40, lngSendoutPressureBarg: 45, fuelGasSuperheatC: 60 }
          }
        });
        assert.strictEqual(pidLngStudio.success, true);

        const pidCcppNoStudio = await call('omni:generate-p-id', {
          template: 'lng_ccpp_33mw',
          options: { plantParams: { gtgMW: 26 } }
        });
        assert.strictEqual(pidCcppNoStudio.success, true);

        const pidCcppStgOnly = await call('omni:generate-p-id', {
          template: 'lng_ccpp_33mw',
          options: { plantParams: { stgMW: 10 } }
        });
        assert.strictEqual(pidCcppStgOnly.success, true);

        // Test updateScheduleSet on lng_ccpp_33mw package via temporary wrapper on createStudioPackage
        const origStudioPkg = PIDEngine.prototype.createStudioPackage;
        try {
          const realCcppPkg = new PIDEngine().createStudioPackage('lng_ccpp_33mw', {});
          PIDEngine.prototype.createStudioPackage = function (tpl, opts) {
            if (tpl === 'lng' && opts && opts._testUpdateSched) {
              return JSON.parse(JSON.stringify({ ...realCcppPkg, plantBalances: null }));
            }
            if (opts && opts._forceFail) {
              return { success: false, validation: { errors: ['forced-studio-fail'] } };
            }
            return origStudioPkg.call(this, tpl, opts);
          };
          const updated = await call('omni:generate-p-id', {
            template: 'lng',
            options: {
              studioMode: true,
              _testUpdateSched: true,
              plantParams: {
                gtgMW: 28,
                stgMW: 11,
                lngSendoutPressureBarg: 48,
                fuelGasSuperheatC: 65,
                seawaterTempLimitC: 29,
                thtDosingMgNm3: 18,
                nh3DosingKgH: 50
              }
            }
          });
          assert.strictEqual(updated.success, true);

          const failStudio = await call('omni:generate-p-id', {
            template: 'oilgas',
            options: { studioMode: true, _forceFail: true }
          });
          assert.strictEqual(failStudio.success, false);
          assert.strictEqual(failStudio.status, 'validation-failed');

          const failCcpp = await call('omni:generate-p-id', {
            template: 'lng_ccpp_33mw',
            options: { _forceFail: true }
          });
          assert.strictEqual(failCcpp.success, false);
          assert.strictEqual(failCcpp.status, 'validation-failed');
        } finally {
          PIDEngine.prototype.createStudioPackage = origStudioPkg;
        }

        const origCreatePID = PIDEngine.prototype.createPID;
        try {
          PIDEngine.prototype.createPID = () => ({ success: false, validation: { errors: ['forced-pid-fail'] } });
          const failPlain = await call('omni:generate-p-id', { template: 'oilgas', options: {} });
          assert.strictEqual(failPlain.success, false);
        } finally {
          PIDEngine.prototype.createPID = origCreatePID;
        }

        // 7. ASME catalog, 3D piping geometry, CAESAR nozzle/spring/comprehensive, PCF export
        assert.strictEqual(
          (
            await call('plant:get-asme-piping-catalog', {
              nps: '4',
              rating: '150',
              componentType: 'fitting',
              material: 'A106-B',
              temperature_C: 150
            })
          ).success,
          true
        );
        assert.strictEqual(
          (
            await call('plant:generate-piping-3d-geometry', {
              componentType: 'flange',
              nps: '4',
              rating: '150',
              flangeType: 'SO'
            })
          ).success,
          true
        );
        assert.strictEqual(
          (await call('plant:run-caesar-stress-analysis', { analysisType: 'nozzle', Fx: 500, Fy: 600 })).nozzleCheck
            .pass,
          true
        );
        assert.strictEqual(
          (await call('plant:run-caesar-stress-analysis', { analysisType: 'spring' })).springHanger.type !== undefined,
          true
        );
        await assert.rejects(
          () => call('plant:export-pcf', [{ type: 'PIPE', position: [0, 0, 0] }]),
          /IPC Schema Validation Error/
        );
        assert.strictEqual(
          (
            await call('plant:export-pcf', {
              pipelineRef: 'LINE-200',
              projectName: 'OMNI-TEST',
              components: [{ type: 'PIPE', position: [0, 0, 0] }]
            })
          ).success,
          true
        );
        assert.strictEqual((await call('plant:export-pcf', {})).success, false);
        assert.strictEqual((await call('plant:export-pcf', null)).success, false);

        // 8. Additional plant_ipc branches: 3-phase VLLE, steam pressurePa/MPa/missing, cryogenic loading, eNRTL missing, water hammer MOC=true/invalid, NRTL catch, catalog defaults
        const vlle3Real = await call('omni:solve-vlle-flash', {
          components: ['Water', 'n-Heptane', 'n-Hexane'],
          z: [0.4, 0.3, 0.3],
          temperatureK: 355,
          pressureBar: 1.6
        });
        assert.strictEqual(vlle3Real.success, true);
        assert.ok(
          vlle3Real.phases.vapor.fraction > 0 &&
            vlle3Real.phases.liquid1.fraction > 0 &&
            vlle3Real.phases.liquid2.fraction > 0
        );

        // FIP-37 #7: bare T/P are SI (K/Pa), never unit-sniffed. The old
        // T:80 (°C) / P:1.5 (bar) sniffing case is repinned to its explicit
        // SI equivalents so the intended regime is unchanged.
        assert.strictEqual(
          (
            await call('omni:solve-vlle-flash', {
              components: ['Water', 'n-Hexane'],
              z: [0.5, 0.5],
              temperatureK: 353.15,
              pressurePa: 150000
            })
          ).success,
          true
        );
        // Genuine SI bare values must pass through untouched (150 K, 500 Pa);
        // magnitude sniffing previously misread these as 423.15 K / 5e7 Pa.
        const vlleBareSI = await call('omni:solve-vlle-flash', {
          components: ['Water', 'n-Hexane'],
          z: [0.5, 0.5],
          T: 150,
          P: 500
        });
        assert.strictEqual(vlleBareSI.success, true);
        assert.strictEqual(vlleBareSI.temperatureK, 150);
        assert.strictEqual(vlleBareSI.pressurePa, 500);
        assert.ok(vlleBareSI.warnings.some((w) => /SI; no unit sniffing/.test(w)));
        // Fail closed on invalid input (not on bare-ness): present-but-
        // non-finite / non-numeric bare T/P values are rejected outright.
        for (const badTP of [
          { T: NaN, P: 500 },
          { T: Infinity, P: 500 },
          { T: 'not-a-number', P: 500 },
          { T: 150, P: NaN },
          { T: 150, P: Infinity },
          { T: 150, P: null }
        ]) {
          const badTPRes = await call('omni:solve-vlle-flash', {
            components: ['Water', 'n-Hexane'],
            z: [0.5, 0.5],
            ...badTP
          });
          assert.strictEqual(badTPRes.success, false, `expected rejection for ${JSON.stringify(badTP)}`);
          assert.strictEqual(badTPRes.status, 'invalid-input');
          assert.strictEqual(badTPRes.error.code, 'INVALID_INPUT');
        }
        assert.strictEqual(
          (
            await call('omni:solve-vlle-flash', {
              components: ['Water', 'n-Hexane'],
              z: [0.5, 0.5],
              tempC: 80,
              pressurePa: 150000
            })
          ).success,
          true
        );
        assert.strictEqual(
          (
            await call('omni:solve-vlle-flash', {
              components: ['Water', 'n-Hexane'],
              z: [0.5, 0.5],
              T: 353.15,
              P: 150000
            })
          ).success,
          true
        );
        assert.strictEqual(
          (await call('omni:solve-vlle-flash', { components: ['Water'], z: [1] })).status,
          'unavailable'
        );
        assert.strictEqual(
          (
            await call('omni:solve-vlle-flash', {
              components: [{ name: 'Water' }, { name: 'n-Hexane' }],
              composition: { water: 0.5 }
            })
          ).success,
          true
        );

        assert.strictEqual((await call('omni:get-column-profile', { stages: 'bad' })).status, 'invalid-input');
        assert.strictEqual((await call('omni:query-dippr-database', { name: 'water' })).count, 1);
        assert.strictEqual((await call('omni:query-dippr-database', { id: 'ethane' })).count, 1);
        await assert.rejects(
          () =>
            call('omni:solve-water-hammer-moc', {
              fluidDensity: 1000,
              fluidBulkModulus: 2e9,
              pipeElasticModulus: 2e11,
              pipeWallThickness: 0.01,
              restraintFactor: 0.9,
              pipeDiameter: 0.2,
              steadyVelocity: 2,
              runMOC: 'yes'
            }),
          /IPC Schema Validation Error/
        );
        assert.strictEqual(
          (
            await call('omni:solve-water-hammer-moc', {
              fluidDensity: 1000,
              fluidBulkModulus: 2.1e9,
              pipeElasticModulus: 2e11,
              pipeInnerDiameter: 0.2,
              pipeWallThickness: 0.01,
              restraintFactor: 0.9,
              steadyFlowRate: 0.05,
              runMOC: true,
              pipeLength: 500,
              darcyFrictionFactor: 0.02,
              reservoirHead: 80,
              valveClosureTime: 0.4,
              valveClosureLaw: 'linear',
              simulationDuration: 1.5,
              reaches: 10
            })
          ).success,
          true
        );
        assert.strictEqual((await call('omni:evaluate-enrtl-co2', {})).status, 'unavailable');
        assert.strictEqual((await call('omni:solve-cryogenic-loading', {})).status, 'unavailable');
        assert.strictEqual(
          (await call('omni:calculate-steam-properties', { pressurePa: 1e6, temperatureK: 500 })).success,
          true
        );
        assert.strictEqual(
          (await call('omni:calculate-steam-properties', { pressureMPa: 1, temperatureK: 500 })).success,
          true
        );
        await assert.rejects(() => call('omni:calculate-steam-properties', { pressureMPa: 1 }), /temperatureK/);
        await assert.rejects(() => call('omni:calculate-steam-properties', { temperatureK: 500 }), /pressureMPa/);
        assert.strictEqual((await call('plant:get-asme-piping-catalog', { componentType: 'pipe' })).success, true);
        assert.strictEqual((await call('plant:generate-piping-3d-geometry', { componentType: 'pipe' })).success, true);
      } finally {
        channelRegistry.clear();
        for (const [k, v] of savedRegistry.entries()) channelRegistry.set(k, v);
      }
    }
  );

  await check(
    'Batch 1: small/medium plant file tail gaps (catalogs, thermodynamics, rotating, utilities, adapter, flowsheet, distillation)',
    async () => {
      const { ActivityModelsUNIFACNRTL } = require('../src/core/plant/activity_models_unifac_nrtl');
      const { Api520ReliefValve } = require('../src/core/plant/api520_relief_valve');
      const { ExperimentalPropertyDatabase } = require('../src/core/plant/dippr_database');
      const { DipprExpandedCatalog } = require('../src/core/plant/dippr_expanded_catalog');
      const { HeatExchangerTEMA } = require('../src/core/plant/heat_exchanger_tema');
      const { IAPWS_IF97 } = require('../src/core/plant/iapws_if97');
      const { LngCcpp33MwEngine } = require('../src/core/plant/lng/lng_ccpp_33mw_engine');
      const { LngPlantEngine } = require('../src/core/plant/lng/lng_plant_engine');
      const { PengRobinsonEOS } = require('../src/core/plant/peng_robinson_eos');
      const { PetroleumAssayCharacterizer } = require('../src/core/plant/petroleum_assay_characterizer');
      const { PipingNetwork3D } = require('../src/core/plant/piping_network_3d');
      const { PipingStressCaesarEngine } = require('../src/core/plant/piping_stress_caesar');
      const { resolveMaterial } = require('../src/core/plant/piping/asme_material_stress_catalog');
      const { DriverGasTurbine } = require('../src/core/plant/rotating/driver_gas_turbine');
      const { DriverSteamTurbine } = require('../src/core/plant/rotating/driver_steam_turbine');
      const { CorrelationPropertyComponent: Compound } = require('../src/core/plant/thermo_compounds');
      const { ThermodynamicsEngine } = require('../src/core/plant/thermodynamics');
      const { TransientWaterHammerSolver } = require('../src/core/plant/transient_water_hammer');
      const { SteamCondensateBalance } = require('../src/core/plant/utilities/steam_condensate_balance');
      const { VLEPhaseEnvelopeEngine } = require('../src/core/plant/vle_envelope');
      const { WegsteinRecycleSolver } = require('../src/core/plant/wegstein_recycle_solver');
      const { PlantEngineAdapter } = require('../src/core/plant/plant_engine_adapter');
      const { JobRequest } = require('../src/core/contracts/JobRequest');
      const { OmniError } = require('../src/core/contracts/OmniError');
      const { ProcessFlowsheetSolver, ProcessStream } = require('../src/core/plant/process_flowsheet_solver');
      const {
        NaphtaliSandholmColumnSolver,
        WaterHammerMOC,
        _internals: meshInt
      } = require('../src/core/plant/naphtali_sandholm_mesh');
      const {
        RigorousDistillationColumnSolver,
        _internals: rigInt
      } = require('../src/core/plant/rigorous_distillation_column');
      const {
        getExperimentalThermoProperties,
        getExperimentalPengRobinsonComponents
      } = require('./support/experimental_property_examples');

      // activity_models_unifac_nrtl remaining branches
      const actM = new ActivityModelsUNIFACNRTL();
      assert.ok(
        actM
          .evaluateWilson(
            [0.5, 0.5],
            [
              [undefined, undefined],
              [undefined, undefined]
            ]
          )
          .every((v) => v > 0)
      );
      assert.ok(
        actM
          .evaluateUNIQUAC([0.5, 0.5], 300, {
            du: [
              [undefined, undefined],
              [undefined, undefined]
            ]
          })
          .every((v) => v > 0)
      );
      assert.ok(actM.evaluateUNIFAC([0, 0], 300, { species: ['acetone', 'water'] }).every(Number.isFinite));

      // api520_relief_valve omega near 1.0
      const twoPh = Api520ReliefValve.sizeTwoPhaseOmega({
        massFlow: 5000,
        P1: 500,
        rho_0: 100,
        rho_9: 100 / (1 + 1 / 9)
      });
      assert.ok(twoPh.requiredArea_sq_mm > 0);

      // dippr_database RangeError guards
      const badDb = new ExperimentalPropertyDatabase([
        {
          id: 'bad',
          name: 'Bad',
          formula: 'X',
          family: 'Alkane',
          mw: 50,
          pvEq: [1000, 0, 0, 0, 0],
          pvTmin: 100,
          pvTmax: 500,
          rhoLEq: [1, 0, 100, 0.3],
          muEq: [1000, 0, 0, 0, 0],
          kLEq: [-5, 0, 0]
        }
      ]);
      const badDbRec = badDb.get('bad');
      assert.throws(() => badDbRec.getVaporPressure(300), RangeError);
      assert.throws(() => badDbRec.getLiquidDensity(300), RangeError);
      assert.throws(() => badDbRec.getLiquidDensity(50), RangeError);
      assert.throws(() => badDbRec.getLiquidViscosity(300), RangeError);
      assert.throws(() => badDbRec.getLiquidThermalConductivity(300), RangeError);
      assert.strictEqual(new ExperimentalPropertyDatabase().catalog.size, 0);

      // dippr_expanded_catalog resolveProperties methods, search, CAS, error paths
      const cat = new DipprExpandedCatalog();
      assert.strictEqual(cat.getSpecies(null), null);
      assert.ok(cat.getSpecies('74-82-8'));
      assert.ok(cat.getSpecies('carbon-dioxide'));
      assert.ok(cat.getSpecies('carbon dioxide'));
      assert.ok(cat.search('methane').length >= 1);
      assert.deepStrictEqual(cat.search(''), []);
      const resolvedMethane = cat.resolveProperties('methane');
      assert.ok(resolvedMethane.evalVaporPressure(110) > 0);
      assert.ok(resolvedMethane.evalLiquidDensity(110) > 0);
      assert.ok(resolvedMethane.evalIdealGasCp(300) > 0);
      assert.ok(resolvedMethane.evalIdealGasEnthalpy(400, 298.15) > 0);
      assert.ok(resolvedMethane.evalLiquidViscosity(110) > 0);
      assert.ok(resolvedMethane.evalHeatOfVaporization(110) > 0);
      cat._registerSpecies({ id: 'vc_large', Tc: 500, mw: 50, Vc: 200, dippr105_rackett: [2, 0.25, 500, 0.28] });
      assert.ok(cat.evalLiquidDensity('vc_large', 600) > 0);
      cat._registerSpecies({ id: 'no_omega_dens', Tc: 500, Pc: 4e6, mw: 50 });
      assert.ok(cat.evalLiquidDensity('no_omega_dens', 300) > 0);
      cat._registerSpecies({ id: 'empty_sp', mw: 50 });
      assert.throws(() => cat.evalVaporPressure('empty_sp', 300), /Insufficient/);
      assert.throws(() => cat.evalLiquidDensity('empty_sp', 300), /Insufficient/);
      assert.throws(() => cat.evalLiquidViscosity('empty_sp', 300), /Insufficient/);
      assert.throws(() => cat.evalVaporPressure('nonexistent_xyz', 300), /not found/);
      assert.throws(() => cat.evalLiquidDensity('nonexistent_xyz', 300), /not found/);
      assert.throws(() => cat.evalIdealGasCp('nonexistent_xyz', 300), /not found/);
      assert.throws(() => cat.evalIdealGasEnthalpy('nonexistent_xyz', 300), /not found/);
      assert.throws(() => cat.evalLiquidViscosity('nonexistent_xyz', 300), /not found/);
      assert.throws(() => cat.evalHeatOfVaporization('nonexistent_xyz', 300), /not found/);
      assert.throws(() => cat.evalVaporPressure('methane', -1), TypeError);
      assert.throws(() => cat.evalLiquidDensity('methane', -1), TypeError);
      assert.throws(() => cat.evalIdealGasCp('methane', -1), TypeError);
      assert.throws(() => cat.evalIdealGasEnthalpy('methane', -1, 300), TypeError);
      assert.throws(() => cat.evalLiquidViscosity('methane', -1), TypeError);
      assert.throws(() => cat.evalHeatOfVaporization('methane', -1), TypeError);
      cat._registerSpecies({ id: 'tiny_c', dippr107_cp0: [30, 10, 1e-300, 5, 100] });
      assert.ok(cat.evalIdealGasCp('tiny_c', 1e300) > 0);
      cat._registerSpecies({ id: 'dhvap5', Tc: 600, dippr106_dhvap: [5e4, 0.3, 0.1, 0.05, 0.02] });
      assert.ok(cat.evalHeatOfVaporization('dhvap5', 350) > 0);

      // heat_exchanger_tema & iapws_if97 Region 3 lo /= 2.0
      const hx = new HeatExchangerTEMA();
      assert.ok(
        hx.rateExchanger({ hotInletC: 120, hotOutletC: 80, coldInletC: 20, coldOutletC: 50, hotFlowKgS: 10 }).dutyKW > 0
      );
      assert.ok(IAPWS_IF97.region3Properties(20.5e6, 650).density_kg_m3 > 0);

      // lng engines fallback branches
      const lngCcpp = new LngCcpp33MwEngine();
      const lngPlant = new LngPlantEngine();
      assert.ok(
        lngPlant.calculateMassAndEnergyBalances({ compositionMolPercent: { CustomComponent: 100 }, flowKmoh: 100 })
      );
      assert.ok(lngCcpp.generateAllPidSheets().length >= 1);
      assert.ok(lngPlant.generateAllPidSheets().length >= 1);

      // peng_robinson_eos catch + petroleum_assay_characterizer + piping_network_3d + caesar + material alias + rotating
      assert.throws(() => PengRobinsonEOS.fromDippr([null]), /Species not found/);
      const origGetSpeciesPr = DipprExpandedCatalog.prototype.getSpecies;
      try {
        DipprExpandedCatalog.prototype.getSpecies = () => {
          throw new Error('forced-dippr-fail');
        };
        assert.throws(() => new PengRobinsonEOS([{ name: 'Methane' }], [[0]]), TypeError);
      } finally {
        DipprExpandedCatalog.prototype.getSpecies = origGetSpeciesPr;
      }
      assert.throws(
        () =>
          new PetroleumAssayCharacterizer({
            apiGravity: -131.5,
            distillationType: 'TBP',
            distillationData: [
              { percent: 0, tempC: 100 },
              { percent: 100, tempC: 300 }
            ],
            dataSource: 'test'
          }),
        TypeError
      );
      const assay = new PetroleumAssayCharacterizer({
        apiGravity: 35,
        distillationType: 'TBP',
        distillationData: [
          { percent: 0, tempC: 80 },
          { percent: 50, tempC: 200 },
          { percent: 100, tempC: 320 }
        ],
        dataSource: 'test'
      });
      assay.characterize();
      assert.ok(assay.pseudoComponents.length > 0);
      const net3d = new PipingNetwork3D();
      assert.strictEqual(net3d.computeASMEB313ElbowSIF(null).status, 'unavailable');
      assert.strictEqual(
        net3d.computeASMEB313ElbowSIF({ nominalSizeMm: -10, wallThicknessMm: 5, bendRadiusMm: 100 }).success,
        false
      );
      assert.throws(
        () =>
          PipingStressCaesarEngine.analyze({
            pipe: { outerDiameterMm: 100, wallThicknessMm: 5 },
            material: { youngsModulusGPa: 200, thermalExpansionPerK: 1e-5, scMPa: 130, shMPa: 130 },
            deltaTK: 50,
            nodes: [
              { id: 'N1', x: 0, y: 0, z: 0 },
              { id: 'N2', x: 1, y: 0, z: 0 }
            ],
            members: [{ id: 'M1', start: 'N1', end: 'N2' }]
          }),
        /singular/i
      );
      assert.ok(resolveMaterial('a105 n'));
      assert.throws(() => DriverGasTurbine.sizeHelperDriver(), /positive|required/i);
      assert.ok(
        DriverSteamTurbine.evaluateSteamTurbine({
          shaftPowerKW: 1000,
          inletPressureBarg: 40,
          inletTempC: 400,
          turbineType: 'CONDENSING'
        }).consumption.throttleSteamFlowKgH > 0
      );
      assert.ok(
        DriverSteamTurbine.evaluateSteamTurbine({
          shaftPowerKW: 1000,
          inletPressureBarg: 40,
          inletTempC: 400,
          turbineType: 'BACK_PRESSURE'
        }).consumption.throttleSteamFlowKgH > 0
      );

      // thermo_compounds RangeErrors, thermodynamics, transient_water_hammer, steam_condensate_balance, vle_envelope, wegstein
      const badComp = new Compound({
        id: 'badc',
        name: 'BadC',
        formula: 'X',
        mw: 10,
        Tc: 500,
        Pc: 1e6,
        omega: 0,
        Tb: 300,
        triplePointK: 100,
        pvEq: [1000, 0],
        vpAnchor: { hvapKJmol: 0, T: 300, P: 1e5 },
        cpCoeffs: [-10, 0, 0, 0, 0]
      });
      // pvEq is derived from vpAnchor (Clausius-Clapeyron), not taken from input:
      // hvap=0 anchor gives constant P = anchor pressure (finite positive, no throw).
      assert.ok(Math.abs(badComp.getVaporPressure(300) - 1e5) < 1e-6);
      // Above Tc (outside [triplePointK, Tc] documented range) the correlation fails closed.
      assert.throws(() => badComp.getVaporPressure(600), RangeError);
      assert.throws(() => badComp.getLatentHeatOfVaporization(250), RangeError);
      assert.throws(() => badComp.getIdealGasCp(300), RangeError);
      assert.ok(
        ThermodynamicsEngine.getPurePRParams('Methane', 300, getExperimentalThermoProperties(['Methane']).Methane).a > 0
      );

      const mocRun = TransientWaterHammerSolver.solveTransientMOC({
        pipeLength: 100,
        pipeDiameter: 0.2,
        pipeWallThickness: 0.01,
        darcyFrictionFactor: 0.02,
        reservoirHead: 10,
        steadyFlowRate: 0.5,
        valveClosureTime: 0.2,
        valveClosureLaw: 'linear',
        simulationDuration: 0.5,
        reaches: 5,
        fluidDensity: 1000,
        fluidBulkModulus: 2.1e9,
        pipeElasticModulus: 2e11,
        restraintFactor: 0.9
      });
      assert.ok(mocRun.totalStepsExecuted > 0 && mocRun.valveTelemetry.timeHistory.length > 0);

      const scb = SteamCondensateBalance.evaluateNetworkBalance({
        producers: [{ header: 'HP', flowKgH: 50000 }],
        consumers: [
          { header: 'HP', flowKgH: 10000 },
          { header: 'MP', flowKgH: 5000 }
        ]
      });
      assert.ok(scb.headers.HP.letdownOutKgH > 0);

      // Current signature: (composition, pBar, targetBeta, componentProperties, tMinC, tMaxC).
      // Pure methane at 100-130 C / 2 bar is vapor at both bracket ends, so beta=0.5
      // is unbracketed (no sign change) rather than converged.
      assert.strictEqual(
        VLEPhaseEnvelopeEngine._findSaturationTemp(
          { Methane: 1 },
          2,
          0.5,
          getExperimentalThermoProperties(['Methane']),
          100,
          130
        ).status,
        'unbracketed'
      );
      const weg = new WegsteinRecycleSolver({ absTol: 1e-4 });
      const wegIdentity = weg.solve([1, 2], (x) => x);
      assert.strictEqual(wegIdentity.converged, true);
      assert.strictEqual(wegIdentity.iterations, 0);

      // plant_engine_adapter remaining operations & guards
      const adapter = new PlantEngineAdapter();
      assert.strictEqual(
        (
          await adapter.execute(
            new JobRequest({
              domain: 'plant',
              operation: 'calculate_water_hammer',
              parameters: {
                fluidDensity: 1000,
                fluidBulkModulus: 2.1e9,
                pipeElasticModulus: 2e11,
                pipeDiameter: 0.2,
                pipeWallThickness: 0.01,
                restraintFactor: 0.9,
                steadyVelocity: 2.0,
                runMOC: true,
                pipeLength: 400,
                darcyFrictionFactor: 0.02,
                reservoirHead: 60,
                valveClosureTime: 0.3,
                valveClosureLaw: 'linear',
                simulationDuration: 1.0,
                reaches: 8
              }
            })
          )
        ).outputData.mocSolution.valveTelemetry.timeHistory.length > 0,
        true
      );
      assert.strictEqual(
        (
          await adapter.execute(
            new JobRequest({
              domain: 'plant',
              operation: 'generate_vle_envelope',
              parameters: {
                composition: { Methane: 0.5, Ethane: 0.5 },
                pMinBar: 1,
                pMaxBar: 5,
                points: 2,
                tMinC: -170,
                tMaxC: 20,
                componentProperties: getExperimentalThermoProperties(['Methane', 'Ethane'])
              }
            })
          )
        ).outputData.points.length,
        2
      );
      assert.ok(
        (
          await adapter.execute(
            new JobRequest({
              domain: 'plant',
              operation: 'calculate_steam_properties',
              parameters: { pressurePa: 1e6, temperatureK: 500 }
            })
          )
        ).outputData.density_kg_m3 > 0
      );
      // JobRequest is JSON-only: a function-valued evalFlowsheet can never reach the
      // adapter, so the callback recycle route is explicitly unavailable through it
      // (direct WegsteinRecycleSolver use above remains the callable path).
      await assert.rejects(
        async () =>
          adapter.execute(
            new JobRequest({
              domain: 'plant',
              operation: 'solve_recycle_loop',
              parameters: { x0: [1], evalFlowsheet: (x) => [0.5 * x[0] + 1] }
            })
          ),
        /JSON-compatible/
      );
      await assert.rejects(
        () =>
          adapter.execute(
            new JobRequest({ domain: 'plant', operation: 'solve_recycle_loop', parameters: { x0: [1] } })
          ),
        /evalFlowsheet/
      );
      assert.ok(
        (
          await adapter.execute(
            new JobRequest({
              domain: 'plant',
              operation: 'characterize_petroleum_assay',
              parameters: {
                apiGravity: 35,
                distillationType: 'TBP',
                distillationData: [
                  { percent: 0, tempC: 80 },
                  { percent: 50, tempC: 200 },
                  { percent: 100, tempC: 320 }
                ],
                dataSource: 'test'
              }
            })
          )
        ).outputData.pseudoComponents.length > 0
      );
      const prComps = getExperimentalPengRobinsonComponents(['Methane', 'Ethane']);
      for (const badFlash of [
        { components: [], k_ij: [], feedComposition: [], temperatureK: 200, pressurePa: 1e6, maxIter: 10, tol: 1e-6 },
        {
          components: [{ name: 'A' }],
          k_ij: [[0]],
          feedComposition: [1],
          temperatureK: 200,
          pressurePa: 1e6,
          maxIter: 10,
          tol: 1e-6
        },
        {
          components: [{ name: 'A', provenance: { source: 'x', license: 'y' } }],
          k_ij: [[0]],
          feedComposition: [1],
          temperatureK: 200,
          pressurePa: 1e6,
          maxIter: 10,
          tol: 1e-6
        },
        {
          components: prComps,
          k_ij: [[0]],
          feedComposition: [0.5, 0.5],
          temperatureK: 200,
          pressurePa: 1e6,
          maxIter: 10,
          tol: 1e-6
        },
        {
          components: prComps,
          k_ij: [
            [0, 0],
            [0, 0]
          ],
          feedComposition: [0.5, 0.8],
          temperatureK: 200,
          pressurePa: 1e6,
          maxIter: 10,
          tol: 1e-6
        }
      ]) {
        await assert.rejects(
          () =>
            adapter.validate(new JobRequest({ domain: 'plant', operation: 'solve_vle_flash', parameters: badFlash })),
          OmniError
        );
      }
      await assert.rejects(
        () =>
          adapter.validate(
            new JobRequest({ domain: 'plant', operation: 'solve_recycle_loop', parameters: { x0: 'bad' } })
          ),
        OmniError
      );
      await assert.rejects(
        () =>
          adapter.validate(
            new JobRequest({ domain: 'plant', operation: 'calculate_pinch_targets', parameters: { streams: 'bad' } })
          ),
        OmniError
      );
      await assert.rejects(
        () =>
          adapter.validate(
            new JobRequest({ domain: 'plant', operation: 'characterize_petroleum_assay', parameters: {} })
          ),
        OmniError
      );

      // process_flowsheet_solver remaining aliases, validation & balance branches
      assert.throws(() => new ProcessStream(''), TypeError);
      assert.throws(
        () =>
          new ProcessStream('S', {
            temperatureC: 'bad',
            pressureKPa: -1,
            molarFlowKmolH: -1,
            composition: null,
            enthalpyKjKmol: NaN
          }),
        Error
      );
      assert.throws(
        () =>
          new ProcessStream('S', { temperatureC: 25, pressureKPa: 100, molarFlowKmolH: 1, composition: { A: 0.5 } }),
        Error
      );
      const stObj = new ProcessStream('ST_OBJ', {
        T_C: 25,
        P_kPa: 100,
        molarFlowKmolHr: 10,
        composition: { Methane: 1 },
        vaporFraction: 1
      });
      assert.strictEqual(stObj.molarFlowKmolHr, 10);
      stObj.molarFlowKmolHr = 12;
      assert.strictEqual(stObj.clone().molarFlowKmolH, 12);
      assert.strictEqual(ProcessFlowsheetSolver.solveCryogenicLoadingCycle().status, 'unavailable');

      const fsAliases = new ProcessFlowsheetSolver();
      assert.throws(() => fsAliases.addStream({}), TypeError);
      fsAliases.addStream(
        new ProcessStream('IN1', {
          temperatureC: 40,
          pressureKPa: 2000,
          molarFlowKmolH: 20,
          composition: { Methane: 0.5, Ethane: 0.5 },
          vaporFraction: 0.5
        })
      );
      fsAliases.addStream(
        new ProcessStream('DUPE_CHECK', {
          temperatureC: 40,
          pressureKPa: 2000,
          molarFlowKmolH: 0,
          composition: { Methane: 0.5, Ethane: 0.5 },
          vaporFraction: 1
        })
      );
      assert.throws(
        () =>
          fsAliases.addStream(
            new ProcessStream('DUPE_CHECK', {
              temperatureC: 40,
              pressureKPa: 2000,
              molarFlowKmolH: 0,
              composition: { Methane: 1 },
              vaporFraction: 1
            })
          ),
        /Duplicate/
      );
      fsAliases.addStream(
        new ProcessStream('L1', {
          temperatureC: 40,
          pressureKPa: 2000,
          molarFlowKmolH: 0,
          composition: { Methane: 0.5, Ethane: 0.5 },
          vaporFraction: 0
        })
      );
      fsAliases.addStream(
        new ProcessStream('H_OUT', {
          temperatureC: 40,
          pressureKPa: 2000,
          molarFlowKmolH: 0,
          composition: { Methane: 0.5, Ethane: 0.5 },
          vaporFraction: 0
        })
      );
      fsAliases.addStream(
        new ProcessStream('C_OUT', {
          temperatureC: 40,
          pressureKPa: 2000,
          molarFlowKmolH: 0,
          composition: { Methane: 0.5, Ethane: 0.5 },
          vaporFraction: 0
        })
      );
      fsAliases.addStream(
        new ProcessStream('P_OUT', {
          temperatureC: 40,
          pressureKPa: 2500,
          molarFlowKmolH: 0,
          composition: { Methane: 0.5, Ethane: 0.5 },
          vaporFraction: 0
        })
      );
      fsAliases.addFlashSeparator('FS1', 'IN1', 'DUPE_CHECK', 'L1', {
        temperatureC: -50,
        pressureKPa: 2000,
        flashModel: 'peng-robinson'
      });
      fsAliases.addHeater('HT1', 'L1', 'H_OUT', { outletTemperatureC: 0 });
      fsAliases.addCooler('CL1', 'H_OUT', 'C_OUT', { outletTemperatureC: -20 });
      fsAliases.addPump('PM1', 'C_OUT', 'P_OUT', { dischargePressureKPa: 2500 });
      const solAl = fsAliases.solveWithWegstein(5, 1e-4);
      assert.strictEqual(solAl.success, true);
      assert.ok(solAl.balances.energyBalance.totalDutyRemovedKJperH >= 0);

      // naphtali_sandholm_mesh & rigorous_distillation_column remaining branches
      assert.strictEqual(WaterHammerMOC.solve().status, 'unavailable');
      assert.strictEqual(WaterHammerMOC.simulateMOC().status, 'unavailable');
      assert.ok(
        WaterHammerMOC.computeWaveSpeed({
          fluidBulkModulusPa: 2.1e9,
          fluidDensityKgM3: 1000,
          pipeModulusPa: 2e11,
          pipeDiameterM: 0.2,
          wallThicknessM: 0.01
        }) > 1000
      );
      assert.ok(WaterHammerMOC.computeJoukowskySurge(1000, 1200, 2).pressureSurgePa > 0);
      assert.ok(
        NaphtaliSandholmColumnSolver.solve({
          stageCount: 6,
          feedStage: 3,
          components: ['Benzene', 'Toluene'],
          feedComposition: [0.5, 0.5],
          refluxRatio: 2,
          distillateRate: 0.5,
          pressurePa: 101325,
          kValueModel: 'wilson'
        }).success
      );
      assert.ok(meshInt.idealGasEnthalpy({ cpCoeffs: [10, 1, 0, 0, 0], cpForm: 'shomate' }, 350) !== 0);
      assert.throws(
        () =>
          meshInt.solveMesh({
            ...meshInt.buildProblem({
              stageCount: 5,
              feedStage: 3,
              components: ['Benzene', 'Toluene'],
              feedComposition: [0.5, 0.5],
              refluxRatio: 2,
              distillateRate: 0.5,
              pressurePa: 101325
            }),
            maxIterations: 50,
            tolerance: 1e-18
          }),
        /did not converge/
      );
      assert.ok(
        RigorousDistillationColumnSolver.solve({
          stageCount: 5,
          feedStage: 5,
          components: ['Benzene', 'Toluene'],
          feedComposition: [0.5, 0.5],
          refluxRatio: 2,
          distillateRate: 0.5,
          pressurePa: 101325,
          feedVaporFraction: 0.1
        }).success
      );
      assert.strictEqual(
        RigorousDistillationColumnSolver.solve({
          stageCount: 5,
          feedStage: 3,
          components: ['Benzene', 'Toluene'],
          feedComposition: [0.5, 0.8],
          refluxRatio: 2,
          distillateRate: 0.5,
          pressurePa: 101325
        }).status,
        'invalid-input'
      );
      const probRigB1 = rigInt.buildProblem({
        stageCount: 5,
        feedStage: 3,
        components: ['Benzene', 'Toluene'],
        feedComposition: [0.5, 0.5],
        refluxRatio: 2,
        distillateRate: 0.5,
        pressurePa: 101325
      });
      assert.ok(rigInt.bubbleTemperature(probRigB1, [0.5, 0.5], 101325) > 300);
    }
  );

  console.log(`\nCoverage100 PID/Plant Suite: ${passed}/${total} passed (${failed} failed)`);
  return { total, passed, failed };
}

if (require.main === module) {
  runCoverage100PidPlantTests()
    .then((stats) => {
      if (stats.failed > 0) process.exitCode = 1;
    })
    .catch((err) => {
      console.error('Fatal test runner failure:', err);
      process.exitCode = 1;
    });
}

module.exports = { runCoverage100PidPlantTests };
