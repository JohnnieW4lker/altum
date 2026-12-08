import { describe, expect, it } from 'vitest';
import { summarizeChanges } from '../src/index.js';
import type { ChangeRecord } from '../src/index.js';
import { mkGraph, mkMap } from './helpers.js';

describe('summarizeChanges', () => {
  it('summarizes add/update/remove', () => {
    const recs: ChangeRecord[] = [
      { revision: 7, actor: 'user', at: '', changes: [{ target: 'node', id: 'order', action: 'update', fields: ['description', 'status'] }] },
      { revision: 8, actor: 'agent:codex:c_1', at: '', changes: [
        { target: 'edge', id: 'e_a__calls__b', action: 'add', fields: [] },
        { target: 'node', id: 'x', action: 'remove', fields: [] },
      ] },
    ];
    expect(summarizeChanges(recs, mkGraph([]))).toBe([
      'rev 7 user: updated node order (description, status)',
      'rev 8 agent:codex:c_1: added edge e_a__calls__b',
      'rev 8 agent:codex:c_1: removed node x',
    ].join('\n'));
  });
  it('handles empty input and style-only map records', () => {
    expect(summarizeChanges([], mkGraph([]))).toBe('No changes.');
    expect(summarizeChanges([{ revision: 3, actor: 'user', at: '', changes: [] }], mkMap([]))).toBe('rev 3 user: updated architecture style');
  });
});
