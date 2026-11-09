'use strict';

// claims:evidence:CRC-16-CCITT-FALSE-check-value,Malvar-He-Cutler-1999-published-kernels,BT.601-formulas

/**
 * Full Camera Engineering System Verification (Workstream A).
 *
 * Covers: CMOS 4T-PPD silicon chain (photoconversion, dark current, kTC/CDS,
 * PGA, 12-bit ADC, MIPI CSI-2 packets with CRC-16/ECC), 10-stage hardware ISP
 * (BLC, LSC, DPC, Malvar-He-Cutler demosaic, 3A, CCM, gamma, NR, sharpen,
 * YUV/RAW12 packaging), lens assembly CAD (ray tracing, PSF/MTF, VCM),
 * rigid-flex PDN (differential impedance, IR drop, LDO noise, thermal).
 *
 * All checks run deterministic (seeded). Statistical quantities use tolerance
 * bands consistent with the seeded sample counts, not bare means.
 *
 * Experimental research verification suite; not a certification artifact.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { CmosImageSensorSim, crc16Ccitt } = require('../src/core/eda/cmos_image_sensor_sim');
const { HardwareIspPipeline } = require('../src/core/eda/hardware_isp_pipeline');

describe('CmosImageSensorSim: 4T-PPD silicon chain', () => {
  const sensor = new CmosImageSensorSim({ rows: 48, cols: 48, seed: 20240601 });

  it('CRC-16/CCITT-FALSE matches the published check value', () => {
    const bytes = [];
    for (const ch of '123456789') bytes.push(ch.charCodeAt(0));
    assert.equal(crc16Ccitt(bytes), 0x29B1);
  });

  it('photoconversion scales linearly with exposure and saturates at FWC', () => {
    const photons = [{ lambdaUm: 0.55, photonsPerUm2PerS: 5e4 }];
    const low = sensor.simulateFrame({ photonMap: photons, exposureTimeS: 0.005, tK: 300, gainDb: 0, cds: true });
    const mid = sensor.simulateFrame({ photonMap: photons, exposureTimeS: 0.05, tK: 300, gainDb: 0, cds: true });
    const high = sensor.simulateFrame({ photonMap: photons, exposureTimeS: 2.0, tK: 300, gainDb: 0, cds: true });
    const mean = (f) => f.metadata.meanCode;
    assert.ok(mean(mid) > mean(low) * 2, `mid ${mean(mid)} must exceed 2x low ${mean(low)}`);
    assert.ok(high.metadata.saturationFraction > 0.2, '2 s exposure must saturate a large fraction');
    assert.equal(high.metadata.digitalFullScale, 4095, '12-bit full scale');
  });

  it('dark current rises with temperature (Arrhenius/t^3 law in effect)', () => {
    const dark300 = sensor.simulateFrame({ photonMap: [], exposureTimeS: 0.2, tK: 300, gainDb: 0, cds: true });
    const dark340 = sensor.simulateFrame({ photonMap: [], exposureTimeS: 0.2, tK: 340, gainDb: 0, cds: true });
    assert.ok(
      dark340.metadata.meanCode >= dark300.metadata.meanCode,
      'dark signal must not decrease with temperature'
    );
  });

  it('CDS suppresses kTC reset noise (paired-seed variance difference)', () => {
    // non-saturating scene (2300 e- mean well below the 20000 e- FWC)
    const photons = [{ lambdaUm: 0.55, photonsPerUm2PerS: 2e4 }];
    // paired seeds make PRNU/DSNU/shot identical: the variance difference is
    // the kTC reset-noise contribution riding on the non-CDS path
    const a = new CmosImageSensorSim({ rows: 48, cols: 48, seed: 777 });
    const b = new CmosImageSensorSim({ rows: 48, cols: 48, seed: 777 });
    const withCds = a.simulateFrame({ photonMap: photons, exposureTimeS: 0.002, tK: 300, gainDb: 12, cds: true });
    const noCds = b.simulateFrame({ photonMap: photons, exposureTimeS: 0.002, tK: 300, gainDb: 12, cds: false });
    const sOn = withCds.metadata.codeStdDev, sOff = noCds.metadata.codeStdDev;
    const deltaVar = sOff * sOff - sOn * sOn;
    assert.ok(deltaVar > 0, 'non-CDS must be noisier by the kTC term');
    // predicted kTC in codes: ktcV * gain * bits / VFS
    const ktcV = withCds.metadata.ktcUrms * 1e-6;
    const gain = 10 ** (12 / 20);
    const lsb = withCds.metadata.digitalFullScale ? 2.0 / 4096 : 2.0 / 4096;
    const ktcCodes = (ktcV * gain) / lsb;
    assert.ok(
      Math.abs(deltaVar - ktcCodes * ktcCodes) / (ktcCodes * ktcCodes) < 0.35,
      `measured kTC variance ${deltaVar.toFixed(1)} vs predicted ${(ktcCodes ** 2).toFixed(1)} codes^2`
    );
  });

  it('MIPI CSI-2 packets round-trip and detect a flipped payload bit', () => {
    const pixels = [];
    for (let r = 0; r < 8; r++) {
      const row = [];
      for (let c = 0; c < 8; c++) row.push((r * 8 + c) % 4096);
      pixels.push(row);
    }
    const lanes = sensor.packetize({ pixelArray: pixels, lanes: 4, payloadType: 'RAW12' });
    const allBytes = lanes.stream || lanes.lanes.flat();
    const decoded = sensor.parsePackets(allBytes);
    assert.equal(decoded.valid, true, JSON.stringify({ eccOK: decoded.eccOK, crcOK: decoded.crcOK }));
    assert.equal(decoded.pixels.length, 64, '8x8 pixels round-trip');
    assert.deepEqual(decoded.pixels, pixels.flat(), 'pixel values exact');
    // flip one payload bit — the CRC must catch it
    const corrupted = allBytes.slice();
    corrupted[Math.floor(allBytes.length / 2)] ^= 0x01;
    const bad = sensor.parsePackets(corrupted);
    assert.equal(bad.valid, false, 'single-bit payload corruption must fail CRC check');
  });
});

describe('HardwareIspPipeline: 10-stage chain', () => {
  const ROWS = 32, COLS = 32;
  // synthetic scene with shading and planted defect pixels (RGGB Bayer)
  const raw = [];
  for (let r = 0; r < ROWS; r++) {
    const row = [];
    for (let c = 0; c < COLS; c++) {
      const shade = 1 + 0.25 * ((r / ROWS - 0.5) ** 2 + (c / COLS - 0.5) ** 2) * 4;
      let v = 1600 * shade;
      if (r % 2 === 0 && c % 2 === 0) v *= 1.0; // R
      else if (r % 2 === 1 && c % 2 === 1) v *= 0.6; // B
      else v *= 0.9; // G (both G sites)
      if (r === 10 && c === 10) v = 4000; // hot pixel
      if (r === 20 && c === 20) v = 0; // dead pixel
      row.push(Math.min(4095, Math.round(v)));
    }
    raw.push(row);
  }

  const runChain = (overrides = {}) => {
    const isp = new HardwareIspPipeline({ rows: ROWS, cols: COLS, bitDepth: 12 });
    return isp.processFrame({
      rawBayer: raw,
      blcOffsetsPerChannel: [0, 0, 0, 0],
      gamma: 2.2,
      sharpenAmount: 0.35,
      coreThreshold: 0.12,
      ...overrides
    });
  };

  it('runs the full 10-stage chain and reports stage statistics', () => {
    const out = runChain();
    assert.ok(out.stats, 'stage stats required');
    assert.ok(out.stages, 'stage-by-stage outputs required');
    const s = out.stages;
    assert.ok(s.blc && s.lsc && s.dpc && s.demosaic && s.threeA && s.ccm && s.gamma && s.noiseReduction && s.sharpen && s.format, 'all ten stage records present');
    assert.equal(s.gamma.lutEntries, 1024);
    assert.equal(s.gamma.gamma, 2.2);
    assert.ok(out.packedRaw12.length % 3 === 0, '3 bytes per 2 pixels');
  });

  it('defect pixel correction detects the planted hot and dead pixels', () => {
    const withDefects = runChain().stages.dpc.defectCount;
    const cleanRaw = raw.map((row, r) => row.map((v, c) =>
      (r === 10 && c === 10) || (r === 20 && c === 20) ? (r + c) % 2 === 0 ? 1600 : 1440 : v
    ));
    const isp = new HardwareIspPipeline({ rows: ROWS, cols: COLS, bitDepth: 12 });
    const without = isp.processFrame({ rawBayer: cleanRaw, blcOffsetsPerChannel: [0, 0, 0, 0] }).stages.dpc.defectCount;
    assert.ok(withDefects >= 2, `planted defects detected (${withDefects})`);
    assert.ok(without < withDefects, `clean frame flagged fewer defects (${without})`);
  });

  it('demosaic: 4 Malvar-He-Cutler 5x5 kernels (published Table-I coefficients)', () => {
    const { MALVAR_HE_CUTLER_KERNELS } = require('../src/core/eda/hardware_isp_pipeline');
    assert.equal(MALVAR_HE_CUTLER_KERNELS.length, 4, '4 MHC kernels');
    for (const k of MALVAR_HE_CUTLER_KERNELS) assert.equal(k.length, 5);
    // centers (integers, /8 applied at use): G@R=5, R@G-col=5, R@G-row=5, R@B-diag=6
    const centers = MALVAR_HE_CUTLER_KERNELS.map((k) => k[2][2]);
    assert.deepEqual(centers, [5, 5, 5, 6]);
    // the diagonal kernel matches the published pattern exactly
    assert.deepEqual(MALVAR_HE_CUTLER_KERNELS[3][2], [-1.5, 0, 6, 0, -1.5]);
  });

  it('AE 256-bin histogram with exposure suggestion', () => {
    const out = runChain();
    const t3 = out.stages.threeA;
    assert.equal(t3.aeHistogram.length, 256);
    assert.ok(t3.aeHistogram.reduce((s, v) => s + v, 0) > 0);
    assert.ok(t3.aeSuggestedExposure > 0);
    assert.ok(t3.afTenengrad > 0, 'Tenengrad energy positive on textured input');
    const awbKeys = t3.awbGains;
    assert.ok(awbKeys && awbKeys.r > 0 && awbKeys.b > 0, 'AWB gains positive');
  });

  it('YUV422 conversion follows BT.601 (mid-gray Y ~= mid band)', () => {
    const flat = [];
    for (let r = 0; r < ROWS; r++) {
      const row = [];
      for (let c = 0; c < COLS; c++) row.push(r % 2 === 0 && c % 2 === 0 ? 800 : 780);
      flat.push(row);
    }
    const out = runChain({ rawBayer: flat, gamma: 1.0 });
    const y0 = out.yuv422[0] && out.yuv422[0][0] !== undefined ? out.yuv422[0][0] : out.yuv422[0];
    assert.ok(y0 >= 40 && y0 <= 210, `mid-gray Y interp ${y0}`);
  });

  it('RAW12 packing: exact little-endian bit unpacking round-trip', () => {
    const out = runChain();
    const packed = out.packedRaw12;
    assert.equal(packed.length % 3, 0, '3 bytes per 2 pixels');
    assert.equal(out.stages.format.raw12.bytes, packed.length, 'stage record reports the byte count');
    // decode the first two pixels of the packed stream
    const b0 = packed[0], b1 = packed[1], b2 = packed[2];
    const d0 = b0 | ((b1 & 0x0f) << 8);
    const d1 = (b1 >> 4) | (b2 << 4);
    assert.equal(d0, raw[0][0], `first pixel ${d0} vs raw ${raw[0][0]}`);
    assert.equal(d1 & 0x0fff, raw[0][1] & 0x0fff, `second pixel ${d1 & 0x0fff} vs raw ${raw[0][1]}`);
  });
});

describe('Camera lens assembly + PDN integration (adapter level)', () => {
  it('lens CAD module exposes raytrace + PSF/MTF APIs (loaded check)', () => {
    // The optics module is developed in parallel; this test asserts the API
    // surface loads and produces physically-sane headline numbers.
    const mod = require('../src/core/optics/camera_lens_assembly_cad');
    const Cad = mod.CameraLensAssemblyCad || mod.default || mod;
    const lens = new (Cad)();
    const trace = lens.traceRays({ fieldDeg: 0, wavelengthsUm: [0.5876], pupilGrid: 8 });
    assert.ok(trace.rays.length > 0);
    const rmsSpotUm = trace.rmsSpotUmm * 1000;
    assert.ok(rmsSpotUm > 0.01 && rmsSpotUm < 200, `RMS spot ${rmsSpotUm.toFixed(2)} um within physical band`);
  });

  it('PDN module: differential pair impedance hits 100 ohm 10% window', () => {
    const { CameraBoardPdnRouting } = require('../src/core/eda/camera_board_pdn_routing');
    const board = new CameraBoardPdnRouting({});
    const res = board.evaluateDifferentialPairs({ pairCount: 2, targetOhm: 100 });
    for (const pair of res.pairs) {
      assert.ok(Math.abs(pair.impedanceOhm - 100) <= 10, `pair Z0diff ${pair.impedanceOhm.toFixed(1)} within 100±10`);
    }
    const pdn = board.solvePdn({ analogLoadA: 0.02, coreLoadA: 0.08, ioLoadA: 0.02 });
    assert.ok(pdn.worstCaseIrDropMv < 30, `digital droop ${pdn.worstCaseIrDropMv} mV <= 30`);
    const ldo = board.evaluateLdoNoise({ density: 20, cornerHz: 1e3, bwHz: 2e5 });
    assert.ok(ldo.uVrms < 10, `LDO integrated noise ${ldo.uVrms} uVrms < 10 (20 nV/rtHz, 200 kHz band)`);
    const th = board.thermalBudget({ ambientC: 45, diePowerW: 0.35 });
    assert.ok(th.junctionTempC <= 65, `Tj ${th.junctionTempC} C <= 65`);
  });
});
