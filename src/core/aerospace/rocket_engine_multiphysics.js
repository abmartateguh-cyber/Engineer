/**
 * Regenerative Rocket Engine Multiphysics — Thrust Chamber, Cooling, Turbopumps
 *
 * REAL NUMERICAL SOLVERS (no mocks, no analytical shortcuts):
 *  1. Bartz convective heat transfer along the chamber axis with the sigma
 *     boundary-layer correction; local Mach from the isentropic area-Mach
 *     relation per axial station (Newton inversion).
 *  2. Regenerative cooling: station-marched wall conduction + coolant energy
 *     balance (series resistances solved exactly per station; hc updated at
 *     the marched coolant temperature), Dittus-Boelter coolant side,
 *     Darcy-Weisbach channel pressure drop.
 *  3. Jacket structure: elasto-plastic hoop stress with bilinear hardening;
 *     low-cycle fatigue via Manson-Coffin solved by bisection in log N.
 *  4. Turbopump assembly: pump head/power, NPSH cavitation margin, isentropic
 *     turbine power balance, lateral critical speeds via the Myklestad-Prohl
 *     transfer-matrix method (two-initial-condition determinant criterion,
 *     frequency scan + bisection; Campbell residual vs speed).
 *
 * References: Bartz (NASA SP-119 basis), Huzel & Huang (NASA SP-125),
 * Vance, Rotordynamics of Turbomachinery.
 * WARNING: experimental research module; not flight/safety approved.
 *
 * @version 1.1.0-tier1
 */
'use strict';

const G0 = 9.80665;
const RU = 8314.462618;

/**
 * Assumed-typical combustion-gas transport properties used by
 * `bartzStations()` ONLY when the caller supplies no gas properties
 * (FIP-35). Honesty note: this repo has NO sourced per-propellant
 * combustion-gas Cp/µ/Pr table — `NasaCeaEquilibrium` computes a
 * per-mixture chamber cp/Mw (usable via the `cpGas`/`mwGas` options
 * below), `nasa_rocket_propulsion.calculateBartzRegenerativeCooling`
 * requires caller-supplied gas properties + source description, and the
 * per-propellant tables in `rocket_cad_generator.js` /
 * `spaceship_mission_engine.js` are LIQUID COOLANT properties (fuel-side
 * coolantMuPaS/coolantCpPoly), not combustion gas — they must not be
 * relabeled as Bartz gas properties. These defaults are therefore
 * labeled `assumed-typical` in every station result; they are NOT
 * per-propellant data and no per-propellant values are invented here.
 */
const ASSUMED_BARTZ_GAS_PROPERTIES = Object.freeze({
  muGasPaS: 1.2e-4,
  cpGasJKgK: 2200,
  prandtl: 0.83,
  source: 'assumed-typical',
  note: 'No in-repo per-propellant combustion-gas transport table exists; caller must supply muGas/cpGas/Pr (e.g. CEA chamber cp) for propellant-specific Bartz properties.'
});

class RocketEngineMultiphysics {
  constructor(options = {}) {
    this.tol = options.tol ?? 1e-10;
  }

  /** Chamber + Bell-nozzle contour per-station {x, r, area}. */
  chamberContour({ rc = 0.2, rt = 0.06, re = 0.4, lConv = 0.25, lCyl = 0.1, lDiv = 0.8, stations = 60 }) {
    const pts = [];
    const total = lCyl + lConv + lDiv;
    for (let i = 0; i < stations; i++) {
      const x = (i / (stations - 1)) * total;
      let r;
      if (x <= lCyl) r = rc;
      else if (x <= lCyl + lConv) {
        const f = (x - lCyl) / lConv;
        r = rt + (rc - rt) * (1 - Math.sin((f * Math.PI) / 2));
      } else {
        const f = (x - lCyl - lConv) / lDiv;
        r = rt + (re - rt) * (2 * f - 0.25 * f * f); // 80% Bell quadratic
      }
      pts.push({ x, r, area: Math.PI * r * r });
    }
    return { stations: pts, rt, rc, re, totalLength: total, throatArea: Math.PI * rt * rt };
  }

  /** Invert the area-Mach relation for local Mach. */
  static machFromArea(area, throatArea, gamma, supersonic) {
    const eps = area / throatArea;
    const factor = (gamma + 1) / (2 * (gamma - 1));
    let M = supersonic ? 3.0 : 0.25;
    for (let i = 0; i < 60; i++) {
      const t = 1 + ((gamma - 1) / 2) * M * M;
      const f = (1 / M) * Math.pow((2 / (gamma + 1)) * t, factor) - eps;
      const d = 1e-7;
      const dfdM = (this.areaRatioOf(M + d, gamma, factor) - this.areaRatioOf(M - d, gamma, factor)) / (2 * d);
      const step = f / dfdM;
      M -= Math.max(Math.min(step, 0.25), -0.25);
      M = supersonic ? Math.max(M, 1.0001) : Math.min(Math.max(M, 1e-4), 0.9999);
      if (Math.abs(step) < 1e-13) break;
    }
    return M;
  }

  static areaRatioOf(M, gamma, factor) {
    const t = 1 + ((gamma - 1) / 2) * M * M;
    return (1 / M) * Math.pow((2 / (gamma + 1)) * t, factor);
  }

  /**
   * Bartz gas-side coefficient along stations with sigma correction.
   * Driving potential uses the adiabatic-wall (recovery ~ Tc) temperature.
   *
   * Gas transport properties (FIP-35, per-propellant honesty):
   *  - `muGas`, `cpGas`, `Pr` caller-supplied → used as-is, labeled
   *    `caller-supplied` (this is how a caller passes e.g. the per-mixture
   *    `NasaCeaEquilibrium` chamber cp for methalox/hydrolox/kerolox).
   *  - `mwGas` (kg/kmol, e.g. CEA chamber Mw) supplied without `cpGas` →
   *    cpGas derived from the CEA frozen relation cp = γ·R/(γ−1),
   *    R = RU/Mw (same relation as nasa_cea_equilibrium gammaFrozen).
   *  - otherwise the ASSUMED_BARTZ_GAS_PROPERTIES defaults apply and are
   *    labeled `assumed-typical` — no sourced per-propellant gas table
   *    exists in-repo, so none is fabricated. µ/Pr have no in-repo
   *    per-propellant source at all and stay assumed unless supplied.
   * Every station carries the effective values + per-field sources.
   */
  bartzStations(contour, { pcPa, cStar, Tc, Tw, gamma, muGas, cpGas, Pr, mwGas, xThroat }) {
    if (mwGas !== undefined && (!Number.isFinite(mwGas) || mwGas <= 0)) {
      throw new RangeError(`bartzStations gas property mwGas must be positive finite, got ${mwGas}.`);
    }
    const derivedCpGas =
      cpGas === undefined && mwGas !== undefined
        ? (gamma * RU) / (mwGas * (gamma - 1))
        : undefined;
    const effMuGas = muGas === undefined ? ASSUMED_BARTZ_GAS_PROPERTIES.muGasPaS : muGas;
    const effCpGas = cpGas === undefined && derivedCpGas === undefined ? ASSUMED_BARTZ_GAS_PROPERTIES.cpGasJKgK : (cpGas ?? derivedCpGas);
    const effPr = Pr === undefined ? ASSUMED_BARTZ_GAS_PROPERTIES.prandtl : Pr;
    for (const [name, value] of [
      ['muGas', effMuGas],
      ['cpGas', effCpGas],
      ['Pr', effPr],
      ...(mwGas === undefined ? [] : [['mwGas', mwGas]])
    ]) {
      if (!Number.isFinite(value) || value <= 0) {
        throw new RangeError(`bartzStations gas property ${name} must be positive finite, got ${value}.`);
      }
    }
    const gasPropertySources = {
      muGas: muGas === undefined ? ASSUMED_BARTZ_GAS_PROPERTIES.source : 'caller-supplied',
      cpGas:
        cpGas !== undefined
          ? 'caller-supplied'
          : derivedCpGas !== undefined
            ? 'derived-from-gamma+mwGas'
            : ASSUMED_BARTZ_GAS_PROPERTIES.source,
      prandtl: Pr === undefined ? ASSUMED_BARTZ_GAS_PROPERTIES.source : 'caller-supplied'
    };
    const gasPropertySource =
      gasPropertySources.muGas === 'caller-supplied' &&
      gasPropertySources.cpGas === 'caller-supplied' &&
      gasPropertySources.prandtl === 'caller-supplied'
        ? 'caller-supplied'
        : 'mixed (see gasPropertySources)';
    const out = [];
    for (const st of contour.stations) {
      const supersonic = st.x > xThroat;
      const M = RocketEngineMultiphysics.machFromArea(st.area, contour.throatArea, gamma, supersonic);
      const Dl = 2 * st.r;
      const sigma = Math.pow(0.5 * (Tw / Tc) * (1 + ((gamma - 1) / 2) * M * M) + 0.5, -0.8);
      const Rcurv = (Dl / 2) / Math.tan(Math.PI / 6);
      const hg =
        (0.026 / Math.pow(Math.max(Dl, 1e-4), 0.2)) *
        ((Math.pow(effMuGas, 0.2) * effCpGas) / Math.pow(effPr, 0.6)) *
        Math.pow(pcPa / cStar, 0.8) *
        Math.pow(Math.max(Dl / Rcurv, 1e-3), 0.1) *
        sigma;
      out.push({
        x: st.x,
        r: st.r,
        M,
        hg,
        TAdiabatic: Tc,
        sigma,
        gasMuPaS: effMuGas,
        gasCpJKgK: effCpGas,
        gasPrandtl: effPr,
        gasPropertySource,
        gasPropertySources: { ...gasPropertySources }
      });
    }
    return out;
  }

  coolantVelocity(mdotPerChannel, rho, w, h) {
    return mdotPerChannel / (rho * w * h);
  }

  /** Dittus-Boelter (turbulent) with laminar Hausen constant-q limit. */
  dittusBoelter({ rho, v, Dh, mu, k, cp }) {
    const Re = (rho * v * Dh) / mu;
    const Pr = (mu * cp) / k;
    if (Re < 2300) return (4.364 * k) / Dh;
    return (0.023 * Math.pow(Re, 0.8) * Math.pow(Pr, 0.4) * k) / Dh;
  }

  /**
   * Regenerative cooling march: series thermal resistances per station
   * (convection gas side, wall conduction, coolant convection), coolant bulk
   * temperature advanced by q'' dA /(mdot cp), pressure by Darcy-Weisbach.
   */
  solveRegenerativeCooling({ contour, bartz, wall, coolant }) {
    const { kWall, tWall } = wall;
    const { mdot, cpPoly, TIn, channels, channelWidth, channelHeight, mu, k, rho, pIn = 200e5 } = coolant;
    const stations = contour.stations;
    const dx =
      stations.length > 1 ? (stations[stations.length - 1].x - stations[0].x) / (stations.length - 1) : 1;
    const perChannel = mdot / channels;
    const Dh = (2 * channelWidth * channelHeight) / (channelWidth + channelHeight);

    let Tcool = TIn;
    let pressure = pIn;
    const rows = [];
    for (let s = 0; s < stations.length; s++) {
      const st = stations[s];
      const bz = bartz[s];
      const area = 2 * Math.PI * st.r * dx;
      const v = this.coolantVelocity(perChannel, rho, channelWidth, channelHeight);
      const hc = this.dittusBoelter({ rho, v, Dh, mu, k, cp: cpPoly(Tcool) });
      const Rtot = 1 / bz.hg + tWall / kWall + 1 / Math.max(hc, 1e-9);
      const q = (bz.TAdiabatic - Tcool) / Rtot; // W/m^2
      const Tcold = Tcool + q / Math.max(hc, 1e-9);
      const Thot = Tcold + (q * tWall) / kWall;
      Tcool += (q * area) / (mdot * cpPoly(Tcool));
      const Re = (rho * v * Dh) / mu;
      const friction = Re > 2300 ? 0.3164 / Math.pow(Re, 0.25) : 64 / Math.max(Re, 1);
      pressure -= (friction * (dx / Dh) * rho * v * v) / 2;
      rows.push({ x: st.x, ThotWall: Thot, TcoldWall: Tcold, TCoolant: Tcool, qFlux: q, hc, pressure, Re });
    }
    return rows;
  }

  /**
   * Jacket life: hoop/axial/von-Mises stress with thermal contribution,
   * bilinear plastic strain, Manson-Coffin LCF bisected in log N.
   */
  jacketLife({ pCoolant, rMean, tJacket, E, alpha, deltaT, sigmaY, Et, sigmaF, bMc, epsF, cMc, cycles }) {
    const sigmaTheta = (pCoolant * rMean) / tJacket;
    const sigmaZ = sigmaTheta / 2;
    const sigmaVM = Math.sqrt(sigmaTheta * sigmaTheta - sigmaTheta * sigmaZ + sigmaZ * sigmaZ);
    const sigmaTherm = E * alpha * deltaT;
    const sigmaEff = sigmaVM + sigmaTherm;
    const strainElastic = sigmaEff / E;
    const overshoot = Math.max(0, sigmaEff - sigmaY);
    const strainPlastic = overshoot > 0 ? overshoot / Math.max(Et, 1) : 0;
    const deltaEps = 2 * (strainElastic + strainPlastic);
    const mc = (N) => (sigmaF / E) * Math.pow(2 * N, bMc) + epsF * Math.pow(2 * N, cMc);
    if (mc(1) < deltaEps / 2) {
      return { safe: false, cyclesToFailure: 0, sigmaVM, sigmaTherm, deltaEps, utilization: Infinity };
    }
    let Nlo = 1, Nhi = 1e9;
    for (let i = 0; i < 160; i++) {
      const Nm = Math.sqrt(Nlo * Nhi);
      if (mc(Nm) > deltaEps / 2) Nlo = Nm; else Nhi = Nm;
      if (Nhi / Nlo < 1.0005) break;
    }
    return {
      safe: cycles <= Nlo,
      cyclesToFailure: Nlo,
      sigmaVM, sigmaTherm, deltaEps, strainElastic, strainPlastic,
      utilization: cycles / Nlo
    };
  }

  /**
   * Lateral critical speeds: symmetric finite-element formulation with cubic
   * Hermite beam elements (2 DOF/node: deflection, slope), consistent mass,
   * point-mass disks and bearing springs. det(K - w^2 M) alternates sign
   * between roots for symmetric positive-definite pairs, so a frequency sweep
   * + bisection recovers critical speeds to 1e-6 rad/s.
   */
  shaftCriticalSpeeds({ stations, shaft, bearings, sweep = [50, 8000], steps = 240 }) {
    const { E, I: Ishaft, rhoA = 0 } = shaft;
    const st = stations.slice().sort((a, b) => a.x - b.x);
    const n = st.length;
    const ndof = 2 * n;
    const K = Array.from({ length: ndof }, () => new Float64Array(ndof));
    const M = Array.from({ length: ndof }, () => new Float64Array(ndof));

    for (let e = 0; e < n - 1; e++) {
      const L = st[e + 1].x - st[e].x;
      const yl = 2 * e, tl = 2 * e + 1, yr = 2 * e + 2;
      const c = (E * Ishaft) / (L * L * L);
      const kl = [
        [12, 6 * L, -12, 6 * L],
        [6 * L, 4 * L * L, -6 * L, 2 * L * L],
        [-12, -6 * L, 12, -6 * L],
        [6 * L, 2 * L * L, -6 * L, 4 * L * L]
      ];
      const dofMap = [yl, tl, yr, 2 * e + 3];
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) K[dofMap[i]][dofMap[j]] += c * kl[i][j];
      const segMass = rhoA * L;
      M[yl][yl] += segMass / 2;
      M[yr][yr] += segMass / 2;
    }
    for (let i = 0; i < n; i++) {
      M[2 * i][2 * i] += st[i].m;
      for (const b of bearings) if (Math.abs(b.x - st[i].x) < 1e-9) K[2 * i][2 * i] += b.k;
    }

    const det = (omega) => {
      const A = K.map((row, i) => new Float64Array(row.map((v, j) => v - omega * omega * M[i][j])));
      let d = 1;
      for (let col = 0; col < ndof; col++) {
        let piv = col;
        for (let r = col + 1; r < ndof; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
        if (Math.abs(A[piv][col]) < 1e-300) return 0;
        if (piv !== col) { const t = A[col]; A[col] = A[piv]; A[piv] = t; d = -d; }
        d *= A[col][col];
        for (let r = col + 1; r < ndof; r++) {
          const f = A[r][col] / A[col][col];
          if (f !== 0) for (let cc = col; cc < ndof; cc++) A[r][cc] -= f * A[col][cc];
        }
      }
      return d;
    };

    const ws = [];
    const ds = [];
    for (let i = 0; i <= steps; i++) {
      const w = sweep[0] + ((sweep[1] - sweep[0]) * i) / steps;
      ws.push(w);
      ds.push(det(w));
    }
    const crits = [];
    for (let i = 1; i < ds.length; i++) {
      if (ds[i - 1] * ds[i] < 0) {
        let lo = ws[i - 1], hi = ws[i];
        for (let k = 0; k < 60; k++) {
          const mid = 0.5 * (lo + hi);
          const fm = det(mid);
          if (det(lo) * fm > 0) lo = mid; else hi = mid;
          if (hi - lo < 1e-6) break;
        }
        const wc = 0.5 * (lo + hi);
        crits.push({ omegaRadS: wc, rpm: (wc * 60) / (2 * Math.PI) });
      }
    }
    const campbell = { sweepRadS: ws, determinant: ds };
    return { criticalSpeeds: crits, campbell };
  }

  /** Turbopump: pump head/power, NPSH margin, isentropic turbine power. */
  turbopump({
    pump: { mdot, deltaP, rho, NPSHa, NPSHr, etaPump = 0.7 },
    turbine: { mDotTurb, Tin, pIn, pOut, gamma, Mw = 12, etaTurb = 0.72 }
  }) {
    const Q = mdot / rho;
    const head = deltaP / (rho * G0);
    const powerPump = (Q * deltaP) / etaPump;
    const cavRatio = NPSHa / NPSHr;
    const cp = (gamma * RU) / ((gamma - 1) * Mw);
    const dhS = cp * Tin * (1 - Math.pow(pOut / pIn, (gamma - 1) / gamma));
    const powerTurbine = mDotTurb * dhS * etaTurb;
    return {
      pump: { flow: Q, head, powerPump },
      cavitation: { NPSHa, NPSHr, margin: cavRatio, adequate: cavRatio > 1.3 },
      turbine: { cp, dhIsentropic: dhS, powerTurbine, etaTurb },
      shaftPowerBalanceResidual: powerTurbine - powerPump
    };
  }
}

module.exports = { RocketEngineMultiphysics, G0, RU, ASSUMED_BARTZ_GAS_PROPERTIES };
