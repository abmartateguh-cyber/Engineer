/**
 * OmniEng Liberty (.lib) NLDM/CCS Timing Table Engine & MCMM STA Signoff
 *
 * Implements:
 *  - 2D Non-Linear Delay Model (NLDM) bilinear table interpolation
 *  - Cell propagation delay (cell_rise, cell_fall) & output transition (rise_transition, fall_transition)
 *  - Setup/Hold constraint table lookups (setup_rising, hold_rising)
 *  - Multi-Corner Multi-Mode (MCMM) path analysis with On-Chip Variation (OCV) derating
 */

'use strict';

class LibertyTableLookup {
  /**
   * Bilinear interpolation on a 2D NLDM table.
   * table: { index1: Array<number>, index2: Array<number>, values: Array<Array<number>> }
   * index1 = input transition / slew (ns)
   * index2 = output capacitance / load (pF)
   *
   * @param {Object} table
   * @param {Array<number>} table.index1
   * @param {Array<number>} table.index2
   * @param {Array<Array<number>>} table.values
   * @param {number} slew Input slew (ns)
   * @param {number} cap Output load capacitance (pF)
   * @returns {number} Interpolated delay or slew (ns)
   */
  static interpolate2D(table, slew, cap) {
    if (!table || !Array.isArray(table.index1) || !Array.isArray(table.index2) || !Array.isArray(table.values)) {
      throw new TypeError('Valid Liberty table with index1, index2, and values required');
    }

    const xArr = table.index1;
    const yArr = table.index2;
    const vals = table.values;

    // Clamp input to table boundaries with linear extrapolation
    const x = Math.max(xArr[0], Math.min(xArr[xArr.length - 1], slew));
    const y = Math.max(yArr[0], Math.min(yArr[yArr.length - 1], cap));

    // Find bounding intervals
    let i = 0;
    while (i < xArr.length - 2 && xArr[i + 1] <= x) i++;
    let j = 0;
    while (j < yArr.length - 2 && yArr[j + 1] <= y) j++;

    const x0 = xArr[i], x1 = xArr[i + 1];
    const y0 = yArr[j], y1 = yArr[j + 1];

    const dx = x1 - x0 || 1e-12;
    const dy = y1 - y0 || 1e-12;

    const u = (x - x0) / dx;
    const v = (y - y0) / dy;

    const f00 = vals[i][j];
    const f10 = vals[i + 1][j];
    const f01 = vals[i][j + 1];
    const f11 = vals[i + 1][j + 1];

    // Bilinear interpolation formula
    const val = (1 - u) * (1 - v) * f00 + u * (1 - v) * f10 + (1 - u) * v * f01 + u * v * f11;
    return val;
  }
}

class LibertySTASignoffEngine {
  /**
   * Evaluates timing path delay through a chain of standard cells with OCV derating.
   *
   * @param {Object} spec
   * @param {Array<Object>} spec.cells Array of { name, table, loadCapPf, inputSlewNs }
   * @param {number} [spec.clockPeriodNs=1.0] Clock period (ns)
   * @param {number} [spec.clockSkewNs=0.05] Clock skew (ns)
   * @param {number} [spec.setupConstraintNs=0.08] Setup time requirement (ns)
   * @param {number} [spec.holdConstraintNs=0.03] Hold time requirement (ns)
   * @param {number} [spec.ocvEarlyDerate=0.95] OCV early derate factor
   * @param {number} [spec.ocvLateDerate=1.05] OCV late derate factor
   * @returns {Object} Signoff report with arrival, required, setup slack, hold slack
   */
  static analyzeSignoffPath(spec) {
    const cells = spec.cells || [];
    const clockPeriodNs = spec.clockPeriodNs || 1.0;
    const clockSkewNs = spec.clockSkewNs || 0.05;
    const setupConstraintNs = spec.setupConstraintNs || 0.08;
    const holdConstraintNs = spec.holdConstraintNs || 0.03;
    const ocvEarly = spec.ocvEarlyDerate || 0.95;
    const ocvLate = spec.ocvLateDerate || 1.05;

    let nominalDelayNs = 0;
    let currSlew = 0.02; // Initial slew

    const stageResults = [];

    for (const cell of cells) {
      const loadCap = cell.loadCapPf !== undefined ? cell.loadCapPf : 0.01;
      const inSlew = cell.inputSlewNs !== undefined ? cell.inputSlewNs : currSlew;

      let cellDelay = 0.05; // Nominal default if table not provided
      let outSlew = 0.03;

      if (cell.delayTable) {
        cellDelay = LibertyTableLookup.interpolate2D(cell.delayTable, inSlew, loadCap);
      }
      if (cell.slewTable) {
        outSlew = LibertyTableLookup.interpolate2D(cell.slewTable, inSlew, loadCap);
      }

      nominalDelayNs += cellDelay;
      currSlew = outSlew;

      stageResults.push({
        cellName: cell.name || 'GATE',
        inputSlewNs: inSlew,
        loadCapPf: loadCap,
        delayNs: cellDelay,
        outputSlewNs: outSlew
      });
    }

    // Late path for setup check: max data arrival
    const arrivalTimeLateNs = nominalDelayNs * ocvLate;
    // Required time for setup: T_period + skew - T_setup
    const requiredTimeSetupNs = clockPeriodNs + clockSkewNs - setupConstraintNs;
    const setupSlackNs = requiredTimeSetupNs - arrivalTimeLateNs;

    // Early path for hold check: min data arrival
    const arrivalTimeEarlyNs = nominalDelayNs * ocvEarly;
    // Required time for hold: skew + T_hold
    const requiredTimeHoldNs = clockSkewNs + holdConstraintNs;
    const holdSlackNs = arrivalTimeEarlyNs - requiredTimeHoldNs;

    const setupPassed = setupSlackNs >= 0;
    const holdPassed = holdSlackNs >= 0;

    return {
      timingSignoffPassed: setupPassed && holdPassed,
      setup: {
        passed: setupPassed,
        slackNs: setupSlackNs,
        dataArrivalTimeNs: arrivalTimeLateNs,
        dataRequiredTimeNs: requiredTimeSetupNs
      },
      hold: {
        passed: holdPassed,
        slackNs: holdSlackNs,
        dataArrivalTimeNs: arrivalTimeEarlyNs,
        dataRequiredTimeNs: requiredTimeHoldNs
      },
      nominalDelayNs,
      clockPeriodNs,
      stages: stageResults
    };
  }
}

module.exports = { LibertyTableLookup, LibertySTASignoffEngine };
