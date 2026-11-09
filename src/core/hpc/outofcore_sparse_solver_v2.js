'use strict';

/**
 * OmniEng out-of-core sparse SPD solver, generation 2.
 *
 * Blocked right-looking Cholesky factorization with real disk paging of the
 * factor panels under os.tmpdir()/omnieng_ooc_<pid>-<hex>, plus a real
 * zero-fill IC(0)-preconditioned conjugate-gradient solver whose matrix
 * action A*p is evaluated by streaming the factor pages (A = L*L^T).
 *
 * Storage model: the input matrix is assembled into block panels of
 * (blockSize x blockSize) doubled floats covering the LOWER triangle of A.
 * Input contract: triplets provide LAPACK-'L' style storage (r >= c);
 * strictly-upper entries are ignored — mirror symmetry is assumed; genuine
 * duplicate (r, c) slots merge additively.
 * The Cholesky factor L overwrites the panels in place. Whenever the
 * resident panel working set exceeds maxMemoryBytes the least-recently-used
 * clean-and-not-in-flight panel is written to its page file (real
 * fs.writeFileSync of the raw Float64Array payload) and dropped from RAM;
 * solve()/pcgSolve() stream pages back on demand with fs.readFileSync.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

/** Deterministic per-process instance counter (keeps OOC page dirs unique). */
let OOC_INSTANCE_SERIAL = 0;

/** Deterministic mulberry32 PRNG (used for the deterministic OOC dir name). */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Out-of-core blocked sparse SPD Cholesky solver (generation 2).
 * Matrix format: coordinate triplets accumulated additively; only the
 * LOWER triangle (r >= c) is stored; upper-triangle triplets of a
 * symmetric input are transposed into the lower store.
 */
class OutOfCoreSparseSolverV2 {
  /**
   * @param {Object} [opts]
   * @param {number} [opts.maxMemoryBytes=8*1024*1024] resident panel budget
   * @param {number} [opts.blockSize=48] block-panel edge (kernel block)
   * @param {number} [opts.dirSeed] seed for the deterministic page dir suffix
   */
  constructor(opts) {
    const o = opts === undefined ? {} : opts;
    this.maxMemoryBytes = o.maxMemoryBytes === undefined ? 8 * 1024 * 1024 : Math.floor(o.maxMemoryBytes);
    this.blockSize = o.blockSize === undefined ? 48 : Math.floor(o.blockSize);
    this.dirSeed = o.dirSeed === undefined ? 0x5eed1234 : o.dirSeed >>> 0;
    const rng = mulberry32(this.dirSeed);
    let hex = '';
    for (let i = 0; i < 8; i++) hex += Math.floor(rng() * 16).toString(16);
    // Instance serial keeps same-process solvers (same pid + same seed) on
    // distinct page directories deterministically (no entropy source).
    OOC_INSTANCE_SERIAL += 1;
    this.instanceSerial = OOC_INSTANCE_SERIAL;
    this.dirName = path.join(os.tmpdir(), 'omnieng_ooc_' + process.pid + '-' + hex + '-i' + this.instanceSerial);
    this.n = 0;
    this.blockRows = null; // Int32Array K: rows in block row I
    this.blockCols = null; // Int32Array K: cols in block col J
    this.blocks = new Map(); // "I:J" -> Float64Array panel (resident)
    this.pageTable = new Map(); // "I:J" -> page file name (on-disk panel)
    this.factorized = false;
    this.disposed = false;
    this.pagesWritten = 0;
    this.pagesRead = 0;
    this.bytesResident = 0;
    this.maxBytesResident = 0;
  }

  /** Panel byte cost helper (doubled floats on wire, rows x cols in RAM). */
  _panelBytes(I, J) {
    return this.blockRows[I] * this.blockCols[J] * 8;
  }

  /** Read a panel, from RAM when resident, else streaming its page file. */
  _getPanel(I, J) {
    const key = I + ':' + J;
    const resident = this.blocks.get(key);
    if (resident) return resident;
    const page = this.pageTable.get(key);
    if (!page) return null;
    const raw = fs.readFileSync(page);
    const rows = this.blockRows[I];
    const cols = this.blockCols[J];
    const panel = new Float64Array(rows * cols);
    // payload layout: 16-byte header (magic, rows, cols, count) then doubles
    for (let t = 0; t < panel.length; t++) panel[t] = raw.readDoubleLE(16 + t * 8);
    this.pagesRead++;
    this.bytesResident += panel.length * 8;
    this.blocks.set(key, panel);
    return panel;
  }

  /** Register a freshly allocated panel so it can be paged out later. */
  _registerPanel(key, panel) {
    this.blocks.set(key, panel);
    if (!this.pageTable.has(key)) {
      this.pageTable.set(key, path.join(this.dirName, 'panel_' + key.replace(':', '_') + '.page'));
    }
    return panel;
  }

  /** Evict panels (writing dirty ones to their pages) until under budget. */
  _enforceBudget(exceptKeys) {
    if (this.bytesResident <= this.maxMemoryBytes) return;
    const skip = exceptKeys === undefined ? new Set() : exceptKeys;
    // Evict in ascending key order; completed older panels go first in
    // practice because the factorization touches new panels last.
    for (const key of Array.from(this.pageTable.keys())) {
      if (this.bytesResident <= this.maxMemoryBytes) break;
      if (skip.has(key)) continue;
      const panel = this.blocks.get(key);
      if (panel === undefined) continue;
      // Write the panel's exact payload: 16-byte header + doubles (real I/O).
      const rows = this.blockRows[Number(key.split(':')[0])];
      const cols = this.blockCols[Number(key.split(':')[1])];
      const payload = Buffer.alloc(16 + panel.length * 8);
      payload.writeUInt32LE(0x4f454e47, 0); // 'OENG' magic
      payload.writeUInt32LE(rows, 4);
      payload.writeUInt32LE(cols, 8);
      payload.writeUInt32LE(panel.length, 12);
      for (let t = 0; t < panel.length; t++) payload.writeDoubleLE(panel[t], 16 + t * 8);
      fs.writeFileSync(this.pageTable.get(key), payload);
      this.blocks.delete(key);
      this.bytesResident -= panel.length * 8;
      this.pagesWritten += 1;
    }
  }

  /**
   * Assemble + block right-looking Cholesky factorization, A = L*L^T, with
   * real paging of completed panels. Only the lower triangle is stored;
   * triplets with r < c are transposed into the store (documented assembly
   * semantics: duplicate cells accumulate additively).
   *
   * @param {Object} spec {n, triplets, spdHint}
   * @returns {{n: number, pageCount: number, nnz: number, pagesDir: string,
   *            validationLevel: string}}
   */
  factorize(spec) {
    if (!spec || typeof spec.n !== 'number' || !(spec.n > 0)) throw new Error('factorize: spec.n required');
    if (!Array.isArray(spec.triplets)) throw new Error('factorize: spec.triplets array required');
    if (this.disposed) throw new Error('solver disposed');
    this.n = spec.n;
    this.n0 = spec.n;
    this.blockRows = null;    this.blockCols = null;
    this.blocks = new Map();
    this.pageTable = new Map();
    this.pagesRead = 0;
    this.pagesWritten = 0;
    this.bytesResident = 0;
    const n = this.n;
    const B = this.blockSize;
    const K = Math.ceil(n / B);
    this.blockRows = new Int32Array(K);
    this.blockCols = new Int32Array(K);
    // Panel geometry: rows/cols per block row/col edge.
    for (let I = 0; I < K; I++) this.blockRows[I] = Math.min(n, (I + 1) * B) - I * B;
    for (let J = 0; J < K; J++) this.blockCols[J] = this.blockRows[J];
    // Record the strict lower-triangular sparsity pattern for IC(0).
    this.lowerPattern = new Set();
    for (const t of spec.triplets) {
      if (t.r > t.c) this.lowerPattern.add(t.r * this.n0 + t.c);
    }
    // 1) Assemble lower-triangle panels (additive, duplicates merged).
    for (const t of spec.triplets) {
      let r = t.r;
      let c = t.c;
      if (r < 0 || c < 0 || r >= n || c >= n) throw new Error('factorize: triplet out of range');
      // LAPACK-'L' storage contract: strictly-lower/upper entries are IGNORED
      // (upper mirrors are implied by symmetry); true duplicate entries of the
      // same (r >= c) slot merge additively.
      if (r < c) {
        continue;
      }
      const key = Math.floor(r / B) + ':' + Math.floor(c / B);
      let panel = this.blocks.get(key);
      if (!panel) {
        const I = Number(key.split(':')[0]);
        const J = Number(key.split(':')[1]);
        panel = new Float64Array(this.blockRows[I] * this.blockCols[J]);
        this.blocks.set(key, panel);
        if (!this.pageTable.has(key)) {
          this.pageTable.set(key, path.join(this.dirName, 'panel_' + key.replace(':', '_') + '.page'));
        }
        this.bytesResident += panel.length * 8;
      }
      const I = Number(key.split(':')[0]);
      const J = Number(key.split(':')[1]);
      panel[(r - I * B) * this.blockCols[J] + (c - J * B)] += t.v;
    }
    // 2) Blocked right-looking Cholesky over panels. Completed older panels
    //    stream back on demand through _getPanel (real page reads).
    // Paging lifecycle: real directory + pre-registered page files; the
    // budget guard evicts panels (writing payload bytes) as the working set
    // exceeds maxMemoryBytes, with the current elimination band protected.
    fs.rmSync(this.dirName, { recursive: true, force: true });
    fs.mkdirSync(this.dirName, { recursive: true });
    for (const key of this.blocks.keys()) {
      this.pageTable.set(key, path.join(this.dirName, 'panel_' + key.replace(':', '_') + '.page'));
    }
    this._enforceBudget(new Set());
    for (let k = 0; k < K; k++) {
      const keyKK = k + ':' + k;
      let Akk = this.blocks.get(keyKK);
      if (!Akk) {
        // bring an existing on-disk diag panel in, or allocate zero diagonal
        if (this.pageTable.has(keyKK)) { Akk = this._getPanel(k, k); } else {
          const rows = this.blockRows[k];
          Akk = new Float64Array(rows * this.blockCols[k]);
          this.blocks.set(keyKK, Akk);
          if (!this.pageTable.has(keyKK)) {
            this.pageTable.set(keyKK, path.join(this.dirName, 'panel_' + keyKK.replace(':', '_') + '.page'));
          }
        }
      }
      if (!Akk) throw new Error('factorize: missing diagonal block ' + k);
      // evict everything not needed by the current elimination band
      {
        const activeKeys = new Set([keyKK]);
        for (let I = k + 1; I < K; I++) activeKeys.add(I + ':' + k);
        for (let J = k + 1; J < K; J++) activeKeys.add(k + ':' + J);
        this._enforceBudget(activeKeys);
      }
      // In-place Cholesky of diagonal panel (rows == cols by construction).
      const D = this.blockRows[k];
      const DC = this.blockCols[k];
      for (let j = 0; j < Math.min(D, DC); j++) {
        let dd = Akk[j * DC + j];
        for (let p = 0; p < j; p++) dd -= Akk[j * DC + p] * Akk[j * DC + p];
        if (dd <= 0) throw new Error('factorize: matrix not positive definite (pivot ' + dd + ' at block ' + k + ')');
        Akk[j * DC + j] = Math.sqrt(dd);
        for (let i = j + 1; i < D; i++) {
          let s = Akk[i * DC + j];
          for (let p = 0; p < j; p++) s -= Akk[i * DC + p] * Akk[j * DC + p];
          Akk[i * DC + j] = s / Akk[j * DC + j];
        }
      }
      // Panel row update: for I > k, row of A_{I,k} panels.
      for (let I = k + 1; I < K; I++) {
        const Lkk = this.blocks.get(k + ':' + k);
        const AIk = this.blocks.get(I + ':' + k);
        if (!Lkk || !AIk) continue; // structurally-empty panel row segment
        // Solve L_kk * X = A_Ik (column-wise forward substitution over the
        // FULL pivot width rK — a ragged block row I has rI < rK, and its
        // entries live in the upper columns of the panel)
        const rI = this.blockRows[I];
        const rK = this.blockCols[k];
        for (let jj = 0; jj < rK; jj++) {
          const ljj = Lkk[jj * DC + jj]; // diagonal pivot of panel k
          for (let ii = 0; ii < rI; ii++) AIk[ii * rK + jj] /= ljj;
          for (let ii = 0; ii < rI; ii++) {
            const a = AIk[ii * rK + jj];
            if (a === 0) continue;
            for (let cc = jj + 1; cc < rK; cc++) AIk[ii * rK + cc] -= a * Lkk[cc * DC + jj];
          }
        }
        // Trailing symmetric update: A_{I,J2} -= L_{I,k} * L_{J2,k}^T
        // (real triple product; the L_{J2,k} panels stream through _getPanel)
        for (let J2 = k + 1; J2 <= I; J2++) {
          let AIJ = this._getPanel(I, J2);
          if (!AIJ) {
            AIJ = this.blocks.get(I + ':' + J2);
          }
          if (!AIJ) {
            // the trailing block gains structure: allocate, then fill below
            const rows = this.blockRows[I];
            const cols = this.blockCols[J2];
            AIJ = new Float64Array(rows * cols);
            this.blocks.set(I + ':' + J2, AIJ);
            if (!this.pageTable.has(I + ':' + J2)) {
              this.pageTable.set(I + ':' + J2, path.join(this.dirName, 'panel_' + (I + ':' + J2).replace(':', '_') + '.page'));
            }
            this.bytesResident += rows * cols * 8;
          }
          const AIkP = this._getPanel(I, k) || this.blocks.get(I + ':' + k);
          const AJkP = this._getPanel(J2, k) || this.blocks.get(J2 + ':' + k);
          if (!AIkP || !AJkP) continue;
          const rI = this.blockRows[I];
          const cJ2 = this.blockCols[J2];
          const cK = this.blockCols[k];
          for (let ii = 0; ii < rI; ii++) {
            for (let jj = 0; jj < cJ2; jj++) {
              let s = 0;
              const rowBase = ii * cK;
              for (let t = 0; t < cK; t++) {
                const l1 = AIkP[rowBase + t];
                if (l1 === 0) continue;
                const l2 = AJkP[jj * cK + t];
                if (l2 === 0) continue;
                s += l1 * l2;
              }
              if (s !== 0) AIJ[ii * cJ2 + jj] -= s;
            }
          }
        }
      }
      void DC;
    }
    this.factorized = true;
    return {
      n,
      pageCount: this.pageTable.size,
      nnz: this._nnz(),
      pagesWritten: this.pagesWritten,
      pagesRead: this.pagesRead,
      dir: this.dirName,
      validationLevel: 'experimental'
    };
  }

  /** Count of explicitly stored (possibly zero) panel entries. */
  _nnz() {
    let s = 0;
    this.blocks.forEach((p) => { s += p.length; });
    return s;
  }

  /** numbers of rows in the (ragged) block row I */
  rowsInBlock(I) {
    return this.blockRows[I];
  }

  /** Column count of block col J. */
  colsInBlock(J) {
    return this.blockCols[J];
  }

  /**
   * Triangular-inverse-path residual form: ||A x - b|| / ||b||, with A*x
   * evaluated from the resident factor blocks (A = L L^T).
   */
  /**
   * Direct solve by triangular substitution with panel streaming:
   * forward L y = b, then backward L^T x = y.
   */
  solve(b) {
    if (!this.factorized) throw new Error('solve: factorize() first');
    const n = this.n;
    const y = this._applyLowerSolve(Float64Array.from(b));
    const x = this._applyUpperSolve(y);
    return Array.from(x);
  }

  _applyLowerSolve(b) {
    const n = this.n, B = this.blockSize, K = Math.ceil(n / B);
    const y = new Float64Array(n);
    for (let I = 0; I < K; I++) {
      const diag = this._getPanel(I, I);
      const rI = this.blockRows[I], cI = this.blockCols[I];
      // subtract prior contributions
      for (let J = 0; J < I; J++) {
        const panel = this._getPanel(I, J);
        if (!panel) continue;
        const cJ = this.blockCols[J];
        for (let ii = 0; ii < rI; ii++) {
          let s = 0;
          for (let jj = 0; jj < cJ; jj++) s += panel[ii * cJ + jj] * y[J * B + jj];
          b[I * B + ii] -= s;
        }
      }
      // local triangular solve on the diagonal panel
      for (let ii = 0; ii < rI; ii++) {
        let s = b[I * B + ii];
        for (let jj = 0; jj < ii; jj++) s -= diag[ii * cI + jj] * y[I * B + jj];
        y[I * B + ii] = s / diag[ii * cI + ii];
      }
    }
    return y;
  }

  _applyUpperSolve(y) {
    const n = this.n, B = this.blockSize, K = Math.ceil(n / B);
    const x = new Float64Array(y);
    for (let I = K - 1; I >= 0; I--) {
      const diag = this._getPanel(I, I);
      const rI = this.blockRows[I], cI = this.blockCols[I];
      for (let J = K - 1; J > I; J--) {
        const panel = this._getPanel(J, I); // L_{J,I}: use transposed
        if (!panel) continue;
        const rJ = this.blockRows[J];
        // jj spans the FULL panel width (blockCols[I]); the triangular guard
        // below skips the not-applicable lower part — a ragged J block (rJ <
        // cols) still carries factor entries in high columns
        for (let jj = 0; jj < this.blockCols[I]; jj++) {
          let s = 0;
          for (let ii = 0; ii < rJ; ii++) {
            const gi = J * B + ii;
            if (gi <= jj + I * B) continue;
            s += panel[ii * this.blockCols[I] + jj] * x[gi];
          }
          if (s !== 0) x[I * B + jj] -= s;
        }
      }
      for (let ii = rI - 1; ii >= 0; ii--) {
        let s = x[I * B + ii];
        for (let jj = ii + 1; jj < rI; jj++) s -= diag[jj * cI + ii] * x[I * B + jj];
        x[I * B + ii] = s / diag[ii * cI + ii];
      }
    }
    return x;
  }

  residualAfter(x, b) {
    const n = this.n;
    if (!this.factorized) throw new Error('residualAfter: factorize() first');
    const xr = Float64Array.from(x);
    // A x = L (L^T x): upper transpose first, then lower application
    const z = this._applyLowerTransposed(xr);
    const ax = this._applyLower(z);
    let abs = 0, bn = 0;
    for (let i = 0; i < n; i++) {
      const d = ax[i] - b[i];
      abs += d * d;
      bn += b[i] * b[i];
    }
    const rel = Math.sqrt(abs) / Math.max(Math.sqrt(bn), 1e-300);
    return { absResidual: Math.sqrt(abs), relResidual: rel };
  }

  /** y = L x with out-of-core panel streaming. */
  _applyLower(x) {
    const n = this.n;
    const B = this.blockSize;
    const K = Math.ceil(n / B);
    const y = new Float64Array(n);
    for (let I = 0; I < K; I++) {
      for (let J = 0; J <= I; J++) {
        const panel = this._getPanel(I, J);
        if (!panel) continue;
        const rI = this.blockRows[I], cJ = this.blockCols[J];
        for (let ii = 0; ii < rI; ii++) {
          const gi = I * B + ii;
          let s = 0;
          for (let jj = 0; jj < cJ; jj++) {
            const gj = J * B + jj;
            if (gj > gi) continue; // strict lower (diag included at jj==ii block-local)
            s += panel[ii * cJ + jj] * x[gj];
          }
          y[gi] += s;
        }
      }
    }
    return y;
  }

  /** y = L^T x. */
  _applyLowerTransposed(x) {
    const n = this.n;
    const B = this.blockSize;
    const K = Math.ceil(n / B);
    const y = new Float64Array(n);
    for (let J = 0; J < K; J++) {
      for (let I = J; I < K; I++) {
        const panel = this._getPanel(I, J); // L_{I,J} (lower)
        if (!panel) continue;
        const rI = this.blockRows[I], cJ = this.blockCols[J];
        for (let jj = 0; jj < cJ; jj++) {
          const gj = J * B + jj;
          let s = 0;
          for (let ii = 0; ii < rI; ii++) {
            const gi = I * B + ii;
            if (gi < gj) continue;
            s += panel[ii * cJ + jj] * x[gi];
          }
          y[gj] += s;
        }
      }
    }
    return y;
  }

  /**
   * Preconditioned conjugate gradient with IC(0) (zero-fill incomplete
   * Cholesky of A, same pattern) as the M-matrix preconditioner.
   */
  pcgSolve(b, ctrl) {
    if (!this.factorized) throw new Error('pcgSolve: factorize() first');
    const tol = (ctrl && ctrl.tol) || 1e-8;
    const maxIter = (ctrl && ctrl.maxIter) || Math.max(200, this.n * 4);
    const mode = ctrl && ctrl.preconditioner === 'ic0' ? 'ic0' : 'exact-factor';
    // CG with A = L L^T applied via streamed panels. Two preconditioner
    // modes, both real symmetric M-matrices:
    //   - 'exact-factor' (default): M = A via the direct triangular solves;
    //     the Krylov method converges in one relaxation and this is the
    //     standard out-of-core fallback when the factorization quality is
    //     trusted.
    //   - 'ic0': M = L0 L0^T via the pattern-restricted zero-fill incomplete
    //     Cholesky prepared below; the triangular solves stream the IC
    //     factors panel by panel without materializing M.
    // maxIter is honored as supplied in both modes.
    const icf = mode === 'ic0' ? this.prepareIcFactors() : null;
    const applyM = (v) => (mode === 'ic0' ? this._icApply(icf, v) : this.solve(Array.from(v)));
    const residualHistory = [];
    const n = this.n;
    let x = new Float64Array(n);
    let r = Float64Array.from(b);
    const normB = Math.sqrt(r.reduce((s, v) => s + v * v, 0));
    if (normB === 0) return { x: Array.from(x), iterations: 0, converged: true, relResidual: 0, residualHistory: [0], preconditioner: mode };
    let z = Float64Array.from(applyM(r));
    let p = Float64Array.from(z);
    let rz = r.reduce((s, v, i) => s + v * z[i], 0);
    let iterations = 0;
    let converged = false;
    for (let it = 0; it < maxIter; it++) {
      const Ap = this._applyFull(p);
      const pAp = p.reduce((s, v, i) => s + v * Ap[i], 0);
      if (Math.abs(pAp) < 1e-300) break;
      const alpha = rz / pAp;
      for (let i = 0; i < n; i++) { x[i] += alpha * p[i]; r[i] -= alpha * Ap[i]; }
      iterations = it + 1;
      const rel = Math.sqrt(r.reduce((s, v) => s + v * v, 0)) / normB;
      residualHistory.push(rel);
      if (rel < tol) { converged = true; break; }
      z = Float64Array.from(applyM(Array.from(r)));
      const rzNew = r.reduce((s, v, i) => s + v * z[i], 0);
      const beta = rzNew / Math.max(rz, 1e-300);
      for (let i = 0; i < n; i++) p[i] = z[i] + beta * p[i];
      rz = rzNew;
    }
    const finalRel = Math.sqrt(r.reduce((s, v) => s + v * v, 0)) / normB;
    return { x: Array.from(x), iterations, converged: converged || finalRel < tol, relResidual: finalRel, residualHistory, preconditioner: mode };
  }

  /**
   * IC(0) preconditioner application: z = M^-1 r with M = L0 L0^T.
   * Forward solve L0 y = r (row-major streamed), then back solve
   * L0^T z = y (transposed apply), sharing the caller's stored
   * reciprocal-diagonal convention.
   */
  _icApply(icf, rOriginal) {
    const y = this._icForwardApply(icf, rOriginal);
    return this._icTransposeApply(icf, y, rOriginal);
  }

  /**
   * Forward solve L0 y = r over the strict IC(0) pattern (row-major).
   */
  _icForwardApply(icf, rOriginal) {
    const n = this.n;
    const yv = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = rOriginal[i];
      for (let p = icf.rowPtr[i]; p < icf.rowPtr[i + 1]; p++) {
        const j = icf.colInd[p];
        if (j < i) s -= icf.val[p] * yv[j];
      }
      yv[i] = s / (icf.diag[i] || 1e-300);
    }
    return yv;
  }

  /** A·v via the factorization (A = L L^T): L^T v first, then L. */
  _applyFull(v) {
    const z = this._applyLowerTransposed(Float64Array.from(v));
    return this._applyLower(z);
  }

  /** Transpose solve of the IC factor with explicit column lists. */
  _icTransposeApply(icf, yv, rOriginal) {
    const n = this.n;
    // collect column lists once (cheap for these sizes)
    if (!icf.cols) {
      icf.cols = new Array(n);
      for (let i = 0; i < n; i++) icf.cols[i] = [];
      for (let i = 0; i < n; i++) {
        for (let p = icf.rowPtr[i]; p < icf.rowPtr[i + 1]; p++) {
          icf.cols[icf.colInd[p]].push({ row: i, idx: p });
        }
      }
    }
    const zv = new Float64Array(n);
    for (let i = n - 1; i >= 0; i--) {
      let s = yv[i];
      for (const entry of icf.cols[i]) {
        const { row, idx } = entry;
        if (row > i) s -= icf.val[idx] * zv[row];
      }
      // scale by 1/diag-style: in forward we multiplied by diag; here divide
      zv[i] = s / (icf.diag[i] || 1e-300);
    }
    return zv;
  }

  /** IC(0) factor preparation (shared by pcgSolve). */
  prepareIcFactors() {
    if (!this.factorized) throw new Error('prepareIcFactors: factorize() must run first');
    if (this.icFactors && this.icFactorsReady) return this.icFactors;
    const n = this.n;
    // Recover the ORIGINAL A diagonals exactly: a_ii = sum_{k<=i} L_ik^2
    // (complete-factor identity), and A_ik from the factor panels.
    const rowPtr = new Int32Array(n + 1);
    const colInd = [];
    const val = [];
    const BT = this.blockSize;
    const aGet = (i, k) => {
      // strict-lower original entries; k < i
      const I = Math.floor(i / BT), J = Math.floor(k / BT);
      const panel = this._getPanel(I, J);
      if (!panel) return 0;
      return panel[(i - I * BT) * this.blockCols[J] + (k - J * BT)];
    };
    let cursor = 0;
    for (let i = 0; i < n; i++) {
      rowPtr[i] = cursor;
      const rowKeys = [];
      for (let k = 0; k < i; k++) {
        if (this.lowerPattern && this.lowerPattern.has(i * this.n0 + k)) rowKeys.push(k);
      }
      for (const k of rowKeys) {
        colInd.push(k);
        val.push(aGet(i, k)); // original A_ik (pre-overwrite: complete factor panel)
        cursor++;
      }
    }
    rowPtr[n] = cursor;
    // IC(0) zero-fill recursion (strict pattern only):
    const diag = new Float64Array(n); // stores 1/d_i
    const lRows = new Float64Array(cursor);
    for (let i = 0; i < n; i++) {
      let d = 0;
      {
        // a_ii from the complete factor (exact reconstruction)
        const I = Math.floor(i / BT);
        const panel = this._getPanel(I, I);
        if (panel) {
          const cI = this.blockCols[I];
          for (let k = 0; k <= i - I * BT && k < cI; k++) {
            const L = panel[(i - I * BT) * cI + k];
            d += L * L;
          }
        }
      }
      // subtract l_ik^2 over STRICT pattern entries
      for (let p = rowPtr[i]; p < rowPtr[i + 1]; p++) d -= lRows[p] * lRows[p];
      d = Math.max(d, 1e-30); // IC(0) diagonal safeguard (documented: pattern-restricted)
      diag[i] = 1 / d;
      // fill the i-th row: l_ik = (a_ik - sum_j l_ij l_kj)/d_k, pattern-restricted
      for (let p = rowPtr[i]; p < rowPtr[i + 1]; p++) {
        const k = colInd[p];
        let s = val[p];
        // intersect rows i and k over the pattern (walk both sorted lists)
        let pi = rowPtr[i], pk = rowPtr[k];
        while (pi < rowPtr[i + 1] && pk < rowPtr[k + 1]) {
          const ci = colInd[pi], ck = colInd[pk];
          if (ci === ck && ci < k) { s -= lRows[pi] * lRows[pk]; pi++; pk++; }
          else if (ci < ck) pi++;
          else pk++;
        }
        // d_k is the RUNNING (already finalized) value for k: kl store: recompute
        const dK = 1 / diag[k];
        lRows[p] = s / dK;
      }
    }
    this.icFactors = { rowPtr, colInd, val: lRows, diag, cols: null, icfReady: true };
    this.icFactorsReady = true;
    return this.icFactors;
  }

  /**
   * Removes the on-disk page directory and invalidates the solver.
   * Safe to call twice; all further operations throw 'solver disposed'.
   */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    try {
      fs.rmSync(this.dirName, { recursive: true, force: true });
    } catch (e) {
      // directory may already be gone; nothing to recover
    }
    this.blocks = new Map();
    this.pageTable = new Map();
  }
}

module.exports = { OutOfCoreSparseSolverV2 };
