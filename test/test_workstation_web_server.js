'use strict';

const assert = require('assert');
const http = require('http');
const { createWorkstationServer } = require('../src/main/workstation_web_server');
const fs = require('fs');
const path = require('path');

// Derived from preload.js so the expectation tracks the real channel set.
const PRELOAD_CHANNELS = new Set(
  (
    fs
      .readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8')
      .match(/ipcRenderer\.invoke\(\s*['"]([^'"]+)['"]/g) || []
  ).map((m) => m.match(/['"]([^'"]+)['"]/)[1])
);
const EXPECTED_CHANNELS = PRELOAD_CHANNELS.size;

// Bridge parity pin (FIP-32): the hand-maintained browser_ipc_bridge.js channel
// table must expose exactly the same omni:* channel set as preload.js. Drift in
// either file fails here instead of surfacing as a silent web-mode no-op.
const omniChannelsOf = (filePath) =>
  new Set(
    [...fs.readFileSync(filePath, 'utf8').matchAll(/['"](omni:[a-z0-9-]+)['"]/g)].map((m) => m[1])
  );
const PRELOAD_OMNI_CHANNELS = omniChannelsOf(path.join(__dirname, '..', 'preload.js'));
const BRIDGE_OMNI_CHANNELS = omniChannelsOf(path.join(__dirname, '..', 'src/ui/browser_ipc_bridge.js'));
const preloadOnlyOmni = [...PRELOAD_OMNI_CHANNELS].filter((c) => !BRIDGE_OMNI_CHANNELS.has(c)).sort();
const bridgeOnlyOmni = [...BRIDGE_OMNI_CHANNELS].filter((c) => !PRELOAD_OMNI_CHANNELS.has(c)).sort();
assert.deepStrictEqual(
  { preloadOnlyOmni, bridgeOnlyOmni },
  { preloadOnlyOmni: [], bridgeOnlyOmni: [] },
  `preload/browser_ipc_bridge omni channel parity drift (preload-only: ${preloadOnlyOmni.join(', ') || 'none'}; bridge-only: ${bridgeOnlyOmni.join(', ') || 'none'})`
);
assert.ok(PRELOAD_OMNI_CHANNELS.size > 0, 'preload omni channel set must be non-empty');
console.log(`  ✓ ${PRELOAD_OMNI_CHANNELS.size} omni channels identical in preload.js and browser_ipc_bridge.js\n`);

// Channels kept registered on the main-process IPC router for backward-compatible
// direct-handler tests while browser_ipc_bridge.js and preload.js both invoke
// the canonical options channel.
const LEGACY_UNEXPOSED_IPC_CHANNELS = new Set(['omni:synthesize-verilog']);

function makeRequest(options, postData) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body
        });
      });
    });
    req.on('error', reject);
    if (postData) {
      req.write(typeof postData === 'string' ? postData : JSON.stringify(postData));
    }
    req.end();
  });
}

(async () => {
  console.log('================================================================');
  console.log('       TESTING WORKSTATION WEB SERVER & IPC BRIDGE              ');
  console.log('================================================================\n');

  const TEST_PORT = 3199;
  const { server, port, host, token, ipcHandlers } = createWorkstationServer({ port: TEST_PORT, host: '127.0.0.1' });

  await new Promise((resolve) => server.listen(port, host, resolve));
  console.log(`[1] Server started on http://${host}:${port}`);
  assert.ok(
    ipcHandlers.size >= EXPECTED_CHANNELS && ipcHandlers.size <= EXPECTED_CHANNELS + LEGACY_UNEXPOSED_IPC_CHANNELS.size,
    `Expected ${EXPECTED_CHANNELS} (+legacy compatibility) IPC channels, found ${ipcHandlers.size}`
  );
  for (const channel of PRELOAD_CHANNELS) {
    assert.ok(ipcHandlers.has(channel), `preload channel '${channel}' must be registered in the web dispatcher`);
  }
  console.log(`  ✓ ${EXPECTED_CHANNELS} IPC channels registered in web dispatcher\n`);

  const sessionRes = await makeRequest({
    hostname: '127.0.0.1',
    port: TEST_PORT,
    path: '/api/session',
    method: 'GET'
  });
  assert.strictEqual(sessionRes.statusCode, 200);
  const sessionJson = JSON.parse(sessionRes.body);
  assert.strictEqual(sessionJson.token, token, 'session endpoint must return the server session token');
  console.log('[1b] Session token endpoint issued token\n');

  for (const origin of ['null', 'https://evil.example.com']) {
    const deniedSessionRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/session',
      method: 'GET',
      headers: { Origin: origin }
    });
    assert.strictEqual(deniedSessionRes.statusCode, 403, `session endpoint must reject Origin: ${origin}`);
    assert.strictEqual(JSON.parse(deniedSessionRes.body).error.code, 'ORIGIN_DENIED');
  }
  console.log('[1c] Session endpoint rejected opaque and foreign origins\n');

  // Host validation also gates token minting (DNS-rebinding defence).
  const badSessionHostRes = await makeRequest({
    hostname: '127.0.0.1',
    port: TEST_PORT,
    path: '/api/session',
    method: 'GET',
    headers: { Host: 'evil.com' }
  });
  assert.strictEqual(badSessionHostRes.statusCode, 403, 'session endpoint must reject a foreign Host header');
  assert.strictEqual(JSON.parse(badSessionHostRes.body).error.code, 'HOST_DENIED');
  console.log('[1d] Session endpoint rejected foreign Host header\n');

  // An opaque Origin must never dispatch token-issued IPC, even with a
  // valid token (SEC-1), and a foreign Host is denied before the token
  // is even considered.
  for (const [label, headers] of [
    ['Origin: null', { 'Content-Type': 'application/json', 'X-OmniEng-Session': token, Origin: 'null' }],
    ['Host: evil.com', { 'Content-Type': 'application/json', 'X-OmniEng-Session': token, Host: 'evil.com' }]
  ]) {
    const deniedIpcRes = await makeRequest(
      { hostname: '127.0.0.1', port: TEST_PORT, path: '/api/ipc', method: 'POST', headers },
      { channel: 'omni:size-api520-prv', args: [{ massFlow: 1, P1: 1000, Pb: 101.325, T: 350, M: 28.97, k: 1.4 }] }
    );
    assert.strictEqual(deniedIpcRes.statusCode, 403, `IPC dispatch must reject ${label}`);
  }
  console.log('[1e] IPC dispatch rejected Origin: null and foreign Host with a valid token\n');

  const authedHeaders = {
    'Content-Type': 'application/json',
    'X-OmniEng-Session': token
  };

  // Test 1: Health check endpoint
  console.log('[2] Testing GET /api/health...');
  const healthRes = await makeRequest({
    hostname: '127.0.0.1',
    port: TEST_PORT,
    path: '/api/health',
    method: 'GET'
  });
  assert.strictEqual(healthRes.statusCode, 200);
  const healthJson = JSON.parse(healthRes.body);
  assert.strictEqual(healthJson.status, 'ok');
  assert.ok(
    healthJson.channels >= EXPECTED_CHANNELS && healthJson.channels <= EXPECTED_CHANNELS + LEGACY_UNEXPOSED_IPC_CHANNELS.size,
    `Health channel count ${healthJson.channels} outside expected range`
  );
  console.log(`  ✓ PASSED: Health endpoint returned 200 OK with ${healthJson.channels} active channels\n`);

  // Test 2: Static file serving (index.html)
  console.log('[3] Testing GET /index.html...');
  const indexRes = await makeRequest({
    hostname: '127.0.0.1',
    port: TEST_PORT,
    path: '/index.html',
    method: 'GET'
  });
  assert.strictEqual(indexRes.statusCode, 200);
  assert(indexRes.headers['content-type'].includes('text/html'));
  assert(indexRes.body.includes('OmniEng') || indexRes.body.includes('viewport'));
  assert(indexRes.headers['content-security-policy'], 'index.html must carry a CSP header');
  assert.strictEqual(indexRes.headers['x-frame-options'], 'DENY');
  assert(indexRes.headers['content-security-policy'].includes("script-src 'self'"));
  console.log(`  ✓ PASSED: Static file server served index.html with CSP headers (${indexRes.body.length} bytes)\n`);

  // Project-root files are never part of the web server's static surface. The
  // explicit docs allowlist remains available for the workstation's help pages.
  for (const blockedPath of [
    '/.git/config',
    '/node_modules/three/package.json',
    '/.env',
    '/../main.js',
    '/../ui/browser_ipc_bridge.js',
    '/dist/secret.js',
    '/build/secret.js',
    '/output/secret.js'
  ]) {
    const blockedRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: blockedPath,
      method: 'GET'
    });
    assert.strictEqual(blockedRes.statusCode, 404, `static path ${blockedPath} must not be served`);
  }
  const docsRes = await makeRequest({
    hostname: '127.0.0.1',
    port: TEST_PORT,
    path: '/docs/industrialization/status.md',
    method: 'GET'
  });
  assert.strictEqual(docsRes.statusCode, 200, 'allowlisted project documentation should remain available');
  console.log('  ✓ PASSED: Static serving denies hidden/dependency paths and allows the docs root\n');

  // Legitimate UI assets under src/ keep serving (SEC-2 must not break the
  // browser workstation handshake or its script/style surface).
  for (const uiPath of ['/ui/browser_ipc_bridge.js', '/vendor/three.min.js', '/styles/main.css']) {
    const uiRes = await makeRequest({ hostname: '127.0.0.1', port: TEST_PORT, path: uiPath, method: 'GET' });
    assert.strictEqual(uiRes.statusCode, 200, `legitimate UI asset ${uiPath} must remain available`);
  }
  console.log('  ✓ PASSED: Legitimate UI assets under src/ remain available\n');

  // Host validation applies to every route, not only token and IPC endpoints.
  const badHealthHostRes = await makeRequest({
    hostname: '127.0.0.1',
    port: TEST_PORT,
    path: '/api/health',
    method: 'GET',
    headers: { Host: 'attacker.example' }
  });
  assert.strictEqual(badHealthHostRes.statusCode, 403);
  assert.strictEqual(JSON.parse(badHealthHostRes.body).error.code, 'HOST_DENIED');
  const badStaticHostRes = await makeRequest({
    hostname: '127.0.0.1',
    port: TEST_PORT,
    path: '/',
    method: 'GET',
    headers: { Host: 'attacker.example' }
  });
  assert.strictEqual(badStaticHostRes.statusCode, 403);
  assert.strictEqual(JSON.parse(badStaticHostRes.body).error.code, 'HOST_DENIED');
  console.log('  ✓ PASSED: Foreign Host headers rejected on health and static routes\n');

  // Test 3: IPC invocation through POST /api/ipc (omni:size-api520-prv)
  console.log('[4] Testing POST /api/ipc (omni:size-api520-prv)...');
  const prvIpcRes = await makeRequest(
    {
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/ipc',
      method: 'POST',
      headers: authedHeaders
    },
    {
      channel: 'omni:size-api520-prv',
      args: [
        {
          massFlow: 10000,
          P1: 1000,
          Pb: 101.325,
          T: 350,
          M: 28.97,
          k: 1.4
        }
      ]
    }
  );
  assert.strictEqual(prvIpcRes.statusCode, 200);
  const prvResult = JSON.parse(prvIpcRes.body);
  assert.strictEqual(prvResult.success, true);
  assert(prvResult.sizing && prvResult.sizing.requiredArea_sq_mm > 0);
  // SI choked-gas sizing (kg/h, kPa abs) must stay in physical mm² range
  // (the US-unit 13160 factor would inflate this case to ~17.4e6 mm²).
  assert(
    prvResult.sizing.requiredArea_sq_mm < 5000,
    `area ${prvResult.sizing.requiredArea_sq_mm} mm² exceeds physical SI range`
  );
  assert(prvResult.sizing.selectedOrifice && prvResult.sizing.selectedOrifice.designation);
  console.log(
    `  ✓ PASSED: omni:size-api520-prv returned relief area ${prvResult.sizing.requiredArea_sq_mm.toFixed(1)} mm² (orifice ${prvResult.sizing.selectedOrifice.designation})\n`
  );

  // Test 4: IPC invocation through POST /api/ipc (omni:generate-p-id)
  console.log('[5] Testing POST /api/ipc (omni:generate-p-id)...');
  const pidIpcRes = await makeRequest(
    {
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/ipc',
      method: 'POST',
      headers: authedHeaders
    },
    {
      channel: 'omni:generate-p-id',
      args: [{ template: 'oilgas' }]
    }
  );
  assert.strictEqual(pidIpcRes.statusCode, 200);
  const pidResult = JSON.parse(pidIpcRes.body);
  assert.strictEqual(pidResult.success, true);
  assert(Array.isArray(pidResult.sheets) && pidResult.sheets.length > 0);
  console.log(`  ✓ PASSED: omni:generate-p-id generated ${pidResult.sheets.length} P&ID drawing sheet(s)\n`);

  // Test 5: IPC invocation through POST /api/ipc (omni:pkcs11-sign-payload)
  console.log('[6] Testing POST /api/ipc (omni:pkcs11-sign-payload)...');
  const hsmIpcRes = await makeRequest(
    {
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/ipc',
      method: 'POST',
      headers: authedHeaders
    },
    {
      channel: 'omni:pkcs11-sign-payload',
      args: [{ payload: 'ENGINEERING_ECO_VERIFICATION_HASH_2026' }]
    }
  );
  assert.strictEqual(hsmIpcRes.statusCode, 200);
  const hsmResult = JSON.parse(hsmIpcRes.body);
  assert.strictEqual(hsmResult.success, true);
  assert(hsmResult.signatureHex);
  console.log(`  ✓ PASSED: omni:pkcs11-sign-payload generated ECDSA signature (${hsmResult.algorithm})\n`);

  // Test 6: Unknown IPC channel returns 404
  console.log('[7] Testing POST /api/ipc with unknown channel...');
  const unknownIpcRes = await makeRequest(
    {
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/ipc',
      method: 'POST',
      headers: authedHeaders
    },
    {
      channel: 'invalid:unknown-channel',
      args: []
    }
  );
  assert.strictEqual(unknownIpcRes.statusCode, 404);
  console.log(`  ✓ PASSED: Unknown channel correctly returned 404 Channel Not Found\n`);

  // Test 7: IPC without session token is rejected (401)
  console.log('[8] Testing POST /api/ipc without session token...');
  const noTokenRes = await makeRequest(
    {
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/ipc',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    },
    {
      channel: 'omni:solve-thermal',
      args: []
    }
  );
  assert.strictEqual(noTokenRes.statusCode, 401);
  assert(JSON.parse(noTokenRes.body).error.code === 'SESSION_REQUIRED');
  console.log('  ✓ PASSED: IPC without session token rejected with 401\n');

  // Test 8: IPC with disallowed Origin is rejected (403)
  console.log('[9] Testing POST /api/ipc with foreign Origin...');
  const badOriginRes = await makeRequest(
    {
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/ipc',
      method: 'POST',
      headers: { ...authedHeaders, Origin: 'https://evil.example.com' }
    },
    {
      channel: 'omni:solve-thermal',
      args: []
    }
  );
  assert.strictEqual(badOriginRes.statusCode, 403);
  assert(JSON.parse(badOriginRes.body).error.code === 'ORIGIN_DENIED');
  console.log('  ✓ PASSED: Foreign origin rejected with 403\n');

  // Test 9: POST /api/ipc omni:generate-p-id supports lng_ccpp_33mw + options.plantParams
  console.log('[10] Testing POST /api/ipc omni:generate-p-id (lng_ccpp_33mw + plantParams)...');
  const pidGenerateRes = await makeRequest(
    {
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/ipc',
      method: 'POST',
      headers: {
        ...authedHeaders,
        Origin: `http://127.0.0.1:${TEST_PORT}`
      }
    },
    {
      channel: 'omni:generate-p-id',
      args: [
        {
          template: 'lng_ccpp_33mw',
          options: {
            plantParams: {
              targetGrossMW: 50,
              gtgMW: 36.67,
              stgMW: 13.33,
              lngSendoutPressureBarg: 44,
              fuelGasSuperheatC: 65,
              thtDosingMgNm3: 0
            }
          }
        }
      ]
    }
  );
  assert.strictEqual(pidGenerateRes.statusCode, 200);
  const pidPayload = JSON.parse(pidGenerateRes.body);
  assert.strictEqual(pidPayload.success, true);
  assert.ok(Array.isArray(pidPayload.sheets));
  assert.strictEqual(pidPayload.sheets.length, 6);
  assert.strictEqual(pidPayload.plantSummary?.plantCapacity?.grossElectricalOutputMWe, 50);
  const l2003 = pidPayload.schedule?.lines?.find((l) => String(l.lineNumber || '').startsWith('L-2003'));
  const l3006 = pidPayload.schedule?.lines?.find((l) => String(l.lineNumber || '').startsWith('L-3006'));
  assert.ok(l2003 && l2003.operatingPressureBarg === 44);
  assert.ok(l3006 && l3006.operatingTemperatureC === 65);
  const tk1001a = pidPayload.schedule?.equipment?.find((e) => e.tag === 'TK-1001A');
  assert.ok(tk1001a && tk1001a.size && tk1001a.internals);
  console.log('  ✓ PASSED: HTTP /api/ipc omni:generate-p-id scaled lng_ccpp_33mw to 50.0 MWe (6 sheets)\n');

  // Test 11: the issued token is bound to the Host+Origin pair that minted
  // it. The session above was minted from 127.0.0.1 with no Origin, so the
  // same token presented from a localhost pair (never minted) is denied;
  // after minting from that pair, dispatch from it succeeds.
  console.log('[11] Testing session token Host+Origin pair binding...');
  const prvArgs = [{ massFlow: 10000, P1: 1000, Pb: 101.325, T: 350, M: 28.97, k: 1.4 }];
  const unboundPairRes = await makeRequest(
    {
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/ipc',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-OmniEng-Session': token,
        Host: `localhost:${TEST_PORT}`,
        Origin: `http://localhost:${TEST_PORT}`
      }
    },
    { channel: 'omni:size-api520-prv', args: prvArgs }
  );
  assert.strictEqual(unboundPairRes.statusCode, 403, 'token must not dispatch from an unminted Host+Origin pair');
  assert.strictEqual(JSON.parse(unboundPairRes.body).error.code, 'SESSION_PAIR_DENIED');

  const localhostSessionRes = await makeRequest({
    hostname: '127.0.0.1',
    port: TEST_PORT,
    path: '/api/session',
    method: 'GET',
    headers: { Host: `localhost:${TEST_PORT}`, Origin: `http://localhost:${TEST_PORT}` }
  });
  assert.strictEqual(localhostSessionRes.statusCode, 200);
  assert.strictEqual(JSON.parse(localhostSessionRes.body).token, token);

  const boundPairRes = await makeRequest(
    {
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/ipc',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-OmniEng-Session': token,
        Host: `localhost:${TEST_PORT}`,
        Origin: `http://localhost:${TEST_PORT}`
      }
    },
    { channel: 'omni:size-api520-prv', args: prvArgs }
  );
  assert.strictEqual(boundPairRes.statusCode, 200, 'token must dispatch from the pair that minted it');
  assert.strictEqual(JSON.parse(boundPairRes.body).success, true);
  console.log('  ✓ PASSED: Token denied from unminted pair, allowed after minting from that pair\n');

  // Clean shutdown
  await new Promise((resolve) => server.close(resolve));
  console.log('================================================================');
  console.log('   ALL WORKSTATION WEB SERVER TESTS PASSED (11/11)!              ');
  console.log('================================================================\n');
})();
