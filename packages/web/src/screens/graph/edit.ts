import { isFlowEdge, planDelete, relinkStepsOps, type Doc, type Op } from '@altum/core';
import { UNPLACED_ID, type CanvasNode } from '../../model/canvas';

const ARCH = 'arch:';

/**
 * Parent to apply after dropping `draggedId` onto `intersecting` canvas ids: the deepest container (frame, or an
 * empty block card) that is not the node itself or one of its descendants. `null` = keep the current parent
 * (dropped on empty canvas, on itself, or already inside the target). Arch frames themselves never reparent (graph only).
 */
export function reparentTarget(
  draggedId: string,
  intersecting: readonly string[],
  nodes: readonly CanvasNode[],
  currentParentId: string | null,
  /** Architecture map: every element can contain others, not just frames and blocks. */
  anyContainer = false,
): string | null {
  if ((!anyContainer && draggedId.startsWith(ARCH)) || draggedId === UNPLACED_ID) return null;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const depth = (id: string): number => {
    let d = 0;
    for (let cur = byId.get(id)?.parentId; cur !== undefined && d < 50; cur = byId.get(cur)?.parentId) d++;
    return d;
  };
  const inside = (id: string, ancestor: string): boolean => {
    for (let cur = byId.get(id)?.parentId, i = 0; cur !== undefined && i < 50; cur = byId.get(cur)?.parentId, i++) {
      if (cur === ancestor) return true;
    }
    return false;
  };
  let best: string | null = null;
  for (const id of intersecting) {
    const n = byId.get(id);
    if (n === undefined || id === draggedId || id === UNPLACED_ID) continue;
    if (!(anyContainer || n.kind === 'frame' || n.data.isBlock)) continue;
    if (inside(id, draggedId)) continue;
    if (best === null || depth(id) > depth(best)) best = id;
  }
  return best === null || best === currentParentId ? null : best;
}

/** Whether deleting a node (graph or architecture map) must first ask what to do with its children. */
export function deletePlan(graph: Pick<Doc, 'nodes'>, id: string): { needsDialog: boolean; childCount: number; descendantCount: number } {
  const kids = new Map<string, string[]>();
  for (const n of Object.values(graph.nodes)) {
    if (n.parentId !== null) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n.id]);
  }
  const childCount = kids.get(id)?.length ?? 0;
  const queue = [...(kids.get(id) ?? [])];
  for (let i = 0; i < queue.length; i++) queue.push(...(kids.get(queue[i]) ?? []));
  return { needsDialog: childCount > 0, childCount, descendantCount: queue.length };
}

export const isUndoKey = (e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>): boolean =>
  (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z';

export const isTextTarget = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));

/**
 * Ops for deleting nodes when the delete cascades flow steps away (a proposed class with steps is purged with its
 * edges): the surviving followers are re-linked first, in the same write. Null when no step goes: the caller uses the
 * delete endpoint as before.
 */
export function nodeDeleteOps(doc: Doc, ids: string[], childMode: 'cascade' | 'reparent'): Op[] | null {
  const plan = planDelete(doc, ids, childMode);
  const gone = new Set(plan.flatMap((o) => (o.op === 'removeEdge' && Object.hasOwn(doc.edges, o.id) && isFlowEdge(doc.edges[o.id]) ? [o.id] : [])));
  if (gone.size === 0) return null;
  const relink = relinkStepsOps(doc, gone);
  return relink.length === 0 ? null : [...relink, ...plan];
}
