import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startDaemon } from '../src/daemon.js';
import { git, makeFixture, op } from './fixtures.js';

let fx: ReturnType<typeof makeFixture>;
let daemon: Awaited<ReturnType<typeof startDaemon>>;
let base: string;
const clients: Client[] = [];

beforeEach(async () => {
  fx = makeFixture();
  git(fx.repo, 'checkout', '-b', 'feat/invoices');
  daemon = await startDaemon({ port: 0, home: fx.home });
  base = `http://127.0.0.1:${daemon.port}`;
});
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
  await daemon.close();
  fx.cleanup();
});

async function connect(): Promise<Client> {
  const c = new Client({ name: 'e2e', version: '0' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
  clients.push(c);
  return c;
}

async function call(c: Client, name: string, args: Record<string, unknown>): Promise<string> {
  const r = await c.callTool({ name, arguments: args });
  const text = (r.content as { text: string }[]).map((x) => x.text).join('\n');
  expect(r.isError, text).not.toBe(true);
  return text;
}

const chatIdOf = (text: string): string => JSON.parse(text.slice(0, text.indexOf('\n}') + 2)).chatId;
const jsonLines = (file: string): unknown[] =>
  fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

describe('end to end', () => {
  it('two agents and a user share one branch graph without losing edits', async () => {
    const a = await connect();
    const b = await connect();
    const startA = await call(a, 'chat_start', { projectPath: fx.repo, title: 'Invoices', client: 'claude-code' });
    const startB = await call(b, 'chat_start', { projectPath: fx.repo, title: 'Invoices (codex)', client: 'codex' });
    const chatA = chatIdOf(startA);
    const chatB = chatIdOf(startB);
    expect(chatA).not.toBe(chatB);

    await call(a, 'architecture_apply', {
      chatId: chatA, baseRevision: 0,
      ops: [op.add({ id: 'domain', kind: 'layer', name: 'Domain', paths: ['src/Domain/**'] })],
    });
    const created = JSON.parse(await call(a, 'graph_create', { chatId: chatA, title: 'Invoices' }));
    await call(a, 'graph_apply', {
      chatId: chatA, baseRevision: 0,
      ops: [op.add({ id: 'invoice', kind: 'class', name: 'Invoice', parentId: 'arch:domain' })],
    });

    // Chat B on the same branch resolves to the same graph.
    const graphId = JSON.parse((await call(b, 'chat_get', { chatId: chatB }))).graphId;
    expect(graphId).toBe(created.graphId);

    await call(a, 'graph_get', { chatId: chatA });
    await call(b, 'graph_apply', {
      chatId: chatB, baseRevision: 1,
      ops: [op.add({ id: 'line', kind: 'class', name: 'InvoiceLine', parentId: 'arch:domain' })],
    });
    const seen = await call(a, 'graph_get', { chatId: chatA });
    expect(seen).toContain('⚠ 1 change(s) by others');
    expect(seen).toContain(`agent:codex:${chatB}`);

    // User edits a description over REST while A reports status with a stale view.
    const res = await fetch(`${base}/api/graphs/${graphId}/ops`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ baseRevision: 2, ops: [op.set('invoice', { description: 'Edited by the user' })] }),
    });
    expect(res.status).toBe(200);
    await call(a, 'node_set_status', { chatId: chatA, nodeIds: ['invoice'], status: 'in-progress' });

    const rendered = await call(a, 'graph_render_text', { chatId: chatA });
    expect(rendered).toContain('Edited by the user');
    expect(rendered).toContain('in-progress');
    expect(rendered).toContain('InvoiceLine');

    // Storage layout under ~/.altum
    const projects = path.join(fx.home, 'projects');
    const [slug] = fs.readdirSync(projects);
    const pdir = path.join(projects, slug);
    for (const f of [
      'project.json', 'architecture/map.json', 'architecture/history.jsonl',
      `chats/${chatA}.json`, `chats/${chatB}.json`,
      `graphs/${graphId}/graph.json`, `graphs/${graphId}/history.jsonl`,
    ]) {
      expect(fs.existsSync(path.join(pdir, f)), f).toBe(true);
    }
    expect(jsonLines(path.join(pdir, 'graphs', graphId, 'history.jsonl')).length).toBeGreaterThanOrEqual(4);

    // Nothing was written into the repository.
    expect(git(fx.repo, 'status', '--porcelain')).toBe('');
  });
});
