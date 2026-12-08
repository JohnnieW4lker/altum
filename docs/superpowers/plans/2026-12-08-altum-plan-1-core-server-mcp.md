# Altum Plan 1 — Core, Daemon, MCP — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local Altum daemon that any MCP client can use to register chats, build and edit a per-repo architecture map and per-branch proposal graphs, track implementation status, and see each other's changes; plus the REST/WebSocket API the web UI (Plan 2) will consume.

**Architecture:** npm workspaces monorepo. `packages/core` is pure TypeScript domain logic (model, validation, op application, per-field conflict detection, derived status, rule checks, outlines) with no I/O. `packages/server` holds the file store under `~/.altum`, a `Workspace` service that serialises writes per document and emits change events, a Fastify HTTP app (REST, WebSocket, stateless MCP Streamable HTTP at `/mcp`), and the `altum` CLI (daemon lifecycle + stdio→HTTP MCP proxy).

**Tech Stack:** Node.js ≥ 22, TypeScript 5 (ESM, `"module": "NodeNext"`), Vitest, Fastify 5 + `@fastify/websocket` + `@fastify/static`, `@modelcontextprotocol/sdk` (latest 1.x), `zod`, `tsx` for dev.

**Spec:** `docs/superpowers/specs/2026-12-08-altum-design.md`

**Roadmap:** Plan 1 (this) → Plan 2: web UI (`packages/web`, React + Vite + `@xyflow/react` + `elkjs`) against the REST/WS API defined in Task 8 → Plan 3 (small): client setup docs polish, Claude Code helper hook/skill.

## Global Constraints

- Node.js ≥ 22; `.nvmrc` contains `22`; `altum` exits with `Altum needs Node.js 22 or newer (found vX). Run: nvm use` on older Node.
- Storage root `~/.altum/`, overridable by env `ALTUM_HOME`. Nothing is ever written inside a project repo.
- Daemon binds `127.0.0.1`, default port `7420`, overridable by `--port` / env `ALTUM_PORT`.
- The daemon process is the only writer of the storage root; writes are atomic (temp file + rename).
- MCP server name `altum`; MCP endpoint `http://127.0.0.1:<port>/mcp` (Streamable HTTP, stateless).
- Errors returned to agents are actionable text (which op, why, what to do), never stack traces.
- Layout changes never bump `revision` and never appear in history or change summaries.
- Rule checks are advisory: they never block a write.
- Vocabularies (exact strings, used everywhere):
  - Node kinds — system level: `system`, `container`, `layer`, `module`, `external`; class level: `class`, `interface`, `abstract-class`, `enum`, `trait`, `function`; `block`.
  - Edge kinds: `depends-on`, `calls`, `implements`, `extends`, `creates`, `publishes`, `subscribes`, `reads`, `writes`.
  - Statuses: `proposed`, `approved`, `in-progress`, `done`, `missing`, `removed`, `existing`.
- Actor strings: `user` or `agent:<client>:<chatId>`.
- References from a branch graph to architecture-map elements use the prefix `arch:` (`arch:billing`).

## Review Focus

1. Agent passes a path inside a subdirectory of a repo, or a path that is not a git repo → subdirectory resolves to repo root; non-repo gets error `"<path> is not inside a git repository. Altum graphs are per git branch; pass a path inside the repo."` (test in Task 6).
2. Agent uses a chat id the daemon doesn't know (typo, or a different `ALTUM_HOME`) → error `"Unknown chat <id>. Call chat_start first and keep the returned chatId."` (test in Task 9).
3. Stale `~/.altum/daemon.json` pointing at a dead pid, or port taken by another program → `altum mcp`/`altum start` detect it: dead pid is replaced; foreign port gives `Port 7420 is in use by another program. Use --port or ALTUM_PORT.` (test in Task 10).
4. Two agents call `graph_create` for the same branch at the same moment → exactly one graph exists; the second gets `"Branch <b> already has graph <id>; use graph_get/graph_apply."` (test in Task 7).
5. Repo in detached-HEAD state (branch resolves to `HEAD`) with no branch passed → error `"Repository is in detached HEAD; pass branch explicitly."` (test in Task 6).

---

## File Structure

```
package.json                      # workspaces, scripts: build, test, dev
.nvmrc                            # 22
tsconfig.base.json
vitest.workspace.ts
packages/core/
  package.json  tsconfig.json
  src/index.ts                    # re-exports
  src/model.ts                    # types + vocab constants
  src/validate.ts                 # structural validation of a document
  src/ops.ts                      # applyOps, invertRecord, docAtRevision
  src/conflicts.ts                # per-field conflict detection vs history
  src/derive.ts                   # derived status/progress, aggregated edges
  src/rules.ts                    # architecture rule violations
  src/outline.ts                  # text outline rendering
  src/changes.ts                  # human summary of change records
  src/transforms.ts               # planDelete, forkGraph, planPromote
  test/*.test.ts
packages/server/
  package.json  tsconfig.json
  src/paths.ts                    # storage layout, ALTUM_HOME
  src/store.ts                    # atomic JSON + jsonl history
  src/git.ts                      # repo root, current branch, branch exists
  src/ids.ts                      # id generation, project slug
  src/mutex.ts                    # per-key async lock
  src/workspace.ts                # Workspace service (all use cases)
  src/events.ts                   # typed event emitter
  src/http/app.ts                 # buildApp(): Fastify instance
  src/http/rest.ts                # REST routes
  src/http/ws.ts                  # /api/events websocket
  src/mcp/server.ts               # createMcpServer(workspace)
  src/mcp/tools.ts                # tool registrations
  src/mcp/prompts.ts              # prompts + server instructions text
  src/daemon.ts                   # startDaemon/readDaemonInfo/ensureDaemon
  src/proxy.ts                    # stdio MCP → HTTP MCP forwarder
  src/cli.ts                      # altum start|stop|status|open|mcp
  test/*.test.ts
README.md                         # install, run, client setup
```

---

### Task 1: Workspace scaffold, model types, document validation

**Files:**
- Create: `package.json`, `.nvmrc`, `tsconfig.base.json`, `vitest.workspace.ts`, `packages/core/package.json`, `packages/core/tsconfig.json`, `packages/core/src/index.ts`, `packages/core/src/model.ts`, `packages/core/src/validate.ts`
- Test: `packages/core/test/validate.test.ts`

**Interfaces:**
- Produces (`packages/core/src/model.ts`, exported from `@altum/core`):

```ts
export const SYSTEM_KINDS = ['system','container','layer','module','external'] as const;
export const CLASS_KINDS = ['class','interface','abstract-class','enum','trait','function'] as const;
export type NodeKind = typeof SYSTEM_KINDS[number] | typeof CLASS_KINDS[number] | 'block';
export const EDGE_KINDS = ['depends-on','calls','implements','extends','creates','publishes','subscribes','reads','writes'] as const;
export type EdgeKind = typeof EDGE_KINDS[number];
export const STATUSES = ['proposed','approved','in-progress','done','missing','removed','existing'] as const;
export type Status = typeof STATUSES[number];
export type Actor = 'user' | `agent:${string}:${string}`;

export type Rule =
  | { type: 'may-not-depend-on'; target: string }          // target = map node id
  | { type: 'may-depend-only-on'; targets: string[] }
  | { type: 'placement'; kind?: NodeKind; pattern: string; note?: string }
  | { type: 'note'; text: string };

export interface Details { responsibilities?: string[]; methods?: { name: string; signature?: string; note?: string }[]; fields?: { name: string; type?: string; note?: string }[] }

export interface GNode {
  id: string; kind: NodeKind; name: string; description: string;
  parentId: string | null;            // node id in same doc, or `arch:<mapId>` (graphs only)
  status: Status; tags: string[];
  details?: Details; codeRef?: string;
  paths?: string[]; rules?: Rule[];   // architecture map only
  createdBy: Actor; updatedBy: Actor; updatedRev: number;
}
export interface GEdge {
  id: string; from: string; to: string;   // endpoints may be `arch:<mapId>` in graphs
  kind: EdgeKind; label?: string; status: Status;
  createdBy: Actor; updatedBy: Actor; updatedRev: number;
}
export type NodeInput = Pick<GNode,'id'|'kind'|'name'> & Partial<Pick<GNode,'description'|'parentId'|'status'|'tags'|'details'|'codeRef'|'paths'|'rules'>>;
export type EdgeInput = Pick<GEdge,'from'|'to'|'kind'> & Partial<Pick<GEdge,'id'|'label'|'status'>>;
export type NodePatch = Partial<Omit<NodeInput,'id'>>;
export type EdgePatch = Partial<Pick<GEdge,'kind'|'label'|'status'>>;

export type Op =
  | { op: 'addNode'; node: NodeInput }
  | { op: 'updateNode'; id: string; set: NodePatch }
  | { op: 'removeNode'; id: string }          // purge; children must already be gone or moved
  | { op: 'addEdge'; edge: EdgeInput }
  | { op: 'updateEdge'; id: string; set: EdgePatch }
  | { op: 'removeEdge'; id: string };

export type DocType = 'graph' | 'architecture';
export interface DocBase {
  id: string; projectId: string; type: DocType; revision: number;
  nodes: Record<string, GNode>; edges: Record<string, GEdge>;
  layout: Record<string /*view*/, Record<string /*nodeId*/, { x: number; y: number; collapsed?: boolean }>>;
  seen: Record<string /*actor*/, number>;
}
export interface ArchitectureMap extends DocBase { type: 'architecture'; style?: { label?: string; overview?: string } }
export interface BranchGraph extends DocBase {
  type: 'graph'; branch: string; baseBranch: string; title: string;
  state: 'active' | 'archived'; forkedFrom?: { graphId: string; revision: number }; chatIds: string[];
}
export type Doc = ArchitectureMap | BranchGraph;

export interface ChangeEntry {           // one element-level change inside a record
  target: 'node' | 'edge'; id: string;
  action: 'add' | 'update' | 'remove';
  fields: string[];                       // changed field names ([] for add/remove)
  before?: GNode | GEdge; after?: GNode | GEdge;
}
export interface ChangeRecord { revision: number; actor: Actor; at: string /*ISO*/; changes: ChangeEntry[] }

export interface Issue { level: 'error' | 'warning'; message: string; opIndex?: number; elementId?: string }
```

- Produces (`validate.ts`): `validateDoc(doc: Doc, archMap?: ArchitectureMap): Issue[]`
  - errors: parent missing (incl. unknown `arch:` ref when `archMap` given), parent cycle, edge endpoint missing, `arch:` ref inside an architecture map, non-system kind inside an architecture map, `paths`/`rules` on a graph node, class-level node with children, unknown kind/edge kind/status.
  - warnings (nesting advice): `system ⊃ container ⊃ layer|module ⊃ module|block|class-level`, blocks may contain blocks and class-level nodes; anything else → warning `"<child kind> '<id>' inside <parent kind> '<pid>' is unusual"`. A graph node whose parent is an `arch:` ref is treated as having the referenced map node's kind as parent kind.

- [ ] **Step 1: Scaffold.** Root `package.json` with `"private": true, "type": "module", "workspaces": ["packages/*"], "engines": {"node": ">=22"}`, scripts `build: "npm run build -ws"`, `test: "vitest run"`. `.nvmrc` = `22`. `tsconfig.base.json` strict, `target: ES2023`, `module/moduleResolution: NodeNext`, `declaration: true`. `packages/core/package.json` name `@altum/core`, `exports` → `./dist/index.js`, types → `./dist/index.d.ts`, build `tsc -p .`. Vitest resolves `@altum/core` to `packages/core/src/index.ts` via alias in `vitest.workspace.ts`. Run `nvm use && npm install -D typescript vitest tsx @types/node`.

- [ ] **Step 2: Write failing tests** in `packages/core/test/validate.test.ts` using a helper `mkGraph(nodes: NodeInput[], edges?: EdgeInput[]): BranchGraph` (defaults: status `proposed`, actor `user`, rev 1; put helper in `packages/core/test/helpers.ts`, reused by later tasks).

```ts
it('accepts a layered graph referencing the map', () => {
  const map = mkMap([{ id: 'domain', kind: 'layer', name: 'Domain' }]);
  const g = mkGraph([{ id: 'order', kind: 'class', name: 'Order', parentId: 'arch:domain' }]);
  expect(validateDoc(g, map).filter(i => i.level === 'error')).toEqual([]);
});
it('rejects unknown arch ref', () => {
  const g = mkGraph([{ id: 'x', kind: 'class', name: 'X', parentId: 'arch:nope' }]);
  expect(validateDoc(g, mkMap([]))[0]).toMatchObject({ level: 'error', elementId: 'x' });
});
it('rejects parent cycle', ...);            // a→b→a  → error mentioning both ids
it('rejects children under a class', ...);  // class with a child → error
it('rejects class kinds and arch refs inside the map', ...);
it('rejects paths/rules on graph nodes', ...);
it('warns on unusual nesting', ...);        // layer inside class-free block → warning, not error
it('rejects edge to missing node', ...);
```

- [ ] **Step 3: Run** `npx vitest run packages/core/test/validate.test.ts` → FAIL (module not found).
- [ ] **Step 4: Implement** `model.ts` (as above) and `validateDoc` in `validate.ts`. Cycle check: walk `parentId` chain per node with a visited set, stopping at `arch:` refs.
- [ ] **Step 5: Run** → PASS. `npx tsc -p packages/core` → no errors.
- [ ] **Step 6: Commit** `feat(core): model types and document validation`.

---

### Task 2: Applying ops, change records, time travel

**Files:**
- Create: `packages/core/src/ops.ts`
- Test: `packages/core/test/ops.test.ts`

**Interfaces:**
- Consumes: Task 1 types, `validateDoc`.
- Produces:
  - `applyOps<D extends Doc>(doc: D, ops: Op[], actor: Actor, opts?: { archMap?: ArchitectureMap; now?: Date }): { doc: D; record: ChangeRecord; warnings: Issue[] }` — pure (returns a new doc); bumps `revision` by exactly 1; fills defaults (`description: ''`, `status: 'proposed'`, `tags: []`, `parentId: null`, edge id `e_<from>__<kind>__<to>` when omitted, de-duplicated with `_2`, `_3`…); sets `createdBy/updatedBy/updatedRev`. Ops may reference elements added earlier in the same batch. Throws `OpError` (exported class: `message`, `opIndex`, `issues: Issue[]`) when an op targets a missing element, adds a duplicate id, removes a node that still has children or edges, or when `validateDoc` on the result yields errors. An update that changes no field is dropped from the record; a batch with no effective changes throws `OpError('No changes')`.
  - `invertRecord(record: ChangeRecord): Op[]` — ops that undo the record (used for UI undo and time travel).
  - `docAtRevision<D extends Doc>(doc: D, history: ChangeRecord[], revision: number): D` — applies inverses of records with `revision > target` newest-first; result `revision === target`. Inverse application bypasses validation and provenance (restores `before` snapshots verbatim).

- [ ] **Step 1: Failing tests:**

```ts
it('adds node with defaults and bumps revision', () => {
  const { doc, record } = applyOps(mkGraph([]), [{ op: 'addNode', node: { id: 'a', kind: 'class', name: 'A' } }], 'agent:codex:c_1');
  expect(doc.revision).toBe(2);
  expect(doc.nodes.a).toMatchObject({ status: 'proposed', description: '', createdBy: 'agent:codex:c_1', updatedRev: 2 });
  expect(record.changes).toEqual([expect.objectContaining({ target: 'node', id: 'a', action: 'add' })]);
});
it('records changed field names on update', ...);          // set {description, status} → fields ['description','status'] sorted
it('allows edge to node added earlier in same batch', ...);
it('generates deterministic edge ids', ...);               // 'e_a__calls__b', second identical → 'e_a__calls__b_2'
it('throws OpError with opIndex on missing target', ...);  // updateNode 'zzz' at index 1 → opIndex 1
it('refuses removing node with children or edges', ...);
it('throws No changes for no-op batch', ...);
it('is pure', ...);                                        // input doc deep-equal before/after
it('invert undoes a record', ...);                         // applyOps then applyOps(invertRecord) → nodes/edges equal original
it('docAtRevision reconstructs past state', ...);          // 3 batches; at rev 2 equals snapshot after first batch
```

- [ ] **Step 2: Run** `npx vitest run packages/core/test/ops.test.ts` → FAIL.
- [ ] **Step 3: Implement** in `ops.ts` using `structuredClone`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(core): op application, change records, time travel`.

---

### Task 3: Per-field conflict detection

**Files:**
- Create: `packages/core/src/conflicts.ts`
- Test: `packages/core/test/conflicts.test.ts`

**Interfaces:**
- Consumes: `Op`, `ChangeRecord`.
- Produces: `findConflicts(ops: Op[], since: ChangeRecord[]): Conflict[]` where `export interface Conflict { opIndex: number; elementId: string; fields: string[]; reason: string }`. `since` = records with `revision > baseRevision`. Rules:
  - `updateNode/updateEdge` with keys K conflicts iff the element was removed since, or any change since touched a field in K.
  - `removeNode/removeEdge` conflicts iff the element had any change since.
  - `addNode/addEdge` conflicts iff an element with the same id was added since.
  - An op whose element (or an edge endpoint / parent referenced by it) was removed since conflicts with reason `"<id> was removed by <actor> at revision <n>"`.
  - Actor of `since` records does not matter (own earlier writes on a stale base also count).

- [ ] **Step 1: Failing tests:**

```ts
it('no conflict for different fields of same node', () => {
  const since = [rec(5, 'user', [upd('order', ['description'])])];
  expect(findConflicts([{ op: 'updateNode', id: 'order', set: { status: 'done' } }], since)).toEqual([]);
});
it('conflict for same field', ...);                     // both touch status → fields ['status']
it('remove conflicts with any change', ...);
it('update conflicts with removal', ...);               // reason contains 'was removed by user at revision 5'
it('add edge to removed endpoint conflicts', ...);
it('add with duplicate id conflicts', ...);
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(core): per-field conflict detection`.

---

### Task 4: Derived status, aggregated edges, rule violations

**Files:**
- Create: `packages/core/src/derive.ts`, `packages/core/src/rules.ts`
- Test: `packages/core/test/derive.test.ts`, `packages/core/test/rules.test.ts`

**Interfaces:**
- Produces (`derive.ts`):
  - `childrenOf(doc: Doc, parentId: string | null): GNode[]`
  - `effectiveStatus(doc: Doc, nodeId: string): Status` — a node without children returns its own status. A `block` or system-level node with children derives it from its descendant leaves, ignoring `removed`: all in {`done`,`existing`} → `done`; any `missing` → `missing`; any `in-progress` or `done` → `in-progress`; all `approved` → `approved`; else `proposed`.
  - `progress(doc: Doc, rootId?: string): { done: number; total: number }` — counts class-level and childless `block` leaves under root (whole doc when omitted), excluding `existing` and `removed`; `done` counts status `done`.
  - `aggregateEdges(doc: BranchGraph, visible: (n: GNode) => boolean): { from: string; to: string; count: number; kinds: EdgeKind[] }[]` — maps each endpoint to its nearest ancestor (itself included) for which `visible` is true, or to its `arch:` ref; drops self-loops; groups by `(from,to)`.
- Produces (`rules.ts`):
  - `archAncestors(graph: BranchGraph, map: ArchitectureMap, id: string): string[]` — map node ids enclosing a graph node or `arch:` ref, nearest first.
  - `ruleViolations(graph: BranchGraph, map: ArchitectureMap): Violation[]`, `export interface Violation { edgeId: string; ruleOwner: string; rule: Rule; message: string }`. For each edge (excluding status `removed`) with A = ancestors(from), B = ancestors(to): for each rule on each X ∈ A: `may-not-depend-on T` violates if T ∈ B; `may-depend-only-on Ts` violates unless X ∈ B or B ∩ Ts ≠ ∅ (edges to elements outside the map entirely, e.g. no arch ancestors, are exempt). `placement`/`note` rules never produce violations. Message: `"<from> → <to> breaks rule on <X>: <X> may not depend on <T>"` (resp. `may depend only on <Ts joined>`).

- [ ] **Step 1: Failing tests** (`derive.test.ts`): block with children [done, in-progress] → `in-progress`; [done, existing] → `done`; any missing → `missing`; removed children ignored; `progress` excludes existing; aggregate two class→class edges across modules into `{from:'arch:billing',to:'arch:orders',count:2}` when only system-level is visible; self-loop dropped. (`rules.test.ts`): map `domain` with rule `may-not-depend-on infrastructure`, edge `order(domain)→doctrineRepo(infrastructure)` → 1 violation with that message; `may-depend-only-on ['shared']` from `billing` to `orders` → violation, to `shared` → none, within `billing` → none; removed edge ignored.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(core): derived status, aggregated edges, rule checks`.

---

### Task 5: Outline text, change summaries, delete/fork/promote transforms

**Files:**
- Create: `packages/core/src/outline.ts`, `packages/core/src/changes.ts`, `packages/core/src/transforms.ts`
- Test: `packages/core/test/outline.test.ts`, `packages/core/test/changes.test.ts`, `packages/core/test/transforms.test.ts`

**Interfaces:**
- Produces:
  - `renderOutline(opts: { map?: ArchitectureMap; graph?: BranchGraph; violations?: Violation[] }): string` — indented tree (2 spaces per level). Line format: `<kind> <name> [<id>] (<effectiveStatus>)` plus ` — <first line of description, max 80 chars>`; map nodes also list `paths: a, b` and each rule on an indented line `rule: <human text>`. With both map and graph: map is the skeleton, graph nodes appear under their `arch:` parents; map nodes with no graph content below them are collapsed to one line suffixed ` …`. Edges listed after the tree under `Edges:` as `<from> -<kind>-> <to> (<status>)`, violations under `Rule violations:`. Header line: `Branch <branch> · rev <n> · <done>/<total> done` for graphs, `Architecture · rev <n> · <style.label>` for maps.
  - `summarizeChanges(records: ChangeRecord[], doc: Doc): string` — one line per entry, e.g. `rev 7 user: updated node order (description, status)`, `rev 8 agent:codex:c_1: added edge e_a__calls__b`; returns `No changes.` for empty input.
  - `planDelete(doc: Doc, ids: string[], childMode: 'cascade' | 'reparent'): Op[]` — per element: status `proposed` → purge (remove edges touching it first, then node); any other status → `updateNode/updateEdge set { status: 'removed' }`. For a node with children: `cascade` applies the same rule to every descendant (deepest first); `reparent` emits `updateNode set { parentId: <deleted node's parent> }` for direct children before the delete. Edges whose endpoint is purged are purged.
  - `forkGraph(src: BranchGraph, target: { id: string; branch: string; baseBranch: string; title: string; chatId: string }): BranchGraph` — copies nodes/edges/layout; `done|existing` → `existing`; drops `removed` (and edges touching dropped nodes); others keep status; `revision: 1`, empty `seen`, `forkedFrom: { graphId: src.id, revision: src.revision }`, `chatIds: [chatId]`, `state: 'active'`.
  - `planPromote(graph: BranchGraph, map: ArchitectureMap, nodeIds: string[]): { mapOps: Op[]; graphOps: Op[] }` — every promoted node must be system-level, else throw `Error("<id> is <kind>; only system-level nodes can be promoted")`; promoted node id clashing with a map id → throw `Error("Architecture map already has <id>")`. `mapOps` add the nodes (parent `arch:X` → `X`; parent among promoted → same id). `graphOps`: re-parent graph children to `arch:<id>`, re-create edges touching promoted nodes with `arch:<id>` endpoints (remove old, add new with same kind/label/status), then remove promoted nodes (deepest first).

- [ ] **Step 1: Failing tests:**
  - outline snapshot test (`toMatchInlineSnapshot`) for a 2-layer map + graph with one block containing two classes, one rule, one violation.
  - `summarizeChanges` lines for add/update/remove, `No changes.`, and a map record with empty `changes` → `rev <n> <actor>: updated architecture style`.
  - `planDelete`: proposed class → `[removeEdge…, removeNode]`; done class → `updateNode status removed`; container `cascade` vs `reparent` produce expected op lists; ops apply cleanly with `applyOps`.
  - `forkGraph`: done→existing, removed dropped with its edges, revision 1, forkedFrom set.
  - `planPromote`: proposed module `invoicing` under `arch:domain` with a class child → map gains `invoicing` parent `domain`; class parent becomes `arch:invoicing`; promoting a class throws; id clash throws; both op lists apply cleanly.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement**; export everything from `index.ts`. **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(core): outlines, change summaries, delete/fork/promote`.

---

### Task 6: Storage, ids, git helpers

**Files:**
- Create: `packages/server/package.json` (name `@altum/server`, `bin: { "altum": "./dist/cli.js" }`, deps `@altum/core: "*"`), `packages/server/tsconfig.json`, `src/paths.ts`, `src/store.ts`, `src/ids.ts`, `src/git.ts`, `src/mutex.ts`
- Test: `packages/server/test/store.test.ts`, `packages/server/test/git.test.ts`, `packages/server/test/mutex.test.ts`

**Interfaces:**
- Produces:
  - `paths.ts`: `altumHome(): string` (`process.env.ALTUM_HOME ?? ~/.altum`); `projectDir(slug)`, `archDir(slug)`, `graphDir(slug, graphId)`, `chatFile(slug, chatId)`, `daemonFile()` per spec Storage layout.
  - `store.ts`:
    - `readJson<T>(file: string): Promise<T | undefined>` (undefined if missing; throws `CorruptFileError(file)` on bad JSON)
    - `writeJsonAtomic(file: string, value: unknown): Promise<void>` (mkdir -p, write `<file>.<pid>.tmp`, rename)
    - `appendHistory(file: string, rec: ChangeRecord): Promise<void>`; `readHistory(file: string, sinceRevision?: number): Promise<ChangeRecord[]>` (skips a truncated last line)
    - `listJson<T>(dir: string): Promise<T[]>`
  - `ids.ts`: `newChatId(): string` (`c_` + 6 lowercase base36), `newGraphId(): string` (`g_` + 8), `projectSlug(repoRoot: string): string` (`<basename lowercased, non-alnum→->-<first 6 hex of sha1(repoRoot)>`).
  - `git.ts`:
    - `resolveRepo(path: string): Promise<{ root: string; branch: string | null }>` — `git -C <path> rev-parse --show-toplevel` and `git -C <root> rev-parse --abbrev-ref HEAD` (`HEAD` → `null`). Non-repo → throws `UserError` with the Review Focus #1 message.
    - `branchExists(root: string, branch: string): Promise<boolean>` (`git show-ref --verify --quiet refs/heads/<branch>`).
    - Uses `execFile` (no shell).
  - `UserError` class (in `src/errors.ts`, create it here): errors whose message is safe to show to agents/users verbatim.
  - `mutex.ts`: `class KeyedMutex { run<T>(key: string, fn: () => Promise<T>): Promise<T> }` — serialises per key.

- [ ] **Step 1: Failing tests:** atomic write leaves no `.tmp` and survives concurrent writers (last write wins, file always valid JSON); `readHistory` with a half-written last line returns complete records only; `readJson` on corrupt file throws `CorruptFileError`; `projectSlug('/Users/x/Projects/Shop.Vilgain')` matches `/^shop-vilgain-[0-9a-f]{6}$/`; git tests create a temp repo (`git init`, commit, `git checkout -b feat/x`) and assert subdirectory → root + `feat/x`, detached HEAD → `branch: null`, non-repo temp dir → `UserError` with message `"<path> is not inside a git repository. Altum graphs are per git branch; pass a path inside the repo."`, `branchExists` true/false; mutex: two `run` on same key never overlap, different keys do.
- [ ] **Step 2: Run** `npx vitest run packages/server/test` → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(server): file store, ids, git helpers, keyed mutex`.

---

### Task 7: Workspace service

**Files:**
- Create: `packages/server/src/workspace.ts`, `packages/server/src/events.ts`
- Test: `packages/server/test/workspace.test.ts`

**Interfaces:**
- Consumes: everything from `@altum/core`; Task 6 modules.
- Produces:

```ts
export interface Project { id: string /*slug*/; name: string; root: string; createdAt: string }
export interface Chat { id: string; projectId: string; branch: string; title: string; client: string; externalId?: string; summary?: string; createdAt: string; updatedAt: string }
export interface WriteResult { revision: number; warnings: Issue[]; violations: Violation[] }
export type AltumEvent =
  | { type: 'doc.changed'; projectId: string; docType: DocType; docId: string; revision: number; actor: Actor }
  | { type: 'doc.layout'; projectId: string; docType: DocType; docId: string }
  | { type: 'chat.changed'; projectId: string; chatId: string };

export class Workspace {
  constructor(opts?: { home?: string });
  readonly events: TypedEmitter<AltumEvent>;            // events.ts: on(fn) → unsubscribe, emit(e)
  // projects
  ensureProject(path: string): Promise<{ project: Project; branch: string | null }>;
  listProjects(): Promise<(Project & { hasMap: boolean; graphs: { id: string; branch: string; state: string; progress: { done: number; total: number }; branchExists: boolean }[] })[]>;
  // chats
  startChat(i: { path: string; branch?: string; title: string; client: string; externalId?: string; summary?: string }): Promise<{ chat: Chat; hasArchitectureMap: boolean; graphId: string | null }>;
  getChat(chatId: string): Promise<Chat>;                // UserError "Unknown chat <id>. Call chat_start first and keep the returned chatId."
  updateChat(chatId: string, set: { title?: string; summary?: string; branch?: string }): Promise<Chat>;
  listChats(projectId?: string): Promise<(Chat & { graphId: string | null })[]>;  // newest updatedAt first
  // architecture map (created empty on first get/apply)
  getMap(projectId: string, actor?: Actor): Promise<ArchitectureMap>;   // records seen[actor]
  applyMap(projectId: string, actor: Actor, baseRevision: number, ops: Op[]): Promise<WriteResult>;
  setMapStyle(projectId: string, actor: Actor, style: { label?: string; overview?: string }): Promise<void>;  // stored in map.json; bumps revision with a record whose changes = [] (see Self-review notes)
  // graphs
  graphForChat(chatId: string): Promise<BranchGraph | null>;           // active graph of chat's (project, branch)
  createGraph(chatId: string, i: { title: string; baseBranch?: string; forkFromGraphId?: string }): Promise<BranchGraph>;
  getGraph(graphId: string, actor?: Actor): Promise<{ graph: BranchGraph; map: ArchitectureMap; violations: Violation[]; unseen: ChangeRecord[] }>; // unseen = records by other actors since seen[actor]; then updates seen[actor]
  applyGraph(graphId: string, actor: Actor, baseRevision: number, ops: Op[]): Promise<WriteResult>;
  deleteInGraph(graphId: string, actor: Actor, baseRevision: number, ids: string[], childMode: 'cascade' | 'reparent'): Promise<WriteResult>;
  promote(graphId: string, actor: Actor, nodeIds: string[]): Promise<{ graph: WriteResult; map: WriteResult }>;
  setGraphState(graphId: string, state: 'active' | 'archived'): Promise<void>;
  attachGraph(graphId: string, branch: string): Promise<void>;
  history(docType: DocType, docId: string, sinceRevision?: number): Promise<ChangeRecord[]>;
  docAt(docType: DocType, docId: string, revision: number): Promise<Doc>;
  setLayout(docType: DocType, docId: string, view: string, positions: DocBase['layout'][string]): Promise<void>; // merges, no revision bump, emits doc.layout
  markSeen(docType: DocType, docId: string, actor: Actor, revision: number): Promise<void>;
}
```

  (For maps `docId` = project id.) Behaviour pinned here:
  - Every write runs inside `KeyedMutex.run(docId)`: load doc + history since `baseRevision`; if `baseRevision > doc.revision` → `UserError("baseRevision <b> is ahead of current revision <r>")`; `findConflicts`; any conflict → `UserError` listing each conflict (`op #<i> <elementId> [<fields>]: <reason>`) plus `"Current revision is <r>. Re-read with graph_get/graph_changes and retry."`; else `applyOps` (graphs get `archMap`), write `graph.json`/`map.json` atomically, append history, emit `doc.changed`, return violations (graphs only).
  - `OpError` from core is rethrown as `UserError` with `op #<opIndex>: <message>` lines.
  - `createGraph` inside `KeyedMutex.run('branch:'+projectId+':'+branch)`: if an active graph exists for that branch → `UserError("Branch <b> already has graph <id>; use graph_get/graph_apply.")`. `baseBranch` default: `master` if `branchExists(root,'master')`, else `main`. Adds chat id to `chatIds`.
  - `applyGraph` adds the acting chat id (parsed from actor) to `chatIds` when missing (does not bump revision for that alone).
  - `startChat`: branch = given or from `resolveRepo`; `null` → `UserError("Repository is in detached HEAD; pass branch explicitly.")`.
  - A corrupt graph file makes only that graph fail with `UserError("Graph <id> file is corrupt (<file>); other graphs still work.")`.

- [ ] **Step 1: Failing tests** (temp `home`, temp git repo fixture shared in `test/fixtures.ts`):
  - start chat in subdir → chat.branch = current branch, project slug from root;
  - `getChat('c_nope')` → exact unknown-chat message;
  - concurrent `createGraph` ×2 on same branch (`Promise.allSettled`) → one fulfilled, one rejected with exact message, one graph on disk;
  - second chat on same branch → `startChat` returns same `graphId`;
  - stale write, different field → applied, revision +1; stale write, same field → rejected, message contains `op #0 order [status]` and `Current revision is`;
  - `getGraph` as agent after user edits → `unseen` has user's records; calling again → `unseen` empty;
  - violation returned from `applyGraph` when map has `may-not-depend-on`;
  - `setLayout` does not change revision or history length;
  - `deleteInGraph` on done node → status removed; on proposed → gone;
  - `promote` moves module into map and re-parents children (both revisions bumped);
  - events: `doc.changed` emitted once per successful write with correct revision;
  - detached HEAD repo with no branch → exact message.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(server): workspace service`.

---

### Task 8: HTTP app — REST, WebSocket, health, static

**Files:**
- Create: `packages/server/src/http/app.ts`, `src/http/rest.ts`, `src/http/ws.ts`
- Test: `packages/server/test/rest.test.ts`

**Interfaces:**
- Consumes: `Workspace`.
- Produces: `buildApp(ws: Workspace, opts?: { webDist?: string; logger?: boolean }): Promise<FastifyInstance>` (does not listen). Routes (JSON; `UserError` → 400 `{ error: message }`; unknown ids → 404 `{ error }`; other errors → 500 `{ error: 'Internal error' }` with log):

| Method | Path | Body / query | Returns |
|---|---|---|---|
| GET | `/api/health` | | `{ ok: true, name: 'altum', version, pid }` |
| GET | `/api/projects` | | `listProjects()` |
| GET | `/api/chats` | `?project=` | `listChats()` |
| GET | `/api/projects/:pid/architecture` | | `ArchitectureMap` |
| POST | `/api/projects/:pid/architecture/ops` | `{ baseRevision, ops }` | `WriteResult` |
| PUT | `/api/projects/:pid/architecture/style` | `{ label?, overview? }` | `{}` |
| GET | `/api/graphs/:gid` | | `{ graph, map, violations }` (actor `user`, updates seen) |
| POST | `/api/graphs/:gid/ops` | `{ baseRevision, ops }` | `WriteResult` |
| POST | `/api/graphs/:gid/delete` | `{ baseRevision, ids, childMode }` | `WriteResult` |
| POST | `/api/graphs/:gid/promote` | `{ nodeIds }` | `{ graph, map }` |
| POST | `/api/graphs/:gid/state` | `{ state }` | `{}` |
| GET | `/api/:docType(graph\|architecture)/:id/history` | `?since=` | `ChangeRecord[]` |
| GET | `/api/:docType/:id/at/:rev` | | `Doc` |
| PUT | `/api/:docType/:id/layout/:view` | positions | `{}` |
| POST | `/api/:docType/:id/seen` | `{ revision }` | `{}` (actor `user`) |
| GET (ws) | `/api/events` | | streams `AltumEvent` JSON messages |

  REST writes always use actor `user`. Request bodies validated with zod schemas mirroring `Op` (shared `opSchema` exported from `src/http/schemas.ts`, reused by MCP in Task 9 — create it here). If `webDist` exists it is served at `/` with SPA fallback to `index.html`; otherwise `GET /` returns a plain HTML page `Altum daemon running. Web UI not built yet (Plan 2).`.

- [ ] **Step 1: Failing tests** via `app.inject` and a real listen on port 0 for websocket (`ws` client): health shape; create chat via workspace then `POST /api/graphs/:gid/ops` → 200 + revision; bad op body → 400 with zod message; stale same-field write → 400 with conflict text; websocket receives `doc.changed` after a POST; layout PUT → `doc.layout` event, revision unchanged; `GET /` without webDist → contains `Web UI not built yet`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (`npm i -w @altum/server fastify @fastify/websocket @fastify/static zod`). **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(server): REST and websocket API`.

---

### Task 9: MCP server — tools, prompts, instructions

**Files:**
- Create: `packages/server/src/mcp/server.ts`, `src/mcp/tools.ts`, `src/mcp/prompts.ts`; Modify: `src/http/app.ts` (mount `/mcp`)
- Test: `packages/server/test/mcp.test.ts`

**Interfaces:**
- Consumes: `Workspace`, `opSchema`.
- Produces: `createMcpServer(ws: Workspace): McpServer` (from `@modelcontextprotocol/sdk/server/mcp.js`, name `altum`, version from package.json, `instructions` = `SERVER_INSTRUCTIONS` from `prompts.ts`). Mounted in `buildApp` as stateless Streamable HTTP: per POST `/mcp` request create server + `StreamableHTTPServerTransport({ sessionIdGenerator: undefined })`, `handleRequest(req.raw, reply.raw, req.body)`; GET/DELETE `/mcp` → 405.
- Tools (all results are text content; JSON payloads pretty-printed compactly; every tool that takes `chatId` resolves actor `agent:<chat.client>:<chatId>`; `UserError` → `isError: true` with message):

| Tool | Input | Output text |
|---|---|---|
| `chat_start` | `projectPath, branch?, title, client, externalId?, summary?` | JSON `{ chatId, branch, hasArchitectureMap, graphId }` + guidance line: map missing → `"No architecture map yet: run the altum_map_architecture workflow (architecture_get / architecture_apply) before designing."` |
| `chat_get` / `chat_list` / `chat_update` | per Workspace | JSON |
| `architecture_get` | `chatId` or `projectPath`, `format?: 'json'\|'outline'` (default `outline`) | outline (rev in header) or JSON |
| `architecture_apply` | `chatId` or `projectPath`, `baseRevision`, `ops` | `revision`, warnings |
| `architecture_set_style` | `chatId` or `projectPath`, `label?`, `overview?` | ok |
| `architecture_changes` | `chatId` or `projectPath`, `sinceRevision` | `summarizeChanges` |
| `graph_create` | `chatId, title, baseBranch?, forkFromGraphId?` | JSON `{ graphId, revision }` |
| `graph_get` | `chatId, format?: 'json'\|'outline'` (default `outline`), `rootNodeId?` | unseen note first if any: `"⚠ <n> change(s) by others since your last read:\n<summarizeChanges>"`, then outline/JSON (subtree when `rootNodeId`), then violations |
| `graph_changes` | `chatId, sinceRevision` | `summarizeChanges` |
| `graph_apply` | `chatId, baseRevision, ops` | `revision`, warnings, violations |
| `graph_delete` | `chatId, baseRevision, ids, childMode` | `revision` |
| `node_set_status` | `chatId, nodeIds, status, codeRef?, note?` | `revision` — builds `updateNode` ops (note appended to description as `\n\n_Agent note:_ <note>`), uses current revision as base |
| `expand_block` | `chatId, baseRevision, blockId, children: NodeInput[], edges?: EdgeInput[]` | `revision` — children get `parentId: blockId`; error if `blockId` is not a `block` |
| `graph_promote` | `chatId, nodeIds` | revisions |
| `graph_archive` / `graph_attach` | `chatId` / `chatId, branch` | ok |
| `graph_render_text` | `chatId` | full outline (map frame + graph) |

  Every tool without a graph for the chat's branch (where one is needed) → `"No graph for branch <b> yet. Call graph_create."`.
- Prompts (`prompts.ts`, registered with `server.registerPrompt`; text is exact copy below, kept terse):
  - `SERVER_INSTRUCTIONS`:
    ```
    Altum holds a visual architecture model the user reviews in a browser (http://127.0.0.1:7420).
    1. Call chat_start once per conversation (projectPath = repo path, client = your tool name); keep chatId.
    2. If the repo has no architecture map, build one (prompt altum_map_architecture): layers/domains/modules with paths and rules, no classes.
    3. Design only what this branch changes (prompt altum_design): place every element into the map (parentId "arch:<id>"), blocks for unclear parts, classes where clear, "existing" nodes only where the change touches them.
    4. Before implementing and after any pause, call graph_get/graph_changes: the user edits the graph directly; follow their edits.
    5. While implementing (prompt altum_implement) set status in-progress/done/missing with codeRef; expand blocks into real classes; if the design must change, update the graph and tell the user.
    ```
  - `altum_map_architecture`, `altum_design`, `altum_implement` (args: `chatId`) — expand the corresponding spec bullets ("Prompts" in spec MCP surface) into numbered steps; `altum_implement` starts with "Call graph_changes since your last revision and graph_get; list the user's edits back to them before coding."

- [ ] **Step 1: Failing tests** using SDK `Client` + `StreamableHTTPClientTransport` against `buildApp` listening on port 0 with temp home + temp repo:
  - `listTools` contains all tool names above; `getInstructions()` starts with `Altum holds a visual architecture model`;
  - full flow: `chat_start` → hint about missing map → `architecture_apply` (layers `domain`, `infrastructure`, rule) → `graph_create` → `graph_apply` (block + class under `arch:domain`, edge to class under `arch:infrastructure`) → result text contains `breaks rule on domain`;
  - user edits via `workspace.applyGraph(…, 'user', …)` → next `graph_get` text starts with `⚠ 1 change(s) by others`;
  - `node_set_status` done with codeRef → outline shows `(done)` and progress `1/…`;
  - `expand_block` on a class → isError with message;
  - unknown chatId → isError with exact Review Focus #2 message;
  - tool call before `graph_create` → `No graph for branch`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (`npm i -w @altum/server @modelcontextprotocol/sdk`). **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(server): MCP tools, prompts and instructions`.

---

### Task 10: Daemon lifecycle, CLI, stdio proxy

**Files:**
- Create: `packages/server/src/daemon.ts`, `src/proxy.ts`, `src/cli.ts`
- Test: `packages/server/test/daemon.test.ts`, `packages/server/test/proxy.test.ts`

**Interfaces:**
- Consumes: `buildApp`, `Workspace`, `daemonFile()`.
- Produces:
  - `startDaemon(opts: { port: number; home?: string; webDist?: string }): Promise<{ close(): Promise<void>; port: number }>` — listens on `127.0.0.1`; writes `daemon.json` `{ pid, port, version, startedAt }`; removes it on close/SIGTERM/SIGINT. If port in use: probe `GET /api/health`; `name === 'altum'` → throw `UserError("Altum is already running on port <p> (pid <pid>).")`; otherwise throw `UserError("Port <p> is in use by another program. Use --port or ALTUM_PORT.")`.
  - `readDaemonInfo(): Promise<{ pid: number; port: number; alive: boolean } | undefined>` — `alive` = `process.kill(pid, 0)` succeeds **and** health responds with `name: 'altum'`; dead → deletes stale file, returns undefined.
  - `ensureDaemon(opts: { port: number }): Promise<{ port: number }>` — returns running daemon, else spawns `process.execPath <cli.js> start --port <p>` detached (`stdio: 'ignore'`, `unref()`), polls health every 100 ms up to 5 s; timeout → `UserError("Could not start Altum daemon. Run: altum start")`.
  - `runStdioProxy(target: URL): Promise<void>` — SDK `Client` over `StreamableHTTPClientTransport(target)`; low-level `Server` over `StdioServerTransport` with `instructions` = remote's `getInstructions()`, capabilities `{ tools: {}, prompts: {} }`; forwards `tools/list`, `tools/call`, `prompts/list`, `prompts/get` to the client. Remote unreachable mid-session → retry `ensureDaemon` once, then return MCP error `"Altum daemon unreachable. Run: altum start"`.
  - `cli.ts` (shebang `#!/usr/bin/env node`): Node version check first (Global Constraints message). Commands: `start [--port] [--detach]` (detach = `ensureDaemon` then print URL), `stop` (SIGTERM pid from daemon.json; "Altum is not running" if none), `status` (`running on http://127.0.0.1:<p> (pid <pid>)` / `not running`), `open` (`ensureDaemon` then `open <url>` on macOS, `xdg-open` elsewhere), `mcp` (`ensureDaemon` then `runStdioProxy`). Use `node:util` `parseArgs`. `webDist` resolved as `../../web/dist` relative to `cli.js` when present.

- [ ] **Step 1: Failing tests:**
  - start on port 0 → `daemon.json` written with pid/port; close → file removed;
  - stale `daemon.json` with pid `999999` → `readDaemonInfo()` undefined and file deleted;
  - occupy a port with a plain `http.createServer` → `startDaemon` rejects with exact foreign-port message; second `startDaemon` on same port as a running Altum → already-running message;
  - proxy: spawn `tsx src/cli.ts mcp` with env `ALTUM_HOME=<tmp>`, `ALTUM_PORT=<free port>` via SDK `StdioClientTransport`; `listTools` returns `chat_start`; `daemon.json` now exists (auto-started); kill daemon afterwards.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Build check:** `npm run build && node packages/server/dist/cli.js status` → `not running`.
- [ ] **Step 6: Commit** `feat(server): daemon lifecycle, CLI, stdio MCP proxy`.

---

### Task 11: README, client setup, end-to-end smoke

**Files:**
- Modify: `README.md`
- Create: `docs/clients/claude-code-session-hook.md`
- Test: `packages/server/test/e2e.test.ts`

**Interfaces:**
- Consumes: CLI, MCP tools.

- [ ] **Step 1: Failing e2e test** (`e2e.test.ts`): temp home + temp repo with branch `feat/invoices`; start daemon on free port; two MCP HTTP clients (`client: 'claude-code'` and `client: 'codex'`) start chats on the same branch → same `graphId`; client A maps architecture and creates graph; client B `graph_apply` adds a class; client A `graph_get` shows `⚠ 1 change(s) by others` naming `agent:codex:<chatB>`; REST user edit (description) concurrent with A's stale `node_set_status` → both applied; `graph_render_text` contains both; history has 4+ records; `~/.altum` tree matches spec layout and **the temp repo has no new untracked files** (`git status --porcelain` empty).
- [ ] **Step 2: Run** → FAIL only if something above is missing; fix in the owning module. Then PASS.
- [ ] **Step 3: README** sections: what Altum is (2 lines), requirements (Node 22, `nvm use`), install (`npm install && npm run build && npm link -w @altum/server`), run (`altum start --detach`, `altum open`, `altum status`, `altum stop`), connect clients:
  - Claude Code HTTP: `claude mcp add --transport http altum http://127.0.0.1:7420/mcp`
  - Claude Code / any stdio client: command `altum`, args `["mcp"]`
  - Codex (`~/.codex/config.toml`): `[mcp_servers.altum]` `command = "altum"` `args = ["mcp"]`
  - Cursor (`~/.cursor/mcp.json`): `{ "mcpServers": { "altum": { "url": "http://127.0.0.1:7420/mcp" } } }`
  - Usage: "Tell the agent: *use altum*." Data location and `ALTUM_HOME`.
- [ ] **Step 4: Claude Code helper doc** `docs/clients/claude-code-session-hook.md`: a `SessionStart` hook snippet for `~/.claude/settings.json` that echoes `Altum: your Claude Code session id is $CLAUDE_SESSION_ID; pass it as externalId to chat_start.` — mark as optional; verify the env/hook-input field name against current Claude Code hook docs when writing (hook input JSON provides `session_id`; use `jq -r .session_id`).
- [ ] **Step 5: Run full suite** `npm test` → all PASS; `npm run build` → no errors.
- [ ] **Step 6: Commit** `docs: README and client setup; test: end-to-end smoke`.

---

## Self-review notes

- Spec coverage: architecture map (Tasks 1,5,7,9), branch graphs + chats sharing (7,9,11), blocks + expansion (1,4,9), status + progress (4,9), revisions/change awareness/seen (2,3,7,9), per-field atomic concurrency (3,7), deletion semantics (5,7), fork (5,7), promote (5,7,9), rule checks (4,7,9), storage layout outside repo (6,11), daemon + proxy + CLI (10), REST/WS for UI (8), prompts/instructions (9), client setup (11). **Deferred to Plan 2:** all web UI screens. Not in v1 per spec: code scanning, UI→agent push, transcripts.
- `setMapStyle` revision handling: style changes bump revision with an empty `changes` list and `summarizeChanges` prints `rev <n> <actor>: updated architecture style` for records with no changes on a map (add that case to Task 5's `summarizeChanges` test).
