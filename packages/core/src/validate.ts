import {
  CLASS_KINDS, EDGE_KINDS, STATUSES, SYSTEM_KINDS,
  type ArchitectureMap, type Doc, type GEdge, type GNode, type Issue, type NodeKind,
} from './model.js';

const ARCH_PREFIX = 'arch:';
const isClassLevel = (k: string) => (CLASS_KINDS as readonly string[]).includes(k);
const isSystemKind = (k: string) => (SYSTEM_KINDS as readonly string[]).includes(k);
const isKnownKind = (k: string) => isSystemKind(k) || isClassLevel(k) || k === 'block';

/** Usual children per parent kind; anything else triggers an "unusual" warning. */
function usualChild(parent: NodeKind, child: NodeKind): boolean {
  switch (parent) {
    case 'system': return child === 'container';
    case 'container': return child === 'layer' || child === 'module';
    case 'layer':
    case 'module': return child === 'module' || child === 'block' || isClassLevel(child);
    case 'block': return child === 'block' || isClassLevel(child);
    default: return false;
  }
}

export function validateDoc(doc: Doc, archMap?: ArchitectureMap): Issue[] {
  const issues: Issue[] = [];
  const err = (message: string, elementId: string): void => { issues.push({ level: 'error', message, elementId }); };
  const warn = (message: string, elementId: string): void => { issues.push({ level: 'warning', message, elementId }); };
  const isMap = doc.type === 'architecture';
  const nodes = doc.nodes;

  const has = (o: object, id: string): boolean => Object.hasOwn(o, id);
  const archRefKind = (ref: string): NodeKind | undefined => {
    const id = ref.slice(ARCH_PREFIX.length);
    return archMap && has(archMap.nodes, id) ? archMap.nodes[id].kind : undefined;
  };

  for (const n of Object.values(nodes)) {
    if (!isKnownKind(n.kind)) err(`node '${n.id}' has unknown kind '${n.kind}'`, n.id);
    if (!(STATUSES as readonly string[]).includes(n.status)) err(`node '${n.id}' has unknown status '${n.status}'`, n.id);
    if (isMap && isKnownKind(n.kind) && !isSystemKind(n.kind)) {
      err(`node '${n.id}' has kind '${n.kind}', which is not allowed in the architecture map`, n.id);
    }
    if (!isMap && (n.paths !== undefined || n.rules !== undefined)) {
      err(`node '${n.id}' has paths/rules, which are only allowed in the architecture map`, n.id);
    }
    checkParent(n);
  }

  function checkParent(n: GNode): void {
    const pid = n.parentId;
    if (pid === null || pid === undefined) return;
    let parentKind: NodeKind | undefined;
    if (pid.startsWith(ARCH_PREFIX)) {
      if (isMap) return err(`node '${n.id}' has arch reference '${pid}', not allowed inside the architecture map`, n.id);
      if (archMap) {
        parentKind = archRefKind(pid);
        // warning, not error: removing a map node must not make every later write to the graph fail
        if (!parentKind) return warn(`node '${n.id}' references unknown architecture node '${pid}'`, n.id);
      }
    } else {
      const parent = has(nodes, pid) ? nodes[pid] : undefined;
      if (!parent) return err(`node '${n.id}' has missing parent '${pid}'`, n.id);
      parentKind = parent.kind;
      const cycle = findCycle(n.id);
      if (cycle) return err(`parent cycle: ${cycle.join(' -> ')}`, n.id);
      if (isClassLevel(parent.kind)) {
        return err(`node '${n.id}' cannot be inside ${parent.kind} '${pid}': class-level nodes cannot have children`, n.id);
      }
    }
    if (parentKind && isKnownKind(n.kind) && isKnownKind(parentKind) && !usualChild(parentKind, n.kind)) {
      warn(`${n.kind} '${n.id}' inside ${parentKind} '${pid}' is unusual`, n.id);
    }
  }

  /** Walks the parent chain from `start`; returns the path if it loops back to `start`. */
  function findCycle(start: string): string[] | undefined {
    const path = [start];
    const visited = new Set(path);
    let cur = has(nodes, start) ? nodes[start].parentId : null;
    while (cur && !cur.startsWith(ARCH_PREFIX) && has(nodes, cur)) {
      path.push(cur);
      if (cur === start) return path;
      if (visited.has(cur)) return undefined; // cycle not involving start; reported on its own members
      visited.add(cur);
      cur = nodes[cur].parentId;
    }
    return undefined;
  }

  for (const e of Object.values(doc.edges)) {
    if (!(EDGE_KINDS as readonly string[]).includes(e.kind)) err(`edge '${e.id}' has unknown kind '${e.kind}'`, e.id);
    if (!(STATUSES as readonly string[]).includes(e.status)) err(`edge '${e.id}' has unknown status '${e.status}'`, e.id);
    if (e.kind === 'flow') {
      if (typeof e.flow !== 'string' || e.flow.trim() === '') err(`flow edge '${e.id}' needs a non-empty flow name`, e.id);
      else if (e.flow !== e.flow.trim()) err(`flow edge '${e.id}' has an untrimmed flow name`, e.id);
      if (isMap) err(`edge '${e.id}' is a flow step, which is not allowed in the architecture map`, e.id);
    } else {
      for (const f of ['flow', 'after', 'when'] as const) {
        if (e[f] !== undefined) err(`edge '${e.id}' has '${f}', which is only allowed on flow edges`, e.id);
      }
    }
    for (const end of [e.from, e.to]) {
      if (end.startsWith(ARCH_PREFIX)) {
        if (isMap) err(`edge '${e.id}' has arch reference '${end}', not allowed inside the architecture map`, e.id);
        else if (archMap && !has(archMap.nodes, end.slice(ARCH_PREFIX.length))) {
          warn(`edge '${e.id}' references unknown architecture node '${end}'`, e.id);
        }
      } else if (!has(nodes, end)) {
        err(`edge '${e.id}' endpoint '${end}' does not exist`, e.id);
      }
    }
  }

  // flow `after` links: must name another step of the same flow, and must not loop
  const stepAfterProblem = (e: GEdge): string | undefined => {
    if (e.after === undefined) return undefined;
    if (!has(doc.edges, e.after)) return `names missing step '${e.after}'`;
    const t = doc.edges[e.after];
    if (t.kind !== 'flow') return `names '${e.after}', which is not a flow step`;
    if (t.flow !== e.flow) return `names '${e.after}', a step of another flow`;
    return undefined;
  };
  for (const e of Object.values(doc.edges)) {
    if (e.kind !== 'flow' || e.after === undefined) continue;
    const problem = stepAfterProblem(e);
    if (problem) { warn(`flow step '${e.id}' has 'after' that ${problem}; treated as a first step`, e.id); continue; }
    const seen = new Set<string>([e.id]);
    let cur: GEdge | undefined = doc.edges[e.after];
    while (cur && !seen.has(cur.id) && cur.after !== undefined && !stepAfterProblem(cur)) { seen.add(cur.id); cur = doc.edges[cur.after]; }
    if (cur && cur.id === e.id) warn(`flow step '${e.id}' is part of an 'after' cycle; treated as a first step`, e.id);
  }
  // a fork (several steps of one flow after the same step, or several first steps) starts one case per step: its
  // `when` names the case
  const forks = new Map<string, GEdge[]>();
  for (const e of Object.values(doc.edges)) {
    if (e.kind !== 'flow' || typeof e.flow !== 'string' || e.flow === '') continue;
    const key = `${e.flow}\u0000${stepAfterProblem(e) === undefined ? e.after ?? '' : ''}`;
    forks.set(key, [...(forks.get(key) ?? []), e]);
  }
  for (const sibs of forks.values()) {
    if (sibs.length < 2) continue;
    for (const e of sibs) if (!e.when?.trim()) warn(`flow step '${e.id}' forks without 'when': name the case it starts`, e.id);
  }

  // Rule targets are bare map ids; warning (not error) so removing a map node never blocks later map edits.
  if (isMap) {
    for (const n of Object.values(nodes)) {
      for (const r of n.rules ?? []) {
        const targets = r.type === 'may-not-depend-on' ? [r.target] : r.type === 'may-depend-only-on' ? r.targets : [];
        for (const t of targets) {
          if (has(nodes, t)) continue;
          const bare = t.startsWith(ARCH_PREFIX) ? t.slice(ARCH_PREFIX.length) : undefined;
          const hint = bare !== undefined && has(nodes, bare) ? ` (use the bare id '${bare}')` : '';
          warn(`rule on '${n.id}' targets unknown map node '${t}'${hint}`, n.id);
        }
      }
    }
  }

  return issues;
}
