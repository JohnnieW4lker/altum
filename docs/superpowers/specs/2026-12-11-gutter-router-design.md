# Gutter router for flow arrows

## Why

Flow arrows take long detours and run in tight bundles, so the graph is hard to follow. Three causes in the current
router (`routing.ts`, `edgeShape.ts`):

1. Every box that is not an end or an ancestor of one is a solid obstacle, open lanes included. An arrow from the
   HTTP lane to the Application lane cannot cross the Infrastructure lane, so it swings over the top of every column.
2. A detour runs outside the bounding box of its ends and everything in its way: the far edge of the graph instead of
   the nearest gap.
3. Each arrow routes on its own. Detours on one side get lanes 18px apart in id order, whether or not they run side
   by side, so they crowd and cross. Gaps between columns never widen for the arrows passing through them.

Goal: arrows take short paths through the gaps between cards, with few corners, and arrows sharing a gap are spread
across it, ordered so they do not cross.

Non-goals: changing where cards sit in step order (the swimlane layout stays), routing inside the side panel or
history diff, a general-purpose diagram router.

Anti-goals: arrows drawn over a card or a lane header; a canvas that stutters while dragging; labels that lose their
current guarantee of sitting off cards and off each other.

## Approaches

- **A. Own orthogonal router through gutters (chosen by the user).** All arrows are routed together on a grid built
  from the gaps between cards, then arrows sharing a gap are nudged apart; gaps widen with traffic.
- B. ELK edge routing: less code, but ELK would also place the cards and replace the step-ordered swimlanes.
- C. Fix the current per-arrow detour (overlap-based lanes, nearest side, wider gap): quick, but long back-and-forth
  arrows still go the long way, and A replaces it.

## Design

**What blocks an arrow.** Cards (classes, interfaces, closed boxes) whole, and the header strip of every open box
(`LANE_HEADER`, where its name and purpose are written), inflated by a margin. Open boxes themselves are free space:
arrows may cross lane borders. An arrow's own end cards and their ancestors' headers do not block it.

**Grid.** A sparse orthogonal grid: candidate x lines at every obstacle's left/right edge minus/plus the margin, at
the middle of every gap between horizontally neighbouring obstacles, and at each port; y lines likewise. Grid points
inside an obstacle are dropped; grid segments are kept when they cross no obstacle.

**Path search.** A* per arrow from its source port to its target port, cost = length + a bend penalty (about 40px per
corner) + a crossing penalty for running across arrows already routed + a small penalty for sharing a grid segment
with an arrow of a different flow. Arrows are routed in step order (then id), so the main path of a flow is laid down
first and later arrows bend around it. A port is a point on the side of the end card the path leaves from; the router
may pick any of the four sides, preferring the one facing the other end.

**Nudging.** After all paths are found, collinear segments that share a stretch of the same gap form a bundle. A
bundle's arrows are ordered by where they come from and go to (so they do not cross on entering and leaving) and
spread evenly across the free width of the gap, with a minimum separation (10px) and a preferred one (24px). Ports on
one card side are spread the same way (today's `assignPorts`, reused).

**Gaps that grow.** The layout and the router run in two passes: lay out, route, count the arrows each column gap and
row gap carries, widen those gaps to fit `count × 24px + margins`, lay out again with those gaps, route again. Only
flow mode's swimlane layout (`flowLayout`) takes per-gap widths; relations mode (ELK) keeps its spacing.

**Drawing.** The canvas computes routes once per layout (in the memo that builds edges today) and passes each arrow's
points to `FloatingEdge` as `data.route`. The path is the existing `roundedPath`. While a card is being dragged, arrows
touching it fall back to today's per-arrow shape and the full route is recomputed when the drag ends. Arrows with no
route (the router failed or gave up) also fall back.

**Labels.** A label sits on the arrow's longest segment by default, and `placeLabels` keeps choosing a spot along the
whole polyline that touches no card and no other label (`at(t)` walks the polyline).

**Scope of arrows.** Flow steps and relation arrows. Helper lines (dotted, short) keep their curves.

## Constraints

- Pure functions in `packages/web/src/screens/graph/`, unit-tested with Vitest, no new dependencies.
- Must stay interactive for graphs of about 150 cards and 150 arrows (routing well under 100ms on a laptop).
- Lenses, story mode and focus only add classes, so they keep working unchanged.

## Left to the builder

Exact penalty weights, margin size, grid pruning, and how bundles are found, tuned against the demo shop
(`scripts/readme-screenshots.mjs`) and a real graph. The old detour code can be deleted once nothing uses it.
