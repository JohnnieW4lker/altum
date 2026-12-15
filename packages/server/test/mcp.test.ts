import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Workspace } from '../src/workspace.js';
import { buildApp } from '../src/http/app.js';
import { makeFixture, op } from './fixtures.js';

let fx: ReturnType<typeof makeFixture>;
let ws: Workspace;
let app: FastifyInstance;
let client: Client;
let base: string;

beforeEach(async () => {
  fx = makeFixture();
  ws = new Workspace({ home: fx.home });
  app = await buildApp(ws);
  await app.listen({ host: '127.0.0.1', port: 0 });
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  client = new Client({ name: 'test', version: '0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
});
afterEach(async () => { await client.close(); await app.close(); fx.cleanup(); });

async function call(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
  const r = await client.callTool({ name, arguments: args });
  const content = r.content as { type: string; text: string }[];
  return { text: content.map((c) => c.text).join('\n'), isError: r.isError === true };
}

async function startChat(): Promise<string> {
  const r = await call('chat_start', { projectPath: fx.repo, title: 'Billing', client: 'claude-code' });
  expect(r.isError).toBe(false);
  return JSON.parse(r.text.slice(0, r.text.indexOf('\n}') + 2)).chatId;
}

const MAP_OPS = [
  op.add({ id: 'domain', kind: 'layer', name: 'Domain', paths: ['src/Domain/**'], rules: [{ type: 'may-not-depend-on', target: 'infrastructure' }] }),
  op.add({ id: 'infrastructure', kind: 'layer', name: 'Infrastructure', paths: ['src/Infra/**'] }),
];
const GRAPH_OPS = [
  op.add({ id: 'invoicing', kind: 'block', name: 'Invoicing', parentId: 'arch:domain' }),
  op.add({ id: 'invoice', kind: 'class', name: 'Invoice', parentId: 'arch:domain' }),
  op.add({ id: 'repo', kind: 'class', name: 'InvoiceRepo', parentId: 'arch:infrastructure' }),
  op.edge({ id: 'e1', from: 'invoice', to: 'repo', kind: 'depends-on' }),
];

async function designed(): Promise<string> {
  const chatId = await startChat();
  expect((await call('architecture_apply', { chatId, baseRevision: 0, ops: MAP_OPS })).isError).toBe(false);
  expect((await call('graph_create', { chatId, title: 'Billing' })).isError).toBe(false);
  expect((await call('graph_apply', { chatId, baseRevision: 0, ops: GRAPH_OPS })).isError).toBe(false);
  return chatId;
}

describe('mcp', () => {
  it('lists every tool and exposes the server instructions and prompts', async () => {
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual([
      'architecture_apply', 'architecture_changes', 'architecture_get', 'architecture_set_style',
      'chat_get', 'chat_list', 'chat_start', 'chat_update',
      'expand_block', 'graph_apply', 'graph_archive', 'graph_attach', 'graph_changes', 'graph_create', 'graph_delete',
      'graph_get', 'graph_promote', 'graph_render_text', 'node_set_status',
    ]);
    expect(client.getInstructions()).toMatch(/^Altum holds a visual architecture model/);
    const prompts = (await client.listPrompts()).prompts.map((p) => p.name).sort();
    expect(prompts).toEqual(['altum_design', 'altum_implement', 'altum_map_architecture']);
    const p = await client.getPrompt({ name: 'altum_implement', arguments: { chatId: 'c_x' } });
    const text = (p.messages[0].content as { text: string }).text;
    expect(text).toContain("1. Call graph_changes since your last revision and graph_get; list the user's edits back to them before coding.");
    expect(text).toContain('c_x');
    const fork = 'Give each step an id so later steps in the same batch can name it in after. A fork is several steps with the same after, each with its own when';
    const apply = (await client.listTools()).tools.find((t) => t.name === 'graph_apply')!;
    expect(apply.description).toContain(fork);
    expect(apply.description).toContain('every fork step needs a when naming its case');
    const d = await client.getPrompt({ name: 'altum_design', arguments: { chatId: 'c_x' } });
    expect((d.messages[0].content as { text: string }).text).toContain(fork);
    expect((d.messages[0].content as { text: string }).text).toContain('the when of every fork step names its case');
  });

  it('asks agents for full descriptions and sentence-long step labels everywhere they write them', async () => {
    const guide = 'Write for a reviewer who reads the graph instead of the code.';
    for (const name of ['altum_design', 'altum_implement']) {
      const p = await client.getPrompt({ name, arguments: { chatId: 'c_x' } });
      expect((p.messages[0].content as { text: string }).text).toContain(guide);
    }
    expect(client.getInstructions()).toContain(guide);
    const apply = (await client.listTools()).tools.find((t) => t.name === 'graph_apply')!;
    expect(apply.description).toContain('every step label is one full sentence');
    expect(JSON.stringify(apply.inputSchema)).toContain('2-5 sentences for a reviewer');
  });

  it('full flow: chat_start hint, map, graph, rule violation in write result', async () => {
    const r = await call('chat_start', { projectPath: fx.repo, title: 'Billing', client: 'claude-code' });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('No architecture map yet: run the altum_map_architecture workflow (architecture_get / architecture_apply) before designing.');
    const start = JSON.parse(r.text.slice(0, r.text.indexOf('\n}') + 2));
    expect(start).toMatchObject({ branch: 'feat/x', hasArchitectureMap: false, graphId: null });
    const chatId = start.chatId as string;

    const m = await call('architecture_apply', { chatId, baseRevision: 0, ops: MAP_OPS });
    expect(m).toEqual({ text: 'revision 1', isError: false });
    expect((await call('architecture_get', { chatId })).text).toMatch(/^Architecture · rev 1/);

    const g = await call('graph_create', { chatId, title: 'Billing' });
    expect(JSON.parse(g.text)).toMatchObject({ revision: 0 });

    const w = await call('graph_apply', { chatId, baseRevision: 0, ops: GRAPH_OPS });
    expect(w.isError).toBe(false);
    expect(w.text).toMatch(/^revision 1\n/);
    expect(w.text).toContain('rule violations:\n- invoice → repo breaks rule on domain');

    const out = (await call('graph_render_text', { chatId })).text;
    expect(out).toContain('class Invoice [invoice] (proposed)');
    expect(out).toContain('Rule violations:');
  });

  it('graph_apply accepts flow steps and rejects flow fields on non-flow edges', async () => {
    const chatId = await designed();
    const ok = await call('graph_apply', { chatId, baseRevision: 1, ops: [
      op.edge({ id: 's1', from: 'invoice', to: 'repo', kind: 'flow', flow: 'Billing', label: 'save' }),
      op.edge({ id: 's2', from: 'repo', to: 'invoice', kind: 'flow', flow: 'Billing', label: 'ack', after: 's1', when: 'saved' }),
    ] });
    expect(ok.isError).toBe(false);
    const clr = await call('graph_apply', { chatId, baseRevision: 2, ops: [{ op: 'updateEdge', id: 's2', set: { when: null } }] });
    expect(clr.isError).toBe(false);
    const bad = await call('graph_apply', { chatId, baseRevision: 3, ops: [
      op.edge({ id: 'e9', from: 'invoice', to: 'repo', kind: 'calls', when: 'x' }),
    ] });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain('only allowed on flow edges');
  });

  it('architecture tools need exactly one of chatId / projectPath; projectPath works alone', async () => {
    const chatId = await startChat();
    expect(await call('architecture_get', {})).toEqual({ text: 'Pass chatId or projectPath.', isError: true });
    expect(await call('architecture_get', { chatId, projectPath: fx.repo }))
      .toEqual({ text: 'Pass chatId or projectPath.', isError: true });
    expect((await call('architecture_apply', { projectPath: fx.repo, baseRevision: 0, ops: MAP_OPS })).text).toBe('revision 1');
    expect((await call('architecture_changes', { projectPath: fx.repo, sinceRevision: 0 })).text)
      .toContain('rev 1 agent:mcp:anonymous: added node domain (layer "Domain")');
    await call('architecture_apply', { projectPath: fx.repo, baseRevision: 1, ops: [op.set('domain', { name: 'Core' })] });
    const stale = await call('architecture_apply', {
      chatId, baseRevision: 1, ops: [op.set('domain', { name: 'Kernel' })],
    });
    expect(stale.isError).toBe(true);
    expect(stale.text).toContain('Re-read with architecture_get/architecture_changes and retry.');
  });

  it('graph_get starts with a note about changes by others', async () => {
    const chatId = await designed();
    expect((await call('graph_get', { chatId })).text).not.toContain('⚠');
    const graphId = (await ws.graphForChat(chatId))!.id;
    await ws.applyGraph(graphId, 'user', 1, [op.set('invoice', { name: 'Bill' })]);
    const r = (await call('graph_get', { chatId })).text;
    expect(r).toMatch(/^⚠ 1 change\(s\) by others since your last read:\nrev 2 user: updated node invoice \(name: Bill\)\n\n/);
    expect((await call('graph_get', { chatId })).text).not.toContain('⚠');
  });

  it('graph_get gives a summary on request and by default for big graphs', async () => {
    const chatId = await designed();
    const small = (await call('graph_get', { chatId, format: 'summary' })).text;
    expect(small).toMatch(/summary of \d+ nodes/);
    expect(small).toContain('Placement:');
    expect((await call('graph_get', { chatId })).text).not.toContain('Placement:');
    const graphId = (await ws.graphForChat(chatId))!.id;
    const many = Array.from({ length: 61 }, (_, i) => op.add({ id: `n${i}`, kind: 'class', name: `N${i}`, parentId: 'arch:domain' }));
    await ws.applyGraph(graphId, 'user', 1, many);
    const big = (await call('graph_get', { chatId })).text;
    expect(big).toContain('Placement:');
    expect(big).toContain('N0 [n0]');
    expect((await call('graph_get', { chatId, format: 'outline' })).text).not.toContain('Placement:');
  });

  it('graph_changes lists edits by others and marks them seen for graph_get', async () => {
    const chatId = await designed();
    await call('graph_get', { chatId });
    const graphId = (await ws.graphForChat(chatId))!.id;
    await ws.applyGraph(graphId, 'user', 1, [op.set('invoice', { name: 'Bill' })]);
    expect(await call('graph_changes', { chatId, sinceRevision: 1 }))
      .toEqual({ text: 'rev 2 user: updated node invoice (name: Bill)', isError: false });
    const r = (await call('graph_get', { chatId })).text;
    expect(r).not.toContain('⚠');
    expect(r).toMatch(/^Branch feat\/x · rev 2/);
  });

  it('graph_changes / architecture_changes format json returns the change records', async () => {
    const chatId = await designed();
    const graphId = (await ws.graphForChat(chatId))!.id;
    await ws.applyGraph(graphId, 'user', 1, [op.set('invoice', { name: 'Bill' })]);
    const g = JSON.parse((await call('graph_changes', { chatId, sinceRevision: 1, format: 'json' })).text);
    expect(g).toMatchObject([{ revision: 2, actor: 'user', changes: [{ target: 'node', id: 'invoice', action: 'update', fields: ['name'] }] }]);
    expect(g[0].changes[0].after.name).toBe('Bill');
    const m = JSON.parse((await call('architecture_changes', { chatId, sinceRevision: 0, format: 'json' })).text);
    expect(m.map((r: { revision: number }) => r.revision)).toEqual([1]);
    expect((await call('graph_changes', { chatId, sinceRevision: 1, format: 'text' })).text).toBe('rev 2 user: updated node invoice (name: Bill)');
  });

  it('graph_get with rootNodeId prints full descriptions', async () => {
    const chatId = await designed();
    const graphId = (await ws.graphForChat(chatId))!.id;
    await ws.applyGraph(graphId, 'user', 1, [op.set('invoicing', { description: `Issues invoices ${'z'.repeat(90)}\nand credit notes` })]);
    const o = (await call('graph_get', { chatId, rootNodeId: 'invoicing' })).text;
    expect(o).toContain(`block Invoicing [invoicing] (proposed) — Issues invoices ${'z'.repeat(90)}\n    and credit notes`);
  });

  it('graph_get with rootNodeId returns just the subtree', async () => {
    const chatId = await designed();
    await call('expand_block', {
      chatId, baseRevision: 1, blockId: 'invoicing',
      children: [{ id: 'calc', kind: 'class', name: 'Calc' }, { id: 'tax', kind: 'class', name: 'Tax' }],
      edges: [{ id: 'e2', from: 'calc', to: 'tax', kind: 'calls' }],
    });
    const j = JSON.parse((await call('graph_get', { chatId, rootNodeId: 'invoicing', format: 'json' })).text);
    expect(Object.keys(j.nodes).sort()).toEqual(['calc', 'invoicing', 'tax']);
    expect(Object.keys(j.edges)).toEqual(['e2']);
    const o = (await call('graph_get', { chatId, rootNodeId: 'invoicing' })).text;
    expect(o).toContain('block Invoicing [invoicing]');
    expect(o).toContain('  class Calc [calc]');
    expect(o).not.toContain('Architecture');
    expect(o).not.toContain('Invoice [invoice]');
  });

  it('graph_get format json stays valid JSON when there are unseen changes', async () => {
    const chatId = await designed();
    await call('graph_get', { chatId });
    const graphId = (await ws.graphForChat(chatId))!.id;
    await ws.applyGraph(graphId, 'user', 1, [op.set('invoice', { description: 'by user' })]);
    const full = JSON.parse((await call('graph_get', { chatId, format: 'json' })).text);
    expect(full.nodes.invoice.description).toBe('by user');
    expect(full.unseenChanges).toHaveLength(1);
    expect(full.unseenChanges[0].actor).toBe('user');
    await ws.applyGraph(graphId, 'user', 2, [op.set('invoicing', { description: 'again' })]);
    const sub = JSON.parse((await call('graph_get', { chatId, rootNodeId: 'invoicing', format: 'json' })).text);
    expect(sub.unseenChanges).toHaveLength(1);
    expect(JSON.parse((await call('graph_get', { chatId, format: 'json' })).text).unseenChanges).toEqual([]);
  });

  it('node_set_status marks done with codeRef and shows progress', async () => {
    const chatId = await designed();
    const r = await call('node_set_status', {
      chatId, nodeIds: ['invoice'], status: 'done', codeRef: 'src/Domain/Invoice.php', note: 'implemented',
    });
    expect(r.text).toMatch(/^revision 2/);
    const out = (await call('graph_get', { chatId })).text;
    expect(out).toContain('class Invoice [invoice] (done)');
    expect(out).toMatch(/· 1\/\d+ done/);
    const graph = JSON.parse((await call('graph_get', { chatId, format: 'json' })).text);
    expect(graph.nodes.invoice.codeRef).toBe('src/Domain/Invoice.php');
    expect(graph.nodes.invoice.description).toBe('_Agent note:_ implemented');
  });

  it('node_set_status does not overwrite user edits the agent has not read', async () => {
    const chatId = await designed();
    await call('graph_get', { chatId });
    const graphId = (await ws.graphForChat(chatId))!.id;
    await ws.applyGraph(graphId, 'user', 1, [op.set('invoice', { status: 'removed' })]);
    const r = await call('node_set_status', { chatId, nodeIds: ['invoice'], status: 'done' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('op #0 invoice [status]: status changed by user at revision 2');
    expect((await ws.getGraph(graphId)).graph.nodes.invoice.status).toBe('removed');
    await call('graph_get', { chatId });
    expect((await call('node_set_status', { chatId, nodeIds: ['invoice'], status: 'done' })).text).toMatch(/^revision 3/);
    // explicit baseRevision overrides the last-read revision
    await ws.applyGraph(graphId, 'user', 3, [op.set('repo', { status: 'removed' })]);
    const stale = await call('node_set_status', { chatId, nodeIds: ['repo'], status: 'done', baseRevision: 1 });
    expect(stale.isError).toBe(true);
    expect((await call('node_set_status', { chatId, nodeIds: ['repo'], status: 'done', baseRevision: 4 })).text)
      .toMatch(/^revision 5/);
  });

  it('node_set_status twice on one node without re-reading: own writes never conflict', async () => {
    const chatId = await designed();
    await call('graph_get', { chatId });
    expect((await call('node_set_status', { chatId, nodeIds: ['invoice'], status: 'in-progress' })).text).toMatch(/^revision 2/);
    expect((await call('node_set_status', { chatId, nodeIds: ['invoice'], status: 'done' })).text).toMatch(/^revision 3/);
  });

  it('expand_block on a non-block is an error', async () => {
    const chatId = await designed();
    const r = await call('expand_block', {
      chatId, baseRevision: 1, blockId: 'invoice', children: [{ id: 'x', kind: 'class', name: 'X' }],
    });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('invoice is not a block');
  });

  it('unknown chatId gives the exact actionable message', async () => {
    expect(await call('graph_get', { chatId: 'c_nope' })).toEqual({
      text: 'Unknown chat c_nope. Call chat_start first and keep the returned chatId.', isError: true,
    });
  });

  it('graph tools before graph_create say to create one', async () => {
    const chatId = await startChat();
    expect(await call('graph_get', { chatId })).toEqual({
      text: 'No graph for branch feat/x yet. Call graph_create.', isError: true,
    });
  });

  it('GET /mcp is 405', async () => {
    const r = await fetch(`${base}/mcp`);
    expect(r.status).toBe(405);
    expect(await r.json()).toEqual({ error: 'Method not allowed' });
  });

  it('POST /mcp with a foreign Origin is rejected by the host guard', async () => {
    const r = await app.inject({ method: 'POST', url: '/mcp', headers: { host: '127.0.0.1', origin: 'http://evil.com' }, payload: {} });
    expect(r.statusCode).toBe(403);
  });
});
