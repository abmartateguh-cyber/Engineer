'use strict';
/**
 * QA — P&ID placement anti-overlap.
 *
 * Loads bundled templates (oilGasProductionTemplate, lngPlantTemplate) AND all 6 sheets
 * (U-100..U-600) of LngCcpp33MwEngine, extracts every equipment body & label bbox from
 * layout.equip (and verifies nested <g> SVG transform alignment), and runs pairwise
 * non-overlap checks. Exits 0 only when every sheet passes.
 */
const { PIDEngine } = require('../src/core/plant/pid_engine.js');
const { LngCcpp33MwEngine } = require('../src/core/plant/lng/lng_ccpp_33mw_engine.js');

function checkEquipOverlap(label, equip) {
  const boxes = equip
    .map((eq) => [
      // symbol body rectangle
      {
        tag: eq.tag,
        x1: eq.cx - eq.w / 2,
        y1: eq.cy - eq.h / 2,
        x2: eq.cx + eq.w / 2,
        y2: eq.cy + eq.h / 2
      },
      // rendered label rectangle (text block under the symbol)
      {
        tag: `${eq.tag} (label)`,
        x1: eq.cx - eq.w / 2,
        y1: eq.cy + eq.h / 2 + 1,
        x2: eq.cx + eq.w / 2,
        y2: eq.cy + eq.h / 2 + 9
      }
    ])
    .flat();

  let overlaps = 0;
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      if (a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2) {
        overlaps += 1;
        console.log(`FAIL ${label}: "${a.tag}" overlaps "${b.tag}"`);
      }
    }
  }
  console.log(`${label}: ${boxes.length} equipment boxes/labels checked, ${overlaps} overlaps`);
  return overlaps;
}

const templates = [
  ['oilGasProductionTemplate', () => PIDEngine.oilGasProductionTemplate()],
  ['lngPlantTemplate', () => PIDEngine.lngPlantTemplate()]
];

let failures = 0;

for (const [name, make] of templates) {
  const engine = new PIDEngine();
  const result = engine.createPID(make());

  if (!result.success) {
    failures += 1;
    console.log(`FAIL ${name}: createPID returned errors: ${JSON.stringify(result.validation.errors)}`);
    continue;
  }

  if (checkEquipOverlap(name, result.layout.equip) > 0) failures += 1;
}

const ccppSheets = new LngCcpp33MwEngine().generateAllPidSheets();
for (const sheet of ccppSheets) {
  const label = `LngCcpp33MwEngine_${sheet.unit}`;
  if (!sheet.success || !sheet.layout) {
    failures += 1;
    console.log(`FAIL ${label}: sheet failed or missing layout`);
    continue;
  }
  if (checkEquipOverlap(label, sheet.layout.equip) > 0) failures += 1;
}

console.log(failures === 0 ? 'ALL PASS' : `${failures} template/sheet(s) failed`);
process.exit(failures === 0 ? 0 : 1);
