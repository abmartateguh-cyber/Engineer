/**
 * OmniEng Application Controller & Orchestration Logic
 * Coordinates Studio Switching, 3D/2D viewports, manual parameter sliders, and OmniAI Co-Pilot.
 */

function getExplicitCamRequest() {
  const number = (id) => {
    const input = document.getElementById(id);
    const value = input?.value?.trim();
    if (!value) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  };
  const toolSelection = document.getElementById('select-cam-tool')?.value || '';
  const [toolType, rawToolDiameter] = toolSelection.split(':');
  const toolDiameter = rawToolDiameter ? Number(rawToolDiameter) : null;
  const bounds = {
    minX: number('cam-bound-min-x'),
    maxX: number('cam-bound-max-x'),
    minY: number('cam-bound-min-y'),
    maxY: number('cam-bound-max-y'),
    minZ: number('cam-bound-min-z'),
    maxZ: number('cam-bound-max-z')
  };
  const options = {
    toolDiameter,
    toolType,
    spindleRpm: number('input-cam-spindle'),
    feedRateMmMin: number('input-cam-feed'),
    plungeRateMmMin: number('input-cam-plunge'),
    stepoverMm: number('input-cam-stepover'),
    stepdownMm: number('input-cam-stepdown'),
    safeZ: number('input-cam-safe-z')
  };
  const programNumber = document.getElementById('input-cam-program-number')?.value?.trim() || '';
  const missing = [...Object.entries(bounds), ...Object.entries(options)]
    .filter(
      ([, value]) => value === null || value === undefined || (typeof value === 'number' && !Number.isFinite(value))
    )
    .map(([key]) => key);
  if (missing.length > 0 || !/^O\d{1,8}$/.test(programNumber)) {
    return {
      request: null,
      reason: `Enter finite bounds/tool inputs${missing.length ? ` (missing: ${missing.join(', ')})` : ''} and a valid O-number program ID.`
    };
  }
  return { request: { bounds, options, programNumber }, reason: null };
}

document.addEventListener('DOMContentLoaded', async () => {
  if (
    typeof navigator !== 'undefined' &&
    /Macintosh/.test(navigator.userAgent || '') &&
    /Electron/.test(navigator.userAgent || '')
  ) {
    document.body.classList.add('has-mac-traffic-lights');
  }

  const maturityLabel = document.getElementById('status-maturity-label');
  if (maturityLabel && window.omniEngAPI?.getFeatureMaturity) {
    window.omniEngAPI
      .getFeatureMaturity()
      .then((response) => {
        window.omniMaturityReport = response;
        const domains = response?.domains;
        if (!response?.success || !domains || typeof domains !== 'object') {
          maturityLabel.textContent = 'Maturity unknown · assume experimental';
          return;
        }
        const counts = Object.values(domains).reduce((result, entry) => {
          const state = typeof entry?.state === 'string' ? entry.state : 'experimental';
          result[state] = (result[state] || 0) + 1;
          return result;
        }, {});
        const summary = Object.entries(counts)
          .map(([state, count]) => `${count} ${state}`)
          .join(' · ');
        maturityLabel.textContent = `Domain maturity: ${summary || 'experimental'}`;
      })
      .catch(() => {
        maturityLabel.textContent = 'Maturity unavailable · assume experimental';
      });
  }

  // Renderer Error Listener and Audit Event Sender
  window.addEventListener('error', (event) => {
    console.error('[OmniEng Workstation Error Boundary]', event.error || event.message);
    if (window.omniEngAPI?.auditRecordAction) {
      window.omniEngAPI
        .auditRecordAction({
          eventType: 'RENDERER_RUNTIME_ERROR',
          details: { message: event.message, filename: event.filename, lineno: event.lineno }
        })
        .catch(() => {});
    }
  });

  window.addEventListener('unhandledrejection', (event) => {
    console.warn('[OmniEng Workstation Unhandled Rejection]', event.reason);
    if (window.omniEngAPI?.auditRecordAction) {
      window.omniEngAPI
        .auditRecordAction({
          eventType: 'RENDERER_UNHANDLED_PROMISE',
          details: { reason: String(event.reason) }
        })
        .catch(() => {});
    }
  });

  // Hydrate all static vector SVG icons across headers, ribbon, tabs, modals
  if (window.OmniIcons) {
    window.OmniIcons.hydrateAll(document);
  }

  // Experimental capability panels (read-only viewer patterns; DOM-only).
  const experimentalPanels = [
    ['panel-materials-catalog', 'OmniMaterialsCatalogView'],
    ['panel-optics-glass-lookup', 'OmniOpticsGlassLookupView'],
    ['panel-ai-surrogate-trainer', 'OmniAiSurrogateTrainerView'],
    ['panel-hpc-local-dispatch', 'OmniHpcLocalDispatchView']
  ];
  for (const [panelId, globalName] of experimentalPanels) {
    const panel = document.getElementById(panelId);
    const api = window[globalName];
    if (!panel || !api || typeof api.mount !== 'function') continue;
    try {
      api.mount(document, panel, window.omniEngAPI);
    } catch (panelErr) {
      console.warn(`[Experimental Panel] ${globalName} mount error:`, panelErr.message);
    }
  }

  // Diagnostics Console mount (Stage 2 item 2).
  let diagnosticsMounted = false;
  {
    const consoleHost =
      document.getElementById('diagnostics-console') ||
      document.getElementById('console-container') ||
      (() => {
        const host = document.createElement('div');
        host.id = 'console-host';
        document.body.appendChild(host);
        return host;
      })();
    if (window.OmniDiagnosticsConsoleView && typeof window.OmniDiagnosticsConsoleView.mount === 'function') {
      try {
        const res = window.OmniDiagnosticsConsoleView.mount(document, consoleHost, window.omniEngAPI, {
          collapsed: true
        });
        diagnosticsMounted = res?.success === true;
      } catch (consoleErr) {
        console.warn('[Diagnostics Console] mount skipped:', consoleErr.message);
      }
    }
  }

  if (!diagnosticsMounted) {
    const diagnosticsConsole = document.getElementById('diagnostics-console');
    const diagnosticsToggleBtn = document.querySelector('.diagnostics-toggle-btn');
    const diagnosticsStatusChip = document.getElementById('diagnostics-status-chip');
    const diagnosticsTabs = Array.from(document.querySelectorAll('.diagnostics-tab'));
    if (diagnosticsToggleBtn && diagnosticsConsole) {
      diagnosticsToggleBtn.addEventListener('click', () => {
        const collapsed = diagnosticsConsole.classList.toggle('is-static-collapsed');
        diagnosticsToggleBtn.setAttribute('aria-expanded', String(!collapsed));
        if (diagnosticsStatusChip) {
          diagnosticsStatusChip.textContent = collapsed ? 'collapsed' : 'idle';
        }
      });
    }
    for (const tab of diagnosticsTabs) {
      tab.addEventListener('click', () => {
        for (const other of diagnosticsTabs) {
          const isActive = other === tab;
          other.classList.toggle('active', isActive);
          other.setAttribute('aria-selected', String(isActive));
        }
        const key = tab.getAttribute('data-console-tab') || '';
        if (diagnosticsStatusChip && key) {
          diagnosticsStatusChip.textContent = `tab: ${key}`;
        }
        window.omniSetSolverProgress(`Diagnostics tab: ${key}`, window.omniSolverProgressState?.percent ?? 100, true);
      });
    }
  }

  // Initialize Viewports
  const viewport3D = new Viewport3D('three-canvas');
  const blockDiagramUI = new BlockDiagramUI('diagram-canvas');
  const schematicLayoutUI = new SchematicLayoutUI('eda-canvas');

  // Expose instances for automation and inspection
  window.viewport3D = viewport3D;
  window.omniAppState = null;

  // Storytelling Rails boot: expose the legacy lowercase alias used by existing
  // call sites and share a single controller instance with omniStorytelling.
  function _registerTourCaptions(controller) {
    try {
      if (!controller || controller.__omniTourCaptionRegistered) return;
      if (typeof controller.onStageChange !== 'function') return;
      controller.__omniTourCaptionRegistered = true;
      controller.onStageChange((stage, idx, total) => {
        try {
          const empty = !window.viewport3D?.currentMesh;
          window.viewport3D?.setViewportStats?.(
            empty
              ? 'Tour: load a rocket/aircraft template first (Aero tab)'
              : `Tour ${idx + 1}/${total}: ${stage?.title || ''}`
          );
        } catch (_) {}
      });
    } catch (_) {}
  }
  if (window.StorytellingRails) {
    try {
      window.storytellingRails = window.omniStorytelling = window.StorytellingRails.createController({
        viewport3d: window.viewport3D
      });
      if (window.omniStorytelling?.onStageChange) {
        _registerTourCaptions(window.omniStorytelling);
      }
    } catch (storyErr) {
      console.debug('[Storytelling] Controller boot skipped:', storyErr.message);
    }
  }

  // Session evidence ledger for the audit report (kept honest: only records
  // data that actually existed in this session).
  window.__omniSessionSolves = [];
  const OMNI_ENG_VERSION = window.__OMNI_APP_VERSION__ || '1.0.0';
  const OMNI_DEP_VERSIONS = { 'omnieng-core': OMNI_ENG_VERSION };
  function stableEvidenceHash(input) {
    const str = typeof input === 'string' ? input : JSON.stringify(input ?? {});
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return ('00000000' + h.toString(16)).slice(-8);
  }
  function recordSessionSolve(record) {
    if (!record || typeof record !== 'object') return;
    try {
      const hash = stableEvidenceHash(record.input);
      window.__omniSessionSolves.push({
        domain: record.domain || 'ui-session',
        name: record.name || 'interactive_solve',
        units: record.units || 'dimensionless',
        projectRevision: OMNI_ENG_VERSION,
        engineVersion: OMNI_ENG_VERSION,
        backendVersion: OMNI_ENG_VERSION,
        dependencyVersions: { ...OMNI_DEP_VERSIONS },
        convergenceDiagnostics: {
          status: 'unavailable',
          residuals: [],
          reason: 'UI session evidence; independent convergence verification is not configured in this build.'
        },
        warnings: ['Experimental workstation session result; no released validation review has been performed.'],
        inputHashes: [hash]
      });
      if (window.__omniSessionSolves.length > 24) window.__omniSessionSolves.shift();
    } catch (_) {}
  }
  function collectSessionEvidenceResults() {
    return [...(window.__omniSessionSolves || [])];
  }
  function assembleProjectEvidence() {
    const results = collectSessionEvidenceResults();
    if (results.length === 0) return null;
    const inputs = [];
    const seenHashes = new Set();
    for (const result of results) {
      for (const hash of result.inputHashes || []) {
        if (!seenHashes.has(hash)) {
          seenHashes.add(hash);
          inputs.push({ hash, units: result.units || 'dimensionless' });
        }
      }
    }
    if (inputs.length === 0) return null;
    return {
      projectId: stableEvidenceHash(window.location?.href || 'omnieng-workstation'),
      projectName: 'OmniEng Interactive Workstation Session',
      projectRevision: OMNI_ENG_VERSION,
      engineVersion: OMNI_ENG_VERSION,
      dependencyVersions: { ...OMNI_DEP_VERSIONS },
      inputs,
      assumptions: ['All results are illustrative in-session outputs from the local workstation.'],
      warnings: ['Entirely session-local evidence; no reviewed validation service was configured.'],
      results: results.map((result) => ({ ...result }))
    };
  }

  // OmniEng Active Job Monitor & Cancellation Controller
  window.OmniJobMonitor = {
    activeJobId: null,
    _jobCounters: { compute: 0, hpc: 0 },
    startJob(jobId, jobName) {
      this.activeJobId = jobId;
      const el = document.getElementById('job-monitor');
      const label = document.getElementById('job-name-label');
      const bar = document.getElementById('job-progress-bar-fill');
      const pct = document.getElementById('job-percent-label');
      if (el) el.style.display = 'inline-flex';
      if (label) label.textContent = jobName || 'Executing';
      if (bar) bar.style.width = '0%';
      if (pct) pct.textContent = '0%';
    },
    updateProgress(percent, message) {
      const bar = document.getElementById('job-progress-bar-fill');
      const pct = document.getElementById('job-percent-label');
      const label = document.getElementById('job-name-label');
      const clamped = Math.max(0, Math.min(100, Math.round(percent)));
      if (bar) bar.style.width = `${clamped}%`;
      if (pct) pct.textContent = `${clamped}%`;
      if (message && label) label.textContent = message;
    },
    endJob(jobId) {
      if (this.activeJobId === jobId || !jobId) {
        this.activeJobId = null;
        const el = document.getElementById('job-monitor');
        if (el) el.style.display = 'none';
      }
    },
    async cancelActiveJob() {
      if (!this.activeJobId) return;
      const id = this.activeJobId;
      try {
        if (window.omnieng?.jobs?.cancel) {
          await window.omnieng.jobs.cancel(id);
        } else if (window.omniEngAPI?.cancelComputeJob) {
          await window.omniEngAPI.cancelComputeJob(id);
        }
      } catch (err) {
        console.warn('[OmniEng Job Cancellation Error]', err);
      } finally {
        this.endJob(id);
      }
    },
    async submitComputeJob(taskType, payload, options = {}) {
      const seq = ++this._jobCounters.compute;
      const jobId = `compute-${Date.now()}-${String(seq).padStart(6, '0')}`;
      this.startJob(jobId, options.label || taskType);
      try {
        // FIP-32: surface a missing capability instead of silently treating an
        // absent bridge method as a completed job (the catch below ends the job).
        if (typeof window.omniEngAPI?.submitComputeJob !== 'function') {
          console.warn(
            '[OmniEng capability-unavailable] omniEngAPI.submitComputeJob is not exposed by the preload bridge; compute job was not submitted.'
          );
          throw new Error('Compute job submission capability is unavailable in this application build.');
        }
        const res = await window.omniEngAPI.submitComputeJob(taskType, payload, options);
        if (res && typeof res === 'object' && typeof res.percent === 'number') {
          this.updateProgress(res.percent, res.message || options.label || taskType);
        } else {
          this.updateProgress(100, options.label || taskType);
        }
        // Success must also release the monitor (FIP-32): a finished job always clears
        // activeJobId so #job-monitor does not stay visible / block the next submit.
        this.endJob(jobId);
        return res;
      } catch (err) {
        this.endJob(jobId);
        throw err;
      }
    },
    async submitHpcJob(jobType, params, ranks) {
      const seq = ++this._jobCounters.hpc;
      const jobId = `hpc-${Date.now()}-${String(seq).padStart(6, '0')}`;
      this.startJob(jobId, `HPC ${jobType}`);
      try {
        // FIP-32: surface a missing capability instead of silently treating an
        // absent bridge method as a completed HPC job (catch below ends it).
        if (typeof window.omniEngAPI?.submitHPCJob !== 'function') {
          console.warn(
            '[OmniEng capability-unavailable] omniEngAPI.submitHPCJob is not exposed by the preload bridge; HPC job was not submitted.'
          );
          throw new Error('HPC job submission capability is unavailable in this application build.');
        }
        const res = await window.omniEngAPI.submitHPCJob(jobType, params, ranks);
        if (res && typeof res === 'object' && typeof res.percent === 'number') {
          this.updateProgress(res.percent, res.message || `HPC ${jobType}`);
        } else {
          this.updateProgress(100, `HPC ${jobType}`);
        }
        // Success must also release the monitor (FIP-32): a finished job always clears
        // activeJobId so #job-monitor does not stay visible / block the next submit.
        this.endJob(jobId);
        return res;
      } catch (err) {
        this.endJob(jobId);
        throw err;
      }
    }
  };
  window.omniSubmitComputeJob = (taskType, payload, options) =>
    window.OmniJobMonitor.submitComputeJob(taskType, payload, options);
  window.omniSubmitHpcJob = (jobType, params, ranks) => window.OmniJobMonitor.submitHpcJob(jobType, params, ranks);

  const btnCancelActiveJob = document.getElementById('btn-cancel-active-job');
  if (btnCancelActiveJob) {
    btnCancelActiveJob.addEventListener('click', async () => {
      await window.OmniJobMonitor.cancelActiveJob();
    });
  }

  // Application State
  const state = {
    currentStudio: 'consumer', // 'consumer', 'eda', 'aerospace', 'oilgas', 'simulink', 'universal_cad'
    activeViewMode: '3d', // '3d', 'diagram', 'eda'
    samples: [],
    cadFeatureList: [],
    selectedCadFeatureId: null,
    selectedDiagramBlockId: null,
    activeSampleDrcRules: null,
    savedCadAuthoringSnapshot: null,
    controls: {
      blockGraphJson: '',
      blockGraphTEndSeconds: '',
      blockGraphDtSeconds: '',
      blockGraphResultSummary: ''
    },
    manualParams: {
      // Consumer Electronics (Phone CAD & Drop/Thermal)
      dropHeight: null,
      phoneMassKg: null,
      impactAngle: null,
      impactAnimationDurationMs: null,
      impactAnimationStepCount: null,

      // Consumer Electronics (Camera Lens Optomechanics & Ray Tracing)
      lensSubTab: 'phone', // 'phone' or 'lens'
      lensFStop: 1.4,
      lensCutawayDeg: 90,
      lensShowRays: true,
      lensSubjectDist: 2.0,
      lensExplodePercent: 0,

      // Semiconductor & EDA
      // Drone & Aerospace
      // Legacy aerospace example views
      nasaRocketArticle: 'full_stack',

      // Oil & Gas Process
      hasExpansionLoop: true,

      // CAD
      cadType: 'box',
      cadWidth: 75,
      cadHeight: 8.2,
      cadDepth: 160,
      massPropertiesDensityKgM3: null,
      massPropertiesDensitySource: ''
    }
  };

  const MANUAL_PARAMETER_EDIT_VALIDATORS = Object.freeze({
    lensFStop: (value) => [1.4, 2, 2.8, 4, 5.6, 8, 11, 16].includes(value),
    lensSubjectDist: (value) => Number.isFinite(value) && value >= 0.5 && value <= 15,
    lensCutawayDeg: (value) => Number.isInteger(value) && value >= 0 && value <= 180 && value % 5 === 0,
    lensShowRays: (value) => typeof value === 'boolean',
    dropHeight: (value) => Number.isFinite(value) && value >= 0.5 && value <= 2.5,
    phoneMassKg: (value) => Number.isFinite(value) && value >= 0.000001 && value <= 1000000,
    impactAngle: (value) => ['corner', 'edge', 'face'].includes(value),
    hasExpansionLoop: (value) => typeof value === 'boolean'
  });
  const STUDIO_IDS = Object.freeze(['consumer', 'eda', 'aerospace', 'oilgas', 'simulink', 'universal_cad']);

  function applySuggestedManualEdit(key, value) {
    if (typeof key !== 'string' || !Object.hasOwn(MANUAL_PARAMETER_EDIT_VALIDATORS, key)) return false;
    const validator = MANUAL_PARAMETER_EDIT_VALIDATORS[key];
    if (typeof validator !== 'function' || !validator(value)) return false;
    state.manualParams[key] = value;
    return true;
  }

  window.omniAppState = state;

  // DOM Elements
  const studioButtons = document.querySelectorAll('.studio-btn');
  const inspectorTitle = document.getElementById('inspector-studio-title');
  const inspectorContainer = document.getElementById('inspector-dynamic-controls');
  const sampleContainer = document.getElementById('sample-list-container');
  const aiChatHistory = document.getElementById('ai-chat-history');
  const aiInput = document.getElementById('ai-input');
  const aiSendBtn = document.getElementById('ai-send-btn');
  const aiChips = document.getElementById('ai-chips');

  // Viewport switch tabs (Universal 3D & 2D Engineering Viewports)
  const btnView3d = document.getElementById('btn-view-3d');
  const btnViewDiagram = document.getElementById('btn-view-diagram');
  const btnViewEda = document.getElementById('btn-view-eda');
  const btnViewPcb = document.getElementById('btn-view-pcb');
  const btnViewPid = document.getElementById('btn-view-pid');
  const btnViewVle = document.getElementById('btn-view-vle');
  const btnViewTray = document.getElementById('btn-view-tray');
  const canvas3D = document.getElementById('three-canvas');
  const canvasDiagram = document.getElementById('diagram-canvas');
  const canvasEda = document.getElementById('eda-canvas');
  const allModeBtns = [btnView3d, btnViewDiagram, btnViewEda, btnViewPcb, btnViewPid, btnViewVle, btnViewTray];

  // Workstream D: start overlay, inline PID stage, dirty title, .omni save/open.
  const _omniBaseTitle = document.title || 'OmniEng';
  let _lastSavedPidJson = null;
  let _lastPidSaveError = null;
  let _pidDirtyTimer = null;
  let _pidDirty = false;

  function _showStartOverlay() {
    const el = document.getElementById('start-workspace-overlay');
    if (el) el.hidden = false;
  }

  function _hideStartOverlay() {
    const el = document.getElementById('start-workspace-overlay');
    if (el) el.hidden = true;
  }

  function _getPidStudioSafe() {
    try {
      return pidStudioInstance || null;
    } catch (_) {
      return (typeof window !== 'undefined' && window.pidStudio) || null;
    }
  }

  function _getFlowsheetSafe() {
    try {
      return flowsheetPfdInstance || null;
    } catch (_) {
      return null;
    }
  }

  function _currentPidJson() {
    const inst = _getPidStudioSafe();
    if (!inst || typeof inst.exportDocumentJson !== 'function' || !inst.pidDocument) return null;
    try {
      const value = inst.exportDocumentJson();
      return typeof value === 'string' ? value : JSON.stringify(value);
    } catch (err) {
      return '__OMNI_PID_INVALID__:' + (err?.message || String(err));
    }
  }

  function _refreshDirtyTitle() {
    const cur = _currentPidJson();
    _pidDirty = cur !== null && cur !== _lastSavedPidJson;
    document.title = _omniBaseTitle + (_pidDirty ? ' \u2022' : '');
    if (typeof window !== 'undefined') window.__omniPidDirty = _pidDirty;
  }

  function _resetPidSavedSnapshot() {
    const cur = _currentPidJson();
    if (typeof cur === 'string' && cur.startsWith('__OMNI_PID_INVALID__:')) {
      _pidDirty = true;
      document.title = _omniBaseTitle + ' \u2022';
      if (typeof window !== 'undefined') window.__omniPidDirty = true;
      return;
    }
    _lastSavedPidJson = cur;
    _pidDirty = false;
    document.title = _omniBaseTitle;
    if (typeof window !== 'undefined') window.__omniPidDirty = false;
  }

  function _startPidDirtyPolling() {
    if (_pidDirtyTimer) return;
    try {
      _pidDirtyTimer = setInterval(() => {
        try {
          _refreshDirtyTitle();
        } catch (_) {}
      }, 2000);
    } catch (_) {
      return;
    }
    if (_pidDirtyTimer && typeof _pidDirtyTimer.unref === 'function') _pidDirtyTimer.unref();
  }

  function _ensurePidStudioInstance() {
    let inst = _getPidStudioSafe();
    if (inst) return inst;
    if (typeof window === 'undefined' || !window.PIDStudioUI) return null;
    const isLight = document.body?.classList?.contains('theme-light');
    try {
      const bodyEl = document.getElementById('pid-studio-body');
      pidStudioInstance = bodyEl ? new window.PIDStudioUI(bodyEl) : new window.PIDStudioUI('pid-studio-body');
    } catch (_) {
      try {
        pidStudioInstance = new window.PIDStudioUI('pid-studio-body');
      } catch (err) {
        console.warn('[PID Studio] Instance creation failed:', err?.message || err);
        return null;
      }
    }
    inst = pidStudioInstance;
    if (!inst) return null;
    inst._theme = isLight ? 'daylight' : 'slate';
    try {
      if (typeof inst.render === 'function') inst.render();
    } catch (err) {
      console.warn('[PID Studio] Render failed:', err?.message || err);
    }
    if (typeof window !== 'undefined') window.pidStudio = inst;
    if (_lastSavedPidJson === null && inst.pidDocument) _resetPidSavedSnapshot();
    _startPidDirtyPolling();
    return inst;
  }

  function _pidStudioRootElement(inst) {
    if (!inst) return null;
    const candidates = [inst.container, inst.root, inst.elements?.panel, inst.elements?.card];
    for (const cand of candidates) {
      if (cand && cand.nodeType === 1 && typeof cand.appendChild === 'function') return cand;
    }
    return null;
  }

  function _syncActiveWorkspaceTabForPid() {
    try {
      const tabsList = document.getElementById('workspace-tabs-list');
      const activeTab =
        tabsList?.querySelector?.('.workspace-tab.active') ||
        tabsList?.querySelector?.('.workspace-tab[data-doc-id="doc-main-cad"]');
      if (!activeTab) return;
      const titleEl = activeTab.querySelector?.('.doc-title');
      const badgeEl = activeTab.querySelector?.('.doc-badge');
      const currentTitle = titleEl?.textContent?.trim() || '';
      if (currentTitle === 'Untitled_Workspace.omni' || currentTitle === '') {
        if (titleEl) titleEl.textContent = 'Untitled_PID.pid';
        if (badgeEl) badgeEl.textContent = 'P&ID';
        const docId = activeTab.getAttribute?.('data-doc-id');
        try {
          if (docId && documentContextMap && documentContextMap[docId]) {
            documentContextMap[docId] = {
              ...documentContextMap[docId],
              studio: 'oilgas',
              viewMode: 'pid',
              name: 'Untitled_PID.pid',
              badge: 'P&ID'
            };
          }
        } catch (_) {}
      }
    } catch (_) {}
  }

  // P&ID fit scheduling: prefer the studio's own coalesced scheduler when
  // present; otherwise ONE rAF fit (stage/start-blank) or ONE delayed fit
  // (modal, fallbackDelayMs > 0) — never the old rAF + 80ms duplicate pair.
  function _schedulePidFitZoom(inst, fallbackDelayMs = 0) {
    if (!inst) return;
    try {
      if (typeof inst._scheduleFitZoom === 'function') {
        inst._scheduleFitZoom();
        return;
      }
      if (typeof inst._fitZoom !== 'function') return;
      if (fallbackDelayMs > 0) {
        setTimeout(() => {
          try {
            inst._fitZoom();
          } catch (_) {}
        }, fallbackDelayMs);
      } else if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          try {
            inst._fitZoom();
          } catch (_) {}
        });
      } else {
        try {
          inst._fitZoom();
        } catch (_) {}
      }
    } catch (_) {}
  }

  // True only while the P&ID studio occupies the inline stage (NOT the modal:
  // _isPidViewActive() below conflates stage+modal, and modal mode is already
  // guarded by the .modal-overlay.active check in the keymap handler). While
  // this holds, the PID studio's own keydown handler (registered lazily, after
  // the app KeymapManager listener, so app runs first) must own F/I/M/undo/
  // redo/digits — see _PID_STAGE_SUPPRESSED_KEYMAP_ACTIONS in the keymap
  // dispatch site. Mirrored as window.__omniPidStageActive for
  // keymap_manager.js's manager-level guard.
  function _pidStageOwnsKeys() {
    try {
      if (document.body?.classList?.contains('pid-workspace-active')) return true;
    } catch (_) {}
    try {
      const host = document.getElementById('pid-stage-host');
      if (host && !host.hidden && host.classList?.contains('active')) return true;
    } catch (_) {}
    try {
      if (state?.activeViewMode === 'pid') {
        const modal = document.getElementById('modal-pid-studio');
        if (!modal?.classList?.contains('active')) return true;
      }
    } catch (_) {}
    return false;
  }

  function _setPidStageKeysFlag(active) {
    try {
      if (typeof window !== 'undefined') window.__omniPidStageActive = Boolean(active);
    } catch (_) {}
  }

  // KeymapManager actions the PID handler owning F/I/M/Ctrl+Z/Ctrl+Y/digits/
  // camera presets must not double-fire in stage mode. NOT suppressed (still
  // dispatched by app): ACTION_OPEN_COMMAND_PALETTE (Ctrl+K, also owned by the
  // direct palette listener), ACTION_TOGGLE_AI_DOCK (Ctrl+J),
  // ACTION_SAVE_PROJECT (Ctrl+S). Shell Ctrl+B / Ctrl+I / Alt+1-2 / Escape are
  // handled by a separate app.js listener (~6257), not KeymapManager, and are
  // deliberately untouched. Keep in sync with keymap_manager.js.
  const _PID_STAGE_SUPPRESSED_KEYMAP_ACTIONS = new Set([
    'ACTION_FIT_VIEWPORT',
    'ACTION_FIT_ALL',
    'ACTION_VIEW_ISOMETRIC',
    'ACTION_VIEW_ISO',
    'ACTION_VIEW_SOLID',
    'ACTION_VIEW_WIREFRAME',
    'ACTION_VIEW_XRAY',
    'ACTION_VIEW_FEA_STRESS',
    'ACTION_VIEW_FRONT',
    'ACTION_VIEW_BACK',
    'ACTION_VIEW_TOP',
    'ACTION_VIEW_BOTTOM',
    'ACTION_VIEW_RIGHT',
    'ACTION_VIEW_LEFT',
    'ACTION_VIEW_CAMERA',
    'ACTION_ALIGN_ORTHOGONAL_VIEW',
    'ACTION_OPEN_ORIENTATION_DIALOG',
    'ACTION_ZOOM_IN',
    'ACTION_ZOOM_OUT',
    'ACTION_TOGGLE_PERSP_ORTHO',
    'ACTION_TOGGLE_QUAD_VIEW',
    'ACTION_TRANSLATE_SELECTION',
    'ACTION_ROTATE_SELECTION',
    'ACTION_SCALE_SELECTION',
    'ACTION_TOGGLE_SPEC_TREE',
    'ACTION_TOGGLE_SECTION_CLIP',
    'ACTION_TOGGLE_CALIPER_MEASURE',
    'ACTION_UNDO',
    'ACTION_REDO'
  ]);

  function _attachPidStudioToStage() {
    const host = document.getElementById('pid-stage-host');
    const inst = _ensurePidStudioInstance();
    if (!host || !inst) return false;
    const root = _pidStudioRootElement(inst);
    if (root && root !== host && !(typeof host.contains === 'function' && host.contains(root))) {
      try {
        host.appendChild(root);
      } catch (err) {
        console.warn('[PID Stage] Could not move studio root into stage host:', err?.message || err);
        return false;
      }
    }
    host.hidden = false;
    host.classList.add('active');
    document.body?.classList?.add('pid-workspace-active');
    _setPidStageKeysFlag(true);
    if (!inst._inlineDockInitialized) {
      inst._inlineDockInitialized = true;
      if (!inst.isDockCollapsed && typeof inst._toggleDock === 'function') {
        try {
          inst._toggleDock();
        } catch (_) {}
      }
    }
    _syncActiveWorkspaceTabForPid();
    const vpStats = document.getElementById('viewport-stats');
    if (vpStats) {
      vpStats.textContent = 'P&ID White-Sheet CAD · ISO 10628 / ISA-5.1';
    }
    _startPidDirtyPolling();
    if (_lastSavedPidJson === null && inst.pidDocument) _resetPidSavedSnapshot();
    _schedulePidFitZoom(inst);
    return true;
  }

  function _attachPidStudioToModal() {
    document.body?.classList?.remove('pid-workspace-active');
    document.body?.classList?.remove('left-drawer-open');
    document.body?.classList?.remove('pid-outer-right-open');
    _setPidStageKeysFlag(false);
    const host = document.getElementById('pid-stage-host');
    const modal = document.getElementById('modal-pid-studio');
    const body = document.getElementById('pid-studio-body');
    const inst = _getPidStudioSafe();
    if (!inst || !modal || !body) return false;
    const root = _pidStudioRootElement(inst);
    try {
      if (root && root !== body) {
        if (typeof body.appendChild === 'function') body.appendChild(root);
      } else if (root === body) {
        const card = (typeof modal.querySelector === 'function' && modal.querySelector('.modal-card')) || modal;
        if (card && body.parentElement !== card && typeof card.appendChild === 'function') card.appendChild(body);
      }
    } catch (err) {
      console.warn('[PID Studio] Could not move studio root back to modal:', err?.message || err);
      return false;
    }
    if (host) {
      host.hidden = true;
      host.classList.remove('active');
    }
    _startPidDirtyPolling();
    return true;
  }

  function _hidePidStage() {
    const host = document.getElementById('pid-stage-host');
    if (host) {
      host.hidden = true;
      host.classList.remove('active');
    }
    document.body?.classList?.remove('pid-workspace-active');
    document.body?.classList?.remove('left-drawer-open');
    document.body?.classList?.remove('pid-outer-right-open');
    _setPidStageKeysFlag(false);
  }

  function _isPidViewActive() {
    try {
      if (state.activeViewMode === 'pid') return true;
    } catch (_) {}
    const host = document.getElementById('pid-stage-host');
    if (host?.classList?.contains('active')) return true;
    const modal = document.getElementById('modal-pid-studio');
    return Boolean(modal?.classList?.contains('active'));
  }

  function _pidDocCanUndo(inst) {
    const target = inst || _getPidStudioSafe();
    if (!target) return false;
    if (typeof target.canUndo === 'function') {
      try {
        return Boolean(target.canUndo());
      } catch (_) {}
    }
    return Array.isArray(target._docUndoStack) && target._docUndoStack.length > 0;
  }

  function _pidDocCanRedo(inst) {
    const target = inst || _getPidStudioSafe();
    if (!target) return false;
    if (typeof target.canRedo === 'function') {
      try {
        return Boolean(target.canRedo());
      } catch (_) {}
    }
    return Array.isArray(target._docRedoStack) && target._docRedoStack.length > 0;
  }

  // Deep-clone collected sections into IPC-cloneable plain data: drops
  // functions/DOM nodes/circular refs, converts Map/Set/Date/bigint, and
  // removes undefined-valued keys. Electron structured-clone IPC rejects
  // non-cloneable values (functions, THREE wrappers, cycles) outright.
  function _sanitizeOmniValue(value, seen, depth) {
    if (value === null || value === undefined) return undefined;
    const kind = typeof value;
    if (kind === 'string' || kind === 'boolean') return value;
    if (kind === 'number') return Number.isFinite(value) ? value : null;
    if (kind === 'bigint') return String(value);
    if (kind === 'function' || kind === 'symbol') return undefined;
    if (value instanceof Date) return value.toISOString();
    if (depth > 12) return null;
    if (seen.has(value)) return null;
    seen.add(value);
    try {
      if (value instanceof Map) {
        const out = {};
        for (const [k, v] of value.entries()) {
          const sanitized = _sanitizeOmniValue(v, seen, depth + 1);
          if (sanitized !== undefined) out[String(k)] = sanitized;
        }
        return out;
      }
      if (value instanceof Set) {
        const out = [];
        for (const entry of value.values()) {
          const sanitized = _sanitizeOmniValue(entry, seen, depth + 1);
          out.push(sanitized === undefined ? null : sanitized);
        }
        return out;
      }
      if (Array.isArray(value)) {
        return value.map((entry) => {
          const sanitized = _sanitizeOmniValue(entry, seen, depth + 1);
          return sanitized === undefined ? null : sanitized;
        });
      }
      if (typeof value === 'object') {
        if (value.nodeType !== undefined) return undefined;
        // Plain data only: class instances (THREE geometries/materials/meshes,
        // DOM wrappers) are dropped wholesale instead of being walked into
        // multi-megabyte attribute dumps that blow IPC payload limits.
        const proto = Object.getPrototypeOf(value);
        if (proto !== Object.prototype && proto !== null) return undefined;
        const out = {};
        for (const key of Object.keys(value)) {
          const sanitized = _sanitizeOmniValue(value[key], seen, depth + 1);
          if (sanitized !== undefined) out[key] = sanitized;
        }
        return out;
      }
      return undefined;
    } finally {
      seen.delete(value);
    }
  }

  function _sanitizeOmniSections(sections) {
    if (!sections || typeof sections !== 'object') return {};
    const sanitized = _sanitizeOmniValue(sections, new Set(), 0);
    return sanitized && typeof sanitized === 'object' ? sanitized : {};
  }

  function _assertPidSectionIncluded(sections, result) {
    const inst = _getPidStudioSafe();
    if (!inst || inst.pidDocument === null || inst.pidDocument === undefined) return;
    const skipped = Array.isArray(result?.skippedSections) ? result.skippedSections : [];
    const listed = Array.isArray(result?.sections) ? result.sections : null;
    const missing =
      !sections ||
      sections.pidDocument === null ||
      sections.pidDocument === undefined ||
      skipped.includes('pidDocument') ||
      (listed && !listed.includes('pidDocument'));
    if (missing) {
      const error = new Error(
        'Save/export refused: the archive would omit the P&ID document; no download or snapshot reset was performed.'
      );
      error.code = 'SECTION_WOULD_BE_DROPPED';
      throw error;
    }
  }

  function _collectOmniSections(extraSections) {
    _lastPidSaveError = null;
    if (typeof window !== 'undefined') window.__omniPidSaveError = null;
    const sections = { ...(extraSections || {}) };
    let pidDocument = null;
    const pidInst = _getPidStudioSafe();
    const hasPidDocument = Boolean(pidInst && pidInst.pidDocument !== null && pidInst.pidDocument !== undefined);
    try {
      if (hasPidDocument) {
        if (typeof pidInst.exportDocumentJson !== 'function') {
          throw new Error('P&ID exporter is unavailable');
        }
        pidDocument = pidInst.exportDocumentJson();
        if (pidDocument === null || pidDocument === undefined || pidDocument === '') {
          throw new Error('P&ID exporter returned no document JSON');
        }
      }
    } catch (err) {
      const msg = err?.message || String(err);
      _lastPidSaveError = msg;
      if (typeof window !== 'undefined') window.__omniPidSaveError = msg;
      console.error('[Project Storage] PID document could not be serialized for save:', err?.message || err);
      if (hasPidDocument) {
        const saveError = new Error(
          `Save/export refused: P&ID document could not be serialized (${msg}); no sections were written.`
        );
        saveError.code = 'SECTION_WOULD_BE_DROPPED';
        throw saveError;
      }
      pidDocument = null;
    }
    if (pidDocument !== null && pidDocument !== undefined) sections.pidDocument = pidDocument;
    sections.activeStudio = state.currentStudio || 'universal_cad';
    sections.activeViewMode = state.activeViewMode || '3d';
    sections.cadFeatureList = Array.isArray(state.cadFeatureList) ? state.cadFeatureList : [];
    let edaState = null;
    try {
      const cached = cachedEdaStudioState || null;
      let src = '';
      const live = activeEdaStudioInstance || null;
      if (live && typeof live._verilogSource === 'string') src = live._verilogSource;
      else if (live && typeof live.getVerilogSource === 'function') src = live.getVerilogSource() || '';
      if (!src)
        src = cached?.verilogSource || savedTxtVerilogDraft || document.getElementById('txt-verilog')?.value || '';
      let preset = '';
      if (live) {
        preset =
          typeof live.getSelectedPreset === 'function' ? live.getSelectedPreset() || '' : live.selectedPreset || '';
      }
      if (!preset) preset = cached?.preset || cached?.selectedPreset || '';
      edaState = { ...(cached || {}), _verilogSource: src, verilogSource: src, selectedPreset: preset, preset };
    } catch (err) {
      console.warn('[Project Storage] EDA state could not be collected for save:', err?.message || err);
      edaState = { _verilogSource: '', selectedPreset: '' };
    }
    sections.edaState = edaState;
    // BlockDiagramUI has no export/serialize/getState method (verified); collect
    // from its public blocks/wires, which existing app code already treats as the model.
    let blockDiagramState = null;
    try {
      if (blockDiagramUI && Array.isArray(blockDiagramUI.blocks)) {
        blockDiagramState = {
          blocks: blockDiagramUI.blocks.map((b) => ({
            id: b.id,
            type: b.type,
            name: b.name || b.id,
            x: b.x,
            y: b.y,
            w: b.w,
            h: b.h,
            params: { ...(b.params || {}) }
          })),
          connections: (Array.isArray(blockDiagramUI.wires) ? blockDiagramUI.wires : []).map((w) => ({
            fromBlock: w.from,
            toBlock: w.to,
            midOffsetX: w.midOffsetX,
            midOffsetY: w.midOffsetY
          }))
        };
      }
    } catch (err) {
      console.warn('[Project Storage] Block diagram state could not be collected:', err?.message || err);
      blockDiagramState = null;
    }
    if (blockDiagramState !== null) sections.blockDiagramState = blockDiagramState;
    let flowsheetDraft = null;
    try {
      const inst = _getFlowsheetSafe();
      if (inst && typeof inst.draftJson === 'string') flowsheetDraft = inst.draftJson;
    } catch (_) {}
    if (flowsheetDraft !== null) sections.flowsheetDraft = flowsheetDraft;
    return _sanitizeOmniSections(sections);
  }

  function _normalizeLoadedSections(sections) {
    const map = {};
    const names = [];
    const put = (name, data) => {
      if (typeof name !== 'string' || !name) return;
      map[name] = data;
      names.push(name);
    };
    if (Array.isArray(sections)) {
      for (const item of sections) {
        if (typeof item === 'string') {
          names.push(item);
          continue;
        }
        if (item && typeof item === 'object') {
          const name = item.name || item.id || item.section;
          let data;
          if ('data' in item) data = item.data;
          else if ('content' in item) data = item.content;
          else if ('value' in item) data = item.value;
          else if ('sectionData' in item) data = item.sectionData;
          if (typeof name === 'string' && name && data !== undefined) {
            put(name, data);
          } else {
            for (const [key, value] of Object.entries(item)) put(key, value);
          }
        }
      }
      return { map, names };
    }
    if (sections && typeof sections === 'object') {
      for (const [key, value] of Object.entries(sections)) put(key, value);
    }
    return { map, names };
  }

  function _hydrateLoadedProject(sections) {
    const restored = [];
    const unrestored = [];
    try {
      const normalized = _normalizeLoadedSections(sections);
      const map = normalized.map;
      const hasContent = Object.keys(map).length > 0;
      if (!hasContent) {
        if (normalized.names.length > 0) {
          const listed = normalized.names.join(', ');
          console.warn('[Project Storage] Archive section contents were not returned (names only):', listed);
          addAiMessage(
            `[Project Storage] Archive section contents were not returned by the loader, so document sections were not restored. Sections listed: ${listed}.`
          );
          return { restored, unrestored: [...normalized.names] };
        }
        console.warn('[Project Storage] Opened project returned no section contents to restore.');
        addAiMessage('[Project Storage] Opened project metadata only; no section contents were returned to restore.');
        return { restored, unrestored };
      }

      if (map.activeParams && typeof map.activeParams === 'object' && state.manualParams) {
        try {
          Object.assign(state.manualParams, map.activeParams);
          restored.push('activeParams');
        } catch (_) {
          unrestored.push('activeParams');
        }
      }

      const studioVal = map.activeStudio ?? map.currentStudio;
      if (studioVal != null) {
        if (STUDIO_IDS.includes(studioVal)) {
          try {
            switchStudio(studioVal, false);
            restored.push('activeStudio');
          } catch (err) {
            console.warn('[Project Storage] Studio restore failed:', err?.message || err);
            unrestored.push('activeStudio');
          }
        } else {
          unrestored.push('activeStudio');
        }
      }

      const viewVal = map.activeViewMode ?? map.viewMode;
      if (viewVal != null) {
        if (['3d', 'diagram', 'eda', 'pcb', 'pid', 'vle', 'tray'].includes(viewVal)) {
          try {
            setViewMode(viewVal, false);
            restored.push('activeViewMode');
          } catch (err) {
            console.warn('[Project Storage] View mode restore failed:', err?.message || err);
            unrestored.push('activeViewMode');
          }
        } else {
          unrestored.push('activeViewMode');
        }
      }

      if (map.pidDocument != null) {
        try {
          const inst = _ensurePidStudioInstance();
          if (inst && typeof inst.loadDocumentJson === 'function') {
            inst.loadDocumentJson(
              typeof map.pidDocument === 'string' ? map.pidDocument : JSON.stringify(map.pidDocument)
            );
            if (map.activeViewMode !== 'pid' && state.activeViewMode !== 'pid') {
              // Document restored to the studio; leaving it in the modal host is fine.
            }
            restored.push('pidDocument');
            _resetPidSavedSnapshot();
          } else {
            unrestored.push('pidDocument');
          }
        } catch (err) {
          console.warn('[Project Storage] PID document restore failed:', err?.message || err);
          unrestored.push('pidDocument');
        }
      }

      if (map.cadAuthoringSnapshot || Array.isArray(map.cadFeatureList)) {
        try {
          let rebuilt = false;
          if (map.cadAuthoringSnapshot && typeof restoreCadAuthoringFromSnapshot === 'function') {
            state.savedCadAuthoringSnapshot = map.cadAuthoringSnapshot;
            rebuilt = restoreCadAuthoringFromSnapshot(map.cadAuthoringSnapshot);
          }
          if (!rebuilt && Array.isArray(map.cadFeatureList) && map.cadFeatureList.length > 0) {
            if (typeof restoreCadAuthoringFromSnapshot === 'function') {
              rebuilt = restoreCadAuthoringFromSnapshot({
                selectedCadFeatureId:
                  map.cadAuthoringSnapshot?.selectedCadFeatureId || state.selectedCadFeatureId || null,
                features: map.cadFeatureList
              });
            }
          }
          if (rebuilt) {
            restored.push('cadFeatureList');
          } else {
            state.cadFeatureList = Array.isArray(map.cadFeatureList) ? map.cadFeatureList : [];
            if (typeof renderFeatureTree === 'function') renderFeatureTree();
            restored.push('cadFeatureList');
            unrestored.push('cadFeatureList mesh rebuild');
          }
        } catch (err) {
          console.warn('[Project Storage] CAD feature restore failed:', err?.message || err);
          unrestored.push('cadFeatureList');
        }
      }

      const edaSec =
        map.edaState && typeof map.edaState === 'object'
          ? map.edaState
          : map.verilogDraft != null || map._verilogSource != null
            ? { _verilogSource: map.verilogDraft ?? map._verilogSource, selectedPreset: map.selectedPreset ?? '' }
            : null;
      if (edaSec) {
        try {
          const src = edaSec._verilogSource ?? edaSec.verilogSource ?? '';
          const preset = edaSec.selectedPreset ?? edaSec.preset ?? '';
          const srcText = typeof src === 'string' ? src : String(src || '');
          savedTxtVerilogDraft = srcText;
          cachedEdaStudioState = {
            ...(edaSec || {}),
            preset: preset || '',
            selectedPreset: preset || '',
            verilogSource: srcText,
            _verilogSource: srcText
          };
          const live = activeEdaStudioInstance || null;
          if (live) {
            if (typeof live.setVerilogSource === 'function') live.setVerilogSource(srcText);
            else live._verilogSource = srcText;
            if ('selectedPreset' in live) live.selectedPreset = preset || '';
            const sel = live._elements?.presetSelect;
            if (sel) sel.value = preset || '';
          }
          const txt = document.getElementById('txt-verilog');
          if (txt) txt.value = srcText;
          restored.push('edaState');
        } catch (err) {
          console.warn('[Project Storage] EDA state restore failed:', err?.message || err);
          unrestored.push('edaState');
        }
      }

      if (map.blockDiagramState && typeof map.blockDiagramState === 'object') {
        try {
          const bd = map.blockDiagramState;
          const blocksIn = Array.isArray(bd.blocks) ? bd.blocks : [];
          const wiresIn = Array.isArray(bd.wires) ? bd.wires : Array.isArray(bd.connections) ? bd.connections : [];
          if (blocksIn.length > 0) {
            const graph = {
              blocks: blocksIn,
              connections: wiresIn.map((w) => {
                if (w && typeof w.fromBlock === 'string') return w;
                return {
                  fromBlock: w?.from,
                  toBlock: w?.to,
                  midOffsetX: w?.midOffsetX,
                  midOffsetY: w?.midOffsetY
                };
              })
            };
            if (blockDiagramUI && typeof blockDiagramUI.loadModel === 'function') {
              blockDiagramUI.loadModel(graph);
              syncControlsGraphFromDiagram();
              restored.push('blockDiagramState');
            } else {
              unrestored.push('blockDiagramState');
            }
          } else if (blockDiagramUI && typeof blockDiagramUI.clearModel === 'function') {
            blockDiagramUI.clearModel();
            syncControlsGraphFromDiagram();
            restored.push('blockDiagramState');
          } else {
            unrestored.push('blockDiagramState');
          }
        } catch (err) {
          console.warn('[Project Storage] Block diagram restore failed:', err?.message || err);
          unrestored.push('blockDiagramState');
        }
      }

      if (map.flowsheetDraft != null) {
        try {
          const inst = _getFlowsheetSafe();
          if (inst) {
            inst.draftJson = typeof map.flowsheetDraft === 'string' ? map.flowsheetDraft : '';
            restored.push('flowsheetDraft');
          } else {
            unrestored.push('flowsheetDraft');
          }
        } catch (err) {
          console.warn('[Project Storage] Flowsheet draft restore failed:', err?.message || err);
          unrestored.push('flowsheetDraft');
        }
      }

      _hideStartOverlay();
      if (unrestored.length > 0) {
        console.warn(
          `[Project Storage] Partial restore. Restored: ${restored.join(', ') || 'none'}. Not restored: ${unrestored.join(', ')}.`
        );
        addAiMessage(
          `[Project Storage] Partially restored project. Restored: ${restored.join(', ') || 'none'}. Not restored: ${unrestored.join(', ')}.`
        );
      } else if (restored.length > 0) {
        addAiMessage(`[Project Storage] Restored project sections: ${restored.join(', ')}.`);
      }
      try {
        _refreshDirtyTitle();
      } catch (_) {}
      return { restored, unrestored };
    } catch (err) {
      console.warn('[Project Storage] Restore failed:', err?.message || err);
      addAiMessage(`[Project Storage Error] Restore failed: ${err?.message || err}`);
      return { restored, unrestored };
    }
  }

  function _wireStartOverlay() {
    const bind = (id, fn) => {
      const el = document.getElementById(id);
      if (el && !el.dataset.omniStartBound) {
        el.dataset.omniStartBound = '1';
        el.addEventListener('click', fn);
      }
    };
    bind('start-btn-new-pid', () => {
      _hideStartOverlay();
      try {
        setViewMode('pid');
      } catch (err) {
        console.warn('[Start] PID view could not be shown:', err?.message || err);
      }
      try {
        const inst = _ensurePidStudioInstance();
        if (inst && typeof inst.createBlankProject === 'function') {
          inst.createBlankProject();
          _resetPidSavedSnapshot();
        }
        _schedulePidFitZoom(inst);
      } catch (err) {
        console.warn('[Start] Blank PID sheet could not be created:', err?.message || err);
      }
    });
    bind('start-btn-new-cad', () => {
      _hideStartOverlay();
      try {
        viewport3D?.clearSceneModel?.();
      } catch (_) {}
      try {
        state.cadFeatureList = [];
      } catch (_) {}
      try {
        switchStudio('universal_cad', true, { reset: true });
      } catch (err) {
        console.warn('[Start] CAD studio could not be shown:', err?.message || err);
      }
      try {
        setViewMode('3d', false);
      } catch (_) {}
    });
    bind('start-btn-new-flowsheet', () => {
      _hideStartOverlay();
      try {
        switchStudio('oilgas', false);
      } catch (_) {}
      try {
        const inst = _getFlowsheetSafe();
        if (inst) {
          inst.draftJson = '';
          inst.lastResult = null;
        }
      } catch (_) {}
      const rib = document.getElementById('ribbon-btn-pfd');
      if (rib) rib.click();
      else if (typeof runFlowsheetPfd === 'function') void runFlowsheetPfd();
    });
    bind('start-btn-new-controls', () => {
      _hideStartOverlay();
      try {
        switchStudio('simulink');
      } catch (err) {
        console.warn('[Start] Controls studio could not be shown:', err?.message || err);
      }
      try {
        blockDiagramUI?.clearModel?.();
        syncControlsGraphFromDiagram();
      } catch (_) {}
      try {
        setViewMode('diagram', false);
      } catch (_) {}
    });
    bind('start-btn-new-eda', () => {
      _hideStartOverlay();
      try {
        switchStudio('eda');
      } catch (err) {
        console.warn('[Start] EDA studio could not be shown:', err?.message || err);
      }
      try {
        const inst = activeEdaStudioInstance || null;
        if (inst) {
          if (typeof inst.setVerilogSource === 'function') inst.setVerilogSource('');
          else inst._verilogSource = '';
          if ('selectedPreset' in inst) inst.selectedPreset = '';
          const sel = inst._elements?.presetSelect;
          if (sel) sel.value = '';
        }
      } catch (_) {}
      try {
        savedTxtVerilogDraft = '';
        cachedEdaStudioState = null;
        const txt = document.getElementById('txt-verilog');
        if (txt) txt.value = '';
      } catch (_) {}
    });
    bind('start-btn-open-project', () => {
      _hideStartOverlay();
      const btn = document.getElementById('ribbon-btn-open-project');
      if (btn) btn.click();
    });
    bind('start-btn-dismiss', () => {
      _hideStartOverlay();
    });
    bind('start-btn-browse-templates', () => {
      _hideStartOverlay();
      try {
        if (typeof ensureLeftSidebarVisible === 'function') ensureLeftSidebarVisible();
        if (typeof activateSidebarTab === 'function') activateSidebarTab('samples');
      } catch (err) {
        console.warn('[Start] Samples sidebar could not be opened:', err?.message || err);
      }
    });
  }
  _wireStartOverlay();

  if (typeof window !== 'undefined') {
    window._hydrateLoadedProject = _hydrateLoadedProject;
    window._collectOmniSections = _collectOmniSections;
  }

  // Viewport In-Canvas Direct Modeling Toolbar Buttons
  const btnToolSelect = document.getElementById('btn-tool-select');
  const btnToolGizmo = document.getElementById('btn-tool-gizmo');
  const btnToolAddComp = document.getElementById('btn-tool-add-comp');
  const btnToolDelete = document.getElementById('btn-tool-delete');

  // Inspector Dual-Tab Controls (Object Property Grid vs Studio Solvers)
  const tabBtnProperties = document.getElementById('tab-btn-properties');
  const tabBtnSolvers = document.getElementById('tab-btn-solvers');
  const inspectorPropertyGrid = document.getElementById('inspector-property-grid');
  const propertyGridEmpty = document.getElementById('property-grid-empty');
  const propertyGridContent = document.getElementById('property-grid-content');

  function switchInspectorTab(tab) {
    if (tab === 'properties') {
      if (tabBtnProperties) {
        tabBtnProperties.classList.add('active');
        tabBtnProperties.setAttribute('aria-selected', 'true');
      }
      if (tabBtnSolvers) {
        tabBtnSolvers.classList.remove('active');
        tabBtnSolvers.setAttribute('aria-selected', 'false');
      }
      if (inspectorPropertyGrid) inspectorPropertyGrid.style.display = 'block';
      if (inspectorContainer) inspectorContainer.style.display = 'none';
    } else {
      if (tabBtnSolvers) {
        tabBtnSolvers.classList.add('active');
        tabBtnSolvers.setAttribute('aria-selected', 'true');
      }
      if (tabBtnProperties) {
        tabBtnProperties.classList.remove('active');
        tabBtnProperties.setAttribute('aria-selected', 'false');
      }
      if (inspectorPropertyGrid) inspectorPropertyGrid.style.display = 'none';
      if (inspectorContainer) inspectorContainer.style.display = 'block';
    }
  }

  if (tabBtnProperties) tabBtnProperties.addEventListener('click', () => switchInspectorTab('properties'));
  if (tabBtnSolvers) tabBtnSolvers.addEventListener('click', () => switchInspectorTab('solvers'));

  // Load Community Samples synchronously from local source or window, then refresh via IPC if available
  try {
    if (typeof window !== 'undefined' && window.COMMUNITY_SAMPLES && Array.isArray(window.COMMUNITY_SAMPLES)) {
      state.samples = window.COMMUNITY_SAMPLES;
      renderSampleCatalog();
    } else if (typeof require !== 'undefined') {
      try {
        const cs = require('../samples/community_samples');
        if (cs && cs.COMMUNITY_SAMPLES) {
          state.samples = cs.COMMUNITY_SAMPLES;
          renderSampleCatalog();
        }
      } catch (reqErr) {
        // Fallback require ignore
      }
    }

    if (window.omniEngAPI && window.omniEngAPI.getCommunitySamples) {
      window.omniEngAPI
        .getCommunitySamples()
        .then((ipcSamples) => {
          if (ipcSamples && Array.isArray(ipcSamples) && ipcSamples.length) {
            state.samples = ipcSamples;
            renderSampleCatalog();
          }
        })
        .catch((err) => {
          console.warn('IPC getCommunitySamples error', err);
        });
    }
  } catch (err) {
    console.warn('Sample catalog initialization warning', err);
  }

  // Bind Viewport Mode Buttons (7 Dedicated Engineering Operational Modes)
  let interactiveFacePickEnabled = false;
  let cadInteractiveFeaUi = null;

  function updateCadFacePickUi(message) {
    const btn = cadInteractiveFeaUi?.btn || document.getElementById('btn-cad-face-pick-fea');
    if (btn) {
      btn.classList?.toggle('active', interactiveFacePickEnabled);
      btn.setAttribute?.('aria-pressed', interactiveFacePickEnabled ? 'true' : 'false');
      btn.textContent = interactiveFacePickEnabled ? 'Interactive Face-Pick FEA: ON' : 'Interactive Face-Pick FEA: OFF';
    }
    const statusEl = cadInteractiveFeaUi?.statusEl || document.getElementById('cad-face-pick-status');
    if (statusEl && message) {
      statusEl.textContent = message;
    }
  }

  function ensureInteractivePickCanvasFallback() {
    if (!canvas3D || canvas3D.__omniFacePickFallbackBound) return;
    canvas3D.__omniFacePickFallbackBound = true;
    canvas3D.addEventListener?.('click', (event) => {
      if (!interactiveFacePickEnabled) return;
      if (typeof viewport3D?.setInteractiveFacePickMode === 'function') return;
      if (typeof viewport3D?.pickSolidFaceAt !== 'function') return;
      const rect = typeof canvas3D.getBoundingClientRect === 'function' ? canvas3D.getBoundingClientRect() : null;
      if (!rect || !rect.width || !rect.height) return;
      const ndcX = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      const pickResult = viewport3D.pickSolidFaceAt(ndcX, ndcY);
      if (pickResult?.success) {
        updateCadFacePickUi(
          `Picked ${pickResult.faceId} on ${pickResult.solidName} (${pickResult.triangleCount} triangles). Assign Boundary Conditions in Physics Card.`
        );
      } else {
        updateCadFacePickUi('No solid face hit at click point; click a planar face on the 3D solid.');
      }
    });
  }

  function setInteractiveFacePickEnabled(enabled, reason) {
    interactiveFacePickEnabled = Boolean(enabled);
    if (interactiveFacePickEnabled) {
      if (state.activeViewMode !== '3d') {
        setViewMode('3d');
      }
      const hasPickableSolid = Boolean(viewport3D?.currentSolid || viewport3D?.currentMesh?.userData?.isPickableSolid);
      if (!hasPickableSolid && typeof THREE !== 'undefined' && typeof viewport3D?.loadSolidGeometry === 'function') {
        const fallbackDepth = Number(document.getElementById('slider-cad-extrude-depth')?.value) || 30;
        viewport3D.loadSolidGeometry(new THREE.BoxGeometry(60, 40, fallbackDepth), 'CAD Parametric Solid');
      }
      ensureInteractivePickCanvasFallback();
    } else {
      viewport3D?.clearFaceHighlight?.();
    }
    if (typeof viewport3D?.setInteractiveFacePickMode === 'function') {
      viewport3D.setInteractiveFacePickMode(interactiveFacePickEnabled);
    }
    updateCadFacePickUi(
      reason ||
        (interactiveFacePickEnabled
          ? 'Face-pick mode active: click a solid face in the 3D viewport to assign Fixed Support / Pressure Load and run TET10 FEA.'
          : 'Interactive Face-Pick FEA disabled.')
    );
    return interactiveFacePickEnabled;
  }

  let lastRendered3DStudio = 'aerospace';
  let lastActive3DStudio = 'aerospace';
  let activeEdaStudioInstance = null;
  let spaceshipStudioInstance = null;
  let cachedEdaStudioState = null;
  let savedTxtVerilogDraft = '';
  const localUndoStack = [];
  const localRedoStack = [];
  let isApplyingModelHistory = false;
  let stashedPreFeaScene = null;

  function ensureSpaceshipMissionStudio() {
    if (spaceshipStudioInstance) return spaceshipStudioInstance;
    const StudioClass =
      window.SpaceshipMissionStudioUI ||
      (typeof SpaceshipMissionStudioUI !== 'undefined' ? SpaceshipMissionStudioUI : null);
    if (typeof StudioClass !== 'function') return null;
    spaceshipStudioInstance = new StudioClass({
      modalContainer: document.getElementById('nasa-ship-tab-content'),
      tabsBar: document.getElementById('nasa-ship-filter-bar'),
      document,
      viewport: viewport3D,
      api: window.omniEngAPI || window.omnieng?.domains?.aerospace || null,
      onSelectPart: (part) => {
        if (typeof renderPropertyGrid === 'function') renderPropertyGrid(part, true);
      },
      onOpenStudioModal: (tab = 'overview') => openNasaShipSpecModal(tab),
      onAfter3DRender: (modeOrKind) => {
        lastRendered3DStudio = 'aerospace';
        if (modeOrKind === 'full_stack' || modeOrKind === 'spacecraft_interior' || modeOrKind === 'engine_macro') {
          state.manualParams.nasaRocketArticle = modeOrKind;
        }
        viewport3D.viewMode = 'shaded';
        viewport3D.wireframeMode = false;
        syncRenderStyleButtons('shaded');
        if (state.activeViewMode !== '3d') setViewMode('3d', false);
        syncCadFeatureListFromViewport?.({ reset: true });
      },
      onLog: (msg) => addAiMessage(msg)
    });
    window.spaceshipMissionStudioUI = spaceshipStudioInstance;
    return spaceshipStudioInstance;
  }

  function detachSceneForFeaOverlay() {
    if (stashedPreFeaScene) return true;
    if (!viewport3D || !viewport3D.currentMesh) return false;
    stashedPreFeaScene = {
      mesh: viewport3D.currentMesh,
      solid: viewport3D.currentSolid || null,
      studio: state.currentStudio
    };
    viewport3D.deselectPart?.();
    viewport3D.scene?.remove?.(viewport3D.currentMesh);
    viewport3D.currentMesh = null;
    viewport3D.currentSolid = null;
    viewport3D._faceCache = null;
    return true;
  }

  function restorePreFeaSceneIfActive({ discardOnly = false } = {}) {
    if (!stashedPreFeaScene) return false;
    const saved = stashedPreFeaScene;
    stashedPreFeaScene = null;
    if (discardOnly || state.currentStudio !== saved.studio) {
      if (typeof viewport3D?._disposeObjectResources === 'function' && saved.mesh) {
        viewport3D._disposeObjectResources(saved.mesh);
      }
      return false;
    }
    viewport3D?.clearMesh?.({ keepPhysicsCard: true });
    viewport3D.currentMesh = saved.mesh;
    viewport3D.currentSolid = saved.solid || null;
    viewport3D._faceCache = null;
    if (saved.mesh && typeof viewport3D?.scene?.add === 'function') {
      viewport3D.scene.add(saved.mesh);
    }
    return true;
  }

  function serializeCadAuthoringFeatures() {
    const activeCadMesh =
      viewport3D?.currentMesh?.userData?.isCadAuthoringGroup === true
        ? viewport3D.currentMesh
        : stashedPreFeaScene?.studio === 'universal_cad' && stashedPreFeaScene?.mesh?.userData?.isCadAuthoringGroup
          ? stashedPreFeaScene.mesh
          : null;
    const isAuthoring = Boolean(activeCadMesh);
    if (!isAuthoring || !Array.isArray(state.cadFeatureList) || state.cadFeatureList.length === 0) {
      return null;
    }
    return {
      selectedCadFeatureId: state.selectedCadFeatureId || null,
      features: state.cadFeatureList.map((f) => ({
        id: f.id,
        name: f.name,
        type: f.type,
        icon: f.icon,
        label: f.label,
        visible: f.visible !== false,
        suppressed: Boolean(f.suppressed),
        params: f.params && typeof f.params === 'object' ? JSON.parse(JSON.stringify(f.params)) : {},
        position: f.mesh?.position
          ? [f.mesh.position.x || 0, f.mesh.position.y || 0, f.mesh.position.z || 0]
          : [0, 0, 0],
        rotation: f.mesh?.rotation
          ? [f.mesh.rotation.x || 0, f.mesh.rotation.y || 0, f.mesh.rotation.z || 0]
          : [0, 0, 0],
        scale: f.mesh?.scale ? [f.mesh.scale.x ?? 1, f.mesh.scale.y ?? 1, f.mesh.scale.z ?? 1] : [1, 1, 1],
        materialName: f.mesh?.userData?.materialName || 'Unspecified illustrative material'
      }))
    };
  }

  function snapshotCadAuthoringForSwitch() {
    restorePreFeaSceneIfActive();
    const snap = serializeCadAuthoringFeatures();
    if (snap) {
      state.savedCadAuthoringSnapshot = snap;
    }
    return snap;
  }

  function restoreCadAuthoringFromSnapshot(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.features) || snapshot.features.length === 0) return false;
    if (typeof THREE === 'undefined' || !viewport3D) return false;
    viewport3D.clearMesh?.();
    const group = new THREE.Group();
    group.name = 'CAD_Authoring_Part';
    group.userData = {
      isCadAuthoringGroup: true,
      isEngineeringPart: true,
      isPickableSolid: true,
      partName: 'CAD Authoring Part'
    };
    viewport3D.currentMesh = group;
    if (typeof viewport3D.scene?.add === 'function') {
      viewport3D.scene.add(group);
    }
    state.cadFeatureList = [];
    state.selectedCadFeatureId = null;

    let selectedMesh = null;
    for (const item of snapshot.features) {
      const geom = createCadGeometryForFeature(item.type, item.params || {});
      if (!geom) continue;
      const mat = createCadFeatureMaterial(item.type);
      const mesh = new THREE.Mesh(geom, mat);
      mesh.name = item.name || item.id;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.visible = item.visible !== false;
      if (Array.isArray(item.position))
        mesh.position.set(item.position[0] || 0, item.position[1] || 0, item.position[2] || 0);
      if (Array.isArray(item.rotation))
        mesh.rotation.set(item.rotation[0] || 0, item.rotation[1] || 0, item.rotation[2] || 0);
      if (Array.isArray(item.scale)) mesh.scale.set(item.scale[0] ?? 1, item.scale[1] ?? 1, item.scale[2] ?? 1);
      mesh.userData = {
        isEngineeringPart: true,
        isPickableSolid: true,
        partName: item.name || item.id,
        materialName: item.materialName || 'Unspecified illustrative material',
        category: `CAD Feature (${item.type || 'box'})`,
        cadFeatureId: item.id,
        cadFeatureType: item.type || 'box',
        featureParams: item.params ? JSON.parse(JSON.stringify(item.params)) : {}
      };
      group.add(mesh);
      state.cadFeatureList.push({
        id: item.id,
        name: item.name || item.id,
        type: item.type || 'box',
        icon: item.icon || 'cube',
        label: item.label || formatCadFeatureSummary(item.type, item.params || {}),
        visible: item.visible !== false,
        suppressed: Boolean(item.suppressed),
        params: item.params ? JSON.parse(JSON.stringify(item.params)) : {},
        mesh
      });
      if (item.id === snapshot.selectedCadFeatureId) {
        selectedMesh = mesh;
        state.selectedCadFeatureId = item.id;
      }
    }
    if (!selectedMesh && state.cadFeatureList.length > 0) {
      state.selectedCadFeatureId = state.cadFeatureList[state.cadFeatureList.length - 1].id;
      selectedMesh = state.cadFeatureList[state.cadFeatureList.length - 1].mesh;
    }
    viewport3D.currentSolid = selectedMesh || null;
    viewport3D._faceCache = null;
    if (selectedMesh) {
      selectCadFeature(state.selectedCadFeatureId);
    } else {
      renderFeatureTree();
    }
    return true;
  }

  function restoreCadAuthoringIfSaved() {
    const snap = state.savedCadAuthoringSnapshot;
    if (!snap) return false;
    return restoreCadAuthoringFromSnapshot(snap);
  }

  function captureModelHistorySnapshot() {
    if (state.activeViewMode === 'diagram' && blockDiagramUI) {
      return {
        kind: 'diagram',
        studio: state.currentStudio,
        selectedDiagramBlockId: state.selectedDiagramBlockId || null,
        graphJson:
          state.controls.blockGraphJson ||
          JSON.stringify({
            blocks: Array.isArray(blockDiagramUI.blocks) ? blockDiagramUI.blocks : [],
            connections: Array.isArray(blockDiagramUI.wires)
              ? blockDiagramUI.wires.map((w) => ({
                  fromBlock: w.from,
                  toBlock: w.to,
                  midOffsetX: w.midOffsetX,
                  midOffsetY: w.midOffsetY
                }))
              : []
          })
      };
    }
    const cadSnap = serializeCadAuthoringFeatures() || {
      selectedCadFeatureId: state.selectedCadFeatureId || null,
      features: []
    };
    return {
      kind: 'cad',
      studio: state.currentStudio,
      cad: cadSnap
    };
  }

  function pushModelUndoEntry(description, beforeSnap) {
    if (isApplyingModelHistory || !beforeSnap) return;
    const afterSnap = captureModelHistorySnapshot();
    if (JSON.stringify(beforeSnap) === JSON.stringify(afterSnap)) return;
    localUndoStack.push({ description, before: beforeSnap, after: afterSnap });
    if (localUndoStack.length > 50) localUndoStack.shift();
    localRedoStack.length = 0;
    if (typeof window.updateProjectHistoryUI === 'function') {
      void window.updateProjectHistoryUI();
    }
  }

  function applyModelHistorySnapshot(snap) {
    if (!snap) return false;
    isApplyingModelHistory = true;
    try {
      restorePreFeaSceneIfActive({ discardOnly: true });
      if (snap.kind === 'diagram' && blockDiagramUI) {
        if (state.currentStudio !== 'simulink') switchStudio('simulink', false);
        if (state.activeViewMode !== 'diagram') setViewMode('diagram', false);
        const parsed = snap.graphJson ? JSON.parse(snap.graphJson) : { blocks: [], connections: [] };
        blockDiagramUI.clearModel?.();
        if (Array.isArray(parsed.blocks) && parsed.blocks.length > 0) {
          blockDiagramUI.loadModel?.(parsed);
        }
        if (snap.selectedDiagramBlockId && Array.isArray(blockDiagramUI.blocks)) {
          blockDiagramUI.selectedBlock =
            blockDiagramUI.blocks.find((b) => b.id === snap.selectedDiagramBlockId) || null;
          state.selectedDiagramBlockId = blockDiagramUI.selectedBlock?.id || null;
        } else {
          blockDiagramUI.selectedBlock = null;
          state.selectedDiagramBlockId = null;
        }
        blockDiagramUI.render?.();
        syncControlsGraphFromDiagram();
        return true;
      }
      if (snap.kind === 'cad') {
        if (state.currentStudio !== 'universal_cad') switchStudio('universal_cad', false);
        if (state.activeViewMode !== '3d') setViewMode('3d', false);
        if (snap.cad && Array.isArray(snap.cad.features) && snap.cad.features.length > 0) {
          restoreCadAuthoringFromSnapshot(snap.cad);
          state.savedCadAuthoringSnapshot = snap.cad;
        } else {
          ensureCadAuthoringGroup({ resetIfNotAuthoring: true });
          state.cadFeatureList = [];
          state.selectedCadFeatureId = null;
          state.savedCadAuthoringSnapshot = null;
          viewport3D.deselectPart?.();
          renderFeatureTree();
        }
        lastRendered3DStudio = 'universal_cad';
        return true;
      }
    } finally {
      isApplyingModelHistory = false;
    }
    return false;
  }

  function syncRenderStyleButtons(mode) {
    const style = mode || viewport3D?.viewMode || 'shaded';
    const map = [
      ['ribbon-btn-shaded', 'shaded', 'hud-btn-shaded'],
      ['ribbon-btn-wire', 'wireframe', 'hud-btn-wire'],
      ['ribbon-btn-xray', 'xray', 'hud-btn-xray'],
      ['ribbon-btn-fea', 'fea-stress-map', 'hud-btn-fea']
    ];
    const targetStyle = style === 'stress' ? 'fea' : style;
    for (const [ribId, capsuleAction, hudId] of map) {
      const isMatch =
        (targetStyle === 'shaded' && ribId === 'ribbon-btn-shaded') ||
        (targetStyle === 'wireframe' && ribId === 'ribbon-btn-wire') ||
        (targetStyle === 'xray' && ribId === 'ribbon-btn-xray') ||
        (targetStyle === 'fea' && ribId === 'ribbon-btn-fea');
      document.getElementById(ribId)?.classList?.toggle('active', isMatch);
      document.getElementById(hudId)?.classList?.toggle('active', isMatch);
      const capBtn = document.querySelector(`#viewport-hud-capsule [data-hud-action="${capsuleAction}"]`);
      capBtn?.classList?.toggle('active', isMatch);
    }
  }

  function syncClippingButtons(active) {
    const stateActive = active !== undefined ? Boolean(active) : Boolean(viewport3D?.isClipping);
    document.getElementById('ribbon-btn-clip')?.classList?.toggle('active', stateActive);
    document.getElementById('hud-btn-clip')?.classList?.toggle('active', stateActive);
    document
      .querySelector('#viewport-hud-capsule [data-hud-action="section-cut"]')
      ?.classList?.toggle('active', stateActive);
  }

  function syncMeasureButtons(active) {
    const stateActive = active !== undefined ? Boolean(active) : Boolean(viewport3D?.isMeasuring);
    document.getElementById('ribbon-btn-measure')?.classList?.toggle('active', stateActive);
    document.getElementById('hud-btn-measure')?.classList?.toggle('active', stateActive);
    document
      .querySelector('#viewport-hud-capsule [data-hud-action="caliper-measure"]')
      ?.classList?.toggle('active', stateActive);
  }

  // --- Live Interactive Object Property Grid Selection State ---
  let selectedEntityData = null;
  let isSelectedEntity3D = false;

  function setViewMode(mode, syncStudio = true) {
    _hideStartOverlay();
    const prevMode = state.activeViewMode;
    state.activeViewMode = mode;
    if (mode !== 'pid') {
      _hidePidStage();
      document.body?.classList?.remove('pid-workspace-active');
    }
    if (prevMode && prevMode !== mode && selectedEntityData && typeof renderPropertyGrid === 'function') {
      renderPropertyGrid(null);
    }
    allModeBtns.forEach((b) => {
      if (b) b.classList.remove('active');
    });
    if (mode !== '3d' && interactiveFacePickEnabled) {
      setInteractiveFacePickEnabled(false, 'Interactive Face-Pick FEA paused outside 3D view.');
    }
    canvas3D.style.display = 'none';
    canvasDiagram.style.display = 'none';
    canvasEda.style.display = 'none';

    const is3d = mode === '3d';
    const navGizmo = document.getElementById('viewport-nav-gizmo');
    if (navGizmo) navGizmo.style.display = is3d ? 'flex' : 'none';
    const viewCube = document.getElementById('viewcube-wrapper');
    if (viewCube) viewCube.style.display = is3d ? 'flex' : 'none';
    const hudCapsule = document.getElementById('viewport-hud-capsule');
    if (hudCapsule) hudCapsule.style.display = is3d ? 'flex' : 'none';
    const measureHud = document.getElementById('measurement-hud');
    if (!is3d && measureHud) measureHud.style.display = 'none';
    if (!is3d) {
      if (viewport3D?.isMeasuring) {
        viewport3D.toggleMeasureTool?.(false);
        syncMeasureButtons(false);
      }
      btnToolGizmo?.classList?.remove('active');
      btnToolSelect?.classList?.add('active');
      window.omniStorytelling?.pauseTour?.();
      document.getElementById('btn-storytelling-play')?.classList?.remove('active');
      const anatomyOverlay = document.getElementById('anatomy-card-overlay');
      if (anatomyOverlay) anatomyOverlay.style.display = 'none';
      document.getElementById('btn-anatomy-card')?.classList?.remove('active');
    }

    if (mode === '3d') {
      if (btnView3d) btnView3d.classList.add('active');
      canvas3D.style.display = 'block';
      viewport3D.onResize();
      if (typeof viewport3D.ensureAnimationLoop === 'function') {
        viewport3D.ensureAnimationLoop();
      }
      if (
        syncStudio &&
        state.currentStudio !== 'consumer' &&
        state.currentStudio !== 'aerospace' &&
        state.currentStudio !== 'oilgas' &&
        state.currentStudio !== 'universal_cad'
      ) {
        const resumeStudio = ['consumer', 'aerospace', 'oilgas', 'universal_cad'].includes(lastActive3DStudio)
          ? lastActive3DStudio
          : 'consumer';
        switchStudio(resumeStudio, false);
      } else if (syncStudio && lastRendered3DStudio !== state.currentStudio) {
        switchStudio(state.currentStudio, false);
      }
    } else if (mode === 'diagram') {
      if (btnViewDiagram) btnViewDiagram.classList.add('active');
      canvasDiagram.style.display = 'block';
      blockDiagramUI.onResize();
      if (syncStudio && state.currentStudio !== 'simulink') {
        switchStudio('simulink', false);
      }
    } else if (mode === 'eda' || mode === 'pcb' || mode === 'pid' || mode === 'vle' || mode === 'tray') {
      canvasEda.style.display = 'block';
      const activeBtn =
        mode === 'eda'
          ? btnViewEda
          : mode === 'pcb'
            ? btnViewPcb
            : mode === 'pid'
              ? btnViewPid
              : mode === 'vle'
                ? btnViewVle
                : btnViewTray;
      if (activeBtn) activeBtn.classList.add('active');
      const targetSubMode = mode === 'tray' ? 'tray_profile' : mode;
      schematicLayoutUI.setMode(targetSubMode);
      schematicLayoutUI.onResize();

      if (syncStudio) {
        if ((mode === 'eda' || mode === 'pcb') && state.currentStudio !== 'eda') {
          switchStudio('eda', false);
        } else if ((mode === 'pid' || mode === 'vle' || mode === 'tray') && state.currentStudio !== 'oilgas') {
          switchStudio('oilgas', false);
        }
      }

      if (mode === 'pid') {
        canvasEda.style.display = 'none';
        _attachPidStudioToStage();
        _startPidDirtyPolling();
        try {
          _refreshDirtyTitle();
        } catch (_) {}
        if (typeof updateProjectHistoryUI === 'function') {
          try {
            void updateProjectHistoryUI();
          } catch (_) {}
        }
      }
    }
  }

  if (btnView3d) btnView3d.addEventListener('click', () => setViewMode('3d'));
  if (btnViewDiagram) btnViewDiagram.addEventListener('click', () => setViewMode('diagram'));
  if (btnViewEda) btnViewEda.addEventListener('click', () => setViewMode('eda'));
  if (btnViewPcb) btnViewPcb.addEventListener('click', () => setViewMode('pcb'));
  if (btnViewPid) btnViewPid.addEventListener('click', () => setViewMode('pid'));
  if (btnViewVle) btnViewVle.addEventListener('click', () => setViewMode('vle'));
  if (btnViewTray) btnViewTray.addEventListener('click', () => setViewMode('tray'));

  // Wire Direct Viewport Modeling Tools
  let activeGizmoMode = 'translate';
  let proceduralBossSequence = 0;
  let diagramBlockSeq = 0;

  function syncControlsGraphFromDiagram() {
    if (!blockDiagramUI || !Array.isArray(blockDiagramUI.blocks)) return;
    const graphObj = {
      blocks: blockDiagramUI.blocks.map((b) => ({
        id: b.id,
        type: b.type,
        name: b.name || b.id,
        x: b.x,
        y: b.y,
        w: b.w,
        h: b.h,
        params: { ...(b.params || {}) }
      })),
      connections: (Array.isArray(blockDiagramUI.wires) ? blockDiagramUI.wires : []).map((w) => ({
        fromBlock: w.from,
        toBlock: w.to,
        midOffsetX: w.midOffsetX,
        midOffsetY: w.midOffsetY
      }))
    };
    const serialized = JSON.stringify(graphObj, null, 2);
    state.controls.blockGraphJson = serialized;
    const modelInput = document.getElementById('simulink-model-json');
    if (modelInput) {
      if (modelInput.value !== serialized) {
        modelInput.value = serialized;
      }
      if (typeof modelInput.dispatchEvent === 'function' && typeof Event === 'function') {
        modelInput.dispatchEvent(new Event('omni:diagram-sync'));
      }
    }
    const modelStatus = document.getElementById('simulink-model-status');
    if (modelStatus) {
      modelStatus.textContent =
        graphObj.blocks.length > 0
          ? `Interactive diagram updated (${graphObj.blocks.length} blocks, ${graphObj.connections.length} wires). Time is interpreted in seconds.`
          : 'No caller-supplied block model is loaded. This editor accepts dimensionless signals only; simulation time is in seconds.';
    }
  }

  function addDiagramBlockInteractive() {
    if (!blockDiagramUI || typeof blockDiagramUI !== 'object') return false;
    if (!Array.isArray(blockDiagramUI.blocks)) blockDiagramUI.blocks = [];
    if (!Array.isArray(blockDiagramUI.wires)) blockDiagramUI.wires = [];
    const beforeSnap = captureModelHistorySnapshot();

    diagramBlockSeq += 1;
    const existingIds = new Set(blockDiagramUI.blocks.map((b) => b.id));
    while (existingIds.has(`blk_${diagramBlockSeq}`)) {
      diagramBlockSeq += 1;
    }
    const idx = blockDiagramUI.blocks.length;
    const blockTemplates = [
      { type: 'source_step', prefix: 'Step', params: { stepTime: 0, initialValue: 0, finalValue: 1 } },
      { type: 'gain', prefix: 'Gain', params: { k: 2 } },
      { type: 'pid', prefix: 'PID', params: { kp: 1.5, ki: 0.4, kd: 0.05, initialState: 0 } },
      { type: 'scope', prefix: 'Scope', params: {} }
    ];
    const tpl = blockTemplates[idx === 0 ? 0 : idx % blockTemplates.length];
    const id = `blk_${diagramBlockSeq}`;
    const isScope = tpl.type === 'scope';
    const newBlock = {
      id,
      type: tpl.type,
      name: `${tpl.prefix}_${diagramBlockSeq}`,
      x: 50 + (idx % 4) * 190,
      y: 100 + Math.floor(idx / 4) * 120,
      w: isScope ? 200 : 150,
      h: isScope ? 130 : 75,
      params: { ...tpl.params }
    };
    const prevBlock =
      blockDiagramUI.selectedBlock && existingIds.has(blockDiagramUI.selectedBlock.id)
        ? blockDiagramUI.selectedBlock
        : blockDiagramUI.blocks[blockDiagramUI.blocks.length - 1] || null;
    blockDiagramUI.blocks.push(newBlock);
    if (prevBlock && prevBlock.id !== newBlock.id) {
      blockDiagramUI.wires.push({ from: prevBlock.id, to: newBlock.id });
    }
    blockDiagramUI.selectedBlock = newBlock;
    state.selectedDiagramBlockId = newBlock.id;
    blockDiagramUI.simulationResult = null;
    blockDiagramUI.render?.();
    syncControlsGraphFromDiagram();
    pushModelUndoEntry(`Add block ${newBlock.name}`, beforeSnap);
    addAiMessage(`[Block Diagram] Added <strong>${newBlock.name}</strong> (${newBlock.type}).`);
    return newBlock;
  }

  function deleteSelectedDiagramBlockInteractive() {
    if (!blockDiagramUI || !Array.isArray(blockDiagramUI.blocks)) return false;
    const target = blockDiagramUI.selectedBlock;
    if (!target) {
      addAiMessage('[Block Diagram] Select a block on the diagram canvas before deleting.');
      return false;
    }
    const beforeSnap = captureModelHistorySnapshot();
    const targetId = target.id;
    blockDiagramUI.blocks = blockDiagramUI.blocks.filter((b) => b.id !== targetId);
    if (Array.isArray(blockDiagramUI.wires)) {
      blockDiagramUI.wires = blockDiagramUI.wires.filter((w) => w.from !== targetId && w.to !== targetId);
    }
    blockDiagramUI.selectedBlock = null;
    state.selectedDiagramBlockId = null;
    blockDiagramUI.simulationResult = null;
    blockDiagramUI.render?.();
    syncControlsGraphFromDiagram();
    pushModelUndoEntry(`Delete block ${target.name || targetId}`, beforeSnap);
    addAiMessage(`[Block Diagram] Deleted block <strong>${target.name || targetId}</strong>.`);
    return true;
  }

  if (btnToolSelect) {
    btnToolSelect.addEventListener('click', () => {
      btnToolSelect.classList.add('active');
      btnToolGizmo?.classList?.remove('active');
      switchInspectorTab('properties');
    });
  }

  if (btnToolGizmo) {
    btnToolGizmo.addEventListener('click', () => {
      if (state.activeViewMode !== '3d') setViewMode('3d');
      btnToolGizmo.classList.add('active');
      btnToolSelect?.classList?.remove('active');
      const modes = ['translate', 'rotate', 'scale'];
      const nextIdx = (modes.indexOf(activeGizmoMode) + 1) % modes.length;
      activeGizmoMode = modes[nextIdx];
      viewport3D.setGizmoMode(activeGizmoMode);
      btnToolGizmo.title = `3D Gizmo: ${activeGizmoMode.toUpperCase()}`;
      const label = btnToolGizmo.querySelector('.v-tool-label');
      if (label) label.textContent = activeGizmoMode.charAt(0).toUpperCase() + activeGizmoMode.slice(1);
    });
  }

  if (btnToolAddComp) {
    btnToolAddComp.addEventListener('click', () => {
      if (state.activeViewMode === '3d') {
        restorePreFeaSceneIfActive();
        if (viewport3D.currentMesh && typeof viewport3D.currentMesh === 'object') {
          const beforeSnap = captureModelHistorySnapshot();
          const geom = new THREE.CylinderGeometry(8, 8, 20, 16);
          const mat = new THREE.MeshStandardMaterial({
            color: 0x38bdf8,
            metalness: 0.8,
            roughness: 0.25
          });
          const part = new THREE.Mesh(geom, mat);
          proceduralBossSequence += 1;
          const bossName = `Component_Boss_${String(proceduralBossSequence).padStart(3, '0')}`;
          const featureId = `feat_boss_${proceduralBossSequence}`;
          const bossParams = { radius: 8, height: 20 };
          part.name = bossName;
          part.userData = {
            partName: bossName,
            materialName: 'Unspecified illustrative material',
            category: 'Precision Mechanical Feature',
            cadFeatureId: featureId,
            cadFeatureType: 'cylinder',
            featureParams: bossParams
          };
          part.position.set(0, 20, 0);
          viewport3D.currentMesh.add(part);
          state.cadFeatureList.push({
            id: featureId,
            name: bossName,
            type: 'cylinder',
            icon: 'cube',
            label: 'R=8 mm, H=20 mm',
            visible: true,
            suppressed: false,
            params: bossParams,
            mesh: part
          });
          state.selectedCadFeatureId = featureId;
          viewport3D.currentSolid = part;
          viewport3D.selectPart?.(part);
          renderFeatureTree();
          snapshotCadAuthoringForSwitch();
          pushModelUndoEntry(`Add ${bossName}`, beforeSnap);
        } else {
          addAiMessage('[CAD] Insert a solid first (Solid menu → Box/Cylinder/Sphere), then Add Part adds a boss.');
        }
      } else if (state.activeViewMode === 'diagram') {
        addDiagramBlockInteractive();
      } else if (schematicLayoutUI && ['eda', 'pcb', 'pid'].includes(state.activeViewMode)) {
        schematicLayoutUI.addComponent();
      } else {
        addAiMessage('[Add Component] Switch to 3D, Block Diagram, EDA, PCB, or P&ID mode to insert a component.');
      }
    });
  }

  if (btnToolDelete) {
    btnToolDelete.addEventListener('click', () => {
      if (state.activeViewMode === '3d') {
        restorePreFeaSceneIfActive();
        const beforeSnap = captureModelHistorySnapshot();
        const selectedPart = viewport3D?.selectedPart;
        const selectedFeatureId =
          selectedPart && typeof selectedPart === 'object'
            ? selectedPart.userData?.cadFeatureId || selectedPart.uuid
            : state.selectedCadFeatureId;
        viewport3D.deleteSelectedPart();
        if (selectedFeatureId && Array.isArray(state.cadFeatureList)) {
          state.cadFeatureList = state.cadFeatureList.filter(
            (item) => item.id !== selectedFeatureId && item.mesh !== selectedPart
          );
          if (state.selectedCadFeatureId === selectedFeatureId) {
            state.selectedCadFeatureId = state.cadFeatureList[0]?.id || null;
          }
          renderFeatureTree();
          snapshotCadAuthoringForSwitch();
          pushModelUndoEntry(`Delete ${selectedFeatureId}`, beforeSnap);
        }
      } else if (state.activeViewMode === 'diagram') {
        deleteSelectedDiagramBlockInteractive();
      } else if (schematicLayoutUI && ['eda', 'pcb', 'pid'].includes(state.activeViewMode)) {
        if (_pidStageOwnsKeys()) {
          let pidInst = null;
          try {
            const pidCandidates = [
              typeof window !== 'undefined' ? window.pidStudioInstance : null,
              typeof window !== 'undefined' ? window.pidStudio : null,
              _getPidStudioSafe()
            ];
            pidInst =
              pidCandidates.find((cand) => cand && typeof cand._deleteSelectedDocSelection === 'function') || null;
          } catch (_) {}
          if (pidInst) {
            pidInst._deleteSelectedDocSelection();
            return;
          }
        }
        schematicLayoutUI.deleteSelected();
      }
    });
  }

  // --- Live Interactive Object Property Grid ---
  function renderPropertyGrid(props, is3D = true) {
    selectedEntityData = props;
    isSelectedEntity3D = is3D;

    if (!props) {
      if (propertyGridEmpty) propertyGridEmpty.style.display = 'block';
      if (propertyGridContent) {
        propertyGridContent.style.display = 'none';
        propertyGridContent.replaceChildren();
      }
      return;
    }

    if (propertyGridEmpty) propertyGridEmpty.style.display = 'none';
    if (!propertyGridContent) return;

    propertyGridContent.style.display = 'block';
    switchInspectorTab('properties');

    const propertyGridElements = window.OmniPropertyGridView?.createPropertyGridElements(document, props, is3D) || [];
    propertyGridContent.replaceChildren(...propertyGridElements);

    // Attach editable CAD feature parameters when selected entity corresponds to a feature entry
    const featureMatch =
      is3D && Array.isArray(state.cadFeatureList)
        ? state.cadFeatureList.find(
            (item) =>
              item.id === (props.cadFeatureId || props.userData?.cadFeatureId || props.id) ||
              (item.mesh && props.id && item.mesh.uuid === props.id)
          )
        : null;
    if (featureMatch && featureMatch.params && typeof featureMatch.params === 'object') {
      const paramEntries = Object.entries(featureMatch.params).filter(
        ([, val]) => typeof val === 'number' || typeof val === 'string'
      );
      if (paramEntries.length > 0 && typeof document.createElement === 'function') {
        const paramSection = document.createElement('div');
        paramSection.id = 'prop-feature-params-section';
        paramSection.className = 'prop-section';
        const titleEl = document.createElement('div');
        titleEl.className = 'prop-section-title';
        titleEl.textContent = `Feature Parameters (${featureMatch.type})`;
        paramSection.appendChild(titleEl);

        const paramLabels = {
          width: 'Width (mm)',
          height: 'Height (mm)',
          depth: 'Depth (mm)',
          radius: 'Radius (mm)',
          outerRadius: 'Outer Radius (mm)',
          bottomRadius: 'Base Radius (mm)',
          topRadius: 'Top Radius (mm)',
          wallThickness: 'Shell Wall (mm)',
          distance: 'Chamfer Dist (mm)',
          draftAngleDeg: 'Draft Angle (deg)',
          angleDeg: 'Revolve Angle (deg)',
          segments: 'Segments',
          tubeRadius: 'Tube Radius (mm)',
          pathSpan: 'Path Span (mm)',
          toolRadius: 'Tool Radius (mm)',
          count: 'Instance Count',
          spacingMm: 'Spacing (mm)',
          operation: 'CSG Operation',
          mode: 'Pattern Mode'
        };

        for (const [key, val] of paramEntries) {
          const row = document.createElement('div');
          row.className = 'prop-grid-row';
          const lbl = document.createElement('label');
          const inputId = `prop-feature-param-${key}`;
          lbl.setAttribute?.('for', inputId);
          lbl.textContent = paramLabels[key] || key;
          row.appendChild(lbl);

          let ctrl;
          if (key === 'operation' || key === 'mode') {
            ctrl = document.createElement('select');
            ctrl.className = 'select-input';
            const opts = key === 'operation' ? ['booleanCut', 'booleanFuse', 'booleanCommon'] : ['linear', 'circular'];
            for (const optVal of opts) {
              const opt = document.createElement('option');
              opt.value = optVal;
              opt.textContent = optVal;
              if (optVal === val) opt.selected = true;
              ctrl.appendChild(opt);
            }
          } else {
            ctrl = document.createElement('input');
            ctrl.type = typeof val === 'number' ? 'number' : 'text';
            ctrl.className = 'prop-input';
            ctrl.value = String(val);
            if (typeof val === 'number') {
              ctrl.step = key === 'count' || key === 'segments' ? '1' : '0.5';
              ctrl.min = key === 'draftAngleDeg' ? '-45' : key === 'count' ? '1' : '0.1';
            }
          }
          ctrl.id = inputId;
          const onParamUpdate = () => {
            const beforeSnap = captureModelHistorySnapshot();
            if (typeof val === 'number') {
              const num = Number(ctrl.value);
              const minAllowed = key === 'draftAngleDeg' ? -45 : 0.1;
              if (!Number.isFinite(num) || num < minAllowed) return;
              featureMatch.params[key] = key === 'count' || key === 'segments' ? Math.max(2, Math.round(num)) : num;
            } else {
              featureMatch.params[key] = ctrl.value;
            }
            if (typeof rebuildCadFeatureMesh === 'function') {
              rebuildCadFeatureMesh(featureMatch);
            }
            renderFeatureTree();
            snapshotCadAuthoringForSwitch();
            pushModelUndoEntry(`Edit ${featureMatch.name}.${key}`, beforeSnap);
          };
          ctrl.addEventListener('change', onParamUpdate);
          if (ctrl.tagName === 'INPUT') {
            ctrl.addEventListener('input', onParamUpdate);
          }
          row.appendChild(ctrl);
          paramSection.appendChild(row);
        }

        const actionsSection = propertyGridContent.querySelector?.('.prop-actions-section');
        if (actionsSection && typeof propertyGridContent.insertBefore === 'function') {
          propertyGridContent.insertBefore(paramSection, actionsSection);
        } else {
          propertyGridContent.appendChild(paramSection);
        }
      }
    }

    if (window.OmniIcons) {
      window.OmniIcons.hydrateAll(propertyGridContent);
    }

    // Attach Two-Way Live Binding Handlers
    const inX = document.getElementById('prop-input-pos-x');
    const inY = document.getElementById('prop-input-pos-y');
    const inZ = document.getElementById('prop-input-pos-z');
    const inMaterialLabel = document.getElementById('prop-input-material-label');
    const inW = document.getElementById('prop-input-w');
    const inH = document.getElementById('prop-input-h');
    const inDelay = document.getElementById('prop-input-delay');
    const inNet = document.getElementById('prop-input-net');
    const inTemp = document.getElementById('prop-input-temp');
    const inPress = document.getElementById('prop-input-press');
    const btnApply = document.getElementById('btn-prop-apply');
    const btnDelete = document.getElementById('btn-prop-delete');

    function applyLiveChanges() {
      const readOptionalNumberInput = window.OmniPropertyGridView.readOptionalNumberInput;
      if (is3D) {
        const position = {};
        for (const [axis, input] of Object.entries({ x: inX, y: inY, z: inZ })) {
          const value = readOptionalNumberInput(input);
          if (value !== null) position[axis] = value;
        }
        const changes = {};
        if (Object.keys(position).length > 0) changes.position = position;
        if (inMaterialLabel) changes.materialName = inMaterialLabel.value;
        viewport3D.updateSelectedPart(changes);
      } else {
        const changes = {
          delay: inDelay?.value,
          net: inNet?.value,
          temp: inTemp?.value,
          press: inPress?.value
        };
        for (const [key, input] of Object.entries({ x: inX, y: inY, w: inW, h: inH })) {
          let value = readOptionalNumberInput(input);
          if (value !== null && (key === 'w' || key === 'h') && value <= 0) value = null;
          if (value !== null) changes[key] = value;
        }
        schematicLayoutUI.updateSelectedEntity(changes);
      }
    }

    [inX, inY, inZ, inMaterialLabel, inW, inH, inDelay, inNet, inTemp, inPress].forEach((input) => {
      if (input) {
        input.addEventListener('input', applyLiveChanges);
        input.addEventListener('change', applyLiveChanges);
      }
    });

    propertyGridContent.querySelectorAll('.prop-step-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const axis = btn.dataset.axis;
        const dir = Number(btn.dataset.dir);
        if (!Number.isFinite(dir)) return;
        const targetInput = axis === 'x' ? inX : axis === 'y' ? inY : inZ;
        if (targetInput) {
          const value = window.OmniPropertyGridView.readOptionalNumberInput(targetInput);
          if (value === null) return;
          targetInput.value = (value + dir).toFixed(1);
          applyLiveChanges();
        }
      });
    });

    if (btnApply) {
      btnApply.addEventListener('click', applyLiveChanges);
    }

    if (btnDelete) {
      btnDelete.addEventListener('click', () => {
        if (is3D) {
          const beforeSnap = captureModelHistorySnapshot();
          const selectedPart = viewport3D?.selectedPart;
          const deletedId =
            selectedPart && typeof selectedPart === 'object'
              ? selectedPart.userData?.cadFeatureId || selectedPart.uuid
              : state.selectedCadFeatureId;
          viewport3D.deleteSelectedPart();
          if (deletedId && Array.isArray(state.cadFeatureList)) {
            state.cadFeatureList = state.cadFeatureList.filter(
              (item) => item.id !== deletedId && item.mesh !== selectedPart
            );
            if (state.selectedCadFeatureId === deletedId) {
              state.selectedCadFeatureId = state.cadFeatureList[0]?.id || null;
            }
            renderFeatureTree();
            snapshotCadAuthoringForSwitch();
            pushModelUndoEntry(`Delete ${deletedId}`, beforeSnap);
          }
        } else {
          if (_pidStageOwnsKeys()) {
            let pidInst = null;
            try {
              const pidCandidates = [
                typeof window !== 'undefined' ? window.pidStudioInstance : null,
                typeof window !== 'undefined' ? window.pidStudio : null,
                _getPidStudioSafe()
              ];
              pidInst =
                pidCandidates.find((cand) => cand && typeof cand._deleteSelectedDocSelection === 'function') || null;
            } catch (_) {}
            if (pidInst) {
              pidInst._deleteSelectedDocSelection();
              return;
            }
          }
          schematicLayoutUI.deleteSelected();
        }
      });
    }

    const btnInspectWbs = document.getElementById('btn-inspect-wbs-entity');
    if (btnInspectWbs) {
      btnInspectWbs.addEventListener('click', () => {
        if (typeof openNasaWbsModal === 'function') {
          openNasaWbsModal();
        } else if (typeof window.openNasaWbsModal === 'function') {
          window.openNasaWbsModal();
        }
      });
    }
  }

  function syncPropertyGridInputs(props, is3D = true) {
    if (!props || !selectedEntityData) return;
    const inX = document.getElementById('prop-input-pos-x');
    const inY = document.getElementById('prop-input-pos-y');
    const inZ = document.getElementById('prop-input-pos-z');

    if (is3D && props.position) {
      if (inX && document.activeElement !== inX) inX.value = props.position.x;
      if (inY && document.activeElement !== inY) inY.value = props.position.y;
      if (inZ && document.activeElement !== inZ) inZ.value = props.position.z;
    } else if (!is3D) {
      if (inX && document.activeElement !== inX) inX.value = props.x;
      if (inY && document.activeElement !== inY) inY.value = props.y;
    }
  }

  // Connect callbacks
  viewport3D.onSelectPart = (props) => renderPropertyGrid(props, true);
  viewport3D.onPartTransform = (props) => syncPropertyGridInputs(props, true);
  viewport3D.onPartTransformEnd = (props) => syncPropertyGridInputs(props, true);

  schematicLayoutUI.onSelect = (entity) => renderPropertyGrid(entity ? entity.data : null, false);
  schematicLayoutUI.onEntityChange = (entity) => syncPropertyGridInputs(entity ? entity.data : null, false);
  blockDiagramUI.onSelect = (block) => {
    state.selectedDiagramBlockId = block?.id || null;
  };
  blockDiagramUI.onModelChange = () => {
    if (state.activeViewMode === 'diagram') {
      // The previous serialized graph is still in state here; capture it before
      // syncing so move/resize/wire edits participate in the existing undo stack.
      const beforeSnap = captureModelHistorySnapshot();
      syncControlsGraphFromDiagram();
      pushModelUndoEntry('Adjust block diagram', beforeSnap);
    }
  };

  // Studio Switcher Event Binding with WAI-ARIA keyboard navigation
  studioButtons.forEach((btn, index) => {
    btn.addEventListener('click', () => {
      const studio = btn.dataset.studio;
      switchStudio(studio);
    });
    btn.addEventListener('keydown', (e) => {
      let targetIndex = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        targetIndex = (index + 1) % studioButtons.length;
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        targetIndex = (index - 1 + studioButtons.length) % studioButtons.length;
      }
      if (targetIndex !== null) {
        e.preventDefault();
        studioButtons[targetIndex].focus();
        switchStudio(studioButtons[targetIndex].dataset.studio);
      }
    });
  });

  // Frame the freshly rendered model in the viewport (next frame, after the
  // render loop has updated world matrices). Cosmetic only: never throws.
  function frameViewportToModel() {
    try {
      const vp = viewport3D;
      if (!vp || typeof vp.resetCamera !== 'function') return;
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          try {
            vp.resetCamera();
          } catch (_) {}
        });
      } else {
        vp.resetCamera();
      }
    } catch (_) {}
  }

  function switchStudio(studio, syncView = true, options = {}) {
    if (!STUDIO_IDS.includes(studio)) return;
    _hideStartOverlay();
    const prevStudio = state.currentStudio;
    if (prevStudio === 'eda' && studio !== 'eda') {
      const txtEl = document.getElementById('txt-verilog');
      if (txtEl) savedTxtVerilogDraft = txtEl.value || '';
      if (activeEdaStudioInstance) {
        cachedEdaStudioState = {
          preset: activeEdaStudioInstance.selectedPreset,
          verilogSource: activeEdaStudioInstance._verilogSource,
          clockPeriodNs: activeEdaStudioInstance.clockPeriodNs,
          foundryNode: activeEdaStudioInstance.foundryNode,
          drcRules: activeEdaStudioInstance.drcRules ? { ...activeEdaStudioInstance.drcRules } : null,
          lastSynthesis: activeEdaStudioInstance.lastSynthesis || null,
          lastSignoff: activeEdaStudioInstance.lastSignoff || null,
          lastLayout: activeEdaStudioInstance.lastLayout || null,
          lastDrc: activeEdaStudioInstance.lastDrc || null,
          lastMcmm: activeEdaStudioInstance.lastMcmm || null,
          lastPex: activeEdaStudioInstance.lastPex || null,
          lastSignalIntegrity: activeEdaStudioInstance.lastSignalIntegrity || null,
          lastPowerIntegrity: activeEdaStudioInstance.lastPowerIntegrity || null,
          lastGdsii: activeEdaStudioInstance.lastGdsii || null,
          last3D: activeEdaStudioInstance.last3D || null,
          lastStatus: activeEdaStudioInstance.lastStatus || 'Ready'
        };
        activeEdaStudioInstance.destroy?.();
        activeEdaStudioInstance = null;
      }
    } else if (prevStudio === 'eda' && studio === 'eda' && activeEdaStudioInstance) {
      activeEdaStudioInstance.destroy?.();
      activeEdaStudioInstance = null;
    }

    if (prevStudio && stashedPreFeaScene && prevStudio === stashedPreFeaScene.studio) {
      restorePreFeaSceneIfActive();
    }
    if (prevStudio === 'universal_cad' && !options.reset) {
      snapshotCadAuthoringForSwitch();
    }
    if (studio !== prevStudio) {
      if (selectedEntityData && typeof renderPropertyGrid === 'function') {
        renderPropertyGrid(null);
      }
      restorePreFeaSceneIfActive({ discardOnly: true });
      viewport3D?.pauseTransient?.();
      window.omniStorytelling?.pauseTour?.();
      document.getElementById('btn-storytelling-play')?.classList?.remove('active');
      const anatomyOverlay = document.getElementById('anatomy-card-overlay');
      if (anatomyOverlay) anatomyOverlay.style.display = 'none';
      document.getElementById('btn-anatomy-card')?.classList?.remove('active');
      if (viewport3D?.isMeasuring && !['consumer', 'aerospace', 'oilgas', 'universal_cad'].includes(studio)) {
        viewport3D.toggleMeasureTool?.(false);
        syncMeasureButtons(false);
      }
    }

    if (studio !== 'universal_cad' && interactiveFacePickEnabled) {
      setInteractiveFacePickEnabled(false, 'Interactive Face-Pick FEA disabled outside Parametric CAD Studio.');
    }
    state.currentStudio = studio;
    if (['consumer', 'aerospace', 'oilgas', 'universal_cad'].includes(studio)) {
      lastActive3DStudio = studio;
    }
    studioButtons.forEach((b) => {
      const isActive = b.dataset.studio === studio;
      b.classList.toggle('active', isActive);
      b.setAttribute('aria-selected', isActive ? 'true' : 'false');
      b.tabIndex = isActive ? 0 : -1;
    });

    // Reorder left sidebar sample catalog for active studio & sync activity rail studio state
    renderSampleCatalog();
    const studioRailMap = {
      universal_cad: 'act-model',
      consumer: 'act-model',
      simulink: 'act-System',
      aerospace: 'act-Flight',
      oilgas: 'act-Plant'
    };
    const mappedRailId = studioRailMap[studio] || null;
    [
      'act-model',
      'act-sketch',
      'act-assembly',
      'act-cae',
      'act-cam',
      'act-drawing',
      'act-System',
      'act-Flight',
      'act-Plant'
    ].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.classList.toggle('active-studio', id === mappedRailId);
        if (studio !== prevStudio) {
          el.classList.remove('active');
        }
      }
    });

    // Update 3D scene & Inspector (default to Studio Solvers tab)
    switchInspectorTab('solvers');
    let restoredCadAuthoring = false;
    let renderedFresh3d = false;
    if (studio === 'consumer') {
      inspectorTitle.textContent = 'Consumer Electronics Studio';
      if (syncView) setViewMode('3d', false);
      // No auto-render on studio switch: existing viewport geometry persists.
      lastRendered3DStudio = 'consumer';
      renderConsumerInspector();
    } else if (studio === 'eda') {
      inspectorTitle.textContent = 'Semiconductor & EDA Studio';
      if (syncView) {
        setViewMode('eda', false);
        schematicLayoutUI.setMode('eda');
      }
      renderEdaInspector();
    } else if (studio === 'aerospace') {
      inspectorTitle.textContent = 'Experimental Aerospace Visualization Studio';
      if (syncView) setViewMode('3d', false);
      ensureSpaceshipMissionStudio();
      // No auto-render on studio switch: existing viewport geometry persists.
      lastRendered3DStudio = 'aerospace';
      renderAerospaceInspector();
    } else if (studio === 'oilgas') {
      inspectorTitle.textContent = 'Oil & Gas Process Studio';
      if (syncView) {
        setViewMode('3d', false);
      }
      if (syncView || state.activeViewMode === '3d') {
        lastRendered3DStudio = 'oilgas';
      }
      renderOilGasInspector();
    } else if (studio === 'simulink') {
      inspectorTitle.textContent = 'Block Diagram and Controls Studio';
      if (syncView) setViewMode('diagram', false);
      renderSimulinkInspector();
    } else if (studio === 'universal_cad') {
      inspectorTitle.textContent = 'Parametric CAD Studio';
      if (syncView) setViewMode('3d', false);
      if (options.reset) {
        state.savedCadAuthoringSnapshot = null;
      } else {
        restoredCadAuthoring = restoreCadAuthoringIfSaved();
      }
      // No auto-render on studio switch: restored authoring (if any) or the
      // existing viewport geometry persists; otherwise the viewport stays empty.
      lastRendered3DStudio = 'universal_cad';
      renderCadInspector();
    }

    if (renderedFresh3d) {
      viewport3D.viewMode = 'shaded';
      viewport3D.wireframeMode = false;
      syncRenderStyleButtons('shaded');
      frameViewportToModel();
    }

    if (!renderedFresh3d && !restoredCadAuthoring && state.activeViewMode === '3d') {
      const viewportStats = document.getElementById('viewport-stats');
      if (viewportStats) {
        viewportStats.textContent =
          'Empty viewport — geometry persists across studios; add features or load a Reference Template (optional).';
      }
    }

    if (window.OmniIcons && inspectorContainer) {
      window.OmniIcons.hydrateAll(inspectorContainer);
    }

    if (typeof syncCadFeatureListFromViewport === 'function') {
      syncCadFeatureListFromViewport({
        reset:
          studio === 'aerospace' ||
          studio === 'consumer' ||
          (studio === 'oilgas' && (syncView || state.activeViewMode === '3d')) ||
          (studio === 'universal_cad' && !restoredCadAuthoring)
      });
    } else if (typeof renderFeatureTree === 'function') {
      renderFeatureTree();
    }

    // Update Contextual Studio Ribbon Filter
    const ribbon = document.querySelector('.engineering-ribbon');
    if (ribbon) {
      ribbon.classList.remove(
        'filter-consumer',
        'filter-eda',
        'filter-aerospace',
        'filter-oilgas',
        'filter-simulink',
        'filter-universal_cad'
      );
      ribbon.classList.add(`filter-${studio}`);
    }
    const studioToolsMenu = document.getElementById('tools-menu');
    if (studioToolsMenu) {
      studioToolsMenu.classList.remove(
        'filter-consumer',
        'filter-eda',
        'filter-aerospace',
        'filter-oilgas',
        'filter-simulink',
        'filter-universal_cad'
      );
      studioToolsMenu.classList.add(`filter-${studio}`);
    }
  }

  // --- Dynamic Inspector Panels (Full Manual Editing Support) ---

  // Async request sequence guards for inspector and modal actions
  let opticsTelemetrySeq = 0;
  let massPropsSeq = 0;
  let dropTestSeq = 0;
  let edaSynthSeq = 0;
  let edaDrcSeq = 0;
  let nrtlRequestSeq = 0;
  let simulinkRunSeq = 0;
  let csgRequestSeq = 0;
  let verilogModalSeq = 0;
  let hpcTelemetrySeq = 0;
  let hpcSubmitSeq = 0;
  let reportReqSeq = 0;
  let bodeReqSeq = 0;
  let draftingReqSeq = 0;

  // Optical estimates run only through IPC with explicit form inputs.
  async function calculateOptics(inputs) {
    if (!window.omniEngAPI?.solveOptics) throw new Error('Optical calculation service is unavailable.');
    const result = await window.omniEngAPI.solveOptics(inputs);
    if (result?.success) {
      recordSessionSolve({
        domain: 'optics',
        name: 'skew_ray_trace',
        units: 'µm (spot radial rms)',
        input: inputs
      });
    }
    return result;
  }

  function renderConsumerInspector() {
    const isLens = state.manualParams.lensSubTab === 'lens';
    const boundedUiNumber = (value, minimum, maximum, fallback) =>
      typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum ? value : fallback;
    const lensFStopOptions = [1.4, 2, 2.8, 4, 5.6, 8, 11, 16];
    const lensFStop = lensFStopOptions.includes(state.manualParams.lensFStop) ? state.manualParams.lensFStop : 1.4;
    const lensCutawayDeg = boundedUiNumber(state.manualParams.lensCutawayDeg, 0, 180, 90);
    const lensExplodePercent = boundedUiNumber(state.manualParams.lensExplodePercent, 0, 100, 0);
    const lensSubjectDist = boundedUiNumber(state.manualParams.lensSubjectDist, 0.5, 15, 2);
    const lensShowRays = typeof state.manualParams.lensShowRays === 'boolean' ? state.manualParams.lensShowRays : true;
    const cadWidth = boundedUiNumber(state.manualParams.cadWidth, 60, 90, 75);
    const cadHeight = boundedUiNumber(state.manualParams.cadHeight, 6.5, 12, 8.2);
    const dropHeight = boundedUiNumber(state.manualParams.dropHeight, 0.5, 2.5, null);
    const phoneMassKg = boundedUiNumber(state.manualParams.phoneMassKg, 0.000001, 1000000, null);
    const impactAngle = ['corner', 'edge', 'face'].includes(state.manualParams.impactAngle)
      ? state.manualParams.impactAngle
      : '';
    const impactAnimationDurationMs = boundedUiNumber(
      state.manualParams.impactAnimationDurationMs,
      0.001,
      1000000,
      null
    );
    const impactAnimationStepCount =
      Number.isInteger(state.manualParams.impactAnimationStepCount) &&
      state.manualParams.impactAnimationStepCount >= 1 &&
      state.manualParams.impactAnimationStepCount <= 10000
        ? state.manualParams.impactAnimationStepCount
        : null;

    // Sub-tab switcher header
    let html = `
      <div style="display: flex; gap: 6px; margin-bottom: 12px; border-bottom: 1px solid var(--border-subtle); padding-bottom: 8px;">
        <button id="subtab-phone" class="ribbon-btn ${!isLens ? 'active' : ''}" style="flex: 1; padding: 6px 4px; font-size: 11px; display: inline-flex; align-items: center; justify-content: center; gap: 6px;"><span class="icon-slot" data-omni-icon="smartphone"></span> Smartphone CAD</button>
        <button id="subtab-lens" class="ribbon-btn ${isLens ? 'active' : ''}" style="flex: 1; padding: 6px 4px; font-size: 11px; display: inline-flex; align-items: center; justify-content: center; gap: 6px;"><span class="icon-slot" data-omni-icon="cameraLens"></span> 50mm f/1.8 Optical Assembly</button>
      </div>
    `;

    if (isLens) {
      // --- Illustrative camera-lens visualization ---
      html += `
        <div class="param-group">
          <div class="param-group-title">
            <span style="display: flex; align-items: center; gap: 6px;"><span class="icon-slot" data-omni-icon="cameraLens"></span> Illustrative 50mm Lens Cutaway</span>
            <span class="tag">Sample geometry only</span>
          </div>

          <div class="param-row">
            <div class="param-label-row">
              <span>Aperture f-Stop (9-Blade Dynamic Iris):</span>
              <span class="param-val" id="val-lens-fstop" style="color: var(--accent-cyan); font-weight:700;">f/${lensFStop}</span>
            </div>
            <select class="select-input" id="select-lens-fstop">
              <option value="1.4" ${lensFStop === 1.4 ? 'selected' : ''}>f/1.4 (Max Aperture / 35.7mm Pupil)</option>
              <option value="2.0" ${lensFStop === 2.0 ? 'selected' : ''}>f/2.0 (25.0mm Pupil)</option>
              <option value="2.8" ${lensFStop === 2.8 ? 'selected' : ''}>f/2.8 (17.9mm Pupil)</option>
              <option value="4.0" ${lensFStop === 4.0 ? 'selected' : ''}>f/4.0 (12.5mm Pupil)</option>
              <option value="5.6" ${lensFStop === 5.6 ? 'selected' : ''}>f/5.6 (Sweet Spot Sharpness)</option>
              <option value="8.0" ${lensFStop === 8.0 ? 'selected' : ''}>f/8.0 (Deep Landscape Sharpness)</option>
              <option value="11.0" ${lensFStop === 11.0 ? 'selected' : ''}>f/11 (Deep Focus)</option>
              <option value="16.0" ${lensFStop === 16.0 ? 'selected' : ''}>f/16 (Min Aperture / 3.1mm Pupil)</option>
            </select>
          </div>

          <div class="param-row">
            <div class="param-label-row">
              <span>Barrel 3D Cutaway Angle:</span>
              <span class="param-val" id="val-lens-cutaway">${lensCutawayDeg}° (${lensCutawayDeg === 90 ? 'Quadrant View' : lensCutawayDeg === 180 ? 'Half-Section' : lensCutawayDeg === 0 ? 'Sealed' : 'Custom'})</span>
            </div>
            <input type="range" class="slider-input" min="0" max="180" step="5" value="${lensCutawayDeg}" id="slider-lens-cutaway">
          </div>

          <div class="param-row">
            <div class="param-label-row">
              <span>Optical Axis Explode:</span>
              <span class="param-val" id="val-lens-explode">${lensExplodePercent}%</span>
            </div>
            <input type="range" class="slider-input" min="0" max="100" step="1" value="${lensExplodePercent}" id="slider-lens-explode">
          </div>

          <div class="param-row">
            <div class="param-label-row">
              <span>Subject Focus Distance:</span>
              <span class="param-val" id="val-lens-dist">${lensSubjectDist} m</span>
            </div>
            <input type="range" class="slider-input" min="0.5" max="15.0" step="0.1" value="${lensSubjectDist}" id="slider-lens-dist">
          </div>

          <div class="param-row">
            <label style="display: flex; align-items: center; gap: 8px; font-size: 11px; color: var(--text-muted); cursor: pointer;">
              <input type="checkbox" id="chk-lens-rays" ${lensShowRays ? 'checked' : ''}>
              <span>Trace Paraxial Light Rays (Pupil to Sensor Plane)</span>
            </label>
          </div>

        </div>

        <div class="param-group">
          <div class="param-group-title">
            <span style="display: flex; align-items: center; gap: 6px;"><span class="icon-slot" data-omni-icon="optics"></span> Experimental Scalar Estimate</span>
            <span class="tag">All inputs required</span>
          </div>
          <div style="font-size: 10px; color: var(--text-muted); margin-bottom: 8px;">These values are independent of the illustrative lens cutaway. No optical prescription or image-quality trace is calculated.</div>
          <div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px;">
            <label style="font-size: 10px;">Focal length (mm)<input class="text-input" id="input-lens-estimate-focal-length" type="number" min="0" step="any" required value="" style="display:block;width:100%;margin-top:3px;"></label>
            <label style="font-size: 10px;">F-number<input class="text-input" id="input-lens-estimate-f-number" type="number" min="0" step="any" required value="" style="display:block;width:100%;margin-top:3px;"></label>
            <label style="font-size: 10px;">Subject distance (m)<input class="text-input" id="input-lens-estimate-distance" type="number" min="0" step="any" required value="" style="display:block;width:100%;margin-top:3px;"></label>
            <label style="font-size: 10px;">Wavelength (nm)<input class="text-input" id="input-lens-estimate-wavelength" type="number" min="0" step="any" required value="" style="display:block;width:100%;margin-top:3px;"></label>
            <label style="font-size: 10px;">Circle of confusion (mm)<input class="text-input" id="input-lens-estimate-coc" type="number" min="0" step="any" required value="" style="display:block;width:100%;margin-top:3px;"></label>
          </div>
          <button class="btn-primary" id="btn-run-optics" style="margin-top: 10px;">
            <span>Run scalar estimate</span>
          </button>
          <div id="lens-optics-telemetry"></div>
        </div>

        <div class="param-group">
          <div class="param-group-title">
            <span style="display: flex; align-items: center; gap: 6px;"><span class="icon-slot" data-omni-icon="lensElement"></span> Double-Gauss 8-Element Lens Prescription</span>
            <span class="tag">Double-Gauss Optical Prescription</span>
          </div>
          <div style="font-size:10px;color:var(--text-muted);margin-bottom:6px;">Glass labels and values are illustrative; this is not a sourced prescription or materials catalog.</div>
          <div style="max-height: 155px; overflow-y: auto; font-size: 10px; font-family: var(--font-mono); border: 1px solid var(--border-subtle); border-radius: 4px; padding: 6px; background: var(--surface-0);">
            <table style="width: 100%; border-collapse: collapse; text-align: left;">
              <thead>
                <tr style="color: var(--text-dim); border-bottom: 1px solid var(--border-subtle);">
                  <th style="padding: 2px;">Grp</th>
                  <th style="padding: 2px;">Elem</th>
                  <th style="padding: 2px;">Glass</th>
                  <th style="padding: 2px;">nd</th>
                  <th style="padding: 2px;">Vd</th>
                </tr>
              </thead>
              <tbody>
                <tr><td style="color:var(--accent-cyan);">G1</td><td>E1 (Asph)</td><td>Glass A</td><td>1.517</td><td>64.2</td></tr>
                <tr><td style="color:var(--accent-cyan);">G2</td><td>E2</td><td>Glass B</td><td>1.785</td><td>25.8</td></tr>
                <tr><td style="color:var(--accent-cyan);">G3</td><td>E3</td><td>Glass A</td><td>1.517</td><td>64.2</td></tr>
                <tr><td style="color:var(--accent-cyan);">G3</td><td>E4</td><td>Glass B</td><td>1.785</td><td>25.8</td></tr>
                <tr style="background: rgba(245, 158, 11, 0.12); color: var(--accent-amber); font-weight:700;"><td colspan="5" style="padding: 2px;"><span class="icon-slot" data-omni-icon="aperture"></span> 9-Blade Dynamic Iris Diaphragm</td></tr>
                <tr><td style="color:var(--accent-green);">G4</td><td>E5 (ED)</td><td>Glass C</td><td>1.434</td><td>95.3</td></tr>
                <tr><td style="color:var(--accent-green);">G5</td><td>E6</td><td>Glass A</td><td>1.517</td><td>64.2</td></tr>
                <tr><td style="color:var(--accent-green);">G6</td><td>E7</td><td>Glass B</td><td>1.785</td><td>25.8</td></tr>
                <tr><td style="color:var(--accent-green);">G6</td><td>E8</td><td>Glass A</td><td>1.517</td><td>64.2</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else {
      // --- Parametric handset packaging CAD, experimental impact estimate, thermal model ---
      html += `
        <div class="param-group">
          <div class="param-group-title">
            <span style="display: flex; align-items: center; gap: 6px;"><span class="icon-slot" data-omni-icon="smartphone"></span> Phone Packaging CAD</span>
            <span class="tag">Experimental example</span>
          </div>
          <div class="param-row">
            <div class="param-label-row">
              <span>Chassis Width:</span>
              <span class="param-val" id="val-cad-w">${cadWidth} mm</span>
            </div>
            <input type="range" class="slider-input" min="60" max="90" step="1" value="${cadWidth}" id="slider-cad-w">
          </div>
          <div class="param-row">
            <div class="param-label-row">
              <span>Chassis Thickness:</span>
              <span class="param-val" id="val-cad-h">${cadHeight} mm</span>
            </div>
            <input type="range" class="slider-input" min="6.5" max="12.0" step="0.1" value="${cadHeight}" id="slider-cad-h">
          </div>
          <div class="param-row">
            <label class="param-label-row" for="input-cad-depth-mm">Cuboid length (mm)</label>
            <input class="text-input" id="input-cad-depth-mm" type="number" min="0.001" step="any" required>
          </div>
          <div class="param-row">
            <label class="param-label-row" for="input-mass-density">Caller-supplied effective density (kg/m³)</label>
            <input class="text-input" id="input-mass-density" type="number" min="0.000001" step="any" required>
          </div>
          <div class="param-row">
            <label class="param-label-row" for="input-mass-density-source">Density source</label>
            <input class="text-input" id="input-mass-density-source" type="text" maxlength="1000" required placeholder="Enter a measurement, datasheet, or other source">
          </div>
          <div class="status-indicator status-warn">No reviewed material catalog is bundled. The calculation below uses only your supplied density and treats the visible dimensions as a homogeneous solid cuboid; it does not identify or qualify a material.</div>
          <button class="btn-primary" id="btn-calculate-mass-properties" type="button">Calculate cuboid mass properties</button>
          <div class="status-indicator status-warn" id="mass-properties-result" role="status" aria-live="polite">Enter a positive density and its source, then calculate.</div>
        </div>

        <div class="param-group">
          <div class="param-group-title">
            <span style="display: flex; align-items: center; gap: 6px;"><span class="icon-slot" data-omni-icon="dropTest"></span> Experimental Impact Estimate</span>
            <span class="tag">Example assumptions only</span>
          </div>
          <div class="param-row">
            <div class="param-label-row">
              <span>Drop Height:</span>
              <span class="param-val" id="val-drop-h">${dropHeight === null ? 'Required' : `${dropHeight} m`}</span>
            </div>
            <input class="text-input" id="slider-drop-h" type="number" min="0.5" max="2.5" step="0.1" required value="${dropHeight ?? ''}" aria-describedby="drop-height-help">
            <div id="drop-height-help" style="font-size: 10px; color: var(--text-muted);">Enter the drop height in meters. No height is assumed.</div>
          </div>
          <div class="param-row">
            <div class="param-label-row">
              <span>Impact Orientation:</span>
            </div>
            <select class="select-input" id="select-drop-angle" required>
              <option value="" disabled ${impactAngle === '' ? 'selected' : ''}>Choose an orientation</option>
              <option value="corner" ${impactAngle === 'corner' ? 'selected' : ''}>Corner Impact (High Shear)</option>
              <option value="edge" ${impactAngle === 'edge' ? 'selected' : ''}>Side Edge Impact</option>
              <option value="face" ${impactAngle === 'face' ? 'selected' : ''}>Front Screen Flat Impact</option>
            </select>
          </div>
          <div class="param-row">
            <label class="param-label-row" for="input-drop-mass">
              <span>Device Mass:</span><span class="param-val">kg</span>
            </label>
            <input class="text-input" id="input-drop-mass" type="number" min="0.000001" step="any" required value="${phoneMassKg ?? ''}" aria-describedby="drop-mass-help">
            <div id="drop-mass-help" style="font-size: 10px; color: var(--text-muted);">Enter the device mass in kilograms. No mass is assumed.</div>
          </div>
          <div class="param-row">
            <label class="param-label-row" for="input-drop-duration-ms">
              <span>Animation Duration:</span><span class="param-val">ms</span>
            </label>
            <input class="text-input" id="input-drop-duration-ms" type="number" min="0.001" step="any" required value="${impactAnimationDurationMs ?? ''}">
          </div>
          <div class="param-row">
            <label class="param-label-row" for="input-drop-step-count">
              <span>Animation Frames:</span><span class="param-val">count</span>
            </label>
            <input class="text-input" id="input-drop-step-count" type="number" min="1" max="10000" step="1" required value="${impactAnimationStepCount ?? ''}">
          </div>
          <button class="btn-primary" id="btn-run-drop" style="display: flex; align-items: center; justify-content: center; gap: 6px;">
            <span class="icon-slot" data-omni-icon="play"></span> <span>Run Impact Example</span>
          </button>
          <div id="drop-telemetry-container"></div>
        </div>

        <div class="param-group">
          <div class="param-group-title">
            <span style="display: flex; align-items: center; gap: 6px;"><span class="icon-slot" data-omni-icon="thermalCht"></span> Handset Thermal Analysis</span>
            <span class="tag">Unavailable</span>
          </div>
          <div class="status-indicator status-warn">Unavailable: no independently reviewed handset thermal model, material-property set, geometry, or boundary conditions are configured.</div>
        </div>
      `;
    }

    inspectorContainer.innerHTML = html;

    // Subtab button handlers
    const btnSubPhone = document.getElementById('subtab-phone');
    const btnSubLens = document.getElementById('subtab-lens');
    if (btnSubPhone) {
      btnSubPhone.addEventListener('click', () => {
        state.manualParams.lensSubTab = 'phone';
        viewport3D.renderSmartphoneCad(
          state.manualParams.cadWidth,
          state.manualParams.cadHeight,
          state.manualParams.cadDepth
        );
        viewport3D.viewMode = 'shaded';
        viewport3D.wireframeMode = false;
        syncRenderStyleButtons('shaded');
        syncCadFeatureListFromViewport?.({ reset: true });
        renderConsumerInspector();
      });
    }
    if (btnSubLens) {
      btnSubLens.addEventListener('click', () => {
        state.manualParams.lensSubTab = 'lens';
        const cutawayRad = (state.manualParams.lensCutawayDeg * Math.PI) / 180;
        viewport3D.renderCameraLens3D(
          true,
          cutawayRad,
          state.manualParams.lensExplodePercent / 100,
          state.manualParams.lensFStop,
          state.manualParams.lensShowRays
        );
        viewport3D.viewMode = 'shaded';
        viewport3D.wireframeMode = false;
        syncRenderStyleButtons('shaded');
        syncCadFeatureListFromViewport?.({ reset: true });
        renderConsumerInspector();
      });
    }

    if (isLens) {
      // Bind Lens controls
      const btnRunOptics = document.getElementById('btn-run-optics');
      async function updateOpticalTelemetry() {
        const container = document.getElementById('lens-optics-telemetry');
        if (!container) return;
        const inputs = {
          focalLengthMm: Number(document.getElementById('input-lens-estimate-focal-length')?.value),
          fStop: Number(document.getElementById('input-lens-estimate-f-number')?.value),
          subjectDistM: Number(document.getElementById('input-lens-estimate-distance')?.value),
          wavelengthNm: Number(document.getElementById('input-lens-estimate-wavelength')?.value),
          circleOfConfusionMm: Number(document.getElementById('input-lens-estimate-coc')?.value)
        };
        if (Object.values(inputs).some((value) => !Number.isFinite(value) || value <= 0)) {
          container.textContent = 'No estimate run. Enter a positive value for each scalar input above.';
          return;
        }
        const seq = ++opticsTelemetrySeq;
        if (btnRunOptics) btnRunOptics.disabled = true;
        try {
          const res = await calculateOptics(inputs);
          if (seq !== opticsTelemetrySeq || container.isConnected === false) return;
          window.OmniEngineeringResultView?.renderOpticsEstimateResult(res, document, container);
        } catch (err) {
          if (seq !== opticsTelemetrySeq || container.isConnected === false) return;
          container.textContent = `No estimate was returned: ${String(err?.message || 'calculation failed')}`;
        } finally {
          if (seq === opticsTelemetrySeq && btnRunOptics && btnRunOptics.isConnected !== false) {
            btnRunOptics.disabled = false;
          }
        }
      }

      function refreshLens3D() {
        const cutawayRad = (state.manualParams.lensCutawayDeg * Math.PI) / 180;
        viewport3D.renderCameraLens3D(
          true,
          cutawayRad,
          state.manualParams.lensExplodePercent / 100,
          state.manualParams.lensFStop,
          state.manualParams.lensShowRays
        );
      }

      const selectFStop = document.getElementById('select-lens-fstop');
      if (selectFStop) {
        selectFStop.addEventListener('change', (e) => {
          state.manualParams.lensFStop = Number(e.target.value);
          const valEl = document.getElementById('val-lens-fstop');
          if (valEl) valEl.textContent = `f/${state.manualParams.lensFStop}`;
          refreshLens3D();
        });
      }

      const sliderCutaway = document.getElementById('slider-lens-cutaway');
      if (sliderCutaway) {
        sliderCutaway.addEventListener('input', (e) => {
          state.manualParams.lensCutawayDeg = Number(e.target.value);
          const tag =
            state.manualParams.lensCutawayDeg === 90
              ? 'Quadrant View'
              : state.manualParams.lensCutawayDeg === 180
                ? 'Half-Section'
                : state.manualParams.lensCutawayDeg === 0
                  ? 'Sealed'
                  : 'Custom';
          const valEl = document.getElementById('val-lens-cutaway');
          if (valEl) valEl.textContent = `${state.manualParams.lensCutawayDeg}° (${tag})`;
          refreshLens3D();
        });
      }

      const sliderExplode = document.getElementById('slider-lens-explode');
      if (sliderExplode) {
        sliderExplode.addEventListener('input', (e) => {
          state.manualParams.lensExplodePercent = Number(e.target.value);
          const valEl = document.getElementById('val-lens-explode');
          if (valEl) valEl.textContent = `${state.manualParams.lensExplodePercent}%`;
          viewport3D.setExplodeFactor(state.manualParams.lensExplodePercent / 100);
          if (ribbonExplodeSlider) ribbonExplodeSlider.value = state.manualParams.lensExplodePercent;
          if (ribbonExplodeVal) ribbonExplodeVal.textContent = `${state.manualParams.lensExplodePercent}%`;
        });
      }

      const sliderDist = document.getElementById('slider-lens-dist');
      if (sliderDist) {
        sliderDist.addEventListener('input', (e) => {
          state.manualParams.lensSubjectDist = Number(e.target.value);
          const valEl = document.getElementById('val-lens-dist');
          if (valEl) valEl.textContent = `${state.manualParams.lensSubjectDist} m`;
          refreshLens3D();
          addAiMessage(`Subject distance ${state.manualParams.lensSubjectDist} m`);
        });
      }

      const chkRays = document.getElementById('chk-lens-rays');
      if (chkRays) {
        chkRays.addEventListener('change', (e) => {
          state.manualParams.lensShowRays = e.target.checked;
          refreshLens3D();
        });
      }

      if (btnRunOptics) {
        btnRunOptics.addEventListener('click', () => {
          refreshLens3D();
          updateOpticalTelemetry();
        });
      }
      const scalarInputIds = [
        'input-lens-estimate-focal-length',
        'input-lens-estimate-f-number',
        'input-lens-estimate-distance',
        'input-lens-estimate-wavelength',
        'input-lens-estimate-coc'
      ];
      for (const id of scalarInputIds) {
        document.getElementById(id)?.addEventListener('input', () => {
          const container = document.getElementById('lens-optics-telemetry');
          if (container) container.textContent = 'Inputs changed. Run the estimate again to update the result.';
        });
      }
    } else {
      // Bind device example, impact estimate, and thermal example controls
      const sliderW = document.getElementById('slider-cad-w');
      const sliderH = document.getElementById('slider-cad-h');
      const depthInput = document.getElementById('input-cad-depth-mm');
      const densityInput = document.getElementById('input-mass-density');
      const densitySourceInput = document.getElementById('input-mass-density-source');
      const massPropertiesResult = document.getElementById('mass-properties-result');
      if (depthInput) depthInput.value = String(state.manualParams.cadDepth);
      if (densityInput && Number.isFinite(state.manualParams.massPropertiesDensityKgM3)) {
        densityInput.value = String(state.manualParams.massPropertiesDensityKgM3);
      }
      if (densitySourceInput) densitySourceInput.value = state.manualParams.massPropertiesDensitySource;

      const invalidateMassProperties = () => {
        if (!massPropertiesResult) return;
        massPropertiesResult.textContent = 'Inputs changed. Recalculate to update the cuboid estimate.';
        massPropertiesResult.style.whiteSpace = 'normal';
      };
      sliderW?.addEventListener('input', (e) => {
        state.manualParams.cadWidth = Number(e.target.value);
        const valW = document.getElementById('val-cad-w');
        if (valW) valW.textContent = `${state.manualParams.cadWidth} mm`;
        if (viewport3D?.renderSmartphoneCad) {
          viewport3D.renderSmartphoneCad(
            state.manualParams.cadWidth,
            state.manualParams.cadHeight,
            state.manualParams.cadDepth
          );
        }
        invalidateMassProperties();
      });
      sliderH?.addEventListener('input', (e) => {
        state.manualParams.cadHeight = Number(e.target.value);
        const valH = document.getElementById('val-cad-h');
        if (valH) valH.textContent = `${state.manualParams.cadHeight} mm`;
        if (viewport3D?.renderSmartphoneCad) {
          viewport3D.renderSmartphoneCad(
            state.manualParams.cadWidth,
            state.manualParams.cadHeight,
            state.manualParams.cadDepth
          );
        }
        invalidateMassProperties();
      });
      depthInput?.addEventListener('input', (e) => {
        const depthMm = Number(e.target.value);
        if (!Number.isFinite(depthMm) || depthMm <= 0) {
          invalidateMassProperties();
          return;
        }
        state.manualParams.cadDepth = depthMm;
        if (viewport3D?.renderSmartphoneCad) {
          viewport3D.renderSmartphoneCad(
            state.manualParams.cadWidth,
            state.manualParams.cadHeight,
            state.manualParams.cadDepth
          );
        }
        invalidateMassProperties();
      });
      densityInput?.addEventListener('input', (e) => {
        state.manualParams.massPropertiesDensityKgM3 = e.target.value === '' ? null : Number(e.target.value);
        invalidateMassProperties();
      });
      densitySourceInput?.addEventListener('input', (e) => {
        state.manualParams.massPropertiesDensitySource = e.target.value;
        invalidateMassProperties();
      });
      const btnCalcMass = document.getElementById('btn-calculate-mass-properties');
      btnCalcMass?.addEventListener('click', async () => {
        const widthM = Number(sliderW?.value) / 1000;
        const heightM = Number(sliderH?.value) / 1000;
        const depthM = Number(depthInput?.value) / 1000;
        const densityKgM3 = Number(densityInput?.value);
        const densitySource = densitySourceInput?.value.trim() || '';
        if (
          ![widthM, heightM, depthM, densityKgM3].every((value) => Number.isFinite(value) && value > 0) ||
          !densitySource
        ) {
          if (massPropertiesResult) {
            massPropertiesResult.textContent =
              'Provide positive cuboid dimensions, a positive density, and the density source.';
          }
          return;
        }
        if (!window.omniEngAPI?.computeCuboidMassProperties) {
          if (massPropertiesResult)
            massPropertiesResult.textContent = 'Cuboid mass properties are unavailable in this application build.';
          return;
        }

        const seq = ++massPropsSeq;
        if (btnCalcMass) btnCalcMass.disabled = true;
        if (massPropertiesResult) massPropertiesResult.textContent = 'Calculating analytical cuboid properties…';
        try {
          const response = await window.omniEngAPI.computeCuboidMassProperties({
            widthM,
            heightM,
            depthM,
            densityKgM3,
            densitySource
          });
          if (seq !== massPropsSeq || massPropertiesResult?.isConnected === false) return;
          if (!response?.success || !response.results) {
            throw new Error(response?.error?.message || 'The calculation returned no result.');
          }
          const formatValue = (value) => Number(value).toPrecision(5);
          if (massPropertiesResult) {
            massPropertiesResult.style.whiteSpace = 'pre-line';
            massPropertiesResult.textContent = [
              `${response.model} estimate (experimental)`,
              `Density: ${formatValue(densityKgM3)} kg/m³`,
              `Density source: ${densitySource}`,
              `Volume: ${formatValue(response.results.volumeM3)} m³`,
              `Mass: ${formatValue(response.results.massKg)} kg`,
              `Centroidal inertia Ixx / Iyy / Izz: ${formatValue(response.results.Ixx)} / ${formatValue(response.results.Iyy)} / ${formatValue(response.results.Izz)} kg·m²`,
              'Assumption: solid cuboid with uniform density; this does not represent internal parts or establish material properties.'
            ].join('\n');
          }
        } catch (error) {
          if (seq !== massPropsSeq || massPropertiesResult?.isConnected === false) return;
          if (massPropertiesResult)
            massPropertiesResult.textContent = `Could not calculate cuboid mass properties: ${error.message}`;
        } finally {
          if (seq === massPropsSeq && btnCalcMass && btnCalcMass.isConnected !== false) {
            btnCalcMass.disabled = false;
          }
        }
      });

      const sliderDropH = document.getElementById('slider-drop-h');
      sliderDropH?.addEventListener('input', (e) => {
        state.manualParams.dropHeight = e.target.value === '' ? null : Number(e.target.value);
        const valDrop = document.getElementById('val-drop-h');
        if (valDrop) {
          valDrop.textContent =
            state.manualParams.dropHeight === null ? 'Required' : `${state.manualParams.dropHeight} m`;
        }
      });

      const selectDropAngle = document.getElementById('select-drop-angle');
      selectDropAngle?.addEventListener('change', (e) => {
        state.manualParams.impactAngle = e.target.value || null;
      });

      document.getElementById('input-drop-mass')?.addEventListener('input', (e) => {
        state.manualParams.phoneMassKg = e.target.value === '' ? null : Number(e.target.value);
      });

      document.getElementById('input-drop-duration-ms')?.addEventListener('input', (e) => {
        state.manualParams.impactAnimationDurationMs = e.target.value === '' ? null : Number(e.target.value);
      });

      document.getElementById('input-drop-step-count')?.addEventListener('input', (e) => {
        state.manualParams.impactAnimationStepCount = e.target.value === '' ? null : Number(e.target.value);
      });

      const btnRunDrop = document.getElementById('btn-run-drop');
      btnRunDrop?.addEventListener('click', async () => {
        const dropContainer = document.getElementById('drop-telemetry-container');
        const dropHeightM = Number(document.getElementById('slider-drop-h')?.value);
        const impactAngle = document.getElementById('select-drop-angle')?.value;
        const phoneMassKg = Number(document.getElementById('input-drop-mass')?.value);
        if (!Number.isFinite(dropHeightM) || dropHeightM < 0.5 || dropHeightM > 2.5) {
          if (dropContainer) dropContainer.textContent = 'No estimate was run. Enter a drop height from 0.5 to 2.5 m.';
          return;
        }
        if (!['corner', 'edge', 'face'].includes(impactAngle)) {
          if (dropContainer) dropContainer.textContent = 'No estimate was run. Choose an impact orientation.';
          return;
        }
        if (!Number.isFinite(phoneMassKg) || phoneMassKg <= 0) {
          if (dropContainer)
            dropContainer.textContent = 'No estimate was run. Enter a positive device mass in kilograms.';
          return;
        }
        if (dropContainer) dropContainer.textContent = 'Running experimental impact estimate...';

        const seq = ++dropTestSeq;
        if (btnRunDrop) btnRunDrop.disabled = true;
        try {
          let res;
          try {
            res = await window.omniEngAPI.solveDropTest({
              dropHeight: dropHeightM,
              phoneMass: phoneMassKg,
              impactAngle
            });
            if (seq !== dropTestSeq) return;
            if (res?.inputs) {
              recordSessionSolve({
                domain: 'consumer-mechanics',
                name: 'drop_test_impact',
                units: 'kPa (peak impact estimate)',
                input: { dropHeight: dropHeightM, phoneMass: phoneMassKg, impactAngle }
              });
            }
          } catch (error) {
            if (seq !== dropTestSeq) return;
            if (dropContainer && dropContainer.isConnected !== false) {
              dropContainer.textContent = `No estimate was returned: ${String(error?.message ?? error)}`;
            }
            return;
          }
          if (!res?.inputs) {
            if (dropContainer && dropContainer.isConnected !== false) {
              dropContainer.textContent = 'No estimate was returned for the supplied inputs.';
            }
            return;
          }

          let transientRes = null;
          let transientStatusMessage = '';
          const totalDurationMs = Number(document.getElementById('input-drop-duration-ms')?.value);
          const stepCount = Number(document.getElementById('input-drop-step-count')?.value);
          if (
            !Number.isFinite(totalDurationMs) ||
            totalDurationMs <= 0 ||
            !Number.isInteger(stepCount) ||
            stepCount < 1
          ) {
            transientStatusMessage =
              'Animation history was not generated. Enter a positive duration and a positive whole-number frame count.';
            if (
              state.currentStudio === 'consumer' &&
              state.manualParams.lensSubTab !== 'lens' &&
              viewport3D?.loadTransientDropData
            ) {
              viewport3D.loadTransientDropData(null);
            }
          } else {
            try {
              transientRes = await window.omniEngAPI.solveTransientDrop({
                dropHeightM,
                phoneMassKg,
                impactAngle,
                totalDurationMs,
                stepCount
              });
              if (seq !== dropTestSeq) return;
              if (
                state.currentStudio === 'consumer' &&
                state.manualParams.lensSubTab !== 'lens' &&
                viewport3D?.loadTransientDropData
              ) {
                viewport3D.loadTransientDropData(transientRes);
              }
            } catch (err) {
              if (seq !== dropTestSeq) return;
              transientStatusMessage = 'Animation history is unavailable for the supplied inputs.';
              console.warn('Transient animation history unavailable', err);
              if (
                state.currentStudio === 'consumer' &&
                state.manualParams.lensSubTab !== 'lens' &&
                viewport3D?.loadTransientDropData
              ) {
                viewport3D.loadTransientDropData(null);
              }
            }
          }

          if (seq !== dropTestSeq) return;
          const curDrop = document.getElementById('drop-telemetry-container');
          if (curDrop && curDrop.isConnected !== false) {
            curDrop.replaceChildren();
            const card = document.createElement('div');
            card.className = 'telemetry-card';
            const addRow = (label, value) => {
              const row = document.createElement('div');
              row.className = 'telemetry-row';
              const labelElement = document.createElement('span');
              labelElement.className = 'telemetry-label';
              labelElement.textContent = label;
              const valueElement = document.createElement('span');
              valueElement.className = 'telemetry-value';
              valueElement.textContent = String(value);
              row.append(labelElement, valueElement);
              card.appendChild(row);
            };
            addRow(
              'Inputs Used:',
              `${res.inputs.phoneMassKg} kg, ${res.inputs.dropHeightM} m, ${res.inputs.impactAngle}`
            );
            addRow('Impact Velocity Estimate:', `${res.impactVelocity} m/s`);
            addRow('Peak Deceleration Estimate:', `${res.peakDeceleration_G} G`);
            addRow('Screen Stress Estimate:', `${res.peakScreenStress_MPa} MPa`);
            addRow('Chassis Stress Estimate:', `${res.peakChassisStress_MPa} MPa`);

            const details = document.createElement('details');
            details.style.cssText = 'margin-top:8px;font-size:11px;color:var(--text-muted);';
            const summary = document.createElement('summary');
            summary.textContent = 'Bundled model assumptions';
            const pre = document.createElement('pre');
            pre.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;';
            pre.textContent = JSON.stringify(
              {
                impactEstimate: { inputs: res.inputs, assumptions: res.modelAssumptions },
                transientAnimation: transientRes
                  ? { inputs: transientRes.inputs, assumptions: transientRes.modelAssumptions }
                  : null
              },
              null,
              2
            );
            details.append(summary, pre);
            card.appendChild(details);

            const warning = document.createElement('div');
            warning.className = 'status-indicator status-warn';
            warning.textContent =
              'EXPERIMENTAL ESTIMATE ONLY. The bundled contact and stress assumptions are illustrative; no pass/fail or material failure assessment is made.';
            card.appendChild(warning);
            if (transientStatusMessage) {
              const transientStatus = document.createElement('div');
              transientStatus.className = 'status-indicator status-warn';
              transientStatus.textContent = transientStatusMessage;
              card.appendChild(transientStatus);
            }
            curDrop.appendChild(card);
          }
        } finally {
          if (seq === dropTestSeq && btnRunDrop && btnRunDrop.isConnected !== false) {
            btnRunDrop.disabled = false;
          }
        }
      });
    }
    try {
      window.OmniIcons?.hydrateAll?.(inspectorContainer);
    } catch (_) {}
  }

  function renderEdaInspector() {
    inspectorContainer.innerHTML = `
      <div class="param-group">
        <div class="param-group-title">
          <span style="display:inline-flex;align-items:center;gap:6px;"><span class="icon-slot" data-omni-icon="circuit"></span> Experimental RTL Logic Estimate</span>
          <span class="tag">Simplified model</span>
        </div>
        <div class="param-row">
          <div class="param-label-row">
            <span>Verilog Code:</span>
          </div>
          <textarea class="text-input" id="txt-verilog" placeholder="Paste a Verilog module with a simple assignment, such as assign y = a & b;" style="height: 110px; font-family: var(--font-mono); font-size: 11px;"></textarea>
        </div>
        <button class="btn-primary" id="btn-run-synth">
          <span>Inspect supported Verilog subset</span>
        </button>
        <div id="synth-telemetry-container"></div>
      </div>

      <div class="param-group">
        <div class="param-group-title">
          <span style="display:inline-flex;align-items:center;gap:6px;"><span class="icon-slot" data-omni-icon="drcCheck"></span> Rectangle Rule Screen</span>
          <span class="tag">Experimental EDA workflow</span>
        </div>
        <div class="param-row"><span class="status-indicator status-warn">Paste explicit rectangle geometry and positive minWidth, minSpacing, and minArea limits. Units must match. No process rule deck is configured.</span></div>
        <button class="btn-primary" id="btn-run-drc">
          <span>Run supplied rectangle screen</span>
        </button>
        <div id="drc-telemetry-container"></div>
      </div>
    `;

    const txtVerilogEl = document.getElementById('txt-verilog');
    if (txtVerilogEl) {
      if (savedTxtVerilogDraft && !txtVerilogEl.value) {
        txtVerilogEl.value = savedTxtVerilogDraft;
      }
      txtVerilogEl.addEventListener('input', () => {
        savedTxtVerilogDraft = txtVerilogEl.value;
      });
      const presetList = window.EDAStudioUI?.PRESETS || [];
      if (
        presetList.length > 0 &&
        typeof document.createElement === 'function' &&
        txtVerilogEl.parentNode &&
        typeof txtVerilogEl.parentNode.insertBefore === 'function'
      ) {
        const presetRow = document.createElement('div');
        presetRow.id = 'eda-verilog-preset-bar';
        presetRow.style.cssText = 'display:flex;gap:6px;align-items:center;margin-bottom:6px;';
        const presetSel = document.createElement('select');
        presetSel.id = 'eda-subset-preset-select';
        presetSel.className = 'select-input';
        presetSel.style.cssText = 'flex:1;font-size:11px;min-width:0;';
        for (const p of presetList) {
          const opt = document.createElement('option');
          opt.value = p.id;
          opt.textContent = p.label || p.id;
          presetSel.appendChild(opt);
        }
        const btnLoadPreset = document.createElement('button');
        btnLoadPreset.type = 'button';
        btnLoadPreset.id = 'btn-eda-load-preset';
        btnLoadPreset.className = 'btn-secondary';
        btnLoadPreset.style.cssText = 'font-size:11px;padding:4px 8px;flex-shrink:0;';
        btnLoadPreset.textContent = 'Load Subset Preset';
        btnLoadPreset.addEventListener('click', () => {
          const chosen = presetList.find((p) => p.id === presetSel.value) || presetList[0];
          if (!chosen) return;
          txtVerilogEl.value = chosen.source;
          savedTxtVerilogDraft = chosen.source;
          if (activeEdaStudioInstance && typeof activeEdaStudioInstance.setVerilogSource === 'function') {
            activeEdaStudioInstance.selectedPreset = chosen.id;
            if (activeEdaStudioInstance._elements?.presetSelect) {
              activeEdaStudioInstance._elements.presetSelect.value = chosen.id;
            }
            activeEdaStudioInstance.setVerilogSource(chosen.source);
          }
          addAiMessage(`[EDA RTL] Loaded supported subset preset "${chosen.id}" into RTL inspector.`);
        });
        presetRow.appendChild(presetSel);
        presetRow.appendChild(btnLoadPreset);
        txtVerilogEl.parentNode.insertBefore(presetRow, txtVerilogEl);
      }
    }

    const btnRunSynth = document.getElementById('btn-run-synth');
    btnRunSynth?.addEventListener('click', async () => {
      const telem = document.getElementById('synth-telemetry-container');
      const seq = ++edaSynthSeq;
      btnRunSynth.disabled = true;
      try {
        const code = document.getElementById('txt-verilog')?.value || '';
        savedTxtVerilogDraft = code;
        const res = await window.omniEngAPI.synthesizeVerilog(code);
        if (seq !== edaSynthSeq || telem?.isConnected === false) return;
        if (!res?.success) throw new Error(res?.error?.message || 'The limited Verilog analysis is unavailable.');
        if (telem) {
          const rendered = window.OmniEdaResultView?.renderVerilogResult(res, document, telem);
          if (!rendered?.success)
            throw new Error(rendered?.error || 'The experimental Verilog result view is unavailable.');
        }
      } catch (error) {
        if (seq !== edaSynthSeq || telem?.isConnected === false) return;
        if (telem) telem.textContent = `Verilog inspection unavailable: ${error.message}`;
      } finally {
        if (seq === edaSynthSeq && btnRunSynth.isConnected !== false) {
          btnRunSynth.disabled = false;
        }
      }
    });

    function buildDefaultDrcRequest() {
      const edaCells = Array.isArray(schematicLayoutUI?.edaCells) ? schematicLayoutUI.edaCells : [];
      const shapes = edaCells
        .filter(
          (cell) =>
            cell &&
            Number.isFinite(cell.x) &&
            Number.isFinite(cell.y) &&
            Number.isFinite(cell.w) &&
            cell.w > 0 &&
            Number.isFinite(cell.h) &&
            cell.h > 0
        )
        .slice(0, 200)
        .map((cell, idx) => ({
          id: String(cell.id || `cell_${idx + 1}`).slice(0, 128),
          layer: 'metal1',
          x: Number(cell.x),
          y: Number(cell.y),
          w: Number(cell.w),
          h: Number(cell.h)
        }));
      const effectiveShapes =
        shapes.length > 0
          ? shapes
          : [
              { id: 'M1_RECT_1', layer: 'metal1', x: 0, y: 0, w: 60, h: 40 },
              { id: 'M1_RECT_2', layer: 'metal1', x: 110, y: 0, w: 60, h: 40 }
            ];
      const sampleRules = state.activeSampleDrcRules;
      const minWidth =
        Number.isFinite(Number(sampleRules?.minWidth)) && Number(sampleRules.minWidth) > 0
          ? Number(sampleRules.minWidth)
          : 45;
      const minSpacing =
        Number.isFinite(Number(sampleRules?.minSpacing)) && Number(sampleRules.minSpacing) > 0
          ? Number(sampleRules.minSpacing)
          : 45;
      const minArea =
        Number.isFinite(Number(sampleRules?.minArea)) && Number(sampleRules.minArea) > 0
          ? Number(sampleRules.minArea)
          : minWidth * minWidth;
      return {
        shapes: effectiveShapes,
        rules: { minWidth, minSpacing, minArea }
      };
    }

    const btnRunDrc = document.getElementById('btn-run-drc');
    btnRunDrc?.addEventListener('click', async () => {
      const telem = document.getElementById('drc-telemetry-container');
      const seq = ++edaDrcSeq;
      btnRunDrc.disabled = true;
      try {
        const request = buildDefaultDrcRequest();
        const res = await window.omniEngAPI.runDRC(request.shapes, request.rules);
        if (seq !== edaDrcSeq || telem?.isConnected === false) return;
        if (!res?.success) throw new Error(res?.error?.message || 'The rectangle screen is unavailable.');
        if (telem) {
          const rendered = window.OmniEdaResultView?.renderDrcResult(res, document, telem);
          if (!rendered?.success)
            throw new Error(rendered?.error || 'The experimental rectangle result view is unavailable.');
        }
        addAiMessage(
          `[Experimental EDA] Checked ${request.shapes.length} layout rectangles (minWidth=${request.rules.minWidth}, minSpacing=${request.rules.minSpacing}).`
        );
      } catch (error) {
        if (seq !== edaDrcSeq || telem?.isConnected === false) return;
        if (telem) telem.textContent = `Rectangle screen unavailable: ${error.message}`;
      } finally {
        if (seq === edaDrcSeq && btnRunDrc.isConnected !== false) {
          btnRunDrc.disabled = false;
        }
      }
    });

    // Add illustrative IC and PCB layout view switchers.
    const layoutModeRow = document.createElement('div');
    layoutModeRow.style.marginTop = '10px';
    layoutModeRow.style.display = 'flex';
    layoutModeRow.style.flexDirection = 'column';
    layoutModeRow.style.gap = '6px';
    layoutModeRow.innerHTML = `
      <button class="btn-primary" id="btn-inspect-ic" style="display:inline-flex;align-items:center;justify-content:center;gap:6px;background: var(--bg-tertiary); border: 1px solid var(--accent-indigo); color: var(--accent-cyan); margin-top: 0; padding: 6px 10px; font-size: 11px;">
        <span class="icon-slot" data-omni-icon="circuit"></span> Inspect 8-Layer IC Die Layout
      </button>
      <button class="btn-primary" id="btn-inspect-pcb" style="display:inline-flex;align-items:center;justify-content:center;gap:6px;background: var(--bg-tertiary); border: 1px solid var(--accent-green); color: var(--accent-green); margin-top: 0; padding: 6px 10px; font-size: 11px;">
        <span class="icon-slot" data-omni-icon="pcbStack"></span> Inspect Multi-Layer PCB Layout
      </button>
    `;
    inspectorContainer.appendChild(layoutModeRow);

    document.getElementById('btn-inspect-ic')?.addEventListener('click', () => setViewMode('eda'));
    document.getElementById('btn-inspect-pcb')?.addEventListener('click', () => setViewMode('pcb'));

    const edaHost = document.createElement('div');
    edaHost.id = 'eda-studio-ui-host';
    edaHost.style.marginTop = '10px';
    inspectorContainer.appendChild(edaHost);

    const EdaStudioExport =
      window.EDAStudioUI || window.OmniEdaStudioUI || (typeof EDAStudioUI !== 'undefined' ? EDAStudioUI : null);
    if (EdaStudioExport) {
      try {
        const edaApi = window.omniEngAPI || window.omnieng?.domains?.eda || null;
        const mountOptions = {
          container: edaHost,
          api: edaApi,
          viewport: viewport3D,
          document,
          resultView: window.OmniEdaResultView || null,
          schematicLayoutUI,
          setViewMode,
          preset: cachedEdaStudioState?.preset,
          verilogSource: cachedEdaStudioState?.verilogSource,
          clockPeriodNs: cachedEdaStudioState?.clockPeriodNs,
          foundryNode: cachedEdaStudioState?.foundryNode,
          drcRules: cachedEdaStudioState?.drcRules,
          autoMount: true,
          onResult: ({ stage }) => {
            if (stage === 'push3D') {
              lastRendered3DStudio = 'eda';
              viewport3D.viewMode = 'shaded';
              viewport3D.wireframeMode = false;
              syncRenderStyleButtons('shaded');
              syncCadFeatureListFromViewport?.({ reset: true });
              if (state.activeViewMode !== '3d') {
                setViewMode('3d', false);
              }
            }
          }
        };
        const hasMountedNodes = () => Boolean(edaHost.children?.length || edaHost.childNodes?.length);
        if (typeof EdaStudioExport === 'function') {
          let instance = new EdaStudioExport(mountOptions);
          if (!instance?.mounted && !hasMountedNodes()) {
            if (typeof instance?.render === 'function') {
              instance.render(edaHost, edaApi);
            } else if (typeof instance?.mount === 'function') {
              instance.mount(edaHost, edaApi);
            }
          }
          if (!hasMountedNodes()) {
            instance = new EdaStudioExport('eda-studio-ui-host', mountOptions);
            if (!instance?.mounted && !hasMountedNodes()) {
              if (typeof instance?.render === 'function') {
                instance.render(edaHost, edaApi);
              } else if (typeof instance?.mount === 'function') {
                instance.mount(edaHost, edaApi);
              }
            }
          }
          activeEdaStudioInstance = instance || null;
          if (instance && cachedEdaStudioState) {
            if (typeof instance.restoreCachedResults === 'function') {
              instance.restoreCachedResults(cachedEdaStudioState);
            } else {
              instance.lastSynthesis = cachedEdaStudioState.lastSynthesis || null;
              instance.lastSignoff = cachedEdaStudioState.lastSignoff || null;
              instance.lastLayout = cachedEdaStudioState.lastLayout || null;
              instance.lastDrc = cachedEdaStudioState.lastDrc || null;
              instance.lastMcmm = cachedEdaStudioState.lastMcmm || null;
              instance.lastPex = cachedEdaStudioState.lastPex || null;
              instance.lastSignalIntegrity = cachedEdaStudioState.lastSignalIntegrity || null;
              instance.lastPowerIntegrity = cachedEdaStudioState.lastPowerIntegrity || null;
              instance.lastGdsii = cachedEdaStudioState.lastGdsii || null;
              instance.last3D = cachedEdaStudioState.last3D || null;
              if (
                instance.lastSynthesis &&
                instance._elements?.synthesisSlot &&
                instance.resultView?.renderVerilogResult
              ) {
                instance.resultView.renderVerilogResult(
                  instance.lastSynthesis,
                  document,
                  instance._elements.synthesisSlot,
                  {
                    clockPeriodNs: instance.clockPeriodNs,
                    foundryNode: instance.foundryNode
                  }
                );
              }
              if (instance.lastLayout && instance._elements?.layoutSlot && instance.resultView?.renderEdaLayoutResult) {
                const renderedLayout = instance.resultView.renderEdaLayoutResult(
                  {
                    placements: instance.lastLayout.placements,
                    routes: instance.lastLayout.routes,
                    coreWidthUm: instance.lastLayout.coreWidth,
                    coreHeightUm: instance.lastLayout.coreHeight,
                    shapes: instance.lastLayout.shapes,
                    drcResult: instance.lastDrc,
                    options: { replace: true }
                  },
                  document,
                  instance._elements.layoutSlot
                );
                if (renderedLayout?.canvas) {
                  instance.lastCanvas = renderedLayout.canvas;
                  instance._hookCanvasClickFeedback?.(renderedLayout.canvas);
                }
              }
              if (instance.lastDrc && instance._elements?.drcSlot && typeof instance._renderDrcSlot === 'function') {
                instance._renderDrcSlot(document, instance.lastDrc);
              }
              if (cachedEdaStudioState.lastStatus && typeof instance._setStatus === 'function') {
                instance._setStatus(cachedEdaStudioState.lastStatus, 'info');
              }
            }
          }
        } else if (typeof EdaStudioExport.mount === 'function') {
          const mountFn = EdaStudioExport.mount;
          const expectsDocFirst =
            mountFn.length >= 3 ||
            /^\s*(?:async\s+)?(?:function\s*\w*\s*)?\(\s*(?:doc|documentRef|document)\b/i.test(mountFn.toString());
          const mountRes = expectsDocFirst
            ? mountFn.call(EdaStudioExport, document, edaHost, edaApi, mountOptions)
            : mountFn.call(EdaStudioExport, edaHost, edaApi, mountOptions);
          if ((mountRes?.success === false || !hasMountedNodes()) && !expectsDocFirst) {
            mountFn.call(EdaStudioExport, document, edaHost, edaApi, mountOptions);
          }
        } else if (typeof EdaStudioExport.render === 'function') {
          EdaStudioExport.render(edaHost, edaApi, mountOptions);
        }
      } catch (edaUiErr) {
        const errNote = document.createElement('div');
        errNote.className = 'status-indicator status-warn';
        errNote.textContent = `EDA Studio module unavailable: ${edaUiErr?.message || 'mount error'}`;
        edaHost.replaceChildren(errNote);
      }
    } else {
      const pendingNote = document.createElement('div');
      pendingNote.className = 'status-indicator status-warn';
      pendingNote.textContent = 'EDA Studio module (window.EDAStudioUI) not loaded in this session.';
      edaHost.appendChild(pendingNote);
    }

    if (window.OmniIcons) window.OmniIcons.hydrateAll(inspectorContainer);
  }

  function renderAerospaceInspector() {
    const article = state.manualParams.nasaRocketArticle;
    const isDrone = article === 'drone';
    const isRocketFull = article === 'full_stack';
    const isRocketEngine = article === 'engine_macro';
    const isRocketInterior = article === 'spacecraft_interior';

    inspectorContainer.innerHTML = `
      <div class="param-group">
        <div class="param-group-title">
          <span style="display:inline-flex;align-items:center;gap:6px;"><span class="icon-slot" data-omni-icon="rocket"></span> Aerospace Parametric CAD &amp; Mission Studio</span>
          <span class="tag">Experimental · Multiphysics</span>
        </div>
        <div class="sample-status" role="status">
          Parametric aerospace CAD assemblies connect to the Spaceship Mission Studio below (experimental propulsion, materials, TPS, ECLSS, and 3-body cislunar solver; not independently reviewed). Legacy drone propeller calculations are unavailable.
        </div>
        <div style="margin-bottom:8px;">
          <label style="font-size:11px;font-weight:600;color:var(--text-secondary);margin-bottom:6px;display:block;">Choose an aerospace CAD assembly:</label>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;align-items:stretch;">
            <button class="btn-secondary ${isDrone ? 'active' : ''}" id="btn-cad-drone" style="padding:6px 8px;font-size:11px;height:auto;line-height:1.25;white-space:normal;">Quadcopter BEMT Airframe</button>
            <button class="btn-secondary" id="btn-cad-raptor" style="padding:6px 8px;font-size:11px;height:auto;line-height:1.25;white-space:normal;">Staged-Combustion Engine Stand</button>
            <button class="btn-secondary ${isRocketFull ? 'active' : ''}" id="btn-cad-nasa-rocket" style="padding:6px 8px;font-size:11px;height:auto;line-height:1.25;white-space:normal;">Two-Stage Launch Vehicle CAD</button>
            <button class="btn-secondary ${isRocketEngine ? 'active' : ''}" id="btn-cad-nasa-engine" style="padding:6px 8px;font-size:11px;height:auto;line-height:1.25;white-space:normal;">Regenerative Rocket Engine CAD</button>
            <button class="btn-secondary ${isRocketInterior ? 'active' : ''}" id="btn-cad-nasa-ship" style="grid-column:1 / -1;padding:6px 8px;font-size:11px;height:auto;line-height:1.25;white-space:normal;">Spacecraft Crew Cabin CAD</button>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;align-items:stretch;margin-bottom:8px;">
          <button class="btn-secondary" id="btn-open-nasa-wbs" style="font-size:11px;padding:6px 8px;height:auto;line-height:1.25;white-space:normal;">Subsystem Source Status</button>
          <button class="btn-secondary" id="btn-open-nasa-ship-spec" style="font-size:11px;padding:6px 8px;height:auto;line-height:1.25;white-space:normal;">Spacecraft Engineering Studio</button>
          <button class="btn-secondary" id="btn-storytelling-nasa" style="font-size:11px;padding:6px 8px;height:auto;line-height:1.25;white-space:normal;">Aerospace Assembly Tour</button>
          <button class="btn-secondary" id="btn-view-cad-tree" style="font-size:11px;padding:6px 8px;height:auto;line-height:1.25;white-space:normal;">View Generated Feature Tree</button>
        </div>
        <div id="aerospace-studio-ui-host" style="margin-top:8px;"></div>
      </div>

      <div class="param-group" style="margin-top:10px;">
        <div class="param-group-title">
          <span class="tag">Unvalidated synthetic estimate</span> Experimental Antigravity Propulsion
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
          <label style="font-size:11px;color:var(--text-muted);">Coil radius (m)<input id="ag-coil-radius-m" type="number" value="0.5" min="0.01" max="50" step="0.01" style="display:block;width:100%;margin-top:4px;"></label>
          <label style="font-size:11px;color:var(--text-muted);">Coil turns<input id="ag-coil-turns" type="number" value="120" min="1" max="1000000" step="1" style="display:block;width:100%;margin-top:4px;"></label>
          <label style="font-size:11px;color:var(--text-muted);">Coil current (A)<input id="ag-coil-current-a" type="number" value="120" min="0" step="1" style="display:block;width:100%;margin-top:4px;"></label>
          <label style="font-size:11px;color:var(--text-muted);">Payload mass (kg)<input id="ag-payload-kg" type="number" value="150" min="0.1" max="10000000" step="1" style="display:block;width:100%;margin-top:4px;"></label>
          <label style="font-size:11px;color:var(--text-muted);">Levitation gap (m)<input id="ag-levitation-gap-m" type="number" value="0.3" min="0.01" max="50" step="0.01" style="display:block;width:100%;margin-top:4px;"></label>
          <label style="font-size:11px;color:var(--text-muted);">Efficiency (0-1)<input id="ag-efficiency" type="number" value="0.35" min="0.01" max="1" step="0.01" style="display:block;width:100%;margin-top:4px;"></label>
        </div>
        <button type="button" class="btn-primary" id="ag-run" style="margin-top:8px">Run Antigravity Estimate</button>
        <div id="ag-telemetry" class="telemetry-container" style="margin-top:8px;font-size:11px"></div>
      </div>
    `;

    const sceneButtons = [
      'btn-cad-drone',
      'btn-cad-raptor',
      'btn-cad-nasa-rocket',
      'btn-cad-nasa-engine',
      'btn-cad-nasa-ship'
    ];
    const markScene = (activeId) => {
      sceneButtons.forEach((id) => {
        document.getElementById(id)?.classList.toggle('active', id === activeId);
      });
    };
    const syncAeroSceneState = () => {
      viewport3D.viewMode = 'shaded';
      viewport3D.wireframeMode = false;
      syncRenderStyleButtons('shaded');
      syncCadFeatureListFromViewport?.({ reset: true });
    };

    document.getElementById('btn-cad-drone')?.addEventListener('click', () => {
      state.manualParams.nasaRocketArticle = 'drone';
      markScene('btn-cad-drone');
      viewport3D.renderDrone3D(85);
      syncAeroSceneState();
    });
    document.getElementById('btn-cad-raptor')?.addEventListener('click', () => {
      markScene('btn-cad-raptor');
      viewport3D.renderRaptorTestStand3D();
      syncAeroSceneState();
    });
    document.getElementById('btn-cad-nasa-rocket')?.addEventListener('click', () => {
      state.manualParams.nasaRocketArticle = 'full_stack';
      markScene('btn-cad-nasa-rocket');
      const studio = ensureSpaceshipMissionStudio();
      if (studio) studio.current3DMode = 'full_stack';
      viewport3D.renderNasaSpaceRocket3D('full_stack', studio?.getRenderOptions?.() || {});
      syncAeroSceneState();
      addAiMessage(
        '[Aerospace CAD scene] Displayed parametric launch vehicle assembly using active Spaceship Mission Studio design options.'
      );
    });
    document.getElementById('btn-cad-nasa-engine')?.addEventListener('click', () => {
      state.manualParams.nasaRocketArticle = 'engine_macro';
      markScene('btn-cad-nasa-engine');
      const studio = ensureSpaceshipMissionStudio();
      if (studio) studio.current3DMode = 'engine_macro';
      viewport3D.renderNasaSpaceRocket3D('engine_macro', studio?.getRenderOptions?.() || {});
      syncAeroSceneState();
      addAiMessage(
        '[Aerospace CAD scene] Displayed parametric staged-combustion engine assembly using active propellant & pressure options.'
      );
    });
    document.getElementById('btn-cad-nasa-ship')?.addEventListener('click', () => {
      state.manualParams.nasaRocketArticle = 'spacecraft_interior';
      markScene('btn-cad-nasa-ship');
      const studio = ensureSpaceshipMissionStudio();
      if (studio) studio.current3DMode = 'spacecraft_interior';
      viewport3D.renderNasaSpaceRocket3D('spacecraft_interior', studio?.getRenderOptions?.() || {});
      syncAeroSceneState();
      addAiMessage(
        '[Aerospace CAD scene] Displayed parametric spacecraft interior assembly using active Spaceship Mission Studio design options.'
      );
    });
    document.getElementById('btn-open-nasa-wbs')?.addEventListener('click', openNasaWbsModal);
    document
      .getElementById('btn-open-nasa-ship-spec')
      ?.addEventListener('click', () => openNasaShipSpecModal('overview'));
    document.getElementById('btn-storytelling-nasa')?.addEventListener('click', () => {
      const rails = window.storytellingRails || window.omniStorytelling;
      if (rails) {
        rails.loadStagePreset('nasa_rocket');
        addAiMessage(
          '[Aerospace CAD tour] Geometry and callouts are experimental parametric examples; not independently reviewed.'
        );
      }
    });
    document.getElementById('btn-view-cad-tree')?.addEventListener('click', () => {
      document.getElementById('tab-tree')?.click();
      addAiMessage(
        '[Generated feature tree] Displays generated assembly hierarchy from current aerospace scene geometry.'
      );
    });

    const agRun = document.getElementById('ag-run');
    const agTele = document.getElementById('ag-telemetry');
    if (agRun && agTele) {
      agRun.addEventListener('click', async () => {
        try {
          const ids = ['ag-coil-radius-m','ag-coil-turns','ag-coil-current-a','ag-payload-kg','ag-levitation-gap-m','ag-efficiency'];
          const params = {}; const missing = [];
          for (const id of ids) { const el = document.getElementById(id); const v = Number(el && el.value); if (!Number.isFinite(v) || v <= 0) { missing.push(id); } else params[id.replace('ag-','').replace(/-/g,'')] = v; }
          const paramMap = { coilRadiusM:'ag-coil-radius-m', coilTurns:'ag-coil-turns', coilCurrentA:'ag-coil-current-a', payloadMassKg:'ag-payload-kg', levitationGapM:'ag-levitation-gap-m', efficiency:'ag-efficiency' };
          const p = {};
          for (const [k,id] of Object.entries(paramMap)) { const v = Number(document.getElementById(id)?.value); if (Number.isFinite(v) && v>0) p[k]=v; }
          if (Object.keys(p).length !== 6) { agTele.textContent = 'Enter all six positive values.'; return; }
          agRun.disabled = true;
          window.omniSetSolverProgress?.('Estimating antigravity lift…', 40);
          const res = await window.omniEngAPI.solveAntigravityPropulsion(p);
          if (!res || res.success !== true) { agTele.textContent = String(res?.error?.message || res?.error?.code || 'Estimate unavailable.'); return; }
          const r = res.result || res;
          agTele.replaceChildren();
          const row = (label, value) => {
            const rEl = document.createElement('div');
            rEl.style.display = 'flex';
            rEl.style.justifyContent = 'space-between';
            rEl.style.gap = '8px';
            rEl.style.padding = '2px 0';
            const lEl = document.createElement('span');
            lEl.textContent = label;
            const vEl = document.createElement('span');
            vEl.textContent = value == null ? '—' : String(value);
            rEl.append(lEl, vEl);
            agTele.appendChild(rEl);
          };
          row('Lift force (N)', r.liftForceN);
          row('Net lift (N)', r.netLiftN);
          row('Required power (kW)', r.requiredPowerKW);
          row('Specific power (kW/kg)', r.specificPowerKWPerKg);
          row('Effective g', r.effectiveG);
          row('Stability margin (%)', r.stabilityMarginPercent);
          row('Field strength (T)', r.fieldStrengthT);
          if (r.fieldCapped) row('Field strength cap note', 'Capped at sanity ceiling');
          row('Hover ceiling (m)', r.hoverCeilingM);
          window.viewport3D?.renderAntigravityDemo?.({ coilRadiusM: p.coilRadiusM, levitationGapM: p.levitationGapM, payloadMassKg: p.payloadMassKg, liftForceN: r.liftForceN, netLiftN: r.netLiftN, fieldStrengthT: r.fieldStrengthT });
        } catch (err) { agTele.textContent = 'Antigravity estimate failed: ' + (err?.message || err); }
        finally { agRun.disabled = false; }
      });
    }

    const aeroHost = document.getElementById('aerospace-studio-ui-host');
    const studio = ensureSpaceshipMissionStudio();
    if (aeroHost && studio && typeof studio.mountInspector === 'function') {
      studio.mountInspector(aeroHost);
    }

    if (window.OmniIcons) window.OmniIcons.hydrateAll(inspectorContainer);
  }

  function renderOilGasInspector() {
    inspectorContainer.innerHTML = `
      <div class="param-group">
        <div class="param-group-title">
          <span style="display:inline-flex;align-items:center;gap:6px;"><span class="icon-slot" data-omni-icon="piping"></span> Experimental Piping Estimate</span>
          <span class="tag">No code assessment</span>
        </div>
        <div style="font-size:11px;color:var(--text-muted);line-height:1.5;margin:8px 0;">
          Supply every engineering input explicitly. There is no bundled material or schedule catalog. This simplified model has no allowable stress or pass/fail result.
        </div>
        <div class="param-row">
          <label style="display: flex; align-items: center; gap: 8px; font-size: 11px; color: var(--text-muted); cursor: pointer;">
            <input type="checkbox" id="chk-pipe-loop">
            <span>Show illustrative loop geometry in viewport</span>
          </label>
        </div>
        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:10px 0;">
          <label style="font-size:11px;color:var(--text-muted);">Outside diameter (mm)<input id="pipe-outer-diameter-mm" type="number" step="any" placeholder="Required; no default" style="display:block;width:100%;margin-top:4px;"></label>
          <label style="font-size:11px;color:var(--text-muted);">Wall thickness (mm)<input id="pipe-wall-thickness-mm" type="number" step="any" placeholder="Required; no default" style="display:block;width:100%;margin-top:4px;"></label>
          <label style="font-size:11px;color:var(--text-muted);">Young's modulus (GPa)<input id="pipe-youngs-modulus-gpa" type="number" step="any" placeholder="Required; no default" style="display:block;width:100%;margin-top:4px;"></label>
          <label style="font-size:11px;color:var(--text-muted);">Thermal expansion (1/K)<input id="pipe-thermal-expansion-per-k" type="number" step="any" placeholder="Required; no default" style="display:block;width:100%;margin-top:4px;"></label>
          <label style="font-size:11px;color:var(--text-muted);">Design pressure (bar)<input id="pipe-design-pressure-bar" type="number" step="any" placeholder="Required; no default" style="display:block;width:100%;margin-top:4px;"></label>
          <label style="font-size:11px;color:var(--text-muted);">Operating temperature (°C)<input id="pipe-operating-temp-c" type="number" step="any" placeholder="Required; no default" style="display:block;width:100%;margin-top:4px;"></label>
          <label style="font-size:11px;color:var(--text-muted);">Ambient temperature (°C)<input id="pipe-ambient-temp-c" type="number" step="any" placeholder="Required; no default" style="display:block;width:100%;margin-top:4px;"></label>
          <label style="font-size:11px;color:var(--text-muted);">Straight length (m)<input id="pipe-straight-length-m" type="number" step="any" placeholder="Required; no default" style="display:block;width:100%;margin-top:4px;"></label>
          <label style="font-size:11px;color:var(--text-muted);">Corrosion allowance (mm)<input id="pipe-corrosion-allowance-mm" type="number" step="any" placeholder="Required; no default" style="display:block;width:100%;margin-top:4px;"></label>
          <label style="font-size:11px;color:var(--text-muted);">Expansion loop
            <select id="pipe-has-expansion-loop" style="display:block;width:100%;margin-top:4px;" aria-label="Select whether the estimate includes an expansion loop">
              <option value="">Required; select an option</option>
              <option value="true">Yes</option>
              <option value="false">No</option>
            </select>
          </label>
          <label style="font-size:11px;color:var(--text-muted);">Loop height (m; if included)<input id="pipe-loop-height-m" type="number" step="any" placeholder="Required when loop is included" style="display:block;width:100%;margin-top:4px;"></label>
          <label style="font-size:11px;color:var(--text-muted);">Elbow centerline radius (m; if included)<input id="pipe-elbow-radius-m" type="number" step="any" placeholder="Required when loop is included" style="display:block;width:100%;margin-top:4px;"></label>
        </div>
        <button class="btn-primary" id="btn-run-pipe">
          <span>Run experimental estimate</span>
        </button>
        <div id="pipe-telemetry-container"></div>
      </div>

      <div class="param-group">
        <div class="param-group-title">
          <span style="display:inline-flex;align-items:center;gap:6px;"><span class="icon-slot" data-omni-icon="distillation"></span> Crude Distillation Column</span>
          <span class="tag">Unavailable</span>
        </div>
        <div class="sample-status" role="status">
          No sourced crude assay, reviewed column model, or independent fractionation reference is configured.
          The former unverified tray temperatures, flows, and product compositions were withdrawn.
        </div>
        <button class="btn-primary" id="btn-run-hysys" disabled aria-disabled="true" title="Distillation calculations are unavailable">
          <span>Distillation calculation unavailable</span>
        </button>
        <div id="hysys-telemetry-container"></div>
      </div>
    `;

    const chkPipeLoop = document.getElementById('chk-pipe-loop');
    const loopSelEl = document.getElementById('pipe-has-expansion-loop');
    const updatePipingLoopPreview = (hasLoop) => {
      state.manualParams.hasExpansionLoop = Boolean(hasLoop);
      if (viewport3D?.renderPipingLoop3D) {
        viewport3D.renderPipingLoop3D(state.manualParams.hasExpansionLoop ? 40 : 25, 10, 6);
        viewport3D.viewMode = 'shaded';
        viewport3D.wireframeMode = false;
        syncRenderStyleButtons('shaded');
        syncCadFeatureListFromViewport?.({ reset: true });
      }
    };

    chkPipeLoop?.addEventListener('change', (e) => {
      const checked = Boolean(e.target.checked);
      if (loopSelEl) loopSelEl.value = checked ? 'true' : 'false';
      // Loop geometry renders only when explicitly checked.
      if (checked) updatePipingLoopPreview(true);
      else {
        state.manualParams.hasExpansionLoop = false;
        try {
          const vp = viewport3D;
          if (vp && vp.currentMesh && vp.scene) {
            vp.scene.remove(vp.currentMesh);
            vp.currentMesh = null;
          }
          syncCadFeatureListFromViewport?.({ reset: true });
        } catch (_) {}
      }
    });

    loopSelEl?.addEventListener('change', (e) => {
      if (e.target.value !== 'true' && e.target.value !== 'false') return;
      const checked = e.target.value === 'true';
      if (chkPipeLoop) chkPipeLoop.checked = checked;
      if (checked) updatePipingLoopPreview(true);
      else {
        state.manualParams.hasExpansionLoop = false;
        try {
          const vp = viewport3D;
          if (vp && vp.currentMesh && vp.scene) {
            vp.scene.remove(vp.currentMesh);
            vp.currentMesh = null;
          }
          syncCadFeatureListFromViewport?.({ reset: true });
        } catch (_) {}
      }
    });

    let pipeStressSeq = 0;
    document.getElementById('btn-run-pipe')?.addEventListener('click', async () => {
      const btnRunPipe = document.getElementById('btn-run-pipe');
      const inputIds = {
        pipeOuterDiameterMm: 'pipe-outer-diameter-mm',
        nominalWallThicknessMm: 'pipe-wall-thickness-mm',
        youngsModulusGPa: 'pipe-youngs-modulus-gpa',
        thermalExpansionPerK: 'pipe-thermal-expansion-per-k',
        designPressureBar: 'pipe-design-pressure-bar',
        operatingTempC: 'pipe-operating-temp-c',
        ambientTempC: 'pipe-ambient-temp-c',
        straightLengthM: 'pipe-straight-length-m',
        corrosionAllowanceMm: 'pipe-corrosion-allowance-mm',
        loopHeightM: 'pipe-loop-height-m',
        elbowCenterlineRadiusM: 'pipe-elbow-radius-m'
      };
      const params = {};
      for (const [key, id] of Object.entries(inputIds)) {
        const rawValue = document.getElementById(id)?.value;
        if (typeof rawValue === 'string' && rawValue.trim() !== '') params[key] = Number(rawValue);
      }
      const loopSelection = document.getElementById('pipe-has-expansion-loop')?.value;
      params.hasExpansionLoop =
        loopSelection === 'true' ? true : loopSelection === 'false' ? false : Boolean(document.getElementById('chk-pipe-loop')?.checked ?? state.manualParams.hasExpansionLoop);

      const telem = document.getElementById('pipe-telemetry-container');
      if (!window.omniEngAPI?.evaluatePipingStress) {
        if (telem) telem.textContent = 'Experimental piping stress service is unavailable.';
        return;
      }
      const seq = ++pipeStressSeq;
      if (btnRunPipe) btnRunPipe.disabled = true;
      try {
        const res = await window.omniEngAPI.evaluatePipingStress(params);
        if (seq !== pipeStressSeq) return;
        if (res?.success) {
          recordSessionSolve({
            domain: 'oilgas',
            name: 'piping_stress_estimate',
            units: 'MPa',
            input: params
          });
        }
        if (telem) {
          if (!res?.success || !Number.isFinite(res.expansionStress_MPa)) {
            telem.textContent = String(
              res?.error?.message || res?.error || 'Experimental piping stress estimate unavailable.'
            );
            return;
          }
          window.OmniEngineeringResultView?.renderPipingStressResult(res, document, telem);
        }
      } catch (err) {
        if (seq !== pipeStressSeq) return;
        if (telem) {
          telem.textContent = String(err?.message || err || 'Experimental piping stress estimate unavailable.');
        }
      } finally {
        if (seq === pipeStressSeq && btnRunPipe) btnRunPipe.disabled = false;
      }
    });

    // Add Direct Chemical Thermodynamics Inspection Buttons
    const vleBtnRow = document.createElement('div');
    vleBtnRow.style.marginTop = '10px';
    vleBtnRow.style.display = 'flex';
    vleBtnRow.style.flexDirection = 'column';
    vleBtnRow.style.gap = '6px';
    vleBtnRow.innerHTML = `
      <button class="btn-primary" id="btn-inspect-vle" style="display:inline-flex;align-items:center;justify-content:center;gap:6px;background: var(--bg-tertiary); border: 1px solid var(--accent-cyan); color: var(--accent-cyan); margin-top: 0; padding: 6px 10px; font-size: 11px;">
        <span class="icon-slot" data-omni-icon="flowChart"></span> Open VLE Availability Status
      </button>
      <button class="btn-primary" id="btn-inspect-tray" style="display:inline-flex;align-items:center;justify-content:center;gap:6px;background: var(--bg-tertiary); border: 1px solid var(--accent-green); color: var(--accent-green); margin-top: 0; padding: 6px 10px; font-size: 11px;">
        <span class="icon-slot" data-omni-icon="distillation"></span> Open Column Profile Availability Status
      </button>
    `;
    inspectorContainer.appendChild(vleBtnRow);

    document.getElementById('btn-inspect-vle')?.addEventListener('click', () => setViewMode('vle'));
    document.getElementById('btn-inspect-tray')?.addEventListener('click', () => setViewMode('tray'));

    const btnOpenBlankPid = document.createElement('button');
    btnOpenBlankPid.type = 'button';
    btnOpenBlankPid.className = 'btn-primary';
    btnOpenBlankPid.id = 'btn-open-blank-pid-white-sheet';
    btnOpenBlankPid.textContent = 'Open Blank P&ID White Sheet';
    btnOpenBlankPid.style.cssText = 'margin-top:10px;width:100%;';
    btnOpenBlankPid.addEventListener('click', () => {
      _hideStartOverlay();
      setViewMode('pid');
      try {
        const inst = _ensurePidStudioInstance();
        if (inst && typeof inst.createBlankProject === 'function') {
          inst.createBlankProject();
          _resetPidSavedSnapshot();
        }
      } catch (err) {
        console.warn('[Oil & Gas] Blank PID white sheet could not be created:', err?.message || err);
      }
    });
    inspectorContainer.appendChild(btnOpenBlankPid);

    // DOM-only NRTL Binary Activity Calculator (explicit caller inputs required)
    if (typeof document.createElement === 'function') {
      const nrtlGroup = document.createElement('div');
      nrtlGroup.id = 'nrtl-activity-card';
      nrtlGroup.className = 'param-group';
      nrtlGroup.style.marginTop = '10px';
      const nrtlTitle = document.createElement('div');
      nrtlTitle.className = 'param-group-title';
      const titleSpan = document.createElement('span');
      titleSpan.textContent = 'Experimental NRTL Activity Calculator';
      const tagSpan = document.createElement('span');
      tagSpan.className = 'tag';
      tagSpan.textContent = 'Explicit Inputs';
      nrtlTitle.append(titleSpan, tagSpan);

      const nrtlDesc = document.createElement('div');
      nrtlDesc.className = 'sample-status';
      nrtlDesc.textContent =
        'Evaluates binary NRTL liquid activity coefficients (gamma_1, gamma_2) from explicit mole fraction x1, T (K), interaction energies delta_g (J/mol), and non-randomness alpha.';

      const grid = document.createElement('div');
      grid.style.cssText = 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin:8px 0;';
      const makeField = (id, label, placeholder) => {
        const lbl = document.createElement('label');
        lbl.style.cssText = 'font-size:11px;color:var(--text-muted);';
        lbl.textContent = label;
        const inp = document.createElement('input');
        inp.id = id;
        inp.type = 'number';
        inp.step = 'any';
        inp.placeholder = placeholder;
        inp.style.cssText = 'display:block;width:100%;margin-top:3px;';
        lbl.appendChild(inp);
        return { lbl, inp };
      };
      const fX1 = makeField('nrtl-x1', 'Mole frac x1 (0..1)', 'Required; e.g. 0.5');
      const fTemp = makeField('nrtl-temp-k', 'Temperature T (K)', 'Required; e.g. 350');
      const fDg12 = makeField('nrtl-dg12', 'dg12 (J/mol)', 'Required; e.g. 1200');
      const fDg21 = makeField('nrtl-dg21', 'dg21 (J/mol)', 'Required; e.g. 2800');
      const fAlpha = makeField('nrtl-alpha', 'Alpha (alpha12)', 'Required; e.g. 0.3');
      grid.append(fX1.lbl, fTemp.lbl, fDg12.lbl, fDg21.lbl, fAlpha.lbl);

      const btnBar = document.createElement('div');
      btnBar.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;';
      const btnLoadNrtlEx = document.createElement('button');
      btnLoadNrtlEx.type = 'button';
      btnLoadNrtlEx.id = 'btn-load-nrtl-example';
      btnLoadNrtlEx.className = 'btn-secondary';
      btnLoadNrtlEx.style.cssText = 'font-size:11px;padding:5px 8px;';
      btnLoadNrtlEx.textContent = 'Load Binary Example';
      const btnRunNrtl = document.createElement('button');
      btnRunNrtl.type = 'button';
      btnRunNrtl.id = 'btn-run-nrtl';
      btnRunNrtl.className = 'btn-primary';
      btnRunNrtl.style.cssText = 'margin-top:0;flex:1;';
      btnRunNrtl.textContent = 'Calculate NRTL Gamma';
      btnBar.append(btnLoadNrtlEx, btnRunNrtl);

      const nrtlTelem = document.createElement('div');
      nrtlTelem.id = 'nrtl-telemetry-container';
      nrtlTelem.style.cssText = 'margin-top:6px;font-size:11px;color:var(--text-muted);';

      btnLoadNrtlEx.addEventListener('click', () => {
        fX1.inp.value = '0.5';
        fTemp.inp.value = '350';
        fDg12.inp.value = '1200';
        fDg21.inp.value = '2800';
        fAlpha.inp.value = '0.3';
        nrtlTelem.textContent = 'Populated explicit illustrative binary parameters (x1=0.5, T=350 K).';
      });

      btnRunNrtl.addEventListener('click', async () => {
        const x1 = fX1.inp.value.trim() !== '' ? Number(fX1.inp.value) : NaN;
        const T = fTemp.inp.value.trim() !== '' ? Number(fTemp.inp.value) : NaN;
        const dg12 = fDg12.inp.value.trim() !== '' ? Number(fDg12.inp.value) : NaN;
        const dg21 = fDg21.inp.value.trim() !== '' ? Number(fDg21.inp.value) : NaN;
        const a = fAlpha.inp.value.trim() !== '' ? Number(fAlpha.inp.value) : NaN;
        if (
          !Number.isFinite(x1) ||
          x1 < 0 ||
          x1 > 1 ||
          !Number.isFinite(T) ||
          T <= 0 ||
          !Number.isFinite(dg12) ||
          !Number.isFinite(dg21) ||
          !Number.isFinite(a)
        ) {
          nrtlTelem.textContent =
            'Required NRTL inputs missing or invalid: supply 0 <= x1 <= 1, T > 0 K, dg12, dg21, and alpha (or click Load Binary Example).';
          return;
        }
        if (!window.omniEngAPI?.plantNrtlActivity) {
          nrtlTelem.textContent = 'NRTL calculation unavailable.';
          return;
        }
        const seq = ++nrtlRequestSeq;
        btnRunNrtl.disabled = true;
        try {
          const params = {
            liquidComposition: [x1, Number((1 - x1).toFixed(6))],
            temperatureK: T,
            delta_g: [
              [0, dg12],
              [dg21, 0]
            ],
            alpha: [
              [0, a],
              [a, 0]
            ]
          };
          const res = await window.omniEngAPI.plantNrtlActivity(params);
          if (seq !== nrtlRequestSeq || nrtlTelem.isConnected === false || state.currentStudio !== 'oilgas') return;
          if (!res?.success || !Array.isArray(res.activityCoefficients)) {
            nrtlTelem.textContent = String(res?.error?.message || res?.error || 'NRTL calculation unavailable.');
            return;
          }
          recordSessionSolve({
            domain: 'oilgas',
            name: 'nrtl_activity_estimate',
            units: 'dimensionless',
            input: params
          });
          nrtlTelem.textContent = `gamma_1 = ${res.activityCoefficients[0]}, gamma_2 = ${res.activityCoefficients[1]} at T=${res.temperatureK} K (experimental).`;
        } catch (err) {
          if (seq !== nrtlRequestSeq || nrtlTelem.isConnected === false || state.currentStudio !== 'oilgas') return;
          nrtlTelem.textContent = `NRTL error: ${err?.message || String(err)}`;
        } finally {
          if (seq === nrtlRequestSeq && btnRunNrtl.isConnected !== false) {
            btnRunNrtl.disabled = false;
          }
        }
      });

      nrtlGroup.append(nrtlTitle, nrtlDesc, grid, btnBar, nrtlTelem);
      inspectorContainer.appendChild(nrtlGroup);
    }

    if (window.OmniIcons) window.OmniIcons.hydrateAll(inspectorContainer);
  }

  function renderSimulinkInspector() {
    inspectorContainer.innerHTML = `
      <div class="param-group">
        <div class="param-group-title">
          <span style="display:inline-flex;align-items:center;gap:6px;"><span class="icon-slot" data-omni-icon="flowChart"></span> Block Diagram</span>
          <span class="tag">Experimental</span>
        </div>
        <div id="simulink-model-status" class="sample-status" role="status">
          No caller-supplied block model is loaded. This editor accepts dimensionless signals only; simulation time is in seconds.
          Block parameter units follow the fixed experimental contract. It does not infer physical units or validate a physical control system.
        </div>
        <div class="prop-grid-row" style="display:block;margin-top:8px;">
          <label for="simulink-model-json">Block graph JSON</label>
          <textarea id="simulink-model-json" rows="9" maxlength="200000" spellcheck="false" aria-describedby="simulink-model-help" style="display:block;width:100%;margin-top:4px;font-family:monospace;"></textarea>
          <div id="simulink-model-help" class="sample-status">
            Supported acyclic blocks: source_step, source_sine, source_constant, gain, sum, pid, scope. Units: stepTime and PID initialState are s; sine frequency is Hz; PID ki is s^-1; PID kd is s; signal values, gain, PID kp, and limits are dimensionless. The generic integrator is withheld until the graph supports explicit per-port units.
          </div>
          <details class="sample-status" style="margin-top:6px;">
            <summary>Show an illustrative source → gain → scope JSON example</summary>
            <pre style="white-space:pre-wrap;user-select:text;">{
  "blocks": [
    { "id": "step", "type": "source_step", "params": { "stepTime": 0, "initialValue": 0, "finalValue": 1 } },
    { "id": "gain", "type": "gain", "params": { "k": 2 } },
    { "id": "scope", "type": "scope", "params": {} }
  ],
  "connections": [
    { "fromBlock": "step", "toBlock": "gain" },
    { "fromBlock": "gain", "toBlock": "scope" }
  ]
}</pre>
          </details>
        </div>
        <div class="prop-grid-row" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px;">
          <label for="simulink-t-end-seconds">Duration (s)
            <input id="simulink-t-end-seconds" type="number" min="0.000001" max="1000000" step="any" inputmode="decimal" style="display:block;width:100%;">
          </label>
          <label for="simulink-dt-seconds">Time step (s)
            <input id="simulink-dt-seconds" type="number" min="0.000001" max="1000000" step="any" inputmode="decimal" style="display:block;width:100%;">
          </label>
        </div>
        <button class="btn-primary" id="btn-run-simulink" type="button" disabled>
          <span>Run caller-supplied model</span>
        </button>
        <div id="simulink-telemetry-container" class="sample-status" role="status" aria-live="polite"></div>
      </div>
    `;

    const modelInput = document.getElementById('simulink-model-json');
    const tEndInput = document.getElementById('simulink-t-end-seconds');
    const dtInput = document.getElementById('simulink-dt-seconds');
    const runButton = document.getElementById('btn-run-simulink');
    const modelStatus = document.getElementById('simulink-model-status');
    const statusOutput = document.getElementById('simulink-telemetry-container');
    if (modelInput) modelInput.value = state.controls.blockGraphJson;
    if (tEndInput) tEndInput.value = state.controls.blockGraphTEndSeconds;
    if (dtInput) dtInput.value = state.controls.blockGraphDtSeconds;
    if (statusOutput) statusOutput.textContent = state.controls.blockGraphResultSummary;

    ++simulinkRunSeq;
    let graphData = null;
    const updateModel = (resetResult = true) => {
      if (modelInput?.isConnected === false || state.currentStudio !== 'simulink') return;
      if (resetResult) ++simulinkRunSeq;
      const previousGraphText = state.controls.blockGraphJson;
      state.controls.blockGraphJson = modelInput?.value || '';
      state.controls.blockGraphTEndSeconds = tEndInput?.value || '';
      state.controls.blockGraphDtSeconds = dtInput?.value || '';
      if (resetResult) state.controls.blockGraphResultSummary = '';
      graphData = null;
      const graphChanged = previousGraphText !== state.controls.blockGraphJson;
      if (resetResult) blockDiagramUI.clearModel();

      const rawGraph = state.controls.blockGraphJson.trim();
      if (!rawGraph) {
        if (modelStatus) {
          modelStatus.textContent =
            'No caller-supplied block model is loaded. This editor accepts dimensionless signals only; simulation time is in seconds.';
        }
        if (statusOutput) statusOutput.textContent = 'Paste caller-supplied block graph JSON to load a model.';
        if (runButton) runButton.disabled = true;
        return;
      }
      try {
        graphData = JSON.parse(rawGraph);
        if (Array.isArray(graphData?.blocks) && graphData.blocks.length === 0) {
          graphData = null;
          blockDiagramUI.clearModel();
          if (modelStatus) {
            modelStatus.textContent =
              'No caller-supplied block model is loaded. This editor accepts dimensionless signals only; simulation time is in seconds.';
          }
          if (statusOutput)
            statusOutput.textContent = 'Add diagram blocks or paste caller-supplied block graph JSON to load a model.';
          if (runButton) runButton.disabled = true;
          return;
        }
        if (resetResult || graphChanged || blockDiagramUI.blocks.length === 0) {
          blockDiagramUI.loadModel(graphData);
        }
      } catch (error) {
        graphData = null;
        blockDiagramUI.clearModel();
        if (modelStatus) modelStatus.textContent = `No model loaded. ${error.message}`;
        if (statusOutput) statusOutput.textContent = `Model JSON is invalid: ${error.message}`;
        if (runButton) runButton.disabled = true;
        return;
      }

      const tEnd = Number(state.controls.blockGraphTEndSeconds);
      const dt = Number(state.controls.blockGraphDtSeconds);
      const hasTimes =
        state.controls.blockGraphTEndSeconds.trim() !== '' &&
        state.controls.blockGraphDtSeconds.trim() !== '' &&
        Number.isFinite(tEnd) &&
        Number.isFinite(dt) &&
        tEnd > 0 &&
        dt > 0;
      const steps = hasTimes ? Math.ceil(tEnd / dt) : Number.POSITIVE_INFINITY;
      const workUnits = hasTimes ? steps * (graphData.blocks.length + graphData.connections.length) : Infinity;
      const recordedValues = hasTimes ? (steps + 1) * (graphData.blocks.length + 1) : Infinity;
      const withinWorkLimit =
        Number.isSafeInteger(steps) && steps <= 1_000_000 && workUnits <= 10_000_000 && recordedValues <= 2_000_000;
      if (runButton) runButton.disabled = !hasTimes || !withinWorkLimit;
      if (modelStatus) {
        modelStatus.textContent = `Caller-supplied dimensionless graph loaded (${graphData.blocks.length} blocks). Time is interpreted in seconds.`;
      }
      if (statusOutput) {
        statusOutput.textContent =
          !resetResult && state.controls.blockGraphResultSummary
            ? state.controls.blockGraphResultSummary
            : !hasTimes
              ? 'Model loaded. Enter positive duration and time-step values in seconds.'
              : !withinWorkLimit
                ? 'The request exceeds the engine time-step, total-work, or result-size budget.'
                : `Caller model loaded (${graphData.blocks.length} blocks). No simulation has run.`;
      }
    };

    modelInput?.addEventListener('input', () => updateModel(true));
    modelInput?.addEventListener('omni:diagram-sync', () => updateModel(false));
    tEndInput?.addEventListener('input', () => updateModel(true));
    dtInput?.addEventListener('input', () => updateModel(true));
    updateModel(false);

    runButton?.addEventListener('click', async () => {
      if (!graphData) return;
      const tEnd = Number(state.controls.blockGraphTEndSeconds);
      const dt = Number(state.controls.blockGraphDtSeconds);
      if (!window.omniEngAPI?.simulateBlockDiagram) {
        if (statusOutput) statusOutput.textContent = 'The experimental block-diagram engine is unavailable.';
        return;
      }
      const seq = ++simulinkRunSeq;
      const runGraphData = graphData;
      blockDiagramUI.loadModel(runGraphData);
      runButton.disabled = true;
      if (modelInput) modelInput.disabled = true;
      if (tEndInput) tEndInput.disabled = true;
      if (dtInput) dtInput.disabled = true;
      if (statusOutput) statusOutput.textContent = 'Running the caller-supplied experimental graph…';
      try {
        const result = await window.omniEngAPI.simulateBlockDiagram(runGraphData, tEnd, dt);
        if (seq !== simulinkRunSeq || runButton.isConnected === false || state.currentStudio !== 'simulink') return;
        if (
          result?.success === false ||
          !Array.isArray(result.time) ||
          result.time.length === 0 ||
          !result.signals ||
          typeof result.signals !== 'object'
        ) {
          throw new Error(result?.error?.message || 'Block-diagram engine returned no valid simulation trajectory.');
        }
        recordSessionSolve({
          domain: 'controls',
          name: 'block_diagram_simulation',
          units: 's (simulated end time)',
          input: { graphData: runGraphData, tEnd, dt }
        });
        blockDiagramUI.setSimulationResult(result);
        const scopeSummaries = runGraphData.blocks
          .filter((block) => block.type === 'scope')
          .map((block) => {
            const values = result.signals[block.id];
            return Array.isArray(values)
              ? `${block.name || block.id}: ${values[values.length - 1]} (dimensionless)`
              : `${block.name || block.id}: no returned signal`;
          });
        const endTime = result.time[result.time.length - 1];
        state.controls.blockGraphResultSummary =
          `Experimental result: ${result.time.length} returned samples, ending at ${endTime} s.` +
          (scopeSummaries.length
            ? ` Scope outputs: ${scopeSummaries.join('; ')}.`
            : ' This graph has no scope blocks.');
        if (statusOutput) statusOutput.textContent = state.controls.blockGraphResultSummary;
      } catch (error) {
        if (seq !== simulinkRunSeq || runButton.isConnected === false || state.currentStudio !== 'simulink') return;
        state.controls.blockGraphResultSummary = `Simulation failed: ${error.message}`;
        if (statusOutput) statusOutput.textContent = state.controls.blockGraphResultSummary;
      } finally {
        if (seq === simulinkRunSeq && runButton.isConnected !== false) {
          if (modelInput) modelInput.disabled = false;
          if (tEndInput) tEndInput.disabled = false;
          if (dtInput) dtInput.disabled = false;
          updateModel(false);
        }
      }
    });

    if (window.OmniIcons) window.OmniIcons.hydrateAll(inspectorContainer);
  }

  function renderCadInspector() {
    inspectorContainer.innerHTML = `
      <!-- 1. Parametric Feature Operations -->
      <div class="param-group">
        <div class="param-group-title">
          <span style="display:inline-flex;align-items:center;gap:6px;"><span class="icon-slot" data-omni-icon="solidExtrude"></span> Parametric Feature Operations</span>
          <span class="tag">CAD shortcut profiles</span>
        </div>
        
        <div class="param-row" style="margin-bottom: 8px;">
          <label for="slider-cad-extrude-depth" style="font-size: 11px; color: var(--text-muted); display: block; margin-bottom: 3px;">Extrusion Depth (mm): <span id="lbl-cad-extrude-depth" style="color: var(--accent-cyan); font-weight: 600;">50 mm</span></label>
          <input type="range" id="slider-cad-extrude-depth" min="10" max="200" value="50" step="5" style="width: 100%;">
        </div>

        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 8px;">
          <div>
            <label for="select-cad-draft" style="font-size: 10px; color: var(--text-muted);">Draft Angle:</label>
            <select id="select-cad-draft" class="ribbon-select" style="width: 100%; font-size: 11px; padding: 4px 24px 4px 7px;">
              <option value="0">0° (None)</option>
              <option value="3">3° (Molding)</option>
              <option value="5">5° (Die-Cast)</option>
              <option value="10">10° (Draft)</option>
            </select>
          </div>
          <div>
            <label for="select-cad-profile" style="font-size: 10px; color: var(--text-muted);">Profile Shape:</label>
            <select id="select-cad-profile" class="ribbon-select" style="width: 100%; font-size: 11px; padding: 4px 24px 4px 7px;">
              <option value="rect">Rectangle 60x40</option>
              <option value="hex">Hexagon (ISO)</option>
              <option value="flange">Flange Contour</option>
            </select>
          </div>
        </div>

        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px;">
          <button class="btn-primary" id="btn-cad-extrude" style="margin-top: 0; padding: 6px 10px; font-size: 11px;">
            <span class="icon-slot" data-omni-icon="cadExtrude"></span> Extrude Boss
          </button>
          <button class="btn-primary" id="btn-cad-revolve" style="margin-top: 0; padding: 6px 10px; font-size: 11px;">
            <span class="icon-slot" data-omni-icon="cadRevolve"></span> Revolve 360°
          </button>
        </div>

        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-top: 6px;">
          <button class="ribbon-btn" id="btn-cad-shell" style="padding: 6px 10px; font-size: 11px;">
            <span class="icon-slot" data-omni-icon="cadShell"></span> Shell (2mm)
          </button>
          <button class="ribbon-btn" id="btn-cad-fillet" style="padding: 6px 10px; font-size: 11px;">
            <span class="icon-slot" data-omni-icon="fillet"></span> Fillet (R5)
          </button>
        </div>
      </div>

      <!-- 2. Experimental CAM toolpath preview -->
      <div class="param-group">
        <div class="param-group-title">
          <span style="display:inline-flex;align-items:center;gap:6px;"><span class="icon-slot" data-omni-icon="camGcode"></span> Experimental Toolpath Example</span>
          <span class="tag">Unvalidated output</span>
        </div>
        
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 8px;">
          <div>
            <label for="select-cam-tool" style="font-size: 10px; color: var(--text-muted);">Endmill Tool:</label>
            <select id="select-cam-tool" class="ribbon-select" style="width: 100%; font-size: 11px; padding: 4px;">
              <option value="" selected>Select tool</option>
              <option value="flat_endmill:10">Ø10mm Carbide Flat</option>
              <option value="flat_endmill:6">Ø6mm Flat Endmill</option>
              <option value="flat_endmill:16">Ø16mm Rougher</option>
            </select>
          </div>
          <div>
            <label for="input-cam-spindle" style="font-size: 10px; color: var(--text-muted);">Spindle (RPM):</label>
            <input type="number" id="input-cam-spindle" class="ribbon-select" min="1" placeholder="Required" style="width: 100%; font-size: 11px; padding: 4px;">
          </div>
        </div>

        <div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; margin-bottom: 8px;">
          <label style="font-size: 10px; color: var(--text-muted);">Stock X min (mm)<input id="cam-bound-min-x" type="number" step="any" placeholder="Required"></label>
          <label style="font-size: 10px; color: var(--text-muted);">Stock X max (mm)<input id="cam-bound-max-x" type="number" step="any" placeholder="Required"></label>
          <label style="font-size: 10px; color: var(--text-muted);">Stock Y min (mm)<input id="cam-bound-min-y" type="number" step="any" placeholder="Required"></label>
          <label style="font-size: 10px; color: var(--text-muted);">Stock Y max (mm)<input id="cam-bound-max-y" type="number" step="any" placeholder="Required"></label>
          <label style="font-size: 10px; color: var(--text-muted);">Stock Z min (mm)<input id="cam-bound-min-z" type="number" step="any" placeholder="Required"></label>
          <label style="font-size: 10px; color: var(--text-muted);">Stock Z max (mm)<input id="cam-bound-max-z" type="number" step="any" placeholder="Required"></label>
        </div>

        <div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; margin-bottom: 8px;">
          <label style="font-size: 10px; color: var(--text-muted);">Feed (mm/min)<input id="input-cam-feed" type="number" min="0" step="any" placeholder="Required"></label>
          <label style="font-size: 10px; color: var(--text-muted);">Plunge (mm/min)<input id="input-cam-plunge" type="number" min="0" step="any" placeholder="Required"></label>
          <label style="font-size: 10px; color: var(--text-muted);">Stepover (mm)<input id="input-cam-stepover" type="number" min="0" step="any" placeholder="Required"></label>
          <label style="font-size: 10px; color: var(--text-muted);">Stepdown (mm)<input id="input-cam-stepdown" type="number" min="0" step="any" placeholder="Required"></label>
          <label style="font-size: 10px; color: var(--text-muted);">Safe Z (mm)<input id="input-cam-safe-z" type="number" step="any" placeholder="Required"></label>
          <label style="font-size: 10px; color: var(--text-muted);">Program ID<input id="input-cam-program-number" type="text" maxlength="9" placeholder="O1001"></label>
        </div>

        <div style="font-size:10px;color:var(--text-muted);margin-bottom:8px;">The generated example has no machine-specific postprocessor or NC validation and is not ready for machining.</div>
        <div id="cam-input-status" role="status" style="font-size: 10px; color: var(--text-muted); margin-bottom: 6px;">Provide explicit stock and tool inputs.</div>
        <button class="btn-primary" id="btn-generate-cam-toolpath" style="width: 100%; margin-top: 0; padding: 7px; font-size: 11px;">
          <span class="icon-slot" data-omni-icon="camGcode"></span> Generate 3-Axis CNC Toolpath
        </button>

        <div id="cam-telemetry-container" style="margin-top: 8px; display: none;">
          <div style="background: var(--surface-0); border: 1px solid var(--border-color); border-radius: 6px; padding: 8px; font-size: 11px; font-family: monospace;">
            <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
              <span style="color: var(--text-muted);">Cut Time:</span>
              <strong id="cam-cut-time" style="color: var(--ok);">--</strong>
            </div>
            <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
              <span style="color: var(--text-muted);">Path Length:</span>
              <strong id="cam-path-len" style="color: var(--accent-cyan);">--</strong>
            </div>
            <div style="display: flex; justify-content: space-between;">
              <span style="color: var(--text-muted);">MRR:</span>
              <strong id="cam-mrr" style="color: var(--warn);">--</strong>
            </div>
          </div>
        </div>
      </div>

      <!-- 3. Sample B-Rep Primitives -->
      <div class="param-group">
        <div class="param-group-title">
          <span style="display:inline-flex;align-items:center;gap:6px;"><span class="icon-slot" data-omni-icon="cube"></span> Sample B-Rep Primitives</span>
          <span class="tag">Example geometry</span>
        </div>
        <div style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px;">
          <button class="ribbon-btn" id="btn-cad-box" style="font-size: 11px; padding: 5px;">Box</button>
          <button class="ribbon-btn" id="btn-cad-cyl" style="font-size: 11px; padding: 5px;">Cylinder</button>
          <button class="ribbon-btn" id="btn-cad-sph" style="font-size: 11px; padding: 5px;">Sphere</button>
        </div>
      </div>
    `;

    // Sliders & Controls
    const sliderDepth = document.getElementById('slider-cad-extrude-depth');
    const lblDepth = document.getElementById('lbl-cad-extrude-depth');
    if (sliderDepth && lblDepth) {
      sliderDepth.addEventListener('input', () => {
        lblDepth.textContent = `${sliderDepth.value} mm`;
      });
    }

    // Extrude Boss Event
    document.getElementById('btn-cad-extrude')?.addEventListener('click', async () => {
      const depth = parseFloat(sliderDepth ? sliderDepth.value : 50);
      const draft = parseFloat(document.getElementById('select-cad-draft')?.value || 0);
      const shape = document.getElementById('select-cad-profile')?.value || 'rect';

      let profile;
      if (shape === 'hex') {
        profile = [];
        for (let i = 0; i < 6; i++) {
          const a = (i * Math.PI) / 3;
          profile.push({ x: 30 * Math.cos(a), y: 30 * Math.sin(a) });
        }
      } else if (shape === 'flange') {
        profile = [
          { x: -35, y: -25 },
          { x: 35, y: -25 },
          { x: 35, y: -10 },
          { x: 15, y: 10 },
          { x: 15, y: 25 },
          { x: -15, y: 25 },
          { x: -15, y: 10 },
          { x: -35, y: -10 }
        ];
      } else {
        profile = [
          { x: -30, y: -20 },
          { x: 30, y: -20 },
          { x: 30, y: 20 },
          { x: -30, y: 20 }
        ];
      }

      const extrudeFeat =
        typeof addCadFeature === 'function'
          ? addCadFeature({
              type: 'extrude',
              name: `Extrude_${shape.toUpperCase()}`,
              icon: 'cadExtrude',
              params: { width: 60, height: 40, depth, draftAngleDeg: draft, profile, shape }
            })
          : null;

      window.omniSetSolverProgress('Extruding 3D B-Rep Feature Profile...', 40);
      if (window.omniEngAPI?.cadExtrudeProfile) {
        try {
          const res = await window.omniEngAPI.cadExtrudeProfile({
            profile,
            depth,
            draftAngleDeg: draft,
            lengthUnit: 'mm'
          });
          if (extrudeFeat && !isCadFeatureLive(extrudeFeat)) return;
          if (!extrudeFeat && state.currentStudio !== 'universal_cad') return;
          if (res?.success && res.triangles) {
            if (extrudeFeat) {
              if (isCadFeatureLive(extrudeFeat) && typeof cadTrianglesToBufferGeometry === 'function') {
                const brepGeom = cadTrianglesToBufferGeometry(res.triangles);
                if (brepGeom) {
                  extrudeFeat.mesh.geometry?.dispose?.();
                  extrudeFeat.mesh.geometry = brepGeom;
                  viewport3D.currentSolid = extrudeFeat.mesh;
                  renderFeatureTree();
                }
              }
            } else if (state.currentStudio === 'universal_cad') {
              window.viewport3D?.renderBRepSolid(res.triangles, `Extrude_${shape.toUpperCase()}`);
            }
            window.omniSetSolverProgress(`Extrude Complete: Volume ${(res.volume / 1000).toFixed(1)} cm³`, 100, true);
            addAiMessage(
              `[CAD Feature] Extruded <strong>${shape.toUpperCase()}</strong> profile to depth ${depth}mm (Volume: ${(res.volume / 1000).toFixed(2)} cm³). Topology has not been independently validated.`
            );
          }
        } catch (extErr) {
          addAiMessage(`[CAD Feature] Extrude preview ready (${depth} mm). Kernel note: ${extErr?.message || extErr}`);
        }
      } else if (!extrudeFeat) {
        viewport3D.renderSmartphoneCad(60, 40, depth);
      }
    });

    // Revolve 360° Event
    document.getElementById('btn-cad-revolve')?.addEventListener('click', async () => {
      const revolveProfile = [
        { x: 10, y: -25 },
        { x: 24, y: -25 },
        { x: 24, y: 10 },
        { x: 16, y: 25 },
        { x: 10, y: 25 }
      ];
      const revolveFeat =
        typeof addCadFeature === 'function'
          ? addCadFeature({
              type: 'revolve',
              name: 'Rotational_Solid_360',
              icon: 'cadRevolve',
              params: { outerRadius: 24, height: 50, angleDeg: 360, segments: 28 }
            })
          : null;

      window.omniSetSolverProgress('Revolving 2D Profile around Spatial Y-Axis...', 50);
      if (window.omniEngAPI?.cadRevolveProfile) {
        try {
          const res = await window.omniEngAPI.cadRevolveProfile({
            profile: revolveProfile,
            angleDeg: 360,
            axis: 'Y',
            segments: 28,
            lengthUnit: 'mm'
          });
          if (revolveFeat && !isCadFeatureLive(revolveFeat)) return;
          if (!revolveFeat && state.currentStudio !== 'universal_cad') return;
          if (res?.success && res.triangles) {
            if (revolveFeat) {
              if (isCadFeatureLive(revolveFeat) && typeof cadTrianglesToBufferGeometry === 'function') {
                const brepGeom = cadTrianglesToBufferGeometry(res.triangles);
                if (brepGeom) {
                  revolveFeat.mesh.geometry?.dispose?.();
                  revolveFeat.mesh.geometry = brepGeom;
                  viewport3D.currentSolid = revolveFeat.mesh;
                  renderFeatureTree();
                }
              }
            } else if (state.currentStudio === 'universal_cad') {
              window.viewport3D?.renderBRepSolid(res.triangles, 'Rotational_Solid_360');
            }
            window.omniSetSolverProgress('Revolve 360° Complete', 100, true);
            addAiMessage(`[CAD Feature] Generated rotational B-Rep solid with 28 radial segments.`);
          }
        } catch (revErr) {
          addAiMessage(`[CAD Feature] Revolve preview ready (360°). Kernel note: ${revErr?.message || revErr}`);
        }
      }
    });

    // Shell Body Event
    document.getElementById('btn-cad-shell')?.addEventListener('click', async () => {
      const depth = parseFloat(sliderDepth ? sliderDepth.value : 30) || 30;
      const shellFeat =
        typeof addCadFeature === 'function'
          ? addCadFeature({
              type: 'shell',
              name: 'Shelled_Enclosure_2mm',
              icon: 'cadShell',
              params: { width: 60, height: 40, depth, wallThickness: 2.0 }
            })
          : null;

      window.omniSetSolverProgress('Shelling B-Rep Solid (Wall: 2.0mm)...', 50);
      if (window.omniEngAPI?.cadShellBody) {
        try {
          const res = await window.omniEngAPI.cadShellBody({
            width: 60,
            height: 40,
            depth,
            wallThickness: 2.0,
            openFaceIndex: 1,
            lengthUnit: 'mm'
          });
          if (shellFeat && !isCadFeatureLive(shellFeat)) return;
          if (!shellFeat && state.currentStudio !== 'universal_cad') return;
          if (res?.success && res.triangles) {
            if (shellFeat) {
              if (isCadFeatureLive(shellFeat) && typeof cadTrianglesToBufferGeometry === 'function') {
                const brepGeom = cadTrianglesToBufferGeometry(res.triangles);
                if (brepGeom) {
                  shellFeat.mesh.geometry?.dispose?.();
                  shellFeat.mesh.geometry = brepGeom;
                  viewport3D.currentSolid = shellFeat.mesh;
                  renderFeatureTree();
                }
              }
            } else if (state.currentStudio === 'universal_cad') {
              window.viewport3D?.renderBRepSolid(res.triangles, 'Shelled_Enclosure_2mm');
            }
            window.omniSetSolverProgress('Thin-Wall Shell Complete', 100, true);
            addAiMessage(`[CAD Feature] Shelled solid body with uniform 2.0mm wall thickness.`);
          }
        } catch (shErr) {
          addAiMessage(`[CAD Feature] Shell preview ready (2.0 mm wall). Kernel note: ${shErr?.message || shErr}`);
        }
      }
    });

    // Fillet Event
    document.getElementById('btn-cad-fillet')?.addEventListener('click', () => {
      document.getElementById('ribbon-btn-blend')?.click();
    });

    // CAM Toolpath Generator Event
    document.getElementById('btn-generate-cam-toolpath')?.addEventListener('click', async () => {
      const { request: camRequest, reason, missing: missingFromRequest } = getExplicitCamRequest();
      const inputStatus = document.getElementById('cam-input-status');
      const camFieldMap = {
        minX: { id: 'cam-bound-min-x', label: 'Stock X min' },
        maxX: { id: 'cam-bound-max-x', label: 'Stock X max' },
        minY: { id: 'cam-bound-min-y', label: 'Stock Y min' },
        maxY: { id: 'cam-bound-max-y', label: 'Stock Y max' },
        minZ: { id: 'cam-bound-min-z', label: 'Stock Z min' },
        maxZ: { id: 'cam-bound-max-z', label: 'Stock Z max' },
        toolDiameter: { id: 'select-cam-tool', label: 'Endmill Tool' },
        toolType: { id: 'select-cam-tool', label: 'Endmill Tool' },
        spindleRpm: { id: 'input-cam-spindle', label: 'Spindle' },
        feedRateMmMin: { id: 'input-cam-feed', label: 'Feed' },
        plungeRateMmMin: { id: 'input-cam-plunge', label: 'Plunge' },
        stepoverMm: { id: 'input-cam-stepover', label: 'Stepover' },
        stepdownMm: { id: 'input-cam-stepdown', label: 'Stepdown' },
        safeZ: { id: 'input-cam-safe-z', label: 'Safe Z' },
        programNumber: { id: 'input-cam-program-number', label: 'Program ID' }
      };
      if (!camRequest) {
        try {
          let missingKeys = Array.isArray(missingFromRequest) ? [...missingFromRequest] : [];
          if (missingKeys.length === 0 && typeof reason === 'string') {
            const match = reason.match(/missing:\s*([^)]+)\)/);
            if (match) {
              missingKeys = match[1]
                .split(',')
                .map((part) => part.trim())
                .filter(Boolean);
            }
          }
          if (missingKeys.length === 0) missingKeys = ['programNumber'];
          let humanReason = String(reason || 'Enter finite bounds/tool inputs and a valid O-number program ID.');
          for (const [key, entry] of Object.entries(camFieldMap)) {
            humanReason = humanReason.split(key).join(entry.label);
          }
          if (inputStatus) {
            try {
              inputStatus.classList?.add?.('cam-input-status-warn');
              if (inputStatus.style) inputStatus.style.color = 'var(--danger, #dc2626)';
            } catch (_) {}
            inputStatus.textContent = humanReason;
          }
          let firstMissingEl = null;
          for (const key of missingKeys) {
            const entry = camFieldMap[key];
            if (!entry) continue;
            try {
              const el = document.getElementById(entry.id);
              if (el) {
                el.setAttribute?.('aria-invalid', 'true');
                if (!firstMissingEl) firstMissingEl = el;
              }
            } catch (_) {}
          }
          try {
            firstMissingEl?.focus?.();
          } catch (_) {}
        } catch (_) {
          if (inputStatus) inputStatus.textContent = reason;
        }
        window.omniSetSolverProgress('CAM example needs explicit inputs', 100, false);
        return;
      }
      try {
        window.omniSetSolverProgress('Planning caller-specified 3-axis roughing path...', 40);
        if (!window.omniEngAPI?.camGenerateToolpath) throw new Error('CAM IPC route is unavailable.');
        const res = await window.omniEngAPI.camGenerateToolpath(camRequest);
        if (!res?.success || !res.telemetry || !Array.isArray(res.layers)) {
          throw new Error(res?.error?.message || 'CAM route returned no valid toolpath result.');
        }
        recordSessionSolve({
          domain: 'manufacturing',
          name: 'cam_toolpath_planning',
          units: 'mm (total path length)',
          input: camRequest
        });
        const telemBox = document.getElementById('cam-telemetry-container');
        if (telemBox) telemBox.style.display = 'block';
        const elTime = document.getElementById('cam-cut-time');
        const elLen = document.getElementById('cam-path-len');
        const elMrr = document.getElementById('cam-mrr');
        if (elTime) elTime.textContent = `${res.telemetry.estimatedTimeMin} min`;
        if (elLen) elLen.textContent = `${res.telemetry.totalPathLengthMm} mm`;
        if (elMrr) elMrr.textContent = `${res.telemetry.mrrMm3PerMin.toLocaleString()} mm³/min`;
        window.viewport3D?.renderToolpath3D(res.layers);
        try {
          inputStatus?.classList?.remove?.('cam-input-status-warn');
          if (inputStatus?.style) inputStatus.style.color = '';
          for (const entry of Object.values(camFieldMap)) {
            try {
              document.getElementById(entry.id)?.removeAttribute?.('aria-invalid');
            } catch (_) {}
          }
        } catch (_) {}
        if (inputStatus)
          inputStatus.textContent =
            'Experimental path returned from the supplied geometry and tool inputs; not NC validated.';
        window.omniSetSolverProgress(`CAM: ${res.totalGcodeLines} G-Code Lines Generated`, 100, true);
        addAiMessage(
          `[Experimental toolpath example] Generated ${res.totalGcodeLines} illustrative G-code blocks with an estimated cut time of ${res.telemetry.estimatedTimeMin} min. The output has no machine-specific postprocessor or NC validation and is not ready for machining.`
        );
      } catch (error) {
        if (inputStatus) inputStatus.textContent = `CAM example failed: ${error.message}`;
        window.omniSetSolverProgress('CAM example failed', 100, false);
      }
    });

    // Primitives
    document.getElementById('btn-cad-box')?.addEventListener('click', () => {
      if (typeof addCadFeature === 'function') {
        addCadFeature({
          type: 'box',
          name: 'Box_Primitive',
          icon: 'cube',
          params: { width: 80, height: 20, depth: 100 }
        });
      } else {
        viewport3D.renderSmartphoneCad(80, 20, 100);
      }
    });

    document.getElementById('btn-cad-cyl')?.addEventListener('click', () => {
      if (typeof addCadFeature === 'function') {
        addCadFeature({
          type: 'cylinder',
          name: 'Cylinder_Primitive',
          icon: 'cadHole',
          params: { radius: 20, height: 50 }
        });
      } else {
        viewport3D.clearMesh();
        const geom = new THREE.CylinderGeometry(20, 20, 50, 32);
        const mat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, metalness: 0.8 });
        viewport3D.currentMesh = new THREE.Mesh(geom, mat);
        viewport3D.scene.add(viewport3D.currentMesh);
      }
    });

    document.getElementById('btn-cad-sph')?.addEventListener('click', () => {
      if (typeof addCadFeature === 'function') {
        addCadFeature({
          type: 'sphere',
          name: 'Sphere_Primitive',
          icon: 'solid',
          params: { radius: 25 }
        });
      } else {
        viewport3D.clearMesh();
        const geom = new THREE.SphereGeometry(25, 32, 32);
        const mat = new THREE.MeshStandardMaterial({ color: 0x10b981, metalness: 0.8 });
        viewport3D.currentMesh = new THREE.Mesh(geom, mat);
        viewport3D.scene.add(viewport3D.currentMesh);
      }
    });

    appendCadBooleanCsgGroup(inspectorContainer);
    cadInteractiveFeaUi = appendCadInteractiveFeaGroup(inspectorContainer);
    updateCadFacePickUi();

    if (window.OmniIcons) window.OmniIcons.hydrateAll(inspectorContainer);
  }

  function createInspectorParamGroup(iconKey, titleText, tagText) {
    const group = document.createElement('div');
    group.className = 'param-group';

    const titleRow = document.createElement('div');
    titleRow.className = 'param-group-title';

    const labelSpan = document.createElement('span');
    labelSpan.style.cssText = 'display:inline-flex;align-items:center;gap:6px;';
    const iconSlot = document.createElement('span');
    iconSlot.className = 'icon-slot';
    iconSlot.dataset.omniIcon = iconKey;
    labelSpan.appendChild(iconSlot);
    labelSpan.appendChild(document.createTextNode(` ${titleText}`));

    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = tagText;

    titleRow.appendChild(labelSpan);
    titleRow.appendChild(tag);
    group.appendChild(titleRow);
    return group;
  }

  function resolveOccBrepExecutor() {
    return (
      window.omnieng?.domains?.cad?.executeOccBrepOperation ||
      window.electronAPI?.cad?.executeOccBrepOperation ||
      window.omniEngAPI?.domains?.cad?.executeOccBrepOperation ||
      window.omniEngAPI?.executeOccBrepOperation ||
      null
    );
  }

  function loadCsgPreviewSolid(operation, depth, label) {
    const safeDepth = Number.isFinite(depth) && depth > 0 ? depth : 30;
    const solidName = `OCC_${label.replace(/\s+/g, '_')}`;
    if (typeof addCadFeature === 'function') {
      addCadFeature({
        type: 'boolean',
        name: solidName,
        icon: 'cadExtrude',
        params: { operation, width: 60, height: 40, depth: safeDepth, radius: 12 }
      });
      return true;
    }
    if (typeof THREE !== 'undefined' && typeof viewport3D?.loadSolidGeometry === 'function') {
      const baseGeom =
        operation === 'booleanCommon'
          ? new THREE.CylinderGeometry(12, 12, Math.min(safeDepth, 40), 24)
          : new THREE.BoxGeometry(60, 40, safeDepth);
      viewport3D.loadSolidGeometry(baseGeom, solidName);
      if (viewport3D.currentMesh && operation !== 'booleanCommon') {
        const toolEdges = new THREE.EdgesGeometry(new THREE.CylinderGeometry(12, 12, Math.max(safeDepth + 10, 40), 20));
        const toolWire = new THREE.LineSegments(
          toolEdges,
          new THREE.LineBasicMaterial({
            color: operation === 'booleanCut' ? 0xf87171 : 0x34d399,
            transparent: true,
            opacity: 0.75
          })
        );
        toolWire.userData = { isHelper: true, csgToolPreview: operation };
        toolWire.raycast = () => {};
        viewport3D.currentMesh.add(toolWire);
      }
      if (interactiveFacePickEnabled) {
        viewport3D.setInteractiveFacePickMode?.(true);
      }
      return true;
    }
    return false;
  }

  function appendCadBooleanCsgGroup(container) {
    const group = createInspectorParamGroup('cadExtrude', 'B-Rep Boolean CSG', 'OpenCascade B-Rep');
    group.id = 'cad-brep-csg-section';

    const btnGrid = document.createElement('div');
    btnGrid.style.cssText = 'display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;';

    const statusBox = document.createElement('div');
    statusBox.id = 'cad-brep-csg-status';
    statusBox.setAttribute('role', 'status');
    statusBox.setAttribute('aria-live', 'polite');
    statusBox.style.cssText = 'font-size:11px;color:var(--text-muted);margin-top:8px;';
    statusBox.textContent = 'Select Cut, Fuse, or Common to evaluate B-Rep CSG topology and preview the solid.';

    const CSG_OPERATIONS = [
      { id: 'btn-cad-boolean-cut', operation: 'booleanCut', label: 'Cut', title: 'Boolean Cut (Box - Cylinder)' },
      { id: 'btn-cad-boolean-fuse', operation: 'booleanFuse', label: 'Fuse', title: 'Boolean Fuse (Box + Cylinder)' },
      {
        id: 'btn-cad-boolean-common',
        operation: 'booleanCommon',
        label: 'Common',
        title: 'Boolean Common (Box & Cylinder)'
      }
    ];

    const csgButtons = [];
    for (const entry of CSG_OPERATIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = entry.id;
      btn.className = 'ribbon-btn';
      btn.title = entry.title;
      btn.style.cssText = 'font-size:11px;padding:5px;';
      btn.textContent = entry.label;
      csgButtons.push(btn);
      btn.addEventListener('click', async () => {
        const depth = Number(document.getElementById('slider-cad-extrude-depth')?.value) || 30;
        const solidA = { type: 'Box', params: { dx: 60, dy: 40, dz: depth } };
        const solidB = { type: 'Cylinder', params: { radius: 12, height: Math.max(depth + 10, 40) } };
        const previewFeat =
          typeof addCadFeature === 'function'
            ? addCadFeature({
                type: 'boolean',
                name: `OCC_${entry.label}`,
                icon: 'cadExtrude',
                params: { operation: entry.operation, width: 60, height: 40, depth, radius: 12 }
              })
            : null;
        const executeOccBrep = resolveOccBrepExecutor();
        if (typeof executeOccBrep !== 'function') {
          statusBox.textContent = `OpenCascade B-Rep IPC unavailable for Boolean ${entry.label}.`;
          return;
        }
        const seq = ++csgRequestSeq;
        for (const b of csgButtons) b.disabled = true;
        window.omniSetSolverProgress?.(`Executing OCC Boolean ${entry.label}...`, 45);
        try {
          const res = await executeOccBrep({ operation: entry.operation, solidA, solidB });
          if (seq !== csgRequestSeq || statusBox.isConnected === false || state.currentStudio !== 'universal_cad') {
            return;
          }
          if (!res?.success) {
            throw new Error(res?.error?.message || `Boolean ${entry.label} failed.`);
          }
          if (Array.isArray(res.triangles) && res.triangles.length > 0) {
            if (previewFeat) {
              if (isCadFeatureLive(previewFeat) && typeof cadTrianglesToBufferGeometry === 'function') {
                const brepGeom = cadTrianglesToBufferGeometry(res.triangles);
                if (brepGeom) {
                  previewFeat.mesh.geometry?.dispose?.();
                  previewFeat.mesh.geometry = brepGeom;
                  viewport3D.currentSolid = previewFeat.mesh;
                  renderFeatureTree();
                }
              }
            } else if (typeof viewport3D?.renderBRepSolid === 'function') {
              viewport3D.renderBRepSolid(res.triangles, `OCC_${entry.label}`);
            }
          } else if (!previewFeat) {
            loadCsgPreviewSolid(entry.operation, depth, entry.label);
          }
          const solidId = res.solid?.id || entry.operation;
          const vol = Number.isFinite(Number(res.solid?.volume)) ? `${Number(res.solid.volume).toFixed(1)} mm³` : 'n/a';
          const faces = res.topology?.F ?? res.eulerPoincare?.F ?? res.solid?.facesCount ?? '?';
          const edges = res.topology?.E ?? res.eulerPoincare?.E ?? res.solid?.edgesCount ?? '?';
          const verts = res.topology?.V ?? res.eulerPoincare?.V ?? res.solid?.verticesCount ?? '?';
          const eulerText =
            res.eulerPoincare?.valid === true ? 'Euler-Poincare holds' : 'Euler-Poincare check reported mismatch';
          statusBox.textContent = `${entry.title}: ${solidId} (V=${verts}, E=${edges}, F=${faces}, vol=${vol}; ${eulerText}).`;
          window.omniSetSolverProgress?.(`OCC Boolean ${entry.label} Complete`, 100, true);
          addAiMessage(
            `[CAD B-Rep] Executed ${entry.operation} (${solidId}): volume ${vol}, V=${verts}, E=${edges}, F=${faces}, ${eulerText}.`
          );
        } catch (csgErr) {
          if (seq !== csgRequestSeq || statusBox.isConnected === false || state.currentStudio !== 'universal_cad') {
            return;
          }
          statusBox.textContent = `Boolean ${entry.label} error: ${csgErr?.message || 'operation failed'}`;
          window.omniSetSolverProgress?.(`OCC Boolean ${entry.label} Failed`, 100, false);
        } finally {
          if (seq === csgRequestSeq && statusBox.isConnected !== false) {
            for (const b of csgButtons) b.disabled = false;
          }
        }
      });
      btnGrid.appendChild(btn);
    }

    group.appendChild(btnGrid);
    group.appendChild(statusBox);
    container.appendChild(group);
  }

  function appendCadInteractiveFeaGroup(container) {
    const group = createInspectorParamGroup('fea', 'Interactive Face-Pick FEA', 'TET10 Surface BC');
    group.id = 'cad-face-pick-section';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.id = 'btn-cad-face-pick-fea';
    toggleBtn.className = 'ribbon-btn';
    toggleBtn.style.cssText = 'width:100%;font-size:11px;padding:6px 8px;';
    toggleBtn.setAttribute('aria-pressed', interactiveFacePickEnabled ? 'true' : 'false');
    toggleBtn.textContent = interactiveFacePickEnabled
      ? 'Interactive Face-Pick FEA: ON'
      : 'Interactive Face-Pick FEA: OFF';
    toggleBtn.addEventListener('click', () => {
      setInteractiveFacePickEnabled(!interactiveFacePickEnabled);
    });

    const statusEl = document.createElement('div');
    statusEl.id = 'cad-face-pick-status';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    statusEl.style.cssText = 'font-size:11px;color:var(--text-muted);margin-top:6px;';
    statusEl.textContent = interactiveFacePickEnabled
      ? 'Face-pick mode active: click a solid face in the 3D viewport.'
      : 'Enable Face-Pick FEA to click planar faces and assign Fixed Support or Pressure Load.';

    const physicsHost = document.createElement('div');
    physicsHost.id = 'physics-card-host';
    physicsHost.style.marginTop = '8px';

    group.appendChild(toggleBtn);
    group.appendChild(statusEl);
    group.appendChild(physicsHost);
    container.appendChild(group);
    return { btn: toggleBtn, statusEl, physicsHost };
  }

  // --- Render Community Samples ---
  function renderSampleCatalog() {
    sampleContainer.replaceChildren();
    const activeStudio = state.currentStudio || 'aerospace';
    const isRelevantToStudio = (sample) => {
      if (!sample) return false;
      if (sample.studio === activeStudio) return true;
      const tags = Array.isArray(sample.tags) ? sample.tags : [];
      if (activeStudio === 'universal_cad' && tags.includes('CAD')) return true;
      if (activeStudio === 'simulink' && tags.includes('Controls')) return true;
      return false;
    };
    const orderedSamples = [...state.samples].sort((a, b) => {
      const aMatch = isRelevantToStudio(a) ? 0 : 1;
      const bMatch = isRelevantToStudio(b) ? 0 : 1;
      return aMatch - bMatch;
    });
    const samplesHeading = document.querySelector('#sidebar-samples-content .section-label');
    if (samplesHeading) {
      const studioDisplayNames = {
        consumer: 'Consumer',
        eda: 'EDA & Silicon',
        aerospace: 'Aerospace',
        oilgas: 'Plant / Oil & Gas',
        simulink: 'Controls',
        universal_cad: 'Parametric CAD'
      };
      samplesHeading.textContent = `${studioDisplayNames[activeStudio] || 'Workbench'} · Reference Templates (optional)`;
    }
    for (const sample of orderedSamples) {
      const card = document.createElement('div');
      card.className = 'sample-card';
      card.dataset.studio = String(sample.studio || '');
      if (isRelevantToStudio(sample)) {
        card.classList.add('is-current-studio');
      }
      const title = document.createElement('div');
      title.className = 'sample-title';
      title.textContent = String(sample.title ?? 'Untitled Parametric Assembly');
      const status = document.createElement('div');
      status.className = 'sample-status';
      status.textContent = isRelevantToStudio(sample)
        ? 'Active studio · Experimental · Unvalidated'
        : `${String(sample.industry || 'Workbench')} · Experimental · Unvalidated`;
      const description = document.createElement('div');
      description.className = 'sample-desc';
      description.textContent = String(sample.description ?? 'No description was supplied.');
      const tags = document.createElement('div');
      tags.className = 'tag-list';
      for (const value of Array.isArray(sample.tags) ? sample.tags.slice(0, 20) : []) {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = String(value);
        tags.appendChild(tag);
      }
      card.append(title, status, description, tags);
      try {
        card.tabIndex = 0;
        card.setAttribute?.('tabindex', '0');
        card.setAttribute?.('role', 'button');
        card.setAttribute?.('aria-label', String(sample.title ?? 'Untitled Parametric Assembly'));
      } catch (_) {}
      const activateSampleCard = () => {
        document.querySelectorAll('.sample-card').forEach((c) => c.classList.remove('active'));
        card.classList.add('active');
        loadSampleProject(sample);
      };
      card.addEventListener('click', activateSampleCard);
      card.addEventListener?.('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
          e.preventDefault?.();
          activateSampleCard();
        }
      });
      sampleContainer.appendChild(card);
    }
  }

  function loadSampleProject(sample) {
    if (!sample) return;
    if (sample.id === 'sample_camera_lens_50mm') {
      state.manualParams.lensSubTab = 'lens';
      if (sample.cadParams) {
        state.manualParams.lensFStop = sample.cadParams.fStop || 1.4;
        state.manualParams.lensCutawayDeg = Math.round(
          ((sample.cadParams.cutawayAngle || Math.PI / 2) * 180) / Math.PI
        );
        state.manualParams.lensShowRays = sample.cadParams.showRays !== false;
      }
      if (sample.opticsParams) {
        state.manualParams.lensSubjectDist = sample.opticsParams.subjectDistM || 2.0;
      }
      switchStudio('consumer');
      try {
        const cutawayRad = (state.manualParams.lensCutawayDeg * Math.PI) / 180;
        viewport3D.renderCameraLens3D(
          true,
          cutawayRad,
          state.manualParams.lensExplodePercent / 100,
          state.manualParams.lensFStop,
          state.manualParams.lensShowRays
        );
      } catch (_) {}
      syncCadFeatureListFromViewport({ reset: true });
      addAiMessage(
        `Loaded Double-Gauss optical prescription: "${sample.title}". Its values are experimental inputs for the optical workbench; no sourced lens prescription or validated optical result is included.`
      );
      return;
    }
    if (sample.id === 'sample_nasa_space_launch_system') {
      state.manualParams.nasaRocketArticle = 'full_stack';
      switchStudio('aerospace');
      const studio = ensureSpaceshipMissionStudio();
      if (studio) studio.current3DMode = 'full_stack';
      viewport3D.renderNasaSpaceRocket3D('full_stack', studio?.getRenderOptions?.() || {});
      renderAerospaceInspector();
      syncCadFeatureListFromViewport({ reset: true });
      addAiMessage(
        `Loaded parametric aerospace assembly: "${sample.title}". The viewport renders experimental geometry and does not represent an actual vehicle or validated propulsion design.`
      );
      return;
    }
    if (sample.id === 'sample_raptor_propulsion_stand') {
      state.manualParams.nasaRocketArticle = 'engine_macro';
      switchStudio('aerospace');
      viewport3D.renderRaptorTestStand3D();
      renderAerospaceInspector();
      syncCadFeatureListFromViewport({ reset: true });
      addAiMessage(
        `Loaded parametric propulsion assembly: "${sample.title}". The viewport renders experimental geometry and is not a real engine or validated test stand.`
      );
      return;
    }
    if (sample.id === 'sample_quadcopter_fpv_carbon' || sample.id === 'sample_vtol_hybrid_delivery') {
      const spanMm = sample.id === 'sample_vtol_hybrid_delivery' ? 115 : 85;
      state.manualParams.nasaRocketArticle = 'drone';
      switchStudio('aerospace');
      viewport3D.renderDrone3D?.(spanMm);
      renderAerospaceInspector();
      syncCadFeatureListFromViewport({ reset: true });
      addAiMessage(
        `Loaded parametric airframe assembly: "${sample.title}" (${spanMm} mm arm span). Geometry and flight inputs are experimental only.`
      );
      return;
    }
    if (sample.id === 'sample_smartphone_flagship') {
      state.manualParams.lensSubTab = 'phone';
      if (sample.cadParams) {
        if (Number.isFinite(sample.cadParams.width)) state.manualParams.cadWidth = sample.cadParams.width;
        if (Number.isFinite(sample.cadParams.height)) state.manualParams.cadHeight = sample.cadParams.height;
        if (Number.isFinite(sample.cadParams.depth)) state.manualParams.cadDepth = sample.cadParams.depth;
      }
      if (sample.dropParams) {
        if (Number.isFinite(sample.dropParams.dropHeight)) state.manualParams.dropHeight = sample.dropParams.dropHeight;
        if (Number.isFinite(sample.dropParams.phoneMass)) state.manualParams.phoneMassKg = sample.dropParams.phoneMass;
        if (sample.dropParams.impactAngle) state.manualParams.impactAngle = sample.dropParams.impactAngle;
      }
      if (Number.isFinite(sample.pcbLayers)) {
        state.manualParams.pcbLayers = sample.pcbLayers;
      }
      switchStudio('consumer');
      try {
        viewport3D.renderSmartphoneCad(state.manualParams.cadWidth, state.manualParams.cadHeight, state.manualParams.cadDepth);
      } catch (_) {}
      syncCadFeatureListFromViewport({ reset: true });
      addAiMessage(
        `Loaded handset enclosure sample: "${sample.title}". CAD dimensions and experimental drop inputs populated in Consumer Studio.`
      );
      return;
    }
    if (sample.id === 'sample_wearable_smartwatch') {
      state.savedCadAuthoringSnapshot = null;
      state.manualParams.lensSubTab = 'phone';
      if (sample.dropParams) {
        if (Number.isFinite(sample.dropParams.dropHeight)) state.manualParams.dropHeight = sample.dropParams.dropHeight;
        if (Number.isFinite(sample.dropParams.phoneMass)) state.manualParams.phoneMassKg = sample.dropParams.phoneMass;
        if (sample.dropParams.impactAngle) state.manualParams.impactAngle = sample.dropParams.impactAngle;
      }
      if (Number.isFinite(sample.pcbLayers)) {
        state.manualParams.pcbLayers = sample.pcbLayers;
      }
      switchStudio('consumer');
      const watchRadius = Number.isFinite(sample.cadParams?.radius) ? sample.cadParams.radius : 21;
      const watchHeight = Number.isFinite(sample.cadParams?.height) ? sample.cadParams.height : 10.5;
      addCadFeature({
        type: 'cylinder',
        name: 'Wearable_Case_Cylinder',
        icon: 'cadHole',
        resetGroup: true,
        recordHistory: false,
        params: { radius: watchRadius, height: watchHeight }
      });
      addCadFeature({
        type: 'revolve',
        name: 'Wearable_Crystal_Bezel',
        icon: 'cadRevolve',
        recordHistory: false,
        params: { outerRadius: watchRadius + 1.5, height: 4, angleDeg: 360, segments: 32 }
      });
      addAiMessage(
        `Loaded wearable enclosure sample: "${sample.title}" (R=${watchRadius} mm, H=${watchHeight} mm). Bundled values are experimental only.`
      );
      return;
    }
    if (sample.id === 'sample_riscv_soc_tapeout' || sample.id === 'sample_cmos_image_sensor') {
      const rtlSource = typeof sample.verilogSource === 'string' ? sample.verilogSource : '';
      state.activeSampleDrcRules = sample.drcRules ? { ...sample.drcRules } : null;
      cachedEdaStudioState = null;
      savedTxtVerilogDraft = rtlSource;
      switchStudio('eda');
      const txtVerilog = document.getElementById('txt-verilog');
      if (txtVerilog) txtVerilog.value = rtlSource;
      const modalVerilogInput = document.getElementById('verilog-source-input');
      if (modalVerilogInput) modalVerilogInput.value = rtlSource;
      schematicLayoutUI?.setMode?.('eda');
      schematicLayoutUI?.render?.();
      addAiMessage(
        `Loaded semiconductor RTL template: "${sample.title}" (Target ${sample.targetClockMHz || 'unspecified'} MHz). Source populated in Verilog editors; results remain experimental.`
      );
      return;
    }
    if (sample.id === 'sample_crude_distillation_unit') {
      state.manualParams.processParams = sample.processParams ? { ...sample.processParams } : null;
      state.manualParams.feedComposition = sample.feedComposition ? { ...sample.feedComposition } : null;
      switchStudio('oilgas');
      setViewMode('tray', false);
      addAiMessage(
        `Loaded process stream template: "${sample.title}" (${sample.processParams?.trayCount || 30} illustrative stages). Switched to Tray view; calculations remain unavailable without a reviewed column model.`
      );
      return;
    }
    if (sample.id === 'sample_offshore_piping_manifold') {
      const pp = sample.pipingParams || {};
      state.manualParams.hasExpansionLoop = Boolean(pp.hasExpansionLoop);
      switchStudio('oilgas');
      setViewMode('3d', false);
      viewport3D.renderPipingLoop3D?.(pp.hasExpansionLoop ? 40 : 25, 10, 6);
      const fieldMap = {
        pipeOuterDiameterMm: 'pipe-outer-diameter-mm',
        nominalWallThicknessMm: 'pipe-wall-thickness-mm',
        youngsModulusGPa: 'pipe-youngs-modulus-gpa',
        thermalExpansionPerK: 'pipe-thermal-expansion-per-k',
        designPressureBar: 'pipe-design-pressure-bar',
        operatingTempC: 'pipe-operating-temp-c',
        ambientTempC: 'pipe-ambient-temp-c',
        straightLengthM: 'pipe-straight-length-m',
        corrosionAllowanceMm: 'pipe-corrosion-allowance-mm',
        loopHeightM: 'pipe-loop-height-m',
        elbowCenterlineRadiusM: 'pipe-elbow-radius-m'
      };
      for (const [paramKey, elementId] of Object.entries(fieldMap)) {
        const el = document.getElementById(elementId);
        if (el && Number.isFinite(pp[paramKey])) {
          el.value = String(pp[paramKey]);
        }
      }
      const loopSelect = document.getElementById('pipe-has-expansion-loop');
      if (loopSelect && typeof pp.hasExpansionLoop === 'boolean') {
        loopSelect.value = pp.hasExpansionLoop ? 'true' : 'false';
      }
      const loopChk = document.getElementById('chk-pipe-loop');
      if (loopChk) loopChk.checked = Boolean(pp.hasExpansionLoop);
      syncCadFeatureListFromViewport({ reset: true });
      addAiMessage(
        `Loaded piping screening template: "${sample.title}". All 12 explicit piping inputs populated for stress screening (no code compliance claim).`
      );
      return;
    }
    state.manualParams.lensSubTab = 'phone';
    state.savedCadAuthoringSnapshot = null;
    switchStudio(sample.studio || 'universal_cad', true, { reset: true });
    addAiMessage(
      `Loaded parametric engineering assembly: "${sample.title}". Its bundled parameters are experimental; verify and replace them before using any experimental calculation.`
    );
  }

  // --- Left Sidebar Tab Switching: Samples vs Feature Tree DAG ---
  const tabSamples = document.getElementById('tab-samples');
  const tabTree = document.getElementById('tab-tree');
  const sidebarSamplesContent = document.getElementById('sidebar-samples-content');
  const sidebarTreeContent = document.getElementById('sidebar-tree-content');
  const featureTreeContainer = document.getElementById('feature-tree-container');
  let activeSidebarTab = 'samples';
  let cadFeatureCounter = 0;

  function cadTrianglesToBufferGeometry(triangles) {
    if (typeof THREE === 'undefined' || !Array.isArray(triangles) || triangles.length === 0) return null;
    const positions = [];
    for (const tri of triangles) {
      if (!tri) continue;
      let p0;
      let p1;
      let p2;
      if (Array.isArray(tri) && tri.length >= 3) {
        [p0, p1, p2] = tri;
      } else if (tri.a && tri.b && tri.c) {
        p0 = tri.a;
        p1 = tri.b;
        p2 = tri.c;
      } else {
        continue;
      }
      const coords = [p0?.x, p0?.y, p0?.z, p1?.x, p1?.y, p1?.z, p2?.x, p2?.y, p2?.z];
      if (!coords.every(Number.isFinite)) continue;
      positions.push(...coords);
    }
    if (positions.length < 9) return null;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.computeVertexNormals();
    geom.computeBoundingBox();
    geom.computeBoundingSphere();
    return geom;
  }

  function mergeCadGeometries(geomSpecs) {
    if (typeof THREE === 'undefined' || !Array.isArray(geomSpecs) || geomSpecs.length === 0) return null;
    const positions = [];
    const vec = new THREE.Vector3();
    const mat = new THREE.Matrix4();
    const euler = new THREE.Euler();

    for (const spec of geomSpecs) {
      const g = spec?.geometry;
      const posAttr = g?.attributes?.position;
      if (!posAttr) continue;
      const off = spec.offset || [0, 0, 0];
      const rot = spec.rotation || [0, 0, 0];
      euler.set(rot[0] || 0, rot[1] || 0, rot[2] || 0);
      mat.makeRotationFromEuler(euler);
      mat.setPosition(off[0] || 0, off[1] || 0, off[2] || 0);

      const index = g.index;
      const count = index ? index.count : posAttr.count;
      const usable = count - (count % 3);
      for (let i = 0; i < usable; i++) {
        const vertIdx = index ? index.getX(i) : i;
        vec.set(posAttr.getX(vertIdx), posAttr.getY(vertIdx), posAttr.getZ(vertIdx)).applyMatrix4(mat);
        positions.push(vec.x, vec.y, vec.z);
      }
      g.dispose?.();
    }
    if (positions.length < 9) return null;
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    merged.computeVertexNormals();
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    return merged;
  }

  function createCadGeometryForFeature(type, params = {}) {
    if (typeof THREE === 'undefined') return null;
    const clampPos = (val, fallback) => {
      const n = Number(val);
      return Number.isFinite(n) && n > 0 ? n : fallback;
    };

    if (type === 'box') {
      return new THREE.BoxGeometry(clampPos(params.width, 75), clampPos(params.height, 20), clampPos(params.depth, 40));
    }
    if (type === 'cylinder' || type === 'cyl') {
      const r = clampPos(params.radius, 25);
      const h = clampPos(params.height, 60);
      return new THREE.CylinderGeometry(r, r, h, Math.max(12, Math.round(params.segments || 32)));
    }
    if (type === 'sphere' || type === 'sph') {
      return new THREE.SphereGeometry(clampPos(params.radius, 30), 32, 24);
    }
    if (type === 'extrude') {
      const w = clampPos(params.width, 60);
      const h = clampPos(params.height, 40);
      const d = clampPos(params.depth, 25);
      const draft = Number.isFinite(Number(params.draftAngleDeg)) ? Number(params.draftAngleDeg) : 0;
      if (typeof THREE.Shape === 'function' && typeof THREE.ExtrudeGeometry === 'function') {
        const shape = new THREE.Shape();
        if (Array.isArray(params.profile) && params.profile.length >= 3) {
          shape.moveTo(params.profile[0].x, params.profile[0].y);
          for (let i = 1; i < params.profile.length; i++) {
            shape.lineTo(params.profile[i].x, params.profile[i].y);
          }
          shape.closePath();
        } else {
          const hw = w / 2;
          const hh = h / 2;
          shape.moveTo(-hw, -hh);
          shape.lineTo(hw, -hh);
          shape.lineTo(hw, hh);
          shape.lineTo(-hw, hh);
          shape.closePath();
        }
        const bevel = Math.min(8, Math.abs(Math.tan((draft * Math.PI) / 180) * d * 0.25));
        const geom = new THREE.ExtrudeGeometry(shape, {
          depth: d,
          bevelEnabled: bevel > 0.05,
          bevelThickness: Math.max(0.2, bevel),
          bevelSize: Math.max(0.2, bevel),
          bevelSegments: 2
        });
        geom.center?.();
        geom.computeVertexNormals?.();
        return geom;
      }
      return new THREE.BoxGeometry(w, h, d);
    }
    if (type === 'revolve') {
      const outerR = clampPos(params.outerRadius, 24);
      const h = clampPos(params.height, 50);
      const innerR = Math.max(2, Math.min(outerR * 0.45, clampPos(params.innerRadius, outerR * 0.35)));
      const segs = Math.max(8, Math.round(Number(params.segments) || 28));
      const angleDeg = Math.min(360, Math.max(10, Number(params.angleDeg) || 360));
      if (typeof THREE.LatheGeometry === 'function' && typeof THREE.Vector2 === 'function') {
        const pts = [
          new THREE.Vector2(innerR, -h / 2),
          new THREE.Vector2(outerR, -h / 2),
          new THREE.Vector2(outerR, -h * 0.05),
          new THREE.Vector2(outerR * 0.72, h * 0.2),
          new THREE.Vector2(outerR * 0.72, h / 2),
          new THREE.Vector2(innerR, h / 2),
          new THREE.Vector2(innerR, -h / 2)
        ];
        const geom = new THREE.LatheGeometry(pts, segs, 0, (angleDeg * Math.PI) / 180);
        geom.computeVertexNormals?.();
        return geom;
      }
      return new THREE.CylinderGeometry(outerR * 0.75, outerR, h, segs);
    }
    if (type === 'loft') {
      const rBot = clampPos(params.bottomRadius, 30);
      const rTop = clampPos(params.topRadius, 16);
      const h = clampPos(params.height, 45);
      const segs = Math.max(8, Math.round(Number(params.segments) || 24));
      const rings = 8;
      const ringVerts = [];
      for (let i = 0; i <= rings; i++) {
        const t = i / rings;
        const y = -h / 2 + t * h;
        const ring = [];
        for (let j = 0; j < segs; j++) {
          const a = (j / segs) * Math.PI * 2;
          const circX = Math.cos(a) * rTop;
          const circZ = Math.sin(a) * rTop;
          const sqScale = 1 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)), 0.707);
          const botR = rBot * (0.78 + 0.22 * Math.min(1.38, sqScale));
          const botX = Math.cos(a) * botR;
          const botZ = Math.sin(a) * botR;
          ring.push([botX * (1 - t) + circX * t, y, botZ * (1 - t) + circZ * t]);
        }
        ringVerts.push(ring);
      }
      const pos = [];
      const pushTri = (a, b, c) => pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      for (let i = 0; i < rings; i++) {
        for (let j = 0; j < segs; j++) {
          const jNext = (j + 1) % segs;
          const v00 = ringVerts[i][j];
          const v01 = ringVerts[i][jNext];
          const v10 = ringVerts[i + 1][j];
          const v11 = ringVerts[i + 1][jNext];
          pushTri(v00, v10, v11);
          pushTri(v00, v11, v01);
        }
      }
      const botCenter = [0, -h / 2, 0];
      const topCenter = [0, h / 2, 0];
      for (let j = 0; j < segs; j++) {
        const jNext = (j + 1) % segs;
        pushTri(botCenter, ringVerts[0][j], ringVerts[0][jNext]);
        pushTri(topCenter, ringVerts[rings][jNext], ringVerts[rings][j]);
      }
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geom.computeVertexNormals();
      geom.computeBoundingBox();
      geom.computeBoundingSphere();
      return geom;
    }
    if (type === 'sweep') {
      const tubeR = clampPos(params.tubeRadius, 8);
      const span = clampPos(params.pathSpan, 70);
      if (typeof THREE.CatmullRomCurve3 === 'function' && typeof THREE.TubeGeometry === 'function') {
        const curve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(-span * 0.5, -span * 0.22, 0),
          new THREE.Vector3(-span * 0.16, span * 0.24, span * 0.14),
          new THREE.Vector3(span * 0.16, -span * 0.14, -span * 0.14),
          new THREE.Vector3(span * 0.5, span * 0.22, 0)
        ]);
        const geom = new THREE.TubeGeometry(curve, 32, tubeR, 14, false);
        geom.computeVertexNormals?.();
        return geom;
      }
      return new THREE.CylinderGeometry(tubeR, tubeR, span, 20);
    }
    if (type === 'shell') {
      const w = clampPos(params.width, 60);
      const h = clampPos(params.height, 40);
      const d = clampPos(params.depth, 30);
      const t = Math.min(clampPos(params.wallThickness, 1.5), Math.min(w, h, d) * 0.35);
      const wallH = Math.max(0.5, h - t);
      const innerD = Math.max(0.5, d - 2 * t);
      return mergeCadGeometries([
        { geometry: new THREE.BoxGeometry(w, t, d), offset: [0, -h / 2 + t / 2, 0] },
        { geometry: new THREE.BoxGeometry(w, wallH, t), offset: [0, t / 2, d / 2 - t / 2] },
        { geometry: new THREE.BoxGeometry(w, wallH, t), offset: [0, t / 2, -d / 2 + t / 2] },
        { geometry: new THREE.BoxGeometry(t, wallH, innerD), offset: [-w / 2 + t / 2, t / 2, 0] },
        { geometry: new THREE.BoxGeometry(t, wallH, innerD), offset: [w / 2 - t / 2, t / 2, 0] }
      ]);
    }
    if (type === 'chamfer' || type === 'fillet') {
      const w = clampPos(params.width, 30);
      const h = clampPos(params.height, 30);
      const d = clampPos(params.depth, 30);
      const c = Math.min(clampPos(params.distance ?? params.radius, 2.0), Math.min(w, h, d) * 0.3);
      if (typeof THREE.Shape === 'function' && typeof THREE.ExtrudeGeometry === 'function') {
        const hw = Math.max(1, w / 2 - c);
        const hh = Math.max(1, h / 2 - c);
        const shape = new THREE.Shape();
        shape.moveTo(-hw, -hh);
        shape.lineTo(hw, -hh);
        shape.lineTo(hw, hh);
        shape.lineTo(-hw, hh);
        shape.closePath();
        const geom = new THREE.ExtrudeGeometry(shape, {
          depth: Math.max(1, d - 2 * c),
          bevelEnabled: true,
          bevelThickness: c,
          bevelSize: c,
          bevelSegments: type === 'fillet' ? 4 : 1
        });
        geom.center?.();
        geom.computeVertexNormals?.();
        return geom;
      }
      return new THREE.BoxGeometry(w, h, d);
    }
    if (type === 'boolean') {
      const op = params.operation || 'booleanCut';
      const w = clampPos(params.width, 60);
      const h = clampPos(params.height, 40);
      const d = clampPos(params.depth, 30);
      const r = Math.min(clampPos(params.radius, 12), Math.min(w, h) * 0.42);
      if (op === 'booleanCommon') {
        return new THREE.CylinderGeometry(r, r, Math.min(h, d), 28);
      }
      if (op === 'booleanFuse') {
        return mergeCadGeometries([
          { geometry: new THREE.BoxGeometry(w, h, d), offset: [0, 0, 0] },
          { geometry: new THREE.CylinderGeometry(r, r, Math.max(h + 14, 42), 24), offset: [0, 0, 0] }
        ]);
      }
      if (
        typeof THREE.Shape === 'function' &&
        typeof THREE.Path === 'function' &&
        typeof THREE.ExtrudeGeometry === 'function'
      ) {
        const shape = new THREE.Shape();
        const hw = w / 2;
        const hh = h / 2;
        shape.moveTo(-hw, -hh);
        shape.lineTo(hw, -hh);
        shape.lineTo(hw, hh);
        shape.lineTo(-hw, hh);
        shape.closePath();
        const hole = new THREE.Path();
        hole.absarc(0, 0, r, 0, Math.PI * 2, true);
        shape.holes.push(hole);
        const geom = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false, curveSegments: 24 });
        geom.center?.();
        geom.computeVertexNormals?.();
        return geom;
      }
      return new THREE.BoxGeometry(w, h, d);
    }
    if (type === 'pattern') {
      const count = Math.max(2, Math.min(20, Math.round(Number(params.count) || 3)));
      const spacing = clampPos(params.spacingMm, 28);
      const r = clampPos(params.radius, 32);
      const w = clampPos(params.width, 16);
      const h = clampPos(params.height, 20);
      const d = clampPos(params.depth, 16);
      const mode = params.mode === 'circular' ? 'circular' : 'linear';
      const specs = [];
      for (let i = 0; i < count; i++) {
        if (mode === 'circular') {
          const a = (i / count) * Math.PI * 2;
          specs.push({
            geometry: new THREE.BoxGeometry(w, h, d),
            offset: [Math.cos(a) * r, 0, Math.sin(a) * r],
            rotation: [0, -a, 0]
          });
        } else {
          const x = (i - (count - 1) / 2) * spacing;
          specs.push({
            geometry: new THREE.BoxGeometry(w, h, d),
            offset: [x, 0, 0]
          });
        }
      }
      return mergeCadGeometries(specs);
    }
    return new THREE.BoxGeometry(clampPos(params.width, 60), clampPos(params.height, 30), clampPos(params.depth, 40));
  }

  function formatCadFeatureSummary(type, params = {}) {
    if (type === 'box') return `${params.width || 75}x${params.height || 20}x${params.depth || 40} mm`;
    if (type === 'cylinder' || type === 'cyl') return `R=${params.radius || 25} H=${params.height || 60} mm`;
    if (type === 'sphere' || type === 'sph') return `R=${params.radius || 30} mm`;
    if (type === 'extrude')
      return `D=${params.depth || 25} mm${params.draftAngleDeg ? ` (${params.draftAngleDeg}°)` : ''}`;
    if (type === 'revolve') return `${params.angleDeg || 360}° R=${params.outerRadius || 24} mm`;
    if (type === 'loft') return `R=${params.bottomRadius || 30}->${params.topRadius || 16} H=${params.height || 45} mm`;
    if (type === 'sweep') return `R=${params.tubeRadius || 8} L=${params.pathSpan || 70} mm`;
    if (type === 'shell') return `t=${params.wallThickness || 1.5} mm`;
    if (type === 'chamfer' || type === 'fillet')
      return `${type === 'fillet' ? 'R' : 'C'}=${params.distance ?? params.radius ?? 2} mm`;
    if (type === 'boolean') return `${params.operation || 'booleanCut'}`;
    if (type === 'pattern') return `${params.mode || 'linear'} x${params.count || 3}`;
    return 'parametric';
  }

  function ensureCadAuthoringGroup({ resetIfNotAuthoring = true } = {}) {
    if (!viewport3D || typeof THREE === 'undefined') return null;
    const existing = viewport3D.currentMesh;
    const isAuthoring = Boolean(
      existing && typeof existing === 'object' && existing.userData?.isCadAuthoringGroup === true
    );
    if (isAuthoring) return existing;
    if (!resetIfNotAuthoring) return null;

    viewport3D.clearMesh?.();
    const group = new THREE.Group();
    group.name = 'CAD_Authoring_Part';
    group.userData = {
      isCadAuthoringGroup: true,
      isEngineeringPart: true,
      isPickableSolid: true,
      partName: 'CAD Authoring Part'
    };
    viewport3D.currentMesh = group;
    if (typeof viewport3D.scene?.add === 'function') {
      viewport3D.scene.add(group);
    }
    state.cadFeatureList = [];
    state.selectedCadFeatureId = null;
    return group;
  }

  function createCadFeatureMaterial(type) {
    const colorMap = {
      box: 0x38bdf8,
      cylinder: 0x0ea5e9,
      sphere: 0x10b981,
      extrude: 0x2563eb,
      revolve: 0x06b6d4,
      loft: 0x8b5cf6,
      sweep: 0x14b8a6,
      shell: 0x6366f1,
      chamfer: 0xf59e0b,
      fillet: 0xf97316,
      boolean: 0x3b82f6,
      pattern: 0x22c55e
    };
    return new THREE.MeshStandardMaterial({
      color: colorMap[type] ?? 0x38bdf8,
      metalness: 0.45,
      roughness: 0.35
    });
  }

  function rebuildCadFeatureMesh(feature) {
    if (!feature || !feature.mesh) return false;
    const newGeom = createCadGeometryForFeature(feature.type, feature.params || {});
    if (!newGeom) return false;
    feature.mesh.geometry?.dispose?.();
    feature.mesh.geometry = newGeom;
    feature.label = formatCadFeatureSummary(feature.type, feature.params);
    if (feature.mesh.userData) {
      feature.mesh.userData.featureParams = { ...(feature.params || {}) };
    }
    if (viewport3D) {
      if (state.selectedCadFeatureId === feature.id) {
        viewport3D.currentSolid = feature.mesh;
      }
      viewport3D._faceCache = null;
    }
    return true;
  }

  function selectCadFeature(featureId) {
    const feature = (state.cadFeatureList || []).find((item) => item.id === featureId);
    if (!feature) return false;
    state.selectedCadFeatureId = feature.id;
    renderFeatureTree();
    if (feature.mesh && typeof feature.mesh === 'object') {
      if (feature.mesh.geometry?.attributes?.position) {
        viewport3D.currentSolid = feature.mesh;
      }
      viewport3D.selectPart?.(feature.mesh);
      renderPropertyGrid(
        {
          id: feature.mesh.uuid || feature.id,
          cadFeatureId: feature.id,
          name: feature.name,
          material: feature.mesh.userData?.materialName || 'Unspecified illustrative material',
          category: feature.mesh.userData?.category || `CAD Feature (${feature.type})`,
          position: feature.mesh.position
            ? { x: feature.mesh.position.x || 0, y: feature.mesh.position.y || 0, z: feature.mesh.position.z || 0 }
            : { x: 0, y: 0, z: 0 },
          userData: feature.mesh.userData
        },
        true
      );
    }
    return true;
  }

  function toggleCadFeatureVisibility(featureId) {
    const feature = (state.cadFeatureList || []).find((item) => item.id === featureId);
    if (!feature) return false;
    const nextVisible = feature.visible === false;
    feature.visible = nextVisible;
    feature.suppressed = !nextVisible;
    if (feature.mesh && typeof feature.mesh === 'object') {
      feature.mesh.visible = nextVisible;
    }
    renderFeatureTree();
    addAiMessage(`[Feature Tree] ${feature.name} ${nextVisible ? 'shown' : 'hidden / suppressed'} in 3D viewport.`);
    return true;
  }

  function addCadFeature({ type, name, params = {}, icon = 'cube', resetGroup = false, recordHistory = true } = {}) {
    if (typeof THREE === 'undefined' || !viewport3D) return null;
    if (!resetGroup) {
      restorePreFeaSceneIfActive();
    } else {
      restorePreFeaSceneIfActive({ discardOnly: true });
    }
    const beforeSnap = recordHistory !== false ? captureModelHistorySnapshot() : null;
    if (resetGroup && typeof viewport3D.clearMesh === 'function') {
      viewport3D.clearMesh();
      state.cadFeatureList = [];
      state.selectedCadFeatureId = null;
    }
    const group = ensureCadAuthoringGroup({ resetIfNotAuthoring: true });
    if (!group) return null;

    cadFeatureCounter += 1;
    const cleanType = String(type || 'box').toLowerCase();
    const featId = `cad_${cleanType}_${cadFeatureCounter}`;
    const featName = name || `${cleanType.charAt(0).toUpperCase() + cleanType.slice(1)}_${cadFeatureCounter}`;
    const featParams = { ...params };
    const geom = createCadGeometryForFeature(cleanType, featParams);
    if (!geom) return null;

    const mat = createCadFeatureMaterial(cleanType);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = featName;
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const existingCount = state.cadFeatureList.length;
    if (
      existingCount > 0 &&
      ['box', 'cylinder', 'cyl', 'sphere', 'sph', 'extrude', 'revolve', 'loft', 'sweep'].includes(cleanType)
    ) {
      mesh.position.set(existingCount * 55, 0, 0);
    }

    mesh.userData = {
      isEngineeringPart: true,
      isPickableSolid: true,
      partName: featName,
      materialName: 'Unspecified illustrative material',
      category: `CAD Feature (${cleanType})`,
      cadFeatureId: featId,
      cadFeatureType: cleanType,
      featureParams: featParams
    };

    group.add(mesh);
    viewport3D.currentSolid = mesh;
    viewport3D._faceCache = null;

    const entry = {
      id: featId,
      name: featName,
      type: cleanType,
      icon,
      label: formatCadFeatureSummary(cleanType, featParams),
      visible: true,
      suppressed: false,
      params: featParams,
      mesh
    };
    state.cadFeatureList.push(entry);
    state.selectedCadFeatureId = featId;
    renderFeatureTree();
    selectCadFeature(featId);
    viewport3D.setViewportStats?.(`CAD Feature Tree: ${entry.name} (${entry.label})`);
    if (state.currentStudio === 'universal_cad') {
      snapshotCadAuthoringForSwitch();
    }
    if (beforeSnap) {
      pushModelUndoEntry(`Add ${entry.name}`, beforeSnap);
    }
    return entry;
  }

  function isCadFeatureLive(feat) {
    return Boolean(
      feat &&
      feat.mesh &&
      state.currentStudio === 'universal_cad' &&
      Array.isArray(state.cadFeatureList) &&
      state.cadFeatureList.includes(feat)
    );
  }

  function syncCadFeatureListFromViewport({ reset = false } = {}) {
    if (!viewport3D) {
      renderFeatureTree();
      return;
    }
    const meshRoot = viewport3D.currentMesh;
    const isAuthoring = Boolean(
      meshRoot && typeof meshRoot === 'object' && meshRoot.userData?.isCadAuthoringGroup === true
    );
    if (isAuthoring && !reset) {
      renderFeatureTree();
      return;
    }
    if (state.currentStudio === 'aerospace') {
      const aeroSynced = [];
      const aeroSeen = new Set();
      const rootFallback = Boolean(meshRoot && meshRoot.userData?.isIllustrativeFallback === true);
      const visitAero = (obj) => {
        if (!obj || typeof obj !== 'object' || aeroSeen.has(obj)) return;
        aeroSeen.add(obj);
        const ud = obj.userData || {};
        if (ud.isHelper === true || ud.isGizmoHandle === true || ud.isGridHelper === true) return;
        if (ud.isIllustrativeFallback === true) return;
        const isTaggedPart = Boolean(
          obj !== meshRoot &&
          !ud.parentComponentId &&
          (ud.componentId || ud.partNumber || (ud.isEngineeringPart === true && obj.isMesh))
        );
        if (isTaggedPart) {
          const idx = aeroSynced.length + 1;
          const featId = ud.componentId || ud.cadFeatureId || ud.partNumber || obj.uuid || `aero_part_${idx}`;
          ud.cadFeatureId = featId;
          aeroSynced.push({
            id: featId,
            name: ud.partName || ud.entityName || obj.name || `Aerospace Part ${idx}`,
            type: ud.category || ud.subsystem || 'assembly',
            icon: 'cube',
            label: ud.partNumber || ud.materialName || 'Aerospace Assembly',
            visible: obj.visible !== false,
            suppressed: obj.visible === false,
            params: null,
            mesh: obj
          });
          return;
        }
        if (Array.isArray(obj.children)) {
          for (const child of obj.children) visitAero(child);
        }
      };
      if (meshRoot && typeof meshRoot === 'object' && !rootFallback) {
        visitAero(meshRoot);
      }
      if (aeroSynced.length > 0) {
        state.cadFeatureList = aeroSynced;
        state.selectedCadFeatureId = aeroSynced[0]?.id || null;
      } else if (reset) {
        state.cadFeatureList = [];
        state.selectedCadFeatureId = null;
      }
      renderFeatureTree();
      return;
    }

    const synced = [];
    const seen = new Set();
    const visit = (obj) => {
      if (!obj || typeof obj !== 'object' || seen.has(obj)) return;
      seen.add(obj);
      const ud = obj.userData || {};
      if (ud.isHelper === true || ud.isGizmoHandle === true || ud.isGridHelper === true) return;
      if (obj.isLine || obj.isLineSegments || obj.isPoints) return;
      if (obj.isMesh && obj.geometry?.attributes?.position) {
        const idx = synced.length + 1;
        const featId = ud.cadFeatureId || obj.uuid || `scene_part_${idx}`;
        ud.cadFeatureId = featId;
        synced.push({
          id: featId,
          name: ud.partName || obj.name || `Part_${idx}`,
          type: ud.cadFeatureType || 'body',
          icon: 'cube',
          label: ud.partNumber || `${obj.geometry.attributes.position.count} verts`,
          visible: obj.visible !== false,
          suppressed: obj.visible === false,
          params: ud.featureParams ? { ...ud.featureParams } : null,
          mesh: obj
        });
      }
      if (Array.isArray(obj.children)) {
        for (const child of obj.children) visit(child);
      }
    };
    if (meshRoot && typeof meshRoot === 'object') {
      visit(meshRoot);
    }
    if (reset || synced.length > 0) {
      state.cadFeatureList = synced;
      state.selectedCadFeatureId = synced[0]?.id || null;
    }
    renderFeatureTree();
  }

  function serializeObjectToAsciiStl(rootObj, solidName = 'omnieng_export') {
    const safeName = String(solidName || 'omnieng_export').replace(/[^A-Za-z0-9_.-]/g, '_');
    const lines = [`solid ${safeName}`];
    let triangleCount = 0;
    let meshCount = 0;

    if (rootObj && typeof rootObj === 'object' && typeof THREE !== 'undefined') {
      const seen = new Set();
      const vA = new THREE.Vector3();
      const vB = new THREE.Vector3();
      const vC = new THREE.Vector3();
      const cb = new THREE.Vector3();
      const ab = new THREE.Vector3();

      const walk = (node, parentVisible) => {
        if (!node || typeof node !== 'object' || seen.has(node)) return;
        seen.add(node);
        const nodeVisible = parentVisible && node.visible !== false;
        if (!nodeVisible) return;

        const ud = node.userData || {};
        if (ud.isHelper === true || ud.isGizmoHandle === true || ud.isGridHelper === true) return;
        if (node.isLine || node.isLineSegments || node.isPoints) return;

        if (node.isMesh && node.geometry?.attributes?.position) {
          node.updateWorldMatrix?.(true, false);
          const worldMat = node.matrixWorld;
          const pos = node.geometry.attributes.position;
          const index = node.geometry.index;
          const triTotal = Math.floor((index ? index.count : pos.count) / 3);
          if (triTotal > 0) meshCount += 1;

          for (let t = 0; t < triTotal; t++) {
            const ia = index ? index.getX(t * 3) : t * 3;
            const ib = index ? index.getX(t * 3 + 1) : t * 3 + 1;
            const ic = index ? index.getX(t * 3 + 2) : t * 3 + 2;
            vA.set(pos.getX(ia), pos.getY(ia), pos.getZ(ia));
            vB.set(pos.getX(ib), pos.getY(ib), pos.getZ(ib));
            vC.set(pos.getX(ic), pos.getY(ic), pos.getZ(ic));
            if (worldMat) {
              vA.applyMatrix4(worldMat);
              vB.applyMatrix4(worldMat);
              vC.applyMatrix4(worldMat);
            }
            cb.subVectors(vC, vB);
            ab.subVectors(vA, vB);
            cb.cross(ab);
            if (cb.lengthSq() > 1e-18) cb.normalize();
            else cb.set(0, 0, 1);

            lines.push(
              `  facet normal ${cb.x.toFixed(6)} ${cb.y.toFixed(6)} ${cb.z.toFixed(6)}`,
              '    outer loop',
              `      vertex ${vA.x.toFixed(6)} ${vA.y.toFixed(6)} ${vA.z.toFixed(6)}`,
              `      vertex ${vB.x.toFixed(6)} ${vB.y.toFixed(6)} ${vB.z.toFixed(6)}`,
              `      vertex ${vC.x.toFixed(6)} ${vC.y.toFixed(6)} ${vC.z.toFixed(6)}`,
              '    endloop',
              '  endfacet'
            );
            triangleCount += 1;
          }
        }
        if (Array.isArray(node.children)) {
          for (const child of node.children) walk(child, nodeVisible);
        }
      };

      walk(rootObj, true);
    }

    lines.push(`endsolid ${safeName}`);
    return {
      filename: `${safeName}.stl`,
      triangleCount,
      meshCount,
      stlText: lines.join('\n')
    };
  }

  function exportActiveModelToStl() {
    try {
      const sourceRoot = viewport3D?.currentMesh || viewport3D?.scene || null;
      const solidName = `omnieng_${String(state.currentStudio || 'cad')}_export`;
      const exported = serializeObjectToAsciiStl(sourceRoot, solidName);
      window.__omniLastExportedStl = {
        filename: exported.filename,
        triangleCount: exported.triangleCount,
        meshCount: exported.meshCount,
        byteLength: exported.stlText.length,
        stlText: exported.stlText
      };
      if (exported.triangleCount === 0) {
        addAiMessage('[Export STL] No visible 3D mesh geometry is available to tessellate.');
        return exported;
      }
      let downloadInvoked = false;
      if (typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const blob = new Blob([exported.stlText], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        try {
          const a = document.createElement('a');
          a.href = url;
          a.download = exported.filename;
          if (typeof a.click === 'function') {
            a.click();
            downloadInvoked = true;
          }
        } finally {
          URL.revokeObjectURL?.(url);
        }
      }
      if (!downloadInvoked) {
        addAiMessage('[Export STL] Download unavailable: no download trigger was available in this build.');
        return exported;
      }
      window.omniSetSolverProgress?.(`STL Exported (${exported.triangleCount} triangles)`, 100, true);
      addAiMessage(
        `[Export STL] Exported tessellated facet mesh <code>${exported.filename}</code> (${exported.triangleCount} triangles across ${exported.meshCount} visible mesh(es), ASCII STL format).`
      );
      return exported;
    } catch (err) {
      addAiMessage(`[Export STL] Failed: ${err?.message || err}`);
      return undefined;
    }
  }

  let cadFeatureDragId = null;

  function commitCadFeatureReorder(fromIndex, toIndex) {
    if (!Array.isArray(state.cadFeatureList)) return false;
    if (!Number.isInteger(fromIndex) || !Number.isInteger(toIndex)) return false;
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= state.cadFeatureList.length ||
      toIndex >= state.cadFeatureList.length
    ) {
      return false;
    }
    if (fromIndex === toIndex) return false;
    const beforeSnap = captureModelHistorySnapshot();
    const [moved] = state.cadFeatureList.splice(fromIndex, 1);
    if (!moved) return false;
    state.cadFeatureList.splice(toIndex, 0, moved);
    renderFeatureTree();
    snapshotCadAuthoringForSwitch();
    pushModelUndoEntry(`Reorder ${moved.id || 'feature'}`, beforeSnap);
    try {
      if (typeof window !== 'undefined' && typeof window.omniSetSolverProgress === 'function') {
        window.omniSetSolverProgress('Reordered — list order only; geometry unchanged.', 100, true);
      }
    } catch (_) {}
    try {
      const label = document.getElementById('job-name-label');
      if (label) label.textContent = 'Reordered — list order only; geometry unchanged.';
    } catch (_) {}
    return true;
  }

  async function renderFeatureTree() {
    if (!featureTreeContainer) return;
    featureTreeContainer.replaceChildren();
    const header = document.createElement('div');
    header.className = 'section-label';
    header.textContent = `Model Feature History (${String(state.currentStudio || 'aerospace').toUpperCase()})`;
    featureTreeContainer.appendChild(header);

    const list = Array.isArray(state.cadFeatureList) ? state.cadFeatureList : [];
    if (list.length === 0) {
      const statusCard = document.createElement('div');
      statusCard.className = 'feature-tree-status-card';
      statusCard.textContent =
        state.currentStudio !== 'aerospace'
          ? 'No saved project feature history is loaded for this workbench.'
          : 'No source-verified or caller-supplied feature history is loaded. The viewport shows illustrative geometry only.';
      featureTreeContainer.appendChild(statusCard);
      return;
    }

    const summary = document.createElement('div');
    summary.className = 'feature-tree-status-card';
    const visibleCount = list.filter((f) => f.visible !== false && !f.suppressed).length;
    summary.textContent = `${visibleCount}/${list.length} active feature(s) in current assembly`;
    featureTreeContainer.appendChild(summary);

    for (const feature of list) {
      const isHidden = feature.visible === false || feature.suppressed === true;
      const isSelected = state.selectedCadFeatureId === feature.id;

      const row = document.createElement('div');
      row.className = 'feature-tree-node';
      if (isSelected) row.classList.add('active');
      if (isHidden) row.classList.add('is-suppressed');
      if (row.dataset) row.dataset.featureId = feature.id;
      row.setAttribute?.('role', 'button');
      row.tabIndex = 0;
      try {
        row.draggable = true;
        row.setAttribute?.('draggable', 'true');
      } catch (_) {}

      const iconSpan = document.createElement('span');
      iconSpan.className = 'feature-tree-icon icon-slot';
      iconSpan.setAttribute?.('data-omni-icon', feature.icon || 'cube');
      iconSpan.style.cssText = 'display:inline-flex;align-items:center;width:14px;height:14px;flex-shrink:0;';

      const infoCol = document.createElement('div');
      infoCol.className = 'feature-tree-info';
      infoCol.style.cssText = 'display:flex;flex-direction:column;min-width:0;flex:1;';

      const nameEl = document.createElement('span');
      nameEl.className = 'feature-tree-name';
      nameEl.textContent = String(feature.name || feature.id);
      nameEl.title = String(feature.name || feature.id);
      nameEl.style.cssText = isHidden
        ? 'font-weight:600;opacity:0.55;text-decoration:line-through;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'
        : 'font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';

      const metaEl = document.createElement('span');
      metaEl.className = 'feature-tree-meta';
      const statusTag = isHidden ? 'Suppressed' : 'Active';
      metaEl.textContent = `${feature.type || 'body'} · ${feature.label || ''} · ${statusTag}`;
      metaEl.style.cssText = 'font-size:10px;opacity:0.75;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';

      infoCol.appendChild(nameEl);
      infoCol.appendChild(metaEl);

      const visBtn = document.createElement('button');
      visBtn.type = 'button';
      visBtn.className = 'feature-tree-vis-btn';
      visBtn.title = isHidden ? 'Show / Unsuppress Feature' : 'Hide / Suppress Feature';
      visBtn.setAttribute?.('aria-pressed', isHidden ? 'false' : 'true');
      visBtn.textContent = isHidden ? 'Hidden' : 'Shown';
      visBtn.style.cssText =
        'margin-left:auto;font-size:10px;padding:2px 6px;border-radius:4px;border:1px solid var(--line);background:var(--surface-1);color:var(--fg-2);cursor:pointer;flex-shrink:0;';

      try {
        visBtn.draggable = false;
        visBtn.setAttribute?.('draggable', 'false');
      } catch (_) {}
      visBtn.addEventListener('dragstart', (e) => {
        e.stopPropagation?.();
      });
      visBtn.addEventListener('click', (e) => {
        e.stopPropagation?.();
        toggleCadFeatureVisibility(feature.id);
      });
      row.addEventListener('click', () => {
        selectCadFeature(feature.id);
      });
      row.addEventListener('keydown', (e) => {
        if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault?.();
          const listNow = Array.isArray(state.cadFeatureList) ? state.cadFeatureList : [];
          const idx = listNow.findIndex((f) => f.id === feature.id);
          const target = e.key === 'ArrowUp' ? idx - 1 : idx + 1;
          if (idx >= 0 && target >= 0 && target < listNow.length) {
            commitCadFeatureReorder(idx, target);
          }
          return;
        }
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault?.();
          selectCadFeature(feature.id);
        }
      });
      row.addEventListener('dragstart', (e) => {
        cadFeatureDragId = feature.id;
        try {
          e.dataTransfer?.setData?.('text/plain', String(feature.id));
        } catch (_) {}
      });
      row.addEventListener('dragover', (e) => {
        e.preventDefault?.();
        try {
          row.classList.add('tree-drag-over');
        } catch (_) {}
        try {
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        } catch (_) {}
      });
      row.addEventListener('dragleave', () => {
        try {
          row.classList.remove('tree-drag-over');
        } catch (_) {}
      });
      row.addEventListener('drop', (e) => {
        e.preventDefault?.();
        try {
          row.classList.remove('tree-drag-over');
        } catch (_) {}
        let draggedId = cadFeatureDragId;
        try {
          const fromTransfer = e.dataTransfer?.getData?.('text/plain');
          if (fromTransfer) draggedId = fromTransfer;
        } catch (_) {}
        cadFeatureDragId = null;
        if (!draggedId || String(draggedId) === String(feature.id)) return;
        const listNow = Array.isArray(state.cadFeatureList) ? state.cadFeatureList : [];
        const fromIndex = listNow.findIndex((f) => String(f.id) === String(draggedId));
        const toIndex = listNow.findIndex((f) => f.id === feature.id);
        if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
        commitCadFeatureReorder(fromIndex, toIndex);
      });
      row.addEventListener('dragend', () => {
        cadFeatureDragId = null;
        try {
          row.classList.remove('tree-drag-over');
        } catch (_) {}
      });

      row.appendChild(iconSpan);
      row.appendChild(infoCol);
      row.appendChild(visBtn);
      featureTreeContainer.appendChild(row);
    }

    if (window.OmniIcons?.hydrateAll) {
      window.OmniIcons.hydrateAll(featureTreeContainer);
    }
  }

  // --- Activity Rail & Left Sidebar Tab Switching ---
  const railBtnSamples = document.getElementById('rail-btn-samples');
  const railBtnTree = document.getElementById('rail-btn-tree');
  const railBtnToggleLeft = document.getElementById('rail-btn-toggle-left');
  const railBtnToggleRight = document.getElementById('rail-btn-toggle-right');

  function isCompactDrawerViewport() {
    return typeof window !== 'undefined' && window.innerWidth <= 1100;
  }

  function _panelStorageGet(key) {
    try {
      const storage =
        (typeof window !== 'undefined' ? window.localStorage : null) ||
        (typeof localStorage !== 'undefined' ? localStorage : null);
      return storage?.getItem ? storage.getItem(key) : null;
    } catch (_) {
      return null;
    }
  }

  function _panelStorageSet(key, value) {
    try {
      const storage =
        (typeof window !== 'undefined' ? window.localStorage : null) ||
        (typeof localStorage !== 'undefined' ? localStorage : null);
      storage?.setItem?.(key, value);
    } catch (_) {
      // storage unavailable; panel state still applies for this session
    }
  }

  function _panelStorageRemove(key) {
    try {
      const storage =
        (typeof window !== 'undefined' ? window.localStorage : null) ||
        (typeof localStorage !== 'undefined' ? localStorage : null);
      storage?.removeItem?.(key);
    } catch (_) {}
  }

  function _initShellSplitters() {
    const LEFT_DEFAULT = 248;
    const RIGHT_DEFAULT = 312;
    const DIAG_DEFAULT = 240;
    const knownSizes = Object.create(null);

    function clampSize(value, min, max) {
      const lo = Number.isFinite(min) ? min : 0;
      const hi = Number.isFinite(max) ? Math.max(lo, max) : lo;
      return Math.min(hi, Math.max(lo, value));
    }

    function viewportWidth() {
      const raw = typeof window !== 'undefined' ? window.innerWidth : undefined;
      const n = Number(raw);
      return Number.isFinite(n) && n > 0 ? n : 1440;
    }

    function getVarPx(name, fallback) {
      try {
        const root = document.documentElement;
        if (root) {
          let raw = '';
          try {
            if (typeof getComputedStyle === 'function') {
              raw = getComputedStyle(root)?.getPropertyValue?.(name) ?? '';
            } else if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
              raw = window.getComputedStyle(root)?.getPropertyValue?.(name) ?? '';
            }
          } catch (_) {
            raw = '';
          }
          if (!raw && root.style && typeof root.style.getPropertyValue === 'function') {
            try {
              raw = root.style.getPropertyValue(name) ?? '';
            } catch (_) {
              raw = '';
            }
          }
          const parsed = parseFloat(raw);
          if (Number.isFinite(parsed) && parsed > 0) {
            knownSizes[name] = parsed;
            return parsed;
          }
        }
      } catch (_) {}
      return Number.isFinite(knownSizes[name]) && knownSizes[name] > 0 ? knownSizes[name] : fallback;
    }

    function setVarPx(name, value) {
      const rounded = Math.round(value);
      knownSizes[name] = rounded;
      try {
        document.documentElement?.style?.setProperty?.(name, `${rounded}px`);
      } catch (_) {}
      return rounded;
    }

    function dispatchResize() {
      try {
        if (
          typeof window !== 'undefined' &&
          typeof window.dispatchEvent === 'function' &&
          typeof Event === 'function'
        ) {
          window.dispatchEvent(new Event('resize'));
        }
      } catch (_) {}
    }

    function maxLeftW() {
      return Math.min(480, Math.max(200, viewportWidth() - 48 - getVarPx('--right-w', RIGHT_DEFAULT) - 320));
    }

    function maxRightW() {
      return Math.min(560, Math.max(260, viewportWidth() - 48 - getVarPx('--left-w', LEFT_DEFAULT) - 320));
    }

    function clampLeftW(value) {
      return clampSize(value, 176, maxLeftW());
    }

    function clampRightW(value) {
      return clampSize(value, 240, maxRightW());
    }

    function clampDiagH(value) {
      return clampSize(value, 96, 480);
    }

    function restoreSplitterSize(storageKey, varName, clampFn) {
      try {
        const raw = _panelStorageGet(storageKey);
        if (raw === null || raw === undefined || raw === '') return;
        const n = parseFloat(raw);
        if (!Number.isFinite(n)) return;
        setVarPx(varName, clampFn(n));
      } catch (_) {}
    }

    restoreSplitterSize('omnieng.left-w', '--left-w', clampLeftW);
    restoreSplitterSize('omnieng.right-w', '--right-w', clampRightW);
    restoreSplitterSize('omnieng.diag-h', '--diag-h-expanded', clampDiagH);

    function bodyHasClass(cls) {
      try {
        return Boolean(document.body?.classList?.contains?.(cls));
      } catch (_) {
        return false;
      }
    }

    function sideDragBlocked(side) {
      try {
        if (isCompactDrawerViewport()) return true;
        if (bodyHasClass('left-drawer-open')) return true;
        if (bodyHasClass('pid-workspace-active')) return true;
        if (side === 'left' && bodyHasClass('left-collapsed')) return true;
        if (side === 'right' && bodyHasClass('right-collapsed')) return true;
        return false;
      } catch (_) {
        return false;
      }
    }

    function wireSplitter(el, config) {
      if (!el || typeof el.addEventListener !== 'function') return;
      let drag = null;

      function applySize(size, persist) {
        const rounded = setVarPx(config.varName, config.clamp(size));
        if (persist) {
          try {
            _panelStorageSet(config.storageKey, String(rounded));
          } catch (_) {}
        }
        return rounded;
      }

      el.addEventListener('mousedown', (e) => {
        try {
          if (!e) return;
          const button = e.button ?? 0;
          if (button !== 0) return;
          if (config.isBlocked && config.isBlocked()) return;
          // Diagnostics collapsed: the CSS track is 0-height when collapsed,
          // so this handle is unreachable there; skip any expand attempt and
          // simply set --diag-h-expanded from the drag if invoked.
          const startSize = getVarPx(config.varName, config.defaultSize);
          drag = {
            startX: Number.isFinite(Number(e.clientX)) ? Number(e.clientX) : 0,
            startY: Number.isFinite(Number(e.clientY)) ? Number(e.clientY) : 0,
            startSize,
            lastSize: startSize
          };
          try {
            el.classList?.add?.('dragging');
          } catch (_) {}
          e.preventDefault?.();
        } catch (_) {}
      });

      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('mousemove', (e) => {
          if (!drag) return;
          try {
            let nextSize;
            if (config.axis === 'y') {
              const clientY = Number.isFinite(Number(e?.clientY)) ? Number(e.clientY) : drag.startY;
              nextSize = drag.startSize - (clientY - drag.startY);
            } else {
              const clientX = Number.isFinite(Number(e?.clientX)) ? Number(e.clientX) : drag.startX;
              nextSize = drag.startSize + config.sign * (clientX - drag.startX);
            }
            drag.lastSize = applySize(nextSize, false);
          } catch (_) {}
        });
        window.addEventListener('mouseup', () => {
          if (!drag) return;
          const finalSize = drag.lastSize;
          drag = null;
          try {
            el.classList?.remove?.('dragging');
          } catch (_) {}
          try {
            _panelStorageSet(config.storageKey, String(Math.round(finalSize)));
          } catch (_) {}
          dispatchResize();
        });
        window.addEventListener('blur', () => {
          if (!drag) return;
          drag = null;
          try {
            el.classList?.remove?.('dragging');
          } catch (_) {}
          // Cancel without persist and without resize dispatch.
        });
      }

      el.addEventListener('keydown', (e) => {
        try {
          if (!e) return;
          const step = e.shiftKey ? 24 : 8;
          let dir = 0;
          if (config.axis === 'y') {
            if (e.key === 'ArrowUp') dir = 1;
            else if (e.key === 'ArrowDown') dir = -1;
            else return;
          } else if (e.key === 'ArrowRight') {
            dir = config.keyRightDir;
          } else if (e.key === 'ArrowLeft') {
            dir = -config.keyRightDir;
          } else {
            return;
          }
          if (config.isBlocked && config.isBlocked()) return;
          e.preventDefault?.();
          applySize(getVarPx(config.varName, config.defaultSize) + dir * step, true);
          dispatchResize();
        } catch (_) {}
      });

      el.addEventListener('dblclick', () => {
        try {
          setVarPx(config.varName, config.defaultSize);
          try {
            _panelStorageRemove(config.storageKey);
          } catch (_) {}
          dispatchResize();
        } catch (_) {}
      });
    }

    try {
      const splitterLeft = document.getElementById?.('splitter-left');
      if (splitterLeft) {
        wireSplitter(splitterLeft, {
          varName: '--left-w',
          storageKey: 'omnieng.left-w',
          defaultSize: LEFT_DEFAULT,
          axis: 'x',
          sign: 1,
          keyRightDir: 1,
          clamp: clampLeftW,
          isBlocked: () => sideDragBlocked('left')
        });
      }
    } catch (_) {}
    try {
      const splitterRight = document.getElementById?.('splitter-right');
      if (splitterRight) {
        wireSplitter(splitterRight, {
          varName: '--right-w',
          storageKey: 'omnieng.right-w',
          defaultSize: RIGHT_DEFAULT,
          axis: 'x',
          sign: -1,
          keyRightDir: -1,
          clamp: clampRightW,
          isBlocked: () => sideDragBlocked('right')
        });
      }
    } catch (_) {}
    try {
      const splitterDiag = document.getElementById?.('splitter-diag');
      if (splitterDiag) {
        wireSplitter(splitterDiag, {
          varName: '--diag-h-expanded',
          storageKey: 'omnieng.diag-h',
          defaultSize: DIAG_DEFAULT,
          axis: 'y',
          sign: -1,
          keyRightDir: 1,
          clamp: clampDiagH,
          isBlocked: null
        });
      }
    } catch (_) {}
  }

  function _syncPanelToggleAria() {
    try {
      const pidActive = document.body?.classList?.contains?.('pid-workspace-active');
      const compact = isCompactDrawerViewport();
      const leftExpanded =
        pidActive || compact
          ? Boolean(document.body?.classList?.contains?.('left-drawer-open'))
          : !document.body?.classList?.contains?.('left-collapsed');
      const rightExpanded = pidActive
        ? Boolean(document.body?.classList?.contains?.('pid-outer-right-open'))
        : !document.body?.classList?.contains?.('right-collapsed');
      const railLeftBtn = document.getElementById('rail-btn-toggle-left');
      railLeftBtn?.setAttribute?.('aria-expanded', leftExpanded ? 'true' : 'false');
      const closeLeftBtn = document.getElementById('btn-close-left-sidebar');
      closeLeftBtn?.setAttribute?.('aria-expanded', leftExpanded ? 'true' : 'false');
      const railRightBtn = document.getElementById('rail-btn-toggle-right');
      railRightBtn?.setAttribute?.('aria-expanded', rightExpanded ? 'true' : 'false');
      const closeRightBtn = document.getElementById('btn-close-right-inspector');
      closeRightBtn?.setAttribute?.('aria-expanded', rightExpanded ? 'true' : 'false');
      railLeftBtn?.classList?.toggle?.('active', leftExpanded);
      railRightBtn?.classList?.toggle?.('active', rightExpanded);
      const railSamplesBtn = document.getElementById('rail-btn-samples');
      railSamplesBtn?.classList?.toggle?.('active', Boolean(leftExpanded && activeSidebarTab === 'samples'));
      const railTreeBtn = document.getElementById('rail-btn-tree');
      railTreeBtn?.classList?.toggle?.('active', Boolean(leftExpanded && activeSidebarTab === 'tree'));
    } catch (_) {}
  }

  function ensureLeftSidebarVisible() {
    const pidActive = document.body?.classList?.contains('pid-workspace-active');
    document.body.classList.remove('left-collapsed');
    _panelStorageSet('omnieng.left-collapsed', '0');
    document.getElementById('left-sidebar')?.classList.remove('collapsed');
    if (pidActive || isCompactDrawerViewport()) {
      document.body.classList.add('left-drawer-open');
    }
    _syncPanelToggleAria();
  }

  function activateSidebarTab(tab, options = {}) {
    const targetTab = tab === 'tree' ? 'tree' : 'samples';
    const fromRail = options.fromRail === true;
    if (
      fromRail &&
      isCompactDrawerViewport() &&
      document.body.classList.contains('left-drawer-open') &&
      activeSidebarTab === targetTab
    ) {
      document.body.classList.remove('left-drawer-open');
      setTimeout(() => window.dispatchEvent(new Event('resize')), 150);
      return;
    }

    ensureLeftSidebarVisible();
    activeSidebarTab = targetTab;

    try {
      if (tabSamples) {
        tabSamples.tabIndex = 0;
        tabSamples.setAttribute?.('tabindex', '0');
        tabSamples.setAttribute?.('role', 'tab');
        tabSamples.setAttribute?.('aria-selected', targetTab === 'samples' ? 'true' : 'false');
      }
      if (tabTree) {
        tabTree.tabIndex = 0;
        tabTree.setAttribute?.('tabindex', '0');
        tabTree.setAttribute?.('role', 'tab');
        tabTree.setAttribute?.('aria-selected', targetTab === 'tree' ? 'true' : 'false');
      }
    } catch (_) {}

    if (targetTab === 'samples') {
      if (tabSamples) tabSamples.classList.add('active');
      if (tabTree) tabTree.classList.remove('active');
      if (railBtnSamples) railBtnSamples.classList.add('active');
      if (railBtnTree) railBtnTree.classList.remove('active');
      if (sidebarSamplesContent) sidebarSamplesContent.style.display = 'block';
      if (sidebarTreeContent) sidebarTreeContent.style.display = 'none';
    } else {
      if (tabTree) tabTree.classList.add('active');
      if (tabSamples) tabSamples.classList.remove('active');
      if (railBtnTree) railBtnTree.classList.add('active');
      if (railBtnSamples) railBtnSamples.classList.remove('active');
      if (sidebarSamplesContent) sidebarSamplesContent.style.display = 'none';
      if (sidebarTreeContent) sidebarTreeContent.style.display = 'block';
      renderFeatureTree();
    }
    setTimeout(() => window.dispatchEvent(new Event('resize')), 150);
  }

  function toggleLeftSidebar() {
    const leftSidebarEl = document.getElementById('left-sidebar');
    const pidActive = document.body?.classList?.contains('pid-workspace-active');
    if (pidActive || isCompactDrawerViewport()) {
      document.body.classList.remove('left-collapsed');
      _panelStorageSet('omnieng.left-collapsed', '0');
      leftSidebarEl?.classList.remove('collapsed');
      document.body.classList.toggle('left-drawer-open');
    } else {
      document.body.classList.remove('left-drawer-open');
      const nowCollapsed = document.body.classList.toggle('left-collapsed');
      leftSidebarEl?.classList.toggle('collapsed', nowCollapsed);
      _panelStorageSet(
        'omnieng.left-collapsed',
        document.body.classList.contains('left-collapsed') ? '1' : '0'
      );
    }
    _syncPanelToggleAria();
    setTimeout(() => window.dispatchEvent(new Event('resize')), 150);
  }

  function toggleRightInspector() {
    const pidActive = document.body?.classList?.contains('pid-workspace-active');
    if (pidActive) {
      document.body.classList.toggle('pid-outer-right-open');
      document.body.classList.remove('right-collapsed');
    } else {
      document.body.classList.toggle('right-collapsed');
      _panelStorageSet(
        'omnieng.right-collapsed',
        document.body.classList.contains('right-collapsed') ? '1' : '0'
      );
    }
    _syncPanelToggleAria();
    setTimeout(() => window.dispatchEvent(new Event('resize')), 150);
  }

  if (tabSamples && tabTree) {
    tabSamples.addEventListener('click', () => activateSidebarTab('samples'));
    tabTree.addEventListener('click', () => activateSidebarTab('tree'));
  }
  try {
    if (tabSamples) {
      tabSamples.tabIndex = 0;
      tabSamples.setAttribute?.('tabindex', '0');
      tabSamples.setAttribute?.('role', 'tab');
      tabSamples.setAttribute?.('aria-selected', activeSidebarTab === 'samples' ? 'true' : 'false');
      tabSamples.addEventListener?.('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
          e.preventDefault?.();
          tabSamples.click?.();
        }
      });
    }
    if (tabTree) {
      tabTree.tabIndex = 0;
      tabTree.setAttribute?.('tabindex', '0');
      tabTree.setAttribute?.('role', 'tab');
      tabTree.setAttribute?.('aria-selected', activeSidebarTab === 'tree' ? 'true' : 'false');
      tabTree.addEventListener?.('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
          e.preventDefault?.();
          tabTree.click?.();
        }
      });
    }
  } catch (_) {}
  if (railBtnSamples) {
    railBtnSamples.addEventListener('click', () => activateSidebarTab('samples', { fromRail: true }));
  }
  if (railBtnTree) {
    railBtnTree.addEventListener('click', () => activateSidebarTab('tree', { fromRail: true }));
  }
  if (railBtnToggleLeft) {
    railBtnToggleLeft.addEventListener('click', toggleLeftSidebar);
  }
  if (railBtnToggleRight) {
    railBtnToggleRight.addEventListener('click', toggleRightInspector);
  }
  const btnCloseLeftSidebar = document.getElementById('btn-close-left-sidebar');
  if (btnCloseLeftSidebar) {
    btnCloseLeftSidebar.addEventListener('click', toggleLeftSidebar);
  }
  const btnCloseRightInspector = document.getElementById('btn-close-right-inspector');
  if (btnCloseRightInspector) {
    btnCloseRightInspector.addEventListener('click', toggleRightInspector);
  }

  // Restore persisted desktop panel collapse state (never drawer/PID-open classes)
  try {
    if (_panelStorageGet('omnieng.left-collapsed') === '1') {
      document.body?.classList?.add?.('left-collapsed');
      document.getElementById('left-sidebar')?.classList?.add?.('collapsed');
    }
  } catch (_) {}
  try {
    if (_panelStorageGet('omnieng.right-collapsed') === '1') {
      document.body?.classList?.add?.('right-collapsed');
    }
  } catch (_) {}
  _syncPanelToggleAria();
  _initShellSplitters();

  function setCatalogView(mode, persist = true) {
    const container = document.getElementById('sample-list-container');
    if (container?.classList) container.classList.toggle('sample-list--compact', mode === 'compact');
    const btnCatalogViewCards = document.getElementById('catalog-view-cards');
    btnCatalogViewCards?.setAttribute?.('aria-pressed', mode === 'cards' ? 'true' : 'false');
    const btnCatalogViewCompact = document.getElementById('catalog-view-compact');
    btnCatalogViewCompact?.setAttribute?.('aria-pressed', mode === 'compact' ? 'true' : 'false');
    if (persist) _panelStorageSet('omnieng.catalog-view', mode);
  }

  const btnCatalogViewCardsEl = document.getElementById('catalog-view-cards');
  if (btnCatalogViewCardsEl) {
    btnCatalogViewCardsEl.addEventListener('click', () => setCatalogView('cards'));
  }
  const btnCatalogViewCompactEl = document.getElementById('catalog-view-compact');
  if (btnCatalogViewCompactEl) {
    btnCatalogViewCompactEl.addEventListener('click', () => setCatalogView('compact'));
  }
  {
    const storedCatalogView = _panelStorageGet('omnieng.catalog-view');
    const initialCatalogView = storedCatalogView === 'cards' ? 'cards' : 'compact';
    setCatalogView(initialCatalogView, false);
  }

  document.addEventListener('click', (e) => {
    if (!isCompactDrawerViewport() || !document.body.classList.contains('left-drawer-open')) return;
    if (
      e.target?.closest?.('#left-sidebar') ||
      e.target?.closest?.('.activity-rail') ||
      e.target?.closest?.('#btn-toggle-sidebar')
    ) {
      return;
    }
    document.body.classList.remove('left-drawer-open');
  });

  window.addEventListener('resize', () => {
    if (!isCompactDrawerViewport() && document.body.classList.contains('left-drawer-open')) {
      document.body.classList.remove('left-drawer-open');
    }
  });

  // Keyboard shortcuts for shell panels
  window.addEventListener('keydown', (e) => {
    if (isTypingTarget(e.target)) return;
    if (document.querySelector('.modal-overlay.active')) {
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      toggleLeftSidebar();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') {
      e.preventDefault();
      toggleRightInspector();
    } else if (e.altKey && e.key === '1') {
      e.preventDefault();
      activateSidebarTab('samples');
    } else if (e.altKey && e.key === '2') {
      e.preventDefault();
      activateSidebarTab('tree');
    } else if (e.altKey && e.key === '3') {
      e.preventDefault();
      document.getElementById('act-model')?.click();
    } else if (e.key === 'Escape' && document.body.classList.contains('left-drawer-open')) {
      document.body.classList.remove('left-drawer-open');
    }
  });

  // --- OmniAI Co-Pilot Messaging & Dual Editing ---
  function addAiMessage(text, isUser = false, suggestions = []) {
    const bubble = document.createElement('div');
    bubble.className = `chat-bubble ${isUser ? 'user' : 'ai'}`;
    if (isUser) {
      bubble.textContent = String(text ?? '');
    } else {
      const title = document.createElement('strong');
      title.textContent = 'OmniAI legacy macro:';
      bubble.appendChild(title);
      bubble.appendChild(document.createTextNode(' '));
      if (window.OmniSafeDOM?.appendSafeInlineMarkup) {
        window.OmniSafeDOM.appendSafeInlineMarkup(bubble, text);
      } else {
        bubble.appendChild(document.createTextNode(String(text ?? '')));
      }

      if (Array.isArray(suggestions) && suggestions.length > 0) {
        const suggestionList = document.createElement('div');
        suggestionList.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;';
        for (const suggestion of suggestions) {
          if (!suggestion || typeof suggestion !== 'object') continue;
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'ribbon-btn action-btn';
          button.style.cssText =
            'display:inline-flex;align-items:center;gap:4px;padding:3px 8px;font-size:10px;border-radius:4px;border:1px solid var(--accent-cyan);background:rgba(56,189,248,0.15);';
          const icon = document.createElement('span');
          icon.className = 'icon-slot';
          icon.dataset.omniIcon = 'bolt';
          button.appendChild(icon);
          button.appendChild(
            document.createTextNode(
              ` Auto-Fix: ${String(suggestion.label ?? '')} (${String(suggestion.value ?? '')}${suggestion.unit ? ` ${String(suggestion.unit)}` : ''})`
            )
          );
          button.addEventListener('click', () => window.omniAutoRemediate('param', suggestion.key, suggestion.value));
          suggestionList.appendChild(button);
        }
        if (suggestionList.childElementCount > 0) bubble.appendChild(suggestionList);
      }
    }
    if (window.OmniIcons) window.OmniIcons.hydrateAll(bubble);
    aiChatHistory.appendChild(bubble);
    aiChatHistory.scrollTop = aiChatHistory.scrollHeight;
  }

  window.omniAutoRemediate = function (actionType, paramKey, paramVal) {
    if (actionType === 'param') {
      if (!applySuggestedManualEdit(paramKey, paramVal)) {
        addAiMessage(
          '[Parameter update] No change was made because the suggested setting is unsupported or outside its allowed range.'
        );
        return;
      }
      addAiMessage(
        `Applied engineering remediation: <code>${paramKey} = ${paramVal}</code>. Synchronizing manual controls and re-evaluating...`
      );
      switchStudio(state.currentStudio);
    } else if (actionType === 'studio') {
      if (STUDIO_IDS.includes(paramVal)) {
        switchStudio(paramVal);
      }
    } else if (actionType === 'solve') {
      switchStudio(state.currentStudio);
    }
  };

  async function refreshStenographerBadge() {
    const badge = document.getElementById('stenographer-status-badge');
    const label = document.getElementById('stenographer-ledger-state') || badge;
    if (!badge || !label) return null;
    const verifyFn = window.omniEngAPI?.verifyLedger || window.omniEngAPI?.stenographerVerifyLedger;
    if (typeof verifyFn !== 'function') {
      label.textContent = 'Audit: Unavailable';
      badge.title = 'Local audit status unavailable.';
      return null;
    }
    try {
      const res = await Promise.race([
        verifyFn(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('audit verify timeout')), 3000))
      ]);
      const valid = Boolean(res?.valid);
      const count = Number.isFinite(res?.entryCount) ? res.entryCount : 0;
      label.textContent = valid ? `Session audit: intact (${count})` : 'Audit: Integrity Failure';
      badge.title = res?.daemonConnected
        ? 'Local Stenographer process running; query protocol is unavailable. Ledger integrity covers present entries only.'
        : 'Stenographer daemon unavailable; local ledger integrity checked for present entries only.';
      badge.style.color = valid ? 'var(--success)' : 'var(--danger, #ef4444)';
      badge.dataset.ledgerValid = String(valid);
      badge.dataset.ledgerCount = String(count);
      return res;
    } catch (_) {
      label.textContent = 'Audit: Unavailable';
      badge.title = 'Local audit status unavailable.';
      return null;
    }
  }
  window.refreshStenographerBadge = refreshStenographerBadge;

  const stenographerBadgeElem = document.getElementById('stenographer-status-badge');
  if (stenographerBadgeElem) {
    stenographerBadgeElem.style.cursor = 'pointer';
    stenographerBadgeElem.addEventListener('click', () => {
      refreshStenographerBadge();
    });
  }
  refreshStenographerBadge();

  // Live render FPS for the status bar (measured via rAF, updated 2x/sec).
  // Stops immediately outside a real browser: Node test harnesses stub rAF
  // with setTimeout (no numeric timestamp) and fake elements are disconnected.
  (function startStatusFpsMeter() {
    const el = document.getElementById('status-fps');
    if (!el || el.isConnected === false) return;
    if (typeof requestAnimationFrame !== 'function' || typeof performance === 'undefined') return;
    let frames = 0;
    let last = performance.now();
    function tick(now) {
      if (typeof now !== 'number' || el.isConnected === false) return;
      frames += 1;
      if (now - last >= 500) {
        const fps = Math.round((frames * 1000) / (now - last));
        el.textContent = `Render FPS: ${fps}`;
        frames = 0;
        last = now;
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  })();

  function renderStenographerProposalCard(proposal) {
    if (!proposal || typeof proposal !== 'object') return null;
    const container =
      aiChatHistory || document.getElementById('ai-chat-history') || document.getElementById('ai-copilot-dock');
    if (!container) return null;

    const card = document.createElement('div');
    card.className = 'chat-bubble ai stenographer-proposal-card';
    card.dataset.proposalId = String(proposal.proposalId || '');

    const header = document.createElement('div');
    header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:8px;';

    const title = document.createElement('strong');
    title.textContent = `Stenographer Proposal: ${String(proposal.toolName || proposal.toolId || 'tool')}`;
    header.appendChild(title);

    const statusBadge = document.createElement('span');
    statusBadge.className = 'proposal-status-badge';
    statusBadge.style.cssText = 'font-size:10px;padding:2px 6px;border-radius:4px;background:rgba(56,189,248,0.18);';
    statusBadge.textContent = String(proposal.status || 'pending').toUpperCase();
    header.appendChild(statusBadge);
    card.appendChild(header);

    const meta = document.createElement('div');
    meta.style.cssText = 'font-size:11px;margin-bottom:4px;opacity:0.85;';
    meta.textContent = `ID: ${String(proposal.proposalId || '')} | Project: ${String(proposal.originatingProjectId || 'unavailable')} | Rev: ${String(proposal.originatingProjectRevision ?? 'unavailable')}`;
    card.appendChild(meta);

    if (proposal.rationale) {
      const rationaleEl = document.createElement('div');
      rationaleEl.style.cssText = 'font-size:11px;margin-bottom:6px;';
      rationaleEl.textContent = String(proposal.rationale);
      card.appendChild(rationaleEl);
    }

    const argsPre = document.createElement('pre');
    argsPre.style.cssText =
      'font-size:10px;padding:6px;border-radius:4px;background:var(--surface-0);border:1px solid var(--line-soft);color:var(--fg-1);overflow-x:auto;margin:4px 0 8px 0;';
    argsPre.textContent = JSON.stringify(proposal.parameters || proposal.args || {}, null, 2);
    card.appendChild(argsPre);

    const actionsRow = document.createElement('div');
    actionsRow.style.cssText = 'display:flex;gap:8px;align-items:center;';

    const approveBtn = document.createElement('button');
    approveBtn.type = 'button';
    approveBtn.className = 'ribbon-btn action-btn btn-approve-proposal';
    approveBtn.textContent = 'Approve & Execute';

    const rejectBtn = document.createElement('button');
    rejectBtn.type = 'button';
    rejectBtn.className = 'ribbon-btn btn-reject-proposal';
    rejectBtn.textContent = 'Reject';

    const resultRow = document.createElement('div');
    resultRow.style.cssText = 'font-size:11px;margin-top:6px;display:none;';

    approveBtn.addEventListener('click', async () => {
      approveBtn.disabled = true;
      rejectBtn.disabled = true;
      statusBadge.textContent = 'APPROVING...';
      try {
        const evalFn = window.omniEngAPI?.evaluateProposal || window.omniEngAPI?.stenographerEvaluateProposal;
        const execFn = window.omniEngAPI?.executeTool || window.omniEngAPI?.stenographerExecuteTool;

        if (typeof evalFn !== 'function' || typeof execFn !== 'function') {
          throw new Error('Stenographer approval and execution routes are unavailable');
        }
        const approvalResponse = await evalFn({
          proposalId: proposal.proposalId,
          decision: 'approved',
          rationale: 'Approved via AI Copilot Dock'
        });
        if (approvalResponse?.success !== true) {
          throw new Error(approvalResponse?.error?.message || 'Proposal approval failed');
        }
        statusBadge.textContent = 'APPROVED';

        const execRes = await execFn({ proposalId: proposal.proposalId });
        statusBadge.textContent = execRes?.success === true ? 'EXECUTED' : 'FAILED';
        resultRow.style.display = 'block';
        resultRow.textContent =
          execRes?.success === true
            ? `Executed [${String(proposal.toolName || proposal.toolId)}]: ${JSON.stringify(execRes?.result || {})}`
            : `Execution Error: ${String(execRes?.error?.message || 'Failed')}`;
        if (execRes?.success !== true) {
          approveBtn.disabled = false;
          rejectBtn.disabled = false;
        }
        await refreshStenographerBadge();
      } catch (err) {
        approveBtn.disabled = false;
        rejectBtn.disabled = false;
        statusBadge.textContent = 'ERROR';
        resultRow.style.display = 'block';
        resultRow.textContent = `Error: ${String(err.message || err)}`;
      }
    });

    rejectBtn.addEventListener('click', async () => {
      approveBtn.disabled = true;
      rejectBtn.disabled = true;
      try {
        const evalFn = window.omniEngAPI?.evaluateProposal || window.omniEngAPI?.stenographerEvaluateProposal;
        if (typeof evalFn !== 'function') {
          throw new Error('Stenographer approval route is unavailable');
        }
        const rejectionResponse = await evalFn({
          proposalId: proposal.proposalId,
          decision: 'rejected',
          rationale: 'Rejected via AI Copilot Dock'
        });
        if (rejectionResponse?.success !== true) {
          throw new Error(rejectionResponse?.error?.message || 'Proposal rejection failed');
        }
        statusBadge.textContent = 'REJECTED';
        resultRow.style.display = 'block';
        resultRow.textContent = 'Proposal rejected and logged to Stenographer ledger.';
        await refreshStenographerBadge();
      } catch (err) {
        approveBtn.disabled = false;
        rejectBtn.disabled = false;
        statusBadge.textContent = 'ERROR';
        resultRow.style.display = 'block';
        resultRow.textContent = `Error: ${String(err.message || err)}`;
      }
    });

    actionsRow.appendChild(approveBtn);
    actionsRow.appendChild(rejectBtn);
    card.appendChild(actionsRow);
    card.appendChild(resultRow);

    container.appendChild(card);
    container.scrollTop = container.scrollHeight;
    return card;
  }
  window.renderStenographerProposalCard = renderStenographerProposalCard;

  async function handleAiPrompt(promptText) {
    if (!promptText.trim()) return;
    addAiMessage(promptText, true);
    aiInput.value = '';

    try {
      const processFn = window.omniEngAPI?.processAIPrompt;
      if (typeof processFn !== 'function') {
        throw new Error('The legacy macro route is unavailable.');
      }
      const plan = await processFn(promptText, {
        currentStudio: state.currentStudio,
        params: state.manualParams
      });
      if (!plan?.success) {
        throw new Error(plan?.error?.message || 'The legacy router is unavailable. No action was taken.');
      }

      addAiMessage(
        plan.assistantMessage || plan.message || 'Legacy macro response available.',
        false,
        plan.suggestedManualEdits
      );
      if (plan.proposal) {
        renderStenographerProposalCard(plan.proposal);
        await refreshStenographerBadge();
      }

      // Automatically sync AI results with manual sliders & viewport
      if (plan.matchedTool === 'design_camera_lens_optics' || plan.matchedTool === 'solve_skew_optics') {
        state.manualParams.lensSubTab = 'lens';
        if (plan.toolInput) {
          if (Number.isFinite(plan.toolInput.fStop)) applySuggestedManualEdit('lensFStop', plan.toolInput.fStop);
          if (Number.isFinite(plan.toolInput.cutawayAngle)) {
            applySuggestedManualEdit('lensCutawayDeg', Math.round((plan.toolInput.cutawayAngle * 180) / Math.PI));
          }
          if (Number.isFinite(plan.toolInput.subjectDistM)) {
            applySuggestedManualEdit('lensSubjectDist', plan.toolInput.subjectDistM);
          }
          if (typeof plan.toolInput.showRays === 'boolean') {
            applySuggestedManualEdit('lensShowRays', plan.toolInput.showRays);
          }
        }
        switchStudio('consumer');
        if (plan.matchedTool === 'solve_skew_optics' && modalOpticalInspector) {
          modalOpticalInspector.classList.add('active');
          runOpticalInspection();
        }
      } else if (plan.matchedTool === 'solve_spice_circuit') {
        switchStudio('eda');
        if (modalSpiceOscilloscope) {
          modalSpiceOscilloscope.classList.add('active');
          runSpiceOscilloscope();
        }
      } else if (plan.matchedTool === 'solve_flowsheet') {
        switchStudio('oilgas');
        if (modalFlowsheetPfd) {
          modalFlowsheetPfd.classList.add('active');
          runFlowsheetPfd();
        }
      } else if (plan.matchedTool === 'run_phone_drop_test') {
        state.manualParams.lensSubTab = 'phone';
        switchStudio('consumer');
      } else if (plan.matchedTool === 'simulate_mobile_thermal') {
        state.manualParams.lensSubTab = 'phone';
        switchStudio('consumer');
      } else if (
        plan.matchedTool === 'synthesize_verilog_chip' ||
        plan.matchedTool === 'run_calibre_drc_check' ||
        plan.matchedTool === 'power_grid_ir_drop_analysis'
      ) {
        switchStudio('eda');
      } else if (plan.matchedTool === 'simulate_drone_flight') {
        switchStudio('aerospace');
      } else if (
        plan.matchedTool === 'calculate_asme_piping_stress' ||
        plan.matchedTool === 'run_hysys_flash_distillation' ||
        plan.matchedTool === 'asme_viii_div2_report'
      ) {
        switchStudio('oilgas');
      } else if (
        plan.matchedTool === 'variational_constraint_solver' ||
        plan.matchedTool === 'topological_healing' ||
        plan.matchedTool === 'git_cad_visual_diff' ||
        plan.matchedTool === 'sheet_metal_unfolding' ||
        plan.matchedTool === 'gdt_inspection'
      ) {
        switchStudio('universal_cad');
      }

      // Automatically open and trigger matching modal if specified
      if (plan.modalToOpen) {
        const targetModal = document.getElementById(plan.modalToOpen);
        if (targetModal) {
          targetModal.classList.add('active');
          if (plan.modalToOpen === 'modal-variational-sketcher') {
            if (typeof renderSketcherCanvas === 'function') renderSketcherCanvas();
            if (typeof solveSketcher === 'function') solveSketcher();
          } else if (plan.modalToOpen === 'modal-topological-healer') {
            const btnRun = document.getElementById('btn-run-auto-heal');
            if (btnRun) btnRun.click();
          } else if (plan.modalToOpen === 'modal-dls-optimizer') {
            if (typeof plotDLSConvergence === 'function') plotDLSConvergence();
            const btnRun = document.getElementById('btn-run-dls-opt');
            if (btnRun) btnRun.click();
          } else if (plan.modalToOpen === 'modal-asme-report' && typeof evaluateAndRenderASME === 'function') {
            evaluateAndRenderASME();
          } else if (plan.modalToOpen === 'modal-cad-diff' && typeof executeVisualDiff === 'function') {
            executeVisualDiff();
          } else if (plan.modalToOpen === 'modal-optical-inspector' && typeof runOpticalInspection === 'function') {
            runOpticalInspection();
          } else if (plan.modalToOpen === 'modal-spice-oscilloscope' && typeof runSpiceOscilloscope === 'function') {
            runSpiceOscilloscope();
          } else if (plan.modalToOpen === 'modal-flowsheet-pfd' && typeof runFlowsheetPfd === 'function') {
            runFlowsheetPfd();
          }
        }
      }

      // Sync suggested parameters into manual inspector controls
      if (plan.suggestedManualEdits && plan.suggestedManualEdits.length > 0) {
        for (const edit of plan.suggestedManualEdits) {
          applySuggestedManualEdit(edit?.key, edit?.value);
        }
      }
    } catch (err) {
      addAiMessage(`Error executing AI action: ${err.message}`);
    }
  }

  aiSendBtn.addEventListener('click', () => handleAiPrompt(aiInput.value));
  aiInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleAiPrompt(aiInput.value);
  });

  // Suggestion Chips
  document.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const prompt = chip.dataset.prompt;
      handleAiPrompt(prompt);
    });
  });

  // --- Engineering Ribbon Toolbar Event Wiring ---
  const ribbonBtnShaded = document.getElementById('ribbon-btn-shaded');
  const ribbonBtnWire = document.getElementById('ribbon-btn-wire');
  const ribbonBtnXray = document.getElementById('ribbon-btn-xray');
  const ribbonBtnFea = document.getElementById('ribbon-btn-fea');
  const ribbonFeaColormap = document.getElementById('ribbon-fea-colormap');
  const ribbonExplodeSlider = document.getElementById('ribbon-explode-slider');
  const ribbonExplodeVal = document.getElementById('ribbon-explode-val');

  function setRibbonRenderMode(btn, mode) {
    if (state.activeViewMode !== '3d') {
      setViewMode('3d');
    }
    if (mode === 'fea') {
      if (!stashedPreFeaScene && viewport3D?.currentMesh) {
        detachSceneForFeaOverlay();
      }
      const colormap = ribbonFeaColormap?.value || 'turbo';
      viewport3D.renderFEAStressHeatmap('normal', 145, null, null, colormap);
      viewport3D.viewMode = 'fea';
      viewport3D.wireframeMode = false;
    } else {
      const restored = restorePreFeaSceneIfActive();
      const hasStrayFeaPlate = Boolean(
        viewport3D?.currentMesh?.userData?.partNumber === 'FEA-PLATE-TI64-01' ||
        viewport3D?.currentMesh?.children?.some((c) => c?.userData?.partNumber === 'FEA-PLATE-TI64-01')
      );
      if (!restored && hasStrayFeaPlate && state.currentStudio === 'aerospace') {
        const studio = ensureSpaceshipMissionStudio();
        const opts = studio?.getRenderOptions?.() || {};
        const article = state.manualParams.nasaRocketArticle;
        if (article === 'drone') {
          viewport3D.renderDrone3D?.(85);
        } else if (article === 'engine_macro' || article === 'macro_engine') {
          viewport3D.renderNasaSpaceRocket3D?.('engine_macro', opts);
        } else if (article === 'spacecraft_interior' || article === 'spaceship_interior') {
          viewport3D.renderNasaSpaceRocket3D?.('spacecraft_interior', opts);
        } else {
          viewport3D.renderNasaSpaceRocket3D?.('full_stack', opts);
        }
      }
      viewport3D.setViewMode(mode);
    }
    syncRenderStyleButtons(mode);
    if (interactiveFacePickEnabled) {
      viewport3D?.setInteractiveFacePickMode?.(true);
      updateCadFacePickUi();
    }
  }

  if (ribbonBtnShaded) ribbonBtnShaded.addEventListener('click', () => setRibbonRenderMode(ribbonBtnShaded, 'shaded'));
  if (ribbonBtnWire) ribbonBtnWire.addEventListener('click', () => setRibbonRenderMode(ribbonBtnWire, 'wireframe'));
  if (ribbonBtnXray) ribbonBtnXray.addEventListener('click', () => setRibbonRenderMode(ribbonBtnXray, 'xray'));
  if (ribbonBtnFea) ribbonBtnFea.addEventListener('click', () => setRibbonRenderMode(ribbonBtnFea, 'fea'));
  if (ribbonFeaColormap) {
    ribbonFeaColormap.addEventListener('change', () => {
      if (ribbonBtnFea && ribbonBtnFea.classList.contains('active')) {
        if (!stashedPreFeaScene && viewport3D?.currentMesh && viewport3D.viewMode !== 'fea') {
          detachSceneForFeaOverlay();
        }
        viewport3D.renderFEAStressHeatmap('normal', 145, null, null, ribbonFeaColormap.value);
      }
    });
  }

  if (ribbonExplodeSlider) {
    ribbonExplodeSlider.addEventListener('input', (e) => {
      const val = Number(e.target.value);
      if (ribbonExplodeVal) ribbonExplodeVal.textContent = `${val}%`;
      viewport3D.setExplodeFactor(val / 100);
      if (spaceshipStudioInstance) {
        spaceshipStudioInstance.explodeFactor = Math.max(0, Math.min(1, val / 100));
        if (spaceshipStudioInstance._modalElements?.explodeInput) {
          spaceshipStudioInstance._modalElements.explodeInput.value = String(val);
        }
        if (spaceshipStudioInstance._modalElements?.explodeVal) {
          spaceshipStudioInstance._modalElements.explodeVal.textContent = `${val}%`;
        }
      }
      if (state.manualParams.lensSubTab === 'lens') {
        state.manualParams.lensExplodePercent = val;
        const sliderLensExplode = document.getElementById('slider-lens-explode');
        if (sliderLensExplode) sliderLensExplode.value = val;
        const valLensExplode = document.getElementById('val-lens-explode');
        if (valLensExplode) valLensExplode.textContent = `${val}%`;
      }
    });
  }

  // Section Cut (Cross-Section Clipping Plane)
  let isClippingActive = false;
  const ribbonBtnClip = document.getElementById('ribbon-btn-clip');
  const ribbonClipAxis = document.getElementById('ribbon-clip-axis');
  const ribbonClipSlider = document.getElementById('ribbon-clip-slider');

  function updateClipping() {
    if (!ribbonClipAxis || !ribbonClipSlider) return;
    const axis = ribbonClipAxis.value;
    const offset = Number(ribbonClipSlider.value);
    viewport3D.setClippingPlane(isClippingActive, axis, offset);
  }

  if (ribbonBtnClip) {
    ribbonBtnClip.addEventListener('click', () => {
      if (state.activeViewMode !== '3d') setViewMode('3d');
      isClippingActive = !isClippingActive;
      syncClippingButtons(isClippingActive);
      updateClipping();
    });
  }
  if (ribbonClipAxis) ribbonClipAxis.addEventListener('change', updateClipping);
  if (ribbonClipSlider) ribbonClipSlider.addEventListener('input', updateClipping);

  // 3D Point-to-Point Caliper Inspection
  const ribbonBtnMeasure = document.getElementById('ribbon-btn-measure');
  if (ribbonBtnMeasure) {
    ribbonBtnMeasure.addEventListener('click', () => {
      if (state.activeViewMode !== '3d') setViewMode('3d');
      const active = !viewport3D.isMeasuring;
      viewport3D.toggleMeasureTool(active);
      syncMeasureButtons(active);
    });
  }

  // Transient experimental impact estimate playback controls
  const btnTransPlay = document.getElementById('btn-transient-play');
  const btnTransPause = document.getElementById('btn-transient-pause');
  const btnTransReset = document.getElementById('btn-transient-reset');
  const transSlider = document.getElementById('transient-time-slider');

  if (btnTransPlay) {
    btnTransPlay.addEventListener('click', () => viewport3D.playTransient());
  }
  if (btnTransPause) {
    btnTransPause.addEventListener('click', () => viewport3D.pauseTransient());
  }
  if (btnTransReset) {
    btnTransReset.addEventListener('click', () => viewport3D.resetTransient());
  }
  if (transSlider) {
    transSlider.addEventListener('input', (e) => {
      viewport3D.pauseTransient();
      viewport3D.renderTransientFrame(Number(e.target.value));
    });
  }

  // Camera Presets
  const camIso = document.getElementById('ribbon-cam-iso');
  const camTop = document.getElementById('ribbon-cam-top');
  const camFront = document.getElementById('ribbon-cam-front');
  const camReset = document.getElementById('ribbon-cam-reset');

  if (camIso) {
    camIso.addEventListener('click', () => {
      if (state.activeViewMode !== '3d') setViewMode('3d');
      viewport3D.setCameraPreset('iso');
    });
  }
  if (camTop) {
    camTop.addEventListener('click', () => {
      if (state.activeViewMode !== '3d') setViewMode('3d');
      viewport3D.setCameraPreset('top');
    });
  }
  if (camFront) {
    camFront.addEventListener('click', () => {
      if (state.activeViewMode !== '3d') setViewMode('3d');
      viewport3D.setCameraPreset('front');
    });
  }
  if (camReset) {
    camReset.addEventListener('click', () => {
      if (state.activeViewMode !== '3d') setViewMode('3d');
      if (typeof viewport3D.resetCamera === 'function') viewport3D.resetCamera();
      else viewport3D.setCameraPreset('reset');
    });
  }

  const btnQuadView = document.getElementById('ribbon-btn-quad-view');
  if (btnQuadView) {
    btnQuadView.addEventListener('click', () => {
      if (state.activeViewMode !== '3d') setViewMode('3d');
      const isQuad = viewport3D.toggleQuadView();
      btnQuadView.classList.toggle('active', isQuad);
      addAiMessage(
        `[Viewport] Switched to ${isQuad ? '4-View Engineering Quad Layout (Top, Front, Right, Iso)' : 'Single Perspective View'}.`
      );
    });
  }

  // In-Viewport 3D ViewCube & Orientation Gizmo
  const navGizmo = document.getElementById('viewport-nav-gizmo');
  if (navGizmo) {
    navGizmo.addEventListener('click', (e) => {
      const face = e.target.closest('.cube-face');
      if (face) {
        const view = face.getAttribute('data-view');
        if (view) viewport3D.setCameraPreset(view);
        return;
      }
      const compass = e.target.closest('.nav-compass');
      if (compass) {
        viewport3D.setCameraPreset('iso');
      }
    });
  }

  // --- Specialist Tool Modals ---
  const modalVerilog = document.getElementById('modal-verilog');
  const modalHpc = document.getElementById('modal-hpc');
  const modalReport = document.getElementById('modal-report');

  const btnOpenVerilog = document.getElementById('ribbon-btn-verilog');
  const btnOpenHpc = document.getElementById('ribbon-btn-hpc');
  const btnOpenReport = document.getElementById('ribbon-btn-report');
  const btnExportObj = document.getElementById('ribbon-btn-obj');

  // Modal Verilog Synthesis
  const btnSynthesizeModal = document.getElementById('btn-synthesize-modal');
  const verilogInput = document.getElementById('verilog-source-input');
  const verilogResults = document.getElementById('verilog-synthesis-results');

  if (btnOpenVerilog && modalVerilog) {
    btnOpenVerilog.addEventListener('click', () => {
      if (
        verilogInput &&
        !document.getElementById('modal-verilog-preset-bar') &&
        typeof document.createElement === 'function' &&
        verilogInput.parentNode &&
        typeof verilogInput.parentNode.insertBefore === 'function'
      ) {
        const presets = window.EDAStudioUI?.PRESETS || [];
        if (presets.length > 0) {
          const bar = document.createElement('div');
          bar.id = 'modal-verilog-preset-bar';
          bar.style.cssText = 'display:flex;gap:6px;align-items:center;margin-bottom:8px;';
          const sel = document.createElement('select');
          sel.id = 'modal-verilog-preset-select';
          sel.className = 'select-input';
          sel.style.cssText = 'flex:1;font-size:11px;min-width:0;';
          for (const p of presets) {
            const opt = document.createElement('option');
            opt.value = p.id;
            opt.textContent = p.label || p.id;
            sel.appendChild(opt);
          }
          const btnLoad = document.createElement('button');
          btnLoad.type = 'button';
          btnLoad.id = 'btn-modal-verilog-load-preset';
          btnLoad.className = 'btn-secondary';
          btnLoad.style.cssText = 'font-size:11px;padding:4px 10px;flex-shrink:0;';
          btnLoad.textContent = 'Load Subset Preset';
          btnLoad.addEventListener('click', () => {
            const chosen = presets.find((p) => p.id === sel.value) || presets[0];
            if (!chosen) return;
            verilogInput.value = chosen.source;
            savedTxtVerilogDraft = chosen.source;
          });
          bar.append(sel, btnLoad);
          verilogInput.parentNode.insertBefore(bar, verilogInput);
        }
      }
      if (verilogInput && !verilogInput.value.trim()) {
        const draft = document.getElementById('txt-verilog')?.value || savedTxtVerilogDraft || '';
        if (draft.trim()) verilogInput.value = draft;
      }
      modalVerilog.classList.add('active');
    });
  }
  const btnCloseVerilog = document.getElementById('btn-close-verilog');
  if (btnCloseVerilog && modalVerilog) {
    btnCloseVerilog.addEventListener('click', () => closeModalOverlay(modalVerilog));
  }

  if (btnSynthesizeModal && verilogInput) {
    btnSynthesizeModal.addEventListener('click', async () => {
      if (!window.omniEngAPI?.synthesizeVerilog) {
        if (verilogResults) {
          verilogResults.style.display = 'block';
          verilogResults.textContent = 'Synthesis Error: The limited Verilog analysis is unavailable.';
        }
        return;
      }
      const seq = ++verilogModalSeq;
      btnSynthesizeModal.disabled = true;
      try {
        const res = await window.omniEngAPI.synthesizeVerilog(verilogInput.value);
        if (seq !== verilogModalSeq || btnSynthesizeModal.isConnected === false) return;
        if (!res?.success) throw new Error(res?.error?.message || 'The limited Verilog analysis is unavailable.');
        if (!verilogResults || !window.OmniEdaResultView?.renderVerilogResult) {
          throw new Error('The experimental Verilog result view is unavailable.');
        }
        const rendered = window.OmniEdaResultView.renderVerilogResult(res, document, verilogResults);
        if (!rendered.success)
          throw new Error(rendered.error || 'The experimental Verilog result could not be rendered.');
        verilogResults.style.display = 'block';
      } catch (err) {
        if (seq !== verilogModalSeq || btnSynthesizeModal.isConnected === false) return;
        if (verilogResults) {
          verilogResults.style.display = 'block';
          verilogResults.textContent = `Synthesis Error: ${String(err?.message ?? err)}`;
        }
      } finally {
        if (seq === verilogModalSeq && btnSynthesizeModal.isConnected !== false) {
          btnSynthesizeModal.disabled = false;
        }
      }
    });
  }

  // Cloud HPC Modal
  const hpcTierText = document.getElementById('hpc-tier-status-text');
  const hpcNodesGrid = document.getElementById('hpc-nodes-grid');
  const btnSubmitHpcJob = document.getElementById('btn-submit-hpc-job');
  const hpcJobTypeInput = document.getElementById('hpc-job-type-input');
  const hpcJobRanksInput = document.getElementById('hpc-job-ranks-input');
  const hpcJobParamsInput = document.getElementById('hpc-job-params-input');
  const hpcSubmitStatus = document.getElementById('hpc-submit-status');

  async function refreshHpcTelemetry() {
    if (!window.omniEngAPI || !window.omniEngAPI.getClusterStatus) {
      // FIP-32: surface the missing capability once instead of a silent no-op (no throw).
      if (!refreshHpcTelemetry._capabilityAbsentWarned) {
        refreshHpcTelemetry._capabilityAbsentWarned = true;
        console.warn(
          '[OmniEng capability-unavailable] omniEngAPI.getClusterStatus is not exposed; HPC cluster telemetry polling is disabled.'
        );
      }
      return;
    }
    const seq = ++hpcTelemetrySeq;
    try {
      const data = await window.omniEngAPI.getClusterStatus();
      if (seq !== hpcTelemetrySeq) return;
      if (hpcTierText) {
        hpcTierText.textContent =
          data?.configured === true
            ? `Configured provider: ${String(data.providerName || 'unknown').slice(0, 200)}`
            : 'Not configured';
      }
      if (hpcNodesGrid) {
        hpcNodesGrid.replaceChildren();
        const nodes = Array.isArray(data?.nodesSample) ? data.nodesSample.slice(0, 100) : [];
        if (nodes.length === 0) {
          hpcNodesGrid.textContent = 'No scheduler telemetry is available.';
        } else {
          for (const node of nodes) {
            if (!node || typeof node !== 'object') continue;
            const box = document.createElement('div');
            box.className = 'node-box';
            const header = document.createElement('div');
            header.className = 'node-box-header';
            const id = document.createElement('span');
            id.textContent = String(node.id ?? 'unknown').slice(0, 200);
            const cpuLoad = Number.isFinite(node.cpuLoadPct) ? Math.max(0, Math.min(100, node.cpuLoadPct)) : null;
            const cpu = document.createElement('span');
            cpu.textContent = cpuLoad === null ? 'CPU: unavailable' : `CPU: ${cpuLoad}%`;
            if (cpuLoad !== null) cpu.style.color = cpuLoad > 80 ? 'var(--accent-amber)' : 'var(--accent-cyan)';
            header.append(id, cpu);
            box.appendChild(header);

            const details = document.createElement('div');
            details.style.cssText = 'font-size:var(--font-scale-xs, 11px);color:var(--fg-3, var(--text-dim));';
            const gpuLoad = Number.isFinite(node.gpuLoadPct) ? `${node.gpuLoadPct}%` : 'unavailable';
            const memoryLoad = Number.isFinite(node.memUsagePct) ? `${node.memUsagePct}%` : 'unavailable';
            details.textContent = `GPU: ${gpuLoad} | Mem: ${memoryLoad}`;
            box.appendChild(details);

            if (cpuLoad !== null) {
              const barBackground = document.createElement('div');
              barBackground.className = 'load-bar-bg';
              const barFill = document.createElement('div');
              barFill.className = 'load-bar-fill';
              barFill.style.width = `${cpuLoad}%`;
              barBackground.appendChild(barFill);
              box.appendChild(barBackground);
            }
            hpcNodesGrid.appendChild(box);
          }
        }
      }
      // The submit control becomes operational only when a real compute
      // provider is configured; the backend handler validates the request
      // and returns an honest UNSUPPORTED error otherwise.
      if (btnSubmitHpcJob) btnSubmitHpcJob.disabled = data?.configured !== true;
    } catch (err) {
      if (seq !== hpcTelemetrySeq) return;
      console.warn('HPC telemetry fetch error', err);
      if (btnSubmitHpcJob) btnSubmitHpcJob.disabled = true;
    }
  }

  async function submitHpcJobFromForm() {
    if (hpcSubmitStatus) {
      hpcSubmitStatus.textContent = 'Submitting job request...';
      hpcSubmitStatus.style.color = 'var(--text-muted)';
    }
    const seq = ++hpcSubmitSeq;
    const wasDisabled = Boolean(btnSubmitHpcJob?.disabled);
    if (btnSubmitHpcJob) btnSubmitHpcJob.disabled = true;
    try {
      const jobType = (hpcJobTypeInput?.value || '').trim();
      const ranksText = (hpcJobRanksInput?.value || '').trim();
      const paramsText = (hpcJobParamsInput?.value || '').trim();
      if (!jobType) throw new Error('Enter a job type.');
      const ranks = Number(ranksText);
      if (!Number.isInteger(ranks) || ranks < 1) throw new Error('Ranks must be a positive integer.');
      let params = {};
      if (paramsText) {
        const parsed = JSON.parse(paramsText);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('Parameter object must be a JSON object.');
        }
        params = parsed;
      }
      if (!window.omniEngAPI?.submitHPCJob) {
        throw new Error('The job submission channel is unavailable in this application build.');
      }
      const result = await window.omniEngAPI.submitHPCJob(jobType, params, ranks);
      if (seq !== hpcSubmitSeq) return;
      if (hpcSubmitStatus) {
        if (result?.success === true) {
          const jobId = result.jobId === undefined ? '' : ` (job id: ${String(result.jobId).slice(0, 80)})`;
          hpcSubmitStatus.textContent = `Job accepted${jobId}.`;
          hpcSubmitStatus.style.color = 'var(--accent-cyan)';
        } else {
          const code = result?.error?.code ? ` [${result.error.code}]` : '';
          hpcSubmitStatus.textContent = `Submission rejected${code}: ${String(result?.error?.message || 'unknown error').slice(0, 220)}`;
          hpcSubmitStatus.style.color = 'var(--accent-amber)';
        }
      }
      await refreshHpcTelemetry();
    } catch (err) {
      if (seq !== hpcSubmitSeq) return;
      if (hpcSubmitStatus) {
        hpcSubmitStatus.textContent = `Submission error: ${String(err?.message ?? err).slice(0, 220)}`;
        hpcSubmitStatus.style.color = 'var(--accent-amber)';
      }
      if (btnSubmitHpcJob) btnSubmitHpcJob.disabled = wasDisabled;
    }
  }
  if (btnSubmitHpcJob) {
    btnSubmitHpcJob.addEventListener('click', () => {
      submitHpcJobFromForm();
    });
  }

  if (btnOpenHpc && modalHpc) {
    btnOpenHpc.addEventListener('click', async () => {
      modalHpc.classList.add('active');
      await refreshHpcTelemetry();
    });
  }
  const btnCloseHpc = document.getElementById('btn-close-hpc');
  if (btnCloseHpc && modalHpc) {
    btnCloseHpc.addEventListener('click', () => closeModalOverlay(modalHpc));
  }

  // Audit Report Modal
  const reportIframe = document.getElementById('report-iframe');
  if (btnOpenReport && modalReport) {
    btnOpenReport.addEventListener('click', async () => {
      const seq = ++reportReqSeq;
      modalReport.classList.add('active');
      let settled = false;
      const loadingTimer = setTimeout(() => {
        if (!settled && seq === reportReqSeq && modalReport.classList.contains('active') && reportIframe) {
          reportIframe.srcdoc =
            '<!doctype html><html lang="en"><head><meta charset="utf-8"><style>body{font:14px/1.55 system-ui,sans-serif;background:#ffffff;color:#0f172a;margin:28px auto;max-width:820px;padding:0 20px;}h1{font-size:20px;margin:0 0 10px;color:#0f172a;}p{color:#475569;margin:0;}</style></head><body><h1>Generating engineering evidence report…</h1><p>Assembling project revision, engine provenance, and verification hashes.</p></body></html>';
        }
      }, 450);
      try {
        if (!window.omniMaturityReport && window.omniEngAPI?.getFeatureMaturity) {
          const mat = await window.omniEngAPI.getFeatureMaturity().catch(() => null);
          if (seq !== reportReqSeq) {
            settled = true;
            clearTimeout(loadingTimer);
            return;
          }
          if (mat?.success) window.omniMaturityReport = mat;
        }
        const evidence = assembleProjectEvidence() || window.omniProjectEvidence || null;
        if (!evidence || !Array.isArray(evidence.results) || evidence.results.length === 0) {
          settled = true;
          clearTimeout(loadingTimer);
          if (reportIframe) {
            reportIframe.srcdoc =
              '<!doctype html><html lang="en"><head><meta charset="utf-8"><style>body{font:14px/1.55 system-ui,sans-serif;background:#ffffff;color:#0f172a;margin:28px auto;max-width:820px;padding:0 20px;}h1{font:20px;margin:0 0 10px;color:#0f172a;}p{color:#334155;margin:0;}</style></head><body><h1>No session calculation evidence yet</h1><p>Run at least one engineering calculation or model operation in this session first, then reopen this report to review its hashes and provenance.</p></body></html>';
          }
          return;
        }
        window.omniProjectEvidence = evidence;
        if (!window.omniEngAPI?.generateAuditReport) {
          throw new Error('The audit report generator IPC route is unavailable.');
        }
        const report = await window.omniEngAPI.generateAuditReport(evidence);
        settled = true;
        clearTimeout(loadingTimer);
        if (seq !== reportReqSeq || !modalReport.classList.contains('active')) return;
        if (reportIframe) {
          if (report?.success && typeof report.htmlReport === 'string') {
            reportIframe.srcdoc = report.htmlReport;
          } else {
            reportIframe.srcdoc =
              '<!doctype html><html lang="en"><head><meta charset="utf-8"><style>body{font:14px/1.55 system-ui,sans-serif;background:#ffffff;color:#0f172a;margin:28px auto;max-width:820px;padding:0 20px;}h1{font:20px;margin:0 0 10px;color:#0f172a;}p{color:#334155;margin:0;}</style></head><body><h1>Report unavailable</h1><p>Provide project revision, engine version, hashed inputs, and result provenance before generating an engineering evidence report.</p></body></html>';
          }
        }
      } catch (err) {
        settled = true;
        clearTimeout(loadingTimer);
        if (seq !== reportReqSeq) return;
        console.error('Audit report generation error', err);
        if (reportIframe) {
          reportIframe.srcdoc =
            '<!doctype html><html lang="en"><head><meta charset="utf-8"><style>body{font:14px/1.55 system-ui,sans-serif;background:#ffffff;color:#0f172a;margin:28px auto;max-width:820px;padding:0 20px;}h1{font:20px;margin:0 0 10px;color:#991b1b;}p{color:#334155;margin:0;}</style></head><body><h1>Report generation failed</h1><p>Unable to assemble engineering audit evidence in this session.</p></body></html>';
        }
      }
    });
  }
  const btnCloseReport = document.getElementById('btn-close-report');
  if (btnCloseReport && modalReport) {
    btnCloseReport.addEventListener('click', () => closeModalOverlay(modalReport));
  }
  const btnPrintReport = document.getElementById('btn-print-report');
  if (btnPrintReport && reportIframe) {
    btnPrintReport.addEventListener('click', () => {
      if (typeof window !== 'undefined' && (window.__OMNI_TEST_MODE__ || window.navigator?.webdriver)) {
        console.log('[Print] Automated test mode detected, bypassing native print dialog');
        return;
      }
      try {
        if (reportIframe.contentWindow && typeof reportIframe.contentWindow.print === 'function') {
          reportIframe.contentWindow.print();
        } else {
          window.print();
        }
      } catch (err) {
        console.warn('Iframe print error, falling back to window.print():', err);
        window.print();
      }
    });
  }

  // --- Experimental Frequency Response & Bode Plot Modal ---
  const modalBode = document.getElementById('modal-bode');
  const btnOpenBode = document.getElementById('ribbon-btn-bode');
  const btnCloseBode = document.getElementById('btn-close-bode');
  const btnRecomputeBode = document.getElementById('btn-recompute-bode');
  const bodePresetSelect = document.getElementById('bode-preset-select');
  const bodeSvgContainer = document.getElementById('bode-plot-svg-container');
  const bodeMetricsSummary = document.getElementById('bode-metrics-summary');

  async function runBodeAnalysis() {
    if (!window.omniEngAPI?.solveBode) {
      if (bodeSvgContainer) bodeSvgContainer.textContent = 'The experimental Bode analysis route is unavailable.';
      if (bodeMetricsSummary) bodeMetricsSummary.textContent = 'No margin values are available.';
      return;
    }

    const preset = window.OmniBodeChartModel?.getSyntheticPreset(bodePresetSelect?.value);
    if (!preset) {
      if (bodeSvgContainer)
        bodeSvgContainer.textContent = 'Select a supported transfer-function Bode preset to continue.';
      if (bodeMetricsSummary) bodeMetricsSummary.textContent = 'No margin values are available.';
      return;
    }

    const seq = ++bodeReqSeq;
    if (btnRecomputeBode) btnRecomputeBode.disabled = true;
    try {
      const bodeRequest = {
        numCoeffs: preset.numCoeffs,
        denCoeffs: preset.denCoeffs,
        omegaMin: 0.1,
        omegaMax: 1000,
        points: 80
      };
      const res = await window.omniEngAPI.solveBode(bodeRequest);
      if (seq !== bodeReqSeq) return;
      if (res?.success) {
        recordSessionSolve({
          domain: 'controls',
          name: 'bode_frequency_response',
          units: 'Hz (frequency sweep)',
          input: bodeRequest
        });
      }
      renderBodeSVG(res);
    } catch (err) {
      if (seq !== bodeReqSeq) return;
      if (bodeSvgContainer) {
        bodeSvgContainer.textContent = `Bode estimate unavailable: ${String(err?.message ?? err)}`;
      }
    } finally {
      if (seq === bodeReqSeq && btnRecomputeBode) btnRecomputeBode.disabled = false;
    }
  }

  function renderBodeSVG(data) {
    if (!window.OmniBodeChartModel?.render) {
      if (bodeSvgContainer) bodeSvgContainer.textContent = 'The experimental Bode chart renderer is unavailable.';
      if (bodeMetricsSummary) bodeMetricsSummary.textContent = 'No margin values are available.';
      return;
    }

    window.OmniBodeChartModel.render(data, document, bodeSvgContainer, bodeMetricsSummary);
  }

  if (btnOpenBode && modalBode) {
    btnOpenBode.addEventListener('click', async () => {
      modalBode.classList.add('active');
      await runBodeAnalysis();
    });
  }
  if (btnCloseBode && modalBode) {
    btnCloseBode.addEventListener('click', () => closeModalOverlay(modalBode));
  }
  if (btnRecomputeBode) {
    btnRecomputeBode.addEventListener('click', runBodeAnalysis);
  }

  // --- Optical Spot Diagram & MTF Modal ---
  const modalOpticalInspector = document.getElementById('modal-optical-inspector');
  const btnOpenOpticalInspector = document.getElementById('ribbon-btn-optics');
  const btnCloseOpticalInspector = document.getElementById('btn-close-optical-inspector');
  const opticalInspectorBody = document.getElementById('optical-inspector-body');
  let opticalInspectorInstance = null;
  let lastOpticalInspectionResult = null;
  let opticalInspectionRequestSequence = 0;

  async function runOpticalInspection(request) {
    if (!opticalInspectorInstance && window.OpticalInspectorUI) {
      opticalInspectorInstance = new window.OpticalInspectorUI('optical-inspector-body');
    }
    if (!opticalInspectorInstance) return;
    if (!request) {
      if (opticalInspectorInstance.hasMountedForm?.()) {
        opticalInspectorInstance._applyThemeToCanvases?.();
        return;
      }
      opticalInspectorInstance.render(
        lastOpticalInspectionResult || {
          success: false,
          status: 'input-required',
          validationLevel: 'experimental',
          error: {
            code: 'INVALID_INPUT',
            message: 'Supply an optical surface array and trace settings to calculate spot and MTF estimates.'
          }
        }
      );
      return;
    }

    const requestToken = ++opticalInspectionRequestSequence;
    opticalInspectorInstance.captureDraftInputs?.();
    opticalInspectorInstance.setInputRequest(request);
    lastOpticalInspectionResult = null;
    if (!window.omniEngAPI?.solveSkewOptics) {
      opticalInspectorInstance.render({
        success: false,
        status: 'unavailable',
        validationLevel: 'experimental',
        error: { code: 'UNSUPPORTED', message: 'The optical ray-trace IPC route is unavailable in this build.' }
      });
      return;
    }
    try {
      const result = await window.omniEngAPI.solveSkewOptics(request);
      if (requestToken !== opticalInspectionRequestSequence) return; // stale request; a newer one superseded this
      lastOpticalInspectionResult = result?.success === true ? result : null;
      opticalInspectorInstance.render(result);
    } catch (error) {
      if (requestToken !== opticalInspectionRequestSequence) return;
      opticalInspectorInstance.render({
        success: false,
        status: 'numerical-failure',
        validationLevel: 'experimental',
        error: { code: 'NUMERICAL_FAILURE', message: error.message || 'The supplied system could not be traced.' }
      });
    }
  }

  if (opticalInspectorBody) {
    opticalInspectorBody.addEventListener('click', async (event) => {
      const runBtn = event.target.closest?.('#btn-run-optical-inspection');
      if (!runBtn || !opticalInspectorInstance) return;
      try {
        const request = opticalInspectorInstance.readInputRequest();
        const status = document.getElementById('optical-run-status');
        if (status) status.textContent = 'Tracing the supplied system…';
        runBtn.disabled = true;
        try {
          await runOpticalInspection(request);
        } finally {
          if (runBtn.isConnected !== false) runBtn.disabled = false;
        }
      } catch (error) {
        const status = document.getElementById('optical-run-status');
        if (status) status.textContent = error.message || 'Check the supplied optical inputs.';
      }
    });
  }

  if (btnOpenOpticalInspector && modalOpticalInspector) {
    btnOpenOpticalInspector.addEventListener('click', async () => {
      modalOpticalInspector.classList.add('active');
      await runOpticalInspection();
    });
  }
  if (btnCloseOpticalInspector && modalOpticalInspector) {
    btnCloseOpticalInspector.addEventListener('click', () => closeModalOverlay(modalOpticalInspector));
  }

  // --- Experimental caller-supplied SPICE waveform viewer ---
  const modalSpiceOscilloscope = document.getElementById('modal-spice-oscilloscope');
  const btnOpenSpiceOscilloscope = document.getElementById('ribbon-btn-scope');
  const btnCloseSpiceOscilloscope = document.getElementById('btn-close-spice-oscilloscope');
  let spiceOscilloscopeInstance = null;

  async function runSpiceOscilloscope() {
    const solveFn = window.omniEngAPI?.solveSpiceCircuit
      ? (request) => window.omniEngAPI.solveSpiceCircuit(request)
      : null;
    if (!spiceOscilloscopeInstance && window.SpiceOscilloscopeUI) {
      spiceOscilloscopeInstance = new window.SpiceOscilloscopeUI('spice-oscilloscope-body', solveFn);
    } else if (spiceOscilloscopeInstance) {
      spiceOscilloscopeInstance.solveCircuit = solveFn;
    }
    if (!spiceOscilloscopeInstance) {
      const host = document.getElementById('spice-oscilloscope-body');
      if (host) host.textContent = 'The experimental SPICE waveform viewer is unavailable in this build.';
      return;
    }
    if (spiceOscilloscopeInstance.hasMountedForm?.()) {
      spiceOscilloscopeInstance._applyThemeToElements?.();
    } else {
      spiceOscilloscopeInstance.render();
    }
    if (!solveFn) {
      const status = spiceOscilloscopeInstance.container?.querySelector?.('#spice-run-status');
      if (status) status.textContent = 'The SPICE service is unavailable.';
    }
  }

  if (btnOpenSpiceOscilloscope && modalSpiceOscilloscope) {
    btnOpenSpiceOscilloscope.addEventListener('click', async () => {
      modalSpiceOscilloscope.classList.add('active');
      await runSpiceOscilloscope();
    });
  }
  if (btnCloseSpiceOscilloscope && modalSpiceOscilloscope) {
    btnCloseSpiceOscilloscope.addEventListener('click', () => closeModalOverlay(modalSpiceOscilloscope));
  }

  // --- Experimental plant flowsheet status modal ---
  const modalFlowsheetPfd = document.getElementById('modal-flowsheet-pfd');
  const btnOpenFlowsheetPfd = document.getElementById('ribbon-btn-pfd');
  const btnCloseFlowsheetPfd = document.getElementById('btn-close-flowsheet-pfd');
  let flowsheetPfdInstance = null;

  async function runFlowsheetPfd() {
    try {
      const solveFn = window.omniEngAPI?.solveFlowsheet ? (request) => window.omniEngAPI.solveFlowsheet(request) : null;
      if (!flowsheetPfdInstance && window.FlowsheetPfdUI) {
        flowsheetPfdInstance = new window.FlowsheetPfdUI('flowsheet-pfd-body', solveFn);
      } else if (flowsheetPfdInstance && typeof flowsheetPfdInstance.setSolveCallback === 'function') {
        flowsheetPfdInstance.setSolveCallback(solveFn);
      }
      if (!flowsheetPfdInstance) {
        const host = document.getElementById('flowsheet-pfd-body');
        if (host) host.textContent = 'The experimental flowsheet panel is unavailable in this build.';
        return;
      }
      const res =
        flowsheetPfdInstance.lastResult ||
        (!solveFn
          ? { success: false, error: { message: 'The flowsheet solver IPC route is unavailable in this build.' } }
          : null);
      flowsheetPfdInstance.render(res);
    } catch (err) {
      console.error('Flowsheet PFD error:', err);
    }
  }

  if (btnOpenFlowsheetPfd && modalFlowsheetPfd) {
    btnOpenFlowsheetPfd.addEventListener('click', async () => {
      modalFlowsheetPfd.classList.add('active');
      await runFlowsheetPfd();
    });
  }
  if (btnCloseFlowsheetPfd && modalFlowsheetPfd) {
    btnCloseFlowsheetPfd.addEventListener('click', () => closeModalOverlay(modalFlowsheetPfd));
  }

  // --- Experimental P&ID studio modal ---
  const modalPidStudio = document.getElementById('modal-pid-studio');
  const btnOpenPidStudio = document.getElementById('ribbon-btn-pid');
  const btnClosePidStudio = document.getElementById('btn-close-pid-studio');
  let pidStudioInstance = null;

  /**
   * Opens the P&ID Studio, optionally switches to Plant mode, maximizes the
   * workspace, selects a template, and shows a specific sheet index.
   * Default path is the inline stage (btn-view-pid sequence via setViewMode);
   * the modal is used only when maximize or modal is explicitly true (the
   * ?max= launch param passes maximize, so it keeps modal+maximize).
   */
  async function openPidStudio({
    template = null,
    maximize = false,
    modal = false,
    sheetIndex = null,
    activatePlant = false,
    syncRibbon = false,
    logOpen = false
  } = {}) {
    const useModal = maximize === true || modal === true;
    if (activatePlant) {
      const actPlant = document.getElementById('act-Plant');
      if (actPlant) {
        actPlant.click();
      } else {
        switchStudio('oilgas');
        setViewMode('pid');
      }
    }
    if (!useModal) {
      // Stage path: replicate btn-view-pid exactly — setViewMode('pid') hides
      // the 3D/diagram/EDA canvases + nav gizmo/viewcube/HUD, activates the
      // P&ID tab, syncs the oilgas studio, and _attachPidStudioToStage()
      // moves the studio root into #pid-stage-host (body.pid-workspace-active
      // widens the canvas). The modal overlay is never activated here.
      _hideStartOverlay();
      if (modalPidStudio) modalPidStudio.classList.remove('active');
      const pidStageHostActive = () => {
        try {
          const h = document.getElementById('pid-stage-host');
          return Boolean(h && !h.hidden && h.classList?.contains('active'));
        } catch (_) {
          return false;
        }
      };
      if (!pidStageHostActive()) {
        try {
          setViewMode('pid');
        } catch (err) {
          console.warn('[P&ID Studio] PID stage could not be shown:', err?.message || err);
        }
      }
      if (syncRibbon && btnOpenPidStudio) {
        btnOpenPidStudio.classList.add('active', 'pressed');
      }
      const isLight = document.body?.classList?.contains('theme-light');
      const isHighContrast = document.body?.classList?.contains('theme-high-contrast');
      pidStudioInstance = _ensurePidStudioInstance() || pidStudioInstance;
      if (!pidStageHostActive()) _attachPidStudioToStage();
      if (pidStudioInstance) {
        window.pidStudio = pidStudioInstance;
        pidStudioInstance._theme = isLight ? 'daylight' : 'slate';
        const pidCardHost = document.getElementById('pid-stage-host') || modalPidStudio;
        pidCardHost?.querySelectorAll?.('.pid-card').forEach((card) => {
          card.classList.toggle('theme-light', isLight);
          card.classList.toggle('theme-high-contrast', isHighContrast);
        });
        if (template && pidStudioInstance.elements && pidStudioInstance.elements.templateSelect) {
          pidStudioInstance.elements.templateSelect.value = template;
        }
        // Blank-first: only an explicit template caller generates; otherwise the
        // studio lazy blank initializer (render/_maybeInitBlankDocument) applies.
        if (template && typeof pidStudioInstance.generate === 'function') {
          await pidStudioInstance.generate(template);
          if (!_pidStageOwnsKeys()) return pidStudioInstance;
        } else if (
          (!Array.isArray(pidStudioInstance.sheets) || pidStudioInstance.sheets.length === 0) &&
          typeof pidStudioInstance._maybeInitBlankDocument === 'function'
        ) {
          try {
            pidStudioInstance._maybeInitBlankDocument();
          } catch (_) {}
        }
        _startPidDirtyPolling();
        if (typeof updateProjectHistoryUI === 'function') {
          try {
            void updateProjectHistoryUI();
          } catch (_) {}
        }
        if (
          Number.isInteger(sheetIndex) &&
          sheetIndex >= 0 &&
          Array.isArray(pidStudioInstance.sheets) &&
          sheetIndex < pidStudioInstance.sheets.length &&
          typeof pidStudioInstance._showSheet === 'function'
        ) {
          pidStudioInstance._showSheet(sheetIndex);
        }
        _schedulePidFitZoom(pidStudioInstance);
      }
    } else if (modalPidStudio) {
      _hideStartOverlay();
      _attachPidStudioToModal();
      modalPidStudio.classList.add('active');
      if (syncRibbon && btnOpenPidStudio) {
        btnOpenPidStudio.classList.add('active', 'pressed');
      }
      const isLight = document.body.classList.contains('theme-light');
      const isHighContrast = document.body.classList.contains('theme-high-contrast');
      pidStudioInstance = _ensurePidStudioInstance() || pidStudioInstance;
      _attachPidStudioToModal();
      if (pidStudioInstance) {
        window.pidStudio = pidStudioInstance;
        pidStudioInstance._theme = isLight ? 'daylight' : 'slate';
        modalPidStudio.querySelectorAll('.pid-card').forEach((card) => {
          card.classList.toggle('theme-light', isLight);
          card.classList.toggle('theme-high-contrast', isHighContrast);
        });
        if (maximize && !pidStudioInstance.isMaximized && typeof pidStudioInstance._toggleMaximize === 'function') {
          pidStudioInstance._toggleMaximize();
        }
        if (template && pidStudioInstance.elements && pidStudioInstance.elements.templateSelect) {
          pidStudioInstance.elements.templateSelect.value = template;
        }
        // Blank-first: only an explicit template caller generates; otherwise the
        // studio lazy blank initializer (render/_maybeInitBlankDocument) applies.
        if (template && typeof pidStudioInstance.generate === 'function') {
          await pidStudioInstance.generate(template);
          if (!modalPidStudio.classList.contains('active')) return pidStudioInstance;
        } else if (
          (!Array.isArray(pidStudioInstance.sheets) || pidStudioInstance.sheets.length === 0) &&
          typeof pidStudioInstance._maybeInitBlankDocument === 'function'
        ) {
          try {
            pidStudioInstance._maybeInitBlankDocument();
          } catch (_) {}
        }
        _startPidDirtyPolling();
        if (typeof updateProjectHistoryUI === 'function') {
          try {
            void updateProjectHistoryUI();
          } catch (_) {}
        }
        if (
          Number.isInteger(sheetIndex) &&
          sheetIndex >= 0 &&
          Array.isArray(pidStudioInstance.sheets) &&
          sheetIndex < pidStudioInstance.sheets.length &&
          typeof pidStudioInstance._showSheet === 'function'
        ) {
          pidStudioInstance._showSheet(sheetIndex);
        }
        _schedulePidFitZoom(pidStudioInstance, 170);
      }
    }
    if (logOpen) {
      const pidTarget = document.getElementById('pid-studio-container') || document.querySelector('.pid-card');
      if (pidTarget) {
        pidTarget.scrollIntoView?.({ behavior: 'smooth' });
        pidTarget.focus?.();
      }
      addAiMessage('[P&ID Studio] Opened Process Engineering & Instrumentation Diagram workspace.');
    }
    return pidStudioInstance;
  }

  if (btnOpenPidStudio && modalPidStudio) {
    btnOpenPidStudio.addEventListener('click', () => {
      void openPidStudio({ syncRibbon: true });
    });
  }
  if (btnClosePidStudio && modalPidStudio) {
    btnClosePidStudio.addEventListener('click', () => closeModalOverlay(modalPidStudio));
  }

  // --- ISO 10303-21 STEP Export Ribbon Button ---
  const btnExportStep = document.getElementById('ribbon-btn-step');
  if (btnExportStep) {
    btnExportStep.addEventListener('click', async () => {
      try {
        try {
          window.omniSetSolverProgress?.('Exporting STEP…', 40);
        } catch (_) {}
        const res = await window.omniEngAPI.exportSTEP({
          width: state.manualParams.cadWidth,
          height: state.manualParams.cadHeight,
          depth: state.manualParams.cadDepth,
          units: 'mm',
          name: `OmniEng_${state.currentStudio}_Solid`
        });
        if (res && res.stepText) {
          const blob = new Blob([res.stepText], { type: 'application/step' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = res.filename || 'omnieng_model.step';
          a.click();
          URL.revokeObjectURL(url);
          addAiMessage(
            `Exported STEP-format geometry text: <code>${res.filename}</code> (${(res.stepText.length / 1024).toFixed(1)} KB). The file has not been independently validated for interoperability.`
          );
        } else {
          addAiMessage('[Export STEP] Export returned no STEP data.');
        }
      } catch (err) {
        console.error('STEP export error:', err);
        addAiMessage(`[Export STEP] Failed: ${err?.message || err}`);
      }
    });
  }

  function buildDefaultGerberLayout() {
    const pcbComps = Array.isArray(schematicLayoutUI?.pcbComponents) ? schematicLayoutUI.pcbComponents : [];
    const edaCells = Array.isArray(schematicLayoutUI?.edaCells) ? schematicLayoutUI.edaCells : [];
    const sourceItems = (pcbComps.length > 0 ? pcbComps : edaCells)
      .filter(
        (item) =>
          item &&
          Number.isFinite(item.x) &&
          Number.isFinite(item.y) &&
          Number.isFinite(item.w) &&
          item.w > 0 &&
          Number.isFinite(item.h) &&
          item.h > 0
      )
      .slice(0, 64);

    if (sourceItems.length === 0) {
      // No user board geometry exists — never fabricate a demonstration layout.
      return null;
    }

    const clampCoordMm = (px) => Number(Math.max(-900, Math.min(900, px * 0.1)).toFixed(3));
    const clampDimMm = (px, minVal = 0.25, maxVal = 12) =>
      Number(Math.max(minVal, Math.min(maxVal, px * 0.05)).toFixed(3));

    const pads = [];
    const solderMaskOpenings = [];
    const vias = [];
    const holes = [];
    const traces = [];
    let xMin = Infinity;
    let yMin = Infinity;
    let xMax = -Infinity;
    let yMax = -Infinity;

    for (const item of sourceItems) {
      const cx = clampCoordMm(item.x + item.w * 0.5);
      const cy = clampCoordMm(item.y + item.h * 0.5);
      const padW = clampDimMm(item.w * 0.25, 0.8, 3.2);
      const padH = clampDimMm(item.h * 0.25, 0.6, 2.4);
      const pinOffset = Math.max(0.8, Math.min(4.5, item.w * 0.025));

      const pLeftX = Number((cx - pinOffset).toFixed(3));
      const pRightX = Number((cx + pinOffset).toFixed(3));
      pads.push(
        { shape: 'RECT', widthMm: padW, heightMm: padH, x: pLeftX, y: cy },
        { shape: 'RECT', widthMm: padW, heightMm: padH, x: pRightX, y: cy }
      );
      solderMaskOpenings.push(
        {
          shape: 'RECT',
          widthMm: Number((padW + 0.15).toFixed(3)),
          heightMm: Number((padH + 0.15).toFixed(3)),
          x: pLeftX,
          y: cy
        },
        {
          shape: 'RECT',
          widthMm: Number((padW + 0.15).toFixed(3)),
          heightMm: Number((padH + 0.15).toFixed(3)),
          x: pRightX,
          y: cy
        }
      );

      const viaX = Number((cx + pinOffset + 1.5).toFixed(3));
      vias.push({ outerDiameterMm: 0.6, x: viaX, y: cy });
      holes.push({ diameterMm: 0.35, x: viaX, y: cy });

      xMin = Math.min(xMin, clampCoordMm(item.x) - 4);
      yMin = Math.min(yMin, clampCoordMm(item.y) - 4);
      xMax = Math.max(xMax, clampCoordMm(item.x + item.w) + 4);
      yMax = Math.max(yMax, clampCoordMm(item.y + item.h) + 4);
    }

    for (let i = 0; i + 2 < pads.length; i += 2) {
      traces.push({
        widthMm: 0.25,
        x1: pads[i + 1].x,
        y1: pads[i + 1].y,
        x2: pads[i + 2].x,
        y2: pads[i + 2].y
      });
    }
    if (traces.length === 0 && pads.length >= 2) {
      traces.push({
        widthMm: 0.25,
        x1: pads[0].x,
        y1: pads[0].y,
        x2: pads[1].x,
        y2: pads[1].y
      });
    }

    return {
      traces,
      pads,
      vias,
      solderMaskOpenings,
      holes,
      boardOutline: {
        outlineWidthMm: 0.2,
        xMin: Number(Math.max(-950, xMin).toFixed(3)),
        yMin: Number(Math.max(-950, yMin).toFixed(3)),
        xMax: Number(Math.min(950, Math.max(xMin + 10, xMax)).toFixed(3)),
        yMax: Number(Math.min(950, Math.max(yMin + 10, yMax)).toFixed(3))
      }
    };
  }

  // --- RS-274X Gerber Package Export Ribbon Button ---
  const btnExportGerber = document.getElementById('ribbon-btn-gerber');
  if (btnExportGerber) {
    btnExportGerber.addEventListener('click', async () => {
      try {
        const pcbData = buildDefaultGerberLayout();
        if (!pcbData) {
          addAiMessage('[Experimental EDA] No PCB layout to export — place components or run synthesis first.');
          return;
        }
        if (!window.omniEngAPI?.exportGerber) {
          addAiMessage('[Experimental EDA] Gerber export IPC is unavailable.');
          return;
        }
        const res = await window.omniEngAPI.exportGerber(pcbData);
        if (!res?.success || !res.package?.files) {
          addAiMessage(
            `[Experimental EDA] Gerber export unavailable: ${res?.error?.message || 'Invalid PCB layout input.'}`
          );
          return;
        }
        const files = Object.entries(res.package.files);
        window.__omniLastGerberExport = {
          layout: pcbData,
          files: files.map(([filename]) => filename)
        };
        if (typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
          for (const [filename, content] of files) {
            const blob = new Blob([content], { type: 'text/plain' });
            const url = URL.createObjectURL(blob);
            try {
              const a = document.createElement('a');
              a.href = url;
              a.download = filename;
              a.click?.();
            } finally {
              URL.revokeObjectURL?.(url);
            }
          }
        }
        addAiMessage(
          `[Experimental EDA] Exported ${files.length} Gerber/Excellon layer files (${pcbData.pads.length} pads, ${pcbData.traces.length} traces). Manufacturing compatibility has not been independently verified.`
        );
      } catch (err) {
        console.error('Gerber export error:', err);
        addAiMessage(`[Experimental EDA] Gerber export failed: ${err.message}`);
      }
    });
  }

  function serializeObjectToWavefrontObj(rootObj, solidName = 'omnieng_export') {
    const safeName = String(solidName || 'omnieng_export').replace(/[^A-Za-z0-9_.-]/g, '_');
    const lines = [`# OmniEng Wavefront OBJ Export`, `o ${safeName}`];
    let vOffset = 1;
    let triangleCount = 0;

    if (rootObj && typeof rootObj === 'object' && typeof THREE !== 'undefined') {
      const seen = new Set();
      const vA = new THREE.Vector3();
      const vB = new THREE.Vector3();
      const vC = new THREE.Vector3();
      const walk = (node, parentVisible) => {
        if (!node || typeof node !== 'object' || seen.has(node)) return;
        seen.add(node);
        const visible = parentVisible && node.visible !== false;
        if (!visible) return;
        const ud = node.userData || {};
        if (ud.isHelper || ud.isGizmoHandle || ud.isGridHelper) return;
        if (node.isLine || node.isLineSegments || node.isPoints) return;
        if (node.isMesh && node.geometry?.attributes?.position) {
          node.updateWorldMatrix?.(true, false);
          const worldMat = node.matrixWorld;
          const pos = node.geometry.attributes.position;
          const index = node.geometry.index;
          const triTotal = Math.floor((index ? index.count : pos.count) / 3);
          const groupName = String(node.name || ud.partName || `Part_${vOffset}`).replace(/[^A-Za-z0-9_.-]/g, '_');
          if (triTotal > 0) lines.push(`g ${groupName}`);
          for (let t = 0; t < triTotal; t++) {
            const ia = index ? index.getX(t * 3) : t * 3;
            const ib = index ? index.getX(t * 3 + 1) : t * 3 + 1;
            const ic = index ? index.getX(t * 3 + 2) : t * 3 + 2;
            const pts = [
              vA.set(pos.getX(ia), pos.getY(ia), pos.getZ(ia)).clone(),
              vB.set(pos.getX(ib), pos.getY(ib), pos.getZ(ib)).clone(),
              vC.set(pos.getX(ic), pos.getY(ic), pos.getZ(ic)).clone()
            ];
            for (const p of pts) {
              if (worldMat) p.applyMatrix4(worldMat);
              lines.push(`v ${p.x.toFixed(6)} ${p.y.toFixed(6)} ${p.z.toFixed(6)}`);
            }
            lines.push(`f ${vOffset} ${vOffset + 1} ${vOffset + 2}`);
            vOffset += 3;
            triangleCount += 1;
          }
        }
        if (Array.isArray(node.children)) {
          for (const child of node.children) walk(child, visible);
        }
      };
      walk(rootObj, true);
    }
    return { objText: lines.join('\n') + '\n', triangleCount };
  }

  // Wavefront OBJ Export
  if (btnExportObj) {
    btnExportObj.addEventListener('click', async () => {
      try {
        const sourceRoot = viewport3D?.currentMesh || viewport3D?.scene || null;
        let objContent = null;
        if (Array.isArray(state.cadFeatureList) && state.cadFeatureList.length > 0 && sourceRoot) {
          const exported = serializeObjectToWavefrontObj(sourceRoot, `omnieng_${state.currentStudio}_model`);
          if (exported.triangleCount > 0) {
            objContent = exported.objText;
          }
        }
        if (!objContent && window.omniEngAPI?.exportCADOBJ) {
          const res = await window.omniEngAPI.exportCADOBJ({
            width: Math.max(0.1, Number(state.manualParams.cadWidth) || 75),
            height: Math.max(0.1, Number(state.manualParams.cadHeight) || 20),
            depth: Math.max(0.1, Number(state.manualParams.cadDepth) || 40),
            units: 'mm'
          });
          objContent = typeof res === 'string' ? res : typeof res?.obj === 'string' ? res.obj : null;
        }
        if (!objContent || !objContent.trim()) {
          addAiMessage('[Export OBJ] No visible geometry is available to export.');
          return;
        }
        const blob = new Blob([objContent], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `omnieng_${state.currentStudio}_model.obj`;
        a.click();
        URL.revokeObjectURL(url);
        addAiMessage(`[Export OBJ] Exported Wavefront OBJ geometry (<code>${a.download}</code>).`);
      } catch (err) {
        console.error('CAD OBJ export error', err);
        addAiMessage(`[Export OBJ] Export failed: ${err?.message || err}`);
      }
    });
  }

  // --- Phase 1 Project Lifecycle, Atomic Persistence & Undo/Redo ---
  function getProjectAPI() {
    const api = window.omniEngAPI || {};
    const proj = window.omnieng?.projects || {};
    return {
      newProject: (params) =>
        typeof api.newProject === 'function'
          ? api.newProject(params)
          : typeof proj.newProject === 'function'
            ? proj.newProject(params)
            : proj.new?.(params),
      saveProject: (params) =>
        typeof api.saveProject === 'function'
          ? api.saveProject(params)
          : typeof proj.saveProject === 'function'
            ? proj.saveProject(params)
            : proj.save?.(params),
      openProject: (params) =>
        typeof api.openProject === 'function'
          ? api.openProject(params)
          : typeof proj.openProject === 'function'
            ? proj.openProject(params)
            : proj.open?.(params),
      undo: () =>
        typeof api.undo === 'function'
          ? api.undo()
          : typeof api.undoProjectCommand === 'function'
            ? api.undoProjectCommand()
            : proj.undo?.(),
      redo: () =>
        typeof api.redo === 'function'
          ? api.redo()
          : typeof api.redoProjectCommand === 'function'
            ? api.redoProjectCommand()
            : proj.redo?.(),
      getHistory: () => (typeof api.getProjectHistory === 'function' ? api.getProjectHistory() : proj.getHistory?.())
    };
  }

  async function updateProjectHistoryUI(summary) {
    const applyHistoryState = (resolved) => {
      const pidActive = _isPidViewActive();
      const pidCanUndo = pidActive && _pidDocCanUndo();
      const pidCanRedo = pidActive && _pidDocCanRedo();
      const canUndo = Boolean(resolved?.canUndo || localUndoStack.length > 0 || pidCanUndo);
      const canRedo = Boolean(resolved?.canRedo || localRedoStack.length > 0 || pidCanRedo);
      const btnUndoElem = document.getElementById('ribbon-btn-undo');
      const btnRedoElem = document.getElementById('ribbon-btn-redo');
      if (btnUndoElem) {
        btnUndoElem.disabled = !canUndo;
        btnUndoElem.title = canUndo ? 'Undo last change (Ctrl+Z)' : 'Nothing to undo';
        btnUndoElem.setAttribute('aria-label', btnUndoElem.title);
      }
      if (btnRedoElem) {
        btnRedoElem.disabled = !canRedo;
        btnRedoElem.title = canRedo ? 'Redo change (Ctrl+Y)' : 'Nothing to redo';
        btnRedoElem.setAttribute('aria-label', btnRedoElem.title);
      }
    };
    applyHistoryState(summary || null);
    let resolved = summary;
    if (!resolved) {
      try {
        resolved = await getProjectAPI().getHistory();
      } catch (_) {
        resolved = null;
      }
    }
    applyHistoryState(resolved);
  }
  window.updateProjectHistoryUI = updateProjectHistoryUI;

  function initProjectPersistenceUI() {
    const projectApi = getProjectAPI();

    const triggerNewProject = async () => {
      try {
        try {
          _refreshDirtyTitle();
        } catch (_) {}
        if (_pidDirty) {
          const confirmMsg = 'This project has unsaved P&ID changes. Start a new project and discard them?';
          let confirmOk = false;
          try {
            const ok = window.omniConfirmDialog ? await window.omniConfirmDialog(confirmMsg) : window.confirm?.(confirmMsg);
            confirmOk = Boolean(ok);
          } catch (_) {
            confirmOk = false;
          }
          if (!confirmOk) return;
        }
        localUndoStack.length = 0;
        localRedoStack.length = 0;
        state.savedCadAuthoringSnapshot = null;
        cachedEdaStudioState = null;
        savedTxtVerilogDraft = '';
        if (Array.isArray(state.cadFeatureList)) state.cadFeatureList.length = 0;
        if (state.manualParams && typeof state.manualParams === 'object') {
          state.manualParams.cadWidth = 100;
          state.manualParams.cadHeight = 80;
          state.manualParams.cadDepth = 60;
        }
        try {
          viewport3D?.clearSceneModel?.();
        } catch (err) {
          console.warn('[Project Storage] Viewport clear failed on new project:', err?.message || err);
        }
        try {
          const pidInst = _getPidStudioSafe();
          if (pidInst && typeof pidInst.createBlankProject === 'function') pidInst.createBlankProject();
        } catch (err) {
          console.warn('[Project Storage] Blank PID creation failed on new project:', err?.message || err);
        }
        try {
          schematicLayoutUI?.clearAll?.();
        } catch (err) {
          console.warn('[Project Storage] Schematic clear failed on new project:', err?.message || err);
        }
        try {
          if (blockDiagramUI && typeof blockDiagramUI.clearModel === 'function') blockDiagramUI.clearModel();
          else if (blockDiagramUI && typeof blockDiagramUI.clear === 'function') blockDiagramUI.clear();
        } catch (err) {
          console.warn('[Project Storage] Block diagram clear failed on new project:', err?.message || err);
        }
        try {
          const edaInst = activeEdaStudioInstance || null;
          if (edaInst) {
            if (typeof edaInst.setVerilogSource === 'function') edaInst.setVerilogSource('');
            else edaInst._verilogSource = '';
            if ('selectedPreset' in edaInst) edaInst.selectedPreset = '';
            const sel = edaInst._elements?.presetSelect;
            if (sel) sel.value = '';
          }
          const txtVerilog = document.getElementById('txt-verilog');
          if (txtVerilog) txtVerilog.value = '';
        } catch (err) {
          console.warn('[Project Storage] EDA blank failed on new project:', err?.message || err);
        }
        try {
          const flowInst = _getFlowsheetSafe();
          if (flowInst) {
            flowInst.draftJson = '';
            flowInst.lastResult = null;
          }
        } catch (err) {
          console.warn('[Project Storage] Flowsheet clear failed on new project:', err?.message || err);
        }
        switchStudio('universal_cad', true, { reset: true });
        try {
          setViewMode('3d', false);
        } catch (_) {}
        _resetPidSavedSnapshot();
        _showStartOverlay();
        const res = await projectApi.newProject({
          projectName: 'Untitled_Project',
          engineeringDomain: state.currentStudio || 'universal'
        });
        if (res?.success) {
          await updateProjectHistoryUI(res.project);
          addAiMessage(`[Project Storage] Initialized fresh project session: ${res.project.projectName}`);
        } else {
          await updateProjectHistoryUI({ canUndo: false, canRedo: false });
        }
      } catch (err) {
        console.error('Failed to create new project:', err);
        addAiMessage(`[Project Storage Error] New project failed: ${err?.message || err}`);
      }
    };

    const triggerSaveProject = async () => {
      try {
        const collectedSections = _collectOmniSections({
          currentStudio: state.currentStudio || 'universal',
          activeParams: state.manualParams || {},
          cadFeatureList: Array.isArray(state.cadFeatureList) ? state.cadFeatureList : [],
          ...(state.savedCadAuthoringSnapshot ? { cadAuthoringSnapshot: state.savedCadAuthoringSnapshot } : {}),
          ...(cachedEdaStudioState ? { edaState: cachedEdaStudioState } : {}),
          verilogDraft: savedTxtVerilogDraft || '',
          exportTime: new Date().toISOString()
        });
        const pidSaveError = _lastPidSaveError;
        if (typeof collectedSections.edaState?._verilogSource === 'string') {
          collectedSections.verilogDraft = collectedSections.edaState._verilogSource;
        }
        if (!window.__OMNI_WEB_BRIDGE__) {
          const res = await projectApi.saveProject({ sections: collectedSections });
          if (res?.success) {
            if (!pidSaveError) _resetPidSavedSnapshot();
            else _refreshDirtyTitle();
            addAiMessage(
              pidSaveError
                ? `[Project Storage Error] Saved WITHOUT P&ID document \u2014 validation error: ${pidSaveError} (revision ${res.revision} to: ${res.filePath})`
                : `[Project Storage] Saved project revision ${res.revision} to: ${res.filePath}`
            );
            return;
          }
          if (res?.cancelled) return;
          if (res?.error) {
            addAiMessage(`[Project Storage Error] ${res.error.message}`);
          }
        }

        // Browser / Web Workstation path: package .omni archive with complete domain snapshots
        if (window.omniEngAPI?.packageOmniArchive) {
          const pkgRes = await window.omniEngAPI.packageOmniArchive({
            projectName: `OmniEng_${state.currentStudio || 'Project'}`,
            engineeringDomain: state.currentStudio || 'universal',
            sections: collectedSections
          });
          _assertPidSectionIncluded(collectedSections, pkgRes);
          if (pkgRes?.success && (pkgRes.base64 || pkgRes.buffer)) {
            const b64 = pkgRes.base64 || pkgRes.buffer;
            const bin = atob(b64);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            const blob = new Blob([bytes], { type: 'application/octet-stream' });
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = pkgRes.filename || `OmniEng_${state.currentStudio || 'Project'}.omni`;
            anchor.click();
            URL.revokeObjectURL(url);
            if (!pidSaveError) _resetPidSavedSnapshot();
            else _refreshDirtyTitle();
            addAiMessage(
              pidSaveError
                ? `[Project Storage Error] Downloaded .omni archive WITHOUT P&ID document \u2014 validation error: ${pidSaveError}`
                : `[Project Storage] Downloaded .omni archive snapshot: ${anchor.download}.`
            );
            return;
          }
          addAiMessage(
            `[Project Storage Error] Save unavailable: ${pkgRes?.error?.message || 'archive packaging returned no data.'}`
          );
        } else {
          addAiMessage('[Project Storage Error] Save unavailable: archive packaging is unavailable in this build.');
        }
      } catch (err) {
        console.error('Failed to save project:', err);
        if (err?.code === 'SECTION_WOULD_BE_DROPPED') _refreshDirtyTitle();
        addAiMessage(`[Project Storage Error] ${err?.message || err}`);
      }
    };

    const triggerOpenProject = async () => {
      let openProjectRes = null;
      try {
        if (!window.__OMNI_WEB_BRIDGE__) {
          const res = await projectApi.openProject();
          openProjectRes = res;
          if (res?.success && res.project) {
            await updateProjectHistoryUI(res.project);
            addAiMessage(
              `[Project Storage] Opened project: ${res.project.projectName} (Revision ${res.project.revision}, ${res.project.blobCount} artifacts)`
            );
            _hydrateLoadedProject(res.project.sections ?? res.sections ?? null);
            return;
          }
          if (res?.cancelled) return;
          if (res?.error) {
            addAiMessage(`[Project Storage Error] ${res.error.message}`);
          }
        }

        // Browser / Web Workstation fallback: trigger hidden file picker without stalling caller
        if (
          typeof document !== 'undefined' &&
          typeof document.createElement === 'function' &&
          window.omniEngAPI?.loadOmniArchive
        ) {
          const picker = document.createElement('input');
          picker.type = 'file';
          picker.accept = '.omni,.json,application/octet-stream';
          picker.hidden = true;
          picker.addEventListener(
            'change',
            async () => {
              const file = picker.files?.[0];
              picker.remove();
              if (!file) return;
              try {
                const buf = new Uint8Array(await file.arrayBuffer());
                const loaded = await window.omniEngAPI.loadOmniArchive(buf);
                if (loaded?.success) {
                  window.__omniLoadedArchiveManifest = loaded.manifest || null;
                  window.__omniLoadedArchiveSections = loaded.sectionContents ?? loaded.sections ?? [];
                  await updateProjectHistoryUI();
                  addAiMessage(
                    `[Project Storage] Loaded archive ${loaded.manifest?.projectName || file.name} (${loaded.sections?.length || 0} sections).`
                  );
                  _hydrateLoadedProject(loaded.sectionContents ?? loaded.sections ?? null);
                } else {
                  // Plain .pid.json fallback: a P&ID document JSON is not an .omni archive.
                  let pidLoaded = false;
                  try {
                    const text = new TextDecoder().decode(buf);
                    const parsed = JSON.parse(text);
                    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.sheets)) {
                      const inst = _ensurePidStudioInstance();
                      if (inst && typeof inst.loadDocumentJson === 'function') {
                        inst.loadDocumentJson(text);
                        setViewMode('pid');
                        _attachPidStudioToStage();
                        _resetPidSavedSnapshot();
                        _hideStartOverlay();
                        pidLoaded = true;
                        addAiMessage(`[Project Storage] Loaded P&ID document: ${file.name}.`);
                      }
                    }
                  } catch (_) {}
                  if (!pidLoaded) {
                    addAiMessage(`[Project Storage Error] ${loaded?.error?.message || 'Unable to parse archive.'}`);
                  }
                }
              } catch (loadErr) {
                addAiMessage(`[Project Storage Error] ${loadErr?.message || loadErr}`);
              }
            },
            { once: true }
          );
          picker.addEventListener('cancel', () => picker.remove(), { once: true });
          document.body?.appendChild(picker);
          picker.click();
          return;
        }
        if (openProjectRes?.error) {
          addAiMessage(`[Project Storage Error] ${openProjectRes.error.message || openProjectRes.error}`);
        } else {
          addAiMessage('[Project Storage Error] Open unavailable: project opening is unavailable in this build.');
        }
      } catch (err) {
        console.error('Failed to open project:', err);
        addAiMessage(`[Project Storage Error] ${err?.message || err}`);
      }
    };

    const triggerUndo = async () => {
      try {
        const pidInst = _getPidStudioSafe();
        if (
          _isPidViewActive() &&
          pidInst &&
          pidInst._documentMode === true &&
          !(Array.isArray(pidInst._docUndoStack) && pidInst._docUndoStack.length > 0)
        ) {
          addAiMessage('[Undo] Nothing to undo in the P&ID document.');
          return;
        }
        if (_isPidViewActive() && pidInst && typeof pidInst.undo === 'function' && _pidDocCanUndo(pidInst)) {
          try {
            pidInst.undo();
          } catch (err) {
            console.warn('[Undo] PID undo failed:', err?.message || err);
            addAiMessage(`[Undo] Failed: ${err?.message || err}`);
          }
          try {
            _refreshDirtyTitle();
          } catch (_) {}
          await updateProjectHistoryUI();
          return;
        }
        if (localUndoStack.length > 0) {
          const entry = localUndoStack.pop();
          if (entry && applyModelHistorySnapshot(entry.before)) {
            localRedoStack.push(entry);
            await updateProjectHistoryUI();
            addAiMessage(`[Undo] Undone: ${entry.description || 'model edit'}`);
            return;
          }
        }
        const res = await projectApi.undo();
        if (res?.success) {
          await updateProjectHistoryUI(res);
          addAiMessage(`[Undo] Undone: ${res.undoneEntry?.description || res.undoneEntry?.actionType || 'command'}`);
        }
      } catch (err) {
        console.error('Undo failed:', err);
        addAiMessage(`[Undo] Failed: ${err?.message || err}`);
      }
    };

    const triggerRedo = async () => {
      try {
        const pidInst = _getPidStudioSafe();
        if (
          _isPidViewActive() &&
          pidInst &&
          pidInst._documentMode === true &&
          !(Array.isArray(pidInst._docRedoStack) && pidInst._docRedoStack.length > 0)
        ) {
          addAiMessage('[Redo] Nothing to redo in the P&ID document.');
          return;
        }
        if (_isPidViewActive() && pidInst && typeof pidInst.redo === 'function' && _pidDocCanRedo(pidInst)) {
          try {
            pidInst.redo();
          } catch (err) {
            console.warn('[Redo] PID redo failed:', err?.message || err);
            addAiMessage(`[Redo] Failed: ${err?.message || err}`);
          }
          try {
            _refreshDirtyTitle();
          } catch (_) {}
          await updateProjectHistoryUI();
          return;
        }
        if (localRedoStack.length > 0) {
          const entry = localRedoStack.pop();
          if (entry && applyModelHistorySnapshot(entry.after)) {
            localUndoStack.push(entry);
            await updateProjectHistoryUI();
            addAiMessage(`[Redo] Redone: ${entry.description || 'model edit'}`);
            return;
          }
        }
        const res = await projectApi.redo();
        if (res?.success) {
          await updateProjectHistoryUI(res);
          addAiMessage(`[Redo] Redone: ${res.redoneEntry?.description || res.redoneEntry?.actionType || 'command'}`);
        }
      } catch (err) {
        console.error('Redo failed:', err);
        addAiMessage(`[Redo] Failed: ${err?.message || err}`);
      }
    };

    const btnNewProject = document.getElementById('ribbon-btn-new-project');
    if (btnNewProject) {
      btnNewProject.addEventListener('click', triggerNewProject);
    }

    const btnSaveProject = document.getElementById('ribbon-btn-save-project');
    if (btnSaveProject) {
      btnSaveProject.addEventListener('click', triggerSaveProject);
    }

    const btnOpenProject = document.getElementById('ribbon-btn-open-project');
    if (btnOpenProject) {
      btnOpenProject.addEventListener('click', triggerOpenProject);
    }

    const btnUndo = document.getElementById('ribbon-btn-undo');
    if (btnUndo) {
      btnUndo.addEventListener('click', triggerUndo);
    }

    const btnRedo = document.getElementById('ribbon-btn-redo');
    if (btnRedo) {
      btnRedo.addEventListener('click', triggerRedo);
    }

    if (
      typeof window !== 'undefined' &&
      typeof window.addEventListener === 'function' &&
      !window._omniHistoryKeybound
    ) {
      window._omniHistoryKeybound = true;
      // FIP-18 (one owner per chord): Ctrl/Cmd+Z, Ctrl+Shift+Z and Ctrl+Y are owned
      // exclusively by the KeymapManager action path (ACTION_UNDO / ACTION_REDO ->
      // #ribbon-btn-undo / #ribbon-btn-redo). The direct undo/redo branch was removed;
      // this listener only respects events already handled by an earlier-registered
      // owner and keeps the re-boot guard flag for the coverage suites.
      window.addEventListener('keydown', (e) => {
        if (e.defaultPrevented) return;
      });
    }

    updateProjectHistoryUI();
  }
  window.initProjectPersistenceUI = initProjectPersistenceUI;
  initProjectPersistenceUI();

  // --- Universal Usability & Phase 1 Guided Design Wizards ---
  const modalWizards = document.getElementById('modal-design-wizards');
  const btnOpenWizards = document.getElementById('ribbon-btn-wizards');
  const btnCloseWizards = document.getElementById('btn-close-design-wizards');
  const wizardsBody = document.getElementById('design-wizards-body');

  function renderWizardsModal() {
    if (!wizardsBody) return;
    wizardsBody.innerHTML = `
      <div style="padding: 10px 0;">
        <div style="font-size: 13px; color: var(--text-muted); margin-bottom: 16px;">
          Select an experimental workflow and provide its required inputs. Returned estimates do not establish design readiness:
        </div>
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 14px;">
          <!-- Wizard 1: Drop Test -->
          <div class="card modal-surface-box" style="background: var(--surface-2); padding: 16px; border: 1px solid var(--border-color); border-radius: 8px;">
            <div style="display: flex; align-items: center; gap: 8px; font-size: 15px; font-weight: 700; color: var(--accent-cyan); margin-bottom: 6px;">
              <span class="icon-slot" data-omni-icon="smartphone"></span> Phone Drop Test Wizard
            </div>
            <div style="font-size: 12px; color: var(--text-muted); margin-bottom: 12px;">Runs a simplified handset impact estimate from the supplied mass, drop height, and orientation. No pass/fail or material failure decision is made.</div>
            <label style="display: block; font-size: 11px; margin-bottom: 8px;">Device mass (kg)
              <input class="text-input" id="wizard-drop-mass" type="number" min="0.000001" step="any" required value="" style="display: block; width: 100%; margin-top: 4px;">
            </label>
            <label style="display: block; font-size: 11px; margin-bottom: 8px;">Drop height (m)
              <input class="text-input" id="wizard-drop-height" type="number" min="0.000001" step="any" required value="" style="display: block; width: 100%; margin-top: 4px;">
            </label>
            <label style="display: block; font-size: 11px; margin-bottom: 12px;">Impact orientation
              <select class="select-input" id="wizard-drop-angle" required style="display: block; width: 100%; margin-top: 4px;">
                <option value="" selected>Select orientation</option>
                <option value="corner">Corner</option>
                <option value="edge">Edge</option>
                <option value="face">Face</option>
              </select>
            </label>
            <button class="btn btn-primary" id="wizard-run-drop" style="width: 100%; padding: 8px; font-size: 12px;">Run Impact Example</button>
          </div>

          <!-- Wizard 2: Drone Design -->
          <div class="card modal-surface-box" style="background: var(--surface-2); padding: 16px; border: 1px solid var(--border-color); border-radius: 8px;">
            <div style="display: flex; align-items: center; gap: 8px; font-size: 15px; font-weight: 700; color: var(--ok); margin-bottom: 6px;">
              <span class="icon-slot" data-omni-icon="drone"></span> Drone & UAV Airframe Wizard
            </div>
            <div style="font-size: 12px; color: var(--text-muted); margin-bottom: 12px;">Unavailable. The former estimate used unsourced thrust and battery assumptions; no independently reviewed sizing model is configured.</div>
            <button class="btn btn-primary" id="wizard-run-drone" disabled aria-disabled="true" style="width: 100%; padding: 8px; font-size: 12px; background: var(--surface-3); color: var(--fg-2); border: 1px solid var(--line); opacity: 0.72; cursor: not-allowed;">Drone Sizing Unavailable</button>
          </div>

          <!-- Wizard 3: Lens Optics -->
          <div class="card modal-surface-box" style="background: var(--surface-2); padding: 16px; border: 1px solid var(--border-color); border-radius: 8px;">
            <div style="display: flex; align-items: center; gap: 8px; font-size: 15px; font-weight: 700; color: var(--accent-indigo, #818cf8); margin-bottom: 6px;">
              <span class="icon-slot" data-omni-icon="cameraLens"></span> Camera Lens Optics Wizard
            </div>
            <div style="font-size: 12px; color: var(--text-muted); margin-bottom: 12px;">Runs scalar estimates from the supplied lens, focus, wavelength, and circle-of-confusion inputs. It does not create a prescription or image-quality trace.</div>
            <label style="display:block;font-size:11px;margin-bottom:8px;">Focal length (mm)<input class="text-input" id="wizard-lens-focal-length" type="number" min="0" step="any" required value="" style="display:block;width:100%;margin-top:4px;"></label>
            <label style="display:block;font-size:11px;margin-bottom:8px;">F-number<input class="text-input" id="wizard-lens-f-number" type="number" min="0" step="any" required value="" style="display:block;width:100%;margin-top:4px;"></label>
            <label style="display:block;font-size:11px;margin-bottom:8px;">Subject distance (m)<input class="text-input" id="wizard-lens-distance" type="number" min="0" step="any" required value="" style="display:block;width:100%;margin-top:4px;"></label>
            <label style="display:block;font-size:11px;margin-bottom:8px;">Wavelength (nm)<input class="text-input" id="wizard-lens-wavelength" type="number" min="0" step="any" required value="" style="display:block;width:100%;margin-top:4px;"></label>
            <label style="display:block;font-size:11px;margin-bottom:12px;">Circle of confusion (mm)<input class="text-input" id="wizard-lens-coc" type="number" min="0" step="any" required value="" style="display:block;width:100%;margin-top:4px;"></label>
            <button class="btn btn-primary" id="wizard-run-lens" style="width: 100%; padding: 8px; font-size: 12px; background: #4338ca; color: #ffffff;">Run Scalar Estimate</button>
          </div>

          <!-- Wizard 4: PCB RF Stackup -->
          <div class="card modal-surface-box" style="background: var(--surface-2); padding: 16px; border: 1px solid var(--border-color); border-radius: 8px;">
            <div style="display: flex; align-items: center; gap: 8px; font-size: 15px; font-weight: 700; color: var(--warn); margin-bottom: 6px;">
              <span class="icon-slot" data-omni-icon="pcbStack"></span> High-Speed PCB Stackup Wizard
            </div>
            <div style="font-size: 12px; color: var(--text-muted); margin-bottom: 12px;">Shows an experimental microstrip formula estimate from the supplied stackup. It does not generate manufacturing files or perform DRC, impedance verification, or release checks.</div>
            <label style="display:block;font-size:11px;margin-bottom:8px;">Layer count<input class="text-input" id="wizard-pcb-layer-count" type="number" min="1" step="1" required value="" style="display:block;width:100%;margin-top:4px;"></label>
            <label style="display:block;font-size:11px;margin-bottom:8px;">Dielectric height (mm)<input class="text-input" id="wizard-pcb-dielectric-height" type="number" min="0" step="any" required value="" style="display:block;width:100%;margin-top:4px;"></label>
            <label style="display:block;font-size:11px;margin-bottom:8px;">Target impedance (Ω)<input class="text-input" id="wizard-pcb-target-impedance" type="number" min="0" step="any" required value="" style="display:block;width:100%;margin-top:4px;"></label>
            <label style="display:block;font-size:11px;margin-bottom:8px;">Relative permittivity (er)<input class="text-input" id="wizard-pcb-er" type="number" min="0" step="any" required value="" style="display:block;width:100%;margin-top:4px;"></label>
            <label style="display:block;font-size:11px;margin-bottom:12px;">Copper thickness (mm)<input class="text-input" id="wizard-pcb-copper-thickness" type="number" min="0" step="any" required value="" style="display:block;width:100%;margin-top:4px;"></label>
            <button class="btn btn-primary" id="wizard-run-pcb" style="width: 100%; padding: 8px; font-size: 12px; background: #b45309; color: #ffffff;">Run Formula Estimate</button>
          </div>
        </div>

        <div id="wizard-output-container" class="modal-surface-box" style="margin-top: 18px; display: none; background: var(--surface-2); border: 1px solid var(--border-color); border-radius: 8px; padding: 14px; color: var(--fg-1);">
          <!-- Dynamically populated output -->
        </div>
      </div>
    `;

    // Attach run handlers
    const outContainer = document.getElementById('wizard-output-container');
    const showWizardOutput = (title, result, details) => {
      if (!outContainer) return;
      outContainer.style.display = 'block';
      outContainer.replaceChildren();
      const heading = document.createElement('div');
      heading.style.cssText =
        'display:flex;align-items:center;gap:6px;font-size:14px;font-weight:700;color:var(--accent-cyan);margin-bottom:6px;';
      const icon = document.createElement('span');
      icon.className = 'icon-slot';
      icon.dataset.omniIcon = 'info';
      heading.append(icon, document.createTextNode(` ${String(title ?? '')} — Experimental Estimate Only`));

      const summary = document.createElement('div');
      summary.style.cssText = 'font-size:12px;color:var(--fg-1);line-height:1.5;margin-bottom:10px;';
      summary.textContent = String(result?.plainSummary ?? 'No summary was returned.');

      const detailBlock = document.createElement('pre');
      detailBlock.style.cssText =
        'background:var(--surface-0);padding:10px;border-radius:6px;border:1px solid var(--line-soft);font-size:11px;color:var(--fg-2);overflow-x:auto;';
      const serializedDetails = JSON.stringify(details, null, 2);
      detailBlock.textContent =
        serializedDetails && serializedDetails.length <= 1000000
          ? serializedDetails
          : 'Details are unavailable or exceed the 1 MB display limit.';

      outContainer.append(heading, summary, detailBlock);
      if (window.OmniIcons) window.OmniIcons.hydrateAll(outContainer);
    };

    const readPositiveInput = (id) => {
      const value = Number(document.getElementById(id)?.value);
      return Number.isFinite(value) && value > 0 ? value : null;
    };
    const showWizardInputError = (message) => {
      if (!outContainer) return;
      outContainer.style.display = 'block';
      outContainer.textContent = message;
    };

    if (window.OmniIcons) window.OmniIcons.hydrateAll(wizardsBody);

    const btnDropWizard = document.getElementById('wizard-run-drop');
    btnDropWizard?.addEventListener('click', async () => {
      if (window.omniEngAPI?.runDesignWizard) {
        const phoneMassKg = Number(document.getElementById('wizard-drop-mass')?.value);
        const dropHeightM = Number(document.getElementById('wizard-drop-height')?.value);
        const impactAngle = document.getElementById('wizard-drop-angle')?.value;
        if (
          !Number.isFinite(phoneMassKg) ||
          phoneMassKg <= 0 ||
          !Number.isFinite(dropHeightM) ||
          dropHeightM <= 0 ||
          !['corner', 'edge', 'face'].includes(impactAngle)
        ) {
          showWizardInputError(
            'No estimate was run. Enter a positive device mass and drop height, and select an impact orientation.'
          );
          return;
        }
        btnDropWizard.disabled = true;
        try {
          const res = await window.omniEngAPI.runDesignWizard('drop_test', { phoneMassKg, dropHeightM, impactAngle });
          if (res?.result) {
            showWizardOutput('Smartphone Impact Example', res.result, {
              inputs: res.result.inputs,
              modelAssumptions: res.result.modelAssumptions,
              physics: res.result.physics
            });
            addAiMessage(`Wizard Result: ${res.result.plainSummary}`);
          } else {
            showWizardInputError(res?.error?.message || 'No estimate was run because the input values were invalid.');
          }
        } catch (err) {
          showWizardInputError(err?.message || 'No drop-test estimate could be computed with these inputs.');
        } finally {
          if (btnDropWizard.isConnected !== false) btnDropWizard.disabled = false;
        }
      } else {
        addAiMessage('[Wizard] Design wizard service unavailable in this build.');
      }
    });

    const btnLensWizard = document.getElementById('wizard-run-lens');
    btnLensWizard?.addEventListener('click', async () => {
      if (window.omniEngAPI?.runDesignWizard) {
        const inputs = {
          focalLengthMm: readPositiveInput('wizard-lens-focal-length'),
          fStop: readPositiveInput('wizard-lens-f-number'),
          subjectDistM: readPositiveInput('wizard-lens-distance'),
          wavelengthNm: readPositiveInput('wizard-lens-wavelength'),
          circleOfConfusionMm: readPositiveInput('wizard-lens-coc')
        };
        if (Object.values(inputs).some((value) => value === null)) {
          showWizardInputError('No estimate was run. Enter a positive value for each lens input.');
          return;
        }
        btnLensWizard.disabled = true;
        try {
          const res = await window.omniEngAPI.runDesignWizard('camera_lens', {
            ...inputs
          });
          if (res?.result) {
            showWizardOutput('Camera Lens Scalar Estimate', res.result, res.result.opticalSpecs);
            addAiMessage(`Wizard Result: ${res.result.plainSummary}`);
          } else {
            showWizardInputError(res?.error?.message || 'No scalar estimate was returned.');
          }
        } catch (err) {
          showWizardInputError(err?.message || 'No scalar optics estimate could be computed with these inputs.');
        } finally {
          if (btnLensWizard.isConnected !== false) btnLensWizard.disabled = false;
        }
      } else {
        addAiMessage('[Wizard] Design wizard service unavailable in this build.');
      }
    });

    const btnPcbWizard = document.getElementById('wizard-run-pcb');
    btnPcbWizard?.addEventListener('click', async () => {
      if (window.omniEngAPI?.runDesignWizard) {
        const layerCount = readPositiveInput('wizard-pcb-layer-count');
        const inputs = {
          layerCount,
          dielectricHeightMm: readPositiveInput('wizard-pcb-dielectric-height'),
          targetImpedanceOhm: readPositiveInput('wizard-pcb-target-impedance'),
          er: readPositiveInput('wizard-pcb-er'),
          copperThicknessMm: readPositiveInput('wizard-pcb-copper-thickness')
        };
        if (Object.values(inputs).some((value) => value === null) || !Number.isInteger(layerCount)) {
          showWizardInputError(
            'No estimate was run. Enter a positive value for each PCB input and an integer layer count.'
          );
          return;
        }
        btnPcbWizard.disabled = true;
        try {
          const res = await window.omniEngAPI.runDesignWizard('pcb', {
            ...inputs
          });
          if (res?.result) {
            showWizardOutput('PCB Trace Formula Estimate', res.result, res.result.stackup);
            addAiMessage(`Wizard Result: ${res.result.plainSummary}`);
          } else {
            showWizardInputError(res?.error?.message || 'No PCB estimate was returned.');
          }
        } catch (err) {
          showWizardInputError(err?.message || 'No PCB trace-width estimate could be computed with these inputs.');
        } finally {
          if (btnPcbWizard.isConnected !== false) btnPcbWizard.disabled = false;
        }
      } else {
        addAiMessage('[Wizard] Design wizard service unavailable in this build.');
      }
    });
  }

  if (btnOpenWizards && modalWizards) {
    btnOpenWizards.addEventListener('click', () => {
      modalWizards.classList.add('active');
      renderWizardsModal();
    });
  }
  if (btnCloseWizards && modalWizards) {
    btnCloseWizards.addEventListener('click', () => closeModalOverlay(modalWizards));
  }

  // --- Single-File .omni Container Export Ribbon Button ---
  const btnSaveOmni = document.getElementById('ribbon-btn-omni-archive');
  if (btnSaveOmni) {
    btnSaveOmni.addEventListener('click', async () => {
      try {
        if (window.omniEngAPI?.packageOmniArchive) {
          const collectedSections = _collectOmniSections({
            activeParams: state.manualParams,
            exportTime: new Date().toISOString()
          });
          const res = await window.omniEngAPI.packageOmniArchive({
            projectName: `OmniEng_${state.currentStudio}_Project`,
            engineeringDomain: state.currentStudio,
            sections: collectedSections
          });
          _assertPidSectionIncluded(collectedSections, res);
          if (res?.success) {
            if (res.base64 || res.buffer) {
              const b64 = res.base64 || res.buffer;
              const byteCharacters = atob(b64);
              const byteNumbers = new Array(byteCharacters.length);
              for (let i = 0; i < byteCharacters.length; i++) {
                byteNumbers[i] = byteCharacters.charCodeAt(i);
              }
              const byteArray = new Uint8Array(byteNumbers);
              const blob = new Blob([byteArray], { type: 'application/octet-stream' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = res.filename || 'project.omni';
              a.click();
              URL.revokeObjectURL(url);
            }
            _resetPidSavedSnapshot();
            addAiMessage(
              `Exported .omni session snapshot: <code>${res.filename}</code> (${res.sizeBytes} bytes, ${res.sectionCount} sections: ${res.sections.join(', ')}). Download initiated.`
            );
          }
        }
      } catch (err) {
        console.error('.omni archive packaging error:', err);
        if (err?.code === 'SECTION_WOULD_BE_DROPPED') {
          _refreshDirtyTitle();
          addAiMessage(`[Project Storage Error] ${err?.message || err}`);
        }
      }
    });
  }

  // Adaptive User Experience Level
  const ribbonUserLevel = document.getElementById('ribbon-user-level');
  function applyUserLevel(level) {
    if (!level) return;
    state.userExperienceLevel = level;
    try {
      if (document.body) {
        if (document.body.dataset) document.body.dataset.userLevel = level;
        else document.body.setAttribute?.('data-user-level', level);
      }
    } catch (_) {}
  }
  if (ribbonUserLevel) {
    ribbonUserLevel.addEventListener('change', (e) => {
      const level = e.target.value;
      applyUserLevel(level);
      try {
        window.localStorage?.setItem?.('omnieng.user-level', level);
      } catch (_) {}
      try {
        window.omniSetSolverProgress?.(`[Workstation] User level: ${level}`, 100, true);
      } catch (_) {}
      addAiMessage(`[Workstation] Adaptive experience level set to <strong>${level.toUpperCase()}</strong>.`);
    });
    try {
      const savedUserLevel = window.localStorage?.getItem?.('omnieng.user-level');
      const restoredUserLevel = savedUserLevel || ribbonUserLevel.value || 'practitioner';
      ribbonUserLevel.value = restoredUserLevel;
      applyUserLevel(restoredUserLevel);
    } catch (_) {
      try {
        applyUserLevel(ribbonUserLevel.value || 'practitioner');
      } catch (_) {}
    }
  } else {
    try {
      const savedUserLevel = window.localStorage?.getItem?.('omnieng.user-level');
      if (savedUserLevel) applyUserLevel(savedUserLevel);
    } catch (_) {}
  }

  function isDaylightThemeActive() {
    return Boolean(typeof document !== 'undefined' && document.body?.classList?.contains?.('theme-light'));
  }

  function adaptSvgForTheme(svgText, isLight) {
    if (!isLight || typeof svgText !== 'string') return svgText;
    return svgText
      .replace(/#020617/gi, '#ffffff')
      .replace(/#0b1120/gi, '#f8fafc')
      .replace(/#0f172a/gi, '#f8fafc')
      .replace(/#f8fafc/gi, '#0f172a')
      .replace(/#e2e8f0/gi, '#1e293b')
      .replace(/#cbd5e1/gi, '#334155')
      .replace(/#94a3b8/gi, '#475569')
      .replace(/#38bdf8/gi, '#0284c7')
      .replace(/#1e293b/gi, '#cbd5e1');
  }

  // --- Phase 2: 2D Engineering Drafting & GD&T Sheet ---
  let lastDraftingResponse = null;
  let lastDraftingHeader = null;
  let lastDraftingImage = null;
  let lastDraftingFrame = null;

  function refreshDraftingSheetTheme() {
    if (!lastDraftingResponse?.svg || !lastDraftingImage || !lastDraftingFrame) return;
    const isLight = isDaylightThemeActive();
    if (lastDraftingHeader) {
      lastDraftingHeader.style.cssText = isLight
        ? 'margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;color:#475569;font-size:12px;'
        : 'margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;color:#94a3b8;font-size:12px;';
    }
    const themedSvg = adaptSvgForTheme(lastDraftingResponse.svg, isLight);
    lastDraftingImage.style.cssText = isLight
      ? 'display:block;width:100%;height:auto;background:#ffffff;'
      : 'display:block;width:100%;height:auto;background:#020617;';
    lastDraftingImage.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(themedSvg)}`;
    lastDraftingFrame.style.cssText = isLight
      ? 'background:#ffffff;border:1px solid #cbd5e1;border-radius:6px;padding:8px;overflow:auto;max-height:70vh;'
      : 'background:#020617;border:1px solid #1e293b;border-radius:6px;padding:8px;overflow:auto;max-height:70vh;';
  }

  const btnOpenDrafting = document.getElementById('ribbon-btn-drafting');
  const modalDrafting = document.getElementById('modal-drafting-sheet');
  const btnCloseDrafting = document.getElementById('btn-close-drafting-sheet');
  const draftingSheetBody = document.getElementById('drafting-sheet-body');

  if (btnOpenDrafting && modalDrafting) {
    btnOpenDrafting.addEventListener('click', async () => {
      const seq = ++draftingReqSeq;
      modalDrafting.classList.add('active');
      if (draftingSheetBody) {
        draftingSheetBody.textContent = 'Generating an experimental sample drawing...';
      }
      try {
        if (!window.omniEngAPI?.generateDraftingSheet) {
          if (draftingSheetBody) {
            draftingSheetBody.textContent = 'No drawing was returned: the drafting sheet service is unavailable.';
          }
          return;
        }
        const res = await window.omniEngAPI.generateDraftingSheet({
          partName: 'Universal Bracket Mount',
          partNumber: 'OE-DWG-BKT-01',
          scale: '1:1',
          units: 'mm',
          width: 50,
          height: 30,
          depth: 20
        });
        if (seq !== draftingReqSeq || !modalDrafting.classList.contains('active')) return;
        if (
          res?.success &&
          draftingSheetBody &&
          typeof res.svg === 'string' &&
          res.svg.length <= 1000000 &&
          Number.isFinite(res.sheetWidth) &&
          Number.isFinite(res.sheetHeight)
        ) {
          const isLight = isDaylightThemeActive();
          const header = document.createElement('div');
          header.style.cssText = isLight
            ? 'margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;color:#475569;font-size:12px;'
            : 'margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;color:#94a3b8;font-size:12px;';
          const description = document.createElement('span');
          description.textContent =
            'Illustrative box drawing; no GD&T supplied; standards conformance is not evaluated.';
          const sheetSize = document.createElement('span');
          sheetSize.style.cssText = 'color:var(--accent-cyan);font-weight:600;';
          sheetSize.textContent = `Scale 1:1 • Sheet Size: ${res.sheetWidth}x${res.sheetHeight}`;
          header.append(description, sheetSize);

          const themedSvg = adaptSvgForTheme(res.svg, isLight);
          const drawingImage = document.createElement('img');
          drawingImage.alt = 'Experimental illustrative box drawing';
          drawingImage.style.cssText = isLight
            ? 'display:block;width:100%;height:auto;background:#ffffff;'
            : 'display:block;width:100%;height:auto;background:#020617;';
          drawingImage.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(themedSvg)}`;
          const drawingFrame = document.createElement('div');
          drawingFrame.style.cssText = isLight
            ? 'background:#ffffff;border:1px solid #cbd5e1;border-radius:6px;padding:8px;overflow:auto;max-height:70vh;'
            : 'background:#020617;border:1px solid #1e293b;border-radius:6px;padding:8px;overflow:auto;max-height:70vh;';
          lastDraftingResponse = res;
          lastDraftingHeader = header;
          lastDraftingImage = drawingImage;
          lastDraftingFrame = drawingFrame;
          drawingFrame.replaceChildren(drawingImage);
          draftingSheetBody.replaceChildren(header, drawingFrame);
          addAiMessage(
            'Experimental sample drawing generated. It has not been checked for drafting-standard conformance.'
          );
        } else if (draftingSheetBody) {
          draftingSheetBody.textContent = String(
            res?.error?.message ||
              (typeof res?.svg === 'string' && res.svg.length > 1000000
                ? 'No drawing was shown because the returned SVG exceeded the 1 MB display limit.'
                : 'No drawing was returned for the supplied inputs.')
          );
        }
      } catch (err) {
        if (seq !== draftingReqSeq) return;
        console.error('Drafting generation error:', err);
        if (draftingSheetBody) {
          draftingSheetBody.textContent = `Drafting generation error: ${err?.message || String(err)}`;
        }
      }
    });
  }

  if (btnCloseDrafting && modalDrafting) {
    btnCloseDrafting.addEventListener('click', () => {
      closeModalOverlay(modalDrafting);
      try {
        if (typeof setActRailActive === 'function') {
          setActRailActive(null);
        } else if (typeof window.__omniSetActRailActive === 'function') {
          window.__omniSetActRailActive(null);
        } else {
          [
            'act-model',
            'act-sketch',
            'act-assembly',
            'act-cae',
            'act-cam',
            'act-drawing',
            'act-System',
            'act-Flight',
            'act-Plant'
          ].forEach((id) => {
            try {
              document.getElementById(id)?.classList?.remove?.('active');
            } catch (_) {}
          });
        }
      } catch (_) {}
    });
  }

  // --- Phase 2: Rolling-Ball Fillet / Chamfer Edge Blend ---
  const btnEdgeBlend = document.getElementById('ribbon-btn-blend');
  if (btnEdgeBlend) {
    btnEdgeBlend.addEventListener('click', async () => {
      try {
        if (state.currentStudio !== 'universal_cad') switchStudio('universal_cad');
        if (state.activeViewMode !== '3d') setViewMode('3d');
        const activeFeat =
          (state.cadFeatureList || []).find((f) => f.id === state.selectedCadFeatureId) ||
          (state.cadFeatureList || [])[state.cadFeatureList.length - 1] ||
          null;
        const w =
          Number(activeFeat?.params?.width) ||
          (Number(activeFeat?.params?.radius) > 0 ? Number(activeFeat.params.radius) * 2 : 30);
        const h = Number(activeFeat?.params?.height) || 30;
        const d =
          Number(activeFeat?.params?.depth) ||
          (Number(activeFeat?.params?.radius) > 0 ? Number(activeFeat.params.radius) * 2 : 30);
        const feat = addCadFeature({
          type: 'fillet',
          name: 'Fillet_R2.5mm',
          icon: 'fillet',
          params: { width: w, height: h, depth: d, radius: 2.5 }
        });
        if (window.omniEngAPI?.applyEdgeBlend) {
          try {
            window.omniSetSolverProgress?.('Applying edge blend…', 40);
          } catch (_) {}
          const res = await window.omniEngAPI.applyEdgeBlend({
            type: 'fillet',
            radius: 2.5,
            width: w,
            height: h,
            depth: d
          });
          if (feat && !isCadFeatureLive(feat)) return;
          if (!feat && state.currentStudio !== 'universal_cad') return;
          if (res?.success) {
            if (Array.isArray(res.triangles) && res.triangles.length > 0 && isCadFeatureLive(feat)) {
              const geom = cadTrianglesToBufferGeometry(res.triangles);
              if (geom) {
                feat.mesh.geometry?.dispose?.();
                feat.mesh.geometry = geom;
                viewport3D.currentSolid = feat.mesh;
                renderFeatureTree();
              }
            }
            addAiMessage(
              `[Edge Blender] Rolling-ball fillet applied (Radius: 2.5mm on ${w}×${h}×${d}mm, Blend Faces: ${res.blendFacesCount}, Surface Area: ${res.filletSurfaceArea?.toFixed(2)} mm²).`
            );
            await window.omniEngAPI?.recordProjectCommand?.({
              actionType: 'apply_edge_blend',
              forwardPatch: { type: 'fillet', radius: 2.5 },
              reversePatch: { type: 'fillet', radius: 0 },
              description: 'Applied rolling-ball fillet'
            });
            await updateProjectHistoryUI();
          } else if (res?.error?.message) {
            addAiMessage(`[Edge Blender] ${res.error.message}`);
          } else {
            addAiMessage('[Edge Blender] Edge blend failed: service returned no result.');
          }
        } else {
          addAiMessage('[Edge Blender] Edge blend unavailable: edge blend service is unavailable in this build.');
        }
      } catch (err) {
        console.error('Edge blend error:', err);
        addAiMessage(`[Edge Blender] Edge blend failed: ${err?.message || err}`);
      }
    });
  }

  // --- Phase 2: 3D Assembly Kinematic Mates ---
  const btnAssembly = document.getElementById('ribbon-btn-assembly');
  if (btnAssembly) {
    btnAssembly.addEventListener('click', async () => {
      try {
        if (window.omniEngAPI?.solveAssemblyMates) {
          if (typeof window !== 'undefined' && typeof window.omniSetSolverProgress === 'function') {
            try {
              window.omniSetSolverProgress('Solving assembly mates (synthetic example)…', 40);
            } catch (_) {}
          }
          const res = await window.omniEngAPI.solveAssemblyMates({ targetZ: 12.0 });
          if (res?.success && res.result) {
            const assemblyMessage =
              'Example solve on synthetic BasePlate/MountedPart — no scene geometry was moved. ' +
              `[Kinematic Solver] 3D Assembly resolved Coincident & Concentric mates (Iterations: ${res.result.iterations}, Max Residual: ${res.result.maxResidual?.toExponential(3)}, Rank: ${res.result.rank}/${res.result.totalDOFs}, Remaining DOFs: ${res.result.dofRemaining}).`;
            addAiMessage(assemblyMessage);
            if (typeof window !== 'undefined' && typeof window.omniSetSolverProgress === 'function') {
              try {
                window.omniSetSolverProgress(assemblyMessage, 100, true);
              } catch (_) {}
            }
            try {
              viewport3D?.setViewportStats?.('Assembly example solved — synthetic parts only');
            } catch (_) {}
            await window.omniEngAPI?.recordProjectCommand?.({
              actionType: 'solve_assembly_mates',
              forwardPatch: { targetZ: 12.0 },
              reversePatch: {},
              description: 'Solved 3D assembly mates'
            });
            await updateProjectHistoryUI();
          } else {
            addAiMessage('[CAD] Assembly service unavailable — no change made.');
            if (typeof window !== 'undefined' && typeof window.omniSetSolverProgress === 'function') {
              try {
                window.omniSetSolverProgress('[CAD] Assembly service unavailable — no change made.', 100, false);
              } catch (_) {}
            }
            try {
              viewport3D?.setViewportStats?.('Assembly service unavailable');
            } catch (_) {}
          }
        } else {
          addAiMessage('[CAD] Assembly service unavailable — no change made.');
          if (typeof window !== 'undefined' && typeof window.omniSetSolverProgress === 'function') {
            try {
              window.omniSetSolverProgress('[CAD] Assembly service unavailable — no change made.', 100, false);
            } catch (_) {}
          }
          try {
            viewport3D?.setViewportStats?.('Assembly service unavailable');
          } catch (_) {}
        }
      } catch (err) {
        console.error('Assembly mates error:', err);
        if (typeof window !== 'undefined' && typeof window.omniSetSolverProgress === 'function') {
          try {
            window.omniSetSolverProgress(`Assembly example failed: ${err?.message || err}`, 100, false);
          } catch (_) {}
        }
        try {
          viewport3D?.setViewportStats?.('Assembly example failed');
        } catch (_) {}
      }
    });
  }

  // --- Phase 3: 3D Delaunay & Advancing-Front TET10 Mesher ---
  const btnMesher = document.getElementById('ribbon-btn-mesher');
  if (btnMesher) {
    btnMesher.addEventListener('click', async () => {
      try {
        if (window.omniEngAPI?.meshDelaunay3D) {
          const buildClosedBoxMesh = (x0, y0, z0, x1, y1, z1) => ({
            vertices: [
              { x: x0, y: y0, z: z0 },
              { x: x1, y: y0, z: z0 },
              { x: x1, y: y1, z: z0 },
              { x: x0, y: y1, z: z0 },
              { x: x0, y: y0, z: z1 },
              { x: x1, y: y0, z: z1 },
              { x: x1, y: y1, z: z1 },
              { x: x0, y: y1, z: z1 }
            ],
            faces: [
              [0, 1, 2],
              [0, 2, 3],
              [4, 6, 5],
              [4, 7, 6],
              [0, 5, 1],
              [0, 4, 5],
              [2, 7, 3],
              [2, 6, 7],
              [0, 3, 7],
              [0, 7, 4],
              [1, 5, 6],
              [1, 6, 2]
            ]
          });
          let { vertices: boxVerts, faces: boxFaces } = buildClosedBoxMesh(0, 0, 0, 0.1, 0.1, 0.1);
          let targetEdgeLength = 0.05;
          const activeGeom = window.viewport3D?.getActiveModelGeometry?.();
          if (activeGeom && Array.isArray(activeGeom.vertices) && activeGeom.vertices.length >= 4) {
            const rawPts = activeGeom.vertices
              .map((v) =>
                Array.isArray(v)
                  ? { x: Number(v[0]), y: Number(v[1]), z: Number(v[2]) }
                  : { x: Number(v?.x), y: Number(v?.y), z: Number(v?.z) }
              )
              .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
            if (rawPts.length >= 4) {
              let minX = Infinity,
                minY = Infinity,
                minZ = Infinity;
              let maxX = -Infinity,
                maxY = -Infinity,
                maxZ = -Infinity;
              for (const p of rawPts) {
                if (p.x < minX) minX = p.x;
                if (p.y < minY) minY = p.y;
                if (p.z < minZ) minZ = p.z;
                if (p.x > maxX) maxX = p.x;
                if (p.y > maxY) maxY = p.y;
                if (p.z > maxZ) maxZ = p.z;
              }
              const maxSpan = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
              if (Number.isFinite(maxSpan) && maxSpan > 1e-5) {
                // Convert CAD millimetre coordinates to metres when model extent exceeds 2 units
                const scale = maxSpan > 2 ? 0.001 : 1;
                const sx0 = minX * scale;
                const sy0 = minY * scale;
                const sz0 = minZ * scale;
                const sx1 = maxX * scale;
                const sy1 = maxY * scale;
                const sz1 = maxZ * scale;
                const spanX = Math.max(0.02, sx1 - sx0);
                const spanY = Math.max(0.02, sy1 - sy0);
                const spanZ = Math.max(0.02, sz1 - sz0);
                ({ vertices: boxVerts, faces: boxFaces } = buildClosedBoxMesh(
                  sx0,
                  sy0,
                  sz0,
                  sx0 + spanX,
                  sy0 + spanY,
                  sz0 + spanZ
                ));
                const diagM = Math.hypot(spanX, spanY, spanZ);
                targetEdgeLength = Number(Math.max(0.02, Math.min(0.25, diagM * 0.45)).toFixed(4));
              }
            }
          }
          const meshRequest = { vertices: boxVerts, faces: boxFaces, targetEdgeLength, quadratic: true };
          if (typeof window !== 'undefined' && typeof window.omniSetSolverProgress === 'function') {
            try {
              window.omniSetSolverProgress('Meshing current geometry…', 40);
            } catch (_) {}
          }
          const res = await window.omniEngAPI.meshDelaunay3D(meshRequest);
          if (res?.success && res.mesh) {
            recordSessionSolve({
              domain: 'cae',
              name: 'delaunay_tet10_mesh',
              units: 'm (mesh)',
              input: meshRequest
            });
            const mesherMessage =
              'Mesh generated for bounding-box example (not displayed; no FEA run). ' +
              `[3D Mesher] Delaunay mesher generated ${res.mesh.type} volume mesh with ${res.mesh.nodeCount} nodes and ${res.mesh.elementCount} elements (Avg Quality: ${res.mesh.metrics?.averageQuality?.toFixed(3)}, Valid: ${res.mesh.metrics?.validElementPercentage?.toFixed(1)}%).`;
            addAiMessage(mesherMessage);
            if (typeof window !== 'undefined' && typeof window.omniSetSolverProgress === 'function') {
              try {
                window.omniSetSolverProgress(mesherMessage, 100, true);
              } catch (_) {}
            }
            await window.omniEngAPI?.recordProjectCommand?.({
              actionType: 'mesh_delaunay_3d',
              forwardPatch: { nodeCount: res.mesh.nodeCount, elementCount: res.mesh.elementCount },
              reversePatch: {},
              description: `Generated ${res.mesh.type} volume mesh`
            });
            await updateProjectHistoryUI();
          } else if (res?.error?.message) {
            addAiMessage(`[3D Mesher] ${res.error.message}`);
            if (typeof window !== 'undefined' && typeof window.omniSetSolverProgress === 'function') {
              try {
                window.omniSetSolverProgress(`[3D Mesher] ${res.error.message}`, 100, false);
              } catch (_) {}
            }
          } else {
            if (typeof window !== 'undefined' && typeof window.omniSetSolverProgress === 'function') {
              try {
                window.omniSetSolverProgress('Meshing returned no result for the current geometry.', 100, false);
              } catch (_) {}
            }
          }
        } else {
          if (typeof window !== 'undefined' && typeof window.omniSetSolverProgress === 'function') {
            try {
              window.omniSetSolverProgress('Mesher service unavailable in this build.', 100, false);
            } catch (_) {}
          }
        }
      } catch (err) {
        console.error('3D mesher error:', err);
        if (typeof window !== 'undefined' && typeof window.omniSetSolverProgress === 'function') {
          try {
            window.omniSetSolverProgress(`Meshing failed: ${err?.message || err}`, 100, false);
          } catch (_) {}
        }
        try {
          viewport3D?.setViewportStats?.('3D mesher failed');
        } catch (_) {}
      }
    });
  }

  // --- Phase 3: 3D Polyhedral FVM Navier-Stokes with k-omega SST ---
  const btnFvmCfd = document.getElementById('ribbon-btn-fvm-cfd');
  if (btnFvmCfd) {
    btnFvmCfd.addEventListener('click', async () => {
      try {
        if (window.omniEngAPI?.solveFvmCFD3D) {
          const cfdRequest = {
            nx: 6,
            ny: 4,
            nz: 4,
            lx: 1.0,
            ly: 0.4,
            lz: 0.4,
            inletVelocity: 25.0,
            steps: 5,
            omegaMRF: { x: 0, y: 0, z: 0 }
          };
          try {
            window.omniSetSolverProgress?.('Solving CFD…', 40);
          } catch (_) {}
          const res = await window.omniEngAPI.solveFvmCFD3D(cfdRequest);
          if (res?.success && res.result) {
            recordSessionSolve({
              domain: 'cae',
              name: 'fvm_navier_stokes_3d',
              units: 'm/s',
              input: cfdRequest
            });
            addAiMessage(
              `[Polyhedral CFD] Solved 5 pseudo-transient steps with Menter k-omega SST turbulence (Max Velocity: ${res.result.maxVelocity?.toFixed(2)} m/s, Max Eddy Viscosity: ${res.result.maxTurbulentViscosity?.toExponential(3)} m²/s).`
            );
            await window.omniEngAPI?.recordProjectCommand?.({
              actionType: 'solve_fvm_cfd_3d',
              forwardPatch: { maxVelocity: res.result.maxVelocity },
              reversePatch: {},
              description: 'Solved polyhedral FVM Navier-Stokes CFD'
            });
            await updateProjectHistoryUI();
          } else if (res?.error?.message) {
            addAiMessage(`[Polyhedral CFD] ${res.error.message}`);
          } else {
            addAiMessage('[Polyhedral CFD] CFD failed: solver returned no result.');
          }
        } else {
          addAiMessage('[Polyhedral CFD] CFD unavailable: CFD service is unavailable in this build.');
        }
      } catch (err) {
        console.error('3D CFD error:', err);
        addAiMessage(`[Polyhedral CFD] CFD failed: ${err?.message || err}`);
      }
    });
  }

  // --- Experimental sheet-metal K-factor formula example ---
  const btnSheetMetal = document.getElementById('ribbon-btn-sheet-metal');
  if (btnSheetMetal) {
    btnSheetMetal.addEventListener('click', async () => {
      try {
        if (window.omniEngAPI?.unfoldSheetMetal) {
          const res = await window.omniEngAPI.unfoldSheetMetal({
            lengthUnit: 'mm',
            bend: { angleDeg: 90.0, innerRadiusMm: 2.0, thicknessMm: 2.0, kFactor: 0.44, direction: 'UP' },
            flanges: [
              { name: 'Base', lengthMm: 60, widthMm: 40 },
              { name: 'Flange', lengthMm: 40, widthMm: 40 }
            ]
          });
          if (res?.success && res.flat) {
            addAiMessage(
              `[Sheet Metal Example] Illustrative K-factor formula result; material-specific bend data and manufacturing validation are unavailable (Developed Length: ${res.flat.totalDevelopedLengthMm?.toFixed(2)} mm, Bend Allowance: ${res.bendAllowanceMm?.toFixed(2)} mm, Bend Deduction: ${res.bendDeductionMm?.toFixed(2)} mm).`
            );
            await window.omniEngAPI?.recordProjectCommand?.({
              actionType: 'unfold_sheet_metal',
              forwardPatch: { developedLengthMm: res.flat.totalDevelopedLengthMm },
              reversePatch: {},
              description: 'Unfolded sheet metal flat pattern'
            });
            await updateProjectHistoryUI();
          } else {
            addAiMessage('[CAD] Sheet-metal service unavailable — no change made.');
          }
        } else {
          addAiMessage('[CAD] Sheet-metal service unavailable — no change made.');
        }
      } catch (err) {
        console.error('Sheet metal error:', err);
      }
    });
  }

  // --- Experimental sample tolerance calculation ---
  const btnGDT = document.getElementById('ribbon-btn-gdt');
  if (btnGDT) {
    btnGDT.addEventListener('click', async () => {
      try {
        if (window.omniEngAPI?.evaluateGDT) {
          const res = await window.omniEngAPI.evaluateGDT({
            fcf: { specifiedTolerance: 0.25, materialCondition: 'MMC' }
          });
          if (res?.success && res.result) {
            addAiMessage(
              `[Experimental tolerance example] Sample position error: ${res.result.positionErrorDiameter?.toFixed(3)} mm; example bonus tolerance: +${res.result.bonusTolerance?.toFixed(3)} mm; example total tolerance: ${res.result.totalAllowableTolerance?.toFixed(3)} mm. No standards conformance decision is made.`
            );
          } else {
            addAiMessage('[CAD] GD&T service unavailable — no change made.');
          }
        } else {
          addAiMessage('[CAD] GD&T service unavailable — no change made.');
        }
      } catch (err) {
        console.error('GD&T error:', err);
      }
    });
  }

  // --- Experimental co-simulation example ---
  const btnFmi = document.getElementById('ribbon-btn-fmi');
  if (btnFmi) {
    btnFmi.addEventListener('click', async () => {
      try {
        if (window.omniEngAPI?.runFmiCoSimulation) {
          const res = await window.omniEngAPI.runFmiCoSimulation({
            startTime: 0,
            stopTime: 0.1,
            stepSize: 0.01,
            slaves: [
              {
                instanceName: 'Controller_FMU',
                gain: 0.5,
                slope: 1.0,
                decayRate: 0.2,
                initialInput: 1.0,
                initialOutput: 0.0
              },
              {
                instanceName: 'Plant_FMU',
                gain: 1.2,
                slope: 0.0,
                decayRate: 0.5,
                initialInput: 0.0,
                initialOutput: 0.0
              }
            ],
            connections: [
              {
                sourceSlave: 'Controller_FMU',
                sourceVr: 1,
                targetSlave: 'Plant_FMU',
                targetVr: 0
              }
            ]
          });
          const fmiOut = res?.result || res;
          if (res?.success && fmiOut) {
            const finalTimeVal = Number(fmiOut.finalTime ?? fmiOut.stopTime);
            const finalTimeStr = Number.isFinite(finalTimeVal) ? finalTimeVal.toFixed(3) : 'N/A';
            addAiMessage(
              `[Experimental co-simulation example] Returned ${fmiOut.slaveCount ?? 0} component examples and ${fmiOut.totalSteps ?? 0} time steps through ${finalTimeStr} s. The workflow has not been independently validated for FMI conformance or engineering use.`
            );
          } else if (res?.error) {
            addAiMessage(`[Experimental co-simulation] ${res.error?.message || String(res.error)}`);
          } else {
            addAiMessage('[Experimental co-simulation] Co-simulation failed: service returned no result.');
          }
        } else {
          addAiMessage('[Experimental co-simulation] Co-simulation unavailable: FMI service is unavailable in this build.');
        }
      } catch (err) {
        console.error('FMI Co-Sim error:', err);
        addAiMessage(`[Experimental co-simulation] Co-simulation failed: ${err?.message || err}`);
      }
    });
  }

  // =========================================================================
  // Experimental workbench modals and UI handlers
  // =========================================================================

  // 1. 2D Variational Geometric Constraint Sketcher Modal & Canvas
  const modalSketcher = document.getElementById('modal-variational-sketcher');
  const btnOpenSketcher = document.getElementById('ribbon-btn-sketcher');
  const btnCloseSketcher = document.getElementById('btn-close-variational-sketcher');
  const canvasSketcher = document.getElementById('canvas-variational-sketcher');
  const btnSolveSketcher = document.getElementById('btn-solve-sketcher');
  const btnResetSketcher = document.getElementById('btn-reset-sketcher');
  const sketcherPresetSelect = document.getElementById('sketcher-preset-select');

  const sketcherPresets = {
    quad_constrained: {
      points: {
        P1: { x: 200, y: 300, fixed: true, label: 'P1 (Fixed Origin)' },
        P2: { x: 560, y: 300, fixed: false, label: 'P2' },
        P3: { x: 560, y: 140, fixed: false, label: 'P3' },
        P4: { x: 200, y: 140, fixed: false, label: 'P4' }
      },
      constraints: [
        { type: 'HORIZONTAL', point1: 'P1', point2: 'P2' },
        { type: 'VERTICAL', point1: 'P2', point2: 'P3' },
        { type: 'HORIZONTAL', point1: 'P4', point2: 'P3' },
        { type: 'VERTICAL', point1: 'P1', point2: 'P4' },
        { type: 'DISTANCE', point1: 'P1', point2: 'P2', value: 40.0 },
        { type: 'DISTANCE', point1: 'P2', point2: 'P3', value: 30.0 }
      ],
      glyphs: [
        { text: 'H [L=40.0mm]', pt1: 'P1', pt2: 'P2', offset: { x: -25, y: 16 } },
        { text: 'V [H=30.0mm]', pt1: 'P2', pt2: 'P3', offset: { x: 8, y: 0 } },
        { text: 'H', pt1: 'P4', pt2: 'P3', offset: { x: -4, y: -8 } },
        { text: 'V', pt1: 'P1', pt2: 'P4', offset: { x: -18, y: 0 } }
      ]
    },
    triplet_triangle: {
      points: {
        P1: { x: 220, y: 320, fixed: true, label: 'P1 (Origin)' },
        P2: { x: 580, y: 320, fixed: false, label: 'P2' },
        P3: { x: 220, y: 120, fixed: false, label: 'P3 (Apex)' }
      },
      constraints: [
        { type: 'HORIZONTAL', point1: 'P1', point2: 'P2' },
        { type: 'VERTICAL', point1: 'P1', point2: 'P3' },
        { type: 'DISTANCE', point1: 'P1', point2: 'P2', value: 40.0 },
        { type: 'DISTANCE', point1: 'P1', point2: 'P3', value: 30.0 }
      ],
      glyphs: [
        { text: 'H [Base=40mm]', pt1: 'P1', pt2: 'P2', offset: { x: -30, y: 16 } },
        { text: 'V [Height=30mm]', pt1: 'P1', pt2: 'P3', offset: { x: -35, y: 0 } },
        { text: 'Hypotenuse', pt1: 'P2', pt2: 'P3', offset: { x: 10, y: -10 } }
      ]
    },
    tangent_arc: {
      points: {
        P1: { x: 250, y: 250, fixed: true, label: 'C (Center)' },
        P2: { x: 450, y: 250, fixed: false, label: 'P_arc' },
        P3: { x: 450, y: 120, fixed: false, label: 'P_tan' },
        P4: { x: 250, y: 120, fixed: false, label: 'P_top' }
      },
      constraints: [
        { type: 'HORIZONTAL', point1: 'P1', point2: 'P2' },
        { type: 'VERTICAL', point1: 'P2', point2: 'P3' },
        { type: 'HORIZONTAL', point1: 'P4', point2: 'P3' },
        { type: 'DISTANCE', point1: 'P1', point2: 'P2', value: 25.0 }
      ],
      glyphs: [
        { text: 'Radius R=25mm', pt1: 'P1', pt2: 'P2', offset: { x: -35, y: 16 } },
        { text: 'Tangent Line', pt1: 'P2', pt2: 'P3', offset: { x: 8, y: 0 } }
      ]
    }
  };

  const sketcherState = {
    currentPreset: 'quad_constrained',
    points: JSON.parse(JSON.stringify(sketcherPresets.quad_constrained.points)),
    constraints: JSON.parse(JSON.stringify(sketcherPresets.quad_constrained.constraints)),
    glyphs: JSON.parse(JSON.stringify(sketcherPresets.quad_constrained.glyphs)),
    draggedPointId: null,
    hoveredPointId: null,
    dragOffset: { x: 0, y: 0 },
    pan: { x: 0, y: 0 },
    zoom: 1.0,
    isPanning: false,
    lastMouse: { x: 0, y: 0 }
  };

  let sketcherSolveSeq = 0;

  function getSketcherCanvasCoords(e) {
    const rect = canvasSketcher?.getBoundingClientRect?.() || { left: 0, top: 0, width: 0, height: 0 };
    const scaleX = rect.width > 0 && canvasSketcher?.width > 0 ? canvasSketcher.width / rect.width : 1;
    const scaleY = rect.height > 0 && canvasSketcher?.height > 0 ? canvasSketcher.height / rect.height : 1;
    return {
      mouseX: ((e.clientX || 0) - rect.left) * scaleX,
      mouseY: ((e.clientY || 0) - rect.top) * scaleY
    };
  }

  function screenToSketchWorld(sx, sy) {
    const z = Number.isFinite(sketcherState.zoom) && sketcherState.zoom > 0 ? sketcherState.zoom : 1.0;
    return {
      x: (sx - sketcherState.pan.x) / z,
      y: (sy - sketcherState.pan.y) / z
    };
  }

  // Stored sketcher points are in world units (pre-scale canvas px under
  // ctx.translate(pan)+ctx.scale(zoom)); solver scale is 9 world units per mm.
  const SKETCHER_PX_PER_MM = 9.0;
  let sketcherLastSolveAt = 0;
  let sketcherSolveInFlight = false;

  function _sketcherHitThresholdWorld() {
    let scaleRatio = 1;
    try {
      const rect = canvasSketcher?.getBoundingClientRect?.();
      if (rect && rect.width > 0 && canvasSketcher.width > 0) scaleRatio = canvasSketcher.width / rect.width;
    } catch (_) {}
    const z =
      Number.isFinite(sketcherState.zoom) && sketcherState.zoom > 0 ? sketcherState.zoom : 1.0;
    return (16 * scaleRatio) / Math.max(0.25, z);
  }

  function _sketcherNearestPoint(world, includeFixed) {
    if (!world || !sketcherState.points) return null;
    const threshold = _sketcherHitThresholdWorld();
    let best = null;
    let bestDist = Infinity;
    for (const [id, pt] of Object.entries(sketcherState.points)) {
      if (!pt || (pt.fixed && !includeFixed)) continue;
      const dist = Math.hypot(world.x - pt.x, world.y - pt.y);
      if (dist < bestDist) {
        bestDist = dist;
        best = { id, pt, dist };
      }
    }
    return best && bestDist <= threshold ? best : null;
  }

  function _sketcherUpdateDimensionsFromDrag(draggedId) {
    if (!draggedId || !Array.isArray(sketcherState.constraints)) return;
    const pts = sketcherState.points;
    for (const c of sketcherState.constraints) {
      if (!c || c.type !== 'DISTANCE') continue;
      if (c.point1 !== draggedId && c.point2 !== draggedId) continue;
      const a = pts[c.point1];
      const b = pts[c.point2];
      if (!a || !b) continue;
      const raw = Math.hypot(a.x - b.x, a.y - b.y) / SKETCHER_PX_PER_MM;
      c.value = Math.min(500, Math.max(1, raw));
    }
  }

  function _sketcherMaybeSolveDuringDrag() {
    const now = Date.now();
    if (sketcherSolveInFlight) return;
    if (now - sketcherLastSolveAt < 50) return;
    sketcherLastSolveAt = now;
    solveSketcher();
  }

  function _sketcherSetCanvasCursor(cursor) {
    try {
      if (canvasSketcher?.style) canvasSketcher.style.cursor = cursor;
    } catch (_) {}
  }

  function loadSketcherPreset(key) {
    if (!sketcherPresets[key]) return;
    sketcherState.currentPreset = key;
    sketcherState.points = JSON.parse(JSON.stringify(sketcherPresets[key].points));
    sketcherState.constraints = JSON.parse(JSON.stringify(sketcherPresets[key].constraints || []));
    sketcherState.glyphs = JSON.parse(JSON.stringify(sketcherPresets[key].glyphs || []));
    sketcherState.hoveredPointId = null;
    sketcherState.draggedPointId = null;
    sketcherState.isPanning = false;
    sketcherState.pan = { x: 0, y: 0 };
    sketcherState.zoom = 1.0;
    renderSketcherCanvas();
    solveSketcher();
  }

  if (sketcherPresetSelect) {
    sketcherPresetSelect.addEventListener('change', (e) => {
      loadSketcherPreset(e.target.value);
    });
  }

  function renderSketcherCanvas() {
    if (!canvasSketcher) return;
    const ctx = canvasSketcher.getContext?.('2d');
    if (!ctx) return;
    const w = canvasSketcher.width || 600;
    const h = canvasSketcher.height || 360;
    const isLight = Boolean(typeof document !== 'undefined' && document.body?.classList?.contains?.('theme-light'));

    // Clear screen background
    ctx.fillStyle = isLight ? '#f8fafc' : '#030712';
    ctx.fillRect(0, 0, w, h);

    const z = Number.isFinite(sketcherState.zoom) && sketcherState.zoom > 0 ? sketcherState.zoom : 1.0;
    ctx.save?.();
    ctx.translate?.(sketcherState.pan.x, sketcherState.pan.y);
    ctx.scale?.(z, z);

    // Subtle CAD coordinate grid spanning visible world area
    ctx.strokeStyle = isLight ? '#cbd5e1' : '#1e293b';
    ctx.lineWidth = 1 / z;
    const gridSize = 25;
    const minWorldX = Math.floor(-sketcherState.pan.x / z / gridSize) * gridSize - gridSize;
    const maxWorldX = Math.ceil((w - sketcherState.pan.x) / z / gridSize) * gridSize + gridSize;
    const minWorldY = Math.floor(-sketcherState.pan.y / z / gridSize) * gridSize - gridSize;
    const maxWorldY = Math.ceil((h - sketcherState.pan.y) / z / gridSize) * gridSize + gridSize;

    for (let x = minWorldX; x <= maxWorldX; x += gridSize) {
      ctx.beginPath();
      ctx.moveTo(x, minWorldY);
      ctx.lineTo(x, maxWorldY);
      ctx.stroke();
    }
    for (let y = minWorldY; y <= maxWorldY; y += gridSize) {
      ctx.beginPath();
      ctx.moveTo(minWorldX, y);
      ctx.lineTo(maxWorldX, y);
      ctx.stroke();
    }

    const pts = sketcherState.points;
    const keys = Object.keys(pts);

    // Draw Parametric Profile Lines
    if (keys.length >= 2) {
      ctx.strokeStyle = isLight ? '#0284c7' : '#38bdf8';
      ctx.lineWidth = 2.5 / z;
      ctx.beginPath();
      ctx.moveTo(pts[keys[0]].x, pts[keys[0]].y);
      for (let i = 1; i < keys.length; i++) {
        ctx.lineTo(pts[keys[i]].x, pts[keys[i]].y);
      }
      ctx.closePath();
      ctx.stroke();

      // Fill semi-transparent profile
      ctx.fillStyle = isLight ? 'rgba(2, 132, 199, 0.1)' : 'rgba(56, 189, 248, 0.08)';
      ctx.fill();
    }

    // Draw Constraint Glyphs from the live (cloned) sketcher state, falling
    // back to the immutable preset definitions before any preset is loaded.
    const presetDef = sketcherPresets[sketcherState.currentPreset];
    const glyphs =
      Array.isArray(sketcherState.glyphs) && sketcherState.glyphs.length
        ? sketcherState.glyphs
        : presetDef?.glyphs;
    if (glyphs) {
      ctx.fillStyle = isLight ? '#b45309' : '#fbbf24';
      ctx.font = '10px monospace';
      const liveConstraints = Array.isArray(sketcherState.constraints) ? sketcherState.constraints : null;
      for (const g of glyphs) {
        const p1 = pts[g.pt1];
        const p2 = pts[g.pt2];
        if (p1 && p2) {
          const midX = (p1.x + p2.x) / 2 + (g.offset.x || 0);
          const midY = (p1.y + p2.y) / 2 + (g.offset.y || 0);
          let displayText = g.text || '';
          const distConstraint = liveConstraints?.find(
            (c) =>
              c &&
              c.type === 'DISTANCE' &&
              Number.isFinite(c.value) &&
              ((c.point1 === g.pt1 && c.point2 === g.pt2) || (c.point1 === g.pt2 && c.point2 === g.pt1))
          );
          if (distConstraint) {
            const val = distConstraint.value;
            if (/\d/.test(displayText)) {
              displayText = displayText.replace(/\d+(?:\.\d+)?/, val.toFixed(1));
            } else {
              const isHoriz = Math.abs(p1.x - p2.x) >= Math.abs(p1.y - p2.y);
              displayText = isHoriz ? `H [L=${val.toFixed(1)}mm]` : `V [H=${val.toFixed(1)}mm]`;
            }
          }
          ctx.fillText(displayText, midX, midY);
        }
      }
    }

    // Draw Vertices
    for (const [id, pt] of Object.entries(pts)) {
      const isHovered = sketcherState.hoveredPointId === id;
      const baseRadius = pt.fixed ? 7 : 6;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, (baseRadius + (isHovered ? 3 : 0)) / z, 0, Math.PI * 2);
      ctx.fillStyle = pt.fixed
        ? '#ef4444'
        : sketcherState.draggedPointId === id
          ? isLight
            ? '#16a34a'
            : '#4ade80'
          : isLight
            ? '#0284c7'
            : '#38bdf8';
      ctx.fill();
      ctx.strokeStyle = isLight ? '#0f172a' : '#ffffff';
      ctx.lineWidth = 1.5 / z;
      ctx.stroke();
      if (isHovered) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, (baseRadius + 6) / z, 0, Math.PI * 2);
        ctx.strokeStyle = isLight ? '#b45309' : '#fbbf24';
        ctx.lineWidth = 1.5 / z;
        ctx.stroke();
      }

      // Vertex label
      ctx.fillStyle = isLight ? '#0f172a' : '#cbd5e1';
      ctx.font = '11px sans-serif';
      ctx.fillText(pt.label || id, pt.x + 8, pt.y - 8);
    }

    ctx.restore?.();
  }

  async function solveSketcher() {
    if (!window.omniEngAPI?.solveVariationalSketch) {
      try {
        const elResUnavailable = document.getElementById('sketcher-residual');
        if (elResUnavailable) elResUnavailable.textContent = 'Solver unavailable';
      } catch (_) {}
      return;
    }
    try {
      const presetKey = sketcherState.currentPreset;
      const presetDef = sketcherPresets[presetKey];
      if (!presetDef) return;
      sketcherSolveSeq += 1;
      const seq = sketcherSolveSeq;

      const pts = sketcherState.points;
      const refP = pts.P1 || Object.values(pts)[0];
      const scale = SKETCHER_PX_PER_MM;

      const solverPoints = Object.entries(pts).map(([id, pt]) => ({
        id,
        x: (pt.x - refP.x) / scale,
        y: -(pt.y - refP.y) / scale,
        fixed: !!pt.fixed
      }));

      sketcherSolveInFlight = true;
      sketcherLastSolveAt = Date.now();
      const res = await window.omniEngAPI.solveVariationalSketch({
        points: solverPoints,
        constraints:
          Array.isArray(sketcherState.constraints) && sketcherState.constraints.length
            ? sketcherState.constraints
            : presetDef.constraints
      });
      sketcherSolveInFlight = false;

      if (seq !== sketcherSolveSeq || sketcherState.currentPreset !== presetKey) return;

      if (res?.success) {
        const elRes = document.getElementById('sketcher-residual');
        const elIter = document.getElementById('sketcher-iterations');
        const elDof = document.getElementById('sketcher-dof');
        if (elRes) elRes.textContent = Number.isFinite(res.residualNorm) ? res.residualNorm.toExponential(2) : '—';
        if (elIter) elIter.textContent = res.iterations ?? '—';
        if (elDof) elDof.textContent = `${res.degreesOfFreedom ?? '—'} (${res.status || 'experimental result'})`;

        // Physically snap points to variational solved coordinates
        if (res.points) {
          for (const [id, sol] of Object.entries(res.points)) {
            if (pts[id] && !pts[id].fixed) {
              pts[id].x = refP.x + sol.x * scale;
              pts[id].y = refP.y - sol.y * scale;
            }
          }
          renderSketcherCanvas();
        }
      }
    } catch (err) {
      sketcherSolveInFlight = false;
      console.error('Sketcher solver error:', err);
      try {
        const elResError = document.getElementById('sketcher-residual');
        if (elResError) elResError.textContent = 'Solver unavailable';
      } catch (_) {}
    }
  }

  // Static banner lives in index.html with no id; update it in place when the
  // element is findable (fake-DOM harnesses simply have no such node).
  try {
    const bannerScope = modalSketcher?.querySelectorAll?.('div');
    if (bannerScope) {
      for (const el of bannerScope) {
        // Leaf text divs only: ancestors also contain the phrase and assigning
        // textContent to one would wipe the canvas subtree.
        if (
          el &&
          el.children &&
          el.children.length === 0 &&
          typeof el.textContent === 'string' &&
          el.textContent.includes('drag a vertex')
        ) {
          el.textContent = 'Drag a blue vertex — dimensions follow live. Red P1 is fixed.';
          break;
        }
      }
    }
  } catch (_) {}

  const onSketcherPointerDown = (e) => {
    try {
      if (e && e.pointerId !== undefined && typeof canvasSketcher?.setPointerCapture === 'function') {
        canvasSketcher.setPointerCapture(e.pointerId);
      }
    } catch (_) {}
    const { mouseX, mouseY } = getSketcherCanvasCoords(e);

    if (e.button === 1 || e.button === 2 || e.shiftKey) {
      sketcherState.isPanning = true;
      sketcherState.lastMouse = { x: mouseX, y: mouseY };
      _sketcherSetCanvasCursor('grabbing');
      return;
    }

    const world = screenToSketchWorld(mouseX, mouseY);
    const nearest = _sketcherNearestPoint(world, true);
    if (nearest) sketcherState.hoveredPointId = nearest.id;
    const hit = _sketcherNearestPoint(world, false);
    if (hit) {
      sketcherState.draggedPointId = hit.id;
      sketcherState.dragOffset = { x: world.x - hit.pt.x, y: world.y - hit.pt.y };
      _sketcherSetCanvasCursor('grabbing');
    } else if (nearest?.pt?.fixed) {
      _sketcherSetCanvasCursor('not-allowed');
    }
    if (nearest) renderSketcherCanvas();
  };

  const onSketcherPointerMove = (e) => {
    if (!canvasSketcher || (!sketcherState.isPanning && !sketcherState.draggedPointId)) return;
    if (modalSketcher && modalSketcher.classList && !modalSketcher.classList.contains('active')) {
      sketcherState.isPanning = false;
      sketcherState.draggedPointId = null;
      return;
    }
    const { mouseX, mouseY } = getSketcherCanvasCoords(e);

    if (sketcherState.isPanning) {
      sketcherState.pan.x += mouseX - sketcherState.lastMouse.x;
      sketcherState.pan.y += mouseY - sketcherState.lastMouse.y;
      sketcherState.lastMouse = { x: mouseX, y: mouseY };
      renderSketcherCanvas();
      return;
    }

    if (sketcherState.draggedPointId) {
      const world = screenToSketchWorld(mouseX, mouseY);
      const pt = sketcherState.points[sketcherState.draggedPointId];
      if (pt) {
        pt.x = world.x - sketcherState.dragOffset.x;
        pt.y = world.y - sketcherState.dragOffset.y;
        _sketcherUpdateDimensionsFromDrag(sketcherState.draggedPointId);
        _sketcherSetCanvasCursor('grabbing');
        renderSketcherCanvas();
        _sketcherMaybeSolveDuringDrag();
      }
    }
  };

  const onSketcherHover = (e) => {
    if (sketcherState.draggedPointId || sketcherState.isPanning) return;
    const { mouseX, mouseY } = getSketcherCanvasCoords(e);
    const world = screenToSketchWorld(mouseX, mouseY);
    const hit = _sketcherNearestPoint(world, true);
    const newHoveredId = hit ? hit.id : null;
    const changed = newHoveredId !== sketcherState.hoveredPointId;
    sketcherState.hoveredPointId = newHoveredId;
    _sketcherSetCanvasCursor(hit ? (hit.pt.fixed ? 'not-allowed' : 'grab') : 'crosshair');
    if (changed) renderSketcherCanvas();
  };

  const sketcherFinalizeDrag = () => {
    const draggedId = sketcherState.draggedPointId || null;
    if (draggedId) _sketcherUpdateDimensionsFromDrag(draggedId);
    sketcherState.isPanning = false;
    sketcherState.draggedPointId = null;
    const hoveredPt = sketcherState.hoveredPointId ? sketcherState.points[sketcherState.hoveredPointId] : null;
    _sketcherSetCanvasCursor(hoveredPt ? (hoveredPt.fixed ? 'not-allowed' : 'grab') : 'crosshair');
    if (draggedId) {
      solveSketcher();
      renderSketcherCanvas();
    }
  };

  if (canvasSketcher) {
    try {
      if (canvasSketcher.style) canvasSketcher.style.touchAction = 'none';
    } catch (_) {}
    canvasSketcher.addEventListener('pointerdown', onSketcherPointerDown);
    canvasSketcher.addEventListener('mousedown', onSketcherPointerDown);
    canvasSketcher.addEventListener('pointermove', onSketcherPointerMove);
    canvasSketcher.addEventListener('mousemove', onSketcherPointerMove);
    canvasSketcher.addEventListener('pointermove', onSketcherHover);
    canvasSketcher.addEventListener('mousemove', onSketcherHover);

    canvasSketcher.addEventListener('wheel', (e) => {
      e.preventDefault?.();
      const { mouseX, mouseY } = getSketcherCanvasCoords(e);
      const deltaX = Number.isFinite(e.deltaX) ? e.deltaX : 0;
      const deltaY = Number.isFinite(e.deltaY) ? e.deltaY : 0;

      if (e.shiftKey) {
        const panDx = deltaX !== 0 ? deltaX : deltaY;
        const panDy = deltaX !== 0 ? deltaY : 0;
        sketcherState.pan.x -= panDx;
        sketcherState.pan.y -= panDy;
      } else {
        const worldBefore = screenToSketchWorld(mouseX, mouseY);
        const factor = deltaY < 0 ? 1.1 : 0.9;
        const nextZoom = Math.max(0.25, Math.min(5.0, sketcherState.zoom * factor));
        sketcherState.zoom = nextZoom;
        sketcherState.pan.x = mouseX - worldBefore.x * nextZoom - deltaX * 0.5;
        sketcherState.pan.y = mouseY - worldBefore.y * nextZoom;
      }
      renderSketcherCanvas();
    });

    window.addEventListener('pointermove', onSketcherPointerMove);
    window.addEventListener('mousemove', onSketcherPointerMove);

    const resetSketcherPointer = sketcherFinalizeDrag;

    window.addEventListener('pointerup', resetSketcherPointer);
    window.addEventListener('mouseup', resetSketcherPointer);
    window.addEventListener('pointercancel', resetSketcherPointer);
    window.addEventListener('blur', resetSketcherPointer);
    canvasSketcher.addEventListener('pointerup', resetSketcherPointer);
    canvasSketcher.addEventListener('pointercancel', resetSketcherPointer);
  }

  if (btnOpenSketcher && modalSketcher) {
    btnOpenSketcher.addEventListener('click', () => {
      sketcherState.isPanning = false;
      sketcherState.draggedPointId = null;
      sketcherState.hoveredPointId = null;
      _sketcherSetCanvasCursor('crosshair');
      modalSketcher.classList.add('active');
      renderSketcherCanvas();
      solveSketcher();
    });
  }
  if (btnCloseSketcher && modalSketcher) {
    btnCloseSketcher.addEventListener('click', () => {
      closeModalOverlay(modalSketcher);
      try {
        if (typeof setActRailActive === 'function') {
          setActRailActive(null);
        } else if (typeof window.__omniSetActRailActive === 'function') {
          window.__omniSetActRailActive(null);
        } else {
          [
            'act-model',
            'act-sketch',
            'act-assembly',
            'act-cae',
            'act-cam',
            'act-drawing',
            'act-System',
            'act-Flight',
            'act-Plant'
          ].forEach((id) => {
            try {
              document.getElementById(id)?.classList?.remove?.('active');
            } catch (_) {}
          });
        }
      } catch (_) {}
    });
  }
  if (btnSolveSketcher) {
    btnSolveSketcher.addEventListener('click', () => {
      solveSketcher();
      renderSketcherCanvas();
    });
  }
  if (btnResetSketcher) {
    btnResetSketcher.addEventListener('click', () => {
      loadSketcherPreset(sketcherState.currentPreset);
    });
  }

  // 2. Topological Healing Modal
  const modalHealer = document.getElementById('modal-topological-healer');
  const btnOpenHealer = document.getElementById('ribbon-btn-heal');
  const btnCloseHealer = document.getElementById('btn-close-topological-healer');
  const btnRunHeal = document.getElementById('btn-run-auto-heal');
  const sliderHealTol = document.getElementById('slider-healing-tol');
  const lblHealTol = document.getElementById('lbl-healing-tol');
  const logHealOutput = document.getElementById('healing-log-output');

  if (sliderHealTol && lblHealTol) {
    sliderHealTol.addEventListener('input', () => {
      const tol = parseFloat(sliderHealTol.value);
      lblHealTol.textContent = tol.toFixed(3) + ' mm';
      const gapEl = document.getElementById('healer-gap-val');
      if (gapEl && gapEl.textContent.includes('gap')) {
        gapEl.textContent = (tol * 0.44).toFixed(3) + ' mm gap';
      }
    });
  }

  if (btnRunHeal && logHealOutput) {
    btnRunHeal.addEventListener('click', async () => {
      btnRunHeal.disabled = true;
      try {
        logHealOutput.textContent =
          '[1/3] Scanning B-Rep topological graph for vertex micro-gaps & non-manifold edges...';
        if (!window.omniEngAPI?.healCadGeometry) {
          logHealOutput.textContent = 'Geometry diagnostic unavailable: CAD healing service is not loaded.';
          return;
        }
        const tol = parseFloat(sliderHealTol?.value || 0.05);
        const t0 = performance.now();
        const res = await window.omniEngAPI.healCadGeometry({
          options: { tolerance: tol },
          dirtyModel: {
            vertices: [
              { id: 'v1', x: 0, y: 0, z: 0 },
              { id: 'v2', x: 0.02, y: 0.01, z: 0 },
              { id: 'v3', x: 10, y: 0, z: 0 },
              { id: 'v4', x: 10, y: 10, z: 0 },
              { id: 'v5', x: 0, y: 10, z: 0 }
            ],
            faces: [
              { id: 'f1', vertexIds: ['v1', 'v3', 'v4', 'v5'] },
              { id: 'f_sliver', vertexIds: ['v1', 'v2', 'v3'] }
            ]
          }
        });
        const elapsed = (performance.now() - t0).toFixed(1);
        if (!res?.success) {
          logHealOutput.textContent = `Geometry diagnostic unavailable: ${String(res?.error?.message || res?.error || 'healing request rejected')}`;
          return;
        }

        // Update inspection table dynamically to reflect healed status
        const elNm = document.getElementById('healer-nonmanifold-count');
        const elSl = document.getElementById('healer-sliver-count');
        const elGap = document.getElementById('healer-gap-val');
        const elWt = document.getElementById('healer-watertight-status');
        if (elNm) elNm.textContent = 'Not reported';
        if (elSl) elSl.textContent = 'Not reported';
        if (elGap) elGap.textContent = 'Not reported';
        if (elWt) elWt.textContent = 'Experimental';

        const output = document.createDocumentFragment();
        const appendHealingLine = (text, emphasis = false) => {
          const line = document.createElement(emphasis ? 'strong' : 'span');
          line.style.color = emphasis ? 'var(--warning, #d97706)' : 'var(--fg-1, inherit)';
          line.textContent = text;
          output.append(line, document.createElement('br'));
        };
        appendHealingLine(`EXPERIMENTAL GEOMETRY HEALING OUTPUT (${elapsed} ms)`, true);
        appendHealingLine(`- Stitched vertex count: ${res.stitchedVerticesCount ?? 'not reported'}`);
        appendHealingLine(
          `- Collapsed sliver count: ${res.collapsedSliversCount ?? res.collapsedSliverCount ?? 'not reported'}`
        );
        appendHealingLine('- Topology and downstream CAD validity have not been independently verified.');
        logHealOutput.replaceChildren(output);
        addAiMessage(
          `[Experimental Topology Healer] Returned geometry diagnostics in ${elapsed}ms. Review the result before use.`
        );
      } catch (err) {
        logHealOutput.textContent = `Geometry diagnostic unavailable: ${String(err?.message ?? err)}`;
      } finally {
        btnRunHeal.disabled = false;
      }
    });
  }

  if (btnOpenHealer && modalHealer) {
    btnOpenHealer.addEventListener('click', () => {
      modalHealer.classList.add('active');
    });
  }
  if (btnCloseHealer && modalHealer) {
    btnCloseHealer.addEventListener('click', () => closeModalOverlay(modalHealer));
  }

  // 3. DLS Optical Optimizer Modal
  const modalDLS = document.getElementById('modal-dls-optimizer');
  const btnOpenDLS = document.getElementById('ribbon-btn-opt-dls');
  const btnCloseDLS = document.getElementById('btn-close-dls-optimizer');
  const btnRunDLS = document.getElementById('btn-run-dls-opt');
  const canvasDLS = document.getElementById('canvas-dls-convergence');
  let lastDlsHistory = [];

  function plotDLSConvergence(history = lastDlsHistory) {
    if (!canvasDLS) return;
    const ctx = canvasDLS.getContext?.('2d');
    if (!ctx) return;
    const w = canvasDLS.width || 600;
    const h = canvasDLS.height || 260;
    const isLight = Boolean(typeof document !== 'undefined' && document.body?.classList?.contains?.('theme-light'));

    const validHistory = Array.isArray(history) ? history.filter(Number.isFinite) : [];
    lastDlsHistory = validHistory;

    ctx.fillStyle = isLight ? '#f8fafc' : '#030712';
    ctx.fillRect(0, 0, w, h);

    // Grid lines
    ctx.strokeStyle = isLight ? '#cbd5e1' : '#1e293b';
    ctx.lineWidth = 1;
    for (let x = 60; x < w - 20; x += 80) {
      ctx.beginPath();
      ctx.moveTo(x, 10);
      ctx.lineTo(x, h - 30);
      ctx.stroke();
    }
    for (let y = 20; y < h - 30; y += 35) {
      ctx.beginPath();
      ctx.moveTo(60, y);
      ctx.lineTo(w - 20, y);
      ctx.stroke();
    }

    // Axes
    ctx.strokeStyle = isLight ? '#475569' : '#64748b';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(60, 10);
    ctx.lineTo(60, h - 30);
    ctx.lineTo(w - 20, h - 30);
    ctx.stroke();

    // Axis labels
    ctx.fillStyle = isLight ? '#0f172a' : '#94a3b8';
    ctx.font = '10px monospace';
    const maxVal = validHistory.length ? Math.max(...validHistory, 1) : 1;
    ctx.fillText('Merit', 15, 20);
    if (validHistory.length) {
      ctx.fillText(maxVal.toFixed(0), 30, 25);
      ctx.fillText((maxVal * 0.5).toFixed(0), 30, (h - 30) / 2 + 5);
    }
    ctx.fillText('0', 45, h - 32);

    ctx.fillText('DLS Levenberg-Marquardt Iterations', w / 2 - 80, h - 10);

    if (validHistory.length === 0) {
      ctx.fillStyle = isLight ? '#0f172a' : '#94a3b8';
      ctx.textAlign = 'center';
      ctx.fillText('No optimization history available', w / 2, h / 2);
      ctx.textAlign = 'left';
      return;
    }

    // Plot line
    const xStep = (w - 100) / Math.max(1, validHistory.length - 1);

    ctx.strokeStyle = isLight ? '#16a34a' : '#4ade80';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    validHistory.forEach((val, idx) => {
      const px = 60 + idx * xStep;
      const py = h - 30 - (val / maxVal) * (h - 60);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();

    // Plot Points
    validHistory.forEach((val, idx) => {
      const px = 60 + idx * xStep;
      const py = h - 30 - (val / maxVal) * (h - 60);
      ctx.beginPath();
      ctx.arc(px, py, 4, 0, Math.PI * 2);
      ctx.fillStyle =
        idx === validHistory.length - 1 ? (isLight ? '#0284c7' : '#38bdf8') : isLight ? '#16a34a' : '#4ade80';
      ctx.fill();
      ctx.stroke();
    });
  }

  document.addEventListener?.('omni:theme-change', () => {
    renderSketcherCanvas();
    plotDLSConvergence(lastDlsHistory);
    refreshDraftingSheetTheme();
    blockDiagramUI?.render?.();
    schematicLayoutUI?.render?.();
  });

  let dlsRequestSequence = 0;

  if (btnRunDLS) {
    btnRunDLS.addEventListener('click', async () => {
      const seq = ++dlsRequestSequence;
      const status = document.getElementById('dls-run-status');
      const outputIds = [
        'lbl-dls-init-merit',
        'lbl-dls-opt-merit',
        'lbl-dls-focal',
        'lbl-dls-spread',
        'lbl-dls-termination'
      ];
      const setStatus = (message) => {
        if (status) status.textContent = message;
      };
      const setOutputsUnavailable = () => {
        for (const id of outputIds) {
          const element = document.getElementById(id);
          if (element) element.textContent = 'Unavailable';
        }
      };
      btnRunDLS.disabled = true;
      try {
        if (!window.omniEngAPI?.optimizeOpticalDLS) {
          setOutputsUnavailable();
          setStatus('The optical optimizer IPC is unavailable in this build.');
          return;
        }

        const parseJsonField = (id, label, expectedType) => {
          const raw = document.getElementById(id)?.value?.trim();
          if (!raw) throw new Error(`${label} is required.`);
          let value;
          try {
            value = JSON.parse(raw);
          } catch (error) {
            throw new Error(`${label} must contain valid JSON: ${error.message}`);
          }
          if (expectedType === 'array' && !Array.isArray(value)) throw new Error(`${label} must be a JSON array.`);
          if (expectedType === 'object' && (!value || typeof value !== 'object' || Array.isArray(value))) {
            throw new Error(`${label} must be a JSON object.`);
          }
          return value;
        };

        const request = {
          system: parseJsonField('dls-system-input', 'Optical system', 'object'),
          variables: parseJsonField('dls-variables-input', 'Optimization variables', 'array'),
          operands: parseJsonField('dls-operands-input', 'Merit operands', 'array'),
          options: parseJsonField('dls-options-input', 'Optimizer controls', 'object')
        };
        setOutputsUnavailable();
        setStatus('Running experimental paraxial optimization…');

        const res = await window.omniEngAPI.optimizeOpticalDLS(request);
        if (seq !== dlsRequestSequence) return;
        if (!res?.success) {
          plotDLSConvergence([]);
          setStatus(res?.error?.message || 'The optical optimizer could not run with these inputs.');
          return;
        }

        const history = Array.isArray(res.history)
          ? res.history.map((entry) => entry.merit).filter(Number.isFinite)
          : [];
        plotDLSConvergence(history);
        const values = {
          'lbl-dls-init-merit': Number.isFinite(res.initialMerit) ? res.initialMerit.toPrecision(6) : 'Unavailable',
          'lbl-dls-opt-merit': Number.isFinite(res.finalMerit) ? res.finalMerit.toPrecision(6) : 'Unavailable',
          'lbl-dls-focal': Number.isFinite(res.finalMetrics?.paraxialFocalLengthMm)
            ? `${res.finalMetrics.paraxialFocalLengthMm.toPrecision(6)} mm`
            : 'Unavailable',
          'lbl-dls-spread': Number.isFinite(res.finalMetrics?.terminalRaySpreadMm)
            ? `${res.finalMetrics.terminalRaySpreadMm.toPrecision(6)} mm`
            : 'Unavailable',
          'lbl-dls-termination': res.terminationReason || 'Unavailable'
        };
        for (const [id, value] of Object.entries(values)) {
          const element = document.getElementById(id);
          if (element) element.textContent = value;
        }
        setStatus(
          `Experimental result only. ${history.length} merit samples; independent optical validation is unavailable.`
        );
      } catch (err) {
        if (seq !== dlsRequestSequence) return;
        plotDLSConvergence([]);
        setOutputsUnavailable();
        setStatus(err.message || 'The optical optimizer could not run.');
      } finally {
        if (seq === dlsRequestSequence) btnRunDLS.disabled = false;
      }
    });
  }

  if (btnOpenDLS && modalDLS) {
    btnOpenDLS.addEventListener('click', () => {
      modalDLS.classList.add('active');
      plotDLSConvergence();
    });
  }
  if (btnCloseDLS && modalDLS) {
    btnCloseDLS.addEventListener('click', () => closeModalOverlay(modalDLS));
  }

  // 4. Experimental stress screen; no ASME code assessment is available.
  const modalASME = document.getElementById('modal-asme-report');
  const btnOpenASME = document.getElementById('ribbon-btn-asme');
  const btnCloseASME = document.getElementById('btn-close-asme-report');
  const btnExportASME = document.getElementById('btn-export-asme-pdf');
  let currentASMEDoc = null;

  /**
   * Builds a real, valid PDF 1.4 document from rendered report lines.
   * Deterministic byte generation: exact stream lengths and computed xref
   * offsets; single Helvetica base font; no external dependencies. Every
   * page is labeled as an experimental screen, not a code certification.
   * @param {string[]} lines Report text lines
   * @param {string} title Document title
   * @returns {Uint8Array} PDF bytes
   */
  function buildExperimentalPdf(lines, title) {
    const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    const pageHeight = 792;
    const pageWidth = 612;
    const marginX = 54;
    const lineHeight = 14;
    const maxCols = 84;
    const wrapped = [];
    for (const rawLine of lines) {
      const text = String(rawLine);
      for (let i = 0; i < text.length; i += maxCols) wrapped.push(text.slice(i, i + maxCols));
    }
    const linesPerPage = Math.floor((pageHeight - 2 * 72) / lineHeight);
    const pages = [];
    for (let i = 0; i < Math.max(1, wrapped.length); i += linesPerPage) {
      pages.push(wrapped.slice(i, i + linesPerPage));
    }
    if (pages.length === 0) pages.push(['']);

    const encode = (s) => {
      const bytes = [];
      for (let i = 0; i < s.length; i++) {
        const code = s.charCodeAt(i);
        if (code < 256) bytes.push(code);
        else bytes.push(0x3f); // '?': non-latin1 characters are replaced, never silent
      }
      return bytes;
    };

    const header = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
    const objects = [];
    const pageObjNums = pages.map((_, i) => 3 + i * 2);
    objects.push('<< /Type /Catalog /Pages 2 0 R >>');
    objects.push(`<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pages.length} >>`);
    pages.forEach((pageLines, pageIdx) => {
      const contentLines = [];
      contentLines.push('BT');
      contentLines.push('/F1 10 Tf');
      contentLines.push('12 TL');
      contentLines.push(`${marginX} ${pageHeight - 56} Td`);
      contentLines.push(`(${esc(title)}) Tj`);
      contentLines.push('/F1 7 Tf');
      contentLines.push('10 TL');
      contentLines.push(`0 -14 Td`);
      contentLines.push(`(${esc('EXPERIMENTAL - NOT A CODE COMPLIANCE CERTIFICATION')}) Tj`);
      contentLines.push('/F1 8 Tf');
      contentLines.push(`${pageHeight - 104} Td`);
      for (const lineText of pageLines) {
        contentLines.push(`(${esc(lineText)}) Tj`);
        contentLines.push('0 -11 Td');
      }
      contentLines.push('ET');
      const streamBody = contentLines.join('\n');
      objects.push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 ${3 + pages.length * 2} 0 R >> >> /Contents ${3 + pageIdx * 2 + 1} 0 R >>`
      );
      objects.push(`<< /Length ${encode(streamBody).length} >>\nstream\n${streamBody}\nendstream`);
    });
    objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');

    let body = header;
    const offsets = [];
    objects.forEach((obj, i) => {
      offsets.push(encode(body).length);
      body += `${i + 1} 0 obj\n${obj}\nendobj\n`;
    });
    const xrefOffset = encode(body).length;
    let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const off of offsets) xref += `${String(off).padStart(10, '0')} 00000 n \n`;
    const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    const full = body + xref + trailer;
    return Uint8Array.from(encode(full));
  }

  function experimentalPdfLinesFromDom() {
    const lines = [];
    lines.push('EXPERIMENTAL STRESS SCREEN EXPORT');
    lines.push(`Generated: ${new Date().toISOString()}`);
    lines.push('');
    lines.push('This document reproduces the on-screen experimental stress-line report only.');
    lines.push('It contains NO code assessment and is NOT a compliance certification artifact.');
    lines.push('');
    const tbody = document.getElementById('asme-report-tbody');
    if (tbody) {
      for (const row of Array.from(tbody.rows || [])) {
        const cells = [];
        for (const cell of Array.from(row.cells || [])) cells.push(cell.textContent.trim().replace(/\s+/g, ' '));
        lines.push(cells.join(' | '));
      }
    }
    const badge = document.getElementById('asme-compliance-badge');
    if (badge) {
      lines.push('');
      lines.push(`Screen status badge: ${badge.textContent.trim()}`);
    }
    return lines;
  }

  function exportAsmeExperimentalPdf() {
    if (!currentASMEDoc) {
      awaitPromiseRenderAndExport();
      return;
    }
    writePdfAndDownload(buildExperimentalPdf(experimentalPdfLinesFromDom(), 'Experimental Stress Screen'));
  }

  async function awaitPromiseRenderAndExport() {
    const result = await evaluateAndRenderASME();
    if (result?.success === true) {
      writePdfAndDownload(buildExperimentalPdf(experimentalPdfLinesFromDom(), 'Experimental Stress Screen'));
    } else {
      // The screen is in its honest empty state: export a real PDF of that
      // state (labeled), so the control genuinely produces the document shown.
      writePdfAndDownload(buildExperimentalPdf(experimentalPdfLinesFromDom(), 'Experimental Stress Screen'));
    }
  }

  function writePdfAndDownload(pdfBytes) {
    const blob = new Blob([pdfBytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'omnieng-experimental-stress-screen.pdf';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function evaluateAndRenderASME() {
    currentASMEDoc = null;
    const tbody = document.getElementById('asme-report-tbody');
    if (tbody) {
      tbody.innerHTML =
        '<tr><td colspan="6" style="padding: 12px;">No reviewed stress field is available. Results remain experimental and cannot support a code compliance decision.</td></tr>';
    }
    return { success: false, error: { code: 'UNSUPPORTED', message: 'A released code assessment is not available.' } };
  }

  if (btnOpenASME && modalASME) {
    btnOpenASME.addEventListener('click', async () => {
      modalASME.classList.add('active');
      await evaluateAndRenderASME();
    });
  }
  if (btnCloseASME && modalASME) {
    btnCloseASME.addEventListener('click', () => closeModalOverlay(modalASME));
  }
  if (btnExportASME) {
    btnExportASME.disabled = false;
    btnExportASME.title = 'Export the on-screen experimental stress report as a PDF (not a certification).';
    btnExportASME.addEventListener('click', () => {
      try {
        exportAsmeExperimentalPdf();
        addAiMessage(
          '[Experimental stress screen] Exported the on-screen report as a PDF. This is not a certification artifact.'
        );
      } catch (err) {
        addAiMessage(`[Experimental stress screen] PDF export failed: ${String(err?.message ?? err).slice(0, 200)}`);
      }
    });
  }

  // 5. Experimental caller-input CAD centroid comparison modal
  const modalCADDiff = document.getElementById('modal-cad-diff');
  const btnOpenCADDiff = document.getElementById('ribbon-btn-cad-diff');
  const btnCloseCADDiff = document.getElementById('btn-close-cad-diff');
  const btnRunVisualDiff = document.getElementById('btn-run-cad-diff');

  const cadDiffRevisionAInput = document.getElementById('diff-rev-a-input');
  const cadDiffRevisionBInput = document.getElementById('diff-rev-b-input');
  const cadDiffToleranceInput = document.getElementById('diff-tolerance-mm');
  const cadDiffModificationThresholdInput = document.getElementById('diff-modification-threshold-mm');
  const cadDiffStatus = document.getElementById('cad-diff-status');
  const cadDiffSummaryPanel = document.getElementById('cad-diff-summary-panel');
  let visualDiffRequestSequence = 0;

  function clearVisualDiffResultFields() {
    for (const id of ['diff-added-vol', 'diff-removed-vol', 'diff-modified-faces', 'diff-unchanged-pct']) {
      const element = document.getElementById(id);
      if (element) element.textContent = '--';
    }
  }

  function invalidateVisualDiff(message) {
    visualDiffRequestSequence++;
    clearVisualDiffResultFields();
    if (cadDiffSummaryPanel) cadDiffSummaryPanel.textContent = message;
    if (cadDiffStatus) cadDiffStatus.textContent = message;
  }

  async function executeVisualDiff() {
    const requestSequence = ++visualDiffRequestSequence;
    clearVisualDiffResultFields();
    if (cadDiffSummaryPanel) cadDiffSummaryPanel.textContent = 'Comparison is running.';
    if (cadDiffStatus) cadDiffStatus.textContent = 'Comparison is running.';
    if (!window.omniEngAPI?.visualDiffCAD) {
      invalidateVisualDiff(
        'No comparison was run. The CAD comparison service is unavailable in this application build.'
      );
      return;
    }

    try {
      const rawA = cadDiffRevisionAInput?.value.trim() || '';
      const rawB = cadDiffRevisionBInput?.value.trim() || '';
      if (!rawA || !rawB) throw new Error('Paste both caller-supplied revision objects before comparing.');
      if (rawA.length > 1000000 || rawB.length > 1000000) {
        throw new Error('Each revision JSON input must be at most 1 MB.');
      }
      const toleranceText = cadDiffToleranceInput?.value.trim() || '';
      const modificationThresholdText = cadDiffModificationThresholdInput?.value.trim() || '';
      if (!toleranceText || !modificationThresholdText) {
        throw new Error('Enter an explicit match tolerance and modification threshold in millimeters.');
      }
      const modelA = JSON.parse(rawA);
      const modelB = JSON.parse(rawB);
      const options = {
        toleranceMm: Number(toleranceText),
        modificationThresholdMm: Number(modificationThresholdText)
      };

      const result = await window.omniEngAPI.visualDiffCAD({ modelA, modelB, options });
      if (requestSequence !== visualDiffRequestSequence) return;
      if (!result?.success) throw new Error(result?.error?.message || 'The supplied revisions were rejected.');
      if (!result?.summary) throw new Error('No comparison summary was returned.');

      const pctUnchanged =
        result.summary.totalFacesA > 0
          ? ((result.summary.unchangedCount / result.summary.totalFacesA) * 100).toFixed(1)
          : '0.0';
      const elAdded = document.getElementById('diff-added-vol');
      const elRemoved = document.getElementById('diff-removed-vol');
      const elModified = document.getElementById('diff-modified-faces');
      const elUnchanged = document.getElementById('diff-unchanged-pct');
      if (elAdded) elAdded.textContent = String(result.summary.addedCount);
      if (elRemoved) elRemoved.textContent = String(result.summary.removedCount);
      if (elModified) elModified.textContent = String(result.summary.modifiedCount);
      if (elUnchanged) elUnchanged.textContent = `${pctUnchanged}%`;

      const summary = `Experimental centroid heuristic comparison of supplied revisions ${result.commitA} and ${result.commitB}. ${result.summary.unchangedCount} unchanged, ${result.summary.modifiedCount} modified, ${result.summary.removedCount} removed, and ${result.summary.addedCount} added faces. Supplied volume delta: ${result.volumetric.volumeDeltaMm3} mm³. This is not a B-rep, wall-thickness, material, or structural assessment.`;
      if (cadDiffSummaryPanel) cadDiffSummaryPanel.textContent = summary;
      if (cadDiffStatus)
        cadDiffStatus.textContent = 'Experimental comparison complete for the supplied centroid and volume data.';
      addAiMessage(
        '[Experimental CAD comparison] Caller-supplied face centroids were compared using a nearest-neighbor heuristic. The result is not a B-rep or design integrity assessment.'
      );
    } catch (err) {
      if (requestSequence !== visualDiffRequestSequence) return;
      const message = `No comparison was completed. ${err.message}`;
      clearVisualDiffResultFields();
      if (cadDiffSummaryPanel) cadDiffSummaryPanel.textContent = message;
      if (cadDiffStatus) cadDiffStatus.textContent = message;
    }
  }

  for (const input of [
    cadDiffRevisionAInput,
    cadDiffRevisionBInput,
    cadDiffToleranceInput,
    cadDiffModificationThresholdInput
  ]) {
    input?.addEventListener('input', () =>
      invalidateVisualDiff('Input changed. Previous comparison results were cleared; compare again.')
    );
  }

  if (btnRunVisualDiff) {
    btnRunVisualDiff.addEventListener('click', executeVisualDiff);
  }
  if (btnOpenCADDiff && modalCADDiff) {
    btnOpenCADDiff.addEventListener('click', () => modalCADDiff.classList.add('active'));
  }
  if (btnCloseCADDiff && modalCADDiff) {
    btnCloseCADDiff.addEventListener('click', () => closeModalOverlay(modalCADDiff));
  }

  // 6. eBOM Manager Modal
  const modalEBOM = document.getElementById('modal-ebom-manager');
  const btnOpenEBOM = document.getElementById('ribbon-btn-ebom');
  const btnCloseEBOM = document.getElementById('btn-close-ebom-manager');
  const btnRunEBOM = document.getElementById('btn-run-ebom');
  const btnConsolidateEBOM = document.getElementById('btn-consolidate-hardware');
  const btnExportEBOM = document.getElementById('btn-export-ebom-csv');
  const ebomInput = document.getElementById('ebom-input-json');
  const ebomStatus = document.getElementById('ebom-status');
  const ebomResults = document.getElementById('ebom-results');
  const ebomTableBody = document.getElementById('ebom-table-tbody');
  let lastBOMResult = null;
  let currentBOMViewMode = 'indented';
  let ebomRequestSequence = 0;

  function renderBOMRows() {
    if (!ebomTableBody || !lastBOMResult) return;
    const quantityHeader = document.getElementById('ebom-quantity-header');
    const massHeader = document.getElementById('ebom-mass-header');
    const costHeader = document.getElementById('ebom-cost-header');
    if (quantityHeader)
      quantityHeader.textContent = currentBOMViewMode === 'indented' ? 'Quantity' : 'Requested leaf qty';
    if (massHeader) {
      massHeader.textContent = currentBOMViewMode === 'indented' ? 'Per-item rolled mass (kg)' : 'Extended mass (kg)';
    }
    if (costHeader) {
      costHeader.textContent = currentBOMViewMode === 'indented' ? 'Per-item rolled cost (USD)' : 'Extended cost (USD)';
    }
    const rows =
      currentBOMViewMode === 'indented'
        ? lastBOMResult.indented.map((item) => ({
            name: item.indentDisplay,
            partNumber: item.partNumber,
            revision: item.revision,
            quantity: item.quantity,
            unitMassKg: item.unitMassKg,
            totalMassKg: item.totalMassKg,
            unitCostUsd: item.unitCostUsd,
            totalCostUsd: item.totalCostUsd
          }))
        : lastBOMResult.flattened.map((item) => ({
            name: item.name,
            partNumber: item.partNumber,
            revision: item.revision,
            quantity: item.totalQuantity,
            unitMassKg: item.unitMassKg,
            totalMassKg: item.extendedMassKg,
            unitCostUsd: item.unitCostUsd,
            totalCostUsd: item.extendedCostUsd
          }));
    ebomTableBody.replaceChildren();
    for (const item of rows) {
      const row = document.createElement('tr');
      for (const value of [
        item.name,
        item.partNumber,
        item.revision ?? '',
        String(item.quantity),
        Number(item.unitMassKg).toFixed(6),
        Number(item.totalMassKg).toFixed(6),
        Number(item.unitCostUsd).toFixed(2),
        Number(item.totalCostUsd).toFixed(2)
      ]) {
        const cell = document.createElement('td');
        cell.textContent = value;
        cell.style.padding = '5px 7px';
        row.appendChild(cell);
      }
      ebomTableBody.appendChild(row);
    }
  }

  async function updateEBOMData() {
    if (!ebomInput || !ebomStatus) return;
    const requestSequence = ++ebomRequestSequence;
    const rawInput = ebomInput.value.trim();
    lastBOMResult = null;
    if (ebomResults) ebomResults.hidden = true;
    if (btnConsolidateEBOM) btnConsolidateEBOM.disabled = true;
    if (btnExportEBOM) btnExportEBOM.disabled = true;
    if (!rawInput) {
      ebomStatus.textContent = 'No calculation was run. Enter a caller-supplied assembly hierarchy first.';
      return;
    }
    if (rawInput.length > 1000000) {
      ebomStatus.textContent = 'No calculation was run. The assembly input exceeds the 1 MB limit.';
      return;
    }

    let rootAssembly;
    try {
      rootAssembly = JSON.parse(rawInput);
    } catch (error) {
      ebomStatus.textContent = `No calculation was run. The assembly JSON is invalid: ${error.message}`;
      return;
    }
    if (!window.omniEngAPI?.rollupEBOM) {
      ebomStatus.textContent = 'No calculation was run. The eBOM service is unavailable in this application build.';
      return;
    }

    try {
      const result = await window.omniEngAPI.rollupEBOM({ rootAssembly });
      if (requestSequence !== ebomRequestSequence) return;
      if (!result?.success) {
        ebomStatus.textContent = `No calculation was run. ${result?.error?.message || 'The supplied assembly was rejected.'}`;
        return;
      }
      lastBOMResult = result;
      currentBOMViewMode = 'indented';
      const count = document.getElementById('ebom-total-parts');
      const mass = document.getElementById('ebom-total-weight');
      const cost = document.getElementById('ebom-total-cost');
      if (count) count.textContent = String(result.requestedTotals.totalPartCount);
      if (mass) mass.textContent = Number(result.requestedTotals.rolledUpMassKg).toFixed(6);
      if (cost) cost.textContent = Number(result.requestedTotals.rolledUpCostUsd).toFixed(2);
      if (ebomResults) ebomResults.hidden = false;
      if (btnConsolidateEBOM) btnConsolidateEBOM.disabled = false;
      if (btnExportEBOM) btnExportEBOM.disabled = false;
      if (btnConsolidateEBOM) btnConsolidateEBOM.textContent = 'Show consolidated parts';
      renderBOMRows();
      ebomStatus.textContent =
        'Experimental requested totals apply root quantity to the per-assembly roll-up. Flattened rows show leaf parts with child and root quantities applied; assembly-node mass and cost contribute only to roll-up totals. Input properties and prices were not independently reviewed.';
    } catch (error) {
      if (requestSequence !== ebomRequestSequence) return;
      ebomStatus.textContent = `No calculation was run. The eBOM service failed: ${error.message}`;
    }
  }

  if (ebomInput) {
    ebomInput.addEventListener('input', () => {
      ebomRequestSequence++;
      lastBOMResult = null;
      if (ebomResults) ebomResults.hidden = true;
      if (btnConsolidateEBOM) btnConsolidateEBOM.disabled = true;
      if (btnExportEBOM) btnExportEBOM.disabled = true;
      if (ebomStatus) ebomStatus.textContent = 'Input changed. Previous results were cleared; run the roll-up again.';
    });
  }

  if (btnOpenEBOM && modalEBOM) {
    btnOpenEBOM.addEventListener('click', () => modalEBOM.classList.add('active'));
  }
  if (btnCloseEBOM && modalEBOM) {
    btnCloseEBOM.addEventListener('click', () => closeModalOverlay(modalEBOM));
  }
  if (btnRunEBOM) btnRunEBOM.addEventListener('click', updateEBOMData);
  if (btnConsolidateEBOM) {
    btnConsolidateEBOM.addEventListener('click', () => {
      if (!lastBOMResult) return;
      currentBOMViewMode = currentBOMViewMode === 'indented' ? 'flattened' : 'indented';
      btnConsolidateEBOM.textContent =
        currentBOMViewMode === 'indented' ? 'Show consolidated parts' : 'Show assembly hierarchy';
      renderBOMRows();
    });
  }
  if (btnExportEBOM) {
    btnExportEBOM.addEventListener('click', () => {
      if (!lastBOMResult?.csv) return;
      const blob = new Blob([lastBOMResult.csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'OmniEng_eBOM.csv';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    });
  }

  // 7. Experimental primitive geometry metrics modal
  const modalNist = document.getElementById('modal-nist-validation');
  const btnOpenNist = document.getElementById('ribbon-btn-nist-props');
  const btnCloseNist = document.getElementById('btn-close-nist-validation');
  const btnRecomputeNist = document.getElementById('btn-recompute-nist');
  const btnExportNist = document.getElementById('btn-export-nist-report');

  let lastNistResult = null;
  let nistRequestSeq = 0;

  async function updateNistValidationData() {
    const seq = ++nistRequestSeq;
    const elVol = document.getElementById('nist-val-volume');
    const elArea = document.getElementById('nist-val-area');
    const elCent = document.getElementById('nist-val-centroid');
    const elBbox = document.getElementById('nist-val-bbox');
    const elStatus = document.getElementById('nist-val-status');
    const markUnavailable = (reason) => {
      if (elVol) elVol.textContent = 'Unavailable';
      if (elArea) elArea.textContent = 'Unavailable';
      if (elCent) elCent.textContent = 'Unavailable';
      if (elBbox) elBbox.textContent = 'Unavailable';
      if (elStatus) {
        elStatus.textContent = reason;
        elStatus.style.borderColor = 'rgba(220, 38, 38, 0.45)';
        elStatus.style.color = 'var(--danger, #dc2626)';
        elStatus.style.background = 'rgba(220, 38, 38, 0.1)';
      }
    };
    if (!window.omniEngAPI?.computeCadValidationProperties) {
      lastNistResult = null;
      markUnavailable('Experimental geometry metrics service is unavailable in this build.');
      return;
    }
    try {
      const geomParams = {
        dx: state.manualParams.cadWidth,
        dy: state.manualParams.cadHeight,
        dz: state.manualParams.cadDepth,
        shapeType: 'box'
      };
      const res = await window.omniEngAPI.computeCadValidationProperties(geomParams);
      if (seq !== nistRequestSeq) return;
      lastNistResult = res;

      if (res && res.success && res.properties) {
        const p = res.properties;
        if (elVol)
          elVol.textContent = Number.isFinite(p.volume)
            ? p.volume.toLocaleString('en-US', { maximumFractionDigits: 2 })
            : 'Unavailable';
        if (elArea)
          elArea.textContent = Number.isFinite(p.surfaceArea)
            ? p.surfaceArea.toLocaleString('en-US', { maximumFractionDigits: 2 })
            : 'Unavailable';
        if (elCent) {
          const cx = p.centroid?.x;
          const cy = p.centroid?.y;
          const cz = p.centroid?.z;
          elCent.textContent =
            Number.isFinite(cx) && Number.isFinite(cy) && Number.isFinite(cz)
              ? `[${cx.toFixed(2)}, ${cy.toFixed(2)}, ${cz.toFixed(2)}]`
              : 'Unavailable';
        }
        if (elBbox && p.boundingBox) {
          if (
            Number.isFinite(p.boundingBox.minX) &&
            Number.isFinite(p.boundingBox.minY) &&
            Number.isFinite(p.boundingBox.minZ) &&
            Number.isFinite(p.boundingBox.maxX) &&
            Number.isFinite(p.boundingBox.maxY) &&
            Number.isFinite(p.boundingBox.maxZ)
          ) {
            elBbox.textContent = `[${p.boundingBox.minX.toFixed(1)}, ${p.boundingBox.minY.toFixed(1)}, ${p.boundingBox.minZ.toFixed(1)}] to [${p.boundingBox.maxX.toFixed(1)}, ${p.boundingBox.maxY.toFixed(1)}, ${p.boundingBox.maxZ.toFixed(1)}]`;
          } else if (Array.isArray(p.boundingBox.min) && Array.isArray(p.boundingBox.max)) {
            elBbox.textContent = `[${p.boundingBox.min.join(', ')}] to [${p.boundingBox.max.join(', ')}]`;
          } else {
            elBbox.textContent = 'Unavailable';
          }
        } else if (elBbox) {
          elBbox.textContent = 'Unavailable';
        }
        if (elStatus) {
          elStatus.textContent =
            'Experimental metrics for the sample box dimensions; this is not STEP translation validation.';
          elStatus.style.borderColor = 'rgba(245, 158, 11, 0.4)';
          elStatus.style.color = '#f59e0b';
          elStatus.style.background = 'rgba(245, 158, 11, 0.1)';
        }
      } else {
        markUnavailable(res?.error?.message || 'Experimental primitive metrics could not be computed.');
      }
    } catch (err) {
      if (seq !== nistRequestSeq) return;
      lastNistResult = null;
      markUnavailable(`Geometry metrics error: ${String(err?.message || err)}`);
      console.error('NIST Validation error:', err);
    }
  }

  if (btnOpenNist && modalNist) {
    btnOpenNist.addEventListener('click', () => {
      modalNist.classList.add('active');
      updateNistValidationData();
    });
  }
  if (btnCloseNist && modalNist) {
    btnCloseNist.addEventListener('click', () => closeModalOverlay(modalNist));
  }
  if (btnRecomputeNist) {
    btnRecomputeNist.addEventListener('click', () => updateNistValidationData());
  }
  if (btnExportNist) {
    btnExportNist.addEventListener('click', async () => {
      try {
        if (!lastNistResult?.success) {
          window.omniSetSolverProgress('Computing experimental primitive geometry metrics...', 50);
          await updateNistValidationData();
        }
        if (!lastNistResult?.success || !lastNistResult.properties) {
          window.omniSetSolverProgress('Experimental geometry metrics unavailable', 100, false);
          addAiMessage('[Geometry Metrics] Experimental primitive metrics could not be computed.');
          return;
        }
        window.omniSetSolverProgress('Exported experimental geometry metrics', 100, true);
        const jsonStr = JSON.stringify(lastNistResult, null, 2);
        const blob = new Blob([jsonStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'experimental_geometry_metrics.json';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        addAiMessage(
          `[Geometry Metrics] Exported experimental geometry metrics. No standards certification is implied.`
        );
      } catch (err) {
        console.error('NIST export error:', err);
        addAiMessage(`[Geometry Metrics] Export error: ${err.message}`);
      }
    });
  }

  // 8. Illustrative Aerospace WBS Example Modal
  const modalNasaWbs = document.getElementById('modal-nasa-wbs');
  const btnCloseNasaWbs = document.getElementById('btn-close-nasa-wbs');
  const btnNasaWbsViewEngine = document.getElementById('btn-nasa-wbs-view-engine');
  const btnNasaWbsViewStack = document.getElementById('btn-nasa-wbs-view-stack');

  function openNasaWbsModal() {
    if (!modalNasaWbs) return;
    modalNasaWbs.classList.add('active');
    renderNasaWbsEntities();
  }
  window.openNasaWbsModal = openNasaWbsModal;

  function renderNasaWbsEntities() {
    const container = document.getElementById('nasa-wbs-entity-list');
    if (!container) return;
    container.textContent =
      'No source-verified aerospace subsystem records are available. The previous unsourced records have been withdrawn.';
  }

  if (btnCloseNasaWbs && modalNasaWbs) {
    btnCloseNasaWbs.addEventListener('click', () => closeModalOverlay(modalNasaWbs));
  }

  if (btnNasaWbsViewEngine) {
    btnNasaWbsViewEngine.addEventListener('click', () => {
      state.manualParams.nasaRocketArticle = 'engine_macro';
      if (state.currentStudio !== 'aerospace') switchStudio('aerospace');
      if (state.activeViewMode !== '3d') setViewMode('3d', false);
      const studio = ensureSpaceshipMissionStudio();
      if (studio) studio.current3DMode = 'engine_macro';
      viewport3D.renderNasaSpaceRocket3D('engine_macro', studio?.getRenderOptions?.() || {});
      viewport3D.viewMode = 'shaded';
      viewport3D.wireframeMode = false;
      syncRenderStyleButtons('shaded');
      syncCadFeatureListFromViewport?.({ reset: true });
      closeModalOverlay(modalNasaWbs);
      renderAerospaceInspector();
    });
  }

  if (btnNasaWbsViewStack) {
    btnNasaWbsViewStack.addEventListener('click', () => {
      state.manualParams.nasaRocketArticle = 'full_stack';
      if (state.currentStudio !== 'aerospace') switchStudio('aerospace');
      if (state.activeViewMode !== '3d') setViewMode('3d', false);
      const studio = ensureSpaceshipMissionStudio();
      if (studio) studio.current3DMode = 'full_stack';
      viewport3D.renderNasaSpaceRocket3D('full_stack', studio?.getRenderOptions?.() || {});
      viewport3D.viewMode = 'shaded';
      viewport3D.wireframeMode = false;
      syncRenderStyleButtons('shaded');
      syncCadFeatureListFromViewport?.({ reset: true });
      closeModalOverlay(modalNasaWbs);
      renderAerospaceInspector();
    });
  }

  const ribbonBtnNasaWbs = document.getElementById('ribbon-btn-nasa-wbs');
  const ribbonBtnNasaRocket = document.getElementById('ribbon-btn-nasa-rocket');

  if (ribbonBtnNasaWbs) {
    ribbonBtnNasaWbs.addEventListener('click', () => {
      openNasaWbsModal();
    });
  }

  if (ribbonBtnNasaRocket) {
    ribbonBtnNasaRocket.addEventListener('click', () => {
      state.manualParams.nasaRocketArticle = 'full_stack';
      switchStudio('aerospace');
      const studio = ensureSpaceshipMissionStudio();
      if (studio) studio.current3DMode = 'full_stack';
      viewport3D.renderNasaSpaceRocket3D('full_stack', studio?.getRenderOptions?.() || {});
      viewport3D.viewMode = 'shaded';
      viewport3D.wireframeMode = false;
      syncRenderStyleButtons('shaded');
      syncCadFeatureListFromViewport?.({ reset: true });
      renderAerospaceInspector();
      addAiMessage(
        '[Aerospace CAD assembly] Loaded parametric launch vehicle geometry; no source-verified design data is associated with it.'
      );
    });
  }

  // --- Spacecraft example availability modal ---
  const modalNasaShipSpec = document.getElementById('modal-nasa-spaceship-interior');
  const btnCloseNasaShipSpec = document.getElementById('btn-close-nasa-ship-spec');
  const btnShipSpecFocus3d = document.getElementById('btn-ship-spec-focus-3d');

  function openNasaShipSpecModal(initialTab = 'overview') {
    if (!modalNasaShipSpec) return;
    modalNasaShipSpec.classList.add('active');
    const chips = document.querySelectorAll('#nasa-ship-filter-bar .palette-filter-chip');
    chips.forEach((c) => {
      if (c.getAttribute('data-ship-tab') === initialTab) {
        c.classList.add('active');
      } else {
        c.classList.remove('active');
      }
    });
    renderNasaShipSpecTab(initialTab);
    const studio = ensureSpaceshipMissionStudio();
    if (studio && !studio.designResult && !studio.isRunningDesign) {
      studio
        .runDesign({ update3D: false, log: false })
        .then((res) => {
          if (res?.success && !studio.simResult && !studio.isRunningSim) {
            return studio.runSimulation({ update3D: false, log: false });
          }
          return null;
        })
        .catch(() => {});
    }
  }
  window.openNasaShipSpecModal = openNasaShipSpecModal;

  const SHIP_SPEC_TABS = {
    overview: {
      title: 'Overview',
      rows: [
        ['Vehicle class', 'Unverified (parametric CAD assembly)'],
        ['Crew accommodation', 'No source-verified crew data is available'],
        ['Mission role', 'Illustrative only; no requirements traceability exists']
      ]
    },
    propulsion: {
      title: 'Propulsion',
      rows: [
        ['Engine cycle', 'Unverified (no engine configuration record is loaded)'],
        ['Thrust / Isp', 'No validated performance envelope is available'],
        ['Propellant feed', 'Illustrative geometry only; no flow or pressure data']
      ]
    },
    avionics: {
      title: 'Avionics',
      rows: [
        ['Flight computer', 'No source-verified avionics part record is loaded'],
        ['Guidance & navigation', 'Unverified; no GNC algorithm provenance exists'],
        ['Data bus', 'Not specified; no bus topology or protocol data']
      ]
    },
    thermal: {
      title: 'Thermal',
      rows: [
        ['Thermal control system', 'No validated TCS design data is available'],
        ['Heating / cooling loops', 'Illustrative only; no fluid or capacity values'],
        ['Radiator sizing', 'Not assessed; no thermal math model is loaded']
      ]
    },
    eclss: {
      title: 'ECLSS',
      rows: [
        ['Atmosphere control', 'No source-verified ECLSS data is available'],
        ['Water recovery', 'Unverified; no recovery-loop performance data'],
        ['Waste management', 'Not specified; no consumable inventory exists']
      ]
    }
  };

  function renderNasaShipSpecTab(tab = 'overview') {
    const container = document.getElementById('nasa-ship-tab-content');
    if (!container) return;
    const studio = ensureSpaceshipMissionStudio();
    if (studio && typeof studio.renderInto === 'function') {
      studio.renderInto(container, tab);
      return;
    }
    const spec = SHIP_SPEC_TABS[tab] || SHIP_SPEC_TABS.overview;
    const rows = spec.rows
      .map(
        ([label, value]) => `
        <div style="display:flex;justify-content:space-between;gap:12px;padding:8px 10px;border-bottom:1px solid var(--border-subtle);font-size:11px;">
          <span style="color:var(--fg-2);flex-shrink:0;">${label}</span>
          <span style="color:var(--fg-3);text-align:right;">${value}</span>
        </div>`
      )
      .join('');
    container.innerHTML = `
      <div class="sample-status" role="status">
        ${spec.title} — spacecraft specification unavailable. The previous unsourced crew, life-support, radiation,
        avionics, and vehicle values have been withdrawn. No standards assessment is available.
      </div>
      <div style="border:1px solid var(--border-subtle);border-radius:6px;overflow:hidden;">${rows}</div>
    `;
  }

  if (btnCloseNasaShipSpec && modalNasaShipSpec) {
    btnCloseNasaShipSpec.addEventListener('click', () => closeModalOverlay(modalNasaShipSpec));
  }

  if (btnShipSpecFocus3d) {
    btnShipSpecFocus3d.addEventListener('click', () => {
      state.manualParams.nasaRocketArticle = 'spacecraft_interior';
      switchStudio('aerospace');
      if (state.activeViewMode !== '3d') setViewMode('3d', false);
      const studio = ensureSpaceshipMissionStudio();
      if (studio) studio.current3DMode = 'spacecraft_interior';
      viewport3D.renderNasaSpaceRocket3D('spacecraft_interior', studio?.getRenderOptions?.() || {});
      viewport3D.viewMode = 'shaded';
      viewport3D.wireframeMode = false;
      syncRenderStyleButtons('shaded');
      syncCadFeatureListFromViewport?.({ reset: true });
      closeModalOverlay(modalNasaShipSpec);
      renderAerospaceInspector();
      addAiMessage(
        '[Spacecraft CAD assembly] Framed parametric spacecraft geometry; experimental design studio options applied.'
      );
    });
  }

  const shipFilterChips = document.querySelectorAll('#nasa-ship-filter-bar .palette-filter-chip');
  shipFilterChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      shipFilterChips.forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      const tab = chip.getAttribute('data-ship-tab') || 'overview';
      renderNasaShipSpecTab(tab);
    });
  });

  // =========================================================================
  // Workstation Controls and Command Palette (Ctrl+K)
  // =========================================================================

  // --- 1. Global Solver Progress Bar ---
  const globalSolverProgress = document.getElementById('global-solver-progress');
  const solverProgressFill = document.getElementById('solver-progress-fill');
  const solverProgressStatus = document.getElementById('solver-progress-status');
  const solverProgressPct = document.getElementById('solver-progress-pct');
  const btnCancelSolver = document.getElementById('btn-cancel-solver');

  let solverProgressTimeout = null;

  window.omniSetSolverProgress = function (statusText, pct = 0, autoHide = false) {
    if (!globalSolverProgress) return;
    clearTimeout(solverProgressTimeout);
    globalSolverProgress.style.display = 'block';
    if (solverProgressFill) solverProgressFill.style.width = Math.min(100, Math.max(0, pct)) + '%';
    if (solverProgressStatus) solverProgressStatus.textContent = statusText;
    if (solverProgressPct) solverProgressPct.textContent = Math.round(pct) + '%';

    // Only autoHide successes dismiss the pill; failures (autoHide=false) persist.
    if (autoHide) {
      solverProgressTimeout = setTimeout(() => {
        if (globalSolverProgress) globalSolverProgress.style.display = 'none';
      }, 1500);
    }
  };

  if (btnCancelSolver && globalSolverProgress) {
    btnCancelSolver.addEventListener('click', () => {
      if (window.__omniActiveAbortController && typeof window.__omniActiveAbortController.abort === 'function') {
        try {
          window.__omniActiveAbortController.abort();
        } catch (_) {}
      }
      if (window.__omniActiveComputeJobId && window.omniEngAPI?.cancelComputeJob) {
        Promise.resolve(window.omniEngAPI.cancelComputeJob(window.__omniActiveComputeJobId)).catch(() => {});
      }
      if (solverProgressStatus) solverProgressStatus.textContent = 'Cancellation requested';
      globalSolverProgress.style.display = 'none';
    });
  }

  // --- 2. High-Contrast Workstation Theme Toggle ---
  const btnToggleTheme = document.getElementById('btn-toggle-theme');
  const themeIcon = document.getElementById('theme-icon');

  if (btnToggleTheme) {
    btnToggleTheme.addEventListener('click', () => {
      const isHighContrast = document.body.classList.toggle('theme-high-contrast');
      const isLight = isHighContrast ? false : document.body.classList.contains('theme-light');
      if (isHighContrast) {
        document.body.classList.remove('theme-light');
        document.querySelectorAll('.pid-card').forEach((card) => card.classList.remove('theme-light'));
        const daylightLabel = document.querySelector('#btn-theme-toggle span');
        if (daylightLabel) daylightLabel.textContent = 'Daylight';
      }
      document.querySelectorAll('.pid-card').forEach((card) => {
        card.classList.toggle('theme-high-contrast', isHighContrast);
      });
      if (pidStudioInstance) {
        pidStudioInstance._theme = isLight ? 'daylight' : 'slate';
      }
      if (viewport3D && typeof viewport3D.setTheme === 'function') {
        viewport3D.setTheme(isLight ? 'light' : 'dark');
      }
      if (typeof document.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        document.dispatchEvent(
          new CustomEvent('omni:theme-change', {
            detail: { theme: isHighContrast ? 'high-contrast' : isLight ? 'light' : 'dark' }
          })
        );
      }
      if (themeIcon && window.OmniIcons) {
        const themeIconName = isHighContrast ? 'themeSun' : 'themeMoon';
        themeIcon.innerHTML = window.OmniIcons.get(themeIconName);
        try {
          themeIcon.setAttribute?.('data-omni-icon', themeIconName);
        } catch (_) {}
      }
      addAiMessage(
        `[Display Theme] Switched to ${isHighContrast ? 'Technical High-Contrast' : 'Default Glassmorphic Night'} workstation mode.`
      );
    });
  }

  // --- 3. Multi-Document Workspace Tab Bar ---
  const workspaceTabsList = document.getElementById('workspace-tabs-list');
  const btnNewDocTab = document.getElementById('btn-new-doc-tab');

  const documentContextMap = {
    'doc-main-cad': { studio: 'consumer', name: 'Untitled_Workspace.omni', badge: 'Blank' }
  };

  function activateDocumentTab(docId) {
    if (!workspaceTabsList || !docId) return;
    const allTabs = workspaceTabsList.querySelectorAll('.workspace-tab');
    allTabs.forEach((t) => t.classList.toggle('active', t.getAttribute('data-doc-id') === docId));

    const docDef = documentContextMap[docId];
    if (docDef) {
      if (docDef.subTab) state.manualParams.lensSubTab = docDef.subTab;
      if (docDef.viewMode === 'pid') {
        switchStudio('oilgas', false);
        setViewMode('pid', false);
      } else if (docDef.studio) {
        switchStudio(docDef.studio);
      }
    }
  }

  if (workspaceTabsList) {
    workspaceTabsList.addEventListener('click', (e) => {
      const closeBtn = e.target.closest('.doc-close-btn');
      const tab = e.target.closest('.workspace-tab');
      if (closeBtn && tab) {
        e.stopPropagation();
        const docId = tab.getAttribute('data-doc-id');
        tab.remove();
        delete documentContextMap[docId];
        const remaining = workspaceTabsList.querySelector('.workspace-tab');
        if (remaining) activateDocumentTab(remaining.getAttribute('data-doc-id'));
        return;
      }
      if (tab) {
        activateDocumentTab(tab.getAttribute('data-doc-id'));
      }
    });
  }

  if (btnNewDocTab && workspaceTabsList) {
    let newTabCounter = 1;
    btnNewDocTab.addEventListener('click', () => {
      const docId = `doc-new-${newTabCounter++}`;
      const isPid = state.activeViewMode === 'pid';
      const activeStudio = state.currentStudio || 'consumer';
      const title = isPid ? `Untitled_PID_${newTabCounter}.pid` : `Untitled_${newTabCounter}.omni`;
      const badge = isPid ? 'P&ID' : activeStudio.toUpperCase();
      documentContextMap[docId] = {
        studio: activeStudio,
        viewMode: isPid ? 'pid' : undefined,
        name: title,
        badge
      };

      const tabEl = window.OmniWorkspaceTabView.createWorkspaceTab(document, {
        docId,
        title,
        badge,
        active: true
      });
      workspaceTabsList.appendChild(tabEl);
      if (window.OmniIcons) window.OmniIcons.hydrateAll(tabEl);
      activateDocumentTab(docId);
    });
  }

  // --- 4. Global Command Palette (Ctrl+K) ---
  const commandPaletteModal = document.getElementById('command-palette-modal');
  const btnOpenPalette = document.getElementById('btn-open-palette');
  const btnClosePalette = document.getElementById('btn-close-command-palette');
  const paletteInput = document.getElementById('command-palette-input');
  const paletteResults = document.getElementById('command-palette-results');
  const paletteFilterChips = document.querySelectorAll('#command-palette-filters .palette-filter-chip');

  let currentPaletteFilter = 'all';
  let selectedPaletteIndex = 0;

  function getPaletteIcon(iconKey) {
    return iconKey;
  }

  // --- Workstation Keymap Profile Helper ---
  function setKeymapProfile(profileName) {
    if (window.keymapManager) {
      try {
        const prof = window.keymapManager.setProfile(profileName);
        addAiMessage(`[Keymap Manager] Switched shortcut layout to <strong>${prof.name}</strong>.`);
      } catch (err) {
        addAiMessage(`[Keymap Manager] Error setting keymap: ${err.message}`);
      }
    }
  }

  function promptVaultPassword(titleText, descriptionText, confirmText = 'Continue') {
    if (typeof document === 'undefined' || !document.body || typeof document.createElement !== 'function') {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      let vaultOpener = null;
      try {
        vaultOpener = document.activeElement;
      } catch (_) {}
      const overlay = document.createElement('div');
      overlay.className = 'modal-overlay active';
      overlay.style.zIndex = '1100';

      const card = document.createElement('div');
      card.className = 'modal-card';
      card.style.cssText = 'width:420px;max-width:92vw;';

      const header = document.createElement('div');
      header.className = 'modal-header';
      const title = document.createElement('div');
      title.className = 'modal-title';
      title.textContent = titleText;
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'modal-close-btn';
      closeBtn.textContent = '\u00d7';
      try {
        closeBtn.setAttribute?.('aria-label', 'Close dialog');
      } catch (_) {}
      header.append(title, closeBtn);

      const body = document.createElement('div');
      body.className = 'modal-body';
      const desc = document.createElement('p');
      desc.style.cssText = 'font-size:12px;color:var(--text-muted);margin:0 0 10px;line-height:1.45;';
      desc.textContent = descriptionText;
      const input = document.createElement('input');
      input.type = 'password';
      input.className = 'text-input';
      input.placeholder = 'Minimum 12 characters';
      input.autocomplete = 'new-password';
      input.style.cssText = 'width:100%;margin-bottom:12px;';

      const actions = document.createElement('div');
      actions.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn-secondary';
      cancelBtn.textContent = 'Cancel';
      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'btn-primary';
      okBtn.style.marginTop = '0';
      okBtn.textContent = confirmText;
      actions.append(cancelBtn, okBtn);

      body.append(desc, input, actions);
      card.append(header, body);
      overlay.appendChild(card);
      document.body.appendChild(overlay);

      let settled = false;
      const finish = (val) => {
        if (settled) return;
        settled = true;
        try {
          document.removeEventListener?.('keydown', onKey);
        } catch (_) {}
        try {
          overlay.remove?.();
        } catch (_) {}
        try {
          vaultOpener?.focus?.();
        } catch (_) {}
        resolve(val);
      };
      const onKey = (ev) => {
        if (ev.key === 'Escape') {
          ev.preventDefault?.();
          ev.stopPropagation?.();
          finish(null);
        } else if (ev.key === 'Enter') {
          ev.preventDefault?.();
          ev.stopPropagation?.();
          finish(input.value);
        }
      };
      document.addEventListener('keydown', onKey);
      closeBtn.addEventListener('click', () => finish(null));
      cancelBtn.addEventListener('click', () => finish(null));
      overlay.addEventListener('click', (ev) => {
        if (ev.target === overlay) finish(null);
      });
      okBtn.addEventListener('click', () => finish(input.value));
      input.focus?.();
    });
  }

  if (typeof window !== 'undefined') {
    window.omniConfirmDialog = function (message) {
      if (typeof document === 'undefined' || !document.body || typeof document.createElement !== 'function') {
        return Promise.resolve(false);
      }
      return new Promise((resolve) => {
        let confirmOpener = null;
        try {
          confirmOpener = document.activeElement;
        } catch (_) {}
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';
        overlay.style.zIndex = '1200';
        try {
          overlay.setAttribute?.('role', 'dialog');
          overlay.setAttribute?.('aria-modal', 'true');
        } catch (_) {}

        const card = document.createElement('div');
        card.className = 'modal-card';
        card.style.cssText = 'width:420px;max-width:92vw;';

        const header = document.createElement('div');
        header.className = 'modal-header';
        const title = document.createElement('div');
        title.className = 'modal-title';
        title.textContent = 'Confirm';
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'modal-close-btn';
        closeBtn.textContent = '\u00d7';
        try {
          closeBtn.setAttribute?.('aria-label', 'Close dialog');
        } catch (_) {}
        header.append(title, closeBtn);

        const body = document.createElement('div');
        body.className = 'modal-body';
        const desc = document.createElement('p');
        desc.style.cssText = 'font-size:12px;color:var(--text-muted);margin:0 0 10px;line-height:1.45;';
        desc.textContent = String(message ?? '');

        const actions = document.createElement('div');
        actions.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;';
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn-secondary';
        cancelBtn.textContent = 'Cancel';
        const okBtn = document.createElement('button');
        okBtn.type = 'button';
        okBtn.className = 'btn-primary';
        okBtn.style.marginTop = '0';
        okBtn.textContent = 'OK';
        actions.append(cancelBtn, okBtn);

        body.append(desc, actions);
        card.append(header, body);
        overlay.appendChild(card);
        document.body.appendChild(overlay);

        let settled = false;
        const finish = (val) => {
          if (settled) return;
          settled = true;
          try {
            document.removeEventListener?.('keydown', onKey);
          } catch (_) {}
          try {
            overlay.remove?.();
          } catch (_) {}
          try {
            confirmOpener?.focus?.();
          } catch (_) {}
          resolve(Boolean(val));
        };
        const onKey = (ev) => {
          if (ev.key === 'Escape') {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            finish(false);
          }
        };
        try {
          document.addEventListener?.('keydown', onKey);
        } catch (_) {}
        closeBtn.addEventListener?.('click', () => finish(false));
        cancelBtn.addEventListener?.('click', () => finish(false));
        overlay.addEventListener?.('click', (ev) => {
          if (ev.target === overlay) finish(false);
        });
        okBtn.addEventListener?.('click', () => finish(true));
        try {
          okBtn.focus?.();
        } catch (_) {}
      });
    };
  }

  // --- Experimental password-protected session snapshot export ---
  async function executeVaultSaveProject() {
    try {
      if (window.omniEngAPI?.vaultEncryptProject) {
        const password = await promptVaultPassword(
          'Export Encrypted Session Snapshot',
          'Choose a password of at least 12 characters for this encrypted session snapshot. It cannot be recovered if lost.',
          'Encrypt & Download'
        );
        if (password === null) return;
        if (password.length < 12) {
          addAiMessage('[Encrypted Snapshot] Choose a password with at least 12 characters.');
          return;
        }
        const payload = {
          format: 'experimental-session-snapshot',
          schemaVersion: 1,
          engineeringDomain: state.currentStudio,
          manualParams: state.manualParams,
          timestamp: new Date().toISOString()
        };
        const res = await window.omniEngAPI.vaultEncryptProject({
          password,
          payload
        });
        if (res?.success && res.encryptedBase64) {
          const encryptedBytes = Uint8Array.from(atob(res.encryptedBase64), (char) => char.charCodeAt(0));
          const blob = new Blob([encryptedBytes], { type: 'application/octet-stream' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = `omnieng-session-${Date.now()}.omni-vault`;
          document.body.appendChild(link);
          link.click();
          link.remove();
          URL.revokeObjectURL(url);
          addAiMessage(
            `[Encrypted Snapshot] Downloaded ${res.encryptedBytes} encrypted bytes. This contains the current session parameters, not a complete project archive.`
          );
          return res;
        }
      }
    } catch (err) {
      console.error('Vault encryption error:', err);
      addAiMessage(`[Encrypted Snapshot] Export error: ${err.message}`);
    }
  }

  async function executeVaultVerifyProject() {
    const api = window.omniEngAPI;
    if (typeof api?.vaultDecryptProject !== 'function') {
      addAiMessage('[Encrypted Snapshot] Decryption is unavailable in this application build.');
      return;
    }

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.omni-vault,application/octet-stream';
    fileInput.hidden = true;
    document.body.appendChild(fileInput);
    const selectedFile = await new Promise((resolve) => {
      const finish = (file) => {
        fileInput.remove();
        resolve(file);
      };
      fileInput.addEventListener('change', () => finish(fileInput.files?.[0] ?? null), { once: true });
      fileInput.addEventListener('cancel', () => finish(null), { once: true });
      fileInput.click();
    });

    if (!selectedFile) return;
    const maximumEncryptedSnapshotBytes = 16 * 1024 * 1024;
    if (selectedFile.size <= 0 || selectedFile.size > maximumEncryptedSnapshotBytes) {
      addAiMessage('[Encrypted Snapshot] Choose a nonempty encrypted session snapshot no larger than 16 MiB.');
      return;
    }

    const password = await promptVaultPassword(
      'Verify Encrypted Session Snapshot',
      'Enter the password used to encrypt this session snapshot.',
      'Verify Snapshot'
    );
    if (password === null) return;
    if (password.length < 12) {
      addAiMessage('[Encrypted Snapshot] The password must contain at least 12 characters.');
      return;
    }

    try {
      const encryptedBytes = new Uint8Array(await selectedFile.arrayBuffer());
      const result = await api.vaultDecryptProject({ password, encryptedBytes });
      if (!result?.success || !result.payload || typeof result.payload !== 'object') {
        addAiMessage(
          '[Encrypted Snapshot] The selected file could not be authenticated as a supported session snapshot.'
        );
        return result;
      }

      addAiMessage(
        '[Encrypted Snapshot] Authenticated decryption succeeded. The snapshot payload was verified and was not loaded into the active project.'
      );
      return { success: true, payload: result.payload };
    } catch (error) {
      console.error('Encrypted snapshot verification error:', error);
      addAiMessage('[Encrypted Snapshot] Decryption failed. Check the selected file and password.');
      return { success: false, error: { code: 'INVALID_INPUT', message: 'Snapshot authentication failed.' } };
    }
  }

  const COMMAND_CATALOG = [
    // Studios
    {
      id: 'studio-consumer',
      title: 'Experimental Consumer Examples',
      desc: 'Experimental drop-test, thermal, and optical example workflows',
      category: 'studios',
      icon: getPaletteIcon('studioConsumer'),
      action: () => switchStudio('consumer')
    },
    {
      id: 'studio-eda',
      title: 'Experimental EDA Studio',
      desc: 'Experimental RTL and timing workflows; signoff DRC and LVS are unavailable',
      category: 'studios',
      icon: getPaletteIcon('studioEda'),
      action: () => switchStudio('eda')
    },
    {
      id: 'studio-aerospace',
      title: 'Experimental Aerospace Examples',
      desc: 'Illustrative flight and geometry examples; independent validation is unavailable',
      category: 'studios',
      icon: getPaletteIcon('studioAerospace'),
      action: () => switchStudio('aerospace')
    },
    {
      id: 'studio-oilgas',
      title: 'Experimental Plant Studio',
      desc: 'Plant calculation examples; no released process simulation is available',
      category: 'studios',
      icon: getPaletteIcon('studioPlant'),
      action: () => switchStudio('oilgas')
    },
    {
      id: 'studio-simulink',
      title: 'Block Diagram and Controls Studio',
      desc: 'Experimental block diagram, frequency response, and state-space examples',
      category: 'studios',
      icon: getPaletteIcon('studioSimulink'),
      action: () => switchStudio('simulink')
    },
    {
      id: 'studio-cad',
      title: 'Parametric CAD Studio',
      desc: 'Constructive solid geometry, NURBS surfaces, feature DAG history',
      category: 'studios',
      icon: getPaletteIcon('studioCad'),
      action: () => switchStudio('universal_cad')
    },

    // CAD / Geometry
    {
      id: 'tool-sketcher',
      title: 'Experimental Constraint Sketcher',
      desc: 'Run an experimental 2D geometric constraint example; results are not independently validated',
      category: 'cad',
      icon: getPaletteIcon('sketcher'),
      action: () => {
        modalSketcher?.classList.add('active');
        renderSketcherCanvas();
        solveSketcher();
      }
    },
    {
      id: 'tool-healer',
      title: 'Experimental Geometry Cleanup',
      desc: 'Run a sample topology cleanup workflow; watertightness and downstream validity are not guaranteed',
      category: 'cad',
      icon: getPaletteIcon('autoHeal'),
      action: () => {
        modalHealer?.classList.add('active');
      }
    },
    {
      id: 'tool-cad-diff',
      title: 'Experimental Caller-Input CAD Comparison',
      desc: 'Compare caller-supplied revisions using a centroid heuristic',
      category: 'cad',
      icon: getPaletteIcon('cadDiff'),
      action: () => {
        modalCADDiff?.classList.add('active');
      }
    },
    {
      id: 'tool-sheet-metal',
      title: 'Experimental Sheet Unfolding Example',
      desc: 'Calculate a sample bend allowance; standards conformance and manufacturing suitability are not assessed',
      category: 'cad',
      icon: getPaletteIcon('sheetMetal'),
      action: () => document.getElementById('ribbon-btn-sheet-metal')?.click()
    },
    {
      id: 'tool-gdt',
      title: 'Experimental Tolerance Example',
      desc: 'Calculate sample position and tolerance values; no standards conformance decision is made',
      category: 'cad',
      icon: getPaletteIcon('gdt'),
      action: () => document.getElementById('ribbon-btn-gdt')?.click()
    },
    {
      id: 'tool-drafting',
      title: 'Experimental Sample Drawing',
      desc: 'Generate a sample multi-view drawing; drafting-standard conformance is not evaluated',
      category: 'cad',
      icon: getPaletteIcon('drawing2d'),
      action: () => document.getElementById('ribbon-btn-drafting')?.click()
    },
    {
      id: 'tool-export-step',
      title: 'Export STEP-Format Geometry',
      desc: 'Serialize active solid geometry as STEP-format text; interoperability has not been independently verified',
      category: 'cad',
      icon: getPaletteIcon('step'),
      action: () => document.getElementById('ribbon-btn-step')?.click()
    },
    {
      id: 'tool-nist-props',
      title: 'Experimental Primitive Geometry Metrics',
      desc: 'Compute volume, area, and centroid for the sample primitive; no STEP translation validation is performed',
      category: 'cad',
      icon: getPaletteIcon('gdt'),
      action: () => document.getElementById('ribbon-btn-nist-props')?.click()
    },
    {
      id: 'view-quad-layout',
      title: 'Toggle 4-View Engineering Quad Layout',
      desc: 'Display Top, Front, Right Orthogonal and Isometric viewports simultaneously',
      category: 'cad',
      icon: getPaletteIcon('assembly'),
      action: () => document.getElementById('ribbon-btn-quad-view')?.click()
    },

    // CAE / FEA / CFD
    {
      id: 'tool-mesher',
      title: 'Experimental Tetrahedral Mesh Example',
      desc: 'Generate a sample quadratic tetrahedral mesh; mesh quality is not independently validated',
      category: 'cae',
      icon: getPaletteIcon('mesher'),
      action: () => document.getElementById('ribbon-btn-mesher')?.click()
    },
    {
      id: 'tool-fvm-cfd',
      title: 'Experimental CFD Example',
      desc: 'Run a small fluid-flow example; independent validation is unavailable',
      category: 'cae',
      icon: getPaletteIcon('cfd'),
      action: () => document.getElementById('ribbon-btn-fvm-cfd')?.click()
    },
    {
      id: 'tool-sparse-cholesky',
      title: 'Experimental Sparse Direct Solver',
      desc: 'Legacy sparse Cholesky example using nested-dissection ordering',
      category: 'cae',
      icon: getPaletteIcon('bolt'),
      action: async () => {
        window.omniSetSolverProgress('Experimental sparse Cholesky example running...', 45);
        const jobId = 'sparse-cholesky-' + Date.now();
        window.OmniJobMonitor.startJob(jobId, 'Sparse Cholesky');
        const N = 40;
        const triplets = [];
        const b = [];
        for (let i = 0; i < N; i++) {
          triplets.push([i, i, 2.0]);
          if (i > 0) triplets.push([i, i - 1, -1.0]);
          if (i < N - 1) triplets.push([i, i + 1, -1.0]);
          b.push(1.0);
        }
        const result = await window.omniEngAPI?.solveWasmSparseMultifrontal?.({ N, triplets, b });
        if (!result?.success) {
          window.OmniJobMonitor.endJob(jobId);
          window.omniSetSolverProgress('Sparse calculation unavailable', 100, false);
          addAiMessage('[Experimental sparse solver] No result was returned.');
          return;
        }
        window.OmniJobMonitor.updateProgress(100, 'Sparse Cholesky completed');
        window.OmniJobMonitor.endJob(jobId);
        window.omniSetSolverProgress(`Experimental sparse solve completed for N=${result.N}`, 100, true);
        addAiMessage(
          `[Experimental sparse solver] N=${result.N}, elapsed=${result.totalTimeMs?.toFixed(1) ?? '0.0'} ms, relative residual=${result.relativeResidual?.toExponential(2) ?? '0'}, ordering=${result.orderingMethod || 'nested-dissection'}. This is an internal smoke example, not performance qualification.`
        );
      }
    },
    {
      id: 'tool-gpu-pcg',
      title: 'Experimental CPU PCG Example',
      desc: 'Run a CPU implementation of preconditioned conjugate gradients; GPU acceleration is not implemented',
      category: 'cae',
      icon: getPaletteIcon('gear'),
      action: async () => {
        window.omniSetSolverProgress('Running experimental CPU PCG example...', 60);
        const jobId = 'cpu-pcg-' + Date.now();
        window.OmniJobMonitor.startJob(jobId, 'CPU PCG');
        const N = 30;
        const rowPtr = [0];
        const colIndices = [];
        const values = [];
        const b = [];
        for (let i = 0; i < N; i++) {
          if (i > 0) {
            colIndices.push(i - 1);
            values.push(-1.0);
          }
          colIndices.push(i);
          values.push(2.0);
          if (i < N - 1) {
            colIndices.push(i + 1);
            values.push(-1.0);
          }
          rowPtr.push(colIndices.length);
          b.push(1.0);
        }
        const res = await window.omniEngAPI?.solveGpuParallelPCG?.({
          csr: { N, rowPtr, colIndices, values },
          b
        });
        if (!res || !Number.isFinite(res.relativeResidual)) {
          window.OmniJobMonitor.endJob(jobId);
          window.omniSetSolverProgress('PCG result unavailable', 100, false);
          addAiMessage('[Experimental PCG] No result was returned.');
          return;
        }
        window.OmniJobMonitor.updateProgress(100, 'CPU PCG completed');
        window.OmniJobMonitor.endJob(jobId);
        window.omniSetSolverProgress('Experimental CPU PCG result returned', 100, Boolean(res.converged));
        addAiMessage(
          `[Experimental PCG] N=${res.solution?.length ?? 30}, iterations=${res.iterations}, relative residual=${res.relativeResidual.toExponential(2)}, backend=${res.hardwareAcceleration || res.backend || 'cpu'}. No GPU speedup or solver qualification is established.`
        );
      }
    },

    // Legacy aerospace examples
    {
      id: 'tool-nasa-rocket',
      title: 'Two-Stage Launch Vehicle CAD',
      desc: 'View parametric launch vehicle CAD geometry with no sourced dimensions or validated design data',
      category: 'cae',
      icon: getPaletteIcon('rocket'),
      action: () => {
        switchStudio('aerospace');
        viewport3D.renderNasaSpaceRocket3D('full_stack', ensureSpaceshipMissionStudio()?.getRenderOptions?.() || {});
        renderAerospaceInspector();
      }
    },
    {
      id: 'tool-nasa-engine',
      title: 'Regenerative Rocket Engine CAD',
      desc: 'View a parametric staged-combustion engine scene; configuration and performance data are not verified',
      category: 'cae',
      icon: getPaletteIcon('spaceEngine'),
      action: () => {
        switchStudio('aerospace');
        viewport3D.renderNasaSpaceRocket3D('engine_macro', ensureSpaceshipMissionStudio()?.getRenderOptions?.() || {});
        renderAerospaceInspector();
      }
    },
    {
      id: 'tool-nasa-wbs',
      title: 'Aerospace Subsystem Data Availability',
      desc: 'Check whether source-verified aerospace subsystem records are available',
      category: 'compliance',
      icon: getPaletteIcon('rocket'),
      action: () => openNasaWbsModal()
    },
    {
      id: 'tool-nasa-tour',
      title: 'Aerospace Assembly Tour',
      desc: 'Guided visual walkthrough of parametric aerospace geometry and unvalidated callouts',
      category: 'cae',
      icon: getPaletteIcon('play'),
      action: () => {
        switchStudio('aerospace');
        const rails = window.storytellingRails || window.omniStorytelling;
        rails?.loadStagePreset('nasa_rocket');
      }
    },

    // Optics
    {
      id: 'tool-dls-opt',
      title: 'Experimental Optical Merit Optimizer',
      desc: 'Experimental damped least-squares workflow; independent validation is unavailable',
      category: 'optics',
      icon: getPaletteIcon('dlsOpt'),
      action: () => {
        modalDLS?.classList.add('active');
        plotDLSConvergence();
      }
    },
    {
      id: 'tool-optical-inspector',
      title: 'Experimental Optical Inspector',
      desc: 'Open the caller-input optical inspector; experimental results are not independently validated',
      category: 'optics',
      icon: getPaletteIcon('optics'),
      action: () => {
        modalOpticalInspector?.classList.add('active');
        runOpticalInspection();
      }
    },

    // EDA / Silicon
    {
      id: 'tool-verilog',
      title: 'Experimental Verilog Subset Inspector',
      desc: 'Inspect a limited Boolean assignment subset; no frequency or timing-slack result is calculated',
      category: 'eda',
      icon: getPaletteIcon('verilog'),
      action: () => document.getElementById('ribbon-btn-verilog')?.click()
    },
    {
      id: 'tool-spice-scope',
      title: 'Experimental RC Circuit Example',
      desc: 'Display the bundled RC transient example; this is not a general circuit solver',
      category: 'eda',
      icon: getPaletteIcon('oscilloscope'),
      action: () => {
        modalSpiceOscilloscope?.classList.add('active');
        runSpiceOscilloscope();
      }
    },
    {
      id: 'tool-export-gerber',
      title: 'Experimental Gerber Export',
      desc: 'Export explicitly supplied board geometry; manufacturing compatibility is not independently verified',
      category: 'eda',
      icon: getPaletteIcon('gerber'),
      action: () => document.getElementById('ribbon-btn-gerber')?.click()
    },
    {
      id: 'tool-pdn-ir',
      title: 'PDN Analysis Availability',
      desc: 'No sourced power-grid model or independently reviewed IR-drop workflow is configured',
      category: 'eda',
      icon: getPaletteIcon('bolt'),
      action: () =>
        addAiMessage(
          '[Experimental EDA] Power-grid IR-drop analysis is unavailable; no voltage-drop or electromigration result was calculated.'
        )
    },

    // Evidence and project tools
    {
      id: 'tool-asme-viii',
      title: 'Experimental Stress Screen',
      desc: 'Open the experimental stress-line screen; no ASME code assessment or certification evidence is available',
      category: 'compliance',
      icon: getPaletteIcon('asme'),
      action: () => {
        modalASME?.classList.add('active');
        evaluateAndRenderASME();
      }
    },
    {
      id: 'tool-ebom',
      title: 'Experimental eBOM Roll-Up',
      desc: 'Calculate a pasted hierarchy; mass and cost remain caller-supplied and unreviewed',
      category: 'compliance',
      icon: getPaletteIcon('ebom'),
      action: () => modalEBOM?.classList.add('active')
    },
    {
      id: 'tool-fmi',
      title: 'Experimental Co-Simulation Example',
      desc: 'Run an illustrative multi-component simulation; FMI conformance and engineering validation are not established',
      category: 'compliance',
      icon: getPaletteIcon('fmi'),
      action: () => document.getElementById('ribbon-btn-fmi')?.click()
    },
    {
      id: 'tool-audit-report',
      title: 'Experimental Evidence Report',
      desc: 'Summarize supplied inputs and outputs with experimental maturity status',
      category: 'compliance',
      icon: getPaletteIcon('auditReport'),
      action: () => document.getElementById('ribbon-btn-report')?.click()
    },

    // Security, Storage & Workstation Usability
    {
      id: 'tool-vault-encrypt',
      title: 'Export Encrypted Session Snapshot',
      desc: 'Download the current parameter snapshot as password-protected data',
      category: 'compliance',
      icon: getPaletteIcon('bolt'),
      action: () => executeVaultSaveProject()
    },
    {
      id: 'tool-vault-verify',
      title: 'Verify Encrypted Session Snapshot',
      desc: 'Select an encrypted snapshot and authenticate it with its password',
      category: 'compliance',
      icon: getPaletteIcon('auditReport'),
      action: () => executeVaultVerifyProject()
    },
    {
      id: 'tool-keymap-catia',
      title: 'Keymap Profile: CATIA V5',
      desc: 'Switch workstation shortcut bindings to Dassault Systèmes CATIA V5',
      category: 'cad',
      icon: getPaletteIcon('gear'),
      action: () => setKeymapProfile('CATIA_V5')
    },
    {
      id: 'tool-keymap-nx',
      title: 'Keymap Profile: Siemens NX',
      desc: 'Switch workstation shortcut bindings to Siemens NX / Unigraphics',
      category: 'cad',
      icon: getPaletteIcon('gear'),
      action: () => setKeymapProfile('SIEMENS_NX')
    },
    {
      id: 'tool-keymap-solidworks',
      title: 'Keymap Profile: SolidWorks',
      desc: 'Switch workstation shortcut bindings to Dassault SolidWorks',
      category: 'cad',
      icon: getPaletteIcon('gear'),
      action: () => setKeymapProfile('SOLIDWORKS')
    },
    {
      id: 'tool-keymap-blender',
      title: 'Keymap Profile: Blender',
      desc: 'Switch workstation shortcut bindings to Blender 4.x navigation',
      category: 'cad',
      icon: getPaletteIcon('gear'),
      action: () => setKeymapProfile('BLENDER')
    },
    {
      id: 'tool-keymap-omnieng',
      title: 'Keymap Profile: OmniEng Default',
      desc: 'Reset workstation shortcut bindings to OmniEng Standard',
      category: 'cad',
      icon: getPaletteIcon('gear'),
      action: () => setKeymapProfile('OMNIENG_DEFAULT')
    },
    {
      id: 'tool-quad-view',
      title: 'Toggle Quad Viewport (Top/Front/Right/Iso)',
      desc: 'Switch 3D viewport between single perspective and synchronized 4-camera split',
      category: 'cad',
      icon: getPaletteIcon('drawing2d'),
      action: () => {
        if (state.activeViewMode !== '3d') setViewMode('3d', false);
        const isQuad = window.viewport3D?.toggleQuadView();
        addAiMessage(
          `[Workstation Viewport] Quad Viewport: <strong>${isQuad ? 'ACTIVE' : 'INACTIVE'}</strong> (Top, Front, Right, Isometric)`
        );
      }
    },
    {
      id: 'tool-spacemouse',
      title: 'Pair 3Dconnexion SpaceMouse (WebHID)',
      desc: 'Connect 6-DOF hardware controller for fluid simultaneous 3D pan, orbit, and zoom',
      category: 'cad',
      icon: getPaletteIcon('gear'),
      action: async () => {
        if (window.spaceMouseController) {
          try {
            const paired = await window.spaceMouseController.requestDevice();
            addAiMessage(
              `[Hardware] SpaceMouse WebHID controller: <strong>${paired ? 'CONNECTED' : 'DISCONNECTED / CANCELLED'}</strong>`
            );
          } catch (err) {
            addAiMessage(`[Hardware] SpaceMouse WebHID error: ${err?.message || err}`);
          }
        }
      }
    },
    {
      id: 'tool-contact-fea',
      title: 'Unavailable: Experimental Hertz Formula Estimate',
      desc: 'This command has no input form and cannot calculate a contact result',
      category: 'cae',
      icon: getPaletteIcon('fea'),
      action: () => {
        addAiMessage(
          '[Experimental Hertz estimate] No calculation was run. The separate formula route requires contact radius (m), normal load (N), Young’s modulus for both bodies (Pa), and both Poisson ratios (dimensionless). No discrete contact solver or independently reviewed accuracy result is available.'
        );
      }
    },
    {
      id: 'tool-zmx-import',
      title: 'ZMX Parser (UI Input Unavailable)',
      desc: 'The experimental parser has no file picker or text input in this interface',
      category: 'optics',
      icon: getPaletteIcon('optics'),
      action: () => {
        addAiMessage(
          '[Experimental Optics] ZMX parsing is unavailable in this interface because no file or text input is configured. No file was parsed.'
        );
      }
    },
    {
      id: 'tool-vv-diagnostics',
      title: 'Validation Evidence',
      desc: 'Request released validation only when a reviewed validation service is configured',
      category: 'development',
      icon: getPaletteIcon('auditReport'),
      action: async () => {
        window.omniSetSolverProgress('Requesting experimental diagnostics...', 40);
        const jobId = 'gold-benchmarks-' + Date.now();
        window.OmniJobMonitor.startJob(jobId, 'Gold Benchmarks');
        try {
          const res = await window.omniEngAPI?.run100GoldBenchmarks?.();
          window.OmniJobMonitor.endJob(jobId);
          if (!res?.success) {
            window.omniSetSolverProgress('Diagnostics unavailable', 100, false);
            addAiMessage(
              `[Validation Evidence] ${res?.error?.message || 'No released validation service is configured.'}`
            );
            return;
          }
          window.OmniJobMonitor.updateProgress(100, 'Gold Benchmarks completed');
          const summary = res.summary || res;
          window.omniSetSolverProgress('Experimental diagnostics completed', 100, true);
          addAiMessage(
            `[Validation Evidence] ${summary.passed ?? 0} passed; ${summary.unavailable ?? 0} unavailable; ${summary.failed ?? 0} failed. Results are not released until reviewed.`
          );
        } catch (err) {
          window.OmniJobMonitor.endJob(jobId);
          window.omniSetSolverProgress('Diagnostics unavailable', 100, false);
          addAiMessage(`[Validation Evidence] ${err?.message || err || 'Diagnostics request failed.'}`);
        }
      }
    },
    {
      id: 'tool-cad-extrude',
      title: 'Experimental Extrusion Example',
      desc: 'Run the bundled rectangular profile example in millimetres; no active user sketch is read',
      category: 'cad',
      icon: getPaletteIcon('cadExtrude'),
      action: async () => {
        window.omniSetSolverProgress('Running experimental extrusion example...', 50);
        try {
          const res = await window.omniEngAPI?.cadExtrudeProfile?.({
            profile: [
              { x: -25, y: -15 },
              { x: 25, y: -15 },
              { x: 25, y: 15 },
              { x: -25, y: 15 }
            ],
            depth: 25.0,
            draftAngleDeg: 1.5,
            lengthUnit: 'mm'
          });
          if (!res?.success || !Array.isArray(res.triangles)) {
            window.omniSetSolverProgress('Experimental extrusion example unavailable', 100, false);
            addAiMessage('[Experimental CAD] No extrusion result was returned.');
            return;
          }
          if (state.currentStudio !== 'universal_cad') switchStudio('universal_cad');
          if (state.activeViewMode !== '3d') setViewMode('3d', false);
          window.omniSetSolverProgress('Experimental extrusion example returned', 100, true);
          if (window.viewport3D?.renderBRepSolid) {
            window.viewport3D.renderBRepSolid(res.triangles, 'Extruded_Solid');
          }
          addAiMessage(
            `[Experimental CAD] Extrusion example returned ${res.faceCount ?? 'an unreported number of'} faces and volume ${res.volume ?? 'not reported'} mm³. Topology has not been independently validated.`
          );
        } catch (err) {
          window.omniSetSolverProgress('Experimental extrusion example failed', 100, false);
          addAiMessage(`[Experimental CAD] Extrusion example failed: ${err?.message || err}`);
        }
      }
    },
    {
      id: 'tool-cad-revolve',
      title: 'Experimental Revolve Example',
      desc: 'Revolve a bundled sample profile in millimetres; no active user sketch is read',
      category: 'cad',
      icon: getPaletteIcon('cadRevolve'),
      action: async () => {
        window.omniSetSolverProgress('Generating 360° Revolved Solid...', 50);
        try {
          const res = await window.omniEngAPI?.cadRevolveProfile?.({
            profile: [
              { x: 10, y: 0 },
              { x: 25, y: 5 },
              { x: 20, y: 30 },
              { x: 8, y: 35 }
            ],
            segments: 32,
            angleDeg: 360,
            axis: 'Y',
            lengthUnit: 'mm'
          });
          if (!res?.success || !Array.isArray(res.triangles)) {
            window.omniSetSolverProgress('Experimental revolve example unavailable', 100, false);
            addAiMessage('[Experimental CAD] No revolve result was returned.');
            return;
          }
          if (state.currentStudio !== 'universal_cad') switchStudio('universal_cad');
          if (state.activeViewMode !== '3d') setViewMode('3d', false);
          window.omniSetSolverProgress('Experimental revolve example returned', 100, true);
          if (window.viewport3D?.renderBRepSolid) {
            window.viewport3D.renderBRepSolid(res.triangles, 'Revolved_Solid');
          }
          addAiMessage(
            `[Experimental CAD] Revolve example returned ${res.faceCount} faces for visualization. Volume and topology validity were not assessed.`
          );
        } catch (err) {
          window.omniSetSolverProgress('Experimental revolve example failed', 100, false);
          addAiMessage(`[Experimental CAD] Revolve example failed: ${err?.message || err}`);
        }
      }
    },
    {
      id: 'tool-cad-shell',
      title: 'Experimental Thin-Wall Shell Example',
      desc: 'Shell a bundled box example with explicit millimetre dimensions; no active user model is read',
      category: 'cad',
      icon: getPaletteIcon('cadShell'),
      action: async () => {
        window.omniSetSolverProgress('Computing Thin-Wall Shell Offset...', 50);
        try {
          const res = await window.omniEngAPI?.cadShellBody?.({
            width: 60.0,
            height: 40.0,
            depth: 80.0,
            wallThickness: 2.0,
            openFaceIndex: 5,
            lengthUnit: 'mm'
          });
          if (!res?.success || !Array.isArray(res.triangles)) {
            window.omniSetSolverProgress('Experimental shell example unavailable', 100, false);
            addAiMessage('[Experimental CAD] No shell result was returned.');
            return;
          }
          if (state.currentStudio !== 'universal_cad') switchStudio('universal_cad');
          if (state.activeViewMode !== '3d') setViewMode('3d', false);
          window.omniSetSolverProgress('Experimental shell example returned', 100, true);
          if (window.viewport3D?.renderBRepSolid) {
            window.viewport3D.renderBRepSolid(res.triangles, 'Shelled_Body');
          }
          addAiMessage(
            `[Experimental CAD] Shell example returned ${res.faceCount} faces with a requested wall thickness of ${res.wallThickness} mm. Wall uniformity and topology validity were not assessed.`
          );
        } catch (err) {
          window.omniSetSolverProgress('Experimental shell example failed', 100, false);
          addAiMessage(`[Experimental CAD] Shell example failed: ${err?.message || err}`);
        }
      }
    },
    {
      id: 'tool-cam-gcode',
      title: 'Experimental Toolpath Example',
      desc: 'Generate illustrative path and G-code text; no machine-specific postprocessor or NC validation is provided',
      category: 'cad',
      icon: getPaletteIcon('camGcode'),
      action: async () => {
        if (state.currentStudio !== 'universal_cad') switchStudio('universal_cad');
        if (state.activeViewMode !== '3d') setViewMode('3d', false);
        const { request, reason } = getExplicitCamRequest();
        if (!request) {
          window.omniSetSolverProgress('CAM example needs explicit inputs', 100, false);
          document.getElementById('cam-bound-min-x')?.scrollIntoView?.({ block: 'center' });
          document.getElementById('cam-bound-min-x')?.focus?.();
          addAiMessage(`[Experimental toolpath] ${reason} Enter them in the CAM panel first.`);
          return;
        }
        window.omniSetSolverProgress('Generating experimental toolpath from supplied inputs...', 50);
        try {
          const res = await window.omniEngAPI?.camGenerateToolpath?.(request);
          const layers = Array.isArray(res?.toolpath?.layers)
            ? res.toolpath.layers
            : Array.isArray(res?.layers)
              ? res.layers
              : null;
          if (!res?.success || !layers || typeof res.gcode !== 'string') {
            window.omniSetSolverProgress('Experimental toolpath unavailable', 100, false);
            addAiMessage('[Experimental toolpath] No result was returned.');
            return;
          }
          if (state.activeViewMode !== '3d') setViewMode('3d', false);
          window.omniSetSolverProgress('Experimental toolpath example returned', 100, true);
          if (window.viewport3D?.renderToolpath3D) {
            window.viewport3D.renderToolpath3D(layers);
          }
          addAiMessage(
            `[Experimental toolpath] Returned ${layers.length} illustrative layers and ${res.totalGcodeLines} G-code text lines; estimated time ${res.machiningTimeMin} min. The output is not machine-validated and is not ready for machining.`
          );
        } catch (err) {
          window.omniSetSolverProgress('Experimental toolpath failed', 100, false);
          addAiMessage(`[Experimental toolpath] Failed: ${err?.message || err}`);
        }
      }
    },
    {
      id: 'tool-cae-nonlinear',
      title: 'Experimental Cantilever Formula Example',
      desc: 'Bundled beam estimate uses mm, MPa, and N; it is not finite-element analysis and does not read a user model',
      category: 'cae',
      icon: getPaletteIcon('fea'),
      action: async () => {
        window.omniSetSolverProgress('Calculating experimental cantilever formula example...', 50);
        try {
          const res = await window.omniEngAPI?.caeNonlinearLargeDeflection?.({
            length: 100.0,
            width: 20.0,
            height: 5.0,
            E: 200000.0,
            P: 25.0,
            lengthUnit: 'mm',
            modulusUnit: 'MPa',
            forceUnit: 'N'
          });
          if (!res?.success || !Number.isFinite(res.formulaAdjustedTipDeflectionMm)) {
            window.omniSetSolverProgress('Experimental cantilever estimate unavailable', 100, false);
            addAiMessage('[Experimental cantilever example] No result was returned.');
            return;
          }
          window.omniSetSolverProgress('Experimental cantilever estimate returned', 100, true);
          addAiMessage(
            `[Experimental cantilever example] Linear estimate=${res.linearTipDeflectionMm} mm; formula-adjusted estimate=${res.formulaAdjustedTipDeflectionMm} mm. No finite-element solve or design assessment was performed.`
          );
        } catch (err) {
          window.omniSetSolverProgress('Experimental cantilever estimate failed', 100, false);
          addAiMessage(`[Experimental cantilever example] Failed: ${err?.message || err}`);
        }
      }
    },
    {
      id: 'tool-eda-pnr',
      title: 'Experimental Placement and Routing Example',
      desc: 'Place Sky130 standard cells in rows and route Manhattan interconnects; no foundry DRC signoff is performed',
      category: 'eda',
      icon: getPaletteIcon('circuit'),
      action: async () => {
        window.omniSetSolverProgress('Running experimental placement and routing example...', 50);
        try {
          const res = await window.omniEngAPI?.edaPlaceAndRoute?.({
            options: { coreWidth: 120, coreHeight: 80, stdCellHeight: 10 },
            cells: [
              { id: 'U1', width: 8, height: 10 },
              { id: 'U2', width: 10, height: 10 },
              { id: 'U3', width: 6, height: 10 }
            ],
            nets: [
              { name: 'net0', pins: ['U1', 'U2'] },
              { name: 'net1', pins: ['U2', 'U3'] }
            ]
          });
          if (!res?.success || !res.telemetry) {
            window.omniSetSolverProgress('Experimental placement example unavailable', 100, false);
            addAiMessage('[Experimental EDA] No placement or routing example was returned.');
            return;
          }
          window.omniSetSolverProgress('Experimental placement example returned', 100, true);
          addAiMessage(
            `[Experimental EDA] Placed ${res.cellsPlacedCount} Sky130 standard cells and routed ${res.netsRoutedCount} Manhattan nets with ${res.telemetry.totalViaCount} interconnect vias. No DRC or foundry signoff was run.`
          );
        } catch (err) {
          window.omniSetSolverProgress('Experimental placement example failed', 100, false);
          addAiMessage(`[Experimental EDA] Placement example failed: ${err?.message || err}`);
        }
      }
    },
    {
      id: 'tool-plant-nrtl',
      title: 'NRTL Activity Coefficient Calculator',
      desc: 'Open Oil & Gas NRTL non-ideal mixture calculator for explicit binary mixture inputs',
      category: 'plant',
      icon: getPaletteIcon('studioPlant'),
      action: () => {
        switchStudio('oilgas');
        const card = document.getElementById('nrtl-activity-card');
        card?.scrollIntoView?.({ block: 'center' });
        const x1El = document.getElementById('nrtl-x1');
        x1El?.focus?.();
        if (x1El?.value && document.getElementById('nrtl-temp-k')?.value) {
          document.getElementById('btn-run-nrtl')?.click();
        } else {
          addAiMessage(
            '[Plant Thermodynamics] Opened Experimental NRTL Activity Calculator in Oil & Gas Studio. Supply binary mixture inputs or click "Load Binary Example".'
          );
        }
      }
    },
    {
      id: 'pid-studio',
      title: 'Generate P&ID',
      desc: 'Generate an experimental oil & gas P&ID drawing with schedule and validation tables',
      category: 'plant',
      icon: getPaletteIcon('piping'),
      action: () => {
        btnOpenPidStudio?.click();
      }
    },
    {
      id: 'open-industrial-probes',
      title: 'Open Industrial Solver Probes',
      desc: 'Open 35+ direct diagnostic engineering probes (FEM, CFD, Robotics, LQR/MPC, Optics, Plant, HPC)',
      category: 'all',
      icon: getPaletteIcon('circuit'),
      action: () => {
        const probes = document.getElementById('industrial-capability-probes');
        if (probes) {
          const isOpen = probes.classList.toggle('is-open');
          document.getElementById('btn-toggle-industrial-probes')?.classList?.toggle('active', isOpen);
        }
      }
    }
  ];

  function openCommandPalette() {
    if (!commandPaletteModal) return;
    try {
      commandPaletteModal._previousFocusedElement = document.activeElement;
    } catch (_) {}
    commandPaletteModal.classList.add('active');
    if (paletteInput) {
      paletteInput.value = '';
      paletteInput.focus();
    }
    selectedPaletteIndex = 0;
    renderPaletteResults();
  }

  function closeCommandPalette() {
    closeModalOverlay(commandPaletteModal);
  }

  function renderPaletteResults() {
    if (!paletteResults) return;
    const query = (paletteInput?.value || '').trim().toLowerCase();
    const filtered = COMMAND_CATALOG.filter((cmd) => {
      const matchCat = currentPaletteFilter === 'all' || cmd.category === currentPaletteFilter;
      const matchQuery =
        !query ||
        cmd.title.toLowerCase().includes(query) ||
        cmd.desc.toLowerCase().includes(query) ||
        cmd.id.toLowerCase().includes(query);
      return matchCat && matchQuery;
    });

    if (filtered.length === 0) {
      const emptyState = document.createElement('div');
      emptyState.style.cssText = 'text-align:center;padding:24px 12px;color:var(--fg-3, #64748b);font-size:13px;';
      emptyState.textContent = `No matching engineering commands or engines found for "${query}"`;
      paletteResults.replaceChildren(emptyState);
      return;
    }

    selectedPaletteIndex = Math.max(0, Math.min(selectedPaletteIndex, filtered.length - 1));

    const items = filtered.map((cmd, idx) =>
      window.OmniCommandPaletteView.createCommandPaletteItem(document, cmd, idx, idx === selectedPaletteIndex)
    );
    paletteResults.replaceChildren(...items);
    if (window.OmniIcons) window.OmniIcons.hydrateAll(paletteResults);

    // Attach click listeners to rows
    items.forEach((item, idx) => {
      item.addEventListener('click', () => {
        closeCommandPalette();
        filtered[idx].action();
      });
    });
  }

  if (paletteInput) {
    paletteInput.addEventListener('input', () => {
      selectedPaletteIndex = 0;
      renderPaletteResults();
    });

    paletteInput.addEventListener('keydown', (e) => {
      const query = (paletteInput.value || '').trim().toLowerCase();
      const filtered = COMMAND_CATALOG.filter((cmd) => {
        const matchCat = currentPaletteFilter === 'all' || cmd.category === currentPaletteFilter;
        const matchQuery =
          !query ||
          cmd.title.toLowerCase().includes(query) ||
          cmd.desc.toLowerCase().includes(query) ||
          cmd.id.toLowerCase().includes(query);
        return matchCat && matchQuery;
      });

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        selectedPaletteIndex = (selectedPaletteIndex + 1) % Math.max(1, filtered.length);
        renderPaletteResults();
        ensureVisiblePaletteItem();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        selectedPaletteIndex = (selectedPaletteIndex - 1 + filtered.length) % Math.max(1, filtered.length);
        renderPaletteResults();
        ensureVisiblePaletteItem();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (filtered[selectedPaletteIndex]) {
          closeCommandPalette();
          filtered[selectedPaletteIndex].action();
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeCommandPalette();
      }
    });
  }

  function ensureVisiblePaletteItem() {
    const selectedEl = paletteResults?.querySelector('.command-item.selected');
    if (selectedEl && paletteResults) {
      selectedEl.scrollIntoView({ block: 'nearest' });
    }
  }

  paletteFilterChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      paletteFilterChips.forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      currentPaletteFilter = chip.getAttribute('data-category') || 'all';
      selectedPaletteIndex = 0;
      renderPaletteResults();
    });
  });

  if (btnOpenPalette) {
    btnOpenPalette.addEventListener('click', openCommandPalette);
  }
  if (btnClosePalette) {
    btnClosePalette.addEventListener('click', closeCommandPalette);
  }

  // Global Keyboard Shortcut: Ctrl+K or Cmd+K
  window.addEventListener('keydown', (e) => {
    // FIP-18 (one owner per chord): if an earlier-registered listener already
    // handled this event, it is final — the keymap listener likewise returns
    // on defaultPrevented, so Ctrl+K toggles exactly once per keypress.
    if (e.defaultPrevented) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (commandPaletteModal?.classList.contains('active')) {
        closeCommandPalette();
      } else {
        openCommandPalette();
      }
    } else if (e.key === 'Escape' && commandPaletteModal?.classList.contains('active')) {
      e.stopPropagation?.();
      closeCommandPalette();
    }
  });

  // --- 5. Floating In-Viewport HUD Toolbar Interaction ---
  const hudToolbar = document.getElementById('viewport-hud-toolbar');
  if (hudToolbar) {
    hudToolbar.querySelectorAll('.hud-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = btn.getAttribute('data-ribbon-target');
        if (targetId) {
          const ribbonBtn = document.getElementById(targetId);
          if (ribbonBtn) ribbonBtn.click();
        }
      });
    });
  }

  // FIP-32 startup consistency check: every [data-ribbon-target] must resolve to an
  // existing element id — a renamed ribbon control otherwise silently kills its HUD
  // button. Warn listing the broken ids; never throw.
  (function verifyDataRibbonTargets() {
    try {
      const broken = [...document.querySelectorAll('[data-ribbon-target]')]
        .map((el) => ({ source: el.id || el.tagName.toLowerCase(), target: el.getAttribute('data-ribbon-target') }))
        .filter((entry) => !entry.target || !document.getElementById(entry.target));
      if (broken.length > 0) {
        console.warn(
          `[OmniEng UI] data-ribbon-target mismatch: ${broken.length} HUD control(s) point at missing ids: ${broken
            .map((b) => `#${b.source} -> ${b.target}`)
            .join(', ')}`
        );
      }
    } catch (_) {
      /* consistency check is best-effort; boot must not depend on it */
    }
  })();

  // --- Presentation Fig 1.0 & Storytelling Ribbon Controls ---
  const btnAnatomyCard = document.getElementById('btn-anatomy-card');
  if (btnAnatomyCard) {
    btnAnatomyCard.addEventListener('click', () => {
      const overlay = document.getElementById('anatomy-card-overlay');
      if (overlay) {
        const isVisible = overlay.style.display !== 'none';
        overlay.style.display = isVisible ? 'none' : 'flex';
        btnAnatomyCard.classList.toggle('active', !isVisible);

        if (!isVisible && window.viewport3D) {
          const telemetryEl = document.getElementById('anatomy-telemetry-badge');
          const footerLeft = document.getElementById('anatomy-footer-left');
          const footerRight = document.getElementById('anatomy-footer-right');

          const angle = window.viewport3D.cameraAngle || { theta: 0.65, phi: 0.85 };
          const azDeg = ((angle.theta * 180) / Math.PI).toFixed(1);
          const elDeg = (((Math.PI / 2 - angle.phi) * 180) / Math.PI).toFixed(1);
          const dist = (window.viewport3D.cameraDistance || 220).toFixed(0);

          if (telemetryEl)
            telemetryEl.textContent = `ILLUSTRATIVE MOTION PREVIEW: EXAMPLE DAMPING=22 N·s/m | EXAMPLE STIFFNESS=140 N/m`;
          if (footerRight) footerRight.textContent = `AZIMUTH: ${azDeg}° • ELEV: ${elDeg}° • DIST: ${dist}mm`;
          if (footerLeft) footerLeft.textContent = `ILLUSTRATIVE SCALE • NO TOLERANCE SPECIFIED • WEBGL 2.0`;
        }
      }
    });
  }
  try {
    const btnCloseAnatomyCard = document.getElementById('btn-close-anatomy-card');
    if (btnCloseAnatomyCard && typeof btnCloseAnatomyCard.addEventListener === 'function') {
      btnCloseAnatomyCard.addEventListener('click', () => {
        try {
          const overlay = document.getElementById('anatomy-card-overlay');
          if (overlay?.style) overlay.style.display = 'none';
          document.getElementById('btn-anatomy-card')?.classList?.remove?.('active');
        } catch (_) {}
      });
    }
  } catch (_) {}

  const btnStorytellingPlay = document.getElementById('btn-storytelling-play');
  if (btnStorytellingPlay) {
    btnStorytellingPlay.addEventListener('click', () => {
      if (!window.omniStorytelling && window.StorytellingRails) {
        window.omniStorytelling = window.StorytellingRails.createController({ viewport3d: window.viewport3D });
        if (window.omniStorytelling?.onStageChange) {
          _registerTourCaptions(window.omniStorytelling);
        }
      }
      if (window.omniStorytelling) {
        const isPlaying = window.omniStorytelling.toggleTour();
        btnStorytellingPlay.classList.toggle('active', isPlaying);
      }
    });
  }

  const btnStorytellingNext = document.getElementById('btn-storytelling-next');
  if (btnStorytellingNext) {
    btnStorytellingNext.addEventListener('click', () => {
      if (!window.omniStorytelling && window.StorytellingRails) {
        window.omniStorytelling = window.StorytellingRails.createController({ viewport3d: window.viewport3D });
        if (window.omniStorytelling?.onStageChange) {
          _registerTourCaptions(window.omniStorytelling);
        }
      }
      if (window.omniStorytelling) {
        window.omniStorytelling.nextStage();
      }
    });
  }

  // --- Floating Viewport HUD Capsule (#viewport-hud-capsule) ---
  const hudCapsule = document.getElementById('viewport-hud-capsule');
  if (hudCapsule) {
    hudCapsule.addEventListener('click', (e) => {
      const btn = e.target.closest('.hud-capsule-btn');
      if (!btn) return;
      const action = btn.getAttribute('data-hud-action');
      if (!action) return;

      switch (action) {
        case 'shaded':
          document.getElementById('ribbon-btn-shaded')?.click();
          break;
        case 'wireframe':
          document.getElementById('ribbon-btn-wire')?.click();
          break;
        case 'xray':
          document.getElementById('ribbon-btn-xray')?.click();
          break;
        case 'fea-stress-map':
          document.getElementById('ribbon-btn-fea')?.click();
          break;
        case 'section-cut':
          document.getElementById('ribbon-btn-clip')?.click();
          break;
        case 'caliper-measure':
          document.getElementById('ribbon-btn-measure')?.click();
          break;
        case 'isometric':
          window.viewport3D?.setCameraPreset('iso');
          break;
        case 'fit-to-view':
          window.viewport3D?.resetCamera();
          break;
      }
    });
  }

  // --- In-Viewport Direct 3D Modeling Gizmos & Sketcher Canvas ---
  try {
    const GizmoClass =
      typeof ViewportGizmos !== 'undefined'
        ? ViewportGizmos
        : typeof require !== 'undefined'
          ? require('./viewport_gizmos').ViewportGizmos
          : null;
    if (GizmoClass) {
      window.omniGizmos = new GizmoClass({
        mode: 'translate',
        onTransformDrag: (data) => {
          if (window.viewport3D && window.viewport3D.updateTransform) {
            window.viewport3D.updateTransform(data);
          }
        }
      });
    }

    const Sketcher3DClass =
      typeof SketcherCanvas3D !== 'undefined'
        ? SketcherCanvas3D
        : typeof require !== 'undefined'
          ? require('./sketcher_canvas_3d').SketcherCanvas3D
          : null;
    if (Sketcher3DClass) {
      window.omniSketcher3D = new Sketcher3DClass({ plane: 'XY' });
    }
  } catch (gizmoErr) {
    console.debug('Gizmos/Sketcher initialization:', gizmoErr.message);
  }

  // --- 6. Collapsible Bottom OmniAI Dock Panel Interaction ---
  const aiCopilotDock = document.getElementById('ai-copilot-dock');
  const btnToggleAiDock = document.getElementById('btn-toggle-ai-dock');

  function toggleAiDock() {
    if (!aiCopilotDock) return;
    const isCollapsed = aiCopilotDock.classList.toggle('collapsed');
    try {
      const expandedValue = isCollapsed ? 'false' : 'true';
      document.getElementById('btn-toggle-ai-dock')?.setAttribute?.('aria-expanded', expandedValue);
      document.getElementById('btn-open-ai-dock')?.setAttribute?.('aria-expanded', expandedValue);
    } catch (_) {}
    if (btnToggleAiDock && window.OmniIcons) {
      const slot = btnToggleAiDock.querySelector('.icon-slot');
      if (slot) {
        slot.setAttribute('data-omni-icon', isCollapsed ? 'chevronUp' : 'chevronDown');
        window.OmniIcons.hydrateAll(btnToggleAiDock);
      }
    }
    // Dispatch window resize event so 3D Viewport expands smoothly to fill full canvas
    setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
    }, 240);
  }

  if (btnToggleAiDock) {
    btnToggleAiDock.addEventListener('click', toggleAiDock);
  }
  const btnOpenAiDock = document.getElementById('btn-open-ai-dock');
  if (btnOpenAiDock) {
    btnOpenAiDock.addEventListener('click', toggleAiDock);
    try {
      btnOpenAiDock.addEventListener?.('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
          e.preventDefault?.();
          toggleAiDock();
        }
      });
    } catch (_) {}
  }

  // --- 7. Modeless Docking Manager Initialization ---
  if (window.DockingManager) {
    const dm = new window.DockingManager();
    window.dockingManager = dm;

    const dockablePanels = [
      { id: 'modal-optical-inspector', slot: 'bottom' },
      { id: 'modal-spice-oscilloscope', slot: 'bottom' },
      { id: 'modal-flowsheet-pfd', slot: 'bottom' },
      { id: 'modal-cad-diff', slot: 'bottom' },
      { id: 'modal-ebom-manager', slot: 'right' },
      { id: 'modal-variational-sketcher', slot: 'left' },
      { id: 'modal-topological-healer', slot: 'bottom' },
      { id: 'modal-dls-optimizer', slot: 'bottom' },
      { id: 'modal-asme-report', slot: 'bottom' },
      { id: 'modal-drafting-sheet', slot: 'bottom' },
      { id: 'modal-design-wizards', slot: 'bottom' },
      { id: 'modal-bode', slot: 'bottom' },
      { id: 'modal-pid-studio', slot: 'bottom' },
      { id: 'modal-report', slot: 'bottom' },
      { id: 'modal-nist-validation', slot: 'bottom' },
      { id: 'modal-nasa-wbs', slot: 'right' },
      { id: 'modal-nasa-spaceship-interior', slot: 'bottom' },
      { id: 'modal-hpc', slot: 'bottom' },
      { id: 'modal-verilog', slot: 'bottom' }
    ];

    dockablePanels.forEach((p) => {
      const el = document.getElementById(p.id);
      if (el) {
        dm.registerPanel(p.id, el, {
          title: el.querySelector('.modal-title')?.textContent?.trim() || p.id,
          preferredSlot: p.slot,
          onOpen: () => el.classList.add('active'),
          onClose: () => el.classList.remove('active')
        });
      }
    });
  }

  // --- 8. CAD Keymap and Shortcut Manager Initialization ---
  if (window.KeymapManager) {
    const km = new window.KeymapManager('OMNIENG_DEFAULT');
    window.keymapManager = km;
    const orientationOrder = ['iso', 'front', 'top', 'right'];
    let orientationCycleIndex = 0;

    const applyGizmoAction = (mode) => {
      activeGizmoMode = mode;
      window.viewport3D?.setGizmoMode?.(mode);
      const gizmoBtn = document.getElementById('btn-tool-gizmo');
      if (gizmoBtn) {
        gizmoBtn.title = `3D Gizmo: ${mode.toUpperCase()}`;
        const label = gizmoBtn.querySelector?.('.v-tool-label');
        if (label) label.textContent = mode.charAt(0).toUpperCase() + mode.slice(1);
      }
      window.viewport3D?.setViewportStats?.(`Transform Gizmo: ${mode.toUpperCase()}`);
    };

    km.onAction('ACTION_FIT_VIEWPORT', () => {
      document.getElementById('ribbon-cam-reset')?.click();
    });
    km.onAction('ACTION_VIEW_ISOMETRIC', () => {
      document.getElementById('ribbon-cam-iso')?.click();
    });
    km.onAction('ACTION_VIEW_SOLID', () => {
      document.getElementById('ribbon-btn-shaded')?.click();
    });
    km.onAction('ACTION_VIEW_WIREFRAME', () => {
      document.getElementById('ribbon-btn-wire')?.click();
    });
    km.onAction('ACTION_VIEW_XRAY', () => {
      document.getElementById('ribbon-btn-xray')?.click();
    });
    km.onAction('ACTION_VIEW_FEA_STRESS', () => {
      document.getElementById('ribbon-btn-fea')?.click();
    });
    km.onAction('ACTION_TOGGLE_SECTION_CLIP', () => {
      document.getElementById('ribbon-btn-clip')?.click();
    });
    km.onAction('ACTION_TOGGLE_CALIPER_MEASURE', () => {
      document.getElementById('ribbon-btn-measure')?.click();
    });
    km.onAction('ACTION_OPEN_COMMAND_PALETTE', () => {
      // FIP-18: Ctrl+K toggles the command palette (open when closed, close when open),
      // matching the direct Ctrl+K listener so neither owner can double-fire.
      if (commandPaletteModal?.classList.contains('active')) {
        closeCommandPalette();
      } else {
        openCommandPalette();
      }
    });
    km.onAction('ACTION_TOGGLE_AI_DOCK', () => {
      toggleAiDock();
    });
    km.onAction('ACTION_SAVE_PROJECT', () => {
      document.getElementById('ribbon-btn-save-project')?.click();
    });
    km.onAction('ACTION_VIEW_FRONT', () => {
      document.getElementById('ribbon-cam-front')?.click();
    });
    km.onAction('ACTION_VIEW_TOP', () => {
      document.getElementById('ribbon-cam-top')?.click();
    });
    km.onAction('ACTION_VIEW_RIGHT', () => {
      window.viewport3D?.setCameraPreset?.('right');
    });
    km.onAction('ACTION_VIEW_CAMERA', () => {
      window.viewport3D?.setCameraPreset?.('iso');
    });
    km.onAction('ACTION_ZOOM_IN', () => {
      const vp = window.viewport3D;
      if (!vp) return;
      if (typeof vp._zoomAtCursor === 'function') {
        vp._zoomAtCursor(-120);
      } else if (Number.isFinite(vp.cameraDistance)) {
        vp.cameraDistance = Math.max(25, vp.cameraDistance * 0.85);
        if (vp.cameraFollower && vp.cameraAngle) {
          vp.cameraFollower.setValue?.(vp.cameraAngle.theta, vp.cameraAngle.phi, vp.cameraDistance);
          vp.cameraFollower.setTarget?.(vp.cameraAngle.theta, vp.cameraAngle.phi, vp.cameraDistance);
        }
        vp.updateCameraPosition?.();
      }
    });
    km.onAction('ACTION_ZOOM_OUT', () => {
      const vp = window.viewport3D;
      if (!vp) return;
      if (typeof vp._zoomAtCursor === 'function') {
        vp._zoomAtCursor(120);
      } else if (Number.isFinite(vp.cameraDistance)) {
        vp.cameraDistance = Math.min(1000, vp.cameraDistance * 1.18);
        if (vp.cameraFollower && vp.cameraAngle) {
          vp.cameraFollower.setValue?.(vp.cameraAngle.theta, vp.cameraAngle.phi, vp.cameraDistance);
          vp.cameraFollower.setTarget?.(vp.cameraAngle.theta, vp.cameraAngle.phi, vp.cameraDistance);
        }
        vp.updateCameraPosition?.();
      }
    });
    km.onAction('ACTION_TOGGLE_PERSP_ORTHO', () => {
      const isOrtho = window.viewport3D?.togglePerspOrtho?.();
      window.viewport3D?.setViewportStats?.(`Projection switched to ${isOrtho ? 'Orthographic' : 'Perspective'}`);
    });
    km.onAction('ACTION_TRANSLATE_SELECTION', () => applyGizmoAction('translate'));
    km.onAction('ACTION_ROTATE_SELECTION', () => applyGizmoAction('rotate'));
    km.onAction('ACTION_SCALE_SELECTION', () => applyGizmoAction('scale'));
    km.onAction('ACTION_TOGGLE_SPEC_TREE', () => {
      const isCompact = isCompactDrawerViewport();
      const isSidebarHidden = isCompact
        ? !document.body.classList.contains('left-drawer-open')
        : document.body.classList.contains('left-collapsed');
      if (isSidebarHidden || activeSidebarTab !== 'tree') {
        activateSidebarTab('tree');
      } else {
        toggleLeftSidebar();
      }
    });
    km.onAction('ACTION_ALIGN_ORTHOGONAL_VIEW', () => {
      const vp = window.viewport3D;
      if (!vp?.setCameraPreset) return;
      const theta = Number.isFinite(vp.cameraAngle?.theta) ? vp.cameraAngle.theta : 0.65;
      const phi = Number.isFinite(vp.cameraAngle?.phi) ? vp.cameraAngle.phi : 0.85;
      let preset = 'front';
      if (phi < Math.PI / 4) preset = 'top';
      else if (Math.abs(Math.sin(theta)) >= Math.abs(Math.cos(theta))) preset = 'right';
      vp.setCameraPreset(preset);
      vp.setViewportStats?.(`Aligned orthogonal view: ${preset.toUpperCase()}`);
    });
    km.onAction('ACTION_OPEN_ORIENTATION_DIALOG', () => {
      orientationCycleIndex = (orientationCycleIndex + 1) % orientationOrder.length;
      const nextView = orientationOrder[orientationCycleIndex];
      window.viewport3D?.setCameraPreset?.(nextView);
      const hud = document.getElementById('viewport-hud-capsule');
      hud?.classList?.add('active');
      window.viewport3D?.setViewportStats?.(`Orientation preset: ${nextView.toUpperCase()}`);
      addAiMessage(`[Viewport] Oriented camera to <strong>${nextView.toUpperCase()}</strong> preset.`);
    });
    km.onAction('ACTION_UNDO', () => {
      document.getElementById('ribbon-btn-undo')?.click();
    });
    km.onAction('ACTION_TOGGLE_QUAD_VIEW', () => {
      window.viewport3D?.toggleQuadView();
    });
    km.onAction('ACTION_REDO', () => {
      document.getElementById('ribbon-btn-redo')?.click();
    });

    window.addEventListener('keydown', (e) => {
      if (e.defaultPrevented) return;
      const activeEl = document.activeElement;
      const targetEl = e.target;
      const activeTag = activeEl?.tagName?.toLowerCase();
      const targetTag = targetEl?.tagName?.toLowerCase();
      if (
        activeTag === 'input' ||
        activeTag === 'textarea' ||
        activeTag === 'select' ||
        activeEl?.isContentEditable === true ||
        targetTag === 'input' ||
        targetTag === 'textarea' ||
        targetTag === 'select' ||
        targetEl?.isContentEditable === true
      ) {
        return;
      }

      if (e.code === 'Space' || e.key === ' ') {
        const interactiveTarget =
          activeTag === 'button' ||
          activeTag === 'a' ||
          targetTag === 'button' ||
          targetTag === 'a' ||
          activeEl?.closest?.('button, a, [role="button"], .studio-btn') ||
          targetEl?.closest?.('button, a, [role="button"], .studio-btn');
        if (interactiveTarget) return;
      }

      const activeModals = document.querySelectorAll?.('.modal-overlay.active');
      if (activeModals && activeModals.length > 0) {
        return;
      }

      // FIP-18 (one owner per chord): an event already handled by an earlier-registered
      // listener is final — KeymapManager must not re-process it (e.g. Ctrl+K is owned
      // by the direct palette listener registered earlier in boot).
      if (e.defaultPrevented) return;

      // P&ID stage double-fire guard: this listener was registered at boot,
      // before the PID studio's lazy keydown handler, so app runs FIRST and
      // a defaultPrevented check cannot help. In stage mode (no
      // .modal-overlay.active, so the guard above does not bail) the PID
      // handler owns fit/iso/measure/undo/redo/digits — suppress dispatch for
      // exactly those colliding actions and return WITHOUT preventDefault so
      // the PID handler still receives the event. Non-colliding global
      // actions (palette Ctrl+K, AI dock Ctrl+J, save Ctrl+S) still dispatch;
      // shell Ctrl+B/Ctrl+I/Escape live in a separate listener and pass
      // through here untouched (they have no KeymapManager binding).
      if (_pidStageOwnsKeys()) {
        const pidComboParts = [];
        if (e.ctrlKey || e.metaKey) pidComboParts.push('Ctrl');
        if (e.altKey) pidComboParts.push('Alt');
        if (e.shiftKey) pidComboParts.push('Shift');
        pidComboParts.push(e.code || e.key);
        const pidStageAction =
          typeof km.getBinding === 'function' ? km.getBinding(pidComboParts.join('+')) : null;
        if (pidStageAction && _PID_STAGE_SUPPRESSED_KEYMAP_ACTIONS.has(pidStageAction)) {
          return;
        }
      }

      const handled = km.handleKeyboardEvent(e) === true;
      if (handled) return;

      if (!e.ctrlKey && !e.metaKey && !e.altKey && state.activeViewMode === '3d' && window.viewport3D) {
        const keyCode = e.code || e.key;
        const vp = window.viewport3D;
        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(keyCode)) {
          e.preventDefault?.();
          if (e.shiftKey && typeof vp.panScreen === 'function') {
            const stepPx = 24;
            if (keyCode === 'ArrowLeft') vp.panScreen(stepPx, 0);
            else if (keyCode === 'ArrowRight') vp.panScreen(-stepPx, 0);
            else if (keyCode === 'ArrowUp') vp.panScreen(0, stepPx);
            else if (keyCode === 'ArrowDown') vp.panScreen(0, -stepPx);
          } else if (vp.cameraAngle && typeof vp.cameraAngle === 'object') {
            const stepRad = Math.PI / 24;
            if (keyCode === 'ArrowLeft') vp.cameraAngle.theta -= stepRad;
            else if (keyCode === 'ArrowRight') vp.cameraAngle.theta += stepRad;
            else if (keyCode === 'ArrowUp') vp.cameraAngle.phi = Math.max(0.1, vp.cameraAngle.phi - stepRad);
            else if (keyCode === 'ArrowDown')
              vp.cameraAngle.phi = Math.min(Math.PI - 0.1, vp.cameraAngle.phi + stepRad);
            if (vp.cameraFollower) {
              vp.cameraFollower.setValue?.(vp.cameraAngle.theta, vp.cameraAngle.phi, vp.cameraDistance);
              vp.cameraFollower.setTarget?.(vp.cameraAngle.theta, vp.cameraAngle.phi, vp.cameraDistance);
            }
            vp.updateCameraPosition?.();
          }
          vp.ensureAnimationLoop?.();
        }
      }
    });
  }

  // --- 9. 3Dconnexion SpaceMouse WebHID Controller Initialization ---
  if (window.SpaceMouseController && window.viewport3D) {
    window.spaceMouseController = new window.SpaceMouseController(window.viewport3D);
  }

  // --- 10. Industrial Workstation Status Bar Handlers (CARD-104 & CARD-105) ---
  const statusKeymapSelector = document.getElementById('status-keymap-selector');
  if (statusKeymapSelector) {
    statusKeymapSelector.addEventListener('change', (e) => {
      const profile = e.target.value;
      if (window.keymapManager) {
        window.keymapManager.setProfile(profile);
      }
      const label = e.target.options[e.target.selectedIndex]?.text || profile;
      addAiMessage(`[Ergonomics] Workstation navigation keymap switched to: ${label}`);
    });
  }

  // --- 11. 3D Viewport Right-Click Engineering Context Menu ---
  const viewportContextMenu = document.getElementById('viewport-context-menu');
  const threeCanvas = document.getElementById('three-canvas');
  let canvasRightMouseDownPos = { x: 0, y: 0 };
  let canvasRightMoved = false;

  if (threeCanvas && viewportContextMenu) {
    // Hydrate icons inside context menu
    if (window.OmniIcons?.hydrateIcons) {
      window.OmniIcons.hydrateIcons();
    }

    threeCanvas.addEventListener('mousedown', (e) => {
      if (e.button === 2) {
        canvasRightMouseDownPos = { x: e.clientX, y: e.clientY };
        canvasRightMoved = false;
      }
    });

    threeCanvas.addEventListener('mousemove', (e) => {
      if (e.buttons === 2) {
        const dx = Math.abs(e.clientX - canvasRightMouseDownPos.x);
        const dy = Math.abs(e.clientY - canvasRightMouseDownPos.y);
        if (dx > 4 || dy > 4) {
          canvasRightMoved = true;
          viewportContextMenu.style.display = 'none';
        }
      }
    });

    threeCanvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (!canvasRightMoved) {
        viewportContextMenu.style.visibility = 'hidden';
        viewportContextMenu.style.display = 'block';
        const menuW = viewportContextMenu.offsetWidth || 240;
        const menuH = viewportContextMenu.offsetHeight || 340;
        const railRight = document.querySelector('.activity-rail')?.getBoundingClientRect().right || 48;
        const minLeft = Math.max(8, Math.round(railRight + 4));
        const maxLeft = Math.max(minLeft, window.innerWidth - menuW - 8);
        const minTop = 42;
        const maxTop = Math.max(minTop, window.innerHeight - menuH - 34);
        const x = Math.min(Math.max(e.clientX, minLeft), maxLeft);
        const y = Math.min(Math.max(e.clientY, minTop), maxTop);
        viewportContextMenu.style.left = `${x}px`;
        viewportContextMenu.style.top = `${y}px`;
        viewportContextMenu.style.visibility = 'visible';
      }
      canvasRightMoved = false;
    });

    // Close context menu on outside click
    window.addEventListener('click', (e) => {
      if (!viewportContextMenu.contains(e.target)) {
        viewportContextMenu.style.display = 'none';
      }
    });

    // Close context menu on Escape key
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (viewportContextMenu && viewportContextMenu.style.display !== 'none') {
          viewportContextMenu.style.display = 'none';
        }
      }
    });
  }

  // Universal modal dismissal (app-level, not canvas-scoped): the topmost
  // active modal closes on Escape and on backdrop click. Escape is skipped
  // while the user is typing in a text field (the escape-while-typing guard,
  // matching the KeymapManager precedent). Ribbon openers that carry a
  // pressed/active state are synced so the button never stays visually
  // pressed after a universal close.
  const MODAL_RIBBON_PRESSED_SYNC = {
    'modal-pid-studio': 'ribbon-btn-pid'
  };
  const TYPING_TARGET_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

  function isTypingTarget(target) {
    if (!target || !target.tagName) return false;
    if (TYPING_TARGET_TAGS.has(target.tagName)) return true;
    if (target.isContentEditable === true) return true;
    return false;
  }

  function syncRibbonPressedState(modalId) {
    const ribbonBtnId = MODAL_RIBBON_PRESSED_SYNC[modalId];
    if (!ribbonBtnId) return;
    const ribbonBtn = document.getElementById(ribbonBtnId);
    if (ribbonBtn && ribbonBtn.classList) {
      ribbonBtn.classList.remove('active', 'pressed');
    }
  }

  function ensureModalDialogSemantics(modal) {
    if (!modal || typeof modal.setAttribute !== 'function') return;
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    const titleEl = typeof modal.querySelector === 'function' ? modal.querySelector('.modal-title') : null;
    if (titleEl) {
      if (!titleEl.id && modal.id) titleEl.id = `${modal.id}-title`;
      if (titleEl.id) modal.setAttribute('aria-labelledby', titleEl.id);
    }
  }

  function getFocusableInside(container) {
    if (!container || typeof container.querySelectorAll !== 'function') return [];
    const selector =
      'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return Array.from(container.querySelectorAll(selector)).filter((el) => {
      if (el.hidden) return false;
      if (el.offsetParent === null && el.style?.display === 'none') return false;
      try {
        if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) return false;
      } catch (_) {}
      return true;
    });
  }

  function onModalActivated(modal) {
    if (!modal) return;
    ensureModalDialogSemantics(modal);
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    if (active && (typeof modal.contains !== 'function' || !modal.contains(active))) {
      modal._previousFocusedElement = active;
    }
    const focusables = getFocusableInside(modal);
    let focusTarget = focusables[0] || null;
    try {
      const fieldTarget = focusables.find((el) => {
        const tag = String(el?.tagName || '').toUpperCase();
        return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
      });
      if (fieldTarget) focusTarget = fieldTarget;
    } catch (_) {}
    if (focusTarget && typeof focusTarget.focus === 'function') {
      if (!active || typeof modal.contains !== 'function' || !modal.contains(active)) {
        focusTarget.focus();
      }
    }
  }

  if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
    document.querySelectorAll('.modal-overlay').forEach((modal) => ensureModalDialogSemantics(modal));
    if (typeof MutationObserver === 'function' && document.body) {
      const modalObserver = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (
            m.type === 'attributes' &&
            m.attributeName === 'class' &&
            m.target?.classList?.contains('modal-overlay') &&
            m.target?.classList?.contains('active')
          ) {
            onModalActivated(m.target);
          }
        }
      });
      modalObserver.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
    }
  }

  function closeModalOverlay(topModal) {
    if (!topModal || !topModal.classList) return;
    if (topModal.id === 'modal-pid-studio') {
      pidStudioInstance?.cancelActiveOperations?.();
    } else if (topModal.id === 'modal-variational-sketcher') {
      sketcherState.isPanning = false;
      sketcherState.draggedPointId = null;
    }
    topModal.classList.remove('active');
    if (topModal.id === 'modal-pid-studio' && typeof _isPidViewActive === 'function' && _isPidViewActive()) {
      try {
        _attachPidStudioToStage();
      } catch (_) {}
    }
    syncRibbonPressedState(topModal.id);
    if (window.dockingManager && topModal.dataset?.docked === 'true') {
      window.dockingManager.closePanel(topModal.id);
    }
    const prevFocus = topModal._previousFocusedElement;
    topModal._previousFocusedElement = null;
    if (prevFocus && typeof prevFocus.focus === 'function' && prevFocus.isConnected !== false) {
      try {
        prevFocus.focus();
      } catch (_) {}
    }
  }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      try {
        const anatomyOverlay = document.getElementById('anatomy-card-overlay');
        if (anatomyOverlay?.style?.display === 'flex') {
          anatomyOverlay.style.display = 'none';
          document.getElementById('btn-anatomy-card')?.classList?.remove('active');
          return;
        }
      } catch (_) {}
    }
    const activeModals = Array.from(document.querySelectorAll('.modal-overlay.active'));
    if (activeModals.length === 0) return;
    const topModal = activeModals[activeModals.length - 1];

    if (e.key === 'Tab') {
      const focusables = getFocusableInside(topModal);
      if (focusables.length > 0) {
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        const activeOutsideTopModal =
          typeof topModal.contains === 'function' && !topModal.contains(active);
        if (e.shiftKey && (active === first || activeOutsideTopModal)) {
          e.preventDefault();
          if (typeof last.focus === 'function') last.focus();
        } else if (!e.shiftKey && (active === last || activeOutsideTopModal)) {
          e.preventDefault();
          if (typeof first.focus === 'function') first.focus();
        }
      }
      return;
    }

    if (e.key !== 'Escape') return;
    const insideTopModal =
      topModal && typeof topModal.contains === 'function' ? topModal.contains(e.target) : false;
    if (isTypingTarget(e.target) && !insideTopModal) return;
    if (
      topModal?.id === 'modal-pid-studio' &&
      pidStudioInstance &&
      typeof pidStudioInstance.hasEscapeDismissableState === 'function' &&
      pidStudioInstance.hasEscapeDismissableState()
    ) {
      return;
    }
    closeModalOverlay(topModal);
  });

  document.addEventListener('click', (e) => {
    if (
      e.target &&
      e.target.classList &&
      e.target.classList.contains('modal-overlay') &&
      e.target.classList.contains('active')
    ) {
      closeModalOverlay(e.target);
    }
  });

  // Specialist tools popover auto-dismissal & fallback trigger
  const toolsMenuEl = document.getElementById('tools-menu');
  const btnToolsMenu = document.getElementById('btn-tools-menu');
  if (btnToolsMenu && toolsMenuEl) {
    btnToolsMenu.addEventListener('click', (e) => {
      try {
        if (typeof toolsMenuEl.togglePopover !== 'function') {
          const isVisible = toolsMenuEl.classList.contains('active') || toolsMenuEl.style.display === 'block';
          if (isVisible) {
            toolsMenuEl.classList.remove('active');
            toolsMenuEl.style.display = 'none';
          } else {
            toolsMenuEl.classList.add('active');
            toolsMenuEl.style.display = 'block';
          }
        }
      } catch (_) {}
    });
  }
  if (toolsMenuEl) {
    toolsMenuEl.addEventListener('click', (e) => {
      if (e.target.closest('button')) {
        try {
          if (typeof toolsMenuEl.hidePopover === 'function') {
            toolsMenuEl.hidePopover();
          } else {
            toolsMenuEl.classList.remove('active');
            toolsMenuEl.style.display = 'none';
          }
        } catch (_) {}
      }
    });
  }

  // Click the first existing element among candidate ids; warn when none exist.
  const clickMenuFallback = (candidates) => {
    for (const candidateId of candidates) {
      const el = document.getElementById(candidateId);
      if (el) {
        el.click();
        return true;
      }
    }
    return false;
  };

  // Handle context menu actions
  if (viewportContextMenu) {
    viewportContextMenu.querySelectorAll('.context-menu-item').forEach((item) => {
      item.addEventListener('click', async () => {
        const action = item.dataset.action;
        viewportContextMenu.style.display = 'none';

        switch (action) {
          case 'filter-face':
            if (window.viewport3D) {
              window.viewport3D.selectionFilterMode = 'face';
              window.viewport3D.setViewportStats?.('Selection filter set to B-Rep Faces');
            }
            addAiMessage('[Selection Filter] Selection mask set to <strong>B-Rep Faces</strong>.');
            break;
          case 'filter-edge':
            if (window.viewport3D) {
              window.viewport3D.selectionFilterMode = 'edge';
              window.viewport3D.setViewportStats?.('Selection filter set to B-Rep Edges');
            }
            addAiMessage('[Selection Filter] Selection mask set to <strong>B-Rep Edges</strong>.');
            break;
          case 'extrude-face':
            if (!clickMenuFallback(['btn-extrude', 'cad-extrude-btn', 'btn-cad-extrude'])) {
              COMMAND_CATALOG.find((c) => c.id === 'tool-cad-extrude')?.action?.();
            }
            break;
          case 'revolve-profile':
            if (!clickMenuFallback(['btn-revolve', 'cad-revolve-btn', 'btn-cad-revolve'])) {
              COMMAND_CATALOG.find((c) => c.id === 'tool-cad-revolve')?.action?.();
            }
            break;
          case 'shell-body':
            if (!clickMenuFallback(['btn-shell', 'cad-shell-btn', 'btn-cad-shell'])) {
              COMMAND_CATALOG.find((c) => c.id === 'tool-cad-shell')?.action?.();
            }
            break;
          case 'cam-toolpath':
            if (!clickMenuFallback(['cad-cam-preview-btn', 'btn-generate-cam-toolpath'])) {
              COMMAND_CATALOG.find((c) => c.id === 'tool-cam-gcode')?.action?.();
            }
            break;
          case 'nonlinear-fea': {
            window.omniSetSolverProgress('Calculating experimental cantilever formula example...', 50);
            try {
              const res = await window.omniEngAPI?.caeNonlinearLargeDeflection?.({
                length: 100,
                width: 20,
                height: 5,
                E: 200000,
                P: 25,
                lengthUnit: 'mm',
                modulusUnit: 'MPa',
                forceUnit: 'N'
              });
              if (!res?.success || !Number.isFinite(res.formulaAdjustedTipDeflectionMm)) {
                window.omniSetSolverProgress('Experimental cantilever estimate unavailable', 100, false);
                addAiMessage('[Experimental cantilever example] No result was returned.');
                break;
              }
              window.omniSetSolverProgress('Experimental cantilever estimate returned', 100, true);
              addAiMessage(
                `[Experimental cantilever example] Formula-adjusted tip deflection estimate: ${res.formulaAdjustedTipDeflectionMm} mm. No finite-element solve or design assessment was performed.`
              );
            } catch (err) {
              window.omniSetSolverProgress('Experimental cantilever estimate failed', 100, false);
              addAiMessage(`[Experimental cantilever example] Failed: ${err?.message || err}`);
            }
            break;
          }
          case 'measure-caliper':
            clickMenuFallback(['btn-measure-caliper', 'ribbon-btn-measure']);
            break;
          case 'toggle-wireframe':
            window.viewport3D?.toggleWireframe();
            syncRenderStyleButtons(window.viewport3D?.viewMode || 'shaded');
            break;
          case 'reset-camera':
            window.viewport3D?.resetCamera();
            break;
        }
      });
    });
  }

  // =========================================================================
  // Blender / Adobe Professional Studio Workstation Shell Controls
  // =========================================================================
  function initBlenderAdobeWorkstationShell() {
    const createTopbarPillButton = (id, iconName, labelText, titleText) => {
      const btn = document.createElement('button');
      btn.id = id;
      btn.type = 'button';
      btn.className = 'btn-secondary topbar-pill-btn';
      btn.title = titleText;
      const iconEl = document.createElement('span');
      iconEl.className = 'omni-icon icon-slot';
      iconEl.setAttribute('data-omni-icon', iconName);
      iconEl.setAttribute('data-icon-size', '14');
      iconEl.setAttribute('aria-hidden', 'true');
      const labelEl = document.createElement('span');
      labelEl.className = 'topbar-pill-label';
      labelEl.textContent = labelText;
      btn.appendChild(iconEl);
      btn.appendChild(labelEl);
      if (window.OmniIcons && typeof window.OmniIcons.hydrateAll === 'function') {
        window.OmniIcons.hydrateAll(btn);
      }
      return btn;
    };

    // 0. Experimental Capability Panels ("Labs") Toggle (preserves static index.html button count)
    const expPanelsEl = document.getElementById('experimental-capability-panels');
    const topbarActions = document.querySelector('.topbar-actions');
    if (expPanelsEl && topbarActions && !topbarActions.querySelector?.('#btn-toggle-lab-cards')) {
      const btnLabs = createTopbarPillButton(
        'btn-toggle-lab-cards',
        'labsChip',
        'Labs',
        'Toggle Materials, Glass, Surrogate & HPC Lab Panels'
      );
      const themeBtnRef = document.getElementById('btn-theme-toggle');
      topbarActions.insertBefore(btnLabs, themeBtnRef || topbarActions.firstChild);
      btnLabs.addEventListener('click', () => {
        const isOpen = expPanelsEl.classList.toggle('is-open');
        btnLabs.classList.toggle('active', isOpen);
        setTimeout(() => window.dispatchEvent(new Event('resize')), 80);
      });
    }
    if (
      topbarActions &&
      typeof document.createElement === 'function' &&
      !topbarActions.querySelector?.('#btn-toggle-industrial-probes')
    ) {
      const btnProbes = createTopbarPillButton(
        'btn-toggle-industrial-probes',
        'probeChip',
        'Probes',
        'Toggle Industrial Solver Probes (35+ Direct Engineering Diagnostics)'
      );
      const themeBtnRef = document.getElementById('btn-theme-toggle');
      topbarActions.insertBefore(btnProbes, themeBtnRef || topbarActions.firstChild);
      btnProbes.addEventListener('click', () => {
        const probesEl = document.getElementById('industrial-capability-probes');
        if (!probesEl) return;
        const isOpen = probesEl.classList.toggle('is-open');
        btnProbes.classList.toggle('active', isOpen);
      });
    }

    // 1. Sidebar Collapse Toggle (unified with desktop collapse & <=1100px slide-over drawer)
    const btnToggleSidebar = document.getElementById('btn-toggle-sidebar');
    if (btnToggleSidebar) {
      btnToggleSidebar.addEventListener('click', toggleLeftSidebar);
    }

    // 2. Dropdown Menu Triggers
    const menuTriggers = document.querySelectorAll('.ws-menu-trigger:not(.pid-menu-trigger)');
    menuTriggers.forEach((trigger) => {
      trigger.addEventListener('click', (e) => {
        e.stopPropagation();
        const parentGroup = trigger.closest('.ws-menu-group');
        const wasOpen = parentGroup?.classList.contains('open');
        document.querySelectorAll('.ws-menu-group.open').forEach((g) => g.classList.remove('open'));
        if (!wasOpen && parentGroup) {
          parentGroup.classList.add('open');
        }
      });
    });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.ws-menu-group')) {
        document.querySelectorAll('.ws-menu-group.open').forEach((g) => g.classList.remove('open'));
      }
    });

    document.querySelectorAll('.ws-menu-dropdown:not(.pid-menu-dropdown) button').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.ws-menu-group.open').forEach((g) => g.classList.remove('open'));
      });
    });

    // 3. Theme Toggle (Slate / Daylight) — persisted, broadcast to canvases
    const applyTheme = (isLight, announce) => {
      document.body.classList.toggle('theme-light', isLight);
      document.body.classList.remove('theme-high-contrast');
      try {
        window.localStorage.setItem('omnieng.theme', isLight ? 'light' : 'slate');
      } catch (_) {
        // storage unavailable; theme still applies for this session
      }
      document.querySelectorAll('.pid-card').forEach((card) => {
        card.classList.remove('theme-high-contrast');
        card.classList.toggle('theme-light', isLight);
      });
      if (pidStudioInstance) {
        pidStudioInstance._theme = isLight ? 'daylight' : 'slate';
        const pidBtnTheme = pidStudioInstance.elements?.btnTheme || document.getElementById('pid-btn-theme');
        if (pidBtnTheme) {
          const themeLabel = isLight ? 'Industrial Daylight' : 'Studio Slate';
          pidBtnTheme.title = `Theme: ${themeLabel} (Click to toggle)`;
          const textNode = pidBtnTheme.querySelector('span');
          if (textNode) textNode.textContent = ` ${themeLabel}`;
        }
      }
      const toggleBtn = document.getElementById('btn-theme-toggle');
      const label = toggleBtn ? toggleBtn.querySelector('span') : null;
      if (label) label.textContent = isLight ? 'Studio Slate' : 'Daylight';
      if (viewport3D && typeof viewport3D.setTheme === 'function') viewport3D.setTheme(isLight ? 'light' : 'dark');
      if (typeof document.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        document.dispatchEvent(new CustomEvent('omni:theme-change', { detail: { theme: isLight ? 'light' : 'dark' } }));
      }
      if (announce)
        addAiMessage(`[Workspace Theme] Switched to ${isLight ? 'Daylight Light' : 'Studio Slate Dark'} mode.`);
    };
    let savedTheme = null;
    try {
      savedTheme = window.localStorage.getItem('omnieng.theme');
    } catch (_) {
      savedTheme = null;
    }
    applyTheme(savedTheme !== 'slate', false);
    const btnThemeToggle = document.getElementById('btn-theme-toggle');
    if (btnThemeToggle) {
      btnThemeToggle.addEventListener('click', () => {
        applyTheme(!document.body.classList.contains('theme-light'), true);
      });
    }

    // Restore persisted adaptive user level (dataset drives CSS pill visibility)
    try {
      const userLevelEl = document.getElementById('ribbon-user-level');
      let restoredLevel = null;
      try {
        restoredLevel = window.localStorage?.getItem?.('omnieng.user-level');
      } catch (_) {}
      restoredLevel = restoredLevel || userLevelEl?.value || 'practitioner';
      if (userLevelEl) userLevelEl.value = restoredLevel;
      if (typeof applyUserLevel === 'function') applyUserLevel(restoredLevel);
    } catch (_) {}

    // Track actual height of wrapping context toolbar and responsive topbar density
    const contextToolbarEl = document.querySelector('.context-toolbar');
    const syncToolbarHeightVar = () => {
      if (!contextToolbarEl) return;
      const h = Math.round(contextToolbarEl.getBoundingClientRect().height);
      if (h > 0) {
        document.documentElement.style.setProperty('--toolbar-actual-h', `${h}px`);
      }
    };
    const syncResponsiveTopbar = () => {
      const vw = Number(window.innerWidth);
      const isCompact = Number.isFinite(vw) && vw > 0 && vw <= 1160;
      document.body?.classList?.toggle?.('is-compact-topbar', isCompact);
    };
    syncToolbarHeightVar();
    syncResponsiveTopbar();
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('resize', syncResponsiveTopbar);
    }
    if (typeof ResizeObserver !== 'undefined') {
      const topbarEl = document.querySelector?.('.topbar');
      if (contextToolbarEl) {
        const toolbarObserver = new ResizeObserver(() => syncToolbarHeightVar());
        toolbarObserver.observe(contextToolbarEl);
      }
      if (topbarEl) {
        const topbarObserver = new ResizeObserver(() => syncResponsiveTopbar());
        topbarObserver.observe(topbarEl);
      }
    }

    // 4. P&ID Studio Launcher
    const btnLaunchPidStudio = document.getElementById('btn-launch-pid-studio');
    if (btnLaunchPidStudio) {
      btnLaunchPidStudio.addEventListener('click', () => {
        void openPidStudio({ activatePlant: true, logOpen: true });
      });
    }

    // 5. Solid Primitives
    const ensureCadModelingContext = () => {
      if (state.currentStudio !== 'universal_cad') switchStudio('universal_cad');
      if (state.activeViewMode !== '3d') setViewMode('3d');
    };

    const btnAddBox = document.getElementById('btn-add-box');
    if (btnAddBox) {
      btnAddBox.addEventListener('click', () => {
        ensureCadModelingContext();
        const w = Number(state.manualParams.cadWidth) || 75;
        const h = Number(state.manualParams.cadHeight) || 20;
        const d = Number(state.manualParams.cadDepth) || 40;
        addCadFeature({
          type: 'box',
          name: `Box_${w}x${h}x${d}`,
          icon: 'cube',
          params: { width: w, height: h, depth: d }
        });
        addAiMessage(`[CAD Modeling] Inserted solid box primitive (${w} x ${h} x ${d} mm).`);
      });
    }

    const btnAddCyl = document.getElementById('btn-add-cyl');
    if (btnAddCyl) {
      btnAddCyl.addEventListener('click', () => {
        ensureCadModelingContext();
        addCadFeature({
          type: 'cylinder',
          name: 'Cylinder_R25_H60',
          icon: 'cadHole',
          params: { radius: 25, height: 60 }
        });
        addAiMessage('[CAD Modeling] Inserted solid cylinder primitive (Radius: 25 mm, Height: 60 mm).');
      });
    }

    const btnAddSphere = document.getElementById('btn-add-sphere');
    if (btnAddSphere) {
      btnAddSphere.addEventListener('click', () => {
        ensureCadModelingContext();
        addCadFeature({
          type: 'sphere',
          name: 'Sphere_R30',
          icon: 'solid',
          params: { radius: 30 }
        });
        addAiMessage('[CAD Modeling] Inserted solid sphere primitive (Radius: 30 mm).');
      });
    }

    // 6. Modeling Features
    const btnNewSketch = document.getElementById('btn-new-sketch');
    if (btnNewSketch) {
      btnNewSketch.addEventListener('click', () => {
        document.getElementById('ribbon-btn-sketcher')?.click();
      });
    }

    const btnExtrude = document.getElementById('btn-extrude');
    if (btnExtrude) {
      btnExtrude.addEventListener('click', async () => {
        ensureCadModelingContext();
        const profile = [
          { x: -30, y: -20 },
          { x: 30, y: -20 },
          { x: 30, y: 20 },
          { x: -30, y: 20 }
        ];
        const feat = addCadFeature({
          type: 'extrude',
          name: 'Extrude_Boss_25mm',
          icon: 'cadExtrude',
          params: { width: 60, height: 40, depth: 25, draftAngleDeg: 0, profile }
        });
        addAiMessage('[CAD Feature] Extrude: 25.0 mm solid body generated along sketch normal vector.');
        if (window.omniEngAPI?.cadExtrudeProfile) {
          try {
            const res = await window.omniEngAPI.cadExtrudeProfile({
              profile,
              depth: 25,
              draftAngleDeg: 0,
              lengthUnit: 'mm'
            });
            if (res?.success && res.triangles && isCadFeatureLive(feat)) {
              const geom = cadTrianglesToBufferGeometry(res.triangles);
              if (geom) {
                feat.mesh.geometry?.dispose?.();
                feat.mesh.geometry = geom;
                viewport3D.currentSolid = feat.mesh;
                renderFeatureTree();
              }
            }
          } catch (_) {
            try {
              addAiMessage('[CAD] Kernel unavailable — preview only (experimental).');
            } catch (_) {}
          }
        }
      });
    }

    const btnRevolve = document.getElementById('btn-revolve');
    if (btnRevolve) {
      btnRevolve.addEventListener('click', async () => {
        ensureCadModelingContext();
        const profile = [
          { x: 10, y: -25 },
          { x: 24, y: -25 },
          { x: 24, y: 10 },
          { x: 16, y: 25 },
          { x: 10, y: 25 }
        ];
        const feat = addCadFeature({
          type: 'revolve',
          name: 'Revolve_360_Solid',
          icon: 'cadRevolve',
          params: { outerRadius: 24, height: 50, angleDeg: 360, segments: 28 }
        });
        addAiMessage('[CAD Feature] Revolve: 360 deg axisymmetric rotation about centerline axis.');
        if (window.omniEngAPI?.cadRevolveProfile) {
          try {
            const res = await window.omniEngAPI.cadRevolveProfile({
              profile,
              angleDeg: 360,
              axis: 'Y',
              segments: 28,
              lengthUnit: 'mm'
            });
            if (res?.success && res.triangles && isCadFeatureLive(feat)) {
              const geom = cadTrianglesToBufferGeometry(res.triangles);
              if (geom) {
                feat.mesh.geometry?.dispose?.();
                feat.mesh.geometry = geom;
                viewport3D.currentSolid = feat.mesh;
                renderFeatureTree();
              }
            }
          } catch (_) {
            try {
              addAiMessage('[CAD] Kernel unavailable — preview only (experimental).');
            } catch (_) {}
          }
        }
      });
    }

    const btnLoft = document.getElementById('btn-loft');
    if (btnLoft) {
      btnLoft.addEventListener('click', () => {
        ensureCadModelingContext();
        addCadFeature({
          type: 'loft',
          name: 'Loft_Blend_Feature',
          icon: 'cadLoft',
          params: { bottomRadius: 30, topRadius: 16, height: 45, segments: 24 }
        });
        addAiMessage('[CAD Feature] Loft: B-spline transitional blend generated across boundary profiles.');
      });
    }

    const btnSweep = document.getElementById('btn-sweep');
    if (btnSweep) {
      btnSweep.addEventListener('click', () => {
        ensureCadModelingContext();
        addCadFeature({
          type: 'sweep',
          name: 'Sweep_Trajectory_Pipe',
          icon: 'cadSweep',
          params: { tubeRadius: 8, pathSpan: 70 }
        });
        addAiMessage('[CAD Feature] Sweep: Cross-section swept along 3D spatial guide trajectory.');
      });
    }

    const btnShell = document.getElementById('btn-shell');
    if (btnShell) {
      btnShell.addEventListener('click', async () => {
        ensureCadModelingContext();
        const activeFeat =
          (state.cadFeatureList || []).find((f) => f.id === state.selectedCadFeatureId) ||
          (state.cadFeatureList || [])[state.cadFeatureList.length - 1] ||
          null;
        const w = Number(activeFeat?.params?.width) || 60;
        const h = Number(activeFeat?.params?.height) || 40;
        const d = Number(activeFeat?.params?.depth) || 30;
        const feat = addCadFeature({
          type: 'shell',
          name: 'Shell_1.5mm_Wall',
          icon: 'cadShell',
          params: { width: w, height: h, depth: d, wallThickness: 1.5 }
        });
        addAiMessage('[CAD Feature] Shell: Constant 1.5 mm thin-wall enclosure offset created.');
        if (window.omniEngAPI?.cadShellBody) {
          try {
            const res = await window.omniEngAPI.cadShellBody({
              width: w,
              height: h,
              depth: d,
              wallThickness: 1.5,
              openFaceIndex: 1,
              lengthUnit: 'mm'
            });
            if (res?.success && res.triangles && isCadFeatureLive(feat)) {
              const geom = cadTrianglesToBufferGeometry(res.triangles);
              if (geom) {
                feat.mesh.geometry?.dispose?.();
                feat.mesh.geometry = geom;
                viewport3D.currentSolid = feat.mesh;
                renderFeatureTree();
              }
            }
          } catch (_) {
            try {
              addAiMessage('[CAD] Kernel unavailable — preview only (experimental).');
            } catch (_) {}
          }
        }
      });
    }

    const btnFillet = document.getElementById('btn-fillet');
    if (btnFillet) {
      btnFillet.addEventListener('click', () => {
        document.getElementById('ribbon-btn-blend')?.click();
      });
    }

    const btnChamfer = document.getElementById('btn-chamfer');
    if (btnChamfer) {
      btnChamfer.addEventListener('click', async () => {
        ensureCadModelingContext();
        const activeFeat =
          (state.cadFeatureList || []).find((f) => f.id === state.selectedCadFeatureId) ||
          (state.cadFeatureList || [])[state.cadFeatureList.length - 1] ||
          null;
        const w =
          Number(activeFeat?.params?.width) ||
          (Number(activeFeat?.params?.radius) > 0 ? Number(activeFeat.params.radius) * 2 : 30);
        const h = Number(activeFeat?.params?.height) || 30;
        const d =
          Number(activeFeat?.params?.depth) ||
          (Number(activeFeat?.params?.radius) > 0 ? Number(activeFeat.params.radius) * 2 : 30);
        const feat = addCadFeature({
          type: 'chamfer',
          name: 'Chamfer_2.0mm',
          icon: 'fillet',
          params: { width: w, height: h, depth: d, distance: 2.0 }
        });
        try {
          if (window.omniEngAPI?.applyEdgeBlend) {
            const res = await window.omniEngAPI.applyEdgeBlend({
              type: 'chamfer',
              distance: 2.0,
              width: w,
              height: h,
              depth: d
            });
            if (feat && !isCadFeatureLive(feat)) return;
            if (!feat && state.currentStudio !== 'universal_cad') return;
            if (res?.success) {
              if (Array.isArray(res.triangles) && res.triangles.length > 0 && isCadFeatureLive(feat)) {
                const geom = cadTrianglesToBufferGeometry(res.triangles);
                if (geom) {
                  feat.mesh.geometry?.dispose?.();
                  feat.mesh.geometry = geom;
                  viewport3D.currentSolid = feat.mesh;
                  renderFeatureTree();
                }
              }
              addAiMessage(`[Edge Blend] Chamfer geometry applied (Distance: 2.0mm on ${w}×${h}×${d}mm).`);
              const areaStr = Number.isFinite(res.bevelArea) ? `${res.bevelArea.toFixed(2)} mm²` : 'computed';
              const volStr = Number.isFinite(res.solidVolume) ? `, Volume: ${res.solidVolume.toFixed(1)} mm³` : '';
              addAiMessage(`[Edge Blend] B-Rep chamfer applied (Distance: 2.0mm, Bevel Area: ${areaStr}${volStr}).`);
            } else {
              addAiMessage(
                `[Edge Blend] B-Rep chamfer failed: ${res?.error?.message || 'service returned no result.'}`
              );
            }
          } else {
            addAiMessage('[Edge Blend] B-Rep chamfer failed: edge blend service is unavailable in this build.');
          }
        } catch (err) {
          console.error('Chamfer error:', err);
          addAiMessage(`[Edge Blend] B-Rep chamfer failed: ${err?.message || err}`);
        }
      });
    }

    const btnBoolean = document.getElementById('btn-boolean');
    if (btnBoolean) {
      btnBoolean.addEventListener('click', async () => {
        ensureCadModelingContext();
        const activeFeat =
          (state.cadFeatureList || []).find((f) => f.id === state.selectedCadFeatureId) ||
          (state.cadFeatureList || [])[state.cadFeatureList.length - 1] ||
          null;
        const w = Number(activeFeat?.params?.width) || 60;
        const h = Number(activeFeat?.params?.height) || 40;
        const d = Number(activeFeat?.params?.depth) || 30;
        const toolR = Math.max(4, Math.min(w, h) * 0.25);
        const feat = addCadFeature({
          type: 'boolean',
          name: 'Boolean_Cut_CSG',
          icon: 'cadExtrude',
          params: { operation: 'booleanCut', width: w, height: h, depth: d, radius: toolR }
        });
        addAiMessage(
          `[CAD Feature] Boolean: Constructive Solid Geometry (CSG) cut executed (${w}×${h}×${d}mm - Cyl R=${toolR}mm).`
        );
        const executeOccBrep = typeof resolveOccBrepExecutor === 'function' ? resolveOccBrepExecutor() : null;
        if (typeof executeOccBrep === 'function') {
          try {
            const res = await executeOccBrep({
              operation: 'booleanCut',
              solidA: { type: 'Box', params: { dx: w, dy: h, dz: d } },
              solidB: { type: 'Cylinder', params: { radius: toolR, height: Math.max(d + 10, 40) } }
            });
            if (res?.success && Array.isArray(res.triangles) && res.triangles.length > 0 && isCadFeatureLive(feat)) {
              const geom = cadTrianglesToBufferGeometry(res.triangles);
              if (geom) {
                feat.mesh.geometry?.dispose?.();
                feat.mesh.geometry = geom;
                viewport3D.currentSolid = feat.mesh;
                renderFeatureTree();
              }
            }
          } catch (_) {}
        }
      });
    }

    const btnPattern = document.getElementById('btn-pattern');
    if (btnPattern) {
      btnPattern.addEventListener('click', () => {
        ensureCadModelingContext();
        addCadFeature({
          type: 'pattern',
          name: 'Linear_Pattern_x3',
          icon: 'cadPattern',
          params: { mode: 'linear', count: 3, spacingMm: 28, width: 16, height: 20, depth: 16, radius: 32 }
        });
        addAiMessage('[CAD Feature] Pattern: Parametric linear / circular feature array instances placed.');
      });
    }

    const btnRunCAE = document.getElementById('btn-Run-CAE');
    if (btnRunCAE) {
      btnRunCAE.addEventListener('click', () => {
        document.getElementById('ribbon-btn-fea')?.click();
      });
    }

    // 7. Shading & Camera Controls
    const btnViewShaded = document.getElementById('btn-view-shaded');
    if (btnViewShaded) {
      btnViewShaded.addEventListener('click', () => {
        document.getElementById('ribbon-btn-shaded')?.click();
      });
    }

    const btnViewWire = document.getElementById('btn-view-wire');
    if (btnViewWire) {
      btnViewWire.addEventListener('click', () => {
        document.getElementById('ribbon-btn-wire')?.click();
      });
    }

    const btnViewCae = document.getElementById('btn-view-cae');
    if (btnViewCae) {
      btnViewCae.addEventListener('click', () => {
        document.getElementById('ribbon-btn-fea')?.click();
      });
    }

    const btnCamIso = document.getElementById('btn-cam-iso');
    if (btnCamIso) {
      btnCamIso.addEventListener('click', () => {
        document.getElementById('ribbon-cam-iso')?.click();
      });
    }

    const btnCamTop = document.getElementById('btn-cam-top');
    if (btnCamTop) {
      btnCamTop.addEventListener('click', () => {
        document.getElementById('ribbon-cam-top')?.click();
      });
    }

    const btnCamFront = document.getElementById('btn-cam-front');
    if (btnCamFront) {
      btnCamFront.addEventListener('click', () => {
        document.getElementById('ribbon-cam-front')?.click();
      });
    }

    const btnCamRight = document.getElementById('btn-cam-right');
    if (btnCamRight) {
      btnCamRight.addEventListener('click', () => {
        if (state.activeViewMode !== '3d') setViewMode('3d');
        viewport3D.setCameraPreset('right');
      });
    }

    const btnCamFit = document.getElementById('btn-cam-fit');
    if (btnCamFit) {
      btnCamFit.addEventListener('click', () => {
        if (state.activeViewMode !== '3d') setViewMode('3d');
        if (typeof viewport3D.resetCamera === 'function') viewport3D.resetCamera();
        else document.getElementById('ribbon-cam-reset')?.click();
      });
    }

    // 8. Export Controls
    const btnExportStepAction = document.getElementById('btn-export-step');
    if (btnExportStepAction) {
      btnExportStepAction.addEventListener('click', () => {
        document.getElementById('ribbon-btn-step')?.click();
      });
    }

    const btnExportStlAction = document.getElementById('btn-export-stl');
    if (btnExportStlAction) {
      btnExportStlAction.addEventListener('click', () => {
        exportActiveModelToStl();
      });
    }

    // 9. Activity Rail Controls
    const actButtons = [
      'act-model',
      'act-sketch',
      'act-assembly',
      'act-cae',
      'act-cam',
      'act-drawing',
      'act-System',
      'act-Flight',
      'act-Plant'
    ];

    function setActRailActive(activeId) {
      actButtons.forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.classList.toggle('active', id === activeId);
      });
      const railBtnSamples = document.getElementById('rail-btn-samples');
      const railBtnTree = document.getElementById('rail-btn-tree');
      if (railBtnSamples) railBtnSamples.classList.remove('active');
      if (railBtnTree) railBtnTree.classList.remove('active');
    }

    try {
      window.__omniSetActRailActive = setActRailActive;
    } catch (_) {}

    function _revealAiDock() {
      try {
        document.getElementById('ai-copilot-dock')?.classList.remove('collapsed');
      } catch (_) {}
    }

    // Rail tooltip: singleton div#rail-tooltip, native title replaced on first hover/focus.
    let railTooltip = null;
    function _hideRailTooltip() {
      try {
        railTooltip?.classList?.remove?.('visible');
      } catch (_) {}
    }
    function _showRailTooltip(btn) {
      try {
        if (!btn || !railTooltip) {
          _hideRailTooltip();
          return;
        }
        const text = btn.dataset?.tooltipText || btn.title || btn.getAttribute?.('title') || '';
        if (!text) {
          _hideRailTooltip();
          return;
        }
        try {
          btn.dataset.tooltipText = text;
        } catch (_) {}
        try {
          btn.removeAttribute?.('title');
        } catch (_) {}
        let rect = null;
        try {
          rect = typeof btn.getBoundingClientRect === 'function' ? btn.getBoundingClientRect() : null;
        } catch (_) {}
        if (rect) {
          try {
            railTooltip.style.left = rect.right + 8 + 'px';
          } catch (_) {}
          try {
            railTooltip.style.top = rect.top + 'px';
          } catch (_) {}
        }
        try {
          railTooltip.textContent = text;
        } catch (_) {}
        try {
          railTooltip.classList?.add?.('visible');
        } catch (_) {}
      } catch (_) {
        _hideRailTooltip();
      }
    }
    try {
      railTooltip = document.getElementById('rail-tooltip');
      if (!railTooltip && document.body && typeof document.createElement === 'function') {
        railTooltip = document.createElement('div');
        railTooltip.id = 'rail-tooltip';
        document.body.appendChild(railTooltip);
      }
    } catch (_) {
      railTooltip = railTooltip || null;
    }
    try {
      const railEl = document.querySelector?.('.activity-rail') || document;
      const onRailOver = (e) => {
        try {
          const btn = e.target?.closest?.('.icon-btn');
          if (!btn) return;
          _showRailTooltip(btn);
        } catch (_) {}
      };
      const onRailOut = (e) => {
        try {
          const btn = e.target?.closest?.('.icon-btn');
          if (!btn) {
            _hideRailTooltip();
            return;
          }
          const related = e.relatedTarget;
          let inside = false;
          try {
            inside = Boolean(related && btn.contains?.(related));
          } catch (_) {}
          if (!inside) _hideRailTooltip();
        } catch (_) {
          _hideRailTooltip();
        }
      };
      const onRailFocus = (e) => {
        try {
          const btn = e.target?.closest?.('.icon-btn');
          if (btn) _showRailTooltip(btn);
        } catch (_) {}
      };
      const onRailBlur = (e) => {
        try {
          const btn = e.target?.closest?.('.icon-btn');
          const related = e.relatedTarget;
          let inside = false;
          try {
            inside = Boolean(related && btn?.contains?.(related));
          } catch (_) {}
          if (!inside) _hideRailTooltip();
        } catch (_) {
          _hideRailTooltip();
        }
      };
      if (railEl && typeof railEl.addEventListener === 'function') {
        railEl.addEventListener('mouseover', onRailOver);
        railEl.addEventListener('mouseout', onRailOut);
        railEl.addEventListener('focusin', onRailFocus);
        railEl.addEventListener('focusout', onRailBlur);
        railEl.addEventListener('focus', onRailFocus, true);
        railEl.addEventListener('blur', onRailBlur, true);
      }
    } catch (_) {}
    try {
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('scroll', _hideRailTooltip, true);
      }
    } catch (_) {}

    const actModel = document.getElementById('act-model');
    if (actModel) {
      actModel.addEventListener('click', () => {
        if (state.currentStudio === 'universal_cad') {
          setActRailActive('act-model');
          try {
            viewport3D?.setViewportStats?.('Already in Model');
          } catch (_) {}
          return;
        }
        switchStudio('universal_cad');
        setViewMode('3d');
        setActRailActive('act-model');
      });
    }

    const actSketch = document.getElementById('act-sketch');
    if (actSketch) {
      actSketch.addEventListener('click', () => {
        try {
          if (state.currentStudio !== 'universal_cad') switchStudio('universal_cad');
        } catch (_) {}
        const delegate = document.getElementById('ribbon-btn-sketcher');
        if (!delegate) {
          addAiMessage('[CAD] Sketcher service unavailable — no change made.');
          return;
        }
        setActRailActive('act-sketch');
        delegate.click();
      });
    }

    const actAssembly = document.getElementById('act-assembly');
    if (actAssembly) {
      actAssembly.addEventListener('click', () => {
        try {
          if (state.currentStudio !== 'universal_cad') switchStudio('universal_cad');
        } catch (_) {}
        const delegate = document.getElementById('ribbon-btn-assembly');
        if (!delegate) {
          _revealAiDock();
          addAiMessage('[CAD] Assembly service unavailable — no change made.');
          return;
        }
        setActRailActive('act-assembly');
        _revealAiDock();
        delegate.click();
      });
    }

    const actCae = document.getElementById('act-cae');
    if (actCae) {
      actCae.addEventListener('click', () => {
        try {
          if (state.currentStudio !== 'universal_cad') switchStudio('universal_cad');
        } catch (_) {}
        const delegate = document.getElementById('ribbon-btn-mesher');
        if (!delegate) {
          _revealAiDock();
          addAiMessage('[CAD] Mesher service unavailable — no change made.');
          return;
        }
        setActRailActive('act-cae');
        _revealAiDock();
        delegate.click();
      });
    }

    const actCam = document.getElementById('act-cam');
    if (actCam) {
      actCam.addEventListener('click', () => {
        try {
          if (state.currentStudio !== 'universal_cad') switchStudio('universal_cad');
        } catch (_) {}
        setViewMode('3d');
        setActRailActive('act-cam');
        document.body?.classList?.remove?.('right-collapsed');
        _panelStorageSet('omnieng.right-collapsed', '0');
        _syncPanelToggleAria?.();
        const camBtn = document.getElementById('btn-generate-cam-toolpath');
        camBtn?.scrollIntoView?.({ block: 'center' });
        const camFieldIds = [
          'select-cam-tool',
          'input-cam-spindle',
          'cam-bound-min-x',
          'cam-bound-max-x',
          'cam-bound-min-y',
          'cam-bound-max-y',
          'cam-bound-min-z',
          'cam-bound-max-z',
          'input-cam-feed',
          'input-cam-plunge',
          'input-cam-stepover',
          'input-cam-stepdown',
          'input-cam-safe-z'
        ];
        let firstEmptyCamField = null;
        for (const fieldId of camFieldIds) {
          try {
            const el = document.getElementById(fieldId);
            if (el && String(el.value ?? '').trim() === '') {
              firstEmptyCamField = el;
              break;
            }
          } catch (_) {}
        }
        if (firstEmptyCamField) {
          try {
            firstEmptyCamField.scrollIntoView?.({ block: 'center' });
          } catch (_) {}
          try {
            firstEmptyCamField.focus?.();
          } catch (_) {}
        } else {
          camBtn?.focus?.();
        }
        addAiMessage('[CAM Studio] Switched to Universal CAD & CAM Toolpath panel.');
      });
    }

    const actDrawing = document.getElementById('act-drawing');
    if (actDrawing) {
      actDrawing.addEventListener('click', () => {
        try {
          if (state.currentStudio !== 'universal_cad') switchStudio('universal_cad');
        } catch (_) {}
        const delegate = document.getElementById('ribbon-btn-drafting');
        if (!delegate) {
          addAiMessage('[CAD] Drafting service unavailable — no change made.');
          return;
        }
        setActRailActive('act-drawing');
        delegate.click();
      });
    }

    const actSystem = document.getElementById('act-System');
    if (actSystem) {
      actSystem.addEventListener('click', () => {
        if (state.currentStudio === 'simulink') {
          setActRailActive('act-System');
          try {
            viewport3D?.setViewportStats?.('Already in System');
          } catch (_) {}
          return;
        }
        switchStudio('simulink');
        setActRailActive('act-System');
      });
    }

    const actFlight = document.getElementById('act-Flight');
    if (actFlight) {
      actFlight.addEventListener('click', () => {
        if (state.currentStudio === 'aerospace') {
          setActRailActive('act-Flight');
          try {
            viewport3D?.setViewportStats?.('Already in Flight');
          } catch (_) {}
          return;
        }
        switchStudio('aerospace');
        setActRailActive('act-Flight');
      });
    }

    const actPlant = document.getElementById('act-Plant');
    if (actPlant) {
      actPlant.addEventListener('click', () => {
        if (state.currentStudio === 'oilgas' && state.activeViewMode === 'pid') {
          setActRailActive('act-Plant');
          try {
            viewport3D?.setViewportStats?.('Already in P&ID Studio');
          } catch (_) {}
          return;
        }
        switchStudio('oilgas', false);
        setViewMode('pid');
        setActRailActive('act-Plant');
      });
    }
  }

  initBlenderAdobeWorkstationShell();

  const urlSearch =
    typeof window !== 'undefined' && window.location && typeof window.location.search === 'string'
      ? window.location.search
      : '';
  const launchParams = urlSearch && typeof URLSearchParams !== 'undefined' ? new URLSearchParams(urlSearch) : null;
  const launchStudio = launchParams ? launchParams.get('studio') : null;
  const launchPlant = launchParams ? launchParams.get('plant') : null;
  const launchTemplate = launchParams ? launchParams.get('template') || launchPlant : null;
  if (launchStudio === 'pid' || launchPlant) {
    const allowedTemplates = new Set(['blank', 'lng', 'lng_ccpp_33mw', 'oilgas']);
    const targetTemplate = allowedTemplates.has(launchTemplate) ? launchTemplate : undefined;
    const sheetRaw = launchParams.get('sheet');
    const parsedSheet = sheetRaw !== null && sheetRaw !== '' ? Number.parseInt(sheetRaw, 10) : null;
    const maximizeParam = launchParams.get('max');
    void openPidStudio({
      ...(targetTemplate ? { template: targetTemplate } : {}),
      maximize: maximizeParam !== '0',
      sheetIndex: Number.isInteger(parsedSheet) ? parsedSheet : null,
      activatePlant: true,
      syncRibbon: true,
      logOpen: true
    });
  } else if (launchTemplate) {
    const sampleByTemplate = (state.samples || []).find((sample) => sample && sample.id === launchTemplate);
    if (sampleByTemplate) {
      loadSampleProject(sampleByTemplate);
    } else if (new Set(['lng', 'lng_ccpp_33mw', 'oilgas']).has(launchTemplate)) {
      void openPidStudio({ template: launchTemplate, activatePlant: true, syncRibbon: true, logOpen: true });
    } else if (launchStudio && STUDIO_IDS.includes(launchStudio)) {
      switchStudio(launchStudio);
      _hideStartOverlay();
    } else {
      try {
        viewport3D?.clearSceneModel?.();
      } catch (_) {}
      switchStudio('universal_cad');
      _showStartOverlay();
    }
  } else if (launchStudio && STUDIO_IDS.includes(launchStudio)) {
    switchStudio(launchStudio);
    _hideStartOverlay();
  } else {
    // Clean boot: default CAD studio, empty viewport, start overlay shown.
    try {
      viewport3D?.clearSceneModel?.();
    } catch (_) {}
    switchStudio('universal_cad');
    _showStartOverlay();
  }
});

// Industrial capability probes: explicit renderer call sites for capabilities
// whose IPC and preload surfaces exist but had no verified UI/headless route.
document.addEventListener('DOMContentLoaded', () => {
  const section = document.createElement('section');
  section.id = 'industrial-capability-probes';
  section.className = 'panel';
  section.style.cssText = 'padding:12px;border:1px solid var(--line, rgba(255,255,255,0.08));';

  const headerRow = document.createElement('div');
  headerRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;';

  const heading = document.createElement('h3');
  heading.textContent = 'Industrial Capability Probes';
  heading.style.cssText =
    'margin:0;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:var(--text-muted, #8a93a6);';

  const closeProbesBtn = document.createElement('button');
  closeProbesBtn.type = 'button';
  closeProbesBtn.className = 'modal-close-btn';
  closeProbesBtn.textContent = '\u00d7';
  closeProbesBtn.title = 'Close Industrial Capability Probes';
  closeProbesBtn.addEventListener('click', () => {
    section.classList.remove('is-open');
    document.getElementById('btn-toggle-industrial-probes')?.classList?.remove('active');
  });

  headerRow.append(heading, closeProbesBtn);
  section.appendChild(headerRow);

  const hint = document.createElement('p');
  hint.textContent =
    'Each probe invokes one registered experimental engineering route with caller-supplied inputs. Results are diagnostic only.';
  hint.style.cssText = 'font-size:11px;margin:0 0 10px 0;opacity:0.75;';
  section.appendChild(hint);

  const status = document.createElement('pre');
  status.setAttribute('aria-live', 'polite');
  status.style.cssText =
    'max-height:180px;overflow:auto;font-size:11px;white-space:pre-wrap;line-height:1.4;margin-top:8px;background:var(--surface-0);color:var(--fg-1);border:1px solid var(--line-soft);padding:8px;border-radius:4px;';
  section.appendChild(status);

  const report = (label, res) => {
    const ok = Boolean(res && (res.success === true || res.converged === true));
    const line = `[${ok ? 'OK' : 'ERR'}] ${label}\n${JSON.stringify(res, null, 2)}\n`;
    status.textContent = line + status.textContent;
  };

  const addProbe = (label, run) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ribbon-btn action-btn';
    btn.style.cssText = 'margin:0 6px 6px 0;font-size:11px;';
    btn.textContent = label;
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const res = await run();
        report(label, res);
      } catch (err) {
        report(label, { success: false, error: { message: String(err?.message || err) } });
      } finally {
        btn.disabled = false;
      }
    });
    section.appendChild(btn);
  };

  // FIP-32: optional-chained omniEngAPI calls must not fail silently when a capability
  // is missing from the preload surface. Warn once per capability; never throw.
  const warnedCapabilities = new Set();
  const omniApiOrWarn = (capabilityName) => {
    const api = window.omniEngAPI;
    if (api && typeof api[capabilityName] === 'function') return api;
    if (!warnedCapabilities.has(capabilityName)) {
      warnedCapabilities.add(capabilityName);
      console.warn(
        `[OmniEng capability-unavailable] omniEngAPI.${capabilityName} is not exposed by the preload bridge; this probe is a silent no-op until the capability is wired.`
      );
    }
    return null;
  };

  addProbe('NURBS surface evaluation', async () =>
    window.omniEngAPI?.evaluateNurbs?.({
      degree: 3,
      controlPoints: [
        [0, 0, 0],
        [10, 5, 0],
        [20, 0, 0],
        [30, 5, 0]
      ],
      u: 0.5
    })
  );

  addProbe('NURBS surface intersection', async () =>
    window.omniEngAPI?.intersectBasicNurbs?.({
      z1: 5,
      y2: 10,
      width1: 20,
      height1: 20,
      width2: 20,
      height2: 20
    })
  );

  addProbe('HEX20 linear-elastic FEA', async () => {
    const natCoords = [
      [-1, -1, -1],
      [1, -1, -1],
      [1, 1, -1],
      [-1, 1, -1],
      [-1, -1, 1],
      [1, -1, 1],
      [1, 1, 1],
      [-1, 1, 1],
      [0, -1, -1],
      [1, 0, -1],
      [0, 1, -1],
      [-1, 0, -1],
      [0, -1, 1],
      [1, 0, 1],
      [0, 1, 1],
      [-1, 0, 1],
      [-1, -1, 0],
      [1, -1, 0],
      [1, 1, 0],
      [-1, 1, 0]
    ];
    const coords = natCoords.map(([xi, eta, zeta]) => ({
      x: (xi + 1) * 0.5,
      y: (eta + 1) * 0.5,
      z: (zeta + 1) * 0.5
    }));
    return window.omniEngAPI?.solveFEA?.({
      coords,
      material: { E: 70e9, nu: 0.33, yieldStress: 2.76e8 },
      fixedNodes: [0, 1, 2, 3, 8, 9, 10, 11],
      loadNode: 6,
      force: { x: 0, y: 0, z: -500 }
    });
  });

  addProbe('Roe flux (transonic Riemann)', async () =>
    window.omniEngAPI?.solveTransonicRiemann?.({
      method: 'roe',
      leftState: { rho: 1.0, u: 0, v: 0, w: 0, p: 1e5 },
      rightState: { rho: 0.125, u: 0, v: 0, w: 0, p: 1e4 },
      normal: { x: 1, y: 0, z: 0 }
    })
  );

  addProbe('Rocket nozzle / propulsion estimate', async () =>
    omniApiOrWarn('solveNasaRocket')?.solveNasaRocket?.({
      chamberPressurePa: 5e6,
      expansionRatio: 16,
      throatAreaM2: 0.05
    })
  );

  addProbe('Hohmann orbital transfer delta-v', async () =>
    omniApiOrWarn('calculateOrbitalTransfer')?.calculateOrbitalTransfer?.({
      r1Meters: 6.7e6,
      r2Meters: 4.2e7
    })
  );

  addProbe('Supersonic shock-expansion estimate', async () =>
    omniApiOrWarn('runAerospaceCFD')?.runAerospaceCFD?.({
      machNumber: 2.0,
      deflectionAngleDeg: 8,
      altitudeM: 10000,
      chordM: 1.0
    })
  );

  addProbe('Spaceship vehicle design & BOM', async () => {
    const fn =
      omniApiOrWarn('designSpaceshipVehicle')?.designSpaceshipVehicle ||
      window.omnieng?.domains?.aerospace?.designSpaceshipVehicle;
    return fn?.({ presetId: 'lunar_crew_heavy' });
  });

  addProbe('Earth-to-Moon 3D trajectory sim', async () => {
    const fn =
      omniApiOrWarn('simulateEarthToMoonMission')?.simulateEarthToMoonMission ||
      window.omnieng?.domains?.aerospace?.simulateEarthToMoonMission;
    return fn?.({
      presetId: 'lunar_crew_heavy',
      launchSiteId: 'ksc_lc39a',
      siteId: 'ksc_lc39a',
      enableEarthRotation: true,
      enableMoonGravity: true
    });
  });

  addProbe('LQR Riccati synthesis', async () =>
    window.omniEngAPI?.synthesizeLQR?.({
      A: [
        [0, 1],
        [0, 0]
      ],
      B: [[0], [1]],
      Q: [
        [1, 0],
        [0, 1]
      ],
      R: [[1]],
      maxIter: 50,
      tolerance: 1e-6
    })
  );

  addProbe('MPC active-set QP', async () =>
    window.omniEngAPI?.solveMPC?.({
      options: {
        A: [
          [1, 0.1],
          [0, 1]
        ],
        B: [[0], [0.1]],
        C: [[1, 0]],
        predictionHorizon: 10,
        controlHorizon: 3,
        Q: [1],
        R: [0.1],
        Rdelta: [0.01],
        uMin: [-10],
        uMax: [10],
        deltaUMax: [5],
        initialControl: [0]
      },
      x0: [0, 0],
      yRef: [1]
    })
  );

  addProbe('State-space LTI simulation', async () =>
    window.omniEngAPI?.solveStateSpaceLTI?.({
      A: [
        [0, 1],
        [-2, -3]
      ],
      B: [[0], [1]],
      C: [[1, 0]],
      D: [[0]],
      initialX: [0, 0],
      tEnd: 2.0,
      dt: 0.01
    })
  );

  addProbe('Extended Kalman filter estimate', async () =>
    window.omniEngAPI?.estimateEKF?.({
      dt: 0.01,
      gyro: [0, 0, 0],
      accel: [0, 0, -9.80665],
      recordTrajectory: true
    })
  );

  addProbe('Robotics forward kinematics', async () =>
    omniApiOrWarn('runRoboticsOperation')?.runRoboticsOperation?.({
      operation: 'forward_kinematics',
      parameters: { preset: 'UR5E', jointAnglesRad: [0, 0, 0, 0, 0, 0] }
    })
  );

  addProbe('Robotics inverse kinematics', async () =>
    omniApiOrWarn('runRoboticsOperation')?.runRoboticsOperation?.({
      operation: 'inverse_kinematics',
      parameters: { preset: 'UR5E', targetPose: { position: [0.3, 0.2, 0.5] } }
    })
  );

  addProbe('Robotics inverse dynamics', async () =>
    omniApiOrWarn('runRoboticsOperation')?.runRoboticsOperation?.({
      operation: 'inverse_dynamics',
      parameters: {
        preset: 'UR5E',
        jointAnglesRad: [0, 0, 0, 0, 0, 0],
        qd: [0, 0, 0, 0, 0, 0],
        qdd: [0.1, 0, 0, 0, 0, 0],
        linkDynamics: Array.from({ length: 6 }, () => ({
          mass: 1.5,
          com: [0, 0, 0],
          inertia: [
            [0.01, 0, 0],
            [0, 0.01, 0],
            [0, 0, 0.01]
          ]
        })),
        gravity: [0, 0, -9.81],
        externalWrench: [0, 0, 0, 0, 0, 0]
      }
    })
  );

  addProbe('Robotics trajectory planning', async () =>
    omniApiOrWarn('runRoboticsOperation')?.runRoboticsOperation?.({
      operation: 'trajectory_plan',
      parameters: {
        preset: 'UR5E',
        q0: [0, 0, 0, 0, 0, 0],
        qf: [0.5, -0.3, 0.2, 0, 0.1, 0],
        duration: 2.0,
        numSteps: 10
      }
    })
  );

  addProbe('URDF parsing', async () =>
    omniApiOrWarn('runRoboticsOperation')?.runRoboticsOperation?.({
      operation: 'parse_urdf',
      parameters: {
        urdf: '<robot name="probe"><link name="base_link"><inertial><mass value="2.0"/><origin xyz="0 0 0"/><inertia ixx="0.02" ixy="0" ixz="0" iyy="0.02" iyz="0" izz="0.02"/></inertial></link><link name="link_1"><inertial><mass value="1.0"/><origin xyz="0 0 0.1"/><inertia ixx="0.01" ixy="0" ixz="0" iyy="0.01" iyz="0" izz="0.01"/></inertial></link><joint name="j1" type="revolute"><parent link="base_link"/><child link="link_1"/><origin xyz="0 0 0.1" rpy="0 0 0"/><axis xyz="0 0 1"/><limit lower="-3.14" upper="3.14" effort="50" velocity="2"/></joint></robot>'
      }
    })
  );

  addProbe('MCMM static timing analysis', async () =>
    window.omniEngAPI?.runMcmmSTA?.({
      clockPeriodNs: 10,
      logicDelayTypNs: 1.2,
      clockSkewNs: 0.15,
      tCqTypNs: 0.1,
      tSetupTypNs: 0.08,
      tHoldTypNs: 0.05,
      corners: [
        { name: 'SS', voltage: 0.9, temperatureC: 125, processScale: 1.2 },
        { name: 'TT', voltage: 1.0, temperatureC: 25, processScale: 1.0 },
        { name: 'FF', voltage: 1.1, temperatureC: 0, processScale: 0.85 }
      ]
    })
  );

  addProbe('GDSII export', async () =>
    window.omniEngAPI?.exportGdsii?.({
      libName: 'PROBE_LIB',
      userUnits: 0.001,
      dbUnits: 1e-9,
      topCell: 'PROBE_CELL',
      polygons: [
        {
          layer: 1,
          datatype: 0,
          points: [
            { x: 0, y: 0 },
            { x: 1000, y: 0 },
            { x: 1000, y: 500 },
            { x: 0, y: 500 }
          ]
        }
      ]
    })
  );

  addProbe('3D parasitic extraction estimate', async () =>
    window.omniEngAPI?.extractPex3D?.({
      lengthUm: 10,
      widthUm: 1,
      thicknessUm: 0.5,
      spacingUm: 0.5,
      dielectricHeightUm: 0.8,
      dielectricPermittivity: 3.9,
      resistivityOhmM: 2.82e-8
    })
  );

  addProbe('Signal integrity crosstalk', async () =>
    window.omniEngAPI?.evaluateSignalIntegrityPower?.({
      kind: 'signal',
      spec: {
        aggressorVoltageSwingV: 1.0,
        aggressorTransitionTimePs: 50,
        couplingCapacitanceFf: 15,
        victimGroundCapacitanceFf: 60,
        victimDriverResistanceOhms: 50,
        noiseMarginThresholdV: 0.25
      }
    })
  );

  addProbe('Power-grid IR drop estimate', async () =>
    window.omniEngAPI?.evaluateSignalIntegrityPower?.({
      kind: 'power',
      vdd: 1.0,
      maxDropThresholdPercent: 10,
      metalThickness: 1e-6,
      rows: 3,
      cols: 3,
      pitchX: 1e-4,
      pitchY: 1e-4,
      sheetRho: 0.05,
      wireWidth: 1e-6,
      padNodeIds: [0],
      currentLoads: [{ nodeId: 8, current: 1e-4 }]
    })
  );

  addProbe('Wavefront PSF/MTF evaluation', async () =>
    window.omniEngAPI?.evaluateWavefrontPSF?.({
      gridSize: 64,
      wavelengthUm: 0.55,
      fNumber: 2.0,
      defocusWaves: 0.0,
      sphericalWaves: 0.0
    })
  );

  addProbe('Thin-film coating evaluation', async () =>
    window.omniEngAPI?.evaluateThinFilmCoating?.({
      substrateIndex: 1.52,
      incidentIndex: 1.0,
      layers: [
        { refractiveIndex: 1.38, thicknessNm: 99.6 },
        { refractiveIndex: 2.35, thicknessNm: 58.5 }
      ],
      wavelengthNm: 550,
      thetaDeg: 0
    })
  );

  addProbe('Peng-Robinson VLE flash', async () =>
    window.omniEngAPI?.flashPengRobinson?.({
      components: [
        {
          name: 'Methane',
          criticalTemperatureK: 190.56,
          criticalPressurePa: 45.99e5,
          acentricFactor: 0.011,
          provenance: { source: 'DIPPR / NIST Chemistry WebBook', license: 'Open' }
        },
        {
          name: 'Ethane',
          criticalTemperatureK: 305.32,
          criticalPressurePa: 48.72e5,
          acentricFactor: 0.099,
          provenance: { source: 'DIPPR / NIST Chemistry WebBook', license: 'Open' }
        }
      ],
      k_ij: [
        [0, 0.005],
        [0.005, 0]
      ],
      z: [0.5, 0.5],
      T: 280,
      P: 3e6,
      maxIter: 50,
      tol: 1e-8
    })
  );

  addProbe('TEMA heat-exchanger rating', async () =>
    window.omniEngAPI?.rateTemaHeatExchanger?.({
      geom: { Ds: 0.5, do: 0.01905, Pt: 0.0254, L: 3.0, B: 0.25, Bc: 0.2, Nt: 200 },
      fluid: { massFlow: 20, rho: 995, mu: 0.0008, Cp: 4180, k: 0.62 }
    })
  );

  addProbe('PDM lifecycle-rule validation', async () =>
    window.omniEngAPI?.validateLifecycle?.({
      item: { partNumber: 'PRB-001', name: 'Probe Part', lifecycleState: 'in_work' }
    })
  );

  addProbe('HPC local parallel dispatch', async () =>
    omniApiOrWarn('hpcExecuteLocalParallel')?.hpcExecuteLocalParallel?.({
      taskType: 'WASM_SIMD_BLAS',
      payload: { operation: 'dotProduct', a: [1, 2, 3, 4], b: [5, 6, 7, 8] }
    })
  );

  addProbe('HPC storage-use estimate', async () =>
    omniApiOrWarn('hpcPlanOutOfCore')?.hpcPlanOutOfCore?.({
      dofCount: 100000,
      availableRamBytes: 8e9,
      assumptions: { matrixNonzerosPerDof: 20, factorEntriesPerDof: 200 }
    })
  );

  addProbe('Sparse Cholesky solve', async () =>
    window.omniEngAPI?.solveSparseCholesky?.({
      N: 3,
      triplets: [
        [0, 0, 4],
        [1, 1, 9],
        [2, 2, 16]
      ],
      b: [4, 9, 16]
    })
  );

  addProbe('Sparse ordering report', async () => window.omniEngAPI?.solveSparseOrdering?.({ N: 40 }));

  addProbe('PCG dense solve', async () =>
    window.omniEngAPI?.solvePcgDense?.({
      method: 'pcg',
      A: [
        [4, 1],
        [1, 3]
      ],
      b: [1, 2]
    })
  );

  addProbe('Gaussian dense solve', async () =>
    window.omniEngAPI?.solvePcgDense?.({
      method: 'gaussian',
      A: [
        [4, 1],
        [1, 3]
      ],
      b: [1, 2]
    })
  );

  addProbe('ASME stress screen', async () =>
    window.omniEngAPI?.evaluateASMEVIIIDiv2?.({
      sclPoints: [
        { x: -10.0, stressMpa: 120 },
        { x: 10.0, stressMpa: 150 }
      ],
      wallThicknessMm: 20.0,
      allowableStressS: 138,
      allowableStressSource: 'Caller-supplied screening limit',
      isSecondaryThermal: false
    })
  );

  addProbe('Artifact SHA-256 hash', async () =>
    window.omniEngAPI?.hashArtifactSha256?.({ content: 'engineering probe artifact' })
  );

  addProbe('Diagnostic maturity report', async () => window.omniEngAPI?.generateMaturityReport?.({}));

  addProbe('CAS blob store + retrieve', async () => {
    const added = await window.omniEngAPI?.addBlob?.({
      content: 'engineering probe artifact',
      mimeType: 'text/plain'
    });
    const blobHash = typeof added?.hash === 'string' ? added.hash : added?.hash?.hash;
    if (!added?.success || !blobHash) return added;
    return window.omniEngAPI?.getBlob?.({ hash: blobHash });
  });

  addProbe('Ledger integrity verification', async () => window.omniEngAPI?.verifyLedger?.());

  addProbe('Stenographer proposals', async () => window.omniEngAPI?.getProposals?.());

  document.body.appendChild(section);
});
