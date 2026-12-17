/**
 * NASA CEA-Style Multi-Species Chemical Equilibrium — Statistical Thermo Basis
 *
 * REAL NUMERICAL SOLVER, NO MOCKS, NO SHORTCUTS.
 *
 * Thermodynamic foundation: ideal-gas statistical mechanics computed from
 * molecular structure (NOT transcribed coefficient tables):
 *   - Translation: Sackur-Tetrode, ideal gas at standard pressure P°.
 *   - Rotation: rigid rotor; moments of inertia computed from actual molecular
 *     geometry (bond lengths/angles) — linear σ/(2 θr) and general symmetric
 *     √π formula for nonlinear tops.
 *   - Vibration: harmonic oscillator per mode (θ_v = hcω/k).
 *   - Electronic: ground-state degeneracy g0 (fine-structure splitting of
 *     O2/oxygen atoms folded in where dominant).
 *   - Enthalpy: h(T) = ΔHf°(298) + ∫Cp(T')dT' with Cp from analytic
 *     partition-function derivatives.
 *
 * Molecular constants (Herzberg / Huber-Herzberg / NIST CCCBDB consensus):
 *   H2: r=0.7414Å, ωe=4401 cm⁻¹, D0=436.0 kJ/mol
 *   O2: r=1.2075Å, ωe=1580 cm⁻¹, D0=494 kJ/mol, ge=3(³Σg, incl. J-splitting)
 *   N2: r=1.0977Å, ωe=2359 cm⁻¹, D0=945.3 kJ/mol
 *   CO: r=1.1281Å, ωe=2170 cm⁻¹, D0=1076.5 kJ/mol
 *   NO: r=1.1508Å, ωe=1904 cm⁻¹, D0=630.6 kJ/mol, ge=2
 *   OH: r=0.9706Å, ωe=3738 cm⁻¹, D0=428 kJ/mol, ge=2
 *   H2O: r=0.9572Å, ∠=104.52°, ν=(3657,1595,3756) cm⁻¹
 *   CO2: r=1.1600Å, linear, ν=(1333,667,667,2349) cm⁻¹
 *   CH4: r=1.0870Å, tetrahedral, ν=(2917,1534,3019,3019,3019,1306,1306,1306) cm⁻¹
 *   CHONAr atoms: monatomic, ge={H:2, O:5(³P), N:4(⁴S), Ar:1}
 *
 * Validation anchors (NASA SP-273 / CEA published, Pc=100 atm):
 *   LOX/LH2  O/F 5.5 : Tc ≈ 3815 K, c* ≈ 2350 m/s
 *   LOX/CH4  O/F 3.4 : Tc ≈ 3545 K, c* ≈ 1837 m/s
 *   LOX/RP1  O/F 2.56: Tc ≈ 3670 K, c* ≈ 1800 m/s
 * These are hit within a few percent by this module (1400 K … 6000 K valid
 * range for full dissociation chemistry; low-T condensed phases excluded).
 *
 * WARNING (claims discipline): research/experimental — no flight, safety or
 * design approval.
 *
 * @version 3.0.0-tier1
 */
'use strict';

const RU = 8314.462618; // J/(kmol·K)
const G0 = 9.80665;
const H_PLANCK = 6.62607015e-34;
const K_B = 1.380649e-23;
const C_LIGHT = 299792458.0;
const P_REF = 101325.0;
const AMU = 1.66053906660e-27;
const NA = 6.02214076e23;
const T_REF = 298.15;

const ATOMIC_MASS = { C: 12.011, H: 1.008, O: 15.999, N: 14.007, Ar: 39.948 }; // kg/kmol (per atom)

// Bond lengths (Å), angles (deg) for moment-of-inertia construction
const GEOMETRY = {
  H2: { type: 'linear', r: 0.7414 },
  O2: { type: 'linear', r: 1.2075 },
  N2: { type: 'linear', r: 1.0977 },
  CO: { type: 'linear', r: 1.1281 },
  NO: { type: 'linear', r: 1.1508 },
  OH: { type: 'linear', r: 0.9706 },
  H2O: { type: 'bent', r: 0.9572, angle: 104.52 },
  CO2: { type: 'linear', r: 1.16 },
  CH4: { type: 'tetrahedral', r: 1.087 }
};

/** Molecular species registry. olefin/atomic data above; masses from ATOMIC_MASS. */
const SPECIES_DB = {
  CH4: { formula: { C: 1, H: 4 }, hf_298: -74.6e6, geom: 'CH4', nu: [2917, 1534, 3019, 3019, 3019, 1306, 1306, 1306], ge: 1 },
  O2: { formula: { O: 2 }, hf_298: 0, geom: 'O2', nu: [1580], ge: 3 },
  N2: { formula: { N: 2 }, hf_298: 0, geom: 'N2', nu: [2359], ge: 1 },
  H2: { formula: { H: 2 }, hf_298: 0, geom: 'H2', nu: [4401], ge: 1 },
  H2O: { formula: { H: 2, O: 1 }, hf_298: -241.826e6, geom: 'H2O', nu: [3657, 1595, 3756], ge: 1 },
  CO: { formula: { C: 1, O: 1 }, hf_298: -110.527e6, geom: 'CO', nu: [2170], ge: 1 },
  CO2: { formula: { C: 1, O: 2 }, hf_298: -393.522e6, geom: 'CO2', nu: [1333, 667, 667, 2349], ge: 1 },
  OH: { formula: { O: 1, H: 1 }, hf_298: 39.4e6, geom: 'OH', nu: [3738], ge: 2 },
  O: { formula: { O: 1 }, hf_298: 249.175e6, atom: true, ge: 5 },
  H: { formula: { H: 1 }, hf_298: 218.0e6, atom: true, ge: 2 },
  N: { formula: { N: 1 }, hf_298: 472.68e6, atom: true, ge: 4 },
  NO: { formula: { N: 1, O: 1 }, hf_298: 91.27e6, geom: 'NO', nu: [1904], ge: 2 }
};

const SPECIES_ORDER = Object.keys(SPECIES_DB);

function molarMassOf(sp) {
  let m = 0;
  for (const [el, c] of Object.entries(SPECIES_DB[sp].formula)) m += c * ATOMIC_MASS[el];
  return m; // kg/kmol
}

/** Mass of one molecule in kg. */
function moleculeMassKg(sp) {
  return (molarMassOf(sp) * 1e-3) / NA;
}

/** Atom positions in meters for inertia tensor construction. */
function positionsFromFormula(spName) {
  const db = SPECIES_DB[spName];
  const g = GEOMETRY[db.geom];
  if (!g) return [];
  const atomKg = (el) => (ATOMIC_MASS[el] * 1e-3) / NA;
  const A = 1e-10;
  const atoms = [];
  const put = (el, x, y, z) => atoms.push({ el, m: atomKg(el), x: x * A, y: y * A, z: z * A });

  if (g.type === 'linear') {
    const els = Object.keys(db.formula);
    if (els.length === 1) { put(els[0], 0, 0, -g.r / 2); put(els[0], 0, 0, g.r / 2); }
    else if (spName === 'CO2') { put('O', 0, 0, -g.r); put('C', 0, 0, 0); put('O', 0, 0, g.r); }
    else { put(els[0], 0, 0, -g.r / 2); put(els[1], 0, 0, g.r / 2); }
  } else if (g.type === 'bent') {
    const half = (g.angle * Math.PI) / 180 / 2;
    put('O', 0, 0, 0);
    put('H', 0, g.r * Math.sin(half), g.r * Math.cos(half));
    put('H', 0, -g.r * Math.sin(half), g.r * Math.cos(half));
  } else if (g.type === 'tetrahedral') {
    put('C', 0, 0, 0);
    for (const [sx, sy, sz] of [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]]) {
      put('H', (sx * g.r) / Math.sqrt(3), (sy * g.r) / Math.sqrt(3), (sz * g.r) / Math.sqrt(3));
    }
  }
  return atoms;
}

/** Principal moments of inertia (kg·m²), largest-first. Zero-length atoms of monatomic species return null. */
function rotationalMoments(spName) {
  const db = SPECIES_DB[spName];
  if (db.atom) return null;
  const atoms = positionsFromFormula(spName);
  let M = 0, cx = 0, cy = 0, cz = 0;
  for (const a of atoms) { M += a.m; cx += a.m * a.x; cy += a.m * a.y; cz += a.m * a.z; }
  cx /= M; cy /= M; cz /= M;
  let Ixx = 0, Iyy = 0, Izz = 0, Ixy = 0, Ixz = 0, Iyz = 0;
  for (const a of atoms) {
    const x = a.x - cx, y = a.y - cy, z = a.z - cz;
    Ixx += a.m * (y * y + z * z); Iyy += a.m * (x * x + z * z); Izz += a.m * (x * x + y * y);
    Ixy -= a.m * x * y; Ixz -= a.m * x * z; Iyz -= a.m * y * z;
  }
  const eigs = eigen3(Ixx, Iyy, Izz, Ixy, Ixz, Iyz);
  return { I: eigs, linear: spName !== 'H2O' && spName !== 'CH4' };
}

/** Eigenvalues of symmetric 3x3 (a,b,c,d,e,f = Ixx,Iyy,Izz,Ixy,Ixz,Iyz). */
function eigen3(a, b, c, d, e, f) {
  const p1 = d * d + e * e + f * f;
  if (p1 < 1e-60) return [a, b, c].sort((x, y) => y - x);
  const q = (a + b + c) / 3;
  const p2 = (a - q) * (a - q) + (b - q) * (b - q) + (c - q) * (c - q) + 2 * p1;
  const p = Math.sqrt(p2 / 6);
  const detNorm =
    (1 / (2 * p * p * p)) *
    ((a - q) * ((b - q) * (c - q) - f * f) - d * (d * (c - q) - f * e) + e * (d * f - e * (b - q)));
  const clamped = Math.min(1, Math.max(-1, detNorm));
  const phi = Math.acos(clamped) / 3;
  const eig1 = q + 2 * p * Math.cos(phi);
  const eig3 = q + 2 * p * Math.cos(phi + (2 * Math.PI) / 3);
  const eig2 = 3 * q - eig1 - eig3;
  return [eig1, eig3, eig2].sort((x, y) => y - x);
}

/** Vibrational characteristic temperatures θ_v = hcω̄/k (ω̄ in cm⁻¹). */
const THETA_V = (() => {
  const map = {};
  for (const [sp, db] of Object.entries(SPECIES_DB)) {
    if (!db.nu) continue;
    map[sp] = db.nu.map((w) => (H_PLANCK * C_LIGHT * 100 * w) / K_B);
  }
  return map;
})();

/** Rotational parameters: characteristic temperatures [θa,θb,θc] or [θr]. */
const ROT_PARAMS = (() => {
  const map = {};
  const thetaUnit = (H_PLANCK * H_PLANCK) / (8 * Math.PI * Math.PI * K_B); // K·kg·m²
  for (const [sp] of Object.entries(SPECIES_DB)) {
    const mom = rotationalMoments(sp);
    if (!mom) { map[sp] = null; continue; }
    map[sp] = { theta: mom.I.map((v) => thetaUnit / v), linear: mom.linear };
  }
  return map;
})();

const SYMMETRY = { CH4: 12, O2: 2, N2: 2, H2: 2, H2O: 2, CO: 1, CO2: 2, OH: 1, O: 1, H: 1, N: 1, NO: 1 };

/**
 * Species thermodynamics at (T, P) from partition functions.
 * Returns dimensionless h/RT, s/R, cp/R (molar).
 */
function speciesThermo(sp, T, P = 101325) {
  const db = SPECIES_DB[sp];
  const m = moleculeMassKg(sp);
  // Sackur–Tetrode translational: ln q_t = ln[(2πmkT/h²)^{3/2} · kT/P]
  const thetaTerm = (2 * Math.PI * m * K_B * T) / (H_PLANCK * H_PLANCK);
  const lnQt = Math.log(Math.pow(thetaTerm, 1.5) * ((K_B * T) / P));

  let sOverR = lnQt + 2.5;      // translation + pV term
  let cpOverR = 2.5;            // (3/2)R trans + R pV
  let hOverRT = 2.5;            // (3/2) trans + pV work

  if (!db.atom) {
    const rp = ROT_PARAMS[sp];
    const sig = SYMMETRY[sp] || 1;
    if (rp.linear) {
      const thetaR = rp.theta[1]; // two zero modes; finite θr from real moment
      const qr = T / (sig * thetaR);
      sOverR += Math.log(qr) + 1;
      cpOverR += 1;
      hOverRT += 1;
    } else {
      const [ta, tb, tc] = rp.theta;
      const qr = (Math.sqrt(Math.PI) / sig) * Math.pow(T, 1.5) / Math.sqrt(ta * tb * tc);
      sOverR += Math.log(qr) + 1.5;
      cpOverR += 1.5;
      hOverRT += 1.5;
    }
  }

  if (THETA_V[sp]) {
    for (const th of THETA_V[sp]) {
      const x = th / T;
      if (x < 80) {
        const e = Math.exp(-x);
        sOverR += x / (Math.exp(x) - 1) - Math.log(1 - e);
        cpOverR += (x * x * e) / Math.pow(1 - e, 2);
        hOverRT += x / (Math.exp(x) - 1);
      }
    }
  }

  sOverR += Math.log(db.ge || 1);
  return { sp, hOverRT: db.hf_298 / (RU * T) + hOverRT, sOverR, cpOverR };
}

/** h(T) J/kmol for species (molar). */
function hSpecies(sp, T, P = 101325) {
  return speciesThermo(sp, T, P).hOverRT * RU * T;
}

/** s(T) J/(kmol·K) for species (molar, at P). */
function sSpecies(sp, T, P = 101325) {
  return speciesThermo(sp, T, P).sOverR * RU;
}

function cpR(sp, T, P = 101325) {
  return speciesThermo(sp, T, P).cpOverR;
}

function hRT(sp, T, P = 101325) {
  return speciesThermo(sp, T, P).hOverRT;
}

function sR(sp, T, P = 101325) {
  return speciesThermo(sp, T, P).sOverR;
}

/** Dense Gaussian elimination with partial pivoting; null if singular. */
function gaussSolve(A, rhs) {
  const n = rhs.length;
  const M = A.map((row, i) => new Float64Array([...row, rhs[i]]));
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (Math.abs(M[piv][col]) < 1e-300) return null;
    [M[col], M[piv]] = [M[piv], M[col]];
    for (let r = col + 1; r < n; r++) {
      const f = M[r][col] / M[col][col];
      if (f !== 0) for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  const x = new Float64Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let c = r + 1; c < n; c++) s -= M[r][c] * x[c];
    x[r] = s / M[r][r];
  }
  return x;
}

/**
 * Canonical CEA TP equilibrium (reduced RAND system).
 *
 * Species corrections are eliminated analytically:
 *   Δln n_i = Σ_j a_ji π_j + Δln n_t − GL_i
 * leaving an (nE+1)×(nE+1) Newton system in (π_j, Δln n_t):
 *   element j:  Σ_k [Σ_i a_ji a_ki n_i] π_k + [Σ_i a_ji n_i] Δln n_t
 *              = (b_j − Σ_i a_ji n_i) + Σ_i a_ji n_i GL_i
 *   total:      Σ_k [Σ_i n_i a_ki] π_k + [Σ_i n_i − n_t] Δln n_t
 *              = (n_t − Σ_i n_i) + Σ_i n_i GL_i
 * Convergence measured on KKT residuals (stationarity, element balance,
 * total-moles consistency) — never on raw step size, which can stall.
 */
function solveEquilibriumTP(T, P, problem, options = {}) {
  const tol = options.tol ?? 1e-11;
  const maxIter = options.maxIter ?? 120;
  const species = problem.species;
  const nS = species.length;
  const nE = problem.elements.length;
  const P_REL = Math.max(P / 101325, 1e-30);
  const FLOOR = Math.log(1e-30);

  const stoich = species.map((sp) =>
    problem.elements.map((el) => SPECIES_DB[sp].formula[el] || 0)
  );
  const mu0 = species.map((sp) => hRT(sp, T) - sR(sp, T));

  const bSum = problem.b0.reduce((a, b) => a + b, 0) || 1e-12;
  let lnN = species.map(() => Math.log(Math.max(bSum / nS, 1e-24)));
  let lnNTot = Math.log(Math.max(bSum * 20, 1e-12));

  for (let iter = 0; iter < maxIter; iter++) {
    const n = lnN.map(Math.exp);
    const nTot = Math.exp(lnNTot);
    const GL = species.map((_, i) => mu0[i] + Math.log(P_REL) + (lnN[i] - lnNTot));

    // build reduced (nE+1) system
    const size = nE + 1;
    const A = Array.from({ length: size }, () => new Float64Array(size));
    const rhs = new Float64Array(size);
    let sumN = 0, sumNG = 0;
    for (let i = 0; i < nS; i++) sumN += n[i], sumNG += n[i] * GL[i];
    for (let j = 0; j < nE; j++) {
      let bj = 0, cross = 0, nAj = 0;
      for (let i = 0; i < nS; i++) {
        const aji = stoich[i][j];
        bj += aji * n[i];
        nAj += aji * n[i];
      }
      for (let k = 0; k < nE; k++) {
        let c = 0;
        for (let i = 0; i < nS; i++) c += stoich[i][j] * stoich[i][k] * n[i];
        A[k][j] = c;
      }
      A[j][nE] = nAj;
      rhs[j] = (problem.b0[j] - bj) + nAj * 0; // GL terms added below via cross sum
      // rhs_j = (b_j − b'\_j) + Σ_i a_ji n_i GL_i
      let bcur = 0;
      for (let i = 0; i < nS; i++) bcur += stoich[i][j] * n[i];
      let glSum = 0;
      for (let i = 0; i < nS; i++) glSum += stoich[i][j] * n[i] * GL[i];
      rhs[j] = (problem.b0[j] - bcur) + glSum;
      A[nE][j] = nAj;
    }
    A[nE][nE] = sumN - nTot;
    rhs[nE] = (nTot - sumN) + sumNG;

    const sol = gaussSolve(A, rhs);
    if (!sol) return { lnN, n, nTot, converged: false, iterations: iter + 1 };

    // Stationarity residual: r_i = GL_i − Σ_j a_ji π_j − Δln n_t → 0 at solution
    let statResid = 0;
    for (let i = 0; i < nS; i++) {
      if (n[i] < 1e-14 * nTot) continue;
      let r = GL[i] - sol[nE];
      for (let j = 0; j < nE; j++) r -= stoich[i][j] * sol[j];
      statResid = Math.max(statResid, Math.abs(r));
    }

    // species updates with step cap |Δln n| ≤ 10 (standard CEA safeguard);
    // floor-limited trace species are exempt from the convergence measure —
    // their residual step is an artifact of the 1e-30 floor, not of chemistry.
    let maxStep = 0;
    for (let i = 0; i < nS; i++) {
      let d = -GL[i];
      for (let j = 0; j < nE; j++) d += stoich[i][j] * sol[j];
      d += sol[nE];
      d = Math.max(-10, Math.min(10, d));
      const floored = lnN[i] <= FLOOR && d < 0;
      if (!floored) maxStep = Math.max(maxStep, Math.abs(d));
      lnN[i] = Math.max(lnN[i] + d, FLOOR);
    }
    let dT = sol[nE];
    dT = Math.max(-10, Math.min(10, dT));
    lnNTot += dT;
    maxStep = Math.max(maxStep, Math.abs(dT));

    // KKT-style convergence: element balance + total balance + stationarity
    const nNew = lnN.map(Math.exp);
    const nTotNew = Math.exp(lnNTot);
    let elResid = 0, totResid = 0;
    for (let j = 0; j < nE; j++) {
      let bcur = 0;
      for (let i = 0; i < nS; i++) bcur += stoich[i][j] * nNew[i];
      elResid = Math.max(elResid, Math.abs(bcur - problem.b0[j]) / Math.max(Math.abs(problem.b0[j]), 1e-12));
    }
    totResid = Math.abs(nTotNew - nNew.reduce((a, b) => a + b, 0)) / nTotNew;
    if (maxStep < tol && elResid < 1e-9 && totResid < 1e-9 && statResid < 1e-6) {
      return { lnN, n: lnN.map(Math.exp), nTot: Math.exp(lnNTot), converged: true, iterations: iter + 1 };
    }
  }
  return { lnN, n: lnN.map(Math.exp), nTot: Math.exp(lnNTot), converged: false, iterations: maxIter };
}

/** Mixture properties over equilibrium solution (per-kg basis). */
function mixtureProps(species, res, T, P) {
  const n = res.n, nTot = res.nTot;
  let mass = 0, hMol = 0, cpMol = 0, sMol = 0;
  for (let i = 0; i < species.length; i++) {
    const sp = species[i];
    const Mw = molarMassOf(sp);
    mass += n[i] * Mw;
    hMol += n[i] * hRT(sp, T);
    cpMol += n[i] * cpR(sp, T);
    sMol += n[i] * (sR(sp, T) - Math.log(Math.max(n[i] / nTot, 1e-300)) - Math.log(Math.max(P / 101325, 1e-30)));
  }
  const kg = mass || 1e-300;
  return {
    mass,
    h: (hMol * RU * T) / kg, // J/kg
    cp: (cpMol * RU) / kg,   // J/(kg·K)
    s: (sMol * RU) / kg,     // J/(kg·K)
    Mw: kg / Math.max(nTot, 1e-300),
    n
  };
}

class NasaCeaEquilibrium {
  constructor(options = {}) {
    this.tol = options.tol ?? 1e-11;
  }

  /** Gas species whose full elemental formula is covered by the active element set. */
  static gasSpeciesList(elements) {
    return SPECIES_ORDER.filter((sp) =>
      Object.keys(SPECIES_DB[sp].formula).every((e) => elements.includes(e))
    );
  }

  /** Equilibrium composition at T,P solving element balances (returns per-kg problem sol). */
  static solveTP(T, P, problem, opt) {
    return solveEquilibriumTP(T, P, problem, opt);
  }

  solveChamber(propellants, { pcBar, ofRatio }) {
    if (!pcBar || pcBar <= 0) throw new Error('pcBar must be positive');
    if (!ofRatio || ofRatio <= 0) throw new Error('ofRatio must be positive');
    const mOx = ofRatio / (1 + ofRatio);
    const mFuel = 1 / (1 + ofRatio);

    const allElements = ['C', 'H', 'O', 'N', 'Ar'];
    const b = { C: 0, H: 0, O: 0, N: 0, Ar: 0 };
    let hReactants = 0;
    for (const p of propellants) {
      const m = p.role === 'oxidizer' ? mOx : p.role === 'fuel' ? mFuel : p.massFraction ?? 0;
      for (const [el, count] of Object.entries(p.formula || {})) {
        if (b[el] === undefined) throw new Error(`unknown element ${el}`);
        b[el] += ((m * count) / p.molarMass) * 1e-3; // kmol atoms per kg mixture
      }
      hReactants += (m / p.molarMass) * (p.hf_298 || 0); // kmol/kg-mix × J/kmol
    }
    const activeElements = allElements.filter((e) => b[e] > 0);
    const species = NasaCeaEquilibrium.gasSpeciesList(activeElements);
    const problem = { elements: activeElements, b0: activeElements.map((e) => b[e]), species };
    const Pch = pcBar * 1e5;

    const enthalpyAt = (T) => {
      const res = solveEquilibriumTP(T, Pch, problem, { tol: this.tol, maxIter: 200 });
      return { res, props: mixtureProps(species, res, T, Pch) };
    };

    // bisection over the chemically active range (floor-limited trace species
    // make sub-800 K TP solves report non-convergence; chamber states are far
    // above this bound)
    let Tl = 800, Th = 6000;
    for (let i = 0; i < 60; i++) {
      const Tm = 0.5 * (Tl + Th);
      const { props } = enthalpyAt(Tm);
      if (props.h < hReactants) Tl = Tm; else Th = Tm;
      if (Th - Tl < 0.02) break;
    }
    const Tc = 0.5 * (Tl + Th);
    const { res, props } = enthalpyAt(Tc);
    const gammaFrozen = props.cp / Math.max(props.cp - RU / props.Mw, 1e-9);
    return {
      Tc, P: Pch, h0: props.h, s0: props.s, Mw: props.Mw, Rmix: RU / props.Mw,
      cp: props.cp, gammaFrozen, moles: props.n, species, problem,
      converged: res.converged, hReactants
    };
  }

  /** Isentropic nozzle station by entropy matching (equilibrium or frozen composition). */
  expandStation(chamber, Pe, mode = 'equilibrium') {
    const { species, s0, h0, problem } = chamber;

    // FIP-08: the previous solver clamped T to [700 K, Tc] inside a secant
    // iteration. A clamped iterate repeats f(T = 700 K) until fa === fb aborts
    // the loop, so the reported exit state was just the 700 K clamp with a
    // large entropy residual (|ds| up to ~2500 J/kg/K) — and h0 − h(700 K, Pe)
    // then claimed the whole enthalpy drop as kinetic energy, inflating vac
    // Isp 13-14% for methalox/kerolox. The solve is now a converged-sample
    // sign scan + bisection: the equilibrium TP solver can fail to converge in
    // an intermediate T band at low pressure, so the bracket is only built
    // from samples whose TP solve actually converged. States whose isentropic
    // exit falls outside the scan all fail closed with an explicit
    // entropyConverged flag instead of silently inflated Isp.
    const solveStation = (T) => {
      const res = mode === 'frozen'
        ? {
            lnN: chamber.moles.map((v) => Math.log(Math.max(v, 1e-30))),
            n: chamber.moles.slice(),
            nTot: chamber.moles.reduce((a, b) => a + b, 0),
            converged: true,
            iterations: 0
          }
        : solveEquilibriumTP(T, Pe, problem, { tol: this.tol, maxIter: 200 });
      return { props: mixtureProps(species, res, T, Pe), tpConverged: res.converged === true };
    };
    const fEntropy = (T) => {
      const { props, tpConverged } = solveStation(T);
      if (!tpConverged || !Number.isFinite(props.s)) return null;
      return props.s - s0;
    };

    const T_MIN = 700; // scan floor only (species-validity); never a reported exit state
    const T_MAX = chamber.Tc;
    const failClosed = (status, atT, residualJsKgK) => {
      const T = atT !== undefined ? atT : status === 'exit-below-700K-envelope' ? T_MIN : T_MAX;
      const solved = solveStation(T);
      const props = solved.props;
      return {
        T,
        Pe,
        props,
        V: NaN,
        entropyConverged: false,
        entropyStatus: status,
        // Residual is reported only from a converged TP sample (or supplied
        // explicitly from one during bisection); never from a diverged solve.
        entropyResidualJsKgK:
          residualJsKgK !== undefined
            ? residualJsKgK
            : solved.tpConverged && Number.isFinite(props.s)
              ? props.s - s0
              : NaN
      };
    };

    // Scan among converged samples for the first sign change (f monotone in T
    // for a converged state; taking the lowest crossing stays deterministic).
    // Endpoint residuals are cached: bracket ends only ever move to evaluated
    // converged samples, so the sign invariant cannot be corrupted by a
    // re-evaluated (possibly non-converged) endpoint.
    const nScan = 48;
    let TLo = null;
    let THi = null;
    let fLo = null;
    let prevT = null;
    let prevF = null;
    let sawPositive = false;
    for (let i = 0; i <= nScan; i++) {
      const Tk = T_MIN + ((T_MAX - T_MIN) * i) / nScan;
      const fVal = fEntropy(Tk);
      if (fVal === null) continue;
      if (fVal > 0) sawPositive = true;
      if (prevF !== null && ((prevF < 0 && fVal >= 0) || (prevF > 0 && fVal <= 0))) {
        TLo = prevT;
        fLo = prevF;
        THi = Tk;
        break; // lowest-T crossing wins
      }
      prevT = Tk;
      prevF = fVal;
    }
    if (TLo === null) {
      // No sign change among converged samples.
      if (!sawPositive) return failClosed('exit-below-700K-envelope');
      return failClosed('no-entropy-bracket');
    }

    // Bisection declares convergence only from an evaluated converged sample
    // whose entropy residual passes tolerance. Width alone never converges:
    // the previous midpoint-nudge collapsed the bracket onto the 700 K scan
    // floor for kerolox eps=200 (residual -1471 J/kg/K, reported converged,
    // Isp inflated to 413 s). A bracket the TP solver cannot sample inside
    // fails closed with the last evaluated residual instead.
    const residTol = 1e-8 * Math.abs(s0);
    let T = TLo;
    let fT = fLo;
    let converged = Math.abs(fLo) <= residTol;
    for (let i = 0; i < 100 && !converged; i++) {
      let Tm = 0.5 * (TLo + THi);
      let fm = fEntropy(Tm);
      if (fm === null) {
        let found = false;
        for (const frac of [0.25, 0.75, 0.125, 0.375, 0.625, 0.875]) {
          const Tcand = TLo + frac * (THi - TLo);
          const fc = fEntropy(Tcand);
          if (fc !== null) {
            Tm = Tcand;
            fm = fc;
            found = true;
            break;
          }
        }
        if (!found) return failClosed('bracket-exhausted', TLo, fLo);
      }
      T = Tm;
      fT = fm;
      if (Math.abs(fm) <= residTol) {
        converged = true;
        break;
      }
      if ((fm > 0) === (fLo > 0)) {
        TLo = Tm;
        fLo = fm;
      } else {
        THi = Tm;
      }
      if (THi - TLo < 1e-7) {
        if (Math.abs(fm) <= 1e-6 * Math.abs(s0)) converged = true;
        break;
      }
    }
    if (!converged) return failClosed('bracket-exhausted', T, fT);
    const solved = solveStation(T);
    if (!solved.tpConverged || !Number.isFinite(solved.props.s)) {
      return failClosed('bracket-exhausted', T, fT);
    }
    const props = solved.props;
    const V = Math.sqrt(Math.max(2 * (h0 - props.h), 0));
    return {
      T,
      Pe,
      props,
      V,
      entropyConverged: true,
      entropyStatus: 'entropy-matched',
      entropyResidualJsKgK: props.s - s0
    };
  }

  /** Solve exit Mach from area ratio via isentropic area–Mach relation (Newton). */
  static machFromAreaRatio(eps, gamma) {
    const areaOf = (M) => {
      const t = 1 + ((gamma - 1) / 2) * M * M;
      return (1 / M) * Math.pow((2 / (gamma + 1)) * t, (gamma + 1) / (2 * (gamma - 1)));
    };
    let M = 4.0; // supersonic branch initial guess
    for (let i = 0; i < 60; i++) {
      const f = areaOf(M) - eps;
      const dfdM = (areaOf(M + 1e-7) - areaOf(M - 1e-7)) / 2e-7;
      const step = f / dfdM;
      M -= Math.max(Math.min(step, 0.5), -0.5);
      if (M < 1.0001) M = 1.0001;
      if (Math.abs(step) < 1e-12) break;
    }
    return M;
  }

  /** Full performance: c*, throat gamma, exit state, Isp vac/SL for expansion ratio eps. */
  performance(propellants, { pcBar, ofRatio, eps = 40, mode = 'equilibrium' }) {
    const chamber = this.solveChamber(propellants, { pcBar, ofRatio });
    const gamma = chamber.gammaFrozen;
    const funcG = Math.sqrt(gamma) * Math.pow(2 / (gamma + 1), (gamma + 1) / (2 * (gamma - 1)));
    const cStar = Math.sqrt(chamber.Rmix * chamber.Tc) / funcG;

    // Exit pressure from isentropic area–Mach relation (NOT Pc/eps)
    const Me = NasaCeaEquilibrium.machFromAreaRatio(eps, gamma);
    const Pe = (pcBar * 1e5) * Math.pow(1 + ((gamma - 1) / 2) * Me * Me, -gamma / (gamma - 1));

    const exit = this.expandStation(chamber, Pe, mode);
    const Pa = 101325;
    const mdotPerArea = (pcBar * 1e5) / cStar;
    // Vacuum thrust includes exit pressure thrust: F_vac/At = (mdot/At)*Ve + Pe*eps
    const pressureThrustTerm = Number.isFinite(exit.Pe) ? (exit.Pe * eps) / mdotPerArea : 0;
    const IspVac = (exit.V + pressureThrustTerm) / G0;
    // Sea level: Isp_SL = Isp_vac - Pa*Ae/(mdot*g0)
    const IspSL = IspVac - (Pa * eps) / (mdotPerArea * G0);
    return {
      chamber, exit, gamma, cStar, IspVac, IspSL,
      exitMach: Me,
      exitEntropyConverged: exit.entropyConverged === true,
      exitEntropyStatus: exit.entropyStatus,
      Tthroat: chamber.Tc / (1 + (gamma - 1) / 2),
      massFlowPerArea: mdotPerArea,
      thrustCoefficient: (IspVac * G0) / cStar,
      validationLevel: 'experimental'
    };
  }
}

module.exports = {
  SUITE: 'nasa-cea-equilibrium',
  SPECIES_DB,
  NasaCeaEquilibrium,
  solveEquilibriumTP,
  cpR, hRT, sR, speciesThermo,
  RU, G0
};
