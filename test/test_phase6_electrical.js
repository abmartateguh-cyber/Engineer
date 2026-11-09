'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  ElectricalLoadList,
  CableSizingIec60364,
  ShortCircuitIec60909,
  TransformerGeneratorSizing,
  SingleLineDiagramGenerator
} = require('../src/core/plant/electrical');

const { PlantEngineeringMasterApi } = require('../src/core/plant/plant_engineering_master_api');

test('ElectricalLoadList: Consumer Registration, Duty Cycles & Operating Cases', () => {
  const loadList = new ElectricalLoadList('World-Scale LNG Train 1');

  // Add HV & MV Process Compressor Motors
  const k201 = loadList.addLoad({
    tag: 'K-201',
    description: 'Main Propane Refrigeration Compressor Motor',
    bus: 'MV-6.6KV',
    shaftPowerKW: 12000.0,
    efficiency: 0.965,
    powerFactor: 0.90,
    duty: 'C'
  });

  assert.strictEqual(k201.tag, 'K-201');
  assert.ok(k201.activePowerKW > 12000.0, 'Consumed kW must account for motor efficiency');
  assert.ok(k201.apparentPowerKVA > k201.activePowerKW, 'kVA must exceed kW at 0.90 pf');
  assert.ok(k201.fullLoadAmps > 1000.0, 'Full load current on 6.6 kV bus');

  // Add 400V Continuous, Intermittent, and Standby Utility Pumps
  const p101a = loadList.addLoad({
    tag: 'P-101A',
    description: 'Amine Booster Pump A (Running)',
    bus: 'LV-400V',
    shaftPowerKW: 110.0,
    efficiency: 0.94,
    powerFactor: 0.86,
    duty: 'C'
  });

  const p101b = loadList.addLoad({
    tag: 'P-101B',
    description: 'Amine Booster Pump B (Standby)',
    bus: 'LV-400V',
    shaftPowerKW: 110.0,
    efficiency: 0.94,
    powerFactor: 0.86,
    duty: 'S'
  });

  const p102 = loadList.addLoad({
    tag: 'P-102',
    description: 'Sump Slops Siphon Pump (Intermittent)',
    bus: 'LV-400V',
    shaftPowerKW: 22.0,
    efficiency: 0.91,
    powerFactor: 0.82,
    duty: 'I',
    intermittentFactor: 0.30
  });

  // Add Essential / Emergency Consumer
  const essLtg = loadList.addLoad({
    tag: 'LTG-ESS-01',
    description: 'Control Room Essential Lighting & HVAC',
    bus: 'EMERG-400V',
    shaftPowerKW: 45.0,
    efficiency: 0.92,
    powerFactor: 0.92,
    duty: 'C',
    isEssential: true
  });

  // Add Vital UPS Instrumentation Load (Single Phase 230V)
  const dcsUps = loadList.addLoad({
    tag: 'UPS-DCS-01',
    description: 'DCS & SIS Safety System Cabinets',
    bus: 'UPS-230V',
    shaftPowerKW: 30.0,
    efficiency: 0.90,
    powerFactor: 0.80,
    duty: 'C',
    isEssential: true
  });

  assert.strictEqual(loadList.loads.length, 6);

  // Add custom bus via addBus
  loadList.addBus({ key: 'MV-13.8KV', name: 'Generation 13.8 kV', nominalVoltageKV: 13.8, phase: 3 });
  const genFeeder = loadList.addLoad({
    tag: 'FDR-GEN-01',
    description: 'Auxiliary Transformer Feeder',
    bus: 'MV-13.8KV',
    shaftPowerKW: 2500.0,
    efficiency: 0.98,
    powerFactor: 0.88,
    duty: 'C'
  });
  assert.strictEqual(genFeeder.bus, 'MV-13.8KV');
  assert.strictEqual(genFeeder.voltageKV, 13.8);

  // Pure reactive / zero active power edge case (capacitor bank / idle bus)
  const capBus = loadList.addBus({ key: 'LV-CAP', name: 'PFC Capacitor Bus', nominalVoltageKV: 0.40, phase: 3 });
  loadList.addLoad({
    tag: 'CAP-BANK-01',
    description: 'Power Factor Correction Capacitor Bank',
    bus: 'LV-CAP',
    shaftPowerKW: 0.0,
    powerFactor: 0.05,
    duty: 'C'
  });
  const capDemand = loadList.evaluatePlantDemand({ operatingCase: 'normal' });
  assert.ok(!Number.isNaN(capDemand.buses['LV-CAP'].operatingCurrentAmps), 'Operating current must not be NaN for zero active load');
  assert.strictEqual(capDemand.buses['LV-CAP'].operatingActiveKW, 0);

  // Normal Case Evaluation
  const normalReport = loadList.evaluatePlantDemand({ operatingCase: 'normal', diversityFactor: 0.90 });
  assert.strictEqual(normalReport.operatingCase, 'normal');
  assert.ok(normalReport.plantConnectedActiveMW > normalReport.plantOperatingActiveMW, 'Connected MW exceeds diversified operating MW');
  assert.ok(normalReport.plantOperatingPowerFactor >= 0.85 && normalReport.plantOperatingPowerFactor <= 0.95);
  assert.ok(normalReport.recommendedSubstationCapacityMVA > normalReport.plantOperatingApparentMVA);

  // Peak Case Evaluation (Intermittent loads increased, standby idling)
  const peakReport = loadList.evaluatePlantDemand({ operatingCase: 'peak' });
  assert.ok(peakReport.plantOperatingActiveMW >= normalReport.plantOperatingActiveMW, 'Peak case active power must be >= normal case');

  // Emergency Case Evaluation (Only essential loads powered)
  const emergReport = loadList.evaluatePlantDemand({ operatingCase: 'emergency' });
  assert.ok(emergReport.plantOperatingActiveMW < normalReport.plantOperatingActiveMW * 0.1, 'Emergency case sheds non-essential process loads');
  assert.ok(emergReport.buses['EMERG-400V'].operatingActiveKW > 0);

  // Error handling checks
  assert.throws(() => {
    loadList.addLoad({ tag: 'BAD-BUS', bus: 'NON-EXISTENT-99KV', shaftPowerKW: 100 });
  }, /Invalid or unconfigured bus/);

  assert.throws(() => {
    loadList.addLoad({ tag: 'BAD-EFF', bus: 'LV-400V', shaftPowerKW: 10, efficiency: 1.5 });
  }, /Efficiency must be between 0 and 1.0/);

  assert.throws(() => {
    loadList.addBus({ key: '' });
  }, /Bus key is required/);
});

test('CableSizingIec60364: Ampacity, Derating, Steady-State & Motor Starting Voltage Drop', () => {
  // Scenario 1: LV 400V motor feeder, 160 A design current, 150m route length, ladder in 40C ambient air
  const lvMotorCable = CableSizingIec60364.sizeCable({
    designCurrentAmps: 160.0,
    nominalVoltageV: 400.0,
    routeLengthM: 150.0,
    powerFactor: 0.85,
    insulation: 'XLPE',
    installationMethod: 'cable_ladder',
    ambientTempC: 40,
    numberOfCircuitsGrouped: 3,
    maxVoltageDropPct: 4.0,
    shortCircuitCurrentKA: 25.0,
    faultClearingTimeSec: 0.20,
    isMotorLoad: true,
    motorStartingCurrentRatio: 6.0,
    maxStartingVoltageDropPct: 15.0
  });

  assert.ok(lvMotorCable.sizeMm2 >= 70, 'Must be at least 70 mm² for 160A with derating and voltage drop limits');
  assert.ok(lvMotorCable.deratedAmpacityTotalA >= 160.0, 'Derated ampacity must satisfy design current');
  assert.ok(lvMotorCable.voltageDropPercent <= 4.0, 'Steady-state voltage drop within 4% limit');
  assert.ok(lvMotorCable.motorStartingDipPercent <= 15.0, 'Starting voltage dip within 15% limit');
  assert.strictEqual(lvMotorCable.motorStartingCheckPassed, true);
  assert.ok(lvMotorCable.actualCrossSectionMm2 >= lvMotorCable.minShortCircuitAreaRequiredMm2, 'Must satisfy adiabatic short circuit withstand');
  assert.ok(lvMotorCable.deratingFactors.totalDeratingFactor < 1.0, 'Total derating factor accounts for ambient and grouping');

  // Scenario 2: Large High-Current Feeder requiring parallel runs (1200 A)
  const heavyFeeder = CableSizingIec60364.sizeCable({
    designCurrentAmps: 1200.0,
    nominalVoltageV: 400.0,
    routeLengthM: 80.0,
    powerFactor: 0.88,
    insulation: 'XLPE',
    installationMethod: 'cable_ladder',
    ambientTempC: 35,
    numberOfCircuitsGrouped: 2,
    maxVoltageDropPct: 3.0,
    shortCircuitCurrentKA: 40.0,
    faultClearingTimeSec: 0.15
  });

  assert.ok(heavyFeeder.runs >= 2, 'High current 1200A requires multiple parallel runs');
  assert.ok(heavyFeeder.deratedAmpacityTotalA >= 1200.0);
  assert.ok(heavyFeeder.voltageDropPercent <= 3.0);

  // Scenario 3: Temperature factor formula test
  const k1_air_40 = CableSizingIec60364.getTemperatureFactor(40, 'XLPE', false);
  const k1_air_30 = CableSizingIec60364.getTemperatureFactor(30, 'XLPE', false);
  assert.strictEqual(k1_air_30, 1.0, 'At 30C reference, k1 in air must be 1.0');
  assert.ok(k1_air_40 < 1.0, 'At 40C, k1 must derate (< 1.0)');

  // Scenario 4: Single-Phase 230V Vital UPS Feeder (2-wire drop formula)
  const singlePhaseCable = CableSizingIec60364.sizeCable({
    designCurrentAmps: 35.0,
    nominalVoltageV: 230.0,
    routeLengthM: 60.0,
    phase: 1,
    conductor: 'Cu',
    insulation: 'xlpe', // lowercase check
    powerFactor: 0.90,
    shortCircuitCurrentKA: 10.0,
    maxVoltageDropPct: 3.0
  });
  assert.strictEqual(singlePhaseCable.phase, 1);
  assert.ok(singlePhaseCable.cableDesignation.includes('2C x'), 'Single-phase designates 2-core cable');
  assert.ok(singlePhaseCable.voltageDropPercent <= 3.0);

  // Scenario 5: Aluminum Conductor Feeder
  const alFeeder = CableSizingIec60364.sizeCable({
    designCurrentAmps: 180.0,
    nominalVoltageV: 400.0,
    routeLengthM: 100.0,
    conductor: 'Al',
    insulation: 'XLPE',
    shortCircuitCurrentKA: 15.0,
    maxVoltageDropPct: 4.0
  });
  assert.strictEqual(alFeeder.conductor, 'Al');
  assert.ok(alFeeder.deratedAmpacityTotalA >= 180.0);

  // Error on invalid current
  assert.throws(() => {
    CableSizingIec60364.sizeCable({ designCurrentAmps: -10, nominalVoltageV: 400, routeLengthM: 50 });
  }, /Design current must be greater than zero/);
});

test('ShortCircuitIec60909: Symmetrical 3-Phase Fault, Peak ip & Breaking Current', () => {
  // Model a 33 kV main bus with grid intertie, 45 MVA GTG, and MV motor feedback
  const faultResult = ShortCircuitIec60909.evaluateBusFault({
    busName: 'SWG-33KV-A',
    nominalVoltageKV: 33.0,
    sources: [
      {
        type: 'grid',
        shortCircuitMVA: 1500.0,
        rxRatio: 0.10
      },
      {
        type: 'generator',
        ratedMVA: 53.0,
        ratedVoltageKV: 33.0,
        xdDoublePrime: 0.15,
        powerFactor: 0.85,
        rxRatio: 0.06
      },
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
        totalRatedMW: 30.0,
        startingCurrentRatio: 5.5,
        efficiency: 0.96,
        powerFactor: 0.89,
        rxRatio: 0.12
      }
    ],
    breakerDelaySec: 0.05
  });

  assert.strictEqual(faultResult.busName, 'SWG-33KV-A');
  assert.strictEqual(faultResult.nominalVoltageKV, 33.0);
  assert.strictEqual(faultResult.voltageFactorC, 1.10, 'c_max for HV > 1 kV is 1.10 per IEC 60909 Table 1');

  const { faultResults, recommendedSwitchgearRatings } = faultResult;

  // Initial symmetrical current Ik''
  assert.ok(faultResults.initialSymmetricalCurrentIkDoublePrimeKA > 20.0, 'Ik" should exceed 20 kA for combined grid + GTG');
  assert.ok(faultResults.shortCircuitMVA > 1500.0, 'Fault MVA exceeds grid contribution alone');

  // Peak making current ip
  assert.ok(faultResults.kappaFactor > 1.6 && faultResults.kappaFactor < 2.0, 'Kappa factor typically 1.6-1.9 for low R/X');
  assert.ok(faultResults.peakShortCircuitCurrentIpKA > faultResults.initialSymmetricalCurrentIkDoublePrimeKA * Math.sqrt(2));

  // Breaking current Ib (AC decay present due to GTGs)
  assert.ok(faultResults.breakingCurrentIbKA <= faultResults.initialSymmetricalCurrentIkDoublePrimeKA, 'Ib <= Ik" due to AC decay');

  // Switchgear recommendations
  assert.ok(recommendedSwitchgearRatings.minimumBreakingCapacityIcuKA >= faultResults.initialSymmetricalCurrentIkDoublePrimeKA);
  assert.ok(recommendedSwitchgearRatings.minimumMakingCapacityIcmKA >= faultResults.peakShortCircuitCurrentIpKA);

  // Method C kappa calculation test
  const kappaZeroRx = ShortCircuitIec60909.calculateKappaFactor(0.0);
  assert.strictEqual(Math.round(kappaZeroRx * 100) / 100, 2.0, 'Kappa at R/X = 0 is 2.0');

  // Far-From-Generator Fault Check: Grid + Transformer only (No generators -> mu = 1.0, Ib = Ik'')
  const gridOnlyFault = ShortCircuitIec60909.evaluateBusFault({
    busName: 'SWG-11KV-UTILITY',
    nominalVoltageKV: 11.0,
    sources: [
      { type: 'grid', shortCircuitMVA: 800.0, rxRatio: 0.10 },
      { type: 'transformer', ratedMVA: 25.0, hvVoltageKV: 33.0, lvVoltageKV: 11.0, impedanceUkPct: 8.0 }
    ]
  });
  assert.strictEqual(gridOnlyFault.faultResults.muBreakingFactor, 1.0, 'Far-from-generator fault has mu = 1.0 per IEC 60909');
  assert.strictEqual(gridOnlyFault.faultResults.breakingCurrentIbKA, gridOnlyFault.faultResults.initialSymmetricalCurrentIkDoublePrimeKA);
});

test('TransformerGeneratorSizing: Transformer Ratings, GTG N+1 Redundancy & Motor Starting Dip', () => {
  // 1. Step-down Transformer Sizing
  const trafo = TransformerGeneratorSizing.sizeTransformer({
    operatingLoadMVA: 18.5,
    primaryVoltageKV: 33.0,
    secondaryVoltageKV: 6.6,
    designMarginPct: 20.0,
    ambientTempC: 42
  });

  assert.strictEqual(trafo.primaryVoltageKV, 33.0);
  assert.strictEqual(trafo.secondaryVoltageKV, 6.6);
  assert.ok(trafo.ratedCapacityOnanMVA >= 25.0, 'Should select standard 25 MVA or higher');
  assert.ok(trafo.ratedCapacityOnafMVA > trafo.ratedCapacityOnanMVA, 'ONAF rating exceeds ONAN');
  assert.ok(trafo.efficiencyAtFullLoadPercent > 98.5, 'Power transformer efficiency > 98.5%');
  assert.strictEqual(trafo.tapChanger.stepsCount, 16);

  // 2. Gas Turbine Generator (GTG) Sizing & Redundancy
  const gtg = TransformerGeneratorSizing.sizeGasTurbineGenerators({
    peakPlantDemandMW: 95.0,
    plantPowerFactor: 0.85,
    isoRatingPerGtgMW: 42.0,
    siteAmbientTempC: 40,
    altitudeM: 30,
    inletPressureLossMbar: 10,
    exhaustPressureLossMbar: 25,
    spinningReserveMarginPct: 10.0
  });

  assert.ok(gtg.siteDerateFactor < 1.0, 'Site derating factor accounts for 40C ambient');
  assert.ok(gtg.siteRatedGtgMW < 42.0, 'Site MW is derated from ISO 42 MW');
  assert.strictEqual(gtg.unitsInstalled, gtg.unitsRunning + 1, 'N+1 redundancy configuration');
  assert.strictEqual(gtg.firmCapacityAdequate, true, 'N running units supply peak demand');
  assert.ok(gtg.reactiveCapabilityMVAR.maxLaggingAt080PF > 0);

  // 3. Motor Starting Transient Voltage Dip
  const dolStartPass = TransformerGeneratorSizing.evaluateMotorStartingDip({
    motorShaftPowerKW: 1800.0,
    motorNominalVoltageKV: 6.6,
    busFaultLevelMVA: 350.0,
    startingCurrentRatio: 5.5,
    maxAllowableDipPct: 15.0
  });

  assert.strictEqual(dolStartPass.isDolAcceptable, true, 'Small motor on strong bus passes DOL dip <= 15%');
  assert.strictEqual(dolStartPass.starterRecommendation, 'Direct-On-Line (DOL)');

  const dolStartFail = TransformerGeneratorSizing.evaluateMotorStartingDip({
    motorShaftPowerKW: 15000.0, // Huge 15 MW motor
    motorNominalVoltageKV: 6.6,
    busFaultLevelMVA: 120.0, // Weak bus
    startingCurrentRatio: 6.0,
    maxAllowableDipPct: 15.0
  });

  assert.strictEqual(dolStartFail.isDolAcceptable, false, 'Large motor on weak bus produces excessive voltage dip');
  assert.ok(dolStartFail.transientVoltageDipPercent > 15.0);
  assert.ok(dolStartFail.starterRecommendation.includes('VFD') || dolStartFail.starterRecommendation.includes('Starter'));
});

test('SingleLineDiagramGenerator: Structured Topology & Industrial SVG Output', () => {
  const topology = SingleLineDiagramGenerator.buildPlantTopology({
    plantName: 'World-Scale LNG Export Terminal'
  });

  assert.strictEqual(topology.plantName, 'World-Scale LNG Export Terminal');
  assert.ok(topology.buses.length >= 6, 'Includes 33kV, 6.6kV, 400V, Emergency, and UPS buses');
  assert.ok(topology.generators.length >= 4, 'Includes GTGs and EDG');
  assert.ok(topology.transformers.length >= 4, 'Includes main and distribution transformers');
  assert.ok(topology.busTieBreakers.length >= 3, 'Includes bus-tie breakers with interlocks');

  // SVG Generation Check
  const svg = SingleLineDiagramGenerator.generateSvgDiagram({
    plantName: 'World-Scale LNG Export Terminal'
  });

  assert.strictEqual(typeof svg, 'string');
  assert.ok(svg.startsWith('<?xml version="1.0" encoding="UTF-8"?>'), 'Valid XML/SVG header');
  assert.ok(svg.includes('<svg xmlns="http://www.w3.org/2000/svg"'), 'SVG root element');
  assert.ok(svg.includes('id="BUS-33A"'), 'Contains main 33kV Bus A');
  assert.ok(svg.includes('id="BUS-33B"'), 'Contains main 33kV Bus B');
  assert.ok(svg.includes('id="GTG-1"'), 'Contains GTG-1 generator symbol');
  assert.ok(svg.includes('id="T-01A"'), 'Contains transformer T-01A');
  assert.ok(svg.includes('id="title-block"'), 'Contains drawing title block');
  assert.ok(svg.includes('id="legend"'), 'Contains voltage level color legend');
  assert.ok(svg.includes('</svg>'), 'Closes SVG tag');
});

test('PlantEngineeringMasterApi: Electrical Discipline Integration', () => {
  const master = PlantEngineeringMasterApi;
  assert.ok(master.electrical, 'Electrical discipline exposed on Master API');
  assert.strictEqual(typeof master.electrical.ElectricalLoadList, 'function');
  assert.strictEqual(typeof master.electrical.CableSizingIec60364, 'function');
  assert.strictEqual(typeof master.electrical.ShortCircuitIec60909, 'function');
  assert.strictEqual(typeof master.electrical.TransformerGeneratorSizing, 'function');
  assert.strictEqual(typeof master.electrical.SingleLineDiagramGenerator, 'function');
});

test('SingleLineDiagramGenerator: Direct W3C XML Check via xmllint Including Special XML Characters', () => {
  const { execFileSync } = require('node:child_process');
  const { assertWellFormedRawSvg } = require('../scripts/generate_complete_lng_feed_outputs');

  // 1. Completely unmodified zero-arg default topology
  const baselineSvg = SingleLineDiagramGenerator.generateSvgDiagram();
  assert.strictEqual(assertWellFormedRawSvg(baselineSvg, 'BASELINE_SLD.svg'), baselineSvg);
  execFileSync('xmllint', ['--noout', '-'], { input: baselineSvg });

  // 2. Special XML characters (&, <, >, ", ') in plantName and drawingNumber
  const rawDefaultSvg = SingleLineDiagramGenerator.generateSvgDiagram({
    plantName: 'LNG Power & Utilities <33kV/400V> "Train-1" \'A\'',
    drawingNumber: 'E-SLD-001 & <REV-D>'
  });
  assert.strictEqual(assertWellFormedRawSvg(rawDefaultSvg, 'CONFIG_SLD.svg'), rawDefaultSvg);
  assert.ok(rawDefaultSvg.includes('LNG Power &amp; Utilities &lt;33kV/400V&gt; &quot;Train-1&quot; &apos;A&apos;'));
  execFileSync('xmllint', ['--noout', '-'], { input: rawDefaultSvg });

  // 3. Bus/feeder descriptions and attribute-rendered id/tag fields containing &, <, >, ", '
  class SpecialEntitySldGenerator extends SingleLineDiagramGenerator {
    static buildPlantTopology(config = {}) {
      const topology = super.buildPlantTopology(config);
      topology.buses[6].id = 'BUS-EMERG-"A"&\'B\'<400V>';
      topology.buses[6].name = 'Essential Switchboard & Tie <400V>';
      topology.loads[6].tag = 'ESS-FEED-"1"&\'2\'';
      topology.loads[6].desc = 'Essential Lighting & HVAC <400V>';
      topology.generators[4].rating = '2.5 MVA & Standby <400V> "EDG"';
      topology.transformers[2].rating = '2.5 MVA 6.6kV > 0.4kV & Aux \'LV\'';
      return topology;
    }
  }

  const rawSvg = SpecialEntitySldGenerator.generateSvgDiagram({
    plantName: 'World-Scale LNG Train 1 & 2 <Export>'
  });
  assert.ok(rawSvg.includes('Essential Lighting &amp; HVAC &lt;400V&gt;'), 'Feeder description must XML-escape &, <, >');
  assert.ok(rawSvg.includes('Essential Switchboard &amp; Tie &lt;400V&gt;'), 'Bus description must XML-escape &, <, >');
  assert.ok(rawSvg.includes('id="BUS-EMERG-&quot;A&quot;&amp;&apos;B&apos;&lt;400V&gt;"'), 'Bus id attribute must XML-escape ", \', &, <, >');
  assert.ok(rawSvg.includes('id="ESS-FEED-&quot;1&quot;&amp;&apos;2&apos;"'), 'Feeder tag attribute must XML-escape " and \'');
  assert.strictEqual(assertWellFormedRawSvg(rawSvg, 'SPECIAL_SLD.svg'), rawSvg);
  execFileSync('xmllint', ['--noout', '-'], { input: rawSvg });
});

test('CableSizingIec60364: PVC vs XLPE Base Ampacity at 30C & Conductor Sizing', () => {
  const { COPPER_CABLE_SPECS } = require('../src/core/plant/electrical/cable_sizing_iec60364');

  // Verify IEC 60364-5-52 PVC (70C) < XLPE (90C) across every standard copper cross-section
  for (const spec of COPPER_CABLE_SPECS) {
    assert.ok(spec.iAirPvc < spec.iAirXlpe, `Expected iAirPvc < iAirXlpe at ${spec.sizeMm2} mm2`);
    assert.ok(spec.iGroundPvc < spec.iGroundXlpe, `Expected iGroundPvc < iGroundXlpe at ${spec.sizeMm2} mm2`);
    assert.ok(spec.rAc70 < spec.rAc90, `Expected 70C AC resistance < 90C AC resistance at ${spec.sizeMm2} mm2`);
  }

  // 1. Same size & installation at 30C reference in air (16 mm2 Cu, 1 circuit, cable_ladder)
  const commonSameSizeParams = {
    designCurrentAmps: 50.0,
    nominalVoltageV: 400.0,
    routeLengthM: 20.0,
    conductor: 'Cu',
    installationMethod: 'cable_ladder',
    ambientTempC: 30,
    numberOfCircuitsGrouped: 1,
    maxVoltageDropPct: 5.0,
    shortCircuitCurrentKA: 5.0,
    faultClearingTimeSec: 0.10
  };

  const pvcSameSize = CableSizingIec60364.sizeCable({
    ...commonSameSizeParams,
    insulation: 'PVC'
  });
  const pvcLowercase = CableSizingIec60364.sizeCable({
    ...commonSameSizeParams,
    insulation: 'pvc'
  });
  const xlpeSameSize = CableSizingIec60364.sizeCable({
    ...commonSameSizeParams,
    insulation: 'XLPE'
  });

  assert.deepStrictEqual(pvcSameSize, pvcLowercase, 'Case-insensitive insulation handling');
  assert.strictEqual(pvcSameSize.sizeMm2, 16);
  assert.strictEqual(xlpeSameSize.sizeMm2, 16);
  assert.strictEqual(pvcSameSize.runs, 1);
  assert.strictEqual(xlpeSameSize.runs, 1);
  assert.strictEqual(pvcSameSize.deratingFactors.temperatureK1, 1.0);
  assert.strictEqual(xlpeSameSize.deratingFactors.temperatureK1, 1.0);
  assert.strictEqual(pvcSameSize.deratingFactors.totalDeratingFactor, 1.0);

  // IEC 60364-5-52 PVC 70C base ampacity at 30C is strictly less than XLPE 90C
  assert.strictEqual(pvcSameSize.baseAmpacityPerRunA, 80);
  assert.strictEqual(xlpeSameSize.baseAmpacityPerRunA, 100);
  assert.ok(
    pvcSameSize.baseAmpacityPerRunA < xlpeSameSize.baseAmpacityPerRunA,
    'PVC base ampacity per run at 30C must be strictly less than XLPE'
  );
  const pvcDeratedPerRunA = pvcSameSize.deratedAmpacityTotalA / pvcSameSize.runs;
  const xlpeDeratedPerRunA = xlpeSameSize.deratedAmpacityTotalA / xlpeSameSize.runs;
  assert.ok(
    pvcDeratedPerRunA < xlpeDeratedPerRunA,
    'PVC derated ampacity per run at 30C must be strictly less than XLPE'
  );
  assert.strictEqual(pvcSameSize.resistanceOhmKm, 1.38, 'PVC uses 70C conductor AC resistance');
  assert.strictEqual(xlpeSameSize.resistanceOhmKm, 1.47, 'XLPE uses 90C conductor AC resistance');
  assert.ok(pvcSameSize.cableDesignation.includes('Cu/PVC'));
  assert.ok(
    pvcSameSize.minShortCircuitAreaRequiredMm2 > xlpeSameSize.minShortCircuitAreaRequiredMm2,
    'PVC adiabatic factor k=115 requires larger min short-circuit area than XLPE k=143'
  );

  // 2. Current-governed case (90 A at 30C): PVC requires a larger conductor cross-section than XLPE
  const pvcLargerSection = CableSizingIec60364.sizeCable({
    ...commonSameSizeParams,
    designCurrentAmps: 90.0,
    insulation: 'PVC'
  });
  const xlpeSmallerSection = CableSizingIec60364.sizeCable({
    ...commonSameSizeParams,
    designCurrentAmps: 90.0,
    insulation: 'XLPE'
  });
  assert.strictEqual(xlpeSmallerSection.sizeMm2, 16, 'XLPE 16 mm2 (100 A) carries 90 A');
  assert.strictEqual(pvcLargerSection.sizeMm2, 25, 'PVC 16 mm2 (80 A) is insufficient; steps up to 25 mm2 (101 A)');
  assert.ok(pvcLargerSection.sizeMm2 > xlpeSmallerSection.sizeMm2);

  // 3. Elevated ambient (40C in air) and underground direct burial (20C reference)
  const pvc40C = CableSizingIec60364.sizeCable({ ...commonSameSizeParams, ambientTempC: 40, insulation: 'PVC' });
  const xlpe40C = CableSizingIec60364.sizeCable({ ...commonSameSizeParams, ambientTempC: 40, insulation: 'XLPE' });
  assert.ok(pvc40C.deratingFactors.temperatureK1 < xlpe40C.deratingFactors.temperatureK1);
  assert.ok((pvc40C.deratedAmpacityTotalA / pvc40C.runs) < (xlpe40C.deratedAmpacityTotalA / xlpe40C.runs));

  const pvcGround = CableSizingIec60364.sizeCable({
    ...commonSameSizeParams,
    installationMethod: 'underground_direct',
    ambientTempC: 20,
    burialDepthM: 0.7,
    soilThermalResistivityKmW: 2.5,
    insulation: 'PVC'
  });
  const xlpeGround = CableSizingIec60364.sizeCable({
    ...commonSameSizeParams,
    installationMethod: 'underground_direct',
    ambientTempC: 20,
    burialDepthM: 0.7,
    soilThermalResistivityKmW: 2.5,
    insulation: 'XLPE'
  });
  assert.strictEqual(pvcGround.sizeMm2, xlpeGround.sizeMm2);
  assert.ok(pvcGround.baseAmpacityPerRunA < xlpeGround.baseAmpacityPerRunA);
});

test('ShortCircuitIec60909: Off-Nominal Direct-Connected Synchronous Generator per Eq. 18', () => {
  const U_n = 11.0;
  const U_rG = 11.5;
  const S_rG = 65.0;
  const xd_pp = 0.16;
  const pf = 0.85;
  const rx = 0.05;
  const breakerDelaySec = 0.05;

  const res = ShortCircuitIec60909.evaluateBusFault({
    busName: 'SWG-11KV-GEN',
    nominalVoltageKV: U_n,
    breakerDelaySec,
    sources: [
      {
        type: 'generator',
        ratedMVA: S_rG,
        ratedVoltageKV: U_rG,
        xdDoublePrime: xd_pp,
        powerFactor: pf,
        rxRatio: rx
      }
    ]
  });

  // Analytical IEC 60909-0 Clause 3.6.1 Eq. 18:
  // K_G = (U_n / U_rG) * (c_max / (1 + x_d'' * sin(phi_rG)))
  // Z_GK = K_G * (R_G + j X_d'') where X_d'' = x_d'' * (U_rG^2 / S_rG)
  const c = 1.10;
  const sinPhi = Math.sqrt(1.0 - pf * pf);
  const K_G = (U_n / U_rG) * (c / (1.0 + xd_pp * sinPhi));
  const Z_rG = (U_rG * U_rG) / S_rG;
  const X_G_expected = K_G * xd_pp * Z_rG;
  const R_G_expected = rx * X_G_expected;
  const Z_G_expected = Math.sqrt(R_G_expected * R_G_expected + X_G_expected * X_G_expected);

  assert.strictEqual(res.theveninImpedance.reactanceOhm, Math.round(X_G_expected * 10000) / 10000);
  assert.strictEqual(res.theveninImpedance.resistanceOhm, Math.round(R_G_expected * 10000) / 10000);
  assert.strictEqual(res.theveninImpedance.impedanceMagnitudeOhm, Math.round(Z_G_expected * 10000) / 10000);
  assert.strictEqual(res.connectedBranches.length, 1);
  assert.strictEqual(res.connectedBranches[0].impedanceMagnitudeOhm, Math.round(Z_G_expected * 10000) / 10000);

  // Guard against erroneous extra (U_n / U_rG)^2 scaling factor
  const cubicBugZ = Z_G_expected * Math.pow(U_n / U_rG, 2);
  assert.notStrictEqual(
    res.theveninImpedance.impedanceMagnitudeOhm,
    Math.round(cubicBugZ * 10000) / 10000,
    'Generator impedance must not include an extra (U_n/U_rG)^2 factor'
  );

  // Verify Ik'' and generator rated current I_rG = S_rG / (sqrt(3) * U_rG) in mu & Ib
  const Ik_pp_expected = (c * U_n) / (Math.sqrt(3) * Z_G_expected);
  const I_rG_expected = S_rG / (Math.sqrt(3) * U_rG);
  const mu_expected = ShortCircuitIec60909.calculateMuFactor(Ik_pp_expected / I_rG_expected, breakerDelaySec);
  const Ib_expected = mu_expected * Ik_pp_expected;

  assert.strictEqual(
    res.faultResults.initialSymmetricalCurrentIkDoublePrimeKA,
    Math.round(Ik_pp_expected * 100) / 100
  );
  assert.strictEqual(res.faultResults.muBreakingFactor, Math.round(mu_expected * 1000) / 1000);
  assert.strictEqual(res.faultResults.breakingCurrentIbKA, Math.round(Ib_expected * 100) / 100);

  // Guard against computing I_rG with bus U_n instead of generator U_rG
  const I_rG_wrongUn = S_rG / (Math.sqrt(3) * U_n);
  const mu_wrongUn = ShortCircuitIec60909.calculateMuFactor(Ik_pp_expected / I_rG_wrongUn, breakerDelaySec);
  assert.notStrictEqual(
    res.faultResults.muBreakingFactor,
    Math.round(mu_wrongUn * 1000) / 1000,
    'totalGeneratorRatedAmpsKA must use generator ratedVoltageKV U_rG rather than bus U_n'
  );
  assert.notStrictEqual(
    res.faultResults.breakingCurrentIbKA,
    Math.round(mu_wrongUn * Ik_pp_expected * 100) / 100
  );
});

