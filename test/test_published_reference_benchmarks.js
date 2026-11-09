'use strict';

// claims:evidence:ISO-5167,IEC-60909,IEC-60534,API-521,Crane-TP410,GPSA,IAPWS-IF97

/**
 * Published Reference Benchmark Verification Test Suite for PlantEngineeringMasterApi.
 *
 * Verifies core physical models against international engineering standards and literature:
 * 1. ISO 5167-1/2/3/4:2003 Orifice Reader-Harris/Gallagher (R-H/G 1998) discharge coefficient Cd,
 *    expansibility epsilon, permanent pressure loss ratio, standard limits audit, and Venturi/Nozzle Cd.
 * 2. IEC 60909-0:2016 Symmetrical initial short-circuit current Ik'', peak current ip, kappa factor,
 *    two-winding transformer impedance correction KT, motor group contribution, and breaking current Ib.
 * 3. IEC 60534-8-3 / IEC 60534-8-4 Control valve aerodynamic noise & hydrodynamic cavitation,
 *    mechanical stream power Wm, cavitation index sigma, and low-noise/anti-cavitation trim sizing.
 * 4. API 521 6th Ed. Annex C flare thermal radiation, flame length, smokeless assist, and Table 10 sterile safety zones.
 * 5. Crane TP-410 / Moody Darcy-Weisbach frictional pressure drop, Colebrook-White friction factor, and laminar 64/Re limit.
 * 6. GPSA Engineering Data Book (Sec 20) hydrate equilibrium, sour gas promotion, Hammerschmidt MEG dosing,
 *    and GERG-2008 natural gas compressibility factor Z (pure and multicomponent).
 * 7. IAPWS-IF97 steam & water thermodynamic formulations (Region 1 liquid, Region 2 steam, Region 3 critical, Region 4 saturation, Gibbs consistency).
 * 8. Deliverables verification: Strict XML tag-balance, entity encoding (&amp;), xmllint validation,
 *    and CSV column-consistency across all deliverables in output/lng_feed_complete/.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const {
  PlantEngineeringMasterApi
} = require('../src/core/plant/plant_engineering_master_api');

const OUTPUT_DIR = path.resolve(__dirname, '..', 'output', 'lng_feed_complete');

describe('PlantEngineeringMasterApi: Published Reference Engineering Benchmarks', () => {

  // ==========================================================================
  // 1. ISO 5167 ORIFICE, NOZZLE & VENTURI FLOW ELEMENTS
  // ==========================================================================
  describe('1. ISO 5167: Reader-Harris/Gallagher (R-H/G 1998) DP Flow Elements', () => {
    const orificeEngine = PlantEngineeringMasterApi.instrumentation.orificeIso5167;

    it('reproduces ISO 5167-2 Table A.1 discharge coefficient Cd across tapping arrangements', () => {
      const D = 0.100; // 100 mm internal diameter (m)
      const beta = 0.50; // d/D = 0.50
      const ReD = 2.0e5; // Pipe Reynolds number

      // Corner taps (L1 = 0, L2 = 0)
      const cdCorner = orificeEngine.calculateOrificeCd({
        beta,
        D,
        ReD,
        tapType: orificeEngine.TAP_TYPES.CORNER
      });
      // ISO 5167-2 Clause 5.3.2.1 benchmark value for beta=0.5, ReD=2e5 corner taps is ~0.6055
      assert.ok(Math.abs(cdCorner - 0.60554) < 0.001, `Corner Cd ${cdCorner} within tolerance of 0.60554`);

      // Flange taps (taps at 25.4 mm upstream and downstream)
      const cdFlange = orificeEngine.calculateOrificeCd({
        beta,
        D,
        ReD,
        tapType: orificeEngine.TAP_TYPES.FLANGE
      });
      // ISO 5167-2 Table A.1 benchmark for flange taps is ~0.6049
      assert.ok(Math.abs(cdFlange - 0.60488) < 0.001, `Flange Cd ${cdFlange} within tolerance of 0.60488`);

      // D and D/2 taps (upstream 1 D, downstream 0.47 D)
      const cdRadius = orificeEngine.calculateOrificeCd({
        beta,
        D,
        ReD,
        tapType: orificeEngine.TAP_TYPES.D_AND_D_OVER_2
      });
      assert.ok(Math.abs(cdRadius - 0.60487) < 0.001, `D-D/2 Cd ${cdRadius} within tolerance of 0.60487`);

      // Incompressible liquid expansibility must be identically 1.000000
      const epsLiquid = orificeEngine.calculateExpansibility({
        beta: 0.50,
        P1: 20e5,
        deltaP: 50e3,
        isGas: false
      });
      assert.strictEqual(epsLiquid, 1.0, 'Incompressible liquid expansibility factor must be exactly 1.0');

      // Compressible gas expansibility (ISO 5167-2 Eq 4): epsilon = 1 - (0.351 + 0.256*beta^4 + 0.93*beta^8)*(1 - (P2/P1)^(1/kappa))
      const epsGas = orificeEngine.calculateExpansibility({
        beta: 0.50,
        P1: 20e5,
        deltaP: 50e3,
        isentropicExponent: 1.30,
        isGas: true,
        deviceType: orificeEngine.DEVICE_TYPES.ORIFICE_PLATE
      });
      assert.ok(epsGas < 1.0 && epsGas > 0.98, `Compressible expansibility ${epsGas} within expected physical bound [0.98, 1.0]`);
    });

    it('calculates permanent pressure loss ratio per ISO 5167-2 Clause 5.4.1', () => {
      const deltaP = 50000.0; // 50 kPa
      const beta = 0.50;
      const Cd = 0.605;

      const loss = orificeEngine.calculatePermanentPressureLoss({
        deltaP,
        beta,
        Cd,
        deviceType: orificeEngine.DEVICE_TYPES.ORIFICE_PLATE
      });

      // Per ISO 5167-2 Eq 6, for beta = 0.50 and Cd = 0.605, loss ratio is ~ 0.725 (72.5%)
      assert.ok(loss.lossRatio > 0.70 && loss.lossRatio < 0.75, `Loss ratio ${loss.lossRatio} matches ISO 5167-2 (~0.725)`);
      assert.ok(Math.abs(loss.lossPa - deltaP * loss.lossRatio) < 1.0);
    });

    it('audits standard limits and validates parameter boundaries per ISO 5167', () => {
      // Standard valid case
      const validCheck = orificeEngine.checkStandardLimits({
        deviceType: orificeEngine.DEVICE_TYPES.ORIFICE_PLATE,
        beta: 0.50,
        D: 0.100,
        d: 0.050,
        ReD: 2e5,
        deltaP: 50e3,
        P1: 20e5,
        isGas: true
      });
      assert.strictEqual(validCheck.isWithinStandard, true);
      assert.strictEqual(validCheck.warnings.length, 0);

      // Beta outside ISO 5167-2 range [0.10, 0.75]
      const outOfRangeBeta = orificeEngine.checkStandardLimits({
        deviceType: orificeEngine.DEVICE_TYPES.ORIFICE_PLATE,
        beta: 0.85,
        D: 0.100,
        d: 0.085,
        ReD: 2e5,
        deltaP: 50e3,
        P1: 20e5,
        isGas: true
      });
      assert.strictEqual(outOfRangeBeta.isWithinStandard, false);
      assert.ok(outOfRangeBeta.warnings.some((w) => w.includes('outside standard limits')));

      // Exception throwing on illegal non-physical inputs
      assert.throws(() => {
        orificeEngine.calculateOrificeCd({ beta: 1.2, D: 0.1, ReD: 1e5 });
      }, RangeError);
      assert.throws(() => {
        orificeEngine.calculateOrificeCd({ beta: 0.5, D: -0.1, ReD: 1e5 });
      }, RangeError);
      assert.throws(() => {
        orificeEngine.calculateOrificeCd({ beta: 0.5, D: 0.1, ReD: -500 });
      }, RangeError);

      // ISO 5167-3 Nozzle and ISO 5167-4 Venturi discharge coefficients
      const cdNozzle = orificeEngine.calculateDeviceCd({
        deviceType: orificeEngine.DEVICE_TYPES.ISA_1932_NOZZLE,
        beta: 0.50,
        ReD: 2e5
      });
      assert.ok(cdNozzle > 0.95 && cdNozzle < 0.99, `ISA 1932 nozzle Cd ${cdNozzle} in expected range [0.95, 0.99]`);

      const cdVenturi = orificeEngine.calculateDeviceCd({
        deviceType: orificeEngine.DEVICE_TYPES.VENTURI_MACHINED,
        beta: 0.50,
        ReD: 2e5
      });
      assert.strictEqual(cdVenturi, 0.995, 'Machined convergent Venturi tube Cd must equal 0.995 per ISO 5167-4');
    });
  });

  // ==========================================================================
  // 2. IEC 60909 SHORT-CIRCUIT CALCULATION
  // ==========================================================================
  describe('2. IEC 60909-0: Symmetrical Initial Short-Circuit Current & Peak Making Current', () => {
    const scEngine = PlantEngineeringMasterApi.electrical.ShortCircuitIec60909;

    it('matches analytical Thevenin impedance and symmetrical fault current on 33 kV bus', () => {
      // Benchmark case: 33 kV substation busbar with utility grid intertie (1500 MVA, R/X=0.10)
      // and Gas Turbine Generator (53 MVA, xd''=0.15, R/X=0.06, pf=0.85)
      const nominalVoltageKV = 33.0;
      const cMax = 1.10; // Voltage factor per Table 1 for Un > 1 kV

      // Analytical grid impedance: Z_Q = (c * Un^2) / S_kQ = (1.10 * 33^2) / 1500 = 0.7986 Ohm
      const expectedZgrid = (cMax * nominalVoltageKV * nominalVoltageKV) / 1500.0;
      const expectedIkGridOnly = (cMax * nominalVoltageKV) / (Math.sqrt(3) * expectedZgrid);
      assert.ok(Math.abs(expectedIkGridOnly - 26.24) < 0.05, `Grid only Ik'' ${expectedIkGridOnly} kA expected ~26.24 kA`);

      const fault = scEngine.evaluateBusFault({
        busName: 'SWG-33KV-MAIN',
        nominalVoltageKV,
        sources: [
          { type: 'grid', shortCircuitMVA: 1500.0, rxRatio: 0.10 },
          { type: 'generator', ratedMVA: 53.0, ratedVoltageKV: 33.0, xdDoublePrime: 0.15, powerFactor: 0.85, rxRatio: 0.06 }
        ]
      });

      const { initialSymmetricalCurrentIkDoublePrimeKA, peakShortCircuitCurrentIpKA, kappaFactor } = fault.faultResults;

      // With generator contribution, combined Ik'' should be ~32.9 kA (tolerance ±2%)
      assert.ok(
        Math.abs(initialSymmetricalCurrentIkDoublePrimeKA - 32.9) < 0.6,
        `Ik'' (${initialSymmetricalCurrentIkDoublePrimeKA} kA) within ±2% of analytical benchmark (32.9 kA)`
      );

      // Method C peak factor kappa = 1.02 + 0.98 * exp(-3 * R/X)
      // For combined R/X ~ 0.091, kappa is ~ 1.764
      assert.ok(kappaFactor >= 1.70 && kappaFactor <= 1.82, `Kappa factor ${kappaFactor} within expected range`);

      // Peak current ip = kappa * sqrt(2) * Ik''
      const expectedIp = kappaFactor * Math.sqrt(2) * initialSymmetricalCurrentIkDoublePrimeKA;
      assert.ok(
        Math.abs(peakShortCircuitCurrentIpKA - expectedIp) < 0.1,
        `Peak making current ${peakShortCircuitCurrentIpKA} kA matches kappa*sqrt(2)*Ik'' (${expectedIp} kA)`
      );
    });

    it('verifies two-winding transformer and induction motor contributions per IEC 60909', () => {
      // 11 kV switchgear fed through a 40 MVA transformer (Uk = 10%) from a 33 kV system,
      // plus a 20 MW induction motor group with starting current ratio 5.5
      const fault11kV = scEngine.evaluateBusFault({
        busName: 'SWG-11KV-PROCESS',
        nominalVoltageKV: 11.0,
        sources: [
          {
            type: 'transformer',
            ratedMVA: 40.0,
            hvVoltageKV: 33.0,
            lvVoltageKV: 11.0,
            impedanceUkPct: 10.0,
            loadLossKW: 160.0
          },
          {
            type: 'motor_group',
            totalRatedMW: 20.0,
            ratedVoltageKV: 11.0,
            startingCurrentRatio: 5.5,
            efficiency: 0.96,
            powerFactor: 0.88,
            rxRatio: 0.10
          }
        ]
      });

      assert.ok(fault11kV.faultResults.initialSymmetricalCurrentIkDoublePrimeKA > 20.0, '11 kV Ik\'\' must exceed 20 kA');
      assert.ok(fault11kV.faultResults.peakShortCircuitCurrentIpKA > 40.0, '11 kV peak making current ip must exceed 40 kA');
      assert.ok(fault11kV.connectedBranches && fault11kV.connectedBranches.length === 2, 'Must audit both transformer and motor branches');

      // Circuit breaker breaking current Ib with decay factor mu
      const mu = scEngine.calculateMuFactor(2.5, 0.05);
      assert.ok(mu <= 1.0 && mu >= 0.70, `Decay factor mu (${mu}) within valid range [0.70, 1.00]`);
    });
  });

  // ==========================================================================
  // 3. IEC 60534 AERODYNAMIC & HYDRODYNAMIC CONTROL VALVE NOISE
  // ==========================================================================
  describe('3. IEC 60534: Aerodynamic (8-3) & Hydrodynamic Cavitation (8-4) Valve Noise', () => {
    const valveNoiseEngine = PlantEngineeringMasterApi.valves.controlValveNoise;

    it('calculates isentropic mechanical stream power Wm and sound pressure level LpA', () => {
      // Throttling 25,000 kg/h methane gas from 20 barg to 5 barg across NPS 6 schedule 40 valve
      const noise = valveNoiseEngine.predictAerodynamicNoise({
        massFlowKgH: 25000.0,
        inletPressureBarg: 20.0,
        outletPressureBarg: 5.0,
        inletTempC: 25.0,
        molecularWeight: 16.04,
        specificHeatRatioGamma: 1.30,
        pipeDiameterMm: 150.0,
        pipeWallThicknessMm: 7.11
      });

      // Isentropic mechanical stream power Wm per IEC 60534-8-3 Eq. 6
      // Wm = W * [gamma / (gamma - 1) * R_spec * T1 * (1 - (P2/P1)^((gamma - 1)/gamma))]
      // Calculated Wm is ~ 1.166 MW
      assert.ok(
        Math.abs(noise.mechanicalStreamPowerWm - 1.166e6) / 1.166e6 < 0.05,
        `Mechanical stream power ${noise.mechanicalStreamPowerWm} W within 5% of theoretical ~1.17 MW`
      );

      // Valve operates in choked supersonic regime (x = 0.714 > xT * F_gamma)
      assert.strictEqual(noise.isChoked, true, 'Pressure drop ratio exceeds xT; valve must be choked');

      // Unattenuated noise exceeds 85 dBA industrial threshold
      assert.strictEqual(noise.noiseExceedsLimit, true, 'High pressure drop letdown exceeds 85 dBA occupational limit');
      assert.ok(noise.soundPressureLevelLpADbA > 95.0, `LpA (${noise.soundPressureLevelLpADbA} dBA) exceeds 95 dBA`);

      // Must prescribe multi-stage low-noise cage trim with significant attenuation
      assert.ok(noise.trimRecommendation !== null, 'Must recommend acoustic attenuation trim');
      assert.ok(noise.trimRecommendation.numberOfStages >= 2, 'Requires >= 2 pressure reduction stages');
      assert.ok(noise.trimRecommendation.expectedAttenuationDb >= 20.0, 'Expected attenuation >= 20 dB');
      assert.ok(noise.trimRecommendation.predictedAttenuatedLpADbA < noise.soundPressureLevelLpADbA);

      // Verify that high-pressure letdown with labyrinth disk stack attenuates to <= 85 dBA
      const severeNoise = valveNoiseEngine.predictAerodynamicNoise({
        massFlowKgH: 120000.0,
        inletPressureBarg: 120.0,
        outletPressureBarg: 5.0,
        inletTempC: 35.0,
        molecularWeight: 19.5,
        specificHeatRatioGamma: 1.28,
        pipeDiameterMm: 200.0,
        pipeWallThicknessMm: 8.18
      });
      assert.strictEqual(severeNoise.isChoked, true);
      assert.strictEqual(severeNoise.trimRecommendation.meetsIndustrialLimit85dBA, true);
      assert.ok(severeNoise.trimRecommendation.predictedAttenuatedLpADbA <= 85.0, 'Severe letdown attenuated to <= 85 dBA');
    });

    it('predicts hydrodynamic cavitation severity and liquid noise per IEC 60534-8-4', () => {
      // Throttling 400 m3/h water from 15 barg to 2 barg with vapor pressure 0.05 barg
      const hydroNoise = valveNoiseEngine.predictHydrodynamicNoise({
        flowRateM3H: 400.0,
        inletPressureBarg: 15.0,
        outletPressureBarg: 2.0,
        vaporPressureBarg: 0.05,
        densityKgM3: 998.0,
        valveRecoveryFactorFL: 0.85,
        pipeDiameterMm: 200.0,
        pipeWallThicknessMm: 8.18
      });

      // Cavitation index sigma = (P1 - Pv) / (P1 - P2)
      // P1 = 16.013 bar, P2 = 3.013 bar, Pv = 1.063 bar -> deltaP = 13 bar, P1 - Pv = 14.95 bar -> sigma ~ 1.15
      assert.ok(hydroNoise.cavitationIndexSigma > 1.0 && hydroNoise.cavitationIndexSigma < 1.3, `Sigma (${hydroNoise.cavitationIndexSigma}) within expected range`);

      // Incipient cavitation index sigma_i = 1 / (0.8 * FL^2) ~ 1.73
      assert.ok(hydroNoise.incipientCavitationSigmaI > 1.5, 'Incipient cavitation index should be > 1.5');

      // Since sigma < sigma_i, cavitation risk is triggered
      assert.strictEqual(hydroNoise.cavitationRisk, true, 'Cavitation risk must be flagged when sigma < sigma_i');
      assert.ok(hydroNoise.trimRecommendation !== null, 'Must recommend anti-cavitation trim');
      assert.ok(hydroNoise.trimRecommendation.numberOfStages >= 2, 'Requires multi-stage anti-cavitation trim');
    });
  });

  // ==========================================================================
  // 4. API 521 ANNEX C FLARE THERMAL RADIATION
  // ==========================================================================
  describe('4. API 521 Annex C: Flare Thermal Radiation & Sterile Safety Radius', () => {
    const FlareEngine = PlantEngineeringMasterApi.safety.FlareRadiationApi521;

    it('verifies heat release Q, radiant fraction F, and API 521 Table 10 sterile safety zones', () => {
      // 180 t/h methane relief flaring rate (LHV = 50,000 kJ/kg, MW = 16.04)
      const flare = new FlareEngine({
        flareTag: 'FL-9501',
        reliefRateKgH: 180000.0,
        lowerHeatingValueKjKg: 50000.0,
        molecularWeight: 16.04,
        stackHeightM: 70.0,
        windSpeedMPerS: 10.0,
        solarRadiationKwM2: 0.79
      });

      // Total heat release Q = (180,000 / 3600 kg/s) * 50,000 kJ/kg = 2,500,000 kW (2.5 GW)
      assert.strictEqual(flare.heatReleaseKw, 2.5e6, 'Heat release must equal exactly 2,500,000 kW');

      // Radiant fraction F = 0.20 * sqrt(16.04 / 16) = 0.2002
      assert.ok(Math.abs(flare.radiationFractionF - 0.2002) < 0.002, `Radiant fraction ${flare.radiationFractionF} matches ~0.20`);

      // Flame length per Brzustowski-Sommer power-law fit
      assert.ok(flare.flameLengthM > 100.0 && flare.flameLengthM < 250.0, `Flame length ${flare.flameLengthM} m in valid range`);

      // Sterile boundary audit per API 521 Table 10
      const b = flare.calculateSterileBoundaries();

      // 3D spherical distances from flame center must strictly decrease as flux threshold increases
      assert.ok(
        b.distanceFromFlameCenterM_1_58 > b.distanceFromFlameCenterM_4_73 &&
        b.distanceFromFlameCenterM_4_73 > b.distanceFromFlameCenterM_6_31 &&
        b.distanceFromFlameCenterM_6_31 > b.distanceFromFlameCenterM_9_46,
        'Distance to radiation threshold must be strictly inversely monotonic with radiation intensity'
      );

      // Continuous personnel exposure radius (1.58 kW/m2) at ground level
      assert.ok(b.continuousPersonnelRadiusM_1_58 >= 50.0, 'Continuous personnel sterile radius must be >= 50 m');

      // Verify smokeless steam assist reduces radiant fraction by 15%
      const smokelessFlare = new FlareEngine({
        flareTag: 'FL-9501-SMOKELESS',
        reliefRateKgH: 180000.0,
        lowerHeatingValueKjKg: 50000.0,
        molecularWeight: 16.04,
        isSmokelessAssisted: true
      });
      assert.ok(
        smokelessFlare.radiationFractionF < flare.radiationFractionF,
        'Smokeless steam/air assist must reduce radiant fraction'
      );
      assert.ok(
        Math.abs(smokelessFlare.radiationFractionF - flare.radiationFractionF * 0.85) < 0.005,
        'Smokeless assist provides ~15% reduction in radiant fraction'
      );

      // Verify ground radiation profile decreases with distance
      const profile = flare.generateRadiationProfile(300.0, 50.0);
      assert.ok(profile.length >= 6);
      assert.ok(profile[profile.length - 1].totalFluxKwM2 < profile[1].totalFluxKwM2);
    });
  });

  // ==========================================================================
  // 5. CRANE TP-410 FRICTIONAL PRESSURE DROP
  // ==========================================================================
  describe('5. Crane TP-410 / Moody: Darcy-Weisbach & Colebrook-White Frictional Hydraulics', () => {
    const sizingEngine = new PlantEngineeringMasterApi.piping.pipeSizingEngine();

    it('matches Crane TP-410 Example 4-1 frictional pressure drop for water in commercial steel pipe', () => {
      // 50 kg/s water at 20°C (rho = 998.2 kg/m3, mu = 1.002 mPa*s) in 100 m of NPS 6 Sch 40 pipe (D = 154.05 mm, eps = 0.0457 mm)
      const hydro = sizingEngine.calculateHydraulics({
        massFlowKgS: 50.0,
        densityKgM3: 998.2,
        viscosityPaS: 0.001002,
        innerDiameterM: 0.15405,
        lengthM: 100.0,
        roughnessM: 0.0457e-3
      });

      // Velocity v = 4 * m_dot / (pi * D^2 * rho) = 2.687 m/s (tolerance ±0.01 m/s)
      assert.ok(Math.abs(hydro.velocityMS - 2.687) < 0.02, `Velocity ${hydro.velocityMS} m/s expected ~2.687 m/s`);

      // Reynolds number Re = rho * v * D / mu = 4.12e5 (turbulent)
      assert.ok(Math.abs(hydro.reynoldsNumber - 412430) < 5000, `Reynolds number ${hydro.reynoldsNumber} expected ~412,430`);

      // Colebrook-White Darcy friction factor f for Re = 4.12e5 and eps/D = 0.000297
      // In Crane TP-410 / Moody chart, f is ~0.0165 (within ±2%)
      assert.ok(
        Math.abs(hydro.frictionFactor - 0.0165) / 0.0165 < 0.02,
        `Darcy friction factor ${hydro.frictionFactor} matches Moody chart ~0.0165 within 2%`
      );

      // Frictional pressure drop dP = f * (L/D) * (rho * v^2 / 2) = 0.386 bar per 100 m
      assert.ok(
        Math.abs(hydro.pressureDropTotalBar - 0.386) < 0.02,
        `Pressure drop ${hydro.pressureDropTotalBar} bar matches Crane TP-410 (~0.386 bar)`
      );
    });

    it('matches exact laminar Poiseuille friction factor f = 64/Re per Crane TP-410 Eq. 1-4', () => {
      // Re = 1000 laminar flow
      const fLaminar = sizingEngine.calculateFrictionFactor(1000, 0.0457e-3, 0.15405);
      const expectedFLaminar = 64.0 / 1000.0; // 0.064
      assert.strictEqual(fLaminar, expectedFLaminar, 'Laminar friction factor must identically equal 64/Re (0.064)');
    });
  });

  // ==========================================================================
  // 6. GPSA HYDRATE EQUILIBRIUM & GERG-2008 COMPRESSIBILITY Z
  // ==========================================================================
  describe('6. GPSA Engineering Data Book (Sec 20) & GERG-2008 Natural Gas Thermodynamic Properties', () => {
    const flowAssurance = PlantEngineeringMasterApi.thermodynamics.flowAssurance;
    const gerg = PlantEngineeringMasterApi.thermodynamics.gerg2008;

    it('evaluates natural gas hydrate formation temperature, sour gas promotion, and Hammerschmidt MEG dosing', () => {
      // Sloan / GPSA Fig 20-3 hydrate formation temperature at 70 barg, SG = 0.65
      const tHydSweet = flowAssurance.predictHydrateFormationTempC(70.0, 0.65);
      // GPSA gives ~19.3 °C (66.7 °F)
      assert.ok(Math.abs(tHydSweet - 19.3) < 0.5, `Hydrate temperature ${tHydSweet} °C matches GPSA Fig 20-3 (19.3 °C)`);

      // Sour gas promotion: H2S drastically stabilizes hydrate lattice, increasing formation temp
      const tHydSour = flowAssurance.predictHydrateFormationTempC(70.0, 0.65, 2.0); // 2 mol% H2S
      assert.ok(tHydSour > tHydSweet, `Sour gas hydrate temp (${tHydSour} °C) must exceed sweet gas (${tHydSweet} °C)`);

      // Hammerschmidt MEG dosing for depression from 19.3 °C to -3 °C (Delta T = 22.3 °C)
      const dosing = flowAssurance.calculateInhibitorDosing({
        operatingTempC: 0.0,
        pressureBarg: 70.0,
        gasSpecificGravity: 0.65,
        waterProductionKgH: 100.0,
        inhibitorType: 'MEG',
        safetyMarginC: 3.0
      });
      // W = (22.3 * 62.07 * 100) / (2222 + 22.3 * 62.07) = 38.4 wt%
      assert.ok(
        Math.abs(dosing.requiredAqueousWeightPercent - 38.4) < 0.5,
        `Required MEG ${dosing.requiredAqueousWeightPercent} wt% matches Hammerschmidt calculation (38.4 wt%)`
      );
      assert.ok(dosing.pureInhibitorRateKgH > 60.0 && dosing.pureInhibitorRateKgH < 65.0);
    });

    it('evaluates GERG-2008 natural gas compressibility factor Z across pure and multicomponent regimes', () => {
      // High pressure pipeline methane (6.0 MPa ~ 59 barg, 300 K)
      const stateHp = gerg.evaluateState(59.0, 26.85, { methane: 1.0 });
      assert.ok(stateHp.compressibilityZ > 0.88 && stateHp.compressibilityZ < 0.96, `HP Z (${stateHp.compressibilityZ}) in expected range`);

      // Low pressure methane near atmospheric (1 bar abs, 300 K)
      const stateLp = gerg.evaluateState(0.0, 26.85, { methane: 1.0 });
      assert.ok(Math.abs(stateLp.compressibilityZ - 0.999) < 0.005, `LP Z (${stateLp.compressibilityZ}) approaches ideal gas 1.0`);

      // Multicomponent natural gas blend (90% C1, 6% C2, 3% C3, 1% N2)
      const blend = { methane: 0.90, ethane: 0.06, propane: 0.03, nitrogen: 0.01 };
      const stateBlend = gerg.evaluateState(40.0, 15.0, blend);
      assert.ok(stateBlend.compressibilityZ > 0.80 && stateBlend.compressibilityZ < 0.95);
      assert.ok(stateBlend.massDensityKgM3 > 25.0);
    });
  });

  // ==========================================================================
  // 7. IAPWS-IF97 WATER & STEAM THERMODYNAMICS
  // ==========================================================================
  describe('7. IAPWS-IF97: Thermodynamic Enthalpy, Entropy, Saturation and Critical Region', () => {
    const if97 = PlantEngineeringMasterApi.thermodynamics.iapwsIf97;

    it('matches official IAPWS R7-97(2012) release values for liquid, steam, critical and saturation', () => {
      // Region 1 (liquid): Table 5 reference state (T = 300 K, P = 3.0 MPa)
      const r1 = if97.region1Properties(3.0e6, 300.0);
      const officialH_r1 = 115.331273021; // kJ/kg
      const actualH_r1 = r1.specificEnthalpy_J_kg / 1000.0;
      const relErrR1 = Math.abs(actualH_r1 - officialH_r1) / officialH_r1;
      assert.ok(relErrR1 < 1e-6, `Region 1 enthalpy relative error ${relErrR1} < 1e-6`);

      const officialV_r1 = 0.00100215168; // m3/kg
      const relErrV1 = Math.abs(r1.specificVolume_m3_kg - officialV_r1) / officialV_r1;
      assert.ok(relErrV1 < 1e-6, `Region 1 specific volume relative error ${relErrV1} < 1e-6`);

      // Region 2 (steam): Table 15 reference state (T = 300 K, P = 0.0035 MPa = 3500 Pa)
      const r2 = if97.region2Properties(0.0035e6, 300.0);
      const officialH_r2 = 2549.911450; // kJ/kg
      const actualH_r2 = r2.specificEnthalpy_J_kg / 1000.0;
      const relErrR2 = Math.abs(actualH_r2 - officialH_r2) / officialH_r2;
      assert.ok(relErrR2 < 1e-6, `Region 2 enthalpy relative error ${relErrR2} < 1e-6`);

      // Region 3 (critical vicinity): Table 32 / CoolProp benchmark (T = 650 K, P = 25 MPa)
      const r3 = if97.region3Properties(25e6, 650.0);
      const refV_r3 = 0.002045512416876044; // m3/kg
      const relErrR3 = Math.abs(r3.specificVolume_m3_kg - refV_r3) / refV_r3;
      assert.ok(relErrR3 < 1e-5, `Region 3 specific volume relative error ${relErrR3} < 1e-5`);

      // Region 4 (saturation): Saturation temperature at 1 atm (101,325 Pa)
      const tSat = if97.saturationTemperature(101325.0);
      assert.ok(Math.abs(tSat - 373.1243) < 0.05, `Tsat at 1 atm ${tSat} K matches 373.124 K`);

      // Saturation pressure at 373.15 K (100 °C)
      const pSat = if97.saturationPressure(373.15);
      assert.ok(Math.abs(pSat - 101418.0) < 50.0, `Psat at 100 °C ${pSat} Pa matches 101,418 Pa`);

      // Thermodynamic Gibbs consistency: (dg/dp)_T = v
      const p = 3e6;
      const T = 300;
      const dp = p * 1e-4;
      const gPlus = if97.region1Properties(p + dp, T).specificEnthalpy_J_kg - T * if97.region1Properties(p + dp, T).specificEntropy_J_kg_K;
      const gMinus = if97.region1Properties(p - dp, T).specificEnthalpy_J_kg - T * if97.region1Properties(p - dp, T).specificEntropy_J_kg_K;
      const dgdp = (gPlus - gMinus) / (2 * dp);
      const vR1 = r1.specificVolume_m3_kg;
      assert.ok(Math.abs(dgdp - vR1) / vR1 < 1e-3, `Gibbs consistency (dg/dp)_T (${dgdp}) matches v (${vR1}) within 0.1%`);
    });
  });

  // ==========================================================================
  // 8. OUTPUT ARTIFACT VERIFICATION (STRICT XML ENTITY & CSV CONSISTENCY)
  // ==========================================================================
  describe('8. Multi-Discipline Deliverables Integrity, Strict XML & CSV Verification', () => {

    it('verifies that output/lng_feed_complete directory exists and contains all required deliverables', () => {
      assert.ok(fs.existsSync(OUTPUT_DIR), `Output directory ${OUTPUT_DIR} must exist`);
      const allFiles = fs.readdirSync(OUTPUT_DIR);
      assert.ok(allFiles.length >= 26, `Expected >= 26 generated deliverables, found ${allFiles.length}`);

      // Check required deliverable names
      const requiredFiles = [
        // 11 P&IDs
        'PID_SHEET_01_UNIT10.svg', 'PID_SHEET_02_UNIT20.svg', 'PID_SHEET_03_UNIT30.svg',
        'PID_SHEET_04_UNIT35.svg', 'PID_SHEET_05_UNIT40.svg', 'PID_SHEET_06_UNIT50.svg',
        'PID_SHEET_07_UNIT60.svg', 'PID_SHEET_08_UNIT70.svg', 'PID_SHEET_09_UNIT80.svg',
        'PID_SHEET_10_UNIT90.svg', 'PID_SHEET_11_UNIT95.svg',
        // ILDs
        'ILD_AI_FT1001.svg', 'ILD_AO_FV2001.svg', 'ILD_SIS_XV1001.svg',
        // C&E Matrix
        'ESD_CAUSE_EFFECT_MATRIX.svg', 'ESD_CAUSE_EFFECT_MATRIX.csv',
        // Electrical SLD
        'ELECTRICAL_SINGLE_LINE_DIAGRAM.svg',
        // Plot Plan
        'PLANT_PLOT_PLAN.svg', 'LNG_SITE_PLOT_PLAN.svg',
        // FEED package schedules & dossiers
        'LNG_MASTER_LINE_LIST.csv', 'LNG_MASTER_EQUIPMENT_LIST.csv', 'LNG_MASTER_VALVE_SCHEDULE.csv',
        'LNG_EQUIPMENT_DATASHEETS.md', 'FEED_PACKAGE_DOSSIER.md', 'FEED_PACKAGE_DOSSIER.html',
        'FEED_PACKAGE_MODEL.json', 'LNG_DOCUMENT_REGISTER.csv', 'DOCUMENT_REGISTER.csv'
      ];

      for (const req of requiredFiles) {
        assert.ok(allFiles.includes(req), `Required deliverable missing: ${req}`);
        const stat = fs.statSync(path.join(OUTPUT_DIR, req));
        assert.ok(stat.size > 0, `Deliverable ${req} must be non-empty (got ${stat.size} bytes)`);
      }
    });

    it('verifies XML tag-balance and strict entity hygiene (&amp;) on every generated SVG schematic', () => {
      const allFiles = fs.readdirSync(OUTPUT_DIR);
      const svgFiles = allFiles.filter((f) => f.endsWith('.svg'));
      assert.ok(svgFiles.length >= 18, `Expected >= 18 SVG deliverables, found ${svgFiles.length}`);

      function verifySvgXmlTagBalanceAndEntities(svgText, filename) {
        // 1. Strip legal W3C XML 1.0 §2.5 comments and CDATA sections before entity/tag scanning
        // (xmllint --noout below verifies the full unmodified SVG file on disk)
        const stripped = svgText
          .replace(/<!--[\s\S]*?-->/g, '')
          .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');

        // 2. Strict entity hygiene: no raw unescaped ampersands in XML elements/attributes/text
        // A raw & not followed by a named or numeric entity reference is malformed XML
        const rawAmpersandRegex = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g;
        const rawMatches = stripped.match(rawAmpersandRegex);
        if (rawMatches) {
          throw new Error(`${filename}: Found ${rawMatches.length} raw unescaped ampersand(s) '&' in XML content. Must be &amp;`);
        }

        // 3. Check root tags
        assert.ok(stripped.includes('<svg'), `${filename} missing opening <svg> tag`);
        assert.ok(stripped.includes('</svg>'), `${filename} missing closing </svg> tag`);

        // 4. Match tags using stack
        const tagRegex = /<(\/)?([a-zA-Z0-9_\-:]+)(?:\s+[^>]*?)?(\/)?>/g;
        const stack = [];
        let match;

        while ((match = tagRegex.exec(stripped)) !== null) {
          const isClosing = Boolean(match[1]);
          const tagName = match[2].toLowerCase();
          const isSelfClosing = Boolean(match[3]);

          if (isSelfClosing) continue;

          if (isClosing) {
            if (stack.length === 0) {
              throw new Error(`${filename}: Unexpected closing tag </${tagName}> with empty stack`);
            }
            const expectedTag = stack.pop();
            if (expectedTag !== tagName) {
              throw new Error(`${filename}: Mismatched XML tag </${tagName}>, expected </${expectedTag}>`);
            }
          } else {
            stack.push(tagName);
          }
        }

        assert.strictEqual(
          stack.length,
          0,
          `${filename} has unclosed XML tags remaining: ${stack.join(', ')}`
        );
      }

      for (const svgFile of svgFiles) {
        const svgContent = fs.readFileSync(path.join(OUTPUT_DIR, svgFile), 'utf8');
        verifySvgXmlTagBalanceAndEntities(svgContent, svgFile);
      }

      // 5. If xmllint CLI is available on the system, run strict XML verification on all SVG files
      try {
        const fileArgs = svgFiles.map((f) => `"${path.join(OUTPUT_DIR, f)}"`).join(' ');
        execSync(`xmllint --noout ${fileArgs}`, { stdio: 'pipe' });
      } catch (err) {
        if (!err.message.includes('not found') && !err.message.includes('ENOENT')) {
          throw new Error(`xmllint validation failed on output SVGs: ${err.stderr ? err.stderr.toString() : err.message}`);
        }
      }
    });

    it('verifies genuine column consistency and record integrity across all generated CSV deliverables', () => {
      const allFiles = fs.readdirSync(OUTPUT_DIR);
      const csvFiles = allFiles.filter((f) => f.endsWith('.csv'));
      assert.ok(csvFiles.length >= 5, `Expected >= 5 CSV deliverables, found ${csvFiles.length}`);

      // Basic RFC 4180 CSV line parser
      function parseCsvLine(line) {
        const result = [];
        let current = '';
        let inQuotes = false;
        for (let i = 0; i < line.length; i++) {
          const char = line[i];
          if (char === '"') {
            if (inQuotes && line[i + 1] === '"') {
              current += '"';
              i++;
            } else {
              inQuotes = !inQuotes;
            }
          } else if (char === ',' && !inQuotes) {
            result.push(current);
            current = '';
          } else {
            current += char;
          }
        }
        result.push(current);
        return result;
      }

      for (const csvFile of csvFiles) {
        const content = fs.readFileSync(path.join(OUTPUT_DIR, csvFile), 'utf8').trim();
        const rawLines = content.split('\n').filter((l) => l.trim().length > 0);
        assert.ok(rawLines.length >= 2, `${csvFile} must have at least 2 non-empty lines`);

        // Find the main data table header row (e.g. For ESD Matrix, skip line 1 metadata)
        let headerRowIndex = 0;
        let expectedColCount = 0;

        for (let i = 0; i < Math.min(5, rawLines.length); i++) {
          const cols = parseCsvLine(rawLines[i]);
          if (cols.length > expectedColCount) {
            expectedColCount = cols.length;
            headerRowIndex = i;
          }
        }

        assert.ok(expectedColCount >= 2, `${csvFile} must have at least 2 columns in its main table`);

        // Verify column consistency on all data rows following the header
        let dataRowsVerified = 0;
        for (let i = headerRowIndex + 1; i < rawLines.length; i++) {
          const rowCols = parseCsvLine(rawLines[i]);
          assert.strictEqual(
            rowCols.length,
            expectedColCount,
            `${csvFile} row ${i + 1} has ${rowCols.length} columns, expected ${expectedColCount}`
          );
          dataRowsVerified++;
        }

        assert.ok(dataRowsVerified >= 1, `${csvFile} must have at least 1 verified data row`);
      }
    });
  });
});
