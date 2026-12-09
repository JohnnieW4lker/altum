import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { SYSTEM_KINDS, type ArchitectureMap, type BranchGraph, type ChangeRecord } from '@altum/core';
import { api } from '../api';
import { subscribe, useOnline } from '../live';
import { touchedBy as computeTouchedBy } from '../model/canvas';
import { mapPrompt } from '../model/prompts';
import { Empty } from '../ui/Empty';
import { Toast } from '../ui/Toast';
import { AddNodeMenu } from './graph/AddNodeMenu';
import { Canvas } from './graph/Canvas';
import { ChangesDrawer } from './graph/ChangesDrawer';
import { DeleteDialog } from './graph/DeleteDialog';
import { deletePlan } from './graph/edit';
import { EdgeKindPicker } from './graph/EdgeKindPicker';
import { HistoryDrawer } from './graph/HistoryDrawer';
import { SidePanel } from './graph/SidePanel';
import { useDocEditor } from './graph/useDocEditor';
import { StylePanel } from './architecture/StylePanel';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface MapBundle {
  map: ArchitectureMap;
  /** Full graphs of the project's active branches (for "touched by"). */
  graphs: BranchGraph[];
  /** History after `map.seen.user` by actors other than the user. */
  unseen: ChangeRecord[];
}

const GRAPH_REFETCH_DEBOUNCE_MS = 300;

export interface MapDoc { data: MapBundle | null; error: string | null; reload: () => Promise<void> }

/**
 * Loads the project's map with its unseen changes and the active graphs, and keeps it fresh: refetches on a newer
 * `doc.changed` for the map, on any graph change in the project (touched-by), on `doc.layout` for the map, and after a reconnect.
 */
export function useMapDoc(pid: string): MapDoc {
  const [data, setData] = useState<MapBundle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loaded = useRef<MapBundle | null>(null);
  const latest = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const load = useCallback(async () => {
    const id = ++latest.current;
    const current = () => mounted.current && latest.current === id;
    try {
      const map = await api.map(pid);
      const [unseenAll, graphs] = await Promise.all([
        api.history('architecture', pid, map.seen.user ?? 0),
        // Touched-by is a convenience: a failing project/graph fetch must not hide the map.
        api.projects().then(
          (ps): Promise<(BranchGraph | null)[]> => Promise.all(
            (ps.find((p) => p.id === pid)?.graphs ?? []).filter((g) => g.state === 'active')
              .map((g) => api.graph(g.id).then((b) => b.graph, () => null)),
          ),
          (): (BranchGraph | null)[] => [],
        ),
      ]);
      if (!current()) return;
      const bundle: MapBundle = {
        map,
        graphs: graphs.filter((g): g is BranchGraph => g !== null),
        unseen: unseenAll.filter((r) => r.actor !== 'user'),
      };
      loaded.current = bundle;
      setData(bundle);
      setError(null);
    } catch (e) {
      if (!current()) return;
      setError(message(e));
    }
  }, [pid]);

  useEffect(() => {
    loaded.current = null;
    setData(null);
    setError(null);
    void load();
    return () => { latest.current++; };
  }, [load]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = subscribe((e) => {
      const cur = loaded.current;
      if (e.type === 'reconnected') void load();
      else if (e.type === 'doc.changed') {
        if (e.docType === 'architecture' && e.docId === pid) {
          if (cur === null || e.revision > cur.map.revision) void load();
        } else if (e.docType === 'graph' && e.projectId === pid) {
          // graph events are frequent and each reload refetches everything: coalesce them
          if (timer !== null) clearTimeout(timer);
          timer = setTimeout(() => { timer = null; void load(); }, GRAPH_REFETCH_DEBOUNCE_MS);
        }
      } else if (e.type === 'doc.layout' && e.docType === 'architecture' && e.docId === pid) void load();
    });
    return () => { off(); if (timer !== null) clearTimeout(timer); };
  }, [pid, load]);

  return { data, error, reload: load };
}

function ErrorState({ text }: { text: string }) {
  return (
    <main className="graph-error">
      <p className="error" role="alert">{text}</p>
      <Link to="/">Back to chats</Link>
    </main>
  );
}

function MapScreenBody({ pid, data, error, reload }: { pid: string; data: MapBundle; error: string | null; reload: () => Promise<void> }) {
  const online = useOnline();
  const { map, graphs, unseen } = data;
  const ed = useDocEditor({ target: { docType: 'architecture', id: pid }, doc: map, unseen, reload, defaultParent: null });
  const {
    toast, closeToast, onError, drawer, openDrawer, drawerRef, setPast, viewing, highlights, changeCount, marks,
    selected, setSelected, picker, setPicker, adding, setAdding, deleting, setDeleting, requestDelete, edit,
    submitAdd, submitEdge, submitDelete, applyOps,
  } = ed;
  const shown = ed.shownDoc ?? map;
  const touched = useMemo(() => computeTouchedBy(map, graphs), [map, graphs]);
  const label = map.style?.label;

  return (
    <div className="graph-screen architecture-screen">
      <header className="graph-header">
        <div className="graph-header-main">
          <h1>Architecture</h1>
          {label !== undefined && label !== '' && <span className="graph-base">{label}</span>}
          <span className="graph-rev">rev {map.revision}</span>
          <span className={`live-indicator ${online ? 'live' : 'offline'}`}>{online ? 'live' : 'offline'}</span>
          {changeCount > 0 && (
            <button type="button" className="changes-badge" onClick={() => openDrawer('changes')}>
              {changeCount} {changeCount === 1 ? 'change' : 'changes'}
            </button>
          )}
          <button type="button" onClick={() => openDrawer('history')}>History</button>
        </div>
      </header>
      {error !== null && <p className="error">Refresh failed: {error}</p>}
      <div className="graph-toolbar">
        <Link to="/" className="back-link">Chats</Link>
        {!viewing && <button type="button" onClick={() => setAdding({ parentId: null })}>Add element</button>}
      </div>
      <StylePanel projectId={pid} style={map.style} readOnly={viewing} onSaved={() => { void reload(); }} />
      <div className="graph-body">
        {Object.keys(shown.nodes).length === 0 ? (
          viewing
            ? <Empty message="This revision has no elements." />
            : <Empty message="No architecture map yet." prompt={mapPrompt()} />
        ) : (
          <Canvas
            graph={shown} map={shown} violations={[]} view="system" scope={null} touchedBy={touched}
            onOpen={() => {}} onError={onError}
            {...(viewing ? { readOnly: true, ...(marks !== undefined ? { diffMarks: marks } : {}) } : { edit, highlightedIds: highlights })}
          />
        )}
        {drawer === 'changes' && (
          <ChangesDrawer
            docType="architecture" id={pid} revision={map.revision} unseen={unseen} doc={map}
            onSelect={(id, target) => {
              if (target === 'node' ? Object.hasOwn(map.nodes, id) : Object.hasOwn(map.edges, id)) setSelected({ kind: target, id });
            }}
            onSeen={() => { openDrawer(null); void reload(); }}
            onClose={() => openDrawer(null)}
          />
        )}
        {drawer === 'history' && (
          <HistoryDrawer
            docType="architecture" id={pid} current={map}
            onView={(v) => { if (drawerRef.current === 'history') setPast(v); }} onClose={() => openDrawer(null)}
          />
        )}
        {!viewing && selected !== null && selected.kind === 'node' && Object.hasOwn(map.nodes, selected.id) && (
          <SidePanel
            node={map.nodes[selected.id]} doc={map} onApply={applyOps}
            onAddChild={() => setAdding({ parentId: selected.id })} onDelete={requestDelete} onClose={() => setSelected(null)}
          />
        )}
        {!viewing && selected !== null && selected.kind === 'edge' && Object.hasOwn(map.edges, selected.id) && (
          <SidePanel edge={map.edges[selected.id]} doc={map} onApply={applyOps} onDelete={requestDelete} onClose={() => setSelected(null)} />
        )}
      </div>
      {picker !== null && (
        <EdgeKindPicker from={picker.from} to={picker.to} onPick={(k) => { void submitEdge(picker.from, picker.to, k); }} onCancel={() => setPicker(null)} />
      )}
      {adding !== null && (
        <AddNodeMenu
          kinds={SYSTEM_KINDS} defaultKind="module"
          {...(adding.parentId !== null ? { parentLabel: Object.hasOwn(map.nodes, adding.parentId) ? map.nodes[adding.parentId].name : adding.parentId } : {})}
          onSubmit={(kind, name) => { void submitAdd(adding.parentId, kind, name); }}
          onCancel={() => setAdding(null)}
        />
      )}
      {deleting !== null && Object.hasOwn(map.nodes, deleting.id) && (
        <DeleteDialog
          name={map.nodes[deleting.id].name} childCount={deletePlan(map, deleting.id).childCount}
          onChoose={(mode) => { void submitDelete(deleting.id, mode); }} onCancel={() => setDeleting(null)}
        />
      )}
      {toast !== null && <Toast message={toast} kind="error" onClose={closeToast} />}
    </div>
  );
}

function MapLoader({ pid }: { pid: string }) {
  const { data, error, reload } = useMapDoc(pid);
  if (data === null) return error === null ? <div className="graph-loading">Loading…</div> : <ErrorState text={error} />;
  return <MapScreenBody pid={pid} data={data} error={error} reload={reload} />;
}

export function ArchitectureScreen() {
  const { projectId = '' } = useParams();
  return <MapLoader key={projectId} pid={projectId} />;
}
