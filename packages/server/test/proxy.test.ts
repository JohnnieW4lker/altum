import fs from 'node:fs';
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
