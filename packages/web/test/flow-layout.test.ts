import { describe, expect, it } from 'vitest';
import type { CanvasEdge, CanvasNode } from '../src/model/canvas';
import { flowLayout } from '../src/model/flowLayout';
import { FRAME_HEADER_PAD, SPACING, mergeLayout, type Box } from '../src/model/layout';

const data = { name: '', nodeKind: null, status: 'existing', description: '', dimmed: false, hiddenClassCount: 0, progress: null, isBlock: false } as CanvasNode['data'];
const box = (id: string, parentId?: string): CanvasNode => ({ id, kind: 'frame', parentId, data });
const leaf = (id: string, parentId?: string, role: 'main' | 'helper' = 'main'): CanvasNode => ({ id, kind: 'node', parentId, data: { ...data, role } });
const step = (from: string, to: string, n: string): CanvasEdge =>
  ({ id: `s-${n}`, from, to, kinds: ['flow'], count: 1, status: null, violating: false, variant: 'step', stepNumbers: [n] });
const helperLine = (helper: string, main: string): CanvasEdge =>
  ({ id: `helper:${helper}->${main}`, from: helper, to: main, kinds: ['calls'], count: 1, status: null, violating: false, variant: 'helper' });
const sizes = (x: CanvasNode) => (x.kind === 'frame' ? { width: 240, height: 90 } : x.data.role === 'helper' ? { width: 170, height: 61 } : { width: 200, height: 72 });

/** Absolute rectangles from parent-relative boxes. */
function abs(nodes: CanvasNode[], boxes: Record<string, Box>): Record<string, Box> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const at = (id: string): { x: number; y: number } => {
    const p = byId.get(id)!.parentId;
    if (p === undefined) return { x: boxes[id].x, y: boxes[id].y };
    const q = at(p);
    return { x: q.x + boxes[id].x, y: q.y + boxes[id].y };
  };
  return Object.fromEntries(nodes.map((n) => [n.id, { ...at(n.id), width: boxes[n.id].width, height: boxes[n.id].height }]));
}
const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const midY = (b: Box) => b.y + b.height / 2;

// app (Presentation) → service (Application) → entity (Domain) → client (Infrastructure) → service → db (Infrastructure)
const lanes = [
  box('sys'),
  box('z-presentation', 'sys'), box('application', 'sys'), box('domain', 'sys'), box('infra', 'sys'),
  leaf('cli', 'z-presentation'), leaf('svc', 'application'), leaf('entity', 'domain'), leaf('client', 'infra'), leaf('db', 'infra'),
  leaf('repo', 'domain', 'helper'), leaf('lonely', 'domain', 'helper'),
];
const flow = [
  step('cli', 'svc', '1'), step('svc', 'entity', '2'), step('entity', 'client', '3'), step('client', 'svc', '4'),
  step('svc', 'db', '5a'), step('svc', 'entity', '5b'), helperLine('repo', 'svc'),
];

describe('flowLayout (swimlanes)', () => {
  const boxes = flowLayout(lanes, flow, sizes, SPACING.normal);
  const r = abs(lanes, boxes);

  it('gives every node a box', () => {
    for (const n of lanes) expect(boxes[n.id]).toBeDefined();
  });

  it('puts the lanes side by side in the order the flow first enters them', () => {
    const order = ['z-presentation', 'application', 'domain', 'infra'].sort((a, b) => r[a].x - r[b].x);
    expect(order).toEqual(['z-presentation', 'application', 'domain', 'infra']);
    expect(r['application'].x).toBe(r['z-presentation'].x + r['z-presentation'].width + SPACING.normal);
  });

  it('lines the lanes up: same top, same height', () => {
    for (const id of ['application', 'domain', 'infra']) {
      expect(r[id].y).toBe(r['z-presentation'].y);
      expect(r[id].height).toBe(r['z-presentation'].height);
    }
  });

  it('runs the steps downwards in step order', () => {
    expect(midY(r.cli)).toBeLessThan(midY(r.svc));
    expect(midY(r.svc)).toBeLessThan(midY(r.entity));
    expect(midY(r.entity)).toBeLessThan(midY(r.client));
    expect(midY(r.client)).toBeLessThan(midY(r.db));
  });

  it('puts a helper level with the main class it serves', () => {
    expect(r.repo.y).toBe(r.svc.y);
  });

  it('puts a class with no step and no main below the flow classes of its column', () => {
    expect(r.lonely.y).toBeGreaterThanOrEqual(r.entity.y + r.entity.height + SPACING.normal);
  });

  it('overlaps nothing and keeps every child inside its box, below the header', () => {
    const leaves = lanes.filter((n) => n.kind === 'node');
    for (let i = 0; i < leaves.length; i++) for (let j = i + 1; j < leaves.length; j++) expect(overlap(r[leaves[i].id], r[leaves[j].id])).toBe(false);
    for (const n of lanes) {
      if (n.parentId === undefined) continue;
      const b = boxes[n.id], p = r[n.parentId];
      expect(b.y).toBeGreaterThanOrEqual(FRAME_HEADER_PAD);
      expect(b.x).toBeGreaterThanOrEqual(20);
      expect(r[n.id].x + r[n.id].width).toBeLessThanOrEqual(p.x + p.width);
      expect(r[n.id].y + r[n.id].height).toBeLessThanOrEqual(p.y + p.height);
    }
  });

  it('stacks consecutive steps in one column a full gap apart', () => {
    const one = [box('l'), leaf('a', 'l'), leaf('b', 'l'), leaf('c', 'l')];
    const q = abs(one, flowLayout(one, [step('a', 'b', '1'), step('b', 'c', '2')], sizes, SPACING.roomy));
    expect(q.b.y).toBe(q.a.y + q.a.height + SPACING.roomy);
    expect(q.c.y).toBe(q.b.y + q.b.height + SPACING.roomy);
    expect(q.a.x).toBe(q.b.x);
  });

  it('puts boxes the flow never enters after the lanes it does', () => {
    const more = [...lanes, box('legacy', 'sys'), leaf('old', 'legacy', 'helper')];
    const q = abs(more, flowLayout(more, flow, sizes, SPACING.normal));
    expect(q.legacy.x).toBeGreaterThan(q.infra.x);
  });

  it('lays out a closed box (no visible children) as a card in its column', () => {
    const closed = [box('sys'), box('a', 'sys'), box('b', 'sys'), leaf('x', 'a'), { ...box('shut', 'b'), kind: 'node' as const }];
    const q = abs(closed, flowLayout(closed, [step('x', 'shut', '1')], sizes, SPACING.normal));
    expect(q.b.x).toBeGreaterThan(q.a.x);
    expect(midY(q.shut)).toBeGreaterThan(midY(q.x));
  });

  it('is kept as it is by mergeLayout when nothing is saved', () => {
    const merged = mergeLayout(boxes, {}, lanes, SPACING.normal);
    for (const n of lanes) expect(merged[n.id]).toEqual(boxes[n.id]);
  });

  it('handles empty input', () => {
    expect(flowLayout([], [], sizes)).toEqual({});
  });

  it('puts a numberless step (a diff ghost) after the numbered ones, whatever the ids', () => {
    const one = [box('l'), box('m'), leaf('a', 'l'), leaf('b', 'm'), leaf('g', 'l')];
    const ghost = (id: string): CanvasEdge => ({ ...step('b', 'g', 'x'), id, stepNumbers: [] });
    for (const ids of [['s1', 's2', 'sg'], ['zz', 'aa', 'mm']]) {
      const q = abs(one, flowLayout(one, [{ ...step('a', 'b', '1'), id: ids[0] }, ghost(ids[2])], sizes, SPACING.normal));
      expect(midY(q.g)).toBeGreaterThan(midY(q.b));
    }
  });

  it('puts a helper of an open box at the top of that box and does not count it as a step', () => {
    const t = [box('sys'), box('blk', 'sys'), leaf('inner', 'blk'), leaf('a', 'sys'), leaf('h', 'sys', 'helper'), leaf('z', 'sys')];
    const b = flowLayout(t, [step('a', 'blk', '1'), step('blk', 'z', '2'), helperLine('h', 'blk')], sizes, SPACING.normal);
    const q = abs(t, b);
    expect(q.h.y).toBeGreaterThanOrEqual(q.a.y + q.a.height + SPACING.normal); // same column as a: below it
    expect(q.z.y).toBe(q.h.y + q.h.height + SPACING.normal); // z is staggered from the last step end, not from h
  });

  it('puts an implementation level with its interface (a helper of a helper), before the next step', () => {
    const t = [box('sys'), box('dom', 'sys'), box('inf', 'sys'),
      leaf('svc', 'dom'), leaf('next', 'dom'), leaf('iface', 'dom', 'helper'), leaf('impl', 'inf', 'helper')];
    const q = abs(t, flowLayout(t, [step('svc', 'next', '1'), helperLine('iface', 'svc'), helperLine('iface', 'impl')], sizes, SPACING.normal));
    expect(q.impl.y).toBe(q.iface.y);
    expect(q.iface.y).toBeLessThan(q.next.y);
  });

  it('survives a parent cycle and a missing parent', () => {
    const odd = [{ ...box('p'), parentId: 'q' }, { ...box('q'), parentId: 'p' }, leaf('k', 'p'), leaf('m', 'gone')];
    const b = flowLayout(odd, [step('k', 'm', '1')], sizes, SPACING.normal);
    for (const n of odd) expect(Number.isFinite(b[n.id].x) && Number.isFinite(b[n.id].y)).toBe(true);
  });
});
