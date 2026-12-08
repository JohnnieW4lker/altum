# Altum

Altum is a local daemon and MCP server. AI coding agents use it to build a per-repo architecture map and per-branch proposal graphs (blocks, classes, edges, statuses) that you review before and while the code is written.

Status: the daemon, MCP server and REST/WebSocket API are done. The web UI is not built yet (Plan 2); `altum open` currently shows a placeholder page. Use the text outline (`graph_render_text`) to review designs for now.

## Requirements

Node 22 (`nvm use`).

## Install

```sh
npm install && npm run build && npm link -w @altum/server
```

## Run

```sh
altum start --detach   # start the daemon in the background (default port 7420)
altum status           # show whether it is running
altum open             # open the UI in your browser (placeholder page for now)
altum stop             # stop the daemon
```

Port: pass `--port N` (e.g. `altum start --detach --port 7500`) or set `ALTUM_PORT`. Use the same port everywhere: `altum mcp` and the HTTP client URLs below assume 7420 unless you set `ALTUM_PORT` for them too.

All data lives in `~/.altum` (override with `ALTUM_HOME`). Altum never writes into your repositories. The daemon listens on 127.0.0.1 only and checks Host/Origin, so other machines and pages from other sites can't talk to it; pages served from localhost can.

## Connect an agent

Claude Code, HTTP:

```sh
claude mcp add --transport http altum http://127.0.0.1:7420/mcp
```

Claude Code or any stdio client: command `altum`, args `["mcp"]` (the stdio proxy starts the daemon if needed).

Stdio clients start `altum` with the default `node` on your PATH, not the one from your shell's `nvm use`. If that is older than 22, `altum` exits with "Altum needs Node.js 22 or newer". Fix it with `nvm alias default 22`, or configure the client with the absolute Node path: command `/path/to/node22/bin/node`, args `["/path/to/altum/packages/server/bin/altum.cjs", "mcp"]`.

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.altum]
command = "altum"
args = ["mcp"]
```

Cursor (`~/.cursor/mcp.json`):

```json
{ "mcpServers": { "altum": { "url": "http://127.0.0.1:7420/mcp" } } }
```

Optional: [Claude Code session id hook](docs/clients/claude-code-session-hook.md).

## Using Altum

Tell the agent: *use altum*.

1. The agent registers the conversation (`chat_start`) and, once per repo, maps the architecture (layers, modules, rules).
2. It designs the change as a graph on the current branch (`graph_create`, `graph_apply`). Several chats on the same branch share one graph.
3. You review the design in the UI (later) or via the outline text, and edit it; the agent sees your edits (`graph_changes`).
4. The agent implements and reports progress with `node_set_status` (in-progress, done, missing).
