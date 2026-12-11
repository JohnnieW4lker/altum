import { describe, expect, it } from 'vitest';
import { edgeShape, labelCandidates, placeLabels, polylineShape } from '../src/screens/graph/edgeShape';

// A straight horizontal stretch from (0,0) to (400,0): t maps to x = 400t.
const line = (preferred: number) => ({ at: (t: number) => ({ x: 400 * t, y: 0 }), preferred });

describe('labelCandidates', () => {
  it('starts at the preferred spot and widens outwards, never at the very ends', () => {
    const c = labelCandidates(0.5);
    expect(c[0]).toBe(0.5);
    expect(c[1]).toBeCloseTo(0.42);
    expect(c[2]).toBeCloseTo(0.58);
    expect(Math.min(...c)).toBeGreaterThanOrEqual(0.08);
    expect(Math.max(...c)).toBeLessThanOrEqual(0.92);
  });
});

describe('placeLabels', () => {
  it('keeps the preferred spot when it is free', () => {
    expect(placeLabels([{ id: 'a', shape: line(0.5), width: 60, height: 20 }], []).get('a')).toBe(0.5);
  });
  it('moves a label off a card that sits on its preferred spot', () => {
    const card = { x: 170, y: -40, width: 60, height: 80 }; // covers x 170..230 (t ≈ 0.43..0.57)
    const t = placeLabels([{ id: 'a', shape: line(0.5), width: 40, height: 20 }], [card]).get('a')!;
    const x = 400 * t;
    expect(x + 20 <= 170 - 4 || x - 20 >= 230 + 4).toBe(true);
  });
  it('a later label steps aside from one already placed on the same spot', () => {
    const items = [
      { id: 'a', shape: line(0.5), width: 60, height: 20 },
      { id: 'b', shape: line(0.5), width: 60, height: 20 },
    ];
    const out = placeLabels(items, []);
    expect(out.get('a')).toBe(0.5);
    expect(Math.abs(400 * out.get('b')! - 200)).toBeGreaterThanOrEqual(60);
  });
  it('with no free spot it takes the one that overlaps least', () => {
    const wall = { x: -100, y: -100, width: 600, height: 200 };
    const t = placeLabels([{ id: 'a', shape: line(0.5), width: 60, height: 20 }], [wall]).get('a')!;
    expect(t).toBeGreaterThan(0);
  });
});

describe('edgeShape', () => {
  it('a curve between facing sides: its points run from one box side to the other', () => {
    const a = { x: 0, y: 0, width: 100, height: 50 }, b = { x: 0, y: 300, width: 100, height: 50 };
    const s = edgeShape(a, b, [], 0, null, 0, 0);
    expect(s.path.startsWith('M')).toBe(true);
    expect(s.at(0)).toEqual({ x: 50, y: 50 });
    expect(s.at(1)).toEqual({ x: 50, y: 300 });
    expect(s.preferred).toBe(0.5);
  });
});

describe('polylineShape', () => {
  const pts = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 300 }, { x: 150, y: 300 }];
  it('walks the whole line from end to end', () => {
    const s = polylineShape(pts);
    expect(s.at(0)).toEqual({ x: 0, y: 0 });
    expect(s.at(1)).toEqual({ x: 150, y: 300 });
    expect(s.at(100 / 450)).toEqual({ x: 100, y: 0 });
  });
  it('prefers the middle of the longest run for the label', () => {
    expect(polylineShape(pts).at(polylineShape(pts).preferred)).toEqual({ x: 100, y: 150 });
  });
});
