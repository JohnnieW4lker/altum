import type { ChangeEntry, ChangeRecord, Doc, GEdge, GNode } from './model.js';

const MAX = 120;
const truncate = (s: string): string => (s.length > MAX ? `${s.slice(0, MAX - 1)}…` : s);

/** Identifier-like strings (statuses, kinds, ids) print bare; other strings quoted; anything else as JSON. */
function valueText(v: unknown): string {
  if (v === undefined) return '(cleared)';
  if (typeof v === 'string') {
    const t = truncate(v);
    return /^[\w.:/-]+$/.test(v) ? t : JSON.stringify(t);
  }
  return truncate(JSON.stringify(v));
}

function detail(c: ChangeEntry): string {
  const after = c.after as unknown as Record<string, unknown> | undefined;
  if (c.action === 'update') {
    if (c.fields.length === 0) return '';
    if (!after) return ` (${c.fields.join(', ')})`;
    return ` (${c.fields.map((f) => `${f}: ${valueText(after[f])}`).join(', ')})`;
  }
  if (c.action === 'add' && after) {
    if (c.target === 'node') {
      const n = after as unknown as GNode;
      return ` (${n.kind} ${JSON.stringify(n.name)})`;
    }
    const e = after as unknown as GEdge;
    return ` (${e.from} -${e.kind}-> ${e.to})`;
  }
  return '';
}

export function summarizeChanges(records: ChangeRecord[], doc: Doc): string {
  if (records.length === 0) return 'No changes.';
  const lines: string[] = [];
  for (const r of records) {
    const head = `rev ${r.revision} ${r.actor}:`;
    if (r.changes.length === 0) {
      lines.push(doc.type === 'architecture' ? `${head} updated architecture style` : `${head} no element changes`);
      continue;
    }
    for (const c of r.changes) {
      const verb = c.action === 'add' ? 'added' : c.action === 'remove' ? 'removed' : 'updated';
      lines.push(`${head} ${verb} ${c.target} ${c.id}${detail(c)}`);
    }
  }
  return lines.join('\n');
}
