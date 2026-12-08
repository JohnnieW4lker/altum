import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { resolveRepo, branchExists } from '../src/git.js';
import { UserError } from '../src/errors.js';

const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, stdio: 'pipe' });
let base: string, repo: string;

beforeAll(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'altum-git-')));
  repo = path.join(base, 'repo');
  fs.mkdirSync(path.join(repo, 'sub'), { recursive: true });
  git(repo, 'init', '-b', 'master');
  git(repo, 'config', 'user.email', 't@t.t');
  git(repo, 'config', 'user.name', 't');
  git(repo, 'config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(repo, 'f'), 'x');
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'init');
});
afterAll(() => fs.rmSync(base, { recursive: true, force: true }));

describe('git', () => {
  it('subdirectory -> root + branch', async () => {
    git(repo, 'checkout', '-b', 'feat/x');
    const r = await resolveRepo(path.join(repo, 'sub'));
    expect(fs.realpathSync(r.root)).toBe(repo);
    expect(r.branch).toBe('feat/x');
  });
  it('detached HEAD -> null', async () => {
    git(repo, 'checkout', '--detach');
    expect((await resolveRepo(repo)).branch).toBeNull();
    git(repo, 'checkout', 'feat/x');
  });
  it('non-repo -> UserError', async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'altum-nogit-'));
    try {
      const p = await resolveRepo(d).catch((e) => e);
      expect(p).toBeInstanceOf(UserError);
      expect(p.message).toBe(`${d} is not inside a git repository. Altum graphs are per git branch; pass a path inside the repo.`);
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });
  it('branchExists', async () => {
    expect(await branchExists(repo, 'feat/x')).toBe(true);
    expect(await branchExists(repo, 'nope')).toBe(false);
  });
});
