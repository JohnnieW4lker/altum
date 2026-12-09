import type { Doc } from '@altum/core';

export interface DocDiff { added: Set<string>; removed: Set<string>; changed: Set<string> }

const IGNORED = new Set(['updatedBy', 'updatedRev']);

function stable(v: unknown): string {
  return JSON.stringify(v, (_k, val: unknown) => {
    if (val === null || typeof val !== 'object' || Array.isArray(val)) return val;
    const o = val as Record<string, unknown>;
    return Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
  });
}

const strip = (el: object): object => Object.fromEntries(Object.entries(el).filter(([k]) => !IGNORED.has(k)));

/** Node and edge ids that appear/disappear/change between `before` and `after` (ignoring updatedBy/updatedRev). */
export function diffDocs(before: Doc, after: Doc): DocDiff {
  const d: DocDiff = { added: new Set(), removed: new Set(), changed: new Set() };
  for (const key of ['nodes', 'edges'] as const) {
    const b = before[key] as Record<string, object>;
    const a = after[key] as Record<string, object>;
    for (const id of Object.keys(a)) {
      if (!Object.hasOwn(b, id)) d.added.add(id);
      else if (stable(strip(a[id])) !== stable(strip(b[id]))) d.changed.add(id);
    }
    for (const id of Object.keys(b)) if (!Object.hasOwn(a, id)) d.removed.add(id);
  }
  return d;
}

/** `current` plus the elements that exist only in `old` (rendered as red ghosts in diff mode). */
export function withGhosts<D extends Doc>(current: D, old: Doc, removed: ReadonlySet<string>): D {
  const pick = <T,>(from: Record<string, T>) =>
    Object.fromEntries(Object.entries(from).filter(([id]) => removed.has(id)));
  return {
    ...current,
    nodes: { ...pick(old.nodes), ...current.nodes },
    edges: { ...pick(old.edges), ...current.edges },
  };
}

export type DiffMark = 'added' | 'removed' | 'changed';

export function diffMarks(d: DocDiff): Map<string, DiffMark> {
  const m = new Map<string, DiffMark>();
  for (const id of d.changed) m.set(id, 'changed');
  for (const id of d.added) m.set(id, 'added');
  for (const id of d.removed) m.set(id, 'removed');
  return m;
}
