# Readability and Code Links Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Seven improvements from the spec: readable start zoom, hidden empty architecture, flow joins, code links with preview, design/code drift, summary outline, functions inside classes.

**Architecture:** Core gets joins, nesting and a summary outline; the daemon gets read-only code and drift endpoints plus a drift note in `graph_get`; the web canvas gets the viewing changes, links, preview and badges.

**Tech Stack:** TypeScript, Vitest, Fastify, React 19, @xyflow/react.

**Spec:** docs/superpowers/specs/2026-12-15-readability-and-code-links-design.md

## Global Constraints

- Old graphs stay valid: `after` as a single string keeps working; no migration.
- Readable zoom threshold 0.45; fallback zoom 0.8. Summary auto-switch above 60 nodes.
- Code endpoints read only inside the project root (reject `..`, absolute paths, symlinks leaving the root).
- Preview: ~30 lines around the line or the first declaration of `#symbol`.
- Editor schemes: VS Code (default), Cursor, PhpStorm/IntelliJ; choice in localStorage.

## Review Focus

- `codeRef` with `..`, absolute path, or a symlink out of the repo → 400, nothing read.
- Join whose parents include a step on its own path (cycle) → warning, treated like today's cycles, no infinite loop.
- Graph with no flows and many empty map elements → canvas not blank (unplaced/graph nodes still shown).
- Drift on a project whose base branch is missing → no crash; `uncovered` empty with a reason.
- Non-GitHub remote → no GitHub link, editor link still works.

---

### Task 1: Flow joins (core)
**Files:** `packages/core/src/model.ts`, `ops.ts`, `validate.ts`, `derive.ts`, `outline.ts`, MCP schemas in `packages/server/src/mcp/tools.ts`, web `SidePanel`/edit code that reads `after` as string; Tests `packages/core/test/flows.test.ts`
- [ ] Tests: `after: ['s3a','s3b']` → join numbered `4`, listed once after its last parent; cases through the join continue through it; case step numbers are path positions; invalid list entry warned; cycle via join warned and terminates.
- [ ] `after?: string | string[]` in `GEdge`/`EdgeInput`/`EdgePatch`; helper `afterIds(e): string[]`; update every reader of `after`.
- [ ] Commit.

### Task 2: Functions inside classes (core)
**Files:** `packages/core/src/validate.ts`; Test `packages/core/test/validate.test.ts`, `packages/web/test/canvas.test.ts`
- [ ] Tests: function in class/abstract-class/trait/interface → ok; function in enum or function, class in class → error; canvasView makes such a class a frame holding the function.
- [ ] Commit.

### Task 3: Summary outline (core + MCP)
**Files:** `packages/core/src/outline.ts` (`renderSummary`), `packages/server/src/mcp/tools.ts` (`graph_get` format `summary`, auto above 60 nodes); Tests core outline + `packages/server/test/mcp.test.ts`
- [ ] Commit.

### Task 4: Code and drift endpoints (server)
**Files:** new `packages/server/src/code.ts` (`resolveInRepo`, `snippet`, `repoInfo`, `drift`), `packages/server/src/git.ts` (remote URL, merge base, changed files), `http/rest.ts` routes `GET /api/graphs/:gid/code?ref=`, `GET /api/graphs/:gid/repo`, `GET /api/graphs/:gid/drift`; drift note in MCP `graph_get`; Tests `packages/server/test/code.test.ts`
- [ ] Commit.

### Task 5: Code links, preview, drift in the UI (web)
**Files:** `packages/web/src/api.ts`, `SidePanel.tsx`, `NodeCard.tsx`, `ChangesDrawer.tsx`, `styles.css`
- [ ] Commit.

### Task 6: Readable start zoom and hidden empty architecture (web)
**Files:** `packages/web/src/model/canvas.ts` (empty-frame filter + option), `Legend.tsx`, `Canvas.tsx` (initial/flow/case fit)
- [ ] Commit.

### Task 7: Verify
- [ ] Full vitest, tsc, builds, daemon restart, browser check on the demo and self graph, README/agent docs if touched.
