'use strict';

// claims:evidence:ISO-2314,API-612,ASME-B31.3,ASME-B31.1,API-520,API-521,ISA-5.1,IEC-61511,IAPWS-IF97

/**
 * 33.0 MWe LNG Regasification & Combined Cycle Power Plant (CCPP) Engineering Engine
 *
 * Implements full FEED-level multi-discipline engineering calculations for a 33.0 MWe
 * (24.20 MWe GTG + 8.80 MWe STG) LNG-to-Power CCPP complex with cryogenic storage,
 * BOG recondensation, high-pressure ORV/SCV regasification, fuel gas superheating,
 * dual-pressure HRSG with SCR DeNOx, condensing steam turbine cycle, ASME B31.3/B31.1
 * piping compliance, API 520/521 relief sizing, and 6-sheet ISA-5.1 P&ID generation.
 */

const fs = require('fs');
const path = require('path');
const { PIDEngine } = require('../pid_engine');
const { getDipprCatalog } = require('../dippr_expanded_catalog');
const { LngRegasVaporizers } = require('../process/regas_vaporizers');
const { FuelGasConditioningSystem } = require('../utilities/fuel_gas_system');
const { DriverGasTurbine } = require('../rotating/driver_gas_turbine');
const { DriverSteamTurbine } = require('../rotating/driver_steam_turbine');
const { SteamCondensateBalance } = require('../utilities/steam_condensate_balance');
const { PsvApi520Api526Full } = require('../valves/psv_api520_api526_full');
const { getAsmeYFactor } = require('../piping/asme_piping_standards');

const DESIGN_BASIS_PATH = path.join(__dirname, 'lng_ccpp_33mw_design_basis.json');
const CHEMICAL_CATALOG_PATH = path.join(__dirname, 'lng_ccpp_33mw_chemical_catalog.json');
const PIPING_SPEC_PATH = path.join(__dirname, 'lng_ccpp_33mw_piping_spec.json');

/**
 * FIP-13: pure mass-closure evaluation across independently derived in/out streams.
 * Sums each side's named term list (kg/h) and tests a REAL inequality:
 * isConserved === (max relative error |in - out| / in <= closureTolerance).
 * Exported as a pure function (no engine state) so the negative-probe test can scale one
 * out-stream (e.g. x 1.02) and assert isConserved === false without touching plant files.
 * @param {Object} input - { sides: [{ key, inKgH: {label: kg/h}, outKgH: {label: kg/h}, basis }], closureTolerance?: number }
 * @returns {Object} { sides: {key: {inputs, outputs, totalInKgH, totalOutKgH, relativeError, basis}}, relativeError, isConserved, closureTolerance }
 */
function computeMassAndEnergyClosure(input) {
  const tolerance = input.closureTolerance !== undefined ? input.closureTolerance : 1e-6;
  const sides = {};
  const unavailableSides = [];
  let maxRelError = 0.0;
  let availableSideCount = 0;
  const sumTerms = (terms) => Object.values(terms).reduce((a, b) => a + b, 0);
  for (const side of input.sides || []) {
    const totalInKgH = sumTerms(side.inKgH || {});
    const totalOutKgH = sumTerms(side.outKgH || {});
    // A side with no in/out terms at all has no balance to verify: report it as
    // unavailable (never as a vacuously conserved 0 == 0). Non-finite totals are
    // treated as a failed balance (relative error 1), not silently passed.
    const available = (totalInKgH > 0.0 || totalOutKgH > 0.0) && Number.isFinite(totalInKgH) && Number.isFinite(totalOutKgH);
    let relError = 0.0;
    if (!available) {
      relError = (totalOutKgH > 0.0 || !Number.isFinite(totalInKgH) || !Number.isFinite(totalOutKgH)) ? 1.0 : 0.0;
      unavailableSides.push(side.key);
    } else if (totalInKgH > 0.0) {
      relError = Math.abs(totalInKgH - totalOutKgH) / totalInKgH;
      availableSideCount += 1;
    } else {
      relError = 1.0;
    }
    sides[side.key] = {
      inputs: side.inKgH || {},
      outputs: side.outKgH || {},
      totalInKgH: Number(totalInKgH.toFixed(4)),
      totalOutKgH: Number(totalOutKgH.toFixed(4)),
      relativeError: Number(relError.toExponential(4)),
      available,
      basis: side.basis || ''
    };
    if (available && relError > maxRelError) maxRelError = relError;
  }
  return {
    sides,
    unavailableSides,
    relativeError: Number(maxRelError.toExponential(4)),
    isConserved: availableSideCount > 0 && unavailableSides.length === 0 && maxRelError <= tolerance,
    closureTolerance: tolerance
  };
}

class LngCcpp33MwEngine {
  constructor(overrides) {
    this._baselineDesignBasis = JSON.parse(fs.readFileSync(DESIGN_BASIS_PATH, 'utf8'));
    this._baselineChemicalCatalog = JSON.parse(fs.readFileSync(CHEMICAL_CATALOG_PATH, 'utf8'));
    this._baselinePipingSpec = JSON.parse(fs.readFileSync(PIPING_SPEC_PATH, 'utf8'));
    this.designBasis = JSON.parse(JSON.stringify(this._baselineDesignBasis));
    this.chemicalCatalog = JSON.parse(JSON.stringify(this._baselineChemicalCatalog));
    this.pipingSpec = JSON.parse(JSON.stringify(this._baselinePipingSpec));
    this.dippr = getDipprCatalog();
    this.appliedOverrides = {};
    if (overrides && typeof overrides === 'object' && Object.keys(overrides).length > 0) {
      this.upgradeEngine(overrides);
    }
  }

  /**
   * Resets the engine to its baseline 33.0 MWe design basis and chemical catalog.
   */
  resetToBaseline() {
    this.designBasis = JSON.parse(JSON.stringify(this._baselineDesignBasis));
    this.chemicalCatalog = JSON.parse(JSON.stringify(this._baselineChemicalCatalog));
    this.pipingSpec = JSON.parse(JSON.stringify(this._baselinePipingSpec));
    this.appliedOverrides = {};
    return this;
  }

  /**
   * Live parameter upgrade API: applies engineering overrides (MW output, GTG/STG split,
   * LNG sendout flow/pressure/temperature, steam conditions, seawater delta-T, chemical dosing)
   * and recalculates H&MB, equipment duties, piping compliance, PSV sizing, and all 6 P&ID sheets.
   */
  upgradeEngine(overrides = {}) {
    if (!overrides || typeof overrides !== 'object') {
      throw new Error('upgradeEngine(overrides) requires an overrides object');
    }
    const merged = Object.assign({}, this.appliedOverrides, overrides);
    // FIP-17: diagnostics for override keys the engine does not consume. The known-override
    // vocabulary below is the union of every merged.* key read by upgradeEngine (power
    // targets, LNG/regas sendout, storage, fuel-gas, HP/LP steam, seawater, chemical dosing).
    const KNOWN_OVERRIDE_KEYS = new Set([
      'targetGrossMW', 'targetGrossOutputMWe', 'grossElectricalOutputMWe', 'gasTurbineGrossOutputMWe', 'gtgMW',
      'steamTurbineGrossOutputMWe', 'stgMW', 'gtgSplitPct', 'auxiliaryParasiticLoadMWe',
      'lngSendoutMassFlowKgH', 'lngSendoutTonnesH', 'lngSendoutPressureBarg', 'lngStorageTemperatureC', 'lngStoragePressureBarg',
      'hpLngPressureBarg', 'vaporizerOutletTempC', 'fuelDeliveryPressureBarg', 'fuelDeliveryTemperatureC', 'fuelGasSuperheatC',
      'hpSteamPressureBarg', 'hpSteamTemperatureC', 'lpSteamPressureBarg', 'lpSteamTemperatureC',
      'seawaterInletTempC', 'seawaterTempLimitC', 'seawaterCoolingDeltaTC', 'seawaterDeltaTC', 'seawaterMaxDeltaTC',
      'odorantThtKgH', 'odorantDosingMgNm3', 'thtDosingMgNm3', 'scrAmmoniaKgH', 'nh3DosingKgH', 'naoclDosingPpm'
    ]);
    // FIP-17 (strict): unknown override keys are REJECTED - removed from the merged
    // overrides (so they neither take effect nor persist in appliedOverrides), listed
    // in overrideDiagnostics with per-key error strings, and the result reports
    // success:false. Known keys in the same call are still applied and reported.
    const unknownOverrideKeys = Object.keys(merged).filter((k) => !KNOWN_OVERRIDE_KEYS.has(k));
    for (const k of unknownOverrideKeys) delete merged[k];
    this.overrideDiagnostics = {
      unknownOverrideKeys,
      rejectedOverrideKeys: unknownOverrideKeys.slice(),
      errors: unknownOverrideKeys.map((k) => `Unknown override key '${k}' rejected; known keys: ${[...KNOWN_OVERRIDE_KEYS].join(', ')}`)
    };
    if (merged.targetGrossMW !== undefined && merged.targetGrossOutputMWe === undefined && merged.grossElectricalOutputMWe === undefined) {
      merged.targetGrossOutputMWe = Number(merged.targetGrossMW);
    }
    if (merged.gtgMW !== undefined && merged.gasTurbineGrossOutputMWe === undefined) {
      merged.gasTurbineGrossOutputMWe = Number(merged.gtgMW);
    }
    if (merged.stgMW !== undefined && merged.steamTurbineGrossOutputMWe === undefined) {
      merged.steamTurbineGrossOutputMWe = Number(merged.stgMW);
    }
    if (merged.lngSendoutPressureBarg !== undefined && merged.hpLngPressureBarg === undefined) {
      merged.hpLngPressureBarg = Number(merged.lngSendoutPressureBarg);
    }
    if (merged.fuelGasSuperheatC !== undefined && merged.fuelDeliveryTemperatureC === undefined) {
      merged.fuelDeliveryTemperatureC = Number(merged.fuelGasSuperheatC);
    }
    if (merged.seawaterTempLimitC !== undefined && merged.seawaterInletTempC === undefined) {
      merged.seawaterInletTempC = Number(merged.seawaterTempLimitC);
    }
    if (merged.thtDosingMgNm3 !== undefined && merged.odorantDosingMgNm3 === undefined) {
      merged.odorantDosingMgNm3 = Number(merged.thtDosingMgNm3);
    }
    if (merged.nh3DosingKgH !== undefined && merged.scrAmmoniaKgH === undefined) {
      merged.scrAmmoniaKgH = Number(merged.nh3DosingKgH);
    }

    const db = JSON.parse(JSON.stringify(this._baselineDesignBasis));
    const cc = JSON.parse(JSON.stringify(this._baselineChemicalCatalog));
    const proj = db.project;
    const lng = db.lngFeedAndStorage;
    const regas = db.regasificationAndFuelConditioning;
    const ccpp = db.ccppPowerBlock;
    const util = db.utilitiesAndElectrical;

    const assertPositiveFinite = (val, name) => {
      if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) {
        throw new Error(`Invalid ${name}: expected positive finite number, got ${val}`);
      }
    };
    const assertNonNegativeFinite = (val, name) => {
      if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
        throw new Error(`Invalid ${name}: expected non-negative finite number, got ${val}`);
      }
    };
    const assertFinite = (val, name) => {
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        throw new Error(`Invalid ${name}: expected finite number, got ${val}`);
      }
    };

    const baseGross = this._baselineDesignBasis.project.grossElectricalOutputMWe; // 33.0
    const baseGtg = this._baselineDesignBasis.ccppPowerBlock.gasTurbine.siteGrossOutputMWe; // 24.2
    const baseStg = this._baselineDesignBasis.ccppPowerBlock.steamTurbine.grossElectricalOutputMWe; // 8.8
    const baseGtgShare = baseGtg / baseGross;

    let grossMW = baseGross;
    let gtgMW = baseGtg;
    let stgMW = baseStg;

    const targetGross = merged.targetGrossOutputMWe ?? merged.grossElectricalOutputMWe;
    const hasGtg = merged.gasTurbineGrossOutputMWe !== undefined;
    const hasStg = merged.steamTurbineGrossOutputMWe !== undefined;
    const hasSplit = merged.gtgSplitPct !== undefined;

    if (hasGtg && hasStg) {
      assertPositiveFinite(merged.gasTurbineGrossOutputMWe, 'gasTurbineGrossOutputMWe');
      assertPositiveFinite(merged.steamTurbineGrossOutputMWe, 'steamTurbineGrossOutputMWe');
      gtgMW = merged.gasTurbineGrossOutputMWe;
      stgMW = merged.steamTurbineGrossOutputMWe;
      grossMW = Number((gtgMW + stgMW).toFixed(2));
    } else if (targetGross !== undefined) {
      assertPositiveFinite(targetGross, 'targetGrossOutputMWe');
      grossMW = targetGross;
      if (hasSplit) {
        assertPositiveFinite(merged.gtgSplitPct, 'gtgSplitPct');
        if (merged.gtgSplitPct >= 100) throw new Error('gtgSplitPct must be < 100');
        gtgMW = Number(((grossMW * merged.gtgSplitPct) / 100.0).toFixed(2));
        stgMW = Number((grossMW - gtgMW).toFixed(2));
      } else {
        gtgMW = Number((grossMW * baseGtgShare).toFixed(2));
        stgMW = Number((grossMW - gtgMW).toFixed(2));
      }
    } else if (hasSplit) {
      assertPositiveFinite(merged.gtgSplitPct, 'gtgSplitPct');
      if (merged.gtgSplitPct >= 100) throw new Error('gtgSplitPct must be < 100');
      gtgMW = Number(((grossMW * merged.gtgSplitPct) / 100.0).toFixed(2));
      stgMW = Number((grossMW - gtgMW).toFixed(2));
    } else if (hasGtg) {
      assertPositiveFinite(merged.gasTurbineGrossOutputMWe, 'gasTurbineGrossOutputMWe');
      gtgMW = merged.gasTurbineGrossOutputMWe;
      grossMW = Number((gtgMW + stgMW).toFixed(2));
    } else if (hasStg) {
      assertPositiveFinite(merged.steamTurbineGrossOutputMWe, 'steamTurbineGrossOutputMWe');
      stgMW = merged.steamTurbineGrossOutputMWe;
      grossMW = Number((gtgMW + stgMW).toFixed(2));
    }

    const powerScale = grossMW / baseGross;
    const stgScale = stgMW / baseStg;
    const gtgScale = gtgMW / baseGtg;

    proj.grossElectricalOutputMWe = Number(grossMW.toFixed(2));
    proj.gasTurbineGrossOutputMWe = Number(gtgMW.toFixed(2));
    proj.steamTurbineGrossOutputMWe = Number(stgMW.toFixed(2));
    ccpp.gasTurbine.siteGrossOutputMWe = Number(gtgMW.toFixed(2));
    ccpp.steamTurbine.grossElectricalOutputMWe = Number(stgMW.toFixed(2));

    const auxMW = merged.auxiliaryParasiticLoadMWe !== undefined
      ? merged.auxiliaryParasiticLoadMWe
      : Number((this._baselineDesignBasis.project.auxiliaryParasiticLoadMWe * powerScale).toFixed(2));
    assertPositiveFinite(auxMW, 'auxiliaryParasiticLoadMWe');
    proj.auxiliaryParasiticLoadMWe = auxMW;
    proj.netExportElectricalOutputMWe = Number((grossMW - auxMW).toFixed(2));

    // LNG sendout mass flow
    let lngMassKgH;
    if (merged.lngSendoutMassFlowKgH !== undefined) {
      assertPositiveFinite(merged.lngSendoutMassFlowKgH, 'lngSendoutMassFlowKgH');
      lngMassKgH = merged.lngSendoutMassFlowKgH;
    } else if (merged.lngSendoutTonnesH !== undefined) {
      assertPositiveFinite(merged.lngSendoutTonnesH, 'lngSendoutTonnesH');
      lngMassKgH = merged.lngSendoutTonnesH * 1000.0;
    } else {
      // Default sendout follows GTG fuel demand (gtgScale), not gross power: the STG
      // share of gross output burns no additional fuel, so scaling sendout by gross
      // power left a genuine 9.09% fuel-side residual whenever a caller changed the
      // GTG/STG split (e.g. 44/22 MW upgrade). Explicit sendout overrides still
      // produce a genuine residual against scaled GTG demand (FIP-13 negative probe).
      lngMassKgH = Number((this._baselineDesignBasis.project.lngSendoutMassFlowKgH * gtgScale).toFixed(2));
    }
    const flowScale = lngMassKgH / this._baselineDesignBasis.project.lngSendoutMassFlowKgH;
    proj.lngSendoutMassFlowKgH = lngMassKgH;
    proj.lngSendoutVolumetricFlowM3H = Number((lngMassKgH / lng.liquidDensityKgM3).toFixed(2));
    proj.regasifiedGasCapacityNm3H = Number((this._baselineDesignBasis.project.regasifiedGasCapacityNm3H * flowScale).toFixed(1));
    proj.regasifiedGasCapacitySm3H = Number((this._baselineDesignBasis.project.regasifiedGasCapacitySm3H * flowScale).toFixed(1));
    proj.regasifiedGasCapacityMMSCFD = Number((this._baselineDesignBasis.project.regasifiedGasCapacityMMSCFD * flowScale).toFixed(2));

    // Storage & vaporizer P/T
    if (merged.lngStorageTemperatureC !== undefined) {
      assertFinite(merged.lngStorageTemperatureC, 'lngStorageTemperatureC');
      if (merged.lngStorageTemperatureC <= -273.15) throw new Error('lngStorageTemperatureC below absolute zero');
      lng.storageTemperatureC = merged.lngStorageTemperatureC;
    }
    if (merged.lngStoragePressureBarg !== undefined) {
      assertFinite(merged.lngStoragePressureBarg, 'lngStoragePressureBarg');
      lng.storagePressureBarg = merged.lngStoragePressureBarg;
    }
    const hpLngP = merged.hpLngPressureBarg ?? merged.lngSendoutPressureBarg ?? 38.0;
    assertPositiveFinite(hpLngP, 'hpLngPressureBarg');
    regas.hpLngPressureBarg = hpLngP;

    const vapOutT = merged.vaporizerOutletTempC ?? regas.vaporizerOutletTemperatureC;
    assertFinite(vapOutT, 'vaporizerOutletTempC');
    regas.vaporizerOutletTemperatureC = vapOutT;

    const defaultFuelDelivP =
      merged.hpLngPressureBarg !== undefined && merged.fuelDeliveryPressureBarg === undefined
        ? Number(Math.max(4.0, hpLngP - 6.0).toFixed(2))
        : regas.fuelGasConditioning.gtgDeliveryPressureBarg;
    const fuelDelivP = merged.fuelDeliveryPressureBarg ?? defaultFuelDelivP;
    assertPositiveFinite(fuelDelivP, 'fuelDeliveryPressureBarg');
    regas.fuelGasConditioning.gtgDeliveryPressureBarg = fuelDelivP;
    regas.fuelGasConditioning.inletPressureBarg = Number(Math.max(fuelDelivP + 1.0, hpLngP - 1.5).toFixed(2));

    const fuelDelivT = merged.fuelDeliveryTemperatureC ?? regas.fuelGasConditioning.gtgDeliveryTemperatureC;
    assertFinite(fuelDelivT, 'fuelDeliveryTemperatureC');
    regas.fuelGasConditioning.gtgDeliveryTemperatureC = fuelDelivT;

    // Steam & HRSG conditions
    const hpSteamP = merged.hpSteamPressureBarg ?? ccpp.hrsg.hpSteamPressureBarg;
    assertPositiveFinite(hpSteamP, 'hpSteamPressureBarg');
    ccpp.hrsg.hpSteamPressureBarg = hpSteamP;
    ccpp.steamTurbine.throttleSteamPressureBarg = hpSteamP;

    const hpSteamT = merged.hpSteamTemperatureC ?? ccpp.hrsg.hpSteamTemperatureC;
    assertPositiveFinite(hpSteamT, 'hpSteamTemperatureC');
    ccpp.hrsg.hpSteamTemperatureC = hpSteamT;
    ccpp.steamTurbine.throttleSteamTemperatureC = hpSteamT;

    if (merged.lpSteamPressureBarg !== undefined) {
      assertPositiveFinite(merged.lpSteamPressureBarg, 'lpSteamPressureBarg');
      ccpp.hrsg.lpSteamPressureBarg = merged.lpSteamPressureBarg;
    }
    if (merged.lpSteamTemperatureC !== undefined) {
      assertPositiveFinite(merged.lpSteamTemperatureC, 'lpSteamTemperatureC');
      ccpp.hrsg.lpSteamTemperatureC = merged.lpSteamTemperatureC;
    }

    // Chemical dosing rates (computed before fuelMassFlowKgH so THT dosing reconciles fuelSide closure)
    let thtKgH;
    if (merged.odorantThtKgH !== undefined) {
      assertNonNegativeFinite(merged.odorantThtKgH, 'odorantThtKgH');
      thtKgH = merged.odorantThtKgH;
    } else if (merged.odorantDosingMgNm3 !== undefined) {
      assertNonNegativeFinite(merged.odorantDosingMgNm3, 'odorantDosingMgNm3');
      regas.odorizationSystem.injectionRateMgNm3 = merged.odorantDosingMgNm3;
      thtKgH = Number(((proj.regasifiedGasCapacityNm3H * merged.odorantDosingMgNm3) / 1e6).toFixed(4));
    } else {
      thtKgH = Number((this._baselineDesignBasis.regasificationAndFuelConditioning.odorizationSystem.massDosingRateKgH * flowScale).toFixed(4));
    }
    regas.odorizationSystem.massDosingRateKgH = thtKgH;
    const thtItem = cc.plantChemicalsAndCatalysts.odorantsAndFuelChemicals.find((c) => c.id === 'CHEM-OD-01');
    if (thtItem) {
      thtItem.continuousMassFlowKgH = thtKgH;
      thtItem.annualConsumptionTonnesPerYear = Number(((thtKgH * proj.designOperatingHoursPerYear) / 1000.0).toFixed(3));
    }

    ccpp.gasTurbine.airIntakeMassFlowKgH = Number((this._baselineDesignBasis.ccppPowerBlock.gasTurbine.airIntakeMassFlowKgH * gtgScale).toFixed(1));
    // FIP-13: the GTG fuel-demand figure is scaled by GTG OUTPUT (power-based declared
    // demand, baseline 5,220.108 kg/h at 24.2 MWe), NOT set equal to the metered LNG
    // sendout + THT. The fuel-side closure in calculateMassAndEnergyBalances therefore
    // reconciles two independently scaled figures and can genuinely fail when a caller
    // overrides sendout and power inconsistently.
    ccpp.gasTurbine.fuelMassFlowKgH = Number((this._baselineDesignBasis.ccppPowerBlock.gasTurbine.fuelMassFlowKgH * gtgScale).toFixed(4));
    ccpp.gasTurbine.exhaustMassFlowKgH = Number((ccpp.gasTurbine.airIntakeMassFlowKgH + ccpp.gasTurbine.fuelMassFlowKgH).toFixed(3));
    ccpp.hrsg.hpSteamGenerationKgH = Number((this._baselineDesignBasis.ccppPowerBlock.hrsg.hpSteamGenerationKgH * stgScale).toFixed(1));
    ccpp.hrsg.lpSteamGenerationKgH = Number((this._baselineDesignBasis.ccppPowerBlock.hrsg.lpSteamGenerationKgH * stgScale).toFixed(1));
    ccpp.hrsg.continuousBlowdownFlowKgH = Number(((ccpp.hrsg.hpSteamGenerationKgH + ccpp.hrsg.lpSteamGenerationKgH) * (ccpp.hrsg.continuousBlowdownPct / 100.0)).toFixed(1));
    ccpp.hrsg.totalHeatRecoveryDutyMWth = Number((this._baselineDesignBasis.ccppPowerBlock.hrsg.totalHeatRecoveryDutyMWth * stgScale).toFixed(2));
    ccpp.steamTurbine.throttleSteamFlowKgH = ccpp.hrsg.hpSteamGenerationKgH;

    // Seawater cooling & Delta T
    if (merged.seawaterInletTempC !== undefined) {
      assertFinite(merged.seawaterInletTempC, 'seawaterInletTempC');
      db.siteConditions.seawaterTemperatureC.design = merged.seawaterInletTempC;
      util.seawaterCoolingSystem.supplyTempC = merged.seawaterInletTempC;
    }
    // FIP-17: accept seawaterDeltaTC as an alias for the seawater cooling temperature rise.
    const swDeltaT = merged.seawaterDeltaTC ?? merged.seawaterCoolingDeltaTC ?? merged.seawaterMaxDeltaTC ?? util.seawaterCoolingSystem.blendedOutfallDeltaTC;
    assertPositiveFinite(swDeltaT, 'seawaterDeltaTC');
    const baseDeltaT = this._baselineDesignBasis.utilitiesAndElectrical.seawaterCoolingSystem.blendedOutfallDeltaTC;
    const swFlowScale = (powerScale * baseDeltaT) / swDeltaT;
    util.seawaterCoolingSystem.blendedOutfallDeltaTC = Number(swDeltaT.toFixed(2));
    util.seawaterCoolingSystem.orvHeatingFlowM3H = Number((this._baselineDesignBasis.utilitiesAndElectrical.seawaterCoolingSystem.orvHeatingFlowM3H * flowScale).toFixed(1));
    util.seawaterCoolingSystem.condenserFlowM3H = Number((this._baselineDesignBasis.utilitiesAndElectrical.seawaterCoolingSystem.condenserFlowM3H * swFlowScale).toFixed(1));
    util.seawaterCoolingSystem.totalFlowM3H = Number((util.seawaterCoolingSystem.orvHeatingFlowM3H + util.seawaterCoolingSystem.condenserFlowM3H).toFixed(1));

    const nh3KgH = merged.scrAmmoniaKgH !== undefined
      ? merged.scrAmmoniaKgH
      : Number((42.0 * gtgScale).toFixed(2));
    assertNonNegativeFinite(nh3KgH, 'scrAmmoniaKgH');
    const nh3Item = cc.plantChemicalsAndCatalysts.catalystsAndEmissions.find((c) => c.id === 'CHEM-SCR-02');
    if (nh3Item) {
      nh3Item.continuousMassFlowKgH = nh3KgH;
      nh3Item.annualConsumptionTonnesPerYear = Number(((nh3KgH * proj.designOperatingHoursPerYear) / 1000.0).toFixed(2));
    }

    const naoclItem = cc.plantChemicalsAndCatalysts.coolingAndUtilityChemicals.find((c) => c.id === 'CHEM-CW-01');
    if (naoclItem) {
      if (merged.naoclDosingPpm !== undefined) {
        assertPositiveFinite(merged.naoclDosingPpm, 'naoclDosingPpm');
        naoclItem.dosingRatePpm = merged.naoclDosingPpm;
      }
      naoclItem.continuousActiveChlorineKgH = Number(((util.seawaterCoolingSystem.totalFlowM3H * naoclItem.dosingRatePpm) / 1000.0).toFixed(2));
    }

    proj.name = `${proj.grossElectricalOutputMWe.toFixed(1)} MWe LNG Regasification & Combined Cycle Power Plant (CCPP)`;

    this.designBasis = db;
    this.chemicalCatalog = cc;
    this.appliedOverrides = merged;

    const balances = this.calculateMassAndEnergyBalances();
    const pipingCompliance = this.evaluatePipingCompliance();
    const psvs = this.sizeSafetyReliefValves();
    const pidSheets = this.generateAllPidSheets();

    return {
      success: this.overrideDiagnostics.unknownOverrideKeys.length === 0,
      appliedOverrides: Object.assign({}, this.appliedOverrides),
      overrideDiagnostics: this.overrideDiagnostics,
      designBasis: this.designBasis,
      chemicalCatalog: this.chemicalCatalog,
      balances,
      pipingCompliance,
      psvs,
      pidSheets
    };
  }

  /**
   * Alias for upgradeEngine(overrides) returning full recalculated engineering state.
   */
  recalculateWithOverrides(overrides = {}) {
    return this.upgradeEngine(overrides);
  }

  /**
   * Returns list of all 6 integrated LNG Regasification & CCPP units.
   */
  getUnitInventory() {
    const gtg = this.designBasis.ccppPowerBlock.gasTurbine.siteGrossOutputMWe;
    const stg = this.designBasis.ccppPowerBlock.steamTurbine.grossElectricalOutputMWe;
    return [
      { id: 'U-100', name: 'LNG Unloading, Cryogenic Storage & BOG Recondensation', pids: ['PID-1001'], area: 'LNG Storage & BOG' },
      { id: 'U-200', name: 'High-Pressure LNG Pumping, ORV/SCV Regasification & Odorization', pids: ['PID-2001'], area: 'HP Regasification' },
      { id: 'U-300', name: 'GTG Fuel Gas Filtration, Superheating & Pressure Regulation', pids: ['PID-3001'], area: 'Fuel Conditioning' },
      { id: 'U-400', name: `Gas Turbine Generator (${gtg.toFixed(2)} MWe) & Dual-Pressure HRSG with SCR`, pids: ['PID-4001'], area: 'GTG & HRSG' },
      { id: 'U-500', name: `Steam Turbine Generator (${stg.toFixed(2)} MWe), Condenser & Deaerator/BFW`, pids: ['PID-5001'], area: 'STG & BFW Cycle' },
      { id: 'U-600', name: 'Seawater Cooling, Demin Water, Air/N2 & Dual Cold/Warm Flare', pids: ['PID-6001'], area: 'Utilities & Flare' }
    ];
  }

  /**
   * Computes rigorous coupled mass, molar, energy, regasification, GTG, HRSG, and STG balances.
   */
  calculateMassAndEnergyBalances() {
    const project = this.designBasis.project;
    const lngFeed = this.designBasis.lngFeedAndStorage;
    const regas = this.designBasis.regasificationAndFuelConditioning;
    const ccpp = this.designBasis.ccppPowerBlock;
    const swSys = this.designBasis.utilitiesAndElectrical.seawaterCoolingSystem;

    const lngMassFlowKgH = project.lngSendoutMassFlowKgH; // 5,220.0 kg/h baseline
    const lngSendoutTonnesH = lngMassFlowKgH / 1000.0; // 5.220 t/h baseline
    const bogRecycleKgH = lngFeed.bogNormalFlowKgH; // 468.75 kg/h
    const odorantThtKgH = regas.odorizationSystem.massDosingRateKgH; // 0.108 kg/h baseline
    const hpLngPressureBarg = regas.hpLngPressureBarg ?? 38.0;
    const vapOutletTempC = regas.vaporizerOutletTemperatureC !== undefined ? regas.vaporizerOutletTemperatureC : 20.0;
    const fuelInletBarg = regas.fuelGasConditioning.inletPressureBarg ?? 36.5;
    const fuelDeliveryBarg = regas.fuelGasConditioning.gtgDeliveryPressureBarg ?? 32.0;
    const fuelDeliveryTempC = regas.fuelGasConditioning.gtgDeliveryTemperatureC !== undefined ? regas.fuelGasConditioning.gtgDeliveryTemperatureC : 55.0;
    const hpSteamBarg = ccpp.hrsg.hpSteamPressureBarg ?? 45.0;
    const hpSteamTempC = ccpp.hrsg.hpSteamTemperatureC ?? 400.0;
    const lpSteamBarg = ccpp.hrsg.lpSteamPressureBarg ?? 4.5;
    const lpSteamTempC = ccpp.hrsg.lpSteamTemperatureC ?? 165.0;
    const swInletTempC = this.designBasis.siteConditions.seawaterTemperatureC.design;

    // 1. Regasification Vaporizer Sizing (ORV Duty + SCV Backup)
    const regasDuty = LngRegasVaporizers.calculateRegasDuty(lngSendoutTonnesH, lngFeed.storageTemperatureC + 2.0, vapOutletTempC, hpLngPressureBarg);
    this._orvDutyMWth = regasDuty.thermalDutyMW; // FIP-30a single source, reused by _eq P&ID sizing
    // FIP-30a: forward the real regas train conditions (inlet/outlet temps, HP sendout
    // pressure) into the ORV duty + sizing instead of the module defaults (-160/5/85).
    // Regas duty is single-sourced from this evaluation (design basis orvHeatingFlowM3H
    // and catalog P-6001A/B flows derive from the same duty x seawater dT relation).
    const orvSizing = LngRegasVaporizers.sizeOpenRackVaporizer({
      sendOutRateTonnesPerH: lngSendoutTonnesH,
      seawaterInletTempC: swInletTempC,
      maxSeawaterDeltaTC: 4.4,
      inletTempC: Number((lngFeed.storageTemperatureC + 2.5).toFixed(1)),
      outletTempC: vapOutletTempC,
      sendOutPressureBarg: hpLngPressureBarg
    });
    const scvSizing = LngRegasVaporizers.sizeSubmergedCombustionVaporizer({
      sendOutRateTonnesPerH: lngSendoutTonnesH,
      fuelGasLhvMJNm3: lngFeed.thermodynamicProperties.lowerHeatingValueMJNm3,
      scvThermalEfficiencyPercent: 98.0,
      inletTempC: Number((lngFeed.storageTemperatureC + 2.5).toFixed(1)),
      outletTempC: vapOutletTempC,
      sendOutPressureBarg: hpLngPressureBarg
    });

    // 2. Fuel Gas Conditioning & ISO 6976 Wobbe / Dew Point Superheat Evaluation
    const fuelCompIso = {
      CH4: lngFeed.compositionMolPercent.methane,
      C2H6: lngFeed.compositionMolPercent.ethane,
      C3H8: lngFeed.compositionMolPercent.propane,
      iC4H10: lngFeed.compositionMolPercent.isobutane,
      nC4H10: lngFeed.compositionMolPercent.n_butane,
      C5_PLUS: lngFeed.compositionMolPercent.pentane_plus,
      N2: lngFeed.compositionMolPercent.nitrogen
    };
    const conditionedFuelMassKgH = lngMassFlowKgH + odorantThtKgH;
    const fuelConditioning = FuelGasConditioningSystem.sizeConditioningPackage({
      compositionMolPct: fuelCompIso,
      massFlowKgH: conditionedFuelMassKgH,
      inletPressureBarg: fuelInletBarg,
      deliveryPressureBarg: fuelDeliveryBarg,
      inletTempC: vapOutletTempC,
      minRequiredSuperheatC: 28.0
    });
    // Mixture MW re-derived from the declared mol% composition on one element-mass basis
    // (C 12.011 / H 1.008 / O 15.999 / N 14.007 kg/kmol) shared with the section-6 combustion
    // closure (FIP-13); pentane_plus tracked as n-pentane C5H12 per ISO 6976 convention.
    const fuelSpecies = [
      { pct: lngFeed.compositionMolPercent.methane, nu: 2.0, c: 1.0, h: 4.0, n: 0.0 },
      { pct: lngFeed.compositionMolPercent.ethane, nu: 3.5, c: 2.0, h: 6.0, n: 0.0 },
      { pct: lngFeed.compositionMolPercent.propane, nu: 5.0, c: 3.0, h: 8.0, n: 0.0 },
      { pct: lngFeed.compositionMolPercent.isobutane, nu: 6.5, c: 4.0, h: 10.0, n: 0.0 },
      { pct: lngFeed.compositionMolPercent.n_butane, nu: 6.5, c: 4.0, h: 10.0, n: 0.0 },
      { pct: lngFeed.compositionMolPercent.pentane_plus, nu: 8.0, c: 5.0, h: 12.0, n: 0.0 },
      { pct: lngFeed.compositionMolPercent.nitrogen, nu: 0.0, c: 0.0, h: 0.0, n: 2.0 }
    ];
    const mwLng = fuelSpecies.reduce((a, s) => a + (s.pct / 100.0) * (s.c * 12.011 + s.h * 1.008 + s.n * 14.007), 0);
    const totalMolarFlowKmolH = lngMassFlowKgH / mwLng;
    const lhvMJKg = fuelConditioning.combustionProperties.lowerHeatingValueMJKg;
    const hhvMJKg = fuelConditioning.combustionProperties.higherHeatingValueMJKg;

    // 3. Gas Turbine Driver / Generator Evaluation (ISO 2314 LM2500+G4 DLE at site conditions)
    const gtEval = DriverGasTurbine.evaluateGasTurbineDriver({
      modelKey: 'LM2500_PLUS_G4',
      ambientTempC: this.designBasis.siteConditions.ambientTemperatureC.design,
      siteAltitudeM: this.designBasis.siteConditions.elevationM,
      inletLossMbar: 10.0,
      exhaustLossMbar: 25.0,
      fuelLhvKJkg: lhvMJKg * 1000.0
    });

    // 4. Steam Turbine Generator Evaluation (API 612 Condensing STG)
    const stgGrossPowerMWe = ccpp.steamTurbine.grossElectricalOutputMWe;
    const gtgGrossPowerMWe = ccpp.gasTurbine.siteGrossOutputMWe;
    const totalGrossPowerMWe = Number((gtgGrossPowerMWe + stgGrossPowerMWe).toFixed(2));
    const auxiliaryLoadMWe = project.auxiliaryParasiticLoadMWe;
    const netExportPowerMWe = Number((totalGrossPowerMWe - auxiliaryLoadMWe).toFixed(2));

    const stEval = DriverSteamTurbine.evaluateSteamTurbine({
      inletPressureBarg: hpSteamBarg,
      inletTempC: hpSteamTempC,
      exhaustPressureBara: ccpp.steamTurbine.condenserPressureBara ?? 0.08,
      shaftPowerKW: stgGrossPowerMWe * 1000.0,
      internalEfficiency: 0.825,
      mechanicalEfficiency: 0.975,
      turbineType: 'CONDENSING'
    });

    // 5. Multi-Pressure Steam & Condensate Network Balance
    // FIP-14 single source: HP generation is taken from the AP 612 driver evaluation of the
    // ST-5001 throttle flow (DriverSteamTurbine), overriding the design-basis generation
    // figure (declared cross-check value); back-written below so db + H&MB show one value.
    const hpSteamKgH = stEval.consumption.throttleSteamFlowKgH;
    const lpSteamKgH = ccpp.hrsg.lpSteamGenerationKgH;
    // FIP-13: declared HRSG generation re-derived from the BASELINE design-basis
    // figures scaled by STG output (independent of the driver evaluation and of the
    // back-write below, so repeat calls stay falsifiable). The steam-side closure
    // reconciles this declared generation against the DriverSteamTurbine throttle
    // consumption; a steam-condition override changes the driver figure but not the
    // declared figure, so the residual genuinely appears.
    const declaredStgScale = ccpp.steamTurbine.grossElectricalOutputMWe / this._baselineDesignBasis.ccppPowerBlock.steamTurbine.grossElectricalOutputMWe;
    const declaredHpSteamKgH = Number((this._baselineDesignBasis.ccppPowerBlock.hrsg.hpSteamGenerationKgH * declaredStgScale).toFixed(1));
    const declaredLpSteamKgH = Number((this._baselineDesignBasis.ccppPowerBlock.hrsg.lpSteamGenerationKgH * declaredStgScale).toFixed(1));
    const totalSteamGeneratedKgH = hpSteamKgH + lpSteamKgH;
    const blowdownKgH = Number(((declaredHpSteamKgH + declaredLpSteamKgH) * (ccpp.hrsg.continuousBlowdownPct ?? 2.0) / 100.0).toFixed(1));
    const totalBfwKgH = Number((totalSteamGeneratedKgH + blowdownKgH).toFixed(2));
    const heaterLpSteamKgH = Number((2245.0 * (lngMassFlowKgH / 5220.0)).toFixed(1));

    const steamNetwork = SteamCondensateBalance.evaluateNetworkBalance({
      producers: [
        { tag: 'HRSG-4001-HP', header: 'HP', flowKgH: hpSteamKgH },
        { tag: 'HRSG-4001-LP', header: 'LP', flowKgH: lpSteamKgH }
      ],
      consumers: [
        { tag: 'ST-5001', header: 'HP', flowKgH: hpSteamKgH },
        { tag: 'E-3001-FG-HEATER', header: 'LP', flowKgH: heaterLpSteamKgH }
      ],
      boilerBlowdownPercent: ccpp.hrsg.continuousBlowdownPct ?? 2.0,
      condensateReturnRatePercent: 98.0
    });

    // 6. Mass closure across independently derived streams (FIP-13).
    // Fuel side: in = regenerated LNG sendout + THT odorant (regas train meter, stream 212/203).
    // Out = design-basis GTG fuel demand ccpp.gasTurbine.fuelMassFlowKgH, an independent
    // declared combustion-side figure (5220.108 kg/h = 24.2 MWe x 10,627.6 kJ/kWh allocated
    // GTG heat rate / 49.27 MJ/kg; = project.fuelThermalInputLhvMWth 71.44 MWth basis).
    // Flue side: in = combustion air (F-4001) + fired fuel + SCR aqueous NH3 solution.
    // Out = atom-classed products recomputed from the actual composition stoichiometry
    // (CO2 from fuel carbon, H2O from fuel hydrogen, air N2, unreacted excess O2) plus SCR
    // NH3 depletion (19 wt% solution: carrier water vaporizes at the 340 degC duct, NH3-N to
    // N2, NH3-H plus inlet-air O2 to SCR H2O). CO2/H2O split is dropped into the stream table
    // (streams 402/403 component fields).
    // Steam side: in = declared HRSG generation + blowdown; out = ST-5001 throttle
    // (DriverSteamTurbine evaluation, FIP-14 single source) + LP draws (E-3001
    // superheater + DA-5001 pegging) + blowdown. See the closure side basis below.
    const fuelMassInKgH = Number((lngMassFlowKgH + odorantThtKgH).toFixed(4));
    const fuelMassOutKgH = Number(ccpp.gasTurbine.fuelMassFlowKgH.toFixed(4));
    // Element-mass set (kg/kmol, consistent across fuel MW, product MWs and air split):
    // C 12.011, H 1.008, O 15.999, N 14.007; air decomposed on the SAME element set
    // (0.21 O2 + 0.79 N2 by volume -> MW 28.85066) so the air in-term sums exactly to its
    // N2/O2 out-terms (a hard-coded 28.85 leaves a ~6 kg/h ghost in the FIP-13 closure).
    const airMwKgKmol = 0.21 * (2.0 * 15.999) + 0.79 * (2.0 * 14.007);
    const combustionAirKgH = ccpp.gasTurbine.airIntakeMassFlowKgH;
    const nh3Item = this.chemicalCatalog.plantChemicalsAndCatalysts.catalystsAndEmissions.find((c) => c.id === 'CHEM-SCR-02');
    const scrAmmoniaSolutionKgH = nh3Item ? nh3Item.continuousMassFlowKgH : 42.0;
    // 19 wt% aqueous NH3 (db HRSG emissionsControl): 0.19 x solution is active NH3 vapour
    // reacting over SCR (4NH3 + 4NO + O2 -> 4N2 + 6H2O, O ledger traced to inlet air);
    // the 0.81 carrier-water share vaporizes and leaves with the stack gas (118 degC stack).
    const nh3ActiveFraction = 0.19;
    const nh3ActiveKmolH = (scrAmmoniaSolutionKgH * nh3ActiveFraction) / (14.007 + 3.0 * 1.008);
    const airKmolH = combustionAirKgH / airMwKgKmol;
    const fuelKmolH = fuelMassOutKgH / mwLng;
    const sumC = fuelSpecies.reduce((a, s) => a + (s.pct / 100.0) * s.c, 0);
    const sumHHalf = fuelSpecies.reduce((a, s) => a + (s.pct / 100.0) * (s.h / 2.0), 0);
    const o2StoichKmolH = fuelKmolH * fuelSpecies.reduce((a, s) => a + (s.pct / 100.0) * s.nu, 0);
    const o2ConsumedByScrKmolH = nh3ActiveKmolH * 0.75; // 0.5 via thermal NOx formation + 0.25 at SCR
    const flueOut = {
      co2KgH: fuelKmolH * sumC * (12.011 + 2.0 * 15.999),               // fuel carbon -> CO2
      h2oFromFuelHydrogenKgH: fuelKmolH * sumHHalf * (2.0 * 1.008 + 15.999), // fuel hydrogen -> H2O
      n2FromAirKgH: airKmolH * 0.79 * (2.0 * 14.007),                   // inlet-air N2 pool (incl. NOx/SCR recycled N)
      n2FromFuelNitrogenKgH: fuelKmolH * (lngFeed.compositionMolPercent.nitrogen / 100.0) * (2.0 * 14.007), // inert fuel N2 passes through unburned
      o2UnreactedExcessKgH: (airKmolH * 0.21 - o2StoichKmolH - o2ConsumedByScrKmolH) * (2.0 * 15.999),
      n2FromNh3KgH: nh3ActiveKmolH * 0.5 * (2.0 * 14.007),              // NH3 nitrogen -> N2
      h2oFromScrReactionKgH: nh3ActiveKmolH * 1.5 * (2.0 * 1.008 + 15.999), // NH3 hydrogen + air O2 -> H2O
      nh3CarrierWaterVaporKgH: scrAmmoniaSolutionKgH * (1.0 - nh3ActiveFraction)
    };
    const flueGasMassInKgH = Number((combustionAirKgH + fuelMassOutKgH + scrAmmoniaSolutionKgH).toFixed(4));
    const flueGasMassOutKgH = Number(Object.values(flueOut).reduce((a, b) => a + b, 0).toFixed(3));
    // Stream-table CO2/H2O split (3 dp display rows, pre-SCR exhaust vs treated stack).
    const flueSplitStack = {
      co2KgH: Number(flueOut.co2KgH.toFixed(3)),
      h2oVaporKgH: Number((flueOut.h2oFromFuelHydrogenKgH + flueOut.h2oFromScrReactionKgH + flueOut.nh3CarrierWaterVaporKgH).toFixed(3)),
      n2KgH: Number((flueOut.n2FromAirKgH + flueOut.n2FromFuelNitrogenKgH + flueOut.n2FromNh3KgH).toFixed(3)),
      o2KgH: Number(flueOut.o2UnreactedExcessKgH.toFixed(3))
    };
    const flueSplitExhaust = {
      co2KgH: flueSplitStack.co2KgH,
      h2oVaporKgH: Number((flueOut.h2oFromFuelHydrogenKgH + scrAmmoniaSolutionKgH).toFixed(3)),
      n2KgH: Number(((airKmolH * 0.79 + fuelKmolH * (lngFeed.compositionMolPercent.nitrogen / 100.0)) * (2.0 * 14.007)).toFixed(3)),
      o2KgH: Number(((airKmolH * 0.21 - o2StoichKmolH) * (2.0 * 15.999)).toFixed(3))
    };
    // Steam-side closure boundary (FIP-13): in = declared HRSG generation (HP + LP,
    // baseline-derived above) + blowdown loss (% of declared generation). Out =
    // DriverSteamTurbine throttle consumption + LP draws (E-3001 heater + DA-5001
    // pegging split of declared LP) + the same blowdown loss. The LP split sums to
    // declared LP by definition of the split, and blowdown appears on both sides of
    // the BFW boundary; the independently checkable residual is therefore declared
    // HP generation vs driver throttle consumption (see basis text below).
    const steamCycleInKgH = Number((declaredHpSteamKgH + declaredLpSteamKgH + blowdownKgH).toFixed(2));
    const daPeggingSteamKgH = Number((declaredLpSteamKgH - heaterLpSteamKgH).toFixed(2));
    const steamCycleOutKgH = Number((stEval.consumption.throttleSteamFlowKgH + heaterLpSteamKgH + daPeggingSteamKgH + blowdownKgH).toFixed(2));

    // Closure evaluation via the exported pure helper (computeMassAndEnergyClosure);
    // isConserved is a REAL inequality |in - out| / in <= tolerance across the sides.
    const closure = computeMassAndEnergyClosure({
      sides: [
        {
          key: 'fuelSide',
          inKgH: { lngSendoutVaporized: lngMassFlowKgH, thtOdorantInjected: odorantThtKgH },
          outKgH: { conditionedFuelGasToGT303: fuelMassOutKgH },
          basis: 'Metered regas sendout + THT (in) vs declared GTG fuel demand ccpp.gasTurbine.fuelMassFlowKgH (out; baseline 5220.108 kg/h = 24.2 MWe x 10627.6 kJ/kWh / 49.27 MJ/kg, scaled by GTG output in upgradeEngine). Independently scaled figures: an inconsistent sendout/power override leaves a genuine residual here.'
        },
        {
          key: 'flueGasSide',
          inKgH: { combustionAir401: combustionAirKgH, conditionedFuel303: fuelMassOutKgH, scrAqueousAmmoniaInjection: scrAmmoniaSolutionKgH },
          outKgH: { co2ToStack: flueOut.co2KgH, h2oFromFuelHydrogen: flueOut.h2oFromFuelHydrogenKgH, n2FromAir: flueOut.n2FromAirKgH, n2FromFuelNitrogen: flueOut.n2FromFuelNitrogenKgH, o2UnreactedExcess: flueOut.o2UnreactedExcessKgH, n2FromNh3: flueOut.n2FromNh3KgH, h2oFromScrReaction: flueOut.h2oFromScrReactionKgH, nh3CarrierWaterVapor: flueOut.nh3CarrierWaterVaporKgH },
          basis: 'Stoichiometric combustion from actual composition (nu_i = C + H/4 per kmol fuel; element set C 12.011 / H 1.008 / O 15.999 / N 14.007) + SCR NH3 depletion ledger (4NH3 + 4NO + O2 -> 4N2 + 6H2O)'
        },
        {
          key: 'steamSide',
          inKgH: { declaredHpGeneration: declaredHpSteamKgH, declaredLpGeneration: declaredLpSteamKgH, hrsgContinuousBlowdownLoss: blowdownKgH },
          outKgH: { hpSteamToST5001: stEval.consumption.throttleSteamFlowKgH, lpSteamE3001Superheater: heaterLpSteamKgH, lpSteamDa5001Pegging: daPeggingSteamKgH, hrsgContinuousBlowdownLoss: blowdownKgH },
          basis: 'Declared HRSG generation (baseline figures x STG scale) + blowdown (% of declared) vs DriverSteamTurbine throttle consumption + E-3001/DA-5001 LP split + blowdown. Checkable residual: declared HP generation vs driver throttle flow (LP split and blowdown cancel by boundary definition, stated openly).'
        }
      ],
      // Tolerance is set by the rounding quanta of the published inputs, not tuned to
      // a case: driver throttle is integer kg/h (Math.round in DriverSteamTurbine)
      // and declared generation is published to 0.1 kg/h, so on ~4e4-1e5 kg/h flows
      // rounding alone contributes up to ~2.5e-5 relative (measured 4.7e-6 at the
      // 22 MW STG scale, 2.3e-5 at 4.4 MW). 1e-4 covers that quantum with margin
      // while genuine imbalances (negative probes: 1.9e-2..2.1e-1) still fail by
      // two orders of magnitude.
      closureTolerance: 1e-4
    });
    const closureDetail = closure.sides;

    // FIP-14: back-write the single-sourced HP steam / blowdown figures onto the working
    // design basis so design basis, dossier, catalog and H&MB share one consistent set.
    ccpp.hrsg.hpSteamGenerationKgH = hpSteamKgH;
    ccpp.steamTurbine.throttleSteamFlowKgH = hpSteamKgH;
    ccpp.steamTurbine.surfaceCondenserHeatDutyMWth = stEval.condenser.condenserHeatDutyMWth;
    ccpp.hrsg.continuousBlowdownFlowKgH = blowdownKgH;

    // Thermal & Efficiency Metrics
    const fuelLhvMWth = Number(((lngMassFlowKgH * lhvMJKg) / 3600.0).toFixed(2));
    const fuelHhvMWth = Number(((lngMassFlowKgH * hhvMJKg) / 3600.0).toFixed(2));
    const grossEfficiencyLhvPct = Number(((totalGrossPowerMWe / fuelLhvMWth) * 100.0).toFixed(2));
    const netEfficiencyLhvPct = Number(((netExportPowerMWe / fuelLhvMWth) * 100.0).toFixed(2));
    const grossHeatRateKJkWh = Number(((fuelLhvMWth * 3600.0) / totalGrossPowerMWe).toFixed(1));
    const netHeatRateKJkWh = Number(((fuelLhvMWth * 3600.0) / netExportPowerMWe).toFixed(1));

    // FIP-37 #4 (additive): margin from the driver's unrounded exhaust moisture;
    // falls back to the 1dp published field if the unrounded value is absent.
    const stMoistureUnrounded = stEval.exhaustQuality.moisturePercentageUnrounded;
    const stMoistureForMargin =
      typeof stMoistureUnrounded === 'number' && Number.isFinite(stMoistureUnrounded)
        ? stMoistureUnrounded
        : stEval.exhaustQuality.moisturePercentage;

    return {
      success: true,
      plantCapacity: {
        grossElectricalOutputMWe: totalGrossPowerMWe,
        gtgGrossOutputMWe: gtgGrossPowerMWe,
        stgGrossOutputMWe: stgGrossPowerMWe,
        auxiliaryParasiticLoadMWe: auxiliaryLoadMWe,
        netExportElectricalOutputMWe: netExportPowerMWe,
        fuelThermalInputLhvMWth: fuelLhvMWth,
        fuelThermalInputHhvMWth: fuelHhvMWth,
        grossEfficiencyLhvPct,
        netEfficiencyLhvPct,
        grossHeatRateKJkWh,
        netHeatRateKJkWh
      },
      lngAndRegasification: {
        lngSendoutMassFlowKgH: lngMassFlowKgH,
        lngSendoutTonnesH: lngSendoutTonnesH,
        lngMolarFlowKmolH: Number(totalMolarFlowKmolH.toFixed(2)),
        regasifiedVolumeFlowNm3H: project.regasifiedGasCapacityNm3H,
        regasifiedVolumeFlowSm3H: project.regasifiedGasCapacitySm3H,
        regasifiedVolumeFlowMMSCFD: project.regasifiedGasCapacityMMSCFD,
        bogInternalRecondensedKgH: bogRecycleKgH,
        odorantThtDosingKgH: odorantThtKgH,
        orvThermalDutyMWth: regasDuty.thermalDutyMW,
        orvSizing,
        scvSizing,
        fuelConditioning
      },
      powerBlockPerformance: {
        gasTurbine: Object.assign({}, gtEval, {
          siteAvailableCapabilityMWe: gtEval.powerAndEfficiency.siteAvailablePowerMW,
          siteDispatchFactor: ccpp.gasTurbine.siteDispatchFactor,
          siteGrossOutputDerivedMWe: Number((gtEval.powerAndEfficiency.siteAvailablePowerMW * ccpp.gasTurbine.siteDispatchFactor).toFixed(2)),
          siteGrossDerivationNote: 'FIP-14 single application site: GTG site output = site capability 30.52 MWe (DriverGasTurbine.evaluateGasTurbineDriver, LM2500+G4, 32 C / 5 m elevation / 10+25 mbar losses / 49,270 kJ/kg LHV) x declared siteDispatchFactor 0.793 = 24.20236 MWe, rounded to 24.20 MWe. siteHeatRateLhvKJkWh 10,627.6 kJ/kWh is the GTG-allocated CCPP heat rate (71.44 MWth x 3600 / 24.2 MWe); driver stand-alone site heat rate = 9,241 kJ/kWh. Design fuel = 24.2 MWe x 10,627.6 kJ/kWh / 49.27 MJ/kg = 5,220.0 kg/h (= H&MB 5,220.108 kg/h incl. 0.108 kg/h THT).'
        }),
        steamTurbine: stEval,
        hrsg: {
          flueGasInletTempC: ccpp.gasTurbine.exhaustTemperatureC ?? 542.1,
          flueGasStackTempC: ccpp.hrsg.stackExitTemperatureC ?? 118.0,
          flueGasMassFlowKgH: flueGasMassOutKgH,
          totalHeatRecoveryMWth: ccpp.hrsg.totalHeatRecoveryDutyMWth,
          hpSteamKgH,
          hpSteamPressureBarg: hpSteamBarg,
          hpSteamTempC,
          lpSteamKgH,
          lpSteamPressureBarg: lpSteamBarg,
          lpSteamTempC,
          noxStackPpmvdVendorGuarantee: 8.2,
          noxStackPpmvdProvenance: 'vendor-guarantee-input (GT-4001 DLE combustor + HRSG-4001 SCR at 340 degC; OEM guarantee figure, not a measured value)',
          coStackPpmvdVendorGuarantee: 6.5,
          coStackPpmvdProvenance: 'vendor-guarantee-input (GT-4001 DLE combustor + HRSG-4001 CO catalyst; OEM guarantee figure, not a measured value)',
          noxStackPpmvd: 8.2,
          coStackPpmvd: 6.5
        },
        steamNetwork
      },
      purityAndComplianceChecks: {
        co2InLngPpmv: 18.0,
        h2sInLngPpmv: 0.8,
        waterInLngPpmv: 0.04,
        mercuryInLngUgNm3: 0.003,
        wobbeIndexMJNm3: fuelConditioning.combustionProperties.wobbeIndexMJNm3,
        fuelSuperheatMarginC: Number((fuelDeliveryTempC - fuelConditioning.thermalDewPointAnalysis.estimatedHcdpC).toFixed(1)),
        minRequiredSuperheatMarginC: 28.0,
        stgExhaustMoisturePct: stEval.exhaustQuality.moisturePercentage,
        stgExhaustMoistureUnroundedPct: stMoistureForMargin,
        api612MaxMoistureLimitPct: 12.0,
        // FIP-37 suspect #4 (additive): explicit API 612 moisture margin computed
        // from the driver's unrounded exhaust moisture (moisturePercentageUnrounded,
        // 1dp published field as fallback), so sub-0.05pp margins resolve to a
        // small nonzero value instead of the 0.0-at-published-precision artifact.
        api612MoistureMarginPct: Number((12.0 - stMoistureForMargin).toFixed(4)),
        api612MoistureMarginBasis:
          'api612MaxMoistureLimitPct - stgExhaustMoistureUnroundedPct (DriverSteamTurbine unrounded exhaust moisture, 4dp margin); falls back to the 1dp published moisture only if the unrounded value is absent',
        seawaterOutfallDeltaTC: swSys.blendedOutfallDeltaTC,
        maxPermissibleSeawaterDeltaTC: 5.0
      },
      massBalance: {
        totalLngMassInKgH: lngMassFlowKgH,
        odorantMassInKgH: odorantThtKgH,
        totalFuelGasMassOutKgH: fuelMassOutKgH,
        fuelGasRelativeError: closure.sides.fuelSide.relativeError,
        flueGasMassInKgH,
        flueGasMassOutKgH,
        flueGasRelativeError: closure.sides.flueGasSide.relativeError,
        steamCycleBfwInKgH: steamCycleInKgH,
        steamCycleOutKgH,
        steamCycleRelativeError: closure.sides.steamSide.relativeError,
        relativeError: closure.relativeError,
        isConserved: closure.isConserved,
        closureDetail: closure.sides,
        unavailableSides: closure.unavailableSides,
        closureTolerance: closure.closureTolerance
      },
      streams: this._buildStreamTable(
        lngMassFlowKgH,
        conditionedFuelMassKgH,
        combustionAirKgH,
        flueGasMassOutKgH,
        hpSteamKgH,
        lpSteamKgH,
        totalBfwKgH,
        blowdownKgH,
        mwLng,
        stEval.exhaustQuality.vaporQuality,
        { exhaust: flueSplitExhaust, stack: flueSplitStack }
      )
    };
  }

  _buildStreamTable(lngKgH, fuelKgH, airKgH, flueKgH, hpSteamKgH, lpSteamKgH, bfwKgH, blowdownKgH, mwLng = 17.5, stgVaporFrac = 0.88, flueSplitRows = null) {
    const gtExhaustKgH = Number((airKgH + fuelKgH).toFixed(3));
    const lngFeed = this.designBasis.lngFeedAndStorage;
    const regas = this.designBasis.regasificationAndFuelConditioning;
    const ccpp = this.designBasis.ccppPowerBlock;
    const swSys = this.designBasis.utilitiesAndElectrical.seawaterCoolingSystem;

    const storT = lngFeed.storageTemperatureC;
    const storP = lngFeed.storagePressureBarg;
    const hpLngP = regas.hpLngPressureBarg ?? 38.0;
    const vapOutT = regas.vaporizerOutletTemperatureC !== undefined ? regas.vaporizerOutletTemperatureC : 20.0;
    const fuelInP = regas.fuelGasConditioning.inletPressureBarg ?? 36.5;
    const fuelDelivP = regas.fuelGasConditioning.gtgDeliveryPressureBarg ?? 32.0;
    const fuelDelivT = regas.fuelGasConditioning.gtgDeliveryTemperatureC !== undefined ? regas.fuelGasConditioning.gtgDeliveryTemperatureC : 55.0;
    const hpSteamP = ccpp.hrsg.hpSteamPressureBarg ?? 45.0;
    const hpSteamT = ccpp.hrsg.hpSteamTemperatureC ?? 400.0;
    const lpSteamP = ccpp.hrsg.lpSteamPressureBarg ?? 4.5;
    const lpSteamT = ccpp.hrsg.lpSteamTemperatureC ?? 165.0;
    const swTempC = swSys.supplyTempC !== undefined ? swSys.supplyTempC : 25.0;
    const swMassKgH = Number(((swSys.totalFlowM3H ?? 4800.0) * 1025.0).toFixed(1));

    // FIP-30 stream namespaces: H&MB schedule streams carry the HMB- prefix
    // (streamId, e.g. HMB-102) while P&ID diamonds/lines carry SN- (e.g. SN-102
    // via _line). The numeric streamNo is retained for in-process scaling code,
    // but the two display namespaces can never collide: the same bare number
    // denotes different streams in the two documents (e.g. HMB-102 = tank BOG
    // to K-1001, SN-102 = LNG fill to Tank A).
    return [
      { streamNo: 101, name: 'LNG Marine/Tanker Unloading to TK-1001A/B', unit: 'U-100', phase: 'Liquid (Cryo)', tempC: storT, pressBarg: storP, massFlowKgH: lngKgH, mw: mwLng, vaporFrac: 0.0 },
      { streamNo: 102, name: 'Tank Boil-Off Gas (BOG) to K-1001', unit: 'U-100', phase: 'Vapor (Cryo)', tempC: -145.0, pressBarg: 0.22, massFlowKgH: lngFeed.bogNormalFlowKgH, mw: 16.15, vaporFrac: 1.0 },
      { streamNo: 103, name: 'Compressed BOG to Recondenser V-1002', unit: 'U-100', phase: 'Vapor', tempC: -48.0, pressBarg: 8.5, massFlowKgH: lngFeed.bogNormalFlowKgH, mw: 16.15, vaporFrac: 1.0 },
      { streamNo: 104, name: 'In-Tank Pump P-1001A Subcooled LNG Discharge', unit: 'U-100', phase: 'Liquid (Cryo)', tempC: Number((storT + 0.8).toFixed(1)), pressBarg: 8.5, massFlowKgH: lngKgH, mw: mwLng, vaporFrac: 0.0 },
      { streamNo: 201, name: 'HP Booster Pump P-2001A Cryogenic LNG to ORV', unit: 'U-200', phase: 'Supercritical/Liquid', tempC: Number((storT + 2.5).toFixed(1)), pressBarg: hpLngP, massFlowKgH: lngKgH, mw: mwLng, vaporFrac: 0.0 },
      { streamNo: 202, name: 'ORV E-2001A Regasified Natural Gas Outlet', unit: 'U-200', phase: 'Vapor', tempC: vapOutT, pressBarg: Number((hpLngP - 1.0).toFixed(2)), massFlowKgH: lngKgH, mw: mwLng, vaporFrac: 1.0 },
      { streamNo: 203, name: 'Odorized Natural Gas Sendout from M-2001', unit: 'U-200', phase: 'Vapor', tempC: vapOutT, pressBarg: fuelInP, massFlowKgH: fuelKgH, mw: mwLng, vaporFrac: 1.0 },
      { streamNo: 301, name: 'Filtered Gas from Coalescer F-3001A', unit: 'U-300', phase: 'Vapor', tempC: Number((vapOutT - 0.2).toFixed(1)), pressBarg: Number((fuelInP - 0.3).toFixed(2)), massFlowKgH: fuelKgH, mw: mwLng, vaporFrac: 1.0 },
      { streamNo: 302, name: 'Superheated GTG Fuel Gas from E-3001', unit: 'U-300', phase: 'Vapor', tempC: Number((fuelDelivT + 2.2).toFixed(1)), pressBarg: Number((fuelInP - 0.7).toFixed(2)), massFlowKgH: fuelKgH, mw: mwLng, vaporFrac: 1.0 },
      { streamNo: 303, name: 'Regulated Clean Fuel Gas to GT-4001 Skid', unit: 'U-300', phase: 'Vapor', tempC: fuelDelivT, pressBarg: fuelDelivP, massFlowKgH: fuelKgH, mw: mwLng, vaporFrac: 1.0 },
      { streamNo: 401, name: 'Filtered Ambient Combustion Air to GT-4001', unit: 'U-400', phase: 'Gas', tempC: this.designBasis.siteConditions.ambientTemperatureC.design, pressBarg: 0.0, massFlowKgH: airKgH, mw: 28.85, vaporFrac: 1.0 },
      { streamNo: 402, name: 'GT-4001 Exhaust Flue Gas to HRSG-4001', unit: 'U-400', phase: 'Gas', tempC: 542.1, pressBarg: 0.025, massFlowKgH: gtExhaustKgH, mw: 28.42, vaporFrac: 1.0, ...(flueSplitRows ? flueSplitRows.exhaust : {}) },
      { streamNo: 403, name: 'Treated Stack Flue Gas at STK-4001 (<9 ppm NOx)', unit: 'U-400', phase: 'Gas', tempC: 118.0, pressBarg: 0.0, massFlowKgH: flueKgH, mw: 28.41, vaporFrac: 1.0, ...(flueSplitRows ? flueSplitRows.stack : {}) },
      { streamNo: 404, name: 'HP Superheated Main Steam to ST-5001', unit: 'U-400', phase: 'Steam', tempC: hpSteamT, pressBarg: hpSteamP, massFlowKgH: hpSteamKgH, mw: 18.015, vaporFrac: 1.0 },
      { streamNo: 405, name: 'LP Process & Pegging Steam to DA-5001 / E-3001', unit: 'U-400', phase: 'Steam', tempC: lpSteamT, pressBarg: lpSteamP, massFlowKgH: lpSteamKgH, mw: 18.015, vaporFrac: 1.0 },
      { streamNo: 501, name: 'ST-5001 Wet Exhaust Steam to Condenser E-5001', unit: 'U-500', phase: 'Two-Phase Steam', tempC: 41.5, pressBarg: -0.933, massFlowKgH: hpSteamKgH, mw: 18.015, vaporFrac: stgVaporFrac },
      { streamNo: 502, name: 'Vacuum Condensate from P-5001A to Deaerator', unit: 'U-500', phase: 'Liquid', tempC: 42.0, pressBarg: lpSteamP, massFlowKgH: hpSteamKgH, mw: 18.015, vaporFrac: 0.0 },
      { streamNo: 503, name: 'High-Pressure Deaerated BFW from P-5002A to HRSG', unit: 'U-500', phase: 'Liquid', tempC: 108.0, pressBarg: Number((hpSteamP + 10.0).toFixed(1)), massFlowKgH: bfwKgH, mw: 18.015, vaporFrac: 0.0 },
      { streamNo: 601, name: 'Seawater Intake Supply from P-6001A/B', unit: 'U-600', phase: 'Liquid', tempC: swTempC, pressBarg: 4.5, massFlowKgH: swMassKgH, mw: 18.6, vaporFrac: 0.0 },
      { streamNo: 602, name: 'Demineralized Water Makeup from PKG-6002', unit: 'U-600', phase: 'Liquid', tempC: swTempC, pressBarg: 3.5, massFlowKgH: blowdownKgH, mw: 18.015, vaporFrac: 0.0 }
    ].map((s) => ({ ...s, streamId: `HMB-${s.streamNo}` }));
  }

  /**
   * Evaluates ASME B31.3 / B31.1 piping wall thickness & hoop stress compliance.
   */
  evaluatePipingCompliance(classCode, nps, designPressureBarg, designTemperatureC) {
    if (!classCode) {
      return this.pipingSpec.pipingMaterialSpecification.lineClasses.map((cls) => {
        const defaultNps = cls.classCode === '150SW' ? 16 : cls.classCode === '600HS' ? 8 : 6;
        const p = cls.designPressureBarg ?? 19.6;
        const t = cls.designTemperatureRangeC ? cls.designTemperatureRangeC[1] : 65.0;
        return this.evaluatePipingCompliance(cls.classCode, defaultNps, p, t);
      });
    }

    const cls = this.pipingSpec.pipingMaterialSpecification.lineClasses.find((c) => c.classCode === classCode);
    if (!cls) throw new Error(`Unknown line class code: ${classCode}`);

    const allowableStressMPa = cls.allowableStressMPa ?? 137.0;
    const E = 1.0;
    const W = 1.0;
    const Y = getAsmeYFactor(cls.baseMetallurgy || 'A312', designTemperatureC);
    const corrosionAllowanceMm = cls.corrosionAllowanceMm ?? 0.0;

    const npsDimensions = {
      0.5: { od: 21.3, sch10s: 2.11, sch40: 2.77, sch80: 3.73, sch160: 4.78 },
      1: { od: 33.4, sch10s: 2.77, sch40: 3.38, sch80: 4.55, sch160: 6.35 },
      1.5: { od: 48.3, sch10s: 2.77, sch40: 3.68, sch80: 5.08, sch160: 7.14 },
      2: { od: 60.3, sch10s: 2.77, sch40: 3.91, sch80: 5.54, sch160: 8.74 },
      3: { od: 88.9, sch10s: 3.05, sch40: 5.49, sch80: 7.62, sch160: 11.13 },
      4: { od: 114.3, sch10s: 3.05, sch40: 6.02, sch80: 8.56, sch160: 13.49 },
      6: { od: 168.3, sch10s: 3.40, sch40: 7.11, sch80: 10.97, sch160: 18.26 },
      8: { od: 219.1, sch10s: 3.76, sch40: 8.18, sch80: 12.70, sch160: 23.01 },
      10: { od: 273.0, sch10s: 4.19, sch40: 9.27, sch80: 15.09, sch160: 28.58 },
      12: { od: 323.8, sch10s: 4.57, sch40: 10.31, sch80: 17.48, sch160: 33.32 },
      16: { od: 406.4, sch10s: 4.78, sch40: 12.70, sch80: 21.44, sch160: 40.49 },
      20: { od: 508.0, sch10s: 5.54, sch40: 15.09, sch80: 26.19, sch160: 50.01 }
    };

    const dims = npsDimensions[nps] || { od: nps * 25.4, sch10s: nps * 0.4, sch40: nps * 0.8, sch80: nps * 1.4, sch160: nps * 2.2 };
    const D = dims.od;
    const P = Math.max(0, designPressureBarg) * 0.1; // MPa
    const pressureDesignThickness = (P * D) / (2 * (allowableStressMPa * E * W + P * Y));
    const minRequiredThicknessMm = pressureDesignThickness + corrosionAllowanceMm;

    let selectedSchedule;
    let selectedNominalThickness;
    if (classCode.startsWith('600')) {
      if (nps <= 2) {
        selectedSchedule = 'Sch 160';
        selectedNominalThickness = dims.sch160;
      } else {
        selectedSchedule = classCode === '600L' ? 'Sch 80S' : 'Sch 80';
        selectedNominalThickness = dims.sch80;
      }
    } else if (classCode === '150SW' && nps >= 3) {
      selectedSchedule = 'Sch 10S';
      selectedNominalThickness = dims.sch10s || dims.sch40;
    } else if ((classCode === '300FG' || classCode === '150LS') && nps <= 2) {
      selectedSchedule = 'Sch 80';
      selectedNominalThickness = dims.sch80;
    } else {
      selectedSchedule = classCode.endsWith('L') ? 'Sch 40S' : 'Sch 40';
      selectedNominalThickness = dims.sch40;
    }
    const actualMinThickness = selectedNominalThickness * 0.875;

    const isPressureWithinClassRating = designPressureBarg <= cls.designPressureBarg;
    const isTemperatureWithinClassRange = !Array.isArray(cls.designTemperatureRangeC) || (
      designTemperatureC >= cls.designTemperatureRangeC[0] &&
      designTemperatureC <= cls.designTemperatureRangeC[1]
    );

    return {
      classCode,
      nps,
      selectedSchedule,
      outerDiameterMm: D,
      designPressureBarg,
      designTemperatureC,
      baseMetallurgy: cls.baseMetallurgy,
      allowableStressMPa,
      yFactor: Y,
      pressureDesignThicknessMm: Number(pressureDesignThickness.toFixed(2)),
      minRequiredThicknessMm: Number(minRequiredThicknessMm.toFixed(2)),
      nominalThicknessMm: Number(selectedNominalThickness.toFixed(2)),
      actualMinThicknessMm: Number(actualMinThickness.toFixed(2)),
      isPressureWithinClassRating,
      isTemperatureWithinClassRange,
      isCompliant: actualMinThickness >= minRequiredThicknessMm && isPressureWithinClassRating && isTemperatureWithinClassRange
    };
  }

  /**
   * Sizes API 520 / API 521 / ASME Sec I safety relief valves across all 6 units
   * by invoking PsvApi520Api526Full.sizeGasVapor directly.
   */
  sizeSafetyReliefValves() {
    const project = this.designBasis.project;
    const lngFeed = this.designBasis.lngFeedAndStorage;
    const regas = this.designBasis.regasificationAndFuelConditioning;
    const ccpp = this.designBasis.ccppPowerBlock;
    const flowScale = project.lngSendoutMassFlowKgH / 5220.0;
    const hpSteamScale = ccpp.hrsg.hpSteamGenerationKgH / 36500.0;
    const totalSteamScale = (ccpp.hrsg.hpSteamGenerationKgH + ccpp.hrsg.lpSteamGenerationKgH) / 43000.0;
    const hpLngP = regas.hpLngPressureBarg ?? 38.0;
    const fuelDelivP = regas.fuelGasConditioning.gtgDeliveryPressureBarg ?? 32.0;
    const fuelDelivT = regas.fuelGasConditioning.gtgDeliveryTemperatureC !== undefined ? regas.fuelGasConditioning.gtgDeliveryTemperatureC : 55.0;
    const hpSteamP = ccpp.hrsg.hpSteamPressureBarg ?? 45.0;
    const hpSteamT = ccpp.hrsg.hpSteamTemperatureC ?? 400.0;

    const specs = [
      {
        tag: 'PSV-1001',
        unit: 'U-100',
        service: 'LNG Storage Tank TK-1001A/B Rollover & Fire Case Vapor Relief',
        setPressureBarg: lngFeed.storageDesignPressureBarg ?? 3.5,
        overpressurePercent: 21.0, // API 521 / NFPA 59A fire case
        backpressureBarg: 0.2,
        relievingTempC: Number((lngFeed.storageTemperatureC + 4.0).toFixed(1)),
        relievingRateKgH: 8500.0,
        molecularWeight: 16.2,
        compressibilityZ: 0.95,
        specificHeatRatioGamma: 1.30,
        phase: 'Cryogenic Vapor',
        fluid: 'Boil-Off Gas (MW=16.2)',
        flareDestination: 'Cold Dry Flare FL-6001 (SS304L Cryogenic Header)'
      },
      {
        tag: 'PSV-2001',
        unit: 'U-200',
        service: 'Open Rack Vaporizer E-2001A/B Blocked Outlet Thermal Expansion',
        // FIP-15 (fixed): PSV-2001 on L-2008-06-CS-300-IH, set 40.4 barg x 1.10 =
        // 44.44 barg accumulated. The compiler sets this Class 300FG segment's design
        // pressure to the PSV accumulation (capped by the 45.0 barg class rating), so
        // accumulated <= line design (44.44 <= 44.44) and <= ORV design 55.1 barg.
        setPressureBarg: 40.4,
        overpressurePercent: 10.0,
        backpressureBarg: 0.5,
        relievingTempC: -120.0,
        relievingRateKgH: Number((6500.0 * flowScale).toFixed(1)),
        molecularWeight: 17.5,
        compressibilityZ: 0.65,
        specificHeatRatioGamma: 1.35,
        phase: 'Supercritical Gas',
        fluid: 'Natural Gas (MW=17.50)',
        flareDestination: 'Cold Dry Flare FL-6001 (SS304L Cryogenic Header)'
      },
      {
        tag: 'PSV-3001',
        unit: 'U-300',
        service: 'GTG Fuel Gas Conditioning Scrubber V-3001 Blocked Outlet / PCV-3001 Fail-Open',
        // FIP-15 (fixed): PSV-3001 on L-3007-06-SS-300-H, set 40.9 barg x 1.10 =
        // 44.99 barg accumulated. The compiler sets this Class 300FG segment's design
        // pressure to the PSV accumulation (capped by the 45.0 barg class rating), so
        // accumulated <= line design (44.99 <= 44.99) and <= V-3001 design 45.0 barg.
        setPressureBarg: 40.9,
        overpressurePercent: 10.0,
        backpressureBarg: 0.5,
        relievingTempC: fuelDelivT,
        relievingRateKgH: Number((6200.0 * flowScale).toFixed(1)),
        molecularWeight: 17.5,
        compressibilityZ: 0.93,
        specificHeatRatioGamma: 1.30,
        phase: 'Gas',
        fluid: 'Odorized Fuel Gas (MW=17.50)',
        flareDestination: 'Warm Fuel Gas Flare FL-6002 (Carbon Steel Header)'
      },
      {
        tag: 'PSV-4001',
        unit: 'U-400',
        service: 'HRSG-4001 High-Pressure Steam Drum Overpressure (ASME Section I)',
        setPressureBarg: Number(Math.max(50.0, hpSteamP * 1.11).toFixed(1)),
        overpressurePercent: 3.0, // ASME BPVC Section I 3% accumulation
        backpressureBarg: 0.0,
        relievingTempC: Number((hpSteamT + 5.0).toFixed(1)),
        relievingRateKgH: Number((38000.0 * hpSteamScale).toFixed(1)),
        molecularWeight: 18.02,
        compressibilityZ: 0.94,
        specificHeatRatioGamma: 1.30,
        phase: 'Superheated Steam',
        fluid: 'HP Steam (MW=18.02)',
        flareDestination: 'Atmospheric Steam Vent Stack with Acoustic Silencer'
      },
      {
        tag: 'PSV-5001',
        unit: 'U-500',
        service: 'Deaerator DA-5001 LP Pegging Steam Regulator Fail-Open',
        setPressureBarg: 3.5,
        overpressurePercent: 10.0,
        backpressureBarg: 0.0,
        relievingTempC: 148.0,
        relievingRateKgH: Number((7200.0 * totalSteamScale).toFixed(1)),
        molecularWeight: 18.02,
        compressibilityZ: 0.97,
        specificHeatRatioGamma: 1.31,
        phase: 'Saturated Steam',
        fluid: 'LP Steam (MW=18.02)',
        flareDestination: 'Atmospheric Safe Roof Steam Vent'
      }
    ];

    return specs.map((spec) => {
      const sizing = PsvApi520Api526Full.sizeGasVapor({
        reliefRateKgH: spec.relievingRateKgH,
        setPressureBarg: spec.setPressureBarg,
        overpressurePercent: spec.overpressurePercent,
        backpressureBarg: spec.backpressureBarg,
        relievingTempC: spec.relievingTempC,
        molecularWeight: spec.molecularWeight,
        compressibilityZ: spec.compressibilityZ,
        specificHeatRatioGamma: spec.specificHeatRatioGamma
      });

      return {
        tag: spec.tag,
        unit: spec.unit,
        service: spec.service,
        setPressureBarg: spec.setPressureBarg,
        overpressurePercent: spec.overpressurePercent,
        relievingPressureBarg: sizing.relievingPressureBarg,
        relievingTempC: spec.relievingTempC,
        relievingRateKgH: spec.relievingRateKgH,
        ratedCapacityKgH: sizing.ratedCapacityKgH,
        phase: spec.phase,
        fluid: spec.fluid,
        kb: sizing.deratingKb,
        kd: 0.975,
        requiredAreaMm2: sizing.requiredAreaMm2,
        selectedOrifice: `${sizing.selectedOrifice} (${sizing.selectedOrificeAreaMm2} mm2)`,
        selectedAreaMm2: sizing.selectedOrificeAreaMm2,
        flangeSizeInOutNps: `${sizing.recommendedFlangeInletNps}" x ${sizing.recommendedFlangeOutletNps}"`,
        flareDestination: spec.flareDestination
      };
    });
  }

  /**
   * Generates all 6 multi-sheet ISA-5.1 P&IDs for the LNG-to-Power CCPP Complex.
   */
  generateAllPidSheets() {
    const pidEngine = new PIDEngine();
    const sheets = [];
    const gtgMW = this.designBasis.ccppPowerBlock.gasTurbine.siteGrossOutputMWe;
    const stgMW = this.designBasis.ccppPowerBlock.steamTurbine.grossElectricalOutputMWe;

    const sheetDefs = [
      { unit: 'U-100', sheetNo: 1, title: 'Unit 100 - LNG Unloading, Cryogenic Storage & BOG Recondensation', area: 'LNG Storage & BOG', configFn: () => this._buildUnit100Config() },
      { unit: 'U-200', sheetNo: 2, title: 'Unit 200 - HP LNG Pumping, ORV/SCV Regasification & Odorization', area: 'HP Regasification', configFn: () => this._buildUnit200Config() },
      { unit: 'U-300', sheetNo: 3, title: 'Unit 300 - GTG Fuel Gas Filtration, Superheating & Regulation', area: 'Fuel Conditioning', configFn: () => this._buildUnit300Config() },
      { unit: 'U-400', sheetNo: 4, title: `Unit 400 - Gas Turbine Generator (${gtgMW.toFixed(2)} MWe) & HRSG with SCR`, area: 'GTG & HRSG', configFn: () => this._buildUnit400Config() },
      { unit: 'U-500', sheetNo: 5, title: `Unit 500 - Steam Turbine Generator (${stgMW.toFixed(2)} MWe), Condenser & BFW`, area: 'STG & BFW Cycle', configFn: () => this._buildUnit500Config() },
      { unit: 'U-600', sheetNo: 6, title: 'Unit 600 - Plant Utilities, Seawater Cooling & Dual Flare Network', area: 'Utilities & Flare', configFn: () => this._buildUnit600Config() }
    ];

    for (const def of sheetDefs) {
      const config = def.configFn();
      const pidResult = pidEngine.createPID(config);
      sheets.push({
        unit: def.unit,
        sheetNumber: def.sheetNo,
        title: def.title,
        area: def.area,
        success: pidResult.success,
        equipmentCount: config.areas.reduce((acc, a) => acc + (a.equipment ? a.equipment.length : 0), 0),
        lineCount: config.lines.length,
        instrumentCount: config.instruments ? config.instruments.length : 0,
        valveCount: config.valves ? config.valves.length : 0,
        svg: pidResult.sheets[0] ? pidResult.sheets[0].svg : null,
        layout: pidResult.layout,
        schedule: pidResult.schedule,
        validation: pidResult.validation,
        routingReport: pidResult.routingReport
      });
    }

    return sheets;
  }

  _buildUnit100Config() {
    const lngTph = Number((this.designBasis.project.lngSendoutMassFlowKgH / 1000.0).toFixed(2));
    const halfTph = Number((lngTph / 2.0).toFixed(2));
    const storT = this.designBasis.lngFeedAndStorage.storageTemperatureC;
    const storP = this.designBasis.lngFeedAndStorage.storagePressureBarg;
    const bogTph = Number((this.designBasis.lngFeedAndStorage.bogNormalFlowKgH / 1000.0).toFixed(2));
    const pkgTag = this.designBasis.project.grossElectricalOutputMWe !== 33.0
      ? `CCPP-${this.designBasis.project.grossElectricalOutputMWe.toFixed(1)}MW-U100`
      : 'CCPP-33MW-U100';
    return {
      project: { name: 'Unit 100 - LNG Unloading, Storage & BOG Recondensation', number: pkgTag, revision: '0', date: '2026-11-18' },
      areas: [
        {
          id: 'A-100',
          name: 'Cryogenic LNG Receiving, 2x5000 m3 Storage, In-Tank Pumping & BOG Recondensation',
          order: 1,
          notes: [
            `Cryogenic unloading arm LA-1001 transfers LNG (${storT} °C) from SSLNG carrier / ISO bay BL-1000 into tanks TK-1001A/B (2 x 5,000 m3).`,
            'In-tank submerged pumps P-1001A/B (API 610 VS6) discharge subcooled LNG at 8.5 barg to BOG recondenser V-1002 and Unit 200 (BL-1001).',
            `Boil-off gas (${this.designBasis.lngFeedAndStorage.bogNormalFlowKgH} kg/h) is compressed by K-1001 to 8.5 barg and 100% recondensed in V-1002.`
          ],
          equipment: [
            this._eq('BL-1000', 'battery_limit', 'SSLNG Marine Jetty / ISO Unloading Manifold', { right: [['N1', 0]] }, [], ['N1'], [], { fromUnit: 'SSLNG JETTY', fromDwg: 'PID-JETTY-001', streamNumber: 101 }),
            this._eq('LA-1001', 'loading_arm', 'Cryogenic Articulated Marine Unloading Arm (PERC)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
            this._eq('TK-1001A', 'storage_tank', 'Cryogenic LNG Storage Tank A (5,000 m3, 9% Ni)', { left: [['N1', 0]], right: [['N2', 0]], top: [['N3', 0]] }, ['N1'], ['N2'], ['N3']),
            this._eq('TK-1001B', 'storage_tank', 'Cryogenic LNG Storage Tank B (5,000 m3, 9% Ni)', { left: [['N1', 0]], right: [['N2', 0]], top: [['N3', 0]] }, ['N1'], ['N2'], ['N3']),
            this._eq('K-1001', 'compressor', 'Cryogenic BOG Compressor (API 618, 8.5 barg)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
            this._eq('P-1001A', 'pump', 'In-Tank Submerged Cryogenic Pump A (Duty, 8.5 barg)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
            this._eq('P-1001B', 'pump', 'In-Tank Submerged Cryogenic Pump B (Standby, 8.5 barg)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
            this._eq('V-1002', 'vertical_separator', 'Cryogenic Packed BOG Recondenser Vessel', { left: [['N1', 0], ['N4', 0]], right: [['N2', 0], ['N5', 1]] }, ['N1', 'N4'], ['N2', 'N5'], []),
            this._eq('BL-1001', 'battery_limit', 'Subcooled LNG to Unit 200 HP Regasification', { left: [['N1', 0]] }, ['N1'], [], [], { toUnit: 'UNIT 200 REGAS', toDwg: 'PID-U200-001', streamNumber: 104 }),
            // FIP-30b: explicit recondensate return - V-1002 inlet streams 109/110 (5,220 kg/h pump
            // LNG) + 106 (468.75 kg/h BOG) balance against stream 111 sendout (5,220 kg/h) plus the
            // 468.75 kg/h recondensate returning to TK-1001A/B storage (tank net withdrawal basis).
            this._eq('BL-1012', 'battery_limit', 'Recondensate Return to TK-1001A/B Storage', { left: [['N1', 0]] }, ['N1'], [], [], { toUnit: 'TK-1001A/B LNG STORAGE', toDwg: 'PID-U100-001', streamNumber: 112 })
          ]
        }
      ],
      lines: [
        this._line('L-1001-08-SS-150-C', { tag: 'BL-1000', nozzle: 'N1' }, { tag: 'LA-1001', nozzle: 'N1' }, 8, 'Unloading LNG Supply', 'SS', '150', 'C', 6.0, storT, lngTph, 101),
        this._line('L-1002-08-SS-150-C', { tag: 'LA-1001', nozzle: 'N2' }, { tag: 'TK-1001A', nozzle: 'N1' }, 8, 'LNG Fill to Tank A', 'SS', '150', 'C', 3.5, storT, halfTph, 102),
        this._line('L-1003-08-SS-150-C', { tag: 'LA-1001', nozzle: 'N2' }, { tag: 'TK-1001B', nozzle: 'N1' }, 8, 'LNG Fill to Tank B', 'SS', '150', 'C', 3.5, storT, halfTph, 103),
        this._line('L-1004-06-SS-150-C', { tag: 'TK-1001A', nozzle: 'N3' }, { tag: 'K-1001', nozzle: 'N1' }, 6, 'Tank A Boil-Off Gas', 'SS', '150', 'C', storP, -145.0, Number((bogTph / 2).toFixed(2)), 104),
        this._line('L-1005-06-SS-150-C', { tag: 'TK-1001B', nozzle: 'N3' }, { tag: 'K-1001', nozzle: 'N1' }, 6, 'Tank B Boil-Off Gas', 'SS', '150', 'C', storP, -145.0, Number((bogTph / 2).toFixed(2)), 105),
        this._line('L-1006-04-SS-150-C', { tag: 'K-1001', nozzle: 'N2' }, { tag: 'V-1002', nozzle: 'N1' }, 4, 'Compressed BOG (8.5 barg)', 'SS', '150', 'C', 8.5, -48.0, bogTph, 106),
        this._line('L-1007-04-SS-150-C', { tag: 'TK-1001A', nozzle: 'N2' }, { tag: 'P-1001A', nozzle: 'N1' }, 4, 'LNG Suction Pump A', 'SS', '150', 'C', storP, storT, lngTph, 107),
        this._line('L-1008-04-SS-150-C', { tag: 'TK-1001B', nozzle: 'N2' }, { tag: 'P-1001B', nozzle: 'N1' }, 4, 'LNG Suction Pump B', 'SS', '150', 'C', storP, storT, 0.0, 108),
        this._line('L-1009-04-SS-150-C', { tag: 'P-1001A', nozzle: 'N2' }, { tag: 'V-1002', nozzle: 'N4' }, 4, 'Subcooled LNG A to Recondenser', 'SS', '150', 'C', 8.5, Number((storT + 0.8).toFixed(1)), lngTph, 109),
        this._line('L-1010-04-SS-150-C', { tag: 'P-1001B', nozzle: 'N2' }, { tag: 'V-1002', nozzle: 'N4' }, 4, 'Subcooled LNG B to Recondenser', 'SS', '150', 'C', 8.5, Number((storT + 0.8).toFixed(1)), 0.0, 110),
        this._line('L-1011-06-SS-150-C', { tag: 'V-1002', nozzle: 'N2' }, { tag: 'BL-1001', nozzle: 'N1' }, 6, 'Recondensed LNG to Unit 200', 'SS', '150', 'C', 8.2, Number((storT + 2.2).toFixed(1)), lngTph, 111),
        // FIP-30b: explicit recondensate return stream (BOG accounting closure at V-1002),
        // keeps stream 111 at the net pump-LNG basis; stream 112 mirrors stream 106 mass.
        this._line('L-1012-04-SS-150-C', { tag: 'V-1002', nozzle: 'N5' }, { tag: 'BL-1012', nozzle: 'N1' }, 4, 'Recondensate Return to TK-1001A/B Storage', 'SS', '150', 'C', 8.2, Number((storT + 2.2).toFixed(1)), bogTph, 112)
      ],
      valves: [
        this._valve('HV-1001A', 'manual', 'L-1001-08-SS-150-C', 'Unloading Arm Upstream Block', 'hand', null, 'LO', 8, 0.15),
        this._valve('ESDV-1001', 'xv', 'L-1001-08-SS-150-C', 'LNG Unloading Emergency Shutoff (SIL-3)', 'pneumatic-fc', null, 'FC', 8, 0.5),
        this._valve('HV-1001B', 'manual', 'L-1001-08-SS-150-C', 'Unloading Arm Downstream Block', 'hand', null, 'LO', 8, 0.8),
        this._valve('PSV-1001', 'psv', 'L-1004-06-SS-150-C', 'LNG Tank Dome Relief to Cold Flare', 'spring', this.designBasis.lngFeedAndStorage.storageDesignPressureBarg ?? 3.5, null, 6, 0.8),
        this._valve('NRV-1009', 'check', 'L-1009-04-SS-150-C', 'In-Tank Pump A Discharge Check Valve', 'none', null, 'NO', 4, 0.25),
        this._valve('HV-1009', 'manual', 'L-1009-04-SS-150-C', 'In-Tank Pump A Isolation Block Valve', 'hand', null, 'LO', 4, 0.7),
        this._valve('HV-1011A', 'manual', 'L-1011-06-SS-150-C', 'Recondenser Level Control Upstream Block', 'hand', null, 'LO', 6, 0.15),
        this._valve('LCV-1001', 'control', 'L-1011-06-SS-150-C', 'Recondenser Sump Level Control Valve', 'pneumatic-fc', null, 'FC', 6, 0.5),
        this._valve('HV-1011B', 'manual', 'L-1011-06-SS-150-C', 'Recondenser Level Control Downstream Block', 'hand', null, 'LO', 6, 0.8),
        this._valve('BSV-1011', 'bsv', 'L-1011-06-SS-150-C', 'Recondenser Cryogenic Drain Bleed Valve', 'hand', null, 'NC', 2, 0.92)
      ],
      instruments: [
        this._inst('LT-1001', 'LT', 'TK-1001A', 'Tank A Servo/Radar Level Gauge (SIL-3)', 'field'),
        this._inst('PT-1001', 'PT', 'TK-1001A', 'Tank A Dome Pressure Transmitter', 'field'),
        this._inst('PIC-1001', 'PIC', 'TK-1001A', 'Tank A BOG Pressure Controller', 'dcs'),
        this._inst('LT-1002', 'LT', 'V-1002', 'Recondenser Liquid Level Transmitter', 'field'),
        this._inst('LIC-1001', 'LIC', 'V-1002', 'Recondenser Liquid Level Controller', 'dcs')
      ],
      controlLoops: [
        { loopTag: 'LP-1001', type: 'feedback', sensorTag: 'LT-1002', controllerTag: 'LIC-1001', finalElementTag: 'LCV-1001' }
      ]
    };
  }

  _buildUnit200Config() {
    const lngTph = Number((this.designBasis.project.lngSendoutMassFlowKgH / 1000.0).toFixed(2));
    const storT = this.designBasis.lngFeedAndStorage.storageTemperatureC;
    const regas = this.designBasis.regasificationAndFuelConditioning;
    const hpLngP = regas.hpLngPressureBarg ?? 38.0;
    const vapOutT = regas.vaporizerOutletTemperatureC !== undefined ? regas.vaporizerOutletTemperatureC : 20.0;
    const fuelInP = regas.fuelGasConditioning.inletPressureBarg ?? 36.5;
    const swT = this.designBasis.siteConditions.seawaterTemperatureC.design;
    const orvSwTph = Number((this.designBasis.utilitiesAndElectrical.seawaterCoolingSystem.orvHeatingFlowM3H * 1.0).toFixed(1));
    const thtMg = regas.odorizationSystem.injectionRateMgNm3 ?? 15.0;
    const thtTph = Number((regas.odorizationSystem.massDosingRateKgH / 1000.0).toFixed(4));
    const pkgTag = this.designBasis.project.grossElectricalOutputMWe !== 33.0
      ? `CCPP-${this.designBasis.project.grossElectricalOutputMWe.toFixed(1)}MW-U200`
      : 'CCPP-33MW-U200';
    return {
      project: { name: 'Unit 200 - HP LNG Regasification, ORV/SCV & Odorization', number: pkgTag, revision: '0', date: '2026-11-18' },
      areas: [
        {
          id: 'A-200',
          name: 'HP Cryogenic Booster Pumping, Seawater ORV, Backup SCV & THT Odorization',
          order: 1,
          notes: [
            `HP cryogenic booster pumps P-2001A/B elevate LNG from 8.2 barg to ${hpLngP} barg.`,
            `Seawater-heated Open Rack Vaporizers E-2001A/B and backup SCV E-2002 vaporize ${lngTph} t/h LNG to ${vapOutT} °C.`,
            `THT odorant skid PKG-2001 injects ${thtMg} mg/Nm3 odorant; fiscal ultrasonic meter M-2001 measures sendout to Unit 300.`
          ],
          equipment: [
            this._eq('BL-2000', 'battery_limit', 'Subcooled LNG from Unit 100 Recondenser', { right: [['N1', 0]] }, [], ['N1'], [], { fromUnit: 'UNIT 100 STORAGE', fromDwg: 'PID-U100-001', streamNumber: 104 }),
            this._eq('P-2001A', 'pump', `HP Cryogenic LNG Booster Pump A (Duty, ${hpLngP} barg)`, { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
            this._eq('P-2001B', 'pump', `HP Cryogenic LNG Booster Pump B (Standby, ${hpLngP} barg)`, { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
            this._eq('BL-2002', 'battery_limit', 'Seawater Heating Supply from Unit 600', { right: [['N1', 0]] }, [], ['N1'], [], { fromUnit: 'UNIT 600 SW', fromDwg: 'PID-U600-001', streamNumber: 601 }),
            this._eq('E-2001A', 'heat_exchanger', 'Open Rack Vaporizer A (Duty, Al Star-Fin)', { left: [['N1', 0]], right: [['N2', 0]], bottom: [['N3', 0]] }, ['N1', 'N3'], ['N2'], []),
            this._eq('E-2001B', 'heat_exchanger', 'Open Rack Vaporizer B (Standby, Al Star-Fin)', { left: [['N1', 0]], right: [['N2', 0]], bottom: [['N3', 0]] }, ['N1', 'N3'], ['N2'], []),
            this._eq('E-2002', 'heater_treater', 'Water-Glycol / Submerged Combustion Backup Vaporizer', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
            this._eq('PKG-2001', 'manifold', `THT Odorant Injection Package (${thtMg} mg/Nm3 ISO 13734)`, { right: [['N1', 0]] }, [], ['N1'], []),
            this._eq('M-2001', 'meter_skid', 'Regasified Gas Custody Ultrasonic Metering Skid', { left: [['N1', 0], ['N3', 0]], right: [['N2', 0]] }, ['N1', 'N3'], ['N2'], []),
            this._eq('BL-2001', 'battery_limit', 'Odorized Natural Gas to Unit 300 Fuel Conditioning', { left: [['N1', 0]] }, ['N1'], [], [], { toUnit: 'UNIT 300 FUEL', toDwg: 'PID-U300-001', streamNumber: 203 })
          ]
        }
      ],
      lines: [
        this._line('L-2001-06-SS-600-C', { tag: 'BL-2000', nozzle: 'N1' }, { tag: 'P-2001A', nozzle: 'N1' }, 6, 'LNG Suction to Booster A', 'SS', '600', 'C', 8.2, Number((storT + 2.2).toFixed(1)), lngTph, 201),
        this._line('L-2002-06-SS-600-C', { tag: 'BL-2000', nozzle: 'N1' }, { tag: 'P-2001B', nozzle: 'N1' }, 6, 'LNG Suction to Booster B', 'SS', '600', 'C', 8.2, Number((storT + 2.2).toFixed(1)), 0.0, 202),
        this._line('L-2003-04-SS-600-C', { tag: 'P-2001A', nozzle: 'N2' }, { tag: 'E-2001A', nozzle: 'N1' }, 4, `HP LNG to ORV-A (${hpLngP} barg)`, 'SS', '600', 'C', hpLngP, Number((storT + 2.5).toFixed(1)), lngTph, 203),
        this._line('L-2004-04-SS-600-C', { tag: 'P-2001B', nozzle: 'N2' }, { tag: 'E-2001B', nozzle: 'N1' }, 4, `HP LNG to ORV-B (${hpLngP} barg)`, 'SS', '600', 'C', hpLngP, Number((storT + 2.5).toFixed(1)), 0.0, 204),
        this._line('L-2005-04-SS-600-C', { tag: 'P-2001B', nozzle: 'N2' }, { tag: 'E-2002', nozzle: 'N1' }, 4, 'HP LNG to Backup SCV', 'SS', '600', 'C', hpLngP, Number((storT + 2.5).toFixed(1)), 0.0, 205),
        this._line('L-2006-10-DS-150-O', { tag: 'BL-2002', nozzle: 'N1' }, { tag: 'E-2001A', nozzle: 'N3' }, 10, 'Seawater Heating to ORV-A', 'DS', '150', 'O', 4.5, swT, orvSwTph, 206),
        this._line('L-2007-10-DS-150-O', { tag: 'BL-2002', nozzle: 'N1' }, { tag: 'E-2001B', nozzle: 'N3' }, 10, 'Seawater Heating to ORV-B', 'DS', '150', 'O', 4.5, swT, 0.0, 207),
        this._line('L-2008-06-CS-300-IH', { tag: 'E-2001A', nozzle: 'N2' }, { tag: 'M-2001', nozzle: 'N1' }, 6, 'Regasified Gas from ORV-A', 'CS', '300', 'IH', Number((hpLngP - 1.0).toFixed(1)), vapOutT, lngTph, 208),
        this._line('L-2009-06-CS-300-IH', { tag: 'E-2001B', nozzle: 'N2' }, { tag: 'M-2001', nozzle: 'N1' }, 6, 'Regasified Gas from ORV-B', 'CS', '300', 'IH', Number((hpLngP - 1.0).toFixed(1)), vapOutT, 0.0, 209),
        this._line('L-2010-06-CS-300-IH', { tag: 'E-2002', nozzle: 'N2' }, { tag: 'M-2001', nozzle: 'N1' }, 6, 'Regasified Gas from SCV', 'CS', '300', 'IH', Number((hpLngP - 1.0).toFixed(1)), vapOutT, 0.0, 210),
        this._line('L-2011-01-SS-300-O', { tag: 'PKG-2001', nozzle: 'N1' }, { tag: 'M-2001', nozzle: 'N3' }, 1, 'THT Odorant Injection Line', 'SS', '300', 'O', hpLngP, swT, thtTph, 211),
        this._line('L-2012-06-CS-300-IH', { tag: 'M-2001', nozzle: 'N2' }, { tag: 'BL-2001', nozzle: 'N1' }, 6, 'Odorized Sendout Gas to Unit 300', 'CS', '300', 'IH', fuelInP, vapOutT, lngTph, 212)
      ],
      valves: [
        this._valve('NRV-2003', 'check', 'L-2003-04-SS-600-C', 'HP Booster Pump A Discharge Check Valve', 'none', null, 'NO', 4, 0.16),
        this._valve('FCV-2001', 'control', 'L-2003-04-SS-600-C', 'ORV-A Cryogenic LNG Feed Flow Control', 'pneumatic-fc', null, 'FC', 4, 0.5),
        this._valve('HV-2003B', 'manual', 'L-2003-04-SS-600-C', 'ORV-A Feed Downstream Block Valve', 'hand', null, 'LO', 4, 0.82),
        // FIP-15: set x 1.10 = 44.44 barg; compiler line design for L-2008 is governed
        // by this accumulation within the Class 300FG 45.0 barg rating (see PSV spec).
        this._valve('PSV-2001', 'psv', 'L-2008-06-CS-300-IH', 'ORV-A Tube Thermal Relief to Cold Flare', 'spring', 40.4, null, 4, 0.5),
        this._valve('HV-2012A', 'manual', 'L-2012-06-CS-300-IH', 'Sendout Emergency Isolation Upstream Block', 'hand', null, 'LO', 6, 0.15),
        this._valve('ESDV-2001', 'xv', 'L-2012-06-CS-300-IH', 'Low-Low Temp Brittle Fracture Trip Valve (SIL-3)', 'solenoid', null, 'FC', 6, 0.5),
        this._valve('HV-2012B', 'manual', 'L-2012-06-CS-300-IH', 'Sendout Emergency Isolation Downstream Block', 'hand', null, 'LO', 6, 0.8),
        this._valve('BSV-2012', 'bsv', 'L-2012-06-CS-300-IH', 'Sendout Header Bleed Valve', 'hand', null, 'NC', 2, 0.92)
      ],
      instruments: [
        this._inst('FT-2001', 'FT', 'M-2001', 'Sendout Fiscal Ultrasonic Flow Transmitter', 'field'),
        this._inst('FIC-2001', 'FIC', 'M-2001', 'Regasification Sendout Flow Controller', 'dcs'),
        this._inst('TT-2001', 'TT', 'E-2001A', 'ORV-A Gas Outlet Temperature Transmitter (SIL-3)', 'field'),
        this._inst('TIC-2001', 'TIC', 'E-2001A', 'ORV-A Outlet Temperature Controller', 'dcs')
      ],
      controlLoops: [
        { loopTag: 'LP-2001', type: 'feedback', sensorTag: 'FT-2001', controllerTag: 'FIC-2001', finalElementTag: 'FCV-2001' }
      ]
    };
  }

  _buildUnit300Config() {
    const lngTph = Number((this.designBasis.project.lngSendoutMassFlowKgH / 1000.0).toFixed(2));
    const regas = this.designBasis.regasificationAndFuelConditioning;
    const vapOutT = regas.vaporizerOutletTemperatureC !== undefined ? regas.vaporizerOutletTemperatureC : 20.0;
    const fuelInP = regas.fuelGasConditioning.inletPressureBarg ?? 36.5;
    const fuelDelivP = regas.fuelGasConditioning.gtgDeliveryPressureBarg ?? 32.0;
    const fuelDelivT = regas.fuelGasConditioning.gtgDeliveryTemperatureC !== undefined ? regas.fuelGasConditioning.gtgDeliveryTemperatureC : 55.0;
    const lpSteamP = this.designBasis.ccppPowerBlock.hrsg.lpSteamPressureBarg ?? 4.5;
    const lpSteamT = this.designBasis.ccppPowerBlock.hrsg.lpSteamTemperatureC ?? 165.0;
    const pkgTag = this.designBasis.project.grossElectricalOutputMWe !== 33.0
      ? `CCPP-${this.designBasis.project.grossElectricalOutputMWe.toFixed(1)}MW-U300`
      : 'CCPP-33MW-U300';
    return {
      project: { name: 'Unit 300 - GTG Fuel Gas Filtration, Superheating & Regulation', number: pkgTag, revision: '0', date: '2026-11-18' },
      areas: [
        {
          id: 'A-300',
          name: 'Coalescing Filtration, Dew-Point Superheating & JT Pressure Regulation',
          order: 1,
          notes: [
            'Duplex coalescing filters F-3001A/B remove 99.98% of aerosols/particulates >= 0.3 um.',
            `Indirect superheater E-3001 (heated by LP steam BL-3002 at ${lpSteamP} barg) heats fuel gas to ${fuelDelivT} °C.`,
            `Pressure control station PCV-3001 regulates GTG supply to ${fuelDelivP} barg (${fuelDelivT} °C) through V-3001 and M-3001.`
          ],
          equipment: [
            this._eq('BL-3000', 'battery_limit', 'Odorized Natural Gas from Unit 200', { right: [['N1', 0]] }, [], ['N1'], [], { fromUnit: 'UNIT 200 REGAS', fromDwg: 'PID-U200-001', streamNumber: 203 }),
            this._eq('F-3001A', 'filter_separator', 'Coalescing Filter Separator A (Duty, 0.3 um)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
            this._eq('F-3001B', 'filter_separator', 'Coalescing Filter Separator B (Standby, 0.3 um)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
            this._eq('BL-3002', 'battery_limit', 'LP Heating Steam Supply from Unit 400 HRSG', { right: [['N1', 0]] }, [], ['N1'], [], { fromUnit: 'UNIT 400 HRSG', fromDwg: 'PID-U400-001', streamNumber: 405 }),
            this._eq('E-3001', 'heat_exchanger', 'Fuel Gas Performance Superheater', { left: [['N1', 0]], right: [['N2', 0]], bottom: [['N3', 0]] }, ['N1', 'N3'], ['N2'], []),
            this._eq('V-3001', 'knockout_drum', 'GTG Fuel Gas Final Knockout Scrubber (SS316L)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
            this._eq('M-3001', 'meter_skid', 'GTG Fuel Gas Coriolis Mass Flow Meter Skid', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
            this._eq('BL-3001', 'battery_limit', 'Clean Superheated Fuel Gas to Unit 400 GT-4001', { left: [['N1', 0]] }, ['N1'], [], [], { toUnit: 'UNIT 400 GTG', toDwg: 'PID-U400-001', streamNumber: 303 })
          ]
        }
      ],
      lines: [
        this._line('L-3001-06-CS-300-IH', { tag: 'BL-3000', nozzle: 'N1' }, { tag: 'F-3001A', nozzle: 'N1' }, 6, 'Gas Inlet to Filter A', 'CS', '300', 'IH', fuelInP, vapOutT, lngTph, 301),
        this._line('L-3002-06-CS-300-IH', { tag: 'BL-3000', nozzle: 'N1' }, { tag: 'F-3001B', nozzle: 'N1' }, 6, 'Gas Inlet to Filter B', 'CS', '300', 'IH', fuelInP, vapOutT, 0.0, 302),
        this._line('L-3003-06-SS-300-IH', { tag: 'F-3001A', nozzle: 'N2' }, { tag: 'E-3001', nozzle: 'N1' }, 6, 'Filtered Gas A to Superheater', 'SS', '300', 'IH', Number((fuelInP - 0.3).toFixed(1)), Number((vapOutT - 0.2).toFixed(1)), lngTph, 303),
        this._line('L-3004-06-SS-300-IH', { tag: 'F-3001B', nozzle: 'N2' }, { tag: 'E-3001', nozzle: 'N1' }, 6, 'Filtered Gas B to Superheater', 'SS', '300', 'IH', Number((fuelInP - 0.3).toFixed(1)), Number((vapOutT - 0.2).toFixed(1)), 0.0, 304),
        this._line('L-3005-03-CS-150-H', { tag: 'BL-3002', nozzle: 'N1' }, { tag: 'E-3001', nozzle: 'N3' }, 3, 'LP Heating Steam to E-3001', 'CS', '150', 'H', lpSteamP, lpSteamT, Number((1.3 * (lngTph / 5.22)).toFixed(2)), 305),
        this._line('L-3006-06-SS-300-H', { tag: 'E-3001', nozzle: 'N2' }, { tag: 'V-3001', nozzle: 'N1' }, 6, `Superheated Fuel Gas (${fuelDelivT} °C)`, 'SS', '300', 'H', fuelDelivP, fuelDelivT, lngTph, 306),
        this._line('L-3007-06-SS-300-H', { tag: 'V-3001', nozzle: 'N2' }, { tag: 'M-3001', nozzle: 'N1' }, 6, 'Scrubbed Clean Fuel Gas', 'SS', '300', 'H', fuelDelivP, fuelDelivT, lngTph, 307),
        this._line('L-3008-06-SS-300-H', { tag: 'M-3001', nozzle: 'N2' }, { tag: 'BL-3001', nozzle: 'N1' }, 6, 'Metered Fuel Gas to GT-4001', 'SS', '300', 'H', fuelDelivP, fuelDelivT, lngTph, 308)
      ],
      valves: [
        this._valve('HV-3005A', 'manual', 'L-3005-03-CS-150-H', 'Superheater Steam Upstream Block', 'hand', null, 'LO', 3, 0.15),
        this._valve('TCV-3001', 'control', 'L-3005-03-CS-150-H', 'Fuel Gas Superheat Temp Control Valve', 'pneumatic-fc', null, 'FC', 3, 0.5),
        this._valve('HV-3005B', 'manual', 'L-3005-03-CS-150-H', 'Superheater Steam Downstream Block', 'hand', null, 'LO', 3, 0.8),
        this._valve('HV-3006A', 'manual', 'L-3006-06-SS-300-H', 'JT Pressure Control Upstream Block', 'hand', null, 'LO', 6, 0.15),
        this._valve('PCV-3001', 'control', 'L-3006-06-SS-300-H', `GTG Fuel Gas Pressure Regulating Valve (${fuelDelivP} barg)`, 'pneumatic-fc', null, 'FC', 6, 0.5),
        this._valve('HV-3006B', 'manual', 'L-3006-06-SS-300-H', 'JT Pressure Control Downstream Block', 'hand', null, 'LO', 6, 0.8),
        // FIP-15: set x 1.10 = 44.99 barg; compiler line design for L-3007 is governed
        // by this accumulation within the Class 300FG 45.0 barg rating (see PSV spec).
        this._valve('PSV-3001', 'psv', 'L-3007-06-SS-300-H', 'Fuel Scrubber Overpressure Relief to Warm Flare', 'spring', 40.9, null, 4, 0.5),
        this._valve('ESDV-3001', 'xv', 'L-3008-06-SS-300-H', 'GTG Fuel Gas Master Trip Shutoff Valve (SIL-3)', 'solenoid', null, 'FC', 6, 0.5),
        this._valve('BSV-3008', 'bsv', 'L-3008-06-SS-300-H', 'GTG Fuel Double-Block Vent Bleed Valve', 'hand', null, 'NC', 2, 0.88)
      ],
      instruments: [
        this._inst('TT-3001', 'TT', 'E-3001', 'Superheated Fuel Gas Outlet Temperature', 'field'),
        this._inst('TIC-3001', 'TIC', 'E-3001', 'Fuel Gas Superheat Controller (>28 °C Margin)', 'dcs'),
        this._inst('PT-3001', 'PT', 'V-3001', 'GTG Fuel Header Pressure Transmitter', 'field'),
        this._inst('PIC-3001', 'PIC', 'V-3001', 'GTG Fuel Header Pressure Controller', 'dcs'),
        this._inst('LT-3001', 'LT', 'V-3001', 'Scrubber High-High Condensate Level (SIL-2)', 'field')
      ],
      controlLoops: [
        { loopTag: 'LP-3001', type: 'feedback', sensorTag: 'TT-3001', controllerTag: 'TIC-3001', finalElementTag: 'TCV-3001' },
        { loopTag: 'LP-3002', type: 'feedback', sensorTag: 'PT-3001', controllerTag: 'PIC-3001', finalElementTag: 'PCV-3001' }
      ]
    };
  }

  _buildUnit400Config() {
    const ccpp = this.designBasis.ccppPowerBlock;
    const regas = this.designBasis.regasificationAndFuelConditioning;
    const lngTph = Number((this.designBasis.project.lngSendoutMassFlowKgH / 1000.0).toFixed(2));
    const gtgMW = ccpp.gasTurbine.siteGrossOutputMWe;
    const airTph = Number((ccpp.gasTurbine.airIntakeMassFlowKgH / 1000.0).toFixed(2));
    const exhaustTph = Number((airTph + lngTph).toFixed(2));
    const nh3Item = this.chemicalCatalog.plantChemicalsAndCatalysts.catalystsAndEmissions.find((c) => c.id === 'CHEM-SCR-02');
    const nh3KgH = nh3Item ? nh3Item.continuousMassFlowKgH : 42.0;
    const nh3Tph = Number((nh3KgH / 1000.0).toFixed(3));
    const flueTotalTph = Number((exhaustTph + nh3Tph).toFixed(2));
    const hpSteamTph = Number((ccpp.hrsg.hpSteamGenerationKgH / 1000.0).toFixed(2));
    const lpSteamTph = Number((ccpp.hrsg.lpSteamGenerationKgH / 1000.0).toFixed(2));
    const bfwTph = Number(((ccpp.hrsg.hpSteamGenerationKgH + ccpp.hrsg.lpSteamGenerationKgH + ccpp.hrsg.continuousBlowdownFlowKgH) / 1000.0).toFixed(2));
    const hpSteamP = ccpp.hrsg.hpSteamPressureBarg ?? 45.0;
    const hpSteamT = ccpp.hrsg.hpSteamTemperatureC ?? 400.0;
    const lpSteamP = ccpp.hrsg.lpSteamPressureBarg ?? 4.5;
    const lpSteamT = ccpp.hrsg.lpSteamTemperatureC ?? 165.0;
    const fuelDelivP = regas.fuelGasConditioning.gtgDeliveryPressureBarg ?? 32.0;
    const fuelDelivT = regas.fuelGasConditioning.gtgDeliveryTemperatureC !== undefined ? regas.fuelGasConditioning.gtgDeliveryTemperatureC : 55.0;
    const pkgTag = this.designBasis.project.grossElectricalOutputMWe !== 33.0
      ? `CCPP-${this.designBasis.project.grossElectricalOutputMWe.toFixed(1)}MW-U400`
      : 'CCPP-33MW-U400';

    return {
      project: { name: `Unit 400 - Gas Turbine Generator (${gtgMW.toFixed(2)} MWe) & HRSG with SCR`, number: pkgTag, revision: '0', date: '2026-11-18' },
      areas: [
        {
          id: 'A-400',
          name: `LM2500+G4 Aeroderivative GTG (${gtgMW.toFixed(2)} MWe), Dual-Pressure HRSG & SCR DeNOx`,
          order: 1,
          notes: [
            `Aeroderivative Gas Turbine GT-4001 (LM2500+G4 DLE) generates ${gtgMW.toFixed(2)} MWe at 11.0 kV from ${this.designBasis.project.lngSendoutMassFlowKgH.toFixed(1)} kg/h fuel gas.`,
            `Dual-pressure HRSG-4001 recovers ${ccpp.hrsg.totalHeatRecoveryDutyMWth} MWth from 542.1 °C exhaust to generate ${hpSteamTph} t/h HP steam (${hpSteamP} barg, ${hpSteamT} °C) and ${lpSteamTph} t/h LP steam.`,
            `Integrated SCR reactor SCR-4001 with 19 wt% aqueous NH3 dosing PKG-4001 (${nh3KgH} kg/h) reduces stack NOx at STK-4001 to <9 ppmvd.`
          ],
          equipment: [
            this._eq('F-4001', 'filter_separator', 'GT Pulse-Cleaned Self-Cleaning Air Intake Filter House', { right: [['N1', 0]] }, [], ['N1'], []),
            this._eq('BL-4000', 'battery_limit', 'Conditioned Fuel Gas from Unit 300', { right: [['N1', 0]] }, [], ['N1'], [], { fromUnit: 'UNIT 300 FUEL', fromDwg: 'PID-U300-001', streamNumber: 303 }),
            this._eq('GT-4001', 'compressor', `Gas Turbine Generator (LM2500+G4 DLE, ${gtgMW.toFixed(2)} MWe, 11 kV)`, { left: [['N1', 0]], bottom: [['N3', 0]], right: [['N2', 0]] }, ['N1', 'N3'], ['N2'], []),
            this._eq('HRSG-4001', 'heater_treater', `Dual-Pressure Unfired HRSG (${hpSteamTph} t/h HP, ${lpSteamTph} t/h LP)`, { left: [['N1', 0]], bottom: [['N2', 0]], right: [['N3', 0]] }, ['N1', 'N2'], ['N3'], []),
            this._eq('SCR-4001', 'filter_separator', 'SCR DeNOx & CO Catalyst Module (V2O5-WO3/TiO2)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
            this._eq('STK-4001', 'flare', 'HRSG Exhaust Stack with CEMS (118 °C, 35 m H)', { left: [['N1', 0]] }, ['N1'], [], []),
            this._eq('BL-4001', 'battery_limit', 'HP Superheated Main Steam to Unit 500 ST-5001', { left: [['N1', 0]] }, ['N1'], [], [], { toUnit: 'UNIT 500 STG', toDwg: 'PID-U500-001', streamNumber: 404 }),
            this._eq('BL-4002', 'battery_limit', 'LP Steam to Unit 500 Deaerator & Unit 300 Heater', { left: [['N1', 0]] }, ['N1'], [], [], { toUnit: 'UNIT 500 DA', toDwg: 'PID-U500-001', streamNumber: 405 }),
            this._eq('BL-4003', 'battery_limit', 'HP Deaerated BFW from Unit 500 P-5002A', { right: [['N1', 0]] }, [], ['N1'], [], { fromUnit: 'UNIT 500 BFW', fromDwg: 'PID-U500-001', streamNumber: 503 }),
            this._eq('PKG-4001', 'manifold', `19 wt% Aqueous Ammonia SCR Dosing Skid (${nh3KgH} kg/h)`, { right: [['N1', 0]] }, [], ['N1'], [])
          ]
        }
      ],
      lines: [
        this._line('L-4001-06-SS-300-H', { tag: 'BL-4000', nozzle: 'N1' }, { tag: 'GT-4001', nozzle: 'N1' }, 6, 'Clean Fuel Gas to GT-4001', 'SS', '300', 'H', fuelDelivP, fuelDelivT, lngTph, 401),
        this._line('L-4002-36-CS-150-O', { tag: 'F-4001', nozzle: 'N1' }, { tag: 'GT-4001', nozzle: 'N3' }, 36, 'Filtered Intake Air', 'CS', '150', 'O', 0.0, this.designBasis.siteConditions.ambientTemperatureC.design, airTph, 402),
        this._line('L-4003-36-CM-150-H', { tag: 'GT-4001', nozzle: 'N2' }, { tag: 'HRSG-4001', nozzle: 'N1' }, 36, 'GTG Exhaust Gas (542.1 °C)', 'CM', '150', 'H', 0.03, 542.1, exhaustTph, 403),
        this._line('L-4004-06-CS-600-H', { tag: 'BL-4003', nozzle: 'N1' }, { tag: 'HRSG-4001', nozzle: 'N2' }, 6, 'HP Deaerated BFW Supply', 'CS', '600', 'H', Number((hpSteamP + 10.0).toFixed(1)), 108.0, bfwTph, 404),
        this._line('L-4005-08-CM-600-H', { tag: 'HRSG-4001', nozzle: 'N3' }, { tag: 'BL-4001', nozzle: 'N1' }, 8, `HP Superheated Steam (${hpSteamP} barg, ${hpSteamT} °C)`, 'CM', '600', 'H', hpSteamP, hpSteamT, hpSteamTph, 405),
        this._line('L-4006-06-CS-150-H', { tag: 'HRSG-4001', nozzle: 'N3' }, { tag: 'BL-4002', nozzle: 'N1' }, 6, `LP Process Steam (${lpSteamP} barg, ${lpSteamT} °C)`, 'CS', '150', 'H', lpSteamP, lpSteamT, lpSteamTph, 406),
        this._line('L-4007-36-CM-150-H', { tag: 'HRSG-4001', nozzle: 'N3' }, { tag: 'SCR-4001', nozzle: 'N1' }, 36, 'Flue Gas to SCR Reactor (340 °C)', 'CM', '150', 'H', 0.02, 340.0, exhaustTph, 407),
        this._line('L-4008-02-SS-150-H', { tag: 'PKG-4001', nozzle: 'N1' }, { tag: 'SCR-4001', nozzle: 'N1' }, 2, 'Vaporized Ammonia to AIG', 'SS', '150', 'H', 3.5, 40.0, nh3Tph, 408),
        this._line('L-4009-36-CS-150-H', { tag: 'SCR-4001', nozzle: 'N2' }, { tag: 'STK-4001', nozzle: 'N1' }, 36, 'Treated Flue Gas to Stack (118 °C)', 'CS', '150', 'H', 0.01, 118.0, flueTotalTph, 409)
      ],
      valves: [
        this._valve('HV-4001A', 'manual', 'L-4001-06-SS-300-H', 'GTG Fuel Skid Inlet Isolation', 'hand', null, 'LO', 6, 0.2),
        this._valve('FCV-4001', 'control', 'L-4001-06-SS-300-H', 'GTG DLE Fuel Governor Throttle Valve', 'hydraulic', null, 'FC', 6, 0.6),
        this._valve('HV-4004A', 'manual', 'L-4004-06-CS-600-H', 'HRSG Drum Level Control Upstream Block', 'hand', null, 'LO', 6, 0.2),
        this._valve('LCV-4001', 'control', 'L-4004-06-CS-600-H', 'HRSG 3-Element Drum Level Control Valve', 'pneumatic-fc', null, 'FC', 6, 0.5),
        this._valve('HV-4004B', 'manual', 'L-4004-06-CS-600-H', 'HRSG Drum Level Control Downstream Block', 'hand', null, 'LO', 6, 0.8),
        this._valve('PSV-4001', 'psv', 'L-4005-08-CM-600-H', 'HRSG HP Steam Drum Safety Relief Valve', 'spring', Number(Math.max(50.0, hpSteamP * 1.11).toFixed(1)), null, 6, 0.3),
        this._valve('HV-4005', 'manual', 'L-4005-08-CM-600-H', 'Main Steam Non-Return & Stop Valve', 'motor', null, 'LO', 8, 0.7),
        this._valve('FCV-4002', 'control', 'L-4008-02-SS-150-H', 'SCR Ammonia Injection Flow Control Valve', 'pneumatic-fc', null, 'FC', 2, 0.5)
      ],
      instruments: [
        this._inst('LT-4001', 'LT', 'HRSG-4001', 'HRSG HP Steam Drum Level Transmitter', 'field'),
        this._inst('LIC-4001', 'LIC', 'HRSG-4001', 'HRSG 3-Element Drum Level Controller', 'dcs'),
        this._inst('PT-4001', 'PT', 'HRSG-4001', 'HP Superheater Outlet Steam Pressure', 'field'),
        this._inst('AT-4001', 'AT', 'STK-4001', 'Stack CEMS NOx/CO/O2 Analyzer (<9 ppmvd NOx)', 'dcs'),
        this._inst('AIC-4001', 'AIC', 'STK-4001', 'SCR DeNOx Ammonia Injection Controller', 'dcs')
      ],
      controlLoops: [
        { loopTag: 'LP-4001', type: 'feedback', sensorTag: 'LT-4001', controllerTag: 'LIC-4001', finalElementTag: 'LCV-4001' },
        { loopTag: 'LP-4002', type: 'feedback', sensorTag: 'AT-4001', controllerTag: 'AIC-4001', finalElementTag: 'FCV-4002' }
      ]
    };
  }

  _buildUnit500Config() {
    const ccpp = this.designBasis.ccppPowerBlock;
    const swSys = this.designBasis.utilitiesAndElectrical.seawaterCoolingSystem;
    const stgMW = ccpp.steamTurbine.grossElectricalOutputMWe;
    const grossMW = this.designBasis.project.grossElectricalOutputMWe;
    const hpSteamTph = Number((ccpp.hrsg.hpSteamGenerationKgH / 1000.0).toFixed(2));
    const lpMakeTph = Number(((ccpp.hrsg.lpSteamGenerationKgH + ccpp.hrsg.continuousBlowdownFlowKgH) / 1000.0).toFixed(2));
    const bfwTph = Number((hpSteamTph + lpMakeTph).toFixed(2));
    const hpSteamP = ccpp.hrsg.hpSteamPressureBarg ?? 45.0;
    const hpSteamT = ccpp.hrsg.hpSteamTemperatureC ?? 400.0;
    const lpSteamP = ccpp.hrsg.lpSteamPressureBarg ?? 4.5;
    const lpSteamT = ccpp.hrsg.lpSteamTemperatureC ?? 165.0;
    const swT = this.designBasis.siteConditions.seawaterTemperatureC.design;
    const swCondTph = Number((swSys.condenserFlowM3H).toFixed(1));
    const pkgTag = grossMW !== 33.0 ? `CCPP-${grossMW.toFixed(1)}MW-U500` : 'CCPP-33MW-U500';

    return {
      project: { name: `Unit 500 - Steam Turbine Generator (${stgMW.toFixed(2)} MWe), Condenser & BFW Cycle`, number: pkgTag, revision: '0', date: '2026-11-18' },
      areas: [
        {
          id: 'A-500',
          name: `API 612 Condensing STG (${stgMW.toFixed(2)} MWe), Vacuum Surface Condenser & Deaerator/BFW`,
          order: 1,
          notes: [
            `API 612 condensing steam turbine ST-5001 expands ${hpSteamTph} t/h HP steam (${hpSteamP} barg, ${hpSteamT} °C) to 0.080 bara generating ${stgMW.toFixed(2)} MWe (${grossMW.toFixed(2)} MWe total).`,
            'Titanium surface condenser E-5001 condenses exhaust steam against seawater cooling; CEP pumps P-5001A/B transfer condensate to Deaerator DA-5001.',
            `Deaerator DA-5001 (0.25 barg, 105 °C) strips O2 to <7 ppb; HP BFW pumps P-5002A/B return ${bfwTph} t/h feedwater at ${(hpSteamP + 10.0).toFixed(1)} barg to HRSG-4001.`
          ],
          equipment: [
            this._eq('BL-5000', 'battery_limit', 'HP Superheated Main Steam from Unit 400 HRSG', { right: [['N1', 0]] }, [], ['N1'], [], { fromUnit: 'UNIT 400 HRSG', fromDwg: 'PID-U400-001', streamNumber: 404 }),
            this._eq('ST-5001', 'stg', `Condensing Steam Turbine Generator (API 612, ${stgMW.toFixed(2)} MWe, 11 kV)`, { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
            this._eq('BL-5003', 'battery_limit', 'Seawater Cooling Supply from Unit 600', { right: [['N1', 0]] }, [], ['N1'], [], { fromUnit: 'UNIT 600 SW', fromDwg: 'PID-U600-001', streamNumber: 601 }),
            this._eq('E-5001', 'heat_exchanger', 'Vacuum Surface Condenser (0.08 bara, Ti Gr 2 Tubes)', { left: [['N1', 0]], right: [['N2', 0]], bottom: [['N3', 0]] }, ['N1', 'N3'], ['N2'], []),
            this._eq('P-5001A', 'pump', 'Condensate Extraction Pump A (Duty, API 610 VS6)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
            this._eq('P-5001B', 'pump', 'Condensate Extraction Pump B (Standby, API 610 VS6)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
            this._eq('BL-5002', 'battery_limit', 'LP Pegging Steam & Demin Makeup from U-400 / U-600', { right: [['N1', 0]] }, [], ['N1'], [], { fromUnit: 'UNIT 400 LP', fromDwg: 'PID-U400-001', streamNumber: 405 }),
            this._eq('DA-5001', 'horizontal_vessel', 'Spray-Tray Deaerator & BFW Storage Tank (105 °C, <7 ppb O2)', { left: [['N1', 0], ['N3', 0]], right: [['N2', 0]] }, ['N1', 'N3'], ['N2'], []),
            this._eq('P-5002A', 'pump', `HP Multistage Boiler Feedwater Pump A (Duty, ${(hpSteamP + 10.0).toFixed(0)} barg)`, { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
            this._eq('P-5002B', 'pump', `HP Multistage Boiler Feedwater Pump B (Standby, ${(hpSteamP + 10.0).toFixed(0)} barg)`, { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
            this._eq('BL-5001', 'battery_limit', 'HP Deaerated BFW to Unit 400 HRSG-4001', { left: [['N1', 0]] }, ['N1'], [], [], { toUnit: 'UNIT 400 HRSG', toDwg: 'PID-U400-001', streamNumber: 503 })
          ]
        }
      ],
      lines: [
        this._line('L-5001-08-CM-600-H', { tag: 'BL-5000', nozzle: 'N1' }, { tag: 'ST-5001', nozzle: 'N1' }, 8, 'HP Main Steam to ST-5001', 'CM', '600', 'H', hpSteamP, hpSteamT, hpSteamTph, 501),
        this._line('L-5002-24-CS-150-H', { tag: 'ST-5001', nozzle: 'N2' }, { tag: 'E-5001', nozzle: 'N1' }, 24, 'STG Vacuum Exhaust Steam (0.08 bara)', 'CS', '150', 'H', -0.933, 41.5, hpSteamTph, 502),
        this._line('L-5003-20-DS-150-O', { tag: 'BL-5003', nozzle: 'N1' }, { tag: 'E-5001', nozzle: 'N3' }, 20, 'Seawater Cooling to Condenser', 'DS', '150', 'O', 4.0, swT, swCondTph, 503),
        this._line('L-5004-04-CS-150-H', { tag: 'E-5001', nozzle: 'N2' }, { tag: 'P-5001A', nozzle: 'N1' }, 4, 'Hotwell Condensate Suction A', 'CS', '150', 'H', -0.933, 41.5, hpSteamTph, 504),
        this._line('L-5005-04-CS-150-H', { tag: 'E-5001', nozzle: 'N2' }, { tag: 'P-5001B', nozzle: 'N1' }, 4, 'Hotwell Condensate Suction B', 'CS', '150', 'H', -0.933, 41.5, 0.0, 505),
        this._line('L-5006-04-CS-150-H', { tag: 'P-5001A', nozzle: 'N2' }, { tag: 'DA-5001', nozzle: 'N1' }, 4, 'Condensate A to Deaerator', 'CS', '150', 'H', 5.0, 42.0, hpSteamTph, 506),
        this._line('L-5007-04-CS-150-H', { tag: 'P-5001B', nozzle: 'N2' }, { tag: 'DA-5001', nozzle: 'N1' }, 4, 'Condensate B to Deaerator', 'CS', '150', 'H', 5.0, 42.0, 0.0, 507),
        this._line('L-5008-06-CS-150-H', { tag: 'BL-5002', nozzle: 'N1' }, { tag: 'DA-5001', nozzle: 'N3' }, 6, 'LP Pegging Steam & Demin Makeup', 'CS', '150', 'H', lpSteamP, lpSteamT, lpMakeTph, 508),
        this._line('L-5009-06-CS-600-H', { tag: 'DA-5001', nozzle: 'N2' }, { tag: 'P-5002A', nozzle: 'N1' }, 6, 'Deaerated BFW Suction A', 'CS', '600', 'H', 0.25, 105.0, bfwTph, 509),
        this._line('L-5010-06-CS-600-H', { tag: 'DA-5001', nozzle: 'N2' }, { tag: 'P-5002B', nozzle: 'N1' }, 6, 'Deaerated BFW Suction B', 'CS', '600', 'H', 0.25, 105.0, 0.0, 510),
        this._line('L-5011-06-CS-600-H', { tag: 'P-5002A', nozzle: 'N2' }, { tag: 'BL-5001', nozzle: 'N1' }, 6, `HP BFW Discharge A (${(hpSteamP + 10.0).toFixed(0)} barg)`, 'CS', '600', 'H', Number((hpSteamP + 10.0).toFixed(1)), 108.0, bfwTph, 511),
        this._line('L-5012-06-CS-600-H', { tag: 'P-5002B', nozzle: 'N2' }, { tag: 'BL-5001', nozzle: 'N1' }, 6, `HP BFW Discharge B (${(hpSteamP + 10.0).toFixed(0)} barg)`, 'CS', '600', 'H', Number((hpSteamP + 10.0).toFixed(1)), 108.0, 0.0, 512)
      ],
      valves: [
        this._valve('ESDV-5001', 'xv', 'L-5001-08-CM-600-H', 'STG Main Steam Trip & Throttle Stop Valve (SIL-3)', 'hydraulic', null, 'FC', 8, 0.35),
        this._valve('FCV-5001', 'control', 'L-5001-08-CM-600-H', 'STG Electro-Hydraulic Governor Control Valve', 'hydraulic', null, 'FC', 8, 0.7),
        this._valve('NRV-5006', 'check', 'L-5006-04-CS-150-H', 'Condensate Pump A Discharge Check Valve', 'none', null, 'NO', 4, 0.25),
        this._valve('LCV-5001', 'control', 'L-5006-04-CS-150-H', 'Condenser Hotwell Level Control Valve', 'pneumatic-fc', null, 'FC', 4, 0.6),
        this._valve('PCV-5001', 'control', 'L-5008-06-CS-150-H', 'Deaerator Pegging Steam Pressure Control Valve', 'pneumatic-fc', null, 'FC', 6, 0.5),
        this._valve('PSV-5001', 'psv', 'L-5008-06-CS-150-H', 'Deaerator Shell Overpressure Relief Valve', 'spring', 3.5, null, 6, 0.8),
        this._valve('NRV-5011', 'check', 'L-5011-06-CS-600-H', 'HP BFW Pump A Discharge Check Valve', 'none', null, 'NO', 6, 0.3),
        this._valve('HV-5011', 'manual', 'L-5011-06-CS-600-H', 'HP BFW Pump A Discharge Block Valve', 'hand', null, 'LO', 6, 0.75)
      ],
      instruments: [
        this._inst('PT-5001', 'PT', 'E-5001', 'Surface Condenser Vacuum Pressure Transmitter', 'field'),
        this._inst('LT-5001', 'LT', 'E-5001', 'Condenser Hotwell Level Transmitter', 'field'),
        this._inst('LIC-5001', 'LIC', 'E-5001', 'Condenser Hotwell Level Controller', 'dcs'),
        this._inst('PT-5002', 'PT', 'DA-5001', 'Deaerator Dome Pressure Transmitter', 'field'),
        this._inst('PIC-5001', 'PIC', 'DA-5001', 'Deaerator Pegging Steam Pressure Controller', 'dcs')
      ],
      controlLoops: [
        { loopTag: 'LP-5001', type: 'feedback', sensorTag: 'LT-5001', controllerTag: 'LIC-5001', finalElementTag: 'LCV-5001' },
        { loopTag: 'LP-5002', type: 'feedback', sensorTag: 'PT-5002', controllerTag: 'PIC-5001', finalElementTag: 'PCV-5001' }
      ]
    };
  }

  _buildUnit600Config() {
    const swSys = this.designBasis.utilitiesAndElectrical.seawaterCoolingSystem;
    const swT = this.designBasis.siteConditions.seawaterTemperatureC.design;
    const swFlowM3h = swSys.totalFlowM3H ?? 4800.0;
    const swMassTph = Number((swFlowM3h * 1.025).toFixed(1));
    const naoclItem = this.chemicalCatalog.plantChemicalsAndCatalysts.coolingAndUtilityChemicals.find((c) => c.id === 'CHEM-CW-01');
    const naoclPpm = naoclItem ? naoclItem.dosingRatePpm : 1.5;
    const blowdownTph = Number((this.designBasis.ccppPowerBlock.hrsg.continuousBlowdownFlowKgH / 1000.0).toFixed(2));
    const grossMW = this.designBasis.project.grossElectricalOutputMWe;
    const pkgTag = grossMW !== 33.0 ? `CCPP-${grossMW.toFixed(1)}MW-U600` : 'CCPP-33MW-U600';

    return {
      project: { name: 'Unit 600 - Plant Utilities, Seawater Cooling & Dual Flare Network', number: pkgTag, revision: '0', date: '2026-11-18' },
      areas: [
        {
          id: 'A-600',
          name: 'Seawater Intake, SWRO/Demin Water, Air/N2 Package & API 521 Cold/Warm Flare',
          order: 1,
          notes: [
            `Super Duplex seawater pumps P-6001A/B supply ${swFlowM3h.toLocaleString()} m3/h seawater dosed with ${naoclPpm} ppm NaOCl from PKG-6001.`,
            'SWRO + Mixed-Bed Demin package PKG-6002 supplies <0.1 uS/cm makeup water; PKG-6003 provides -40 °C Instrument Air and 99.99% N2.',
            'Cold dry flare KO drum V-6001 & stack FL-6001 (SS304L, -162 °C) and warm fuel gas flare FL-6002 safely dispose emergency relief.'
          ],
          equipment: [
            this._eq('BL-6000', 'battery_limit', 'Coastal Seawater Intake Basin', { right: [['N1', 0]] }, [], ['N1'], [], { fromUnit: 'SEA INTAKE', fromDwg: 'PID-SW-001', streamNumber: 601 }),
            this._eq('P-6001A', 'pump', `Seawater Cooling & ORV Supply Pump A (Duty, ${swFlowM3h} m3/h)`, { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
            this._eq('P-6001B', 'pump', `Seawater Cooling & ORV Supply Pump B (Standby, ${swFlowM3h} m3/h)`, { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
            this._eq('PKG-6001', 'manifold', `Electrochlorination NaOCl Dosing Package (${naoclPpm} ppm)`, { right: [['N1', 0]] }, [], ['N1'], []),
            this._eq('BL-6003', 'battery_limit', 'Chlorinated Seawater Supply to ORV & Condenser', { left: [['N1', 0]] }, ['N1'], [], [], { toUnit: 'UNITS 200/500', toDwg: 'PID-U500-001', streamNumber: 601 }),
            this._eq('PKG-6002', 'filter_separator', 'SWRO & Mixed-Bed Demineralized Water Skid (5 m3/h)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
            this._eq('BL-6004', 'battery_limit', 'Demin Makeup Water to Unit 500 Deaerator', { left: [['N1', 0]] }, ['N1'], [], [], { toUnit: 'UNIT 500 DA', toDwg: 'PID-U500-001', streamNumber: 602 }),
            this._eq('BL-6001', 'battery_limit', 'Cold Cryogenic Relief Header from Units 100/200', { right: [['N1', 0]] }, [], ['N1'], [], { fromUnit: 'UNITS 100/200', fromDwg: 'PID-U100-001', streamNumber: 603 }),
            this._eq('V-6001', 'knockout_drum', 'Cold Dry Flare Knockout Drum (SS304L, -162 °C)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
            this._eq('FL-6001', 'flare', 'Cold Dry Cryogenic Flare Stack (API 521, SS304L Tip)', { left: [['N1', 0]] }, ['N1'], [], []),
            this._eq('BL-6002', 'battery_limit', 'Warm Fuel Gas Relief Header from Unit 300', { right: [['N1', 0]] }, [], ['N1'], [], { fromUnit: 'UNIT 300 FUEL', fromDwg: 'PID-U300-001', streamNumber: 604 }),
            this._eq('FL-6002', 'flare', 'Warm Fuel Gas Flare Stack (API 521, Carbon Steel)', { left: [['N1', 0]] }, ['N1'], [], [])
          ]
        }
      ],
      lines: [
        this._line('L-6001-20-DS-150-O', { tag: 'BL-6000', nozzle: 'N1' }, { tag: 'P-6001A', nozzle: 'N1' }, 20, 'Seawater Intake Suction A', 'DS', '150', 'O', 0.5, swT, swMassTph, 601),
        this._line('L-6002-20-DS-150-O', { tag: 'BL-6000', nozzle: 'N1' }, { tag: 'P-6001B', nozzle: 'N1' }, 20, 'Seawater Intake Suction B', 'DS', '150', 'O', 0.5, swT, 0.0, 602),
        this._line('L-6003-20-DS-150-O', { tag: 'P-6001A', nozzle: 'N2' }, { tag: 'BL-6003', nozzle: 'N1' }, 20, 'Seawater Main Header A', 'DS', '150', 'O', 4.5, swT, swMassTph, 603),
        this._line('L-6004-20-DS-150-O', { tag: 'P-6001B', nozzle: 'N2' }, { tag: 'BL-6003', nozzle: 'N1' }, 20, 'Seawater Main Header B', 'DS', '150', 'O', 4.5, swT, 0.0, 604),
        this._line('L-6005-02-DS-150-O', { tag: 'PKG-6001', nozzle: 'N1' }, { tag: 'P-6001A', nozzle: 'N1' }, 2, 'NaOCl Shock/Continuous Dosing', 'DS', '150', 'O', 5.0, swT, 0.5, 605),
        this._line('L-6006-03-DS-150-O', { tag: 'P-6001A', nozzle: 'N2' }, { tag: 'PKG-6002', nozzle: 'N1' }, 3, 'Seawater Feed to SWRO Plant', 'DS', '150', 'O', 4.5, swT, 12.0, 606),
        this._line('L-6007-02-SS-150-O', { tag: 'PKG-6002', nozzle: 'N2' }, { tag: 'BL-6004', nozzle: 'N1' }, 2, 'Demin Water to Deaerator', 'SS', '150', 'O', 3.5, swT, blowdownTph, 607),
        this._line('L-6008-12-SS-150-C', { tag: 'BL-6001', nozzle: 'N1' }, { tag: 'V-6001', nozzle: 'N1' }, 12, 'Cold Cryogenic Flare Header', 'SS', '150', 'C', 0.5, -158.0, 8.5, 608),
        this._line('L-6009-12-SS-150-C', { tag: 'V-6001', nozzle: 'N2' }, { tag: 'FL-6001', nozzle: 'N1' }, 12, 'Cold Flare KO Vapor to Stack', 'SS', '150', 'C', 0.2, -155.0, 8.5, 609),
        this._line('L-6010-10-CS-150-IH', { tag: 'BL-6002', nozzle: 'N1' }, { tag: 'FL-6002', nozzle: 'N1' }, 10, 'Warm Fuel Gas Flare Header', 'CS', '150', 'IH', 0.5, 55.0, 6.2, 610)
      ],
      valves: [
        this._valve('NRV-6003', 'check', 'L-6003-20-DS-150-O', 'Seawater Pump A Discharge Check Valve', 'none', null, 'NO', 20, 0.25),
        this._valve('HV-6003', 'manual', 'L-6003-20-DS-150-O', 'Seawater Pump A Butterfly Isolation Valve', 'hand', null, 'LO', 20, 0.7),
        this._valve('HV-6008A', 'manual', 'L-6008-12-SS-150-C', 'Cold Flare Purge Control Upstream Block', 'hand', null, 'LO', 12, 0.2),
        this._valve('PCV-6001', 'control', 'L-6008-12-SS-150-C', 'Cold Flare Nitrogen Purge Control', 'pneumatic-fo', null, 'FO', 12, 0.5),
        this._valve('HV-6008B', 'manual', 'L-6008-12-SS-150-C', 'Cold Flare Purge Control Downstream Block', 'hand', null, 'LO', 12, 0.8),
        this._valve('PCV-6002', 'control', 'L-6010-10-CS-150-IH', 'Warm Flare Header Backpressure Control', 'pneumatic-fo', null, 'FO', 10, 0.5)
      ],
      instruments: [
        this._inst('PT-6001', 'PT', 'V-6001', 'Cold Flare Header Pressure Transmitter', 'field'),
        this._inst('PIC-6001', 'PIC', 'V-6001', 'Cold Flare Nitrogen Purge Pressure Controller', 'dcs'),
        this._inst('FT-6001', 'FT', 'FL-6001', 'Cold Flare Ultrasonic Mass Flow Meter', 'dcs'),
        this._inst('FT-6002', 'FT', 'FL-6002', 'Warm Flare Ultrasonic Mass Flow Meter', 'dcs'),
        this._inst('AT-6001', 'AT', 'PKG-6002', 'Demin Water Conductivity Analyzer (<0.1 uS/cm)', 'dcs')
      ],
      controlLoops: [
        { loopTag: 'LP-6001', type: 'feedback', sensorTag: 'PT-6001', controllerTag: 'PIC-6001', finalElementTag: 'PCV-6001' }
      ]
    };
  }

  _line(lineNumber, from, to, sizeIn, service, material, lineClass, insulation, designPressureBarg, designTempC, massFlowTph, streamNumber) {
    return {
      lineNumber,
      from,
      to,
      sizeIn: sizeIn ?? 4,
      service: service || '',
      material: material || 'CS',
      class: lineClass || '150',
      insulation: insulation || 'IH',
      designPressureBarg: designPressureBarg !== undefined ? designPressureBarg : 10.0,
      designTempC: designTempC !== undefined ? designTempC : 25.0,
      operatingPressureBarg: designPressureBarg,
      operatingTemperatureC: designTempC,
      flowRateTH: massFlowTph,
      massFlowTph: massFlowTph !== undefined ? massFlowTph : 5.0,
      // FIP-30: P&ID stream diamonds are namespaced SN-<n> (pid_engine renders
      // String(streamNumber) verbatim) so they cannot collide with the H&MB
      // schedule's HMB-<n> stream IDs, which reuse the same bare numbers for
      // different streams. Numeric inputs are prefixed here, at the LNG source.
      streamNumber: streamNumber === undefined || streamNumber === null
        ? 'SN-1'
        : (typeof streamNumber === 'string' && streamNumber.startsWith('SN-') ? streamNumber : `SN-${streamNumber}`),
      vaporFraction: (service && /vapor|gas|steam|flare|air|flue|bog/i.test(service)) ? 1.0 : 0.0
    };
  }

  _eq(tag, type, description, nozzles, inlets, outlets, vents, continuation) {
    const db = this.designBasis;
    const gtgMW = db.ccppPowerBlock.gasTurbine.siteGrossOutputMWe;
    const stgMW = db.ccppPowerBlock.steamTurbine.grossElectricalOutputMWe;
    const scale = db.project.grossElectricalOutputMWe / 33.0;
    const stgScale = stgMW / 8.8;
    const hpLngP = db.regasificationAndFuelConditioning.hpLngPressureBarg ?? 38.0;
    const fuelDelivP = db.regasificationAndFuelConditioning.fuelGasConditioning.gtgDeliveryPressureBarg ?? 32.0;
    const hpSteamP = db.ccppPowerBlock.hrsg.hpSteamPressureBarg ?? 45.0;
    const hpSteamTph = Number((db.ccppPowerBlock.hrsg.hpSteamGenerationKgH / 1000.0).toFixed(1));
    const lpSteamTph = Number((db.ccppPowerBlock.hrsg.lpSteamGenerationKgH / 1000.0).toFixed(1));
    const hrsgDuty = Number((db.ccppPowerBlock.hrsg.totalHeatRecoveryDutyMWth ?? 33.68 * stgScale).toFixed(2));
    // FIP-30a: ORV duty single-sourced from the section-1 regas evaluation (1.24 MWth at
    // design-basis sendout; catalog + datasheet + P&ID all show one figure). If the mass
    // balance has not run yet, recompute from the same module instead of hard-coding.
    const orvDuty = this._orvDutyMWth !== undefined
      ? Number(this._orvDutyMWth.toFixed(2))
      : Number(LngRegasVaporizers.calculateRegasDuty(
          db.project.lngSendoutMassFlowKgH / 1000.0,
          (db.lngFeedAndStorage.storageTemperatureC !== undefined ? db.lngFeedAndStorage.storageTemperatureC : -162.0) + 2.0,
          db.regasificationAndFuelConditioning.vaporizerOutletTemperatureC !== undefined ? db.regasificationAndFuelConditioning.vaporizerOutletTemperatureC : 20.0,
          db.regasificationAndFuelConditioning.hpLngPressureBarg ?? 38.0
        ).thermalDutyMW.toFixed(2));
    const superheatKw = Number((160.1 * (db.project.lngSendoutMassFlowKgH / 5220.0)).toFixed(1));
    const thtKgH = db.regasificationAndFuelConditioning.odorizationSystem.massDosingRateKgH;
    const nh3Item = this.chemicalCatalog.plantChemicalsAndCatalysts.catalystsAndEmissions.find((c) => c.id === 'CHEM-SCR-02');
    const nh3KgH = nh3Item ? nh3Item.continuousMassFlowKgH : Number((42.0 * (gtgMW / 24.2)).toFixed(2));
    const swFlowM3h = db.utilitiesAndElectrical.seawaterCoolingSystem.totalFlowM3H ?? 4800.0;
    const lngVolM3h = Number((db.project.lngSendoutVolumetricFlowM3H ?? 14.5 * scale).toFixed(1));

    const storT = db.lngFeedAndStorage.storageTemperatureC !== undefined ? db.lngFeedAndStorage.storageTemperatureC : -162.0;
    const fuelDelivC = db.regasificationAndFuelConditioning.fuelGasConditioning.gtgDeliveryTemperatureC ?? 57.2;
    const hpSteamT = db.ccppPowerBlock.hrsg.hpSteamTemperatureC ?? 400.0;
    const swDesignC = db.utilitiesAndElectrical.seawaterCoolingSystem.designSupplyTempC ?? 32.0;

    const EQUIP_INSPECTOR_SPECS = {
      'LA-1001': { size: '8" Cryo PERC • ASME 150# (SS316L)', operatingPressureBarg: 6.0, designPressureBarg: 19.6, operatingTemperatureC: storT },
      'TK-1001A': { size: '5,000 m³ (OD 22m × 18.5m) • API 620 Q / 9% Ni', operatingPressureBarg: 0.25, designPressureBarg: 3.5, operatingTemperatureC: storT, internals: '9% Ni Inner Tank, Perlite Annular Insulation, Submerged Pump Column', sensorTrim: 'Dual Servo/Radar LT-1001 (SIL-3), Dome PT-1001, Cryo TT Profile' },
      'TK-1001B': { size: '5,000 m³ (OD 22m × 18.5m) • API 620 Q / 9% Ni', operatingPressureBarg: 0.25, designPressureBarg: 3.5, operatingTemperatureC: storT, internals: '9% Ni Inner Tank, Perlite Annular Insulation, Submerged Pump Column', sensorTrim: 'Dual Servo/Radar LT, Dome PT, Cryo TT Profile' },
      'K-1001': { size: `${db.lngFeedAndStorage.bogNormalFlowKgH} kg/h • 110 kW • API 618 Non-Lube`, operatingPressureBarg: 8.5, designPressureBarg: 15.0, operatingTemperatureC: -145.0 },
      'P-1001A': { size: `${lngVolM3h} m³/h • 75 kW • API 610 VS6 Submerged`, operatingPressureBarg: 8.5, designPressureBarg: 19.6, operatingTemperatureC: Number((storT + 0.8).toFixed(1)) },
      'P-1001B': { size: `${lngVolM3h} m³/h • 75 kW • API 610 VS6 Submerged`, operatingPressureBarg: 8.5, designPressureBarg: 19.6, operatingTemperatureC: Number((storT + 0.8).toFixed(1)) },
      'V-1002': { size: 'OD 1.4m × 4.8m H • SS304L Structured Packing', operatingPressureBarg: 8.2, designPressureBarg: 15.0, operatingTemperatureC: -158.0, internals: 'SS316L Structured Packing Bed & Liquid Distributor Tray', sensorTrim: 'Bridle LT-1002, LIC-1001 Level Control, Top PT & Cryo TT' },
      'P-2001A': { size: `${lngVolM3h} m³/h • ${Math.round(132 * scale)} kW VFD • API 610 VS6 Multistage`, operatingPressureBarg: hpLngP, designPressureBarg: Number((hpLngP * 1.45).toFixed(1)), operatingTemperatureC: -159.5 },
      'P-2001B': { size: `${lngVolM3h} m³/h • ${Math.round(132 * scale)} kW VFD • API 610 VS6 Multistage`, operatingPressureBarg: hpLngP, designPressureBarg: Number((hpLngP * 1.45).toFixed(1)), operatingTemperatureC: -159.5 },
      'E-2001A': { size: `${orvDuty} MWth • Al A3003 Star-Fin ORV • ASME VIII`, operatingPressureBarg: Number((hpLngP - 1.0).toFixed(1)), designPressureBarg: Number((hpLngP * 1.45).toFixed(1)), operatingTemperatureC: 20.0, internals: 'Extruded Al-Zn Clad Star-Fin Heat Transfer Panels & Seawater Trough', sensorTrim: 'Outlet Brittle-Trip TT-2001 (SIL-3), TIC-2001, Inlet FCV-2001' },
      'E-2001B': { size: `${orvDuty} MWth • Al A3003 Star-Fin ORV • ASME VIII`, operatingPressureBarg: Number((hpLngP - 1.0).toFixed(1)), designPressureBarg: Number((hpLngP * 1.45).toFixed(1)), operatingTemperatureC: 20.0, internals: 'Extruded Al-Zn Clad Star-Fin Heat Transfer Panels & Seawater Trough' },
      'E-2002': { size: `${orvDuty} MWth • Water-Glycol / SCV Coil • NFPA 59A`, operatingPressureBarg: Number((hpLngP - 1.0).toFixed(1)), designPressureBarg: Number((hpLngP * 1.45).toFixed(1)), operatingTemperatureC: 20.0, internals: 'SS316L Serpentine Coil Immersed in Inhibited Glycol Bath' },
      'PKG-2001': { size: `1.5 t THT • ${thtKgH} kg/h • API 675 Diaphragm Skid`, operatingPressureBarg: hpLngP, designPressureBarg: Number(Math.max(50.0, hpLngP * 1.3).toFixed(1)), operatingTemperatureC: 25.0 },
      'M-2001': { size: '6" DN150 • 4-Chord AGA-9 Ultrasonic • Class 300#', operatingPressureBarg: Number(Math.max(4.0, hpLngP - 1.5).toFixed(1)), designPressureBarg: 50.0, operatingTemperatureC: 20.0 },
      'F-3001A': { size: 'OD 0.9m × 2.8m H • 0.3 µm Coalescer • Class 300#', operatingPressureBarg: Number(Math.max(4.0, hpLngP - 1.8).toFixed(1)), designPressureBarg: 45.0, operatingTemperatureC: 20.0, internals: 'Two-Stage Mesh Demister + 0.3 µm Borosilicate Coalescing Elements' },
      'F-3001B': { size: 'OD 0.9m × 2.8m H • 0.3 µm Coalescer • Class 300#', operatingPressureBarg: Number(Math.max(4.0, hpLngP - 1.8).toFixed(1)), designPressureBarg: 45.0, operatingTemperatureC: 20.0, internals: 'Two-Stage Mesh Demister + 0.3 µm Borosilicate Coalescing Elements' },
      'E-3001': { size: `${superheatKw} kWth • TEMA BEU Shell & Tube • Class 300#`, operatingPressureBarg: Number(Math.max(4.0, hpLngP - 2.2).toFixed(1)), operatingTemperatureC: fuelDelivC, designPressureBarg: 45.0, internals: 'ASTM A312 TP316L U-Tube Bundle & Segmental Baffles', sensorTrim: 'Outlet TT-3001, TIC-3001 Cascade to LP Steam TCV-3001' },
      'V-3001': { size: 'OD 1.1m × 3.2m H • SS316L Vane + Demister', operatingPressureBarg: fuelDelivP, designPressureBarg: 45.0, operatingTemperatureC: fuelDelivC, internals: 'High-Efficiency Vane Pack + Wire-Mesh Mist Eliminator', sensorTrim: 'PT-3001, PIC-3001, LAHH-3001 (2oo3 SIL-2) LT-3001' },
      'M-3001': { size: '6" DN150 • Dual-Tube Coriolis Mass Meter • 300#', operatingPressureBarg: fuelDelivP, designPressureBarg: 45.0, operatingTemperatureC: fuelDelivC },
      'F-4001': { size: '8.5m × 6.2m × 7.5m • Pulse F9/E12 HEPA Intake', operatingPressureBarg: 0.0, designPressureBarg: 0.5, operatingTemperatureC: 30.0 },
      'GT-4001': { size: `${gtgMW.toFixed(2)} MWe • LM2500+G4 DLE • 11.0 kV (ISO 2314)`, operatingPressureBarg: fuelDelivP, designPressureBarg: Number(Math.max(35.0, fuelDelivP + 3.0).toFixed(1)), operatingTemperatureC: 542.1 },
      'HRSG-4001': { size: `${hrsgDuty} MWth • ${hpSteamTph} t/h HP + ${lpSteamTph} t/h LP • ASME Sec I`, operatingPressureBarg: hpSteamP, designPressureBarg: Number((hpSteamP * 1.15).toFixed(1)), operatingTemperatureC: hpSteamT, internals: 'HP Superheater/Evaporator/Economizer + LP Drum & CO Catalyst Bed', sensorTrim: '3-Element Drum Level LT-4001 / LIC-4001, HP Outlet PT-4001, PSV-4001' },
      'SCR-4001': { size: '4.5m × 6.8m × 8.2m • V2O5-WO3/TiO2 Honeycomb', operatingPressureBarg: 0.02, designPressureBarg: 0.5, operatingTemperatureC: 340.0, internals: 'Ammonia Injection Grid (AIG) + 8.5 t Vanadia-Titania Catalyst Blocks' },
      'STK-4001': { size: 'OD 2.6m × 35m H • TP409/Corten + CEMS', operatingPressureBarg: 0.01, designPressureBarg: 0.5, operatingTemperatureC: 112.0 },
      'PKG-4001': { size: `15 t Tank (19 wt% NH3) • ${nh3KgH} kg/h • TP304L Skid`, operatingPressureBarg: 3.5, designPressureBarg: 10.0, operatingTemperatureC: 30.0 },
      'ST-5001': { size: `${stgMW.toFixed(2)} MWe • API 612 Condensing • 11.0 kV`, operatingPressureBarg: hpSteamP, designPressureBarg: Number((hpSteamP * 1.15).toFixed(1)), operatingTemperatureC: hpSteamT },
      'E-5001': { size: `${Number(this.designBasis.ccppPowerBlock.steamTurbine.surfaceCondenserHeatDutyMWth.toFixed(2))} MWth • Ti Gr 2 Surface Condenser • HEI`, operatingPressureBarg: -0.933, designPressureBarg: 3.5, operatingTemperatureC: 41.5, internals: 'Seal-Welded Titanium Gr 2 Tube Bundle, Air-Ejector Zone & Hotwell', sensorTrim: 'Vacuum PT-5001, Hotwell LT-5001 / LIC-5001' },
      'P-5001A': { size: `${hpSteamTph} t/h • ${Math.round(37 * stgScale)} kW • API 610 VS6 Can Pump`, operatingPressureBarg: 5.0, designPressureBarg: 15.0, operatingTemperatureC: 42.0 },
      'P-5001B': { size: `${hpSteamTph} t/h • ${Math.round(37 * stgScale)} kW • API 610 VS6 Can Pump`, operatingPressureBarg: 5.0, designPressureBarg: 15.0, operatingTemperatureC: 42.0 },
      'DA-5001': { size: '25 m³ (OD 2.4m × 7.2m L) • <7 ppb O2 • ASME VIII', operatingPressureBarg: 0.25, designPressureBarg: 3.5, operatingTemperatureC: 105.0, internals: 'Stainless Spray Nozzles, Cascading Degassing Trays & BFW Storage Sump', sensorTrim: 'Dome PT-5002 / PIC-5001, PSV-5001 (3.5 barg), DEHA/Amine Injection' },
      'P-5002A': { size: `${Number((48.0 * stgScale).toFixed(1))} m³/h • ${Math.round(185 * stgScale)} kW • API 610 BB3 (12% Cr)`, operatingPressureBarg: Number((hpSteamP + 10.0).toFixed(1)), designPressureBarg: Number((hpSteamP + 20.0).toFixed(1)), operatingTemperatureC: 106.0 },
      'P-5002B': { size: `${Number((48.0 * stgScale).toFixed(1))} m³/h • ${Math.round(185 * stgScale)} kW • API 610 BB3 (12% Cr)`, operatingPressureBarg: Number((hpSteamP + 10.0).toFixed(1)), designPressureBarg: Number((hpSteamP + 20.0).toFixed(1)), operatingTemperatureC: 106.0 },
      'P-6001A': { size: `${swFlowM3h.toLocaleString()} m³/h • ${Math.round(560 * scale)} kW (6.6 kV) • API 610 VS1 Duplex`, operatingPressureBarg: 4.5, designPressureBarg: 10.0, operatingTemperatureC: swDesignC },
      'P-6001B': { size: `${swFlowM3h.toLocaleString()} m³/h • ${Math.round(560 * scale)} kW (6.6 kV) • API 610 VS1 Duplex`, operatingPressureBarg: 4.5, designPressureBarg: 10.0, operatingTemperatureC: swDesignC },
      'PKG-6001': { size: `${Number((7.2 * scale).toFixed(1))} kg/h NaOCl • 45 kW • DSA Titanium / PVDF`, operatingPressureBarg: 5.0, designPressureBarg: 10.0, operatingTemperatureC: swDesignC },
      'PKG-6002': { size: '5 m³/h SWRO + Mixed-Bed • 30 kW (<0.1 µS/cm)', operatingPressureBarg: 3.5, designPressureBarg: 10.0, operatingTemperatureC: 30.0 },
      'V-6001': { size: 'OD 1.8m × 5.2m L • ASTM A240 TP304L (-162 °C)', operatingPressureBarg: 0.5, designPressureBarg: 5.0, operatingTemperatureC: -155.0, internals: 'Cryogenic Deflector Baffle, Wire-Mesh Demister & N2 Purge Ring', sensorTrim: 'PT-6001, PIC-6001 N2 Sweep Control' },
      'FL-6001': { size: 'OD 0.9m × 45m H • TP304L / Incoloy 800H Tip', operatingPressureBarg: 0.2, designPressureBarg: 3.5, operatingTemperatureC: -145.0 },
      'FL-6002': { size: 'OD 0.9m × 45m H • Carbon Steel / Sonic Tip', operatingPressureBarg: 0.5, designPressureBarg: 3.5, operatingTemperatureC: 35.0 }
    };

    const nzList = [];
    for (const [side, list] of Object.entries(nozzles || {})) {
      for (const entry of list) {
        nzList.push({ id: entry[0], side, offset: entry[1] });
      }
    }
    const spec = EQUIP_INSPECTOR_SPECS[tag] || {};
    const eq = {
      tag,
      type,
      description,
      x: 0,
      y: 0,
      nozzles: nzList,
      inletNozzles: inlets,
      outletNozzles: outlets,
      ventNozzles: vents,
      ...(spec.size ? { size: spec.size } : {}),
      ...(spec.operatingPressureBarg !== undefined ? { operatingPressureBarg: spec.operatingPressureBarg } : {}),
      ...(spec.designPressureBarg !== undefined ? { designPressureBarg: spec.designPressureBarg } : {}),
      ...(spec.operatingTemperatureC !== undefined ? { operatingTemperatureC: spec.operatingTemperatureC } : {}),
      ...(spec.internals ? { internals: spec.internals } : {}),
      ...(spec.sensorTrim ? { sensorTrim: spec.sensorTrim } : {})
    };
    if (type === 'battery_limit' || continuation) {
      eq.isBoundary = true;
      if (continuation) {
        if (continuation.toDwg) eq.toDwg = continuation.toDwg;
        if (continuation.fromDwg) eq.fromDwg = continuation.fromDwg;
        if (continuation.toUnit) eq.toUnit = continuation.toUnit;
        if (continuation.fromUnit) eq.fromUnit = continuation.fromUnit;
        // FIP-30: off-page connectors show the same SN- P&ID namespace as the
        // line diamonds (continuation inputs here are bare numerics).
        if (continuation.streamNumber !== undefined && continuation.streamNumber !== null && continuation.streamNumber !== '') {
          eq.streamNumber = (typeof continuation.streamNumber === 'string' && continuation.streamNumber.startsWith('SN-'))
            ? continuation.streamNumber
            : `SN-${continuation.streamNumber}`;
        }
      }
    }
    return eq;
  }

  _valve(tag, type, lineNumber, description, actuator, setPressureBarg, state, sizeIn, positionRatio) {
    const sz = sizeIn || (type === 'bsv' ? 2 : 4);
    const resolvedActuator =
      type === 'check' && (!actuator || actuator === 'none')
        ? 'spring'
        : actuator || (type === 'psv' ? 'spring' : type === 'manual' ? 'hand' : 'pneumatic-fc');
    const v = {
      tag,
      type: type || 'control',
      lineNumber,
      sizeIn: sz,
      state: state || (type === 'bsv' ? 'NC' : type === 'check' ? 'NO' : 'LO'),
      description: description || '',
      actuator: resolvedActuator
    };
    if (positionRatio !== undefined) v.positionRatio = positionRatio;
    if (type === 'psv') v.setPressureBarg = setPressureBarg !== undefined ? setPressureBarg : 42.0;
    return v;
  }

  _inst(tag, typeCode, equipmentTag, description, location) {
    const code = String(typeCode || 'PT');
    return {
      tag,
      loopId: tag.replace(/[A-Z]+-?/, '') || '1001',
      firstLetter: code.charAt(0),
      modifier: code.slice(1),
      description: description || '',
      location: location || (code.includes('IC') ? 'dcs' : 'field'),
      connectedTo: { tag: equipmentTag }
    };
  }
}

module.exports = {
  LngCcpp33MwEngine,
  computeMassAndEnergyClosure
};
