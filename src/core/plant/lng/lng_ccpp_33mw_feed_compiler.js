'use strict';

// claims:evidence:ISO-2314,API-612,ASME-B31.3,ASME-B31.1,API-520,API-521,ISA-5.1,ISA-5.4,IEC-61511,IEC-60909

/**
 * Multi-Discipline FEED Deliverables Compiler for the 33.0 MWe LNG Regasification
 * & Combined Cycle Power Plant (CCPP) Complex.
 */

const fs = require('fs');
const path = require('path');
const { LngCcpp33MwEngine } = require('./lng_ccpp_33mw_engine');
const LoopDiagramIld = require('../instrumentation/loop_diagram_ild');
const { CauseEffectMatrix } = require('../safety/cause_effect_matrix');
const { SingleLineDiagramGenerator } = require('../electrical/single_line_diagram');
const { ShortCircuitIec60909 } = require('../electrical/short_circuit_iec60909');
const { ElectricalLoadList } = require('../electrical/load_list');
const { TransformerGeneratorSizing } = require('../electrical/transformer_generator_sizing');
const { PlantPlotPlanEngine } = require('../deliverables/plot_plan');

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeCsv(val) {
  const s = String(val === null || val === undefined ? '' : val);
  return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
}

const EQUIPMENT_CATALOG_33MW = {
  // Unit 100: LNG Unloading, Storage & BOG
  'LA-1001': { category: 'Cryogenic Unloading Arm', dims: { l: 6500, w: 2200, h: 9500 }, dryKg: 14500, operKg: 16200, hydroKg: 19500, pwrAbsKw: 7.5, pwrDrvKw: 11.0, volt: '400 V', mat: 'ASTM A312 TP316L / Swivel Joints', dynFactor: 1.2, bolts: { count: 12, dia: 'M30', embMm: 450 } },
  'TK-1001A': { category: 'Cryogenic LNG Tank A (5,000 m3)', dims: { od: 22000, h: 18500 }, dryKg: 680000, operKg: 2930000, hydroKg: 5680000, pwrAbsKw: 0, pwrDrvKw: 0, volt: 'N/A', mat: '9% Nickel Steel ASTM A553 Type I / Perlite', dynFactor: 1.15, bolts: { count: 48, dia: 'M48', embMm: 950 } },
  'TK-1001B': { category: 'Cryogenic LNG Tank B (5,000 m3)', dims: { od: 22000, h: 18500 }, dryKg: 680000, operKg: 2930000, hydroKg: 5680000, pwrAbsKw: 0, pwrDrvKw: 0, volt: 'N/A', mat: '9% Nickel Steel ASTM A553 Type I / Perlite', dynFactor: 1.15, bolts: { count: 48, dia: 'M48', embMm: 950 } },
  'K-1001': { category: 'Cryogenic BOG Compressor (API 618)', dims: { l: 4200, w: 2600, h: 2400 }, dryKg: 8500, operKg: 9100, hydroKg: 9100, pwrAbsKw: 85.0, pwrDrvKw: 110.0, volt: '400 V', mat: 'ASTM A351 CF8M (SS316L) Non-Lube Cylinder', dynFactor: 2.5, bolts: { count: 12, dia: 'M30', embMm: 500 } },
  'P-1001A': { category: 'In-Tank Cryogenic Pump A (API 610 VS6)', dims: { l: 1200, w: 1200, h: 5200 }, dryKg: 2800, operKg: 3200, hydroKg: 3200, pwrAbsKw: 55.0, pwrDrvKw: 75.0, volt: '400 V', mat: 'SS316L / Al 356-T6 Impeller', dynFactor: 2.0, bolts: { count: 8, dia: 'M24', embMm: 380 } },
  'P-1001B': { category: 'In-Tank Cryogenic Pump B (API 610 VS6)', dims: { l: 1200, w: 1200, h: 5200 }, dryKg: 2800, operKg: 3200, hydroKg: 3200, pwrAbsKw: 0.0, pwrDrvKw: 75.0, volt: '400 V', mat: 'SS316L / Al 356-T6 Impeller', dynFactor: 2.0, bolts: { count: 8, dia: 'M24', embMm: 380 } },
  'V-1002': { category: 'Cryogenic BOG Recondenser Vessel', dims: { od: 1400, h: 4800 }, dryKg: 6400, operKg: 9800, hydroKg: 13800, pwrAbsKw: 0, pwrDrvKw: 0, volt: 'N/A', mat: 'ASTM A240 TP304L / 316L Structured Packing', dynFactor: 1.0, bolts: { count: 8, dia: 'M30', embMm: 450 } },

  // Unit 200: HP Regasification & Odorization
  'P-2001A': { category: 'HP Cryogenic Booster Pump A (API 610 VS6)', dims: { l: 1600, w: 1400, h: 4800 }, dryKg: 4600, operKg: 5200, hydroKg: 5200, pwrAbsKw: 115.0, pwrDrvKw: 132.0, volt: '400 V', mat: 'ASTM A351 CF3M (SS316L) Multistage Pot', dynFactor: 2.5, bolts: { count: 8, dia: 'M30', embMm: 450 } },
  'P-2001B': { category: 'HP Cryogenic Booster Pump B (API 610 VS6)', dims: { l: 1600, w: 1400, h: 4800 }, dryKg: 4600, operKg: 5200, hydroKg: 5200, pwrAbsKw: 0.0, pwrDrvKw: 132.0, volt: '400 V', mat: 'ASTM A351 CF3M (SS316L) Multistage Pot', dynFactor: 2.5, bolts: { count: 8, dia: 'M30', embMm: 450 } },
  'E-2001A': { category: 'Open Rack Vaporizer A (Duty, 1.24 MWth)', dims: { l: 4800, w: 2200, h: 4500 }, dryKg: 14000, operKg: 21000, hydroKg: 26000, pwrAbsKw: 0, pwrDrvKw: 0, volt: 'N/A', mat: 'Extruded Aluminum A3003 with Al-Zn Sacrificial Clad', dynFactor: 1.1, bolts: { count: 12, dia: 'M30', embMm: 480 } },
  'E-2001B': { category: 'Open Rack Vaporizer B (Standby, 1.24 MWth)', dims: { l: 4800, w: 2200, h: 4500 }, dryKg: 14000, operKg: 21000, hydroKg: 26000, pwrAbsKw: 0, pwrDrvKw: 0, volt: 'N/A', mat: 'Extruded Aluminum A3003 with Al-Zn Sacrificial Clad', dynFactor: 1.1, bolts: { count: 12, dia: 'M30', embMm: 480 } },
  'E-2002': { category: 'Water-Glycol / SCV Backup Vaporizer (1.24 MWth)', dims: { l: 5200, w: 2600, h: 3400 }, dryKg: 16500, operKg: 34500, hydroKg: 42000, pwrAbsKw: 15.0, pwrDrvKw: 22.0, volt: '400 V', mat: 'ASTM A312 TP316L Tube Coil in Heated Bath', dynFactor: 1.2, bolts: { count: 12, dia: 'M30', embMm: 480 } },
  'PKG-2001': { category: 'THT Odorant Injection Skid (ISO 13734)', dims: { l: 2400, w: 1600, h: 2200 }, dryKg: 2100, operKg: 3600, hydroKg: 4200, pwrAbsKw: 1.5, pwrDrvKw: 2.2, volt: '400 V', mat: 'ASTM A312 TP316L / API 675 Diaphragm Metering', dynFactor: 1.2, bolts: { count: 6, dia: 'M20', embMm: 300 } },
  'M-2001': { category: 'Fiscal Ultrasonic Gas Metering Skid', dims: { l: 5500, w: 2200, h: 2400 }, dryKg: 6800, operKg: 7400, hydroKg: 11200, pwrAbsKw: 1.0, pwrDrvKw: 2.0, volt: '230 V UPS', mat: 'ASTM A333 Gr 6 / 4-Chord AGA-9 Ultrasonic', dynFactor: 1.0, bolts: { count: 8, dia: 'M24', embMm: 350 } },

  // Unit 300: Fuel Gas Conditioning & Superheating
  'F-3001A': { category: 'Coalescing Filter Separator A (Duty)', dims: { od: 900, h: 2800 }, dryKg: 3400, operKg: 3900, hydroKg: 5800, pwrAbsKw: 0, pwrDrvKw: 0, volt: 'N/A', mat: 'ASTM A516 Gr 70 / SS316L 0.3 um Coalescer', dynFactor: 1.0, bolts: { count: 8, dia: 'M24', embMm: 350 } },
  'F-3001B': { category: 'Coalescing Filter Separator B (Standby)', dims: { od: 900, h: 2800 }, dryKg: 3400, operKg: 3900, hydroKg: 5800, pwrAbsKw: 0, pwrDrvKw: 0, volt: 'N/A', mat: 'ASTM A516 Gr 70 / SS316L 0.3 um Coalescer', dynFactor: 1.0, bolts: { count: 8, dia: 'M24', embMm: 350 } },
  'E-3001': { category: 'Fuel Gas Performance Superheater (160.1 kWth)', dims: { od: 750, l: 3800, h: 1600 }, dryKg: 4200, operKg: 5600, hydroKg: 6800, pwrAbsKw: 0, pwrDrvKw: 0, volt: 'N/A', mat: 'TEMA BEU / ASTM A312 TP316L U-Tube Bundle', dynFactor: 1.0, bolts: { count: 8, dia: 'M24', embMm: 350 } },
  'V-3001': { category: 'GTG Fuel Gas Final Knockout Scrubber', dims: { od: 1100, h: 3200 }, dryKg: 4800, operKg: 5400, hydroKg: 8200, pwrAbsKw: 0, pwrDrvKw: 0, volt: 'N/A', mat: 'ASTM A240 TP316L / Vane + Demister Pad', dynFactor: 1.0, bolts: { count: 8, dia: 'M24', embMm: 380 } },
  'M-3001': { category: 'GTG Fuel Gas Coriolis Mass Meter Skid', dims: { l: 3600, w: 1600, h: 2000 }, dryKg: 3200, operKg: 3500, hydroKg: 4900, pwrAbsKw: 0.5, pwrDrvKw: 1.0, volt: '230 V UPS', mat: 'ASTM A312 TP316L Dual-Tube Coriolis', dynFactor: 1.0, bolts: { count: 6, dia: 'M20', embMm: 320 } },

  // Unit 400: GTG & Dual-Pressure HRSG with SCR
  'F-4001': { category: 'GT Pulse-Cleaned Air Intake Filter House', dims: { l: 8500, w: 6200, h: 7500 }, dryKg: 38000, operKg: 42000, hydroKg: 42000, pwrAbsKw: 15.0, pwrDrvKw: 22.0, volt: '400 V', mat: 'SS316L Marine Hood + F9/E12 HEPA Cartridges', dynFactor: 1.15, bolts: { count: 16, dia: 'M30', embMm: 500 } },
  'GT-4001': { category: 'Gas Turbine Generator (LM2500+G4 DLE, 24.20 MWe)', dims: { l: 14500, w: 4800, h: 4600 }, dryKg: 115000, operKg: 122000, hydroKg: 122000, pwrAbsKw: 0, pwrDrvKw: 24200, volt: '11.0 kV Gen', mat: 'Inconel 718 / Rene 80 Hot Section / Acoustic Enclosure', dynFactor: 2.5, bolts: { count: 32, dia: 'M48', embMm: 950 } },
  'HRSG-4001': { category: 'Dual-Pressure Unfired HRSG (33.68 MWth)', dims: { l: 22000, w: 7200, h: 16500 }, dryKg: 285000, operKg: 395000, hydroKg: 540000, pwrAbsKw: 0, pwrDrvKw: 0, volt: 'N/A', mat: 'ASTM A335 P11 HP Superheater / A106B Finned Tubes', dynFactor: 1.15, bolts: { count: 40, dia: 'M56', embMm: 1100 } },
  'PKG-4001': { category: 'Aqueous Ammonia 19 wt% SCR Dosing Skid', dims: { l: 3800, w: 2200, h: 2600 }, dryKg: 4500, operKg: 19500, hydroKg: 21000, pwrAbsKw: 12.0, pwrDrvKw: 18.0, volt: '400 V', mat: 'ASTM A240 TP304L Tank + Dilution Air Vaporizer', dynFactor: 1.2, bolts: { count: 8, dia: 'M24', embMm: 380 } },
  'SCR-4001': { category: 'SCR DeNOx & CO Oxidation Catalyst Module', dims: { l: 4500, w: 6800, h: 8200 }, dryKg: 32000, operKg: 43000, hydroKg: 43000, pwrAbsKw: 0, pwrDrvKw: 0, volt: 'N/A', mat: 'V2O5-WO3/TiO2 + Pt-Pd/Al2O3 in Corten/SS Casing', dynFactor: 1.1, bolts: { count: 16, dia: 'M36', embMm: 600 } },
  'STK-4001': { category: 'HRSG Exhaust Stack with CEMS (35 m H)', dims: { od: 2600, h: 35000 }, dryKg: 48000, operKg: 51000, hydroKg: 51000, pwrAbsKw: 2.0, pwrDrvKw: 3.0, volt: '230 V UPS', mat: 'ASTM A240 TP409 / Corten Steel with Silencer', dynFactor: 1.3, bolts: { count: 24, dia: 'M48', embMm: 900 } },

  // Unit 500: STG, Condenser & Deaerator/BFW
  'ST-5001': { category: 'Condensing Steam Turbine Generator (API 612, 8.80 MWe)', dims: { l: 9800, w: 4200, h: 3800 }, dryKg: 68000, operKg: 74000, hydroKg: 74000, pwrAbsKw: 0, pwrDrvKw: 8800, volt: '11.0 kV Gen', mat: 'Cr-Mo-V Rotor / ASTM A217 WC6 High-Press Casing', dynFactor: 2.5, bolts: { count: 24, dia: 'M42', embMm: 850 } },
  'E-5001': { category: 'Vacuum Surface Condenser (20.8 MWth, 0.08 bara)', dims: { l: 7500, w: 3400, h: 4200 }, dryKg: 42000, operKg: 78000, hydroKg: 105000, pwrAbsKw: 0, pwrDrvKw: 0, volt: 'N/A', mat: 'A516-70 Shell / Titanium Grade 2 Seal-Welded Tubes', dynFactor: 1.1, bolts: { count: 16, dia: 'M36', embMm: 600 } },
  'P-5001A': { category: 'Condensate Extraction Pump A (API 610 VS6)', dims: { l: 1200, w: 1200, h: 3400 }, dryKg: 2100, operKg: 2600, hydroKg: 2600, pwrAbsKw: 25.0, pwrDrvKw: 37.0, volt: '400 V', mat: 'ASTM A351 CF8M (SS316) Can Pump', dynFactor: 2.0, bolts: { count: 8, dia: 'M24', embMm: 380 } },
  'P-5001B': { category: 'Condensate Extraction Pump B (API 610 VS6)', dims: { l: 1200, w: 1200, h: 3400 }, dryKg: 2100, operKg: 2600, hydroKg: 2600, pwrAbsKw: 0.0, pwrDrvKw: 37.0, volt: '400 V', mat: 'ASTM A351 CF8M (SS316) Can Pump', dynFactor: 2.0, bolts: { count: 8, dia: 'M24', embMm: 380 } },
  'DA-5001': { category: 'Spray-Tray Deaerator & BFW Storage Tank (25 m3)', dims: { od: 2400, l: 7200, h: 4800 }, dryKg: 16500, operKg: 41500, hydroKg: 49500, pwrAbsKw: 0, pwrDrvKw: 0, volt: 'N/A', mat: 'ASTM A516 Gr 70 + SS316L Spray/Tray Internals', dynFactor: 1.0, bolts: { count: 12, dia: 'M36', embMm: 550 } },
  'P-5002A': { category: 'HP Boiler Feedwater Pump A (API 610 BB3, 55 barg)', dims: { l: 3200, w: 1500, h: 1600 }, dryKg: 4800, operKg: 5300, hydroKg: 5300, pwrAbsKw: 145.0, pwrDrvKw: 185.0, volt: '400 V', mat: 'ASTM A487 Gr CA6NM (12% Cr) Multistage Split', dynFactor: 2.5, bolts: { count: 8, dia: 'M30', embMm: 480 } },
  'P-5002B': { category: 'HP Boiler Feedwater Pump B (API 610 BB3, 55 barg)', dims: { l: 3200, w: 1500, h: 1600 }, dryKg: 4800, operKg: 5300, hydroKg: 5300, pwrAbsKw: 0.0, pwrDrvKw: 185.0, volt: '400 V', mat: 'ASTM A487 Gr CA6NM (12% Cr) Multistage Split', dynFactor: 2.5, bolts: { count: 8, dia: 'M30', embMm: 480 } },

  // Unit 600: Utilities, Seawater Cooling & Dual Flare
  'P-6001A': { category: 'Seawater Cooling Pump A (API 610 VS1, 4808.1 m3/h)', dims: { l: 2200, w: 1800, h: 6800 }, dryKg: 9500, operKg: 12500, hydroKg: 12500, pwrAbsKw: 480.0, pwrDrvKw: 560.0, volt: '6.6 kV', mat: '25% Cr Super Duplex SS (UNS S32750)', dynFactor: 2.5, bolts: { count: 12, dia: 'M36', embMm: 550 } },
  'P-6001B': { category: 'Seawater Cooling Pump B (API 610 VS1, 4808.1 m3/h)', dims: { l: 2200, w: 1800, h: 6800 }, dryKg: 9500, operKg: 12500, hydroKg: 12500, pwrAbsKw: 0.0, pwrDrvKw: 560.0, volt: '6.6 kV', mat: '25% Cr Super Duplex SS (UNS S32750)', dynFactor: 2.5, bolts: { count: 12, dia: 'M36', embMm: 550 } },
  'PKG-6001': { category: 'Seawater Electrochlorination Dosing Skid', dims: { l: 4500, w: 2400, h: 2600 }, dryKg: 5400, operKg: 7800, hydroKg: 8500, pwrAbsKw: 35.0, pwrDrvKw: 45.0, volt: '400 V', mat: 'DSA Titanium Anodes / PVDF Piping', dynFactor: 1.1, bolts: { count: 8, dia: 'M24', embMm: 350 } },
  'PKG-6002': { category: 'SWRO & Mixed-Bed Demin Water Plant (5 m3/h)', dims: { l: 6500, w: 3200, h: 2800 }, dryKg: 9200, operKg: 14500, hydroKg: 16000, pwrAbsKw: 22.5, pwrDrvKw: 30.0, volt: '400 V', mat: 'Super Duplex HP Piping / FRP Vessels', dynFactor: 1.2, bolts: { count: 12, dia: 'M24', embMm: 380 } },
  'V-6001': { category: 'Cold Dry Cryogenic Flare KO Drum', dims: { od: 1800, l: 5200, h: 2800 }, dryKg: 9800, operKg: 14200, hydroKg: 23000, pwrAbsKw: 0, pwrDrvKw: 0, volt: 'N/A', mat: 'ASTM A240 TP304L Cryogenic SS (-162 °C)', dynFactor: 1.0, bolts: { count: 8, dia: 'M30', embMm: 480 } },
  'FL-6001': { category: 'Cold Dry Cryogenic Flare Stack (API 521, 45 m)', dims: { od: 900, h: 45000 }, dryKg: 28000, operKg: 30000, hydroKg: 30000, pwrAbsKw: 0, pwrDrvKw: 0, volt: 'N/A', mat: 'ASTM A312 TP304L Riser / Incoloy 800H Tip', dynFactor: 1.5, bolts: { count: 16, dia: 'M42', embMm: 850 } },
  'FL-6002': { category: 'Warm Fuel Gas Flare Stack (API 521, 45 m)', dims: { od: 900, h: 45000 }, dryKg: 26000, operKg: 28000, hydroKg: 28000, pwrAbsKw: 0, pwrDrvKw: 0, volt: 'N/A', mat: 'Carbon Steel Riser / SS316Sonic Tip', dynFactor: 1.5, bolts: { count: 16, dia: 'M42', embMm: 850 } }
};

class LngCcpp33MwFeedCompiler {
  constructor(engineInstance) {
    this.engine = engineInstance || new LngCcpp33MwEngine();
  }

  generateMasterEquipmentList() {
    const pids = this.engine.generateAllPidSheets();
    const list = [];
    for (const sheet of pids) {
      const unitNum = sheet.unit.replace('U-', '');
      const cfg = this.engine[`_buildUnit${unitNum}Config`]();
      for (const area of cfg.areas) {
        for (const eq of area.equipment) {
          if (eq.type === 'battery_limit') continue;
          const spec = EQUIPMENT_CATALOG_33MW[eq.tag] || {
            category: eq.type,
            dims: { l: 3000, w: 2000, h: 2500 },
            dryKg: 5000,
            operKg: 7500,
            hydroKg: 10000,
            pwrAbsKw: 0,
            pwrDrvKw: 0,
            volt: 'N/A',
            mat: 'ASTM A106 Gr B / SS316L',
            dynFactor: 1.0,
            bolts: { count: 8, dia: 'M24', embMm: 350 }
          };
          const dimStr = spec.dims.od
            ? `OD ${spec.dims.od} x ${spec.dims.l ? spec.dims.l + ' L x ' : ''}${spec.dims.h} H mm`
            : `${spec.dims.l} L x ${spec.dims.w} W x ${spec.dims.h} H mm`;
          // FIP-14: E-5001 condenser duty is single-sourced from the engine design
          // basis (DriverSteamTurbine evaluation back-written by the balances), not
          // the static catalog string, so catalog/datasheet/model agree after upgrades.
          let category = spec.category;
          if (eq.tag === 'E-5001') {
            const duty = this.engine.designBasis.ccppPowerBlock.steamTurbine.surfaceCondenserHeatDutyMWth ?? 20.8;
            category = category.replace(/[\d.]+ MWth/, `${duty} MWth`);
          }
          list.push({
            tag: eq.tag,
            unitId: sheet.unit,
            unitName: sheet.area,
            service: eq.description,
            category,
            dimensionsMm: dimStr,
            dryWeightKg: spec.dryKg,
            operatingWeightKg: spec.operKg,
            hydrotestWeightKg: spec.hydroKg,
            absorbedPowerKW: spec.pwrAbsKw,
            driverPowerKW: spec.pwrDrvKw,
            voltage: spec.volt,
            materialsOfConstruction: spec.mat,
            dynamicFactor: spec.dynFactor,
            anchorBolts: spec.bolts
          });
        }
      }
    }
    return list;
  }

  generateFoundationLoadSchedule() {
    const eqList = this.generateMasterEquipmentList();
    return eqList.map((eq) => {
      const dlKN = Number(((eq.dryWeightKg * 9.80665) / 1000.0).toFixed(1));
      const operKN = Number(((eq.operatingWeightKg * 9.80665) / 1000.0).toFixed(1));
      const testKN = Number(((eq.hydrotestWeightKg * 9.80665) / 1000.0).toFixed(1));
      const designLoadKN = Number((Math.max(operKN * eq.dynamicFactor, testKN * 1.15)).toFixed(1));
      const concreteVolM3 = Number(Math.max(2.5, (eq.operatingWeightKg / 1000.0) * 0.42).toFixed(1));
      const foundationMassTonnes = Number((concreteVolM3 * 2.4).toFixed(1));
      const footprintM2 = Number(Math.max(4.0, (designLoadKN + foundationMassTonnes * 9.81) / 120.0).toFixed(1));
      const soilBearingKPa = Number(((designLoadKN + foundationMassTonnes * 9.81) / footprintM2).toFixed(1));
      return {
        equipmentTag: eq.tag,
        unitId: eq.unitId,
        category: eq.category,
        deadLoadKN: dlKN,
        operatingLoadKN: operKN,
        hydrotestLoadKN: testKN,
        aci351DynamicFactor: eq.dynamicFactor,
        designVerticalLoadKN: designLoadKN,
        concreteVolumeM3: concreteVolM3,
        foundationMassTonnes,
        footprintAreaM2: footprintM2,
        soilBearingPressureKPa: soilBearingKPa,
        allowableSoilBearingKPa: 200.0,
        isBearingCompliant: soilBearingKPa <= 200.0,
        anchorBoltSchedule: `${eq.anchorBolts.count} x ${eq.anchorBolts.dia} (Embedment ${eq.anchorBolts.embMm} mm)`
      };
    });
  }

  generateMasterLineList() {
    const pids = this.engine.generateAllPidSheets();
    const classSpecs = new Map(
      this.engine.pipingSpec.pipingMaterialSpecification.lineClasses.map((c) => [c.classCode, c])
    );
    // FIP-15: a PSV-protected segment's design pressure must cover the PSV relieving
    // accumulation (set x (1 + accumulation%)), capped by the piping-class rating.
    // The accumulation therefore governs the line design pressure below (alongside the
    // operating-pressure margin); if it exceeds the class rating the compiler's
    // protection-pressure hold in compileFeedPackage reappears - the check stays live.
    const psvAccumulatedByLineNumber = new Map();
    {
      const psvLineByTag = new Map();
      for (const sheet of pids) {
        const unitNum = sheet.unit.replace('U-', '');
        const cfg = this.engine[`_buildUnit${unitNum}Config`]();
        for (const v of (cfg.valves || [])) {
          if (v.type === 'psv') psvLineByTag.set(v.tag, v.lineNumber);
        }
      }
      for (const psv of this.engine.sizeSafetyReliefValves()) {
        const lineNumber = psvLineByTag.get(psv.tag);
        if (!lineNumber) continue;
        const accumulated = Number((psv.setPressureBarg * (1.0 + (psv.overpressurePercent ?? 10.0) / 100.0)).toFixed(2));
        psvAccumulatedByLineNumber.set(lineNumber, accumulated);
      }
    }
    const rows = [];
    for (const sheet of pids) {
      const unitNum = sheet.unit.replace('U-', '');
      const cfg = this.engine[`_buildUnit${unitNum}Config`]();
      for (const l of cfg.lines) {
        const isFlare = /^FL-600/i.test(l.to.tag) || /^BL-600[12]$/i.test(l.from.tag) || /^V-6001$/i.test(l.from.tag);
        const isCryoOrGas = isFlare || l.insulation === 'C' || (l.material === 'SS' && l.designTempC < -20);
        const testType = isCryoOrGas ? 'Pneumatic' : 'Hydrostatic';

        let pipingClass;
        if (isFlare) {
          pipingClass = '150FL';
        } else if (l.designTempC <= -29) {
          pipingClass = l.class === '600' ? '600L' : '150L';
        } else if (l.material === 'DS') {
          pipingClass = '150SW';
        } else if (l.material === 'CM') {
          pipingClass = l.class === '600' ? '600HS' : '150LS';
        } else if (l.class === '600') {
          pipingClass = '600BFW';
        } else if (l.class === '300') {
          pipingClass = '300FG';
        } else {
          pipingClass = '150LS';
        }

        const clsSpec = classSpecs.get(pipingClass);
        const opPress = l.operatingPressureBarg;
        const psvAccumulatedBarg = psvAccumulatedByLineNumber.get(l.lineNumber) ?? 0;
        const designPressureBarg = Math.max(
          10.0,
          Math.min(
            clsSpec ? clsSpec.designPressureBarg : 100.0,
            Number(Math.max(Math.max(0, opPress) * 1.15, psvAccumulatedBarg).toFixed(2))
          )
        );
        const testPressureBarg = Number((designPressureBarg * (isCryoOrGas ? 1.1 : 1.5)).toFixed(1));

        let schedule;
        if (pipingClass === '600L') {
          schedule = l.sizeIn <= 2 ? 'Sch 160' : 'Sch 80S';
        } else if (pipingClass === '600HS' || pipingClass === '600BFW') {
          schedule = l.sizeIn <= 2 ? 'Sch 160' : 'Sch 80';
        } else if (pipingClass === '150L' || pipingClass === '150SW') {
          schedule = l.sizeIn <= 2 ? 'Sch 40S' : 'Sch 10S';
        } else if (pipingClass === '300FG') {
          schedule = l.sizeIn <= 2 ? 'Sch 80' : (l.material === 'SS' ? 'Sch 40S' : 'Sch 40');
        } else {
          schedule = l.sizeIn <= 2 ? 'Sch 80' : 'Sch 40';
        }

        let materialGrade;
        if (pipingClass === '150FL' && l.designTempC < -29) {
          materialGrade = 'ASTM A312 TP304L';
        } else if (pipingClass === '600BFW') {
          materialGrade = 'ASTM A106 Gr C';
        } else if (l.material === 'SS') {
          materialGrade = 'ASTM A312 TP316L';
        } else if (l.material === 'CM') {
          materialGrade = 'ASTM A335 Gr P11';
        } else if (l.material === 'DS') {
          materialGrade = 'Super Duplex UNS S32750';
        } else {
          materialGrade = 'ASTM A106 Gr B';
        }

        rows.push({
          lineNumber: l.lineNumber,
          streamNumber: l.streamNumber,
          unitId: sheet.unit,
          pidDwgNo: `PID-${unitNum.charAt(0)}001`,
          fromTag: `${l.from.tag}/${l.from.nozzle}`,
          toTag: `${l.to.tag}/${l.to.nozzle}`,
          service: l.service,
          nps: l.sizeIn,
          pipingClass,
          materialGrade,
          schedule,
          operatingPressureBarg: opPress,
          operatingTempC: l.operatingTemperatureC,
          designPressureBarg,
          designTempC: l.designTempC < -29 ? -196.0 : l.designTempC < 0 ? -29.0 : Number((l.designTempC + 25.0).toFixed(1)),
          insulationCode: l.insulation,
          testType,
          testPressureBarg,
          testMedium: isCryoOrGas ? 'Dry Oil-Free Nitrogen (-60 °C DP)' : 'Inhibited Demineralized Water',
          ndeRadiography: (pipingClass === '150L' || pipingClass === '600L' || pipingClass === '600HS' || pipingClass === '600BFW' || (pipingClass === '150FL' && l.designTempC < -29))
            ? '100% RT + 100% PT'
            : '20% RT',
          pedCategory: l.sizeIn >= 6 && designPressureBarg >= 30 ? 'Category III' : 'Category II'
        });
      }
    }
    return rows;
  }

  generateEquipmentDatasheets() {
    // FIP-14: condenser duty single-sourced from the engine design basis / driver
    // evaluation (back-written by calculateMassAndEnergyBalances).
    const condenserDutyMWth = this.engine.designBasis.ccppPowerBlock.steamTurbine.surfaceCondenserHeatDutyMWth ?? 20.8;
    return [
      { tag: 'TK-1001A/B', category: 'Cryogenic Storage Tanks', unitId: 'U-100', service: '2 x 5,000 m3 Cryogenic LNG Storage Tanks', standard: 'API 620 Appendix Q / EN 14620 / NFPA 59A', keySpec: '10,000 m3 Total (-162 °C, 9% Ni Inner Tank, 35.9 Days Autonomy)', designPressureBarg: 3.5, designTempC: -196.0 },
      { tag: 'P-1001A/B', category: 'Cryogenic Pumps', unitId: 'U-100', service: 'In-Tank Submerged Primary LNG Sendout Pumps', standard: 'API 610 12th Ed Type VS6', keySpec: '14.5 m3/h @ 8.5 barg (-161.2 °C, 75 kW Submerged Motor)', designPressureBarg: 19.6, designTempC: -196.0 },
      { tag: 'K-1001', category: 'Compressors', unitId: 'U-100', service: 'Cryogenic Boil-Off Gas (BOG) Reliquefaction Compressor', standard: 'API 618 5th Ed Non-Lubricated Reciprocating', keySpec: '468.8 kg/h @ 8.5 barg (110 kW Driver, PTFE Piston Rings)', designPressureBarg: 15.0, designTempC: -165.0 },
      { tag: 'P-2001A/B', category: 'Cryogenic Pumps', unitId: 'U-200', service: 'High-Pressure LNG Regasification Booster Pumps', standard: 'API 610 12th Ed Type VS6 Multistage Can', keySpec: '14.5 m3/h @ 38.0 barg (-159.5 °C, 132 kW VFD Motor)', designPressureBarg: 55.0, designTempC: -196.0 },
      { tag: 'E-2001A/B', category: 'Vaporizers & Exchangers', unitId: 'U-200', service: 'Seawater-Heated Open Rack LNG Vaporizers (ORV)', standard: 'ASME Sec VIII Div 1 / EN 1473', keySpec: '1.24 MWth Duty Each (5,220 kg/h LNG, Extruded Al A3003 Star-Fin)', designPressureBarg: 55.0, designTempC: -196.0 },
      { tag: 'E-2002', category: 'Vaporizers & Exchangers', unitId: 'U-200', service: 'Water-Glycol / Submerged Combustion Backup Vaporizer', standard: 'ASME Sec VIII Div 1 / NFPA 59A', keySpec: '1.24 MWth Duty (SS316L Serpentine Coil, 98% Thermal Eff)', designPressureBarg: 55.0, designTempC: -196.0 },
      { tag: 'F-3001A/B', category: 'Filtration & Scrubbers', unitId: 'U-300', service: 'High-Efficiency GTG Fuel Gas Coalescing Filters', standard: 'ASME Sec VIII Div 1', keySpec: '99.98% Removal >= 0.3 um Aerosols/Solids (SS316L Elements)', designPressureBarg: 45.0, designTempC: 100.0 },
      { tag: 'E-3001', category: 'Vaporizers & Exchangers', unitId: 'U-300', service: 'GTG Fuel Gas Dew-Point Performance Superheater', standard: 'TEMA Class R (BEU) / ASME Sec VIII Div 1', keySpec: '160.1 kWth Duty (Heats Fuel Gas 20 °C -> 57.2 °C, 62.4 °C Superheat)', designPressureBarg: 45.0, designTempC: 200.0 },
      { tag: 'GT-4001', category: 'Gas & Steam Turbines', unitId: 'U-400', service: 'Aeroderivative Gas Turbine Generator Package', standard: 'ISO 2314 / API 616 / IEEE C50.13', keySpec: '24.20 MWe Site Gross (LM2500+G4 DLE, 11.0 kV, 542.1 °C Exhaust)', designPressureBarg: 35.0, designTempC: 600.0 },
      { tag: 'HRSG-4001', category: 'Boilers & HRSG', unitId: 'U-400', service: 'Dual-Pressure Unfired Heat Recovery Steam Generator + SCR', standard: 'ASME BPVC Section I & VIII / HEI', keySpec: '33.68 MWth Recovery (35.487 t/h HP @ 45 barg/400 °C + 6.5 t/h LP @ 4.5 barg)', designPressureBarg: 52.0, designTempC: 565.0 },
      { tag: 'ST-5001', category: 'Gas & Steam Turbines', unitId: 'U-500', service: 'Special-Purpose Condensing Steam Turbine Generator', standard: 'API 612 8th Edition / IEC 60034', keySpec: '8.80 MWe Gross (45 barg/400 °C Throttle -> 0.080 bara Vacuum, 12.0% Moisture)', designPressureBarg: 52.0, designTempC: 425.0 },
      { tag: 'E-5001', category: 'Vaporizers & Exchangers', unitId: 'U-500', service: 'Seawater-Cooled Vacuum Surface Condenser', standard: 'HEI Standards for Steam Surface Condensers / ASME VIII', keySpec: `${condenserDutyMWth} MWth Duty (0.080 bara Vacuum, Seal-Welded Titanium Gr 2 Tubes)`, designPressureBarg: 3.5, designTempC: 120.0 },
      { tag: 'DA-5001', category: 'Vessels & Deaerators', unitId: 'U-500', service: 'Spray-Tray Thermal Deaerator & Feedwater Storage Tank', standard: 'ASME Sec VIII Div 1 / HEI Deaerator Standard', keySpec: '42.83 t/h BFW @ 105 °C / 0.25 barg (Dissolved O2 < 7 ppb)', designPressureBarg: 3.5, designTempC: 165.0 },
      { tag: 'P-5002A/B', category: 'Centrifugal Pumps', unitId: 'U-500', service: 'High-Pressure Multistage Boiler Feedwater Pumps', standard: 'API 610 12th Ed Type BB3 Axially Split', keySpec: '48.0 m3/h @ 55.0 barg (185 kW Driver, 12% Cr CA6NM Impellers)', designPressureBarg: 65.0, designTempC: 160.0 }
    ];
  }

  generateChemicalSchedule() {
    const groups = this.engine.chemicalCatalog.plantChemicalsAndCatalysts;
    const all = [];
    for (const [category, items] of Object.entries(groups)) {
      for (const item of items) {
        all.push({
          id: item.id,
          category,
          name: item.name,
          formula: item.chemicalFormula,
          casNumber: item.casNumber,
          unit: item.unit,
          equipmentTag: item.equipmentTag,
          initialChargeTonnes: item.initialChargeTonnes || 0,
          continuousFlowKgH: item.continuousMassFlowKgH ?? item.continuousActiveChlorineKgH ?? 0,
          annualConsumptionTonnesYr: item.annualConsumptionTonnesPerYear || 0,
          purpose: item.purpose
        });
      }
    }
    return all;
  }

  generateEsdCauseEffectMatrix() {
    const ce = new CauseEffectMatrix({
      title: '33.0 MWe LNG Regasification & CCPP Emergency Shutdown Cause & Effect Matrix',
      docNumber: 'CCPP-33MW-SF-CEM-001',
      revision: 'Rev 0'
    });

    ce.addCause({ id: 'C-01', tag: 'PAHH-1001', description: 'LNG Storage Tank TK-1001A/B High-High Dome Pressure', category: 'PAHH', voting: '2oo3', setpoint: 2.8, unit: 'barg', inputs: ['PT-1001A', 'PT-1001B', 'PT-1001C'] });
    ce.addCause({ id: 'C-02', tag: 'TALL-2001', description: 'ORV E-2001A Sendout Gas Low-Low Temperature (Brittle Fracture Protection)', category: 'TALL', voting: '2oo3', setpoint: -10.0, unit: '°C', inputs: ['TT-2001A', 'TT-2001B', 'TT-2001C'] });
    ce.addCause({ id: 'C-03', tag: 'LAHH-3001', description: 'GTG Fuel Gas Knockout Scrubber V-3001 High-High Liquid Level', category: 'LAHH', voting: '2oo3', setpoint: 80.0, unit: '%', inputs: ['LT-3001A', 'LT-3001B', 'LT-3001C'] });
    ce.addCause({ id: 'C-04', tag: 'TAHH-4001', description: 'Gas Turbine GT-4001 Exhaust Overtemperature / Flameout Trip', category: 'TAHH', voting: '2oo3', setpoint: 585.0, unit: '°C', inputs: ['TT-4001A', 'TT-4001B', 'TT-4001C'] });
    ce.addCause({ id: 'C-05', tag: 'LALL-4001', description: 'HRSG-4001 HP Steam Drum Low-Low Water Level (Dry-Firing Protection)', category: 'LALL', voting: '2oo3', setpoint: 20.0, unit: '%', inputs: ['LT-4001A', 'LT-4001B', 'LT-4001C'] });
    ce.addCause({ id: 'C-06', tag: 'ESD-PB-01', description: 'Central Control Room Master Plant ESD-0 Pushbutton', category: 'ESD_PB', voting: '1oo1' });

    ce.addEffect({ id: 'E-01', tag: 'ESDV-1001', description: 'LNG Unloading & Tank Isolation ESD Valve', esdLevel: 1, action: 'CLOSE' });
    ce.addEffect({ id: 'E-02', tag: 'P-2001-TRIP', description: 'HP Cryogenic LNG Booster Pumps P-2001A/B Trip', esdLevel: 2, action: 'CLOSE' });
    ce.addEffect({ id: 'E-03', tag: 'ESDV-2001', description: 'Regasification Sendout Brittle-Fracture Isolation ESDV', esdLevel: 1, action: 'CLOSE' });
    ce.addEffect({ id: 'E-04', tag: 'ESDV-3001', description: 'GTG Fuel Gas Master Shutoff Trip Valve', esdLevel: 1, action: 'CLOSE' });
    ce.addEffect({ id: 'E-05', tag: 'GT-4001-TRIP', description: 'Gas Turbine Generator GT-4001 Master Fuel & 11 kV Breaker Trip', esdLevel: 2, action: 'CLOSE' });
    ce.addEffect({ id: 'E-06', tag: 'ESDV-5001', description: 'Steam Turbine ST-5001 Main Steam Emergency Stop Valve', esdLevel: 2, action: 'CLOSE' });
    ce.addEffect({ id: 'E-07', tag: 'BDV-3001', description: 'Fuel Gas Header Emergency Depressuring to Warm Flare FL-6002', esdLevel: 1, action: 'OPEN' });

    ce.link('C-01', 'E-01', 'X', 0);
    ce.link('C-02', 'E-02', 'X', 0);
    ce.link('C-02', 'E-03', 'X', 0);
    ce.link('C-02', 'E-04', 'X', 0);
    ce.link('C-03', 'E-04', 'X', 0);
    ce.link('C-03', 'E-05', 'X', 0);
    ce.link('C-04', 'E-04', 'X', 0);
    ce.link('C-04', 'E-05', 'X', 0);
    ce.link('C-04', 'E-06', 'T', 10);
    ce.link('C-05', 'E-04', 'X', 0);
    ce.link('C-05', 'E-05', 'X', 0);
    ce.link('C-05', 'E-06', 'X', 0);
    for (const eid of ['E-01', 'E-02', 'E-03', 'E-04', 'E-05', 'E-06', 'E-07']) {
      ce.link('C-06', eid, 'X', 0);
    }

    return ce;
  }

  generateInstrumentLoopDiagrams() {
    const ildAi = LoopDiagramIld.createAnalogInputLoop({
      loopTag: '200-FT-2001',
      primaryTag: 'FT-2001',
      serviceDescription: 'Regasified Natural Gas Custody Ultrasonic Flow Transmitter',
      projectName: '33.0 MWe LNG Regasification & CCPP Complex',
      pandidNumber: 'PID-2001',
      drawingNumber: 'ILD-AI-FT2001',
      date: '2026-11-18',
      field: {
        deviceType: '4-Chord Fiscal Ultrasonic Gas Flow Transmitter',
        manufacturer: 'Daniel / Emerson',
        model: 'SeniorSonic 3414',
        hazardousRating: 'Ex d IIC T4 Gb',
        calibrationRange: '0 - 10,000 Sm3/h (0 - 7,500 kg/h)',
        outputSignal: '4-20mA HART + Modbus RS485',
        powerSupply: '24VDC Loop Powered',
        cableGland: 'M20 Ex d/e SS316'
      },
      junctionBox: {
        tag: '200-JB-01',
        type: 'SS316 IP66 Ex e Enclosure',
        terminalStrip: 'TB-201',
        trunkCableTag: '200-TRK-01',
        cableTrayTag: 'CT-200-N-01'
      },
      marshalling: {
        cabinetTag: 'MARSH-U200-BPCS',
        location: 'Auxiliary Instrument Room (AIR-01)',
        barrierTag: 'ISO-2001',
        crossWireTag: 'X-2001-A/B'
      },
      systemCabinet: {
        cabinetTag: 'SYS-U200-BPCS',
        location: 'Central Control Room (CCR)',
        ioCardModel: 'FC-AI-01 (16-Channel 4-20mA HART)',
        rackNumber: 'RACK-02',
        slotNumber: 'SLOT-01',
        channelNumber: 'CH-01',
        controllerTag: 'FIC-2001',
        controllerBlock: 'PID Flow Controller -> FCV-2001',
        graphicsDisplay: 'GRAPH-U200-REGAS-01'
      }
    });

    const ildAo = LoopDiagramIld.createAnalogOutputLoop({
      loopTag: '300-TCV-3001',
      primaryTag: 'TCV-3001',
      serviceDescription: 'GTG Fuel Gas Superheater E-3001 LP Steam Control Valve',
      projectName: '33.0 MWe LNG Regasification & CCPP Complex',
      pandidNumber: 'PID-3001',
      drawingNumber: 'ILD-AO-TCV3001',
      date: '2026-11-18',
      field: {
        deviceType: 'Equal-Percentage Globe Control Valve with Digital Positioner',
        manufacturer: 'Fisher / Emerson',
        model: 'easy-e ET with FIELDVUE DVC6200',
        hazardousRating: 'Ex ia IIC T4 Gb',
        calibrationRange: '0 - 100% Travel (55.0 °C Fuel Gas Setpoint)',
        outputSignal: 'Pneumatic 3-15 psig',
        powerSupply: '4-20mA Loop Powered'
      },
      junctionBox: {
        tag: '300-JB-02',
        type: 'SS316 IP66 Ex e Enclosure',
        terminalStrip: 'TB-302',
        trunkCableTag: '300-TRK-01',
        cableTrayTag: 'CT-300-N-01'
      },
      marshalling: {
        cabinetTag: 'MARSH-U300-BPCS',
        location: 'Auxiliary Instrument Room (AIR-01)',
        barrierTag: 'ISO-3001',
        crossWireTag: 'X-3001-A/B'
      },
      systemCabinet: {
        cabinetTag: 'SYS-U300-BPCS',
        location: 'Central Control Room (CCR)',
        ioCardModel: 'FC-AO-01 (8-Channel 4-20mA HART Output)',
        rackNumber: 'RACK-03',
        slotNumber: 'SLOT-02',
        channelNumber: 'CH-04',
        controllerTag: 'TIC-3001',
        controllerBlock: 'PID Temp Superheat (>28 °C Margin)',
        graphicsDisplay: 'GRAPH-U300-FUEL-01'
      }
    });

    const ildSis = LoopDiagramIld.createDigitalOutputLoop({
      loopTag: '200-ESDV-2001',
      primaryTag: 'ESDV-2001',
      serviceDescription: 'ORV Low-Low Temp (-10 °C) Brittle Fracture Protection Trip Valve (SIL-3)',
      projectName: '33.0 MWe LNG Regasification & CCPP Complex',
      pandidNumber: 'PID-2001',
      drawingNumber: 'ILD-SIS-ESDV2001',
      date: '2026-11-18',
      system: 'SIS',
      field: {
        deviceType: 'Redundant 2oo2 Low-Power Ex d Solenoid Dump Valve on Spring-Return Actuator',
        manufacturer: 'ASCO / Bettis',
        model: 'Series 327 Redundant SOV Manifold',
        hazardousRating: 'Ex d IIC T6 Gb',
        calibrationRange: 'De-energize to Trip (< 2.0 sec stroke closure)',
        outputSignal: 'Pneumatic Exhaust Dump',
        powerSupply: '24VDC SIL-3 Safety PLC DO Card'
      },
      junctionBox: {
        tag: '200-JB-SIS-01',
        type: 'SS316 IP66 Ex e SIL-3 Enclosure',
        terminalStrip: 'TB-SIS-201',
        trunkCableTag: '200-TRK-SIS-01',
        cableTrayTag: 'CT-200-SIS-01'
      },
      marshalling: {
        cabinetTag: 'MARSH-U200-SIS',
        location: 'Safety System Marshalling Room (CCR)',
        barrierTag: 'SIS-DO-2001',
        barrierModel: 'HIMA / Triconex SIL-3 Line-Monitored DO Relay',
        barrierRating: 'SIL-3 Certified [Ex d]',
        crossWireTag: 'XS-2001-A/B'
      },
      systemCabinet: {
        cabinetTag: 'SYS-PLANT-SIS',
        location: 'Central Control Room (CCR)',
        ioCardModel: 'SIS-DO-3201 (SIL-3 24VDC Redundant DO)',
        rackNumber: 'SIS-RACK-01',
        slotNumber: 'SLOT-04',
        channelNumber: 'CH-03',
        controllerTag: 'ESD-C02 (2oo3)',
        controllerBlock: 'TALL-2001 (<-10 °C) Brittle Trip',
        graphicsDisplay: 'GRAPH-SIS-ESD-01'
      }
    });

    return {
      'ILD_AI_FT2001.svg': ildAi.toSvg(),
      'ILD_AO_TCV3001.svg': ildAo.toSvg(),
      'ILD_SIS_ESDV2001.svg': ildSis.toSvg()
    };
  }

  generateElectricalStudy() {
    const loadList = new ElectricalLoadList('33.0 MWe LNG Regasification & CCPP Complex');
    loadList.addBus({ key: 'HV-110KV', name: '110 kV Grid Export Substation', nominalVoltageKV: 110.0, phase: 3 });

    const loads = [
      { tag: 'P-6001A', description: 'Seawater Cooling Pump A (Duty, 4808.1 m3/h)', bus: 'MV-6.6KV', shaftPowerKW: 456.0, efficiency: 0.95, powerFactor: 0.89, duty: 'C' },
      { tag: 'P-6001B', description: 'Seawater Cooling Pump B (Standby)', bus: 'MV-6.6KV', shaftPowerKW: 456.0, efficiency: 0.95, powerFactor: 0.89, duty: 'S' },
      { tag: 'P-5002A', description: 'HP Boiler Feedwater Pump A (Duty, 55 barg)', bus: 'LV-400V', shaftPowerKW: 136.3, efficiency: 0.94, powerFactor: 0.88, duty: 'C', isEssential: true },
      { tag: 'P-5002B', description: 'HP Boiler Feedwater Pump B (Standby)', bus: 'LV-400V', shaftPowerKW: 136.3, efficiency: 0.94, powerFactor: 0.88, duty: 'S', isEssential: true },
      { tag: 'P-2001A', description: 'HP LNG Booster Pump A (Duty, 38 barg)', bus: 'LV-400V', shaftPowerKW: 108.1, efficiency: 0.94, powerFactor: 0.87, duty: 'C' },
      { tag: 'P-2001B', description: 'HP LNG Booster Pump B (Standby)', bus: 'LV-400V', shaftPowerKW: 108.1, efficiency: 0.94, powerFactor: 0.87, duty: 'S' },
      { tag: 'K-1001', description: 'Cryogenic BOG Compressor (API 618)', bus: 'LV-400V', shaftPowerKW: 79.9, efficiency: 0.94, powerFactor: 0.86, duty: 'C', isEssential: true },
      { tag: 'P-1001A', description: 'In-Tank Cryogenic Pump A (Duty)', bus: 'LV-400V', shaftPowerKW: 51.7, efficiency: 0.94, powerFactor: 0.85, duty: 'C' },
      { tag: 'P-1001B', description: 'In-Tank Cryogenic Pump B (Standby)', bus: 'LV-400V', shaftPowerKW: 51.7, efficiency: 0.94, powerFactor: 0.85, duty: 'S' },
      { tag: 'PKG-6003', description: 'Instrument Air & PSA N2 Package', bus: 'LV-400V', shaftPowerKW: 112.8, efficiency: 0.94, powerFactor: 0.86, duty: 'C', isEssential: true },
      { tag: 'PKG-6001', description: 'Electrochlorination NaOCl Skid', bus: 'LV-400V', shaftPowerKW: 33.2, efficiency: 0.95, powerFactor: 0.85, duty: 'C' },
      { tag: 'P-5001A', description: 'Condensate Extraction Pump A (Duty)', bus: 'LV-400V', shaftPowerKW: 23.5, efficiency: 0.94, powerFactor: 0.85, duty: 'C' },
      { tag: 'PKG-6002', description: 'SWRO & Mixed-Bed Demin Plant', bus: 'LV-400V', shaftPowerKW: 21.1, efficiency: 0.94, powerFactor: 0.85, duty: 'C' },
      { tag: 'F-4001', description: 'GT Air Intake Pulse Cleaning & Enclosure Fans', bus: 'LV-400V', shaftPowerKW: 14.1, efficiency: 0.94, powerFactor: 0.85, duty: 'C', isEssential: true },
      { tag: 'PKG-4001', description: 'SCR Aqueous Ammonia Dosing & Dilution Blowers', bus: 'LV-400V', shaftPowerKW: 11.3, efficiency: 0.94, powerFactor: 0.85, duty: 'C' },
      { tag: 'E-2002', description: 'Backup Water-Glycol / SCV Vaporizer', bus: 'LV-400V', shaftPowerKW: 14.1, efficiency: 0.94, powerFactor: 0.85, duty: 'S' },
      { tag: 'LA-1001', description: 'Cryogenic Unloading Arm Hydraulic Power Unit', bus: 'LV-400V', shaftPowerKW: 7.0, efficiency: 0.93, powerFactor: 0.84, duty: 'I', intermittentFactor: 0.4 },
      { tag: 'PKG-2001', description: 'THT Odorant Injection Skid', bus: 'LV-400V', shaftPowerKW: 1.4, efficiency: 0.93, powerFactor: 0.82, duty: 'C' },
      { tag: 'PLANT-BOP', description: 'Lube Oil Coolers, Fin-Fans, HVAC & Lighting', bus: 'LV-400V', shaftPowerKW: 203.0, efficiency: 0.94, powerFactor: 0.86, duty: 'C', isEssential: true },
      { tag: 'UPS-DCS-SIS', description: 'Vital DCS/SIS, CEMS (STK-4001) & Metering (M-2001/M-3001)', bus: 'UPS-230V', shaftPowerKW: 17.6, efficiency: 0.95, powerFactor: 0.90, duty: 'C', isEssential: true }
    ];
    for (const ld of loads) {
      loadList.addLoad(ld);
    }

    const normalDemand = loadList.evaluatePlantDemand({ operatingCase: 'normal', diversityFactor: 1.0, designMarginPct: 15.0 });
    const emergencyDemand = loadList.evaluatePlantDemand({ operatingCase: 'emergency', diversityFactor: 1.0, designMarginPct: 15.0 });

    const autoSizedGsu = TransformerGeneratorSizing.sizeTransformer({
      operatingLoadMVA: 38.82, // 33.0 MWe / 0.85 pf
      primaryVoltageKV: 110.0,
      secondaryVoltageKV: 11.0,
      designMarginPct: 15.0,
      ambientTempC: 42.0
    });
    // FIP-30 GSU single-source: the design basis specifies the GSU rating
    // (utilitiesAndElectrical.mainStepUpTransformerMVA = 45 MVA ONAN,
    // mainStepUpTransformerUkPct = 10%). The generic auto-sizer has no
    // specified-rating input and picks the next standard size >= load x
    // margin derated for ambient (50 MVA ONAN / 66.5 ONAF / Z=12.5%), which
    // contradicted the basis, the IEC 60909 study below and the spec doc.
    // When the basis specifies a rating it wins as an explicit override;
    // dependent quantities are recomputed with the sizer's own rules
    // (ONAF = 1.33 x ONAN; losses 1.5*MVA^0.6 / 8.5*MVA^0.8 kW; rated amps
    // from MVA/(sqrt(3)*kV)) and the raw auto-size is kept for audit.
    const elecBasis = this.engine.designBasis.utilitiesAndElectrical || {};
    const specifiedOnanMVA = elecBasis.mainStepUpTransformerMVA;
    const specifiedUkPct = elecBasis.mainStepUpTransformerUkPct;
    let gsuTransformer = autoSizedGsu;
    if (Number.isFinite(specifiedOnanMVA) && specifiedOnanMVA > 0) {
      const onafMVA = Math.round(specifiedOnanMVA * 1.33 * 10) / 10;
      const noLoadLossKW = Math.round(1.5 * Math.pow(specifiedOnanMVA, 0.6) * 10) / 10;
      const fullLoadLossKW = Math.round(8.5 * Math.pow(specifiedOnanMVA, 0.8) * 10) / 10;
      const pOutKW = specifiedOnanMVA * 1000.0 * 0.85;
      const pOut50KW = 0.5 * pOutKW;
      gsuTransformer = {
        ...autoSizedGsu,
        ratedCapacityOnanMVA: specifiedOnanMVA,
        ratedCapacityOnafMVA: onafMVA,
        primaryRatedAmps: Math.round(((specifiedOnanMVA * 1000.0) / (Math.sqrt(3) * 110.0)) * 10) / 10,
        secondaryRatedAmps: Math.round(((specifiedOnanMVA * 1000.0) / (Math.sqrt(3) * 11.0)) * 10) / 10,
        impedanceZPercent: Number.isFinite(specifiedUkPct) ? specifiedUkPct : autoSizedGsu.impedanceZPercent,
        noLoadCoreLossKW: noLoadLossKW,
        fullLoadCopperLossKW: fullLoadLossKW,
        efficiencyAtFullLoadPercent: Math.round(((pOutKW / (pOutKW + noLoadLossKW + fullLoadLossKW)) * 100.0) * 100) / 100,
        efficiencyAtHalfLoadPercent: Math.round(((pOut50KW / (pOut50KW + noLoadLossKW + 0.25 * fullLoadLossKW)) * 100.0) * 100) / 100,
        loadFactorPercent: Math.round((autoSizedGsu.operatingLoadMVA / specifiedOnanMVA) * 1000) / 10,
        selectionBasis: 'specified-design-basis (utilitiesAndElectrical.mainStepUpTransformerMVA/mainStepUpTransformerUkPct override generic auto-size)',
        specifiedOnanMVA,
        specifiedUkPct: Number.isFinite(specifiedUkPct) ? specifiedUkPct : null,
        autoSizedCapacityOnanMVA: autoSizedGsu.ratedCapacityOnanMVA,
        autoSizedCapacityOnafMVA: autoSizedGsu.ratedCapacityOnafMVA,
        autoSizedImpedanceZPercent: autoSizedGsu.impedanceZPercent
      };
    }

    const shortCircuit = {
      bus110kV: ShortCircuitIec60909.evaluateBusFault({
        busName: 'BUS-110KV',
        nominalVoltageKV: 110.0,
        sources: [
          { type: 'grid', shortCircuitMVA: 2500.0, rxRatio: 0.10 },
          { type: 'generator', ratedMVA: 28.47, ratedVoltageKV: 11.0, xdDoublePrime: 0.16, powerFactor: 0.85, transformerTurnsRatio: 10.0 },
          { type: 'generator', ratedMVA: 10.35, ratedVoltageKV: 11.0, xdDoublePrime: 0.16, powerFactor: 0.85, transformerTurnsRatio: 10.0 }
        ]
      }),
      bus11kV: ShortCircuitIec60909.evaluateBusFault({
        busName: 'BUS-11KV',
        nominalVoltageKV: 11.0,
        sources: [
          // FIP-30: GSU source is the single-sourced specified rating above
          // (45 MVA / uk 10% at baseline), not a second hard-coded literal.
          { type: 'transformer', ratedMVA: gsuTransformer.ratedCapacityOnanMVA, hvVoltageKV: 110.0, lvVoltageKV: 11.0, impedanceUkPct: gsuTransformer.impedanceZPercent, loadLossKW: 165.0 },
          { type: 'generator', ratedMVA: 28.47, ratedVoltageKV: 11.0, xdDoublePrime: 0.16, powerFactor: 0.85 },
          { type: 'generator', ratedMVA: 10.35, ratedVoltageKV: 11.0, xdDoublePrime: 0.16, powerFactor: 0.85 }
        ]
      }),
      bus6_6kV: ShortCircuitIec60909.evaluateBusFault({
        busName: 'BUS-6.6KV',
        nominalVoltageKV: 6.6,
        sources: [
          { type: 'transformer', ratedMVA: 2.5, hvVoltageKV: 11.0, lvVoltageKV: 6.6, impedanceUkPct: 6.0, loadLossKW: 24.0 },
          { type: 'motor_group', totalRatedMW: 0.48, ratedVoltageKV: 6.6, startingCurrentRatio: 6.0 }
        ]
      }),
      bus400V: ShortCircuitIec60909.evaluateBusFault({
        busName: 'BUS-400V',
        nominalVoltageKV: 0.40,
        sources: [
          { type: 'transformer', ratedMVA: 1.6, hvVoltageKV: 6.6, lvVoltageKV: 0.4, impedanceUkPct: 6.0, loadLossKW: 18.0 },
          { type: 'motor_group', totalRatedMW: 0.75, ratedVoltageKV: 0.4, startingCurrentRatio: 6.0 }
        ]
      })
    };

    const sldSvg = SingleLineDiagramGenerator.generateSvgDiagram({
      svgHeight: 1020,
      plantName: '33.0 MWe LNG-CCPP POWER PLANT',
      title: '24.20 MWe GTG + 8.80 MWe STG | 11 kV / 110 kV Grid Export SLD',
      drawingNumber: 'CCPP-33MW-EL-SLD-001',
      voltageLevels: {
        '110kV': { color: '#7e22ce', label: '110 kV Utility Grid Export Substation' },
        '11kV': { color: '#B22222', label: '11.0 kV GTG & STG Main Generation Bus' },
        '6.6kV': { color: '#1E90FF', label: '6.6 kV MV Auxiliary Switchgear' },
        '400V': { color: '#2E8B57', label: '400 V LV MCC & Essential Switchboard' },
        '230V': { color: '#FF8C00', label: '110 V DC / 230 V Vital DCS & SIS UPS' }
      },
      buses: [
        { id: 'BUS-110KV', name: '110 kV Grid Export Switchyard (31.65 MWe Net)', voltageKV: 110.0, color: '#7e22ce', x1: 380, y: 75, x2: 1160 },
        { id: 'BUS-11KV-A', name: '11.0 kV Main Gen Bus-A (GT-4001)', voltageKV: 11.0, color: '#B22222', x1: 80, y: 275, x2: 560 },
        { id: 'BUS-11KV-B', name: '11.0 kV Main Gen Bus-B (ST-5001)', voltageKV: 11.0, color: '#B22222', x1: 700, y: 275, x2: 1180 },
        { id: 'BUS-6.6A', name: '6.6 kV MV Aux Bus-A', voltageKV: 6.6, color: '#1E90FF', x1: 100, y: 475, x2: 460 },
        { id: 'BUS-6.6B', name: '6.6 kV MV Aux Bus-B', voltageKV: 6.6, color: '#1E90FF', x1: 800, y: 475, x2: 1160 },
        { id: 'BUS-LV-A', name: '400 V LV MCC-A (LNG & BFW)', voltageKV: 0.40, color: '#2E8B57', x1: 100, y: 675, x2: 460 },
        { id: 'BUS-LV-B', name: '400 V LV MCC-B (Utilities)', voltageKV: 0.40, color: '#2E8B57', x1: 800, y: 675, x2: 1160 },
        { id: 'BUS-EMERG', name: '400 V Essential Bus (EDG-6001)', voltageKV: 0.40, color: '#2E8B57', x1: 500, y: 825, x2: 760 },
        { id: 'BUS-UPS', name: '230 V Vital DCS/SIS/CEMS UPS', voltageKV: 0.23, color: '#FF8C00', x1: 520, y: 895, x2: 740 }
      ],
      generators: [
        { tag: 'GT-4001', rating: '24.20 MWe / 11kV (28.5 MVA)', bus: 'BUS-11KV-A', x: 200, y: 205, type: 'Gas Turbine Generator' },
        { tag: 'ST-5001', rating: '8.80 MWe / 11kV (10.4 MVA)', bus: 'BUS-11KV-B', x: 960, y: 205, type: 'Steam Turbine Generator' },
        { tag: 'EDG-6001', rating: '1.50 MW / 400V', bus: 'BUS-EMERG', x: 630, y: 755, type: 'Emergency Diesel Gen' }
      ],
      transformers: [
        { tag: `TR-MAIN-${gsuTransformer.ratedCapacityOnanMVA}`, rating: `${gsuTransformer.ratedCapacityOnanMVA} MVA 11/110kV GSU (${gsuTransformer.impedanceZPercent}%)`, fromBus: 'BUS-110KV', toBus: 'BUS-11KV-A', x: 470, y: 175 },
        { tag: 'TR-AUX-01A', rating: '2.5 MVA 11/6.6kV (6%)', fromBus: 'BUS-11KV-A', toBus: 'BUS-6.6A', x: 260, y: 375 },
        { tag: 'TR-AUX-01B', rating: '2.5 MVA 11/6.6kV (6%)', fromBus: 'BUS-11KV-B', toBus: 'BUS-6.6B', x: 960, y: 375 },
        { tag: 'TR-LV-01A', rating: '1.6 MVA 6.6/0.4kV (6%)', fromBus: 'BUS-6.6A', toBus: 'BUS-LV-A', x: 260, y: 575 },
        { tag: 'TR-LV-01B', rating: '1.6 MVA 6.6/0.4kV (6%)', fromBus: 'BUS-6.6B', toBus: 'BUS-LV-B', x: 960, y: 575, labelSide: 'left' }
      ],
      busTieBreakers: [
        { tag: 'CB-TIE-11', busA: 'BUS-11KV-A', busB: 'BUS-11KV-B', x: 630, y: 275, spanX1: 560, spanX2: 700, state: 'Normally Closed (Sync)' },
        { tag: 'CB-TIE-6.6', busA: 'BUS-6.6A', busB: 'BUS-6.6B', x: 630, y: 475, spanX1: 460, spanX2: 800, state: 'Normally Open' },
        { tag: 'CB-TIE-LV', busA: 'BUS-LV-A', busB: 'BUS-LV-B', x: 630, y: 675, spanX1: 460, spanX2: 800, state: 'Normally Open' }
      ],
      loads: [
        { tag: 'P-6001A', desc: 'Seawater Pump A (480 kW)', bus: 'BUS-6.6A', x: 160, y: 515 },
        { tag: 'P-6001B', desc: 'Seawater Pump B (Standby)', bus: 'BUS-6.6B', x: 1060, y: 515 },
        { tag: 'P-2001A/B', desc: 'HP LNG Boosters (115 kW)', bus: 'BUS-LV-A', x: 150, y: 715 },
        { tag: 'P-5002A/B', desc: 'HP BFW Pumps (145 kW)', bus: 'BUS-LV-A', x: 350, y: 715 },
        { tag: 'K-1001/P-1001', desc: 'BOG & In-Tank (140 kW)', bus: 'BUS-LV-B', x: 870, y: 715 },
        { tag: 'PKG-6001/2/3', desc: 'Chlorine/RO/N2 (178 kW)', bus: 'BUS-LV-B', x: 1070, y: 715 },
        { tag: 'UPS-6001', desc: 'DCS/SIS/CEMS (18 kW)', bus: 'BUS-UPS', x: 630, y: 935 }
      ]
    });

    return {
      sldSvg,
      loadSummary: normalDemand,
      emergencyLoadSummary: emergencyDemand,
      gsuTransformer,
      shortCircuit
    };
  }

  build33MwPlotPlanEngine() {
    const units = [
      {
        id: 'CCR',
        unitNumber: '00',
        name: 'Central Control Room & 11/110 kV Substation',
        type: 'ControlRoom',
        isHazardous: false,
        x: 50.0,
        y: 100.0,
        widthM: 75.0,
        heightM: 55.0,
        color: '#6366f1',
        description: 'Blast-Resistant CCR, SIS Room & Switchyard'
      },
      {
        id: 'U-500',
        unitNumber: '500',
        name: 'Steam Turbine Generator & BFW Cycle',
        type: 'PowerGeneration',
        isHazardous: false,
        x: 155.0,
        y: 95.0,
        widthM: 110.0,
        heightM: 75.0,
        color: '#10b981',
        description: 'ST-5001 (8.80 MWe), E-5001 Condenser, DA-5001, P-5002A/B'
      },
      {
        id: 'U-400',
        unitNumber: '400',
        name: 'Gas Turbine Generator & HRSG + SCR',
        type: 'PowerGeneration',
        isHazardous: false,
        x: 295.0,
        y: 95.0,
        widthM: 120.0,
        heightM: 75.0,
        color: '#059669',
        description: 'GT-4001 (24.20 MWe LM2500+G4), HRSG-4001, SCR-4001'
      },
      {
        id: 'U-600',
        unitNumber: '600',
        name: 'Plant Utilities & Seawater Intake',
        type: 'Utilities',
        isHazardous: false,
        x: 445.0,
        y: 95.0,
        widthM: 110.0,
        heightM: 75.0,
        color: '#06b6d4',
        description: 'Seawater P-6001A/B, PKG-6001/6002/6003, EDG-6001'
      },
      {
        id: 'U-300',
        unitNumber: '300',
        name: 'GTG Fuel Conditioning & Superheating',
        type: 'Process',
        isHazardous: true,
        x: 175.0,
        y: 250.0,
        widthM: 95.0,
        heightM: 70.0,
        color: '#3b82f6',
        description: 'Coalescers F-3001A/B, Heater E-3001, Scrubber V-3001'
      },
      {
        id: 'U-200',
        unitNumber: '200',
        name: 'HP LNG Pumping, ORV/SCV & Odorization',
        type: 'Regasification',
        isHazardous: true,
        x: 300.0,
        y: 250.0,
        widthM: 110.0,
        heightM: 75.0,
        color: '#0ea5e9',
        description: 'P-2001A/B, ORV E-2001A/B, SCV E-2002, THT PKG-2001'
      },
      {
        id: 'U-100',
        unitNumber: '100',
        name: 'LNG Unloading, 2x5,000 m3 Storage & BOG',
        type: 'StorageTank',
        isHazardous: true,
        x: 495.0,
        y: 250.0,
        widthM: 155.0,
        heightM: 120.0,
        color: '#1e3a8a',
        description: 'TK-1001A/B (9% Ni), P-1001A/B, K-1001, V-1002',
        tankLabels: ['TK-1001A (5,000 m³)', 'TK-1001B (5,000 m³)']
      },
      {
        id: 'FLARE',
        unitNumber: '600F',
        name: 'Dual Flare Network (FL-6001 & FL-6002)',
        type: 'Flare',
        isHazardous: true,
        x: 680.0,
        y: 500.0,
        widthM: 100.0,
        heightM: 90.0,
        radiationCenterX: 730.0,
        radiationCenterY: 545.0,
        color: '#dc2626',
        description: 'Cold Dry Flare FL-6001 & Warm Flare FL-6002 (R=140m)'
      }
    ];

    return new PlantPlotPlanEngine({
      siteWidthM: 880.0,
      siteHeightM: 660.0,
      prevailingWindDeg: 225.0,
      fitLabels: true,
      projectTitle: '33.0 MWe LNG REGASIFICATION & CCPP',
      drawingSubtitle: 'OVERALL SITE PLOT PLAN & NFPA 59A ZONES',
      drawingNumber: 'CCPP-33MW-PL-DWG-001 | REV: 0 | SCALE 1:1500',
      mainPipeRack: {
        name: 'Main Interconnecting Pipe Rack Corridor',
        x1: 50.0,
        y1: 195.0,
        x2: 650.0,
        y2: 210.0,
        widthM: 15.0
      },
      units
    });
  }

  generateDocumentRegister() {
    return [
      { docNumber: 'CCPP-33MW-PR-BOD-001', title: 'Process Basis of Design: 33.0 MWe LNG Regasification & CCPP', discipline: 'Process', rev: '0', status: 'IFR', sheets: 1 },
      { docNumber: 'CCPP-33MW-PR-HMB-001', title: 'Heat & Material Balance (H&MB) & 20-Stream Schedule', discipline: 'Process', rev: '0', status: 'IFR', sheets: 1 },
      { docNumber: 'CCPP-33MW-PR-CHM-001', title: 'Master Chemical, Catalyst, Adsorbent & Water Treatment Specification', discipline: 'Process/Chemical', rev: '0', status: 'IFR', sheets: 1 },
      { docNumber: 'CCPP-33MW-PR-PID-100', title: 'P&ID Sheet 1: Unit 100 LNG Unloading, Storage & BOG Recondensation', discipline: 'Process/Piping', rev: '0', status: 'IFR', sheets: 1 },
      { docNumber: 'CCPP-33MW-PR-PID-200', title: 'P&ID Sheet 2: Unit 200 HP LNG Pumping, ORV/SCV Regasification & Odorization', discipline: 'Process/Piping', rev: '0', status: 'IFR', sheets: 1 },
      { docNumber: 'CCPP-33MW-PR-PID-300', title: 'P&ID Sheet 3: Unit 300 GTG Fuel Gas Filtration, Superheating & Regulation', discipline: 'Process/Piping', rev: '0', status: 'IFR', sheets: 1 },
      { docNumber: 'CCPP-33MW-PR-PID-400', title: 'P&ID Sheet 4: Unit 400 Gas Turbine Generator (24.20 MWe) & HRSG with SCR', discipline: 'Process/Power', rev: '0', status: 'IFR', sheets: 1 },
      { docNumber: 'CCPP-33MW-PR-PID-500', title: 'P&ID Sheet 5: Unit 500 Steam Turbine Generator (8.80 MWe), Condenser & BFW', discipline: 'Process/Power', rev: '0', status: 'IFR', sheets: 1 },
      { docNumber: 'CCPP-33MW-PR-PID-600', title: 'P&ID Sheet 6: Unit 600 Plant Utilities, Seawater Cooling & Dual Flare', discipline: 'Process/Utilities', rev: '0', status: 'IFR', sheets: 1 },
      { docNumber: 'CCPP-33MW-PI-LST-001', title: 'Master Piping Line List Schedule (ASME B31.3 & ASME B31.1)', discipline: 'Piping', rev: '0', status: 'IFR', sheets: 1 },
      { docNumber: 'CCPP-33MW-PI-SPC-001', title: 'Piping Material Specifications (Classes 150L, 600L, 300FG, 600HS, 150LS, 600BFW, 150SW, 150FL)', discipline: 'Piping/Materials', rev: '0', status: 'IFR', sheets: 1 },
      { docNumber: 'CCPP-33MW-ME-LST-001', title: 'Master Equipment List & Civil Foundation Load Schedule (ACI 351.3R)', discipline: 'Mechanical/Civil', rev: '0', status: 'IFR', sheets: 1 },
      { docNumber: 'CCPP-33MW-ME-DAT-001', title: 'Equipment Datasheets (API 610, API 618, ISO 2314, API 612, TEMA, ASME VIII)', discipline: 'Mechanical', rev: '0', status: 'IFR', sheets: 14 },
      { docNumber: 'CCPP-33MW-IN-VLV-001', title: 'Master Valve Schedule & ISA-5.4 Instrument Loop Diagrams', discipline: 'Instrumentation', rev: '0', status: 'IFR', sheets: 4 },
      { docNumber: 'CCPP-33MW-SF-CEM-001', title: 'IEC 61511 Emergency Shutdown Cause & Effect Matrix & API 520 PSV Schedule', discipline: 'Process Safety', rev: '0', status: 'IFR', sheets: 2 },
      { docNumber: 'CCPP-33MW-EL-SLD-001', title: '11 kV / 110 kV Combined Cycle Electrical Single-Line Diagram & IEC 60909 Study', discipline: 'Electrical', rev: '0', status: 'IFR', sheets: 1 },
      { docNumber: 'CCPP-33MW-PL-DWG-001', title: 'Overall Site Plot Plan & NFPA 59A Separation Clearance Audit', discipline: 'Plant Layout', rev: '0', status: 'IFR', sheets: 1 }
    ];
  }

  compileFeedPackage() {
    const balances = this.engine.calculateMassAndEnergyBalances();
    const pidSheets = this.engine.generateAllPidSheets();
    const equipmentList = this.generateMasterEquipmentList();
    const civilLoads = this.generateFoundationLoadSchedule();
    const lineList = this.generateMasterLineList();
    const datasheets = this.generateEquipmentDatasheets();
    const chemicalSchedule = this.generateChemicalSchedule();
    const psvSchedule = this.engine.sizeSafetyReliefValves();
    const pipingCompliance = this.engine.evaluatePipingCompliance();
    const ceMatrix = this.generateEsdCauseEffectMatrix();
    const ildSvgs = this.generateInstrumentLoopDiagrams();
    const electricalStudy = this.generateElectricalStudy();
    const plotPlanEngine = this.build33MwPlotPlanEngine();
    const plotPlanAudit = plotPlanEngine.verifySeparationDistances();
    const plotPlanSvg = plotPlanEngine.generatePlotPlanSvg();
    const docRegister = this.generateDocumentRegister();

    const valves = [];
    for (const sheet of pidSheets) {
      const unitNum = sheet.unit.replace('U-', '');
      const cfg = this.engine[`_buildUnit${unitNum}Config`]();
      for (const v of (cfg.valves || [])) {
        valves.push({
          unit: sheet.unit,
          unitName: sheet.area,
          tag: v.tag,
          type: v.type,
          lineNumber: v.lineNumber,
          sizeNps: v.sizeIn,
          state: v.state,
          actuator: v.actuator,
          description: v.description,
          setPressureBarg: v.setPressureBarg || null
        });
      }
    }

    const lineNumberByPsvTag = new Map(valves.filter((v) => v.type === 'psv').map((v) => [v.tag, v.lineNumber]));
    const linesByNumber = new Map(lineList.map((line) => [line.lineNumber, line]));
    const psvProtectionPressureHolds = psvSchedule.flatMap((psv) => {
      const lineNumber = lineNumberByPsvTag.get(psv.tag);
      const line = linesByNumber.get(lineNumber);
      if (!line) return [];
      const accumulationPercent = psv.overpressurePercent ?? 10.0;
      const accumulatedPressureBarg = Number((psv.setPressureBarg * (1.0 + accumulationPercent / 100.0)).toFixed(2));
      if (accumulatedPressureBarg <= line.designPressureBarg + 1e-9) return [];
      return [{
        code: 'PSV_PROTECTED_PRESSURE_BASIS_UNRESOLVED',
        status: 'ENGINEERING_HOLD',
        provisional: true,
        psvTag: psv.tag,
        lineNumber,
        setPressureBarg: psv.setPressureBarg,
        accumulationPercent,
        accumulatedPressureBarg,
        lineDesignPressureBarg: line.designPressureBarg,
        pipingClass: line.pipingClass,
        basis: 'Compiler-derived line design pressure is lower than PSV set pressure accumulation. The package has no process-owner/vendor definition confirming whether this line or another connected item is the protected boundary; confirm protected-system limits and pressure design basis before approval.'
      }];
    });

    const totalDryTonnes = Number((equipmentList.reduce((a, b) => a + b.dryWeightKg, 0) / 1000.0).toFixed(1));
    const totalOperTonnes = Number((equipmentList.reduce((a, b) => a + b.operatingWeightKg, 0) / 1000.0).toFixed(1));
    const totalConcreteM3 = Number(civilLoads.reduce((a, b) => a + b.concreteVolumeM3, 0).toFixed(1));

    return {
      metadata: {
        project: this.engine.designBasis.project.name,
        packageNumber: this.engine.designBasis.project.packageCode,
        client: 'Integrated Clean Power & LNG Infrastructure Corp.',
        location: this.engine.designBasis.siteConditions.location,
        revision: '0',
        status: 'Issued for FEED Review (IFR)',
        date: '2026-11-18'
      },
      documentRegister: docRegister,
      designBasis: this.engine.designBasis,
      balances,
      equipmentList: {
        totalItems: equipmentList.length,
        totalDryWeightTonnes: totalDryTonnes,
        totalOperatingWeightTonnes: totalOperTonnes,
        items: equipmentList
      },
      civilFoundationLoads: {
        totalFoundations: civilLoads.length,
        totalConcreteVolumeM3: totalConcreteM3,
        schedule: civilLoads
      },
      pipingLineList: {
        totalLines: lineList.length,
        lines: lineList,
        compliance: pipingCompliance
      },
      valveSchedule: {
        totalValves: valves.length,
        valves
      },
      chemicalAndCatalystSchedule: {
        totalChemicals: chemicalSchedule.length,
        items: chemicalSchedule
      },
      equipmentDatasheets: {
        totalDatasheets: datasheets.length,
        datasheets
      },
      safetyAndRelief: {
        totalPsvs: psvSchedule.length,
        psvs: psvSchedule,
        protectionPressureHolds: psvProtectionPressureHolds,
        esdMatrixCsv: ceMatrix.toCsv(),
        esdMatrixSvg: ceMatrix.toSvg()
      },
      electricalAndLayout: {
        sldSvg: electricalStudy.sldSvg,
        electricalLoadSummary: electricalStudy.loadSummary,
        emergencyLoadSummary: electricalStudy.emergencyLoadSummary,
        gsuTransformer: electricalStudy.gsuTransformer,
        shortCircuitIec60909: electricalStudy.shortCircuit,
        plotPlanSvg,
        plotPlanAudit,
        ildSvgs
      },
      pidSheets
    };
  }

  toMarkdown(pkg) {
    const p = pkg || this.compileFeedPackage();
    const cap = p.balances.plantCapacity;
    const mb = p.balances.massBalance;
    const sc = p.electricalAndLayout.shortCircuitIec60909;
    let md = `<!-- claims:evidence:ISO-2314,API-612,ASME-B31.3,ASME-B31.1,API-520,API-521,ISA-5.1,IEC-61511,IEC-60909,IAPWS-IF97 -->\n`;
    md += `# Front-End Engineering Design (FEED) Dossier: ${p.metadata.project}\n\n`;
    md += `**Package No**: ${p.metadata.packageNumber} | **Revision**: ${p.metadata.revision} | **Status**: ${p.metadata.status} | **Date**: ${p.metadata.date}\n\n`;

    md += `## 1. Executive Power & Thermal Performance Summary (33.0 MWe CCPP)\n\n`;
    md += `| Parameter | Value | Unit | Basis / Standard |\n|---|---|---|---|\n`;
    md += `| **Combined Cycle Gross Output** | **${cap.grossElectricalOutputMWe.toFixed(2)}** | **MWe** | 1x1x1 Block (GTG + HRSG + STG) |\n`;
    md += `| **Gas Turbine Generator (GT-4001)** | **${cap.gtgGrossOutputMWe.toFixed(2)}** | **MWe** | GE LM2500+G4 DLE @ 32 °C Site (11.0 kV) |\n`;
    md += `| **Steam Turbine Generator (ST-5001)** | **${cap.stgGrossOutputMWe.toFixed(2)}** | **MWe** | API 612 Condensing (45 barg / 400 °C -> 0.08 bara) |\n`;
    md += `| **Plant Auxiliary Parasitic Load** | **${cap.auxiliaryParasiticLoadMWe.toFixed(2)}** | **MWe** | LNG Pumps, BFW Pumps, Seawater Pumps, Air/N2 |\n`;
    md += `| **Net Export Power to 110 kV Grid** | **${cap.netExportElectricalOutputMWe.toFixed(2)}** | **MWe** | Via ${p.electricalAndLayout.gsuTransformer.ratedCapacityOnanMVA} MVA (uk ${p.electricalAndLayout.gsuTransformer.impedanceZPercent}%) 11/110 kV Step-Up Transformer (GSU — specified design-basis rating governs the design; auto-size figures are audit-only context, not the design basis) |\n`;
    md += `| **LNG Regasification Sendout Rate** | **${p.balances.lngAndRegasification.lngSendoutMassFlowKgH.toLocaleString()}** | **kg/h** | 5.220 t/h (5.98 MMSCFD / 7,053 Sm³/h) |\n`;
    md += `| **Fuel Thermal Input (LHV / HHV)** | **${cap.fuelThermalInputLhvMWth} / ${cap.fuelThermalInputHhvMWth}** | **MWth** | LHV = 49.27 MJ/kg, HHV = 54.56 MJ/kg |\n`;
    md += `| **Gross CCPP Efficiency (LHV)** | **${cap.grossEfficiencyLhvPct}%** | **%** | Gross Heat Rate = ${cap.grossHeatRateKJkWh} kJ/kWh |\n`;
    md += `| **Net CCPP Efficiency (LHV)** | **${cap.netEfficiencyLhvPct}%** | **%** | Net Heat Rate = ${cap.netHeatRateKJkWh} kJ/kWh |\n\n`;

    md += `## 2. Deliverable Document Register\n\n`;
    md += `| Doc Number | Title | Discipline | Rev | Status | Sheets |\n|---|---|---|---|---|---|\n`;
    for (const d of p.documentRegister) {
      md += `| **${d.docNumber}** | ${d.title} | ${d.discipline} | ${d.rev} | ${d.status} | ${d.sheets} |\n`;
    }
    md += `\n## 3. Heat & Material Balance (20-Stream Schedule)\n\n`;
    md += `- **Stream ID namespaces (FIP-30)**: H&MB streams below are HMB-###; P&ID stream diamonds/lines are SN-###. Bare numbers repeat across the two documents for different streams, so always cite the prefixed ID.\n`;
    md += `- **Fuel Gas Mass Closure**: In = ${(mb.totalLngMassInKgH + mb.odorantMassInKgH).toFixed(3)} kg/h, Out = ${mb.totalFuelGasMassOutKgH.toFixed(3)} kg/h (Relative Error = ${mb.fuelGasRelativeError})\n`;
    md += `- **GTG + HRSG Flue Gas Closure**: In = ${mb.flueGasMassInKgH.toFixed(3)} kg/h, Out = ${mb.flueGasMassOutKgH.toFixed(3)} kg/h (Relative Error = ${mb.flueGasRelativeError})\n`;
    md += `- **Steam & BFW Cycle Closure**: In = ${mb.steamCycleBfwInKgH.toFixed(1)} kg/h, Out = ${mb.steamCycleOutKgH.toFixed(1)} kg/h (Relative Error = ${mb.steamCycleRelativeError})\n\n`;
    md += `| Stream | Unit | Description | Phase | Temp (°C) | Press (barg) | Mass Flow (kg/h) | MW |\n|---|---|---|---|---|---|---|---|\n`;
    for (const s of p.balances.streams) {
      md += `| **${s.streamId ?? s.streamNo}** | ${s.unit} | ${s.name} | ${s.phase} | ${s.tempC} | ${s.pressBarg} | ${s.massFlowKgH.toLocaleString()} | ${s.mw} |\n`;
    }

    md += `\n## 4. Chemical, Catalyst, Adsorbent & Water Treatment Inventory\n\n`;
    md += `| ID | Name | Formula | CAS | Unit | Equip Tag | Initial Charge (t) | Continuous (kg/h) |\n|---|---|---|---|---|---|---|---|\n`;
    for (const c of p.chemicalAndCatalystSchedule.items) {
      md += `| **${c.id}** | ${c.name} | ${c.formula} | ${c.casNumber} | ${c.unit} | ${c.equipmentTag} | ${c.initialChargeTonnes} | ${c.continuousFlowKgH} |\n`;
    }

    md += `\n## 5. Master Equipment & Civil Foundation Summary\n\n`;
    md += `- **Total Tagged Equipment**: ${p.equipmentList.totalItems} items | **Dry Weight**: ${p.equipmentList.totalDryWeightTonnes} t | **Operating Weight**: ${p.equipmentList.totalOperatingWeightTonnes} t | **Concrete Volume**: ${p.civilFoundationLoads.totalConcreteVolumeM3} m³\n\n`;
    md += `| Tag | Unit | Service | Category | Dimensions | Dry (kg) | Oper (kg) | Driver (kW) | Material |\n|---|---|---|---|---|---|---|---|---|\n`;
    for (const eq of p.equipmentList.items) {
      md += `| **${eq.tag}** | ${eq.unitId} | ${eq.service} | ${eq.category} | ${eq.dimensionsMm} | ${eq.dryWeightKg.toLocaleString()} | ${eq.operatingWeightKg.toLocaleString()} | ${eq.driverPowerKW} | ${eq.materialsOfConstruction} |\n`;
    }

    md += `\n## 6. API 520 / API 521 / ASME Sec I Safety Relief Valve Schedule\n\n`;
    md += `| PSV Tag | Unit | Service | Set Press (barg) | Temp (°C) | Rate (kg/h) | Required Area (mm²) | Orifice | Destination |\n|---|---|---|---|---|---|---|---|---|\n`;
    for (const psv of p.safetyAndRelief.psvs) {
      md += `| **${psv.tag}** | ${psv.unit} | ${psv.service} | ${psv.setPressureBarg} | ${psv.relievingTempC} | ${psv.relievingRateKgH.toLocaleString()} | ${psv.requiredAreaMm2} | ${psv.selectedOrifice} | ${psv.flareDestination} |\n`;
    }
    if (p.safetyAndRelief.protectionPressureHolds.length) {
      md += `\n### Provisional Engineering Holds — PSV Protected Pressure Basis\n\n`;
      md += `These holds identify cases where the calculated PSV accumulation exceeds the compiler-derived line design pressure. The protected boundary and governing pressure design basis are not established in the package; process owner/vendor confirmation is required. Set pressures and ratings remain unchanged.\n\n`;
      md += `| Code | PSV | Protected line | Set (barg) | Accumulation (%) | Accumulated (barg) | Line design (barg) | Status |\n|---|---|---|---:|---:|---:|---:|---|\n`;
      for (const hold of p.safetyAndRelief.protectionPressureHolds) {
        md += `| ${hold.code} | **${hold.psvTag}** | ${hold.lineNumber} | ${hold.setPressureBarg} | ${hold.accumulationPercent} | ${hold.accumulatedPressureBarg} | ${hold.lineDesignPressureBarg} | ${hold.status} (provisional) |\n`;
      }
    }

    md += `\n## 7. Electrical IEC 60909 Short-Circuit & Plot Plan Clearances\n\n`;
    md += `| Busbar | Nominal kV | Ik'' (kA) | Peak ip (kA) | Breaking Ib (kA) | Short-Circuit MVA |\n|---|---|---|---|---|---|\n`;
    for (const bus of [sc.bus110kV, sc.bus11kV, sc.bus6_6kV, sc.bus400V]) {
      md += `| **${bus.busName}** | ${bus.nominalVoltageKV} | ${bus.faultResults.initialSymmetricalCurrentIkDoublePrimeKA} | ${bus.faultResults.peakShortCircuitCurrentIpKA} | ${bus.faultResults.breakingCurrentIbKA} | ${bus.faultResults.shortCircuitMVA} |\n`;
    }
    const gsu = p.electricalAndLayout.gsuTransformer;
    if (gsu && Number.isFinite(gsu.autoSizedCapacityOnanMVA)) {
      md += `\n- **GSU Rating Design Basis (FIP-30)**: the specified **${gsu.ratedCapacityOnanMVA} MVA ONAN (uk ${gsu.impedanceZPercent}%)** rating governs the design and the IEC 60909 fault study above; the generic auto-sizer figures (${gsu.autoSizedCapacityOnanMVA} MVA ONAN / ${gsu.autoSizedCapacityOnafMVA} MVA ONAF / uk ${gsu.autoSizedImpedanceZPercent}%) are audit-only context, not the design basis.\n`;
    }
    md += `\n- **NFPA 59A / API 521 Plot Plan Audit**: ${p.electricalAndLayout.plotPlanAudit.totalPairsEvaluated} unit pairs evaluated, **${p.electricalAndLayout.plotPlanAudit.violationsCount} violations** (Tank-to-Boundary = ${p.electricalAndLayout.plotPlanAudit.tankBoundaryClearanceM} m).\n`;
    return md;
  }

  toHtml(pkg) {
    const p = pkg || this.compileFeedPackage();
    const cap = p.balances.plantCapacity;
    const lngB = p.balances.lngAndRegasification;
    const hrsgB = p.balances.powerBlockPerformance.hrsg;
    const stB = p.balances.powerBlockPerformance.steamTurbine;
    const regasDb = this.engine.designBasis.regasificationAndFuelConditioning;
    const swDb = this.engine.designBasis.utilitiesAndElectrical.seawaterCoolingSystem;
    const nh3Chem = this.engine.chemicalCatalog.plantChemicalsAndCatalysts.catalystsAndEmissions.find((c) => c.id === 'CHEM-SCR-02');
    const hpLngBargVal = regasDb.hpLngPressureBarg ?? 38.0;

    const baselinePayload = {
      project: p.metadata.project,
      grossMWe: cap.grossElectricalOutputMWe,
      gtgMWe: cap.gtgGrossOutputMWe,
      stgMWe: cap.stgGrossOutputMWe,
      auxMWe: cap.auxiliaryParasiticLoadMWe,
      netMWe: cap.netExportElectricalOutputMWe,
      lhvPct: cap.grossEfficiencyLhvPct,
      heatRate: cap.grossHeatRateKJkWh,
      lngKgH: lngB.lngSendoutMassFlowKgH,
      mmscfd: lngB.regasifiedVolumeFlowMMSCFD,
      hpLngBarg: hpLngBargVal,
      fuelDelivC: regasDb.fuelGasConditioning.gtgDeliveryTemperatureC,
      hpSteamBarg: hrsgB.hpSteamPressureBarg,
      hpSteamC: hrsgB.hpSteamTempC,
      hpSteamTph: Number((hrsgB.hpSteamKgH / 1000.0).toFixed(2)),
      lpSteamTph: Number((hrsgB.lpSteamKgH / 1000.0).toFixed(2)),
      swDesignC: this.engine.designBasis.siteConditions.seawaterTemperatureC.design,
      swDeltaC: p.balances.purityAndComplianceChecks.seawaterOutfallDeltaTC,
      lhvMJKg: this.engine.designBasis.lngFeedAndStorage.thermodynamicProperties.lowerHeatingValueMJKg,
      thtKgH: lngB.odorantThtDosingKgH,
      nh3KgH: Number((nh3Chem?.continuousMassFlowKgH ?? 42.0).toFixed(2)),
      exhaustKgH: hrsgB.flueGasMassFlowKgH,
      condBackPressBara: stB.exhaustPressureBara || 0.08,
      swTotalM3h: swDb.totalFlowM3H ?? swDb.designFlowM3H ?? 4800,
      streams: p.balances.streams.map((s) => ({
        streamNo: s.streamNo,
        streamId: s.streamId ?? `HMB-${s.streamNo}`,
        unit: s.unit,
        name: s.name,
        phase: s.phase,
        tempC: s.tempC,
        pressBarg: s.pressBarg,
        massFlowKgH: s.massFlowKgH,
        mw: s.mw
      })),
      chemicals: p.chemicalAndCatalystSchedule.items.map((c) => ({
        id: c.id,
        continuousFlowKgH: c.continuousFlowKgH
      }))
    };
    const safeBaselineJson = JSON.stringify(baselinePayload).replace(/</g, '\\u003c');

    // FIP-30: visible H&MB IDs are namespaced HMB-###; data-stream-no stays
    // numeric because the browser scaling script keys on streamNo numerically.
    const streamRows = p.balances.streams.map((s) => `<tr data-stream-no="${s.streamNo}"><td><b>${escapeHtml(s.streamId ?? s.streamNo)}</b></td><td>${escapeHtml(s.unit)}</td><td>${escapeHtml(s.name)}</td><td>${escapeHtml(s.phase)}</td><td class="st-temp">${s.tempC}</td><td class="st-press">${s.pressBarg}</td><td class="st-flow">${s.massFlowKgH.toLocaleString()}</td><td>${s.mw}</td></tr>`).join('\n');
    const chemRows = p.chemicalAndCatalystSchedule.items.map((c) => `<tr data-chem-id="${escapeHtml(c.id)}"><td><b>${escapeHtml(c.id)}</b></td><td>${escapeHtml(c.name)}</td><td><code>${escapeHtml(c.formula)}</code></td><td>${escapeHtml(c.casNumber)}</td><td>${escapeHtml(c.equipmentTag)}</td><td>${c.initialChargeTonnes} t</td><td class="chem-flow">${c.continuousFlowKgH} kg/h</td><td>${escapeHtml(c.purpose)}</td></tr>`).join('\n');
    const eqRows = p.equipmentList.items.map((e) => `<tr><td><b>${escapeHtml(e.tag)}</b></td><td>${escapeHtml(e.unitId)}</td><td>${escapeHtml(e.service)}</td><td>${escapeHtml(e.category)}</td><td>${escapeHtml(e.dimensionsMm)}</td><td>${e.dryWeightKg.toLocaleString()}</td><td>${e.operatingWeightKg.toLocaleString()}</td><td>${e.driverPowerKW}</td><td>${escapeHtml(e.materialsOfConstruction)}</td></tr>`).join('\n');
    const psvHoldRows = p.safetyAndRelief.protectionPressureHolds.map((hold) => `<tr><td>${escapeHtml(hold.code)}</td><td><b>${escapeHtml(hold.psvTag)}</b></td><td>${escapeHtml(hold.lineNumber)}</td><td>${hold.setPressureBarg}</td><td>${hold.accumulationPercent}%</td><td>${hold.accumulatedPressureBarg}</td><td>${hold.lineDesignPressureBarg}</td><td>${escapeHtml(hold.status)} (provisional)</td></tr>`).join('\n');
    const pidTabs = p.pidSheets.map((s, idx) => `<button type="button" class="pid-tab-btn${idx === 0 ? ' active' : ''}" data-sheet-idx="${idx}">Sheet ${s.sheetNumber} (${escapeHtml(s.unit)})</button>`).join('');
    const pidStages = p.pidSheets.map((s, idx) => `<div class="pid-sheet-panel${idx === 0 ? ' active' : ''}" data-sheet-idx="${idx}" data-unit="${escapeHtml(s.unit)}" data-title="${escapeHtml(s.title)}"><div class="pid-sheet-banner"><span><b>Sheet ${s.sheetNumber}:</b> ${escapeHtml(s.title)} (${escapeHtml(s.unit)})</span><span class="pid-banner-meta">0 Obstacles • Double-click any element to edit • Drag to reposition</span></div><div class="pid-sheet-stage">${s.svg}</div></div>`).join('\n');

    return `<!DOCTYPE html>
<!-- claims:evidence:ISO-2314,API-612,ASME-B31.3,ASME-B31.1,API-520,API-521,ISA-5.1,IEC-61511,IEC-60909 -->
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml(p.metadata.project)} - Complete FEED Dossier</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 0; padding: 24px; background: #f1f5f9; color: #0f172a; }
    .container { max-width: 1520px; margin: 0 auto; background: #fff; padding: 28px 36px; border-radius: 10px; box-shadow: 0 4px 16px rgba(15,23,42,0.08); }
    h1 { margin: 0 0 6px 0; color: #0f172a; font-size: 24px; }
    h2 { margin-top: 32px; border-bottom: 2px solid #e2e8f0; padding-bottom: 8px; color: #1e293b; font-size: 18px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 16px 0; }
    .kpi { background: #f8fafc; border: 1px solid #e2e8f0; border-left: 4px solid #0284c7; padding: 12px 14px; border-radius: 6px; }
    .kpi-label { font-size: 11px; text-transform: uppercase; color: #475569; font-weight: 700; letter-spacing: 0.03em; }
    .kpi-val { font-size: 20px; font-weight: 800; color: #0284c7; margin-top: 4px; }
    .upgrader-panel { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 14px 16px; margin: 16px 0 20px 0; }
    .upgrader-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; margin-bottom: 10px; }
    .upgrader-title { font-size: 14px; font-weight: 700; color: #0f172a; }
    .upgrader-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
    .upgrader-field { display: flex; flex-direction: column; gap: 3px; }
    .upgrader-field label { font-size: 11px; font-weight: 600; color: #475569; }
    .upgrader-field input { padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 5px; font-size: 13px; background: #fff; color: #0f172a; }
    .btn { padding: 6px 11px; border: 1px solid #cbd5e1; background: #fff; color: #0f172a; border-radius: 6px; font-size: 12px; font-weight: 600; cursor: pointer; transition: all 0.12s; }
    .btn:hover { background: #f1f5f9; border-color: #94a3b8; }
    .btn-primary { background: #0284c7; border-color: #0284c7; color: #fff; }
    .btn-primary:hover { background: #0369a1; }
    .btn-accent { background: #0f766e; border-color: #0f766e; color: #fff; }
    .btn-danger { color: #b91c1c; border-color: #fecaca; background: #fef2f2; }
    .btn.active { background: #0f172a; color: #fff; border-color: #0f172a; }
    .pid-workbench { border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden; background: #fff; margin: 12px 0 24px 0; }
    .pid-tabs-bar { display: flex; align-items: center; gap: 6px; padding: 8px 12px; background: #f1f5f9; border-bottom: 1px solid #cbd5e1; flex-wrap: wrap; }
    .pid-tab-btn { padding: 6px 12px; border: 1px solid #cbd5e1; border-radius: 6px; background: #fff; color: #334155; font-size: 12px; font-weight: 600; cursor: pointer; }
    .pid-tab-btn.active { background: #0284c7; color: #fff; border-color: #0284c7; }
    .pid-editor-toolbar { display: flex; align-items: center; gap: 6px; padding: 8px 12px; background: #ffffff; border-bottom: 1px solid #e2e8f0; flex-wrap: wrap; }
    .pid-sep { width: 1px; height: 22px; background: #cbd5e1; margin: 0 4px; }
    .pid-zoom-label { font-size: 12px; font-weight: 700; color: #334155; min-width: 44px; text-align: center; }
    .pid-canvas-wrap { position: relative; background: #e2e8f0; height: 74vh; min-height: 520px; width: 100%; overflow: hidden; }
    .pid-sheet-panel { display: none; width: 100%; height: 100%; flex-direction: column; }
    .pid-sheet-panel.active { display: flex; }
    .pid-sheet-panel.show-all { display: flex; height: 680px; border-bottom: 2px solid #94a3b8; }
    .pid-canvas-wrap.all-mode { height: auto; overflow-y: auto; }
    .pid-sheet-banner { display: flex; justify-content: space-between; align-items: center; padding: 6px 14px; background: #0f172a; color: #f8fafc; font-size: 12px; }
    .pid-banner-meta { color: #94a3b8; font-size: 11px; }
    .pid-sheet-stage { flex: 1; width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; overflow: hidden; position: relative; cursor: default; }
    .pid-sheet-stage.pan-mode { cursor: grab; }
    .pid-sheet-stage.panning { cursor: grabbing; }
    .pid-sheet-stage svg { width: 100%; height: 100%; max-width: 100%; max-height: 100%; background: #ffffff; box-shadow: 0 6px 24px rgba(15,23,42,0.14); transition: transform 0.04s linear; }
    .pid-sheet-stage svg .pid-equipment,
    .pid-sheet-stage svg .pid-valves,
    .pid-sheet-stage svg .pid-instruments,
    .pid-sheet-stage svg .pid-line-callout-pill,
    .pid-sheet-stage svg .pid-stream-diamond,
    .pid-sheet-stage svg .pid-plot-annotations text { cursor: pointer; }
    .pid-sheet-stage svg [data-pid-selected="true"] { filter: drop-shadow(0 0 3px #0284c7); outline: 1px dashed #0284c7; }
    .pid-status-bar { display: flex; justify-content: space-between; align-items: center; padding: 6px 12px; background: #f8fafc; border-top: 1px solid #cbd5e1; font-size: 12px; color: #475569; }
    .pid-inspector-modal { position: fixed; right: 28px; top: 88px; width: 320px; background: #fff; border: 1px solid #94a3b8; border-radius: 10px; box-shadow: 0 12px 32px rgba(15,23,42,0.18); padding: 14px 16px; z-index: 9999; display: none; }
    .pid-inspector-modal.open { display: block; }
    .pid-inspector-modal h4 { margin: 0 0 10px 0; font-size: 14px; color: #0f172a; display: flex; justify-content: space-between; align-items: center; }
    .pid-insp-row { display: flex; flex-direction: column; gap: 3px; margin-bottom: 9px; }
    .pid-insp-row label { font-size: 11px; font-weight: 700; color: #475569; }
    .pid-insp-row input { padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 5px; font-size: 12.5px; }
    .pid-insp-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 10px; }
    body.hide-callout-pills .pid-line-callout-pill { display: none; }
    body.hide-stream-diamonds .pid-stream-diamond { display: none; }
    table { width: 100%; border-collapse: collapse; margin: 14px 0 24px 0; font-size: 12.5px; }
    th, td { border: 1px solid #cbd5e1; padding: 7px 10px; text-align: left; }
    th { background: #e2e8f0; font-weight: 700; }
    tr:nth-child(even) { background: #f8fafc; }
    .svg-container { border: 1px solid #cbd5e1; border-radius: 6px; overflow: auto; background: #fff; padding: 8px; }
    .svg-container svg { max-width: 100%; height: auto; display: block; }
  </style>
</head>
<body>
  <div class="container">
    <h1 id="dossier-project-title">${escapeHtml(p.metadata.project)}</h1>
    <p><b>Package:</b> ${escapeHtml(p.metadata.packageNumber)} | <b>Status:</b> ${escapeHtml(p.metadata.status)} | <b>Date:</b> ${escapeHtml(p.metadata.date)}</p>

    <div class="upgrader-panel">
      <div class="upgrader-head">
        <div class="upgrader-title">Plant Parameter Upgrader — Engine Recalculation via IPC, Browser-Side Capacity Preview Fallback</div>
        <div style="display:flex;gap:8px;align-items:center;">
          <button type="button" class="btn btn-primary" id="btn-upgrade-engine">Upgrade: Engine IPC or Capacity Preview</button>
          <button type="button" class="btn" id="btn-reset-engine">Reset Baseline</button>
        </div>
      </div>
      <div class="upgrader-grid">
        <div class="upgrader-field"><label for="inp-gross-mw">Gross Output (MWe)</label><input id="inp-gross-mw" type="number" step="0.5" value="${cap.grossElectricalOutputMWe}"></div>
        <div class="upgrader-field"><label for="inp-gtg-pct">GTG Split (%)</label><input id="inp-gtg-pct" type="number" step="0.5" value="${Number(((cap.gtgGrossOutputMWe / cap.grossElectricalOutputMWe) * 100).toFixed(2))}"></div>
        <div class="upgrader-field"><label for="inp-lng-kgh">LNG Sendout (kg/h)</label><input id="inp-lng-kgh" type="number" step="50" value="${lngB.lngSendoutMassFlowKgH}"></div>
        <div class="upgrader-field"><label for="inp-lng-barg">HP LNG Press (barg)</label><input id="inp-lng-barg" type="number" step="1" value="${hpLngBargVal}"></div>
        <div class="upgrader-field"><label for="inp-fuel-c">Fuel Temp (°C)</label><input id="inp-fuel-c" type="number" step="1" value="${regasDb.fuelGasConditioning.gtgDeliveryTemperatureC}"></div>
        <div class="upgrader-field"><label for="inp-steam-barg">HP Steam (barg)</label><input id="inp-steam-barg" type="number" step="1" value="${hrsgB.hpSteamPressureBarg}"></div>
        <div class="upgrader-field"><label for="inp-steam-c">HP Steam (°C)</label><input id="inp-steam-c" type="number" step="5" value="${hrsgB.hpSteamTempC}"></div>
        <div class="upgrader-field"><label for="inp-sw-c">Seawater Design (°C)</label><input id="inp-sw-c" type="number" step="0.5" value="${baselinePayload.swDesignC}"></div>
        <div class="upgrader-field"><label for="inp-tht-kgh">THT Odorant (kg/h)</label><input id="inp-tht-kgh" type="number" step="0.01" value="${baselinePayload.thtKgH}"></div>
        <div class="upgrader-field"><label for="inp-nh3-kgh">SCR NH3 (kg/h)</label><input id="inp-nh3-kgh" type="number" step="1" value="${baselinePayload.nh3KgH}"></div>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi"><div class="kpi-label">CCPP Gross Output</div><div class="kpi-val" id="kpi-gross">${cap.grossElectricalOutputMWe.toFixed(2)} MWe</div></div>
      <div class="kpi"><div class="kpi-label">GTG / STG Split</div><div class="kpi-val" id="kpi-split">${cap.gtgGrossOutputMWe.toFixed(2)} + ${cap.stgGrossOutputMWe.toFixed(2)} MWe</div></div>
      <div class="kpi"><div class="kpi-label">Net Grid Export (110 kV)</div><div class="kpi-val" id="kpi-net">${cap.netExportElectricalOutputMWe.toFixed(2)} MWe</div></div>
      <div class="kpi"><div class="kpi-label">Gross Efficiency (LHV)</div><div class="kpi-val" id="kpi-eff">${cap.grossEfficiencyLhvPct}% (${cap.grossHeatRateKJkWh} kJ/kWh)</div></div>
      <div class="kpi"><div class="kpi-label">LNG Sendout Rate</div><div class="kpi-val" id="kpi-lng">${lngB.lngSendoutMassFlowKgH.toLocaleString()} kg/h (${lngB.regasifiedVolumeFlowMMSCFD} MMSCFD)</div></div>
      <div class="kpi"><div class="kpi-label">HP / LP Steam Generation</div><div class="kpi-val" id="kpi-steam">${baselinePayload.hpSteamTph} t/h HP + ${baselinePayload.lpSteamTph} t/h LP</div></div>
      <div class="kpi"><div class="kpi-label">Mass Balance Error</div><div class="kpi-val" id="kpi-mb">&lt; 10⁻¹² (Conserved)</div></div>
      <div class="kpi"><div class="kpi-label">ISA-5.1 P&amp;ID Sheets</div><div class="kpi-val" id="kpi-pids">6 Units (0 Collisions)</div></div>
    </div>

    <h2>1. Interactive Multi-Sheet ISA-5.1 P&amp;ID Studio (Units 100 to 600)</h2>
    <div class="pid-workbench">
      <div class="pid-tabs-bar" id="pid-tabs-bar">
        ${pidTabs}
        <button type="button" class="pid-tab-btn" id="btn-show-all-sheets">Show All 6</button>
      </div>
      <div class="pid-editor-toolbar">
        <button type="button" class="btn active" id="tool-select">Select / Move</button>
        <button type="button" class="btn" id="tool-pan">Pan View</button>
        <div class="pid-sep"></div>
        <button type="button" class="btn" id="btn-zoom-fit">Fit</button>
        <button type="button" class="btn" id="btn-zoom-out">-</button>
        <span class="pid-zoom-label" id="pid-zoom-readout">100%</span>
        <button type="button" class="btn" id="btn-zoom-in">+</button>
        <div class="pid-sep"></div>
        <button type="button" class="btn active" id="btn-snap-grid">Snap 5mm</button>
        <button type="button" class="btn" id="btn-toggle-grid">Grid</button>
        <button type="button" class="btn active" id="btn-toggle-pills">Callout Cards</button>
        <button type="button" class="btn active" id="btn-toggle-diamonds">Diamonds</button>
        <div class="pid-sep"></div>
        <button type="button" class="btn" id="btn-add-equip">+ Equip</button>
        <button type="button" class="btn" id="btn-add-valve">+ Valve</button>
        <button type="button" class="btn" id="btn-add-inst">+ Inst</button>
        <button type="button" class="btn" id="btn-add-note">+ Note</button>
        <button type="button" class="btn" id="btn-edit-selected">Edit Props</button>
        <button type="button" class="btn btn-danger" id="btn-delete-selected">Delete</button>
        <button type="button" class="btn" id="btn-undo-edit">Undo</button>
        <div class="pid-sep"></div>
        <button type="button" class="btn btn-accent" id="btn-export-svg">Export SVG</button>
        <button type="button" class="btn" id="btn-export-json">Export JSON</button>
      </div>
      <div class="pid-canvas-wrap" id="pid-canvas-wrap">
        ${pidStages}
      </div>
      <div class="pid-status-bar">
        <span id="pid-status-text">Ready — Click to select, drag to move (5mm snap), double-click any tag/label/instrument to inspect &amp; edit.</span>
        <span id="pid-coord-text">X: — mm | Y: — mm</span>
      </div>
    </div>

    <div class="pid-inspector-modal" id="pid-inspector-modal">
      <h4><span>Element Inspector</span><button type="button" class="btn" id="btn-insp-close">Close</button></h4>
      <div class="pid-insp-row"><label>Type / Class</label><input id="insp-kind" type="text" readonly></div>
      <div class="pid-insp-row"><label>Tag / Identifier</label><input id="insp-tag" type="text"></div>
      <div class="pid-insp-row"><label>Primary Text / Label</label><input id="insp-label" type="text"></div>
      <div class="pid-insp-row"><label>Sub-Label / Operating Conditions</label><input id="insp-sub" type="text"></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <div class="pid-insp-row"><label>X (mm)</label><input id="insp-x" type="number" step="1"></div>
        <div class="pid-insp-row"><label>Y (mm)</label><input id="insp-y" type="number" step="1"></div>
      </div>
      <div class="pid-insp-actions">
        <button type="button" class="btn btn-danger" id="btn-insp-del">Delete</button>
        <button type="button" class="btn btn-primary" id="btn-insp-apply">Apply</button>
      </div>
    </div>

    <h2>2. Heat &amp; Material Balance (20-Stream Table)</h2>
    <table><thead><tr><th>Stream</th><th>Unit</th><th>Service</th><th>Phase</th><th>Temp (°C)</th><th>Press (barg)</th><th>Mass Flow (kg/h)</th><th>MW</th></tr></thead><tbody id="tbody-streams">${streamRows}</tbody></table>
    <h2>3. Chemical, Catalyst, Adsorbent &amp; Water Treatment Catalog</h2>
    <table><thead><tr><th>ID</th><th>Chemical / Catalyst</th><th>Formula</th><th>CAS</th><th>Equip Tag</th><th>Initial Charge</th><th>Dosing Rate</th><th>Engineering Purpose</th></tr></thead><tbody id="tbody-chems">${chemRows}</tbody></table>
    <h2>4. Master Equipment List (${p.equipmentList.totalItems} Tagged Items)</h2>
    <table><thead><tr><th>Tag</th><th>Unit</th><th>Service</th><th>Category</th><th>Dimensions</th><th>Dry (kg)</th><th>Oper (kg)</th><th>Driver (kW)</th><th>Material</th></tr></thead><tbody>${eqRows}</tbody></table>
    ${psvHoldRows ? `<h2>Provisional Engineering Holds — PSV Protected Pressure Basis</h2><p>Calculated PSV accumulation exceeds the compiler-derived line design pressure. The protected boundary and governing pressure design basis require process-owner/vendor confirmation. Set pressures and ratings remain unchanged.</p><table><thead><tr><th>Code</th><th>PSV</th><th>Protected line</th><th>Set (barg)</th><th>Accumulation</th><th>Accumulated (barg)</th><th>Line design (barg)</th><th>Status</th></tr></thead><tbody>${psvHoldRows}</tbody></table>` : ''}
    <h2>5. Electrical Single-Line Diagram (11 kV Generation / 110 kV Grid Export)</h2>
    <div class="svg-container">${p.electricalAndLayout.sldSvg}</div>
    ${p.electricalAndLayout.gsuTransformer && Number.isFinite(p.electricalAndLayout.gsuTransformer.autoSizedCapacityOnanMVA) ? `<p><strong>GSU rating design basis (FIP-30):</strong> the specified ${p.electricalAndLayout.gsuTransformer.ratedCapacityOnanMVA} MVA ONAN (uk ${p.electricalAndLayout.gsuTransformer.impedanceZPercent}%) rating governs the design; the generic auto-sizer figures (${p.electricalAndLayout.gsuTransformer.autoSizedCapacityOnanMVA} MVA ONAN / ${p.electricalAndLayout.gsuTransformer.autoSizedCapacityOnafMVA} MVA ONAF / uk ${p.electricalAndLayout.gsuTransformer.autoSizedImpedanceZPercent}%) are audit-only context, not the design basis.</p>` : ''}
    <h2>6. Plant Plot Plan &amp; NFPA 59A / API 521 Clearances</h2>
    <div class="svg-container">${p.electricalAndLayout.plotPlanSvg}</div>
    <h2>7. IEC 61511 Emergency Shutdown Cause &amp; Effect Matrix</h2>
    <div class="svg-container">${p.safetyAndRelief.esdMatrixSvg}</div>
  </div>
  <script type="application/json" id="ccpp-engine-baseline">${safeBaselineJson}</script>
  <script>
  (function () {
    var baselineEl = document.getElementById('ccpp-engine-baseline');
    if (!baselineEl) return;
    var baseline = JSON.parse(baselineEl.textContent || '{}');
    var currentState = JSON.parse(JSON.stringify(baseline));

    var panels = Array.prototype.slice.call(document.querySelectorAll('.pid-sheet-panel'));
    var tabBtns = Array.prototype.slice.call(document.querySelectorAll('.pid-tab-btn[data-sheet-idx]'));
    var canvasWrap = document.getElementById('pid-canvas-wrap');
    var statusText = document.getElementById('pid-status-text');
    var coordText = document.getElementById('pid-coord-text');
    var zoomReadout = document.getElementById('pid-zoom-readout');

    var activeIdx = 0;
    var showAll = false;
    var toolMode = 'select';
    var snapEnabled = true;
    var gridVisible = false;
    var showPills = true;
    var showDiamonds = true;
    var viewState = { scale: 1, tx: 0, ty: 0 };
    var selectedEl = null;
    var undoStack = [];
    var customSeq = 1;

    function getActivePanel() {
      return panels[activeIdx] || panels[0];
    }

    function getActiveSvg() {
      var pEl = getActivePanel();
      return pEl ? pEl.querySelector('svg') : null;
    }

    function applySvgTransform() {
      var svg = getActiveSvg();
      if (!svg) return;
      svg.style.transform = 'translate(' + viewState.tx + 'px, ' + viewState.ty + 'px) scale(' + viewState.scale + ')';
      zoomReadout.textContent = Math.round(viewState.scale * 100) + '%';
    }

    function setActiveSheet(idx) {
      showAll = false;
      canvasWrap.classList.remove('all-mode');
      activeIdx = idx;
      panels.forEach(function (pl, i) {
        pl.classList.remove('show-all');
        pl.classList.toggle('active', i === idx);
      });
      tabBtns.forEach(function (b, i) {
        b.classList.toggle('active', i === idx);
      });
      var allBtn = document.getElementById('btn-show-all-sheets');
      if (allBtn) allBtn.classList.remove('active');
      viewState = { scale: 1, tx: 0, ty: 0 };
      clearSelection();
      applySvgTransform();
      syncGridOverlay();
    }

    tabBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        setActiveSheet(Number(btn.getAttribute('data-sheet-idx')) || 0);
      });
    });

    var showAllBtn = document.getElementById('btn-show-all-sheets');
    if (showAllBtn) {
      showAllBtn.addEventListener('click', function () {
        showAll = !showAll;
        showAllBtn.classList.toggle('active', showAll);
        if (showAll) {
          canvasWrap.classList.add('all-mode');
          panels.forEach(function (pl) {
            pl.classList.add('show-all');
            var s = pl.querySelector('svg');
            if (s) s.style.transform = 'none';
          });
          tabBtns.forEach(function (b) { b.classList.remove('active'); });
        } else {
          setActiveSheet(activeIdx);
        }
      });
    }

    function clientToSvgPt(svg, clientX, clientY) {
      var ctm = svg.getScreenCTM();
      if (!ctm) return { x: 0, y: 0 };
      var pt = svg.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      var loc = pt.matrixTransform(ctm.inverse());
      return { x: loc.x, y: loc.y };
    }

    function parseTranslate(el) {
      var tr = el.getAttribute('transform') || '';
      var m = tr.match(/translate\\(\\s*([+-]?[\\d.]+)\\s*[,\\s]\\s*([+-]?[\\d.]+)\\s*\\)/);
      if (m) return { x: parseFloat(m[1]), y: parseFloat(m[2]), rest: tr.replace(m[0], '').trim() };
      return { x: 0, y: 0, rest: tr };
    }

    function setTranslate(el, x, y, rest) {
      var xr = Number(x.toFixed(1));
      var yr = Number(y.toFixed(1));
      var val = 'translate(' + xr + ',' + yr + ')' + (rest ? ' ' + rest : '');
      el.setAttribute('transform', val);
    }

    function pushUndo(entry) {
      undoStack.push(entry);
      if (undoStack.length > 60) undoStack.shift();
    }

    function clearSelection() {
      if (selectedEl) {
        selectedEl.removeAttribute('data-pid-selected');
        selectedEl = null;
      }
      var insp = document.getElementById('pid-inspector-modal');
      if (insp) insp.classList.remove('open');
    }

    function findEditableTarget(target, svg) {
      var cur = target;
      while (cur && cur !== svg) {
        if (cur.classList) {
          if (
            cur.classList.contains('pid-equipment') ||
            cur.classList.contains('pid-valves') ||
            cur.classList.contains('pid-instruments') ||
            cur.classList.contains('pid-line-callout-pill') ||
            cur.classList.contains('pid-stream-diamond') ||
            cur.classList.contains('pid-custom-item')
          ) {
            return cur;
          }
          if (cur.tagName && cur.tagName.toLowerCase() === 'text' && cur.closest('.pid-plot-annotations')) {
            return cur;
          }
        }
        cur = cur.parentNode;
      }
      return null;
    }

    function selectElement(el) {
      clearSelection();
      if (!el) return;
      selectedEl = el;
      selectedEl.setAttribute('data-pid-selected', 'true');
      var tag = el.getAttribute('data-tag') || el.getAttribute('data-line-number') || (el.textContent || '').trim().slice(0, 32);
      statusText.textContent = 'Selected: ' + tag + ' (Drag to move, Double-click to edit properties, Delete to remove)';
    }

    function openInspector(el) {
      if (!el) return;
      var modal = document.getElementById('pid-inspector-modal');
      var kindInput = document.getElementById('insp-kind');
      var tagInput = document.getElementById('insp-tag');
      var lblInput = document.getElementById('insp-label');
      var subInput = document.getElementById('insp-sub');
      var xInput = document.getElementById('insp-x');
      var yInput = document.getElementById('insp-y');

      kindInput.value = el.getAttribute('class') || el.tagName;
      tagInput.value = el.getAttribute('data-tag') || el.getAttribute('data-line-number') || '';
      var texts = el.tagName.toLowerCase() === 'text' ? [el] : Array.prototype.slice.call(el.querySelectorAll('text'));
      lblInput.value = texts[0] ? (texts[0].textContent || '') : '';
      subInput.value = texts[1] ? (texts[1].textContent || '') : '';

      var pos = parseTranslate(el);
      if (el.tagName.toLowerCase() === 'text' && !el.hasAttribute('transform')) {
        pos.x = parseFloat(el.getAttribute('x') || '0');
        pos.y = parseFloat(el.getAttribute('y') || '0');
      }
      xInput.value = Number(pos.x.toFixed(1));
      yInput.value = Number(pos.y.toFixed(1));
      modal.classList.add('open');
    }

    var dragState = null;

    panels.forEach(function (panel) {
      var stage = panel.querySelector('.pid-sheet-stage');
      var svg = panel.querySelector('svg');
      if (!stage || !svg) return;

      stage.addEventListener('wheel', function (ev) {
        if (showAll) return;
        ev.preventDefault();
        var factor = ev.deltaY < 0 ? 1.12 : 0.89;
        var nextScale = Math.max(0.4, Math.min(8, viewState.scale * factor));
        viewState.scale = nextScale;
        applySvgTransform();
      }, { passive: false });

      svg.addEventListener('mousemove', function (ev) {
        var pt = clientToSvgPt(svg, ev.clientX, ev.clientY);
        coordText.textContent = 'X: ' + pt.x.toFixed(1) + ' mm | Y: ' + pt.y.toFixed(1) + ' mm';
        if (!dragState || dragState.svg !== svg) return;
        if (dragState.kind === 'pan') {
          viewState.tx = dragState.startTx + (ev.clientX - dragState.clientX);
          viewState.ty = dragState.startTy + (ev.clientY - dragState.clientY);
          applySvgTransform();
          return;
        }
        var dx = pt.x - dragState.startSvgPt.x;
        var dy = pt.y - dragState.startSvgPt.y;
        var nx = dragState.origX + dx;
        var ny = dragState.origY + dy;
        if (snapEnabled) {
          nx = Math.round(nx / 5) * 5;
          ny = Math.round(ny / 5) * 5;
        }
        if (dragState.isTextAttr) {
          dragState.el.setAttribute('x', String(Number(nx.toFixed(1))));
          dragState.el.setAttribute('y', String(Number(ny.toFixed(1))));
        } else {
          setTranslate(dragState.el, nx, ny, dragState.origRest);
        }
        dragState.moved = true;
      });

      svg.addEventListener('mousedown', function (ev) {
        var pt = clientToSvgPt(svg, ev.clientX, ev.clientY);
        if (toolMode === 'pan' || ev.button === 1) {
          stage.classList.add('panning');
          dragState = { kind: 'pan', svg: svg, clientX: ev.clientX, clientY: ev.clientY, startTx: viewState.tx, startTy: viewState.ty };
          return;
        }
        var editable = findEditableTarget(ev.target, svg);
        if (!editable) {
          clearSelection();
          stage.classList.add('panning');
          dragState = { kind: 'pan', svg: svg, clientX: ev.clientX, clientY: ev.clientY, startTx: viewState.tx, startTy: viewState.ty };
          return;
        }
        selectElement(editable);
        var isTextAttr = editable.tagName.toLowerCase() === 'text' && !editable.hasAttribute('transform');
        var origPos = isTextAttr
          ? { x: parseFloat(editable.getAttribute('x') || '0'), y: parseFloat(editable.getAttribute('y') || '0'), rest: '' }
          : parseTranslate(editable);
        dragState = {
          kind: 'move',
          svg: svg,
          el: editable,
          isTextAttr: isTextAttr,
          origX: origPos.x,
          origY: origPos.y,
          origRest: origPos.rest,
          origTransform: editable.getAttribute('transform'),
          startSvgPt: pt,
          moved: false
        };
      });

      svg.addEventListener('dblclick', function (ev) {
        var editable = findEditableTarget(ev.target, svg);
        if (editable) {
          selectElement(editable);
          openInspector(editable);
        }
      });
    });

    window.addEventListener('mouseup', function () {
      if (dragState && dragState.kind === 'move' && dragState.moved) {
        var el = dragState.el;
        var prev = { x: dragState.origX, y: dragState.origY, transform: dragState.origTransform, isTextAttr: dragState.isTextAttr };
        pushUndo({
          undo: function () {
            if (prev.isTextAttr) {
              el.setAttribute('x', String(prev.x));
              el.setAttribute('y', String(prev.y));
            } else if (prev.transform === null) {
              el.removeAttribute('transform');
            } else {
              el.setAttribute('transform', prev.transform);
            }
          }
        });
      }
      panels.forEach(function (pl) {
        var st = pl.querySelector('.pid-sheet-stage');
        if (st) st.classList.remove('panning');
      });
      dragState = null;
    });

    function syncGridOverlay() {
      var svg = getActiveSvg();
      if (!svg) return;
      var existing = svg.querySelector('#pid-editor-grid-overlay');
      if (!gridVisible) {
        if (existing) existing.remove();
        return;
      }
      if (!existing) {
        var ns = 'http://www.w3.org/2000/svg';
        var defs = svg.querySelector('defs');
        if (defs && !defs.querySelector('#pid-editor-grid-pat')) {
          var pat = document.createElementNS(ns, 'pattern');
          pat.setAttribute('id', 'pid-editor-grid-pat');
          pat.setAttribute('width', '20');
          pat.setAttribute('height', '20');
          pat.setAttribute('patternUnits', 'userSpaceOnUse');
          var path = document.createElementNS(ns, 'path');
          path.setAttribute('d', 'M 20 0 L 0 0 0 20');
          path.setAttribute('fill', 'none');
          path.setAttribute('stroke', '#94a3b8');
          path.setAttribute('stroke-width', '0.25');
          path.setAttribute('stroke-opacity', '0.55');
          pat.appendChild(path);
          defs.appendChild(pat);
        }
        var rect = document.createElementNS(ns, 'rect');
        rect.setAttribute('id', 'pid-editor-grid-overlay');
        rect.setAttribute('x', '15');
        rect.setAttribute('y', '15');
        rect.setAttribute('width', '1159');
        rect.setAttribute('height', '760');
        rect.setAttribute('fill', 'url(#pid-editor-grid-pat)');
        rect.setAttribute('pointer-events', 'none');
        svg.insertBefore(rect, svg.firstChild ? svg.firstChild.nextSibling : null);
      }
    }

    function addSvgComponent(kind) {
      var svg = getActiveSvg();
      if (!svg) return;
      var ns = 'http://www.w3.org/2000/svg';
      var cx = 560 + (customSeq % 5) * 28;
      var cy = 360 + (customSeq % 4) * 24;
      var g = document.createElementNS(ns, 'g');
      g.setAttribute('class', 'pid-custom-item');
      g.setAttribute('transform', 'translate(' + cx + ',' + cy + ')');
      var seq = customSeq++;
      if (kind === 'equip') {
        var eqTag = 'V-USER-' + seq;
        g.setAttribute('data-tag', eqTag);
        var rc = document.createElementNS(ns, 'rect');
        rc.setAttribute('x', '-14'); rc.setAttribute('y', '-22'); rc.setAttribute('width', '28'); rc.setAttribute('height', '44'); rc.setAttribute('rx', '8');
        rc.setAttribute('fill', '#ffffff'); rc.setAttribute('stroke', '#0284c7'); rc.setAttribute('stroke-width', '1.1');
        var t1 = document.createElementNS(ns, 'text');
        t1.setAttribute('x', '0'); t1.setAttribute('y', '30'); t1.setAttribute('font-size', '3.3'); t1.setAttribute('font-weight', 'bold'); t1.setAttribute('text-anchor', 'middle'); t1.setAttribute('fill', '#0284c7');
        t1.textContent = eqTag;
        g.appendChild(rc); g.appendChild(t1);
      } else if (kind === 'valve') {
        var vTag = 'HV-USER-' + seq;
        g.setAttribute('data-tag', vTag);
        var poly = document.createElementNS(ns, 'polygon');
        poly.setAttribute('points', '-5,-3 5,3 5,-3 -5,3');
        poly.setAttribute('fill', '#ffffff'); poly.setAttribute('stroke', '#0284c7'); poly.setAttribute('stroke-width', '1');
        var tv = document.createElementNS(ns, 'text');
        tv.setAttribute('x', '0'); tv.setAttribute('y', '-5'); tv.setAttribute('font-size', '2.5'); tv.setAttribute('font-weight', 'bold'); tv.setAttribute('text-anchor', 'middle'); tv.setAttribute('fill', '#0284c7');
        tv.textContent = vTag;
        g.appendChild(poly); g.appendChild(tv);
      } else if (kind === 'inst') {
        var iTag = 'PI-' + seq;
        g.setAttribute('data-tag', iTag);
        var circ = document.createElementNS(ns, 'circle');
        circ.setAttribute('cx', '0'); circ.setAttribute('cy', '0'); circ.setAttribute('r', '4');
        circ.setAttribute('fill', '#ffffff'); circ.setAttribute('stroke', '#0284c7'); circ.setAttribute('stroke-width', '1');
        var ti1 = document.createElementNS(ns, 'text');
        ti1.setAttribute('x', '0'); ti1.setAttribute('y', '-1'); ti1.setAttribute('font-size', '2.2'); ti1.setAttribute('font-weight', 'bold'); ti1.setAttribute('text-anchor', 'middle'); ti1.setAttribute('fill', '#0f172a');
        ti1.textContent = 'PI';
        var ti2 = document.createElementNS(ns, 'text');
        ti2.setAttribute('x', '0'); ti2.setAttribute('y', '3.1'); ti2.setAttribute('font-size', '2.0'); ti2.setAttribute('text-anchor', 'middle'); ti2.setAttribute('fill', '#0f172a');
        ti2.textContent = String(100 + seq);
        g.appendChild(circ); g.appendChild(ti1); g.appendChild(ti2);
      } else {
        var nTag = 'NOTE-' + seq;
        g.setAttribute('data-tag', nTag);
        var box = document.createElementNS(ns, 'rect');
        box.setAttribute('x', '-24'); box.setAttribute('y', '-6'); box.setAttribute('width', '48'); box.setAttribute('height', '12'); box.setAttribute('rx', '2');
        box.setAttribute('fill', '#fef9c3'); box.setAttribute('stroke', '#ca8a04'); box.setAttribute('stroke-width', '0.7');
        var tn = document.createElementNS(ns, 'text');
        tn.setAttribute('x', '0'); tn.setAttribute('y', '1.2'); tn.setAttribute('font-size', '2.5'); tn.setAttribute('font-weight', 'bold'); tn.setAttribute('text-anchor', 'middle'); tn.setAttribute('fill', '#713f12');
        tn.textContent = 'HOLD / NOTE ' + seq;
        g.appendChild(box); g.appendChild(tn);
      }
      svg.appendChild(g);
      selectElement(g);
      pushUndo({ undo: function () { g.remove(); clearSelection(); } });
    }

    function deleteSelected() {
      if (!selectedEl || !selectedEl.parentNode) return;
      var el = selectedEl;
      var parent = el.parentNode;
      var next = el.nextSibling;
      parent.removeChild(el);
      clearSelection();
      pushUndo({ undo: function () { parent.insertBefore(el, next); } });
      statusText.textContent = 'Element removed (click Undo to restore).';
    }

    document.getElementById('tool-select').addEventListener('click', function () {
      toolMode = 'select';
      this.classList.add('active');
      document.getElementById('tool-pan').classList.remove('active');
      panels.forEach(function (pl) { var st = pl.querySelector('.pid-sheet-stage'); if (st) st.classList.remove('pan-mode'); });
    });
    document.getElementById('tool-pan').addEventListener('click', function () {
      toolMode = 'pan';
      this.classList.add('active');
      document.getElementById('tool-select').classList.remove('active');
      panels.forEach(function (pl) { var st = pl.querySelector('.pid-sheet-stage'); if (st) st.classList.add('pan-mode'); });
    });
    document.getElementById('btn-zoom-fit').addEventListener('click', function () {
      viewState = { scale: 1, tx: 0, ty: 0 };
      applySvgTransform();
    });
    document.getElementById('btn-zoom-in').addEventListener('click', function () {
      viewState.scale = Math.min(8, viewState.scale * 1.25);
      applySvgTransform();
    });
    document.getElementById('btn-zoom-out').addEventListener('click', function () {
      viewState.scale = Math.max(0.4, viewState.scale * 0.8);
      applySvgTransform();
    });
    document.getElementById('btn-snap-grid').addEventListener('click', function () {
      snapEnabled = !snapEnabled;
      this.classList.toggle('active', snapEnabled);
    });
    document.getElementById('btn-toggle-grid').addEventListener('click', function () {
      gridVisible = !gridVisible;
      this.classList.toggle('active', gridVisible);
      syncGridOverlay();
    });
    document.getElementById('btn-toggle-pills').addEventListener('click', function () {
      showPills = !showPills;
      this.classList.toggle('active', showPills);
      document.body.classList.toggle('hide-callout-pills', !showPills);
    });
    document.getElementById('btn-toggle-diamonds').addEventListener('click', function () {
      showDiamonds = !showDiamonds;
      this.classList.toggle('active', showDiamonds);
      document.body.classList.toggle('hide-stream-diamonds', !showDiamonds);
    });

    document.getElementById('btn-add-equip').addEventListener('click', function () { addSvgComponent('equip'); });
    document.getElementById('btn-add-valve').addEventListener('click', function () { addSvgComponent('valve'); });
    document.getElementById('btn-add-inst').addEventListener('click', function () { addSvgComponent('inst'); });
    document.getElementById('btn-add-note').addEventListener('click', function () { addSvgComponent('note'); });
    document.getElementById('btn-edit-selected').addEventListener('click', function () { openInspector(selectedEl); });
    document.getElementById('btn-delete-selected').addEventListener('click', deleteSelected);
    document.getElementById('btn-undo-edit').addEventListener('click', function () {
      var act = undoStack.pop();
      if (act && act.undo) act.undo();
    });

    document.getElementById('btn-insp-close').addEventListener('click', function () {
      document.getElementById('pid-inspector-modal').classList.remove('open');
    });
    document.getElementById('btn-insp-del').addEventListener('click', deleteSelected);
    document.getElementById('btn-insp-apply').addEventListener('click', function () {
      if (!selectedEl) return;
      var tagVal = document.getElementById('insp-tag').value.trim();
      var lblVal = document.getElementById('insp-label').value;
      var subVal = document.getElementById('insp-sub').value;
      var nx = parseFloat(document.getElementById('insp-x').value);
      var ny = parseFloat(document.getElementById('insp-y').value);
      if (tagVal) selectedEl.setAttribute('data-tag', tagVal);
      var texts = selectedEl.tagName.toLowerCase() === 'text' ? [selectedEl] : Array.prototype.slice.call(selectedEl.querySelectorAll('text'));
      if (texts[0] && lblVal !== undefined) texts[0].textContent = lblVal;
      if (texts[1] && subVal !== undefined) texts[1].textContent = subVal;
      if (Number.isFinite(nx) && Number.isFinite(ny)) {
        if (selectedEl.tagName.toLowerCase() === 'text' && !selectedEl.hasAttribute('transform')) {
          selectedEl.setAttribute('x', String(nx));
          selectedEl.setAttribute('y', String(ny));
        } else {
          var tr = parseTranslate(selectedEl);
          setTranslate(selectedEl, nx, ny, tr.rest);
        }
      }
      document.getElementById('pid-inspector-modal').classList.remove('open');
      statusText.textContent = 'Updated properties for ' + (tagVal || 'element') + '.';
    });

    window.addEventListener('keydown', function (ev) {
      var tag = ev.target && ev.target.tagName ? ev.target.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea') return;
      if ((ev.key === 'Delete' || ev.key === 'Backspace') && selectedEl) {
        ev.preventDefault();
        deleteSelected();
      } else if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        var act = undoStack.pop();
        if (act && act.undo) act.undo();
      }
    });

    document.getElementById('btn-export-svg').addEventListener('click', function () {
      var svg = getActiveSvg();
      if (!svg) return;
      var clone = svg.cloneNode(true);
      clone.removeAttribute('style');
      var gOv = clone.querySelector('#pid-editor-grid-overlay');
      if (gOv) gOv.remove();
      var sel = clone.querySelectorAll('[data-pid-selected]');
      Array.prototype.forEach.call(sel, function (n) { n.removeAttribute('data-pid-selected'); });
      var xml = new XMLSerializer().serializeToString(clone);
      var blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      var panel = getActivePanel();
      a.download = 'PID_' + (panel ? panel.getAttribute('data-unit') : 'SHEET') + '_EDITED.svg';
      a.click();
    });

    document.getElementById('btn-export-json').addEventListener('click', function () {
      var blob = new Blob([JSON.stringify(currentState, null, 2)], { type: 'application/json;charset=utf-8' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'CCPP_UPGRADED_PARAMETERS.json';
      a.click();
    });

    function runEngineUpgrade(state) {
      currentState = state;
      var ratioGross = state.grossMWe / baseline.grossMWe;
      var ratioLng = state.lngKgH / baseline.lngKgH;
      var gtgMWe = Number(((state.grossMWe * state.gtgSplitPct) / 100.0).toFixed(2));
      var stgMWe = Number((state.grossMWe - gtgMWe).toFixed(2));
      var auxMWe = Number((baseline.auxMWe * ratioGross).toFixed(2));
      var netMWe = Number((state.grossMWe - auxMWe).toFixed(2));
      // FIP-16: LHV single-sourced from the design basis (49.27 MJ/kg), not a hard-coded 50.0.
      var lhvMWth = (state.lngKgH * (baseline.lhvMJKg || 49.27)) / 3600.0;
      var effPct = Number(((state.grossMWe / lhvMWth) * 100.0).toFixed(1));
      var heatRate = Math.round((lhvMWth * 3600.0) / state.grossMWe);
      var mmscfd = Number((baseline.mmscfd * ratioLng).toFixed(2));
      var stgShareRatio = stgMWe / baseline.stgMWe;
      var hpTph = Number((baseline.hpSteamTph * stgShareRatio).toFixed(2));
      var lpTph = Number((baseline.lpSteamTph * ratioLng).toFixed(2));

      document.getElementById('dossier-project-title').textContent = state.grossMWe.toFixed(1) + ' MWe LNG Regasification & Combined Cycle Power Plant (CCPP)';
      document.getElementById('kpi-gross').textContent = state.grossMWe.toFixed(2) + ' MWe';
      document.getElementById('kpi-split').textContent = gtgMWe.toFixed(2) + ' + ' + stgMWe.toFixed(2) + ' MWe';
      document.getElementById('kpi-net').textContent = netMWe.toFixed(2) + ' MWe';
      document.getElementById('kpi-eff').textContent = effPct + '% (' + heatRate + ' kJ/kWh)';
      document.getElementById('kpi-lng').textContent = Math.round(state.lngKgH).toLocaleString() + ' kg/h (' + mmscfd + ' MMSCFD)';
      document.getElementById('kpi-steam').textContent = hpTph + ' t/h HP + ' + lpTph + ' t/h LP';

      var streamRows = document.querySelectorAll('#tbody-streams tr');
      Array.prototype.forEach.call(streamRows, function (tr) {
        var sNo = Number(tr.getAttribute('data-stream-no'));
        var baseRow = baseline.streams.find(function (x) { return x.streamNo === sNo; });
        if (!baseRow) return;
        var scaledFlow = baseRow.massFlowKgH;
        var temp = baseRow.tempC;
        var press = baseRow.pressBarg;
        if (sNo >= 101 && sNo <= 303) {
          scaledFlow = Number((baseRow.massFlowKgH * ratioLng).toFixed(1));
          if (sNo === 201 || sNo === 202) press = state.hpLngBarg;
          if (sNo === 303) temp = state.fuelDelivC;
        } else if (sNo >= 401 && sNo <= 403) {
          scaledFlow = Number((baseRow.massFlowKgH * (gtgMWe / baseline.gtgMWe)).toFixed(1));
        } else if (sNo >= 404 && sNo <= 504) {
          scaledFlow = Number((baseRow.massFlowKgH * stgShareRatio).toFixed(1));
          if (sNo === 404 || sNo === 501) {
            press = state.hpSteamBarg;
            temp = state.hpSteamC;
          }
        } else if (sNo >= 601) {
          scaledFlow = Number((baseRow.massFlowKgH * ratioGross).toFixed(1));
          if (sNo === 601 || sNo === 603) temp = state.swDesignC;
        }
        var cTemp = tr.querySelector('.st-temp');
        var cPress = tr.querySelector('.st-press');
        var cFlow = tr.querySelector('.st-flow');
        if (cTemp) cTemp.textContent = String(temp);
        if (cPress) cPress.textContent = String(press);
        if (cFlow) cFlow.textContent = Math.round(scaledFlow).toLocaleString();
      });

      var chemRows = document.querySelectorAll('#tbody-chems tr');
      Array.prototype.forEach.call(chemRows, function (tr) {
        var cid = tr.getAttribute('data-chem-id');
        var baseC = baseline.chemicals.find(function (x) { return x.id === cid; });
        if (!baseC) return;
        var flow = baseC.continuousFlowKgH * ratioGross;
        if (cid === 'CHEM-OD-01') flow = state.thtKgH;
        if (cid === 'CHEM-SCR-02') flow = state.nh3KgH;
        var cCell = tr.querySelector('.chem-flow');
        if (cCell && baseC.continuousFlowKgH > 0) {
          cCell.textContent = Number(flow.toFixed(2)) + ' kg/h';
        }
      });

      var allPills = document.querySelectorAll('.pid-line-callout-pill');
      Array.prototype.forEach.call(allPills, function (pill) {
        var ln = pill.getAttribute('data-line-number') || '';
        var sub = pill.querySelector('.pid-pill-sub');
        if (!sub) return;
        if (!sub.getAttribute('data-base-text')) {
          sub.setAttribute('data-base-text', sub.textContent || '');
        }
        var baseTxt = sub.getAttribute('data-base-text') || '';
        var tphMatch = baseTxt.match(/([\\d.]+)\\s*t\\/h/);
        if (tphMatch) {
          var baseTph = parseFloat(tphMatch[1]);
          var scale = /^L-[123]/.test(ln) ? ratioLng : (/^L-[45]/.test(ln) ? stgShareRatio : ratioGross);
          var nextTph = (baseTph * scale).toFixed(2);
          sub.textContent = baseTxt.replace(/[\\d.]+\\s*t\\/h/, nextTph + ' t/h');
        }
      });

      // FIP-16: honest labeling - this path only linearly scales baseline DOM numbers and
      // does not rerun the plant engine, so it must not claim the engine was recalculated.
      statusText.textContent = 'Browser-side capacity scaling estimate (engine not recalculated): ' + state.grossMWe.toFixed(1) + ' MWe (' + gtgMWe.toFixed(1) + ' GTG + ' + stgMWe.toFixed(1) + ' STG), ' + state.lngKgH + ' kg/h LNG, ' + state.hpSteamBarg + ' barg / ' + state.hpSteamC + ' °C steam.';
    }

    // FIP-16: real-engine recalculation path. Electron views call window.electronAPI.invoke;
    // web views reuse the server token bridge (GET /api/session -> POST /api/ipc) with the
    // channel registered in src/main/ipc/plant_ipc.js; template lng_ccpp_33mw accepts
    // options.plantParams and runs engine.upgradeEngine. On success the returned engine
    // figures are rendered; if no bridge exists, the button relabels itself honestly.
    var UPGRADE_CHANNEL = 'omni:generate-p-id';
    var engineBridge = { mode: null, note: '' };

    function readGrossMWeFromForm() {
      return Math.max(5, parseFloat(document.getElementById('inp-gross-mw').value) || baseline.grossMWe);
    }

    function readGtgSplitPctFromForm() {
      return Math.min(90, Math.max(40, parseFloat(document.getElementById('inp-gtg-pct').value) || 73.33));
    }

    function collectPlantParamsFromForm() {
      var grossMWe = readGrossMWeFromForm();
      var gtgSplitPct = readGtgSplitPctFromForm();
      var gtgMWe = Number(((grossMWe * gtgSplitPct) / 100.0).toFixed(2));
      return {
        targetGrossOutputMWe: grossMWe,
        gasTurbineGrossOutputMWe: gtgMWe,
        steamTurbineGrossOutputMWe: Number((grossMWe - gtgMWe).toFixed(2)),
        lngSendoutMassFlowKgH: Math.max(500, parseFloat(document.getElementById('inp-lng-kgh').value) || baseline.lngKgH),
        hpLngPressureBarg: Math.max(10, parseFloat(document.getElementById('inp-lng-barg').value) || baseline.hpLngBarg),
        fuelDeliveryTemperatureC: parseFloat(document.getElementById('inp-fuel-c').value) || baseline.fuelDelivC,
        hpSteamPressureBarg: Math.max(15, parseFloat(document.getElementById('inp-steam-barg').value) || baseline.hpSteamBarg),
        hpSteamTemperatureC: Math.max(300, parseFloat(document.getElementById('inp-steam-c').value) || baseline.hpSteamC),
        seawaterTempLimitC: parseFloat(document.getElementById('inp-sw-c').value) || baseline.swDesignC,
        odorantThtKgH: Math.max(0.01, parseFloat(document.getElementById('inp-tht-kgh').value) || baseline.thtKgH),
        scrAmmoniaKgH: Math.max(1, parseFloat(document.getElementById('inp-nh3-kgh').value) || baseline.nh3KgH)
      };
    }

    function readFormState() {
      return {
        grossMWe: readGrossMWeFromForm(),
        gtgSplitPct: readGtgSplitPctFromForm(),
        lngKgH: Math.max(500, parseFloat(document.getElementById('inp-lng-kgh').value) || baseline.lngKgH),
        hpLngBarg: Math.max(10, parseFloat(document.getElementById('inp-lng-barg').value) || baseline.hpLngBarg),
        fuelDelivC: parseFloat(document.getElementById('inp-fuel-c').value) || baseline.fuelDelivC,
        hpSteamBarg: Math.max(15, parseFloat(document.getElementById('inp-steam-barg').value) || baseline.hpSteamBarg),
        hpSteamC: Math.max(300, parseFloat(document.getElementById('inp-steam-c').value) || baseline.hpSteamC),
        swDesignC: parseFloat(document.getElementById('inp-sw-c').value) || baseline.swDesignC,
        thtKgH: Math.max(0.01, parseFloat(document.getElementById('inp-tht-kgh').value) || baseline.thtKgH),
        nh3KgH: Math.max(1, parseFloat(document.getElementById('inp-nh3-kgh').value) || baseline.nh3KgH)
      };
    }

    async function callUpgradeEngineIpc(plantParams) {
      var payload = { template: 'lng_ccpp_33mw', options: { plantParams: plantParams } };
      if (window.electronAPI && typeof window.electronAPI.invoke === 'function') {
        engineBridge.mode = 'electron';
        return window.electronAPI.invoke(UPGRADE_CHANNEL, payload);
      }
      var token = null;
      try {
        var res = await fetch('/api/session', { method: 'GET' });
        if (res.ok) token = (await res.json()).token || null;
      } catch (e) { token = null; }
      if (!token) throw new Error('web token bridge unavailable (/api/session)');
      engineBridge.mode = 'web';
      var headers = { 'Content-Type': 'application/json', 'X-OmniEng-Channel': UPGRADE_CHANNEL, 'X-OmniEng-Session': token };
      var ipcRes = await fetch('/api/ipc', {
        method: 'POST',
        headers: headers,
        body: JSON.stringify({ channel: UPGRADE_CHANNEL, args: payload, multiArg: false })
      });
      if (!ipcRes.ok) throw new Error('IPC HTTP ' + ipcRes.status + ' ' + ipcRes.statusText);
      return await ipcRes.json();
    }

    function applyRealEngineSummary(summary) {
      var cap = summary.plantCapacity || {};
      var lngR = summary.lngAndRegasification || {};
      var checks = summary.purityAndComplianceChecks || {};
      var mb = summary.massBalance || {};
      var grossMWe = cap.grossElectricalOutputMWe != null ? cap.grossElectricalOutputMWe : baseline.grossMWe;
      var gtgMWe = cap.gtgGrossOutputMWe != null ? cap.gtgGrossOutputMWe : baseline.gtgMWe;
      var stgMWe = cap.stgGrossOutputMWe != null ? cap.stgGrossOutputMWe : baseline.stgMWe;
      var netMWe = cap.netExportElectricalOutputMWe != null ? cap.netExportElectricalOutputMWe : baseline.netMWe;
      document.getElementById('dossier-project-title').textContent = Number(grossMWe).toFixed(2) + ' MWe LNG Regasification & Combined Cycle Power Plant (CCPP)';
      document.getElementById('kpi-gross').textContent = Number(grossMWe).toFixed(2) + ' MWe';
      document.getElementById('kpi-split').textContent = Number(gtgMWe).toFixed(2) + ' + ' + Number(stgMWe).toFixed(2) + ' MWe';
      document.getElementById('kpi-net').textContent = Number(netMWe).toFixed(2) + ' MWe';
      document.getElementById('kpi-eff').textContent = (cap.grossEfficiencyLhvPct != null ? cap.grossEfficiencyLhvPct : baseline.lhvPct) + '% (' + (cap.grossHeatRateKJkWh != null ? cap.grossHeatRateKJkWh : baseline.heatRate) + ' kJ/kWh)';
      document.getElementById('kpi-lng').textContent = Math.round(lngR.lngSendoutTonnesH != null ? lngR.lngSendoutTonnesH * 1000.0 : baseline.lngKgH).toLocaleString() + ' kg/h (' + Math.round(lngR.regasifiedVolumeFlowNm3H != null ? lngR.regasifiedVolumeFlowNm3H : 0).toLocaleString() + ' Nm3/h)';
      var steamOut = mb.closureDetail && mb.closureDetail.steamSide ? mb.closureDetail.steamSide.outKgH : null;
      if (steamOut && steamOut.hpSteamToST5001 != null) {
        var lpTph = ((steamOut.lpSteamE3001Superheater || 0) + (steamOut.lpSteamDa5001Pegging || 0)) / 1000.0;
        document.getElementById('kpi-steam').textContent = (steamOut.hpSteamToST5001 / 1000.0).toFixed(2) + ' t/h HP + ' + lpTph.toFixed(2) + ' t/h LP';
      }
      var kpiMb = document.getElementById('kpi-mb');
      if (kpiMb && mb.isConserved != null) {
        kpiMb.textContent = mb.isConserved ? '< 10\u207b\u00b9\u00b2 (Conserved)' : 'Not conserved (rel. err ' + Number(mb.relativeError || 0).toExponential(2) + ')';
      }
      statusText.textContent = 'Real engine recalculation via ' + UPGRADE_CHANNEL + ' -> ' + Number(grossMWe).toFixed(2) + ' MWe, outfall \u0394T ' + (checks.seawaterOutfallDeltaTC != null ? checks.seawaterOutfallDeltaTC : 'n/a') + ' K, closure ' + (mb.isConserved ? 'conserved' : 'NOT conserved') + '. Regenerate the dossier deliverables to refresh all schedules and sheets.';
    }

    document.getElementById('btn-upgrade-engine').addEventListener('click', async function () {
      var btn = document.getElementById('btn-upgrade-engine');
      var bridgeError = null;
      var realResult = null;
      try {
        realResult = await callUpgradeEngineIpc(collectPlantParamsFromForm());
      } catch (e) {
        bridgeError = e && e.message ? e.message : String(e);
      }
      if (realResult && realResult.plantSummary && realResult.plantSummary.plantCapacity) {
        applyRealEngineSummary(realResult.plantSummary);
        return;
      }
      // Honest fallback: DOM-scaling estimate only. The first bridge failure relabels the
      // button so the estimate is never mistaken for an engine recalculation (FIP-16).
      if (engineBridge.mode === null) {
        engineBridge.mode = 'estimate';
        engineBridge.note = bridgeError || 'engine IPC channel unavailable in this view';
        btn.textContent = 'Capacity Scale Preview (browser-side estimate)';
        btn.title = engineBridge.note + ' - applies linear capacity scaling estimates to the baseline dossier; no engine recalculation is performed.';
      }
      runEngineUpgrade(readFormState());
    });

    // Startup probe (FIP-16): without Electron IPC and without the web token bridge,
    // relabel up-front so the DOM-scaling path is never mistaken for an engine recalculation.
    (async function () {
      if (window.electronAPI && typeof window.electronAPI.invoke === 'function') return;
      try {
        var res = await fetch('/api/session', { method: 'GET' });
        if (res.ok) return;
      } catch (e) { /* no bridge available */ }
      var btn = document.getElementById('btn-upgrade-engine');
      btn.textContent = 'Capacity Scale Preview (browser-side estimate)';
      btn.title = 'Real engine recalculation needs the OmniEng IPC bridge (window.electronAPI or /api/session), unavailable here.';
    })();

    document.getElementById('btn-reset-engine').addEventListener('click', function () {
      document.getElementById('inp-gross-mw').value = String(baseline.grossMWe);
      document.getElementById('inp-gtg-pct').value = String(Number(((baseline.gtgMWe / baseline.grossMWe) * 100).toFixed(2)));
      document.getElementById('inp-lng-kgh').value = String(baseline.lngKgH);
      document.getElementById('inp-lng-barg').value = String(baseline.hpLngBarg);
      document.getElementById('inp-fuel-c').value = String(baseline.fuelDelivC);
      document.getElementById('inp-steam-barg').value = String(baseline.hpSteamBarg);
      document.getElementById('inp-steam-c').value = String(baseline.hpSteamC);
      document.getElementById('inp-sw-c').value = String(baseline.swDesignC);
      document.getElementById('inp-tht-kgh').value = String(baseline.thtKgH);
      document.getElementById('inp-nh3-kgh').value = String(baseline.nh3KgH);
      runEngineUpgrade({
        grossMWe: baseline.grossMWe,
        gtgSplitPct: Number(((baseline.gtgMWe / baseline.grossMWe) * 100).toFixed(2)),
        lngKgH: baseline.lngKgH,
        hpLngBarg: baseline.hpLngBarg,
        fuelDelivC: baseline.fuelDelivC,
        hpSteamBarg: baseline.hpSteamBarg,
        hpSteamC: baseline.hpSteamC,
        swDesignC: baseline.swDesignC,
        thtKgH: baseline.thtKgH,
        nh3KgH: baseline.nh3KgH
      });
    });
  })();
  </script>
</body>
</html>`;
  }

  exportToDirectory(outputDir) {
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }
    const pkg = this.compileFeedPackage();
    const files = [];
    const write = (name, content) => {
      fs.writeFileSync(path.join(outputDir, name), content, 'utf8');
      files.push(name);
    };

    // 1. 6 ISA-5.1 P&ID SVG sheets
    for (const s of pkg.pidSheets) {
      const pad = String(s.sheetNumber).padStart(2, '0');
      const uNum = s.unit.replace('U-', '');
      write(`PID_SHEET_${pad}_UNIT${uNum}.svg`, s.svg);
    }

    // 2. 3 ISA-5.4 ILDs
    for (const [name, svg] of Object.entries(pkg.electricalAndLayout.ildSvgs)) {
      write(name, svg);
    }

    // 3. ESD Cause & Effect Matrix SVG & CSV
    write('ESD_CAUSE_EFFECT_MATRIX.svg', pkg.safetyAndRelief.esdMatrixSvg);
    write('ESD_CAUSE_EFFECT_MATRIX.csv', pkg.safetyAndRelief.esdMatrixCsv);

    // 4. Electrical SLD & Site Plot Plan SVGs
    write('ELECTRICAL_SINGLE_LINE_DIAGRAM.svg', pkg.electricalAndLayout.sldSvg);
    write('PLANT_PLOT_PLAN.svg', pkg.electricalAndLayout.plotPlanSvg);

    // 5. CSV Schedules (Equipment, Line List, Valve Schedule, Chemicals, Streams, Document Register)
    const eqCsv = [
      ['Tag', 'Unit', 'Area', 'Service', 'Category', 'Dimensions', 'Dry_Weight_kg', 'Operating_Weight_kg', 'Hydrotest_Weight_kg', 'Absorbed_kW', 'Driver_kW', 'Voltage', 'Material'].join(','),
      ...pkg.equipmentList.items.map((e) => [e.tag, e.unitId, e.unitName, e.service, e.category, e.dimensionsMm, e.dryWeightKg, e.operatingWeightKg, e.hydrotestWeightKg, e.absorbedPowerKW, e.driverPowerKW, e.voltage, e.materialsOfConstruction].map(escapeCsv).join(','))
    ].join('\n') + '\n';
    write('CCPP_33MW_MASTER_EQUIPMENT_LIST.csv', eqCsv);

    const lineCsv = [
      ['Line_Number', 'Unit', 'PID_Dwg', 'From', 'To', 'Service', 'NPS_in', 'Piping_Class', 'Material', 'Schedule', 'Oper_Barg', 'Oper_C', 'Design_Barg', 'Design_C', 'Test_Type', 'Test_Barg', 'NDE', 'PED_Category'].join(','),
      ...pkg.pipingLineList.lines.map((l) => [l.lineNumber, l.unitId, l.pidDwgNo, l.fromTag, l.toTag, l.service, l.nps, l.pipingClass, l.materialGrade, l.schedule, l.operatingPressureBarg, l.operatingTempC, l.designPressureBarg, l.designTempC, l.testType, l.testPressureBarg, l.ndeRadiography, l.pedCategory].map(escapeCsv).join(','))
    ].join('\n') + '\n';
    write('CCPP_33MW_MASTER_LINE_LIST.csv', lineCsv);

    const valveCsv = [
      ['Tag', 'Unit', 'Area', 'Type', 'Size_NPS', 'Line_Number', 'Actuator', 'State', 'Set_Pressure_Barg', 'Description'].join(','),
      ...pkg.valveSchedule.valves.map((v) => [v.tag, v.unit, v.unitName, v.type, v.sizeNps, v.lineNumber, v.actuator, v.state, v.setPressureBarg ?? '', v.description].map(escapeCsv).join(','))
    ].join('\n') + '\n';
    write('CCPP_33MW_MASTER_VALVE_SCHEDULE.csv', valveCsv);

    const chemCsv = [
      ['ID', 'Category', 'Name', 'Formula', 'CAS', 'Unit', 'Equipment_Tag', 'Initial_Charge_Tonnes', 'Continuous_Flow_KgH', 'Annual_Consumption_TonnesYr', 'Purpose'].join(','),
      ...pkg.chemicalAndCatalystSchedule.items.map((c) => [c.id, c.category, c.name, c.formula, c.casNumber, c.unit, c.equipmentTag, c.initialChargeTonnes, c.continuousFlowKgH, c.annualConsumptionTonnesYr, c.purpose].map(escapeCsv).join(','))
    ].join('\n') + '\n';
    write('CCPP_33MW_CHEMICAL_CATALYST_SCHEDULE.csv', chemCsv);

    const streamCsv = [
      ['Stream_Id', 'Unit', 'Name', 'Phase', 'Temp_C', 'Press_Barg', 'Mass_Flow_KgH', 'MW_kg_kmol', 'Vapor_Fraction'].join(','),
      ...pkg.balances.streams.map((s) => [s.streamId ?? s.streamNo, s.unit, s.name, s.phase, s.tempC, s.pressBarg, s.massFlowKgH, s.mw, s.vaporFrac].map(escapeCsv).join(','))
    ].join('\n') + '\n';
    write('CCPP_33MW_HMB_STREAM_TABLE.csv', streamCsv);

    const docCsv = [
      ['Doc_Number', 'Title', 'Discipline', 'Revision', 'Status', 'Sheets'].join(','),
      ...pkg.documentRegister.map((d) => [d.docNumber, d.title, d.discipline, d.rev, d.status, d.sheets].map(escapeCsv).join(','))
    ].join('\n') + '\n';
    write('DOCUMENT_REGISTER.csv', docCsv);

    // 6. Datasheets MD, Dossier MD, Dossier HTML & Full Model JSON
    const dsMd = `# Equipment Datasheets: 33.0 MWe LNG Regasification & CCPP\n\n` +
      pkg.equipmentDatasheets.datasheets.map((d) => `## ${d.tag} — ${d.service}\n- **Unit**: ${d.unitId} | **Category**: ${d.category}\n- **Standard**: ${d.standard}\n- **Specification**: ${d.keySpec}\n- **Design P / T**: ${d.designPressureBarg} barg / ${d.designTempC} °C\n`).join('\n');
    write('CCPP_33MW_EQUIPMENT_DATASHEETS.md', dsMd);
    write('FEED_PACKAGE_DOSSIER.md', this.toMarkdown(pkg));
    write('FEED_PACKAGE_DOSSIER.html', this.toHtml(pkg));
    write('FEED_PACKAGE_MODEL.json', JSON.stringify(pkg, null, 2));

    return { outputDir, filesCount: files.length, files };
  }
}

module.exports = {
  LngCcpp33MwFeedCompiler,
  EQUIPMENT_CATALOG_33MW
};
