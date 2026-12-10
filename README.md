<p align="center">
  <img src="docs/images/logo.svg" width="96" height="96" alt="Altum logo">
</p>

<h1 align="center">Altum</h1>

<h3 align="center"><i>Your code, told as a story.</i></h3>

<p align="center"><b>See the change before the code.</b><br>
Your AI agent draws what it is about to build as a living architecture graph. You read it, steer it, and watch it fill in while the code is written.</p>

<p align="center"><img src="docs/images/graph.png" alt="A branch graph: four layers, the classes of a card-checkout change, and the numbered steps of the Place order flow"></p>

## Why

Coding agents write code faster than anyone can review it. A 40-file diff tells you *what* changed, line by line, but not *how the pieces fit*: which class now talks to which, what happens first, what this breaks two layers away. So review becomes skimming, and design decisions slip through unseen.

Altum moves review up a level. Before the agent writes code, it designs the change as a graph on your branch: the classes it will add or touch, where they live in your architecture, and the flows through them as numbered steps written in plain sentences. You review **that**: a picture you can take in at a glance and a story you can read from step 1 to the end. You fix the design where it is cheap to fix, then the agent implements it and marks each piece done as it goes.

The main idea: **read code as a story, not as files.** A feature is a sequence of things that happen ("validate the request", "re-price the lines", "open a payment intent"), each with a sentence and an example of the data passing through. Altum keeps that story next to the code, scoped to the branch, for as long as the branch lives.

## How it works

```
   map  ──▶  design  ──▶  review & edit  ──▶  implement
 (once per   (per branch,   (you, in the       (agent marks nodes
  repo)       by agent)      web UI)            in-progress / done)
```

1. **Map.** Once per repository the agent maps your architecture: layers, modules, their paths and dependency rules (for example "Domain may not depend on Infrastructure").
2. **Design.** On each branch, the agent draws the change into that map: new, changed and removed classes, how they relate, and the flows through them. Every class gets a short description of what it does and why; every step gets a full sentence and, ideally, example data.
3. **Review and edit.** You open the graph in the browser. Rename, move, add, delete or redraw anything. The agent sees exactly what you changed (`graph_changes`) and adapts.
4. **Implement.** The agent writes the code and reports progress per node (`in-progress`, `done`, `missing`). The graph updates live, so you can see where the work stands at any moment.

Altum is a local daemon. It talks to agents over MCP (Claude Code, Codex, Cursor and any MCP client) and serves the web UI. Your data stays in `~/.altum`; Altum never writes into your repositories.

## Ways to read a graph

**Story mode** steps through a flow one step at a time: what happens, between which classes, under which condition, with the example data. ← / → move, Esc leaves.

<p align="center"><img src="docs/images/story.png" alt="Story mode on step 3: Create the order as PENDING_PAYMENT, with example data order A-1042"></p>

**Change lens** colours everything by what the branch does to it: new, touched, removed or unchanged context. Click a class and its **ripple** lights up everything that uses it, directly and one step further: what you may break by changing it.

<p align="center"><img src="docs/images/changes.png" alt="Change lens with the ripple of PaymentGateway: two direct users, one further"></p>

**Focus** (or press F) keeps one class and its neighbours and fades the rest, so a busy graph becomes a small one.

<p align="center"><img src="docs/images/focus.png" alt="Focus on SettlePaymentHandler with its one-step neighbourhood"></p>

**Semantic zoom**: zoomed out, boxes show only their names and sizes; zoom in for descriptions and step labels. History lets you browse and diff any earlier revision.

All lenses are views: they never move anything or change the design.

<p align="center"><img src="docs/images/home.png" alt="Home screen: projects, branches and chats with progress"></p>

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

README screenshots come from a made-up demo shop: `node scripts/readme-screenshots.mjs` (after `npm run build`) regenerates them into `docs/images/` with its own temporary daemon.

## License

Altum is source-available under the [PolyForm Shield License 1.0.0](LICENSE). You may use, change and share it for any purpose, at work included, except to provide a product that competes with Altum. For anything that would compete, such as selling a derivative or offering it as a service, ask the author for permission.
