import type {
  Actor, ArchitectureMap, BranchGraph, ChangeRecord, Doc, DocType, Issue, Op, Violation,
} from '@altum/core';

/** Mirrors `AltumEvent` in packages/server/src/workspace.ts (web must not import server code). */
export type AltumEvent =
  | { type: 'doc.changed'; projectId: string; docType: DocType; docId: string; revision: number; actor: Actor }
  | { type: 'doc.layout'; projectId: string; docType: DocType; docId: string }
  | { type: 'chat.changed'; projectId: string; chatId: string };

export interface WriteResult { revision: number; warnings: Issue[]; violations: Violation[] }
export type ChildMode = 'cascade' | 'reparent';
export type Positions = Record<string, { x: number; y: number; collapsed?: boolean }>;

export interface Project { id: string; name: string; root: string; createdAt: string }
export interface GraphSummary {
  id: string; branch: string; state: string; title: string; revision: number; chatIds: string[];
  unseenByUser: number; progress: { done: number; total: number }; branchExists: boolean;
}
export interface ProjectEntry extends Project {
  hasMap: boolean; mapUnseenByUser: number; graphs: GraphSummary[];
}
export interface Chat {
  id: string; projectId: string; branch: string; title: string; client: string;
  externalId?: string; summary?: string; createdAt: string; updatedAt: string;
  graphId: string | null;
}
export interface GraphBundle {
  graph: BranchGraph; map: ArchitectureMap; violations: Violation[]; unseen: ChangeRecord[]; previousSeen: number;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

const enc = encodeURIComponent;

/** ~30 lines of a file around a codeRef's line or symbol (`exists` false when the file is gone). */
export interface CodeSnippet { path: string; exists: boolean; focusLine?: number; startLine: number; lines: string[]; totalLines: number }
/** Where the graph's branch lives on disk, and its GitHub repository when `origin` is on GitHub. */
export interface RepoInfo { root: string; github?: { url: string; branch: string } }
/** How design and code drifted: missing codeRef files, done nodes changed later, changed files nobody drew. */
export interface Drift {
  missing: { nodeId: string; path: string }[];
  stale: { nodeId: string; path: string; changedAt: string; nodeAt: string }[];
  uncovered: string[];
  uncoveredError?: string;
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { 'content-type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  const res = await fetch(url, method === 'GET' && body === undefined ? undefined : init);
  const text = await res.text();
  let data: unknown;
  try { data = text === '' ? undefined : JSON.parse(text); } catch { data = undefined; }
  if (!res.ok) {
    const msg = (data as { error?: unknown } | undefined)?.error;
    throw new ApiError(res.status, typeof msg === 'string' ? msg : (res.statusText || `HTTP ${res.status}`));
  }
  return data as T;
}

const get = <T>(url: string) => request<T>('GET', url);
const post = <T>(url: string, body: unknown) => request<T>('POST', url, body);
const put = <T>(url: string, body: unknown) => request<T>('PUT', url, body);

const mapUrl = (pid: string) => `/api/projects/${enc(pid)}/architecture`;
const docUrl = (docType: DocType, id: string) => `/api/${docType}/${enc(id)}`;

export const api = {
  health: () => get<{ ok: boolean; name: string; version: string; pid: number }>('/api/health'),
  projects: () => get<ProjectEntry[]>('/api/projects'),
  chats: (projectId?: string) =>
    get<Chat[]>(projectId === undefined ? '/api/chats' : `/api/chats?project=${enc(projectId)}`),

  map: (pid: string) => get<ArchitectureMap>(mapUrl(pid)),
  mapOps: (pid: string, baseRevision: number, ops: Op[]) =>
    post<WriteResult>(`${mapUrl(pid)}/ops`, { baseRevision, ops }),
  mapDelete: (pid: string, baseRevision: number, ids: string[], childMode: ChildMode) =>
    post<WriteResult>(`${mapUrl(pid)}/delete`, { baseRevision, ids, childMode }),
  mapStyle: (pid: string, style: { label?: string; overview?: string }) =>
    put<Record<string, never>>(`${mapUrl(pid)}/style`, style),

  graph: (gid: string) => get<GraphBundle>(`/api/graphs/${enc(gid)}`),
  graphOps: (gid: string, baseRevision: number, ops: Op[]) =>
    post<WriteResult>(`/api/graphs/${enc(gid)}/ops`, { baseRevision, ops }),
  graphDelete: (gid: string, baseRevision: number, ids: string[], childMode: ChildMode) =>
    post<WriteResult>(`/api/graphs/${enc(gid)}/delete`, { baseRevision, ids, childMode }),
  promote: (gid: string, nodeIds: string[]) =>
    post<WriteResult>(`/api/graphs/${enc(gid)}/promote`, { nodeIds }),
  codeSnippet: (gid: string, ref: string) => get<CodeSnippet>(`/api/graphs/${enc(gid)}/code?ref=${enc(ref)}`),
  repo: (gid: string) => get<RepoInfo>(`/api/graphs/${enc(gid)}/repo`),
  drift: (gid: string) => get<Drift>(`/api/graphs/${enc(gid)}/drift`),
  graphState: (gid: string, state: 'active' | 'archived') =>
    post<Record<string, never>>(`/api/graphs/${enc(gid)}/state`, { state }),

  history: (docType: DocType, id: string, since?: number) =>
    get<ChangeRecord[]>(`${docUrl(docType, id)}/history${since === undefined ? '' : `?since=${since}`}`),
  docAt: (docType: DocType, id: string, rev: number) => get<Doc>(`${docUrl(docType, id)}/at/${rev}`),
  layout: (docType: DocType, id: string, view: string, positions: Positions) =>
    put<Record<string, never>>(`${docUrl(docType, id)}/layout/${enc(view)}`, positions),
  seen: (docType: DocType, id: string, revision: number) =>
    post<Record<string, never>>(`${docUrl(docType, id)}/seen`, { revision }),
};
