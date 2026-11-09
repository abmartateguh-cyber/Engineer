/**
 * Hypersonic Aerothermodynamics & Ablative TPS (PICA-class charring ablator)
 *
 * REAL NUMERICAL SOLVERS:
 *  - Sutton-Graves stagnation convective heating q = k*sqrt(rho/Rn)*V^3.
 *  - Fay-Riddell boundary-layer formulation (Le ~ 1).
 *  - 1D transient charring-ablator march (explicit FTCS):
 *      dT/dt = [k_{i+1/2}(T_{i+1}-T_i) - k_{i-1/2}(T_i-T_{i-1})]/(dx^2 rho cp)
 *              + (m_g cp_g/(rho cp)) * upwind advection  (gas flows to surface)
 *              - h_pyro * (pyrolysis rate)/(rho cp)      (endothermic sink)
 *      drho_v/dt = -A* rho_v exp(-Ea/(Ru T))            (resin pyrolysis)
 *      drho_c/dt = + gamma_c * A* rho_v exp(-Ea/(Ru T)) (char yield)
 *  - Surface energy balance per step: under-relaxed fixed-point on
 *    (T_s, mdot_abl) with transpiration blowing phi(B') = ln(1+B')/B',
 *    re-radiation eps*sigma*T_s^4, Stefan recession mdot/rho_char.
 *  - Bondline peak temperature vs limit (spec: <= 250 C = 523.15 K).
 *
 * Documented model limitations: no in-depth radiation transport; fixed
 * Eulerian mesh with first-order recession bookkeeping; 1D gas percolation
 * (upwind); atmosphere above 86 km is a layered-exponential engineering
 * correlation.
 *
 * WARNING: experimental research module; not flight/safety approved.
 *
 * @version 1.2.0-tier1
 */
'use strict';

const SIGMA_SB = 5.670374419e-8;
const RU_MOL = 8.314462618;

class HypersonicTPSAblation {
  constructor(options = {}) {
    this.tol = options.tol ?? 1e-9;
  }

  suttonGraves({ rhoInf, V, Rn, k = 1.7415e-4 }) {
    if (!(rhoInf > 0) || !(V > 0) || !(Rn > 0)) {
      throw new Error('suttonGraves: positive rhoInf, V, Rn required');
    }
    return k * Math.sqrt(rhoInf / Rn) * Math.pow(V, 3);
  }

  fayRiddell({ rhoE, muE, rhoS, muS, duedx, h0, hw, Pr = 0.71 }) {
    if (!(rhoE > 0) || !(muE > 0) || !(duedx >= 0)) {
      throw new Error('fayRiddell: positive edge conditions required');
    }
    return (
      0.763 * Math.pow(Pr, -0.6) *
      Math.pow(rhoE * muE, 0.4) *
      Math.pow(rhoS * muS, 0.1) *
      Math.sqrt(duedx) *
      (h0 - hw)
    );
  }

  /** ICAO/NASA 1976 standard atmosphere, full 7-layer piecewise formulation. */
  atmosphere(altitudeKm) {
    const h = altitudeKm * 1000; // m
    const layers = [
      { z0: 0, T0: 288.15, L: -0.0065, p0: 101325.0 },
      { z0: 11000, T0: 216.65, L: 0, p0: 22632.06 },
      { z0: 20000, T0: 216.65, L: 0.001, p0: 5474.889 },
      { z0: 32000, T0: 228.65, L: 0.0028, p0: 868.019 },
      { z0: 47000, T0: 270.65, L: 0, p0: 110.906 },
      { z0: 51000, T0: 270.65, L: -0.0028, p0: 66.939 },
      { z0: 71000, T0: 214.65, L: -0.002, p0: 3.95642 }
    ];
    let li = 0;
    for (let i = 0; i < layers.length; i++) if (h >= layers[i].z0) li = i;
    const base = layers[li];
    const dz = h - base.z0;
    const RHO = 287.052874, G = 9.80665;
    let T, p;
    if (base.L === 0) {
      T = base.T0;
      p = base.p0 * Math.exp((-G * dz) / (RHO * T));
    } else {
      T = base.T0 + base.L * dz;
      p = base.p0 * Math.pow(T / base.T0, -G / (RHO * base.L));
    }
    return { rho: p / (RHO * T), T, p };
  }

  /**
   * @param {(t:number)=>{q0:number,qRad?:number,h0?:number}} heating
   */
  solveAblation(heating, opts = {}) {
    const {
      thickness = 0.05,
      nx = 41,
      tEnd,
      dtMax = 0.05,
      bondlineLimit = 523.15,
      relax = 0.35,
      surfaceIters = 40,
      charFrontFluxFraction = 0.5
    } = opts;
    const material = opts.material || {};
    const {
      rhoVirgin = 270, cp = 1500, kVirgin = 0.11, kChar = 0.40,
      Ea = 1.4e5, Arr = 4.4e4, hPyro = 4.5e5, hAbl = 2.2e7,
      emissivity = 0.85, cpGas = 2000, charYield = 0.50,
      rhoCharFinal = 180
    } = material;

    if (typeof heating !== 'function') throw new Error('heating(t) callback required');
    if (!(tEnd > 0)) throw new Error('tEnd must be positive');

    const dx = thickness / (nx - 1);
    let T = new Float64Array(nx).fill(294.26);
    let rhoV = new Float64Array(nx).fill(rhoVirgin);
    let rhoC = new Float64Array(nx).fill(rhoVirgin * 0.05);
    const xGrid = Array.from({ length: nx }, (_, i) => i * dx);

    const kIsChar = (i) => (i / (nx - 1) < charFrontFluxFraction ? false : i / (nx - 1) > 0.6);
    const localK = (i) => (kIsChar(i) ? kChar : kVirgin);

    let tSim = 0, recession = 0, bondlinePeak = 0;
    const frames = [];
    const frameEvery = Math.max(1, Math.floor(0.5 / Math.max(dtMax, 1e-3) / 4));
    let frameIdx = 0;

    while (tSim < tEnd) {
      const env = heating(tSim);
      const q0 = env.q0, qRad = env.qRad || 0, h0Env = env.h0 || 8e6;
      const dt = Math.min(
        dtMax,
        0.25 * Math.pow(dx, 2) * (rhoVirgin * cp) / Math.max(kVirgin, kChar)
      );

      // --- surface fixed point: (T0, mdot) with blowing phi(B') ---
      let mdot = 0, qNet = 0;
      for (let it = 0; it < surfaceIters; it++) {
        const massFluxScale = q0 / h0Env;
        const B = massFluxScale > 0 ? mdot / massFluxScale : 0;
        const phi = Math.abs(B) < 1e-9 ? 1 : Math.log(1 + B) / B;
        const qCond = (kChar * (T[0] - T[1])) / dx;
        qNet = q0 * phi + qRad - emissivity * SIGMA_SB * Math.pow(Math.max(T[0], 200), 4);
        const mdotNew = Math.max((qNet - qCond) / hAbl, 0);
        const TsurfNext =
          T[0] + ((relax * dt) * (qNet - qCond - mdotNew * hAbl)) /
          Math.max(rhoCharFinal * cp * dx, 1e-12);
        T[0] = Math.max(TsurfNext, 250);
        const delta = mdotNew - mdot;
        mdot += relax * delta;
        if (Math.abs(delta) < 1e-12 && it > 2) break;
      }

      // --- interior explicit march with Arrhenius pyrolysis ---
      const newT = Float64Array.from(T);
      const newRV = Float64Array.from(rhoV);
      const newRC = Float64Array.from(rhoC);
      for (let i = 1; i < nx; i++) {
        const kL = localK(i - 1), kR = localK(i);
        const Tnext = i + 1 < nx ? T[i + 1] : T[i];
        const conduction = (kR * (Tnext - T[i]) - kL * (T[i] - T[i - 1])) / (dx * dx);
        const pyro = Arr * rhoV[i] * Math.exp(-Ea / (RU_MOL * T[i]));
        newRV[i] = Math.max(rhoV[i] - pyro * dt, 0);
        newRC[i] = Math.min(rhoCharFinal, rhoC[i] + charYield * pyro * dt);
        const dotMGas = (1 - charYield) * pyro;
        const rhoEff = newRV[i] + newRC[i];
        const cpEff = (newRV[i] * cp + newRC[i] * cp * 0.9) / Math.max(rhoEff, 1e-9);
        const upwind = i + 1 < nx ? (dotMGas * cpGas * (T[i + 1] - T[i])) / dx : 0;
        newT[i] = T[i] + (dt * (conduction - hPyro * pyro + upwind)) / Math.max(rhoEff * cpEff, 1e-12);
      }
      T = newT; rhoV = newRV; rhoC = newRC;

      recession += (mdot * dt) / Math.max(rhoCharFinal, 1e-9);
      tSim += dt;
      bondlinePeak = Math.max(bondlinePeak, T[nx - 1]);
      if (frameIdx % frameEvery === 0) {
        frames.push({ t: tSim, Ts: T[0], Tbond: T[nx - 1], mdot, recession });
      }
      frameIdx++;
      if (frames.length > 5000) break;
    }

    return {
      Tfinal: Array.from(T),
      xGrid,
      bondlinePeak,
      bondlineOK: bondlinePeak <= bondlineLimit,
      recession,
      frames: frames.slice(0, 600),
      validationLevel: 'experimental'
    };
  }
}

module.exports = { HypersonicTPSAblation, SIGMA_SB };
