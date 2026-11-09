'use strict';

/**
 * OmniEng Tier-1 Industrial Qualification Master Suite
 *
 * Runs end-to-end verification across:
 *  - Workstream 2: Project Storage, WAL Autosave & Enterprise PDM
 *  - Workstream 3: CAD B-Rep Topology, Structural Dynamics & CFD GCI
 *  - Workstream 4: EDA STA/BSIM4/DRC/LVS, Non-Sequential Optics & IAPWS-IF97 / Multiphase Plant
 *  - Workstream 5: Controls Implicit DAE / Stateflow / CodeGen & HPC Slurm/PBS / Out-of-Core
 *  - Workstream 6: Authoritative Material Provenance Catalogs & DO-330 / ASME Part 5 Qualification Kits
 */

const { runWS2ProjectPdmTests } = require('./test_ws2_project_pdm');
const { runWS3CadCaeCfdTests } = require('./test_ws3_cad_cae_cfd');
const { runWS4EdaOpticsPlantTests } = require('./test_ws4_eda_optics_plant');
const { runWS5ControlsHpcTests } = require('./test_ws5_controls_hpc');
const { runWS6CatalogsQualificationTests } = require('./test_ws6_catalogs_qualification');

function runAllIndustrialQualificationTests() {
  console.log('╔══════════════════════════════════════════════════════════════════════════════╗');
  console.log('║               OmniEng Tier-1 Industrial Qualification Suite                  ║');
  console.log('║        Verifying R0 -> Tier-1 Production Requirements Across 12 Domains      ║');
  console.log('╚══════════════════════════════════════════════════════════════════════════════╝');

  const startTime = Date.now();
  let totalTests = 0;
  let totalPassed = 0;

  function runSubsuite(name, testFn) {
    console.log(`\n─── Running Suite: ${name} ───`);
    const res = testFn();
    totalTests += res.total;
    totalPassed += res.passed;
    if (res.failed > 0) {
      throw new Error(`Suite ${name} had ${res.failed} failing tests!`);
    }
  }

  // Workstream 2
  runSubsuite('WS2: Project Storage, WAL & Enterprise PDM', runWS2ProjectPdmTests);

  // Workstream 3
  runSubsuite('WS3: CAD B-Rep Topology, Structural Dynamics & CFD GCI', runWS3CadCaeCfdTests);

  // Workstream 4
  runSubsuite('WS4: EDA Signoff, Optics & Plant IF97 / Multiphase', runWS4EdaOpticsPlantTests);

  // Workstream 5
  runSubsuite('WS5: Controls DAE, Stateflow CodeGen & HPC Scale', runWS5ControlsHpcTests);

  // Workstream 6
  runSubsuite('WS6: Material Catalogs & Qualification Kits', runWS6CatalogsQualificationTests);

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
  console.log('╔══════════════════════════════════════════════════════════════════════════════╗');
  console.log(`║ QUALIFICATION COMPLETE: All ${totalPassed}/${totalTests} Industrial Tests PASSED! (${elapsed}s)       ║`);
  console.log('║ Status: Tier-1 industrial qualification suite — experimental;                ║');
  console.log('║ internal gates only; not release-approved                                    ║');
  console.log('╚══════════════════════════════════════════════════════════════════════════════╝\n');

  return { total: totalTests, passed: totalPassed, failed: totalTests - totalPassed };
}

if (require.main === module) {
  runAllIndustrialQualificationTests();
}

module.exports = { runAllIndustrialQualificationTests };
