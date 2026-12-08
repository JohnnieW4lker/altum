import { createHash, randomInt } from 'node:crypto';
import path from 'node:path';

function rand(n: number): string {
  let s = '';
  for (let i = 0; i < n; i++) s += randomInt(36).toString(36);
  return s;
}
export const newChatId = (): string => `c_${rand(6)}`;
export const newGraphId = (): string => `g_${rand(8)}`;

export function projectSlug(repoRoot: string): string {
  const base = path.basename(repoRoot).toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const hash = createHash('sha1').update(repoRoot).digest('hex').slice(0, 6);
  return `${base}-${hash}`;
}
