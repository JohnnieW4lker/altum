import { execFile } from 'node:child_process';
import { basename, dirname } from 'node:path';
import { promisify } from 'node:util';
import { UserError } from './errors.js';

const run = promisify(execFile);

/** Project root is the main repository, or the bare repo dir (worktrees share it); the branch is the one checked out at `path`. */
export async function resolveRepo(path: string): Promise<{ root: string; branch: string | null }> {
  let root: string;
  try {
    const common = (await run('git', ['-C', path, 'rev-parse', '--path-format=absolute', '--git-common-dir'])).stdout.trim();
    // Normal repo: common dir is <root>/.git. Bare repo (or submodule's modules/ dir): the common dir itself is the identity.
    root = basename(common) === '.git' ? dirname(common) : common;
  } catch {
    throw new UserError(
      `${path} is not inside a git repository. Altum graphs are per git branch; pass a path inside the repo.`,
    );
  }
  let head: string;
  try {
    head = (await run('git', ['-C', path, 'rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim();
  } catch {
    // repo with no commits yet: HEAD unresolvable
    head = (await run('git', ['-C', path, 'symbolic-ref', '--short', 'HEAD'])).stdout.trim();
  }
  return { root, branch: head === 'HEAD' ? null : head };
}

export async function branchExists(root: string, branch: string): Promise<boolean> {
  try {
    await run('git', ['-C', root, 'show-ref', '--verify', '--quiet', `refs/heads/${branch}`]);
    return true;
  } catch {
    return false;
  }
}
