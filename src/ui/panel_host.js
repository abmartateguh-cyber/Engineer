'use strict';

(function initDetachedPanelHost() {
  const urlParams = new URLSearchParams(typeof window !== 'undefined' && window.location ? window.location.search : '');
  const panelId = urlParams.get('panelId') || 'Unknown Panel';
  const defaultTitle = panelId.replace('modal-', '').replace(/-/g, ' ').toUpperCase();
  const initialTitle = urlParams.get('title') || defaultTitle;
  const initialSlot = urlParams.get('slot') || 'floating';

  function readStoredTheme() {
    try {
      if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
        return localStorage.getItem('omnieng.theme');
      }
    } catch (_) {
      // storage unavailable
    }
    return null;
  }

  const THEME_MAP = new Map([
    ['high-contrast', { key: 'high-contrast', label: 'High Contrast', isLight: false, isHighContrast: true }],
    ['theme-high-contrast', { key: 'high-contrast', label: 'High Contrast', isLight: false, isHighContrast: true }],
    ['hc', { key: 'high-contrast', label: 'High Contrast', isLight: false, isHighContrast: true }],
    ['slate', { key: 'slate', label: 'Studio Slate', isLight: false, isHighContrast: false }],
    ['dark', { key: 'slate', label: 'Studio Slate', isLight: false, isHighContrast: false }],
    ['light', { key: 'light', label: 'Daylight', isLight: true, isHighContrast: false }],
    ['theme-light', { key: 'light', label: 'Daylight', isLight: true, isHighContrast: false }],
    ['daylight', { key: 'light', label: 'Daylight', isLight: true, isHighContrast: false }]
  ]);

  let currentTheme = urlParams.get('theme') || readStoredTheme() || 'light';

  function applyTheme(theme) {
    const entry = THEME_MAP.get(theme) || THEME_MAP.get('light');
    currentTheme = entry.key;
    if (typeof document !== 'undefined' && document.body?.classList) {
      document.body.classList.toggle('theme-light', entry.isLight);
      document.body.classList.toggle('theme-high-contrast', entry.isHighContrast);
    }
  }

  function parseInitialSummary() {
    const raw = urlParams.get('summary');
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((row) => row && typeof row === 'object' && typeof row.label === 'string')
        .map((row) => ({ label: row.label, value: row.value === undefined ? '' : String(row.value) }));
    } catch (_) {
      return [];
    }
  }

  let currentSnapshot = {
    panelId,
    title: initialTitle,
    slot: initialSlot,
    rows: parseInitialSummary(),
    source: 'url-fallback',
    updatedAt: null
  };

  function createEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  function renderPanelSummary(snapshot) {
    currentSnapshot = {
      panelId: snapshot.panelId || panelId,
      title: snapshot.title || initialTitle,
      slot: snapshot.slot || initialSlot,
      rows: Array.isArray(snapshot.rows) ? snapshot.rows : [],
      source: snapshot.source || 'broadcast',
      updatedAt: snapshot.updatedAt || null
    };

    const panelTitle = document.getElementById('panel-title');
    if (panelTitle) {
      panelTitle.textContent = currentSnapshot.title.toUpperCase();
    }
    if (typeof document !== 'undefined') {
      document.title = `OmniEng - ${currentSnapshot.title}`;
    }

    const contentHost = document.getElementById('panel-content-host');
    if (!contentHost || typeof document?.createElement !== 'function') return;

    const card = createEl('div', 'panel-summary-card');
    const header = createEl('div', 'panel-summary-header');
    header.appendChild(createEl('span', 'panel-summary-title', currentSnapshot.title));
    header.appendChild(createEl('span', 'panel-summary-badge', `Detached · ${currentSnapshot.slot}`));
    card.appendChild(header);

    const rowsWrap = createEl('div', 'panel-summary-rows');
    const displayRows =
      currentSnapshot.rows.length > 0
        ? currentSnapshot.rows
        : [
            { label: 'Panel ID', value: currentSnapshot.panelId },
            { label: 'Preferred Dock', value: currentSnapshot.slot },
            { label: 'Workspace Theme', value: THEME_MAP.get(currentTheme).label },
            { label: 'Sync Status', value: 'Awaiting live telemetry from main window' }
          ];

    for (const row of displayRows) {
      const rowEl = createEl('div', 'panel-summary-row');
      rowEl.appendChild(createEl('span', 'panel-summary-label', row.label));
      rowEl.appendChild(createEl('span', 'panel-summary-value', row.value));
      rowsWrap.appendChild(rowEl);
    }
    card.appendChild(rowsWrap);

    const noteText = currentSnapshot.updatedAt
      ? `Synced from main workstation (${currentSnapshot.source}) at ${currentSnapshot.updatedAt}.`
      : `Detached workstation inspector (${currentSnapshot.source}); experimental telemetry view.`;
    card.appendChild(createEl('div', 'panel-summary-note', noteText));

    if (typeof contentHost.replaceChildren === 'function') {
      contentHost.replaceChildren(card);
    } else {
      contentHost.appendChild(card);
    }
  }

  applyTheme(currentTheme);
  renderPanelSummary(currentSnapshot);

  let syncChannel = null;
  if (typeof BroadcastChannel === 'function') {
    try {
      syncChannel = new BroadcastChannel('omnieng-dock-sync');
      if (typeof syncChannel.unref === 'function') syncChannel.unref();
      syncChannel.onmessage = (event) => {
        const msg = event?.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'theme-change' && typeof msg.theme === 'string') {
          applyTheme(msg.theme);
          renderPanelSummary(currentSnapshot);
          return;
        }
        if (msg.type === 'panel-snapshot' && (!msg.panelId || msg.panelId === panelId)) {
          if (typeof msg.theme === 'string') applyTheme(msg.theme);
          renderPanelSummary({ ...msg, source: 'live-sync' });
        }
      };
      syncChannel.postMessage({ type: 'panel-request-sync', panelId });
    } catch (_) {
      syncChannel = null;
    }
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', (event) => {
      if (event?.key === 'omnieng.theme' && typeof event.newValue === 'string') {
        applyTheme(event.newValue);
        renderPanelSummary(currentSnapshot);
      }
    });
  }

  const btnDockBack = document.getElementById('btn-dock-back');
  if (btnDockBack && typeof btnDockBack.addEventListener === 'function') {
    btnDockBack.addEventListener('click', () => {
      try {
        syncChannel?.postMessage({ type: 'panel-dock-back', panelId });
        syncChannel?.close?.();
      } catch (_) {
        // ignore channel shutdown error
      }
      if (typeof window !== 'undefined' && typeof window.close === 'function') {
        window.close();
      }
    });
  }
})();
