/**
 * OmniEng Diagnostics Console (Stage 2 item 2).
 *
 * Collapsible multi-tab console view: System Log, Solver Telemetry, V&V
 * Evidence, and OmniAI Assistant. DOM-built only (no innerHTML), namespaced
 * `.diagconsole-*` classes, deterministic (no Math.random). Reads live data
 * through the existing `omniEngAPI` IPC surface where available; otherwise it
 * reports honestly that no active session exists.
 */
'use strict';

(function attachDiagnosticsConsoleView(global) {
  const TABS = Object.freeze([
    { key: 'system-log', label: 'System Log' },
    { key: 'solver-telemetry', label: 'Solver Telemetry' },
    { key: 'vv-evidence', label: 'V&V Evidence' },
    { key: 'omniai-assistant', label: 'OmniAI Assistant' }
  ]);

  const MAX_LOG_LINES = 200;
  const PRE = 'diagconsole';
  const cls = (name) => `${PRE}-${name}`;

  function createElement(documentRef, tag, className, text) {
    const el = documentRef.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  function createCollapseIndicator(documentRef, collapsed) {
    const iconName = collapsed ? 'chevronRight' : 'chevronDown';
    const createSvgFn = global?.OmniIcons?.createSvgElement;
    if (typeof createSvgFn === 'function') {
      try {
        const svgEl = createSvgFn(iconName);
        if (svgEl && typeof svgEl === 'object') return svgEl;
      } catch (_) {
        // try (documentRef, iconName) signature below
      }
      try {
        const svgEl = createSvgFn(documentRef, iconName);
        if (svgEl && typeof svgEl === 'object') return svgEl;
      } catch (_) {
        // fall through to safe local SVG or span fallback
      }
    }

    if (typeof documentRef.createElementNS === 'function') {
      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = documentRef.createElementNS(svgNS, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', '14');
      svg.setAttribute('height', '14');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '1.75');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      svg.setAttribute('class', 'icon-svg diagconsole-chevron-svg');
      svg.setAttribute('aria-hidden', 'true');
      const polyline = documentRef.createElementNS(svgNS, 'polyline');
      polyline.setAttribute('points', collapsed ? '9 18 15 12 9 6' : '6 9 12 15 18 9');
      svg.appendChild(polyline);
      return svg;
    }

    const fallback = createElement(
      documentRef,
      'span',
      `${cls('collapse-fallback')} ${collapsed ? 'is-collapsed' : 'is-expanded'}`
    );
    fallback.setAttribute('aria-hidden', 'true');
    return fallback;
  }

  function formatTime(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  function createKeyValueRow(documentRef, label, value) {
    const row = createElement(documentRef, 'div', cls('row'));
    const labelEl = createElement(documentRef, 'span', cls('row-label'), label);
    const valueEl = createElement(documentRef, 'span', cls('row-value'), value);
    row.appendChild(labelEl);
    row.appendChild(valueEl);
    return row;
  }

  function showPlaceholder(documentRef, container, text) {
    container.replaceChildren();
    container.appendChild(createElement(documentRef, 'div', cls('placeholder'), text));
  }

  let activeSession = null;
  let activeGlobalErrorTarget = null;
  let activeErrorHandler = null;
  let activeRejectionHandler = null;

  function appendLog(source, message, level) {
    if (!activeSession) return { success: false, error: 'Diagnostics console is not mounted.' };
    activeSession.logLine(source, message, level);
    return { success: true };
  }

  function mount(documentRef, root, api, options = {}) {
    if (!root || !documentRef?.createElement) {
      return { success: false, error: 'Diagnostics console root unavailable.' };
    }

    if (
      activeGlobalErrorTarget &&
      typeof activeGlobalErrorTarget.removeEventListener === 'function'
    ) {
      if (activeErrorHandler) activeGlobalErrorTarget.removeEventListener('error', activeErrorHandler);
      if (activeRejectionHandler) {
        activeGlobalErrorTarget.removeEventListener('unhandledrejection', activeRejectionHandler);
      }
      activeGlobalErrorTarget = null;
      activeErrorHandler = null;
      activeRejectionHandler = null;
    }

    const initialCollapsed = options.collapsed === true;
    const session = {
      buffers: [],
      activeTab: TABS[0].key,
      collapsed: initialCollapsed,
      telemetryReqSeq: 0,
      evidenceReqSeq: 0,
      assistantReqSeq: 0,
      logLine(source, message, level) {
        const entry = {
          time: formatTime(new Date()),
          source: String(source),
          message: String(message),
          level: level || 'info'
        };
        this.buffers.push(entry);
        if (this.buffers.length > MAX_LOG_LINES) this.buffers.shift();

        const line = createElement(documentRef, 'div', `${cls('log-line')} ${cls(`level-${entry.level}`)}`);
        const timeEl = createElement(documentRef, 'span', cls('log-time'), entry.time);
        const sourceEl = createElement(documentRef, 'span', cls('log-source'), entry.source);
        const messageEl = createElement(documentRef, 'span', cls('log-message'), entry.message);
        line.appendChild(timeEl);
        line.appendChild(sourceEl);
        line.appendChild(messageEl);
        logView.appendChild(line);
        logView.scrollTop = logView.scrollHeight;
      }
    };

    const view = createElement(documentRef, 'section', cls('view'));
    if (initialCollapsed) view.classList.add('is-collapsed');
    root.classList?.toggle?.('expanded', !initialCollapsed);

    const header = createElement(documentRef, 'div', cls('header'));
    const collapseBtn = createElement(documentRef, 'button', cls('collapse-btn'));
    collapseBtn.type = 'button';

    function updateCollapseButton(collapsed) {
      const indicator = createCollapseIndicator(documentRef, collapsed);
      if (typeof collapseBtn.replaceChildren === 'function') {
        collapseBtn.replaceChildren(indicator);
      } else {
        collapseBtn.textContent = '';
        if (Array.isArray(collapseBtn.children)) collapseBtn.children.length = 0;
        collapseBtn.appendChild(indicator);
      }
      collapseBtn.classList?.toggle?.('is-expanded', !collapsed);
      collapseBtn.setAttribute('aria-expanded', String(!collapsed));
      collapseBtn.setAttribute('aria-label', collapsed ? 'Expand Diagnostics Console' : 'Collapse Diagnostics Console');
      collapseBtn.title = collapsed ? 'Expand Diagnostics Console' : 'Collapse Diagnostics Console';
    }
    updateCollapseButton(initialCollapsed);

    const title = createElement(
      documentRef,
      'span',
      cls('title'),
      'Diagnostics Console (System Log · Telemetry · V&V)'
    );
    const statusDot = createElement(documentRef, 'span', cls('status-dot'));
    statusDot.setAttribute('role', 'status');
    statusDot.setAttribute('aria-label', 'Diagnostics active');
    header.appendChild(collapseBtn);
    header.appendChild(title);
    header.appendChild(statusDot);
    view.appendChild(header);

    const tabBar = createElement(documentRef, 'div', cls('tabbar'));
    tabBar.setAttribute('role', 'tablist');
    tabBar.hidden = initialCollapsed;
    view.appendChild(tabBar);

    const tabButtons = [];
    const panels = new Map();
    const tabData = new Map();

    for (const tab of TABS) {
      const isActive = tab.key === session.activeTab;
      const button = createElement(documentRef, 'button', cls('tab'), tab.label);
      button.type = 'button';
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', String(isActive));
      button.dataset.diagconsoleTab = tab.key;
      button.classList.toggle('is-active', isActive);
      tabBar.appendChild(button);
      tabButtons.push(button);
      tabData.set(tab.key, tab);

      const panel = createElement(documentRef, 'div', cls('panel'));
      panel.dataset.diagconsolePanel = tab.key;
      panel.setAttribute('role', 'tabpanel');
      panel.classList.toggle('is-active', isActive);
      panel.hidden = initialCollapsed || !isActive;
      panels.set(tab.key, panel);
      view.appendChild(panel);
    }

    // --- System Log panel ---
    const logPanel = panels.get('system-log');
    const logToolbar = createElement(documentRef, 'div', cls('toolbar'));
    const clearLogBtn = createElement(documentRef, 'button', cls('tool-btn'), 'Clear Log');
    clearLogBtn.type = 'button';
    logToolbar.appendChild(clearLogBtn);
    const logView = createElement(documentRef, 'div', cls('logview'));
    logPanel.appendChild(logToolbar);
    logPanel.appendChild(logView);

    clearLogBtn.addEventListener('click', () => {
      session.buffers.length = 0;
      logView.replaceChildren();
      session.logLine('system', 'System log cleared.', 'info');
    });

    // --- Solver Telemetry panel ---
    const telemetryPanel = panels.get('solver-telemetry');
    const telemetryToolbar = createElement(documentRef, 'div', cls('toolbar'));
    const telemetryRefreshBtn = createElement(documentRef, 'button', cls('tool-btn'), 'Refresh');
    telemetryRefreshBtn.type = 'button';
    telemetryToolbar.appendChild(telemetryRefreshBtn);
    const telemetryBody = createElement(documentRef, 'div', cls('telemetry'));
    telemetryPanel.appendChild(telemetryToolbar);
    telemetryPanel.appendChild(telemetryBody);

    function invokeApi(fn) {
      try {
        return Promise.resolve(fn());
      } catch (err) {
        return Promise.reject(err);
      }
    }

    function refreshTelemetry() {
      const seq = ++session.telemetryReqSeq;
      if (!api || (typeof api.getComputeTelemetry !== 'function' && typeof api.getClusterStatus !== 'function')) {
        showPlaceholder(
          documentRef,
          telemetryBody,
          'No active solver session. IPC telemetry routes are unavailable.'
        );
        session.logLine('solver-telemetry', 'No active solver session; telemetry routes unavailable.', 'warn');
        return;
      }
      telemetryBody.replaceChildren();
      telemetryBody.appendChild(createElement(documentRef, 'div', cls('panel-title'), 'Live solver telemetry'));
      telemetryRefreshBtn.disabled = true;

      const pending = [];

      if (typeof api.getComputeTelemetry === 'function') {
        pending.push(
          invokeApi(() => api.getComputeTelemetry())
            .then((response) => {
              if (seq !== session.telemetryReqSeq) return;
              const t = response?.telemetry;
              if (!t || !response || response.success !== true) {
                telemetryBody.appendChild(createKeyValueRow(documentRef, 'Compute host', 'no telemetry'));
                return;
              }
              telemetryBody.appendChild(
                createKeyValueRow(documentRef, 'Execution mode', String(t.executionMode ?? 'unavailable'))
              );
              telemetryBody.appendChild(createKeyValueRow(documentRef, 'Running jobs', String(t.runningCount ?? 0)));
              telemetryBody.appendChild(createKeyValueRow(documentRef, 'Queued jobs', String(t.queuedCount ?? 0)));
              telemetryBody.appendChild(createKeyValueRow(documentRef, 'Active jobs', String(t.activeCount ?? 0)));
              telemetryBody.appendChild(
                createKeyValueRow(documentRef, 'Heap used', `${t.heapUsedMb ?? 'unavailable'} MB`)
              );
              session.logLine('solver-telemetry', 'Compute host telemetry refreshed.', 'info');
            })
            .catch(() => {
              if (seq !== session.telemetryReqSeq) return;
              telemetryBody.appendChild(createKeyValueRow(documentRef, 'Compute host', 'query failed'));
            })
        );
      }

      if (typeof api.getClusterStatus === 'function') {
        pending.push(
          invokeApi(() => api.getClusterStatus())
            .then((response) => {
              if (seq !== session.telemetryReqSeq) return;
              if (!response || response.success !== true || response.configured !== true) {
                telemetryBody.appendChild(createKeyValueRow(documentRef, 'HPC cluster', 'no active session'));
                session.logLine('solver-telemetry', 'HPC cluster: no active session.', 'warn');
                return;
              }
              telemetryBody.appendChild(
                createKeyValueRow(
                  documentRef,
                  'HPC provider',
                  String(response.provider ?? response.status ?? 'configured')
                )
              );
              telemetryBody.appendChild(
                createKeyValueRow(documentRef, 'Scheduler', String(response.scheduler ?? 'unavailable'))
              );
              telemetryBody.appendChild(
                createKeyValueRow(documentRef, 'Cluster status', String(response.status ?? 'unknown'))
              );
              const jobs = response.telemetry?.jobs;
              if (jobs) {
                telemetryBody.appendChild(createKeyValueRow(documentRef, 'Job total', String(jobs.total ?? 0)));
              }
              session.logLine('solver-telemetry', 'HPC cluster telemetry refreshed.', 'info');
            })
            .catch(() => {
              if (seq !== session.telemetryReqSeq) return;
              telemetryBody.appendChild(createKeyValueRow(documentRef, 'HPC cluster', 'query failed'));
            })
        );
      }

      if (pending.length > 0) {
        Promise.allSettled(pending).finally(() => {
          if (seq === session.telemetryReqSeq) {
            telemetryRefreshBtn.disabled = false;
          }
        });
      } else {
        telemetryRefreshBtn.disabled = false;
      }
    }

    telemetryRefreshBtn.addEventListener('click', () => {
      refreshTelemetry();
      session.logLine('solver-telemetry', 'Manual telemetry refresh requested.', 'info');
    });

    // --- V&V Evidence panel ---
    const evidencePanel = panels.get('vv-evidence');
    const evidenceToolbar = createElement(documentRef, 'div', cls('toolbar'));
    const evidenceRefreshBtn = createElement(documentRef, 'button', cls('tool-btn'), 'Refresh');
    evidenceRefreshBtn.type = 'button';
    evidenceToolbar.appendChild(evidenceRefreshBtn);
    const evidenceBody = createElement(documentRef, 'div', cls('evidence'));
    evidencePanel.appendChild(evidenceToolbar);
    evidencePanel.appendChild(evidenceBody);

    function refreshEvidence() {
      const seq = ++session.evidenceReqSeq;
      const hasMaturity = typeof api?.getFeatureMaturity === 'function';
      const hasLedger =
        typeof api?.verifyLedger === 'function' || typeof api?.stenographerVerifyLedger === 'function';
      const hasBenchmarks = typeof api?.runVVBenchmarks === 'function';
      if (!api || (!hasMaturity && !hasLedger && !hasBenchmarks)) {
        showPlaceholder(documentRef, evidenceBody, 'No V&V evidence session. Verification routes are unavailable.');
        session.logLine('vv-evidence', 'No V&V evidence session; verification routes unavailable.', 'warn');
        return;
      }
      evidenceBody.replaceChildren();
      evidenceBody.appendChild(
        createElement(documentRef, 'div', cls('panel-title'), 'Verification & validation evidence')
      );
      evidenceRefreshBtn.disabled = true;

      const pending = [];

      if (hasMaturity) {
        pending.push(
          invokeApi(() => api.getFeatureMaturity())
            .then((response) => {
              if (seq !== session.evidenceReqSeq) return;
              const domains = response?.domains;
              if (!response || response.success !== true || !domains || typeof domains !== 'object') {
                evidenceBody.appendChild(createKeyValueRow(documentRef, 'Feature maturity', 'unavailable'));
                return;
              }
              const counts = {};
              for (const entry of Object.values(domains)) {
                const state = typeof entry?.state === 'string' ? entry.state : 'experimental';
                counts[state] = (counts[state] || 0) + 1;
              }
              const summary = Object.entries(counts)
                .map(([state, count]) => `${count} ${state}`)
                .join(' · ');
              evidenceBody.appendChild(createKeyValueRow(documentRef, 'Feature maturity', summary || 'experimental'));
            })
            .catch(() => {
              if (seq !== session.evidenceReqSeq) return;
              evidenceBody.appendChild(createKeyValueRow(documentRef, 'Feature maturity', 'query failed'));
            })
        );
      }

      if (hasLedger) {
        const verifyFn = api.verifyLedger || api.stenographerVerifyLedger;
        pending.push(
          invokeApi(() => verifyFn())
            .then((response) => {
              if (seq !== session.evidenceReqSeq) return;
              if (
                !response ||
                (response.success !== true && response.valid !== false && response.integrity?.valid !== false)
              ) {
                evidenceBody.appendChild(
                  createKeyValueRow(documentRef, 'Evidence ledger', 'verification unavailable')
                );
                return;
              }
              const isValid = Boolean(response && (response.valid === true || response.integrity?.valid === true));
              const state = isValid ? 'valid' : response.integrity?.status || 'invalid';
              evidenceBody.appendChild(createKeyValueRow(documentRef, 'Evidence ledger', state));
            })
            .catch(() => {
              if (seq !== session.evidenceReqSeq) return;
              evidenceBody.appendChild(createKeyValueRow(documentRef, 'Evidence ledger', 'query failed'));
            })
        );
      }

      if (hasBenchmarks) {
        pending.push(
          invokeApi(() => api.runVVBenchmarks())
            .then((response) => {
              if (seq !== session.evidenceReqSeq) return;
              if (!response || response.success !== true) {
                evidenceBody.appendChild(
                  createKeyValueRow(
                    documentRef,
                    'Released benchmark suite',
                    response?.error?.message || 'not configured'
                  )
                );
                return;
              }
              evidenceBody.appendChild(createKeyValueRow(documentRef, 'Released benchmark suite', 'passed'));
            })
            .catch(() => {
              if (seq !== session.evidenceReqSeq) return;
              evidenceBody.appendChild(createKeyValueRow(documentRef, 'Released benchmark suite', 'query failed'));
            })
        );
      }

      if (pending.length > 0) {
        Promise.allSettled(pending).finally(() => {
          if (seq === session.evidenceReqSeq) {
            evidenceRefreshBtn.disabled = false;
          }
        });
      } else {
        evidenceRefreshBtn.disabled = false;
      }
    }

    evidenceRefreshBtn.addEventListener('click', () => {
      refreshEvidence();
      session.logLine('vv-evidence', 'Manual evidence refresh requested.', 'info');
    });

    // --- OmniAI Assistant panel ---
    const assistantPanel = panels.get('omniai-assistant');
    const assistantBody = createElement(documentRef, 'div', cls('assistant'));
    const composer = createElement(documentRef, 'div', cls('composer'));
    const promptInput = createElement(documentRef, 'input', cls('prompt-input'));
    promptInput.type = 'text';
    promptInput.placeholder = 'Prompt OmniAI (legacy macro route)...';
    const sendBtn = createElement(documentRef, 'button', cls('send-btn'), 'Send');
    sendBtn.type = 'button';
    const assistantClearBtn = createElement(documentRef, 'button', cls('tool-btn'), 'Clear');
    assistantClearBtn.type = 'button';
    composer.appendChild(promptInput);
    composer.appendChild(sendBtn);
    composer.appendChild(assistantClearBtn);
    assistantPanel.appendChild(assistantBody);
    assistantPanel.appendChild(composer);

    const assistantAvailable = typeof api?.processAIPrompt === 'function';
    if (!assistantAvailable) {
      showPlaceholder(
        documentRef,
        assistantBody,
        'No OmniAI session. The assistant route is unavailable in this build.'
      );
      promptInput.disabled = true;
      sendBtn.disabled = true;
    }

    function appendAssistantTurn(role, text) {
      const bubble = createElement(documentRef, 'div', `${cls('chat-line')} ${cls(`role-${role}`)}`);
      const roleEl = createElement(documentRef, 'span', cls('chat-role'), role === 'user' ? 'you' : 'omniai');
      const textEl = createElement(documentRef, 'span', cls('chat-text'), text);
      bubble.appendChild(roleEl);
      bubble.appendChild(textEl);
      assistantBody.appendChild(bubble);
      assistantBody.scrollTop = assistantBody.scrollHeight;
    }

    function sendPrompt() {
      const promptText = promptInput.value.trim();
      if (!promptText || typeof api?.processAIPrompt !== 'function') return;
      const reqSeq = ++session.assistantReqSeq;
      appendAssistantTurn('user', promptText);
      promptInput.value = '';
      sendBtn.disabled = true;
      invokeApi(() => api.processAIPrompt(promptText, { source: 'diagnostics-console' }))
        .then((response) => {
          if (reqSeq !== session.assistantReqSeq) return;
          const message =
            response?.assistantMessage ||
            response?.status ||
            (response?.success === false ? response?.error?.message : '');
          appendAssistantTurn('assistant', message || 'No assistant response was produced.');
          session.logLine('omniai-assistant', 'OmniAI responded to prompt.', 'info');
        })
        .catch(() => {
          if (reqSeq !== session.assistantReqSeq) return;
          appendAssistantTurn('assistant', 'Assistant request failed; check the renderer console.');
          session.logLine('omniai-assistant', 'OmniAI request failed.', 'error');
        })
        .finally(() => {
          if (reqSeq === session.assistantReqSeq) {
            sendBtn.disabled = false;
          }
        });
    }

    sendBtn.addEventListener('click', sendPrompt);
    promptInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') sendPrompt();
    });
    assistantClearBtn.addEventListener('click', () => {
      session.assistantReqSeq++;
      sendBtn.disabled = typeof api?.processAIPrompt !== 'function';
      assistantBody.replaceChildren();
      session.logLine('omniai-assistant', 'Assistant history cleared.', 'info');
    });

    // --- Tab switching ---
    function switchTab(key) {
      if (!tabData.has(key)) return;
      session.activeTab = key;
      for (const button of tabButtons) {
        const isActive = button.dataset.diagconsoleTab === key;
        button.classList.toggle('is-active', isActive);
        button.setAttribute('aria-selected', String(isActive));
      }
      for (const [panelKey, panel] of panels.entries()) {
        const isActive = panelKey === key;
        panel.classList.toggle('is-active', isActive);
        panel.hidden = session.collapsed || !isActive;
      }
      if (key === 'solver-telemetry') refreshTelemetry();
      if (key === 'vv-evidence') refreshEvidence();
      session.logLine('system', `Switched to ${tabData.get(key).label} tab.`, 'info');
    }

    for (const button of tabButtons) {
      button.addEventListener('click', () => switchTab(button.dataset.diagconsoleTab));
    }

    // --- Collapse / expand ---
    function toggleCollapsed() {
      session.collapsed = !session.collapsed;
      view.classList.toggle('is-collapsed', session.collapsed);
      root.classList?.toggle?.('expanded', !session.collapsed);
      updateCollapseButton(session.collapsed);
      tabBar.hidden = session.collapsed;
      for (const [panelKey, panel] of panels.entries()) {
        const isActive = panelKey === session.activeTab;
        panel.hidden = session.collapsed || !isActive;
      }
      session.logLine(
        'system',
        session.collapsed ? 'Diagnostics Console collapsed.' : 'Diagnostics Console expanded.',
        'info'
      );
      if (typeof global.dispatchEvent === 'function' && typeof global.Event === 'function') {
        global.dispatchEvent(new global.Event('resize'));
      }
    }

    collapseBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      toggleCollapsed();
    });
    header.addEventListener('click', toggleCollapsed);

    // --- Global renderer error capture (System Log) ---
    if (options.attachGlobalListeners !== false && typeof global.addEventListener === 'function') {
      activeErrorHandler = (event) => {
        session.logLine('renderer', event?.message || 'Renderer runtime error', 'error');
      };
      activeRejectionHandler = (event) => {
        session.logLine('renderer', `Unhandled rejection: ${String(event?.reason ?? '')}`, 'error');
      };
      activeGlobalErrorTarget = global;
      global.addEventListener('error', activeErrorHandler);
      global.addEventListener('unhandledrejection', activeRejectionHandler);
    }

    root.replaceChildren(view);
    activeSession = session;
    session.logLine('system', 'Diagnostics Console initialized.', 'info');

    if (typeof api?.getComputeTelemetry === 'function') {
      refreshTelemetry();
    }

    return {
      success: true,
      tabs: TABS.map((tab) => tab.key),
      activeTab: session.activeTab
    };
  }

  const api = Object.freeze({
    TABS,
    appendLog,
    mount
  });

  if (global) global.OmniDiagnosticsConsoleView = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis === 'object' ? globalThis : window);
