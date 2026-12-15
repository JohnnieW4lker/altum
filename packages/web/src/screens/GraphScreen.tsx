import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { CLASS_KINDS, SYSTEM_KINDS, flowSteps, isFlowEdge, nextAfter, type BranchGraph, type Op } from '@altum/core';
import { api, type Chat, type Drift, type GraphBundle } from '../api';
import { subscribe, useOnline } from '../live';
import { designPrompt } from '../model/prompts';
import { CopyButton } from '../ui/CopyButton';
import { Empty } from '../ui/Empty';
import { Toast } from '../ui/Toast';
import { Breadcrumb } from './graph/Breadcrumb';
import { AddNodeMenu } from './graph/AddNodeMenu';
import { ChangesDrawer } from './graph/ChangesDrawer';
import { DriftDrawer, driftCount, driftMarks } from './graph/DriftDrawer';
import { HistoryDrawer, type PastView } from './graph/HistoryDrawer';
import { Canvas } from './graph/Canvas';
import { DeleteDialog } from './graph/DeleteDialog';
import { EdgeKindPicker, type PickedEdge } from './graph/EdgeKindPicker';
import { DeleteFlowDialog, RenameFlowDialog } from './graph/FlowDialogs';
import { deletePlan } from './graph/edit';
import { useDocEditor } from './graph/useDocEditor';
import { SidePanel } from './graph/SidePanel';
import { scopeChain } from './graph/flow';
import { Header, type PromptChat } from './graph/Header';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface GraphDoc {
  data: GraphBundle | null;
  error: string | null;
  reload: () => Promise<void>;
}

/**
 * Loads a graph bundle and keeps it fresh: refetches on `doc.changed` for this graph (or its project's map) with a
 * higher revision than the loaded one, on `doc.layout` for this graph, and after a reconnect.
 */
export function useGraphDoc(gid: string | null): GraphDoc {
  const [data, setData] = useState<GraphBundle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loaded = useRef<GraphBundle | null>(null);
  const latest = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const load = useCallback(async () => {
    if (gid === null) return;
    const id = ++latest.current;
    const current = () => mounted.current && latest.current === id;
    try {
      const d = await api.graph(gid);
      if (!current()) return;
      loaded.current = d;
      setData(d);
      setError(null);
    } catch (e) {
      if (!current()) return;
      setError(message(e));
    }
  }, [gid]);

  useEffect(() => {
    loaded.current = null;
    setData(null);
    setError(null);
    void load();
    return () => { latest.current++; };
  }, [load]);

  useEffect(() => {
    if (gid === null) return;
    return subscribe((e) => {
      const cur = loaded.current;
      if (e.type === 'reconnected') void load();
      else if (e.type === 'doc.changed') {
        if (e.docType === 'graph' && e.docId === gid) {
          if (cur === null || e.revision > cur.graph.revision) void load();
        } else if (e.docType === 'architecture' && cur !== null && e.docId === cur.graph.projectId && e.revision > cur.map.revision) {
          void load();
        }
      } else if (e.type === 'doc.layout' && e.docType === 'graph' && e.docId === gid) void load();
    });
  }, [gid, load]);

  return { data, error, reload: load };
}

type Resolved =
  | { status: 'loading' }
  | { status: 'none' }
  | { status: 'error'; error: string }
  | { status: 'ready'; gid: string };

/** Active graph for the branch, else the latest archived one (highest revision). */
function useResolvedGraph(projectId: string, branch: string): Resolved {
  const [res, setRes] = useState<Resolved>({ status: 'loading' });
  const latest = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const resolve = useCallback(async () => {
    const id = ++latest.current;
    try {
      const projects = await api.projects();
      if (!mounted.current || latest.current !== id) return;
      const graphs = (projects.find((p) => p.id === projectId)?.graphs ?? []).filter((g) => g.branch === branch);
      const pick = graphs.find((g) => g.state === 'active')
        ?? [...graphs].sort((a, b) => b.revision - a.revision)[0];
      setRes((prev) => (pick === undefined
        ? (prev.status === 'none' ? prev : { status: 'none' })
        : (prev.status === 'ready' && prev.gid === pick.id ? prev : { status: 'ready', gid: pick.id })));
    } catch (e) {
      if (!mounted.current || latest.current !== id) return;
      setRes({ status: 'error', error: message(e) });
    }
  }, [projectId, branch]);

  useEffect(() => {
    setRes({ status: 'loading' });
    void resolve();
    return () => { latest.current++; };
  }, [resolve]);

  const waiting = res.status === 'none';
  useEffect(() => {
    if (!waiting) return;
    return subscribe((e) => {
      if (e.type === 'reconnected' || (e.type === 'doc.changed' && e.projectId === projectId)) void resolve();
    });
  }, [waiting, projectId, resolve]);
  return res;
}

function ErrorState({ text }: { text: string }) {
  return (
    <main className="graph-error">
      <p className="error" role="alert">{text}</p>
      <Link to="/">Back to chats</Link>
    </main>
  );
}

/** Steps of one flow, by edge id. */
const stepsOf = (graph: BranchGraph, name: string) => Object.values(graph.edges)
  .filter((e) => isFlowEdge(e) && e.flow === name)
  .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

function GraphView({ gid, projectId }: { gid: string; projectId: string }) {
  const { data, error, reload } = useGraphDoc(gid);
  const online = useOnline();
  const [focus, setFocus] = useState<string | null>(null);
  const [flow, setFlowState] = useState<string | null>(null);
  const [flowCase, setFlowCase] = useState<string | null>(null);
  const setFlow = useCallback((name: string | null) => { setFlowState(name); setFlowCase(null); }, []);
  const [flowDialog, setFlowDialog] = useState<{ mode: 'rename' | 'delete'; name: string } | null>(null);
  const [chats, setChats] = useState<Chat[]>([]);
  const [busy, setBusy] = useState(false);
  const chatKey = data === null ? '' : data.graph.chatIds.join(',');
  useEffect(() => {
    if (chatKey === '') { setChats([]); return; }
    let live = true;
    api.chats(projectId).then((c) => { if (live) setChats(c); }, () => { /* titles are optional */ });
    return () => { live = false; };
  }, [projectId, chatKey]);

  // A focus whose box no longer exists (deleted, or absent from a past revision) is treated as no focus.
  const currentFocus = data !== null && focus !== null && scopeChain(data.graph, data.map, focus).length > 0 ? focus : null;
  useEffect(() => { if (data !== null && focus !== null && currentFocus === null) setFocus(null); }, [data, focus, currentFocus]);
  const pinOpenRef = useRef<(() => Promise<void>) | null>(null);
  const revealRef = useRef<((id: string) => Promise<void>) | null>(null);
  // Bumped once the reload after Mark seen has landed: the canvas re-takes its default-open set then.
  const [defaultsEpoch, setDefaultsEpoch] = useState(0);
  const defaultParent = data !== null && currentFocus !== null
    && (currentFocus.startsWith('arch:') || (Object.hasOwn(data.graph.nodes, currentFocus) && data.graph.nodes[currentFocus].kind === 'block'))
    ? currentFocus : null;
  const onAdded = useCallback(async (_id: string, parentId: string | null) => {
    if (parentId !== null) await revealRef.current?.(parentId);
  }, []);
  const ed = useDocEditor({ target: { docType: 'graph', id: gid }, doc: data?.graph ?? null, unseen: data?.unseen, reload, defaultParent, onAdded, otherDialogOpen: flowDialog !== null });
  // Design vs code drift, refreshed with each new revision (advisory: a failed check shows nothing)
  const [drift, setDrift] = useState<Drift | null>(null);
  const liveRevision = data?.graph.revision;
  useEffect(() => {
    if (liveRevision === undefined) return;
    let live = true;
    Promise.resolve().then(() => api.drift(gid)).then((d) => { if (live) setDrift(d); }, () => { if (live) setDrift(null); });
    return () => { live = false; };
  }, [gid, liveRevision]);
  const marksOfDrift = useMemo(() => driftMarks(drift), [drift]);
  const {
    toast, setToast, closeToast, onError, drawer, openDrawer, drawerRef, setPast, viewing, highlights, changeCount, marks,
    selected, setSelected, picker, setPicker, adding, setAdding, deleting, setDeleting, write, applyOps, requestDelete, edit,
    submitAdd, submitEdge, submitDelete,
  } = ed;
  const shownGraph = ed.shownDoc;
  // The focus as the viewed doc (maybe a past revision) sees it; absent there means no breadcrumb and no dimming.
  const chain = useMemo(
    () => (data !== null && currentFocus !== null ? scopeChain(shownGraph ?? data.graph, data.map, currentFocus) : []),
    [data, shownGraph, currentFocus],
  );
  const focusId = chain.length > 0 ? currentFocus : null;
  const promptChats = useMemo<PromptChat[]>(() => {
    const ids = data === null ? [] : data.graph.chatIds;
    return ids
      .map((id, i) => { const c = chats.find((x) => x.id === id); return { id, title: c?.title ?? id, at: c?.updatedAt ?? '', i }; })
      .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.i - b.i))
      .map(({ id, title }) => ({ id, title }));
  }, [data, chats]);
  const promote = async (id: string) => { await write(() => api.promote(gid, [id])); };

  if (data === null) {
    return error === null ? <div className="graph-loading">Loading…</div> : <ErrorState text={error} />;
  }
  const { graph, map, violations } = data;
  const shown = shownGraph ?? graph;
  const titles = graph.chatIds.map((id) => chats.find((c) => c.id === id)?.title).filter((t): t is string => t !== undefined);

  const flowNames = flowSteps(graph).map((f) => f.name);
  const addEdge = (from: string, to: string, e: PickedEdge) => {
    const after = e.kind === 'flow' && e.flow !== undefined ? nextAfter(graph, e.flow, from) : undefined;
    return submitEdge(from, to, { ...e, ...(after !== undefined ? { after } : {}) });
  };
  const renameFlow = async (name: string, next: string) => {
    setFlowDialog(null);
    const ops: Op[] = stepsOf(graph, name).map((e) => ({ op: 'updateEdge', id: e.id, set: { flow: next } }));
    if (ops.length > 0 && await applyOps(ops)) setFlow(next);
  };
  const deleteFlow = async (name: string) => {
    setFlowDialog(null);
    const ops: Op[] = stepsOf(graph, name).map((e) => ({ op: 'removeEdge', id: e.id }));
    if (ops.length > 0 && await applyOps(ops)) setFlow(null);
  };

  const toggleState = async () => {
    setBusy(true);
    try {
      await api.graphState(gid, graph.state === 'active' ? 'archived' : 'active');
      await reload();
    } catch (e) {
      setToast(message(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="graph-screen">
      <Header graph={graph} chatTitles={titles} violations={violations} online={online} busy={busy} onToggleState={() => { void toggleState(); }}
        changeCount={changeCount} onOpenChanges={() => openDrawer('changes')} onOpenHistory={() => openDrawer('history')}
        driftCount={viewing ? 0 : driftCount(drift)} onOpenDrift={() => openDrawer('drift')}
        promptChats={promptChats}
      />
      {error !== null && <p className="error">Refresh failed: {error}</p>}
      <div className="graph-toolbar">
        <Link to="/" className="back-link">Chats</Link>
        {!viewing && <button type="button" onClick={() => setAdding({ parentId: defaultParent })}>Add node</button>}
        {focusId !== null && <Breadcrumb chain={chain} onNavigate={setFocus} />}
      </div>
      <div className="graph-body">
        {Object.keys(shown.nodes).length === 0 ? (
          <div>
            <Empty message={viewing ? 'This revision has no elements.' : 'The graph is empty. Ask the agent to design the change.'} />
            {!viewing && promptChats[0] !== undefined && <CopyButton label="Copy design prompt" text={designPrompt(graph.branch, promptChats[0].id)} />}
          </div>
        ) : (
          <Canvas
            graph={shown} map={map} violations={viewing ? [] : violations} focus={focusId} flow={flow} onFlow={setFlow} flowCase={flowCase} onFlowCase={setFlowCase}
            onOpen={setFocus} onError={onError} {...(viewing ? {} : { driftMarks: marksOfDrift })}
            {...(viewing ? { readOnly: true, ...(marks !== undefined && ed.past !== null ? { diffMarks: marks, diffBase: ed.past.doc } : {}) } : {
              edit, highlightedIds: highlights, changedIds: highlights, defaultsEpoch, pinOpenRef, revealRef,
              onRenameFlow: (name: string) => setFlowDialog({ mode: 'rename', name }),
              onDeleteFlow: (name: string) => setFlowDialog({ mode: 'delete', name }),
            })}
          />
        )}
        {drawer === 'changes' && (
          <ChangesDrawer
            docType="graph" id={gid} revision={graph.revision} unseen={data.unseen} doc={graph}
            onSelect={(id, target) => {
              if (target === 'node' ? Object.hasOwn(graph.nodes, id) : Object.hasOwn(graph.edges, id)) setSelected({ kind: target, id });
            }}
            beforeSeen={async () => {
              // Pin before the marker moves (Ruling H); a failed pin is reported but does not block Mark seen.
              try { await pinOpenRef.current?.(); } catch (e) { setToast(message(e)); }
            }}
            onSeen={() => {
              void (async () => {
                try { openDrawer(null); await reload(); } finally { setDefaultsEpoch((n) => n + 1); }
              })();
            }}
            onClose={() => openDrawer(null)}
          />
        )}
        {drawer === 'drift' && drift !== null && (
          <DriftDrawer drift={drift} graph={graph} onSelect={(id) => { if (Object.hasOwn(graph.nodes, id)) setSelected({ kind: 'node', id }); }} onClose={() => openDrawer(null)} />
        )}
        {drawer === 'history' && (
          <HistoryDrawer docType="graph" id={gid} current={graph} onView={(v) => { if (drawerRef.current === 'history') setPast(v); }} onClose={() => openDrawer(null)} />
        )}
        {!viewing && selected !== null && selected.kind === 'node' && Object.hasOwn(graph.nodes, selected.id) && (
          <SidePanel
            node={graph.nodes[selected.id]} doc={graph} archMap={map} onApply={applyOps}
            {...(marksOfDrift.has(selected.id) ? { drift: marksOfDrift.get(selected.id) } : {})}
            {...(!(CLASS_KINDS as readonly string[]).includes(graph.nodes[selected.id].kind) ? { onAddChild: () => setAdding({ parentId: selected.id }) } : {})}
            onDelete={requestDelete}
            onPromote={() => { void promote(selected.id); }}
            onClose={() => setSelected(null)}
          />
        )}
        {!viewing && selected !== null && selected.kind === 'edge' && Object.hasOwn(graph.edges, selected.id) && (
          <SidePanel edge={graph.edges[selected.id]} doc={graph} flow={flow} onApply={applyOps} onDelete={requestDelete} onClose={() => setSelected(null)} />
        )}
      </div>
      {picker !== null && (
        <EdgeKindPicker
          from={picker.from} to={picker.to} flows={flowNames} defaultFlow={flow}
          onPick={(e) => { void addEdge(picker.from, picker.to, e); }} onCancel={() => setPicker(null)}
        />
      )}
      {!viewing && flowDialog !== null && flowDialog.mode === 'rename' && (
        <RenameFlowDialog name={flowDialog.name} existing={flowNames} onRename={(next) => { void renameFlow(flowDialog.name, next); }} onCancel={() => setFlowDialog(null)} />
      )}
      {!viewing && flowDialog !== null && flowDialog.mode === 'delete' && (
        <DeleteFlowDialog
          name={flowDialog.name} steps={stepsOf(graph, flowDialog.name).length}
          onConfirm={() => { void deleteFlow(flowDialog.name); }} onCancel={() => setFlowDialog(null)}
        />
      )}
      {adding !== null && (
        <AddNodeMenu
          kinds={['block', ...SYSTEM_KINDS, ...CLASS_KINDS]}
          defaultKind={adding.parentId !== null && !adding.parentId.startsWith('arch:') ? 'class' : 'block'}
          {...(adding.parentId !== null ? { parentLabel: Object.hasOwn(graph.nodes, adding.parentId) ? graph.nodes[adding.parentId].name : adding.parentId } : {})}
          onSubmit={(kind, name) => { void submitAdd(adding.parentId, kind, name); }}
          onCancel={() => setAdding(null)}
        />
      )}
      {deleting !== null && Object.hasOwn(graph.nodes, deleting.id) && (
        <DeleteDialog
          name={graph.nodes[deleting.id].name} childCount={deletePlan(graph, deleting.id).childCount}
          onChoose={(mode) => { void submitDelete(deleting.id, mode); }} onCancel={() => setDeleting(null)}
        />
      )}
      {toast !== null && <Toast message={toast} kind="error" onClose={closeToast} />}
    </div>
  );
}

/** Design prompt for the most recently updated chat on this branch (nothing when there is none). */
function NoGraphPrompt({ projectId, branch }: { projectId: string; branch: string }) {
  const [chatId, setChatId] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setChatId(null);
    api.chats(projectId).then((all) => {
      if (!live) return;
      const mine = all.filter((c) => c.branch === branch).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
      setChatId(mine[0]?.id ?? null);
    }, () => { /* optional */ });
    return () => { live = false; };
  }, [projectId, branch]);
  if (chatId === null) return null;
  return <CopyButton label="Copy design prompt" text={designPrompt(branch, chatId)} />;
}

export function GraphScreen() {
  const { projectId = '', branch = '' } = useParams(); // react-router already percent-decodes params
  const res = useResolvedGraph(projectId, branch);
  if (res.status === 'loading') return <div className="graph-loading">Loading…</div>;
  if (res.status === 'error') return <ErrorState text={res.error} />;
  if (res.status === 'none') {
    return (
      <main className="graph-error">
        <Empty message="No graph for this branch yet." />
        <NoGraphPrompt projectId={projectId} branch={branch} />
        <Link to="/">Back to chats</Link>
      </main>
    );
  }
  return <GraphView key={res.gid} gid={res.gid} projectId={projectId} />;
}
