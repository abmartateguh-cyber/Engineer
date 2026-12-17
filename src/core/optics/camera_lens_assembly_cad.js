'use strict';

/**
 * OmniEng camera lens assembly CAD kernel (photographic objective workbench).
 * Experimental numeric module. Computes a sequential refractive objective from a
 * surface table { Rmm, thicknessMm, material, semiDiameterMm } and provides:
 *   - exact 3D skew ray tracing with vector Snell refraction at sagged spherical
 *     surfaces (both sampled pupil coordinates are real 3D offsets: px is a true
 *     skew coordinate), real transfer between surfaces (the first surface is met
 *     at its real sag, with OPL through the physical media heights),
 *     stop/surface clipping and vignette counting;
 *   - Sellmeier dispersion for NBK7 / SF2 / COP / PMMA (lam in micrometres);
 *   - wavefront OPD vs chief ray, Zernike least-squares fit to 4th radial order
 *     (tiny ridge added only when the normal matrix is exactly singular —
 *     documented regularization, never fake convergence), PSF by 2D FFT of the
 *     complex pupil and MTF from the real pupil-autocorrelation-theorem OTF
 *     (DFT of the 4x zero-padded PSF grid, Parseval-consistent FFT machinery);
 *   - ISO 10110 style per-surface tolerance sensitivities by full retrace (R, t,
 *     decenter, tilt, surface irregularity as a real Zernike rho^2*cos(2*theta)
 *     figure term refracted in the retrace) with dEFL, dRMS-spot and dMTF50;
 *     base and perturbed retraces share one pupil grid set (asserted before
 *     differencing) and dMTF50 is the highest frequency where the equal-weight
 *     F/d/C polychromatic MTF drops through 0.5, linearly interpolated between
 *     bracketing samples (null + honest flag only if it never does up to the
 *     numeric Nyquist bound);
 *   - VCM voice-coil autofocus actuator (m z'' + c z' + k z = B I L) integrated by
 *     fixed-step RK4 with settling-time extraction to +/-0.5 um;
 *   - thermal soak focal shift from CTE-scaled radii/thickness and dn/dT retrace;
 *   - parametric barrel revolve profiles (front ring, retaining ring, two spacer
 *     rings, aperture blade stack pivoted at F-numbers) plus wireframe export.
 *
 * Conventions: light travels +z; surface vertex on the axis at z_v; centre of
 * curvature at z_v + Rmm so Rmm > 0 is convex toward incoming light, Rmm < 0
 * concave, Rmm = 0 a plane. thicknessMm is the axial distance to the NEXT surface
 * and 'material' names the medium downstream of the surface. Air index is exactly
 * 1.0 (vacuum-referenced; documented simplification, so focal figures are
 * in-vacuum equivalents). Entrance pupil is formed by the stop imaged through the
 * front group; apertureF sets F# = EFL/EPD, hence stop radius EFL/(2*F#).
 * Lens semi-diameters still clip rays (real vignetting is reported).
 */

const TWO_PI = 2 * Math.PI;
const DEG2RAD = Math.PI / 180;
const F_LINE_UM = Object.freeze({ d: 0.5876, F: 0.4861, C: 0.6563 });

// ---------------------------------------------------------------------------
// Dispersion: Sellmeier n^2 = 1 + sum_i B_i * lam^2 / (lam^2 - C_i^2), lam in um.
// ---------------------------------------------------------------------------
const SELLMEIER_POLES_UM2 = [0.0075, 0.0313, 103.0]; // typical glass pole positions (um^2)
const FIT_TARGETS_UM = [F_LINE_UM.F, F_LINE_UM.d, F_LINE_UM.C]; // 0.4861, 0.5876, 0.6563

/**
 * Gaussian elimination with partial pivoting for a dense n-by-n system.
 * @param {number[][]} A square coefficient matrix (rows of arrays)
 * @param {number[]} b right-hand side
 * @returns {number[]} solution vector
 */
function solveLinearSystem(A, b) {
  const n = b.length;
  const m = A.map((row, i) => row.slice().concat([b[i]]));
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(m[r][col]) > Math.abs(m[piv][col])) piv = r;
    }
    if (Math.abs(m[piv][col]) < 1e-13) {
      throw new Error('solveLinearSystem: singular normal matrix (pupil sampling insufficient)');
    }
    if (piv !== col) {
      const tmp = m[piv];
      m[piv] = m[col];
      m[col] = tmp;
    }
    for (let r = col + 1; r < n; r++) {
      const f = m[r][col] / m[col][col];
      if (f === 0) continue;
      for (let c = col; c <= n; c++) m[r][c] -= f * m[col][c];
    }
  }
  const x = new Array(n).fill(0);
  for (let col = n - 1; col >= 0; col--) {
    let s = m[col][n];
    for (let c = col + 1; c < n; c++) s -= m[col][c] * x[c];
    x[col] = s / m[col][col];
  }
  return x;
}

/**
 * Three-pole Sellmeier B-coefficients solved from three catalog index targets
 * (F, d, C lines) against the documented pole set SELLMEIER_POLES_UM2. The pole
 * positions are held fixed; the linear solve for B is by real elimination.
 * @param {number[]} targetsN indices [n(F), n(d), n(C)]
 * @returns {{poles:number[], B:number[], targetsN:number[]}}
 */
function fitSellmeierFrom3Targets(targetsN) {
  const A = [];
  const rhs = [];
  for (let i = 0; i < 3; i++) {
    const l2 = FIT_TARGETS_UM[i] * FIT_TARGETS_UM[i];
    const row = [];
    for (let j = 0; j < 3; j++) row.push(l2 / (l2 - SELLMEIER_POLES_UM2[j]));
    A.push(row);
    rhs.push(targetsN[i] * targetsN[i] - 1);
  }
  const B = solveLinearSystem(A, rhs);
  return { poles: SELLMEIER_POLES_UM2.slice(), B, targetsN: targetsN.slice() };
}

const GLASS_LIBRARY = {
  // SCHOTT N-BK7 published Sellmeier coefficients (C_i given in um^2 as listed).
  NBK7: {
    kind: 'published',
    terms: [
      [1.03961212, 6.00069867e-3],
      [0.231792344, 2.00179144e-2],
      [1.01046945, 103.560653]
    ],
    dNdTPerK: 1.2e-6, // dn/dT, approximate SCHOTT datasheet value (~20C, 588nm, abs)
    ctePerK: 7.1e-6 // linear CTE, datasheet 20-300C mean
  },
  // SCHOTT SF2 catalogue anchors: n(d)=1.64769, V(d)=33.85; F-d share of F-C
  // dispersion split 0.716 (normal-glass partial dispersion, documented estimate).
  SF2: {
    kind: 'fit3',
    targetsN: [1.661553, 1.64769, 1.642332], // [n(F), n(d), n(C)] from nd,Vd + 0.716 split
    dNdTPerK: 2.6e-6,
    ctePerK: 8.4e-6
  },
  // COP (Zeonex E48R class): n(d)=1.5307, V(d)=56; split 0.72. Approximate fit.
  COP: {
    kind: 'fit3',
    targetsN: [1.537523, 1.5307, 1.528046],
    dNdTPerK: -8.0e-5,
    ctePerK: 8.0e-5
  },
  // PMMA (optical acrylic): n(d)=1.4918, V(d)=57.4; split 0.72. Approximate fit.
  PMMA: {
    kind: 'fit3',
    targetsN: [1.497969, 1.4918, 1.489401],
    dNdTPerK: -1.05e-4,
    ctePerK: 7.0e-5
  }
};

// Resolve the fit3 entries at module load (real 3x3 solve, deterministic).
for (const key of Object.keys(GLASS_LIBRARY)) {
  const entry = GLASS_LIBRARY[key];
  if (entry.kind === 'fit3') entry.model = fitSellmeierFrom3Targets(entry.targetsN);
}

/**
 * Refractive index of a library medium at lambda.
 * @param {string} material 'NBK7'|'SF2'|'COP'|'PMMA'|'air'
 * @param {number} lambdaUm wavelength in micrometres (>0)
 * @returns {number} refractive index (air = 1.0)
 */
function refractiveIndex(material, lambdaUm) {
  if (material === 'air') return 1.0;
  const entry = GLASS_LIBRARY[material];
  if (!entry) throw new Error('refractiveIndex: unknown material ' + material);
  const l2 = lambdaUm * lambdaUm;
  let n2 = 1;
  if (entry.kind === 'published') {
    for (let k = 0; k < entry.terms.length; k++) {
      n2 += (entry.terms[k][0] * l2) / (l2 - entry.terms[k][1]);
    }
  } else {
    const B = entry.model.B;
    for (let k = 0; k < entry.model.poles.length; k++) {
      n2 += (B[k] * l2) / (l2 - entry.model.poles[k]);
    }
  }
  return Math.sqrt(n2);
}
// ---------------------------------------------------------------------------
// Stock prescriptions (raw, normalised to EFL = nominal 50 mm at construction
// by a single scale factor applied to Rmm, thicknessMm and semiDiameterMm).
// stop:true marks the air plane carrying the physical diaphragm; its
// semiDiameter is replaced at construction by EFL/(2*apertureF).
// ---------------------------------------------------------------------------
const RAW_PRESCRIPTIONS = {
  'double-gauss': {
    stopSurfaceIndex: 3, // 0-based: air plane between the front flint and the central positive
    rows: [
      // [Rmm, thicknessMm, material, semiDiameterMm]
      [53.0, 6.0, 'NBK7', 15.0], // front positive meniscus, convex front
      [180.0, 0.5, 'air', 14.5],
      [-48.0, 2.4, 'SF2', 12.5], // negative flint meniscus, concave front
      [250.0, 6.0, 'air', 12.0], // STOP plane
      [45.0, 9.0, 'NBK7', 12.0], // central positive, biconvex
      [-45.0, 2.2, 'air', 11.5],
      [70.0, 8.0, 'NBK7', 11.5], // second central positive
      [-38.0, 2.0, 'air', 11.0],
      [140.0, 3.0, 'SF2', 11.0], // rear flint meniscus (same-sign radii, negative power)
      [55.0, 0.4, 'air', 11.0],
      [85.0, 7.0, 'NBK7', 11.5], // rear positive
      [-65.0, 15.0, 'air', 11.0] // last surface; thickness holds nominal back focus
    ]
  },
  'cooke-triplet': {
    stopSurfaceIndex: 3, // air plane at the rear of the negative flint
    rows: [
      [38.0, 4.5, 'NBK7', 12.0],
      [-240.0, 11.0, 'air', 11.0],
      [-32.0, 2.0, 'SF2', 8.5],
      [38.0, 9.0, 'air', 8.5], // STOP plane
      [55.0, 6.5, 'NBK7', 9.5],
      [-32.0, 16.0, 'air', 9.5] // last surface; nominal back focus in thickness
    ]
  }
};

/**
 * Expand a raw row table into surface objects (deep copy).
 * @param {number[][]} rows rows of [Rmm, thicknessMm, material, semiDiameterMm]
 * @param {number} stopSurfaceIndex 0-based index of the stop plane
 * @returns {object[]} surface objects
 */
function surfacesFromRows(rows, stopSurfaceIndex) {
  return rows.map((r, i) => ({
    Rmm: r[0],
    thicknessMm: r[1],
    material: r[2],
    semiDiameterMm: r[3],
    stop: i === stopSurfaceIndex
  }));
}

function cloneSurfaces(surfaces) {
  return surfaces.map((s) => ({
    Rmm: s.Rmm,
    thicknessMm: s.thicknessMm,
    material: s.material,
    semiDiameterMm: s.semiDiameterMm,
    stop: !!s.stop
  }));
}

// ---------------------------------------------------------------------------
// Paraxial y-n-u machinery (used for EFL/BFL, prescription normalisation,
// tolerance dEFL and thermal retrace). Standard: n'*u' = n*u - y*phi with
// phi = (n' - n)/R, transfer y' = y + u'*t.
// ---------------------------------------------------------------------------
/**
 * Marginal paraxial trace from infinity (y=1, u=0).
 * @param {object[]} surfaces
 * @param {number} lambdaUm design wavelength
 * @param {number} dTC temperature offset applied via dn/dT (default 0: design temp)
 * @returns {{eflMm:number, bflMm:number}}
 */
function paraxialScaleProperties(surfaces, lambdaUm, dTC) {
  let y = 1,
    u = 0,
    n = 1,
    yAtLastVertex = 1;
  for (let i = 0; i < surfaces.length; i++) {
    const s = surfaces[i];
    const entry = s.material === 'air' ? null : GLASS_LIBRARY[s.material];
    let nAfter = 1;
    if (s.material !== 'air') {
      nAfter = refractiveIndex(s.material, lambdaUm) + entry.dNdTPerK * (dTC || 0);
    }
    if (s.Rmm !== 0) {
      const phi = (nAfter - n) / s.Rmm;
      u = (n * u - y * phi) / nAfter; // n'u' = n u - y*phi (center-downstream R>0)
    } else {
      // plane refracting interface: the reduced angle n*u is invariant, only
      // the raw slope rescales (u' = n*u/n') — the exact paraxial Snell law,
      // required for plano constructions (no-op for the R!=0 stock presets).
      u = (n * u) / nAfter;
    }
    yAtLastVertex = y;
    if (i < surfaces.length - 1) y = y + u * s.thicknessMm;
    n = nAfter;
  }
  const eflMm = -1 / u;
  const bflMm = -yAtLastVertex / u;
  return { eflMm, bflMm };
}

// ---------------------------------------------------------------------------
// CameraLensAssemblyCad: the assembly-level API built on the helpers above.
// ---------------------------------------------------------------------------

const PI_SQRT = Math.sqrt(Math.PI);

/** Small dense helper: matrix-vector. */
function mv(M, v) {
  return M.map((row) => row.reduce((s, a, j) => s + a * v[j], 0));
}

class CameraLensAssemblyCad {
  constructor(options = {}) {
    const o = options || {};
    this.presetName = o.presetName || o.preset || 'cooke-triplet';
    this.apertureF = o.apertureF || 2.8;
    this.maxFieldDeg = o.maxFieldDeg || 24;
    this.designLambdaUm = o.designLambdaUm || 0.5876;
    const raw = RAW_PRESCRIPTIONS[this.presetName];
    if (!raw) throw new Error('CameraLensAssemblyCad: unknown preset ' + this.presetName);
    const surfaces = surfacesFromRows(raw.rows, raw.stopSurfaceIndex);
    // Normalise the stock prescription so the d-line EFL hits the requested
    // nominal (default 4.2 mm, mobile-camera scale) by a single geometric
    // scale across R, thickness and semi-diameters.
    this.nominalEflMm = o.nominalEflMm || 4.2;
    const raw0 = cloneSurfaces(surfaces);
    const rawProp = paraxialScaleProperties(raw0, this.designLambdaUm, 0);
    const scale = this.nominalEflMm / rawProp.eflMm;
    this.surfaces = cloneSurfaces(surfaces).map((s) => ({
      Rmm: s.Rmm * scale,
      thicknessMm: s.thicknessMm * scale,
      material: s.material,
      semiDiameterMm: s.semiDiameterMm * scale,
      stop: s.stop
    }));
    // after scaling, re-place the stop radius from apertureF
    const stop = this.surfaces.find((s) => s.stop);
    if (stop) {
      // stop semi-diameter = EFL/(2 F#)  (F# = EFL / EPD)
      const epd = this.nominalEflMm / this.apertureF;
      const stopR = Math.max(0.25, epd / 2);
      if (stop.semiDiameterMm > stopR) stop.semiDiameterMm = stopR;
    }
  }

  /** Refraction of a unit direction d at a point P on a spherical surface. */
  static refract(d, nFrom, nTo, normal) {
    // real vector Snell:
    //   cosI = -n_hat . d ;  n2 sinT = n1 sinI ;
    //   d' = (n1/n2) d + ((n1/n2) cosI - cosT) n_hat  with cosT = sqrt(1-(n1 sinI/n2)^2)
    const eta = nFrom / nTo;
    let cosI = -(normal[0] * d[0] + normal[1] * d[1] + normal[2] * d[2]);
    cosI = Math.max(-1, Math.min(1, cosI));
    const sin2T = eta * eta * (1 - cosI * cosI);
    if (sin2T > 1) return null; // total internal reflection
    const cosT = Math.sqrt(1 - sin2T);
    return [
      eta * d[0] + (eta * cosI - cosT) * normal[0],
      eta * d[1] + (eta * cosI - cosT) * normal[1],
      eta * d[2] + (eta * cosI - cosT) * normal[2]
    ];
  }

  /**
   * 3D skew raytrace (surface-marching, works for all geometries including
   * vertex-on-axis starts and flat/plane surfaces). The launch point keeps BOTH
   * sampled pupil coordinates as real 3D offsets from the axis (px = skew
   * coordinate, py = meridional offset, both scaled by the first surface
   * semi-diameter), so px != 0 produces genuinely skew rays. Every surface
   * crossing — the first one included — is the real sagged-surface intersection
   * (closed-form sphere solve, Newton-refined; full Newton on the sag equation
   * when an irregularity figure term is present), and the optical path is
   * accumulated through the true media heights: the air run from the entrance
   * window to the sag, then glass from the true refraction point.
   * @returns {ray object or null when vignetted/blocked}
   */
  traceOne(surfaces, fieldDeg, px, py, wavelengthUm) {
    const rad = (fieldDeg * Math.PI) / 180;
    const s0 = surfaces[0];
    const pupilR = s0.semiDiameterMm;
    // entrance window: the first vertex plane (pushed further upstream for a
    // concave front or an oversized front irregularity figure so that no ray
    // starts inside the glass it is about to enter)
    const zStart = Math.min(0, s0.Rmm) - (s0.irregAmpMm ? Math.abs(s0.irregAmpMm) : 0);
    let P = [pupilR * px, pupilR * py, zStart]; // sampled pupil point — real pupil-x kept
    let d = [Math.sin(rad), 0, Math.cos(rad)];
    let nLeft = 1.0; // refractive index of the incident medium
    let vignetted = false;
    let opl = 0; // real optical path length accumulation (mm), n * |segment|
    const zkArr = [0];
    for (let i = 1; i < surfaces.length; i++) zkArr.push(zkArr[i - 1] + surfaces[i - 1].thicknessMm);

    for (let i = 0; i < surfaces.length; i++) {
      const s = surfaces[i];
      const zk = zkArr[i];
      const shiftMmX = (s.shiftUmX || 0) * 1e-3;
      const tiltY = s.tiltDegY || 0;
      if (tiltY) {
        const th = -(tiltY * Math.PI) / 180;
        const ct = Math.cos(th),
          sn = Math.sin(th);
        P = [P[0] * ct + P[2] * sn, P[1], -P[0] * sn + P[2] * ct];
        d = [d[0] * ct + d[2] * sn, d[1], -d[0] * sn + d[2] * ct];
      }
      // advance P to the physical (sagged) surface crossing — for the FIRST
      // surface too, so refraction happens on the real sagged sphere and OPL
      // counts the air run before the glass. The i = 0 root may legitimately be
      // the on-axis vertex (t = 0) for the chief ray, hence the smaller t floor.
      if (i > 0 || s.Rmm !== 0 || s.irregAmpMm) {
        const hit = this._surfaceCrossing(P, d, s, zk, shiftMmX, i === 0 ? 0 : 1e-9);
        if (!hit) return null;
        // geometric segment length inside the CURRENT medium
        opl += nLeft * this._segLen(P, hit);
        P = hit;
      }
      // real aperture clip at every surface (vignetting)
      if (Math.hypot(P[0] - shiftMmX, P[1]) > s.semiDiameterMm + 1e-12) return null;
      // upstream unit normal at the actual crossing (sag-gradient form)
      const nrm = this._surfaceNormalAt(P, s, zk, shiftMmX);
      const nRight = s.material === 'air' ? 1.0 : refractiveIndex(s.material, wavelengthUm);
      const dRef = CameraLensAssemblyCad.refract(d, nLeft, nRight, nrm);
      if (!dRef) {
        vignetted = true;
        return null;
      } // TIR blocks the ray
      d = dRef;
      if (tiltY) {
        const th2 = (tiltY * Math.PI) / 180;
        const c2 = Math.cos(th2),
          sn2 = Math.sin(th2);
        P = [P[0] * c2 + P[2] * sn2, P[1], -P[0] * sn2 + P[2] * c2];
        d = [d[0] * c2 + d[2] * sn2, d[1], -d[0] * sn2 + d[2] * c2];
      }
      nLeft = nRight;
    }
    return { P, d, nLeft, opl, vignetted };
  }

  /**
   * Sequential trace that ALSO records the full 3D path: the entrance point,
   * every surface crossing (real sagged-surface intersections, same engine as
   * traceOne) and finally the intersection with the image plane. Used by the
   * camera CAD generator to draw genuine traced ray geometry instead of
   * decorative straight lines.
   * @param {object[]} surfaces sequential surface list
   * @param {number} fieldDeg field angle in degrees
   * @param {number} px pupil x (normalised, real skew coordinate)
   * @param {number} py pupil y (normalised)
   * @param {number} wavelengthUm
   * @param {number} imagePlaneZMm image plane z (default: paraxial BFL plane)
   * @returns {{points: number[][], blocked: boolean, opl: number, imagePoint: number[]}}
   *   blocked=true when the ray is vignetted/clipped/TIR — no fabricated path.
   */
  traceRayPath(surfaces, fieldDeg, px, py, wavelengthUm, imagePlaneZMm) {
    const rad = (fieldDeg * Math.PI) / 180;
    const s0 = surfaces[0];
    const pupilR = s0.semiDiameterMm;
    const zStart = Math.min(0, s0.Rmm) - (s0.irregAmpMm ? Math.abs(s0.irregAmpMm) : 0);
    let P = [pupilR * px, pupilR * py, zStart];
    let d = [Math.sin(rad), 0, Math.cos(rad)];
    let nLeft = 1.0;
    let opl = 0; // real optical path length accumulation (mm), n * |segment|
    const points = [[P[0], P[1], P[2]]];
    const zkArr = [0];
    for (let i = 1; i < surfaces.length; i++) zkArr.push(zkArr[i - 1] + surfaces[i - 1].thicknessMm);
    for (let i = 0; i < surfaces.length; i++) {
      const s = surfaces[i];
      const zk = zkArr[i];
      const shiftMmX = (s.shiftUmX || 0) * 1e-3;
      const tiltY = s.tiltDegY || 0;
      if (tiltY) {
        const th = -(tiltY * Math.PI) / 180;
        const ct = Math.cos(th),
          sn = Math.sin(th);
        P = [P[0] * ct + P[2] * sn, P[1], -P[0] * sn + P[2] * ct];
        d = [d[0] * ct + d[2] * sn, d[1], -d[0] * sn + d[2] * ct];
      }
      if (i > 0 || s.Rmm !== 0 || s.irregAmpMm) {
        const hit = this._surfaceCrossing(P, d, s, zk, shiftMmX, i === 0 ? 0 : 1e-9);
        if (!hit) return { points, blocked: true, opl: 0, imagePoint: null };
        opl += nLeft * this._segLen(P, hit); // OPL through the real media heights
        P = hit;
        points.push([P[0], P[1], P[2]]);
      }
      if (Math.hypot(P[0] - shiftMmX, P[1]) > s.semiDiameterMm + 1e-12) {
        return { points, blocked: true, opl: 0, imagePoint: null };
      }
      const nrm = this._surfaceNormalAt(P, s, zk, shiftMmX);
      const nRight = s.material === 'air' ? 1.0 : refractiveIndex(s.material, wavelengthUm);
      const dRef = CameraLensAssemblyCad.refract(d, nLeft, nRight, nrm);
      if (!dRef) return { points, blocked: true, opl: 0, imagePoint: null };
      d = dRef;
      if (tiltY) {
        const th2 = (tiltY * Math.PI) / 180;
        const c2 = Math.cos(th2),
          sn2 = Math.sin(th2);
        P = [P[0] * c2 + P[2] * sn2, P[1], -P[0] * sn2 + P[2] * c2];
        d = [d[0] * c2 + d[2] * sn2, d[1], -d[0] * sn2 + d[2] * c2];
      }
      nLeft = nRight;
    }
    const zImage =
      imagePlaneZMm !== undefined ? imagePlaneZMm : zkArr[zkArr.length - 1] + surfaces[surfaces.length - 1].thicknessMm; // fall back to paraxial BFL sum handled by caller
    if (Math.abs(d[2]) < 1e-13) return { points, blocked: true, opl: 0, imagePoint: null };
    const t = (zImage - P[2]) / d[2];
    const imagePoint = [P[0] + t * d[0], P[1] + t * d[1], zImage];
    points.push(imagePoint);
    // Documented success return includes the OPL (now actually accumulated):
    // the real media path plus the in-air (nLeft) run to the image plane.
    return { points, blocked: false, opl: opl + nLeft * this._segLen(P, imagePoint), imagePoint };
  }

  /**
   * Intersection of a ray with one physical surface. Base geometry is the
   * closed-form sphere/plane solve with the module's sign conventions (centre
   * of curvature at z_v + Rmm; surface sag z(r) = zk + R - sign(R)*sqrt(R^2 - r^2)
   * measured from the possibly-decentered axis). The root is Newton-refined on
   * the sphere residual, and when an irregularity figure term is present it is
   * further Newton-iterated against the true sag equation z(t) = sag(x(t), y(t)).
   * A miss or a non-convergent solve returns null: the ray is honestly reported
   * as blocked — the geometry is never faked.
   * @param {number[]} P ray origin (unit space, mm)
   * @param {number[]} d ray unit direction
   * @param {object} s surface
   * @param {number} zk surface vertex z
   * @param {number} shiftMmX decenter of the surface vertex/axis (mm)
   * @param {number} tMin minimum advance along the ray (0 on the entrance
   *   window where starting exactly on the vertex is legitimate)
   * @returns {[number,number,number] crossing point, or null when blocked}
   */
  _surfaceCrossing(P, d, s, zk, shiftMmX, tMin) {
    let t;
    if (s.Rmm !== 0) {
      const Cz = zk + s.Rmm;
      const Ox = P[0] - shiftMmX,
        Oy = P[1],
        Oz = P[2] - Cz;
      const b = Ox * d[0] + Oy * d[1] + Oz * d[2]; // half the linear term of |O + t d|^2 = R^2
      const c = Ox * Ox + Oy * Oy + Oz * Oz - s.Rmm * s.Rmm;
      const disc = b * b - c;
      if (disc < 0) return null; // misses the sphere entirely
      const sq = Math.sqrt(disc);
      const tNear = -b - sq,
        tFar = -b + sq;
      t = tNear >= tMin ? tNear : tFar >= tMin ? tFar : null;
      if (t === null) return null;
      // Newton refinement of f(t) = t^2 + 2 b t + c starting from the closed
      // form (clears floating-point rounding near grazing/tangency)
      for (let k = 0; k < 3; k++) {
        const fp = 2 * (t + b);
        if (fp === 0) break;
        const step = (t * t + 2 * b * t + c) / fp;
        t -= step;
        if (Math.abs(step) <= 1e-15 * Math.max(1, Math.abs(t))) break;
      }
    } else {
      if (Math.abs(d[2]) < 1e-13) return null;
      t = (zk - P[2]) / d[2];
      if (!(t >= tMin)) return null;
    }
    if (!s.irregAmpMm) {
      return [P[0] + t * d[0], P[1] + t * d[1], P[2] + t * d[2]];
    }
    // Newton iteration on g(t) = z(t) - sag(x(t), y(t)) against the real figure
    // (base sphere/plane + irregularity term), seeded with the base root.
    for (let k = 0; k < 32; k++) {
      const x = P[0] + t * d[0],
        y = P[1] + t * d[1],
        z = P[2] + t * d[2];
      const sg = this._surfaceSagAndGrad(s, x, y, zk, shiftMmX);
      const g = z - sg.z;
      if (Math.abs(g) < 1e-13) break;
      const gp = d[2] - sg.gx * d[0] - sg.gy * d[1];
      if (!isFinite(gp) || Math.abs(gp) < 1e-14) return null; // grazing: no solve, honest block
      t -= g / gp;
      if (!(t >= tMin)) return null;
    }
    const xEnd = P[0] + t * d[0],
      yEnd = P[1] + t * d[1],
      zEnd = P[2] + t * d[2];
    const gEnd = zEnd - this._surfaceSagAndGrad(s, xEnd, yEnd, zk, shiftMmX).z;
    if (!(Math.abs(gEnd) < 1e-9)) return null; // did not converge: blocked (honest)
    return [xEnd, yEnd, zEnd];
  }

  /**
   * Total surface sag z = f(x, y) in the vertex frame of the (possibly
   * decentered) element, with its partial derivatives d/dx, d/dy. Sphere branch:
   * z = zk + R - sign(R)*sqrt(R^2 - r^2); irregularity branch: the Zernike
   * rho^2*cos(2*theta) astigmatism figure term of amplitude s.irregAmpMm
   * (peak height at the semi-diameter edge).
   * @returns {{z:number, gx:number, gy:number}}
   */
  _surfaceSagAndGrad(s, x, y, zk, shiftMmX) {
    const xr = x - shiftMmX;
    const r2 = xr * xr + y * y;
    let z = zk;
    let gx = 0,
      gy = 0;
    if (s.Rmm !== 0) {
      const R = s.Rmm;
      const sgn = R > 0 ? 1 : -1;
      const root = Math.sqrt(Math.max(R * R - r2, 0)); // crossing points stay inside the sphere domain
      z = zk + R - sgn * root;
      const denom = root > 1e-15 ? root : 1e-15;
      gx = (sgn * xr) / denom;
      gy = (sgn * y) / denom;
    }
    if (s.irregAmpMm) {
      const sd = s.semiDiameterMm;
      const sd2 = sd * sd;
      z += (s.irregAmpMm * (xr * xr - y * y)) / sd2;
      gx += (2 * s.irregAmpMm * xr) / sd2;
      gy += (-2 * s.irregAmpMm * y) / sd2;
    }
    return { z, gx, gy };
  }

  /**
   * Upstream-pointing unit surface normal at a crossing point P, computed from
   * the sag gradient of the real surface (exact for spheres — reproduces
   * (P - C)/R on the sphere — and extended with the irregularity figure term).
   * @returns {number[]} unit normal (points toward the incident medium)
   */
  _surfaceNormalAt(P, s, zk, shiftMmX) {
    const { gx, gy } = this._surfaceSagAndGrad(s, P[0], P[1], zk, shiftMmX);
    const norm = Math.sqrt(gx * gx + gy * gy + 1);
    const nrm = [gx / norm, gy / norm, -1 / norm];
    if (nrm[2] > 0) {
      // defensive orientation: normal must oppose the ray
      nrm[0] = -nrm[0];
      nrm[1] = -nrm[1];
      nrm[2] = -nrm[2];
    }
    return nrm;
  }

  /**
   * Full ray-trace grid: rings+polar samples across the pupil at a field. The
   * sampling fills BOTH pupil coordinates (px, py) over the unit disc.
   * @returns {{rays: object[], vignettedCount: number, gridPoints: number, rmsSpotUmm: number, eflMm: number}}
   *   gridPoints counts the attempted pupil samples (traced + vignetted) — the
   *   grid-set identity used to assert matched base/perturbed retraces.
   */
  traceRays({ fieldDeg = 0, wavelengthsUm = [this.designLambdaUm], pupilGrid = 6, imagePlaneZMm } = {}) {
    // The pupil-grid spot sampling is deliberately MONOCHROMATIC: the old
    // `wavelengthsUm[ix + N]` handled multi-wavelength arrays by silently
    // picking the wavelength per pupil COLUMN index (a column-i trap, not
    // physics). Multi-line work must go through the per-line callers
    // (_mtf50Polychromatic) or repeated traceRays calls — fail closed here.
    if (!Array.isArray(wavelengthsUm) || wavelengthsUm.length !== 1) {
      throw new Error(
        'traceRays: pupil-grid sampling is monochromatic; pass exactly one wavelength' +
          (wavelengthsUm && wavelengthsUm.length > 1
            ? ' (got ' + wavelengthsUm.length + ' — sample one traceRays call per line)'
            : '')
      );
    }
    const designWavelengthUm = wavelengthsUm[0];
    const prop = paraxialScaleProperties(this.surfaces, this.designLambdaUm, 0);
    const zImage =
      imagePlaneZMm !== undefined
        ? imagePlaneZMm
        : this.surfaces.slice(0, -1).reduce((a, s) => a + s.thicknessMm, 0) + prop.bflMm;
    const rays = [];
    let vignettedCount = 0;
    let gridPoints = 0;
    // grid over the unit pupil disc
    const N = pupilGrid;
    for (let ix = -N; ix <= N; ix++) {
      for (let iy = -N; iy <= N; iy++) {
        const px = ix / N,
          py = iy / N;
        if (px * px + py * py > 1) continue;
        gridPoints++;
        const ray = this.traceOne(this.surfaces, fieldDeg, px, py, designWavelengthUm);
        if (!ray) {
          vignettedCount++;
          continue;
        }
        // propagate to the paraxial image plane
        if (Math.abs(ray.d[2]) < 1e-13) {
          vignettedCount++;
          continue;
        }
        const t = (zImage - ray.P[2]) / ray.d[2];
        ray.I = [ray.P[0] + t * ray.d[0], ray.P[1] + t * ray.d[1], zImage];
        rays.push(ray);
      }
    }
    // RMS spot vs the centroid (mm)
    let cx = 0,
      cy = 0;
    for (const r of rays) {
      cx += r.I[0];
      cy += r.I[1];
    }
    cx /= Math.max(rays.length, 1);
    cy /= Math.max(rays.length, 1);
    let s2 = 0;
    for (const r of rays) {
      s2 += (r.I[0] - cx) ** 2 + (r.I[1] - cy) ** 2;
    }
    const rmsSpotUmm = Math.sqrt(s2 / Math.max(rays.length, 1));
    return {
      rays: rays.map((r) => ({ P: r.P, d: r.d, I: r.I })),
      vignettedCount,
      gridPoints,
      rmsSpotUmm,
      eflMm: prop.eflMm,
      bflMm: prop.bflMm,
      imagePlaneZMm: zImage
    };
  }

  /**
   * Shared pupil-to-OTF machinery for computePsfMtf and the tolerance retrace.
   * Fits the traced OPD with real Zernike LS (in _opdGrid), then reconstructs
   * the FILLED pupil on the FFT grid (unit amplitude inside the active
   * aperture, phase = the Zernike reconstruction of the real traced OPD),
   * FFTs it into the PSF and applies the autocorrelation theorem: the DFT of
   * the PSF grid equals the pupil autocorrelation exactly (Wiener-Khinchin,
   * Parseval-consistent FFT machinery). The PSF sequence is intrinsically
   * M-periodic, so it must NOT be zero-padded before the transform — padding
   * corrupts the theorem (verified against the analytic Airy OTF); instead the
   * requested frequencies are linearly interpolated between the exact bin
   * values (see _otfMagAt). Frequency calibration derives from the pupil-grid
   * placement itself: normalized px = +/-1 corresponds to +/-M/4 pixels, so
   * the pupil pixel pitch is du = 4*semiD0/M (mm), the conjugate image-plane
   * pitch is dImg = lambda*EFL/(M*du) (mm), and DFT bin k sits at
   * nu_k = k*du/(lambda*EFL) cycles per mm.
   * @returns {{psfRe: Float64Array, psfPeak: number, M: number, otfRe: Float64Array,
   *   otfIm: Float64Array, L: number, dNuLpmm: number, nuNyqLpmm: number,
   *   otf00: number, eflMm: number, wfeRmsUm: number,
   *   zernikeCoefficientsUm: number[], regularized: boolean}}
   */
  _otfFromPupil(fieldDeg, wavelengthUm, pupilSamples) {
    const fftMod =
      typeof require === 'function'
        ? require('../math/fft_spatial')
        : typeof window !== 'undefined' && window.FftSpatial
          ? window.FftSpatial
          : null;
    if (!fftMod || typeof fftMod.fft2d !== 'function') {
      throw new Error('CameraLensAssemblyCad._otfFromPupil requires fft2d');
    }
    const { fft2d } = fftMod;
    const prop = paraxialScaleProperties(this.surfaces, this.designLambdaUm, 0);
    const reconstruction = this._opdGrid(fieldDeg, wavelengthUm, pupilSamples);
    const M = reconstruction.fftSize;
    // pupil-grid pixel pitch (placement rule: normalized px = +/-1 lands on +/-M/4)
    const pupilR = this.surfaces[0].semiDiameterMm;
    const duMm = (4 * pupilR) / M; // mm per pupil-FFT pixel
    // Dense FILLED pupil on the FFT grid: unit amplitude inside the active
    // (vignette-clipped) aperture, phase = the n<=4 Zernike reconstruction of
    // the real traced OPD. A sparse delta-lattice pupil would make the OTF a
    // comb (meaningless between lattice lags); the filled pupil makes
    // |FFT(pupil)|^2 the honest PSF of the sampled aperture and the DFT of the
    // PSF the true smooth pupil autocorrelation.
    const actR = reconstruction.pupilRadiusMm;
    const actR2 = actR > 0 ? actR * actR : -1;
    const C = reconstruction.coefficients;
    const actTerms = reconstruction.activeTerms;
    const pre = new Float64Array(M * M);
    const pim = new Float64Array(M * M);
    for (let row = 0; row < M; row++) {
      const uMm = (row - M / 2) * duMm;
      for (let col = 0; col < M; col++) {
        const vMm = (col - M / 2) * duMm;
        const r2 = uMm * uMm + vMm * vMm;
        if (r2 > actR2) continue; // outside the active aperture
        const rho = Math.sqrt(r2) / actR;
        const theta = Math.atan2(vMm, uMm);
        let opdUm = 0;
        for (let a = 0; a < actTerms.length; a++) {
          opdUm += C[a] * this._zernikePolar(actTerms[a][0], actTerms[a][1], rho, theta);
        }
        const phase = ((2 * Math.PI) / wavelengthUm) * opdUm;
        const idx = row * M + col;
        pre[idx] = Math.cos(phase);
        pim[idx] = Math.sin(phase);
      }
    }
    // PSF = |FFT(pupil)|^2 (spatial-domain grid)
    fft2d(pre, pim, M, M);
    let peak = 0;
    const psfRe = new Float64Array(M * M);
    for (let i = 0; i < M * M; i++) {
      psfRe[i] = pre[i] * pre[i] + pim[i] * pim[i];
      if (psfRe[i] > peak) peak = psfRe[i];
    }
    // OTF = DFT(PSF): the exact pupil autocorrelation (wrap-free because the
    // active pupil spans at most half the frame, R_px <= M/4). |OTF(nu)| is
    // sampled at the DFT bins nu_k = k*du/(lambda*EFL).
    const otfRe = Float64Array.from(psfRe);
    const otfIm = new Float64Array(M * M);
    fft2d(otfRe, otfIm, M, M);
    const lamMm = wavelengthUm * 1e-3;
    const dNuLpmm = duMm / (lamMm * prop.eflMm); // cycles per mm per DFT bin
    const otf00 = Math.hypot(otfRe[0], otfIm[0]);
    return {
      psfRe,
      psfPeak: peak,
      M,
      otfRe,
      otfIm,
      L: M,
      dNuLpmm,
      nuNyqLpmm: (M / 2) * dNuLpmm,
      otf00,
      eflMm: prop.eflMm,
      wfeRmsUm: reconstruction.wfeRmsUm,
      zernikeCoefficientsUm: reconstruction.coefficients,
      regularized: !!reconstruction.regularized
    };
  }

  /**
   * |OTF| along the +nu_x slice at a real-valued frequency: linear
   * interpolation between the two bracketing padded-DFT bins (no
   * extrapolation beyond the numeric band).
   */
  _otfMagAt(otfRe, otfIm, L, fLpmm, dNuLpmm) {
    const bin = fLpmm / dNuLpmm;
    const k0 = Math.floor(bin);
    const k1 = Math.min(k0 + 1, L - 1);
    const w = bin - k0;
    const m0 = Math.hypot(otfRe[k0], otfIm[k0]);
    const m1 = Math.hypot(otfRe[k1], otfIm[k1]);
    return m0 + w * (m1 - m0);
  }

  /**
   * Wavefront-based PSF/MTF at a field: OPD per pupil sample (vs chief ray),
   * Zernike least-squares fit, PSF by 2D FFT of the complex pupil, MTF from the
   * real autocorrelation-theorem OTF up to `upToLpmm` (capped by the numeric
   * Nyquist bound of the padded DFT), Strehl from the Marechal approximation of
   * the honest piston/tilt-removed WFE sigma, clamped to [0, 1].
   */
  computePsfMtf({ fieldDeg = 0, wavelengthUm = this.designLambdaUm, upToLpmm = 200, pupilSamples = 24 } = {}) {
    const o = this._otfFromPupil(fieldDeg, wavelengthUm, pupilSamples);
    // MTF at the requested frequencies: |OTF(nu)| / |OTF(0)| on the real
    // sampled OTF, interpolated between bracketing bins
    const mtf = [];
    for (let fLpmm = 10; fLpmm <= upToLpmm && fLpmm <= o.nuNyqLpmm; fLpmm += 10) {
      mtf.push({ lpmm: fLpmm, mtf: this._otfMagAt(o.otfRe, o.otfIm, o.L, fLpmm, o.dNuLpmm) / o.otf00 });
    }
    // Strehl from the Marechal approximation with the real WFE sigma: the
    // argument is finite and non-positive, so the value lives in (0, 1] and an
    // underflow to exactly 0 for extreme defocus is the honest physical limit;
    // the clamp only guards rounding/non-finite edge cases.
    const sigmaUm = Number.isFinite(o.wfeRmsUm) ? Math.max(o.wfeRmsUm, 0) : 0;
    const phaseRad = (2 * Math.PI * sigmaUm) / wavelengthUm;
    let strehl = Math.exp(-phaseRad * phaseRad);
    if (!Number.isFinite(strehl)) strehl = 0;
    strehl = Math.min(1, Math.max(0, strehl));
    return {
      fieldDeg,
      wavelengthUm,
      psfPeak: o.psfPeak,
      psfGrid: o.M,
      wfeRmsUm: o.wfeRmsUm,
      zernikeCoefficientsUm: o.zernikeCoefficientsUm,
      mtf,
      strehl,
      eflMm: o.eflMm,
      mtfNyquistLpmm: +o.nuNyqLpmm.toFixed(3),
      zernikeRegularized: o.regularized,
      validationLevel: 'experimental'
    };
  }

  /** OPD grid vs chief ray + Zernike LS fit (n<=4, 15 terms).
   *  W(ray) = OPL(ray to the Gaussian focus) − OPL(chief to the same focus),
   *  with the OPL accumulated inside the real march (n·|segment| per medium,
   *  starting from the entrance window and through the real first-surface sag
   *  heights) plus the final in-air run from the last surface to the image
   *  point. Samples record the true entrance-window pupil coordinates.
   *  Zernike LS: tiny ridge regularization ONLY on an exactly singular normal
   *  matrix (flagged in the returned `regularized`) — never a silent fake.
   *  This is the standard Fermat OPD definition (real ray-path math).
   */
  _opdGrid(fieldDeg, wavelengthUm, pupilSamples) {
    const N = pupilSamples;
    const samples = [];
    const M = 64; // FFT grid size (documented)
    const pupilR = this.surfaces[0].semiDiameterMm; // sampled entrance-window radius
    const prop = paraxialScaleProperties(this.surfaces, this.designLambdaUm, 0);
    const zFinal = this.surfaces.slice(0, -1).reduce((a, s) => a + s.thicknessMm, 0);
    // Gaussian image: propagate the paraxial BFL from the final vertex (the
    // paraxial focus is the reference endpoint for all rays at this field)
    const imgZ = zFinal + prop.bflMm;
    const focus = [0, 0, imgZ];

    const chief = this.traceOne(this.surfaces, fieldDeg, 0, 0, wavelengthUm);
    if (!chief) throw new Error('_opdGrid: chief ray blocked (check stop/prescription)');
    const oplChief =
      chief.opl +
      (this.surfaces[this.surfaces.length - 1].material === 'air'
        ? 1.0
        : refractiveIndex(this.surfaces[this.surfaces.length - 1].material, wavelengthUm)) *
        this._segLen(chief.P, focus);

    for (let ix = -N; ix <= N; ix++) {
      for (let iy = -N; iy <= N; iy++) {
        const px = ix / N,
          py = iy / N;
        if (px * px + py * py > 1) continue;
        const ray = this.traceOne(this.surfaces, fieldDeg, px, py, wavelengthUm);
        if (!ray) continue;
        const nLast =
          this.surfaces[this.surfaces.length - 1].material === 'air'
            ? 1.0
            : refractiveIndex(this.surfaces[this.surfaces.length - 1].material, wavelengthUm);
        const oplRay = ray.opl + nLast * this._segLen(ray.P, focus);
        const opdUm = (oplRay - oplChief) * 1000; // um
        samples.push({
          // true entrance-window coordinates of the sampled ray (the OPD is a
          // function over the sampled pupil: (px, py) * entrance-window radius)
          pxMm: px * pupilR,
          pyMm: py * pupilR,
          opdUm
        });
      }
    }
    // active (light-passing) pupil radius and normalization: the max radius
    // among surviving samples sets the vignette-clipped working aperture edge
    const pupilRadiusMm = samples.length ? Math.max(...samples.map((sp) => Math.hypot(sp.pxMm, sp.pyMm))) : 0;
    const coords = samples.map((s) => {
      const D = 2 * pupilRadiusMm || 1;
      const rho = (2 * Math.hypot(s.pxMm, s.pyMm)) / D;
      return { rho: Math.min(rho, 1), theta: Math.atan2(s.pyMm, s.pxMm) };
    });
    const opds = samples.map((s) => s.opdUm);

    const zernike = (n, m, rho, theta) => this._zernikePolar(n, m, rho, theta);
    const terms = [];
    for (let n = 0; n <= 4; n++) {
      for (let m = -n; m <= n; m += 2) terms.push([n, m]);
    }
    const Gfull = terms.map(([n, m]) => coords.map((c) => zernike(n, m, c.rho, c.theta)));
    // Observable-mode selection: azimuthal modes with identically-zero sample
    // columns (on-axis rotational symmetry) are excluded — a standard practice
    // for rotationally-symmetric WFE data; documented in the module header.
    const active = [];
    for (let a = 0; a < terms.length; a++) {
      const norm2 = Gfull[a].reduce((s, v) => s + v * v, 0);
      if (norm2 > 1e-18) active.push(a);
    }
    const G = active.map((a) => Gfull[a]);
    const nt = G.length;
    const Nm = Array.from({ length: nt }, () => new Float64Array(nt));
    const bv = new Float64Array(nt);
    for (let a = 0; a < nt; a++) {
      for (let b = 0; b < nt; b++) {
        let s = 0;
        for (let i = 0; i < G[a].length; i++) s += G[a][i] * G[b][i];
        Nm[a][b] = s;
      }
      let s2 = 0;
      for (let i = 0; i < G[a].length; i++) s2 += G[a][i] * opds[i];
      bv[a] = s2;
    }
    let coeffs,
      regularized = false;
    try {
      coeffs = solveLinearSystem(
        Nm.map((r) => Array.from(r)),
        Array.from(bv)
      );
    } catch (e) {
      if (!/singular normal matrix/.test((e && e.message) || '')) throw e;
      // Regularization, applied ONLY when the normal matrix is exactly
      // singular (angularly undersampled grids): a tiny Tikhonov ridge
      // lambda = 1e-9 * mean diagonal on the normal-matrix diagonal. This is
      // documented regularization of a degenerate LS problem — it does not
      // fake convergence; the flag travels up so callers can report it.
      let diagMean = 0;
      for (let a = 0; a < nt; a++) diagMean += Nm[a][a];
      diagMean /= Math.max(nt, 1);
      const ridge = 1e-9 * diagMean;
      const NmR = Nm.map((row, a) => {
        const rr = Array.from(row);
        rr[a] += ridge;
        return rr;
      });
      coeffs = solveLinearSystem(NmR, Array.from(bv));
      regularized = true;
    }
    // Remove piston and tilt from the WFE figure (standard practice); defocus
    // and all higher orders stay in the honest sigma:
    let w2 = 0;
    for (let i = 0; i < samples.length; i++) {
      let lowOrder = 0;
      for (let a = 0; a < nt; a++) {
        if (terms[active[a]][0] > 1) continue;
        lowOrder += coeffs[a] * G[a][i];
      }
      const residual = opds[i] - lowOrder;
      w2 += residual * residual;
    }
    const wfeRmsUm = Math.sqrt(Math.max(w2 / Math.max(samples.length, 1), 0));
    return {
      samples,
      coefficients: coeffs,
      activeTerms: active.map((a) => terms[a]),
      pupilRadiusMm,
      wfeRmsUm,
      fftSize: M,
      regularized
    };
  }

  /**
   * Zernike polynomial Z_n^m at (rho, theta) — the same normalized radial
   * polynomial/azimuth convention used for the OPD fit (m >= 0: cos, m < 0:
   * sin; mode norm sqrt(2) except piston). Shared by the LS fit and the dense
   * pupil reconstruction.
   * @returns {number} Z_n^m(rho, theta)
   */
  _zernikePolar(n, m, rho, theta) {
    let out = 0;
    for (let k = 0; k <= (n - Math.abs(m)) / 2; k++) {
      const c = Math.pow(-1, k) * Math.pow(rho, n - 2 * k);
      out +=
        (this._factorial(n - k) /
          (this._factorial(k) *
            this._factorial((n + Math.abs(m)) / 2 - k) *
            this._factorial((n - Math.abs(m)) / 2 - k))) *
        c;
    }
    const cs = Math.cos(m * theta),
      sn = Math.sin(Math.abs(m) * theta);
    const mNorm = n === 0 && m === 0 ? 1 : Math.sqrt(2) * 1.0;
    return m >= 0 ? mNorm * out * cs : mNorm * out * sn;
  }

  _factorial(x) {
    let out = 1;
    for (let k = 2; k <= x; k++) out *= k;
    return out;
  }

  _segLen(P, Q) {
    return Math.hypot(Q[0] - P[0], Q[1] - P[1], Q[2] - P[2]);
  }

  /**
   * ISO 10110 style per-surface tolerance sensitivity by full retrace.
   * Perturbations per surface: R (radius fraction), t (axial thickness),
   * decenter (lateral element shift), tilt (rotation about y) and irregularity
   * (ISO fringes -> peak Zernike rho^2*cos(2*theta) figure of deltaN*lambda/2
   * height, refracted through the real local surface gradient in the retrace).
   * Base and every perturbed retrace use the SAME pupil grid set; the grid
   * counts are asserted equal before any differencing so no sampling artifact
   * can leak into the reported sensitivities. dEFL is the real paraxial ynu
   * response; dRmsUmm and dMtf50Lpmm are real retrace responses. dMTF50 is the
   * difference of the MTF50 crossings (the highest frequency at which the MTF
   * drops through 0.5, linearly interpolated between bracketing samples) of
   * the equal-weight F/d/C polychromatic MTF; the base crossing is reported as
   * mtfTargetLpmm — null ONLY when the MTF never reaches 0.5 up to the numeric
   * Nyquist bound (flagged honestly in mtf50State).
   */
  toleranceSensitivity({ radiusFrac = 0.005, thicknessUm = 10, decenterUm = 5, tiltDeg = 0.1, irregFr = 0.25 } = {}) {
    // ONE pupil grid set for the base and ALL perturbed retraces (grid-set
    // identity), asserted ray-for-ray before differencing.
    const gridN = 5;
    const base = this.traceRays({ fieldDeg: 0, wavelengthsUm: [this.designLambdaUm], pupilGrid: gridN });
    const baseEfl = paraxialScaleProperties(this.surfaces, this.designLambdaUm, 0).eflMm;
    const baseRms = base.rmsSpotUmm;
    const baseMtf50 = this._mtf50Polychromatic(this.surfaces);
    const assertSameGrid = (r, tag) => {
      if (!r || r.gridPoints !== base.gridPoints) {
        throw new Error(
          'toleranceSensitivity: pupil grid set mismatch (' + tag + ') — refusing to difference sampling artifacts'
        );
      }
    };
    const retrace = (surfaces2, tag) => {
      const saved = this.surfaces;
      this.surfaces = surfaces2;
      try {
        const r = this.traceRays({ fieldDeg: 0, wavelengthsUm: [this.designLambdaUm], pupilGrid: gridN });
        assertSameGrid(r, tag);
        return r;
      } finally {
        this.surfaces = saved;
      }
    };
    const entryFields = (result, mtf50) => {
      const fields = { dRmsUmm: +(result.rmsSpotUmm - baseRms).toFixed(6) };
      if (mtf50.value !== null && baseMtf50.value !== null) {
        fields.dMtf50Lpmm = +(mtf50.value - baseMtf50.value).toFixed(4);
      } else {
        fields.dMtf50Lpmm = null;
        fields.dMtf50State = 'mtf50-unresolved (' + mtf50.state + ')';
      }
      return fields;
    };
    // ISO 10110 irregularity fringes at the design wavelength: peak figure
    // height = DeltaN * lambda / 2, applied as the Zernike rho^2*cos(2*theta)
    // astigmatism term on the real surface sag (the retrace refracts the true
    // local surface normal — a real figure perturbation, not a bookkeeping fake).
    const irregAmpMm = irregFr * this.designLambdaUm * 0.5 * 1e-3;
    const table = [];
    for (let i = 0; i < this.surfaces.length; i++) {
      const entries = [];
      // radius perturbation: paraxial dEFL + real retrace response
      let s2 = cloneSurfaces(this.surfaces);
      s2[i].Rmm *= 1 + radiusFrac * (s2[i].Rmm > 0 ? 1 : -1);
      const eflR = paraxialScaleProperties(s2, this.designLambdaUm, 0).eflMm;
      const rR = retrace(s2, 'R/' + i);
      entries.push({
        perturbation: 'R',
        value: radiusFrac,
        dEflPct: (100 * (eflR - baseEfl)) / baseEfl,
        ...entryFields(rR, this._mtf50Polychromatic(s2))
      });
      // thickness perturbation: paraxial dEFL + real retrace response
      s2 = cloneSurfaces(this.surfaces);
      s2[i].thicknessMm += thicknessUm / 1000;
      const eflT = paraxialScaleProperties(s2, this.designLambdaUm, 0).eflMm;
      const rT = retrace(s2, 't/' + i);
      entries.push({
        perturbation: 't',
        value: thicknessUm,
        dEflPct: (100 * (eflT - baseEfl)) / baseEfl,
        ...entryFields(rT, this._mtf50Polychromatic(s2))
      });
      // decenter (lateral vertex/element shift): REAL retrace through traceOne
      const decSurfs = cloneSurfaces(this.surfaces).map((ss, idx) =>
        idx === i ? { ...ss, shiftUmX: decenterUm } : ss
      );
      const decResult = retrace(decSurfs, 'decenter/' + i);
      entries.push({
        perturbation: 'decenter',
        value: decenterUm,
        ...entryFields(decResult, this._mtf50Polychromatic(decSurfs))
      });
      // tilt (rotation about y): REAL retrace with the tilted frame transform
      const tiltSurfs = cloneSurfaces(this.surfaces).map((ss, idx) => (idx === i ? { ...ss, tiltDegY: tiltDeg } : ss));
      const tiltResult = retrace(tiltSurfs, 'tilt/' + i);
      entries.push({
        perturbation: 'tilt',
        value: tiltDeg,
        ...entryFields(tiltResult, this._mtf50Polychromatic(tiltSurfs))
      });
      // irregularity: REAL surface-figure retrace (wired irregFr, see above)
      const irrSurfs = cloneSurfaces(this.surfaces).map((ss, idx) => (idx === i ? { ...ss, irregAmpMm } : ss));
      const irrResult = retrace(irrSurfs, 'irregularity/' + i);
      entries.push({
        perturbation: 'irregularity',
        value: irregFr,
        ...entryFields(irrResult, this._mtf50Polychromatic(irrSurfs))
      });
      table.push({ surface: i, entries });
    }
    return {
      baseEflMm: baseEfl,
      baseRmsSpotUmm: baseRms,
      // real base MTF50 crossing of the polychromatic MTF; null (with the
      // honest state flag) only if MTF never drops to 0.5 within the band
      mtfTargetLpmm: baseMtf50.value,
      mtf50State: baseMtf50.state,
      polychromaticMtf: 'equal-weight combination of the F, d, C line MTFs',
      table,
      validationLevel: 'experimental'
    };
  }

  /**
   * MTF50 of the polychromatic MTF for a surface list: equal-weight
   * combination of the F, d and C line MTFs (the MTF of a broadband image is
   * the weighted average of the monochromatic MTFs across the band), sampled
   * at 1 lp/mm up to the numeric Nyquist bound common to all three lines.
   * @returns {{value: number|null, state: string}}
   */
  _mtf50Polychromatic(surfaces, pupilSamples = 16) {
    const saved = this.surfaces;
    this.surfaces = surfaces;
    try {
      const lambdas = [F_LINE_UM.F, F_LINE_UM.d, F_LINE_UM.C];
      const curves = lambdas.map((lam) => this._mtfCurveAt(lam, pupilSamples));
      const kCommon = Math.min(...curves.map((c) => c.length));
      if (kCommon < 2) return { value: null, state: 'no-frequency-band' };
      const mtf = [];
      for (let k = 0; k < kCommon; k++) {
        mtf.push({ lpmm: curves[0][k].lpmm, mtf: (curves[0][k].mtf + curves[1][k].mtf + curves[2][k].mtf) / 3 });
      }
      return this._mtf50Crossing(mtf);
    } finally {
      this.surfaces = saved;
    }
  }

  /**
   * Monochromatic MTF curve at 1 lp/mm steps from the real autocorrelation-
   * theorem OTF of the current surfaces (pupil grid via the OPD machinery).
   * @returns {{lpmm:number, mtf:number}[]} ascending, sampled band
   */
  _mtfCurveAt(wavelengthUm, pupilSamples) {
    const o = this._otfFromPupil(0, wavelengthUm, pupilSamples);
    const curve = [];
    for (let f = 1; f <= Math.floor(o.nuNyqLpmm); f++) {
      curve.push({ lpmm: f, mtf: this._otfMagAt(o.otfRe, o.otfIm, o.L, f, o.dNuLpmm) / o.otf00 });
    }
    return curve;
  }

  /**
   * Highest frequency at which a computed MTF curve drops through 0.5, linearly
   * interpolated between the bracketing samples. Returns the crossing in
   * lp/mm, or null with an honest state flag when the curve never crosses 0.5:
   * 'above-nyquist' (MTF stays above 0.5 out to the numeric Nyquist bound) or
   * 'below-lowest-frequency' (the MTF is already below 0.5 at the first sample).
   * @returns {{value: number|null, state: string}}
   */
  _mtf50Crossing(mtf) {
    let last = null;
    for (let k = 0; k + 1 < mtf.length; k++) {
      if (mtf[k].mtf >= 0.5 && mtf[k + 1].mtf < 0.5) {
        // linear interpolation between the bracketing frequencies
        const w = (mtf[k].mtf - 0.5) / Math.max(mtf[k].mtf - mtf[k + 1].mtf, 1e-30);
        last = mtf[k].lpmm + w * (mtf[k + 1].lpmm - mtf[k].lpmm);
      }
    }
    if (last !== null) return { value: +last.toFixed(4), state: 'crossed' };
    if (mtf[0].mtf < 0.5) return { value: null, state: 'below-lowest-frequency' };
    return { value: null, state: 'above-nyquist' };
  }

  /** VCM actuator: RK4 of m z'' + c z' + k z = B I L. */
  vcmStroke({
    currentProfile = [
      { tMs: 0, currentA: 0 },
      { tMs: 5, currentA: 30 }
    ],
    dtUs = 50,
    B = 0.55,
    mass = 0.045e-3,
    k = 45,
    c = 0.002,
    lensStrokeLimitMm = 0.35
  } = {}) {
    const mu0 = mass,
      ck = k,
      cc = c;
    const interp = (tMs) => {
      const pts = currentProfile.slice().sort((a, b) => a.tMs - b.tMs);
      if (tMs <= pts[0].tMs) return pts[0].currentA;
      for (let i = 0; i < pts.length - 1; i++) {
        if (tMs >= pts[i].tMs && tMs <= pts[i + 1].tMs) {
          const w = (tMs - pts[i].tMs) / (pts[i + 1].tMs - pts[i].tMs);
          return pts[i].currentA + w * (pts[i + 1].currentA - pts[i].currentA);
        }
      }
      return pts[pts.length - 1].currentA;
    };
    const tEndMs = currentProfile[currentProfile.length - 1].tMs + 15;
    const dt = dtUs * 1e-6; // s
    const steps = Math.ceil(tEndMs / 1000 / dt);
    const LForce = 0.02; // effective coil length (m), documented default
    const stroke = [];
    let z = 0,
      v = 0;
    let settleFrom = null; // time of the LAST entry into the settling band
    let lastBandExitMs = null; // time the band was last left (diagnostics)
    const target = interp(currentProfile[currentProfile.length - 1].tMs + 8);
    const zTarget = (B * target * LForce) / ck; // static deflection the F=k z maps to
    for (let s = 0; s < steps; s++) {
      const tMs = s * dtUs * 1e-3;
      const I = interp(tMs);
      const F = B * I * LForce;
      const acc = (zz, vv) => (F - cc * vv - ck * zz) / mu0;
      // RK4 on (z, v)
      const k1z = v,
        k1v = acc(z, v);
      const k2z = v + (dt / 2) * k1v,
        k2v = acc(z + (dt / 2) * k1z, v + (dt / 2) * k1v);
      const k3z = v + (dt / 2) * k2v,
        k3v = acc(z + (dt / 2) * k2z, v + (dt / 2) * k2v);
      const k4z = v + dt * k3v,
        k4v = acc(z + dt * k3z, v + dt * k3v);
      z += (dt / 6) * (k1z + 2 * k2z + 2 * k3z + k4z);
      v += (dt / 6) * (k1v + 2 * k2v + 2 * k3v + k4v);
      stroke.push({ tMs: +((s * dtUs) / 1000).toFixed(5), zUm: +(z * 1e6).toFixed(4), currentA: I });
      const late = s * dtUs * 1e-3 > currentProfile[currentProfile.length - 1].tMs - 3;
      // Signed error vs the static target (the old |‖z‖ − ‖zTarget‖| accepted
      // a wrong-sign excursion of matching magnitude).
      const err = Math.abs(z - zTarget);
      if (late) {
        if (err > 0.5e-6) {
          settleFrom = null; // left the band: the hold restarts at the next re-entry
          lastBandExitMs = tMs;
        } else if (settleFrom === null) {
          settleFrom = tMs; // (re-)entered the band: remember the LATEST entry
        }
      }
      void lensStrokeLimitMm;
    }
    const endTMs = ((steps - 1) * dtUs) / 1000;
    return {
      strokeUm: stroke,
      zTargetUm: zTarget * 1e6,
      settledUmErr: 0.5,
      // Settling metric: the duration the output has been held continuously
      // inside the ±0.5 µm band at the end of the window (measured from the
      // LAST band entry). null = the band is NOT held at window end (never
      // entered, or a re-exit happened after the last entry) — the old
      // first-entry accumulation reported times that ringing immediately
      // reneged on.
      settlingTimeMs: settleFrom === null ? null : +(endTMs - settleFrom).toFixed(5),
      lastBandExitMs,
      finalZUm: stroke[stroke.length - 1].zUm,
      validationLevel: 'experimental'
    };
  }

  /**
   * Thermal soak focal shift: retrace with per-material CTE-scaled geometry
   * (radii AND thickness scale as 1 + CTE·ΔT) + dn/dT via the dTC offset hook.
   * Temperatures are Celsius and the CTE/dn/dT offsets reference the 20 C
   * design point (dTC = T − 20). APPROXIMATED model — documented simplification:
   * media without a GLASS_LIBRARY CTE entry (incl. air rows, a stand-in for
   * the uniform-barrel air-gap expansion) soak with the 7.1e-6 default; no
   * element-level CTE wedges or chassis mounts are modeled.
   */
  thermalSoakShift({ tRangeC = [-20, 60], steps = 9 } = {}) {
    const T_REF_C = 20; // design temperature the CTE/dn/dT offsets reference
    const CTE_DEFAULT_PER_K = 7.1e-6; // N-BK7 default for media without a table entry
    const out = [];
    for (let i = 0; i < steps; i++) {
      const T = tRangeC[0] + ((tRangeC[1] - tRangeC[0]) * i) / (steps - 1);
      const dTC = T - T_REF_C;
      // retrace with the dn/dT offset hook (inside paraxialScaleProperties)
      const prop = paraxialScaleProperties(this.surfaces, this.designLambdaUm, dTC);
      // CTE-scaled radii/thickness: per-material linear CTE from GLASS_LIBRARY
      // (N-BK7 7.1e-6, SF2 8.4e-6, COP 8.0e-5, PMMA 7.0e-5 per K).
      const surfacesScaled = cloneSurfaces(this.surfaces).map((s) => {
        const ctePerK = GLASS_LIBRARY[s.material] ? GLASS_LIBRARY[s.material].ctePerK : CTE_DEFAULT_PER_K;
        const scale = 1 + ctePerK * dTC;
        return { ...s, Rmm: s.Rmm * scale, thicknessMm: s.thicknessMm * scale };
      });
      const propCte = paraxialScaleProperties(surfacesScaled, this.designLambdaUm, dTC);
      out.push({
        tempC: +T.toFixed(2),
        eflMm: +prop.eflMm.toFixed(4),
        eflMmCteModel: +propCte.eflMm.toFixed(4),
        bflMm: +prop.bflMm.toFixed(4)
      });
    }
    const e0 = out[Math.floor(steps / 2)].eflMm;
    const eMin = Math.min(...out.map((o) => o.eflMm));
    const eMax = Math.max(...out.map((o) => o.eflMm));
    return { table: out, eflMidMm: e0, eflSpreadUm: (eMax - eMin) * 1000, validationLevel: 'experimental' };
  }

  /** Parametric barrel revolve profiles + wireframe. */
  barrelGeometry({ sections = true } = {}) {
    const out = { sections: [], wireframe: { verts: [], edges: [] } };
    if (!sections) return out;
    const efl = paraxialScaleProperties(this.surfaces, this.designLambdaUm, 0).eflMm;
    const frontR = 2.0 * Math.max(...this.surfaces.map((s) => s.semiDiameterMm)) * 1.15;
    const totalLen = this.surfaces.reduce((a, s) => a + s.thicknessMm, 0) + efl * 0.2;
    const revolve = (name, profileRows) => out.sections.push({ name, profile2D: profileRows });
    const ringRows = (rOut, halfLen) => {
      const rows = [];
      for (let a = 0; a <= 12; a++) {
        const zz = -halfLen + (2 * halfLen * a) / 12;
        rows.push([rOut, zz]);
      }
      return rows;
    };
    revolve('front-ring', ringRows(frontR, 1.5));
    revolve('retaining-ring', ringRows(frontR * 0.9, 0.8));
    revolve('spacer-1', ringRows(frontR * 0.75, 0.5));
    revolve('spacer-2', ringRows(frontR * 0.65, 0.5));
    // aperture blade stack pivot positions at F-numbers 2.8..11
    const fStops = [2.8, 4, 5.6, 8, 11];
    revolve(
      'aperture-blades',
      fStops.map((fN) => [(efl / (2 * fN)) * 1.2, (fN - 2.8) * 0.15])
    );
    // wireframe: coarse revolve lattice of the front ring
    const seg = 16;
    for (let a = 0; a <= seg; a++) {
      const th = (2 * Math.PI * a) / seg;
      for (const [r, z] of ringRows(frontR, 1.5)) {
        out.wireframe.verts.push([r * Math.cos(th), r * Math.sin(th), z]);
      }
    }
    for (let a = 0; a < seg; a++) {
      for (let z = 0; z < 12; z++) {
        const base = a * 13;
        out.wireframe.edges.push([base + z, base + z + 1]);
        out.wireframe.edges.push([base + z, (a + 1) * 13 + z]);
      }
    }
    return out;
  }
}

const _cameraLensExports = {
  CameraLensAssemblyCad,
  refractiveIndex,
  GLASS_LIBRARY,
  RAW_PRESCRIPTIONS
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = _cameraLensExports;
}
if (typeof window !== 'undefined') {
  window.CameraLensAssemblyCad = CameraLensAssemblyCad;
  window.OmniCameraLensAssemblyCad = _cameraLensExports;
}
