import { describe, expect, it } from 'vitest';
import { mkGraph, mkMap } from '../../core/test/helpers';
import type { CanvasEdge, CanvasModel, CanvasNode } from '../src/model/canvas';
import { collapseModel, edgeLabel, scopeChain, toFlowEdge, viewKey } from '../src/screens/graph/flow';

const n = (id: string, kind: CanvasNode['kind'], parentId?: string): CanvasNode => ({
  id, kind, ...(parentId !== undefined ? { parentId } : {}),
  data: { name: id, nodeKind: 'class', status: 'proposed', description: '', dimmed: false, hiddenClassCount: 0, progress: null, isBlock: false },
});
const e = (o: Partial<CanvasEdge> & { id: string; from: string; to: string }): CanvasEdge =>
  ({ kinds: ['calls'], count: 1, status: null, violating: false, ...o });

describe('edge mapping', () => {
  it('labels with kinds and ×count', () => {
    expect(edgeLabel(e({ id: 'x', from: 'a', to: 'b' }))).toBe('calls');
    expect(edgeLabel(e({ id: 'x', from: 'a', to: 'b', kinds: ['calls', 'reads'], count: 3 }))).toBe('calls, reads ×3');
  });

  it('draws violating edges red and dashed, removed edges struck through', () => {
    const v = toFlowEdge(e({ id: 'x', from: 'a', to: 'b', violating: true }));
    expect(v.style).toMatchObject({ stroke: '#e5484d', strokeDasharray: '6 4' });
    const r = toFlowEdge(e({ id: 'y', from: 'a', to: 'b', status: 'removed' }));
    expect(r.className).toContain('edge-removed');
    expect(r.labelStyle).toMatchObject({ textDecoration: 'line-through' });
  });
});

describe('collapseModel', () => {
  const model: CanvasModel = {
    nodes: [n('p', 'frame'), n('c1', 'node', 'p'), n('c2', 'node', 'p'), n('o', 'node'), n('empty', 'frame')],
    edges: [e({ id: 'e1', from: 'c1', to: 'o' }), e({ id: 'e2', from: 'c1', to: 'c2' })],
  };

  it('hides descendants, counts them and re-attaches edges to the collapsed node', () => {
    const v = collapseModel(model, new Set(['p']));
    expect(v.nodes.map((x) => x.id)).toEqual(['p', 'o', 'empty']);
    expect(v.hidden.get('p')).toBe(2);
    expect(v.edges.map((x) => [x.from, x.to])).toEqual([['p', 'o']]);
  });

  it('turns frames without visible children into node cards', () => {
    const v = collapseModel(model, new Set(['p']));
    expect(v.nodes.find((x) => x.id === 'p')!.kind).toBe('node');
    expect(v.nodes.find((x) => x.id === 'empty')!.kind).toBe('node');
    expect(collapseModel(model, new Set()).nodes.find((x) => x.id === 'p')!.kind).toBe('frame');
  });
});

describe('scopeChain / viewKey', () => {
  const map = mkMap([{ id: 'domain', kind: 'layer', name: 'Domain' }, { id: 'orders', kind: 'module', name: 'Orders', parentId: 'domain' }]);
  const graph = mkGraph([{ id: 'pay', kind: 'block', name: 'Payment integration', parentId: 'arch:orders' }]);

  it('walks graph and map ancestors top-down', () => {
    expect(scopeChain(graph, map, 'pay').map((c) => c.name)).toEqual(['Domain', 'Orders', 'Payment integration']);
    expect(scopeChain(graph, map, 'arch:domain').map((c) => c.name)).toEqual(['Domain']);
  });

  it('builds view keys', () => {
    expect(viewKey('system', 'x')).toBe('system');
    expect(viewKey('class', null)).toBe('class:all');
    expect(viewKey('class', 'pay')).toBe('class:pay');
  });
});
