/**
 * OmniEng Modeless Docking Panel Manager
 *
 * Replaces blocking modal dialogs with flexible CAD workstation docking panels:
 *   - Allows tools (Optics, SPICE Scope, Flowsheet PFD, Healer, ASME Report, CAD Diff)
 *     to be docked into Left Sidebar, Right Inspector, Bottom Dock, or Float.
 *   - Supports layout saving and restoration to localStorage.
 *   - Supports tear-off to child window or modeless floating container.
 *   - Maintains compatibility with legacy modal IDs and test selectors.
 */

'use strict';

class DockingManager {
  constructor() {
    this.panels = new Map();
    this.dockSlots = {
      left: null,
      right: null,
      bottom: null,
      floating: []
    };
    this.detachedWindows = new Map();
    this.storageKey = 'omnieng_workstation_dock_layout';
    this._syncChannel = null;
    this._themeListenerAttached = false;
    this._onThemeChange = null;
  }

  destroy() {
    if (this._onThemeChange && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('omni:theme-change', this._onThemeChange);
    }
    this._onThemeChange = null;
    this._themeListenerAttached = false;

    if (this._syncChannel) {
      try {
        this._syncChannel.onmessage = null;
        if (typeof this._syncChannel.close === 'function') {
          this._syncChannel.close();
        }
      } catch (_) {
        // ignore closed BroadcastChannel
      }
      this._syncChannel = null;
    }

    for (const childWin of this.detachedWindows.values()) {
      try {
        if (childWin && !childWin.closed && typeof childWin.close === 'function') {
          childWin.close();
        }
      } catch (_) {
        // ignore cross-window close failure
      }
    }
    this.detachedWindows.clear();
  }

  _currentTheme() {
    const isLight = typeof document !== 'undefined' && Boolean(document.body?.classList?.contains?.('theme-light'));
    return isLight ? 'light' : 'slate';
  }

  _attachThemeSync() {
    if (
      this._themeListenerAttached ||
      typeof document === 'undefined' ||
      typeof document.addEventListener !== 'function'
    ) {
      return;
    }
    this._themeListenerAttached = true;
    this._onThemeChange = (event) => {
      const theme = event?.detail?.theme === 'dark' ? 'slate' : event?.detail?.theme || this._currentTheme();
      const ch = this._syncChannel;
      if (ch) {
        try {
          ch.postMessage({ type: 'theme-change', theme });
        } catch (_) {
          // ignore closed channel
        }
      }
    };
    document.addEventListener('omni:theme-change', this._onThemeChange);
  }

  _getSyncChannel() {
    if (this._syncChannel) return this._syncChannel;
    if (typeof BroadcastChannel !== 'function') return null;
    try {
      const ch = new BroadcastChannel('omnieng-dock-sync');
      if (typeof ch.unref === 'function') ch.unref();
      ch.onmessage = (event) => {
        const msg = event?.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'panel-request-sync' && msg.panelId) {
          this.broadcastPanelState(msg.panelId);
        } else if (msg.type === 'panel-dock-back' && msg.panelId) {
          this.detachedWindows.delete(msg.panelId);
          this.openPanel(msg.panelId);
        }
      };
      this._syncChannel = ch;
      return ch;
    } catch (_) {
      return null;
    }
  }

  _extractSummaryRows(panel) {
    const rows = [];
    const seen = new Set();
    const pushRow = (rawLabel, rawValue) => {
      const label = String(rawLabel ?? '')
        .replace(/\s+/g, ' ')
        .trim();
      const value = String(rawValue ?? '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!label || !value) return;
      const key = `${label}::${value}`;
      if (seen.has(key) || rows.length >= 20) return;
      seen.add(key);
      rows.push({ label, value });
    };

    const el = panel?.element;
    if (el && typeof el.querySelectorAll === 'function') {
      const telemetryRows = el.querySelectorAll('.telemetry-row, .telemetry-card');
      for (const item of telemetryRows) {
        const labelEl = item.querySelector?.('.telemetry-label');
        const valueEl = item.querySelector?.('.telemetry-value');
        if (labelEl && valueEl) {
          pushRow(labelEl.textContent, valueEl.textContent);
        }
      }

      const tableRows = el.querySelectorAll('table tbody tr');
      for (const tr of tableRows) {
        const cells = tr.querySelectorAll?.('td, th') || [];
        if (cells.length >= 2) {
          pushRow(cells[0].textContent, cells[1].textContent);
        }
      }

      const statusNotes = el.querySelectorAll('.status-indicator, .sample-status');
      for (const statusEl of statusNotes) {
        const text = String(statusEl.textContent || '').trim();
        if (text) pushRow('Status', text.slice(0, 140));
      }

      const controls = el.querySelectorAll('input, select');
      for (const ctrl of controls) {
        if (rows.length >= 16) break;
        const val = ctrl.type === 'checkbox' ? (ctrl.checked ? 'enabled' : 'disabled') : ctrl.value;
        const label = ctrl.getAttribute?.('aria-label') || ctrl.title || ctrl.id || ctrl.name;
        if (label && val !== undefined && val !== '') {
          pushRow(label, val);
        }
      }
    }

    if (rows.length === 0 && panel) {
      pushRow('Panel ID', panel.id);
      pushRow('Preferred Dock', panel.preferredSlot || 'bottom');
      pushRow('State', panel.isOpen ? 'Active' : 'Detached');
    }

    return rows;
  }

  buildPanelSnapshot(panelId) {
    const panel = this.panels.get(panelId);
    if (!panel) return null;
    return {
      panelId: panel.id,
      title: panel.title,
      slot: panel.currentSlot || panel.preferredSlot || 'bottom',
      theme: this._currentTheme(),
      rows: this._extractSummaryRows(panel),
      updatedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    };
  }

  broadcastPanelState(panelId) {
    const snapshot = this.buildPanelSnapshot(panelId);
    if (!snapshot) return false;
    const ch = this._getSyncChannel();
    if (!ch) return false;
    try {
      ch.postMessage({ type: 'panel-snapshot', ...snapshot });
      return true;
    } catch (_) {
      return false;
    }
  }

  registerPanel(panelId, element, options = {}) {
    this._attachThemeSync();
    this.panels.set(panelId, {
      id: panelId,
      element,
      title: options.title || panelId,
      preferredSlot: options.preferredSlot || 'bottom',
      currentSlot: null,
      isOpen: false,
      floatingBounds: { top: 80, left: 100, width: 560, height: 480 },
      onOpen: options.onOpen || null,
      onClose: options.onClose || null
    });
  }

  _clampFloatingBounds(bounds) {
    if (!bounds || typeof bounds !== 'object') return;
    const vw =
      typeof window !== 'undefined' && Number.isFinite(window.innerWidth) && window.innerWidth > 0
        ? window.innerWidth
        : null;
    const vh =
      typeof window !== 'undefined' && Number.isFinite(window.innerHeight) && window.innerHeight > 0
        ? window.innerHeight
        : null;

    if (vw !== null) {
      const maxWidth = vw > 32 ? vw - 32 : vw;
      bounds.width = Math.min(Math.max(1, bounds.width), maxWidth);
      const maxLeft = Math.max(0, vw - bounds.width);
      bounds.left = Math.min(Math.max(0, bounds.left), maxLeft);
    } else {
      bounds.width = Math.max(1, bounds.width);
      bounds.left = Math.max(0, bounds.left);
    }

    if (vh !== null) {
      const maxHeight = vh > 48 ? vh - 48 : vh;
      bounds.height = Math.min(Math.max(1, bounds.height), maxHeight);
      const maxTop = Math.max(0, vh - bounds.height);
      bounds.top = Math.min(Math.max(0, bounds.top), maxTop);
    } else {
      bounds.height = Math.max(1, bounds.height);
      bounds.top = Math.max(0, bounds.top);
    }
  }

  openPanel(panelId, slot = null) {
    const panel = this.panels.get(panelId);
    if (!panel) return false;

    panel.currentSlot = slot || panel.preferredSlot;
    panel.isOpen = true;

    if (panel.element) {
      panel.element.classList.add('active');
      panel.element.setAttribute('data-dock-slot', panel.currentSlot);
      if (panel.currentSlot === 'floating') {
        this._clampFloatingBounds(panel.floatingBounds);
        panel.element.classList.add('dock-panel-floating');
        panel.element.style.top = `${panel.floatingBounds.top}px`;
        panel.element.style.left = `${panel.floatingBounds.left}px`;
        panel.element.style.width = `${panel.floatingBounds.width}px`;
        panel.element.style.height = `${panel.floatingBounds.height}px`;
      } else {
        panel.element.classList.remove('dock-panel-floating');
        panel.element.style.top = '';
        panel.element.style.left = '';
        panel.element.style.width = '';
        panel.element.style.height = '';
      }
    }

    if (panel.onOpen) {
      panel.onOpen(panel);
    }
    this.saveLayout();
    return true;
  }

  closePanel(panelId) {
    const panel = this.panels.get(panelId);
    if (!panel) return false;

    panel.isOpen = false;
    if (panel.element) {
      panel.element.classList.remove('active');
      panel.element.classList.remove('dock-panel-floating');
      panel.element.style.top = '';
      panel.element.style.left = '';
      panel.element.style.width = '';
      panel.element.style.height = '';
    }

    if (panel.onClose) {
      panel.onClose(panel);
    }
    this.saveLayout();
    return true;
  }

  togglePanel(panelId, slot = null) {
    const panel = this.panels.get(panelId);
    if (!panel) return false;

    if (panel.isOpen) {
      return this.closePanel(panelId);
    } else {
      return this.openPanel(panelId, slot);
    }
  }

  floatPanel(panelId, bounds = {}) {
    const panel = this.panels.get(panelId);
    if (!panel) return false;

    if (bounds && typeof bounds === 'object') {
      for (const key of ['top', 'left', 'width', 'height']) {
        const val = bounds[key];
        if (Number.isFinite(val) && ((key !== 'width' && key !== 'height') || val > 0)) {
          panel.floatingBounds[key] = val;
        }
      }
    }
    this._clampFloatingBounds(panel.floatingBounds);
    return this.openPanel(panelId, 'floating');
  }

  tearOffPanel(panelId) {
    const panel = this.panels.get(panelId);
    if (!panel) return false;

    this._attachThemeSync();
    const ch = this._getSyncChannel();
    const snapshot = this.buildPanelSnapshot(panelId);
    const existingWin = this.detachedWindows.get(panelId);
    if (existingWin && !existingWin.closed) {
      existingWin.focus?.();
      this.broadcastPanelState(panelId);
      return true;
    }

    // Check if electron window opening is available, else float
    if (typeof window !== 'undefined' && window.open) {
      const params = new URLSearchParams({
        panelId: panel.id,
        title: snapshot?.title || panel.title,
        slot: snapshot?.slot || panel.preferredSlot || 'floating',
        theme: snapshot?.theme || this._currentTheme()
      });
      if (snapshot?.rows?.length) {
        const compactRows = snapshot.rows.slice(0, 12);
        const encoded = JSON.stringify(compactRows);
        if (encoded.length <= 1500) {
          params.set('summary', encoded);
        }
      }
      const childWin = window.open(
        `ui/panel_host.html?${params.toString()}`,
        `Omni_${panelId}`,
        'width=600,height=500,resizable=yes'
      );
      if (childWin) {
        this.detachedWindows.set(panelId, childWin);
        if (ch && snapshot) {
          try {
            ch.postMessage({ type: 'panel-snapshot', ...snapshot });
          } catch (_) {
            // ignore channel post error
          }
        }
        this.closePanel(panelId);
        return true;
      }
    }
    return this.floatPanel(panelId);
  }

  isPanelOpen(panelId) {
    const panel = this.panels.get(panelId);
    return panel ? panel.isOpen : false;
  }

  getActivePanels() {
    return Array.from(this.panels.values())
      .filter((p) => p.isOpen)
      .map((p) => ({ id: p.id, title: p.title, slot: p.currentSlot }));
  }

  saveLayout() {
    try {
      if (typeof localStorage === 'undefined') return;
      const layout = {};
      for (const [id, panel] of this.panels.entries()) {
        layout[id] = {
          isOpen: panel.isOpen,
          slot: panel.currentSlot,
          floatingBounds: panel.floatingBounds
        };
      }
      localStorage.setItem(this.storageKey, JSON.stringify(layout));
    } catch (_) {}
  }

  restoreLayout() {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(this.storageKey);
      if (!raw) return;
      const layout = JSON.parse(raw);
      if (!layout || typeof layout !== 'object' || Array.isArray(layout)) return;
      const validSlots = new Set(['left', 'right', 'bottom', 'floating']);
      for (const [id, state] of Object.entries(layout)) {
        const panel = this.panels.get(id);
        if (!panel || !state || typeof state !== 'object' || Array.isArray(state) || state.isOpen !== true) {
          continue;
        }
        if (state.floatingBounds && typeof state.floatingBounds === 'object' && !Array.isArray(state.floatingBounds)) {
          for (const key of ['top', 'left', 'width', 'height']) {
            const val = state.floatingBounds[key];
            if (Number.isFinite(val) && ((key !== 'width' && key !== 'height') || val > 0)) {
              panel.floatingBounds[key] = val;
            }
          }
        }
        const slot = typeof state.slot === 'string' && validSlots.has(state.slot) ? state.slot : null;
        this.openPanel(id, slot);
      }
    } catch (_) {}
  }
}

// Support both CommonJS and browser window
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { DockingManager };
}
if (typeof window !== 'undefined') {
  window.DockingManager = DockingManager;
}
