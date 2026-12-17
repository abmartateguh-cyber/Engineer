/**
 * Experimental antigravity propulsion estimate.
 *
 * Analytic, synthetic screening model for magnetic levitation lift from a
 * current-carrying coil. The equations are illustrative and have NOT been
 * validated against any physical design, prototype, or standard. Outputs are
 * diagnostic estimates only and must not be used for flight, safety, or
 * engineering approval.
 *
 * Model summary (all SI units unless noted):
 *   - areaM2 = pi * coilRadiusM^2
 *   - magneticLiftN = efficiency * (mu0 * coilTurns^2 * coilCurrentA^2 *
 *     areaM2) / (2 * levitationGapM^2)
 *   - weightN = payloadMassKg * gravityMS2
 *   - netLiftN = magneticLiftN - weightN
 *   - requiredPowerKW = coilCurrentA^2 * (coilRadiusM * 2 * pi * 0.02) / 1000
 *     (wire-resistance proxy, 0.02 ohm/m)
 *   - effectiveG = magneticLiftN / weightN (multiples of g, unitless)
 *   - stabilityMarginPercent = clamp((netLiftN / weightN) * 100, -100, 500)
 *   - fieldStrengthT = mu0 * coilTurns * coilCurrentA / (2 * coilRadiusM),
 *     capped at a 20 T sane ceiling with fieldCapped / warnedFieldCap flags
 *   - hoverCeilingM = sqrt((mu0 * coilTurns^2 * coilCurrentA^2 * areaM2) /
 *     (2 * weightN)), the gap at which lift drops to weight
 */

'use strict';

const MU0 = 4 * Math.PI * 1e-7;
const FIELD_SANE_CEILING_T = 20;

const defaults = Object.freeze({
  coilRadiusM: 0.5,
  coilTurns: 120,
  coilCurrentA: 120,
  payloadMassKg: 150,
  levitationGapM: 0.3,
  efficiency: 0.35,
  ambientDensityKgM3: 1.225,
  gravityMS2: 9.80665
});

const ANTIGRAVITY_MODEL = Object.freeze({
  name: 'Experimental antigravity propulsion estimate',
  version: 1,
  validated: false
});

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function fail(code, message) {
  return { success: false, error: { code, message } };
}

/**
 * Solves the experimental antigravity propulsion estimate.
 *
 * @param {Object} [params] - Optional configuration; every field defaults.
 * @returns {Object} { success, result?, error? }
 */
function solveAntigravityPropulsion(params = {}) {
  if (!params || typeof params !== 'object' || Array.isArray(params)) params = {};

  const inputKeys = [
    'coilRadiusM',
    'coilTurns',
    'coilCurrentA',
    'payloadMassKg',
    'levitationGapM',
    'efficiency',
    'ambientDensityKgM3',
    'gravityMS2'
  ];

  const values = {};
  for (const key of inputKeys) {
    values[key] = params[key] !== undefined ? params[key] : defaults[key];
  }

  for (const key of inputKeys) {
    if (!Number.isFinite(values[key])) {
      return fail('INVALID_NUMERIC', `${key} must be a finite number`);
    }
  }

  if (values.payloadMassKg <= 0) return fail('INVALID_INPUT', 'payloadMassKg must be > 0');
  if (values.coilRadiusM <= 0) return fail('INVALID_INPUT', 'coilRadiusM must be > 0');
  if (!Number.isInteger(values.coilTurns) || values.coilTurns < 1) {
    return fail('INVALID_INPUT', 'coilTurns must be a positive integer');
  }

  const rangeChecks = [
    [values.coilRadiusM > 50, 'coilRadiusM must be <= 50'],
    [values.coilTurns > 1e6, 'coilTurns must be <= 1e6'],
    [values.coilCurrentA < 0, 'coilCurrentA must be >= 0'],
    [values.coilCurrentA > 1e6, 'coilCurrentA must be <= 1e6'],
    [values.payloadMassKg > 1e7, 'payloadMassKg must be <= 1e7'],
    [values.levitationGapM <= 0, 'levitationGapM must be > 0'],
    [values.levitationGapM > 50, 'levitationGapM must be <= 50'],
    [values.efficiency <= 0, 'efficiency must be > 0'],
    [values.efficiency > 1, 'efficiency must be <= 1'],
    [values.ambientDensityKgM3 <= 0, 'ambientDensityKgM3 must be > 0'],
    [values.gravityMS2 <= 0, 'gravityMS2 must be > 0']
  ];
  for (const [broken, message] of rangeChecks) {
    if (broken) return fail('OUT_OF_RANGE', message);
  }

  const {
    coilRadiusM,
    coilTurns,
    coilCurrentA,
    payloadMassKg,
    levitationGapM,
    efficiency,
    ambientDensityKgM3,
    gravityMS2
  } = values;

  const areaM2 = Math.PI * coilRadiusM * coilRadiusM;
  const magneticLiftN =
    (efficiency * (MU0 * coilTurns * coilTurns * coilCurrentA * coilCurrentA * areaM2)) /
    (2 * levitationGapM * levitationGapM);
  const weightN = payloadMassKg * gravityMS2;
  const netLiftN = magneticLiftN - weightN;
  const requiredPowerKW = (coilCurrentA * coilCurrentA * (coilRadiusM * 2 * Math.PI * 0.02)) / 1000;
  const specificPowerKWPerKg = requiredPowerKW / payloadMassKg;
  const effectiveG = magneticLiftN / weightN;
  const stabilityMarginPercent = clamp((netLiftN / weightN) * 100, -100, 500);

  let fieldStrengthT = (MU0 * coilTurns * coilCurrentA) / (2 * coilRadiusM);
  const fieldCapped = fieldStrengthT > FIELD_SANE_CEILING_T;
  if (fieldCapped) fieldStrengthT = FIELD_SANE_CEILING_T;

  const hoverCeilingM = Math.sqrt(
    (MU0 * coilTurns * coilTurns * coilCurrentA * coilCurrentA * areaM2) / (2 * weightN)
  );

  const result = {
    liftForceN: magneticLiftN,
    netLiftN,
    weightN,
    requiredPowerKW,
    specificPowerKWPerKg,
    effectiveG,
    stabilityMarginPercent,
    fieldStrengthT,
    fieldCapped,
    hoverCeilingM
  };
  if (fieldCapped) result.warnedFieldCap = true;

  return {
    success: true,
    status: 'computed',
    validationLevel: 'experimental',
    inputs: values,
    assumptions: [
      'Synthetic analytic screening model; not validated against any physical antigravity or magnetic-levitation system',
      'Field estimate is a centre-field approximation; no field divergence, flux leakage, or geometry effects are modeled',
      'Wire-resistance power proxy uses 0.02 ohm/m; no resistive heating, cooling, or power-system losses are included',
      'Stability margin and effective g are derived ratios; no closed-loop control or dynamic stability is assessed'
    ],
    ...result
  };
}

module.exports = {
  solveAntigravityPropulsion,
  ANTIGRAVITY_MODEL,
  defaults
};
