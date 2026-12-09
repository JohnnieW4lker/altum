import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { Actor } from '@altum/core';
import { Workspace, type AltumEvent } from '../src/workspace.js';
import { projectSlug } from '../src/ids.js';
import { UserError } from '../src/errors.js';
import { makeFixture, git, op } from './fixtures.js';

let fx: ReturnType<typeof makeFixture>;
let ws: Workspace;

beforeEach(() => {
  fx = makeFixture();
  ws = new Workspace({ home: fx.home });
});
afterEach(() => fx.cleanup());

const agent = (chatId: string, client = 'claude-code'): Actor => `agent:${client}:${chatId}`;
const start = (title = 'chat', client = 'claude-code') =>
  ws.startChat({ path: fx.repo, title, client });
const reject = (p: Promise<unknown>) => p.then(() => { throw new Error('expected rejection'); }, (e: Error) => e);

/** Chat + graph on feat/x. */
async function setup() {
  const { chat } = await start();
  const graph = await ws.createGraph(chat.id, { title: 'Invoices' });
  return { chat, graph, actor: agent(chat.id) };
}

describe('projects & chats', () => {
  it('a git worktree belongs to the main repo project, with the worktree branch', async () => {
    const wt = path.join(path.dirname(fx.repo), 'wt');
    git(fx.repo, 'worktree', 'add', '-b', 'feat/wt', wt);
    const main = await ws.ensureProject(path.join(fx.repo, 'sub'));
    const other = await ws.ensureProject(path.join(wt, 'sub'));
    expect(other.project).toEqual(main.project);
    expect(other.project.id).toBe(projectSlug(fx.repo));
    expect(other.project.root).toBe(fx.repo);
    expect(main.branch).toBe('feat/x');
    expect(other.branch).toBe('feat/wt');
  });

  it('start chat in subdir → branch from git, project slug from root', async () => {
    const { chat, hasArchitectureMap, graphId } = await ws.startChat({ path: path.join(fx.repo, 'sub'), title: 't', client: 'codex' });
    expect(chat.branch).toBe('feat/x');
    expect(chat.id).toMatch(/^c_[a-z0-9]+$/);
    expect(hasArchitectureMap).toBe(false);
    expect(graphId).toBeNull();
    const [p] = await ws.listProjects();
    expect(fs.realpathSync(p!.root)).toBe(fx.repo);
    expect(chat.projectId).toBe(projectSlug(p!.root));
    expect(p!.id).toBe(chat.projectId);
    expect(await ws.getChat(chat.id)).toEqual(chat);
  });

  it('getChat unknown → exact message', async () => {
    const e = await reject(ws.getChat('c_nope'));
    expect(e).toBeInstanceOf(UserError);
    expect(e.message).toBe('Unknown chat c_nope. Call chat_start first and keep the returned chatId.');
    expect((await reject(ws.getChat('../../x'))).message).toBe('Unknown chat ../../x. Call chat_start first and keep the returned chatId.');
  });

  it('detached HEAD without branch → exact message', async () => {
    git(fx.repo, 'checkout', '--detach');
    const e = await reject(start());
    expect(e).toBeInstanceOf(UserError);
    expect(e.message).toBe('Repository is in detached HEAD; pass branch explicitly.');
    const { chat } = await ws.startChat({ path: fx.repo, title: 't', client: 'c', branch: 'feat/x' });
    expect(chat.branch).toBe('feat/x');
  });

  it('second chat on same branch gets the same graphId; listChats newest first with graphId', async () => {
    const { graph } = await setup();
    const second = await start('second', 'codex');
    expect(second.graphId).toBe(graph.id);
    await ws.updateChat(second.chat.id, { summary: 'later' });
    const list = await ws.listChats();
    expect(list.map((c) => c.id)[0]).toBe(second.chat.id);
    expect(list.every((c) => c.graphId === graph.id)).toBe(true);
  });

  it('unknown ids', async () => {
    expect((await reject(ws.getGraph('g_nope'))).message).toBe('Unknown graph g_nope');
    expect((await reject(ws.getMap('nope-123'))).message).toBe('Unknown project nope-123');
    expect((await reject(ws.getMap('../x'))).message).toBe('Unknown project ../x');
  });
});

describe('graphs', () => {
  it('concurrent createGraph on same branch → exactly one wins', async () => {
    const a = await start('a');
    const b = await start('b', 'codex');
    const res = await Promise.allSettled([
      ws.createGraph(a.chat.id, { title: 'A' }),
      ws.createGraph(b.chat.id, { title: 'B' }),
    ]);
    const ok = res.filter((r) => r.status === 'fulfilled') as PromiseFulfilledResult<{ id: string }>[];
    const bad = res.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect(bad[0]!.reason.message).toBe(`Branch feat/x already has graph ${ok[0]!.value.id}; use graph_get/graph_apply.`);
    const dir = path.join(fx.home, 'projects', a.chat.projectId, 'graphs');
    expect(fs.readdirSync(dir)).toEqual([ok[0]!.value.id]);
  });

  it('createGraph defaults baseBranch to master and records the chat', async () => {
    const { chat, graph } = await setup();
    expect(graph.baseBranch).toBe('master');
    expect(graph.chatIds).toEqual([chat.id]);
    expect(await ws.graphForChat(chat.id)).toEqual(graph);
  });

  it('stale writes: different field applies, same field conflicts', async () => {
    const { graph, actor } = await setup();
    const r1 = await ws.applyGraph(graph.id, 'user', 0, [op.add({ id: 'order', kind: 'module', name: 'Order' })]);
    expect(r1.revision).toBe(1);
    const r2 = await ws.applyGraph(graph.id, 'user', 1, [op.set('order', { status: 'approved' })]);
    expect(r2.revision).toBe(2);
    const r3 = await ws.applyGraph(graph.id, actor, 1, [op.set('order', { description: 'Orders' })]);
    expect(r3.revision).toBe(3);
    const e = await reject(ws.applyGraph(graph.id, actor, 1, [op.set('order', { status: 'done' })]));
    expect(e).toBeInstanceOf(UserError);
    expect(e.message).toContain('op #0 order [status]');
    expect(e.message).toContain('Current revision is 3. Re-read with graph_get/graph_changes and retry.');
    expect((await ws.getGraph(graph.id)).graph.revision).toBe(3);
  });

  it('baseRevision ahead and OpError become UserErrors', async () => {
    const { graph } = await setup();
    expect((await reject(ws.applyGraph(graph.id, 'user', 5, [op.add({ id: 'a', kind: 'module', name: 'A' })]))).message)
      .toBe('baseRevision 5 is ahead of current revision 0');
    const e = await reject(ws.applyGraph(graph.id, 'user', 0, [op.set('ghost', { name: 'x' })]));
    expect(e).toBeInstanceOf(UserError);
    expect(e.message).toBe("op #0 (updateNode): node 'ghost' not found");
  });

  it('removing a map node leaves graphs writable; dangling arch refs become warnings', async () => {
    const { graph, chat } = await setup();
    const pid = chat.projectId;
    await ws.applyMap(pid, 'user', 0, [op.add({ id: 'dom', kind: 'layer', name: 'Domain' })]);
    await ws.applyGraph(graph.id, 'user', 0, [
      op.add({ id: 'inv', kind: 'class', name: 'Invoice', parentId: 'arch:dom' }),
      op.add({ id: 'other', kind: 'module', name: 'Other' }),
    ]);
    await ws.applyMap(pid, 'user', 1, [{ op: 'removeNode', id: 'dom' }]);
    const r = await ws.applyGraph(graph.id, 'user', 1, [op.set('other', { description: 'x' })]);
    expect(r.revision).toBe(2);
    expect(r.warnings.map((w) => w.message)).toContain("node 'inv' references unknown architecture node 'arch:dom'");
  });

  it('applyGraph adds acting chat to chatIds', async () => {
    const { graph } = await setup();
    const other = await start('other', 'codex');
    await ws.applyGraph(graph.id, agent(other.chat.id, 'codex'), 0, [op.add({ id: 'a', kind: 'module', name: 'A' })]);
    expect((await ws.getGraph(graph.id)).graph.chatIds).toContain(other.chat.id);
  });

  it('getGraph unseen: others\' records once, then empty', async () => {
    const { graph, actor } = await setup();
    await ws.applyGraph(graph.id, actor, 0, [op.add({ id: 'a', kind: 'module', name: 'A' })]);
    await ws.applyGraph(graph.id, 'user', 1, [op.set('a', { description: 'x' })]);
    await ws.applyGraph(graph.id, 'user', 2, [op.set('a', { status: 'approved' })]);
    const first = await ws.getGraph(graph.id, actor);
    expect(first.unseen.map((r) => [r.revision, r.actor])).toEqual([[2, 'user'], [3, 'user']]);
    expect(first.graph.seen[actor]).toBe(3);
    expect(first.graph.revision).toBe(3);
    expect((await ws.getGraph(graph.id, actor)).unseen).toEqual([]);
    expect((await ws.getGraph(graph.id)).unseen).toEqual([]);
    await ws.applyGraph(graph.id, 'user', 3, [op.set('a', { name: 'B' })]);
    await ws.markSeen('graph', graph.id, actor, 4);
    expect((await ws.getGraph(graph.id, actor)).unseen).toEqual([]);
    expect((await reject(ws.markSeen('graph', graph.id, actor, 9))).message).toBe('Revision 9 does not exist (current 4)');
  });

  it('violation returned when map has may-not-depend-on', async () => {
    const { chat, graph, actor } = await setup();
    await ws.applyMap(chat.projectId, actor, 0, [
      op.add({ id: 'api', kind: 'module', name: 'API', rules: [{ type: 'may-not-depend-on', target: 'db' }] }),
      op.add({ id: 'db', kind: 'module', name: 'DB' }),
    ]);
    const r = await ws.applyGraph(graph.id, actor, 0, [
      op.add({ id: 'ctl', kind: 'class', name: 'Ctl', parentId: 'arch:api' }),
      op.add({ id: 'repo', kind: 'class', name: 'Repo', parentId: 'arch:db' }),
      op.edge({ id: 'e1', from: 'ctl', to: 'repo', kind: 'depends-on' }),
    ]);
    expect(r.violations).toHaveLength(1);
    expect(r.violations[0]!.edgeId).toBe('e1');
    expect((await ws.getGraph(graph.id)).violations).toHaveLength(1);
  });

  it('setLayout does not change revision or history', async () => {
    const { graph } = await setup();
    await ws.applyGraph(graph.id, 'user', 0, [op.add({ id: 'a', kind: 'module', name: 'A' })]);
    await ws.setLayout('graph', graph.id, 'main', { a: { x: 1, y: 2 } });
    await ws.setLayout('graph', graph.id, 'main', { b: { x: 3, y: 4 } });
    const g = (await ws.getGraph(graph.id)).graph;
    expect(g.revision).toBe(1);
    expect(g.layout.main).toEqual({ a: { x: 1, y: 2 }, b: { x: 3, y: 4 } });
    expect(await ws.history('graph', graph.id)).toHaveLength(1);
  });

  it('deleteInGraph: done → removed, proposed → gone', async () => {
    const { graph } = await setup();
    await ws.applyGraph(graph.id, 'user', 0, [
      op.add({ id: 'd', kind: 'module', name: 'D', status: 'done' }),
      op.add({ id: 'p', kind: 'module', name: 'P' }),
    ]);
    const r = await ws.deleteInGraph(graph.id, 'user', 1, ['d', 'p'], 'cascade');
    expect(r.revision).toBe(2);
    const g = (await ws.getGraph(graph.id)).graph;
    expect(g.nodes.d!.status).toBe('removed');
    expect(Object.hasOwn(g.nodes, 'p')).toBe(false);
    expect((await reject(ws.deleteInGraph(graph.id, 'user', 2, ['zz'], 'cascade'))).message).toBe('Unknown element zz');
  });

  it('promote moves module into map and re-parents children', async () => {
    const { chat, graph, actor } = await setup();
    await ws.applyGraph(graph.id, actor, 0, [
      op.add({ id: 'billing', kind: 'module', name: 'Billing' }),
      op.add({ id: 'inv', kind: 'class', name: 'Invoice', parentId: 'billing' }),
    ]);
    const r = await ws.promote(graph.id, 'user', ['billing']);
    expect(r.graph.revision).toBe(2);
    expect(r.map.revision).toBe(1);
    const { graph: g, map } = await ws.getGraph(graph.id);
    expect(Object.hasOwn(map.nodes, 'billing')).toBe(true);
    expect(Object.hasOwn(g.nodes, 'billing')).toBe(false);
    expect(g.nodes.inv!.parentId).toBe('arch:billing');
    expect((await ws.getMap(chat.projectId)).revision).toBe(1);
  });

  it('docAt and history', async () => {
    const { graph } = await setup();
    await ws.applyGraph(graph.id, 'user', 0, [op.add({ id: 'a', kind: 'module', name: 'A' })]);
    await ws.applyGraph(graph.id, 'user', 1, [op.set('a', { name: 'B' })]);
    expect((await ws.docAt('graph', graph.id, 1)).nodes.a!.name).toBe('A');
    expect((await ws.history('graph', graph.id, 1)).map((r) => r.revision)).toEqual([2]);
    expect((await reject(ws.docAt('graph', graph.id, 9))).message).toBe('Revision 9 does not exist (current 2)');
  });

  it('corrupt graph file fails only that graph', async () => {
    const { chat, graph } = await setup();
    await ws.setGraphState(graph.id, 'archived');
    const other = await ws.createGraph(chat.id, { title: 'Second' });
    const file = path.join(fx.home, 'projects', chat.projectId, 'graphs', graph.id, 'graph.json');
    fs.writeFileSync(file, '{oops');
    const e = await reject(ws.getGraph(graph.id));
    expect(e.message).toBe(`Graph ${graph.id} file is corrupt (${file}); other graphs still work.`);
    expect((await ws.getGraph(other.id)).graph.id).toBe(other.id);
    expect((await ws.listProjects())[0]!.graphs.map((g) => g.id)).toEqual([other.id]);
  });

  it('doc save failing after history append: doc unchanged, orphan ignored, retry clean', async () => {
    const { graph } = await setup();
    await ws.applyGraph(graph.id, 'user', 0, [op.add({ id: 'a', kind: 'module', name: 'A' })]);
    const store = (ws as unknown as { store: { saveDoc: (d: unknown) => Promise<void> } }).store;
    const real = store.saveDoc.bind(store);
    store.saveDoc = async () => { throw new Error('disk full'); };
    await expect(ws.applyGraph(graph.id, 'user', 1, [op.set('a', { name: 'B' })])).rejects.toThrow('disk full');
    store.saveDoc = real;
    const g = (await ws.getGraph(graph.id)).graph;
    expect(g.revision).toBe(1);
    expect(g.nodes.a!.name).toBe('A');
    expect((await ws.history('graph', graph.id)).map((r) => r.revision)).toEqual([1]);
    // a stale same-field write is not falsely rejected by the orphan record
    const r = await ws.applyGraph(graph.id, 'user', 1, [op.set('a', { name: 'C' })]);
    expect(r.revision).toBe(2);
    const file = path.join(fx.home, 'projects', graph.projectId, 'graphs', graph.id, 'history.jsonl');
    const revs = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l).revision);
    expect(revs).toEqual([1, 2]);
    expect((await ws.history('graph', graph.id))[1]!.changes[0]!.after).toMatchObject({ name: 'C' });
  });

  it('history append failing: doc stays at old revision', async () => {
    const { graph } = await setup();
    await ws.applyGraph(graph.id, 'user', 0, [op.add({ id: 'a', kind: 'module', name: 'A' })]);
    const store = (ws as unknown as { store: { appendHistory: (...a: unknown[]) => Promise<void> } }).store;
    const real = store.appendHistory.bind(store);
    store.appendHistory = async () => { throw new Error('io'); };
    await expect(ws.applyGraph(graph.id, 'user', 1, [op.set('a', { name: 'B' })])).rejects.toThrow('io');
    store.appendHistory = real;
    expect((await ws.getGraph(graph.id)).graph.revision).toBe(1);
    expect((await ws.applyGraph(graph.id, 'user', 1, [op.set('a', { name: 'C' })])).revision).toBe(2);
  });

  it('orphan record left on disk by a crash is replaced, not duplicated', async () => {
    const { graph } = await setup();
    await ws.applyGraph(graph.id, 'user', 0, [op.add({ id: 'a', kind: 'module', name: 'A' })]);
    const file = path.join(fx.home, 'projects', graph.projectId, 'graphs', graph.id, 'history.jsonl');
    const orphan = { revision: 2, actor: 'user', at: new Date().toISOString(), changes: [{ target: 'node', id: 'a', action: 'update', fields: ['status'] }] };
    fs.appendFileSync(file, JSON.stringify(orphan) + '\n');
    expect((await ws.history('graph', graph.id)).map((r) => r.revision)).toEqual([1]);
    expect((await ws.applyGraph(graph.id, 'user', 1, [op.set('a', { status: 'approved' })])).revision).toBe(2);
    const revs = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l).revision);
    expect(revs).toEqual([1, 2]);
  });

  it('promote interrupted before docs are saved leaves both docs untouched; retry works', async () => {
    const { graph } = await setup();
    await ws.applyGraph(graph.id, 'user', 0, [op.add({ id: 'billing', kind: 'module', name: 'Billing' })]);
    const store = (ws as unknown as { store: { saveDoc: (d: unknown) => Promise<void> } }).store;
    const real = store.saveDoc.bind(store);
    store.saveDoc = async () => { throw new Error('crash'); };
    await expect(ws.promote(graph.id, 'user', ['billing'])).rejects.toThrow('crash');
    store.saveDoc = real;
    const before = await ws.getGraph(graph.id);
    expect(before.graph.revision).toBe(1);
    expect(Object.hasOwn(before.map.nodes, 'billing')).toBe(false);
    const r = await ws.promote(graph.id, 'user', ['billing']);
    expect([r.graph.revision, r.map.revision]).toEqual([2, 1]);
    expect((await ws.history('architecture', graph.projectId)).map((x) => x.revision)).toEqual([1]);
    expect((await ws.history('graph', graph.id)).map((x) => x.revision)).toEqual([1, 2]);
  });

  it('fresh Workspace finds chats and graphs by id from disk', async () => {
    const { chat, graph } = await setup();
    const ws2 = new Workspace({ home: fx.home });
    expect((await ws2.getChat(chat.id)).id).toBe(chat.id);
    expect((await ws2.getGraph(graph.id)).graph.id).toBe(graph.id);
  });
});

describe('map', () => {
  it('getMap creates empty map; setMapStyle bumps revision with empty record', async () => {
    const { chat } = await start();
    const m = await ws.getMap(chat.projectId);
    expect(m.revision).toBe(0);
    expect(m.nodes).toEqual({});
    await ws.setMapStyle(chat.projectId, 'user', { label: 'Hexagonal' });
    const m2 = await ws.getMap(chat.projectId);
    expect(m2.revision).toBe(1);
    expect(m2.style).toEqual({ label: 'Hexagonal' });
    const h = await ws.history('architecture', chat.projectId);
    expect(h.map((r) => [r.revision, r.changes])).toEqual([[1, []]]);
  });

  it('hasArchitectureMap after mapping', async () => {
    const { chat } = await start();
    await ws.applyMap(chat.projectId, agent(chat.id), 0, [op.add({ id: 'api', kind: 'module', name: 'API' })]);
    expect((await start('again')).hasArchitectureMap).toBe(true);
    expect((await ws.listProjects())[0]!.hasMap).toBe(true);
  });
});

describe('map delete & unseen counts', () => {
  const seedMap = async (pid: string, childStatus: 'proposed' | 'done' = 'proposed') => {
    await ws.applyMap(pid, 'user', 0, [
      op.add({ id: 'domain', kind: 'module', name: 'Domain' }),
      op.add({ id: 'orders', kind: 'module', name: 'Orders', parentId: 'domain', status: childStatus }),
    ]);
  };

  it('deleteInMap cascade removes a proposed subtree', async () => {
    const { chat } = await start();
    await seedMap(chat.projectId);
    const r = await ws.deleteInMap(chat.projectId, 'user', 1, ['domain'], 'cascade');
    expect(r.revision).toBe(2);
    expect((await ws.getMap(chat.projectId)).nodes).toEqual({});
  });

  it('deleteInMap marks a done child removed', async () => {
    const { chat } = await start();
    await seedMap(chat.projectId, 'done');
    await ws.deleteInMap(chat.projectId, 'user', 1, ['domain'], 'cascade');
    const m = await ws.getMap(chat.projectId);
    expect(m.nodes.orders!.status).toBe('removed');
  });

  it('deleteInMap with a stale base and a conflicting change throws the conflict', async () => {
    const { chat } = await start();
    await seedMap(chat.projectId);
    await ws.applyMap(chat.projectId, 'user', 1, [op.set('orders', { name: 'Orders2' })]);
    const e = await reject(ws.deleteInMap(chat.projectId, 'user', 1, ['orders'], 'cascade'));
    expect(e).toBeInstanceOf(UserError);
    expect(e.message).toContain('Current revision is 2');
  });

  it('listProjects reports unseen counts and graph metadata', async () => {
    const { chat, graph, actor } = await setup();
    await ws.applyGraph(graph.id, actor, 0, [op.add({ id: 'a', kind: 'module', name: 'A' })]);
    await ws.applyGraph(graph.id, actor, 1, [op.add({ id: 'b', kind: 'module', name: 'B' })]);
    await ws.applyGraph(graph.id, 'user', 2, [op.add({ id: 'c', kind: 'module', name: 'C' })]);
    await ws.applyMap(chat.projectId, actor, 0, [op.add({ id: 'api', kind: 'module', name: 'API' })]);
    let [p] = await ws.listProjects();
    expect(p!.mapUnseenByUser).toBe(1);
    expect(p!.graphs[0]).toMatchObject({ title: 'Invoices', revision: 3, chatIds: [chat.id], unseenByUser: 2 });
    await ws.markSeen('graph', graph.id, 'user', 3);
    await ws.markSeen('architecture', chat.projectId, 'user', 1);
    [p] = await ws.listProjects();
    expect(p!.graphs[0]!.unseenByUser).toBe(0);
    expect(p!.mapUnseenByUser).toBe(0);
  });
});

describe('events', () => {
  it('doc.changed once per successful write with correct revision', async () => {
    const { graph, actor } = await setup();
    const events: AltumEvent[] = [];
    const off = ws.events.on((e) => events.push(e));
    ws.events.on(() => { throw new Error('listener boom'); });
    await ws.applyGraph(graph.id, actor, 0, [op.add({ id: 'a', kind: 'module', name: 'A' })]);
    await ws.applyGraph(graph.id, 'user', 1, [op.set('a', { status: 'approved' })]);
    await reject(ws.applyGraph(graph.id, actor, 1, [op.set('a', { status: 'done' })]));
    await ws.setLayout('graph', graph.id, 'main', { a: { x: 0, y: 0 } });
    const changed = events.filter((e) => e.type === 'doc.changed');
    expect(changed).toEqual([
      { type: 'doc.changed', projectId: graph.projectId, docType: 'graph', docId: graph.id, revision: 1, actor },
      { type: 'doc.changed', projectId: graph.projectId, docType: 'graph', docId: graph.id, revision: 2, actor: 'user' },
    ]);
    expect(events.filter((e) => e.type === 'doc.layout')).toHaveLength(1);
    off();
    await ws.applyGraph(graph.id, 'user', 2, [op.set('a', { name: 'B' })]);
    expect(events.filter((e) => e.type === 'doc.changed')).toHaveLength(2);
  });
});
