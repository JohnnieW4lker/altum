# Flow cases: one readable path per fork outcome

## Why

A flow with several forks numbers its late steps like `19baaba`: depth plus one letter for every fork passed
(`flowSteps` in packages/core/src/derive.ts). Nobody can read that. The user wants each case of a branching process
shown as its own short flow, numbered 1..n, while the steps the cases share are stored once.

## Goals

- Every path from a flow's first step to one of its ends is a **case**. Cases are derived; the graph format does not change.
- A case can be picked in the graph screen; then only its steps are drawn, numbered by depth (1, 2, 3, ...).
- The flow navigator and story mode step through the picked case.
- Agents see cases in the MCP outline and are told to name every fork step with `when`.
- Existing graphs get cases immediately, with no migration.

## Non-goals

- Paths merging back after a fork (a shared tail stays repeated per case).
- A stored `case` field, or editing cases as objects (rename/delete stay per flow).
- Changing the numbering of the whole-flow view: "All cases" keeps today's numbers.

## Approaches

- **B1, derived cases (picked):** cases are the root-to-leaf paths of the existing `after` tree. No schema change.
- B2, explicit `case` field on steps: exact names, but a migration and two things for agents to keep consistent.
- A, guidance only (separate flows repeating the shared start): cheapest, but duplicate arrows when all flows are shown.

## Design

**Core (`derive.ts`).** `FlowInfo` gains `cases: FlowCase[]`, where
`FlowCase = { id: string; name: string; stepIds: string[] }`:
- `id` is the leaf step's edge id (stable while the leaf exists);
- `stepIds` are the path's step ids, root first; a step's number inside the case is its depth;
- `name` joins the `when` of every fork step on the path (a step with siblings) with " › "; a fork step without
  `when` contributes its whole-flow number instead (e.g. `3b`). A flow without forks has one case named after the flow.
- Cases are ordered like the leaves in today's pre-order walk.

**Web.**
- GraphScreen keeps `flowCase: string | null` next to `flow`; changing the flow resets it.
- The canvas toolbar shows a second select, "Case", only when the picked flow has more than one case: "All cases"
  plus one option per case name. Rename/Delete flow stay on the flow.
- `canvasView` takes `flowCase`; with it set, the flow's steps are filtered to that case's `stepIds` and each step's
  number is its depth. Everything downstream (cards shown, routing, navigator, story mode) follows the filtered model.

**Server.**
- Outline (`outline.ts`): under each flow with more than one case, a `Cases:` block, one line per case:
  `Case "already in Odoo › price changed": 1 f1 → 2 f2 → 3 f3b → ...` (number and step id).
- `graph_apply` warns when a flow step has a sibling (same `after`) and no `when`:
  "step <id> forks without when: name the case it starts".
- Design prompt: forks are for cases of one process that share a start; give every fork step a `when` that names the
  case; unrelated processes are separate flows.

## Left to the builder

- Exact styling of the Case select (match the Flow select).
- Whether the case list is also shown in the side panel (not required).
