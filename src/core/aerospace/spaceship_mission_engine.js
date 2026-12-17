/**
 * Unified Spaceship Sizing, Structural/Thermal/ECLSS Audit & 3D Earth-to-Moon Mission Engine
 *
 * Composes real domain solvers across the aerospace suite:
 *   - NasaCeaEquilibrium: multi-species Gibbs-minimization chamber & nozzle performance
 *   - RocketEngineMultiphysics: Bartz convective heat flux, regen cooling, Manson-Coffin jacket life, turbopumps
 *   - RocketCadGenerator: parametric thrust chamber sizing & Rao 80% bell geometry
 *   - LaunchCoupledLoadsCla: NASA SP-8007 cylindrical tank buckling under axial head + Max-Q wind bending
 *   - HypersonicTPSAblation: 1D transient charring-ablator TPS thermal & recession analysis
 *   - SpaceAvionicsTmrFlight: closed-loop Sabatier/electrolysis ECLSS consumables & ARINC-653 / TMR checks
 *   - SpacecraftGncOrbital: J2..J6 geopotential, time-dependent 3-body lunar ephemeris, drag & SRP
 *
 * All outputs carry `validationLevel: 'experimental'` (nominal diagnostic engineering models).
 *
 * @version 1.0.0
 */
'use strict';

const { NasaCeaEquilibrium } = require('./nasa_cea_equilibrium');
const { RocketEngineMultiphysics, G0 } = require('./rocket_engine_multiphysics');
const { LaunchCoupledLoadsCla } = require('./launch_coupled_loads_cla');
const { HypersonicTPSAblation, SIGMA_SB } = require('./hypersonic_tps_ablation');
const { SpaceAvionicsTmrFlight } = require('./space_avionics_tmr_flight');
const {
  SpacecraftGncOrbital,
  MU_EARTH,
  R_EARTH,
  MU_MOON,
  R_MOON,
  MOON_SMA_M
} = require('./spacecraft_gnc_orbital');
const { RocketCadGenerator, PROPELLANTS } = require('../cad/rocket_cad_generator');

const OMEGA_EARTH = 7.292115e-5; // rad/s
const R_GEOPOTENTIAL = 6356766.0; // m
const R_AIR = 287.052874; // J/(kg*K)
const GAMMA_AIR = 1.4;
const R_HELIUM = 2077.1; // J/(kg*K)
const R_SOI_MOON_M = MOON_SMA_M * Math.pow(MU_MOON / MU_EARTH, 0.4); // ~66,183,000 m

/**
 * Aerospace structural, propulsion, thermal protection, and cryogenic insulation materials database.
 */
const SPACECRAFT_MATERIALS = Object.freeze({
  al_li_2195: {
    name: 'Al-Li 2195-T8',
    category: 'cryogenic-alloy',
    densityKgM3: 2710,
    elasticModulusPa: 76.0e9,
    yieldStrengthPa: 520.0e6,
    ultimateStrengthPa: 560.0e6,
    thermalConductivityWmK: 85.0,
    specificHeatJKgK: 900,
    maxServiceTempK: 420,
    minServiceTempK: 20,
    emissivity: 0.15,
    usage: 'Cryogenic propellant tanks, barrel skins, orthogrid bulkheads'
  },
  al_7075_t6: {
    name: 'Al 7075-T6',
    category: 'structural-alloy',
    densityKgM3: 2810,
    elasticModulusPa: 71.7e9,
    yieldStrengthPa: 503.0e6,
    ultimateStrengthPa: 572.0e6,
    thermalConductivityWmK: 130.0,
    specificHeatJKgK: 960,
    maxServiceTempK: 425,
    minServiceTempK: 70,
    emissivity: 0.18,
    usage: 'Crew cabin frames, avionics chassis, electromechanical actuator housings'
  },
  ti_6al_4v: {
    name: 'Ti-6Al-4V Grade 5',
    category: 'titanium-alloy',
    densityKgM3: 4430,
    elasticModulusPa: 113.8e9,
    yieldStrengthPa: 880.0e6,
    ultimateStrengthPa: 950.0e6,
    thermalConductivityWmK: 6.7,
    specificHeatJKgK: 526,
    maxServiceTempK: 675,
    minServiceTempK: 20,
    emissivity: 0.35,
    usage: 'COPV metallic liners, thrust structure fittings, turbopump volutes'
  },
  im7_8552_cfrp: {
    name: 'IM7 / 8552 CFRP',
    category: 'composite',
    densityKgM3: 1580,
    elasticModulusPa: 164.0e9,
    yieldStrengthPa: 1400.0e6,
    ultimateStrengthPa: 2500.0e6,
    thermalConductivityWmK: 5.5,
    specificHeatJKgK: 920,
    maxServiceTempK: 450,
    minServiceTempK: 70,
    emissivity: 0.85,
    usage: 'Payload fairing, interstage skirt, COPV carbon fiber overwrap'
  },
  grcop_84: {
    name: 'GRCop-84 (Cu-8Cr-4Nb)',
    category: 'copper-superalloy',
    densityKgM3: 8820,
    elasticModulusPa: 122.0e9,
    yieldStrengthPa: 260.0e6,
    ultimateStrengthPa: 440.0e6,
    thermalConductivityWmK: 320.0,
    specificHeatJKgK: 385,
    maxServiceTempK: 1050,
    minServiceTempK: 20,
    emissivity: 0.45,
    usage: 'Regeneratively cooled main combustion chamber liner'
  },
  inconel_718: {
    name: 'Inconel 718 (UNS N07718)',
    category: 'nickel-superalloy',
    densityKgM3: 8190,
    elasticModulusPa: 200.0e9,
    yieldStrengthPa: 1035.0e6,
    ultimateStrengthPa: 1240.0e6,
    thermalConductivityWmK: 11.4,
    specificHeatJKgK: 435,
    maxServiceTempK: 980,
    minServiceTempK: 20,
    emissivity: 0.55,
    usage: 'Thrust chamber structural jacket, propellant manifolds, turbine blisks'
  },
  c_sic: {
    name: 'C/SiC Ceramic Matrix Composite',
    category: 'ceramic-matrix',
    densityKgM3: 2100,
    elasticModulusPa: 90.0e9,
    yieldStrengthPa: 250.0e6,
    ultimateStrengthPa: 320.0e6,
    thermalConductivityWmK: 18.0,
    specificHeatJKgK: 1100,
    maxServiceTempK: 1920,
    minServiceTempK: 100,
    emissivity: 0.86,
    usage: 'Radiative vacuum nozzle skirt extensions and hot control surfaces'
  },
  nb_c103: {
    name: 'Niobium C-103 (Nb-10Hf-1Ti)',
    category: 'refractory-alloy',
    densityKgM3: 8850,
    elasticModulusPa: 89.6e9,
    yieldStrengthPa: 295.0e6,
    ultimateStrengthPa: 405.0e6,
    thermalConductivityWmK: 42.0,
    specificHeatJKgK: 270,
    maxServiceTempK: 1650,
    minServiceTempK: 100,
    emissivity: 0.80,
    usage: 'Service module radiatively cooled nozzle bell and RCS thruster chambers'
  },
  pica_x: {
    name: 'PICA-X Phenolic Carbon Ablator',
    category: 'ablative-tps',
    densityKgM3: 270,
    elasticModulusPa: 0.35e9,
    yieldStrengthPa: 3.5e6,
    ultimateStrengthPa: 5.0e6,
    thermalConductivityWmK: 0.11,
    specificHeatJKgK: 1500,
    maxServiceTempK: 3300,
    minServiceTempK: 100,
    emissivity: 0.85,
    usage: 'Lunar-return blunt body primary heat shield',
    ablation: {
      rhoVirgin: 270,
      cp: 1500,
      kVirgin: 0.11,
      kChar: 0.40,
      Ea: 1.4e5,
      Arr: 4.4e4,
      hPyro: 4.5e5,
      hAbl: 2.2e7,
      emissivity: 0.85,
      cpGas: 2000,
      charYield: 0.50,
      rhoCharFinal: 180
    }
  },
  avcoat: {
    name: 'Avcoat 5026-39/HC-G Epoxy-Novolac',
    category: 'ablative-tps',
    densityKgM3: 512,
    elasticModulusPa: 0.60e9,
    yieldStrengthPa: 6.2e6,
    ultimateStrengthPa: 8.5e6,
    thermalConductivityWmK: 0.17,
    specificHeatJKgK: 1380,
    maxServiceTempK: 3100,
    minServiceTempK: 100,
    emissivity: 0.82,
    usage: 'Honeycomb-reinforced lunar-return capsule heat shield',
    ablation: {
      rhoVirgin: 512,
      cp: 1380,
      kVirgin: 0.17,
      kChar: 0.46,
      Ea: 1.32e5,
      Arr: 3.8e4,
      hPyro: 5.2e5,
      hAbl: 1.95e7,
      emissivity: 0.82,
      cpGas: 1950,
      charYield: 0.46,
      rhoCharFinal: 290
    }
  },
  mli_kapton: {
    name: 'Aluminized Kapton MLI (25-Layer)',
    category: 'cryogenic-insulation',
    densityKgM3: 1420,
    elasticModulusPa: 2.5e9,
    yieldStrengthPa: 69.0e6,
    ultimateStrengthPa: 231.0e6,
    thermalConductivityWmK: 0.0005,
    specificHeatJKgK: 1090,
    maxServiceTempK: 673,
    minServiceTempK: 4,
    emissivity: 0.03,
    usage: 'Multi-layer radiant cryogenic tank & orbital thermal insulation blankets'
  },
  maraging_300: {
    name: 'Maraging Steel 300 (18Ni)',
    category: 'high-strength-steel',
    densityKgM3: 8080,
    elasticModulusPa: 190.0e9,
    yieldStrengthPa: 1860.0e6,
    ultimateStrengthPa: 1930.0e6,
    thermalConductivityWmK: 25.5,
    specificHeatJKgK: 452,
    maxServiceTempK: 720,
    minServiceTempK: 70,
    emissivity: 0.30,
    usage: 'Thrust vector gimbal bearings, separation clampbands, hold-down fittings'
  }
});

/**
 * Propellant catalog coupling physical storage densities and NASA CEA species definitions.
 */
const PROPELLANT_CATALOG = Object.freeze({
  methalox: {
    key: 'methalox',
    name: 'LCH4 / LOX',
    fuelName: 'Liquid Methane (LCH4)',
    oxName: 'Liquid Oxygen (LOX)',
    rhoFuel: PROPELLANTS.methalox.rhoFuel,
    rhoOx: PROPELLANTS.methalox.rhoOx,
    ofRatio: 3.5,
    cryogenic: true,
    storageClass: 'cryogenic',
    boiloffPctPerDay: 0.18,
    ceaKey: 'methalox',
    plume: '#38bdf8',
    fuel: PROPELLANTS.methalox.fuel,
    oxidizer: PROPELLANTS.methalox.oxidizer,
    characteristicLengthM: PROPELLANTS.methalox.characteristicLengthM,
    coolantInletK: PROPELLANTS.methalox.coolantInletK,
    coolantMuPaS: PROPELLANTS.methalox.coolantMuPaS,
    coolantKWmK: PROPELLANTS.methalox.coolantKWmK,
    coolantCpPoly: PROPELLANTS.methalox.coolantCpPoly
  },
  hydrolox: {
    key: 'hydrolox',
    name: 'LH2 / LOX',
    fuelName: 'Liquid Hydrogen (LH2)',
    oxName: 'Liquid Oxygen (LOX)',
    rhoFuel: PROPELLANTS.hydrolox.rhoFuel,
    rhoOx: PROPELLANTS.hydrolox.rhoOx,
    ofRatio: 5.5,
    cryogenic: true,
    storageClass: 'deep-cryogenic',
    boiloffPctPerDay: 0.45,
    ceaKey: 'hydrolox',
    plume: '#a78bfa',
    fuel: PROPELLANTS.hydrolox.fuel,
    oxidizer: PROPELLANTS.hydrolox.oxidizer,
    characteristicLengthM: PROPELLANTS.hydrolox.characteristicLengthM,
    coolantInletK: PROPELLANTS.hydrolox.coolantInletK,
    coolantMuPaS: PROPELLANTS.hydrolox.coolantMuPaS,
    coolantKWmK: PROPELLANTS.hydrolox.coolantKWmK,
    coolantCpPoly: PROPELLANTS.hydrolox.coolantCpPoly
  },
  kerolox: {
    key: 'kerolox',
    name: 'RP-1 / LOX',
    fuelName: 'Rocket Propellant-1 (RP-1)',
    oxName: 'Liquid Oxygen (LOX)',
    rhoFuel: PROPELLANTS.kerolox.rhoFuel,
    rhoOx: PROPELLANTS.kerolox.rhoOx,
    ofRatio: 2.56,
    cryogenic: false,
    storageClass: 'semi-cryogenic',
    boiloffPctPerDay: 0.08,
    ceaKey: 'kerolox',
    plume: '#fb923c',
    fuel: PROPELLANTS.kerolox.fuel,
    oxidizer: PROPELLANTS.kerolox.oxidizer,
    characteristicLengthM: PROPELLANTS.kerolox.characteristicLengthM,
    coolantInletK: PROPELLANTS.kerolox.coolantInletK,
    coolantMuPaS: PROPELLANTS.kerolox.coolantMuPaS,
    coolantKWmK: PROPELLANTS.kerolox.coolantKWmK,
    coolantCpPoly: PROPELLANTS.kerolox.coolantCpPoly
  },
  mmh_nto: {
    key: 'mmh_nto',
    name: 'MMH / NTO',
    fuelName: 'Monomethylhydrazine (MMH)',
    oxName: 'Nitrogen Tetroxide (NTO)',
    rhoFuel: 880.0,
    rhoOx: 1450.0,
    ofRatio: 1.65,
    cryogenic: false,
    storageClass: 'hypergolic-storable',
    boiloffPctPerDay: 0.0,
    ceaKey: 'mmh_nto',
    plume: '#c084fc',
    fuel: {
      name: 'MMH (CH6N2)',
      role: 'fuel',
      formula: { C: 1, H: 6, N: 2 },
      molarMass: 46.072,
      hf_298: 54.2e6
    },
    oxidizer: {
      name: 'NTO (N2O4)',
      role: 'oxidizer',
      formula: { N: 2, O: 4 },
      molarMass: 92.011,
      hf_298: -19.56e6
    },
    characteristicLengthM: 0.95,
    coolantInletK: 295,
    coolantMuPaS: 8.5e-4,
    coolantKWmK: 0.16,
    coolantCpPoly: (T) => 2930 + 1.2 * Math.max(0, T - 295)
  }
});

const LAUNCH_SITES = Object.freeze({
  ksc_lc39a: {
    id: 'ksc_lc39a',
    name: 'Kennedy Space Center LC-39A',
    latDeg: 28.573,
    lonDeg: -80.649,
    defaultAzimuthDeg: 90,
    elevationM: 15
  },
  boca_chica: {
    id: 'boca_chica',
    name: 'Starbase Boca Chica Pad A',
    latDeg: 25.997,
    lonDeg: -97.157,
    defaultAzimuthDeg: 93,
    elevationM: 4
  },
  vandenberg_slc4: {
    id: 'vandenberg_slc4',
    name: 'Vandenberg SFB SLC-4E',
    latDeg: 34.632,
    lonDeg: -120.611,
    defaultAzimuthDeg: 185,
    elevationM: 112
  },
  kourou_ela3: {
    id: 'kourou_ela3',
    name: 'Guiana Space Centre ELA-3',
    latDeg: 5.236,
    lonDeg: -52.768,
    defaultAzimuthDeg: 90,
    elevationM: 12
  }
});

const VEHICLE_PRESETS = Object.freeze({
  lunar_crew_heavy: {
    presetId: 'lunar_crew_heavy',
    name: 'Artemis-Class Cislunar Crew Stack',
    mission: 'Earth-to-Moon Crew Transfer & LLO Capture',
    vessel: 'Orion-Class Cislunar Vehicle',
    stage1Propellant: 'methalox',
    stage2Propellant: 'hydrolox',
    smPropellant: 'mmh_nto',
    tpsMaterial: 'avcoat',
    hullMaterial: 'al_li_2195',
    chamberPressureBar: 215,
    chamberPressureBarS2: 105,
    chamberPressureBarSM: 20,
    expansionRatioS1: 25,
    expansionRatioS2: 85,
    expansionRatioSM: 50,
    stage1EngineCount: 5,
    stage2EngineCount: 2,
    smEngineCount: 1,
    stage1ThrustN: 15.8e6,
    stage2ThrustN: 2.05e6,
    smThrustN: 45000,
    stage1PropellantMassKg: 790000,
    stage2PropellantMassKg: 160000,
    smPropellantMassKg: 9500,
    vehicleDiameterM: 7.4,
    tankWallThicknessMm: 12.5,
    tpsThicknessMm: 60,
    crewCount: 4,
    missionDurationDays: 14,
    payloadMassKg: 4500
  },
  cislunar_methalox: {
    presetId: 'cislunar_methalox',
    name: 'Methalox Heavy Cislunar Architecture',
    mission: 'All-Methalox Heavy Cislunar Transfer',
    vessel: 'Cislunar Methalox Carrier',
    stage1Propellant: 'methalox',
    stage2Propellant: 'methalox',
    smPropellant: 'methalox',
    tpsMaterial: 'pica_x',
    hullMaterial: 'al_li_2195',
    chamberPressureBar: 230,
    chamberPressureBarS2: 120,
    chamberPressureBarSM: 45,
    expansionRatioS1: 28,
    expansionRatioS2: 90,
    expansionRatioSM: 60,
    stage1EngineCount: 7,
    stage2EngineCount: 2,
    smEngineCount: 1,
    stage1ThrustN: 21.0e6,
    stage2ThrustN: 2.7e6,
    smThrustN: 65000,
    stage1PropellantMassKg: 1060000,
    stage2PropellantMassKg: 245000,
    smPropellantMassKg: 16500,
    vehicleDiameterM: 8.2,
    tankWallThicknessMm: 13.5,
    tpsThicknessMm: 55,
    crewCount: 4,
    missionDurationDays: 14,
    payloadMassKg: 4500
  },
  leo_kerolox_crew: {
    presetId: 'leo_kerolox_crew',
    name: 'Kerolox Crew LEO / Transfer Baseline',
    mission: 'LEO Crew Taxi & Cislunar Feasibility Baseline',
    vessel: 'Kerolox Crew Transport',
    stage1Propellant: 'kerolox',
    stage2Propellant: 'kerolox',
    smPropellant: 'mmh_nto',
    tpsMaterial: 'pica_x',
    hullMaterial: 'al_li_2195',
    chamberPressureBar: 210,
    chamberPressureBarS2: 100,
    chamberPressureBarSM: 20,
    expansionRatioS1: 22,
    expansionRatioS2: 80,
    expansionRatioSM: 45,
    stage1EngineCount: 5,
    stage2EngineCount: 1,
    smEngineCount: 1,
    stage1ThrustN: 8.8e6,
    stage2ThrustN: 1.1e6,
    smThrustN: 32000,
    stage1PropellantMassKg: 440000,
    stage2PropellantMassKg: 98000,
    smPropellantMassKg: 7500,
    vehicleDiameterM: 5.2,
    tankWallThicknessMm: 8.5,
    tpsThicknessMm: 55,
    crewCount: 4,
    missionDurationDays: 14,
    payloadMassKg: 4500
  },
  apollo_lm_parametric: {
    presetId: 'apollo_lm_parametric',
    name: 'Apollo LM Compact Lunar Lander / Ascent',
    mission: 'Compact Cislunar Lander / Ascent Parametric Reference',
    vessel: 'Apollo LM Parametric',
    stage1Propellant: 'kerolox',
    stage2Propellant: 'hydrolox',
    smPropellant: 'mmh_nto',
    tpsMaterial: 'avcoat',
    hullMaterial: 'al_7075_t6',
    chamberPressureBar: 180,
    chamberPressureBarS2: 95,
    chamberPressureBarSM: 18,
    expansionRatioS1: 20,
    expansionRatioS2: 65,
    expansionRatioSM: 48,
    stage1EngineCount: 4,
    stage2EngineCount: 1,
    smEngineCount: 1,
    stage1ThrustN: 7.2e6,
    stage2ThrustN: 1.05e6,
    smThrustN: 45000,
    stage1PropellantMassKg: 350000,
    stage2PropellantMassKg: 78000,
    smPropellantMassKg: 10500,
    vehicleDiameterM: 4.8,
    tankWallThicknessMm: 8.0,
    tpsThicknessMm: 55,
    crewCount: 2,
    missionDurationDays: 12,
    payloadMassKg: 2500
  }
});

// ---- 3D vector utilities ----
function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function cross3(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function norm3(a) {
  return Math.hypot(a[0], a[1], a[2]);
}
function unit3(a) {
  const n = norm3(a);
  return n > 1e-15 ? [a[0] / n, a[1] / n, a[2] / n] : [0, 0, 1];
}
function clamp(v, lo, hi) {
  return Math.min(Math.max(v, lo), hi);
}

/**
 * Compute local East, North, Up orthonormal basis at ECI position rVec.
 */
function localEnuFrame(rVec) {
  const eU = unit3(rVec);
  const xy = Math.hypot(rVec[0], rVec[1]);
  let eE;
  let eN;
  if (xy > 1e-9) {
    eE = [-rVec[1] / xy, rVec[0] / xy, 0];
    eN = cross3(eU, eE);
  } else {
    eE = [0, 1, 0];
    eN = [-1, 0, 0];
  }
  return { eE, eN, eU };
}

/**
 * Continuous atmosphere (0-86 km US76 geopotential + 86-1000 km matched thermosphere).
 */
function atmosphereAtAltitudeM(altM) {
  if (!Number.isFinite(altM) || altM > 1000000) {
    return { temperatureK: 1000, pressurePa: 0, densityKgM3: 0, speedOfSoundMps: 634 };
  }
  const altClamp = Math.max(0, altM);
  if (altClamp <= 86000) {
    const h = (R_GEOPOTENTIAL * altClamp) / (R_GEOPOTENTIAL + altClamp);
    const layers = [
      [0.0, -0.0065, 288.15, 101325.0],
      [11000.0, 0.0, 216.65, 22632.1],
      [20000.0, 0.001, 216.65, 5474.89],
      [32000.0, 0.0028, 228.65, 868.019],
      [47000.0, 0.0, 270.65, 110.906],
      [51000.0, -0.0028, 270.65, 66.9389],
      [71000.0, -0.002, 214.65, 3.95642],
      [84852.0, 0.0, 186.87, 0.37338]
    ];
    let L = layers[0];
    for (let k = layers.length - 1; k >= 0; k--) {
      if (h >= layers[k][0]) {
        L = layers[k];
        break;
      }
    }
    const [hB, lapse, tB, pB] = L;
    const dh = h - hB;
    let T = tB;
    let P = pB;
    if (Math.abs(lapse) < 1e-8) {
      P = pB * Math.exp((-G0 * dh) / (R_AIR * tB));
    } else {
      T = tB + lapse * dh;
      P = pB * Math.pow(T / tB, -G0 / (lapse * R_AIR));
    }
    const rho = P / (R_AIR * T);
    return { temperatureK: T, pressurePa: P, densityKgM3: rho, speedOfSoundMps: Math.sqrt(GAMMA_AIR * R_AIR * T) };
  }
  const altKm = altClamp / 1000;
  const rho = SpacecraftGncOrbital.expAtmDensity(altKm);
  const T = 1000 - (1000 - 186.87) * Math.exp(-(altKm - 86) / 80);
  const P = rho * R_AIR * T;
  return { temperatureK: T, pressurePa: P, densityKgM3: rho, speedOfSoundMps: Math.sqrt(GAMMA_AIR * R_AIR * T) };
}

/**
 * Tropospheric + jet-stream horizontal wind profile [m/s] vs geometric altitude [m].
 */
function windSpeedAtAltM(altM, windSpeedMps, jetStreamSpeedMps) {
  if (!Number.isFinite(altM) || altM < 0 || altM > 86000) return 0;
  if (windSpeedMps === 0 && jetStreamSpeedMps === 0) return 0;
  const hRef = Math.max(altM, 10);
  const surf = windSpeedMps * Math.min(1.35, Math.pow(hRef / 10, 0.10)) * Math.exp(-Math.pow(altM / 14000, 2));
  const jet = jetStreamSpeedMps * Math.exp(-Math.pow((altM - 11500) / 3200, 2));
  const taper = altM <= 45000 ? 1 : Math.exp(-Math.pow((altM - 45000) / 10000, 2));
  return (surf + jet) * taper;
}

/**
 * Smooth transonic drag coefficient Cd(M, alpha).
 */
function launchDragCoeff(mach, alphaRad) {
  let cd0;
  if (mach < 0.8) {
    cd0 = 0.24;
  } else if (mach <= 1.25) {
    const u = (mach - 1.05) / 0.22;
    cd0 = 0.24 + 0.32 * Math.exp(-u * u);
  } else {
    cd0 = 0.22 + 0.34 / Math.pow(mach, 0.75);
  }
  return cd0 + 1.8 * alphaRad * alphaRad;
}

/**
 * Osculating two-body orbit metrics from instantaneous ECI state.
 */
function osculatingElements(rVec, vVec, mu = MU_EARTH) {
  const r = norm3(rVec);
  const v = norm3(vVec);
  const hVec = cross3(rVec, vVec);
  const h = norm3(hVec);
  const eps = 0.5 * v * v - mu / r;
  const eccSq = Math.max(0, 1 + (2 * eps * h * h) / (mu * mu));
  const ecc = Math.sqrt(eccSq);
  const sma = Math.abs(eps) > 1e-9 ? -mu / (2 * eps) : Infinity;
  const rPeri = Number.isFinite(sma) && sma > 0 ? sma * (1 - ecc) : (h * h) / (mu * (1 + ecc));
  const rApo = eps < -1e-6 && sma > 0 ? sma * (1 + ecc) : Infinity;
  const incRad = h > 1e-9 ? Math.acos(clamp(hVec[2] / h, -1, 1)) : 0;
  const vRad = r > 0 ? dot3(rVec, vVec) / r : 0;
  return { r, v, h, eps, ecc, sma, rPeri, rApo, incRad, vRad };
}

class SpaceshipMissionEngine {
  constructor(options = {}) {
    this.cea = new NasaCeaEquilibrium({ tol: options.ceaTol ?? 1e-11 });
    this.multiphysics = new RocketEngineMultiphysics();
    this.cla = new LaunchCoupledLoadsCla();
    this.tps = new HypersonicTPSAblation();
    this.avionics = new SpaceAvionicsTmrFlight();
    this.gnc = new SpacecraftGncOrbital();
    this.cad = new RocketCadGenerator({ ceaTol: options.ceaTol ?? 1e-11 });
    this._thermoCache = new Map();
  }

  /**
   * Solve engine thermochemistry, nozzle contour, Bartz thermal flux, cooling jacket & turbopump.
   */
  _solveEngineStage({ stageLabel, propellantKey, pcBar, expansionRatio, totalThrustN, engineCount, isRadiativeNozzle = false }) {
    const prop = PROPELLANT_CATALOG[propellantKey];
    if (!prop) {
      throw new Error(`Unknown propellant '${propellantKey}' for ${stageLabel}`);
    }
    const thrustPerEngineN = totalThrustN / Math.max(1, engineCount);
    const cacheKey = `${propellantKey}|${pcBar}|${prop.ofRatio}|${expansionRatio}`;
    let perf = this._thermoCache.get(cacheKey);
    if (!perf) {
      const ceaRes = this.cea.performance([prop.fuel, prop.oxidizer], {
        pcBar,
        ofRatio: prop.ofRatio,
        eps: expansionRatio,
        mode: 'equilibrium'
      });
      if (!ceaRes.chamber.converged) {
        throw new Error(`CEA chamber convergence failed for ${stageLabel} (${propellantKey})`);
      }
      let ispVacIdeal = ceaRes.IspVac;
      let ispSLIdeal = ceaRes.IspSL;
      let exitMach = ceaRes.exitMach;
      let exitPe = ceaRes.exit.Pe;
      let exitT = ceaRes.exit.T;
      let exitV = ceaRes.exit.V;
      if (!ceaRes.exitEntropyConverged || !Number.isFinite(ispVacIdeal)) {
        // Isentropic expansion from converged CEA chamber state when exit T drops below equilibrium 700 K floor
        const gamma = ceaRes.gamma;
        const pcPa = pcBar * 1e5;
        exitMach = NasaCeaEquilibrium.machFromAreaRatio(expansionRatio, gamma);
        exitPe = pcPa * Math.pow(1 + ((gamma - 1) / 2) * exitMach * exitMach, -gamma / (gamma - 1));
        const prTerm = Math.pow(exitPe / pcPa, (gamma - 1) / gamma);
        exitT = ceaRes.chamber.Tc * prTerm;
        exitV = Math.sqrt(Math.max(0, ((2 * gamma) / (gamma - 1)) * ceaRes.chamber.Rmix * ceaRes.chamber.Tc * (1 - prTerm)));
        const mdotPerArea = pcPa / ceaRes.cStar;
        ispVacIdeal = (exitV + (exitPe * expansionRatio) / mdotPerArea) / G0;
        ispSLIdeal = ispVacIdeal - (101325 * expansionRatio) / (mdotPerArea * G0);
      }
      // Delivered nozzle efficiency factor (0.975 accounts for 2D divergence & boundary-layer loss)
      const etaNozzle = 0.975;
      perf = {
        propellant: propellantKey,
        propellantName: prop.name,
        TcK: ceaRes.chamber.Tc,
        gamma: ceaRes.gamma,
        cStarMS: ceaRes.cStar,
        Mw: ceaRes.chamber.Mw,
        ceaIspVacS: ispVacIdeal,
        ceaIspSLS: ispSLIdeal,
        IspVac: ispVacIdeal * etaNozzle,
        IspSL: ispSLIdeal * etaNozzle - (1 - etaNozzle) * Math.max(0, ispVacIdeal - ispSLIdeal),
        exitMach,
        exitPressurePa: exitPe,
        exitTempK: exitT,
        exitVelMps: exitV * etaNozzle,
        entropyStatus: ceaRes.exitEntropyStatus
      };
      this._thermoCache.set(cacheKey, perf);
    }

    const mDotTotalKgS = totalThrustN / (perf.IspVac * G0);
    const mDotPerEngineKgS = thrustPerEngineN / (perf.IspVac * G0);
    const pcPa = pcBar * 1e5;
    const throatAreaM2 = (mDotPerEngineKgS * perf.cStarMS) / pcPa;
    const exitAreaM2 = throatAreaM2 * expansionRatio;
    const totalExitAreaM2 = exitAreaM2 * engineCount;
    const rtM = Math.sqrt(throatAreaM2 / Math.PI);
    const reM = rtM * Math.sqrt(expansionRatio);
    const rcM = rtM * 2.3;
    const convVol = this.cad.integratedConvergentVolume(rcM, rtM);
    const targetVol = prop.characteristicLengthM * throatAreaM2;
    const lCylM = Math.max((targetVol - convVol) / (Math.PI * rcM * rcM), 0.04);
    const bellLengthM = this.cad.bellLengthFromEps(rtM, expansionRatio);
    const engineLengthM = lCylM + (rcM - rtM * (2.5 - 1.5 * Math.sin(Math.PI / 4))) + bellLengthM;

    const contour = this.multiphysics.chamberContour({
      rc: rcM,
      rt: rtM,
      re: reM,
      lCyl: lCylM,
      lConv: Math.max(rcM - rtM, 0.05),
      lDiv: bellLengthM,
      stations: 32
    });
    const xThroat = lCylM + Math.max(rcM - rtM, 0.05);
    const bartz = this.multiphysics.bartzStations(contour, {
      pcPa,
      cStar: perf.cStarMS,
      Tc: perf.TcK,
      Tw: isRadiativeNozzle ? 1350 : 880,
      gamma: perf.gamma,
      // FIP-35: per-propellant chamber cp derived from CEA mixture Mw; mu/Pr labeled assumed.
      mwGas: perf.Mw,
      xThroat
    });
    const peakBartz = bartz.reduce(
      (best, st) => (st.hg * (st.TAdiabatic - (isRadiativeNozzle ? 1350 : 880)) > best.flux ? { flux: st.hg * (st.TAdiabatic - (isRadiativeNozzle ? 1350 : 880)), hg: st.hg } : best),
      { flux: 0, hg: 0 }
    );

    const mDotFuelPerEngine = mDotPerEngineKgS / (1 + prop.ofRatio);
    const mDotOxPerEngine = mDotPerEngineKgS - mDotFuelPerEngine;
    let coolingSummary;
    let tpaSummary;
    if (!isRadiativeNozzle) {
      const regenEnd = xThroat + 0.35 * bellLengthM;
      const regenStations = contour.stations.filter((st) => st.x <= regenEnd);
      const regenBartz = bartz.filter((_, idx) => contour.stations[idx].x <= regenEnd);
      const channels = Math.max(80, Math.round((2 * Math.PI * rcM) / 0.0030));
      const targetAreaPerChan = (mDotFuelPerEngine * 0.98) / (prop.rhoFuel * 135 * channels);
      const channelWidth = clamp(Math.sqrt(targetAreaPerChan / 3.5), 0.0009, 0.0022);
      const channelHeight = clamp(targetAreaPerChan / channelWidth, 0.0022, 0.0075);
      const coolRows = this.multiphysics.solveRegenerativeCooling({
        contour: { stations: regenStations, throatArea: contour.throatArea, totalLength: regenEnd },
        bartz: regenBartz,
        wall: { kWall: SPACECRAFT_MATERIALS.grcop_84.thermalConductivityWmK, tWall: 0.0007 },
        coolant: {
          mdot: mDotFuelPerEngine * 0.98,
          cpPoly: prop.coolantCpPoly,
          TIn: prop.coolantInletK,
          channels,
          channelWidth,
          channelHeight,
          mu: prop.coolantMuPaS,
          k: prop.coolantKWmK,
          rho: prop.rhoFuel,
          pIn: pcPa * 1.55
        }
      });
      const worstRow = coolRows.reduce((a, b) => (b.qFlux > a.qFlux ? b : a), coolRows[0]);
      const lastRow = coolRows[coolRows.length - 1];
      const jacketLife = this.multiphysics.jacketLife({
        pCoolant: pcPa * 1.55,
        rMean: rcM + 0.005,
        tJacket: Math.max(0.005, (pcPa * 1.55 * rcM) / (0.48 * SPACECRAFT_MATERIALS.inconel_718.yieldStrengthPa)),
        E: SPACECRAFT_MATERIALS.inconel_718.elasticModulusPa,
        alpha: 13.0e-6,
        deltaT: Math.max(25, Math.abs(worstRow.TcoldWall - lastRow.TCoolant) * 0.6),
        sigmaY: SPACECRAFT_MATERIALS.inconel_718.yieldStrengthPa,
        Et: 2.0e9,
        sigmaF: 1200e6,
        bMc: -0.09,
        epsF: 0.35,
        cMc: -0.55,
        cycles: 25
      });
      tpaSummary = this.multiphysics.turbopump({
        pump: { mdot: mDotOxPerEngine, deltaP: pcPa * 1.55 - 3e5, rho: prop.rhoOx, NPSHa: 28, NPSHr: 12, etaPump: 0.72 },
        turbine: { mDotTurb: 0.055 * mDotPerEngineKgS, Tin: 920, pIn: Math.max(pcPa * 0.85, 80e5), pOut: 3e5, gamma: 1.25, Mw: perf.Mw, etaTurb: 0.74 }
      });
      coolingSummary = {
        mode: 'regenerative',
        peakHeatFluxMWm2: peakBartz.flux / 1e6,
        hotWallMaxK: worstRow.ThotWall,
        coolantOutletK: lastRow.TCoolant,
        coolantDropBar: (pcPa * 1.55 - lastRow.pressure) / 1e5,
        jacketCyclesToFailure: jacketLife.cyclesToFailure,
        jacketSafe: jacketLife.safe
      };
    } else {
      const matRadiative = SPACECRAFT_MATERIALS.nb_c103;
      const qWallMax = peakBartz.flux * 0.25;
      const tEq = Math.pow(qWallMax / (matRadiative.emissivity * SIGMA_SB), 0.25);
      coolingSummary = {
        mode: 'radiative-c103',
        peakHeatFluxMWm2: peakBartz.flux / 1e6,
        hotWallMaxK: Math.min(tEq, perf.TcK * 0.65),
        coolantOutletK: null,
        coolantDropBar: 0,
        jacketCyclesToFailure: 500,
        jacketSafe: true
      };
      tpaSummary = null;
    }

    // Engine dry mass from liner + jacket + nozzle extension + TPA + gimbal hardware volumes
    const chamberAreaM2 = 2 * Math.PI * rcM * lCylM + Math.PI * (rcM + rtM) * Math.max(rcM - rtM, 0.05) * 1.414;
    const bellAreaM2 = Math.PI * (rtM + reM) * Math.hypot(bellLengthM, reM - rtM);
    const linerMass = chamberAreaM2 * 0.0028 * SPACECRAFT_MATERIALS.grcop_84.densityKgM3;
    const jacketThick = Math.max(0.0035, (pcPa * 1.4 * rcM) / (0.65 * SPACECRAFT_MATERIALS.inconel_718.yieldStrengthPa));
    const jacketMass = chamberAreaM2 * jacketThick * SPACECRAFT_MATERIALS.inconel_718.densityKgM3;
    const nozzleMat = isRadiativeNozzle ? SPACECRAFT_MATERIALS.nb_c103 : SPACECRAFT_MATERIALS.c_sic;
    const nozzleThick = isRadiativeNozzle ? 0.0022 : 0.0042;
    const bellMass = bellAreaM2 * nozzleThick * nozzleMat.densityKgM3;
    const tpaMass = isRadiativeNozzle ? 18 : 0.00018 * thrustPerEngineN + 45 * Math.pow(mDotPerEngineKgS, 0.65);
    const gimbalActMass = 0.000045 * thrustPerEngineN + 12;
    const singleEngineMassKg = linerMass + jacketMass + bellMass + tpaMass + gimbalActMass;
    const totalEngineMassKg = singleEngineMassKg * engineCount;

    return {
      stageLabel,
      propellantKey,
      propellantName: prop.name,
      engineCount,
      pcBar,
      expansionRatio,
      totalThrustVacN: totalThrustN,
      totalThrustSLN: Math.max(0, totalThrustN - 101325 * totalExitAreaM2),
      thrustPerEngineN,
      IspVac: perf.IspVac,
      IspSL: perf.IspSL,
      cStarMS: perf.cStarMS,
      TcK: perf.TcK,
      gamma: perf.gamma,
      Mw: perf.Mw,
      mDotTotalKgS,
      mDotPerEngineKgS,
      rtM,
      reM,
      rcM,
      bellLengthM,
      engineLengthM,
      throatAreaM2,
      exitAreaM2,
      totalExitAreaM2,
      singleEngineMassKg,
      totalEngineMassKg,
      cooling: coolingSummary,
      turbopump: tpaSummary
    };
  }

  /**
   * Size cylindrical + ellipsoidal-dome fuel and oxidizer tanks for a given stage.
   */
  _sizeStageTanks({ stageName, propellantKey, propellantMassKg, diameterM, wallThicknessMm, hullMatKey, ullagePa, bucklingUllagePa, axialG, bendingMomentNm }) {
    const prop = PROPELLANT_CATALOG[propellantKey];
    const hullMat = SPACECRAFT_MATERIALS[hullMatKey] || SPACECRAFT_MATERIALS.al_li_2195;
    const ULLAGE_FRAC = 0.035;
    const DOME_ASPECT = 0.7071; // sqrt(2)/2 ellipsoidal bulkhead
    const tWallM = wallThicknessMm / 1000;
    const rOuterM = diameterM / 2;
    const rTankM = Math.max(0.25, rOuterM - tWallM - (prop.cryogenic ? 0.025 : 0.005));

    const mFuelKg = propellantMassKg / (1 + prop.ofRatio);
    const mOxKg = propellantMassKg - mFuelKg;
    const fuelVolM3 = (mFuelKg / prop.rhoFuel) * (1 + ULLAGE_FRAC);
    const oxVolM3 = (mOxKg / prop.rhoOx) * (1 + ULLAGE_FRAC);

    const sizeSingleTank = (volM3) => {
      const domeVolM3 = (4 / 3) * Math.PI * Math.pow(rTankM, 3) * DOME_ASPECT;
      const domeHeightM = rTankM * DOME_ASPECT;
      let cylHeightM = 0;
      let effRadiusM = rTankM;
      if (volM3 >= domeVolM3) {
        cylHeightM = (volM3 - domeVolM3) / (Math.PI * rTankM * rTankM);
      } else {
        // Obese/compact stage: scale oblate radius down smoothly to preserve exact volume
        effRadiusM = Math.cbrt((3 * volM3) / (4 * Math.PI * DOME_ASPECT));
        effRadiusM = Math.min(rTankM, Math.max(0.25, effRadiusM));
      }
      const totalHeightM = cylHeightM + 2 * effRadiusM * DOME_ASPECT;
      const domeAreaM2 = 2 * 2 * Math.PI * effRadiusM * effRadiusM * 0.85; // two ellipsoidal domes
      const cylAreaM2 = 2 * Math.PI * effRadiusM * cylHeightM;
      const shellAreaM2 = domeAreaM2 + cylAreaM2;
      const metalVolumeM3 = shellAreaM2 * tWallM;
      // 1.18 factor accounts for circumferential weld lands, ring frames, slosh baffles
      const tankDryMassKg = metalVolumeM3 * hullMat.densityKgM3 * 1.18;
      const mliMassKg = prop.cryogenic ? shellAreaM2 * 0.003 * SPACECRAFT_MATERIALS.mli_kapton.densityKgM3 * 0.35 : 0;
      const hoopStressMPa = ((ullagePa * effRadiusM) / tWallM) / 1e6;
      const hoopSF = (hullMat.yieldStrengthPa / 1e6) / Math.max(hoopStressMPa, 1e-6);
      return {
        volumeM3: volM3,
        radiusM: effRadiusM,
        cylHeightM,
        totalHeightM,
        shellAreaM2,
        metalVolumeM3,
        tankDryMassKg,
        mliMassKg,
        hoopStressMPa,
        hoopSF
      };
    };

    const oxTank = sizeSingleTank(oxVolM3);
    const fuelTank = sizeSingleTank(fuelVolM3);
    const governingTankHoopSF = Math.min(oxTank.hoopSF, fuelTank.hoopSF);

    // NASA SP-8007 tank/skirt buckling check (external skirt may operate at purge pressure while internal spheres store high-pressure propellants)
    const effectiveBucklingUllagePa = Number.isFinite(bucklingUllagePa) ? bucklingUllagePa : ullagePa;
    const maxLiquidHeadM = Math.max(oxTank.totalHeightM, fuelTank.totalHeightM);
    const maxRhoLiquid = Math.max(prop.rhoOx, prop.rhoFuel);
    const buckling = this.cla.tankBuckling({
      Rm: rTankM * 1000,
      tWall: wallThicknessMm,
      E: hullMat.elasticModulusPa / 1e6,
      sigmaY: hullMat.yieldStrengthPa / 1e6,
      ullagePa: effectiveBucklingUllagePa,
      liquidHeadM: maxLiquidHeadM,
      rhoLiquid: maxRhoLiquid,
      axialG,
      bendingMomentNmm: bendingMomentNm * 1000
    });

    // Helium COPV pressurant sizing (31 MPa composite overwrap spherical/cylindrical bottles)
    const totalTankVolM3 = oxVolM3 + fuelVolM3;
    const pCopvPa = 31.0e6;
    const tCopvK = 290;
    const zHe = 1.14;
    const tUllageK = prop.cryogenic ? 140 : 285;
    const kCollapse = prop.cryogenic ? 1.55 : 1.12;
    const heliumMassKg = kCollapse * (ullagePa * totalTankVolM3) / (R_HELIUM * tUllageK);
    const copvInternalVolM3 = (heliumMassKg * R_HELIUM * tCopvK) / (pCopvPa * zHe);
    const rCopvM = Math.cbrt((3 * (copvInternalVolM3 / 2)) / (4 * Math.PI)); // twin COPVs
    const linerThickM = 0.0016;
    const cfrpThickM = Math.max(0.004, (2.0 * pCopvPa * rCopvM) / (2 * SPACECRAFT_MATERIALS.im7_8552_cfrp.ultimateStrengthPa));
    const copvAreaM2 = 2 * 4 * Math.PI * rCopvM * rCopvM;
    const copvMassKg =
      copvAreaM2 * linerThickM * SPACECRAFT_MATERIALS.ti_6al_4v.densityKgM3 +
      copvAreaM2 * cfrpThickM * SPACECRAFT_MATERIALS.im7_8552_cfrp.densityKgM3;

    return {
      stageName,
      propellantKey,
      mFuelKg,
      mOxKg,
      totalPropellantKg: propellantMassKg,
      oxTank,
      fuelTank,
      governingTankHoopSF,
      totalTankVolumeM3: totalTankVolM3,
      combinedTankHeightM: oxTank.totalHeightM + fuelTank.totalHeightM + 0.55,
      tankMetalMassKg: oxTank.tankDryMassKg + fuelTank.tankDryMassKg,
      mliMassKg: oxTank.mliMassKg + fuelTank.mliMassKg,
      copv: {
        heliumMassKg,
        internalVolM3: copvInternalVolM3,
        storagePressureMPa: pCopvPa / 1e6,
        copvMassKg,
        bottleCount: 2,
        bottleRadiusM: rCopvM,
        safetyFactor: 2.0
      },
      buckling
    };
  }

  /**
   * Evaluate SP-8007 buckling margins at peak Max-Q aerodynamic wind-shear bending moment.
   */
  evaluateMaxQWindBuckling(design, peakQPa, peakAlphaDeg, axialG) {
    const cla = this.cla;
    const hullMat = SPACECRAFT_MATERIALS[design.inputs.hullMaterial] || SPACECRAFT_MATERIALS.al_li_2195;
    const refArea = Math.PI * Math.pow(design.dimensions.diameterM / 2, 2);
    const alphaRad = (Math.abs(peakAlphaDeg) * Math.PI) / 180;
    const normalForceN = 2.6 * peakQPa * refArea * Math.sin(alphaRad);
    const momentArmM = 0.42 * design.dimensions.totalLengthM;
    const bendingMomentNm = normalForceN * momentArmM + 0.012 * design.engines.s1.totalThrustVacN * (0.25 * design.dimensions.diameterM);

    const evalStage = (stageTanks, ullagePa, wallMm) => {
      const prop = PROPELLANT_CATALOG[stageTanks.propellantKey];
      const Rm = Math.max(stageTanks.oxTank.radiusM, stageTanks.fuelTank.radiusM) * 1000;
      const liquidHeadM = Math.max(stageTanks.oxTank.totalHeightM, stageTanks.fuelTank.totalHeightM);
      return cla.tankBuckling({
        Rm,
        tWall: wallMm,
        E: hullMat.elasticModulusPa / 1e6,
        sigmaY: hullMat.yieldStrengthPa / 1e6,
        ullagePa,
        liquidHeadM,
        rhoLiquid: Math.max(prop.rhoOx, prop.rhoFuel),
        axialG,
        bendingMomentNmm: bendingMomentNm * 1000
      });
    };

    const s1 = evalStage(design.tanks.s1, 3.8e5, design.inputs.tankWallThicknessMm);
    const s2 = evalStage(design.tanks.s2, 3.4e5, Math.max(5.5, design.inputs.tankWallThicknessMm * 0.85));
    return {
      bendingMomentNm,
      normalForceN,
      s1,
      s2,
      governingMarginOfSafety: Math.min(s1.marginOfSafety, s2.marginOfSafety)
    };
  }

  /**
   * Complete vehicle sizing, multiphysics engine & tankage design, ECLSS, TPS, and full BOM.
   */
  designSpaceshipVehicle(params = {}) {
    const presetKey = params.presetId && VEHICLE_PRESETS[params.presetId] ? params.presetId : 'lunar_crew_heavy';
    const preset = VEHICLE_PRESETS[presetKey];

    const stage1Propellant = params.stage1Propellant || preset.stage1Propellant;
    const stage2Propellant = params.stage2Propellant || preset.stage2Propellant;
    const smPropellant = params.smPropellant || preset.smPropellant;
    const tpsMaterial = params.tpsMaterial || preset.tpsMaterial;
    const hullMaterial = params.hullMaterial || preset.hullMaterial;

    for (const [label, key] of [
      ['stage1Propellant', stage1Propellant],
      ['stage2Propellant', stage2Propellant],
      ['smPropellant', smPropellant]
    ]) {
      if (!PROPELLANT_CATALOG[key]) {
        throw new Error(`designSpaceshipVehicle: invalid ${label} '${key}'`);
      }
    }
    if (!SPACECRAFT_MATERIALS[tpsMaterial] || !SPACECRAFT_MATERIALS[tpsMaterial].ablation) {
      throw new Error(`designSpaceshipVehicle: invalid tpsMaterial '${tpsMaterial}'`);
    }
    if (!SPACECRAFT_MATERIALS[hullMaterial]) {
      throw new Error(`designSpaceshipVehicle: invalid hullMaterial '${hullMaterial}'`);
    }

    const inputs = {
      presetId: presetKey,
      name: params.name || preset.name,
      mission: params.mission || preset.mission,
      vessel: params.vessel || preset.vessel,
      stage1Propellant,
      stage2Propellant,
      smPropellant,
      tpsMaterial,
      hullMaterial,
      chamberPressureBar: params.chamberPressureBar ?? preset.chamberPressureBar,
      chamberPressureBarS2: params.chamberPressureBarS2 ?? preset.chamberPressureBarS2,
      chamberPressureBarSM: params.chamberPressureBarSM ?? (smPropellant === 'mmh_nto' ? 20 : 60),
      expansionRatioS1: params.expansionRatioS1 ?? preset.expansionRatioS1,
      expansionRatioS2: params.expansionRatioS2 ?? preset.expansionRatioS2,
      expansionRatioSM: params.expansionRatioSM ?? preset.expansionRatioSM,
      stage1EngineCount: params.stage1EngineCount ?? preset.stage1EngineCount,
      stage2EngineCount: params.stage2EngineCount ?? preset.stage2EngineCount,
      smEngineCount: params.smEngineCount ?? preset.smEngineCount,
      stage1ThrustN: params.stage1ThrustN ?? preset.stage1ThrustN,
      stage2ThrustN: params.stage2ThrustN ?? preset.stage2ThrustN,
      smThrustN: params.smThrustN ?? preset.smThrustN,
      stage1PropellantMassKg: params.stage1PropellantMassKg ?? preset.stage1PropellantMassKg,
      stage2PropellantMassKg: params.stage2PropellantMassKg ?? preset.stage2PropellantMassKg,
      smPropellantMassKg: params.smPropellantMassKg ?? preset.smPropellantMassKg,
      vehicleDiameterM: params.vehicleDiameterM ?? preset.vehicleDiameterM,
      tankWallThicknessMm: params.tankWallThicknessMm ?? preset.tankWallThicknessMm,
      tpsThicknessMm: params.tpsThicknessMm ?? preset.tpsThicknessMm,
      crewCount: params.crewCount ?? preset.crewCount,
      missionDurationDays: params.missionDurationDays ?? preset.missionDurationDays,
      payloadMassKg: params.payloadMassKg ?? preset.payloadMassKg
    };

    // 1. Live Engine Multiphysics + CEA
    const engS1 = this._solveEngineStage({
      stageLabel: 'Stage 1 Booster',
      propellantKey: inputs.stage1Propellant,
      pcBar: inputs.chamberPressureBar,
      expansionRatio: inputs.expansionRatioS1,
      totalThrustN: inputs.stage1ThrustN,
      engineCount: inputs.stage1EngineCount,
      isRadiativeNozzle: false
    });
    const engS2 = this._solveEngineStage({
      stageLabel: 'Stage 2 Upper',
      propellantKey: inputs.stage2Propellant,
      pcBar: inputs.chamberPressureBarS2,
      expansionRatio: inputs.expansionRatioS2,
      totalThrustN: inputs.stage2ThrustN,
      engineCount: inputs.stage2EngineCount,
      isRadiativeNozzle: false
    });
    const engSM = this._solveEngineStage({
      stageLabel: 'Service Module',
      propellantKey: inputs.smPropellant,
      pcBar: inputs.chamberPressureBarSM,
      expansionRatio: inputs.expansionRatioSM,
      totalThrustN: inputs.smThrustN,
      engineCount: inputs.smEngineCount,
      isRadiativeNozzle: inputs.smPropellant === 'mmh_nto'
    });

    // 2. Propellant Tanks, COPVs & SP-8007 Buckling
    const nominalMaxQBendNm = 0.85e6;
    const tanksS1 = this._sizeStageTanks({
      stageName: 'S1',
      propellantKey: inputs.stage1Propellant,
      propellantMassKg: inputs.stage1PropellantMassKg,
      diameterM: inputs.vehicleDiameterM,
      wallThicknessMm: inputs.tankWallThicknessMm,
      hullMatKey: inputs.hullMaterial,
      ullagePa: 3.8e5,
      axialG: 4.0,
      bendingMomentNm: nominalMaxQBendNm
    });
    const tanksS2 = this._sizeStageTanks({
      stageName: 'S2',
      propellantKey: inputs.stage2Propellant,
      propellantMassKg: inputs.stage2PropellantMassKg,
      diameterM: inputs.vehicleDiameterM * 0.96,
      wallThicknessMm: Math.max(5.5, inputs.tankWallThicknessMm * 0.85),
      hullMatKey: inputs.hullMaterial,
      ullagePa: 3.4e5,
      axialG: 3.5,
      bendingMomentNm: nominalMaxQBendNm * 0.65
    });
    const tanksSM = this._sizeStageTanks({
      stageName: 'SM',
      propellantKey: inputs.smPropellant,
      propellantMassKg: inputs.smPropellantMassKg,
      diameterM: Math.min(4.6, inputs.vehicleDiameterM * 0.68),
      wallThicknessMm: 4.0,
      hullMatKey: 'ti_6al_4v',
      ullagePa: inputs.smPropellant === 'mmh_nto' ? 18.5e5 : 3.2e5,
      bucklingUllagePa: inputs.smPropellant === 'mmh_nto' ? 1.0e5 : 3.2e5,
      axialG: 4.0,
      bendingMomentNm: nominalMaxQBendNm * 0.22
    });

    // 3. Crew Cabin, Closed-Loop ECLSS, Power/Radiators & Avionics
    const eclss = this.avionics.eclssBalance({
      crew: inputs.crewCount,
      durationDays: inputs.missionDurationDays
    });
    const arinc = this.avionics.arinc653Schedule({
      partitions: [
        { name: 'GNC_NAV', periodMs: 20, durationMs: 4, offsetMs: 0 },
        { name: 'PROP_CTRL', periodMs: 20, durationMs: 4, offsetMs: 5 },
        { name: 'ECLSS_MON', periodMs: 40, durationMs: 5, offsetMs: 10 },
        { name: 'TELEM_BUS', periodMs: 40, durationMs: 4, offsetMs: 16 }
      ],
      majorFrameMs: 40
    });
    const tmrSample = this.avionics.tmrVote({ laneValues: [1.0, 1.0, 1.0], quantize: 1e-6 });

    const cmDiameterM = Math.min(5.0, Math.max(3.6, inputs.vehicleDiameterM * 0.68));
    const cmHeightM = 3.3 + 0.15 * inputs.crewCount;
    const habVolumeM3 = Math.max(9.0, 2.8 * inputs.crewCount + 4.5);
    const cabinSurfaceAreaM2 = Math.PI * cmDiameterM * (cmHeightM * 0.65) + 2 * Math.PI * Math.pow(cmDiameterM / 2, 2);
    const cabinWallThickM = 0.0045;
    const cabinHullMassKg = cabinSurfaceAreaM2 * cabinWallThickM * SPACECRAFT_MATERIALS.al_7075_t6.densityKgM3 * 1.35;
    const o2ReserveKg = eclss.masses.o2ConsumedByCrew_kg * 1.25 + 15;
    const n2BufferKg = inputs.crewCount * 12;
    const potableReserveKg = eclss.masses.makeupWaterFromStorage_kg * 1.4 + 25 * inputs.crewCount;
    const eclssHardwareMassKg = 240 + 55 * inputs.crewCount;
    const crewAndGearMassKg = inputs.crewCount * 105;
    const cmAvionicsMassKg = 360;
    const dockingRingMassKg = 285;

    // Thermal radiator & solar array sizing
    const electricalPowerW = 3500 + 850 * inputs.crewCount;
    const heatRejectionW = electricalPowerW + 130 * inputs.crewCount;
    const tRadK = 286;
    const tSinkK = 248;
    const epsRad = 0.90;
    const radiatorAreaM2 = heatRejectionW / (epsRad * SIGMA_SB * (Math.pow(tRadK, 4) - Math.pow(tSinkK, 4)));
    const radiatorMassKg = radiatorAreaM2 * 4.2;
    const solarArrayAreaM2 = electricalPowerW / (1361 * 0.30 * 0.85 * 0.92);
    const solarArrayMassKg = solarArrayAreaM2 * 2.8;

    // 4. Hypersonic Lunar-Return TPS Ablation Analysis (85s entry pulse + parachute descent thermal soak to 900s)
    const tpsMat = SPACECRAFT_MATERIALS[inputs.tpsMaterial];
    const noseRadiusM = cmDiameterM * 0.94;
    const qConvPeak = 4.6e6 * Math.sqrt(4.69 / Math.max(noseRadiusM, 1.5));
    const qRadPeak = 0.75e6 * Math.sqrt(4.69 / Math.max(noseRadiusM, 1.5));
    const tpsSolve = this.tps.solveAblation(
      (t) => ({
        q0: t <= 85 ? qConvPeak * Math.pow(Math.sin((Math.PI * t) / 85), 2) : 0,
        qRad: t <= 85 ? qRadPeak * Math.pow(Math.sin((Math.PI * t) / 85), 2) : 0,
        h0: 32.0e6
      }),
      {
        thickness: inputs.tpsThicknessMm / 1000,
        nx: 25,
        tEnd: 900,
        dtMax: 0.2,
        bondlineLimit: 523.15,
        material: tpsMat.ablation
      }
    );
    const heatShieldAreaM2 = Math.PI * Math.pow(cmDiameterM / 2, 2) * 1.18;
    const tpsMassKg = heatShieldAreaM2 * (inputs.tpsThicknessMm / 1000) * tpsMat.densityKgM3 + 115;
    const peakSurfaceTempK = tpsSolve.TsurfPeak ?? tpsSolve.frames.reduce((mx, f) => Math.max(mx, f.Ts), 294.26);
    const tpsSampleStride = Math.max(1, Math.floor(tpsSolve.frames.length / 48));
    const surfaceTempHistorySample = tpsSolve.frames
      .filter((_, idx, arr) => idx === 0 || idx === arr.length - 1 || idx % tpsSampleStride === 0)
      .map((f) => ({
        t: Number(f.t.toFixed(2)),
        Ts: Number(f.Ts.toFixed(2)),
        Tbond: Number(f.Tbond.toFixed(2)),
        recessionMm: Number((f.recession * 1000).toFixed(3))
      }));

    // 5. Structural Fairings, Interstages & Thrust Structures
    const hullMat = SPACECRAFT_MATERIALS[inputs.hullMaterial];
    const smHeightM = Math.max(3.6, tanksSM.combinedTankHeightM * 0.72 + engSM.engineLengthM * 0.65);
    const smBusAreaM2 = Math.PI * (inputs.vehicleDiameterM * 0.68) * smHeightM;
    const smBusMassKg = smBusAreaM2 * 0.004 * hullMat.densityKgM3 * 1.25;
    const rcsPodMassKg = 145;

    const fairingHeightM = Math.max(8.5, cmHeightM + smHeightM + 2.2);
    const fairingAreaM2 = Math.PI * inputs.vehicleDiameterM * fairingHeightM * 0.85;
    const fairingMassKg = fairingAreaM2 * 0.0075 * SPACECRAFT_MATERIALS.im7_8552_cfrp.densityKgM3 * 1.2;

    const interstageHeightM = Math.max(2.6, engS2.engineLengthM + 0.6);
    const interstageAreaM2 = Math.PI * inputs.vehicleDiameterM * interstageHeightM;
    const interstageMassKg = interstageAreaM2 * 0.0085 * SPACECRAFT_MATERIALS.im7_8552_cfrp.densityKgM3 * 1.25;

    const s1ThrustStructMassKg = 0.00048 * inputs.stage1ThrustN + 420;
    const s2ThrustStructMassKg = 0.00062 * inputs.stage2ThrustN + 180;
    const s1AvionicsMassKg = 420;
    const s2AvionicsMassKg = 280;

    // 6. Stage Mass Rollups & Total Dimensions
    const cmDryMassKg =
      cabinHullMassKg +
      tpsMassKg +
      dockingRingMassKg +
      eclssHardwareMassKg +
      cmAvionicsMassKg +
      o2ReserveKg +
      n2BufferKg +
      potableReserveKg +
      crewAndGearMassKg;

    const smDryMassKg =
      smBusMassKg +
      tanksSM.tankMetalMassKg +
      tanksSM.copv.copvMassKg +
      tanksSM.copv.heliumMassKg +
      engSM.totalEngineMassKg +
      rcsPodMassKg +
      radiatorMassKg +
      solarArrayMassKg;

    const s2DryMassKg =
      tanksS2.tankMetalMassKg +
      tanksS2.mliMassKg +
      tanksS2.copv.copvMassKg +
      tanksS2.copv.heliumMassKg +
      s2ThrustStructMassKg +
      engS2.totalEngineMassKg +
      s2AvionicsMassKg;

    const s1DryMassKg =
      tanksS1.tankMetalMassKg +
      tanksS1.mliMassKg +
      tanksS1.copv.copvMassKg +
      tanksS1.copv.heliumMassKg +
      interstageMassKg +
      s1ThrustStructMassKg +
      engS1.totalEngineMassKg +
      s1AvionicsMassKg;

    const totalDryMassKg = cmDryMassKg + smDryMassKg + s2DryMassKg + s1DryMassKg + fairingMassKg;
    const totalPropellantMassKg =
      inputs.stage1PropellantMassKg + inputs.stage2PropellantMassKg + inputs.smPropellantMassKg;
    const totalLiftoffMassKg = totalDryMassKg + totalPropellantMassKg + inputs.payloadMassKg;
    const liftoffTwr = engS1.totalThrustSLN / (totalLiftoffMassKg * G0);

    const s1HeightM = tanksS1.combinedTankHeightM + 1.4 + engS1.engineLengthM;
    const s2HeightM = tanksS2.combinedTankHeightM + interstageHeightM + 0.8;
    const totalLengthM = s1HeightM + s2HeightM + smHeightM + cmHeightM;

    // Theoretical Tsiolkovsky vacuum stage dV budget
    const mAfterFairingDrop = cmDryMassKg + smDryMassKg + inputs.smPropellantMassKg + inputs.payloadMassKg;
    const dvS1IdealMs = engS1.IspVac * G0 * Math.log(totalLiftoffMassKg / (totalLiftoffMassKg - inputs.stage1PropellantMassKg));
    const s2StartMassKg = mAfterFairingDrop + s2DryMassKg + inputs.stage2PropellantMassKg;
    const dvS2IdealMs = engS2.IspVac * G0 * Math.log(s2StartMassKg / (s2StartMassKg - inputs.stage2PropellantMassKg));
    const smStartMassKg = cmDryMassKg + smDryMassKg + inputs.smPropellantMassKg + inputs.payloadMassKg;
    const dvSMIdealMs = engSM.IspVac * G0 * Math.log(smStartMassKg / (smStartMassKg - inputs.smPropellantMassKg));

    // 7. Complete Engineering BOM (components[])
    const matCopy = (k) => ({ ...SPACECRAFT_MATERIALS[k] });
    const components = [
      {
        id: 'cm-pressure-vessel',
        partNumber: 'CM-PV-001',
        name: 'Crew Module Pressurized Cabin Shell',
        stage: 'Crew Module',
        category: 'Structure',
        materialKey: 'al_7075_t6',
        materialName: SPACECRAFT_MATERIALS.al_7075_t6.name,
        materialProps: matCopy('al_7075_t6'),
        massKg: cabinHullMassKg,
        volumeM3: habVolumeM3,
        thicknessMm: cabinWallThickM * 1000,
        lengthM: cmHeightM,
        diameterM: cmDiameterM,
        operatingTempK: 294,
        safetyFactor: 2.1,
        cutawayShell: 'outer',
        notes: `Pressurized habitat volume ${habVolumeM3.toFixed(1)} m³ for ${inputs.crewCount} crew`
      },
      {
        id: 'cm-heat-shield',
        partNumber: 'CM-TPS-002',
        name: 'Lunar-Return Ablative Heat Shield',
        stage: 'Crew Module',
        category: 'Thermal Protection',
        materialKey: inputs.tpsMaterial,
        materialName: tpsMat.name,
        materialProps: matCopy(inputs.tpsMaterial),
        massKg: tpsMassKg,
        volumeM3: heatShieldAreaM2 * (inputs.tpsThicknessMm / 1000),
        thicknessMm: inputs.tpsThicknessMm,
        lengthM: 0.45,
        diameterM: cmDiameterM,
        operatingTempK: peakSurfaceTempK,
        safetyFactor: tpsSolve.bondlineOK ? 523.15 / Math.max(tpsSolve.bondlinePeak, 294) : 0.85,
        cutawayShell: 'thermal',
        notes: `Peak surface ${peakSurfaceTempK.toFixed(0)} K, bondline ${tpsSolve.bondlinePeak.toFixed(1)} K (limit 523.15 K)`
      },
      {
        id: 'cm-docking-ring',
        partNumber: 'CM-DOCK-003',
        name: 'Androgynous Forward Docking System',
        stage: 'Crew Module',
        category: 'Mechanism',
        materialKey: 'ti_6al_4v',
        materialName: SPACECRAFT_MATERIALS.ti_6al_4v.name,
        materialProps: matCopy('ti_6al_4v'),
        massKg: dockingRingMassKg,
        volumeM3: 0.42,
        thicknessMm: 14,
        lengthM: 0.55,
        diameterM: 1.35,
        operatingTempK: 260,
        safetyFactor: 2.4,
        cutawayShell: 'outer',
        notes: 'Soft-capture ring + 12 structural latches'
      },
      {
        id: 'cm-eclss-rack',
        partNumber: 'CM-ECLSS-004',
        name: 'Closed-Loop Sabatier & CO2 Scrubber ECLSS',
        stage: 'Crew Module',
        category: 'Life Support',
        materialKey: 'al_7075_t6',
        materialName: SPACECRAFT_MATERIALS.al_7075_t6.name,
        materialProps: matCopy('al_7075_t6'),
        massKg: eclssHardwareMassKg,
        volumeM3: 1.45,
        thicknessMm: 4.0,
        lengthM: 1.5,
        diameterM: 1.1,
        operatingTempK: 295,
        safetyFactor: 2.0,
        cutawayShell: 'internal',
        notes: `Sabatier H2O recovery ${eclss.ratesPerDay.sabatierWater.toFixed(2)} kg/day, residual ${eclss.residuals.maxAbsKgPerDay.toExponential(1)}`
      },
      {
        id: 'cm-consumables-tanks',
        partNumber: 'CM-GAS-005',
        name: 'O2 / N2 / Potable H2O Life-Support Tanks',
        stage: 'Crew Module',
        category: 'Life Support',
        materialKey: 'ti_6al_4v',
        materialName: SPACECRAFT_MATERIALS.ti_6al_4v.name,
        materialProps: matCopy('ti_6al_4v'),
        massKg: o2ReserveKg + n2BufferKg + potableReserveKg,
        volumeM3: (o2ReserveKg / 1141 + n2BufferKg / 808 + potableReserveKg / 1000) * 1.1,
        thicknessMm: 3.5,
        lengthM: 1.2,
        diameterM: 0.7,
        operatingTempK: 280,
        safetyFactor: 2.2,
        cutawayShell: 'internal',
        notes: `O2 ${o2ReserveKg.toFixed(1)} kg, N2 ${n2BufferKg.toFixed(1)} kg, H2O ${potableReserveKg.toFixed(1)} kg`
      },
      {
        id: 'cm-avionics-tmr',
        partNumber: 'CM-GNC-006',
        name: 'TMR Fault-Tolerant Flight Computers & Star Trackers',
        stage: 'Crew Module',
        category: 'Avionics',
        materialKey: 'al_7075_t6',
        materialName: SPACECRAFT_MATERIALS.al_7075_t6.name,
        materialProps: matCopy('al_7075_t6'),
        massKg: cmAvionicsMassKg,
        volumeM3: 0.35,
        thicknessMm: 3.0,
        lengthM: 0.85,
        diameterM: 0.72,
        operatingTempK: 305,
        safetyFactor: 3.0,
        cutawayShell: 'internal',
        notes: `ARINC-653 major frame ${arinc.majorFrameMs} ms (${arinc.valid ? 'conflict-free' : 'conflict'}), TMR ${tmrSample.systemState}`
      },
      {
        id: 'cm-crew-interior',
        partNumber: 'CM-HAB-007',
        name: 'Crew Seats, Displays, Suits & Payload Cargo',
        stage: 'Crew Module',
        category: 'Payload & Crew',
        materialKey: 'im7_8552_cfrp',
        materialName: SPACECRAFT_MATERIALS.im7_8552_cfrp.name,
        materialProps: matCopy('im7_8552_cfrp'),
        massKg: crewAndGearMassKg + inputs.payloadMassKg,
        volumeM3: 3.2,
        thicknessMm: 5.0,
        lengthM: 2.1,
        diameterM: cmDiameterM * 0.75,
        operatingTempK: 294,
        safetyFactor: 2.0,
        cutawayShell: 'internal',
        notes: `${inputs.crewCount} crew (${crewAndGearMassKg} kg) + ${inputs.payloadMassKg} kg lunar payload`
      },
      {
        id: 'sm-bus-structure',
        partNumber: 'SM-BUS-008',
        name: 'Service Module Primary Structural Bus',
        stage: 'Service Module',
        category: 'Structure',
        materialKey: inputs.hullMaterial,
        materialName: hullMat.name,
        materialProps: matCopy(inputs.hullMaterial),
        massKg: smBusMassKg,
        volumeM3: smBusAreaM2 * 0.004,
        thicknessMm: 4.0,
        lengthM: smHeightM,
        diameterM: inputs.vehicleDiameterM * 0.68,
        operatingTempK: 280,
        safetyFactor: 1.85,
        cutawayShell: 'outer',
        notes: 'Primary load-bearing adapter & equipment bay'
      },
      {
        id: 'sm-prop-tanks',
        partNumber: 'SM-TNK-009',
        name: `Service Module ${PROPELLANT_CATALOG[inputs.smPropellant].name} Tanks`,
        stage: 'Service Module',
        category: 'Propellant Tank',
        materialKey: 'ti_6al_4v',
        materialName: SPACECRAFT_MATERIALS.ti_6al_4v.name,
        materialProps: matCopy('ti_6al_4v'),
        massKg: tanksSM.tankMetalMassKg,
        volumeM3: tanksSM.totalTankVolumeM3,
        thicknessMm: 4.0,
        lengthM: tanksSM.combinedTankHeightM,
        diameterM: tanksSM.oxTank.radiusM * 2,
        operatingTempK: PROPELLANT_CATALOG[inputs.smPropellant].cryogenic ? 105 : 290,
        safetyFactor: Math.min(tanksSM.oxTank.hoopSF, tanksSM.fuelTank.hoopSF),
        cutawayShell: 'tank',
        notes: `Propellant capacity ${inputs.smPropellantMassKg.toFixed(0)} kg (O/F ${PROPELLANT_CATALOG[inputs.smPropellant].ofRatio})`
      },
      {
        id: 'sm-main-engine',
        partNumber: 'SM-ENG-010',
        name: `Service Module Main Engine (${PROPELLANT_CATALOG[inputs.smPropellant].name})`,
        stage: 'Service Module',
        category: 'Propulsion',
        materialKey: 'nb_c103',
        materialName: SPACECRAFT_MATERIALS.nb_c103.name,
        materialProps: matCopy('nb_c103'),
        massKg: engSM.totalEngineMassKg,
        volumeM3: Math.PI * engSM.reM * engSM.reM * engSM.engineLengthM * 0.35,
        thicknessMm: 2.2,
        lengthM: engSM.engineLengthM,
        diameterM: engSM.reM * 2,
        operatingTempK: engSM.cooling.hotWallMaxK,
        safetyFactor: 1.65,
        cutawayShell: 'propulsion',
        notes: `Vac thrust ${(engSM.totalThrustVacN / 1000).toFixed(1)} kN, Isp ${engSM.IspVac.toFixed(1)} s, eps ${inputs.expansionRatioSM}`
      },
      {
        id: 'sm-rcs-pods',
        partNumber: 'SM-RCS-011',
        name: '4x Quad Attitude Control Thruster Pods',
        stage: 'Service Module',
        category: 'Propulsion',
        materialKey: 'nb_c103',
        materialName: SPACECRAFT_MATERIALS.nb_c103.name,
        materialProps: matCopy('nb_c103'),
        massKg: rcsPodMassKg,
        volumeM3: 0.24,
        thicknessMm: 2.5,
        lengthM: 0.75,
        diameterM: 0.45,
        operatingTempK: 1300,
        safetyFactor: 1.8,
        cutawayShell: 'outer',
        notes: '3-axis reaction control & ullage settling thrusters'
      },
      {
        id: 'sm-solar-radiators',
        partNumber: 'SM-PWR-012',
        name: 'Deployable Solar Arrays & Active Thermal Radiators',
        stage: 'Service Module',
        category: 'Power & Thermal',
        materialKey: 'im7_8552_cfrp',
        materialName: SPACECRAFT_MATERIALS.im7_8552_cfrp.name,
        materialProps: matCopy('im7_8552_cfrp'),
        massKg: solarArrayMassKg + radiatorMassKg,
        volumeM3: (solarArrayAreaM2 + radiatorAreaM2) * 0.01,
        thicknessMm: 10.0,
        lengthM: 6.2,
        diameterM: 2.4,
        operatingTempK: tRadK,
        safetyFactor: 2.0,
        cutawayShell: 'thermal',
        notes: `${(electricalPowerW / 1000).toFixed(2)} kW array (${solarArrayAreaM2.toFixed(1)} m²) + ${radiatorAreaM2.toFixed(1)} m² radiator`
      },
      {
        id: 'fairing-shroud',
        partNumber: 'PLF-CFRP-013',
        name: 'Payload & Spacecraft Composite Fairing',
        stage: 'Fairing / LAS',
        category: 'Aerostructure',
        materialKey: 'im7_8552_cfrp',
        materialName: SPACECRAFT_MATERIALS.im7_8552_cfrp.name,
        materialProps: matCopy('im7_8552_cfrp'),
        massKg: fairingMassKg,
        volumeM3: fairingAreaM2 * 0.0075,
        thicknessMm: 7.5,
        lengthM: fairingHeightM,
        diameterM: inputs.vehicleDiameterM,
        operatingTempK: 410,
        safetyFactor: 1.75,
        cutawayShell: 'outer',
        notes: 'Jettisoned above 105 km during Stage 2 ascent'
      },
      {
        id: 's2-ox-tank',
        partNumber: 'S2-LOX-014',
        name: `Stage 2 Oxidizer Tank (${PROPELLANT_CATALOG[inputs.stage2Propellant].oxName})`,
        stage: 'Stage 2',
        category: 'Propellant Tank',
        materialKey: inputs.hullMaterial,
        materialName: hullMat.name,
        materialProps: matCopy(inputs.hullMaterial),
        massKg: tanksS2.oxTank.tankDryMassKg,
        volumeM3: tanksS2.oxTank.volumeM3,
        thicknessMm: Math.max(4.5, inputs.tankWallThicknessMm * 0.85),
        lengthM: tanksS2.oxTank.totalHeightM,
        diameterM: tanksS2.oxTank.radiusM * 2,
        operatingTempK: 90,
        safetyFactor: Math.min(tanksS2.oxTank.hoopSF, 1 + tanksS2.buckling.marginOfSafety),
        cutawayShell: 'tank',
        notes: `LOX ${tanksS2.mOxKg.toFixed(0)} kg, volume ${tanksS2.oxTank.volumeM3.toFixed(1)} m³`
      },
      {
        id: 's2-fuel-tank',
        partNumber: 'S2-FUEL-015',
        name: `Stage 2 Fuel Tank (${PROPELLANT_CATALOG[inputs.stage2Propellant].fuelName})`,
        stage: 'Stage 2',
        category: 'Propellant Tank',
        materialKey: inputs.hullMaterial,
        materialName: hullMat.name,
        materialProps: matCopy(inputs.hullMaterial),
        massKg: tanksS2.fuelTank.tankDryMassKg + tanksS2.mliMassKg,
        volumeM3: tanksS2.fuelTank.volumeM3,
        thicknessMm: Math.max(4.5, inputs.tankWallThicknessMm * 0.85),
        lengthM: tanksS2.fuelTank.totalHeightM,
        diameterM: tanksS2.fuelTank.radiusM * 2,
        operatingTempK: PROPELLANT_CATALOG[inputs.stage2Propellant].coolantInletK,
        safetyFactor: Math.min(tanksS2.fuelTank.hoopSF, 1 + tanksS2.buckling.marginOfSafety),
        cutawayShell: 'tank',
        notes: `Fuel ${tanksS2.mFuelKg.toFixed(0)} kg, volume ${tanksS2.fuelTank.volumeM3.toFixed(1)} m³, MLI ${tanksS2.mliMassKg.toFixed(0)} kg`
      },
      {
        id: 's2-engines',
        partNumber: 'S2-ENG-016',
        name: `${inputs.stage2EngineCount}x Stage 2 Vacuum Engine (${PROPELLANT_CATALOG[inputs.stage2Propellant].name})`,
        stage: 'Stage 2',
        category: 'Propulsion',
        materialKey: 'grcop_84',
        materialName: `${SPACECRAFT_MATERIALS.grcop_84.name} + ${SPACECRAFT_MATERIALS.c_sic.name}`,
        materialProps: matCopy('grcop_84'),
        massKg: engS2.totalEngineMassKg,
        volumeM3: inputs.stage2EngineCount * Math.PI * engS2.reM * engS2.reM * engS2.engineLengthM * 0.3,
        thicknessMm: 3.5,
        lengthM: engS2.engineLengthM,
        diameterM: engS2.reM * 2,
        operatingTempK: engS2.cooling.hotWallMaxK,
        safetyFactor: engS2.cooling.jacketSafe ? 1.55 : 0.95,
        cutawayShell: 'propulsion',
        notes: `Vac Isp ${engS2.IspVac.toFixed(1)} s, Tc ${engS2.TcK.toFixed(0)} K, Bartz peak ${engS2.cooling.peakHeatFluxMWm2.toFixed(1)} MW/m²`
      },
      {
        id: 's2-copv-avionics',
        partNumber: 'S2-SYS-017',
        name: 'Stage 2 Helium COPVs, Thrust Structure & Avionics',
        stage: 'Stage 2',
        category: 'Systems',
        materialKey: 'ti_6al_4v',
        materialName: SPACECRAFT_MATERIALS.ti_6al_4v.name,
        materialProps: matCopy('ti_6al_4v'),
        massKg: tanksS2.copv.copvMassKg + tanksS2.copv.heliumMassKg + s2ThrustStructMassKg + s2AvionicsMassKg,
        volumeM3: tanksS2.copv.internalVolM3 + 0.65,
        thicknessMm: 6.0,
        lengthM: 1.4,
        diameterM: inputs.vehicleDiameterM * 0.72,
        operatingTempK: 280,
        safetyFactor: 2.0,
        cutawayShell: 'internal',
        notes: `${tanksS2.copv.heliumMassKg.toFixed(1)} kg He @ ${tanksS2.copv.storagePressureMPa.toFixed(0)} MPa`
      },
      {
        id: 'interstage-adapter',
        partNumber: 'INT-CFRP-018',
        name: 'S1/S2 Composite Interstage Skirt',
        stage: 'Interstage',
        category: 'Structure',
        materialKey: 'im7_8552_cfrp',
        materialName: SPACECRAFT_MATERIALS.im7_8552_cfrp.name,
        materialProps: matCopy('im7_8552_cfrp'),
        massKg: interstageMassKg,
        volumeM3: interstageAreaM2 * 0.0085,
        thicknessMm: 8.5,
        lengthM: interstageHeightM,
        diameterM: inputs.vehicleDiameterM,
        operatingTempK: 340,
        safetyFactor: 1.75,
        cutawayShell: 'outer',
        notes: 'Houses Stage 2 nozzle bells & pneumatic stage-separation pushers'
      },
      {
        id: 's1-ox-tank',
        partNumber: 'S1-LOX-019',
        name: `Core Stage Oxidizer Tank (${PROPELLANT_CATALOG[inputs.stage1Propellant].oxName})`,
        stage: 'Stage 1',
        category: 'Propellant Tank',
        materialKey: inputs.hullMaterial,
        materialName: hullMat.name,
        materialProps: matCopy(inputs.hullMaterial),
        massKg: tanksS1.oxTank.tankDryMassKg,
        volumeM3: tanksS1.oxTank.volumeM3,
        thicknessMm: inputs.tankWallThicknessMm,
        lengthM: tanksS1.oxTank.totalHeightM,
        diameterM: tanksS1.oxTank.radiusM * 2,
        operatingTempK: 90,
        safetyFactor: Math.min(tanksS1.oxTank.hoopSF, 1 + tanksS1.buckling.marginOfSafety),
        cutawayShell: 'tank',
        notes: `LOX ${tanksS1.mOxKg.toFixed(0)} kg, SP-8007 nominal MS ${(tanksS1.buckling.marginOfSafety * 100).toFixed(1)}%`
      },
      {
        id: 's1-fuel-tank',
        partNumber: 'S1-FUEL-020',
        name: `Core Stage Fuel Tank (${PROPELLANT_CATALOG[inputs.stage1Propellant].fuelName})`,
        stage: 'Stage 1',
        category: 'Propellant Tank',
        materialKey: inputs.hullMaterial,
        materialName: hullMat.name,
        materialProps: matCopy(inputs.hullMaterial),
        massKg: tanksS1.fuelTank.tankDryMassKg + tanksS1.mliMassKg,
        volumeM3: tanksS1.fuelTank.volumeM3,
        thicknessMm: inputs.tankWallThicknessMm,
        lengthM: tanksS1.fuelTank.totalHeightM,
        diameterM: tanksS1.fuelTank.radiusM * 2,
        operatingTempK: PROPELLANT_CATALOG[inputs.stage1Propellant].coolantInletK,
        safetyFactor: Math.min(tanksS1.fuelTank.hoopSF, 1 + tanksS1.buckling.marginOfSafety),
        cutawayShell: 'tank',
        notes: `Fuel ${tanksS1.mFuelKg.toFixed(0)} kg, volume ${tanksS1.fuelTank.volumeM3.toFixed(1)} m³`
      },
      {
        id: 's1-engines',
        partNumber: 'S1-ENG-021',
        name: `${inputs.stage1EngineCount}x Core Booster Cluster (${PROPELLANT_CATALOG[inputs.stage1Propellant].name})`,
        stage: 'Stage 1',
        category: 'Propulsion',
        materialKey: 'grcop_84',
        materialName: `${SPACECRAFT_MATERIALS.grcop_84.name} + ${SPACECRAFT_MATERIALS.inconel_718.name}`,
        materialProps: matCopy('grcop_84'),
        massKg: engS1.totalEngineMassKg,
        volumeM3: inputs.stage1EngineCount * Math.PI * engS1.reM * engS1.reM * engS1.engineLengthM * 0.35,
        thicknessMm: 4.0,
        lengthM: engS1.engineLengthM,
        diameterM: engS1.reM * 2,
        operatingTempK: engS1.cooling.hotWallMaxK,
        safetyFactor: engS1.cooling.jacketSafe ? 1.5 : 0.9,
        cutawayShell: 'propulsion',
        notes: `SL Thrust ${(engS1.totalThrustSLN / 1e6).toFixed(2)} MN, SL Isp ${engS1.IspSL.toFixed(1)} s, Vac Isp ${engS1.IspVac.toFixed(1)} s`
      },
      {
        id: 's1-thrust-puck-copv',
        partNumber: 'S1-STR-022',
        name: 'Core Thrust Puck, Helium COPVs & Booster Avionics',
        stage: 'Stage 1',
        category: 'Structure & Systems',
        materialKey: 'maraging_300',
        materialName: `${SPACECRAFT_MATERIALS.maraging_300.name} + ${SPACECRAFT_MATERIALS.ti_6al_4v.name}`,
        materialProps: matCopy('maraging_300'),
        massKg: s1ThrustStructMassKg + tanksS1.copv.copvMassKg + tanksS1.copv.heliumMassKg + s1AvionicsMassKg,
        volumeM3: tanksS1.copv.internalVolM3 + 1.4,
        thicknessMm: 12.0,
        lengthM: 1.8,
        diameterM: inputs.vehicleDiameterM,
        operatingTempK: 310,
        safetyFactor: 1.9,
        cutawayShell: 'internal',
        notes: `Octaweb thrust structure + ${tanksS1.copv.heliumMassKg.toFixed(1)} kg He pressurant COPVs`
      }
    ];

    const designOut = {
      validationLevel: 'experimental',
      inputs,
      dimensions: {
        diameterM: inputs.vehicleDiameterM,
        totalLengthM,
        s1HeightM,
        s2HeightM,
        smHeightM,
        cmHeightM,
        cmDiameterM,
        fairingHeightM,
        interstageHeightM,
        habVolumeM3,
        solarArrayAreaM2,
        radiatorAreaM2
      },
      massBreakdown: {
        s1DryMassKg,
        s1PropellantMassKg: inputs.stage1PropellantMassKg,
        s2DryMassKg,
        s2PropellantMassKg: inputs.stage2PropellantMassKg,
        smDryMassKg,
        smPropellantMassKg: inputs.smPropellantMassKg,
        cmDryMassKg,
        fairingMassKg,
        payloadMassKg: inputs.payloadMassKg,
        totalDryMassKg,
        totalPropellantMassKg,
        totalLiftoffMassKg,
        liftoffTwr
      },
      deltaVBudget: {
        s1IdealMs: dvS1IdealMs,
        s2IdealMs: dvS2IdealMs,
        smIdealMs: dvSMIdealMs,
        totalIdealMs: dvS1IdealMs + dvS2IdealMs + dvSMIdealMs
      },
      engines: { s1: engS1, s2: engS2, sm: engSM },
      tanks: { s1: tanksS1, s2: tanksS2, sm: tanksSM },
      structures: {
        s1Buckling: tanksS1.buckling,
        s2Buckling: tanksS2.buckling,
        smBuckling: tanksSM.buckling,
        s1TankHoopSF: tanksS1.governingTankHoopSF,
        s2TankHoopSF: tanksS2.governingTankHoopSF,
        smTankHoopSF: tanksSM.governingTankHoopSF,
        smTankHoopUtilization: 1 / Math.max(tanksSM.governingTankHoopSF, 1e-6)
      },
      eclss,
      avionics: { arinc653: arinc, tmr: tmrSample },
      tpsAnalysis: {
        materialKey: inputs.tpsMaterial,
        materialName: tpsMat.name,
        thicknessMm: inputs.tpsThicknessMm,
        bondlinePeakK: tpsSolve.bondlinePeak,
        bondlineLimitK: 523.15,
        bondlineOK: tpsSolve.bondlineOK && (inputs.tpsThicknessMm - tpsSolve.recession * 1000) >= 5.0,
        recessionMm: tpsSolve.recession * 1000,
        peakSurfaceTempK,
        safetyMarginMm: inputs.tpsThicknessMm - tpsSolve.recession * 1000,
        surfaceTempHistorySample,
        frames: tpsSolve.frames
      },
      components,
      assumptions: [
        'Combustion performance computed via NASA CEA Gibbs minimization with 0.975 delivered bell efficiency',
        'Tank volumes account for 3.5% ullage and sqrt(2) ellipsoidal bulkheads; buckling uses NASA SP-8007 knockdown',
        'ECLSS mass balance iterated to 1e-9 kg/day convergence with 93% crew water recovery and Sabatier loop',
        'TPS lunar-return thermal check integrates 1D transient charring ablation with blowing & Stefan recession'
      ]
    };
    designOut.suggestions = this.suggestDesignImprovements(designOut);
    return designOut;
  }

  /**
   * Integrate full 3D ECI Earth-to-Moon mission: Pad Ascent -> Orbit -> TLI -> Cislunar 3-Body Coast.
   */
  simulateEarthToMoonMission(params = {}) {
    const design = params.design && params.design.engines ? params.design : this.designSpaceshipVehicle(params);
    const site = params.siteId && LAUNCH_SITES[params.siteId] ? LAUNCH_SITES[params.siteId] : null;

    const launchLatDeg = params.launchLatDeg ?? (site ? site.latDeg : 28.573);
    const launchLonDeg = params.launchLonDeg ?? (site ? site.lonDeg : -80.649);
    const launchAzimuthDeg = params.launchAzimuthDeg ?? (site ? site.defaultAzimuthDeg : 90);
    const windSpeedMps = params.windSpeedMps ?? 12;
    const windDirectionDeg = params.windDirectionDeg ?? 270;
    const jetStreamSpeedMps = params.jetStreamSpeedMps ?? 38;
    const enableEarthRotation = params.enableEarthRotation !== false;
    const enableMoonGravity = params.enableMoonGravity !== false;
    const moonInclinationDeg = params.moonInclinationDeg ?? 5.14;
    const userMoonPhaseDeg = Number.isFinite(params.moonPhaseDeg) ? params.moonPhaseDeg : null;
    const targetOrbitKm = params.targetOrbitKm ?? 185;
    const includeLunarReturnTpsCheck = params.includeLunarReturnTpsCheck !== false;
    const dtAscentS = Math.max(0.25, Math.min(2.0, params.dtAscentS ?? 1.0));
    const dtCoastS = Math.max(30, Math.min(300, params.dtCoastS ?? 120));

    const latRad = (launchLatDeg * Math.PI) / 180;
    const lonRad = (launchLonDeg * Math.PI) / 180;
    const azRad = (launchAzimuthDeg * Math.PI) / 180;
    const moonIncRad = (moonInclinationDeg * Math.PI) / 180;
    // Meteorological wind direction (270 deg = from West = blowing Eastward +90 deg)
    const windToHeadingRad = (((windDirectionDeg + 180) % 360) * Math.PI) / 180;

    // Initial Pad State in ECI
    const r0 = [
      R_EARTH * Math.cos(latRad) * Math.cos(lonRad),
      R_EARTH * Math.cos(latRad) * Math.sin(lonRad),
      R_EARTH * Math.sin(latRad)
    ];
    const padFrame = localEnuFrame(r0);
    const uAz0 = unit3([
      Math.sin(azRad) * padFrame.eE[0] + Math.cos(azRad) * padFrame.eN[0],
      Math.sin(azRad) * padFrame.eE[1] + Math.cos(azRad) * padFrame.eN[1],
      Math.sin(azRad) * padFrame.eE[2] + Math.cos(azRad) * padFrame.eN[2]
    ]);
    const hTarget = unit3(cross3(padFrame.eU, uAz0));
    const v0 = enableEarthRotation ? [-OMEGA_EARTH * r0[1], OMEGA_EARTH * r0[0], 0] : [0, 0, 0];
    const vRotGainMps = dot3(v0, uAz0);
    const centrifugalPadMps2 = enableEarthRotation ? OMEGA_EARTH * OMEGA_EARTH * R_EARTH * Math.pow(Math.cos(latRad), 2) : 0;

    // Vehicle Stage Masses & Propulsion
    const mb = design.massBreakdown;
    const engS1 = design.engines.s1;
    const engS2 = design.engines.s2;
    const engSM = design.engines.sm;
    const veS1 = engS1.IspVac * G0;
    const veS2 = engS2.IspVac * G0;
    const veSM = engSM.IspVac * G0;
    const mDotS1 = engS1.totalThrustVacN / veS1;
    const mDotS2 = engS2.totalThrustVacN / veS2;
    const mDotSM = engSM.totalThrustVacN / veSM;
    const refAreaM2 = Math.PI * Math.pow(design.dimensions.diameterM / 2, 2);

    const mAfterFairing = mb.cmDryMassKg + mb.smDryMassKg + mb.smPropellantMassKg + mb.payloadMassKg;
    const mAfterS2Drop = mAfterFairing;

    // ---- Helper: Instantaneous ascent acceleration & guidance ----
    let r = r0.slice();
    let v = v0.slice();
    let t = 0;
    let mS1PropRem = mb.s1PropellantMassKg;
    let mS2PropRem = mb.s2PropellantMassKg;
    let mSmPropRem = mb.smPropellantMassKg;
    let s1Dropped = false;
    let fairingDropped = false;
    let s2Dropped = false;

    const currentDryMass = () =>
      (s1Dropped ? 0 : mb.s1DryMassKg) +
      (fairingDropped ? 0 : mb.fairingMassKg) +
      (s2Dropped ? 0 : mb.s2DryMassKg) +
      mb.cmDryMassKg +
      mb.smDryMassKg +
      mb.payloadMassKg;

    const currentTotalMass = () => currentDryMass() + mS1PropRem + mS2PropRem + mSmPropRem;

    const targetR = R_EARTH + targetOrbitKm * 1000;
    const vCircTarget = Math.sqrt(MU_EARTH / targetR);
    const twr0 = mb.liftoffTwr;
    const kickDeg = clamp(9.5 + 6.5 * (twr0 - 1.45), 6.5, 17.0);

    const airStateAt = (rVec, vVec) => {
      const rMag = norm3(rVec);
      const altM = rMag - R_EARTH;
      const atm = atmosphereAtAltitudeM(altM);
      const { eE, eN, eU } = localEnuFrame(rVec);
      const vRot = enableEarthRotation ? [-OMEGA_EARTH * rVec[1], OMEGA_EARTH * rVec[0], 0] : [0, 0, 0];
      const windMag = windSpeedAtAltM(altM, windSpeedMps, jetStreamSpeedMps);
      const sW = Math.sin(windToHeadingRad);
      const cW = Math.cos(windToHeadingRad);
      const vWind = [
        windMag * (sW * eE[0] + cW * eN[0]),
        windMag * (sW * eE[1] + cW * eN[1]),
        windMag * (sW * eE[2] + cW * eN[2])
      ];
      const vGround = [vVec[0] - vRot[0], vVec[1] - vRot[1], vVec[2] - vRot[2]];
      const vRel = [vGround[0] - vWind[0], vGround[1] - vWind[1], vGround[2] - vWind[2]];
      return { rMag, altM, atm, eE, eN, eU, vGround, vRel, windMag };
    };

    const thrustDirectionAscent = (tNow, rVec, vVec, stageNum, activeThrustN, massKg) => {
      const { rMag, atm, eU, vGround } = airStateAt(rVec, vVec);
      const uTheta = unit3(cross3(hTarget, eU));
      if (stageNum === 1) {
        if (tNow < 10.0) return eU;
        if (tNow < 22.0) {
          const pitchDeg = 90 - kickDeg * ((tNow - 10.0) / 12.0);
          const pRad = (pitchDeg * Math.PI) / 180;
          return unit3([
            Math.cos(pRad) * uTheta[0] + Math.sin(pRad) * eU[0],
            Math.cos(pRad) * uTheta[1] + Math.sin(pRad) * eU[1],
            Math.cos(pRad) * uTheta[2] + Math.sin(pRad) * eU[2]
          ]);
        }
        const vgHoriz = dot3(vGround, uTheta);
        const vgRad = dot3(vGround, eU);
        const gammaGround = Math.atan2(vgRad, Math.max(1.0, vgHoriz));
        const gammaCmd = clamp(gammaGround, (16 * Math.PI) / 180, (86 * Math.PI) / 180);
        return unit3([
          Math.cos(gammaCmd) * uTheta[0] + Math.sin(gammaCmd) * eU[0],
          Math.cos(gammaCmd) * uTheta[1] + Math.sin(gammaCmd) * eU[1],
          Math.cos(gammaCmd) * uTheta[2] + Math.sin(gammaCmd) * eU[2]
        ]);
      }

      // Stage 2 closed-loop Hermite/PEG boundary-value guidance to target circular orbit
      const aThrust = Math.max(0.5, activeThrustN / Math.max(massKg, 1));
      const vRad = dot3(vVec, eU);
      const vTheta = dot3(vVec, uTheta);
      const vOut = dot3(vVec, hTarget);
      const tGo = Math.max(12.0, (vCircTarget - vTheta) / aThrust);
      const dH = targetR - rMag;
      const gCent = MU_EARTH / (rMag * rMag) - (vTheta * vTheta) / rMag;
      const aRCmd = (6 * dH) / (tGo * tGo) - (4 * vRad) / tGo + gCent;
      const sinPitch = clamp(aRCmd / aThrust, -0.78, 0.94);
      const cosPitch = Math.sqrt(1 - sinPitch * sinPitch);
      const outFrac = clamp(-vOut / (Math.max(tGo, 15) * aThrust), -0.22, 0.22);
      void atm;
      return unit3([
        cosPitch * uTheta[0] + sinPitch * eU[0] + outFrac * hTarget[0],
        cosPitch * uTheta[1] + sinPitch * eU[1] + outFrac * hTarget[1],
        cosPitch * uTheta[2] + sinPitch * eU[2] + outFrac * hTarget[2]
      ]);
    };

    const ascentStep = (dtStep, stageNum, activeEng, propMassFn) => {
      const m0 = currentTotalMass();
      const deriv = (rVec, vVec, mKg, tLocal) => {
        const gVec = this.gnc.gravity(rVec);
        const { atm, vRel } = airStateAt(rVec, vVec);
        const vRelMag = norm3(vRel);
        const uThrust = stageNum > 0
          ? thrustDirectionAscent(tLocal, rVec, vVec, stageNum, activeEng.totalThrustVacN, mKg)
          : unit3(vVec);

        let ax = gVec[0];
        let ay = gVec[1];
        let az = gVec[2];

        if (stageNum > 0 && activeEng) {
          const thrustActualN = Math.max(0, activeEng.totalThrustVacN - atm.pressurePa * activeEng.totalExitAreaM2);
          ax += (thrustActualN * uThrust[0]) / mKg;
          ay += (thrustActualN * uThrust[1]) / mKg;
          az += (thrustActualN * uThrust[2]) / mKg;
        }

        if (atm.densityKgM3 > 0 && vRelMag > 1e-6) {
          const mach = vRelMag / atm.speedOfSoundMps;
          const vRelU = [vRel[0] / vRelMag, vRel[1] / vRelMag, vRel[2] / vRelMag];
          const cosA = clamp(dot3(uThrust, vRelU), -1, 1);
          const alphaRad = Math.acos(cosA);
          const qPa = 0.5 * atm.densityKgM3 * vRelMag * vRelMag;
          const cd = launchDragCoeff(mach, alphaRad);
          const fDrag = qPa * refAreaM2 * cd;
          ax -= (fDrag * vRelU[0]) / mKg;
          ay -= (fDrag * vRelU[1]) / mKg;
          az -= (fDrag * vRelU[2]) / mKg;

          // Normal aero force perpendicular to uThrust
          const perp = [
            vRelU[0] - cosA * uThrust[0],
            vRelU[1] - cosA * uThrust[1],
            vRelU[2] - cosA * uThrust[2]
          ];
          const perpN = norm3(perp);
          if (perpN > 1e-9 && alphaRad > 1e-6) {
            const fNorm = 2.6 * qPa * refAreaM2 * Math.sin(alphaRad);
            ax -= (fNorm * (perp[0] / perpN)) / mKg;
            ay -= (fNorm * (perp[1] / perpN)) / mKg;
            az -= (fNorm * (perp[2] / perpN)) / mKg;
          }
        }
        return { ax, ay, az };
      };

      const mDot = stageNum === 1 ? mDotS1 : stageNum === 2 ? mDotS2 : 0;
      const k1v = deriv(r, v, m0, t);
      const k1r = v;
      const mHalf = Math.max(currentDryMass(), m0 - 0.5 * mDot * dtStep);
      const r2 = [r[0] + 0.5 * dtStep * k1r[0], r[1] + 0.5 * dtStep * k1r[1], r[2] + 0.5 * dtStep * k1r[2]];
      const v2 = [v[0] + 0.5 * dtStep * k1v.ax, v[1] + 0.5 * dtStep * k1v.ay, v[2] + 0.5 * dtStep * k1v.az];
      const k2v = deriv(r2, v2, mHalf, t + 0.5 * dtStep);
      const k2r = v2;
      const r3 = [r[0] + 0.5 * dtStep * k2r[0], r[1] + 0.5 * dtStep * k2r[1], r[2] + 0.5 * dtStep * k2r[2]];
      const v3 = [v[0] + 0.5 * dtStep * k2v.ax, v[1] + 0.5 * dtStep * k2v.ay, v[2] + 0.5 * dtStep * k2v.az];
      const k3v = deriv(r3, v3, mHalf, t + 0.5 * dtStep);
      const k3r = v3;
      const mEnd = Math.max(currentDryMass(), m0 - mDot * dtStep);
      const r4 = [r[0] + dtStep * k3r[0], r[1] + dtStep * k3r[1], r[2] + dtStep * k3r[2]];
      const v4 = [v[0] + dtStep * k3v.ax, v[1] + dtStep * k3v.ay, v[2] + dtStep * k3v.az];
      const k4v = deriv(r4, v4, mEnd, t + dtStep);
      const k4r = v4;

      r = [
        r[0] + (dtStep / 6) * (k1r[0] + 2 * k2r[0] + 2 * k3r[0] + k4r[0]),
        r[1] + (dtStep / 6) * (k1r[1] + 2 * k2r[1] + 2 * k3r[1] + k4r[1]),
        r[2] + (dtStep / 6) * (k1r[2] + 2 * k2r[2] + 2 * k3r[2] + k4r[2])
      ];
      v = [
        v[0] + (dtStep / 6) * (k1v.ax + 2 * k2v.ax + 2 * k3v.ax + k4v.ax),
        v[1] + (dtStep / 6) * (k1v.ay + 2 * k2v.ay + 2 * k3v.ay + k4v.ay),
        v[2] + (dtStep / 6) * (k1v.az + 2 * k2v.az + 2 * k3v.az + k4v.az)
      ];
      t += dtStep;
      propMassFn(mDot * dtStep);
    };

    // Telemetry trackers
    const allFrames = [];
    let maxQPa = 0;
    let maxQTimeS = 0;
    let maxQAltKm = 0;
    let maxQMach = 0;
    let alphaAtMaxQDeg = 0;
    let gLoadAtMaxQ = 1;
    let maxAlphaDeg = 0;
    let maxQAlphaPaDeg = 0;
    let maxGLoad = twr0;
    let mecoTelemetry = null;
    let secoTelemetry = null;
    let orbitAchieved = false;

    const recordFrame = (phase, stage, rVec, vVec, mKg, thrustDirOrNull, thrustActualN) => {
      const { altM, atm, vRel, windMag } = airStateAt(rVec, vVec);
      const vRelMag = norm3(vRel);
      const mach = atm.speedOfSoundMps > 0 ? vRelMag / atm.speedOfSoundMps : 0;
      const qPa = 0.5 * atm.densityKgM3 * vRelMag * vRelMag;
      let alphaDeg = 0;
      if (thrustDirOrNull && vRelMag > 1e-3 && atm.densityKgM3 > 0) {
        const vRelU = [vRel[0] / vRelMag, vRel[1] / vRelMag, vRel[2] / vRelMag];
        alphaDeg = (Math.acos(clamp(dot3(thrustDirOrNull, vRelU), -1, 1)) * 180) / Math.PI;
      }
      const gLoad = Math.abs(thrustActualN) / (Math.max(mKg, 1) * G0);
      const qAlpha = qPa * alphaDeg;
      if (qPa > maxQPa) {
        maxQPa = qPa;
        maxQTimeS = t;
        maxQAltKm = altM / 1000;
        maxQMach = mach;
        alphaAtMaxQDeg = alphaDeg;
        gLoadAtMaxQ = Math.max(1.0, gLoad);
      }
      if (alphaDeg > maxAlphaDeg) maxAlphaDeg = alphaDeg;
      if (qAlpha > maxQAlphaPaDeg) maxQAlphaPaDeg = qAlpha;
      if (gLoad > maxGLoad) maxGLoad = gLoad;

      allFrames.push({
        t,
        phase,
        stage,
        r: rVec.slice(),
        v: vVec.slice(),
        rMoon: null,
        moonDistKm: null,
        altKm: altM / 1000,
        speedMps: norm3(vVec),
        mach,
        qPa,
        windMps: windMag,
        alphaDeg,
        massKg: mKg,
        gLoad
      });
    };

    recordFrame('Ascent S1', 1, r, v, currentTotalMass(), padFrame.eU, engS1.totalThrustSLN);

    // Stage 1 Ascent Loop
    let impactSuborbital = false;
    while (mS1PropRem > 1e-3 && t < 600) {
      const step = Math.min(dtAscentS, mS1PropRem / mDotS1);
      ascentStep(step, 1, engS1, (dm) => { mS1PropRem = Math.max(0, mS1PropRem - dm); });
      const mNow = currentTotalMass();
      const { altM, atm } = airStateAt(r, v);
      const uT = thrustDirectionAscent(t, r, v, 1, engS1.totalThrustVacN, mNow);
      const fNow = Math.max(0, engS1.totalThrustVacN - atm.pressurePa * engS1.totalExitAreaM2);
      recordFrame('Ascent S1', 1, r, v, mNow, uT, fNow);
      if (altM < -500) {
        impactSuborbital = true;
        break;
      }
    }

    mecoTelemetry = {
      timeS: t,
      altKm: (norm3(r) - R_EARTH) / 1000,
      speedMps: norm3(v),
      mach: allFrames[allFrames.length - 1].mach,
      positionM: r.slice()
    };

    // Stage 1 Drop + 2.5s Separation Coast
    if (!impactSuborbital) {
      s1Dropped = true;
      for (let cs = 0; cs < 2; cs++) {
        ascentStep(1.25, 0, null, () => {});
        recordFrame('Stage Separation', 2, r, v, currentTotalMass(), unit3(v), 0);
      }

      // Stage 2 Ascent to LEO Parking Orbit
      while (mS2PropRem > 1e-3 && t < 1500) {
        const { altM, atm } = airStateAt(r, v);
        if (!fairingDropped && altM > 105000) {
          fairingDropped = true;
        }
        const mNow = currentTotalMass();
        const fNow = Math.max(0, engS2.totalThrustVacN - atm.pressurePa * engS2.totalExitAreaM2);
        const uT = thrustDirectionAscent(t, r, v, 2, engS2.totalThrustVacN, mNow);

        // Estimate remaining burn step; stop cleanly at target circular orbit insertion
        const oscPre = osculatingElements(r, v);
        const step = Math.min(dtAscentS, mS2PropRem / mDotS2);
        ascentStep(step, 2, engS2, (dm) => { mS2PropRem = Math.max(0, mS2PropRem - dm); });
        const oscPost = osculatingElements(r, v);
        recordFrame('Ascent S2', 2, r, v, currentTotalMass(), uT, fNow);

        if (oscPost.r < R_EARTH - 500) {
          impactSuborbital = true;
          break;
        }
        const nearTargetAlt = oscPost.r >= targetR - 12000;
        const speedMet = oscPost.v >= vCircTarget * 0.9985 && Math.abs(oscPost.vRad) < 55;
        const safePeri = oscPost.rPeri >= R_EARTH + 125000;
        const circularDone = oscPost.rPeri >= targetR - 20000 && oscPost.rApo >= targetR - 6000 && oscPost.ecc < 0.03;
        if ((nearTargetAlt && speedMet && safePeri) || circularDone) {
          orbitAchieved = true;
          break;
        }
        void oscPre;
      }
    }

    const oscSeco = osculatingElements(r, v);
    if (!orbitAchieved && oscSeco.rPeri >= R_EARTH + 125000 && oscSeco.ecc < 0.5) {
      orbitAchieved = true;
    }
    secoTelemetry = {
      timeS: t,
      altKm: (oscSeco.r - R_EARTH) / 1000,
      speedMps: oscSeco.v,
      perigeeKm: (oscSeco.rPeri - R_EARTH) / 1000,
      apogeeKm: Number.isFinite(oscSeco.rApo) ? (oscSeco.rApo - R_EARTH) / 1000 : Infinity,
      eccentricity: oscSeco.ecc,
      inclinationDeg: (oscSeco.incRad * 180) / Math.PI,
      orbitAchieved,
      s2PropRemainingKg: mS2PropRem,
      smPropRemainingKg: mSmPropRem
    };

    // Max-Q structural buckling check via NASA SP-8007
    const maxQLoads = this.evaluateMaxQWindBuckling(design, maxQPa, alphaAtMaxQDeg, gLoadAtMaxQ);

    // Remaining post-SECO delta-V capacity
    const mEmptyS2 = mAfterFairing + (fairingDropped ? 0 : mb.fairingMassKg) + mb.s2DryMassKg;
    const dvS2RemMs = mS2PropRem > 0 ? veS2 * Math.log((mEmptyS2 + mS2PropRem) / mEmptyS2) : 0;
    const mDrySMOnly = mb.cmDryMassKg + mb.smDryMassKg + mb.payloadMassKg;
    const dvSMRemMs = mSmPropRem > 0 ? veSM * Math.log((mDrySMOnly + mSmPropRem) / mDrySMOnly) : 0;
    const dvPostSecoTotalMs = dvS2RemMs + dvSMRemMs;
    const vNeededCirc = Math.sqrt(MU_EARTH / Math.max(oscSeco.r, targetR));
    const deltaVDeficitMs = orbitAchieved ? Math.max(0, 3120 - dvPostSecoTotalMs) : Math.max(0, vNeededCirc - oscSeco.v);

    // ---- Helper: 3-body propagator (Earth J2..J6 + optional Moon + SRP) ----
    const csAreaM2 = refAreaM2 * 0.75;
    const propCislunar = (rStart, vStart, tStart, durS, dtStep, phase0Rad, useMoonGrav, massFn, collectFrames) => {
      let rc = rStart.slice();
      let vc = vStart.slice();
      let tc = tStart;
      let minDistM = Infinity;
      let vInfArrivalMps = 0;
      let lunarImpact = false;
      let periState = null;
      const tEnd = tStart + durS;
      let prevDist = Infinity;

      const moonAccAt = (rVec, tSec) => {
        const a = this.gnc.gravity(rVec);
        if (useMoonGrav) {
          const mPos = SpacecraftGncOrbital.moonPositionEci(tSec, { phase0Rad, inclinationRad: moonIncRad });
          const tb = this.gnc.thirdBody(rVec, mPos, MU_MOON);
          a[0] += tb[0];
          a[1] += tb[1];
          a[2] += tb[2];
        }
        const mNow = massFn();
        const srp = this.gnc.srpAccel(rVec, { cr: 1.3, area: csAreaM2, mass: mNow });
        a[0] += srp[0];
        a[1] += srp[1];
        a[2] += srp[2];
        return a;
      };

      while (tc < tEnd - 1e-9) {
        const rNowMag = norm3(rc);
        const mStateNow = SpacecraftGncOrbital.moonStateEci(tc, { phase0Rad, inclinationRad: moonIncRad });
        const dNow = Math.hypot(rc[0] - mStateNow.pos[0], rc[1] - mStateNow.pos[1], rc[2] - mStateNow.pos[2]);
        const nearEarthDt = rNowMag < 25e6 ? 45 : rNowMag < 100e6 ? 180 : dtStep;
        const nearMoonDt = collectFrames ? (dNow < 90e6 ? 20 : dtStep) : (dNow < 90e6 ? 120 : dtStep);
        const localDt = Math.min(dtStep, nearEarthDt, nearMoonDt);
        const step = Math.min(localDt, tEnd - tc);

        const k1v = moonAccAt(rc, tc);
        const k1r = vc;
        const k2v = moonAccAt([rc[0] + 0.5 * step * k1r[0], rc[1] + 0.5 * step * k1r[1], rc[2] + 0.5 * step * k1r[2]], tc + 0.5 * step);
        const k2r = [vc[0] + 0.5 * step * k1v[0], vc[1] + 0.5 * step * k1v[1], vc[2] + 0.5 * step * k1v[2]];
        const k3v = moonAccAt([rc[0] + 0.5 * step * k2r[0], rc[1] + 0.5 * step * k2r[1], rc[2] + 0.5 * step * k2r[2]], tc + 0.5 * step);
        const k3r = [vc[0] + 0.5 * step * k2v[0], vc[1] + 0.5 * step * k2v[1], vc[2] + 0.5 * step * k2v[2]];
        const k4v = moonAccAt([rc[0] + step * k3r[0], rc[1] + step * k3r[1], rc[2] + step * k3r[2]], tc + step);
        const k4r = [vc[0] + step * k3v[0], vc[1] + step * k3v[1], vc[2] + step * k3v[2]];

        rc = [
          rc[0] + (step / 6) * (k1r[0] + 2 * k2r[0] + 2 * k3r[0] + k4r[0]),
          rc[1] + (step / 6) * (k1r[1] + 2 * k2r[1] + 2 * k3r[1] + k4r[1]),
          rc[2] + (step / 6) * (k1r[2] + 2 * k2r[2] + 2 * k3r[2] + k4r[2])
        ];
        vc = [
          vc[0] + (step / 6) * (k1v[0] + 2 * k2v[0] + 2 * k3v[0] + k4v[0]),
          vc[1] + (step / 6) * (k1v[1] + 2 * k2v[1] + 2 * k3v[1] + k4v[1]),
          vc[2] + (step / 6) * (k1v[2] + 2 * k2v[2] + 2 * k3v[2] + k4v[2])
        ];
        tc += step;

        const mSt = SpacecraftGncOrbital.moonStateEci(tc, { phase0Rad, inclinationRad: moonIncRad });
        const relR = [rc[0] - mSt.pos[0], rc[1] - mSt.pos[1], rc[2] - mSt.pos[2]];
        const relV = [vc[0] - mSt.vel[0], vc[1] - mSt.vel[1], vc[2] - mSt.vel[2]];
        const distM = norm3(relR);
        const relSpeed = norm3(relV);
        if (distM < minDistM) {
          minDistM = distM;
          const epsMoon = 0.5 * relSpeed * relSpeed - MU_MOON / Math.max(distM, 1);
          vInfArrivalMps = Math.sqrt(Math.max(0, 2 * epsMoon));
          periState = {
            t: tc,
            r: rc.slice(),
            v: vc.slice(),
            rMoon: mSt.pos.slice(),
            distM,
            relSpeedMps: relSpeed,
            vInfMps: vInfArrivalMps
          };
        }
        if (collectFrames) {
          const rMag = norm3(rc);
          collectFrames.push({
            t: tc,
            phase: 'Cislunar Coast',
            stage: s2Dropped ? 3 : 2,
            r: rc.slice(),
            v: vc.slice(),
            rMoon: mSt.pos.slice(),
            moonDistKm: distM / 1000,
            altKm: (rMag - R_EARTH) / 1000,
            speedMps: norm3(vc),
            mach: 0,
            qPa: 0,
            windMps: 0,
            alphaDeg: 0,
            massKg: massFn(),
            gLoad: 0
          });
        }
        if (distM < R_MOON) {
          lunarImpact = true;
          break;
        }
        if (norm3(rc) < R_EARTH - 1000) break;
        if (minDistM < R_SOI_MOON_M && distM > prevDist && periState) {
          if (!collectFrames || tc - periState.t > 12 * 3600) break;
        }
        prevDist = distM;
      }
      return { r: rc, v: vc, t: tc, minDistM, vInfArrivalMps, lunarImpact, periState };
    };

    // ---- Phase 2 & 3: Parking Coast, TLI Alignment & Burn, and Cislunar 3-Body Coast ----
    let resolvedMoonPhaseDeg = userMoonPhaseDeg ?? 0;
    let tliTelemetry = null;
    let lunarSummary = {
      lunarEncounterAchieved: false,
      lunarOrbitCapturePossible: false,
      lunarImpact: false,
      minMoonDistKm: Infinity,
      periseleneAltKm: Infinity,
      arrivalVInfMps: 0,
      loiDeltaVMs: Infinity,
      remainingDeltaVAfterTliMs: dvPostSecoTotalMs,
      finalMoonDistKm: Infinity
    };

    if (orbitAchieved && !impactSuborbital) {
      // Sample 1 orbital revolution in LEO parking orbit
      const parkPeriodS = 2 * Math.PI * Math.sqrt(Math.pow(Math.max(oscSeco.sma, targetR), 3) / MU_EARTH);
      const nParkSamples = 48;
      const parkDt = parkPeriodS / nParkSamples;
      const parkStates = [{ t, r: r.slice(), v: v.slice() }];
      let rp = r.slice();
      let vp = v.slice();
      let tp = t;
      for (let i = 0; i < nParkSamples; i++) {
        const nxt = this.gnc.rk4Step(rp, vp, parkDt, {}, tp);
        rp = nxt.r;
        vp = nxt.v;
        tp += parkDt;
        parkStates.push({ t: tp, r: rp.slice(), v: vp.slice() });
      }

      const runFiniteTliBurn = (rStart, vStart, tStart, s2PropIn, smPropIn, s2DropIn, dvTarget, dtBurnStep, onBurnStep) => {
        let rb = rStart.slice();
        let vb = vStart.slice();
        let tb = tStart;
        let s2P = s2PropIn;
        let smP = smPropIn;
        let s2D = s2DropIn;
        let dvDone = 0;
        const massNowFn = () =>
          (s2D ? 0 : mb.s2DryMassKg) +
          (fairingDropped ? 0 : mb.fairingMassKg) +
          mb.cmDryMassKg +
          mb.smDryMassKg +
          mb.payloadMassKg +
          s2P +
          smP;

        while (dvDone < dvTarget - 0.1 && (s2P > 1e-3 || smP > 1e-3)) {
          const usingS2 = s2P > 1e-3;
          if (!usingS2 && !s2D) s2D = true;
          const activeEng = usingS2 ? engS2 : engSM;
          const mDot = usingS2 ? mDotS2 : mDotSM;
          const mNow = massNowFn();
          const aThrust = activeEng.totalThrustVacN / mNow;
          const dvLeft = dvTarget - dvDone;
          const propRem = usingS2 ? s2P : smP;
          const step = Math.min(dtBurnStep, dvLeft / Math.max(aThrust, 0.05), propRem / mDot);
          if (step <= 1e-6) break;

          const uPro = unit3(vb);
          const gVec = this.gnc.gravity(rb);
          const aTotal = [
            gVec[0] + aThrust * uPro[0],
            gVec[1] + aThrust * uPro[1],
            gVec[2] + aThrust * uPro[2]
          ];
          const rMid = [rb[0] + 0.5 * step * vb[0], rb[1] + 0.5 * step * vb[1], rb[2] + 0.5 * step * vb[2]];
          const vMid = [vb[0] + 0.5 * step * aTotal[0], vb[1] + 0.5 * step * aTotal[1], vb[2] + 0.5 * step * aTotal[2]];
          const mMid = Math.max(mNow - 0.5 * mDot * step, 1);
          const uMid = unit3(vMid);
          const gMid = this.gnc.gravity(rMid);
          const aMidThrust = activeEng.totalThrustVacN / mMid;
          const aMid = [
            gMid[0] + aMidThrust * uMid[0],
            gMid[1] + aMidThrust * uMid[1],
            gMid[2] + aMidThrust * uMid[2]
          ];

          rb = [rb[0] + step * vMid[0], rb[1] + step * vMid[1], rb[2] + step * vMid[2]];
          vb = [vb[0] + step * aMid[0], vb[1] + step * aMid[1], vb[2] + step * aMid[2]];
          tb += step;
          const dm = mDot * step;
          if (usingS2) s2P = Math.max(0, s2P - dm);
          else smP = Math.max(0, smP - dm);
          dvDone += step * aMidThrust;

          if (onBurnStep) {
            onBurnStep({ t: tb, r: rb, v: vb, usingS2, massKg: massNowFn(), gLoad: aMidThrust / G0 });
          }
        }
        return { r: rb, v: vb, t: tb, s2PropRem: s2P, smPropRem: smP, s2Dropped: s2D, dvApplied: dvDone, finalMass: massNowFn() };
      };

      const coastInParkingOrbit = (durS) => {
        let rc = r.slice();
        let vc = v.slice();
        let tc = t;
        const nSteps = Math.max(1, Math.round(durS / 30));
        const hStep = durS / nSteps;
        for (let s = 0; s < nSteps; s++) {
          const nxt = this.gnc.rk4Step(rc, vc, hStep, {}, tc);
          rc = nxt.r;
          vc = nxt.v;
          tc += hStep;
        }
        return { t: tc, r: rc, v: vc };
      };

      const dvAtNode = (rNode, vNode) => {
        const rn = norm3(rNode);
        const vn = norm3(vNode);
        const vNeed = Math.sqrt(2 * MU_EARTH * (1 / rn - 1 / (rn + 1.02 * MOON_SMA_M)));
        return Math.max(0, vNeed - vn);
      };
      const dvTliNominal = dvAtNode(r, v);

      let chosenParkIdx = Math.floor(nParkSamples * 0.35);
      let chosenParkDurS = parkStates[chosenParkIdx].t - t;
      let chosenDvTli = Math.min(dvPostSecoTotalMs, dvTliNominal);
      let chosenPhase0Rad = ((userMoonPhaseDeg ?? 0) * Math.PI) / 180;

      const earthTransferCrossing = (depState, dvTarget) => {
        const b = runFiniteTliBurn(depState.r, depState.v, depState.t, mS2PropRem, mSmPropRem, s2Dropped, dvTarget, 10.0, null);
        let rt = b.r.slice();
        let vt = b.v.slice();
        let tt = b.t;
        let rBest = rt.slice();
        let tBest = tt;
        let rMax = norm3(rt);
        const tLimit = b.t + 4.4 * 86400;
        while (tt < tLimit) {
          const rn0 = norm3(rt);
          const hStep = rn0 < 25e6 ? 45 : rn0 < 100e6 ? 180 : 900;
          const nxt = this.gnc.rk4Step(rt, vt, hStep, {}, tt);
          rt = nxt.r;
          vt = nxt.v;
          tt += hStep;
          const rn = norm3(rt);
          if (rn > rMax) {
            rMax = rn;
            rBest = rt.slice();
            tBest = tt;
          }
          const moonTmp = SpacecraftGncOrbital.moonPositionEci(tt, { phase0Rad: 0, inclinationRad: moonIncRad });
          if (rn >= norm3(moonTmp)) {
            rBest = rt.slice();
            tBest = tt;
            break;
          }
        }
        const moonZero = SpacecraftGncOrbital.moonStateEci(tBest, { phase0Rad: 0, inclinationRad: moonIncRad });
        const zCross = rBest[2] / Math.max(norm3(rBest), 1);
        const zMoon = moonZero.pos[2] / Math.max(norm3(moonZero.pos), 1);
        const phase = Math.atan2(rBest[1], rBest[0]) - Math.atan2(moonZero.pos[1], moonZero.pos[0]);
        return { zErr: Math.abs(zCross - zMoon), phase, rMax, b };
      };

      if (dvPostSecoTotalMs >= 2950) {
        if (userMoonPhaseDeg === null) {
          // 1. Scan 12 parking-orbit departure anomalies to match Moon's 3D Z-elevation at crossing
          let bestPlaneScore = Infinity;
          for (let i = 4; i < nParkSamples; i += 4) {
            const cand = parkStates[i];
            const dvCand = Math.min(dvPostSecoTotalMs, dvAtNode(cand.r, cand.v));
            const cross = earthTransferCrossing(cand, dvCand);
            if (cross.zErr < bestPlaneScore) {
              bestPlaneScore = cross.zErr;
              chosenParkIdx = i;
              chosenPhase0Rad = cross.phase;
              chosenDvTli = dvCand;
            }
          }
          chosenParkDurS = parkStates[chosenParkIdx].t - t;

          // Refine parking-orbit coast duration locally (within +/- one scan interval) for exact Z-plane intersection
          const scanHalfSpan = 2.5 * (parkPeriodS / nParkSamples);
          for (const spanScale of [1.0, 0.35, 0.12]) {
            for (const dC of [-scanHalfSpan * spanScale, scanHalfSpan * spanScale]) {
              const durTest = Math.max(30, chosenParkDurS + dC);
              const coasted = coastInParkingOrbit(durTest);
              const dvC = Math.min(dvPostSecoTotalMs, dvAtNode(coasted.r, coasted.v));
              const cross = earthTransferCrossing(coasted, dvC);
              if (cross.zErr < bestPlaneScore) {
                bestPlaneScore = cross.zErr;
                chosenParkDurS = durTest;
                chosenPhase0Rad = cross.phase;
                chosenDvTli = dvC;
              }
            }
          }

          // 2. Decoupled axis-aligned coordinate search over (parkCoastDurS, phase0Rad, dvTli) with true 3-body Moon gravity
          const baseDvTli = chosenDvTli;
          const omegaPark = (2 * Math.PI) / parkPeriodS;
          const azSlope = omegaPark * Math.cos(oscSeco.incRad);
          const evalMiss = (dCoastS, dPhase, dvOffset) => {
            const coasted = coastInParkingOrbit(Math.max(30, chosenParkDurS + dCoastS));
            const dv = Math.min(dvPostSecoTotalMs, baseDvTli + dvOffset);
            const bSim = runFiniteTliBurn(coasted.r, coasted.v, coasted.t, mS2PropRem, mSmPropRem, s2Dropped, dv, 15.0, null);
            const res = propCislunar(bSim.r, bSim.v, bSim.t, 4.6 * 86400, 720, chosenPhase0Rad + dPhase, true, () => bSim.finalMass, null);
            if (res.lunarImpact) return 1e9 + (R_MOON - res.minDistM);
            return Math.abs(res.minDistM - (R_MOON + 250000));
          };

          let bestDc = 0;
          let bestDp = 0;
          let bestDdv = 0;
          let bestScore = evalMiss(0, 0, 0);
          for (const scale of [1.0, 0.35, 0.12, 0.04]) {
            for (const dc of [-180 * scale, 180 * scale]) {
              const candDc = bestDc + dc;
              const candDp = bestDp + dc * azSlope;
              const sc = evalMiss(candDc, candDp, bestDdv);
              if (sc < bestScore) { bestScore = sc; bestDc = candDc; bestDp = candDp; }
            }
            for (const dp of [-0.14 * scale, 0.14 * scale]) {
              const sc = evalMiss(bestDc, bestDp + dp, bestDdv);
              if (sc < bestScore) { bestScore = sc; bestDp += dp; }
            }
            for (const dvOff of [-35 * scale, 35 * scale]) {
              const sc = evalMiss(bestDc, bestDp, bestDdv + dvOff);
              if (sc < bestScore) { bestScore = sc; bestDdv += dvOff; }
            }
          }
          chosenParkDurS = Math.max(30, chosenParkDurS + bestDc);
          chosenPhase0Rad += bestDp;
          chosenDvTli = Math.min(dvPostSecoTotalMs, baseDvTli + bestDdv);
        } else {
          // User fixed moonPhaseDeg: search parking orbit departure anomaly & TLI delta-V
          let bestMiss = Infinity;
          for (let i = 4; i < nParkSamples; i += 4) {
            const cand = parkStates[i];
            const dvC = Math.min(dvPostSecoTotalMs, dvAtNode(cand.r, cand.v));
            const bCand = runFiniteTliBurn(cand.r, cand.v, cand.t, mS2PropRem, mSmPropRem, s2Dropped, dvC, 15.0, null);
            const res = propCislunar(bCand.r, bCand.v, bCand.t, 4.6 * 86400, 720, chosenPhase0Rad, enableMoonGravity, () => bCand.finalMass, null);
            if (res.minDistM < bestMiss) {
              bestMiss = res.minDistM;
              chosenParkIdx = i;
              chosenDvTli = dvC;
            }
          }
          chosenParkDurS = parkStates[chosenParkIdx].t - t;
          const baseDvU = chosenDvTli;
          let bestDdv = 0;
          let bestTargetMiss = bestMiss;
          for (const ddv of [-45, -20, 0, 20, 45]) {
            const dv = Math.min(dvPostSecoTotalMs, baseDvU + ddv);
            const cand = parkStates[chosenParkIdx];
            const bCand = runFiniteTliBurn(cand.r, cand.v, cand.t, mS2PropRem, mSmPropRem, s2Dropped, dv, 15.0, null);
            const res = propCislunar(bCand.r, bCand.v, bCand.t, 4.6 * 86400, 720, chosenPhase0Rad, enableMoonGravity, () => bCand.finalMass, null);
            if (!res.lunarImpact && Math.abs(res.minDistM - (R_MOON + 250000)) < bestTargetMiss) {
              bestTargetMiss = Math.abs(res.minDistM - (R_MOON + 250000));
              bestDdv = ddv;
            }
          }
          chosenDvTli = Math.min(dvPostSecoTotalMs, baseDvU + bestDdv);
        }
      }

      resolvedMoonPhaseDeg = (((chosenPhase0Rad * 180) / Math.PI) % 360 + 360) % 360;

      // Record parking orbit frames up to chosenParkDurS
      const nParkCoastSteps = Math.max(1, Math.round(chosenParkDurS / 60));
      const dtParkRec = chosenParkDurS / nParkCoastSteps;
      for (let i = 0; i < nParkCoastSteps; i++) {
        const nxt = this.gnc.rk4Step(r, v, dtParkRec, {}, t);
        r = nxt.r;
        v = nxt.v;
        t += dtParkRec;
        const mMoonNow = SpacecraftGncOrbital.moonPositionEci(t, { phase0Rad: chosenPhase0Rad, inclinationRad: moonIncRad });
        allFrames.push({
          t,
          phase: 'Parking Orbit',
          stage: 2,
          r: r.slice(),
          v: v.slice(),
          rMoon: mMoonNow,
          moonDistKm: norm3([r[0] - mMoonNow[0], r[1] - mMoonNow[1], r[2] - mMoonNow[2]]) / 1000,
          altKm: (norm3(r) - R_EARTH) / 1000,
          speedMps: norm3(v),
          mach: 0,
          qPa: 0,
          windMps: 0,
          alphaDeg: 0,
          massKg: currentTotalMass(),
          gLoad: 0
        });
      }

      // Execute final high-resolution finite TLI burn (dt = 2.0 s)
      const tliStartT = t;
      const tliRes = runFiniteTliBurn(r, v, t, mS2PropRem, mSmPropRem, s2Dropped, chosenDvTli, 2.0, (stepData) => {
        const mMoonNow = SpacecraftGncOrbital.moonPositionEci(stepData.t, { phase0Rad: chosenPhase0Rad, inclinationRad: moonIncRad });
        allFrames.push({
          t: stepData.t,
          phase: 'TLI Burn',
          stage: stepData.usingS2 ? 2 : 3,
          r: stepData.r.slice(),
          v: stepData.v.slice(),
          rMoon: mMoonNow,
          moonDistKm: norm3([stepData.r[0] - mMoonNow[0], stepData.r[1] - mMoonNow[1], stepData.r[2] - mMoonNow[2]]) / 1000,
          altKm: (norm3(stepData.r) - R_EARTH) / 1000,
          speedMps: norm3(stepData.v),
          mach: 0,
          qPa: 0,
          windMps: 0,
          alphaDeg: 0,
          massKg: stepData.massKg,
          gLoad: stepData.gLoad
        });
      });
      r = tliRes.r;
      v = tliRes.v;
      t = tliRes.t;
      mS2PropRem = tliRes.s2PropRem;
      mSmPropRem = tliRes.smPropRem;
      s2Dropped = tliRes.s2Dropped;
      const dvAppliedTli = tliRes.dvApplied;

      // Drop depleted Stage 2 prior to cislunar coast if SM takes over
      if (!s2Dropped && mS2PropRem <= 1e-2) {
        s2Dropped = true;
      }

      tliTelemetry = {
        startTimeS: tliStartT,
        endTimeS: t,
        burnDurationS: t - tliStartT,
        deltaVMs: dvAppliedTli,
        moonPhaseDeg: resolvedMoonPhaseDeg,
        postBurnApogeeKm: (osculatingElements(r, v).rApo - R_EARTH) / 1000
      };

      // Cislunar 3-Body RK4 Coast
      const cislunarMass = currentTotalMass();
      const coastFrames = [];
      const coastRes = propCislunar(r, v, t, 4.8 * 86400, dtCoastS, chosenPhase0Rad, enableMoonGravity, () => cislunarMass, coastFrames);
      for (const f of coastFrames) allFrames.push(f);
      r = coastRes.r;
      v = coastRes.v;
      t = coastRes.t;

      // Remaining dV after TLI (remaining S2 + SM)
      const dvS2Left = !s2Dropped && mS2PropRem > 0 ? veS2 * Math.log((mEmptyS2 + mS2PropRem) / mEmptyS2) : 0;
      const dvSmLeft = mSmPropRem > 0 ? veSM * Math.log((mDrySMOnly + mSmPropRem) / mDrySMOnly) : 0;
      const remainingDeltaVAfterTliMs = dvS2Left + dvSmLeft;

      // LOI 100-km circular lunar capture dV
      const rLlo = R_MOON + 100000;
      const vCircLlo = Math.sqrt(MU_MOON / rLlo);
      const vHypLlo = Math.sqrt(coastRes.vInfArrivalMps * coastRes.vInfArrivalMps + (2 * MU_MOON) / rLlo);
      const minDistKm = coastRes.minDistM / 1000;
      const periseleneAltKm = (coastRes.minDistM - R_MOON) / 1000;
      const loiDeltaVMs = vHypLlo - vCircLlo + (periseleneAltKm > 2000 ? Math.min(800, (periseleneAltKm - 2000) * 0.02) : 0);

      const lunarEncounterAchieved = coastRes.minDistM < R_SOI_MOON_M;
      const lunarOrbitCapturePossible =
        lunarEncounterAchieved && !coastRes.lunarImpact && periseleneAltKm > 5 && remainingDeltaVAfterTliMs >= loiDeltaVMs;

      const finalMoon = SpacecraftGncOrbital.moonPositionEci(t, { phase0Rad: chosenPhase0Rad, inclinationRad: moonIncRad });
      lunarSummary = {
        lunarEncounterAchieved,
        lunarOrbitCapturePossible,
        lunarImpact: coastRes.lunarImpact,
        lunarSoiRadiusKm: R_SOI_MOON_M / 1000,
        minMoonDistKm: minDistKm,
        periseleneAltKm,
        arrivalVInfMps: coastRes.vInfArrivalMps,
        loiDeltaVMs,
        remainingDeltaVAfterTliMs,
        finalMoonDistKm: norm3([r[0] - finalMoon[0], r[1] - finalMoon[1], r[2] - finalMoon[2]]) / 1000
      };
    }

    // Backfill rMoon and moonDistKm on ascent frames for uniform 3D rendering
    for (const f of allFrames) {
      if (!f.rMoon) {
        const mp = SpacecraftGncOrbital.moonPositionEci(f.t, {
          phase0Rad: (resolvedMoonPhaseDeg * Math.PI) / 180,
          inclinationRad: moonIncRad
        });
        f.rMoon = mp;
        f.moonDistKm = norm3([f.r[0] - mp[0], f.r[1] - mp[1], f.r[2] - mp[2]]) / 1000;
      }
    }

    // Downsample trajectory cleanly while preserving key phase transitions & closest lunar approach
    const maxOutFrames = 480;
    let trajectory = allFrames;
    if (allFrames.length > maxOutFrames) {
      trajectory = [];
      const stride = Math.ceil(allFrames.length / maxOutFrames);
      const nearStride = Math.max(4, Math.floor(stride * 2));
      for (let i = 0; i < allFrames.length; i++) {
        const isEdge = i === 0 || i === allFrames.length - 1;
        const isPhaseBoundary = i > 0 && allFrames[i].phase !== allFrames[i - 1].phase;
        const isNearMoon = allFrames[i].moonDistKm < 80000;
        if (isEdge || isPhaseBoundary || (isNearMoon && i % nearStride === 0) || i % stride === 0) {
          trajectory.push(allFrames[i]);
        }
      }
    }

    const reentryCheck = includeLunarReturnTpsCheck
      ? {
          materialKey: design.tpsAnalysis.materialKey,
          thicknessMm: design.tpsAnalysis.thicknessMm,
          bondlinePeakK: design.tpsAnalysis.bondlinePeakK,
          bondlineOK: design.tpsAnalysis.bondlineOK,
          recessionMm: design.tpsAnalysis.recessionMm,
          peakSurfaceTempK: design.tpsAnalysis.peakSurfaceTempK
        }
      : null;

    const simResult = {
      validationLevel: 'experimental',
      inputs: {
        launchLatDeg,
        launchLonDeg,
        launchAzimuthDeg,
        windSpeedMps,
        windDirectionDeg,
        jetStreamSpeedMps,
        enableEarthRotation,
        enableMoonGravity,
        moonInclinationDeg,
        moonPhaseDeg: resolvedMoonPhaseDeg,
        targetOrbitKm
      },
      earthRotation: {
        enabled: enableEarthRotation,
        omegaRadS: OMEGA_EARTH,
        vRotGainMps,
        centrifugalPadMps2
      },
      meco: mecoTelemetry,
      seco: secoTelemetry,
      orbitAchieved,
      tli: tliTelemetry,
      mission: {
        orbitAchieved,
        lunarEncounterAchieved: lunarSummary.lunarEncounterAchieved,
        lunarOrbitCapturePossible: lunarSummary.lunarOrbitCapturePossible,
        lunarImpact: lunarSummary.lunarImpact,
        minMoonDistKm: lunarSummary.minMoonDistKm,
        periseleneAltKm: lunarSummary.periseleneAltKm,
        arrivalVInfMps: lunarSummary.arrivalVInfMps,
        loiDeltaVMs: lunarSummary.loiDeltaVMs,
        remainingDeltaVAfterTliMs: lunarSummary.remainingDeltaVAfterTliMs,
        deltaVDeficitMs,
        finalMoonDistKm: lunarSummary.finalMoonDistKm,
        finalPositionM: r.slice(),
        finalVelocityMps: v.slice(),
        missionDurationS: t
      },
      loads: {
        maxQPa,
        maxQTimeS,
        maxQAltKm,
        maxQMach,
        alphaAtMaxQDeg,
        maxAlphaDeg,
        maxQAlphaPaDeg,
        maxGLoad,
        maxBendingMomentNm: maxQLoads.bendingMomentNm,
        maxQBucklingMarginS1: maxQLoads.s1.marginOfSafety,
        maxQBucklingMarginS2: maxQLoads.s2.marginOfSafety,
        maxQBucklingMargin: maxQLoads.governingMarginOfSafety
      },
      reentryCheck,
      design,
      trajectory,
      assumptions: [
        '3D ECI Cowell RK4 propagation with J2..J6 Earth zonal harmonics and elliptical Keplerian Moon ephemeris',
        'Co-rotating US76 + thermosphere atmosphere with tropospheric power-law and 11.5 km Gaussian jet-stream wind shear',
        'Aerodynamic Max-Q wind-shear bending moment evaluated on tank walls via NASA SP-8007 knockdown formulation'
      ]
    };

    simResult.suggestions = this.suggestDesignImprovements(design, simResult);
    return simResult;
  }

  /**
   * Physics-derived diagnostic recommendations and actionable parameter patches.
   */
  suggestDesignImprovements(design, sim = null) {
    const suggestions = [];
    const inp = design.inputs;
    const mb = design.massBreakdown;

    // 1. Liftoff T/W check
    if (mb.liftoffTwr < 1.2) {
      const targetThrustN = Math.ceil((1.35 * mb.totalLiftoffMassKg * G0) / 1e5) * 1e5;
      suggestions.push({
        severity: mb.liftoffTwr < 1.05 ? 'critical' : 'warning',
        subsystem: 'Stage 1 Propulsion',
        title: 'Low Liftoff Thrust-to-Weight Ratio',
        finding: `Liftoff T/W is ${mb.liftoffTwr.toFixed(2)} (< 1.20), causing excessive gravity losses during vertical ascent.`,
        recommendation: `Increase Stage 1 thrust to ${(targetThrustN / 1e6).toFixed(2)} MN or reduce stage propellant load.`,
        parameterPatch: { stage1ThrustN: targetThrustN }
      });
    }

    // 2. SP-8007 tank buckling (nominal or simulated Max-Q + wind shear)
    const simMargin = sim && sim.loads ? sim.loads.maxQBucklingMargin : design.structures.s1Buckling.marginOfSafety;
    if (simMargin < 0.25) {
      const nextWall = Math.ceil((inp.tankWallThicknessMm + (simMargin < 0 ? 2.0 : 1.0)) * 2) / 2;
      suggestions.push({
        severity: simMargin < 0 ? 'critical' : 'warning',
        subsystem: 'Cryogenic Tank Structures',
        title: simMargin < 0 ? 'Negative SP-8007 Buckling Margin at Max-Q' : 'Tight SP-8007 Buckling Margin',
        finding: `Governing NASA SP-8007 margin of safety is ${(simMargin * 100).toFixed(1)}%${sim ? ` at Max-Q (${(sim.loads.maxQPa / 1000).toFixed(1)} kPa, AoA ${sim.loads.alphaAtMaxQDeg.toFixed(2)} deg)` : ''}.`,
        recommendation: `Increase tank skin thickness from ${inp.tankWallThicknessMm.toFixed(1)} mm to ${nextWall.toFixed(1)} mm.`,
        parameterPatch: { tankWallThicknessMm: nextWall }
      });
    }

    // 3. Max-Q * alpha aerodynamic wind load
    if (sim && sim.loads && sim.loads.maxQAlphaPaDeg > 160000) {
      suggestions.push({
        severity: 'warning',
        subsystem: 'Aerodynamic Loads & GNC',
        title: 'Elevated Max-Q Wind-Shear Product (q*alpha)',
        finding: `Peak q*alpha reached ${(sim.loads.maxQAlphaPaDeg / 1000).toFixed(1)} kPa*deg with max wind ${sim.inputs.windSpeedMps} m/s / jet ${sim.inputs.jetStreamSpeedMps} m/s.`,
        recommendation: 'Increase tank structural thickness or apply Max-Q throttle bucket / delay launch for lower jet-stream shear.',
        parameterPatch: { tankWallThicknessMm: Math.ceil((inp.tankWallThicknessMm + 1.0) * 2) / 2 }
      });
    }

    // 4. TPS Thermal Protection
    if (!design.tpsAnalysis.bondlineOK || design.tpsAnalysis.safetyMarginMm < 5.0) {
      const burnThrough = design.tpsAnalysis.safetyMarginMm < 5.0;
      suggestions.push({
        severity: 'critical',
        subsystem: 'Thermal Protection System',
        title: burnThrough ? 'TPS Ablation Margin Insufficient (Burn-Through Risk)' : 'TPS Bondline Temperature Exceeds 523.15 K Limit',
        finding: `Lunar-return entry produces ${design.tpsAnalysis.recessionMm.toFixed(1)} mm recession on ${inp.tpsThicknessMm} mm ${design.tpsAnalysis.materialName} (bondline ${design.tpsAnalysis.bondlinePeakK.toFixed(1)} K).`,
        recommendation: 'Switch heat shield to PICA-X and increase TPS thickness above recession + 25 mm margin.',
        parameterPatch: { tpsMaterial: 'pica_x', tpsThicknessMm: Math.max(60, Math.ceil(design.tpsAnalysis.recessionMm + 25)) }
      });
    }

    // 5. Regenerative Liner Thermal Check
    if (design.engines.s1.cooling.hotWallMaxK > 950 || !design.engines.s1.cooling.jacketSafe) {
      const reducedPc = Math.max(140, Math.round(inp.chamberPressureBar * 0.85));
      suggestions.push({
        severity: 'warning',
        subsystem: 'Thrust Chamber Cooling',
        title: 'High GRCop-84 Chamber Liner Wall Temperature',
        finding: `Peak S1 hot-wall temperature reached ${design.engines.s1.cooling.hotWallMaxK.toFixed(0)} K (material service cap 1050 K).`,
        recommendation: `Reduce S1 chamber pressure toward ${reducedPc} bar or switch coolant/propellant to lower heat flux.`,
        parameterPatch: { chamberPressureBar: reducedPc }
      });
    }

    // 6. ECLSS Sustainability
    if (!design.eclss.verdictSustainable) {
      suggestions.push({
        severity: 'warning',
        subsystem: 'ECLSS Life Support',
        title: 'ECLSS Consumables Makeup Exceeds Resupply Threshold',
        finding: `Consumables loop reported non-sustainable water/O2 makeup for ${inp.crewCount} crew over ${inp.missionDurationDays} days.`,
        recommendation: 'Reduce crew size or shorten unresupplied mission duration.',
        parameterPatch: { missionDurationDays: Math.max(7, inp.missionDurationDays - 4) }
      });
    }

    // 7. Orbit & Lunar Mission Delta-V Sufficiency
    if (sim && !sim.orbitAchieved) {
      const patch = inp.stage2Propellant === 'kerolox'
        ? { stage2Propellant: 'hydrolox' }
        : { stage2PropellantMassKg: Math.round(inp.stage2PropellantMassKg * 1.25) };
      suggestions.push({
        severity: 'critical',
        subsystem: 'Ascent & Staging',
        title: 'Parking Orbit Insertion Incomplete',
        finding: `Vehicle reached ${sim.seco.perigeeKm.toFixed(1)} x ${sim.seco.apogeeKm.toFixed(1)} km with ${sim.mission.deltaVDeficitMs.toFixed(0)} m/s orbital deficit.`,
        recommendation: inp.stage2Propellant === 'kerolox'
          ? 'Switch Stage 2 to high-Isp Hydrolox (LH2/LOX) or launch Eastward (90 deg) for rotational boost.'
          : 'Increase Stage 2 propellant load or reduce payload mass.',
        parameterPatch: patch
      });
    } else if (sim && sim.orbitAchieved && (!sim.mission.lunarEncounterAchieved || !sim.mission.lunarOrbitCapturePossible)) {
      const patch = inp.stage2Propellant !== 'hydrolox'
        ? { stage2Propellant: 'hydrolox' }
        : { stage2PropellantMassKg: Math.round(inp.stage2PropellantMassKg * 1.15), smPropellantMassKg: Math.round(inp.smPropellantMassKg * 1.2) };
      suggestions.push({
        severity: 'warning',
        subsystem: 'Cislunar Transfer & LOI',
        title: sim.mission.lunarEncounterAchieved ? 'Insufficient Post-TLI Delta-V for 100 km LOI Capture' : 'Lunar SOI Encounter Not Reached',
        finding: sim.mission.lunarEncounterAchieved
          ? `LOI requires ${sim.mission.loiDeltaVMs.toFixed(0)} m/s but only ${sim.mission.remainingDeltaVAfterTliMs.toFixed(0)} m/s remains.`
          : `Closest lunar approach was ${sim.mission.minMoonDistKm.toFixed(0)} km (SOI 66,183 km); delta-V deficit ${sim.mission.deltaVDeficitMs.toFixed(0)} m/s.`,
        recommendation: 'Upgrade Stage 2 to Hydrolox or increase upper-stage / Service Module propellant mass.',
        parameterPatch: patch
      });
    }

    // 8. Optimization recommendation when nominal margins are healthy
    if (suggestions.length === 0) {
      suggestions.push({
        severity: 'optimization',
        subsystem: 'Mass & Trajectory Optimization',
        title: 'Nominal Margins Achieved — Payload/Nozzle Optimization Available',
        finding: `Vehicle achieves lunar mission targets with ${(simMargin * 100).toFixed(1)}% tank buckling margin and ${design.tpsAnalysis.safetyMarginMm.toFixed(1)} mm TPS margin.`,
        recommendation: 'Consider IM7/8552 CFRP composite airframe lightweighting or higher Stage 2 expansion ratio to expand payload capacity.',
        parameterPatch: { expansionRatioS2: Math.min(120, inp.expansionRatioS2 + 10) }
      });
    }

    return suggestions;
  }
}

module.exports = {
  SpaceshipMissionEngine,
  SPACECRAFT_MATERIALS,
  PROPELLANT_CATALOG,
  LAUNCH_SITES,
  VEHICLE_PRESETS
};
