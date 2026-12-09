import ELK from 'elkjs/lib/elk.bundled.js';
import type { ElkNode, ElkExtendedEdge } from 'elkjs/lib/elk-api';
import type { CanvasEdge, CanvasNode } from './canvas';

export interface Box { x: number; y: number; width: number; height: number }
export interface SavedPos { x: number; y: number; collapsed?: boolean }
export type SavedLayout = Record<string, SavedPos>;
export type MergedBox = { x: number; y: number; width?: number; height?: number };

export type Spacing = 'compact' | 'normal' | 'roomy';
/** Gap in px between neighbouring boxes; boxes in successive layers get 1.5× that. */
export const SPACING: Record<Spacing, number> = { compact: 30, normal: 60, roomy: 100 };
const SPACING_KEY = 'altum.spacing';

/** The user's spacing choice, kept in this browser for every graph. */
export function loadSpacing(): Spacing {
  try {
    const v = localStorage.getItem(SPACING_KEY);
    return v !== null && Object.hasOwn(SPACING, v) ? (v as Spacing) : 'normal';
  } catch {
    return 'normal';
  }
}

export function saveSpacing(s: Spacing): void {
  try { localStorage.setItem(SPACING_KEY, s); } catch { /* storage unavailable: choice lasts this page only */ }
}

export const PARENT_PADDING = 20;
/** Top inset inside a frame, reserved for its header row (kind icon, name, description, progress). */
export const FRAME_HEADER_PAD = 56;
const FRAME_PADDING = `[top=${FRAME_HEADER_PAD},left=16,bottom=16,right=16]`;
const elk = new ELK();

/** ELK layered layout, nested by parentId. Positions are relative to the parent (React Flow sub-flow convention). */
export async function autoLayout(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  sizes: (n: CanvasNode) => { width: number; height: number },
  gap: number = SPACING.normal,
): Promise<Record<string, Box>> {
  const spacing = { 'elk.spacing.nodeNode': String(gap), 'elk.layered.spacing.nodeNodeBetweenLayers': String(Math.round(gap * 1.5)) };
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
      ...spacing,
    },
    children: [],
    edges: [],
  };
  for (const n of nodes) {
    const e = elkNodes.get(n.id)!;
    const parent = n.parentId !== undefined && known.has(n.parentId) && n.parentId !== n.id ? elkNodes.get(n.parentId)! : root;
    (parent.children ??= []).push(e);
  }
  for (const e of elkNodes.values()) if ((e.children?.length ?? 0) > 0) e.layoutOptions = { 'elk.padding': FRAME_PADDING, ...spacing };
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
 * Saved siblings may overlap once one of them is drawn bigger than when it was pinned (a closed box opened to its
 * ELK size). Resolve that among the saved siblings: taken top-left first, each box that overlaps an earlier one
 * moves right or down (whichever is shorter and allowed: right only if it starts at or right of the other's left
 * edge, down only if at or below its top edge). Boxes only move right/down, so nothing above or left of a grown box,
 * and nothing that does not overlap, moves. Drawn positions only: the saved layout is not changed.
 */
function pushApart(boxes: Box[], gap: number): void {
  const order = [...boxes].sort((p, q) => p.x + p.y - (q.x + q.y) || p.y - q.y || p.x - q.x);
  for (let i = 1; i < order.length; i++) {
    const b = order[i];
    for (let guard = 0; guard <= i; guard++) {
      let moved = false;
      for (let j = 0; j < i; j++) {
        const a = order[j];
        if (!(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height)) continue;
        const right = b.x >= a.x ? a.x + a.width + gap - b.x : Infinity;
        const down = b.y >= a.y ? a.y + a.height + gap - b.y : Infinity;
        if (right <= down) b.x += right; else b.y += down;
        moved = true;
      }
      if (!moved) break;
    }
  }
}

/**
 * Saved positions win. Nodes without one keep their auto position but are shifted to the right of the right-most
 * saved sibling (by `gap`). Saved siblings a grown box would overlap are pushed right/down (`pushApart`). Parents
 * grow (never shrink) to contain their children.
 */
export function mergeLayout(
  auto: Record<string, Box>,
  saved: SavedLayout,
  nodes: CanvasNode[],
  gap: number = SPACING.normal,
): Record<string, MergedBox> {
  const present = nodes.filter((n) => Object.hasOwn(auto, n.id));
  const ids = new Set(present.map((n) => n.id));
  const parentOf = new Map<string, string | null>(
    present.map((n) => [n.id, n.parentId !== undefined && ids.has(n.parentId) ? n.parentId : null]),
  );
  const depth = new Map<string, number>();
  for (const n of present) {
    let d = 0; let cur = parentOf.get(n.id)!; const seen = new Set<string>([n.id]);
    while (cur !== null && !seen.has(cur)) { seen.add(cur); d++; cur = parentOf.get(cur)!; }
    depth.set(n.id, d);
  }
  const maxDepth = Math.max(0, ...depth.values());

  const out: Record<string, Box> = {};
  for (const n of present) out[n.id] = { ...auto[n.id] };

  const kidsOf = new Map<string | null, CanvasNode[]>();
  const byDepth: CanvasNode[][] = Array.from({ length: maxDepth + 1 }, () => []);
  for (const n of present) {
    const k = parentOf.get(n.id)!;
    const list = kidsOf.get(k);
    if (list === undefined) kidsOf.set(k, [n]); else list.push(n);
    byDepth[depth.get(n.id)!].push(n);
  }
  const hasSaved = (id: string) => Object.hasOwn(saved, id);

  for (let d = maxDepth; d >= 0; d--) {
    const level = byDepth[d];
    const groups = new Map<string | null, CanvasNode[]>();
    for (const n of level) {
      const k = parentOf.get(n.id)!;
      const list = groups.get(k);
      if (list === undefined) groups.set(k, [n]); else list.push(n);
    }
    for (const sibs of groups.values()) {
      const savedSibs = sibs.filter((s) => hasSaved(s.id));
      for (const s of savedSibs) { out[s.id].x = saved[s.id].x; out[s.id].y = saved[s.id].y; }
      pushApart(savedSibs.map((s) => out[s.id]), gap);
      const fresh = sibs.filter((s) => !hasSaved(s.id));
      if (savedSibs.length > 0 && fresh.length > 0) {
        const right = Math.max(...savedSibs.map((s) => out[s.id].x + out[s.id].width));
        const minX = Math.min(...fresh.map((s) => auto[s.id].x));
        for (const s of fresh) out[s.id].x = right + gap + (auto[s.id].x - minX);
      }
    }
    // Grow the parents of this level's nodes now that all their children are placed.
    const parents = new Set(level.map((n) => parentOf.get(n.id)!).filter((p): p is string => p !== null));
    for (const p of parents) {
      const kids = kidsOf.get(p)!;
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
