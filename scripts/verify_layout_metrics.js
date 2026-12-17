/**
 * Layout Overlap Verification Script
 * Validates CSS Grid non-overlapping layout bounds across 5 window sizes
 * (small → 4K desktop):
 *   720x540, 1024x640, 1280x760, 1440x900, 1920x1080.
 * Requires Electron (run inside the app toolchain). Each resolution reuses one
 * hidden BrowserWindow, re-measures the workstation chrome boxes, and asserts
 * the abutment edges; a missing box is reported as a labeled FAIL (exit 1)
 * instead of an uncaught throw inside the whenReady handler.
 */

const { app, BrowserWindow } = require('electron');
const path = require('path');

app.whenReady().then(async () => {
  const resolutions = [
    { w: 720, h: 540 },
    { w: 1024, h: 640 },
    { w: 1280, h: 760 },
    { w: 1440, h: 900 },
    { w: 1920, h: 1080 }
  ];

  const win = new BrowserWindow({
    width: 1024,
    height: 640,
    minWidth: 720,
    minHeight: 540,
    show: false,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  await win.loadFile(path.join(__dirname, '../src/index.html'));
  await new Promise((r) => setTimeout(r, 350));

  for (const res of resolutions) {
    win.setSize(res.w, res.h);
    await new Promise((r) => setTimeout(r, 250));

    const metrics = await win.webContents.executeJavaScript(`(() => {
      const getBox = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          sel,
          top: Math.round(r.top),
          bottom: Math.round(r.bottom),
          left: Math.round(r.left),
          right: Math.round(r.right),
          width: Math.round(r.width),
          height: Math.round(r.height)
        };
      };

      return {
        topbar: getBox('.topbar'),
        toolbar: getBox('.context-toolbar'),
        rail: getBox('.activity-rail'),
        left: getBox('#left-sidebar'),
        splitterLeft: getBox('#splitter-left'),
        stage: getBox('.stage'),
        splitterRight: getBox('#splitter-right'),
        right: getBox('#right-inspector'),
        status: getBox('#workstation-status-bar'),
        tabBar: getBox('#workspace-tab-bar'),
        stageModeBar: getBox('#viewport-toolbar'),
        canvasHost: getBox('#canvas-host'),
        splitterDiag: getBox('#splitter-diag'),
        diagnosticsConsole: getBox('#diagnostics-console')
      };
    })()`);

    console.log(`\n=== Testing Resolution: ${res.w} x ${res.h} ===`);
    const tol = 1;
    // Guard: a null box (selector not rendered / not found) must produce a
    // labeled FAIL and skip this resolution, never an uncaught throw inside
    // the whenReady handler (which would exit without a readable reason).
    const requiredKeys = ['topbar', 'toolbar', 'rail', 'left', 'stage', 'right', 'status', 'tabBar', 'stageModeBar', 'canvasHost'];
    const missingKeys = requiredKeys.filter((k) => !metrics || !metrics[k]);
    if (missingKeys.length > 0) {
      console.error(`FAIL: ${res.w}x${res.h}: missing layout metrics for ${missingKeys.join(', ')} (selector not found / page not loaded)`);
      process.exitCode = 1;
      continue;
    }
    const check = (cond, passMsg, failMsg) => {
      if (cond) {
        console.log(`PASS: ${passMsg}`);
      } else {
        console.error(`FAIL: ${failMsg}`);
        process.exitCode = 1;
      }
    };

    check(
      Math.abs(metrics.topbar.bottom - metrics.toolbar.top) <= tol,
      `Topbar and Toolbar abut at y=${metrics.topbar.bottom}px`,
      `Topbar bottom (${metrics.topbar.bottom}) != Toolbar top (${metrics.toolbar.top})`
    );
    check(
      Math.abs(metrics.toolbar.bottom - metrics.rail.top) <= tol,
      `Toolbar and Middle row abut at y=${metrics.toolbar.bottom}px`,
      `Toolbar bottom (${metrics.toolbar.bottom}) != Rail top (${metrics.rail.top})`
    );
    check(
      Math.abs(metrics.rail.bottom - metrics.status.top) <= tol,
      `Middle row and Status bar abut at y=${metrics.rail.bottom}px`,
      `Rail bottom (${metrics.rail.bottom}) != Status top (${metrics.status.top})`
    );

    if (metrics.left && metrics.left.width > 0) {
      check(
        Math.abs(metrics.rail.right - metrics.left.left) <= tol,
        `Rail and Left Sidebar abut at x=${metrics.rail.right}px`,
        `Rail right (${metrics.rail.right}) != Left Sidebar left (${metrics.left.left})`
      );
      if (metrics.splitterLeft && metrics.splitterLeft.width > 0) {
        check(
          Math.abs(metrics.left.right - metrics.splitterLeft.left) <= tol &&
            Math.abs(metrics.splitterLeft.right - metrics.stage.left) <= tol,
          `Left Sidebar -> Splitter (${metrics.splitterLeft.width}px) -> Stage abut at x=${metrics.left.right}..${metrics.stage.left}px`,
          `Left Sidebar (${metrics.left.right}) / Splitter-L (${metrics.splitterLeft.left}..${metrics.splitterLeft.right}) / Stage (${metrics.stage.left}) mismatch`
        );
      } else {
        check(
          Math.abs(metrics.left.right - metrics.stage.left) <= tol,
          `Left Sidebar and Stage abut at x=${metrics.left.right}px`,
          `Left Sidebar right (${metrics.left.right}) != Stage left (${metrics.stage.left})`
        );
      }
    } else {
      check(
        Math.abs(metrics.rail.right - metrics.stage.left) <= tol,
        `Collapsed Left: Rail and Stage abut at x=${metrics.rail.right}px`,
        `Rail right (${metrics.rail.right}) != Stage left (${metrics.stage.left})`
      );
    }

    // Ribbon is a single 40px row at every size (scrolls horizontally, never wraps).
    const toolbarH = metrics.toolbar.bottom - metrics.toolbar.top;
    check(
      toolbarH <= 44,
      `Toolbar is a single row (h=${toolbarH}px)`,
      `Toolbar wrapped to ${toolbarH}px (expected single row <= 44px)`
    );
    // Right inspector: docked abutment above 1100px; overlay drawer at <=1100px
    // (stage extends to the window's right edge underneath the drawer).
    if (res.w <= 1100) {
      check(
        Math.abs(metrics.stage.right - res.w) <= tol + 2,
        `Overlay Right Inspector: stage spans to window right edge x=${metrics.stage.right}px`,
        `Overlay mode: stage right (${metrics.stage.right}) != window width (${res.w})`
      );
    } else if (metrics.splitterRight && metrics.splitterRight.width > 0) {
      check(
        Math.abs(metrics.stage.right - metrics.splitterRight.left) <= tol &&
          Math.abs(metrics.splitterRight.right - metrics.right.left) <= tol,
        `Stage -> Splitter (${metrics.splitterRight.width}px) -> Right Inspector abut at x=${metrics.stage.right}..${metrics.right.left}px`,
        `Stage (${metrics.stage.right}) / Splitter-R (${metrics.splitterRight.left}..${metrics.splitterRight.right}) / Right Inspector (${metrics.right.left}) mismatch`
      );
    } else {
      check(
        Math.abs(metrics.stage.right - metrics.right.left) <= tol,
        `Stage and Right Inspector abut at x=${metrics.stage.right}px`,
        `Stage right (${metrics.stage.right}) != Right Inspector left (${metrics.right.left})`
      );
    }
    // Stage mode bar is a canvas overlay pill below the tab bar (by design):
    // the canvas starts immediately under the tab bar and the pill floats on it.
    check(
      Math.abs(metrics.tabBar.bottom - metrics.canvasHost.top) <= tol,
      `Canvas starts under tab bar at y=${metrics.canvasHost.top}px`,
      `Canvas top (${metrics.canvasHost.top}) != Tab bar bottom (${metrics.tabBar.bottom})`
    );
    check(
      metrics.stageModeBar.top >= metrics.tabBar.bottom &&
        metrics.stageModeBar.bottom > metrics.canvasHost.top &&
        metrics.stageModeBar.left >= metrics.stage.left &&
        metrics.stageModeBar.right <= metrics.stage.right + tol,
      `Mode bar overlays canvas at y=${metrics.stageModeBar.top}px..${metrics.stageModeBar.bottom}px`,
      `Mode bar outside stage/canvas overlap zone: top=${metrics.stageModeBar.top} bottom=${metrics.stageModeBar.bottom} left=${metrics.stageModeBar.left} right=${metrics.stageModeBar.right} stage=[${metrics.stage.left},${metrics.stage.right}]`
    );
    // Canvas-first budget: canvas must keep at least half the window height.
    const canvasShare = metrics.canvasHost.height / res.h;
    check(
      canvasShare >= 0.5,
      `Canvas height share ${(canvasShare * 100).toFixed(1)}% of ${res.h}px`,
      `Canvas height share ${(canvasShare * 100).toFixed(1)}% < 50% of ${res.h}px`
    );
    if (metrics.splitterDiag && metrics.splitterDiag.height > 0) {
      check(
        metrics.diagnosticsConsole &&
          metrics.diagnosticsConsole.height > 0 &&
          Math.abs(metrics.canvasHost.bottom - metrics.splitterDiag.top) <= tol &&
          Math.abs(metrics.splitterDiag.bottom - metrics.diagnosticsConsole.top) <= tol,
        `Canvas -> Diag Splitter (${metrics.splitterDiag.height}px) -> Diagnostics Console abut at y=${metrics.canvasHost.bottom}..${metrics.diagnosticsConsole?.top}px`,
        `Canvas (${metrics.canvasHost.bottom}) / Splitter-D (${metrics.splitterDiag.top}..${metrics.splitterDiag.bottom}) / Diagnostics (${metrics.diagnosticsConsole?.top}) mismatch`
      );
    } else {
      check(
        metrics.diagnosticsConsole &&
          metrics.diagnosticsConsole.height > 0 &&
          Math.abs(metrics.canvasHost.bottom - metrics.diagnosticsConsole.top) <= tol,
        `Canvas and Diagnostics Console abut at y=${metrics.canvasHost.bottom}px`,
        `Canvas bottom (${metrics.canvasHost.bottom}) != Diagnostics Console top (${metrics.diagnosticsConsole?.top})`
      );
    }
  }

  win.destroy();

  console.log('\n========================================');
  if (process.exitCode === 1) {
    console.error('LAYOUT CHECKS FAILED: SEE ERRORS ABOVE');
  } else {
    console.log('ALL RESOLUTION CHECKS PASSED: 0 OVERLAPS');
  }
  console.log('========================================\n');
  app.quit();
});
