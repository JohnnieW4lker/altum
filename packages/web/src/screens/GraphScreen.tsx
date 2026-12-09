import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { CLASS_KINDS, SYSTEM_KINDS, type BranchGraph, type EdgeKind, type NodeKind, type Op } from '@altum/core';
import { api, type ChildMode, type Chat, type GraphBundle } from '../api';
import { highlightedIds } from '../model/changes';
import { diffDocs, diffMarks, withGhosts } from '../model/diff';
import { newElementId } from '../model/ids';
import { createMutations } from '../model/mutations';
import { subscribe, useOnline } from '../live';
import { designPrompt } from '../model/prompts';
import { parseBranch } from '../routes';
import { CopyButton } from '../ui/CopyButton';
import { Empty } from '../ui/Empty';
import { Toast } from '../ui/Toast';
import { Breadcrumb } from './graph/Breadcrumb';
import { AddNodeMenu } from './graph/AddNodeMenu';
import { ChangesDrawer } from './graph/ChangesDrawer';
import { HistoryDrawer, type PastView } from './graph/HistoryDrawer';
import { Canvas, type CanvasEdit, type Selection } from './graph/Canvas';
import { DeleteDialog } from './graph/DeleteDialog';
import { EdgeKindPicker } from './graph/EdgeKindPicker';
import { deletePlan, isTextTarget, isUndoKey } from './graph/edit';
import { SidePanel } from './graph/SidePanel';
import { scopeChain, type ViewName } from './graph/flow';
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

function GraphView({ gid, projectId }: { gid: string; projectId: string }) {
  const { data, error, reload } = useGraphDoc(gid);
  const online = useOnline();
  const [view, setView] = useState<ViewName>('system');
  const [scope, setScope] = useState<string | null>(null);
  const [chats, setChats] = useState<Chat[]>([]);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const closeToast = useCallback(() => setToast(null), []);
  const onError = useCallback((m: string) => setToast(m), []);

  const chatKey = data === null ? '' : data.graph.chatIds.join(',');
  useEffect(() => {
    if (chatKey === '') { setChats([]); return; }
    let live = true;
    api.chats(projectId).then((c) => { if (live) setChats(c); }, () => { /* titles are optional */ });
    return () => { live = false; };
  }, [projectId, chatKey]);

  const open = useCallback((id: string) => { setView('class'); setScope(id); }, []);
  const navigate = useCallback((s: string | null) => {
    setView(s === null ? 'system' : 'class');
    setScope(s);
  }, []);

  const chain = useMemo(
    () => (data !== null && view === 'class' && scope !== null ? scopeChain(data.graph, data.map, scope) : []),
    [data, view, scope],
  );

  // --- changes / history ---
  const [drawer, setDrawer] = useState<'changes' | 'history' | null>(null);
  const [past, setPast] = useState<PastView | null>(null);
  const openDrawer = useCallback((d: 'changes' | 'history' | null) => { setDrawer(d); setPast(null); }, []);
  const drawerRef = useRef(drawer);
  drawerRef.current = drawer;
  const viewing = past !== null;
  const unseen = data?.unseen;
  const highlights = useMemo(() => highlightedIds(unseen ?? []), [unseen]);
  const changeCount = useMemo(() => (unseen ?? []).reduce((n, r) => n + r.changes.length, 0), [unseen]);
  const promptChats = useMemo<PromptChat[]>(() => {
    const ids = data === null ? [] : data.graph.chatIds;
    return ids
      .map((id, i) => { const c = chats.find((x) => x.id === id); return { id, title: c?.title ?? id, at: c?.updatedAt ?? '', i }; })
      .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.i - b.i))
      .map(({ id, title }) => ({ id, title }));
  }, [data, chats]);
  const diff = useMemo(
    () => (past !== null && past.diff && data !== null ? diffDocs(past.doc, data.graph) : null),
    [past, data],
  );
  const marks = useMemo(() => (diff === null ? undefined : diffMarks(diff)), [diff]);
  const shownGraph = useMemo<BranchGraph | null>(() => {
    if (data === null) return null;
    if (past === null) return data.graph;
    if (diff !== null) return withGhosts(data.graph, past.doc, diff.removed);
    return past.doc as BranchGraph;
  }, [data, past, diff]);

  // --- editing ---
  const [selected, setSelected] = useState<Selection>(null);
  const [picker, setPicker] = useState<{ from: string; to: string } | null>(null);
  const [adding, setAdding] = useState<{ parentId: string | null } | null>(null);
  const [deleting, setDeleting] = useState<{ id: string } | null>(null);
  const dataRef = useRef(data);
  dataRef.current = data;
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  const mutations = useMemo(
    () => createMutations(
      { docType: 'graph', id: gid },
      () => dataRef.current?.graph.revision ?? 0,
      (m) => { setToast(m); void reloadRef.current(); },
    ),
    [gid],
  );

  /** Run a write, refresh the doc, and report whether it was applied (conflicts are toasted by the mutations layer). */
  const write = useCallback(async (run: () => Promise<unknown>): Promise<boolean> => {
    try {
      const r = await run();
      if (r === null) return false; // conflict: the mutations layer already toasted and reloaded
      await reloadRef.current();
      return true;
    } catch (e) {
      setToast(message(e));
      return false;
    }
  }, []);
  const applyOps = useCallback((ops: Op[]) => write(() => mutations.apply(ops)), [write, mutations]);

  const defaultParent = view === 'class' ? scope : null;
  const requestDelete = useCallback(() => {
    const d = dataRef.current;
    if (selected === null || d === null) return;
    if (selected.kind === 'edge') {
      setSelected(null);
      void applyOps([{ op: 'removeEdge', id: selected.id }]);
      return;
    }
    if (!Object.hasOwn(d.graph.nodes, selected.id)) return;
    if (deletePlan(d.graph, selected.id).needsDialog) setDeleting({ id: selected.id });
    else {
      setSelected(null);
      void write(() => mutations.remove([selected.id], 'cascade'));
    }
  }, [selected, applyOps, write, mutations]);

  const dialogOpen = picker !== null || adding !== null || deleting !== null;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTextTarget(e.target) || dialogOpen || viewing) return;
      if (isUndoKey(e)) {
        e.preventDefault();
        void write(() => mutations.undo());
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected !== null) {
        e.preventDefault();
        requestDelete();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialogOpen, viewing, selected, mutations, write, requestDelete]);

  const edit = useMemo<CanvasEdit>(() => ({
    selected,
    onSelect: setSelected,
    onReparent: (id, parentId) => applyOps([{ op: 'updateNode', id, set: { parentId } }]),
    onConnect: (from, to) => setPicker({ from, to }),
    onAddChild: (id) => setAdding({ parentId: id }),
    onAddAt: (parentId) => setAdding({ parentId: parentId ?? defaultParent }),
  }), [selected, applyOps, defaultParent]);

  const submitAdd = async (parentId: string | null, kind: NodeKind, name: string) => {
    if (data === null) return;
    const id = newElementId(name, new Set(Object.keys(data.graph.nodes)));
    setAdding(null);
    const ok = await applyOps([{ op: 'addNode', node: { id, kind, name, ...(parentId !== null ? { parentId } : {}) } }]);
    if (ok) setSelected({ kind: 'node', id });
  };
  const submitEdge = async (from: string, to: string, kind: EdgeKind) => {
    setPicker(null);
    await applyOps([{ op: 'addEdge', edge: { from, to, kind } }]);
  };
  const submitDelete = async (id: string, mode: ChildMode) => {
    setDeleting(null);
    setSelected(null);
    await write(() => mutations.remove([id], mode));
  };
  const promote = async (id: string) => { await write(() => api.promote(gid, [id])); };

  if (data === null) {
    return error === null ? <div className="graph-loading">Loading…</div> : <ErrorState text={error} />;
  }
  const { graph, map, violations } = data;
  const shown = shownGraph ?? graph;
  const titles = graph.chatIds.map((id) => chats.find((c) => c.id === id)?.title).filter((t): t is string => t !== undefined);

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
        promptChats={promptChats}
      />
      {error !== null && <p className="error">Refresh failed: {error}</p>}
      <div className="graph-toolbar">
        <Link to="/" className="back-link">Chats</Link>
        {!viewing && <button type="button" onClick={() => setAdding({ parentId: defaultParent })}>Add node</button>}
        <div role="tablist" aria-label="View">
          <button type="button" role="tab" aria-selected={view === 'system'} onClick={() => navigate(null)}>System</button>
          <button type="button" role="tab" aria-selected={view === 'class'} onClick={() => { setView('class'); setScope(null); }}>Class</button>
        </div>
        {view === 'class' && scope !== null && <Breadcrumb chain={chain} onNavigate={navigate} />}
      </div>
      <div className="graph-body">
        {Object.keys(shown.nodes).length === 0 ? (
          <Empty message={viewing ? 'This revision has no elements.' : 'The graph is empty. Ask the agent to design the change.'} />
        ) : (
          <Canvas
            graph={shown} map={map} violations={viewing ? [] : violations} view={view} scope={scope}
            onOpen={open} onError={onError} {...(viewing ? { readOnly: true, ...(marks !== undefined ? { diffMarks: marks } : {}) } : { edit, highlightedIds: highlights })}
          />
        )}
        {drawer === 'changes' && (
          <ChangesDrawer
            docType="graph" id={gid} revision={graph.revision} unseen={data.unseen} doc={graph}
            onSelect={(id, target) => {
              if (target === 'node' ? Object.hasOwn(graph.nodes, id) : Object.hasOwn(graph.edges, id)) setSelected({ kind: target, id });
            }}
            onSeen={() => { setDrawer(null); void reload(); }}
            onClose={() => openDrawer(null)}
          />
        )}
        {drawer === 'history' && (
          <HistoryDrawer docType="graph" id={gid} current={graph} onView={(v) => { if (drawerRef.current === 'history') setPast(v); }} onClose={() => openDrawer(null)} />
        )}
        {!viewing && selected !== null && selected.kind === 'node' && Object.hasOwn(graph.nodes, selected.id) && (
          <SidePanel
            node={graph.nodes[selected.id]} doc={graph} archMap={map} onApply={applyOps}
            onAddChild={() => setAdding({ parentId: selected.id })}
            onDelete={requestDelete}
            onPromote={() => { void promote(selected.id); }}
            onClose={() => setSelected(null)}
          />
        )}
        {!viewing && selected !== null && selected.kind === 'edge' && Object.hasOwn(graph.edges, selected.id) && (
          <SidePanel edge={graph.edges[selected.id]} doc={graph} onApply={applyOps} onDelete={requestDelete} onClose={() => setSelected(null)} />
        )}
      </div>
      {picker !== null && (
        <EdgeKindPicker from={picker.from} to={picker.to} onPick={(k) => { void submitEdge(picker.from, picker.to, k); }} onCancel={() => setPicker(null)} />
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
  const { projectId = '', branch: branchParam = '' } = useParams();
  const branch = parseBranch(branchParam);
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
