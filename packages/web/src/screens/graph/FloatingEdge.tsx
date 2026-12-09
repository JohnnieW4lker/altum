import { BaseEdge, Position, getBezierPath, useInternalNode, type EdgeProps, type InternalNode } from '@xyflow/react';
import { facingSides, type Rect, type Side } from './floating';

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
  if (s === undefined || t === undefined) return null;
  const a = rectOf(s), b = rectOf(t);
  const sides = facingSides(a, b);
  const offset = typeof data?.offset === 'number' ? data.offset : 0;
  const p = anchor(a, sides.source, offset), q = anchor(b, sides.target, offset);
  const [path, labelX, labelY] = getBezierPath({
    sourceX: p.x, sourceY: p.y, sourcePosition: POS[sides.source], targetX: q.x, targetY: q.y, targetPosition: POS[sides.target],
  });
  return (
    <BaseEdge
      id={id} path={path} labelX={labelX} labelY={labelY} markerEnd={markerEnd} style={style} label={label} labelStyle={labelStyle}
      labelShowBg={labelShowBg} labelBgStyle={labelBgStyle} labelBgPadding={labelBgPadding} labelBgBorderRadius={labelBgBorderRadius}
    />
  );
}
