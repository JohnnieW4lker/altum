import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, stdio: 'pipe' });

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });
}

async function waitUp(url: string, child: ChildProcess, log: () => string): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`daemon exited early (${child.exitCode}):\n${log()}`);
    try {
      if ((await fetch(`${url}/api/projects`)).ok) return;
    } catch { /* not listening yet */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`daemon did not start in 20s:\n${log()}`);
}

/** Starts a private daemon (free port, temp ALTUM_HOME) plus a temp git repo on feat/orders. Returns the teardown. */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'altum-e2e-')));
  const home = path.join(base, 'home');
  const repo = path.join(base, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-b', 'master');
  git(repo, 'config', 'user.email', 't@t.t');
  git(repo, 'config', 'user.name', 't');
  git(repo, 'config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(repo, 'README'), 'x');
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'init');
  git(repo, 'checkout', '-b', 'feat/orders');

  const port = await freePort();
  let out = '';
  const child = spawn(process.execPath, [path.join(root, 'packages/server/bin/altum.cjs'), 'start', '--port', String(port)], {
    env: { ...process.env, ALTUM_HOME: home },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => { out += String(d); });
  child.stderr.on('data', (d) => { out += String(d); });

  const cleanup = async () => {
    if (child.exitCode === null) {
      const exited = new Promise<void>((r) => child.once('exit', () => r()));
      child.kill('SIGTERM');
      await Promise.race([exited, new Promise((r) => setTimeout(r, 3000))]);
      if (child.exitCode === null) child.kill('SIGKILL');
    }
    fs.rmSync(base, { recursive: true, force: true });
  };

  const url = `http://127.0.0.1:${port}`;
  try {
    await waitUp(url, child, () => out);
  } catch (e) {
    await cleanup();
    throw e;
  }
  process.env.ALTUM_E2E_URL = url;
  process.env.ALTUM_E2E_REPO = repo;
  return cleanup;
}
