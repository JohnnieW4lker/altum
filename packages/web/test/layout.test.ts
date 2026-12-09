import { describe, expect, it } from 'vitest';
import type { CanvasNode } from '../src/model/canvas';
import { FRAME_HEADER_PAD, SPACING, autoLayout, collapsedIds, dragPositions, mergeLayout } from '../src/model/layout';

const data = { name: '', nodeKind: null, status: 'existing', description: '', dimmed: false, hiddenClassCount: 0, progress: null, isBlock: false } as CanvasNode['data'];
const n = (id: string, kind: CanvasNode['kind'], parentId?: string): CanvasNode => ({ id, kind, parentId, data });
const sizes = (x: CanvasNode) => (x.kind === 'frame' ? { width: 300, height: 200 } : { width: 100, height: 50 });

const nodes = [n('f', 'frame'), n('a', 'node', 'f'), n('b', 'node', 'f')];

describe('spacing', () => {
  const gapBetween = (r: Record<string, { x: number; y: number; width: number; height: number }>) => {
    const [p, q] = [r.a, r.b].sort((u, v) => u.x + u.y - (v.x + v.y));
    return Math.max(q.x - (p.x + p.width), q.y - (p.y + p.height));
  };

  it('default is roomier than the old 30px and grows with the chosen setting, inside frames too', async () => {
    expect(SPACING.normal).toBeGreaterThan(30);
    const compact = gapBetween(await autoLayout(nodes, [], sizes, SPACING.compact));
    const normal = gapBetween(await autoLayout(nodes, [], sizes));
    const roomy = gapBetween(await autoLayout(nodes, [], sizes, SPACING.roomy));
    expect(normal).toBeGreaterThanOrEqual(SPACING.normal);
    expect(compact).toBeLessThan(normal);
    expect(roomy).toBeGreaterThan(normal);
  });

  it('puts a box without a saved position the chosen gap right of its saved siblings', () => {
    const auto = { f: { x: 0, y: 0, width: 900, height: 300 }, a: { x: 20, y: 60, width: 100, height: 50 }, b: { x: 200, y: 60, width: 100, height: 50 } };
    const m = mergeLayout(auto, { a: { x: 20, y: 60 } }, nodes, SPACING.roomy);
    expect(m.b.x).toBe(20 + 100 + SPACING.roomy);
  });
});

describe('autoLayout', () => {
  it('keeps children below the frame header, including nested frames', async () => {
    const nested = [n('f', 'frame'), n('g', 'frame', 'f'), n('a', 'node', 'g'), n('b', 'node', 'f')];
    const r = await autoLayout(nested, [], sizes);
    for (const id of ['g', 'b', 'a']) expect(r[id].y).toBeGreaterThanOrEqual(FRAME_HEADER_PAD);
  });

  it('places siblings without overlap inside the frame', async () => {
    const r = await autoLayout(nodes, [], sizes);
    const { a, b, f } = r;
    expect(a.x).toBeGreaterThanOrEqual(0);
    expect(a.x + a.width).toBeLessThanOrEqual(f.width);
    expect(b.y + b.height).toBeLessThanOrEqual(f.height);
    const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    expect(overlap).toBe(false);
  });

  it('drops edges referencing unknown nodes and handles cross-hierarchy edges', async () => {
    const all = [...nodes, n('g', 'frame'), n('c', 'node', 'g')];
    const edge = (id: string, from: string, to: string) => ({ id, from, to, kinds: ['depends-on' as const], count: 1, status: null, violating: false });
    const r = await autoLayout(all, [edge('e1', 'a', 'c'), edge('e2', 'a', 'nope')], sizes);
    expect(Object.keys(r).sort()).toEqual(['a', 'b', 'c', 'f', 'g']);
  });
});

describe('mergeLayout header padding', () => {
  it('shifts children whose saved y would sit under the frame header', () => {
    const auto = { f: { x: 0, y: 0, width: 300, height: 200 }, a: { x: 10, y: 60, width: 100, height: 50 } };
    const m = mergeLayout(auto, { a: { x: 10, y: 5 } }, [n('f', 'frame'), n('a', 'node', 'f')]);
    expect(m.a.y).toBeGreaterThanOrEqual(FRAME_HEADER_PAD);
  });
});

describe('mergeLayout', () => {
  const auto = { f: { x: 0, y: 0, width: 300, height: 200 }, a: { x: 10, y: 10, width: 100, height: 50 }, b: { x: 10, y: 80, width: 100, height: 50 } };

  it('keeps saved positions exactly', () => {
    const m = mergeLayout(auto, { a: { x: 500, y: 80 } }, nodes);
    expect(m.a.x).toBe(500);
    expect(m.a.y).toBe(80);
  });

  it('puts a new sibling right of the right-most saved sibling with a 40px gap', () => {
    const m = mergeLayout(auto, { a: { x: 500, y: 20 } }, nodes);
    expect(m.b.x).toBeGreaterThanOrEqual(500 + 100 + 40);
  });

  it('grows a parent to contain all children', () => {
    const m = mergeLayout(auto, { f: { x: 0, y: 0 }, a: { x: 500, y: 20 } }, nodes);
    expect(m.f.width! >= m.b.x + 100).toBe(true);
    expect(m.f.width! >= 500 + 100).toBe(true);
    expect(m.f.height! >= m.b.y + 50).toBe(true);
  });
});

describe('mergeLayout negative saved positions', () => {
  it('shifts children inside the parent padding, preserving relative offsets', () => {
    const auto = { f: { x: 0, y: 0, width: 300, height: 200 }, a: { x: 10, y: 10, width: 100, height: 50 }, b: { x: 10, y: 80, width: 100, height: 50 } };
    const saved = { a: { x: -50, y: -30 }, b: { x: 100, y: 40 } };
    const m = mergeLayout(auto, saved, nodes);
    expect(m.a.x).toBeGreaterThanOrEqual(20);
    expect(m.a.y).toBeGreaterThanOrEqual(20);
    expect(m.b.x - m.a.x).toBe(150);
    expect(m.b.y - m.a.y).toBe(70);
    expect(m.f.width! >= m.b.x + 100).toBe(true);
    expect(m.f.height! >= m.b.y + 50).toBe(true);
    expect(saved.a.x).toBe(-50);
  });
});

describe('collapsedIds', () => {
  it('collects collapsed ids', () => {
    const s = collapsedIds({ a: { x: 0, y: 0, collapsed: true }, b: { x: 0, y: 0 } });
    expect(s.has('a')).toBe(true);
    expect(s.has('b')).toBe(false);
  });
});

describe('dragPositions', () => {
  // Dragging one node used to save only that node; its unsaved siblings then counted as "fresh" in mergeLayout
  // and were pushed to the right of it. A drag now pins every visible node where it is currently drawn.
  it('pins unsaved nodes at their drawn position so a drag moves only the dragged node', () => {
    const three = [n('a', 'node'), n('b', 'node'), n('c', 'node')];
    const auto = { a: { x: 0, y: 0, width: 100, height: 50 }, b: { x: 150, y: 0, width: 100, height: 50 }, c: { x: 300, y: 0, width: 100, height: 50 } };
    const drawn = mergeLayout(auto, {}, three);
    const positions = dragPositions(drawn, {}, new Set(), 'a', { x: 0, y: 200 });
    const after = mergeLayout(auto, positions, three);
    expect(after.a).toMatchObject({ x: 0, y: 200 });
    expect(after.b).toMatchObject({ x: 150, y: 0 });
    expect(after.c).toMatchObject({ x: 300, y: 0 });
  });

  it('leaves already-saved nodes out and keeps collapsed flags', () => {
    const drawn = { a: { x: 1, y: 1 }, b: { x: 2, y: 2 }, f: { x: 3, y: 3 } };
    const positions = dragPositions(drawn, { b: { x: 2, y: 2 } }, new Set(['f']), 'a', { x: 9, y: 9 });
    expect(positions).toEqual({ a: { x: 9, y: 9 }, f: { x: 3, y: 3, collapsed: true } });
  });
});

describe('mergeLayout: an opened box pushes saved siblings out of its way', () => {
  // `a` was pinned closed (220 wide) next to `b`; opened, ELK gives it its open size and it would draw over `b` and `d`.
  const four = [n('a', 'frame'), n('b', 'node'), n('c', 'node'), n('d', 'node'), n('a1', 'node', 'a')];
  const auto = {
    a: { x: 0, y: 0, width: 500, height: 300 }, a1: { x: 20, y: 60, width: 100, height: 50 },
    b: { x: 0, y: 0, width: 100, height: 50 }, c: { x: 0, y: 0, width: 100, height: 50 }, d: { x: 0, y: 0, width: 100, height: 50 },
  };
  const saved = { a: { x: 0, y: 200 }, b: { x: 260, y: 200 }, c: { x: 0, y: 0 }, d: { x: 0, y: 450 } };
  const overlaps = (p: { x: number; y: number; width?: number; height?: number }, q: typeof p) =>
    p.x < q.x + q.width! && q.x < p.x + p.width! && p.y < q.y + q.height! && q.y < p.y + p.height!;

  it('shifts the right neighbour right by at least the overlap, the one below down, and leaves the one above', () => {
    const m = mergeLayout(auto, saved, four);
    expect(m.a).toMatchObject({ x: 0, y: 200, width: 500, height: 300 });
    expect(m.b.y).toBe(200);
    expect(m.b.x).toBeGreaterThanOrEqual(260 + (500 - 260));
    expect(m.c).toMatchObject({ x: 0, y: 0 });
    expect(m.d.x).toBe(0);
    expect(m.d.y).toBeGreaterThanOrEqual(500);
    for (const [p, q] of [['a', 'b'], ['a', 'c'], ['a', 'd'], ['b', 'd']]) expect(overlaps(m[p], m[q])).toBe(false);
  });

  it('does not move siblings that do not overlap, and keeps saved positions themselves untouched', () => {
    const m = mergeLayout(auto, { ...saved, b: { x: 800, y: 200 } }, four);
    expect(m.b).toMatchObject({ x: 800, y: 200 });
    expect(saved.b).toEqual({ x: 260, y: 200 });
  });
});
