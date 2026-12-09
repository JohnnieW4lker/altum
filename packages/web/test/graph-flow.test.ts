import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mkGraph, mkMap } from '../../core/test/helpers';
import type { CanvasEdge, CanvasModel, CanvasNode } from '../src/model/canvas';
import { ancestorSets, assignLanes, blocksStraight, detourRoute, obstacleIndex, obstaclesFor, layoutGeometry, segmentHitsRect, type Rect as R } from '../src/screens/graph/routing';
import { facingSides, labelFraction, pairIndexes, pairOffsets, pointOnCubic } from '../src/screens/graph/floating';
import { collapseModel, edgeFocusClass, edgeLabel, edgeMarkClasses, edgeSelectedClass, helperFocusClass, scopeChain, selectableEdgeId, stepFocusClass, toFlowEdge } from '../src/screens/graph/flow';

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

describe('edgeMarkClasses', () => {
  const agg = e({ id: 'agg:a->b', from: 'a', to: 'b', memberIds: ['e1', 'e2', 'e3'] });
  it('highlights a merged arrow when any member is highlighted', () => {
    expect(edgeMarkClasses(agg, undefined, new Set(['e2']))).toBe('edge-highlighted');
    expect(edgeMarkClasses(agg, undefined, new Set(['zzz']))).toBe('');
  });
  it('uses the strongest member diff mark: removed > added > changed', () => {
    expect(edgeMarkClasses(agg, new Map([['e1', 'changed'], ['e2', 'added']]), undefined)).toBe('edge-diff-added');
    expect(edgeMarkClasses(agg, new Map([['e1', 'added'], ['e3', 'removed'], ['e2', 'changed']]), undefined)).toBe('edge-diff-removed');
  });
  it('a plain edge uses its own id', () => {
    expect(edgeMarkClasses(e({ id: 'e1', from: 'a', to: 'b' }), new Map([['e1', 'changed']]), new Set(['e1']))).toBe('edge-diff-changed edge-highlighted');
  });
});

describe('edgeFocusClass', () => {
  it('dims an edge only when both ends are outside the focus', () => {
    const out = new Set(['a', 'b']);
    expect(edgeFocusClass(e({ id: 'x', from: 'a', to: 'b' }), out)).toBe('dimmed-out');
    expect(edgeFocusClass(e({ id: 'x', from: 'a', to: 'in' }), out)).toBe('');
    expect(edgeFocusClass(e({ id: 'x', from: 'in', to: 'in2' }), out)).toBe('');
    expect(edgeFocusClass(e({ id: 'x', from: 'a', to: 'b' }), new Set())).toBe('');
  });
});

describe('collapseModel', () => {
  const model: CanvasModel = {
    nodes: [n('p', 'frame'), n('c1', 'node', 'p'), n('c2', 'node', 'p'), n('o', 'node'), n('empty', 'frame')],
    edges: [e({ id: 'e1', from: 'c1', to: 'o' }), e({ id: 'e2', from: 'c1', to: 'c2' })],
    mode: 'relations', flows: [],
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

describe('collapseModel summaries and merged arrows', () => {
  const nk = (id: string, kind: CanvasNode['kind'], nodeKind: CanvasNode['data']['nodeKind'], parentId?: string): CanvasNode => {
    const x = n(id, kind, parentId);
    return { ...x, data: { ...x.data, nodeKind } };
  };
  const nodes = [nk('pay', 'frame', 'block'), nk('stripe', 'node', 'class', 'pay'), nk('stripeB', 'node', 'interface', 'pay'),
    nk('order', 'node', 'class')];
  const closed = new Set(['pay']);

  it('re-routes a single edge keeping its id', () => {
    const v = collapseModel({ nodes, edges: [e({ id: 'e1', from: 'order', to: 'stripe' })] }, closed);
    expect(v.edges).toEqual([e({ id: 'e1', from: 'order', to: 'pay' })]);
  });

  it('merges edges that land on the same visible pair', () => {
    const v = collapseModel({ nodes, edges: [
      e({ id: 'e1', from: 'order', to: 'stripe', kinds: ['depends-on'], label: 'x' }),
      e({ id: 'e2', from: 'order', to: 'stripeB', kinds: ['calls'] }),
    ] }, closed);
    expect(v.edges).toHaveLength(1);
    expect(v.edges[0]).toMatchObject({ id: 'agg:order->pay', from: 'order', to: 'pay', kinds: ['calls', 'depends-on'], count: 2, violating: false, status: null });
    expect(v.edges[0].label).toBeUndefined();
  });

  it('drops internal edges and propagates violating / common status', () => {
    const v = collapseModel({ nodes, edges: [
      e({ id: 'in', from: 'stripe', to: 'stripeB' }),
      e({ id: 'e1', from: 'order', to: 'stripe', status: 'proposed', violating: true }),
      e({ id: 'e2', from: 'order', to: 'stripeB', status: 'proposed' }),
    ] }, closed);
    expect(v.edges).toHaveLength(1);
    expect(v.edges[0]).toMatchObject({ id: 'agg:order->pay', violating: true, status: 'proposed', count: 2, kinds: ['calls'] });
  });

  it('lists member ids on merged edges', () => {
    const v = collapseModel({ nodes, edges: [e({ id: 'e1', from: 'order', to: 'stripe' }), e({ id: 'e2', from: 'order', to: 'stripeB' })] }, closed);
    expect(v.edges[0].memberIds).toEqual(['e1', 'e2']);
  });

  it('merges a plain edge already pointing at the closed box with re-routed ones', () => {
    const v = collapseModel({ nodes, edges: [e({ id: 'e1', from: 'order', to: 'pay' }), e({ id: 'e2', from: 'order', to: 'stripe' })] }, closed);
    expect(v.edges).toMatchObject([{ id: 'agg:order->pay', count: 2, memberIds: ['e1', 'e2'] }]);
  });

  it('nested closed boxes: only the outermost owns, whatever the set order', () => {
    const nested = [nk('outer', 'frame', 'block'), nk('inner', 'frame', 'block', 'outer'), nk('leaf', 'node', 'class', 'inner'),
      nk('other', 'node', 'class', 'outer'), nk('order', 'node', 'class')];
    const v = collapseModel({ nodes: nested, edges: [e({ id: 'e1', from: 'order', to: 'leaf' })] },
      new Set(['inner', 'outer']), new Set(['leaf']));
    expect([...v.hidden]).toEqual([['outer', 3]]);
    expect([...v.summary]).toEqual([['outer', { classes: 2, changed: 1, steps: [] }]]);
    expect(v.edges).toMatchObject([{ id: 'e1', from: 'order', to: 'outer' }]);
  });

  it('an unseen edge change with a hidden endpoint counts toward the closed box that hides it', () => {
    const two = [...nodes, nk('box2', 'frame', 'block'), nk('inner2', 'node', 'class', 'box2')];
    const edges = [
      e({ id: 'eIn', from: 'order', to: 'stripe' }), // order visible → stripe hidden in pay
      e({ id: 'eBoth', from: 'stripe', to: 'inner2' }), // hidden in pay and in box2
      e({ id: 'eSame', from: 'stripe', to: 'stripeB' }), // both ends inside pay: counted once
      e({ id: 'eVis', from: 'order', to: 'pay' }), // no hidden endpoint
    ];
    const v = collapseModel({ nodes: two, edges }, new Set(['pay', 'box2']), new Set(['eIn', 'eBoth', 'eSame', 'eVis', 'stripe']));
    expect(v.summary.get('pay')).toEqual({ classes: 2, changed: 4, steps: [] });
    expect(v.summary.get('box2')).toEqual({ classes: 1, changed: 1, steps: [] });
  });

  it('summarises hidden classes and changed members', () => {
    const v = collapseModel({ nodes, edges: [] }, closed, new Set(['stripe']));
    expect(v.summary.get('pay')).toEqual({ classes: 2, changed: 1, steps: [] });
    expect(v.hidden.get('pay')).toBe(2);
  });
});

describe('collapseModel in flow mode', () => {
  const nk = (id: string, kind: CanvasNode['kind'], parentId?: string): CanvasNode => n(id, kind, parentId);
  const nodes = [nk('pay', 'frame'), nk('stripe', 'node', 'pay'), nk('stripeB', 'node', 'pay'), nk('order', 'node'), nk('h', 'node')];
  const closed = new Set(['pay']);
  const step = (id: string, from: string, to: string, num: string, flow = 'checkout', color = '#111'): CanvasEdge =>
    e({ id, from, to, kinds: ['flow'], variant: 'step', flow, color, stepNumbers: [num], label: 'x', when: 'w' });

  it('merges two steps into one arrow listing their numbers, keeping a shared colour', () => {
    const v = collapseModel({ nodes, edges: [step('s1', 'order', 'stripe', '2'), step('s2', 'order', 'stripeB', '3a')] }, closed);
    expect(v.edges).toHaveLength(1);
    expect(v.edges[0]).toMatchObject({ id: 'agg:step:order->pay', variant: 'step', flow: 'checkout', color: '#111', stepNumbers: ['2', '3a'], memberIds: ['s1', 's2'] });
    expect(edgeLabel(v.edges[0])).toBe('2 · 3a');
  });

  it('drops the colour when merged steps come from different flows', () => {
    const v = collapseModel({ nodes, edges: [step('s1', 'order', 'stripe', '2'), step('s2', 'order', 'stripeB', '1', 'other', '#222')] }, closed);
    expect(v.edges[0].color).toBeUndefined();
    expect(v.edges[0].flow).toBeUndefined();
  });

  it('merged helper lines never merge with steps and keep relation members', () => {
    const helper = (id: string, from: string, to: string, members: string[]): CanvasEdge =>
      e({ id, from, to, kinds: [], variant: 'helper', memberIds: members });
    const v = collapseModel({ nodes, edges: [
      step('s1', 'order', 'stripe', '1'),
      helper('helper:stripe->order', 'order', 'stripe', ['r1']),
      helper('helper:stripeB->order', 'order', 'stripeB', ['r2', 'r3']),
    ] }, closed, new Set(['r3']));
    expect(v.edges.map((x) => x.id).sort()).toEqual(['agg:helper:order->pay', 's1']);
    const h = v.edges.find((x) => x.variant === 'helper')!;
    expect(h.memberIds).toEqual(['r1', 'r2', 'r3']);
    expect(edgeLabel(h)).toBe('');
    expect(edgeMarkClasses(h, new Map([['r3', 'changed']]), undefined)).toBe('edge-diff-changed');
  });

  it('helper lines in opposite directions to the same closed box merge', () => {
    const helper = (id: string, from: string, to: string, members: string[]): CanvasEdge =>
      e({ id, from, to, kinds: [], variant: 'helper', memberIds: members });
    const v = collapseModel({ nodes, edges: [
      helper('helper:stripe->order', 'order', 'stripe', ['r1']),
      helper('helper:stripeB->order', 'stripeB', 'order', ['r2']),
    ] }, closed);
    expect(v.edges).toHaveLength(1);
    expect(v.edges[0]).toMatchObject({ variant: 'helper', from: 'order', to: 'pay', memberIds: ['r1', 'r2'] });
  });

  it('a closed box summary lists the step numbers inside it', () => {
    const v = collapseModel({ nodes, edges: [step('s2', 'stripeB', 'order', '3a'), step('s1', 'order', 'stripe', '2'),
      step('s0', 'h', 'order', '1')] }, closed);
    expect(v.summary.get('pay')!.steps).toEqual(['2', '3a']);
  });
});

describe('toFlowEdge flow styling', () => {
  it('a step arrow is thick and carries its colour in a CSS variable, never an inline stroke', () => {
    const f = toFlowEdge(e({ id: 's', from: 'a', to: 'b', variant: 'step', color: '#e5484d', flow: 'x', stepNumbers: ['1'] }), 'edge-highlighted');
    expect(f.style).toMatchObject({ '--flow-color': '#e5484d' });
    expect(f.style).not.toHaveProperty('stroke');
    expect(f.style).not.toHaveProperty('strokeWidth'); // width is in CSS so highlight/diff rules can widen it
    expect(f.type).toBe('floating');
    expect(f.labelShowBg).toBe(true);
    // the pill takes the mark colour when the arrow is marked (CSS sets --mark), else the flow colour
    expect(f.labelBgStyle).toMatchObject({ stroke: 'var(--mark, #e5484d)' });
    expect(f.markerEnd).toMatchObject({ color: '#e5484d' });
    expect(f.className).toContain('edge-step');
  });
  it('a helper line is dotted, thin, grey and has no arrow (style in CSS, so focus rules can override it)', () => {
    const f = toFlowEdge(e({ id: 'h', from: 'a', to: 'b', variant: 'helper', kinds: [] }));
    expect(f.style).toBeUndefined();
    expect(f.markerEnd).toBeUndefined();
    expect(f.className).toContain('edge-helper');
    const css = readFileSync(resolve(__dirname, '../src/styles.css'), 'utf8');
    const rule = /\.edge-helper \.react-flow__edge-path\s*\{([^}]*)\}/.exec(css);
    expect(rule?.[1]).toMatch(/stroke-dasharray/);
    expect(rule?.[1]).toMatch(/stroke:\s*#[0-9a-f]{6}/);
    // after the highlight/diff rules, so a change mark never paints a helper line like a step
    expect(css.indexOf('.edge-helper .react-flow__edge-path')).toBeGreaterThan(css.indexOf('.edge-highlighted .react-flow__edge-path'));
    expect(css.indexOf('.edge-helper .react-flow__edge-path')).toBeGreaterThan(css.indexOf('.edge-diff-removed .react-flow__edge-path'));
  });
  it('a selected line is highlighted, including a merged arrow or helper line standing for it', () => {
    const s1 = e({ id: 's1', from: 'a', to: 'b', variant: 'step' });
    const agg = e({ id: 'agg:step:x', from: 'a', to: 'b', variant: 'step', memberIds: ['s2', 's3'] });
    const h = e({ id: 'helper:r->a', from: 'r', to: 'a', variant: 'helper', kinds: [], memberIds: ['r1', 'r2'] });
    const rel = e({ id: 'r9', from: 'a', to: 'b' });
    expect(edgeSelectedClass(s1, 's1')).toBe('edge-selected');
    expect(edgeSelectedClass(agg, 's3')).toBe('edge-selected');
    expect(edgeSelectedClass(h, 'r2')).toBe('edge-selected');
    expect(edgeSelectedClass(rel, 'r9')).toBe('edge-selected');
    expect(edgeSelectedClass(s1, 's2')).toBe('');
    expect(edgeSelectedClass(s1, null)).toBe('');
    // clicking a drawn line selects the graph edge it stands for
    const known = new Set(['s1', 's2', 'r1', 'r9']);
    expect(selectableEdgeId(s1, known)).toBe('s1');
    expect(selectableEdgeId(agg, known)).toBe('s2');
    expect(selectableEdgeId(h, known)).toBe('r1');
    expect(selectableEdgeId(e({ id: 'x', from: 'a', to: 'b' }), known)).toBeNull();
    const css = readFileSync(resolve(__dirname, '../src/styles.css'), 'utf8');
    const rule = /\.edge-selected \.react-flow__edge-path\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/stroke:\s*#4ade80/);
    expect(rule).toMatch(/stroke-dasharray:\s*none/);
    expect(css.lastIndexOf('.edge-selected')).toBeGreaterThan(css.indexOf('.edge-helper.edge-helper-faded'));
  });
  it('clicking a class turns the flow steps touching it green, on top of any mark', () => {
    const s1 = e({ id: 's1', from: 'svc', to: 'x', variant: 'step' });
    const s2 = e({ id: 's2', from: 'y', to: 'svc', variant: 'step' });
    const s3 = e({ id: 's3', from: 'x', to: 'y', variant: 'step' });
    const h1 = e({ id: 'helper:r->svc', from: 'r', to: 'svc', variant: 'helper', kinds: [] });
    expect(stepFocusClass(s1, 'svc')).toBe('edge-step-focus');
    expect(stepFocusClass(s2, 'svc')).toBe('edge-step-focus');
    expect(stepFocusClass(s3, 'svc')).toBe('');
    expect(stepFocusClass(s1, null)).toBe('');
    expect(stepFocusClass(h1, 'svc')).toBe('');
    const css = readFileSync(resolve(__dirname, '../src/styles.css'), 'utf8');
    const rule = /\.edge-step\.edge-step-focus \.react-flow__edge-path\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/stroke:\s*#4ade80/);
    expect(css.indexOf('.edge-step.edge-step-focus .react-flow__edge-path')).toBeGreaterThan(css.indexOf('.edge-step.edge-diff-changed .react-flow__edge-path'));
  });
  it('clicking a class brings its dotted lines forward and fades the other dotted lines', () => {
    const h1 = e({ id: 'helper:repo->svc', from: 'repo', to: 'svc', variant: 'helper', kinds: [] });
    const h2 = e({ id: 'helper:log->other', from: 'log', to: 'other', variant: 'helper', kinds: [] });
    const s = e({ id: 's', from: 'svc', to: 'x', variant: 'step' });
    expect(helperFocusClass(h1, null)).toBe('');
    expect(helperFocusClass(h1, 'svc')).toBe('edge-helper-focus');
    expect(helperFocusClass(h1, 'repo')).toBe('edge-helper-focus');
    expect(helperFocusClass(h2, 'svc')).toBe('edge-helper-faded');
    expect(helperFocusClass(s, 'svc')).toBe('');
    const css = readFileSync(resolve(__dirname, '../src/styles.css'), 'utf8');
    const focus = /\.edge-helper\.edge-helper-focus \.react-flow__edge-path\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(focus).toMatch(/stroke-dasharray:\s*none/);
    expect(Number(/stroke-width:\s*([\d.]+)/.exec(focus)?.[1])).toBeGreaterThanOrEqual(2.5);
    expect(css).toMatch(/\.edge-helper\.edge-helper-faded\s*\{[^}]*opacity:\s*0\.\d/);
    // the focus rules come after the diff/highlight rules, so they win on equal specificity
    expect(css.indexOf('.edge-helper.edge-helper-focus')).toBeGreaterThan(css.indexOf('.edge-diff-removed .react-flow__edge-path'));
  });
  it('no step arrow (plain, removed, violating) carries an inline stroke width', () => {
    for (const x of [{}, { status: 'removed' as const }, { violating: true }]) {
      expect(toFlowEdge(e({ id: 's', from: 'a', to: 'b', variant: 'step', color: '#111', ...x })).style ?? {}).not.toHaveProperty('strokeWidth');
    }
  });
  it('a removed helper line stays grey, thin and dotted, and is faded', () => {
    const f = toFlowEdge(e({ id: 'h', from: 'a', to: 'b', variant: 'helper', kinds: [], status: 'removed' }), 'edge-diff-removed');
    expect(f.style).toMatchObject({ stroke: '#9aa0a6', strokeWidth: 1, strokeDasharray: '2 4', opacity: 0.5 });
    expect(f.className).toContain('edge-helper');
    expect(f.className).toContain('edge-removed');
    expect(f.markerEnd).toBeUndefined();
  });
  it('step width lives in CSS; marked steps are wider, glow and recolour the label pill', () => {
    const css = readFileSync(resolve(__dirname, '../src/styles.css'), 'utf8');
    expect(css).toMatch(/\.edge-step \.react-flow__edge-path\s*\{[^}]*stroke-width:\s*2\.5/);
    for (const m of ['edge-highlighted', 'edge-diff-added', 'edge-diff-changed']) {
      const rule = new RegExp(`\\.edge-step\\.${m} \\.react-flow__edge-path[^{]*\\{([^}]*)\\}`).exec(css);
      expect(rule, m).not.toBeNull();
      expect(rule![1]).toMatch(/stroke-width:\s*[4-9]/);
      expect(rule![1]).toMatch(/drop-shadow/);
      expect(css).toMatch(new RegExp(`\\.${m}[^{]*\\{[^}]*--mark:`));
    }
  });
  it('violating and removed still apply to a step arrow', () => {
    const v = toFlowEdge(e({ id: 's', from: 'a', to: 'b', variant: 'step', color: '#111', violating: true }));
    expect(v.style).toMatchObject({ stroke: '#e5484d', strokeDasharray: '6 4' });
    const r = toFlowEdge(e({ id: 's', from: 'a', to: 'b', variant: 'step', color: '#111', status: 'removed' }), 'edge-diff-removed');
    expect(r.className).toContain('edge-removed');
    expect(r.className).toContain('edge-diff-removed');
  });
});

describe('merged step arrow without a colour', () => {
  it('keeps edge-step and the CSS stroke has a grey fallback', () => {
    const f = toFlowEdge(e({ id: 'agg:step:a->b', from: 'a', to: 'b', variant: 'step', stepNumbers: ['1', '2'] }));
    expect(f.className).toContain('edge-step');
    expect(f.style ?? {}).not.toHaveProperty('--flow-color');
    const css = readFileSync(resolve(__dirname, '../src/styles.css'), 'utf8');
    expect(css).toMatch(/\.edge-step \.react-flow__edge-path\s*\{[^}]*var\(--flow-color,\s*#8a8f98\)/);
  });
});

describe('floating edges', () => {
  const box = (x: number, y: number) => ({ x, y, width: 200, height: 72 });
  it('picks the facing sides by comparing centres', () => {
    expect(facingSides(box(0, 0), box(0, 300))).toEqual({ source: 'bottom', target: 'top' });
    expect(facingSides(box(0, 300), box(0, 0))).toEqual({ source: 'top', target: 'bottom' });
    expect(facingSides(box(0, 0), box(500, 0))).toEqual({ source: 'right', target: 'left' });
    expect(facingSides(box(500, 0), box(0, 0))).toEqual({ source: 'left', target: 'right' });
  });
  it('spreads edges of the same pair (either direction) symmetrically, others stay centred', () => {
    const off = pairOffsets([
      { id: 'a', from: 'x', to: 'y' }, { id: 'b', from: 'y', to: 'x' }, { id: 'c', from: 'x', to: 'y' }, { id: 'd', from: 'x', to: 'z' },
    ]);
    expect(off.get('d')).toBe(0);
    expect(Math.abs(off.get('c')! - off.get('b')!)).toBeGreaterThanOrEqual(48);
    expect(new Set([off.get('a'), off.get('b'), off.get('c')]).size).toBe(3);
    expect((off.get('a')! + off.get('b')! + off.get('c')!)).toBe(0);
  });
  it('is stable under input order', () => {
    const l = [{ id: 'a', from: 'x', to: 'y' }, { id: 'b', from: 'y', to: 'x' }];
    expect(pairOffsets(l)).toEqual(pairOffsets([...l].reverse()));
  });
});

describe('obstacle routing', () => {
  const r = (x: number, y: number, w = 200, h = 72): R => ({ x, y, width: w, height: h });
  // Stacked: source on top, target below, an obstacle in between (like the Domain layer).
  const a = r(0, 0), b = r(0, 400), mid = r(-50, 150, 300, 100);

  it('segment-rect intersection (with margin)', () => {
    expect(segmentHitsRect({ x: 100, y: 72 }, { x: 100, y: 400 }, mid, 0)).toBe(true);
    expect(segmentHitsRect({ x: 400, y: 0 }, { x: 400, y: 500 }, mid, 0)).toBe(false);
    expect(segmentHitsRect({ x: 100, y: 0 }, { x: 100, y: 140 }, mid, 0)).toBe(false);
    expect(segmentHitsRect({ x: 100, y: 0 }, { x: 100, y: 145 }, mid, 8)).toBe(true);
  });

  it('keeps the straight path when nothing is in the way', () => {
    expect(detourRoute(a, b, [r(600, 150)], 0)).toBeNull();
    expect(detourRoute(a, b, [], 0)).toBeNull();
  });

  it('detours through a right lane 24px beyond the union of obstacle, source and target', () => {
    const route = detourRoute(a, b, [mid], 0)!;
    expect(route.side).toBe('right');
    const laneX = 250 + 24; // union right = mid.x + mid.width
    expect(route.points).toEqual([{ x: 200, y: 36 }, { x: laneX, y: 36 }, { x: laneX, y: 436 }, { x: 200, y: 436 }]);
    expect(route.label).toEqual({ x: laneX, y: 236 });
  });

  it('lane index moves the lane out 18px per lane; the left side is chosen when shorter', () => {
    expect(detourRoute(a, b, [mid], 2)!.points[1].x).toBe(250 + 24 + 36);
    const left = detourRoute(r(300, 0), r(300, 400), [r(350, 150, 300, 100)], 1)!;
    expect(left.side).toBe('left');
    expect(left.points[1].x).toBe(300 - 24 - 18);
  });

  it('mirrors for boxes side by side with an obstacle between them', () => {
    const route = detourRoute(r(0, 0), r(600, 0), [r(250, -20, 100, 112)], 0)!;
    expect(['top', 'bottom']).toContain(route.side);
    expect(route.points[0].y === 0 || route.points[0].y === 72).toBe(true);
    expect(route.points[1].y).toBe(route.side === 'bottom' ? 92 + 24 : -20 - 24);
  });

  it('obstacles exclude the endpoints, their ancestors and descendants', () => {
    const parent = new Map<string, string | undefined>([
      ['layer1', undefined], ['layer2', undefined], ['x', 'layer1'], ['y', 'layer2'], ['kid', 'x'], ['z', 'layer2'], ['mid', undefined],
    ]);
    expect(obstaclesFor(parent, 'x', 'y').sort()).toEqual(['mid', 'z']);
  });

  it('precomputed ancestor sets give the same obstacles; the index caches one list per pair', () => {
    const parent = new Map<string, string | undefined>([
      ['layer1', undefined], ['layer2', undefined], ['x', 'layer1'], ['y', 'layer2'], ['kid', 'x'], ['z', 'layer2'], ['mid', undefined],
    ]);
    const anc = ancestorSets(parent);
    expect(anc.get('kid')).toEqual(new Set(['kid', 'x', 'layer1']));
    expect(obstaclesFor(parent, 'x', 'y', anc)).toEqual(obstaclesFor(parent, 'x', 'y'));
    const idx = obstacleIndex(parent);
    expect([...idx('x', 'y')].sort()).toEqual(['mid', 'z']);
    expect(idx('x', 'y')).toBe(idx('x', 'y'));
  });

  it('only obstacles on the straight arrow shape a detour (filtering by blocksStraight changes nothing)', () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return Math.floor((seed / 0x7fffffff) * n); };
    let detours = 0;
    for (let i = 0; i < 400; i++) {
      const ra = r(rnd(1200), rnd(1200), 100 + rnd(200), 40 + rnd(120)), rb = r(rnd(1200), rnd(1200), 100 + rnd(200), 40 + rnd(120));
      const obs = Array.from({ length: 8 }, () => r(rnd(1200), rnd(1200), 50 + rnd(300), 40 + rnd(200)));
      const full = detourRoute(ra, rb, obs, i % 3);
      if (full !== null) detours++;
      expect(detourRoute(ra, rb, obs.filter(blocksStraight(ra, rb)), i % 3)).toEqual(full);
    }
    expect(detours).toBeGreaterThan(50);
  });

  it('floating edges read obstacles from the shared index, not from every node on each change', () => {
    const src = readFileSync(resolve(__dirname, '../src/screens/graph/FloatingEdge.tsx'), 'utf8');
    expect(src).not.toMatch(/useNodes\(/);
    expect(src).toMatch(/obstacleIndex|FloatingGeometry/);
  });

  it('assigns lanes per side in id order, only to detouring edges', () => {
    const rects = new Map<string, R>([['a', a], ['b', b], ['mid', mid]]);
    const parent = new Map<string, string | undefined>([['a', undefined], ['b', undefined], ['mid', undefined]]);
    const lanes = assignLanes([{ id: 'z', from: 'b', to: 'a' }, { id: 'y', from: 'a', to: 'b' }, { id: 'clear', from: 'a', to: 'mid' }], rects, parent);
    expect(lanes.get('y')).toBe(0);
    expect(lanes.get('z')).toBe(1);
    expect(lanes.has('clear')).toBe(false);
  });
});

describe('demo shape: stacked layers', () => {
  // Application (y0) / Domain (y450) / Infrastructure (y900), children at parent-relative positions.
  const nodes = [
    { id: 'app', parentId: undefined }, { id: 'dom', parentId: undefined }, { id: 'inf', parentId: undefined },
    { id: 'PlaceOrder', parentId: 'app' }, { id: 'Order', parentId: 'dom' }, { id: 'payments', parentId: 'inf' }, { id: 'Stripe', parentId: 'payments' },
  ];
  const boxes = {
    app: { x: 0, y: 0, width: 300, height: 200 }, dom: { x: 0, y: 450, width: 300, height: 200 }, inf: { x: 0, y: 900, width: 300, height: 260 },
    PlaceOrder: { x: 100, y: 120 }, Order: { x: 100, y: 85 }, payments: { x: 20, y: 40, width: 260, height: 200 }, Stripe: { x: 40, y: 100 },
  };
  const size = () => ({ width: 200, height: 72 });
  const { rects, parentOf } = layoutGeometry(nodes, boxes, size);

  it('accumulates parent offsets into absolute rects', () => {
    expect(rects.get('Order')).toMatchObject({ x: 100, y: 535, width: 200, height: 72 });
    expect(rects.get('Stripe')).toMatchObject({ x: 60, y: 1040 });
  });
  it('PlaceOrder -> Stripe detours around the Domain layer; ancestors are no obstacles', () => {
    const obs = obstaclesFor(parentOf, 'PlaceOrder', 'Stripe');
    expect(obs).toContain('dom');
    expect(obs).toContain('Order');
    expect(obs).not.toContain('app');
    expect(obs).not.toContain('payments');
    const route = detourRoute(rects.get('PlaceOrder')!, rects.get('Stripe')!, obs.map((id) => rects.get(id)!), 0)!;
    expect(route).not.toBeNull();
    expect(route.points[1].x).toBeGreaterThan(300); // outside the layer frames
  });
  it('lanes are assigned to both detouring arrows', () => {
    const lanes = assignLanes([{ id: 'refund', from: 'PlaceOrder', to: 'Stripe' }, { id: '3b', from: 'Stripe', to: 'PlaceOrder' }], rects, parentOf);
    expect([...lanes.entries()].sort()).toEqual([['3b', 0], ['refund', 1]]);
  });
});

describe('label staggering', () => {
  it('fractions stagger 0.5, 0.3, 0.7, 0.2, 0.8 and wrap', () => {
    expect([0, 1, 2, 3, 4].map(labelFraction)).toEqual([0.5, 0.3, 0.7, 0.2, 0.8]);
    expect(labelFraction(7)).toBe(0.5);
  });
  it('pair indexes follow id order within a pair, either direction', () => {
    const idx = pairIndexes([{ id: 'b', from: 'y', to: 'x' }, { id: 'a', from: 'x', to: 'y' }, { id: 'c', from: 'x', to: 'z' }]);
    expect([idx.get('a'), idx.get('b'), idx.get('c')]).toEqual([0, 1, 0]);
  });
  it('points on a cubic', () => {
    const p = { x: 0, y: 0 }, q = { x: 0, y: 100 };
    expect(pointOnCubic(p, { x: 0, y: 50 }, { x: 0, y: 50 }, q, 0.5)).toEqual({ x: 0, y: 50 });
    expect(pointOnCubic(p, p, q, q, 0)).toEqual(p);
  });
});

describe('scopeChain', () => {
  const map = mkMap([{ id: 'domain', kind: 'layer', name: 'Domain' }, { id: 'orders', kind: 'module', name: 'Orders', parentId: 'domain' }]);
  const graph = mkGraph([{ id: 'pay', kind: 'block', name: 'Payment integration', parentId: 'arch:orders' }]);

  it('walks graph and map ancestors top-down', () => {
    expect(scopeChain(graph, map, 'pay').map((c) => c.name)).toEqual(['Domain', 'Orders', 'Payment integration']);
    expect(scopeChain(graph, map, 'arch:domain').map((c) => c.name)).toEqual(['Domain']);
  });
});
