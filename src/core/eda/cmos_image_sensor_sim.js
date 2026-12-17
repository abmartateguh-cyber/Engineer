/**
 * CMOS Image Sensor Silicon Simulation — 4T-PPD Active Pixel Chain
 *
 * REAL DEVICE-PHYSICS CHAIN (no mocks, no shortcuts):
 *   1. Photocurrent integration: N_e = A_pix * integrate(Phi(lambda) QE(lambda) dlambda) * t,
 *      Poisson shot noise (seeded), full-well saturation (default 20000 e-).
 *   2. Dark current I_d(T) = I_d(T0) (T/T0)^3
 *      exp[q/k_B (Eg(T0)/(2T0) − Eg(T)/(2T))] — the standard
 *      diffusion/double-activation scaling (the Eg0 half-bandgap term is
 *      evaluated at the REFERENCE temperature T0), with Si bandgap
 *      temperature dependence Eg(T) = Eg0 - a T^2/(T + b) (Varshni).
 *   3. Floating-diffusion conversion gain U = q / C_FD (3 fF default =>
 *      ~53.4 uV/e-), TX transfer efficiency, image-lag fraction.
 *   4. Reset noise: kTC = sqrt(kT/C_FD) (V rms) on the reset level — the
 *      RESET SAMPLE carries it; CDS output (S - R) removes it because the
 *      same kTC sample appears in both readings (correlated).
 *   5. PRNU (multiplicative per-pixel) + DSNU (additive), seeded maps.
 *   6. PGA gain = 10^(dB/20) on the CDS voltage; column-parallel 12-bit ADC
 *      with quantization (VFS param, saturation).
 *   7. Bayer CFA RGGB mosaic with inter-pixel optical crosstalk (kernel).
 *   8. MIPI CSI-2 D-PHY style packetization: 4-lane byte distribution with
 *      packet header (DI + word count), header ECC (secure Hamming(8,4) over
 *      the 3 header bytes) and CRC-16/CCITT-FALSE over the payload,
 *      LPDT-stop followed; parser validates and detects single-bit corruption.
 *
 * CRC reference: CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF, no reflection,
 * no xor-out) has the published check value 0x29B1 for ASCII "123456789".
 *
 * WARNING: experimental research module; not a silicon-verified model.
 *
 * @version 1.1.0-tier1
 */
'use strict';

const K_B = 1.380649e-23;
const Q_E = 1.602176634e-19;

/** Deterministic seeded RNG (mulberry32). */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF, refin=false, refout=false). */
function crc16Ccitt(bytes) {
  let crc = 0xFFFF;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= (bytes[i] & 0xFF) << 8;
    for (let b = 0; b < 8; b++) {
      if (crc & 0x8000) crc = ((crc << 1) ^ 0x1021) & 0xFFFF;
      else crc = (crc << 1) & 0xFFFF;
    }
  }
  return crc >>> 0;
}



/** MIPI CSI-2 style packet header ECC: (24,18) Hamming SEC-DED over the 24
 *  header data bits (DI + 16-bit word count). Parity positions 1, 2, 4, 8, 16
 *  plus an overall parity bit at position 24 give distance 4: every single-bit
 *  flip is correctable (syndrome localizes it) and every double-bit flip is
 *  detectable. Returned in the low 6 bits of the byte.
 */
function headerEcc(b0, b1, b2) {
  const dataBits = [];
  // Bit order: header word bits LSB-first across (DI, WC_lsb, WC_msb) — the
  // WC is transmitted LSB-first per the packer.
  // (30,24) shortened extended Hamming SEC-DED: the 24 header data bits are
  // laid into codeword positions 1..29 (parity at 1, 2, 4, 8, 16; data at all
  // other positions), and position 30 carries the overall even-parity bit.
  // Distance 4 => every single-bit header flip is correctable (syndrome
  // localizes it) and every double-bit flip is detectable.
  for (const byteVal of [b0 & 0xFF, b1 & 0xFF, b2 & 0xFF]) {
    for (let pos = 0; pos < 8; pos++) dataBits.push((byteVal >> pos) & 1);
  }
  const PARITY_POSITIONS = [1, 2, 4, 8, 16];
  const OVERALL_POSITION = 30;
  const code = new Array(OVERALL_POSITION + 1).fill(0); // 1-indexed positions 1..30
  const dataPositions = [];
  for (let cpos = 1; cpos <= 29; cpos++) {
    if (PARITY_POSITIONS.includes(cpos)) continue;
    dataPositions.push(cpos);
  }
  for (let i = 0; i < dataBits.length; i++) code[dataPositions[i]] = dataBits[i];

  let ecc = 0;
  // Parity bits at 1,2,4,8,16: each covers the codeword positions whose
  // binary index contains that power of two (excluding parity positions).
  for (let k = 0; k < 5; k++) {
    const parityPos = 1 << k;
    let acc = 0;
    for (let cpos = 1; cpos <= 29; cpos++) {
      if ((cpos & parityPos) !== 0 && !PARITY_POSITIONS.includes(cpos)) acc ^= code[cpos];
    }
    code[parityPos] = acc;
    ecc |= acc << k;
  }
  // Overall parity (position 30): even parity over positions 1..29.
  let ones = 0;
  for (let cpos = 1; cpos <= 29; cpos++) ones ^= code[cpos];
  code[OVERALL_POSITION] = ones;
  ecc |= ones << 5;
  return ecc & 0x3F;
}

class CmosImageSensorSim {
  constructor(options = {}) {
    const o = options || {};
    this.rows = o.rows || 48;
    this.cols = o.cols || 48;
    this.pixelPitchUm = o.pixelPitchUm || 4.0;
    this.fullWell = o.fullWell || 20000;
    this.readNoiseE = o.readNoiseE || 3.5;
    this.cfdFemtoFarad = o.cfdFemtoFarad || 3.0;
    this.darkCurrentAmpAt300K = o.darkCurrentAmpAt300K || 8.0e-18; // ~50 e-/s per pixel at 300 K
    // (per-pixel amps at 300 K; the cm2-referenced density ~5e-11 A/cm2 times
    //  the 16 um2 pixel area)
    this.prnuSigma = o.prnuSigma === undefined ? 0.005 : o.prnuSigma;
    this.dsnuErms = o.dsnuErms === undefined ? 2.0 : o.dsnuErms;
    this.txTransferEff = o.txTransferEff === undefined ? 0.999 : o.txTransferEff;
    this.lagFraction = o.lagFraction || 0;
    this.adBits = o.adBits || 12;
    this.adcVfs = o.adcVfs || 2.0; // V full-scale input span at the ADC
    this.powUm = (o.powUm === undefined ? 400 : o.powUm); // fit range upper lambda
    this.rng = mulberry32(o.seed === undefined ? 42 : o.seed);
  }

  setRng(seed) {
    this.rng = mulberry32(seed);
  }

  /** Poisson sample (Knuth for small lambda, normal approx for large). */
  _poisson(lambda, rng) {
    if (lambda <= 0) return 0;
    if (lambda < 30) {
      const L = Math.exp(-lambda);
      let k = 0, p = 1;
      do { k++; p *= rng(); } while (p > L);
      return k - 1;
    }
    // Box-Muller normal approx (Poisson ~ N(lambda, lambda) above ~30)
    const u1 = Math.max(rng(), 1e-12), u2 = rng();
    const g = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * g));
  }

  varshniBandgap(T) {
    // Eg(T) in eV for Si: Eg0=1.17 eV, a=4.73e-4 eV/K, b=636 K
    return 1.17 - (4.73e-4 * T * T) / (T + 636);
  }

  darkCurrentAmp(T) {
    const T0 = 300;
    const ratio = T / T0;
    const eg = this.varshniBandgap(T);
    const eg0 = this.varshniBandgap(T0);
    // Standard diffusion-limited law: exp[q/k_B (Eg(T0)/(2T0) − Eg(T)/(2T))].
    // The previous form folded eg0 into the SINGLE live-T exponential
    // ((eg0 − eg)/2 · q/(kB·T)), which re-evaluated the reference half-gap at
    // the live T and flattened the thermal slope (Si doubling every ~51 K
    // instead of the ~8 K the published scaling gives). The documented
    // (T/T0)^3 prefactor of the diffusion current is kept.
    return this.darkCurrentAmpAt300K
      * Math.pow(ratio, 3)
      * Math.exp((Q_E * (eg0 / (2 * T0) - eg / (2 * T))) / K_B);
  }

  /** Quantum efficiency curve per lambda (um), piecewise-physical defaults. */
  qe(lambdaUm) {
    if (lambdaUm < 0.35) return Math.max(0, 0.35 - (0.35 - lambdaUm) * 3.5);
    if (lambdaUm > 1.05) return Math.max(0, 0.18 - (lambdaUm - 1.05) * 2.5);
    if (lambdaUm < 0.45) return 0.35 + (lambdaUm - 0.35) * 1.8;
    if (lambdaUm < 0.65) return 0.72 - Math.abs(lambdaUm - 0.55) * 0.25;
    if (lambdaUm < 0.85) return 0.6 - (lambdaUm - 0.65) * 1.4;
    return Math.max(0.03, 0.32 - (lambdaUm - 0.85) * 0.7);
  }

  /** Integrated photo-electrons per pixel for a spectral photon map. */
  integratePhotoelectrons({ photonMap, exposureTimeS }) {
    const areaUm2 = this.pixelPitchUm * this.pixelPitchUm;
    let nPhotons = 0;
    let nEIdeal = 0;
    for (const entry of photonMap || []) {
      const lambda = Number(entry.lambdaUm);
      const flux = Number(entry.photonsPerUm2PerS);
      if (!Number.isFinite(lambda) || !(lambda > 0)) {
        throw new Error(`lambdaUm must be a positive finite wavelength; got ${lambda}`);
      }
      if (!(flux >= 0)) throw new Error('photonsPerUm2PerS must be >= 0');
      const photons = flux * areaUm2 * exposureTimeS;
      nPhotons += photons;
      nEIdeal += photons * this.qe(lambda);
    }
    return { nPhotons, nEIdeal };
  }

  /** Bayer CFA: apply the RGGB mosaic (optional crosstalk kernel). */
  applyCfa(colorPlanes, { crosstalkDb = -28 } = {}) {
    // colorPlanes: {R: 2D, G: 2D, B: 2D}; crosstalk: adjacent leakage factor
    const { rows, cols } = this;
    for (const name of ['R', 'G', 'B']) {
      const plane = colorPlanes ? colorPlanes[name] : null;
      if (!Array.isArray(plane) || plane.length !== rows) {
        throw new Error(`applyCfa: colorPlanes.${name} must be a rows=${rows} 2D plane`);
      }
      for (let r = 0; r < rows; r++) {
        if (!Array.isArray(plane[r]) || plane[r].length !== cols) {
          throw new Error(`applyCfa: colorPlanes.${name}[${r}] must have cols=${cols} samples`);
        }
        for (let c = 0; c < cols; c++) {
          if (!Number.isFinite(plane[r][c])) {
            throw new Error(`applyCfa: colorPlanes.${name}[${r}][${c}] must be a finite pixel value`);
          }
        }
      }
    }
    const xtalk = Math.pow(10, crosstalkDb / 20);
    const raw = [];
    for (let r = 0; r < rows; r++) {
      const row = [];
      for (let c = 0; c < cols; c++) {
        let v;
        if (r % 2 === 0 && c % 2 === 0) v = colorPlanes.R[r][c];
        else if (r % 2 === 1 && c % 2 === 1) v = colorPlanes.B[r][c];
        else v = colorPlanes.G[r][c];
        // neighbor leakage via the crosstalk factor (pixel/pixel isolation)
        let leak = 0;
        if (r > 0) leak += xtalk * 0.25 * (raw.length ? raw[r - 1][c] : 0);
        if (c > 0) leak += xtalk * 0.25 * row[c - 1];
        row.push(v + leak);
      }
      raw.push(row);
    }
    return raw;
  }

  /**
   * Full 4T-PPD readout chain.
   * @returns {{digital: number[][], rowCount, colCount, metadata}}
   */
  simulateFrame({ photonMap, exposureTimeS, tK = 300, gainDb = 6, cds = true }) {
    if (!(exposureTimeS > 0)) throw new Error('exposureTimeS must be positive');
    const { rows, cols, rng } = this;

    const { nEIdeal } = this.integratePhotoelectrons({ photonMap, exposureTimeS });

    // per-pixel maps: PRNU multiplicative (seeded), DSNU additive
    const prnu = [];
    const dsnuE = [];
    for (let r = 0; r < rows; r++) {
      const prow = [], drow = [];
      for (let c = 0; c < cols; c++) {
        prow.push(1 + this.prnuSigma * this._gauss());
        drow.push(this.dsnuErms * this._gauss());
      }
      prnu.push(prow);
      dsnuE.push(drow);
    }

    // dark current electrons during integration (shot noise per pixel)
    const Idark = this.darkCurrentAmp(tK);
    const nEdarkMean = (Idark * exposureTimeS) / Q_E;

    const CFD = this.cfdFemtoFarad * 1e-15;
    const uVePerE = Q_E / CFD; // conversion gain V per electron
    const ktcV = Math.sqrt((K_B * tK) / CFD); // reset noise V rms

    const digital = [];
    let sumE = 0, sumEIdeal = 0, satCount = 0, sumCode = 0, sumSq = 0;
    for (let r = 0; r < rows; r++) {
      const row = [];
      for (let c = 0; c < cols; c++) {
        // photoelectrons: Poisson + PRNU modulation
        const lam = nEIdeal * prnu[r][c];
        let ne = this._poisson(lam, rng);
        // dark shot noise
        ne += this._poisson(nEdarkMean * prnu[r][c], rng);
        // DSNU additive electrons
        ne += dsnuE[r][c];
        // read noise (Gaussian)
        ne += this.readNoiseE * this._gauss();
        // TX transfer loss + image lag
        ne = ne * this.txTransferEff + this.lagFraction * ne;
        // full-well saturation
        const saturatedFWC = ne >= this.fullWell;
        if (ne > this.fullWell) ne = this.fullWell;
        // floating diffusion voltage + reset noise sample
        const signalV = ne * uVePerE;
        const resetV = this._gauss() * ktcV;
        // CDS semantics: with CDS the FD level was reset-subtracted at the
        // sense node (the kTC sample cancels); without CDS the kTC residual
        // rides on the signal path
        const vOut = (cds ? signalV : signalV + resetV) * Math.pow(10, gainDb / 20);
        const code = this._adcQuantize(vOut);
        row.push(code);
        sumE += ne;
        sumEIdeal += nEIdeal;
        sumCode += code;
        sumSq += code * code;
        if (saturatedFWC) satCount++;
      }
      digital.push(row);
    }
    const nPx = rows * cols;
    const meanCode = sumCode / nPx;
    return {
      digital,
      rowCount: rows,
      colCount: cols,
      metadata: {
        // Ideal photoelectrons only (Poisson before PRNU/dark/DSNU/read
        // additions); electronsPerPixelMean carries the full stack.
        photoelectronsMean: sumEIdeal / nPx,
        electronsPerPixelMean: sumE / nPx,
        meanCode,
        codeStdDev: Math.sqrt(Math.max(sumSq / nPx - meanCode * meanCode, 0)),
        saturationFraction: satCount / nPx,
        digitalFullScale: (1 << this.adBits) - 1,
        ktcUrms: ktcV * 1e6,
        uVPerE: uVePerE * 1e6,
        integrationMode: cds ? 'CDS' : 'non-CDS'
      }
    };
  }

  _gauss() {
    const u1 = Math.max(this.rng(), 1e-12);
    const u2 = this.rng();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }

  _adcQuantize(v) {
    const lsb = this.adcVfs / (1 << this.adBits);
    const raw = Math.round(v / lsb);
    return Math.max(0, Math.min((1 << this.adBits) - 1, raw));
  }

  /**
   * MIPI CSI-2 style packetization: RAW12 payload, 4 lanes, byte-per-lane
   * round-robin distribution, CRC-16/CCITT-FALSE over the payload bytes,
   * header ECC (documented compact Hamming layout over the 3 header bytes).
   * @returns {{lanes: number[][], headerBytes: number[], ecc: number, crc: number}}
   */
  packetize({ pixelArray, lanes = 4, payloadType = 'RAW12' }) {
    if (!Array.isArray(pixelArray) || !Array.isArray(pixelArray[0])) {
      throw new Error('packetize: pixelArray 2D required');
    }
    // CSI-2 payload data types: RAW8 0x2A, RAW10 0x2B, RAW12 0x2C.
    const DATA_ID_BY_TYPE = { RAW8: 0x2A, RAW10: 0x2B, RAW12: 0x2C };
    const dataType = String(payloadType || 'RAW12').toUpperCase();
    const dataId = DATA_ID_BY_TYPE[dataType];
    if (dataId === undefined) {
      throw new Error(`packetize: unsupported payloadType "${payloadType}" (use RAW8 | RAW10 | RAW12)`);
    }
    const packers = {
      RAW8: (flat) => {
        const out = [];
        for (let i = 0; i < flat.length; i++) out.push(flat[i] & 0xFF);
        return out;
      },
      RAW10: (flat) => {
        const out = [];
        // 4 pixels per 5-byte group; the final group of a line whose pixel
        // count is not a multiple of 4 is zero-padded per pixel (`?? 0`, the
        // CSI-2 PIX-padding convention — same tail handling as RAW12). The
        // old `i + 3 < flat.length + 1` bound silently DROPPED the 1–3 tail
        // pixels of every such line.
        for (let i = 0; i < flat.length; i += 4) {
          const p = [flat[i], flat[i + 1] ?? 0, flat[i + 2] ?? 0, flat[i + 3] ?? 0];
          out.push(p[0] & 0xFF, ((p[0] >> 8) & 0x03) | ((p[1] & 0x3F) << 2), ((p[1] >> 6) & 0x0F) | ((p[2] & 0x0F) << 4), ((p[2] >> 4) & 0x3F) | ((p[3] & 0x03) << 6), (p[3] >> 2) & 0xFF);
        }
        return out;
      },
      RAW12: (flat) => {
        const out = [];
        for (let i = 0; i < flat.length; i += 2) {
          const p0 = flat[i];
          const p1 = flat[i + 1] !== undefined ? flat[i + 1] : 0;
          out.push(p0 & 0xFF, ((p0 >> 8) & 0x0F) | ((p1 & 0x0F) << 4), (p1 >> 4) & 0xFF);
        }
        return out;
      }
    };
    const maxBits = { RAW8: 0xFF, RAW10: 0x03FF, RAW12: 0x0FFF };
    const rows = pixelArray.map((row) => row.map((v) => Math.max(0, Math.min(maxBits[dataType], v | 0))));
    // RAW10 groups belong to a CSI-2 line. Pad each row independently so a
    // short line's tail cannot be completed with pixels from the next line.
    const payload = dataType === 'RAW10'
      ? rows.flatMap((row) => packers.RAW10(row))
      : packers[dataType](rows.flat());
    const wordCount = payload.length;
    // MIPI CSI-2 transmits the 16-bit Word Count LSB-first over the lanes.
    const header = [dataId, wordCount & 0xFF, (wordCount >> 8) & 0xFF];
    const ECC = headerEcc(header[0], header[1], header[2]);
    const CRC = crc16Ccitt(payload);

    // MIPI CSI-2 lane distribution: byte-per-lane round-robin over the full
    // packet (header + ECC + payload + CRC), so lane k carries bytes k, k+L, ...
    const stream = [...header, ECC, ...payload, CRC & 0xFF, (CRC >> 8) & 0xFF];
    const laneStreams = Array.from({ length: lanes }, () => []);
    for (let i = 0; i < stream.length; i++) laneStreams[i % lanes].push(stream[i]);
    return {
      lanes: laneStreams,
      headerBytes: header,
      ecc: ECC,
      crc: CRC,
      stream,
      dataType,
      dataIdByType: DATA_ID_BY_TYPE
    };
  }

  /**
   * Parse back: reconstructs the byte stream from lanes (exact inverse of the
   * round-robin distribution: stream[k] = lanes[k % L][k / L | 0]), then
   * validates ECC + CRC and unpacks pixels per the header data type.
   * @returns {{valid: boolean, eccOK, crcOK, pixels: number[]}}
   */
  parsePackets(streamOrLanes) {
    // Lanes input: an array of byte arrays (e.g. packetize's {lanes} output).
    // A flat byte stream passes through untouched.
    const isLanes =
      Array.isArray(streamOrLanes) &&
      streamOrLanes.length > 0 &&
      Array.isArray(streamOrLanes[0]);
    let stream;
    if (isLanes) {
      // Exact inverse of the round-robin distribution:
      // stream[k] = lanes[k % L][floor(k / L)] while it exists.
      const laneCount = streamOrLanes.length;
      stream = [];
      for (let k = 0; ; k++) {
        const lane = streamOrLanes[k % laneCount];
        const idx = Math.floor(k / laneCount);
        if (!Array.isArray(lane) || idx >= lane.length) break;
        stream.push(lane[idx]);
      }
    } else {
      stream = streamOrLanes.slice();
    }
    if (stream.length < 4) return { valid: false, eccOK: false, crcOK: false, pixels: [] };
    const dataId = stream[0], wcL = stream[1], wcM = stream[2], ecc = stream[3];
    const wordCount = wcL | (wcM << 8); // LSB-first Word Count (matches pack)
    const eccCalc = headerEcc(dataId, wcL, wcM);
    const eccOK = eccCalc === ecc;
    if (stream.length < 4 + wordCount + 2) return { valid: false, eccOK, crcOK: false, pixels: [] };
    const payload = stream.slice(4, 4 + wordCount);
    const crcRx = (stream[4 + wordCount] | (stream[5 + wordCount] << 8));
    const crcOK = crc16Ccitt(payload) === crcRx;
    // unpack per the packet data type (RAW8 1 byte/pixel, RAW10 4 px/5 bytes, RAW12 2 px/3 bytes)
    const pixels = [];
    if (dataId === 0x2A) {
      for (let i = 0; i < payload.length; i++) pixels.push(payload[i] & 0xFF);
    } else if (dataId === 0x2B) {
      for (let i = 0; i + 4 < payload.length; i += 5) {
        const b0 = payload[i], b1 = payload[i + 1], b2 = payload[i + 2], b3 = payload[i + 3], b4 = payload[i + 4];
        const p0 = (b0 | ((b1 & 0x03) << 8)) & 0x03FF;
        const p1 = (((b1 >> 2) & 0x3F) | ((b2 & 0x0F) << 6)) & 0x03FF;
        const p2 = (((b2 >> 4) & 0x0F) | ((b3 & 0x3F) << 4)) & 0x03FF;
        const p3 = (((b3 >> 6) & 0x03) | (b4 << 2)) & 0x03FF;
        pixels.push(p0, p1, p2, p3);
      }
    } else {
      for (let i = 0; i + 2 < payload.length; i += 3) {
        const p0 = payload[i] | ((payload[i + 1] & 0x0F) << 8);
        const p1 = ((payload[i + 1] >> 4) & 0x0F) | (payload[i + 2] << 4);
        pixels.push(p0, p1 & 0x0FFF);
      }
    }
    return { valid: eccOK && crcOK, eccOK, crcOK, pixels, dataId };
  }
}

module.exports = { CmosImageSensorSim, crc16Ccitt, headerEcc, mulberry32 };
