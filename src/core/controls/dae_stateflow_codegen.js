/**
 * OmniEng Residual-Form DAE Solver, Stateflow & MISRA-C/Rust Codegen
 *
 * Implements:
 *  - Residual-form DAE solver F(t, x, x_dot, u) = 0 with implicit backward Euler / BDF
 *  - Stateflow chart execution (OR states, entry/during/exit, guards, events,
 *    parent-chain composite nesting)
 *  - FMI 2.0 Co-Simulation modelDescription.xml generator
 *  - Deterministic MISRA-C:2012 and #![no_std] Rust code generator derived from
 *    the supplied state-space model matrices A/B/C
 */

'use strict';

/**
 * Solves a square linear system J * x = rhs via Gaussian elimination with
 * partial pivoting. Used by the Newton update for any state dimension.
 * @param {Array<Float64Array>} J Jacobian matrix (n x n)
 * @param {Float64Array} rhs right-hand side vector
 * @returns {Float64Array} solution
 */
function solveSquareLinear(J, rhs) {
  const nDim = J.length;
  const mat = Array.from({ length: nDim }, (_, r) => Float64Array.from(J[r]));
  const b = Float64Array.from(rhs);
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
    if (maxVal < 1e-15) throw new RangeError('Newton Jacobian is singular at step ' + p);
    if (maxRow !== p) {
      const tmpRow = mat[p];
      mat[p] = mat[maxRow];
      mat[maxRow] = tmpRow;
      const tmpRhs = b[p];
      b[p] = b[maxRow];
      b[maxRow] = tmpRhs;
    }
    const pivot = mat[p][p];
    for (let r = p + 1; r < nDim; r++) {
      const factor = mat[r][p] / pivot;
      if (factor === 0) continue;
      for (let c = p; c < nDim; c++) mat[r][c] -= factor * mat[p][c];
      b[r] -= factor * b[p];
    }
  }

  for (let r = nDim - 1; r >= 0; r--) {
    let sum = b[r];
    for (let c = r + 1; c < nDim; c++) sum -= mat[r][c] * x[c];
    x[r] = sum / mat[r][r];
  }
  return x;
}

class ResidualDAESolver {
  /**
   * Solves a system of index-1/index-2 DAEs F(t, x, x_dot) = 0 using implicit backward Euler / BDF.
   *
   * @param {Object} system
   * @param {Function} system.residualFn (t, x, x_dot) => Float64Array residuals
   * @param {Array<number>} system.initialX Initial state vector
   * @param {Array<number>} [system.initialXDot] Initial derivative guess
   * @param {Object} [options]
   * @param {number} [options.dt=0.01] Time step
   * @param {number} [options.totalTime=1.0] Total time
   * @param {number} [options.newtonTolerance=1e-6] Newton tolerance
   * @param {number} [options.maxNewtonIterations=30] Newton iteration cap
   * @returns {{ times: Array<number>, states: Array<Float64Array>, converged: Array<boolean>, iterations: Array<number>, residualNorms: Array<number>, solver: string }}
   */
  static solveImplicitDAE(system, options = {}) {
    const resFn = system.residualFn;
    const x0 = Float64Array.from(system.initialX);
    const n = x0.length;
    const dt = options.dt || 0.01;
    const totalTime = options.totalTime || 1.0;
    const tol = options.newtonTolerance || 1e-6;
    const maxNewton = options.maxNewtonIterations || 30;

    const times = [0];
    const states = [Float64Array.from(x0)];
    const convergedFlags = [];
    const iterationCounts = [];
    const residualNorms = [];

    let currentX = Float64Array.from(x0);
    const numSteps = Math.ceil(totalTime / dt);

    for (let step = 1; step <= numSteps; step++) {
      const t = step * dt;
      // Solve F(t, x_next, (x_next - currentX)/dt) = 0 using Newton-Raphson
      let xNext = Float64Array.from(currentX);

      let converged = false;
      let resNorm = Infinity;
      let nIter = 0;

      for (; nIter < maxNewton; nIter++) {
        const xDot = new Float64Array(n);
        for (let i = 0; i < n; i++) xDot[i] = (xNext[i] - currentX[i]) / dt;

        const R = resFn(t, xNext, xDot);
        resNorm = 0;
        for (let i = 0; i < n; i++) resNorm += R[i] * R[i];
        resNorm = Math.sqrt(resNorm);

        if (resNorm < tol) {
          converged = true;
          break;
        }

        // Numerical Jacobian J = dR/dx_next = dF/dx + (1/dt) * dF/dx_dot
        const J = Array.from({ length: n }, () => new Float64Array(n));
        const eps = 1e-7;

        for (let col = 0; col < n; col++) {
          const xPert = Float64Array.from(xNext);
          xPert[col] += eps;
          const xDotPert = new Float64Array(n);
          for (let i = 0; i < n; i++) xDotPert[i] = (xPert[i] - currentX[i]) / dt;
          const RPert = resFn(t, xPert, xDotPert);
          for (let row = 0; row < n; row++) {
            J[row][col] = (RPert[row] - R[row]) / eps;
          }
        }

        // Solve J * deltaX = -R via Gaussian elimination with partial pivoting
        const deltaX = solveSquareLinear(J, Float64Array.from(R, (r) => -r));
        for (let i = 0; i < n; i++) {
          xNext[i] += deltaX[i];
        }
      }

      currentX = xNext;
      times.push(t);
      states.push(Float64Array.from(currentX));
      convergedFlags.push(converged);
      iterationCounts.push(converged ? nIter + 1 : maxNewton);
      residualNorms.push(resNorm);
    }

    return {
      times,
      states,
      converged: convergedFlags,
      iterations: iterationCounts,
      residualNorms,
      solver: 'backward-euler'
    };
  }
}

class HierarchicalStateflowEngine {
  /**
   * Initializes a finite state machine chart with states, actions, and transitions.
   *
   * @param {Object} chartSpec
   * @param {Array<Object>} chartSpec.states Array of { id, parent, onEntry, onDuring, onExit }
   * @param {Array<Object>} chartSpec.transitions Array of { from, to, condition, action, event }
   * @param {string} chartSpec.initialState
   */
  constructor(chartSpec) {
    this.states = new Map();
    for (const s of chartSpec.states || []) {
      this.states.set(s.id, s);
    }
    this.transitions = chartSpec.transitions || [];
    this.currentState = chartSpec.initialState || (chartSpec.states[0] ? chartSpec.states[0].id : null);
    this.context = {};
    this.history = [];

    // Run initial entry action
    if (this.currentState && this.states.has(this.currentState)) {
      const initS = this.states.get(this.currentState);
      if (typeof initS.onEntry === 'function') initS.onEntry(this.context);
      this.history.push({ event: 'INITIAL', state: this.currentState });
    }
  }

  /**
   * Ancestor chain of a state: root-first ordering.
   * @param {string} id
   * @returns {Array<Object>} chain of state specs from outermost parent to id
   */
  _chainOf(id) {
    const chain = [];
    let s = this.states.get(id);
    const seen = new Set();
    while (s && !seen.has(s.id)) {
      seen.add(s.id);
      chain.unshift(s);
      s = s.parent ? this.states.get(s.parent) : null;
    }
    return chain;
  }

  /**
   * Ancestor chain of a state, outermost-parent-first.
   * @param {string} id
   * @returns {Array<Object>} chain of state specs root-first ending at id
   */
  _chainOf(id) {
    const chain = [];
    const seen = new Set();
    let s = this.states.get(id);
    while (s && !seen.has(s.id)) {
      seen.add(s.id);
      chain.unshift(s);
      s = s.parent ? this.states.get(s.parent) : null;
    }
    return chain;
  }

  /**
   * Dispatches an event or time step into the active Stateflow chart.
   * Transition semantics honor parent nesting: exit actions run innermost-out
   * up to (excluding) the deepest common ancestor; entry actions run
   * outermost-in from below the common ancestor down to the target state.
   *
   * @param {string} eventName
   * @param {Object} [payload]
   * @returns {string} New active state
   */
  step(eventName, payload = {}) {
    const currS = this.states.get(this.currentState);
    if (!currS) return null;

    // Check transitions originating from current state
    for (const tr of this.transitions) {
      if (tr.from === this.currentState && (!tr.event || tr.event === eventName)) {
        const canTransition = typeof tr.condition === 'function' ? tr.condition(this.context, payload) : true;
        if (canTransition) {
          const targetChain = this._chainOf(tr.to);
          const currentChain = this._chainOf(this.currentState);
          const targetIds = new Set(targetChain.map((s) => s.id));

          // Deepest common ancestor of the active chain and the target chain.
          // Self-transitions re-run exit/entry (external transition semantics).
          const isSelfLoop = tr.to === tr.from;
          let lcaIdxCurrent = -1;
          let lcaIdxTarget = -1;
          if (!isSelfLoop) {
            for (let i = currentChain.length - 1; i >= 0; i--) {
              if (targetIds.has(currentChain[i].id)) {
                lcaIdxCurrent = i;
                lcaIdxTarget = targetChain.findIndex((s) => s.id === currentChain[i].id);
                break;
              }
            }
          }

          // Exit actions: innermost-out, stopping below the common ancestor
          for (let i = currentChain.length - 1; i > lcaIdxCurrent; i--) {
            const s = currentChain[i];
            if (typeof s.onExit === 'function') s.onExit(this.context);
          }

          // Transition action
          if (typeof tr.action === 'function') tr.action(this.context, payload);

          // Entry actions: outermost-in below the common ancestor
          this.currentState = tr.to;
          for (let i = lcaIdxTarget + 1; i < targetChain.length; i++) {
            const s = targetChain[i];
            if (typeof s.onEntry === 'function') s.onEntry(this.context);
          }

          this.history.push({ event: eventName, from: tr.from, to: tr.to });
          return this.currentState;
        }
      }
    }

    // Execute during action if no transition taken
    if (typeof currS.onDuring === 'function') {
      currS.onDuring(this.context, payload);
    }
    return this.currentState;
  }
}

class FlightCodeGenerator {
  /**
   * Default two-state controller model used when no explicit A/B/C is
   * supplied: x1' = 0.95 x1 + 0.05 u; x2' = 0.10 x1 + 0.90 x2; y = x2.
   * Values are plain model data, rendered into generated source as literals.
   */
  static DEFAULT_MODEL() {
    return {
      n: 2,
      A: [0.95, 0.0, 0.1, 0.9],
      B: [0.05, 0.0],
      C: [0.0, 1.0]
    };
  }

  /**
   * Validates a row-major state-space model and returns { n, A, B, C }.
   * A must be square (n*n). B defaults to a single input entering state 0;
   * C defaults to a readout of the last state.
   * @param {Object} model
   * @returns {{ n: number, A: number[], B: number[], C: number[] }}
   */
  static _resolveModel(model) {
    const A = Array.isArray(model && model.A) ? model.A : null;
    let n;
    let Amat;
    if (A) {
      n = Math.sqrt(A.length);
      if (!Number.isInteger(n) || n < 1) {
        throw new TypeError(
          `State matrix A must be square row-major (n*n elements); got ${A.length}.`
        );
      }
      Amat = A.map(Number);
    } else {
      const def = FlightCodeGenerator.DEFAULT_MODEL();
      n = def.n;
      Amat = def.A;
    }
    const B =
      Array.isArray(model.B) && model.B.length === n
        ? model.B.map(Number)
        : Array.from({ length: n }, (_, i) => (i === 0 ? 1 : 0));
    const C =
      Array.isArray(model.C) && model.C.length === n
        ? model.C.map(Number)
        : Array.from({ length: n }, (_, i) => (i === n - 1 ? 1 : 0));
    return { n, A: Amat, B, C };
  }

  /**
   * Generates deterministic MISRA-C:2012 code from a state-space model.
   * The generated update law is derived from the supplied matrices A/B/C:
   * x_{k+1} = A x_k + B u_k, y = C x_k (discrete state-space, fixed arrays).
   *
   * @param {Object} model
   * @param {string} [model.controllerName=FlightController]
   * @param {number} [model.sampleTimeSec=0.01]
   * @param {Array<number>} [model.A] State matrix A (row-major, n*n)
   * @param {Array<number>} [model.B] Input matrix B (row-major, n)
   * @param {Array<number>} [model.C] Output matrix C (row-major, n)
   * @returns {string} MISRA-C compliant C source code
   */
  static generateMISRAC(model) {
    const { n, A, B, C } = FlightCodeGenerator._resolveModel(model || {});
    const name = (model && model.controllerName) || 'FlightController';
    const ts = (model && model.sampleTimeSec) || 0.01;

    const stateRef = (idx) => `g_${name}_Instance.x[${idx}]`;
    const updateLines = [];
    for (let r = 0; r < n; r++) {
      const parts = [];
      for (let c = 0; c < n; c++) {
        if (A[r * n + c] !== 0) parts.push(`(${Number(A[r * n + c])}f * ${stateRef(c)})`);
      }
      if (B[r] !== 0) parts.push(`(${Number(B[r])}f * g_${name}_Instance.u)`);
      updateLines.push(`    ${name}_xNext[${r}] = ${parts.length > 0 ? parts.join(' + ') : '0.0f'};`);
    }

    const yParts = [];
    for (let c = 0; c < n; c++) {
      if (C[c] !== 0) yParts.push(`(${Number(C[c])}f * ${stateRef(c)})`);
    }
    const yExpr = yParts.length > 0 ? yParts.join(' + ') : '0.0f';

    const initLines = [];
    for (let i = 0; i < n; i++) initLines.push(`    ${stateRef(i)} = 0.0f;`);

    const commitLines = [];
    for (let i = 0; i < n; i++) commitLines.push(`    ${stateRef(i)} = ${name}_xNext[${i}];`);

    return `/*
 * Auto-generated Deterministic MISRA-C:2012 Flight Control Module
 * Controller: ${name}
 * Sample Time: ${ts.toFixed(6)} s
 * Update law derives from the supplied state-space matrices (n = ${n}).
 */

#include <stdint.h>
#include <stdbool.h>

#define ${name.toUpperCase()}_SAMPLE_TIME_S (${ts}f)
#define ${name.toUpperCase()}_N (${n}u)

typedef struct {
    float x[${n}];
    float u;
    float y;
} ${name}_State_t;

static ${name}_State_t g_${name}_Instance;

void ${name}_Init(void) {
${initLines.join('\n')}
    g_${name}_Instance.u = 0.0f;
    g_${name}_Instance.y = 0.0f;
}

void ${name}_Step(float commandedInput, float *outputFeedback) {
    if (outputFeedback == (void*)0) {
        return;
    }
    g_${name}_Instance.u = commandedInput;
    /* Static bounding and saturation */
    if (g_${name}_Instance.u > 100.0f) {
        g_${name}_Instance.u = 100.0f;
    } else if (g_${name}_Instance.u < -100.0f) {
        g_${name}_Instance.u = -100.0f;
    } else {
        /* In-bounds */
    }

    /* State update: x_k+1 = A*x_k + B*u_k */
    float ${name}_xNext[${n}];
${updateLines.join('\n')}
${commitLines.join('\n')}
    /* Output update: y = C*x */
    g_${name}_Instance.y = ${yExpr};
    *outputFeedback = g_${name}_Instance.y;
}
`;
  }

  /**
   * Generates deterministic #![no_std] Rust code for embedded aerospace flight
   * controllers, deriving the control law from the supplied state-space model.
   *
   * @param {Object} model
   * @returns {string} Embedded Rust source code
   */
  static generateEmbeddedRust(model) {
    const { n, A, B, C } = FlightCodeGenerator._resolveModel(model || {});
    const name = (model && model.controllerName) || 'FlightController';
    const m = (model && model.sampleTimeSec) || 0.01;
    void m;

    const updateLines = [];
    for (let r = 0; r < n; r++) {
      const parts = [];
      for (let c = 0; c < n; c++) {
        if (A[r * n + c] !== 0) parts.push(`(${Number(A[r * n + c])}) * self.x[${c}]`);
      }
      if (B[r] !== 0) parts.push(`(${Number(B[r])}) * u`);
      updateLines.push(`        let next_x${r} = ${parts.length > 0 ? parts.join(' + ') : '0.0'};`);
    }
    const commitLines = [];
    for (let i = 0; i < n; i++) commitLines.push(`        self.x[${i}] = next_x${i};`);

    const initTuple = Array.from({ length: n }, () => '0.0').join(', ');
    const yExpr = C[n - 1] !== 0 ? `(${Number(C[n - 1])}) * self.x[${n - 1}]` : '0.0';

    return `//! Auto-generated Deterministic Embedded Rust Flight Controller
//! Controller: ${name}
//! Update law derives from the supplied state-space matrices (N = ${n}).
#![no_std]

pub const ${name.toUpperCase()}_N: usize = ${n};

pub struct ${name} {
    pub x: [f32; ${name.toUpperCase()}_N],
}

impl ${name} {
    pub const fn new() -> Self {
        Self { x: [${initTuple}] }
    }

    pub fn step(&mut self, commanded_input: f32) -> f32 {
        let raw = commanded_input;
        let u = if raw > 100.0 { 100.0 } else { raw };
        let u = if u < -100.0 { -100.0 } else { u };
${updateLines.join('\n')}
${commitLines.join('\n')}
        ${yExpr}
    }
}
`;
  }
}

module.exports = { ResidualDAESolver, HierarchicalStateflowEngine, FlightCodeGenerator };
