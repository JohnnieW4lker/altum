import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background, Controls, Handle, Position, ReactFlow, ReactFlowProvider,
  type Node, type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { ArchitectureMap, BranchGraph, Violation } from '@altum/core';
import { api, type Positions } from '../../api';
import { UNPLACED_ID, classView, systemView, type CanvasNode } from '../../model/canvas';
import { autoLayout, collapsedIds, mergeLayout, type Box, type SavedLayout } from '../../model/layout';
import { NodeCard, type NodeCardData } from '../../ui/NodeCard';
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

export interface CanvasProps {
  graph: BranchGraph; map: ArchitectureMap; violations: Violation[];
  view: ViewName; scope: string | null;
  onOpen: (id: string) => void;
  /** Node ids to render with the `highlighted` class (changes drawer, Task 8). */
  highlightedIds?: ReadonlySet<string>;
  onError?: (message: string) => void;
}

function CanvasInner({ graph, map, violations, view, scope, onOpen, highlightedIds, onError }: CanvasProps) {
  const key = viewKey(view, scope);
  const [overrides, setOverrides] = useState<Record<string, SavedLayout>>({});
  // A fresh fetch carries the persisted layout, so local optimistic entries are obsolete.
  useEffect(() => { setOverrides({}); }, [graph.layout]);

  const saved: SavedLayout = useMemo(
    () => ({ ...(Object.hasOwn(graph.layout, key) ? graph.layout[key] : {}), ...(overrides[key] ?? {}) }),
    [graph.layout, overrides, key],
  );
  const collapsed = useMemo(() => (view === 'class' ? collapsedIds(saved) : new Set<string>()), [view, saved]);

  const model = useMemo(
    () => (view === 'system' ? systemView(graph, map, violations) : classView(graph, map, violations, scope)),
    [graph, map, violations, view, scope],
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
    api.layout('graph', graph.id, key, positions).catch((e: unknown) => onError?.(e instanceof Error ? e.message : String(e)));
  }, [graph.id, key, onError]);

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
        const canCollapse = view === 'class' && n.id !== UNPLACED_ID && (frame || isCollapsed);
        const drillable = n.id !== UNPLACED_ID && n.data.nodeKind !== null && DRILLABLE.has(n.data.nodeKind);
        return {
          id: n.id, type: 'card',
          position: { x: b.x, y: b.y },
          ...(n.parentId !== undefined && byId.has(n.parentId) ? { parentId: n.parentId } : {}),
          width: b.width ?? size.width, height: b.height ?? size.height,
          draggable: false, // dragging + persisting positions arrives with editing (Task 7)
          data: {
            ...n.data, frame, collapsed: isCollapsed,
            ...(isCollapsed ? { hiddenCount: vis.hidden.get(n.id) ?? 0 } : {}),
            ...(canCollapse ? { onToggleCollapse: () => toggleCollapse(n.id) } : {}),
            ...(drillable ? { onOpen: () => onOpen(n.id) } : {}),
            highlighted: highlightedIds?.has(n.id) ?? false,
          },
        };
      });
  }, [merged, vis, collapsed, view, toggleCollapse, onOpen, highlightedIds]);

  const builtEdges = useMemo(() => (merged === null ? null : vis.edges.map(toFlowEdge)), [merged, vis.edges]);

  // While a new auto-layout is computing, keep showing the previous frame of this view instead of unmounting the
  // canvas (which would reset the viewport).
  const last = useRef<{ key: string; nodes: Node<FlowData>[]; edges: ReturnType<typeof toFlowEdge>[] }>({ key, nodes: [], edges: [] });
  if (builtNodes !== null && builtEdges !== null) last.current = { key, nodes: builtNodes, edges: builtEdges };
  else if (last.current.key !== key) last.current = { key, nodes: [], edges: [] };
  const { nodes: flowNodes, edges: flowEdges } = last.current;

  return (
    <div className="graph-canvas">
      <div className="canvas-tools">
        <button type="button" onClick={() => { void tidy(); }}>Tidy</button>
      </div>
      <ReactFlow
        key={key} nodes={flowNodes} edges={flowEdges} nodeTypes={nodeTypes}
        nodesDraggable={false} nodesConnectable={false}
        zoomOnDoubleClick={false} fitView minZoom={0.1}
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
