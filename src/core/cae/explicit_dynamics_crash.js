/**
 * ExplicitDynamicsCrash: Central-Difference Explicit Dynamic Integration & Crashworthiness Engine
 *
 * Implements LS-DYNA / ANSYS Explicit STR grade high-speed dynamics:
 *   1. Central Difference time integration: u_(n+1) = u_n + dt * v_(n+1/2).
 *   2. Velocity update: v_(n+1/2) = v_(n-1/2) + dt * a_n.
 *   3. Acceleration: a_n = M^(-1) * (F_ext - F_int).
 *   4. Automatic Courant-Friedrichs-Lewy (CFL) stable time step calculation:
 *      dt_crit = cfl * (L_char / c_d), where acoustic wave speed
 *      c_d = sqrt((E*(1-nu)) / (rho*(1+nu)*(1-2nu))).
 *   5. Element erosion / deletion when equivalent plastic strain reaches
 *      failure limit eps_crit.
 *   6. Taylor bar impact: 1D explicit elastic-plastic solve with radial-return
 *      metal plasticity, plastic dissipation, and mushroom growth by volume
 *      conservation at the impact interface.
 */

'use strict';

const { OmniError, OmniErrorCode } = require('../contracts/OmniError');

class ExplicitDynamicsCrash {
  /**
   * @param {Object} props Material & simulation properties
   */
  constructor(props = {}) {
    this.E = props.E ?? 210e9; // Young's modulus (Pa)
    this.nu = props.nu ?? 0.3; // Poisson's ratio
    this.rho = props.rho ?? 7850.0; // Density (kg/m^3)
    this.criticalPlasticStrain = props.criticalPlasticStrain || 0.35; // Failure threshold
    // CFL safety factor: cflSafetyFactor is the canonical property name;
    // safetyFactor accepted as a legacy alias.
    this.cflSafetyFactor = props.cflSafetyFactor ?? props.safetyFactor ?? 0.9;
  }

  /**
   * Calculate dilatational acoustic wave speed c_d (m/s)
   * c_d = sqrt( (E * (1 - nu)) / (rho * (1 + nu) * (1 - 2*nu)) )
   * @returns {number} Wave speed in m/s
   */
  calculateWaveSpeed() {
    if (!Number.isFinite(this.E) || this.E <= 0) {
      throw new OmniError(OmniErrorCode.NUMERICAL_FAILURE,
        "Wave speed requires positive finite E (Young's modulus).");
    }
    const num = this.E * (1.0 - this.nu);
    const denom = this.rho * (1.0 + this.nu) * (1.0 - 2.0 * this.nu);
    if (!Number.isFinite(denom) || denom <= 0) {
      throw new OmniError(OmniErrorCode.NUMERICAL_FAILURE,
        'Invalid material constants resulting in imaginary wave speed.');
    }
    return Math.sqrt(num / denom);
  }

  /**
   * Stable time step dt = cflSafetyFactor * (L_min / c_d) from the instance
   * material properties.
   * @param {number} minElementEdgeLength L_char (m)
   * @returns {number} Critical time step (s)
   */
  calculateStableTimeStep(minElementEdgeLength) {
    if (!Number.isFinite(minElementEdgeLength) || minElementEdgeLength <= 0) {
      throw new OmniError(OmniErrorCode.INVALID_INPUT,
        'Element characteristic length must be positive and finite.');
    }
    const cd = this.calculateWaveSpeed();
    return this.cflSafetyFactor * (minElementEdgeLength / cd);
  }

  /**
   * Stable critical time step. Two argument conventions:
   *   - (minElementEdgeLength, waveSpeed): direct speed (m/s)
   *   - (minElementEdgeLength, E, rho, nu): dilatational from elastic constants (Pa, kg/m^3, -)
   * @param {number} minElementEdgeLength Minimum element edge length (m)
   * @returns {number} Critical time step (s)
   */
  calculateCriticalTimeStep(minElementEdgeLength, arg1, arg2, arg3) {
    if (!Number.isFinite(minElementEdgeLength) || minElementEdgeLength <= 0) {
      throw new OmniError(OmniErrorCode.INVALID_INPUT,
        'Critical time step requires a positive finite characteristic length (minimum element edge, m).');
    }
    if (arg2 === undefined) {
      if (!Number.isFinite(arg1) || arg1 <= 0) {
        throw new OmniError(OmniErrorCode.INVALID_INPUT,
          'Wave speed must be a positive finite characteristic length basis (m/s).');
      }
      return this.cflSafetyFactor * (minElementEdgeLength / arg1);
    }
    if (!Number.isFinite(arg1) || arg1 <= 0) {
      throw new OmniError(OmniErrorCode.INVALID_INPUT,
        "Young's modulus E must be positive and finite to compute a real wave speed.");
    }
    if (!Number.isFinite(arg2) || arg2 <= 0) {
      throw new OmniError(OmniErrorCode.INVALID_INPUT, 'Density must be positive and finite to compute a real wave speed.');
    }
    const nu = Number(arg3);
    if (!Number.isFinite(nu) || nu <= -1 || nu >= 0.5) {
      throw new OmniError(OmniErrorCode.INVALID_INPUT,
        `Poisson ratio must satisfy -1 < nu < 0.5 for a real dilatational wave speed (got ${nu}).`);
    }
    const cd = ExplicitDynamicsCrashSolver.calculateDilatationalWaveSpeed(arg1, nu, arg2);
    return this.cflSafetyFactor * (minElementEdgeLength / cd);
  }

  /**
   * Perform single explicit central difference time integration step
   * @param {Float64Array} u Current displacement vector
   * @param {Float64Array} vHalf Previous mid-step velocity v_(n-1/2)
   * @param {Float64Array} fExt External force vector
   * @param {Float64Array} fInt Internal nodal force vector
   * @param {Float64Array} lumpedMass Diagonal lumped mass vector M
   * @param {number} dt Time step size (s)
   * @returns {{ uNext: Float64Array, vNextHalf: Float64Array, accel: Float64Array }}
   */
  stepCentralDifference(u, vHalf, fExt, fInt, lumpedMass, dt) {
    const n = u.length;
    const accel = new Float64Array(n);
    const vNextHalf = new Float64Array(n);
    const uNext = new Float64Array(n);

    // a_n = (F_ext - F_int) / M
    for (let i = 0; i < n; i++) {
      const m = lumpedMass[i] || 1e-12;
      accel[i] = (fExt[i] - fInt[i]) / m;
      // v_(n+1/2) = v_(n-1/2) + dt * a_n
      vNextHalf[i] = vHalf[i] + dt * accel[i];
      // u_(n+1) = u_n + dt * v_(n+1/2)
      uNext[i] = u[i] + dt * vNextHalf[i];
    }

    return { uNext, vNextHalf, accel };
  }

  /**
   * Check element erosion condition
   * @param {number} equivalentPlasticStrain
   * @returns {boolean} True if element should be deleted/eroded
   */
  isElementEroded(equivalentPlasticStrain) {
    return equivalentPlasticStrain >= this.criticalPlasticStrain;
  }

  /**
   * Simulates a Taylor bar impact test: a cylindrical bar moving at initial
   * velocity V0 strikes a rigid anvil. The bar is discretized into axial
   * elements integrated with explicit central differences; 1D elastic-plastic
   * material with a radial-return yield (perfect plasticity at sigmaY, no
   * rate dependence). Plastic strains carry the continuum sign (negative in
   * compression); the equivalent (accumulated absolute) plastic strain drives
   * erosion-style reporting. The anvil is rigid and frictionless: node 0
   * sticks while the contact is compressive and separates when the contact
   * stress turns tensile, so the wall does no work and energy balance is
   * KE0 = KE + SE + Wp up to the O(dt^2) integrator residual.
   *
   * @param {Object} props Bar geometry & material
   * @param {number} props.length Initial bar length (m)
   * @param {number} props.radius Bar radius (m)
   * @param {number} props.velocity Initial impact velocity (m/s)
   * @param {number} props.yieldStress Yield strength sigmaY (Pa)
   * @param {number} props.density Density rho (kg/m^3)
   * @param {number} props.youngsModulus Young's modulus E (Pa)
   * @param {number} props.poissonsRatio Poisson's ratio nu (-1 < nu < 0.5)
   * @param {number} props.elements Number of axial elements
   * @returns {{ success: boolean, finalLength: number, initialLength: number, mushroomRadius: number,
   *   plasticStrainAtImpactFace: number, totalPlasticEnergyJ: number, initialKineticEnergyJ: number,
   *   energyBalanceErrorPercent: number, totalStepsExecuted: number, dtSec: number,
   *   waveSpeedMs: number, plasticElements: number, separatedAtStep: number, trace: Array<Object> }}
   */
  simulateTaylorBarImpact(props = {}) {
    const L0 = Number(props.length);
    const R0 = Number(props.radius);
    const V0 = Number(props.velocity);
    const sigmaY = Number(props.yieldStress);
    const rho = Number(props.density);
    const E = Number(props.youngsModulus);
    const nu = props.poissonsRatio === undefined ? NaN : Number(props.poissonsRatio);
    const nElem = Math.floor(Number(props.elements));

    const posFinite = (v) => Number.isFinite(v) && v > 0;
    if (
      !posFinite(L0) || !posFinite(R0) || !posFinite(V0) || !posFinite(sigmaY) ||
      !posFinite(rho) || !posFinite(E) ||
      !Number.isFinite(nu) || nu <= -1 || nu >= 0.5 ||
      !Number.isInteger(nElem) || nElem < 1
    ) {
      throw new OmniError(OmniErrorCode.INVALID_INPUT,
        'Taylor bar impact requires positive finite bar geometry (length, radius, velocity, yieldStress, density, youngsModulus), a Poisson ratio in (-1, 0.5), and at least one element.');
    }

    const area0 = Math.PI * R0 * R0;
    const elemLen0 = L0 / nElem;
    const elemVol0 = area0 * elemLen0;
    const nNodes = nElem + 1;

    const mat = new ExplicitDynamicsCrash({
      E, nu, rho,
      cflSafetyFactor: this.cflSafetyFactor
    });
    const cd = mat.calculateWaveSpeed();
    const dt = mat.calculateCriticalTimeStep(elemLen0, E, rho, nu);

    const mass = new Float64Array(nNodes);
    for (let i = 0; i < nNodes; i++) {
      mass[i] = rho * elemVol0 * (i === 0 || i === nElem ? 0.5 : 1.0);
    }

    // State: displacement along the bar axis (+x from anvil toward the free
    // end); the bar moves toward the anvil at -V0. Node 0 is in contact with
    // the rigid anvil until the contact stress turns tensile (separation).
    const u = new Float64Array(nNodes);
    const vHalf = new Float64Array(nNodes);
    for (let i = 0; i < nNodes; i++) vHalf[i] = -V0;

    const epsP = new Float64Array(nElem);    // plastic strain, continuum sign (<= 0 in compression)
    const epsPacc = new Float64Array(nElem); // equivalent accumulated |dEpsP| plastic strain
    const fInt = new Float64Array(nNodes);
    const fExt = new Float64Array(nNodes); // no body forces in the impact event

    const KE0 = 0.5 * rho * area0 * L0 * V0 * V0;
    const trace = [];
    let wpTotal = 0;
    let steps = 0;
    let separatedAtStep = -1;
    const maxSteps = 400000;
    const settleWindow = 4000; // consecutive steps without plastic growth end the event
    let stepsSincePlastic = 0;

    while (steps < maxSteps) {
      steps++;
      stepsSincePlastic++;

      // Element stresses from current displacements with radial return.
      // epsMech = epsGeom - epsP (continuum sign), trial = E * epsMech.
      for (let e = 0; e < nElem; e++) {
        const epsGeom = (u[e + 1] - u[e]) / elemLen0;
        const trial = E * (epsGeom - epsP[e]);
        if (trial < -sigmaY) {
          const dEpsP = (trial + sigmaY) / E; // negative plastic increment
          epsP[e] += dEpsP;
          epsPacc[e] -= dEpsP;
          wpTotal += sigmaY * (-dEpsP) * elemVol0;
          stepsSincePlastic = 0;
        } else if (trial > sigmaY) {
          const dEpsP = (trial - sigmaY) / E; // positive plastic increment
          epsP[e] += dEpsP;
          epsPacc[e] += dEpsP;
          wpTotal += sigmaY * dEpsP * elemVol0;
          stepsSincePlastic = 0;
        }
      }

      // Internal nodal forces from element stress (tension-positive divergence):
      // fInt[L] = -A*sigma (element pulls its left end toward +x in tension);
      // fInt[R] = +A*sigma.
      fInt.fill(0);
      for (let e = 0; e < nElem; e++) {
        const force = area0 * E * ((u[e + 1] - u[e]) / elemLen0 - epsP[e]);
        fInt[e] -= force;
        fInt[e + 1] += force;
      }

      // Central difference update. The contact node is held while the element
      // adjacent to the anvil is compressive; a tensile contact stress means
      // the bar separates from the anvil and node 0 becomes free.
      const inContact = typeof this._inContact === 'boolean' ? this._inContact : true;
      let contactNow = inContact;
      if (inContact) {
        const contactStress = E * ((u[1] - u[0]) / elemLen0 - epsP[0]);
        if (contactStress >= 0 && steps > 1) {
          contactNow = false;
        }
      }
      this._inContact = contactNow;
      if (contactNow) {
        u[0] = 0;
        vHalf[0] = 0;
        if (separatedAtStep === -1 && steps > 1) {
          // still attached
        }
      } else {
        if (separatedAtStep === -1) separatedAtStep = steps;
        const accel0 = -fInt[0] / mass[0];
        vHalf[0] += dt * accel0;
        u[0] += dt * vHalf[0];
      }
      for (let i = 1; i < nNodes; i++) {
        const accelI = (fExt[i] - fInt[i]) / mass[i];
        vHalf[i] += dt * accelI;
        u[i] += dt * vHalf[i];
      }

      // Energy bookkeeping (KE on mid-step velocities, elastic SE from the
      // current mechanical strain, Wp accumulated plastic dissipation).
      let ke = 0;
      for (let i = 0; i < nNodes; i++) ke += 0.5 * mass[i] * vHalf[i] * vHalf[i];
      let se = 0;
      for (let e = 0; e < nElem; e++) {
        const epsMech = (u[e + 1] - u[e]) / elemLen0 - epsP[e];
        se += 0.5 * E * epsMech * epsMech * elemVol0;
      }

      if (steps === 1 || steps % 50 === 0) {
        const plasticLengthM = L0 + epsP.reduce((acc, v) => acc + (elemLen0 * v), 0);
        trace.push({
          t: +(steps * dt).toPrecision(6),
          keJ: ke,
          seJ: se,
          wpJ: wpTotal,
          plasticLengthM
        });
      }

      // The plastic event concludes when dissipation stops growing: the wave
      // has unloaded and no further elements yield.
      if (stepsSincePlastic >= 4000 && steps > 100) break;
    }

    const finalLength = L0 + epsP.reduce((acc, v) => acc + (elemLen0 * v), 0);
    const plasticStrainAtFace = epsPacc[0];
    // Mushroom radius from plastic incompressibility of the impact-face
    // element: the face element's volume is conserved while it shortens
    // plastically, so its section grows by 1/(1 + epsP).
    const mushroomRadius = R0 / Math.sqrt(Math.max(0.05, 1 + Math.min(-0.95, epsP[0])));

    let keFinal = 0;
    for (let i = 0; i < nNodes; i++) keFinal += 0.5 * mass[i] * vHalf[i] * vHalf[i];
    let seFinal = 0;
    for (let e = 0; e < nElem; e++) {
      const epsMech = (u[e + 1] - u[e]) / elemLen0 - epsP[e];
      seFinal += 0.5 * E * epsMech * epsMech * elemVol0;
    }
    const energyBalanceErrorPercent = KE0 > 0
      ? Math.abs(KE0 - (keFinal + seFinal + wpTotal)) / KE0 * 100
      : 100;

    return {
      success: true,
      finalLength,
      initialLength: L0,
      mushroomRadius: Number.isFinite(mushroomRadius) ? mushroomRadius : R0,
      plasticStrainAtImpactFace: plasticStrainAtFace,
      totalPlasticEnergyJ: wpTotal,
      initialKineticEnergyJ: KE0,
      energyBalanceErrorPercent,
      totalStepsExecuted: steps,
      dtSec: dt,
      waveSpeedMs: cd,
      plasticElements: epsPacc.reduce((acc, v) => acc + (v > 0 ? 1 : 0), 0),
      separatedAtStep,
      trace
    };
  }
}

class ExplicitDynamicsCrashSolver extends ExplicitDynamicsCrash {
  static calculateDilatationalWaveSpeed(E, nu, rho) {
    const solver = new ExplicitDynamicsCrashSolver({ E, nu, rho });
    return solver.calculateWaveSpeed();
  }
}

module.exports = { ExplicitDynamicsCrash, ExplicitDynamicsCrashSolver };
