import { CLASS_KINDS, SYSTEM_KINDS, aggregateEdges, archAncestors, effectiveStatus, progress } from '@altum/core';
import type {
  ArchitectureMap, BranchGraph, EdgeKind, GNode, NodeKind, Status, Violation,
} from '@altum/core';

export type CanvasNodeKind = 'frame' | 'node' | 'unplaced';

export interface CanvasNode {
  id: string; // graph node id, `arch:<mapId>` for frame elements, or '__unplaced'
  parentId?: string;
  kind: CanvasNodeKind;
  data: {
    name: string;
    nodeKind: NodeKind | null;
    status: Status;
    description: string;
    dimmed: boolean;
    hiddenClassCount: number;
    progress: { done: number; total: number } | null;
    isBlock: boolean;
    touchedBy?: string[];
  };
}

export interface CanvasEdge {
  id: string; from: string; to: string; kinds: EdgeKind[]; count: number;
  status: Status | null; violating: boolean; label?: string;
  /** original edge ids folded into a merged `agg:` edge */
  memberIds?: string[];
}

export interface CanvasModel { nodes: CanvasNode[]; edges: CanvasEdge[] }

const ARCH = 'arch:';
export const UNPLACED_ID = '__unplaced';

const isClass = (n: GNode) => (CLASS_KINDS as readonly string[]).includes(n.kind);
const isSystemVisible = (n: GNode) => n.kind === 'block' || (SYSTEM_KINDS as readonly string[]).includes(n.kind);
const has = (o: object, k: string) => Object.hasOwn(o, k);

/** Walk up from a graph node: graph ancestors (nearest first), the arch ref reached, and whether the chain is broken. */
function chainOf(graph: BranchGraph, map: ArchitectureMap, id: string) {
  const ancestors: string[] = [];
  const seen = new Set<string>([id]);
  let cur = graph.nodes[id].parentId;
  while (cur !== null) {
    if (cur.startsWith(ARCH)) {
      return { ancestors, arch: has(map.nodes, cur.slice(ARCH.length)) ? cur : null, dangling: !has(map.nodes, cur.slice(ARCH.length)), cycle: false };
    }
    if (seen.has(cur) || !has(graph.nodes, cur)) return { ancestors, arch: null, dangling: true, cycle: seen.has(cur) };
    seen.add(cur);
    ancestors.push(cur);
    cur = graph.nodes[cur].parentId;
  }
  return { ancestors, arch: null, dangling: false, cycle: false };
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function unplacedNode(): CanvasNode {
  return {
    id: UNPLACED_ID, kind: 'unplaced',
    data: { name: 'Unplaced', nodeKind: null, status: 'existing', description: '', dimmed: false, hiddenClassCount: 0, progress: null, isBlock: false },
  };
}

function mapSubtree(map: ArchitectureMap, rootId: string): string[] {
  const out = [rootId];
  for (let i = 0; i < out.length; i++) {
    for (const n of Object.values(map.nodes)) if (n.parentId === out[i] && !out.includes(n.id)) out.push(n.id);
  }
  return out;
}

function graphNodeData(graph: BranchGraph, n: GNode, hiddenClassCount: number): CanvasNode['data'] {
  const hasKids = Object.values(graph.nodes).some((c) => c.parentId === n.id);
  return {
    name: n.name, nodeKind: n.kind, status: effectiveStatus(graph, n.id), description: n.description,
    dimmed: false, hiddenClassCount, progress: hasKids ? progress(graph, n.id) : null, isBlock: n.kind === 'block',
  };
}

export function systemView(graph: BranchGraph, map: ArchitectureMap, violations: Violation[]): CanvasModel {
  const nodes: CanvasNode[] = [];
  const touched = new Set<string>();
  const hidden = new Map<string, number>();
  const bump = (id: string) => hidden.set(id, (hidden.get(id) ?? 0) + 1);
  let needUnplaced = false;

  const graphNodes = Object.values(graph.nodes).sort(byId);
  const placed: { n: GNode; parent: string | undefined }[] = [];
  for (const n of graphNodes) {
    const chain = chainOf(graph, map, n.id);
    for (const m of archAncestors(graph, map, n.id)) touched.add(m);
    const nearestVisible = chain.ancestors.find((a) => isSystemVisible(graph.nodes[a]));
    const parent = nearestVisible ?? (chain.arch ?? (chain.dangling ? UNPLACED_ID : undefined));
    if (parent === UNPLACED_ID) needUnplaced = true;
    if (isSystemVisible(n)) placed.push({ n, parent });
    else if (isClass(n) && parent !== undefined) bump(parent);
  }

  for (const m of Object.values(map.nodes).sort(byId)) {
    const sub = mapSubtree(map, m.id);
    const sum = sub.reduce((acc, id) => {
      const p = progress(graph, ARCH + id);
      return { done: acc.done + p.done, total: acc.total + p.total };
    }, { done: 0, total: 0 });
    nodes.push({
      id: ARCH + m.id, kind: 'frame',
      parentId: m.parentId !== null && has(map.nodes, m.parentId) ? ARCH + m.parentId : undefined,
      data: {
        name: m.name, nodeKind: m.kind, status: m.status, description: m.description,
        dimmed: !touched.has(m.id), hiddenClassCount: hidden.get(ARCH + m.id) ?? 0, progress: sum, isBlock: false,
      },
    });
  }
  for (const { n, parent } of placed) {
    const hasKids = Object.values(graph.nodes).some((c) => c.parentId === n.id);
    nodes.push({
      id: n.id, kind: hasKids ? 'frame' : 'node', parentId: parent,
      data: graphNodeData(graph, n, hidden.get(n.id) ?? 0),
    });
  }
  if (needUnplaced) {
    const u = unplacedNode();
    u.data.hiddenClassCount = hidden.get(UNPLACED_ID) ?? 0;
    nodes.push(u);
  }

  const onCanvas = new Set(nodes.map((n) => n.id));
  const violatingIds = new Set(violations.map((v) => v.edgeId));
  const violatingEdges = Object.fromEntries(Object.entries(graph.edges).filter(([id]) => violatingIds.has(id)));
  const violatingKeys = new Set(
    aggregateEdges({ ...graph, edges: violatingEdges }, isSystemVisible).map((e) => JSON.stringify([e.from, e.to])),
  );
  const edges: CanvasEdge[] = aggregateEdges(graph, isSystemVisible)
    .filter((e) => onCanvas.has(e.from) && onCanvas.has(e.to))
    .map((e) => ({
      id: `${e.from}->${e.to}`, from: e.from, to: e.to, kinds: e.kinds, count: e.count, status: null,
      violating: violatingKeys.has(JSON.stringify([e.from, e.to])),
    }));
  return { nodes, edges };
}

export function classView(
  graph: BranchGraph, map: ArchitectureMap, violations: Violation[], scopeId: string | null,
): CanvasModel {
  const inScope = (id: string): boolean => {
    if (scopeId === null) return true;
    if (scopeId.startsWith(ARCH)) return archAncestors(graph, map, id).includes(scopeId.slice(ARCH.length));
    return id === scopeId || chainOf(graph, map, id).ancestors.includes(scopeId);
  };
  const shown = new Set<string>();
  for (const n of Object.values(graph.nodes)) {
    if (!(isClass(n) || n.kind === 'block') || !inScope(n.id)) continue;
    shown.add(n.id);
    for (const a of chainOf(graph, map, n.id).ancestors) {
      if (inScope(a)) shown.add(a);
      if (a === scopeId) break;
    }
  }
  if (scopeId !== null && !scopeId.startsWith(ARCH) && has(graph.nodes, scopeId) && shown.size > 0) shown.add(scopeId);

  const nodes: CanvasNode[] = [];
  let needUnplaced = false;
  for (const id of [...shown].sort()) {
    const n = graph.nodes[id];
    const chain = chainOf(graph, map, id);
    let parent: string | undefined = chain.ancestors.find((a) => shown.has(a));
    if (parent === undefined && chain.dangling) { parent = UNPLACED_ID; needUnplaced = true; }
    const hasShownKid = Object.values(graph.nodes).some((c) => c.parentId === id && shown.has(c.id));
    nodes.push({ id, kind: hasShownKid ? 'frame' : 'node', parentId: parent, data: graphNodeData(graph, n, 0) });
  }
  if (needUnplaced) nodes.push(unplacedNode());

  const violatingIds = new Set(violations.map((v) => v.edgeId));
  const edges: CanvasEdge[] = Object.values(graph.edges)
    .filter((e) => shown.has(e.from) && shown.has(e.to))
    .sort(byId)
    .map((e) => ({
      id: e.id, from: e.from, to: e.to, kinds: [e.kind], count: 1, status: e.status,
      violating: violatingIds.has(e.id), ...(e.label !== undefined ? { label: e.label } : {}),
    }));
  return { nodes, edges };
}

/** One nested model: map frames → graph nodes (system, block, class) under their nearest graph ancestor. */
export function canvasView(graph: BranchGraph, map: ArchitectureMap, violations: Violation[]): CanvasModel {
  const touched = new Set<string>();
  const nodes: CanvasNode[] = [];
  const graphNodes = Object.values(graph.nodes).sort(byId);
  const parents = new Map<string, string | undefined>();
  let needUnplaced = false;
  for (const n of graphNodes) {
    const chain = chainOf(graph, map, n.id);
    for (const m of archAncestors(graph, map, n.id)) touched.add(m);
    const parent = chain.cycle ? UNPLACED_ID : chain.ancestors[0] ?? chain.arch ?? (chain.dangling ? UNPLACED_ID : undefined);
    if (parent === UNPLACED_ID) needUnplaced = true;
    parents.set(n.id, parent);
  }

  for (const m of Object.values(map.nodes).sort(byId)) {
    const sum = mapSubtree(map, m.id).reduce((acc, id) => {
      const p = progress(graph, ARCH + id);
      return { done: acc.done + p.done, total: acc.total + p.total };
    }, { done: 0, total: 0 });
    const hasKids = Object.values(map.nodes).some((c) => c.parentId === m.id)
      || [...parents.values()].includes(ARCH + m.id);
    nodes.push({
      id: ARCH + m.id, kind: hasKids ? 'frame' : 'node',
      parentId: m.parentId !== null && has(map.nodes, m.parentId) ? ARCH + m.parentId : undefined,
      data: {
        name: m.name, nodeKind: m.kind, status: m.status, description: m.description,
        dimmed: !touched.has(m.id), hiddenClassCount: 0, progress: sum, isBlock: false,
      },
    });
  }
  for (const n of graphNodes) {
    const hasKids = graphNodes.some((c) => c.parentId === n.id);
    nodes.push({ id: n.id, kind: hasKids ? 'frame' : 'node', parentId: parents.get(n.id), data: graphNodeData(graph, n, 0) });
  }
  if (needUnplaced) nodes.push(unplacedNode());

  const violatingIds = new Set(violations.map((v) => v.edgeId));
  const onCanvas = new Set(nodes.map((n) => n.id));
  const edges: CanvasEdge[] = Object.values(graph.edges).sort(byId)
    .filter((e) => onCanvas.has(e.from) && onCanvas.has(e.to))
    .map((e) => ({
      id: e.id, from: e.from, to: e.to, kinds: [e.kind], count: 1, status: e.status,
      violating: violatingIds.has(e.id), ...(e.label !== undefined ? { label: e.label } : {}),
    }));
  return { nodes, edges };
}

/** Boxes open when nothing is saved: top-level nodes with children, plus every ancestor of a changed id. */
export function defaultOpen(model: CanvasModel, changed: ReadonlySet<string>): Set<string> {
  const byNode = new Map(model.nodes.map((n) => [n.id, n]));
  const hasKids = new Set(model.nodes.flatMap((n) => (n.parentId !== undefined ? [n.parentId] : [])));
  const open = new Set<string>();
  for (const n of model.nodes) if (n.parentId === undefined && hasKids.has(n.id)) open.add(n.id);
  const mark = (id: string) => {
    const seen = new Set<string>();
    let cur = byNode.get(id)?.parentId;
    while (cur !== undefined && !seen.has(cur)) {
      seen.add(cur);
      open.add(cur);
      cur = byNode.get(cur)?.parentId;
    }
  };
  const edgeById = new Map(model.edges.map((e) => [e.id, e]));
  for (const id of changed) {
    mark(id);
    const e = edgeById.get(id);
    if (e) { mark(e.from); mark(e.to); }
  }
  return open;
}

export function mapView(map: ArchitectureMap, touchedBy: Record<string, string[]>): CanvasModel {
  const nodes: CanvasNode[] = Object.values(map.nodes).sort(byId).map((m) => ({
    id: m.id,
    kind: Object.values(map.nodes).some((c) => c.parentId === m.id) ? 'frame' : 'node',
    parentId: m.parentId !== null && has(map.nodes, m.parentId) ? m.parentId : undefined,
    data: {
      name: m.name, nodeKind: m.kind, status: m.status, description: m.description, dimmed: false,
      hiddenClassCount: 0, progress: null, isBlock: false, touchedBy: touchedBy[m.id] ?? [],
    },
  }));
  const edges: CanvasEdge[] = Object.values(map.edges)
    .filter((e) => has(map.nodes, e.from) && has(map.nodes, e.to))
    .sort(byId)
    .map((e) => ({
      id: e.id, from: e.from, to: e.to, kinds: [e.kind], count: 1, status: e.status, violating: false,
      ...(e.label !== undefined ? { label: e.label } : {}),
    }));
  return { nodes, edges };
}

/** Map element id → branches (sorted, unique) of the given graphs that have a node under it (the element or a map descendant). */
export function touchedBy(map: ArchitectureMap, graphs: BranchGraph[]): Record<string, string[]> {
  const sets = new Map<string, Set<string>>();
  for (const g of graphs) {
    for (const n of Object.values(g.nodes)) {
      for (const m of archAncestors(g, map, n.id)) {
        if (!sets.has(m)) sets.set(m, new Set());
        sets.get(m)!.add(g.branch);
      }
    }
  }
  return Object.fromEntries([...sets].map(([id, b]) => [id, [...b].sort()]));
}
