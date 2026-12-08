import { CLASS_KINDS } from './model.js';
import type { BranchGraph, Doc, EdgeKind, GNode, Status } from './model.js';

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
