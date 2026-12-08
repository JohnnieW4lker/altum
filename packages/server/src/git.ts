import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { UserError } from './errors.js';

const run = promisify(execFile);

export async function resolveRepo(path: string): Promise<{ root: string; branch: string | null }> {
  let root: string;
  try {
    root = (await run('git', ['-C', path, 'rev-parse', '--show-toplevel'])).stdout.trim();
  } catch {
    throw new UserError(
      `${path} is not inside a git repository. Altum graphs are per git branch; pass a path inside the repo.`,
    );
  }
  let head: string;
  try {
    head = (await run('git', ['-C', root, 'rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim();
  } catch {
    // repo with no commits yet: HEAD unresolvable
    head = (await run('git', ['-C', root, 'symbolic-ref', '--short', 'HEAD'])).stdout.trim();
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
