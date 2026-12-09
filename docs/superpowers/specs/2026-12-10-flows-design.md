# Flows on the canvas — design

Status: approved by the user in conversation ("Implement") on 2026-12-10.
Builds on: `2026-12-09-unified-canvas-design.md` (one nested canvas) and `2026-12-08-altum-design.md`.

## Intent

The user reviews and designs what a branch *does*. Class relations (depends-on, implements…) describe code
structure and are noise for that. Every branch implements one or more **flows** — ordered chains of steps through
classes, possibly forking. The canvas keeps its shape (layers → blocks → classes, open/close boxes, spacing, focus)
but its arrows show the flows instead of class relations, and the classes that carry a flow look different from the
helpers around them.

## Goals

- See each flow of a branch as numbered, labelled arrows between classes, in order, with forks.
- Tell main classes (steps of a flow) from helper classes at a glance.
- Design flows: user and agent can add, change, fork, rename and delete flows and steps.
- History, change highlighting, undo, "Review my edits", live updates keep working for flows.

## Non-goals

- A step as an action node (approach B, rejected: a step is an arrow between two classes).
- Sequence diagrams, swimlanes, timing, loops as a construct.
- Flows on the architecture map.

## Anti-goals

- Existing graphs without flows going blank or unreadable.
- Step numbers the user or agent must maintain by hand (they drift).
- A flow layout that moves while the user reads (the unified-canvas rules still hold).

## Approaches considered

- **A — a step is a class (chosen by the user).** Numbered arrows between classes, each with a short label.
  Fits the canvas as is.
- B — a step is an action attached to a class. Reads like a story, allows one class doing several steps, but needs
  a new element. Rejected.

Storage (my call): **a step is an edge of new kind `flow`**, not a new document section. Steps then reuse ops, history,
change records, diff, undo, conflicts, live events and MCP batching unchanged. A flow has no record of its own: it is
the set of steps sharing a flow name. Cost: a flow cannot exist without at least one step, and has no description.

## Data

`EDGE_KINDS` gains `'flow'`. `GEdge` gains three optional fields, allowed only on `kind: 'flow'`:

- `flow: string` — the flow's name (required on flow edges, trimmed, non-empty). Same name = same flow.
- `after?: string` — id of the step this one follows, in the same flow. Absent = a first step.
- `when?: string` — fork condition, e.g. "paid" / "payment failed". Optional.

`label` is the step's action text ("charge card"). Several steps with the same `after` = a fork.
`EdgeInput`, `EdgePatch` (`after`/`when` clearable with null; `flow` settable), REST/MCP schemas follow.

Validation:
- error: `flow`/`after`/`when` on a non-flow edge; flow edge without a non-empty `flow`; flow edge in the architecture map.
- warning: `after` naming a missing edge, a non-flow edge, or a step of another flow; an `after` cycle.
- Steps whose `after` is invalid count as first steps (never dropped).
- Flow steps take part in rule checks like any other edge (a step is a call).

## Step numbers (computed, never stored)

Per flow, steps form a forest via `after`. A step's number is its depth (first steps = 1). When a step has more
than one sibling (same `after`, or several first steps), siblings get letters a, b, c… in a stable order
(by edge id, so editing a step never re-letters its siblings). Descendants keep their branch's letters; a fork nested inside a lettered
branch appends another letter (e.g. 3a → 4a → 5aa / 5ab). One function in core, `flowSteps(doc)`, returns per flow
its ordered steps with numbers; web and the text outline both use it.

## Canvas

**Flow mode** applies to a graph that has at least one flow step. A graph with none shows relations exactly as today
(fallback; anti-goal). The architecture map never changes.

In flow mode:
- **Arrows**: only flow steps, coloured per flow (fixed palette, flows ordered by name), labelled
  `<number> <label>` plus `[when]` when set. Thick.
- **Main classes**: endpoints of a shown step. Bold border and a small badge with their step number(s).
- **Helper classes**: every other non-frame node of class kinds. Smaller and muted. A thin dotted, unlabelled,
  uncoloured line links a helper to each main class it has any relation edge with (either direction, any kind,
  deduplicated). Relation edges between two mains or two helpers are not drawn.
- **Flow picker** in the canvas toolbar: "All flows" (default) or one flow. One flow selected: other flows' arrows
  hidden, main/helper computed from the selected flow only. In memory per graph mount.
- **Closed boxes**: steps into/out of a closed box re-route to the box (existing collapse); merged arrows list their
  step numbers ("2 · 3a"), keep the flow colour when all members share a flow. A closed box's summary adds the step
  numbers inside it ("steps 2, 3a").
- Layout feeds ELK the drawn arrows (steps + helper lines), so flows read top-down.
- Highlights, diff marks, ghosts, violations, dimming work on flow arrows as on relation arrows today.

## Editing (web)

- Dragging from one class to another opens the new-edge dialog with a **Flow step** choice first: flow (existing
  names or a new name; defaults to the picker's flow), label, optional condition. `after` is set automatically: the
  most recently changed step of that flow ending at the source class, else none (first step). Relation kinds stay
  available in the same dialog.
- Side panel of a flow step: edit flow, label, condition and "follows" (choose another step of the flow or none).
- Deleting a step re-links its followers to the deleted step's `after`, in the same write.
- Flow picker, with one flow selected: **Rename** (all its steps, one write) and **Delete flow** (all its steps,
  one write, confirmation).
- All edits go through the existing mutations path (undo, read-only blocking, history).

## Agent (MCP)

- `graph_apply` / `block_*` schemas accept the new kind and fields; tool text explains flows in two sentences.
- Agent instructions (design prompt): describe every flow the branch implements as `flow` edges between the main
  classes, label each step, use `after` for order and `when` on forks; keep relation edges for helpers.
- `graph_outline` gets a **Flows** section: per flow, steps in number order:
  `3a [paid] Order → StripeGateway: charge card`.
- "Review my edits" already sends edge changes; flow fields appear in its field lists.

## Left to the builder

Palette, badge and helper sizing, exact dialog layout, sibling ordering details, outline formatting beyond the
example, tests.
