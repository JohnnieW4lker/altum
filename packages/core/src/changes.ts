import type { ChangeRecord, Doc } from './model.js';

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
      const fields = c.action === 'update' && c.fields.length > 0 ? ` (${c.fields.join(', ')})` : '';
      lines.push(`${head} ${verb} ${c.target} ${c.id}${fields}`);
    }
  }
  return lines.join('\n');
}
