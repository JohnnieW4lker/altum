import { describe, expect, it } from 'vitest';
import { assignPorts, detourRoute, type Rect } from '../src/screens/graph/routing';

const rect = (x: number, y: number, width = 100, height = 40): Rect => ({ x, y, width, height });
const noParents = (ids: string[]) => new Map(ids.map((id) => [id, undefined]));

describe('edge ports', () => {
  it('a lone arrow sits at the side centre', () => {
    const rects = new Map([['A', rect(0, 0)], ['B', rect(0, 200)]]);
    const p = assignPorts([{ id: 'e', from: 'A', to: 'B' }], rects, noParents(['A', 'B']));
    expect(p.get('e')).toEqual({ source: 'bottom', target: 'top', sourceOffset: 0, targetOffset: 0 });
  });

  it('arrows leaving the same side sit side by side, ordered by where they go (no crossing)', () => {
    const rects = new Map([['A', rect(200, 0)], ['L', rect(0, 200)], ['M', rect(200, 200)], ['R', rect(400, 200)]]);
    const edges = [{ id: 'r', from: 'A', to: 'R' }, { id: 'l', from: 'A', to: 'L' }, { id: 'm', from: 'A', to: 'M' }];
    const p = assignPorts(edges, rects, noParents(['A', 'L', 'M', 'R']));
    const off = (id: string) => p.get(id)!.sourceOffset;
    expect(p.get('l')!.source).toBe('bottom');
    expect(off('l')).toBeLessThan(off('m'));
    expect(off('m')).toBeLessThan(off('r'));
    expect(off('m')).toBe(0);
    expect(off('r') - off('m')).toBeGreaterThanOrEqual(16);
  });

  it('arrows arriving on the same side are spread too, and stay on the box', () => {
    const rects = new Map([['T', rect(0, 300, 60, 40)], ...[0, 1, 2, 3, 4].map((i) => [`s${i}`, rect(i * 150 - 300, 0)] as const)]);
    const edges = [0, 1, 2, 3, 4].map((i) => ({ id: `e${i}`, from: `s${i}`, to: 'T' }));
    const p = assignPorts(edges, rects, noParents(['T', 's0', 's1', 's2', 's3', 's4']));
    const offs = edges.map((e) => p.get(e.id)!.targetOffset);
    expect(new Set(offs).size).toBe(5);
    expect([...offs].sort((x, y) => x - y)).toEqual(offs);
    for (const o of offs) expect(Math.abs(o)).toBeLessThanOrEqual(30);
  });

  it('two arrows between the same boxes (either direction) run parallel', () => {
    const rects = new Map([['A', rect(0, 0)], ['B', rect(0, 200)]]);
    const p = assignPorts([{ id: 'x', from: 'A', to: 'B' }, { id: 'y', from: 'B', to: 'A' }], rects, noParents(['A', 'B']));
    const endAt = (id: string, node: 'A' | 'B') => { const q = p.get(id)!; return (id === 'x') === (node === 'A') ? q.sourceOffset : q.targetOffset; };
    expect(endAt('x', 'A')).not.toBe(endAt('y', 'A'));
    expect(endAt('x', 'A')).toBe(endAt('x', 'B'));
    expect(endAt('y', 'A')).toBe(endAt('y', 'B'));
  });

  it('detouring arrows get ports on the side their lane uses', () => {
    const rects = new Map([['A', rect(0, 0)], ['X', rect(0, 100)], ['B', rect(0, 200)], ['C', rect(-300, 0)]]);
    const edges = [{ id: 'd', from: 'A', to: 'B' }, { id: 'd2', from: 'C', to: 'B' }];
    const parents = new Map<string, string | undefined>([['A', undefined], ['X', undefined], ['B', undefined], ['C', undefined]]);
    const p = assignPorts(edges, rects, parents);
    const d = p.get('d')!;
    expect(detourRoute(rects.get('A')!, rects.get('B')!, [rects.get('X')!], 0)!.side).toBe(d.source);
    expect(d.target).toBe(d.source);
  });

  it('a detour starts and ends at the given offsets', () => {
    const r = detourRoute(rect(0, 0), rect(0, 200), [rect(0, 100)], 0, 6, -6)!;
    expect(r.points[0].y).toBe(20 + 6);
    expect(r.points[r.points.length - 1].y).toBe(220 - 6);
  });
});
