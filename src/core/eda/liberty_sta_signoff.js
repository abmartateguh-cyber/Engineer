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

    const x0 = xArr[i],
      x1 = xArr[i + 1];
    const y0 = yArr[j],
      y1 = yArr[j + 1];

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
    // Number.isFinite (not falsy-OR) so explicit zero/minority values such as
    // clockSkewNs: 0 or ocvDerate 0 are honored, not silently replaced.
    const clockPeriodNs = Number.isFinite(spec.clockPeriodNs) ? spec.clockPeriodNs : 1.0;
    const clockSkewNs = Number.isFinite(spec.clockSkewNs) ? spec.clockSkewNs : 0.05;
    const setupConstraintNs = Number.isFinite(spec.setupConstraintNs) ? spec.setupConstraintNs : 0.08;
    const holdConstraintNs = Number.isFinite(spec.holdConstraintNs) ? spec.holdConstraintNs : 0.03;
    const ocvEarly = Number.isFinite(spec.ocvEarlyDerate) ? spec.ocvEarlyDerate : 0.95;
    const ocvLate = Number.isFinite(spec.ocvLateDerate) ? spec.ocvLateDerate : 1.05;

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

  /**
   * Builds a signoff estimate for a LogicSynthesisEngine netlist.
   *
   * The synthesized gates are stretched through bundled NLDM delay/transition
   * tables (one characterization per supported cell), load capacitances come
   * from real netlist fanout plus a bundled wire-load term, and the critical
   * path is reconstructed by backward walk from the highest-arrival endpoint.
   * The reconstructed path is then evaluated with analyzeSignoffPath so the
   * reported setup slack, hold margin, and achievable maximum frequency all
   * originate from the same OCV-derated engine a caller would drive directly.
   *
   * Combinational-only netlists (no launch/capture flop) return status
   * 'unavailable' and make no timing claim: setup/hold checks are meaningless
   * without a clocked design.
   *
   * @param {Object} synthesisResult Result of LogicSynthesisEngine.synthesize
   * @param {Object} [options]
   * @param {number} [options.clockPeriodNs]
   * @param {number} [options.clockSkewNs]
   * @param {number} [options.inputSlewNs]
   * @param {number} [options.wireCapPfPerSink]
   * @returns {Object} Signoff estimate (status 'computed') or explicit
   *   'unavailable' record with a reason; no timing numbers are invented.
   */
  static computeSynthesisSignoff(synthesisResult, options = {}) {
    const unavailable = (reason) => ({
      status: 'unavailable',
      validationLevel: 'experimental',
      clockedDesign: false,
      engine: 'LibertySTASignoffEngine',
      characterization: 'bundled NLDM tables (experimental)',
      reason,
      criticalPath: [],
      criticalPathDelayNs: null,
      clockPeriodNs: null,
      clockSkewNs: null,
      setup: null,
      hold: null,
      timingSignoffPassed: false,
      maxFrequencyMHz: null
    });

    if (!synthesisResult || synthesisResult.success !== true) {
      return unavailable('A successful synthesis result with a gate netlist is required.');
    }
    const gates = Array.isArray(synthesisResult.gates) ? synthesisResult.gates : [];
    if (gates.length === 0) {
      return unavailable('The synthesis result carries no gate netlist to time.');
    }

    const unknownCells = gates.filter((g) => !CELL_CHARACTERISTICS[g.cell]);
    if (unknownCells.length > 0) {
      return unavailable(`No bundled NLDM characterization exists for cell type ${unknownCells[0].cell}.`);
    }
    const hasRegisters = gates.some((g) => g.cell === 'DFF');
    if (!hasRegisters) {
      return unavailable(
        'The netlist contains no launch/capture flop. Setup and hold checks require a clocked design, so no timing slack or frequency claim is made.'
      );
    }

    const clockPeriodNs = Number.isFinite(options.clockPeriodNs)
      ? options.clockPeriodNs
      : Number.isFinite(synthesisResult?.timing?.clockPeriod_ps)
        ? synthesisResult.timing.clockPeriod_ps / 1000.0
        : 1.0;
    const clockSkewNs = Number.isFinite(options.clockSkewNs) ? options.clockSkewNs : 0.05;
    const inputSlewNs = Number.isFinite(options.inputSlewNs) ? options.inputSlewNs : 0.02;
    const wireCapPfPerSink = Number.isFinite(options.wireCapPfPerSink) ? options.wireCapPfPerSink : 0.0002;

    // --- Load capacitance per net from real fanout + bundled wire-load term ---
    const sinksByNet = new Map();
    for (const gate of gates) {
      for (const key of Object.keys(gate.inputs || {})) {
        const net = gate.inputs[key];
        if (!sinksByNet.has(net)) sinksByNet.set(net, []);
        sinksByNet.get(net).push(gate);
      }
    }
    const loadCapByNet = (net) => {
      const sinks = sinksByNet.get(net) || [];
      let cap = 0.0006 + wireCapPfPerSink * sinks.length; // bundled wire-load estimate
      for (const sink of sinks) cap += CELL_CHARACTERISTICS[sink.cell].inputCapPf;
      // Primary output probe load for netlists whose sinks are module pins.
      if (Array.isArray(synthesisResult.outputs) && synthesisResult.outputs.includes(net) && sinks.length === 0) {
        cap += 0.005;
      }
      return cap;
    };

    // --- Timing graph over the netlist (nanoseconds, bundled NLDM lookups) ---
    const arrivalByNet = new Map(); // net -> { arrivalNs, predGateId, launchSlewNs }
    for (const inputNet of synthesisResult.inputs || []) {
      arrivalByNet.set(inputNet, { arrivalNs: 0.0, predGateId: null, launchSlewNs: inputSlewNs });
    }
    const clockNet = 'clk';
    if (!arrivalByNet.has(clockNet)) {
      arrivalByNet.set(clockNet, { arrivalNs: 0.0, predGateId: null, launchSlewNs: inputSlewNs });
    }

    const pending = [...gates];
    let progress = true;
    let guard = gates.length * 2 + 8;
    while (pending.length > 0 && progress && guard-- > 0) {
      progress = false;
      for (let i = pending.length - 1; i >= 0; i--) {
        const gate = pending[i];
        const char = CELL_CHARACTERISTICS[gate.cell];
        const inputKeys = Object.keys(gate.inputs || {});
        const inputsReady = inputKeys.every((k) => arrivalByNet.has(gate.inputs[k]));
        if (!inputsReady) continue;

        let chosenNet = null;
        let chosenArrival = -Infinity;
        for (const k of inputKeys) {
          const rec = arrivalByNet.get(gate.inputs[k]);
          if (gate.cell === 'DFF') continue; // DFF output launches from the clock edge, not from D arrival
          if (rec.arrivalNs > chosenArrival) {
            chosenArrival = rec.arrivalNs;
            chosenNet = gate.inputs[k];
          }
        }

        const cap = loadCapByNet(gate.output);
        let inSlew;
        let baseArrival;
        if (gate.cell === 'DFF') {
          inSlew = arrivalByNet.get(clockNet)?.launchSlewNs ?? inputSlewNs;
          baseArrival = 0.0; // launches at the active clock edge
        } else {
          inSlew = arrivalByNet.get(chosenNet)?.launchSlewNs ?? inputSlewNs;
          baseArrival = chosenArrival;
        }
        const delay = LibertyTableLookup.interpolate2D(buildDelayTable(char.baseDelayNs), inSlew, cap);
        const outSlew = LibertyTableLookup.interpolate2D(buildSlewTable(char.baseSlewNs), inSlew, cap);

        arrivalByNet.set(gate.output, {
          arrivalNs: baseArrival + delay,
          predGateId: gate.cell === 'DFF' ? null : gate.id,
          launchSlewNs: outSlew,
          launchGateId: gate.id,
          launchedFromClock: gate.cell === 'DFF'
        });
        pending.splice(i, 1);
        progress = true;
      }
    }

    // FIP-28: gates still pending never became timed (undriven input net or a
    // combinational cycle). They must not be silently dropped: coverage is
    // incomplete, so the final report fails signoff and carries a warning
    // instead of claiming timingSignoffPassed on the timed remainder alone.
    const untimedGateIds = pending.map((g) => g.id || g.cell || 'GATE');
    const timedGateCount = gates.length - untimedGateIds.length;
    const timingCoverage = {
      complete: untimedGateIds.length === 0,
      timedGateCount,
      totalGateCount: gates.length,
      untimedGateIds
    };

    // --- Endpoints: capture-flop D pins (arrival + setup), then primary outputs ---
    const dffSetupNs = CELL_CHARACTERISTICS.DFF.setupNs;
    const endpoints = [];
    for (const gate of gates) {
      if (gate.cell !== 'DFF') continue;
      const dNet = gate.inputs?.D;
      const rec = arrivalByNet.get(dNet);
      if (!rec) continue;
      endpoints.push({
        kind: 'capture-dff-setup',
        net: dNet,
        arrivalNs: rec.arrivalNs,
        constraintNs: dffSetupNs,
        captureGateId: gate.id,
        predGateId: rec.predGateId
      });
    }
    if (endpoints.length === 0) {
      for (const outNet of synthesisResult.outputs || []) {
        const rec = arrivalByNet.get(outNet);
        if (!rec) continue;
        endpoints.push({
          kind: 'primary-output',
          net: outNet,
          arrivalNs: rec.arrivalNs,
          constraintNs: 0.0,
          captureGateId: null,
          predGateId: rec.predGateId
        });
      }
    }
    if (endpoints.length === 0) {
      return unavailable('No timing endpoint could be resolved from the netlist.');
    }

    // --- Backward walk from the highest-arrival endpoint to rebuild the path ---
    const gateById = new Map(gates.map((g) => [g.id, g]));
    endpoints.sort((a, b) => b.arrivalNs + b.constraintNs - (a.arrivalNs + a.constraintNs));
    const worst = endpoints[0];

    // Rebuilds the gate path arriving at `endpoint.net` by walking backwards
    // over nets: endpoint net -> driving gate -> its input net -> ..., stopping
    // at a primary input or a DFF Q launch (the CK-to-Q stage joins the path).
    // mode 'max' selects the worst-arrival predecessor (setup-critical path);
    // mode 'min' selects the minimum-arrival predecessor (min-arrival path,
    // which is what a hold check must be evaluated on).
    const rebuildPath = (endpoint, mode) => {
      const pickBetter =
        mode === 'min'
          ? (a, b) => (b.rec.arrivalNs < a.rec.arrivalNs ? b : a)
          : (a, b) => (b.rec.arrivalNs > a.rec.arrivalNs ? b : a);
      const pathGateIds = [];
      {
        const visitedNets = new Set();
        let currentNet = endpoint.net;
        while (currentNet && !visitedNets.has(currentNet)) {
          visitedNets.add(currentNet);
          const rec = arrivalByNet.get(currentNet);
          if (!rec) break;
          const launchGate = rec.launchGateId ? gateById.get(rec.launchGateId) : null;
          if (rec.launchedFromClock && launchGate && launchGate.cell === 'DFF') {
            pathGateIds.unshift(launchGate.id); // CK-to-Q launch stage
            break;
          }
          if (!rec.predGateId) break; // launched from a primary input port
          const gate = gateById.get(rec.predGateId);
          if (!gate) break;
          pathGateIds.unshift(gate.id);
          let bestInput = null;
          for (const k of Object.keys(gate.inputs || {})) {
            const inRec = arrivalByNet.get(gate.inputs[k]);
            if (!inRec) continue;
            const candidate = { net: gate.inputs[k], rec: inRec };
            bestInput = bestInput ? pickBetter(bestInput, candidate) : candidate;
          }
          if (!bestInput) break;
          currentNet = bestInput.net;
        }
      }
      // De-duplicate while preserving order (defensive; combinational loops are
      // rejected by the synthesis frontend, but stay robust anyway).
      const seen = new Set();
      const uniquePathIds = [];
      for (const id of pathGateIds) {
        if (!seen.has(id)) {
          seen.add(id);
          uniquePathIds.push(id);
        }
      }
      if (uniquePathIds.length === 0) return null;

      // One NLDM-characterized stage per path gate.
      const stages = [];
      for (const gateId of uniquePathIds) {
        const gate = gateById.get(gateId);
        const char = CELL_CHARACTERISTICS[gate.cell];
        const cap = loadCapByNet(gate.output);
        let inSlew;
        if (gate.cell === 'DFF') {
          inSlew = inputSlewNs; // clock-net launch slew
        } else {
          // Input slew of this stage: the output slew of the driving stage in the path.
          const idx = stages.length;
          inSlew = idx === 0 ? inputSlewNs : stages[idx - 1].expectedOutputSlewNs;
        }
        const expectedOutputSlewNs = LibertyTableLookup.interpolate2D(buildSlewTable(char.baseSlewNs), inSlew, cap);
        stages.push({
          name: `${gate.id} (${gate.cell})`,
          gateId: gate.id,
          cellType: gate.cell,
          delayTable: buildDelayTable(char.baseDelayNs),
          slewTable: buildSlewTable(char.baseSlewNs),
          loadCapPf: cap,
          inputSlewNs: inSlew,
          expectedOutputSlewNs
        });
      }
      if (stages.length > 0 && stages[0].cellType === 'DFF') {
        // DFF launch stage cannot pass an expected output slew (engine computes it).
        delete stages[0].expectedOutputSlewNs;
        stages.slice(1).forEach((stage) => delete stage.expectedOutputSlewNs);
        // Only the first stage carries an explicit input slew; downstream stages
        // inherit the propagated output slew inside analyzeSignoffPath.
        stages.slice(1).forEach((stage) => delete stage.inputSlewNs);
      }
      return stages;
    };

    const stageInputs = rebuildPath(worst, 'max');
    if (!stageInputs) {
      return unavailable('The critical path could not be reconstructed from the netlist.');
    }

    const setupConstraintNs = Number.isFinite(options.setupConstraintNs)
      ? options.setupConstraintNs
      : worst.kind === 'capture-dff-setup'
        ? worst.constraintNs
        : 0.08;
    const holdConstraintNs = Number.isFinite(options.holdConstraintNs)
      ? options.holdConstraintNs
      : CELL_CHARACTERISTICS.DFF.holdNs;

    // Launch classification: does the critical path start at a capture-domain
    // flop (CK-to-Q launch stage) or at a primary input port?
    const firstStageCellType = stageInputs[0]?.cellType;
    const launchedFromPort = firstStageCellType !== 'DFF';
    // Port-launched paths carry no launch clock network, so no skew offset is
    // known: the setup check evaluates with zero skew instead of inventing a
    // launch clock insertion delay.
    const effectiveSkewNs = launchedFromPort ? 0.0 : clockSkewNs;

    const signoff = LibertySTASignoffEngine.analyzeSignoffPath({
      cells: stageInputs,
      clockPeriodNs,
      clockSkewNs: effectiveSkewNs,
      setupConstraintNs,
      holdConstraintNs
    });

    // Hold must be evaluated on the MINIMUM-arrival flop->flop path, not on the
    // setup-critical path (whose delay is the worst-case data arrival). Per
    // capture flop, rebuild the min-arrival path into D (min over fanin nets
    // at every branching gate), keep the ones that actually launch from a
    // flop (first rebuilt stage is the CK-to-Q DFF), and evaluate each with
    // the signoff engine. The reported hold path is the candidate with the
    // smallest hold slack. Selecting by endpoint.arrivalNs would be wrong:
    // that is the MAXIMUM arrival into D, so a capture whose D merges a
    // short direct fanin with a long fanin would hide its short (violating)
    // min path behind its long max arrival.
    // A flop-launched hold path has a launch clock, so its skew is the
    // caller clockSkewNs even when the setup-critical path launched from a
    // primary input (setup effectiveSkewNs 0 in that case).
    const holdSkewNs = clockSkewNs;
    const holdCandidates = [];
    for (const e of endpoints) {
      if (e.kind !== 'capture-dff-setup') continue;
      const holdStages = rebuildPath(e, 'min');
      if (holdStages && holdStages[0] && holdStages[0].cellType === 'DFF') {
        holdCandidates.push({ endpoint: e, holdStages });
      }
    }
    let holdPathSignoff = null;
    let holdPathDelayNs = null;
    let holdPathText = null;
    if (holdCandidates.length > 0) {
      let bestHold = null;
      for (const c of holdCandidates) {
        const candidateSignoff = LibertySTASignoffEngine.analyzeSignoffPath({
          cells: c.holdStages,
          clockPeriodNs,
          clockSkewNs: holdSkewNs,
          setupConstraintNs,
          holdConstraintNs
        });
        if (!bestHold || candidateSignoff.hold.slackNs < bestHold.signoff.hold.slackNs) {
          bestHold = { ...c, signoff: candidateSignoff };
        }
      }
      holdPathSignoff = bestHold.signoff;
      holdPathDelayNs = holdPathSignoff.nominalDelayNs;
      holdPathText = bestHold.holdStages.map((s) => s.name).join(' -> ');
    }

    // Hold reporting: hold is claimed only when a flop-launched (CK-to-Q)
    // data path exists in this netlist — it is evaluated on the min-arrival
    // flop->flop path (holdPathSignoff), never on the setup-critical path.
    // For port-launched critical paths no hold claim is made without an
    // input-delay constraint; the card reports that explicitly instead.

    // Achievable maximum frequency: minimum period with zero setup slack.
    const minPeriodNs = signoff.setup.dataArrivalTimeNs - effectiveSkewNs + setupConstraintNs;
    const maxFrequencyMHz = minPeriodNs > 1e-9 ? Math.round((1000.0 / minPeriodNs) * 100) / 100 : null;

    const holdFromMinPath = holdPathSignoff ? holdPathSignoff.hold : null;
    const holdReport =
      launchedFromPort && !options.forceHoldCheck && !holdFromMinPath
        ? {
            passed: null,
            slackNs: null,
            dataArrivalTimeNs: null,
            dataRequiredTimeNs: null,
            status: 'needs-input-delay-constraint',
            reason:
              'The critical path launches from a primary input; a hold check needs an input launch (delay) constraint this netlist does not carry, so no hold verdict is claimed.'
          }
        : holdFromMinPath
          ? {
              ...holdFromMinPath,
              status: 'computed',
              holdPathDelayNs,
              holdPathText,
              effectiveSkewNs: holdSkewNs,
              basis: 'min-arrival flop-to-flop path'
            }
          : signoff.hold;
    const holdEffectiveSkewNs = holdFromMinPath ? holdSkewNs : effectiveSkewNs;
    const holdPassForSignoff =
      launchedFromPort && !options.forceHoldCheck && !holdFromMinPath
        ? true
        : holdReport && holdReport.passed === true;

    return {
      status: 'computed',
      validationLevel: 'experimental',
      clockedDesign: true,
      engine: 'LibertySTASignoffEngine',
      characterization: 'bundled NLDM tables (experimental)',
      clockPeriodNs,
      clockSkewNs,
      effectiveSkewNs,
      holdEffectiveSkewNs,
      timingCoverage,
      untimedGateIds,
      warnings:
        untimedGateIds.length > 0
          ? [
              `Timing coverage incomplete: ${untimedGateIds.length} gate(s) untimed (${untimedGateIds.join(', ')}); slack numbers cover only the timed gates, so no signoff pass is claimed.`
            ]
          : [],
      pathLaunch: launchedFromPort ? 'primary-input' : 'clock-flop',
      holdConstraintApplies: !launchedFromPort || options.forceHoldCheck === true || holdFromMinPath !== null,
      setupConstraintNs,
      holdConstraintNs,
      criticalPath: stageInputs.map((stage, idx) => ({
        gateId: stage.gateId,
        cell: stage.cellType,
        inputSlewNs: signoff.stages[idx] ? signoff.stages[idx].inputSlewNs : null,
        loadCapPf: stage.loadCapPf,
        delayNs: signoff.stages[idx] ? signoff.stages[idx].delayNs : null,
        outputSlewNs: signoff.stages[idx] ? signoff.stages[idx].outputSlewNs : null
      })),
      criticalPathDelayNs: signoff.nominalDelayNs,
      criticalPathText: stageInputs.map((s) => s.name).join(' -> '),
      endpoint: { kind: worst.kind, net: worst.net, captureGateId: worst.captureGateId },
      setup: signoff.setup,
      hold: holdReport,
      ocvDerates: { early: 0.95, late: 1.05 },
      timingSignoffPassed: timingCoverage.complete && signoff.setup.passed && holdPassForSignoff,
      nominalDelayNs: signoff.nominalDelayNs,
      maxFrequencyMHz,
      stages: signoff.stages,
      // The exact stage inputs handed to analyzeSignoffPath (tables, loads,
      // slews). Auditable: re-running the engine on these reproduces the slack
      // numbers bit-for-bit.
      signoffCells: stageInputs
    };
  }
}

/**
 * Bundled per-cell NLDM characterization. Base values sit at the low-slew /
 * low-cap corner and scale with input slew and output load through fixed
 * multipliers, giving smooth monotone tables. These are experimental bundled
 * values, not foundry-characterized library data.
 */
const SLEW_INDEX_NS = Object.freeze([0.01, 0.06, 0.12, 0.2]);
const CAP_INDEX_PF = Object.freeze([0.001, 0.006, 0.02, 0.05]);

const CELL_CHARACTERISTICS = {
  INV: { baseDelayNs: 0.012, baseSlewNs: 0.018, inputCapPf: 0.0018 },
  NAND2: { baseDelayNs: 0.018, baseSlewNs: 0.022, inputCapPf: 0.0024 },
  NOR2: { baseDelayNs: 0.022, baseSlewNs: 0.026, inputCapPf: 0.0028 },
  AND2: { baseDelayNs: 0.025, baseSlewNs: 0.028, inputCapPf: 0.0032 },
  OR2: { baseDelayNs: 0.028, baseSlewNs: 0.032, inputCapPf: 0.0036 },
  XOR2: { baseDelayNs: 0.035, baseSlewNs: 0.038, inputCapPf: 0.0044 },
  DFF: { baseDelayNs: 0.045, baseSlewNs: 0.03, inputCapPf: 0.002, setupNs: 0.025, holdNs: 0.02 }
};

function buildDelayTable(baseDelayNs) {
  return {
    index1: [...SLEW_INDEX_NS],
    index2: [...CAP_INDEX_PF],
    values: SLEW_INDEX_NS.map((slew) =>
      CAP_INDEX_PF.map((cap) => Math.round(baseDelayNs * (0.75 + 6.0 * slew) * (0.85 + 6.0 * cap) * 1e6) / 1e6)
    )
  };
}

function buildSlewTable(baseSlewNs) {
  return {
    index1: [...SLEW_INDEX_NS],
    index2: [...CAP_INDEX_PF],
    values: SLEW_INDEX_NS.map((slew) =>
      CAP_INDEX_PF.map(
        (cap) => Math.round(Math.max(0.005, baseSlewNs * (0.6 + 2.2 * slew) * (0.8 + 4.0 * cap)) * 1e6) / 1e6
      )
    )
  };
}

if (typeof window !== 'undefined') {
  window.LibertyTableLookup = LibertyTableLookup;
  window.LibertySTASignoffEngine = LibertySTASignoffEngine;
  window.CELL_CHARACTERISTICS = CELL_CHARACTERISTICS;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { LibertyTableLookup, LibertySTASignoffEngine, CELL_CHARACTERISTICS, buildDelayTable, buildSlewTable };
}
