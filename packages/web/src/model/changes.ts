import type { ChangeEntry, ChangeRecord, Doc, GEdge, GNode } from '@altum/core';

/** Element ids added or updated in `unseen` (by others since the user's last seen); ids whose last change is a removal are excluded. */
export function highlightedIds(unseen: ChangeRecord[]): Set<string> {
  const out = new Set<string>();
  for (const r of [...unseen].sort((a, b) => a.revision - b.revision)) {
    for (const c of r.changes) {
      if (c.action === 'remove') out.delete(c.id);
      else out.add(c.id);
    }
  }
  return out;
}

export const truncate = (s: string, max = 80): string => (s.length <= max ? s : `${s.slice(0, max - 1)}…`);

const show = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v) ?? '');

export interface EntryView { name: string; values: Array<[string, string]> }

/** Display name (removed elements come from `before`) and the new value of each changed field, truncated to 80 chars. */
export function describeEntry(c: ChangeEntry, doc: Doc): EntryView {
  const el = (c.after ?? c.before) as GNode | GEdge | undefined;
  const nodeName = (id: string) => (Object.hasOwn(doc.nodes, id) ? doc.nodes[id].name : id);
  let name = c.id;
  if (el !== undefined) {
    name = 'name' in el ? el.name : `${nodeName(el.from)} → ${nodeName(el.to)}`;
  }
  const values: Array<[string, string]> = [];
  if (c.action === 'update' && c.after !== undefined) {
    for (const f of c.fields) values.push([f, truncate(show((c.after as unknown as Record<string, unknown>)[f]))]);
  } else if (c.action === 'add' && el !== undefined && 'description' in el && el.description !== '') {
    values.push(['description', truncate(el.description)]);
  }
  return { name, values };
}
