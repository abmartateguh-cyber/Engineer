# OmniEng MCP Server

OmniEng exposes an experimental [Model Context Protocol](https://modelcontextprotocol.io)
server over stdio so MCP-compatible AI clients — OpenCode, Claude Code,
Antigravity, and others — can call the engineering channels directly.

**Maturity:** experimental, not release-approved. Tool results are
development outputs from the same experimental engines the GUI uses; they
are not validated engineering results.

## Starting the server

The server is a plain Node process speaking newline-delimited JSON-RPC 2.0
on stdin/stdout (the MCP stdio transport). It is normally launched by the
AI client, not interactively:

    npm run mcp
    # equivalent: node bin/omnieng-mcp.js

Requires Node `>=22.12.0` (`.nvmrc` pins 24.16.0) and a repository checkout
(the server imports the checkout's own modules). Startup logging goes to
stderr; stdout carries protocol messages only.

## Client configuration

### Claude Code

A ready-to-use `.mcp.json` is committed at the repository root (the
`omnieng` server starts with `node bin/omnieng-mcp.js` from the project
root). Equivalent CLI registration:

    claude mcp add omnieng -- node /absolute/path/to/repo/bin/omnieng-mcp.js

### OpenCode

In `opencode.json` (user or project config):

    {
      "mcp": {
        "omnieng": {
          "type": "local",
          "command": ["node", "/absolute/path/to/repo/bin/omnieng-mcp.js"],
          "enabled": true
        }
      }
    }

### Antigravity

In the Antigravity MCP settings (`mcpServers` object):

    {
      "mcpServers": {
        "omnieng": {
          "command": "node",
          "args": ["/absolute/path/to/repo/bin/omnieng-mcp.js"]
        }
      }
    }

### Generic MCP host

Free-form stdio servers work anywhere a host accepts
`command` + `args` (+ optional `env`). No HTTP port is opened by the MCP
server itself.

## Tool surface

- One tool per registered OmniEng channel (204 channels across CAD, CAE,
  EDA, optics, plant, controls, aerospace, system, and HPC domains),
  named `omnieng_<domain>_<channel>` (e.g.
  `omnieng_omni_generate_maturity_report`). Descriptions, domains, and
  maturity labels come from the same channel registry the Electron and
  web-workstation dispatchers use, so the surface cannot drift from the
  application by hand-editing.
- Input schemas are converted from the channels' existing validation
  descriptors. The four channels whose payload is not a JSON object
  (string/buffer/boolean) are wrapped as `{ "payload": ... }`.
- One synthetic tool, `omnieng_server_info`, reports server identity,
  channel counts by domain, and the mutating-gate state.
- Resources: `omnieng://capabilities` (counts + mutating list),
  `omnieng://status` (`docs/industrialization/status.md`), and
  `omnieng://limitations` (`docs/known_limitations.md`).

### Mutating tools are approval-gated

State-changing channels — project save/open/new, undo/redo/record,
CAS blob writes (`omni:add-blob`), Stenographer tool execution,
self-heal, archive load, and job-submission channels — are annotated
`readOnlyHint: false` / `destructiveHint: true` and refuse to run unless
**both** conditions hold:

1. The server process was started with `OMNIENG_MCP_ALLOW_MUTATING=1`, and
2. The individual call passes `"confirm": true` in its arguments.

The `confirm` flag is consumed by the MCP server and is never forwarded
to the channel handler. Without both, the call returns a protocol error
(`-32001`) naming the missing requirement.

All other tools are calculation/query channels (`readOnlyHint: true`)
that return data without persisting it; they still run behind the IPC
layer's normal schema and sender validation.

## Security model

- **Local trust:** stdio servers run code chosen by whoever launched
  them. Only configure this server in clients you control, on a machine
  where the launching user is trusted — any process that can speak to the
  server's stdin can invoke its tools (subject to the mutating gate).
- **Separate process state:** the MCP server is its own Node process with
  its own in-memory project session, CAS store, and Stenographer ledger.
  It does not observe or mutate a separately running Electron GUI's
  in-memory state. File-backed operations keep the IPC layer's existing
  path confinement (`projects/`, tmp, dialog-granted dirs).
- **Validation still applies:** every call passes through the same
  `defineHandler` sender check, payload sanitization, and schema
  validation as Electron/web IPC. Handler validation failures return as
  tool results with `isError: true`, not protocol crashes.
- **Result limits:** byte-valued results are base64-inlined up to 64 KiB
  and summarized beyond that; text results are truncated at 2,000,000
  characters with an explicit note.

## Limitations

- Stdio transport only (no Streamable HTTP endpoint in this server). For
  browser-side/programmatic HTTP access, the existing web workstation
  (`npm run start:web`, loopback `/api/ipc` with session-token binding)
  remains the surface.
- No sampling, elicitation, or roots support; no prompts are registered
  (`prompts/list` returns empty).
- The tool list is built once at startup; channels registered later in a
  long-running process are not re-advertised (`listChanged: false`).
- Binary-heavy results (e.g. GDSII exports) are summarized per the limits
  above rather than streamed.

## Tests

    node test/test_mcp_server.js

The suite spawns the server as a child process and drives the full
protocol: initialize, tools/list shape, read-only round-trips, gate
closed/open behavior, resources, malformed-line recovery, and
stderr/stdout separation. It also runs inside `npm test` as a standalone
suite.
