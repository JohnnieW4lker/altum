import { describe, expect, it } from 'vitest';
import { applyOps, docAtRevision, invertRecord, OpError } from '../src/index.js';
import { mkGraph } from './helpers.js';

const A = 'agent:codex:c_1' as const;
const strip = (d: { nodes: Record<string, object>; edges: Record<string, object> }) =>
  JSON.parse(JSON.stringify({ nodes: d.nodes, edges: d.edges }), (k, v) => (['updatedBy', 'updatedRev', 'createdBy'].includes(k) ? undefined : v));

describe('applyOps', () => {
  it('adds node with defaults and bumps revision', () => {
    const { doc, record } = applyOps(mkGraph([]), [{ op: 'addNode', node: { id: 'a', kind: 'class', name: 'A' } }], A);
    expect(doc.revision).toBe(2);
    expect(doc.nodes.a).toMatchObject({ status: 'proposed', description: '', tags: [], parentId: null, createdBy: A, updatedRev: 2 });
    expect(record.revision).toBe(2);
    expect(record.changes).toEqual([expect.objectContaining({ target: 'node', id: 'a', action: 'add' })]);
  });
  it('records changed field names on update', () => {
    const g = mkGraph([{ id: 'a', kind: 'class', name: 'A', tags: ['x'] }]);
    const { record, doc } = applyOps(g, [{ op: 'updateNode', id: 'a', set: { status: 'done', description: 'd', tags: ['x'], name: 'A' } }], A, { now: new Date('2026-01-01T00:00:00Z') });
    expect(record.changes[0]!.fields).toEqual(['description', 'status']);
    expect(record.at).toBe('2026-01-01T00:00:00.000Z');
    expect(doc.nodes.a).toMatchObject({ updatedBy: A, updatedRev: 2 });
  });
  it('allows edge to node added earlier in same batch', () => {
    const g = mkGraph([{ id: 'a', kind: 'class', name: 'A' }]);
    const { doc } = applyOps(g, [
      { op: 'addNode', node: { id: 'b', kind: 'class', name: 'B' } },
      { op: 'addEdge', edge: { from: 'a', to: 'b', kind: 'calls' } },
    ], A);
    expect(doc.edges['e_a__calls__b']).toMatchObject({ status: 'proposed', createdBy: A });
  });
  it('generates deterministic edge ids', () => {
    const g = mkGraph([{ id: 'a', kind: 'class', name: 'A' }, { id: 'b', kind: 'class', name: 'B' }]);
    const e = { from: 'a', to: 'b', kind: 'calls' as const };
    const { doc } = applyOps(g, [{ op: 'addEdge', edge: e }, { op: 'addEdge', edge: e }], A);
    expect(Object.keys(doc.edges).sort()).toEqual(['e_a__calls__b', 'e_a__calls__b_2']);
  });
  it('throws OpError with opIndex on missing target', () => {
    const g = mkGraph([{ id: 'a', kind: 'class', name: 'A' }]);
    try {
      applyOps(g, [{ op: 'updateNode', id: 'a', set: { name: 'B' } }, { op: 'updateNode', id: 'zzz', set: { name: 'B' } }], A);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(OpError);
      expect((e as OpError).opIndex).toBe(1);
    }
    expect(() => applyOps(g, [{ op: 'removeNode', id: 'constructor' }], A)).toThrow(OpError);
  });
  it('throws on duplicate id', () => {
    const g = mkGraph([{ id: 'a', kind: 'class', name: 'A' }]);
    expect(() => applyOps(g, [{ op: 'addNode', node: { id: 'a', kind: 'class', name: 'A' } }], A)).toThrow(OpError);
  });
  it('refuses removing node with children or edges', () => {
    const g = mkGraph(
      [{ id: 'p', kind: 'module', name: 'P' }, { id: 'c', kind: 'class', name: 'C', parentId: 'p' }, { id: 'd', kind: 'class', name: 'D' }],
      [{ from: 'c', to: 'd', kind: 'calls' }],
    );
    expect(() => applyOps(g, [{ op: 'removeNode', id: 'p' }], A)).toThrow(/children/);
    expect(() => applyOps(g, [{ op: 'removeNode', id: 'd' }], A)).toThrow(/edges/);
  });
  it('throws validation errors from the result', () => {
    const g = mkGraph([{ id: 'a', kind: 'class', name: 'A' }]);
    try {
      applyOps(g, [{ op: 'addEdge', edge: { from: 'a', to: 'nope', kind: 'calls' } }], A);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(OpError);
      expect((e as OpError).issues.length).toBeGreaterThan(0);
    }
  });
  it('throws No changes for no-op batch', () => {
    const g = mkGraph([{ id: 'a', kind: 'class', name: 'A' }]);
    expect(() => applyOps(g, [{ op: 'updateNode', id: 'a', set: { name: 'A' } }], A)).toThrow('No changes');
  });
  it('is pure', () => {
    const g = mkGraph([{ id: 'a', kind: 'class', name: 'A' }]);
    const copy = structuredClone(g);
    applyOps(g, [{ op: 'updateNode', id: 'a', set: { name: 'B' } }], A);
    expect(g).toEqual(copy);
  });
});

describe('invertRecord / docAtRevision', () => {
  const base = () => mkGraph([{ id: 'a', kind: 'class', name: 'A', details: { responsibilities: ['x'] } }, { id: 'b', kind: 'class', name: 'B' }], [{ from: 'a', to: 'b', kind: 'calls' }]);
  it('invert undoes a record', () => {
    const g = base();
    const { doc, record } = applyOps(g, [
      { op: 'updateNode', id: 'a', set: { name: 'A2', codeRef: 'x.ts', details: null } },
      { op: 'addNode', node: { id: 'c', kind: 'class', name: 'C' } },
      { op: 'updateEdge', id: 'e1', set: { label: 'l' } },
      { op: 'removeEdge', id: 'e1' },
      { op: 'removeNode', id: 'b' },
    ], A);
    const undone = applyOps(doc, invertRecord(record), A).doc;
    expect(strip(undone)).toEqual(strip(g));
    expect(undone.revision).toBe(3);
  });
  it('invert survives a JSON round trip, restoring fields added by the update', () => {
    const g = base();
    const { doc, record } = applyOps(g, [{ op: 'updateNode', id: 'a', set: { codeRef: 'x.ts', details: null } }, { op: 'updateEdge', id: 'e1', set: { label: 'l' } }], A);
    const ops = JSON.parse(JSON.stringify(invertRecord(record)));
    expect(strip(applyOps(doc, ops, A).doc)).toEqual(strip(g));
  });
  it('an edge carries example data, set on add, changed and cleared by update', () => {
    const g = mkGraph([{ id: 'a', kind: 'class', name: 'A' }, { id: 'b', kind: 'class', name: 'B' }]);
    const added = applyOps(g, [{ op: 'addEdge', edge: { id: 'e', from: 'a', to: 'b', kind: 'flow', flow: 'f', example: 'SKU-1' } }], A).doc;
    expect(added.edges.e!.example).toBe('SKU-1');
    const { doc, record } = applyOps(added, [{ op: 'updateEdge', id: 'e', set: { example: 'SKU-2' } }], A);
    expect(record.changes[0]!.fields).toEqual(['example']);
    expect(applyOps(doc, [{ op: 'updateEdge', id: 'e', set: { example: null } }], A).doc.edges.e).not.toHaveProperty('example');
  });
  it('null clears an optional field; unknown patch keys throw with opIndex', () => {
    const g = mkGraph([{ id: 'a', kind: 'class', name: 'A', codeRef: 'x.ts' }]);
    expect(applyOps(g, [{ op: 'updateNode', id: 'a', set: { codeRef: null } }], A).doc.nodes.a).not.toHaveProperty('codeRef');
    expect(() => applyOps(g, [{ op: 'updateNode', id: 'a', set: { codeRef: null } }, { op: 'updateNode', id: 'a', set: { id: 'x' } as never }], A))
      .toThrow(expect.objectContaining({ name: 'OpError', opIndex: 1, message: expect.stringContaining("'id'") }));
    expect(() => applyOps(g, [{ op: 'updateNode', id: 'a', set: JSON.parse('{"__proto__":{"x":1}}') }], A)).toThrow(OpError);
  });
  it('docAtRevision reconstructs past state', () => {
    const g0 = base();
    const r1 = applyOps(g0, [{ op: 'addNode', node: { id: 'c', kind: 'class', name: 'C' } }], A);
    const r2 = applyOps(r1.doc, [{ op: 'updateNode', id: 'a', set: { name: 'Z' } }, { op: 'removeEdge', id: 'e1' }], A);
    const r3 = applyOps(r2.doc, [{ op: 'removeNode', id: 'c' }], A);
    const history = [r1.record, r2.record, r3.record];
    expect(docAtRevision(r3.doc, history, 2)).toEqual(r1.doc);
    expect(docAtRevision(r3.doc, history, 1)).toEqual(g0);
    expect(docAtRevision(r3.doc, history, 4)).toEqual(r3.doc);
  });
});
