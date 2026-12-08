#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const major = Number(process.versions.node.split('.')[0]);
if (major < 22) {
  process.stderr.write(`Altum needs Node.js 22 or newer (found v${process.versions.node}). Run: nvm use\n`);
  process.exit(1);
}

const { startDaemon, readDaemonInfo, ensureDaemon } = await import('./daemon.js');
const { runStdioProxy } = await import('./proxy.js');
const { daemonFile } = await import('./paths.js');
const { UserError } = await import('./errors.js');

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { port: { type: 'string' }, detach: { type: 'boolean', default: false } },
});

function resolvePort(): number {
  const raw = values.port ?? process.env.ALTUM_PORT ?? '7420';
  const p = Number(raw);
  if (!Number.isInteger(p) || p < 0 || p > 65535) throw new UserError(`Invalid port: ${raw}`);
  return p;
}

function webDist(): string | undefined {
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
  return fs.existsSync(path.join(dir, 'index.html')) ? dir : undefined;
}

async function main(): Promise<void> {
  const cmd = positionals[0];
  switch (cmd) {
    case 'start': {
      if (values.detach) {
        const { port } = await ensureDaemon({ port: resolvePort() });
        console.log(`Altum running on http://127.0.0.1:${port}`);
        return;
      }
      const d = await startDaemon({ port: resolvePort(), webDist: webDist(), handleSignals: true });
      console.log(`Altum running on http://127.0.0.1:${d.port}`);
      return; // server keeps the process alive
    }
    case 'stop': {
      const info = await readDaemonInfo();
      if (!info) { console.log('Altum is not running'); return; }
      process.kill(info.pid, 'SIGTERM');
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline && fs.existsSync(daemonFile())) await new Promise((r) => setTimeout(r, 100));
      console.log('Altum stopped');
      return;
    }
    case 'status': {
      const info = await readDaemonInfo();
      console.log(info?.alive ? `running on http://127.0.0.1:${info.port} (pid ${info.pid})` : info ? `not responding (pid ${info.pid})` : 'not running');
      return;
    }
    case 'open': {
      const { port } = await ensureDaemon({ port: resolvePort() });
      const url = `http://127.0.0.1:${port}`;
      spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
      console.log(url);
      return;
    }
    case 'mcp': {
      const { port } = await ensureDaemon({ port: resolvePort() });
      await runStdioProxy(new URL(`http://127.0.0.1:${port}/mcp`));
      process.exit(0);
      return;
    }
    default:
      console.error('Usage: altum <start [--port N] [--detach] | stop | status | open | mcp>');
      process.exit(1);
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof UserError ? err.message : err);
  process.exit(1);
});
