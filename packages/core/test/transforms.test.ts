import { describe, expect, it } from 'vitest';
import { applyOps, forkGraph, planDelete, planPromote } from '../src/index.js';
import { mkGraph, mkMap } from './helpers.js';

const apply = <D extends Parameters<typeof applyOps>[0]>(d: D, ops: Parameters<typeof applyOps>[1], archMap?: ReturnType<typeof mkMap>) =>
  applyOps(d, ops, 'user', { archMap }).doc as D;

describe('planDelete', () => {
  it('purges proposed class with its edges, marks done class removed', () => {
    const g = mkGraph(
      [{ id: 'a', kind: 'class', name: 'A' }, { id: 'b', kind: 'class', name: 'B', status: 'done' }],
      [{ id: 'e1', from: 'a', to: 'b', kind: 'calls' }, { id: 'e2', from: 'b', to: 'a', kind: 'calls', status: 'done' }],
    );
    const ops = planDelete(g, ['a'], 'cascade');
    expect(ops).toEqual([{ op: 'removeEdge', id: 'e1' }, { op: 'removeEdge', id: 'e2' }, { op: 'removeNode', id: 'a' }]);
    expect(Object.keys(apply(g, ops).nodes)).toEqual(['b']);
    const ops2 = planDelete(g, ['b'], 'cascade');
    expect(ops2).toEqual([{ op: 'updateNode', id: 'b', set: { status: 'removed' } }]);
    expect(apply(g, ops2).nodes.b.status).toBe('removed');
  });
  const tree = () => mkGraph(
    [
      { id: 'blk', kind: 'block', name: 'Blk', parentId: 'arch:x' },
      { id: 'c1', kind: 'class', name: 'C1', parentId: 'blk' },
      { id: 'c2', kind: 'class', name: 'C2', parentId: 'blk', status: 'done' },
    ],
    [{ id: 'e1', from: 'c1', to: 'c2', kind: 'calls' }],
  );
  const archMap = mkMap([{ id: 'x', kind: 'layer', name: 'X' }]);
  it('cascade deletes deepest first', () => {
    const g = tree();
    const ops = planDelete(g, ['blk'], 'cascade');
    expect(ops).toEqual([
      { op: 'removeEdge', id: 'e1' }, { op: 'removeNode', id: 'c1' },
      { op: 'updateNode', id: 'c2', set: { status: 'removed' } },
      { op: 'updateNode', id: 'blk', set: { status: 'removed' } },
    ]);
    apply(g, ops, archMap);
  });
  it('cascade purges a fully proposed subtree', () => {
    const g = tree();
    g.nodes.c2.status = 'proposed';
    const ops = planDelete(g, ['blk'], 'cascade');
    expect(ops.at(-1)).toEqual({ op: 'removeNode', id: 'blk' });
    expect(Object.keys(apply(g, ops, archMap).nodes)).toEqual([]);
  });
  it('reparent moves children up', () => {
    const g = tree();
    const ops = planDelete(g, ['blk'], 'reparent');
    expect(ops).toEqual([
      { op: 'updateNode', id: 'c1', set: { parentId: 'arch:x' } },
      { op: 'updateNode', id: 'c2', set: { parentId: 'arch:x' } },
      { op: 'removeNode', id: 'blk' },
    ]);
    expect(apply(g, ops, archMap).nodes.c1.parentId).toBe('arch:x');
  });
  it('dedupes elements reached twice and handles edge ids', () => {
    const g = tree();
    const ops = planDelete(g, ['c1', 'blk', 'e1'], 'cascade');
    const keys = ops.map((o) => JSON.stringify(o));
    expect(new Set(keys).size).toBe(keys.length);
    apply(g, ops, archMap);
    expect(planDelete(g, ['e1'], 'cascade')).toEqual([{ op: 'removeEdge', id: 'e1' }]);
  });
  it('throws on unknown id', () => {
    expect(() => planDelete(tree(), ['constructor'], 'cascade')).toThrow('Unknown element constructor');
  });
});

describe('forkGraph', () => {
  it('maps statuses, drops removed, resets metadata', () => {
    const g = mkGraph(
      [
        { id: 'a', kind: 'class', name: 'A', status: 'done' },
        { id: 'b', kind: 'class', name: 'B', status: 'removed' },
        { id: 'c', kind: 'class', name: 'C', status: 'approved' },
      ],
      [{ id: 'e1', from: 'a', to: 'b', kind: 'calls' }, { id: 'e2', from: 'a', to: 'c', kind: 'calls' }],
    );
    g.revision = 9; g.seen = { user: 3 }; g.layout = { main: { a: { x: 1, y: 2 }, b: { x: 3, y: 4 } } };
    const f = forkGraph(g, { id: 'g2', branch: 'feat/y', baseBranch: 'feat/x', title: 'Y', chatId: 'c1' });
    expect(f.nodes.a.status).toBe('existing');
    expect(f.nodes.c.status).toBe('approved');
    expect(Object.keys(f.nodes)).toEqual(['a', 'c']);
    expect(Object.keys(f.edges)).toEqual(['e2']);
    expect(f.layout.main).toEqual({ a: { x: 1, y: 2 } });
    expect(f).toMatchObject({ id: 'g2', branch: 'feat/y', revision: 1, seen: {}, chatIds: ['c1'], state: 'active', forkedFrom: { graphId: 'g_test', revision: 9 } });
    expect(g.nodes.a.status).toBe('done');
  });
});

describe('planPromote', () => {
  const map = mkMap([{ id: 'domain', kind: 'layer', name: 'Domain' }, { id: 'other', kind: 'layer', name: 'Other' }]);
  const g = () => mkGraph(
    [
      { id: 'invoicing', kind: 'module', name: 'Invoicing', parentId: 'arch:domain' },
      { id: 'inv', kind: 'class', name: 'Inv', parentId: 'invoicing' },
    ],
    [{ id: 'e1', from: 'inv', to: 'invoicing', kind: 'depends-on', label: 'x' }],
  );
  it('promotes a module', () => {
    const graph = g();
    const { mapOps, graphOps } = planPromote(graph, map, ['invoicing']);
    expect(mapOps).toHaveLength(1);
    expect(mapOps[0]).toMatchObject({ op: 'addNode', node: { id: 'invoicing', parentId: 'domain', kind: 'module' } });
    const newMap = apply(map, mapOps);
    expect(newMap.nodes.invoicing.parentId).toBe('domain');
    const out = apply(graph, graphOps, newMap);
    expect(out.nodes.inv.parentId).toBe('arch:invoicing');
    expect(out.nodes.invoicing).toBeUndefined();
    expect(Object.values(out.edges)).toMatchObject([{ from: 'inv', to: 'arch:invoicing', kind: 'depends-on', label: 'x' }]);
  });
  it('rejects non system-level and clashing ids', () => {
    expect(() => planPromote(g(), map, ['inv'])).toThrow('inv is class; only system-level nodes can be promoted');
    expect(() => planPromote(g(), map, ['domain'])).toThrow(); // not in graph
    const gr = mkGraph([{ id: 'domain', kind: 'module', name: 'D' }]);
    expect(() => planPromote(gr, map, ['domain'])).toThrow('Architecture map already has domain');
  });
  it('promotes nested modules parent first', () => {
    const gr = mkGraph([
      { id: 'a', kind: 'module', name: 'A', parentId: 'arch:domain' },
      { id: 'b', kind: 'module', name: 'B', parentId: 'a' },
      { id: 'k', kind: 'class', name: 'K', parentId: 'b' },
    ]);
    const { mapOps, graphOps } = planPromote(gr, map, ['b', 'a']);
    expect(mapOps.map((o) => (o as { node: { id: string; parentId: string } }).node.parentId)).toEqual(['domain', 'a']);
    const m2 = apply(map, mapOps);
    const out = apply(gr, graphOps, m2);
    expect(Object.keys(out.nodes)).toEqual(['k']);
    expect(out.nodes.k.parentId).toBe('arch:b');
  });
});
