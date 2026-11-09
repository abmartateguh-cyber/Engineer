/**
 * @file Space-grade avionics: triple-redundant voting, ARINC 653 static
 *     partition scheduling, flight-style PID code generation, and a
 *     closed-loop ECLSS consumables balance.
 *
 * REAL NUMERICS / ALGORITHM NOTES
 *
 * 1. TMR/NMR voting: cluster voting with an absolute tolerance (quantize).
 *    Sorted-value sliding windows bounded by the tolerance diameter elect the
 *    largest agreeing group; `voted` is the cluster median when a quorum
 *    holds, else the overall median (classical TMR byzantine fallback).
 *    `quorum` requires a strict majority (floor(n/2)+1); `byzantine` flags
 *    the all-singleton no-majority case. Lane health counters update on
 *    every vote; thresholds drive the global state machine
 *    NOMINAL -> FAILOPERATIONAL -> FAILSAFE (one FAILED lane keeps majority
 *    voting = fail-operational; two or more = fail-safe).
 *
 * 2. ARINC 653 static schedule validation. Periods are converted to integer
 *    microseconds, the hyperperiod is the exact LCM of the periods, and a
 *    number-line event sweep over [0, hyperperiod) proves at most one
 *    partition window is active per elementary segment (half-open intervals:
 *    closing events sort before opening events at equal times, so touching
 *    windows never count as overlap). Structural checks: positive duration,
 *    duration <= period, 0 <= offset < major frame, period an integer
 *    multiple of the major frame, sweep size caps.
 *
 * 3. PID flight-code synthesis. Generates literal source text (string
 *    assembly only; no eval, no Function constructor, no dynamic code
 *    construction anywhere in this module). C output targets an
 *    MISRA C:2012 essential-style subset: fixed-width stdint types, braces
 *    on every branch, single exit point, no recursion, no heap, no I/O in
 *    the step path. Rust output is a no_std module (the '#![no_std]' header
 *    is emitted by string concatenation so quoting stays unambiguous) using
 *    core-only f64 math. Both share one control law: derivative-on-error
 *    primed after the first sample, conditional-integration anti-windup,
 *    integrator magnitude clamp, actuator saturation clamp. Returned
 *    contracts are checkable expressions; coverageMap maps generated source
 *    line ranges (1-indexed, inclusive) to the control-flow nodes.
 *
 * 4. ECLSS consumables closure. Physical molar masses (kg/mol):
 *    H2O 18.01528, H2 2.01588, O2 31.9988, CO2 44.0095, CH4 16.0432.
 *      electrolysis: 2 H2O -> 2 H2 + O2  -> per kg H2O: (M_H2/M_H2O) kg H2
 *                    and (0.5*M_O2/M_H2O) kg O2
 *      Sabatier:     CO2 + 4 H2 -> CH4 + 2 H2O (feed = captured CO2,
 *                    fraction sabatierEfficiency converts)
 *    Three unknowns iterated simultaneously (successive under-relaxation
 *    with exact diagonal scaling, relaxation 0.5, tolerance 1e-9 kg/day):
 *      u0 electrolysis water feed  : residual r0 = H2 produced - H2 demanded
 *      u1 storage water makeup     : r1 = supply - potable demand
 *      u2 net O2 rate to storage   : r2 = O2 produced - crew demand - u2
 *    Crew loop return uses the documented constant WATER_RECOVERY = 0.93
 *    (kg potable recovered per kg drawn, ISS-class WRS generalization);
 *    metabolic water from food oxidation is not credited (documented
 *    limitation, mildly conservative for the water balance).
 *
 * WARNING: research module, validation level 'experimental' throughout.
 * The generated flight code is a style reference, not released avionics.
 *
 * @version 1.0.0
 */
'use strict';

/**
 * mulberry32 PRNG (public-domain reference formulation). Deterministic
 * uniform stream in [0, 1) from a uint32 seed; used wherever randomness is
 * needed so results stay reproducible (the vote, schedule and codegen paths
 * here are fully deterministic and consume no randomness).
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
 * Greatest common divisor of non-negative integers.
 * @param {number} a
 * @param {number} b
 * @returns {number}
 */
function gcd(a, b) {
  while (b !== 0) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a;
}

/**
 * Least common multiple of positive integers with a magnitude cap.
 * @param {number} a positive integer
 * @param {number} b positive integer
 * @param {number} cap maximum accepted lcm
 * @returns {number} lcm, or -1 when the cap would be exceeded
 */
function lcmCapped(a, b, cap) {
  const g = gcd(a, b);
  const l = (a / g) * b;
  return l <= cap ? l : -1;
}

/**
 * Format a finite number as a floating literal valid in C and Rust
 * (integer-valued literals get an explicit '.0' fraction).
 * @param {number} v
 * @returns {string}
 */
function floatLiteral(v) {
  if (!Number.isFinite(v)) {
    throw new Error('floatLiteral: non-finite value');
  }
  if (Number.isInteger(v)) {
    return v.toFixed(1);
  }
  return String(v);
}

const STATE_NOMINAL = 'NOMINAL';
const STATE_FAILOPERATIONAL = 'FAILOPERATIONAL';
const STATE_FAILSAFE = 'FAILSAFE';

/**
 * Space-avionics redundancy, scheduling, flight-code generation and ECLSS
 * closure toolbox. Deterministic: no randomness is consumed anywhere.
 */
class SpaceAvionicsTmrFlight {
  /**
   * @param {object} [options]
   * @param {number} [options.voteToleranceDefault=1e-9] absolute vote tolerance
   * @param {number} [options.laneFailThreshold=3] consecutive disagreements that fail a lane
   * @param {number} [options.monitorTimeoutFrames=3] consecutive missed frames before lane timeout
   * @param {number} [options.sweepOccurrenceCap=200000] max schedule occurrences swept
   */
  constructor(options = {}) {
    const o = options || {};
    this.voteToleranceDefault = o.voteToleranceDefault !== undefined ? o.voteToleranceDefault : 1e-9;
    this.laneFailThreshold = o.laneFailThreshold !== undefined ? Math.max(1, Math.floor(o.laneFailThreshold)) : 3;
    this.monitorTimeoutFrames = o.monitorTimeoutFrames !== undefined ? Math.max(1, Math.floor(o.monitorTimeoutFrames)) : 3;
    this.sweepOccurrenceCap = o.sweepOccurrenceCap !== undefined ? o.sweepOccurrenceCap : 200000;
    /** @type {Map<number, object>} lane index -> health record */
    this.laneHealth = new Map();
    /** @type {Map<string, object>} monitor key -> health record */
    this.monitorLanes = new Map();
    this.systemState = STATE_NOMINAL;
    this.lastMonitorFrame = null;
  }

  // ----------------------------------------------------------- 1. TMR voting

  /**
   * TMR (general N-modular) vote with absolute-tolerance clustering.
   * @param {object} args
   * @param {number[]} args.laneValues lane measurements (finite numbers, n >= 2)
   * @param {number} [args.quantize] absolute agreement tolerance (default 1e-9)
   * @returns {{voted: number, agreeingMask: string, byzantine: boolean,
   *   quorum: boolean, clusterSize: number, nLanes: number, systemState: string,
   *   validationLevel: string}} agreeingMask is in original lane order:
   *   '1' = within tolerance of the voted value; mask also drives lane health.
   */
  tmrVote({ laneValues, quantize } = {}) {
    if (!Array.isArray(laneValues) || laneValues.length < 2) {
      throw new Error('tmrVote: laneValues must be an array of at least 2 numbers');
    }
    const n = laneValues.length;
    const tol = quantize === undefined || quantize === null ? this.voteToleranceDefault : quantize;
    if (!Number.isFinite(tol) || tol < 0) {
      throw new Error('tmrVote: quantize must be a finite non-negative tolerance');
    }
    for (let i = 0; i < n; i += 1) {
      if (!Number.isFinite(laneValues[i])) {
        throw new Error(`tmrVote: laneValues[${i}] is not finite`);
      }
    }
    // Sliding window over sorted values; window diameter bounded by tol.
    // Largest window wins; first-encountered (lowest lo, then lowest value)
    // wins ties for determinism.
    const order = laneValues
      .map((v, i) => ({ v, i }))
      .sort((p, q) => (p.v - q.v) || (p.i - q.i));
    let bestLo = 0;
    let bestHi = 0;
    let bestSize = 0;
    let lo = 0;
    for (let hi = 0; hi < n; hi += 1) {
      while (order[hi].v - order[lo].v > tol) {
        lo += 1;
      }
      const size = hi - lo + 1;
      if (size > bestSize) {
        bestSize = size;
        bestLo = lo;
        bestHi = hi;
      }
    }
    const sortedVals = order.map((p) => p.v);
    const overallMedian = n % 2 === 1
      ? sortedVals[(n - 1) / 2]
      : 0.5 * (sortedVals[n / 2 - 1] + sortedVals[n / 2]);
    const quorumNeeded = Math.floor(n / 2) + 1;
    const quorum = bestSize >= quorumNeeded;
    let voted;
    if (quorum) {
      const cluster = order.slice(bestLo, bestHi + 1).map((p) => p.v);
      const mid = Math.floor((cluster.length - 1) / 2);
      voted = cluster.length % 2 === 1
        ? cluster[mid]
        : 0.5 * (cluster[mid] + cluster[mid + 1]);
    } else {
      voted = overallMedian;
    }
    const maskArr = new Array(n);
    for (let i = 0; i < n; i += 1) {
      maskArr[i] = Math.abs(laneValues[i] - voted) <= tol ? '1' : '0';
    }
    const agreeingMask = maskArr.join('');
    const byzantine = !quorum && n >= 3 && bestSize === 1;
    for (let i = 0; i < n; i += 1) {
      this.updateLaneHealth(i, agreeingMask[i] === '0');
    }
    return {
      voted,
      agreeingMask,
      byzantine,
      quorum,
      clusterSize: bestSize,
      nLanes: n,
      systemState: this.systemState,
      validationLevel: 'experimental'
    };
  }

  /**
   * Update one lane's health counters after a vote. FAILED status latches
   * (redundancy-management convention): clear explicitly with recoverLane.
   * @param {number} laneIndex lane index (>= 0)
   * @param {boolean} disagreed true when the lane fell outside the vote cluster
   * @returns {object} updated lane health record copy
   */
  updateLaneHealth(laneIndex, disagreed) {
    const idx = Math.floor(laneIndex);
    if (!Number.isFinite(laneIndex) || idx < 0) {
      throw new Error('updateLaneHealth: laneIndex must be a non-negative integer');
    }
    let rec = this.laneHealth.get(idx);
    if (!rec) {
      rec = {
        index: idx,
        name: `lane-${idx}`,
        votes: 0,
        disagreements: 0,
        consecutiveDisagreements: 0,
        agreeStreak: 0,
        status: 'OK'
      };
      this.laneHealth.set(idx, rec);
    }
    rec.votes += 1;
    if (disagreed) {
      rec.disagreements += 1;
      rec.consecutiveDisagreements += 1;
      rec.agreeStreak = 0;
      if (rec.consecutiveDisagreements >= this.laneFailThreshold && rec.status !== 'FAILED') {
        rec.status = 'FAILED';
      }
    } else {
      rec.agreeStreak += 1;
      rec.consecutiveDisagreements = 0;
    }
    this.refreshSystemState();
    return { ...rec };
  }

  /**
   * Explicit lane repair (ground command / hot-spare-swap analogy): clears
   * the latched FAILED status.
   * @param {number} laneIndex
   * @returns {object} updated record copy
   */
  recoverLane(laneIndex) {
    const rec = this.laneHealth.get(Math.floor(laneIndex));
    if (!rec) {
      throw new Error('recoverLane: unknown lane');
    }
    rec.status = 'OK';
    rec.consecutiveDisagreements = 0;
    rec.agreeStreak = 0;
    this.refreshSystemState();
    return { ...rec };
  }

  /**
   * Recompute the global redundancy state machine from lane health:
   * 0 FAILED lanes -> NOMINAL, 1 -> FAILOPERATIONAL, >= 2 -> FAILSAFE.
   * @returns {string} the new global state
   */
  refreshSystemState() {
    let failed = 0;
    for (const rec of this.laneHealth.values()) {
      if (rec.status === 'FAILED') {
        failed += 1;
      }
    }
    if (failed >= 2) {
      this.systemState = STATE_FAILSAFE;
    } else if (failed === 1) {
      this.systemState = STATE_FAILOPERATIONAL;
    } else {
      this.systemState = STATE_NOMINAL;
    }
    return this.systemState;
  }

  /**
   * Full lane + system status snapshot.
   * @returns {object} {systemState, thresholds, lanes: [...records]}
   */
  getLaneStatus() {
    const lanes = [];
    const idxs = [...this.laneHealth.keys()].sort((a, b) => a - b);
    for (const idx of idxs) {
      lanes.push({ ...this.laneHealth.get(idx) });
    }
    return {
      systemState: this.systemState,
      thresholds: {
        laneFailThreshold: this.laneFailThreshold,
        monitorTimeoutFrames: this.monitorTimeoutFrames,
        voteToleranceDefault: this.voteToleranceDefault
      },
      lanes
    };
  }

  // ------------------------------------------------------ 2. ARINC 653 plan

  /**
   * Validate an ARINC 653-style static partition schedule. Occurrences span
   * [0, hyperperiod) with hyperperiod = LCM of all periods in integer
   * microseconds; a number-line sweep proves no two windows ever overlap.
   * @param {object} args
   * @param {Array<{name?: string, periodMs: number, durationMs: number,
   *   offsetMs: number}>} args.partitions partition windows
   * @param {number} args.majorFrameMs major frame duration in ms
   * @returns {{slots: Array<{partition: string, name: string, startMs: number,
   *   endMs: number, durationMs: number, occurrence: number}>, valid: boolean,
   *   errors: string[], hyperperiodMs: number, majorFrameMs: number,
   *   occurrencesSwept: number, elementarySegments: number, validationLevel: string}}
   */
  arinc653Schedule({ partitions, majorFrameMs } = {}) {
    const errors = [];
    if (!Array.isArray(partitions) || partitions.length === 0) {
      throw new Error('arinc653Schedule: partitions array must be non-empty');
    }
    if (!Number.isFinite(majorFrameMs) || majorFrameMs <= 0) {
      throw new Error('arinc653Schedule: majorFrameMs must be positive');
    }
    const parts = partitions.map((p, i) => {
      const name = p && p.name !== undefined && p.name !== null ? String(p.name) : `p${i}`;
      return {
        idx: i,
        name,
        periodMs: Number(p.periodMs),
        durationMs: Number(p.durationMs),
        offsetMs: Number(p.offsetMs)
      };
    });

    const toUs = (msVal, label) => {
      const us = msVal * 1000;
      const r = Math.round(us);
      if (Math.abs(us - r) > 1e-6) {
        errors.push(`${label}: ${msVal} ms is not an integer number of microseconds; rounded to ${r / 1000} ms`);
      }
      return r;
    };
    const majorUs = toUs(majorFrameMs, 'majorFrame');

    for (const p of parts) {
      if (!Number.isFinite(p.periodMs) || p.periodMs <= 0) {
        errors.push(`${p.name}: periodMs must be positive`);
      } else {
        const pu = toUs(p.periodMs, `${p.name} period`);
        // A period shorter than the major frame (multiple windows per frame)
        // is allowed; a longer period must align with the major frame.
        if (pu > majorUs && pu % majorUs !== 0) {
          errors.push(`${p.name}: period ${p.periodMs} ms exceeds the major frame ${majorFrameMs} ms without being an integer multiple of it`);
        }
      }
      if (!Number.isFinite(p.durationMs) || p.durationMs <= 0) {
        errors.push(`${p.name}: durationMs must be positive`);
      } else if (Number.isFinite(p.periodMs) && p.periodMs > 0 && p.durationMs > p.periodMs + 1e-9) {
        errors.push(`${p.name}: durationMs ${p.durationMs} exceeds periodMs ${p.periodMs}`);
      }
      if (!Number.isFinite(p.offsetMs) || p.offsetMs < 0) {
        errors.push(`${p.name}: offsetMs must be >= 0`);
      } else if (p.offsetMs >= majorFrameMs - 1e-9) {
        errors.push(`${p.name}: offsetMs ${p.offsetMs} is not inside the first major frame [0, ${majorFrameMs})`);
      }
    }

    // Exact hyperperiod from valid periods only.
    const validPeriodsUs = [];
    for (const p of parts) {
      if (Number.isFinite(p.periodMs) && p.periodMs > 0) {
        validPeriodsUs.push(Math.round(p.periodMs * 1000));
      }
    }
    let hyperUs = majorUs;
    let hyperCapped = false;
    for (const pu of validPeriodsUs) {
      const l = lcmCapped(hyperUs, pu, 4e11);
      if (l < 0) {
        hyperCapped = true;
        break;
      }
      hyperUs = l;
    }
    if (hyperCapped) {
      errors.push('hyperperiod exceeds the 4e11 us analysis cap; schedule not fully swept');
      return {
        slots: [],
        valid: false,
        errors,
        hyperperiodMs: 0,
        majorFrameMs,
        occurrencesSwept: 0,
        elementarySegments: 0,
        validationLevel: 'experimental'
      };
    }

    // Build all occurrences over [0, hyperperiod).
    const cap = this.sweepOccurrenceCap;
    const intervals = [];
    let total = 0;
    for (const p of parts) {
      if (!(Number.isFinite(p.periodMs) && p.periodMs > 0)) {
        continue; // structural error already recorded
      }
      const periodUs = Math.round(p.periodMs * 1000);
      const durationUs = Number.isFinite(p.durationMs) ? Math.round(p.durationMs * 1000) : 0;
      const offsetUs = Number.isFinite(p.offsetMs) ? Math.round(p.offsetMs * 1000) : 0;
      const count = Math.floor(hyperUs / periodUs);
      for (let k = 0; k < count; k += 1) {
        if (total >= cap) {
          errors.push(`sweep truncated at occurrence cap ${cap}; not all occurrences validated`);
          break;
        }
        const startUs = offsetUs + k * periodUs;
        intervals.push({
          name: p.name,
          idx: p.idx,
          startMs: startUs / 1000,
          endMs: (startUs + durationUs) / 1000,
          occurrence: k
        });
        total += 1;
      }
    }

    // Number-line sweep with half-open [start, end) intervals: process closing
    // events before opening events at equal times.
    const events = [];
    for (const iv of intervals) {
      events.push({ t: iv.startMs, delta: 1, name: iv.name });
      events.push({ t: iv.endMs, delta: -1, name: iv.name });
    }
    events.sort((a, b) => (a.t - b.t) || (a.delta - b.delta));
    const active = new Map();
    let overlapStart = null;
    let overlapMembers = new Set();
    for (const ev of events) {
      if (ev.delta === 1) {
        active.set(ev.name, (active.get(ev.name) || 0) + 1);
        if (active.size >= 2) {
          if (overlapStart === null) {
            overlapStart = ev.t;
            overlapMembers = new Set(active.keys());
          } else {
            overlapMembers.add(ev.name);
          }
        }
      } else {
        const c = (active.get(ev.name) || 1) - 1;
        if (c <= 0) {
          active.delete(ev.name);
        } else {
          active.set(ev.name, c);
        }
        if (active.size < 2 && overlapStart !== null) {
          errors.push(`overlap [${overlapStart} ms, ${ev.t} ms) between: ${[...overlapMembers].join(', ')}`);
          overlapStart = null;
          overlapMembers = new Set();
        }
      }
    }

    const slots = intervals
      .slice()
      .sort((a, b) => (a.startMs - b.startMs) || a.name.localeCompare(b.name))
      .slice(0, 10000);

    return {
      slots,
      valid: errors.length === 0,
      errors,
      hyperperiodMs: hyperUs / 1000,
      majorFrameMs,
      occurrencesSwept: total,
      elementarySegments: events.length,
      capExceeded: intervals.length >= cap,
      validationLevel: 'experimental'
    };
  }

  /**
   * One tick of the schedule health monitor. Lanes listed in missedLanes
   * increment their consecutive-miss counters; absent lanes reset. A lane
   * times out after monitorTimeoutFrames consecutive misses; timeouts roll
   * into the global state machine (1 timeout = FAILOPERATIONAL, >= 2 =
   * FAILSAFE, 0 = NOMINAL). Lanes appear on first mention.
   * @param {number} frame frame counter (finite)
   * @param {Array<(number|string)>} missedLanes lane indexes or names missed this frame
   * @returns {object} {frame, lanes, timeouts, thresholdFrames, systemState,
   *   validationLevel}
   */
  healthMonitorTick(frame, missedLanes) {
    if (!Number.isFinite(frame)) {
      throw new Error('healthMonitorTick: frame must be finite');
    }
    const missed = new Set(
      missedLanes === undefined || missedLanes === null ? [] : missedLanes
    );
    // Lazily register any lanes referenced here for the first time.
    for (const key of missed) {
      const k = typeof key === 'number' ? `idx:${Math.floor(key)}` : `name:${String(key)}`;
      if (!this.monitorLanes.has(k)) {
        this.monitorLanes.set(k, {
          key: k,
          id: key,
          consecutiveMissedFrames: 0,
          totalMissedFrames: 0,
          status: 'OK'
        });
      }
    }
    const lanes = [];
    let timeouts = 0;
    for (const rec of this.monitorLanes.values()) {
      const isMissed = missed.has(rec.id);
      if (isMissed) {
        rec.consecutiveMissedFrames += 1;
        rec.totalMissedFrames += 1;
      } else {
        rec.consecutiveMissedFrames = 0;
      }
      if (rec.consecutiveMissedFrames >= this.monitorTimeoutFrames) {
        rec.status = 'TIMEOUT';
      } else {
        rec.status = rec.consecutiveMissedFrames > 0 ? 'MISSED' : 'OK';
      }
      if (rec.status === 'TIMEOUT') {
        timeouts += 1;
      }
      lanes.push({ ...rec });
    }
    let systemState;
    if (timeouts >= 2) {
      systemState = STATE_FAILSAFE;
    } else if (timeouts === 1) {
      systemState = STATE_FAILOPERATIONAL;
    } else {
      systemState = STATE_NOMINAL;
    }
    this.systemState = systemState;
    this.lastMonitorFrame = frame;
    return {
      frame,
      lanes,
      timeouts,
      thresholdFrames: this.monitorTimeoutFrames,
      systemState,
      validationLevel: 'experimental'
    };
  }

  // -------------------------------------------------------- 3. PID codegen

  /**
   * Generate flight-style PID controller source in C (MISRA-C:2012
   * essential-style subset) or Rust (no_std). Static string assembly only.
   * @param {object} args
   * @param {'c'|'rust'} args.lang target language
   * @param {number} args.kp proportional gain
   * @param {number} args.ki integral gain (1/s)
   * @param {number} args.kd derivative gain (s)
   * @param {number} args.umin actuator lower limit
   * @param {number} args.umax actuator upper limit
   * @param {number} args.sampleRateHz sampling rate in Hz (> 0)
   * @returns {{lang: string, source: string,
   *   contracts: Array<{id: string, expr: string}>,
   *   coverageMap: Array<{id: string, node: string, file: string, lines: number[]}>,
   *   validationLevel: string}}
   */
  synthPidCode({ lang, kp, ki, kd, umin, umax, sampleRateHz } = {}) {
    if (lang !== 'c' && lang !== 'rust') {
      throw new Error('synthPidCode: lang must be \'c\' or \'rust\'');
    }
    for (const v of [kp, ki, kd, umin, umax, sampleRateHz]) {
      if (!Number.isFinite(v)) {
        throw new Error('synthPidCode: all numeric parameters must be finite');
      }
    }
    if (!(sampleRateHz > 0)) {
      throw new Error('synthPidCode: sampleRateHz must be positive');
    }
    if (!(umax > umin)) {
      throw new Error('synthPidCode: requires umax > umin');
    }
    const dt = 1 / sampleRateHz;
    if (lang === 'c') {
      return this._buildPidSource('c', kp, ki, kd, umin, umax, sampleRateHz, dt);
    }
    return this._buildPidSource('rust', kp, ki, kd, umin, umax, sampleRateHz, dt);
  }

  /**
   * Shared tagged-line source builder for both PID targets. Each emitted line
   * carries a coverage tag; consecutive lines sharing a tag form one
   * coverageMap range. Returns {lang, source, contracts, coverageMap}.
   */
  _buildPidSource(lang, kp, ki, kd, umin, umax, fsHz, dt) {
    const isC = lang === 'c';
    const file = isC ? 'pid_flight.c' : 'pid_controller.rs';
    const contracts = [
      { id: 'PID-C01', expr: 'umax > umin' },
      { id: 'PID-C02', expr: 'sampleRateHz > 0.0' },
      { id: 'PID-C03', expr: isC ? 'PID_DT == 1.0 / sampleRateHz' : 'PID_DT == 1.0 / sampleRateHz' },
      { id: 'PID-C04', expr: isC
        ? 'isfinite(setpoint) && isfinite(measurement) at entry'
        : 'setpoint.is_finite() && measurement.is_finite() at entry' },
      { id: 'PID-C05', expr: 'umin <= u <= umax on return' },
      { id: 'PID-C06', expr: '|integ| <= max(|umin|, |umax|) after every step' },
      { id: 'PID-C07', expr: isC
        ? 'no dynamic allocation, no recursion, no stdio in the step path'
        : 'no allocation, no recursion, no std dependency' }
    ];

    const lines = [];
    let pendingTag = null;
    const put = (text, tag) => {
      lines.push({ text, tag: tag !== undefined ? tag : pendingTag });
      if (tag !== undefined) {
        pendingTag = tag;
      }
    };

    const fnL = floatLiteral;
    const dtRef = isC
      ? '1.0 / ' + fnL(fsHz)
      : '1.0 / ' + fnL(fsHz);

    if (isC) {
      put('/*', 'header');
      put(' * Generated PID position controller (OmniEng space-avionics codegen).');
      put(' * Style target: MISRA C:2012 essential subset. Fixed-width stdint');
      put(' * types, braces on every branch, single exit point, no recursion,');
      put(' * no heap, no I/O. Validation level: experimental reference.');
      put(' */');
      put('#include <stdint.h>', 'constants');
      put('');
      put(`#define PID_KP   (${fnL(kp)})  /* proportional gain */`, 'constants');
      put(`#define PID_KI   (${fnL(ki)})  /* integral gain, 1/s */`, 'constants');
      put(`#define PID_KD   (${fnL(kd)})  /* derivative gain, s */`, 'constants');
      put(`#define PID_UMIN (${fnL(umin)})  /* actuator lower limit */`, 'constants');
      put(`#define PID_UMAX (${fnL(umax)})  /* actuator upper limit */`, 'constants');
      put(`#define PID_DT   (${dtRef})  /* sample period s (1 / ${fnL(fsHz)} Hz) */`, 'constants');
      put('');
      put('typedef struct {', 'state-struct');
      put('    double integ;      /* integrator accumulator, actuator units * s */', 'state-struct');
      put('    double prevErr;    /* previous error sample */', 'state-struct');
      put('    uint8_t primed;    /* nonzero after the first executed sample */', 'state-struct');
      put('} pid_state_t;', 'state-struct');
      put('');
      put('void pid_init(pid_state_t *const s)', 'reset');
      put('{', 'reset');
      put('    s->integ = 0.0;', 'reset');
      put('    s->prevErr = 0.0;', 'reset');
      put('    s->primed = 0u;', 'reset');
      put('}', 'reset');
      put('');
      put('double pid_step(pid_state_t *const s, const double setpoint, const double measurement)', 'step-entry');
      put('{', 'step-entry');
      put('    double err;', 'step-entry');
      put('    double dTerm;', 'step-entry');
      put('    double uUnsat;', 'step-entry');
      put('    double u;', 'step-entry');
      put('    uint8_t integrateNow;', 'step-entry');
      put('');
      put('    err = setpoint - measurement;', 'error');
      put('    dTerm = 0.0;', 'derivative');
      put('    if (s->primed != 0u)', 'derivative');
      put('    {', 'derivative');
      put('        dTerm = PID_KD * (err - s->prevErr) / PID_DT;', 'derivative');
      put('    }', 'derivative');
      put('    uUnsat = (PID_KP * err) + s->integ + dTerm;', 'unsat-sum');
      put('    /* Conditional-integration anti-windup: integration is skipped only', 'antiwindup');
      put('     * when the unsaturated output is already beyond a limit and the');
      put('     * error would drive it further in the same direction. */');
      put('    if ((uUnsat > PID_UMAX) && (err > 0.0))', 'antiwindup');
      put('    {', 'antiwindup');
      put('        integrateNow = 0u;', 'antiwindup');
      put('    }', 'antiwindup');
      put('    else if ((uUnsat < PID_UMIN) && (err < 0.0))', 'antiwindup');
      put('    {', 'antiwindup');
      put('        integrateNow = 0u;', 'antiwindup');
      put('    }', 'antiwindup');
      put('    else', 'antiwindup');
      put('    {', 'antiwindup');
      put('        integrateNow = 1u;', 'antiwindup');
      put('    }', 'antiwindup');
      put('    if (integrateNow != 0u)', 'integrate');
      put('    {', 'integrate');
      put('        s->integ += PID_KI * err * PID_DT;', 'integrate');
      put('    }', 'integrate');
      put('    if (s->integ > PID_UMAX)', 'integ-clamp');
      put('    {', 'integ-clamp');
      put('        s->integ = PID_UMAX;', 'integ-clamp');
      put('    }', 'integ-clamp');
      put('    if (s->integ < PID_UMIN)', 'integ-clamp');
      put('    {', 'integ-clamp');
      put('        s->integ = PID_UMIN;', 'integ-clamp');
      put('    }', 'integ-clamp');
      put('    uUnsat = (PID_KP * err) + s->integ + dTerm;', 'resum');
      put('    if (uUnsat > PID_UMAX)', 'saturate');
      put('    {', 'saturate');
      put('        u = PID_UMAX;', 'saturate');
      put('    }', 'saturate');
      put('    else if (uUnsat < PID_UMIN)', 'saturate');
      put('    {', 'saturate');
      put('        u = PID_UMIN;', 'saturate');
      put('    }', 'saturate');
      put('    else', 'saturate');
      put('    {', 'saturate');
      put('        u = uUnsat;', 'saturate');
      put('    }', 'saturate');
      put('    s->prevErr = err;', 'commit');
      put('    s->primed = 1u;', 'commit');
      put('    return u;', 'return-node');
      put('}', 'return-node');
    } else {
      // Literal '#![no_std]' assembled by concatenation so quoting is safe.
      const noStd = '#![' + 'no' + '_std]';
      put(noStd, 'header');
      put('//! Generated PID position controller (OmniEng space-avionics codegen).');
      put('//! Core-only f64 math, no allocation, no recursion, no I/O.');
      put('//! Validation level: experimental reference.');
      put('');
      put('/// Tuning baked in at generation time.', 'constants');
      put(`pub const PID_KP: f64 = ${fnL(kp)};`, 'constants');
      put(`pub const PID_KI: f64 = ${fnL(ki)};`, 'constants');
      put(`pub const PID_KD: f64 = ${fnL(kd)};`, 'constants');
      put(`pub const PID_UMIN: f64 = ${fnL(umin)};`, 'constants');
      put(`pub const PID_UMAX: f64 = ${fnL(umax)};`, 'constants');
      put(`pub const PID_DT: f64 = ${dtRef}; // sample period, s`, 'constants');
      put('');
      put('#[derive(Clone, Copy, Debug)]', 'state-struct');
      put('pub struct PidState {', 'state-struct');
      put('    integ: f64,', 'state-struct');
      put('    prev_err: f64,', 'state-struct');
      put('    primed: bool,', 'state-struct');
      put('}', 'state-struct');
      put('');
      put('impl PidState {', 'reset');
      put('    pub fn new() -> Self {', 'reset');
      put('        PidState { integ: 0.0, prev_err: 0.0, primed: false }', 'reset');
      put('    }', 'reset');
      put('');
      put('    pub fn reset(&mut self) {', 'reset');
      put('        self.integ = 0.0;', 'reset');
      put('        self.prev_err = 0.0;', 'reset');
      put('        self.primed = false;', 'reset');
      put('    }', 'reset');
      put('');
      put('    pub fn step(&mut self, setpoint: f64, measurement: f64) -> f64 {', 'step-entry');
      put('        let err = setpoint - measurement;', 'error');
      put('        let d_term = if self.primed {', 'derivative');
      put('            PID_KD * (err - self.prev_err) / PID_DT', 'derivative');
      put('        } else {', 'derivative');
      put('            0.0', 'derivative');
      put('        };', 'derivative');
      put('        let unsat = PID_KP * err + self.integ + d_term;', 'unsat-sum');
      put('        // Conditional-integration anti-windup: integration is skipped', 'antiwindup');
      put('        // when the unsaturated output is already beyond a limit and the');
      put('        // error would drive it further in the same direction.');
      put('        let integrate = !((unsat > PID_UMAX && err > 0.0)', 'antiwindup');
      put('            || (unsat < PID_UMIN && err < 0.0));', 'antiwindup');
      put('        if integrate {', 'integrate');
      put('            self.integ += PID_KI * err * PID_DT;', 'integrate');
      put('        }', 'integrate');
      put('        if self.integ > PID_UMAX {', 'integ-clamp');
      put('            self.integ = PID_UMAX;', 'integ-clamp');
      put('        }', 'integ-clamp');
      put('        if self.integ < PID_UMIN {', 'integ-clamp');
      put('            self.integ = PID_UMIN;', 'integ-clamp');
      put('        }', 'integ-clamp');
      put('        let un = PID_KP * err + self.integ + d_term;', 'resum');
      put('        let u = if un > PID_UMAX {', 'saturate');
      put('            PID_UMAX', 'saturate');
      put('        } else if un < PID_UMIN {', 'saturate');
      put('            PID_UMIN', 'saturate');
      put('        } else {', 'saturate');
      put('            un', 'saturate');
      put('        };', 'saturate');
      put('        self.prev_err = err;', 'commit');
      put('        self.primed = true;', 'commit');
      put('        u', 'return-node');
      put('    }', 'return-node');
      put('}', 'return-node');
    }

    const source = lines.map((l) => l.text).join('\n') + '\n';
    const coverageMap = [];
    let start = 0;
    while (start < lines.length) {
      const tag = lines[start].tag;
      let end = start;
      while (end + 1 < lines.length && lines[end + 1].tag === tag) {
        end += 1;
      }
      coverageMap.push({
        id: `COV-${coverageMap.length + 1}`,
        node: tag,
        file,
        lines: [start + 1, end + 1]
      });
      start = end + 1;
    }
    return { lang, source, contracts, coverageMap, validationLevel: 'experimental' };
  }

  // -------------------------------------------------------- 4. ECLSS balance

  /**
   * ECLSS consumables closure by simultaneous fixed-point iteration.
   * Stoichiometry:
   *   electrolysis: 2 H2O -> 2 H2 + O2
   *   Sabatier:     CO2 + 4 H2 -> CH4 + 2 H2O (feed = captured CO2)
   * Crew water loop recovery: WATER_RECOVERY = 0.93 (kg potable per kg drawn).
   * Unknowns u = [electrolysis water feed, storage water makeup, net O2 rate
   * to storage]; residuals; under-relaxed (0.5) diagonal-Newton iteration to
   * 1e-9 kg/day on every residual.
   *
   * @param {object} [args]
   * @param {number} [args.crew=6]
   * @param {number} [args.o2PerCrewKgDay=0.84]
   * @param {number} [args.co2PerCrewKgDay=1.04]
   * @param {number} [args.waterPerCrewKgDay=3.5]
   * @param {number} [args.sabatierEfficiency=0.98] CO2 conversion fraction
   * @param {number} [args.sorbentEfficiency=0.95] cabin CO2 capture fraction
   * @param {number} [args.durationDays=180]
   * @returns {{validationLevel: string, converged: boolean, iterations: number,
   *   residuals: {h2KgPerDay: number, waterKgPerDay: number, o2KgPerDay: number,
   *   maxAbsKgPerDay: number}, residualTolerance: number, relaxation: number,
   *   ratesPerDay: object, masses: object, verdictSustainable: boolean,
   *   verdictCriteria: object, constants: object}}
   */
  eclssBalance(args = {}) {
    const {
      crew = 6,
      o2PerCrewKgDay = 0.84,
      co2PerCrewKgDay = 1.04,
      waterPerCrewKgDay = 3.5,
      sabatierEfficiency = 0.98,
      sorbentEfficiency = 0.95,
      durationDays = 180
    } = args;
    if (!Number.isFinite(crew) || crew < 0) {
      throw new Error('eclssBalance: crew must be >= 0');
    }
    for (const v of [o2PerCrewKgDay, co2PerCrewKgDay, waterPerCrewKgDay]) {
      if (!Number.isFinite(v) || v < 0) {
        throw new Error('eclssBalance: per-crew rates must be finite and >= 0');
      }
    }
    for (const e of [sabatierEfficiency, sorbentEfficiency]) {
      if (!Number.isFinite(e) || e <= 0 || e > 1) {
        throw new Error('eclssBalance: efficiencies must be in (0, 1]');
      }
    }
    if (!Number.isFinite(durationDays) || durationDays <= 0) {
      throw new Error('eclssBalance: durationDays must be positive');
    }

    // Molar masses, kg/mol.
    const M_H2O = 18.01528;
    const M_H2 = 2.01588;
    const M_O2 = 31.9988;
    const M_CO2 = 44.0095;
    const M_CH4 = 16.0432;

    // Documented loop constants / thresholds.
    const WATER_RECOVERY = 0.93; // kg potable recovered per kg drawn
    const MAKEUP_RESUPPLY_FRACTION = 0.10; // max storage makeup as fraction of demand

    // Per-day stoichiometric rates (fixed given the parameters).
    const co2Generated = crew * co2PerCrewKgDay;
    const co2Captured = sorbentEfficiency * co2Generated;
    const co2Converted = sabatierEfficiency * co2Captured;
    const co2Vented = co2Generated - co2Converted;
    const h2Demand = co2Converted * ((4 * M_H2) / M_CO2);
    const ch4Rate = co2Converted * (M_CH4 / M_CO2);
    const sabWaterRate = co2Converted * ((2 * M_H2O) / M_CO2);
    const potableDemand = crew * waterPerCrewKgDay;
    const potableFromRecycle = WATER_RECOVERY * potableDemand;
    const loopLosses = potableDemand - potableFromRecycle;

    const H2_PER_WATER = M_H2 / M_H2O;
    const O2_PER_WATER = (0.5 * M_O2) / M_H2O;

    // Simultaneous under-relaxed iteration on u = [mElect, makeup, o2Net].
    // Diagonal derivatives: dr0/du0 = H2_PER_WATER, dr1/du1 = 1, dr2/du2 = -1.
    const u = [0, 0, 0];
    const diag = [H2_PER_WATER, 1, -1];
    const relax = 0.5;
    const tol = 1e-9;
    const maxIter = 500;
    const residualOf = (uu) => [
      uu[0] * H2_PER_WATER - h2Demand,
      uu[1] + potableFromRecycle + sabWaterRate - potableDemand,
      uu[0] * O2_PER_WATER - crew * o2PerCrewKgDay - uu[2]
    ];
    let r = residualOf(u);
    let converged = false;
    let iterations = 0;
    for (let it = 0; it < maxIter; it += 1) {
      r = residualOf(u);
      let worst = 0;
      for (let i = 0; i < 3; i += 1) {
        worst = Math.max(worst, Math.abs(r[i]));
      }
      iterations = it + 1;
      if (worst < tol) {
        converged = true;
        break;
      }
      for (let i = 0; i < 3; i += 1) {
        u[i] -= (relax * r[i]) / diag[i];
      }
    }
    r = residualOf(u);

    const o2ProducedPerDay = u[0] * O2_PER_WATER;
    const o2CrewPerDay = crew * o2PerCrewKgDay;
    const netO2StoragePerDay = u[2]; // > 0: surplus stored/vented; < 0: reserve draw
    const makeupFromStorage = Math.max(0, u[1]);
    const surplusWaterDumped = Math.max(0, -u[1]);

    const q = durationDays;
    const masses = {
      durationDays: q,
      waterElectrolyzed_kg: u[0] * q,
      o2Produced_kg: o2ProducedPerDay * q,
      o2ConsumedByCrew_kg: o2CrewPerDay * q,
      o2NetStoredOrVented_kg: netO2StoragePerDay * q,
      co2Generated_kg: co2Generated * q,
      co2Captured_kg: co2Captured * q,
      co2ConvertedSabatier_kg: co2Converted * q,
      co2Vented_kg: co2Vented * q,
      ch4Vented_kg: ch4Rate * q,
      sabatierWater_kg: sabWaterRate * q,
      potableDemand_kg: potableDemand * q,
      potableFromRecycle_kg: potableFromRecycle * q,
      makeupWaterFromStorage_kg: makeupFromStorage * q,
      surplusWaterDumped_kg: surplusWaterDumped * q,
      loopLosses_kg: loopLosses * q
    };

    const o2CoversCrew = netO2StoragePerDay >= -1e-12;
    const makeupOK = makeupFromStorage <= MAKEUP_RESUPPLY_FRACTION * potableDemand + 1e-12;
    const verdictSustainable = converged && o2CoversCrew && makeupOK;

    return {
      validationLevel: 'experimental',
      converged,
      iterations,
      residualTolerance: tol,
      relaxation: relax,
      residuals: {
        h2KgPerDay: r[0],
        waterKgPerDay: r[1],
        o2KgPerDay: r[2],
        maxAbsKgPerDay: Math.max(Math.abs(r[0]), Math.abs(r[1]), Math.abs(r[2]))
      },
      ratesPerDay: {
        co2Generated,
        co2Captured,
        co2ConvertedSabatier: co2Converted,
        co2Vented,
        electrolysisWater: u[0],
        h2ConsumedBySabatier: h2Demand,
        o2Produced: o2ProducedPerDay,
        o2CrewDemand: o2CrewPerDay,
        o2NetStoredOrVented: netO2StoragePerDay,
        ch4Produced: ch4Rate,
        sabatierWater: sabWaterRate,
        potableDemand,
        potableFromRecycle,
        makeupWaterFromStorage: makeupFromStorage,
        surplusWaterDumped,
        loopLosses
      },
      masses,
      verdictSustainable,
      verdictCriteria: {
        converged,
        o2CoversCrew,
        makeupWithinResupplyBudget: makeupOK,
        makeupBudgetKgPerDay: MAKEUP_RESUPPLY_FRACTION * potableDemand
      },
      constants: {
        WATER_RECOVERY,
        M_H2O,
        M_H2,
        M_O2,
        M_CO2,
        M_CH4,
        stoich: 'CO2 + 4 H2 -> CH4 + 2 H2O; 2 H2O -> 2 H2 + O2'
      }
    };
  }
}

module.exports = { SpaceAvionicsTmrFlight, mulberry32 };
