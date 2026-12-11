import { facingSides, type Rect, type Side } from './floating';
import type { Pt } from './routing';
import { compareStepNumbers, type CanvasEdge } from '../../model/canvas';

/**
 * Gutter router: every flow arrow is routed together on a sparse orthogonal grid built from the gaps between cards,
 * then arrows that share a gap are spread across it. Pure geometry: absolute rectangles in, polylines out.
 */

/** Clearance kept between an arrow and any card or lane header. */
export const MARGIN = 8;
/** Preferred and smallest distance between arrows running side by side in one gap. */
export const SEP = 32;
export const MIN_SEP = 10;
/** Preferred distance between arrow ends on one side of a card. */
export const PORT_GAP = 28;
const BEND = 40;
const CROSS = 60;
const SHARE = 0.3;
const OFF_SIDE = 30;
const OUTER = 60;

export interface Obstacle { id: string; rect: Rect }
export interface Arrow { id: string; from: string; to: string }

const SIDES: readonly Side[] = ['right', 'left', 'bottom', 'top'];
// Directions of travel: 0 right, 1 left, 2 down, 3 up.
const DX = [1, -1, 0, 0];
const DY = [0, 0, 1, -1];
const OUT: Record<Side, number> = { right: 0, left: 1, bottom: 2, top: 3 };
const INTO: Record<Side, number> = { right: 1, left: 0, bottom: 3, top: 2 };
const SIDE_OF_OUT: readonly Side[] = ['right', 'left', 'bottom', 'top'];

const q = (v: number) => Math.round(v * 4) / 4;
const inflate = (r: Rect, m: number): Rect => ({ x: r.x - m, y: r.y - m, width: r.width + 2 * m, height: r.height + 2 * m });

/** The centre of a side of `r`, pushed `push` px outwards. */
function sidePoint(r: Rect, side: Side, push: number): Pt {
  const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
  if (side === 'right') return { x: q(r.x + r.width + push), y: q(cy) };
  if (side === 'left') return { x: q(r.x - push), y: q(cy) };
  if (side === 'bottom') return { x: q(cx), y: q(r.y + r.height + push) };
  return { x: q(cx), y: q(r.y - push) };
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Min-heap of (priority, value). */
class Heap {
  private f: number[] = [];
  private v: number[] = [];
  get size() { return this.f.length; }
  push(f: number, v: number) {
    const { f: F, v: V } = this;
    let i = F.length;
    F.push(f); V.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (F[p] <= f) break;
      F[i] = F[p]; V[i] = V[p]; i = p;
    }
    F[i] = f; V[i] = v;
  }
  pop(): number {
    const { f: F, v: V } = this;
    const top = V[0];
    const lf = F.pop()!, lv = V.pop()!;
    if (F.length > 0) {
      let i = 0;
      const n = F.length;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i, mf = lf;
        if (l < n && F[l] < mf) { m = l; mf = F[l]; }
        if (r < n && F[r] < mf) { m = r; mf = F[r]; }
        if (m === i) break;
        F[i] = F[m]; V[i] = V[m]; i = m;
      }
      F[i] = lf; V[i] = lv;
    }
    return top;
  }
}

/** Index of `v` in sorted `arr` (exact after quantising). */
function indexOf(arr: readonly number[], v: number): number {
  let lo = 0, hi = arr.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < v) lo = mid + 1; else if (arr[mid] > v) hi = mid - 1; else return mid;
  }
  return -1;
}

interface Routed { pts: Pt[]; from: string; to: string; source: Side; target: Side }

/**
 * Orthogonal route per arrow, from the side of `from` to the side of `to`, avoiding every obstacle (inflated by
 * MARGIN; the end cards themselves included, so no arrow runs through its own card). Arrows are routed in the given
 * order; later ones avoid crossing earlier ones. Arrows with no free path, or whose ends overlap, are absent.
 */
export function routeArrows(obstacles: readonly Obstacle[], ends: ReadonlyMap<string, Rect>, arrows: readonly Arrow[]): Map<string, Pt[]> {
  const inflated = obstacles.map((o) => inflate(o.rect, MARGIN));
  const used = arrows.filter((a) => a.from !== a.to && ends.has(a.from) && ends.has(a.to) && !overlaps(ends.get(a.from)!, ends.get(a.to)!));
  if (used.length === 0) return new Map();

  // Grid lines: obstacle edges, the stub points of every end used, and an outer frame.
  const xsSet = new Set<number>(), ysSet = new Set<number>();
  for (const r of inflated) { xsSet.add(q(r.x)); xsSet.add(q(r.x + r.width)); ysSet.add(q(r.y)); ysSet.add(q(r.y + r.height)); }
  const endIds = new Set(used.flatMap((a) => [a.from, a.to]));
  for (const id of endIds) for (const s of SIDES) { const p = sidePoint(ends.get(id)!, s, MARGIN); xsSet.add(p.x); ysSet.add(p.y); }
  const minX = Math.min(...xsSet), maxX = Math.max(...xsSet), minY = Math.min(...ysSet), maxY = Math.max(...ysSet);
  xsSet.add(q(minX - OUTER)); xsSet.add(q(maxX + OUTER)); ysSet.add(q(minY - OUTER)); ysSet.add(q(maxY + OUTER));
  const xs = [...xsSet].sort((a, b) => a - b), ys = [...ysSet].sort((a, b) => a - b);
  const nx = xs.length, ny = ys.length, np = nx * ny;

  // Blocked points (strictly inside an obstacle) and blocked unit edges (their middle inside one).
  const pBlock = new Uint8Array(np), hBlock = new Uint8Array(np), vBlock = new Uint8Array(np);
  for (const r of inflated) {
    const iL = indexOf(xs, q(r.x)), iR = indexOf(xs, q(r.x + r.width)), jT = indexOf(ys, q(r.y)), jB = indexOf(ys, q(r.y + r.height));
    for (let iy = jT + 1; iy < jB; iy++) {
      for (let ix = iL; ix < iR; ix++) {
        hBlock[iy * nx + ix] = 1;
        if (ix > iL) pBlock[iy * nx + ix] = 1;
      }
    }
    for (let iy = jT; iy < jB; iy++) for (let ix = iL + 1; ix < iR; ix++) vBlock[iy * nx + ix] = 1;
  }

  // Usage by routes already laid: unit edges used, and points passed by horizontal / vertical runs.
  const hUse = new Uint16Array(np), vUse = new Uint16Array(np), hPass = new Uint16Array(np), vPass = new Uint16Array(np);
  const ns = np * 4;
  const g = new Float64Array(ns), parent = new Int32Array(ns), seen = new Int32Array(ns), closed = new Int32Array(ns);
  let stamp = 0;

  const routed = new Map<string, Routed>();
  for (const arrow of used) {
    const a = ends.get(arrow.from)!, b = ends.get(arrow.to)!;
    const face = facingSides(a, b);
    const goals = new Map<number, { side: Side; extra: number }>();
    for (const s of SIDES) {
      const p = sidePoint(b, s, MARGIN);
      const pi = indexOf(ys, p.y) * nx + indexOf(xs, p.x);
      if (pBlock[pi]) continue;
      const extra = MARGIN + (s === face.target ? 0 : OFF_SIDE);
      const had = goals.get(pi);
      if (had === undefined || extra < had.extra) goals.set(pi, { side: s, extra });
    }
    if (goals.size === 0) continue;
    const goalPts = [...goals.keys()].map((pi) => ({ x: xs[pi % nx], y: ys[Math.floor(pi / nx)] }));
    const h = (pi: number) => {
      const x = xs[pi % nx], y = ys[Math.floor(pi / nx)];
      let best = Infinity;
      for (const gp of goalPts) best = Math.min(best, Math.abs(gp.x - x) + Math.abs(gp.y - y));
      return best;
    };

    stamp++;
    const heap = new Heap();
    const relax = (st: number, cost: number, from: number) => {
      if (closed[st] === stamp) return;
      if (seen[st] === stamp && g[st] <= cost) return;
      seen[st] = stamp; g[st] = cost; parent[st] = from;
      heap.push(cost + h(st >> 2), st);
    };
    for (const s of SIDES) {
      const p = sidePoint(a, s, MARGIN);
      const pi = indexOf(ys, p.y) * nx + indexOf(xs, p.x);
      if (pBlock[pi]) continue;
      relax(pi * 4 + OUT[s], MARGIN + (s === face.source ? 0 : OFF_SIDE), -1);
    }
    // A finished route is pushed as ns + state, with its full cost.
    let found = -1;
    const finalCost = new Map<number, number>();
    while (heap.size > 0) {
      const st = heap.pop();
      if (st >= ns) { found = st - ns; break; }
      if (closed[st] === stamp) continue;
      closed[st] = stamp;
      const pi = st >> 2, d = st & 3, cost = g[st];
      const goal = goals.get(pi);
      if (goal !== undefined) {
        const total = cost + goal.extra + (d === INTO[goal.side] ? 0 : BEND);
        const had = finalCost.get(st);
        if (had === undefined || total < had) { finalCost.set(st, total); heap.push(total, ns + st); }
      }
      // Turn on the spot (no U-turns).
      for (const d2 of d < 2 ? [2, 3] : [0, 1]) relax(pi * 4 + d2, cost + BEND, st);
      // Go straight to the next grid line.
      const ix = pi % nx, iy = (pi - ix) / nx;
      const jx = ix + DX[d], jy = iy + DY[d];
      if (jx < 0 || jy < 0 || jx >= nx || jy >= ny) continue;
      const qi = jy * nx + jx;
      if (pBlock[qi]) continue;
      let len: number, share: number, cross: number;
      if (d < 2) {
        const e = iy * nx + Math.min(ix, jx);
        if (hBlock[e]) continue;
        len = Math.abs(xs[jx] - xs[ix]); share = hUse[e]; cross = vPass[qi];
      } else {
        const e = Math.min(iy, jy) * nx + ix;
        if (vBlock[e]) continue;
        len = Math.abs(ys[jy] - ys[iy]); share = vUse[e]; cross = hPass[qi];
      }
      relax(qi * 4 + d, cost + len * (1 + SHARE * share) + (cross > 0 ? CROSS : 0), st);
    }
    if (found < 0) continue;

    // Walk back: grid points of the path and the side it left from.
    const cells: number[] = [];
    let st = found, first = found;
    while (st >= 0) {
      const pi = st >> 2;
      if (cells.length === 0 || cells[cells.length - 1] !== pi) cells.push(pi);
      first = st;
      st = parent[st];
    }
    cells.reverse();
    for (let i = 0; i + 1 < cells.length; i++) {
      const p = cells[i], n = cells[i + 1];
      const px = p % nx, py = (p - px) / nx, nxi = n % nx, nyi = (n - nxi) / nx;
      if (py === nyi) { hUse[py * nx + Math.min(px, nxi)]++; hPass[p]++; hPass[n]++; } else { vUse[Math.min(py, nyi) * nx + px]++; vPass[p]++; vPass[n]++; }
    }
    const source = SIDE_OF_OUT[first & 3], target = goals.get(found >> 2)!.side;
    const pts = [sidePoint(a, source, 0), ...cells.map((pi) => ({ x: xs[pi % nx], y: ys[Math.floor(pi / nx)] })), sidePoint(b, target, 0)];
    routed.set(arrow.id, { pts: simplify(pts), from: arrow.from, to: arrow.to, source, target });
  }

  spreadPorts(routed, ends);
  nudge(routed, inflated, true);
  nudge(routed, inflated, false);
  // Nudging can make a run zero-length or two runs collinear: tidy before drawing.
  return new Map([...routed].map(([id, r]) => [id, simplify(r.pts)]));
}

/** Drops repeated points and points in the middle of a straight run. */
export function simplify(pts: readonly Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    if (out.length > 0 && out[out.length - 1].x === p.x && out[out.length - 1].y === p.y) continue;
    if (out.length >= 2) {
      const a = out[out.length - 2], b = out[out.length - 1];
      if ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y)) { out[out.length - 1] = p; continue; }
    }
    out.push(p);
  }
  return out;
}

const alongIsX = (s: Side) => s === 'top' || s === 'bottom';

/**
 * Arrow ends on one side of a card are spread side by side, ordered by where the arrow goes next. The first and last
 * runs move with their port; a straight route whose two ends move apart gets a jog in the middle.
 */
function spreadPorts(routed: Map<string, Routed>, ends: ReadonlyMap<string, Rect>) {
  const groups = new Map<string, { id: string; end: 's' | 't'; key: number }[]>();
  for (const [id, r] of routed) {
    const n = r.pts.length;
    const next = r.pts[Math.min(2, n - 1)], prev = r.pts[Math.max(n - 3, 0)];
    for (const [end, card, side, p] of [['s', r.from, r.source, next], ['t', r.to, r.target, prev]] as const) {
      const k = `${card}\u0000${side}`;
      const item = { id, end, key: alongIsX(side) ? p.x : p.y };
      const list = groups.get(k);
      if (list === undefined) groups.set(k, [item]); else list.push(item);
    }
  }
  const off = new Map<string, number>();
  for (const [k, list] of groups) {
    if (list.length < 2) continue;
    const [card, side] = k.split('\u0000') as [string, Side];
    const rect = ends.get(card)!;
    const len = alongIsX(side) ? rect.width : rect.height;
    const gap = Math.min(PORT_GAP, (len * 0.8) / (list.length - 1));
    list.sort((p, o) => p.key - o.key || (p.id < o.id ? -1 : p.id > o.id ? 1 : p.end < o.end ? -1 : 1));
    list.forEach((x, i) => off.set(`${x.id}\u0000${x.end}`, q((i - (list.length - 1) / 2) * gap)));
  }
  for (const [id, r] of routed) {
    const so = off.get(`${id}\u0000s`) ?? 0, to = off.get(`${id}\u0000t`) ?? 0;
    if (so === 0 && to === 0) continue;
    const pts = r.pts.map((p) => ({ ...p }));
    const sx = alongIsX(r.source), tx = alongIsX(r.target);
    if (pts.length === 2) {
      const [p, e] = pts;
      if (sx) { p.x += so; e.x += to; } else { p.y += so; e.y += to; }
      if (so !== to) {
        // Straight run with ends moved apart: jog halfway.
        r.pts = sx
          ? [p, { x: p.x, y: q((p.y + e.y) / 2) }, { x: e.x, y: q((p.y + e.y) / 2) }, e]
          : [p, { x: q((p.x + e.x) / 2), y: p.y }, { x: q((p.x + e.x) / 2), y: e.y }, e];
        continue;
      }
      r.pts = pts;
      continue;
    }
    const n = pts.length;
    for (const p of [pts[0], pts[1]]) { if (sx) p.x += so; else p.y += so; }
    for (const p of [pts[n - 2], pts[n - 1]]) { if (tx) p.x += to; else p.y += to; }
    r.pts = pts;
  }
}

interface Seg { id: string; i: number; c: number; lo: number; hi: number; L: number; R: number; key: number }

/**
 * Inner runs of one axis (all but the first and last run of each route) grouped into bundles: runs that share a gap
 * (overlapping extent, each inside the other's free channel). A bundle's channel is the free space both sides of it,
 * between the nearest obstacles (inflated) facing it; ±Infinity where nothing bounds it.
 */
function bundles(routes: ReadonlyMap<string, readonly Pt[]>, inflated: readonly Rect[], vertical: boolean): { segs: Seg[]; L: number; R: number }[] {
  const segs: Seg[] = [];
  for (const [id, pts] of routes) {
    for (let i = 1; i + 2 < pts.length; i++) {
      const p = pts[i], n = pts[i + 1];
      if ((p.x === n.x) !== vertical) continue;
      const c = vertical ? p.x : p.y;
      const lo = Math.min(vertical ? p.y : p.x, vertical ? n.y : n.x), hi = Math.max(vertical ? p.y : p.x, vertical ? n.y : n.x);
      let L = -Infinity, R = Infinity;
      for (const o of inflated) {
        const oLo = vertical ? o.y : o.x, oHi = oLo + (vertical ? o.height : o.width);
        if (!(oLo < hi && oHi > lo)) continue;
        const oA = vertical ? o.x : o.y, oB = oA + (vertical ? o.width : o.height);
        if (oB <= c + 0.01) L = Math.max(L, oB); else if (oA >= c - 0.01) R = Math.min(R, oA);
      }
      const pv = pts[i - 1], nv = pts[i + 2];
      segs.push({ id, i, c, lo, hi, L, R, key: vertical ? (pv.x + nv.x) / 2 : (pv.y + nv.y) / 2 });
    }
  }
  const root = segs.map((_, i) => i);
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i])));
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const a = segs[i], b = segs[j];
      if (a.lo < b.hi && b.lo < a.hi && a.c >= b.L && a.c <= b.R && b.c >= a.L && b.c <= a.R) root[find(i)] = find(j);
    }
  }
  const groups = new Map<number, Seg[]>();
  segs.forEach((s, i) => { const k = find(i); const g = groups.get(k); if (g === undefined) groups.set(k, [s]); else g.push(s); });
  return [...groups.values()].map((g) => ({ segs: g, L: Math.max(...g.map((s) => s.L)), R: Math.min(...g.map((s) => s.R)) }));
}

/**
 * Each bundle is spread across its gap: a lone run is centred, a bundle is spaced SEP apart (less when the gap is
 * narrow) around the centre, ordered by where their neighbouring runs lead so they do not cross on entering and leaving.
 */
function nudge(routed: Map<string, Routed>, inflated: readonly Rect[], vertical: boolean) {
  const routes = new Map([...routed].map(([id, r]) => [id, r.pts]));
  for (const { segs: group, L, R } of bundles(routes, inflated, vertical)) {
    group.sort((a, b) => a.key - b.key || (a.id < b.id ? -1 : a.id > b.id ? 1 : a.i - b.i));
    const n = group.length;
    let pos: number[];
    if (Number.isFinite(L) && Number.isFinite(R)) {
      const s = Math.min(SEP, (R - L) / (n + 1));
      pos = group.map((_, k) => (L + R) / 2 + (k - (n - 1) / 2) * s);
    } else if (Number.isFinite(R)) {
      pos = group.map((_, k) => R - SEP * (n - k));
    } else if (Number.isFinite(L)) {
      pos = group.map((_, k) => L + SEP * (k + 1));
    } else {
      const c0 = group.reduce((t, s) => t + s.c, 0) / n;
      pos = group.map((_, k) => c0 + (k - (n - 1) / 2) * SEP);
    }
    group.forEach((s, k) => {
      const pts = routed.get(s.id)!.pts;
      const v = q(pos[k]);
      if (vertical) { pts[s.i] = { ...pts[s.i], x: v }; pts[s.i + 1] = { ...pts[s.i + 1], x: v }; } else { pts[s.i] = { ...pts[s.i], y: v }; pts[s.i + 1] = { ...pts[s.i + 1], y: v }; }
    });
  }
}

/**
 * Space to insert so every bundle gets SEP between its runs: per axis, where (the middle of a crowded gap) and how
 * much. Insertions at the same place keep the largest.
 */
export function crowdedGaps(routes: ReadonlyMap<string, readonly Pt[]>, obstacles: readonly Obstacle[]): { x: Map<number, number>; y: Map<number, number> } {
  const inflated = obstacles.map((o) => inflate(o.rect, MARGIN));
  const out = { x: new Map<number, number>(), y: new Map<number, number>() };
  for (const vertical of [true, false]) {
    const into = vertical ? out.x : out.y;
    for (const { segs, L, R } of bundles(routes, inflated, vertical)) {
      if (!Number.isFinite(L) || !Number.isFinite(R)) continue;
      const deficit = (segs.length + 1) * SEP - (R - L);
      if (deficit <= 0.5) continue;
      const at = Math.round((L + R) / 2);
      into.set(at, Math.max(into.get(at) ?? 0, Math.ceil(deficit)));
    }
  }
  return out;
}

/**
 * Laid-out boxes (relative to their parents, as `flowLayout` returns them) with space inserted at crowded gaps:
 * everything past an insertion moves, boxes spanning it grow, cards keep their size.
 */
export function widenChannels(
  boxes: Readonly<Record<string, { x: number; y: number; width?: number; height?: number }>>,
  nodes: readonly { id: string; parentId?: string }[],
  rects: ReadonlyMap<string, Rect>,
  gaps: { x: ReadonlyMap<number, number>; y: ReadonlyMap<number, number> },
): Record<string, { x: number; y: number; width?: number; height?: number }> {
  if (gaps.x.size === 0 && gaps.y.size === 0) return { ...boxes };
  const shift = (ins: ReadonlyMap<number, number>) => (v: number) => { let t = 0; for (const [at, amt] of ins) if (at < v) t += amt; return t; };
  const sx = shift(gaps.x), sy = shift(gaps.y);
  const parents = new Set(nodes.flatMap((n) => (n.parentId !== undefined ? [n.parentId] : [])));
  const moved = new Map<string, Rect>();
  for (const [id, r] of rects) {
    if (parents.has(id)) {
      const x = r.x + sx(r.x), y = r.y + sy(r.y);
      moved.set(id, { x, y, width: r.x + r.width + sx(r.x + r.width) - x, height: r.y + r.height + sy(r.y + r.height) - y });
    } else {
      moved.set(id, { ...r, x: r.x + sx(r.x), y: r.y + sy(r.y) });
    }
  }
  const parentOf = new Map(nodes.map((n) => [n.id, n.parentId]));
  const out: Record<string, { x: number; y: number; width?: number; height?: number }> = {};
  for (const [id, b] of Object.entries(boxes)) {
    const m = moved.get(id);
    if (m === undefined) { out[id] = { ...b }; continue; }
    const pid = parentOf.get(id);
    // Relative to the moved parent; a node without a laid-out parent is placed absolutely.
    const pm = pid !== undefined ? moved.get(pid) : undefined;
    const base = pm ?? { x: 0, y: 0 };
    out[id] = { ...b, x: m.x - base.x, y: m.y - base.y, ...(parents.has(id) ? { width: m.width, height: m.height } : {}) };
  }
  return out;
}

/** Height of an open box's header (name and one line of purpose) that arrows and labels keep clear of. */
export const LANE_HEADER = 46;

/** Architecture elements drawn in a branch graph (layers, modules) carry this id prefix. */
export const ARCH_PREFIX = 'arch:';

/**
 * What blocks a flow arrow: every card (a drawn node with no drawn children: a class, or a closed box) whole, and of
 * every open box only its header strip. Open architecture boxes are background containers and block nothing; the
 * inside of any open box is free space, so arrows cross lane borders.
 */
export function stepObstacles(nodes: readonly { id: string; parentId?: string }[], rects: ReadonlyMap<string, Rect>): Obstacle[] {
  const parents = new Set(nodes.flatMap((n) => (n.parentId !== undefined && rects.has(n.id) ? [n.parentId] : [])));
  return nodes.flatMap((n) => {
    const r = rects.get(n.id);
    if (r === undefined) return [];
    if (!parents.has(n.id)) return [{ id: n.id, rect: r }];
    if (n.id.startsWith(ARCH_PREFIX)) return [];
    return [{ id: n.id, rect: { ...r, height: Math.min(r.height, LANE_HEADER) } }];
  });
}

/** Step arrows routed together through the gaps between cards, in step order (see `routeArrows`). */
export function routeSteps(drawn: readonly CanvasEdge[], nodes: readonly { id: string; parentId?: string }[], rects: ReadonlyMap<string, Rect>): Map<string, Pt[]> {
  const first = (e: CanvasEdge) => [...(e.stepNumbers ?? [])].sort(compareStepNumbers)[0] ?? '';
  const steps = drawn.filter((e) => e.variant === 'step').sort((a, b) => {
    const ka = first(a), kb = first(b);
    if ((ka === '') !== (kb === '')) return ka === '' ? 1 : -1;
    return (ka === '' ? 0 : compareStepNumbers(ka, kb)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });
  if (steps.length === 0) return new Map();
  return routeArrows(stepObstacles(nodes, rects), rects, steps);
}

