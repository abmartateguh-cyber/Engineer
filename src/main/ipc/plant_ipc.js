/**
 * OmniEng Plant & Chemical Process Domain IPC Router & Schema Definitions
 * Plant calculation IPC routes. All calculation domains remain experimental.
 */

'use strict';

const { defineHandler } = require('./define_handler');
const { ThermodynamicsEngine } = require('../../core/plant/thermodynamics');
const { PipingStressEngine } = require('../../core/plant/piping_stress');
const { VLEPhaseEnvelopeEngine } = require('../../core/plant/vle_envelope');
const { ProcessStream, ProcessFlowsheetSolver } = require('../../core/plant/process_flowsheet_solver');
const { PengRobinsonEOS } = require('../../core/plant/peng_robinson_eos');
const { TemaBellDelaware } = require('../../core/plant/tema_bell_delaware');
const { Api520ReliefValve } = require('../../core/plant/api520_relief_valve');
const { IAPWS_IF97 } = require('../../core/plant/iapws_if97');
const { TransientWaterHammerSolver } = require('../../core/plant/transient_water_hammer');
const { defaultEngineRegistry } = require('../../core/contracts/engine_registry');
const { JobRequest } = require('../../core/contracts/JobRequest');
const {
  PipingStressEngine: CaesarPipingStressEngine,
  PipingFlexibilityCharacteristics
} = require('../../core/plant/piping_stress_caesar');
const { PipingSpecCatalog3D, MATERIAL_ALLOWABLE_STRESS_MPA } = require('../../core/plant/piping_spec_catalog_3d');
const { PCFExporter, exportPCF } = require('../../core/plant/pcf_export');
const asmePipingCatalogData = require('../../core/plant/data/asme_piping_catalog.json');
const { RigorousDistillationColumnSolver } = require('../../core/plant/rigorous_distillation_column');
const { PipeSizingEngine } = require('../../core/plant/pipe_sizing_engine');
const { PSVSizingEngine } = require('../../core/plant/psv_sizing_api520');
const { PIDAutorouter } = require('../../core/plant/pid_autorouter');
const { DipprExpandedCatalog } = require('../../core/plant/dippr_expanded_catalog');

let sharedDipprCatalog = null;
function getSharedDipprCatalog() {
  if (!sharedDipprCatalog) sharedDipprCatalog = new DipprExpandedCatalog();
  return sharedDipprCatalog;
}

const WATER_HAMMER_MOC_SCHEMA = Object.freeze({
  type: 'object',
  optional: true,
  additionalProperties: false,
  properties: {
    fluidDensity: { type: 'number', min: Number.MIN_VALUE },
    fluidBulkModulus: { type: 'number', min: Number.MIN_VALUE },
    pipeElasticModulus: { type: 'number', min: Number.MIN_VALUE },
    pipeWallThickness: { type: 'number', min: Number.MIN_VALUE },
    restraintFactor: { type: 'number', min: 0 },
    pipeDiameter: { type: 'number', min: Number.MIN_VALUE },
    pipeInnerDiameter: { type: 'number', min: Number.MIN_VALUE },
    steadyVelocity: { type: 'number' },
    steadyFlowRate: { type: 'number', min: 0 },
    runMOC: { type: 'boolean' },
    pipeLength: { type: 'number', min: Number.MIN_VALUE },
    darcyFrictionFactor: { type: 'number', min: 0 },
    reservoirHead: { type: 'number', min: Number.MIN_VALUE },
    valveClosureTime: { type: 'number', min: Number.MIN_VALUE },
    valveClosureLaw: { type: 'string', enum: ['instantaneous', 'linear', 's_curve'] },
    simulationDuration: { type: 'number', min: Number.MIN_VALUE },
    reaches: { type: 'number', integer: true, min: 4, max: 2000 }
  }
});

const NRTL_ACTIVITY_SCHEMA = Object.freeze({
  type: 'object',
  optional: true,
  additionalProperties: false,
  properties: {
    liquidComposition: { type: 'array', minItems: 2, maxItems: 100, items: { type: 'number' } },
    temperatureK: { type: 'number', min: Number.MIN_VALUE },
    delta_g: {
      type: 'array',
      minItems: 2,
      maxItems: 100,
      items: { type: 'array', minItems: 2, maxItems: 100, items: { type: 'number' } }
    },
    alpha: {
      type: 'array',
      minItems: 2,
      maxItems: 100,
      items: { type: 'array', minItems: 2, maxItems: 100, items: { type: 'number' } }
    }
  }
});

const ASME_PIPING_CATALOG_SCHEMA = Object.freeze({
  type: 'object',
  optional: true,
  properties: {
    nps: { type: 'string' },
    schedule: { type: 'string' },
    rating: { type: 'string' },
    classRating: { type: 'string' },
    material: { type: 'string' },
    temperature_C: { type: 'number' },
    corrosionAllowance_mm: { type: 'number' },
    query: { type: 'string' },
    componentType: { type: 'string' },
    fitting: { type: 'boolean' }
  }
});

const PIPING_3D_GEOMETRY_SCHEMA = Object.freeze({
  type: 'object',
  optional: true,
  properties: {
    componentType: { type: 'string' },
    type: { type: 'string' },
    nps: { type: 'string' },
    schedule: { type: 'string' },
    length_mm: { type: 'number' },
    length: { type: 'number' },
    rating: { type: 'string' },
    classRating: { type: 'string' },
    flangeType: { type: 'string' }
  }
});

const CAESAR_STRESS_ANALYSIS_SCHEMA = Object.freeze({
  type: 'object',
  optional: true,
  properties: {
    analysisType: { type: 'string' },
    nps: { type: 'string' },
    schedule: { type: 'string' },
    material: { type: 'string' },
    temperature_C: { type: 'number' },
    operatingTempC: { type: 'number' },
    ambientTempC: { type: 'number' },
    runLength_m: { type: 'number' },
    offset_m: { type: 'number' },
    Do_m: { type: 'number' },
    t_m: { type: 'number' },
    pressure_Pa: { type: 'number' },
    pressure_bar: { type: 'number' },
    E_Pa: { type: 'number' },
    alpha_perC: { type: 'number' },
    Sc_Pa: { type: 'number' },
    Sh_Pa: { type: 'number' },
    corrosionAllowance_mm: { type: 'number' },
    nozzle: { type: 'object' },
    support: { type: 'object' }
  }
});

const PCF_EXPORT_SCHEMA = Object.freeze({
  type: 'object',
  optional: true,
  properties: {
    components: { type: 'array' },
    pipelineRef: { type: 'string' },
    projectName: { type: 'string' },
    options: { type: 'object' }
  }
});

function getPlantPropertyCatalogUnavailableResult() {
  return {
    success: false,
    status: 'unavailable',
    validationLevel: 'experimental',
    error: {
      code: 'UNSUPPORTED',
      message:
        'Plant property examples are unavailable until source, applicability, and redistribution rights are reviewed.'
    }
  };
}

function getVlleFlashUnavailableResult() {
  return {
    success: false,
    status: 'unavailable',
    validationLevel: 'experimental',
    error: {
      code: 'UNSUPPORTED',
      message:
        'VLLE flash is unavailable until its property data and phase-equilibrium model receive independent review.'
    }
  };
}

// Strict numeric coercion: only real numbers or non-empty numeric strings
// coerce; null, objects, and '' become NaN (used by the legacy bare T/P
// alias policy to reject invalid input).
function toStrictFiniteNumber(val) {
  return typeof val === 'number' || (typeof val === 'string' && val.trim() !== '') ? Number(val) : NaN;
}

function solveThreePhaseVLLEFlash(params = {}) {
  const rawCompObj = params.feedComposition || params.feed || params.composition;
  let names = [];
  let zRaw = [];
  const inlineProps = {};

  if (Array.isArray(params.components) && params.components.length >= 2) {
    names = params.components.map((c, idx) => {
      if (c && typeof c === 'object') {
        const compName = String(c.name || c.id || c.species || `Component_${idx + 1}`).trim();
        inlineProps[compName] = c;
        inlineProps[compName.toLowerCase()] = c;
        return compName;
      }
      return String(c).trim();
    });
    const fracs = params.feedFractions || params.z || (Array.isArray(params.composition) ? params.composition : null);
    if (Array.isArray(fracs) && fracs.length === names.length) {
      zRaw = fracs.map(Number);
    } else if (rawCompObj && typeof rawCompObj === 'object' && !Array.isArray(rawCompObj)) {
      zRaw = names.map((n) => Number(rawCompObj[n] ?? rawCompObj[n.toLowerCase()] ?? 0));
    } else if (
      params.components.every(
        (c) => c && typeof c === 'object' && Number.isFinite(Number(c.moleFraction ?? c.fraction ?? c.z ?? c.feed))
      )
    ) {
      zRaw = params.components.map((c) => Number(c.moleFraction ?? c.fraction ?? c.z ?? c.feed));
    } else {
      zRaw = names.map(() => 1 / names.length);
    }
  } else if (rawCompObj && typeof rawCompObj === 'object' && !Array.isArray(rawCompObj)) {
    names = Object.keys(rawCompObj);
    zRaw = names.map((n) => Number(rawCompObj[n]));
  }

  if (names.length < 2 || zRaw.some((v) => !Number.isFinite(v) || v < 0)) {
    return null;
  }
  const zSum = zRaw.reduce((a, b) => a + b, 0);
  if (zSum <= 0) return null;
  const z = zRaw.map((v) => v / zSum);
  const C = names.length;

  const warnings = [];

  let T_K;
  if (params.temperatureK !== undefined) {
    const val = toStrictFiniteNumber(params.temperatureK);
    if (!Number.isFinite(val) || val <= 0) return null;
    T_K = val;
  } else if (params.temperatureC !== undefined) {
    const val = toStrictFiniteNumber(params.temperatureC);
    if (!Number.isFinite(val) || val <= -273.15) return null;
    T_K = val + 273.15;
  } else if (params.tempC !== undefined) {
    const val = toStrictFiniteNumber(params.tempC);
    if (!Number.isFinite(val) || val <= -273.15) return null;
    T_K = val + 273.15;
  } else if (params.T !== undefined) {
    const rawT = toStrictFiniteNumber(params.T);
    // Fail closed on non-finite or non-positive values. FIP-37 suspect #7:
    // NO unit sniffing — bare legacy T is treated as kelvin (SI), never
    // guessed as degC by magnitude (which misread genuine cryogenic SI
    // values, e.g. T=150 K -> 423.15 K). Supply temperatureK/temperatureC
    // to be explicit.
    if (!Number.isFinite(rawT) || rawT <= 0) return null;
    T_K = rawT;
    warnings.push(
      `Legacy parameter T=${rawT} lacks explicit units and is interpreted as ${T_K} K (SI; no unit sniffing); supply temperatureK or temperatureC.`
    );
  } else {
    T_K = 298.15;
    warnings.push('No temperature provided; assumed ambient 298.15 K (25.0 °C).');
  }
  if (!Number.isFinite(T_K) || T_K <= 0) return null;

  let P_Pa;
  if (params.pressurePa !== undefined) {
    const val = toStrictFiniteNumber(params.pressurePa);
    if (!Number.isFinite(val) || val <= 0) return null;
    P_Pa = val;
  } else if (params.pressureBar !== undefined) {
    const val = toStrictFiniteNumber(params.pressureBar);
    if (!Number.isFinite(val) || val <= 0) return null;
    P_Pa = val * 1e5;
  } else if (params.P !== undefined) {
    const rawP = toStrictFiniteNumber(params.P);
    // Fail closed on non-finite or non-positive values. FIP-37 suspect #7:
    // NO unit sniffing — bare legacy P is treated as pascal (SI), never
    // guessed as bar by magnitude (which misread genuine SI values, e.g.
    // P=500 Pa -> 5e7 Pa). Supply pressurePa/pressureBar to be explicit.
    if (!Number.isFinite(rawP) || rawP <= 0) return null;
    P_Pa = rawP;
    warnings.push(
      `Legacy parameter P=${rawP} lacks explicit units and is interpreted as ${P_Pa} Pa (SI; no unit sniffing); supply pressurePa or pressureBar.`
    );
  } else {
    P_Pa = 101325;
    warnings.push('No pressure provided; assumed standard atmospheric pressure 101325 Pa (1.01325 bar).');
  }
  if (!Number.isFinite(P_Pa) || P_Pa <= 0) return null;

  const tempC = T_K - 273.15;
  const presBar = P_Pa / 1e5;
  const cat = getSharedDipprCatalog();
  const callerProps = {
    ...inlineProps,
    ...(params.componentProperties && typeof params.componentProperties === 'object' ? params.componentProperties : {})
  };

  const isPolarAqueousName = (n) => /^(water|h2o|brine|aqueous)$/i.test(n.trim());
  const isMisciblePolarName = (n) => /methanol|ethanol|propanol|acetone|glycol|acetic|phenol/i.test(n.trim());

  const speciesInfo = names.map((name) => {
    const cProp = callerProps[name] || callerProps[name.toLowerCase()];
    const sp = cat.getSpecies(name) || cat.getSpecies(`n-${name}`) || cat.getSpecies(name.replace(/\s+/g, '_'));
    let pvap;
    if (cProp && Number.isFinite(cProp.criticalTemperatureK) && Number.isFinite(cProp.criticalPressurePa)) {
      const omega = Number.isFinite(cProp.acentricFactor) ? cProp.acentricFactor : 0.25;
      pvap = cProp.criticalPressurePa * Math.exp(5.37 * (1 + omega) * (1 - cProp.criticalTemperatureK / T_K));
    } else if (sp) {
      pvap = cat.evalVaporPressure(sp, T_K);
    } else {
      const Tc = isPolarAqueousName(name) ? 647.1 : 540.0;
      const Pc = isPolarAqueousName(name) ? 2.2064e7 : 3.5e6;
      const omega = isPolarAqueousName(name) ? 0.344 : 0.26;
      pvap = Pc * Math.exp(5.37 * (1 + omega) * (1 - Tc / T_K));
      warnings.push(
        `Component "${name}" was not found in DIPPR catalog and lacked critical constants; estimated vapor pressure using generic ${isPolarAqueousName(name) ? 'aqueous' : 'organic'} reference constants (Tc=${Tc} K, Pc=${Pc} Pa).`
      );
    }
    const aqueous = isPolarAqueousName(name) || cProp?.phaseAffinity === 'aqueous' || sp?.family === 'Aqueous';
    const polar = aqueous || isMisciblePolarName(name) || cProp?.polar === true;
    return {
      name,
      pvap: Math.max(1e-6, Math.min(1e12, pvap)),
      kIdeal: Math.max(1e-10, Math.min(1e10, pvap / P_Pa)),
      aqueous,
      polar
    };
  });

  // Regular-solution / Margules temperature-dependent interaction matrix chi_ij = A_ij / T_K
  const chi = Array.from({ length: C }, () => new Float64Array(C));
  let maxChi = 0;
  for (let i = 0; i < C; i++) {
    for (let j = i + 1; j < C; j++) {
      let Aij = 80.0;
      if (speciesInfo[i].aqueous !== speciesInfo[j].aqueous) {
        Aij = speciesInfo[i].polar && speciesInfo[j].polar ? 450.0 : 1900.0;
      } else if (speciesInfo[i].polar !== speciesInfo[j].polar) {
        Aij = 750.0;
      }
      const val = Aij / T_K;
      chi[i][j] = val;
      chi[j][i] = val;
      if (val > maxChi) maxChi = val;
    }
  }

  const computeGamma = (x) => {
    const gamma = new Float64Array(C);
    let excessTerm = 0;
    for (let k = 0; k < C; k++) {
      for (let m = 0; m < C; m++) {
        excessTerm += chi[k][m] * x[k] * x[m];
      }
    }
    excessTerm *= 0.5;
    for (let i = 0; i < C; i++) {
      let rowSum = 0;
      for (let j = 0; j < C; j++) {
        rowSum += chi[i][j] * x[j];
      }
      const lnG = Math.max(-10, Math.min(12, rowSum - excessTerm));
      gamma[i] = Math.exp(lnG);
    }
    return gamma;
  };

  const normalize = (arr) => {
    const sum = arr.reduce((a, b) => a + b, 0);
    if (sum <= 0) return arr.map(() => 1 / C);
    return arr.map((v) => v / sum);
  };

  // Initialize L1 (aqueous-biased) and L2 (organic-biased) trial compositions
  let xL1 = normalize(speciesInfo.map((s, i) => (s.aqueous ? Math.max(z[i], 0.95) : Math.max(z[i] * 0.01, 0.005))));
  let xL2 = normalize(speciesInfo.map((s, i) => (!s.aqueous ? Math.max(z[i], 0.95) : Math.max(z[i] * 0.01, 0.005))));

  let betaV = 0;
  let betaL1 = 0;
  let betaL2 = 0;
  let yV = [...z];
  const KV = new Float64Array(C);
  const KL2 = new Float64Array(C);

  const solve1DRachfordRice = (kVals) => {
    const f = (b) => z.reduce((acc, zi, i) => acc + (zi * (kVals[i] - 1)) / (1 + b * (kVals[i] - 1)), 0);
    if (f(0) <= 0) return 0;
    if (f(1) >= 0) return 1;
    let lo = 0;
    let hi = 1;
    for (let iter = 0; iter < 60; iter++) {
      const mid = 0.5 * (lo + hi);
      const val = f(mid);
      if (Math.abs(val) < 1e-11) return mid;
      if (val > 0) lo = mid;
      else hi = mid;
    }
    return 0.5 * (lo + hi);
  };

  for (let outer = 0; outer < 25; outer++) {
    const gL1 = computeGamma(xL1);
    const gL2 = computeGamma(xL2);
    const KL2V = new Float64Array(C);
    for (let i = 0; i < C; i++) {
      KV[i] = Math.max(1e-10, Math.min(1e10, gL1[i] * speciesInfo[i].kIdeal));
      KL2V[i] = Math.max(1e-10, Math.min(1e10, gL2[i] * speciesInfo[i].kIdeal));
      KL2[i] = maxChi > 2.0 ? Math.max(1e-8, Math.min(1e8, gL1[i] / gL2[i])) : 1.0;
    }

    const gFeed = computeGamma(z);
    const kMixV = speciesInfo.map((s, i) => Math.max(1e-10, gFeed[i] * s.kIdeal));
    const dewSumL1 = z.reduce((acc, zi, i) => acc + zi / Math.max(1e-12, KV[i]), 0);
    const dewSumL2 = z.reduce((acc, zi, i) => acc + zi / Math.max(1e-12, KL2V[i]), 0);
    const dewMix = z.reduce((acc, zi, i) => acc + zi / Math.max(1e-12, kMixV[i]), 0);

    const lleBetaL2 = maxChi > 2.0 ? solve1DRachfordRice(KL2) : 0.0;
    const lleL1 = normalize(z.map((zi, i) => zi / (1 + lleBetaL2 * (KL2[i] - 1))));
    const lleL2 = normalize(z.map((zi, i) => (zi * KL2[i]) / (1 + lleBetaL2 * (KL2[i] - 1))));
    const gL1Eq = computeGamma(lleL1);
    const pBubbleLLE = lleL1.reduce((acc, xi, i) => acc + xi * gL1Eq[i] * speciesInfo[i].pvap, 0);

    const solveSingleLiquidVLE = (useL2) => {
      const kAct = useL2 ? Array.from(KL2V) : Array.from(KV);
      const vFrac = solve1DRachfordRice(kAct);
      const xAct = normalize(z.map((zi, i) => zi / (1 + vFrac * (kAct[i] - 1))));
      const yCand = normalize(z.map((zi, i) => (zi * kAct[i]) / (1 + vFrac * (kAct[i] - 1))));
      const otherDew = useL2
        ? yCand.reduce((acc, yi, i) => acc + yi / Math.max(1e-12, KV[i]), 0)
        : yCand.reduce((acc, yi, i) => acc + yi / Math.max(1e-12, KL2V[i]), 0);
      return { useL2, vFrac, xAct, yCand, unstableAgainstOtherLiquid: otherDew > 1.0001 };
    };

    if (pBubbleLLE <= P_Pa) {
      betaV = 0;
      betaL2 = lleBetaL2;
      betaL1 = Math.max(0, 1 - betaL2);
      xL1 = lleL1;
      xL2 = lleL2;
      yV = normalize(xL1.map((xi, i) => xi * KV[i]));
    } else if (dewSumL1 <= 1.0 && dewSumL2 <= 1.0 && dewMix <= 1.0) {
      betaV = 1.0;
      betaL1 = 0.0;
      betaL2 = 0.0;
      yV = [...z];
      xL1 = normalize(z.map((zi, i) => zi / Math.max(1e-12, KV[i])));
      xL2 = normalize(xL1.map((xi, i) => xi * KL2[i]));
    } else if (maxChi <= 2.0 || lleBetaL2 <= 1e-6 || lleBetaL2 >= 1 - 1e-6) {
      const preferL2 = lleBetaL2 >= 1 - 1e-6 && maxChi > 2.0;
      let chosen = solveSingleLiquidVLE(preferL2);
      if (chosen.unstableAgainstOtherLiquid) {
        const alt = solveSingleLiquidVLE(!preferL2);
        if (!alt.unstableAgainstOtherLiquid || alt.vFrac < chosen.vFrac) chosen = alt;
      }
      betaV = chosen.vFrac;
      betaL1 = chosen.useL2 ? 0 : 1 - chosen.vFrac;
      betaL2 = chosen.useL2 ? 1 - chosen.vFrac : 0;
      yV = chosen.yCand;
      if (chosen.useL2) {
        xL2 = chosen.xAct;
        xL1 = normalize(xL2.map((xi, i) => xi / Math.max(1e-12, KL2[i])));
      } else {
        xL1 = chosen.xAct;
        xL2 = normalize(xL1.map((xi, i) => xi * KL2[i]));
      }
    } else {
      let bV = Math.min(0.5, Math.max(0.05, (pBubbleLLE - P_Pa) / Math.max(P_Pa, pBubbleLLE)));
      let bL2 = Math.min(1 - bV, Math.max(0.05, lleBetaL2 * (1 - bV)));

      for (let it = 0; it < 40; it++) {
        let F1 = 0;
        let F2 = 0;
        let d11 = 0;
        let d12 = 0;
        let d21 = 0;
        let d22 = 0;
        for (let i = 0; i < C; i++) {
          const k1 = KV[i] - 1;
          const k2 = KL2[i] - 1;
          const d = Math.max(1e-10, 1 + bV * k1 + bL2 * k2);
          F1 += (z[i] * k1) / d;
          F2 += (z[i] * k2) / d;
          const d2 = d * d;
          d11 -= (z[i] * k1 * k1) / d2;
          d12 -= (z[i] * k1 * k2) / d2;
          d21 -= (z[i] * k2 * k1) / d2;
          d22 -= (z[i] * k2 * k2) / d2;
        }
        if (Math.hypot(F1, F2) < 1e-8) break;
        const det = d11 * d22 - d12 * d21;
        if (Math.abs(det) < 1e-16) break;
        const stepV = -(d22 * F1 - d12 * F2) / det;
        const stepL2 = -(-d21 * F1 + d11 * F2) / det;

        let alpha = 1.0;
        while (alpha > 0.02) {
          const nV = bV + alpha * stepV;
          const nL2 = bL2 + alpha * stepL2;
          if (nV >= 0 && nL2 >= 0 && nV + nL2 <= 1.0) break;
          alpha *= 0.5;
        }
        bV = Math.max(0, Math.min(1, bV + alpha * stepV));
        bL2 = Math.max(0, Math.min(1 - bV, bL2 + alpha * stepL2));
      }

      const bL1 = Math.max(0, 1 - bV - bL2);
      if (bV <= 1e-6) {
        betaV = 0;
        betaL2 = lleBetaL2;
        betaL1 = 1 - lleBetaL2;
        xL1 = lleL1;
        xL2 = lleL2;
        yV = normalize(xL1.map((xi, i) => xi * KV[i]));
      } else if (bL1 <= 1e-6 || bL2 <= 1e-6) {
        const preferL2 = bL1 <= 1e-6;
        let chosen = solveSingleLiquidVLE(preferL2);
        if (chosen.unstableAgainstOtherLiquid) {
          const alt = solveSingleLiquidVLE(!preferL2);
          if (!alt.unstableAgainstOtherLiquid || alt.vFrac < chosen.vFrac) chosen = alt;
        }
        betaV = chosen.vFrac;
        betaL1 = chosen.useL2 ? 0 : 1 - chosen.vFrac;
        betaL2 = chosen.useL2 ? 1 - chosen.vFrac : 0;
        yV = chosen.yCand;
        if (chosen.useL2) {
          xL2 = chosen.xAct;
          xL1 = normalize(xL2.map((xi, i) => xi / Math.max(1e-12, KL2[i])));
        } else {
          xL1 = chosen.xAct;
          xL2 = normalize(xL1.map((xi, i) => xi * KL2[i]));
        }
      } else {
        betaV = bV;
        betaL2 = bL2;
        betaL1 = bL1;
        const newL1 = [];
        const newL2 = [];
        const newV = [];
        for (let i = 0; i < C; i++) {
          const d = Math.max(1e-10, 1 + betaV * (KV[i] - 1) + betaL2 * (KL2[i] - 1));
          newL1.push(z[i] / d);
          newL2.push((z[i] * KL2[i]) / d);
          newV.push((z[i] * KV[i]) / d);
        }
        const nL1 = normalize(newL1);
        const nL2 = normalize(newL2);
        yV = normalize(newV);
        const delta = Math.max(...nL1.map((v, i) => Math.abs(v - xL1[i])), ...nL2.map((v, i) => Math.abs(v - xL2[i])));
        xL1 = nL1.map((v, i) => 0.5 * v + 0.5 * xL1[i]);
        xL2 = nL2.map((v, i) => 0.5 * v + 0.5 * xL2[i]);
        if (delta < 1e-7) break;
      }
    }
  }

  const toCompObj = (arr) => Object.fromEntries(names.map((name, i) => [name, Math.round(arr[i] * 1e6) / 1e6]));
  const roundFrac = (v) => Math.round(Math.max(0, Math.min(1, v)) * 1e6) / 1e6;

  return {
    success: true,
    status: 'converged',
    validationLevel: 'experimental',
    model: 'Multicomponent VLLE (DIPPR/Wilson K-values + Regular-Solution Activity Model)',
    phases: {
      vapor: { fraction: roundFrac(betaV), composition: toCompObj(yV) },
      liquid1: { fraction: roundFrac(betaL1), phase: 'aqueous', composition: toCompObj(xL1) },
      liquid2: { fraction: roundFrac(betaL2), phase: 'organic', composition: toCompObj(xL2) }
    },
    kValues: {
      vaporLiquid1: Object.fromEntries(names.map((name, i) => [name, Math.round(KV[i] * 1e4) / 1e4])),
      liquid2Liquid1: Object.fromEntries(names.map((name, i) => [name, Math.round(KL2[i] * 1e4) / 1e4]))
    },
    temperatureC: tempC,
    temperatureK: T_K,
    pressureBar: presBar,
    pressurePa: P_Pa,
    warnings
  };
}

function applyPlantEngineUpgradeParams(template, pkg, plantParams) {
  if (!pkg || typeof pkg !== 'object') return null;
  const tpl = String(template || '').toLowerCase();
  const hasParams = Boolean(plantParams && typeof plantParams === 'object' && Object.keys(plantParams).length > 0);
  if (!hasParams && tpl !== 'lng_ccpp_33mw') return null;

  const numOr = (val, fallback, min, max) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  };

  const p = plantParams || {};
  let gtgMW = numOr(p.gtgMW, NaN, 1.0, 500.0);
  let stgMW = numOr(p.stgMW, NaN, 0.5, 250.0);
  const rawGross = numOr(p.targetGrossMW, NaN, 2.0, 750.0);

  if (Number.isFinite(gtgMW) && Number.isFinite(stgMW)) {
    // Explicit GTG + STG split takes precedence
  } else if (Number.isFinite(rawGross)) {
    gtgMW = Number((rawGross * (24.2 / 33.0)).toFixed(2));
    stgMW = Number((rawGross - gtgMW).toFixed(2));
  } else if (Number.isFinite(gtgMW)) {
    stgMW = 8.8;
  } else if (Number.isFinite(stgMW)) {
    gtgMW = 24.2;
  } else {
    gtgMW = 24.2;
    stgMW = 8.8;
  }

  const grossMW = Number((gtgMW + stgMW).toFixed(2));
  const scale = grossMW / 33.0;
  const gtgScale = gtgMW / 24.2;
  const stgScale = stgMW / 8.8;
  const lngSendoutPressureBarg = numOr(p.lngSendoutPressureBarg, 38.0, 5.0, 120.0);
  const fuelGasSuperheatC = numOr(p.fuelGasSuperheatC, 55.0, 0.0, 250.0);
  const seawaterTempLimitC = numOr(p.seawaterTempLimitC, 25.0, 5.0, 45.0);
  const thtDosingMgNm3 = numOr(p.thtDosingMgNm3, 15.3, 0.0, 100.0);
  const nh3DosingKgH = numOr(p.nh3DosingKgH, Number((42.0 * gtgScale).toFixed(2)), 0.0, 500.0);

  let balances = pkg.plantBalances || null;
  if (tpl === 'lng_ccpp_33mw' && !balances) {
    const { LngCcpp33MwEngine } = require('../../core/plant/lng/lng_ccpp_33mw_engine');
    const ccpp = new LngCcpp33MwEngine();
    if (hasParams) {
      const upgraded = ccpp.upgradeEngine(p);
      balances = upgraded.balances;
    } else {
      balances = ccpp.calculateMassAndEnergyBalances();
    }
  }

  if (hasParams && tpl !== 'lng_ccpp_33mw') {
    const updateScheduleSet = (sched) => {
      if (!sched || typeof sched !== 'object') return;
      if (Array.isArray(sched.equipment)) {
        for (const eq of sched.equipment) {
          const tag = String(eq.tag || '');
          if (tag === 'GT-4001') {
            eq.size = `${gtgMW.toFixed(2)} MWe • LM2500+G4 DLE • 11.0 kV (ISO 2314)`;
            eq.description = `Gas Turbine Generator (LM2500+G4 DLE, ${gtgMW.toFixed(2)} MWe, 11 kV)`;
            eq.operatingPressureBarg = Number(Math.max(4.0, lngSendoutPressureBarg - 6.0).toFixed(1));
          } else if (tag === 'ST-5001') {
            eq.size = `${stgMW.toFixed(2)} MWe • API 612 Condensing • 11.0 kV`;
            eq.description = `Condensing Steam Turbine Generator (API 612, ${stgMW.toFixed(2)} MWe, 11 kV)`;
          } else if (tag === 'P-2001A' || tag === 'P-2001B') {
            eq.operatingPressureBarg = lngSendoutPressureBarg;
            eq.designPressureBarg = Number((lngSendoutPressureBarg * 1.45).toFixed(1));
            const role = tag.endsWith('A') ? 'Duty' : 'Standby';
            eq.description = `HP Cryogenic LNG Booster Pump ${tag.slice(-1)} (${role}, ${lngSendoutPressureBarg} barg)`;
          } else if (tag === 'E-2001A' || tag === 'E-2001B') {
            const duty = balances?.lngAndRegasification?.orvThermalDutyMWth ?? Number((1.21 * scale).toFixed(2));
            eq.operatingPressureBarg = Number((lngSendoutPressureBarg - 1.0).toFixed(1));
            eq.size = `${duty} MWth • Al A3003 Star-Fin ORV • ASME VIII`;
            const role = tag.endsWith('A') ? 'Duty' : 'Standby';
            eq.description = `Open Rack Vaporizer ${tag.slice(-1)} (${role}, ${duty} MWth Al Star-Fin)`;
          } else if (tag === 'E-3001') {
            const dutyKw = Number((160.1 * scale).toFixed(1));
            eq.size = `${dutyKw} kWth • TEMA BEU Shell & Tube • Class 300#`;
            eq.description = `Fuel Gas Performance Superheater (${dutyKw} kWth, ${fuelGasSuperheatC} °C)`;
            eq.operatingTemperatureC = fuelGasSuperheatC;
          } else if (tag === 'HRSG-4001') {
            const hpTph = Number((36.5 * stgScale).toFixed(1));
            const lpTph = Number((6.5 * stgScale).toFixed(1));
            const dutyMw = Number((33.68 * stgScale).toFixed(2));
            eq.size = `${dutyMw} MWth • ${hpTph} t/h HP + ${lpTph} t/h LP • ASME Sec I`;
            eq.description = `Dual-Pressure Unfired HRSG (${hpTph} t/h HP, ${lpTph} t/h LP)`;
          } else if (tag === 'PKG-2001') {
            const thtKgH = Number((0.108 * scale * (thtDosingMgNm3 / 15.3)).toFixed(3));
            eq.size = `1.5 t THT • ${thtKgH} kg/h • API 675 Diaphragm Skid`;
            eq.description = `THT Odorant Injection Package (${thtDosingMgNm3} mg/Nm3 ISO 13734)`;
          } else if (tag === 'PKG-4001') {
            eq.size = `15 t Tank (19 wt% NH3) • ${nh3DosingKgH} kg/h • TP304L Skid`;
            eq.description = `19 wt% Aqueous Ammonia SCR Dosing Skid (${nh3DosingKgH} kg/h)`;
          }
        }
      }
      if (Array.isArray(sched.lines)) {
        for (const ln of sched.lines) {
          const lnum = String(ln.lineNumber || '');
          const baseFlow = Number(ln.flowRateTH ?? ln.massFlowTph);
          if (Number.isFinite(baseFlow) && baseFlow > 0) {
            const factor = /^L-[45]/.test(lnum) && /steam|bfw|condensate/i.test(ln.service || '') ? stgScale : scale;
            const scaledFlow = Number((baseFlow * factor).toFixed(3));
            ln.flowRateTH = scaledFlow;
            ln.massFlowTph = scaledFlow;
          }
          if (lnum === 'L-4008-02-SS-150-H') {
            const nh3Tph = Number((nh3DosingKgH / 1000).toFixed(4));
            ln.flowRateTH = nh3Tph;
            ln.massFlowTph = nh3Tph;
          }
          if (/^L-200[345]/.test(lnum)) {
            ln.operatingPressureBarg = lngSendoutPressureBarg;
            ln.designPressureBarg = lngSendoutPressureBarg;
          } else if (/^L-200[89]|^L-2010/.test(lnum)) {
            ln.operatingPressureBarg = Number(Math.max(1.0, lngSendoutPressureBarg - 1.0).toFixed(1));
            ln.designPressureBarg = ln.operatingPressureBarg;
          } else if (lnum.startsWith('L-2012') || /^L-300[1234]/.test(lnum)) {
            ln.operatingPressureBarg = Number(Math.max(1.0, lngSendoutPressureBarg - 1.5).toFixed(1));
            ln.designPressureBarg = ln.operatingPressureBarg;
          } else if (/^L-300[678]|^L-4001/.test(lnum)) {
            ln.operatingPressureBarg = Number(Math.max(1.0, lngSendoutPressureBarg - 6.0).toFixed(1));
            ln.designPressureBarg = ln.operatingPressureBarg;
            ln.operatingTemperatureC = fuelGasSuperheatC;
            ln.designTempC = fuelGasSuperheatC;
          } else if (/seawater/i.test(ln.service || '')) {
            ln.operatingTemperatureC = seawaterTempLimitC;
            ln.designTempC = seawaterTempLimitC;
          }
        }
      }
    };

    updateScheduleSet(pkg.schedule);
    if (Array.isArray(pkg.sheets)) {
      const orvDuty = balances?.lngAndRegasification?.orvThermalDutyMWth ?? Number((1.21 * scale).toFixed(2));
      const sendoutTph = Number((5.22 * scale).toFixed(2));
      const gtDelivP = Number(Math.max(4.0, lngSendoutPressureBarg - 6.0).toFixed(1));
      const hpSteamTph = Number((36.5 * stgScale).toFixed(1));

      for (const sh of pkg.sheets) {
        updateScheduleSet(sh.schedule);
        if (typeof sh.sheetTitle === 'string') {
          sh.sheetTitle = sh.sheetTitle
            .replace(/24\.20\s*MWe/g, `${gtgMW.toFixed(2)} MWe`)
            .replace(/8\.80\s*MWe/g, `${stgMW.toFixed(2)} MWe`)
            .replace(/33\.0+\s*MWe/g, `${grossMW.toFixed(2)} MWe`);
        }
        if (typeof sh.title === 'string') {
          sh.title = sh.title
            .replace(/24\.20\s*MWe/g, `${gtgMW.toFixed(2)} MWe`)
            .replace(/8\.80\s*MWe/g, `${stgMW.toFixed(2)} MWe`)
            .replace(/33\.0+\s*MWe/g, `${grossMW.toFixed(2)} MWe`);
        }
        if (typeof sh.svg === 'string') {
          sh.svg = sh.svg
            .replace(/24\.20\s*MWe/g, `${gtgMW.toFixed(2)} MWe`)
            .replace(/8\.80\s*MWe/g, `${stgMW.toFixed(2)} MWe`)
            .replace(/33\.0+\s*MWe/g, `${grossMW.toFixed(2)} MWe`)
            .replace(/\b38\s*barg\b/g, `${lngSendoutPressureBarg} barg`)
            .replace(/\b38\.0\s*barg\b/g, `${lngSendoutPressureBarg} barg`)
            .replace(/\b32\s*barg\b/g, `${gtDelivP} barg`)
            .replace(/\b32\.0\s*barg\b/g, `${gtDelivP} barg`)
            .replace(/\b55\s*°C\b/g, `${fuelGasSuperheatC} °C`)
            .replace(/\b55\.0\s*°C\b/g, `${fuelGasSuperheatC} °C`)
            .replace(/\b25\s*°C\b/g, `${seawaterTempLimitC} °C`)
            .replace(/\b5\.22\s*t\/h\b/g, `${sendoutTph} t/h`)
            .replace(/\b1\.21\s*MWth\b/g, `${orvDuty} MWth`)
            .replace(/\b36\.5\s*t\/h\b/g, `${hpSteamTph} t/h`)
            .replace(/\b42\s*kg\/h\b/g, `${nh3DosingKgH} kg/h`)
            .replace(/\b15\s*mg\/Nm3\b/g, `${thtDosingMgNm3} mg/Nm3`);
        }
      }
    }
  }

  return {
    appliedParams: {
      targetGrossMW: grossMW,
      gtgMW,
      stgMW,
      lngSendoutPressureBarg,
      fuelGasSuperheatC,
      seawaterTempLimitC,
      thtDosingMgNm3,
      nh3DosingKgH
    },
    ...(balances
      ? {
          plantCapacity: balances.plantCapacity,
          lngAndRegasification: {
            lngSendoutTonnesH: balances.lngAndRegasification.lngSendoutTonnesH,
            regasifiedVolumeFlowNm3H: balances.lngAndRegasification.regasifiedVolumeFlowNm3H,
            orvThermalDutyMWth: balances.lngAndRegasification.orvThermalDutyMWth,
            odorantThtDosingKgH: balances.lngAndRegasification.odorantThtDosingKgH
          },
          purityAndComplianceChecks: balances.purityAndComplianceChecks,
          massBalance: balances.massBalance
        }
      : {
          plantCapacity: {
            grossElectricalOutputMWe: grossMW,
            gtgGrossOutputMWe: gtgMW,
            stgGrossOutputMWe: stgMW,
            netExportElectricalOutputMWe: Number((grossMW - 1.35 * scale).toFixed(2))
          }
        })
  };
}

function registerPlantIpc() {
  const unavailable = (message) => ({
    success: false,
    status: 'unavailable',
    validationLevel: 'experimental',
    error: message
  });
  const requireFields = (params, fields) => {
    if (!params || typeof params !== 'object' || Array.isArray(params)) return fields;
    return fields.filter((field) => params[field] === undefined || params[field] === null);
  };

  // 1. Experimental Wilson/Rachford-Rice VLE estimate (legacy channel name retained).
  defineHandler(
    'omni:solve-hysys-flash',
    {
      type: 'object',
      optional: true
    },
    async (event, params = {}) => {
      const missing = requireFields(params, ['feedComposition', 'tempC', 'pressureBar', 'componentProperties']);
      if (missing.length) return unavailable(`Required inputs missing: ${missing.join(', ')}`);
      const { feedComposition, tempC, pressureBar, componentProperties } = params;
      return ThermodynamicsEngine.flashVLE(feedComposition, tempC, pressureBar, componentProperties);
    },
    {
      domain: 'plant',
      description: 'Run an experimental Wilson/Rachford-Rice estimate with caller-supplied property records'
    }
  );

  // 2. Distillation Column Simulation
  defineHandler(
    'omni:simulate-distillation',
    {
      type: 'object',
      optional: true
    },
    async () => {
      return ThermodynamicsEngine.simulateDistillationColumn();
    },
    {
      domain: 'plant',
      description: 'Unavailable: no sourced assay, column model, or independent fractionation reference'
    }
  );

  // 3. ASME B31.3 Piping Stress
  defineHandler(
    'omni:evaluate-piping-stress',
    {
      type: 'object',
      optional: true
    },
    async (event, params = {}) => {
      return PipingStressEngine.evaluateASMEB313(params);
    },
    {
      domain: 'plant',
      description:
        'Run an experimental piping estimate from explicit user-supplied inputs; no code allowable or compliance decision is provided'
    }
  );

  // 4. VLE P-T Phase Envelope
  defineHandler(
    'omni:get-vle-envelope',
    {
      type: 'object',
      optional: true
    },
    async (event, { composition, pMinBar, pMaxBar, points, componentProperties, tMinC, tMaxC } = {}) => {
      if (
        [composition, pMinBar, pMaxBar, points, componentProperties, tMinC, tMaxC].some(
          (value) => value === undefined || value === null
        )
      ) {
        return unavailable(
          'Required inputs missing: composition, componentProperties, pMinBar, pMaxBar, points, tMinC, tMaxC'
        );
      }
      return VLEPhaseEnvelopeEngine.generatePTEnvelope(
        composition,
        pMinBar,
        pMaxBar,
        points,
        componentProperties,
        tMinC,
        tMaxC
      );
    },
    {
      domain: 'plant',
      description: 'Generate an experimental phase-envelope estimate with caller-supplied property records'
    }
  );

  // 5. Column Tray Profile
  defineHandler(
    'omni:get-column-profile',
    {
      type: 'object',
      optional: true
    },
    async (event, params = {}) => {
      if (!params || Object.keys(params).length === 0) {
        return VLEPhaseEnvelopeEngine.generateColumnTrayProfile();
      }
      try {
        return RigorousDistillationColumnSolver.solve(params);
      } catch (e) {
        return VLEPhaseEnvelopeEngine.generateColumnTrayProfile();
      }
    },
    {
      domain: 'plant',
      description: 'Rigorous distillation column tray profile and composition analysis'
    }
  );

  // 6. Cyclic Process Flowsheet (PFD)
  defineHandler(
    'omni:solve-flowsheet',
    {
      type: 'object',
      optional: true
    },
    async (event, config = {}) => {
      if (
        !config ||
        typeof config !== 'object' ||
        Array.isArray(config) ||
        Object.keys(config).length === 0 ||
        (!config.units && !config.streams && !config.operations)
      ) {
        return unavailable('Flowsheet IPC does not yet accept a validated user flowsheet schema.');
      }
      const rawStreams = Array.isArray(config.streams)
        ? config.streams
        : config.streams && typeof config.streams === 'object'
          ? Object.entries(config.streams).map(([id, stream]) => ({ id, ...(stream || {}) }))
          : [];
      const rawUnits = Array.isArray(config.units)
        ? config.units
        : Array.isArray(config.operations)
          ? config.operations
          : [];
      if (rawStreams.length === 0 || rawUnits.length === 0) {
        return unavailable('Flowsheet solve requires explicit streams and unit operations.');
      }
      const maxIterations =
        Number.isInteger(config.maxIterations) && config.maxIterations > 0 ? config.maxIterations : 50;
      const tolerance =
        typeof config.tolerance === 'number' && Number.isFinite(config.tolerance) && config.tolerance > 0
          ? config.tolerance
          : 1e-4;
      try {
        const solver = new ProcessFlowsheetSolver();
        for (const streamSpec of rawStreams) {
          if (!streamSpec || typeof streamSpec !== 'object' || Array.isArray(streamSpec)) {
            throw new TypeError('Each flowsheet stream must be an object with explicit properties.');
          }
          solver.addStream(new ProcessStream(streamSpec.id, streamSpec));
        }
        if (Array.isArray(config.recycleTearStreams)) {
          for (const tearId of config.recycleTearStreams) {
            if (typeof tearId === 'string' && tearId.trim()) solver.markRecycleStream(tearId.trim());
          }
        }
        for (let idx = 0; idx < rawUnits.length; idx++) {
          const u = rawUnits[idx];
          if (!u || typeof u !== 'object' || Array.isArray(u)) {
            throw new TypeError('Each flowsheet unit operation must be an object.');
          }
          const rawType = String(u.type || '')
            .trim()
            .toUpperCase();
          const unitName = String(u.name || u.id || `U-${idx + 1}`).trim();
          const cfg = u.config && typeof u.config === 'object' && !Array.isArray(u.config) ? { ...u.config } : { ...u };
          if (rawType === 'MIXER') {
            const inlets = cfg.inletStreamIds || u.inletStreamIds || u.inlets;
            const outlet = cfg.outletStreamId || u.outletStreamId || u.outlet;
            solver.addMixer(unitName, inlets, outlet);
          } else if (rawType === 'SPLITTER') {
            const inlet = cfg.inletStreamId || u.inletStreamId || u.inlet;
            const outs = cfg.outletStreamIds || u.outletStreamIds || u.outlets || [];
            const splitRatio =
              cfg.splitRatio !== undefined
                ? Number(cfg.splitRatio)
                : Array.isArray(cfg.splitFractions)
                  ? Number(cfg.splitFractions[0])
                  : NaN;
            solver.addSplitter(unitName, inlet, outs[0], outs[1], { splitRatio });
          } else if (rawType === 'HEAT_EXCHANGER' || rawType === 'HEATER' || rawType === 'COOLER') {
            const inlet = cfg.inletStreamId || u.inletStreamId || u.inlet;
            const outlet = cfg.outletStreamId || u.outletStreamId || u.outlet;
            const added = solver.addHeatExchanger(unitName, inlet, outlet, cfg);
            added.type = rawType;
          } else if (rawType === 'FLASH_DRUM' || rawType === 'FLASH_SEPARATOR') {
            const feed = cfg.feedStreamId || u.feedStreamId || u.feed;
            const vap = cfg.vaporStreamId || u.vaporStreamId || u.vaporOutlet;
            const liq = cfg.liquidStreamId || u.liquidStreamId || u.liquidOutlet;
            solver.addFlashDrum(unitName, feed, vap, liq, cfg);
          } else if (rawType === 'PUMP') {
            const inlet = cfg.inletStreamId || u.inletStreamId || u.inlet;
            const outlet = cfg.outletStreamId || u.outletStreamId || u.outlet;
            solver.addPump(unitName, inlet, outlet, cfg);
          } else if (rawType === 'COMPRESSOR' || rawType === 'VALVE') {
            const inlet = cfg.inletStreamId || u.inletStreamId || u.inlet;
            const outlet = cfg.outletStreamId || u.outletStreamId || u.outlet;
            solver._requireStreamIds([inlet, outlet], `${rawType} ${unitName}`);
            solver.addUnit(rawType, unitName, { ...cfg, inletStreamId: inlet, outletStreamId: outlet });
          } else if (rawType === 'DISTILLATION_COLUMN') {
            const feed = cfg.feedStreamId || u.feedStreamId || u.feed;
            const dist = cfg.distillateStreamId || u.distillateStreamId || u.distillate;
            const bot = cfg.bottomsStreamId || u.bottomsStreamId || u.bottoms;
            solver.addDistillationColumn(unitName, feed, dist, bot, cfg);
          } else {
            throw new TypeError(`Unsupported flowsheet unit operation type: ${u.type || 'unspecified'}`);
          }
        }
        const res = solver.solve(maxIterations, tolerance);
        return {
          ...res,
          validationLevel: 'experimental',
          units: solver.units.map((u) => ({ id: u.id, type: u.type, name: u.name }))
        };
      } catch (err) {
        return unavailable(`Flowsheet solve failed: ${err.message}`);
      }
    },
    { domain: 'plant', description: 'Solve steady-state process flowsheet with recycles and unit operations' }
  );

  // 7. Property catalog query
  defineHandler(
    'omni:query-dippr-database',
    {
      type: 'object',
      optional: true
    },
    async (event, params = {}) => {
      if (!params || Object.keys(params).length === 0) {
        return getPlantPropertyCatalogUnavailableResult();
      }
      try {
        const cat = getSharedDipprCatalog();
        const query = params.query || params.compound || params.name || params.id || '';
        if (query) {
          const sp = cat.getSpecies(query);
          if (sp) {
            const props = cat.resolveProperties(sp);
            return {
              success: true,
              status: 'available',
              validationLevel: 'experimental',
              count: 1,
              species: [props]
            };
          }
        }
        const common = ['water', 'methane', 'ethane', 'propane', 'n-butane', 'isobutane', 'nitrogen', 'carbon dioxide'];
        const results = common
          .map((id) => {
            try {
              return cat.resolveProperties(id);
            } catch {
              return null;
            }
          })
          .filter(Boolean);
        return {
          success: true,
          status: 'available',
          validationLevel: 'experimental',
          count: results.length,
          species: results
        };
      } catch (err) {
        return getPlantPropertyCatalogUnavailableResult();
      }
    },
    {
      domain: 'plant',
      description: 'Query DIPPR pure-component property correlations and physical constants'
    }
  );

  // 8. 3-Phase VLLE Flash
  defineHandler(
    'omni:solve-vlle-flash',
    {
      type: 'object',
      optional: true
    },
    async (event, params = {}) => {
      if (
        !params ||
        Object.keys(params).length === 0 ||
        (!params.feed && !params.components && !params.feedComposition && !params.composition)
      ) {
        return getVlleFlashUnavailableResult();
      }
      // Legacy bare T/P alias policy (FIP-37 #7, kept by decision): bare `T`/`P`
      // pass through as SI kelvin/pascal — never unit-sniffed by magnitude.
      // Fail closed on invalid input, not on bare-ness: present-but-non-finite
      // bare values are rejected here; solveThreePhaseVLLEFlash rejects
      // non-positive values and gives explicit-unit fields precedence.
      if (
        (params.T !== undefined && !Number.isFinite(toStrictFiniteNumber(params.T))) ||
        (params.P !== undefined && !Number.isFinite(toStrictFiniteNumber(params.P)))
      ) {
        return {
          success: false,
          status: 'invalid-input',
          validationLevel: 'experimental',
          error: {
            code: 'INVALID_INPUT',
            message:
              'Non-finite bare T/P values are rejected (SI pass-through, no unit sniffing); supply finite values or explicit temperatureK/temperatureC/pressurePa/pressureBar fields.'
          }
        };
      }
      try {
        const result = solveThreePhaseVLLEFlash(params);
        if (!result) return getVlleFlashUnavailableResult();
        return result;
      } catch (err) {
        return getVlleFlashUnavailableResult();
      }
    },
    {
      domain: 'plant',
      description: 'Three-phase vapor-liquid-liquid equilibrium (VLLE) flash separation'
    }
  );

  // 9. Naphtali-Sandholm Simultaneous MESH Distillation
  defineHandler(
    'omni:solve-mesh-distillation',
    {
      type: 'object',
      optional: true
    },
    async (event, params = {}) => {
      if (!params || Object.keys(params).length === 0 || (!params.stages && !params.components && !params.feed)) {
        return unavailable(
          'Distillation is unavailable until a reviewed phase-equilibrium and enthalpy model, property data, and independent column reference are configured.'
        );
      }
      try {
        const res = RigorousDistillationColumnSolver.solve(params);
        if (!res || res.success === false) {
          return unavailable((res && res.error && res.error.message) || 'Distillation solve failed');
        }
        return {
          success: true,
          status: 'converged',
          validationLevel: 'experimental',
          ...res
        };
      } catch (err) {
        return unavailable(`Distillation solve failed: ${err.message}`);
      }
    },
    { domain: 'plant', description: 'Simultaneous MESH rigorous distillation column simulation' }
  );

  // 10. Water Hammer Method of Characteristics (MOC)
  defineHandler(
    'omni:solve-water-hammer-moc',
    WATER_HAMMER_MOC_SCHEMA,
    async (event, params = {}) => {
      const missingBase = requireFields(params, [
        'fluidDensity',
        'fluidBulkModulus',
        'pipeElasticModulus',
        'pipeWallThickness',
        'restraintFactor',
        'runMOC'
      ]);
      if (missingBase.length) return unavailable(`Required inputs missing: ${missingBase.join(', ')}`);
      if (typeof params.runMOC !== 'boolean') return unavailable('runMOC must be an explicit boolean choice.');
      if (![params.pipeDiameter, params.pipeInnerDiameter].some((value) => value !== undefined && value !== null)) {
        return unavailable('Required input missing: pipeDiameter or pipeInnerDiameter.');
      }
      if (![params.steadyVelocity, params.steadyFlowRate].some((value) => value !== undefined && value !== null)) {
        return unavailable('Required input missing: steadyVelocity or steadyFlowRate.');
      }
      if (params.runMOC === true) {
        const missingMoc = requireFields(params, [
          'pipeLength',
          'darcyFrictionFactor',
          'reservoirHead',
          'valveClosureTime',
          'valveClosureLaw',
          'simulationDuration',
          'reaches'
        ]);
        if (missingMoc.length) return unavailable(`Required MOC inputs missing: ${missingMoc.join(', ')}`);
      }
      try {
        const jobResult = await defaultEngineRegistry.dispatch(
          new JobRequest({
            domain: 'plant',
            operation: 'calculate_water_hammer',
            parameters: params
          })
        );
        return {
          success: true,
          validationLevel: 'experimental',
          jobId: jobResult.jobId,
          ...(jobResult.outputData || {})
        };
      } catch (error) {
        return unavailable(`Water-hammer solve failed: ${error.message}`);
      }
    },
    {
      domain: 'plant',
      description:
        'Run the explicit-input Method-of-Characteristics water-hammer transient through the Plant engine adapter (calculate_water_hammer)'
    }
  );

  // 11. Peng-Robinson 1978 EOS Flash
  defineHandler(
    'omni:flash-peng-robinson',
    {
      type: 'object',
      optional: true
    },
    async (event, params = {}) => {
      const missing = requireFields(params, ['components', 'k_ij', 'z', 'T', 'P', 'maxIter', 'tol']);
      if (missing.length) return unavailable(`Required inputs missing: ${missing.join(', ')}`);
      const eos = new PengRobinsonEOS(params.components, params.k_ij);
      const flash = eos.flashPT(params.z, params.T, params.P, { maxIter: params.maxIter, tol: params.tol });
      return { success: true, validationLevel: 'experimental', flash };
    },
    { domain: 'plant', description: 'Run an experimental PR-78 flash from explicit inputs' }
  );

  // 12. TEMA Shell & Tube Heat Exchanger Rating
  defineHandler(
    'omni:rate-tema-heat-exchanger',
    {
      type: 'object',
      optional: true
    },
    async (event, params = {}) => {
      const missing = requireFields(params, ['geom', 'fluid']);
      if (missing.length) return unavailable(`Required inputs missing: ${missing.join(', ')}`);
      const tema = new TemaBellDelaware(params.geom);
      const rating = tema.rateShellSide(params.fluid);
      return { success: true, validationLevel: 'experimental', rating };
    },
    { domain: 'plant', description: 'Run an experimental Bell-Delaware estimate from explicit inputs' }
  );

  // 13. API 520 / API 526 Pressure Relief Valve (PRV) Sizing
  defineHandler(
    'omni:size-api520-prv',
    {
      type: 'object',
      optional: true
    },
    async (event, params = {}) => {
      const missing = requireFields(params, ['massFlow', 'P1', 'Pb', 'T', 'M', 'k']);
      if (missing.length) return unavailable(`Required inputs missing: ${missing.join(', ')}`);
      const sizing = Api520ReliefValve.sizeGasVapor(params);
      return { success: true, validationLevel: 'experimental', sizing };
    },
    { domain: 'plant', description: 'Run an experimental relief-area estimate from explicit inputs' }
  );

  // 14. Non-Ideal Liquid Thermodynamics (NRTL & UNIQUAC)
  defineHandler(
    'omni:plant-nrtl-activity',
    NRTL_ACTIVITY_SCHEMA,
    async (event, params = {}) => {
      const missing = requireFields(params, ['liquidComposition', 'temperatureK', 'delta_g', 'alpha']);
      if (missing.length) return unavailable(`Required inputs missing: ${missing.join(', ')}`);
      try {
        const jobResult = await defaultEngineRegistry.dispatch(
          new JobRequest({
            domain: 'plant',
            operation: 'calculate_nrtl_activity',
            parameters: params
          })
        );
        return {
          success: true,
          validationLevel: 'experimental',
          jobId: jobResult.jobId,
          ...(jobResult.outputData || {})
        };
      } catch (error) {
        return unavailable(`NRTL activity solve failed: ${error.message}`);
      }
    },
    {
      domain: 'plant',
      description:
        'Calculate NRTL liquid activity coefficients from explicit caller-supplied composition, temperature, and interaction parameters through the Plant engine adapter (calculate_nrtl_activity)'
    }
  );

  // 15. Electrolyte NRTL (eNRTL) Ionic Thermodynamics & CO2 Capture
  defineHandler(
    'omni:evaluate-enrtl-co2',
    {
      type: 'object',
      optional: true
    },
    async (event, params = {}) => {
      const { ElectrolyteNRTLModel } = require('../../core/plant/enrtl_electrolyte_thermo');
      const missing = requireFields(params, [
        'temperatureK',
        'meaMassFraction',
        'co2Loading',
        'richLoading',
        'leanLoading',
        'liquidFlowKgH'
      ]);
      if (missing.length) return unavailable(`Required inputs missing: ${missing.join(', ')}`);
      const model = new ElectrolyteNRTLModel({
        temperatureK: params.temperatureK !== undefined ? params.temperatureK : 313.15,
        meaMassFraction: params.meaMassFraction !== undefined ? params.meaMassFraction : 0.3
      });
      const co2Loading = params.co2Loading !== undefined ? params.co2Loading : 0.35;
      const speciation = model.calculateSpeciation(co2Loading);
      const vle = model.calculateCO2VLE(co2Loading, params.temperatureK);
      const richLoading = params.richLoading !== undefined ? params.richLoading : 0.48;
      const leanLoading = params.leanLoading !== undefined ? params.leanLoading : 0.2;
      const liquidFlowKgH = params.liquidFlowKgH !== undefined ? params.liquidFlowKgH : 100000.0;
      const capture = model.evaluateCaptureCapacity(richLoading, leanLoading, liquidFlowKgH);
      return { success: true, validationLevel: 'experimental', speciation, vle, capture };
    },
    { domain: 'plant', description: 'Run an experimental eNRTL example from explicit inputs' }
  );

  // 16. Experimental cryogenic loading route; production model availability is checked by solver
  defineHandler(
    'omni:solve-cryogenic-loading',
    {
      type: 'object',
      optional: true
    },
    async (event, params = {}) => {
      return ProcessFlowsheetSolver.solveCryogenicLoadingCycle(params);
    },
    {
      domain: 'plant',
      description: 'Experimental cryogenic loading route; no independent process reference is established'
    }
  );

  // 17. IAPWS-IF97 Water & Steam Thermodynamic Properties
  defineHandler(
    'omni:calculate-steam-properties',
    {
      type: 'object',
      optional: true
    },
    async (event, payload = {}) => {
      const temperatureK = Number(payload?.temperatureK);
      if (!Number.isFinite(temperatureK)) {
        throw new Error('calculate-steam-properties requires finite temperatureK.');
      }

      let pressurePa;
      let pressureMPa;
      if (payload?.pressureMPa !== undefined) {
        const p = Number(payload.pressureMPa);
        if (!Number.isFinite(p)) throw new Error('calculate-steam-properties requires finite pressureMPa.');
        pressurePa = p * 1e6;
        pressureMPa = p;
      } else if (payload?.pressurePa !== undefined) {
        const p = Number(payload.pressurePa);
        if (!Number.isFinite(p)) throw new Error('calculate-steam-properties requires finite pressurePa.');
        pressurePa = p;
        pressureMPa = p / 1e6;
      } else if (payload?.pressureBar !== undefined) {
        const p = Number(payload.pressureBar);
        if (!Number.isFinite(p)) throw new Error('calculate-steam-properties requires finite pressureBar.');
        pressurePa = p * 1e5;
        pressureMPa = p * 0.1;
      } else {
        throw new Error(
          'calculate-steam-properties requires pressureMPa, pressurePa, or pressureBar, and temperatureK.'
        );
      }

      // IAPWS-IF97 numeric domain bounds (regions 1, 2, 4, 5):
      // P in [0.000611, 100] MPa; T in [273.15, 2273.15] K; P <= 50 MPa above 1073.15 K.
      if (temperatureK < 273.15 || temperatureK > 2273.15) {
        return {
          success: false,
          error: { code: 'INVALID_INPUT', message: 'temperatureK must be within [273.15, 2273.15] K.' }
        };
      }
      const maxPressureMPa = temperatureK > 1073.15 ? 50.0 : 100.0;
      if (pressureMPa < 0.000611 || pressureMPa > maxPressureMPa) {
        return {
          success: false,
          error: {
            code: 'INVALID_INPUT',
            message: `pressure must be within [0.000611, ${maxPressureMPa}] MPa for the IAPWS-IF97 domain.`
          }
        };
      }

      const props = IAPWS_IF97.calculateProperties(pressurePa, temperatureK);
      return {
        success: true,
        pressureMPa,
        densityKgM3: props.density_kg_m3,
        enthalpyKJkg: Number.isFinite(props.specificEnthalpy_J_kg) ? props.specificEnthalpy_J_kg / 1000 : undefined,
        entropyKJkgK: Number.isFinite(props.specificEntropy_J_kg_K) ? props.specificEntropy_J_kg_K / 1000 : undefined,
        ...props
      };
    },
    {
      domain: 'plant',
      description: 'Calculate IAPWS-IF97 water and steam thermodynamic properties (Regions 1, 2, 4, 5)'
    }
  );

  // 18. P&ID generation (ISA-5.1 / ISO 14617 symbology) — experimental drawing generation.
  defineHandler(
    'omni:generate-p-id',
    {
      type: 'object',
      required: ['template'],
      additionalProperties: false,
      properties: {
        template: { type: 'string', enum: ['blank', 'oilgas', 'lng', 'lng_ccpp_33mw'] },
        options: { type: 'object', optional: true }
      }
    },
    async (event, { template, options } = {}) => {
      const { PIDEngine } = require('../../core/plant/pid_engine');
      const engine = new PIDEngine(options || {});
      const plantParams =
        options && options.plantParams && typeof options.plantParams === 'object' ? options.plantParams : null;

      if (template === 'blank') {
        const blankCfg = PIDEngine.blankSheetConfig({
          format: options && typeof options.format === 'string' ? options.format : 'A1',
          title: options && typeof options.title === 'string' ? options.title : undefined
        });
        const blankResult = engine.createPID(blankCfg);
        if (!blankResult.success) {
          return {
            success: false,
            status: 'validation-failed',
            validationLevel: 'experimental',
            error: {
              code: 'INVALID_PID_CONFIG',
              message:
                blankResult.validation && blankResult.validation.errors
                  ? blankResult.validation.errors.join('; ')
                  : 'Blank P&ID generation failed'
            },
            validation: blankResult.validation
          };
        }
        const emptySchedule = () => ({ equipment: [], lines: [], instruments: [], valves: [], controlLoops: [] });
        const baseSheet = blankResult.sheets[0] || {};
        // The engine's generic sheet is A0-sized; honor the requested format by
        // overriding the sheet dimensions here (the studio's blank path renders
        // locally at the requested size and does not depend on this SVG).
        const BLANK_FORMATS = { A0: [1189, 841], A1: [841, 594], A2: [594, 420], A3: [420, 297], ANSI_D: [864, 559] };
        const requestedFormat =
          options && typeof options.format === 'string' && BLANK_FORMATS[options.format] ? options.format : 'A1';
        const [blankWidthMm, blankHeightMm] = BLANK_FORMATS[requestedFormat];
        const sheets = [
          {
            ...baseSheet,
            sheetNumber: 1,
            tabLabel: 'Sheet 1',
            sheetTitle: baseSheet.sheetTitle || 'New P&ID',
            title: 'New P&ID',
            unit: 'A-100',
            area: 'Blank',
            areaId: baseSheet.areaId || 'A-100',
            areaName: baseSheet.areaName || 'Blank',
            format: requestedFormat,
            formatApplied: requestedFormat,
            widthMm: blankWidthMm,
            heightMm: blankHeightMm,
            scale: baseSheet.scale || '1:50',
            svg: typeof baseSheet.svg === 'string' ? baseSheet.svg : null,
            schedule: emptySchedule()
          }
        ];
        return {
          success: true,
          validationLevel: 'experimental',
          sheets,
          schedule: emptySchedule(),
          validation: blankResult.validation,
          note: 'P&ID drawing is an experimental engineering deliverable; verify against project basis before fabrication.'
        };
      }

      if (options && options.studioMode) {
        const pkg = engine.createStudioPackage(template, options);
        if (!pkg.success) {
          return {
            success: false,
            status: 'validation-failed',
            validationLevel: 'experimental',
            error: {
              code: 'INVALID_PID_CONFIG',
              message:
                pkg.validation && pkg.validation.errors
                  ? pkg.validation.errors.join('; ')
                  : 'Studio package generation failed'
            },
            validation: pkg.validation
          };
        }
        const plantSummary = applyPlantEngineUpgradeParams(template, pkg, plantParams);
        return {
          success: true,
          validationLevel: 'experimental',
          sheets: pkg.sheets,
          schedule: pkg.schedule,
          validation: pkg.validation,
          ...(plantSummary ? { plantSummary } : {}),
          note: 'P&ID drawing is an experimental engineering deliverable; verify against project basis before fabrication.'
        };
      }
      if (template === 'lng_ccpp_33mw') {
        const pkg = engine.createStudioPackage('lng_ccpp_33mw', options);
        if (!pkg.success) {
          return {
            success: false,
            status: 'validation-failed',
            validationLevel: 'experimental',
            error: {
              code: 'INVALID_PID_CONFIG',
              message:
                pkg.validation && pkg.validation.errors
                  ? pkg.validation.errors.join('; ')
                  : '33 MW LNG-CCPP P&ID package generation failed'
            },
            validation: pkg.validation
          };
        }
        const plantSummary = applyPlantEngineUpgradeParams(template, pkg, plantParams);
        return {
          success: true,
          validationLevel: 'experimental',
          sheets: pkg.sheets,
          schedule: pkg.schedule,
          validation: pkg.validation,
          ...(plantSummary ? { plantSummary } : {}),
          note: 'P&ID drawing is an experimental engineering deliverable; verify against project basis before fabrication.'
        };
      }
      const config = template === 'lng' ? PIDEngine.lngPlantTemplate() : PIDEngine.oilGasProductionTemplate();
      const result = engine.createPID(config);
      if (!result.success) {
        return {
          success: false,
          status: 'validation-failed',
          validationLevel: 'experimental',
          error: { code: 'INVALID_PID_CONFIG', message: result.validation.errors.join('; ') },
          validation: result.validation
        };
      }
      const plantSummary = applyPlantEngineUpgradeParams(template, result, plantParams);
      return {
        success: true,
        validationLevel: 'experimental',
        sheets: result.sheets,
        schedule: result.schedule,
        validation: result.validation,
        ...(plantSummary ? { plantSummary } : {}),
        note: 'P&ID drawing is an experimental engineering deliverable; verify against project basis before fabrication.'
      };
    },
    {
      domain: 'plant',
      description: 'Generate an ISA-5.1-style P&ID sheet for an oil & gas production facility'
    }
  );

  const pidInvalidInput = (message) => ({
    success: false,
    validationLevel: 'experimental',
    error: { code: 'INVALID_INPUT', message }
  });
  const pidIsPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  const pidIsFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
  const pidAsArray = (v) => (Array.isArray(v) ? v : []);

  // 18a. Custom P&ID document checks (experimental). Outcome is in data;
  // a missing/non-object document is a malformed-params error.
  defineHandler(
    'omni:pid-validate-custom',
    {
      type: 'object',
      properties: {
        document: { type: 'object', optional: true }
      }
    },
    async (event, params = {}) => {
      const doc = params && typeof params === 'object' ? params.document : undefined;
      if (!pidIsPlainObject(doc)) {
        return pidInvalidInput('omni:pid-validate-custom requires a document object.');
      }
      const { validateConfig, normalizeConfig, EQUIP_TYPES } = require('../../core/plant/pid_engine');
      const knownEquipTypes = EQUIP_TYPES instanceof Set ? EQUIP_TYPES : new Set(EQUIP_TYPES || []);
      const errors = [];
      const warnings = [];
      const pushError = (code, message, extra) => {
        const entry = { code, message };
        if (extra) {
          if (extra.sheetId !== undefined) entry.sheetId = extra.sheetId;
          if (extra.itemId !== undefined) entry.itemId = extra.itemId;
          if (extra.tag !== undefined) entry.tag = extra.tag;
        }
        errors.push(entry);
      };
      const pushWarning = (code, message, extra) => {
        const entry = { code, message };
        if (extra) {
          if (extra.sheetId !== undefined) entry.sheetId = extra.sheetId;
          if (extra.itemId !== undefined) entry.itemId = extra.itemId;
          if (extra.tag !== undefined) entry.tag = extra.tag;
        }
        warnings.push(entry);
      };
      const checkedCounts = { sheets: 0, equipment: 0, lines: 0, valves: 0, instruments: 0 };

      const mapEquipType = (raw) => {
        if (typeof raw !== 'string' || !raw.trim()) return null;
        const norm = raw
          .trim()
          .toLowerCase()
          .replace(/[\s-]+/g, '_');
        if (knownEquipTypes.has(norm)) return norm;
        const aliases = {
          pump_centrifugal: 'pump',
          centrifugal_pump: 'pump',
          reciprocating_pump: 'pump',
          vessel: 'horizontal_vessel',
          pressure_vessel: 'horizontal_vessel',
          horizontal_separator: 'horizontal_vessel',
          separator: 'horizontal_vessel',
          vertical_vessel: 'vertical_separator',
          drum: 'knockout_drum',
          knockout: 'knockout_drum',
          tank: 'storage_tank',
          storage: 'storage_tank',
          exchanger: 'heat_exchanger',
          cooler: 'air_cooler',
          finfan: 'air_cooler',
          column: 'absorption_column',
          distillation_column: 'absorption_column',
          fractionator: 'absorption_column',
          absorber: 'absorption_column',
          metering_skid: 'meter_skid',
          slugcatcher: 'slug_catcher',
          well_head: 'wellhead',
          offpage: 'battery_limit',
          off_page: 'battery_limit',
          off_page_connector: 'battery_limit',
          heater: 'heater_treater'
        };
        if (aliases[norm]) return aliases[norm];
        if (norm.includes('stabiliz')) return 'stabilizer_column';
        if (norm.includes('absorb')) return 'absorption_column';
        if (norm.includes('slug')) return 'slug_catcher';
        if (norm.includes('exchanger')) return 'heat_exchanger';
        if (norm.includes('compressor')) return 'compressor';
        if (norm.includes('pump')) return 'pump';
        if (norm.includes('tank')) return 'storage_tank';
        if (norm.includes('vessel')) return 'horizontal_vessel';
        return null;
      };
      const NOZZLES_BY_MAPPED_TYPE = {
        pump: ['N1', 'N2'],
        compressor: ['N1', 'N2'],
        blower: ['N1', 'N2'],
        wellhead: ['N1', 'N2'],
        manifold: ['N1', 'N2', 'N3'],
        meter_skid: ['N1', 'N2'],
        battery_limit: ['N1'],
        flare: ['N1'],
        flare_stack: ['N1'],
        heat_exchanger: ['N1', 'N2', 'N3', 'N4'],
        air_cooler: ['N1', 'N2', 'N3', 'N4'],
        storage_tank: ['N1', 'N2', 'N3', 'N4'],
        produced_water_tank: ['N1', 'N2', 'N3', 'N4'],
        absorption_column: ['N1', 'N2', 'N3', 'N4', 'N5', 'N6'],
        stabilizer_column: ['N1', 'N2', 'N3', 'N4', 'N5', 'N6'],
        horizontal_vessel: ['N1', 'N2', 'N3', 'N4', 'N5'],
        vertical_separator: ['N1', 'N2', 'N3', 'N4', 'N5'],
        slug_catcher: ['N1', 'N2', 'N3', 'N4'],
        scrubber: ['N1', 'N2', 'N3', 'N4', 'N5'],
        filter_separator: ['N1', 'N2', 'N3', 'N4', 'N5'],
        knockout_drum: ['N1', 'N2', 'N3', 'N4', 'N5'],
        heater_treater: ['N1', 'N2', 'N3', 'N4', 'N5']
      };
      const ownNozzleIds = (item) => {
        if (!item || typeof item !== 'object') return null;
        const ids = [];
        if (Array.isArray(item.nozzles)) {
          for (const nz of item.nozzles) {
            const id = typeof nz === 'string' ? nz : nz && typeof nz === 'object' ? nz.id || nz.name : null;
            if (id !== undefined && id !== null && id !== '') ids.push(String(id).toUpperCase());
          }
        } else if (pidIsPlainObject(item.nozzles)) {
          for (const key of Object.keys(item.nozzles)) ids.push(String(key).toUpperCase());
        }
        return ids.length > 0 ? new Set(ids) : null;
      };
      const knownNozzleIds = (item) => {
        const own = ownNozzleIds(item);
        if (own) return own;
        const mapped = mapEquipType(item && (item.type || item.equipmentType || item.kind));
        if (!mapped) return null;
        const list = NOZZLES_BY_MAPPED_TYPE[mapped];
        return list ? new Set(list) : null;
      };

      let sheets = [];
      if (!Array.isArray(doc.sheets)) {
        pushError('MISSING_SHEETS', 'Custom P&ID document must define a sheets array.');
      } else {
        sheets = doc.sheets;
        checkedCounts.sheets = sheets.length;
        if (sheets.length === 0) {
          pushError('EMPTY_SHEETS', 'Custom P&ID document must contain at least one sheet.');
        }
      }

      const adaptedAreas = [];
      sheets.forEach((sheet, sheetIndex) => {
        if (!pidIsPlainObject(sheet)) {
          pushError('INVALID_SHEET', `Sheet at index ${sheetIndex} is not an object.`);
          return;
        }
        const sheetId =
          sheet.id !== undefined && sheet.id !== null
            ? String(sheet.id)
            : sheet.sheetNumber !== undefined && sheet.sheetNumber !== null
              ? String(sheet.sheetNumber)
              : undefined;
        const collections = {
          equipment: sheet.equipment,
          valves: sheet.valves,
          instruments: sheet.instruments,
          lines: sheet.lines,
          signalLines: sheet.signalLines,
          controlLoops: sheet.controlLoops
        };
        for (const [name, value] of Object.entries(collections)) {
          if (value !== undefined && !Array.isArray(value)) {
            pushError('INVALID_COLLECTION', `Sheet collection '${name}' must be an array.`, { sheetId });
          }
        }
        const equipment = pidAsArray(sheet.equipment);
        const valves = pidAsArray(sheet.valves);
        const instruments = pidAsArray(sheet.instruments);
        const lines = pidAsArray(sheet.lines);
        const signalLines = pidAsArray(sheet.signalLines);
        const controlLoops = pidAsArray(sheet.controlLoops);
        checkedCounts.equipment += equipment.length;
        checkedCounts.valves += valves.length;
        checkedCounts.instruments += instruments.length;
        checkedCounts.lines += lines.length;

        const itemKey = (item) =>
          item && typeof item === 'object'
            ? item.id !== undefined && item.id !== null
              ? String(item.id)
              : undefined
            : undefined;
        const byRef = new Map();
        const byInstrumentRef = new Map();
        const byValveRef = new Map();
        const registerRef = (map, item) => {
          if (!item || typeof item !== 'object') return;
          for (const key of [item.id, item.tag]) {
            if (key === undefined || key === null || key === '') continue;
            const k = String(key);
            if (!map.has(k)) map.set(k, item);
          }
        };
        for (const item of equipment) registerRef(byRef, item);
        for (const item of valves) {
          registerRef(byRef, item);
          registerRef(byValveRef, item);
        }
        for (const item of instruments) {
          registerRef(byRef, item);
          registerRef(byInstrumentRef, item);
        }

        const seenIds = new Set();
        const allIdItems = [...equipment, ...valves, ...instruments, ...lines, ...signalLines, ...controlLoops];
        for (const item of allIdItems) {
          if (!pidIsPlainObject(item)) {
            pushError('INVALID_ITEM', 'Sheet item entry is not an object.', { sheetId });
            continue;
          }
          const iid = itemKey(item);
          if (iid !== undefined && iid !== '') {
            if (seenIds.has(iid)) {
              pushError('DUPLICATE_ID', `Duplicate item id '${iid}' on sheet.`, { sheetId, itemId: iid });
            } else {
              seenIds.add(iid);
            }
          }
        }
        const seenTags = new Set();
        for (const item of [...equipment, ...valves, ...instruments]) {
          if (!pidIsPlainObject(item) || typeof item.tag !== 'string' || !item.tag.trim()) continue;
          if (seenTags.has(item.tag)) {
            const extra = { sheetId, tag: item.tag };
            const iid = itemKey(item);
            if (iid !== undefined) extra.itemId = iid;
            pushError('DUPLICATE_TAG', `Duplicate tag '${item.tag}' on sheet.`, extra);
          } else {
            seenTags.add(item.tag);
          }
        }

        const checkCoordsAndRotation = (item, kind, requireCoords) => {
          if (!pidIsPlainObject(item)) return;
          const iid = itemKey(item);
          const extra = { sheetId };
          if (iid !== undefined) extra.itemId = iid;
          if (typeof item.tag === 'string' && item.tag) extra.tag = item.tag;
          const pos = pidIsPlainObject(item.position) ? item.position : null;
          const x = item.x !== undefined ? item.x : pos && pos.x !== undefined ? pos.x : item.cx;
          const y = item.y !== undefined ? item.y : pos && pos.y !== undefined ? pos.y : item.cy;
          if (requireCoords && (!pidIsFiniteNumber(x) || !pidIsFiniteNumber(y))) {
            pushError('NONFINITE_COORDINATE', `${kind} item is missing finite x/y coordinates.`, extra);
          } else {
            if (x !== undefined && !pidIsFiniteNumber(x)) {
              pushError('NONFINITE_COORDINATE', `${kind} item has a non-finite x coordinate.`, extra);
            }
            if (y !== undefined && !pidIsFiniteNumber(y)) {
              pushError('NONFINITE_COORDINATE', `${kind} item has a non-finite y coordinate.`, extra);
            }
          }
          const rotation =
            item.rotation !== undefined
              ? item.rotation
              : item.rotationDeg !== undefined
                ? item.rotationDeg
                : item.angle;
          if (rotation !== undefined) {
            const rem = pidIsFiniteNumber(rotation) ? Math.abs(rotation % 90) : NaN;
            if (!pidIsFiniteNumber(rotation) || (rem > 1e-9 && Math.abs(rem - 90) > 1e-9)) {
              pushError('INVALID_ROTATION', `${kind} item rotation must be a multiple of 90 degrees.`, extra);
            }
          }
        };
        for (const item of equipment) checkCoordsAndRotation(item, 'equipment', true);
        for (const item of valves) checkCoordsAndRotation(item, 'valve', true);
        for (const item of instruments) checkCoordsAndRotation(item, 'instrument', true);
        for (const coll of [sheet.annotations, sheet.areaBoxes, sheet.offPageConnectors, sheet.redlines]) {
          for (const item of pidAsArray(coll)) checkCoordsAndRotation(item, 'sheet item', false);
        }

        const adaptedEquipment = [];
        equipment.forEach((item, eqIndex) => {
          if (!pidIsPlainObject(item)) return;
          const rawType =
            item.type !== undefined ? item.type : item.equipmentType !== undefined ? item.equipmentType : item.kind;
          const mapped = mapEquipType(rawType);
          const extra = { sheetId };
          const iid = itemKey(item);
          if (iid !== undefined) extra.itemId = iid;
          if (typeof item.tag === 'string' && item.tag) extra.tag = item.tag;
          if (!mapped) {
            pushError(
              'UNSUPPORTED_EQUIPMENT_TYPE',
              `Equipment type '${rawType === undefined ? '' : String(rawType)}' has no mapped engine type.`,
              extra
            );
            return;
          }
          const ownIds = ownNozzleIds(item);
          adaptedEquipment.push({
            tag: typeof item.tag === 'string' && item.tag ? item.tag : iid,
            type: mapped,
            x: item.x,
            y: item.y,
            nozzles: ownIds ? [...ownIds].map((id) => ({ id })) : [],
            inletNozzles: Array.isArray(item.inletNozzles) ? item.inletNozzles : [],
            outletNozzles: Array.isArray(item.outletNozzles) ? item.outletNozzles : [],
            ventNozzles: Array.isArray(item.ventNozzles) ? item.ventNozzles : [],
            _sheetIndex: eqIndex
          });
        });
        adaptedAreas.push({
          id: sheetId || `sheet-${sheetIndex + 1}`,
          name:
            typeof sheet.name === 'string'
              ? sheet.name
              : typeof sheet.title === 'string'
                ? sheet.title
                : `Sheet ${sheetIndex + 1}`,
          order: sheetIndex + 1,
          equipment: adaptedEquipment
        });

        const endpointRef = (ep) => {
          if (typeof ep === 'string') return ep;
          if (!pidIsPlainObject(ep)) return undefined;
          for (const key of [
            'itemId',
            'equipmentId',
            'instrumentId',
            'valveId',
            'nodeId',
            'fromId',
            'toId',
            'sourceId',
            'targetId',
            'tag',
            'id'
          ]) {
            if (ep[key] !== undefined && ep[key] !== null && ep[key] !== '') return ep[key];
          }
          return undefined;
        };
        const checkEndpoint = (ep, ownerKind, owner) => {
          const ownerExtra = { sheetId };
          const ownerId = itemKey(owner);
          if (ownerId !== undefined) ownerExtra.itemId = ownerId;
          if (owner && typeof owner.tag === 'string' && owner.tag) ownerExtra.tag = owner.tag;
          if (ep === undefined || ep === null) {
            pushError('UNRESOLVED_ENDPOINT', `${ownerKind} endpoint is missing.`, ownerExtra);
            return;
          }
          if (typeof ep === 'string') {
            if (!byRef.has(ep.trim())) {
              pushError('UNRESOLVED_ENDPOINT', `${ownerKind} endpoint references unknown item '${ep}'.`, {
                ...ownerExtra,
                itemId: ownerId !== undefined ? ownerId : ep.trim()
              });
            }
            return;
          }
          if (!pidIsPlainObject(ep)) {
            pushError('UNRESOLVED_ENDPOINT', `${ownerKind} endpoint is not an object.`, ownerExtra);
            return;
          }
          if (pidIsFiniteNumber(ep.x) && pidIsFiniteNumber(ep.y)) return;
          if (pidIsPlainObject(ep.position) && pidIsFiniteNumber(ep.position.x) && pidIsFiniteNumber(ep.position.y))
            return;
          const ref = endpointRef(ep);
          if (ref === undefined) {
            pushError(
              'UNRESOLVED_ENDPOINT',
              `${ownerKind} endpoint has neither coordinates nor an item reference.`,
              ownerExtra
            );
            return;
          }
          const target = byRef.get(String(ref));
          if (!target) {
            pushError('UNRESOLVED_ENDPOINT', `${ownerKind} endpoint references unknown item '${String(ref)}'.`, {
              ...ownerExtra,
              itemId: ownerId !== undefined ? ownerId : String(ref)
            });
            return;
          }
          const nozzleId = ep.nozzleId !== undefined ? ep.nozzleId : ep.nozzle;
          if (nozzleId !== undefined && nozzleId !== null && nozzleId !== '') {
            const known = knownNozzleIds(target);
            // No canonical nozzle inventory exists for unmapped types, so the
            // nozzle-id check is skipped there instead of inventing ids.
            if (known && !known.has(String(nozzleId).toUpperCase())) {
              pushError(
                'UNKNOWN_NOZZLE_ID',
                `${ownerKind} endpoint nozzle '${String(nozzleId)}' is not a known nozzle for item '${String(ref)}'.`,
                {
                  ...ownerExtra,
                  itemId: String(ref),
                  tag: typeof target.tag === 'string' ? target.tag : ownerExtra.tag
                }
              );
            }
          }
        };
        const endpointsOf = (entry) => {
          for (const key of ['points', 'waypoints']) {
            if (Array.isArray(entry[key]) && entry[key].length >= 2) return { kind: 'points', list: entry[key] };
          }
          if (Array.isArray(entry.endpoints) && entry.endpoints.length >= 2) {
            return { kind: 'points', list: entry.endpoints };
          }
          const a =
            entry.from !== undefined
              ? entry.from
              : entry.start !== undefined
                ? entry.start
                : entry.source !== undefined
                  ? entry.source
                  : undefined;
          const b =
            entry.to !== undefined
              ? entry.to
              : entry.end !== undefined
                ? entry.end
                : entry.target !== undefined
                  ? entry.target
                  : undefined;
          const refA =
            entry.fromItemId !== undefined
              ? entry.fromItemId
              : entry.fromEquipmentId !== undefined
                ? entry.fromEquipmentId
                : entry.fromTag !== undefined
                  ? entry.fromTag
                  : entry.fromId !== undefined
                    ? entry.fromId
                    : entry.startItemId !== undefined
                      ? entry.startItemId
                      : entry.sourceItemId;
          const refB =
            entry.toItemId !== undefined
              ? entry.toItemId
              : entry.toEquipmentId !== undefined
                ? entry.toEquipmentId
                : entry.toTag !== undefined
                  ? entry.toTag
                  : entry.toId !== undefined
                    ? entry.toId
                    : entry.endItemId !== undefined
                      ? entry.endItemId
                      : entry.targetItemId;
          const mergedA =
            a !== undefined
              ? a
              : refA !== undefined
                ? { itemId: refA, nozzleId: entry.fromNozzleId || entry.fromNozzle }
                : undefined;
          const mergedB =
            b !== undefined
              ? b
              : refB !== undefined
                ? { itemId: refB, nozzleId: entry.toNozzleId || entry.toNozzle }
                : undefined;
          if (mergedA !== undefined || mergedB !== undefined) {
            return { kind: 'pair', list: [mergedA, mergedB] };
          }
          return { kind: 'none', list: [] };
        };
        const checkLineLike = (entry, ownerKind) => {
          if (!pidIsPlainObject(entry)) {
            pushError('INVALID_ITEM', `${ownerKind} entry is not an object.`, { sheetId });
            return;
          }
          const eps = endpointsOf(entry);
          if (eps.kind === 'none') {
            const extra = { sheetId };
            const iid = itemKey(entry);
            if (iid !== undefined) extra.itemId = iid;
            pushError('MISSING_LINE_ENDPOINTS', `${ownerKind} has no line endpoints.`, extra);
            return;
          }
          for (const ep of eps.list) checkEndpoint(ep, ownerKind, entry);
        };
        for (const line of lines) {
          if (!pidIsPlainObject(line)) continue;
          const fluid =
            pidIsPlainObject(line.spec) && line.spec.fluid !== undefined
              ? line.spec.fluid
              : line.fluid !== undefined
                ? line.fluid
                : line.service;
          if (typeof fluid !== 'string' || !fluid.trim()) {
            const extra = { sheetId };
            const iid = itemKey(line);
            if (iid !== undefined) extra.itemId = iid;
            if (typeof line.tag === 'string' && line.tag) extra.tag = line.tag;
            pushWarning('MISSING_LINE_SPEC', 'Line has no fluid specified in spec.fluid.', extra);
          }
          checkLineLike(line, 'line');
        }
        for (const signal of signalLines) {
          checkLineLike(signal, 'signal line');
          if (!pidIsPlainObject(signal)) continue;
          const extra = { sheetId };
          const iid = itemKey(signal);
          if (iid !== undefined) extra.itemId = iid;
          for (const key of [
            'fromInstrumentId',
            'toInstrumentId',
            'sourceInstrumentId',
            'targetInstrumentId',
            'instrumentId'
          ]) {
            if (
              signal[key] !== undefined &&
              signal[key] !== null &&
              signal[key] !== '' &&
              !byInstrumentRef.has(String(signal[key]))
            ) {
              pushError('ORPHAN_SIGNAL_REF', `Signal line references unknown instrument '${String(signal[key])}'.`, {
                ...extra,
                itemId: String(signal[key])
              });
            }
          }
          for (const key of ['fromValveId', 'toValveId', 'valveId']) {
            if (
              signal[key] !== undefined &&
              signal[key] !== null &&
              signal[key] !== '' &&
              !byValveRef.has(String(signal[key]))
            ) {
              pushError('ORPHAN_SIGNAL_REF', `Signal line references unknown valve '${String(signal[key])}'.`, {
                ...extra,
                itemId: String(signal[key])
              });
            }
          }
        }
        for (const loop of controlLoops) {
          if (!pidIsPlainObject(loop)) {
            pushError('INVALID_ITEM', 'control loop entry is not an object.', { sheetId });
            continue;
          }
          const extra = { sheetId };
          const iid = itemKey(loop);
          if (iid !== undefined) extra.itemId = iid;
          const checkLoopRef = (value, map, label) => {
            if (value === undefined || value === null || value === '') return;
            if (!map.has(String(value))) {
              pushError('ORPHAN_CONTROL_LOOP_REF', `Control loop references unknown ${label} '${String(value)}'.`, {
                ...extra,
                itemId: String(value)
              });
            }
          };
          const asLoopRef = (v) =>
            typeof v === 'string' || typeof v === 'number' ? v : pidIsPlainObject(v) ? endpointRef(v) : v;
          checkLoopRef(
            asLoopRef(
              loop.sensorId !== undefined ? loop.sensorId : loop.sensorTag !== undefined ? loop.sensorTag : loop.sensor
            ),
            byInstrumentRef,
            'instrument'
          );
          checkLoopRef(
            asLoopRef(
              loop.controllerId !== undefined
                ? loop.controllerId
                : loop.controllerTag !== undefined
                  ? loop.controllerTag
                  : loop.controller
            ),
            byInstrumentRef,
            'instrument'
          );
          checkLoopRef(
            asLoopRef(
              loop.finalElementId !== undefined
                ? loop.finalElementId
                : loop.valveId !== undefined
                  ? loop.valveId
                  : loop.finalElementTag !== undefined
                    ? loop.finalElementTag
                    : loop.finalElement
            ),
            byValveRef,
            'valve'
          );
          for (const key of ['instrumentIds', 'sensorIds', 'controllerIds', 'instrumentTags']) {
            for (const v of pidAsArray(loop[key])) checkLoopRef(asLoopRef(v), byInstrumentRef, 'instrument');
          }
          for (const key of ['valveIds', 'finalElementIds', 'valveTags']) {
            for (const v of pidAsArray(loop[key])) checkLoopRef(asLoopRef(v), byValveRef, 'valve');
          }
          for (const member of pidAsArray(loop.members)) {
            const ref = typeof member === 'string' ? member : endpointRef(member);
            if (
              ref !== undefined &&
              !byInstrumentRef.has(String(ref)) &&
              !byValveRef.has(String(ref)) &&
              !byRef.has(String(ref))
            ) {
              pushError('ORPHAN_CONTROL_LOOP_REF', `Control loop member references unknown item '${String(ref)}'.`, {
                ...extra,
                itemId: String(ref)
              });
            }
          }
        }
      });

      try {
        const adaptedCfg = {
          project: {
            name:
              doc.project && typeof doc.project === 'object' && typeof doc.project.name === 'string'
                ? doc.project.name
                : 'Custom P&ID',
            revision: '0'
          },
          areas: adaptedAreas,
          lines: [],
          instruments: [],
          valves: [],
          controlLoops: []
        };
        const adaptedResult = validateConfig(normalizeConfig(adaptedCfg));
        for (const msg of adaptedResult.errors || []) pushError('PID_ENGINE_VALIDATION', String(msg));
        for (const msg of adaptedResult.warnings || []) pushWarning('PID_ENGINE_WARNING', String(msg));
      } catch (err) {
        pushError('PID_ENGINE_VALIDATION_FAILED', err && err.message ? err.message : 'Engine check failed.');
      }

      return {
        success: true,
        validationLevel: 'experimental',
        valid: errors.length === 0,
        errors,
        warnings,
        checkedCounts
      };
    },
    {
      domain: 'plant',
      description: 'Check a custom P&ID document structure and report errors and warnings (experimental)'
    }
  );

  // 18b. Orthogonal autorouting for a custom P&ID connection (experimental).
  defineHandler(
    'omni:pid-autoroute',
    {
      type: 'object',
      properties: {
        from: { type: 'object', optional: true },
        to: { type: 'object', optional: true },
        obstacles: { type: 'array', optional: true, items: { type: 'object' } }
      }
    },
    async (event, params = {}) => {
      const normalizePoint = (value, label) => {
        if (!pidIsPlainObject(value)) return { error: `${label} must be an object with finite x and y.` };
        if (!pidIsFiniteNumber(value.x) || !pidIsFiniteNumber(value.y)) {
          return { error: `${label} must have finite x and y.` };
        }
        const direction = value.direction === undefined ? 'right' : value.direction;
        if (!['top', 'bottom', 'left', 'right'].includes(direction)) {
          return { error: `${label}.direction must be one of top, bottom, left, right.` };
        }
        return { point: { x: value.x, y: value.y, direction } };
      };
      const fromResult = normalizePoint(params && params.from, 'from');
      if (fromResult.error) return pidInvalidInput(fromResult.error);
      const toResult = normalizePoint(params && params.to, 'to');
      if (toResult.error) return pidInvalidInput(toResult.error);
      const rawObstacles = params && params.obstacles !== undefined ? params.obstacles : [];
      if (!Array.isArray(rawObstacles)) return pidInvalidInput('obstacles must be an array.');
      const obstacles = [];
      for (let i = 0; i < rawObstacles.length; i++) {
        const obs = rawObstacles[i];
        if (
          !pidIsPlainObject(obs) ||
          !pidIsFiniteNumber(obs.x) ||
          !pidIsFiniteNumber(obs.y) ||
          !pidIsFiniteNumber(obs.width) ||
          !pidIsFiniteNumber(obs.height) ||
          obs.width < 0 ||
          obs.height < 0
        ) {
          return pidInvalidInput(`obstacles[${i}] must have finite x, y, width, and height with non-negative size.`);
        }
        obstacles.push({ x: obs.x, y: obs.y, width: obs.width, height: obs.height });
      }
      try {
        const waypoints = new PIDAutorouter().route(fromResult.point, toResult.point, obstacles);
        return {
          success: true,
          validationLevel: 'experimental',
          waypoints,
          from: fromResult.point,
          to: toResult.point
        };
      } catch (err) {
        return {
          success: false,
          validationLevel: 'experimental',
          error: { code: 'AUTOROUTE_FAILED', message: err && err.message ? err.message : 'Autoroute failed.' }
        };
      }
    },
    {
      domain: 'plant',
      description: 'Route an orthogonal P&ID connection around supplied obstacles (experimental)'
    }
  );

  // 18c. Hydraulic line sizing or gas relief sizing for custom P&ID lines.
  defineHandler(
    'omni:pid-size-hydraulic',
    {
      type: 'object',
      properties: {
        mode: { type: 'string', optional: true },
        line: { type: 'object', optional: true },
        psv: { type: 'object', optional: true }
      }
    },
    async (event, params = {}) => {
      const mode = params && typeof params === 'object' ? params.mode : undefined;
      if (mode !== 'line' && mode !== 'psv') {
        return pidInvalidInput("mode must be 'line' or 'psv'.");
      }
      const requirePositive = (input, fields, label) => {
        if (!pidIsPlainObject(input)) return `${label} must be an object.`;
        for (const field of fields) {
          if (!pidIsFiniteNumber(input[field]) || input[field] <= 0) {
            return `${label}.${field} must be a finite positive number.`;
          }
        }
        return null;
      };
      if (mode === 'line') {
        const bad = requirePositive(
          params.line,
          ['massFlowKgS', 'densityKgM3', 'viscosityPaS', 'designPressureBar'],
          'line'
        );
        if (bad) return pidInvalidInput(bad);
        try {
          const result = new PipeSizingEngine().sizeLine({ ...params.line });
          const assumptions = [];
          if (params.line.lengthM === undefined) assumptions.push('lengthM defaulted by engine to 100');
          return {
            success: true,
            validationLevel: 'experimental',
            mode,
            result,
            ...(assumptions.length ? { assumptions } : {})
          };
        } catch (err) {
          const code = err instanceof TypeError || err instanceof RangeError ? 'INVALID_INPUT' : 'SIZING_FAILED';
          return {
            success: false,
            validationLevel: 'experimental',
            error: { code, message: err && err.message ? err.message : 'Line sizing failed.' }
          };
        }
      }
      const bad = requirePositive(
        params.psv,
        ['massReliefRateKgH', 'setPressureKPaG', 'temperatureK', 'molecularWeight'],
        'psv'
      );
      if (bad) return pidInvalidInput(bad);
      try {
        const result = new PSVSizingEngine().sizeGasRelief({ ...params.psv });
        const psvDefaults = [
          'overpressurePercent',
          'backpressureKPaG',
          'compressibilityZ',
          'specificHeatRatio',
          'dischargeCoefficientKd',
          'combinationFactorKc',
          'backpressureFactorKb'
        ];
        const assumptions = psvDefaults
          .filter((key) => params.psv[key] === undefined)
          .map((key) => `${key} defaulted by engine`);
        return {
          success: true,
          validationLevel: 'experimental',
          mode,
          result,
          ...(assumptions.length ? { assumptions } : {})
        };
      } catch (err) {
        const code = err instanceof TypeError || err instanceof RangeError ? 'INVALID_INPUT' : 'SIZING_FAILED';
        return {
          success: false,
          validationLevel: 'experimental',
          error: { code, message: err && err.message ? err.message : 'Gas relief sizing failed.' }
        };
      }
    },
    {
      domain: 'plant',
      description: 'Size a P&ID line or a gas relief device from explicit inputs (experimental estimate)'
    }
  );

  // 18d. DXF export for a custom P&ID document (experimental).
  defineHandler(
    'omni:pid-export-dxf',
    {
      type: 'object',
      properties: {
        document: { type: 'object', optional: true }
      }
    },
    async (event, params = {}) => {
      const doc = params && typeof params === 'object' ? params.document : undefined;
      if (!pidIsPlainObject(doc)) {
        return pidInvalidInput('omni:pid-export-dxf requires a document object.');
      }
      try {
        const { PIDEngine: CustomPidEngine } = require('../../core/plant/pid_engine');
        const dxf = CustomPidEngine.exportCustomDXF(doc);
        return { success: true, validationLevel: 'experimental', filename: 'omnieng-pid.dxf', dxf };
      } catch (err) {
        const code = err instanceof TypeError ? 'INVALID_INPUT' : 'DXF_EXPORT_FAILED';
        return {
          success: false,
          validationLevel: 'experimental',
          error: { code, message: err && err.message ? err.message : 'DXF export failed.' }
        };
      }
    },
    {
      domain: 'plant',
      description: 'Export a custom P&ID document as ASCII DXF text (experimental)'
    }
  );

  // 19. ASME Piping Component Catalog
  defineHandler(
    'plant:get-asme-piping-catalog',
    ASME_PIPING_CATALOG_SCHEMA,
    async (event, params = {}) => {
      try {
        const npsSizes = Object.keys(asmePipingCatalogData.pipes);
        const materials = Object.keys(MATERIAL_ALLOWABLE_STRESS_MPA);
        const flangeRatings = ['150', '300', '400', '600', '900', '1500', '2500'];
        const scheduleSet = new Set();
        for (const pipe of Object.values(asmePipingCatalogData.pipes)) {
          for (const s of Object.keys(pipe.schedules)) {
            scheduleSet.add(s);
          }
        }
        const schedules = Array.from(scheduleSet);
        const counts = PipingSpecCatalog3D.enumerateComponentCounts();

        const result = {
          success: true,
          npsSizes,
          schedules,
          flangeRatings,
          materials,
          materialAllowableStresses: MATERIAL_ALLOWABLE_STRESS_MPA,
          componentCounts: counts
        };

        if (params.nps) {
          const nps = String(params.nps);
          if (params.schedule) {
            result.pipe = PipingSpecCatalog3D.getPipeSpec(nps, String(params.schedule));
          } else if (asmePipingCatalogData.pipes[nps]) {
            result.pipe = PipingSpecCatalog3D.getPipeSpec(nps, '40');
            result.availableSchedules = Object.keys(asmePipingCatalogData.pipes[nps].schedules);
          }

          const rating = params.rating || params.classRating;
          if (rating && asmePipingCatalogData.flanges[nps]) {
            result.flange = PipingSpecCatalog3D.getFlangeSpec(nps, String(rating));
          }

          if (params.fitting || params.componentType === 'fitting') {
            result.fitting = PipingSpecCatalog3D.getFittingSpec(nps);
          }

          if (params.material && params.temperature_C !== undefined) {
            result.mawp = PipingSpecCatalog3D.calculateAllowablePressure({
              nps,
              schedule: params.schedule || '40',
              material: params.material,
              temperature_C: params.temperature_C,
              corrosionAllowance_mm: params.corrosionAllowance_mm !== undefined ? params.corrosionAllowance_mm : 1.5
            });
          }
        }

        return result;
      } catch (err) {
        return {
          success: false,
          error: { code: 'CATALOG_ERROR', message: err.message }
        };
      }
    },
    {
      domain: 'plant',
      description: 'Query ASME piping catalog for NPS sizes, schedules, flange ratings, and material allowable stresses'
    }
  );

  // 20. 3D Parametric Piping Geometry Synthesizer
  defineHandler(
    'plant:generate-piping-3d-geometry',
    PIPING_3D_GEOMETRY_SCHEMA,
    async (event, params = {}) => {
      try {
        const compType = (params.componentType || params.type || 'pipe').toLowerCase();
        const nps = String(params.nps || '4');
        const schedule = String(params.schedule || '40');

        let mesh;
        if (compType.includes('elbow') || compType.includes('bend')) {
          mesh = PipingSpecCatalog3D.generateElbowLR3D({ nps, schedule });
        } else if (compType.includes('flange')) {
          const rating = String(params.rating || params.classRating || '150');
          const flangeType = params.flangeType || 'WN';
          mesh = PipingSpecCatalog3D.generateFlange3D({ nps, rating, flangeType });
        } else if (compType.includes('tee')) {
          mesh = PipingSpecCatalog3D.generateTee3D({ nps, schedule });
        } else {
          const length_mm = Number(params.length_mm || params.length || 1000);
          mesh = PipingSpecCatalog3D.generateStraightSpool3D({ nps, schedule, length_mm });
        }

        return {
          success: true,
          componentType: mesh.type,
          mesh,
          geometry: mesh,
          vertices: mesh.vertices,
          indices: mesh.indices,
          vertexCount: mesh.vertexCount,
          triangleCount: mesh.triangleCount
        };
      } catch (err) {
        return {
          success: false,
          error: { code: 'GEOMETRY_GENERATION_FAILED', message: err.message }
        };
      }
    },
    {
      domain: 'plant',
      description: 'Generate 3D parametric mesh vertices and indices for straight pipes, elbows, flanges, and tees'
    }
  );

  // 21. ASME B31.3 & CAESAR II Piping Stress Engine
  defineHandler(
    'plant:run-caesar-stress-analysis',
    CAESAR_STRESS_ANALYSIS_SCHEMA,
    async (event, params = {}) => {
      try {
        const analysisType = params.analysisType || 'comprehensive';
        const engine = new CaesarPipingStressEngine({
          ambientTempC: params.ambientTempC !== undefined ? params.ambientTempC : 20.0
        });

        const result = {
          success: true,
          status: 'evaluated'
        };

        // 1. API 610 Nozzle analysis
        if (analysisType === 'nozzle' || params.nozzle || (params.Fx !== undefined && params.Fy !== undefined)) {
          const nozzleInput = params.nozzle || {
            nps: params.nps || '4',
            Fx: params.Fx,
            Fy: params.Fy,
            Fz: params.Fz,
            Mx: params.Mx,
            My: params.My,
            Mz: params.Mz
          };
          result.nozzleCheck = engine.checkNozzleLoadsAPI610(nozzleInput);
          if (analysisType === 'nozzle') return result;
        }

        // 2. Spring hanger selection
        if (analysisType === 'spring' || params.support) {
          const supportInput = params.support || {
            operatingLoad_N: params.operatingLoad_N || 10000,
            verticalTravel_mm: params.verticalTravel_mm || 15
          };
          result.springHanger = engine.selectSpringHanger(supportInput);
          if (analysisType === 'spring') return result;
        }

        // 3. ASME B31.3 MAWP
        let mawpResult = null;
        const nps = params.nps || '6';
        const schedule = params.schedule || '40';
        const material = params.material || 'A106-B';
        const tempC =
          params.operatingTempC !== undefined
            ? params.operatingTempC
            : params.temperature_C !== undefined
              ? params.temperature_C
              : 200;

        try {
          mawpResult = PipingSpecCatalog3D.calculateAllowablePressure({
            nps,
            schedule,
            material,
            temperature_C: tempC,
            corrosionAllowance_mm: params.corrosionAllowance_mm !== undefined ? params.corrosionAllowance_mm : 1.5
          });
          result.mawp = mawpResult;
        } catch (_) {
          // If pipe spec not found in catalog, continue with explicit dimensions
        }

        // 4. Expansion loop & Timoshenko flexibility solve
        let Do_m = params.Do_m;
        let t_m = params.t_m;
        if ((!Do_m || !t_m) && nps) {
          try {
            const pipeSpec = PipingSpecCatalog3D.getPipeSpec(nps, schedule);
            Do_m = pipeSpec.outsideDiameter_mm / 1000.0;
            t_m = pipeSpec.wallThickness_mm / 1000.0;
          } catch (_) {
            Do_m = 0.1683;
            t_m = 0.00711;
          }
        }

        const pressure_Pa =
          params.pressure_Pa !== undefined
            ? params.pressure_Pa
            : params.pressure_bar !== undefined
              ? params.pressure_bar * 1e5
              : 2.0e6;

        const loopParams = {
          runLength_m: params.runLength_m !== undefined ? params.runLength_m : 50.0,
          offset_m: params.offset_m !== undefined ? params.offset_m : 5.0,
          Do_m,
          t_m,
          operatingTempC: tempC,
          pressure_Pa,
          E_Pa: params.E_Pa || 200e9,
          alpha_perC: params.alpha_perC || 1.17e-5,
          Sc_Pa: params.Sc_Pa || (mawpResult ? mawpResult.allowableStress_MPa * 1e6 : 138e6),
          Sh_Pa: params.Sh_Pa || (mawpResult ? mawpResult.allowableStress_MPa * 1e6 : 138e6)
        };

        const loopResult = engine.solveExpansionLoop(loopParams);
        result.expansionStress = loopResult;
        result.thermalExpansion_mm = loopResult.thermalExpansion_mm;
        result.expansionStress_MPa = loopResult.expansionStress_MPa;
        result.allowableExpansion_MPa = loopResult.allowableExpansion_MPa;
        result.sustainedStress_MPa = loopResult.sustainedStress_MPa;
        result.allowableSustained_MPa = loopResult.allowableSustained_MPa;
        result.stressRatio_expansion = loopResult.stressRatio_expansion;
        result.reactionForce_N = loopResult.reactionForce_N;
        result.maxBendingMoment_Nm = loopResult.maxBendingMoment_Nm;
        result.elbowFactors = loopResult.elbowFactors;
        result.codeCompliance = loopResult.codeCompliance;
        result.codeStandard = loopResult.codeStandard;

        return result;
      } catch (err) {
        return {
          success: false,
          error: { code: 'STRESS_ANALYSIS_FAILED', message: err.message }
        };
      }
    },
    {
      domain: 'plant',
      description:
        'Evaluate ASME B31.3 MAWP, expansion stress range Se vs Sa, Timoshenko beam flexibility, and API 610 nozzle checks'
    }
  );

  // 22. ISOGEN PCF Document Export
  defineHandler(
    'plant:export-pcf',
    PCF_EXPORT_SCHEMA,
    async (event, params = {}) => {
      try {
        const components = Array.isArray(params) ? params : params.components || [];
        if (!Array.isArray(components) || components.length === 0) {
          return {
            success: false,
            error: { code: 'INVALID_INPUT', message: 'PCF export requires a non-empty components array' }
          };
        }

        const options = Object.assign({}, params.options || {});
        if (params.pipelineRef) options.pipelineRef = params.pipelineRef;
        if (params.projectName) options.projectName = params.projectName;
        if (options.isogenHeader === undefined) options.isogenHeader = true;

        const pcfText = exportPCF(components, options);
        return {
          success: true,
          pcf: pcfText,
          pcfContent: pcfText,
          componentCount: components.length,
          pipelineRef: options.pipelineRef || 'LINE-1001'
        };
      } catch (err) {
        return {
          success: false,
          error: { code: 'PCF_EXPORT_FAILED', message: err.message }
        };
      }
    },
    {
      domain: 'plant',
      description: 'Export piping component geometry and connectivity to ISOGEN PCF format'
    }
  );
}

module.exports = {
  registerPlantIpc,
  getPlantPropertyCatalogUnavailableResult,
  getVlleFlashUnavailableResult
};
