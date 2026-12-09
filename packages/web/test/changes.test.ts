import { describe, expect, it } from 'vitest';
import type { ChangeEntry, ChangeRecord } from '@altum/core';
import { mkGraph } from '../../core/test/helpers';
import { highlightedIds, truncate, describeEntry } from '../src/model/changes';

const g = mkGraph([{ id: 'A', kind: 'class', name: 'Alpha', description: 'new text' }, { id: 'B', kind: 'class', name: 'Beta' }],
  [{ id: 'e1', from: 'A', to: 'B', kind: 'depends-on' }]);
const rec = (revision: number, changes: ChangeEntry[]): ChangeRecord => ({ revision, actor: 'agent:claude-code:c1', at: '2026-01-01T00:00:00Z', changes });

describe('highlightedIds', () => {
  it('returns added and updated ids, not removed ones', () => {
    const ids = highlightedIds([rec(2, [
      { target: 'node', id: 'A', action: 'add', fields: [], after: g.nodes.A },
      { target: 'node', id: 'B', action: 'update', fields: ['name'], before: g.nodes.B, after: g.nodes.B },
      { target: 'edge', id: 'e1', action: 'add', fields: [], after: g.edges.e1 },
      { target: 'node', id: 'C', action: 'remove', fields: [], before: g.nodes.A },
    ])]);
    expect([...ids].sort()).toEqual(['A', 'B', 'e1']);
  });
  it('excludes ids whose last change is a removal', () => {
    const ids = highlightedIds([
      rec(2, [{ target: 'node', id: 'A', action: 'add', fields: [], after: g.nodes.A }]),
      rec(3, [{ target: 'node', id: 'A', action: 'remove', fields: [], before: g.nodes.A }]),
    ]);
    expect(ids.size).toBe(0);
  });
});

describe('describeEntry', () => {
  it('names removed elements from before and truncates new values to 80 chars', () => {
    const long = 'x'.repeat(100);
    const d = describeEntry(
      { target: 'node', id: 'A', action: 'update', fields: ['description'], before: g.nodes.A, after: { ...g.nodes.A, description: long } }, g);
    expect(d.name).toBe('Alpha');
    expect(d.values).toEqual([['description', `${'x'.repeat(79)}…`]]);
    const r = describeEntry({ target: 'node', id: 'Z', action: 'remove', fields: [], before: { ...g.nodes.B, name: 'Gone' } }, g);
    expect(r.name).toBe('Gone');
    expect(truncate('abc', 80)).toBe('abc');
  });
});
