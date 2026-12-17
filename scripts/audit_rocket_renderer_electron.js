'use strict';

// Real Electron integration check for sandboxed renderer -> preload -> ipcMain
// RocketCadGenerator -> typed-array transfer -> renderer Three.js hydration.
// Run with: node_modules/.bin/electron scripts/audit_rocket_renderer_electron.js

const assert = require('node:assert/strict');
const path = require('node:path');
const { app, BrowserWindow, ipcMain } = require('electron');

if (!process.versions.electron) {
  console.error(
    'Run this audit through Electron: node_modules/.bin/electron scripts/audit_rocket_renderer_electron.js'
  );
  process.exit(1);
}

const REPO_ROOT = path.resolve(__dirname, '..');
const { registerAllIpcHandlers } = require('../src/main/ipc');
const MAX_TRANSFER_BYTES = 16 * 1024 * 1024;

async function main() {
  await app.whenReady();
  // Electron sets appPath to the directory containing the harness when started
  // by script path. Production launches from the repository/package root.
  app.getAppPath = () => REPO_ROOT;
  registerAllIpcHandlers({ ipcMain });

  const win = new BrowserWindow({
    show: false,
    width: 1100,
    height: 800,
    webPreferences: {
      preload: path.join(REPO_ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  try {
    await win.loadFile(path.join(REPO_ROOT, 'src', 'index.html'));
    const prefs = win.webContents.getLastWebPreferences();
    assert.equal(prefs.contextIsolation, true);
    assert.equal(prefs.nodeIntegration, false);
    assert.equal(prefs.sandbox, true);

    const result = await Promise.race([
      win.webContents.executeJavaScript(`(async () => {
        if (typeof window.require !== 'undefined') throw new Error('Renderer unexpectedly has Node require');
        if (!window.omniEngAPI || typeof window.omniEngAPI.generateRocketEngineMesh !== 'function') {
          throw new Error('Typed rocket API is missing from preload');
        }
        const payload = await window.omniEngAPI.generateRocketEngineMesh({
          propellant: 'methalox', pcBar: 120, thrustN: 750000, expansionRatio: 40
        });
        const transfer = window.OmniRocketMeshTransfer;
        if (!transfer || typeof transfer.hydrateRocketThreeGroup !== 'function') {
          throw new Error('Rocket mesh transfer hydrator is unavailable');
        }
        const group = transfer.hydrateRocketThreeGroup(window.THREE, payload);
        const meshes = [];
        group.traverse(node => { if (node.isMesh) meshes.push(node); });
        const partNumbers = meshes.map(node => node.userData && node.userData.partNumber).filter(Boolean);
        const positions = meshes.reduce((sum, node) => sum + (node.geometry.getAttribute('position')?.count || 0), 0);
        const indices = meshes.reduce((sum, node) => sum + (node.geometry.index?.count || 0), 0);
        return {
          success: payload.success,
          generator: payload.generator,
          byteCount: payload.byteCount,
          nodeCount: payload.nodeCount,
          partMetadataCount: payload.partsList?.length || 0,
          meshes: meshes.length,
          partNumbers,
          positions,
          indices,
          hydratedRoot: group.name
        };
      })()`),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Rocket IPC integration timed out')), 60000))
    ]);

    assert.equal(result.success, true);
    assert.equal(result.generator, 'rocket_cad_generator');
    assert.ok(result.byteCount > 0 && result.byteCount <= MAX_TRANSFER_BYTES, `payload bytes: ${result.byteCount}`);
    assert.ok(result.nodeCount > 0 && result.nodeCount <= 256);
    assert.ok(result.partMetadataCount >= 10);
    assert.ok(result.meshes >= 20);
    assert.ok(result.positions > 10000);
    assert.ok(result.indices > 10000);
    assert.ok(result.partNumbers.includes('MCC-CHAMBER-01'));
    assert.ok(result.partNumbers.includes('TPA-TURBOPUMP-01'));
    console.log(
      `PASS real Electron rocket IPC: ${result.partMetadataCount} part records, ${result.meshes} meshes, ` +
        `${result.positions} vertices, ${result.byteCount} attribute bytes; sandbox/context isolation enabled`
    );

    // Exercise the real viewport's request token with two overlapping IPC
    // generations. The first render must be discarded after the second starts.
    const stale = await win.webContents.executeJavaScript(`(async () => {
      const viewport = window.viewport3D;
      if (!viewport || typeof viewport.renderNasaSpaceRocket3D !== 'function') {
        throw new Error('Rocket viewport is unavailable');
      }
      const older = viewport.renderNasaSpaceRocket3D('engine_macro');
      const newer = viewport.renderNasaSpaceRocket3D('engine_macro');
      const [oldResult, newResult] = await Promise.all([older, newer]);
      return {
        oldWasDiscarded: oldResult?.stale === true,
        latestInstalled: viewport.currentMesh === newResult?.group,
        latestGenerator: viewport.currentMesh?.userData?.generator,
        latestFallback: viewport.currentMesh?.userData?.isIllustrativeFallback,
        generation: viewport._rocketRenderGeneration
      };
    })()`);
    assert.equal(stale.oldWasDiscarded, true);
    assert.equal(stale.latestInstalled, true);
    assert.equal(stale.latestGenerator, 'rocket_cad_generator');
    assert.equal(stale.latestFallback, false);
    console.log(
      `PASS overlapping viewport renders: stale generation discarded; latest generation ${stale.generation} installed`
    );
  } finally {
    if (!win.isDestroyed()) win.destroy();
    app.quit();
  }
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : String(error));
  app.exit(1);
});
