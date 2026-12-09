import ELK from 'elkjs/lib/elk.bundled.js';
import type { ElkNode, ElkExtendedEdge } from 'elkjs/lib/elk-api';
import type { CanvasEdge, CanvasNode } from './canvas';

export interface Box { x: number; y: number; width: number; height: number }
export interface SavedPos { x: number; y: number; collapsed?: boolean }
export type SavedLayout = Record<string, SavedPos>;
export type MergedBox = { x: number; y: number; width?: number; height?: number };

const SIBLING_GAP = 40;
const PARENT_PADDING = 20;
/** Top inset inside a frame, reserved for its header row (kind icon, name, description, progress). */
export const FRAME_HEADER_PAD = 56;
const FRAME_PADDING = `[top=${FRAME_HEADER_PAD},left=16,bottom=16,right=16]`;
const elk = new ELK();

/** ELK layered layout, nested by parentId. Positions are relative to the parent (React Flow sub-flow convention). */
export async function autoLayout(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  sizes: (n: CanvasNode) => { width: number; height: number },
): Promise<Record<string, Box>> {
  const known = new Set(nodes.map((n) => n.id));
  const elkNodes = new Map<string, ElkNode>();
  for (const n of nodes) {
    const { width, height } = sizes(n);
    elkNodes.set(n.id, { id: n.id, width, height });
  }
  const root: ElkNode = {
    id: '__root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'DOWN',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.padding': `[top=${PARENT_PADDING},left=${PARENT_PADDING},bottom=${PARENT_PADDING},right=${PARENT_PADDING}]`,
      'elk.spacing.nodeNode': '30',
      'elk.layered.spacing.nodeNodeBetweenLayers': '50',
    },
    children: [],
    edges: [],
  };
  for (const n of nodes) {
    const e = elkNodes.get(n.id)!;
    const parent = n.parentId !== undefined && known.has(n.parentId) && n.parentId !== n.id ? elkNodes.get(n.parentId)! : root;
    (parent.children ??= []).push(e);
  }
  for (const e of elkNodes.values()) if ((e.children?.length ?? 0) > 0) e.layoutOptions = { 'elk.padding': FRAME_PADDING };
  // Guard against parent cycles: anything not reachable from root would be silently lost.
  const reachable = new Set<string>();
  const walk = (e: ElkNode) => { for (const c of e.children ?? []) { reachable.add(c.id); walk(c); } };
  walk(root);
  for (const n of nodes) if (!reachable.has(n.id)) { (root.children ??= []).push(elkNodes.get(n.id)!); walk(elkNodes.get(n.id)!); }

  root.edges = edges
    .filter((e) => known.has(e.from) && known.has(e.to) && e.from !== e.to)
    .map((e): ElkExtendedEdge => ({ id: e.id, sources: [e.from], targets: [e.to] }));

  const laid = await elk.layout(root);
  const out: Record<string, Box> = {};
  const collect = (e: ElkNode) => {
    for (const c of e.children ?? []) {
      out[c.id] = { x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 0, height: c.height ?? 0 };
      collect(c);
    }
  };
  collect(laid);
  return out;
}

export function collapsedIds(saved: SavedLayout): Set<string> {
  return new Set(Object.keys(saved).filter((id) => saved[id].collapsed === true));
}

/**
 * Saved positions win. Nodes without one keep their auto position but are shifted to the right of the right-most
 * saved sibling (40px gap). Parents grow (never shrink) to contain their children.
 */
export function mergeLayout(
  auto: Record<string, Box>,
  saved: SavedLayout,
  nodes: CanvasNode[],
): Record<string, MergedBox> {
  const present = nodes.filter((n) => Object.hasOwn(auto, n.id));
  const ids = new Set(present.map((n) => n.id));
  const parentOf = (n: CanvasNode) => (n.parentId !== undefined && ids.has(n.parentId) ? n.parentId : null);
  const depthOf = (n: CanvasNode) => {
    let d = 0; let cur = parentOf(n); const seen = new Set<string>([n.id]);
    while (cur !== null && !seen.has(cur)) { seen.add(cur); d++; cur = parentOf(present.find((p) => p.id === cur)!); }
    return d;
  };
  const depth = new Map(present.map((n) => [n.id, depthOf(n)]));
  const maxDepth = Math.max(0, ...depth.values());

  const out: Record<string, Box> = {};
  for (const n of present) out[n.id] = { ...auto[n.id] };

  const childrenOf = (pid: string | null) => present.filter((n) => parentOf(n) === pid);
  const hasSaved = (id: string) => Object.hasOwn(saved, id);

  for (let d = maxDepth; d >= 0; d--) {
    const level = present.filter((n) => depth.get(n.id) === d);
    const groups = new Map<string | null, CanvasNode[]>();
    for (const n of level) {
      const k = parentOf(n);
      groups.set(k, [...(groups.get(k) ?? []), n]);
    }
    for (const sibs of groups.values()) {
      const savedSibs = sibs.filter((s) => hasSaved(s.id));
      for (const s of savedSibs) { out[s.id].x = saved[s.id].x; out[s.id].y = saved[s.id].y; }
      const fresh = sibs.filter((s) => !hasSaved(s.id));
      if (savedSibs.length > 0 && fresh.length > 0) {
        const right = Math.max(...savedSibs.map((s) => out[s.id].x + out[s.id].width));
        const minX = Math.min(...fresh.map((s) => auto[s.id].x));
        for (const s of fresh) out[s.id].x = right + SIBLING_GAP + (auto[s.id].x - minX);
      }
    }
    // Grow the parents of this level's nodes now that all their children are placed.
    const parents = new Set(level.map(parentOf).filter((p): p is string => p !== null));
    for (const p of parents) {
      const kids = childrenOf(p);
      const dx = Math.max(0, PARENT_PADDING - Math.min(...kids.map((k) => out[k.id].x)));
      const dy = Math.max(0, FRAME_HEADER_PAD - Math.min(...kids.map((k) => out[k.id].y)));
      if (dx > 0 || dy > 0) for (const k of kids) { out[k.id].x += dx; out[k.id].y += dy; }
      const w = Math.max(...kids.map((k) => out[k.id].x + out[k.id].width)) + PARENT_PADDING;
      const h = Math.max(...kids.map((k) => out[k.id].y + out[k.id].height)) + PARENT_PADDING;
      out[p].width = Math.max(out[p].width, w);
      out[p].height = Math.max(out[p].height, h);
    }
  }
  return out;
}

/**
 * Positions to save when the user drops a dragged node. Besides the dragged node, every drawn node that has no
 * saved position yet is pinned where it is drawn now: otherwise `mergeLayout` would treat those siblings as fresh
 * and push them to the right of the saved one.
 */
export function dragPositions(
  drawn: Record<string, MergedBox>,
  saved: SavedLayout,
  collapsed: ReadonlySet<string>,
  id: string,
  pos: { x: number; y: number },
): SavedLayout {
  const entry = (nid: string, p: { x: number; y: number }): SavedPos =>
    ({ x: p.x, y: p.y, ...(collapsed.has(nid) ? { collapsed: true } : {}) });
  const out: SavedLayout = {};
  for (const [nid, b] of Object.entries(drawn)) {
    if (nid !== id && !Object.hasOwn(saved, nid)) out[nid] = entry(nid, b);
  }
  out[id] = entry(id, pos);
  return out;
}
