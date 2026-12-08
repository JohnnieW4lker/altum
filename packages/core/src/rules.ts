import type { ArchitectureMap, BranchGraph, Rule } from './model.js';

export interface Violation { edgeId: string; ruleOwner: string; rule: Rule; message: string }

const ARCH_PREFIX = 'arch:';

function mapChain(map: ArchitectureMap, startId: string): string[] {
  const out: string[] = [];
  let cur: string | null = startId;
  while (cur !== null && Object.hasOwn(map.nodes, cur) && !out.includes(cur)) {
    out.push(cur);
    cur = map.nodes[cur].parentId;
  }
  return out;
}

/** Map node ids enclosing a graph node or `arch:` ref, nearest first. */
export function archAncestors(graph: BranchGraph, map: ArchitectureMap, id: string): string[] {
  if (id.startsWith(ARCH_PREFIX)) return mapChain(map, id.slice(ARCH_PREFIX.length));
  const seen = new Set<string>();
  let cur: string | null = id;
  while (cur !== null && Object.hasOwn(graph.nodes, cur) && !seen.has(cur)) {
    seen.add(cur);
    cur = graph.nodes[cur].parentId;
    if (cur !== null && cur.startsWith(ARCH_PREFIX)) return mapChain(map, cur.slice(ARCH_PREFIX.length));
  }
  return [];
}

export function ruleViolations(graph: BranchGraph, map: ArchitectureMap): Violation[] {
  const out: Violation[] = [];
  const edges = Object.values(graph.edges)
    .filter((e) => e.status !== 'removed')
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const e of edges) {
    const A = archAncestors(graph, map, e.from);
    const B = archAncestors(graph, map, e.to);
    const owners = [...A].sort();
    for (const x of owners) {
      for (const rule of map.nodes[x].rules ?? []) {
        const prefix = `${e.from} → ${e.to} breaks rule on ${x}: ${x} `;
        if (rule.type === 'may-not-depend-on') {
          if (B.includes(rule.target)) {
            out.push({ edgeId: e.id, ruleOwner: x, rule, message: `${prefix}may not depend on ${rule.target}` });
          }
        } else if (rule.type === 'may-depend-only-on') {
          if (B.length > 0 && !B.includes(x) && !rule.targets.some((t) => B.includes(t))) {
            out.push({ edgeId: e.id, ruleOwner: x, rule, message: `${prefix}may depend only on ${rule.targets.join(', ')}` });
          }
        }
      }
    }
  }
  return out;
}
