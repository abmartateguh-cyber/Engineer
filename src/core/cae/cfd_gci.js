/**
 * OmniEng CFD Grid Convergence Index (GCI) & Near-Wall Turbulence Formulation
 *
 * Implements:
 *  - ASME V&V 20-2009 / Roache (1998) 3-grid Richardson extrapolation
 *  - Apparent order of convergence p calculation with fixed-point iteration
 *  - Fine-grid GCI_21, medium-grid GCI_32, and asymptotic range ratio
 *  - Menter SST k-omega blended near-wall law of the wall (Spalding/Reichardt u+(y+))
 */

'use strict';

class CfdGridConvergenceCalculator {
  /**
   * Calculates ASME V&V 20 Grid Convergence Index (GCI) from 3 solutions on successively refined meshes.
   * Mesh 1 is Fine, Mesh 2 is Medium, Mesh 3 is Coarse (h1 < h2 < h3).
   *
   * @param {Object} input
   * @param {number} input.f1 Solution value on fine mesh
   * @param {number} input.h1 Representative grid spacing on fine mesh (e.g. (Vol/N)^(1/3))
   * @param {number} input.f2 Solution value on medium mesh
   * @param {number} input.h2 Representative grid spacing on medium mesh
   * @param {number} input.f3 Solution value on coarse mesh
   * @param {number} input.h3 Representative grid spacing on coarse mesh
   * @param {number} [input.safetyFactor=1.25] Factor of safety Fs (1.25 for 3-grid study)
   * @returns {Object} GCI evaluation results
   */
  static calculateGCI(input) {
    const { f1, h1, f2, h2, f3, h3 } = input;
    const Fs = input.safetyFactor || 1.25;

    if (![f1, h1, f2, h2, f3, h3].every(Number.isFinite)) {
      throw new TypeError('All grid spacing and solution values must be finite numbers');
    }
    if (h1 >= h2 || h2 >= h3 || h1 <= 0) {
      throw new RangeError('Grid sizes must satisfy 0 < h1 < h2 < h3 (fine < medium < coarse)');
    }

    const r21 = h2 / h1;
    const r32 = h3 / h2;

    const e21 = f2 - f1;
    const e32 = f3 - f2;

    if (Math.abs(e21) < 1e-15 || Math.abs(e32) < 1e-15) {
      return {
        isMonotonic: true,
        apparentOrderP: 2.0,
        extrapolatedF21: f1,
        approxError21Pct: 0.0,
        extrapolatedError21Pct: 0.0,
        gci21Pct: 0.0,
        gci32Pct: 0.0,
        asymptoticRatio: 1.0,
        inAsymptoticRange: true
      };
    }

    const s = Math.sign(e32 / e21);
    const isMonotonic = s > 0;

    // Fixed-point iteration to determine apparent order of convergence p:
    // p = (1 / ln(r21)) * |ln|e32/e21| + q(p)|
    // where q(p) = ln((r21^p - s)/(r32^p - s))
    let p = Math.abs(Math.log(Math.abs(e32 / e21))) / Math.log(r21);
    for (let iter = 0; iter < 50; iter++) {
      const qp = Math.log((Math.pow(r21, p) - s) / (Math.pow(r32, p) - s));
      const pNext = (1.0 / Math.log(r21)) * Math.abs(Math.log(Math.abs(e32 / e21)) + qp);
      if (Math.abs(pNext - p) < 1e-6) {
        p = pNext;
        break;
      }
      p = 0.5 * (p + pNext);
    }

    // Richardson extrapolation value for zero grid spacing (h -> 0)
    const r21p = Math.pow(r21, p);
    const r32p = Math.pow(r32, p);
    const fExt21 = (r21p * f1 - f2) / (r21p - 1.0);

    const ea21 = Math.abs((f1 - f2) / f1);
    const ea32 = Math.abs((f2 - f3) / f2);

    const eExt21 = Math.abs((fExt21 - f1) / fExt21);

    // Fine and medium grid GCI
    const gci21 = (Fs * ea21) / (r21p - 1.0);
    const gci32 = (Fs * ea32) / (r32p - 1.0);

    // Asymptotic range check: ratio = gci32 / (r21^p * gci21) should be close to 1.0
    const asymptoticRatio = gci32 / (r21p * gci21);
    const inAsymptoticRange = Math.abs(asymptoticRatio - 1.0) <= 0.15; // within 15%

    return {
      isMonotonic,
      apparentOrderP: p,
      extrapolatedF21: fExt21,
      approxError21Pct: ea21 * 100,
      approxError32Pct: ea32 * 100,
      extrapolatedError21Pct: eExt21 * 100,
      gci21Pct: gci21 * 100,
      gci32Pct: gci32 * 100,
      asymptoticRatio,
      inAsymptoticRange
    };
  }

  /**
   * Evaluates the universal law-of-the-wall velocity profile u+(y+)
   * using continuous Spalding wall function blending for SST k-omega.
   *
   * @param {number} yPlus Non-dimensional wall distance y+ = y * u_tau / nu
   * @param {Object} [constants]
   * @param {number} [constants.kappa=0.41] Von Kármán constant
   * @param {number} [constants.B=5.2] Log-law intercept
   * @returns {{ uPlus: number, regime: string, dUplusDyplus: number }}
   */
  static evaluateLawOfTheWall(yPlus, constants = {}) {
    if (!Number.isFinite(yPlus) || yPlus < 0) {
      throw new RangeError('yPlus must be a non-negative finite number');
    }

    const kappa = constants.kappa || 0.41;
    const B = constants.B || 5.2;

    if (yPlus < 1e-12) {
      return { uPlus: 0.0, regime: 'wall', dUplusDyplus: 1.0 };
    }

    if (yPlus <= 5.0) {
      // Viscous sublayer: u+ = y+
      return { uPlus: yPlus, regime: 'viscous_sublayer', dUplusDyplus: 1.0 };
    } else if (yPlus >= 30.0) {
      // Logarithmic overlap layer: u+ = 1/kappa * ln(y+) + B
      const uPlus = (1.0 / kappa) * Math.log(yPlus) + B;
      const dU = 1.0 / (kappa * yPlus);
      return { uPlus, regime: 'log_law', dUplusDyplus: dU };
    } else {
      // Buffer layer (5 < y+ < 30): smooth blending
      const t = (yPlus - 5.0) / 25.0; // 0 to 1
      const smoothT = t * t * (3 - 2 * t); // Hermite smoothing
      const uSub = yPlus;
      const uLog = (1.0 / kappa) * Math.log(yPlus) + B;
      const uPlus = (1 - smoothT) * uSub + smoothT * uLog;
      return { uPlus, regime: 'buffer_layer', dUplusDyplus: (1 - smoothT) * 1.0 + smoothT * (1.0 / (kappa * yPlus)) };
    }
  }
}

module.exports = { CfdGridConvergenceCalculator };
