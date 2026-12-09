import { compareStepNumbers, type CanvasEdge, type CanvasNode } from './canvas';
import { FRAME_HEADER_PAD, PARENT_PADDING, SPACING, type Box } from './layout';

const ROOT = '\u0000root';

/**
 * Swimlane layout for flow mode. Every box lays its children out as columns side by side: one column for its direct
 * leaf children (stacked), one per child box, ordered by the earliest step inside them (boxes the flow never enters
 * last). Leaves are placed in flow order: step endpoints by step number (first appearance), a helper right after the
 * first main class it serves, everything else last. Each step endpoint sits lower than the previous one (by half a
 * gap) and below the last leaf of its own column, so step arrows run downwards; a helper sits level with its main
 * class when its column is free there. Boxes at one depth share a top edge and sibling boxes share a height, so lanes
 * read as lanes. Positions are relative to the parent, like `autoLayout`.
 */
export function flowLayout(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  sizes: (n: CanvasNode) => { width: number; height: number },
  gap: number = SPACING.normal,
): Record<string, Box> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const order = new Map(nodes.map((n, i) => [n.id, i]));

  // Parent links, with missing parents and parent cycles cut back to the root.
  const parentOf = new Map<string, string>();
  for (const n of nodes) parentOf.set(n.id, n.parentId !== undefined && byId.has(n.parentId) && n.parentId !== n.id ? n.parentId : ROOT);
  for (const n of nodes) {
    const seen = new Set<string>([n.id]);
    let cur = parentOf.get(n.id)!;
    while (cur !== ROOT) {
      if (seen.has(cur)) { parentOf.set(n.id, ROOT); break; }
      seen.add(cur);
      cur = parentOf.get(cur)!;
    }
  }
  const kids = new Map<string, CanvasNode[]>();
  for (const n of nodes) {
    const p = parentOf.get(n.id)!;
    const list = kids.get(p);
    if (list === undefined) kids.set(p, [n]); else list.push(n);
  }
  const isBox = (id: string) => (kids.get(id)?.length ?? 0) > 0;
  const depth = new Map<string, number>();
  const depthOf = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    const p = parentOf.get(id)!;
    const d = p === ROOT ? 0 : depthOf(p) + 1;
    depth.set(id, d);
    return d;
  };

  // Flow order of the leaves.
  const rank = new Map<string, number>();
  const firstNumber = (e: CanvasEdge) => [...(e.stepNumbers ?? [])].sort(compareStepNumbers)[0] ?? '';
  const steps = edges
    .filter((e) => e.variant === 'step' && byId.has(e.from) && byId.has(e.to))
    .sort((a, b) => {
      // A step with no number (a diff ghost) goes last; otherwise number order, then id.
      const ka = firstNumber(a), kb = firstNumber(b);
      if ((ka === '') !== (kb === '')) return ka === '' ? 1 : -1;
      return (ka === '' ? 0 : compareStepNumbers(ka, kb)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });
  let next = 0;
  for (const s of steps) for (const id of [s.from, s.to]) if (!rank.has(id)) rank.set(id, next++);
  // Helpers hang off what they serve: a helper of a main ranks right after it, and a helper of a helper (an
  // implementation of an interface) right after that helper, level by level. A helper takes the nearest level it
  // reaches (a direct line to a main beats a chain through another helper); within a level the lowest-ranked anchor wins.
  // `mainOf` is the anchor a helper is drawn level with.
  const mainOf = new Map<string, string>();
  const lines = edges.filter((e) => e.variant === 'helper' && byId.has(e.from) && byId.has(e.to) && e.from !== e.to);
  for (let level = 1; level <= nodes.length; level++) {
    const found = new Map<string, string>();
    for (const e of lines) {
      for (const [anchor, other] of [[e.from, e.to], [e.to, e.from]]) {
        if (!rank.has(anchor) || rank.has(other)) continue;
        const had = found.get(other);
        if (had === undefined || rank.get(anchor)! < rank.get(had)!) found.set(other, anchor);
      }
    }
    if (found.size === 0) break;
    for (const [helper, anchor] of found) {
      mainOf.set(helper, anchor);
      rank.set(helper, rank.get(anchor)! + (level === 1 ? 0.5 : 0.5 ** level / 10));
    }
  }
  const rankOf = (id: string) => rank.get(id) ?? Infinity;
  const minRank = new Map<string, number>();
  const subtreeRank = (id: string): number => {
    const known = minRank.get(id);
    if (known !== undefined) return known;
    const r = Math.min(rankOf(id), ...(kids.get(id) ?? []).map((k) => subtreeRank(k.id)));
    minRank.set(id, r);
    return r;
  };
  const byRank = (a: { r: number; i: number }, b: { r: number; i: number }) => (a.r === b.r ? a.i - b.i : a.r < b.r ? -1 : 1);

  // Columns and x, bottom-up.
  const out: Record<string, Box> = {};
  const width = new Map<string, number>();
  const place = (id: string): number => {
    const children = kids.get(id) ?? [];
    const pad = id === ROOT ? 0 : PARENT_PADDING;
    const leaves = children.filter((k) => !isBox(k.id));
    type Col = { r: number; i: number; w: number; ids: string[] };
    const cols: Col[] = [];
    if (leaves.length > 0) {
      cols.push({
        r: Math.min(...leaves.map((k) => rankOf(k.id))), i: Math.min(...leaves.map((k) => order.get(k.id)!)),
        w: Math.max(...leaves.map((k) => sizes(k).width)), ids: leaves.map((k) => k.id),
      });
    }
    for (const k of children) if (isBox(k.id)) cols.push({ r: subtreeRank(k.id), i: order.get(k.id)!, w: place(k.id), ids: [k.id] });
    cols.sort(byRank);
    let x = pad;
    for (const c of cols) {
      for (const k of c.ids) out[k] = { x, y: 0, width: isBox(k) ? width.get(k)! : sizes(byId.get(k)!).width, height: 0 };
      x += c.w + gap;
    }
    const w = cols.length === 0 ? 0 : x - gap + pad;
    const own = id === ROOT ? w : Math.max(w, sizes(byId.get(id)!).width);
    width.set(id, own);
    return own;
  };
  place(ROOT);

  // Rows: leaves in flow order, absolute y.
  const top = (id: string) => (id === ROOT ? 0 : depthOf(id) * FRAME_HEADER_PAD);
  const absY = new Map<string, number>();
  const cursor = new Map<string, number>();
  const stagger = Math.round(gap / 2);
  let lastStep = -Infinity;
  const leaves = nodes.filter((n) => !isBox(n.id)).map((n) => ({ n, r: rankOf(n.id), i: order.get(n.id)! })).sort(byRank);
  for (const { n, r } of leaves) {
    const col = parentOf.get(n.id)!;
    const base = Math.max(cursor.get(col) ?? 0, col === ROOT ? 0 : top(col) + FRAME_HEADER_PAD);
    const main = mainOf.get(n.id);
    let y = base;
    if (main !== undefined) y = Math.max(base, absY.get(main) ?? (isBox(main) ? top(main) : base));
    else if (r !== Infinity) { y = Math.max(base, lastStep + stagger); lastStep = y; }
    const h = sizes(n).height;
    absY.set(n.id, y);
    out[n.id].height = h;
    cursor.set(col, y + h + gap);
  }

  // Box heights bottom-up, then sibling boxes stretched to one height.
  const bottom = new Map<string, number>();
  const bottomOf = (id: string): number => {
    const known = bottom.get(id);
    if (known !== undefined) return known;
    const b = isBox(id)
      ? Math.max(top(id) + sizes(byId.get(id)!).height, ...kids.get(id)!.map((k) => bottomOf(k.id) + PARENT_PADDING))
      : absY.get(id)! + out[id].height;
    bottom.set(id, b);
    return b;
  };
  for (const n of nodes) bottomOf(n.id);
  for (const [, children] of kids) {
    const boxes = children.filter((k) => isBox(k.id));
    const low = Math.max(...boxes.map((k) => bottom.get(k.id)!));
    for (const k of boxes) bottom.set(k.id, low);
  }
  for (const n of nodes) {
    const y = isBox(n.id) ? top(n.id) : absY.get(n.id)!;
    const p = parentOf.get(n.id)!;
    out[n.id].y = y - (p === ROOT ? 0 : top(p));
    if (isBox(n.id)) out[n.id].height = bottom.get(n.id)! - top(n.id);
  }
  return out;
}
