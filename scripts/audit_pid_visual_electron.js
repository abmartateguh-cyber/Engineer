'use strict';

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow } = require('electron');

if (!process.versions?.electron || typeof app?.whenReady !== 'function') {
  console.error(
    'ERROR: scripts/audit_pid_visual_electron.js must be invoked via Electron, not plain Node.js.\n' +
      'Run: npx electron scripts/audit_pid_visual_electron.js'
  );
  process.exit(1);
}

const REPO_ROOT = path.resolve(__dirname, '..');
const { createWorkstationServer } = require('../src/main/workstation_web_server');

const SCREENSHOT_DIR = process.env.CAPTURE_OUTPUT_DIR
  ? path.resolve(process.env.CAPTURE_OUTPUT_DIR)
  : path.join(__dirname, '..', 'screenshots', 'pid');
const DOSSIER_HTML = path.resolve(__dirname, '..', 'output', 'lng_ccpp_33mw_feed', 'FEED_PACKAGE_DOSSIER.html');

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

async function capturePng(win, filename) {
  const image = await win.webContents.capturePage();
  const outPath = path.join(SCREENSHOT_DIR, filename);
  fs.writeFileSync(outPath, image.toPNG());
  console.log(`  [screenshot] saved ${outPath}`);
}

async function runNativeSvgReview() {
  const win = new BrowserWindow({
    width: 1600,
    height: 1100,
    show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true }
  });
  try {
    const sheets = ['01_UNIT100', '02_UNIT200', '03_UNIT300', '04_UNIT400', '05_UNIT500', '06_UNIT600'];
    for (const sheet of sheets) {
      const svgPath = path.join(REPO_ROOT, 'output/lng_ccpp_33mw_feed', `PID_SHEET_${sheet}.svg`);
      if (!fs.existsSync(svgPath)) throw new Error(`Missing native SVG: ${svgPath}`);
      const rawSvg = fs.readFileSync(svgPath, 'utf8');
      const svg = rawSvg.replace(
        '<svg xmlns="http://www.w3.org/2000/svg" width="1189mm" height="841mm"',
        '<svg xmlns="http://www.w3.org/2000/svg" width="4497px" height="3179px"'
      );
      if (svg === rawSvg) throw new Error(`Could not size native SVG review surface: ${svgPath}`);
      const html = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#ddd}svg{display:block}</style>${svg}`;
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      await win.webContents.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
      const dims = await win.webContents.executeJavaScript(`({
        viewport: [innerWidth, innerHeight],
        svg: [document.querySelector('svg').getBoundingClientRect().width, document.querySelector('svg').getBoundingClientRect().height],
        font: getComputedStyle(document.querySelector('svg text')).fontSize
      })`);
      console.log(`[native SVG review] ${sheet} viewport/sheet/font:`, JSON.stringify(dims));
      const positions = [['center', 1450, 1000]];
      if (sheet === '01_UNIT100') positions.push(['topleft', 0, 0], ['titleblock', 2850, 2200], ['titleblock_right', 3050, 2500]);
      for (const [region, x, y] of positions) {
        const file = `native_pid_${sheet.toLowerCase()}_${region}.png`;
        await win.webContents.executeJavaScript(`(() => {
          const el = document.querySelector('svg');
          el.style.position = 'absolute'; el.style.left = '${-x}px'; el.style.top = '${-y}px';
        })()`);
        await win.webContents.executeJavaScript('new Promise(r => setTimeout(r, 80))');
        await capturePng(win, file);
      }
    }
  } finally {
    win.destroy();
  }
}

function buildDomOverlapAuditScript() {
  return `(() => {
    const svgs = Array.from(document.querySelectorAll('svg')).filter(s => {
      const vb = s.getAttribute('viewBox') || '';
      return vb.includes('1189') && vb.includes('841') && s.getBoundingClientRect().width > 50;
    });
    const svg = svgs[0];
    if (!svg) return { error: 'No active 1189x841 SVG found' };

    const svgCtm = svg.getScreenCTM();
    if (!svgCtm) return { error: 'No getScreenCTM on SVG' };
    const invSvgCtm = svgCtm.inverse();

    function getSvgBox(el) {
      if (!el || typeof el.getBBox !== 'function') return null;
      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return null;
      const bb = el.getBBox();
      if (!bb || (bb.width === 0 && bb.height === 0)) return null;
      const elCtm = el.getScreenCTM();
      if (!elCtm) return null;
      const m = invSvgCtm.multiply(elCtm);
      const pts = [
        new DOMPoint(bb.x, bb.y).matrixTransform(m),
        new DOMPoint(bb.x + bb.width, bb.y).matrixTransform(m),
        new DOMPoint(bb.x + bb.width, bb.y + bb.height).matrixTransform(m),
        new DOMPoint(bb.x, bb.y + bb.height).matrixTransform(m)
      ];
      const xs = pts.map(p => p.x);
      const ys = pts.map(p => p.y);
      return {
        x1: Math.min(...xs),
        y1: Math.min(...ys),
        x2: Math.max(...xs),
        y2: Math.max(...ys)
      };
    }

    function overlaps(a, b, tol = 0.35) {
      return Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > tol &&
             Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1) > tol;
    }

    const annTexts = [];
    svg.querySelectorAll('.pid-plot-annotations text').forEach(t => {
      const box = getSvgBox(t);
      if (box) annTexts.push({ str: (t.textContent || '').trim(), ...box });
    });

    const pills = [];
    svg.querySelectorAll('.pid-line-callout-pill').forEach(p => {
      const cs = window.getComputedStyle(p);
      if (cs.display === 'none') return;
      const r = p.querySelector('.pid-pill-box') || p.querySelector('rect');
      const box = getSvgBox(r);
      if (box) pills.push({ tag: p.getAttribute('data-line-number') || 'pill', ...box });
    });

    const diamonds = [];
    svg.querySelectorAll('.pid-stream-diamond').forEach(d => {
      const cs = window.getComputedStyle(d);
      if (cs.display === 'none') return;
      const poly = d.tagName.toLowerCase() === 'polygon' ? d : d.querySelector('polygon');
      if (!poly) return;
      const box = getSvgBox(poly);
      if (box) diamonds.push({ tag: d.getAttribute('data-stream-number') || (d.textContent || '').trim(), ...box });
    });

    const insts = [];
    svg.querySelectorAll('[id^="inst-"]').forEach(g => {
      const box = getSvgBox(g);
      if (box) insts.push({ tag: g.getAttribute('data-tag') || g.id, ...box });
    });

    const valves = [];
    svg.querySelectorAll('[id^="valve-"]').forEach(g => {
      const box = getSvgBox(g);
      if (box) valves.push({ tag: g.getAttribute('data-tag') || g.id, ...box });
    });

    const trims = [];
    svg.querySelectorAll('.pid-equip-trim').forEach(g => {
      const cs = window.getComputedStyle(g);
      if (cs.display === 'none') return;
      g.querySelectorAll('circle, text').forEach(ch => {
        const box = getSvgBox(ch);
        if (box) trims.push({ tag: (ch.textContent || ch.tagName).trim(), ...box });
      });
    });

    const issues = [];
    for (let i = 0; i < annTexts.length; i++) {
      for (let j = i + 1; j < annTexts.length; j++) {
        if (overlaps(annTexts[i], annTexts[j], 0.35)) {
          issues.push({ type: 'text-text', a: annTexts[i], b: annTexts[j] });
        }
      }
      for (const p of pills) {
        if (overlaps(annTexts[i], p, 0.35)) issues.push({ type: 'text-pill', a: annTexts[i], b: p });
      }
      for (const d of diamonds) {
        if (overlaps(annTexts[i], d, 0.35)) issues.push({ type: 'text-diamond', a: annTexts[i], b: d });
      }
      for (const ins of insts) {
        if (overlaps(annTexts[i], ins, 0.35)) issues.push({ type: 'text-inst', a: annTexts[i], b: ins });
      }
      for (const tr of trims) {
        if (overlaps(annTexts[i], tr, 0.35)) issues.push({ type: 'text-trim', a: annTexts[i], b: tr });
      }
    }
    for (let i = 0; i < pills.length; i++) {
      for (let j = i + 1; j < pills.length; j++) {
        if (overlaps(pills[i], pills[j], 0.35)) issues.push({ type: 'pill-pill', a: pills[i], b: pills[j] });
      }
      for (const d of diamonds) {
        if (overlaps(pills[i], d, 0.35)) issues.push({ type: 'pill-diamond', a: pills[i], b: d });
      }
      for (const ins of insts) {
        if (overlaps(pills[i], ins, 0.35)) issues.push({ type: 'pill-inst', a: pills[i], b: ins });
      }
      for (const v of valves) {
        if (overlaps(pills[i], v, 0.35)) issues.push({ type: 'pill-valve', a: pills[i], b: v });
      }
    }
    for (let i = 0; i < insts.length; i++) {
      for (let j = i + 1; j < insts.length; j++) {
        if (overlaps(insts[i], insts[j], 0.35)) issues.push({ type: 'inst-inst', a: insts[i], b: insts[j] });
      }
    }

    return {
      counts: {
        annTexts: annTexts.length,
        pills: pills.length,
        diamonds: diamonds.length,
        insts: insts.length,
        valves: valves.length,
        trims: trims.length
      },
      issues
    };
  })()`;
}

if (typeof app.disableHardwareAcceleration === 'function') {
  app.disableHardwareAcceleration();
}
if (app.commandLine) {
  app.commandLine.appendSwitch('no-sandbox');
  app.commandLine.appendSwitch('disable-gpu-sandbox');
}

async function run() {
  console.error('[Audit Step 0] run() entered');
  ensureDir(SCREENSHOT_DIR);
  const { server, port, host } = createWorkstationServer({ port: 0, host: '127.0.0.1' });
  if (!server.listening) {
    await new Promise((resolve) => server.listen(port, host, resolve));
  }
  const actualPort = server.address().port;
  const baseUrl = `http://127.0.0.1:${actualPort}/`;
  console.error(`[Audit] Web Workstation server listening at ${baseUrl}`);

  const win = new BrowserWindow({
    width: 1540,
    height: 980,
    show: false,
    backgroundColor: '#0f172a',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  win.webContents.on('console-message', (_e, level, msg) => {
    if (level >= 2) console.error(`  [renderer:${level}] ${msg}`);
  });
  win.webContents.on('render-process-gone', (_e, details) => {
    console.error('  [renderer-gone]', details);
  });
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error(`  [did-fail-load] ${code} ${desc} (${url})`);
  });

  try {
    // ── PART 1: Audit FEED_PACKAGE_DOSSIER.html ──────────────────────────
    console.log('\n[Audit Part 1] Loading FEED_PACKAGE_DOSSIER.html...');
    if (!fs.existsSync(DOSSIER_HTML)) {
      throw new Error(`Missing FEED dossier HTML at ${DOSSIER_HTML}; generate FEED outputs before running visual audit.`);
    }
    await win.loadFile(DOSSIER_HTML);
    await win.webContents.executeJavaScript('new Promise(r => setTimeout(r, 400))');

    const tabCount = await win.webContents.executeJavaScript(`
      document.querySelectorAll('#pid-tabs-bar .pid-tab-btn').length
    `);
    console.log(`[Audit Part 1] Found ${tabCount} sheet tabs in dossier`);
    if (!tabCount || tabCount <= 0) {
      throw new Error('No sheet tabs found in FEED_PACKAGE_DOSSIER.html');
    }

    let dossierTotalIssues = 0;
    let svgAuditErrors = 0;
    for (let idx = 0; idx < tabCount; idx++) {
      await win.webContents.executeJavaScript(`
        document.querySelectorAll('#pid-tabs-bar .pid-tab-btn')[${idx}].click();
      `);
      await win.webContents.executeJavaScript('new Promise(r => setTimeout(r, 150))');
      const res = await win.webContents.executeJavaScript(buildDomOverlapAuditScript());
      console.log(`  Sheet ${idx + 1} counts=${JSON.stringify(res.counts)} issues=${res.issues ? res.issues.length : res.error}`);
      if (res.error) svgAuditErrors++;
      if (res.issues && res.issues.length > 0) {
        dossierTotalIssues += res.issues.length;
        for (const iss of res.issues.slice(0, 10)) {
          console.log(`    ISSUE [${iss.type}]: "${iss.a.str || iss.a.tag}" vs "${iss.b.str || iss.b.tag}"`, JSON.stringify({ a: iss.a, b: iss.b }));
        }
      }
      if (idx === 0 || idx === 3 || idx === 5) {
        await win.webContents.executeJavaScript(`
          document.querySelector('.pid-sheet-stage')?.scrollIntoView({ block: 'center' });
        `);
        await win.webContents.executeJavaScript('new Promise(r => setTimeout(r, 120))');
        await capturePng(win, `dossier_u${idx + 1}00.png`);
      }
    }

    // ── PART 1B: Audit Secondary SVGs in Dossier & ILD SVGs ──────────────
    const secAudit = await win.webContents.executeJavaScript(`(() => {
      const containers = Array.from(document.querySelectorAll('.svg-container svg'));
      const names = ['ELECTRICAL_SINGLE_LINE_DIAGRAM', 'PLANT_PLOT_PLAN', 'ESD_CAUSE_EFFECT_MATRIX'];
      return containers.map((svg, idx) => {
        const vb = (svg.getAttribute('viewBox') || '').trim().split(/\\s+/).map(Number);
        const vbW = vb[2] || 1200;
        const vbH = vb[3] || 900;
        const svgCtm = svg.getScreenCTM();
        const inv = svgCtm ? svgCtm.inverse() : null;
        const texts = [];
        const clipped = [];
        svg.querySelectorAll('text').forEach((t) => {
          const cs = window.getComputedStyle(t);
          if (cs.display === 'none' || cs.visibility === 'hidden') return;
          const bb = t.getBBox();
          const ctm = t.getScreenCTM();
          if (!bb || !ctm || !inv || (bb.width === 0 && bb.height === 0)) return;
          const m = inv.multiply(ctm);
          const pts = [
            new DOMPoint(bb.x, bb.y).matrixTransform(m),
            new DOMPoint(bb.x + bb.width, bb.y + bb.height).matrixTransform(m)
          ];
          const box = {
            str: (t.textContent || '').trim(),
            x1: Math.min(pts[0].x, pts[1].x),
            y1: Math.min(pts[0].y, pts[1].y),
            x2: Math.max(pts[0].x, pts[1].x),
            y2: Math.max(pts[0].y, pts[1].y)
          };
          texts.push(box);
          if (box.x1 < -1 || box.y1 < -1 || box.x2 > vbW + 1 || box.y2 > vbH + 1) {
            clipped.push(box);
          }
        });
        const overlaps = [];
        for (let i = 0; i < texts.length; i++) {
          for (let j = i + 1; j < texts.length; j++) {
            const a = texts[i];
            const b = texts[j];
            if (Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > 0.5 &&
                Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1) > 0.5) {
              overlaps.push({ a: a.str, b: b.str, abox: a, bbox: b });
            }
          }
        }
        return { name: names[idx] || ('SVG_' + idx), textCount: texts.length, overlaps, clipped };
      });
    })()`);
    console.log('\n[Audit Part 1B] Secondary SVGs DOM BBox check:');
    let secondaryOverlaps = 0;
    let secondaryClipped = 0;
    for (const s of secAudit) {
      secondaryOverlaps += s.overlaps.length;
      secondaryClipped += s.clipped.length;
      console.log(`  ${s.name}: texts=${s.textCount}, textOverlaps=${s.overlaps.length}, clipped=${s.clipped.length}`);
      for (const ov of s.overlaps.slice(0, 8)) {
        console.log(`    OVERLAP: "${ov.a}" vs "${ov.b}"`, JSON.stringify({ a: ov.abox, b: ov.bbox }));
      }
      for (const cl of s.clipped.slice(0, 8)) {
        console.log(`    CLIPPED: "${cl.str}"`, JSON.stringify(cl));
      }
    }

    if (process.env.PID_DOSSIER_ONLY === '1') {
      const dossierVisualIssues =
        dossierTotalIssues + secondaryOverlaps + secondaryClipped;
      console.log(
        `\n[Audit Summary] dossierIssues=${dossierTotalIssues}, secondaryOverlaps=${secondaryOverlaps}, secondaryClipped=${secondaryClipped}, svgAuditErrors=${svgAuditErrors}, dossierVisualIssues=${dossierVisualIssues}`
      );
      if (dossierVisualIssues > 0 || svgAuditErrors > 0) {
        throw new Error(
          `Dossier visual audit failed: dossierVisualIssues=${dossierVisualIssues}, svgAuditErrors=${svgAuditErrors}`
        );
      }
      return;
    }

    // ── PART 2: Audit Web Workstation (127.0.0.1) P&ID Studio ────────────
    console.log(`\n[Audit Part 2] Loading Web Workstation at ${baseUrl}...`);
    await win.loadURL(baseUrl);
    await win.webContents.executeJavaScript('new Promise(r => setTimeout(r, 600))');

    const bridgeCheck = await win.webContents.executeJavaScript(`({
      hasOmniEngAPI: typeof window.omniEngAPI === 'object' && typeof window.omniEngAPI.generatePID === 'function',
      hasPidBtn: !!document.getElementById('ribbon-btn-pid')
    })`);
    console.log('[Audit Part 2] Bridge check:', JSON.stringify(bridgeCheck));
    if (!bridgeCheck.hasOmniEngAPI || !bridgeCheck.hasPidBtn) {
      throw new Error('Web workstation bridge or P&ID Studio button missing');
    }

    // Open P&ID Studio modal
    await win.webContents.executeJavaScript(`
      document.getElementById('ribbon-btn-pid').click();
    `);
    await win.webContents.executeJavaScript(`
      new Promise((resolve, reject) => {
        const start = Date.now();
        const timer = setInterval(() => {
          const ui = window.pidStudioInstance;
          if (ui && !ui.generating && ui.sheets && ui.sheets.length > 0) {
            clearInterval(timer);
            resolve(true);
          } else if (Date.now() - start > 15000) {
            clearInterval(timer);
            reject(new Error('Timeout waiting for initial P&ID generation'));
          }
        }, 100);
      })
    `);

    // Switch template to lng_ccpp_33mw and generate 6 sheets via HTTP /api/ipc
    await win.webContents.executeJavaScript(`
      (async () => {
        const ui = window.pidStudioInstance;
        await ui.generate('lng_ccpp_33mw');
      })()
    `);
    await win.webContents.executeJavaScript('new Promise(r => setTimeout(r, 300))');

    const studioMeta = await win.webContents.executeJavaScript(`({
      sheets: window.pidStudioInstance.sheets.length,
      mode: window.pidStudioInstance.mode,
      cleanIsaMode: window.pidStudioInstance.viewOptions.cleanIsaMode
    })`);
    console.log('[Audit Part 2] Loaded lng_ccpp_33mw in Web Workstation:', JSON.stringify(studioMeta));

    let studioIssuesClean = 0;
    let studioIssuesPills = 0;
    for (let sIdx = 0; sIdx < studioMeta.sheets; sIdx++) {
      await win.webContents.executeJavaScript(`
        window.pidStudioInstance._showSheet(${sIdx});
        window.pidStudioInstance._fitZoom();
        window.pidStudioInstance._toggleCleanIsaMode(true);
      `);
      await win.webContents.executeJavaScript('new Promise(r => setTimeout(r, 120))');
      const resClean = await win.webContents.executeJavaScript(buildDomOverlapAuditScript());
      if (resClean.error) svgAuditErrors++;
      studioIssuesClean += (resClean.issues || []).length;
      console.log(`  [Workstation Clean ISA] Sheet ${sIdx + 1} counts=${JSON.stringify(resClean.counts)} issues=${(resClean.issues || []).length}`);
      if (resClean.issues && resClean.issues.length > 0) {
        for (const iss of resClean.issues.slice(0, 6)) {
          console.log(`    CLEAN ISSUE [${iss.type}]: "${iss.a.str || iss.a.tag}" vs "${iss.b.str || iss.b.tag}"`);
        }
      }

      if (sIdx === 0) {
        await capturePng(win, 'workstation_pid_u100.png');
      } else if (sIdx === 3) {
        await capturePng(win, 'workstation_pid_u400.png');
      }

      await win.webContents.executeJavaScript(`
        window.pidStudioInstance._toggleCalloutCards(true);
      `);
      await win.webContents.executeJavaScript('new Promise(r => setTimeout(r, 120))');
      const resPills = await win.webContents.executeJavaScript(buildDomOverlapAuditScript());
      if (resPills.error) svgAuditErrors++;
      studioIssuesPills += (resPills.issues || []).length;
      console.log(`  [Workstation With Pills] Sheet ${sIdx + 1} counts=${JSON.stringify(resPills.counts)} issues=${(resPills.issues || []).length}`);
      if (resPills.issues && resPills.issues.length > 0) {
        for (const iss of resPills.issues.slice(0, 6)) {
          console.log(`    PILL ISSUE [${iss.type}]: "${iss.a.str || iss.a.tag}" vs "${iss.b.str || iss.b.tag}"`);
        }
      }
    }

    if (process.env.PID_PRINT_REVIEW === '1') {
      const detailState = await win.webContents.executeJavaScript(`(() => {
        const ui = window.pidStudioInstance;
        ui._showSheet(0);
        ui._fitZoom();
        ui._setZoom(1.5);
        return {
          activeSheetIndex: ui.activeSheetIndex,
          zoom: ui.zoom,
          readout: ui.elements.zoomLabel?.textContent,
          activeTab: ui.elements.tabStrip?.querySelector('.active')?.textContent
        };
      })()`);
      console.log('[print review] readable-zoom state:', JSON.stringify(detailState));
      if (detailState.activeSheetIndex !== 0 || detailState.zoom < 1.4) {
        throw new Error(`Readable-zoom setup failed: ${JSON.stringify(detailState)}`);
      }
      await win.webContents.executeJavaScript('new Promise(r => setTimeout(r, 180))');
      await capturePng(win, 'workstation_pid_u100_detail.png');

      const exportResult = await win.webContents.executeJavaScript(`(async () => {
        const ui = window.pidStudioInstance;
        const originalCreateObjectURL = URL.createObjectURL;
        let capturedBlob = null;
        URL.createObjectURL = (blob) => {
          capturedBlob = blob;
          return originalCreateObjectURL.call(URL, blob);
        };
        try {
          ui.elements.btnDownloadSvg.click();
          if (!capturedBlob) return { ok: false, reason: 'SVG button did not create a Blob' };
          const content = await capturedBlob.text();
          return {
            ok: /^<svg\\b/.test(content) && /width="1189mm"/.test(content) && /height="841mm"/.test(content),
            type: capturedBlob.type,
            bytes: capturedBlob.size,
            physicalSize: (content.match(/<svg[^>]*>/) || [''])[0]
          };
        } finally {
          URL.createObjectURL = originalCreateObjectURL;
        }
      })()`);
      console.log('[print review] actual SVG button export:', JSON.stringify(exportResult));
      if (!exportResult.ok) throw new Error(`SVG export payload mismatch: ${JSON.stringify(exportResult)}`);

      await win.webContents.executeJavaScript('window.pidStudioInstance._fitZoom()');
      const pdfPath = path.join(SCREENSHOT_DIR, 'workstation_pid_u100_print.pdf');
      try {
        const pdf = await win.webContents.printToPDF({
          pageSize: { width: 1189000, height: 841000 },
          printBackground: true,
          margins: { top: 0, bottom: 0, left: 0, right: 0 }
        });
        fs.writeFileSync(pdfPath, pdf);
        console.log(`  [print review] saved ${pdfPath} (${pdf.length} bytes)`);
      } catch (err) {
        console.error(`[print review] PDF generation unavailable in hidden audit window: ${err.message}`);
      }
    }

    // Test direct canvas drag in default 'pan' mode!
    await win.webContents.executeJavaScript(`
      window.pidStudioInstance._showSheet(0);
      window.pidStudioInstance._fitZoom();
      window.pidStudioInstance._toggleCleanIsaMode(true);
    `);
    await win.webContents.executeJavaScript('new Promise(r => setTimeout(r, 150))');

    const dragResult = await win.webContents.executeJavaScript(`(() => {
      const ui = window.pidStudioInstance;
      const eq = ui.svgNode.querySelector('[data-tag="TK-1001A"]');
      if (!eq) return { ok: false, reason: 'TK-1001A not found' };
      const beforeTf = eq.getAttribute('transform') || '';
      const beforePan = { x: ui.panX, y: ui.panY };
      const r = eq.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      eq.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: cx, clientY: cy }));
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, clientX: cx + 40, clientY: cy + 25 }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, clientX: cx + 40, clientY: cy + 25 }));
      const afterTf = eq.getAttribute('transform') || '';
      const modeAfterSymbol = ui.mode;

      // Now drag empty background rect to verify canvas pan still works seamlessly
      const bg = ui.svgNode.querySelector('rect');
      const br = ui.elements.previewHost.getBoundingClientRect();
      const bx = br.left + 15;
      const by = br.top + 15;
      bg.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: bx, clientY: by }));
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, clientX: bx + 30, clientY: by + 20 }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, clientX: bx + 30, clientY: by + 20 }));
      const afterPan = { x: ui.panX, y: ui.panY };

      // Undo symbol move so sheet stays clean
      ui.undo();
      ui._fitZoom();

      return {
        ok: beforeTf !== afterTf && (afterPan.x !== beforePan.x || afterPan.y !== beforePan.y),
        modeAfterSymbol,
        beforeTf,
        afterTf,
        beforePan,
        afterPan
      };
    })()`);
    console.log('[Audit Part 2] Direct canvas drag & background pan in default mode:', JSON.stringify(dragResult));
    if (!dragResult.ok) throw new Error('Direct canvas drag/pan verification failed!');

    // Open Upgrade Plant Engine modal, capture screenshot, apply 50.0 MW upgrade via HTTP IPC
    await win.webContents.executeJavaScript(`
      document.getElementById('pid-btn-upgrade-plant').click();
    `);
    await win.webContents.executeJavaScript('new Promise(r => setTimeout(r, 150))');
    await capturePng(win, 'workstation_upgrade_modal.png');

    await win.webContents.executeJavaScript(`
      (async () => {
        document.getElementById('pid-upg-template').value = 'lng_ccpp_33mw';
        document.getElementById('pid-upg-gross-mw').value = '50';
        document.getElementById('pid-upg-gtg-mw').value = '36.67';
        document.getElementById('pid-upg-stg-mw').value = '13.33';
        document.getElementById('pid-upg-sendout-p').value = '44';
        document.getElementById('pid-upg-superheat-t').value = '65';
        await window.pidStudioInstance.applyPlantUpgrade();
      })()
    `);
    await win.webContents.executeJavaScript('new Promise(r => setTimeout(r, 250))');

    const upgradeCheck = await win.webContents.executeJavaScript(`({
      grossMW: window.pidStudioInstance.plantSummary?.plantCapacity?.grossElectricalOutputMWe,
      statusText: window.pidStudioInstance.elements.status.textContent,
      line2003P: window.pidStudioInstance.schedule.lines.find(l => l.lineNumber.startsWith('L-2003'))?.operatingPressureBarg,
      line3006T: window.pidStudioInstance.schedule.lines.find(l => l.lineNumber.startsWith('L-3006'))?.operatingTemperatureC,
      sheets: window.pidStudioInstance.sheets.length
    })`);
    console.log('[Audit Part 2] Upgraded 50 MW check over 127.0.0.1 HTTP IPC:', JSON.stringify(upgradeCheck));
    await win.webContents.executeJavaScript(`
      window.pidStudioInstance._showSheet(3);
      window.pidStudioInstance._fitZoom();
    `);
    await win.webContents.executeJavaScript('new Promise(r => setTimeout(r, 150))');
    await capturePng(win, 'workstation_pid_upgraded_50mw.png');

    const totalVisualIssues =
      dossierTotalIssues + secondaryOverlaps + secondaryClipped + studioIssuesClean + studioIssuesPills;
    console.log(
      `\n[Audit Summary] dossierIssues=${dossierTotalIssues}, secondaryOverlaps=${secondaryOverlaps}, secondaryClipped=${secondaryClipped}, studioCleanIssues=${studioIssuesClean}, studioPillsIssues=${studioIssuesPills}, svgAuditErrors=${svgAuditErrors}, totalVisualIssues=${totalVisualIssues}`
    );
    if (totalVisualIssues > 0 || svgAuditErrors > 0) {
      throw new Error(
        `Visual audit failed: totalVisualIssues=${totalVisualIssues}, svgAuditErrors=${svgAuditErrors}`
      );
    }
  } finally {
    win.destroy();
    await new Promise((resolve) => server.close(resolve));
  }
}

console.error('[Audit Boot] Waiting for app.whenReady()...');
const watchdog = setTimeout(() => {
  console.error('[Audit Timeout] Exceeded 45s, forcing exit');
  process.exit(2);
}, 45000);
if (watchdog.unref) watchdog.unref();

app.whenReady().then(async () => {
  console.error('[Audit Boot] app.whenReady() resolved');
  if (typeof app.setAppPath === 'function') app.setAppPath(REPO_ROOT);
  else app.getAppPath = () => REPO_ROOT;
  try {
    if (path.resolve(app.getAppPath()) !== REPO_ROOT) {
      throw new Error(`Audit app path mismatch: expected ${REPO_ROOT}, got ${app.getAppPath()}`);
    }
    if (process.env.PID_NATIVE_SVG_REVIEW === '1') {
      await runNativeSvgReview();
      clearTimeout(watchdog);
      app.exit(0);
      return;
    }
    await run();
    clearTimeout(watchdog);
    app.exit(0);
  } catch (err) {
    clearTimeout(watchdog);
    console.error('[Audit Fatal Error]', err);
    app.exit(1);
  }
});
