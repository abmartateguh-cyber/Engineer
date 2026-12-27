#!/usr/bin/env node
'use strict';

/**
 * @file bin/omnieng-mcp.js
 * @description Model Context Protocol (MCP) stdio server exposing the OmniEng
 * engineering channels to external AI clients (OpenCode, Claude Code,
 * Antigravity, and any MCP-compatible host).
 *
 * Transport: newline-delimited JSON-RPC 2.0 on stdin/stdout (MCP stdio
 * transport). stdout is reserved for protocol messages; all logging goes to
 * stderr. Implemented methods: initialize, ping, tools/list, tools/call,
 * resources/list, resources/read, prompts/list (empty).
 *
 * Tool surface: one MCP tool per registered OmniEng IPC channel (204 at
 * authoring time), derived from the same channel registry the Electron and
 * web-workstation dispatchers use, so schemas/descriptions/maturity stay in
 * sync with the application. Each tool carries MCP annotations
 * (readOnlyHint/idempotentHint/destructiveHint, plus the IPC channel name as
 * title) and an experimental-framing suffix.
 *
 * Resources expose read-only project documentation from the checkout: a
 * synthetic capabilities JSON plus five Markdown documents, read from disk
 * on each request (never written) with a 2 MiB per-file cap.
 *
 * Mutating channels (project save/open/new, CAS blob writes, job
 * submission/cancellation, Stenographer execution/queries/proposals,
 * solver case-file generation, and similar state/file-changing
 * operations) are approval-gated: they require BOTH the server
 * environment variable OMNIENG_MCP_ALLOW_MUTATING=1 AND a per-call
 * "confirm": true argument. The confirm flag is consumed by this server
 * and never forwarded to the channel handler. Everything else is treated
 * as a read-only calculation or query and still runs behind the normal
 * IPC schema/sender validation.
 *
 * State note: this is a separate Node process with its own in-memory state
 * (project session, CAS blobs, Stenographer ledger). It does not share
 * state with a separately running Electron GUI instance. File-backed
 * operations keep the IPC layer's existing path confinement.
 *
 * Experimental implementation; release maturity and provenance are not
 * established. Tool results are development outputs, not validated
 * engineering results. Run from a repository checkout:
 *   node bin/omnieng-mcp.js        (or: npm run mcp)
 *
 * Flags:
 *   --help       print usage and exit
 *   --version    print server name/version and exit
 */

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { pathToFileURL } = require('node:url');

// ---------------------------------------------------------------------------
// --help / --version must happen before stdout is claimed by the protocol.
// CLI-only: requiring this file (tests) must not exit the host process.
// ---------------------------------------------------------------------------
if (require.main === module && (process.argv.includes('--help') || process.argv.includes('-h'))) {
  process.stdout.write(
    [
      'OmniEng MCP server (experimental; not release-approved)',
      '',
      'Usage: node bin/omnieng-mcp.js',
      '  Speaks MCP over stdio (newline-delimited JSON-RPC 2.0). Configure your',
      '  AI client to launch this command; there is no interactive CLI.',
      '',
      'Environment:',
      '  OMNIENG_MCP_ALLOW_MUTATING=1   Permit mutating tools (also needs confirm:true per call)',
      '',
      'Flags:',
      '  --help       Show this text',
      '  --version    Show server name and version',
      ''
    ].join('\n')
  );
  process.exit(0);
}

// Claim stdout for the protocol: redirect every console sink to stderr
// BEFORE requiring OmniEng modules (registration logs a startup line).
// Only when running as the CLI — requiring this file (tests) must not
// hijack the host process's console.
if (require.main === module) {
  for (const level of ['log', 'info', 'warn', 'debug', 'trace']) {
    console[level] = (...args) => {
      process.stderr.write(`${args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}\n`);
    };
  }
}

const REPO_ROOT = path.resolve(__dirname, '..');
let PACKAGE_VERSION = 'unreleased';
try {
  PACKAGE_VERSION = require('../package.json').version || PACKAGE_VERSION;
} catch {
  // Version is informational only; keep the fallback.
}

if (require.main === module && process.argv.includes('--version')) {
  process.stderr.write(`omnieng-mcp ${PACKAGE_VERSION}\n`);
  process.exit(0);
}

// Registering the web-workstation module populates the shared channel
// registry and the wrapped-handler map with every domain channel, without
// starting the HTTP server.
const { ipcHandlers } = require('../src/main/workstation_web_server');
const { channelRegistry } = require('../src/main/ipc/define_handler');

const SERVER_NAME = 'omnieng';
const PROTOCOL_VERSION = '2024-11-05';
const MAX_RESULT_CHARS = 2000000;
const MAX_INLINE_BYTES = 65536;

// Channels that change persistent or session state. Classification is by
// explicit channel name (plus a conservative submission rule) — see
// docs/mcp.md. Everything not listed here is a calculation/query that
// returns data without persisting it.
const MUTATING_CHANNELS = new Set([
  'omni:save-project',
  'omni:open-project',
  'omni:new-project',
  'omni:undo',
  'omni:redo',
  'omni:record-project-command',
  'omni:add-blob',
  'omni:stenographer-execute-tool',
  'omni:stenographer-query',
  'omni:stenographer-evaluate-proposal',
  'omni:self-heal-design',
  'omni:load-omni-archive',
  'omni:cancel-compute-job',
  'hpc:generate-openfoam-case',
  'hpc:generate-calculix-case'
]);

function isMutatingChannel(channel) {
  if (MUTATING_CHANNELS.has(channel)) return true;
  // Job-submission channels start work in the local scheduler.
  return /(^|:)(submit|execute)-/.test(channel) && /(job|tool)/.test(channel);
}

// Mutating channels that genuinely destroy state (destructiveHint: true):
// save-project overwrites the target .omni container on disk (the atomic
// save keeps a .bak copy of the prior file), new-project discards the
// active in-memory project session, and open-project replaces the active
// archive and session with the loaded file. The other mutating channels
// only change or add state (undo/redo/record, additive blob writes,
// Stenographer queries/proposals, case-file generation, job cancel,
// job submission) and stay destructiveHint: false.
const DESTRUCTIVE_CHANNELS = new Set(['omni:save-project', 'omni:new-project', 'omni:open-project']);

function isMutatingAllowed() {
  return process.env.OMNIENG_MCP_ALLOW_MUTATING === '1';
}

// Mirror of the web-workstation dispatcher's trusted sender event: the
// IPC layer's own sender/schema validation still runs for every call.
function trustedEvent() {
  const trustedPath = path.resolve(REPO_ROOT, 'src', 'index.html');
  const trustedUrl = pathToFileURL(trustedPath).href;
  return {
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
}

// ---------------------------------------------------------------------------
// Schema conversion: OmniEng channel descriptors -> JSON Schema inputSchema.
// Keeps the JSON-Schema-recognized subset, converts the descriptor's
// {type:'number', integer:true} idiom to {type:'integer'}, and recurses.
// ---------------------------------------------------------------------------
const SCHEMA_KEYS = [
  'type',
  'properties',
  'required',
  'items',
  'additionalProperties',
  'enum',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'minLength',
  'maxLength',
  'pattern',
  'minItems',
  'maxItems',
  'description',
  'format'
];

function sanitizeSchema(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return {};
  const out = {};
  for (const key of SCHEMA_KEYS) {
    if (schema[key] === undefined) continue;
    if (key === 'properties' && schema.properties && typeof schema.properties === 'object') {
      out.properties = {};
      for (const [name, sub] of Object.entries(schema.properties)) {
        out.properties[name] = sanitizeSchema(sub);
      }
    } else if (key === 'items') {
      out.items = sanitizeSchema(schema.items);
    } else if (key === 'additionalProperties' && typeof schema.additionalProperties === 'object') {
      out.additionalProperties = sanitizeSchema(schema.additionalProperties);
    } else {
      out[key] = schema[key];
    }
  }
  if (schema.type === 'number' && schema.integer === true) out.type = 'integer';
  return out;
}

// ---------------------------------------------------------------------------
// Tool catalog derived from the channel registry (+ one synthetic meta tool).
// ---------------------------------------------------------------------------
function toolNameForChannel(channel) {
  return `omnieng_${channel.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')}`;
}

const toolByName = new Map();
const toolsList = [];

function registerTool(definition, entry) {
  toolByName.set(definition.name, entry);
  toolsList.push(definition);
}

registerTool(
  {
    name: 'omnieng_server_info',
    description:
      'Report OmniEng MCP server identity, channel counts by domain, and the mutating-tool gate state. Experimental; not release-approved.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: {
      title: 'OmniEng server info',
      readOnlyHint: true,
      idempotentHint: true,
      destructiveHint: false,
      openWorldHint: false
    }
  },
  { synthetic: 'server_info' }
);

for (const meta of channelRegistry.values()) {
  const mutating = isMutatingChannel(meta.channel);
  const schema = meta.schema || {};
  const wrapped = !(schema.type === 'object');
  const baseSchema = sanitizeSchema(schema);
  const inputSchema = wrapped
    ? {
        type: 'object',
        properties: { payload: baseSchema },
        required: ['payload'],
        additionalProperties: false
      }
    : { ...baseSchema, type: 'object' };
  if (!('properties' in inputSchema)) inputSchema.properties = {};
  if (!('additionalProperties' in inputSchema)) inputSchema.additionalProperties = true;

  const description = [
    meta.description || meta.channel,
    `[OmniEng ${meta.domain} channel ${meta.channel}; maturity: ${meta.maturity || 'experimental'}; experimental, not release-approved]`,
    mutating ? 'MUTATING tool: requires server env OMNIENG_MCP_ALLOW_MUTATING=1 and "confirm": true in arguments.' : ''
  ]
    .filter(Boolean)
    .join(' ');

  registerTool(
    {
      name: toolNameForChannel(meta.channel),
      description,
      inputSchema,
      annotations: annotationsForChannel(mutating, DESTRUCTIVE_CHANNELS.has(meta.channel), meta.channel)
    },
    { channel: meta.channel, mutating, wrapped }
  );
}

function annotationsForChannel(mutating, destructive, title) {
  if (!mutating) {
    return { title, readOnlyHint: true, idempotentHint: true, destructiveHint: false, openWorldHint: false };
  }
  return { title, readOnlyHint: false, destructiveHint: destructive, openWorldHint: false };
}

function domainChannelCounts() {
  const counts = {};
  for (const meta of channelRegistry.values()) counts[meta.domain] = (counts[meta.domain] || 0) + 1;
  return counts;
}

function mutatingChannelList() {
  return [...channelRegistry.keys()].filter((channel) => isMutatingChannel(channel)).sort();
}

// ---------------------------------------------------------------------------
// Resources: synthetic capabilities JSON plus read-only Markdown documents
// from the checkout. File-backed resources are read from disk per request,
// never written, and capped at MAX_RESOURCE_BYTES per file.
// ---------------------------------------------------------------------------
const MAX_RESOURCE_BYTES = 2 * 1024 * 1024;

const DOC_RESOURCES = [
  {
    uri: 'omnieng://status',
    filePath: ['docs', 'industrialization', 'status.md'],
    name: 'OmniEng industrialization status',
    description: 'Dated local verification checkpoints (docs/industrialization/status.md).',
    mimeType: 'text/markdown'
  },
  {
    uri: 'omnieng://limitations',
    filePath: ['docs', 'known_limitations.md'],
    name: 'OmniEng known limitations',
    description: 'Current product limitations (docs/known_limitations.md).',
    mimeType: 'text/markdown'
  },
  {
    uri: 'omnieng://capability-matrix',
    filePath: ['docs', 'industrialization', 'capability_matrix.md'],
    name: 'OmniEng capability matrix',
    description:
      'Capability-to-route matrix generated from the live source registries (docs/industrialization/capability_matrix.md).',
    mimeType: 'text/markdown'
  },
  {
    uri: 'omnieng://mcp-docs',
    filePath: ['docs', 'mcp.md'],
    name: 'OmniEng MCP server documentation',
    description: 'Documentation for this MCP server itself (docs/mcp.md).',
    mimeType: 'text/markdown'
  },
  {
    uri: 'omnieng://project-context',
    filePath: ['PROJECT-CONTEXT.md'],
    name: 'OmniEng project context',
    description: 'Repository purpose and current industrialization context (PROJECT-CONTEXT.md).',
    mimeType: 'text/markdown'
  }
];

const RESOURCES = [
  {
    uri: 'omnieng://capabilities',
    name: 'OmniEng capabilities',
    description: 'Registered channel counts by domain and the mutating-channel list (experimental).',
    mimeType: 'application/json'
  },
  ...DOC_RESOURCES.map(({ uri, name, description, mimeType }) => ({ uri, name, description, mimeType }))
];

function resourceError(uri, reason) {
  const err = new Error(`Resource '${uri}' is unavailable: ${reason}`);
  err.rpcCode = -32602;
  return err;
}

function readDocResource(uri, doc) {
  const filePath = path.join(REPO_ROOT, ...doc.filePath);
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    throw resourceError(uri, `${filePath} does not exist in this checkout`);
  }
  if (!stat.isFile()) throw resourceError(uri, `${filePath} is not a regular file`);
  if (stat.size > MAX_RESOURCE_BYTES) {
    throw resourceError(uri, `${filePath} is ${stat.size} bytes, over the ${MAX_RESOURCE_BYTES}-byte resource cap`);
  }
  return fs.readFileSync(filePath, 'utf8');
}

function readResource(uri) {
  if (uri === 'omnieng://capabilities') {
    return {
      contents: [
        {
          uri,
          mimeType: 'application/json',
          text: JSON.stringify(
            {
              server: SERVER_NAME,
              version: PACKAGE_VERSION,
              maturity: 'experimental',
              releaseApproved: false,
              channelCount: channelRegistry.size,
              channelsByDomain: domainChannelCounts(),
              mutatingChannels: mutatingChannelList(),
              mutatingAllowed: isMutatingAllowed()
            },
            null,
            2
          )
        }
      ]
    };
  }
  const doc = DOC_RESOURCES.find((r) => r.uri === uri);
  if (!doc) return null;
  return { contents: [{ uri, mimeType: doc.mimeType, text: readDocResource(uri, doc) }] };
}

// ---------------------------------------------------------------------------
// Result serialization: JSON-safe, byte-aware, size-capped.
// ---------------------------------------------------------------------------
function serializeResult(value) {
  // The seen-set pass runs only after the plain pass throws (a true cycle):
  // a single always-on seen set would mislabel shared non-circular references
  // (the same object under two keys) as '[circular]' and silently drop data.
  const valueReplacer = (seen) => (_key, val) => {
    if (typeof val === 'bigint') return val.toString();
    if (val instanceof Uint8Array) {
      const buf = Buffer.from(val);
      if (buf.length <= MAX_INLINE_BYTES) return { __bytes_base64__: buf.toString('base64'), byteLength: buf.length };
      return { __bytes__: buf.length, note: `base64 omitted over ${MAX_INLINE_BYTES} bytes` };
    }
    if (seen && val && typeof val === 'object') {
      if (seen.has(val)) return '[circular]';
      seen.add(val);
    }
    return val;
  };
  const source = value === undefined ? { success: true } : value;
  let text;
  try {
    text = JSON.stringify(source, valueReplacer(null), 2);
  } catch {
    text = JSON.stringify(source, valueReplacer(new Set()), 2);
  }
  if (text.length > MAX_RESULT_CHARS) {
    text = `${text.slice(0, MAX_RESULT_CHARS)}\n... [truncated at ${MAX_RESULT_CHARS} chars]`;
  }
  return text;
}

function textResult(value, isError = false) {
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : serializeResult(value) }], isError };
}

// ---------------------------------------------------------------------------
// JSON-RPC / MCP dispatch
// ---------------------------------------------------------------------------
function send(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}
function sendResult(id, result) {
  send({ jsonrpc: '2.0', id, result });
}
function sendError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

async function callTool(params) {
  const name = params && params.name;
  const args = (params && params.arguments) || {};
  if (typeof name !== 'string' || !name) {
    const err = new Error('tools/call requires a tool name');
    err.rpcCode = -32602;
    throw err;
  }
  const entry = toolByName.get(name);
  if (!entry) {
    const err = new Error(`Unknown tool: ${name}`);
    err.rpcCode = -32602;
    throw err;
  }

  if (entry.synthetic === 'server_info') {
    return textResult({
      server: SERVER_NAME,
      version: PACKAGE_VERSION,
      protocolVersion: PROTOCOL_VERSION,
      maturity: 'experimental',
      releaseApproved: false,
      channelCount: channelRegistry.size,
      channelsByDomain: domainChannelCounts(),
      toolCount: toolsList.length,
      mutatingChannels: mutatingChannelList(),
      mutatingAllowed: isMutatingAllowed(),
      note: 'Separate process with its own in-memory state; results are experimental development outputs, not validated engineering results.'
    });
  }

  const handler = ipcHandlers.get(entry.channel);
  if (typeof handler !== 'function') {
    return textResult(`Internal error: no handler registered for channel ${entry.channel}`, true);
  }

  let payload = entry.wrapped ? args.payload : { ...args };
  if (entry.mutating) {
    if (!isMutatingAllowed() || args.confirm !== true) {
      const err = new Error(
        `Mutating tool ${name} (channel ${entry.channel}) is approval-gated: ` +
          'the server must be started with OMNIENG_MCP_ALLOW_MUTATING=1 and the call must pass "confirm": true.'
      );
      err.rpcCode = -32001;
      throw err;
    }
    if (payload && typeof payload === 'object') delete payload.confirm;
  }

  try {
    const result = await handler(trustedEvent(), payload);
    return textResult(result === undefined ? { success: true } : result);
  } catch (err) {
    return textResult(`Error: ${err && err.message ? err.message : String(err)}`, true);
  }
}

async function handleRequest(req) {
  const { id, method, params } = req;
  switch (method) {
    case 'initialize': {
      const requested =
        params && typeof params.protocolVersion === 'string' ? params.protocolVersion : PROTOCOL_VERSION;
      sendResult(id, {
        protocolVersion: requested || PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, version: PACKAGE_VERSION },
        instructions:
          'OmniEng experimental engineering workbench. All results are development outputs, not validated or release-approved engineering results. ' +
          'Mutating tools require OMNIENG_MCP_ALLOW_MUTATING=1 on the server and "confirm": true in arguments.'
      });
      return;
    }
    case 'ping':
      sendResult(id, {});
      return;
    case 'tools/list':
      sendResult(id, { tools: toolsList });
      return;
    case 'tools/call':
      sendResult(id, await callTool(params || {}));
      return;
    case 'resources/list':
      sendResult(id, { resources: RESOURCES });
      return;
    case 'resources/read': {
      const uri = params && params.uri;
      const resource = typeof uri === 'string' ? readResource(uri) : null;
      if (!resource) {
        sendError(id, -32602, `Unknown resource: ${uri}`);
        return;
      }
      sendResult(id, resource);
      return;
    }
    case 'prompts/list':
      sendResult(id, { prompts: [] });
      return;
    case 'logging/setLevel':
      sendResult(id, {});
      return;
    default:
      sendError(id, -32601, `Method not found: ${method}`);
  }
}

function handleLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return Promise.resolve();
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    sendError(null, -32700, 'Parse error: line is not valid JSON');
    return Promise.resolve();
  }
  if (!req || typeof req !== 'object' || typeof req.method !== 'string') {
    sendError(req && req.id !== undefined ? req.id : null, -32600, 'Invalid Request: missing method');
    return Promise.resolve();
  }
  if (req.id === undefined) {
    // Notification (e.g. notifications/initialized): no response by design.
    return Promise.resolve();
  }
  return handleRequest(req).catch((err) => {
    sendError(req.id, err && err.rpcCode ? err.rpcCode : -32603, err && err.message ? err.message : 'Internal error');
  });
}

function main() {
  process.stderr.write(
    `[omnieng-mcp] ${SERVER_NAME} ${PACKAGE_VERSION}: ${channelRegistry.size} channels exposed as MCP tools ` +
      `(${mutatingChannelList().length} mutating, gate ${isMutatingAllowed() ? 'OPEN (env)' : 'closed'}); experimental, not release-approved.\n`
  );
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  let chain = Promise.resolve();
  rl.on('line', (line) => {
    chain = chain
      .then(() => handleLine(line))
      .catch((err) => {
        process.stderr.write(`[omnieng-mcp] unhandled dispatch error: ${err && err.message}\n`);
      });
  });
  rl.on('close', () => {
    chain.then(() => process.exit(0));
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => process.exit(0));
  }
}

if (require.main === module) {
  main();
}

// Exposed for tests: result serialization (shared-reference / cycle handling).
module.exports = { serializeResult };
