import { CLASS_KINDS, archAncestors, flowSteps, isFlowEdge } from '@altum/core';
import type {
  ArchitectureMap, BranchGraph, Doc, EdgeKind, GNode, NodeKind, Status, Violation,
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
    /** flow mode only: endpoint of a shown step (main) or a class-kind leaf that is not (helper) */
    role?: 'main' | 'helper';
    /** flow mode, main nodes: numbers of every shown step touching the node, deduplicated, number order */
    steps?: string[];
  };
}

export interface CanvasEdge {
  id: string; from: string; to: string; kinds: EdgeKind[]; count: number;
  status: Status | null; violating: boolean; label?: string;
  /** original edge ids folded into a merged `agg:` edge */
  memberIds?: string[];
  /** flow mode: a flow step arrow, or a dotted helper line standing for relation edges (`memberIds`) */
  variant?: 'step' | 'helper';
  flow?: string;
  color?: string;
  stepNumbers?: string[];
  when?: string;
  /** flow steps: a sample of what the step passes on */
  example?: string;
}

export interface CanvasModel {
  nodes: CanvasNode[]; edges: CanvasEdge[];
  /** 'flows' when the graph has at least one flow step */
  mode: 'flows' | 'relations';
  /** every flow name, sorted ([] in relations mode) */
  flows: string[];
  /** the picked flow's cases when it forks (each path from its first step to an end), else absent */
  cases?: { id: string; name: string }[];
  /** the case shown, when one of `cases` is picked: only its steps are drawn, numbered by depth */
  flowCase?: string;
  /** architecture elements with nothing of this branch inside them (left out with `hideEmptyArch`); absent when none */
  emptyArch?: number;
}

/**
 * Arrow colours per flow (index of the flow name among all sorted flow names, modulo length); readable on the dark
 * canvas and far from the mark colours (diff-added green, highlight/changed cyan, violating/removed red).
 */
export const FLOW_COLORS: string[] = ['#facc15', '#a78bfa', '#f472b6', '#6366f1', '#fdba74', '#e2e8f0'];

/** Step numbers in number order: depth (leading digits) first, then the branch letters. */
export function compareStepNumbers(a: string, b: string): number {
  const da = parseInt(a, 10), db = parseInt(b, 10);
  if (da !== db) return da - db;
  return a < b ? -1 : a > b ? 1 : 0;
}

const ARCH = 'arch:';
export const UNPLACED_ID = '__unplaced';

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

const STATUS_BIT: Record<Status, number> = {
  proposed: 1, approved: 2, 'in-progress': 4, done: 8, missing: 16, removed: 32, existing: 64,
};

/** `effectiveStatus` from core, computed from the bit set of leaf statuses below a node. */
function statusFromLeaves(own: Status, mask: number): Status {
  if (mask === 0) return own;
  const B = STATUS_BIT;
  if ((mask & ~(B.done | B.existing)) === 0) return 'done';
  if (mask & B.missing) return 'missing';
  if (mask & (B['in-progress'] | B.done)) return 'in-progress';
  if (mask === B.approved) return 'approved';
  return 'proposed';
}

interface Rollup { done: number; total: number; leafMask: number }

/**
 * Per graph node: core's `progress(graph, id)` and the leaf-status mask behind `effectiveStatus`, in one bottom-up
 * pass over a parent → children index (core's versions rescan every node per call, quadratic on big graphs).
 * Nodes that sit on or under a parent cycle are not reachable from a root; they fall back to an exact walk.
 */
function graphRollups(graph: BranchGraph, kids: Map<string, GNode[]>): Map<string, Rollup> {
  const out = new Map<string, Rollup>();
  const childless = (id: string) => (kids.get(id)?.length ?? 0) === 0;
  const counts = (c: GNode) => (CLASS_KINDS as readonly string[]).includes(c.kind) || (c.kind === 'block' && childless(c.id));
  const add = (acc: Rollup, c: GNode) => {
    if (counts(c) && c.status !== 'existing' && c.status !== 'removed') { acc.total++; if (c.status === 'done') acc.done++; }
    if (c.status !== 'removed' && childless(c.id)) acc.leafMask |= STATUS_BIT[c.status];
  };
  // Iterative post-order from every root (a node whose parent is not a graph node).
  for (const root of Object.values(graph.nodes)) {
    if (root.parentId !== null && has(graph.nodes, root.parentId)) continue;
    const stack: { id: string; i: number }[] = [{ id: root.id, i: 0 }];
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      const ch = kids.get(top.id) ?? [];
      if (top.i < ch.length) { stack.push({ id: ch[top.i++].id, i: 0 }); continue; }
      stack.pop();
      const acc: Rollup = { done: 0, total: 0, leafMask: 0 };
      for (const c of ch) {
        add(acc, c);
        const r = out.get(c.id)!;
        acc.done += r.done; acc.total += r.total; acc.leafMask |= r.leafMask;
      }
      out.set(top.id, acc);
    }
  }
  for (const n of Object.values(graph.nodes)) {
    if (out.has(n.id)) continue;
    const acc: Rollup = { done: 0, total: 0, leafMask: 0 };
    const seen = new Set<string>([n.id]);
    const stack = [n.id];
    while (stack.length > 0) {
      for (const c of kids.get(stack.pop()!) ?? []) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        add(acc, c);
        stack.push(c.id);
      }
    }
    out.set(n.id, acc);
  }
  return out;
}

/** One nested model: map frames → graph nodes (system, block, class) under their nearest graph ancestor. */
export function canvasView(
  graph: BranchGraph, map: ArchitectureMap, violations: Violation[],
  opts: {
    flow?: string | null;
    /** A case (leaf step id, from `cases`) of the picked flow: only its steps are shown, numbered 1..n. */
    flowCase?: string | null;
    /** Leave out architecture elements with nothing of this branch inside them (the canvas does, unless asked). */
    hideEmptyArch?: boolean;
    /** Diff view: `graph` carries removed elements as ghosts (`ids`); live steps are numbered without them and a ghost
     *  step gets its number in the viewed revision `old` (none when `old` has no number for it). */
    ghosts?: { ids: ReadonlySet<string>; old: Doc };
  } = {},
): CanvasModel {
  const touched = new Set<string>();
  const nodes: CanvasNode[] = [];
  const graphNodes = Object.values(graph.nodes).sort(byId);
  // Raw parentId → children (graph nodes; keys may be graph ids or `arch:` refs), built once.
  const kids = new Map<string, GNode[]>();
  for (const n of graphNodes) {
    if (n.parentId === null) continue;
    const list = kids.get(n.parentId);
    if (list === undefined) kids.set(n.parentId, [n]); else list.push(n);
  }
  const mapKids = new Map<string, string[]>();
  for (const m of Object.values(map.nodes)) {
    if (m.parentId === null) continue;
    const list = mapKids.get(m.parentId);
    if (list === undefined) mapKids.set(m.parentId, [m.id]); else list.push(m.id);
  }
  const parents = new Map<string, string | undefined>();
  const canvasParents = new Set<string>();
  let needUnplaced = false;
  for (const n of graphNodes) {
    const chain = chainOf(graph, map, n.id);
    for (const m of archAncestors(graph, map, n.id)) touched.add(m);
    const parent = chain.cycle ? UNPLACED_ID : chain.ancestors[0] ?? chain.arch ?? (chain.dangling ? UNPLACED_ID : undefined);
    if (parent === UNPLACED_ID) needUnplaced = true;
    parents.set(n.id, parent);
    if (parent !== undefined) canvasParents.add(parent);
  }
  const roll = graphRollups(graph, kids);

  // progress(graph, 'arch:<id>'): the graph nodes hung directly on the element, plus their subtrees.
  const archProgress = new Map<string, { done: number; total: number }>();
  const archOf = (id: string) => {
    let p = archProgress.get(id);
    if (p !== undefined) return p;
    p = { done: 0, total: 0 };
    for (const c of kids.get(ARCH + id) ?? []) {
      const childless = (kids.get(c.id)?.length ?? 0) === 0;
      const counts = (CLASS_KINDS as readonly string[]).includes(c.kind) || (c.kind === 'block' && childless);
      if (counts && c.status !== 'existing' && c.status !== 'removed') { p.total++; if (c.status === 'done') p.done++; }
      const r = roll.get(c.id)!;
      p.done += r.done; p.total += r.total;
    }
    archProgress.set(id, p);
    return p;
  };

  // Elements with nothing of this branch inside are left out unless asked for; an element an edge ends at stays.
  const keepArch = new Set(touched);
  for (const e of Object.values(graph.edges)) {
    for (const end of [e.from, e.to]) {
      if (!end.startsWith(ARCH) || !has(map.nodes, end.slice(ARCH.length))) continue;
      const seen = new Set<string>();
      for (let cur: string | null = end.slice(ARCH.length); cur !== null && has(map.nodes, cur) && !seen.has(cur); cur = map.nodes[cur].parentId) {
        seen.add(cur);
        keepArch.add(cur);
      }
    }
  }
  const shownArch = (id: string) => opts.hideEmptyArch !== true || keepArch.has(id);
  const emptyArch = Object.keys(map.nodes).filter((id) => !keepArch.has(id)).length;
  for (const m of Object.values(map.nodes).sort(byId)) {
    if (!shownArch(m.id)) continue;
    // The element's map subtree (itself included, cycle-safe), summed.
    const sub = [m.id];
    const inSub = new Set(sub);
    for (let i = 0; i < sub.length; i++) {
      for (const c of mapKids.get(sub[i]) ?? []) if (!inSub.has(c)) { inSub.add(c); sub.push(c); }
    }
    const sum = { done: 0, total: 0 };
    for (const id of sub) { const p = archOf(id); sum.done += p.done; sum.total += p.total; }
    const hasKids = (mapKids.get(m.id) ?? []).some(shownArch) || canvasParents.has(ARCH + m.id);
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
    const hasKids = (kids.get(n.id)?.length ?? 0) > 0;
    const r = roll.get(n.id)!;
    nodes.push({
      id: n.id, kind: hasKids ? 'frame' : 'node', parentId: parents.get(n.id),
      data: {
        name: n.name, nodeKind: n.kind, status: statusFromLeaves(n.status, r.leafMask), description: n.description,
        dimmed: false, hiddenClassCount: 0, progress: hasKids ? { done: r.done, total: r.total } : null, isBlock: n.kind === 'block',
      },
    });
  }
  if (needUnplaced) nodes.push(unplacedNode());

  const violatingIds = new Set(violations.map((v) => v.edgeId));
  const onCanvas = new Set(nodes.map((n) => n.id));
  const flows = opts.ghosts !== undefined ? stepsWithGhosts(graph, opts.ghosts) : flowSteps(graph);
  if (flows.length === 0) {
    const edges: CanvasEdge[] = Object.values(graph.edges).sort(byId)
      .filter((e) => onCanvas.has(e.from) && onCanvas.has(e.to))
      .map((e) => ({
        id: e.id, from: e.from, to: e.to, kinds: [e.kind], count: 1, status: e.status,
        violating: violatingIds.has(e.id), ...(e.label !== undefined ? { label: e.label } : {}),
      }));
    return { nodes, edges, mode: 'relations', flows: [], ...(emptyArch > 0 ? { emptyArch } : {}) };
  }
  const model = flowMode(graph, nodes, flows, onCanvas, violatingIds, opts.flow ?? null, opts.flowCase ?? null);
  return emptyArch > 0 ? { ...model, emptyArch } : model;
}

/**
 * Flow steps of a diff view: live steps numbered from the doc without its ghosts (a removed step never shifts the
 * numbers of the current ones), ghost steps with their number in the old doc, or '' (no number) when it has none.
 */
function stepsWithGhosts(graph: BranchGraph, ghosts: { ids: ReadonlySet<string>; old: Doc }): ReturnType<typeof flowSteps> {
  const liveEdges = Object.fromEntries(Object.entries(graph.edges).filter(([id]) => !ghosts.ids.has(id)));
  const live = flowSteps({ ...graph, edges: liveEdges });
  const oldNumber = new Map(flowSteps(ghosts.old).flatMap((f) => f.steps.map((st) => [st.edge.id, st] as const)));
  const byName = new Map(live.map((f) => [f.name, { name: f.name, steps: [...f.steps], cases: f.cases }]));
  for (const e of Object.values(graph.edges).sort(byId)) {
    if (!ghosts.ids.has(e.id) || !isFlowEdge(e) || typeof e.flow !== 'string' || e.flow === '') continue;
    const was = oldNumber.get(e.id);
    const f = byName.get(e.flow) ?? { name: e.flow, steps: [], cases: [] };
    byName.set(e.flow, f);
    f.steps.push({ edge: e, number: was?.number ?? '', depth: was?.depth ?? 0 });
  }
  return [...byName.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * Flow mode: arrows are the shown flow steps plus one dotted helper line per (helper, main) or (helper, helper) pair
 * with any relation edge between them; nodes get main/helper roles. Frames and the Unplaced bucket keep their roles-free cards.
 */
function flowMode(
  graph: BranchGraph, nodes: CanvasNode[], flows: ReturnType<typeof flowSteps>, onCanvas: ReadonlySet<string>,
  violatingIds: ReadonlySet<string>, selected: string | null, flowCase: string | null,
): CanvasModel {
  const names = flows.map((f) => f.name);
  const picked = selected !== null ? flows.find((f) => f.name === selected) : undefined;
  const cases = picked !== undefined && picked.cases.length > 1 ? picked.cases : [];
  const theCase = cases.find((c) => c.id === flowCase);
  // one case: its steps only, each numbered by its position on the path
  const shown = picked === undefined ? flows : theCase === undefined ? [picked] : [{
    ...picked,
    steps: picked.steps.filter((st) => theCase.stepIds.includes(st.edge.id)).map((st) => ({ ...st, number: String(theCase.stepIds.indexOf(st.edge.id) + 1) })),
  }];
  const edges: CanvasEdge[] = [];
  const stepsOf = new Map<string, Set<string>>(); // main node → step numbers touching it
  const touch = (id: string, num: string) => {
    const set = stepsOf.get(id);
    if (set === undefined) stepsOf.set(id, new Set([num])); else set.add(num);
  };
  for (const f of shown) {
    const color = FLOW_COLORS[names.indexOf(f.name) % FLOW_COLORS.length];
    for (const { edge: e, number } of f.steps) {
      if (!onCanvas.has(e.from) || !onCanvas.has(e.to)) continue;
      const nums = number === '' ? [] : [number]; // '' = a diff ghost without a number
      for (const num of nums) { touch(e.from, num); touch(e.to, num); }
      edges.push({
        id: e.id, from: e.from, to: e.to, kinds: ['flow'], count: 1, status: e.status, violating: violatingIds.has(e.id),
        variant: 'step', flow: f.name, color, stepNumbers: nums,
        ...(e.label !== undefined ? { label: e.label } : {}), ...(e.when !== undefined ? { when: e.when } : {}),
        ...(e.example !== undefined ? { example: e.example } : {}),
      });
    }
  }
  const classKinds = CLASS_KINDS as readonly string[];
  const role = new Map<string, 'main' | 'helper'>();
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const steps = stepsOf.get(n.id);
    if (steps !== undefined) {
      role.set(n.id, 'main');
      nodes[i] = { ...n, data: { ...n.data, role: 'main', steps: [...steps].sort(compareStepNumbers) } };
    } else if (n.kind !== 'frame' && n.data.nodeKind !== null && classKinds.includes(n.data.nodeKind) && !n.id.startsWith(ARCH)) {
      role.set(n.id, 'helper');
      nodes[i] = { ...n, data: { ...n.data, role: 'helper' } };
    }
  }
  // Helper lines: relation edges between a helper and a main, or between two helpers (an implementation and its
  // interface, a helper and what it uses), either direction, one line per pair. Never between two mains (the steps
  // show how they meet). Id: `helper:<helper>-><main>`, or `helper:<a>-><b>` for two helpers (ids in sort order).
  const lines = new Map<string, CanvasEdge>();
  for (const e of Object.values(graph.edges).sort(byId)) {
    if (isFlowEdge(e) || !onCanvas.has(e.from) || !onCanvas.has(e.to) || e.from === e.to) continue;
    const rf = role.get(e.from), rt = role.get(e.to);
    let helper: string, main: string;
    if (rf === 'helper' && rt === 'main') { helper = e.from; main = e.to; } else if (rf === 'main' && rt === 'helper') { helper = e.to; main = e.from; }
    else if (rf === 'helper' && rt === 'helper') [helper, main] = e.from < e.to ? [e.from, e.to] : [e.to, e.from];
    else continue;
    const id = `helper:${helper}->${main}`;
    const line = lines.get(id);
    if (line === undefined) {
      lines.set(id, {
        id, from: e.from, to: e.to, kinds: [], count: 1, status: e.status, violating: violatingIds.has(e.id),
        variant: 'helper', memberIds: [e.id],
      });
    } else {
      line.memberIds!.push(e.id);
      line.violating ||= violatingIds.has(e.id);
      if (line.status !== e.status) line.status = null;
    }
  }
  edges.push(...lines.values());
  return {
    nodes, edges, mode: 'flows', flows: names,
    ...(cases.length > 0 ? { cases: cases.map((c) => ({ id: c.id, name: c.name })) } : {}),
    ...(theCase !== undefined ? { flowCase: theCase.id } : {}),
  };
}

/**
 * Boxes open when nothing is saved: top-level nodes with children, plus every ancestor of a changed element (a node,
 * or either endpoint of a changed edge). A changed box itself stays closed: only boxes a change is inside open.
 */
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
  // An edge id, or a relation id folded into a flow-mode helper line (`memberIds`), resolves to the drawn arrow.
  const edgeById = new Map<string, CanvasEdge>();
  for (const e of model.edges) {
    edgeById.set(e.id, e);
    for (const m of e.memberIds ?? []) if (!edgeById.has(m)) edgeById.set(m, e);
  }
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
  return { nodes, edges, mode: 'relations', flows: [] };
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
