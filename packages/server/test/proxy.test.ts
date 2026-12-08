import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect, it } from 'vitest';

const freePort = () => new Promise<number>((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
});

it('stdio proxy auto-starts the daemon and forwards tools', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'altum-p-'));
  const port = await freePort();
  const env = { ...process.env, ALTUM_HOME: home, ALTUM_PORT: String(port) } as Record<string, string>;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', path.resolve('packages/server/src/cli.ts'), 'mcp'],
    env,
  });
  const client = new Client({ name: 't', version: '0' });
  try {
    await client.connect(transport);
    expect(client.getInstructions()).toBeTruthy();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toContain('chat_start');
    const { prompts } = await client.listPrompts();
    expect(Array.isArray(prompts)).toBe(true);
    const info = JSON.parse(fs.readFileSync(path.join(home, 'daemon.json'), 'utf8'));
    expect(info.port).toBe(port);
    try { process.kill(info.pid, 'SIGTERM'); } catch { /* already gone */ }
  } finally {
    await client.close();
    try {
      const info = JSON.parse(fs.readFileSync(path.join(home, 'daemon.json'), 'utf8'));
      process.kill(info.pid, 'SIGKILL');
    } catch { /* none */ }
    fs.rmSync(home, { recursive: true, force: true });
  }
}, 30000);

it('restarts the daemon when it dies mid-session', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'altum-p-'));
  const port = await freePort();
  const env = { ...process.env, ALTUM_HOME: home, ALTUM_PORT: String(port) } as Record<string, string>;
  const client = new Client({ name: 't', version: '0' });
  const readInfo = () => JSON.parse(fs.readFileSync(path.join(home, 'daemon.json'), 'utf8')) as { pid: number };
  const killDaemon = () => { try { process.kill(readInfo().pid, 'SIGKILL'); } catch { /* none */ } };
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', path.resolve('packages/server/src/cli.ts'), 'mcp'],
      env,
    }));
    await client.listTools();
    const first = readInfo().pid;
    process.kill(first, 'SIGKILL');
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toContain('chat_start');
    expect(readInfo().pid).not.toBe(first);
  } finally {
    await client.close();
    killDaemon();
    fs.rmSync(home, { recursive: true, force: true });
  }
}, 30000);

it('never replays tools/call after a 5xx from the daemon', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'altum-p-'));
  const seen: string[] = [];
  // Minimal stand-in daemon: healthy, speaks enough MCP to initialize, fails every tools/call with 500.
  const srv = http.createServer((req, res) => {
    if (req.url === '/api/health') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ name: 'altum', pid: process.pid })); return; }
    if (req.method !== 'POST') { res.statusCode = 405; res.end(); return; }
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const msg = JSON.parse(body) as { id?: number; method: string; params?: { protocolVersion?: string } };
      seen.push(msg.method);
      if (msg.id === undefined) { res.statusCode = 202; res.end(); return; }
      if (msg.method === 'tools/call') { res.statusCode = 500; res.end('boom'); return; }
      const result = msg.method === 'initialize'
        ? { protocolVersion: msg.params!.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '0' } }
        : {};
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as net.AddressInfo).port;
  // a recorded live daemon on that port, so a (wrong) reconnect-and-replay would succeed and be observed
  fs.writeFileSync(path.join(home, 'daemon.json'), JSON.stringify({ pid: process.pid, port }));
  const client = new Client({ name: 't', version: '0' });
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', path.resolve('packages/server/src/cli.ts'), 'mcp'],
      env: { ...process.env, ALTUM_HOME: home, ALTUM_PORT: String(port) } as Record<string, string>,
    }));
    await expect(client.callTool({ name: 'chat_start', arguments: {} })).rejects.toThrow();
    expect(seen.filter((m) => m === 'tools/call')).toEqual(['tools/call']);
    expect(seen.filter((m) => m === 'initialize')).toHaveLength(1);
  } finally {
    await client.close();
    await new Promise<void>((r) => srv.close(() => r()));
    fs.rmSync(home, { recursive: true, force: true });
  }
}, 30000);
