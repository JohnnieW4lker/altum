# Flow swimlanes and helper-line focus — design

## Intent
On a real branch (one flow, 19 steps) flow mode reads as spaghetti: ELK stacks the layer boxes top to bottom, so
steps swing back and forth between layers in long curves. Helper lines (dotted) are barely visible. The user wants
Tidy to lay a flow out so it reads as a process, and a way to see which helpers a class uses.

## Approaches
- A. Tune ELK (steps only, step order, helpers beside mains): crossings 7 → ~1, arrows ~25% shorter, still bouncing.
- **B. Swimlanes (chosen by the user):** boxes side by side as columns, steps run top to bottom in step order.

## Design
Flow mode only (graphs without steps keep ELK, unchanged). Both the automatic layout of unplaced boxes and Tidy use it.

- Every box with visible children lays its children out as **columns** side by side: one column for its direct leaf
  children (stacked), one per child box. Columns are ordered by the earliest step inside them (boxes with no step
  last), so the flow starts on the left. At the level where the flow spreads (e.g. Presentation / Application /
  Domain / Infrastructure) these columns are the swimlanes.
- **Rows follow the flow.** Leaves get a rank: step endpoints in step-number order (first appearance), each helper
  right after the first main it serves, everything else last. Leaves are placed in rank order; each is placed lower
  than the previous step endpoint (a small stagger), and below the last leaf in its own column. So step arrows go
  down or sideways; only a step back to an earlier class goes up.
- A helper sits level with its main when its column is free there, so its dotted line is short and flat.
- Boxes at the same depth share a top edge (headers line up); sibling boxes stretch to the same height, so lanes read
  as lanes. Spacing (Compact/Normal/Roomy) sets the column gap and row gap.
- Saved positions still win (as today); Tidy re-lays everything out and saves it.

## Helper-line focus
- Dotted lines are a bit brighter by default.
- Clicking a class (or a closed box) makes the dotted lines touching it solid, bright and thicker, and fades the other
  dotted lines; clicking the canvas clears it.

## Anti-goals
- Graphs without flows change in any way.
- A layout that moves while the user reads (auto layout only places boxes with no saved position, as today).
