import path from 'node:path';
import {
  applyOps, docAtRevision, findConflicts, forkGraph, OpError, planDelete, planPromote, progress, ruleViolations,
} from '@altum/core';
import type {
  Actor, ArchitectureMap, BranchGraph, ChangeRecord, Doc, DocBase, DocType, Issue, Op, Violation,
} from '@altum/core';
import { TypedEmitter } from './events.js';
import { checkoutFor, drift, repoInfo, snippet, type Drift, type RepoInfo, type Snippet } from './code.js';
import { UserError } from './errors.js';
import { branchExists, resolveRepo } from './git.js';
import { newChatId, newGraphId, projectSlug } from './ids.js';
import { KeyedMutex } from './mutex.js';
import { altumHome } from './paths.js';
import { WorkspaceStore, type Chat, type Project } from './workspace-store.js';

export type { Chat, Project } from './workspace-store.js';
export interface WriteResult { revision: number; warnings: Issue[]; violations: Violation[] }
export type AltumEvent =
  | { type: 'doc.changed'; projectId: string; docType: DocType; docId: string; revision: number; actor: Actor }
  | { type: 'doc.layout'; projectId: string; docType: DocType; docId: string }
  | { type: 'chat.changed'; projectId: string; chatId: string };

type Applied<D extends Doc> = { doc: D; record: ChangeRecord; warnings: Issue[] };

const lockKey = (docType: DocType, docId: string) => (docType === 'graph' ? `graph:${docId}` : `map:${docId}`);
const chatIdOf = (actor: Actor): string | null => (actor === 'user' ? null : actor.split(':').pop()!);

/** Rethrow plain errors from core planners (unknown ids etc.) as user-facing errors. */
function plan<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    throw e instanceof UserError ? e : new UserError((e as Error).message);
  }
}

function opUserError(e: OpError): UserError {
  const line = (msg: string, i?: number) => (i === undefined ? msg : `op #${i}: ${msg}`);
  // op-level failures already carry their `op #i (kind):` prefix in the message
  const lines = e.issues.length > 0 ? e.issues.map((x) => line(x.message, x.opIndex)) : [e.message];
  return new UserError(lines.join('\n'));
}

export class Workspace {
  readonly events = new TypedEmitter<AltumEvent>();
  private store: WorkspaceStore;
  private mutex = new KeyedMutex();

  constructor(opts: { home?: string } = {}) {
    this.store = new WorkspaceStore(opts.home ?? altumHome());
  }

  // ---------------------------------------------------------------- projects

  async ensureProject(p: string): Promise<{ project: Project; branch: string | null }> {
    const { root, branch } = await resolveRepo(p);
    const id = projectSlug(root);
    let project = await this.store.readProject(id);
    if (!project) {
      project = { id, name: path.basename(root), root, createdAt: new Date().toISOString() };
      await this.store.saveProject(project);
    }
    return { project, branch };
  }

  async listProjects(): Promise<(Project & {
    hasMap: boolean;
    mapUnseenByUser: number;
    graphs: {
      id: string; branch: string; state: string; title: string; revision: number; chatIds: string[];
      unseenByUser: number; progress: { done: number; total: number }; branchExists: boolean;
    }[];
  })[]> {
    const out = [];
    for (const p of await this.store.listProjects()) {
      const graphs = [];
      for (const g of await this.store.listGraphs(p.id)) {
        graphs.push({
          id: g.id, branch: g.branch, state: g.state, title: g.title, revision: g.revision, chatIds: g.chatIds,
          unseenByUser: await this.unseenByUser(g), progress: progress(g), branchExists: await branchExists(p.root, g.branch),
        });
      }
      const { map } = await this.store.loadMap(p.id);
      out.push({ ...p, hasMap: Object.keys(map.nodes).length > 0, mapUnseenByUser: await this.unseenByUser(map), graphs });
    }
    return out;
  }

  /** History records after the user's last-seen revision that were written by someone else. */
  private async unseenByUser(doc: Doc): Promise<number> {
    const since = doc.seen.user ?? 0;
    if (doc.revision <= since) return 0;
    return (await this.store.readHistory(doc, since)).filter((r) => r.actor !== 'user').length;
  }

  private async hasMap(projectId: string): Promise<boolean> {
    const { map } = await this.store.loadMap(projectId);
    return Object.keys(map.nodes).length > 0;
  }

  // ---------------------------------------------------------------- chats

  async startChat(i: {
    path: string; branch?: string; title: string; client: string; externalId?: string; summary?: string;
  }): Promise<{ chat: Chat; hasArchitectureMap: boolean; graphId: string | null }> {
    const { project, branch: current } = await this.ensureProject(i.path);
    const branch = i.branch ?? current;
    if (branch === null) throw new UserError('Repository is in detached HEAD; pass branch explicitly.');
    const now = new Date().toISOString();
    const chat: Chat = {
      id: newChatId(), projectId: project.id, branch, title: i.title, client: i.client,
      ...(i.externalId !== undefined ? { externalId: i.externalId } : {}),
      ...(i.summary !== undefined ? { summary: i.summary } : {}),
      createdAt: now, updatedAt: now,
    };
    await this.store.saveChat(chat);
    this.events.emit({ type: 'chat.changed', projectId: chat.projectId, chatId: chat.id });
    const active = await this.store.activeGraph(project.id, branch);
    return { chat, hasArchitectureMap: await this.hasMap(project.id), graphId: active?.id ?? null };
  }

  getChat(chatId: string): Promise<Chat> {
    return this.store.readChat(chatId);
  }

  async updateChat(chatId: string, set: { title?: string; summary?: string; branch?: string }): Promise<Chat> {
    await this.store.readChat(chatId); // validates the id before taking a lock on it
    return this.mutex.run(`chat:${chatId}`, async () => {
      const chat = await this.store.readChat(chatId);
      for (const k of ['title', 'summary', 'branch'] as const) if (set[k] !== undefined) chat[k] = set[k];
      chat.updatedAt = new Date().toISOString();
      await this.store.saveChat(chat);
      this.events.emit({ type: 'chat.changed', projectId: chat.projectId, chatId: chat.id });
      return chat;
    });
  }

  async listChats(projectId?: string): Promise<(Chat & { graphId: string | null })[]> {
    const projects = projectId === undefined
      ? await this.store.listProjects()
      : [await this.store.requireProject(projectId)];
    const out: (Chat & { graphId: string | null })[] = [];
    for (const p of projects) {
      const graphs = await this.store.listGraphs(p.id);
      for (const c of await this.store.listChats(p.id)) {
        const g = graphs.find((x) => x.state === 'active' && x.branch === c.branch);
        out.push({ ...c, graphId: g?.id ?? null });
      }
    }
    return out.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
  }

  // ---------------------------------------------------------------- architecture map

  async getMap(projectId: string, actor?: Actor): Promise<ArchitectureMap> {
    await this.store.requireProject(projectId);
    return this.mutex.run(lockKey('architecture', projectId), async () => {
      const { map, stored } = await this.store.loadMap(projectId);
      let dirty = !stored;
      if (actor !== undefined && map.seen[actor] !== map.revision) {
        map.seen[actor] = map.revision;
        dirty = true;
      }
      if (dirty) await this.store.saveDoc(map);
      return map;
    });
  }

  async applyMap(projectId: string, actor: Actor, baseRevision: number, ops: Op[]): Promise<WriteResult> {
    return this.writeMap(projectId, actor, baseRevision, () => ops);
  }

  async deleteInMap(
    projectId: string, actor: Actor, baseRevision: number, ids: string[], childMode: 'cascade' | 'reparent',
  ): Promise<WriteResult> {
    return this.writeMap(projectId, actor, baseRevision, (map) => plan(() => planDelete(map, ids, childMode)));
  }

  private async writeMap(
    projectId: string, actor: Actor, baseRevision: number, opsFor: (map: ArchitectureMap) => Op[],
  ): Promise<WriteResult> {
    await this.store.requireProject(projectId);
    return this.mutex.run(lockKey('architecture', projectId), async () => {
      const { map } = await this.store.loadMap(projectId);
      const res = await this.prepare(map, actor, baseRevision, opsFor(map));
      await this.persist(res.doc, res.record);
      return { revision: res.doc.revision, warnings: res.warnings, violations: [] };
    });
  }

  async setMapStyle(projectId: string, actor: Actor, style: { label?: string; overview?: string }): Promise<void> {
    await this.store.requireProject(projectId);
    await this.mutex.run(lockKey('architecture', projectId), async () => {
      const { map } = await this.store.loadMap(projectId);
      const next = { ...map.style };
      for (const k of ['label', 'overview'] as const) if (style[k] !== undefined) next[k] = style[k];
      map.style = next;
      map.revision += 1;
      await this.persist(map, { revision: map.revision, actor, at: new Date().toISOString(), changes: [] });
    });
  }

  // ---------------------------------------------------------------- graphs

  async graphForChat(chatId: string): Promise<BranchGraph | null> {
    const chat = await this.store.readChat(chatId);
    return this.store.activeGraph(chat.projectId, chat.branch);
  }

  async createGraph(chatId: string, i: { title: string; baseBranch?: string; forkFromGraphId?: string }): Promise<BranchGraph> {
    const chat = await this.store.readChat(chatId);
    const project = await this.store.requireProject(chat.projectId);
    return this.mutex.run(`branch:${project.id}:${chat.branch}`, async () => {
      await this.assertBranchFree(project.id, chat.branch);
      const baseBranch = i.baseBranch ?? ((await branchExists(project.root, 'master')) ? 'master' : 'main');
      const target = { id: newGraphId(), branch: chat.branch, baseBranch, title: i.title, chatId };
      let graph: BranchGraph;
      if (i.forkFromGraphId !== undefined) {
        const src = await this.store.loadGraph(i.forkFromGraphId);
        if (src.projectId !== project.id) throw new UserError(`Unknown graph ${i.forkFromGraphId}`);
        graph = forkGraph(src, target);
      } else {
        graph = {
          id: target.id, projectId: project.id, type: 'graph', branch: target.branch, baseBranch, title: i.title,
          state: 'active', chatIds: [chatId], revision: 0, nodes: {}, edges: {}, layout: {}, seen: {},
        };
      }
      await this.store.saveDoc(graph);
      this.emitChanged(graph, `agent:${chat.client}:${chat.id}`);
      return graph;
    });
  }

  private async assertBranchFree(projectId: string, branch: string, exceptGraphId?: string): Promise<void> {
    const active = await this.store.activeGraph(projectId, branch);
    if (active && active.id !== exceptGraphId) {
      throw new UserError(`Branch ${branch} already has graph ${active.id}; use graph_get/graph_apply.`);
    }
  }

  /**
   * Read a graph. With `actor`, also returns the changes by others since the actor's last read (`previousSeen`)
   * and marks the graph seen for the actor, unless `peek` is set.
   */
  async getGraph(graphId: string, actor?: Actor, opts: { peek?: boolean } = {}): Promise<{
    graph: BranchGraph; map: ArchitectureMap; violations: Violation[]; unseen: ChangeRecord[]; previousSeen: number;
  }> {
    await this.store.graphProject(graphId);
    return this.mutex.run(lockKey('graph', graphId), async () => {
      const graph = await this.store.loadGraph(graphId);
      const { map } = await this.store.loadMap(graph.projectId);
      let unseen: ChangeRecord[] = [];
      let previousSeen = 0;
      if (actor !== undefined) {
        previousSeen = graph.seen[actor] ?? 0;
        unseen = (await this.store.readHistory(graph, previousSeen)).filter((r) => r.actor !== actor);
        if (!opts.peek && graph.seen[actor] !== graph.revision) {
          graph.seen[actor] = graph.revision;
          await this.store.saveDoc(graph);
        }
      }
      return { graph, map, violations: ruleViolations(graph, map), unseen, previousSeen };
    });
  }

  async applyGraph(graphId: string, actor: Actor, baseRevision: number, ops: Op[]): Promise<WriteResult> {
    return this.writeGraph(graphId, actor, baseRevision, () => ops);
  }

  async deleteInGraph(
    graphId: string, actor: Actor, baseRevision: number, ids: string[], childMode: 'cascade' | 'reparent',
  ): Promise<WriteResult> {
    return this.writeGraph(graphId, actor, baseRevision, (graph) => plan(() => planDelete(graph, ids, childMode)));
  }

  private async writeGraph(
    graphId: string, actor: Actor, baseRevision: number, opsFor: (graph: BranchGraph) => Op[],
  ): Promise<WriteResult> {
    await this.store.graphProject(graphId);
    return this.mutex.run(lockKey('graph', graphId), async () => {
      const graph = await this.store.loadGraph(graphId);
      const { map } = await this.store.loadMap(graph.projectId);
      const res = await this.prepare(graph, actor, baseRevision, opsFor(graph), map);
      const chatId = chatIdOf(actor);
      if (chatId !== null && !res.doc.chatIds.includes(chatId)) res.doc.chatIds.push(chatId);
      await this.persist(res.doc, res.record);
      return { revision: res.doc.revision, warnings: res.warnings, violations: ruleViolations(res.doc, map) };
    });
  }

  async promote(graphId: string, actor: Actor, nodeIds: string[]): Promise<{ graph: WriteResult; map: WriteResult }> {
    const projectId = await this.store.graphProject(graphId);
    return this.mutex.run(lockKey('graph', graphId), () =>
      this.mutex.run(lockKey('architecture', projectId), async () => {
        const graph = await this.store.loadGraph(graphId);
        const { map } = await this.store.loadMap(projectId);
        const { mapOps, graphOps } = plan(() => planPromote(graph, map, nodeIds));
        // compute both before writing either, so a failure leaves both docs untouched
        const m = await this.prepare(map, actor, map.revision, mapOps);
        const g = await this.prepare(graph, actor, graph.revision, graphOps, m.doc);
        // both records first: an interrupted promote leaves only orphan records, never a half-applied doc pair
        await this.store.appendHistory(m.record, map);
        await this.store.appendHistory(g.record, graph);
        await this.store.saveDoc(m.doc);
        await this.store.saveDoc(g.doc);
        this.emitChanged(m.doc, actor);
        this.emitChanged(g.doc, actor);
        return {
          graph: { revision: g.doc.revision, warnings: g.warnings, violations: ruleViolations(g.doc, m.doc) },
          map: { revision: m.doc.revision, warnings: m.warnings, violations: [] },
        };
      }));
  }

  async setGraphState(graphId: string, state: 'active' | 'archived'): Promise<void> {
    const g = await this.store.loadGraph(graphId);
    await this.mutex.run(`branch:${g.projectId}:${g.branch}`, () =>
      this.updateGraphMeta(graphId, async (graph) => {
        if (state === 'active') await this.assertBranchFree(graph.projectId, graph.branch, graph.id);
        graph.state = state;
      }));
  }

  async attachGraph(graphId: string, branch: string): Promise<void> {
    const g = await this.store.loadGraph(graphId);
    await this.mutex.run(`branch:${g.projectId}:${branch}`, () =>
      this.updateGraphMeta(graphId, async (graph) => {
        if (graph.state === 'active') await this.assertBranchFree(graph.projectId, branch, graph.id);
        graph.branch = branch;
      }));
  }

  /** Metadata change: no revision bump; emits doc.changed with the unchanged revision so viewers refresh. */
  private updateGraphMeta(graphId: string, mutate: (g: BranchGraph) => Promise<void>): Promise<void> {
    return this.mutex.run(lockKey('graph', graphId), async () => {
      const graph = await this.store.loadGraph(graphId);
      await mutate(graph);
      await this.store.saveDoc(graph);
      this.emitChanged(graph, 'user');
    });
  }

  // ---------------------------------------------------------------- any doc

  /** The graph and the folder its branch's files live in (its worktree, else the project root). */
  private async graphCheckout(graphId: string): Promise<{ dir: string; graph: BranchGraph }> {
    await this.store.graphProject(graphId);
    const graph = await this.store.loadGraph(graphId);
    const project = await this.store.requireProject(graph.projectId);
    return { dir: await checkoutFor(project.root, graph.branch), graph };
  }

  async codeSnippet(graphId: string, ref: string): Promise<Snippet> {
    return snippet((await this.graphCheckout(graphId)).dir, ref);
  }

  async repoInfo(graphId: string): Promise<RepoInfo> {
    const { dir, graph } = await this.graphCheckout(graphId);
    return repoInfo(dir, graph.branch);
  }

  async drift(graphId: string): Promise<Drift> {
    const { dir, graph } = await this.graphCheckout(graphId);
    return drift(dir, graph, await this.store.readHistory(graph, 0));
  }

  async history(docType: DocType, docId: string, sinceRevision?: number): Promise<ChangeRecord[]> {
    return this.store.readHistory(await this.loadDoc(docType, docId), sinceRevision);
  }

  async docAt(docType: DocType, docId: string, revision: number): Promise<Doc> {
    const doc = await this.loadDoc(docType, docId);
    if (!Number.isInteger(revision) || revision < 0 || revision > doc.revision) {
      throw new UserError(`Revision ${revision} does not exist (current ${doc.revision})`);
    }
    return docAtRevision(doc, await this.store.readHistory(doc), revision);
  }

  async setLayout(docType: DocType, docId: string, view: string, positions: DocBase['layout'][string]): Promise<void> {
    await this.updateDoc(docType, docId, (doc) => {
      doc.layout[view] = { ...(Object.hasOwn(doc.layout, view) ? doc.layout[view] : {}), ...positions };
    });
    const projectId = docType === 'graph' ? await this.store.graphProject(docId) : docId;
    this.events.emit({ type: 'doc.layout', projectId, docType, docId });
  }

  async markSeen(docType: DocType, docId: string, actor: Actor, revision: number): Promise<void> {
    await this.updateDoc(docType, docId, (doc) => {
      if (!Number.isInteger(revision) || revision < 0 || revision > doc.revision) {
        throw new UserError(`Revision ${revision} does not exist (current ${doc.revision})`);
      }
      doc.seen[actor] = revision;
    });
  }

  // ---------------------------------------------------------------- internals

  private async loadDoc(docType: DocType, docId: string): Promise<Doc> {
    if (docType === 'graph') return this.store.loadGraph(docId);
    await this.store.requireProject(docId);
    return (await this.store.loadMap(docId)).map;
  }

  /** Non-revision change to a doc under its lock. */
  private async updateDoc(docType: DocType, docId: string, mutate: (doc: Doc) => void): Promise<void> {
    await this.loadDoc(docType, docId); // validates the id before taking a lock on it
    await this.mutex.run(lockKey(docType, docId), async () => {
      const doc = await this.loadDoc(docType, docId);
      mutate(doc);
      await this.store.saveDoc(doc);
    });
  }

  /** Optimistic-concurrency check + apply, without persisting. Must run under the doc's lock. */
  private async prepare<D extends Doc>(
    doc: D, actor: Actor, baseRevision: number, ops: Op[], archMap?: ArchitectureMap,
  ): Promise<Applied<D>> {
    if (baseRevision > doc.revision) {
      throw new UserError(`baseRevision ${baseRevision} is ahead of current revision ${doc.revision}`);
    }
    const conflicts = findConflicts(ops, await this.store.readHistory(doc, baseRevision));
    if (conflicts.length > 0) {
      throw new UserError([
        ...conflicts.map((c) => `op #${c.opIndex} ${c.elementId} [${c.fields.join(', ')}]: ${c.reason}`),
        `Current revision is ${doc.revision}. Re-read with graph_get/graph_changes and retry.`,
      ].join('\n'));
    }
    try {
      return applyOps(doc, ops, actor, archMap ? { archMap } : {});
    } catch (e) {
      throw e instanceof OpError ? opUserError(e) : e;
    }
  }

  /** History before doc: a crash in between leaves an orphan record (ignored), never an unrecorded revision. */
  private async persist(doc: Doc, record: ChangeRecord): Promise<void> {
    await this.store.appendHistory(record, doc);
    await this.store.saveDoc(doc);
    this.emitChanged(doc, record.actor);
  }

  private emitChanged(doc: Doc, actor: Actor): void {
    this.events.emit({ type: 'doc.changed', projectId: doc.projectId, docType: doc.type, docId: doc.id, revision: doc.revision, actor });
  }
}
