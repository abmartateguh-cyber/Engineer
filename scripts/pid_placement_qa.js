'use strict';
/**
 * QA — P&ID placement anti-overlap.
 *
 * Loads both plant templates, renders them via PIDEngine.createPID, extracts
 * every equipment label bbox from layout.equip and runs a pairwise
 * non-overlap check. Exits 0 only when every sheet passes.
 */
const { PIDEngine } = require('/Users/yuta/Desktop/Engineering engine/src/core/plant/pid_engine.js');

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

  const equip = result.layout.equip;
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
        console.log(`FAIL ${name}: "${a.tag}" overlaps "${b.tag}"`);
      }
    }
  }
  console.log(`${name}: ${boxes.length} equipment labels checked, ${overlaps} overlaps`);
  if (overlaps > 0) failures += 1;
}

console.log(failures === 0 ? 'ALL PASS' : `${failures} template(s) failed`);
process.exit(failures === 0 ? 0 : 1);
