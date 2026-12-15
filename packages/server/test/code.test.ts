import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { driftNote, findSymbol, githubUrl, parseCodeRef } from '../src/code.js';
import { Workspace } from '../src/workspace.js';
import { git, makeFixture, op } from './fixtures.js';

let fx: ReturnType<typeof makeFixture>;
let ws: Workspace;
beforeEach(() => { fx = makeFixture(); ws = new Workspace({ home: fx.home }); });
afterEach(() => fx.cleanup());

const write = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(fx.repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(fx.repo, rel), text);
};
async function graphWith(codeRef: string, status: 'done' | 'proposed' = 'proposed') {
  const { chat } = await ws.startChat({ path: fx.repo, title: 't', client: 'c' });
  const g = await ws.createGraph(chat.id, { title: 'x' });
  await ws.applyGraph(g.id, 'user', 0, [op.add({ id: 'svc', kind: 'class', name: 'Svc', codeRef, status })]);
  return g.id;
}

describe('code refs', () => {
  it('parses path, line and symbol forms', () => {
    expect(parseCodeRef('src/a.ts')).toEqual({ path: 'src/a.ts' });
    expect(parseCodeRef('src/a.ts:42')).toEqual({ path: 'src/a.ts', line: 42 });
    expect(parseCodeRef('src/a.ts#Svc::run')).toEqual({ path: 'src/a.ts', symbol: 'Svc::run' });
  });

  it('finds a declaration before a mere mention', () => {
    const lines = ['// run later', 'class Svc {', '  public function run(): void {', '  }', '}'];
    expect(findSymbol(lines, 'Svc::run')).toBe(3);
    expect(findSymbol(lines, 'Svc')).toBe(2);
    expect(findSymbol(lines, 'nope')).toBeUndefined();
  });

  it('reads GitHub remotes in https and ssh form only', () => {
    expect(githubUrl('git@github.com:acme/shop.git')).toBe('https://github.com/acme/shop');
    expect(githubUrl('https://github.com/acme/shop.git')).toBe('https://github.com/acme/shop');
    expect(githubUrl('git@gitlab.com:acme/shop.git')).toBeUndefined();
  });

  it('previews lines around a symbol of a file in the repository', async () => {
    write('src/svc.ts', ['import x from "y";', '', 'export class Svc {', '  run() { return 1; }', '}'].join('\n'));
    const gid = await graphWith('src/svc.ts#Svc.run');
    const s = await ws.codeSnippet(gid, 'src/svc.ts#Svc.run');
    expect(s).toMatchObject({ exists: true, focusLine: 4, startLine: 1, totalLines: 5 });
    expect(s.lines[3]).toBe('  run() { return 1; }');
    expect(await ws.codeSnippet(gid, 'src/gone.ts')).toMatchObject({ exists: false, lines: [] });
  });

  it('never reads outside the repository', async () => {
    const gid = await graphWith('x');
    fs.writeFileSync(path.join(path.dirname(fx.repo), 'secret'), 's');
    fs.symlinkSync(path.join(path.dirname(fx.repo), 'secret'), path.join(fx.repo, 'link'));
    for (const ref of ['../secret', '/etc/hosts', 'sub/../../secret', 'link']) {
      await expect(ws.codeSnippet(gid, ref)).rejects.toThrow(/leaves the repository|relative to the repository/);
    }
  });

  it('gives a GitHub link only for a GitHub origin', async () => {
    const gid = await graphWith('x');
    expect(await ws.repoInfo(gid)).toEqual({ root: fx.repo });
    git(fx.repo, 'remote', 'add', 'origin', 'git@github.com:acme/shop.git');
    expect(await ws.repoInfo(gid)).toEqual({ root: fx.repo, github: { url: 'https://github.com/acme/shop', branch: 'feat/x' } });
  });
});

describe('drift', () => {
  it('reports missing files, done nodes changed later, and changed files nobody drew', async () => {
    write('src/svc.ts', 'export class Svc {}');
    write('src/other.ts', 'export const o = 1;');
    git(fx.repo, 'add', '.');
    git(fx.repo, 'commit', '-m', 'work');
    const gid = await graphWith('src/svc.ts#Svc', 'done');
    await ws.applyGraph(gid, 'user', 1, [op.add({ id: 'gone', kind: 'class', name: 'Gone', codeRef: 'src/gone.ts' })]);
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(path.join(fx.repo, 'src/svc.ts'), later, later);
    write('notes.md', 'untracked');

    const d = await ws.drift(gid);
    expect(d.missing).toEqual([{ nodeId: 'gone', path: 'src/gone.ts' }]);
    expect(d.stale.map((s) => s.nodeId)).toEqual(['svc']);
    expect(d.uncovered).toEqual(['notes.md', 'src/other.ts']);
    expect(driftNote(d)).toContain("changed on this branch but in no node's codeRef: notes.md, src/other.ts");
  });

  it('a base branch that does not exist leaves uncovered empty with a reason', async () => {
    const { chat } = await ws.startChat({ path: fx.repo, title: 't', client: 'c' });
    const g = await ws.createGraph(chat.id, { title: 'x', baseBranch: 'nope' });
    const d = await ws.drift(g.id);
    expect(d.uncovered).toEqual([]);
    expect(d.uncoveredError).toMatch(/could not compare feat\/x with nope/);
  });
});
