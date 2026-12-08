import fs from 'node:fs/promises';
import path from 'node:path';
import type { ChangeRecord } from '@altum/core';
import { CorruptFileError } from './errors.js';

function isMissing(e: unknown): boolean {
  return (e as NodeJS.ErrnoException)?.code === 'ENOENT';
}

export async function readJson<T>(file: string): Promise<T | undefined> {
  let text: string;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (e) {
    if (isMissing(e)) return undefined;
    throw e;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new CorruptFileError(file);
  }
}

let tmpCounter = 0;

export async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${tmpCounter++}.tmp`;
  try {
    await fs.writeFile(tmp, JSON.stringify(value, null, 2));
    await fs.rename(tmp, file);
  } catch (e) {
    await fs.rm(tmp, { force: true });
    throw e;
  }
}

export async function appendHistory(file: string, rec: ChangeRecord): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.appendFile(file, JSON.stringify(rec) + '\n');
}

export async function readHistory(file: string, sinceRevision?: number): Promise<ChangeRecord[]> {
  let text: string;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (e) {
    if (isMissing(e)) return [];
    throw e;
  }
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  const out: ChangeRecord[] = [];
  for (let i = 0; i < lines.length; i++) {
    try {
      out.push(JSON.parse(lines[i]!) as ChangeRecord);
    } catch {
      if (i === lines.length - 1) break; // truncated trailing line
      throw new CorruptFileError(file);
    }
  }
  return sinceRevision === undefined ? out : out.filter((r) => r.revision > sinceRevision);
}

export async function listJson<T>(dir: string): Promise<T[]> {
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch (e) {
    if (isMissing(e)) return [];
    throw e;
  }
  const out: T[] = [];
  for (const n of names.filter((n) => n.endsWith('.json')).sort()) {
    const v = await readJson<T>(path.join(dir, n));
    if (v !== undefined) out.push(v);
  }
  return out;
}
