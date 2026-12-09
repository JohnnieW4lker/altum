# Unified canvas for the graph screen — design

Status: proposed · supersedes the "Two views of one model" bullets of the
graph screen in `2026-12-08-altum-design.md` (Web UI → Graph screen).

## Why

Used on a real repository, switching between the System and Class tabs made
the design hard to read: the user loses their place on every switch, and the
abstract structure (layers, modules, blocks) and the concrete classes are never
seen together. The user mostly *reads* an existing design, so the default
picture must be calm and land on what changed.

## Goals

- One canvas: architecture layers → modules/containers/blocks → classes, all
  nested in place.
- Any box can be opened and closed where it is; no switching screens.
- Opening a graph shows what agents changed and keeps the rest quiet.

Non-goals: detail-by-zoom; layers drawn as lanes and externals at the edge
(follow-up from Plan 2, Ruling F); the architecture screen (unchanged).

Anti-goal: a layout that moves under the user while they read.

## Approaches

- **A. Merge into the class view's folding canvas** — chosen. Reuses the
  existing collapse machinery (closed boxes already re-route arrows to
  themselves) and mostly deletes code.
- B. Detail by zoom level — rejected: the layout keeps reflowing while zooming,
  which fights reading.
- C. Keep tabs, add folding to the System view — rejected: two places to look
  is the problem being solved.

## Design

**Model.** One view model replaces `systemView`/`classView`: the architecture
map is the outer frame (layers, modules, containers; map elements no graph node
touches are dimmed), the branch's system-level nodes and blocks sit inside
their map parents, and class-level nodes sit inside those. Nodes with no placed
parent go to the existing "Unplaced" frame.

**Open / closed.**
- Every box with children has an open/close toggle.
- A closed box shows its summary: "N classes", progress (done/total), and
  "K changed" when unseen agent changes are inside it.
- Arrows into a closed box end at the box. Several arrows between the same two
  visible boxes merge into one labelled with kind and count
  ("depends-on ×4"); a merged arrow is marked violating if any member is.
- When the graph has any flow steps, arrows show the flows instead of relations
  (see `2026-12-10-flows-design.md`).
- Open/closed state and positions are saved per graph under one layout key
  (`canvas`). Old `system` / `class:*` layouts are ignored.

**Default when a box has no saved state (my call):** open if an unseen agent
change is inside it, or it is a top-level map element; otherwise closed.
So a fresh graph opens one level deep plus every path down to a change. Once
the user drags or toggles, what they see is saved and stays.

**Focus (replaces drill-down).** Double-click a box: the viewport zooms to it
and everything outside it is dimmed; a breadcrumb shows the path and returns
to the whole picture. Focus is view state only, not saved.

**Removed:** the System/Class tabs, view-scoped layouts, the scoped class
view. Header, side panel, editing, history/diff, change highlighting and copy
prompts work as today on the single canvas.

## Left to the builder

Exact summary wording and badge styling; how far to zoom on focus; whether
merged arrows show their member list on hover.
