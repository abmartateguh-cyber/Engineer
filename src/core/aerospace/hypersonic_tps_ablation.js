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

  /** ICAO/NASA 1976 standard atmosphere (geopotential 0-86 km) + matched upper thermosphere up to 500+ km. */
  atmosphere(altitudeKm) {
    if (!Number.isFinite(altitudeKm)) {
      throw new Error('atmosphere: finite altitudeKm required');
    }
    const altKm = Math.max(0, altitudeKm);
    const R_AIR = 287.052874;
    const G = 9.80665;
    const R_E = 6356766.0;

    if (altKm <= 86) {
      const z = altKm * 1000;
      const h = (z * R_E) / (R_E + z); // geopotential altitude [m]
      const layers = [
        { z0: 0, T0: 288.15, L: -0.0065, p0: 101325.0 },
        { z0: 11000, T0: 216.65, L: 0, p0: 22632.1 },
        { z0: 20000, T0: 216.65, L: 0.001, p0: 5474.89 },
        { z0: 32000, T0: 228.65, L: 0.0028, p0: 868.019 },
        { z0: 47000, T0: 270.65, L: 0, p0: 110.906 },
        { z0: 51000, T0: 270.65, L: -0.0028, p0: 66.9389 },
        { z0: 71000, T0: 214.65, L: -0.002, p0: 3.95642 },
        { z0: 84852, T0: 186.87, L: 0, p0: 0.37338 }
      ];
      let li = 0;
      for (let i = 0; i < layers.length; i++) if (h >= layers[i].z0) li = i;
      const base = layers[li];
      const dz = h - base.z0;
      let T;
      let p;
      if (base.L === 0) {
        T = base.T0;
        p = base.p0 * Math.exp((-G * dz) / (R_AIR * T));
      } else {
        T = base.T0 + base.L * dz;
        p = base.p0 * Math.pow(T / base.T0, -G / (R_AIR * base.L));
      }
      return { rho: p / (R_AIR * T), T, p };
    }

    // Smooth upper-atmosphere continuation (86..500+ km) matched at 86 km boundary
    const rho86 = 0.37338 / (R_AIR * 186.87); // ~6.9609e-6 kg/m^3
    const upperLayers = [
      { h0: 86, rho0: rho86, Hkm: 5.56 },
      { h0: 100, rho0: rho86 * Math.exp(-14 / 5.56), Hkm: 8.926 },
      { h0: 150, rho0: rho86 * Math.exp(-14 / 5.56) * Math.exp(-50 / 8.926), Hkm: 32.03 },
      { h0: 300, rho0: rho86 * Math.exp(-14 / 5.56) * Math.exp(-50 / 8.926) * Math.exp(-150 / 32.03), Hkm: 55.4 }
    ];
    const hClamped = Math.min(altKm, 1000);
    let u = upperLayers[0];
    for (let i = 0; i < upperLayers.length; i++) if (hClamped >= upperLayers[i].h0) u = upperLayers[i];
    const rho = u.rho0 * Math.exp(-(hClamped - u.h0) / u.Hkm);
    const T = 1000 - (1000 - 186.87) * Math.exp(-(hClamped - 86) / 80);
    const p = rho * R_AIR * T;
    return { rho, T, p };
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
      surfaceIters = 40
    } = opts;
    const material = opts.material || {};
    const {
      rhoVirgin = 270, cp = 1500, kVirgin = 0.11, kChar = 0.40,
      Ea = 1.4e5, Arr = 4.4e4, hPyro = 4.5e5, hAbl = 2.2e7,
      emissivity = 0.85, cpGas = 2000, charYield = 0.50,
      rhoCharFinal = 180,
      tAblationK = 2350,
      ablationWidthK = 180,
      ablationRefFlux = 0.05
    } = material;

    if (typeof heating !== 'function') throw new Error('heating(t) callback required');
    if (!(tEnd > 0)) throw new Error('tEnd must be positive');

    const dxInitial = thickness / (nx - 1);
    let T = new Float64Array(nx).fill(294.26);
    let rhoV = new Float64Array(nx).fill(rhoVirgin);
    let rhoC = new Float64Array(nx).fill(rhoVirgin * 0.05);
    const xGrid = Array.from({ length: nx }, (_, i) => i * dxInitial);

    const localK = (i) => {
      const charFrac = Math.min(1, Math.max(0, 1 - rhoV[i] / Math.max(rhoVirgin, 1e-9)));
      return kVirgin + charFrac * (kChar - kVirgin);
    };

    let tSim = 0, recession = 0, bondlinePeak = T[nx - 1], TsurfPeak = T[0];
    const frames = [];
    const frameDt = Math.max(dtMax * 0.25, tEnd / 240);
    let nextFrameT = 0;
    const rhoCfl = Math.min(rhoVirgin, rhoCharFinal);

    while (tSim < tEnd) {
      // Landau receding coordinate tracks the physical thinning ablator slab (L_rem = L - s(t))
      const remThick = Math.max(Math.min(0.002, thickness * 0.25), thickness - recession);
      const dx = remThick / (nx - 1);
      const env = heating(tSim);
      const q0 = env.q0, qRad = env.qRad || 0, h0Env = env.h0 || 8e6;
      const dt = Math.min(
        dtMax,
        (0.20 * Math.pow(dx, 2) * (rhoCfl * cp * 0.9)) / Math.max(kVirgin, kChar)
      );

      // --- surface fixed point: (T0, mdot) with blowing phi(B') & thermochemical onset ---
      let mdot = 0, qNet = 0;
      const kSurf = localK(0);
      const hCond = kSurf / dx;
      const surfCap = Math.max(rhoCharFinal * cp * dx, 1e-12);
      for (let it = 0; it < surfaceIters; it++) {
        const massFluxScale = q0 / h0Env;
        const B = massFluxScale > 0 ? mdot / massFluxScale : 0;
        const phi = Math.abs(B) < 1e-9 ? 1 : Math.log(1 + B) / B;
        const qCond = hCond * (T[0] - T[1]);
        const tSurfClamped = Math.max(T[0], 200);
        qNet = q0 * phi + qRad - emissivity * SIGMA_SB * Math.pow(tSurfClamped, 4);
        const mdotKin =
          T[0] > 600
            ? ablationRefFlux * Math.exp(Math.min(20, (T[0] - tAblationK) / Math.max(ablationWidthK, 20)))
            : 0;
        const mdotDemand = Math.max((qNet - qCond) / hAbl, 0);
        const mdotNew = Math.min(mdotDemand, mdotKin);
        const hRad = 4 * emissivity * SIGMA_SB * Math.pow(tSurfClamped, 3);
        const hAblDeriv = mdotNew > 0 && mdotDemand >= mdotKin
          ? (mdotKin * hAbl) / Math.max(ablationWidthK, 20)
          : 0;
        const TsurfNext =
          T[0] + ((relax * dt) * (qNet - qCond - mdotNew * hAbl)) /
          (surfCap + relax * dt * (hRad + hCond + hAblDeriv));
        const nextClamped = Math.max(TsurfNext, 250);
        const dT = Math.abs(nextClamped - T[0]);
        T[0] = nextClamped;
        const delta = mdotNew - mdot;
        mdot += relax * delta;
        if (Math.abs(delta) < 1e-10 && dT < 1e-4 && it > 2) break;
      }

      // --- spatially accumulated pyrolysis gas mass flux m_g(i) [kg/(m^2*s)] ---
      const vSurf = mdot / Math.max(rhoCharFinal, 1e-9);
      const pyroArr = new Float64Array(nx);
      const mGasFlux = new Float64Array(nx);
      for (let i = 0; i < nx; i++) {
        const rate = Arr * rhoV[i] * Math.exp(-Ea / (RU_MOL * Math.max(T[i], 200)));
        pyroArr[i] = Math.min(rate, rhoV[i] / Math.max(dt, 1e-12));
      }
      let accGasFlux = 0;
      for (let i = nx - 1; i >= 0; i--) {
        accGasFlux += (1 - charYield) * pyroArr[i] * dx;
        mGasFlux[i] = accGasFlux;
      }

      // --- interior explicit march with Arrhenius pyrolysis & Landau grid advection ---
      const newT = Float64Array.from(T);
      const newRV = Float64Array.from(rhoV);
      const newRC = Float64Array.from(rhoC);
      newRV[0] = Math.max(rhoV[0] - pyroArr[0] * dt, 0);
      newRC[0] = Math.min(rhoCharFinal, rhoC[0] + charYield * pyroArr[0] * dt);
      for (let i = 1; i < nx; i++) {
        const xi = i / (nx - 1);
        const kL = 0.5 * (localK(i - 1) + localK(i));
        const kR = i + 1 < nx ? 0.5 * (localK(i) + localK(i + 1)) : localK(i);
        const Tnext = i + 1 < nx ? T[i + 1] : T[i];
        const conduction = (kR * (Tnext - T[i]) - kL * (T[i] - T[i - 1])) / (dx * dx);
        const pyro = pyroArr[i];
        newRV[i] = Math.max(rhoV[i] - pyro * dt, 0);
        newRC[i] = Math.min(rhoCharFinal, rhoC[i] + charYield * pyro * dt);
        const rhoEff = newRV[i] + newRC[i];
        const cpEff = (newRV[i] * cp + newRC[i] * cp * 0.9) / Math.max(rhoEff, 1e-9);
        const rhoCpEff = Math.max(rhoEff * cpEff, 1e-12);
        const landauT = (1 - xi) * (vSurf / dx) * (Tnext - T[i]);
        if (i + 1 < nx && vSurf > 0) {
          const landauR = (1 - xi) * (vSurf / dx);
          newRV[i] = Math.max(0, Math.min(rhoVirgin, newRV[i] + dt * landauR * (rhoV[i + 1] - rhoV[i])));
          newRC[i] = Math.max(0, Math.min(rhoCharFinal, newRC[i] + dt * landauR * (rhoC[i + 1] - rhoC[i])));
        }
        const upwind = i + 1 < nx ? (mGasFlux[i] * cpGas / (dx * rhoCpEff)) * (T[i + 1] - T[i]) : 0;
        newT[i] = T[i] + dt * ((conduction - hPyro * pyro) / rhoCpEff + upwind + landauT);
      }
      T = newT; rhoV = newRV; rhoC = newRC;

      recession += (mdot * dt) / Math.max(rhoCharFinal, 1e-9);
      tSim += dt;
      TsurfPeak = Math.max(TsurfPeak, T[0]);
      bondlinePeak = Math.max(bondlinePeak, T[nx - 1]);
      if (tSim >= nextFrameT || tSim >= tEnd) {
        frames.push({ t: tSim, Ts: T[0], Tbond: T[nx - 1], mdot, recession });
        while (nextFrameT <= tSim) nextFrameT += frameDt;
      }
      if (frames.length > 5000) break;
    }

    return {
      Tfinal: Array.from(T),
      xGrid,
      TsurfPeak,
      bondlinePeak,
      bondlineOK: bondlinePeak <= bondlineLimit,
      recession,
      frames: frames.slice(0, 600),
      validationLevel: 'experimental'
    };
  }
}

module.exports = { HypersonicTPSAblation, SIGMA_SB };
