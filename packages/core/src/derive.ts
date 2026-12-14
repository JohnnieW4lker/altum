import { CLASS_KINDS } from './model.js';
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

/** Per flow (sorted by name), its steps in pre-order with computed numbers. Invalid or cyclic `after` = first step. */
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
    const validAfter = (e: GEdge): string | undefined => (e.after !== undefined && ids.has(e.after) ? e.after : undefined);
    // steps on an `after` cycle become first steps
    const parentOf = new Map<string, string | undefined>();
    for (const e of edges) {
      const seen = new Set<string>([e.id]);
      let cur: string | undefined = validAfter(e);
      let cyclic = false;
      while (cur !== undefined) {
        if (seen.has(cur)) { cyclic = cur === e.id; break; }
        seen.add(cur);
        cur = validAfter(doc.edges[cur]);
      }
      parentOf.set(e.id, cyclic ? undefined : validAfter(e));
    }
    const kids = new Map<string | undefined, GEdge[]>();
    for (const e of edges) {
      const p = parentOf.get(e.id);
      let list = kids.get(p);
      if (!list) kids.set(p, (list = []));
      list.push(e);
    }
    const steps: FlowStep[] = [];
    const cases: FlowCase[] = [];
    // path: step ids from the first step; names: one part per fork passed (its when, else its number)
    const walk = (parent: string | undefined, depth: number, letters: string, path: string[], names: string[]): void => {
      const sibs = (kids.get(parent) ?? []).filter((e) => !path.includes(e.id)).sort((a, b) => cmp(a.id, b.id));
      sibs.forEach((e, i) => {
        const l = letters + (sibs.length > 1 ? letter(i) : '');
        const number = `${depth}${l}`;
        steps.push({ edge: e, number, depth });
        const p = [...path, e.id];
        const n = sibs.length > 1 ? [...names, e.when?.trim() || number] : names;
        if ((kids.get(e.id) ?? []).every((k) => p.includes(k.id))) cases.push({ id: e.id, name: n.length > 0 ? n.join(' › ') : name, stepIds: p });
        else walk(e.id, depth + 1, l, p, n);
      });
    };
    walk(undefined, 1, '', [], []);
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
    if (removed.has(e.id) || !isFlowEdge(e) || e.after === undefined || !removed.has(e.after)) continue;
    const seen = new Set<string>([e.id]);
    let cur: string | undefined = e.after;
    while (cur !== undefined && removed.has(cur) && !seen.has(cur) && Object.hasOwn(doc.edges, cur)) {
      seen.add(cur);
      cur = doc.edges[cur].after;
    }
    const t = cur !== undefined && !removed.has(cur) && !seen.has(cur) && Object.hasOwn(doc.edges, cur) ? doc.edges[cur] : undefined;
    const ok = t !== undefined && isFlowEdge(t) && t.flow === e.flow;
    ops.push({ op: 'updateEdge', id: e.id, set: { after: ok ? t.id : null } });
  }
  return ops;
}

/** Re-link every follower to the removed step's `after` (null when none), then remove the step. */
export function removeStepOps(doc: Doc, edgeId: string): Op[] {
  const removed = doc.edges[edgeId];
  const ops: Op[] = [];
  if (removed) {
    for (const e of Object.values(doc.edges).sort((a, b) => cmp(a.id, b.id))) {
      if (e.id !== edgeId && isFlowEdge(e) && e.after === edgeId) {
        const t = removed.after !== undefined && removed.after !== e.id && Object.hasOwn(doc.edges, removed.after)
          ? doc.edges[removed.after] : undefined;
        const ok = t !== undefined && isFlowEdge(t) && t.flow === e.flow;
        ops.push({ op: 'updateEdge', id: e.id, set: { after: ok ? removed.after! : null } });
      }
    }
  }
  ops.push({ op: 'removeEdge', id: edgeId });
  return ops;
}
