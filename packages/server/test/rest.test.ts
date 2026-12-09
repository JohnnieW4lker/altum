import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { FastifyInstance } from 'fastify';
import { Workspace } from '../src/workspace.js';
import { buildApp } from '../src/http/app.js';
import { opSchema } from '../src/http/schemas.js';
import { makeFixture } from './fixtures.js';

let fx: ReturnType<typeof makeFixture>;
let ws: Workspace;
let app: FastifyInstance;
let graphId: string;

beforeEach(async () => {
  fx = makeFixture();
  ws = new Workspace({ home: fx.home });
  app = await buildApp(ws);
  const { chat } = await ws.startChat({ path: fx.repo, title: 't', client: 'test' });
  graphId = (await ws.createGraph(chat.id, { title: 'g' })).id;
});
afterEach(async () => { await app.close(); fx.cleanup(); });

const addA = { baseRevision: 0, ops: [{ op: 'addNode', node: { id: 'a', kind: 'class', name: 'A' } }] };
const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, payload: payload as object });

describe('http', () => {
  it('health', async () => {
    const r = await app.inject('/api/health');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ ok: true, name: 'altum', version: '0.1.0', pid: process.pid });
  });

  it('applies ops and returns the revision; graph get returns graph/map/violations', async () => {
    const r = await post(`/api/graphs/${graphId}/ops`, addA);
    expect(r.statusCode).toBe(200);
    expect(r.json().revision).toBe(1);
    const g = (await app.inject(`/api/graphs/${graphId}`)).json();
    expect(Object.keys(g).sort()).toEqual(['graph', 'map', 'previousSeen', 'unseen', 'violations']);
    expect(g.graph.nodes.a.name).toBe('A');
  });

  it('GET graph peeks at unseen changes without marking them seen; POST seen marks', async () => {
    const { chat } = await ws.startChat({ path: fx.repo, title: 'a', client: 'codex' });
    await ws.applyGraph(graphId, `agent:codex:${chat.id}`, 0, addA.ops as never);
    await post(`/api/graphs/${graphId}/ops`, { baseRevision: 1, ops: [{ op: 'updateNode', id: 'a', set: { name: 'Mine' } }] });
    for (let i = 0; i < 2; i++) {
      const g = (await app.inject(`/api/graphs/${graphId}`)).json();
      expect(g.previousSeen).toBe(0);
      expect(g.unseen.map((r: { revision: number; actor: string }) => [r.revision, r.actor]))
        .toEqual([[1, `agent:codex:${chat.id}`]]);
      expect(g.graph.seen.user).toBeUndefined();
    }
    expect((await post(`/api/graph/${graphId}/seen`, { revision: 2 })).statusCode).toBe(200);
    const g = (await app.inject(`/api/graphs/${graphId}`)).json();
    expect(g.previousSeen).toBe(2);
    expect(g.unseen).toEqual([]);
  });

  it('bad op body -> 400 with zod message; null on non-clearable field rejected', async () => {
    const r = await post(`/api/graphs/${graphId}/ops`, { baseRevision: 0, ops: [{ op: 'addNode', node: { id: 'a', kind: 'nope', name: 'A' } }] });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toContain('kind');
    const bad = { op: 'updateNode', id: 'a', set: { name: null } };
    expect(opSchema.safeParse(bad).success).toBe(false);
    expect(opSchema.safeParse({ op: 'updateNode', id: 'a', set: { codeRef: null, parentId: null } }).success).toBe(true);
    expect(opSchema.safeParse({ op: 'updateNode', id: 'a', set: { bogus: 1 } }).success).toBe(false);
  });

  it('element ids must match the id pattern (no __proto__, arch: prefix, spaces, >100 chars)', () => {
    const addNode = (id: string) => opSchema.safeParse({ op: 'addNode', node: { id, kind: 'class', name: 'X' } }).success;
    const addEdge = (id: string) => opSchema.safeParse({ op: 'addEdge', edge: { id, from: 'a', to: 'b', kind: 'calls' } }).success;
    for (const bad of ['__proto__', 'arch:x', '', 'a b', '-a', 'x'.repeat(101)]) {
      expect(addNode(bad), bad).toBe(false);
      expect(addEdge(bad), bad).toBe(false);
    }
    for (const ok of ['a', 'Order_1', 'billing.invoice-v2', 'x'.repeat(100)]) {
      expect(addNode(ok), ok).toBe(true);
      expect(addEdge(ok), ok).toBe(true);
    }
    expect(opSchema.safeParse({ op: 'addEdge', edge: { from: 'a', to: 'arch:b', kind: 'calls' } }).success).toBe(true);
  });

  it('flow step fields accepted on addEdge; flow/after/when clearable', () => {
    expect(opSchema.safeParse({ op: 'addEdge', edge: { from: 'a', to: 'b', kind: 'flow', flow: 'Checkout', label: 'pay', after: 's1', when: 'ok' } }).success).toBe(true);
    expect(opSchema.safeParse({ op: 'updateEdge', id: 'e', set: { when: null, after: null, flow: null, kind: 'calls' } }).success).toBe(true);
    expect(opSchema.safeParse({ op: 'updateEdge', id: 'e', set: { bogus: 1 } }).success).toBe(false);
  });

  it('when on a calls edge -> 400 with core message', async () => {
    await post(`/api/graphs/${graphId}/ops`, { baseRevision: 0, ops: [
      { op: 'addNode', node: { id: 'a', kind: 'class', name: 'A' } }, { op: 'addNode', node: { id: 'b', kind: 'class', name: 'B' } },
    ] });
    const r = await post(`/api/graphs/${graphId}/ops`, { baseRevision: 1, ops: [{ op: 'addEdge', edge: { from: 'a', to: 'b', kind: 'calls', when: 'x' } }] });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toContain('only allowed on flow edges');
  });

  it('stale same-field write -> 400 with conflict text', async () => {
    await post(`/api/graphs/${graphId}/ops`, addA);
    const upd = (name: string) => ({ baseRevision: 1, ops: [{ op: 'updateNode', id: 'a', set: { name } }] });
    expect((await post(`/api/graphs/${graphId}/ops`, upd('B'))).statusCode).toBe(200);
    const r = await post(`/api/graphs/${graphId}/ops`, upd('C'));
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toContain('Current revision is 2');
  });

  it('unknown ids -> 404; unexpected -> 400/404 not 500', async () => {
    expect((await app.inject('/api/graphs/nope')).statusCode).toBe(404);
    expect((await app.inject('/api/projects/nope/architecture')).statusCode).toBe(404);
  });

  it('history, at, seen, delete, state', async () => {
    await post(`/api/graphs/${graphId}/ops`, addA);
    expect((await app.inject(`/api/graph/${graphId}/history?since=0`)).json()).toHaveLength(1);
    expect((await app.inject(`/api/graph/${graphId}/at/0`)).json().nodes).toEqual({});
    expect((await app.inject(`/api/graph/${graphId}/at/9`)).statusCode).toBe(400);
    expect((await post(`/api/graph/${graphId}/seen`, { revision: 1 })).json()).toEqual({});
    const d = await post(`/api/graphs/${graphId}/delete`, { baseRevision: 1, ids: ['a'], childMode: 'cascade' });
    expect(d.json().revision).toBe(2);
    expect((await post(`/api/graphs/${graphId}/state`, { state: 'archived' })).statusCode).toBe(200);
  });

  it('map delete: 200 with revision, 400 on bad childMode', async () => {
    const pid = (await ws.listProjects())[0]!.id;
    await post(`/api/projects/${pid}/architecture/ops`, {
      baseRevision: 0, ops: [{ op: 'addNode', node: { id: 'a', kind: 'module', name: 'A' } }],
    });
    const bad = await post(`/api/projects/${pid}/architecture/delete`, { baseRevision: 1, ids: ['a'], childMode: 'nope' });
    expect(bad.statusCode).toBe(400);
    const d = await post(`/api/projects/${pid}/architecture/delete`, { baseRevision: 1, ids: ['a'], childMode: 'cascade' });
    expect(d.statusCode).toBe(200);
    expect(d.json().revision).toBe(2);
  });

  it('rejects foreign Host/Origin, allows local origins', async () => {
    expect((await app.inject({ url: '/api/health', headers: { host: 'evil.com' } })).statusCode).toBe(403);
    const o = await app.inject({ url: '/api/health', headers: { origin: 'https://evil.com' } });
    expect(o.statusCode).toBe(403);
    expect(o.json()).toEqual({ error: 'Forbidden origin' });
    expect((await app.inject({ url: '/api/health', headers: { origin: 'http://localhost:5173' } })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/health', headers: { host: '[::1]:4000' } })).statusCode).toBe(200);
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as AddressInfo).port;
    const sock = new WebSocket(`ws://127.0.0.1:${port}/api/events`, { origin: 'https://evil.com' });
    const err = await new Promise<Error>((res) => sock.on('error', res));
    expect(err.message).toContain('403');
  });

  it('promote returns both write results', async () => {
    await post(`/api/graphs/${graphId}/ops`, { baseRevision: 0, ops: [{ op: 'addNode', node: { id: 'm', kind: 'module', name: 'M' } }] });
    const r = await post(`/api/graphs/${graphId}/promote`, { nodeIds: ['m'] });
    expect(r.statusCode).toBe(200);
    expect(r.json().graph.revision).toBe(2);
    expect(r.json().map.revision).toBe(1);
    expect((await post(`/api/graphs/${graphId}/promote`, { nodeIds: ['zzz'] })).statusCode).toBeGreaterThanOrEqual(400);
  });

  it('GET / without webDist serves plain page', async () => {
    const r = await app.inject('/');
    expect(r.body).toContain('Web UI not built');
  });

  it('serves webDist with SPA fallback', async () => {
    const dist = path.join(fx.home, '..', 'dist');
    fs.mkdirSync(dist, { recursive: true });
    fs.writeFileSync(path.join(dist, 'index.html'), '<p>SPA</p>');
    const a2 = await buildApp(ws, { webDist: dist });
    expect((await a2.inject('/')).body).toBe('<p>SPA</p>');
    expect((await a2.inject('/some/route')).body).toBe('<p>SPA</p>');
    expect((await a2.inject('/project/x/branch/feat%2Forders')).body).toBe('<p>SPA</p>');
    expect((await a2.inject('/api/zzz')).statusCode).toBe(404);
    await a2.close();
  });

  it('websocket streams doc.changed and doc.layout (revision unchanged)', async () => {
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as AddressInfo).port;
    const sock = new WebSocket(`ws://127.0.0.1:${port}/api/events`);
    const msgs: any[] = [];
    sock.on('message', (m) => msgs.push(JSON.parse(m.toString())));
    await new Promise((res) => sock.on('open', res));
    await post(`/api/graphs/${graphId}/ops`, addA);
    const put = await app.inject({ method: 'PUT', url: `/api/graph/${graphId}/layout/main`, payload: { a: { x: 1, y: 2 } } });
    expect(put.statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 150));
    expect(msgs.find((m) => m.type === 'doc.changed')).toMatchObject({ docId: graphId, revision: 1, actor: 'user' });
    expect(msgs.find((m) => m.type === 'doc.layout')).toMatchObject({ docId: graphId });
    expect((await app.inject(`/api/graphs/${graphId}`)).json().graph.revision).toBe(1);
    sock.close();
  });
});
