import { describe, expect, it } from 'vitest';
import type { Violation } from '@altum/core';
import { mkGraph, mkMap } from '../../core/test/helpers';
import { withGhosts } from '../src/model/diff';
import { FLOW_COLORS, canvasView, defaultOpen, mapView } from '../src/model/canvas';
import { edgeLabel } from '../src/screens/graph/flow';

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

describe('canvasView flow mode', () => {
  const m = mkMap([{ id: 'domain', kind: 'layer', name: 'Domain' }]);
  const nodes = [
    { id: 'blk', kind: 'block' as const, name: 'blk', parentId: 'arch:domain' },
    { id: 'A', kind: 'class' as const, name: 'A', parentId: 'blk' },
    { id: 'B', kind: 'class' as const, name: 'B', parentId: 'blk' },
    { id: 'C', kind: 'class' as const, name: 'C', parentId: 'blk' },
    { id: 'H', kind: 'class' as const, name: 'H', parentId: 'blk' },
    { id: 'H2', kind: 'interface' as const, name: 'H2', parentId: 'blk' },
    { id: 'Lone', kind: 'block' as const, name: 'Lone', parentId: 'arch:domain' },
  ];
  const g = mkGraph(nodes, [
    { id: 's1', from: 'A', to: 'B', kind: 'flow', flow: 'checkout', label: 'place order' },
    { id: 's2', from: 'B', to: 'C', kind: 'flow', flow: 'checkout', after: 's1', label: 'charge card', when: 'paid' },
    { id: 's3', from: 'B', to: 'A', kind: 'flow', flow: 'checkout', after: 's1' },
    { id: 'r1', from: 'C', to: 'H', kind: 'depends-on' },
    { id: 'r2', from: 'H', to: 'C', kind: 'calls' },
    { id: 'r3', from: 'A', to: 'B', kind: 'depends-on' },
    { id: 'r4', from: 'H', to: 'H2', kind: 'implements' },
    { id: 'r5', from: 'A', to: 'H2', kind: 'calls' },
    { id: 'r6', from: 'Lone', to: 'A', kind: 'depends-on' },
    { id: 'z1', from: 'H', to: 'H2', kind: 'flow', flow: 'audit' },
  ]);
  const node = (v: ReturnType<typeof canvasView>, id: string) => v.nodes.find((n) => n.id === id)!;

  it('relations mode for a graph without flow edges', () => {
    const v = canvasView(graph(), map(), []);
    expect(v.mode).toBe('relations');
    expect(v.flows).toEqual([]);
    expect(v.nodes.every((n) => n.data.role === undefined)).toBe(true);
    expect(v.edges.every((e) => e.variant === undefined)).toBe(true);
    expect(mapView(map(), {})).toMatchObject({ mode: 'relations', flows: [] });
  });

  it('draws only steps and helper lines, with roles', () => {
    const v = canvasView(g, m, []);
    expect(v.mode).toBe('flows');
    expect(v.flows).toEqual(['audit', 'checkout']);
    // all flows: audit makes H and H2 main too
    expect(v.edges.filter((e) => e.variant === 'step').map((e) => e.id).sort()).toEqual(['s1', 's2', 's3', 'z1']);
    expect(v.edges.every((e) => e.variant !== undefined)).toBe(true);
    expect(node(v, 'blk').data.role).toBeUndefined();
    expect(node(v, 'Lone').data.role).toBeUndefined();
  });

  it('labels steps with numbers, label and condition', () => {
    const v = canvasView(g, m, [], { flow: 'checkout' });
    const s2 = v.edges.find((e) => e.id === 's2')!;
    expect(s2).toMatchObject({ variant: 'step', kinds: ['flow'], flow: 'checkout', stepNumbers: ['2a'], when: 'paid', label: 'charge card' });
    expect(edgeLabel(s2)).toBe('2a charge card [paid]');
    expect(edgeLabel(v.edges.find((e) => e.id === 's3')!)).toBe('2b');
  });

  it('a selected flow hides other flows and demotes their-only classes to helper', () => {
    const v = canvasView(g, m, [viol('r2')], { flow: 'checkout' });
    expect(v.edges.filter((e) => e.variant === 'step').map((e) => e.id)).toEqual(['s1', 's2', 's3']);
    expect(['A', 'B', 'C'].map((id) => node(v, id).data.role)).toEqual(['main', 'main', 'main']);
    expect(node(v, 'H').data.role).toBe('helper');
    expect(node(v, 'H2').data.role).toBe('helper');
    expect(node(v, 'B').data.steps).toEqual(['1', '2a', '2b']);
    expect(node(v, 'C').data.steps).toEqual(['2a']);
    const helpers = v.edges.filter((e) => e.variant === 'helper');
    // H–C deduplicated (r1, r2), A–H2 (r5), H–H2 between two helpers (r4: an implementation and its interface);
    // none between mains (r3); block Lone has no role (r6)
    expect(helpers.map((e) => e.id).sort()).toEqual(['helper:H->C', 'helper:H->H2', 'helper:H2->A']);
    expect(helpers.find((e) => e.id === 'helper:H->H2')).toMatchObject({ from: 'H', to: 'H2', memberIds: ['r4'] });
    const hc = helpers.find((e) => e.id === 'helper:H->C')!;
    expect(hc.memberIds).toEqual(['r1', 'r2']);
    expect(hc.violating).toBe(true);
    expect(edgeLabel(hc)).toBe('');
  });

  it('diff view: ghost (removed) steps never renumber live steps; a ghost keeps its old number', () => {
    const ns = [{ id: 'A', kind: 'class' as const, name: 'A' }, { id: 'B', kind: 'class' as const, name: 'B' }, { id: 'C', kind: 'class' as const, name: 'C' }];
    const old = mkGraph(ns, [
      { id: 's1', from: 'A', to: 'B', kind: 'flow', flow: 'f' },
      { id: 's2', from: 'B', to: 'C', kind: 'flow', flow: 'f', after: 's1' },
      { id: 's3', from: 'C', to: 'A', kind: 'flow', flow: 'f', after: 's2' },
    ]);
    const live = mkGraph(ns, [
      { id: 's1', from: 'A', to: 'B', kind: 'flow', flow: 'f' },
      { id: 's3', from: 'C', to: 'A', kind: 'flow', flow: 'f', after: 's1' },
    ]);
    const shown = withGhosts(live, old, new Set(['s2']));
    const v = canvasView(shown, mkMap([]), [], { ghosts: { ids: new Set(['s2']), old } });
    const num = (id: string) => v.edges.find((x) => x.id === id)!.stepNumbers;
    expect(num('s1')).toEqual(['1']);
    expect(num('s3')).toEqual(['2']); // live numbering, not 2b next to the ghost
    expect(num('s2')).toEqual(['2']); // the ghost's number in the viewed revision
    // a ghost unknown to the old doc's flows gets no number
    const bare = canvasView(shown, mkMap([]), [], { ghosts: { ids: new Set(['s2']), old: live } });
    expect(bare.edges.find((x) => x.id === 's2')!.stepNumbers).toEqual([]);
    expect(bare.edges.find((x) => x.id === 's3')!.stepNumbers).toEqual(['2']);
  });

  it('colours per flow from the sorted flow names', () => {
    const all = canvasView(g, m, []);
    expect(all.edges.find((e) => e.id === 'z1')!.color).toBe(FLOW_COLORS[0]);
    expect(all.edges.find((e) => e.id === 's1')!.color).toBe(FLOW_COLORS[1]);
    expect(FLOW_COLORS.length).toBeGreaterThanOrEqual(6);
    // no flow colour may read as a mark: diff-added green, highlight/changed cyan, violating/removed red
    const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const dist = (a: string, b: string) => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i]));
    for (const c of FLOW_COLORS) for (const m of ['#2a9d5c', '#22d3ee', '#e5484d']) expect(dist(c, m), `${c} vs ${m}`).toBeGreaterThan(100);
    // and flows stay distinguishable from each other
    for (const a of FLOW_COLORS) for (const b of FLOW_COLORS) if (a !== b) expect(dist(a, b), `${a} vs ${b}`).toBeGreaterThan(70);
    const one = canvasView(g, m, [], { flow: 'checkout' });
    expect(one.edges.find((e) => e.id === 's1')!.color).toBe(FLOW_COLORS[1]);
  });

  it('an unknown selected flow means all flows', () => {
    const v = canvasView(g, m, [], { flow: 'renamed-away' });
    expect(v.edges.filter((e) => e.variant === 'step')).toHaveLength(4);
  });

  it('a step with a dangling after is still drawn as a first step', () => {
    const g2 = mkGraph(nodes, [{ id: 'x', from: 'A', to: 'B', kind: 'flow', flow: 'f', after: 'gone' }]);
    const v = canvasView(g2, m, []);
    expect(v.edges).toMatchObject([{ id: 'x', variant: 'step', stepNumbers: ['1'] }]);
  });

  it('defaultOpen opens the path to a changed relation hidden behind a helper line', () => {
    const v = canvasView(g, m, [], { flow: 'checkout' });
    expect(v.edges.some((e) => e.id === 'r1')).toBe(false);
    expect(defaultOpen(v, new Set()).has('blk')).toBe(false);
    expect(defaultOpen(v, new Set(['r1'])).has('blk')).toBe(true);
  });

  it('defaultOpen opens the path to a changed step edge', () => {
    const v = canvasView(g, m, []);
    expect(defaultOpen(v, new Set(['s2'])).has('blk')).toBe(true);
  });

  it('a step ending at an arch: frame makes it main with its step numbers', () => {
    const g2 = mkGraph(nodes, [{ id: 'x', from: 'A', to: 'arch:domain', kind: 'flow', flow: 'f' }]);
    const v = canvasView(g2, m, []);
    expect(node(v, 'arch:domain').kind).toBe('frame');
    expect(node(v, 'arch:domain').data).toMatchObject({ role: 'main', steps: ['1'] });
    expect(v.edges).toMatchObject([{ id: 'x', from: 'A', to: 'arch:domain', variant: 'step' }]);
  });
});

describe('functions inside a class', () => {
  it('the class becomes a box holding its function cards', () => {
    const g = mkGraph([
      { id: 'Canvas', kind: 'class', name: 'Canvas', parentId: 'arch:orders' },
      { id: 'builtEdges', kind: 'function', name: 'builtEdges', parentId: 'Canvas' },
    ], []);
    const nodes = canvasView(g, map(), []).nodes;
    expect(nodes.find((n) => n.id === 'Canvas')?.kind).toBe('frame');
    expect(nodes.find((n) => n.id === 'builtEdges')).toMatchObject({ kind: 'node', parentId: 'Canvas' });
  });
});

describe('empty architecture', () => {
  it('is counted, and left out when asked, keeping elements with nodes or edges and their ancestors', () => {
    const g = mkGraph([{ id: 'Order', kind: 'class', name: 'Order', parentId: 'arch:orders' }], [
      { id: 'x', from: 'Order', to: 'arch:infra', kind: 'depends-on' },
    ]);
    const all = canvasView(g, map(), []);
    expect(all.emptyArch).toBe(2); // app, billing
    expect(all.nodes.some((n) => n.id === 'arch:billing')).toBe(true);
    const lean = canvasView(g, map(), [], { hideEmptyArch: true });
    expect(lean.nodes.map((n) => n.id).filter((id) => id.startsWith('arch:')).sort()).toEqual(['arch:domain', 'arch:infra', 'arch:orders']);
    expect(lean.nodes.find((n) => n.id === 'arch:domain')?.kind).toBe('frame');
  });
});
