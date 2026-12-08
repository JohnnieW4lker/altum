# Altum — Architecture Graph Workspace for AI Coding

Date: 2026-12-08
Status: approved (2026-12-08), incl. branch-scoped graphs + architecture map

## Intent

The owner is a visual thinker who cares about architecture, not code. When
working with an AI coding agent, they want to reason about and steer the
*structure* of a solution — systems, layers, modules, classes, and how they
relate — as a graph they can see and edit, instead of reading code or long
prose.

Altum is a local web app plus an MCP server. The AI designs a solution as a
graph, the human reviews and edits it visually, the AI implements from the
graph and reports progress on it, and both keep iterating on the same graph
after implementation.

## Workflow (the core loop)

0. Once per repo (and whenever it drifts), the agent maps the repo's
   **architecture** — layers, domains, modules, where code lives, rules —
   and the user reviews it. This map frames every proposal.
1. The user describes a problem to their AI agent (Claude Code, Codex,
   Cursor, any MCP client) and tells it to use Altum.
2. The agent registers the chat in Altum (`chat_start`, passing repo path
   and current git branch), proposes a solution in words in the chat, and
   builds or extends the **branch graph** through MCP tools, placing new
   elements inside the architecture map.
3. The user opens the Altum web UI, finds the chat, inspects its branch graph.
   They edit it directly, and/or ask the agent in chat to change it.
4. When satisfied, the user tells the agent "implement". The agent reads the
   graph (including what the user changed since the agent last looked),
   implements it in the project, and marks node status as it goes.
5. After implementation the user and agent keep iterating on the graph;
   status shows what is done, in progress, missing.

## Goals

- Works with **any model / client via MCP** — no Claude-specific features in
  the core.
- **Web UI** lists all chats (from all clients), grouped by project, showing
  which have a graph (via their branch); opens a chat's branch graph.
- **Branch-scoped graphs** — a proposal graph covers only what one git
  branch adds or changes, never the whole codebase. Existing code appears
  only where the change touches it, as context.
- **Architecture map per repo** — a lasting, class-free description of how
  the repo is organised (layers, domains/bounded contexts, modules,
  external systems), with where each element's code lives and the
  dependency/placement rules. The agent creates and maintains it via MCP;
  the user edits it in the UI. It frames every branch graph and guides the
  agent's design (where a class goes, which dependencies are allowed).
- **Two-level graph**:
  - **System level** — overall architecture: systems/containers, layers,
    modules, and how they relate.
  - **Class level** — class/interface/etc. nodes with descriptions, sorted
    into the system-level elements.
  - **Abstract blocks** — placeholder nodes describing a responsibility not
    yet broken into classes; can be expanded into concrete classes (by the
    agent or user), typically during implementation.
- **Human edits visually**: add/move/delete/rename nodes and edges, edit
  descriptions, change nesting, expand blocks, set status.
- **AI edits via MCP** with the same expressive power as the UI.
- **Status per node** — what is planned, in progress, done, missing — set by
  the agent (or user) through the app.
- **Change awareness** — the agent can ask "what changed since revision N"
  so it sees the user's edits precisely instead of re-reading everything.
- **Live UI** — agent edits appear in the open browser tab without reload.
- **Proposal graphs never stored in project repositories.**

## Non-goals (v1)

- Automatic code scanning / drift detection against real source (e.g. a PHP
  AST extractor). Status is reported, not verified. Designed so a scanner
  can be added later as another writer.
- Pushing prompts from the UI into an agent's chat. The UI cannot drive the
  agent; the user tells the agent in chat.
- Storing or displaying chat transcripts. Altum stores chat *metadata* only
  (title, client, project, timestamps, summary the agent provides).
- Multi-user / remote / auth. Local single user, bound to localhost.
- Exporting to UML/Mermaid/C4 tools (nice later).

## Anti-goals (failure even if it "works")

- A graph of the whole codebase. Branch graphs show the change; the
  architecture map shows structure without classes.
- The graph becomes a code mirror: hundreds of method-level nodes the user
  must read like code. Nodes describe responsibilities; methods/fields are
  optional detail, collapsed by default.
- The agent ignores the user's graph edits on implement (change awareness
  must be easy for the agent to use, and the tool descriptions must tell it
  to).
- Graph files leak into the project's git repo.
- Concurrent agents silently overwrite each other's or the user's edits.

## Constraints

- Local machine, macOS primarily. Node.js ≥ 22 (machine has nvm; default
  node is v10, so ship `.nvmrc` and check version on start).
- Storage outside any project repo: `~/.altum/` (overridable by
  `ALTUM_HOME`).
- MCP clients connect either via Streamable HTTP or via stdio command.

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | **One shared local daemon** (TypeScript) serving web UI, REST + WebSocket, and MCP over Streamable HTTP at `/mcp`. A thin `altum mcp` stdio command proxies to the daemon (auto-starting it) for stdio-only clients. Daemon is the sole writer of `~/.altum`. | One background process. No write conflicts, instant live updates, single source of truth. |
| B | Each MCP client spawns its own stdio server writing JSON files; separate web server watches files. | Simpler start; races between concurrent writers, live updates rely on fs watching. |
| C | Electron desktop app wrapping A. | Heavier, slower to build, no workflow gain — user already works with a browser. |

The user picked **A**.

## Design

### Process architecture

```
 Claude Code ─┐ HTTP MCP            ┌── Browser (React UI)
 Cursor ──────┤                     │   REST + WebSocket
 Codex ── stdio ─ altum mcp (proxy) ┤
              └────────► altum daemon (localhost:7420)
                              │ sole writer
                              ▼
                         ~/.altum/
```

- `altum start` — start daemon (foreground or detached), default port 7420,
  bind 127.0.0.1. `altum stop`, `altum status`, `altum open` (open UI).
- `altum mcp` — stdio MCP server that forwards every request to the daemon's
  `/mcp`; if the daemon is not running, spawns it detached and waits.
- Daemon writes a pid/port file in `~/.altum/daemon.json`.
- Single package (monorepo with `server/`, `web/`, `shared/` workspaces is
  builder's call); published/installed as a global CLI via `npm link` /
  `npm i -g` from the repo for v1.

### Domain model

**Project** — one git repository, identified by the absolute path of its
root (the agent passes any path inside it; the daemon resolves the repo
root with `git rev-parse --show-toplevel`). Has a slug, display name, path,
and one **architecture map**.

**Architecture map** — per project, lasting, class-free. Same node/edge
model as graphs (below) but restricted to system-level kinds (`system`,
`container`, `layer`, `module`, `external`). Extra fields per element:
- `paths[]` — glob patterns where its code lives, may contain placeholders
  (`src/{Context}/Domain/**`, `src/Shared/Infrastructure/**`).
- `rules[]` — structured where possible, free text otherwise:
  `{type: "may-not-depend-on", target}`, `{type: "may-depend-only-on",
  targets[]}`, `{type: "placement", kind: "class"|…, pattern, note}` (e.g.
  "command handlers go in Application/Command, suffix `Handler`"), `{type:
  "note", text}`.
- `style` on the map: optional label of the overall style ("layered",
  "DDD + hexagonal", "MVC") plus a markdown overview.
- Revisioned with history exactly like graphs (same op/concurrency
  machinery). Describes the repo's main line, not any branch.
- Created by the agent exploring the repo (guided by an MCP prompt) and
  edited by the user in the UI.

**Branch graph** — the proposal for one git branch of one project. Owned by
`(projectId, branch)`; at most one per branch. Covers only the change: new
or modified elements, plus `existing` context elements the change touches.
- `id`, `projectId`, `branch`, `baseBranch` (e.g. `master`), `title`,
  `revision`, `nodes[]`, `edges[]`, per-view layout data, `state` ∈
  `active` | `archived` (archived when the branch is merged/deleted —
  set by user or agent; the daemon may suggest it when the branch no longer
  exists).
- Branch renamed → agent/user can re-attach the graph to the new name.
- A branch graph can be **forked** onto another branch (follow-up work). A
  fork copies nodes, edges, descriptions, codeRefs and layout; elements
  that were `done` or `existing` become `existing`, `removed` ones are
  dropped, the rest keep their status. History starts fresh; the graph
  records `forkedFrom: {graphId, revision}`.

**Chat** — one AI conversation, registered by the agent.
- `id` (Altum-generated, short, e.g. `c_7f3k2q`), `projectId`, `branch`
  (at registration; updated if the agent reports a switch), `title`,
  `client` (free text: "claude-code", "codex", "cursor"…), optional
  `externalId`, `summary`, `createdAt`, `updatedAt`.
- A chat's graph is the branch graph of its current branch. Several chats
  may share one branch graph; the graph lists which chats contributed.

**Architecture frame in branch graphs** — branch-graph nodes are placed
into the architecture map by `parentId` referencing a map element
(`arch:<nodeId>`). Map elements are not copied into the graph; they are
drawn as the frame (lanes for layers, boxes for domains/modules). A branch
graph may also add **proposed architecture elements** (e.g. a new domain)
as its own system-level nodes; once the work is done the user or agent
**promotes** them into the map (an `architecture_apply` with the node,
after which the graph's node is replaced by a reference to the map
element).

**Rule checking** — the daemon evaluates structured map rules against
branch-graph edges (using each node's ancestry in the map) and returns
violations with `graph_get`; the UI marks violating edges. Advisory only,
never blocks a write.

**Node** — one element; the hierarchy is expressed by `parentId`.
- `id` (stable, human-readable slug preferred, e.g. `order-service`),
  `kind`, `name`, `description` (markdown, the main content), `parentId`
  (nullable), `status`, `tags[]`, optional `details` (see below), optional
  `codeRef` (file path / FQCN once implemented).
- `kind` ∈
  - system level: `system`, `container` (deployable/app/service),
    `layer` (e.g. Domain/Application/Infrastructure/UI), `module`
    (bounded context / package / feature area), `external` (3rd-party
    system/actor);
  - class level: `class`, `interface`, `abstract-class`, `enum`, `trait`,
    `function`/`script`;
  - `block` — **abstract block**: a responsibility not yet broken into
    classes.
- Nesting rules (validated, warnings not hard errors except cycles):
  system ⊃ container ⊃ layer|module ⊃ module|block|class-level; blocks may
  contain blocks and class-level nodes. Class-level nodes are leaves.
- `details` (optional, collapsed by default in UI): `responsibilities[]`,
  `methods[]` (name, signature, short note), `fields[]`. Kept deliberately
  light — see anti-goals.

**Abstract block expansion** — expanding a block means adding concrete child
nodes under it (agent via `expand_block`, or user in UI). The block stays as
a grouping container; its status is derived from children once it has any.
User can "collapse" a block view to hide children.

**Edge** — `id`, `from`, `to`, `kind`, optional `label`, `status`.
- `kind` ∈ `depends-on` (generic uses), `calls`, `implements`, `extends`,
  `creates`, `publishes` / `subscribes` (events), `reads` / `writes` (data).
- Edges may connect any nodes, at any level.
- System view shows **aggregated edges**: an edge between two classes in
  different modules is drawn once between the modules (with count),
  derived, not stored.

**Status** (node and edge) ∈ `proposed` (default for new), `approved`
(user accepted; optional step), `in-progress`, `done`, `missing` (was
expected but implementation lacks it / agent couldn't do it), `removed`
(planned for deletion; shown struck through until purged), `existing`
(already in the codebase before this proposal — context, not new work).
Containers derive an aggregate progress (e.g. 7/12 done) from descendants.

**Provenance** — every node/edge records `createdBy` and `updatedBy`
(`user` | `agent:<client>`) and the revision of last change, so the UI can
highlight "changed by agent since you last looked" and vice versa.

### Revisions and change awareness

- Every mutation batch (one MCP tool call, or one UI save action) bumps
  `revision` and appends a change record: `{revision, actor, timestamp,
  ops[]}` where ops are add/update/remove of node/edge with before/after
  fields.
- Writes carry `baseRevision`. A batch is **atomic**: if stale, the daemon
  checks each op against changes since base **per field** (an agent setting
  `status` does not conflict with the user editing `description` of the same
  node; removing an element conflicts with any change to it). No conflicts →
  whole batch applied (rebased). Any conflict → whole batch rejected with a
  clear error listing the conflicting fields and their current values; the
  agent/UI re-reads and retries. Ops inside a batch may reference elements
  added earlier in the same batch.
- **Actor** = `user` or `agent:<client>:<chatId>` (one agent identity per
  registered chat). The MCP tools take `chatId` on every call, so identity
  needs no transport-level session; the stdio proxy carries nothing extra.
- **UI edits** are saved immediately, one revision per discrete action
  (create, delete, re-parent, field edit committed on blur, edge draw), with
  local undo issuing inverse ops. **Layout** (positions, collapsed state,
  tidy) is stored separately, never bumps the revision and never appears in
  history or `graph_changes`.
- **Deletion**: deleting a node/edge whose status is `proposed` removes it
  outright. Deleting one that is `approved`, `in-progress`, `done` or
  `existing` sets it to `removed` (planned deletion, visible to the agent as
  work); the agent removes the code and then purges the element
  (`graph_apply` remove op), or the user purges it manually. Deleting a
  container asks whether to delete children too (same rule applied to each)
  or move them to the container's parent; edges to deleted nodes follow
  their endpoints.
- `graph_changes(since)` returns a compact human-readable summary +
  structured ops. Agents are told (tool descriptions + `implement` prompt) to
  call it before implementing and after any pause.
- Agent tracks its last-seen revision per graph; the daemon also stores
  `lastSeenRevision` per actor so `graph_get` can include "N changes by user
  since you last read".

### Storage layout

```
~/.altum/
  daemon.json                     # pid, port, version
  projects/<project-slug>/
    project.json                  # path, name
    architecture/
      map.json                    # current architecture map + layout
      history.jsonl
    chats/<chat-id>.json          # chat metadata
    graphs/<graph-id>/            # one per branch
      graph.json                  # branch, state, nodes, edges, layout
      history.jsonl               # one change record per revision
```

JSON files, written atomically (write temp + rename) by the daemon only.
Human-inspectable; easy to back up. SQLite is unnecessary at this scale.

### MCP surface

Server name `altum`. Tools (names are builder's call; capability set is
not). All take/return compact JSON; descriptions written for any model.

Chats:
- `chat_start(projectPath, branch, title, client, externalId?, summary?)` →
  `{chatId, hasArchitectureMap, branchGraph?}`. Instructs agent to keep the
  id for the conversation, and to map the architecture first if missing.
- `chat_list(projectPath?)`, `chat_get(chatId)`,
  `chat_update(chatId, title?, summary?, branch?)` (branch switch).

Architecture map:
- `architecture_get(projectPath | chatId, format?)` — map with paths,
  rules, style; `format: "outline"` for an indented text version.
- `architecture_apply(projectPath | chatId, baseRevision, ops[])` — same
  op format as graphs, system-level kinds plus `paths`/`rules` fields.
- `architecture_changes(…, sinceRevision)`.

Graph read (graph = branch graph of the chat's current branch):
- `graph_get(chatId, rootNodeId?, depth?)` — whole graph or a subtree;
  returns revision, nodes, edges, rule violations, and a "changes by others
  since your last read" note.
- `graph_changes(chatId, sinceRevision)`.
- `graph_render_text(chatId)` — indented outline of map frame + graph
  nodes with statuses, for models that reason better over text. Also used
  in chat so the agent can show the user a summary.

Graph write (all accept `baseRevision`, return new revision):
- `graph_create(chatId, title, baseBranch?, forkFromGraphId?)` — creates
  the branch graph for the chat's branch (error if one exists: use it).
- `graph_apply(chatId, baseRevision, ops[])` — batched add/update/remove of
  nodes and edges. The workhorse; one call per coherent change. Nodes may
  set `parentId: "arch:<mapNodeId>"`.
- `graph_promote(chatId, nodeIds[])` — move proposed system-level nodes
  into the architecture map.
- `graph_archive(chatId)` / `graph_attach(chatId, branch)`.
- `node_set_status(chatId, nodeIds[], status, codeRef?, note?)` —
  convenience for implementation progress.
- `expand_block(chatId, blockId, children[], edges[])` — convenience.

Prompts (MCP prompts, for clients that support them):
- `altum_map_architecture` — explore the repo (directory layout, namespaces,
  framework conventions, existing dependency-rule configs such as deptrac),
  draft the map top-down with paths and rules, keep it class-free, then
  show the user the outline and ask them to review it in the UI.
- `altum_design` — read the architecture map first; propose only the
  branch's change: place each element into the map, follow placement
  rules, blocks before classes, classes only where clear; include
  `existing` nodes only where the change touches them; keep nodes at
  responsibility granularity.
- `altum_implement` — read changes, implement top-down, set
  `in-progress`/`done`/`missing` as you go, record `codeRef`, expand blocks
  into real classes, never silently diverge — update graph if design must
  change and tell the user.

Resource (optional): `altum://chat/<id>/graph` text outline.

The MCP server also exposes `instructions` (server-level) summarising the
workflow, so any client gets the protocol without a prompt.

### Web UI

Stack: React + TypeScript + Vite, React Flow (`@xyflow/react`) for the
canvas, ELK (`elkjs`) for auto-layout of nested graphs. Served by the daemon
as static build in production; Vite dev server in development.

**Home / chat list**
- Left: projects. Main: chats in the selected project (or all), newest
  first: title, client badge, branch, summary, updated time, graph
  indicator with progress (e.g. "graph · 7/12 done"), "changed by agent"
  dot. Chats on the same branch show the same graph.
- Filter: has graph / no graph, client, branch, active/archived, search.
- Per project: link to its **architecture map** and a list of branch
  graphs (active first).

**Architecture screen** (`/project/<slug>/architecture`)
- The map as nested boxes/lanes; side panel edits description, paths,
  rules, style overview. Same editing, history and change highlighting as
  graphs. Shows which active branch graphs touch each element.

**Graph screen** (`/project/<slug>/branch/<branch>`, reachable from a chat)
- Header: branch, base branch, contributing chats, revision, progress bar,
  live indicator, rule-violation count.
- **Two views of one model**, switchable tabs + drill-down:
  - **System view** — the architecture map drawn as the frame (layers as
    lanes, domains/modules as boxes, untouched map elements dimmed), with
    the branch's proposed system-level nodes and blocks inside; class-level
    nodes hidden and counted per container ("12 classes"); aggregated
    edges; violating edges marked.
  - **Class view** — scoped to a selected container/module/layer (or all):
    class-level nodes and blocks grouped inside their parents as frames,
    real edges.
  - Double-click a module/block → class view scoped to it. Breadcrumb back.
- Node rendering: kind icon, name, status color (proposed grey, approved
  blue, in-progress amber, done green, missing red, removed struck-through,
  existing muted outline), one-line description; block nodes visually
  distinct (dashed border) with "expand" affordance.
- Side panel (on select): edit name, kind, description (markdown), parent,
  status, tags, details (methods/fields collapsed), codeRef; provenance;
  history of that node.
- Editing: drag to reposition (layout saved per view), drag a node into a
  container to re-parent, draw edges by dragging handles (pick kind), delete,
  add node from toolbar/context menu, "expand block" adds children inline.
- Layout: auto-layout (ELK) on first open and on demand ("tidy"); manual
  positions persist per view. Agent-added nodes are auto-placed near
  siblings without disturbing manual positions.
- **Change highlighting**: elements changed by the agent since the user's
  last visit get a highlight + a "changes" drawer listing them (from
  history), with "mark seen".
- **History**: revision list; select a revision to view the graph read-only
  at that point; diff mode colours added/removed/changed against current.
- "Copy prompt" buttons: e.g. "Implement this graph (chat c_7f3k2q)" — copies
  a ready-made instruction to paste into the agent, since the UI cannot push
  prompts.
- Live updates via WebSocket subscription per graph; UI edits are sent as
  `graph_apply` ops through REST with `baseRevision`, same validation path as
  MCP.

### Client setup

- README documents: Claude Code (`claude mcp add --transport http altum
  http://localhost:7420/mcp` or stdio `altum mcp`), Codex, Cursor, generic.
- Optional **Claude Code helper** (not core): a SessionStart hook snippet
  that tells the model its session id so it can pass `externalId`, and a
  slash command/skill "use altum". Same text works as a generic system
  prompt snippet for other clients.

### Error handling

- Validation errors returned to agents as actionable text (which op, why,
  what to do), never stack traces.
- Daemon unreachable → `altum mcp` attempts auto-start, then returns a
  clear MCP error with the command to run.
- Corrupt JSON file → daemon refuses to load that graph, keeps others
  working, reports in UI; history.jsonl allows reconstruction.

### Testing

- Domain model + op application + concurrency/conflict rules: unit tests
  (the core; highest value).
- MCP tools: integration tests against a daemon with temp `ALTUM_HOME`
  using the MCP SDK client.
- UI: component tests for node rendering/side panel; one end-to-end smoke
  (Playwright): agent ops via MCP appear live in the browser, a UI edit
  appears in `graph_changes`.

## Decided by the user

- Web app (not a Claude Code pane mod).
- Chats from **all MCP clients** listed — Altum keeps its own chat registry,
  agents register chats via MCP.
- Two-level graph: system architecture layer above classes; class nodes
  with descriptions; abstract blocks expandable into classes.
- Workflow as described above; usable with any model via MCP.
- Proposal graphs live outside project repos.
- Approach A: shared local daemon.
- Graphs are branch-scoped: they cover only the current branch's change,
  never the whole codebase; one graph per branch, shared by its chats.
- A per-repo architecture map (layers, domains, …) that the agent builds
  and maintains via MCP, which frames graphs and guides design.

## Calls made by the designer (check these)

- Storage in `~/.altum/` as JSON files + per-graph history log.
- Map elements carry `paths` globs and structured `rules`; rule checks
  are advisory; new architecture elements are proposed in a branch graph
  and promoted into the map.
- Map describes the main line only (not per branch).
- Forking a branch graph onto another branch for follow-ups.
- Status set by agent/user, no code scanning in v1.
- The node kind list, edge kind list and status list above.
- Optimistic concurrency with atomic batches, conflicts judged per field.
- Agent identity per chat (`agent:<client>:<chatId>`).
- UI autosaves each action as a revision; layout kept out of history.
- Deleting implemented/approved work marks it `removed` for the agent to
  carry out; deleting proposed work removes it outright.
- Forks turn `done` into `existing` and start a fresh history.
- TypeScript, React, React Flow, ELK; port 7420; Node ≥ 22.
- "Copy prompt" buttons instead of UI→agent push.
- `existing` status for context nodes already in the codebase.

## Left to the builder

- Repo/workspace layout, HTTP framework, exact tool names and schemas,
  id formats, visual styling details, ELK options, CLI details (daemon
  detaching mechanism), test tooling choices.
