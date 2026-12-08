import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { UserError } from './errors.js';
import { buildApp } from './http/app.js';
import { daemonFile } from './paths.js';
import { Workspace } from './workspace.js';

const version: string = (createRequire(import.meta.url)('../package.json') as { version: string }).version;

interface Health { name?: string; pid?: number }

/** Health of whatever listens on `port`; 'refused' when nothing listens there at all. */
async function probeHealth(port: number): Promise<Health | 'refused' | undefined> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) });
    if (!res.ok) return undefined;
    return (await res.json()) as Health;
  } catch (err) {
    return (err as { cause?: { code?: string } }).cause?.code === 'ECONNREFUSED' ? 'refused' : undefined;
  }
}

const isAltum = (h: Health | 'refused' | undefined): h is Health => typeof h === 'object' && h.name === 'altum';

export async function startDaemon(
  opts: { port: number; home?: string; webDist?: string; handleSignals?: boolean },
): Promise<{ close(): Promise<void>; port: number }> {
  const running = await readDaemonInfo(opts.home);
  if (running) throw new UserError(`Altum is already running on port ${running.port} (pid ${running.pid}).`);
  const ws = new Workspace({ home: opts.home });
  const app = await buildApp(ws, { webDist: opts.webDist });
  try {
    await app.listen({ host: '127.0.0.1', port: opts.port });
  } catch (err) {
    await app.close().catch(() => undefined);
    if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') {
      const health = await probeHealth(opts.port);
      if (isAltum(health)) {
        throw new UserError(`Altum is already running on port ${opts.port} (pid ${health.pid}).`);
      }
      throw new UserError(`Port ${opts.port} is in use by another program. Use --port or ALTUM_PORT.`);
    }
    throw err;
  }
  const addr = app.server.address();
  const port = typeof addr === 'object' && addr !== null ? addr.port : opts.port;
  const file = daemonFile(opts.home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid, port, version, startedAt: new Date().toISOString() }));

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    if (readPid(file) === process.pid) fs.rmSync(file, { force: true }); // never remove another daemon's file
    await app.close();
  };
  if (opts.handleSignals) {
    const onSignal = (): void => { void close().finally(() => process.exit(0)); };
    process.on('SIGTERM', onSignal);
    process.on('SIGINT', onSignal);
  }
  return { close, port };
}

export async function readDaemonInfo(
  home?: string,
): Promise<{ pid: number; port: number; alive: boolean } | undefined> {
  const file = daemonFile(home);
  let info: { pid: number; port: number };
  try {
    info = JSON.parse(fs.readFileSync(file, 'utf8')) as { pid: number; port: number };
  } catch {
    return undefined;
  }
  try {
    process.kill(info.pid, 0);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EPERM') {
      fs.rmSync(file, { force: true }); // ESRCH: process is gone, file is stale
      return undefined;
    }
  }
  // pid exists: keep the file if the daemon is slow or not answering, but a refused connection means
  // nothing listens on the recorded port, so the pid was reused by another process and the file is stale.
  const health = await probeHealth(info.port);
  if (health === 'refused') {
    fs.rmSync(file, { force: true });
    return undefined;
  }
  return { pid: info.pid, port: info.port, alive: isAltum(health) };
}

function readPid(file: string): number | undefined {
  try {
    return (JSON.parse(fs.readFileSync(file, 'utf8')) as { pid?: number }).pid;
  } catch {
    return undefined;
  }
}

function cliPath(): string {
  const argv1 = process.argv[1];
  if (argv1 !== undefined && /cli\.(ts|js)$/.test(argv1)) return argv1;
  return path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'cli.js');
}

export async function ensureDaemon(opts: { port: number }): Promise<{ port: number }> {
  const running = await readDaemonInfo();
  if (running?.alive) return { port: running.port };
  if (!running) {
    const child = spawn(
      process.execPath,
      [...process.execArgv, cliPath(), 'start', '--port', String(opts.port)],
      { detached: true, stdio: 'ignore', env: process.env },
    );
    child.unref();
  } // else: a daemon process exists but is not answering yet; wait for it instead of spawning a second one
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    const info = await readDaemonInfo();
    if (info?.alive) return { port: info.port };
  }
  throw new UserError('Could not start Altum daemon. Run: altum start');
}
