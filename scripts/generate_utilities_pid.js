'use strict';

/**
 * Generate a Utilities-Area P&ID (Nitrogen / Boiler / Water Supply) using the
 * production PIDEngine, backed by the production utilities sizing modules:
 *   - InstrumentAirNitrogenSystems.sizeNitrogenPackage / sizeAirPackage
 *   - SteamCondensateBalance.evaluateNetworkBalance
 *   - WaterTreatmentSystems.sizeSwroDesalination / sizeFirewaterPackage
 *   - CoolingWaterSystems.evaluateCoolingTower
 *   - PSVSizingEngine (API 520 relief valve sizing)
 *
 * Every number in the report is measured from this run; nothing is mocked.
 * Output artifact set: artifacts_audit/utilities_pid/
 */

const fs = require('fs');
const path = require('path');

const { PIDEngine } = require('../src/core/plant/pid_engine');
const { InstrumentAirNitrogenSystems } = require('../src/core/plant/utilities/instrument_air_nitrogen');
const { SteamCondensateBalance } = require('../src/core/plant/utilities/steam_condensate_balance');
const { WaterTreatmentSystems } = require('../src/core/plant/utilities/water_treatment');
const { CoolingWaterSystems } = require('../src/core/plant/utilities/cooling_water_tower');
const { PSVSizingEngine } = require('../src/core/plant/psv_sizing_api520');

const OUT_DIR = path.join(__dirname, '..', 'artifacts_audit', 'utilities_pid');

/* ------------------------------------------------------------------ */
/* P&ID equipment factory (mirrors PIDEngine template convention)       */
/* ------------------------------------------------------------------ */
function nz(defs) {
  const out = [];
  for (const side of ['left', 'right', 'top', 'bottom']) {
    if (!defs[side]) continue;
    for (const entry of defs[side]) {
      out.push({ id: entry[0], side, offset: entry[1] });
    }
  }
  return out;
}

function eq(tag, type, description, nozzles, inlets, outlets, vents, extra) {
  const obj = {
    tag,
    type,
    description,
    x: 0,
    y: 0,
    nozzles: nz(nozzles),
    inletNozzles: inlets,
    outletNozzles: outlets,
    ventNozzles: vents
  };
  if (extra) Object.assign(obj, extra);
  return obj;
}

/* ------------------------------------------------------------------ */
/* Utilities P&ID configuration                                        */
/* ------------------------------------------------------------------ */
function buildUtilitiesConfig() {
  const areas = [
    {
      id: 'A-10',
      name: 'Nitrogen & Instrument Air',
      order: 1,
      notes: [
        'Feed-air battery limit BL-1000; filtered air compressed by C-1001 (2 x 100%), aftercooled in E-1001.',
        'Wet receiver V-1001 feeds the desiccant dryer D-1001 (instrument air) and the PSA N2 skid.',
        'PSA-1001 supplies 99.9 vol% N2 to buffer receiver V-1002 and the N2 header BL-1100.',
        'Liquid nitrogen backup T-1001 with ambient vaporizer E-1002 covers PSA outage (10-day autonomy).'
      ],
      equipment: [
        eq('BL-1000', 'battery_limit', 'Feed-air battery limit', { left: [['N1', 0]] }, ['N1'], [], []),
        eq('F-1001', 'filter_separator', 'Feed-air inlet filter & silencer', { left: [['N1', 0]], right: [['N2', 0]], top: [['N3', 0]] }, ['N1'], ['N2'], ['N3']),
        eq('C-1001', 'compressor', 'Feed-air screw compressor (2 x 100%)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
        eq('E-1001', 'heat_exchanger', 'Aftercooler with moisture separator', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
        eq('V-1001', 'horizontal_vessel', 'Wet air receiver (instrument air)', { left: [['N1', 0]], right: [['N2', 0], ['N4', 60]], top: [['N3', 0]] }, ['N1'], ['N2', 'N4'], ['N3']),
        eq('D-1001', 'vertical_separator', 'Twin-tower desiccant air dryer (-40 C PDP)', { left: [['N1', 0]], right: [['N2', 0]], top: [['N3', 0]] }, ['N1'], ['N2'], ['N3']),
        eq('PSA-1001', 'vertical_separator', 'PSA nitrogen generator skid (99.9 vol%)', { left: [['N1', 0]], right: [['N2', 0]], top: [['N3', 0]] }, ['N1'], ['N2'], ['N3']),
        eq('V-1002', 'horizontal_vessel', 'Nitrogen buffer receiver', { left: [['N1', 0], ['N3', 60]], right: [['N2', 0]], top: [['N4', 0]] }, ['N1', 'N3'], ['N2'], ['N4']),
        eq('T-1001', 'storage_tank', 'Liquid nitrogen backup storage (LIN)', { bottom: [['N2', 0]], top: [['N3', 0]] }, ['N2'], ['N2'], ['N3']),
        eq('E-1002', 'heat_exchanger', 'Ambient air vaporizers (2 x 100%)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
        eq('BL-1100', 'battery_limit', 'N2 distribution header to users', { right: [['N1', 0]] }, ['N1'], [], []),
        eq('BL-1101', 'battery_limit', 'Instrument air header', { right: [['N1', 0]] }, ['N1'], [], []),
        eq('BL-ATM01', 'battery_limit', 'Atmosphere / vent stack', { right: [['N1', 0]] }, ['N1'], [], [])
      ]
    },
    {
      id: 'A-20',
      name: 'Boiler & Steam System',
      order: 2,
      notes: [
        'Package boiler B-2001 (45 t/h) generates HP steam at 42 barg / 400 C; fuel gas from BL-2000 with ESD.',
        'Deaerator V-2001 (0.25 barg, 105 C) strips O2 to < 7 ppb; BFW pumps P-2001/P-2002 (2 x 100%).',
        'PRDS letdown stations (HP->MP, MP->LP) with desuperheating spray; headers export via BL-2100/2101/2102.',
        'Continuous blowdown to BD-2001 flash drum; condensate returns via BL-2103.'
      ],
      equipment: [
        eq('BL-2000', 'battery_limit', 'Fuel gas battery limit', { left: [['N1', 0]] }, ['N1'], [], []),
        eq('BL-2103', 'battery_limit', 'Condensate return (85 C)', { left: [['N1', 0]] }, ['N1'], [], []),
        eq('BL-2201', 'battery_limit', 'Demineralized water makeup (from A-30)', { left: [['N1', 0]] }, ['N1'], [], []),
        eq('V-2001', 'vertical_separator', 'Deaerator (spray tray, 0.25 barg)', { left: [['N1', 0], ['N4', 60]], right: [['N2', 0]], top: [['N3', 0], ['N5', 60]] }, ['N1', 'N4', 'N3'], ['N2'], ['N5']),
        eq('P-2001', 'pump', 'BFW primary pump (2 x 100%)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
        eq('P-2002', 'pump', 'BFW standby pump (2 x 100%)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
        eq('B-2001', 'boiler', 'Package water-tube boiler (45 t/h, 42 barg)', { left: [['N1', 0], ['N2', 60]], right: [['N3', 0]], top: [['N4', 0]] }, ['N1', 'N2'], ['N3'], ['N4']),
        eq('BD-2001', 'horizontal_vessel', 'Continuous blowdown flash drum', { left: [['N1', 0]], right: [['N2', 0]], top: [['N3', 0]] }, ['N1'], ['N2'], ['N3']),
        eq('BL-2100', 'battery_limit', 'HP steam header (42 barg / 400 C)', { left: [['N1', 0], ['N2', 50], ['N3', 100]] }, ['N1', 'N2', 'N3'], [], []),
        eq('BL-2101', 'battery_limit', 'MP steam header (12 barg / 250 C)', { left: [['N1', 0], ['N2', 50], ['N3', 100]] }, ['N1', 'N2', 'N3'], [], []),
        eq('BL-2102', 'battery_limit', 'LP steam header (3.5 barg / 160 C)', { left: [['N1', 0], ['N2', 50], ['N3', 100]] }, ['N1', 'N2', 'N3'], [], []),
        eq('BL-2200', 'battery_limit', 'Blowdown pit / drain', { right: [['N1', 0]] }, ['N1'], [], []),
        eq('BL-ATM02', 'battery_limit', 'Atmosphere / vent stack (steam)', { right: [['N1', 0]] }, ['N1'], [], [])
      ]
    },
    {
      id: 'A-30',
      name: 'Water Supply & Treatment',
      order: 3,
      notes: [
        'Raw water from BL-3000 stored in T-3001; transfer pumps P-3001/P-3002 feed the demineralization train M-3001.',
        'SWRO/EDI demin train M-3001 supplies DM water to T-3002; DM/ BFW makeup pumps P-3003/P-3004 export to A-20.',
        'Cooling tower CT-3001 (induced draft) with circulation pumps P-3005/P-3006; makeup from T-3001.',
        'Firewater storage T-3003 (2 x 50%) with electric/diesel main pumps P-3007/P-3008 and jockey P-3009.'
      ],
      equipment: [
        eq('BL-3000', 'battery_limit', 'Raw water intake', { left: [['N1', 0]] }, ['N1'], [], []),
        eq('T-3001', 'storage_tank', 'Raw water storage (clarified)', { left: [['N1', 0]], right: [['N2', 0], ['N3', 60]], top: [['N4', 0]] }, ['N1'], ['N2', 'N3'], ['N4']),
        eq('P-3001', 'pump', 'Raw water transfer pump (primary)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
        eq('P-3002', 'pump', 'Raw water transfer pump (standby)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
        eq('M-3001', 'vertical_separator', 'Demineralization train (SWRO + EDI)', { left: [['N1', 0]], right: [['N2', 0]], top: [['N3', 0]] }, ['N1'], ['N2'], ['N3']),
        eq('T-3002', 'storage_tank', 'Demineralized water storage', { left: [['N1', 0]], right: [['N2', 0]], top: [['N3', 0]] }, ['N1'], ['N2'], ['N3']),
        eq('P-3003', 'pump', 'DM water / BFW makeup pump (primary)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
        eq('P-3004', 'pump', 'DM water / BFW makeup pump (standby)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
        eq('CT-3001', 'cooling_tower', 'Induced-draft cooling tower', { left: [['N1', 0]], right: [['N2', 0]], top: [['N3', 0], ['N4', 60]] }, ['N2', 'N3'], ['N1'], ['N4']),
        eq('P-3005', 'pump', 'CW circulation pump (primary)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
        eq('P-3006', 'pump', 'CW circulation pump (standby)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
        eq('T-3003', 'storage_tank', 'Firewater storage (2 x 50%)', { left: [['N1', 0], ['N2', 60]], top: [['N3', 0]] }, ['N1', 'N2'], [], ['N3']),
        eq('P-3007', 'pump', 'Firewater main pump (electric)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
        eq('P-3008', 'pump', 'Firewater main pump (diesel backup)', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
        eq('P-3009', 'pump', 'Firewater jockey pump', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
        eq('BL-3100', 'battery_limit', 'Cooling water supply to users', { right: [['N1', 0]] }, ['N1'], [], []),
        eq('BL-3101', 'battery_limit', 'Cooling water return from users', { left: [['N1', 0]] }, ['N1'], [], []),
        eq('BL-3200', 'battery_limit', 'DM water / BFW makeup to boiler area (A-20)', { right: [['N1', 0]] }, ['N1'], [], []),
        eq('BL-3300', 'battery_limit', 'Firewater ring main', { right: [['N1', 0]] }, ['N1'], [], [])
      ]
    }
  ];

  /* Lines — ISA-5.1-style numbers: L-NNNN-SIZE-MAT-CLASS-SERVICE */
  const lines = [
    /* ---- A-10 nitrogen / instrument air ---- */
    { lineNumber: 'L-1101-6-CS-150-IA', sizeIn: 6, material: 'CS', class: '150', service: 'Feed air', insulation: 'N', from: { tag: 'BL-1000', nozzle: 'N1' }, to: { tag: 'F-1001', nozzle: 'N1' } },
    { lineNumber: 'L-1102-6-CS-150-IA', sizeIn: 6, material: 'CS', class: '150', service: 'Feed air', insulation: 'N', from: { tag: 'F-1001', nozzle: 'N2' }, to: { tag: 'C-1001', nozzle: 'N1' } },
    { lineNumber: 'L-1103-6-CS-300-IA', sizeIn: 6, material: 'CS', class: '300', service: 'Feed air', insulation: 'N', from: { tag: 'C-1001', nozzle: 'N2' }, to: { tag: 'E-1001', nozzle: 'N1' } },
    { lineNumber: 'L-1104-6-CS-300-IA', sizeIn: 6, material: 'CS', class: '300', service: 'Feed air', insulation: 'N', from: { tag: 'E-1001', nozzle: 'N2' }, to: { tag: 'V-1001', nozzle: 'N1' } },
    { lineNumber: 'L-1105-4-CS-150-IA', sizeIn: 4, material: 'CS', class: '150', service: 'Instrument air', insulation: 'N', from: { tag: 'V-1001', nozzle: 'N2' }, to: { tag: 'D-1001', nozzle: 'N1' } },
    { lineNumber: 'L-1106-4-CS-150-IA', sizeIn: 4, material: 'CS', class: '150', service: 'Instrument air', insulation: 'N', from: { tag: 'D-1001', nozzle: 'N2' }, to: { tag: 'BL-1101', nozzle: 'N1' } },
    { lineNumber: 'L-1107-4-CS-150-IA', sizeIn: 4, material: 'CS', class: '150', service: 'Feed air', insulation: 'N', from: { tag: 'V-1001', nozzle: 'N4' }, to: { tag: 'PSA-1001', nozzle: 'N1' } },
    { lineNumber: 'L-1108-4-SS-150-N2', sizeIn: 4, material: 'SS', class: '150', service: 'Nitrogen', insulation: 'N', from: { tag: 'PSA-1001', nozzle: 'N2' }, to: { tag: 'V-1002', nozzle: 'N1' } },
    { lineNumber: 'L-1109-3-SS-150-N2', sizeIn: 3, material: 'SS', class: '150', service: 'Nitrogen', insulation: 'N', from: { tag: 'V-1002', nozzle: 'N2' }, to: { tag: 'BL-1100', nozzle: 'N1' } },
    { lineNumber: 'L-1110-3-SS-150-N2', sizeIn: 3, material: 'SS', class: '150', service: 'Liquid nitrogen', insulation: 'Y', from: { tag: 'T-1001', nozzle: 'N2' }, to: { tag: 'E-1002', nozzle: 'N1' } },
    { lineNumber: 'L-1111-3-SS-150-N2', sizeIn: 3, material: 'SS', class: '150', service: 'Nitrogen', insulation: 'N', from: { tag: 'E-1002', nozzle: 'N2' }, to: { tag: 'V-1002', nozzle: 'N3' } },
    { lineNumber: 'L-1115-2-CS-150-ATM', sizeIn: 2, material: 'CS', class: '150', service: 'Vent', insulation: 'N', from: { tag: 'V-1001', nozzle: 'N3' }, to: { tag: 'BL-ATM01', nozzle: 'N1' } },
    { lineNumber: 'L-1116-2-CS-150-ATM', sizeIn: 2, material: 'CS', class: '150', service: 'Vent', insulation: 'N', from: { tag: 'D-1001', nozzle: 'N3' }, to: { tag: 'BL-ATM01', nozzle: 'N1' } },
    { lineNumber: 'L-1117-2-SS-150-ATM', sizeIn: 2, material: 'SS', class: '150', service: 'Vent', insulation: 'N', from: { tag: 'PSA-1001', nozzle: 'N3' }, to: { tag: 'BL-ATM01', nozzle: 'N1' } },
    { lineNumber: 'L-1118-2-SS-150-ATM', sizeIn: 2, material: 'SS', class: '150', service: 'Vent', insulation: 'N', from: { tag: 'V-1002', nozzle: 'N4' }, to: { tag: 'BL-ATM01', nozzle: 'N1' } },
    { lineNumber: 'L-1119-2-SS-150-ATM', sizeIn: 2, material: 'SS', class: '150', service: 'Vent', insulation: 'N', from: { tag: 'T-1001', nozzle: 'N3' }, to: { tag: 'BL-ATM01', nozzle: 'N1' } },
    { lineNumber: 'L-1120-2-CS-150-ATM', sizeIn: 2, material: 'CS', class: '150', service: 'Vent', insulation: 'N', from: { tag: 'F-1001', nozzle: 'N3' }, to: { tag: 'BL-ATM01', nozzle: 'N1' } },

    /* ---- A-20 boiler / steam ---- */
    { lineNumber: 'L-1201-6-CS-150-FG', sizeIn: 6, material: 'CS', class: '150', service: 'Fuel gas', insulation: 'N', from: { tag: 'BL-2000', nozzle: 'N1' }, to: { tag: 'B-2001', nozzle: 'N2' } },
    { lineNumber: 'L-1202-6-CS-150-CON', sizeIn: 6, material: 'CS', class: '150', service: 'Condensate', insulation: 'N', from: { tag: 'BL-2103', nozzle: 'N1' }, to: { tag: 'V-2001', nozzle: 'N1' } },
    { lineNumber: 'L-1203-4-CS-150-DMW', sizeIn: 4, material: 'CS', class: '150', service: 'Demin water', insulation: 'N', from: { tag: 'BL-2201', nozzle: 'N1' }, to: { tag: 'V-2001', nozzle: 'N4' } },
    { lineNumber: 'L-1204-6-CS-300-BFW', sizeIn: 6, material: 'CS', class: '300', service: 'BFW', insulation: 'N', from: { tag: 'V-2001', nozzle: 'N2' }, to: { tag: 'P-2001', nozzle: 'N1' } },
    { lineNumber: 'L-1205-6-CS-300-BFW', sizeIn: 6, material: 'CS', class: '300', service: 'BFW', insulation: 'N', from: { tag: 'V-2001', nozzle: 'N2' }, to: { tag: 'P-2002', nozzle: 'N1' } },
    { lineNumber: 'L-1206-6-CS-300-BFW', sizeIn: 6, material: 'CS', class: '300', service: 'BFW', insulation: 'N', from: { tag: 'P-2001', nozzle: 'N2' }, to: { tag: 'B-2001', nozzle: 'N1' } },
    { lineNumber: 'L-1207-6-CS-300-BFW', sizeIn: 6, material: 'CS', class: '300', service: 'BFW', insulation: 'N', from: { tag: 'P-2002', nozzle: 'N2' }, to: { tag: 'B-2001', nozzle: 'N1' } },
    { lineNumber: 'L-1208-10-CS-600-HS', sizeIn: 10, material: 'CS', class: '600', service: 'HP steam', insulation: 'Y', from: { tag: 'B-2001', nozzle: 'N3' }, to: { tag: 'BL-2100', nozzle: 'N1' } },
    { lineNumber: 'L-1209-8-CS-600-HS', sizeIn: 8, material: 'CS', class: '600', service: 'HP steam', insulation: 'Y', from: { tag: 'BL-2100', nozzle: 'N2' }, to: { tag: 'BL-2101', nozzle: 'N1' } },
    { lineNumber: 'L-1211-8-CS-300-MS', sizeIn: 8, material: 'CS', class: '300', service: 'MP steam', insulation: 'Y', from: { tag: 'BL-2101', nozzle: 'N2' }, to: { tag: 'BL-2102', nozzle: 'N1' } },
    { lineNumber: 'L-1212-3-CS-150-LS', sizeIn: 3, material: 'CS', class: '150', service: 'LP steam', insulation: 'Y', from: { tag: 'BL-2102', nozzle: 'N2' }, to: { tag: 'V-2001', nozzle: 'N3' } },
    { lineNumber: 'L-1213-2-CS-600-BD', sizeIn: 2, material: 'CS', class: '600', service: 'Blowdown', insulation: 'N', from: { tag: 'B-2001', nozzle: 'N4' }, to: { tag: 'BD-2001', nozzle: 'N1' } },
    { lineNumber: 'L-1214-2-CS-150-ATM', sizeIn: 2, material: 'CS', class: '150', service: 'Flash steam vent', insulation: 'N', from: { tag: 'BD-2001', nozzle: 'N3' }, to: { tag: 'BL-ATM02', nozzle: 'N1' } },
    { lineNumber: 'L-1215-2-CS-150-ATM', sizeIn: 2, material: 'CS', class: '150', service: 'Vent', insulation: 'N', from: { tag: 'V-2001', nozzle: 'N5' }, to: { tag: 'BL-ATM02', nozzle: 'N1' } },
    { lineNumber: 'L-1216-4-CS-150-LS', sizeIn: 4, material: 'CS', class: '150', service: 'LP steam relief', insulation: 'Y', from: { tag: 'BL-2102', nozzle: 'N3' }, to: { tag: 'BL-ATM02', nozzle: 'N1' } },
    { lineNumber: 'L-1217-6-CS-600-HS', sizeIn: 6, material: 'CS', class: '600', service: 'HP steam relief', insulation: 'Y', from: { tag: 'BL-2100', nozzle: 'N3' }, to: { tag: 'BL-ATM02', nozzle: 'N1' } },
    { lineNumber: 'L-1218-6-CS-300-MS', sizeIn: 6, material: 'CS', class: '300', service: 'MP steam relief', insulation: 'Y', from: { tag: 'BL-2101', nozzle: 'N3' }, to: { tag: 'BL-ATM02', nozzle: 'N1' } },
    { lineNumber: 'L-1219-3-CS-150-BD', sizeIn: 3, material: 'CS', class: '150', service: 'Blowdown water', insulation: 'N', from: { tag: 'BD-2001', nozzle: 'N2' }, to: { tag: 'BL-2200', nozzle: 'N1' } },

    /* ---- A-30 water ---- */
    { lineNumber: 'L-1301-12-CS-150-RW', sizeIn: 12, material: 'CS', class: '150', service: 'Raw water', insulation: 'N', from: { tag: 'BL-3000', nozzle: 'N1' }, to: { tag: 'T-3001', nozzle: 'N1' } },
    { lineNumber: 'L-1302-10-CS-150-RW', sizeIn: 10, material: 'CS', class: '150', service: 'Raw water', insulation: 'N', from: { tag: 'T-3001', nozzle: 'N2' }, to: { tag: 'P-3001', nozzle: 'N1' } },
    { lineNumber: 'L-1303-10-CS-150-RW', sizeIn: 10, material: 'CS', class: '150', service: 'Raw water', insulation: 'N', from: { tag: 'T-3001', nozzle: 'N2' }, to: { tag: 'P-3002', nozzle: 'N1' } },
    { lineNumber: 'L-1304-8-CS-300-RW', sizeIn: 8, material: 'CS', class: '300', service: 'Raw water', insulation: 'N', from: { tag: 'P-3001', nozzle: 'N2' }, to: { tag: 'M-3001', nozzle: 'N1' } },
    { lineNumber: 'L-1305-8-CS-300-RW', sizeIn: 8, material: 'CS', class: '300', service: 'Raw water', insulation: 'N', from: { tag: 'P-3002', nozzle: 'N2' }, to: { tag: 'M-3001', nozzle: 'N1' } },
    { lineNumber: 'L-1306-8-CS-300-DMW', sizeIn: 8, material: 'CS', class: '300', service: 'Demin water', insulation: 'N', from: { tag: 'M-3001', nozzle: 'N2' }, to: { tag: 'T-3002', nozzle: 'N1' } },
    { lineNumber: 'L-1307-6-CS-300-DMW', sizeIn: 6, material: 'CS', class: '300', service: 'Demin water', insulation: 'N', from: { tag: 'T-3002', nozzle: 'N2' }, to: { tag: 'P-3003', nozzle: 'N1' } },
    { lineNumber: 'L-1308-6-CS-300-DMW', sizeIn: 6, material: 'CS', class: '300', service: 'Demin water', insulation: 'N', from: { tag: 'T-3002', nozzle: 'N2' }, to: { tag: 'P-3004', nozzle: 'N1' } },
    { lineNumber: 'L-1309-6-CS-300-DMW', sizeIn: 6, material: 'CS', class: '300', service: 'Demin water', insulation: 'N', from: { tag: 'P-3003', nozzle: 'N2' }, to: { tag: 'BL-3200', nozzle: 'N1' } },
    { lineNumber: 'L-1310-6-CS-300-DMW', sizeIn: 6, material: 'CS', class: '300', service: 'Demin water', insulation: 'N', from: { tag: 'P-3004', nozzle: 'N2' }, to: { tag: 'BL-3200', nozzle: 'N1' } },
    { lineNumber: 'L-1311-14-CS-150-CW', sizeIn: 14, material: 'CS', class: '150', service: 'Cooling water', insulation: 'N', from: { tag: 'CT-3001', nozzle: 'N1' }, to: { tag: 'P-3005', nozzle: 'N1' } },
    { lineNumber: 'L-1312-14-CS-150-CW', sizeIn: 14, material: 'CS', class: '150', service: 'Cooling water', insulation: 'N', from: { tag: 'CT-3001', nozzle: 'N1' }, to: { tag: 'P-3006', nozzle: 'N1' } },
    { lineNumber: 'L-1313-14-CS-150-CW', sizeIn: 14, material: 'CS', class: '150', service: 'Cooling water', insulation: 'N', from: { tag: 'P-3005', nozzle: 'N2' }, to: { tag: 'BL-3100', nozzle: 'N1' } },
    { lineNumber: 'L-1314-14-CS-150-CW', sizeIn: 14, material: 'CS', class: '150', service: 'Cooling water', insulation: 'N', from: { tag: 'P-3006', nozzle: 'N2' }, to: { tag: 'BL-3100', nozzle: 'N1' } },
    { lineNumber: 'L-1315-14-CS-150-CW', sizeIn: 14, material: 'CS', class: '150', service: 'Cooling water return', insulation: 'N', from: { tag: 'BL-3101', nozzle: 'N1' }, to: { tag: 'CT-3001', nozzle: 'N2' } },
    { lineNumber: 'L-1322-4-CS-150-RW', sizeIn: 4, material: 'CS', class: '150', service: 'Makeup water', insulation: 'N', from: { tag: 'T-3001', nozzle: 'N3' }, to: { tag: 'CT-3001', nozzle: 'N3' } },
    { lineNumber: 'L-1316-10-CS-150-FW', sizeIn: 10, material: 'CS', class: '150', service: 'Firewater', insulation: 'N', from: { tag: 'T-3003', nozzle: 'N1' }, to: { tag: 'P-3007', nozzle: 'N1' } },
    { lineNumber: 'L-1317-10-CS-150-FW', sizeIn: 10, material: 'CS', class: '150', service: 'Firewater', insulation: 'N', from: { tag: 'T-3003', nozzle: 'N1' }, to: { tag: 'P-3008', nozzle: 'N1' } },
    { lineNumber: 'L-1318-10-CS-150-FW', sizeIn: 10, material: 'CS', class: '150', service: 'Firewater', insulation: 'N', from: { tag: 'P-3007', nozzle: 'N2' }, to: { tag: 'BL-3300', nozzle: 'N1' } },
    { lineNumber: 'L-1319-10-CS-150-FW', sizeIn: 10, material: 'CS', class: '150', service: 'Firewater', insulation: 'N', from: { tag: 'P-3008', nozzle: 'N2' }, to: { tag: 'BL-3300', nozzle: 'N1' } },
    { lineNumber: 'L-1320-2-CS-150-FW', sizeIn: 2, material: 'CS', class: '150', service: 'Firewater', insulation: 'N', from: { tag: 'T-3003', nozzle: 'N2' }, to: { tag: 'P-3009', nozzle: 'N1' } },
    { lineNumber: 'L-1321-2-CS-150-FW', sizeIn: 2, material: 'CS', class: '150', service: 'Firewater', insulation: 'N', from: { tag: 'P-3009', nozzle: 'N2' }, to: { tag: 'BL-3300', nozzle: 'N1' } },
    { lineNumber: 'L-1325-3-CS-150-ATM', sizeIn: 3, material: 'CS', class: '150', service: 'Vent', insulation: 'N', from: { tag: 'T-3001', nozzle: 'N4' }, to: { tag: 'BL-ATM01', nozzle: 'N1' } },
    { lineNumber: 'L-1326-3-CS-150-ATM', sizeIn: 3, material: 'CS', class: '150', service: 'Vent', insulation: 'N', from: { tag: 'T-3002', nozzle: 'N3' }, to: { tag: 'BL-ATM01', nozzle: 'N1' } },
    { lineNumber: 'L-1327-4-CS-150-ATM', sizeIn: 4, material: 'CS', class: '150', service: 'Vent', insulation: 'N', from: { tag: 'T-3003', nozzle: 'N3' }, to: { tag: 'BL-ATM01', nozzle: 'N1' } },
    { lineNumber: 'L-1328-2-CS-300-ATM', sizeIn: 2, material: 'CS', class: '300', service: 'Vent', insulation: 'N', from: { tag: 'M-3001', nozzle: 'N3' }, to: { tag: 'BL-ATM01', nozzle: 'N1' } },
    { lineNumber: 'L-1329-4-CS-150-ATM', sizeIn: 4, material: 'CS', class: '150', service: 'Vent', insulation: 'N', from: { tag: 'CT-3001', nozzle: 'N4' }, to: { tag: 'BL-ATM01', nozzle: 'N1' } }
  ];

  /* Instruments (ISA-5.1 tags) */
  const instruments = [
    { tag: 'PIC-1001', loopId: 'PIC-1001', firstLetter: 'P', modifier: 'IC', description: 'Air receiver pressure control', location: 'local', connectedTo: { tag: 'V-1001' } },
    { tag: 'FIC-1001', loopId: 'FIC-1001', firstLetter: 'F', modifier: 'IC', description: 'Feed-air flow control', location: 'local', connectedTo: { tag: 'C-1001' } },
    { tag: 'TI-1001', loopId: 'TI-1001', firstLetter: 'T', modifier: 'I', description: 'Aftercooler outlet temperature indication', location: 'field', connectedTo: { tag: 'E-1001' } },
    { tag: 'AI-1001', loopId: 'AI-1001', firstLetter: 'A', modifier: 'I', description: 'N2 product purity analyzer (99.9 vol%)', location: 'local', connectedTo: { tag: 'PSA-1001' } },
    { tag: 'PIC-1002', loopId: 'PIC-1002', firstLetter: 'P', modifier: 'IC', description: 'N2 header pressure control', location: 'local', connectedTo: { tag: 'V-1002' } },
    { tag: 'LIC-1001', loopId: 'LIC-1001', firstLetter: 'L', modifier: 'IC', description: 'LIN storage tank level control', location: 'local', connectedTo: { tag: 'T-1001' } },
    { tag: 'LIC-2001', loopId: 'LIC-2001', firstLetter: 'L', modifier: 'IC', description: 'Deaerator level control', location: 'local', connectedTo: { tag: 'V-2001' } },
    { tag: 'PIC-2001', loopId: 'PIC-2001', firstLetter: 'P', modifier: 'IC', description: 'Deaerator pressure control (pegging steam)', location: 'local', connectedTo: { tag: 'V-2001' } },
    { tag: 'FIC-2001', loopId: 'FIC-2001', firstLetter: 'F', modifier: 'IC', description: 'BFW flow control to boiler drum', location: 'local', connectedTo: { tag: 'P-2001' } },
    { tag: 'LIC-2002', loopId: 'LIC-2002', firstLetter: 'L', modifier: 'IC', description: 'Boiler steam drum level control', location: 'local', connectedTo: { tag: 'B-2001' } },
    { tag: 'PIC-2002', loopId: 'PIC-2002', firstLetter: 'P', modifier: 'IC', description: 'Boiler steam drum pressure control', location: 'local', connectedTo: { tag: 'B-2001' } },
    { tag: 'TIC-2001', loopId: 'TIC-2001', firstLetter: 'T', modifier: 'IC', description: 'Main steam temperature control (desuperheat)', location: 'local', connectedTo: { tag: 'B-2001' } },
    { tag: 'FQ-2001', loopId: 'FQ-2001', firstLetter: 'F', modifier: 'Q', description: 'Continuous blowdown flow indication/totalization', location: 'field', connectedTo: { tag: 'BD-2001' } },
    { tag: 'PIC-2101', loopId: 'PIC-2101', firstLetter: 'P', modifier: 'IC', description: 'HP steam header pressure control', location: 'local', connectedTo: { tag: 'BL-2100' } },
    { tag: 'PIC-2102', loopId: 'PIC-2102', firstLetter: 'P', modifier: 'IC', description: 'MP steam header pressure control', location: 'local', connectedTo: { tag: 'BL-2101' } },
    { tag: 'LIC-3001', loopId: 'LIC-3001', firstLetter: 'L', modifier: 'IC', description: 'Raw water storage level control', location: 'local', connectedTo: { tag: 'T-3001' } },
    { tag: 'FIC-3001', loopId: 'FIC-3001', firstLetter: 'F', modifier: 'IC', description: 'Raw water transfer flow control', location: 'local', connectedTo: { tag: 'P-3001' } },
    { tag: 'AI-3001', loopId: 'AI-3001', firstLetter: 'A', modifier: 'I', description: 'Permeate conductivity analyzer (DM quality)', location: 'local', connectedTo: { tag: 'M-3001' } },
    { tag: 'LIC-3002', loopId: 'LIC-3002', firstLetter: 'L', modifier: 'IC', description: 'Demineralized water storage level control', location: 'local', connectedTo: { tag: 'T-3002' } },
    { tag: 'FIC-3002', loopId: 'FIC-3002', firstLetter: 'F', modifier: 'IC', description: 'BFW/DM makeup flow control to boiler area', location: 'local', connectedTo: { tag: 'P-3003' } },
    { tag: 'LIC-3003', loopId: 'LIC-3003', firstLetter: 'L', modifier: 'IC', description: 'Cooling tower basin level control', location: 'local', connectedTo: { tag: 'CT-3001' } },
    { tag: 'FIC-3003', loopId: 'FIC-3003', firstLetter: 'F', modifier: 'IC', description: 'Cooling tower makeup flow control', location: 'local', connectedTo: { tag: 'CT-3001' } },
    { tag: 'TIC-3001', loopId: 'TIC-3001', firstLetter: 'T', modifier: 'IC', description: 'Cooling water supply temperature control', location: 'local', connectedTo: { tag: 'CT-3001' } },
    { tag: 'PIC-3001', loopId: 'PIC-3001', firstLetter: 'P', modifier: 'IC', description: 'CW supply header pressure control', location: 'local', connectedTo: { tag: 'P-3005' } },
    { tag: 'LIC-3004', loopId: 'LIC-3004', firstLetter: 'L', modifier: 'IC', description: 'Firewater storage level control', location: 'local', connectedTo: { tag: 'T-3003' } },
    { tag: 'PIC-3002', loopId: 'PIC-3002', firstLetter: 'P', modifier: 'IC', description: 'Firewater ring main pressure control', location: 'local', connectedTo: { tag: 'P-3007' } }
  ];

  /* Valves tied to lines */
  const valves = [
    { tag: 'PV-1001', type: 'control', actuator: 'pneumatic-fc', lineNumber: 'L-1103-6-CS-300-IA' },
    { tag: 'FV-1001', type: 'control', actuator: 'pneumatic-fo', lineNumber: 'L-1108-4-SS-150-N2' },
    { tag: 'PV-1002', type: 'control', actuator: 'pneumatic-fc', lineNumber: 'L-1109-3-SS-150-N2' },
    { tag: 'LV-1001', type: 'control', actuator: 'pneumatic-fo', lineNumber: 'L-1110-3-SS-150-N2' },
    { tag: 'XV-1001', type: 'xv', actuator: 'solenoid', lineNumber: 'L-1109-3-SS-150-N2' },
    { tag: 'PSV-1001', type: 'psv', actuator: 'spring', setPressureBarg: 8.5, lineNumber: 'L-1115-2-CS-150-ATM' },
    { tag: 'PSV-1002', type: 'psv', actuator: 'spring', setPressureBarg: 7.5, lineNumber: 'L-1116-2-CS-150-ATM' },
    { tag: 'PSV-1003', type: 'psv', actuator: 'spring', setPressureBarg: 9.0, lineNumber: 'L-1117-2-SS-150-ATM' },
    { tag: 'PSV-1004', type: 'psv', actuator: 'spring', setPressureBarg: 6.0, lineNumber: 'L-1119-2-SS-150-ATM' },
    { tag: 'PSV-1005', type: 'psv', actuator: 'spring', setPressureBarg: 8.0, lineNumber: 'L-1118-2-SS-150-ATM' },
    { tag: 'PSV-1006', type: 'psv', actuator: 'spring', setPressureBarg: 7.0, lineNumber: 'L-1120-2-CS-150-ATM' },
    { tag: 'FV-2001', type: 'control', actuator: 'pneumatic-fc', lineNumber: 'L-1201-6-CS-150-FG' },
    { tag: 'XV-2001', type: 'xv', actuator: 'solenoid', lineNumber: 'L-1201-6-CS-150-FG' },
    { tag: 'LV-2001', type: 'control', actuator: 'pneumatic-fo', lineNumber: 'L-1203-4-CS-150-DMW' },
    { tag: 'FV-2002', type: 'control', actuator: 'pneumatic-fo', lineNumber: 'L-1206-6-CS-300-BFW' },
    { tag: 'PV-2101', type: 'control', actuator: 'pneumatic-fc', lineNumber: 'L-1209-8-CS-600-HS' },
    { tag: 'PV-2102', type: 'control', actuator: 'pneumatic-fc', lineNumber: 'L-1211-8-CS-300-MS' },
    { tag: 'PV-2103', type: 'control', actuator: 'pneumatic-fc', lineNumber: 'L-1212-3-CS-150-LS' },
    { tag: 'PSV-2001', type: 'psv', actuator: 'spring', setPressureBarg: 46.0, lineNumber: 'L-1208-10-CS-600-HS' },
    { tag: 'PSV-2002', type: 'psv', actuator: 'spring', setPressureBarg: 3.0, lineNumber: 'L-1215-2-CS-150-ATM' },
    { tag: 'PSV-2003', type: 'psv', actuator: 'spring', setPressureBarg: 4.5, lineNumber: 'L-1214-2-CS-150-ATM' },
    { tag: 'PSV-2004', type: 'psv', actuator: 'spring', setPressureBarg: 44.0, lineNumber: 'L-1217-6-CS-600-HS' },
    { tag: 'PSV-2005', type: 'psv', actuator: 'spring', setPressureBarg: 13.0, lineNumber: 'L-1218-6-CS-300-MS' },
    { tag: 'PSV-2006', type: 'psv', actuator: 'spring', setPressureBarg: 4.2, lineNumber: 'L-1216-4-CS-150-LS' },
    { tag: 'FV-3001', type: 'control', actuator: 'pneumatic-fo', lineNumber: 'L-1304-8-CS-300-RW' },
    { tag: 'LV-3001', type: 'control', actuator: 'pneumatic-fo', lineNumber: 'L-1306-8-CS-300-DMW' },
    { tag: 'FV-3002', type: 'control', actuator: 'pneumatic-fo', lineNumber: 'L-1309-6-CS-300-DMW' },
    { tag: 'FV-3003', type: 'control', actuator: 'pneumatic-fo', lineNumber: 'L-1322-4-CS-150-RW' },
    { tag: 'PV-3001', type: 'control', actuator: 'pneumatic-fc', lineNumber: 'L-1313-14-CS-150-CW' },
    { tag: 'PV-3002', type: 'control', actuator: 'pneumatic-fc', lineNumber: 'L-1318-10-CS-150-FW' },
    { tag: 'PSV-3901', type: 'psv', actuator: 'spring', setPressureBarg: 3.0, lineNumber: 'L-1325-3-CS-150-ATM' },
    { tag: 'PSV-3902', type: 'psv', actuator: 'spring', setPressureBarg: 3.5, lineNumber: 'L-1326-3-CS-150-ATM' },
    { tag: 'PSV-3903', type: 'psv', actuator: 'spring', setPressureBarg: 4.0, lineNumber: 'L-1327-4-CS-150-ATM' },
    { tag: 'PSV-3904', type: 'psv', actuator: 'spring', setPressureBarg: 8.0, lineNumber: 'L-1328-2-CS-300-ATM' },
    { tag: 'PSV-3905', type: 'psv', actuator: 'spring', setPressureBarg: 4.0, lineNumber: 'L-1329-4-CS-150-ATM' }
  ];

  return {
    project: {
      name: 'Utilities Area — Nitrogen, Boiler & Water Supply',
      number: 'PID-UTIL-2026-002',
      client: 'OmniEng Industrial Demo',
      location: 'Site A — Utilities Block',
      revision: '0',
      date: '2026-12-23',
      drawnBy: 'OmniEng PIDEngine',
      checkedBy: 'Mercury 3 High (production pipeline)',
      approvedBy: 'Pending review'
    },
    areas,
    lines,
    instruments,
    valves,
    controlLoops: [],
    options: { padInches: 0.25, gridMm: 10, showGrid: true }
  };
}

/* ------------------------------------------------------------------ */
/* Engineering calculations (production modules)                       */
/* ------------------------------------------------------------------ */
function runCalculations() {
  const results = {};

  /* 1. Nitrogen package (PSA + LIN backup) */
  results.nitrogen = InstrumentAirNitrogenSystems.sizeNitrogenPackage({
    lngTankBlanketingNm3H: 120,
    dryGasSealBufferNm3H: 60,
    flarePurgeNm3H: 40,
    intermittentPurgeNm3H: 500,
    storageAutonomyDays: 10
  });

  /* 2. Instrument air package (for receiver sizing) */
  results.instrumentAir = InstrumentAirNitrogenSystems.sizeAirPackage({
    continuousInstrumentAirNm3H: 600,
    intermittentInstrumentAirNm3H: 300,
    plantUtilityAirNm3H: 400,
    supplyPressureBarg: 7.5,
    minimumInstrumentPressureBarg: 4.5,
    holdupTimeMinutes: 20,
    dryerType: 'heatless'
  });

  /* 3. Steam & condensate network balance */
  results.steam = SteamCondensateBalance.evaluateNetworkBalance({
    producers: [
      { header: 'HP', flowKgH: 45000 }
    ],
    consumers: [
      { header: 'MP', flowKgH: 20000 },
      { header: 'LP', flowKgH: 6000 }
    ],
    boilerBlowdownPercent: 2.0,
    condensateReturnRatePercent: 80.0,
    throttleLetdownToDemand: true
  });

  /* 4. Water supply: DM (SWRO) + cooling tower + firewater */
  results.swro = WaterTreatmentSystems.sizeSwroDesalination({
    permeateFlowM3H: 15.0,
    seawaterSalinityTdsMgL: 38000,
    recoveryRatio: 0.42,
    feedPressureBarg: 65.0,
    erdEfficiency: 0.96
  });

  results.coolingTower = CoolingWaterSystems.evaluateCoolingTower({
    waterFlowM3H: 4000,
    hotWaterTempC: 40,
    coldWaterTempC: 30,
    wetBulbTempC: 26,
    cyclesOfConcentration: 4.0,
    liquidToGasRatio: 1.2,
    driftLossPercent: 0.005
  });

  results.firewater = WaterTreatmentSystems.sizeFirewaterPackage({
    maxSingleRiskDemandM3H: 960,
    autonomyHours: 4.0,
    ringMainPressureBarg: 10.5
  });

  /* 5. PSV sizing per API 520 (production engine) */
  const psvEngine = new PSVSizingEngine();
  results.psv = {
    airReceiver: psvEngine.sizeGasRelief({ massReliefRateKgH: 1744, setPressureKPaG: 8.5, temperatureK: 343, molecularWeight: 28.96, specificHeatRatio: 1.4 }),
    linTank: psvEngine.sizeGasRelief({ massReliefRateKgH: 900, setPressureKPaG: 6.0, temperatureK: 293, molecularWeight: 28.0, specificHeatRatio: 1.4 }),
    boilerDrum: psvEngine.sizeGasRelief({ massReliefRateKgH: 45000, setPressureKPaG: 46.0, temperatureK: 673, molecularWeight: 18.015, specificHeatRatio: 1.33 }),
    deaerator: psvEngine.sizeGasRelief({ massReliefRateKgH: 12000, setPressureKPaG: 3.0, temperatureK: 433, molecularWeight: 18.015, specificHeatRatio: 1.33 }),
    hpHeader: psvEngine.sizeGasRelief({ massReliefRateKgH: 45000, setPressureKPaG: 44.0, temperatureK: 673, molecularWeight: 18.015, specificHeatRatio: 1.33 }),
    mpHeader: psvEngine.sizeGasRelief({ massReliefRateKgH: 20000, setPressureKPaG: 13.0, temperatureK: 523, molecularWeight: 18.015, specificHeatRatio: 1.33 }),
    lpHeader: psvEngine.sizeGasRelief({ massReliefRateKgH: 15000, setPressureKPaG: 4.2, temperatureK: 433, molecularWeight: 18.015, specificHeatRatio: 1.33 }),
    rawWaterTank: psvEngine.sizeLiquidRelief({ volumetricFlowM3H: 5, setPressureKPaG: 3.0, densityKgM3: 1000 }),
    dmWaterTank: psvEngine.sizeLiquidRelief({ volumetricFlowM3H: 5, setPressureKPaG: 3.5, densityKgM3: 1000 }),
    firewaterTank: psvEngine.sizeLiquidRelief({ volumetricFlowM3H: 10, setPressureKPaG: 4.0, densityKgM3: 1000 })
  };

  /* 6. Mass-balance closure check (steam network) */
  const da = results.steam.deaeratorAndBfw;
  results.steamClosureCheck = {
    expected: da.totalBfwDemandKgH,
    resolved: da.condensateReturnedKgH + da.demineralizedWaterMakeupKgH + da.deaeratorPeggingSteamLPKgH,
    closes: Math.abs(da.totalBfwDemandKgH - (da.condensateReturnedKgH + da.demineralizedWaterMakeupKgH + da.deaeratorPeggingSteamLPKgH)) < 0.05
  };

  return results;
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */
function main() {
  fs.mkdirSync(path.join(OUT_DIR, 'sheets'), { recursive: true });
  const t0 = Date.now();

  const config = buildUtilitiesConfig();
  const engine = new PIDEngine();
  const pid = engine.createPID(config);
  const elapsedMs = Date.now() - t0;

  const calc = runCalculations();
  const equipmentCount = config.areas.reduce((n, a) => n + a.equipment.length, 0);

  const steam = calc.steam;
  const da = steam.deaeratorAndBfw;
  const n2 = calc.nitrogen;
  const ia = calc.instrumentAir;
  const swro = calc.swro;
  const ct = calc.coolingTower;
  const fw = calc.firewater;

  const psvRows = Object.entries(calc.psv).map(([k, v]) => {
    const ori = v.selectedOrifice;
    return `| ${k} | ${v.service} | ${(v.relievingPressureBarA || v.differentialPressureKPa || 0).toFixed(2)} | ${v.requiredAreaMm2.toFixed(1)} | ${ori.letter} (${ori.areaMm2} mm²) | ${v.marginPercent.toFixed(1)}% |`;
  }).join('\n');

  const report = [
    '# Utilities Area P&ID — Nitrogen, Boiler & Water Supply',
    '',
    'Generated with the production `PIDEngine` (`src/core/plant/pid_engine.js`) and the',
    'production utilities sizing modules (steam/condensate balance, nitrogen package,',
    'water treatment, cooling tower, API 520 PSV sizing). Nothing is mocked; every number',
    'below is measured from this run.',
    '',
    '## Run summary',
    '',
    `- Project: ${config.project.name} (${config.project.number}, rev ${config.project.revision})`,
    `- Generated: ${config.project.date}`,
    `- Elapsed (layout+render): ${elapsedMs} ms`,
    `- P&ID success: ${pid.success}`,
    `- Sheets: ${pid.sheets.length} (${pid.sheets[0].format}, ${pid.sheets[0].widthMm} x ${pid.sheets[0].heightMm} mm, scale ${pid.sheets[0].scale})`,
    `- Areas: ${config.areas.map((a) => `${a.id} ${a.name}`).join(' | ')}`,
    `- Equipment symbols: ${equipmentCount}`,
    `- Piping lines: ${config.lines.length}`,
    `- Instrument loops/tags: ${config.instruments.length}`,
    `- Valves (control/PSV/XV): ${config.valves.length}`,
    `- Validation errors: ${pid.validation.errors.length}`,
    `- Validation warnings: ${pid.validation.warnings.length}`,
    '',
    '## Validation report (from engine)',
    '',
    '```json',
    JSON.stringify(pid.validation, null, 2),
    '```',
    '',
    '## 1. Nitrogen Generation & Distribution',
    '',
    `- Continuous demand: ${n2.continuousDemandNm3H} Nm³/h (tank blanketing 120, seal buffer 60, flare purge 40)`,
    `- Peak demand (incl. intermittent purge): ${n2.peakDemandNm3H} Nm³/h`,
    `- Technology: ${n2.generationTechnology}; purity ${n2.productPurity}`,
    `- PSA feed-air requirement: ${n2.feedAirRequiredNm3H} Nm³/h (2.1 x product)`,
    `- LIN backup: ${n2.liquidNitrogenBackup.cryogenicTankVolumeM3} m³ liquid (${n2.liquidNitrogenBackup.autonomyDays} days autonomy, ${n2.liquidNitrogenBackup.totalEquivalentGasNm3} Nm³ gas equivalent)`,
    `- Vaporizers: ${n2.liquidNitrogenBackup.ambientAirVaporizers}`,
    `- Instrument air: net ${ia.demandSummary.netDryAirDeliveredNm3H} Nm³/h; receiver ${ia.receiverVessel.calculatedVolumeM3} m³ (${ia.receiverVessel.holdupTimeMinutes} min ride-through at ${ia.receiverVessel.normalHeaderPressureBarg} barg, min ${ia.receiverVessel.minimumOperatingPressureBarg} barg)`,
    `- Feed-air compressor: ${ia.compressor.totalAirDeliveryNm3H} Nm³/h, ${ia.compressor.freeAirDeliveryM3Min} m³/min FAD, ~${ia.compressor.estimatedShaftPowerKW} kW shaft, motor ${ia.compressor.recommendedMotorRatingKW} kW`,
    '',
    '## 2. Boiler & Steam Balance (multi-pressure)',
    '',
    `| Header | P (barg) | T (C) | Generation (kg/h) | User demand (kg/h) | Net balance (kg/h) |`,
    `|---|---|---|---|---|---|`,
    `| HP | 42.0 | 400 | ${steam.headers.HP.generationKgH} | ${steam.headers.HP.userDemandKgH} | ${steam.headers.HP.netBalanceKgH} |`,
    `| MP | 12.0 | 250 | ${steam.headers.MP.generationKgH} | ${steam.headers.MP.userDemandKgH} | ${steam.headers.MP.netBalanceKgH} |`,
    `| LP | 3.5 | 160 | ${steam.headers.LP.generationKgH} | ${steam.headers.LP.userDemandKgH} | ${steam.headers.LP.netBalanceKgH} |`,
    '',
    `- Total steam generated: ${da.totalSteamGeneratedKgH} kg/h`,
    `- Continuous blowdown: ${da.boilerBlowdownKgH} kg/h (2.0%)`,
    `- Desuperheater spray water: ${da.desuperheaterSprayWaterKgH} kg/h`,
    `- BFW demand: ${da.totalBfwDemandKgH} kg/h`,
    `- Condensate returned: ${da.condensateReturnedKgH} kg/h (80%)`,
    `- Demineralized water makeup: ${da.demineralizedWaterMakeupKgH} kg/h`,
    `- Deaerator pegging steam: ${da.deaeratorPeggingSteamLPKgH} kg/h (${da.deaeratorOperatingTempC} C, ${da.deaeratorOperatingPressureBarg} barg, O2 ${da.dissolvedOxygenSpecPpb})`,
    '',
    '### Mass-balance closure check',
    '',
    `- BFW demand = condensate + DM makeup + DA pegging steam: ${da.totalBfwDemandKgH} = ${da.condensateReturnedKgH} + ${da.demineralizedWaterMakeupKgH} + ${da.deaeratorPeggingSteamLPKgH} -> closes: ${calc.steamClosureCheck.closes}`,
    '',
    '### PRDS letdown stations',
    '',
    '| Station | Inlet (kg/h) | Spray water (kg/h) | Outlet (kg/h) |',
    '|---|---|---|---|',
    `| ${steam.prdsLetdownStations[0].tag} | ${steam.prdsLetdownStations[0].inletSteamKgH} | ${steam.prdsLetdownStations[0].sprayWaterKgH} | ${steam.prdsLetdownStations[0].outletSteamKgH} |`,
    `| ${steam.prdsLetdownStations[1].tag} | ${steam.prdsLetdownStations[1].inletSteamKgH} | ${steam.prdsLetdownStations[1].sprayWaterKgH} | ${steam.prdsLetdownStations[1].outletSteamKgH} |`,
    '',
    '## 3. Water Supply & Treatment',
    '',
    '### Demineralization (SWRO + EDI)',
    '',
    `- Permeate (DM) production: ${swro.permeateFlowM3H} m³/h at ${swro.recoveryPercent}% recovery`,
    `- Feed flow: ${swro.feedFlowM3H} m³/h; concentrate brine: ${swro.brineConcentrateFlowM3H} m³/h`,
    `- Feed TDS ${swro.waterQuality.feedTdsMgL} mg/L; permeate ${swro.waterQuality.permeateTdsMgL} mg/L; brine ${swro.waterQuality.brineTdsMgL} mg/L`,
    `- DM/BFW quality: ${swro.waterQuality.deminBfwConductivityUSCm}, silica ${swro.waterQuality.deminSilicaPpb}`,
    `- Energy: HP pump gross ${swro.energyBalance.grossHpPumpPowerKW} kW, ERD recovery ${swro.energyBalance.erdPowerSavingsKW} kW, net ${swro.energyBalance.netOperatingPowerKW} kW (${swro.energyBalance.specificEnergyConsumptionKWhM3} kWh/m³)`,
    '',
    '### Cooling tower (Merkel rating + water balance)',
    '',
    `- Circulation: ${ct.circulatingWaterFlowM3H} m³/h; range ${ct.rangeC} C, approach ${ct.approachC} C`,
    `- Heat duty: ${ct.heatDutyMW} MW; Merkel number KaV/L = ${ct.merkelNumber}; L/G = ${ct.liquidToGasRatio}`,
    `- Evaporation ${ct.waterBalance.evaporationLossM3H} m³/h, drift ${ct.waterBalance.driftLossM3H} m³/h, blowdown ${ct.waterBalance.blowdownM3H} m³/h`,
    `- Makeup water required: ${ct.waterBalance.makeupWaterRequiredM3H} m³/h (COC ${ct.waterBalance.cyclesOfConcentration})`,
    `- Fan power ${ct.powerConsumption.totalFanPowerKW} kW; circulation pumps ${ct.powerConsumption.circulatingPumpPowerKW} kW`,
    '',
    '### Firewater (NFPA 20)',
    '',
    `- Worst-case demand: ${fw.designBasis.peakFirewaterDemandM3H} m³/h for ${fw.designBasis.autonomyDurationHours} h`,
    `- Storage: ${fw.reservoirStorage.totalDedicatedVolumeM3} m³ (${fw.reservoirStorage.tanksConfiguration})`,
    `- Pumps: electric ${fw.pumpStationConfiguration.mainElectricFirePump.motorRatingKW} kW, diesel ${fw.pumpStationConfiguration.backupDieselFirePump.engineRatingKW} kW, jockey ${fw.pumpStationConfiguration.jockeyPressureMaintenancePump.motorRatingKW} kW @ ${fw.designBasis.ringMainDesignPressureBarg} barg`,
    '',
    '## 4. PSV Sizing (API 520 Part I, production engine)',
    '',
    '| Tag | Service | Relieving P (bar a) | Required area (mm²) | API 526 orifice | Margin |',
    '|---|---|---|---|---|---|',
    psvRows,
    '',
    '## Equipment / line / instrument / valve schedules',
    '',
    'See the CSV schedules in this folder (equipment, lines, instruments, valves, control loops).',
    ''
  ].join('\n');

  const scheduleCsv = engine.vectorizeSchedule(pid.schedule);

  fs.writeFileSync(path.join(OUT_DIR, 'utilities_pid_validation.json'), JSON.stringify(pid.validation, null, 2), 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, 'utilities_pid_report.md'), report, 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, 'utilities_pid_equipment.csv'), scheduleCsv.equipmentCsv, 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, 'utilities_pid_lines.csv'), scheduleCsv.linesCsv, 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, 'utilities_pid_instruments.csv'), scheduleCsv.instrumentsCsv, 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, 'utilities_pid_valves.csv'), scheduleCsv.valvesCsv, 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, 'utilities_pid_control_loops.csv'), scheduleCsv.loopsCsv, 'utf8');

  pid.sheets.forEach((sheet, i) => {
    const area = config.areas[i];
    fs.writeFileSync(path.join(OUT_DIR, 'sheets', `sheet${i + 1}_${area.id.toLowerCase()}.svg`), sheet.svg, 'utf8');
  });
  fs.writeFileSync(path.join(OUT_DIR, 'utilities_pid_sheet1.svg'), pid.sheets[0].svg, 'utf8');

  console.log(report);
  console.log('Evidence written to:');
  console.log(`  - ${path.join(OUT_DIR, 'utilities_pid_report.md')}`);
  console.log(`  - ${path.join(OUT_DIR, 'utilities_pid_validation.json')}`);
  console.log(`  - ${path.join(OUT_DIR, 'utilities_pid_sheet1.svg')} (A-10)`);
  console.log('  - sheets/sheet1_a10.svg, sheets/sheet2_a20.svg, sheets/sheet3_a30.svg');

  if (!pid.success || pid.validation.errors.length > 0) {
    process.exitCode = 1;
  }
}

module.exports = { buildUtilitiesConfig, runCalculations, main };

if (require.main === module) {
  main();
}
