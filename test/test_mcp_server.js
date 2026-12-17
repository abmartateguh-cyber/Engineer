/**
 * MCP stdio server protocol tests: spawn bin/omnieng-mcp.js as a child
 * process and drive it with newline-delimited JSON-RPC 2.0 — the same way
 * OpenCode / Claude Code / Antigravity hosts do. Covers initialize,
 * tools/list surface/shapes, a read-only tools/call round-trip, the
 * mutating-tool approval gate (closed by default, open only with both
 * OMNIENG_MCP_ALLOW_MUTATING=1 and confirm:true), resources, ping,
 * malformed-line recovery, and unknown-method handling.
 * Experimental test fixture; not validation evidence.
 */

'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');

const SERVER_PATH = path.join(__dirname, '..', 'bin', 'omnieng-mcp.js');

function startServer(extraEnv = {}) {
  const child = spawn(process.execPath, [SERVER_PATH], {
    env: { ...process.env, ...extraEnv },
    stdio: ['pipe', 'pipe', 'pipe']
  });
  const pending = new Map();
  let nextId = 1;
  const rl = readline.createInterface({ input: child.stdout, terminal: false });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg && msg.id !== undefined && pending.has(msg.id)) {
      const resolve = pending.get(msg.id);
      pending.delete(msg.id);
      resolve(msg);
    }
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });
  return {
    child,
    stderrText: () => stderr,
    sendRaw(line) {
      child.stdin.write(`${line}\n`);
    },
    request(method, params = {}) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`timeout waiting for ${method} (${id})`)), 60000);
        pending.set(id, (msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      });
    },
    notify(method) {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`);
    },
    async stop() {
      try {
        child.stdin.end();
      } catch {
        // already closed
      }
      await Promise.race([
        new Promise((resolve) => child.once('exit', resolve)),
        new Promise((resolve) => setTimeout(resolve, 5000)).then(() => {
          try {
            child.kill('SIGKILL');
          } catch {
            // already gone
          }
        })
      ]);
    }
  };
}

async function main() {
  let failures = 0;
  const check = async (name, fn) => {
    try {
      await fn();
      console.log(`  ✓ ${name}`);
    } catch (err) {
      failures += 1;
      console.error(`  ✗ FAIL: ${name}\n    ${err && err.stack ? err.stack : err}`);
    }
  };

  console.log('OmniEng MCP server tests (bin/omnieng-mcp.js over stdio)\n');

  // -- Default instance: gate closed ---------------------------------------
  const server = startServer();
  try {
    let tools = [];
    await check('initialize negotiates protocol and identifies the server', async () => {
      const res = await server.request('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'omnieng-mcp-test', version: '0' }
      });
      assert.equal(res.result.protocolVersion, '2024-11-05');
      assert.equal(res.result.serverInfo.name, 'omnieng');
      assert.ok(res.result.instructions.includes('not release-approved') || res.result.instructions.includes('not'));
      assert.ok(res.result.capabilities.tools, 'tools capability declared');
    });

    await check('notifications/initialized is accepted silently', async () => {
      server.notify('notifications/initialized');
      const ping = await server.request('ping');
      assert.deepEqual(ping.result, {});
    });

    await check('tools/list exposes every channel plus server_info with object schemas', async () => {
      const res = await server.request('tools/list');
      tools = res.result.tools;
      assert.ok(Array.isArray(tools) && tools.length >= 200, `expected >=200 tools, got ${tools && tools.length}`);
      assert.ok(
        tools.some((t) => t.name === 'omnieng_server_info'),
        'synthetic server_info tool present'
      );
      for (const tool of tools) {
        assert.equal(tool.inputSchema.type, 'object', `${tool.name} inputSchema must be an object schema`);
        assert.ok(
          typeof tool.description === 'string' && tool.description.length > 0,
          `${tool.name} needs a description`
        );
        assert.ok(tool.annotations, `${tool.name} needs annotations`);
      }
      const names = new Set(tools.map((t) => t.name));
      assert.equal(names.size, tools.length, 'tool names must be unique');
    });

    await check('mutating tools are annotated and gated by default', async () => {
      const save = tools.find((t) => t.description.includes('omni:save-project'));
      assert.ok(save, 'save-project tool present');
      assert.equal(save.annotations.readOnlyHint, false);
      assert.equal(save.annotations.destructiveHint, true);
      const locked = await server.request('tools/call', {
        name: save.name,
        arguments: { filePath: '/tmp/should-not-be-written.omni' }
      });
      assert.equal(locked.error && locked.error.code, -32001, 'gate must refuse without env/confirm');
      assert.ok(locked.error.message.includes('OMNIENG_MCP_ALLOW_MUTATING'));
    });

    await check('tools/call omnieng_server_info reports experimental state and closed gate', async () => {
      const res = await server.request('tools/call', { name: 'omnieng_server_info', arguments: {} });
      assert.equal(res.result.isError, false);
      const payload = JSON.parse(res.result.content[0].text);
      assert.equal(payload.server, 'omnieng');
      assert.equal(payload.maturity, 'experimental');
      assert.equal(payload.releaseApproved, false);
      assert.equal(payload.mutatingAllowed, false);
      assert.ok(payload.channelCount >= 200);
      assert.ok(Array.isArray(payload.mutatingChannels) && payload.mutatingChannels.includes('omni:save-project'));
    });

    await check('read-only tools/call round-trips a real channel (maturity report)', async () => {
      const tool = tools.find((t) => t.description.includes('omni:generate-maturity-report'));
      assert.ok(tool, 'maturity report tool present');
      assert.equal(tool.annotations.readOnlyHint, true);
      const res = await server.request('tools/call', { name: tool.name, arguments: {} });
      assert.equal(res.result.isError, false, res.result.content[0].text.slice(0, 300));
      const payload = JSON.parse(res.result.content[0].text);
      assert.ok(payload && typeof payload === 'object');
    });

    await check('read-only tools/call surfaces handler validation as isError, not a crash', async () => {
      const tool = tools.find((t) => t.description.includes('omni:calculate-steam-properties'));
      assert.ok(tool, 'steam properties tool present');
      const res = await server.request('tools/call', { name: tool.name, arguments: {} });
      assert.equal(res.result.isError, true);
      assert.ok(res.result.content[0].text.includes('Error'));
      // Server still alive afterwards.
      const ping = await server.request('ping');
      assert.deepEqual(ping.result, {});
    });

    await check('resources/list + read capabilities/status/limitations', async () => {
      const list = await server.request('resources/list');
      const uris = list.result.resources.map((r) => r.uri);
      assert.ok(uris.includes('omnieng://capabilities'));
      assert.ok(uris.includes('omnieng://status'));
      assert.ok(uris.includes('omnieng://limitations'));
      const caps = await server.request('resources/read', { uri: 'omnieng://capabilities' });
      const parsed = JSON.parse(caps.result.contents[0].text);
      assert.ok(parsed.channelCount >= 200);
      assert.equal(parsed.releaseApproved, false);
      const status = await server.request('resources/read', { uri: 'omnieng://status' });
      assert.ok(status.result.contents[0].text.includes('OmniEng Industrialization Status'));
      const unknown = await server.request('resources/read', { uri: 'omnieng://nope' });
      assert.equal(unknown.error && unknown.error.code, -32602);
    });

    await check(
      'unknown tool and unknown method return protocol errors; malformed line does not kill the server',
      async () => {
        const badTool = await server.request('tools/call', { name: 'omnieng_does_not_exist', arguments: {} });
        assert.equal(badTool.error && badTool.error.code, -32602);
        const badMethod = await server.request('nope/nope', {});
        assert.equal(badMethod.error && badMethod.error.code, -32601);
        server.sendRaw('this is not json');
        await new Promise((resolve) => setTimeout(resolve, 300));
        const ping = await server.request('ping');
        assert.deepEqual(ping.result, {});
      }
    );

    await check('stderr carries logs (stdout stays protocol-pure JSON per line)', async () => {
      assert.ok(server.stderrText().includes('[omnieng-mcp]'), 'startup banner must be on stderr');
    });
  } finally {
    await server.stop();
  }

  // -- Gate-open instance: env + confirm ------------------------------------
  const openServer = startServer({ OMNIENG_MCP_ALLOW_MUTATING: '1' });
  try {
    await check('mutating tool succeeds only with env gate open AND confirm:true (add-blob)', async () => {
      const list = await openServer.request('tools/list');
      const saveBlob = list.result.tools.find((t) => t.description.includes('omni:add-blob'));
      assert.ok(saveBlob, 'add-blob tool present');
      const gated = await openServer.request('tools/call', {
        name: saveBlob.name,
        arguments: { content: 'mcp gate probe' }
      });
      assert.equal(gated.error && gated.error.code, -32001, 'env alone (no confirm) must still refuse');
      const ok = await openServer.request('tools/call', {
        name: saveBlob.name,
        arguments: { content: 'mcp gate probe', confirm: true }
      });
      assert.equal(ok.result.isError, false, ok.result.content[0].text.slice(0, 300));
      const payload = JSON.parse(ok.result.content[0].text);
      assert.ok(payload && (payload.digest || payload.sha256 || payload.id || payload.success !== undefined));
    });
  } finally {
    await openServer.stop();
  }

  if (failures > 0) {
    console.error(`\nMCP server tests: ${failures} FAILED`);
    process.exitCode = 1;
  } else {
    console.log('\nMCP server tests: ALL PASSED');
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
