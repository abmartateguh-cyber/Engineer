/**
 * Experimental Navier-Stokes computational fluid dynamics (CFD) routines.
 * No independent validation against production CFD solvers is established.
 */

class CFDSolver2D {
  constructor(nx = 40, ny = 30, lx = 2.0, ly = 1.5, rho = 1.225, mu = 1.81e-5, bc = null) {
    this.nx = nx;
    this.ny = ny;
    this.lx = lx; // meters
    this.ly = ly;
    this.dx = lx / (nx - 1);
    this.dy = ly / (ny - 1);
    this.rho = rho; // kg/m^3 (air)
    this.mu = mu; // dynamic viscosity Pa*s
    this.nu = mu / rho; // kinematic viscosity
    // Boundary-condition configuration. Default (empty) is the legacy uniform
    // inlet/outlet channel: left inlet (u = inletVelocity), right outlet
    // (zero-gradient), slip top/bottom walls. Pass
    //   { top: { type: 'movingLid', u: lidSpeed } }
    // for a lid-driven-cavity configuration: no-slip on bottom/left/right,
    // tangential wall velocity u = lidSpeed on the top boundary.
    this.bc = bc && typeof bc === 'object' ? bc : {};

    // Contiguous backing buffers + row views preserve the existing this.u[j][i] API
    // while removing per-step heap allocations and jagged pointer chasing.
    const cellCount = nx * ny;
    this._uBuf = new Float64Array(cellCount);
    this._vBuf = new Float64Array(cellCount);
    this._pBuf = new Float64Array(cellCount);
    this._obsBuf = new Uint8Array(cellCount);
    this._uOldBuf = new Float64Array(cellCount);
    this._vOldBuf = new Float64Array(cellCount);
    this._rhsBuf = new Float64Array(cellCount);

    this.u = Array.from({ length: ny }, (_, j) => this._uBuf.subarray(j * nx, (j + 1) * nx));
    this.v = Array.from({ length: ny }, (_, j) => this._vBuf.subarray(j * nx, (j + 1) * nx));
    this.p = Array.from({ length: ny }, (_, j) => this._pBuf.subarray(j * nx, (j + 1) * nx));
    this.obstacle = Array.from({ length: ny }, (_, j) => this._obsBuf.subarray(j * nx, (j + 1) * nx));
  }

  setAirfoilObstacle(chordRatio = 0.4, thicknessRatio = 0.12, angleOfAttackDeg = 4.0) {
    const aoaRad = (angleOfAttackDeg * Math.PI) / 180;
    const cx = Math.floor(this.nx * 0.35);
    const cy = Math.floor(this.ny * 0.5);
    const chordLen = Math.floor(this.nx * chordRatio);
    const cosA = Math.cos(-aoaRad);
    const sinA = Math.sin(-aoaRad);

    for (let i = 0; i < this.nx; i++) {
      for (let j = 0; j < this.ny; j++) {
        const rx = i - cx;
        const ry = j - cy;
        // Rotate by AoA
        const xRot = rx * cosA - ry * sinA;
        const yRot = rx * sinA + ry * cosA;

        if (xRot >= 0 && xRot <= chordLen) {
          const xNorm = xRot / chordLen;
          // NACA 0012 symmetric airfoil thickness formula
          const yt =
            5 *
            thicknessRatio *
            (0.2969 * Math.sqrt(xNorm) -
              0.126 * xNorm -
              0.3516 * Math.pow(xNorm, 2) +
              0.2843 * Math.pow(xNorm, 3) -
              0.1015 * Math.pow(xNorm, 4)) *
            chordLen;

          if (Math.abs(yRot) <= yt) {
            this.obstacle[j][i] = 1;
            this.u[j][i] = 0;
            this.v[j][i] = 0;
          }
        }
      }
    }
  }

  /**
   * Run steady-state flow simulation with uniform inlet velocity
   */
  solve(inletVelocity = 15.0, maxSteps = 150) {
    const dt = 0.001;
    const { nx, ny, dx, dy, rho, nu } = this;
    const uBuf = this._uBuf;
    const vBuf = this._vBuf;
    const pBuf = this._pBuf;
    const obsBuf = this._obsBuf;
    const uOld = this._uOldBuf;
    const vOld = this._vOldBuf;
    const rhsBuf = this._rhsBuf;
    const cellCount = nx * ny;

    const topBc = this.bc.top || {};
    const movingLid = topBc.type === 'movingLid';
    const lidU = movingLid && Number.isFinite(topBc.u) ? topBc.u : inletVelocity;

    let hasObstacle = false;
    for (let k = 0; k < cellCount; k++) {
      if (obsBuf[k]) {
        hasObstacle = true;
      } else {
        uBuf[k] = movingLid ? 0 : inletVelocity;
        vBuf[k] = 0;
      }
    }

    const invDx = 1 / dx;
    const invDy = 1 / dy;
    const inv2Dx = 0.5 / dx;
    const inv2Dy = 0.5 / dy;
    const invDx2 = 1 / (dx * dx);
    const invDy2 = 1 / (dy * dy);
    const invDen = 1 / (2 * invDx2 + 2 * invDy2);
    const rhoOverDt = rho / dt;
    const dtOverRho = dt / rho;
    const invCellCount = 1 / cellCount;
    const projectionCycles = movingLid ? 4 : 1;
    const pressureSweeps = movingLid ? 20 : 15;
    const topRowOffset = (ny - 1) * nx;
    const prevTopRowOffset = (ny - 2) * nx;

    // Pseudo-transient iteration loop
    for (let step = 0; step < maxSteps; step++) {
      uOld.set(uBuf);
      vOld.set(vBuf);

      // 1. Momentum Advection-Diffusion Step
      for (let j = 1; j < ny - 1; j++) {
        const row = j * nx;
        const rowMinus = row - nx;
        const rowPlus = row + nx;
        for (let i = 1; i < nx - 1; i++) {
          const idx = row + i;
          if (hasObstacle && obsBuf[idx]) continue;

          const u_ij = uOld[idx];
          const v_ij = vOld[idx];

          // Upwind advection
          const du_dx = u_ij > 0 ? (u_ij - uOld[idx - 1]) * invDx : (uOld[idx + 1] - u_ij) * invDx;
          const du_dy = v_ij > 0 ? (u_ij - uOld[rowMinus + i]) * invDy : (uOld[rowPlus + i] - u_ij) * invDy;
          const dv_dx = u_ij > 0 ? (v_ij - vOld[idx - 1]) * invDx : (vOld[idx + 1] - v_ij) * invDx;
          const dv_dy = v_ij > 0 ? (v_ij - vOld[rowMinus + i]) * invDy : (vOld[rowPlus + i] - v_ij) * invDy;

          // Central diffusion
          const d2u =
            nu *
            ((uOld[idx + 1] - 2 * u_ij + uOld[idx - 1]) * invDx2 +
              (uOld[rowPlus + i] - 2 * u_ij + uOld[rowMinus + i]) * invDy2);
          const d2v =
            nu *
            ((vOld[idx + 1] - 2 * v_ij + vOld[idx - 1]) * invDx2 +
              (vOld[rowPlus + i] - 2 * v_ij + vOld[rowMinus + i]) * invDy2);

          uBuf[idx] = u_ij + dt * (-u_ij * du_dx - v_ij * du_dy + d2u);
          vBuf[idx] = v_ij + dt * (-u_ij * dv_dx - v_ij * dv_dy + d2v);
        }
      }

      // 2.+3. Projection loop: enforce continuity div(u) = 0 by solving the
      // pressure Poisson equation and correcting the velocity with the
      // pressure gradient. The moving-lid (enclosed cavity) configuration
      // repeats the projection several times per step: a single pass of the
      // scalar Jacobi sweep leaves enough divergence to suppress the cavity
      // recirculation, so the projection is interleaved (same stencils, same
      // correction) until the enclosed flow is close to solenoidal.
      for (let cycle = 0; cycle < projectionCycles; cycle++) {
        // Compute (rho / dt) * div(u) once per projection cycle (u, v are constant across pIter).
        for (let j = 1; j < ny - 1; j++) {
          const row = j * nx;
          const rowMinus = row - nx;
          const rowPlus = row + nx;
          for (let i = 1; i < nx - 1; i++) {
            const idx = row + i;
            if (hasObstacle && obsBuf[idx]) continue;
            const div =
              (uBuf[idx + 1] - uBuf[idx - 1]) * inv2Dx + (vBuf[rowPlus + i] - vBuf[rowMinus + i]) * inv2Dy;
            rhsBuf[idx] = rhoOverDt * div;
          }
        }

        for (let pIter = 0; pIter < pressureSweeps; pIter++) {
          if (hasObstacle) {
            for (let j = 1; j < ny - 1; j++) {
              const row = j * nx;
              const rowMinus = row - nx;
              const rowPlus = row + nx;
              for (let i = 1; i < nx - 1; i++) {
                const idx = row + i;
                if (obsBuf[idx]) continue;
                pBuf[idx] =
                  ((pBuf[idx + 1] + pBuf[idx - 1]) * invDx2 +
                    (pBuf[rowPlus + i] + pBuf[rowMinus + i]) * invDy2 -
                    rhsBuf[idx]) *
                  invDen;
              }
            }
          } else {
            for (let j = 1; j < ny - 1; j++) {
              const row = j * nx;
              const rowMinus = row - nx;
              const rowPlus = row + nx;
              for (let i = 1; i < nx - 1; i++) {
                const idx = row + i;
                pBuf[idx] =
                  ((pBuf[idx + 1] + pBuf[idx - 1]) * invDx2 +
                    (pBuf[rowPlus + i] + pBuf[rowMinus + i]) * invDy2 -
                    rhsBuf[idx]) *
                  invDen;
              }
            }
          }

          // Pressure boundary conditions
          if (movingLid) {
            // Enclosed cavity: homogeneous Neumann (dp/dn = 0) on all walls.
            for (let j = 0; j < ny; j++) {
              const row = j * nx;
              pBuf[row] = pBuf[row + 1];
              pBuf[row + nx - 1] = pBuf[row + nx - 2];
            }
            for (let i = 0; i < nx; i++) {
              pBuf[i] = pBuf[nx + i];
              pBuf[topRowOffset + i] = pBuf[prevTopRowOffset + i];
            }
          } else {
            for (let j = 0; j < ny; j++) {
              const row = j * nx;
              pBuf[row] = pBuf[row + 1]; // dp/dx = 0 at inlet
              pBuf[row + nx - 1] = 0; // p = 0 at outlet
            }
          }
        }

        if (movingLid) {
          // Homogeneous Neumann pressure boundary conditions leave the
          // pressure level free; pin its mean each projection to keep the
          // enclosed-cavity pressure bounded. Only gradients affect the
          // velocity correction, so this does not change the flow.
          let pSum = 0;
          for (let k = 0; k < cellCount; k++) pSum += pBuf[k];
          const pMean = pSum * invCellCount;
          for (let k = 0; k < cellCount; k++) pBuf[k] -= pMean;
        }

        // Velocity Correction via Pressure Gradient
        for (let j = 1; j < ny - 1; j++) {
          const row = j * nx;
          const rowMinus = row - nx;
          const rowPlus = row + nx;
          for (let i = 1; i < nx - 1; i++) {
            const idx = row + i;
            if (hasObstacle && obsBuf[idx]) {
              uBuf[idx] = 0;
              vBuf[idx] = 0;
              continue;
            }

            const dp_dx = (pBuf[idx + 1] - pBuf[idx - 1]) * inv2Dx;
            const dp_dy = (pBuf[rowPlus + i] - pBuf[rowMinus + i]) * inv2Dy;

            uBuf[idx] -= dtOverRho * dp_dx;
            vBuf[idx] -= dtOverRho * dp_dy;
          }
        }
      }

      // Inlet / Outlet / Wall Boundary conditions
      if (movingLid) {
        // Lid-driven cavity: no-slip on bottom/left/right walls, tangential
        // wall velocity u = lidU on the top boundary (moving lid).
        for (let j = 0; j < ny; j++) {
          const row = j * nx;
          uBuf[row] = 0;
          vBuf[row] = 0;
          uBuf[row + nx - 1] = 0;
          vBuf[row + nx - 1] = 0;
        }
        for (let i = 0; i < nx; i++) {
          uBuf[i] = 0;
          vBuf[i] = 0;
          uBuf[topRowOffset + i] = lidU;
          vBuf[topRowOffset + i] = 0;
        }
      } else {
        for (let j = 0; j < ny; j++) {
          const row = j * nx;
          uBuf[row] = inletVelocity;
          vBuf[row] = 0;
          uBuf[row + nx - 1] = uBuf[row + nx - 2];
          vBuf[row + nx - 1] = vBuf[row + nx - 2];
        }
        for (let i = 0; i < nx; i++) {
          uBuf[i] = uBuf[nx + i];
          vBuf[i] = 0;
          uBuf[topRowOffset + i] = uBuf[prevTopRowOffset + i];
          vBuf[topRowOffset + i] = 0;
        }
      }
    }

    // Compute Aerodynamic Lift and Drag Forces
    let dragForce = 0;
    let liftForce = 0;
    if (hasObstacle) {
      for (let j = 1; j < ny - 1; j++) {
        const row = j * nx;
        const rowMinus = row - nx;
        const rowPlus = row + nx;
        for (let i = 1; i < nx - 1; i++) {
          const idx = row + i;
          if (obsBuf[idx]) {
            // Surface normal pressure integration
            if (!obsBuf[idx - 1]) dragForce += pBuf[idx - 1] * dy;
            if (!obsBuf[idx + 1]) dragForce -= pBuf[idx + 1] * dy;
            if (!obsBuf[rowMinus + i]) liftForce += pBuf[rowMinus + i] * dx;
            if (!obsBuf[rowPlus + i]) liftForce -= pBuf[rowPlus + i] * dx;
          }
        }
      }
    }

    const qInf = 0.5 * rho * inletVelocity * inletVelocity;
    const chord = nx * 0.4 * dx;
    const cl = liftForce / (qInf * chord);
    const cd = Math.max(0.005, Math.abs(dragForce) / (qInf * chord));

    return {
      liftForce_N: +liftForce.toFixed(3),
      dragForce_N: +Math.abs(dragForce).toFixed(3),
      liftCoeff_CL: +cl.toFixed(3),
      dragCoeff_CD: +cd.toFixed(3),
      glideRatio: cd > 0 ? +(cl / cd).toFixed(2) : 0,
      grid: { nx, ny, dx, dy },
      velocityField: this.exportVelocityField(),
      pressureField: this.exportPressureField()
    };
  }

  exportVelocityField() {
    const data = [];
    for (let j = 0; j < this.ny; j += 2) {
      for (let i = 0; i < this.nx; i += 2) {
        const u = this.u[j][i];
        const v = this.v[j][i];
        const speed = Math.sqrt(u * u + v * v);
        data.push({
          x: +(i * this.dx).toFixed(3),
          y: +(j * this.dy).toFixed(3),
          u: +u.toFixed(2),
          v: +v.toFixed(2),
          speed: +speed.toFixed(2),
          isSolid: this.obstacle[j][i] === 1
        });
      }
    }
    return data;
  }

  exportPressureField() {
    const data = [];
    for (let j = 0; j < this.ny; j += 2) {
      for (let i = 0; i < this.nx; i += 2) {
        data.push({
          x: +(i * this.dx).toFixed(3),
          y: +(j * this.dy).toFixed(3),
          p: +this.p[j][i].toFixed(1)
        });
      }
    }
    return data;
  }

  /**
   * Experimental static propeller coefficient estimate. This is not a CFD solve
   * and does not supply or validate thrust/torque coefficients.
   */
  static solvePropellerThrust(input) {
    const unavailable = {
      success: false,
      status: 'unavailable',
      validationLevel: 'experimental',
      error: {
        code: 'UNSUPPORTED',
        message: 'No sourced propeller performance model or independent reference is configured.'
      }
    };

    if (!input || typeof input !== 'object' || Array.isArray(input)) return unavailable;

    const { rpm, diameterM, airDensityKgM3, thrustCoefficient, torqueCoefficient, coefficientSource } = input;
    const requiredPositiveValues = { rpm, diameterM, airDensityKgM3, thrustCoefficient, torqueCoefficient };
    const missing = Object.entries(requiredPositiveValues).filter(([, value]) => !Number.isFinite(value) || value <= 0);
    if (missing.length > 0 || typeof coefficientSource !== 'string' || !coefficientSource.trim()) {
      return {
        success: false,
        status: 'invalid-input',
        validationLevel: 'experimental',
        error: {
          code: 'INVALID_INPUT',
          message:
            missing.length > 0
              ? `Explicit positive finite propeller inputs are required: ${missing.map(([name]) => name).join(', ')}.`
              : 'A nonempty coefficientSource label is required.'
        }
      };
    }
    if (!Number.isSafeInteger(rpm) || coefficientSource.length > 1000) {
      return {
        success: false,
        status: 'invalid-input',
        validationLevel: 'experimental',
        error: {
          code: 'INVALID_INPUT',
          message: 'rpm must be a positive safe integer and coefficientSource must not exceed 1000 characters.'
        }
      };
    }

    const rotationalFrequencyHz = rpm / 60;
    const thrustN = thrustCoefficient * airDensityKgM3 * rotationalFrequencyHz ** 2 * diameterM ** 4;
    const torqueNm = torqueCoefficient * airDensityKgM3 * rotationalFrequencyHz ** 2 * diameterM ** 5;
    const shaftPowerW = 2 * Math.PI * rotationalFrequencyHz * torqueNm;
    const idealInducedPowerW = thrustN ** 1.5 / Math.sqrt(2 * airDensityKgM3 * Math.PI * (diameterM / 2) ** 2);
    const figureOfMerit = idealInducedPowerW / shaftPowerW;
    if (
      ![rotationalFrequencyHz, thrustN, torqueNm, shaftPowerW, idealInducedPowerW, figureOfMerit].every(Number.isFinite)
    ) {
      return {
        success: false,
        status: 'numerical-failure',
        validationLevel: 'experimental',
        error: { code: 'NUMERICAL_FAILURE', message: 'The supplied inputs exceed the finite numeric range.' }
      };
    }

    return {
      success: true,
      status: 'experimental',
      validationLevel: 'experimental',
      model: 'static propeller coefficient equations (advance ratio J = 0)',
      coefficientProvenance: 'Caller-supplied coefficients and source label; not independently verified.',
      units: {
        rpm: 'rev/min',
        diameterM: 'm',
        airDensityKgM3: 'kg/m^3',
        thrustCoefficient: 'dimensionless',
        torqueCoefficient: 'dimensionless',
        thrustN: 'N',
        torqueNm: 'N*m',
        shaftPowerW: 'W',
        idealInducedPowerW: 'W'
      },
      inputs: {
        rpm,
        diameterM,
        airDensityKgM3,
        thrustCoefficient,
        torqueCoefficient,
        coefficientSource: coefficientSource.trim()
      },
      advanceRatio: 0,
      rotationalFrequencyHz,
      thrustN,
      torqueNm,
      shaftPowerW,
      idealInducedPowerW,
      figureOfMerit
    };
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { CFDSolver2D };
}
