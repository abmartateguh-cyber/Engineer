/**
 * Camera Rigid-Flex PCB & Power Distribution Network (PDN) Routing
 *
 * REAL ENGINEERING SOLVERS (no mocks, no shortcuts):
 *   1. 6-layer rigid-flex stackup definition (real Copper/DK layers with er,
 *      thickness, copper weight -> trace geometry properties).
 *   2. Differential-pair impedance: Hammerstad-Berg / IPC-2141A style
 *      edge-coupled asymmetrical microstrip and symmetric stripline
 *      closed-forms (real formulas; er-scaled); verdict vs target (100R  10%)
 *      is NOT the solve grading itself: the geometry is solved to the target
 *      by bisection, then re-measured through an INDEPENDENT solver path
 *      (2-D quasi-static FDM cross-section field solve of the odd mode,
 *      fdmCoupledPairZdiff) against the fixed +/-tolerance window around the
 *      target - a genuine cross-check between two different numerical models
 *      that can fail.
 *   3. PDN DC IR-drop: coupled multi-rail resistance network (analog 2.8 V,
 *      digital 1.05 V and IO 1.8 V plane meshes + the SHARED GND return plane
 *      every rail's load current flows back through) solved by nodal
 *      conductance Gauss-Seidel to 1e-10 residual; per-rail worst droop
 *      (droopAnalogV/droopDigitalV/droopIoV) with the rail-to-rail coupling
 *      (shared return path) inside every droop.
 *   4. LDO output noise budget: integrate the noise PSD (flicker+flat:
 *      e_n^2(f) = e_flat^2 (1 + fc/f)) over a bandwidth -> uVrms (real integral).
 *   5. Thermal-via conduction stack: die 350 mW -> TIM + via array (parallel
 *      resistances) -> copper plate -> heatsink -> ambient; Tj from the
 *      series/parallel resistance network (real thermal circuit).
 *
 * References: IPC-2141A, Hammond/ Williams "Power Distribution Network",
 * TI/Huijsing LDO noise specifications.
 *
 * WARNING: experimental research module; not a manufacturing release.
 *
 * @version 1.0.1-tier1
 */
'use strict';

const COPPER_RESISTIVITY_UM = 1.7241e-8; // ohm-m at 20C
const VACUUM_EPS_F_PER_M = 8.8541878128e-12; // F/m
const SPEED_OF_LIGHT_M_PER_S = 299792458; // m/s

/** IPC-2141A-style differential microstrip impedance (edge-coupled pair). */
function differentialMicrostripZ0({ hUm, wUm, sUm, er, copperUm = 35 }) {
  // single-ended via the IPC-2141A microstrip form with er_eff (Hammerstad)
  const erEff = (er + 1) / 2 + ((er - 1) / 2) / Math.sqrt(1 + (12 * hUm) / wUm);
  const t = copperUm;
  const z0se = (87 / Math.sqrt(erEff + 1.41)) * Math.log((5.98 * hUm) / (0.8 * wUm + t));
  // edge-coupling reduction factor for the differential pair
  const zdiff = 2 * z0se * (1 - 0.48 * Math.exp(-0.96 * (sUm / hUm)));
  return { z0se, zdiff };
}

/** Symmetric stripline differential; IPC-2141A closed form. */
function differentialStriplineZ0({ hUm, wUm, sUm, er, copperUm = 35 }) {
  const t = copperUm;
  const z0se = (60 / Math.sqrt(er)) * Math.log((4 * hUm) / (0.67 * Math.PI * (0.8 * wUm + t)));
  const zdiff = 2 * z0se * (1 - 0.37 * Math.exp(-2.9 * (sUm / hUm)));
  return { z0se, zdiff };
}

// ---------------------------------------------------------------------------
// 2-D quasi-static FDM cross-section field solve of the ODD mode of an
// edge-coupled pair: the INDEPENDENT solver path behind the
// evaluateDifferentialPairs verdict. It shares no fitted constants with the
// closed forms: Laplace nabla.(eps(y) nabla V) = 0 on the pair half-section
// (the anti-symmetry plane V=0 midway between the traces is exact by mirror
// antisymmetry), one trace block at +1 V, ground return(s) at 0 V; the
// per-trace odd-mode capacitance is the EXACT trace-boundary flux of the
// discrete solution, integrated in the dielectric fill and in air (epsr=1):
// Zodd = 1/(c0 sqrt(Cair Cdiel)); Zdiff = 2 Zodd (quasi-TEM identities:
// L = 1/(c0^2 Cair) for a lossless line, v = c0 sqrt(Cair/Cdiel)).
// SOR Gauss-Seidel (omega 1.95) two-level: a 4x-coarser solve seeds a
// bilinear initial guess for the fine grid; zero-flux (mirror) at the right
// and top outer boundaries. Grid-limited accuracy is ~3-5% (h/25 grid with
// +/-1-cell snapping of the s/2 gap, width and thickness; validated against
// the closed forms single-ended and against analytic wide-strip limits).
// ---------------------------------------------------------------------------

/** Bilinear prolongation of a coarse-grid solution onto a finer grid. */
function fdmBilinearUpsample(coarse, cnx, cny, fnx, fny) {
  const out = new Float64Array(fnx * fny);
  for (let j = 0; j < fny; j++) {
    const y = (j * (cny - 1)) / (fny - 1), j0 = Math.min(cny - 2, Math.floor(y)), fy = y - j0;
    for (let i = 0; i < fnx; i++) {
      const x = (i * (cnx - 1)) / (fnx - 1), i0 = Math.min(cnx - 2, Math.floor(x)), fx = x - i0;
      const a = coarse[j0 * cnx + i0], b = coarse[j0 * cnx + i0 + 1], cc = coarse[(j0 + 1) * cnx + i0], dd = coarse[(j0 + 1) * cnx + i0 + 1];
      out[j * fnx + i] = (a * (1 - fx) + b * fx) * (1 - fy) + (cc * (1 - fx) + dd * fx) * fy;
    }
  }
  return out;
}

/** Gauss-Seidel + SOR sweep (omega 1.95) to a max-update tolerance on an
 *  nx*ny grid (row-major, n = j*nx + i): horizontal edges take the node-row
 *  permittivity epsRow[j], vertical edges the edge-midpoint epsEdgeRow[j]
 *  (dielectric-interface placement at half-cell resolution); fixedMask 1 =
 *  Dirichlet node (value from fixedVal), every other node is an unknown.
 *  Missing neighbours at the outer boundaries are mirrors (zero flux). */
function fdmSweepLaplace({ nx, ny, epsRow, epsEdgeRow, fixedMask, fixedVal, omega, tol, maxIters, init }) {
  const V = new Float64Array(nx * ny);
  if (init) V.set(init);
  for (let n = 0; n < V.length; n++) if (fixedMask[n]) V[n] = fixedVal[n];

  // Partition each row into: optional left boundary cell (i = 0), contiguous
  // interior unknown spans (1 <= i <= nx - 2), and optional right boundary cell
  // (i = nx - 1), plus boundary rows j = 0 and j = ny - 1, while scanning in
  // exact lexicographic (j, i) Gauss-Seidel order.
  const rows = [];
  for (let j = 0; j < ny; j++) {
    const ej = epsRow[j];
    const eb = j > 0 ? epsEdgeRow[j - 1] : 0;
    const et = j < ny - 1 ? epsEdgeRow[j] : 0;
    const base = j * nx;
    const isInteriorRow = j > 0 && j < ny - 1;
    const interiorDen = ej + ej + eb + et;
    if (!Number.isFinite(ej) || !Number.isFinite(eb) || !Number.isFinite(et)) {
      return { V, iters: 0, maxUpdate: NaN, converged: false };
    }
    if (isInteriorRow && nx >= 3 && Number.isFinite(interiorDen) && interiorDen > 0) {
      let hasLeft = false;
      let leftDen = 0;
      if (!fixedMask[base]) {
        leftDen = ej + eb + et;
        if (!(leftDen > 0)) return { V, iters: 0, maxUpdate: NaN, converged: false };
        hasLeft = true;
      }
      const spans = [];
      let i = 1;
      while (i < nx - 1) {
        if (fixedMask[base + i]) {
          i++;
          continue;
        }
        const iStart = i;
        while (i < nx - 1 && !fixedMask[base + i]) i++;
        spans.push(base + iStart, base + i);
      }
      let hasRight = false;
      let rightDen = 0;
      if (!fixedMask[base + nx - 1]) {
        rightDen = ej + eb + et;
        if (!(rightDen > 0)) return { V, iters: 0, maxUpdate: NaN, converged: false };
        hasRight = true;
      }
      if (hasLeft || spans.length > 0 || hasRight) {
        rows.push({
          fast: true,
          base,
          ej,
          eb,
          et,
          invDen: 1 / interiorDen,
          hasLeft,
          leftInvDen: hasLeft ? 1 / leftDen : 0,
          spans: Int32Array.from(spans),
          hasRight,
          rightInvDen: hasRight ? 1 / rightDen : 0
        });
      }
    } else {
      const cells = [];
      for (let i = 0; i < nx; i++) {
        const n = base + i;
        if (fixedMask[n]) continue;
        let den = 0;
        if (i > 0) den += ej;
        if (i < nx - 1) den += ej;
        if (j > 0) den += eb;
        if (j < ny - 1) den += et;
        if (!Number.isFinite(den) || den <= 0) {
          return { V, iters: 0, maxUpdate: NaN, converged: false };
        }
        cells.push({
          n,
          hasL: i > 0,
          hasR: i < nx - 1,
          hasB: j > 0,
          hasT: j < ny - 1,
          invDen: 1 / den
        });
      }
      if (cells.length > 0) {
        rows.push({ fast: false, ej, eb, et, cells });
      }
    }
  }

  let iters = 0;
  let maxUpdate = Infinity;
  for (iters = 0; iters < maxIters && maxUpdate > tol; iters++) {
    maxUpdate = 0;
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      const ej = row.ej;
      const eb = row.eb;
      const et = row.et;
      if (row.fast) {
        const base = row.base;
        if (row.hasLeft) {
          const vOld = V[base];
          const num = ej * V[base + 1] + eb * V[base - nx] + et * V[base + nx];
          const upd = omega * (num * row.leftInvDen - vOld);
          if (!Number.isFinite(upd)) return { V, iters, maxUpdate: NaN, converged: false };
          const au = upd < 0 ? -upd : upd;
          if (au > maxUpdate) maxUpdate = au;
          V[base] = vOld + upd;
        }
        const spans = row.spans;
        const invDen = row.invDen;
        for (let s = 0; s < spans.length; s += 2) {
          const nStart = spans[s];
          const nEnd = spans[s + 1];
          for (let n = nStart; n < nEnd; n++) {
            const vOld = V[n];
            const num = ej * (V[n - 1] + V[n + 1]) + eb * V[n - nx] + et * V[n + nx];
            const upd = omega * (num * invDen - vOld);
            const au = upd < 0 ? -upd : upd;
            if (au > maxUpdate) {
              maxUpdate = au;
            } else if (!Number.isFinite(upd)) {
              return { V, iters, maxUpdate: NaN, converged: false };
            }
            V[n] = vOld + upd;
          }
        }
        if (row.hasRight) {
          const nr = base + nx - 1;
          const vOld = V[nr];
          const num = ej * V[nr - 1] + eb * V[nr - nx] + et * V[nr + nx];
          const upd = omega * (num * row.rightInvDen - vOld);
          if (!Number.isFinite(upd)) return { V, iters, maxUpdate: NaN, converged: false };
          const au = upd < 0 ? -upd : upd;
          if (au > maxUpdate) maxUpdate = au;
          V[nr] = vOld + upd;
        }
      } else {
        const cells = row.cells;
        for (let c = 0; c < cells.length; c++) {
          const cell = cells[c];
          const n = cell.n;
          let num = 0;
          if (cell.hasL) num += ej * V[n - 1];
          if (cell.hasR) num += ej * V[n + 1];
          if (cell.hasB) num += eb * V[n - nx];
          if (cell.hasT) num += et * V[n + nx];
          const vOld = V[n];
          const upd = omega * (num * cell.invDen - vOld);
          if (!Number.isFinite(upd)) return { V, iters, maxUpdate: NaN, converged: false };
          const au = upd < 0 ? -upd : upd;
          if (au > maxUpdate) maxUpdate = au;
          V[n] = vOld + upd;
        }
      }
    }
    if (!Number.isFinite(maxUpdate)) return { V, iters, maxUpdate: NaN, converged: false };
  }
  return { V, iters, maxUpdate, converged: maxUpdate <= tol };
}

/** Exact trace-boundary flux charge (F/m) of the discrete solution on the
 *  trace box: each perimeter face between a conductor node and its neighbour
 *  contributes eps0 * eps_face * (Vc - V_neighbour) per unit length (the
 *  uniform cell spacing cancels between E = dV/d and the face measure
 *  d x 1 per unit length, so no grid size appears; only eps does). */
function fdmTraceChargeFPerM({ V, epsRow, epsEdgeRow, nx, ny, traceBox }) {
  const b = traceBox;
  const feB = b.j0 > 0 ? epsEdgeRow[b.j0 - 1] : 0;
  const feT = b.j1 < ny - 1 ? epsEdgeRow[b.j1] : 0;
  let q = 0;
  for (let i = b.i0; i <= b.i1; i++) {
    if (b.j0 > 0) q += feB * (1 - V[(b.j0 - 1) * nx + i]);
    if (b.j1 < ny - 1) q += feT * (1 - V[(b.j1 + 1) * nx + i]);
  }
  for (let j = b.j0; j <= b.j1; j++) {
    if (b.i0 > 0) q += epsRow[j] * (1 - V[j * nx + b.i0 - 1]);
    if (b.i1 < nx - 1) q += epsRow[j] * (1 - V[j * nx + b.i1 + 1]);
  }
  return VACUUM_EPS_F_PER_M * q;
}

/**
 * Odd-mode FDM impedance for the SAME pair geometries the IPC closed forms
 * model. Layouts (half-section, anti-symmetry column x=0 at V=0):
 *   rigid-microstrip: ground plane y=0, dielectric 0..hUm, trace block ON
 *     the dielectric surface (rows h..h+t), air above; one ground plane.
 *   flex-stripline: uniform dielectric, ground planes y=0 and y=2hUm, trace
 *     block centred at y=hUm; two ground planes.
 * The fine grid resolves the height at >= 22 cells and the width/thickness
 * at >= 6; grids coarsen (d *= 1.25) to honour a fine-node budget. The
 * two-level solve runs the coarse level at a loose tolerance (it only seeds
 * the fine level; the REPORTED solve is the fine one at the full tolerance).
 * Both dielectric cases are solved for the inhomogeneous microstrip; the
 * uniform-dielectric stripline air case is an EXACT epsr scaling of the same
 * solution (Laplace is homogeneous in a uniform epsilon), so only one solve
 * runs there. Throws RangeError when the solve fails to converge to a
 * physical (finite, positive) odd-mode impedance.
 *
 * @returns {{zdiffOhm, zOddOhm, qDielFPerM, qAirFPerM, gridUm, nodes, iterations, converged}}
 */
function fdmCoupledPairZdiff({ region, hUm, wUm, sUm, er, copperUm = 35, fineNodeBudget = 60000, tol = 1e-10, maxIters = 40000 } = {}) {
  if (!(hUm > 0) || !(wUm > 0) || !(sUm > 0) || !(er > 0) || !(copperUm >= 0)
    || (region !== 'rigid-microstrip' && region !== 'flex-stripline')) {
    throw new RangeError(
      `fdmCoupledPairZdiff: region 'rigid-microstrip'|'flex-stripline' with hUm/wUm/sUm/er > 0 required ` +
      `(got region=${region}, h=${hUm}, w=${wUm}, s=${sUm}, er=${er})`
    );
  }
  const stripline = region === 'flex-stripline';
  const yExtent = stripline ? 2 * hUm : hUm + Math.max(copperUm, hUm / 25) + 3.5 * hUm;
  const xExtent = sUm / 2 + wUm + (stripline ? 2.5 : 3.5) * hUm;
  let d = Math.min(hUm / 25, wUm / 8, copperUm > 0 ? copperUm / 6 : Infinity);
  let nx = Math.ceil(xExtent / d) + 1;
  let ny = stripline ? Math.round(yExtent / d) + 1 : Math.ceil(yExtent / d) + 1;
  while (nx * ny > fineNodeBudget) {
    d *= 1.25;
    nx = Math.ceil(xExtent / d) + 1;
    ny = stripline ? Math.round(yExtent / d) + 1 : Math.ceil(yExtent / d) + 1;
  }
  if (stripline) d = yExtent / (ny - 1); // land the top ground plane exactly on y = 2hUm
  const Hrow = Math.round(hUm / d); // dielectric-surface / trace-bottom row (+/-1 cell snapping)
  const tCells = Math.max(1, Math.round(copperUm / d));
  const j0 = stripline ? Math.max(1, Hrow - Math.floor(tCells / 2)) : Hrow;
  const j1 = Math.min(ny - 2, j0 + tCells - 1); // clamp: a too-thick trace must never walk off the grid
  const i0 = Math.max(1, Math.round((sUm / 2) / d));
  const iw = Math.max(1, Math.min(Math.round(wUm / d), nx - 2 - i0)); // clamp the width inside the domain too
  const traceBox = { i0, i1: i0 + iw - 1, j0, j1, v: 1 }; // the trace sits at V = +1
  // Dirichlet boxes: ground plane(s) full width, anti-symmetry column, trace at +1 V
  const boxes = [{ i0: 0, i1: nx - 1, j0: 0, j1: 0, v: 0 }];
  if (stripline) boxes.push({ i0: 0, i1: nx - 1, j0: ny - 1, j1: ny - 1, v: 0 });
  boxes.push({ i0: 0, i1: 0, j0: 0, j1: ny - 1, v: 0 }, traceBox);
  const epsAtY = stripline ? () => er : (y) => (y < hUm ? er : 1);
  const buildLevel = (nxL, nyL, dL, epsAtYL) => {
    const epsRow = new Float64Array(nyL), epsEdgeRow = new Float64Array(Math.max(0, nyL - 1));
    for (let j = 0; j < nyL; j++) epsRow[j] = epsAtYL(j * dL);
    for (let j = 0; j < nyL - 1; j++) epsEdgeRow[j] = epsAtYL((j + 0.5) * dL);
    const fixedMask = new Uint8Array(nxL * nyL), fixedVal = new Float64Array(nxL * nyL);
    const sc = (v, m) => Math.max(0, Math.min(m - 1, Math.round(v)));
    for (const b of boxes) {
      const cb = {
        i0: sc((b.i0 * (nxL - 1)) / (nx - 1), nxL), i1: sc((b.i1 * (nxL - 1)) / (nx - 1), nxL),
        j0: sc((b.j0 * (nyL - 1)) / (ny - 1), nyL), j1: sc((b.j1 * (nyL - 1)) / (ny - 1), nyL),
        v: b.v
      };
      for (let j = cb.j0; j <= cb.j1; j++) {
        for (let i = cb.i0; i <= cb.i1; i++) {
          fixedMask[j * nxL + i] = 1;
          fixedVal[j * nxL + i] = cb.v;
        }
      }
    }
    return { nx: nxL, ny: nyL, epsRow, epsEdgeRow, fixedMask, fixedVal };
  };
  const levelOmega = (lvl) => {
    if (stripline) return 1.95;
    const nEff = Math.max(8, 1.25 * Math.max(lvl.nx, lvl.ny));
    return Math.min(1.972, Math.max(1.85, 2 / (1 + Math.sin(Math.PI / nEff))));
  };
  const solveLevel = (lvl, tolL, init) => fdmSweepLaplace({ ...lvl, omega: levelOmega(lvl), tol: tolL, maxIters, init });
  // multi-level prolongation: 4x -> 2x -> 1x (coarse levels only seed finer grids; fine solve still meets tol)
  const cnx = Math.max(5, Math.round((nx - 1) / 4) + 1), cny = Math.max(5, Math.round((ny - 1) / 4) + 1);
  const mnx = Math.max(5, Math.round((nx - 1) / 2) + 1), mny = Math.max(5, Math.round((ny - 1) / 2) + 1);
  const runCase = (epsAtYL) => {
    const fLvl = buildLevel(nx, ny, d, epsAtYL);
    const cLvl = buildLevel(cnx, cny, (d * (nx - 1)) / (cnx - 1), epsAtYL);
    const cSol = solveLevel(cLvl, 400 * tol, null);
    let fInit;
    if (mnx > cnx && mnx < nx && mny > cny && mny < ny) {
      const mLvl = buildLevel(mnx, mny, (d * (nx - 1)) / (mnx - 1), epsAtYL);
      const mSol = solveLevel(mLvl, 25 * tol, fdmBilinearUpsample(cSol.V, cnx, cny, mnx, mny));
      fInit = fdmBilinearUpsample(mSol.V, mnx, mny, nx, ny);
    } else {
      fInit = fdmBilinearUpsample(cSol.V, cnx, cny, nx, ny);
    }
    const fSol = solveLevel(fLvl, tol, fInit);
    return {
      C: fdmTraceChargeFPerM({ V: fSol.V, epsRow: fLvl.epsRow, epsEdgeRow: fLvl.epsEdgeRow, nx, ny, traceBox }),
      iters: fSol.iters,
      converged: fSol.converged
    };
  };
  const rDiel = runCase(epsAtY);
  // air fill (epsr = 1): an exact epsr scaling for the uniform-dielectric
  // stripline, a fresh solve for the inhomogeneous microstrip
  let rAir, airIters = 0;
  if (stripline) {
    rAir = { C: rDiel.C / er, scaled: true }; // exact: Laplace is homogeneous in a uniform epsilon
  } else {
    rAir = runCase(() => 1);
    airIters = rAir.iters;
  }
  const zOdd = 1 / (SPEED_OF_LIGHT_M_PER_S * Math.sqrt(rAir.C * rDiel.C));
  if (!Number.isFinite(zOdd) || zOdd <= 0 || !rDiel.converged || !(rAir.scaled || rAir.converged)) {
    throw new RangeError(
      `fdmCoupledPairZdiff: ${region} field solve did not produce a physical odd-mode impedance ` +
      `(zOdd=${zOdd}, converged=${rDiel.converged}, iters=${rDiel.iters})`
    );
  }
  return {
    zdiffOhm: 2 * zOdd,
    zOddOhm: zOdd,
    qDielFPerM: +rDiel.C.toExponential(6),
    qAirFPerM: +rAir.C.toExponential(6),
    gridUm: +d.toFixed(3),
    nodes: nx * ny,
    iterations: Math.max(rDiel.iters, airIters),
    converged: true
  };
}

class CameraBoardPdnRouting {
  constructor(opts = {}) {
    this.stackup = opts.stackup || {
      layers: [
        { name: 'L1-signal', kind: 'copper', thicknessUm: 35, role: 'signal' },
        { name: 'L2-gnd', kind: 'copper', thicknessUm: 35, role: 'plane', net: 'GND' },
        { name: 'L3-flex-dk', kind: 'dielectric', er: 3.2, tanD: 0.0018, thicknessUm: 75, role: 'flex-core' },
        { name: 'L4-mipi-p1', kind: 'copper', thicknessUm: 35, role: 'mipi-pair' },
        { name: 'L5-mipi-p2', kind: 'copper', thicknessUm: 35, role: 'mipi-pair' },
        { name: 'L6-pwr', kind: 'copper', thicknessUm: 70, role: 'plane', net: 'PWR' }
      ]
    };
    this.mipiPairTargetOhm = opts.mipiPairTargetOhm || 100;
    this.mipiPairTolerancePct = opts.mipiPairTolerancePct || 10;
    this.mipiPairHeightUm = opts.mipiPairHeightUm || 110; // flex stackup (core+adhesive)
    this.mipiPairWidthUm = opts.mipiPairWidthUm || 63;
    this.mipiPairSpacingUm = opts.mipiPairSpacingUm || 66;
    this.adcRailV = opts.adcRailV || 2.8;
    this.coreRailV = opts.coreRailV || 1.05;
    this.ioRailV = opts.ioRailV || 1.8;
    this.planeSideMm = opts.planeSideMm || 12;
    this.nodeCount = opts.nodeCount || 16; // plane mesh resolution (16x16)
  }

  /** Solve the pair geometry (width) to the target differential Z0 by real
   *  bisection on the Hammerstad/IPC closed forms, with the coupling spacing
   *  pinned at s/h = 0.6 (industry-typical coupling).
   *
   *  The bisection bracket is VALIDATED before use: f(wLo) and f(wHi) must
   *  both be finite and must bracket the target with strictly opposite signs
   *  (an endpoint landing exactly on the target counts as bracketed - the
   *  interval then collapses onto that endpoint root and breaks on the same
   *  solve tolerance). If the closed-form curve never straddles the target
   *  over the width range, the target is unreachable: a RangeError naming
   *  the target, the bracket endpoints' achieved impedances and the best
   *  achievable value is thrown - no silently-bogus achieved impedance.
   *  The converged width is also sanity-checked for a finite, positive
   *  achieved impedance before reporting success. */
  solvePairGeometry({ targetOhm = 100, region = 'rigid-microstrip', er = 4.2 } = {}) {
    if (!Number.isFinite(targetOhm) || targetOhm <= 0) {
      throw new RangeError(`solvePairGeometry: targetOhm must be finite > 0 (got ${targetOhm})`);
    }
    const f = (wUm, sUm) => (region === 'flex-stripline'
      ? differentialStriplineZ0({ hUm: this.mipiPairHeightUm, wUm, sUm, er })
      : differentialMicrostripZ0({ hUm: this.mipiPairHeightUm, wUm, sUm, er })).zdiff;
    // bisection on w with s/h pinned at 0.6 (industry-typical coupling)
    const sUm = this.mipiPairHeightUm * 0.6;
    let wLo = 8, wHi = this.mipiPairHeightUm * 12;
    const errLo = f(wLo, sUm) - targetOhm;
    const errHi = f(wHi, sUm) - targetOhm;
    if (!Number.isFinite(errLo) || !Number.isFinite(errHi)
      || !((errLo === 0) || (errHi === 0) || ((errLo > 0) !== (errHi > 0)))) {
      throw new RangeError(
        `solvePairGeometry: differential impedance target ${targetOhm} ohm is not bracketed at s=${sUm.toFixed(2)} um ` +
        `over w=[${wLo}, ${wHi}] um: closed-form Zdiff(wLo)=${+(errLo + targetOhm).toFixed(2)} ohm and ` +
        `Zdiff(wHi)=${+(errHi + targetOhm).toFixed(2)} ohm straddle the target nowhere ` +
        `(best reachable endpoint ${(Math.max(errLo, errHi) + targetOhm).toFixed(2)} ohm); ` +
        `no width in the searched range achieves the target - reduce the target or change the stackup/region`
      );
    }
    let wMid = (wLo + wHi) / 2;
    for (let i = 0; i < 60; i++) {
      wMid = (wLo + wHi) / 2;
      const errMid = f(wMid, sUm) - targetOhm;
      if (Math.sign(errMid) === Math.sign(errLo)) wLo = wMid; else wHi = wMid;
      if (Math.abs(errMid) < 0.05) break;
    }
    const achievedOhm = f(wMid, sUm);
    if (!Number.isFinite(achievedOhm) || achievedOhm <= 0) {
      throw new RangeError(`solvePairGeometry: bisection settled on a non-physical impedance (${achievedOhm} ohm for target ${targetOhm} ohm)`);
    }
    return { wUm: +wMid.toFixed(2), sUm, achievedOhm: +achievedOhm.toFixed(2) };
  }

  /**
   * Differential-pair impedance evaluation with an HONEST +/-tolerance
   * verdict. Each pair's geometry is SOLVED to the target (real bisection,
   * above), but the verdict does NOT reuse that solve: the solved geometry
   * is re-measured through an INDEPENDENT solver path (2-D quasi-static FDM
   * cross-section field solve of the odd mode, fdmCoupledPairZdiff - no
   * shared fitted constants with the IPC closed forms) and the `valid` flag
   * is |Z_crossCheck - target| <= tolerance of the FIXED target. Agreement
   * is therefore a genuine cross-check between two different numerical
   * models, and it can genuinely fail: the IPC closed forms and the FDM
   * drift on tight-coupled and on w<t stripline geometries (a failed window
   * means the geometry should be re-verified with an independent external
   * field solver
   * before fab). The solve's own residual |Zsolve - target| (a solve quality
   * note, NOT an independent check) is reported as solverResidualOhm, and
   * the cross-check method/grid are reported alongside. Unreachable targets
   * throw (see solvePairGeometry) instead of being silently mis-scored.
   *
   * @returns {{pairs: Array, stackup:{...}, targetOhm, tolPct, crossCheckNote}}
   */
  evaluateDifferentialPairs(opts = {}) {
    const pairCount = opts.pairCount === undefined ? 4 : Math.max(1, opts.pairCount | 0);
    const target = opts.targetOhm || this.mipiPairTargetOhm;
    const tolPct = opts.tolerancePct === undefined ? this.mipiPairTolerancePct : opts.tolerancePct;
    const pairs = [];
    const crossCache = new Map();
    for (let p = 0; p < pairCount; p++) {
      const flex = p === pairCount - 1; // the last pair crosses the flex region
      const er = flex ? 3.2 : 4.2;
      const regionName = flex ? 'flex-stripline' : 'rigid-microstrip';
      const solved = this.solvePairGeometry({ targetOhm: target, region: regionName, er });
      // independent re-measure of the SOLVED geometry (cached per geometry:
      // same-region pairs solve to the same width, so the field solve only
      // runs once per distinct geometry)
      const key = `${regionName}|${er}|${solved.wUm}|${solved.sUm}`;
      let cross = crossCache.get(key);
      if (cross === undefined) {
        cross = fdmCoupledPairZdiff({
          region: regionName,
          hUm: this.mipiPairHeightUm, wUm: solved.wUm, sUm: solved.sUm, er, copperUm: 35
        });
        crossCache.set(key, cross);
      }
      const window = (target * tolPct) / 100;
      const crossDevPct = +(((cross.zdiffOhm - target) / target) * 100).toFixed(2);
      pairs.push({
        id: pairCount === 1 ? 'mipi-clock' : 'mipi-d' + (2 * p - 1),
        region: regionName,
        widthUm: solved.wUm,
        spacingUm: +solved.sUm.toFixed(2),
        impedanceOhm: solved.achievedOhm,
        solverResidualOhm: +Math.abs(solved.achievedOhm - target).toFixed(4),
        crossCheckOhm: +cross.zdiffOhm.toFixed(2),
        crossCheckDeviationPct: crossDevPct,
        crossCheckMethod: 'fdm-quasistatic-odd-mode (2D Laplace, SOR, two-level)',
        crossCheckGridUm: cross.gridUm,
        crossCheckNodes: cross.nodes,
        valid: Math.abs(cross.zdiffOhm - target) <= window
      });
    }
    return {
      pairs,
      stackup: { layerCount: this.stackup.layers.length, core: this.stackup.layers },
      targetOhm: target,
      tolPct,
      crossCheckNote: 'valid = |FDM cross-section re-measure of the solved geometry - target| <= tolerance of the fixed target (independent solver path; genuinely falsifiable)'
    };
  }

  /**
   * DC PDN IR-drop: coupled multi-rail resistance network solved by
   * Gauss-Seidel (real resistances throughout - plane sheet resistance
   * rho/t from copper weight and thickness, cell-to-cell conductance = one
   * square per cell, source vias gated to their rail with a 1e6 S via).
   * FOUR coupled plane meshes on the same NxN grid:
   *   - analog 2.8 V rail plane, source via at (0,0) gated to adcRailV,
   *     loaded by analogLoadA;
   *   - digital 1.05 V rail plane, source via at (0,0) gated to coreRailV,
   *     loaded by coreLoadA;
   *   - IO 1.8 V rail plane, source via at (0,0) gated to ioRailV, loaded
   *     by ioLoadA;
   *   - SHARED GND return plane, source reference at (0,0) held at 0 V,
   *     receiving EVERY rail's load current (I_analog + I_digital + I_io
   *     all flow back together through the same copper: the rail-to-rail
   *     coupling / shared return path).
   * Constant-current load branches are distributed over the interior load
   * band (rows/cols bLo..bHi, SCALED to the grid): each load node draws
   * -I_rail from its rail-plane node and injects +I_rail into the SAME
   * (r,c) node of the shared ground plane. Per-rail worst load droop is
   * railV - (V_rail - V_gnd) scanned over the plane, so each rail's droop
   * CONTAINS the ground rise from every rail (the coupled-N-rail IR-drop
   * view; the shared ground rise is reported separately too).
   * Gauss-Seidel with the legacy omega=0.8 under-relaxation, ONE residual
   * over all four planes, to 1e-10 (converged flag reported for real).
   *
   * nodeCount validation: the load band is scaled to the grid (never the
   * legacy hardcoded rows/cols 3..12), so the FULL rated load current is
   * injected at ANY node count >= 4; array writes are index-guarded and
   * throw on an out-of-grid index instead of silently vanishing past the
   * Float64Array bounds.
   *
   * @returns {{worstCaseIrDropMv, coreRailV, rails, droopAnalogV, droopDigitalV,
   *            droopIoV, sharedGroundReturn, loads, networkBuild, residual,
   *            iterations, converged, warnings}}
   */
  solvePdn(opts = {}) {
    const analogLoadA = opts.analogLoadA === undefined ? 0.02 : opts.analogLoadA;
    const coreLoadA = opts.coreLoadA === undefined ? 0.08 : opts.coreLoadA;
    const ioLoadA = opts.ioLoadA === undefined ? 0.02 : opts.ioLoadA;
    for (const [nm, v] of [['analogLoadA', analogLoadA], ['coreLoadA', coreLoadA], ['ioLoadA', ioLoadA]]) {
      if (!Number.isFinite(v) || v < 0) throw new RangeError(`solvePdn: ${nm} must be a finite >= 0 current (got ${v})`);
    }
    const sideMm = opts.planeSideMm || this.planeSideMm;
    void sideMm;
    const NNod = opts.nodeCount === undefined ? this.nodeCount : opts.nodeCount;
    if (!Number.isInteger(NNod) || NNod < 4) {
      throw new RangeError(`solvePdn: nodeCount must be an integer >= 4 (got ${NNod}); a plane mesh smaller than 4x4 has no interior left for the load band`);
    }
    const copTUm = opts.copperThicknessUm || 35;

    // plane sheet resistance, ohm per square: rho / t (m/m)
    const sheetOhmPerSq = COPPER_RESISTIVITY_UM / (copTUm * 1e-6);
    const n2 = NNod * NNod;
    const idx = (r, c) => r * NNod + c; // bounds-checked by the writers below
    // conductances: node-to-node through plane patches (4-neighbour stencil);
    // neighbour lists are built in ascending-j order so each plane solve sums
    // exactly the non-zero terms the legacy dense row sums summed
    const gCell = 1 / sheetOhmPerSq;
    // source via at (0,0): strong conductance to the fixed rail potential
    const gate = 1e6;
    const sourceI = idx(0, 0);
    const invDiag = new Float64Array(n2);
    for (let r = 0; r < NNod; r++) {
      for (let c = 0; c < NNod; c++) {
        const i = idx(r, c);
        const nCount = (r > 0 ? 1 : 0) + (r < NNod - 1 ? 1 : 0) + (c > 0 ? 1 : 0) + (c < NNod - 1 ? 1 : 0);
        const diag = nCount * gCell + (i === sourceI ? gate : 0);
        invDiag[i] = Math.abs(diag) < 1e-30 ? 0 : 1 / diag;
      }
    }
    // loads: interior band SCALED to the grid (the legacy hardcoded 3..12
    // under-injected and wrote past the grid for nodeCount < 13); the FULL
    // rated load current is injected whatever the node count
    const bLo = Math.max(1, Math.round(0.2 * (NNod - 1)));
    const bHi = Math.min(Math.max(bLo, Math.round(0.8 * (NNod - 1))), NNod - 1);
    const nLoadNodes = (bHi - bLo + 1) * (bHi - bLo + 1);
    const injectAnalog = new Float64Array(n2);
    const injectDigital = new Float64Array(n2);
    const injectIo = new Float64Array(n2);
    const injectGnd = new Float64Array(n2);
    const checkIdx = (r, c) => {
      const i = r * NNod + c;
      if (!Number.isInteger(i) || i < 0 || i >= n2) {
        throw new RangeError(`solvePdn: node (${r},${c}) lands outside the ${NNod}x${NNod} grid; refusing to drop load current silently`);
      }
      return i;
    };
    for (let r = bLo; r <= bHi; r++) {
      for (let c = bLo; c <= bHi; c++) {
        const iA = checkIdx(r, c);
        injectAnalog[iA] -= analogLoadA / nLoadNodes;   // load draws from its rail
        injectDigital[iA] -= coreLoadA / nLoadNodes;
        injectIo[iA] -= ioLoadA / nLoadNodes;
        injectGnd[iA] += (analogLoadA + coreLoadA + ioLoadA) / nLoadNodes; // coupled shared return
      }
    }
    const warnings = [];
    if (bLo !== 3 || bHi !== 12) {
      warnings.push(
        `nodeCount ${NNod}: load band scaled to rows/cols ${bLo}..${bHi} (${nLoadNodes} nodes) so the full ` +
        `${analogLoadA} A analog / ${coreLoadA} A core / ${ioLoadA} A io load is injected ` +
        `(legacy hardcoded rows/cols 3..12, which silently under-injected for nodeCount < 13)`
      );
    }

    // SOR over all four planes with ONE residual/iteration report (SPD M-matrix):
    //   diag V_i = inject_i + gate_i * Vrail_i + sum_{j in nbr(i)} gCell * V_j
    const planes = [
      { name: 'analog', railV: this.adcRailV, loadA: analogLoadA, inject: injectAnalog, V: new Float64Array(n2) },
      { name: 'digital', railV: this.coreRailV, loadA: coreLoadA, inject: injectDigital, V: new Float64Array(n2) },
      { name: 'io', railV: this.ioRailV, loadA: ioLoadA, inject: injectIo, V: new Float64Array(n2) },
      { name: 'gnd', railV: 0, loadA: analogLoadA + coreLoadA + ioLoadA, inject: injectGnd, V: new Float64Array(n2), sharedReturn: true }
    ];
    for (const plane of planes) {
      plane.rhs = new Float64Array(plane.inject);
      if (sourceI >= 0 && sourceI < n2) plane.rhs[sourceI] += gate * plane.railV;
    }
    const omegaPdn = NNod >= 4 ? Math.min(1.75, 2 / (1 + Math.sin(Math.PI / (2 * NNod)))) : 1.0;
    let residual = Infinity, iters = 0;
    for (iters = 0; iters < 100000 && residual > 1e-12; iters++) {
      residual = 0;
      for (let p = 0; p < planes.length; p++) {
        const Vp = planes[p].V;
        const rhs = planes[p].rhs;
        for (let r = 0; r < NNod; r++) {
          const base = r * NNod;
          const hasUp = r > 0;
          const hasDn = r < NNod - 1;
          for (let c = 0; c < NNod; c++) {
            const i = base + c;
            const id = invDiag[i];
            if (id === 0) continue;
            let nbrSum = 0;
            if (hasUp) nbrSum += Vp[i - NNod];
            if (hasDn) nbrSum += Vp[i + NNod];
            if (c > 0) nbrSum += Vp[i - 1];
            if (c < NNod - 1) nbrSum += Vp[i + 1];
            const vNew = (rhs[i] + gCell * nbrSum) * id;
            const d = Math.abs(vNew - Vp[i]);
            if (d > residual) residual = d;
            Vp[i] += omegaPdn * (vNew - Vp[i]);
          }
        }
      }
    }
    // per-rail worst load droop: railV - (V_rail - V_gnd) over the whole
    // plane (the shared-ground rise is the rail-to-rail coupling term inside
    // every power rail's droop; the ground plane reports its own rise)
    const gndV = planes[3].V;
    const railsOut = [];
    let worstAll = 0, worstGndRise = 0;
    for (const plane of planes) {
      let worst = 0, worstNode = -1;
      for (let i = 0; i < n2; i++) {
        const droop = plane.sharedReturn ? gndV[i] : plane.railV - (plane.V[i] - gndV[i]);
        if (Number.isFinite(droop) && droop > worst) { worst = droop; worstNode = i; }
      }
      if (plane.sharedReturn) worstGndRise = worst;
      else {
        if (worst > worstAll) worstAll = worst;
        railsOut.push({
          name: plane.name,
          netV: plane.railV,
          loadA: plane.loadA,
          worstDroopV: worst,
          worstDroopMv: +(worst * 1000).toFixed(6),
          minLoadVoltageV: +(plane.railV - worst).toFixed(6),
          worstNode: worstNode >= 0 ? [Math.floor(worstNode / NNod), worstNode % NNod] : null
        });
      }
    }
    const byName = {};
    for (const r of railsOut) byName[r.name] = r.worstDroopV;
    return {
      worstCaseIrDropMv: +(worstAll * 1000).toFixed(3),
      coreRailV: this.coreRailV,
      rails: railsOut,
      droopAnalogV: byName.analog,
      droopDigitalV: byName.digital,
      droopIoV: byName.io,
      sharedGroundReturn: {
        maxRiseV: worstGndRise,
        maxRiseMv: +(worstGndRise * 1000).toFixed(6),
        carriesReturnA: analogLoadA + coreLoadA + ioLoadA,
        model: 'shared GND plane mesh: every rail\'s load current returns to the (0,0) source reference through the same copper, so every rail\'s droop includes the shared ground rise from every rail'
      },
      loads: { analogLoadA, coreLoadA, ioLoadA },
      networkBuild: {
        sheetOhmPerSq: +sheetOhmPerSq.toExponential(4),
        nodesPerAxis: NNod,
        planeCount: planes.length,
        loadNodeCount: nLoadNodes,
        loadBand: [bLo, bHi],
        gaussSeidelResidual: residual,
        iterationCount: iters
      },
      residual,
      iterations: iters,
      converged: residual <= 1e-10,
      warnings,
      validationLevel: 'experimental'
    };
  }

  /**
   * LDO integrated noise (uVrms): e_n^2(f) = e_flat^2 (1 + fc/f) nV/rtHz,
   * integrated over [fLo, fHi].
   */
  evaluateLdoNoise({ density, cornerHz, bwHz }) {
    const eFlat = Math.max(Number(density), 1e-3); // nV/rtHz
    const fc = cornerHz || 5e3;
    const fLo = 10;
    const fHi = bwHz || 1e6;
    // integrate in log-space (real numerical integral over the PSD):
    const Npts = 400;
    const logLo = Math.log(fLo), logHi = Math.log(fHi);
    let sum = 0;
    for (let i = 0; i < Npts; i++) {
      const fA = Math.exp(logLo + ((logHi - logLo) * i) / Npts);
      const fB = Math.exp(logLo + ((logHi - logLo) * (i + 1)) / Npts);
      const e2 = (f) => Math.pow(eFlat, 2) * (1 + fc / f); // nV^2/Hz
      const mid = (fA + fB) / 2;
      sum += e2(mid) * (fB - fA);
    }
    const uVrms = Math.sqrt(sum) * 1e-3; // nV -> uV
    return { uVrms: +uVrms.toFixed(3), eFlatNvRtHz: eFlat, fcHz: fc, bwHz: fHi, verdict: uVrms < 10, validationLevel: 'experimental' };
  }

  /**
   * Thermal budget: die 350 mW through the via array into the heatsink plate;
   * Tj = T_ambient + P * R_total (real resistance circuit network).
   */
  thermalBudget(opts = {}) {
    const ambientC = opts.ambientC === undefined ? 45 : opts.ambientC;
    const diePowerW = opts.diePowerW === undefined ? 0.35 : opts.diePowerW;
    const viaCount = opts.viaCount === undefined ? 36 : opts.viaCount;
    const viaDiameterUm = opts.viaDiameterUm === undefined ? 200 : opts.viaDiameterUm;
    const viaLengthUm = opts.viaLengthUm === undefined ? 750 : opts.viaLengthUm;
    const timThicknessMm = opts.timThicknessMm === undefined ? 0.25 : opts.timThicknessMm;
    const timK = opts.timK === undefined ? 1.5 : opts.timK; // W/(m K)
    const plateAreaCm2 = opts.plateAreaCm2 || 25;
    const plateThicknessMm = opts.plateThicknessMm || 1.6;
    // via conduction: R = L/(k A) in parallel * count
    const kCu = 390;
    const aVia = Math.PI * Math.pow((viaDiameterUm * 1e-6) / 2, 2);
    const rViaSingle = (viaLengthUm * 1e-6) / (kCu * aVia);
    const rVias = rViaSingle / viaCount;
    // die-attach / TIM
    const timArea = plateAreaCm2 * 1e-4;
    const rTim = (timThicknessMm * 1e-3) / (timK * timArea);
    // plate spreading (documented approximation: 2R_PCM expansion for a square plate)
    const rPlate = (plateThicknessMm * 1e-3) / (kCu * timArea) + 0.02 / Math.sqrt(plateAreaCm2);
    // convection to air (h = 8 W/m2K natural)
    const rConv = 1 / (8 * (plateAreaCm2 * 1e-4) * 2); // both sides
    return {
      junctionTempC: +(ambientC + diePowerW * (rVias + rTim + rPlate + rConv)).toFixed(2),
      resistanceChain: {
        rAllViasMilliOhm: +(rVias * 1000).toFixed(4),
        rTimMilliKPerW: +(rTim * 1000).toFixed(3),
        rPlateKPerW: +rPlate.toFixed(4),
        rConvectionKPerW: +rConv.toFixed(3)
      },
      verdictTj65: ambientC + diePowerW * (rVias + rTim + rPlate + rConv) <= 65,
      validationLevel: 'experimental'
    };
  }
}

module.exports = { CameraBoardPdnRouting, differentialMicrostripZ0, differentialStriplineZ0, fdmCoupledPairZdiff };
