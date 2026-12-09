# Altum

Altum is a local daemon and MCP server. AI coding agents use it to build a per-repo architecture map and per-branch proposal graphs (blocks, classes, edges, statuses) that you review before and while the code is written.

Status: the daemon, MCP server, REST/WebSocket API and web UI are done. `altum open` opens the UI; the text outline (`graph_render_text`) remains available for agents.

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
altum open             # open the web UI in your browser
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
3. You review the design in the web UI (see below) or via the outline text, and edit it; the agent sees your edits (`graph_changes`).
4. The agent implements and reports progress with `node_set_status` (in-progress, done, missing).

## Using the web UI

`altum open` opens it (the daemon serves the built `packages/web/dist`, so run `npm run build` first). Changes made by agents appear live; no reload needed.

- **Home**: your projects and chats. Each chat shows its branch, client and a link to the branch graph. Filter by project, client, branch, graph state or search text. A dot marks changes you have not seen yet. A project without an architecture map offers a "Copy map prompt" button to paste to your agent.
- **Graph screen** (one per branch): one canvas with nested boxes — layers, modules, blocks and classes drawn inside their parents (methods and fields live in the side panel, not as nodes). Click a box's toggle to open or close it in place; a closed box shows a summary (`N classes`, progress `done/total`, and `K changed` when agents changed something) and its connections merge into combined arrows (`kinds ×count`). Double-click a box to focus on it; the breadcrumb (`All` › …) takes you back out. Boxes containing changes made since you last looked are open on first load, so an agent's work is visible immediately. Click an element to edit it in the side panel (Name commits on Enter or blur), add or delete nodes, and draw edges. Changed elements are highlighted. "N changes" opens the list of what others changed and "mark seen" clears it; History lets you browse and diff earlier revisions read-only.
- **Flows**: a flow is a numbered sequence of steps (for example "Place order"). A step is an edge of kind `flow` with a flow name, an action label, an optional `after` (the step it follows) and an optional condition (`when`) for forks. Numbers are computed from depth and fork letters (1, 2, 3a, 3b, 4a…). A graph with at least one step is in flow mode: arrows are the steps, coloured per flow and labelled `<number> <label> [when]`, and they route around boxes through side lanes. Main classes (where steps start or end) get a bold border and a step badge; other classes are smaller, muted helpers linked by dotted lines to the main classes they relate to, and relation arrows are hidden. A graph without steps looks as before.
  - The toolbar's **Flow** picker shows All flows or a single flow (the others are hidden). With one flow selected, **Rename flow** (blocked for an existing name) and **Delete flow** (asks to confirm) appear. **Spacing** (Compact, Normal, Roomy; remembered per browser) and **Tidy** adjust the layout.
  - Designing: drag between two classes and the dialog defaults to "Flow step" (flow or new flow, label, condition). The step is placed after the most recently changed step of that flow ending at the class you dragged from. The side panel edits flow, label, condition and Follows; deleting a step re-attaches the steps that followed it; undo works.
  - Agents: `graph_apply` accepts flow edges, the design prompt asks the agent to describe flows, and `graph_outline` prints a Flows section.
- **Architecture screen**: the per-repo map of layers, modules, paths and dependency rules the graphs are checked against. It is editable there: elements, paths, rules and a style overview.
- **Copy prompts**: "Implement" and "Review my edits" in the graph header copy a ready-made prompt, naming the branch and chat, to paste to the agent.

UI development: `npm run dev:web` starts Vite on http://localhost:5173 and proxies `/api` to a running daemon (port 7420, or set `ALTUM_PORT`).

## Tests

```sh
npm test       # unit and integration tests (vitest)
npm run e2e    # browser smoke (Playwright); first run: npx playwright install chromium
```

`npm run e2e` starts its own daemon on a free port with a temporary `ALTUM_HOME` and a temporary git repo, and needs `npm run build` first.
