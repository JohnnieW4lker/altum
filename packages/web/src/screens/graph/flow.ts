import { MarkerType, type Edge } from '@xyflow/react';
import type { ArchitectureMap, BranchGraph } from '@altum/core';
import type { CanvasEdge, CanvasModel, CanvasNode } from '../../model/canvas';

export type ViewName = 'system' | 'class';

export const viewKey = (view: ViewName, scope: string | null): string =>
  view === 'system' ? 'system' : `class:${scope ?? 'all'}`;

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

export interface VisibleModel {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  /** collapsed node id → number of hidden descendants */
  hidden: Map<string, number>;
}

/**
 * Hide the descendants of collapsed nodes (edges are re-attached to the collapsed ancestor) and turn any
 * frame that ends up with no visible children into a plain node card.
 */
export function collapseModel(model: CanvasModel, collapsed: ReadonlySet<string>): VisibleModel {
  const ids = new Set(model.nodes.map((n) => n.id));
  const kids = new Map<string, string[]>();
  for (const n of model.nodes) {
    if (n.parentId !== undefined && ids.has(n.parentId)) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n.id]);
  }
  const owner = new Map<string, string>(); // hidden node → collapsed ancestor that hides it
  const hidden = new Map<string, number>();
  for (const c of collapsed) {
    if (!ids.has(c) || owner.has(c)) continue;
    const queue = [...(kids.get(c) ?? [])];
    let count = 0;
    for (let i = 0; i < queue.length; i++) {
      if (owner.has(queue[i])) continue;
      owner.set(queue[i], c);
      count++;
      queue.push(...(kids.get(queue[i]) ?? []));
    }
    hidden.set(c, count);
  }
  const kept = model.nodes.filter((n) => !owner.has(n.id));
  const parentsKept = new Set(kept.filter((n) => n.parentId !== undefined).map((n) => n.parentId!));
  const nodes = kept.map((n): CanvasNode =>
    n.kind === 'frame' && !parentsKept.has(n.id) ? { ...n, kind: 'node' } : n);
  const resolve = (id: string) => owner.get(id) ?? id;
  const keptIds = new Set(nodes.map((n) => n.id));
  const edges = model.edges
    .map((e) => ({ ...e, from: resolve(e.from), to: resolve(e.to) }))
    .filter((e) => e.from !== e.to && keptIds.has(e.from) && keptIds.has(e.to));
  return { nodes, edges, hidden };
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
