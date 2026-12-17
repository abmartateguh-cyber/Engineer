'use strict';

/**
 * Exhaustive Headless Electron UI & Tool Audit Script.
 *
 * Usage:
 *   npx electron scripts/audit_every_tool_electron.js
 *   npm run audit:ui
 *
 * Launches both Electron (preload + ipcMain) and Web Workstation (HTTP /api/ipc)
 * BrowserWindows, instruments console errors, uncaught errors, unhandled
 * rejections, alert/confirm/prompt, blob downloads, and every IPC invocation,
 * then systematically clicks studios, menus, toolbar ribbons, viewport modes,
 * modals (P&ID Studio, EDA Studio, Optics, SPICE, PFD, eBOM, Diff, DLS,
 * Sketcher, Healer, Wizards), Command Palette items, Labs views, Diagnostics
 * Console tabs, and #industrial-capability-probes.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { app, BrowserWindow, ipcMain } = require('electron');

if (typeof app?.on !== 'function') {
  console.error(
    'ERROR: scripts/audit_every_tool_electron.js must be invoked via Electron, not plain Node.js.\n' +
      'Run: npx electron scripts/audit_every_tool_electron.js (or: npm run audit:ui)'
  );
  process.exit(1);
}

const REPO_ROOT = path.resolve(__dirname, '..');
const { createWorkstationServer } = require('../src/main/workstation_web_server');
const { registerAllIpcHandlers } = require('../src/main/ipc');

function wrapIpcHandlersForSpy(targetRegistry, ipcLog) {
  for (const [channel, fn] of Array.from(targetRegistry.entries())) {
    targetRegistry.set(channel, async (event, ...args) => {
      const start = Date.now();
      try {
        const result = await fn(event, ...args);
        ipcLog.push({
          channel,
          durationMs: Date.now() - start,
          ok: !(result && result.success === false && !result.cancelled),
          errorCode: result?.error?.code || null,
          errorMessage: result?.error?.message || null,
          argKeys: args[0] && typeof args[0] === 'object' ? Object.keys(args[0]).slice(0, 8) : typeof args[0]
        });
        return result;
      } catch (err) {
        ipcLog.push({
          channel,
          durationMs: Date.now() - start,
          ok: false,
          threw: true,
          errorMessage: err?.message || String(err)
        });
        throw err;
      }
    });
  }
}

async function setupBrowserHooks(win) {
  await win.webContents.executeJavaScript(`(() => {
    window.__AUDIT__ = {
      errors: [],
      rejections: [],
      alerts: [],
      confirms: [],
      prompts: [],
      downloads: [],
      prints: [],
      consoleErrors: []
    };
    window.addEventListener('error', (e) => {
      let extra = '';
      try {
        const msg = String(e.message || '');
        if (msg.includes('WebGLAttributes') && !window.__badGeomDumped && window.viewport3D && window.viewport3D.scene) {
          window.__badGeomDumped = true;
          const bad = [];
          window.viewport3D.scene.traverse((o) => {
            if (bad.length >= 4 || !o.geometry) return;
            const attrs = o.geometry.attributes || {};
            if (!attrs.position) {
              bad.push(o.type + ':' + (o.name || '') + ':NO_POSITION ud=' + JSON.stringify(o.userData || {}).slice(0, 120));
              return;
            }
            for (const [attrName, attr] of Object.entries(attrs)) {
              if (!attr || !attr.array || !ArrayBuffer.isView(attr.array)) {
                bad.push(
                  o.type +
                    ':' +
                    (o.name || '') +
                    ':' +
                    attrName +
                    ':' +
                    Object.prototype.toString.call(attr && attr.array) +
                    ' ud=' +
                    JSON.stringify(o.userData || {}).slice(0, 120)
                );
              }
            }
          });
          extra = ' BADGEOM:' + bad.join(' | ');
        }
      } catch (_) {}
      window.__AUDIT__.errors.push(
        String((e.error && e.error.stack) || e.message || e.error || 'error').slice(0, 3000) + extra.slice(0, 1500)
      );
    });
    window.addEventListener('unhandledrejection', (e) => {
      window.__AUDIT__.rejections.push(String(e.reason?.message || e.reason || 'rejection'));
    });
    window.alert = (msg) => { window.__AUDIT__.alerts.push(String(msg)); };
    window.confirm = (msg) => { window.__AUDIT__.confirms.push(String(msg)); return false; };
    window.prompt = (msg, def) => { window.__AUDIT__.prompts.push({ msg: String(msg), def }); return null; };
    if (typeof Window !== 'undefined' && Window.prototype) {
      Window.prototype.print = function () { window.__AUDIT__.prints.push('print'); };
    }
    window.print = () => { window.__AUDIT__.prints.push('print'); };
    const iframeCwDesc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow');
    if (iframeCwDesc && iframeCwDesc.get && iframeCwDesc.configurable) {
      Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
        configurable: true,
        enumerable: iframeCwDesc.enumerable,
        get() {
          const cw = iframeCwDesc.get.call(this);
          try {
            if (cw && !cw.__auditPrintPatched) {
              cw.print = () => { window.__AUDIT__.prints.push('iframe-print'); };
              cw.__auditPrintPatched = true;
            }
          } catch (_) {
            // cross-origin iframe guard
          }
          return cw;
        }
      });
    }
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download || (this.href && String(this.href).startsWith('blob:'))) {
        window.__AUDIT__.downloads.push({ download: this.download || '', href: String(this.href || '').slice(0, 64) });
        return;
      }
      return origClick.apply(this, arguments);
    };
  })()`);
}

async function runAuditSequence(win, modeName, ipcLog) {
  const pageErrors = [];
  const consoleErrors = [];
  const consoleWarnings = [];

  const onConsole = (_event, level, message, line, sourceId) => {
    if (level >= 3) {
      consoleErrors.push({ message, line, sourceId });
    } else if (level === 2) {
      consoleWarnings.push({ message, line, sourceId });
    }
  };
  win.webContents.on('console-message', onConsole);
  win.webContents.on('render-process-gone', (_e, details) => {
    pageErrors.push(`render-process-gone: ${JSON.stringify(details)}`);
  });

  await new Promise((r) => setTimeout(r, 900));
  await setupBrowserHooks(win);

  const report = {
    mode: modeName,
    boot: null,
    bootChecks: [],
    buttonScan: [],
    studios: [],
    menus: [],
    modals: [],
    probes: [],
    pidStudio: [],
    edaStudio: [],
    labsAndConsole: [],
    commandPalette: [],
    themeAndProject: []
  };

  // 1. Boot inventory
  report.boot = await win.webContents.executeJavaScript(`(() => {
    return {
      title: document.title,
      hasOmniEngAPI: Boolean(window.omniEngAPI),
      omniEngAPIKeys: window.omniEngAPI ? Object.keys(window.omniEngAPI).length : 0,
      hasElectronAPI: Boolean(window.electronAPI),
      hasViewport3D: Boolean(window.viewport3D),
      hasSchematicUI: Boolean(window.schematicUI),
      hasPidStudio: Boolean(window.pidStudio),
      bodyClasses: document.body.className,
      buttonCount: document.querySelectorAll('button').length,
      modalCount: document.querySelectorAll('.modal-overlay').length,
      probeCount: document.querySelectorAll('#industrial-capability-probes button').length,
      canvasWidth: document.getElementById('three-canvas')?.clientWidth || 0,
      canvasHeight: document.getElementById('three-canvas')?.clientHeight || 0,
      // Blank-first clean-boot inventory: start overlay shown, no model auto-loaded.
      startOverlayPresent: Boolean(document.getElementById('start-workspace-overlay')),
      startOverlayVisible: (() => {
        const el = document.getElementById('start-workspace-overlay');
        return Boolean(el && !el.hidden);
      })(),
      viewportCurrentMeshPresent: window.viewport3D ? window.viewport3D.currentMesh != null : null
    };
  })()`);

  const execWithTimeout = (code, timeoutMs = 12000) =>
    Promise.race([
      win.webContents.executeJavaScript(code),
      new Promise((_, reject) => setTimeout(() => reject(new Error(`Timeout after ${timeoutMs}ms`)), timeoutMs))
    ]);

  const runAction = async (label, jsBody) => {
    process.stderr.write(`  -> [${modeName}] ${label}\n`);
    const startIpc = ipcLog.length;
    let errStart = { e: 0, r: 0, d: 0, a: 0 };
    let res;
    try {
      errStart = await execWithTimeout(`({
        e: window.__AUDIT__.errors.length,
        r: window.__AUDIT__.rejections.length,
        d: window.__AUDIT__.downloads.length,
        a: window.__AUDIT__.alerts.length
      })`);
      res = await execWithTimeout(`(async () => {
        ${jsBody}
      })()`);
    } catch (err) {
      res = { thrown: err?.message || String(err) };
    }
    await new Promise((r) => setTimeout(r, 40));
    let endState = { errors: [], rejections: [], downloads: [], alerts: [] };
    try {
      endState = await execWithTimeout(`({
        errors: window.__AUDIT__.errors.slice(${errStart.e}),
        rejections: window.__AUDIT__.rejections.slice(${errStart.r}),
        downloads: window.__AUDIT__.downloads.slice(${errStart.d}),
        alerts: window.__AUDIT__.alerts.slice(${errStart.a})
      })`);
    } catch (_) {
      // page unresponsive
    }
    const ipcCalls = ipcLog.slice(startIpc);
    return { label, res, ipcCalls, ...endState };
  };

  // 1b. Blank-first boot contract (zero-mock upgrade): the start workspace
  // overlay is shown and no rocket/phone/default model is auto-loaded into
  // the viewport — models appear only when explicitly invoked (probed later).
  report.bootChecks.push(
    await runAction(
      'boot:blank-first',
      `
      const overlay = document.getElementById('start-workspace-overlay');
      if (!overlay || overlay.hidden) {
        throw new Error('Clean boot must show the start workspace overlay (blank-first)');
      }
      if (window.viewport3D && window.viewport3D.currentMesh) {
        throw new Error('Clean boot must not auto-load a viewport model (currentMesh present)');
      }
      return {
        startOverlayVisible: true,
        viewportCurrentMeshPresent: Boolean(window.viewport3D?.currentMesh)
      };
    `
    )
  );

  // 2. Test all Studios, subtabs, and sample cards
  const studioIds = await win.webContents.executeJavaScript(
    `Array.from(document.querySelectorAll('.studio-btn[data-studio]')).map(b => b.dataset.studio)`
  );
  for (const studioId of studioIds) {
    const entry = await runAction(
      `studio:${studioId}`,
      `
      const btn = document.querySelector('.studio-btn[data-studio="${studioId}"]');
      btn?.click();
      await new Promise(r => setTimeout(r, 120));
      const subtabs = Array.from(document.querySelectorAll('.sub-tab[data-subtab], .subtab-btn[data-subtab], [data-subtab]'));
      for (const st of subtabs) st.click();
      const activeStudio = document.querySelector('.studio-btn.active')?.dataset?.studio || null;
      if (activeStudio !== ${JSON.stringify(studioId)}) {
        throw new Error('Studio switch failed: expected activeStudio=' + ${JSON.stringify(studioId)} + ', got ' + activeStudio);
      }
      // Loading a sample intentionally switches to that sample's own studio.
      const cards = Array.from(document.querySelectorAll('#sample-catalog .sample-card, .sample-card'));
      const firstCardStudio = cards[0]?.dataset?.studio || null;
      if (cards.length > 0) cards[0].click();
      await new Promise(r => setTimeout(r, 80));
      const studioAfterSample = document.querySelector('.studio-btn.active')?.dataset?.studio || null;
      if (firstCardStudio && studioAfterSample !== firstCardStudio) {
        throw new Error('Sample load failed: expected activeStudio=' + firstCardStudio + ', got ' + studioAfterSample);
      }
      return {
        activeStudio,
        studioAfterSample,
        visibleModals: Array.from(document.querySelectorAll('.modal-overlay')).filter(m => getComputedStyle(m).display !== 'none').map(m => m.id),
        sampleCount: cards.length,
        subtabCount: subtabs.length,
        featureItems: document.querySelectorAll('#feature-tree .tree-item, #feature-tree-list > *').length
      };
    `
    );
    report.studios.push(entry);
  }

  // Return to consumer studio
  await win.webContents.executeJavaScript(`document.querySelector('.studio-btn[data-studio="consumer"]')?.click()`);

  // 3. Click every viewport mode tab (.v-mode-btn)
  const vModes = await win.webContents.executeJavaScript(
    `Array.from(document.querySelectorAll('.v-mode-btn')).map(b => b.id || b.dataset.mode || b.textContent.trim())`
  );
  for (let i = 0; i < vModes.length; i++) {
    report.buttonScan.push(
      await runAction(
        `v-mode[${i}]:${vModes[i]}`,
        `
        const btns = document.querySelectorAll('.v-mode-btn');
        btns[${i}]?.click();
        return { text: btns[${i}]?.textContent?.trim(), active: btns[${i}]?.classList?.contains('active') };
      `
      )
    );
  }
  await win.webContents.executeJavaScript(`document.querySelector('.v-mode-btn')?.click()`);

  // 4. Click every topbar menu dropdown item
  const menuItems = await win.webContents.executeJavaScript(`(() => {
    const out = [];
    document.querySelectorAll('.ws-menu-group').forEach((g, gi) => {
      const trig = g.querySelector('.ws-menu-trigger')?.textContent?.trim() || 'menu-' + gi;
      g.querySelectorAll('.ws-menu-dropdown button').forEach((b, bi) => {
        out.push({ gi, bi, id: b.id, text: b.textContent.trim(), trig });
      });
    });
    return out;
  })()`);

  for (const item of menuItems) {
    // Skip destructive/blocking dialogs like import/open if they click native file input synchronously without async? Wait: input.click() in Chromium is safe/async no-op in headless!
    const entry = await runAction(
      `menu:${item.trig}>${item.id || item.text}`,
      `
      const groups = document.querySelectorAll('.ws-menu-group');
      const g = groups[${item.gi}];
      const btn = g?.querySelectorAll('.ws-menu-dropdown button')[${item.bi}];
      if (btn) btn.click();
      // close any opened modal so subsequent clicks aren't blocked
      await new Promise(r => setTimeout(r, 80));
      const openModals = Array.from(document.querySelectorAll('.modal-overlay.active, .modal-overlay.open'))
        .concat(Array.from(document.querySelectorAll('.modal-overlay')).filter(m => getComputedStyle(m).display !== 'none'))
        .map(m => m.id);
      document.querySelectorAll('.modal-overlay .btn-close, .modal-overlay [id^="btn-close-"]').forEach(c => c.click());
      return { clickedId: btn?.id || null, openModals: [...new Set(openModals)] };
    `
    );
    report.menus.push(entry);
  }

  // 5. Click every #tools-menu button + ribbon/toolbar/HUD buttons
  const toolButtons = await win.webContents.executeJavaScript(`(() => {
    const selectors = [
      '.context-toolbar button:not(#btn-open-project):not(#btn-save-project)',
      '.viewport-toolbar button',
      '.hud-capsule button',
      '#tools-menu button',
      '.activity-rail button'
    ];
    const seen = new Set();
    const list = [];
    for (const sel of selectors) {
      document.querySelectorAll(sel).forEach(b => {
        if (!b.id || seen.has(b.id)) return;
        seen.add(b.id);
        list.push({ id: b.id, sel, text: b.textContent.trim() });
      });
    }
    return list;
  })()`);

  for (const tb of toolButtons) {
    const entry = await runAction(
      `button:${tb.id}`,
      `
      const el = document.getElementById(${JSON.stringify(tb.id)});
      if (!el) return { missing: true };
      const wasDisabled = el.disabled;
      el.click();
      await new Promise(r => setTimeout(r, 100));
      const openModals = Array.from(document.querySelectorAll('.modal-overlay'))
        .filter(m => getComputedStyle(m).display !== 'none')
        .map(m => m.id);
      document.querySelectorAll('.modal-overlay [id^="btn-close-"]').forEach(c => c.click());
      const probeOpen = document.getElementById('industrial-capability-probes')?.classList?.contains('is-open');
      return { id: el.id, wasDisabled, openModals, probeOpen, theme: document.body.className };
    `
    );
    report.buttonScan.push(entry);
  }

  // Test Save/Open/Undo/Redo explicitly with real CAD authoring round-trip
  report.themeAndProject.push(
    await runAction(
      'proj:cad-undo-redo-roundtrip',
      `
      document.querySelector('.studio-btn[data-studio="universal_cad"]')?.click();
      await new Promise(r => setTimeout(r, 100));
      document.getElementById('btn-add-box')?.click();
      await new Promise(r => setTimeout(r, 80));
      const undoBtn = document.getElementById('ribbon-btn-undo');
      const redoBtn = document.getElementById('ribbon-btn-redo');
      const countAfterAdd = window.viewport3D?.currentMesh?.children?.length ?? null;
      const undoEnabledAfterAdd = undoBtn ? !undoBtn.disabled : false;
      undoBtn?.click();
      await new Promise(r => setTimeout(r, 80));
      const countAfterUndo = window.viewport3D?.currentMesh?.children?.length ?? null;
      const redoEnabledAfterUndo = redoBtn ? !redoBtn.disabled : false;
      redoBtn?.click();
      await new Promise(r => setTimeout(r, 80));
      const countAfterRedo = window.viewport3D?.currentMesh?.children?.length ?? null;
      if (!undoBtn || !redoBtn || !undoEnabledAfterAdd || !redoEnabledAfterUndo) {
        throw new Error('Undo/Redo ribbon controls did not activate/toggle during CAD edit round-trip');
      }
      if (
        typeof countAfterAdd !== 'number' ||
        typeof countAfterUndo !== 'number' ||
        typeof countAfterRedo !== 'number' ||
        countAfterAdd < 1 ||
        countAfterUndo !== countAfterAdd - 1 ||
        countAfterRedo !== countAfterAdd
      ) {
        throw new Error(
          'CAD undo/redo mesh child count mismatch: add=' +
            countAfterAdd +
            ', undo=' +
            countAfterUndo +
            ', redo=' +
            countAfterRedo
        );
      }
      return { undoEnabledAfterAdd, redoEnabledAfterUndo, countAfterAdd, countAfterUndo, countAfterRedo };
    `
    )
  );
  for (const sysBtnId of ['ribbon-btn-undo', 'ribbon-btn-redo', 'ribbon-btn-save-project', 'ribbon-btn-open-project']) {
    report.themeAndProject.push(
      await runAction(
        `proj:${sysBtnId}`,
        `
        const el = document.getElementById(${JSON.stringify(sysBtnId)});
        if (!el) throw new Error('Missing button #' + ${JSON.stringify(sysBtnId)});
        el.click();
        await new Promise(r => setTimeout(r, 100));
        return { id: el.id, present: true, disabled: Boolean(el.disabled) };
      `
      )
    );
  }

  // Test both theme toggle buttons multiple times
  report.themeAndProject.push(
    await runAction(
      'theme:toggle-cycle',
      `
      const b1 = document.getElementById('btn-theme-toggle');
      const b2 = document.getElementById('btn-toggle-theme');
      const states = [document.body.className];
      if (b1) { b1.click(); states.push('after-b1-1:' + document.body.className); b1.click(); states.push('after-b1-2:' + document.body.className); }
      if (b2) { b2.click(); states.push('after-b2-1:' + document.body.className); b2.click(); states.push('after-b2-2:' + document.body.className); }
      // Check SVG themeIcon
      const iconHtml = document.getElementById('theme-icon')?.innerHTML || '';
      return { states, hasB1: Boolean(b1), hasB2: Boolean(b2), iconLen: iconHtml.length, bg: window.viewport3D?.scene?.background?.getHexString?.() };
    `
    )
  );

  // 6. Test P&ID Studio (inline stage by default; modal only when maximized) thoroughly (real selectors + sequential sub-tools WITHOUT Escape)
  report.pidStudio.push(
    await runAction(
      'pid:open-and-exercise',
      `
      const failures = [];
      document.querySelector('.studio-btn[data-studio="oilgas"]')?.click();
      await new Promise(r => setTimeout(r, 80));
      const openBtn = document.getElementById('ribbon-btn-pid') || document.getElementById('btn-launch-pid-studio');
      if (!openBtn) throw new Error('Missing #ribbon-btn-pid / #btn-launch-pid-studio');
      openBtn.click();
      await new Promise(r => setTimeout(r, 450));
      // P&ID opens the inline stage by default (body.pid-workspace-active /
      // #pid-stage-host.active; app.js openPidStudio) and the modal overlay
      // only when maximized/modal. Accept either as opened, and point the
      // existing modal queries below at whichever container is active —
      // in stage mode the studio root (#pid-studio-body) is moved into
      // #pid-stage-host, so querying #modal-pid-studio would find nothing.
      const modalEl = document.getElementById('modal-pid-studio');
      const stageHost = document.getElementById('pid-stage-host');
      const stageActive = Boolean(
        (stageHost && !stageHost.hidden && stageHost.classList.contains('active')) ||
          document.body.classList.contains('pid-workspace-active')
      );
      const modalActive = modalEl ? modalEl.classList.contains('active') && getComputedStyle(modalEl).display !== 'none' : false;
      const modal = stageActive && stageHost ? stageHost : modalEl;
      const isVisible = modalActive || stageActive;
      if (!isVisible) throw new Error('P&ID Studio failed to open via ' + openBtn.id + ' (neither stage nor modal active)');
      const pid = window.pidStudio;
      if (!pid) throw new Error('window.pidStudio was not initialized on open');
      const openDeadline = Date.now() + 8000;
      while (Date.now() < openDeadline && pid.generating) {
        await new Promise(r => setTimeout(r, 40));
      }

      // Blank-first: a fresh studio opens on a blank sheet (0 equipment) and
      // templates load only via explicit Generate. Earlier audit sections
      // loaded samples into this shared instance, so reset it through the
      // real blank-project API (the fresh-open equivalent) before asserting
      // the blank contract; this also legitimately clears the
      // replace-document confirmation for the explicit generation below.
      if (typeof pid.createBlankProject === 'function') pid.createBlankProject();
      const blankOnOpen = {
        sheetCount: Array.isArray(pid.sheets) ? pid.sheets.length : null,
        equipmentCount:
          pid.sheets?.[0]?.schedule?.equipment?.length ??
          pid.schedule?.equipment?.length ??
          pid.currentData?.equipment?.length ??
          null,
        generating: Boolean(pid.generating)
      };
      if (!blankOnOpen.generating && blankOnOpen.sheetCount !== 1) {
        failures.push('Blank P&ID sheet must contain exactly one sheet (blank-first), got sheets=' + blankOnOpen.sheetCount);
      }
      if (!blankOnOpen.generating && blankOnOpen.equipmentCount !== 0) {
        failures.push('Blank P&ID sheet must show 0 equipment (blank-first), got equipment=' + blankOnOpen.equipmentCount);
      }

      // Switch to 6-sheet LNG CCPP template and wait deterministically for completion (no async race)
      const tplSel = modal.querySelector('#pid-template-select');
      const tplOptions = tplSel ? Array.from(tplSel.options).map(o => o.value) : [];
      if (tplSel && tplOptions.includes('lng_ccpp_33mw')) {
        tplSel.value = 'lng_ccpp_33mw';
        const genBtn = Array.from(modal.querySelectorAll('button')).find(b => b.textContent.trim() === 'Generate P&ID');
        genBtn?.click();
        const deadline = Date.now() + 8000;
        while (Date.now() < deadline && (pid.generating || !Array.isArray(pid.sheets) || pid.sheets.length !== 6)) {
          await new Promise(r => setTimeout(r, 40));
        }
        if (pid.generating || !Array.isArray(pid.sheets) || pid.sheets.length !== 6) {
          failures.push('LNG CCPP 6-sheet generation did not complete cleanly (sheets=' + (pid.sheets?.length ?? 0) + ')');
        }
      }

      // Click across sheet tabs
      const sheetTabs = Array.from(modal.querySelectorAll('.pid-sheet-tab'));
      for (const tab of sheetTabs.slice(0, 3)) {
        tab.click();
        await new Promise(r => setTimeout(r, 40));
      }
      if (sheetTabs[0]) sheetTabs[0].click();

      // Sequential sub-tool switching WITHOUT Escape in between:
      // +Pipe -> click source equipment (shows cadHud) -> Measure (must clear cadHud) -> click A -> Box Zoom (must clear measureBadge) -> Redline -> multi-sheet Clear -> Select -> Pan -> Minimap
      const findToolBtn = (label) => Array.from(modal.querySelectorAll('.pid-cad-tool-btn')).find(b => b.textContent.includes(label));
      const pipeBtn = document.getElementById('pid-btn-tool-pipe') || findToolBtn('+Pipe');
      const measureBtn = findToolBtn('Measure');
      const zoomBtn = findToolBtn('Zoom');
      const redlineBtn = findToolBtn('Redline');
      const clearBtn = findToolBtn('Clear');
      const selectBtn = findToolBtn('Select');
      const panBtn = findToolBtn('Pan');
      const mapBtn = findToolBtn('Map');
      const equipBtn = findToolBtn('+Equip');
      const valveBtn = findToolBtn('+Valve');
      const instBtn = findToolBtn('+Inst');

      pipeBtn?.click();
      await new Promise(r => setTimeout(r, 30));
      const previewHost = modal.querySelector('.pid-preview-host');
      const firstEq = previewHost?.querySelector('svg [id^="eq-"], svg [data-tag]');
      if (firstEq) {
        firstEq.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 250, clientY: 250 }));
      }
      if (getComputedStyle(pid.cadHud).display === 'none') failures.push('cadHud did not appear in pipe mode');

      measureBtn?.click();
      await new Promise(r => setTimeout(r, 30));
      if (pid.cadHud.style.display !== 'none') failures.push('cadHud remained visible after switching pipe -> measure');
      if (pid.mode !== 'measure') failures.push('Expected measure mode, got ' + pid.mode);

      // Spacebar+LeftClick while in Measure mode must pan instead of placing measurement point A
      const panXBeforeSpace = pid.panX;
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true }));
      previewHost?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 200, clientY: 200 }));
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 235, clientY: 215 }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: 235, clientY: 215 }));
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', key: ' ', bubbles: true }));
      if (pid._measurePointA !== null) failures.push('Space+LeftClick in measure mode dropped measurement Point A instead of panning');
      if (pid.panX === panXBeforeSpace) failures.push('Space+LeftClick drag did not pan viewport');

      // Now normal measure click without Space
      previewHost?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 220, clientY: 220 }));
      if (pid._measurePointA === null) failures.push('Measure click did not capture Point A');

      zoomBtn?.click();
      await new Promise(r => setTimeout(r, 30));
      if (pid.elements.measureBadge.style.display !== 'none') failures.push('measureBadge remained visible after measure -> boxzoom');
      if (pid._measurePointA !== null) failures.push('_measurePointA remained set after measure -> boxzoom');

      // Multi-sheet redline placement + Clear persistence
      redlineBtn?.click();
      await new Promise(r => setTimeout(r, 30));
      previewHost?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 240, clientY: 240 }));
      if (sheetTabs[1]) {
        sheetTabs[1].click();
        await new Promise(r => setTimeout(r, 20));
        clearBtn?.click();
        sheetTabs[0]?.click();
        await new Promise(r => setTimeout(r, 20));
        if (previewHost?.querySelectorAll('.pid-redline-callout').length > 0) {
          failures.push('Cleared redlines reappeared when switching back to sheet 0');
        }
      } else {
        clearBtn?.click();
      }

      // Flyout tools sequentially (+Equip toggle open/close, +Valve -> +Inst -> Select) without Escape
      equipBtn?.click();
      const equipWrap = equipBtn?.closest('.pid-tool-flyout-wrap');
      if (!equipWrap?.classList.contains('open')) failures.push('+Equip first click did not open flyout');
      equipBtn?.click();
      if (equipWrap?.classList.contains('open')) failures.push('+Equip second click did not toggle flyout closed');
      equipBtn?.click();
      valveBtn?.click();
      instBtn?.click();
      const equipMenuItems = modal.querySelectorAll('.pid-tool-flyout-menu .pid-flyout-item');
      if (equipMenuItems[0]) equipMenuItems[0].click();
      selectBtn?.click();
      if (modal.querySelector('.pid-tool-flyout-wrap.open')) failures.push('Flyout wrap remained open after Select tool click');

      // Modal-isolated Ctrl+Z check: P&ID undo executes inside modal without breaking main Undo
      const undoBeforePid = document.getElementById('ribbon-btn-undo')?.disabled;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
      if (document.getElementById('ribbon-btn-undo')?.disabled !== undoBeforePid) {
        failures.push('Ctrl+Z inside P&ID modal mutated main workspace undo button state');
      }

      // Popovers: Layers -> Symbols (Layers must close, Symbols tabs + item click must close Symbols)
      const btnLayers = document.getElementById('pid-btn-layers');
      const btnSymbols = document.getElementById('pid-btn-symbols');
      btnLayers?.click();
      if (pid.elements.layersPopover.style.display === 'none') failures.push('Layers popover failed to open');
      const layerChk = pid.elements.layersPopover.querySelector('input[type="checkbox"]');
      if (layerChk) {
        layerChk.click();
        layerChk.click();
      }
      btnSymbols?.click();
      if (pid.elements.layersPopover.style.display !== 'none') failures.push('Layers popover stayed open after opening Symbols');
      if (pid.elements.symbolsPopover.style.display === 'none') failures.push('Symbols popover failed to open');
      for (const catTab of modal.querySelectorAll('.pid-catalog-tab-btn')) {
        catTab.click();
      }
      modal.querySelector('.pid-catalog-item')?.click();
      if (pid.elements.symbolsPopover.style.display !== 'none') failures.push('Symbols popover stayed open after placing catalog item');

      // Clean View clutter toggles
      for (const cid of ['pid-btn-clean-isa', 'pid-btn-callout-cards', 'pid-btn-stream-diamonds', 'pid-btn-instrument-bridles', 'pid-btn-deoverlap-labels', 'pid-btn-reclean-sheet']) {
        document.getElementById(cid)?.click();
      }

      // Color mode cycle -> end on safety -> standard
      const colorSel = document.getElementById('pid-color-mode');
      if (colorSel) {
        for (const cm of ['service', 'chemical', 'material', 'pressure', 'category', 'safety', 'standard']) {
          colorSel.value = cm;
          colorSel.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }

      // Spacebar hold + blur recovery
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true }));
      window.dispatchEvent(new Event('blur'));
      if (pid.isSpaceDown) failures.push('isSpaceDown stayed true after window blur');

      // Upgrade modal hotkey isolation + backdrop dismiss
      selectBtn?.click();
      document.getElementById('pid-btn-upgrade-plant')?.click();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true }));
      if (pid.mode !== 'select') failures.push('Canvas hotkey M executed while upgrade modal was open');
      document.getElementById('pid-upgrade-modal')?.click();
      if (document.getElementById('pid-upgrade-modal')?.style.display !== 'none') {
        document.getElementById('pid-btn-close-upgrade')?.click();
        failures.push('Clicking upgrade modal backdrop did not close it');
      }

      // Map + Pan
      mapBtn?.click();
      mapBtn?.click();
      panBtn?.click();

      // Quick find + Export buttons
      const searchInput = document.getElementById('pid-quick-find');
      if (searchInput) {
        searchInput.value = 'P-';
        modal.querySelector('.pid-btn-find')?.click(); // modal = active container (stage host or modal overlay), see open check above
      }
      const btnIds = Array.from(modal.querySelectorAll('button')).map(b => b.id || b.textContent.trim());
      document.getElementById('pid-menu-item-svg')?.click();
      document.getElementById('pid-menu-item-csv')?.click();
      // Close path depends on how P&ID was opened: #btn-close-pid-studio only
      // closes the modal overlay (app.js closeModalOverlay), so in the
      // default stage mode leave via the 3D view button instead
      // (btn-view-3d -> setViewMode('3d') -> _hidePidStage). Modal mode
      // keeps the original close-button behavior.
      const modalElNow = document.getElementById('modal-pid-studio');
      const stageHostNow = document.getElementById('pid-stage-host');
      const stageStillActive = () =>
        Boolean(stageHostNow && !stageHostNow.hidden && stageHostNow.classList.contains('active')) ||
        document.body.classList.contains('pid-workspace-active');
      if (modalElNow?.classList.contains('active')) {
        document.getElementById('btn-close-pid-studio')?.click();
      } else if (stageStillActive()) {
        document.getElementById('btn-view-3d')?.click();
      }
      await new Promise(r => setTimeout(r, 40));

      // Verify closed P&ID (modal or stage) does not intercept Escape/F hotkeys on main 3D view
      if (modalElNow?.classList.contains('active')) failures.push('P&ID modal failed to close via #btn-close-pid-studio');
      if (stageStillActive()) failures.push('P&ID stage failed to close via #btn-view-3d');
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true }));
      if (pid.mode === 'measure') failures.push('Closed P&ID Studio intercepted M hotkey from main workspace');

      if (failures.length) throw new Error('P&ID audit failures: ' + failures.join(' | '));
      return {
        isVisible,
        blankOnOpen,
        tplOptions,
        sheetCount: sheetTabs.length,
        btnCount: btnIds.length,
        svgCount: modal.querySelectorAll('svg').length,
        statusText: modal.querySelector('.pid-statusline, [role="status"]')?.textContent || ''
      };
    `
    )
  );

  // 7. Test EDA Studio Inline Panel + 2D Views Sequentially
  report.edaStudio.push(
    await runAction(
      'eda:open-and-exercise',
      `
      const waitFor = async (fn, ms = 4000) => {
        const end = Date.now() + ms;
        while (Date.now() < end) {
          const v = fn();
          if (v) return v;
          await new Promise(r => setTimeout(r, 25));
        }
        return null;
      };
      document.querySelector('.studio-btn[data-studio="eda"]')?.click();
      await new Promise(r => setTimeout(r, 120));
      document.getElementById('btn-view-eda')?.click();
      await new Promise(r => setTimeout(r, 80));
      const host = document.getElementById('eda-studio-ui-host');
      const panel = host?.querySelector('[data-panel="eda-studio"]') || document.querySelector('#inspector-dynamic-controls [data-panel="eda-studio"]');
      if (!host || !panel) throw new Error('EDA Studio UI panel did not mount inside #eda-studio-ui-host');

      // Exercise RTL preset switching & verify DOM slot invalidation
      const presetSel = panel.querySelector('.eda-preset-select');
      if (presetSel && presetSel.options.length > 1) {
        presetSel.value = presetSel.options[1].value;
        presetSel.dispatchEvent(new Event('change', { bubbles: true }));
      }

      // Click pipeline buttons in sequence and wait deterministically for each card/canvas to render
      const stageSpecs = [
        ['.eda-btn-synth', '.eda-synthesis-output .telemetry-card'],
        ['.eda-btn-pnr', '.eda-layout-output .layout-canvas'],
        ['.eda-btn-drc', '.eda-drc-output .eda-drc-card-host'],
        ['.eda-btn-mcmm', '.eda-mcmm-si-output .eda-mcmm-card'],
        ['.eda-btn-gds', '.eda-gds-output .eda-gds-card'],
        ['.eda-btn-3d', '.eda-viewport3d-status .eda-3d-card']
      ];
      const executed = [];
      for (const [btnSel, cardSel] of stageSpecs) {
        const b = panel.querySelector(btnSel);
        if (!b) throw new Error('Missing EDA stage button ' + btnSel);
        b.click();
        executed.push(b.textContent.trim());
        const renderedEl = await waitFor(() => document.querySelector('#eda-studio-ui-host ' + cardSel), 8000);
        if (!renderedEl) {
          const statusText = document.querySelector('#eda-studio-ui-host .eda-status-bar')?.textContent || '';
          throw new Error('EDA stage ' + btnSel + ' did not render ' + cardSel + ' (status: ' + statusText + ')');
        }
      }

      // Toggle 2D layout checkboxes if rendered
      const layerChecks = Array.from(document.querySelectorAll('#eda-studio-ui-host .layout-layer-toggles input[type="checkbox"]'));
      for (const chk of layerChecks.slice(0, 3)) {
        chk.click();
        chk.click();
      }

      // Studio round-trip (EDA -> consumer -> EDA) must restore ALL 6 rendered sections
      document.querySelector('.studio-btn[data-studio="consumer"]')?.click();
      await new Promise(r => setTimeout(r, 60));
      document.querySelector('.studio-btn[data-studio="eda"]')?.click();
      await new Promise(r => setTimeout(r, 80));
      for (const [, cardSel] of stageSpecs) {
        if (!document.querySelector('#eda-studio-ui-host ' + cardSel)) {
          throw new Error('EDA round-trip failed to restore ' + cardSel);
        }
      }

      // Changing preset after full run must clear all 6 stale DOM sections cleanly
      const presetSel2 = document.querySelector('#eda-studio-ui-host .eda-preset-select');
      if (presetSel2 && presetSel2.options.length > 0) {
        presetSel2.value = presetSel2.options[0].value;
        presetSel2.dispatchEvent(new Event('change', { bubbles: true }));
        for (const [, cardSel] of stageSpecs) {
          if (document.querySelector('#eda-studio-ui-host ' + cardSel)) {
            throw new Error('Preset switch left stale DOM node ' + cardSel);
          }
        }
      }

      // Switch 2D viewport sub-modes sequentially and return to 3D
      for (const vId of ['btn-view-pcb', 'btn-view-eda', 'btn-view-pid', 'btn-view-vle', 'btn-view-tray', 'btn-view-diagram', 'btn-view-3d']) {
        document.getElementById(vId)?.click();
        await new Promise(r => setTimeout(r, 30));
      }

      const status = document.querySelector('#eda-studio-ui-host [role="status"]')?.textContent || '';
      return { mounted: Boolean(panel), executed, layerToggleCount: layerChecks.length, restoredAll6Sections: true, status: status.slice(0, 200) };
    `
    )
  );

  // 7b. Exercise Variational Sketcher Modal & Block Diagram Sequential Interactions
  report.edaStudio.push(
    await runAction(
      'sketcher-and-diagram:sequential',
      `
      // Verify Gizmo deactivates cleanly when leaving 3D view
      document.getElementById('btn-tool-gizmo')?.click();
      document.getElementById('btn-view-diagram')?.click();
      if (document.getElementById('btn-tool-gizmo')?.classList.contains('active')) {
        throw new Error('btn-tool-gizmo stayed active in 2D Diagram mode');
      }

      // Sketcher: open modal -> switch preset -> drag mousedown -> close without mouseup -> trigger blur
      document.getElementById('ribbon-btn-sketcher')?.click();
      await new Promise(r => setTimeout(r, 80));
      const sketchModal = document.getElementById('modal-variational-sketcher');
      if (!sketchModal || !sketchModal.classList.contains('active')) {
        throw new Error('Variational Sketcher modal did not open');
      }
      const sketchCanvas = document.getElementById('canvas-variational-sketcher');
      sketchCanvas?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, shiftKey: true, clientX: 200, clientY: 160 }));
      document.getElementById('btn-close-variational-sketcher')?.click();
      await new Promise(r => setTimeout(r, 30));

      // SketcherCanvas3D tool switching mid-draft + plane switching mid-draft + arc entity commit
      if (window.omniSketcher3D) {
        window.omniSketcher3D.setTool('line');
        window.omniSketcher3D.startDrafting(0, 0);
        window.omniSketcher3D.setPlane('XZ');
        if (window.omniSketcher3D.isDrafting) throw new Error('SketcherCanvas3D stayed isDrafting across plane switch');
        window.omniSketcher3D.setTool('arc');
        window.omniSketcher3D.startDrafting(1, 1);
        const arcEnt = window.omniSketcher3D.commitDrafting(4, 5);
        if (!arcEnt || arcEnt.type !== 'ARC') throw new Error('SketcherCanvas3D failed to commit ARC entity');
        window.omniSketcher3D.setPlane('XY');
      }

      // Block Diagram: switch to simulink -> set dt/tEnd -> add blocks interactively -> Run button must enable!
      document.querySelector('.studio-btn[data-studio="simulink"]')?.click();
      await new Promise(r => setTimeout(r, 80));
      const tEndInp = document.getElementById('simulink-t-end-seconds');
      const dtInp = document.getElementById('simulink-dt-seconds');
      const runSimBtn = document.getElementById('btn-run-simulink');
      if (tEndInp && dtInp) {
        tEndInp.value = '1';
        tEndInp.dispatchEvent(new Event('input', { bubbles: true }));
        dtInp.value = '0.1';
        dtInp.dispatchEvent(new Event('input', { bubbles: true }));
      }
      document.getElementById('btn-tool-add-comp')?.click();
      document.getElementById('btn-tool-add-comp')?.click();
      document.getElementById('btn-tool-add-comp')?.click();
      if (runSimBtn && runSimBtn.disabled) {
        throw new Error('btn-run-simulink remained disabled after interactive block additions with valid tEnd/dt');
      }
      const diagCanvas = document.getElementById('diagram-canvas');
      const modelJsonEl = document.getElementById('simulink-model-json');
      const initialGraph = JSON.parse(modelJsonEl.value);
      const rect = diagCanvas.getBoundingClientRect();
      const sx = rect.width / (diagCanvas.width || rect.width);
      const sy = rect.height / (diagCanvas.height || rect.height);
      const b0 = initialGraph.blocks[0];
      const b2 = initialGraph.blocks[2];

      // 1) Interactive pointer drag of first block + verify grid-snapped position update
      const startDragX = rect.left + (b0.x + 40) * sx;
      const startDragY = rect.top + (b0.y + 30) * sy;
      diagCanvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: startDragX, clientY: startDragY }));
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: startDragX + 23 * sx, clientY: startDragY + 14 * sy }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: startDragX + 23 * sx, clientY: startDragY + 14 * sy }));
      const draggedGraph = JSON.parse(modelJsonEl.value);
      const b0Dragged = draggedGraph.blocks.find((b) => b.id === b0.id);
      if (!b0Dragged || (b0Dragged.x === b0.x && b0Dragged.y === b0.y)) {
        throw new Error('BlockDiagramUI interactive drag failed to move block or sync model JSON');
      }
      if (b0Dragged.x % 5 !== 0 || b0Dragged.y % 5 !== 0) {
        throw new Error('BlockDiagramUI interactive drag failed to snap block coordinates to 5px grid');
      }

      // 2) Interactive port-to-port wire drag from b0 (type source_step -> 150x75) to b2 input port
      const outClientX = rect.left + (b0Dragged.x + 150) * sx;
      const outClientY = rect.top + (b0Dragged.y + 75 / 2) * sy;
      const inClientX = rect.left + b2.x * sx;
      const inClientY = rect.top + (b2.y + 75 / 2) * sy;
      diagCanvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: outClientX, clientY: outClientY }));
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: (outClientX + inClientX) / 2, clientY: (outClientY + inClientY) / 2 }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: inClientX, clientY: inClientY }));
      const wiredGraph = JSON.parse(modelJsonEl.value);
      const hasCustomWire = wiredGraph.connections.some((c) => c.fromBlock === b0.id && c.toBlock === b2.id);
      if (!hasCustomWire) {
        throw new Error('BlockDiagramUI interactive port-to-port wire drag failed to connect ' + b0.id + ' -> ' + b2.id);
      }

      window.dispatchEvent(new Event('blur'));
      document.querySelector('.studio-btn[data-studio="consumer"]')?.click();
      return {
        sketcherClosed: !sketchModal.classList.contains('active'),
        runSimEnabledAfterAdd: Boolean(runSimBtn && !runSimBtn.disabled),
        draggedFromTo: [[b0.x, b0.y], [b0Dragged.x, b0Dragged.y]],
        interactiveWireAdded: hasCustomWire
      };
    `
    )
  );

  // 8. Test Diagnostics Console tabs & AI Assistant & Labs rail panels
  report.labsAndConsole.push(
    await runAction(
      'diagnostics-console:all-tabs',
      `
      const collapseBtn = document.querySelector('.diagconsole-collapse-btn, .diagconsole-header');
      if (document.querySelector('.diagconsole-view.is-collapsed')) collapseBtn?.click();
      const tabs = Array.from(document.querySelectorAll('[data-diagconsole-tab]'));
      const tabResults = [];
      for (const t of tabs) {
        t.click();
        await new Promise(r => setTimeout(r, 120));
        tabResults.push({ tab: t.dataset.diagconsoleTab, active: t.classList.contains('is-active') });
      }
      // Send a prompt in OmniAI tab
      const promptInput = document.querySelector('.diagconsole-prompt-input');
      const sendBtn = document.querySelector('.diagconsole-send-btn');
      if (promptInput && sendBtn) {
        promptInput.value = 'verify ledger';
        sendBtn.click();
        await new Promise(r => setTimeout(r, 150));
      }
      return { tabResults, chatLines: document.querySelectorAll('.diagconsole-chat-line').length };
    `
    )
  );

  // Test left sidebar tabs / labs buttons (including tab-materials / tab-labs / etc.)
  const leftTabs = await win.webContents.executeJavaScript(
    `Array.from(document.querySelectorAll('.left-sidebar button, .sidebar-tab, [data-sidebar-tab], [data-lab-tab], [data-left-tab], .left-tabs button')).map(b => ({ id: b.id, cls: b.className, text: b.textContent.trim(), ds: { ...b.dataset } }))`
  );
  report.labsAndConsole.push({ discoveredLeftButtons: leftTabs });
  for (let i = 0; i < leftTabs.length; i++) {
    const lt = leftTabs[i];
    if (!lt.id) continue;
    report.labsAndConsole.push(
      await runAction(
        `left-btn:${lt.id}`,
        `
        const b = document.getElementById(${JSON.stringify(lt.id)});
        b?.click();
        await new Promise(r => setTimeout(r, 120));
        // If AI surrogate Train/Predict or HPC Dispatch or Materials/Glass controls appear, exercise them!
        const matSearch = document.querySelector('.materials-search-input');
        if (matSearch) { matSearch.value = 'Ti'; matSearch.dispatchEvent(new Event('input', { bubbles: true })); }
        const matSlider = document.querySelector('.materials-temperature-slider');
        if (matSlider) { matSlider.value = '450'; matSlider.dispatchEvent(new Event('change', { bubbles: true })); }
        const glassSel = document.querySelector('.optics-glass-select');
        if (glassSel && glassSel.options.length > 1) { glassSel.selectedIndex = 1; glassSel.dispatchEvent(new Event('change', { bubbles: true })); }
        const trainBtn = Array.from(document.querySelectorAll('.ai-surrogate-panel button')).find(x => x.textContent.includes('Train'));
        if (trainBtn) trainBtn.click();
        await new Promise(r => setTimeout(r, 80));
        const x1 = document.querySelector('.ai-surrogate-panel input[placeholder="x1"]');
        const x2 = document.querySelector('.ai-surrogate-panel input[placeholder="x2"]');
        if (x1 && x2) { x1.value = '1'; x2.value = '2'; }
        const predBtn = Array.from(document.querySelectorAll('.ai-surrogate-panel button')).find(x => x.textContent.includes('Predict'));
        if (predBtn) predBtn.click();
        const dispatchBtn = Array.from(document.querySelectorAll('.hpc-dispatch-panel button')).find(x => x.textContent.includes('Dispatch'));
        if (dispatchBtn) dispatchBtn.click();
        await new Promise(r => setTimeout(r, 120));
        return { clicked: b?.id || null };
      `
      )
    );
  }

  // 8b. Exercise every openable .modal-overlay and click non-close buttons inside it
  const modalIds = await win.webContents.executeJavaScript(
    `Array.from(document.querySelectorAll('.modal-overlay')).map(m => m.id).filter(id => id && id !== 'modal-pid-studio' && id !== 'modal-eda-studio' && id !== 'command-palette-modal')`
  );
  for (const mid of modalIds) {
    report.modals.push(
      await runAction(
        `modal:${mid}`,
        `
        const modal = document.getElementById(${JSON.stringify(mid)});
        if (!modal) return { missing: true };
        modal.classList.add('active');
        await new Promise(r => setTimeout(r, 60));
        const actionBtns = Array.from(modal.querySelectorAll('button')).filter(b => !/^btn-close-/.test(b.id || '') && !b.classList.contains('btn-close') && b.textContent.trim() !== '×');
        for (const b of actionBtns.slice(0, 8)) {
          if (b.id && b.id.includes('export') && b.id.includes('vault')) continue;
          b.click();
          await new Promise(r => setTimeout(r, 60));
        }
        const closeBtn = modal.querySelector('[id^="btn-close-"], .btn-close');
        closeBtn?.click();
        modal.classList.remove('active');
        return { actionCount: actionBtns.length, btns: actionBtns.map(b => b.id || b.textContent.trim()) };
      `
      )
    );
  }

  // 9. Test Command Palette: discover & run all commands
  const cmdItems = await win.webContents.executeJavaScript(`(() => {
    document.getElementById('btn-open-palette')?.click();
    document.querySelector('#command-palette-filters .palette-filter-chip[data-category="all"]')?.click();
    const items = Array.from(document.querySelectorAll('#command-palette-results .command-item'));
    const list = items.map((el, idx) => ({
      idx,
      id: el.getAttribute('data-cmd-id') || el.getAttribute('data-command-id') || ('idx-' + idx),
      title: el.querySelector('.command-item-title')?.textContent?.trim() || ('cmd-' + idx)
    }));
    document.getElementById('btn-close-command-palette')?.click();
    document.getElementById('command-palette-modal')?.classList?.remove('active');
    return list;
  })()`);

  for (const cmd of cmdItems) {
    if (cmd.title.toLowerCase().includes('vault') || cmd.id.includes('vault')) {
      continue;
    }
    report.commandPalette.push(
      await runAction(
        `cmd:${cmd.title}`,
        `
        document.getElementById('btn-open-palette')?.click();
        document.querySelector('#command-palette-filters .palette-filter-chip[data-category="all"]')?.click();
        await new Promise(r => setTimeout(r, 30));
        const input = document.getElementById('command-palette-input');
        if (input) {
          input.value = ${JSON.stringify(cmd.title)};
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }
        const items = Array.from(document.querySelectorAll('#command-palette-results .command-item'));
        const el = items.find(node => (node.querySelector('.command-item-title')?.textContent?.trim() || '') === ${JSON.stringify(cmd.title)}) || items[0];
        el?.click();
        await new Promise(r => setTimeout(r, 80));
        document.querySelectorAll('.modal-overlay [id^="btn-close-"]').forEach(c => c.click());
        document.getElementById('command-palette-modal')?.classList?.remove('active');
        return { found: Boolean(el), title: ${JSON.stringify(cmd.title)} };
      `
      )
    );
  }

  // 10. Open & click EVERY button in #industrial-capability-probes!
  const probeButtons = await win.webContents.executeJavaScript(`(() => {
    const host = document.getElementById('industrial-capability-probes');
    if (host) host.classList.add('is-open');
    return Array.from(host ? host.querySelectorAll('button') : []).map((b, idx) => ({
      idx,
      id: b.id,
      text: b.textContent.trim()
    }));
  })()`);

  for (const pb of probeButtons) {
    if (pb.text.toLowerCase() === 'close') continue;
    report.probes.push(
      await runAction(
        `probe:${pb.id || pb.text}`,
        `
        const host = document.getElementById('industrial-capability-probes');
        if (host) host.classList.add('is-open');
        const btns = host ? Array.from(host.querySelectorAll('button')) : [];
        const b = btns[${pb.idx}];
        b?.click();
        await new Promise(r => setTimeout(r, 120));
        const statusText = host?.querySelector('#capability-probe-output, .capability-probe-output, [data-probe-output], pre')?.textContent || '';
        return { text: b?.textContent?.trim(), outputSnippet: statusText.slice(0, 180) };
      `
      )
    );
  }

  report.pageErrors = pageErrors;
  report.consoleErrors = consoleErrors;
  report.consoleWarnings = consoleWarnings.slice(0, 30);
  report.failedIpc = ipcLog.filter((entry) => !entry.ok);
  report.totalIpcCalls = ipcLog.length;

  win.webContents.removeListener('console-message', onConsole);
  return report;
}

function collectReportSections(rep) {
  return [
    ...(rep.bootChecks || []),
    ...rep.studios,
    ...rep.menus,
    ...rep.buttonScan,
    ...rep.themeAndProject,
    ...rep.pidStudio,
    ...rep.edaStudio,
    ...rep.labsAndConsole.filter((x) => x.label),
    ...rep.modals,
    ...rep.commandPalette,
    ...rep.probes
  ];
}

function summarizeModeReport(rep, issueCount) {
  const sections = collectReportSections(rep);
  const unexpectedAlerts = [];
  const issues = [];
  for (const s of sections) {
    if (s.alerts?.length) {
      unexpectedAlerts.push({ label: s.label, alerts: s.alerts });
    }
    const failed = (s.ipcCalls || []).filter((c) => !c.ok);
    if (s.res?.thrown || s.errors?.length || s.rejections?.length || failed.length) {
      issues.push({
        label: s.label,
        thrown: s.res?.thrown || null,
        errors: s.errors || [],
        rejections: s.rejections || [],
        failedIpc: failed
      });
    }
  }
  return {
    mode: rep.mode,
    boot: rep.boot,
    totalIpcCalls: rep.totalIpcCalls,
    failedIpcCount: rep.failedIpc.length,
    failedIpc: rep.failedIpc,
    consoleErrors: rep.consoleErrors,
    consoleWarnings: rep.consoleWarnings || [],
    pageErrors: rep.pageErrors,
    unexpectedAlerts,
    issueCount,
    issues
  };
}

function writeAuditSummaryReport(modeSummaries) {
  const reportPath = path.join(REPO_ROOT, 'output', 'audit_every_tool_report.json');
  try {
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    const payload = {
      generatedAt: new Date().toISOString(),
      overallPassed: modeSummaries.every((m) => m.issueCount === 0 && m.failedIpcCount === 0),
      modes: modeSummaries
    };
    fs.writeFileSync(reportPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    console.log(`Audit JSON summary written to ${reportPath}`);
  } catch (err) {
    console.error(`Failed to write audit JSON summary to ${reportPath}:`, err?.message || err);
  }
}

function printModeReport(rep) {
  console.log(`\n==================== ${rep.mode.toUpperCase()} ====================`);
  console.log('Boot:', JSON.stringify(rep.boot));
  console.log(`Total IPC calls: ${rep.totalIpcCalls}, Failed IPC calls: ${rep.failedIpc.length}`);
  if (rep.consoleErrors.length) {
    console.log('Console Errors:', JSON.stringify(rep.consoleErrors, null, 2));
  }
  if (rep.consoleWarnings?.length) {
    console.log(`Console Warnings (${rep.consoleWarnings.length}):`, JSON.stringify(rep.consoleWarnings, null, 2));
  }
  if (rep.pageErrors.length) {
    console.log('Page Errors:', JSON.stringify(rep.pageErrors, null, 2));
  }
  for (const keyLabel of [
    'proj:cad-undo-redo-roundtrip',
    'pid:open-and-exercise',
    'eda:open-and-exercise',
    'sketcher-and-diagram:sequential'
  ]) {
    const found = [...rep.themeAndProject, ...rep.pidStudio, ...rep.edaStudio].find((x) => x.label === keyLabel);
    if (found) {
      console.log(`Highlight [${keyLabel}]:`, JSON.stringify(found.res));
    }
  }

  let issueCount = rep.consoleErrors.length + rep.pageErrors.length;
  const sections = collectReportSections(rep);
  const unexpectedAlerts = [];
  for (const s of sections) {
    if (s.alerts?.length) {
      unexpectedAlerts.push({ label: s.label, alerts: s.alerts });
    }
    const failed = (s.ipcCalls || []).filter((c) => !c.ok);
    if (s.res?.thrown || s.errors?.length || s.rejections?.length || failed.length) {
      issueCount++;
      console.log(
        `ISSUE [${s.label}]: thrown=${s.res?.thrown || ''} errors=${JSON.stringify(s.errors)} rejections=${JSON.stringify(s.rejections)} failedIpc=${JSON.stringify(failed)}`
      );
    }
  }
  if (unexpectedAlerts.length) {
    console.log(`Unexpected Alerts (${unexpectedAlerts.length}):`, JSON.stringify(unexpectedAlerts, null, 2));
  }
  console.log('All unique failed IPC channels in this mode:');
  const byChan = new Map();
  for (const f of rep.failedIpc) {
    const key = `${f.channel} :: ${f.errorCode} :: ${f.errorMessage}`;
    byChan.set(key, (byChan.get(key) || 0) + 1);
  }
  for (const [k, count] of byChan.entries()) {
    console.log(`  [${count}x] ${k}`);
  }
  return issueCount;
}

app.on('window-all-closed', (e) => e.preventDefault());

app
  .whenReady()
  .then(async () => {
    const auditWatchdog = setTimeout(() => {
      process.stderr.write('[audit] Hard watchdog exceeded 360s; exiting.\n');
      try {
        app.exit(1);
      } catch (_) {
        process.exit(1);
      }
    }, 360000);
    auditWatchdog.unref();
    if (typeof app.setAppPath === 'function') app.setAppPath(REPO_ROOT);
    else app.getAppPath = () => REPO_ROOT;
    let serverObj = null;
    const modeSummaries = [];
    try {
      // Part A: Test Web Workstation Server Mode (no preload, uses browser_ipc_bridge.js)
      const net = require('net');
      const freePort = await new Promise((resolve, reject) => {
        const probe = net.createServer();
        probe.once('error', reject);
        probe.listen(0, '127.0.0.1', () => {
          const p = probe.address().port;
          probe.close(() => resolve(p));
        });
      });
      process.stderr.write(`[audit] Starting workstation web server on port ${freePort}...\n`);
      serverObj = createWorkstationServer({ port: freePort, host: '127.0.0.1' });
      const webIpcLog = [];
      wrapIpcHandlersForSpy(serverObj.ipcHandlers, webIpcLog);
      await new Promise((resolve) => {
        serverObj.server.listen(freePort, '127.0.0.1', resolve);
      });
      const url = `http://127.0.0.1:${freePort}/index.html`;
      process.stderr.write(`[audit] Loading Web URL: ${url}\n`);

      const webWin = new BrowserWindow({
        width: 1440,
        height: 900,
        show: false,
        webPreferences: { nodeIntegration: false, contextIsolation: true }
      });
      await webWin.loadURL(url);
      process.stderr.write('[audit] Web URL loaded, running audit sequence...\n');
      const webReport = await runAuditSequence(webWin, 'web_server_bridge', webIpcLog);
      const webIssues = printModeReport(webReport);
      modeSummaries.push(summarizeModeReport(webReport, webIssues));
      webWin.destroy();
      serverObj.server.close();
      serverObj = null;

      // Part B: Test Native Electron Mode (preload.js + registerAllIpcHandlers)
      process.stderr.write('[audit] Initializing Electron IPC mode...\n');
      const { channelRegistry } = require('../src/main/ipc/define_handler');
      channelRegistry.clear();
      const electronIpcLog = [];
      const handlersMap = new Map();
      const origHandle = ipcMain.handle.bind(ipcMain);
      ipcMain.handle = (channel, fn) => {
        handlersMap.set(channel, fn);
      };
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-audit-'));
      const { CloudHPCEngine } = require('../src/core/hpc/cloud_cluster');
      const {
        DropTestWizard,
        DroneDesignWizard,
        CameraLensWizard,
        PCBDesignWizard
      } = require('../src/ui/wizards/design_wizards');
      const { ImmutableAuditLedger } = require('../src/core/compliance/immutable_audit_ledger');
      const { OutOfCoreAssemblyManager } = require('../src/core/cad/out_of_core_octree');
      const { KeymapManager } = require('../src/ui/keymap_manager');
      const validationService = {
        runBenchmarks({ suite } = {}) {
          const { runAllVVBenchmarks, listVVBenchmarks } = require('../src/core/vv/vv_registry');
          return {
            success: true,
            suite: suite === 'extended' ? 'extended' : 'core',
            catalog: listVVBenchmarks(),
            ...runAllVVBenchmarks(),
            releaseApproved: false
          };
        }
      };
      registerAllIpcHandlers({
        app,
        ipcMain,
        dialog: {
          showSaveDialog: async () => ({ canceled: true }),
          showOpenDialog: async () => ({ canceled: true })
        },
        mainWindow: null,
        userDataPath: tmpDir,
        auditLedger: new ImmutableAuditLedger('OmniEng_Audit_Harness'),
        outOfCoreOctree: new OutOfCoreAssemblyManager(),
        keymapManager: new KeymapManager(),
        hpcEngine: new CloudHPCEngine({ provider: 'local' }),
        validationService,
        designWizards: {
          drop_test: new DropTestWizard(),
          drone: new DroneDesignWizard(),
          camera_lens: new CameraLensWizard(),
          pcb: new PCBDesignWizard()
        }
      });
      wrapIpcHandlersForSpy(handlersMap, electronIpcLog);
      for (const [channel, wrapped] of handlersMap.entries()) {
        origHandle(channel, wrapped);
      }
      ipcMain.handle = origHandle;

      const eleWin = new BrowserWindow({
        width: 1440,
        height: 900,
        show: false,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          preload: path.join(REPO_ROOT, 'preload.js')
        }
      });
      eleWin.webContents.on('did-fail-load', (_e, code, desc, failUrl) => {
        process.stderr.write(`[audit] did-fail-load: ${code} ${desc} ${failUrl}\n`);
      });
      process.stderr.write('[audit] Loading src/index.html via loadFile...\n');
      await eleWin.loadFile(path.join(REPO_ROOT, 'src', 'index.html'));
      process.stderr.write('[audit] Electron URL loaded, running audit sequence...\n');
      const eleReport = await runAuditSequence(eleWin, 'electron_preload', electronIpcLog);
      const eleIssues = printModeReport(eleReport);
      modeSummaries.push(summarizeModeReport(eleReport, eleIssues));
      eleWin.destroy();
      if (webIssues > 0 || eleIssues > 0 || webReport.failedIpc.length > 0 || eleReport.failedIpc.length > 0) {
        process.exitCode = 1;
      }
    } catch (err) {
      console.error('AUDIT HARNESS CRASH:', err);
      process.exitCode = 1;
    } finally {
      if (modeSummaries.length > 0) {
        writeAuditSummaryReport(modeSummaries);
      }
      clearTimeout(auditWatchdog);
      if (serverObj?.server) serverObj.server.close();
      app.exit(process.exitCode || 0);
    }
  })
  .catch((err) => {
    console.error('AUDIT STARTUP ERROR:', err);
    process.exit(1);
  });
