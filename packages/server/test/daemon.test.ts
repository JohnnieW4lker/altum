import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readDaemonInfo, startDaemon } from '../src/daemon.js';
import { daemonFile } from '../src/paths.js';

const homes: string[] = [];
const mkHome = () => { const h = fs.mkdtempSync(path.join(os.tmpdir(), 'altum-d-')); homes.push(h); return h; };
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
  for (const h of homes.splice(0)) fs.rmSync(h, { recursive: true, force: true });
});

describe('daemon', () => {
  it('writes daemon.json on start and removes it on close', async () => {
    const home = mkHome();
    const d = await startDaemon({ port: 0, home });
    const info = JSON.parse(fs.readFileSync(daemonFile(home), 'utf8'));
    expect(info.pid).toBe(process.pid);
    expect(info.port).toBe(d.port);
    expect(d.port).toBeGreaterThan(0);
    expect((await readDaemonInfo(home))?.alive).toBe(true);
    await d.close();
    expect(fs.existsSync(daemonFile(home))).toBe(false);
  });

  it('drops a stale daemon.json', async () => {
    const home = mkHome();
    fs.writeFileSync(daemonFile(home), JSON.stringify({ pid: 999999, port: 1, version: 'x', startedAt: 'x' }));
    expect(await readDaemonInfo(home)).toBeUndefined();
    expect(fs.existsSync(daemonFile(home))).toBe(false);
  });

  it('keeps daemon.json when the pid is alive but health does not answer', async () => {
    const home = mkHome();
    const srv = http.createServer((_q, r) => r.end('nope'));
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    cleanups.push(() => new Promise((r) => srv.close(() => r())));
    const port = (srv.address() as { port: number }).port;
    fs.writeFileSync(daemonFile(home), JSON.stringify({ pid: process.pid, port, version: 'x', startedAt: 'x' }));
    expect(await readDaemonInfo(home)).toEqual({ pid: process.pid, port, alive: false });
    expect(fs.existsSync(daemonFile(home))).toBe(true);
  });

  it('reports a foreign program on the port', async () => {
    const srv = http.createServer((_q, r) => r.end('hi'));
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    cleanups.push(() => new Promise((r) => srv.close(() => r())));
    const port = (srv.address() as { port: number }).port;
    await expect(startDaemon({ port, home: mkHome() })).rejects.toThrow(
      `Port ${port} is in use by another program. Use --port or ALTUM_PORT.`);
  });

  it('reports an already-running Altum', async () => {
    const d = await startDaemon({ port: 0, home: mkHome() });
    cleanups.push(() => d.close());
    await expect(startDaemon({ port: d.port, home: mkHome() })).rejects.toThrow(
      `Altum is already running on port ${d.port} (pid ${process.pid}).`);
  });

  it('refuses a second daemon on the same home, even on another port', async () => {
    const home = mkHome();
    const d = await startDaemon({ port: 0, home });
    cleanups.push(() => d.close());
    await expect(startDaemon({ port: 0, home })).rejects.toThrow(
      `Altum is already running on port ${d.port} (pid ${process.pid}).`);
    expect(JSON.parse(fs.readFileSync(daemonFile(home), 'utf8')).port).toBe(d.port);
  });

  it('refuses to start while a recorded live pid is not answering', async () => {
    const home = mkHome();
    const srv = http.createServer((_q, r) => r.end('nope'));
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    cleanups.push(() => new Promise((r) => srv.close(() => r())));
    const port = (srv.address() as { port: number }).port;
    fs.writeFileSync(daemonFile(home), JSON.stringify({ pid: process.pid, port, version: 'x', startedAt: 'x' }));
    await expect(startDaemon({ port: 0, home })).rejects.toThrow(
      `Altum is already running on port ${port} (pid ${process.pid}).`);
  });

  it('close() keeps daemon.json that belongs to another process', async () => {
    const home = mkHome();
    const d = await startDaemon({ port: 0, home });
    const other = { pid: process.ppid, port: 1, version: 'x', startedAt: 'x' };
    fs.writeFileSync(daemonFile(home), JSON.stringify(other));
    await d.close();
    expect(JSON.parse(fs.readFileSync(daemonFile(home), 'utf8'))).toEqual(other);
  });

  it('treats a live but reused pid whose port refuses connections as stale', async () => {
    const home = mkHome();
    const port = await new Promise<number>((resolve) => {
      const s = net.createServer();
      s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
    });
    fs.writeFileSync(daemonFile(home), JSON.stringify({ pid: process.pid, port, version: 'x', startedAt: 'x' }));
    expect(await readDaemonInfo(home)).toBeUndefined();
    expect(fs.existsSync(daemonFile(home))).toBe(false);
  });
});
