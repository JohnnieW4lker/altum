export const SYSTEM_KINDS = ['system','container','layer','module','external'] as const;
export const CLASS_KINDS = ['class','interface','abstract-class','enum','trait','function'] as const;
export type NodeKind = typeof SYSTEM_KINDS[number] | typeof CLASS_KINDS[number] | 'block';
export const EDGE_KINDS = ['depends-on','calls','implements','extends','creates','publishes','subscribes','reads','writes','flow'] as const;
export type EdgeKind = typeof EDGE_KINDS[number];
export const STATUSES = ['proposed','approved','in-progress','done','missing','removed','existing'] as const;
export type Status = typeof STATUSES[number];
export type Actor = 'user' | `agent:${string}:${string}`;

export type Rule =
  | { type: 'may-not-depend-on'; target: string }          // target = map node id
  | { type: 'may-depend-only-on'; targets: string[] }
  | { type: 'placement'; kind?: NodeKind; pattern: string; note?: string }
  | { type: 'note'; text: string };

export interface Details { responsibilities?: string[]; methods?: { name: string; signature?: string; note?: string }[]; fields?: { name: string; type?: string; note?: string }[] }

export interface GNode {
  id: string; kind: NodeKind; name: string; description: string;
  parentId: string | null;            // node id in same doc, or `arch:<mapId>` (graphs only)
  status: Status; tags: string[];
  details?: Details; codeRef?: string;
  paths?: string[]; rules?: Rule[];   // architecture map only
  createdBy: Actor; updatedBy: Actor; updatedRev: number;
}
export interface GEdge {
  id: string; from: string; to: string;   // endpoints may be `arch:<mapId>` in graphs
  kind: EdgeKind; label?: string; status: Status;
  /** only on kind 'flow' (a flow step); `after` names the previous step, or several for a join of paths */
  flow?: string; after?: string | string[]; when?: string;
  /** A short sample of what passes along this edge, e.g. `variant SKU-123 → template #45`. */
  example?: string;
  createdBy: Actor; updatedBy: Actor; updatedRev: number;
}
export type NodeInput = Pick<GNode,'id'|'kind'|'name'> & Partial<Pick<GNode,'description'|'parentId'|'status'|'tags'|'details'|'codeRef'|'paths'|'rules'>>;
export type EdgeInput = Pick<GEdge,'from'|'to'|'kind'> & Partial<Pick<GEdge,'id'|'label'|'status'|'flow'|'after'|'when'|'example'>>;
/** In patches, `null` on an optional field means "clear this field" (`parentId: null` still means root). */
type Clearable<T, K extends keyof T> = { [P in keyof T]: P extends K ? T[P] | null : T[P] };
export type NodePatch = Clearable<Partial<Omit<NodeInput,'id'>>, 'details'|'codeRef'|'paths'|'rules'>;
export type EdgePatch = Clearable<Partial<Pick<GEdge,'kind'|'label'|'status'|'flow'|'after'|'when'|'example'>>, 'label'|'flow'|'after'|'when'|'example'>;

export type Op =
  | { op: 'addNode'; node: NodeInput }
  | { op: 'updateNode'; id: string; set: NodePatch }
  | { op: 'removeNode'; id: string }          // purge; children must already be gone or moved
  | { op: 'addEdge'; edge: EdgeInput }
  | { op: 'updateEdge'; id: string; set: EdgePatch }
  | { op: 'removeEdge'; id: string };

export type DocType = 'graph' | 'architecture';
export interface DocBase {
  id: string; projectId: string; type: DocType; revision: number;
  nodes: Record<string, GNode>; edges: Record<string, GEdge>;
  layout: Record<string /*view*/, Record<string /*nodeId*/, { x: number; y: number; collapsed?: boolean }>>;
  seen: Record<string /*actor*/, number>;
}
export interface ArchitectureMap extends DocBase { type: 'architecture'; style?: { label?: string; overview?: string } }
export interface BranchGraph extends DocBase {
  type: 'graph'; branch: string; baseBranch: string; title: string;
  state: 'active' | 'archived'; forkedFrom?: { graphId: string; revision: number }; chatIds: string[];
}
export type Doc = ArchitectureMap | BranchGraph;

export interface ChangeEntry {           // one element-level change inside a record
  target: 'node' | 'edge'; id: string;
  action: 'add' | 'update' | 'remove';
  fields: string[];                       // changed field names ([] for add/remove)
  before?: GNode | GEdge; after?: GNode | GEdge;
}
export interface ChangeRecord { revision: number; actor: Actor; at: string /*ISO*/; changes: ChangeEntry[] }

export interface Issue { level: 'error' | 'warning'; message: string; opIndex?: number; elementId?: string }

/** The steps a flow step follows: none, one, or several when it joins paths back together. */
export const afterIds = (e: { after?: string | string[] }): string[] =>
  e.after === undefined ? [] : Array.isArray(e.after) ? e.after : [e.after];

/** Canonical `after`: duplicates dropped, one id stored as a string, none as absent. */
export function normalAfter(v: string | string[] | undefined): string | string[] | undefined {
  if (!Array.isArray(v)) return v;
  const ids = [...new Set(v)];
  return ids.length === 0 ? undefined : ids.length === 1 ? ids[0] : ids;
}
