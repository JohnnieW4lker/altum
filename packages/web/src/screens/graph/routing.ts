import { facingSides, type Rect } from './floating';
export type { Rect };

export interface Pt { x: number; y: number }
export type LaneSide = 'right' | 'left' | 'top' | 'bottom';
export interface Route { points: Pt[]; label: Pt; side: LaneSide }

export const OBSTACLE_MARGIN = 8;
export const LANE_CLEARANCE = 24;
export const LANE_GAP = 18;
export const CORNER = 8;

/** Whether the segment p–q touches the rectangle inflated by `margin` (slab test). */
export function segmentHitsRect(p: Pt, q: Pt, r: Rect, margin = OBSTACLE_MARGIN): boolean {
  const minX = r.x - margin, maxX = r.x + r.width + margin, minY = r.y - margin, maxY = r.y + r.height + margin;
  let t0 = 0, t1 = 1;
  const dx = q.x - p.x, dy = q.y - p.y;
  for (const [d, lo, hi, o] of [[dx, minX, maxX, p.x], [dy, minY, maxY, p.y]] as const) {
    if (d === 0) {
      if (o < lo || o > hi) return false;
    } else {
      let a = (lo - o) / d, b = (hi - o) / d;
      if (a > b) [a, b] = [b, a];
      t0 = Math.max(t0, a);
      t1 = Math.min(t1, b);
      if (t0 > t1) return false;
    }
  }
  return true;
}

/** Per id: the id itself and its ancestors (cycle-safe). Built once per node structure, shared by every arrow. */
export function ancestorSets(parentOf: ReadonlyMap<string, string | undefined>): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const id of parentOf.keys()) out.set(id, chainOf(parentOf, id));
  return out;
}

function chainOf(parentOf: ReadonlyMap<string, string | undefined>, id: string): Set<string> {
  const out = new Set<string>();
  for (let c: string | undefined = id; c !== undefined && !out.has(c); c = parentOf.get(c)) out.add(c);
  return out;
}

/**
 * Ids that can block an arrow between `from` and `to`: everything but the two ends, their ancestors and descendants.
 * `anc` (from `ancestorSets`) avoids walking every candidate's parent chain per call.
 */
export function obstaclesFor(
  parentOf: ReadonlyMap<string, string | undefined>, from: string, to: string, anc: ReadonlyMap<string, ReadonlySet<string>> = ancestorSets(parentOf),
): string[] {
  const chain = (id: string): ReadonlySet<string> => anc.get(id) ?? chainOf(parentOf, id);
  const cf = chain(from), ct = chain(to);
  const out: string[] = [];
  for (const id of parentOf.keys()) {
    if (cf.has(id) || ct.has(id)) continue;
    const c = chain(id);
    if (!c.has(from) && !c.has(to)) out.push(id); // not a descendant of an end
  }
  return out;
}

/** Cached `obstaclesFor` per (from, to) over one node structure: what each floating edge reads instead of re-deriving it. */
export function obstacleIndex(parentOf: ReadonlyMap<string, string | undefined>): (from: string, to: string) => readonly string[] {
  const anc = ancestorSets(parentOf);
  const cache = new Map<string, string[]>();
  return (from, to) => {
    const key = `${from}\u0000${to}`;
    let ids = cache.get(key);
    if (ids === undefined) cache.set(key, (ids = obstaclesFor(parentOf, from, to, anc)));
    return ids;
  };
}

const transposeRect = (r: Rect): Rect => ({ x: r.y, y: r.x, width: r.height, height: r.width });
const transposePt = (p: Pt): Pt => ({ x: p.y, y: p.x });

interface Plan { side: 'right' | 'left'; union: Rect }

/** Vertical-lane planning for stacked boxes (`a` above or below `b`). */
function verticalEnds(a: Rect, b: Rect): [Pt, Pt] {
  const { source, target } = facingSides(a, b);
  const sy = source === 'bottom' ? a.y + a.height : a.y, ty = target === 'top' ? b.y : b.y + b.height;
  return [{ x: a.x + a.width / 2, y: sy }, { x: b.x + b.width / 2, y: ty }];
}

function plan(a: Rect, b: Rect, obstacles: readonly Rect[]): Plan | null {
  const [p, q] = verticalEnds(a, b);
  const hit = obstacles.filter((o) => segmentHitsRect(p, q, o));
  if (hit.length === 0) return null;
  const all = [a, b, ...hit];
  const x0 = Math.min(...all.map((r) => r.x)), x1 = Math.max(...all.map((r) => r.x + r.width));
  const y0 = Math.min(...all.map((r) => r.y)), y1 = Math.max(...all.map((r) => r.y + r.height));
  const union = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  const len = (laneX: number, ax: number, bx: number) => Math.abs(laneX - ax) + Math.abs(laneX - bx);
  const right = len(x1 + LANE_CLEARANCE, a.x + a.width, b.x + b.width);
  const left = len(x0 - LANE_CLEARANCE, a.x, b.x);
  return { side: left < right ? 'left' : 'right', union };
}

function build(a: Rect, b: Rect, pl: Plan, lane: number, offA: number, offB: number): Route {
  const laneX = pl.side === 'right' ? pl.union.x + pl.union.width + LANE_CLEARANCE + lane * LANE_GAP : pl.union.x - LANE_CLEARANCE - lane * LANE_GAP;
  const ax = pl.side === 'right' ? a.x + a.width : a.x, bx = pl.side === 'right' ? b.x + b.width : b.x;
  const ay = a.y + a.height / 2 + offA, by = b.y + b.height / 2 + offB;
  return {
    points: [{ x: ax, y: ay }, { x: laneX, y: ay }, { x: laneX, y: by }, { x: bx, y: by }],
    label: { x: laneX, y: (ay + by) / 2 },
    side: pl.side,
  };
}

const isHorizontal = (a: Rect, b: Rect) => facingSides(a, b).source === 'left' || facingSides(a, b).source === 'right';

/** Ends of the straight arrow `detourRoute` tests for obstacles (side centres; transposed for boxes side by side). */
function straightEnds(a: Rect, b: Rect): [Pt, Pt] {
  if (!isHorizontal(a, b)) return verticalEnds(a, b);
  const [p, q] = verticalEnds(transposeRect(a), transposeRect(b));
  return [transposePt(p), transposePt(q)];
}

/**
 * Whether an obstacle lies on the straight arrow between `a` and `b`. Only such obstacles shape `detourRoute`, so
 * `detourRoute(a, b, obstacles.filter(blocksStraight(a, b)), lane)` equals `detourRoute(a, b, obstacles, lane)`.
 * (The slab test is symmetric in x/y, so testing in untransposed space matches the transposed plan.)
 */
export function blocksStraight(a: Rect, b: Rect): (r: Rect) => boolean {
  const [p, q] = straightEnds(a, b);
  return (r) => segmentHitsRect(p, q, r);
}

/**
 * A detour around obstacles in the way of the straight arrow, or null when the way is clear. Stacked boxes detour
 * through a vertical lane on the right/left; boxes side by side through a horizontal lane below/above.
 */
export function detourRoute(a: Rect, b: Rect, obstacles: readonly Rect[], lane: number, offA = 0, offB = 0): Route | null {
  if (isHorizontal(a, b)) {
    const ta = transposeRect(a), tb = transposeRect(b), to = obstacles.map(transposeRect);
    const pl = plan(ta, tb, to);
    if (pl === null) return null;
    const r = build(ta, tb, pl, lane, offA, offB);
    return { points: r.points.map(transposePt), label: transposePt(r.label), side: r.side === 'right' ? 'bottom' : 'top' };
  }
  const pl = plan(a, b, obstacles);
  return pl === null ? null : build(a, b, pl, lane, offA, offB);
}

/** Lane index per detouring arrow, in id order within each lane side; arrows with a clear way get no entry. */
export function assignLanes(
  edges: readonly { id: string; from: string; to: string }[], rects: ReadonlyMap<string, Rect>, parentOf: ReadonlyMap<string, string | undefined>,
): Map<string, number> {
  const bySide = new Map<LaneSide, string[]>();
  const anc = ancestorSets(parentOf);
  for (const e of edges) {
    const a = rects.get(e.from), b = rects.get(e.to);
    if (a === undefined || b === undefined) continue;
    const obs = obstaclesFor(parentOf, e.from, e.to, anc).flatMap((id) => (rects.has(id) ? [rects.get(id)!] : []));
    const route = detourRoute(a, b, obs, 0);
    if (route === null) continue;
    const list = bySide.get(route.side);
    if (list === undefined) bySide.set(route.side, [e.id]); else list.push(e.id);
  }
  const out = new Map<string, number>();
  for (const ids of bySide.values()) ids.sort().forEach((id, i) => out.set(id, i));
  return out;
}

/** Where an arrow meets its two boxes: the side of each and the shift (px) from that side's centre. */
export interface Ports { source: LaneSide; target: LaneSide; sourceOffset: number; targetOffset: number }

/** Preferred distance between arrow ends sharing a side; narrower when the side is short. */
export const PORT_GAP = 22;

/**
 * Ports per arrow so arrows meeting a box on the same side sit side by side instead of on top of each other. Each
 * end takes the side it is drawn from (the facing side, or the lane side of a detour); the ends on one side are
 * ordered by where the other end lies along it (then id, so two arrows between the same boxes run parallel) and
 * spread evenly around the centre, within 80% of the side.
 */
export function assignPorts(
  edges: readonly { id: string; from: string; to: string }[], rects: ReadonlyMap<string, Rect>, parentOf: ReadonlyMap<string, string | undefined>,
): Map<string, Ports> {
  const anc = ancestorSets(parentOf);
  const centre = (r: Rect): Pt => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
  const along = (side: LaneSide, p: Pt) => (side === 'top' || side === 'bottom' ? p.x : p.y);
  const groups = new Map<string, { id: string; end: 'source' | 'target'; key: number }[]>();
  const out = new Map<string, Ports>();
  const add = (node: string, side: LaneSide, id: string, end: 'source' | 'target', key: number) => {
    const g = `${node}\u0000${side}`;
    const list = groups.get(g);
    if (list === undefined) groups.set(g, [{ id, end, key }]); else list.push({ id, end, key });
  };
  for (const e of edges) {
    if (e.from === e.to) continue;
    const a = rects.get(e.from), b = rects.get(e.to);
    if (a === undefined || b === undefined) continue;
    const obs = obstaclesFor(parentOf, e.from, e.to, anc).flatMap((id) => (rects.has(id) ? [rects.get(id)!] : []));
    const route = detourRoute(a, b, obs, 0);
    const sides = route !== null ? { source: route.side, target: route.side } : facingSides(a, b);
    out.set(e.id, { ...sides, sourceOffset: 0, targetOffset: 0 });
    add(e.from, sides.source, e.id, 'source', along(sides.source, centre(b)));
    add(e.to, sides.target, e.id, 'target', along(sides.target, centre(a)));
  }
  for (const [g, list] of groups) {
    if (list.length < 2) continue;
    const [node, side] = g.split('\u0000') as [string, LaneSide];
    const r = rects.get(node)!;
    const len = side === 'top' || side === 'bottom' ? r.width : r.height;
    const gap = Math.min(PORT_GAP, (len * 0.8) / (list.length - 1));
    list.sort((p, q) => p.key - q.key || (p.id < q.id ? -1 : p.id > q.id ? 1 : 0));
    list.forEach((x, i) => {
      const ports = out.get(x.id)!;
      const off = (i - (list.length - 1) / 2) * gap;
      if (x.end === 'source') ports.sourceOffset = off; else ports.targetOffset = off;
    });
  }
  return out;
}

/** SVG path through `points` with rounded corners. */
export function roundedPath(points: readonly Pt[], radius = CORNER): string {
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i - 1], c = points[i], n = points[i + 1];
    const l1 = Math.hypot(c.x - p.x, c.y - p.y), l2 = Math.hypot(n.x - c.x, n.y - c.y);
    const r = Math.min(radius, l1 / 2, l2 / 2);
    const a = { x: c.x + ((p.x - c.x) / l1) * r, y: c.y + ((p.y - c.y) / l1) * r };
    const b = { x: c.x + ((n.x - c.x) / l2) * r, y: c.y + ((n.y - c.y) / l2) * r };
    d += ` L ${a.x} ${a.y} Q ${c.x} ${c.y} ${b.x} ${b.y}`;
  }
  const last = points[points.length - 1];
  return `${d} L ${last.x} ${last.y}`;
}

/** Absolute rectangles and parent index of the laid-out nodes (layout positions are relative to the parent box). */
export function layoutGeometry(
  nodes: readonly { id: string; parentId?: string }[],
  boxes: Readonly<Record<string, { x: number; y: number; width?: number; height?: number }>>,
  sizeOf: (n: never) => { width: number; height: number },
): { rects: Map<string, Rect>; parentOf: Map<string, string | undefined> } {
  const byNode = new Map(nodes.map((n) => [n.id, n]));
  const absOf = (id: string, depth = 0): Pt => {
    const b = boxes[id], parent = byNode.get(id)?.parentId;
    if (parent === undefined || !byNode.has(parent) || !Object.hasOwn(boxes, parent) || depth > 50) return { x: b.x, y: b.y };
    const p = absOf(parent, depth + 1);
    return { x: p.x + b.x, y: p.y + b.y };
  };
  const rects = new Map<string, Rect>();
  for (const n of nodes) {
    if (!Object.hasOwn(boxes, n.id)) continue;
    const size = sizeOf(n as never), p = absOf(n.id);
    rects.set(n.id, { ...p, width: boxes[n.id].width ?? size.width, height: boxes[n.id].height ?? size.height });
  }
  return { rects, parentOf: new Map(nodes.map((n) => [n.id, n.parentId])) };
}
