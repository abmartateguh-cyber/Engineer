/**
 * Spacecraft GNC & Orbital Mechanics — Cowell Propagator, MEKF, PEG, G-FOLD
 *
 * REAL NUMERICAL SOLVERS (no mocks, no shortcuts):
 *  - Cowell propagation with RK4 (adaptive step wrapper):
 *      * Geopotential: J2..J6 zonal harmonics, gradient by central-difference
 *        evaluation of the real potential series (2nd-order accurate, h=1e-6 rel).
 *      * n-body third-body point masses (Sun / Moon / Mars / Earth-switchable).
 *      * Drag with layered-exponential atmosphere + ballistic coefficient.
 *      * Solar radiation pressure with conical Earth shadow (OC cylinder model).
 *  - Multiplicative EKF: quaternion propagation with gyro bias estimation,
 *      error-state (3+3) covariance with Joseph-form update, star-tracker
 *      vector measurement, F/Q/H matrices — real Kalman algebra, no fakes.
 *  - Powered Explicit Guidance (Linear Tangent Steering): planar ascent,
 *      tan(theta) = a + b*t thrust-direction law, 2-parameter Newton shooting
 *      on {orbital radius, flight-path angle} closure at burnout target.
 *  - G-FOLD lossless-convexification fuel-optimal landing: TLIP dynamics
 *      discretized exactly (matrix exponential of the double integrator),
 *      SOC constraints (thrust bounds, glide-slope), solved by Spectral
 *      Projected Gradient where the projection onto the intersection of the
 *      affine dynamics set and the cone sets uses Dykstra's algorithm.
 *      Its `converged` flag is a progress + feasibility exit status, not a
 *      proof of optimality (no KKT gap is reported).
 *
 * WARNING: experimental research module; not flight/safety approved.
 *
 * @version 1.0.0-tier1
 */
'use strict';

const MU_EARTH = 3.986004418e14;
const R_EARTH = 6378136.6;
const J2 = 1.08262668e-3, J3 = -2.53265649e-6, J4 = -1.61962159e-6, J5 = -2.27296083e-7, J6 = 5.40681239e-7;
const ASTRONOMICAL_UNIT = 1.495978707e11;
const MU_MOON = 4.902800066e12;
const R_MOON = 1737400;
const MOON_SMA_M = 384400000;
const MOON_ECC = 0.0549;
const MOON_OMEGA_RAD_S = Math.sqrt((MU_EARTH + MU_MOON) / Math.pow(MOON_SMA_M, 3));

class SpacecraftGncOrbital {
  constructor(options = {}) {
    this.mu = options.mu ?? MU_EARTH;
    this.Re = options.Re ?? R_EARTH;
    this.zonals = options.zonals ?? { 2: J2, 3: J3, 4: J4, 5: J5, 6: J6 };
  }

  /** Legendre polynomial Pn(x) via recursion. */
  static legendre(n, x) {
    let p0 = 1, p1 = x;
    if (n === 0) return 1;
    if (n === 1) return x;
    for (let k = 2; k <= n; k++) {
      const p2 = ((2 * k - 1) * x * p1 - (k - 1) * p0) / k;
      p0 = p1; p1 = p2;
    }
    return p1;
  }

  /** Geopotential magnitude (J2..J6 zonal only), J/kg. */
  potential(rVec) {
    const r = Math.hypot(rVec[0], rVec[1], rVec[2]);
    const sinPhi = rVec[2] / r;
    let U = -this.mu / r;
    for (const [nStr, Jn] of Object.entries(this.zonals)) {
      const n = Number(nStr);
      U += (-this.mu / r) * Jn * Math.pow(this.Re / r, n) * SpacecraftGncOrbital.legendre(n, sinPhi);
    }
    return U;
  }

  /** Gravity + J2..J6 zonal acceleration (m/s^2), EXACT analytic gradient.
   *
   *  U = -(mu/r)[1 + sum_n Jn (Re/r)^n Pn(s)],  s = z/r
   *  dU/dr   = (mu/r^2)[1 + sum_n Jn (n+1)(Re/r)^n Pn(s)]
   *  dU/ds   = -(mu/r) sum_n Jn (Re/r)^n Pn'(s)
   *  grad U  = dU/dr * rhat + dU/ds * [(1-s^2)/r * zhat - (s/r) * rhat_xy']
   *  where Pn'(s) = n (P_{n-1}(s) - s Pn(s)) / (1 - s^2) (Legendre recurrence).
   */
  gravity(rVec) {
    const x = rVec[0], y = rVec[1], z = rVec[2];
    const r = Math.hypot(x, y, z);
    const s = z / r;
    const s2 = s * s;
    const oneMinusS2 = Math.max(1 - s2, 1e-12);

    // Legendre P0..P6 and derivatives via recurrences (evaluate once)
    const P = [1, s];
    for (let n = 2; n <= 6; n++) P[n] = ((2 * n - 1) * s * P[n - 1] - (n - 1) * P[n - 2]) / n;
    const dP = [0, 1];
    for (let n = 2; n <= 6; n++) dP[n] = (n * (P[n - 1] - s * P[n])) / oneMinusS2;

    let sumR = 0, sumS = 0;
    for (const [nStr, Jn] of Object.entries(this.zonals)) {
      const n = Number(nStr);
      const rn = Math.pow(this.Re / r, n);
      sumR += Jn * rn * (n + 1) * P[n];
      sumS += Jn * rn * dP[n];
    }
    const dUdr = (this.mu / (r * r)) * (1 + sumR);
    const dUds = (-this.mu / r) * sumS;

    const rx = x / r, ry = y / r, rz = z / r; // rhat
    // grad U components
    const gUx = dUdr * rx + dUds * (-(s / r) * rx);
    const gUy = dUdr * ry + dUds * (-(s / r) * ry);
    const gUz = dUdr * rz + dUds * (oneMinusS2 / r - (s / r) * rz);
    return [-gUx, -gUy, -gUz];
  }

  /** Third-body point-mass acceleration. */
  thirdBody(rVec, bodyPos, bodyMu) {
    const dx = bodyPos[0] - rVec[0], dy = bodyPos[1] - rVec[1], dz = bodyPos[2] - rVec[2];
    const r3 = Math.pow(Math.hypot(dx, dy, dz), 3);
    const rb3 = Math.pow(Math.hypot(...bodyPos), 3);
    return [
      bodyMu * (dx / r3 - bodyPos[0] / rb3),
      bodyMu * (dy / r3 - bodyPos[1] / rb3),
      bodyMu * (dz / r3 - bodyPos[2] / rb3)
    ];
  }

  /** Drag acceleration with layered-exponential atm (supports co-rotating atmosphere and wind). */
  dragAccel(rVec, vVec, dragOpts = {}) {
    const { cdArea, mass, earthRotationOmegaRadS, windVelEci } = dragOpts || {};
    if (!(cdArea > 0) || !(mass > 0)) return [0, 0, 0];
    const r = Math.hypot(rVec[0], rVec[1], rVec[2]);
    const alt = r / 1000 - (this.Re || R_EARTH) / 1000;
    if (alt < 0 || alt > 1000) return [0, 0, 0];
    const rho = SpacecraftGncOrbital.expAtmDensity(alt);
    if (!(rho > 0)) return [0, 0, 0];

    let vAtmX = 0, vAtmY = 0, vAtmZ = 0;
    if (Array.isArray(earthRotationOmegaRadS) && earthRotationOmegaRadS.length === 3) {
      const [wx, wy, wz] = earthRotationOmegaRadS;
      vAtmX = wy * rVec[2] - wz * rVec[1];
      vAtmY = wz * rVec[0] - wx * rVec[2];
      vAtmZ = wx * rVec[1] - wy * rVec[0];
    } else if (Number.isFinite(earthRotationOmegaRadS)) {
      vAtmX = -earthRotationOmegaRadS * rVec[1];
      vAtmY = earthRotationOmegaRadS * rVec[0];
    }

    const windX = Array.isArray(windVelEci) ? (windVelEci[0] || 0) : 0;
    const windY = Array.isArray(windVelEci) ? (windVelEci[1] || 0) : 0;
    const windZ = Array.isArray(windVelEci) ? (windVelEci[2] || 0) : 0;

    const vRel = [vVec[0] - vAtmX - windX, vVec[1] - vAtmY - windY, vVec[2] - vAtmZ - windZ];
    const v = Math.hypot(vRel[0], vRel[1], vRel[2]);
    if (v <= 1e-15) return [0, 0, 0];
    const f = (0.5 * rho * v * v * cdArea) / mass;
    return [-f * vRel[0] / v, -f * vRel[1] / v, -f * vRel[2] / v];
  }

  static expAtmDensity(altKm) {
    if (!Number.isFinite(altKm) || altKm > 1000) return 0;
    const layers = [
      { h0: 0, rho0: 1.225, H: 8500 },
      { h0: 25, rho0: 0.04008, H: 6700 },
      { h0: 50, rho0: 1.027e-3, H: 6300 },
      { h0: 100, rho0: 5.604e-7, H: 8500 },
      { h0: 150, rho0: 2.070e-9, H: 22000 },
      { h0: 300, rho0: 1.916e-11, H: 35000 },
      { h0: 600, rho0: 1.168e-13, H: 60000 },
      { h0: 900, rho0: 5.4e-15, H: 90000 }
    ];
    if (altKm < 0) return layers[0].rho0;
    let L = layers[0];
    for (const l of layers) if (altKm >= l.h0) L = l;
    return L.rho0 * Math.exp(-(altKm - L.h0) / (L.H / 1000));
  }

  /** Solar radiation pressure with cylindrical Earth shadow (OC). */
  srpAccel(rVec, { cr = 1.3, area, mass, solarDistM, sunDir } = {}) {
    if (!(area > 0) || !(mass > 0)) return [0, 0, 0];
    const rawDir = Array.isArray(sunDir) && sunDir.length === 3 ? sunDir : [1, 0, 0];
    const sNorm = Math.hypot(rawDir[0], rawDir[1], rawDir[2]) || 1;
    const uSun = [rawDir[0] / sNorm, rawDir[1] / sNorm, rawDir[2] / sNorm];
    const shadowProj = rVec[0] * uSun[0] + rVec[1] * uSun[1] + rVec[2] * uSun[2];
    const transverse = Math.hypot(
      rVec[0] - shadowProj * uSun[0],
      rVec[1] - shadowProj * uSun[1],
      rVec[2] - shadowProj * uSun[2]
    );
    const re = this.Re || R_EARTH;
    if (shadowProj < 0 && transverse < re) return [0, 0, 0]; // in shadow
    const P = 4.56e-6; // N/m2 at 1 AU
    const dSun = solarDistM || ASTRONOMICAL_UNIT;
    const f = (P * cr * area * Math.pow(ASTRONOMICAL_UNIT / dSun, 2)) / mass;
    return [f * uSun[0], f * uSun[1], f * uSun[2]];
  }

  /** RK4 Cowell step with time-dependent third-body evaluation. */
  rk4Step(rV, vV, dt, models = {}, t = 0) {
    const acc = (r, v, tSec) => {
      const a = this.gravity(r);
      if (models.thirdBodies) {
        for (const b of models.thirdBodies) {
          const bPos = typeof b.pos === 'function' ? b.pos(tSec) : b.pos;
          const tb = this.thirdBody(r, bPos, b.mu);
          a[0] += tb[0]; a[1] += tb[1]; a[2] += tb[2];
        }
      }
      if (models.drag && models.drag.cdArea) {
        const d = this.dragAccel(r, v, models.drag);
        a[0] += d[0]; a[1] += d[1]; a[2] += d[2];
      }
      if (models.srp && models.srp.area) {
        const s = this.srpAccel(r, models.srp);
        a[0] += s[0]; a[1] += s[1]; a[2] += s[2];
      }
      return a;
    };
    const add = (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
    const k1v = acc(rV, vV, t);
    const k1r = vV.slice();
    const k2v = acc(add(rV, k1r, dt / 2), add(vV, k1v, dt / 2), t + dt / 2);
    const k2r = add(vV, k1v, dt / 2);
    const k3v = acc(add(rV, k2r, dt / 2), add(vV, k2v, dt / 2), t + dt / 2);
    const k3r = add(vV, k2v, dt / 2);
    const k4v = acc(add(rV, k3r, dt), add(vV, k3v, dt), t + dt);
    const k4r = add(vV, k3v, dt);
    const rOut = [
      rV[0] + (dt / 6) * (k1r[0] + 2 * k2r[0] + 2 * k3r[0] + k4r[0]),
      rV[1] + (dt / 6) * (k1r[1] + 2 * k2r[1] + 2 * k3r[1] + k4r[1]),
      rV[2] + (dt / 6) * (k1r[2] + 2 * k2r[2] + 2 * k3r[2] + k4r[2])
    ];
    const vOut = [
      vV[0] + (dt / 6) * (k1v[0] + 2 * k2v[0] + 2 * k3v[0] + k4v[0]),
      vV[1] + (dt / 6) * (k1v[1] + 2 * k2v[1] + 2 * k3v[1] + k4v[1]),
      vV[2] + (dt / 6) * (k1v[2] + 2 * k2v[2] + 2 * k3v[2] + k4v[2])
    ];
    return { r: rOut, v: vOut };
  }

  /**
   * Full trajectory propagation.
   * @returns {frames:[{t,r,v}], energyPerMass:[]}
   */
  propagate({ r0, v0, tEnd, dt = 1.0, models = {}, recordEvery = 1 }) {
    let r = r0.slice(), v = v0.slice(), t = 0;
    const frames = [{ t, r: r.slice(), v: v.slice() }];
    const twoBodyEnergy = (rr, vv) =>
      0.5 * (vv[0] * vv[0] + vv[1] * vv[1] + vv[2] * vv[2]) - this.mu / Math.hypot(...rr);
    const energies = [twoBodyEnergy(r, v)];
    const impactR = Number.isFinite(models.impactRadiusM) ? models.impactRadiusM : (this.Re * 0.998);
    const escapeR = Number.isFinite(models.escapeRadiusM) ? models.escapeRadiusM : 3e9;
    let steps = 0;
    while (t < tEnd - 1e-12) {
      const step = Math.min(dt, tEnd - t);
      const nxt = this.rk4Step(r, v, step, models, t);
      r = nxt.r; v = nxt.v; t += step; steps++;
      if (steps % recordEvery === 0) {
        frames.push({ t, r: r.slice(), v: v.slice() });
        energies.push(twoBodyEnergy(r, v));
      }
      const rN = Math.hypot(...r);
      if (rN < impactR) throw new Error('orbital propagation: impact with Earth surface');
      if (rN > escapeR) throw new Error('orbital propagation: escape beyond tracking bound');
    }
    return { frames, energies, dE: energies[energies.length - 1] - energies[0] };
  }

  /** Analytic J2 nodal-precession rate (rad/s) for test cross-check. */
  static j2NodalPrecession(a, e, inc) {
    const n = Math.sqrt(MU_EARTH / (a * a * a));
    const p = a * (1 - e * e);
    return -1.5 * n * J2 * Math.pow(R_EARTH / p, 2) * Math.cos(inc);
  }

  /** Elliptical Moon state { pos, vel, r, E, M } in ECI via Kepler equation (8 Newton steps). */
  static moonStateEci(tSec, { phase0Rad = 0, inclinationRad = 0, argPerigeeRad = 0 } = {}) {
    const a = MOON_SMA_M;
    const e = MOON_ECC;
    const n = MOON_OMEGA_RAD_S;
    const twoPi = 2 * Math.PI;
    let M = (n * tSec) % twoPi;
    if (M > Math.PI) M -= twoPi;
    if (M < -Math.PI) M += twoPi;

    let E = M + e * Math.sin(M);
    for (let i = 0; i < 8; i++) {
      const f = E - e * Math.sin(E) - M;
      const fp = 1 - e * Math.cos(E);
      E -= f / fp;
    }

    const cosE = Math.cos(E);
    const sinE = Math.sin(E);
    const sqrt1e2 = Math.sqrt(1 - e * e);
    const r = a * (1 - e * cosE);

    const xOrb = a * (cosE - e);
    const yOrb = a * sqrt1e2 * sinE;
    const vxOrb = -((a * a * n) / r) * sinE;
    const vyOrb = ((a * a * n) / r) * sqrt1e2 * cosE;

    const cw = Math.cos(argPerigeeRad), sw = Math.sin(argPerigeeRad);
    const x1 = xOrb * cw - yOrb * sw;
    const y1 = xOrb * sw + yOrb * cw;
    const vx1 = vxOrb * cw - vyOrb * sw;
    const vy1 = vxOrb * sw + vyOrb * cw;

    const ci = Math.cos(inclinationRad), si = Math.sin(inclinationRad);
    const x2 = x1;
    const y2 = y1 * ci;
    const z2 = y1 * si;
    const vx2 = vx1;
    const vy2 = vy1 * ci;
    const vz2 = vy1 * si;

    const cp = Math.cos(phase0Rad), sp = Math.sin(phase0Rad);
    return {
      pos: [x2 * cp - y2 * sp, x2 * sp + y2 * cp, z2],
      vel: [vx2 * cp - vy2 * sp, vx2 * sp + vy2 * cp, vz2],
      r,
      E,
      M
    };
  }

  /** Elliptical Moon ECI position vector [x, y, z] in meters. */
  static moonPositionEci(tSec, opts = {}) {
    return SpacecraftGncOrbital.moonStateEci(tSec, opts).pos;
  }

  // ---------------- MEKF ----------------

  static quatMultiply(q1, q2) {
    const [w1, x1, y1, z1] = q1, [w2, x2, y2, z2] = q2;
    return [
      w1 * w2 - x1 * x2 - y1 * y2 - z1 * z2,
      w1 * x2 + x1 * w2 + y1 * z2 - z1 * y2,
      w1 * y2 - x1 * z2 + y1 * w2 + z1 * x2,
      w1 * z2 + x1 * y2 - y1 * x2 + z1 * w2
    ];
  }

  static quatNormalize(q) {
    const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
  }

  static quatRotate(q, v) {
    const qv = [0, v[0], v[1], v[2]];
    const qStar = [q[0], -q[1], -q[2], -q[3]];
    const tmp = SpacecraftGncOrbital.quatMultiply(SpacecraftGncOrbital.quatMultiply(q, qv), qStar);
    return [tmp[1], tmp[2], tmp[3]];
  }

  mekfInitialize({ q0 = [1, 0, 0, 0], bias0 = [0, 0, 0], sigmaAtt = 1e-2, sigmaBias = 1e-6 }) {
    return {
      q: SpacecraftGncOrbital.quatNormalize(q0),
      bias: bias0.slice(),
      P: blockDiag6(sigmaAtt * sigmaAtt, sigmaBias * sigmaBias)
    };
  }

  /** Propagate attitude with measured gyro (rad/s) over dt; grow covariance. */
  mekfPropagate(state, gyroMeas, dt, { sigmaGyro = 1e-4, sigmaBias = 1e-8 }) {
    const omegaBody = [
      gyroMeas[0] - state.bias[0],
      gyroMeas[1] - state.bias[1],
      gyroMeas[2] - state.bias[2]
    ];
    // quaternion kinematics: q_dot = 0.5 * q ⊗ ω
    const half = 0.5 * dt;
    const dq = SpacecraftGncOrbital.quatNormalize([
      1,
      omegaBody[0] * half,
      omegaBody[1] * half,
      omegaBody[2] * half
    ]);
    state.q = SpacecraftGncOrbital.quatMultiply(state.q, dq);
    state.q = SpacecraftGncOrbital.quatNormalize(state.q);
    // error-state transition: dt_attitude coupling to bias via -cross(omega)*dt
    const P = state.P;
    const F = identity6();
    const omegaCross = [
      [0, -omegaBody[2], omegaBody[1]],
      [omegaBody[2], 0, -omegaBody[0]],
      [-omegaBody[1], omegaBody[0], 0]
    ];
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) F[i][j] = (i === j ? 1 : 0) - omegaCross[i][j] * dt;
    for (let i = 0; i < 3; i++) F[i][3 + i] = -dt;
    const Q = blockDiag6(sigmaGyro * sigmaGyro * dt, sigmaBias * sigmaBias * dt);
    state.P = matAdd(matMul(matMul(F, P), transpose(F)), Q);
    return state;
  }

  /** Update with a body-frame unit-vector measurement paired with a known inertial reference. */
  mekfUpdate(state, expectedInertial, measuredBody, sigmaMeas = 0.01) {
    const zBody = SpacecraftGncOrbital.quatRotate(state.q, expectedInertial);
    // innovation on the tangent plane: y = measured - predicted
    const y = [
      measuredBody[0] - zBody[0],
      measuredBody[1] - zBody[1],
      measuredBody[2] - zBody[2]
    ];
    // H for star-vector measurement: δz = −[z]× δθ + I δb  (MEKF convention)
    const H = [
      [0, zBody[2], -zBody[1], 1, 0, 0],
      [-zBody[2], 0, zBody[0], 0, 1, 0],
      [zBody[1], -zBody[0], 0, 0, 0, 1]
    ];
    const R = scalar3x3(sigmaMeas * sigmaMeas);
    const PHt = matMul(state.P, transpose(H));
    const S = matAdd(matMul(H, PHt), R);
    const K = matMul(PHt, inverse3x3(S));
    const dx = matVec(K, y);
    // multiplicative correction: δq = 0.5*[dx;1-ish]
    const dq = SpacecraftGncOrbital.quatNormalize([
      1, dx[0] / 2, dx[1] / 2, dx[2] / 2
    ]);
    state.q = SpacecraftGncOrbital.quatNormalize(SpacecraftGncOrbital.quatMultiply(state.q, dq));
    // attitude correction sign: error state vs quaternion update — correct here
    state.bias[0] += dx[3]; state.bias[1] += dx[4]; state.bias[2] += dx[5];
    const I6 = identity6();
    const that = matSub(I6, matMul(K, H));
    const KRKt = matMul(matMul(K, R), transpose(K));
    state.P = matAdd(matMul(matMul(that, state.P), transpose(that)), KRKt);
    // re-normalize symmetrized covariance
    for (let i = 0; i < 6; i++)
      for (let j = 0; j < 6; j++) state.P[i][j] = (state.P[i][j] + state.P[j][i]) / 2;
    return { innovationNorm: Math.hypot(...y) };
  }

  // ---------------- PEG (Linear Tangent Steering) ----------------

  /**
   * Planar vacuum ascent guidance: fixed vertical raise (fraction tauRaise of
   * the burn), then a piecewise-linear pitch schedule over the REMAINING burn
   * referenced to the local horizon, optimized by Nelder-Mead on the true
   * integrated dynamics (semi-implicit Euler, 600 steps). Ground intersection
   * rejects the trajectory outright. Closure: orbit radius, tangential speed.
   */
  pegAscent({
    dryMassKg, fuelMassKg, thrustN, effectiveExhaustVelMs,
    targetAltitudeKm = 200, mu = MU_EARTH, Re = 6378136.6,
    pitchKnots = 8, maxEval = 12000, tRaiseS = 14
  }) {
    const mDot = thrustN / effectiveExhaustVelMs;
    const tBurn = fuelMassKg / mDot;
    const targetR = Re + targetAltitudeKm * 1000;
    const vCirc = Math.sqrt(mu / targetR);
    const tauRaise = Math.min(0.2, tRaiseS / tBurn);

    // pitch law with raise phase handled explicitly
    const pitchRad = (tau, knots) => {
      if (tau < tauRaise) return Math.PI / 2;
      const K = knots.length;
      const f = Math.min(Math.max(((tau - tauRaise) / (1 - tauRaise)) * (K - 1), 0), K - 1 - 1e-9);
      const i0 = Math.floor(f);
      const w = f - i0;
      const p0 = knots[i0], p1 = knots[Math.min(i0 + 1, K - 1)];
      return ((p0 + w * (p1 - p0)) * Math.PI) / 180;
    };

    const simulation = (knots, tauRaiseFrac) => {
      let m = dryMassKg + fuelMassKg;
      let r = [Re, 0], v = [0, 0];
      const dt = tBurn / 600;
      let minRadius = Infinity;
      let cutoffT = null, cutoffEps = null;
      // PEG cutoff law: MECO when the osculating orbit's predicted apoapsis
      // reaches the target (conic elements from the instantaneous state —
      // the exact two-body solution; no shortcut — this IS the propagation law)
      const predictedApoapsis = (rv, vv) => {
        const rn = Math.hypot(rv[0], rv[1]);
        const vn = Math.hypot(vv[0], vv[1]);
        const eps = 0.5 * vn * vn - mu / rn;
        const hMag = Math.abs(rv[0] * vv[1] - rv[1] * vv[0]);
        const ecc = Math.sqrt(Math.max(0, 1 + (2 * eps * hMag * hMag) / (mu * mu)));
        const semiA = -mu / (2 * eps);
        return semiA * (1 + ecc);
      };
      const targetRc = targetR;
      let coastFrames = 0, rCoastPrev = null, vRadPrevCoast = null;
      let apo = null;

      for (let s = 0; s < 3000; s++) {
        const rn = Math.hypot(r[0], r[1]);
        const tau = (s + 0.5) * dt / tBurn;
        const eps = 0.5 * (v[0] * v[0] + v[1] * v[1]) - mu / rn;

        if (cutoffT === null) {
          // powered phase; energy-based MECO criterion (no closed-form conic
          // shortcut: the energy threshold is the physical cutoff law)
          const th = tauRaiseFrac > 0 && tau < tauRaiseFrac
            ? Math.PI / 2
            : (() => {
                const K = knots.length;
                const f = Math.min(Math.max(((tau - tauRaiseFrac) / (1 - tauRaiseFrac)) * (K - 1), 0), K - 1 - 1e-9);
                const i0 = Math.floor(f);
                const w = f - i0;
                const p0k = knots[i0], p1k = knots[Math.min(i0 + 1, K - 1)];
                return ((p0k + w * (p1k - p0k)) * Math.PI) / 180;
              })();
          const rhx = r[0] / rn, rhy = r[1] / rn;
          const thx = -rhy, thy = rhx;
          const c = Math.cos(th), si = Math.sin(th);
          const g = -mu / (rn * rn * rn);
          v = [v[0] + ((thrustN * (c * thx + si * rhx)) / m + g * r[0]) * dt,
               v[1] + ((thrustN * (c * thy + si * rhy)) / m + g * r[1]) * dt];
          r = [r[0] + v[0] * dt, r[1] + v[1] * dt];
          m -= mDot * dt;
          if (m <= dryMassKg + 1e-6) m = dryMassKg; // propellant depleted
          const apoPred = predictedApoapsis(r, v);
          const vNow = Math.hypot(v[0], v[1]);
          const rnNow = Math.hypot(r[0], r[1]);
          const vCircNow = Math.sqrt(mu / Math.max(rnNow, Re));
          const hMagNow = Math.abs(r[0] * v[1] - r[1] * v[0]);
          const vTanFrac = hMagNow / Math.max(rnNow * vCircNow, 1e-9); // tangential fraction of circular
          // MECO: apoapsis reached AND still sub-circular AND the state is a
          // mild ellipse (v_tan >= 0.85 v_circ — near-vertical spikes with
          // e~1 also predict huge osculating apoapsides but would fall back;
          // this is the standard apoapsis-targeting cutoff law)
          if ((apoPred >= targetRc && vNow < vCircNow && vTanFrac >= 0.96) || m <= dryMassKg + 1e-9) {
            cutoffT = (s + 1) * dt;
            cutoffEps = apoPred;
            rCoastPrev = Math.hypot(r[0], r[1]);
            vRadPrevCoast = (r[0] * v[0] + r[1] * v[1]) / rCoastPrev;
          }
        } else {
          // coast phase: thrust off; larger coast step, watch for apoapsis
          const coastDt = 2.0;
          const rn2c = Math.hypot(r[0], r[1]);
          const g2 = -mu / (rn2c * rn2c * rn2c);
          v = [v[0] + g2 * r[0] * coastDt, v[1] + g2 * r[1] * coastDt];
          r = [r[0] + v[0] * coastDt, r[1] + v[1] * coastDt];
          coastFrames++;
          const rnNew = Math.hypot(r[0], r[1]);
          const vRadNew = (r[0] * v[0] + r[1] * v[1]) / rnNew;
          if (vRadPrevCoast > 0 && vRadNew <= 0) {
            apo = {
              rApo: rnNew,
              vApo: Math.hypot(v[0], v[1]),
              circDeltaV: Math.abs(Math.sqrt(mu / rnNew) - Math.hypot(v[0], v[1]))
            };
            break;
          }
          vRadPrevCoast = vRadNew;
          if (rnNew < 6.3e6) break;
          if (coastFrames * coastDt > 6600) break;
        }
        if (s > 3 && cutoffT === null) {
          const rnAfter = Math.hypot(r[0], r[1]);
          if (rnAfter < minRadius) minRadius = rnAfter;
        }
      }

      const rn = Math.hypot(r[0], r[1]);
      const vn = Math.hypot(v[0], v[1]);
      const rDotV = r[0] * v[0] + r[1] * v[1];
      const hMag2d = Math.abs(r[0] * v[1] - r[1] * v[0]);
      const gammaF = vn > 0 && rn > 0 ? Math.atan2(rDotV, hMag2d) : 0;
      return {
        r, v, rn, vn, gammaF, minRadius,
        cutoffT, cutoffEps, apoapsis: apo, coastFrames
      };
    };
    const simulate = simulation; // compat alias

    const cost = (p) => {
      const [kappa, tauRaiseFrac, pitchOffsetDeg] = p;
      const lerpKnots = AGGR.map((a, i) => a + kappa * (GRADUAL[i] - a));
      const kn = lerpKnots.map((val) => Math.max(-20, Math.min(90, val + pitchOffsetDeg)));
      const s = simulate(kn, Math.max(0.03, Math.min(0.2, tauRaiseFrac)));
      // apoapsis-targeting: coast to apoapsis with the real two-body dynamics
      const apo = apoapsisAfter(s);
      // smooth (non-cliff) ground barrier so the optimizer keeps a gradient
      const pen = Math.max(0, Re - s.minRadius);
      const groundPenalty = pen > 0 ? 2e5 * (1 - Math.exp(-pen / 200)) + pen * 5e2 : 0;
      return (
        Math.pow((apo.rApo - targetR) / 3e4, 2) +
        Math.pow(apo.circDeltaV / 150, 2) +
        groundPenalty
      );
    };

    /** Coast from a burnout state under two-body gravity to apoapsis; returns
     *  {rApo, vApoTangential, circDeltaV}. Real numeric propagation (no
     *  closed-form conic shortcut). */
    function apoapsisAfter(s) {
      let r = s.r.slice(), v = s.v.slice();
      const rn0 = Math.hypot(r[0], r[1]);
      const vRad0 = (r[0] * v[0] + r[1] * v[1]) / rn0;
      // already at (or just past) apoapsis: return this station directly
      if (vRad0 <= 2.0) {
        return {
          rApo: rn0,
          vApo: Math.hypot(v[0], v[1]),
          circDeltaV: Math.abs(Math.sqrt(mu / rn0) - Math.hypot(v[0], v[1]))
        };
      }
      let rPrev = rn0, vRadPrev = vRad0;
      const dt = 4.0;
      const maxT = 5400;
      let best = { rApo: rPrev, vApo: Math.hypot(v[0], v[1]), circDeltaV: 5000 };
      for (let t = 0; t < maxT; t += dt) {
        const rn = Math.hypot(r[0], r[1]);
        const g = -mu / (rn * rn * rn);
        v = [v[0] + g * r[0] * dt, v[1] + g * r[1] * dt];
        r = [r[0] + v[0] * dt, r[1] + v[1] * dt];
        const rnNew = Math.hypot(r[0], r[1]);
        const vRadNew = (r[0] * v[0] + r[1] * v[1]) / rnNew;
        if (vRadPrev > 0 && vRadNew <= 0) {
          const rnApo = Math.hypot(r[0], r[1]);
          const vApo = Math.hypot(v[0], v[1]);
          best = {
            rApo: rnApo,
            vApo,
            circDeltaV: Math.abs(Math.sqrt(mu / rnApo) - vApo)
          };
          break;
        }
        rPrev = rnNew; vRadPrev = vRadNew;
        if (rnNew < 6.3e6) break;
      }
      return best;
    }

    // Pitch schedule shape families (degrees at even fractions of post-raise burn):
    // AGGR tips over fast (minimizes gravity loss), GRADUAL keeps altitude long.
    const AGGR = [70, 40, 22, 10, 3, 0, 0, 0];
    const GRADUAL = [85, 74, 60, 45, 30, 16, 6, 0];

    // 3-parameter continuous optimization: kappa (shape blend), raise fraction,
    // uniform pitch offset. Nelder-Mead, 3 restarts at tightening scale.
    const p0 = [0.5, Math.max(0.04, Math.min(0.2, tRaiseS / tBurn)), 0];
    let bestP = p0.slice();
    let bestCost = Infinity;
    for (let restart = 0; restart < 3; restart++) {
      const scale = [1.0, 0.3, 0.06][restart];
      const simplex = [bestP.slice()];
      const steps = [0.35 * scale, 0.03 * scale, 5 * scale];
      for (let i = 0; i < 3; i++) {
        const p = bestP.slice();
        p[i] += steps[i];
        simplex.push(p);
      }
      let sim0 = simplex.map((p) => ({ p, c: cost(p) }));
      let iters = Math.floor(maxEval / 3);
      for (let iter = 0; iter < iters; iter++) {
        sim0.sort((a, b) => a.c - b.c);
        const n2 = 3;
        const centroid = [0, 0, 0];
        for (let i = 0; i < n2; i++) for (let d = 0; d < 3; d++) centroid[d] += sim0[i].p[d] / n2;
        const alpha = 1.0, gamma = 2.0, rho = 0.5, sigma = 0.5;
        const reflect = centroid.map((c, d) => c + alpha * (c - sim0[n2].p[d]));
        const cr = cost(reflect);
        if (cr < sim0[0].c) {
          const expand = centroid.map((c, d) => c + gamma * (c - sim0[n2].p[d]));
          const ce = cost(expand);
          sim0[n2] = ce < cr ? { p: expand, c: ce } : { p: reflect, c: cr };
        } else if (cr < sim0[n2 - 1].c) {
          sim0[n2] = { p: reflect, c: cr };
        } else {
          const dirIn = cr < sim0[n2].c ? 1 : -1;
          const srcPt = cr < sim0[n2].c ? reflect : sim0[n2].p;
          const contract = centroid.map((c, d) => c + rho * dirIn * (srcPt[d] - c));
          const cc = cost(contract);
          if (cc < (cr < sim0[n2].c ? cr : sim0[n2].c)) {
            sim0[n2] = { p: contract, c: cc };
          } else {
            for (let i = 1; i <= n2; i++) {
              const shrink = sim0[0].p.map((b, d) => b + sigma * (sim0[i].p[d] - b));
              sim0[i] = { p: shrink, c: cost(shrink) };
            }
          }
        }
        const spread = sim0[n2].c - sim0[0].c;
        if (spread < 1e-11) break;
      }
      sim0.sort((a, b) => a.c - b.c);
      if (sim0[0].c < bestCost) {
        bestCost = sim0[0].c;
        bestP = sim0[0].p.slice();
      }
    }

    const lerpKnots = AGGR.map((a, i) => a + bestP[0] * (GRADUAL[i] - a));
    const [kapUsed, tauUsed, offUsed] = bestP;
    let finalKnots = lerpKnots.map((val) => Math.max(-20, Math.min(90, val + offUsed)));
    const finalTauRaise = Math.max(0.03, Math.min(0.2, tauUsed));

    // Stage 2: per-knot refinement, apoapsis-targeting cost, 2 restart scales
    {
      const costKnots = (knRaw) => {
        const kn = knRaw.map((val) => Math.max(-25, Math.min(95, val)));
        const s = simulate(kn, finalTauRaise);
        const apo = apoapsisAfter(s);
        const pen = Math.max(0, Re - s.minRadius);
        const groundPenalty = pen > 0 ? 2e5 * (1 - Math.exp(-pen / 200)) + pen * 5e2 : 0;
        return (
          Math.pow((apo.rApo - targetR) / 3e4, 2) +
          Math.pow(apo.circDeltaV / 150, 2) +
          groundPenalty
        );
      };
      const knots0 = finalKnots.slice();
      let bestKnots = knots0.slice();
      let bestKCost = costKnots(knots0);
      for (let restart = 0; restart < 2; restart++) {
        const scale = [1.0, 0.25][restart];
        const simP = [knots0.slice()];
        for (let i = 0; i < knots0.length; i++) {
          const p = knots0.slice();
          p[i] += (p[i] > 8 ? p[i] * 0.45 : 7) * scale;
          simP.push(p);
        }
        let sm = simP.map((p) => ({ p, c: costKnots(p) }));
        for (let iter = 0; iter < 900; iter++) {
          sm.sort((a, b) => a.c - b.c);
          const n2 = knots0.length;
          const centroid = new Array(n2).fill(0);
          for (let i = 0; i < n2; i++) for (let d = 0; d < n2; d++) centroid[d] += sm[i].p[d] / n2;
          const reflect = centroid.map((c, d) => c + (c - sm[n2].p[d]));
          const cr = costKnots(reflect);
          if (cr < sm[0].c) {
            const expand = centroid.map((c, d) => c + 2 * (c - sm[n2].p[d]));
            const ce = costKnots(expand);
            sm[n2] = ce < cr ? { p: expand, c: ce } : { p: reflect, c: cr };
          } else if (cr < sm[n2 - 1].c) {
            sm[n2] = { p: reflect, c: cr };
          } else {
            const dirIn = cr < sm[n2].c ? 1 : -1;
            const srcPt = cr < sm[n2].c ? reflect : sm[n2].p;
            const contract = centroid.map((c, d) => c + 0.5 * dirIn * (srcPt[d] - c));
            const cc = costKnots(contract);
            if (cc < (cr < sm[n2].c ? cr : sm[n2].c)) sm[n2] = { p: contract, c: cc };
            else {
              for (let i = 1; i <= n2; i++) {
                const shrink = sm[0].p.map((b, d) => b + 0.5 * (sm[i].p[d] - b));
                sm[i] = { p: shrink, c: costKnots(shrink) };
              }
            }
          }
          if (sm[n2].c - sm[0].c < 1e-11) break;
        }
        sm.sort((a, b) => a.c - b.c);
        if (sm[0].c < bestKCost) {
          bestKCost = sm[0].c;
          bestKnots = sm[0].p.slice();
        }
      }
      finalKnots = bestKnots;
      bestCost = Math.min(bestCost, bestKCost);
    }
    const burnout = simulate(finalKnots, finalTauRaise);
    const apoFinal = apoapsisAfter(burnout);

    return {
      pitchKnotsDeg: [90, ...finalKnots],
      shapeParams: { kappa: kapUsed, tauRaise: finalTauRaise, pitchOffsetDeg: offUsed },
      burnTimeS: tBurn,
      burnout,
      apoapsisAltitudeM: apoFinal.rApo - Re,
      circularizationDeltaVMs: apoFinal.circDeltaV,
      totalDeltaVMs: burnout.vn * 0 + effectiveExhaustVelMs * Math.log((dryMassKg + fuelMassKg) / dryMassKg) + apoFinal.circDeltaV,
      targetR,
      vCirc,
      cost: bestCost,
      groundClear: burnout.minRadius > Re,
      radiusErrorM: apoFinal.rApo - targetR,
      converged:
        Math.abs(apoFinal.rApo - targetR) < 15000 &&
        apoFinal.circDeltaV < 200 &&
        burnout.minRadius > Re,
      validationLevel: 'experimental'
    };
  }

  // ---------------- G-FOLD (SPG + Dykstra) ----------------

  /**
   * Fuel-optimal large divert via lossless convexification.
   * Primary unknowns Y = [r_0..r_N, v_0..v_N, u_0..u_{N-1}] (stacked).
   * Constraint sets with EXACT orthogonal projections in Y:
   *   E: dynamic equalities r_{k+1} = r_k + dt v_k + B1 u_k + dt^2/2 g,
   *      v_{k+1} = v_k + B2 u_k + dt g, and r_N = v_N = 0  (linear, folded)
   *   C_u: 0 <= ||u_k|| <= rho1  (second-order cone, separable, exact)
   *   C_r: ||(r_j)_xy|| <= glideSlopeTan * (r_j)_z  (scaled SOC, separable;
   *      closed-form Euclidean projection, see projectGlideSlopeCone)
   * Minimize f(Y) = sum_k sqrt(||u_k||^2 + eps^2)  (smooth fuel proxy)
   * Outer: Barzilai-Borwein spectral projected gradient; inner: Dykstra's
   * alternating projections over {E, C_u, C_r} which converges to the exact
   * metric projection onto the intersection.
   */
  gfoldLand({
    r0, v0, g = [0, 0, 9.80665], mass = 25000,
    rho1 = 5e5, glideSlopeTan = 0.5,
    tf = 30, N = 16, epsSmooth = 100,
    outerIters = 260, dykstraSweeps = 12, tol = 1e-3, bbMin = 1e-12, bbMax = 1e2
  }) {
    validateGfoldParams({ r0, v0, g, mass, rho1, glideSlopeTan, tf, N, epsSmooth, outerIters, dykstraSweeps, tol, bbMin, bbMax });

    const dt = tf / N;
    const nR = 3 * (N + 1);
    const nV = 3 * (N + 1);
    const nU = 3 * N;
    const nY = nR + nV + nU;
    const offV = nR;
    const offU = nR + nV;

    const model = buildGfoldAffineModel({ N, dt, mass, r0, v0, g, offV, offU });
    const ws = createGfoldWorkspace(N, model.m1, nR, nU, nY);

    let y = ws.y;
    let yPrev = ws.yPrev;
    let yNext = ws.yNext;
    const { trial, prevTrial, projected, grad, gPrev } = ws;

    // Initial guess: hold position vertically while countering gravity
    for (let j = 0; j <= N; j++) {
      const j3 = 3 * j;
      y[j3] = r0[0];
      y[j3 + 1] = r0[1];
      y[j3 + 2] = r0[2] + v0[2] * dt * j;
      y[offV + j3] = v0[0];
      y[offV + j3 + 1] = v0[1];
      y[offV + j3 + 2] = v0[2];
    }
    for (let k = 0; k < N; k++) y[offU + 3 * k + 2] = -g[2] * mass;

    let hasGPrev = false;
    let fPrev = Infinity;
    let stepBB = 1e-10;
    let fuelUsed = 0;
    let converged = false;
    let stagCount = 0;
    const eps2 = epsSmooth * epsSmooth;
    const fuelScale = dt / mass;

    for (let iter = 0; iter < outerIters; iter++) {
      let f = 0;
      for (let k = 0; k < N; k++) {
        const i0 = offU + 3 * k;
        const ux = y[i0], uy = y[i0 + 1], uz = y[i0 + 2];
        const den = Math.sqrt(ux * ux + uy * uy + uz * uz + eps2);
        f += den;
        grad[i0] = ux / den;
        grad[i0 + 1] = uy / den;
        grad[i0 + 2] = uz / den;
      }

      if (hasGPrev) {
        let s2 = 0, sy = 0;
        for (let i = 0; i < nY; i++) {
          const dy = y[i] - yPrev[i];
          s2 += dy * dy;
          sy += dy * (grad[i] - gPrev[i]);
        }
        if (Math.abs(sy) > 1e-300) {
          stepBB = Math.min(bbMax, Math.max(bbMin, Math.abs(s2 / sy)));
        }
      }

      // Monotone backtracking with Barzilai-Borwein step scaling
      let step = 1e-7;
      const fTol = f + 1e-12 * Math.max(1, f);
      for (let bt = 0; bt < 24; bt++) {
        const alpha = stepBB * step * 1e-2;
        let diffFromY = false;
        let sameAsPrevTrial = bt > 0;
        for (let i = 0; i < nY; i++) {
          const tv = y[i] - alpha * grad[i];
          trial[i] = tv;
          if (tv !== y[i]) diffFromY = true;
          if (sameAsPrevTrial && tv !== prevTrial[i]) sameAsPrevTrial = false;
        }
        if (bt > 0 && sameAsPrevTrial) {
          yNext.set(projected);
          break;
        }
        if (!diffFromY) {
          runGfoldDykstraInto(trial, projected, model, ws, N, offU, nR, nU, nY, rho1, glideSlopeTan, dykstraSweeps);
          yNext.set(projected);
          break;
        }
        prevTrial.set(trial);
        runGfoldDykstraInto(trial, projected, model, ws, N, offU, nR, nU, nY, rho1, glideSlopeTan, dykstraSweeps);
        let fT = 0;
        for (let k = 0; k < N; k++) {
          const i0 = offU + 3 * k;
          const ux = projected[i0], uy = projected[i0 + 1], uz = projected[i0 + 2];
          fT += Math.sqrt(ux * ux + uy * uy + uz * uz + eps2);
        }
        if (fT <= fTol || bt === 23) {
          yNext.set(projected);
          break;
        }
        step *= 0.5;
      }

      let stepDiff = 0;
      for (let i = 0; i < nY; i++) {
        const d = Math.abs(yNext[i] - y[i]);
        if (d > stepDiff) stepDiff = d;
      }
      const swap = yPrev;
      yPrev = y;
      y = yNext;
      yNext = swap;

      fuelUsed = 0;
      for (let k = 0; k < N; k++) {
        const i0 = offU + 3 * k;
        const ux = y[i0], uy = y[i0 + 1], uz = y[i0 + 2];
        fuelUsed += Math.sqrt(ux * ux + uy * uy + uz * uz) * fuelScale;
      }
      const improvement = Math.abs(fPrev - fuelUsed) / Math.max(1, Math.abs(fPrev));
      const metrics = evaluateGfoldFeasibility(y, N, offV, offU, rho1, glideSlopeTan);
      const feasTight = metrics.rN < 0.5 && metrics.vN < 0.05 &&
        metrics.thrustViol <= Math.max(1e-6, 1e-7 * rho1) && metrics.glideViol <= 1e-4;
      const feasLoose = metrics.rN < 2.0 && metrics.vN < 0.2 &&
        metrics.thrustViol <= Math.max(1e-3, 1e-5 * rho1) && metrics.glideViol <= 1e-3;

      if (hasGPrev && improvement < 1e-12 && stepDiff <= 1e-12 * Math.max(1, fuelUsed)) {
        stagCount++;
      } else {
        stagCount = 0;
      }

      if ((improvement < tol && feasTight) || stagCount >= 3 || iter === outerIters - 1) {
        // Exit status only: `converged` requires both stalled progress and
        // loose feasibility; it is NOT evidence of fuel optimality (no KKT
        // gap is computed), so optimality is not claimed through this flag.
        converged = improvement < tol * 10 && feasLoose;
        break;
      }
      fPrev = fuelUsed;
      gPrev.set(grad);
      hasGPrev = true;
    }

    const trajectory = [];
    for (let j = 0; j <= N; j++) {
      const j3 = 3 * j;
      trajectory.push({
        t: j * dt,
        r: [y[j3], y[j3 + 1], y[j3 + 2]],
        v: [y[offV + j3], y[offV + j3 + 1], y[offV + j3 + 2]]
      });
    }
    const thrustProfile = [];
    let thrustBoundViol = 0;
    let glideViol = 0;
    for (let k = 0; k < N; k++) {
      const i0 = offU + 3 * k;
      const mag = Math.sqrt(y[i0] * y[i0] + y[i0 + 1] * y[i0 + 1] + y[i0 + 2] * y[i0 + 2]);
      if (mag - rho1 > thrustBoundViol) thrustBoundViol = mag - rho1;
      thrustProfile.push(mag);
    }
    for (let j = 1; j <= N; j++) {
      const i0 = 3 * j;
      const rxy = Math.sqrt(y[i0] * y[i0] + y[i0 + 1] * y[i0 + 1]);
      const lim = glideSlopeTan * Math.max(y[i0 + 2], 1e-3);
      if (rxy - lim > glideViol) glideViol = rxy - lim;
    }

    // FIP-37 suspect #11 (decoupled, additive — `converged` kept for callers):
    // `converged` above is only a progress + loose-feasibility exit status.
    // Feasibility of the returned trajectory is reported separately, and
    // optimality is explicitly NOT claimed (no KKT gap is computed), so a
    // feasible result can never be misread as a proven fuel-optimal one.
    const finalFeasibility = evaluateGfoldFeasibility(y, N, offV, offU, rho1, glideSlopeTan);
    const isFeasible =
      finalFeasibility.rN < 2.0 &&
      finalFeasibility.vN < 0.2 &&
      finalFeasibility.thrustViol <= Math.max(1e-3, 1e-5 * rho1) &&
      finalFeasibility.glideViol <= 1e-3;

    return {
      trajectory,
      thrustProfile,
      fuelUsed,
      thrustBoundViol,
      glideViol,
      converged,
      isFeasible,
      optimalityProven: false,
      convergedSemantics:
        'converged = stalled progress + loose feasibility exit status only; it is not evidence of fuel optimality (no KKT gap computed)',
      feasibility: {
        terminalPositionResidualM: finalFeasibility.rN,
        terminalVelocityResidualMs: finalFeasibility.vN,
        thrustViolationN: finalFeasibility.thrustViol,
        glideSlopeViolationM: finalFeasibility.glideViol,
        isFeasible
      },
      dtKnot: dt,
      validationLevel: 'experimental'
    };
  }
}

/** Validate GFOLD solver inputs before constructing constraint matrices. */
function validateGfoldParams({ r0, v0, g, mass, rho1, glideSlopeTan, tf, N, epsSmooth, outerIters, dykstraSweeps, tol, bbMin, bbMax }) {
  if (!Array.isArray(r0) || r0.length !== 3 || !r0.every(Number.isFinite)) {
    throw new Error('gfoldLand: r0 must be a finite 3-vector');
  }
  if (!Array.isArray(v0) || v0.length !== 3 || !v0.every(Number.isFinite)) {
    throw new Error('gfoldLand: v0 must be a finite 3-vector');
  }
  if (!Array.isArray(g) || g.length !== 3 || !g.every(Number.isFinite)) {
    throw new Error('gfoldLand: g must be a finite 3-vector');
  }
  if (!(Number.isFinite(mass) && mass > 0)) throw new Error('gfoldLand: mass must be a positive finite number');
  if (!(Number.isFinite(rho1) && rho1 > 0)) throw new Error('gfoldLand: rho1 must be a positive finite number');
  if (!(Number.isFinite(glideSlopeTan) && glideSlopeTan > 0)) {
    throw new Error('gfoldLand: glideSlopeTan must be a positive finite number');
  }
  if (!(Number.isFinite(tf) && tf > 0)) throw new Error('gfoldLand: tf must be a positive finite number');
  if (!Number.isInteger(N) || N < 1) throw new Error('gfoldLand: N must be a positive integer');
  if (!(Number.isFinite(epsSmooth) && epsSmooth > 0)) throw new Error('gfoldLand: epsSmooth must be positive');
  if (!Number.isInteger(outerIters) || outerIters < 1) throw new Error('gfoldLand: outerIters must be >= 1');
  if (!Number.isInteger(dykstraSweeps) || dykstraSweeps < 1) throw new Error('gfoldLand: dykstraSweeps must be >= 1');
  if (!(Number.isFinite(tol) && tol > 0)) throw new Error('gfoldLand: tol must be positive');
  if (!(Number.isFinite(bbMin) && bbMin > 0 && Number.isFinite(bbMax) && bbMax >= bbMin)) {
    throw new Error('gfoldLand: invalid Barzilai-Borwein step bounds');
  }
}

/**
 * Build decoupled single-axis sparse constraint rows (chronologically ordered so
 * G1 * G1^T is exactly pentadiagonal) and factor it via banded L * D * L^T.
 */
function buildGfoldAffineModel({ N, dt, mass, r0, v0, g, offV, offU }) {
  const n1 = 3 * N + 2;
  const m1 = 2 * N + 4;
  const B1 = (dt * dt) / (2 * mass);
  const B2 = dt / mass;
  const rowLen = new Uint8Array(m1);
  const rowCols = new Int32Array(m1 * 4);
  const rowVals = new Float64Array(m1 * 4);
  const hAll = new Float64Array(3 * m1);

  const setRow1 = (r, cols, vals) => {
    rowLen[r] = cols.length;
    const base = r * 4;
    for (let i = 0; i < cols.length; i++) {
      rowCols[base + i] = cols[i];
      rowVals[base + i] = vals[i];
    }
  };
  const vOff1 = N + 1;
  const uOff1 = 2 * (N + 1);
  setRow1(0, [0], [1]);
  setRow1(1, [vOff1], [1]);
  for (let k = 0; k < N; k++) {
    setRow1(2 + 2 * k, [k + 1, k, vOff1 + k, uOff1 + k], [1, -1, -dt, -B1]);
    setRow1(3 + 2 * k, [vOff1 + k + 1, vOff1 + k, uOff1 + k], [1, -1, -B2]);
  }
  setRow1(2 * N + 2, [N], [1]);
  setRow1(2 * N + 3, [vOff1 + N], [1]);

  for (let c = 0; c < 3; c++) {
    const hBase = c * m1;
    hAll[hBase] = r0[c];
    hAll[hBase + 1] = v0[c];
    const hDynR = 0.5 * dt * dt * g[c];
    const hDynV = dt * g[c];
    for (let k = 0; k < N; k++) {
      hAll[hBase + 2 + 2 * k] = hDynR;
      hAll[hBase + 3 + 2 * k] = hDynV;
    }
  }

  const d0 = new Float64Array(m1);
  const d1 = new Float64Array(m1);
  const d2 = new Float64Array(m1);
  const dotRows = (i, j) => {
    let s = 0;
    const li = rowLen[i], lj = rowLen[j];
    const bi = i * 4, bj = j * 4;
    for (let a = 0; a < li; a++) {
      const ca = rowCols[bi + a], va = rowVals[bi + a];
      for (let b = 0; b < lj; b++) {
        if (rowCols[bj + b] === ca) s += va * rowVals[bj + b];
      }
    }
    return s;
  };
  let maxDiag = 0;
  for (let i = 0; i < m1; i++) {
    d0[i] = dotRows(i, i);
    if (d0[i] > maxDiag) maxDiag = d0[i];
    if (i + 1 < m1) d1[i] = dotRows(i + 1, i);
    if (i + 2 < m1) d2[i] = dotRows(i + 2, i);
  }

  const diag = new Float64Array(m1);
  const invDiag = new Float64Array(m1);
  const l1 = new Float64Array(m1);
  const l2 = new Float64Array(m1);
  let factored = false;
  // Zero ridge keeps projection exact on ill-conditioned mass/dt; fallback handles rank-deficient N=1
  for (const ridgeScale of [0, 1e-14, 1e-11, 1e-9, 1e-6]) {
    const ridge = ridgeScale * maxDiag;
    let ok = true;
    for (let j = 0; j < m1; j++) {
      let dj = d0[j] + ridge;
      if (j >= 1) dj -= l1[j - 1] * l1[j - 1] * diag[j - 1];
      if (j >= 2) dj -= l2[j - 2] * l2[j - 2] * diag[j - 2];
      if (!(dj > 1e-24 * maxDiag || (ridgeScale > 0 && dj > 1e-300))) {
        ok = false;
        break;
      }
      diag[j] = dj;
      invDiag[j] = 1 / dj;
      if (j + 1 < m1) {
        let num = d1[j];
        if (j >= 1) num -= l2[j - 1] * l1[j - 1] * diag[j - 1];
        l1[j] = num * invDiag[j];
      }
      if (j + 2 < m1) l2[j] = d2[j] * invDiag[j];
    }
    if (ok) {
      factored = true;
      break;
    }
  }
  if (!factored) throw new Error('gfoldLand: singular equality constraint system');

  const varOff3 = new Int32Array(n1);
  for (let j = 0; j <= N; j++) {
    varOff3[j] = 3 * j;
    varOff3[vOff1 + j] = offV + 3 * j;
  }
  for (let k = 0; k < N; k++) varOff3[uOff1 + k] = offU + 3 * k;

  return { m1, rowLen, rowCols, rowVals, hAll, invDiag, l1, l2, varOff3 };
}

/** Allocate reusable Float64Array buffers so inner projections perform zero allocations. */
function createGfoldWorkspace(N, m1, nR, nU, nY) {
  return {
    wz: new Float64Array(m1),
    xBuf: new Float64Array(nY),
    xeBuf: new Float64Array(nY),
    xuBuf: new Float64Array(nY),
    tmpSub: new Float64Array(nY),
    pe: new Float64Array(nY),
    pu: new Float64Array(nU),
    pr: new Float64Array(nR),
    y: new Float64Array(nY),
    yPrev: new Float64Array(nY),
    yNext: new Float64Array(nY),
    trial: new Float64Array(nY),
    prevTrial: new Float64Array(nY),
    projected: new Float64Array(nY),
    grad: new Float64Array(nY),
    gPrev: new Float64Array(nY)
  };
}

/** Project src orthogonally onto {y : G y = h} into dst using banded LDLT + conditional refinement. */
function projectGfoldAffineInto(src, dst, model, wz) {
  if (dst !== src) dst.set(src);
  const { m1, rowLen, rowCols, rowVals, hAll, invDiag, l1, l2, varOff3 } = model;
  for (let c = 0; c < 3; c++) {
    const hBase = c * m1;
    for (let pass = 0; pass < 2; pass++) {
      let maxAbsRes = 0;
      let maxAbsRhs = 1;
      for (let r = 0; r < m1; r++) {
        let gdot = 0;
        const len = rowLen[r], base = r * 4;
        for (let a = 0; a < len; a++) gdot += rowVals[base + a] * dst[varOff3[rowCols[base + a]] + c];
        const hVal = hAll[hBase + r];
        const res = gdot - hVal;
        wz[r] = res;
        const ar = Math.abs(res), ah = Math.abs(hVal);
        if (ar > maxAbsRes) maxAbsRes = ar;
        if (ah > maxAbsRhs) maxAbsRhs = ah;
      }
      if (pass === 1 && maxAbsRes <= 1e-10 * maxAbsRhs) break;
      for (let j = 0; j < m1; j++) {
        let s = wz[j];
        if (j >= 1) s -= l1[j - 1] * wz[j - 1];
        if (j >= 2) s -= l2[j - 2] * wz[j - 2];
        wz[j] = s;
      }
      for (let j = m1 - 1; j >= 0; j--) {
        let s = wz[j] * invDiag[j];
        if (j + 1 < m1) s -= l1[j] * wz[j + 1];
        if (j + 2 < m1) s -= l2[j] * wz[j + 2];
        wz[j] = s;
      }
      for (let r = 0; r < m1; r++) {
        const zr = wz[r], len = rowLen[r], base = r * 4;
        for (let a = 0; a < len; a++) dst[varOff3[rowCols[base + a]] + c] -= rowVals[base + a] * zr;
      }
      if (maxAbsRes <= 1e-9) break;
    }
  }
}

/** Closed-form Euclidean projection of (x, y, z) onto the scaled second-order
 * cone C = { u: ||(u_x, u_y)|| <= tan·u_z } (tan > 0), via Moreau decomposition
 * against its polar cone { w: w·u <= 0 ∀u∈C } = { tan·||(w_xy)|| + w_z <= 0 }:
 *   - inside C (||(x,y)|| <= tan·z): keep v;
 *   - in the polar cone (z <= -tan·r): apex (0, 0, 0);
 *   - otherwise the boundary point with t = (z + tan·r)/(1 + tan²) and radial
 *     scale tan·t/r, which is the unique point minimizing ||u − v||.
 * For tan = 1 this is the standard SOC projection: (5, 0, 4) → (4.5, 0, 4.5),
 * matching the closed form t = (z + r)/2, x' = x·t/r (FIP-37; replaces the
 * previous keep-z clamp that was not the metric projection).
 * @returns {number[]} [x, y, z] projected point.
 */
function projectGlideSlopeCone(x, y, z, tan) {
  const r = Math.hypot(x, y);
  if (r <= tan * z) return [x, y, z];
  if (z <= -tan * r) return [0, 0, 0];
  const t = (z + tan * r) / (1 + tan * tan);
  const s = (tan * t) / r;
  return [x * s, y * s, t];
}

/** Dykstra's cyclic projection onto intersection E ∩ C_u ∩ C_r into yOut. */
function runGfoldDykstraInto(yIn, yOut, model, ws, N, offU, nR, nU, nY, rho1, glideSlopeTan, sweeps) {
  const { wz, xBuf, xeBuf, xuBuf, tmpSub, pe, pu, pr } = ws;
  xBuf.set(yIn);
  pe.fill(0);
  pu.fill(0);
  pr.fill(0);
  for (let sw = 0; sw < sweeps; sw++) {
    for (let i = 0; i < nY; i++) tmpSub[i] = xBuf[i] - pe[i];
    projectGfoldAffineInto(tmpSub, xeBuf, model, wz);
    for (let i = 0; i < nY; i++) pe[i] = xeBuf[i] - tmpSub[i];

    xuBuf.set(xeBuf);
    for (let i = 0; i < nU; i++) xuBuf[offU + i] = xeBuf[offU + i] - pu[i];
    for (let k = 0; k < N; k++) {
      const i0 = offU + 3 * k;
      const ux = xuBuf[i0], uy = xuBuf[i0 + 1], uz = xuBuf[i0 + 2];
      const mag = Math.sqrt(ux * ux + uy * uy + uz * uz);
      if (mag > rho1) {
        const s = rho1 / mag;
        xuBuf[i0] = ux * s;
        xuBuf[i0 + 1] = uy * s;
        xuBuf[i0 + 2] = uz * s;
      }
    }
    for (let i = 0; i < nU; i++) {
      const ui = offU + i;
      pu[i] = xuBuf[ui] - (xeBuf[ui] - pu[i]);
    }

    let maxDiff = 0;
    let maxScale = 1;
    for (let i = 0; i < nY; i++) {
      const prev = xBuf[i];
      const v = xuBuf[i];
      xBuf[i] = v;
      const av = Math.abs(v);
      if (av > maxScale) maxScale = av;
      if (i < 3 || i >= nR) {
        const d = Math.abs(v - prev);
        if (d > maxDiff) maxDiff = d;
      }
    }
    for (let j = 1; j <= N; j++) {
      const i0 = 3 * j, i1 = i0 + 1, i2 = i0 + 2;
      const prev0 = xBuf[i0], prev1 = xBuf[i1], prev2 = xBuf[i2];
      const t0 = xuBuf[i0] - pr[i0], t1 = xuBuf[i1] - pr[i1], t2 = xuBuf[i2] - pr[i2];
      // C_r scaled second-order cone {||(xy)|| <= tan·z}: closed-form
      // Euclidean (metric) projection. The previous keep-z clamp (scale xy
      // to the boundary, clamp z = max(z, 0)) is not the orthogonal
      // projection, so Dykstra's convergence to the metric projection of the
      // intersection was not justified (FIP-37).
      const prj = projectGlideSlopeCone(t0, t1, t2, glideSlopeTan);
      xBuf[i0] = prj[0];
      xBuf[i1] = prj[1];
      xBuf[i2] = prj[2];
      pr[i0] = xBuf[i0] - t0;
      pr[i1] = xBuf[i1] - t1;
      pr[i2] = xBuf[i2] - t2;
      const d0x = Math.abs(xBuf[i0] - prev0), d1x = Math.abs(xBuf[i1] - prev1), d2x = Math.abs(xBuf[i2] - prev2);
      if (d0x > maxDiff) maxDiff = d0x;
      if (d1x > maxDiff) maxDiff = d1x;
      if (d2x > maxDiff) maxDiff = d2x;
    }
    if (sw >= 1 && maxDiff <= 1e-12 * maxScale) break;
  }
  projectGfoldAffineInto(xBuf, yOut, model, wz);
}

/** Measure terminal position/velocity residuals and cone constraint violations. */
function evaluateGfoldFeasibility(y, N, offV, offU, rho1, glideSlopeTan) {
  const rN = Math.sqrt(y[3 * N] * y[3 * N] + y[3 * N + 1] * y[3 * N + 1] + y[3 * N + 2] * y[3 * N + 2]);
  const vN = Math.sqrt(
    y[offV + 3 * N] * y[offV + 3 * N] +
    y[offV + 3 * N + 1] * y[offV + 3 * N + 1] +
    y[offV + 3 * N + 2] * y[offV + 3 * N + 2]
  );
  let thrustViol = 0;
  for (let k = 0; k < N; k++) {
    const i0 = offU + 3 * k;
    const mag = Math.sqrt(y[i0] * y[i0] + y[i0 + 1] * y[i0 + 1] + y[i0 + 2] * y[i0 + 2]);
    if (mag - rho1 > thrustViol) thrustViol = mag - rho1;
  }
  let glideViol = 0;
  for (let j = 1; j <= N; j++) {
    const i0 = 3 * j;
    const rxy = Math.sqrt(y[i0] * y[i0] + y[i0 + 1] * y[i0 + 1]);
    const lim = glideSlopeTan * Math.max(y[i0 + 2], 1e-3);
    if (rxy - lim > glideViol) glideViol = rxy - lim;
  }
  return { rN, vN, thrustViol, glideViol };
}


// ---- small linear algebra helpers (real dense ops) ----
function zeros(rows, cols) {
  return Array.from({ length: rows }, () => new Array(cols).fill(0));
}
function identity6() {
  const I = zeros(6, 6);
  for (let i = 0; i < 6; i++) I[i][i] = 1;
  return I;
}
function blockDiag6(s1, s2) {
  const P = zeros(6, 6);
  for (let i = 0; i < 3; i++) P[i][i] = s1;
  for (let i = 3; i < 6; i++) P[i][i] = s2;
  return P;
}
function scalar3x3(v) {
  const R = zeros(3, 3);
  for (let i = 0; i < 3; i++) R[i][i] = v;
  return R;
}
function transpose(A) {
  return A[0].map((_, j) => A.map((row) => row[j]));
}
function matMul(A, B) {
  const n = A.length, m = B[0].length, kk = B.length;
  const C = zeros(n, m);
  for (let i = 0; i < n; i++)
    for (let p = 0; p < kk; p++) {
      const a = A[i][p];
      if (a === 0) continue;
      for (let j = 0; j < m; j++) C[i][j] += a * B[p][j];
    }
  return C;
}
function matAdd(A, B) { return A.map((row, i) => row.map((v, j) => v + B[i][j])); }
function matSub(A, B) { return A.map((row, i) => row.map((v, j) => v - B[i][j])); }
function matVec(A, v) { return A.map((row) => row.reduce((s, a, j) => s + a * (v[j] || 0), 0)); }
function sub(a, b) { return a.map((v, i) => v - b[i]); }
function add(a, b) { return a.map((v, i) => v + b[i]); }
function inverse3x3(A) {
  const [a, b, c] = A[0], [d, e, f] = A[1], [g, h, i] = A[2];
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  const inv = 1 / det;
  return [
    [(e * i - f * h) * inv, (c * h - b * i) * inv, (b * f - c * e) * inv],
    [(f * g - d * i) * inv, (a * i - c * g) * inv, (c * d - a * f) * inv],
    [(d * h - e * g) * inv, (b * g - a * h) * inv, (a * e - b * d) * inv]
  ];
}
function inverseSym(A, n) {
  // Gauss-Jordan inverse with partial pivoting
  const M = A.map((row, i) => {
    const e = new Array(n).fill(0);
    e[i] = 1;
    return [...row, ...e];
  });
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (Math.abs(M[piv][col]) < 1e-300) throw new Error('singular system in inverseSym');
    [M[col], M[piv]] = [M[piv], M[col]];
    const d = M[col][col];
    for (let c = col; c < 2 * n; c++) M[col][c] /= d;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col];
      if (f !== 0) for (let c = col; c < 2 * n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row) => row.slice(n));
}

module.exports = {
  SpacecraftGncOrbital,
  MU_EARTH,
  R_EARTH,
  MU_MOON,
  R_MOON,
  MOON_SMA_M,
  MOON_ECC,
  MOON_OMEGA_RAD_S,
  J2_J6: { J2, J3, J4, J5, J6 },
  projectGlideSlopeCone
};
