export type Side = 'top' | 'bottom' | 'left' | 'right';
export interface Rect { x: number; y: number; width: number; height: number }

/** Sides of two boxes (absolute rectangles) that face each other, judged from their centres. */
export function facingSides(a: Rect, b: Rect): { source: Side; target: Side } {
  const dx = b.x + b.width / 2 - (a.x + a.width / 2);
  const dy = b.y + b.height / 2 - (a.y + a.height / 2);
  // Normalise by the half-extents so wide boxes side by side still read as sideways.
  const horizontal = Math.abs(dx) / ((a.width + b.width) / 2) > Math.abs(dy) / ((a.height + b.height) / 2);
  if (horizontal) return dx >= 0 ? { source: 'right', target: 'left' } : { source: 'left', target: 'right' };
  return dy >= 0 ? { source: 'bottom', target: 'top' } : { source: 'top', target: 'bottom' };
}

export const PAIR_GAP = 48;

/**
 * Lateral offset (px) per arrow so arrows between the same two boxes (either direction) do not overlap: spread
 * symmetrically around the centre line in id order. A lone arrow has offset 0.
 */
export function pairOffsets(edges: readonly { id: string; from: string; to: string }[]): Map<string, number> {
  const groups = new Map<string, string[]>();
  for (const e of edges) {
    const key = e.from < e.to ? `${e.from}\u0000${e.to}` : `${e.to}\u0000${e.from}`;
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [e.id]); else list.push(e.id);
  }
  const out = new Map<string, number>();
  for (const ids of groups.values()) {
    ids.sort();
    ids.forEach((id, i) => out.set(id, (i - (ids.length - 1) / 2) * PAIR_GAP));
  }
  return out;
}

const FRACTIONS = [0.5, 0.3, 0.7, 0.2, 0.8, 0.4, 0.6];
/** Where along its path an arrow's label sits, by slot (lane or pair index): 0.5, 0.3, 0.7, 0.2, 0.8 … so neighbours' labels stagger. */
export const labelFraction = (slot: number): number => FRACTIONS[((Math.trunc(slot) % FRACTIONS.length) + FRACTIONS.length) % FRACTIONS.length];

/** Index of each arrow within its box pair (either direction), id order: the slot used for label staggering. */
export function pairIndexes(edges: readonly { id: string; from: string; to: string }[]): Map<string, number> {
  const groups = new Map<string, string[]>();
  for (const e of edges) {
    const key = e.from < e.to ? `${e.from}\u0000${e.to}` : `${e.to}\u0000${e.from}`;
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [e.id]); else list.push(e.id);
  }
  const out = new Map<string, number>();
  for (const ids of groups.values()) ids.sort().forEach((id, i) => out.set(id, i));
  return out;
}

export interface Point { x: number; y: number }
/** Point at parameter t of a cubic Bézier. */
export function pointOnCubic(p0: Point, c1: Point, c2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  const f = (a: number, b: number, c: number, d: number) => u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
  return { x: f(p0.x, c1.x, c2.x, p3.x), y: f(p0.y, c1.y, c2.y, p3.y) };
}
