import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

const pkg = path.resolve('packages/server');
const shim = path.join(pkg, 'bin', 'altum.cjs');
const homes: string[] = [];
const mkHome = () => { const h = fs.mkdtempSync(path.join(os.tmpdir(), 'altum-cli-')); homes.push(h); return h; };
afterEach(() => { for (const h of homes.splice(0)) fs.rmSync(h, { recursive: true, force: true }); });

const run = (args: string[], home: string, nodeArgs: string[] = []) => spawnSync(process.execPath, [...nodeArgs, shim, ...args], {
  env: { ...process.env, ALTUM_HOME: home }, encoding: 'utf8', timeout: 20000,
});

const freePort = () => new Promise<number>((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
});

beforeAll(() => {
  // the shim loads the built CLI
  if (!fs.existsSync(path.join(pkg, 'dist', 'cli.js'))) execFileSync('npm', ['run', 'build'], { cwd: path.resolve('.'), stdio: 'pipe' });
}, 120000);

describe('bin/altum.cjs', () => {
  it('is the package bin', () => {
    expect(JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8')).bin.altum).toBe('./bin/altum.cjs');
  });

  it('runs the CLI on Node 22', () => {
    const r = run(['status'], mkHome());
    expect(r.stderr).toBe('');
    expect(r.stdout).toBe('not running\n');
    expect(r.status).toBe(0);
  });

  it('rejects older Node with the exact message', () => {
    const fake = path.join(mkHome(), 'fake-node20.cjs');
    fs.writeFileSync(fake, "Object.defineProperty(process.versions, 'node', { value: '20.1.0' });\n");
    const r = run(['status'], mkHome(), ['--require', fake]);
    expect(r.stderr).toBe('Altum needs Node.js 22 or newer (found v20.1.0). Run: nvm use\n');
    expect(r.stdout).toBe('');
    expect(r.status).toBe(1);
  });

  it('start --detach through the shim spawns a daemon that status and stop see', async () => {
    const home = mkHome();
    const port = await freePort();
    try {
      const s = run(['start', '--detach', '--port', String(port)], home);
      expect(s.stdout).toBe(`Altum running on http://127.0.0.1:${port}\n`);
      expect(run(['status'], home).stdout).toMatch(new RegExp(`^running on http://127\\.0\\.0\\.1:${port} \\(pid \\d+\\)\\n$`));
      expect(run(['stop'], home).stdout).toBe('Altum stopped\n');
      expect(run(['status'], home).stdout).toBe('not running\n');
    } finally {
      try {
        process.kill(JSON.parse(fs.readFileSync(path.join(home, 'daemon.json'), 'utf8')).pid, 'SIGKILL');
      } catch { /* not running */ }
    }
  }, 30000);
});
