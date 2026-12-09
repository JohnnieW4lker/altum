import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background, Controls, Handle, Position, ReactFlow, ReactFlowProvider, useReactFlow,
  type Connection, type Edge, type Node, type NodeProps, type OnNodesChange,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { ArchitectureMap, Doc, Violation } from '@altum/core';
import { api, type Positions } from '../../api';
import { UNPLACED_ID, classView, mapView, systemView, type CanvasNode } from '../../model/canvas';
import { autoLayout, collapsedIds, dragPositions, mergeLayout, type Box, type SavedLayout } from '../../model/layout';
import type { DiffMark } from '../../model/diff';
import { NodeCard, type NodeCardData } from '../../ui/NodeCard';
import { reparentTarget } from './edit';
import { collapseModel, toFlowEdge, viewKey, type ViewName } from './flow';

const LEAF = { width: 200, height: 72 };
const FRAME = { width: 220, height: 120 };
const DRILLABLE = new Set(['block', 'module', 'layer', 'container', 'system']);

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

const sizeOf = (n: CanvasNode) => (n.kind === 'node' ? LEAF : FRAME);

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
  /** A branch graph (system / class views) or, for the architecture screen, the map itself (nested boxes). */
  graph: Doc; map: ArchitectureMap; violations: Violation[];
  view: ViewName; scope: string | null;
  /** Architecture map only: map id → branches whose active graphs touch it. */
  touchedBy?: Record<string, string[]>;
  onOpen: (id: string) => void;
  /** Node ids to render with the `highlighted` class (changes drawer, Task 8). */
  highlightedIds?: ReadonlySet<string>;
  /** Diff mode: element id → how it differs from the viewed revision. */
  diffMarks?: ReadonlyMap<string, DiffMark>;
  /** Historical / diff view: no layout writes (collapse, Tidy) and no editing. */
  readOnly?: boolean;
  onError?: (message: string) => void;
  edit?: CanvasEdit;
}

function CanvasInner({ graph, map, violations, view, scope, touchedBy, onOpen, highlightedIds, diffMarks, readOnly = false, onError, edit }: CanvasProps) {
  const rf = useReactFlow();
  const isMap = graph.type === 'architecture';
  const key = isMap ? 'architecture' : viewKey(view, scope);
  const [overrides, setOverrides] = useState<Record<string, SavedLayout>>({});
  // A fresh fetch carries the persisted layout, so local optimistic entries are obsolete.
  useEffect(() => { setOverrides({}); }, [graph.layout]);

  const saved: SavedLayout = useMemo(
    () => ({ ...(Object.hasOwn(graph.layout, key) ? graph.layout[key] : {}), ...(overrides[key] ?? {}) }),
    [graph.layout, overrides, key],
  );
  const collapsed = useMemo(() => (view === 'class' ? collapsedIds(saved) : new Set<string>()), [view, saved]);

  const model = useMemo(
    () => {
      if (graph.type === 'architecture') return mapView(graph, touchedBy ?? {});
      return view === 'system' ? systemView(graph, map, violations) : classView(graph, map, violations, scope);
    },
    [graph, map, violations, view, scope, touchedBy],
  );
  const vis = useMemo(() => collapseModel(model, collapsed), [model, collapsed]);

  const sig = useMemo(
    () => JSON.stringify([key, vis.nodes.map((n) => [n.id, n.parentId, n.kind]), vis.edges.map((e) => [e.from, e.to])]),
    [key, vis],
  );
  const visRef = useRef(vis);
  visRef.current = vis;
  const sigRef = useRef(sig);
  sigRef.current = sig;
  const [auto, setAuto] = useState<{ sig: string; boxes: Record<string, Box> } | null>(null);
  useEffect(() => {
    let live = true;
    const { nodes, edges } = visRef.current;
    autoLayout(nodes, edges, sizeOf).then(
      (boxes) => { if (live) setAuto({ sig, boxes }); },
      (e: unknown) => { if (live) onError?.(e instanceof Error ? e.message : String(e)); },
    );
    return () => { live = false; };
  }, [sig, onError]);

  const merged = useMemo(
    () => (auto !== null && auto.sig === sig ? mergeLayout(auto.boxes, saved, vis.nodes) : null),
    [auto, sig, saved, vis.nodes],
  );

  const persist = useCallback((positions: Positions, local: SavedLayout) => {
    setOverrides((o) => ({ ...o, [key]: { ...(o[key] ?? {}), ...local } }));
    api.layout(graph.type, graph.id, key, positions).catch((e: unknown) => onError?.(e instanceof Error ? e.message : String(e)));
  }, [graph.type, graph.id, key, onError]);

  const toggleCollapse = useCallback((id: string) => {
    const box = merged?.[id];
    const pos = { x: box?.x ?? 0, y: box?.y ?? 0 };
    const entry = collapsed.has(id) ? pos : { ...pos, collapsed: true };
    persist({ [id]: entry }, { [id]: entry });
  }, [merged, collapsed, persist]);

  const tidy = useCallback(async () => {
    try {
      const { nodes, edges } = visRef.current;
      const boxes = await autoLayout(nodes, edges, sizeOf);
      const positions: Positions = {};
      for (const id of Object.keys(boxes)) {
        positions[id] = { x: boxes[id].x, y: boxes[id].y, ...(collapsed.has(id) ? { collapsed: true } : {}) };
      }
      persist(positions, positions);
      if (sigRef.current === sig) setAuto({ sig, boxes });
    } catch (e) {
      onError?.(e instanceof Error ? e.message : String(e));
    }
  }, [collapsed, persist, sig, onError]);

  const builtNodes = useMemo((): Node<FlowData>[] | null => {
    if (merged === null) return null;
    const byId = new Map(vis.nodes.map((n) => [n.id, n]));
    return [...vis.nodes]
      .filter((n) => Object.hasOwn(merged, n.id))
      .sort((a, b) => depthOf(a, byId) - depthOf(b, byId))
      .map((n) => {
        const b = merged[n.id];
        const frame = n.kind !== 'node';
        const size = sizeOf(n);
        const isCollapsed = collapsed.has(n.id);
        const canCollapse = !readOnly && !isMap && view === 'class' && n.id !== UNPLACED_ID && (frame || isCollapsed);
        const drillable = !isMap && n.id !== UNPLACED_ID && n.data.nodeKind !== null && DRILLABLE.has(n.data.nodeKind);
        return {
          id: n.id, type: 'card',
          position: { x: b.x, y: b.y },
          ...(n.parentId !== undefined && byId.has(n.parentId) ? { parentId: n.parentId } : {}),
          width: b.width ?? size.width, height: b.height ?? size.height,
          draggable: edit !== undefined && n.id !== UNPLACED_ID,
          data: {
            ...n.data, frame, collapsed: isCollapsed,
            ...(isCollapsed ? { hiddenCount: vis.hidden.get(n.id) ?? 0 } : {}),
            ...(canCollapse ? { onToggleCollapse: () => toggleCollapse(n.id) } : {}),
            ...(drillable ? { onOpen: () => onOpen(n.id) } : {}),
            ...(edit !== undefined && (n.data.isBlock || isMap) ? { onAddChild: () => edit.onAddChild(n.id) } : {}),
            highlighted: highlightedIds?.has(n.id) ?? false,
            ...(diffMarks?.has(n.id) ? { diff: diffMarks.get(n.id) } : {}),
          },
        };
      });
  }, [merged, vis, collapsed, view, readOnly, isMap, toggleCollapse, onOpen, highlightedIds, diffMarks, edit]);

  const builtEdges = useMemo(() => (merged === null ? null : vis.edges.map((e) => {
    const mark = diffMarks?.get(e.id);
    const extra = [mark !== undefined ? `edge-diff-${mark}` : '', highlightedIds?.has(e.id) ? 'edge-highlighted' : ''].filter(Boolean).join(' ');
    return toFlowEdge(e, extra);
  })), [merged, vis.edges, diffMarks, highlightedIds]);

  // While a new auto-layout is computing, keep showing the previous frame of this view instead of unmounting the
  // canvas (which would reset the viewport).
  const last = useRef<{ key: string; nodes: Node<FlowData>[]; edges: ReturnType<typeof toFlowEdge>[] }>({ key, nodes: [], edges: [] });
  if (builtNodes !== null && builtEdges !== null) last.current = { key, nodes: builtNodes, edges: builtEdges };
  else if (last.current.key !== key) last.current = { key, nodes: [], edges: [] };
  const { nodes: builtFlowNodes, edges: flowEdges } = last.current;

  // Controlled React Flow: live drag positions are kept here until the persisted layout (or a reload) replaces them.
  const [dragPos, setDragPos] = useState<Record<string, { x: number; y: number }>>({});
  useEffect(() => { setDragPos({}); }, [builtFlowNodes]);
  const selectedId = edit?.selected?.kind === 'node' ? edit.selected.id : null;
  const flowNodes = useMemo<Node<FlowData>[]>(
    () => builtFlowNodes.map((n) => ({
      ...n,
      ...(Object.hasOwn(dragPos, n.id) ? { position: dragPos[n.id] } : {}),
      selected: n.id === selectedId,
    })),
    [builtFlowNodes, dragPos, selectedId],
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
    edit?.onSelect(Object.hasOwn(graph.nodes, n.id) ? { kind: 'node', id: n.id } : null);
  }, [edit, graph.nodes]);
  const onEdgeClick = useCallback((_: unknown, e: Edge) => {
    edit?.onSelect(Object.hasOwn(graph.edges, e.id) ? { kind: 'edge', id: e.id } : null);
  }, [edit, graph.edges]);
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

  return (
    <div className="graph-canvas">
      <div className="canvas-tools">
        {!readOnly && <button type="button" onClick={() => { void tidy(); }}>Tidy</button>}
      </div>
      <ReactFlow
        key={key} nodes={flowNodes} edges={flowEdges} nodeTypes={nodeTypes}
        nodesDraggable={edit !== undefined} nodesConnectable={edit !== undefined}
        deleteKeyCode={null} zoomOnDoubleClick={false} fitView minZoom={0.1}
        onNodesChange={onNodesChange}
        onNodeDragStop={(e, n) => { void onNodeDragStop(e, n); }}
        onConnect={onConnect} onNodeClick={onNodeClick} onEdgeClick={onEdgeClick}
        onPaneClick={() => edit?.onSelect(null)}
        onNodeContextMenu={onNodeContextMenu} onPaneContextMenu={onPaneContextMenu}
      >
        <Background />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}

export function Canvas(props: CanvasProps) {
  return <ReactFlowProvider><CanvasInner {...props} /></ReactFlowProvider>;
}
