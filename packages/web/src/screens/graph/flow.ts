import type { CSSProperties } from 'react';
import { MarkerType, type Edge } from '@xyflow/react';
import { CLASS_KINDS, type ArchitectureMap, type BranchGraph } from '@altum/core';
import { compareStepNumbers, type CanvasEdge, type CanvasModel, type CanvasNode } from '../../model/canvas';
import type { DiffMark } from '../../model/diff';
import type { Ports } from './routing';

export function edgeLabel(e: CanvasEdge): string {
  if (e.variant === 'helper') return '';
  if (e.variant === 'step') {
    const label = e.label !== undefined && e.label !== '' ? ` ${e.label}` : '';
    const when = e.when !== undefined && e.when !== '' ? ` [${e.when}]` : '';
    return (e.stepNumbers ?? []).join(' · ') + label + when;
  }
  const base = e.kinds.join(', ') + (e.count > 1 ? ` ×${e.count}` : '');
  return e.label !== undefined && e.label !== '' ? `${base} · ${e.label}` : base;
}

/**
 * `lane`: lane index when the arrow detours around boxes in its way (see `assignLanes`).
 * `offset`: lateral shift (px) separating arrows between the same two boxes (see `pairOffsets`), used when `ports`
 * (each end's side and shift, see `assignPorts`) no longer match the drawn sides. A step's colour is
 * carried in `--flow-color` (stroke is set in CSS) so highlight, diff and removed rules can override it.
 */
export function toFlowEdge(e: CanvasEdge, extraClass = '', offset = 0, lane?: number, slot = 0, ports?: Ports): Edge {
  const removed = e.status === 'removed';
  const step = e.variant === 'step';
  const helper = e.variant === 'helper';
  const classes = [
    step ? 'edge-step' : '', helper ? 'edge-helper' : '', e.violating ? 'edge-violating' : '', removed ? 'edge-removed' : '', extraClass,
  ].filter(Boolean).join(' ');
  const color = step && e.color !== undefined ? e.color : undefined;
  // Step width and the helper look are in CSS (`.edge-step`, `.edge-helper`) so highlight, diff and focus rules can
  // override them. A removed helper keeps its look, faded (inline: diff rules must not recolour it).
  const style = e.violating
    ? { stroke: '#e5484d', strokeDasharray: '6 4' }
    : removed
      ? (helper ? { stroke: '#9aa0a6', strokeWidth: 1, strokeDasharray: '2 4', opacity: 0.5 } : { strokeDasharray: '2 3', opacity: 0.5 })
      : undefined;
  const withVar: CSSProperties | undefined = step && color !== undefined ? { ...(style ?? {}), ['--flow-color' as string]: color } : style;
  return {
    id: e.id, source: e.from, target: e.to, label: edgeLabel(e),
    ...(step || helper ? { type: 'floating', data: { offset, slot, ...(lane !== undefined ? { lane } : {}), ...(ports !== undefined ? { ports } : {}) } } : {}),
    ...(classes !== '' ? { className: classes } : {}),
    ...(helper ? {} : { markerEnd: { type: MarkerType.ArrowClosed, ...(color !== undefined && !e.violating ? { color } : {}) } }),
    ...(withVar !== undefined ? { style: withVar } : {}),
    ...(step ? {
      labelShowBg: true, labelBgPadding: [6, 3] as [number, number], labelBgBorderRadius: 8,
      // --mark / --mark-fill / --mark-width are set by the highlight and diff classes (styles.css).
      labelBgStyle: { fill: 'var(--mark-fill, #16181d)', stroke: `var(--mark, ${color ?? '#8a8f98'})`, strokeWidth: 'var(--mark-width, 1.5)' },
      labelStyle: { fill: '#fff', ...(removed ? { textDecoration: 'line-through' } : {}) },
    } : removed ? { labelStyle: { textDecoration: 'line-through' } } : {}),
  };
}

const MARK_RANK: Record<DiffMark, number> = { changed: 1, added: 2, removed: 3 };

/**
 * Extra CSS classes for an arrow. A merged `agg:` arrow stands for several original edges: it is highlighted when
 * any member is, and carries the strongest member diff mark (removed > added > changed).
 */
export function edgeMarkClasses(
  e: CanvasEdge, marks: ReadonlyMap<string, DiffMark> | undefined, highlighted: ReadonlySet<string> | undefined,
): string {
  const ids = e.memberIds ?? [e.id];
  let best: DiffMark | undefined;
  for (const id of ids) {
    const m = marks?.get(id);
    if (m !== undefined && (best === undefined || MARK_RANK[m] > MARK_RANK[best])) best = m;
  }
  return [best !== undefined ? `edge-diff-${best}` : '', ids.some((i) => highlighted?.has(i)) ? 'edge-highlighted' : ''].filter(Boolean).join(' ');
}

/**
 * Helper-line focus: with a class (or closed box) selected, the dotted lines touching it are brought forward and the
 * other dotted lines fade. Not a helper line, or nothing selected: no class.
 */
export function helperFocusClass(e: CanvasEdge, selected: string | null): string {
  if (e.variant !== 'helper' || selected === null) return '';
  return e.from === selected || e.to === selected ? 'edge-helper-focus' : 'edge-helper-faded';
}

/** The selected graph edge's line: its own arrow, or a merged arrow / helper line standing for it (`memberIds`). */
export function edgeSelectedClass(e: CanvasEdge, selectedEdge: string | null): string {
  if (selectedEdge === null) return '';
  return e.id === selectedEdge || (e.memberIds ?? []).includes(selectedEdge) ? 'edge-selected' : '';
}

/** The graph edge a click on a drawn line selects: the line itself, else the first member it stands for, else none. */
export function selectableEdgeId(e: CanvasEdge, graphEdgeIds: ReadonlySet<string>): string | null {
  if (graphEdgeIds.has(e.id)) return e.id;
  return (e.memberIds ?? []).find((id) => graphEdgeIds.has(id)) ?? null;
}

/** Step focus: with a class (or closed box) selected, the flow steps starting or ending at it are drawn green. */
export function stepFocusClass(e: CanvasEdge, selected: string | null): string {
  return e.variant === 'step' && selected !== null && (e.from === selected || e.to === selected) ? 'edge-step-focus' : '';
}

/** Focus dimming for an arrow: dimmed when both of its (visible) ends are outside the focused box. */
export function edgeFocusClass(e: CanvasEdge, outside: ReadonlySet<string>): string {
  return outside.has(e.from) && outside.has(e.to) ? 'dimmed-out' : '';
}

export interface VisibleModel {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  /** collapsed node id → number of hidden descendants */
  hidden: Map<string, number>;
  /** closed node id → hidden class-level descendants, how many hidden elements are in `changed` (descendants, plus
   *  edges with a hidden endpoint; a helper line counts its changed relation members) and the numbers of flow steps
   *  with a hidden endpoint inside it (number order) */
  summary: Map<string, { classes: number; changed: number; steps: string[] }>;
}

/**
 * Hide the descendants of collapsed nodes (edges are re-attached to the collapsed ancestor) and turn any
 * frame that ends up with no visible children into a plain node card.
 */
export function collapseModel(model: Pick<CanvasModel, 'nodes' | 'edges'>, collapsed: ReadonlySet<string>, changed: ReadonlySet<string> = new Set()): VisibleModel {
  const ids = new Set(model.nodes.map((n) => n.id));
  const kids = new Map<string, string[]>();
  for (const n of model.nodes) {
    if (n.parentId === undefined || !ids.has(n.parentId)) continue;
    const list = kids.get(n.parentId);
    if (list === undefined) kids.set(n.parentId, [n.id]); else list.push(n.id);
  }
  const owner = new Map<string, string>(); // hidden node → collapsed ancestor that hides it
  const hidden = new Map<string, number>();
  const summary = new Map<string, { classes: number; changed: number; steps: string[] }>();
  const byId = new Map(model.nodes.map((x) => [x.id, x]));
  const parentOf = new Map(model.nodes.filter((x) => x.parentId !== undefined && ids.has(x.parentId)).map((x) => [x.id, x.parentId!]));
  const hasClosedAncestor = (id: string): boolean => {
    const seen = new Set([id]);
    for (let p = parentOf.get(id); p !== undefined && !seen.has(p); p = parentOf.get(p)) {
      if (collapsed.has(p)) return true;
      seen.add(p);
    }
    return false;
  };
  for (const c of collapsed) {
    if (!ids.has(c) || owner.has(c) || hasClosedAncestor(c)) continue;
    const queue = [...(kids.get(c) ?? [])];
    let count = 0;
    let classes = 0;
    let nChanged = 0;
    for (let i = 0; i < queue.length; i++) {
      if (owner.has(queue[i])) continue;
      owner.set(queue[i], c);
      count++;
      const nk = byId.get(queue[i])!.data.nodeKind;
      if (nk !== null && (CLASS_KINDS as readonly string[]).includes(nk)) classes++;
      if (changed.has(queue[i])) nChanged++;
      for (const k of kids.get(queue[i]) ?? []) queue.push(k);
    }
    hidden.set(c, count);
    summary.set(c, { classes, changed: nChanged, steps: [] });
  }
  // An unseen edge change counts toward every closed box that hides one of its endpoints (once per box).
  const stepSets = new Map<string, Set<string>>();
  for (const e of model.edges) {
    const a = owner.get(e.from), b = owner.get(e.to);
    if (a === undefined && b === undefined) continue;
    const n = e.variant === 'helper' ? (e.memberIds ?? []).filter((id) => changed.has(id)).length : changed.has(e.id) ? 1 : 0;
    if (a !== undefined) summary.get(a)!.changed += n;
    if (b !== undefined && b !== a) summary.get(b)!.changed += n;
    if (e.variant === 'step') {
      for (const box of new Set([a, b])) {
        if (box === undefined) continue;
        const set = stepSets.get(box) ?? new Set<string>();
        for (const num of e.stepNumbers ?? []) set.add(num);
        stepSets.set(box, set);
      }
    }
  }
  for (const [box, set] of stepSets) summary.get(box)!.steps = [...set].sort(compareStepNumbers);
  const kept = model.nodes.filter((n) => !owner.has(n.id));
  const parentsKept = new Set(kept.filter((n) => n.parentId !== undefined).map((n) => n.parentId!));
  const nodes = kept.map((n): CanvasNode =>
    n.kind === 'frame' && !parentsKept.has(n.id) ? { ...n, kind: 'node' } : n);
  const resolve = (id: string) => owner.get(id) ?? id;
  const keptIds = new Set(nodes.map((n) => n.id));
  const groups = new Map<string, { list: CanvasEdge[]; rerouted: boolean }>();
  for (const e of model.edges) {
    const from = resolve(e.from), to = resolve(e.to);
    if (from === to || !keptIds.has(from) || !keptIds.has(to)) continue;
    // Helper lines are undirected: both directions of a pair share one group (the first line keeps its direction).
    const [a, b] = e.variant === 'helper' && to < from ? [to, from] : [from, to];
    const key = `${e.variant ?? ''}\u0000${a}\u0000${b}`;
    const g = groups.get(key) ?? { list: [], rerouted: false };
    g.list.push({ ...e, from, to });
    g.rerouted ||= from !== e.from || to !== e.to;
    groups.set(key, g);
  }
  const edges = [...groups.values()].flatMap(({ list, rerouted }): CanvasEdge[] => {
    if (list.length === 1 || !rerouted) return list;
    const { from, to } = list[0];
    const statuses = new Set(list.map((x) => x.status));
    const { label: _label, when: _when, flow, color, stepNumbers: _nums, ...rest } = list[0];
    const variant = list[0].variant;
    const sameFlow = flow !== undefined && list.every((x) => x.flow === flow);
    return [{
      ...rest, id: `agg:${variant !== undefined ? `${variant}:` : ''}${from}->${to}`,
      memberIds: list.flatMap((x) => x.memberIds ?? [x.id]),
      kinds: [...new Set(list.flatMap((x) => x.kinds))].sort(),
      count: list.reduce((t, x) => t + x.count, 0),
      violating: list.some((x) => x.violating),
      status: statuses.size === 1 ? list[0].status : null,
      ...(variant === 'step' ? { stepNumbers: list.flatMap((x) => x.stepNumbers ?? []).sort(compareStepNumbers) } : {}),
      ...(sameFlow ? { flow, color } : {}),
    }];
  });
  return { nodes, edges, hidden, summary };
}

/** Names from the top-level ancestor down to the scope node (graph nodes and `arch:` map elements). */
export function scopeChain(graph: BranchGraph, map: ArchitectureMap, scope: string): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = [];
  const seen = new Set<string>();
  let cur: string | null = scope;
  while (cur !== null && !seen.has(cur)) {
    seen.add(cur);
    if (cur.startsWith('arch:')) {
      const m: ArchitectureMap['nodes'][string] | undefined = Object.hasOwn(map.nodes, cur.slice(5)) ? map.nodes[cur.slice(5)] : undefined;
      if (m === undefined) break;
      out.unshift({ id: cur, name: m.name });
      cur = m.parentId === null ? null : `arch:${m.parentId}`;
    } else {
      const g: BranchGraph['nodes'][string] | undefined = Object.hasOwn(graph.nodes, cur) ? graph.nodes[cur] : undefined;
      if (g === undefined) break;
      out.unshift({ id: cur, name: g.name });
      cur = g.parentId;
    }
  }
  return out;
}
