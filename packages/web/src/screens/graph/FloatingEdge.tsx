import { createContext, useCallback, useContext } from 'react';
import { BaseEdge, Position, getBezierPath, useEqualSelector, useNodesStore, type EdgeProps, type InternalNode, type NodesStore } from '@xyflow/react';
import { facingSides, labelFraction, pointOnCubic, type Point, type Rect, type Side } from './floating';
import { blocksStraight, detourRoute, obstacleIndex, roundedPath, type Ports } from './routing';

const POS: Record<Side, Position> = { top: Position.Top, bottom: Position.Bottom, left: Position.Left, right: Position.Right };

/**
 * Obstacle ids per (from, to) over the drawn node structure (`obstacleIndex`), provided once by the canvas so each
 * floating edge does not re-derive parents and ancestor chains on every node change. Null: derived from the store.
 */
export const FloatingGeometry = createContext<((from: string, to: string) => readonly string[]) | null>(null);

const rectOf = (n: InternalNode): Rect => ({
  x: n.internals.positionAbsolute.x, y: n.internals.positionAbsolute.y,
  width: n.measured.width ?? n.width ?? 0, height: n.measured.height ?? n.height ?? 0,
});

function anchor(r: Rect, side: Side, offset: number): { x: number; y: number } {
  const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
  if (side === 'top') return { x: cx + offset, y: r.y };
  if (side === 'bottom') return { x: cx + offset, y: r.y + r.height };
  if (side === 'left') return { x: r.x, y: cy + offset };
  return { x: r.x + r.width, y: cy + offset };
}

/** What an edge's route depends on: its two boxes and the obstacles on the straight arrow between them. */
interface Geometry { a: Rect; b: Rect; hits: Rect[] }

const sameRect = (p: Rect, q: Rect) => p.x === q.x && p.y === q.y && p.width === q.width && p.height === q.height;
const sameGeometry = (p: Geometry | null, q: Geometry | null): boolean =>
  p === q || (p !== null && q !== null && sameRect(p.a, q.a) && sameRect(p.b, q.b)
    && p.hits.length === q.hits.length && p.hits.every((h, i) => sameRect(h, q.hits[i])));

/** Flow arrows and helper lines: each end sits on the side of its box that faces the other box. */
export function FloatingEdge({ id, source, target, markerEnd, style, label, labelStyle, labelShowBg, labelBgStyle, labelBgPadding, labelBgBorderRadius, data }: EdgeProps) {
  const index = useContext(FloatingGeometry);
  // Re-renders only when this edge's ends or the obstacles on its straight line move (a drag elsewhere is a no-op).
  const select = useCallback((st: NodesStore): Geometry | null => {
    const s = st.nodeLookup.get(source), t = st.nodeLookup.get(target);
    if (s === undefined || t === undefined) return null;
    const a = rectOf(s), b = rectOf(t);
    const ids = index !== null ? index(source, target)
      : obstacleIndex(new Map([...st.nodeLookup.values()].map((n) => [n.id, n.parentId])))(source, target);
    const blocks = blocksStraight(a, b);
    const hits: Rect[] = [];
    const r: Rect = { x: 0, y: 0, width: 0, height: 0 }; // scratch: this runs for every edge on every store update
    for (const nid of ids) {
      const n = st.nodeLookup.get(nid);
      if (n === undefined) continue;
      r.x = n.internals.positionAbsolute.x; r.y = n.internals.positionAbsolute.y;
      r.width = n.measured.width ?? n.width ?? 0; r.height = n.measured.height ?? n.height ?? 0;
      if (blocks(r)) hits.push({ ...r });
    }
    return { a, b, hits };
  }, [index, source, target]);
  const geo = useNodesStore(useEqualSelector(select, sameGeometry));
  if (geo === null) return null;
  const { a, b } = geo;
  const lane = typeof data?.lane === 'number' ? data.lane : 0;
  // Ports were planned on the laid-out boxes; they apply while the arrow still meets the sides they were planned for
  // (a drag that turns it to other sides falls back to the side centres).
  const ports = (data?.ports ?? null) as Ports | null;
  const planned = detourRoute(a, b, geo.hits, lane, ports?.sourceOffset ?? 0, ports?.targetOffset ?? 0);
  const route = planned === null || ports === null || (ports.source === planned.side && ports.target === planned.side)
    ? planned : detourRoute(a, b, geo.hits, lane);
  if (route !== null) {
    const f = labelFraction(lane); // staggered along the lane so neighbouring labels do not collide
    const [u, v] = [route.points[1], route.points[2]];
    return (
      <BaseEdge
        id={id} path={roundedPath(route.points)} labelX={u.x + (v.x - u.x) * f} labelY={u.y + (v.y - u.y) * f} markerEnd={markerEnd} style={style} label={label}
        labelStyle={labelStyle} labelShowBg={labelShowBg} labelBgStyle={labelBgStyle} labelBgPadding={labelBgPadding} labelBgBorderRadius={labelBgBorderRadius}
      />
    );
  }
  const sides = facingSides(a, b);
  const offset = typeof data?.offset === 'number' ? data.offset : 0;
  const fits = ports !== null && ports.source === sides.source && ports.target === sides.target;
  const p = anchor(a, sides.source, fits ? ports.sourceOffset : offset), q = anchor(b, sides.target, fits ? ports.targetOffset : offset);
  const [path] = getBezierPath({
    sourceX: p.x, sourceY: p.y, sourcePosition: POS[sides.source], targetX: q.x, targetY: q.y, targetPosition: POS[sides.target],
  });
  // Label at a slot-dependent point of the curve (control points as React Flow places them for facing sides).
  const dir: Record<Side, Point> = { top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
  const ctl = (pt: Point, side: Side, other: Point): Point => {
    const d = dir[side];
    const dist = (other.x - pt.x) * d.x + (other.y - pt.y) * d.y;
    const k = dist >= 0 ? 0.5 * dist : 25 * Math.sqrt(-dist);
    return { x: pt.x + d.x * k, y: pt.y + d.y * k };
  };
  const slot = typeof data?.slot === 'number' ? data.slot : 0;
  const mid = pointOnCubic(p, ctl(p, sides.source, q), ctl(q, sides.target, p), q, labelFraction(slot));
  const labelX = mid.x, labelY = mid.y;
  return (
    <BaseEdge
      id={id} path={path} labelX={labelX} labelY={labelY} markerEnd={markerEnd} style={style} label={label} labelStyle={labelStyle}
      labelShowBg={labelShowBg} labelBgStyle={labelBgStyle} labelBgPadding={labelBgPadding} labelBgBorderRadius={labelBgBorderRadius}
    />
  );
}
