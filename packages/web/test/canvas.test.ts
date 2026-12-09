import { describe, expect, it } from 'vitest';
import type { Violation } from '@altum/core';
import { mkGraph, mkMap } from '../../core/test/helpers';
import { canvasView, classView, defaultOpen, mapView, systemView } from '../src/model/canvas';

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

describe('systemView', () => {
  const v = systemView(graph(), map(), []);
  const node = (id: string) => v.nodes.find((n) => n.id === id)!;

  it('shows map frames nested and the block, no class nodes', () => {
    expect(v.nodes.map((n) => n.id).sort()).toEqual(
      ['arch:app', 'arch:billing', 'arch:domain', 'arch:infra', 'arch:orders', 'payments'],
    );
    expect(node('arch:orders').kind).toBe('frame');
    expect(node('arch:orders').parentId).toBe('arch:domain');
    expect(node('payments').parentId).toBe('arch:infra');
    expect(node('payments').data.isBlock).toBe(true);
  });

  it('counts hidden class nodes', () => {
    expect(node('arch:orders').data.hiddenClassCount).toBe(1);
    expect(node('payments').data.hiddenClassCount).toBe(2);
  });

  it('aggregates edges and hides internal ones', () => {
    expect(v.edges.map((e) => [e.from, e.to, e.count])).toEqual([
      ['arch:app', 'arch:orders', 1],
      ['arch:orders', 'payments', 1],
    ]);
    expect(v.edges.every((e) => !e.violating)).toBe(true);
  });

  it('dims map elements with no graph nodes', () => {
    expect(node('arch:billing').data.dimmed).toBe(true);
    expect(node('arch:orders').data.dimmed).toBe(false);
    expect(node('arch:domain').data.dimmed).toBe(false);
  });

  it('computes progress and status', () => {
    expect(node('payments').data.progress).toEqual({ done: 1, total: 2 });
    expect(node('arch:infra').data.progress).toEqual({ done: 1, total: 2 });
    expect(node('arch:domain').data.progress).toEqual({ done: 0, total: 1 });
    expect(node('payments').data.status).toBe('in-progress');
  });

  it('marks violating aggregated edges', () => {
    const w = systemView(graph(), map(), [viol('e2')]);
    expect(w.edges.find((e) => e.to === 'payments')!.violating).toBe(true);
    expect(w.edges.find((e) => e.to === 'arch:orders')!.violating).toBe(false);
  });

  it('handles dangling placement without throwing', () => {
    const g = graph();
    Object.assign(g.nodes, {
      Lost: { ...g.nodes.Order, id: 'Lost', kind: 'module', name: 'Lost', parentId: 'arch:gone' },
    });
    g.edges.bad = { ...g.edges.e1, id: 'bad', from: 'PlaceOrder', to: 'arch:missing' };
    const w = systemView(g, map(), []);
    expect(w.nodes.find((n) => n.id === '__unplaced')!.data.name).toBe('Unplaced');
    expect(w.nodes.find((n) => n.id === 'Lost')!.parentId).toBe('__unplaced');
    expect(w.edges.some((e) => e.to === 'arch:missing')).toBe(false);
  });
});

describe('classView', () => {
  it('scopes to a block', () => {
    const v = classView(graph(), map(), [], 'payments');
    expect(v.nodes.map((n) => n.id).sort()).toEqual(['PaymentGateway', 'StripeGateway', 'payments']);
    expect(v.nodes.find((n) => n.id === 'payments')!.kind).toBe('frame');
    expect(v.nodes.find((n) => n.id === 'StripeGateway')!.parentId).toBe('payments');
    expect(v.edges).toHaveLength(1);
    expect(v.edges[0]).toMatchObject({ id: 'e3', kinds: ['implements'], label: 'impl', count: 1 });
  });

  it('scopes to an arch element', () => {
    const v = classView(graph(), map(), [], 'arch:domain');
    expect(v.nodes.map((n) => n.id)).toEqual(['Order']);
  });

  it('shows everything with null scope and flags violations', () => {
    const v = classView(graph(), map(), [viol('e2')], null);
    expect(v.nodes.map((n) => n.id).sort()).toEqual(
      ['Order', 'PaymentGateway', 'PlaceOrder', 'StripeGateway', 'payments'],
    );
    expect(v.edges).toHaveLength(3);
    expect(v.edges.find((e) => e.id === 'e2')!.violating).toBe(true);
  });

  it('puts dangling nodes under unplaced and drops dangling edges', () => {
    const g = graph();
    Object.assign(g.nodes, {
      Lost: { ...g.nodes.Order, id: 'Lost', name: 'Lost', parentId: 'arch:gone' },
    });
    g.edges.bad = { ...g.edges.e1, id: 'bad', from: 'Lost', to: 'arch:missing' };
    const v = classView(g, map(), [], null);
    expect(v.nodes.find((n) => n.id === 'Lost')!.parentId).toBe('__unplaced');
    expect(v.nodes.find((n) => n.id === '__unplaced')!.kind).toBe('unplaced');
    expect(v.edges.some((e) => e.id === 'bad')).toBe(false);
  });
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
    expect(systemView(graph(), m, []).nodes.find((n) => n.id === 'arch:app')!.data.status).toBe('in-progress');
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
