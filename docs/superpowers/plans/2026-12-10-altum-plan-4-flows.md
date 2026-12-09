# Flows Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show and design each branch's flows (numbered, labelled step arrows between classes, with forks) on the unified canvas instead of class relations, with main classes visually distinct from helpers.

**Architecture:** A flow step is an edge of new kind `flow` carrying `flow` (name), `after` (previous step id) and `when` (fork condition). Core computes step numbers (`flowSteps`). The web view model switches to flow mode when a graph has steps: arrows = steps (coloured per flow), main/helper roles on nodes, dotted helper lines derived from relation edges. Editing and MCP reuse the existing op pipeline.

**Tech Stack:** TypeScript monorepo — packages/core, packages/server (Fastify, MCP, zod), packages/web (React 19, @xyflow/react 12, elkjs). Vitest (run from repo root), Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-12-10-flows-design.md` (builds on `2026-12-09-unified-canvas-design.md` and `2026-12-08-altum-design.md`).

## Global Constraints

- `EDGE_KINDS` gains `'flow'`. Fields `flow`, `after`, `when` exist only on `kind: 'flow'` edges; `flow` required, trimmed, non-empty.
- Validation errors: flow fields on non-flow edge; flow edge without `flow`; flow edge in the architecture map. Warnings: `after` missing / not a flow edge / other flow; `after` cycle. Invalid `after` ⇒ treated as a first step, never dropped.
- Step numbers are computed, never stored: depth from first step (1-based); siblings (same `after`, or several first steps) get letters a, b, c… ordered by the step's creation revision (lowest `updatedRev` at add — use `updatedRev`, then id); descendants inherit their branch letters; nested fork appends a letter (3a → 4a → 5aa / 5ab).
- Flow mode only when the graph has ≥1 flow edge; otherwise the graph canvas renders exactly as before. Architecture map unchanged.
- Step arrow label: `<number> <label>` plus ` [<when>]` when set (label part omitted when empty). Merged step arrow label: member numbers joined by ` · `.
- Helper lines: dotted, unlabelled, no arrow colour; one per (helper, main) pair with any relation edge in either direction.
- All writes through existing mutations (undo, conflict drafts, read-only blocking). Layout rules of the unified canvas unchanged.
- Node 22: prefix commands with `source ~/.nvm/nvm.sh >/dev/null && nvm use 22 >/dev/null && cd /Users/janhanes/Projects/altum && `. Run vitest from the repo root. Never touch a daemon on port 7591.

## Review Focus

1. A graph with no flow steps renders exactly as before (relation arrows, no roles, no picker) — Task 3 test.
2. A step whose `after` points to a deleted/foreign edge is still drawn and numbered as a first step — Task 1 test.
3. Deleting a middle step keeps its followers attached (re-linked in the same write); undo restores both — Task 5 test.
4. Closing a box that holds steps re-routes them, merges parallel steps with numbers `2 · 3a`, and the box summary lists its steps — Task 3 test.
5. Selecting one flow hides other flows' arrows and a class that is only in another flow becomes a helper — Task 3 test.

---

### Task 1: Core — flow edges, validation, numbering, outline

**Files:**
- Modify: `packages/core/src/model.ts`, `validate.ts`, `ops.ts`, `derive.ts`, `outline.ts`, `index.ts`
- Test: `packages/core/test/flows.test.ts` (new); existing core tests stay green

**Interfaces:**
- Produces:
  - `GEdge` + `flow?: string; after?: string; when?: string`; `EdgeInput` picks them optionally; `EdgePatch` allows `flow`, `after`, `when` (`after`/`when` clearable with null).
  - `export interface FlowStep { edge: GEdge; number: string; depth: number }`
  - `export interface FlowInfo { name: string; steps: FlowStep[] }`
  - `export function flowSteps(doc: Doc): FlowInfo[]` — flows sorted by name; steps in pre-order (number order).
  - `export function nextAfter(doc: Doc, flow: string, fromNodeId: string): string | undefined` — the step of `flow` ending at `fromNodeId` with the highest `updatedRev` (then id), else undefined.
  - `export function removeStepOps(doc: Doc, edgeId: string): Op[]` — `updateEdge` each follower's `after` to the removed step's `after` (null when none), then `removeEdge`.
  - `export function isFlowEdge(e: GEdge): boolean`

- [ ] **Step 1: Write failing tests** in `flows.test.ts`: `applyOps` adds a flow edge with fields; `updateEdge` sets/clears `when`/`after`; validation error for `when` on a `calls` edge and for flow edge without `flow`; error for flow edge in an architecture map; warning for dangling `after`; numbering `1, 2, 3a, 3b, 4a` for chain + fork; two first steps → `1a, 1b`; nested fork `5aa/5ab`; dangling `after` → numbered as first step; `nextAfter` picks latest step ending at node; `removeStepOps` re-links followers; `renderOutline` contains a `Flows` section line `3a [paid] Order → StripeGateway: charge card` (names, not ids).
- [ ] **Step 2: Run** `npx vitest run packages/core/test/flows.test.ts` — expect FAIL.
- [ ] **Step 3: Implement.** `EDGE_PATCH_KEYS` + `flow`,`after`,`when`; `CLEARABLE` + `after`,`when`. `addEdge` copies the optional fields when present. Validation per Global Constraints. Numbering per Global Constraints (cycle-safe). Outline: after the existing sections, `Flows` heading, per flow `  <name>` then `    <number> [when] <from name> → <to name>: <label>` (omit `[when]` / `: label` when empty).
- [ ] **Step 4: Run** full `npx vitest run` and `npx tsc -p packages/core --noEmit` — PASS.
- [ ] **Step 5: Commit** `feat(core): flow steps as edges with computed numbers`.

### Task 2: Server — schemas, MCP tool text, agent instructions

**Files:**
- Modify: `packages/server/src/http/schemas.ts`, `packages/server/src/mcp/tools.ts`, `packages/server/src/mcp/prompts.ts`
- Test: existing server test files (add cases where REST/MCP schemas are tested; find with `grep -rln "addEdge" packages/server/test`)

**Interfaces:** Consumes Task 1 types.

- [ ] **Step 1: Failing tests:** REST graph apply accepts `addEdge` with `kind:'flow', flow, after, when`; `updateEdge` with `when: null`; MCP `graph_apply` accepts the same; a payload with `when` on a `calls` edge is rejected with the core validation message (400 / tool error).
- [ ] **Step 2: Run** them — FAIL.
- [ ] **Step 3: Implement:** zod `edgeInput` + `flow: str.optional(), after: str.optional(), when: str.optional()`; `edgePatch` + `flow: str.optional(), after: str.nullable().optional(), when: str.nullable().optional()`. `graph_apply` text: add `flow` to edge kinds and: `A flow is the ordered path a change implements: add kind "flow" edges between its main classes with flow (flow name), label (the step's action), after (id of the previous step; omit for the first) and when (condition, on forks). Steps are numbered automatically.` Design prompt in `prompts.ts`: instruct the agent to describe every flow the branch implements as flow edges between main classes, label steps, use after/when for order and forks, and keep relation edges for helper classes.
- [ ] **Step 4: Run** full vitest + `npx tsc -p packages/server --noEmit` — PASS.
- [ ] **Step 5: Commit** `feat(server): flow steps in schemas and agent instructions`.

### Task 3: Web view model — flow mode

**Files:**
- Modify: `packages/web/src/model/canvas.ts`, `packages/web/src/screens/graph/flow.ts`
- Test: `packages/web/test/canvas.test.ts`, `packages/web/test/graph-flow.test.ts`

**Interfaces:**
- Consumes: `flowSteps`, `isFlowEdge` (Task 1).
- Produces:
  - `canvasView(graph, map, violations, opts?: { flow?: string | null })` — `opts.flow` = selected flow name or null/undefined for all.
  - `CanvasModel` + `mode: 'flows' | 'relations'; flows: string[]` (all flow names, sorted; `[]` in relations mode; `mapView` returns `mode: 'relations', flows: []`).
  - `CanvasEdge` + `variant?: 'step' | 'helper'; flow?: string; color?: string; stepNumbers?: string[]; when?: string`.
  - `CanvasNode.data` + `role?: 'main' | 'helper'; steps?: string[]` (step numbers where the node is the *target*, plus `1…` numbers where it is the source of a first step — i.e. every number of a step touching it, deduplicated, number order).
  - `export const FLOW_COLORS: string[]` (6+ distinguishable colours on the dark canvas); colour = index of flow name in sorted `flows`, modulo length.
  - `VisibleModel.summary` entries + `steps: string[]` (numbers of steps with at least one hidden endpoint inside the closed box).

- [ ] **Step 1: Failing tests:** relations mode unchanged for a graph without flow edges (existing tests + one asserting `mode === 'relations'` and no `role`); flow mode: only step edges + helper lines; roles main/helper; helper line dedup and dropped between two mains / two helpers; step label `3a charge card [paid]`; colours per flow; selected flow hides other flows and demotes their-only classes to helper; dangling-after step present; collapse merges two steps into one arrow labelled `2 · 3a` keeping colour when same flow; merged helper lines never merge with steps; closed box summary `steps`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** in `canvasView` (frames/unplaced logic unchanged) and `collapseModel` (`agg:` key includes variant; flow colour kept only when all members share it); `edgeLabel` handles `variant: 'step'` (numbers + label + when) and `'helper'` (empty label).
- [ ] **Step 4: Run** full vitest + `npx tsc -p packages/web --noEmit` — PASS.
- [ ] **Step 5: Commit** `feat(web): flow mode view model`.

### Task 4: Web canvas — flow arrows, roles, flow picker

**Files:**
- Modify: `packages/web/src/screens/graph/Canvas.tsx`, `packages/web/src/screens/graph/flow.ts` (`toFlowEdge` styling), `packages/web/src/ui/NodeCard.tsx`, `packages/web/src/screens/GraphScreen.tsx`, `packages/web/src/styles.css`
- Test: `packages/web/test/graph-screen.test.tsx`, `packages/web/test/node-card.test.tsx`

**Interfaces:** Consumes Task 3. Canvas gets prop `flow?: string | null` and `onFlow?: (name: string | null) => void`; GraphScreen holds the selection in state keyed by graph (resets on graph change).

- [ ] **Step 1: Failing tests:** flow picker (`combobox` named `Flow`) shown only in flow mode with `All flows` + names; choosing a flow hides other flows' steps (assert via rendered node roles/badges, edges don't render in jsdom); NodeCard renders a step badge (`aria-label="steps 1, 3a"`) and class `role-main` / `role-helper`; closed box summary text `steps 2, 3a`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement:** `toFlowEdge`: step → stroke = color, strokeWidth 2.5, arrow; helper → dotted thin grey, no marker; violating/removed/diff/highlight classes still apply. NodeCard: `role-main` bold border + badge; `role-helper` smaller (scale ~0.85 via size) and muted (opacity ~0.75) — size change must also be reflected in the size function used for layout. Picker next to Spacing/Tidy (also in read-only past view). ELK input = drawn edges (already).
- [ ] **Step 4: Run** full vitest + tsc — PASS.
- [ ] **Step 5: Commit** `feat(web): draw flows with main and helper classes`.

### Task 5: Web editing — design flows

**Files:**
- Modify: `packages/web/src/screens/graph/EdgeKindPicker.tsx`, `packages/web/src/screens/GraphScreen.tsx`, `packages/web/src/screens/graph/SidePanel.tsx`, `packages/web/src/screens/graph/Canvas.tsx` (picker actions), `packages/web/src/model/prompts.ts` (review text mentions flows only if it lists edge kinds)
- Test: `packages/web/test/graph-edit-screen.test.tsx`, `packages/web/test/side-panel.test.tsx`

**Interfaces:** Consumes `nextAfter`, `removeStepOps`, `flowSteps` (Task 1).
- `EdgeKindPicker` props + `flows?: string[]; defaultFlow?: string | null` and `onPick: (edge: { kind: EdgeKind; flow?: string; label?: string; when?: string }) => void`. When `flows` is given (graph screen), a "Flow step" mode is first and default: flow select (existing names + "New flow…" text input), label, condition. Architecture screen passes no `flows` and behaves as now (relation kinds only, no `flow` option).

- [ ] **Step 1: Failing tests:** connect two classes → dialog defaults to Flow step with picker's flow preselected → `addEdge` with `kind:'flow', flow, label, when, after: nextAfter(...)`; new flow name path; relation kind still possible; side panel of a step edits flow/label/when/"Follows" (select of other steps by number, or none → `after: null`); deleting a step sends `removeStepOps` ops in one apply and undo restores; with one flow selected, Rename sends one apply of `updateEdge {flow}` for all its steps; Delete flow confirms then one apply of `removeEdge` for all steps; read-only view shows no Rename/Delete.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Step deletion: wherever an edge is deleted on the graph screen, use `removeStepOps` for flow edges via `mutations.apply`; relation edges keep the existing path.
- [ ] **Step 4: Run** full vitest + tsc — PASS.
- [ ] **Step 5: Commit** `feat(web): design flows on the canvas`.

### Task 6: Docs, e2e, full verification

**Files:**
- Modify: `README.md` (Using the web UI: flows, main/helper, picker, designing), `docs/superpowers/specs/2026-12-09-unified-canvas-design.md` (one line: arrows show flows when the graph has any, see flows spec), `packages/web/e2e/smoke.spec.ts`

- [ ] **Step 1:** Smoke: after the existing steps, the agent (MCP client in the test) applies two flow steps; assert a node badge with step `1` appears without reload and the `Flow` picker lists the flow.
- [ ] **Step 2: Verify** `npm run build && npx vitest run && npx tsc -p packages/core --noEmit && npx tsc -p packages/server --noEmit && npx tsc -p packages/web --noEmit && npm run e2e` — all PASS; paste tails.
- [ ] **Step 3: Commit** `docs: flows`.
