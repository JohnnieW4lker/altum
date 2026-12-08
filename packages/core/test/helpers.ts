import type { ArchitectureMap, BranchGraph, EdgeInput, GEdge, GNode, NodeInput } from '../src/index.js';

const ACTOR = 'user' as const;

export function mkNodes(inputs: NodeInput[]): Record<string, GNode> {
  const nodes: Record<string, GNode> = {};
  for (const n of inputs) {
    nodes[n.id] = {
      description: '', parentId: null, status: 'proposed', tags: [],
      ...n, createdBy: ACTOR, updatedBy: ACTOR, updatedRev: 1,
    };
  }
  return nodes;
}

export function mkEdges(inputs: EdgeInput[]): Record<string, GEdge> {
  const edges: Record<string, GEdge> = {};
  inputs.forEach((e, i) => {
    const id = e.id ?? `e${i + 1}`;
    edges[id] = { status: 'proposed', ...e, id, createdBy: ACTOR, updatedBy: ACTOR, updatedRev: 1 };
  });
  return edges;
}

export function mkGraph(nodes: NodeInput[], edges: EdgeInput[] = []): BranchGraph {
  return {
    id: 'g_test', projectId: 'p_test', type: 'graph', branch: 'feat/x', baseBranch: 'master',
    title: 'Test', state: 'active', chatIds: [], revision: 1,
    nodes: mkNodes(nodes), edges: mkEdges(edges), layout: {}, seen: {},
  };
}

export function mkMap(nodes: NodeInput[], edges: EdgeInput[] = []): ArchitectureMap {
  return {
    id: 'm_test', projectId: 'p_test', type: 'architecture', revision: 1,
    nodes: mkNodes(nodes), edges: mkEdges(edges), layout: {}, seen: {},
  };
}
