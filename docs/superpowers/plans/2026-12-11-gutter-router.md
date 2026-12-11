# Gutter Router Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Flow-step arrows take short orthogonal paths through the gaps between cards, spread apart where they share a gap, with gaps widened for traffic.

**Architecture:** A pure module `gutter.ts` routes all step arrows together (sparse grid from obstacle edges, A* with bend and crossing costs, port spreading, channel nudging). The canvas computes routes once per layout and hands each arrow its points; `FloatingEdge` draws them and falls back to today's shape while a card is dragged. A second pure pass (`widenChannels`) inserts space at crowded channels in the flow layout before the final route.

**Tech Stack:** TypeScript, React 19, @xyflow/react 12, Vitest.

**Spec:** docs/superpowers/specs/2026-12-11-gutter-router-design.md

## Global Constraints

- Pure functions in `packages/web/src/screens/graph/`; no new dependencies.
- Obstacles: cards (nodes with no drawn children) whole, open boxes only their header strip (`LANE_HEADER` = 46px), inflated by `MARGIN` = 8px.
- Separation in a shared gap: preferred 32px, minimum 10px; arrow ends on one card side 28px apart.
- Only `variant === 'step'` arrows are routed; helper lines keep their curves.
- Routing 150 cards / 150 arrows stays well under 100ms.

## Review Focus

1. An arrow whose ends are boxes nested in each other (step into a closed box containing the source): must not throw; falls back.
2. No path exists (card enclosed): falls back to today's shape, never an empty path.
3. Two steps between the same two cards (6a/6b): drawn as two separate parallel lines, not on top of each other.
4. A card dragged: its arrows follow live (fallback), and re-route after drop.
5. Story/lens/focus classes still apply (routes only change geometry).

---

### Task 1: Router core (`gutter.ts`)

**Files:** Create `packages/web/src/screens/graph/gutter.ts`; Test `packages/web/test/gutter.test.ts`

**Interfaces — Produces:**
- `interface Obstacle { id: string; rect: Rect }`
- `interface Arrow { id: string; from: string; to: string }` (routed in given order)
- `routeArrows(obstacles: Obstacle[], ends: ReadonlyMap<string, Rect>, arrows: Arrow[]): Map<string, Pt[]>` — orthogonal polyline per arrow from a point on a side of `from` to a point on a side of `to`; arrows without a path are absent.
- `MARGIN = 8`, `SEP = 24`, `MIN_SEP = 10`.

- [ ] Tests (fail first): straight arrow between facing cards is one segment; arrow between lanes with a card in between goes through the gap beside it (all points outside every inflated obstacle, total length < 1.6 × Manhattan distance); every segment axis-aligned and no segment crosses any inflated obstacle; two arrows between the same cards do not share coordinates (parallel ≥ 10px apart); three arrows sharing a vertical gap end up ≥ 10px apart and inside the gap; enclosed card → arrow absent; 150-card grid with 150 arrows routes in < 300ms in test.
- [ ] Implement: grid lines at obstacle edges ±MARGIN and stub points (each side's centre pushed MARGIN out); A* over (point, direction) with cost = length + 40 per bend + 60 per crossing of a used perpendicular line + 4 per px-free shared use, multi-source over the four sides of `from` (+30 for a side not facing the target); simplify collinear points; spread ports per (card, side) by the next point's coordinate (gap min(22, 80% side / (n−1))), inserting a jog for single-segment routes whose two ends end up at different offsets; nudge interior segments: group by axis, same free channel and overlapping extent, order by neighbour points, spread around the channel centre at `min(SEP, width/(n+1))`, never below `MIN_SEP` when room allows.
- [ ] Run `npx vitest run packages/web/test/gutter.test.ts` → pass. Commit.

### Task 2: Draw routes on the canvas

**Files:** Modify `Canvas.tsx` (builtEdges memo, labelPlacement), `FloatingEdge.tsx`, `edgeShape.ts`, `flow.ts` (`toFlowEdge` data); Test `packages/web/test/canvas-routes.test.tsx` and `edge-labels.test.ts`.

**Interfaces — Consumes:** `routeArrows`. **Produces:** `stepObstacles(nodes, rects, parentOf): Obstacle[]` (in `gutter.ts`); `polylineShape(points: Pt[]): EdgeShape` (in `edgeShape.ts`; `at` walks the polyline, `preferred` = middle of the longest segment); step edge `data.route: Pt[]` and `data.routeEnds: [Rect, Rect]`.

- [ ] Tests: built step edges carry `data.route` (orthogonal, ≥ 2 points); `polylineShape` `at(0)`/`at(1)` are the ends and `preferred` lies on the longest segment; FloatingEdge draws the route when the end rects equal `routeEnds`, else today's shape.
- [ ] Implement, with labels placed on the same shapes the arrows draw. Remove `assignLanes`/`assignPorts` use for steps (keep for helpers if still used).
- [ ] Full `npx vitest run` and `npx tsc -p packages/web --noEmit` → pass. Commit.

### Task 3: Widen crowded gaps

**Files:** Modify `gutter.ts` (`widenChannels`), `Canvas.tsx` (`layOut` for flows); Test `gutter.test.ts`.

**Interfaces — Produces:** `widenChannels(boxes: Record<string, Box>, nodes, sizeOf, routes): Record<string, Box>` — for each bundle needing more room than its channel has (`n × SEP + 2 × MARGIN`), inserts the deficit at the channel centre: everything right of (below) it moves, boxes spanning it grow; returns relative boxes like `flowLayout`.

- [ ] Tests: four arrows through a 30px gap → gap grows to ≥ 4 × 24 + 16, cards right of it shift, the lane spanning it grows; a gap with enough room is unchanged; parent/child relative positions stay consistent.
- [ ] Implement; flows layout = flowLayout → route → widen → (Canvas routes again from the widened layout).
- [ ] Full tests and tsc → pass. Commit.

### Task 4: Verify and ship

- [ ] Build, load the demo shop (`node scripts/readme-screenshots.mjs`) and the real graph in the browser: no arrow over a card or header, no long outer detours, bundles readable. Check drag, story, lenses, focus.
- [ ] Regenerate README screenshots; commit.
