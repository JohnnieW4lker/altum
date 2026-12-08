import { describe, expect, it } from 'vitest';
import { summarizeChanges } from '../src/index.js';
import type { ChangeRecord } from '../src/index.js';
import { mkGraph, mkMap } from './helpers.js';

describe('summarizeChanges', () => {
  it('summarizes add/update/remove with values', () => {
    const [before] = Object.values(mkGraph([{ id: 'order', kind: 'class', name: 'Order', description: 'old' }]).nodes);
    const long = `Handles VAT\n${'x'.repeat(200)}`;
    const after = { ...before, description: long, status: 'removed' as const, tags: ['a', 'b'] };
    delete after.codeRef;
    const recs: ChangeRecord[] = [
      { revision: 7, actor: 'user', at: '', changes: [
        { target: 'node', id: 'order', action: 'update', fields: ['description', 'status', 'tags'], before, after },
        { target: 'node', id: 'order', action: 'update', fields: ['codeRef'], before: { ...before, codeRef: 'a.ts' }, after },
      ] },
      { revision: 8, actor: 'agent:codex:c_1', at: '', changes: [
        { target: 'node', id: 'x2', action: 'add', fields: [], after: { ...before, id: 'x2', kind: 'module', name: 'Big "One"' } },
        { target: 'edge', id: 'e_a__calls__b', action: 'add', fields: [],
          after: { id: 'e_a__calls__b', from: 'a', to: 'arch:b', kind: 'calls', status: 'proposed', createdBy: 'user', updatedBy: 'user', updatedRev: 8 } },
        { target: 'node', id: 'x', action: 'remove', fields: [] },
        { target: 'node', id: 'legacy', action: 'update', fields: ['name'] },
      ] },
    ];
    const desc = JSON.stringify(long.slice(0, 119) + '…');
    expect(summarizeChanges(recs, mkGraph([]))).toBe([
      `rev 7 user: updated node order (description: ${desc}, status: removed, tags: ["a","b"])`,
      'rev 7 user: updated node order (codeRef: (cleared))',
      'rev 8 agent:codex:c_1: added node x2 (module "Big \\"One\\"")',
      'rev 8 agent:codex:c_1: added edge e_a__calls__b (a -calls-> arch:b)',
      'rev 8 agent:codex:c_1: removed node x',
      'rev 8 agent:codex:c_1: updated node legacy (name)',
    ].join('\n'));
  });
  it('handles empty input and style-only map records', () => {
    expect(summarizeChanges([], mkGraph([]))).toBe('No changes.');
    expect(summarizeChanges([{ revision: 3, actor: 'user', at: '', changes: [] }], mkMap([]))).toBe('rev 3 user: updated architecture style');
  });
});
