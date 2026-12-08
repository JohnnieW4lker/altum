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
  it('linked worktree -> main repo root, own branch', async () => {
    const wt = path.join(base, 'wt');
    git(repo, 'worktree', 'add', '-b', 'feat/wt', wt);
    const r = await resolveRepo(wt);
    expect(fs.realpathSync(r.root)).toBe(repo);
    expect(r.branch).toBe('feat/wt');
  });
  it('bare repo worktrees -> the bare repo dir, distinct per repo', async () => {
    const bareA = path.join(base, 'a.git');
    const bareB = path.join(base, 'b.git');
    git(base, 'clone', '--bare', repo, bareA);
    git(base, 'clone', '--bare', repo, bareB);
    const wtA = path.join(base, 'wt-a');
    const wtB = path.join(base, 'wt-b');
    git(bareA, 'worktree', 'add', wtA, 'master');
    git(bareB, 'worktree', 'add', wtB, 'master');
    const a = await resolveRepo(wtA);
    const b = await resolveRepo(wtB);
    expect(fs.realpathSync(a.root)).toBe(bareA);
    expect(fs.realpathSync(b.root)).toBe(bareB);
    expect(a.branch).toBe('master');
    expect(fs.realpathSync((await resolveRepo(bareA)).root)).toBe(bareA);
    expect(await branchExists(a.root, 'master')).toBe(true);
  });
  it('branchExists', async () => {
    expect(await branchExists(repo, 'feat/x')).toBe(true);
    expect(await branchExists(repo, 'nope')).toBe(false);
  });
});
