import { childrenOf, effectiveStatus, flowSteps, progress } from './derive.js';
import type { ArchitectureMap, BranchGraph, Doc, GEdge, GNode, Rule } from './model.js';
import type { Violation } from './rules.js';

const ARCH_PREFIX = 'arch:';

export function ruleText(rule: Rule): string {
  switch (rule.type) {
    case 'may-not-depend-on': return `may not depend on ${rule.target}`;
    case 'may-depend-only-on': return `may depend only on ${rule.targets.join(', ')}`;
    case 'placement': return `placement: ${rule.kind ?? 'any'} ${rule.pattern}${rule.note ? ` — ${rule.note}` : ''}`;
    case 'note': return `note: ${rule.text}`;
  }
}

function firstLine(text: string): string {
  const line = text.split('\n')[0].trim();
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

/** Node line; with `full`, the whole first description line plus the remaining lines (to be indented by the caller). */
function nodeLines(doc: Doc, n: GNode, suffix = '', own = false, full = false): string[] {
  const [first = '', ...rest] = full ? n.description.trim().split('\n') : [firstLine(n.description)];
  const desc = first.trim();
  return [`${n.kind} ${n.name} [${n.id}] (${own ? n.status : effectiveStatus(doc, n.id)})${desc ? ` — ${desc}` : ''}${suffix}`, ...rest];
}

function byName(a: GNode, b: GNode): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function renderOutline(opts: {
  map?: ArchitectureMap; graph?: BranchGraph; violations?: Violation[];
  /** Print whole descriptions (continuation lines indented under the node) instead of a truncated first line. */
  fullDescriptions?: boolean;
}): string {
  const { map, graph } = opts;
  const lines: string[] = [];
  const pushNode = (pad: string, doc: Doc, n: GNode, suffix = '', own = false): void => {
    const [head, ...rest] = nodeLines(doc, n, suffix, own, opts.fullDescriptions);
    lines.push(`${pad}${head}`);
    for (const l of rest) lines.push(`${pad}    ${l}`.trimEnd());
  };
  const edges: GEdge[] = [];

  if (graph) {
    const { done, total } = progress(graph);
    lines.push(`Branch ${graph.branch} · rev ${graph.revision} · ${done}/${total} done`);
  }
  if (map) {
    lines.push(`Architecture · rev ${map.revision}${map.style?.label ? ` · ${map.style.label}` : ''}`);
  }

  const printGraph = (n: GNode, depth: number, seen: Set<string>) => {
    if (seen.has(n.id)) return;
    seen.add(n.id);
    pushNode('  '.repeat(depth), graph!, n);
    for (const c of childrenOf(graph!, n.id).sort(byName)) printGraph(c, depth + 1, seen);
  };

  const placedIn = (parentId: string | null): boolean =>
    map !== undefined && parentId !== null && parentId.startsWith(ARCH_PREFIX) && Object.hasOwn(map.nodes, parentId.slice(ARCH_PREFIX.length));

  if (map) {
    // map ids that have graph content in their own subtree
    const hasContent = new Set<string>();
    if (graph) {
      for (const n of Object.values(graph.nodes)) {
        if (!placedIn(n.parentId)) continue;
        let cur: string | null = n.parentId!.slice(ARCH_PREFIX.length);
        while (cur !== null && Object.hasOwn(map.nodes, cur) && !hasContent.has(cur)) {
          hasContent.add(cur);
          cur = map.nodes[cur].parentId;
        }
      }
    }
    const seen = new Set<string>();
    const printMap = (n: GNode, depth: number) => {
      if (seen.has(n.id)) return;
      seen.add(n.id);
      const pad = '  '.repeat(depth);
      if (graph && !hasContent.has(n.id)) {
        pushNode(pad, map, n, ' …', true);
        return;
      }
      pushNode(pad, map, n, '', true);
      if (n.paths?.length) lines.push(`${pad}  paths: ${n.paths.join(', ')}`);
      for (const r of n.rules ?? []) lines.push(`${pad}  rule: ${ruleText(r)}`);
      for (const c of childrenOf(map, n.id).sort(byName)) printMap(c, depth + 1);
      if (graph) {
        const gseen = new Set<string>();
        for (const g of childrenOf(graph, `${ARCH_PREFIX}${n.id}`).sort(byName)) printGraph(g, depth + 1, gseen);
      }
    };
    for (const r of childrenOf(map, null).sort(byName)) printMap(r, 0);
    if (graph) {
      const unplaced = Object.values(graph.nodes).filter((n) => !placedIn(n.parentId) && (n.parentId === null || n.parentId.startsWith(ARCH_PREFIX)));
      const gseen = new Set<string>();
      if (unplaced.length > 0) {
        lines.push('Unplaced:');
        for (const n of unplaced.sort(byName)) printGraph(n, 1, gseen);
      }
    }
    edges.push(...Object.values(graph ? graph.edges : map.edges));
  } else if (graph) {
    const gseen = new Set<string>();
    const roots = Object.values(graph.nodes).filter((n) => n.parentId === null || n.parentId.startsWith(ARCH_PREFIX));
    for (const n of roots.sort(byName)) printGraph(n, 0, gseen);
    edges.push(...Object.values(graph.edges));
  }

  const relations = edges.filter((e) => e.kind !== 'flow'); // flow steps are listed under Flows
  if (relations.length > 0) {
    lines.push('Edges:');
    for (const e of relations.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
      lines.push(`  ${e.from} -${e.kind}-> ${e.to} (${e.status})`);
    }
  }
  const doc = graph ?? map;
  const flows = doc ? flowSteps(doc) : [];
  if (flows.length > 0) {
    const nameOf = (id: string): string => {
      if (doc && Object.hasOwn(doc.nodes, id)) return doc.nodes[id].name;
      if (id.startsWith(ARCH_PREFIX) && map && Object.hasOwn(map.nodes, id.slice(ARCH_PREFIX.length))) return map.nodes[id.slice(ARCH_PREFIX.length)].name;
      return id;
    };
    lines.push('Flows:');
    for (const f of flows) {
      lines.push(`  ${f.name}`);
      for (const s of f.steps) {
        const e = s.edge;
        lines.push(`    ${s.number}${e.when ? ` [${e.when}]` : ''} ${nameOf(e.from)} → ${nameOf(e.to)}${e.label ? `: ${e.label}` : ''}${e.example ? ` e.g. ${e.example}` : ''} (${e.id})`);
      }
      if (f.cases.length > 1) {
        lines.push('    Cases:');
        for (const c of f.cases) lines.push(`      Case "${c.name}": ${c.stepIds.map((id, i) => `${i + 1} ${id}`).join(' → ')}`);
      }
    }
  }
  if (opts.violations?.length) {
    lines.push('Rule violations:');
    for (const v of opts.violations) lines.push(`  ${v.message}`);
  }
  return lines.join('\n');
}

/** Above this many nodes `graph_get` returns the summary unless the full outline is asked for. */
export const SUMMARY_NODE_LIMIT = 60;

/**
 * A short read of a big graph: per architecture element the nodes placed in it (name, id, status counts), every flow
 * with its cases as step-id paths, and rule violations; no descriptions. Use `rootNodeId` or the full outline for detail.
 */
export function renderSummary(opts: { map?: ArchitectureMap; graph: BranchGraph; violations?: Violation[] }): string {
  const { map, graph } = opts;
  const { done, total } = progress(graph);
  const nodes = Object.values(graph.nodes);
  const lines = [
    `Branch ${graph.branch} · rev ${graph.revision} · ${done}/${total} done · summary of ${nodes.length} nodes`,
    'For descriptions and edges: graph_get with format "outline", or rootNodeId for one node and its children.',
  ];
  // nearest architecture element of each node (through graph parents)
  const placeOf = (n: GNode): string => {
    const seen = new Set<string>();
    let cur: string | null = n.parentId;
    while (cur !== null && !cur.startsWith(ARCH_PREFIX) && Object.hasOwn(graph.nodes, cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = graph.nodes[cur].parentId;
    }
    return cur !== null && cur.startsWith(ARCH_PREFIX) ? cur.slice(ARCH_PREFIX.length) : '';
  };
  const placeName = (id: string): string => {
    if (id === '') return 'Not placed in the architecture';
    if (!map || !Object.hasOwn(map.nodes, id)) return `arch:${id}`;
    const chain: string[] = [];
    const seen = new Set<string>();
    for (let cur: string | null = id; cur !== null && Object.hasOwn(map.nodes, cur) && !seen.has(cur); cur = map.nodes[cur].parentId) {
      seen.add(cur);
      chain.unshift(map.nodes[cur].name);
    }
    return `${chain.join(' › ')} [arch:${id}]`;
  };
  const groups = new Map<string, GNode[]>();
  for (const n of nodes) groups.set(placeOf(n), [...(groups.get(placeOf(n)) ?? []), n]);
  lines.push('Placement:');
  for (const [place, list] of [...groups.entries()].sort(([a], [b]) => placeName(a).localeCompare(placeName(b)))) {
    const counts = new Map<string, number>();
    for (const n of list) counts.set(n.status, (counts.get(n.status) ?? 0) + 1);
    const stat = [...counts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([s, c]) => `${c} ${s}`).join(', ');
    lines.push(`  ${placeName(place)}: ${stat}`);
    lines.push(`    ${list.sort(byName).map((n) => `${n.name} [${n.id}]`).join(', ')}`);
  }
  const flows = flowSteps(graph);
  if (flows.length > 0) {
    lines.push('Flows:');
    for (const f of flows) {
      lines.push(`  ${f.name} (${f.steps.length} steps)`);
      for (const c of f.cases) {
        const path = c.stepIds.map((id, i) => `${i + 1} ${id}`).join(' → ');
        lines.push(f.cases.length > 1 ? `    Case "${c.name}": ${path}` : `    ${path}`);
      }
    }
  }
  if (opts.violations?.length) {
    lines.push('Rule violations:');
    for (const v of opts.violations) lines.push(`  ${v.message}`);
  }
  return lines.join('\n');
}
