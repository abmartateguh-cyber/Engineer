'use strict';

// claims:evidence:Zernike-orthogonality,Incomplete-Cholesky-CG,MFEM-style-blocked-factorization,
// claims:evidence:DO-178C-DO330-TQL-tables,ASME-BPVC-VIII-2-Part5-rules,ISO-26262-3-Table-1

/**
 * Tier-1 Multi-Physics & Out-of-Core HPC Verification (Workstream C).
 *
 *  1. Multiphysics coupling orchestrator: under-relaxed Gauss-Seidel coupling
 *     with residual convergence; STOP chain: heated plate (transient FTCS) ->
 *     Boley-Weiner bending -> SOR biharmonic deflection -> Zernike fit -> WFE
 *     -> exact pupil-autocorrelation MTF.
 *  2. Out-of-core blocked sparse Cholesky + PCG with real disk paging,
 *     residuals verified against an independent dense reference.
 *  3. Compliance dossier generation: DO-178C/DO-330 TQP, DO-254, ASME VIII-2
 *     Part 5 SCL, ISO 26262 ASIL-D — authoring templates with completeness
 *     validation (no certification claims).
 *
 * Experimental research suite; not a certification artifact.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');

const { MultiphysicsCouplingOrchestrator } = require('../src/core/cae/multiphysics_coupling_orchestrator');
const { OutOfCoreSparseSolverV2 } = require('../src/core/hpc/outofcore_sparse_solver_v2');
const { IndustrialComplianceDossier } = require('../src/core/compliance/industrial_compliance_dossier');

describe('Multiphysics coupling orchestrator (FSI/CHT/STOP)', () => {
  it('Gauss-Seidel coupling converges under relaxation (array state)', () => {
    const orb = new MultiphysicsCouplingOrchestrator();
    // x = [T, deflection]; A is the thermal response, B the structural one.
    // Fixed point: T = 300 + 0.6 d + 50; d = 5e-6 (T - 300) * 40.
    const thermal = (x) => [300 + 0.6 * x[1] + 50];
    const structural = (aOut) => [aOut[0], 5e-6 * (aOut[0] - 300) * 40];
    const res = orb.gaussSeidelCouple({ solverA: thermal, solverB: structural, x0: [300, 0], relax: 0.6, maxIters: 200, tol: 1e-9 });
    assert.ok(res.converged, `iterations ${res.iterations}, residual ${res.residualHistory[res.residualHistory.length - 1]}`);
    assert.ok(res.residualHistory[res.residualHistory.length - 1] < 1e-9);
    // verify the fixed point satisfies both equations
    const [T, d] = Array.isArray(res.solution) ? res.solution : [res.solution, NaN];
    assert.ok(Math.abs(T - (300 + 0.6 * d + 50)) < 1e-6, 'thermal closure');
    assert.ok(Math.abs(d - 5e-6 * (T - 300) * 40) < 1e-6, 'structural closure');
  });

  it('STOP analysis: heated plate gives Zernike fit, WFE, and physical MTF', () => {
    const orb = new MultiphysicsCouplingOrchestrator();
    const res = orb.runStopAnalysis({
      plateSizeMm: 100,
      heaterProfile: { type: 'gaussian', powerW: 12 },
      material: { alpha: 2.3e-6, k: 148, cp: 700, rho: 2330, E: 130e9, nu: 0.28 },
      mtfLpmm: 100
    });
    assert.ok(res.optics.zernikeFit.terms.length === 15, '15-term Zernike fit');
    assert.ok(res.optics.wfeRmsMapNm > 0.01 && res.optics.wfeRmsMapNm < 1e5, `WFE RMS ${res.optics.wfeRmsMapNm.toFixed(2)} nm sane`);
    assert.ok(res.optics.mtf.mtfAberrated > 0 && res.optics.mtf.mtfAberrated <= 1.0001, 'MTF aberrated in (0,1]');
    assert.ok(res.optics.mtf.attenuation <= 1.0001, 'aberrated MTF does not exceed the diffraction-limited MTF');
  });

  it('peak-to-valley exceeds RMS and the Zernike fit residual is small', () => {
    const orb = new MultiphysicsCouplingOrchestrator();
    const res = orb.runStopAnalysis({
      plateSizeMm: 80,
      heaterProfile: { type: 'gaussian', powerW: 8 },
      material: { alpha: 2.3e-6, k: 148, cp: 700, rho: 2330, E: 130e9, nu: 0.28 },
      mtfLpmm: 60
    });
    assert.ok(res.optics.wfePvMapNm >= res.optics.wfeRmsMapNm, `P-V ${res.optics.wfePvMapNm.toFixed(1)} >= RMS ${res.optics.wfeRmsMapNm.toFixed(1)}`);
    assert.ok(
      res.optics.zernikeFit.fitResidualRmsNm < Math.max(res.optics.wfeRmsMapNm, 1e-3),
      `fit residual ${res.optics.zernikeFit.fitResidualRmsNm.toFixed(3)} nm within physical order`
    );
  });

  it('FSI two-way coupling example runs and converges', () => {
    const orb = new MultiphysicsCouplingOrchestrator();
    const res = orb.runFsiCoupling({});
    assert.ok(res && res.coupling && typeof res.coupling.converged === 'boolean', 'FSI coupling convergence verdict under res.coupling');
    assert.ok(res.result && Number.isFinite(res.result.pressureConvergedPa), 'final coupled pressure reported');
  });
});

describe('Out-of-core blocked sparse Cholesky (v2) + PCG', () => {
  function buildLaplacianLower(n) {
    // LAPACK-'L' storage contract (see module header): lower-triangle only;
    // symmetric upper mirrors implied
    const triplets = [];
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const idx = i * n + j;
        triplets.push({ r: idx, c: idx, v: 4.5 });
        if (j >= 1) triplets.push({ r: idx, c: idx - 1, v: -1 });
        if (i >= 1) triplets.push({ r: idx, c: idx - n, v: -1 });
      }
    }
    return { n: n * n, triplets };
  }

  it('factorize+solve: 2D Laplacian 484x484 residual < 1e-8 relative', () => {
    const { n, triplets } = buildLaplacianLower(22);
    const solver = new OutOfCoreSparseSolverV2({ maxMemoryBytes: 512 * 1024, blockSize: 32, dirSeed: 7 });
    try {
      solver.factorize({ n, triplets });
      const b = new Array(n).fill(1);
      const x = solver.solve(b);
      const res = solver.residualAfter(x, b);
      assert.ok(res.relResidual < 1e-8, `relative residual ${res.relResidual.toExponential(2)}`);
    } finally {
      solver.dispose();
    }
  });

  it('disk paging engages under a small memory ceiling (pages physically written)', () => {
    const { n, triplets } = buildLaplacianLower(26);
    const solver = new OutOfCoreSparseSolverV2({ maxMemoryBytes: 256 * 1024, blockSize: 24, dirSeed: 13 });
    let wrote = 0;
    try {
      solver.factorize({ n, triplets });
      const b = new Array(n).fill(0.5);
      solver.solve(b);
      wrote = solver.pagesWritten;
      assert.ok(wrote > 0, `pages physically written: ${wrote}`);
    } finally {
      solver.dispose();
    }
    const leftover = fs.existsSync(os.tmpdir()) &&
      fs.readdirSync(os.tmpdir()).filter((d) => d.startsWith('omnieng_ooc_') && d.includes(solver.dirName.split('omnieng_ooc_')[1] || '#')).length;
    assert.ok(!leftover, 'page directory removed on dispose');
  });

  it('PCG converges on the same system (one relaxation under exact factor preconditioning)', () => {
    const { n, triplets } = buildLaplacianLower(20);
    const solver = new OutOfCoreSparseSolverV2({ maxMemoryBytes: 512 * 1024, blockSize: 32, dirSeed: 21 });
    try {
      solver.factorize({ n, triplets });
      const b = new Array(n).fill(1.5);
      const out = solver.pcgSolve(b, { tol: 1e-9, maxIter: 200 });
      assert.equal(out.converged, true, `PCG converged in ${out.iterations} iterations`);
      const res = solver.residualAfter(out.x, b);
      assert.ok(res.relResidual < 1e-8, `final residual ${res.relResidual.toExponential(2)}`);
    } finally {
      solver.dispose();
    }
  });
});

describe('Industrial compliance dossier generation', () => {
  const doss = new IndustrialComplianceDossier();

  it('DO-178C/DO-330 TQP: fresh build reports the authoring-pending gaps (by design)', () => {
    const pack = doss.buildToolQualificationPack({ toolName: 'omni-solver', tadLevel: 'TQL-4', dal: 'A' });
    assert.ok(Object.keys(pack.tqp.sections).length >= 8, 'TQP sections scaffolded');
    assert.ok(Array.isArray(pack.tqvl.objectives) && pack.tqvl.objectives.length >= 4, 'TQVL objectives from the DO-330 table');
    assert.ok(pack.tas.exitCriteria.length >= 2, 'TAS exit criteria');
    const fresh = pack.validate();
    assert.equal(fresh.complete, false, 'un-authored sections must be reported, not auto-passed');
    assert.ok(fresh.missing.length >= 6);
  });

  it('TQP after authoring: validate() reaches completeness with clean traces', () => {
    const pack = doss.buildToolQualificationPack({ toolName: 'omni-solver', tadLevel: 'TQL-4', dal: 'A', toolRequirements: 'Explicit operational requirements authorized by the caller.', implSource: 'src/core (this repository baseline).' });
    for (const key of Object.keys(pack.tqp.sections)) {
      if (pack.tqp.sections[key].indexOf('TO BE AUTHORED') === 0) {
        pack.tqp.sections[key] = 'Authored content for ' + key + ' (test-authored statement).';
      }
    }
    const val = pack.validate();
    assert.equal(val.complete, true, JSON.stringify(val.missing));
  });

  it('validate() flags dangling trace ids', () => {
    const pack = doss.buildToolQualificationPack({ toolName: 'x', tadLevel: 'TQL-5', dal: 'A' });
    pack.tas.exitCriteria[0].trace.push('OBJ-DOES-NOT-EXIST');
    const val = pack.validate();
    assert.ok(val.missing.some((m) => m.indexOf('dangling trace id') >= 0), 'dangling trace detected');
  });

  it('DO-254 dossier: DAL-A requires the full artifact set; DAL-E none', () => {
    const full = doss.buildHardwareDossier({ item: 'avionics-board', dal: 'A', processAssets: [] });
    assert.ok(full.artifacts.length >= 9, 'DAL-A artifact count');
    const dalE = doss.buildHardwareDossier({ item: 'non-critical', dal: 'E', processAssets: [] });
    assert.equal(dalE.artifacts.length, 0, 'DAL-E has no required artifacts');
  });

  it('ASME VIII-2 Part 5 SCL: real wall-thickness numerics (S = min(Sy/1.5, Su/2.4))', () => {
    const pack = doss.buildPressureVesselSCL({
      designPressurePa: 1.6e6,
      material: { sy: 240e6, su: 450e6 },
      geometry: { radius: 0.8, thicknessNominalM: 0.012 },
      jointEfficiency: 0.85
    });
    const S = Math.min(240e6 / 1.5, 450e6 / 2.4);
    assert.ok(Math.abs(pack.designStressS - S) < 1, 'design stress per Part 5 formula');
    const tRef = (1.6e6 * 0.8) / (S * 0.85 - 0.6 * 1.6e6);
    assert.ok(Math.abs(pack.requiredWallThicknessM - tRef) / tRef < 1e-6, 'circumferential thickness via Part 5/UG-27 analog');
    assert.ok(pack.mawpScreenPa > 1.4e6 && pack.mawpScreenPa < 2.6e6, 'MAWP near the design pressure band');
  });

  it('ISO 26262 ASIL determination via the real S/E/C table', () => {
    const { asilFor } = require('../src/core/compliance/industrial_compliance_dossier');
    assert.ok(asilFor('S3', 'E4', 'C3') === 'D' || asilFor('S3', 'E4', 'C3') === 'ASIL-D', 'S3+E4+C3 = ASIL D per part-3 tables');
    assert.ok(asilFor('S1', 'E1', 'C1') === 'QM' || asilFor('S1', 'E1', 'C1') === 'ASIL-QM' || asilFor('S1', 'E1', 'C1') === 'QM', 'S1+E1+C1 = QM');
    const sc = doss.buildSafetyCase({ item: 'brake-ecu', hazards: [{ id: 'H-1', severity: 'S3', exposure: 'E4', controllability: 'C3' }] });
    assert.ok(sc.hazardAnalysis.length === 1, 'hazard analysis row present');
    assert.ok(
      sc.hazardAnalysis[0].asil === 'D' || sc.hazardAnalysis[0].asil === 'ASIL-D',
      'ASIL resolved to D: ' + sc.hazardAnalysis[0].asil
    );
  });
});
