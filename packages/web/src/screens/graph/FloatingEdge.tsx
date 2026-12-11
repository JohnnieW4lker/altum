import { createContext, useCallback, useContext } from 'react';
import { BaseEdge, EdgeLabelRenderer, useEqualSelector, useNodesStore, type EdgeProps, type InternalNode, type NodesStore } from '@xyflow/react';
import type { Rect } from './floating';
import { edgeShape, polylineShape } from './edgeShape';
import { blocksStraight, obstacleIndex, type Ports, type Pt } from './routing';

/**
 * Obstacle ids per (from, to) over the drawn node structure (`obstacleIndex`), provided once by the canvas so each
 * floating edge does not re-derive parents and ancestor chains on every node change. Null: derived from the store.
 */
export const FloatingGeometry = createContext<((from: string, to: string) => readonly string[]) | null>(null);

/** Clicking an arrow's label acts like clicking the arrow (the label lives outside the arrow's SVG). */
export const EdgeLabelClick = createContext<((id: string) => void) | null>(null);

const rectOf = (n: InternalNode): Rect => ({
  x: n.internals.positionAbsolute.x, y: n.internals.positionAbsolute.y,
  width: n.measured.width ?? n.width ?? 0, height: n.measured.height ?? n.height ?? 0,
});

/** What an edge's route depends on: its two boxes and the obstacles on the straight arrow between them. */
interface Geometry { a: Rect; b: Rect; hits: Rect[] }

const sameRect = (p: Rect, q: Rect) => p.x === q.x && p.y === q.y && p.width === q.width && p.height === q.height;
const sameGeometry = (p: Geometry | null, q: Geometry | null): boolean =>
  p === q || (p !== null && q !== null && sameRect(p.a, q.a) && sameRect(p.b, q.b)
    && p.hits.length === q.hits.length && p.hits.every((h, i) => sameRect(h, q.hits[i])));

/** Flow arrows and helper lines: each end sits on the side of its box that faces the other box. */
export function FloatingEdge({ id, source, target, markerEnd, style, label, data }: EdgeProps) {
  const index = useContext(FloatingGeometry);
  const onLabelClick = useContext(EdgeLabelClick);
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
  const lane = typeof data?.lane === 'number' ? data.lane : 0;
  const slot = typeof data?.slot === 'number' ? data.slot : 0;
  const offset = typeof data?.offset === 'number' ? data.offset : 0;
  const ports = (data?.ports ?? null) as Ports | null;
  // The canvas routes every step together (gutter router); while an end is dragged away from where it was routed,
  // the arrow falls back to its own shape until the layout settles and the canvas routes again.
  const route = Array.isArray(data?.route) ? (data.route as Pt[]) : null;
  const routeEnds = (data?.routeEnds ?? null) as [Rect, Rect] | null;
  const near = (p: Rect, q: Rect) => Math.abs(p.x - q.x) < 0.5 && Math.abs(p.y - q.y) < 0.5 && Math.abs(p.width - q.width) < 0.5 && Math.abs(p.height - q.height) < 0.5;
  const shape = route !== null && routeEnds !== null && near(geo.a, routeEnds[0]) && near(geo.b, routeEnds[1])
    ? polylineShape(route) : edgeShape(geo.a, geo.b, geo.hits, lane, ports, offset, slot);
  // The canvas picks where the label sits along the arrow (off cards and other labels); it follows the arrow when
  // a box is dragged.
  const t = typeof data?.labelT === 'number' ? data.labelT : shape.preferred;
  const at = shape.at(t);
  const cls = typeof data?.cls === 'string' ? data.cls : '';
  const flowColor = (style as Record<string, unknown> | undefined)?.['--flow-color'] as string | undefined;
  return (
    <>
      <BaseEdge id={id} path={shape.path} markerEnd={markerEnd} style={style} />
      {typeof label === 'string' && label !== '' && (
        // Labels live in the HTML layer above every line, so no arrow is ever drawn across one.
        <EdgeLabelRenderer>
          <div
            className={`edge-label nopan ${cls}`} title={label}
            onClick={onLabelClick !== null ? () => onLabelClick(id) : undefined}
            style={{ transform: `translate(-50%, -50%) translate(${at.x}px, ${at.y}px)`, ...(flowColor !== undefined ? { ['--flow-color' as string]: flowColor } : {}) }}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
