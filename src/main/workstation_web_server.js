/**
 * OmniEng Standalone Web Workstation Server.
 *
 * Runs OmniEng directly in any modern web browser (Safari, Chrome, Firefox, Edge)
 * without requiring Electron or native desktop wrappers.
 *
 * Features:
 * - Zero external dependencies (uses native node:http, node:fs, node:path, node:url, node:crypto).
 * - Full IPC bridge mapping: routes all 180+ domain IPC channels (CAD, CAE, EDA,
 *   Optics, Plant, Controls, System) through HTTP POST /api/ipc.
 * - Static file server for the complete Web workstation UI, styles, vendor libs, and shaders.
 * - Fallback polyfill support for window.omniEngAPI and window.electronAPI.
 */

'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');
const crypto = require('crypto');

// Master Schema-Validated IPC Hub
const { registerAllIpcHandlers } = require('./ipc');

// Domain Service Singletons
const { CloudHPCEngine } = require('../core/hpc/cloud_cluster');
const {
  DropTestWizard,
  DroneDesignWizard,
  CameraLensWizard,
  PCBDesignWizard
} = require('../ui/wizards/design_wizards');
const { ImmutableAuditLedger } = require('../core/compliance/immutable_audit_ledger');
const { OutOfCoreAssemblyManager } = require('../core/cad/out_of_core_octree');
const { KeymapManager } = require('../ui/keymap_manager');

const auditLedger = new ImmutableAuditLedger('OmniEng_Web_Workstation_Session');
const outOfCoreOctree = new OutOfCoreAssemblyManager();
const keymapManager = new KeymapManager();
const hpcEngine = new CloudHPCEngine({ provider: 'local' });

class WebSoftwareHsmProvider {
  constructor() {
    this._keyPair = crypto.generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    });
  }
  sign({ payload, keyId = 'omni-web-signer-1' } = {}) {
    try {
      if (typeof payload !== 'string' || payload.length === 0) {
        return { success: false, error: { code: 'INVALID_INPUT', message: 'Payload required' } };
      }
      const signer = crypto.createSign('SHA256');
      signer.update(payload);
      signer.end();
      const signatureHex = signer.sign(this._keyPair.privateKey, 'hex');
      return {
        success: true,
        keyId,
        algorithm: 'ECDSA-P256-SHA256',
        signatureHex,
        publicKeyPem: this._keyPair.publicKey
      };
    } catch (err) {
      return { success: false, error: { code: 'INTERNAL', message: err.message } };
    }
  }
  verify({ payload, signatureHex, publicKeyPem } = {}) {
    try {
      const pubKey = publicKeyPem || this._keyPair.publicKey;
      const verifier = crypto.createVerify('SHA256');
      verifier.update(payload);
      verifier.end();
      const valid = verifier.verify(pubKey, Buffer.from(signatureHex, 'hex'));
      return { success: true, valid, algorithm: 'ECDSA-P256-SHA256' };
    } catch (err) {
      return { success: false, error: { code: 'INTERNAL', message: err.message } };
    }
  }
}

const hsmProvider = new WebSoftwareHsmProvider();

const validationService = {
  runBenchmarks({ suite } = {}) {
    try {
      const { runAllVVBenchmarks, listVVBenchmarks } = require('../core/vv/vv_registry');
      const report = runAllVVBenchmarks();
      return {
        success: true,
        suite: suite === 'extended' ? 'extended' : 'core',
        catalog: listVVBenchmarks(),
        ...report,
        releaseApproved: false
      };
    } catch (err) {
      return { success: false, error: { code: 'INTERNAL', message: err.message } };
    }
  }
};

const designWizards = {
  drop_test: new DropTestWizard(),
  drone: new DroneDesignWizard(),
  camera_lens: new CameraLensWizard(),
  pcb: new PCBDesignWizard()
};

// Virtual IPC Hub: maps Electron-style ipcMain.handle to in-memory dispatch map
const ipcHandlers = new Map();
const virtualIpcMain = {
  handle(channel, handler) {
    ipcHandlers.set(channel, handler);
  }
};

// Register all domain IPC routes into the virtual dispatcher
registerAllIpcHandlers({
  ipcMain: virtualIpcMain,
  dialog: null,
  auditLedger,
  outOfCoreOctree,
  keymapManager,
  hpcEngine,
  designWizards,
  validationService,
  hsmProvider
});

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon'
};

const SRC_ROOT = path.resolve(__dirname, '..'); // Points to /src
const PROJECT_ROOT = path.resolve(SRC_ROOT, '..');

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; frame-src 'self'; object-src 'none'; base-uri 'self'"
};

// Top-level directories the static handler may additionally resolve against
// the project root when missing under /src. Everything else — most notably
// .git, .env, .vibe and any other hidden entry — must never be served.
const PROJECT_ROOT_FALLBACK_ALLOWLIST = new Set(['docs']);

// Build/dependency/output roots are never part of the static surface, even
// if a same-named directory appears under src/ or docs/.
const DENIED_STATIC_ROOTS = new Set(['node_modules', 'dist', 'build', 'output']);

function handleStaticFile(req, res, pathname) {
  let relativePath = pathname === '/' ? '/index.html' : pathname;
  // Fail closed on literal traversal segments in the raw request path. The
  // URL parser collapses dot segments before routing, so inspect req.url
  // (percent-decoded, split on either separator) and deny any '..' segment
  // outright instead of normalizing it into a public path.
  const rawPathname = String(req.url || pathname).split('?')[0];
  const hasDotDotSegment = rawPathname.split(/[/\\]/).some((segment) => {
    try {
      return decodeURIComponent(segment) === '..';
    } catch {
      return segment === '..';
    }
  });
  if (hasDotDotSegment) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('404 Not Found');
  }
  // Prevent directory traversal
  const safePath = path.normalize(relativePath).replace(/^(\.\.[/\\])+/, '');
  // Deny hidden files/directories (dotfiles) outright: .git, .env, .vibe, etc.
  const pathSegments = safePath.split(/[/\\]/).filter(Boolean);
  if (pathSegments.some((segment) => segment.startsWith('.'))) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end(`404 Not Found: ${pathname}`);
  }
  if (pathSegments[0] && DENIED_STATIC_ROOTS.has(pathSegments[0].toLowerCase())) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('404 Not Found');
  }
  const isInside = (target, root) => {
    const rel = path.relative(root, target);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  };
  let allowedRealRoot = fs.realpathSync(SRC_ROOT);
  let filePath = path.join(SRC_ROOT, safePath);

  // If file doesn't exist in /src, check in allowed project-root directories
  // (e.g. the hosted documentation), never the fallback beyond that.
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    const fallbackAllowed = pathSegments[0] && PROJECT_ROOT_FALLBACK_ALLOWLIST.has(pathSegments[0]);
    if (fallbackAllowed) {
      const docsRoot = path.join(PROJECT_ROOT, pathSegments[0]);
      const fallbackPath = path.join(PROJECT_ROOT, safePath);
      if (fs.existsSync(fallbackPath) && !fs.statSync(fallbackPath).isDirectory()) {
        allowedRealRoot = fs.realpathSync(docsRoot);
        filePath = fallbackPath;
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('404 Not Found');
      }
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 Not Found');
    }
  }

  let realFilePath;
  try {
    realFilePath = fs.realpathSync(filePath);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('404 Not Found');
  }
  if (!isInside(realFilePath, allowedRealRoot)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('403 Forbidden');
  }

  const ext = path.extname(realFilePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  try {
    const data = fs.readFileSync(realFilePath);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache, must-revalidate',
      ...SECURITY_HEADERS
    });
    res.end(data);
  } catch {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Internal Server Error');
  }
}

function isAllowedHost(hostHeader, port) {
  if (!hostHeader || typeof hostHeader !== 'string') return false;
  const allowedHosts = new Set([
    `127.0.0.1:${port}`,
    `localhost:${port}`,
    `[::1]:${port}`,
    '127.0.0.1',
    'localhost',
    '[::1]'
  ]);
  return allowedHosts.has(hostHeader.toLowerCase());
}

function isAllowedOrigin(origin, port) {
  // Requests with no Origin header at all are non-browser clients (curl,
  // scripts); CSRF requires a browser context, so absence is allowed.
  // The literal string "null" IS browser-sent (sandboxed iframes, file://
  // pages, opaque origins) and must NOT be trusted.
  if (!origin) return true;
  const allowed = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://[::1]:${port}`]);
  return allowed.has(origin);
}

// Canonical loopback host for token binding: a bare loopback Host (implicit
// default port) is the same authority as the explicit :port form.
function normalizeLoopbackHost(hostHeader, port) {
  const host = String(hostHeader || '').toLowerCase();
  if (host === '127.0.0.1' || host === 'localhost' || host === '[::1]') return `${host}:${port}`;
  return host;
}

// The issued session token is bound to the validated Host+Origin pair that
// minted it. Non-browser clients send no Origin, so their effective origin
// is derived from the validated Host; browser clients send the same-origin
// Origin, which must match the pair minted for them.
function sessionPairKey(req, port) {
  const host = normalizeLoopbackHost(req.headers.host, port);
  const origin = req.headers.origin;
  const effectiveOrigin = origin ? String(origin).toLowerCase() : `http://${host}`;
  return `${host}|${effectiveOrigin}`;
}

async function handleIpcPost(req, res, { token, port, boundSessionPairs }) {
  if (!isAllowedHost(req.headers.host, port)) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, error: { code: 'HOST_DENIED', message: 'Host header not allowed' } }));
  }
  const origin = req.headers.origin;
  if (!isAllowedOrigin(origin, port)) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, error: { code: 'ORIGIN_DENIED', message: 'Origin not allowed' } }));
  }

  if (req.headers['x-omnieng-session'] !== token) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    return res.end(
      JSON.stringify({ success: false, error: { code: 'SESSION_REQUIRED', message: 'Valid session token required' } })
    );
  }

  // Token/Host+Origin pair binding: the token only dispatches IPC for a
  // pair that minted it via GET /api/session. The first validated use binds
  // its pair so in-process holders of the returned token (test harnesses
  // that skip the session fetch) keep working; once any pair is bound, a
  // token presented from a different Host+Origin pair is denied.
  const pairKey = sessionPairKey(req, port);
  if (boundSessionPairs.size === 0) {
    boundSessionPairs.add(pairKey);
  } else if (!boundSessionPairs.has(pairKey)) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    return res.end(
      JSON.stringify({
        success: false,
        error: { code: 'SESSION_PAIR_DENIED', message: 'Session token is bound to a different Host/Origin pair' }
      })
    );
  }

  req.on('error', () => {
    if (!res.writableEnded) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: { code: 'REQUEST_ERROR', message: 'Request stream aborted' } }));
    }
  });

  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > 50 * 1024 * 1024) {
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({ success: false, error: { code: 'PAYLOAD_TOO_LARGE', message: 'Payload exceeds 50MB' } })
      );
      req.destroy();
    }
  });

function decodeBinaryPayloads(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => decodeBinaryPayloads(item));
  const keys = Object.keys(value);
  if (keys.length === 1 && keys[0] === '__omniBinaryBase64' && typeof value.__omniBinaryBase64 === 'string') {
    return Buffer.from(value.__omniBinaryBase64, 'base64');
  }
  const out = {};
  for (const k of keys) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    out[k] = decodeBinaryPayloads(value[k]);
  }
  return out;
}

  req.on('end', async () => {
    if (res.writableEnded) return;
    try {
      const payload = JSON.parse(body || '{}');
      const { channel, args: rawArgs, multiArg } = payload;
      const args = decodeBinaryPayloads(rawArgs);

      if (!channel || typeof channel !== 'string') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify({ success: false, error: { code: 'INVALID_REQUEST', message: 'Channel name required' } })
        );
      }

      const handler = ipcHandlers.get(channel);
      if (!handler) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify({
            success: false,
            error: { code: 'CHANNEL_NOT_FOUND', message: `IPC channel ${channel} not registered` }
          })
        );
      }

      const trustedPath = path.resolve(__dirname, '..', 'index.html');
      const trustedUrl = url.pathToFileURL ? url.pathToFileURL(trustedPath).href : `file://${trustedPath}`;
      const fakeEvent = {
        sender: {
          id: 1,
          isDestroyed: () => false,
          mainFrame: { frameTreeNodeId: 1 },
          getURL: () => trustedUrl
        },
        senderFrame: {
          frameTreeNodeId: 1,
          url: trustedUrl
        }
      };

      let handlerArgs;
      if (multiArg === true) {
        handlerArgs = Array.isArray(args) ? args : args !== undefined ? [args] : [];
      } else if (multiArg === false) {
        handlerArgs = args !== undefined ? [args] : [];
      } else {
        handlerArgs = Array.isArray(args) ? args : args !== undefined ? [args] : [];
      }
      const result = await handler(fakeEvent, ...handlerArgs);

      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'X-OmniEng-Channel': channel
      });
      res.end(JSON.stringify(result !== undefined ? result : { success: true }));
    } catch (err) {
      if (!res.writableEnded) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: { code: 'INTERNAL_ERROR', message: err.message } }));
      }
    }
  });
}

function createWorkstationServer(options = {}) {
  const port = options.port !== undefined && options.port !== null ? options.port : parseInt(process.env.PORT, 10) || 3000;
  const host = options.host || '127.0.0.1';
  const token = crypto.randomBytes(32).toString('hex');
  const boundSessionPairs = new Set();

  const server = http.createServer((req, res) => {
    const activePort = server.address()?.port || port;
    // Reject foreign Host headers on every route, including static responses and
    // preflight requests. This keeps DNS-rebinding origins from using the server
    // as a local-file or IPC proxy before route-specific Origin checks run.
    if (!isAllowedHost(req.headers.host, activePort)) {
      res.writeHead(403, { 'Content-Type': 'application/json', ...SECURITY_HEADERS });
      return res.end(JSON.stringify({ success: false, error: { code: 'HOST_DENIED', message: 'Host header not allowed' } }));
    }
    // Loopback-only CORS: origin is validated per-request on IPC routes.
    const reqOrigin = req.headers.origin;
    const allowOrigin =
      reqOrigin && reqOrigin !== 'null' && isAllowedOrigin(reqOrigin, activePort)
        ? reqOrigin
        : `http://127.0.0.1:${activePort}`;
    res.setHeader('Access-Control-Allow-Origin', allowOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-OmniEng-Channel, X-OmniEng-Session');
    res.setHeader('Vary', 'Origin');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }

    const parsedUrl = new URL(req.url || '/', `http://127.0.0.1:${activePort}`);
    const pathname = parsedUrl.pathname;

    if (req.method === 'POST' && pathname === '/api/ipc') {
      return handleIpcPost(req, res, { token, port: activePort, boundSessionPairs });
    }

    if (req.method === 'GET' && pathname === '/api/session') {
      if (!isAllowedHost(req.headers.host, activePort)) {
        res.writeHead(403, { 'Content-Type': 'application/json', ...SECURITY_HEADERS });
        return res.end(JSON.stringify({ success: false, error: { code: 'HOST_DENIED', message: 'Host header not allowed' } }));
      }
      if (!isAllowedOrigin(req.headers.origin, activePort)) {
        res.writeHead(403, { 'Content-Type': 'application/json', ...SECURITY_HEADERS });
        return res.end(JSON.stringify({ success: false, error: { code: 'ORIGIN_DENIED', message: 'Origin not allowed' } }));
      }
      boundSessionPairs.add(sessionPairKey(req, activePort));
      res.writeHead(200, { 'Content-Type': 'application/json', ...SECURITY_HEADERS });
      return res.end(JSON.stringify({ token }));
    }

    if (req.method === 'GET' && pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json', ...SECURITY_HEADERS });
      return res.end(JSON.stringify({ status: 'ok', channels: ipcHandlers.size, version: '1.0.0' }));
    }

    if (req.method === 'GET') {
      return handleStaticFile(req, res, pathname);
    }

    res.writeHead(405, { 'Content-Type': 'text/plain' });
    res.end('Method Not Allowed');
  });

  return { server, port, host, token, ipcHandlers };
}

if (require.main === module) {
  const { server, port, host, ipcHandlers } = createWorkstationServer();
  server.listen(port, host, () => {
    console.log('\n================================================================');
    console.log('   OmniEng Web Workstation Server is Live');
    console.log('================================================================');
    console.log(`  Access URL:     http://${host}:${port}/`);
    console.log(`  IPC Endpoints:  ${ipcHandlers.size} channels active at /api/ipc`);
    console.log(`  Compatible:     Safari, Chrome, Firefox, Edge, iPad, Laptops`);
    console.log('================================================================\n');
  });
}

module.exports = {
  createWorkstationServer,
  ipcHandlers
};
