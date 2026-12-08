import fs from 'node:fs/promises';
import path from 'node:path';
import type { ArchitectureMap, BranchGraph, ChangeRecord, Doc, DocType } from '@altum/core';
import { archDir, chatFile, graphDir, projectDir, projectsDir } from './paths.js';
import { appendHistory, listJson, readHistory, readJson, writeJsonAtomic } from './store.js';
import { CorruptFileError, UserError } from './errors.js';

export interface Project { id: string /*slug*/; name: string; root: string; createdAt: string }
export interface Chat {
  id: string; projectId: string; branch: string; title: string; client: string;
  externalId?: string; summary?: string; createdAt: string; updatedAt: string;
}

const CHAT_ID = /^c_[a-z0-9]+$/;
const GRAPH_ID = /^g_[a-z0-9]+$/;
let tmpCounter = 0;
const SLUG = /^[a-z0-9][a-z0-9-]*$/;

export const unknownChat = (id: string) =>
  new UserError(`Unknown chat ${id}. Call chat_start first and keep the returned chatId.`);
const unknownGraph = (id: string) => new UserError(`Unknown graph ${id}`);
const unknownProject = (id: string) => new UserError(`Unknown project ${id}`);

async function readdirOrEmpty(dir: string): Promise<string[]> {
  try {
    return (await fs.readdir(dir)).sort();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
}

export function emptyMap(projectId: string): ArchitectureMap {
  return { id: projectId, projectId, type: 'architecture', revision: 0, nodes: {}, edges: {}, layout: {}, seen: {} };
}

/** File layout under the altum home, id validation and id → project lookup. No locking here. */
export class WorkspaceStore {
  private chatIndex = new Map<string, string>();
  private graphIndex = new Map<string, string>();

  constructor(readonly home: string) {}

  // ---- paths
  private projectFile = (slug: string) => path.join(projectDir(slug, this.home), 'project.json');
  private mapFile = (slug: string) => path.join(archDir(slug, this.home), 'map.json');
  private graphFile = (slug: string, id: string) => path.join(graphDir(slug, id, this.home), 'graph.json');
  private chatPath = (slug: string, id: string) => chatFile(slug, id, this.home);
  private historyFile(doc: { type: DocType; projectId: string; id: string }): string {
    const dir = doc.type === 'graph' ? graphDir(doc.projectId, doc.id, this.home) : archDir(doc.projectId, this.home);
    return path.join(dir, 'history.jsonl');
  }

  // ---- projects
  readProject(slug: string): Promise<Project | undefined> {
    return readJson<Project>(this.projectFile(slug));
  }
  async saveProject(p: Project): Promise<void> {
    await writeJsonAtomic(this.projectFile(p.id), p);
  }
  async requireProject(id: string): Promise<Project> {
    const p = SLUG.test(id) ? await this.readProject(id) : undefined;
    if (!p) throw unknownProject(id);
    return p;
  }
  async listProjects(): Promise<Project[]> {
    const out: Project[] = [];
    for (const slug of await readdirOrEmpty(projectsDir(this.home))) {
      if (!SLUG.test(slug)) continue;
      const p = await this.readProject(slug).catch(() => undefined);
      if (p) out.push(p);
    }
    return out;
  }

  // ---- id → project index (lazy, rescanned once on a miss)
  private async rescan(): Promise<void> {
    for (const slug of await readdirOrEmpty(projectsDir(this.home))) {
      if (!SLUG.test(slug)) continue;
      for (const n of await readdirOrEmpty(path.join(projectDir(slug, this.home), 'chats'))) {
        const id = n.replace(/\.json$/, '');
        if (n.endsWith('.json') && CHAT_ID.test(id)) this.chatIndex.set(id, slug);
      }
      for (const id of await readdirOrEmpty(path.join(projectDir(slug, this.home), 'graphs'))) {
        if (GRAPH_ID.test(id)) this.graphIndex.set(id, slug);
      }
    }
  }
  private async lookup(index: Map<string, string>, re: RegExp, id: string): Promise<string | undefined> {
    if (!re.test(id)) return undefined;
    if (!index.has(id)) await this.rescan();
    return index.get(id);
  }

  // ---- chats
  async readChat(id: string): Promise<Chat> {
    const slug = await this.lookup(this.chatIndex, CHAT_ID, id);
    const chat = slug === undefined ? undefined : await readJson<Chat>(this.chatPath(slug, id));
    if (!chat) throw unknownChat(id);
    return chat;
  }
  async saveChat(chat: Chat): Promise<void> {
    await writeJsonAtomic(this.chatPath(chat.projectId, chat.id), chat);
    this.chatIndex.set(chat.id, chat.projectId);
  }
  listChats(slug: string): Promise<Chat[]> {
    return listJson<Chat>(path.join(projectDir(slug, this.home), 'chats'));
  }

  // ---- graphs
  async graphProject(id: string): Promise<string> {
    const slug = await this.lookup(this.graphIndex, GRAPH_ID, id);
    if (slug === undefined) throw unknownGraph(id);
    return slug;
  }
  async loadGraph(id: string): Promise<BranchGraph> {
    const slug = await this.graphProject(id);
    const file = this.graphFile(slug, id);
    let g: BranchGraph | undefined;
    try {
      g = await readJson<BranchGraph>(file);
    } catch (e) {
      if (e instanceof CorruptFileError) {
        throw new UserError(`Graph ${id} file is corrupt (${file}); other graphs still work.`);
      }
      throw e;
    }
    if (!g) throw unknownGraph(id);
    return g;
  }
  /** All readable graphs of a project; corrupt ones are skipped. */
  async listGraphs(slug: string): Promise<BranchGraph[]> {
    const out: BranchGraph[] = [];
    for (const id of await readdirOrEmpty(path.join(projectDir(slug, this.home), 'graphs'))) {
      if (!GRAPH_ID.test(id)) continue;
      this.graphIndex.set(id, slug);
      const g = await readJson<BranchGraph>(this.graphFile(slug, id)).catch(() => undefined);
      if (g) out.push(g);
    }
    return out;
  }
  async activeGraph(slug: string, branch: string): Promise<BranchGraph | null> {
    return (await this.listGraphs(slug)).find((g) => g.state === 'active' && g.branch === branch) ?? null;
  }

  // ---- maps
  /** The stored map, or an unsaved empty one. */
  async loadMap(slug: string): Promise<{ map: ArchitectureMap; stored: boolean }> {
    const m = await readJson<ArchitectureMap>(this.mapFile(slug));
    return m ? { map: m, stored: true } : { map: emptyMap(slug), stored: false };
  }

  // ---- docs (graph or map)
  async saveDoc(doc: Doc): Promise<void> {
    if (doc.type === 'graph') {
      await writeJsonAtomic(this.graphFile(doc.projectId, doc.id), doc);
      this.graphIndex.set(doc.id, doc.projectId);
    } else {
      await writeJsonAtomic(this.mapFile(doc.projectId), doc);
    }
  }
  /**
   * History is appended before the doc is saved, so records newer than the saved doc are orphans of
   * an interrupted write. They are dropped from the file before appending `rec` (revision doc.revision + 1).
   */
  async appendHistory(rec: ChangeRecord, doc: Doc): Promise<void> {
    const file = this.historyFile(doc);
    const all = await readHistory(file);
    if (all.some((r) => r.revision >= rec.revision)) {
      const kept = all.filter((r) => r.revision < rec.revision);
      const tmp = `${file}.${process.pid}.${tmpCounter++}.tmp`;
      await fs.writeFile(tmp, kept.map((r) => JSON.stringify(r) + '\n').join(''));
      await fs.rename(tmp, file);
    }
    await appendHistory(file, rec);
  }
  /** Records up to the saved doc's revision (orphans of interrupted writes are ignored). */
  async readHistory(doc: Doc, sinceRevision?: number): Promise<ChangeRecord[]> {
    return (await readHistory(this.historyFile(doc), sinceRevision)).filter((r) => r.revision <= doc.revision);
  }
}
