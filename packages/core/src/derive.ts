import { CLASS_KINDS, afterIds, normalAfter } from './model.js';
import type { BranchGraph, Doc, EdgeKind, GEdge, GNode, Op, Status } from './model.js';

const ARCH_PREFIX = 'arch:';

export function childrenOf(doc: Doc, parentId: string | null): GNode[] {
  return Object.values(doc.nodes).filter((n) => n.parentId === parentId);
}

function descendants(doc: Doc, rootId: string): GNode[] {
  const out: GNode[] = [];
  const seen = new Set<string>([rootId]);
  const stack = [rootId];
  while (stack.length) {
    for (const c of childrenOf(doc, stack.pop()!)) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      out.push(c);
      stack.push(c.id);
    }
  }
  return out;
}

export function effectiveStatus(doc: Doc, nodeId: string): Status {
  if (!Object.hasOwn(doc.nodes, nodeId)) throw new Error(`Unknown node ${nodeId}`);
  const node = doc.nodes[nodeId];
  if (childrenOf(doc, nodeId).length === 0) return node.status;
  const leaves = descendants(doc, nodeId).filter(
    (d) => d.status !== 'removed' && childrenOf(doc, d.id).length === 0,
  );
  if (leaves.length === 0) return node.status;
  const ss = leaves.map((l) => l.status);
  if (ss.every((s) => s === 'done' || s === 'existing')) return 'done';
  if (ss.includes('missing')) return 'missing';
  if (ss.includes('in-progress') || ss.includes('done')) return 'in-progress';
  if (ss.every((s) => s === 'approved')) return 'approved';
  return 'proposed';
}

export function progress(doc: Doc, rootId?: string): { done: number; total: number } {
  const pool = rootId === undefined ? Object.values(doc.nodes) : descendants(doc, rootId);
  let done = 0;
  let total = 0;
  for (const n of pool) {
    const isLeaf =
      (CLASS_KINDS as readonly string[]).includes(n.kind) ||
      (n.kind === 'block' && childrenOf(doc, n.id).length === 0);
    if (!isLeaf || n.status === 'existing' || n.status === 'removed') continue;
    total++;
    if (n.status === 'done') done++;
  }
  return { done, total };
}

export function aggregateEdges(
  doc: BranchGraph,
  visible: (n: GNode) => boolean,
): { from: string; to: string; count: number; kinds: EdgeKind[] }[] {
  const resolve = (id: string): string | null => {
    if (id.startsWith(ARCH_PREFIX)) return id;
    const seen = new Set<string>();
    let cur: string | null = id;
    while (cur !== null) {
      if (cur.startsWith(ARCH_PREFIX)) return cur;
      if (seen.has(cur) || !Object.hasOwn(doc.nodes, cur)) return null;
      seen.add(cur);
      const n: GNode = doc.nodes[cur];
      if (visible(n)) return n.id;
      cur = n.parentId;
    }
    return null;
  };
  const groups = new Map<string, { from: string; to: string; count: number; kinds: Set<EdgeKind> }>();
  for (const e of Object.values(doc.edges)) {
    const from = resolve(e.from);
    const to = resolve(e.to);
    if (from === null || to === null || from === to) continue;
    const key = JSON.stringify([from, to]);
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { from, to, count: 0, kinds: new Set() }));
    g.count++;
    g.kinds.add(e.kind);
  }
  return [...groups.values()]
    .map((g) => ({ from: g.from, to: g.to, count: g.count, kinds: [...g.kinds].sort() }))
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : a.to > b.to ? 1 : 0));
}

export interface FlowStep { edge: GEdge; number: string; depth: number }
/** One path from a flow's first step to one of its ends; a step's number inside it is its depth. */
export interface FlowCase { id: string; name: string; stepIds: string[] }
export interface FlowInfo { name: string; steps: FlowStep[]; cases: FlowCase[] }

export const isFlowEdge = (e: GEdge): boolean => e.kind === 'flow';

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const letter = (i: number): string => {
  let s = '';
  for (let n = i; n >= 0; n = Math.floor(n / 26) - 1) s = String.fromCharCode(97 + (n % 26)) + s;
  return s;
};

/** How many cases a flow lists at most (paths through joins can multiply). */
const MAX_CASES = 500;

const commonPrefix = (xs: string[]): string => {
  let p = xs[0] ?? '';
  for (const x of xs) while (!x.startsWith(p)) p = p.slice(0, -1);
  return p;
};

/**
 * Per flow (sorted by name), its steps in reading order with computed numbers, and its cases. A step's number is its
 * depth plus one letter per fork passed; a join (a step after several steps) is numbered once all its paths reached
 * it: one deeper than its deepest parent, with the letters its parents share. Invalid `after` ids are ignored; a step
 * on an `after` cycle is a first step.
 */
export function flowSteps(doc: Doc): FlowInfo[] {
  const byFlow = new Map<string, GEdge[]>();
  for (const e of Object.values(doc.edges)) {
    if (!isFlowEdge(e) || typeof e.flow !== 'string' || e.flow === '') continue;
    let list = byFlow.get(e.flow);
    if (!list) byFlow.set(e.flow, (list = []));
    list.push(e);
  }
  const out: FlowInfo[] = [];
  for (const name of [...byFlow.keys()].sort(cmp)) {
    const edges = byFlow.get(name)!;
    const ids = new Set(edges.map((e) => e.id));
    const validAfter = (e: GEdge): string[] => [...new Set(afterIds(e).filter((id) => ids.has(id) && id !== e.id))];
    const onCycle = (e: GEdge): boolean => {
      const seen = new Set<string>();
      const stack = validAfter(e);
      while (stack.length > 0) {
        const id = stack.pop()!;
        if (id === e.id) return true;
        if (!seen.has(id)) { seen.add(id); stack.push(...validAfter(doc.edges[id])); }
      }
      return false;
    };
    const parentsOf = new Map(edges.map((e) => [e.id, onCycle(e) ? [] : validAfter(e)]));
    const kids = new Map<string | undefined, GEdge[]>();
    for (const e of edges) {
      const ps = parentsOf.get(e.id)!;
      for (const p of ps.length > 0 ? ps : [undefined]) {
        let list = kids.get(p);
        if (!list) kids.set(p, (list = []));
        list.push(e);
      }
    }
    for (const list of kids.values()) list.sort((a, b) => cmp(a.id, b.id));

    const steps: FlowStep[] = [];
    const placed = new Map<string, { depth: number; letters: string }>();
    const arrived = new Map<string, number>();
    const visit = (e: GEdge, depth: number, letters: string): void => {
      placed.set(e.id, { depth, letters });
      steps.push({ edge: e, number: `${depth}${letters}`, depth });
      descend(kids.get(e.id) ?? [], depth + 1, letters);
    };
    const descend = (sibs: GEdge[], depth: number, letters: string): void => {
      sibs.forEach((e, i) => {
        const ps = parentsOf.get(e.id)!;
        if (ps.length < 2) { visit(e, depth, letters + (sibs.length > 1 ? letter(i) : '')); return; }
        const n = (arrived.get(e.id) ?? 0) + 1;
        arrived.set(e.id, n);
        if (n < ps.length) return; // a join waits for all its paths
        const from = ps.map((p) => placed.get(p)!);
        visit(e, Math.max(...from.map((x) => x.depth)) + 1, commonPrefix(from.map((x) => x.letters)));
      });
    };
    descend(kids.get(undefined) ?? [], 1, '');

    // cases: every path from a first step to an end, named by the `when` of each fork it takes
    const numberOf = (id: string): string => { const x = placed.get(id); return x === undefined ? '' : `${x.depth}${x.letters}`; };
    const found: { name: string; stepIds: string[]; forks: string[] }[] = [];
    const walk = (sibs: GEdge[], path: string[], names: string[], forks: string[]): void => {
      for (const e of sibs) {
        if (found.length >= MAX_CASES) return;
        const fork = sibs.length > 1;
        const p = [...path, e.id];
        const n = fork ? [...names, e.when?.trim() || numberOf(e.id)] : names;
        const f = fork ? [...forks, e.id] : forks;
        const next = kids.get(e.id) ?? [];
        if (next.length === 0) found.push({ name: n.length > 0 ? n.join(' › ') : name, stepIds: p, forks: f });
        else walk(next, p, n, f);
      }
    };
    walk(kids.get(undefined) ?? [], [], [], []);
    const leafCount = new Map<string, number>();
    for (const c of found) leafCount.set(c.stepIds.at(-1)!, (leafCount.get(c.stepIds.at(-1)!) ?? 0) + 1);
    const cases: FlowCase[] = found.map((c) => {
      const leaf = c.stepIds.at(-1)!;
      return { id: leafCount.get(leaf) === 1 ? leaf : [leaf, ...c.forks].join('~'), name: c.name, stepIds: c.stepIds };
    });
    out.push({ name, steps, cases });
  }
  return out;
}

/** The step of `flow` ending at `fromNodeId` that changed most recently (then highest id); the natural `after` for a new step. */
export function nextAfter(doc: Doc, flow: string, fromNodeId: string): string | undefined {
  let best: GEdge | undefined;
  for (const e of Object.values(doc.edges)) {
    if (!isFlowEdge(e) || e.flow !== flow || e.to !== fromNodeId) continue;
    if (!best || e.updatedRev > best.updatedRev || (e.updatedRev === best.updatedRev && e.id > best.id)) best = e;
  }
  return best?.id;
}

/**
 * Ops that re-link every surviving step whose `after` is one of the `removed` steps to the nearest surviving earlier
 * step of its flow (following `after` through removed ones), or null when there is none. Used when steps are cascaded
 * away with a deleted class, so the rest of the flow keeps its order and renumbers.
 */
export function relinkStepsOps(doc: Doc, removed: ReadonlySet<string>): Op[] {
  const ops: Op[] = [];
  for (const e of Object.values(doc.edges).sort((a, b) => cmp(a.id, b.id))) {
    if (removed.has(e.id) || !isFlowEdge(e) || !afterIds(e).some((id) => removed.has(id))) continue;
    // replace each removed step by the surviving steps it followed, through any chain of removed ones
    const keep: string[] = [];
    const seen = new Set<string>([e.id]);
    const stack = [...afterIds(e)].reverse();
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (seen.has(id) || !Object.hasOwn(doc.edges, id)) continue;
      seen.add(id);
      const t = doc.edges[id];
      if (removed.has(id)) stack.push(...[...afterIds(t)].reverse());
      else if (isFlowEdge(t) && t.flow === e.flow) keep.push(id);
    }
    ops.push({ op: 'updateEdge', id: e.id, set: { after: normalAfter(keep) ?? null } });
  }
  return ops;
}

/** Re-link every follower to the removed step's `after` (none when it had none), then remove the step. */
export function removeStepOps(doc: Doc, edgeId: string): Op[] {
  const ops = Object.hasOwn(doc.edges, edgeId) ? relinkStepsOps(doc, new Set([edgeId])) : [];
  ops.push({ op: 'removeEdge', id: edgeId });
  return ops;
}
