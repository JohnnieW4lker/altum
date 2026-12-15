import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background, Controls, Handle, Position, ReactFlow, ReactFlowProvider, getViewportForBounds, useReactFlow, useViewport,
  type Connection, type Edge, type Node, type NodeProps, type OnNodesChange,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { ArchitectureMap, Doc, Violation } from '@altum/core';
import { api, type Positions } from '../../api';
import { UNPLACED_ID, canvasView, defaultOpen, mapView, type CanvasEdge, type CanvasNode } from '../../model/canvas';
import { flowLayout } from '../../model/flowLayout';
import { hideNodes, loadHidden, saveHidden } from '../../model/filter';
import { Legend } from './Legend';
import { LensBar, type RippleInfo } from './LensBar';
import { changeClasses, loadLens, neighbourhood, ripple as rippleOf, saveLens, toDrawn, withAncestors, zoomLevel, type ChangeClass, type Lens } from '../../model/lens';
import { FlowNavigator, navSteps } from './FlowNavigator';
import { SPACING, autoLayout, dragPositions, loadSpacing, mergeLayout, saveSpacing, type Box, type SavedLayout, type Spacing } from '../../model/layout';
import type { DiffMark } from '../../model/diff';
import { NodeCard, type NodeCardData } from '../../ui/NodeCard';
import { cardSize, measureText } from '../../ui/cardSize';
import { reparentTarget } from './edit';
import { EdgeLabelClick, FloatingEdge, FloatingGeometry } from './FloatingEdge';
import { pairIndexes, pairOffsets } from './floating';
import { assignLanes, assignPorts, blocksStraight, layoutGeometry, obstacleIndex, type Ports } from './routing';
import { edgeShape, placeLabels, polylineShape } from './edgeShape';
import { ARCH_PREFIX, LANE_HEADER, crowdedGaps, routeSteps, stepObstacles, widenChannels } from './gutter';
import type { Pt } from './routing';
import type { Rect } from './floating';
import { collapseModel, edgeFocusClass, edgeLabel, edgeMarkClasses, edgeSelectedClass, helperFocusClass, selectableEdgeId, stepFocusClass, toFlowEdge } from './flow';

const FRAME = { width: 220, height: 120 };
const DRILLABLE = new Set(['block', 'module', 'layer', 'container', 'system']);
const EMPTY: ReadonlySet<string> = new Set();

type FlowData = NodeCardData & { highlighted?: boolean };

function FlowNode({ data }: NodeProps<Node<FlowData>>) {
  return (
    <>
      <Handle type="target" position={Position.Top} />
      <NodeCard data={data} highlighted={data.highlighted} />
      <Handle type="source" position={Position.Bottom} />
    </>
  );
}
const nodeTypes = { card: FlowNode };
const edgeTypes = { floating: FloatingEdge };
/** Colour of the selected line and of the steps touching the selected box (`.edge-selected`, `.edge-step-focus`). */
const STEP_FOCUS = '#4ade80';

/** Cards are sized from their own text (whole name, two lines of description); boxes from their children. */
export const sizeOf = (n: CanvasNode) => (n.kind === 'node' ? cardSize(n) : FRAME);

/** A case in the picker: its number and the condition of its last fork (the full path is the option's tooltip). */
export const caseLabel = (name: string, i: number): string => {
  const last = name.split(' › ').at(-1) ?? name;
  return `${i + 1}. ${last.length > 60 ? `${last.slice(0, 59).trimEnd()}…` : last}`;
};

/** Below this zoom cards switch to their far look and names are hard to read. */
export const READABLE_ZOOM = 0.45;
const EMPTY_ARCH_KEY = 'altum.emptyArch';
/** Zoom used when the whole view would be too small to read. */
export const START_ZOOM = 0.8;

const withClass = (base: string | undefined, extra: string): { className?: string } => {
  const c = [base, extra].filter(Boolean).join(' ');
  return c === '' ? {} : { className: c };
};

/** Change lens classes of a drawn box: its change class (cards only), and its ripple level or `ripple-off`. */
function nodeLensClasses(id: string, frame: boolean, changes: ReadonlyMap<string, ChangeClass> | null, ripple: ReadonlyMap<string, number> | null): string {
  const out: string[] = [];
  const c = !frame ? changes?.get(id) : undefined;
  if (c !== undefined) out.push(`lens-${c}`);
  if (ripple !== null) {
    const l = ripple.get(id);
    if (l !== undefined) out.push(`ripple-${l}`); else if (!frame) out.push('ripple-off');
  }
  return out.join(' ');
}

/** Change lens classes of a drawn line: new if any edge it stands for is new, removed if all are, else context. */
function edgeLensClasses(e: CanvasEdge, changes: ReadonlyMap<string, ChangeClass> | null, ripple: ReadonlySet<string> | null): string {
  if (changes === null) return '';
  const ids = e.memberIds ?? [e.id];
  const cs = ids.map((id) => changes.get(id)).filter((c): c is ChangeClass => c !== undefined);
  const out: string[] = [];
  if (cs.length > 0) out.push(cs.includes('new') ? 'edge-lens-new' : cs.every((c) => c === 'removed') ? 'edge-lens-removed' : 'edge-lens-context');
  if (ripple !== null) out.push(ids.some((id) => ripple.has(id)) ? 'edge-ripple' : 'edge-ripple-off');
  return out.join(' ');
}

/**
 * Semantic zoom: writes the zoom level (`data-zoom`: far / mid / near) and `--zoom` on the canvas element, so CSS can
 * change what a card shows. Kept in its own component so a zoom tick re-renders only this.
 */
function ZoomLevelSync({ target }: { target: { current: HTMLDivElement | null } }) {
  const { zoom } = useViewport();
  useEffect(() => {
    const el = target.current;
    if (el === null) return;
    el.dataset.zoom = zoomLevel(zoom);
    el.style.setProperty('--zoom', String(zoom));
  }, [zoom, target]);
  return null;
}

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));

/** Floating arrows draw their label in an HTML layer: it gets the arrow's classes (marks, fades) through `data.cls`. */
function withLabelClass<E extends { className?: string; data?: Record<string, unknown>; type?: string }>(r: E, extra: string): E {
  if (r.type !== 'floating') return r;
  return { ...r, data: { ...(r.data ?? {}), cls: [r.className, extra].filter(Boolean).join(' ') } };
}

const LABEL_FONT = '600 11px';
const LABEL_PAD = { x: 16, height: 20 };
/** Long step labels are cut with "…" on the canvas (`.edge-label` max-width); the full text is in the tooltip. */
const LABEL_MAX = 260;

/**
 * Where each labelled arrow's label sits along it (t): placed in drawing order so that no label covers a card (an
 * open box's inside is free space) or another label. Uses the laid-out boxes, the same routes the arrows draw.
 */
function labelPlacement(
  drawn: readonly CanvasEdge[], rects: ReadonlyMap<string, Rect>, parentOf: ReadonlyMap<string, string | undefined>,
  nodes: readonly CanvasNode[], collapsed: ReadonlySet<string>, lanes: ReadonlyMap<string, number>,
  ports: ReadonlyMap<string, Ports>, offsets: ReadonlyMap<string, number>, slots: ReadonlyMap<string, number>,
  routes: ReadonlyMap<string, Pt[]>,
): Map<string, number> {
  // Cards and closed boxes whole; an open box (lane) only its header strip, where its name and purpose are written.
  const cards = nodes.flatMap((n) => {
    const r = rects.get(n.id);
    if (r === undefined || n.id === UNPLACED_ID) return [];
    return n.kind === 'node' || collapsed.has(n.id) ? [r] : [{ ...r, height: Math.min(r.height, LANE_HEADER) }];
  });
  const hitsOf = obstacleIndex(parentOf);
  const items = drawn.flatMap((e) => {
    const text = edgeLabel(e);
    const a = rects.get(e.from), b = rects.get(e.to);
    if (text === '' || a === undefined || b === undefined) return [];
    const route = routes.get(e.id);
    const shape = route !== undefined ? polylineShape(route) : (() => {
      const blocks = blocksStraight(a, b);
      const hits = hitsOf(e.from, e.to).flatMap((id) => { const r = rects.get(id); return r !== undefined && blocks(r) ? [r] : []; });
      return edgeShape(a, b, hits, lanes.get(e.id) ?? 0, ports.get(e.id) ?? null, offsets.get(e.id) ?? 0, slots.get(e.id) ?? 0);
    })();
    return [{ id: e.id, shape, width: Math.min(LABEL_MAX, measureText(text, LABEL_FONT) + LABEL_PAD.x), height: LABEL_PAD.height }];
  });
  return placeLabels(items, cards);
}

/** The flow layout with crowded gaps widened: route the steps once, insert room where bundles need it. */
function roomForArrows(boxes: Record<string, Box>, nodes: CanvasNode[], edges: CanvasEdge[]): Record<string, Box> {
  const { rects } = layoutGeometry(nodes, boxes, sizeOf);
  const routes = routeSteps(edges, nodes, rects);
  return widenChannels(boxes, nodes, rects, crowdedGaps(routes, stepObstacles(nodes, rects))) as Record<string, Box>;
}

function depthOf(n: CanvasNode, byId: Map<string, CanvasNode>): number {
  let d = 0;
  let cur = n.parentId;
  while (cur !== undefined && byId.has(cur) && d < 50) { d++; cur = byId.get(cur)!.parentId; }
  return d;
}

export type Selection = { kind: 'node' | 'edge'; id: string } | null;

/** Editing hooks; when absent the canvas is read-only. */
export interface CanvasEdit {
  selected: Selection;
  onSelect: (sel: Selection) => void;
  /** Resolves true when the write succeeded. */
  onReparent: (id: string, parentId: string) => Promise<boolean>;
  onConnect: (from: string, to: string) => void;
  onAddChild: (id: string) => void;
  /** Context menu: `parentId` is the frame under the click, or undefined for the default scope. */
  onAddAt: (parentId: string | undefined) => void;
}

export interface CanvasProps {
  /** A branch graph (one nested canvas) or, for the architecture screen, the map itself (nested boxes). */
  graph: Doc; map: ArchitectureMap; violations: Violation[];
  /** Focused box (double-click): the view fits it and everything outside it is dimmed. */
  focus: string | null;
  /**
   * Unseen-change ids (graph nodes and edges): the `K changed` summary of closed boxes (live), and the default-open
   * state (boxes that are ancestors of a changed element) as of mount / the last `defaultsEpoch` bump only: a change
   * arriving while the user reads never opens or closes a box.
   */
  changedIds?: ReadonlySet<string>;
  /** Bumped after Mark seen: the default-open set is taken again from the then-current `changedIds`. */
  defaultsEpoch?: number;
  /** Filled with a function that pins every drawn box without a saved entry; resolves once the layout PUT settles. */
  pinOpenRef?: { current: (() => Promise<void>) | null };
  /**
   * Filled with a function that opens a box and its whole parent chain (saved open, every other drawn box pinned
   * with its effective state), e.g. after the user added a child to it; resolves once the layout PUT settles.
   */
  revealRef?: { current: ((id: string) => Promise<void>) | null };
  /** Architecture map only: map id → branches whose active graphs touch it. */
  touchedBy?: Record<string, string[]>;
  onOpen: (id: string) => void;
  /** Flow mode: the selected flow (null = all flows) and its setter; the picker shows only in flow mode. */
  flow?: string | null;
  onFlow?: (name: string | null) => void;
  /** a case (leaf step id) of the picked flow, shown on its own; null = all cases */
  flowCase?: string | null;
  onFlowCase?: (id: string | null) => void;
  /** Cards whose code reference drifted: the file is gone, or changed after the card was marked done. */
  driftMarks?: ReadonlyMap<string, 'stale' | 'missing'>;
  /** Rename / delete the selected flow (graph screen, editable view); shown only when one flow is selected. */
  onRenameFlow?: (name: string) => void;
  onDeleteFlow?: (name: string) => void;
  /** Node ids to render with the `highlighted` class (changes drawer, Task 8). */
  highlightedIds?: ReadonlySet<string>;
  /** Diff mode: element id → how it differs from the viewed revision. */
  diffMarks?: ReadonlyMap<string, DiffMark>;
  /** Diff mode: the viewed revision; removed (ghost) steps take their number from it and never renumber live ones. */
  diffBase?: Doc;
  /** Historical / diff view: no layout writes and no editing; open/close works in memory only (no Tidy, no drag). */
  readOnly?: boolean;
  onError?: (message: string) => void;
  edit?: CanvasEdit;
}

function CanvasInner({ graph, map, violations, focus, changedIds = EMPTY, defaultsEpoch = 0, pinOpenRef, revealRef, touchedBy, onOpen, flow = null, onFlow, flowCase = null, onFlowCase, driftMarks, onRenameFlow, onDeleteFlow, highlightedIds, diffMarks, diffBase, readOnly = false, onError, edit }: CanvasProps) {
  const rf = useReactFlow();
  const canvasEl = useRef<HTMLDivElement>(null);
  const isMap = graph.type === 'architecture';
  const key = isMap ? 'architecture' : 'canvas';
  const [overrides, setOverrides] = useState<Record<string, SavedLayout>>({});
  // A fresh fetch carries the persisted layout, so local optimistic entries are obsolete.
  useEffect(() => { setOverrides({}); }, [graph.layout]);

  const saved: SavedLayout = useMemo(
    () => ({ ...(Object.hasOwn(graph.layout, key) ? graph.layout[key] : {}), ...(overrides[key] ?? {}) }),
    [graph.layout, overrides, key],
  );
  const ghosts = useMemo(() => (readOnly && diffBase !== undefined && diffMarks !== undefined
    ? { ids: new Set([...diffMarks].flatMap(([id, m]) => (m === 'removed' ? [id] : []))), old: diffBase }
    : undefined), [readOnly, diffBase, diffMarks]);
  // Architecture elements with nothing of this branch inside are hidden unless the legend shows them (per browser).
  const [showEmptyArch, setShowEmptyArch] = useState<boolean>(() => {
    try { return globalThis.localStorage?.getItem(EMPTY_ARCH_KEY) === '1'; } catch { return false; }
  });
  const toggleEmptyArch = useCallback(() => {
    setShowEmptyArch((v) => {
      try { globalThis.localStorage?.setItem(EMPTY_ARCH_KEY, v ? '0' : '1'); } catch { /* storage off */ }
      return !v;
    });
  }, []);
  const fullModel = useMemo(
    () => (graph.type === 'architecture' ? mapView(graph, touchedBy ?? {})
      : canvasView(graph, map, violations, { flow, flowCase, hideEmptyArch: !showEmptyArch, ...(ghosts !== undefined ? { ghosts } : {}) })),
    [graph, map, violations, touchedBy, flow, flowCase, showEmptyArch, ghosts],
  );
  // Kinds (and flow roles) the user hid in the legend; remembered per browser. The map screen shows everything.
  const [hidden, setHidden] = useState<ReadonlySet<string>>(loadHidden);
  useEffect(() => { saveHidden(hidden); }, [hidden]);
  const model = useMemo(() => (graph.type === 'architecture' ? fullModel : hideNodes(fullModel, hidden)), [graph.type, fullModel, hidden]);
  // The past view has no unseen set; its diff marks play that role so a ghost is never hidden in a closed box.
  const changed = useMemo<ReadonlySet<string>>(
    () => (readOnly ? new Set(diffMarks?.keys() ?? []) : changedIds),
    [readOnly, diffMarks, changedIds],
  );
  const hasKids = useMemo(() => new Set(model.nodes.flatMap((n) => (n.parentId !== undefined ? [n.parentId] : []))), [model]);
  // Live view: the change-driven part of the default-open set is frozen at mount and re-taken only after Mark seen
  // (`defaultsEpoch`), so agent changes that arrive while the user reads never move the layout (they only bump the
  // `K changed` summaries and highlights). Top-level boxes with children are always open by default.
  const frozen = useRef<{ epoch: number; open: ReadonlySet<string> } | null>(null);
  if (!readOnly && !isMap && (frozen.current === null || frozen.current.epoch !== defaultsEpoch)) {
    frozen.current = { epoch: defaultsEpoch, open: defaultOpen(fullModel, changedIds) };
  }
  const frozenOpen = frozen.current?.open ?? EMPTY;
  const defaults = useMemo(() => {
    if (readOnly) return defaultOpen(fullModel, changed);
    const out = defaultOpen(fullModel, EMPTY);
    for (const id of frozenOpen) out.add(id);
    return out;
  }, [readOnly, model, changed, frozenOpen]);
  // Past view: open/close is in-memory only (id → closed), dropped when the view goes back to live.
  const [pastToggles, setPastToggles] = useState<Record<string, boolean>>({});
  useEffect(() => { setPastToggles({}); }, [readOnly]);
  // Live view: boxes the user asked to reveal (parent chain of a node they added) stay open until saved open.
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(EMPTY);
  // Effective closed set. Past view: an in-memory toggle wins. Live view: a pending reveal wins. Then a saved entry
  // (`collapsed: true` closed, otherwise open); with none, the default applies.
  const collapsed = useMemo(() => {
    const out = new Set<string>();
    if (isMap) return out;
    const known = new Set(model.nodes.map((n) => n.id));
    for (const id of hasKids) {
      if (id === UNPLACED_ID || !known.has(id)) continue;
      let closed: boolean;
      if (readOnly && Object.hasOwn(pastToggles, id)) closed = pastToggles[id];
      else if (!readOnly && revealed.has(id)) closed = false;
      else if (Object.hasOwn(saved, id)) closed = saved[id].collapsed === true;
      else closed = !defaults.has(id);
      if (closed) out.add(id);
    }
    return out;
  }, [isMap, model, hasKids, saved, defaults, readOnly, pastToggles, revealed]);
  const vis = useMemo(() => collapseModel(model, collapsed, changed), [model, collapsed, changed]);

  const [spacing, setSpacing] = useState<Spacing>(loadSpacing);
  const gap = SPACING[spacing];
  const sig = useMemo(
    () => JSON.stringify([key, gap, model.mode, vis.nodes.map((n) => [n.id, n.parentId, n.kind, n.data.role]), vis.edges.map((e) => [e.from, e.to, e.variant])]),
    [key, gap, model.mode, vis],
  );
  const visRef = useRef(vis);
  visRef.current = vis;
  const sigRef = useRef(sig);
  sigRef.current = sig;
  const [auto, setAuto] = useState<{ sig: string; boxes: Record<string, Box> } | null>(null);
  // Flow mode lays the boxes out as swimlanes in step order; relations mode keeps ELK.
  const modeRef = useRef(model.mode);
  modeRef.current = model.mode;
  const layOut = useCallback(
    (nodes: CanvasNode[], edges: CanvasEdge[]): Promise<Record<string, Box>> =>
      (modeRef.current === 'flows' ? Promise.resolve().then(() => roomForArrows(flowLayout(nodes, edges, sizeOf, gap), nodes, edges)) : autoLayout(nodes, edges, sizeOf, gap)),
    [gap],
  );
  useEffect(() => {
    let live = true;
    const { nodes, edges } = visRef.current;
    layOut(nodes, edges).then(
      (boxes) => { if (live) setAuto({ sig, boxes }); },
      (e: unknown) => { if (live) onError?.(e instanceof Error ? e.message : String(e)); },
    );
    return () => { live = false; };
  }, [sig, layOut, onError]);

  const merged = useMemo(
    () => (auto !== null && auto.sig === sig ? mergeLayout(auto.boxes, saved, vis.nodes, gap) : null),
    [auto, sig, saved, vis.nodes, gap],
  );

  const persist = useCallback((positions: Positions, local: SavedLayout): Promise<void> => {
    setOverrides((o) => ({ ...o, [key]: { ...(o[key] ?? {}), ...local } }));
    const fail = (e: unknown) => { onError?.(e instanceof Error ? e.message : String(e)); };
    try {
      return api.layout(graph.type, graph.id, key, positions).then(() => undefined, fail);
    } catch (e) { // a synchronous throw is reported like a failed request
      fail(e);
      return Promise.resolve();
    }
  }, [graph.type, graph.id, key, onError]);

  /** Every drawn box without a saved entry, pinned where it is drawn with its effective open/closed state. */
  const pinDrawn = useCallback((): Positions => {
    const positions: Positions = {};
    for (const [nid, b] of Object.entries(merged ?? {})) {
      if (!Object.hasOwn(saved, nid) && nid !== UNPLACED_ID) {
        positions[nid] = { x: b.x, y: b.y, ...(collapsed.has(nid) ? { collapsed: true } : {}) };
      }
    }
    return positions;
  }, [merged, saved, collapsed]);

  // Ruling Q: when the live canvas flips relations → flows (an agent's first step arrives), every drawn box is pinned
  // where it is before the flow layout applies, so nothing jumps while the user reads (Tidy re-lays it out).
  const lastDrawn = useRef<Positions | null>(null);
  const modeSeen = useRef({ mode: model.mode, live: !readOnly && !isMap, graphId: graph.id });
  useEffect(() => {
    const prev = modeSeen.current;
    const live = !readOnly && !isMap;
    modeSeen.current = { mode: model.mode, live, graphId: graph.id };
    if (!live || !prev.live || prev.graphId !== graph.id || prev.mode !== 'relations' || model.mode !== 'flows') return;
    const positions = lastDrawn.current;
    if (positions !== null && Object.keys(positions).length > 0) void persist(positions, positions);
  }, [model.mode, readOnly, isMap, graph.id, persist]);
  // Declared after the flip effect: on the flip render the new layout is not computed yet (merged is null), so this
  // still holds the relations-era frame.
  useEffect(() => { if (merged !== null) lastDrawn.current = pinDrawn(); }, [merged, pinDrawn]);

  const toggleCollapse = useCallback((id: string) => {
    if (readOnly) {
      setPastToggles((t) => ({ ...t, [id]: !collapsed.has(id) }));
      return;
    }
    const box = merged?.[id];
    const pos = { x: box?.x ?? 0, y: box?.y ?? 0 };
    // Pin drawn siblings exactly like a drop does (with their effective closed state), then flip this box.
    const positions = dragPositions(merged ?? {}, saved, collapsed, id, pos);
    positions[id] = collapsed.has(id) ? pos : { ...pos, collapsed: true };
    persist(positions, positions);
  }, [readOnly, merged, saved, collapsed, persist]);

  // Reveal: open `id` and every box above it. Drawn ones are saved open now (the rest of the drawn boxes pinned, so
  // nothing else moves); ones still hidden inside a closed ancestor are held open in memory and saved by the effect
  // below once they are drawn.
  // Toggling a kind in the legend: every drawn box is pinned first, so hiding or showing cards never moves the rest.
  const toggleHidden = useCallback((k: string) => {
    if (!readOnly && !isMap) {
      const positions = pinDrawn();
      if (Object.keys(positions).length > 0) void persist(positions, positions);
    }
    setHidden((h) => {
      const next = new Set(h);
      if (next.has(k)) next.delete(k); else next.add(k);
      return next;
    });
  }, [readOnly, isMap, pinDrawn, persist]);
  // The chain walk uses the unfiltered model: a node of a hidden kind is still revealed (its kind is shown again).
  const parentIndex = useMemo(() => new Map(fullModel.nodes.map((n) => [n.id, n.parentId])), [fullModel]);
  useEffect(() => {
    if (revealRef === undefined) return undefined;
    revealRef.current = async (id: string) => {
      if (readOnly || isMap) return;
      const chain: string[] = [];
      for (let cur: string | undefined = id; cur !== undefined && cur !== UNPLACED_ID && parentIndex.has(cur) && !chain.includes(cur); cur = parentIndex.get(cur)) {
        chain.push(cur);
      }
      if (chain.length === 0) return;
      const target = fullModel.nodes.find((n) => n.id === id);
      const keys = [target?.data.nodeKind, target?.data.role !== undefined ? `role:${target.data.role}` : undefined];
      if (keys.some((k) => k != null && hidden.has(k))) {
        setHidden((h) => new Set([...h].filter((k) => !keys.includes(k))));
      }
      setRevealed((r) => new Set([...r, ...chain]));
      const positions = pinDrawn();
      for (const c of chain) {
        const b = merged?.[c];
        if (b !== undefined) positions[c] = { x: b.x, y: b.y }; // where it is drawn, open (like a toggle)
      }
      if (Object.keys(positions).length > 0) await persist(positions, positions);
    };
    return () => { revealRef.current = null; };
  }, [revealRef, readOnly, isMap, parentIndex, merged, pinDrawn, persist, fullModel, hidden]);
  useEffect(() => {
    if (readOnly || isMap || merged === null || revealed.size === 0) return;
    const settled: string[] = [];
    const open: Positions = {};
    for (const id of revealed) {
      if (!parentIndex.has(id) || (Object.hasOwn(saved, id) && saved[id].collapsed !== true)) settled.push(id);
      else if (Object.hasOwn(merged, id)) open[id] = { x: merged[id].x, y: merged[id].y };
    }
    if (Object.keys(open).length > 0) {
      const positions = { ...pinDrawn(), ...open };
      void persist(positions, positions);
    }
    if (settled.length > 0) setRevealed((r) => new Set([...r].filter((x) => !settled.includes(x))));
  }, [revealed, readOnly, isMap, merged, saved, parentIndex, pinDrawn, persist]);

  // Mark seen: keep every drawn box exactly as it is now (open boxes saved without `collapsed`), so a layout that
  // was open only because of an unseen change does not move under the user.
  useEffect(() => {
    if (pinOpenRef === undefined) return undefined;
    pinOpenRef.current = async () => {
      if (readOnly || isMap || merged === null) return;
      const positions = pinDrawn();
      if (Object.keys(positions).length > 0) await persist(positions, positions);
    };
    return () => { pinOpenRef.current = null; };
  }, [pinOpenRef, readOnly, isMap, merged, pinDrawn, persist]);
  // Tidy is async: it must record the open/closed state as of when it lands, not when it started.
  const collapsedRef = useRef(collapsed);
  collapsedRef.current = collapsed;
  const tidy = useCallback(async () => {
    try {
      const { nodes, edges } = visRef.current;
      const boxes = await layOut(nodes, edges);
      const positions: Positions = {};
      for (const id of Object.keys(boxes)) {
        positions[id] = { x: boxes[id].x, y: boxes[id].y, ...(collapsedRef.current.has(id) ? { collapsed: true } : {}) };
      }
      persist(positions, positions);
      if (sigRef.current === sig) setAuto({ sig, boxes });
    } catch (e) {
      onError?.(e instanceof Error ? e.message : String(e));
    }
  }, [persist, sig, layOut, onError]);

  // A focus that is not a visible box (closed away inside another box) dims and fits nothing.
  const focusShown = focus !== null && vis.nodes.some((n) => n.id === focus);
  // Boxes outside the focus (neither it nor inside it) are dimmed.
  const outside = useMemo(() => {
    const out = new Set<string>();
    if (focus === null || !focusShown) return out;
    const parentOf = new Map(vis.nodes.map((n) => [n.id, n.parentId]));
    for (const n of vis.nodes) {
      let cur: string | undefined = n.id;
      const seen = new Set<string>();
      let inside = false;
      while (cur !== undefined && !seen.has(cur)) {
        if (cur === focus) { inside = true; break; }
        seen.add(cur);
        cur = parentOf.get(cur);
      }
      if (!inside) out.add(n.id);
    }
    return out;
  }, [focus, focusShown, vis.nodes]);
  const prevFocus = useRef<string | null>(null);
  const ready = merged !== null;
  useEffect(() => {
    if (!ready || prevFocus.current === focus || (focus !== null && !focusShown)) return;
    prevFocus.current = focus;
    void rf.fitView(focus !== null ? { nodes: [{ id: focus }], padding: 0.15, duration: 300 } : { padding: 0.15, duration: 300 });
  }, [focus, focusShown, ready, rf]);

  const builtNodes = useMemo((): Node<FlowData>[] | null => {
    if (merged === null) return null;
    const byId = new Map(vis.nodes.map((n) => [n.id, n]));
    const outerBoxes = new Set(vis.nodes.flatMap((n) => (n.kind !== 'node' && n.parentId !== undefined ? [n.parentId] : [])));
    return [...vis.nodes]
      .filter((n) => Object.hasOwn(merged, n.id))
      .sort((a, b) => depthOf(a, byId) - depthOf(b, byId))
      .map((n) => {
        const b = merged[n.id];
        const frame = n.kind !== 'node';
        const size = sizeOf(n);
        const isCollapsed = collapsed.has(n.id);
        const canCollapse = !isMap && n.id !== UNPLACED_ID && hasKids.has(n.id);
        const drillable = !isMap && n.id !== UNPLACED_ID && ((n.data.nodeKind !== null && DRILLABLE.has(n.data.nodeKind)) || hasKids.has(n.id));
        // In a branch graph the architecture (layers, modules) is background: a container that cannot be selected or
        // moved and lets clicks through to the arrows drawn behind it (its open/close toggle still works).
        const background = !isMap && n.id.startsWith(ARCH_PREFIX);
        return {
          id: n.id, type: 'card',
          position: { x: b.x, y: b.y },
          ...(n.parentId !== undefined && byId.has(n.parentId) ? { parentId: n.parentId } : {}),
          width: b.width ?? size.width, height: b.height ?? size.height,
          draggable: edit !== undefined && n.id !== UNPLACED_ID && !background,
          ...(background ? { selectable: false, connectable: false } : {}),
          ...(outside.has(n.id) || background ? { className: [outside.has(n.id) ? 'dimmed-out' : '', background ? 'arch-background' : ''].filter(Boolean).join(' ') } : {}),
          data: {
            ...n.data, frame, collapsed: isCollapsed, ...(outerBoxes.has(n.id) && !isCollapsed ? { outerBox: true } : {}),
            ...(isCollapsed ? { hiddenCount: vis.hidden.get(n.id) ?? 0, summary: vis.summary.get(n.id) ?? { classes: 0, changed: 0, steps: [] } } : {}),
            ...(canCollapse ? { onToggleCollapse: () => toggleCollapse(n.id) } : {}),
            ...(drillable ? { onOpen: () => onOpen(n.id) } : {}),
            ...(edit !== undefined && (n.data.isBlock || isMap) ? { onAddChild: () => edit.onAddChild(n.id) } : {}),
            highlighted: highlightedIds?.has(n.id) ?? false,
            ...(diffMarks?.has(n.id) ? { diff: diffMarks.get(n.id) } : {}),
            ...(driftMarks?.has(n.id) ? { drift: driftMarks.get(n.id) } : {}),
          },
        };
      });
  }, [merged, vis, collapsed, hasKids, outside, isMap, toggleCollapse, onOpen, highlightedIds, diffMarks, driftMarks, edit]);

  const selectedId = edit?.selected?.kind === 'node' ? edit.selected.id : null;
  const selectedEdge0 = edit?.selected?.kind === 'edge' ? edit.selected.id : null;
  // Flow navigator: the shown steps in reading order. With editing, the current step is the selected step; in a
  // read-only view it is kept here (and highlighted like a selection).
  const navList = useMemo(() => (model.mode === 'flows' && !isMap ? navSteps(model) : []), [model, isMap]);

  // Readable start: on first draw and when the shown flow or case changes, fit what is shown; when that leaves the
  // cards too small to read, centre on the first step at a readable zoom instead. A focus (drill-in) fits itself.
  const fitKey = `${model.mode === 'flows' ? flow ?? '' : ''}\u0000${model.flowCase ?? ''}`;
  const lastFit = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || focus !== null || isMap || lastFit.current === fitKey) return;
    lastFit.current = fitKey;
    const ids = flow !== null && navList.length > 0 ? [...new Set(navList.flatMap((st) => [st.from, st.to]))] : null;
    const timer = setTimeout(() => {
      const el = canvasEl.current;
      const nodes = ids === null ? rf.getNodes() : ids.flatMap((id) => rf.getNode(id) ?? []);
      if (el === null || nodes.length === 0) return;
      const box = rf.getNodesBounds(nodes);
      const fit = getViewportForBounds(box, el.clientWidth, el.clientHeight, 0.1, 1.2, 0.15);
      if (fit.zoom >= READABLE_ZOOM) { void rf.setViewport(fit, { duration: 300 }); return; }
      const first = navList[0] !== undefined ? rf.getInternalNode(navList[0].from) : undefined;
      if (first !== undefined) {
        const { x, y } = first.internals.positionAbsolute;
        void rf.setCenter(x + (first.measured.width ?? 0) / 2, y + (first.measured.height ?? 0) / 2, { zoom: START_ZOOM, duration: 300 });
      } else {
        // no flow: the top-left of the content
        void rf.setViewport({ x: -box.x * START_ZOOM + 40, y: -box.y * START_ZOOM + 40, zoom: START_ZOOM }, { duration: 300 });
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [ready, focus, isMap, fitKey, flow, navList, rf]);
  const [navLocal, setNavLocal] = useState<string | null>(null);
  const navCurrent = edit !== undefined
    ? (selectedEdge0 !== null && navList.some((x) => x.id === selectedEdge0) ? selectedEdge0 : null)
    : (navLocal !== null && navList.some((x) => x.id === navLocal) ? navLocal : null);
  const selectedEdge = selectedEdge0 ?? (edit === undefined ? navCurrent : null);

  // Change lens: each element's change class, and the ripple of the picked card (the selection, or a click in a
  // read-only view). Lenses only add classes: nothing is re-laid out.
  const [lens, setLens] = useState<Lens>(loadLens);
  const [pick, setPick] = useState<string | null>(null);
  const origin = selectedId ?? (edit === undefined ? pick : null);
  const changes = useMemo(() => (lens === 'changes' && !isMap ? changeClasses(graph) : null), [lens, isMap, graph]);
  const lensCounts = useMemo(() => {
    const c: Record<ChangeClass, number> = { new: 0, touched: 0, removed: 0, context: 0 };
    if (changes === null) return c;
    for (const n of fullModel.nodes) {
      const k = n.kind === 'node' ? changes.get(n.id) : undefined;
      if (k !== undefined) c[k]++;
    }
    return c;
  }, [changes, fullModel]);
  const rippled = useMemo(() => {
    if (changes === null || origin === null || !Object.hasOwn(graph.nodes, origin)) return null;
    const r = rippleOf(graph, origin, 2);
    const drawnIds = new Set(vis.nodes.map((n) => n.id));
    const drawn = new Map<string, number>();
    for (const [id, lvl] of r.levels) {
      const d = toDrawn(id, drawnIds, parentIndex);
      if (d !== null && (drawn.get(d) ?? 9) > lvl) drawn.set(d, lvl);
    }
    const lv = [...r.levels.values()];
    const info: RippleInfo = { name: graph.nodes[origin].name, direct: lv.filter((l) => l === 1).length, indirect: lv.filter((l) => l === 2).length };
    return { drawn, edges: r.edges, info };
  }, [changes, origin, graph, vis.nodes, parentIndex]);
  // Story mode: only the current step's two cards (with their boxes) and its arrow stay at full strength.
  const [story, setStory] = useState(false);
  const storyScene = useMemo(() => {
    if (!story || navCurrent === null) return null;
    const drawn = vis.edges.find((e) => e.id === navCurrent || (e.memberIds ?? []).includes(navCurrent));
    if (drawn === undefined) return null;
    const parentOf = new Map(vis.nodes.map((n) => [n.id, n.parentId]));
    return { edge: drawn.id, ends: new Set([drawn.from, drawn.to]), boxes: withAncestors([drawn.from, drawn.to], parentOf) };
  }, [story, navCurrent, vis]);
  // Neighbourhood focus: the picked card, what it connects to within 1 or 2 hops over the drawn lines, and their
  // boxes stay; everything else steps back. F toggles it on the picked card, Esc leaves.
  const [nbr, setNbr] = useState<{ id: string; hops: number } | null>(null);
  const nbrKept = useMemo(() => {
    if (nbr === null || !vis.nodes.some((n) => n.id === nbr.id)) return null;
    const near = neighbourhood(vis.edges.filter((e) => e.variant !== undefined || model.mode === 'relations'), nbr.id, nbr.hops);
    const parentOf = new Map(vis.nodes.map((n) => [n.id, n.parentId]));
    return { near, boxes: withAncestors(near, parentOf) };
  }, [nbr, vis, model.mode]);
  const pickedCard = origin !== null && vis.nodes.some((n) => n.id === origin && n.kind === 'node') ? origin : null;
  const startFocus = useCallback((id: string, hops = 1) => { setNbr({ id, hops }); }, []);
  useEffect(() => {
    if (nbrKept === null) return;
    void rf.fitView({ nodes: [...nbrKept.near].map((id) => ({ id })), padding: 0.25, duration: 400, maxZoom: 1.2 });
  }, [nbrKept, rf]);
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.altKey || ev.ctrlKey || ev.metaKey || isTyping(ev.target)) return;
      if (ev.key === 'Escape' && nbr !== null) setNbr(null);
      else if ((ev.key === 'f' || ev.key === 'F') && !isMap) {
        if (nbr !== null) setNbr(null); else if (pickedCard !== null) startFocus(pickedCard);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nbr, pickedCard, isMap, startFocus]);
  const clearRipple = useCallback(() => { if (edit !== undefined) edit.onSelect(null); else setPick(null); }, [edit]);
  const builtEdges = useMemo(() => (merged === null ? null : (() => {
    const drawn = vis.edges.filter((x) => x.variant !== undefined);
    const offsets = pairOffsets(drawn);
    const slots = pairIndexes(drawn);
    const { rects, parentOf } = layoutGeometry(vis.nodes, merged, sizeOf);
    const lanes = assignLanes(drawn, rects, parentOf);
    const ports = assignPorts(drawn, rects, parentOf);
    const routes = routeSteps(drawn, vis.nodes, rects);
    const labelT = labelPlacement(drawn, rects, parentOf, vis.nodes, collapsed, lanes, ports, offsets, slots, routes);
    return vis.edges.map((e) => {
    const extra = [edgeMarkClasses(e, diffMarks, highlightedIds), edgeFocusClass(e, outside)].filter(Boolean).join(' ');
    const fe = toFlowEdge(e, extra, offsets.get(e.id) ?? 0, lanes.get(e.id), slots.get(e.id) ?? 0, ports.get(e.id));
    const t = labelT.get(e.id);
    const route = routes.get(e.id);
    const data = {
      ...fe.data,
      ...(t !== undefined ? { labelT: t } : {}),
      ...(route !== undefined ? { route, routeEnds: [rects.get(e.from)!, rects.get(e.to)!] } : {}),
    };
    return t !== undefined || route !== undefined ? { ...fe, data } : fe;
    });
  })()), [merged, vis.edges, vis.nodes, collapsed, diffMarks, highlightedIds, outside]);

  // While a new auto-layout is computing, keep showing the previous frame of this view instead of unmounting the
  // canvas (which would reset the viewport).
  const last = useRef<{ key: string; nodes: Node<FlowData>[]; edges: ReturnType<typeof toFlowEdge>[] }>({ key, nodes: [], edges: [] });
  if (builtNodes !== null && builtEdges !== null) last.current = { key, nodes: builtNodes, edges: builtEdges };
  else if (last.current.key !== key) last.current = { key, nodes: [], edges: [] };
  const { nodes: builtFlowNodes, edges: routedEdges } = last.current;
  // Selection pass over the routed arrows (a click does not re-route): the steps touching the selected box turn
  // green (arrowhead too); its helper lines come forward and the others fade. Helper focus only applies when the
  // selection is the end of a drawn helper line (an open box or a class with no helpers fades nothing).
  const helperFocus = vis.edges.some((e) => e.variant === 'helper' && (e.from === selectedId || e.to === selectedId)) ? selectedId : null;
  const flowEdges = useMemo(() => {
    const byId = new Map(vis.edges.map((e) => [e.id, e]));
    return routedEdges.map((r) => {
      const e = byId.get(r.id);
      if (e === undefined) return withLabelClass(r, '');
      const green = [stepFocusClass(e, selectedId), edgeSelectedClass(e, selectedEdge)].filter(Boolean).join(' ');
      const cls = [green, helperFocusClass(e, helperFocus), edgeLensClasses(e, changes, rippled?.edges ?? null),
        storyScene === null ? '' : e.id === storyScene.edge ? 'story-on' : 'story-off',
        nbrKept === null ? '' : nbrKept.near.has(e.from) && nbrKept.near.has(e.to) ? '' : 'nbr-off'].filter(Boolean).join(' ');
      if (cls === '') return withLabelClass(r, '');
      return {
        ...withLabelClass(r, cls),
        className: [r.className, cls].filter(Boolean).join(' '),
        ...(green !== '' && typeof r.markerEnd === 'object' ? { markerEnd: { ...r.markerEnd, color: STEP_FOCUS } } : {}),
      };
    });
  }, [routedEdges, vis.edges, selectedId, selectedEdge, helperFocus, changes, rippled, storyScene, nbrKept]);
  // Obstacle ids per arrow, derived once per drawn node structure (not per drag frame) and shared by floating edges.
  const obstacles = useMemo(() => obstacleIndex(new Map(builtFlowNodes.map((n) => [n.id, n.parentId]))), [builtFlowNodes]);

  // Controlled React Flow: live drag positions are kept here until the persisted layout (or a reload) replaces them.
  const [dragPos, setDragPos] = useState<Record<string, { x: number; y: number }>>({});
  useEffect(() => { setDragPos({}); }, [builtFlowNodes]);
  const flowNodes = useMemo<Node<FlowData>[]>(
    () => builtFlowNodes.map((n) => ({
      ...n,
      ...(Object.hasOwn(dragPos, n.id) ? { position: dragPos[n.id] } : {}),
      ...withClass(n.className, [
        nodeLensClasses(n.id, n.data.frame === true, changes, rippled?.drawn ?? null),
        storyScene === null ? '' : storyScene.ends.has(n.id) ? 'story-on' : storyScene.boxes.has(n.id) ? '' : 'story-off',
        nbrKept === null ? '' : n.id === nbr?.id ? 'nbr-origin' : nbrKept.boxes.has(n.id) ? '' : 'nbr-off',
      ].filter(Boolean).join(' ')),
      selected: n.id === selectedId,
    })),
    [builtFlowNodes, dragPos, selectedId, changes, rippled, storyScene, nbrKept, nbr],
  );
  const onNodesChange = useCallback<OnNodesChange<Node<FlowData>>>((changes) => {
    const moves = changes.getByType('position').filter((c) => c.position !== undefined);
    if (moves.length === 0) return;
    setDragPos((p) => {
      const next = { ...p };
      for (const m of moves) next[m.id] = m.position!;
      return next;
    });
  }, []);

  const onNodeDragStop = useCallback(async (_: unknown, node: Node) => {
    if (edit === undefined || node.id === UNPLACED_ID) return;
    const id = node.id;
    // Pin every drawn node that has no saved position yet, so the drop moves only the dragged node.
    const save = (pos: { x: number; y: number }) => {
      const positions = dragPositions(merged ?? {}, saved, collapsed, id, pos);
      persist(positions, positions);
    };
    const current = Object.hasOwn(graph.nodes, id) ? graph.nodes[id].parentId : null;
    const target = Object.hasOwn(graph.nodes, id)
      ? reparentTarget(id, rf.getIntersectingNodes(node).map((n) => n.id), visRef.current.nodes, current, isMap)
      : null;
    if (target === null) {
      save(node.position);
      return;
    }
    const abs = rf.getInternalNode(id)?.internals.positionAbsolute ?? node.position;
    const parentAbs = rf.getInternalNode(target)?.internals.positionAbsolute ?? { x: 0, y: 0 };
    const rel = { x: Math.round(abs.x - parentAbs.x), y: Math.round(abs.y - parentAbs.y) };
    const ok = await edit.onReparent(id, target);
    if (ok) {
      save(rel);
    } else {
      setDragPos((p) => { const { [id]: _drop, ...rest } = p; return rest; });
    }
  }, [edit, graph.nodes, rf, collapsed, persist, isMap, merged, saved]);

  const onConnect = useCallback((c: Connection) => {
    if (edit === undefined || c.source === c.target || c.source === UNPLACED_ID || c.target === UNPLACED_ID) return;
    edit.onConnect(c.source, c.target);
  }, [edit]);
  const onNodeClick = useCallback((_: unknown, n: Node) => {
    setPick(Object.hasOwn(graph.nodes, n.id) ? n.id : null);
    edit?.onSelect(Object.hasOwn(graph.nodes, n.id) ? { kind: 'node', id: n.id } : null);
  }, [edit, graph.nodes]);
  const onEdgeClick = useCallback((_: unknown, e: Edge) => {
    // A merged arrow or dotted helper line selects the graph edge it stands for.
    const drawn = vis.edges.find((x) => x.id === e.id);
    const id = drawn !== undefined ? selectableEdgeId(drawn, new Set(Object.keys(graph.edges))) : Object.hasOwn(graph.edges, e.id) ? e.id : null;
    edit?.onSelect(id !== null ? { kind: 'edge', id } : null);
  }, [edit, graph.edges, vis.edges]);
  const onLabelClick = useCallback((id: string) => { onEdgeClick(null, { id } as Edge); }, [onEdgeClick]);
  const onNodeContextMenu = useCallback((ev: React.MouseEvent, n: Node) => {
    if (edit === undefined) return;
    ev.preventDefault();
    const cn = visRef.current.nodes.find((x) => x.id === n.id);
    edit.onAddAt(cn !== undefined && n.id !== UNPLACED_ID && (cn.kind === 'frame' || cn.data.isBlock || isMap) ? n.id : undefined);
  }, [edit, isMap]);
  const onPaneContextMenu = useCallback((ev: MouseEvent | React.MouseEvent) => {
    if (edit === undefined) return;
    ev.preventDefault();
    edit.onAddAt(undefined);
  }, [edit]);

  /** Go to a step: select it (or remember it, read-only) and centre the view on both of its drawn ends. */
  const goToStep = useCallback((id: string) => {
    if (edit !== undefined) edit.onSelect({ kind: 'edge', id }); else setNavLocal(id);
    const drawn = vis.edges.find((e) => e.id === id || (e.memberIds ?? []).includes(id));
    if (drawn !== undefined) {
      void rf.fitView({ nodes: [{ id: drawn.from }, { id: drawn.to }], padding: 0.35, duration: 400, maxZoom: 1.1 });
    }
  }, [edit, vis.edges, rf]);

  return (
    <div className="graph-canvas" ref={canvasEl}>
      <div className="canvas-top">
      {changes !== null && <LensBar counts={lensCounts} ripple={rippled?.info ?? null} onClearRipple={clearRipple} />}
      <div className="canvas-tools">
        {!isMap && (
          <Legend
            model={fullModel} hidden={hidden} onToggle={toggleHidden}
            emptyArch={{ shown: showEmptyArch, count: fullModel.emptyArch ?? 0, onToggle: toggleEmptyArch }}
          />
        )}
        {model.mode === 'flows' && !isMap && (
          <label className="canvas-flow">Flow{' '}
            <select
              value={flow !== null && model.flows.includes(flow) ? flow : ''}
              title="Show every flow or only one."
              onChange={(ev) => onFlow?.(ev.target.value === '' ? null : ev.target.value)}
            >
              <option value="">All flows</option>
              {model.flows.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
          </label>
        )}
        {model.mode === 'flows' && !isMap && model.cases !== undefined && (
          <label className="canvas-flow">Case{' '}
            <select
              value={model.flowCase ?? ''}
              title={model.cases.find((c) => c.id === model.flowCase)?.name
                ?? 'Show every case of this flow, or one path from its start to an end, numbered 1, 2, 3…'}
              onChange={(ev) => onFlowCase?.(ev.target.value === '' ? null : ev.target.value)}
            >
              <option value="">All cases</option>
              {model.cases.map((c, i) => <option key={c.id} value={c.id} title={c.name}>{caseLabel(c.name, i)}</option>)}
            </select>
          </label>
        )}
        {model.mode === 'flows' && !isMap && !readOnly && flow !== null && model.flows.includes(flow) && (
          <>
            {onRenameFlow !== undefined && <button type="button" onClick={() => onRenameFlow(flow)}>Rename flow</button>}
            {onDeleteFlow !== undefined && <button type="button" className="danger" onClick={() => onDeleteFlow(flow)}>Delete flow</button>}
          </>
        )}
        {!isMap && nbrKept !== null && nbr !== null && (
          <span className="canvas-focus">
            <select
              value={nbr.hops} aria-label="Focus reach" title="How far from the card to keep"
              onChange={(ev) => setNbr({ id: nbr.id, hops: Number(ev.target.value) })}
            >
              <option value={1}>1 step</option>
              <option value={2}>2 steps</option>
            </select>
            <button type="button" className="primary" onClick={() => setNbr(null)} title="Show everything again (Esc)">Exit focus</button>
          </span>
        )}
        {!isMap && nbrKept === null && pickedCard !== null && (
          <button type="button" onClick={() => startFocus(pickedCard)} title="Keep only this card and what it connects to (F)">Focus</button>
        )}
        {!isMap && (
          <label className="canvas-lens">Lens{' '}
            <select
              value={lens}
              title="Changes: colour what this branch adds, touches and removes; pick a card to see what its change reaches."
              onChange={(ev) => { const v = ev.target.value as Lens; saveLens(v); setLens(v); }}
            >
              <option value="plain">Plain</option>
              <option value="changes">Changes</option>
            </select>
          </label>
        )}
        <label className="canvas-spacing">Spacing{' '}
        <select
          value={spacing}
          title="Space between boxes. Boxes you placed keep their spot; Tidy re-spaces them."
          onChange={(ev) => { const v = ev.target.value as Spacing; saveSpacing(v); setSpacing(v); }}
        >
          <option value="compact">Compact</option>
          <option value="normal">Normal</option>
          <option value="roomy">Roomy</option>
        </select>
        </label>
        {!readOnly && <button type="button" onClick={() => { void tidy(); }}>Tidy</button>}
      </div>
      </div>
      <FloatingGeometry.Provider value={obstacles}>
      <EdgeLabelClick.Provider value={onLabelClick}>
      <ReactFlow
        key={key} nodes={flowNodes} edges={flowEdges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
        nodesDraggable={edit !== undefined} nodesConnectable={edit !== undefined}
        deleteKeyCode={null} zoomOnDoubleClick={false} fitView minZoom={0.1}
        onNodesChange={onNodesChange}
        onNodeDragStop={(e, n) => { void onNodeDragStop(e, n); }}
        onConnect={onConnect} onNodeClick={onNodeClick} onEdgeClick={onEdgeClick}
        onPaneClick={() => { setPick(null); edit?.onSelect(null); }}
        onNodeContextMenu={onNodeContextMenu} onPaneContextMenu={onPaneContextMenu}
      >
        <Background />
        <Controls showInteractive={false} />
        <ZoomLevelSync target={canvasEl} />
      </ReactFlow>
      </EdgeLabelClick.Provider>
      </FloatingGeometry.Provider>
      {navList.length > 0 && <FlowNavigator steps={navList} current={navCurrent} onGo={goToStep} story={story} onStory={setStory} />}
    </div>
  );
}

export function Canvas(props: CanvasProps) {
  return <ReactFlowProvider><CanvasInner {...props} /></ReactFlowProvider>;
}
