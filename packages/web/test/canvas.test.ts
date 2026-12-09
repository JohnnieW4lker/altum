import { describe, expect, it } from 'vitest';
import type { Violation } from '@altum/core';
import { mkGraph, mkMap } from '../../core/test/helpers';
import { canvasView, defaultOpen, mapView } from '../src/model/canvas';

const map = () =>
  mkMap([
    { id: 'domain', kind: 'layer', name: 'Domain' },
    { id: 'app', kind: 'layer', name: 'App' },
    { id: 'infra', kind: 'layer', name: 'Infra' },
    { id: 'orders', kind: 'module', name: 'Orders', parentId: 'domain' },
    { id: 'billing', kind: 'module', name: 'Billing', parentId: 'domain' },
  ]);

const graph = () =>
  mkGraph(
    [
      { id: 'Order', kind: 'class', name: 'Order', parentId: 'arch:orders' },
      { id: 'PlaceOrder', kind: 'class', name: 'PlaceOrder', parentId: 'arch:app' },
      { id: 'payments', kind: 'block', name: 'payments', parentId: 'arch:infra' },
      { id: 'PaymentGateway', kind: 'interface', name: 'PaymentGateway', parentId: 'payments', status: 'done' },
      { id: 'StripeGateway', kind: 'class', name: 'StripeGateway', parentId: 'payments' },
    ],
    [
      { id: 'e1', from: 'PlaceOrder', to: 'Order', kind: 'creates' },
      { id: 'e2', from: 'Order', to: 'PaymentGateway', kind: 'depends-on' },
      { id: 'e3', from: 'StripeGateway', to: 'PaymentGateway', kind: 'implements', label: 'impl' },
    ],
  );

const viol = (edgeId: string): Violation => ({
  edgeId,
  ruleOwner: 'domain',
  rule: { type: 'may-not-depend-on', target: 'infra' },
  message: 'x',
});

describe('mapView', () => {
  it('nests by parentId and passes touchedBy through', () => {
    const m = map();
    m.edges.me = { ...mkMap([], [{ id: 'me', from: 'app', to: 'domain', kind: 'depends-on' }]).edges.me };
    const v = mapView(m, { orders: ['feat/x'] });
    expect(v.nodes.find((n) => n.id === 'orders')!.parentId).toBe('domain');
    expect(v.nodes.find((n) => n.id === 'orders')!.data.touchedBy).toEqual(['feat/x']);
    expect(v.nodes.find((n) => n.id === 'app')!.data.touchedBy).toEqual([]);
    expect(v.edges).toHaveLength(1);
    expect(v.edges[0]).toMatchObject({ from: 'app', to: 'domain' });
  });

  it('uses the map node status', () => {
    const m = map();
    m.nodes.app.status = 'in-progress';
    expect(mapView(m, {}).nodes.find((n) => n.id === 'app')!.data.status).toBe('in-progress');
    expect(canvasView(graph(), m, []).nodes.find((n) => n.id === 'arch:app')!.data.status).toBe('in-progress');
  });
});

describe('canvasView / defaultOpen', () => {
  const m = mkMap([{ id: 'domain', kind: 'layer', name: 'Domain' }, { id: 'idle', kind: 'layer', name: 'Idle' }]);
  const g = mkGraph(
    [
      { id: 'pay', kind: 'block', name: 'pay', parentId: 'arch:domain' },
      { id: 'order', kind: 'class', name: 'order', parentId: 'arch:domain' },
      { id: 'stripe', kind: 'class', name: 'stripe', parentId: 'pay' },
      { id: 'lost', kind: 'class', name: 'lost', parentId: 'arch:gone' },
    ],
    [{ id: 'e1', from: 'order', to: 'stripe', kind: 'depends-on' }],
  );
  const v = canvasView(g, m, [viol('e1')]);
  const node = (id: string) => v.nodes.find((n) => n.id === id)!;

  it('nests map frames, blocks and classes', () => {
    expect(node('stripe').parentId).toBe('pay');
    expect(node('pay').parentId).toBe('arch:domain');
    expect(node('order').parentId).toBe('arch:domain');
    expect(node('lost').parentId).toBe('__unplaced');
    expect(node('arch:domain').kind).toBe('frame');
    expect(node('pay').kind).toBe('frame');
    expect(node('order').kind).toBe('node');
  });

  it('dims untouched map elements and keeps every edge', () => {
    expect(node('arch:idle').data.dimmed).toBe(true);
    expect(node('arch:domain').data.dimmed).toBe(false);
    expect(v.edges).toEqual([
      { id: 'e1', from: 'order', to: 'stripe', kinds: ['depends-on'], count: 1, status: expect.anything(), violating: true },
    ]);
  });

  it('opens top-level boxes with children plus ancestors of changed ids', () => {
    const open = defaultOpen(v, new Set(['stripe']));
    expect(open.has('arch:domain')).toBe(true);
    expect(open.has('pay')).toBe(true);
    const none = defaultOpen(v, new Set());
    expect(none.has('arch:domain')).toBe(true);
    expect(none.has('pay')).toBe(false);
    expect(none.has('arch:idle')).toBe(false);
    expect(defaultOpen(v, new Set(['e1'])).has('pay')).toBe(true);
  });
});

describe('canvasView robustness', () => {
  const m = mkMap([{ id: 'domain', kind: 'layer', name: 'Domain' }]);
  it('puts parent cycles under __unplaced', () => {
    const g = mkGraph([
      { id: 'a', kind: 'class', name: 'a', parentId: 'b' },
      { id: 'b', kind: 'class', name: 'b', parentId: 'a' },
    ], []);
    const v = canvasView(g, m, []);
    expect(v.nodes.find((n) => n.id === '__unplaced')).toBeDefined();
    for (const id of ['a', 'b']) {
      let cur: string | undefined = id;
      for (let i = 0; i < 5 && cur !== '__unplaced' && cur !== undefined; i++) cur = v.nodes.find((n) => n.id === cur)!.parentId;
      expect(cur).toBe('__unplaced');
    }
  });
  it('childless map elements are nodes', () => {
    const v = canvasView(mkGraph([], []), m, []);
    expect(v.nodes.find((n) => n.id === 'arch:domain')!.kind).toBe('node');
  });
  it('drops edges with an endpoint not in the model', () => {
    const g = mkGraph([{ id: 'a', kind: 'class', name: 'a', parentId: 'arch:domain' }],
      [{ id: 'e1', from: 'a', to: 'ghost', kind: 'depends-on' }]);
    expect(canvasView(g, m, []).edges).toEqual([]);
  });
});

describe('canvasView progress rollup', () => {
  const m = mkMap([
    { id: 'domain', kind: 'layer', name: 'Domain' },
    { id: 'orders', kind: 'module', name: 'Orders', parentId: 'domain' },
    { id: 'idle', kind: 'layer', name: 'Idle' },
  ]);
  const g = mkGraph([
    { id: 'pay', kind: 'block', name: 'pay', parentId: 'arch:orders' },
    { id: 'sub', kind: 'block', name: 'sub', parentId: 'pay' },
    { id: 'a', kind: 'class', name: 'a', parentId: 'sub', status: 'done' },
    { id: 'b', kind: 'class', name: 'b', parentId: 'pay', status: 'proposed' },
    { id: 'leafBlock', kind: 'block', name: 'leafBlock', parentId: 'pay', status: 'done' },
    { id: 'old', kind: 'class', name: 'old', parentId: 'pay', status: 'existing' },
    { id: 'top', kind: 'class', name: 'top', parentId: 'arch:domain', status: 'done' },
  ]);
  const v = canvasView(g, m, []);
  const p = (id: string) => v.nodes.find((n) => n.id === id)!.data.progress;

  it('a graph block counts class leaves and childless blocks in its subtree, skipping existing', () => {
    expect(p('pay')).toEqual({ done: 2, total: 3 });
    expect(p('sub')).toEqual({ done: 1, total: 1 });
    expect(p('a')).toBeNull();
    expect(p('leafBlock')).toBeNull();
  });

  it('a map frame sums progress over its whole map subtree', () => {
    expect(p('arch:orders')).toEqual({ done: 2, total: 3 });
    expect(p('arch:domain')).toEqual({ done: 3, total: 4 });
    expect(p('arch:idle')).toEqual({ done: 0, total: 0 });
  });

  it('a block status rolls up from its leaves', () => {
    expect(v.nodes.find((n) => n.id === 'pay')!.data.status).toBe('in-progress');
    expect(v.nodes.find((n) => n.id === 'sub')!.data.status).toBe('done');
  });
});
