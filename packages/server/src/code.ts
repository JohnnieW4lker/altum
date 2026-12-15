import { execFile } from 'node:child_process';
import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, normalize, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import type { BranchGraph, ChangeRecord } from '@altum/core';
import { UserError } from './errors.js';

const run = promisify(execFile);
const git = async (root: string, args: string[]): Promise<string> => (await run('git', ['-C', root, ...args], { maxBuffer: 16 * 1024 * 1024 })).stdout;

/** How many lines of code a preview shows around its focus. */
export const SNIPPET_LINES = 30;
/** Files bigger than this are not previewed. */
const MAX_FILE_BYTES = 2 * 1024 * 1024;

export interface CodeRef { path: string; line?: number; symbol?: string }

/** `path`, `path:12`, `path#symbol` (a symbol may be `Class::method` or `Class.method`). */
export function parseCodeRef(ref: string): CodeRef {
  const text = ref.trim();
  const hash = text.indexOf('#');
  if (hash >= 0) {
    const symbol = text.slice(hash + 1).trim();
    return { path: text.slice(0, hash).trim(), ...(symbol !== '' ? { symbol } : {}) };
  }
  const m = /^(.*?):(\d+)(?::\d+)?$/.exec(text);
  return m ? { path: m[1], line: Number(m[2]) } : { path: text };
}

/**
 * The absolute path of `rel` inside the repository at `root`, or null when no such file exists. Throws for paths that
 * leave the repository: absolute paths, `..`, or a symlink pointing outside.
 */
export async function resolveInRepo(root: string, rel: string): Promise<string | null> {
  if (rel === '' || isAbsolute(rel) || /^[a-zA-Z]:/.test(rel)) throw new UserError(`code path must be relative to the repository: ${rel}`);
  const clean = normalize(rel);
  if (clean === '..' || clean.startsWith(`..${sep}`)) throw new UserError(`code path leaves the repository: ${rel}`);
  const realRoot = await realpath(root);
  let real: string;
  try { real = await realpath(resolve(realRoot, clean)); } catch { return null; }
  const back = relative(realRoot, real);
  if (back === '..' || back.startsWith(`..${sep}`) || isAbsolute(back)) throw new UserError(`code path leaves the repository: ${rel}`);
  return real;
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 1-based line of the first declaration of `symbol` (its last `::`/`.` segment), else of its first mention. */
export function findSymbol(lines: string[], symbol: string): number | undefined {
  const name = symbol.split(/::|\./).at(-1)!.replace(/\(\)$/, '');
  if (name === '') return undefined;
  const word = new RegExp(`\\b${escape(name)}\\b`);
  const decl = new RegExp(
    `\\b(function|class|interface|trait|enum|def|fn|func|type|const|let|var|struct|record|module|object)\\s+&?${escape(name)}\\b`
    + `|^\\s*(export\\s+)?(public|private|protected|static|async|readonly|abstract|final|\\s)*${escape(name)}\\s*[(=:<]`,
  );
  const at = lines.findIndex((l) => decl.test(l));
  if (at >= 0) return at + 1;
  const any = lines.findIndex((l) => word.test(l));
  return any >= 0 ? any + 1 : undefined;
}

export interface Snippet { path: string; exists: boolean; focusLine?: number; startLine: number; lines: string[]; totalLines: number }

/** About SNIPPET_LINES lines around the referenced line or symbol (the file's start when neither is found). */
export async function snippet(root: string, ref: string): Promise<Snippet> {
  const { path, line, symbol } = parseCodeRef(ref);
  const abs = await resolveInRepo(root, path);
  if (abs === null) return { path, exists: false, startLine: 1, lines: [], totalLines: 0 };
  const info = await stat(abs);
  if (!info.isFile()) return { path, exists: false, startLine: 1, lines: [], totalLines: 0 };
  if (info.size > MAX_FILE_BYTES) throw new UserError(`${path} is too big to preview`);
  const all = (await readFile(abs, 'utf8')).split('\n');
  const focus = line !== undefined ? Math.min(Math.max(1, line), all.length) : symbol !== undefined ? findSymbol(all, symbol) : undefined;
  const start = focus === undefined ? 1 : Math.max(1, focus - Math.floor(SNIPPET_LINES / 3));
  return {
    path, exists: true, startLine: start, lines: all.slice(start - 1, start - 1 + SNIPPET_LINES), totalLines: all.length,
    ...(focus !== undefined ? { focusLine: focus } : {}),
  };
}

/** Where `branch` is checked out (a worktree of the repository at `root`), else `root` itself. */
export async function checkoutFor(root: string, branch: string): Promise<string> {
  try {
    let path: string | undefined;
    for (const line of (await git(root, ['worktree', 'list', '--porcelain'])).split('\n')) {
      if (line.startsWith('worktree ')) path = line.slice('worktree '.length);
      else if (line === `branch refs/heads/${branch}` && path !== undefined) return path;
    }
  } catch { /* not a git repo with worktrees */ }
  return root;
}

export interface RepoInfo { root: string; github?: { url: string; branch: string } }

/** `https://github.com/owner/repo` from an `origin` remote on GitHub (https or ssh form), else undefined. */
export function githubUrl(remote: string): string | undefined {
  const m = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(remote.trim());
  return m ? `https://github.com/${m[1]}/${m[2]}` : undefined;
}

export async function repoInfo(root: string, branch: string): Promise<RepoInfo> {
  let remote = '';
  try { remote = (await git(root, ['remote', 'get-url', 'origin'])).trim(); } catch { /* no origin */ }
  const url = githubUrl(remote);
  return { root, ...(url !== undefined ? { github: { url, branch } } : {}) };
}

export interface Drift {
  /** nodes whose codeRef file does not exist */
  missing: { nodeId: string; path: string }[];
  /** nodes marked done whose file changed after the node last changed */
  stale: { nodeId: string; path: string; changedAt: string; nodeAt: string }[];
  /** files this branch changed that no node's codeRef points at */
  uncovered: string[];
  /** why `uncovered` could not be computed, when it could not */
  uncoveredError?: string;
}

/** The files `branch` changed since it left `baseBranch`; uncommitted and untracked files count when it is checked out. */
async function changedFiles(root: string, branch: string, baseBranch: string): Promise<string[]> {
  const base = (await git(root, ['merge-base', baseBranch, branch])).trim();
  const current = (await git(root, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  const files = new Set<string>();
  const add = (out: string) => { for (const f of out.split('\n')) if (f.trim() !== '') files.add(f.trim()); };
  if (current === branch) {
    add(await git(root, ['diff', '--name-only', base]));
    add(await git(root, ['ls-files', '--others', '--exclude-standard']));
  } else {
    add(await git(root, ['diff', '--name-only', base, branch]));
  }
  return [...files].sort();
}

/** How the design and the code have drifted apart: missing and stale code references, and changed files nobody drew. */
export async function drift(root: string, graph: BranchGraph, history: ChangeRecord[]): Promise<Drift> {
  const at = new Map(history.map((r) => [r.revision, r.at]));
  const out: Drift = { missing: [], stale: [], uncovered: [] };
  const covered = new Set<string>();
  for (const n of Object.values(graph.nodes).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (n.codeRef === undefined || n.codeRef.trim() === '') continue;
    const { path } = parseCodeRef(n.codeRef);
    covered.add(normalize(path));
    let abs: string | null;
    try { abs = await resolveInRepo(root, path); } catch { abs = null; }
    if (abs === null) { out.missing.push({ nodeId: n.id, path }); continue; }
    const nodeAt = at.get(n.updatedRev);
    if (n.status !== 'done' || nodeAt === undefined) continue;
    const changed = (await stat(abs)).mtime;
    if (changed.getTime() > Date.parse(nodeAt)) out.stale.push({ nodeId: n.id, path, changedAt: changed.toISOString(), nodeAt });
  }
  try {
    out.uncovered = (await changedFiles(root, graph.branch, graph.baseBranch)).filter((f) => !covered.has(normalize(f)));
  } catch {
    out.uncoveredError = `could not compare ${graph.branch} with ${graph.baseBranch}`;
  }
  return out;
}

/** A few lines for an agent: what drifted, so it can fix the design or the code. Empty when nothing did. */
export function driftNote(d: Drift, limit = 8): string {
  const lines: string[] = [];
  const list = (xs: string[]) => xs.slice(0, limit).join(', ') + (xs.length > limit ? `, … (${xs.length - limit} more)` : '');
  if (d.missing.length > 0) lines.push(`- codeRef file missing: ${list(d.missing.map((m) => `${m.nodeId} (${m.path})`))}`);
  if (d.stale.length > 0) lines.push(`- code changed after the node was marked done: ${list(d.stale.map((s) => `${s.nodeId} (${s.path})`))}`);
  if (d.uncovered.length > 0) lines.push(`- changed on this branch but in no node's codeRef: ${list(d.uncovered)}`);
  return lines.length === 0 ? '' : `Design vs code drift (update the graph or the code):\n${lines.join('\n')}\n\n`;
}
