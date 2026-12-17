/**
 * Experimental validation-readiness diagnostics used by the test suite.
 * These checks are not released validation evidence.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const { runNafemsLE1 } = require('./nafems/test_nafems_le1');
const { runNafemsLE10 } = require('./nafems/test_nafems_le10');
const { runNafemsLE11 } = require('./nafems/test_nafems_le11');
const { runNafemsFV32 } = require('./nafems/test_nafems_fv32');
const { runNafemsT1 } = require('./nafems/test_nafems_t1');
const { runHertzContact3D } = require('./references/hertz_contact_reference');
const { runNistSparseRobustness } = require('./nist_matrix/test_nist_sparse_robustness');
const { runHanoverBeamDynamicResponse } = require('./references/hanover_beam_dynamic_reference');
const { runNasaTmrFlatPlate } = require('./nasa_tmr/test_nasa_tmr_flat_plate');
const { runManufacturedSparseSPD } = require('../../src/core/vv/manufactured_sparse_spd');
const { runEulerBeamMooseReference } = require('../../src/core/vv/euler_beam_moose_reference');
const { runPoissonManufacturedSolution } = require('../../src/core/vv/poisson_manufactured_solution');
const { runTimoshenkoBeamMooseReference } = require('../../src/core/vv/timoshenko_beam_moose_reference');
const { getUnavailableValidationCase } = require('../../src/core/vv/validation_readiness');
const { runIso10110OpticsTolerance } = require('./optics/test_iso10110_tolerance');
const { runHertzAnalyticalReference } = require('../../src/core/vv/hertz_analytical');
const { runElasticityPatch } = require('./analytic/test_elasticity_patch');
const { runLameCylinder } = require('./analytic/test_lame_cylinder');
const { runEulerBeamSSFrequencies } = require('./analytic/test_euler_beam_ss_frequencies');
const { runThermalStressBlock } = require('./analytic/test_thermal_stress_block');
const { runMmsElasticityHex20 } = require('./analytic/test_mms_elasticity_hex20');
const { runOdeSpringMassDamper } = require('./analytic/test_ode_spring_mass_damper');
const { runShellSSSquarePlateDeflection } = require('./analytic/test_shell_ss_square_plate');

function summarizeValidationResults(results) {
  if (!Array.isArray(results)) throw new TypeError('Validation results must be an array.');

  const summary = { total: results.length, passed: 0, unavailable: 0, failed: 0 };
  for (const result of results) {
    if (result?.status === 'unavailable') {
      summary.unavailable += 1;
    } else if (result?.status === 'invalid' || result?.status === 'failed' || result?.passed !== true) {
      summary.failed += 1;
    } else {
      summary.passed += 1;
    }
  }
  return summary;
}

function getValidationOutcome(result) {
  if (result?.status === 'unavailable') return 'UNAVAILABLE';
  if (result?.status === 'invalid' || result?.status === 'failed' || result?.passed !== true) return 'FAIL';
  return 'PASS';
}

function runVVVerificationBenchmarks(options = {}) {
  console.log('\n====================================================');
  console.log('   OmniEng Experimental Validation Readiness        ');
  console.log('   Results are not released validation evidence     ');
  console.log('====================================================\n');

  const includeHeavy =
    options.includeHeavy !== undefined ? Boolean(options.includeHeavy) : process.env.OMNI_FAST_VV !== '1';
  const runners = [
    { fn: runNafemsLE1, heavy: false },
    { fn: runNafemsLE10, heavy: true },
    { fn: runNafemsFV32, heavy: false },
    { fn: runNafemsT1, heavy: false },
    { fn: runNasaTmrFlatPlate, heavy: true },
    { fn: runManufacturedSparseSPD, heavy: false },
    { fn: runPoissonManufacturedSolution, heavy: false },
    { fn: runTimoshenkoBeamMooseReference, heavy: false },
    { fn: runEulerBeamMooseReference, heavy: false },
    { fn: runHertzAnalyticalReference, heavy: false },
    { fn: runHertzContact3D, heavy: false },
    { fn: runNistSparseRobustness, heavy: false },
    { fn: runHanoverBeamDynamicResponse, heavy: false },
    { fn: runNafemsLE11, heavy: false },
    { fn: runIso10110OpticsTolerance, heavy: false },
    { fn: runElasticityPatch, heavy: false },
    { fn: runLameCylinder, heavy: false },
    { fn: runEulerBeamSSFrequencies, heavy: false },
    { fn: runThermalStressBlock, heavy: false },
    { fn: runMmsElasticityHex20, heavy: false },
    { fn: runOdeSpringMassDamper, heavy: false },
    { fn: runShellSSSquarePlateDeflection, heavy: false }
  ];

  const results = [];
  for (const entry of runners) {
    if (entry.heavy && !includeHeavy) continue;
    const startMs = Date.now();
    const result = entry.fn();
    const elapsedMs = Date.now() - startMs;
    results.push(result);
    const state = getValidationOutcome(result);
    const reason = result.reason ? ` — ${result.reason}` : '';
    console.log(`  ${state} ${result.id}: ${result.name} (${elapsedMs} ms)${reason}`);
  }
  if (!includeHeavy) {
    console.log(
      '  INFO: Heavy multi-minute V&V checks (NAFEMS_LE10, NASA_TMR_FLAT_PLATE) deferred to `npm run test:vv` / `OMNI_FULL_VV=1`.'
    );
  }

  const summary = summarizeValidationResults(results);
  console.log(
    `\n  Summary: ${summary.passed} passed, ${summary.unavailable} unavailable, ${summary.failed} failed (${summary.total} listed)\n`
  );

  if (options.outputDir !== undefined) {
    generateVerificationReport(results, summary, options.outputDir);
  }

  return { ...summary, results, validationLevel: 'experimental' };
}

function generateVerificationReport(results, stats, outputDir) {
  if (typeof outputDir !== 'string' || outputDir.trim() === '') {
    throw new TypeError('An explicit output directory is required to generate a V&V diagnostic report.');
  }

  const reportDir = path.resolve(outputDir);
  fs.mkdirSync(reportDir, { recursive: true });
  const reportPath = path.join(reportDir, 'vv-diagnostic-report.md');
  const date = new Date().toISOString();
  const environment = `${os.platform()} ${os.arch()} | Node ${process.version} | CPUs: ${os.cpus()?.length || 'unknown'}`;

  const rows = results.map((result) => {
    const tolerance = String(result.tolerancePercent ?? 'not declared');
    const assertion = getValidationOutcome(result);
    const reason = result.reason ? ` (${result.reason})` : '';
    return `| ${result.id} | ${result.name} | ${result.targetValue ?? 'unavailable'} | ${result.calculatedValue ?? 'unavailable'} | ${result.units} | ${result.errorPercent ?? 'unavailable'} | ${tolerance} | ${assertion}${reason} |`;
  });

  const report = `# OmniEng Experimental Benchmark Diagnostic Report

**Status:** EXPERIMENTAL — NOT VALIDATION EVIDENCE<br>
**Generated:** ${date}<br>
**Environment:** ${environment}

## Scope

This report records assertions made by the current diagnostic test code. The benchmark implementations, reference provenance, engine execution, convergence, and tolerances have not been independently qualified. Passing assertions do not establish solver accuracy, standards compliance, certification, or release maturity.

| Listed checks | Passed | Unavailable | Failed |
|---:|---:|---:|---:|
| ${stats.total} | ${stats.passed} | ${stats.unavailable} | ${stats.failed} |

## Diagnostic results

| ID | Check name | Current target | Current value | Units | Reported error value | Declared tolerance value | Outcome |
|---|---|---:|---:|---|---:|---:|---|
${rows.join('\n')}

This file is a test diagnostic, not a verification dossier, sign-off record, certification, or compliance statement.
`;

  fs.writeFileSync(reportPath, report, 'utf8');
  return reportPath;
}

module.exports = { runVVVerificationBenchmarks, generateVerificationReport, summarizeValidationResults };

if (require.main === module) {
  const outputIndex = process.argv.indexOf('--output-dir');
  if (outputIndex >= 0 && !process.argv[outputIndex + 1]) {
    throw new Error('--output-dir requires a directory path.');
  }
  const outputDir = outputIndex >= 0 ? process.argv[outputIndex + 1] : undefined;
  const summary = runVVVerificationBenchmarks(outputDir === undefined ? {} : { outputDir });
  if (summary.failed > 0) process.exitCode = 1;
}
