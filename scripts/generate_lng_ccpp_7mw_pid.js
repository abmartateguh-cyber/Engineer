'use strict';

// claims:evidence:ISO-2314,API-612,ASME-B31.3,ASME-B31.1,API-520,API-521,ISA-5.1,ISA-5.4,IEC-61511,IEC-60909,IAPWS-IF97

/**
 * P&ID Package Generator for the 7.0 MWe LNG Regasification & Combined Cycle Power Plant (CCPP).
 *
 * Uses the LngCcpp33MwEngine live upgrade API (targetGrossMW) to re-scale the 33.0 MWe
 * baseline to 7.0 MWe gross output, recalculating the H&MB, equipment duties, piping
 * compliance, PSV sizing, and all 6 ISA-5.1 P&ID sheets, then exports into
 * output/lng_ccpp_7mw_pid/:
 * 1. All 6 ISA-5.1 P&ID SVG sheets (PID_SHEET_01_UNIT100.svg .. PID_SHEET_06_UNIT600.svg)
 *    covering regasification (U-200), fuel conditioning (U-300), CCPP power block
 *    (U-400 GTG/HRSG, U-500 STG), and plant utilities (U-600).
 * 2. Merged master schedules CSVs (equipment, line list, valve schedule, instrument index).
 * 3. PID_PACKAGE_SUMMARY.json with per-sheet stats, validation, and mass-closure results.
 */

const fs = require('fs');
const path = require('path');
const { LngCcpp33MwEngine } = require('../src/core/plant/plant_engineering_master_api');
const { assertWellFormedRawSvg } = require('./generate_complete_lng_feed_outputs');

const TARGET_GROSS_MW = 7.0;
const OUTPUT_DIR = path.resolve(__dirname, '..', 'output', 'lng_ccpp_7mw_pid');

function escapeCsv(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(rows) {
  if (!rows || rows.length === 0) return '';
  const headers = Object.keys(rows[0]);
  return [headers.join(','), ...rows.map((r) => headers.map((h) => escapeCsv(r[h])).join(','))].join('\n') + '\n';
}

function main() {
  const startTime = Date.now();
  console.log('================================================================');
  console.log(`  GENERATING ${TARGET_GROSS_MW.toFixed(1)} MWe LNG REGASIFICATION & CCPP P&ID PACKAGE`);
  console.log('  Target directory:', OUTPUT_DIR);
  console.log('================================================================\n');

  const engine = new LngCcpp33MwEngine();
  const result = engine.recalculateWithOverrides({ targetGrossMW: TARGET_GROSS_MW });

  const gross = engine.designBasis.project.grossElectricalOutputMWe;
  const gtg = engine.designBasis.ccppPowerBlock.gasTurbine.siteGrossOutputMWe;
  const stg = engine.designBasis.ccppPowerBlock.steamTurbine.grossElectricalOutputMWe;
  console.log(`  Gross output: ${gross.toFixed(2)} MWe (GTG ${gtg.toFixed(2)} MWe + STG ${stg.toFixed(2)} MWe)`);
  console.log(`  LNG sendout: ${(engine.designBasis.project.lngSendoutMassFlowKgH / 1000).toFixed(3)} t/h`);
  const closure = result.balances.massBalance;
  console.log(`  Mass closure: ${closure.isConserved ? 'CONSERVED' : 'NOT CONSERVED'} (rel err ${closure.relativeError})`);
  console.log(`  Unknown override keys: ${JSON.stringify(result.overrideDiagnostics.unknownOverrideKeys)}\n`);

  if (!fs.existsSync(OUTPUT_DIR)) {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  }
  const files = [];
  const write = (name, content) => {
    fs.writeFileSync(path.join(OUTPUT_DIR, name), content, 'utf8');
    files.push(name);
  };

  const allEquipment = [];
  const allLines = [];
  const allValves = [];
  const allInstruments = [];
  const sheetSummaries = [];

  for (const s of result.pidSheets) {
    const pad = String(s.sheetNumber).padStart(2, '0');
    const uNum = s.unit.replace('U-', '');
    const fileName = `PID_SHEET_${pad}_UNIT${uNum}.svg`;
    if (!s.svg || s.svg.length === 0) {
      throw new Error(`Sheet ${s.unit} produced no SVG`);
    }
    assertWellFormedRawSvg(s.svg, fileName);
    write(fileName, s.svg);
    console.log(`  ✓ ${fileName} (${fs.statSync(path.join(OUTPUT_DIR, fileName)).size} bytes, ${s.equipmentCount} eq, ${s.lineCount} lines, ${s.valveCount} valves, ${s.instrumentCount} instruments)`);

    const sch = s.schedule || {};
    for (const e of sch.equipment || []) allEquipment.push({ sheet: s.unit, ...e });
    for (const l of sch.lines || []) allLines.push({ sheet: s.unit, ...l });
    for (const v of sch.valves || []) allValves.push({ sheet: s.unit, ...v });
    for (const i of sch.instruments || []) allInstruments.push({ sheet: s.unit, ...i });

    sheetSummaries.push({
      unit: s.unit,
      sheetNumber: s.sheetNumber,
      title: s.title,
      area: s.area,
      file: fileName,
      success: s.success,
      equipmentCount: s.equipmentCount,
      lineCount: s.lineCount,
      valveCount: s.valveCount,
      instrumentCount: s.instrumentCount,
      validation: s.validation,
      routingReport: s.routingReport
    });
  }

  write('MASTER_EQUIPMENT_LIST.csv', toCsv(allEquipment));
  write('MASTER_LINE_LIST.csv', toCsv(allLines));
  write('MASTER_VALVE_SCHEDULE.csv', toCsv(allValves));
  write('INSTRUMENT_INDEX.csv', toCsv(allInstruments));
  console.log('  ✓ MASTER_EQUIPMENT_LIST.csv / MASTER_LINE_LIST.csv / MASTER_VALVE_SCHEDULE.csv / INSTRUMENT_INDEX.csv');

  const summary = {
    package: `${gross.toFixed(1)} MWe LNG Regasification & CCPP P&ID Package`,
    generatedAt: new Date().toISOString(),
    targetGrossMWe: gross,
    gtgGrossMWe: Number(gtg.toFixed(2)),
    stgGrossMWe: Number(stg.toFixed(2)),
    lngSendoutKgH: engine.designBasis.project.lngSendoutMassFlowKgH,
    massClosure: closure,
    appliedOverrides: result.appliedOverrides,
    sheets: sheetSummaries,
    files
  };
  write('PID_PACKAGE_SUMMARY.json', JSON.stringify(summary, null, 2));
  console.log('  ✓ PID_PACKAGE_SUMMARY.json');

  const elapsedMs = Date.now() - startTime;
  console.log('\n================================================================');
  console.log(`  ${gross.toFixed(1)} MWe LNG-CCPP P&ID GENERATION COMPLETED IN ${elapsedMs} ms`);
  console.log(`  Total output artifacts created: ${files.length} files`);
  console.log('================================================================\n');

  return { success: true, outputDir: OUTPUT_DIR, filesCount: files.length, files, elapsedMs, summary };
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error('Fatal error in generate_lng_ccpp_7mw_pid:', err);
    process.exit(1);
  }
}

module.exports = {
  main,
  OUTPUT_DIR,
  TARGET_GROSS_MW
};
