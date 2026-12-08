import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { EdgeInput, NodeInput, NodePatch, Op } from '@altum/core';

export const git = (cwd: string, ...a: string[]): string =>
  execFileSync('git', a, { cwd, stdio: 'pipe' }).toString();

/** Temp altum home + temp git repo on branch `feat/x` (master has one commit). Paths are realpaths. */
export function makeFixture(): { home: string; repo: string; cleanup: () => void } {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'altum-ws-')));
  const home = path.join(base, 'home');
  const repo = path.join(base, 'repo');
  fs.mkdirSync(path.join(repo, 'sub'), { recursive: true });
  git(repo, 'init', '-b', 'master');
  git(repo, 'config', 'user.email', 't@t.t');
  git(repo, 'config', 'user.name', 't');
  git(repo, 'config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(repo, 'sub', 'f'), 'x');
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'init');
  git(repo, 'checkout', '-b', 'feat/x');
  return { home, repo, cleanup: () => fs.rmSync(base, { recursive: true, force: true }) };
}

export const op = {
  add: (node: NodeInput): Op => ({ op: 'addNode', node }),
  set: (id: string, set: NodePatch): Op => ({ op: 'updateNode', id, set }),
  edge: (edge: EdgeInput): Op => ({ op: 'addEdge', edge }),
};
