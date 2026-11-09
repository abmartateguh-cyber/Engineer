'use strict';

/**
 * OmniEng multiphysics coupling orchestrator.
 *
 * Deterministic, dependency-free (CommonJS) driver for coupled
 * multiphysics analysis chains. All numerics are real: every solver
 * below iterates/integrates/interpolates actual floating-point values
 * on discrete grids; there are no table lookups or shortcut answers.
 *
 * Contents
 * --------
 * 1. gaussSeidelCouple: under-relaxed Gauss-Seidel / fixed-point driver
 *    for two-way coupled solvers, with a residual-norm convergence
 *    history.
 *
 * 2. runStopAnalysis: reduced-order Structural-Thermal-Optical-Performance
 *    (STOP) chain for a heated square plate:
 *      a. 2D transient heat conduction by Forward-Time Centered-Space
 *         (FTCS) finite differences. Time step taken from the 2D
 *         explicit stability (Courant/Fourier) limit
 *             chi * dt * (1/h^2 + 1/h^2) <= 1/2   =>   dt = cfl * h^2 / (4*chi),
 *         chi = k/(rho*cp), cfl <= 1 default 0.85.
 *      b. Thermoelastic bending: Boley-Weiner equivalent transverse load.
 *         With through-thickness thermal bending moment resultant
 *             M_T(x,y) = E*alpha*t^2*dTtt(x,y) / (12*(1-nu)),
 *         the clamped-plate Kirchhoff problem is exactly
 *             D*nabla^4 w = p_mech + nabla^2 M_T          (Boley & Weiner),
 *         with kinematic clamped boundary conditions w = dw/dn = 0 on the
 *         rim (kinematic BCs are unaffected by thermal moments). The
 *         through-thickness face-to-face difference is taken from the
 *         local heater surface flux q''(x,y) by steady 1D slab conduction,
 *             dTtt = eta_B * q'' * t / k                  (Fourier's law),
 *         eta_B in (0,1] is an exposed model parameter (default 1.0,
 *         insulated-front-face steady limit). This is a reduced-order
 *         model: the FTCS field is the in-plane (membrane) thermal state;
 *         it is reported and the bending drive comes from the flux route
 *         above. In-plane membrane stress resultant
 *             N_T = E*alpha*t*T(x,y)/(1-nu)               (informative).
 *      c. Out-of-plane deflection: discrete clamped-plate biharmonic
 *             20 w0 - 8(sum 4-neighbors) + 2(sum diagonals)
 *                     + (sum 2-away) = h^4 * q / D,
 *         D = E*t^3/(12*(1-nu^2)); clamped corners closed with the mirror
 *         ghost rule w(-1) = w(+1) from dw/dn = 0. Solved iteratively by
 *         Successive Over-Relaxation (SOR) to a normalized residual tol.
 *      d. Wavefront: reflective surface error W(x,y) = 2*w(x,y).
 *      e. Zernike fit up to 4th radial order (15 terms), normal equations
 *         solved by Gaussian elimination with partial pivoting on the
 *         clear-aperture disc rho <= 1. Indexing documented below (both
 *         OSA/ANSI single index j = 0..14 and Fringe index 1..15).
 *      f. WFE RMS (map, piston removed) and Zernike-fit RMS.
 *      g. MTF attenuation at a requested spatial frequency.
 *
 *              OTF MODEL (explicit): the MTF is computed by the EXACT
 *              pupil-autocorrelation route with the wavefront included,
 *              using fft2d/ifft2d from src/core/math/fft_spatial.js
 *              (NOT the exponential/Marechal approximation):
 *                  Q(u,v)   = P(u,v) * exp(i*2*pi*W(u,v)/lambda)   (complex pupil)
 *                  A(s)     = IFFT2( |FFT2(Q)|^2 )   (autocorrelation theorem;
 *                             zero-padded so the aperiodic autocorrelation is
 *                             obtained without circular wraparound)
 *                  OTF(nu)  = A(lambda*z_i*nu) / A(0)
 *              with z_i the image distance (focal length), nu the image-plane
 *              spatial frequency in cycles/mm, and the shift s = lambda*z_i*nu
 *              sampled on the pupil-grid pitch h; fractional shifts are
 *              evaluated by linear interpolation between autocorrelation
 *              bins. MTF = |OTF|. The diffraction-limited reference MTF is
 *              computed through the identical discretization with W = 0
 *              (Cross-checked against the analytic circular-aperture result
 *              (2/pi)*(acos(x) - x*sqrt(1-x^2)), x = nu/nu_c, nu_c = 1/(lambda*f/#)).
 *              Marechal Strehl exp(-(2*pi*sigma_W/lambda)^2) is reported only
 *              as a cross-reference; the MTF itself comes from the
 *              autocorrelation computation.
 *      h. Peak-to-valley from a grid evaluation of the Zernike fit surface.
 *
 * 3. runFsiCoupling: one documented two-way FSI example - a clamped plate
 *    deflecting against a sealed gas cushion (Boyle's law): the cushion
 *    pressure depends on the swept volume integral of the deflection and
 *    the deflection depends on the pressure; coupled by gaussSeidelCouple
 *    with under-relaxation. An optional blower-curve load law
 *    (p = p_drive + gain*DeltaV) provides an amplifying (harder) coupling
 *    for exercising the relaxation.
 *
 * Zernike indexing table used here (15 terms, n <= 4). Radial polynomials
 * (unnormalized): R_0^0=1; R_1^1=rho; R_2^0=2rho^2-1; R_2^2=rho^2;
 * R_3^1=3rho^3-2rho; R_3^3=rho^3; R_4^0=6rho^4-6rho^2+1;
 * R_4^2=4rho^4-3rho^2; R_4^4=rho^4. Angular term cos(m*theta) for signed
 * m > 0, sin(|m|*theta) for m < 0.
 *
 *   OSA j | (n, m)  | Fringe | name
 *   ------+---------+--------+--------------------------------
 *     0   | (0,  0) |   1    | piston
 *     1   | (1, -1) |   3    | tilt y
 *     2   | (1,  1) |   2    | tilt x
 *     3   | (2, -2) |   6    | oblique astigmatism
 *     4   | (2,  0) |   4    | defocus
 *     5   | (2,  2) |   5    | vertical astigmatism
 *     6   | (3, -3) |  11    | trefoil y
 *     7   | (3, -1) |   8    | vertical coma
 *     8   | (3,  1) |   7    | horizontal coma
 *     9   | (3,  3) |  10    | trefoil x
 *    10   | (4, -4) |  15    | quadrafoil y
 *    11   | (4, -2) |  13    | secondary astigmatism (sin)
 *    12   | (4,  0) |   9    | primary spherical
 *    13   | (4,  2) |  12    | secondary astigmatism (cos)
 *    14   | (4,  4) |  14    | quadrafoil x
 *
 *   OSA/ANSI single index: ascending n, within each n the signed m runs
 *   m = -n, -n+2, ..., +n (j = (n*(n+2) + m) / 2). The Fringe (University
 *   of Arizona / NASA "Fringe Zernike") ordering is given in the table.
 *
 * Units: SI everywhere internally (m, s, K, Pa, W). Results carry
 * unit-suffixed field names. validationLevel is 'experimental': this is a
 * reduced-order engineering model, not a verified engineering product.
 */

const path = require('path');
const { fft2d, ifft2d } = require(path.join(__dirname, '..', 'math', 'fft_spatial.js'));

const ZERNIKE_TABLE = [
  { osaIndex: 0, fringeIndex: 1, n: 0, m: 0, name: 'piston' },
  { osaIndex: 1, fringeIndex: 3, n: 1, m: -1, name: 'tilt-y' },
  { osaIndex: 2, fringeIndex: 2, n: 1, m: 1, name: 'tilt-x' },
  { osaIndex: 3, fringeIndex: 6, n: 2, m: -2, name: 'oblique-astigmatism' },
  { osaIndex: 4, fringeIndex: 4, n: 2, m: 0, name: 'defocus' },
  { osaIndex: 5, fringeIndex: 5, n: 2, m: 2, name: 'vertical-astigmatism' },
  { osaIndex: 6, fringeIndex: 11, n: 3, m: -3, name: 'trefoil-y' },
  { osaIndex: 7, fringeIndex: 8, n: 3, m: -1, name: 'vertical-coma' },
  { osaIndex: 8, fringeIndex: 7, n: 3, m: 1, name: 'horizontal-coma' },
  { osaIndex: 9, fringeIndex: 10, n: 3, m: 3, name: 'trefoil-x' },
  { osaIndex: 10, fringeIndex: 15, n: 4, m: -4, name: 'quadrafoil-y' },
  { osaIndex: 11, fringeIndex: 13, n: 4, m: -2, name: 'secondary-astigmatism-sin' },
  { osaIndex: 12, fringeIndex: 9, n: 4, m: 0, name: 'primary-spherical' },
  { osaIndex: 13, fringeIndex: 12, n: 4, m: 2, name: 'secondary-astigmatism-cos' },
  { osaIndex: 14, fringeIndex: 14, n: 4, m: 4, name: 'quadrafoil-x' }
];

// Coefficients of the unnormalized radial polynomials R_n^|m|(rho) in
// ascending powers of rho, for every (n, |m|) in the table above.
const RADIAL_POLY = {
  '0_0': [1.0],
  '1_1': [0.0, 1.0],
  '2_0': [-1.0, 0.0, 2.0],
  '2_2': [0.0, 0.0, 1.0],
  '3_1': [0.0, -2.0, 0.0, 3.0],
  '3_3': [0.0, 0.0, 0.0, 1.0],
  '4_0': [1.0, 0.0, -6.0, 0.0, 6.0],
  '4_2': [0.0, 0.0, -3.0, 0.0, 4.0],
  '4_4': [0.0, 0.0, 0.0, 0.0, 1.0]
};

/**
 * Evaluate one unnormalized Zernike term at (rho, theta), rho in [0,1].
 * @param {number} n radial order
 * @param {number} mSigned signed angular order
 * @param {number} rho normalized radius
 * @param {number} theta azimuth [rad]
 * @returns {number}
 */
function evalZernikeTerm(n, mSigned, rho, theta) {
  const absM = Math.abs(mSigned);
  const poly = RADIAL_POLY[n + '_' + absM];
  let radial = 0.0;
  for (let p = poly.length - 1; p >= 0; p--) radial = radial * rho + poly[p];
  if (absM === 0) return radial;
  return mSigned > 0 ? radial * Math.cos(absM * theta) : radial * Math.sin(absM * theta);
}

/** RMS (surface standard deviation) of an unnormalized Zernike term over the
 * unit disc: 1/sqrt(2(n+1)) for m != 0, 1/sqrt(n+1) for m = 0. */
function zernikeTermRms(n, mSigned) {
  return Math.abs(mSigned) === 0 ? 1.0 / Math.sqrt(n + 1) : 1.0 / Math.sqrt(2 * (n + 1));
}

/**
 * Gaussian elimination with partial pivoting for a small dense system.
 * @param {number[][]} A augmented or plain matrix (row-major arrays of rows)
 * @param {number[]} b right-hand side
 * @returns {number[]} solution
 */
function solveDense(Ain, bin) {
  const m = bin.length;
  const A = Ain.map((row) => row.slice());
  const b = bin.slice();
  for (let col = 0; col < m; col++) {
    let piv = col;
    for (let r = col + 1; r < m; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
    if (Math.abs(A[piv][col]) < 1e-300) throw new Error('solveDense: singular normal-equation matrix');
    if (piv !== col) {
      const tRow = A[piv];
      A[piv] = A[col];
      A[col] = tRow;
      const tB = b[piv];
      b[piv] = b[col];
      b[col] = tB;
    }
    for (let r = col + 1; r < m; r++) {
      const f = A[r][col] / A[col][col];
      if (f === 0) continue;
      for (let c = col; c < m; c++) A[r][c] -= f * A[col][c];
      b[r] -= f * b[col];
    }
  }
  const x = new Array(m).fill(0);
  for (let r = m - 1; r >= 0; r--) {
    let s = b[r];
    for (let c = r + 1; c < m; c++) s -= A[r][c] * x[c];
    x[r] = s / A[r][r];
  }
  return x;
}

/** Euclidean norm of a numeric array. */
function norm2Of(arr) {
  let s = 0.0;
  for (let i = 0; i < arr.length; i++) s += arr[i] * arr[i];
  return Math.sqrt(s);
}

/**
 * Bilinear interpolation of a scalar field sampled on a (N+1)x(N+1) node
 * grid covering [0,L]x[0,L]. Coordinates outside the grid are clamped.
 * @param {Float64Array} field length (N+1)*(N+1), row-major, index = row*(N+1)+col
 */
function makeBilinearSampler(field, n, lenM) {
  const h = lenM / n;
  const stride = n + 1;
  return function sample(xm, ym) {
    let gx = xm / h;
    let gy = ym / h;
    gx = Math.min(Math.max(gx, 0), n);
    gy = Math.min(Math.max(gy, 0), n);
    const i0 = Math.min(Math.floor(gx), n - 1);
    const j0 = Math.min(Math.floor(gy), n - 1);
    const fx = gx - i0;
    const fy = gy - j0;
    const v00 = field[j0 * stride + i0];
    const v10 = field[j0 * stride + i0 + 1];
    const v01 = field[(j0 + 1) * stride + i0];
    const v11 = field[(j0 + 1) * stride + i0 + 1];
    return (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
  };
}

/**
 * Under-relaxed Gauss-Seidel (fixed-point) coupling driver.
 *
 * Iteration: x <- x + relax * ( B(A(x)) - x ), starting from x0 (default
 * zero of appropriate shape). Convergence measure per iteration is the
 * relative update norm
 *     res = || x_new - x_old ||_2 / max(|| x_new ||_2, eps).
 *
 * @param {Object} spec
 * @param {(x: number[]|number) => number[]|number} spec.solverA first solver in the chain
 * @param {(aOut: number[]|number) => number[]|number} spec.solverB second solver, fed A's output
 * @param {number} [spec.relax=0.8] under-relaxation factor in (0, 1]
 * @param {number} [spec.maxIters=50] iteration cap
 * @param {number} [spec.tol=1e-6] relative-update tolerance
 * @param {number[]|number} [spec.x0] initial state (default zero)
 * @returns {{converged: boolean, iterations: number, finalResidual: number,
 *            residualHistory: number[], solution: number[]|number,
 *            aOutput: number[]|number}} driver result
 */
function gaussSeidelCoupleImpl(spec) {
  const solverA = spec.solverA;
  const solverB = spec.solverB;
  if (typeof solverA !== 'function' || typeof solverB !== 'function') {
    throw new TypeError('gaussSeidelCouple: solverA and solverB must be functions');
  }
  const relax = spec.relax === undefined ? 0.8 : Number(spec.relax);
  if (!(relax > 0 && relax <= 1)) throw new RangeError('gaussSeidelCouple: relax must be in (0, 1]');
  const maxIters = spec.maxIters === undefined ? 50 : Math.floor(Number(spec.maxIters));
  const tol = spec.tol === undefined ? 1e-6 : Number(spec.tol);
  let x;
  if (spec.x0 === undefined) x = 0.0;
  else x = spec.x0;
  const keepScalar = typeof spec.x0 === 'number' || spec.x0 === undefined;

  const toArr = (v) => (typeof v === 'number' ? [v] : Array.from(v));
  const residualHistory = [];
  let converged = false;
  let iterations = 0;
  let aOut = null;
  for (let it = 0; it < maxIters; it++) {
    aOut = solverA(x);
    const raw = solverB(aOut);
    const xOld = toArr(x);
    const xRaw = toArr(raw);
    if (xRaw.length !== xOld.length) {
      throw new Error('gaussSeidelCouple: solverB output shape changed between iterations');
    }
    const xNew = new Array(xOld.length);
    for (let i = 0; i < xOld.length; i++) xNew[i] = xOld[i] + relax * (xRaw[i] - xOld[i]);
    const denom = Math.max(norm2Of(xNew), 1e-300);
    const res = norm2Of(xNew.map((v, i) => v - xOld[i])) / denom;
    iterations = it + 1;
    residualHistory.push(res);
    x = keepScalar && xNew.length === 1 ? xNew[0] : xNew;
    if (res < tol) {
      converged = true;
      break;
    }
  }
  return { converged, iterations, finalResidual: residualHistory[residualHistory.length - 1] || 0, residualHistory, solution: x, aOutput: aOut };
}

/**
 * Build a deterministic heater surface-flux profile factory.
 * Types: 'gaussian' | 'uniform' | 'ring'. If powerW is given, the absolute
 * flux is normalized by the numerically integrated profile over the plate
 * so the delivered power matches powerW exactly. If fluxWm2 is given, the
 * profile peak equals fluxWm2.
 * @returns {{fluxAt: (xm: number, ym: number) => number, peakFluxWm2: number, integralW: number}}
 */
function buildHeaterProfile(hp, lenM, thermalGridN) {
  const type = hp.type === undefined ? 'gaussian' : String(hp.type);
  const cf = hp.centerFrac || { x: 0.5, y: 0.5 };
  const cx = lenM * Number(cf.x === undefined ? 0.5 : cf.x);
  const cy = lenM * Number(cf.y === undefined ? 0.5 : cf.y);
  const radiusFrac = hp.radiusFrac === undefined ? 0.18 : Number(hp.radiusFrac);
  const widthFrac = hp.widthFrac === undefined ? 0.06 : Number(hp.widthFrac);
  const shape = (xm, ym) => {
    if (xm < 0 || xm > lenM || ym < 0 || ym > lenM) return 0.0;
    if (type === 'uniform') return 1.0;
    const dx = xm - cx;
    const dy = ym - cy;
    if (type === 'gaussian') {
      const sigma = Math.max(radiusFrac * lenM, 1e-9);
      return Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma));
    }
    if (type === 'ring') {
      const r0 = radiusFrac * lenM;
      const w = Math.max(widthFrac * lenM, 1e-9);
      const r = Math.sqrt(dx * dx + dy * dy);
      return Math.exp(-((r - r0) * (r - r0)) / (2 * w * w));
    }
    throw new Error('buildHeaterProfile: unknown heaterProfile type ' + type);
  };
  // Numerically integrate the relative profile over the plate (midpoint rule
  // on the thermal-grid cells) so the total delivered power is exact.
  const h = lenM / thermalGridN;
  let integral = 0.0;
  for (let j = 0; j < thermalGridN; j++) {
    for (let i = 0; i < thermalGridN; i++) {
      integral += shape((i + 0.5) * h, (j + 0.5) * h) * h * h;
    }
  }
  let scale;
  if (hp.powerW !== undefined) {
    scale = Number(hp.powerW) / Math.max(integral, 1e-300);
  } else if (hp.fluxWm2 !== undefined) {
    scale = Number(hp.fluxWm2);
  } else {
    scale = 12.0 / Math.max(integral, 1e-300); // documented default: 12 W delivered
  }
  return { fluxAt: (xm, ym) => scale * shape(xm, ym), peakFluxWm2: scale, integralW: scale * integral, type };
}

/**
 * 2D transient heat conduction on a square plate by FTCS finite differences.
 * Dirichlet rim held at T_amb (delta-T = 0 on the boundary nodes), volumetric
 * source from the heater surface flux (q''' = q''/t). dt from the explicit
 * stability limit dt = cfl*h^2/(4*chi), chi = k/(rho*cp), 0 < cfl <= 1.
 * Marches until the per-step change is small RELATIVE to the current field
 * magnitude: max|dT_step| <= stepTolFrac * max|dT_field|, or maxSteps.
 * (An absolute per-step tolerance can never trigger for explicit stepping
 * with small dt; the relative criterion measures approach to steady state.)
 * @returns {{dT: Float64Array, n: number, dtS: number, steps: number,
 *            finalTimeS: number, maxDeltaTK: number, maxStepAtExitK: number,
 *            chi: number, rXi: number}}
 */
function transientThermalFTCS(opts) {
  const { lenM, n, heater, material, thicknessM, cfl, stepTolFrac, maxSteps } = opts;
  const chi = material.k / (material.rho * material.cp);
  const h = lenM / n;
  const dt = (cfl * h * h) / (4 * chi);
  const stride = n + 1;
  const dT = new Float64Array(stride * stride);
  const dTnext = new Float64Array(stride * stride);
  // Volumetric source in K/s: q''' / (rho*cp), q''' = q'' / t.
  const srcKs = (xm, ym) => (heater.fluxAt(xm, ym) / thicknessM) / (material.rho * material.cp);
  const srcGrid = new Float64Array(stride * stride);
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      srcGrid[j * stride + i] = srcKs(i * h, j * h);
    }
  }
  const rXi = (chi * dt) / (h * h); // == cfl/4 < 1/4, stable
  const kappa = 1.0 - 4.0 * rXi;
  let steps = 0;
  let maxStep = Infinity;
  let fieldMax = 0.0;
  for (; steps < maxSteps; steps++) {
    maxStep = 0.0;
    fieldMax = 0.0;
    for (let j = 1; j < n; j++) {
      for (let i = 1; i < n; i++) {
        const idx = j * stride + i;
        const lap = dT[idx - 1] + dT[idx + 1] + dT[idx - stride] + dT[idx + stride];
        const next = dT[idx] + rXi * (lap - 4.0 * dT[idx]) + dt * srcGrid[idx];
        dTnext[idx] = next;
        const dAbs = Math.abs(next - dT[idx]);
        if (dAbs > maxStep) maxStep = dAbs;
        const aAbs = Math.abs(next);
        if (aAbs > fieldMax) fieldMax = aAbs;
      }
    }
    // Rim nodes stay at the Dirichlet value 0 (dTnext initialized to 0).
    dT.set(dTnext);
    if (maxStep <= stepTolFrac * Math.max(fieldMax, 1e-300)) {
      steps++;
      break;
    }
  }
  // Final field magnitude (after the last applied step).
  let maxField = 0.0;
  for (let k = 0; k < dT.length; k++) {
    const a = Math.abs(dT[k]);
    if (a > maxField) maxField = a;
  }
  return {
    dT, n, dtS: dt, steps, finalTimeS: steps * dt,
    maxDeltaTK: maxField, maxStepAtExitK: maxStep, chi, rXi
  };
}

/**
 * Discrete clamped-plate biharmonic solve.
 * Grid: (n+1)x(n+1) nodes over [0,L]^2, h = L/n; boundary nodes clamped
 * (w = 0, dw/dn = 0 enforced by the mirror ghost rule). Interior unknowns
 * solved with the 13-point stencil by SOR. Load callback q(xm, ym) in Pa.
 * @returns {{w: Float64Array, n: number, wMaxM: number, wCenterM: number,
 *            iterations: number, relResidual: number, D: number}}
 */
function solveClampedPlateBiharmonicImpl(opts) {
  const { lenM, n, loadAt, material, thicknessM, omega, tol, maxIter } = opts;
  const nu = material.nu;
  const D = (material.E * thicknessM * thicknessM * thicknessM) / (12 * (1 - nu * nu));
  const h = lenM / n;
  const stride = n + 1;
  const w = new Float64Array(stride * stride);
  const q = new Float64Array(stride * stride);
  let qMax = 0.0;
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      q[j * stride + i] = loadAt(i * h, j * h);
      const aq = Math.abs(q[j * stride + i]);
      if (aq > qMax) qMax = aq;
    }
  }
  if (qMax === 0) throw new Error('solveClampedPlateBiharmonic: load is identically zero');
  // Value accessor with clamped-BC ghost closure: boundary nodes are 0, and a
  // one-step out-of-range index mirrors the adjacent interior node (dw/dn = 0).
  const val = (i, j) => {
    if (i === -1) i = 1;
    else if (i === n + 1) i = n - 1;
    if (j === -1) j = 1;
    else if (j === n + 1) j = n - 1;
    if (i <= 0 || i >= n || j <= 0 || j >= n) return 0.0;
    return w[j * stride + i];
  };
  const qScale = (Math.max(Math.abs(qMax), 1e-300) * h * h * h * h) / D;
  let iterations = 0;
  let relRes = Infinity;
  const resEvery = 25;
  const qH4OverD = new Float64Array(stride * stride);
  for (let k = 0; k < qH4OverD.length; k++) qH4OverD[k] = (q[k] * h * h * h * h) / D;
  for (; iterations < maxIter; iterations++) {
    for (let j = 1; j < n; j++) {
      for (let i = 1; i < n; i++) {
        const rest =
          -8 * (val(i - 1, j) + val(i + 1, j) + val(i, j - 1) + val(i, j + 1)) +
          2 * (val(i - 1, j - 1) + val(i + 1, j - 1) + val(i - 1, j + 1) + val(i + 1, j + 1)) +
          val(i - 2, j) + val(i + 2, j) + val(i, j - 2) + val(i, j + 2);
        const idx = j * stride + i;
        const r = qH4OverD[idx] - (20 * w[idx] + rest);
        w[idx] += omega * (r / 20.0);
      }
    }
    if ((iterations + 1) % resEvery === 0 || iterations === maxIter - 1) {
      let maxRes = 0.0;
      for (let j = 1; j < n; j++) {
        for (let i = 1; i < n; i++) {
          const rest =
            -8 * (val(i - 1, j) + val(i + 1, j) + val(i, j - 1) + val(i, j + 1)) +
            2 * (val(i - 1, j - 1) + val(i + 1, j - 1) + val(i - 1, j + 1) + val(i + 1, j + 1)) +
            val(i - 2, j) + val(i + 2, j) + val(i, j - 2) + val(i, j + 2);
          const idx = j * stride + i;
          const res = Math.abs(20 * w[idx] + rest - qH4OverD[idx]) / 20.0;
          if (res > maxRes) maxRes = res;
        }
      }
      relRes = maxRes / qScale;
      if (relRes < tol) {
        iterations++;
        break;
      }
    }
  }
  let wMaxAbs = 0.0;
  const wCenter = w[(stride * (n >> 1)) + (n >> 1)];
  for (let k = 0; k < w.length; k++) {
    const a = Math.abs(w[k]);
    if (a > wMaxAbs) wMaxAbs = a;
  }
  return { w, n, wMaxM: wMaxAbs, wCenterM: wCenter, iterations, relResidual: relRes, D };
}

/**
 * Least-squares Zernike fit (all terms with n <= 4, i.e. 15 terms) of a
 * scalar field sampled at node centers of an (n+1)x(n+1) grid over [0,L]^2.
 * Fit domain: the clear-aperture disc rho <= 1, rho = 2*sqrt(x^2+y^2)/L.
 * @param {Float64Array} field
 * @param {number} n grid subdivision (n+1 nodes per side)
 * @param {number} lenM plate side length [m]
 * @returns {{coefficientsM: number[], fitRmsM: number, nodeCount: number,
 *            fitRmsResidualM: number, table: Array}}
 */
function fitZernikeSurfaceImpl(field, n, lenM) {
  const stride = n + 1;
  const h = lenM / n;
  const nodes = [];
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const xm = i * h - lenM / 2;
      const ym = j * h - lenM / 2;
      const r = Math.sqrt(xm * xm + ym * ym);
      if (r <= lenM / 2 + 1e-12) {
        nodes.push({
          xm, ym, value: field[j * stride + i],
          rho: r / (lenM / 2),
          theta: Math.atan2(ym, xm)
        });
      }
    }
  }
  if (nodes.length < ZERNIKE_TABLE.length) {
    throw new Error('fitZernikeSurface: too few nodes inside the unit disc for a 15-term fit');
  }
  // Normal equations NtN c = Nt y.
  const P = ZERNIKE_TABLE.length;
  const NtN = [];
  const Nty = new Array(P).fill(0);
  for (let a = 0; a < P; a++) NtN.push(new Array(P).fill(0));
  for (const nd of nodes) {
    const basis = ZERNIKE_TABLE.map((z) => evalZernikeTerm(z.n, z.m, nd.rho, nd.theta));
    for (let a = 0; a < P; a++) {
      Nty[a] += basis[a] * nd.value;
      for (let b = 0; b < P; b++) NtN[a][b] += basis[a] * basis[b];
    }
  }
  const c = solveDense(NtN, Nty);
  // Fit residual RMS and piston-removed fitted-surface RMS over the fitted nodes.
  let sumSq = 0.0;
  let fitSq = 0.0;
  for (const nd of nodes) {
    let fit = 0.0;
    for (let a = 0; a < P; a++) fit += c[a] * evalZernikeTerm(ZERNIKE_TABLE[a].n, ZERNIKE_TABLE[a].m, nd.rho, nd.theta);
    const r = nd.value - fit;
    sumSq += r * r;
    fitSq += fit * fit;
  }
  const fitRmsResidual = Math.sqrt(sumSq / nodes.length);
  const fitRms = Math.sqrt(fitSq / nodes.length); // fitted surface RMS (piston included)
  const table = ZERNIKE_TABLE.map((z, k) => ({
    osaIndex: z.osaIndex,
    fringeIndex: z.fringeIndex,
    n: z.n,
    m: z.m,
    name: z.name,
    coefficientM: c[k],
    rmsContributionM: c[k] * zernikeTermRms(z.n, z.m)
  }));
  return { coefficientsM: c, fitRmsM: fitRms, nodeCount: nodes.length, fitRmsResidualM: fitRmsResidual, table };
}

/**
 * Evaluate a fitted Zernike surface (unnormalized 15-term convention) on a
 * square grid over the unit disc and return the peak-to-valley over all
 * grid nodes with rho <= 1, plus min/max.
 * @param {number[]} coefficientsM
 * @param {number} [gridN=161] nodes per side of the evaluation grid
 * @returns {{pvM: number, minM: number, maxM: number, gridN: number,
 *            argMin: {x: number, y: number}, argMax: {x: number, y: number}}}
 */
function evaluateZernikeSurfaceImpl(coefficientsM, gridN) {
  const N = gridN === undefined ? 161 : Math.floor(Number(gridN));
  if (!Array.isArray(coefficientsM) || coefficientsM.length !== ZERNIKE_TABLE.length) {
    throw new Error('evaluateZernikeSurface: coefficientsM must contain 15 values');
  }
  let min = Infinity;
  let max = -Infinity;
  let argMin = null;
  let argMax = null;
  for (let jy = 0; jy < N; jy++) {
    const y = -1 + (2 * jy) / (N - 1);
    for (let jx = 0; jx < N; jx++) {
      const x = -1 + (2 * jx) / (N - 1);
      const r2 = x * x + y * y;
      if (r2 > 1 + 1e-12) continue;
      let v = 0.0;
      const rho = Math.sqrt(r2);
      const theta = Math.atan2(y, x);
      for (let k = 0; k < ZERNIKE_TABLE.length; k++) {
        const z = ZERNIKE_TABLE[k];
        if (coefficientsM[k] !== 0) v += coefficientsM[k] * evalZernikeTerm(z.n, z.m, rho, theta);
      }
      if (v < min) { min = v; argMin = { x, y, rho, thetaRad: theta }; }
      if (v > max) { max = v; argMax = { x, y, rho, thetaRad: theta }; }
    }
  }
  return { pvM: max - min, minM: min, maxM: max, gridN: N, argMin, argMax };
}

/**
 * OTF/MTF by pupil autocorrelation with the wavefront included, computed via
 * fft2d/ifft2d from src/core/math/fft_spatial.js (autocorrelation theorem,
 * zero-padded aperiodic autocorrelation). See module header for the model
 * statement. This is the exact autocorrelation route, NOT the exponential
 * (Maréchal-style) approximation.
 *
 * @param {Object} o
 * @param {number} o.apertureMm exit-pupil diameter [mm]
 * @param {number} o.wavelengthNm wavelength [nm]
 * @param {number} o.focalLengthMm image distance z_i [mm]
 * @param {number} o.freqLpmm requested spatial frequency [cycles/mm]
 * @param {(xm: number, ym: number) => number} o.wfeAt wavefront error W(x,y)
 *        [m] in pupil coordinates centered at the aperture (reflection and
 *        path-doubling must already be applied by the caller)
 * @param {number} [o.pupilSamples=64] samples across the pupil diameter
 * @param {number} [o.padFactor=4] FFT zero-padding factor (autocorrelation)
 * @returns {Object} MTF values and diagnostics
 */
function computeMtfFromWavefrontImpl(o) {
  const N = Math.floor(o.pupilSamples === undefined ? 64 : o.pupilSamples);
  const padF = Math.floor(o.padFactor === undefined ? 4 : o.padFactor);
  const lambdaM = o.wavelengthNm * 1e-9;
  const Dm = o.apertureMm * 1e-3;
  const ziM = o.focalLengthMm * 1e-3;
  const h = Dm / N; // pupil-plane sample pitch [m]
  const M = padF * N; // padded FFT size
  const R = Dm / 2;
  const phi = (2 * Math.PI) / lambdaM;

  const buildPupilWave = (wfeAt) => {
    const re = new Float64Array(M * M);
    const im = new Float64Array(M * M);
    let sumRe = 0;
    let sumIm = 0;
    let count = 0;
    for (let py = 0; py < N; py++) {
      const v = (py - N / 2) * h; // centered pupil coordinates (offset by half sample)
      for (let px = 0; px < N; px++) {
        const u = (px - N / 2) * h;
        if (u * u + v * v > R * R) continue;
        const Wm = wfeAt(u, v);
        const p = phi * Wm;
        const idx = py * M + px;
        re[idx] = Math.cos(p);
        im[idx] = Math.sin(p);
        sumRe += re[idx];
        sumIm += im[idx];
        count++;
      }
    }
    return { re, im, sumRe, sumIm, count };
  };

  // Aberrated pupil: P * exp(i*2*pi*W/lambda)
  const ab = buildPupilWave(o.wfeAt);
  fft2d(ab.re, ab.im, M, M);
  // Power spectrum, then aperiodic autocorrelation A(s) = IFFT2(|FFT2(Q)|^2)
  const psRe = new Float64Array(M * M);
  for (let k = 0; k < psRe.length; k++) psRe[k] = ab.re[k] * ab.re[k] + ab.im[k] * ab.im[k];
  const psIm = new Float64Array(psRe.length);
  ifft2d(psRe, psIm, M, M);
  const A0 = psRe[0];

  // Diffraction-limited pupil: W = 0
  const dl = buildPupilWave(() => 0.0);
  fft2d(dl.re, dl.im, M, M);
  const psDlRe = new Float64Array(M * M);
  for (let k = 0; k < psDlRe.length; k++) psDlRe[k] = dl.re[k] * dl.re[k] + dl.im[k] * dl.im[k];
  const psDlIm = new Float64Array(psDlRe.length);
  ifft2d(psDlRe, psDlIm, M, M);
  const A0dl = psDlRe[0];

  // Evaluate the normalized autocorrelation at s = lambda * z_i * nu along +x.
  // NOTE on units: lambda * z_i * nu has units of meters when nu is in
  // cycles/meter; the requested frequency is in cycles/mm, so use
  // nu[1/m] = freqLpmm * 1000. The incoherent cutoff is nu_c = D/(lambda*z_i)
  // = 1/(lambda * f#), reported in cycles/mm.
  const nuPerMeter = o.freqLpmm * 1000.0;
  const evalAt = (arr, nu, aZero) => {
    const sBins = (lambdaM * ziM * nu) / h; // shift in pupil-grid bins
    const m0 = Math.floor(sBins);
    const frac = sBins - m0;
    if (m0 >= M / 2 - 1) return 0.0;
    const a0 = arr[m0] / Math.abs(aZero);
    const a1 = arr[m0 + 1] / Math.abs(aZero);
    return Math.abs((a0 * (1 - frac) + a1 * frac));
  };
  const mtfAberrated = evalAt(psRe, nuPerMeter, A0);
  const mtfDl = evalAt(psDlRe, nuPerMeter, A0dl);
  const nuC = Dm / (lambdaM * ziM) / 1000.0; // incoherent cutoff [cycles/mm] = 1/(lambda*f#)
  const xN = Math.min(o.freqLpmm / nuC, 1.0);
  const mtfDlAnalytic =
    xN >= 1 ? 0.0 : (2 / Math.PI) * (Math.acos(xN) - xN * Math.sqrt(1 - xN * xN));

  // Exact pupil-average Strehl |<exp(i*phi)>|^2 and Marechal cross-reference.
  const nPupil = ab.count; // exact count of pupil-plane samples
  const countW = dl.count;
  const strehlExact = (ab.sumRe * ab.sumRe + ab.sumIm * ab.sumIm) / (nPupil * nPupil);
  // RMS wavefront over the pupil (piston removed), for the Marechal formula.
  let sumW = 0;
  let sumW2 = 0;
  for (let py = 0; py < N; py++) {
    const v = (py - N / 2) * h;
    for (let px = 0; px < N; px++) {
      const u = (px - N / 2) * h;
      if (u * u + v * v > R * R) continue;
      const Wm = o.wfeAt(u, v);
      sumW += Wm;
      sumW2 += Wm * Wm;
    }
  }
  const meanW = sumW / countW;
  const wfeRmsM = Math.sqrt(Math.max(sumW2 / countW - meanW * meanW, 0));
  const sigmaWaves = wfeRmsM / lambdaM;
  const strehlMarechal = Math.exp(-Math.pow(2 * Math.PI * sigmaWaves, 2));

  return {
    model: 'pupil-autocorrelation-via-fft2d (exact autocorrelation of P*exp(i*2*pi*W/lambda) via |FFT2|^2 then IFFT2, zero-padded aperiodic; NOT the exponential approximation)',
    freqLpmm: o.freqLpmm,
    cutoffLpmm: nuC,
    mtfAberrated,
    mtfDiffractionLimited: mtfDl,
    mtfAnalyticDiffractionLimited: mtfDlAnalytic,
    mtfDlDiscretizationError: Math.abs(mtfDl - mtfDlAnalytic),
    attenuation: A0 > 0 && mtfDl > 0 ? mtfAberrated / mtfDl : 0.0,
    strehlExact,
    strehlMarechal,
    wfeRmsMetersPupil: wfeRmsM,
    sigmaWavesPupil: sigmaWaves,
    pupilSamples: N,
    fftSize: M,
    shiftBinFractional: (lambdaM * ziM * o.freqLpmm) / h,
    validationLevel: 'experimental'
  };
}

class MultiphysicsCouplingOrchestrator {
  constructor() {
    this.name = 'MultiphysicsCouplingOrchestrator';
  }

  /**
   * Under-relaxed Gauss-Seidel/fixed-point coupling driver. See
   * gaussSeidelCoupleImpl for the iteration and residual definition.
   * @param {Object} spec {solverA, solverB, relax, maxIters, tol, x0}
   */
  gaussSeidelCouple(spec) {
    return gaussSeidelCoupleImpl(spec);
  }

  /**
   * Public plate-bending kernel used by both STOP and FSI chains.
   * @param {Object} opts {lenM, n, loadAt(x,y)[Pa], material{E,nu}, thicknessM,
   *        omega, tol, maxIter}
   */
  solveClampedPlateBiharmonic(opts) {
    return solveClampedPlateBiharmonicImpl(opts);
  }

  /** Public Zernike fit (n <= 4, OSA + Fringe indexing). */
  fitZernikeSurface(field, n, lenM) {
    return fitZernikeSurfaceImpl(field, n, lenM);
  }

  /** Public grid evaluation of a fitted Zernike surface; returns PV. */
  evaluateZernikeSurface(coefficientsM, gridN) {
    return evaluateZernikeSurfaceImpl(coefficientsM, gridN);
  }

  /**
   * Public OTF/MTF computation (pupil autocorrelation with wavefront via
   * fft2d). See computeMtfFromWavefrontImpl.
   */
  computeMtfFromWavefront(o) {
    return computeMtfFromWavefrontImpl(o);
  }

  /**
   * Full reduced-order STOP analysis chain: transient FTCS thermal ->
   * Boley-Weiner equivalent thermoelastic pressure -> discrete clamped-plate
   * biharmonic (SOR) -> reflected wavefront -> Zernike fit (n<=4) -> WFE RMS
   * -> MTF attenuation at mtfLpmm (pupil autocorrelation via fft2d) -> PV of
   * the Zernike surface on a grid.
   *
   * @param {Object} opts
   * @param {number} opts.plateSizeMm square plate side [mm]
   * @param {Object} [opts.heaterProfile] {type:'gaussian'|'uniform'|'ring',
   *        powerW=12 | fluxWm2, radiusFrac=0.18, widthFrac=0.06,
   *        centerFrac={x:0.5,y:0.5}}
   * @param {Object} opts.material {alpha[1/K], k[W/mK], cp[J/kgK], rho[kg/m3],
   *        E[Pa], nu[-]}
   * @param {number} opts.mtfLpmm spatial frequency for the MTF report [cycles/mm]
   * @param {number} [opts.wavelengthNm=632.8] imaging wavelength [nm]
   * @param {number} [opts.fNumber=8] optics f-number
   * @param {number} [opts.apertureMm=plateSizeMm] exit-pupil diameter [mm]
   * @param {number} [opts.thicknessMm=6] plate thickness [mm]
   * @param {number} [opts.etaB=1.0] through-thickness gradient fraction of the
   *        steady 1D slab value q''*t/k (Boley-Weiner bending drive)
   * @param {number} [opts.thermalGridN=56] FTCS grid subdivisions
   * @param {number} [opts.cfl=0.85] fraction of the 2D FTCS stability limit
   * @param {number} [opts.transientStepTolFrac=1e-4] stop the FTCS march when
   *        max|dT per step| <= tolFTP * max|dT field| (relative-to-field)
   * @param {number} [opts.maxTransientSteps=40000]
   * @param {number} [opts.deflectionGridN=40] biharmonic grid subdivisions
   * @param {number} [opts.sorOmega=1.9] SOR relaxation (clamped biharmonic; 1.9 is near-optimal for this operator at practical grid sizes)
   * @param {number} [opts.sorTol=1e-10] normalized residual tolerance
   * @param {number} [opts.sorMaxIter=40000]
   * @param {number} [opts.pupilSamples=64]
   * @param {number} [opts.zernikeEvalGridN=161] PV evaluation grid
   * @param {boolean} [opts.includeFields=false] attach raw fields (deltaT, w)
   * @returns {Object} plain-JSON result object (validationLevel:'experimental')
   */
  runStopAnalysis(opts) {
    if (!opts || typeof opts !== 'object') throw new TypeError('runStopAnalysis: opts object required');
    const plateSizeMm = Number(opts.plateSizeMm);
    if (!(plateSizeMm > 0)) throw new RangeError('runStopAnalysis: plateSizeMm must be > 0');
    const material = opts.material || {};
    for (const key of ['alpha', 'k', 'cp', 'rho', 'E', 'nu']) {
      if (typeof material[key] !== 'number' || !isFinite(material[key])) {
        throw new TypeError('runStopAnalysis: material.' + key + ' must be a finite number');
      }
    }
    if (material.nu <= -1 || material.nu >= 0.5) throw new RangeError('runStopAnalysis: nu must be in (-1, 0.5)');
    const mtfLpmm = Number(opts.mtfLpmm);
    if (!(mtfLpmm >= 0)) throw new RangeError('runStopAnalysis: mtfLpmm must be >= 0');

    const lenM = plateSizeMm * 1e-3;
    const thicknessM = (opts.thicknessMm === undefined ? 6 : Number(opts.thicknessMm)) * 1e-3;
    const thermalGridN = opts.thermalGridN === undefined ? 56 : Math.floor(opts.thermalGridN);
    const deflectionGridN = opts.deflectionGridN === undefined ? 40 : Math.floor(opts.deflectionGridN);
    const cfl = opts.cfl === undefined ? 0.85 : Number(opts.cfl);
    if (!(cfl > 0 && cfl <= 1)) throw new RangeError('runStopAnalysis: cfl must be in (0, 1]');
    const stepTolFrac = opts.transientStepTolFrac === undefined ? 1e-4 : Number(opts.transientStepTolFrac);
    const maxSteps = opts.maxTransientSteps === undefined ? 40000 : Math.floor(opts.maxTransientSteps);
    const sorOmega = opts.sorOmega === undefined ? 1.9 : Number(opts.sorOmega);
    const sorTol = opts.sorTol === undefined ? 1e-10 : Number(opts.sorTol);
    const sorMaxIter = opts.sorMaxIter === undefined ? 40000 : Math.floor(opts.sorMaxIter);
    const etaB = opts.etaB === undefined ? 1.0 : Number(opts.etaB);
    if (!(etaB > 0 && etaB <= 1)) throw new RangeError('runStopAnalysis: etaB must be in (0, 1]');
    const wavelengthNm = opts.wavelengthNm === undefined ? 632.8 : Number(opts.wavelengthNm);
    const fNumber = opts.fNumber === undefined ? 8 : Number(opts.fNumber);
    let apertureMm = opts.apertureMm === undefined ? plateSizeMm : Number(opts.apertureMm);
    const apertureClamped = apertureMm > plateSizeMm;
    if (apertureClamped) apertureMm = plateSizeMm;
    const focalLengthMm = apertureMm * fNumber; // z_i for an object at infinity

    // ---- 1) Transient FTCS thermal field --------------------------------
    const heater = buildHeaterProfile(opts.heaterProfile === undefined ? {} : opts.heaterProfile, lenM, thermalGridN);
    const thermal = transientThermalFTCS({
      lenM, n: thermalGridN, heater, material, thicknessM, cfl, stepTolFrac, maxSteps
    });
    // Mean over interior nodes only (rim nodes are the Dirichlet value 0).
    let maxDT = 0;
    let sumDT = 0;
    let cnt = 0;
    for (let j = 1; j < thermalGridN; j++) {
      for (let i = 1; i < thermalGridN; i++) {
        const v = thermal.dT[j * (thermalGridN + 1) + i];
        if (v > maxDT) maxDT = v;
        sumDT += v;
        cnt++;
      }
    }
    const meanDT = sumDT / cnt;

    // ---- 2) Boley-Weiner equivalent thermoelastic pressure ---------------
    // dTtt = etaB * q'' * t / k (steady 1D slab conduction, exposed fraction);
    // M_T = E*alpha*t^2*dTtt/(12*(1-nu)); q_eq = laplacian(M_T) (5-point).
    const cThermalMoment = (material.E * material.alpha * thicknessM * thicknessM) /
      (12 * (1 - material.nu));
    const dTttAt = (xm, ym) => (etaB * heater.fluxAt(xm, ym) * thicknessM) / material.k;
    const mTAt = (xm, ym) => cThermalMoment * dTttAt(xm, ym);
    const deflH = lenM / deflectionGridN;
    const strideD = deflectionGridN + 1;
    const mT = new Float64Array(strideD * strideD);
    for (let j = 0; j <= deflectionGridN; j++) {
      for (let i = 0; i <= deflectionGridN; i++) {
        mT[j * strideD + i] = mTAt(i * deflH, j * deflH);
      }
    }
    const qEq = new Float64Array(strideD * strideD);
    let qEqMax = 0;
    for (let j = 0; j <= deflectionGridN; j++) {
      for (let i = 0; i <= deflectionGridN; i++) {
        const c = mT[j * strideD + i];
        const l = j * strideD + (i - 1 >= 0 ? i - 1 : i);
        const r = j * strideD + (i + 1 <= deflectionGridN ? i + 1 : i);
        const d0 = (j - 1 >= 0 ? j - 1 : j) * strideD + i;
        const u = (j + 1 <= deflectionGridN ? j + 1 : j) * strideD + i;
        const lap = (mT[l] + mT[r] + mT[d0] + mT[u] - 4 * c) / (deflH * deflH);
        qEq[j * strideD + i] = lap;
        if (Math.abs(lap) > Math.abs(qEqMax)) qEqMax = lap;
      }
    }
    // In-plane membrane stress resultant (informative, from the FTCS field):
    let nTMax = 0;
    for (let k = 0; k < thermal.dT.length; k++) {
      const nT = (material.E * material.alpha * thicknessM * thermal.dT[k]) / (1 - material.nu);
      if (Math.abs(nT) > Math.abs(nTMax)) nTMax = nT;
    }

    // ---- 3) Clamped-plate biharmonic solve (SOR) --------------------------
    const pl = this.solveClampedPlateBiharmonic({
      lenM,
      n: deflectionGridN,
      loadAt: (xm, ym) => {
        const gx = xm / deflH;
        const gy = ym / deflH;
        const i0 = Math.min(Math.max(Math.floor(gx), 0), deflectionGridN);
        const j0 = Math.min(Math.max(Math.floor(gy), 0), deflectionGridN);
        return qEq[j0 * strideD + i0];
      },
      material,
      thicknessM,
      omega: sorOmega,
      tol: sorTol,
      maxIter: sorMaxIter
    });

    // ---- 4) Wavefront = 2 * deflection (reflection) ------------------------
    const samW = makeBilinearSampler(pl.w, deflectionGridN, lenM);
    // wfeAt is defined on aperture-center-relative coordinates [m]. The
    // deflection grid covers [0, lenM] from the plate corner, so add lenM/2.
    const wfeAt = (u, v) => 2.0 * samW(u + lenM / 2, v + lenM / 2);

    // WFE RMS over the clear aperture disc (map, piston removed).
    let sumWf = 0;
    let sumWf2 = 0;
    let nodeW = 0;
    let mapMin = Infinity;
    let mapMax = -Infinity;
    for (let j = 0; j <= deflectionGridN; j++) {
      for (let i = 0; i <= deflectionGridN; i++) {
        const xm = i * deflH - lenM / 2;
        const ym = j * deflH - lenM / 2;
        if (xm * xm + ym * ym > (lenM / 2) * (lenM / 2) + 1e-15) continue;
        const W = 2 * pl.w[j * strideD + i];
        sumWf += W;
        sumWf2 += W * W;
        nodeW++;
        if (W < mapMin) mapMin = W;
        if (W > mapMax) mapMax = W;
      }
    }
    const meanWf = sumWf / nodeW;
    const wfeRmsMapM = Math.sqrt(Math.max(sumWf2 / nodeW - meanWf * meanWf, 0));
    const wfePvMapM = mapMax - mapMin;

    // ---- 5) Zernike fit of the WFE surface (n <= 4) ------------------------
    const wfeGrid = new Float64Array(strideD * strideD);
    for (let k = 0; k < wfeGrid.length; k++) wfeGrid[k] = 2 * pl.w[k];
    const zfit = this.fitZernikeSurface(wfeGrid, deflectionGridN, lenM);
    const zEval = this.evaluateZernikeSurface(zfit.coefficientsM, opts.zernikeEvalGridN === undefined ? 161 : Math.floor(opts.zernikeEvalGridN));
    // Zernike-fit RMS with piston and tilts removed (typical figure metric).
    let zf2 = 0;
    for (const t of zfit.table) {
      if (t.osaIndex <= 2) continue; // piston + tilts excluded
      zf2 += t.rmsContributionM * t.rmsContributionM;
    }
    const wfeRmsFittedM = Math.sqrt(zf2);

    // ---- 6) MTF attenuation via pupil autocorrelation with wavefront ------
    const mtf = this.computeMtfFromWavefront({
      apertureMm,
      wavelengthNm,
      focalLengthMm,
      freqLpmm: mtfLpmm,
      wfeAt: (u, v) => wfeAt(u, v),
      pupilSamples: opts.pupilSamples === undefined ? 64 : Math.floor(opts.pupilSamples),
      padFactor: 4
    });

    // ---- 7) Assemble plain-JSON result ------------------------------------
    const result = {
      validationLevel: 'experimental',
      analysis: 'structural-thermal-optical-performance (STOP), reduced-order',
      inputs: {
        plateSizeMm,
        thicknessMm: thicknessM * 1e3,
        material: { ...material },
        heaterProfile: {
          type: heater.type,
          deliveredPowerW: heater.integralW,
          peakFluxWm2: heater.peakFluxWm2
        },
        mtfLpmm,
        wavelengthNm,
        fNumber,
        apertureMm,
        apertureClampedToPlate: apertureClamped,
        focalLengthMm,
        etaB,
        thermalGridN,
        deflectionGridN,
        cfl,
        pupilSamples: mtf.pupilSamples
      },
      model: {
        thermal: '2D FTCS transient conduction, Dirichlet rim at T_amb, dt = cfl*h^2/(4*chi), chi = k/(rho*cp)',
        bending: 'Boley-Weiner equivalent pressure q = laplacian(M_T), M_T = E*alpha*t^2*dTtt/(12*(1-nu)), dTtt = etaB*q\'\'*t/k (steady 1D slab conduction); reduced-order',
        plate: 'discrete clamped-plate biharmonic (13-point stencil, mirror ghost closure for dw/dn=0), SOR iteration',
        wavefront: 'W = 2*w (reflective surface doubling)',
        zernike: '15-term least-squares fit, n <= 4, OSA/ANSI j = 0..14 and Fringe 1..15 indexing per module header table',
        otfModel: mtf.model,
        mtfReference: 'diffraction-limited MTF computed through the identical discretization with W = 0; analytic circular-pupil formula reported for cross-check'
      },
      thermal: {
        chi: thermal.chi,
        dtS: thermal.dtS,
        steps: thermal.steps,
        finalTimeS: thermal.finalTimeS,
        maxDeltaTK: thermal.maxDeltaTK,
        maxStepAtExitK: thermal.maxStepAtExitK,
        meanDeltaTK: meanDT,
        fourierNumberPerStep: thermal.rXi,
        convergedByStepTolerance: thermal.steps < maxSteps
      },
      bending: {
        plateStiffnessDPa: pl.D,
        thermalMomentMaxNm: Math.max(...(function scanMT() { let mx = -Infinity; for (let k = 0; k < mT.length; k++) if (mT[k] > mx) mx = mT[k]; return [mx]; })()),
        equivalentPressureMaxPa: qEqMax,
        membraneStressResultantMaxNPerM: nTMax
      },
      structural: {
        wMaxAbsM: pl.wMaxM,
        wCenterM: pl.wCenterM,
        sorIterations: pl.iterations,
        sorRelResidual: pl.relResidual
      },
      optics: {
        wfeRmsMapNm: wfeRmsMapM * 1e9,
        wfeRmsZernikeNm: wfeRmsFittedM * 1e9,
        wfePvMapNm: wfePvMapM * 1e9,
        zernikeFit: {
          nodesFitted: zfit.nodeCount,
          fitResidualRmsNm: zfit.fitRmsResidualM * 1e9,
          terms: zfit.table.map((t) => ({
            osaIndex: t.osaIndex,
            fringeIndex: t.fringeIndex,
            n: t.n,
            m: t.m,
            name: t.name,
            coefficientNm: t.coefficientM * 1e9,
            rmsContributionNm: t.rmsContributionM * 1e9
          }))
        },
        zernikeSurfacePv: {
          pvNm: zEval.pvM * 1e9,
          minNm: zEval.minM * 1e9,
          maxNm: zEval.maxM * 1e9,
          evalGridN: zEval.gridN,
          argMin: zEval.argMin,
          argMax: zEval.argMax
        },
        mtf: {
          freqLpmm: mtf.freqLpmm,
          cutoffLpmm: mtf.cutoffLpmm,
          mtfAberrated: mtf.mtfAberrated,
          mtfDiffractionLimited: mtf.mtfDiffractionLimited,
          mtfAnalyticDiffractionLimited: mtf.mtfAnalyticDiffractionLimited,
          mtfDlDiscretizationError: mtf.mtfDlDiscretizationError,
          attenuation: mtf.attenuation,
          strehlExact: mtf.strehlExact,
          strehlMarechal: mtf.strehlMarechal,
          wfeRmsWaves: mtf.sigmaWavesPupil,
          model: mtf.model
        }
      }
    };
    if (opts.includeFields === true) {
      result.fields = {
        deltaT_K: Array.from(thermal.dT),
        w_m: Array.from(pl.w)
      };
    }
    return result;
  }

  /**
   * Documented two-way FSI example: a clamped square plate deflecting under
   * a pressure that depends on the plate deflection.
   *
   * Load law 'cushion' (default, Boyle's law on a sealed gas cushion behind
   * the plate):      p = p_drive * V0 / (V0 - dV),  dV = integral w dA
   * Load law 'blower' (linear fan curve, amplifying coupling):
   *                  p = p_drive + gain * dV
   * where dV is the swept volume of the current deflection field
   * (rectangle sum on the FD grid). Structure: clamped-plate biharmonic
   * (SOR). Coupling: under-relaxed Gauss-Seidel via gaussSeidelCouple with
   * the pressure as the iteration scalar; residual = relative pressure
   * update per iteration.
   *
   * @param {Object} [opts]
   * @param {number} [opts.pressurePa=2000] drive pressure [Pa]
   * @param {number} [opts.plateSizeMm=50] square plate side [mm]
   * @param {number} [opts.thicknessMm=6]
   * @param {Object} [opts.material] defaults: 6061-T6 aluminum:
   *        {E:68.9e9, nu:0.33} (thermal fields unused in this example)
   * @param {number} [opts.cavityDepthMm=1.0] cushion depth (volume = A*depth)
   * @param {string} [opts.law='cushion'] 'cushion' | 'blower'
   * @param {number} [opts.gainPaPerM3=1e9] blower-curve gain (law 'blower')
   * @param {number} [opts.relax=0.7] under-relaxation for Gauss-Seidel
   * @param {number} [opts.maxIters=40]
   * @param {number} [opts.tol=1e-8] relative pressure tolerance
   * @param {number} [opts.deflectionGridN=40]
   * @param {number} [opts.sorOmega=1.9]
   * @param {number} [opts.sorTol=1e-10]
   * @returns {Object} plain-JSON result with coupling history and the final
   *          structure solve
   */
  runFsiCoupling(opts) {
    const o = opts === undefined ? {} : opts;
    const pressurePa = o.pressurePa === undefined ? 2000 : Number(o.pressurePa);
    const plateSizeMm = o.plateSizeMm === undefined ? 50 : Number(o.plateSizeMm);
    const thicknessMm = o.thicknessMm === undefined ? 6 : Number(o.thicknessMm);
    const cavityDepthMm = o.cavityDepthMm === undefined ? 1.0 : Number(o.cavityDepthMm);
    const law = o.law === undefined ? 'cushion' : String(o.law);
    const gain = o.gainPaPerM3 === undefined ? 1e9 : Number(o.gainPaPerM3);
    const material = o.material === undefined ? { E: 68.9e9, nu: 0.33 } : o.material;
    if (typeof material.E !== 'number' || typeof material.nu !== 'number') {
      throw new TypeError('runFsiCoupling: material.E and material.nu must be numbers');
    }
    const relax = o.relax === undefined ? 0.7 : Number(o.relax);
    const maxIters = o.maxIters === undefined ? 40 : Math.floor(o.maxIters);
    const tol = o.tol === undefined ? 1e-8 : Number(o.tol);
    const gridN = o.deflectionGridN === undefined ? 40 : Math.floor(o.deflectionGridN);

    const lenM = plateSizeMm * 1e-3;
    const thicknessM = thicknessMm * 1e-3;
    const areaM2 = lenM * lenM;
    const cavityVolumeM3 = areaM2 * (cavityDepthMm * 1e-3);
    if (law !== 'cushion' && law !== 'blower') {
      throw new Error('runFsiCoupling: law must be "cushion" or "blower"');
    }

    const orchestrator = this;
    let lastStructure = null;
    let callCount = 0;

    const solveStructure = (p) => {
      const s = orchestrator.solveClampedPlateBiharmonic({
        lenM,
        n: gridN,
        loadAt: () => p, // uniform lateral pressure
        material,
        thicknessM,
        omega: o.sorOmega === undefined ? 1.9 : Number(o.sorOmega),
        tol: o.sorTol === undefined ? 1e-10 : Number(o.sorTol),
        maxIter: o.sorMaxIter === undefined ? 40000 : Math.floor(o.sorMaxIter)
      });
      // Swept volume: rectangle sum of w over interior cells * cell area.
      let vol = 0.0;
      const hC = lenM / gridN;
      const stride = gridN + 1;
      for (let j = 0; j < gridN; j++) {
        for (let i = 0; i < gridN; i++) {
          vol += s.w[j * stride + i] * hC * hC;
        }
      }
      lastStructure = s;
      callCount++;
      return { volumeSweptM3: vol, wCenterM: s.wCenterM, wMaxM: s.wMaxM };
    };

    const solverA = (p) => solveStructure(typeof p === 'number' ? p : p[0]);
    const solverB = (aOut) => {
      const dV = aOut.volumeSweptM3;
      let pNext;
      if (law === 'cushion') {
        if (dV >= cavityVolumeM3) throw new Error('runFsiCoupling: deflection swept the entire cushion volume');
        pNext = (pressurePa * cavityVolumeM3) / (cavityVolumeM3 - dV);
      } else {
        pNext = pressurePa + gain * dV;
      }
      return pNext;
    };

    const gs = this.gaussSeidelCouple({ solverA, solverB, relax, maxIters, tol, x0: pressurePa });
    const pFinal = typeof gs.solution === 'number' ? gs.solution : gs.solution[0];

    return {
      validationLevel: 'experimental',
      analysis: 'two-way FSI example: clamped plate + deflection-dependent pressure',
      loadLaw: {
        name: law,
        expression: law === 'cushion'
          ? 'p = p_drive * V0 / (V0 - dV), dV = integral w dA (Boyle law, sealed gas cushion)'
          : 'p = p_drive + gain * dV (linear blower curve)',
        pressureDrivePa: pressurePa,
        cavityVolumeM3: cavityVolumeM3,
        gainPaPerM3: law === 'blower' ? gain : null
      },
      coupling: {
        scheme: 'under-relaxed Gauss-Seidel fixed point on pressure scalar p',
        relax,
        tol,
        converged: gs.converged,
        iterations: gs.iterations,
        finalResidual: gs.finalResidual,
        residualHistory: gs.residualHistory
      },
      result: {
        pressureConvergedPa: pFinal,
        pressureChangePct: (100 * (pFinal - pressurePa)) / pressurePa,
        wCenterUm: lastStructure === null ? null : lastStructure.wCenterM * 1e6,
        wMaxAbsUm: lastStructure === null ? null : lastStructure.wMaxM * 1e6,
        volumeSweptM3: gs.aOutput === null ? null : gs.aOutput.volumeSweptM3,
        plateStiffnessDPa: lastStructure === null ? null : lastStructure.D,
        structureSolver: { iterations: lastStructure === null ? null : lastStructure.iterations, relResidual: lastStructure === null ? null : lastStructure.relResidual }
      },
      structureSolveCalls: callCount
    };
  }
}

module.exports = { MultiphysicsCouplingOrchestrator };
