'use strict';

/**
 * Experimental 10-stage image signal processor (ISP) chain for a raw Bayer frame.
 *
 * Pipeline order:
 *   1. BLC        per-CFA-channel optical black clamp.
 *   2. LSC        lens shading correction: 2D radial polynomial gains
 *                 (1 + k2*r^2 + k4*r^4, 4th order optional) plus optional
 *                 mesh-bilinear gains, either from a provided flat-field
 *                 reference, a provided gain mesh, or analytic defaults.
 *   3. DPC        5x5 local-median defect pixel correction.
 *   4. Demosaic   Malvar-He-Cutler 5x5 gradient-corrected kernels (alpha=1/2,
 *                 beta=5/8, gamma=3/4) convolved directly with the raw CFA
 *                 mosaic; bilinear fallback at borders.
 *   5. 3A         AE (256-bin histogram, suggested exposure targeting mean 0.42),
 *                 AF (Tenengrad Sobel gx^2 + gy^2 sum), AWB (gray-world gains).
 *   6. CCM        3x3 color correction matrix to sRGB primaries.
 *   7. Gamma      2.2 power with a 1024-entry piecewise-linear LUT.
 *   8. NR         separable bilateral filter (5x5 max, sigmaS / sigmaR) with an
 *                 optional temporal IIR accumulation (alpha).
 *   9. Sharpen    Laplacian unsharp masking with noise coring (deadband).
 *  10. Format     YUV422 BT.601 (YUY2 interleave), YUV420 (2x2 average, planar),
 *                 and RAW12 bit packing (2 pixels per 3 bytes, little-endian).
 *
 * All computations are deterministic (no random sources). Results are numeric
 * studies only and do not model any specific sensor; treat outputs as
 * validationLevel 'experimental'.
 */

const CFA_PATTERNS = {
  RGGB: ['R', 'Gr', 'Gb', 'B'],
  BGGR: ['B', 'Gb', 'Gr', 'R'],
  GRBG: ['Gr', 'R', 'B', 'Gb'],
  GBRG: ['Gb', 'B', 'R', 'Gr'],
};

// Malvar-He-Cutler (ICASSP 2004, "High-Quality Linear Interpolation for
// Demosaicing of Bayer-Patterned Color Images") 5x5 gradient-correction
// kernels. All kernels carry an implicit divisor of 8. Each entry is an
// array of 5 row arrays. Per the published method each kernel is convolved
// DIRECTLY with the raw CFA mosaic (every tap reads whatever color is
// sampled at that position); the bilinear base is welded into the same-color
// weights, so each published kernel's weights sum to 8 and a flat frame
// passes through bit-exactly.
// Index 0: legacy G-at-a-solid-site entry kept for API compatibility (center
//          weight 5, weight sum 13). The published alpha = 1/2 kernel has
//          center weight 4 (MALVAR_G_AT_SOLID_KERNEL below) and is what
//          _stageDemosaic applies at solid sites.
// Index 1: solid at a green site whose row carries it: R at green in R rows
//          and B at green in B rows (published; weight sum 8).
// Index 2: solid at a green site whose column carries it: transposed form of
//          index 1 (published, with the +4 axial weights; weight sum 8).
// Index 3: solid at the opposite solid site: R at B, B at R (published; sum 8).
const MALVAR_HE_CUTLER_KERNELS = [
  [
    // Legacy G-at-solid entry (weight sum 13): NOT applied by _stageDemosaic.
    // The published alpha = 1/2 kernel is MALVAR_G_AT_SOLID_KERNEL below.
    [0, 0, -1, 0, 0],
    [0, 0, 2, 0, 0],
    [-1, 4, 5, 4, -1],
    [0, 0, 2, 0, 0],
    [0, 0, -1, 0, 0],
  ],
  [
    [0, 0, 0.5, 0, 0],
    [0, -1, 0, -1, 0],
    [-1, 4, 5, 4, -1],
    [0, -1, 0, -1, 0],
    [0, 0, 0.5, 0, 0],
  ],
  [
    // Solid at a green site whose column carries it (R at green in B rows /
    // B at green in R rows): transposed index-1 form, published weights
    // (axial +/-1 taps carry the +4/+4 bilinear base; weight sum 8).
    [0, 0, -1, 0, 0],
    [0, -1, 4, -1, 0],
    [0.5, 0, 5, 0, 0.5],
    [0, -1, 4, -1, 0],
    [0, 0, -1, 0, 0],
  ],
  [
    [0, 0, -1.5, 0, 0],
    [0, 2, 0, 2, 0],
    [-1.5, 0, 6, 0, -1.5],
    [0, 2, 0, 2, 0],
    [0, 0, -1.5, 0, 0],
  ],
];

const K_INDEX_G_AT_SOLID = 0;
const K_INDEX_R_AT_G_ROW = 1;
const K_INDEX_R_AT_G_COL = 2;
const K_INDEX_SOLID_AT_SOLID = 3;

// Published Malvar-He-Cutler "G at a red/blue site" kernel (ICASSP 2004
// eqs. (2)-(3), alpha = 1/2; Getreuer, IPOL 2011, dmmalvar.c). Implicit
// divisor of 8: the estimate at a solid site is (1/8) * (2*(four cross G
// samples) + 4*R_or_B(center) - sum of R/B at the four axis +/-2 taps),
// convolved directly with the raw CFA. Weights sum to 8: flat-gray exact.
const MALVAR_G_AT_SOLID_KERNEL = [
  [0, 0, -1, 0, 0],
  [0, 0, 2, 0, 0],
  [-1, 2, 4, 2, -1],
  [0, 0, 2, 0, 0],
  [0, 0, -1, 0, 0],
];

// Default sensor-to-sRGB correction matrix (rows sum to 1.0).
const DEFAULT_CCM = [
  [1.8, -0.5, -0.3],
  [-0.25, 1.7, -0.45],
  [-0.1, -0.4, 1.5],
];

const COARSER = { R: 'R', Gr: 'G', Gb: 'G', B: 'B' };

function requireFinite(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number.`);
  }
  return value;
}

function requirePositive(value, label) {
  requireFinite(value, label);
  if (value <= 0) throw new RangeError(`${label} must be greater than zero.`);
  return value;
}

function requireRange(value, low, high, label) {
  requireFinite(value, label);
  if (value < low || value > high) {
    throw new RangeError(`${label} must be within [${low}, ${high}].`);
  }
  return value;
}


/** Millisecond clock: performance.now when available, Date.now otherwise. */
function nowMs() {
  if (typeof performance !== 'undefined' && performance && performance.now) {
    return performance.now();
  }
  return Date.now();
}

/**
 * In-place insertion sort of a 25-element Float64Array (ascending).
 */
function sort25(buf, n) {
  for (let i = 1; i < n; i++) {
    const v = buf[i];
    let j = i - 1;
    while (j >= 0 && buf[j] > v) {
      buf[j + 1] = buf[j];
      j--;
    }
    buf[j + 1] = v;
  }
  return buf[n >> 1];
}

class HardwareIspPipeline {
  /**
   * @param {Object} [options]
   * @param {number} [options.rows=64] - Frame height (even, supports YUV420 subsampling).
   * @param {number} [options.cols=64] - Frame width (even, supports YUV422 / RAW12 packing).
   * @param {number} [options.bitDepth=12] - Sensor code width (8..16).
   * @param {string} [options.pattern='RGGB'] - Bayer CFA layout.
   */
  constructor(options = {}) {
    const opts = options || {};
    if (typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('HardwareIspPipeline options must be an object.');
    }
    const rows = opts.rows === undefined ? 64 : opts.rows;
    const cols = opts.cols === undefined ? 64 : opts.cols;
    const bitDepth = opts.bitDepth === undefined ? 12 : opts.bitDepth;
    const pattern = opts.pattern === undefined ? 'RGGB' : opts.pattern;

    requirePositive(rows, 'rows');
    requirePositive(cols, 'cols');
    if (!Number.isInteger(rows) || !Number.isInteger(cols)) {
      throw new TypeError('rows and cols must be integers.');
    }
    if (rows % 2 !== 0 || cols % 2 !== 0) {
      throw new RangeError('rows and cols must be even for YUV422/YUV420 formatting.');
    }
    requirePositive(bitDepth, 'bitDepth');
    if (!Number.isInteger(bitDepth) || bitDepth < 8 || bitDepth > 16) {
      throw new RangeError('bitDepth must be an integer in [8, 16].');
    }
    if (typeof pattern !== 'string' || !CFA_PATTERNS[pattern.toUpperCase()]) {
      throw new TypeError(`Unsupported Bayer pattern "${pattern}".`);
    }
    this.rows = rows;
    this.cols = cols;
    this.bitDepth = bitDepth;
    this.maxCode = Math.pow(2, bitDepth) - 1;
    this.pattern = pattern.toUpperCase();
    this._cfaTable = CFA_PATTERNS[this.pattern];
    this._gammaLut = HardwareIspPipeline.buildGammaLut(2.2);
    this._resetTemporal();
  }

  /** Clears temporal IIR accumulation state and frame counter. */
  reset() {
    this._resetTemporal();
  }

  _resetTemporal() {
    this._temporalAcc = null;
    this._frameIndex = 0;
  }

  /** Bayer coarse channel ('R' | 'G' | 'B') at a pixel site. */
  _coarseAt(r, c) {
    return COARSER[this._cfaTable[(r % 2) * 2 + (c % 2)]];
  }

  /** Bayer CFA label ('R' | 'Gr' | 'Gb' | 'B') at a pixel site. */
  _cfaAt(r, c) {
    return this._cfaTable[(r % 2) * 2 + (c % 2)];
  }

  /**
   * Runs the full 10-stage chain over one raw Bayer frame.
   *
   * @param {Object} request
   * @param {number[][]} request.rawBayer - 2D raw sensor frame [rows][cols] in DN.
   * @param {Object|number[]} [request.blcOffsetsPerChannel] - Optical black offsets
   *   as {R,Gr,Gb,B}, {R,G,B}, or a 4-array in CFA row-major order. Default zeros.
   * @param {Object} [request.lscMesh] - Optional gain mesh:
   *   {gains: number[][]} single-grid, or {channels: {R,Gr,Gb,B: number[][]}}.
   * @param {number[][]} [request.flatField] - Optional raw flat-field reference
   *   frame used to derive per-channel mesh gains.
   * @param {Object|boolean} [request.lscRadial] - {k2, k4} radial polynomial
   *   coefficients; false disables radial gains entirely.
   * @param {number[][]} [request.ccm] - 3x3 sensor-to-sRGB correction matrix.
   * @param {number} [request.gamma=2.2] - Display gamma exponent.
   * @param {number} [request.dpcThresholdDn=64] - Defect-pixel threshold (DN).
   * @param {number} [request.nrSigmaS=1.0] - Bilateral spatial sigma (pixels).
   * @param {number} [request.nrSigmaR=0.06] - Bilateral range sigma (display units).
   * @param {number} [request.temporalAlpha] - Temporal IIR weight; undefined/0 disables.
   * @param {number} [request.sharpenAmount=0.35] - Unsharp gain.
   * @param {number} [request.coreThreshold=0.02] - Noise coring deadband (display units).
   * @param {number} [request.aeTargetMean=0.42] - AE target mean (linear, 0..1).
   * @returns {Object} {yuv422, yuv420, rgb, packedRaw12, stages, stats}
   */
  processFrame(request = {}) {
    const opts = request || {};
    if (typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('processFrame expects an options object.');
    }
    const raw = opts.rawBayer;
    if (!Array.isArray(raw) || raw.length !== this.rows) {
      throw new TypeError(`rawBayer must be a 2D array with ${this.rows} rows.`);
    }
    for (let r = 0; r < this.rows; r++) {
      const row = raw[r];
      if (!Array.isArray(row) || row.length !== this.cols) {
        throw new TypeError(`rawBayer row ${r} must contain ${this.cols} numbers.`);
      }
    }

    const blcOffsets = this._normalizeBlcOffsets(opts.blcOffsetsPerChannel);
    const gamma = opts.gamma === undefined ? 2.2 : requirePositive(opts.gamma, 'gamma');
    const nrSigmaS = opts.nrSigmaS === undefined ? 1.0 : requirePositive(opts.nrSigmaS, 'nrSigmaS');
    const nrSigmaR = opts.nrSigmaR === undefined ? 0.06 : requirePositive(opts.nrSigmaR, 'nrSigmaR');
    const sharpenAmount = opts.sharpenAmount === undefined ? 0.35 : requireFinite(opts.sharpenAmount, 'sharpenAmount');
    const coreThreshold = opts.coreThreshold === undefined ? 0.02 : requireRange(opts.coreThreshold, 0, 1, 'coreThreshold');
    const dpcThresholdDn = opts.dpcThresholdDn === undefined ? 64 : requireRange(opts.dpcThresholdDn, 1, this.maxCode, 'dpcThresholdDn');
    const aeTargetMean = opts.aeTargetMean === undefined ? 0.42 : requireRange(opts.aeTargetMean, 0.05, 0.9, 'aeTargetMean');
    let temporalAlpha = 0;
    if (opts.temporalAlpha !== undefined && opts.temporalAlpha !== null) {
      temporalAlpha = requireRange(opts.temporalAlpha, 0, 1, 'temporalAlpha');
    }

    const timings = {};
    const t0 = nowMs();

    // ---- Stage 1: BLC -------------------------------------------------------
    let t = nowMs();
    const blcResult = this._stageBlc(raw, blcOffsets);
    timings.blc = nowMs() - t;

    // ---- Stage 2: LSC -------------------------------------------------------
    t = nowMs();
    const lscResult = this._stageLsc(blcResult.out, opts);
    timings.lsc = nowMs() - t;

    // ---- Stage 3: DPC -------------------------------------------------------
    t = nowMs();
    const dpcResult = this._stageDpc(lscResult.out, dpcThresholdDn);
    timings.dpc = nowMs() - t;

    // ---- Stage 4: Demosaic --------------------------------------------------
    t = nowMs();
    const rgbLinear = this._stageDemosaic(dpcResult.out); // Float64Array rows*cols*3 in [0,1]
    timings.demosaic = nowMs() - t;

    // ---- Stage 5: 3A --------------------------------------------------------
    t = nowMs();
    const threeA = this._stage3A(rgbLinear, aeTargetMean);
    timings.threeA = nowMs() - t;

    // Apply gray-world gains to the linear RGB before the CCM (standard order).
    const gR = threeA.awbGains.r;
    const gB = threeA.awbGains.b;
    const n = this.rows * this.cols;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      rgbLinear[o] = Math.min(1, rgbLinear[o] * gR);
      rgbLinear[o + 2] = Math.min(1, rgbLinear[o + 2] * gB);
    }

    // ---- Stage 6: CCM -------------------------------------------------------
    t = nowMs();
    const ccmMatrix = this._resolveCcm(opts.ccm);
    const ccmOut = this._stageCcm(rgbLinear, ccmMatrix);
    timings.ccm = nowMs() - t;

    // ---- Stage 7: Gamma -----------------------------------------------------
    t = nowMs();
    this._gammaLut = HardwareIspPipeline.buildGammaLut(gamma);
    const gammaOut = this._stageGamma(ccmOut);
    timings.gamma = nowMs() - t;

    // ---- Stage 8: NR (separable bilateral + optional temporal IIR) ----------
    t = nowMs();
    const nrOut = this._stageBilateral(gammaOut, nrSigmaS, nrSigmaR);
    let temporalAccumulated = false;
    if (temporalAlpha > 0) {
      temporalAccumulated = true;
      if (this._temporalAcc && this._temporalAcc.length === nrOut.length) {
        const acc = this._temporalAcc;
        for (let i = 0; i < acc.length; i++) {
          acc[i] = temporalAlpha * acc[i] + (1 - temporalAlpha) * nrOut[i];
        }
      } else {
        this._temporalAcc = Float64Array.from(nrOut);
      }
    }
    const nrFinal = temporalAccumulated ? this._temporalAcc : nrOut;
    timings.noiseReduction = nowMs() - t;

    // ---- Stage 9: Sharpen ---------------------------------------------------
    t = nowMs();
    const sharpenOut = this._stageSharpen(nrFinal, sharpenAmount, coreThreshold);
    timings.sharpen = nowMs() - t;

    // ---- Stage 10: Format ---------------------------------------------------
    t = nowMs();
    const yuv422 = this._packYuv422(sharpenOut);
    const yuv420 = this._packYuv420(sharpenOut);
    const packedRaw12 = this._packRaw12(blcResult.out);
    const rgb = new Uint8ClampedArray(n * 3);
    for (let i = 0; i < n; i++) {
      rgb[i * 3] = Math.round(sharpenOut[i * 3] * 255);
      rgb[i * 3 + 1] = Math.round(sharpenOut[i * 3 + 1] * 255);
      rgb[i * 3 + 2] = Math.round(sharpenOut[i * 3 + 2] * 255);
    }
    timings.format = nowMs() - t;
    const totalMs = nowMs() - t0;
    this._frameIndex += 1;

    // Post-gamma mean luma for stats.
    let meanPost = 0;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      meanPost += 0.299 * sharpenOut[o] + 0.587 * sharpenOut[o + 1] + 0.114 * sharpenOut[o + 2];
    }
    meanPost /= n;

    const stages = {
      blc: blcResult.info,
      lsc: lscResult.info,
      dpc: dpcResult.info,
      demosaic: { method: 'malvar-he-cutler-5x5', borderMethod: 'bilinear' },
      threeA,
      ccm: { matrix: ccmMatrix },
      gamma: { gamma, lutEntries: 1024 },
      noiseReduction: {
        sigmaS: nrSigmaS,
        sigmaR: nrSigmaR,
        temporalAlpha,
        temporalAccumulated,
        energyBefore: nrOut.energyBefore,
        energyAfter: nrOut.energyAfter,
      },
      sharpen: sharpenOut.info,
      format: {
        yuv422: { bytes: yuv422.length, interleave: 'YUY2', standard: 'BT.601 limited' },
        yuv420: {
          yBytes: yuv420.y.length,
          uBytes: yuv420.u.length,
          vBytes: yuv420.v.length,
          chromaSampling: '2x2 average',
        },
        raw12: { bytes: packedRaw12.length, packing: '2 pixels / 3 bytes little-endian', source: 'post-BLC' },
      },
    };

    const stats = {
      frameIndex: this._frameIndex - 1,
      rows: this.rows,
      cols: this.cols,
      bitDepth: this.bitDepth,
      pattern: this.pattern,
      aeMeanLinear: threeA.aeMeanLinear,
      aeSuggestedExposure: threeA.aeSuggestedExposure,
      afTenengrad: threeA.afTenengrad,
      awbGains: threeA.awbGains,
      meanLumaLinear: threeA.aeMeanLinear,
      meanLumaPostGamma: meanPost,
      dpcDefects: dpcResult.info.defectCount,
      gammaLutEntries: 1024,
      perStageMs: timings,
      totalMs,
      validationLevel: 'experimental',
    };

    return { yuv422, yuv420, rgb, packedRaw12, stages, stats };
  }

  // ---------------------------------------------------------------------------
  // Stage 1: black level correction
  // ---------------------------------------------------------------------------
  _normalizeBlcOffsets(input) {
    const out = { R: 0, Gr: 0, Gb: 0, B: 0 };
    if (input === undefined || input === null) return out;
    if (Array.isArray(input)) {
      if (input.length !== 4) {
        throw new TypeError('blcOffsetsPerChannel array form must have 4 entries [R, Gr, Gb, B].');
      }
      out.R = requireFinite(input[0], 'blcOffsets[R]');
      out.Gr = requireFinite(input[1], 'blcOffsets[Gr]');
      out.Gb = requireFinite(input[2], 'blcOffsets[Gb]');
      out.B = requireFinite(input[3], 'blcOffsets[B]');
      return out;
    }
    if (typeof input !== 'object') {
      throw new TypeError('blcOffsetsPerChannel must be an object or array.');
    }
    if (input.G !== undefined) {
      const g = requireFinite(input.G, 'blcOffsets.G');
      out.R = requireFinite(input.R === undefined ? 0 : input.R, 'blcOffsets.R');
      out.Gr = g;
      out.Gb = g;
      out.B = requireFinite(input.B === undefined ? 0 : input.B, 'blcOffsets.B');
      return out;
    }
    for (const key of ['R', 'Gr', 'Gb', 'B']) {
      if (input[key] !== undefined) out[key] = requireFinite(input[key], `blcOffsets.${key}`);
    }
    return out;
  }

  _stageBlc(raw, offsets) {
    const rows = this.rows;
    const cols = this.cols;
    const out = new Float64Array(rows * cols);
    const meanBefore = { R: 0, Gr: 0, Gb: 0, B: 0 };
    const meanAfter = { R: 0, Gr: 0, Gb: 0, B: 0 };
    const count = { R: 0, Gr: 0, Gb: 0, B: 0 };
    let clipped = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const key = this._cfaAt(r, c);
        const v = requireFinite(raw[r][c], `rawBayer[${r}][${c}]`);
        meanBefore[key] += v;
        count[key] += 1;
        let corrected = v - offsets[key];
        if (corrected < 0) {
          corrected = 0;
          clipped += 1;
        } else if (corrected > this.maxCode) {
          corrected = this.maxCode;
          clipped += 1;
        }
        out[r * cols + c] = corrected;
        meanAfter[key] += corrected;
      }
    }
    const n = rows * cols;
    const meanB = {};
    const meanA = {};
    for (const key of ['R', 'Gr', 'Gb', 'B']) {
      meanB[key] = count[key] ? meanBefore[key] / count[key] : 0;
      meanA[key] = count[key] ? meanAfter[key] / count[key] : 0;
    }
    return {
      out,
      info: {
        offsetsPerChannel: { ...offsets },
        meanPerChannelBeforeDn: meanB,
        meanPerChannelAfterDn: meanA,
        clippedFraction: clipped / n,
      },
      meanBefore: meanB,
    };
  }

  // ---------------------------------------------------------------------------
  // Stage 2: lens shading correction
  // ---------------------------------------------------------------------------
  _stageLsc(blcRaw, opts) {
    const rows = this.rows;
    const cols = this.cols;
    const out = new Float64Array(rows * cols);

    let radial = { k2: 0.12, k4: 0.03 };
    if (opts.lscRadial === false) {
      radial = { k2: 0, k4: 0 };
    } else if (opts.lscRadial && typeof opts.lscRadial === 'object') {
      radial = {
        k2: requireFinite(opts.lscRadial.k2 === undefined ? 0.12 : opts.lscRadial.k2, 'lscRadial.k2'),
        k4: requireFinite(opts.lscRadial.k4 === undefined ? 0.03 : opts.lscRadial.k4, 'lscRadial.k4'),
      };
    }

    let mesh = null;
    let meshSource = 'none';
    if (opts.lscMesh) {
      mesh = this._normalizeLscMesh(opts.lscMesh);
      meshSource = 'provided-mesh';
    } else if (opts.flatField) {
      mesh = this._buildMeshFromFlatField(opts.flatField);
      meshSource = 'flat-field-mesh';
    }

    const cx = (cols - 1) / 2;
    const cy = (rows - 1) / 2;
    const rx = (cols - 1) / 2;
    const ry = (rows - 1) / 2;
    let gainMin = Infinity;
    let gainMax = -Infinity;
    let gainSum = 0;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const xx = (c - cx) / rx;
        const yy = (r - cy) / ry;
        const r2 = xx * xx + yy * yy;
        let g = 1 + radial.k2 * r2 + radial.k4 * r2 * r2;
        if (mesh) {
          g *= this._sampleLscMesh(mesh, r, c, this._cfaAt(r, c));
        }
        if (g < 0.05) g = 0.05;
        if (g > 8) g = 8;
        if (g < gainMin) gainMin = g;
        if (g > gainMax) gainMax = g;
        gainSum += g;
        const v = blcRaw[r * cols + c] * g;
        out[r * cols + c] = v < 0 ? 0 : (v > this.maxCode ? this.maxCode : v);
      }
    }
    return {
      out,
      info: {
        radial: radial,
        meshUsed: !!mesh,
        meshSource,
        gainMin: gainMin === Infinity ? 1 : gainMin,
        gainMax: gainMax === -Infinity ? 1 : gainMax,
        gainMean: gainSum / (rows * cols),
      },
    };
  }

  _normalizeLscMesh(input) {
    if (typeof input !== 'object') {
      throw new TypeError('lscMesh must be an object with a gains grid (and optional channels).');
    }
    if (input.channels && typeof input.channels === 'object') {
      const channels = {};
      for (const key of ['R', 'Gr', 'Gb', 'B']) {
        const grid = input.channels[key];
        if (grid === undefined) continue;
        channels[key] = this._validateGrid(grid, `lscMesh.channels.${key}`);
      }
      const firstKey = Object.keys(channels)[0];
      if (!firstKey) throw new TypeError('lscMesh.channels has no usable grids.');
      const first = channels[firstKey];
      return {
        rows: first.length,
        cols: first[0].length,
        channels,
        fallback: channels[firstKey],
      };
    }
    const grid = this._validateGrid(input.gains, 'lscMesh.gains');
    return { rows: grid.length, cols: grid[0].length, channels: null, fallback: grid };
  }

  _validateGrid(grid, label) {
    if (!Array.isArray(grid) || grid.length < 2) {
      throw new TypeError(`${label} must be a 2D array with at least 2 rows.`);
    }
    const cols = Array.isArray(grid[0]) ? grid[0].length : 0;
    if (cols < 2) {
      throw new TypeError(`${label} rows must contain at least 2 numbers.`);
    }
    return grid.map((row, i) => {
      if (!Array.isArray(row) || row.length !== cols) {
        throw new TypeError(`${label} row ${i} must contain ${cols} numbers.`);
      }
      return row.map((v, j) => requirePositive(v, `${label}[${i}][${j}]`));
    });
  }

  /** Mesh-bilinear interpolation of the gain at pixel (r, c) for a CFA channel. */
  _sampleLscMesh(mesh, r, c, cfaKey) {
    const grid = mesh.channels ? (mesh.channels[cfaKey] || mesh.fallback) : mesh.fallback;
    const mr = grid.length;
    const mc = grid[0].length;
    const fx = (r / (this.rows - 1)) * (mr - 1);
    const fy = (c / (this.cols - 1)) * (mc - 1);
    const i0 = Math.max(0, Math.min(mr - 2, Math.floor(fx)));
    const j0 = Math.max(0, Math.min(mc - 2, Math.floor(fy)));
    const tx = fx - i0;
    const ty = fy - j0;
    const g00 = grid[i0][j0];
    const g01 = grid[i0][j0 + 1];
    const g10 = grid[i0 + 1][j0];
    const g11 = grid[i0 + 1][j0 + 1];
    return (
      g00 * (1 - tx) * (1 - ty) +
      g01 * (1 - tx) * ty +
      g10 * tx * (1 - ty) +
      g11 * tx * ty
    );
  }

  /**
   * Derives a per-CFA-channel gain mesh from a flat-field reference frame.
   * The gain at each mesh node is center-node mean / node mean, per channel,
   * normalized so the center node gain equals 1.
   */
  _buildMeshFromFlatField(flatField, meshRows = 6, meshCols = 6) {
    const rows = this.rows;
    const cols = this.cols;
    if (!Array.isArray(flatField) || flatField.length !== rows || !Array.isArray(flatField[0]) || flatField[0].length !== cols) {
      throw new TypeError(`flatField must be a ${rows}x${cols} 2D array matching the frame.`);
    }
    const keys = ['R', 'Gr', 'Gb', 'B'];
    const sums = [];
    const counts = [];
    for (let i = 0; i < meshRows; i++) {
      sums.push(Array.from({ length: meshCols }, () => [0, 0, 0, 0]));
      counts.push(new Array(meshCols).fill(0));
    }
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const mi = Math.max(0, Math.min(meshRows - 1, Math.round((r / (rows - 1)) * (meshRows - 1))));
        const mj = Math.max(0, Math.min(meshCols - 1, Math.round((c / (cols - 1)) * (meshCols - 1))));
        const v = requireFinite(flatField[r][c], `flatField[${r}][${c}]`);
        const key = this._cfaAt(r, c);
        sums[mi][mj][keys.indexOf(key)] += v;
        counts[mi][mj] += 1;
      }
    }
    const centerI = Math.round((meshRows - 1) / 2);
    const centerJ = Math.round((meshCols - 1) / 2);
    const channels = {};
    for (let k = 0; k < 4; k++) {
      const grid = [];
      const centerMean = counts[centerI][centerJ] > 0 && sums[centerI][centerJ][k] > 0
        ? sums[centerI][centerJ][k] / (counts[centerI][centerJ] / 4)
        : 0;
      for (let i = 0; i < meshRows; i++) {
        const row = [];
        for (let j = 0; j < meshCols; j++) {
          const chMean = counts[i][j] > 0 && sums[i][j][k] > 0
            ? sums[i][j][k] / (counts[i][j] / 4)
            : 0;
          let g = chMean > 0 && centerMean > 0 ? centerMean / chMean : 1;
          if (g < 0.2) g = 0.2;
          if (g > 3) g = 3;
          row.push(Number(g.toFixed(6)));
        }
        grid.push(row);
      }
      channels[keys[k]] = grid;
    }
    return { rows: meshRows, cols: meshCols, channels, fallback: channels.R };
  }

  /**
   * Stage 4: demosaic (Malvar-He-Cutler) border fallback.
   * Builds a dense bilinear-provisioned plane for one coarse channel: native
   * samples where measured, bilinear estimates elsewhere (axis-correct).
   * Used at the 2-pixel border, where the full 5x5 MHC support does not fit,
   * and as the plain bilinear comparison estimates.
   */
  _buildDenseChannelPlane(raw, coarse) {
    const rows = this.rows;
    const cols = this.cols;
    const plane = new Float64Array(rows * cols);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (this._coarseAt(r, c) === coarse) {
          plane[r * cols + c] = raw[r * cols + c];
        }
      }
    }
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (this._coarseAt(r, c) === coarse) continue;
        let sum = 0;
        let count = 0;
        if (this._coarseAt(r, c) === 'G') {
          // At green sites the target solid channel lives on one axis.
          const leftRight = c > 0 && this._coarseAt(r, c - 1) === coarse;
          if (leftRight) {
            if (c > 0) { sum += raw[r * cols + c - 1]; count++; }
            if (c < cols - 1) { sum += raw[r * cols + c + 1]; count++; }
          } else {
            if (r > 0) { sum += raw[(r - 1) * cols + c]; count++; }
            if (r < rows - 1) { sum += raw[(r + 1) * cols + c]; count++; }
          }
          if (count === 0) {
            // Fall back to diagonals for degenerate geometry.
            if (r > 0 && c > 0) { sum += raw[(r - 1) * cols + c - 1]; count++; }
            if (r > 0 && c < cols - 1) { sum += raw[(r - 1) * cols + c + 1]; count++; }
            if (r < rows - 1 && c > 0) { sum += raw[(r + 1) * cols + c - 1]; count++; }
            if (r < rows - 1 && c < cols - 1) { sum += raw[(r + 1) * cols + c + 1]; count++; }
          }
        } else if (coarse === 'G') {
          // Solid site estimating G: the four axial neighbors are G sites
          // (paper eq. (1) cross mean, present-pixel normalized).
          if (r > 0) { sum += raw[(r - 1) * cols + c]; count++; }
          if (r < rows - 1) { sum += raw[(r + 1) * cols + c]; count++; }
          if (c > 0) { sum += raw[r * cols + c - 1]; count++; }
          if (c < cols - 1) { sum += raw[r * cols + c + 1]; count++; }
        } else {
          // Solid site estimating the other solid channel: diagonals.
          if (r > 0 && c > 0 && this._coarseAt(r - 1, c - 1) === coarse) { sum += raw[(r - 1) * cols + c - 1]; count++; }
          if (r > 0 && c < cols - 1 && this._coarseAt(r - 1, c + 1) === coarse) { sum += raw[(r - 1) * cols + c + 1]; count++; }
          if (r < rows - 1 && c > 0 && this._coarseAt(r + 1, c - 1) === coarse) { sum += raw[(r + 1) * cols + c - 1]; count++; }
          if (r < rows - 1 && c < cols - 1 && this._coarseAt(r + 1, c + 1) === coarse) { sum += raw[(r + 1) * cols + c + 1]; count++; }
        }
        plane[r * cols + c] = count > 0 ? sum / count : 0;
      }
    }
    return plane;
  }

  _conv5(plane, r, c, cols, kernel) {
    let acc = 0;
    for (let ky = -2; ky <= 2; ky++) {
      const base = (r + ky) * cols + c;
      const krow = kernel[ky + 2];
      acc += krow[0] * plane[base - 2] + krow[1] * plane[base - 1] +
        krow[2] * plane[base] + krow[3] * plane[base + 1] + krow[4] * plane[base + 2];
    }
    return acc / 8;
  }

  /**
   * Stage 3: defect pixel correction. A 5x5 CFA-window median flags pixels
   * where |center - median| exceeds the threshold; flagged values are
   * replaced by the window median.
   */
  _stageDpc(lscRaw, thresholdDn) {
    const rows = this.rows;
    const cols = this.cols;
    const out = Float64Array.from(lscRaw);
    const win = new Float64Array(25);
    let defectCount = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        let count = 0;
        for (let dr = -2; dr <= 2; dr++) {
          const rr = r + dr;
          if (rr < 0 || rr >= rows) continue;
          for (let dc = -2; dc <= 2; dc++) {
            const cc = c + dc;
            if (cc < 0 || cc >= cols) continue;
            win[count++] = lscRaw[rr * cols + cc];
          }
        }
        const median = sort25(win, count);
        const center = lscRaw[r * cols + c];
        if (Math.abs(center - median) > thresholdDn) {
          out[r * cols + c] = median;
          defectCount += 1;
        }
      }
    }
    return {
      out,
      info: { thresholdDn, window: 5, defectCount },
    };
  }
  /**
   * Stage 4: demosaic (Malvar-He-Cutler, ICASSP 2004).
   * Applies the published per-site 5x5 kernels directly to the raw CFA
   * mosaic: every convolution tap reads the measured value at its position,
   * the bilinear base is welded into the same-color weights, and each
   * published kernel's weights sum to 8, so flat areas pass through
   * bit-exactly (bilinear base + alpha = 1/2, beta = 5/8, gamma = 3/4
   * Laplacian cross-channel corrections). The dense bilinear planes provide
   * the fallback at the 2-pixel border, where the 5x5 support does not fit.
   */
  _stageDemosaic(dpcRaw) {
    const rows = this.rows;
    const cols = this.cols;
    const planes = {
      R: this._buildDenseChannelPlane(dpcRaw, 'R'),
      G: this._buildDenseChannelPlane(dpcRaw, 'G'),
      B: this._buildDenseChannelPlane(dpcRaw, 'B'),
    };
    // Per-site kernel table; index meanings match the K_INDEX_* constants.
    // Slot 0 holds the published G-at-solid kernel (see comments on
    // MALVAR_HE_CUTLER_KERNELS for the legacy index-0 entry).
    const K = [
      MALVAR_G_AT_SOLID_KERNEL,
      MALVAR_HE_CUTLER_KERNELS[K_INDEX_R_AT_G_ROW],
      MALVAR_HE_CUTLER_KERNELS[K_INDEX_R_AT_G_COL],
      MALVAR_HE_CUTLER_KERNELS[K_INDEX_SOLID_AT_SOLID],
    ];
    const out = new Float64Array(rows * cols * 3);
    const norm = this.maxCode;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const coarse = this._coarseAt(r, c);
        const i = r * cols + c;
        const interiorY = (r >= 2) && (r < rows - 2);
        const interiorX = (c >= 2) && (c < cols - 2);
        const interior = interiorY && interiorX;
        let rVal;
        let gVal;
        let bVal;
        if (coarse === 'R') {
          rVal = dpcRaw[i];
          gVal = interior ? this._conv5(dpcRaw, r, c, cols, K[K_INDEX_G_AT_SOLID]) : planes.G[i];
          bVal = interior ? this._conv5(dpcRaw, r, c, cols, K[K_INDEX_SOLID_AT_SOLID]) : planes.B[i];
        } else if (coarse === 'B') {
          bVal = dpcRaw[i];
          gVal = interior ? this._conv5(dpcRaw, r, c, cols, K[K_INDEX_G_AT_SOLID]) : planes.G[i];
          rVal = interior ? this._conv5(dpcRaw, r, c, cols, K[K_INDEX_SOLID_AT_SOLID]) : planes.R[i];
        } else {
          gVal = dpcRaw[i];
          const rowHasR = c > 0 ? this._coarseAt(r, c - 1) === 'R' : this._coarseAt(r, c + 1) === 'R';
          if (rowHasR) {
            rVal = interior ? this._conv5(dpcRaw, r, c, cols, K[K_INDEX_R_AT_G_ROW]) : planes.R[i];
            bVal = interior ? this._conv5(dpcRaw, r, c, cols, K[K_INDEX_R_AT_G_COL]) : planes.B[i];
          } else {
            rVal = interior ? this._conv5(dpcRaw, r, c, cols, K[K_INDEX_R_AT_G_COL]) : planes.R[i];
            bVal = interior ? this._conv5(dpcRaw, r, c, cols, K[K_INDEX_R_AT_G_ROW]) : planes.B[i];
          }
        }
        out[i * 3] = rVal < 0 ? 0 : (rVal > norm ? 1 : rVal / norm);
        out[i * 3 + 1] = gVal < 0 ? 0 : (gVal > norm ? 1 : gVal / norm);
        out[i * 3 + 2] = bVal < 0 ? 0 : (bVal > norm ? 1 : bVal / norm);
      }
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Stage 5: 3A statistics
  // ---------------------------------------------------------------------------
  _stage3A(rgbLinear, aeTargetMean) {
    const rows = this.rows;
    const cols = this.cols;
    const n = rows * cols;
    const histogram = new Array(256).fill(0);
    let meanR = 0;
    let meanG = 0;
    let meanB = 0;
    let meanLuma = 0;
    let saturated = 0;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      const r = rgbLinear[o];
      const g = rgbLinear[o + 1];
      const b = rgbLinear[o + 2];
      if (r >= 0.999 || g >= 0.999 || b >= 0.999) saturated += 1;
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      const bin = Math.min(255, Math.max(0, Math.floor(luma * 256)));
      histogram[bin] += 1;
      meanR += r;
      meanG += g;
      meanB += b;
      meanLuma += luma;
    }
    meanR /= n;
    meanG /= n;
    meanB /= n;
    meanLuma /= n;

    const suggested = Math.min(16, Math.max(1 / 16, aeTargetMean / Math.max(meanLuma, 1e-6)));
    const awbGains = {
      r: Math.min(4, Math.max(0.25, meanG / Math.max(meanR, 1e-6))),
      g: 1,
      b: Math.min(4, Math.max(0.25, meanG / Math.max(meanB, 1e-6))),
    };

    // Tenengrad focus measure on the dense green plane of the linear image.
    let tenengrad = 0;
    let tenengradCount = 0;
    for (let r = 1; r < rows - 1; r++) {
      for (let c = 1; c < cols - 1; c++) {
        const i = r * cols + c;
        const tl = rgbLinear[(i - cols - 1) * 3 + 1];
        const tc = rgbLinear[(i - cols) * 3 + 1];
        const tr = rgbLinear[(i - cols + 1) * 3 + 1];
        const ml = rgbLinear[(i - 1) * 3 + 1];
        const mr = rgbLinear[(i + 1) * 3 + 1];
        const bl = rgbLinear[(i + cols - 1) * 3 + 1];
        const bc = rgbLinear[(i + cols) * 3 + 1];
        const br = rgbLinear[(i + cols + 1) * 3 + 1];
        const gx = (tr + 2 * mr + br) - (tl + 2 * ml + bl);
        const gy = (bl + 2 * bc + br) - (tl + 2 * tc + tr);
        tenengrad += gx * gx + gy * gy;
        tenengradCount += 1;
      }
    }
    return {
      aeHistogram: histogram,
      aeTargetMean,
      aeMeanLinear: meanLuma,
      aeSuggestedExposure: suggested,
      aeSaturatedPixels: saturated,
      afTenengrad: tenengrad,
      afTenengradNormalized: tenengradCount > 0 ? tenengrad / tenengradCount : 0,
      awbGains,
    };
  }

  _resolveCcm(ccm) {
    if (ccm === undefined || ccm === null) return DEFAULT_CCM.map((row) => row.slice());
    if (!Array.isArray(ccm) || ccm.length !== 3) {
      throw new TypeError('ccm must be a 3x3 array.');
    }
    return ccm.map((row, i) => {
      if (!Array.isArray(row) || row.length !== 3) {
        throw new TypeError(`ccm row ${i} must be a 3-element array.`);
      }
      return row.map((v, j) => requireFinite(v, `ccm[${i}][${j}]`));
    });
  }

  // ---------------------------------------------------------------------------
  // Stage 6: color correction matrix
  // ---------------------------------------------------------------------------
  _stageCcm(rgbLinear, matrix) {
    const n = this.rows * this.cols;
    const out = new Float64Array(n * 3);
    const [m00, m01, m02] = matrix[0];
    const [m10, m11, m12] = matrix[1];
    const [m20, m21, m22] = matrix[2];
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      const r = rgbLinear[o];
      const g = rgbLinear[o + 1];
      const b = rgbLinear[o + 2];
      let ro = m00 * r + m01 * g + m02 * b;
      let go = m10 * r + m11 * g + m12 * b;
      let bo = m20 * r + m21 * g + m22 * b;
      ro = ro < 0 ? 0 : (ro > 1 ? 1 : ro);
      go = go < 0 ? 0 : (go > 1 ? 1 : go);
      bo = bo < 0 ? 0 : (bo > 1 ? 1 : bo);
      out[o] = ro;
      out[o + 1] = go;
      out[o + 2] = bo;
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Stage 7: gamma
  // ---------------------------------------------------------------------------
  _stageGamma(ccmOut) {
    const n = this.rows * this.cols * 3;
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      out[i] = this._lutApply(ccmOut[i]);
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Static LUT builders
  // ---------------------------------------------------------------------------
  /** 1024-entry gamma LUT with piecewise-linear interpolation between nodes. */
  static buildGammaLut(gamma = 2.2) {
    requirePositive(gamma, 'gamma');
    const entries = 1024;
    const lut = new Float64Array(entries);
    for (let i = 0; i < entries; i++) {
      lut[i] = Math.pow(i / (entries - 1), gamma);
    }
    return lut;
  }

  _lutApply(x) {
    const lut = this._gammaLut;
    const s = x * (lut.length - 1);
    const i0 = Math.floor(s);
    if (i0 >= lut.length - 1) return lut[lut.length - 1];
    const frac = s - i0;
    return lut[i0] + (lut[i0 + 1] - lut[i0]) * frac;
  }

  // ---------------------------------------------------------------------------
  // Stage 8: separable bilateral noise reduction
  // ---------------------------------------------------------------------------
  _stageBilateral(gammaOut, sigmaS, sigmaR) {
    this._nrSigmaR = sigmaR;
    const rows = this.rows;
    const cols = this.cols;
    const n = rows * cols * 3;
    const spatialWeights = new Float64Array(5);
    for (let d = -2; d <= 2; d++) {
      spatialWeights[d + 2] = Math.exp(-(d * d) / (2 * sigmaS * sigmaS));
    }
    let energyBefore = 0;
    for (let i = 0; i < n; i++) energyBefore += gammaOut[i] * gammaOut[i];
    const tmp = new Float64Array(n);
    const out = new Float64Array(n);
    for (let ch = 0; ch < 3; ch++) {
      // Horizontal pass.
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          this._bilateralOne(gammaOut, tmp, rows, cols, r, c, ch, true, spatialWeights, sigmaR);
        }
      }
      // Vertical pass.
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          this._bilateralOne(tmp, out, rows, cols, r, c, ch, false, spatialWeights, sigmaR);
        }
      }
    }
    let energyAfter = 0;
    for (let i = 0; i < n; i++) energyAfter += out[i] * out[i];
    out.energyBefore = energyBefore;
    out.energyAfter = energyAfter;
    return out;
  }

  _bilateralOne(src, dst, rows, cols, r, c, ch, horizontal, spatialWeights, sigmaR) {
    const idx = (r * cols + c) * 3 + ch;
    const center = src[idx];
    let acc = 0;
    let wsum = 0;
    for (let d = -2; d <= 2; d++) {
      let rr = r;
      let cc = c;
      if (horizontal) {
        cc = c + d;
        if (cc < 0) cc = 0;
        if (cc > cols - 1) cc = cols - 1;
      } else {
        rr = r + d;
        if (rr < 0) rr = 0;
        if (rr > rows - 1) rr = rows - 1;
      }
      const v = src[(rr * cols + cc) * 3 + ch];
      const diff = v - center;
      const w = spatialWeights[d + 2] * Math.exp(-(diff * diff) / (2 * sigmaR * sigmaR));
      acc += w * v;
      wsum += w;
    }
    dst[idx] = acc / wsum;
  }

  // ---------------------------------------------------------------------------
  // Stage 9: unsharp sharpening with coring
  // ---------------------------------------------------------------------------
  _stageSharpen(nrOut, amount, coreThreshold) {
    const rows = this.rows;
    const cols = this.cols;
    const out = Float64Array.from(nrOut);
    const coredSum = { abs: 0, count: 0 };
    if (amount === 0) {
      out.info = { amount, coreThreshold, coredLaplacianMeanAbs: 0 };
      return out;
    }
    for (let r = 1; r < rows - 1; r++) {
      for (let c = 1; c < cols - 1; c++) {
        const idx = r * cols + c;
        // Luma Laplacian (Rec.601 weights) of the denoised display image.
        const lC = 0.299 * nrOut[idx * 3] + 0.587 * nrOut[idx * 3 + 1] + 0.114 * nrOut[idx * 3 + 2];
        const lN = 0.299 * nrOut[(idx - cols) * 3] + 0.587 * nrOut[(idx - cols) * 3 + 1] + 0.114 * nrOut[(idx - cols) * 3 + 2];
        const lS = 0.299 * nrOut[(idx + cols) * 3] + 0.587 * nrOut[(idx + cols) * 3 + 1] + 0.114 * nrOut[(idx + cols) * 3 + 2];
        const lW = 0.299 * nrOut[(idx - 1) * 3] + 0.587 * nrOut[(idx - 1) * 3 + 1] + 0.114 * nrOut[(idx - 1) * 3 + 2];
        const lE = 0.299 * nrOut[(idx + 1) * 3] + 0.587 * nrOut[(idx + 1) * 3 + 1] + 0.114 * nrOut[(idx + 1) * 3 + 2];
        let lap = 4 * lC - lN - lS - lW - lE;
        if (Math.abs(lap) < coreThreshold) lap = 0;
        coredSum.abs += Math.abs(lap);
        coredSum.count += 1;
        const boost = amount * lap;
        for (let ch = 0; ch < 3; ch++) {
          let v = out[idx * 3 + ch] + boost;
          out[idx * 3 + ch] = v < 0 ? 0 : (v > 1 ? 1 : v);
        }
      }
    }
    out.info = {
      amount,
      coreThreshold,
      coredLaplacianMeanAbs: coredSum.count > 0 ? coredSum.abs / coredSum.count : 0,
    };
    return out;
  }

  // ---------------------------------------------------------------------------
  // Stage 10: output formatting
  // ---------------------------------------------------------------------------
  _yuv601(r, g, b) {
    const y = 16 + 65.481 * r + 128.553 * g + 24.966 * b;
    const u = 128 - 37.797 * r - 74.203 * g + 112.0 * b;
    const v = 128 + 112.0 * r - 93.786 * g - 18.214 * b;
    const yc = Math.round(y) < 16 ? 16 : (Math.round(y) > 235 ? 235 : Math.round(y));
    const uc = Math.round(u) < 16 ? 16 : (Math.round(u) > 240 ? 240 : Math.round(u));
    const vc = Math.round(v) < 16 ? 16 : (Math.round(v) > 240 ? 240 : Math.round(v));
    return [yc, uc, vc];
  }

  /** BT.601 limited-range chroma planes for the whole frame (used by 422/420). */
  _yuvPlanes(displayRgb) {
    const rows = this.rows;
    const cols = this.cols;
    const n = rows * cols;
    const y = new Uint8Array(n);
    const u = new Uint8Array(n);
    const v = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const [yy, uu, vv] = this._yuv601(displayRgb[i * 3], displayRgb[i * 3 + 1], displayRgb[i * 3 + 2]);
      y[i] = yy;
      u[i] = uu;
      v[i] = vv;
    }
    return { y, u, v };
  }

  /** YUV 4:2:2, YUY2 interleave (Y0 U Y1 V), chroma averaged per pixel pair. */
  _packYuv422(displayRgb) {
    const planes = this._yuvPlanes(displayRgb);
    const rows = this.rows;
    const cols = this.cols;
    const dst = new Uint8Array(rows * cols * 2);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c += 2) {
        const i0 = r * cols + c;
        const i1 = i0 + 1;
        const uu = Math.round((planes.u[i0] + planes.u[i1]) / 2);
        const vv = Math.round((planes.v[i0] + planes.v[i1]) / 2);
        const o = i0 * 2;
        dst[o] = planes.y[i0];
        dst[o + 1] = uu;
        dst[o + 2] = planes.y[i1];
        dst[o + 3] = vv;
      }
    }
    return dst;
  }

  /** YUV 4:2:0 planar output with 2x2-averaged chroma. */
  _packYuv420(displayRgb) {
    const planes = this._yuvPlanes(displayRgb);
    const rows = this.rows;
    const cols = this.cols;
    const cw = cols / 2;
    const ch = rows / 2;
    const uP = new Uint8Array(cw * ch);
    const vP = new Uint8Array(cw * ch);
    for (let r = 0; r < rows; r += 2) {
      for (let c = 0; c < cols; c += 2) {
        const a = r * cols + c;
        const b = a + 1;
        const d = (r + 1) * cols + c;
        const e = d + 1;
        const uu = Math.round((planes.u[a] + planes.u[b] + planes.u[d] + planes.u[e]) / 4);
        const vv = Math.round((planes.v[a] + planes.v[b] + planes.v[d] + planes.v[e]) / 4);
        const o = (r / 2) * cw + c / 2;
        uP[o] = uu;
        vP[o] = vv;
      }
    }
    return { y: planes.y, u: uP, v: vP, width: cols, height: rows, chromaWidth: cw, chromaHeight: ch };
  }

  /** RAW12 packing: 2 pixels per 3 bytes, little-endian. */
  _packRaw12(blcRaw) {
    const n = this.rows * this.cols;
    const dst = new Uint8Array((n * 3) / 2);
    const scale = this.bitDepth === 12 ? 1 : 4095 / this.maxCode;
    for (let p = 0; p < n; p++) {
      let v = blcRaw[p];
      if (scale !== 1) v = v * scale;
      v = Math.round(v);
      if (v < 0) v = 0;
      if (v > 4095) v = 4095;
      const o = Math.floor(p / 2) * 3;
      if (p % 2 === 0) {
        dst[o] = v & 0xFF;
        dst[o + 1] = (v >> 8) & 0x0F;
      } else {
        dst[o + 1] |= (v & 0x0F) << 4;
        dst[o + 2] = (v >> 4) & 0xFF;
      }
    }
    return dst;
  }

  /** Decodes a RAW12 packed buffer back to a 2D DN array (validation helper). */
  static unpackRaw12(packed, rows, cols) {
    const n = rows * cols;
    const out = new Float64Array(n);
    for (let p = 0; p < n; p++) {
      const o = Math.floor(p / 2) * 3;
      let v;
      if (p % 2 === 0) {
        v = packed[o] | ((packed[o + 1] & 0x0F) << 8);
      } else {
        v = ((packed[o + 1] >> 4) & 0x0F) | ((packed[o + 2] & 0xFF) << 4);
      }
      out[p] = v;
    }
    return out;
  }
}

module.exports = {
  HardwareIspPipeline,
  MALVAR_HE_CUTLER_KERNELS,
  MALVAR_G_AT_SOLID_KERNEL,
};
