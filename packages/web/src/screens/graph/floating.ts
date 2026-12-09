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
