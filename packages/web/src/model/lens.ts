import type { Doc } from '@altum/core';

/** How an element relates to this branch's change (see the change lens). */
export type ChangeClass = 'new' | 'touched' | 'removed' | 'context';

const isNewStatus = (s: string) => s !== 'existing' && s !== 'removed';

/**
 * Change class of every node and edge of a graph. Nodes: `removed` status → removed; any status but `existing` →
 * new (branch work); `existing` touched by a new edge → touched; other `existing` → context. Edges: `existing` →
 * context, `removed` → removed, anything else → new.
 */
export function changeClasses(doc: Doc): Map<string, ChangeClass> {
  const out = new Map<string, ChangeClass>();
  const touched = new Set<string>();
  for (const e of Object.values(doc.edges)) {
    if (e.status === 'removed') out.set(e.id, 'removed');
    else if (e.status === 'existing') out.set(e.id, 'context');
    else {
      out.set(e.id, 'new');
      touched.add(e.from);
      touched.add(e.to);
    }
  }
  for (const n of Object.values(doc.nodes)) {
    if (n.status === 'removed') out.set(n.id, 'removed');
    else if (isNewStatus(n.status)) out.set(n.id, 'new');
    else out.set(n.id, touched.has(n.id) ? 'touched' : 'context');
  }
  return out;
}

/**
 * What a change to `origin` reaches ("what breaks if I change it"): node id → hop count (0 = origin), up to `depth`
 * hops against the edges. Every edge kind reads "`from` uses `to`" (calls, depends on, implements, writes, hands a
 * flow step to...), so a change at `to` reaches `from`. Removed edges carry nothing. Also returns the edges walked.
 */
export function ripple(doc: Doc, origin: string, depth = 2): { levels: Map<string, number>; edges: Set<string> } {
  const levels = new Map<string, number>([[origin, 0]]);
  const edges = new Set<string>();
  const live = Object.values(doc.edges).filter((e) => e.status !== 'removed');
  let frontier = [origin];
  for (let d = 1; d <= depth && frontier.length > 0; d++) {
    const next: string[] = [];
    for (const at of frontier) {
      for (const e of live) {
        if (e.to !== at) continue;
        const to = e.from;
        edges.add(e.id);
        if (!levels.has(to)) { levels.set(to, d); next.push(to); }
      }
    }
    frontier = next;
  }
  return { levels, edges };
}

/** Maps a node id to the nearest drawn id (itself or an ancestor), or null when none of the chain is drawn. */
export function toDrawn(id: string, drawn: ReadonlySet<string>, parentOf: ReadonlyMap<string, string | undefined>): string | null {
  const seen = new Set<string>();
  for (let cur: string | undefined = id; cur !== undefined && !seen.has(cur); cur = parentOf.get(cur)) {
    if (drawn.has(cur)) return cur;
    seen.add(cur);
  }
  return null;
}

/** The drawn ids within `hops` of `origin` over the drawn edges (either direction), origin included. */
export function neighbourhood(edges: readonly { from: string; to: string }[], origin: string, hops: number): Set<string> {
  const out = new Set([origin]);
  let frontier = [origin];
  for (let d = 0; d < hops && frontier.length > 0; d++) {
    const next: string[] = [];
    for (const at of frontier) {
      for (const e of edges) {
        const other = e.from === at ? e.to : e.to === at ? e.from : null;
        if (other !== null && !out.has(other)) { out.add(other); next.push(other); }
      }
    }
    frontier = next;
  }
  return out;
}

/** `ids` plus every ancestor of each (so the boxes around a kept card stay readable). */
export function withAncestors(ids: Iterable<string>, parentOf: ReadonlyMap<string, string | undefined>): Set<string> {
  const out = new Set<string>();
  for (const id of ids) {
    for (let cur: string | undefined = id; cur !== undefined && !out.has(cur); cur = parentOf.get(cur)) out.add(cur);
  }
  return out;
}

export type ZoomLevel = 'far' | 'mid' | 'near';
export const zoomLevel = (zoom: number): ZoomLevel => (zoom < 0.45 ? 'far' : zoom < 0.75 ? 'mid' : 'near');

export type Lens = 'plain' | 'changes';
const LENS_KEY = 'altum.lens';
export function loadLens(): Lens {
  try { return globalThis.localStorage?.getItem(LENS_KEY) === 'changes' ? 'changes' : 'plain'; } catch { return 'plain'; }
}
export function saveLens(l: Lens): void {
  try { globalThis.localStorage?.setItem(LENS_KEY, l); } catch { /* private mode */ }
}
