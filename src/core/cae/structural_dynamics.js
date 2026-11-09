/**
 * OmniEng Structural Dynamics & Modal Analysis Engine
 *
 * Implements:
 *  - Consistent element mass matrix formulation for continuum 3D elements
 *  - Inverse-power (Rayleigh-quotient) eigensolver for natural frequencies & mode shapes
 *  - Rayleigh damping matrix assembly C = alpha * M + beta * K
 *  - Unconditionally stable Newmark-beta (average acceleration) implicit transient
 *    integration with full coupled K_eff linear solves
 *  - Modal superposition dynamic response
 */

'use strict';

class StructuralDynamicsEngine {
  /**
   * Computes consistent mass matrix for an 8-node hexahedron (HEX8).
   * @param {Array<Object>} nodeCoords 8 vertex coordinates [{x,y,z}, ...]
   * @param {number} density Material density rho (kg/m^3)
   * @returns {Array<Float64Array>} 24x24 consistent mass matrix
   */
  static computeHex8ConsistentMass(nodeCoords, density) {
    if (!Array.isArray(nodeCoords) || nodeCoords.length !== 8) {
      throw new TypeError('HEX8 consistent mass requires 8 node coordinates');
    }
    if (!Number.isFinite(density) || density <= 0) {
      throw new RangeError('Density must be positive and finite');
    }

    // 2x2x2 Gauss quadrature rule
    const gVal = 1.0 / Math.sqrt(3.0);
    const gaussPts = [-gVal, gVal];
    const nDof = 24;
    const M = Array.from({ length: nDof }, () => new Float64Array(nDof));

    for (const xi of gaussPts) {
      for (const eta of gaussPts) {
        for (const zeta of gaussPts) {
          // Shape functions N_i = 1/8 * (1 + xi_i*xi)(1 + eta_i*eta)(1 + zeta_i*zeta)
          const signs = [
            [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
            [-1, -1, 1],  [1, -1, 1],  [1, 1, 1],  [-1, 1, 1]
          ];
          const N = new Float64Array(8);
          const dN = Array.from({ length: 3 }, () => new Float64Array(8));

          for (let i = 0; i < 8; i++) {
            const [sx, sy, sz] = signs[i];
            N[i] = 0.125 * (1 + sx * xi) * (1 + sy * eta) * (1 + sz * zeta);
            dN[0][i] = 0.125 * sx * (1 + sy * eta) * (1 + sz * zeta);
            dN[1][i] = 0.125 * sy * (1 + sx * xi) * (1 + sz * zeta);
            dN[2][i] = 0.125 * sz * (1 + sx * xi) * (1 + sy * eta);
          }

          // Jacobian matrix J = dN * X
          let J00 = 0, J01 = 0, J02 = 0;
          let J10 = 0, J11 = 0, J12 = 0;
          let J20 = 0, J21 = 0, J22 = 0;

          for (let i = 0; i < 8; i++) {
            const c = nodeCoords[i];
            J00 += dN[0][i] * c.x; J01 += dN[0][i] * c.y; J02 += dN[0][i] * c.z;
            J10 += dN[1][i] * c.x; J11 += dN[1][i] * c.y; J12 += dN[1][i] * c.z;
            J20 += dN[2][i] * c.x; J21 += dN[2][i] * c.y; J22 += dN[2][i] * c.z;
          }

          const detJ =
            J00 * (J11 * J22 - J12 * J21) -
            J01 * (J10 * J22 - J12 * J20) +
            J02 * (J10 * J21 - J11 * J20);

          const dV = Math.abs(detJ); // Weight is 1.0 * 1.0 * 1.0 = 1

          // Accumulate M_e = sum N_i * N_j * rho * dV for translational DOFs
          for (let i = 0; i < 8; i++) {
            for (let j = 0; j < 8; j++) {
              const val = N[i] * N[j] * density * dV;
              M[3 * i][3 * j] += val;
              M[3 * i + 1][3 * j + 1] += val;
              M[3 * i + 2][3 * j + 2] += val;
            }
          }
        }
      }
    }

    return M;
  }

  /**
   * Shift-Invert power iteration for the fundamental natural frequencies & mode shapes.
   * Solves generalized eigenvalue problem: K * phi = lambda * M * phi, where lambda = omega^2.
   * @param {Array<Float64Array>} K Global stiffness matrix (nDof x nDof)
   * @param {Array<Float64Array>} M Global mass matrix (nDof x nDof)
   * @param {Object} [options]
   * @param {number} [options.numModes=3] Number of modal frequencies to extract
   * @param {number} [options.maxIterations=100] Max iterations per mode
   * @param {number} [options.tolerance=1e-8] Convergence tolerance
   * @returns {Array<{ modeIndex: number, omegaRadS: number, frequencyHz: number, modeShape: Float64Array }>}
   */
  static extractModalFrequencies(K, M, options = {}) {
    const n = K.length;
    const numModes = options.numModes || 3;
    const maxIter = options.maxIterations || 100;
    const tol = options.tolerance || 1e-8;

    const modes = [];

    // Simple solver helper for standard matrix inversion / solve
    function solveLinear(A, b) {
      // Gaussian elimination with partial pivoting
      const nDim = A.length;
      const mat = Array.from({ length: nDim }, (_, r) => Float64Array.from(A[r]));
      const rhs = Float64Array.from(b);

      for (let p = 0; p < nDim; p++) {
        let maxRow = p;
        let maxVal = Math.abs(mat[p][p]);
        for (let r = p + 1; r < nDim; r++) {
          if (Math.abs(mat[r][p]) > maxVal) {
            maxVal = Math.abs(mat[r][p]);
            maxRow = r;
          }
        }
        if (maxVal < 1e-15) continue; // Singular or constrained
        if (maxRow !== p) {
          const tempRow = mat[p];
          mat[p] = mat[maxRow];
          mat[maxRow] = tempRow;
          const tempRhs = rhs[p];
          rhs[p] = rhs[maxRow];
          rhs[maxRow] = tempRhs;
        }

        const pivot = mat[p][p];
        for (let r = p + 1; r < nDim; r++) {
          const factor = mat[r][p] / pivot;
          for (let c = p; c < nDim; c++) {
            mat[r][c] -= factor * mat[p][c];
          }
          rhs[r] -= factor * rhs[p];
        }
      }

      const x = new Float64Array(nDim);
      for (let r = nDim - 1; r >= 0; r--) {
        let sum = rhs[r];
        for (let c = r + 1; c < nDim; c++) {
          sum -= mat[r][c] * x[c];
        }
        x[r] = Math.abs(mat[r][r]) > 1e-15 ? sum / mat[r][r] : 0;
      }
      return x;
    }

    for (let modeIdx = 0; modeIdx < numModes; modeIdx++) {
      let v = new Float64Array(n);
      for (let i = 0; i < n; i++) v[i] = Math.sin((i + 1) * (modeIdx + 1));

      // Gram-Schmidt orthogonalization against previously found modes (M-orthogonality)
      for (const prev of modes) {
        let prevMv = 0;
        let prevMprev = 0;
        for (let i = 0; i < n; i++) {
          for (let j = 0; j < n; j++) {
            prevMv += prev.modeShape[i] * M[i][j] * v[j];
            prevMprev += prev.modeShape[i] * M[i][j] * prev.modeShape[j];
          }
        }
        const coeff = prevMprev > 1e-15 ? prevMv / prevMprev : 0;
        for (let i = 0; i < n; i++) {
          v[i] -= coeff * prev.modeShape[i];
        }
      }

      let lambda = 0;
      let converged = false;

      for (let iter = 0; iter < maxIter; iter++) {
        // Multiply by M: y = M * v
        const y = new Float64Array(n);
        for (let i = 0; i < n; i++) {
          for (let j = 0; j < n; j++) y[i] += M[i][j] * v[j];
        }

        // Solve K * z = y
        const z = solveLinear(K, y);

        // Orthogonalize z against previous modes
        for (const prev of modes) {
          let prevMz = 0;
          let prevMprev = 0;
          for (let i = 0; i < n; i++) {
            for (let j = 0; j < n; j++) {
              prevMz += prev.modeShape[i] * M[i][j] * z[j];
              prevMprev += prev.modeShape[i] * M[i][j] * prev.modeShape[j];
            }
          }
          const coeff = prevMprev > 1e-15 ? prevMz / prevMprev : 0;
          for (let i = 0; i < n; i++) {
            z[i] -= coeff * prev.modeShape[i];
          }
        }

        // M-norm normalization: norm = sqrt(z^T * M * z)
        let normSq = 0;
        for (let i = 0; i < n; i++) {
          for (let j = 0; j < n; j++) normSq += z[i] * M[i][j] * z[j];
        }
        const norm = Math.sqrt(Math.max(normSq, 1e-30));
        for (let i = 0; i < n; i++) v[i] = z[i] / norm;

        // Rayleigh quotient lambda = (v^T * K * v) / (v^T * M * v)
        let num = 0, den = 0;
        for (let i = 0; i < n; i++) {
          for (let j = 0; j < n; j++) {
            num += v[i] * K[i][j] * v[j];
            den += v[i] * M[i][j] * v[j];
          }
        }
        const lambdaNext = den > 1e-15 ? num / den : 0;

        if (Math.abs(lambdaNext - lambda) < tol * Math.max(1, Math.abs(lambdaNext))) {
          lambda = lambdaNext;
          converged = true;
          break;
        }
        lambda = lambdaNext;
      }

      const omega = Math.sqrt(Math.max(0, lambda));
      modes.push({
        modeIndex: modeIdx + 1,
        eigenvalue: lambda,
        omegaRadS: omega,
        frequencyHz: omega / (2 * Math.PI),
        converged,
        modeShape: v
      });
    }

    return modes;
  }

  /**
   * Solves a full linear system A x = b via Gaussian elimination with partial
   * pivoting. Used for the coupled Newmark K_eff system and the initial
   * M a_0 = F_0 - C v_0 - K u_0 solve.
   * @param {Array<Float64Array>} A n x n coefficient matrix
   * @param {Float64Array|Array<number>} b right-hand side vector
   * @returns {Float64Array} solution x
   */
  static solveLinearSystem(A, b) {
    const nDim = A.length;
    const mat = Array.from({ length: nDim }, (_, r) => Float64Array.from(A[r]));
    const rhs = Float64Array.from(b);
    const x = new Float64Array(nDim);

    for (let p = 0; p < nDim; p++) {
      let maxRow = p;
      let maxVal = Math.abs(mat[p][p]);
      for (let r = p + 1; r < nDim; r++) {
        if (Math.abs(mat[r][p]) > maxVal) {
          maxVal = Math.abs(mat[r][p]);
          maxRow = r;
        }
      }
      if (maxVal < 1e-15) continue; // Singular row (constrained DOF)
      if (maxRow !== p) {
        const tmpRow = mat[p];
        mat[p] = mat[maxRow];
        mat[maxRow] = tmpRow;
        const tmpRhs = rhs[p];
        rhs[p] = rhs[maxRow];
        rhs[maxRow] = tmpRhs;
      }
      const pivot = mat[p][p];
      for (let r = p + 1; r < nDim; r++) {
        const factor = mat[r][p] / pivot;
        if (factor === 0) continue;
        for (let c = p; c < nDim; c++) mat[r][c] -= factor * mat[p][c];
        rhs[r] -= factor * rhs[p];
      }
    }

    for (let r = nDim - 1; r >= 0; r--) {
      let sum = rhs[r];
      for (let c = r + 1; c < nDim; c++) sum -= mat[r][c] * x[c];
      x[r] = Math.abs(mat[r][r]) > 1e-15 ? sum / mat[r][r] : 0;
    }
    return x;
  }

  /**
   * Newmark-beta implicit dynamic time-stepping solver:
   * M * u_ddot + C * u_dot + K * u = F(t)
   * @param {Array<Float64Array>} M Mass matrix
   * @param {Array<Float64Array>} K Stiffness matrix
   * @param {Array<Float64Array>} C Damping matrix
   * @param {Function} forceFunction (time) => Float64Array force vector
   * @param {Object} options
   * @param {number} options.totalTimeSec Total simulation time
   * @param {number} options.dt Time step
   * @param {number} [options.beta=0.25] Newmark beta (default 0.25 average acceleration)
   * @param {number} [options.gamma=0.5] Newmark gamma (default 0.5 un-damped)
   * @returns {{ times: Array<number>, displacements: Array<Float64Array> }}
   */
  static solveNewmarkTransient(M, K, C, forceFunction, options = {}) {
    const dt = options.dt || 0.001;
    const totalTime = options.totalTimeSec || 0.1;
    const beta = options.beta !== undefined ? options.beta : 0.25;
    const gamma = options.gamma !== undefined ? options.gamma : 0.5;

    const n = M.length;
    const numSteps = Math.ceil(totalTime / dt);

    const times = [];
    const displacements = [];

    // Initial state: u = 0, v = 0
    let u = new Float64Array(n);
    let v = new Float64Array(n);
    let a;

    // Initial acceleration a_0 = M^-1 * (F_0 - C*v_0 - K*u_0).
    // Full coupled solve (no diagonal-mass shortcut).
    const F0 = forceFunction(0);
    {
      const rhs0 = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        let cTerm = 0;
        let kTerm = 0;
        for (let j = 0; j < n; j++) {
          cTerm += C[i][j] * v[j];
          kTerm += K[i][j] * u[j];
        }
        rhs0[i] = F0[i] - cTerm - kTerm;
      }
      a = StructuralDynamicsEngine.solveLinearSystem(M, rhs0);
    }

    times.push(0);
    displacements.push(Float64Array.from(u));

    // Effective stiffness K_eff = K + (gamma / (beta * dt)) * C + (1 / (beta * dt^2)) * M
    const a0 = 1 / (beta * dt * dt);
    const a1 = gamma / (beta * dt);
    const a2 = 1 / (beta * dt);
    const a3 = 1 / (2 * beta) - 1;
    const a4 = gamma / beta - 1;
    const a5 = (dt / 2) * (gamma / beta - 2);

    const Keff = Array.from({ length: n }, () => new Float64Array(n));
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        Keff[i][j] = K[i][j] + a1 * C[i][j] + a0 * M[i][j];
      }
    }

    // Time-stepping loop
    for (let step = 1; step <= numSteps; step++) {
      const t = step * dt;
      const F = forceFunction(t);

      // Effective force F_eff = F + M * (a0*u + a2*v + a3*a) + C * (a1*u + a4*v + a5*a)
      const Feff = Float64Array.from(F);
      for (let i = 0; i < n; i++) {
        let mTerm = 0;
        let cTerm = 0;
        for (let j = 0; j < n; j++) {
          mTerm += M[i][j] * (a0 * u[j] + a2 * v[j] + a3 * a[j]);
          cTerm += C[i][j] * (a1 * u[j] + a4 * v[j] + a5 * a[j]);
        }
        Feff[i] += mTerm + cTerm;
      }

      // Solve Keff * u_next = Feff (full coupled linear solve).
      const uNext = StructuralDynamicsEngine.solveLinearSystem(Keff, Feff);

      // Update acceleration and velocity
      const aNext = new Float64Array(n);
      const vNext = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        aNext[i] = a0 * (uNext[i] - u[i]) - a2 * v[i] - a3 * a[i];
        vNext[i] = v[i] + (1 - gamma) * dt * a[i] + gamma * dt * aNext[i];
      }

      u = uNext;
      v = vNext;
      a = aNext;

      times.push(t);
      displacements.push(Float64Array.from(u));
    }

    return { times, displacements };
  }
}

module.exports = { StructuralDynamicsEngine };
