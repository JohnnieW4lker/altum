import { MarkerType, type Edge } from '@xyflow/react';
import { CLASS_KINDS, type ArchitectureMap, type BranchGraph } from '@altum/core';
import type { CanvasEdge, CanvasModel, CanvasNode } from '../../model/canvas';
import type { DiffMark } from '../../model/diff';

export function edgeLabel(e: CanvasEdge): string {
  const base = e.kinds.join(', ') + (e.count > 1 ? ` ×${e.count}` : '');
  return e.label !== undefined && e.label !== '' ? `${base} · ${e.label}` : base;
}

export function toFlowEdge(e: CanvasEdge, extraClass = ''): Edge {
  const removed = e.status === 'removed';
  const classes = [e.violating ? 'edge-violating' : '', removed ? 'edge-removed' : '', extraClass].filter(Boolean).join(' ');
  return {
    id: e.id, source: e.from, target: e.to, label: edgeLabel(e),
    ...(classes !== '' ? { className: classes } : {}),
    markerEnd: { type: MarkerType.ArrowClosed },
    ...(e.violating
      ? { style: { stroke: '#e5484d', strokeDasharray: '6 4' } }
      : removed ? { style: { strokeDasharray: '2 3', opacity: 0.5 } } : {}),
    ...(removed ? { labelStyle: { textDecoration: 'line-through' } } : {}),
  };
}

const MARK_RANK: Record<DiffMark, number> = { changed: 1, added: 2, removed: 3 };

/**
 * Extra CSS classes for an arrow. A merged `agg:` arrow stands for several original edges: it is highlighted when
 * any member is, and carries the strongest member diff mark (removed > added > changed).
 */
export function edgeMarkClasses(
  e: CanvasEdge, marks: ReadonlyMap<string, DiffMark> | undefined, highlighted: ReadonlySet<string> | undefined,
): string {
  const ids = e.memberIds ?? [e.id];
  let best: DiffMark | undefined;
  for (const id of ids) {
    const m = marks?.get(id);
    if (m !== undefined && (best === undefined || MARK_RANK[m] > MARK_RANK[best])) best = m;
  }
  return [best !== undefined ? `edge-diff-${best}` : '', ids.some((i) => highlighted?.has(i)) ? 'edge-highlighted' : ''].filter(Boolean).join(' ');
}

/** Focus dimming for an arrow: dimmed when both of its (visible) ends are outside the focused box. */
export function edgeFocusClass(e: CanvasEdge, outside: ReadonlySet<string>): string {
  return outside.has(e.from) && outside.has(e.to) ? 'dimmed-out' : '';
}

export interface VisibleModel {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  /** collapsed node id → number of hidden descendants */
  hidden: Map<string, number>;
  /** closed node id → hidden class-level descendants and how many hidden elements are in `changed` (descendants, plus
   *  edges with a hidden endpoint) */
  summary: Map<string, { classes: number; changed: number }>;
}

/**
 * Hide the descendants of collapsed nodes (edges are re-attached to the collapsed ancestor) and turn any
 * frame that ends up with no visible children into a plain node card.
 */
export function collapseModel(model: CanvasModel, collapsed: ReadonlySet<string>, changed: ReadonlySet<string> = new Set()): VisibleModel {
  const ids = new Set(model.nodes.map((n) => n.id));
  const kids = new Map<string, string[]>();
  for (const n of model.nodes) {
    if (n.parentId === undefined || !ids.has(n.parentId)) continue;
    const list = kids.get(n.parentId);
    if (list === undefined) kids.set(n.parentId, [n.id]); else list.push(n.id);
  }
  const owner = new Map<string, string>(); // hidden node → collapsed ancestor that hides it
  const hidden = new Map<string, number>();
  const summary = new Map<string, { classes: number; changed: number }>();
  const byId = new Map(model.nodes.map((x) => [x.id, x]));
  const parentOf = new Map(model.nodes.filter((x) => x.parentId !== undefined && ids.has(x.parentId)).map((x) => [x.id, x.parentId!]));
  const hasClosedAncestor = (id: string): boolean => {
    const seen = new Set([id]);
    for (let p = parentOf.get(id); p !== undefined && !seen.has(p); p = parentOf.get(p)) {
      if (collapsed.has(p)) return true;
      seen.add(p);
    }
    return false;
  };
  for (const c of collapsed) {
    if (!ids.has(c) || owner.has(c) || hasClosedAncestor(c)) continue;
    const queue = [...(kids.get(c) ?? [])];
    let count = 0;
    let classes = 0;
    let nChanged = 0;
    for (let i = 0; i < queue.length; i++) {
      if (owner.has(queue[i])) continue;
      owner.set(queue[i], c);
      count++;
      const nk = byId.get(queue[i])!.data.nodeKind;
      if (nk !== null && (CLASS_KINDS as readonly string[]).includes(nk)) classes++;
      if (changed.has(queue[i])) nChanged++;
      for (const k of kids.get(queue[i]) ?? []) queue.push(k);
    }
    hidden.set(c, count);
    summary.set(c, { classes, changed: nChanged });
  }
  // An unseen edge change counts toward every closed box that hides one of its endpoints (once per box).
  for (const e of model.edges) {
    if (!changed.has(e.id)) continue;
    const a = owner.get(e.from), b = owner.get(e.to);
    if (a !== undefined) summary.get(a)!.changed++;
    if (b !== undefined && b !== a) summary.get(b)!.changed++;
  }
  const kept = model.nodes.filter((n) => !owner.has(n.id));
  const parentsKept = new Set(kept.filter((n) => n.parentId !== undefined).map((n) => n.parentId!));
  const nodes = kept.map((n): CanvasNode =>
    n.kind === 'frame' && !parentsKept.has(n.id) ? { ...n, kind: 'node' } : n);
  const resolve = (id: string) => owner.get(id) ?? id;
  const keptIds = new Set(nodes.map((n) => n.id));
  const groups = new Map<string, { list: CanvasEdge[]; rerouted: boolean }>();
  for (const e of model.edges) {
    const from = resolve(e.from), to = resolve(e.to);
    if (from === to || !keptIds.has(from) || !keptIds.has(to)) continue;
    const key = `${from}\u0000${to}`;
    const g = groups.get(key) ?? { list: [], rerouted: false };
    g.list.push({ ...e, from, to });
    g.rerouted ||= from !== e.from || to !== e.to;
    groups.set(key, g);
  }
  const edges = [...groups.values()].flatMap(({ list, rerouted }): CanvasEdge[] => {
    if (list.length === 1 || !rerouted) return list;
    const { from, to } = list[0];
    const statuses = new Set(list.map((x) => x.status));
    const { label: _label, ...rest } = list[0];
    return [{
      ...rest, id: `agg:${from}->${to}`, memberIds: list.map((x) => x.id),
      kinds: [...new Set(list.flatMap((x) => x.kinds))].sort(),
      count: list.reduce((t, x) => t + x.count, 0),
      violating: list.some((x) => x.violating),
      status: statuses.size === 1 ? list[0].status : null,
    }];
  });
  return { nodes, edges, hidden, summary };
}

/** Names from the top-level ancestor down to the scope node (graph nodes and `arch:` map elements). */
export function scopeChain(graph: BranchGraph, map: ArchitectureMap, scope: string): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = [];
  const seen = new Set<string>();
  let cur: string | null = scope;
  while (cur !== null && !seen.has(cur)) {
    seen.add(cur);
    if (cur.startsWith('arch:')) {
      const m: ArchitectureMap['nodes'][string] | undefined = Object.hasOwn(map.nodes, cur.slice(5)) ? map.nodes[cur.slice(5)] : undefined;
      if (m === undefined) break;
      out.unshift({ id: cur, name: m.name });
      cur = m.parentId === null ? null : `arch:${m.parentId}`;
    } else {
      const g: BranchGraph['nodes'][string] | undefined = Object.hasOwn(graph.nodes, cur) ? graph.nodes[cur] : undefined;
      if (g === undefined) break;
      out.unshift({ id: cur, name: g.name });
      cur = g.parentId;
    }
  }
  return out;
}
