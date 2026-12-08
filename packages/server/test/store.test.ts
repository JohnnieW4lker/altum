import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJson, writeJsonAtomic, appendHistory, readHistory, listJson } from '../src/store.js';
import { CorruptFileError } from '../src/errors.js';
import { projectSlug, newChatId, newGraphId } from '../src/ids.js';
import { altumHome, archDir, graphDir, chatFile, daemonFile, projectDir } from '../src/paths.js';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'altum-store-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const rec = (revision: number) => ({ revision, at: 't', actor: 'a', ops: [] }) as any;

describe('store', () => {
  it('atomic write leaves no tmp and survives concurrent writers', async () => {
    const f = path.join(dir, 'a', 'x.json');
    await Promise.all(Array.from({ length: 20 }, (_, i) => writeJsonAtomic(f, { i })));
    const v = await readJson<{ i: number }>(f);
    expect(typeof v!.i).toBe('number');
    expect(fs.readdirSync(path.dirname(f))).toEqual(['x.json']);
  });
  it('readJson: missing -> undefined, corrupt -> CorruptFileError', async () => {
    expect(await readJson(path.join(dir, 'nope.json'))).toBeUndefined();
    const f = path.join(dir, 'bad.json');
    fs.writeFileSync(f, '{oops');
    await expect(readJson(f)).rejects.toBeInstanceOf(CorruptFileError);
    await expect(readJson(f)).rejects.toThrow(`Corrupt JSON file: ${f}`);
  });
  it('history skips truncated last line only', async () => {
    const f = path.join(dir, 'h.jsonl');
    await appendHistory(f, rec(1));
    await appendHistory(f, rec(2));
    fs.appendFileSync(f, '{"revision":3,"at"');
    expect((await readHistory(f)).map((r) => r.revision)).toEqual([1, 2]);
    expect((await readHistory(f, 1)).map((r) => r.revision)).toEqual([2]);
    expect(await readHistory(path.join(dir, 'none.jsonl'))).toEqual([]);
  });
  it('append after a truncated tail keeps history readable', async () => {
    const f = path.join(dir, 'h.jsonl');
    await appendHistory(f, rec(1));
    await appendHistory(f, rec(2));
    fs.appendFileSync(f, '{"revision":3,"at"');
    await appendHistory(f, rec(3));
    await appendHistory(f, rec(4));
    expect((await readHistory(f)).map((r) => r.revision)).toEqual([1, 2, 3, 4]);
  });
  it('corrupt middle history line throws', async () => {
    const f = path.join(dir, 'h.jsonl');
    fs.writeFileSync(f, JSON.stringify(rec(1)) + '\n{bad\n' + JSON.stringify(rec(3)) + '\n');
    await expect(readHistory(f)).rejects.toBeInstanceOf(CorruptFileError);
  });
  it('listJson reads json files', async () => {
    await writeJsonAtomic(path.join(dir, 'c', 'a.json'), { n: 1 });
    await writeJsonAtomic(path.join(dir, 'c', 'b.json'), { n: 2 });
    expect(await listJson<{ n: number }>(path.join(dir, 'c'))).toEqual([{ n: 1 }, { n: 2 }]);
    expect(await listJson(path.join(dir, 'missing'))).toEqual([]);
  });
});

describe('ids & paths', () => {
  it('formats', () => {
    expect(projectSlug('/Users/x/Projects/Shop.Vilgain')).toMatch(/^shop-vilgain-[0-9a-f]{6}$/);
    expect(newChatId()).toMatch(/^c_[0-9a-z]{6}$/);
    expect(newGraphId()).toMatch(/^g_[0-9a-z]{8}$/);
  });
  it('paths follow ALTUM_HOME at call time', () => {
    const old = process.env.ALTUM_HOME;
    process.env.ALTUM_HOME = '/h';
    expect(altumHome()).toBe('/h');
    expect(daemonFile()).toBe('/h/daemon.json');
    expect(projectDir('s')).toBe('/h/projects/s');
    expect(archDir('s')).toBe('/h/projects/s/architecture');
    expect(chatFile('s', 'c_1')).toBe('/h/projects/s/chats/c_1.json');
    expect(graphDir('s', 'g_1')).toBe('/h/projects/s/graphs/g_1');
    process.env.ALTUM_HOME = '';
    expect(altumHome()).toBe(path.join(os.homedir(), '.altum'));
    process.env.ALTUM_HOME = '  ';
    expect(altumHome()).toBe(path.join(os.homedir(), '.altum'));
    process.env.ALTUM_HOME = 'rel/x';
    expect(altumHome()).toBe(path.resolve('rel/x'));
    if (old === undefined) delete process.env.ALTUM_HOME; else process.env.ALTUM_HOME = old;
  });
});
