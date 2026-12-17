'use strict';

// claims:evidence:ISO-2314,API-612,ASME-B31.3,ASME-B31.1,API-520,API-521,ISA-5.1,ISA-5.4,IEC-61511,IEC-60909,IAPWS-IF97

/**
 * Master Artifact Generator for the 33.0 MWe LNG Regasification & Combined Cycle Power Plant (CCPP) FEED Package.
 *
 * Generates all multi-discipline engineering artifacts into output/lng_ccpp_33mw_feed/:
 * 1. All 6 ISA-5.1 P&ID SVG sheets (PID_SHEET_01_UNIT100.svg .. PID_SHEET_06_UNIT600.svg)
 * 2. 3 ISA-5.4 Instrument Loop Diagram SVGs (ILD_AI_FT2001.svg, ILD_AO_TCV3001.svg, ILD_SIS_ESDV2001.svg)
 * 3. IEC 61511 Emergency Shutdown Cause & Effect Matrix SVG & CSV (ESD_CAUSE_EFFECT_MATRIX.svg/.csv)
 * 4. 11 kV / 110 kV Electrical Single-Line Diagram SVG (ELECTRICAL_SINGLE_LINE_DIAGRAM.svg)
 * 5. Scaled Plant Plot Plan SVG (PLANT_PLOT_PLAN.svg)
 * 6. Master Schedules & Dossiers (Equipment List CSV, Line List CSV, Valve Schedule CSV, Chemical/Catalyst CSV,
 *    20-Stream H&MB CSV, Document Register CSV, Equipment Datasheets MD, FEED Package Dossier MD & HTML, Full Model JSON).
 */

const fs = require('fs');
const path = require('path');
const { LngCcpp33MwEngine, LngCcpp33MwFeedCompiler } = require('../src/core/plant/plant_engineering_master_api');
const { assertWellFormedRawSvg } = require('./generate_complete_lng_feed_outputs');

const OUTPUT_DIR = path.resolve(__dirname, '..', 'output', 'lng_ccpp_33mw_feed');

function main() {
  const startTime = Date.now();
  console.log('================================================================');
  console.log('  GENERATING 33.0 MWe LNG REGASIFICATION & CCPP FEED PACKAGE');
  console.log('  Target directory:', OUTPUT_DIR);
  console.log('================================================================\n');

  const engine = new LngCcpp33MwEngine();
  const compiler = new LngCcpp33MwFeedCompiler(engine);
  const result = compiler.exportToDirectory(OUTPUT_DIR);

  // Verify every generated SVG is well-formed W3C XML 1.0
  for (const fileName of result.files) {
    const filePath = path.join(OUTPUT_DIR, fileName);
    const stat = fs.statSync(filePath);
    if (fileName.endsWith('.svg')) {
      const rawSvg = fs.readFileSync(filePath, 'utf8');
      assertWellFormedRawSvg(rawSvg, fileName);
    }
    console.log(`  ✓ ${fileName} (${stat.size} bytes)`);
  }

  const elapsedMs = Date.now() - startTime;
  console.log('\n================================================================');
  console.log(`  33.0 MWe LNG-CCPP FEED GENERATION COMPLETED IN ${elapsedMs} ms`);
  console.log(`  Total output artifacts created: ${result.filesCount} files`);
  console.log('================================================================\n');

  return {
    success: true,
    outputDir: OUTPUT_DIR,
    filesCount: result.filesCount,
    files: result.files,
    elapsedMs
  };
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error('Fatal error in generate_lng_ccpp_33mw_feed:', err);
    process.exit(1);
  }
}

module.exports = {
  main,
  OUTPUT_DIR
};
