import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, type Chat, type GraphBundle } from '../api';
import { subscribe, useOnline } from '../live';
import { parseBranch } from '../routes';
import { Empty } from '../ui/Empty';
import { Toast } from '../ui/Toast';
import { Breadcrumb } from './graph/Breadcrumb';
import { Canvas } from './graph/Canvas';
import { scopeChain, type ViewName } from './graph/flow';
import { Header } from './graph/Header';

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

  if (data === null) {
    return error === null ? <div className="graph-loading">Loading…</div> : <ErrorState text={error} />;
  }
  const { graph, map, violations } = data;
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
      <Header graph={graph} chatTitles={titles} violations={violations} online={online} busy={busy} onToggleState={() => { void toggleState(); }} />
      {error !== null && <p className="error">Refresh failed: {error}</p>}
      <div className="graph-toolbar">
        <Link to="/" className="back-link">Chats</Link>
        <div role="tablist" aria-label="View">
          <button type="button" role="tab" aria-selected={view === 'system'} onClick={() => navigate(null)}>System</button>
          <button type="button" role="tab" aria-selected={view === 'class'} onClick={() => { setView('class'); setScope(null); }}>Class</button>
        </div>
        {view === 'class' && scope !== null && <Breadcrumb chain={chain} onNavigate={navigate} />}
      </div>
      {Object.keys(graph.nodes).length === 0 ? (
        <Empty message="The graph is empty. Ask the agent to design the change." />
      ) : (
        <Canvas
          graph={graph} map={map} violations={violations} view={view} scope={scope}
          onOpen={open} onError={onError}
        />
      )}
      {toast !== null && <Toast message={toast} kind="error" onClose={closeToast} />}
    </div>
  );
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
        <Link to="/">Back to chats</Link>
      </main>
    );
  }
  return <GraphView key={res.gid} gid={res.gid} projectId={projectId} />;
}
