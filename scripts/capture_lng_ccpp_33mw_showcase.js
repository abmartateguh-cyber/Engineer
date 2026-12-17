'use strict';

/**
 * Captures high-resolution screenshots of the live OmniEng desktop application
 * displaying the 33.0 MWe LNG Regasification & Combined Cycle Power Plant (CCPP):
 *   1. OmniEng P&ID Studio (Units 100, 200, 400, 500) with Right Inspector & Schedules
 *   2. Multi-discipline FEED Package Dossier (KPIs, HMB, Chemical Catalog, SLD, Plot Plan, ESD Matrix)
 */

const path = require('path');
const fs = require('fs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runShowcaseCapture({ app, BrowserWindow }) {
  const repoOutDir = path.join(__dirname, '../output/lng_ccpp_33mw_feed/screenshots');
  // Optional secondary copy destination (FIP-30d): opt-in via OMNIENG_SHOWCASE_OUT instead
  // of a hard-coded personal path; screenshots always land in the repo output dir first.
  const brainDir = process.env.OMNIENG_SHOWCASE_OUT || null;
  fs.mkdirSync(repoOutDir, { recursive: true });
  if (brainDir) fs.mkdirSync(brainDir, { recursive: true });

  const saveShot = async (targetWin, filename) => {
    const img = await targetWin.webContents.capturePage();
    const buf = img.toPNG();
    fs.writeFileSync(path.join(repoOutDir, filename), buf);
    if (brainDir && fs.existsSync(brainDir)) {
      fs.writeFileSync(path.join(brainDir, filename), buf);
    }
    console.log(`[Capture] Saved ${filename} (${buf.length} bytes)`);
  };

  // ── Part 1: Capture Live OmniEng P&ID Studio ─────────────────────────────
  const win = new BrowserWindow({
    width: 1600,
    height: 1000,
    show: false,
    backgroundColor: '#0f172a',
    webPreferences: {
      preload: path.join(__dirname, '../preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) console.log(`[Renderer lvl=${level}] ${message}`);
  });

  await win.loadFile(path.join(__dirname, '../src/index.html'));
  await sleep(2200);

  // Switch to Plant studio, open P&ID Studio, maximize card, select lng_ccpp_33mw & generate
  await win.webContents.executeJavaScript(`
    (async () => {
      const plantTab = document.querySelector('.studio-btn[data-studio="oilgas"]');
      if (plantTab) plantTab.click();
      await new Promise(r => setTimeout(r, 400));

      const launchBtn = document.getElementById('btn-launch-pid-studio') || document.getElementById('ribbon-btn-pid');
      if (launchBtn) launchBtn.click();
      await new Promise(r => setTimeout(r, 700));

      const studio = window.pidStudioInstance;
      if (studio) {
        if (!studio.isMaximized) studio._toggleMaximize();
        const sel = document.getElementById('pid-template-select');
        if (sel) {
          sel.value = 'lng_ccpp_33mw';
          sel.dispatchEvent(new Event('change'));
        }
        await studio.generate('lng_ccpp_33mw');
      }
    })();
  `);

  // Wait for all 6 sheets + SVG to render
  for (let i = 0; i < 60; i++) {
    const ready = await win.webContents.executeJavaScript(`
      Boolean(
        window.pidStudioInstance &&
        window.pidStudioInstance.sheets &&
        window.pidStudioInstance.sheets.length === 6 &&
        document.querySelector('#pid-studio-body svg')
      )
    `);
    if (ready) break;
    await sleep(250);
  }
  await sleep(1000);

  const diag = await win.webContents.executeJavaScript(`
    (() => {
      const s = window.pidStudioInstance;
      return {
        sheets: s ? s.sheets.length : 0,
        eqCount: s && s.schedule && s.schedule.equipment ? s.schedule.equipment.length : 0,
        lineCount: s && s.schedule && s.schedule.lines ? s.schedule.lines.length : 0,
        valveCount: s && s.schedule && s.schedule.valves ? s.schedule.valves.length : 0,
        instCount: s && s.schedule && s.schedule.instruments ? s.schedule.instruments.length : 0,
        status: document.querySelector('#pid-studio-body .pid-statusline')?.textContent || ''
      };
    })();
  `);
  console.log('[Capture] Studio diagnostics:', JSON.stringify(diag));

  // Shot 1: Unit 100 Cryogenic Storage & BOG (Equipment Schedule + TK-1001A in Right Inspector)
  await win.webContents.executeJavaScript(`
    (() => {
      const studio = window.pidStudioInstance;
      if (!studio) return;
      studio._showSheet(0);
      studio._fitZoom();
      studio._inspectItem('TK-1001A');
      const eqTab = document.querySelector('.pid-schedule-tab[data-category="equipment"]');
      if (eqTab) eqTab.click();
    })();
  `);
  await sleep(600);
  await saveShot(win, '01_omnieng_pid_u100_cryo_storage.png');

  // Shot 2: Unit 200 HP Regasification (Lines Schedule + pipeline traced & inspected)
  await win.webContents.executeJavaScript(`
    (() => {
      const studio = window.pidStudioInstance;
      if (!studio) return;
      studio._showSheet(1);
      const linesTab = document.querySelector('.pid-schedule-tab[data-category="lines"]');
      if (linesTab) linesTab.click();
      const lines = (studio.schedule && studio.schedule.lines) || [];
      const u200Line =
        lines.find(l => l.sheetNumber === 2 || String(l.unit || '').includes('200') || String(l.lineNumber || l.tag || '').includes('-20')) ||
        lines[0];
      if (u200Line) {
        const tag = u200Line.lineNumber || u200Line.tag || u200Line.id;
        studio._traceLineInSvg(tag);
        studio._inspectItem(u200Line);
      }
      studio._fitZoom();
    })();
  `);
  await sleep(600);
  await saveShot(win, '02_omnieng_pid_u200_regasification_lines.png');

  // Shot 3: Unit 400 GTG (24.2 MWe) + Dual-Pressure HRSG + SCR (Valves Schedule + GT-4001 inspected)
  await win.webContents.executeJavaScript(`
    (() => {
      const studio = window.pidStudioInstance;
      if (!studio) return;
      studio._showSheet(3);
      const valTab = document.querySelector('.pid-schedule-tab[data-category="valves"]');
      if (valTab) valTab.click();
      studio._inspectItem('GT-4001');
      studio._fitZoom();
    })();
  `);
  await sleep(600);
  await saveShot(win, '03_omnieng_pid_u400_gtg_hrsg_scr.png');

  // Shot 4: Unit 500 STG (8.8 MWe) + Condenser & BFW (Instruments Schedule + ST-5001 inspected)
  await win.webContents.executeJavaScript(`
    (() => {
      const studio = window.pidStudioInstance;
      if (!studio) return;
      studio._showSheet(4);
      const instTab = document.querySelector('.pid-schedule-tab[data-category="instruments"]');
      if (instTab) instTab.click();
      studio._inspectItem('ST-5001');
      studio._fitZoom();
    })();
  `);
  await sleep(600);
  await saveShot(win, '04_omnieng_pid_u500_stg_condenser.png');

  // Shot 4b: Unit 400 zoomed process detail (Color by Fluid Service + GT-4001/HRSG-4001 close-up)
  await win.webContents.executeJavaScript(`
    (() => {
      const studio = window.pidStudioInstance;
      if (!studio) return;
      studio._showSheet(3);
      const colorSel = document.getElementById('pid-color-mode');
      if (colorSel) {
        colorSel.value = 'service';
        colorSel.dispatchEvent(new Event('change'));
      }
      studio._inspectItem('HRSG-4001');
      studio._locateTagInSvg('HRSG-4001');
      studio._setZoom(1.15);
    })();
  `);
  await sleep(600);
  await saveShot(win, '10_omnieng_pid_u400_color_by_service_zoom.png');

  // ── Part 2: Capture Interactive Multi-Discipline FEED Package Dossier ────
  const dossierWin = new BrowserWindow({
    width: 1600,
    height: 1000,
    show: false,
    backgroundColor: '#f8fafc',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  // Destroy first window after dossierWin is created so macOS app stays active
  win.destroy();

  const dossierPath = path.resolve(__dirname, '../output/lng_ccpp_33mw_feed/FEED_PACKAGE_DOSSIER.html');
  await dossierWin.loadFile(dossierPath);
  await sleep(1000);

  // Shot 5: Dossier KPIs & 20-Stream HMB Table
  await dossierWin.webContents.executeJavaScript(`window.scrollTo(0, 0);`);
  await sleep(300);
  await saveShot(dossierWin, '05_feed_dossier_kpis_hmb.png');

  // Shot 6: Section 2 Chemical, Catalyst, Adsorbent & Water Treatment Catalog
  await dossierWin.webContents.executeJavaScript(`
    (() => {
      const h2s = Array.from(document.querySelectorAll('h2'));
      const chemH2 = h2s.find(h => h.textContent.includes('Chemical, Catalyst'));
      if (chemH2) chemH2.scrollIntoView({ behavior: 'instant', block: 'start' });
    })();
  `);
  await sleep(300);
  await saveShot(dossierWin, '06_feed_dossier_chemical_catalog.png');

  const captureDossierHeadingSection = async (headingMatch, outName) => {
    await dossierWin.webContents.executeJavaScript(`
      (() => {
        const h2s = Array.from(document.querySelectorAll('h2'));
        const target = h2s.find(h => h.textContent.includes(${JSON.stringify(headingMatch)}));
        if (!target) return;
        const nextEl = target.nextElementSibling;
        if (nextEl) {
          const svg = nextEl.querySelector('svg') || (nextEl.tagName === 'svg' ? nextEl : null);
          if (svg) {
            svg.style.width = '100%';
            svg.style.height = 'auto';
            svg.style.maxHeight = '760px';
            svg.style.display = 'block';
            svg.style.margin = '0 auto';
          }
        }
        target.scrollIntoView({ behavior: 'instant', block: 'start' });
      })();
    `);
    await sleep(400);
    await saveShot(dossierWin, outName);
  };

  // Shot 7: Section 5 Electrical Single-Line Diagram
  await captureDossierHeadingSection('Electrical Single-Line Diagram', '07_feed_dossier_electrical_sld.png');

  // Shot 8: Section 6 Plant Plot Plan
  await captureDossierHeadingSection('Plant Plot Plan', '08_feed_dossier_plant_plot_plan.png');

  // Shot 9: Section 7 IEC 61511 Emergency Shutdown Cause & Effect Matrix
  await captureDossierHeadingSection('Cause & Effect Matrix', '09_feed_dossier_esd_matrix.png');

  dossierWin.destroy();
  console.log('[Capture] All 10 screenshots captured successfully.');
  app.exit(0);
}

module.exports = { runShowcaseCapture };
