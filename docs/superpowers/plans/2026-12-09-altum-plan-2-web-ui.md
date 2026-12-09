# Altum Plan 2 — Web UI — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Altum web UI: a chat list across all MCP clients, a graph screen where the user sees and edits a branch's design (system view framed by the architecture map, class view, live agent updates, change highlighting, history), and an architecture screen for editing the repo's map — served by the existing daemon.

**Architecture:** New workspace `packages/web` (React + TypeScript + Vite). It talks only to the daemon's REST + WebSocket API from Plan 1 (plus three small additions in Task 1) and imports `@altum/core` for shared types and pure helpers (`aggregateEdges`, `progress`, `effectiveStatus`, `invertRecord`, `ruleText`). Pure view-model code (doc → canvas nodes/edges, diffing, id generation, prompt text) lives in `src/model/` with unit tests; React components are thin over it. The daemon serves `packages/web/dist` (already wired in `cli.ts`).

**Tech Stack:** React 19, TypeScript, Vite (latest), `react-router` (latest), `@xyflow/react` 12, `elkjs` (bundled build), `react-markdown`; tests: Vitest + jsdom + `@testing-library/react` + `@testing-library/user-event`; one Playwright smoke.

**Spec:** `docs/superpowers/specs/2026-12-08-altum-design.md` (section "Web UI", plus "Revisions and change awareness" for edit semantics). Plan 1 (`docs/superpowers/plans/2026-12-08-altum-plan-1-core-server-mcp.md`) is done and merged; its Task 8 table lists the REST API.

**Roadmap:** Plan 1 (done) → Plan 2 (this) → Plan 3 (small): client setup docs polish, Claude Code helper hook/skill.

## Global Constraints

- Node.js ≥ 22. Run every command under `nvm use 22` (the machine's default `node` is v10).
- The UI never writes files and never talks to anything but the daemon origin (`/api/*`, `/api/events`). No CDN assets, no external fonts.
- Every UI write goes through REST with `baseRevision` = the last revision the UI loaded; REST writes are actor `user`.
- One revision per discrete user action: create, delete, re-parent, field edit committed on blur/Enter, edge draw, status change. Layout (positions, collapsed) is saved via `PUT /api/:docType/:id/layout/:view` and never through ops.
- Opening a graph does not mark it seen; only the "Mark seen" action calls `POST /api/graph/:id/seen` (Plan 1 ruling 15).
- Element ids created by the UI match `/^[A-Za-z0-9][A-Za-z0-9_.-]*$/`, length ≤ 100.
- Map references in graphs use the prefix `arch:`; map rule targets are bare map ids (no prefix).
- Vocabularies (exact strings): node kinds `system`, `container`, `layer`, `module`, `external`, `class`, `interface`, `abstract-class`, `enum`, `trait`, `function`, `block`; edge kinds `depends-on`, `calls`, `implements`, `extends`, `creates`, `publishes`, `subscribes`, `reads`, `writes`; statuses `proposed`, `approved`, `in-progress`, `done`, `missing`, `removed`, `existing`.
- Status colours (spec): proposed grey, approved blue, in-progress amber, done green, missing red, removed struck-through, existing muted outline. Blocks: dashed border.
- Routes: `/` (home), `/project/:projectId/architecture`, `/project/:projectId/branch/:branch` (branch URL-encoded with `encodeURIComponent`, so `feat/x` → `feat%2Fx`).
- Layout view keys: `system`, `class:<scopeId>` (`class:all` when unscoped), `architecture`.
- Copy-prompt texts are fixed (Task 8).

## Review Focus

1. Branch names with slashes (`feat/orders`) → the graph URL round-trips through `encodeURIComponent`, a browser reload on that URL serves the app (SPA fallback) and opens the same graph (test in Task 2 for the route helper; Task 10 smoke opens such a branch).
2. The user saves a field while an agent has just changed the same field → REST returns 400 with the conflict text; the UI shows that text, reloads the graph, and keeps the user's unsaved draft in the field so nothing is silently lost (test in Task 7).
3. The daemon restarts while the UI is open → the WebSocket reconnects with backoff, the header shows "offline" meanwhile, and on reconnect the UI refetches what it shows (test in Task 2).
4. A graph whose nodes reference a removed map element (`arch:gone`) or whose edges end at `arch:` ids → nodes appear in an "Unplaced" frame, edges to missing endpoints are dropped from the canvas, nothing throws (test in Task 3).
5. Empty states: no projects yet, project without a map, chat whose branch has no graph, graph with zero nodes → each shows one line saying what is missing plus the matching copy-prompt button (tests in Tasks 5 and 6).

---

## File Structure

```
packages/server/src/workspace.ts        # + deleteInMap, listProjects graph fields
packages/server/src/http/rest.ts        # + map delete route
packages/web/
  package.json  tsconfig.json  vite.config.ts  index.html
  src/main.tsx                          # router + providers
  src/api.ts                            # typed REST client
  src/live.ts                           # WebSocket subscription, reconnect, online state
  src/routes.ts                         # path builders/parsers
  src/model/canvas.ts                   # doc(+map) → React Flow nodes/edges per view
  src/model/layout.ts                   # ELK auto-layout + merge with saved positions
  src/model/ids.ts                      # element id generation
  src/model/diff.ts                     # diff two docs (history/diff mode)
  src/model/changes.ts                  # unseen change records → highlighted ids
  src/model/prompts.ts                  # copy-prompt texts
  src/model/mutations.ts                # write helpers + undo stack
  src/ui/                               # shared components (StatusBadge, KindIcon, NodeCard, Markdown, Toast, CopyButton)
  src/screens/Home.tsx
  src/screens/GraphScreen.tsx  src/screens/graph/*.tsx   # header, canvas, side panel, drawers
  src/screens/ArchitectureScreen.tsx
  src/styles.css
  test/*.test.ts(x)
  e2e/smoke.spec.ts  playwright.config.ts
```

---

### Task 1: Server additions the UI needs

**Files:**
- Modify: `packages/server/src/workspace.ts`, `packages/server/src/http/rest.ts`
- Test: `packages/server/test/workspace.test.ts`, `packages/server/test/rest.test.ts`

**Interfaces:**
- Consumes: Plan 1 `Workspace`, `planDelete` from core, `deleteBodySchema`.
- Produces:
  - `Workspace.deleteInMap(projectId: string, actor: Actor, baseRevision: number, ids: string[], childMode: 'cascade' | 'reparent'): Promise<WriteResult>` — same semantics as `deleteInGraph`, on the map, under the map lock.
  - `POST /api/projects/:pid/architecture/delete` body `{ baseRevision, ids, childMode }` → `WriteResult` (actor `user`).
  - `listProjects()` graph entries gain `title: string`, `revision: number`, `chatIds: string[]`, `unseenByUser: number` (count of history records after `seen.user` whose actor is not `user`).
  - `listProjects()` projects gain `mapUnseenByUser: number` (same count for the map).

- [ ] **Step 1: Failing tests.** Workspace: map with `domain` ⊃ `orders` (proposed) → `deleteInMap(..., ['domain'], 'cascade')` removes both; with a `done` child the child becomes `removed`; stale base with a conflicting change → `UserError` with the conflict text. REST: `POST /api/projects/:pid/architecture/delete` → 200 `{ revision }`; bad `childMode` → 400. `listProjects`: agent writes 2 batches to a graph, user writes 1 → `unseenByUser === 2`; after `markSeen('graph', id, 'user', rev)` → `0`; entry has `title`, `revision`, `chatIds`.
- [ ] **Step 2: Run** `npx vitest run packages/server` → FAIL.
- [ ] **Step 3: Implement.** `deleteInMap` mirrors `deleteInGraph` via the existing map write path. Counts read history after `seen.user` (missing → 0).
- [ ] **Step 4: Run** → PASS; `npx tsc -p packages/server --noEmit` clean.
- [ ] **Step 5: Commit** `feat(server): map delete and unseen counts for the web UI`.

---

### Task 2: Web package scaffold, API client, live updates, routes

**Files:**
- Create: `packages/web/{package.json,tsconfig.json,vite.config.ts,index.html}`, `src/main.tsx`, `src/api.ts`, `src/live.ts`, `src/routes.ts`, `src/styles.css`, `src/screens/{Home,GraphScreen,ArchitectureScreen}.tsx` (placeholders rendering their route params)
- Modify: root `vitest.config.ts` (include `packages/*/test/**/*.test.{ts,tsx}`), root `package.json` (scripts `dev:web`, `e2e`), `packages/server/src/http/app.ts` only if needed for SPA fallback of encoded paths
- Test: `packages/web/test/api.test.ts`, `test/live.test.ts`, `test/routes.test.ts`

**Interfaces:**
- Consumes: REST table (Plan 1 Task 8) + Task 1 additions; `AltumEvent` (`doc.changed` | `doc.layout` | `chat.changed`) from `packages/server/src/workspace.ts` — redeclare the type in `api.ts` (web must not import server code).
- Produces:
  - `api` object in `src/api.ts`, one typed function per route: `health()`, `projects()`, `chats(projectId?)`, `map(pid)`, `mapOps(pid, baseRevision, ops)`, `mapDelete(pid, baseRevision, ids, childMode)`, `mapStyle(pid, style)`, `graph(gid)` → `{ graph, map, violations, unseen, previousSeen }`, `graphOps(gid, baseRevision, ops)`, `graphDelete(...)`, `promote(gid, nodeIds)`, `graphState(gid, state)`, `history(docType, id, since?)`, `docAt(docType, id, rev)`, `layout(docType, id, view, positions)`, `seen(docType, id, revision)`. Non-2xx → throws `ApiError { status: number; message: string }` with the server's `error` text.
  - `src/live.ts`: `subscribe(fn: (e: AltumEvent) => void): () => void`; `useOnline(): boolean`; reconnect backoff 500 ms doubling to 10 s max; after a reconnect emits a synthetic `{ type: 'reconnected' }` so screens refetch. One shared socket for the page.
  - `src/routes.ts`: `graphPath(projectId, branch)`, `architecturePath(projectId)`, `parseBranch(param: string): string`.
  - `vite.config.ts`: dev proxy `/api` (incl. ws) → `http://127.0.0.1:${ALTUM_PORT ?? 7420}`; build to `packages/web/dist`.
  - `packages/web/package.json` `build` = `vite build` so root `npm run build` builds core, server, web.

- [ ] **Step 1: Failing tests** (`// @vitest-environment jsdom` where DOM needed). `api`: with a mocked `fetch`, `graphOps` POSTs JSON `{ baseRevision, ops }` to `/api/graphs/g1/ops`; a 400 `{ error: 'op #0 ...' }` throws `ApiError` with that message and status 400. `live`: with a fake WebSocket class, a close triggers reconnect after 500 ms then 1000 ms; `useOnline` is false while closed; on reopen subscribers get `{ type: 'reconnected' }`. `routes`: `graphPath('demo-1a2b3c', 'feat/orders') === '/project/demo-1a2b3c/branch/feat%2Forders'` and `parseBranch('feat%2Forders') === 'feat/orders'`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** `npm i -w @altum/web react react-dom react-router @xyflow/react elkjs react-markdown` and dev deps `vite @vitejs/plugin-react @types/react @types/react-dom jsdom @testing-library/react @testing-library/user-event`. Vite resolves `@altum/core` to `packages/core/src/index.ts` (alias) so no core build is needed in dev. Check that `@fastify/static`'s SPA fallback serves `index.html` for `/project/x/branch/feat%2Forders`; if not, fix the not-found handler and add a REST test for it.
- [ ] **Step 4: Run** tests → PASS; `npm run build` produces `packages/web/dist/index.html`; `altum start` then `GET /` serves it.
- [ ] **Step 5: Commit** `feat(web): scaffold, API client, live updates`.

---

### Task 3: Canvas view-model — system view, class view, frame

**Files:**
- Create: `packages/web/src/model/canvas.ts`
- Test: `packages/web/test/canvas.test.ts`

**Interfaces:**
- Consumes: `BranchGraph`, `ArchitectureMap`, `Violation`, `aggregateEdges`, `effectiveStatus`, `progress`, `CLASS_KINDS`, `SYSTEM_KINDS` from `@altum/core`.
- Produces (pure, no React):
  ```ts
  type CanvasNodeKind = 'frame' | 'node' | 'unplaced';
  interface CanvasNode {
    id: string;                // graph node id, or `arch:<mapId>` for frame elements, or '__unplaced'
    parentId?: string;         // canvas parent (frame or container) for nesting
    kind: CanvasNodeKind;
    data: { name: string; nodeKind: NodeKind | null; status: Status; description: string;
            dimmed: boolean;   // map element not touched by the graph
            hiddenClassCount: number;   // class-level descendants hidden in system view
            progress: { done: number; total: number } | null; isBlock: boolean };
  }
  interface CanvasEdge { id: string; from: string; to: string; kinds: EdgeKind[]; count: number;
                         status: Status | null; violating: boolean; label?: string }
  function systemView(graph: BranchGraph, map: ArchitectureMap, violations: Violation[]): { nodes: CanvasNode[]; edges: CanvasEdge[] };
  function classView(graph: BranchGraph, map: ArchitectureMap, violations: Violation[], scopeId: string | null): { nodes: CanvasNode[]; edges: CanvasEdge[] };
  function mapView(map: ArchitectureMap, touchedBy: Record<string, string[]>): { nodes: CanvasNode[]; edges: CanvasEdge[] };
  ```
- Rules:
  - System view: every map element is a `frame` node (nested by map `parentId`), `dimmed` when no graph node sits under it (directly or via descendants). Graph nodes of system kinds and `block` are shown inside their parent (`arch:` frame or graph node); class-level nodes are hidden and counted in their nearest visible ancestor's `hiddenClassCount`. Edges = `aggregateEdges(graph, visible)` with `count`; `violating` when any underlying edge id is in `violations`.
  - Class view with `scopeId` (graph node id or `arch:<id>` or null = all): shows class-level nodes and blocks under the scope, each nested inside its graph-node ancestors as frames; real edges whose both ends are shown; `violating` per edge id; `status`/`label` from the edge.
  - A graph node whose `parentId` chain ends at an `arch:` id missing from the map, or at a missing node, goes under one `unplaced` node (`id: '__unplaced'`, name `Unplaced`). Edges with an endpoint not on the canvas are dropped.
  - `status` on container/block nodes is `effectiveStatus`; `progress` set for frames and containers (`progress(graph, id)`; for `arch:` frames, sum over graph nodes whose ancestry reaches the frame).
  - `mapView`: map elements nested as nodes, map edges as edges; `touchedBy` (map id → graph branch names) is passed through in `data` as `touchedBy: string[]`.

- [ ] **Step 1: Failing tests** with a fixture map (`domain`, `app`, `infra` layers; `orders` module in `domain`) and graph (`Order` class in `arch:orders`, `PlaceOrder` class in `arch:app`, `payments` block in `arch:infra` with children `PaymentGateway` interface + `StripeGateway` class, edges `PlaceOrder -creates-> Order`, `Order -depends-on-> PaymentGateway`, `StripeGateway -implements-> PaymentGateway`):
  - `systemView`: frames for all 4 map elements, `infra`'s `payments` block visible, no class nodes; `arch:orders` `hiddenClassCount === 1`; `payments` `hiddenClassCount === 2`; aggregated edges `arch:app→arch:orders` (count 1) and `arch:orders→payments` (count 1); internal `StripeGateway→PaymentGateway` not drawn; a map module with no graph nodes is `dimmed`.
  - violation on edge id of `Order→PaymentGateway` → that aggregated edge `violating: true`.
  - `classView(scope 'payments')`: nodes `payments` (frame), `PaymentGateway`, `StripeGateway`; one edge `implements`.
  - `classView(null)`: all class-level nodes; 3 edges.
  - dangling: node with `parentId: 'arch:gone'` → under `__unplaced`; edge to `arch:missing` → dropped; no throw.
  - `mapView`: nesting matches map `parentId`; `touchedBy` passes through.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(web): canvas view-model for system, class and map views`.

---

### Task 4: Layout — ELK auto-layout merged with saved positions

**Files:**
- Create: `packages/web/src/model/layout.ts`
- Test: `packages/web/test/layout.test.ts`

**Interfaces:**
- Consumes: `CanvasNode`, `CanvasEdge` (Task 3); saved layout `Record<string, { x: number; y: number; collapsed?: boolean }>` for one view.
- Produces:
  - `autoLayout(nodes: CanvasNode[], edges: CanvasEdge[], sizes: (n: CanvasNode) => { width: number; height: number }): Promise<Record<string, { x: number; y: number; width: number; height: number }>>` — ELK `layered`, direction `DOWN`, hierarchical (`elk.hierarchyHandling: INCLUDE_CHILDREN`); positions relative to the canvas parent (React Flow sub-flow convention).
  - `mergeLayout(auto, saved, nodes): Record<string, { x: number; y: number; width?: number; height?: number }>` — saved positions win; nodes without a saved position take their auto position offset to sit next to their saved siblings (to the right of the right-most saved sibling, 40 px gap) so manual work is not disturbed; parents grow to contain children.
  - `collapsedIds(saved): Set<string>`.
  - Import ELK as `elkjs/lib/elk.bundled.js` (no web worker; works in Node tests and browser).

- [ ] **Step 1: Failing tests:** two sibling nodes in one frame → auto gives non-overlapping boxes inside the frame; `mergeLayout` keeps a saved `{x: 500, y: 20}` exactly; a new sibling without a saved position lands at `x ≥ 500 + savedWidth + 40` and same parent; a parent shrunk by saved data grows to contain all children; `collapsedIds({a: {x:0,y:0,collapsed:true}})` has `a`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(web): ELK auto-layout with saved positions`.

---

### Task 5: Home — chat list, projects, filters

**Files:**
- Create: `packages/web/src/screens/Home.tsx`, `src/ui/{StatusBadge,ClientBadge,CopyButton,Toast,Empty}.tsx`, `src/model/prompts.ts` (only `mapPrompt` here; Task 8 adds the rest)
- Test: `packages/web/test/home.test.tsx`

**Interfaces:**
- Consumes: `api.projects()`, `api.chats()`, `live.subscribe`, `graphPath`, `architecturePath`.
- Produces: `Home` screen; `CopyButton({ text, label })` (uses `navigator.clipboard.writeText`, shows "Copied" for 1.5 s); `Empty({ message, prompt? })`; `mapPrompt(): string` returning exactly `Use Altum: map this repository's architecture (altum_map_architecture), then show me the map.`
- Behaviour (spec "Home / chat list"):
  - Left column: projects (name, path tooltip) + "All". Selecting filters chats. Each project row links to its architecture screen and lists its branch graphs (active first, archived greyed, `branchExists: false` marked "branch gone") with progress `done/total` and a dot when `unseenByUser > 0`.
  - Main: chats newest first: title, client badge, branch, summary (one line), relative updated time, graph indicator `graph · 7/12 done` linking to the graph screen (or `no graph` text), and the dot when its graph has `unseenByUser > 0`.
  - Filters: has graph / no graph / all; client (values present); branch (values present); graph state active/archived; free-text search over title, summary, branch.
  - Refetch on `chat.changed`, `doc.changed`, `reconnected` (debounced 200 ms).
  - Empty states: no projects → `Empty` with message `No projects yet. Ask your agent to use Altum in a repository.`; project with `hasMap: false` → its row shows `no architecture map` and a `CopyButton` with `mapPrompt()`.

- [ ] **Step 1: Failing tests** (mock `api`): renders chats newest first; chat with graph shows `graph · 1/4 done` linking to `/project/p1/branch/feat%2Forders`; filter "no graph" hides it; search `checkout` filters by title; client filter lists only present clients; project without map shows the copy button with `mapPrompt()` text; empty projects message; a `chat.changed` event triggers a refetch.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(web): home screen with chats, projects and filters`.

---

### Task 6: Graph screen — header, canvas, node rendering, drill-down (read path)

**Files:**
- Create: `packages/web/src/screens/GraphScreen.tsx`, `src/screens/graph/{Header,Canvas,Breadcrumb}.tsx`, `src/ui/{NodeCard,KindIcon,Markdown}.tsx`
- Test: `packages/web/test/node-card.test.tsx`, `test/graph-screen.test.tsx`

**Interfaces:**
- Consumes: `api.projects()` (resolve `projectId` + branch → active graph id; else latest archived), `api.graph(gid)`, `api.chats(projectId)`, `systemView`, `classView`, `autoLayout`, `mergeLayout`, `live.subscribe`, `useOnline`.
- Produces:
  - `NodeCard` (React Flow custom node): kind icon, name, status colour class `status-<status>`, one-line description (first line, ellipsis), block → class `block` (dashed) with a `+` expand affordance, `hiddenClassCount > 0` → `N classes`, `progress` → `done/total`, `dimmed` → class `dimmed`, changed-highlight prop `highlighted` → class `highlighted`.
  - `Markdown({ text })` via `react-markdown` (no raw HTML).
  - `GraphScreen` state: `{ graph, map, violations, unseen, view: 'system' | 'class', scope: string | null }`; exported hook `useGraphDoc(gid)` returning that data + `reload()`, refetching on `doc.changed` for this graph id or its project's map, and on `reconnected`; ignores events whose revision ≤ the loaded one.
- Behaviour (spec "Graph screen"):
  - Header: branch, base branch, contributing chats (titles, from `graph.chatIds`), `rev N`, progress bar `done/total`, live indicator (`live` / `offline` from `useOnline`), rule-violation count (click → list with `Violation.message`), graph state with Archive/Activate button (`api.graphState`).
  - Tabs System / Class. Double-click a module/layer frame or block → class view scoped to it; breadcrumb (`System › Domain › Payment integration`) navigates back.
  - Edges: label = kinds joined by `, ` plus `×count` when count > 1; violating edges red and dashed; `removed` status struck-through style.
  - Blocks and containers in class view have a collapse toggle: stored as `collapsed: true` in the view's layout (via `api.layout`), hides their children and shows `N hidden` instead (spec "User can collapse a block view").
  - Load failure (404 unknown graph, 500 e.g. a corrupt graph file) → the screen shows the server's error text and a "Back to chats" link; other screens keep working.
  - Layout per view key (`system`, `class:<scope|all>`); auto-layout when the view has no saved positions; "Tidy" button runs `autoLayout` ignoring saved and saves the result via `api.layout`.
  - Empty states: branch has no graph → `No graph for this branch yet.` + the chat's copy prompt (Task 8 adds `designPrompt`; until then show the message only); graph with zero nodes → `The graph is empty. Ask the agent to design the change.`

- [ ] **Step 1: Failing tests:** `NodeCard` renders name, `status-done` class, `N classes`, dashed `block` class for blocks, struck-through for `removed`, `dimmed` class. `GraphScreen` (mock api + React Flow in jsdom with a fixed size wrapper): header shows `feat/orders`, `rev 5`, `1/4 done`, `1 violation`; switching to Class tab shows class nodes; double-click on `payments` shows breadcrumb `System › Payment integration`; a `doc.changed` event with a higher revision triggers `api.graph` again, one with an equal revision does not; no-graph and empty-graph messages; collapsing `payments` in class view hides its two children and calls `api.layout` with `{ payments: { …, collapsed: true } }`; `api.graph` rejecting with `ApiError(500, 'Internal error')` shows that text.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** In jsdom, give React Flow a `ResizeObserver` stub and fixed container size in the test setup file. **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(web): graph screen read path`.

---

### Task 7: Graph editing — side panel, canvas actions, conflicts, undo

**Files:**
- Create: `packages/web/src/model/ids.ts`, `src/model/mutations.ts`, `src/screens/graph/{SidePanel,EdgeKindPicker,DeleteDialog,AddNodeMenu}.tsx`
- Modify: `GraphScreen.tsx`, `Canvas.tsx`
- Test: `packages/web/test/ids.test.ts`, `test/mutations.test.ts`, `test/side-panel.test.tsx`

**Interfaces:**
- Consumes: `api.graphOps`, `api.graphDelete`, `api.promote`, `api.layout`, `api.history`, `invertRecord` from core, `ApiError`.
- Produces:
  - `newElementId(name: string, taken: Set<string>): string` — kebab-case slug of `name` (ASCII letters/digits, other chars → `-`, collapsed, trimmed, ≤ 90 chars, prefixed `n-` when it would start with a non-alphanumeric or be empty), `-2`, `-3`… on collision; always matches the id regex.
  - `createMutations(target: { docType: 'graph' | 'architecture'; id: string }, getRevision: () => number, onConflict: (message: string) => void)` returning `{ apply(ops): Promise<WriteResult | null>; remove(ids, childMode): Promise<WriteResult | null>; undo(): Promise<void>; canUndo: () => boolean }`. Each successful own write pushes its revision on the undo stack; `undo()` fetches `history(docType, id, rev - 1)`, takes the record with that revision, sends `invertRecord(record)` with the current revision as base, and pops. `ApiError` 400 → `onConflict(error.message)` and resolves `null` (no throw). Works for both docs (Task 9 reuses it with `docType: 'architecture'`).
  - `SidePanel({ node | edge, doc, onApply })`: fields name, kind (select of the vocabulary allowed for the doc: map = system kinds only), description (textarea + Markdown preview toggle), parent (select: graph nodes + `arch:` map elements), status, tags (comma list), details (collapsed section: responsibilities / methods / fields as simple row editors), codeRef; read-only provenance (`createdBy`, `updatedBy`, `rev N`) and the element's history (records from `api.history` whose changes touch its id, newest first, with actor and changed fields). Text fields commit on blur or Enter (Shift+Enter = newline in description); select fields commit on change. Edge panel: kind, label, status.
- Behaviour (spec "Editing" + "Deletion"):
  - Drag to reposition → `api.layout(view, { [id]: { x, y } })` on drag stop (no op).
  - Drop a node onto a container/frame (React Flow intersection on drag stop) → `updateNode { parentId }` (frame → `arch:<id>`); dropping onto empty canvas in system view keeps the parent.
  - Draw an edge by dragging handles → `EdgeKindPicker` (default `depends-on`) → `addEdge`.
  - Add node from toolbar/context menu (`AddNodeMenu`: kind + name) → `addNode` with `newElementId`, parent = current class-view scope or the frame under the context-menu click; status default.
  - Block `+` affordance or side panel "Add child" → `addNode` under the block.
  - Delete (Delete/Backspace key or panel button) → if the node has children, `DeleteDialog` asks "Delete children too" (cascade) vs "Move children up" (reparent); then `api.graphDelete`. The server applies the proposed-vs-removed rule; the UI never decides it.
  - Promote: side panel button on graph nodes of system kinds whose effective status is `done` → `api.promote`.
  - Undo: Cmd/Ctrl+Z → `mutations.undo()`.
  - Conflict: toast shows the server message verbatim, the doc reloads, and an edited text field keeps the user's draft (marked "not saved") until they commit again or press Escape.

- [ ] **Step 1: Failing tests:** `newElementId('Order Service', new Set())` = `order-service`; with `order-service` taken → `order-service-2`; `newElementId('Účet!', …)` matches the id regex; `newElementId('', …)` starts with `n-`. `mutations`: `apply` POSTs with `getRevision()` as base; 400 → `onConflict` gets the message, returns `null`; `undo` POSTs `invertRecord(record)` for the last own revision with the current revision as base; architecture target uses `/api/projects/:pid/architecture/ops`. `SidePanel`: editing name and blurring sends one `updateNode { name }`; Enter in name commits; status select change commits immediately; parent select lists `arch:` frames; on conflict (mock `onApply` rejecting) the draft text stays in the field with "not saved".
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(web): edit graphs from the UI with undo and conflict handling`.

---

### Task 8: Change highlighting, history, diff, copy prompts

**Files:**
- Create: `packages/web/src/model/changes.ts`, `src/model/diff.ts`, `src/screens/graph/{ChangesDrawer,HistoryDrawer}.tsx`
- Modify: `src/model/prompts.ts`, `GraphScreen.tsx`, `Header.tsx`, `NodeCard.tsx`
- Test: `packages/web/test/changes.test.ts`, `test/diff.test.ts`, `test/prompts.test.ts`, `test/history.test.tsx`

**Interfaces:**
- Consumes: `unseen` from `api.graph`, `api.history`, `api.docAt`, `api.seen`, `summarizeChanges`-style data from `ChangeRecord`.
- Produces:
  - `highlightedIds(unseen: ChangeRecord[]): Set<string>` — element ids added/updated by others since the user's last seen (removed ids excluded).
  - `diffDocs(before: Doc, after: Doc): { added: Set<string>; removed: Set<string>; changed: Set<string> }` over node and edge ids (changed = any field other than `updatedBy`/`updatedRev` differs).
  - Prompts (exact text; `<branch>` and `<chatId>` substituted):
    - `implementPrompt(branch, chatId)` → `Use Altum: implement the design graph for branch <branch> (chat <chatId>). Call graph_changes first to see my edits, then implement it and report progress with node_set_status.`
    - `reviewPrompt(branch, chatId)` → `Use Altum: I edited the design graph for branch <branch>. Read my changes with graph_get (chat <chatId>) and update your proposal in words and in the graph.`
    - `designPrompt(branch, chatId)` → `Use Altum: design the change for branch <branch> as a graph (chat <chatId>) and explain it in words.`
    - `mapPrompt()` (Task 5).
- Behaviour (spec "Change highlighting", "History", "Copy prompt"):
  - Nodes/edges in `highlightedIds` get the highlight; header shows `N changes` opening `ChangesDrawer`: one row per change (actor, revision, element name, fields, new values truncated to 80 chars), clicking a row selects the element; "Mark seen" calls `api.seen('graph', id, graph.revision)` and clears highlights.
  - `HistoryDrawer`: revision list newest first (rev, actor, time, element count). Selecting a revision loads `api.docAt` and renders the canvas read-only (editing disabled, banner `Viewing revision N — read-only` with "Back to current"); a "Diff" toggle colours elements against current: added green outline, removed red ghost (shown from the old doc), changed amber outline.
  - Copy prompts in the header: "Implement" and "Review my edits" (for the most recently updated chat among `graph.chatIds`; a dropdown when there are several), and `designPrompt` in the no-graph empty state.

- [ ] **Step 1: Failing tests:** `highlightedIds` returns add/update ids, not removes; `diffDocs` detects added node, removed edge, changed description, ignores `updatedRev`-only changes; each prompt string matches exactly; `HistoryDrawer` selecting rev 2 calls `api.docAt('graph', id, 2)` and shows the read-only banner; Mark seen calls `api.seen` with the current revision and clears the `N changes` badge.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(web): change highlighting, history, diff and copy prompts`.

---

### Task 9: Architecture screen

**Files:**
- Create: `packages/web/src/screens/ArchitectureScreen.tsx`, `src/screens/architecture/{RulesEditor,PathsEditor,StylePanel}.tsx`
- Test: `packages/web/test/architecture.test.tsx`, `test/rules-editor.test.tsx`

**Interfaces:**
- Consumes: `api.map`, `api.mapOps`, `api.mapDelete`, `api.mapStyle`, `api.history('architecture', pid)`, `api.projects()` (active graphs), `api.graph` (to compute touched elements), `archAncestors` from core, `mapView`, layout (`architecture` view key), `createMutations({ docType: 'architecture', id: pid })`, `SidePanel`, `ChangesDrawer`/`HistoryDrawer` with `docType: 'architecture'`, `ruleText` from core.
- Produces:
  - `touchedBy(map, graphs: BranchGraph[]): Record<string, string[]>` (in `src/model/canvas.ts`) — map id → branches of active graphs with at least one node whose `archAncestors` include it.
  - `RulesEditor({ rules, mapNodes, onChange })` — list of rules shown with `ruleText`; add/edit/remove of the four types: `may-not-depend-on` (target select of map ids), `may-depend-only-on` (multi-select), `placement` (kind select, pattern, note), `note` (text). Targets are bare map ids.
  - `PathsEditor({ paths, onChange })` — list of glob strings.
  - `StylePanel` — style label + markdown overview, saved via `api.mapStyle` on blur.
- Behaviour (spec "Architecture screen"): the map as nested boxes (layers/modules/containers/systems, externals at the edge); side panel = `SidePanel` restricted to system kinds plus paths and rules editors; each element shows "touched by: feat/orders, feat/x"; same editing (add, re-parent, delete with `mapDelete`, edges), layout, undo, change highlighting (unseen = history after `map.seen.user` by non-user actors, mark seen via `api.seen('architecture', pid, rev)`) and history/diff as the graph screen. Empty map → `No architecture map yet.` + `CopyButton(mapPrompt())`.

- [ ] **Step 1: Failing tests:** `touchedBy` maps `orders` and its ancestor `domain` to `['feat/orders']`; `RulesEditor` adding `may-not-depend-on` with target `infra` calls `onChange` with `[{ type: 'may-not-depend-on', target: 'infra' }]`; editing an element's paths sends one `updateNode { paths }`; deleting an element with children opens the dialog and calls `api.mapDelete` with the chosen `childMode`; empty map shows the copy button.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(web): architecture screen`.

---

### Task 10: End-to-end smoke, build wiring, README

**Files:**
- Create: `packages/web/e2e/smoke.spec.ts`, `packages/web/playwright.config.ts`
- Modify: root `package.json` (`e2e` script), `README.md`, `packages/server/src/http/app.ts` (delete the placeholder-page text only if no longer reachable — keep it as the fallback when `dist` is missing)
- Test: the smoke itself

**Interfaces:**
- Consumes: built daemon + web (`npm run build`), MCP SDK client (as in `packages/server/test/e2e.test.ts`).
- Produces: `npm run e2e` → starts a daemon on a free port with a temp `ALTUM_HOME`, a temp git repo on branch `feat/orders`, runs Playwright (Chromium), stops the daemon.

- [ ] **Step 1: Write the smoke** (spec "Testing": agent ops appear live, a UI edit appears in `graph_changes`): MCP client `chat_start` + `architecture_apply` (one layer) + `graph_create` + `graph_apply` (one class) → browser opens `/` → chat title visible → click its graph indicator → URL is `/project/<pid>/branch/feat%2Forders` and the class node is visible → reload the page → still visible → MCP `graph_apply` adds a second class → it appears without reload → in the browser, rename the first class in the side panel → MCP `graph_changes` (since the agent's last revision) contains `updated node` and the new name.
- [ ] **Step 2: Run** `npm run e2e` → PASS (install the browser once with `npx playwright install chromium`; Playwright is a dev dependency of `@altum/web` only).
- [ ] **Step 3: README:** replace the "Web UI not built yet" status line; add a "Using the web UI" section (home, graph screen, architecture screen, copy prompts, mark seen) and `npm run dev:web` for UI development (Vite on 5173, proxying to the daemon).
- [ ] **Step 4: Full verification:** `npm run build && npx vitest run && npm run e2e`, all green; `npx tsc -p packages/web --noEmit` clean.
- [ ] **Step 5: Commit** `test(web): end-to-end smoke; docs: web UI`.
