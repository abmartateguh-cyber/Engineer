'use strict';

/**
 * Comprehensive Verification Test Suite for the 33.0 MWe LNG Regasification
 * & Combined Cycle Power Plant (CCPP) Engineering Engine & FEED Package.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  LngCcpp33MwEngine,
  LngCcpp33MwFeedCompiler,
  PlantEngineeringMasterApi
} = require('../src/core/plant/plant_engineering_master_api');
const { PIDEngine } = require('../src/core/plant/pid_engine');
const { DriverSteamTurbine } = require('../src/core/plant/rotating/driver_steam_turbine');
const { assertWellFormedRawSvg } = require('../scripts/generate_complete_lng_feed_outputs');

describe('33.0 MWe LNG Regasification & Combined Cycle Power Plant (CCPP) FEED Suite', () => {
  const engine = new LngCcpp33MwEngine();
  const compiler = new LngCcpp33MwFeedCompiler(engine);

  it('exposes LngCcpp33MwEngine and LngCcpp33MwFeedCompiler on PlantEngineeringMasterApi', () => {
    assert.equal(PlantEngineeringMasterApi.unitOps.lngCcpp33MwEngine, LngCcpp33MwEngine);
    assert.equal(PlantEngineeringMasterApi.unitOps.lngCcpp33MwFeedCompiler, LngCcpp33MwFeedCompiler);
    assert.equal(PlantEngineeringMasterApi.deliverables.LngCcpp33MwEngine, LngCcpp33MwEngine);
    assert.equal(PlantEngineeringMasterApi.deliverables.LngCcpp33MwFeedCompiler, LngCcpp33MwFeedCompiler);
  });

  it('verifies 33.0 MWe CCPP design basis, GTG/STG split, and LNG regasification parameters', () => {
    const basis = engine.designBasis;
    assert.equal(basis.project.grossElectricalOutputMWe, 33.0);
    assert.equal(basis.project.gasTurbineGrossOutputMWe, 24.2);
    assert.equal(basis.project.steamTurbineGrossOutputMWe, 8.8);
    assert.equal(
      Number((basis.project.gasTurbineGrossOutputMWe + basis.project.steamTurbineGrossOutputMWe).toFixed(2)),
      33.0
    );
    assert.equal(basis.project.auxiliaryParasiticLoadMWe, 1.35);
    assert.equal(basis.project.netExportElectricalOutputMWe, 31.65);
    assert.equal(basis.project.lngSendoutMassFlowKgH, 5220.0);
    assert.equal(basis.lngFeedAndStorage.storageTemperatureC, -162.0);
    assert.equal(basis.ccppPowerBlock.hrsg.hpSteamPressureBarg, 45.0);
    assert.equal(basis.ccppPowerBlock.hrsg.hpSteamTemperatureC, 400.0);
  });

  it('verifies chemical, catalyst, adsorbent, and water treatment catalog completeness', () => {
    const groups = engine.chemicalCatalog.plantChemicalsAndCatalysts;
    assert.ok(Array.isArray(groups.odorantsAndFuelChemicals));
    assert.ok(Array.isArray(groups.catalystsAndEmissions));
    assert.ok(Array.isArray(groups.adsorbents));
    assert.ok(Array.isArray(groups.boilerAndSteamChemicals));
    assert.ok(Array.isArray(groups.coolingAndUtilityChemicals));

    const schedule = compiler.generateChemicalSchedule();
    assert.equal(schedule.length, 13);

    const tht = schedule.find((c) => c.id === 'CHEM-OD-01');
    assert.ok(tht);
    assert.equal(tht.formula, 'C4H8S');
    assert.equal(tht.continuousFlowKgH, 0.108);

    const scrCat = schedule.find((c) => c.id === 'CAT-SCR-01');
    assert.ok(scrCat);
    assert.equal(scrCat.initialChargeTonnes, 8.5);

    const deha = schedule.find((c) => c.id === 'CHEM-BFW-01');
    assert.ok(deha);
    assert.equal(deha.equipmentTag, 'DA-5001');
  });

  it('conserves mass and energy across LNG regasification, GTG/HRSG flue gas, and Steam/BFW cycles', () => {
    const b = engine.calculateMassAndEnergyBalances();
    assert.equal(b.success, true);
    assert.equal(b.plantCapacity.grossElectricalOutputMWe, 33.0);
    assert.equal(b.plantCapacity.gtgGrossOutputMWe, 24.2);
    assert.equal(b.plantCapacity.stgGrossOutputMWe, 8.8);
    assert.equal(b.plantCapacity.netExportElectricalOutputMWe, 31.65);
    assert.ok(b.plantCapacity.grossEfficiencyLhvPct > 45.0 && b.plantCapacity.grossEfficiencyLhvPct < 48.0);
    assert.ok(b.plantCapacity.netEfficiencyLhvPct > 43.0 && b.plantCapacity.netEfficiencyLhvPct < 46.5);

    assert.equal(b.massBalance.isConserved, true);
    assert.ok(b.massBalance.relativeError < 1e-12);
    assert.ok(b.massBalance.fuelGasRelativeError < 1e-12);
    assert.ok(b.massBalance.flueGasRelativeError < 1e-12);
    assert.ok(b.massBalance.steamCycleRelativeError < 1e-12);
    assert.equal(b.streams.length, 20);

    // Check purity, fuel superheat, API 612 moisture, and seawater delta-T limits
    const checks = b.purityAndComplianceChecks;
    assert.ok(checks.co2InLngPpmv < 50.0);
    assert.ok(checks.h2sInLngPpmv < 4.0);
    assert.ok(checks.waterInLngPpmv < 0.1);
    assert.ok(checks.mercuryInLngUgNm3 < 0.01);
    assert.ok(checks.fuelSuperheatMarginC >= checks.minRequiredSuperheatMarginC);
    assert.ok(checks.stgExhaustMoisturePct <= checks.api612MaxMoistureLimitPct);
    // FIP-37 #4: margin is now computed from the driver's unrounded exhaust
    // moisture (measured 11.994689317774753% at published 1dp = 12.0%), so the
    // disclosed margin is the true nonzero 0.0053pp (4dp), not 0.0-at-1dp.
    assert.ok(Number.isFinite(checks.stgExhaustMoistureUnroundedPct));
    assert.strictEqual(
      checks.api612MoistureMarginPct,
      Number((checks.api612MaxMoistureLimitPct - checks.stgExhaustMoistureUnroundedPct).toFixed(4))
    );
    assert.ok(Math.abs(checks.api612MoistureMarginPct - 0.0053) < 1e-9);
    assert.ok(checks.api612MoistureMarginPct > 0);
    assert.match(checks.api612MoistureMarginBasis, /[Uu]nrounded/);
    assert.match(checks.api612MoistureMarginBasis, /1dp/);
    assert.ok(checks.seawaterOutfallDeltaTC <= checks.maxPermissibleSeawaterDeltaTC);
  });

  it('FIP-37 #4: DriverSteamTurbine exposes unrounded exhaust moisture alongside the 1dp published value', () => {
    const st = DriverSteamTurbine.evaluateSteamTurbine({
      inletPressureBarg: 45,
      inletTempC: 400,
      exhaustPressureBara: 0.08,
      shaftPowerKW: 8800,
      internalEfficiency: 0.825,
      mechanicalEfficiency: 0.975,
      turbineType: 'CONDENSING'
    });
    const unrounded = st.exhaustQuality.moisturePercentageUnrounded;
    assert.equal(typeof unrounded, 'number');
    assert.ok(Number.isFinite(unrounded));
    assert.strictEqual(st.exhaustQuality.moisturePercentage, Math.round(unrounded * 10) / 10);
  });

  it('FIP-13: mass/energy closure is a real inequality - a perturbed out-stream must break conservation', () => {
    const { computeMassAndEnergyClosure } = require('../src/core/plant/lng/lng_ccpp_33mw_engine.js');
    const baseline = engine.calculateMassAndEnergyBalances();
    const sides = Object.entries(baseline.massBalance.closureDetail).map(([key, side]) => ({
      key,
      inKgH: { ...side.inputs },
      outKgH: { ...side.outputs },
      basis: side.basis
    }));
    const unperturbed = computeMassAndEnergyClosure({ sides, closureTolerance: 1e-6 });
    assert.equal(unperturbed.isConserved, true, 're-running the computed ledger unperturbed must stay conserved');

    // Negative probe: inflating one independently derived out-stream by 2% must trip the
    // |in - out| / in <= tolerance inequality (isConserved is falsifiable, not a tautology).
    const perturbed = sides.map((side) => (side.key === 'flueGasSide'
      ? { ...side, outKgH: { ...side.outKgH, o2UnreactedExcess: Number((side.outKgH.o2UnreactedExcess * 1.02).toFixed(6)) } }
      : side));
    const probe = computeMassAndEnergyClosure({ sides: perturbed, closureTolerance: 1e-6 });
    assert.equal(probe.isConserved, false, '2% out-stream perturbation must break conservation');

    // Engine-level falsifiability (not just the pure helper): the fuel-side out figure
    // is scaled by GTG output while the in figure is the metered sendout, so overriding
    // sendout alone (power unchanged) must leave a genuine fuel-side residual.
    const lngOnly = new LngCcpp33MwEngine();
    const lngOnlyResult = lngOnly.upgradeEngine({ lngSendoutMassFlowKgH: 6600 });
    assert.ok(lngOnlyResult.balances.massBalance.fuelGasRelativeError > 0.1, 'sendout-only override must imbalance the fuel side');
    assert.equal(lngOnlyResult.balances.massBalance.isConserved, false);

    // Steam side: declared HP generation (baseline x STG scale) vs DriverSteamTurbine
    // throttle consumption. Raising HP steam pressure changes the driver ASR/throttle
    // flow but not the declared generation, so the steam residual must appear.
    const hpOnly = new LngCcpp33MwEngine();
    const hpOnlyResult = hpOnly.upgradeEngine({ hpSteamPressureBarg: 62.0 });
    assert.ok(hpOnlyResult.balances.massBalance.steamCycleRelativeError > 1e-3, 'HP pressure override must imbalance the steam side');
    assert.equal(hpOnlyResult.balances.massBalance.isConserved, false);
    // No leg is reported unavailable at baseline: every side carries real in/out terms.
    assert.deepEqual(baseline.massBalance.unavailableSides, []);
  });

  it('FIP-14: condenser duty and GTG dispatch derivation stay aligned with the evaluated design basis', () => {
    const balances = engine.calculateMassAndEnergyBalances();
    const basis = engine.designBasis.ccppPowerBlock.steamTurbine;
    const condenserDuty = balances.powerBlockPerformance.steamTurbine.condenser.condenserHeatDutyMWth;
    assert.equal(basis.surfaceCondenserHeatDutyMWth, condenserDuty);
    const condenser = engine._buildUnit500Config().areas.flatMap((area) => area.equipment).find((item) => item.tag === 'E-5001');
    assert.match(condenser.size, new RegExp(`^${condenserDuty} MWth`));

    // One condenser duty everywhere at baseline: model = design basis = catalog = datasheet.
    const pkg = compiler.compileFeedPackage();
    const catalogDuty = pkg.equipmentList.items.find((item) => item.tag === 'E-5001').category.match(/([\d.]+) MWth/)[1];
    const datasheetDuty = pkg.equipmentDatasheets.datasheets.find((item) => item.tag === 'E-5001').keySpec.match(/^([\d.]+) MWth/)[1];
    assert.equal(Number(catalogDuty), condenserDuty);
    assert.equal(Number(datasheetDuty), condenserDuty);
    // ST figures single-sourced from the driver evaluation (ASR implies eta_int 82.5%).
    assert.equal(balances.powerBlockPerformance.steamTurbine.thermodynamics.actualSteamRateKgKWh, basis.actualSteamRateKgKWh);
    assert.equal(balances.powerBlockPerformance.steamTurbine.consumption.throttleSteamFlowKgH, basis.throttleSteamFlowKgH);

    const gt = balances.powerBlockPerformance.gasTurbine;
    assert.equal(gt.siteGrossOutputDerivedMWe, Number((gt.siteAvailableCapabilityMWe * gt.siteDispatchFactor).toFixed(2)));
    assert.equal(gt.siteGrossOutputDerivedMWe, engine.designBasis.project.gasTurbineGrossOutputMWe);
    assert.match(engine.designBasis.ccppPowerBlock.gasTurbine.siteDispatchFactorSource, /24\.20236 MWe rounded/);
    // Standalone ISO capability (30.52 MWe / 5725 kg/h / 316.08 t/h exhaust) is labelled
    // capability, distinct from the dispatch-point design figures (24.2 / 5220.108 / 262080).
    assert.equal(gt.powerAndEfficiency.siteAvailablePowerMW, 30.52);
    assert.equal(gt.powerAndEfficiency.fuelConsumptionKgH, 5725);
    assert.equal(Number((gt.exhaustEnergy.exhaustMassFlowKgS * 3.6).toFixed(2)), 316.08);
    assert.equal(engine.designBasis.ccppPowerBlock.gasTurbine.fuelMassFlowKgH, 5220.108);
    assert.equal(engine.designBasis.ccppPowerBlock.gasTurbine.exhaustMassFlowKgH, 262080.108);
    assert.match(gt.siteGrossDerivationNote, /single application site/);

    // Upgraded STG output: catalog/datasheet duties must follow the new model duty,
    // not stay at the static baseline string.
    const upgradedEngine = new LngCcpp33MwEngine();
    const upgraded = upgradedEngine.upgradeEngine({ steamTurbineGrossOutputMWe: 11.0 });
    const upgradedDuty = upgraded.balances.powerBlockPerformance.steamTurbine.condenser.condenserHeatDutyMWth;
    assert.notEqual(upgradedDuty, condenserDuty);
    const upgradedDatasheetDuty = new LngCcpp33MwFeedCompiler(upgradedEngine).generateEquipmentDatasheets().find((item) => item.tag === 'E-5001').keySpec.match(/^([\d.]+) MWth/)[1];
    assert.equal(Number(upgradedDatasheetDuty), upgradedDuty);
  });

  it('FIP-15: every PSV accumulation is within its protected line design pressure', () => {
    const pkg = compiler.compileFeedPackage();
    // Baseline is now coordinated: no provisional holds. (The hold machinery in the
    // compiler remains as a live safety net - an override that pushes accumulated
    // pressure above the class rating makes the hold reappear.)
    assert.deepEqual(pkg.safetyAndRelief.protectionPressureHolds, []);
    assert.equal(compiler.toMarkdown(pkg).includes('Provisional Engineering Holds'), false);

    const lineByNumber = new Map(pkg.pipingLineList.lines.map((line) => [line.lineNumber, line]));
    const lineByPsvTag = new Map(pkg.valveSchedule.valves.filter((v) => v.type === 'psv').map((v) => [v.tag, lineByNumber.get(v.lineNumber)]));
    assert.equal(pkg.safetyAndRelief.psvs.length, 5);
    // Negative-probe reasoning: this assertion is falsifiable because line design is
    // capped by the piping-class rating in the compiler. If a PSV set were raised by
    // even 0.1 barg on L-2008 (40.5 x 1.10 = 44.55 > 44.44 = line design), both this
    // loop and the compiler hold would fire. The arithmetic probe at the end pins that.
    // Accumulation uses each valve's own code case (10% API 520 process / 21% fire /
    // 3% ASME Section I steam drum). For the 10% valves this is exactly set x 1.10;
    // applying x 1.10 to the Section I drum valve PSV-4001 would misstate its 3%
    // accumulation basis, so the per-valve percentage is the correct general form.
    for (const psv of pkg.safetyAndRelief.psvs) {
      const line = lineByPsvTag.get(psv.tag);
      assert.ok(line, `${psv.tag} protected line present`);
      const accumulated = Number((psv.setPressureBarg * (1 + psv.overpressurePercent / 100)).toFixed(2));
      assert.ok(accumulated <= line.designPressureBarg + 1e-9, `${psv.tag}: accumulated ${accumulated} barg exceeds ${line.lineNumber} design ${line.designPressureBarg} barg`);
      if (psv.overpressurePercent === 10) {
        assert.ok(Number((psv.setPressureBarg * 1.10).toFixed(2)) <= line.designPressureBarg + 1e-9, `${psv.tag}: set x 1.10 within line design`);
      }
    }

    // Pin the two formerly-conflicting segments: sets retained (they sit within the
    // Class 300FG 45.0 barg rating and the protected equipment designs), line design
    // now governed by the PSV accumulation capped at the class rating.
    const psvByTag = new Map(pkg.safetyAndRelief.psvs.map((psv) => [psv.tag, psv]));
    for (const [tag, lineNumber, setPressure, accumulated, lineDesign] of [
      ['PSV-2001', 'L-2008-06-CS-300-IH', 40.4, 44.44, 44.44],
      ['PSV-3001', 'L-3007-06-SS-300-H', 40.9, 44.99, 44.99]
    ]) {
      const psv = psvByTag.get(tag);
      const line = lineByNumber.get(lineNumber);
      assert.equal(psv.setPressureBarg, setPressure);
      assert.equal(psv.overpressurePercent, 10);
      assert.equal(Number((psv.setPressureBarg * 1.10).toFixed(2)), accumulated);
      assert.equal(line.designPressureBarg, lineDesign);
      assert.equal(line.pipingClass, '300FG');
      assert.ok(lineDesign <= 45.0, 'within Class 300FG rating');
    }
    // Arithmetic negative probe: a +0.1 barg set increase on either segment would
    // breach its line design (and trip the compiler hold) - the check can fail.
    assert.ok(Number(((40.4 + 0.1) * 1.10).toFixed(2)) > 44.44);
    assert.ok(Number(((40.9 + 0.1) * 1.10).toFixed(2)) > 44.99);
  });

  it('FIP-17: seawaterDeltaTC override alias is honored and unknown override keys are reported in diagnostics', () => {
    const localEngine = new LngCcpp33MwEngine();
    const upgraded = localEngine.upgradeEngine({ seawaterDeltaTC: 7.0 });
    assert.equal(upgraded.success, true);
    assert.deepStrictEqual(upgraded.overrideDiagnostics.unknownOverrideKeys, []);
    assert.equal(localEngine.calculateMassAndEnergyBalances().purityAndComplianceChecks.seawaterOutfallDeltaTC, 7.0);

    const aliasEngine = new LngCcpp33MwEngine();
    const aliasResult = aliasEngine.upgradeEngine({ seawaterCoolingDeltaTC: 6.5, totallyUnknownKnob: 123 });
    // Unknown keys are rejected: result flags failure, the key is listed with an error
    // string and does not persist in appliedOverrides, while known keys still apply.
    assert.equal(aliasResult.success, false);
    assert.equal(aliasEngine.calculateMassAndEnergyBalances().purityAndComplianceChecks.seawaterOutfallDeltaTC, 6.5);
    assert.ok(aliasResult.overrideDiagnostics.unknownOverrideKeys.includes('totallyUnknownKnob'));
    assert.ok(aliasResult.overrideDiagnostics.errors.some((e) => e.includes('totallyUnknownKnob')));
    assert.equal('totallyUnknownKnob' in aliasResult.appliedOverrides, false);
    assert.deepEqual(aliasResult.overrideDiagnostics.rejectedOverrideKeys, ['totallyUnknownKnob']);
  });

  it('FIP-30 pins: V-1002 BOG accounting, NOx/CO vendor-guarantee provenance, ORV single-source duty, zero-blowdown guard', () => {
    const balances = engine.calculateMassAndEnergyBalances();
    // NOx/CO are labelled vendor-guarantee inputs, not computed stack concentrations.
    const hrsg = balances.powerBlockPerformance.hrsg;
    assert.equal(hrsg.noxStackPpmvdVendorGuarantee, 8.2);
    assert.match(hrsg.noxStackPpmvdProvenance, /vendor-guarantee-input/);
    assert.equal(hrsg.coStackPpmvdVendorGuarantee, 6.5);
    assert.match(hrsg.coStackPpmvdProvenance, /vendor-guarantee-input/);
    // ORV duty single-sourced: regas duty == ORV sizing duty == 1.24 MWth at baseline.
    const lng = balances.lngAndRegasification;
    assert.equal(lng.orvThermalDutyMWth, 1.24);
    assert.equal(lng.orvSizing.thermalDutyMW, lng.orvThermalDutyMWth);
    assert.equal(lng.orvSizing.sendOutCapacityTonnesPerH, lng.lngSendoutTonnesH);
    // V-1002: the 468.75 kg/h BOG recondensate returns explicitly to storage on
    // stream 112 (L-1012), balancing V-1002 inlets 109 (5220) + 106 (468.75)
    // against sendout 111 (5220) + return 112 (468.75).
    const unit100 = engine._buildUnit100Config();
    const returnLine = unit100.lines.find((l) => l.lineNumber === 'L-1012-04-SS-150-C');
    assert.ok(returnLine);
    assert.equal(returnLine.streamNumber, 'SN-112');
    assert.equal(returnLine.massFlowTph, Number((engine.designBasis.lngFeedAndStorage.bogNormalFlowKgH / 1000).toFixed(2)));
    assert.equal(unit100.lines.find((l) => l.lineNumber === 'L-1011-06-SS-150-C').massFlowTph, 5.22);
    // ?? guard: a legitimate 0% continuous blowdown must not be replaced by the 2% default.
    const zeroBlowdownEngine = new LngCcpp33MwEngine();
    zeroBlowdownEngine.designBasis.ccppPowerBlock.hrsg.continuousBlowdownPct = 0;
    const zeroBlowdown = zeroBlowdownEngine.calculateMassAndEnergyBalances();
    assert.equal(zeroBlowdown.massBalance.closureDetail.steamSide.inputs.hrsgContinuousBlowdownLoss, 0);
    assert.equal(zeroBlowdown.massBalance.isConserved, true);
  });

  it('FIP-30 GSU: compiler rating/uk single-sourced from the design basis (45 MVA ONAN, uk 10%) across SC study and SLD', () => {
    const pkg = compiler.compileFeedPackage();
    const basisElec = engine.designBasis.utilitiesAndElectrical;
    assert.equal(basisElec.mainStepUpTransformerMVA, 45);
    assert.equal(basisElec.mainStepUpTransformerUkPct, 10);
    const gsu = pkg.electricalAndLayout.gsuTransformer;
    // Specified rating wins over the generic auto-size (next standard size:
    // 50 MVA ONAN / 66.5 ONAF / Z=12.5%), which is retained only as audit fields.
    assert.equal(gsu.ratedCapacityOnanMVA, basisElec.mainStepUpTransformerMVA);
    assert.equal(gsu.impedanceZPercent, basisElec.mainStepUpTransformerUkPct);
    assert.equal(gsu.ratedCapacityOnafMVA, 59.9); // sizer rule: 1.33 x ONAN
    assert.equal(gsu.autoSizedCapacityOnanMVA, 50);
    assert.equal(gsu.autoSizedCapacityOnafMVA, 66.5);
    assert.equal(gsu.autoSizedImpedanceZPercent, 12.5);
    assert.match(gsu.selectionBasis, /specified-design-basis/);
    // IEC 60909 study branch is built from the same specified rating.
    const branch = pkg.electricalAndLayout.shortCircuitIec60909.bus11kV.connectedBranches
      .find((b) => b.description.startsWith('Transformer'));
    assert.equal(branch.description, `Transformer (${basisElec.mainStepUpTransformerMVA} MVA, uk=${basisElec.mainStepUpTransformerUkPct}%)`);
    // SLD transformer tag/rating derive from the same single source.
    assert.ok(pkg.electricalAndLayout.sldSvg.includes(`TR-MAIN-${basisElec.mainStepUpTransformerMVA}`));
    assert.ok(pkg.electricalAndLayout.sldSvg.includes(`${basisElec.mainStepUpTransformerMVA} MVA`));
    assert.ok(pkg.electricalAndLayout.sldSvg.includes(`(${basisElec.mainStepUpTransformerUkPct}%)`));
    // Dossier MD states the same specified rating, not a hard-coded 45.
    assert.ok(compiler.toMarkdown(pkg).includes(`Via ${basisElec.mainStepUpTransformerMVA} MVA (uk ${basisElec.mainStepUpTransformerUkPct}%)`));
    // Falsifiability: changing the basis rating must move the compiler output.
    const altEngine = new LngCcpp33MwEngine();
    altEngine.designBasis.utilitiesAndElectrical.mainStepUpTransformerMVA = 50;
    altEngine.designBasis.utilitiesAndElectrical.mainStepUpTransformerUkPct = 12.5;
    const altGsu = new LngCcpp33MwFeedCompiler(altEngine).generateElectricalStudy().gsuTransformer;
    assert.equal(altGsu.ratedCapacityOnanMVA, 50);
    assert.equal(altGsu.impedanceZPercent, 12.5);
  });

  it('FIP-30 streams: P&ID SN- and H&MB HMB- namespaces are disjoint (bare numbers collide by design)', () => {
    const pkg = compiler.compileFeedPackage();
    const balances = pkg.balances;
    const hmbIds = balances.streams.map((s) => s.streamId);
    assert.equal(hmbIds.length, 20);
    assert.equal(new Set(hmbIds).size, 20);
    for (const id of hmbIds) assert.match(id, /^HMB-\d+$/);
    // Numeric streamNo is retained for the browser scaling script.
    assert.equal(balances.streams[0].streamNo, 101);
    assert.equal(hmbIds[0], 'HMB-101');

    const pidIds = pkg.pidSheets.flatMap((s) => s.schedule.lines.map((l) => l.streamNumber));
    assert.equal(pidIds.length, 63);
    assert.equal(new Set(pidIds).size, 63, 'P&ID stream numbers must be plant-wide unique');
    for (const id of pidIds) assert.match(id, /^SN-\d+$/);
    // The namespaces can never collide, even though bare suffixes overlap.
    const overlap = pidIds.filter((id) => hmbIds.includes(id));
    assert.deepEqual(overlap, []);
    const suffixOverlap = pidIds.filter((id) => hmbIds.includes(`HMB-${id.slice(3)}`));
    assert.equal(suffixOverlap.length, 20, 'all 20 HMB bare numbers also occur as SN suffixes - the prefixed IDs are what disambiguate');
    // Semantic (not nominal) collision evidence: SN-102 and HMB-102 are different streams.
    const sn102 = pkg.pidSheets[0].schedule.lines.find((l) => l.streamNumber === 'SN-102');
    assert.match(sn102.service, /LNG Fill to Tank A/);
    assert.match(balances.streams.find((s) => s.streamId === 'HMB-102').name, /Boil-Off Gas \(BOG\) to K-1001/);
    // Diamonds in the SVG carry the SN- namespace (pid_engine renders verbatim).
    assert.ok(pkg.pidSheets[0].svg.includes('data-stream-number="SN-101"'));
    assert.equal((pkg.pidSheets[0].svg.match(/data-stream-number="SN-/g) || []).length, pkg.pidSheets[0].schedule.lines.length);
    // Compiler line list carries the same SN- IDs.
    assert.deepEqual(new Set(pkg.pipingLineList.lines.map((l) => l.streamNumber)), new Set(pidIds));
    // Dossier/HTML display the HMB- namespace; HTML data-stream-no stays numeric.
    assert.ok(compiler.toMarkdown(pkg).includes('HMB-101'));
    assert.ok(compiler.toHtml(pkg).includes('<b>HMB-101</b>'));
    assert.ok(compiler.toHtml(pkg).includes('data-stream-no="101"'));
  });

  it('FIP-30 heat rates: design basis and spec doc literals match the engine (7793.5 / 8125.9 kJ/kWh)', () => {
    const cap = engine.calculateMassAndEnergyBalances().plantCapacity;
    assert.equal(cap.grossHeatRateKJkWh, 7793.5);
    assert.equal(cap.netHeatRateKJkWh, 8125.9);
    assert.equal(engine.designBasis.project.grossHeatRateLhvKJkWh, cap.grossHeatRateKJkWh);
    assert.equal(engine.designBasis.project.netHeatRateLhvKJkWh, cap.netHeatRateKJkWh);
    const specDoc = fs.readFileSync(path.resolve(__dirname, '..', 'docs', 'lng_ccpp_33mw_full_specification.md'), 'utf8');
    assert.ok(specDoc.includes('7{,}793.5'));
    assert.ok(specDoc.includes('8{,}125.9'));
    assert.equal(specDoc.includes('7{,}793.6'), false);
    assert.equal(specDoc.includes('8{,}126.1'), false);
  });

  it('evaluates ASME B31.3 and B31.1 piping compliance across all 8 line classes and rejects invalid/out-of-bounds cases', () => {
    const evals = engine.evaluatePipingCompliance();
    assert.equal(evals.length, 8);
    for (const ev of evals) {
      assert.equal(ev.isCompliant, true, `Line class ${ev.classCode} failed ASME wall thickness check`);
      assert.ok(ev.actualMinThicknessMm >= ev.minRequiredThicknessMm);
    }

    const hpSteam = engine.evaluatePipingCompliance('600HS', 8, 52.0, 425.0);
    assert.equal(hpSteam.isCompliant, true);
    assert.equal(hpSteam.allowableStressMPa, 118.0);

    // Edge cases: over-pressure and out-of-range temperature must fail compliance
    const overPressure = engine.evaluatePipingCompliance('150L', 4, 25.0, -162.0);
    assert.equal(overPressure.isPressureWithinClassRating, false);
    assert.equal(overPressure.isCompliant, false);

    const overTemp = engine.evaluatePipingCompliance('150SW', 12, 8.0, 120.0);
    assert.equal(overTemp.isTemperatureWithinClassRange, false);
    assert.equal(overTemp.isCompliant, false);

    assert.throws(() => engine.evaluatePipingCompliance('INVALID_CLASS', 6, 10, 25), /Unknown line class code/);
  });

  it('sizes API 520 / API 521 / ASME Sec I relief valves with verified API 526 orifices and flare destinations', () => {
    const psvs = engine.sizeSafetyReliefValves();
    assert.equal(psvs.length, 5);
    for (const psv of psvs) {
      assert.ok(psv.selectedAreaMm2 >= psv.requiredAreaMm2);
    }
    const tankPsv = psvs.find((p) => p.tag === 'PSV-1001');
    assert.ok(tankPsv.flareDestination.includes('Cold Dry Flare FL-6001'));
    const fuelPsv = psvs.find((p) => p.tag === 'PSV-3001');
    assert.ok(fuelPsv.flareDestination.includes('Warm Fuel Gas Flare FL-6002'));

    const hrsgPsv = psvs.find((p) => p.tag === 'PSV-4001');
    assert.ok(hrsgPsv);
    assert.ok(hrsgPsv.selectedOrifice.startsWith('L'));
    assert.equal(hrsgPsv.selectedAreaMm2, 1841);

    const daPsv = psvs.find((p) => p.tag === 'PSV-5001');
    assert.ok(daPsv);
    assert.ok(daPsv.selectedOrifice.startsWith('N'));
    assert.equal(daPsv.selectedAreaMm2, 2800);
  });

  it('generates all 6 ISA-5.1 P&ID sheets with zero collisions, zero corridor violations, and exposes studio package', () => {
    const sheets = engine.generateAllPidSheets();
    assert.equal(sheets.length, 6);
    const expectedUnits = ['U-100', 'U-200', 'U-300', 'U-400', 'U-500', 'U-600'];

    for (let i = 0; i < sheets.length; i++) {
      const s = sheets[i];
      assert.equal(s.unit, expectedUnits[i]);
      assert.equal(s.sheetNumber, i + 1);
      assert.equal(s.success, true);
      assert.ok(s.svg && s.svg.length > 80000);
      assertWellFormedRawSvg(s.svg, `${s.unit}.svg`);
      assert.equal(s.routingReport.obstacleCollisionCount, 0);
      assert.equal(s.routingReport.unresolvedLineCount, 0);
      assert.equal(s.routingReport.corridorViolationCount, 0);
      assert.equal(s.routingReport.skippedBridgeCount, 0);
      assert.equal(s.validation.errors.length, 0);
    }

    const pkg = new PIDEngine().createStudioPackage('lng_ccpp_33mw');
    assert.equal(pkg.success, true);
    assert.equal(pkg.sheets.length, 6);
    assert.equal(pkg.validation.errors.length, 0);
    assert.equal(pkg.schedule.lines.length, 63);
    assert.ok(pkg.schedule.equipment.length >= 39);
  });

  it('verifies master line list integrity, IEC 60909 electrical study, NFPA 59A plot plan, ILDs, and all 23 deliverables on disk', () => {
    const pkg = compiler.compileFeedPackage();
    assert.equal(pkg.documentRegister.length, 17);
    // BL-1012 (FIP-30b) is a battery-limit boundary element, not tagged equipment:
    // generateMasterEquipmentList() intentionally skips type 'battery_limit'.
    assert.equal(pkg.equipmentList.totalItems, 39);
    assert.equal(pkg.pipingLineList.totalLines, 63);
    assert.equal(pkg.valveSchedule.totalValves, 49);
    assert.equal(pkg.chemicalAndCatalystSchedule.totalChemicals, 13);
    assert.equal(pkg.equipmentDatasheets.totalDatasheets, 14);
    assert.equal(pkg.electricalAndLayout.plotPlanAudit.isCompliant, true);
    assert.equal(pkg.electricalAndLayout.plotPlanAudit.violationsCount, 0);
    assert.equal(pkg.electricalAndLayout.electricalLoadSummary.plantOperatingActiveMW, 1.35);
    assert.equal(Object.keys(pkg.electricalAndLayout.shortCircuitIec60909).length, 4);
    assert.ok(pkg.electricalAndLayout.shortCircuitIec60909.bus11kV.faultResults.initialSymmetricalCurrentIkDoublePrimeKA > 0);

    // Master Line List integrity: valid PID-X001 drawing numbers, test >= design, proper cryo & flare classes
    const lines = pkg.pipingLineList.lines;
    for (const ln of lines) {
      assert.match(ln.pidDwgNo, /^PID-[1-6]001$/);
      assert.ok(
        ln.testPressureBarg >= ln.designPressureBarg,
        `Line ${ln.lineNumber} test pressure ${ln.testPressureBarg} < design ${ln.designPressureBarg}`
      );
    }
    const bogLine = lines.find((l) => l.lineNumber.startsWith('L-1006'));
    assert.equal(bogLine.pipingClass, '150L');
    const flareLines = lines.filter((l) => l.toTag.includes('FL-600') || l.fromTag.includes('V-6001'));
    assert.equal(flareLines.length, 2);
    for (const fl of flareLines) {
      assert.equal(fl.pipingClass, '150FL');
    }

    const outDir = path.resolve(__dirname, '..', 'output', 'lng_ccpp_33mw_feed');
    assert.ok(fs.existsSync(outDir), 'output/lng_ccpp_33mw_feed directory must exist');
    const expectedFiles = [
      'PID_SHEET_01_UNIT100.svg',
      'PID_SHEET_02_UNIT200.svg',
      'PID_SHEET_03_UNIT300.svg',
      'PID_SHEET_04_UNIT400.svg',
      'PID_SHEET_05_UNIT500.svg',
      'PID_SHEET_06_UNIT600.svg',
      'ILD_AI_FT2001.svg',
      'ILD_AO_TCV3001.svg',
      'ILD_SIS_ESDV2001.svg',
      'ESD_CAUSE_EFFECT_MATRIX.svg',
      'ESD_CAUSE_EFFECT_MATRIX.csv',
      'ELECTRICAL_SINGLE_LINE_DIAGRAM.svg',
      'PLANT_PLOT_PLAN.svg',
      'CCPP_33MW_MASTER_EQUIPMENT_LIST.csv',
      'CCPP_33MW_MASTER_LINE_LIST.csv',
      'CCPP_33MW_MASTER_VALVE_SCHEDULE.csv',
      'CCPP_33MW_CHEMICAL_CATALYST_SCHEDULE.csv',
      'CCPP_33MW_HMB_STREAM_TABLE.csv',
      'DOCUMENT_REGISTER.csv',
      'CCPP_33MW_EQUIPMENT_DATASHEETS.md',
      'FEED_PACKAGE_DOSSIER.md',
      'FEED_PACKAGE_DOSSIER.html',
      'FEED_PACKAGE_MODEL.json'
    ];
    for (const f of expectedFiles) {
      const fp = path.join(outDir, f);
      assert.ok(fs.existsSync(fp), `Missing generated FEED artifact: ${f}`);
      assert.ok(fs.statSync(fp).size > 500, `Artifact ${f} is unexpectedly small`);
      if (f.endsWith('.svg')) {
        assertWellFormedRawSvg(fs.readFileSync(fp, 'utf8'), f);
      }
    }

    // Verify 33 MW plant-specific SVGs (no 5.0 MTPA placeholder text leaked)
    const sldSvg = fs.readFileSync(path.join(outDir, 'ELECTRICAL_SINGLE_LINE_DIAGRAM.svg'), 'utf8');
    assert.ok(sldSvg.includes('GT-4001') && sldSvg.includes('ST-5001') && sldSvg.includes('110 kV'));
    assert.equal(sldSvg.includes('K-201'), false);

    const plotSvg = fs.readFileSync(path.join(outDir, 'PLANT_PLOT_PLAN.svg'), 'utf8');
    assert.ok(plotSvg.includes('TK-1001A/B'));
    assert.equal(plotSvg.includes('TK-7001'), false);

    const ildAi = fs.readFileSync(path.join(outDir, 'ILD_AI_FT2001.svg'), 'utf8');
    assert.ok(ildAi.includes('200-JB-01') && ildAi.includes('FIC-2001'));
    assert.equal(ildAi.includes('10-JB-01'), false);
    assert.equal(ildAi.includes('GRAPH-10-ABSORBER-01'), false);

    const ildAo = fs.readFileSync(path.join(outDir, 'ILD_AO_TCV3001.svg'), 'utf8');
    assert.ok(ildAo.includes('300-JB-02') && ildAo.includes('TIC-3001'));

    const ildSis = fs.readFileSync(path.join(outDir, 'ILD_SIS_ESDV2001.svg'), 'utf8');
    assert.ok(ildSis.includes('200-JB-SIS-01'));
  });

  it('audits all 6 CCPP P&ID SVGs for zero annotation/pill/diamond/instrument overlaps and WS3 semantic fidelity', () => {
    const sheets = engine.generateAllPidSheets();
    assert.equal(sheets.length, 6);

    const hit = (a, b) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;

    for (const s of sheets) {
      const body = s.svg.replace(/<defs>[\s\S]*?<\/defs>/, '');
      const pills = [];
      for (const m of body.matchAll(/<g class="pid-line-callout-pill"[^>]*>([\s\S]*?)<\/g>/g)) {
        const rm = m[1].match(/<rect[^>]*x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)"/);
        const ln = (m[0].match(/data-line-number="([^"]+)"/) || [])[1];
        if (rm) pills.push({ ln, x1: +rm[1], y1: +rm[2], x2: +rm[1] + +rm[3], y2: +rm[2] + +rm[4] });
      }
      assert.equal(pills.length, s.schedule.lines.length, `Sheet ${s.sheetNumber} should have 1 callout pill per line`);

      const diamonds = [];
      for (const m of body.matchAll(/<g class="pid-stream-diamond"[^>]*>([\s\S]*?)<\/g>/g)) {
        const pm = m[1].match(/points="([\d.-]+),([\d.-]+) ([\d.-]+),([\d.-]+) ([\d.-]+),([\d.-]+) ([\d.-]+),([\d.-]+)"/);
        if (pm) {
          const xs = [+pm[1], +pm[3], +pm[5], +pm[7]];
          const ys = [+pm[2], +pm[4], +pm[6], +pm[8]];
          diamonds.push({ x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) });
        }
      }
      assert.equal(diamonds.length, s.schedule.lines.length, `Sheet ${s.sheetNumber} should have 1 stream diamond per line`);

      const insts = [];
      for (const m of body.matchAll(/<g id="inst-([^"]+)"[^>]*transform="translate\(([\d.-]+),([\d.-]+)\)"/g)) {
        const x = +m[2], y = +m[3];
        insts.push({ tag: m[1], x1: x - 4.2, y1: y - 4.2, x2: x + 4.2, y2: y + 4.2 });
      }
      const valves = [];
      for (const m of body.matchAll(/<g id="valve-([^"]+)"[^>]*transform="translate\(([\d.-]+),([\d.-]+)\)/g)) {
        const x = +m[2], y = +m[3];
        valves.push({ tag: m[1], x1: x - 4.5, y1: y - 4.5, x2: x + 4.5, y2: y + 4.5 });
      }

      const annotMatch = body.match(/<g class="pid-plot-annotations pid-layer-annotations">([\s\S]*?)<\/g>\s*(?:<!--|<\/svg)/);
      const texts = [];
      if (annotMatch) {
        for (const tm of annotMatch[1].matchAll(/<text x="([\d.-]+)" y="([\d.-]+)" font-size="([\d.-]+)"[^>]*>([^<]+)<\/text>/g)) {
          const x = +tm[1], y = +tm[2], sz = +tm[3], str = tm[4];
          const anchor = (tm[0].match(/text-anchor="([^"]+)"/) || [])[1] || 'start';
          const w = str.length * sz * 0.52;
          const x1 = anchor === 'middle' ? x - w / 2 : anchor === 'end' ? x - w : x;
          texts.push({ str, x1, y1: y - sz * 0.85, x2: x1 + w, y2: y + sz * 0.25 });
        }
      }

      for (let i = 0; i < pills.length; i++) {
        const p = pills[i];
        assert.ok(p.x1 >= 18 && p.x2 <= 1171 && p.y1 >= 18 && p.y2 <= 765, `Sheet ${s.sheetNumber} pill ${p.ln} out of plot bounds`);
        for (let j = i + 1; j < pills.length; j++) assert.equal(hit(p, pills[j]), false, `Pill overlap on Sheet ${s.sheetNumber}: ${p.ln} vs ${pills[j].ln}`);
        for (const d of diamonds) assert.equal(hit(p, d), false, `Pill/diamond overlap on Sheet ${s.sheetNumber}: ${p.ln}`);
        for (const ins of insts) assert.equal(hit(p, ins), false, `Pill/inst overlap on Sheet ${s.sheetNumber}: ${p.ln} vs ${ins.tag}`);
        for (const v of valves) assert.equal(hit(p, v), false, `Pill/valve overlap on Sheet ${s.sheetNumber}: ${p.ln} vs ${v.tag}`);
        for (const t of texts) assert.equal(hit(p, t), false, `Pill/text overlap on Sheet ${s.sheetNumber}: ${p.ln} vs ${t.str}`);
      }
      for (let i = 0; i < insts.length; i++) {
        for (let j = i + 1; j < insts.length; j++) assert.equal(hit(insts[i], insts[j]), false, `Inst overlap on Sheet ${s.sheetNumber}: ${insts[i].tag} vs ${insts[j].tag}`);
      }
      for (let i = 0; i < texts.length; i++) {
        for (let j = i + 1; j < texts.length; j++) assert.equal(hit(texts[i], texts[j]), false, `Annotation overlap on Sheet ${s.sheetNumber}: ${texts[i].str} vs ${texts[j].str}`);
      }
    }

    // WS3 semantic internals & BL target checks
    const extractEqGroup = (svg, tag) => {
      const idx = svg.indexOf(`data-tag="${tag}"`);
      assert.ok(idx !== -1, `Missing equipment ${tag}`);
      return svg.slice(idx, idx + 2500).split('\n    <g class="pid-equip"')[0].split('\n  </g>\n  <g class="pid-valves"')[0];
    };
    assert.equal(extractEqGroup(sheets[0].svg, 'V-1002').includes('exchanger-bundle-baffles'), false);
    const scrGroup = extractEqGroup(sheets[3].svg, 'SCR-4001');
    assert.equal(scrGroup.includes('demister-pad'), false);
    assert.equal(scrGroup.includes('vessel-baffles-weir'), false);
    assert.equal(extractEqGroup(sheets[4].svg, 'DA-5001').includes('column-trays-packing'), false);
    for (const [si, tag] of [[1, 'E-2001A'], [1, 'E-2001B'], [2, 'F-3001A'], [2, 'E-3001'], [4, 'E-5001']]) {
      assert.equal(extractEqGroup(sheets[si].svg, tag).includes('pid-equip-trim'), false, `${tag} must not have vessel bridle trim`);
    }

    assert.equal(sheets[1].schedule.equipment.find((e) => e.tag === 'BL-2002').targetSheetIndex, 5);
    assert.equal(sheets[2].schedule.equipment.find((e) => e.tag === 'BL-3002').targetSheetIndex, 3);
    assert.equal(sheets[2].schedule.lines.find((l) => l.lineNumber.startsWith('L-3001')).chemical, 'Clean Fuel Natural Gas (CH4)');
    assert.equal(sheets[3].schedule.lines.find((l) => l.lineNumber.startsWith('L-4002')).chemical, 'Filtered Combustion Air (N2 / O2)');
    assert.equal(sheets[3].schedule.lines.find((l) => l.lineNumber.startsWith('L-4008')).chemical, 'Vaporized Ammonia (NH3) / Air');
    assert.equal(sheets[4].schedule.lines.find((l) => l.lineNumber.startsWith('L-5004')).chemical, 'Steam Turbine Condensate (H2O)');
    assert.equal(sheets[4].schedule.lines.find((l) => l.lineNumber.startsWith('L-5009')).chemical, 'Boiler Feed Water (BFW)');
    assert.equal(sheets[5].schedule.lines.find((l) => l.lineNumber.startsWith('L-6007')).chemical, 'Demineralized Makeup Water (H2O)');
  });

  it('supports upgradeEngine(overrides), resetToBaseline(), invalid override rejection, and interactive HTML workbench', () => {
    const localEngine = new LngCcpp33MwEngine();
    assert.throws(() => localEngine.upgradeEngine({ grossElectricalOutputMWe: -5 }), /positive finite/i);
    assert.throws(() => localEngine.upgradeEngine({ gtgSplitPct: 105 }), /gtgSplitPct/i);

    const upgraded = localEngine.upgradeEngine({
      grossElectricalOutputMWe: 42.0,
      lngSendoutMassFlowKgH: 6600,
      hpSteamPressureBarg: 62.0,
      seawaterDeltaTC: 7.0
    });
    assert.equal(upgraded.success, true);
    assert.equal(upgraded.designBasis.project.grossElectricalOutputMWe, 42.0);
    assert.equal(upgraded.designBasis.project.lngSendoutMassFlowKgH, 6600);
    // FIP-13: this combined override is deliberately inconsistent (42 MWe gross with
    // 6600 kg/h sendout and 62 barg HP steam), so the fuel and steam closures must
    // REPORT their residuals instead of being forced equal by construction.
    assert.ok(upgraded.balances.massBalance.fuelGasRelativeError > 0.001 && upgraded.balances.massBalance.fuelGasRelativeError < 0.02);
    assert.ok(upgraded.balances.massBalance.steamCycleRelativeError > 0.001);
    assert.equal(upgraded.balances.massBalance.isConserved, false);
    assert.equal(upgraded.psvs.find((p) => p.tag === 'PSV-4001').setPressureBarg, 68.8);
    assert.equal(upgraded.pidSheets.length, 6);
    for (const s of upgraded.pidSheets) {
      assert.equal(s.validation.errors.length, 0);
      assert.equal(s.routingReport.obstacleCollisionCount, 0);
      assert.equal(s.routingReport.corridorViolationCount, 0);
    }

    const upgradedHtml = new LngCcpp33MwFeedCompiler(localEngine).toHtml();
    assert.ok(upgradedHtml.includes('id="btn-upgrade-engine"'));
    // FIP-16: the button no longer claims a bare "Recalculate Engine" up front; it
    // states the IPC-or-preview duality, and the browser-side math reads LHV from the
    // design-basis payload (49.27 MJ/kg), not a hardcoded 50.0.
    assert.ok(upgradedHtml.includes('Upgrade: Engine IPC or Capacity Preview'));
    assert.equal(upgradedHtml.includes('>Upgrade &amp; Recalculate Engine<'), false);
    assert.ok(upgradedHtml.includes('"lhvMJKg":49.27'));
    assert.ok(upgradedHtml.includes('baseline.lhvMJKg'));
    // Unchanged-input browser scaling reproduces the engine efficiency within rounding:
    // 33.0 MWe / (5220 kg/h x 49.27 MJ/kg / 3600) = 46.19% (engine) ~ 46.2% (1 dp DOM).
    const domEffPct = Number(((33.0 / ((5220 * 49.27) / 3600.0)) * 100).toFixed(1));
    assert.ok(Math.abs(domEffPct - 46.19) < 0.05);
    assert.ok(upgradedHtml.includes('id="pid-tabs-bar"'));
    assert.ok(upgradedHtml.includes('class="pid-editor-toolbar"'));
    assert.ok(upgradedHtml.includes('id="pid-inspector-modal"'));
    assert.ok(upgradedHtml.includes('42.00 MWe'));
    assert.equal(upgradedHtml.includes('36.5 t/h HP + 6.5 t/h LP'), false);

    localEngine.resetToBaseline();
    assert.equal(localEngine.designBasis.project.grossElectricalOutputMWe, 33.0);
    assert.equal(localEngine.designBasis.project.lngSendoutMassFlowKgH, 5220);
  });
});
