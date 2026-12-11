import { getBezierPath, Position } from '@xyflow/react';
import { facingSides, labelFraction, pointOnCubic, type Point, type Rect, type Side } from './floating';
import { detourRoute, roundedPath, type Ports } from './routing';

const POS: Record<Side, Position> = { top: Position.Top, bottom: Position.Bottom, left: Position.Left, right: Position.Right };
const DIR: Record<Side, Point> = { top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };

function anchor(r: Rect, side: Side, offset: number): Point {
  const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
  if (side === 'top') return { x: cx + offset, y: r.y };
  if (side === 'bottom') return { x: cx + offset, y: r.y + r.height };
  if (side === 'left') return { x: r.x, y: cy + offset };
  return { x: r.x + r.width, y: cy + offset };
}

/** A drawn arrow: its SVG path, the point at parameter t (0..1) of the stretch a label may sit on, and the default t. */
export interface EdgeShape { path: string; at: (t: number) => Point; preferred: number }

/**
 * The shape of a floating arrow between boxes `a` and `b`. With boxes in the way (`hits`) it detours along lane
 * `lane` (its label on the long middle run); otherwise it is a curve between the facing sides. `ports` (planned end
 * shifts) apply while the arrow still meets the sides they were planned for; else `offset` (pair shift) is used.
 */
export function edgeShape(a: Rect, b: Rect, hits: readonly Rect[], lane: number, ports: Ports | null, offset: number, slot: number): EdgeShape {
  const planned = detourRoute(a, b, hits, lane, ports?.sourceOffset ?? 0, ports?.targetOffset ?? 0);
  const route = planned === null || ports === null || (ports.source === planned.side && ports.target === planned.side)
    ? planned : detourRoute(a, b, hits, lane);
  if (route !== null) {
    const [u, v] = [route.points[1], route.points[2]];
    return {
      path: roundedPath(route.points),
      at: (t) => ({ x: u.x + (v.x - u.x) * t, y: u.y + (v.y - u.y) * t }),
      preferred: labelFraction(lane),
    };
  }
  const sides = facingSides(a, b);
  const fits = ports !== null && ports.source === sides.source && ports.target === sides.target;
  const p = anchor(a, sides.source, fits ? ports.sourceOffset : offset), q = anchor(b, sides.target, fits ? ports.targetOffset : offset);
  const [path] = getBezierPath({
    sourceX: p.x, sourceY: p.y, sourcePosition: POS[sides.source], targetX: q.x, targetY: q.y, targetPosition: POS[sides.target],
  });
  // Control points as React Flow places them for facing sides, so `at` follows the drawn curve.
  const ctl = (pt: Point, side: Side, other: Point): Point => {
    const d = DIR[side];
    const dist = (other.x - pt.x) * d.x + (other.y - pt.y) * d.y;
    const k = dist >= 0 ? 0.5 * dist : 25 * Math.sqrt(-dist);
    return { x: pt.x + d.x * k, y: pt.y + d.y * k };
  };
  const c1 = ctl(p, sides.source, q), c2 = ctl(q, sides.target, p);
  return { path, at: (t) => pointOnCubic(p, c1, c2, q, t), preferred: labelFraction(slot) };
}

const overlap = (p: Rect, q: Rect, pad: number): number => {
  const w = Math.min(p.x + p.width, q.x + q.width) - Math.max(p.x, q.x) + pad;
  const h = Math.min(p.y + p.height, q.y + q.height) - Math.max(p.y, q.y) + pad;
  return w > 0 && h > 0 ? w * h : 0;
};

/** Candidate positions along an arrow: its preferred t first, then outwards in steps, kept off the very ends. */
export function labelCandidates(preferred: number): number[] {
  const out = [preferred];
  for (let k = 1; k <= 9; k++) {
    for (const t of [preferred - 0.08 * k, preferred + 0.08 * k]) if (t >= 0.08 && t <= 0.92) out.push(t);
  }
  return out;
}

/**
 * Where each label sits along its arrow (t), placed greedily in the given order: the first candidate whose label box
 * touches no card and no label placed before it; when every candidate touches something, the one touching least.
 */
export function placeLabels(
  items: readonly { id: string; shape: Pick<EdgeShape, 'at' | 'preferred'>; width: number; height: number }[],
  cards: readonly Rect[],
): Map<string, number> {
  const placed: Rect[] = [];
  const out = new Map<string, number>();
  for (const it of items) {
    let best = it.shape.preferred, bestCost = Infinity, bestBox: Rect | null = null;
    for (const t of labelCandidates(it.shape.preferred)) {
      const c = it.shape.at(t);
      const box = { x: c.x - it.width / 2, y: c.y - it.height / 2, width: it.width, height: it.height };
      let cost = 0;
      for (const r of cards) cost += overlap(box, r, 4);
      for (const r of placed) cost += overlap(box, r, 2);
      if (cost < bestCost) { best = t; bestCost = cost; bestBox = box; }
      if (cost === 0) break;
    }
    out.set(it.id, best);
    if (bestBox !== null) placed.push(bestBox);
  }
  return out;
}

/** The shape of a routed arrow (an orthogonal polyline): rounded corners, `at` walks the whole line, the label prefers the middle of its longest run. */
export function polylineShape(pts: readonly Point[]): EdgeShape {
  const lens = pts.slice(1).map((p, i) => Math.abs(p.x - pts[i].x) + Math.abs(p.y - pts[i].y));
  const total = lens.reduce((t, l) => t + l, 0);
  const at = (t: number): Point => {
    if (total === 0) return { ...pts[0] };
    let d = Math.min(Math.max(t, 0), 1) * total;
    for (let i = 0; i < lens.length; i++) {
      if (d <= lens[i] || i === lens.length - 1) {
        const k = lens[i] === 0 ? 0 : Math.min(d / lens[i], 1);
        return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * k, y: pts[i].y + (pts[i + 1].y - pts[i].y) * k };
      }
      d -= lens[i];
    }
    return { ...pts[pts.length - 1] };
  };
  let longest = 0;
  lens.forEach((l, i) => { if (l > lens[longest]) longest = i; });
  const before = lens.slice(0, longest).reduce((t, l) => t + l, 0);
  return { path: roundedPath(pts), at, preferred: total === 0 ? 0.5 : (before + lens[longest] / 2) / total };
}
