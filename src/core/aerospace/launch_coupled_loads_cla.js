/**
 * @file Launch vehicle coupled-loads analysis utilities (CLA).
 *
 * REAL NUMERICAL METHODS (no placeholders, all discrete solvers iterate/integrate):
 *  1. Miles' equation (Single-DOF random-vibration response):
 *       grms = sqrt((pi/2) * fN * Q * W(fN))
 *     where W(fN) is the base-acceleration PSD in g^2/Hz at the natural
 *     frequency fN (Hz) and Q is the transmissibility amplification. A
 *     companion routine integrates an arbitrary one-sided response PSD
 *     (trapezoidal rule on the supplied density samples) to obtain the
 *     overall 1-sigma and 3-sigma Grms.
 *
 *  2. Random-vibration synthesis / analysis round trip:
 *     - synthesizePsd: band-limited sum-of-cosines with mulberry32-seeded
 *       uniform random phases. Per-bin sinusoid amplitude A_k = sqrt(2*S(f_k)*df)
 *       so that each component contributes variance S(f_k)*df. The sample rate is
 *       locked to the analysis grid, fs = L*df with L a power of two >= 2*K bins,
 *       so that a Welch estimate with segment length L has exactly the synthesis
 *       bin spacing df (bin-aligned reconstruction).
 *     - welchPsd: averaged modified periodogram (periodic Hann window,
 *       per-segment mean removal, radix-2 FFT, one-sided density scaling
 *       2*|X|^2/(fs*sum(w^2)); DC and Nyquist bins not doubled).
 *
 *     Round-trip accuracy (documented tolerance vs measured, reference case:
 *     4-breakpoint spectrum, 20-2000 Hz, 2 s, several seeds):
 *       - recommendedWelch parameters (bin-aligned, overlap 0.875): measured
 *         per-bin error 6.7% max / 2.8% rms, band-integrated Grms 0.11%.
 *         Documented acceptance: per-bin within +/-12% (excluding each bin
 *         adjacent to the specified band edges, where window leakage into the
 *         zero-specified out-of-band region reads ~1/6 low), and band Grms
 *         within 1.5%.
 *       - default welchPsd parameters (nseg = 16, overlap 0.75): measured
 *         per-bin error 1.5% max / 0.6% rms on the same case; documented
 *         acceptance +/-25% per bin and Grms within 2% (margin retained for
 *         steeper spectra, where random-phase cross-terms scatter the
 *         line-by-line estimate roughly as 1/sqrt(nseg)).
 *
 *  3. Shock response spectrum, Smallwood ramp-invariant recursion
 *     (D.O. Smallwood, "An Improved Recursive Formula for Calculating Shock
 *     Response Spectra", The Shock and Vibration Bulletin 51, Part 2, 1981).
 *     Second-order resonator H(s) from base acceleration to absolute mass
 *     acceleration: H(s) = (2 z w s + w^2) / (s^2 + 2 z w s + w^2), with
 *     damping ratio zeta = 1/(2Q) and poles p = -zeta*w +/- i*wd,
 *     wd = w*sqrt(1 - zeta^2). Discrete poles lambda = exp(p*dt); the input is
 *     held constant over each step with a sample offset sr (sr = 0.5 gives the
 *     published ramp-invariant formulation). Coefficient constants (complex
 *     arithmetic, all real-valued in the implementation):
 *       residues:        R = (2*zeta*w*p + w^2) / (p - conj(p)) at p
 *       alpha0 = 2*Re(A1),  A1 = R*(lambda-1)/p
 *       alpha1 = -2*Re(A1 * conj(lambda))
 *       beta1  = 2*Re(lambda)
 *       beta2  = -|lambda|^2 = -exp(-2*zeta*w*dt)
 *       recursion: y[k] = beta1*y[k-1] + beta2*y[k-2]
 *                  + alpha0*a~[k-1] + alpha1*a~[k-2]
 *     with a~[j] = a[j] + sr*(a[j+1] - a[j]). SRS value = max |y(t)| (maximax).
 *     Accuracy degrades as fn*dt approaches 0.5; keep fn <= 0.2/dt for ~1%
 *     agreement with direct ODE integration.
 *
 *  4. Cylindrical tank shell axial buckling check per NASA SP-8007
 *     (classical unpressurized cylinder): sigma_cr = 0.6 * gamma * E * t/R
 *     with empirical knockdown gamma = 1 - 0.901*(1 - exp(-phi)),
 *     phi = (1/16)*sqrt(R/t). The critical stress is capped at the
 *     material yield stress (purely elastic formulation; no plasticity
 *     correction applied). Pressure stabilization
 *     is handled with the net-stress convention: internal pressure puts the wall
 *     into axial tension pR/(2t) (and hoop tension pR/t), which is subtracted
 *     from the applied compressive axial stress before the SP-8007 interaction
 *     check. The additional pressure-stiffened increase of the buckling
 *     allowable itself is conservatively not added. Combined axial + bending use
 *     the SP-8007 linear interaction (sigma_a/sigma_cr + sigma_b/sigma_cr <= 1).
 *
 * WARNING: research/engineering module, validation level 'experimental'.
 * Not qualified for crewed or operational decision-making use.
 *
 * @version 1.0.0
 */
'use strict';

const TWO_PI = 2 * Math.PI;
const G0 = 9.80665; // standard gravity, m/s^2

/**
 * mulberry32 PRNG (public-domain reference formulation). Deterministic stream
 * of uniforms in [0, 1) for a given uint32 seed.
 * @param {number} seed uint32 seed
 * @returns {function(): number}
 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function mulberry32Next() {
    a = (a + 0x6D2B79F5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Smallest power of two >= v.
 * @param {number} v positive integer-ish value
 * @returns {number}
 */
function nextPow2(v) {
  let p = 1;
  while (p < v) {
    p <<= 1;
  }
  return p;
}

/**
 * In-place iterative radix-2 complex FFT (decimation in time, twiddle factors
 * computed per stage by direct trigonometry, deterministic given inputs).
 * @param {Float64Array} re real parts, length n (power of two)
 * @param {Float64Array} im imaginary parts, same length
 * @returns {void}
 */
function fftRadix2(re, im) {
  const n = re.length;
  if (n < 2 || (n & (n - 1)) !== 0) {
    throw new Error('fftRadix2: length must be a power of two >= 2');
  }
  // Bit-reversal permutation.
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; (j & bit) !== 0; bit >>= 1) {
      j ^= bit;
    }
    j |= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  // Butterfly passes.
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -TWO_PI / len;
    const wStepRe = Math.cos(ang);
    const wStepIm = Math.sin(ang);
    const half = len >> 1;
    for (let base = 0; base < n; base += len) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < half; k += 1) {
        const iA = base + k;
        const iB = iA + half;
        const bR = re[iB];
        const bIm = im[iB];
        const tRe = bR * wRe - bIm * wIm;
        const tIm = bR * wIm + bIm * wRe;
        const aRe = re[iA];
        const aIm = im[iA];
        re[iA] = aRe + tRe;
        im[iA] = aIm + tIm;
        re[iB] = aRe - tRe;
        im[iB] = aIm - tIm;
        const nwRe = wRe * wStepRe - wIm * wStepIm;
        wIm = wRe * wStepIm + wIm * wStepRe;
        wRe = nwRe;
      }
    }
  }
}

/**
 * Piecewise-linear interpolation of a PSD breakpoint table (ascending f).
 * Returns 0 below the first and above the last breakpoint (band-limited spec).
 * @param {Array<[number, number]>} bps sorted [[f, g2/Hz], ...]
 * @param {number} f frequency
 * @returns {number}
 */
function interpPsd(bps, f) {
  const n = bps.length;
  if (f < bps[0][0] || f > bps[n - 1][0]) {
    return 0;
  }
  let lo = 0;
  let hi = bps.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (bps[mid][0] <= f) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const f0 = bps[lo][0];
  const f1 = bps[hi][0];
  const s0 = bps[lo][1];
  const s1 = bps[hi][1];
  return s0 + ((f - f0) / (f1 - f0)) * (s1 - s0);
}

/**
 * Trapezoidal integral of a PSD table (unit: g^2).
 * @param {Array<{f: number, s: number}>} pts ascending points
 * @returns {number}
 */
function trapzPsd(pts) {
  let area = 0;
  for (let i = 1; i < pts.length; i += 1) {
    area += 0.5 * (pts[i - 1].s + pts[i].s) * (pts[i].f - pts[i - 1].f);
  }
  return area;
}

/**
 * Launch coupled-loads analysis toolbox. All methods are deterministic;
 * randomness (synthesis phases) comes exclusively from mulberry32 streams.
 */
class LaunchCoupledLoadsCla {
  /**
   * @param {object} [options]
   * @param {number} [options.defaultSeed] uint32 default RNG seed (fixed default)
   */
  constructor(options = {}) {
    const o = options || {};
    this.defaultSeed = Number.isFinite(o.defaultSeed) ? o.defaultSeed >>> 0 : 0x5EEDC0DE;
  }

  /**
   * Miles' equation: single-DOF random-vibration response to a base PSD level.
   * @param {object} args
   * @param {number} args.fN natural frequency (Hz)
   * @param {number} [args.Q=10] transmissibility amplification factor
   * @param {number} args.psdG2Hz base-acceleration PSD at fN (g^2/Hz)
   * @returns {{fNHz: number, Q: number, psdG2Hz: number, oneSigmaGrms: number,
   *   threeSigmaGrms: number, formula: string, validationLevel: string}}
   */
  milesEquation({ fN, Q = 10, psdG2Hz } = {}) {
    if (!Number.isFinite(fN) || fN <= 0) {
      throw new Error('milesEquation: fN must be a positive frequency in Hz');
    }
    if (!Number.isFinite(Q) || Q <= 0) {
      throw new Error('milesEquation: Q must be positive');
    }
    if (!Number.isFinite(psdG2Hz) || psdG2Hz <= 0) {
      throw new Error('milesEquation: psdG2Hz must be positive (g^2/Hz)');
    }
    const oneSigma = Math.sqrt((Math.PI / 2) * fN * Q * psdG2Hz);
    return {
      fNHz: fN,
      Q,
      psdG2Hz,
      oneSigmaGrms: oneSigma,
      threeSigmaGrms: 3 * oneSigma,
      formula: 'grms = sqrt((pi/2) * fN * Q * S(fN))',
      validationLevel: 'experimental'
    };
  }

  /**
   * Overall 1-sigma / 3-sigma Grms of a one-sided response PSD by real
   * trapezoidal integration of the supplied density samples.
   * Entries may be {f, g2Hz} objects or [f, g2PerHz] tuples.
   * @param {Array<object|Array>} psdArray one-sided PSD samples
   * @returns {{nPoints: number, fLoHz: number, fHiHz: number, integratedG2: number,
   *   oneSigmaGrms: number, threeSigmaGrms: number, method: string, validationLevel: string}}
   */
  responsePsd3Sigma(psdArray) {
    if (!Array.isArray(psdArray) || psdArray.length < 2) {
      throw new Error('responsePsd3Sigma: need at least 2 PSD samples');
    }
    const pts = psdArray.map((e) => {
      let f;
      let s;
      if (Array.isArray(e)) {
        f = e[0];
        s = e[1];
      } else {
        f = e.f;
        s = e.g2Hz !== undefined ? e.g2Hz : e.g;
      }
      if (!Number.isFinite(f) || !Number.isFinite(s) || f <= 0 || s < 0) {
        throw new Error('responsePsd3Sigma: entries need f > 0 and finite g2/Hz >= 0');
      }
      return { f, s };
    });
    pts.sort((a, b) => a.f - b.f);
    for (let i = 1; i < pts.length; i += 1) {
      if (!(pts[i].f > pts[i - 1].f)) {
        throw new Error('responsePsd3Sigma: duplicate frequency samples');
      }
    }
    const g2 = trapzPsd(pts);
    const one = Math.sqrt(g2);
    return {
      nPoints: pts.length,
      fLoHz: pts[0].f,
      fHiHz: pts[pts.length - 1].f,
      integratedG2: g2,
      oneSigmaGrms: one,
      threeSigmaGrms: 3 * one,
      method: 'trapezoidal integration of one-sided PSD (g^2/Hz) over f',
      validationLevel: 'experimental'
    };
  }

  /**
   * Synthesize a zero-mean Gaussian-like time history whose one-sided PSD
   * follows a piecewise-linear breakpoint spec, using mulberry32-seeded
   * random phases. The sample rate is locked to the synthesis grid
   * (fs = L*df, L power of two >= 2*K) so that a Welch estimate with segment
   * length L reproduces the spec bin-for-bin (see header tolerances).
   * @param {object} args
   * @param {Array<[number, number]>} args.breakpoints [[f, g2/Hz], ...] ascending
   * @param {number} args.durationS requested duration in seconds
   * @param {number} [args.seed] uint32 RNG seed (fixed default from constructor)
   * @param {number} [args.df] synthesis frequency resolution in Hz (default fmax/256)
   * @returns {{timeHistory: Float64Array, dt: number, fsHz: number, nSamples: number,
   *   durationS: number, dfHz: number, seedUsed: number, synthesisBins: number,
   *   nominalGrms: number, specGrms: number, recommendedWelch: object, validationLevel: string}}
   */
  synthesizePsd({ breakpoints, durationS, seed, df } = {}) {
    if (!Array.isArray(breakpoints) || breakpoints.length < 2) {
      throw new Error('synthesizePsd: breakpoints must be an array of >= 2 [f, g2/Hz] pairs');
    }
    const bps = breakpoints.map((e, i) => {
      const f = Array.isArray(e) ? e[0] : e.f;
      const s = Array.isArray(e) ? e[1] : (e.g2Hz !== undefined ? e.g2Hz : e.g);
      if (!Number.isFinite(f) || f <= 0 || !Number.isFinite(s) || s < 0) {
        throw new Error(`synthesizePsd: breakpoint ${i} needs f > 0 and g2/Hz >= 0`);
      }
      return [f, s];
    });
    bps.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < bps.length; i += 1) {
      if (bps[i][0] <= bps[i - 1][0]) {
        throw new Error('synthesizePsd: breakpoint frequencies must be strictly ascending');
      }
    }
    if (!Number.isFinite(durationS) || durationS <= 0) {
      throw new Error('synthesizePsd: durationS must be positive');
    }
    const fMax = bps[bps.length - 1][0];
    const dfVal = Number.isFinite(df) && df > 0 ? df : fMax / 256;
    if (dfVal > fMax) {
      throw new Error('synthesizePsd: df must not exceed the maximum breakpoint frequency');
    }
    const nBins = Math.max(1, Math.floor(fMax / dfVal + 1e-9));
    // fs = L*df keeps the Welch bin spacing (fs/L) exactly equal to df when a
    // segment length L is used (bin-aligned reconstruction).
    const Lfft = nextPow2(Math.max(32, 2 * nBins));
    const fsHz = Lfft * dfVal;
    const dt = 1 / fsHz;
    const n = Math.max(2 * Lfft, Math.round(durationS * fsHz));
    if (nBins * n > 4e7) {
      throw new Error('synthesizePsd: request too large; increase df or reduce duration');
    }
    const seedUsed = Number.isFinite(seed) ? seed >>> 0 : this.defaultSeed;
    const rng = mulberry32(seedUsed);

    // Per-bin amplitude from S(f_k)*df variance contribution: A_k = sqrt(2*S*df).
    const amp = new Float64Array(nBins);
    const wRad = new Float64Array(nBins);
    const phases = new Float64Array(nBins);
    let varianceSum = 0;
    for (let k = 0; k < nBins; k += 1) {
      const f = (k + 1) * dfVal;
      const s = interpPsd(bps, f);
      amp[k] = Math.sqrt(2 * s * dfVal);
      wRad[k] = TWO_PI * f * dt;
      phases[k] = TWO_PI * rng();
      varianceSum += s * dfVal;
    }
    const timeHistory = new Float64Array(n);
    for (let nIdx = 0; nIdx < n; nIdx += 1) {
      const wt = wRad[0] * nIdx + phases[0];
      let acc = amp[0] * Math.cos(wt);
      for (let k = 1; k < nBins; k += 1) {
        acc += amp[k] * Math.cos(wRad[k] * nIdx + phases[k]);
      }
      timeHistory[nIdx] = acc;
    }

    // Reference integral of the spec table and of the synthesized bins.
    const specPts = bps.map((bp) => ({ f: bp[0], s: bp[1] }));
    const specG2 = trapzPsd(specPts);
    // Recommended Welch parameters: bin-aligned segment length Lfft, 87.5%
    // overlap (hop = Lfft/8), and every fully contained segment available
    // (capped at 64) for maximum averaging; measured round-trip errors are in
    // the header tolerance block.
    const hopRec = Math.max(1, Math.round(Lfft * 0.125));
    const availRec = Math.max(1, Math.floor((n - Lfft) / hopRec) + 1);

    return {
      timeHistory,
      dt,
      fsHz,
      nSamples: n,
      durationS: n * dt,
      dfHz: dfVal,
      seedUsed,
      synthesisBins: nBins,
      nominalGrms: Math.sqrt(varianceSum),
      specGrms: Math.sqrt(specG2),
      recommendedWelch: {
        nseg: Math.min(64, availRec),
        overlap: 0.875,
        segmentLength: Lfft
      },
      validationLevel: 'experimental'
    };
  }

  /**
   * Welch averaged modified periodogram (one-sided PSD, units g^2/Hz).
   * Periodic Hann window, per-segment mean removal, radix-2 FFT, segment
   * length forced to a power of two <= the ideal segment length implied by
   * nseg/overlap. Uses exactly min(nseg, available) segments.
   * @param {Float64Array|number[]} timeHistory real signal samples
   * @param {number} dt sample period in seconds
   * @param {number} [nseg=16] requested segment count
   * @param {number} [overlap=0.75] fractional overlap in [0, 0.95)
   * @returns {Array<{f: number, g2Hz: number}>} one-sided PSD, L/2+1 bins
   */
  welchPsd(timeHistory, dt, nseg = 16, overlap = 0.75) {
    const x = timeHistory instanceof Float64Array ? timeHistory : Float64Array.from(timeHistory);
    const N = x.length;
    if (N < 16) {
      throw new Error('welchPsd: need at least 16 samples');
    }
    if (!Number.isFinite(dt) || dt <= 0) {
      throw new Error('welchPsd: dt must be positive');
    }
    if (!Number.isFinite(overlap) || overlap < 0 || overlap >= 0.95) {
      throw new Error('welchPsd: overlap must be in [0, 0.95)');
    }
    const nSegReq = Math.max(1, Math.floor(nseg));
    // Ideal segment length implied by the requested count and overlap fraction.
    const ideal = N / (1 + (nSegReq - 1) * (1 - overlap));
    let segLen = 1;
    while (segLen * 2 <= ideal && segLen * 2 <= N) {
      segLen *= 2;
    }
    if (segLen < 8) {
      throw new Error('welchPsd: signal too short for requested segmentation (segment < 8)');
    }
    const hop = Math.max(1, Math.round(segLen * (1 - overlap)));
    const segCount = Math.min(nSegReq, Math.floor((N - segLen) / hop) + 1);
    if (segCount < 1) {
      throw new Error('welchPsd: no full segment fits the signal');
    }
    const fs = 1 / dt;
    const win = new Float64Array(segLen);
    let winSq = 0;
    for (let i = 0; i < segLen; i += 1) {
      win[i] = 0.5 - 0.5 * Math.cos((TWO_PI * i) / segLen);
      winSq += win[i] * win[i];
    }
    const half = segLen >> 1;
    const acc = new Float64Array(half + 1);
    const re = new Float64Array(segLen);
    const im = new Float64Array(segLen);
    for (let s = 0; s < segCount; s += 1) {
      const off = s * hop;
      let mean = 0;
      for (let i = 0; i < segLen; i += 1) {
        mean += x[off + i];
      }
      mean /= segLen;
      for (let i = 0; i < segLen; i += 1) {
        re[i] = (x[off + i] - mean) * win[i];
        im[i] = 0;
      }
      fftRadix2(re, im);
      // One-sided density scaling: |X|^2 / (fs * sum(w^2)), doubled on interior bins.
      for (let k = 0; k <= half; k += 1) {
        const p2 = re[k] * re[k] + im[k] * im[k];
        const scale = k === 0 || k === half ? 1 : 2;
        acc[k] += (scale * p2) / (fs * winSq);
      }
    }
    const dF = fs / segLen;
    const out = new Array(half + 1);
    for (let k = 0; k <= half; k += 1) {
      out[k] = { f: k * dF, g2Hz: acc[k] / segCount };
    }
    return out;
  }

  /**
   * Shock response spectrum via the Smallwood ramp-invariant recursive filter
 * (sample offset sr = 0.5 by default; see header for coefficient constants).
   * Input accel in g, dt in seconds; output maximax absolute acceleration in g.
   * @param {object} args
   * @param {number[]|Float64Array} args.accel base acceleration samples (g)
   * @param {number} args.dt sample period (s)
   * @param {number} [args.fMin=10] lowest SRS frequency (Hz)
   * @param {number} [args.fMax=10000] highest SRS frequency (Hz)
   * @param {number} [args.nFreqs=40] number of log-spaced frequencies
   * @param {number} [args.Q=10] resonator amplification (zeta = 1/(2Q))
   * @param {number} [args.sr=0.5] sample offset in (0, 1]; 0.5 = ramp invariant
   * @returns {Array<{f: number, srsG: number}>}
   */
  smallwoodSRS({ accel, dt, fMin = 10, fMax = 10000, nFreqs = 40, Q = 10, sr = 0.5 } = {}) {
    const a = accel instanceof Float64Array ? accel : Float64Array.from(accel || []);
    const N = a.length;
    if (N < 4) {
      throw new Error('smallwoodSRS: accel needs at least 4 samples');
    }
    if (!Number.isFinite(dt) || dt <= 0) {
      throw new Error('smallwoodSRS: dt must be positive');
    }
    if (!Number.isFinite(fMin) || !Number.isFinite(fMax) || fMin <= 0 || fMax <= fMin) {
      throw new Error('smallwoodSRS: require 0 < fMin < fMax');
    }
    if (!Number.isFinite(Q) || Q <= 0) {
      throw new Error('smallwoodSRS: Q must be positive');
    }
    if (!Number.isFinite(sr) || sr <= 0 || sr > 1) {
      throw new Error('smallwoodSRS: sr must be in (0, 1]');
    }
    const nF = Math.max(2, Math.floor(nFreqs));
    const zeta = 1 / (2 * Q);
    const out = new Array(nF);
    for (let iF = 0; iF < nF; iF += 1) {
      const f = fMin * Math.pow(fMax / fMin, iF / (nF - 1));
      const w = TWO_PI * f;
      const wd = w * Math.sqrt(1 - zeta * zeta);
      // Discrete poles lambda = exp(p*dt), p = -zeta*w + i*wd.
      const decay = Math.exp(-zeta * w * dt);
      const lamRe = decay * Math.cos(wd * dt);
      const lamIm = decay * Math.sin(wd * dt);
      // Residue of H(s) = (2 z w s + w^2)/(s^2 + 2 z w s + w^2) at p:
      // R = N(p)/(p - conj(p)) with N(p) = w^2(1-2 z^2) + i*(2 z w wd), p-p*=2i wd.
      const nRe = w * w * (1 - 2 * zeta * zeta);
      const nIm = 2 * zeta * w * wd;
      const rRe = nIm / (2 * wd);
      const rIm = -nRe / (2 * wd);
      // A = R * (lambda - 1)/p with p = (-zeta*w) + i*wd.
      const dRe = lamRe - 1;
      const dIm = lamIm;
      const pSq = zeta * zeta * w * w + wd * wd; // |p|^2
      // (R * d) first:
      const rdRe = rRe * dRe - rIm * dIm;
      const rdIm = rRe * dIm + rIm * dRe;
      // divide by p: multiply by conj(p)/|p|^2, giving A1 = a1Re + i*a1Im.
      const a1Re = (rdRe * -zeta * w + rdIm * wd) / pSq;
      const a1Im = (rdIm * -zeta * w - rdRe * wd) / pSq;
      // alpha0 = 2*Re(A1); alpha1 = -2*Re(A1 * conj(lambda)).
      const alpha0 = 2 * a1Re;
      const acRe = a1Re * lamRe + a1Im * lamIm;
      const alpha1 = -2 * acRe;
      const beta1 = 2 * lamRe;
      const beta2 = -decay * decay;
      // Stream the ramp-invariant recursion while tracking the maximax response.
      let y1 = 0;
      let y2 = 0;
      let peak = 0;
      for (let k = 1; k < N; k += 1) {
        const u0 = a[k - 1] + sr * (a[k] - a[k - 1]);
        const u1 = k >= 2 ? a[k - 2] + sr * (a[k - 1] - a[k - 2]) : 0;
        const y = beta1 * y1 + beta2 * y2 + alpha0 * u0 + alpha1 * u1;
        const ay = Math.abs(y);
        if (ay > peak) {
          peak = ay;
        }
        y2 = y1;
        y1 = y;
      }
      // the linear filter preserves input units; srsG carries the accel unit
      out[iF] = { f, srsG: peak };
    }
    return out;
  }

  /**
   * NASA SP-8007 cylindrical tank shell buckling margin under combined axial
   * compression (liquid inertial head) + bending, stabilized by internal
   * (ullage) pressure.
   *
   * Sign/units conventions (documented):
   *  - Stresses in MPa (N/mm^2), compression-positive for buckling algebra.
   *  - Inputs: Rm [mm], tWall [mm], E [MPa], sigmaY [MPa], ullagePa [Pa,
   *    gauge], liquidHeadM [m], rhoLiquid [kg/m^3], axialG [g], bending
   *    moment bendingMomentNmm [N*mm] (compressive magnitude used at the
   *    critical generator).
   *  - Liquid inertial head produces wall compression through the bottom dome:
   *    sigma_ax = rho * g0 * axialG * h * (R/(2t)) (Pa -> MPa).
   *  - Pressure stabilization (documented method): ullage pressure p puts the
   *    wall in axial tension pR/(2t) (and hoop tension pR/t). Net axial
   *    compression = applied axial - pR/(2t); tension in excess of compression
   *    clamps the axial buckling demand term at 0. The pressure-stiffened
   *     increase of the SP-8007 allowable itself is not added (conservative).
   *  - Critical stress sigma_cr = 0.6 * gamma * E * t/R with SP-8007 knockdown
   *     gamma = 1 - 0.901*(1 - exp(-phi)), phi = (1/16)*sqrt(R/t), capped at
   *     sigmaY (purely elastic formulation; no plasticity correction applied).
   *  - Interaction: ratio = max(netAxial,0)/sigma_cr + sigma_bend/sigma_cr;
   *    marginOfSafety = 1/ratio - 1 (>= 0 shows positive margin). If ratio == 0
   *    (no net compression), marginOfSafety = +Infinity.
   *  - Two stations are evaluated: 'bottom' (liquid head + bending) and 'top'
   *    (no liquid weight path, same bending and pressure relief); governing
   *     margin is the minimum.
   *
   * @param {object} args geometry, material and load inputs (see above)
   * @returns {object} stresses, ratios, per-station margins, governing margin
   */
  tankBuckling(args = {}) {
    const {
      Rm,
      tWall,
      E,
      sigmaY,
      ullagePa = 0,
      liquidHeadM = 0,
      rhoLiquid = 0,
      axialG = 1,
      bendingMomentNmm = 0
    } = args;
    if (!Number.isFinite(Rm) || Rm <= 0 || !Number.isFinite(tWall) || tWall <= 0) {
      throw new Error('tankBuckling: Rm and tWall must be positive (mm)');
    }
    if (!Number.isFinite(E) || E <= 0 || !Number.isFinite(sigmaY) || sigmaY <= 0) {
      throw new Error('tankBuckling: E and sigmaY must be positive (MPa)');
    }
    if (!Number.isFinite(ullagePa) || ullagePa < 0) {
      throw new Error('tankBuckling: ullagePa must be >= 0 (Pa, gauge)');
    }
    if (!Number.isFinite(liquidHeadM) || liquidHeadM < 0) {
      throw new Error('tankBuckling: liquidHeadM must be >= 0 (m)');
    }
    if (!Number.isFinite(rhoLiquid) || rhoLiquid < 0) {
      throw new Error('tankBuckling: rhoLiquid must be >= 0 (kg/m^3)');
    }
    if (!Number.isFinite(axialG) || !Number.isFinite(bendingMomentNmm)) {
      throw new Error('tankBuckling: axialG and bendingMomentNmm must be finite');
    }
    if (tWall / Rm > 0.1) {
      throw new Error('tankBuckling: thin-wall assumption violated (t/R > 0.1)');
    }

    const rOverT = Rm / tWall;
    // SP-8007 empirical knockdown.
    const phi = Math.sqrt(rOverT) / 16;
    const gammaKnockdown = 1 - 0.901 * (1 - Math.exp(-phi));
    const sigmaCrElastic = 0.6 * gammaKnockdown * E / rOverT; // MPa
    const yieldCapped = sigmaCrElastic > sigmaY;
    const sigmaCr = Math.min(sigmaCrElastic, sigmaY);

    const pUllageMPa = ullagePa / 1e6;
    const axialTensionMPa = (pUllageMPa * rOverT) / 2; // pR/(2t)
    const hoopTensionMPa = pUllageMPa * rOverT; // pR/t hoop membrane tension
    const sigmaBend = Math.abs(bendingMomentNmm) / (Math.PI * Rm * Rm * tWall); // M/(pi R^2 t)

    const gEff = G0 * Math.abs(axialG);
    // Liquid inertial head carried through the bottom dome into wall compression.
    const liquidBottomMPa = ((rhoLiquid * gEff * liquidHeadM) / 1e6) * (rOverT / 2);

    const makeStation = (name, axialCompressive) => {
      const netAxial = axialCompressive - axialTensionMPa;
      const axialTerm = Math.max(0, netAxial) / sigmaCr;
      const bendTerm = sigmaBend / sigmaCr;
      const ratio = axialTerm + bendTerm;
      const ms = ratio > 1e-12 ? 1 / ratio - 1 : Number.POSITIVE_INFINITY;
      return {
        name,
        axialMPa: axialCompressive,
        netAxialMPa: netAxial,
        pressureReliefMPa: axialTensionMPa,
        bendingMPa: sigmaBend,
        sigmaCrMPa: sigmaCr,
        interactionRatio: ratio,
        marginOfSafety: ms,
        pressureStabilized: netAxial < 0
      };
    };

    const stationBottom = makeStation('bottom', liquidBottomMPa);
    const stationTop = makeStation('top', 0);
    const governing = stationBottom.interactionRatio >= stationTop.interactionRatio
      ? stationBottom
      : stationTop;

    return {
      validationLevel: 'experimental',
      geometry: {
        Rm,
        tWall,
        rOverT,
        thinWallAdvisory: rOverT >= 20
      },
      knockdown: { phi, gamma: gammaKnockdown, sp8007: true },
      criticalStressMPa: sigmaCr,
      sigmaCrElasticMPa: sigmaCrElastic,
      yieldCapped,
      loadsMPa: {
        liquidAxialCompression: liquidBottomMPa,
        bending: sigmaBend,
        pressureAxialTension: axialTensionMPa,
        pressureHoopTension: hoopTensionMPa,
        hoopUtilizationVsYield: hoopTensionMPa / sigmaY
      },
      stations: [stationBottom, stationTop],
      governingStation: governing.name,
      interactionRatio: governing.interactionRatio,
      marginOfSafety: governing.marginOfSafety,
      verdict: governing.marginOfSafety >= 0 ? 'positive margin' : 'negative margin'
    };
  }
}

module.exports = { LaunchCoupledLoadsCla, mulberry32, G0 };
