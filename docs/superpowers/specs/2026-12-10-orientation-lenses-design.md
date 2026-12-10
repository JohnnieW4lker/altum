# Orientation lenses — design

## Why

The canvas shows the code's structure, but reading it is still hard. The user loses their bearings in three places:
seeing what a branch actually changes, following a flow, and dealing with too many cards at once. These features
move the canvas from "what the code is" towards "what the code does and what changes", without new layouts: every
lens only colours, dims or relabels what is already drawn. Nothing moves on screen and the saved layout stays as it is.

## Goals

1. **Change lens with ripple.** Show at a glance what the branch adds, touches and removes. For a picked card, show what else the change reaches.
2. **Story mode for flows, with example data.** Step through a flow one scene at a time, with a caption that carries a sample value.
3. **Semantic zoom and neighbourhood focus.** Zoomed out, boxes read as labelled modules. One card can be isolated with its neighbours.

## Non-goals

- No new layout engine and no hiding cards out of the layout. Dimming keeps positions stable.
- No sequence-diagram view yet.
- No change to how statuses work. The lens reads the statuses that exist.

## Approaches considered

- **Separate screens per view.** Clear, but it splits the user's place in the graph across screens. Rejected.
- **Re-layout per lens (filter cards out).** Pictures are tighter, but cards jump around and saved positions fight the filter. Rejected.
- **Lenses over the same canvas: classes on nodes and edges, no re-layout.** Chosen. It is cheap, positions stay stable, and lenses combine with flow mode, history and box focus.

## Design

### Change lens (canvas tools: `Lens: Plain | Changes`, remembered per browser)

Each node is classified by `changeClass(graph)` in `model/lens.ts`:

- `removed`: its status is `removed`.
- `new`: any other status except `existing`. This is work done on this branch.
- `touched`: its status is `existing` and at least one non-existing, non-removed edge touches it.
- `context`: its status is `existing` and nothing new touches it.

Edges are classified the same way: `existing` edges are context, `removed` edges are removed, and all others are new.

How each class looks:

- new: green ring;
- touched: amber ring;
- removed: red dashed with the name struck through;
- context: faded to 35%.

Frames stay neutral. A small bar shows the counts per class.

**Ripple.** With the lens on, picking a card (selection, or a click in read-only views) computes `ripple(graph, id, 2)`: "what breaks if I change it". Every edge kind reads "`from` uses `to`" (calls, depends on, implements, writes, hands a flow step to), so a change at `to` reaches `from`. An earlier draft walked flow, publishes and writes forward; on the real graph that left an aggregate written by five handlers with no reach at all, so it was dropped.

Display:

- the origin card is level 0;
- direct hits (level 1) are strong;
- indirect hits (level 2) are lighter;
- everything else fades;
- edges on the ripple are emphasised.

A node hidden in a closed box is shown on its nearest visible box. The bar shows "Ripple from X: n direct, m indirect".

### Story mode (flow navigator: `Story` toggle)

When story mode is on and a step is current:

- only the step's two cards and its arrow stay at full strength; everything else fades strongly;
- the caption grows into a card showing "Step 3 of 19", the step label, `from → to`, the condition, and the example data in monospace;
- ← and → step through the flow;
- turning story mode on with no current step goes to the first step.

**Example data:** a new optional edge field, `example`. It is a short sample of what passes along the edge (any kind).

- core: model, input and patch types, ops (allowed, clearable), and validation (a string);
- HTTP schemas and the MCP `graph_apply` description, plus the design prompt asking agents to fill it on flow steps;
- SidePanel field "Example data", the outline line, `CanvasEdge.example`, `NavStep.example`.

### Semantic zoom and neighbourhood focus

**Zoom.** The canvas reads the React Flow zoom and sets `--zoom` and a class.

- Below 0.45 (`zoom-far`):
  - leaf cards lose their text and fade;
  - each open box shows a large label with its name and one-line purpose, centred and counter-scaled to stay readable.
- Below 0.75 (`zoom-mid`): leaf cards hide their description and meta, so the name gets the room.

**Focus.** With a card selected, the `Focus` button (or the key `F`) keeps that card, its neighbours within 1 or 2 hops over the drawn edges, and their parent boxes. Everything else fades to 10%, and the view fits the kept set. `Esc` or `Exit focus` leaves. This works alongside the existing double-click box focus.

## Left to the builder

The exact colours and opacities, within the current dark/light tokens. Where the lens bar sits, as long as it is in the canvas tools.
