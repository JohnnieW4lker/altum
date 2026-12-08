import { SYSTEM_KINDS } from './model.js';
import type { ArchitectureMap, BranchGraph, Doc, GNode, NodeInput, Op } from './model.js';

const ARCH_PREFIX = 'arch:';

function children(doc: Doc, id: string): GNode[] {
  return Object.values(doc.nodes).filter((n) => n.parentId === id);
}

/** Descendants of `id`, deepest first. */
function descendantsDeepFirst(doc: Doc, id: string): GNode[] {
  const out: GNode[] = [];
  const seen = new Set<string>([id]);
  const walk = (p: string) => {
    for (const c of children(doc, p)) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      walk(c.id);
      out.push(c);
    }
  };
  walk(id);
  return out;
}

export function planDelete(doc: Doc, ids: string[], childMode: 'cascade' | 'reparent'): Op[] {
  const ops: Op[] = [];
  const doneNodes = new Set<string>();   // purged or marked removed
  const purged = new Set<string>();
  const doneEdges = new Set<string>();
  const parentOf = new Map<string, string | null>();
  const parent = (n: GNode) => (parentOf.has(n.id) ? parentOf.get(n.id)! : n.parentId);

  const deleteEdge = (id: string) => {
    if (doneEdges.has(id)) return;
    doneEdges.add(id);
    const e = doc.edges[id];
    if (e.status === 'proposed') ops.push({ op: 'removeEdge', id });
    else if (e.status !== 'removed') ops.push({ op: 'updateEdge', id, set: { status: 'removed' } });
  };
  const deleteNode = (n: GNode, canPurge: boolean) => {
    if (doneNodes.has(n.id)) return;
    doneNodes.add(n.id);
    if (n.status === 'proposed' && canPurge) {
      purged.add(n.id);
      for (const e of Object.values(doc.edges)) {
        if ((e.from === n.id || e.to === n.id) && !doneEdges.has(e.id)) {
          doneEdges.add(e.id);
          ops.push({ op: 'removeEdge', id: e.id });
        }
      }
      ops.push({ op: 'removeNode', id: n.id });
    } else if (n.status !== 'removed') {
      ops.push({ op: 'updateNode', id: n.id, set: { status: 'removed' } });
    }
  };

  for (const id of ids) {
    if (Object.hasOwn(doc.nodes, id)) {
      const node = doc.nodes[id];
      if (childMode === 'cascade') {
        for (const d of descendantsDeepFirst(doc, id)) {
          // a proposed node can only be purged once everything below it is purged
          deleteNode(d, children(doc, d.id).every((c) => purged.has(c.id)));
        }
        deleteNode(node, children(doc, id).every((c) => purged.has(c.id)));
      } else {
        for (const c of Object.values(doc.nodes)) {
          if (parent(c) !== id || doneNodes.has(c.id)) continue;
          const np = parent(node);
          parentOf.set(c.id, np);
          ops.push({ op: 'updateNode', id: c.id, set: { parentId: np } });
        }
        deleteNode(node, true);
      }
    } else if (Object.hasOwn(doc.edges, id)) {
      deleteEdge(id);
    } else {
      throw new Error(`Unknown element ${id}`);
    }
  }
  return ops;
}

export function forkGraph(
  src: BranchGraph,
  target: { id: string; branch: string; baseBranch: string; title: string; chatId: string },
): BranchGraph {
  const copy = structuredClone(src);
  const dropped = new Set(Object.values(copy.nodes).filter((n) => n.status === 'removed').map((n) => n.id));
  const nodes: BranchGraph['nodes'] = {};
  for (const n of Object.values(copy.nodes)) {
    if (dropped.has(n.id)) continue;
    // orphans of a dropped parent move up to the nearest surviving ancestor
    let p = n.parentId;
    while (p !== null && dropped.has(p)) p = copy.nodes[p].parentId;
    n.parentId = p;
    if (n.status === 'done') n.status = 'existing';
    nodes[n.id] = n;
  }
  const edges: BranchGraph['edges'] = {};
  for (const e of Object.values(copy.edges)) {
    if (e.status === 'removed' || dropped.has(e.from) || dropped.has(e.to)) continue;
    if (e.status === 'done') e.status = 'existing';
    edges[e.id] = e;
  }
  const layout: BranchGraph['layout'] = {};
  for (const [view, pos] of Object.entries(copy.layout)) {
    layout[view] = Object.fromEntries(Object.entries(pos).filter(([id]) => !dropped.has(id)));
  }
  return {
    ...copy,
    id: target.id, branch: target.branch, baseBranch: target.baseBranch, title: target.title,
    nodes, edges, layout, revision: 1, seen: {},
    forkedFrom: { graphId: src.id, revision: src.revision },
    chatIds: [target.chatId], state: 'active',
  };
}

export function planPromote(
  graph: BranchGraph, map: ArchitectureMap, nodeIds: string[],
): { mapOps: Op[]; graphOps: Op[] } {
  const promoted = new Set(nodeIds);
  for (const id of nodeIds) {
    if (!Object.hasOwn(graph.nodes, id)) throw new Error(`Unknown node ${id}`);
    const kind = graph.nodes[id].kind;
    if (!(SYSTEM_KINDS as readonly string[]).includes(kind)) {
      throw new Error(`${id} is ${kind}; only system-level nodes can be promoted`);
    }
    if (Object.hasOwn(map.nodes, id)) throw new Error(`Architecture map already has ${id}`);
  }
  const depth = (id: string): number => {
    let d = 0;
    const seen = new Set<string>();
    for (let p = graph.nodes[id].parentId; p !== null && Object.hasOwn(graph.nodes, p) && !seen.has(p); p = graph.nodes[p].parentId) {
      seen.add(p); d++;
    }
    return d;
  };
  const sorted = [...new Set(nodeIds)].sort((a, b) => depth(a) - depth(b));

  const mapOps: Op[] = sorted.map((id) => {
    const n = graph.nodes[id];
    const p = n.parentId;
    const parentId = p === null ? null : p.startsWith(ARCH_PREFIX) ? p.slice(ARCH_PREFIX.length) : promoted.has(p) ? p : null;
    const node: NodeInput = {
      id, kind: n.kind, name: n.name, description: n.description, parentId, status: n.status, tags: [...n.tags],
    };
    if (n.paths) node.paths = [...n.paths];
    if (n.rules) node.rules = structuredClone(n.rules);
    return { op: 'addNode', node };
  });

  const graphOps: Op[] = [];
  for (const id of sorted) {
    for (const c of children(graph, id)) {
      if (!promoted.has(c.id)) graphOps.push({ op: 'updateNode', id: c.id, set: { parentId: `${ARCH_PREFIX}${id}` } });
    }
  }
  const ref = (id: string) => (promoted.has(id) ? `${ARCH_PREFIX}${id}` : id);
  for (const e of Object.values(graph.edges)) {
    if (!promoted.has(e.from) && !promoted.has(e.to)) continue;
    graphOps.push({ op: 'removeEdge', id: e.id });
    graphOps.push({
      op: 'addEdge',
      edge: { from: ref(e.from), to: ref(e.to), kind: e.kind, status: e.status, ...(e.label !== undefined ? { label: e.label } : {}) },
    });
  }
  for (const id of [...sorted].reverse()) graphOps.push({ op: 'removeNode', id });
  return { mapOps, graphOps };
}
