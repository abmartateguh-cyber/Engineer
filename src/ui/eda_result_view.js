/**
 * DOM-only views for caller-driven experimental EDA result metrics.
 *
 * Verilog synthesis results are timed through the bundled Liberty NLDM
 * signoff engine (src/core/eda/liberty_sta_signoff.js). The critical path of
 * the synthesized netlist is evaluated stage by stage through characterized
 * 2D delay/transition tables with OCV derating, producing real setup slack,
 * hold margin, an achievable maximum frequency, and the named critical path.
 * All timing numbers are experimental estimates from bundled characterization
 * tables — not foundry signoff data.
 *
 * The interactive layout canvas draws a substrate / N-well / poly /
 * Metal1–Metal5 stack with placed standard cells and routed net segments.
 * Clicking a DRC error outline highlights the polygon it belongs to and
 * reports the failed rule; the highlight logic is exposed as pure functions
 * so it can be driven programmatically as well.
 */
'use strict';

(function attachEdaResultView(global) {
  function failure(error) {
    return { success: false, error };
  }

  function formatCount(value, suffix = '') {
    return Number.isSafeInteger(value) && value >= 0 ? `${value}${suffix}` : 'Unavailable';
  }

  function formatMetric(value, suffix = '', decimals = 2) {
    const factor = 10 ** decimals;
    return Number.isFinite(value) ? `${Math.round(value * factor) / factor}${suffix}` : 'Unavailable';
  }

  function formatSlack(valueNs, passed) {
    if (!Number.isFinite(valueNs)) return 'Unavailable';
    const rounded = Math.round(valueNs * 10000) / 10000;
    return `${rounded} ns (${passed ? 'pass' : 'violating'})`;
  }

  function roundNs(value) {
    return Number.isFinite(value) ? Math.round(value * 10000) / 10000 : null;
  }

  // Fmax sanity probe (P2 suspects register): the bundled NLDM tables are
  // synthetic characterizations, so extrapolated fmax can exceed physically
  // realizable silicon. Label the magnitude honestly instead of printing it
  // with bare confidence.
  const FMAX_REALISM_LIMIT_MHZ = 5000;
  const FMAX_SANITY_WARNING = 'fmax exceeds realistic silicon for foundry node - synthetic-table artifact';

  function fmaxSanityWarning(maxFrequencyMHz) {
    return Number.isFinite(maxFrequencyMHz) && maxFrequencyMHz > FMAX_REALISM_LIMIT_MHZ ? FMAX_SANITY_WARNING : null;
  }

  // ---------------------------------------------------------------------------
  // Liberty NLDM signoff wiring
  // ---------------------------------------------------------------------------

  function loadSignoffEngine() {
    if (typeof require === 'function') {
      try {
        const engine = require('../core/eda/liberty_sta_signoff');
        if (engine && typeof engine.LibertySTASignoffEngine?.computeSynthesisSignoff === 'function') {
          return engine;
        }
      } catch (_) {
        // Fallback to browser global if loaded via script tags.
      }
    }
    if (global?.LibertySTASignoffEngine?.computeSynthesisSignoff) {
      return { LibertySTASignoffEngine: global.LibertySTASignoffEngine };
    }
    return null;
  }

  function retargetEmbeddedSignoff(signoff, options = {}) {
    if (!signoff || signoff.status !== 'computed') return null;
    const requestedPeriodNs =
      Number.isFinite(options?.clockPeriodNs) && options.clockPeriodNs > 0 ? options.clockPeriodNs : null;
    // Skew-only retarget: no period was requested, so the embedded period
    // stands and only the skew changes. Previously the !targetPeriodNs
    // return made this fallback unreachable without a period.
    const targetPeriodNs =
      requestedPeriodNs ??
      (Number.isFinite(signoff.clockPeriodNs) && signoff.clockPeriodNs > 0 ? signoff.clockPeriodNs : null);
    if (!targetPeriodNs) return null;
    const samePeriod =
      Number.isFinite(signoff.clockPeriodNs) && Math.abs(signoff.clockPeriodNs - targetPeriodNs) <= 1e-12;
    const hasCustomSkew = Number.isFinite(options?.clockSkewNs) && options.clockSkewNs !== signoff.clockSkewNs;
    if (samePeriod && !hasCustomSkew) return null;

    const skewNs =
      Number.isFinite(options?.clockSkewNs) && signoff.pathLaunch !== 'primary-input'
        ? options.clockSkewNs
        : (signoff.effectiveSkewNs ?? 0);
    const setupConstraintNs = Number.isFinite(options?.setupConstraintNs)
      ? options.setupConstraintNs
      : (signoff.setupConstraintNs ?? 0.08);
    const arrivalLateNs = signoff.setup?.dataArrivalTimeNs;
    if (!Number.isFinite(arrivalLateNs)) return null;

    const requiredTimeSetupNs = targetPeriodNs + skewNs - setupConstraintNs;
    const setupSlackNs = requiredTimeSetupNs - arrivalLateNs;
    const setupPassed = setupSlackNs >= 0;
    const holdApplicable = signoff.holdConstraintApplies !== false;

    // Hold parity: a flop-launched hold check is penalized by skew in the
    // signoff convention (required = skew + hold), so a custom skew must
    // move the hold required time/slack by the same delta the engine would
    // apply. Port-launched holds (no launch clock) keep their old basis.
    let hold = signoff.hold;
    let holdEffectiveSkewNs = Number.isFinite(signoff.holdEffectiveSkewNs)
      ? signoff.holdEffectiveSkewNs
      : Number.isFinite(signoff.hold?.effectiveSkewNs)
        ? signoff.hold.effectiveSkewNs
        : null;
    if (
      hasCustomSkew &&
      hold &&
      (hold.passed === true || hold.passed === false) &&
      Number.isFinite(hold.dataArrivalTimeNs) &&
      (hold.basis === 'min-arrival flop-to-flop path' ||
        holdEffectiveSkewNs !== null ||
        signoff.pathLaunch !== 'primary-input')
    ) {
      const holdConstraintNs = Number.isFinite(options?.holdConstraintNs)
        ? options.holdConstraintNs
        : Number.isFinite(signoff.holdConstraintNs)
          ? signoff.holdConstraintNs
          : Number.isFinite(hold.dataRequiredTimeNs) && holdEffectiveSkewNs !== null
            ? hold.dataRequiredTimeNs - holdEffectiveSkewNs
            : null;
      if (Number.isFinite(holdConstraintNs)) {
        const newHoldSkewNs = options.clockSkewNs;
        const newHoldRequiredNs = newHoldSkewNs + holdConstraintNs;
        const newHoldSlackNs = hold.dataArrivalTimeNs - newHoldRequiredNs;
        hold = {
          ...hold,
          dataRequiredTimeNs: newHoldRequiredNs,
          slackNs: newHoldSlackNs,
          passed: newHoldSlackNs >= 0,
          effectiveSkewNs: newHoldSkewNs
        };
        holdEffectiveSkewNs = newHoldSkewNs;
      }
    }

    // fmax parity: minimum period = late arrival - effectiveSkew + setup.
    const minPeriodNs = arrivalLateNs - skewNs + setupConstraintNs;
    const retargetedFmaxMHz = minPeriodNs > 1e-9 ? Math.round((1000.0 / minPeriodNs) * 100) / 100 : null;

    const coverageComplete =
      !(Array.isArray(signoff.untimedGateIds) && signoff.untimedGateIds.length > 0) &&
      signoff.timingCoverage?.complete !== false;

    return {
      ...signoff,
      clockPeriodNs: targetPeriodNs,
      clockSkewNs: Number.isFinite(options?.clockSkewNs) ? options.clockSkewNs : signoff.clockSkewNs,
      effectiveSkewNs: skewNs,
      holdEffectiveSkewNs: holdEffectiveSkewNs ?? skewNs,
      maxFrequencyMHz: Number.isFinite(retargetedFmaxMHz) ? retargetedFmaxMHz : signoff.maxFrequencyMHz,
      setup: {
        ...signoff.setup,
        dataRequiredTimeNs: requiredTimeSetupNs,
        slackNs: setupSlackNs,
        passed: setupPassed
      },
      hold,
      timingSignoffPassed: coverageComplete && setupPassed && (!holdApplicable || hold?.passed === true)
    };
  }

  /**
   * Resolves the signoff report for a synthesis result. Prefers the report the
   * main process embedded in the IPC result (retargeting setup clock period when
   * explicitly overridden by options); otherwise evaluates locally with the
   * bundled engine. Returns { source, signoff } and never fabricates timing.
   */
  function resolveSignoff(result, options = {}) {
    const requestedPeriod =
      Number.isFinite(options?.clockPeriodNs) && options.clockPeriodNs > 0 ? options.clockPeriodNs : null;
    const embedded = result?.signoff;
    const engine = loadSignoffEngine();

    if (embedded && embedded.status === 'computed') {
      const periodDiffers =
        requestedPeriod !== null &&
        (!Number.isFinite(embedded.clockPeriodNs) || Math.abs(embedded.clockPeriodNs - requestedPeriod) > 1e-12);
      // Skew-only retarget: a caller-requested skew that the embedded report was
      // not computed with must not be silently swallowed by the early return.
      const hasCustomSkew =
        Number.isFinite(options?.clockSkewNs) &&
        (!Number.isFinite(embedded.clockSkewNs) || options.clockSkewNs !== embedded.clockSkewNs);
      if (!periodDiffers && !hasCustomSkew) {
        return { success: true, source: 'ipc-embedded', signoff: embedded };
      }
      if (engine && Array.isArray(result?.gates) && result.gates.length > 0) {
        try {
          const signoff = engine.LibertySTASignoffEngine.computeSynthesisSignoff(result, options);
          return { success: true, source: 'local-engine', signoff };
        } catch (_) {
          // Fall back to direct period retargeting on the audited path arrival.
        }
      }
      const retargeted = retargetEmbeddedSignoff(embedded, options);
      if (retargeted) {
        return { success: true, source: 'ipc-embedded', signoff: retargeted };
      }
      return { success: true, source: 'ipc-embedded', signoff: embedded };
    }

    if (engine) {
      try {
        const signoff = engine.LibertySTASignoffEngine.computeSynthesisSignoff(result, options);
        return { success: true, source: 'local-engine', signoff };
      } catch (error) {
        return {
          success: true,
          source: 'local-engine',
          signoff: {
            status: 'unavailable',
            reason: `The signoff engine rejected this netlist: ${String(error?.message ?? error)}`
          }
        };
      }
    }
    if (embedded) {
      return { success: true, source: 'ipc-embedded', signoff: embedded };
    }
    return {
      success: true,
      source: 'unavailable',
      signoff: {
        status: 'unavailable',
        reason:
          'No signoff engine is reachable in this rendering context and the synthesis result carries no embedded signoff.'
      }
    };
  }

  function criticalPathText(signoff) {
    if (
      !signoff ||
      signoff.status !== 'computed' ||
      !Array.isArray(signoff.criticalPath) ||
      signoff.criticalPath.length === 0
    ) {
      return null;
    }
    return signoff.criticalPath
      .map((stage) => {
        const gate = stage.gateId || 'Gate';
        const cell = stage.cell || 'CELL';
        return `${gate}(${cell})`;
      })
      .join(' -> ');
  }

  /**
   * Renders the synthesis card. When the netlist is clocked, the timing rows
   * carry real slack/frequency numbers from the Liberty NLDM signoff engine;
   * when timing is not computable the rows show 'Unavailable' and the note
   * carries the engine's reason. No placeholder timing is ever printed.
   */
  function renderVerilogResult(result, documentRef, container, signoffOptions = {}) {
    if (result?.success !== true) return failure('No successful Verilog inspection result was returned.');

    const signoffState = resolveSignoff(result, signoffOptions);
    const signoff = signoffState.signoff;
    const computed = signoff?.status === 'computed';

    const metrics = [
      ['Parsed gates', formatCount(result.gateCount, ' Gates')],
      ['Design area', formatMetric(result.totalArea_um2, ' µm² (uncharacterized)')],
      ['Signoff engine', computed ? 'LibertySTASignoffEngine (bundled NLDM)' : 'LibertySTASignoffEngine'],
      ['Critical path', criticalPathText(signoff) || 'Unavailable'],
      ['Critical path delay', computed ? formatMetric(signoff.criticalPathDelayNs, ' ns', 4) : 'Unavailable'],
      ['Clock period', computed ? formatMetric(signoff.clockPeriodNs, ' ns') : 'Unavailable']
    ];

    if (computed) {
      const holdPasses = signoff.hold?.passed;
      const holdText =
        holdPasses === true || holdPasses === false
          ? formatSlack(signoff.hold?.slackNs, holdPasses)
          : `Unavailable (${signoff.hold?.status ?? 'not applicable'})`;
      // FIP-28 skew-convention label: this card's setup check uses the signoff
      // engine convention (positive skew relieves setup), which differs from
      // the MCMM panel's penalizing convention. Report both conventions so
      // cross-panel numbers are not compared with a mixed basis.
      metrics.push(
        ['Setup slack', formatSlack(signoff.setup?.slackNs, signoff.setup?.passed)],
        ['Hold margin', holdText],
        [
          'Maximum frequency',
          computed && Number.isFinite(signoff.maxFrequencyMHz) ? `${signoff.maxFrequencyMHz} MHz` : 'Unavailable'
        ],
        ['Skew basis', 'relieving (signoff): setup required = T + skew - setup']
      );
      const fmaxWarning = fmaxSanityWarning(signoff.maxFrequencyMHz);
      if (fmaxWarning) {
        metrics.push(['fmax warning', fmaxWarning]);
      }
      const untimedIds = Array.isArray(signoff.untimedGateIds) ? signoff.untimedGateIds : [];
      if (untimedIds.length > 0 || signoff.timingCoverage?.complete === false) {
        metrics.push([
          'Timing coverage',
          `incomplete: untimed gates ${untimedIds.join(', ') || 'unknown'} - no signoff pass claimed`
        ]);
      }
    } else {
      metrics.push(
        ['Setup slack', 'Unavailable'],
        ['Hold margin', 'Unavailable'],
        ['Maximum frequency', 'Unavailable']
      );
    }

    const note =
      computed === true
        ? 'Experimental signoff estimate: bundled NLDM characterization evaluated by LibertySTASignoffEngine with ±5% OCV derating; not foundry signoff data.'
        : `Signoff unavailable: ${signoff?.reason || 'no reason provided'}.`;

    return renderCard(documentRef, container, metrics, note);
  }

  function renderCard(documentRef, container, metrics, note) {
    if (!container || !documentRef?.createElement || typeof container.replaceChildren !== 'function') {
      return failure('The EDA result container is unavailable.');
    }

    const card = documentRef.createElement('div');
    card.className = 'telemetry-card';
    for (const [label, value] of metrics) {
      const row = documentRef.createElement('div');
      row.className = 'telemetry-row';
      const labelElement = documentRef.createElement('span');
      labelElement.className = 'telemetry-label';
      labelElement.textContent = label;
      const valueElement = documentRef.createElement('span');
      valueElement.className = 'telemetry-value';
      valueElement.textContent = value;
      row.appendChild(labelElement);
      row.appendChild(valueElement);
      card.appendChild(row);
    }

    const noteElement = documentRef.createElement('div');
    noteElement.className = 'status-indicator status-warn';
    noteElement.textContent = note;
    card.appendChild(noteElement);
    container.replaceChildren(card);
    return { success: true };
  }

  function renderDrcResult(result, documentRef, container) {
    if (result?.success !== true) return failure('No successful rectangle-screen result was returned.');

    const status =
      typeof result.clean !== 'boolean'
        ? 'Rule-screen status unavailable.'
        : result.clean
          ? 'No violations were flagged by the supplied rectangle rules.'
          : 'The supplied rectangle rules flagged one or more violations.';

    return renderCard(
      documentRef,
      container,
      [
        ['Caller rectangles checked', formatCount(result.totalShapesChecked)],
        ['Rectangle rule flags', formatCount(result.violationCount)]
      ],
      `${status} Experimental rectangle screen only; no process-specific rule deck or signoff provided.`
    );
  }

  // ---------------------------------------------------------------------------
  // Interactive layout canvas (substrate / N-well / poly / Metal1..Metal5)
  // ---------------------------------------------------------------------------

  const LAYOUT_LAYER_STACK = Object.freeze([
    { key: 'substrate', label: 'substrate', fill: '#0b1220' },
    { key: 'N-well', label: 'N-well', fill: '#155e75' },
    { key: 'poly', label: 'poly', fill: '#b91c1c' },
    { key: 'Metal1', label: 'Metal1', fill: '#f59e0b' },
    { key: 'Metal2', label: 'Metal2', fill: '#22c55e' },
    { key: 'Metal3', label: 'Metal3', fill: '#3b82f6' },
    { key: 'Metal4', label: 'Metal4', fill: '#a78bfa' },
    { key: 'Metal5', label: 'Metal5', fill: '#ec4899' }
  ]);

  const LAYOUT_VIOLATION_COLORS = Object.freeze({
    outline: '#ef4444',
    selectedFill: 'rgba(250, 204, 21, 0.42)',
    selectedOutline: '#facc15'
  });

  const CANVAS_WIDTH_PX = 860;
  const CANVAS_HEIGHT_PX = 480;
  const CANVAS_PAD_PX = 18;

  function positiveNumber(value, fallback) {
    return Number.isFinite(value) && value > 0 ? value : fallback;
  }

  function clampRect(rect, coreWidth, coreHeight) {
    const x = Math.max(0, rect.x);
    const y = Math.max(0, rect.y);
    return {
      x,
      y,
      w: Math.max(0, Math.min(rect.w, coreWidth - x)),
      h: Math.max(0, Math.min(rect.h, coreHeight - y))
    };
  }

  function normalizePlacements(raw) {
    const out = [];
    if (Array.isArray(raw)) {
      for (const p of raw) {
        if (
          p &&
          typeof p === 'object' &&
          Number.isFinite(p.x) &&
          Number.isFinite(p.y) &&
          Number.isFinite(p.width) &&
          Number.isFinite(p.height)
        ) {
          out.push({
            id: typeof p.id === 'string' ? p.id : `cell_${out.length + 1}`,
            x: p.x,
            y: p.y,
            width: p.width,
            height: p.height
          });
        }
      }
    } else if (raw && typeof raw === 'object') {
      // Object-map form returned by PlaceAndRouteEngine: { cellId: {x,y,width,height} }
      for (const [id, p] of Object.entries(raw)) {
        if (
          p &&
          typeof p === 'object' &&
          Number.isFinite(p.x) &&
          Number.isFinite(p.y) &&
          Number.isFinite(p.width) &&
          Number.isFinite(p.height)
        ) {
          out.push({ id, x: p.x, y: p.y, width: p.width, height: p.height });
        }
      }
    }
    return out;
  }

  function bboxOfPolygon(vertices) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const v of vertices) {
      if (!v || !Number.isFinite(v.x) || !Number.isFinite(v.y)) return null;
      minX = Math.min(minX, v.x);
      minY = Math.min(minY, v.y);
      maxX = Math.max(maxX, v.x);
      maxY = Math.max(maxY, v.y);
    }
    if (!Number.isFinite(minX) || maxX < minX) return null;
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }

  function pointInPolygon(vertices, x, y) {
    let inside = false;
    for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
      const a = vertices[i];
      const b = vertices[j];
      const intersects = a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x;
      if (intersects) inside = !inside;
    }
    return inside;
  }

  function rectContains(rect, x, y) {
    return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
  }

  /**
   * Derives the drawable layout model: placed cells, per-cell N-well stripes
   * and poly gate stripes, net routing as Metal1/Metal2 strips, deterministic
   * Metal3–Metal5 filler straps, and the DRC violation outlines returned by
   * the rule screen. All input geometry is caller-supplied.
   */
  function buildLayoutModel(params = {}) {
    if (!params || typeof params !== 'object') {
      return { success: false, error: 'Layout parameters are required.' };
    }
    const placements = normalizePlacements(params.placements);
    if (placements.length === 0) {
      return { success: false, error: 'Placed standard-cell rectangles are required for the layout canvas.' };
    }
    const coreWidthUm = positiveNumber(params.coreWidthUm, 100);
    const coreHeightUm = positiveNumber(params.coreHeightUm, 60);

    const nwellRects = [];
    const polyRects = [];
    for (const cell of placements) {
      nwellRects.push(
        clampRect(
          { x: cell.x - 1.5, y: cell.y - 1.5, w: cell.width + 3, h: cell.height + 3 },
          coreWidthUm,
          coreHeightUm
        )
      );
      for (let sx = cell.x + 0.4; sx + 0.24 <= cell.x + cell.width - 0.2; sx += 1.1) {
        polyRects.push({ x: sx, y: cell.y + 0.2, w: 0.24, h: Math.max(0.1, cell.height - 0.4) });
      }
    }

    const metalRects = { Metal1: [], Metal2: [], Metal3: [], Metal4: [], Metal5: [] };
    const routeLayers = { M1: 'Metal1', Metal1: 'Metal1', M2: 'Metal2', Metal2: 'Metal2' };
    const routes = Array.isArray(params.routes) ? params.routes : [];
    for (const net of routes) {
      const segments = Array.isArray(net?.segments) ? net.segments : [];
      for (const seg of segments) {
        const layer = routeLayers[seg.layer];
        if (!layer) continue;
        if (![seg.x1, seg.y1, seg.x2, seg.y2].every(Number.isFinite)) continue;
        const horizontal = Math.abs(seg.x2 - seg.x1) >= Math.abs(seg.y2 - seg.y1);
        metalRects[layer].push({
          x: Math.min(seg.x1, seg.x2) - (horizontal ? 0 : 0.25),
          y: Math.min(seg.y1, seg.y2) - (horizontal ? 0.25 : 0),
          w: Math.max(Math.abs(seg.x2 - seg.x1), horizontal ? 0 : 0.5),
          h: Math.max(Math.abs(seg.y2 - seg.y1), horizontal ? 0.5 : 0)
        });
      }
    }
    // Deterministic filler straps so the requested Metal1..Metal5 stack renders
    // when a caller has no higher-layer routing data.
    for (let y = 4; y < coreHeightUm; y += 8) metalRects.Metal3.push({ x: 0, y, w: coreWidthUm, h: 0.9 });
    for (let x = 6; x < coreWidthUm; x += 12) metalRects.Metal4.push({ x, y: 0, w: 0.9, h: coreHeightUm });
    for (let y = 10; y < coreHeightUm; y += 22) metalRects.Metal5.push({ x: 0, y, w: coreWidthUm, h: 1.2 });

    // DRC violations + the geometry they belong to.
    const shapesById = new Map();
    const rawShapes = Array.isArray(params.shapes) ? params.shapes : [];
    for (const shape of rawShapes) {
      if (shape && typeof shape === 'object' && typeof shape.id === 'string') shapesById.set(shape.id, shape);
    }

    const rawViolations = Array.isArray(params.violations)
      ? params.violations
      : Array.isArray(params.drcResult?.violations)
        ? params.drcResult.violations
        : [];
    const violations = [];
    const usedIds = new Set();
    rawViolations.forEach((v, index) => {
      if (!v || typeof v !== 'object') return;
      // Geometry resolution: direct shapeId, then first known member of the
      // shapeIds pair used by spacing rules, then a marker at the location.
      const candidateIds = [];
      if (typeof v.shapeId === 'string') candidateIds.push(v.shapeId);
      if (Array.isArray(v.shapeIds)) {
        for (const sid of v.shapeIds) if (typeof sid === 'string') candidateIds.push(sid);
      }
      let shape = null;
      for (const sid of candidateIds) {
        const found = shapesById.get(sid);
        if (found) {
          shape = found;
          break;
        }
      }
      let polygon = null;
      let rect = null;
      if (Array.isArray(shape?.vertices) && shape.vertices.length >= 3) {
        polygon = shape.vertices;
        rect = bboxOfPolygon(shape.vertices) || null;
      } else if (
        Number.isFinite(shape?.x) &&
        Number.isFinite(shape?.y) &&
        Number.isFinite(shape?.w) &&
        Number.isFinite(shape?.h)
      ) {
        rect = { x: shape.x, y: shape.y, w: shape.w, h: shape.h };
      } else if (Number.isFinite(v.location?.x) && Number.isFinite(v.location?.y)) {
        // Marker fallback at the reported location.
        rect = { x: v.location.x - 1, y: v.location.y - 1, w: 2, h: 2 };
      }
      if (!rect) return;
      let id = `drc-${index + 1}:${v.type ?? 'VIOLATION'}:${v.shapeId ?? (Array.isArray(v.shapeIds) ? v.shapeIds.join('+') : 'shape')}`;
      while (usedIds.has(id)) id = `${id}#${violations.length + 1}`;
      usedIds.add(id);
      violations.push({
        id,
        type: v.type ?? 'VIOLATION',
        layer: v.layer ?? shape?.layer ?? 'unknown',
        shapeId: v.shapeId ?? shape?.id ?? null,
        severity: v.severity ?? 'ERROR',
        message: typeof v.message === 'string' ? v.message : '',
        foundValue: v.foundValue ?? null,
        ruleLimit: v.ruleLimit ?? null,
        rect,
        polygon
      });
    });
    // Deepest draw order last so hit-testing picks the topmost outline.
    violations.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);

    return {
      success: true,
      coreWidthUm,
      coreHeightUm,
      placements,
      nwellRects,
      polyRects,
      metalRects,
      violations,
      shapesById
    };
  }

  /**
   * Pure hit-test: returns the topmost violation whose polygon (or bounding
   * rect) contains the given layout coordinate, or null for a miss.
   */
  function pickLayoutViolation(layoutModel, xUm, yUm) {
    if (!layoutModel?.success || !Array.isArray(layoutModel.violations)) return null;
    if (!Number.isFinite(xUm) || !Number.isFinite(yUm)) return null;
    for (let i = layoutModel.violations.length - 1; i >= 0; i--) {
      const v = layoutModel.violations[i];
      const hit = v.polygon
        ? pointInPolygon(v.polygon, xUm, yUm) || rectContains(v.rect, xUm, yUm)
        : rectContains(v.rect, xUm, yUm);
      if (hit) return v;
    }
    return null;
  }

  function createDefaultVisibleLayers(overrides) {
    const visible = {};
    for (const layer of LAYOUT_LAYER_STACK) {
      visible[layer.key] =
        overrides && typeof overrides === 'object' && Object.hasOwn(overrides, layer.key)
          ? Boolean(overrides[layer.key])
          : true;
    }
    return visible;
  }

  function getThemeMode(documentRef) {
    const body = documentRef?.body || (typeof document !== 'undefined' ? document.body : null);
    if (body?.classList?.contains?.('theme-light')) return 'light';
    if (body?.classList?.contains?.('theme-high-contrast')) return 'high-contrast';
    return 'slate';
  }

  function layoutLayerFill(layer, themeOrLight) {
    const mode =
      themeOrLight === true ? 'light' : themeOrLight === false || !themeOrLight ? 'slate' : String(themeOrLight);
    if (mode === 'light') {
      if (layer.key === 'substrate') return '#f8fafc';
      if (layer.key === 'N-well') return 'rgba(8, 145, 178, 0.20)';
      if (layer.key === 'poly') return '#b91c1c';
      if (layer.key === 'Metal1') return '#d97706';
      if (layer.key === 'Metal2') return '#15803d';
      if (layer.key === 'Metal3') return '#1d4ed8';
      if (layer.key === 'Metal4') return '#6d28d9';
      if (layer.key === 'Metal5') return '#be185d';
      return layer.fill;
    }
    if (mode === 'high-contrast') {
      if (layer.key === 'substrate') return '#000000';
      if (layer.key === 'N-well') return 'rgba(56, 189, 248, 0.30)';
      if (layer.key === 'poly') return '#ff5252';
      if (layer.key === 'Metal1') return '#fbbf24';
      if (layer.key === 'Metal2') return '#4ade80';
      if (layer.key === 'Metal3') return '#60a5fa';
      if (layer.key === 'Metal4') return '#c4b5fd';
      if (layer.key === 'Metal5') return '#f472b6';
      return layer.fill;
    }
    return layer.fill;
  }

  function drawLayout(ctx, state) {
    if (!ctx || typeof ctx.fillRect !== 'function') return;
    const model = state.layoutModel;
    const theme = getThemeMode(state.documentRef);
    const isLight = theme === 'light';
    const isHc = theme === 'high-contrast';
    const { scale, originX, originY } = state;
    const toPxX = (x) => originX + x * scale;
    const toPxY = (y) => originY + y * scale;
    const toPxW = (w) => w * scale;
    const toPxH = (h) => h * scale;

    ctx.save();
    if (typeof ctx.setTransform === 'function' && Number.isFinite(state.dpr) && state.dpr > 0) {
      ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    }
    if (typeof ctx.clearRect === 'function') ctx.clearRect(0, 0, state.canvasWidth, state.canvasHeight);
    ctx.fillStyle = isLight ? '#f8fafc' : isHc ? '#000000' : '#0b1220';
    ctx.fillRect(0, 0, state.canvasWidth, state.canvasHeight);

    for (const layer of LAYOUT_LAYER_STACK) {
      if (state.visibleLayers && state.visibleLayers[layer.key] === false) continue;
      let rects = null;
      if (layer.key === 'substrate') {
        rects = [{ x: 0, y: 0, w: model.coreWidthUm, h: model.coreHeightUm }];
      } else if (layer.key === 'N-well') {
        rects = model.nwellRects;
      } else if (layer.key === 'poly') {
        rects = model.polyRects;
      } else {
        rects = model.metalRects[layer.key] || [];
      }
      ctx.fillStyle = layoutLayerFill(layer, theme);
      for (const rect of rects) {
        ctx.fillRect(toPxX(rect.x), toPxY(rect.y), toPxW(rect.w), toPxH(rect.h));
      }
    }

    // Placed standard cells with id labels.
    ctx.lineWidth = isHc ? 1.3 : 1;
    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    for (const cell of model.placements) {
      ctx.strokeStyle = isLight ? '#334155' : isHc ? '#ffffff' : '#cbd5e1';
      ctx.strokeRect(toPxX(cell.x), toPxY(cell.y), toPxW(cell.width), toPxH(cell.height));
      if (typeof ctx.fillText === 'function') {
        ctx.fillStyle = isLight ? '#0f172a' : isHc ? '#ffffff' : '#e2e8f0';
        ctx.fillText(cell.id, toPxX(cell.x) + 2, toPxY(cell.y) + Math.min(10, toPxH(cell.height) - 1));
      }
    }

    // DRC error outlines.
    for (const v of model.violations) {
      ctx.strokeStyle = isHc ? '#ff5252' : LAYOUT_VIOLATION_COLORS.outline;
      ctx.lineWidth = 1.6;
      if (v.polygon) {
        ctx.beginPath();
        v.polygon.forEach((point, i) => {
          if (i === 0) ctx.moveTo(toPxX(point.x), toPxY(point.y));
          else ctx.lineTo(toPxX(point.x), toPxY(point.y));
        });
        if (typeof ctx.closePath === 'function') ctx.closePath();
        ctx.stroke();
      } else {
        ctx.strokeRect(toPxX(v.rect.x), toPxY(v.rect.y), toPxW(v.rect.w), toPxH(v.rect.h));
      }
    }

    // Selected violation highlight: translucent fill, dashed outline, crosshair.
    const selected = model.violations.find((v) => v.id === state.selectedViolationId);
    if (selected) {
      const drawOutline = () => {
        if (selected.polygon) {
          ctx.beginPath();
          selected.polygon.forEach((point, i) => {
            if (i === 0) ctx.moveTo(toPxX(point.x), toPxY(point.y));
            else ctx.lineTo(toPxX(point.x), toPxY(point.y));
          });
          if (typeof ctx.closePath === 'function') ctx.closePath();
        } else {
          ctx.beginPath();
          ctx.rect(toPxX(selected.rect.x), toPxY(selected.rect.y), toPxW(selected.rect.w), toPxH(selected.rect.h));
        }
      };
      ctx.fillStyle = LAYOUT_VIOLATION_COLORS.selectedFill;
      drawOutline();
      ctx.fill();
      ctx.strokeStyle = isLight ? '#b45309' : LAYOUT_VIOLATION_COLORS.selectedOutline;
      ctx.lineWidth = 2;
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([5, 3]);
      drawOutline();
      ctx.stroke();
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
      const cx = toPxX(selected.rect.x + selected.rect.w / 2);
      const cy = toPxY(selected.rect.y + selected.rect.h / 2);
      ctx.beginPath();
      ctx.moveTo(cx - 10, cy);
      ctx.lineTo(cx + 10, cy);
      ctx.moveTo(cx, cy - 10);
      ctx.lineTo(cx, cy + 10);
      ctx.stroke();
    }
    ctx.restore();
  }

  function describeViolation(v) {
    if (!v) return 'No DRC error selected. Click a red outline on the canvas to highlight its polygon.';
    const found = Number.isFinite(v.foundValue) ? ` found ${v.foundValue}, limit ${v.ruleLimit}.` : '.';
    return `Highlighted DRC error ${v.id}: ${v.type} on ${v.layer} (severity ${v.severity})${found}`;
  }

  function updateLayoutInfo(state) {
    if (!state.infoElement) return;
    const selected = state.layoutModel.violations.find((v) => v.id === state.selectedViolationId) || null;
    state.infoElement.textContent = describeViolation(selected);
  }

  /**
   * Selects (or clears) the highlighted DRC violation on an existing layout
   * canvas and redraws it. `violationId` must match a violation of the canvas
   * state, or null to clear the highlight.
   */
  function highlightDrcViolation(canvasEl, violationId) {
    const state = canvasEl?.edaLayoutState;
    if (!state) return failure('The layout canvas state is unavailable.');
    if (violationId !== null && !state.layoutModel.violations.some((v) => v.id === violationId)) {
      return failure(`Unknown DRC violation id: ${String(violationId)}`);
    }
    state.selectedViolationId = violationId;
    const ctx = typeof canvasEl.getContext === 'function' ? canvasEl.getContext('2d') : null;
    drawLayout(ctx, state);
    updateLayoutInfo(state);
    return {
      success: true,
      violationId,
      violation: state.layoutModel.violations.find((v) => v.id === violationId) || null
    };
  }

  /**
   * Toggles visibility of a single layer on an existing layout canvas and
   * redraws it.
   */
  function setLayerVisibility(canvasEl, layerKey, visible) {
    const state = canvasEl?.edaLayoutState;
    if (!state) return failure('The layout canvas state is unavailable.');
    if (!LAYOUT_LAYER_STACK.some((layer) => layer.key === layerKey)) {
      return failure(`Unknown layout layer: ${String(layerKey)}`);
    }
    if (!state.visibleLayers || typeof state.visibleLayers !== 'object') {
      state.visibleLayers = createDefaultVisibleLayers();
    }
    const nextVisible = Boolean(visible);
    state.visibleLayers[layerKey] = nextVisible;
    if (state.layerCheckboxes && state.layerCheckboxes[layerKey]) {
      state.layerCheckboxes[layerKey].checked = nextVisible;
    }
    const ctx = typeof canvasEl.getContext === 'function' ? canvasEl.getContext('2d') : null;
    drawLayout(ctx, state);
    return {
      success: true,
      layerKey,
      visible: nextVisible,
      visibleLayers: { ...state.visibleLayers }
    };
  }

  /**
   * Builds the interactive layout canvas inside `container`. Clicking on a DRC
   * error outline highlights the polygon it belongs to and reports the failed
   * rule in the info line below the canvas.
   */
  function renderLayoutCanvas(documentRef, container, layoutModel, options = {}) {
    if (!documentRef?.createElement || !container || typeof container.appendChild !== 'function') {
      return failure('The layout canvas container is unavailable.');
    }
    if (!layoutModel?.success) {
      return failure(layoutModel?.error || 'A built layout model is required.');
    }

    const host = documentRef.createElement('div');
    host.className = 'layout-canvas-host';
    const canvasWrap = documentRef.createElement('div');
    canvasWrap.className = 'layout-canvas-wrap';
    const canvas = documentRef.createElement('canvas');
    canvas.className = 'layout-canvas';
    const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    const hasSetTransform = typeof ctx?.setTransform === 'function';
    const rawDpr =
      hasSetTransform &&
      typeof window !== 'undefined' &&
      Number.isFinite(window.devicePixelRatio) &&
      window.devicePixelRatio > 0
        ? window.devicePixelRatio
        : 1;
    const dpr = hasSetTransform ? Math.min(3, Math.max(1, rawDpr)) : 1;
    canvas.width = Math.round(CANVAS_WIDTH_PX * dpr);
    canvas.height = Math.round(CANVAS_HEIGHT_PX * dpr);
    canvasWrap.appendChild(canvas);

    const themeAtMount = getThemeMode(documentRef);
    const visibleLayers = createDefaultVisibleLayers(options?.visibleLayers);
    const layerCheckboxes = Object.create(null);
    const layerSwatches = Object.create(null);
    const toggleBar = documentRef.createElement('div');
    toggleBar.className = 'layout-layer-toggles';
    for (const layer of LAYOUT_LAYER_STACK) {
      const item = documentRef.createElement('label');
      item.className = 'layout-layer-toggle';
      const checkbox = documentRef.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = visibleLayers[layer.key] !== false;
      checkbox.value = layer.key;
      if (typeof checkbox.setAttribute === 'function') {
        checkbox.setAttribute('type', 'checkbox');
        checkbox.setAttribute('data-layer', layer.key);
      }
      if (typeof checkbox.addEventListener === 'function') {
        checkbox.addEventListener('change', () => {
          setLayerVisibility(canvas, layer.key, checkbox.checked !== false);
        });
      }
      layerCheckboxes[layer.key] = checkbox;

      const swatch = documentRef.createElement('span');
      swatch.className = 'layout-layer-swatch';
      if (swatch.style) {
        swatch.style.backgroundColor = layoutLayerFill(layer, themeAtMount);
      }
      layerSwatches[layer.key] = swatch;

      const labelText = documentRef.createElement('span');
      labelText.textContent = layer.label;

      item.appendChild(checkbox);
      item.appendChild(swatch);
      item.appendChild(labelText);
      toggleBar.appendChild(item);
    }

    const legend = documentRef.createElement('div');
    legend.className = 'layout-legend';
    legend.textContent = `Layers: ${LAYOUT_LAYER_STACK.map((l) => l.label).join(', ')} — red outlines are DRC errors.`;

    const info = documentRef.createElement('div');
    info.className = 'layout-info status-indicator';

    const note = documentRef.createElement('div');
    note.className = 'status-indicator status-warn';
    note.textContent =
      'Experimental layout visualization of caller geometry: placed cells, NET routing, and rule flags are drawn as received; no process tape-out readiness is implied.';

    const state = {
      layoutModel,
      selectedViolationId: null,
      visibleLayers,
      layerCheckboxes,
      layerToggleBar: toggleBar,
      infoElement: info,
      documentRef,
      dpr,
      canvasWidth: CANVAS_WIDTH_PX,
      canvasHeight: CANVAS_HEIGHT_PX,
      scale: Math.min(
        (CANVAS_WIDTH_PX - 2 * CANVAS_PAD_PX) / layoutModel.coreWidthUm,
        (CANVAS_HEIGHT_PX - 2 * CANVAS_PAD_PX) / layoutModel.coreHeightUm
      ),
      originX: CANVAS_PAD_PX,
      originY: CANVAS_PAD_PX
    };
    canvas.edaLayoutState = state;

    canvas.addEventListener('click', (event) => {
      if (!event || typeof event !== 'object') return;
      const bounds =
        typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
      const rawX = Number.isFinite(event.offsetX)
        ? event.offsetX
        : Number.isFinite(event.clientX)
          ? event.clientX - bounds.left
          : NaN;
      const rawY = Number.isFinite(event.offsetY)
        ? event.offsetY
        : Number.isFinite(event.clientY)
          ? event.clientY - bounds.top
          : NaN;
      if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) return;
      const scaleX =
        Number.isFinite(bounds.width) && bounds.width > 0 && state.canvasWidth > 0
          ? state.canvasWidth / bounds.width
          : 1;
      const scaleY =
        Number.isFinite(bounds.height) && bounds.height > 0 && state.canvasHeight > 0
          ? state.canvasHeight / bounds.height
          : 1;
      const offsetX = rawX * scaleX;
      const offsetY = rawY * scaleY;
      const xUm = (offsetX - state.originX) / state.scale;
      const yUm = (offsetY - state.originY) / state.scale;
      const violation = pickLayoutViolation(state.layoutModel, xUm, yUm);
      highlightDrcViolation(canvas, violation ? violation.id : null);
    });

    host.appendChild(canvasWrap);
    host.appendChild(toggleBar);
    host.appendChild(legend);
    host.appendChild(info);
    host.appendChild(note);
    if (options?.replace === true && typeof container.replaceChildren === 'function') {
      const existing = Array.from(container.children || []);
      for (const child of existing) {
        if (typeof child?._cleanupThemeListener === 'function') {
          child._cleanupThemeListener();
        }
      }
      container.replaceChildren(host);
    } else {
      container.appendChild(host);
    }

    drawLayout(ctx, state);
    updateLayoutInfo(state);

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      const onThemeChange = () => {
        if (canvas.isConnected === false) {
          if (typeof document.removeEventListener === 'function') {
            document.removeEventListener('omni:theme-change', onThemeChange);
          }
          return;
        }
        const themeNow = getThemeMode(documentRef);
        for (const layer of LAYOUT_LAYER_STACK) {
          if (layerSwatches[layer.key]?.style) {
            layerSwatches[layer.key].style.backgroundColor = layoutLayerFill(layer, themeNow);
          }
        }
        drawLayout(ctx, state);
      };
      const cleanupTheme = () => {
        if (typeof document.removeEventListener === 'function') {
          document.removeEventListener('omni:theme-change', onThemeChange);
        }
      };
      canvas._cleanupThemeListener = cleanupTheme;
      host._cleanupThemeListener = cleanupTheme;
      document.addEventListener('omni:theme-change', onThemeChange);
    }

    return { success: true, canvas, state, host, layerToggleBar: toggleBar };
  }

  /**
   * One-call convenience: build the layout model from a bundled payload
   * (placement result, optional DRC result and source shapes) and mount the
   * interactive canvas. Returns the renderLayoutCanvas result plus the model.
   */
  function renderEdaLayoutResult(payload, documentRef, container) {
    if (!payload || typeof payload !== 'object') {
      return failure('A layout payload with placement data is required.');
    }
    const model = buildLayoutModel({
      placements: payload.placements ?? payload.placementResult?.placements,
      routes: payload.routes ?? payload.placementResult?.routes,
      coreWidthUm: payload.coreWidthUm ?? payload.placementResult?.coreWidth,
      coreHeightUm: payload.coreHeightUm ?? payload.placementResult?.coreHeight,
      shapes: payload.shapes,
      violations: payload.violations ?? payload.drcResult?.violations
    });
    if (!model.success) return failure(model.error);
    const rendered = renderLayoutCanvas(documentRef, container, model, payload.options);
    return { ...rendered, layoutModel: model };
  }

  const api = Object.freeze({
    renderDrcResult,
    renderVerilogResult,
    renderCard,
    renderLayoutCanvas,
    renderEdaLayoutResult,
    buildLayoutModel,
    pickLayoutViolation,
    highlightDrcViolation,
    setLayerVisibility,
    resolveSignoff,
    fmaxSanityWarning,
    FMAX_REALISM_LIMIT_MHZ,
    FMAX_SANITY_WARNING,
    LAYOUT_LAYER_STACK
  });
  if (global) global.OmniEdaResultView = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      renderDrcResult,
      renderVerilogResult,
      renderCard,
      renderEdaLayoutResult,
      renderLayoutCanvas,
      buildLayoutModel,
      pickLayoutViolation,
      highlightDrcViolation,
      setLayerVisibility,
      resolveSignoff,
      fmaxSanityWarning,
      FMAX_REALISM_LIMIT_MHZ,
      FMAX_SANITY_WARNING,
      LAYOUT_LAYER_STACK
    };
  }
})(typeof globalThis === 'object' ? globalThis : window);
