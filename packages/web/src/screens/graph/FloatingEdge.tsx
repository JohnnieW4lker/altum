import { BaseEdge, Position, getBezierPath, useInternalNode, useNodes, useReactFlow, type EdgeProps, type InternalNode } from '@xyflow/react';
import { facingSides, labelFraction, pointOnCubic, type Point, type Rect, type Side } from './floating';
import { detourRoute, obstaclesFor, roundedPath } from './routing';

const POS: Record<Side, Position> = { top: Position.Top, bottom: Position.Bottom, left: Position.Left, right: Position.Right };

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

/** Flow arrows and helper lines: each end sits on the side of its box that faces the other box. */
export function FloatingEdge({ id, source, target, markerEnd, style, label, labelStyle, labelShowBg, labelBgStyle, labelBgPadding, labelBgBorderRadius, data }: EdgeProps) {
  const s = useInternalNode(source);
  const t = useInternalNode(target);
  const nodes = useNodes();
  const rf = useReactFlow();
  if (s === undefined || t === undefined) return null;
  const a = rectOf(s), b = rectOf(t);
  const parentOf = new Map(nodes.map((n) => [n.id, n.parentId]));
  const obstacles = obstaclesFor(parentOf, source, target).flatMap((nid) => {
    const n = rf.getInternalNode(nid);
    return n === undefined ? [] : [rectOf(n)];
  });
  const lane = typeof data?.lane === 'number' ? data.lane : 0;
  const route = detourRoute(a, b, obstacles, lane);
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
  const p = anchor(a, sides.source, offset), q = anchor(b, sides.target, offset);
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
