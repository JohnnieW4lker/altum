# Flow Cases Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show each fork outcome of a flow as its own case, numbered 1..n, without changing the graph format.

**Architecture:** Cases are derived in core from the existing `after` tree (root-to-leaf paths). The web canvas filters a flow to one case and numbers by depth; the MCP outline lists cases; validation warns on unnamed forks; the design prompt tells agents to name cases.

**Tech Stack:** TypeScript, Vitest, React 19.

**Spec:** docs/superpowers/specs/2026-12-14-flow-cases-design.md

## Global Constraints

- No change to the stored graph format (`GEdge`), no migration.
- Case name separator: `" › "`. Unnamed fork step contributes its whole-flow number (e.g. `3b`).
- Case id = leaf step edge id.
- "All cases" view keeps today's numbering.

## Review Focus

- Flow without forks: exactly one case, named after the flow; no Case select shown.
- Flow with an `after` cycle or invalid `after`: cases still derived from the same tree `flowSteps` already builds (no crash, no duplicates).
- Picked case whose leaf was deleted (case id no longer exists): falls back to "All cases".
- Diff view (`ghosts`): ghost steps have no case; case filter ignores ghosts.
- Changing the flow select resets the case to "All cases".

---

### Task 1: Derive cases in core

**Files:** Modify `packages/core/src/derive.ts`; Test `packages/core/test/flows.test.ts`

**Interfaces:**
- Produces: `export interface FlowCase { id: string; name: string; stepIds: string[] }`; `FlowInfo.cases: FlowCase[]`.

- [ ] Tests: fork-free flow → one case `{ id: lastStepId, name: flowName, stepIds: all }`; two-level fork with `when`s → names `"a › x"`, `"a › y"`, `"b"`, stepIds root first; fork step without `when` → name uses its number (`2b`); case order = leaf pre-order.
- [ ] Implement inside `flowSteps`'s walk: carry path ids and name parts; at a step with no kids push a case.
- [ ] Run `npx vitest run packages/core`; commit.

### Task 2: Warn on unnamed forks; outline cases

**Files:** Modify `packages/core/src/validate.ts`, `packages/core/src/outline.ts`; Tests `packages/core/test/validate.test.ts`, `packages/core/test/outline.test.ts`

- [ ] Tests: a flow step with a sibling (same flow, same valid `after`, or both first steps) and no `when` → warning `flow step '<id>' forks without 'when': name the case it starts`; outline of a forked flow contains `    Cases:` and `      Case "x": 1 s1 → 2 s2` lines; fork-free flow prints no `Cases:`.
- [ ] Implement; run core tests; commit.

### Task 3: Design prompt guidance

**Files:** Modify `packages/server/src/mcp/prompts.ts` (design step 8 and the shared guide)

- [ ] Add: forks are for cases of one process sharing a start; every fork step gets a `when` naming its case (it becomes the case name); unrelated processes are separate flows; avoid deep forks when separate flows read better.
- [ ] Run `npx vitest run packages/server`; commit.

### Task 4: Case view in the web canvas

**Files:** Modify `packages/web/src/model/canvas.ts` (`canvasView` opts `flowCase?: string | null`, `CanvasModel.cases?: { id: string; name: string }[]` for the shown flow), `packages/web/src/screens/graph/Canvas.tsx` (Case select, props `flowCase`, `onFlowCase`), `packages/web/src/screens/GraphScreen.tsx` (state, reset on flow change); Test `packages/web/test/canvas-view.test.ts` (or existing flow model test), `packages/web/test/flow-navigator.test.tsx`

- [ ] Tests: canvasView with flow + flowCase → only that case's step edges, `stepNumbers` = depth strings; unknown flowCase → whole flow; Canvas shows a "Case" combobox only for a forked flow, picking a case limits navigator chips to its steps.
- [ ] Implement; run web tests + `tsc -p packages/web`; commit.

### Task 5: Verify

- [ ] Full `npx vitest run`, web build, check a forked graph in the browser (demo or self-graph), commit docs if changed.
