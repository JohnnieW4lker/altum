# Unified Canvas Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the graph screen's System/Class tabs with one nested canvas whose boxes open and close in place.

**Architecture:** A single view model (`canvasView`) nests map frames → system nodes/blocks → classes. The existing `collapseModel` hides closed boxes' contents and now also merges parallel arrows and summarises what is hidden. Open/closed state and positions live under one layout key, `canvas`. Double-click focuses a box (zoom + dim) instead of switching views.

**Tech Stack:** React 19, @xyflow/react 12, elkjs, Vitest + jsdom, Playwright (existing packages/web).

**Spec:** `docs/superpowers/specs/2026-12-09-unified-canvas-design.md` (supersedes the "Two views" bullets of `docs/superpowers/specs/2026-12-08-altum-design.md` → Web UI → Graph screen; everything else there still binds).

## Global Constraints

- Layout writes only via `PUT .../layout/canvas`; layout never bumps the revision; opening a graph never marks it seen.
- One layout key for the graph screen: `canvas`. Old `system` / `class:*` keys are ignored, not migrated or deleted.
- Default open state for a box with no saved entry: open if it is an ancestor of a changed element (an element in the unseen-change set; a changed box itself stays closed), or it is a top-level node (no parent); otherwise closed. A saved entry wins: `collapsed: true` → closed, entry without it → open.
- Merged arrow label: `<kinds joined by ", "> ×<count>` (existing `edgeLabel`); merged arrow is violating if any member is.
- Closed-box summary text: `N classes` (singular `1 class`), progress `done/total` (existing badge), and `K changed` when K > 0.
- Architecture screen (`mapView`, layout key `architecture`) unchanged.
- All existing invariants of Plan 2 hold (undo, conflict drafts, read-only past view, highlighting, diff, copy prompts).
- Node 22: prefix commands with `source ~/.nvm/nvm.sh >/dev/null && nvm use 22 >/dev/null && cd /Users/janhanes/Projects/altum && `.

## Review Focus

1. A class whose arch parent chain is broken still appears (in "Unplaced"), never silently dropped — Task 1 test.
2. Closing a box that contains both ends of an arrow drops that arrow; closing one end re-routes it; two re-routed arrows between the same visible pair become one `×2` arrow — Task 2 test.
3. An agent change deep inside a closed-by-default box opens the whole path to it on first load — Task 1 test.
4. After the user closes a box that has a change inside, a reload keeps it closed (saved state beats the default) — Task 3 test.
5. Read-only past view and diff mode still render on the unified canvas (diff ghosts from the old doc get frames too) — Task 3 test.

---

### Task 1: Unified view model and default open state

**Files:**
- Modify: `packages/web/src/model/canvas.ts`
- Test: `packages/web/test/canvas.test.ts`

**Interfaces:**
- Consumes: `chainOf`, `graphNodeData`, `unplacedNode`, `mapSubtree`, `ARCH`, `UNPLACED_ID` (same file); `archAncestors`, `effectiveStatus`, `progress` from `@altum/core`.
- Produces:
  - `canvasView(graph: BranchGraph, map: ArchitectureMap, violations: Violation[]): CanvasModel` — every map element as a frame/node `arch:<id>` (parent `arch:<mapParent>`, `dimmed` when no graph node's `archAncestors` include it), every graph node (system, block, class) under its nearest graph ancestor or else its arch ref or else `__unplaced` when the chain is broken; `kind: 'frame'` for any node with children in the model; edges = every graph edge, `count: 1`, `kinds: [kind]`, `violating` from `violations`.
  - `defaultOpen(model: CanvasModel, changed: ReadonlySet<string>): Set<string>` — ids of boxes open by default: top-level nodes with children, plus every ancestor of a changed id (ids in `changed` are graph node/edge ids; an edge id counts via its `from` and `to`).

- [ ] **Step 1: Failing tests** in `canvas.test.ts` (fixture: map `domain` layer, graph block `pay` parent `arch:domain`, classes `order` parent `arch:domain`, `stripe` parent `pay`, class `lost` with parent `arch:gone`):
  - `canvasView` nests: `stripe.parentId === 'pay'`, `pay.parentId === 'arch:domain'`, `order.parentId === 'arch:domain'`, `lost.parentId === '__unplaced'`; `arch:domain` and `pay` are `kind: 'frame'`.
  - an untouched map element is `dimmed: true`; `arch:domain` is not.
  - `defaultOpen(model, new Set(['stripe']))` contains `arch:domain` and `pay`; `defaultOpen(model, new Set())` contains `arch:domain` but not `pay`.
- [ ] **Step 2: Run** `npx vitest run packages/web/test/canvas.test.ts` → FAIL (`canvasView is not a function`).
- [ ] **Step 3: Implement** both functions. Keep `systemView`/`classView` for now (removed in Task 4).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(web): unified canvas view model`.

---

### Task 2: Closed-box summaries and merged arrows

**Files:**
- Modify: `packages/web/src/screens/graph/flow.ts` (`collapseModel`, `VisibleModel`)
- Test: `packages/web/test/graph-flow.test.ts`

**Interfaces:**
- Consumes: `CanvasModel`, `CanvasEdge`, `isClass` semantics (`CLASS_KINDS` from core).
- Produces: `collapseModel(model: CanvasModel, collapsed: ReadonlySet<string>, changed?: ReadonlySet<string>): VisibleModel` where `VisibleModel` gains `summary: Map<string, { classes: number; changed: number }>` for each closed box (classes = hidden class-level descendants; changed = hidden descendants in `changed`). Re-routed edges between the same visible `(from, to)` pair merge into one: id `agg:<from>-><to>`, `kinds` = sorted unique union, `count` = sum, `violating` = any, `status` = common status or `null`, `label` dropped when count > 1. A single re-routed edge keeps its own id (so selection and diff marks still work).

- [ ] **Step 1: Failing tests:** closing `pay` hides `stripe`; edge `order→stripe` becomes `order→pay` with its original id; two edges `order→stripe` (depends-on) and `order→stripeB` (calls) inside closed `pay` become one edge `agg:order->pay` with `kinds ['calls','depends-on']`, `count 2`; an edge with both ends inside closed `pay` disappears; `summary.get('pay')` is `{ classes: 2, changed: 1 }` when `changed = {'stripe'}`; a violating member makes the merged edge violating.
- [ ] **Step 2: Run** `npx vitest run packages/web/test/graph-flow.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Keep the existing frame→node demotion for closed boxes.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(web): merged arrows and summaries for closed boxes`.

---

### Task 3: One canvas on the graph screen

**Files:**
- Modify: `packages/web/src/screens/GraphScreen.tsx`, `src/screens/graph/Canvas.tsx`, `src/screens/graph/Breadcrumb.tsx`, `src/ui/NodeCard.tsx`, `src/styles.css`
- Test: `packages/web/test/graph-screen.test.tsx`, `test/graph-edit-screen.test.tsx`, `test/history.test.tsx`, `test/node-card.test.tsx` (update existing tab-based tests; add new)

**Interfaces:**
- Consumes: `canvasView`, `defaultOpen` (Task 1), `collapseModel` with `summary` (Task 2), `highlightedIds` (Plan 2 Task 8), `scopeChain` (flow.ts).
- Produces:
  - `Canvas` props: drop `view` and `scope`; add `focus: string | null` and `changedIds?: ReadonlySet<string>`. Layout key `canvas` for graphs (`architecture` for the map, unchanged). `collapsed` = saved `collapsed: true` entries ∪ (boxes with no saved entry and not in `defaultOpen`). Toggle on every box with children (graph screen, not read-only, not map). Toggling saves the box (and pins positions like `dragPositions`) with `collapsed` set or cleared.
  - Focus: `onOpen(id)` on double-click sets `focus`; Canvas calls `fitView({ nodes: [{ id: focus }], padding: 0.15, duration: 300 })` and adds class `dimmed-out` to every node not equal to or inside `focus`. `Breadcrumb` takes `chain` and `onNavigate(id | null)`; its root crumb reads `All`. `defaultParent` for Add node = `focus` (when it is a block or `arch:` element), else `null`.
  - `NodeCard`: closed box shows `N classes` / `1 class` and `K changed` from `summary`.
  - GraphScreen: remove the System/Class tab buttons and the `view`/`scope` state.

- [ ] **Step 1: Failing tests:**
  - graph screen renders no `System`/`Class` tabs; a class and its block are both visible on first load when the class has an unseen change; an untouched block is closed and shows `2 classes`.
  - clicking a box's toggle sends `PUT .../layout/canvas` with that box `collapsed: true`; after reload with that saved entry the box stays closed even though a change is inside (Review Focus 4).
  - double-click a block → breadcrumb shows `All › <layer> › <block>`; clicking `All` clears focus.
  - read-only past view: opens on the unified canvas; diff ghost of a removed class renders inside its block (Review Focus 5).
  - Delete/undo/side-panel/drag blocking tests from Plan 2 still pass unchanged.
- [ ] **Step 2: Run** the four test files → FAIL.
- [ ] **Step 3: Implement.** Dimmed-out style: `opacity: 0.25` on `.react-flow__node.dimmed-out`.
- [ ] **Step 4: Run** → PASS; `npx tsc -p packages/web --noEmit` clean.
- [ ] **Step 5: Commit** `feat(web): one nested canvas replaces the system and class tabs`.

---

### Task 4: Cleanup, e2e and docs

**Files:**
- Modify: `packages/web/src/model/canvas.ts` (delete `systemView`, `classView` and their tests), `src/screens/graph/flow.ts` (delete `viewKey`, `ViewName`), `packages/web/e2e/smoke.spec.ts`, `README.md`, `docs/superpowers/specs/2026-12-08-altum-design.md` (replace the "Two views of one model" bullets with a pointer to the unified-canvas spec)
- Test: full suite + e2e

**Interfaces:**
- Consumes: everything above.
- Produces: no references to `systemView`, `classView`, `viewKey`, `ViewName`, `role="tab"` remain in `packages/web/src`.

- [ ] **Step 1:** Update the smoke: no Class-tab click; the agent's class is visible on load (it is an unseen change, so its path is open); the second class appears live; rename via side panel → `graph_changes` assertion unchanged.
- [ ] **Step 2:** Delete dead code; `grep -rn "systemView\|classView\|viewKey\|ViewName\|role=\"tab\"" packages/web/src` → no output.
- [ ] **Step 3:** README "Using the web UI": replace the System/Class description with one canvas, open/close boxes, double-click to focus, breadcrumb `All`.
- [ ] **Step 4: Full verification:** `npm run build && npx vitest run && npx tsc -p packages/web --noEmit && npm run e2e` → all green.
- [ ] **Step 5: Commit** `refactor(web): drop the two-view model; docs: unified canvas`.
