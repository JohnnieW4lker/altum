import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api, type Chat, type GraphSummary, type ProjectEntry } from '../api';
import { subscribe } from '../live';
import { mapPrompt } from '../model/prompts';
import { architecturePath, graphPath } from '../routes';
import { ClientBadge } from '../ui/ClientBadge';
import { CopyButton } from '../ui/CopyButton';
import { Empty } from '../ui/Empty';

const REFETCH_DEBOUNCE_MS = 200;

export function relativeTime(iso: string, now: number = Date.now()): string {
  const secs = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (Number.isNaN(secs)) return '';
  if (secs < 60) return 'just now';
  const units: Array<[number, string]> = [[86400 * 30, 'mo'], [86400, 'day'], [3600, 'hour'], [60, 'min']];
  for (const [size, name] of units) {
    if (secs >= size) {
      const n = Math.floor(secs / size);
      return name === 'mo' ? `${n} mo ago` : `${n} ${name}${name !== 'min' && n > 1 ? 's' : ''} ago`;
    }
  }
  return 'just now';
}

const Dot = () => <span className="dot" role="img" aria-label="unseen changes" />;

function sortGraphs(graphs: GraphSummary[]): GraphSummary[] {
  const rank = (g: GraphSummary) => (g.state === 'active' ? 0 : 1);
  return [...graphs].sort((a, b) => rank(a) - rank(b));
}

type GraphFilter = 'all' | 'has' | 'none';
type StateFilter = 'all' | 'active' | 'archived';

export function Home() {
  const [projects, setProjects] = useState<ProjectEntry[] | null>(null);
  const [chats, setChats] = useState<Chat[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [graphFilter, setGraphFilter] = useState<GraphFilter>('all');
  const [stateFilter, setStateFilter] = useState<StateFilter>('all');
  const [client, setClient] = useState('');
  const [branch, setBranch] = useState('');
  const [query, setQuery] = useState('');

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
      const [p, c] = await Promise.all([api.projects(), api.chats()]);
      if (!current()) return;
      setProjects(p);
      setChats(c);
      setError(null);
    } catch (e) {
      if (!current()) return;
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const off = subscribe((e) => {
      if (e.type !== 'chat.changed' && e.type !== 'doc.changed' && e.type !== 'reconnected') return;
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(() => { timer.current = null; void load(); }, REFETCH_DEBOUNCE_MS);
    });
    return () => {
      off();
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, [load]);

  const graphById = useMemo(() => {
    const m = new Map<string, GraphSummary>();
    for (const p of projects ?? []) for (const g of p.graphs) m.set(g.id, g);
    return m;
  }, [projects]);

  const scoped = useMemo(
    () => chats.filter((c) => projectId === null || c.projectId === projectId),
    [chats, projectId],
  );
  const clients = useMemo(() => [...new Set(scoped.map((c) => c.client))].sort(), [scoped]);
  const branches = useMemo(() => [...new Set(scoped.map((c) => c.branch))].sort(), [scoped]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return scoped
      .filter((c) => {
        const g = c.graphId === null ? undefined : graphById.get(c.graphId);
        if (graphFilter === 'has' && g === undefined) return false;
        if (graphFilter === 'none' && g !== undefined) return false;
        if (stateFilter !== 'all' && g?.state !== stateFilter) return false;
        if (client !== '' && c.client !== client) return false;
        if (branch !== '' && c.branch !== branch) return false;
        if (q !== '' && ![c.title, c.summary ?? '', c.branch].some((s) => s.toLowerCase().includes(q))) return false;
        return true;
      })
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }, [scoped, graphById, graphFilter, stateFilter, client, branch, query]);

  if (projects === null) {
    return <div className="home-loading">{error === null ? 'Loading…' : `Could not load: ${error}`}</div>;
  }
  if (projects.length === 0) {
    return (
      <main className="home">
        <Empty message="No projects yet. Ask your agent to use Altum in a repository." />
      </main>
    );
  }

  return (
    <div className="home">
      <nav className="projects" aria-label="Projects">
        <h2>Projects</h2>
        <button type="button" className={`project-all${projectId === null ? ' selected' : ''}`} onClick={() => setProjectId(null)}>
          All
        </button>
        {projects.map((p) => (
          <div key={p.id} className="project">
            <div className="project-head">
              <button
                type="button"
                className={`project-name${projectId === p.id ? ' selected' : ''}`}
                title={p.root}
                onClick={() => setProjectId(p.id)}
              >
                {p.name}
              </button>
              <Link to={architecturePath(p.id)} className="project-arch" title="Architecture map">architecture</Link>
              {p.mapUnseenByUser > 0 && <Dot />}
            </div>
            {!p.hasMap && (
              <div className="no-map">
                <span>no architecture map</span>
                <CopyButton text={mapPrompt()} label="Copy map prompt" />
              </div>
            )}
            <ul className="branch-graphs">
              {sortGraphs(p.graphs).map((g) => (
                <li key={g.id} className={g.state === 'active' ? '' : 'archived'}>
                  <Link to={graphPath(p.id, g.branch)}>{g.branch}</Link>
                  <span className="progress">{g.progress.done}/{g.progress.total}</span>
                  {!g.branchExists && <span className="branch-gone">branch gone</span>}
                  {g.unseenByUser > 0 && <Dot />}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <main className="chats">
        <div className="filters">
          <input
            type="search" placeholder="Search chats" aria-label="Search" value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select aria-label="Graph" value={graphFilter} onChange={(e) => setGraphFilter(e.target.value as GraphFilter)}>
            <option value="all">All chats</option>
            <option value="has">Has graph</option>
            <option value="none">No graph</option>
          </select>
          <select aria-label="Client" value={client} onChange={(e) => setClient(e.target.value)}>
            <option value="">All clients</option>
            {clients.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select aria-label="Branch" value={branch} onChange={(e) => setBranch(e.target.value)}>
            <option value="">All branches</option>
            {branches.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
          <select aria-label="Graph state" value={stateFilter} onChange={(e) => setStateFilter(e.target.value as StateFilter)}>
            <option value="all">Any state</option>
            <option value="active">Active</option>
            <option value="archived">Archived</option>
          </select>
        </div>
        {error !== null && <p className="error">Refresh failed: {error}</p>}
        {visible.length === 0 ? (
          <Empty message={chats.length === 0 ? 'No chats yet.' : 'No chats match these filters.'} />
        ) : (
          <ul className="chat-list">
            {visible.map((c) => {
              const g = c.graphId === null ? undefined : graphById.get(c.graphId);
              return (
                <li key={c.id} className="chat" aria-label={`Chat: ${c.title}`}>
                  <div className="chat-head">
                    <h3>{c.title}</h3>
                    <ClientBadge client={c.client} />
                    <span className="chat-branch">{c.branch}</span>
                    <time dateTime={c.updatedAt}>{relativeTime(c.updatedAt)}</time>
                  </div>
                  {c.summary !== undefined && c.summary !== '' && <p className="chat-summary">{c.summary}</p>}
                  <div className="chat-graph">
                    {g === undefined ? (
                      <span className="no-graph">no graph</span>
                    ) : (
                      <>
                        <Link to={graphPath(c.projectId, g.branch)}>
                          {`graph · ${g.progress.done}/${g.progress.total} done`}
                        </Link>
                        {g.unseenByUser > 0 && <Dot />}
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </main>
    </div>
  );
}
