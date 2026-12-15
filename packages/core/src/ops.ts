import type {
  Actor, ArchitectureMap, ChangeEntry, ChangeRecord, Doc, EdgeInput, GEdge, GNode, Issue, NodeInput, Op,
} from './model.js';
import { normalAfter } from './model.js';
import { validateDoc } from './validate.js';

export class OpError extends Error {
  readonly opIndex: number | undefined;
  readonly issues: Issue[];
  constructor(message: string, opIndex?: number, issues: Issue[] = []) {
    super(message);
    this.name = 'OpError';
    this.opIndex = opIndex;
    this.issues = issues;
  }
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.hasOwn(b, k) && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Apply a patch to an element; returns the sorted names of fields whose value actually changed. */
const NODE_PATCH_KEYS = new Set(['name', 'kind', 'description', 'parentId', 'status', 'tags', 'details', 'codeRef', 'paths', 'rules']);
const EDGE_PATCH_KEYS = new Set(['kind', 'label', 'status', 'flow', 'after', 'when', 'example']);
const CLEARABLE = new Set(['details', 'codeRef', 'paths', 'rules', 'label', 'flow', 'after', 'when', 'example']);

function patch(target: object, set: object, allowed: Set<string>, fail: (msg: string) => never): string[] {
  const t = target as Record<string, unknown>;
  const changed: string[] = [];
  for (const k of Object.keys(set)) if (!allowed.has(k)) fail(`field '${k}' cannot be set`);
  for (const [k, v] of Object.entries(set)) {
    if (v === undefined || (v === null && CLEARABLE.has(k))) {
      if (Object.hasOwn(t, k)) { delete t[k]; changed.push(k); }
    } else if (!deepEqual(t[k], v)) {
      t[k] = structuredClone(v);
      changed.push(k);
    }
  }
  return changed.sort();
}

export function applyOps<D extends Doc>(
  doc: D, ops: Op[], actor: Actor, opts: { archMap?: ArchitectureMap; now?: Date } = {},
): { doc: D; record: ChangeRecord; warnings: Issue[] } {
  const result = structuredClone(doc);
  const rev = doc.revision + 1;
  const changes: ChangeEntry[] = [];
  const has = (o: object, id: string) => Object.hasOwn(o, id);

  ops.forEach((op, i) => {
    const fail = (msg: string): never => { throw new OpError(`op #${i} (${op.op}): ${msg}`, i); };
    switch (op.op) {
      case 'addNode': {
        const input: NodeInput = op.node;
        if (has(result.nodes, input.id)) fail(`node '${input.id}' already exists`);
        const node: GNode = {
          description: '', parentId: null, status: 'proposed', tags: [],
          ...structuredClone(input), createdBy: actor, updatedBy: actor, updatedRev: rev,
        };
        result.nodes[node.id] = node;
        changes.push({ target: 'node', id: node.id, action: 'add', fields: [], after: structuredClone(node) });
        break;
      }
      case 'updateNode': {
        if (!has(result.nodes, op.id)) fail(`node '${op.id}' not found`);
        const node = result.nodes[op.id]!;
        const before = structuredClone(node);
        const fields = patch(node, op.set, NODE_PATCH_KEYS, fail);
        if (fields.length === 0) break;
        node.updatedBy = actor; node.updatedRev = rev;
        changes.push({ target: 'node', id: op.id, action: 'update', fields, before, after: structuredClone(node) });
        break;
      }
      case 'removeNode': {
        if (!has(result.nodes, op.id)) fail(`node '${op.id}' not found`);
        if (Object.values(result.nodes).some((n) => n.parentId === op.id)) fail(`node '${op.id}' still has children`);
        if (Object.values(result.edges).some((e) => e.from === op.id || e.to === op.id)) fail(`node '${op.id}' still has edges`);
        const before = result.nodes[op.id]!;
        delete result.nodes[op.id];
        changes.push({ target: 'node', id: op.id, action: 'remove', fields: [], before });
        break;
      }
      case 'addEdge': {
        const input: EdgeInput = op.edge;
        let id = input.id;
        if (id === undefined) {
          const base = `e_${input.from}__${input.kind}__${input.to}`;
          id = base;
          for (let n = 2; has(result.edges, id); n++) id = `${base}_${n}`;
        } else if (has(result.edges, id)) fail(`edge '${id}' already exists`);
        const edge: GEdge = {
          status: 'proposed', ...structuredClone(input), id, createdBy: actor, updatedBy: actor, updatedRev: rev,
        };
        if (typeof edge.flow === 'string') edge.flow = edge.flow.trim();
        if (Array.isArray(edge.after)) { const a = normalAfter(edge.after); if (a === undefined) delete edge.after; else edge.after = a; }
        result.edges[id] = edge;
        changes.push({ target: 'edge', id, action: 'add', fields: [], after: structuredClone(edge) });
        break;
      }
      case 'updateEdge': {
        if (!has(result.edges, op.id)) fail(`edge '${op.id}' not found`);
        const edge = result.edges[op.id]!;
        const before = structuredClone(edge);
        let set = typeof op.set.flow === 'string' ? { ...op.set, flow: op.set.flow.trim() } : op.set;
        if (Array.isArray(set.after)) set = { ...set, after: normalAfter(set.after) ?? null };
        const fields = patch(edge, set, EDGE_PATCH_KEYS, fail);
        if (fields.length === 0) break;
        edge.updatedBy = actor; edge.updatedRev = rev;
        changes.push({ target: 'edge', id: op.id, action: 'update', fields, before, after: structuredClone(edge) });
        break;
      }
      case 'removeEdge': {
        if (!has(result.edges, op.id)) fail(`edge '${op.id}' not found`);
        const before = result.edges[op.id]!;
        delete result.edges[op.id];
        changes.push({ target: 'edge', id: op.id, action: 'remove', fields: [], before });
        break;
      }
    }
  });

  if (changes.length === 0) throw new OpError('No changes');
  result.revision = rev;

  const issues = validateDoc(result, opts.archMap);
  const errors = issues.filter((x) => x.level === 'error');
  if (errors.length > 0) {
    throw new OpError(errors.map((x) => x.message).join('; '), errors.find((x) => x.opIndex !== undefined)?.opIndex, errors);
  }
  const record: ChangeRecord = { revision: rev, actor, at: (opts.now ?? new Date()).toISOString(), changes };
  return { doc: result, record, warnings: issues.filter((x) => x.level === 'warning') };
}

const NODE_INPUT_OMIT = new Set(['createdBy', 'updatedBy', 'updatedRev']);
const withoutProvenance = <T extends object>(o: T) =>
  Object.fromEntries(Object.entries(o).filter(([k]) => !NODE_INPUT_OMIT.has(k)));

/** Ops that undo the record (newest change first). Re-applying them stamps fresh provenance. */
export function invertRecord(record: ChangeRecord): Op[] {
  const ops: Op[] = [];
  for (const c of [...record.changes].reverse()) {
    if (c.target === 'node') {
      if (c.action === 'add') ops.push({ op: 'removeNode', id: c.id });
      else if (c.action === 'remove') ops.push({ op: 'addNode', node: withoutProvenance(structuredClone(c.before!)) as NodeInput });
      else ops.push({ op: 'updateNode', id: c.id, set: restoreSet(c) });
    } else if (c.action === 'add') ops.push({ op: 'removeEdge', id: c.id });
    else if (c.action === 'remove') ops.push({ op: 'addEdge', edge: withoutProvenance(structuredClone(c.before!)) as EdgeInput });
    else ops.push({ op: 'updateEdge', id: c.id, set: restoreSet(c) });
  }
  return ops;
}

function restoreSet(c: ChangeEntry): never {
  const before = c.before as unknown as Record<string, unknown>;
  const set: Record<string, unknown> = {};
  for (const f of c.fields) set[f] = Object.hasOwn(before, f) ? structuredClone(before[f]) : null;
  return set as never;
}

/** Reconstruct the doc as of `revision` by restoring `before` snapshots, newest record first. */
export function docAtRevision<D extends Doc>(doc: D, history: ChangeRecord[], revision: number): D {
  const result = structuredClone(doc);
  const newestFirst = history.filter((r) => r.revision > revision).sort((a, b) => b.revision - a.revision);
  for (const rec of newestFirst) {
    for (const c of [...rec.changes].reverse()) {
      const bucket = (c.target === 'node' ? result.nodes : result.edges) as Record<string, GNode | GEdge>;
      if (c.action === 'add') delete bucket[c.id];
      else bucket[c.id] = structuredClone(c.before!);
    }
  }
  result.revision = revision;
  return result;
}
